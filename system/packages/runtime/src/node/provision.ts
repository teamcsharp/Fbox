/**
 * Provisioning engine: executes steps of a ProvisionPlan — checksum-verified, resumable downloads of
 * official release archives (Ollama, zig) extracted into the app-managed tools directory, and model
 * pulls delegated to the injected `pullModel`. No installer is ever run and nothing outside the
 * managed directories is modified.
 */
import { promises as fsp } from 'node:fs';
import * as path from 'node:path';
import { ZIG_INDEX_URL, archiveKindOf, parseSha256Sums, parseZigIndex, type ArchiveKind, type ProvisionDownload, type ProvisionPlan, type ProvisionStep } from '../catalog';
import type { GatewayFetch, PullModel } from '../lan';
import { RateMeter, type ProvisionJobStatus, type ProvisionStepStatus } from '../services';
import { DownloadError, downloadFile } from './download';
import { errMessage, findOnPath, isFile, pathExists, run, writeFileAtomic, type Runner } from './exec';
import { fetchJson, NetDeniedError } from './gateway';

export class ProvisionError extends Error {
  constructor(readonly code: string, message: string, readonly hint?: string) {
    super(message);
    this.name = 'ProvisionError';
  }
}

// ---------------------------------------------------------------------------------------------
// Archive extraction (OS tools only)
// ---------------------------------------------------------------------------------------------

export interface ExtractOptions {
  archive: string;
  kind: ArchiveKind;
  destDir: string;
  /** Leading path components to drop (zig archives have one top-level folder). */
  strip?: number;
  runner?: Runner;
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  signal?: AbortSignal;
}

/**
 * Extract with the OS `tar` (bsdtar on Windows 10+, which also reads .zip; GNU tar or bsdtar elsewhere).
 * Both refuse entries that escape the destination (absolute paths, "..") unless explicitly told otherwise.
 */
export async function extractArchive(opts: ExtractOptions): Promise<void> {
  const runner = opts.runner ?? run;
  const platform = opts.platform ?? process.platform;
  const env = opts.env ?? process.env;
  await fsp.mkdir(opts.destDir, { recursive: true });
  const strip = opts.strip ? [`--strip-components=${opts.strip}`] : [];
  const timeoutMs = 30 * 60_000;
  const tarBin = platform === 'win32' ? path.join(env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
  const tar = (flags: string[]) => runner(tarBin, [...flags, opts.archive, '-C', opts.destDir, ...strip], { timeoutMs, signal: opts.signal, maxBuffer: 4 * 1024 * 1024 });
  const explain = (r: { stderr: string; error: string | null; code: number | null }) => (r.stderr.trim().split(/\r?\n/).slice(-2).join(' ') || r.error || `exit ${r.code}`);

  if (opts.kind === 'zip') {
    if (platform === 'win32') {
      const r = await tar(['-xf']);
      if (r.ok) return;
      if (strip.length === 0) {
        const ps = await runner('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Expand-Archive -LiteralPath $env:FM1_ARCHIVE -DestinationPath $env:FM1_DEST -Force'], { timeoutMs, env: { ...env, FM1_ARCHIVE: opts.archive, FM1_DEST: opts.destDir }, signal: opts.signal });
        if (ps.ok) return;
      }
      throw new ProvisionError('extract_failed', `could not extract ${path.basename(opts.archive)}: ${explain(r)}`, 'Windows 10 1803 or newer ships tar.exe; check that C:\\Windows\\System32\\tar.exe exists.');
    }
    const bsdtar = (await findOnPath('bsdtar', env, platform))[0];
    if (bsdtar) {
      const r = await runner(bsdtar, ['-xf', opts.archive, '-C', opts.destDir, ...strip], { timeoutMs, signal: opts.signal });
      if (r.ok) return;
    }
    if (strip.length === 0) {
      const r = await runner('unzip', ['-o', '-q', opts.archive, '-d', opts.destDir], { timeoutMs, signal: opts.signal });
      if (r.ok) return;
      throw new ProvisionError('extract_failed', `could not extract ${path.basename(opts.archive)}: ${explain(r)}`, 'Install `unzip` or `bsdtar` (libarchive-tools).');
    }
    throw new ProvisionError('extract_failed', `no tool available to extract ${path.basename(opts.archive)}`, 'Install `bsdtar` (libarchive-tools).');
  }

  if (opts.kind === 'tar.zst') {
    let r = await tar(['--zstd', '-xf']);
    if (r.ok) return;
    r = await runner(tarBin, ['-I', 'zstd', '-xf', opts.archive, '-C', opts.destDir, ...strip], { timeoutMs, signal: opts.signal });
    if (r.ok) return;
    throw new ProvisionError('extract_failed', `could not extract ${path.basename(opts.archive)}: ${explain(r)}`, 'Ollama for Linux is published as .tar.zst: install zstd (for example `sudo apt install zstd`) and run the step again.');
  }

  const r = await tar([opts.kind === 'tar.xz' ? '-xJf' : '-xzf']);
  if (r.ok) return;
  throw new ProvisionError('extract_failed', `could not extract ${path.basename(opts.archive)}: ${explain(r)}`, opts.kind === 'tar.xz' ? 'Install xz-utils and run the step again.' : undefined);
}

// ---------------------------------------------------------------------------------------------
// Engine
// ---------------------------------------------------------------------------------------------

export interface ProvisionEngineOptions {
  fetch: GatewayFetch;
  managedToolsDir: string;
  /** Where archives and .part files live until they are extracted. */
  downloadsDir: string;
  isOffline: () => boolean;
  /** From @fm1box/agent's Ollama adapter (or the built-in /api/pull client). */
  pullModel: PullModel;
  /** Make sure an Ollama able to serve `model` is running and return its base URL. */
  ensureOllama: (model: string) => Promise<string>;
  onStatus?: (job: ProvisionJobStatus) => void;
  /** Called when a managed tool has been installed. */
  onInstalled?: (dependency: string, installDir: string) => void | Promise<void>;
  log?: (level: 'info' | 'warn' | 'error', message: string) => void;
  stateFile?: string;
  runner?: Runner;
  platform?: NodeJS.Platform;
  arch?: string;
  env?: NodeJS.ProcessEnv;
}

export interface ProvisionStartRequest {
  plan: ProvisionPlan;
  /** Steps to run; defaults to the plan's default selection. */
  stepIds?: string[];
  /** The operator saw the sizes and agreed. Required for every step with needsConsent. */
  consent: boolean;
}

export interface ProvisionEngine {
  start(request: ProvisionStartRequest): ProvisionJobStatus;
  cancel(jobId?: string): boolean;
  status(jobId?: string): ProvisionJobStatus | null;
  /** Resolves when the job has finished (done, failed or cancelled). */
  wait(jobId?: string): Promise<ProvisionJobStatus | null>;
  readonly busy: boolean;
}

let jobSeq = 0;

export function createProvisionEngine(options: ProvisionEngineOptions): ProvisionEngine {
  const platform = options.platform ?? process.platform;
  const arch = options.arch ?? process.arch;
  const log = options.log ?? (() => undefined);
  let current: { status: ProvisionJobStatus; controller: AbortController; done: Promise<void> } | null = null;

  const snapshot = (s: ProvisionJobStatus): ProvisionJobStatus => ({ ...s, steps: s.steps.map((x) => ({ ...x })) });
  let lastPersist = 0;
  function publish(job: ProvisionJobStatus, force = false): void {
    options.onStatus?.(snapshot(job));
    const t = Date.now();
    if (options.stateFile && (force || t - lastPersist > 2000)) {
      lastPersist = t;
      void writeFileAtomic(options.stateFile, JSON.stringify(job)).catch(() => undefined);
    }
  }

  /** The release's own sha256sum.txt must agree with the digest bundled from discovery. */
  async function crossCheckChecksum(d: ProvisionDownload, signal: AbortSignal): Promise<void> {
    if (!d.checksumUrl) return;
    const res = await options.fetch(d.checksumUrl, { signal, timeoutMs: 30_000 }, { purpose: 'provision' });
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      throw new ProvisionError('checksum_source_unavailable', `could not fetch the release checksums (HTTP ${res.status})`, 'Try again later; nothing was installed.');
    }
    const sums = parseSha256Sums(await res.text());
    const published = sums[d.name];
    if (!published) throw new ProvisionError('checksum_source_mismatch', `the release's sha256sum.txt does not list ${d.name}`, 'The release layout changed since FM1box was built; nothing was installed.');
    if (d.sha256 && published !== d.sha256.toLowerCase()) {
      throw new ProvisionError('checksum_source_mismatch', `sha256sum.txt lists ${published} for ${d.name}, but FM1box was built expecting ${d.sha256}`, 'The published file differs from the release data verified at build time; nothing was installed. Update FM1box or install this tool yourself.');
    }
  }

  async function resolveDownloads(step: ProvisionStep, signal: AbortSignal): Promise<{ downloads: ProvisionDownload[]; installSubdir: string }> {
    if (step.downloads?.length) return { downloads: step.downloads, installSubdir: step.installSubdir ?? step.dependency };
    if (step.resolveFrom === ZIG_INDEX_URL) {
      const index = await fetchJson(options.fetch, ZIG_INDEX_URL, { signal, timeoutMs: 30_000 }, 'provision');
      const rel = parseZigIndex(index, platform, arch);
      if ('error' in rel) throw new ProvisionError('zig_index', rel.error, 'Install zig yourself from https://ziglang.org/download/ and put it on PATH.');
      return {
        downloads: [{ name: rel.url.split('/').pop()!, url: rel.url, sha256: rel.sha256, checksumUrl: null, sizeBytes: rel.sizeBytes, archive: archiveKindOf(rel.url) }],
        installSubdir: `zig/${rel.version}`,
      };
    }
    throw new ProvisionError('nothing_to_download', `step "${step.id}" has no download source`);
  }

  async function runDownloadExtract(step: ProvisionStep, st: ProvisionStepStatus, job: ProvisionJobStatus, signal: AbortSignal): Promise<void> {
    st.phase = 'resolving';
    publish(job);
    const { downloads, installSubdir } = await resolveDownloads(step, signal);
    const grandTotal = downloads.every((d) => d.sizeBytes !== null) ? downloads.reduce((s, d) => s + d.sizeBytes!, 0) : null;
    st.total = grandTotal;
    const archives: { file: string; kind: ArchiveKind }[] = [];
    let before = 0;
    for (const d of downloads) {
      if (!d.archive) throw new ProvisionError('unsupported_archive', `${d.name} is not an archive FM1box can extract`);
      st.phase = `verifying release checksums for ${d.name}`;
      publish(job);
      await crossCheckChecksum(d, signal);
      st.phase = `downloading ${d.name}`;
      const dest = path.join(options.downloadsDir, d.name);
      const result = await downloadFile({
        url: d.url, dest, sha256: d.sha256, expectedSize: d.sizeBytes, fetch: options.fetch, purpose: 'provision', signal,
        onProgress: (p) => {
          st.phase = p.phase === 'verifying' ? `verifying ${d.name}` : `downloading ${d.name}`;
          st.bytes = before + p.bytes;
          st.bytesPerSecond = p.bytesPerSecond;
          st.etaSeconds = p.phase === 'downloading' && p.etaSeconds !== null && grandTotal !== null && p.bytesPerSecond ? Math.round((grandTotal - st.bytes) / p.bytesPerSecond) : p.etaSeconds;
          publish(job);
        },
      });
      before += result.bytes;
      archives.push({ file: dest, kind: d.archive });
    }

    // Extract next to the final location, then swap: a failed extraction never leaves a half install.
    const finalDir = path.join(options.managedToolsDir, ...installSubdir.split('/'));
    const staging = `${finalDir}.extracting-${process.pid}`;
    await fsp.rm(staging, { recursive: true, force: true });
    try {
      for (const a of archives) {
        st.phase = `extracting ${path.basename(a.file)}`;
        st.bytesPerSecond = null;
        st.etaSeconds = null;
        publish(job, true);
        await extractArchive({ archive: a.file, kind: a.kind, destDir: staging, strip: step.dependency === 'zig' ? 1 : 0, runner: options.runner, platform, env: options.env, signal });
        if (signal.aborted) throw new DownloadError('cancelled', 'cancelled during extraction');
      }
      const expectBinary = step.dependency === 'ollama'
        ? (platform === 'win32' ? ['ollama.exe', path.join('bin', 'ollama.exe')] : [path.join('bin', 'ollama'), 'ollama'])
        : step.dependency === 'zig' ? [platform === 'win32' ? 'zig.exe' : 'zig'] : [];
      if (expectBinary.length) {
        let found = false;
        for (const rel of expectBinary) found ||= await isFile(path.join(staging, rel));
        if (!found) throw new ProvisionError('unexpected_archive_layout', `the extracted archive does not contain ${expectBinary[0]}`, 'The release layout changed; nothing was installed.');
      }
      await fsp.rm(finalDir, { recursive: true, force: true });
      await fsp.mkdir(path.dirname(finalDir), { recursive: true });
      await fsp.rename(staging, finalDir);
    } catch (err) {
      await fsp.rm(staging, { recursive: true, force: true }).catch(() => undefined);
      throw err;
    }
    // The archives are verified and installed: free the space.
    for (const a of archives) await fsp.rm(a.file, { force: true }).catch(() => undefined);
    st.result = finalDir;
    await options.onInstalled?.(step.dependency, finalDir);
  }

  async function runModelPull(step: ProvisionStep, st: ProvisionStepStatus, job: ProvisionJobStatus, signal: AbortSignal): Promise<void> {
    const model = step.model!;
    st.phase = 'starting Ollama';
    publish(job, true);
    const baseUrl = await options.ensureOllama(model);
    st.phase = `pulling ${model}`;
    st.total = step.downloadBytes;
    const meter = new RateMeter();
    await options.pullModel({
      model, baseUrl, fetch: options.fetch, signal,
      onProgress: (p) => {
        st.phase = p.status ? `${model}: ${p.status}` : `pulling ${model}`;
        if (p.totalBytes !== null) st.total = Math.max(p.totalBytes, 1);
        if (p.completedBytes !== null) {
          st.bytes = p.completedBytes;
          meter.update(Date.now(), p.completedBytes);
          st.bytesPerSecond = meter.bytesPerSecond;
          st.etaSeconds = meter.eta(p.completedBytes, st.total);
        }
        publish(job);
      },
    });
    st.result = model;
  }

  async function runJob(steps: ProvisionStep[], job: ProvisionJobStatus, signal: AbortSignal): Promise<void> {
    let failed = false;
    for (const step of steps) {
      const st = job.steps.find((s) => s.id === step.id)!;
      if (signal.aborted) {
        st.state = 'cancelled';
        continue;
      }
      if (failed && step.kind === 'model-pull') {
        // A model cannot be pulled when the Ollama step before it failed.
        st.state = 'skipped';
        st.error = { code: 'dependency_failed', message: 'Not run because an earlier step failed.', hint: null };
        continue;
      }
      st.state = 'running';
      st.bytes = 0;
      publish(job, true);
      try {
        if (options.isOffline()) throw new ProvisionError('offline', 'strict offline mode is on: downloads are blocked', 'Turn strict offline mode off in Settings while provisioning.');
        if (step.kind === 'download-extract') await runDownloadExtract(step, st, job, signal);
        else if (step.kind === 'model-pull') await runModelPull(step, st, job, signal);
        st.state = 'done';
        st.phase = null;
        st.etaSeconds = null;
        if (st.total !== null) st.bytes = st.total;
        log('info', `provisioning step ${step.id} finished`);
      } catch (err) {
        if (signal.aborted || (err instanceof DownloadError && err.code === 'cancelled')) {
          st.state = 'cancelled';
          st.phase = null;
        } else {
          failed = true;
          st.state = 'failed';
          st.phase = null;
          const code = err instanceof DownloadError || err instanceof ProvisionError ? err.code : err instanceof NetDeniedError ? `net_${err.code}` : 'provision_error';
          const hint = err instanceof DownloadError || err instanceof ProvisionError ? err.hint ?? null : err instanceof NetDeniedError ? 'Check strict offline mode and network settings.' : null;
          st.error = { code, message: errMessage(err), hint };
          log('error', `provisioning step ${step.id} failed: ${errMessage(err)}`);
        }
      }
      publish(job, true);
    }
    job.finishedAt = new Date().toISOString();
    job.state = signal.aborted || job.steps.some((s) => s.state === 'cancelled') ? 'cancelled' : job.steps.some((s) => s.state === 'failed') ? 'failed' : 'done';
    // Partial downloads stay on disk: the same steps can be started again and continue.
    job.resumable = job.state !== 'done' && (await pathExists(options.downloadsDir));
    publish(job, true);
  }

  return {
    get busy() {
      return current?.status.state === 'running';
    },
    start(request) {
      if (current?.status.state === 'running') throw new ProvisionError('busy', 'a provisioning job is already running', 'Wait for it to finish or cancel it first.');
      const wanted = request.stepIds ?? request.plan.steps.filter((s) => s.selectedByDefault).map((s) => s.id);
      const unknownIds = wanted.filter((id) => !request.plan.steps.some((s) => s.id === id));
      if (unknownIds.length) throw new ProvisionError('unknown_step', `the plan has no step(s) ${unknownIds.join(', ')}`, 'Call provision.plan again and use its step ids.');
      const steps = request.plan.steps.filter((s) => wanted.includes(s.id) && (s.kind === 'download-extract' || s.kind === 'model-pull'));
      if (steps.length === 0) throw new ProvisionError('nothing_to_do', 'none of the selected steps needs a download', 'Steps of kind "reuse" need no action; user-provided imports are done with provision.importPath.');
      const blocked = steps.filter((s) => s.blocked);
      if (blocked.length) throw new ProvisionError('blocked', `cannot start: ${blocked.map((s) => `${s.id}: ${s.blocked}`).join(' | ')}`);
      if (options.isOffline()) throw new ProvisionError('offline', 'strict offline mode is on: downloads are blocked', 'Turn strict offline mode off in Settings while provisioning.');
      if (steps.some((s) => s.needsConsent) && request.consent !== true) {
        throw new ProvisionError('consent_required', 'these downloads need the operator\'s consent', 'Show the sizes from provision.plan and pass consent: true once the operator agrees.');
      }
      const controller = new AbortController();
      const status: ProvisionJobStatus = {
        jobId: `prov_${Date.now().toString(36)}_${(++jobSeq).toString(36)}`, state: 'running', startedAt: new Date().toISOString(), finishedAt: null, resumable: false,
        steps: steps.map((s) => ({ id: s.id, title: s.title, state: 'pending', phase: null, bytes: null, total: s.downloadBytes, bytesPerSecond: null, etaSeconds: null, error: null, result: null })),
      };
      const done = runJob(steps, status, controller.signal).catch((err) => {
        status.state = 'failed';
        status.finishedAt = new Date().toISOString();
        log('error', `provisioning job crashed: ${errMessage(err)}`);
        publish(status, true);
      });
      current = { status, controller, done };
      publish(status, true);
      return snapshot(status);
    },
    cancel(jobId) {
      if (!current || current.status.state !== 'running' || (jobId && jobId !== current.status.jobId)) return false;
      current.controller.abort(new Error('cancelled by the operator'));
      return true;
    },
    status(jobId) {
      if (!current || (jobId && jobId !== current.status.jobId)) return null;
      return snapshot(current.status);
    },
    async wait(jobId) {
      if (!current || (jobId && jobId !== current.status.jobId)) return null;
      await current.done;
      return snapshot(current.status);
    },
  };
}

/**
 * Toolchain manager (main process): locate, verify, provision.
 *
 *   locate     settings path (toolchain.setPath) -> environment variable -> managed cache directories
 *   verify     sha256 of every contracted file against the manifest (or the install lock for archives whose
 *              per-file hashes come from a hash-verified archive)
 *   provision  resumable download through the host's network gateway, archive hash check, safe extraction
 *              (zip-slip guard) or the vendor installer run silently into the managed cache, then verify
 *
 * A toolchain that does not verify is never used: `require()` fails the tool call with remediation text.
 */
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { Unzip, UnzipInflate } from 'fflate';
import { fail } from '@fm1box/tools';
import { parseFwsc } from '@fm1box/hub';
import {
  AC79_PACK_CONTRACT, TOOLCHAINS, checkContract, contractIdentityText, getToolchainDef, hostKey, isInsideRoot, remediationFor,
  safeArchivePath, toolInvocation,
  type HostKey, type LogicalTool, type ToolchainArchive, type ToolchainDef, type ToolchainOrigin, type ToolchainStatus,
} from '../toolchains';
import { extractInnoSetup } from '../innosetup';
import { runProcess, sha256File, sha256Hex } from './exec';

/** The subset of `fetch` the manager uses; injected so downloads go through the host's network gateway. */
export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

/** Construction options of `ToolchainManager`. `platform` / `arch` default to the running process. */
export interface ToolchainManagerOptions {
  /** Directories searched for managed installations, in order. The first is where provisioning installs. */
  managedRoots: string[];
  /** JSON file that stores paths set with toolchain.setPath. */
  settingsFile: string;
  fetch: FetchLike;
  env?: NodeJS.ProcessEnv;
  platform?: string;
  arch?: string;
  log?: (level: 'debug' | 'info' | 'warn' | 'error', message: string) => void;
}

/** Options of `ToolchainManager.provision`; `onProgress` receives a fraction in [0, 1] and a message. */
export interface ProvisionOptions {
  signal?: AbortSignal;
  onProgress?: (fraction: number, message: string) => void;
  /** Replace an existing managed installation. */
  force?: boolean;
}

/** Result of `provision` / `harvestPackResources`: install root, verified status, logged steps and download facts. */
export interface ProvisionResult {
  id: string;
  root: string;
  status: ToolchainStatus;
  steps: Array<{ step: string; detail: string }>;
  download?: { url: string; bytes: number; sha256: string; resumedFrom: number };
}

const LOCK_NAME = '.fm1box-toolchain.json';
/** Windows: scanners hold handles on new files briefly; let rm retry instead of failing with EPERM. */
const RM_TREE = { recursive: true, force: true, maxRetries: 40, retryDelay: 500 } as const;

interface InstallLock {
  id: string;
  archiveUrl: string;
  archiveSha256: string;
  installedAt: string;
  fileCount: number;
  totalBytes: number;
  /** sha256 over the sorted "path:sha256" lines of every extracted file. */
  treeDigest: string;
  /** Hashes of the tools named in the manifest. */
  tools: Record<string, string>;
}

// ---------------------------------------------------------------------------------------------
// Download (resumable)
// ---------------------------------------------------------------------------------------------

/** Options of `downloadResumable`. `sha256` null skips the hash check. */
export interface DownloadOptions {
  url: string;
  dest: string;
  /** Expected size; 0 = unknown. */
  size: number;
  sha256: string | null;
  fetch: FetchLike;
  signal?: AbortSignal;
  onProgress?: (received: number, total: number) => void;
}

/**
 * Download to `dest` via `dest.part`, resuming a partial file with an HTTP Range request. The finished file
 * is hashed in full; a mismatch deletes it and fails with code "hash_mismatch".
 */
export async function downloadResumable(o: DownloadOptions): Promise<{ bytes: number; sha256: string; resumedFrom: number }> {
  mkdirSync(dirname(o.dest), { recursive: true });
  if (existsSync(o.dest)) {
    const sha = await sha256File(o.dest);
    if (!o.sha256 || sha === o.sha256) return { bytes: statSync(o.dest).size, sha256: sha, resumedFrom: statSync(o.dest).size };
    rmSync(o.dest);
  }
  const part = o.dest + '.part';
  let have = existsSync(part) ? statSync(part).size : 0;
  if (o.size && have > o.size) { rmSync(part); have = 0; }
  const resumedFrom = have;
  if (!(o.size && have === o.size)) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const headers: Record<string, string> = have > 0 ? { Range: `bytes=${have}-` } : {};
      const res = await o.fetch(o.url, { headers, signal: o.signal, redirect: 'follow' });
      if (res.status === 416 && have > 0) { rmSync(part, { force: true }); have = 0; continue; }
      if (!res.ok || !res.body) fail('download_failed', `GET ${o.url} answered HTTP ${res.status}`, { hint: 'Check the network connection; the download resumes where it stopped when you try again.', retryable: true });
      const append = res.status === 206 && have > 0;
      if (!append) have = 0;
      const total = o.size || have + Number(res.headers.get('content-length') ?? 0);
      const out = createWriteStream(part, { flags: append ? 'a' : 'w' });
      const reader = res.body.getReader();
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          have += value.length;
          if (!out.write(value)) await new Promise<void>((r) => out.once('drain', () => r()));
          o.onProgress?.(have, total);
        }
      } catch (e) {
        await new Promise<void>((r) => out.end(() => r()));
        if (o.signal?.aborted) fail('cancelled', 'Download cancelled; the partial file is kept and will be resumed.', { retryable: true });
        fail('download_failed', `Download of ${o.url} stopped after ${have} bytes: ${e instanceof Error ? e.message : String(e)}`, { hint: 'Try again: the partial file is kept and the download resumes.', retryable: true });
      }
      await new Promise<void>((r, j) => { out.once('error', j); out.end(() => r()); });
      break;
    }
  }
  const bytes = statSync(part).size;
  if (o.size && bytes !== o.size) {
    if (bytes > o.size) rmSync(part);
    fail('download_incomplete', `Downloaded ${bytes} of ${o.size} bytes from ${o.url}.`, { hint: 'Try again: the download resumes from the partial file.', retryable: true });
  }
  const sha = await sha256File(part);
  if (o.sha256 && sha !== o.sha256) {
    rmSync(part);
    fail('hash_mismatch', `The file downloaded from ${o.url} has sha256 ${sha}, expected ${o.sha256}. It was deleted.`, { hint: 'The server may be serving a different release. Do not use it; report the new hash so the pin can be reviewed.', retryable: false });
  }
  renameSync(part, o.dest);
  return { bytes, sha256: sha, resumedFrom };
}

// ---------------------------------------------------------------------------------------------
// Extraction
// ---------------------------------------------------------------------------------------------

/** Files unpacked by an extractor: relative path (forward slashes) -> sha256, plus the total size in bytes. */
export interface ExtractResult { files: Record<string, string>; totalBytes: number }

const MAX_FILES = 200_000;
const MAX_TOTAL = 4 * 1024 * 1024 * 1024;

/** Unpack a zip into `destRoot`. Every entry name goes through `safeArchivePath`; nothing can be written outside the root. */
export async function extractZip(zipPath: string, destRoot: string, opts: { stripPrefix?: string; signal?: AbortSignal; onProgress?: (bytes: number) => void } = {}): Promise<ExtractResult> {
  const root = resolve(destRoot);
  mkdirSync(root, { recursive: true });
  const files: Record<string, string> = {};
  let total = 0, count = 0;
  let failure: Error | null = null;
  const unzip = new Unzip((file) => {
    if (failure) return;
    let rel: string | null;
    try { rel = safeArchivePath(file.name, opts.stripPrefix); } catch (e) { failure = e as Error; return; }
    if (rel === null || file.name.endsWith('/')) return;
    const target = resolve(root, rel);
    if (!isInsideRoot(root, target, process.platform === 'win32')) { failure = new Error(`Archive entry "${file.name}" resolves outside the extraction root`); return; }
    if (++count > MAX_FILES) { failure = new Error(`Archive has more than ${MAX_FILES} files`); return; }
    const chunks: Uint8Array[] = [];
    file.ondata = (err, data, final) => {
      if (failure) return;
      if (err) { failure = err; return; }
      chunks.push(data);
      total += data.length;
      if (total > MAX_TOTAL) { failure = new Error('Archive expands to more than 4 GiB'); return; }
      if (final) {
        const buf = Buffer.concat(chunks);
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, buf);
        files[rel!] = sha256Hex(buf);
        opts.onProgress?.(total);
      }
    };
    file.start();
  });
  unzip.register(UnzipInflate);
  await new Promise<void>((res, rej) => {
    const s = createReadStream(zipPath, { highWaterMark: 1 << 20 });
    s.on('data', (c) => {
      if (opts.signal?.aborted) { s.destroy(new Error('cancelled')); return; }
      try { unzip.push(new Uint8Array((c as Buffer).buffer, (c as Buffer).byteOffset, (c as Buffer).length), false); } catch (e) { failure = e as Error; }
      if (failure) s.destroy(failure);
    });
    s.on('error', rej);
    s.on('end', () => { try { unzip.push(new Uint8Array(0), true); res(); } catch (e) { rej(e); } });
  });
  if (failure) throw failure;
  return { files, totalBytes: total };
}

/** Unpack a .tar.xz with the system `tar` after checking every listed name with `safeArchivePath`. */
export async function extractTarXz(tarPath: string, destRoot: string, opts: { stripPrefix?: string; signal?: AbortSignal } = {}): Promise<ExtractResult> {
  const root = resolve(destRoot);
  const list = await runProcess('tar', ['-tJf', tarPath], { cwd: dirname(tarPath), signal: opts.signal, timeoutMs: 600_000, maxOutput: 64 * 1024 * 1024 });
  if (list.code !== 0) fail('extract_failed', `tar could not list ${tarPath}: ${list.spawnError ?? list.stderr.slice(0, 400)}`, { hint: 'Install tar with xz support (GNU tar or bsdtar).' });
  const names = list.stdout.split(/\r?\n/).filter(Boolean);
  if (names.length > MAX_FILES) fail('extract_failed', `Archive has more than ${MAX_FILES} entries.`);
  for (const n of names) safeArchivePath(n, opts.stripPrefix); // throws UnsafeArchivePathError
  const stage = root + '.stage';
  rmSync(stage, RM_TREE);
  mkdirSync(stage, { recursive: true });
  const x = await runProcess('tar', ['-xJf', tarPath, '-C', stage, '--no-same-owner'], { cwd: dirname(tarPath), signal: opts.signal, timeoutMs: 900_000 });
  if (x.code !== 0) { rmSync(stage, RM_TREE); fail('extract_failed', `tar failed: ${x.stderr.slice(0, 400)}`); }
  const from = opts.stripPrefix ? join(stage, opts.stripPrefix) : stage;
  rmSync(root, RM_TREE);
  renameSync(from, root);
  rmSync(stage, RM_TREE);
  const files: Record<string, string> = {};
  let totalBytes = 0;
  for (const rel of walk(root)) {
    const p = join(root, rel);
    files[rel] = await sha256File(p);
    totalBytes += statSync(p).size;
  }
  return { files, totalBytes };
}

/**
 * Rename a freshly written directory. On Windows a virus scanner or the search indexer can hold handles on
 * new files for a moment, which makes the rename fail with EPERM/EBUSY/EACCES; retry for up to ~20 s.
 */
async function renameWithRetry(from: string, to: string): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try { renameSync(from, to); return; }
    catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (attempt >= 40 || (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES')) throw e;
      await new Promise((r) => setTimeout(r, 500));
    }
  }
}

function walk(root: string, rel = ''): string[] {
  const out: string[] = [];
  for (const e of readdirSync(join(root, rel), { withFileTypes: true })) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...walk(root, r));
    else if (e.isFile()) out.push(r);
  }
  return out;
}

function treeDigest(files: Record<string, string>): string {
  return sha256Hex(Object.keys(files).filter((p) => p !== LOCK_NAME).sort().map((p) => `${p}:${files[p]}`).join('\n'));
}

// ---------------------------------------------------------------------------------------------
// Manager
// ---------------------------------------------------------------------------------------------

interface Located { root: string; origin: ToolchainOrigin }

/**
 * Locates, verifies and provisions the toolchains of `TOOLCHAINS` on this host. Lookup order is the
 * setPath setting, then the toolchain's env var, then the managed roots. Failures are raised with `fail`
 * from `@fm1box/tools` (codes such as `unknown_toolchain`, `toolchain_missing`, `toolchain_hash_mismatch`).
 */
export class ToolchainManager {
  private readonly env: NodeJS.ProcessEnv;
  readonly host: string;
  readonly hostKey: HostKey | null;
  private hashCache = new Map<string, { size: number; mtimeMs: number; sha256: string }>();

  constructor(private readonly opts: ToolchainManagerOptions) {
    this.env = opts.env ?? process.env;
    const platform = opts.platform ?? process.platform;
    const arch = opts.arch ?? process.arch;
    this.host = `${platform}-${arch}`;
    this.hostKey = hostKey(platform, arch);
  }

  list(): readonly ToolchainDef[] { return TOOLCHAINS; }

  private def(id: string): ToolchainDef {
    const d = getToolchainDef(id);
    if (!d) fail('unknown_toolchain', `No toolchain "${id}".`, { hint: `Known ids: ${TOOLCHAINS.map((t) => t.id).join(', ')}` });
    return d;
  }

  private readSettings(): Record<string, string> {
    try {
      const j = JSON.parse(readFileSync(this.opts.settingsFile, 'utf8'));
      return j && typeof j.paths === 'object' && j.paths ? j.paths : {};
    } catch { return {}; }
  }

  /** Persist (or clear, with null) a user-provided installation path. Returns the status with the new setting. */
  async setPath(id: string, path: string | null): Promise<ToolchainStatus> {
    const def = this.def(id);
    const paths = this.readSettings();
    if (path === null) delete paths[def.id];
    else {
      const abs = resolve(path);
      if (!existsSync(abs) || !statSync(abs).isDirectory()) fail('not_a_directory', `"${abs}" is not a directory.`, { hint: 'Give the folder that contains the toolchain (for JieLi: the pi32 folder with bin/clang.exe).' });
      paths[def.id] = abs;
    }
    mkdirSync(dirname(this.opts.settingsFile), { recursive: true });
    writeFileSync(this.opts.settingsFile, JSON.stringify({ paths }, null, 2));
    return this.status(id);
  }

  /** Probe file that marks a toolchain root. */
  private marker(def: ToolchainDef): string {
    const first = Object.keys(def.contract)[0];
    if (first) return first;
    const t = Object.values(def.tools)[0];
    return def.flavor === 'zig' ? this.exe(t) : t;
  }
  private exe(rel: string): string { return this.host.startsWith('win32') && !/\.[a-z0-9]+$/i.test(rel) ? rel + '.exe' : rel; }

  /** Accept the root itself, its parent, a `bin` directory inside it, or well-known sub-layouts. */
  private rootCandidates(def: ToolchainDef, path: string): string[] {
    const c = [path, join(path, 'pi32'), dirname(path)];
    if (def.role === 'pack-resources') c.push(join(path, 'cpu', 'wl82', 'tools'));
    return c;
  }

  private locate(def: ToolchainDef): Located | null {
    const marker = this.marker(def);
    const tryPath = (p: string | undefined, origin: ToolchainOrigin): Located | null => {
      if (!p) return null;
      for (const root of this.rootCandidates(def, resolve(p))) if (existsSync(join(root, marker))) return { root, origin };
      return null;
    };
    const fromSettings = this.readSettings()[def.id];
    // A configured path wins even when it is wrong: it then reports `missing`/`hash-mismatch` for that path
    // instead of silently using something else.
    if (fromSettings) return tryPath(fromSettings, 'settings') ?? { root: resolve(fromSettings), origin: 'settings' };
    const fromEnv = def.envVar ? this.env[def.envVar] : undefined;
    if (fromEnv) return tryPath(fromEnv, 'env') ?? { root: resolve(fromEnv), origin: 'env' };
    for (const m of this.opts.managedRoots) {
      const hit = tryPath(join(m, def.id), 'managed');
      if (hit) return hit;
    }
    return null;
  }

  private async hash(path: string): Promise<string | null> {
    let st;
    try { st = statSync(path); } catch { return null; }
    if (!st.isFile()) return null;
    const c = this.hashCache.get(path);
    if (c && c.size === st.size && c.mtimeMs === st.mtimeMs) return c.sha256;
    const sha256 = await sha256File(path);
    this.hashCache.set(path, { size: st.size, mtimeMs: st.mtimeMs, sha256 });
    return sha256;
  }

  /** `full` re-hashes every extracted file of an install-lock toolchain (slow); the default checks the contracted files / named tools. */
  async status(id: string, o: { full?: boolean } = {}): Promise<ToolchainStatus> {
    const def = this.def(id);
    const base = {
      id: def.id, name: def.name, version: def.version, role: def.role, host: this.host, redistributable: def.redistributable,
      licence: def.licence.spdx ?? 'unknown (not published)',
    };
    const none = { root: null, origin: null, checked: 0, matched: 0, mismatches: [], mismatchCount: 0, identity: null };
    if (!this.hostKey || !def.hosts.includes(this.hostKey)) {
      return { ...base, ...none, state: 'unsupported-host', remediation: remediationFor(def, 'unsupported-host', this.host) };
    }
    const loc = this.locate(def);
    if (!loc) return { ...base, ...none, state: 'missing', remediation: remediationFor(def, 'missing', this.host) };

    let contract = def.contract;
    let lock: InstallLock | null = null;
    if (def.contractFrom === 'install-lock') {
      try { lock = JSON.parse(readFileSync(join(loc.root, LOCK_NAME), 'utf8')) as InstallLock; } catch { lock = null; }
      const arch = def.archives.find((a) => a.host === this.hostKey);
      if (!lock || lock.id !== def.id || !lock.tools || (arch?.sha256 && lock.archiveSha256 !== arch.sha256)) {
        const why = !lock ? `${LOCK_NAME} is absent: this copy was not installed from a hash-verified archive` : 'the install lock belongs to a different archive';
        const mm = [{ path: LOCK_NAME, expected: arch?.sha256 ?? '(archive hash not pinned)', actual: lock?.archiveSha256 ?? null }];
        return { ...base, ...none, root: loc.root, origin: loc.origin, state: 'hash-mismatch', mismatches: mm, mismatchCount: 1, remediation: `${remediationFor(def, 'hash-mismatch', this.host, mm)} (${why}.)` };
      }
      contract = lock.tools;
    }
    const actual: Record<string, string | null> = {};
    for (const p of Object.keys(contract)) actual[p] = await this.hash(join(loc.root, p));
    const bad = checkContract(contract, actual);
    if (lock && o.full && bad.length === 0) {
      const files: Record<string, string> = {};
      for (const rel of walk(loc.root)) if (rel !== LOCK_NAME) files[rel] = await sha256File(join(loc.root, rel));
      const digest = treeDigest(files);
      if (digest !== lock.treeDigest) bad.push({ path: '(whole tree)', expected: lock.treeDigest, actual: digest });
    }
    const checked = Object.keys(contract).length;
    if (bad.length) {
      const allMissing = bad.length === checked && bad.every((b) => b.actual === null);
      const state = allMissing ? 'missing' : 'hash-mismatch';
      return {
        ...base, root: loc.root, origin: loc.origin, state, checked, matched: checked - bad.length, mismatches: bad.slice(0, 8), mismatchCount: bad.length, identity: null,
        remediation: allMissing
          ? `Nothing of ${def.name} was found at "${loc.root}" (${loc.origin === 'settings' ? 'path set with toolchain.setPath' : loc.origin === 'env' ? `from ${def.envVar}` : 'managed cache'}). ${remediationFor(def, 'missing', this.host)}`
          : remediationFor(def, 'hash-mismatch', this.host, bad),
      };
    }
    const identity = sha256Hex(contractIdentityText(def.id, contract as Record<string, string>) + (lock ? `\ntree:${lock.treeDigest}` : ''));
    return { ...base, root: loc.root, origin: loc.origin, state: 'found', checked, matched: checked, mismatches: [], mismatchCount: 0, identity, remediation: null };
  }

  async statusAll(): Promise<ToolchainStatus[]> {
    const out: ToolchainStatus[] = [];
    for (const d of TOOLCHAINS) out.push(await this.status(d.id));
    return out;
  }

  /** Status that must be `found`; otherwise the tool call fails with the remediation as its hint. */
  async require(id: string): Promise<ToolchainStatus & { root: string; identity: string }> {
    const s = await this.status(id);
    if (s.state !== 'found' || !s.root || !s.identity) {
      fail(`toolchain_${s.state.replace('-', '_')}`, `${s.name}: ${s.state}.`, { hint: s.remediation ?? undefined, retryable: false, details: { id, state: s.state, root: s.root, mismatches: s.mismatches } });
    }
    return s as ToolchainStatus & { root: string; identity: string };
  }

  /** Absolute path + final arguments for a logical tool call on a verified toolchain. */
  invocation(status: { id: string; root: string }, tool: LogicalTool, args: readonly string[]): { file: string; args: string[] } {
    const def = this.def(status.id);
    const inv = toolInvocation(def, tool, args);
    return { file: join(status.root, ...inv.tool.split('/')), args: inv.args };
  }

  toolPath(status: { id: string; root: string }, name: string): string {
    const def = this.def(status.id);
    const rel = def.tools[name];
    if (!rel) fail('unknown_tool', `${def.id} has no tool "${name}".`);
    return join(status.root, ...(def.flavor === 'zig' ? this.exe(rel) : rel).split('/'));
  }

  private get installRoot(): string { return this.opts.managedRoots[0]; }

  async provision(id: string, o: ProvisionOptions = {}): Promise<ProvisionResult> {
    const def = this.def(id);
    const steps: ProvisionResult['steps'] = [];
    const log = (step: string, detail: string): void => { steps.push({ step, detail }); this.opts.log?.('info', `${def.id}: ${step}: ${detail}`); };
    if (!this.hostKey || !def.hosts.includes(this.hostKey)) fail('toolchain_unsupported_host', `${def.name} is not available for ${this.host}.`, { hint: remediationFor(def, 'unsupported-host', this.host) ?? undefined });
    if (!def.provision.supported) fail('not_provisionable', `${def.name} is not installed automatically.`, { hint: def.provision.how });
    const before = await this.status(id);
    if (before.state === 'found' && !o.force) {
      log('verify', `already installed at ${before.root} (${before.origin}); ${before.checked} file(s) match`);
      return { id, root: before.root!, status: before, steps };
    }
    if (def.role === 'pack-resources') fail('not_provisionable', `${def.name} is harvested from a firmware package, not downloaded.`, { hint: 'Call toolchain.provision with from=<path to a Felucca-family .fwsc>, or set AC79_SDK to an SDK checkout.' });
    const archive = def.archives.find((a) => a.host === this.hostKey) as ToolchainArchive | undefined;
    if (!archive) fail('toolchain_unsupported_host', `${def.name} has no archive for ${this.host}.`);
    const downloads = join(this.installRoot, 'downloads');
    const file = join(downloads, archive.url.split('/').pop()!.replace(/[^A-Za-z0-9._-]/g, '_').replace(/^(\d)/, `${def.id}-$1`));
    o.onProgress?.(0, `Downloading ${archive.url}`);
    const dl = await downloadResumable({
      url: archive.url, dest: file, size: archive.size, sha256: archive.sha256, fetch: this.opts.fetch, signal: o.signal,
      onProgress: (got, total) => o.onProgress?.(total ? (got / total) * 0.7 : 0, `Downloading ${Math.round(got / 1048576)} / ${Math.round(total / 1048576)} MiB`),
    });
    log('download', `${archive.url} -> ${dl.bytes} bytes, sha256 ${dl.sha256} (${archive.pinnedBy === 'vendor-index' ? 'matches the vendor index' : archive.pinnedBy === 'observed' ? 'matches the pinned observation' : 'not pinned'})${dl.resumedFrom ? `, resumed from byte ${dl.resumedFrom}` : ''}`);

    const dest = join(this.installRoot, def.id);
    const stage = `${dest}.installing`;
    rmSync(stage, RM_TREE);
    if (archive.kind === 'inno-setup') {
      // The vendor ships an Inno Setup installer only. It is NOT executed: it refuses to run without Code::Blocks
      // and always installs to C:\JL (observed 2026-12-01). Its payload is unpacked in-process instead; every
      // file's SHA-1 from the installer's own table is checked, then the vendor's sha256 contract below.
      o.onProgress?.(0.72, 'Unpacking the installer payload (not executing it)');
      const installer = new Uint8Array(readFileSync(file));
      mkdirSync(stage, { recursive: true });
      const root = resolve(stage);
      let count = 0, bytes = 0;
      const res = extractInnoSetup(installer, {
        select: (destination) => {
          const m = /^[Cc]:\\JL\\(.+)$/.exec(destination);
          return m ? safeArchivePath(m[1]) : null;
        },
        onFile: (rel, data) => {
          const target = resolve(root, rel);
          if (!isInsideRoot(root, target, true)) throw new Error(`Installer entry "${rel}" resolves outside the extraction root`);
          mkdirSync(dirname(target), { recursive: true });
          writeFileSync(target, data);
          count++; bytes += data.length;
        },
        onProgress: (f) => o.onProgress?.(0.72 + f * 0.2, 'Unpacking the installer payload'),
      });
      log('extract', `${count} files, ${bytes} bytes unpacked from the Inno Setup payload without running it (every per-file SHA-1 in the installer matched); skipped ${JSON.stringify(res.skipped)}`);
    } else {
      o.onProgress?.(0.75, 'Unpacking');
      const ex = archive.kind === 'zip'
        ? await extractZip(file, stage, { stripPrefix: archive.stripPrefix, signal: o.signal })
        : await extractTarXz(file, stage, { stripPrefix: archive.stripPrefix, signal: o.signal });
      const tools: Record<string, string> = {};
      for (const rel of Object.values(def.tools)) {
        const p = def.flavor === 'zig' ? this.exe(rel) : rel;
        if (!ex.files[p]) fail('extract_failed', `The archive does not contain ${p}.`);
        tools[p] = ex.files[p];
      }
      const lock: InstallLock = {
        id: def.id, archiveUrl: archive.url, archiveSha256: dl.sha256, installedAt: new Date().toISOString(),
        fileCount: Object.keys(ex.files).length, totalBytes: ex.totalBytes, treeDigest: treeDigest(ex.files), tools,
      };
      writeFileSync(join(stage, LOCK_NAME), JSON.stringify(lock, null, 2));
      log('extract', `${lock.fileCount} files, ${lock.totalBytes} bytes, tree digest ${lock.treeDigest}`);
    }
    rmSync(dest, RM_TREE);
    await renameWithRetry(stage, dest);
    this.hashCache.clear();
    o.onProgress?.(0.95, 'Verifying');
    const status = await this.status(id);
    if (status.state !== 'found') {
      fail('toolchain_hash_mismatch', `${def.name} was installed to ${dest} but does not verify: ${status.state}.`, { hint: status.remediation ?? undefined, details: { mismatches: status.mismatches } });
    }
    log('verify', `${status.checked}/${status.checked} contracted files match (${def.contractFrom}); identity ${status.identity}`);
    o.onProgress?.(1, 'Installed and verified');
    return { id, root: status.root!, status, steps, download: { url: archive.url, ...dl } };
  }

  /**
   * Copy the three AC79 packaging files out of a Felucca-family `.fwsc` (they are stored verbatim in every
   * such package) into the managed cache, each checked against its pinned sha256.
   */
  async harvestPackResources(fwscPath: string): Promise<ProvisionResult> {
    const def = this.def('ac79-pack-1.2.1');
    let pkg;
    try { pkg = parseFwsc(new Uint8Array(readFileSync(fwscPath)), { strict: false }); }
    catch (e) { fail('invalid_package', `"${fwscPath}" is not a readable .fwsc package: ${e instanceof Error ? e.message : String(e)}`); }
    const L = pkg.flashLayout;
    const found: Record<string, Uint8Array> = {};
    if (L.uboot) found['uboot.boot'] = pkg.flashRaw.slice(L.uboot.start, L.uboot.end);
    for (const area of [L.appArea, ...L.extraAreas]) {
      for (const r of area?.records ?? []) {
        if (r.kind !== 'file' || !r.range || r.range.end > pkg.flash.length) continue;
        if (r.name === 'cfg_tool.bin') found['cfg_tool.bin'] = pkg.flash.slice(r.range.start, r.range.end);
        if (r.name === 'eq_cfg_hw.bin') found['cfg/eq_cfg_hw.bin'] = pkg.flash.slice(r.range.start, r.range.end);
      }
    }
    const actual: Record<string, string | null> = {};
    for (const p of Object.keys(AC79_PACK_CONTRACT)) actual[p] = found[p] ? sha256Hex(found[p]) : null;
    const bad = checkContract(AC79_PACK_CONTRACT, actual);
    if (bad.length) {
      fail('pack_resources_mismatch', `"${fwscPath}" does not carry the pinned AC79 SDK files (${bad.map((b) => `${b.path}: ${b.actual ? 'different content' : 'absent'}`).join('; ')}).`, {
        hint: 'Use a package built by fm1-base, Felucca, SLOOP or Dinghy (they embed the SDK V1.2.1 files), or set AC79_SDK to a checkout of tag AC79NN_SDK_V1.2.1_2023-12-13.',
      });
    }
    const dest = join(this.installRoot, def.id);
    for (const [p, data] of Object.entries(found)) {
      const target = join(dest, ...p.split('/'));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, data);
    }
    writeFileSync(join(dest, 'SOURCE.txt'), `Harvested by FM1box from a firmware package (sha256 ${await sha256File(fwscPath)}).\nJieLi AC79 SDK ${def.version}, Apache-2.0. Hashes: ${JSON.stringify(AC79_PACK_CONTRACT)}\n`);
    this.hashCache.clear();
    const status = await this.status(def.id);
    return { id: def.id, root: dest, status, steps: [{ step: 'harvest', detail: `3 files from ${fwscPath}, all sha256 match the upstream pin` }] };
  }
}

/** True when `p` lies inside one of the manager's roots (used by build.clean to refuse deleting elsewhere). */
export function insideAny(roots: string[], p: string): boolean {
  const abs = resolve(p);
  return roots.some((r) => abs === resolve(r) || abs.startsWith(resolve(r) + sep));
}

/**
 * @fm1box/twin/node — the headless Twin for the agent, tests and batch evidence.
 *
 * The emulation itself runs in a `worker_threads` Worker (twin.worker.ts) that hosts the SAME pure classes
 * the AudioWorklet uses (HeadlessTwin -> TwinSession -> Fm1Emulator), so the Electron main process never
 * blocks. This file does the I/O around it: resolving firmware packages, writing evidence files, hashing.
 *
 * Deterministic work (open/input/screenshot/renderAudio/snapshots/compat/bench) uses the worker; live work
 * that only exists in the window (audible audition, Web MIDI devices, the on-screen session) is forwarded to
 * renderer services through `host.callRenderer` (registered by registerTwinUi()).
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync, appendFileSync, renameSync } from 'node:fs';
import { cpus } from 'node:os';
import { basename, dirname, extname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { z } from 'zod';
import { defineTool, fail, type HostServices, type ToolContext, type ToolDef, type ToolRegistry } from '@fm1box/tools';
import type { BenchResult, CompatRecord, LcdInfo, OpenRequest, OpenResult } from './headless.ts';
import { decodeWav, type AudioAnalysis } from './audio.ts';
import { PROVISIONAL_HIL_TOLERANCES, type HilResult, type HilTolerances } from './hardware/hil.ts';
import type { PairingConfidence } from './hardware/pairing.ts';
import type { SessionStatus } from './session.ts';
import { decodeSnapshotMeta } from './png.ts';
import { HARDWARE_UNAVAILABLE, captureFromDevice, getHardwareIo, openHardwareSession, type HardwareIo } from './device.ts';
import { SNAPSHOT_LIMITS, TIER_INFO, type FidelityTier } from './tiers.ts';
import { DEFAULT_MHZ } from './emulator.ts';
import BUNDLED_PROVENANCE from '../assets/fm1_web.wasm.json';

/** Options of registerTwinTools (core path, worker entry, worker factory, concurrency cap, main-process HardwareIo). */
export interface TwinToolOptions {
  /** Absolute path of fm1_web.wasm. Default: <resourcesDir>/twin/fm1_web.wasm, then the package's assets/ folder. */
  wasmPath?: string;
  /**
   * Path/URL of the bundled worker entry. The desktop shell passes
   * `import workerPath from '@fm1box/twin/worker?modulePath'` (electron-vite). Unset: run twin.worker.ts from
   * source through the dev loader (vitest / unbundled runs).
   */
  workerPath?: string | URL;
  /** Custom worker factory (tests). */
  createWorker?: (workerData: { wasm: Uint8Array | null }) => Worker;
  /** Upper bound for twin.compatBatch concurrency. Default: half the logical CPUs, at most 8. */
  maxWorkers?: number;
  /**
   * Device I/O for the hardware tier in the main process (USB audio capture + USB-MIDI). Unset: the
   * implementation installed with setHardwareIo() is used; when there is none the twin.hardware.* tools ask
   * the window (renderer service) and otherwise report "unavailable: no device bridge".
   */
  hardwareIo?: HardwareIo | null;
}

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
const HERE = (() => { try { return dirname(fileURLToPath(import.meta.url)); } catch { return process.cwd(); } })();

// ---------------------------------------------------------------------------------------------
// Worker client
// ---------------------------------------------------------------------------------------------

interface Pending { resolve: (v: unknown) => void; reject: (e: Error) => void }

/** One Twin worker: request/response over postMessage, failing every pending call if the worker dies. */
export class TwinWorkerClient {
  private readonly worker: Worker;
  private readonly pending = new Map<number, Pending>();
  private seq = 0;
  private dead: Error | null = null;
  readonly ready: Promise<void>;

  constructor(worker: Worker) {
    this.worker = worker;
    let onReady!: () => void, onFail!: (e: Error) => void;
    this.ready = new Promise<void>((res, rej) => { onReady = res; onFail = rej; });
    this.ready.catch(() => undefined);
    worker.on('message', (m: { ready?: boolean; id?: number; ok?: boolean; result?: unknown; error?: { code: string; message: string; tier?: string } }) => {
      if (m.ready) { onReady(); return; }
      const p = this.pending.get(m.id!);
      if (!p) return;
      this.pending.delete(m.id!);
      if (m.ok) p.resolve(m.result);
      else p.reject(Object.assign(new Error(m.error?.message ?? 'Twin worker error'), { code: m.error?.code ?? 'twin_error', tier: m.error?.tier }));
    });
    const die = (err: Error) => {
      if (this.dead) return;
      this.dead = err;
      onFail(err);
      for (const p of this.pending.values()) p.reject(err);
      this.pending.clear();
    };
    worker.on('error', (err) => die(Object.assign(new Error(`The Twin worker crashed: ${err.message}`), { code: 'twin_worker_crashed' })));
    worker.on('exit', (code) => die(Object.assign(new Error(`The Twin worker exited (code ${code})`), { code: 'twin_worker_exited' })));
  }
  get alive(): boolean { return !this.dead; }
  async call<T>(method: string, args: unknown[] = [], signal?: AbortSignal): Promise<T> {
    await this.ready;
    if (this.dead) throw this.dead;
    const id = ++this.seq;
    return await new Promise<T>((res, rej) => {
      const onAbort = () => {
        // a render inside the worker cannot be interrupted: stop the worker (its sessions are lost)
        void this.terminate();
        rej(Object.assign(new Error('Cancelled: the Twin worker was stopped (its sessions are closed)'), { code: 'cancelled' }));
      };
      if (signal?.aborted) { onAbort(); return; }
      signal?.addEventListener('abort', onAbort, { once: true });
      this.pending.set(id, {
        resolve: (v) => { signal?.removeEventListener('abort', onAbort); res(v as T); },
        reject: (e) => { signal?.removeEventListener('abort', onAbort); rej(e); },
      });
      this.worker.postMessage({ id, method, args });
    });
  }
  async terminate(): Promise<void> {
    if (!this.dead) this.dead = Object.assign(new Error('The Twin worker was stopped'), { code: 'twin_worker_stopped' });
    for (const p of this.pending.values()) p.reject(this.dead);
    this.pending.clear();
    await this.worker.terminate().catch(() => undefined);
  }
}

// ---------------------------------------------------------------------------------------------
// Service
// ---------------------------------------------------------------------------------------------

export interface FirmwareSource {
  kind: 'library' | 'file' | 'project-build';
  label: string;
  path: string;
  firmwareId?: string;
  version?: string;
  sha256: string;
  bytes: number;
}

interface SessionMeta { sessionId: string; tier: FidelityTier; label: string; source: FirmwareSource | { kind: 'project-sim'; label: string }; openedAt: string; mhz: number | null; jit: boolean | null }

const SourceInput = {
  firmwareId: z.string().min(1).max(200).optional().describe('Firmware id from the hub library (hub.library / hub.search), e.g. "hub:felucca".'),
  version: z.string().max(80).optional().describe('Version of that firmware (default: the first downloaded one).'),
  path: z.string().max(1024).optional().describe('Path of a .fwsc package: absolute, or relative to the open project.'),
  source: z.enum(['project-build', 'project-sim']).optional().describe('"project-build": the newest .fwsc under the open project\'s build/ folder (binary-emu). "project-sim": simulate the open project (NOT binary-compatible evidence).'),
};

/** Main-process side of the Twin tools: worker lifecycle, firmware resolution, evidence files, captures. */
export class TwinService {
  readonly host: HostServices;
  readonly registry: ToolRegistry;
  readonly options: TwinToolOptions;
  private main: TwinWorkerClient | null = null;
  private wasmCache: { path: string; bytes: Uint8Array; provenance: Record<string, unknown> | null } | null | undefined;
  readonly sessions = new Map<string, SessionMeta>();

  constructor(registry: ToolRegistry, host: HostServices, options: TwinToolOptions = {}) {
    this.registry = registry;
    this.host = host;
    this.options = options;
  }

  // ---- core + worker ---------------------------------------------------------------------------------

  /** Locate the emulator core. Null when it is not shipped (binary-emu tools then fail with `no_core`). */
  wasm(): { path: string; bytes: Uint8Array; provenance: Record<string, unknown> | null } | null {
    if (this.wasmCache !== undefined) return this.wasmCache;
    const candidates = [
      this.options.wasmPath, process.env.FM1BOX_TWIN_WASM,
      join(this.host.resourcesDir, 'twin', 'fm1_web.wasm'), join(this.host.resourcesDir, 'fm1_web.wasm'),
      resolve(HERE, '../assets/fm1_web.wasm'), resolve(HERE, 'assets/fm1_web.wasm'),
      resolve(process.cwd(), 'packages/twin/assets/fm1_web.wasm'), resolve(process.cwd(), 'system/packages/twin/assets/fm1_web.wasm'),
    ].filter((p): p is string => !!p);
    const path = candidates.find((p) => existsSync(p));
    if (!path) { this.wasmCache = null; return null; }
    let provenance: Record<string, unknown> | null = null;
    try { provenance = JSON.parse(readFileSync(`${path}.json`, 'utf8')) as Record<string, unknown>; } catch { provenance = null; }
    const bytes = new Uint8Array(readFileSync(path));
    // a bundled build copies the core under a hashed name without its .json: use the package's own record
    // when (and only when) the hashes agree
    if (!provenance && (BUNDLED_PROVENANCE as { sha256?: string }).sha256 === sha256(bytes)) provenance = { ...BUNDLED_PROVENANCE };
    this.wasmCache = { path, bytes, provenance };
    return this.wasmCache;
  }

  spawnWorker(): TwinWorkerClient {
    const wasm = this.wasm();
    const workerData = { wasm: wasm ? wasm.bytes : null };
    if (this.options.createWorker) return new TwinWorkerClient(this.options.createWorker(workerData));
    let entry: string | URL | undefined = this.options.workerPath ?? process.env.FM1BOX_TWIN_WORKER;
    if (!entry) {
      const dev = join(HERE, 'twin.worker.dev.mjs');
      if (!existsSync(dev) || !existsSync(join(HERE, 'twin.worker.ts'))) {
        fail('twin_worker_unavailable', 'The Twin worker entry was not found.', {
          hint: 'The app shell must pass registerTwinTools(registry, host, { workerPath }) with `import workerPath from "@fm1box/twin/worker?modulePath"` (electron-vite).',
        });
      }
      entry = dev;
    }
    return new TwinWorkerClient(new Worker(entry, { workerData }));
  }

  private worker(): TwinWorkerClient {
    if (!this.main || !this.main.alive) {
      if (this.main) this.sessions.clear(); // the previous worker died: its sessions went with it
      this.main = this.spawnWorker();
    }
    return this.main;
  }
  call<T>(method: string, args: unknown[], ctx?: Pick<ToolContext, 'signal'>): Promise<T> {
    return this.rethrow(this.worker().call<T>(method, args, ctx?.signal));
  }
  private async rethrow<T>(p: Promise<T>): Promise<T> {
    try { return await p; }
    catch (err) {
      const e = err as { code?: string; message?: string; tier?: string };
      return fail(e.code ?? 'twin_error', e.message ?? String(err), {
        hint: e.code === 'no_session' ? 'Open a session with twin.open first.' : e.tier === 'project-sim' ? 'Use the binary-emu tier (a .fwsc package) for this.' : undefined,
        details: e.tier ? { tier: e.tier } : undefined,
      });
    }
  }
  async dispose(): Promise<void> {
    this.sessions.clear();
    if (this.main) await this.main.terminate();
    this.main = null;
  }

  /** The main-process device I/O, if one is installed. */
  hardwareIo(): HardwareIo | null {
    return this.options.hardwareIo === undefined ? getHardwareIo() : this.options.hardwareIo;
  }

  // ---- sources -----------------------------------------------------------------------------------------

  private projectDirOrNull(): string | null {
    try { return this.host.getStore() ? this.host.requireProjectDir() : null; } catch { return null; }
  }
  /** Evidence directory: `<project>/reports/twin` when a project is open, else the app cache. */
  evidenceDir(sub = ''): string {
    const project = this.projectDirOrNull();
    const dir = project ? join(project, 'reports', 'twin', sub) : join(this.host.cacheDir('twin'), sub);
    mkdirSync(dir, { recursive: true });
    return dir;
  }
  /** Where a tool may write: a project-relative path, or a file name inside the evidence directory. */
  outputPath(requested: string | undefined, defaultName: string, sub = ''): string {
    if (!requested) return join(this.evidenceDir(sub), defaultName);
    if (isAbsolute(requested)) {
      const cache = this.host.cacheDir('twin');
      const project = this.projectDirOrNull();
      const abs = resolve(requested);
      const inside = (root: string | null) => !!root && (abs === resolve(root) || abs.startsWith(resolve(root) + (process.platform === 'win32' ? '\\' : '/')));
      if (!inside(project) && !inside(cache)) fail('path_outside_project', `Refusing to write outside the open project and the Twin cache: ${requested}`, { hint: 'Pass a path relative to the project, or omit it to use reports/twin/.' });
      mkdirSync(dirname(abs), { recursive: true });
      return abs;
    }
    const abs = this.host.resolveInProject(requested);
    mkdirSync(dirname(abs), { recursive: true });
    return abs;
  }

  projectBuildPackages(): { path: string; bytes: number; modified: string }[] {
    const dir = this.projectDirOrNull();
    if (!dir) return [];
    const out: { path: string; bytes: number; modified: string }[] = [];
    const walk = (d: string, depth: number) => {
      let names: string[];
      try { names = readdirSync(d); } catch { return; }
      for (const n of names) {
        const p = join(d, n);
        let st;
        try { st = statSync(p); } catch { continue; }
        if (st.isDirectory()) { if (depth < 4) walk(p, depth + 1); }
        else if (extname(n).toLowerCase() === '.fwsc') out.push({ path: p, bytes: st.size, modified: st.mtime.toISOString() });
      }
    };
    walk(join(dir, 'build'), 0);
    return out.sort((a, b) => b.modified.localeCompare(a.modified));
  }

  async library(): Promise<{ root: string; items: { id: string; name: string; packages: { version: string; sha256: string; size: number; present: boolean; identity?: string | null }[] }[] } | null> {
    if (!this.registry.has('hub.library')) return null;
    const r = await this.registry.invoke<{ items: { id: string; name: string; packages?: { version: string; sha256: string; size: number; present: boolean; identity?: string | null }[] }[]; root: string }>('hub.library', {}, { source: 'system' });
    if (!r.ok) return fail('hub_unavailable', `hub.library failed: ${r.error.message}`);
    return { root: r.data.root, items: r.data.items.map((i) => ({ id: i.id, name: i.name, packages: i.packages ?? [] })) };
  }

  /** Resolve a firmware package from a tool input to bytes on disk. */
  async resolvePackage(input: { firmwareId?: string; version?: string; path?: string; source?: string }): Promise<FirmwareSource & { data: Uint8Array }> {
    let source: Omit<FirmwareSource, 'sha256' | 'bytes'>;
    if (input.firmwareId) {
      const lib = await this.library();
      if (!lib) fail('hub_unavailable', 'The firmware library (hub.library) is not available.', { hint: 'Pass a .fwsc path instead.' });
      const item = lib.items.find((i) => i.id === input.firmwareId);
      if (!item) fail('not_found', `"${input.firmwareId}" has no package in the firmware library.`, { hint: `Download it with hub.download first. In the library: ${lib.items.map((i) => i.id).slice(0, 12).join(', ') || 'nothing'}` });
      const present = item.packages.filter((p) => p.present);
      const pkg = input.version ? present.find((p) => p.version === input.version) : present[0];
      if (!pkg) fail('not_found', input.version ? `${item.name} has no downloaded version "${input.version}" (downloaded: ${present.map((p) => p.version).join(', ') || 'none'}).` : `${item.name} has no downloaded package.`, { hint: 'Use hub.download.' });
      source = { kind: 'library', label: `${item.name} ${pkg.version}`, path: join(lib.root, 'blobs', pkg.sha256), firmwareId: item.id, version: pkg.version };
    } else if (input.path) {
      const abs = isAbsolute(input.path) ? resolve(input.path) : this.host.resolveInProject(input.path);
      source = { kind: 'file', label: basename(abs), path: abs };
    } else if (input.source === 'project-build') {
      const found = this.projectBuildPackages()[0];
      if (!found) fail('no_build', 'The open project has no .fwsc package under build/.', { hint: 'Build the project first, or open a library firmware / a .fwsc path.' });
      source = { kind: 'project-build', label: `project build ${basename(found.path)}`, path: found.path };
    } else {
      return fail('invalid_input', 'Name a firmware: firmwareId (hub library), path (.fwsc) or source "project-build".');
    }
    if (!existsSync(source.path)) fail('not_found', `Firmware package not found: ${source.path}`);
    const st = statSync(source.path);
    if (!st.isFile() || st.size < 0x400 || st.size > 16 << 20) fail('invalid_package', `Not a plausible .fwsc package (${st.size} bytes): ${source.path}`);
    const data = new Uint8Array(readFileSync(source.path));
    return { ...source, sha256: sha256(data), bytes: data.length, data };
  }

  // ---- sessions ------------------------------------------------------------------------------------------

  async open(input: { firmwareId?: string; version?: string; path?: string; source?: string; tier?: FidelityTier; mhz?: number; jit?: boolean; bootMs?: number; snapshot?: string; label?: string; instrumentId?: string; graphId?: string; screenId?: string }, ctx?: ToolContext): Promise<Record<string, unknown>> {
    const wantsSim = input.source === 'project-sim' || input.tier === 'project-sim';
    if (input.tier === 'hardware') fail('tier_unavailable', this.hardwareIo() ? 'Hardware sessions are real-time: use twin.hardware.capture (script + record) instead of twin.open.' : HARDWARE_UNAVAILABLE, { hint: 'twin.hardware.devices lists attached devices; twin.hardware.capture sends a MIDI script to the FM-1 and records its audio.' });
    let req: OpenRequest, meta: SessionMeta['source'], mhz: number | null = null, jit: boolean | null = null;
    if (wantsSim) {
      const project = this.host.requireProject();
      req = { tier: 'project-sim', project: project as unknown as OpenRequest['project'], bootMs: input.bootMs ?? 100, instrumentId: input.instrumentId, graphId: input.graphId, screenId: input.screenId, label: input.label };
      meta = { kind: 'project-sim', label: `project "${project.name}" (simulation)` };
    } else {
      if (!this.wasm()) fail('no_core', 'The emulator core (fm1_web.wasm) was not found.', { hint: 'Build it with `node system/scripts/build-emu.mjs` or ship it under resources/twin/.' });
      const pkg = await this.resolvePackage(input);
      const { data, ...src } = pkg;
      mhz = input.mhz ?? DEFAULT_MHZ; jit = input.jit !== false;
      req = { tier: 'binary-emu', package: data, mhz, jit, bootMs: input.bootMs, label: input.label ?? src.label };
      if (input.snapshot) req.snapshot = new Uint8Array(readFileSync(this.snapshotPath(input.snapshot)));
      meta = src;
    }
    const r = await this.call<OpenResult>('open', [req], ctx);
    this.sessions.set(r.sessionId, { sessionId: r.sessionId, tier: r.tier, label: input.label ?? meta.label, source: meta, openedAt: new Date().toISOString(), mhz, jit });
    return {
      sessionId: r.sessionId, tier: r.tier, tierLabel: r.tierLabel, source: meta,
      unmodelled: r.unmodelled.map((u) => ({ id: u.id, peripheral: u.peripheral, effect: u.effect })), doesNotProve: r.doesNotProve,
      bootWallMs: r.bootWallMs, lcd: r.lcd, status: compactStatus(r.status), wasm: this.wasm()?.provenance ?? null,
    };
  }

  // ---- snapshots -------------------------------------------------------------------------------------------

  snapshotDir(): string {
    const project = this.projectDirOrNull();
    const dir = project ? join(project, '.fm1box', 'twin', 'snapshots') : join(this.host.cacheDir('twin'), 'snapshots');
    mkdirSync(dir, { recursive: true });
    return dir;
  }
  snapshotPath(nameOrPath: string): string {
    if (isAbsolute(nameOrPath) || /[\\/]/.test(nameOrPath)) {
      const abs = isAbsolute(nameOrPath) ? resolve(nameOrPath) : this.host.resolveInProject(nameOrPath);
      if (!existsSync(abs)) fail('not_found', `Snapshot file not found: ${abs}`);
      return abs;
    }
    const p = join(this.snapshotDir(), `${safeName(nameOrPath)}.fm1snap`);
    if (!existsSync(p)) fail('not_found', `No snapshot named "${nameOrPath}".`, { hint: 'List them with twin.snapshot.list.' });
    return p;
  }
  listSnapshots(): Record<string, unknown>[] {
    const dir = this.snapshotDir();
    const out: Record<string, unknown>[] = [];
    for (const n of readdirSync(dir).filter((f) => f.endsWith('.fm1snap')).sort()) {
      const p = join(dir, n);
      try {
        const { meta } = decodeSnapshotMeta(new Uint8Array(readFileSync(p)));
        out.push({ name: n.replace(/\.fm1snap$/, ''), path: p, bytes: statSync(p).size, firmware: meta.firmware ?? null, packageSha256: meta.packageSha256 ?? null, packageFnv: meta.packageFnv, createdAt: meta.createdAt ?? null, emulatedMs: meta.emulatedMs, flashRevision: meta.flashRevision });
      } catch (err) { out.push({ name: n, path: p, error: (err as Error).message }); }
    }
    return out;
  }

  // ---- compat ------------------------------------------------------------------------------------------------

  wasmSha(): string { return String(this.wasm()?.provenance?.sha256 ?? (this.wasm() ? sha256(this.wasm()!.bytes) : 'none')); }

  /** Run the probe in `client` and write the screenshot + record next to each other. */
  async probe(client: TwinWorkerClient, pkg: FirmwareSource & { data: Uint8Array }, opts: { mhz: number; jit: boolean; outDir: string }, signal?: AbortSignal): Promise<Record<string, unknown>> {
    const { record, png } = await client.call<{ record: CompatRecord; png: Uint8Array | null }>('compat', [pkg.data, { mhz: opts.mhz, jit: opts.jit }], signal);
    const stem = `compat-${safeName(pkg.firmwareId ?? pkg.label)}-${pkg.sha256.slice(0, 12)}`;
    let screenshot: { path: string; sha256: string } | null = null;
    if (png) {
      const p = join(opts.outDir, `${stem}.png`);
      writeFileSync(p, png);
      screenshot = { path: p, sha256: sha256(png) };
    }
    const full = {
      ...record, firmware: { id: pkg.firmwareId ?? null, version: pkg.version ?? null, label: pkg.label, kind: pkg.kind, sha256: pkg.sha256, path: pkg.path },
      evidence: { screenshot: screenshot?.path ?? null, screenshotSha256: screenshot?.sha256 ?? null, record: join(opts.outDir, `${stem}.json`) },
      emulator: this.wasm()?.provenance ?? null, host: hostInfo(), ranAt: new Date().toISOString(),
    };
    writeFileSync(full.evidence.record, JSON.stringify(full, null, 2));
    return full;
  }

  // ---- device captures -----------------------------------------------------------------------------------------

  /** `<project>/reports/captures` (or the app cache when no project is open). */
  captureDir(): string {
    const project = this.projectDirOrNull();
    const dir = project ? join(project, 'reports', 'captures') : join(this.host.cacheDir('twin'), 'captures');
    mkdirSync(dir, { recursive: true });
    return dir;
  }

  /** Write a finished capture (renderer outcome) as WAV + MID + JSON with authoritative sha256s. */
  saveCapture(r: Record<string, unknown> & { name: string; wavBase64?: string; smfBase64?: string; wavPath?: string; smfPath?: string; manifest: { files: { wav: { sha256: string } } } }): Record<string, unknown> {
    const dir = this.captureDir();
    const stem = safeName(r.name);
    const wavPath = join(dir, `${stem}.wav`), midPath = join(dir, `${stem}.mid`), jsonPath = join(dir, `${stem}.json`);
    const { wavBase64, smfBase64, wavPath: writtenWav, smfPath: writtenMid, ...outcome } = r;
    if (wavBase64 !== undefined) writeFileSync(wavPath, Buffer.from(wavBase64, 'base64'));
    else if (writtenWav && resolve(writtenWav) !== resolve(wavPath)) writeFileSync(wavPath, readFileSync(writtenWav));
    if (smfBase64 !== undefined) writeFileSync(midPath, Buffer.from(smfBase64, 'base64'));
    else if (writtenMid && resolve(writtenMid) !== resolve(midPath)) writeFileSync(midPath, readFileSync(writtenMid));
    const wav = new Uint8Array(readFileSync(wavPath)), mid = new Uint8Array(readFileSync(midPath));
    const files = { wav: { path: wavPath, sha256: sha256(wav), bytes: wav.length }, mid: { path: midPath, sha256: sha256(mid), bytes: mid.length }, manifest: { path: jsonPath } };
    const notes = [...((outcome.notes as string[] | undefined) ?? [])];
    if (files.wav.sha256 !== r.manifest.files.wav.sha256) notes.push(`The WAV hash computed by the window (${r.manifest.files.wav.sha256.slice(0, 12)}…) differs from the file on disk (${files.wav.sha256.slice(0, 12)}…).`);
    const record = { schema: 'fm1box.twin.capture/1', savedAt: new Date().toISOString(), ...outcome, notes, files, claims: TIER_INFO.hardware.proves, doesNotProve: TIER_INFO.hardware.doesNotProve };
    writeFileSync(jsonPath, JSON.stringify(record, null, 2));
    const act = outcome.activity as { latencyMs: unknown; rmsOnMedianDb: number | null; rmsOffMedianDb: number | null; onOffContrastDb: number | null; floorDb: number | null } | undefined;
    const health = outcome.health as { digitalSilence: boolean; clipRuns: number; dropouts: unknown[]; sixteenBitGrid: boolean; channelsIdentical: boolean } | undefined;
    return {
      tier: 'hardware', simulated: false, validatedOnHardware: false, name: stem, files,
      seconds: outcome.seconds, sampleRate: outcome.sampleRate, analysis: outcome.analysis,
      latencyMs: act?.latencyMs ?? null, rmsOnMedianDb: act?.rmsOnMedianDb ?? null, rmsOffMedianDb: act?.rmsOffMedianDb ?? null, onOffContrastDb: act?.onOffContrastDb ?? null, floorDb: act?.floorDb ?? null,
      health: health ? { digitalSilence: health.digitalSilence, clipRuns: health.clipRuns, dropouts: health.dropouts.length, sixteenBitGrid: health.sixteenBitGrid, channelsIdentical: health.channelsIdentical } : null,
      drift: outcome.drift, midi: { sent: outcome.sent, refused: outcome.refused, received: outcome.received }, device: outcome.device,
      pairing: (outcome.manifest as { pairing?: unknown } | undefined)?.pairing ?? null,
      warnings: ((outcome.warnings as { code: string; message: string }[] | undefined) ?? []).map((w) => `${w.code}: ${w.message}`).slice(0, 12),
      notes: notes.slice(0, 12),
    };
  }

  /** Resolve a capture reference (manifest path or name) to its JSON record. */
  readCapture(ref: string): { path: string; record: Record<string, unknown> & { files: { wav: { path: string; sha256: string } }; sentEvents: { atMs: number; bytes: number[] }[]; seconds: number; sampleRate: number; manifest?: { pairing?: { confidence?: string } } } } {
    let path: string;
    if (/\.json$/i.test(ref) || /[\\/]/.test(ref)) path = isAbsolute(ref) ? resolve(ref) : this.host.resolveInProject(ref);
    else path = join(this.captureDir(), `${safeName(ref)}.json`);
    if (!existsSync(path)) fail('not_found', `Capture record not found: ${path}`, { hint: 'Pass the .json written by twin.capture.stop, or its name.' });
    const record = JSON.parse(readFileSync(path, 'utf8'));
    if (record?.schema !== 'fm1box.twin.capture/1') fail('invalid_input', `${path} is not a capture record (schema ${record?.schema ?? 'missing'}).`);
    return { path, record };
  }

  /** twin.capture.compare: emulator render of the capture's MIDI, then runHil in the worker. */
  async compareCapture(i: { capture: string; firmwareId?: string; version?: string; path?: string; source?: string; mhz?: number; bootMs: number; maxLagMs: number; tolerances?: Partial<HilTolerances> }, ctx: ToolContext): Promise<Record<string, unknown>> {
    if (!this.wasm()) fail('no_core', 'The emulator core (fm1_web.wasm) was not found.');
    const { path: capPath, record } = this.readCapture(i.capture);
    const wavBytes = new Uint8Array(readFileSync(record.files.wav.path));
    if (sha256(wavBytes) !== record.files.wav.sha256) fail('capture_changed', `The capture WAV no longer matches its recorded sha256: ${record.files.wav.path}`);
    const cap = decodeWav(wavBytes);
    const script = record.sentEvents.filter((e) => e.atMs >= 0).map((e) => ({ atMs: e.atMs, midi: e.bytes }));
    const durationMs = Math.max(100, Math.round((cap.channels[0]!.length / cap.sampleRate) * 1000));
    const opened = await this.open({ firmwareId: i.firmwareId, version: i.version, path: i.path, source: i.source === 'project-build' ? 'project-build' : undefined, mhz: i.mhz, bootMs: i.bootMs }, ctx);
    const id = opened.sessionId as string;
    let refWav: Uint8Array;
    try {
      const r = await this.call<{ wav: Uint8Array }>('renderAudio', [id, { script, durationMs, format: 'float32' }], ctx);
      refWav = r.wav;
    } finally { await this.call('close', [id]).catch(() => undefined); this.sessions.delete(id); }
    const ref = decodeWav(refWav);
    let refL: Float32Array = ref.channels[0]!, refR: Float32Array | null = ref.channels[1] ?? null;
    if (ref.sampleRate !== cap.sampleRate) {
      const rs = await this.call<{ l: Float32Array; r: Float32Array | null }>('resample', [{ l: refL, r: refR, ratio: cap.sampleRate / ref.sampleRate }], ctx);
      refL = rs.l; refR = rs.r;
    }
    const tolerances = { ...PROVISIONAL_HIL_TOLERANCES, ...(i.tolerances ?? {}), provisional: true as const };
    const pairing = (record.manifest?.pairing?.confidence ?? 'unknown') as PairingConfidence;
    const hil = await this.call<HilResult>('hil', [{ capture: { l: cap.channels[0]!, r: cap.channels[1] ?? null, sampleRate: cap.sampleRate }, reference: { l: refL, r: refR, sampleRate: cap.sampleRate }, simulated: false, pairingConfidence: pairing, tolerances, maxLagMs: i.maxLagMs }], ctx);
    const stem = basename(capPath).replace(/\.json$/i, '');
    const fwStem = safeName(String((opened.source as { label?: string }).label ?? i.firmwareId ?? 'firmware'));
    const refPath = join(dirname(capPath), `${stem}.reference-${fwStem}.wav`);
    writeFileSync(refPath, refWav);
    const reportPath = join(dirname(capPath), `${stem}.compare-${fwStem}.json`);
    const a = hil.align;
    const report = {
      schema: 'fm1box.twin.hil/1', ranAt: new Date().toISOString(), capture: { path: capPath, wav: record.files.wav }, reference: { path: refPath, sha256: sha256(refWav), firmware: opened.source, tier: 'binary-emu', bootMs: i.bootMs, emulator: this.wasm()?.provenance ?? null },
      script: { events: script.length, durationMs }, ...hil,
    };
    writeFileSync(reportPath, JSON.stringify(report, null, 2));
    return {
      hil: hil.hil, pass: hil.pass, reasons: hil.reasons, validatedOnHardware: false, scope: hil.scope, reportPath, referencePath: refPath,
      firmware: opened.source, pairingConfidence: hil.pairingConfidence, tolerances: hil.tolerances,
      measured: {
        lagMs: +((a.lagFrames * 1000) / cap.sampleRate).toFixed(2), gainDb: a.gainDb, correlation: a.comparison.correlation === null ? null : +a.comparison.correlation.toFixed(4), globalXcorr: a.correlation,
        residualDb: a.comparison.residualDb === null ? null : +a.comparison.residualDb.toFixed(2), spectralMeanAbsDiffDb: a.spectrum.meanAbsDiffDb, spectralMaxAbsDiffDb: a.spectrum.maxAbsDiffDb,
        driftPpm: a.driftPpm, discontinuities: a.discontinuities.length, onsets: a.onsets, resampleRatio: a.resampleRatio,
      },
    };
  }
}

function safeName(s: string): string {
  return s.replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'unnamed';
}
function hostInfo(): Record<string, unknown> {
  const c = cpus();
  return { platform: process.platform, arch: process.arch, node: process.version, cpu: c[0]?.model ?? 'unknown', logicalCpus: c.length };
}
function compactStatus(s: SessionStatus): Record<string, unknown> {
  return {
    tier: s.tier, booted: s.booted, halted: s.halted, cpu1Fault: s.cpu1Fault, timeMs: Math.round(s.timeMs), emulatedMs: s.emulatedMs, starved: s.starved, underruns: s.underruns,
    audioStarted: s.audioStarted, lcdRevision: s.lcdRevision, flashRevision: s.flashRevision, board: s.board, mhz: s.mhz, jitRegions: s.jit?.regions ?? null, notes: s.notes,
  };
}
function compactAnalysis(a: AudioAnalysis): Record<string, unknown> {
  const r = (v: number | null, d = 5) => (v == null ? null : +v.toFixed(d));
  return {
    seconds: r(a.seconds, 3), peak: r(a.peak), peakDb: r(a.peakDb, 2), rms: r(a.rms), rmsDb: r(a.rmsDb, 2), clipping: a.clipping, clippedSamples: a.clippedSamples,
    longestClipRun: a.longestClipRun, dcOffset: r(a.dcOffset, 6), spectrumPeakHz: r(a.spectrumPeakHz, 1), silent: a.silent,
  };
}
function compatSummary(full: Record<string, unknown>): Record<string, unknown> {
  const r = full as unknown as CompatRecord & { firmware: Record<string, unknown>; evidence: Record<string, unknown> };
  return {
    firmware: r.firmware, tier: r.tier, mhz: r.mhz, jit: r.jit, loads: r.loads, loadError: r.loadError, halted: r.halted, cpu1Fault: r.cpu1Fault, summary: r.summary,
    bootWallMs: r.bootWallMs, firstLcdMs: r.firstLcdMs, firstAudioMs: r.firstAudioMs, litPixels: r.litPixels, lcdAnimatesAtIdle: r.lcdAnimatesAtIdle,
    control: r.control ? { responded: r.control.responded, via: r.control.via } : null,
    audio: r.audio ? { sounded: r.audio.sounded, stimulus: r.audio.stimulus, rms: r.audio.rmsAfterStimulus, spectrumPeakHz: r.audio.spectrumPeakHz } : null,
    realtimeFactor: r.realtimeFactor, firmwareStarved: r.firmwareStarved, claims: r.claims, evidence: r.evidence,
  };
}

const Script = z.array(z.object({
  atMs: z.number().min(0).max(3_600_000).describe('Milliseconds from the start of the script (session clock).'),
  control: z.string().max(40).optional().describe('Hardware-profile control id: button.HOME, key.07, encoder.2, pot.MASTER.'),
  midi: z.array(z.number().int().min(0).max(255)).max(1024).optional().describe('Raw MIDI bytes into the device MIDI IN, e.g. [144, 60, 100].'),
  action: z.enum(['press', 'release', 'tap', 'turn', 'set']).optional().describe('press | release | tap (default; press+release) | turn (encoder, value = clicks) | set (pot, value = 0..1).'),
  value: z.number().optional(),
  holdMs: z.number().min(1).max(60_000).optional(),
})).max(4000);

// ---------------------------------------------------------------------------------------------
// Tools
// ---------------------------------------------------------------------------------------------

export function twinTools(service: TwinService): ToolDef[] {
  const s = service;
  const SessionId = z.string().min(1).max(40).describe('Session id returned by twin.open.');
  const requireMeta = (id: string): SessionMeta => s.sessions.get(id) ?? fail('no_session', `No Twin session "${id}".`, { hint: `Open one with twin.open. Open sessions: ${[...s.sessions.keys()].join(', ') || 'none'}` });

  return [
    defineTool({
      name: 'twin.open', family: 'twin', version: '1.0.0', permissions: ['fs.read'], timeoutMs: 120_000,
      description: 'Open a headless virtual FM-1 session. binary-emu tier: boots an actual .fwsc (hub library firmware, a file, or the project\'s build output) in the fm1-emu instruction emulator. project-sim tier (source "project-sim"): host simulation of the open project — not proof of binary compatibility. Returns the session id, the fidelity tier and the peripherals that tier does not model.',
      input: z.object({
        ...SourceInput,
        tier: z.enum(['binary-emu', 'project-sim', 'hardware']).optional(),
        mhz: z.number().int().min(10).max(480).optional().describe(`Emulated CPU clock (default ${DEFAULT_MHZ}; the chip's nominal clock is 240).`),
        jit: z.boolean().optional().describe('Block JIT (default on; results are identical either way).'),
        bootMs: z.number().min(0).max(60_000).optional().describe('Session time to run after power-on (default 2500).'),
        snapshot: z.string().max(1024).optional().describe('Snapshot name (twin.snapshot.list) or path to boot with.'),
        instrumentId: z.string().optional(), graphId: z.string().optional(), screenId: z.string().optional(),
        label: z.string().max(80).optional(),
      }),
      summarize: (i) => `Open a Twin session for ${i.firmwareId ?? i.path ?? i.source ?? 'a firmware'}`,
      handler: (i, ctx) => s.open(i, ctx),
    }),
    defineTool({
      name: 'twin.close', family: 'twin', version: '1.0.0', permissions: [],
      description: 'Close a headless Twin session (or all of them).',
      input: z.object({ sessionId: SessionId.optional(), all: z.boolean().default(false) }),
      handler: async (i, ctx) => {
        const ids = i.all ? [...s.sessions.keys()] : i.sessionId ? [i.sessionId] : fail('invalid_input', 'Pass sessionId or all: true.');
        const closed: string[] = [];
        for (const id of ids) { const r = await s.call<{ closed: boolean }>('close', [id], ctx); s.sessions.delete(id); if (r.closed) closed.push(id); }
        return { closed, open: [...s.sessions.keys()] };
      },
    }),
    defineTool({
      name: 'twin.status', family: 'twin', version: '1.0.0', readOnly: true, permissions: [],
      description: 'State of one headless session (halted, emulated time, underruns, LCD hash, LEDs), or with no id: the open sessions and which fidelity tiers are available and why not.',
      input: z.object({ sessionId: SessionId.optional() }),
      handler: async (i, ctx) => {
        if (!i.sessionId) {
          const tiers = s.wasm() || s.sessions.size ? await s.call<{ tier: string; available: boolean; reason: string | null }[]>('availability', [], ctx) : [
            { tier: 'project-sim', available: false, reason: 'not probed (no emulator core, worker not started)' }, { tier: 'binary-emu', available: false, reason: 'fm1_web.wasm not found' }, { tier: 'hardware', available: false, reason: HARDWARE_UNAVAILABLE },
          ];
          const hw = tiers.find((t) => t.tier === 'hardware');
          if (hw && s.hardwareIo()) { hw.available = true; hw.reason = 'MIDI + device audio only (twin.hardware.capture); no remote panel, LCD or snapshots'; }
          return { sessions: [...s.sessions.values()], tiers, emulator: s.wasm()?.provenance ?? null, snapshotLimits: SNAPSHOT_LIMITS };
        }
        const meta = requireMeta(i.sessionId);
        const r = await s.call<{ status: SessionStatus; lcd: LcdInfo; leds: number[]; queued: number }>('status', [i.sessionId], ctx);
        return { sessionId: i.sessionId, tier: meta.tier, tierLabel: TIER_INFO[meta.tier].label, label: meta.label, source: meta.source, status: compactStatus(r.status), lcd: r.lcd, ledsLit: r.leds.map((v, k) => (v > 0.02 ? k : -1)).filter((k) => k >= 0), queuedEvents: r.queued };
      },
    }),
    defineTool({
      name: 'twin.input', family: 'twin', version: '1.0.0', permissions: [], timeoutMs: 300_000,
      description: 'Run a timed script of control and MIDI events on a session ({atMs, control|midi, action, value}), then let it settle. Events are applied sample-accurately on the session clock. Returns whether the LCD changed and the new LCD hash.',
      input: z.object({ sessionId: SessionId, script: Script, settleMs: z.number().min(0).max(60_000).default(250) }),
      summarize: (i) => `Send ${i.script.length} input event(s) to ${i.sessionId}`,
      handler: async (i, ctx) => {
        requireMeta(i.sessionId);
        const r = await s.call<{ events: number; ranMs: number; lcdChanged: boolean; lcd: LcdInfo; status: SessionStatus }>('input', [i.sessionId, i.script, i.settleMs], ctx);
        return { events: r.events, ranMs: r.ranMs, lcdChanged: r.lcdChanged, lcd: r.lcd, status: compactStatus(r.status) };
      },
    }),
    defineTool({
      name: 'twin.screenshot', family: 'twin', version: '1.0.0', permissions: ['fs.write'],
      description: 'Save the session\'s LCD as a PNG (project reports/twin/ or the app cache). Returns path, sha256 and the number of lit pixels.',
      input: z.object({ sessionId: SessionId, scale: z.number().int().min(1).max(8).default(2), path: z.string().max(1024).optional().describe('Project-relative output path (default reports/twin/<session>-<time>.png).') }),
      handler: async (i, ctx) => {
        const meta = requireMeta(i.sessionId);
        const r = await s.call<{ png: Uint8Array; width: number; height: number; lcd: LcdInfo; tier: FidelityTier }>('screenshot', [i.sessionId, i.scale], ctx);
        const path = s.outputPath(i.path, `${safeName(meta.label)}-${Date.now().toString(36)}.png`, 'screenshots');
        writeFileSync(path, r.png);
        return { path, sha256: sha256(r.png), bytes: r.png.length, width: r.width, height: r.height, litPixels: r.lcd.litPixels, lcdFnv: r.lcd.fnv, lcdRevision: r.lcd.revision, tier: r.tier };
      },
    }),
    defineTool({
      name: 'twin.renderAudio', family: 'twin', version: '1.0.0', permissions: ['fs.read', 'fs.write'], timeoutMs: 600_000,
      description: 'Offline, deterministic audio render: run an event script on a session (or on a freshly booted firmware when no sessionId is given) and write a WAV. Returns analysis numbers: peak, RMS, clipping, spectrum peak.',
      input: z.object({
        sessionId: SessionId.optional(), ...SourceInput, mhz: z.number().int().min(10).max(480).optional(), bootMs: z.number().min(0).max(60_000).optional(),
        script: Script.default([]), durationMs: z.number().min(1).max(600_000),
        format: z.enum(['pcm16', 'float32']).default('pcm16'), path: z.string().max(1024).optional().describe('Project-relative output path (default reports/twin/audio/…wav).'),
      }),
      summarize: (i) => `Render ${Math.round(i.durationMs)} ms of audio`,
      handler: async (i, ctx) => {
        let id = i.sessionId, temporary = false, label: string;
        if (id) label = requireMeta(id).label;
        else {
          const opened = await s.open({ firmwareId: i.firmwareId, version: i.version, path: i.path && !i.path.toLowerCase().endsWith('.wav') ? i.path : undefined, source: i.source, mhz: i.mhz, bootMs: i.bootMs }, ctx);
          id = opened.sessionId as string; temporary = true; label = s.sessions.get(id)!.label;
        }
        try {
          const r = await s.call<{ wav: Uint8Array; analysis: AudioAnalysis; realFrames: number; sampleRate: number; tier: FidelityTier; lcd: LcdInfo; status: SessionStatus }>('renderAudio', [id, { script: i.script, durationMs: i.durationMs, format: i.format }], ctx);
          const out = s.outputPath(i.sessionId || (i.path && i.path.toLowerCase().endsWith('.wav')) ? i.path : undefined, `${safeName(label)}-${Date.now().toString(36)}.wav`, 'audio');
          writeFileSync(out, r.wav);
          return { path: out, sha256: sha256(r.wav), bytes: r.wav.length, sampleRate: r.sampleRate, tier: r.tier, analysis: compactAnalysis(r.analysis), firmwareAudioFrames: r.realFrames, status: compactStatus(r.status), sessionId: temporary ? null : id };
        } finally {
          if (temporary) { await s.call('close', [id]).catch(() => undefined); s.sessions.delete(id!); }
        }
      },
    }),
    defineTool({
      name: 'twin.snapshot.save', family: 'twin', version: '1.0.0', permissions: ['fs.write'],
      description: 'Save a snapshot of a binary-emu session: the full 1 MiB flash image (presets, settings, samples). It does NOT contain RAM, CPU or peripheral state — unsaved edits are lost; restoring is a power cycle with that flash.',
      input: z.object({ sessionId: SessionId, name: z.string().min(1).max(80) }),
      handler: async (i, ctx) => {
        const meta = requireMeta(i.sessionId);
        const src = meta.source as Partial<FirmwareSource>;
        const r = await s.call<{ bytes: Uint8Array; meta: Record<string, unknown>; flashFnv: string }>('snapshotSave', [i.sessionId, { name: i.name, firmware: meta.label, packageSha256: src.sha256 ?? null, createdAt: new Date().toISOString() }], ctx);
        const path = join(s.snapshotDir(), `${safeName(i.name)}.fm1snap`);
        writeFileSync(path, r.bytes);
        return { name: safeName(i.name), path, bytes: r.bytes.length, sha256: sha256(r.bytes), flashFnv: r.flashFnv, flashRevision: r.meta.flashRevision, flashBusy: r.meta.flashBusy, captures: SNAPSHOT_LIMITS.captures, doesNotCapture: SNAPSHOT_LIMITS.doesNotCapture };
      },
    }),
    defineTool({
      name: 'twin.snapshot.restore', family: 'twin', version: '1.0.0', permissions: ['fs.read'], timeoutMs: 120_000,
      description: 'Restore a snapshot into a binary-emu session: reboots the session\'s firmware with the saved flash (a power cycle with that flash chip), then runs bootMs.',
      input: z.object({ sessionId: SessionId, name: z.string().min(1).max(1024).describe('Snapshot name or path.'), bootMs: z.number().min(0).max(60_000).default(2500) }),
      handler: async (i, ctx) => {
        requireMeta(i.sessionId);
        const bytes = new Uint8Array(readFileSync(s.snapshotPath(i.name)));
        const r = await s.call<{ status: SessionStatus; lcd: LcdInfo }>('snapshotRestore', [i.sessionId, bytes, i.bootMs], ctx);
        return { restored: true, status: compactStatus(r.status), lcd: r.lcd, note: SNAPSHOT_LIMITS.restore };
      },
    }),
    defineTool({
      name: 'twin.snapshot.list', family: 'twin', version: '1.0.0', readOnly: true, permissions: [],
      description: 'List saved Twin snapshots (flash images) with the firmware they belong to.',
      input: z.object({}),
      handler: () => ({ dir: s.snapshotDir(), snapshots: s.listSnapshots(), limits: SNAPSHOT_LIMITS }),
    }),
    defineTool({
      name: 'twin.compat', family: 'twin', version: '1.0.0', permissions: ['fs.read', 'fs.write'], timeoutMs: 300_000,
      description: 'Run the standard emulation probe on ONE firmware package: loads? halted? LCD lit pixels + screenshot, reaction to a control, audio on a MIDI note, realtime factor. Returns a machine-readable record with evidence paths. Measurements of the fm1-emu model only — never a claim about real hardware.',
      input: z.object({ ...SourceInput, mhz: z.number().int().min(10).max(480).default(DEFAULT_MHZ), jit: z.boolean().default(true), outDir: z.string().max(1024).optional().describe('Project-relative evidence folder (default reports/twin/compat).') }),
      summarize: (i) => `Probe ${i.firmwareId ?? i.path ?? i.source ?? 'a firmware'} in the emulator`,
      handler: async (i, ctx) => {
        if (!s.wasm()) fail('no_core', 'The emulator core (fm1_web.wasm) was not found.');
        const pkg = await s.resolvePackage(i);
        const outDir = i.outDir ? s.outputPath(join(i.outDir, '.keep'), '.keep').replace(/[\\/]\.keep$/, '') : s.evidenceDir('compat');
        mkdirSync(outDir, { recursive: true });
        const client = s.spawnWorker();
        try { return compatSummary(await s.probe(client, pkg, { mhz: i.mhz, jit: i.jit, outDir }, ctx.signal)); }
        catch (err) { const e = err as { code?: string; message?: string }; return fail(e.code ?? 'twin_error', e.message ?? String(err)); }
        finally { await client.terminate(); }
      },
    }),
    defineTool({
      name: 'twin.compatBatch', family: 'twin', version: '1.0.0', permissions: ['fs.read', 'fs.write'], timeoutMs: 6 * 60 * 60_000,
      description: 'Run twin.compat over many firmware packages (hub library entries and/or .fwsc paths) with a concurrency cap, writing a resumable results file: the per-release capability matrix evidence. Already-probed packages (same package hash, clock, JIT and emulator build) are skipped unless force is set.',
      input: z.object({
        firmwareIds: z.array(z.string()).max(2000).optional().describe('Library firmware ids (default: every library entry with a downloaded package).'),
        paths: z.array(z.string().max(1024)).max(2000).optional().describe('.fwsc paths to include.'),
        allVersions: z.boolean().default(false).describe('Probe every downloaded version, not just the first.'),
        concurrency: z.number().int().min(1).max(16).optional(),
        mhz: z.number().int().min(10).max(480).default(DEFAULT_MHZ), jit: z.boolean().default(true),
        resultsPath: z.string().max(1024).optional().describe('Project-relative results file (default reports/twin/compat/matrix.json).'),
        force: z.boolean().default(false), limit: z.number().int().min(1).max(5000).optional(),
      }),
      summarize: (i) => `Probe ${i.firmwareIds?.length ?? 'all library'} firmware package(s) in the emulator`,
      handler: async (i, ctx) => {
        if (!s.wasm()) fail('no_core', 'The emulator core (fm1_web.wasm) was not found.');
        const resultsPath = s.outputPath(i.resultsPath, 'matrix.json', 'compat');
        const outDir = dirname(resultsPath);
        // work list
        const targets: { firmwareId?: string; version?: string; path?: string }[] = [];
        if (i.firmwareIds || !i.paths) {
          const lib = await s.library();
          if (!lib && i.firmwareIds) fail('hub_unavailable', 'The firmware library (hub.library) is not available.');
          for (const item of lib?.items ?? []) {
            if (i.firmwareIds && !i.firmwareIds.includes(item.id)) continue;
            const present = item.packages.filter((p) => p.present);
            for (const p of i.allVersions ? present : present.slice(0, 1)) targets.push({ firmwareId: item.id, version: p.version });
          }
          const missing = (i.firmwareIds ?? []).filter((id) => !targets.some((t) => t.firmwareId === id));
          if (missing.length) ctx.log(`Not in the library (skipped): ${missing.join(', ')}`);
        }
        for (const p of i.paths ?? []) targets.push({ path: p });
        const work = i.limit ? targets.slice(0, i.limit) : targets;
        if (!work.length) fail('nothing_to_do', 'No firmware packages to probe.', { hint: 'Download firmware with hub.download, or pass paths.' });

        // resumable results file
        interface Matrix { schema: string; tier: string; claims: string; emulator: unknown; host: unknown; startedAt: string; updatedAt: string; settings: { mhz: number; jit: boolean }; entries: Record<string, Record<string, unknown>>; failures: Record<string, { target: unknown; error: string; at: string }> }
        const wasmSha = s.wasmSha();
        let matrix: Matrix = {
          schema: 'fm1box.twin.compat-matrix/1', tier: 'binary-emu',
          claims: 'Each entry is what the probe measured in the fm1-emu model for that exact package. No entry asserts behaviour on a physical FM-1.',
          emulator: s.wasm()?.provenance ?? null, host: hostInfo(), startedAt: new Date().toISOString(), updatedAt: '', settings: { mhz: i.mhz, jit: i.jit }, entries: {}, failures: {},
        };
        if (!i.force && existsSync(resultsPath)) {
          try {
            const prev = JSON.parse(readFileSync(resultsPath, 'utf8')) as Matrix;
            if (prev.schema === matrix.schema && prev.entries) matrix = { ...matrix, startedAt: prev.startedAt, entries: prev.entries, failures: {} };
          } catch { ctx.log(`Existing results file is unreadable and will be replaced: ${resultsPath}`); }
        }
        const save = () => {
          matrix.updatedAt = new Date().toISOString();
          const tmp = `${resultsPath}.tmp`;
          writeFileSync(tmp, JSON.stringify(matrix, null, 2));
          renameSync(tmp, resultsPath);
        };
        const keyOf = (sha: string) => `${sha}|${i.mhz}MHz|jit=${i.jit ? 1 : 0}|emu=${wasmSha.slice(0, 16)}`;

        const cap = Math.min(i.concurrency ?? Math.max(1, Math.floor(cpus().length / 2)), s.options.maxWorkers ?? 8, work.length);
        let next = 0, done = 0, probed = 0, skipped = 0, failed = 0;
        const clients: TwinWorkerClient[] = [];
        const runner = async () => {
          let client: TwinWorkerClient | null = null;
          try {
            while (!ctx.signal.aborted) {
              const idx = next++;
              if (idx >= work.length) break;
              const target = work[idx]!;
              try {
                const pkg = await s.resolvePackage(target);
                const key = keyOf(pkg.sha256);
                if (matrix.entries[key]) skipped++;
                else {
                  if (!client || !client.alive) { client = s.spawnWorker(); clients.push(client); }
                  matrix.entries[key] = await s.probe(client, pkg, { mhz: i.mhz, jit: i.jit, outDir }, ctx.signal);
                  probed++;
                  save();
                }
              } catch (err) {
                if (ctx.signal.aborted) break;
                failed++;
                matrix.failures[target.firmwareId ?? target.path ?? String(idx)] = { target, error: (err as Error).message, at: new Date().toISOString() };
                if (client && !client.alive) client = null; // a crashed worker is replaced for the next package
              }
              done++;
              ctx.progress(done / work.length, `${done}/${work.length} (${probed} probed, ${skipped} already done, ${failed} failed)`);
            }
          } finally { if (client) await client.terminate(); }
        };
        try { await Promise.all(Array.from({ length: cap }, runner)); }
        finally { save(); for (const c of clients) await c.terminate(); }
        const entries = Object.values(matrix.entries) as unknown as (CompatRecord & { firmware: { id: string | null; label: string } })[];
        const count = (f: (e: CompatRecord) => boolean) => entries.filter(f).length;
        return {
          resultsPath, cancelled: ctx.signal.aborted, requested: work.length, probed, alreadyDone: skipped, failed, concurrency: cap,
          totals: { entries: entries.length, boots: count((e) => e.summary.boots), draws: count((e) => e.summary.draws), sounds: count((e) => e.summary.sounds), respondsToControl: count((e) => e.summary.respondsToControl === 'yes'), halted: count((e) => e.halted === true), rejected: count((e) => !e.loads) },
          failures: Object.entries(matrix.failures).slice(0, 20).map(([k, v]) => ({ target: k, error: v.error })),
          claims: matrix.claims,
        };
      },
    }),
    defineTool({
      name: 'twin.bench', family: 'twin', version: '1.0.0', permissions: ['fs.read'], timeoutMs: 600_000,
      description: 'Benchmark the emulator on one firmware: cold boot time, steady-state realtime factor (p50 and the slowest 5% of ~93 ms windows) with the JIT on and off, and memory. Measured on this machine, in Node.',
      input: z.object({ ...SourceInput, mhz: z.number().int().min(10).max(480).default(DEFAULT_MHZ), seconds: z.number().min(1).max(30).default(4), jit: z.enum(['both', 'on', 'off']).default('both') }),
      summarize: (i) => `Benchmark the emulator on ${i.firmwareId ?? i.path ?? i.source ?? 'a firmware'}`,
      handler: async (i, ctx) => {
        const wasm = s.wasm() ?? fail('no_core', 'The emulator core (fm1_web.wasm) was not found.');
        const pkg = await s.resolvePackage(i);
        const client = s.spawnWorker();
        try {
          const r = await client.call<BenchResult>('bench', [pkg.data, wasm.bytes, { mhz: i.mhz, seconds: i.seconds, jitModes: i.jit === 'both' ? [true, false] : [i.jit === 'on'] }], ctx.signal);
          return { firmware: { label: pkg.label, sha256: pkg.sha256, id: pkg.firmwareId ?? null }, ...r, host: hostInfo(), emulator: wasm.provenance, note: 'Realtime factor = audio time / wall time; >= 1 is needed for real-time audio. Measured in a Node worker thread, not in the Electron audio thread.' };
        } catch (err) { const e = err as { code?: string; message?: string }; return fail(e.code ?? 'twin_error', e.message ?? String(err)); }
        finally { await client.terminate(); }
      },
    }),
    defineTool({
      name: 'twin.audition', family: 'twin', version: '1.0.0', permissions: ['project.read', 'fs.write'], timeoutMs: 60_000,
      description: 'Play one note on a project instrument / DSP graph for N ms (project-sim tier: host DSP, not the device). mode "live" plays it through the app\'s audio engine; mode "offline" renders a WAV deterministically and returns analysis numbers.',
      input: z.object({
        instrumentId: z.string().optional(), graphId: z.string().optional(), note: z.number().int().min(0).max(127).default(60), velocity: z.number().int().min(1).max(127).default(100),
        ms: z.number().min(10).max(30_000).default(500), tailMs: z.number().min(0).max(30_000).default(500), mode: z.enum(['live', 'offline']).default('live'),
        path: z.string().max(1024).optional(),
      }),
      handler: async (i, ctx) => {
        const project = s.host.requireProject();
        if (i.mode === 'live') {
          const r = await s.host.callRenderer<Record<string, unknown>>('twin.audition', { instrumentId: i.instrumentId, graphId: i.graphId, note: i.note, velocity: i.velocity, ms: i.ms }, { timeoutMs: 15_000, signal: ctx.signal });
          return { mode: 'live', tier: 'project-sim', ...r };
        }
        const r = await s.call<{ wav: Uint8Array; analysis: AudioAnalysis; sampleRate: number; notes: string[] }>('audition', [{ project, instrumentId: i.instrumentId, graphId: i.graphId, note: i.note, velocity: i.velocity, ms: i.ms, tailMs: i.tailMs }], ctx);
        const out = s.outputPath(i.path, `audition-${safeName(i.instrumentId ?? i.graphId ?? 'default')}-n${i.note}-${Date.now().toString(36)}.wav`, 'audio');
        writeFileSync(out, r.wav);
        return { mode: 'offline', tier: 'project-sim', path: out, sha256: sha256(r.wav), sampleRate: r.sampleRate, analysis: compactAnalysis(r.analysis), notes: r.notes, claims: TIER_INFO['project-sim'].doesNotProve };
      },
    }),
    defineTool({
      name: 'twin.sources', family: 'twin', version: '1.0.0', readOnly: true, permissions: [],
      description: 'What the Twin can run right now: the open project (simulation, build packages), the firmware library packages, and the availability of each fidelity tier.',
      input: z.object({}),
      handler: async () => {
        const lib = await s.library().catch(() => null);
        const store = s.host.getStore();
        return {
          project: store ? { name: store.project.name, buildPackages: s.projectBuildPackages().slice(0, 20), graphs: Object.keys(store.project.graphs).length, screens: Object.keys(store.project.screens).length } : null,
          library: (lib?.items ?? []).filter((i) => i.packages.some((p) => p.present)).map((i) => ({ id: i.id, name: i.name, versions: i.packages.filter((p) => p.present).map((p) => p.version) })),
          emulatorCore: s.wasm() ? { path: s.wasm()!.path, ...(s.wasm()!.provenance ?? {}) } : null,
          tiers: [
            { tier: 'project-sim', label: TIER_INFO['project-sim'].label, available: !!store, reason: store ? null : 'no project is open' },
            { tier: 'binary-emu', label: TIER_INFO['binary-emu'].label, available: !!s.wasm(), reason: s.wasm() ? null : 'fm1_web.wasm not found' },
            { tier: 'hardware', label: TIER_INFO.hardware.label, available: !!s.hardwareIo(), reason: s.hardwareIo() ? 'MIDI + device audio only; no remote panel, LCD or snapshots' : `${HARDWARE_UNAVAILABLE} in the main process (the window may provide one: twin.hardware.devices)` },
          ],
        };
      },
    }),
    defineTool({
      name: 'twin.package.read', family: 'twin', version: '1.0.0', readOnly: true, permissions: ['fs.read'],
      description: 'Read a firmware package for the on-screen Twin (the sandboxed window has no file access): returns the .fwsc bytes as base64 with its hash.',
      input: z.object({ ...SourceInput }),
      handler: async (i) => {
        const { data, ...src } = await s.resolvePackage(i);
        return { ...src, dataBase64: Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString('base64') };
      },
    }),
    defineTool({
      name: 'twin.core.read', family: 'twin', version: '1.0.0', readOnly: true, permissions: [],
      description: 'Provenance of the emulator core (fm1_web.wasm): upstream, commit, licence, hash.',
      input: z.object({}),
      handler: () => { const w = s.wasm(); return w ? { available: true, path: w.path, bytes: w.bytes.length, sha256: sha256(w.bytes), provenance: w.provenance } : { available: false }; },
    }),
    defineTool({
      name: 'twin.file.write', family: 'twin', version: '1.0.0', permissions: ['fs.write'],
      description: 'Save bytes produced by the on-screen Twin (audio recording .wav, MIDI recording .mid, screenshot .png, snapshot .fm1snap) into the project reports/twin/ folder or a project-relative path. Large files are sent in chunks with append: true.',
      input: z.object({
        kind: z.enum(['wav', 'mid', 'png', 'fm1snap']), name: z.string().min(1).max(120).optional(), path: z.string().max(1024).optional(),
        dataBase64: z.string().max(24 << 20), append: z.boolean().default(false),
      }),
      summarize: (i) => `Save a Twin ${i.kind} file`,
      handler: (i) => {
        const data = Buffer.from(i.dataBase64, 'base64');
        const sub = i.kind === 'wav' ? 'audio' : i.kind === 'mid' ? 'midi' : i.kind === 'png' ? 'screenshots' : '';
        const base = safeName((i.name ?? `twin-${Date.now().toString(36)}`).replace(new RegExp(`\\.${i.kind}$`, 'i'), ''));
        const path = i.kind === 'fm1snap' && !i.path ? join(s.snapshotDir(), `${base}.fm1snap`) : s.outputPath(i.path, `${base}.${i.kind}`, sub);
        if (extname(path).toLowerCase() !== `.${i.kind}`) fail('invalid_input', `The output path must end in .${i.kind}`);
        if (i.append) { if (!existsSync(path)) fail('not_found', `Cannot append: ${path} does not exist.`); appendFileSync(path, data); } else writeFileSync(path, data);
        const total = statSync(path).size;
        return { path, bytes: total, appended: i.append, sha256: total <= 64 << 20 ? sha256(new Uint8Array(readFileSync(path))) : null };
      },
    }),
    defineTool({
      name: 'twin.file.read', family: 'twin', version: '1.0.0', readOnly: true, permissions: ['fs.read'],
      description: 'Read a Standard MIDI File (.mid) or a Twin snapshot (.fm1snap) for the on-screen Twin, as base64.',
      input: z.object({ path: z.string().min(1).max(1024).describe('Absolute or project-relative path, or a snapshot name.') }),
      handler: (i) => {
        const isName = !/[\\/]/.test(i.path) && !/\.(mid|midi|fm1snap)$/i.test(i.path);
        const abs = isName ? s.snapshotPath(i.path) : isAbsolute(i.path) ? resolve(i.path) : s.host.resolveInProject(i.path);
        if (!/\.(mid|midi|fm1snap)$/i.test(abs)) fail('invalid_input', 'Only .mid/.midi and .fm1snap files can be read by this tool.');
        if (!existsSync(abs)) fail('not_found', `File not found: ${abs}`);
        const st = statSync(abs);
        if (st.size > 16 << 20) fail('too_large', `File is ${st.size} bytes (limit 16 MiB).`);
        const data = readFileSync(abs);
        return { path: abs, bytes: data.length, sha256: sha256(new Uint8Array(data)), dataBase64: data.toString('base64') };
      },
    }),
    // ---- hardware tier (injected HardwareIo) -------------------------------------------------------------
    defineTool({
      name: 'twin.hardware.devices', family: 'twin', version: '1.0.0', readOnly: true, permissions: ['device.read'],
      description: 'Audio inputs and MIDI ports of attached FM-1 devices as seen by the installed device I/O (hardware tier). Reports "unavailable: no device bridge" with the reason when no device I/O is installed.',
      input: z.object({}),
      handler: async (_i, ctx) => {
        const io = s.hardwareIo();
        if (io) return { available: true, via: 'main', devices: await io.listInputs(), limits: TIER_INFO.hardware.unmodelled.map((u) => ({ id: u.id, effect: u.effect })) };
        try { return await s.host.callRenderer<Record<string, unknown>>('twin.hardware.devices', {}, { timeoutMs: 10_000, signal: ctx.signal }); }
        catch (err) { return { available: false, via: null, reason: `${HARDWARE_UNAVAILABLE} (no HardwareIo in the main process; window: ${(err as Error).message})`, devices: [] }; }
      },
    }),
    defineTool({
      name: 'twin.hardware.capture', family: 'twin', version: '1.0.0', permissions: ['device.read', 'device.write', 'fs.write'], timeoutMs: 330_000,
      description: 'Hardware tier: send a MIDI script to an attached FM-1 (the same {atMs, midi} events an emulator session takes) while recording the USB audio and MIDI coming from the device. Writes a WAV and a .mid and returns analysis numbers. Panel-control events cannot be delivered to a physical device and are reported as undeliverable.',
      input: z.object({
        audioInputId: z.string().max(400).optional(), midiInId: z.string().max(400).optional(), midiOutId: z.string().max(400).optional(),
        script: Script.default([]), durationMs: z.number().min(50).max(300_000), name: z.string().max(80).optional(),
      }),
      summarize: (i) => `Send ${i.script.length} event(s) to the attached FM-1 and record ${Math.round(i.durationMs / 1000)} s of its audio`,
      handler: async (i, ctx) => {
        const stem = safeName(i.name ?? `device-${Date.now().toString(36)}`);
        const io = s.hardwareIo();
        let wav: Uint8Array, smf: Uint8Array, rest: Record<string, unknown>;
        if (io) {
          const session = await openHardwareSession(io, { audioInputId: i.audioInputId, midiInId: i.midiInId, midiOutId: i.midiOutId }).catch((err: { code?: string; message: string }) => fail(err.code ?? 'tier_unavailable', err.message));
          try {
            const r = await captureFromDevice(session, i.script, i.durationMs);
            wav = r.wav; smf = r.smf;
            rest = { via: 'main', sampleRate: r.sampleRate, frames: r.frames, midiEvents: r.midiEvents, sent: r.sent, undeliverable: r.undeliverable, analysis: compactAnalysis(r.analysis), device: session.stream, notes: r.status.notes };
          } finally { session.dispose(); }
        } else {
          const r = await s.host.callRenderer<{ wavBase64: string; smfBase64: string } & Record<string, unknown>>('twin.hardware.capture', i, { timeoutMs: i.durationMs + 20_000, signal: ctx.signal });
          const { wavBase64, smfBase64, ...other } = r;
          wav = new Uint8Array(Buffer.from(wavBase64, 'base64')); smf = new Uint8Array(Buffer.from(smfBase64, 'base64'));
          rest = { via: 'window', ...other };
        }
        const wavPath = s.outputPath(undefined, `${stem}.wav`, 'device'), midPath = s.outputPath(undefined, `${stem}.mid`, 'device');
        writeFileSync(wavPath, wav); writeFileSync(midPath, smf);
        return { tier: 'hardware', wav: { path: wavPath, sha256: sha256(wav), bytes: wav.length }, midi: { path: midPath, sha256: sha256(smf), bytes: smf.length }, ...rest, claims: TIER_INFO.hardware.proves };
      },
    }),
    // ---- device capture (renderer WebHardwareIo; files under reports/captures/) ----------------------------
    defineTool({
      name: 'twin.capture.devices', family: 'twin', version: '1.0.0', readOnly: true, permissions: ['device.read'], timeoutMs: 60_000,
      description: 'Audio inputs and MIDI ports the app window can capture from, with the FM-1 pairing ranking (heuristic: unknown < named < co-arrived < probed) and its evidence. Every real input is listed.',
      input: z.object({}),
      handler: async (_i, ctx) => {
        try { return await s.host.callRenderer<Record<string, unknown>>('twin.hw.list', {}, { timeoutMs: 55_000, signal: ctx.signal }); }
        catch (err) {
          const e = err as { code?: string; message?: string; error?: { code?: string } };
          const code = e.code ?? e.error?.code;
          return fail(code === 'renderer_service_unavailable' || code === 'renderer_unavailable' ? 'no_device_bridge' : code ?? 'twin_error', `${HARDWARE_UNAVAILABLE}: ${e.message ?? String(err)}`, { hint: 'The capture path lives in the app window (registerTwinUi).' });
        }
      },
    }),
    defineTool({
      name: 'twin.capture.start', family: 'twin', version: '1.0.0', permissions: ['device.read', 'device.write'], timeoutMs: 60_000,
      description: 'Start recording an attached FM-1: its USB audio (processing disabled, no monitoring) and its MIDI, on one timeline. An optional MIDI script ({atMs, midi}) is played to the device; only single channel-voice messages can be sent (no SysEx, no system messages). Returns at once; stop with twin.capture.stop.',
      input: z.object({
        audioInputId: z.string().max(400).optional().describe('Audio input deviceId (twin.capture.devices). Default: the best pairing match.'),
        midiInId: z.string().max(400).optional(), midiOutId: z.string().max(400).optional(),
        script: Script.default([]).describe('MIDI to play to the device during the recording (control events are undeliverable to a physical device).'),
        name: z.string().max(80).optional().describe('File name stem under reports/captures/.'),
        maxMs: z.number().min(100).max(600_000).default(60_000).describe('Stop automatically after this long.'),
        releaseGuardMs: z.number().min(0).max(10_000).optional().describe('"Between notes" is measured from this long after each note-off (past the release tail). Default 150.'),
      }),
      summarize: (i) => `Record the attached FM-1${i.script.length ? ` while sending it ${i.script.length} MIDI event(s)` : ''}`,
      handler: (i, ctx) => s.host.callRenderer<Record<string, unknown>>('twin.hw.start', i, { timeoutMs: 55_000, signal: ctx.signal }),
    }),
    defineTool({
      name: 'twin.capture.status', family: 'twin', version: '1.0.0', readOnly: true, permissions: ['device.read'],
      description: 'State of the device capture: state machine (armed/recording/…), warnings (stalls, overruns, refused MIDI, device lost), live level and drift.',
      input: z.object({}),
      handler: (_i, ctx) => s.host.callRenderer<Record<string, unknown>>('twin.hw.status', {}, { timeoutMs: 10_000, signal: ctx.signal }),
    }),
    defineTool({
      name: 'twin.capture.stop', family: 'twin', version: '1.0.0', permissions: ['device.read', 'fs.write'], timeoutMs: 180_000,
      description: 'Stop the device capture and save it under reports/captures/: <name>.wav, <name>.mid and <name>.json (manifest + analysis: health, per-note MIDI-to-audio latency, RMS on notes vs between notes, drift, timeline fit), each with sha256. Results describe this one recording and are never validation of anything else.',
      input: z.object({}),
      handler: async (_i, ctx) => {
        const r = await s.host.callRenderer<Record<string, unknown> & { name: string; wavBase64?: string; smfBase64?: string; wavPath?: string; smfPath?: string; manifest: { files: { wav: { sha256: string } } } }>('twin.hw.stop', {}, { timeoutMs: 170_000, signal: ctx.signal });
        return s.saveCapture(r);
      },
    }),
    defineTool({
      name: 'twin.capture.compare', family: 'twin', version: '1.0.0', permissions: ['fs.read', 'fs.write'], timeoutMs: 600_000,
      description: 'Hardware-in-the-loop comparison: render the MIDI that a device capture sent with a firmware in the emulator (binary-emu), align the two (bounded cross-correlation, drift, resampling) and compare level, spectrum and onsets against explicit provisional tolerances. The verdict covers this capture against this render only (validatedOnHardware: false).',
      input: z.object({
        capture: z.string().min(1).max(1024).describe('The capture: its .json manifest path, or its name under reports/captures/.'),
        ...SourceInput,
        mhz: z.number().int().min(10).max(480).optional(), bootMs: z.number().min(0).max(60_000).default(2500),
        maxLagMs: z.number().min(10).max(5000).default(500),
        tolerances: z.object({ minCorrelation: z.number().min(-1).max(1), maxResidualDb: z.number(), maxSpectralDeltaDb: z.number().min(0), maxDiscontinuities: z.number().int().min(0), maxOnsetErrorMs: z.number().min(0), maxLevelDb: z.number().min(0) }).partial().optional(),
      }),
      summarize: (i) => `Compare capture ${basename(i.capture)} with ${i.firmwareId ?? i.path ?? 'a firmware'} in the emulator`,
      handler: (i, ctx) => s.compareCapture(i, ctx),
    }),
    // ---- live (renderer) -------------------------------------------------------------------------------
    defineTool({
      name: 'twin.midi.devices', family: 'twin', version: '1.0.0', readOnly: true, permissions: ['device.read'],
      description: 'MIDI inputs and outputs the app window sees through Web MIDI (including OS loopback ports such as loopMIDI / IAC / ALSA virtual ports), with their routing to the on-screen Twin.',
      input: z.object({}),
      handler: (_i, ctx) => s.host.callRenderer('twin.midi.devices', {}, { timeoutMs: 10_000, signal: ctx.signal }),
    }),
    defineTool({
      name: 'twin.liveValues', family: 'twin', version: '1.0.0', readOnly: true, permissions: [],
      description: 'Latest live values the on-screen Twin sees, read-only: MIDI CC per channel, held notes / velocity, pitch bend, program and channel aftertouch from every MIDI source routed to it (enabled Web MIDI inputs, the virtual / computer keyboard, twin.live.input scripts, the emulator\'s MIDI out, the sequencer), plus the instrument parameter values a running project simulation exposes. `values` has the shape screen.render takes (midi: "cc:74", note, velocity, gate, pitchbend, program, aftertouch; param: "<graphId>.<paramId>"). Never sends MIDI and never opens a port.',
      input: z.object({ channel: z.number().int().min(1).max(16).optional().describe('Only this MIDI channel in `channels` (values stay omni).') }),
      handler: (i, ctx) => s.host.callRenderer('twin.liveValues', i, { timeoutMs: 10_000, signal: ctx.signal }),
    }),
    defineTool({
      name: 'twin.live.status', family: 'twin', version: '1.0.0', readOnly: true, permissions: [],
      description: 'State of the on-screen Twin the operator sees and hears: source, fidelity tier, running/halted, audio meters, underruns, realtime load, latency estimate, transport.',
      input: z.object({}),
      handler: (_i, ctx) => s.host.callRenderer('twin.live.status', {}, { timeoutMs: 10_000, signal: ctx.signal }),
    }),
    defineTool({
      name: 'twin.live.start', family: 'twin', version: '1.0.0', permissions: ['fs.read'], timeoutMs: 60_000,
      description: 'Start the on-screen Twin (audible, in the app window) on a firmware or on the project simulation. Audio starts only after the operator has interacted with the window (browser autoplay policy).',
      input: z.object({ ...SourceInput, mhz: z.number().int().min(10).max(480).optional(), jit: z.boolean().optional() }),
      summarize: (i) => `Start the on-screen Twin on ${i.firmwareId ?? i.path ?? i.source ?? 'the current source'}`,
      handler: (i, ctx) => s.host.callRenderer('twin.live.start', i, { timeoutMs: 45_000, signal: ctx.signal }),
    }),
    defineTool({
      name: 'twin.live.stop', family: 'twin', version: '1.0.0', permissions: [],
      description: 'Stop (power off) the on-screen Twin.',
      input: z.object({}),
      handler: (_i, ctx) => s.host.callRenderer('twin.live.stop', {}, { timeoutMs: 10_000, signal: ctx.signal }),
    }),
    defineTool({
      name: 'twin.live.input', family: 'twin', version: '1.0.0', permissions: [],
      description: 'Send control / MIDI events to the on-screen Twin in real time ({atMs, control|midi, action, value}; atMs is a delay from now).',
      input: z.object({ script: Script }),
      handler: (i, ctx) => s.host.callRenderer('twin.live.input', i, { timeoutMs: 10_000, signal: ctx.signal }),
    }),
    defineTool({
      name: 'twin.live.screenshot', family: 'twin', version: '1.0.0', permissions: ['fs.write'],
      description: 'Save what the on-screen Twin\'s LCD shows right now as a PNG. Returns path, sha256 and lit-pixel count.',
      input: z.object({ scale: z.number().int().min(1).max(8).default(2), path: z.string().max(1024).optional() }),
      handler: async (i, ctx) => {
        const r = await s.host.callRenderer<{ pngBase64: string; litPixels: number; tier: string; source: string | null; lcdRevision: number }>('twin.live.screenshot', { scale: i.scale }, { timeoutMs: 15_000, signal: ctx.signal });
        const png = new Uint8Array(Buffer.from(r.pngBase64, 'base64'));
        const path = s.outputPath(i.path, `live-${Date.now().toString(36)}.png`, 'screenshots');
        writeFileSync(path, png);
        return { path, sha256: sha256(png), bytes: png.length, litPixels: r.litPixels, tier: r.tier, source: r.source, lcdRevision: r.lcdRevision };
      },
    }),
  ];
}

/** Register the twin.* tools. Returns the service (call `dispose()` on shutdown to stop the worker). */
export function registerTwinTools(registry: ToolRegistry, host: HostServices, options: TwinToolOptions = {}): TwinService {
  const service = new TwinService(registry, host, options);
  registry.registerAll(twinTools(service), 'twin');
  return service;
}

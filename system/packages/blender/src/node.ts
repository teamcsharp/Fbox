/**
 * @fm1box/blender/node — main-process Blender service and its tools.
 *
 * Blender is OPTIONAL and user-provided: fBox never downloads it and nothing else in the app depends on
 * this package. All communication with Blender is file based (the Scene IR + PNG assets in
 * `<project>/blender/exchange/`); Blender itself is only ever started through execFile/spawn with an
 * explicit argument array (no shell) and a timeout. The add-on (packages/blender/addon, GPL) is a separate
 * program that is copied into the user's Blender — it is never loaded into the fBox process.
 *
 *   const blender = createBlenderService(host, { configuredPath: () => settings.toolchains.blenderPath });
 *   registerBlenderTools(registry, blender);
 */
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, watch as fsWatch, writeFileSync,
  type FSWatcher,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, delimiter, dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import type { ChangeSource } from '@fm1box/project-model';
import { defineTool, fail, ToolFailure, type HostServices, type ToolContext, type ToolRegistry } from '@fm1box/tools';
import {
  EXCHANGE, IR_VERSION, IrError, KNOWN_LOSSY, diffIr, mergeCommands, parseIr, planIrImport, projectToIr, safeAssetPath, safeRelativePath, serializeIr,
  summarizeIr, validateIr,
  type ImportSummary, type IrChange, type IrDiagnostic, type IrDiff, type SceneIr,
} from './index';

// ---------------------------------------------------------------------------------------------
// Process helpers (no shell, argument arrays, timeouts)
// ---------------------------------------------------------------------------------------------

/** Outcome of one external process run (never thrown: inspect `code`, `timedOut` and `error`). */
export interface RunResult {
  code: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  /** Spawn-level failure (ENOENT, EACCES ...), not a non-zero exit. */
  error: string | null;
  durationMs: number;
}
/** Runs a program with an explicit argument array (no shell) and a timeout. Injectable for tests. */
export type Runner = (command: string, args: string[], opts: { timeoutMs: number; env?: NodeJS.ProcessEnv; cwd?: string; signal?: AbortSignal }) => Promise<RunResult>;
/** Starts a GUI program that outlives the tool call. Injectable for tests. */
export type DetachedSpawner = (command: string, args: string[], opts: { env?: NodeJS.ProcessEnv; cwd?: string }) => Promise<{ pid: number | null }>;

/** Run a program and capture its output. Never rejects. */
export const runProcess: Runner = (command, args, opts) =>
  new Promise<RunResult>((done) => {
    const t0 = Date.now();
    try {
      execFile(command, args, { timeout: opts.timeoutMs, maxBuffer: 16 * 1024 * 1024, windowsHide: true, env: opts.env, cwd: opts.cwd, signal: opts.signal, encoding: 'utf8' }, (err, stdout, stderr) => {
        const e = err as (NodeJS.ErrnoException & { killed?: boolean; code?: string | number | null }) | null;
        const timedOut = !!e && e.killed === true;
        done({
          code: e ? (typeof e.code === 'number' ? e.code : null) : 0, stdout: String(stdout ?? ''), stderr: String(stderr ?? ''), timedOut,
          error: e && typeof e.code === 'string' ? e.code : timedOut ? 'timeout' : null, durationMs: Date.now() - t0,
        });
      });
    } catch (err) {
      done({ code: null, stdout: '', stderr: '', timedOut: false, error: err instanceof Error ? err.message : String(err), durationMs: Date.now() - t0 });
    }
  });

/** Start a GUI program that outlives the tool call (Blender's window). */
export const spawnDetached: DetachedSpawner = (command, args, opts) =>
  new Promise((done, reject) => {
    try {
      const child = spawn(command, args, { detached: true, stdio: 'ignore', env: opts.env, cwd: opts.cwd, windowsHide: false });
      child.once('error', reject);
      child.once('spawn', () => { child.unref(); done({ pid: child.pid ?? null }); });
    } catch (err) {
      reject(err);
    }
  });

const slash = (p: string): string => p.replace(/\\/g, '/');
const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

function isInside(base: string, target: string): boolean {
  const rel = relative(base, target);
  return rel === '' || (!rel.startsWith('..') && !rel.startsWith(`..${sep}`) && !/^[a-zA-Z]:/.test(rel) && !rel.startsWith(sep));
}

function writeAtomic(path: string, data: string | Uint8Array): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp-${process.pid}`;
  writeFileSync(tmp, data);
  renameSync(tmp, path);
}

function pngSize(bytes: Uint8Array): { width: number; height: number } | null {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length < 24 || sig.some((b, i) => bytes[i] !== b)) return null;
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: v.getUint32(16), height: v.getUint32(20) };
}

// ---------------------------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------------------------

/**
 * Blender versions the add-on targets: 3.6 up to the last 5.x. 5.x (slotted/layered actions, new console
 * messages) is covered since the live suite passed on 5.3.1; 3.6/4.0 remain covered by the same suite.
 */
export const SUPPORTED_BLENDER = { min: [3, 6] as const, maxMajor: 5 };

/** State of the fBox add-on inside one Blender install. */
export interface AddonState {
  /** Conventional user add-on directory for this Blender (not verified by running Blender). */
  dir: string | null;
  installed: boolean;
  version: string | null;
  /** Installed files are byte-identical to the add-on shipped with this fBox. */
  upToDate: boolean;
  /** Whether Blender has it enabled is only known after blender.installAddon ran in this session. */
  enabled: boolean | 'unknown';
}

/** A Blender executable found on this machine. */
export interface BlenderInstall {
  path: string;
  version: string | null;
  /** How the version was established. */
  versionSource: 'blender --version' | 'folder name' | 'unknown';
  /** Where the install was found. */
  source: string;
  /** Inside the range the add-on targets (3.6 – 4.x). */
  supported: boolean;
  note: string | null;
  addon: AddonState;
}

/** Result of blender.detect. */
export interface DetectResult {
  status: 'ok' | 'blender_not_found';
  installs: BlenderInstall[];
  selected: BlenderInstall | null;
  addon: { sourceDir: string; version: string | null; available: boolean; irVersion: number };
  searched: string[];
  remediation: string | null;
}

/** The last export/import between fBox and Blender (also sent in the `service:status` event). */
export interface SyncInfo {
  at: string;
  ok: boolean;
  direction: 'export' | 'import';
  trigger: 'manual' | 'watch';
  applied: boolean;
  opCount: number;
  changedScreenIds: string[];
  message: string;
}

/** Options for `createBlenderService`; everything that touches the machine can be injected for tests. */
export interface BlenderServiceOptions {
  /** User-configured Blender executable (Settings → Dependencies, `toolchains.blenderPath`). */
  configuredPath?: () => string | null | undefined;
  /** Directory that contains `fm1box_blender/` and `fm1box_admin.py`. Default: this package's addon/, else `<resources>/blender/addon`. */
  addonDir?: string;
  appVersion?: string;
  /** Environment for Blender processes and for discovery (tests point BLENDER_USER_* at a temp dir). */
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  homeDir?: string;
  run?: Runner;
  spawnDetached?: DetachedSpawner;
  /** Replace discovery entirely (tests): candidate executables with the place they came from. */
  candidates?: () => Array<{ path: string; source: string }>;
  watchDebounceMs?: number;
  watchPollMs?: number;
  now?: () => Date;
}

const NOT_FOUND_HINT = 'Blender is optional. Install Blender 3.6 – 4.x from https://www.blender.org/download/ (or point fBox at an existing install in Settings → Dependencies → Blender), then run blender.detect again. Normal editing does not need it.';
const MAX_IR_BYTES = 32 * 1024 * 1024;
const MAX_ASSET_BYTES = 16 * 1024 * 1024;
const MAX_TOTAL_ASSET_BYTES = 128 * 1024 * 1024;
const IMAGE_KINDS = new Set(['image', 'icon', 'sprite']);

function parseVersion(text: string | null): [number, number, number] | null {
  const m = text ? /(\d+)\.(\d+)(?:\.(\d+))?/.exec(text) : null;
  return m ? [Number(m[1]), Number(m[2]), Number(m[3] ?? 0)] : null;
}
function versionSupported(version: string | null): boolean {
  const v = parseVersion(version);
  if (!v) return false;
  if (v[0] > SUPPORTED_BLENDER.maxMajor) return false;
  return v[0] > SUPPORTED_BLENDER.min[0] || (v[0] === SUPPORTED_BLENDER.min[0] && v[1] >= SUPPORTED_BLENDER.min[1]);
}
/**
 * Blender version that wrote a .blend file, from its header: legacy "BLENDER-v405" (3 digits) or the
 * large-file header "BLENDER17-01v0503" (4 digits).
 *
 * @param header The first bytes of the file as latin1 text.
 * @returns "major.minor" (e.g. "5.3"), or null when the header carries no version.
 * @example blendFileVersion('BLENDER17-01v0503') === '5.3'
 */
export function blendFileVersion(header: string): string | null {
  const m = /^BLENDER.*?v(\d{3,4})/.exec(header.slice(0, 24));
  if (!m) return null;
  const d = m[1]!;
  return d.length === 4 ? `${Number(d.slice(0, 2))}.${Number(d.slice(2))}` : `${Number(d[0])}.${Number(d.slice(1))}`;
}

function compareVersions(a: string | null, b: string | null): number {
  const x = parseVersion(a) ?? [0, 0, 0], y = parseVersion(b) ?? [0, 0, 0];
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
}

const compact = (list: string[], max = 20): { count: number; ids: string[] } => ({ count: list.length, ids: list.slice(0, max) });
function compactSummary(s: ImportSummary) {
  return {
    screensAdded: compact(s.screensAdded), screensUpdated: compact(s.screensUpdated), widgetsAdded: compact(s.widgetsAdded), widgetsUpdated: compact(s.widgetsUpdated),
    widgetsRemoved: compact(s.widgetsRemoved), widgetsReordered: compact(s.widgetsReordered), componentsSaved: compact(s.componentsSaved), assetsSaved: compact(s.assetsSaved),
    motionsSaved: compact(s.motionsSaved), notInIr: compact(s.notInIr), blenderStateChanged: s.blenderStateChanged, opCount: s.opCount,
  };
}

/** Run `fn`, turning IrError into an actionable tool failure. */
function guard<T>(fn: () => T): T {
  try {
    return fn();
  } catch (err) {
    if (err instanceof IrError) fail(err.code, err.message, { hint: err.hint, retryable: false });
    throw err;
  }
}

// ---------------------------------------------------------------------------------------------
// Service
// ---------------------------------------------------------------------------------------------

/** Main-process Blender integration: discovery, add-on install, exchange folder, headless runs, live reload. */
export class BlenderService {
  private readonly run: Runner;
  private readonly spawner: DetachedSpawner;
  private readonly env: NodeJS.ProcessEnv;
  private readonly platform: NodeJS.Platform;
  private readonly home: string;
  private readonly now: () => Date;
  /** Directory holding `fm1box_blender/` and `fm1box_admin.py` (the add-on shipped with this fBox). */
  readonly addonDir: string;
  private detected: DetectResult | null = null;
  private enabledIn = new Map<string, boolean>();
  private lastSync: SyncInfo | null = null;
  private watching: { dir: string; watcher: FSWatcher | null; poll: ReturnType<typeof setInterval>; timer: ReturnType<typeof setTimeout> | null; mtimeMs: number; size: number; removeMissing: boolean; startedAt: string } | null = null;
  private lastIr: SceneIr | null = null;

  /** Create the service; nothing is started or detected until a tool asks. */
  constructor(readonly host: HostServices, private readonly opts: BlenderServiceOptions = {}) {
    this.run = opts.run ?? runProcess;
    this.spawner = opts.spawnDetached ?? spawnDetached;
    this.env = { ...process.env, ...(opts.env ?? {}) };
    this.platform = opts.platform ?? process.platform;
    this.home = opts.homeDir ?? homedir();
    this.now = opts.now ?? (() => new Date());
    let dir = opts.addonDir;
    if (!dir) {
      const beside = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'addon');
      dir = existsSync(join(beside, 'fm1box_blender', '__init__.py')) ? beside : join(host.resourcesDir, 'blender', 'addon');
    }
    this.addonDir = dir;
  }

  // ---- discovery -------------------------------------------------------------------------------

  private candidates(explicit?: string): Array<{ path: string; source: string }> {
    const out: Array<{ path: string; source: string }> = [];
    const add = (path: string | null | undefined, source: string) => { if (path) out.push({ path, source }); };
    add(explicit, 'tool input');
    add(this.opts.configuredPath?.(), 'settings (toolchains.blenderPath)');
    add(this.env.FM1BOX_BLENDER, 'environment (FM1BOX_BLENDER)');
    if (this.opts.candidates) return [...out, ...this.opts.candidates()];
    const exe = this.platform === 'win32' ? 'blender.exe' : 'blender';
    for (const dir of (this.env.PATH ?? this.env.Path ?? '').split(delimiter)) if (dir) add(join(dir, exe), 'PATH');
    const subdirs = (root: string, pattern: RegExp): string[] => {
      try { return readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory() && pattern.test(d.name)).map((d) => join(root, d.name)); } catch { return []; }
    };
    if (this.platform === 'win32') {
      for (const pf of [this.env.ProgramFiles, this.env['ProgramFiles(x86)'], this.env.ProgramW6432]) {
        if (!pf) continue;
        for (const dir of subdirs(join(pf, 'Blender Foundation'), /^blender/i)) add(join(dir, exe), 'Program Files\\Blender Foundation');
        add(join(pf, 'Steam', 'steamapps', 'common', 'Blender', exe), 'Steam library');
      }
    } else if (this.platform === 'darwin') {
      for (const root of ['/Applications', join(this.home, 'Applications')]) {
        add(join(root, 'Blender.app', 'Contents', 'MacOS', 'Blender'), root);
        for (const app of subdirs(root, /^blender.*\.app$/i)) add(join(app, 'Contents', 'MacOS', 'Blender'), root);
      }
    } else {
      for (const p of ['/usr/bin/blender', '/usr/local/bin/blender', '/snap/bin/blender', '/var/lib/flatpak/exports/bin/org.blender.Blender', join(this.home, '.local', 'bin', 'blender')]) add(p, dirname(p));
      for (const root of ['/opt', this.home, join(this.home, 'Applications')]) for (const dir of subdirs(root, /^blender/i)) add(join(dir, 'blender'), root);
    }
    return out;
  }

  /** Windows: the executable registered for .blend files (registry), queried with reg.exe — no shell. */
  private async registryCandidates(): Promise<Array<{ path: string; source: string }>> {
    if (this.platform !== 'win32' || this.opts.candidates) return [];
    const out: Array<{ path: string; source: string }> = [];
    for (const key of ['HKCU\\Software\\Classes\\blendfile\\shell\\open\\command', 'HKLM\\SOFTWARE\\Classes\\blendfile\\shell\\open\\command']) {
      const r = await this.run('reg.exe', ['query', key, '/ve'], { timeoutMs: 5000, env: this.env });
      const m = /"([^"]+\.exe)"/i.exec(r.stdout);
      if (r.code === 0 && m) out.push({ path: join(dirname(m[1]!), 'blender.exe'), source: 'registry (.blend file association)' });
    }
    return out;
  }

  /**
   * Windows: executables of Blender processes that are running now (portable and daily builds are often
   * not installed anywhere else). Read with PowerShell's Get-Process; empty elsewhere or when it fails.
   *
   * @returns Candidates tagged "running Blender process".
   */
  private async runningCandidates(): Promise<Array<{ path: string; source: string }>> {
    if (this.platform !== 'win32' || this.opts.candidates) return [];
    const r = await this.run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Get-Process blender -ErrorAction SilentlyContinue | ForEach-Object { $_.Path }'], { timeoutMs: 10_000, env: this.env });
    if (r.code !== 0) return [];
    return [...new Set(r.stdout.split(/\r?\n/).map((l) => l.trim()).filter((l) => /blender\.exe$/i.test(l)))].map((path) => ({ path, source: 'running Blender process' }));
  }

  // ---- Blender's own copy buffer (Ctrl+C in Object mode) -------------------------------------------

  /**
   * Where Blender may have written its Object-mode copy buffer, newest first. Blender uses its temporary
   * directory (the OS temp folder unless changed in Preferences > File Paths); `extra` adds a known path.
   *
   * @param extra Explicit copy-buffer file to consider first.
   * @returns Existing files with their modification time.
   */
  copyBufferCandidates(extra?: string): Array<{ path: string; mtimeMs: number }> {
    const dirs = [tmpdir(), this.env.TEMP, this.env.TMP, this.platform === 'win32' ? 'C:\\tmp' : '/tmp'].filter((d): d is string => !!d);
    const files = [...(extra ? [extra] : []), ...dirs.map((d) => join(d, 'copybuffer.blend'))];
    const out: Array<{ path: string; mtimeMs: number }> = [];
    const seen = new Set<string>();
    for (const f of files) {
      const key = resolve(f).toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      try { const st = statSync(f); if (st.isFile()) out.push({ path: resolve(f), mtimeMs: st.mtimeMs }); } catch { /* not there */ }
    }
    if (extra && out[0]?.path !== resolve(extra)) fail('not_found', `No Blender copy buffer at ${extra}.`);
    return extra ? out.slice(0, 1) : out.sort((a, b) => b.mtimeMs - a.mtimeMs);
  }

  /**
   * Read the objects last copied with Ctrl+C in Blender and turn the SELECTED ones into an fbox/mesh2d-set
   * payload: evaluated geometry (booleans, mirrors, geometry nodes applied), unselected helpers such as
   * boolean cutters left out, the layout fitted into the screen. Runs Blender headless on a private copy of
   * the copy buffer with a Blender at least as new as the one that wrote it; nothing is changed.
   *
   * @param input.copybuffer Explicit copy-buffer file (default: the newest in Blender's temp folders).
   * @param input.path Blender executable to use (default: the newest install or running Blender that can read the file).
   * @param input.projection Flattening view; "auto" looks along the flattest axis.
   * @param input.width Screen width the layout is fitted into (default 240).
   * @param input.height Screen height (default 240).
   * @param input.allEdges Keep inner seams between faces as edges too (default: outlines only).
   * @returns { payload, info, copyBuffer, blender, timings }.
   * @throws ToolFailure not_found (no copy buffer), blender_not_found (no Blender new enough), nothing_to_paste,
   *   mesh_too_large, blender_failed.
   */
  async readCopyBuffer(input: { copybuffer?: string; path?: string; projection?: 'auto' | 'top' | 'front' | 'side'; width?: number; height?: number; allEdges?: boolean } = {}, signal?: AbortSignal) {
    const found = this.copyBufferCandidates(input.copybuffer);
    if (!found.length) fail('not_found', 'Blender has no copy buffer yet.', { hint: 'In Blender select the objects in Object mode and press Ctrl+C, then paste in fBox again.' });
    const source = found[0]!;
    const header = readFileSync(source.path).subarray(0, 32).toString('latin1');
    if (!header.startsWith('BLENDER')) fail('invalid_input', `${slash(source.path)} is not a .blend file (compressed copy buffers are not supported).`);
    const need = blendFileVersion(header);
    let install: BlenderInstall;
    if (input.path) install = await this.requireBlender(input.path, signal);
    else {
      const pick = (d: DetectResult): BlenderInstall | undefined => [...d.installs].sort((a, b) => compareVersions(b.version, a.version)).find((i) => !need || compareVersions(i.version, need) >= 0);
      install = pick(await this.detect({}, signal)) ?? pick(await this.detect({ refresh: true }, signal)) as BlenderInstall;
      if (!install) fail('blender_not_found', `The copy buffer was written by Blender ${need ?? '(unknown version)'}; no installed or running Blender that new was found.`, { hint: 'Keep that Blender open while pasting, or set its path in Settings (toolchains.blenderPath).' });
    }
    const dir = mkdtempSync(join(tmpdir(), 'fbox-copybuffer-'));
    try {
      const copy = join(dir, 'copybuffer.blend'), out = join(dir, 'mesh2d.json'), reportPath = join(dir, 'report.json');
      copyFileSync(source.path, copy);
      const args = ['--copybuffer', copy, '--out', out, '--report', reportPath, '--projection', input.projection ?? 'auto', '--width', String(input.width ?? 240), '--height', String(input.height ?? 240), ...(input.allEdges ? ['--all-edges'] : [])];
      const { report, run } = await this.headless(install, 'copybuffer', args, { timeoutMs: 90_000, signal });
      const payload = JSON.parse(readFileSync(out, 'utf8')) as unknown;
      return {
        payload, info: report.mesh2d ?? null,
        copyBuffer: { path: slash(source.path), modified: new Date(source.mtimeMs).toISOString(), blenderVersion: need },
        blender: { path: install.path, version: report.blenderVersion ?? install.version },
        timings: { blenderProcessMs: run.durationMs, extractMs: report.timings?.extractMs ?? null },
      };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  private userAddonsDir(version: string | null): string | null {
    const mm = version ? /^(\d+\.\d+)/.exec(version)?.[1] : null;
    if (this.env.BLENDER_USER_SCRIPTS) return join(this.env.BLENDER_USER_SCRIPTS, 'addons');
    if (this.env.BLENDER_USER_RESOURCES) return join(this.env.BLENDER_USER_RESOURCES, 'scripts', 'addons');
    if (!mm) return null;
    if (this.platform === 'win32') return join(this.env.APPDATA ?? join(this.home, 'AppData', 'Roaming'), 'Blender Foundation', 'Blender', mm, 'scripts', 'addons');
    if (this.platform === 'darwin') return join(this.home, 'Library', 'Application Support', 'Blender', mm, 'scripts', 'addons');
    return join(this.env.XDG_CONFIG_HOME ?? join(this.home, '.config'), 'blender', mm, 'scripts', 'addons');
  }

  /** Files of the add-on shipped with fBox: relative path (forward slashes) → bytes. */
  addonFiles(): Map<string, Uint8Array> {
    const root = join(this.addonDir, 'fm1box_blender');
    const out = new Map<string, Uint8Array>();
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.name === '__pycache__' || entry.name.startsWith('.')) continue;
        const full = join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.isFile() && /\.(py|md|txt)$/i.test(entry.name)) out.set(slash(relative(root, full)), new Uint8Array(readFileSync(full)));
      }
    };
    if (existsSync(root)) walk(root);
    return out;
  }

  /** `ADDON_VERSION` of the add-on in `dir` (default: the shipped one), or null when it cannot be read. */
  addonVersion(dir = join(this.addonDir, 'fm1box_blender')): string | null {
    try {
      return /^ADDON_VERSION\s*=\s*"([^"]+)"/m.exec(readFileSync(join(dir, 'ir.py'), 'utf8'))?.[1] ?? null;
    } catch {
      return null;
    }
  }

  private addonState(install: { path: string; version: string | null }): AddonState {
    const dir = this.userAddonsDir(install.version);
    const target = dir ? join(dir, 'fm1box_blender') : null;
    const installed = !!target && existsSync(join(target, '__init__.py'));
    let upToDate = false;
    if (installed) {
      upToDate = true;
      for (const [rel, bytes] of this.addonFiles()) {
        const p = join(target!, ...rel.split('/'));
        if (!existsSync(p) || sha256(new Uint8Array(readFileSync(p))) !== sha256(bytes)) { upToDate = false; break; }
      }
    }
    const known = this.enabledIn.get(install.path);
    return { dir: dir ? slash(dir) : null, installed, version: installed ? this.addonVersion(target!) : null, upToDate, enabled: installed && known !== undefined ? known : installed ? 'unknown' : false };
  }

  /** Find Blender installs (cached after the first run unless `refresh` or an explicit `path`), with versions and add-on state. */
  async detect(input: { path?: string; refresh?: boolean } = {}, signal?: AbortSignal): Promise<DetectResult> {
    if (this.detected && !input.refresh && !input.path) return this.refreshAddonState(this.detected);
    const all = [...this.candidates(input.path), ...(await this.registryCandidates()), ...(await this.runningCandidates())];
    const seen = new Set<string>();
    const found: Array<{ path: string; source: string }> = [];
    const searched: string[] = [];
    for (const c of all) {
      const key = this.platform === 'win32' ? resolve(c.path).toLowerCase() : resolve(c.path);
      if (seen.has(key)) continue;
      seen.add(key);
      searched.push(slash(c.path));
      let ok = false;
      try { ok = statSync(c.path).isFile(); } catch { ok = false; }
      if (ok) found.push({ path: resolve(c.path), source: c.source });
    }
    const installs = await Promise.all(found.map(async (c): Promise<BlenderInstall> => {
      const r = await this.run(c.path, ['--version'], { timeoutMs: 30_000, env: this.env, signal });
      const fromOutput = /Blender\s+(\d+\.\d+(?:\.\d+)?)/.exec(r.stdout)?.[1] ?? null;
      const fromDir = /blender[ _-]?(\d+\.\d+(?:\.\d+)?)/i.exec(basename(dirname(c.path)))?.[1] ?? null;
      const version = fromOutput ?? fromDir;
      const supported = versionSupported(version);
      const note = !version ? '`blender --version` did not answer; version unknown'
        : supported ? null
          : `Blender ${version} is outside the range the add-on targets (${SUPPORTED_BLENDER.min.join('.')} – ${SUPPORTED_BLENDER.maxMajor}.x); it may work but is untested`;
      return { path: slash(c.path), version, versionSource: fromOutput ? 'blender --version' : fromDir ? 'folder name' : 'unknown', source: c.source, supported, note, addon: this.addonState({ path: slash(c.path), version }) };
    }));
    installs.sort((a, b) => Number(b.supported) - Number(a.supported) || compareVersions(b.version, a.version));
    const wanted = input.path ?? this.opts.configuredPath?.() ?? this.env.FM1BOX_BLENDER;
    const wantedKey = wanted ? slash(resolve(wanted)).toLowerCase() : null;
    const selected = (wantedKey ? installs.find((i) => i.path.toLowerCase() === wantedKey) : undefined) ?? installs[0] ?? null;
    const result: DetectResult = {
      status: installs.length ? 'ok' : 'blender_not_found', installs, selected,
      addon: { sourceDir: slash(this.addonDir), version: this.addonVersion(), available: existsSync(join(this.addonDir, 'fm1box_blender', '__init__.py')), irVersion: IR_VERSION },
      searched: searched.slice(0, 40),
      remediation: installs.length ? null : NOT_FOUND_HINT,
    };
    if (!input.path) this.detected = result;
    return result;
  }

  private refreshAddonState(result: DetectResult): DetectResult {
    for (const i of result.installs) i.addon = this.addonState(i);
    return result;
  }

  /** The Blender to use, or a `blender_not_found` tool failure with remediation. */
  async requireBlender(path?: string, signal?: AbortSignal): Promise<BlenderInstall> {
    const d = await this.detect(path ? { path } : {}, signal);
    if (path) {
      const want = slash(resolve(path)).toLowerCase();
      const hit = d.installs.find((i) => i.path.toLowerCase() === want);
      if (!hit) fail('blender_not_found', `No Blender executable at ${path}.`, { hint: NOT_FOUND_HINT, details: { searched: d.searched } });
      return hit;
    }
    if (!d.selected) fail('blender_not_found', 'Blender is not installed, or fBox could not find it.', { hint: NOT_FOUND_HINT, details: { searched: d.searched } });
    return d.selected;
  }

  private requireAddonSource(): void {
    if (!existsSync(join(this.addonDir, 'fm1box_blender', 'headless.py'))) {
      fail('addon_missing', `The fBox Blender add-on is missing from this installation (${slash(this.addonDir)}).`, { hint: 'Reinstall fBox; the add-on ships in its resources.' });
    }
  }

  // ---- exchange directory --------------------------------------------------------------------------

  /** Absolute `<project>/blender/exchange` of the open project (throws a tool failure when no project is open). */
  exchangeDir(): string {
    return this.host.resolveInProject(EXCHANGE.dir);
  }

  private budget(explicit?: number): number | undefined {
    if (explicit) return explicit;
    const v = this.host.requireProject().settings['blender.assetByteBudget'];
    return typeof v === 'number' && v > 0 ? Math.floor(v) : undefined;
  }

  /** Write `ir` and copy the image assets it references into `dir` (mirroring the project layout). */
  private writeExchange(dir: string, ir: SceneIr): { irPath: string; assetsCopied: string[]; assetsMissing: string[] } {
    mkdirSync(dir, { recursive: true });
    const assetsCopied: string[] = [], assetsMissing: string[] = [];
    for (const a of ir.assets) {
      if (!IMAGE_KINDS.has(a.kind)) continue;
      const rel = safeRelativePath(a.path);
      const src = this.host.resolveInProject(rel);
      const st = statSync(src, { throwIfNoEntry: false });
      if (!st || !st.isFile() || st.size > MAX_ASSET_BYTES) { assetsMissing.push(a.id); continue; }
      const dest = resolve(dir, rel);
      if (!isInside(dir, dest)) fail('unsafe_path', `Asset path escapes the exchange directory: ${rel}`);
      const have = statSync(dest, { throwIfNoEntry: false });
      if (have && have.size === st.size && have.mtimeMs >= st.mtimeMs) continue;
      mkdirSync(dirname(dest), { recursive: true });
      copyFileSync(src, dest);
      assetsCopied.push(rel);
    }
    const irPath = join(dir, EXCHANGE.fromFm1box);
    writeAtomic(irPath, serializeIr(ir));
    return { irPath, assetsCopied, assetsMissing };
  }

  private buildIr(input: { screenIds?: string[]; assetByteBudget?: number }): SceneIr {
    const project = this.host.requireProject();
    return guard(() => projectToIr(project, input.screenIds?.length ? input.screenIds : undefined, {
      assetByteBudget: this.budget(input.assetByteBudget), bandHeight: 16, now: this.now(), projectRevision: this.host.requireStore().revision, generatorVersion: this.opts.appVersion ?? '0.1.0',
    }));
  }

  /** Project (or `screenIds`) → `fm1box.ir.json` + copies of the image assets in the exchange folder. */
  exportScene(input: { screenIds?: string[]; assetByteBudget?: number } = {}) {
    const ir = this.buildIr(input);
    const dir = this.exchangeDir();
    const written = this.writeExchange(dir, ir);
    this.lastIr = ir;
    this.noteSync({ ok: true, direction: 'export', trigger: 'manual', applied: false, opCount: 0, changedScreenIds: [], message: `Exported ${ir.screens.length} screens to the exchange folder` });
    return { exchangeDir: slash(dir), irPath: slash(written.irPath), irVersion: ir.irVersion, summary: summarizeIr(ir), assetsCopied: written.assetsCopied, assetsMissing: written.assetsMissing };
  }

  /** Read and validate `blender.ir.json` from a directory (untrusted input). */
  readIr(dir: string, file: string = EXCHANGE.fromBlender): SceneIr {
    const path = join(dir, file);
    const st = lstatSync(path, { throwIfNoEntry: false });
    if (!st) fail('not_found', `There is no ${file} in ${slash(dir)}.`, { hint: 'In Blender: fBox panel → Export to fBox (the exchange folder must be this project\'s blender/exchange).' });
    if (st.isSymbolicLink() || !st.isFile()) fail('unsafe_path', `${file} is not a regular file.`);
    if (st.size > MAX_IR_BYTES) fail('too_large', `${file} is larger than ${MAX_IR_BYTES} bytes.`);
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(path, 'utf8'));
    } catch (err) {
      fail('invalid_ir', `${file} is not valid JSON: ${(err as Error).message.slice(0, 160)}`, { retryable: true, hint: 'Blender may still be writing it; try again.' });
    }
    return guard(() => parseIr(raw));
  }

  /**
   * Validate every asset file the IR brings along and return the copies to perform. Nothing is written
   * here. Files must be regular files inside `<dir>/assets/`, within the size caps, and match the IR's hash.
   */
  private planAssetCopies(dir: string, ir: SceneIr, warnings: IrDiagnostic[]): Array<{ rel: string; bytes: Uint8Array }> {
    const project = this.host.requireProject();
    const copies: Array<{ rel: string; bytes: Uint8Array }> = [];
    const realDir = realpathSync(dir);
    let total = 0;
    for (const a of ir.assets) {
      const rel = safeRelativePath(a.path);
      const existing = project.assets[a.id];
      const src = resolve(dir, rel);
      const st = isInside(dir, src) ? lstatSync(src, { throwIfNoEntry: false }) : undefined;
      if (!st) {
        if (!existing && a.role === 'rendered') warnings.push({ code: 'asset_file_missing', severity: 'warning', target: a.id, message: `Asset "${a.name}" is in the IR but ${rel} is not in the exchange folder; the widget will show nothing until it is rendered.` });
        continue;
      }
      if (st.isSymbolicLink() || !st.isFile()) fail('unsafe_path', `Asset ${rel} in the exchange folder is not a regular file.`);
      if (!isInside(realDir, realpathSync(src))) fail('unsafe_path', `Asset ${rel} resolves outside the exchange folder.`);
      if (st.size > MAX_ASSET_BYTES) fail('too_large', `Asset ${rel} is larger than ${MAX_ASSET_BYTES} bytes.`);
      total += st.size;
      if (total > MAX_TOTAL_ASSET_BYTES) fail('too_large', `Assets in the exchange folder exceed ${MAX_TOTAL_ASSET_BYTES} bytes in total.`);
      const bytes = new Uint8Array(readFileSync(src));
      const hash = sha256(bytes);
      if (existing && existing.path === rel) {
        // The copy fBox itself put there on export: nothing to bring back unless the artist changed it.
        const mine = statSync(this.host.resolveInProject(rel), { throwIfNoEntry: false });
        if (mine?.isFile() && mine.size === bytes.length && sha256(new Uint8Array(readFileSync(this.host.resolveInProject(rel)))) === hash) continue;
      }
      // From here on a file will be written into the project: it must be under assets/.
      const safe = guard(() => safeAssetPath(rel));
      if (a.sha256 && a.sha256 !== hash) {
        if (a.role === 'rendered') fail('hash_mismatch', `Asset ${safe} does not match the hash recorded in the IR.`, { hint: 'Export from Blender again (the file changed after the IR was written).', retryable: true });
        warnings.push({ code: 'asset_changed', severity: 'info', target: a.id, message: `Asset "${a.name}" was edited in the exchange folder; the new file replaces ${safe}.` });
      }
      if (/\.png$/i.test(safe)) {
        const size = pngSize(bytes);
        if (!size) fail('invalid_asset', `Asset ${safe} is not a PNG file.`);
        const expectW = a.width ? a.width * (a.frames ?? 1) : null;
        if ((expectW && size.width !== expectW) || (a.height && size.height !== a.height)) {
          warnings.push({ code: 'asset_size_mismatch', severity: 'warning', target: a.id, message: `Asset "${a.name}" is ${size.width}x${size.height} pixels but the IR says ${expectW}x${a.height}.` });
        }
      }
      a.bytes = bytes.length;
      a.sha256 = hash;
      const dest = this.host.resolveInProject(safe);
      const have = statSync(dest, { throwIfNoEntry: false });
      if (have && have.isFile() && have.size === bytes.length && sha256(new Uint8Array(readFileSync(dest))) === hash) continue;
      copies.push({ rel: safe, bytes });
    }
    return copies;
  }

  /** IR from `dir` → validated → assets copied → ONE undo step. */
  importScene(input: { removeMissing?: boolean; dryRun?: boolean; allowOtherProject?: boolean } = {}, source: Pick<ToolContext, 'source'> | ChangeSource = 'import', dir: string = this.exchangeDir(), trigger: SyncInfo['trigger'] = 'manual') {
    const ir = this.readIr(dir);
    const project = this.host.requireProject();
    if (ir.project.id && ir.project.id !== project.id && !input.allowOtherProject) {
      fail('project_mismatch', `The exchange folder holds a scene of project "${ir.project.name}" (${ir.project.id}), not of the open project.`, { hint: 'Export from fBox first, or pass allowOtherProject to import it anyway.' });
    }
    const warnings: IrDiagnostic[] = [];
    const copies = this.planAssetCopies(dir, ir, warnings);
    const plan = guard(() => planIrImport(ir, project, { removeMissing: input.removeMissing === true }));
    const diff = this.lastIr ? diffIr(this.lastIr, ir) : null;
    const changedScreenIds = diff ? diff.changedScreenIds : ir.screens.map((s) => s.id);
    const diagnostics = [...ir.diagnostics, ...plan.warnings, ...warnings];
    const seen = new Set(diagnostics.map((d) => `${d.code}|${d.target ?? ''}`));
    for (const d of validateIr(ir, { assetByteBudget: this.budget() })) if (!seen.has(`${d.code}|${d.target ?? ''}`)) diagnostics.push(d);
    const base = { irVersion: ir.irVersion, source: ir.provenance.source, generator: ir.generator, summary: compactSummary(plan.summary), warnings: diagnostics.slice(0, 60), warningCount: diagnostics.length };
    if (input.dryRun) return { ...base, applied: false, dryRun: true, revision: this.host.requireStore().revision, assetsCopied: copies.map((c) => c.rel), changedScreenIds };
    for (const c of copies) writeAtomic(this.host.resolveInProject(c.rel), c.bytes);
    let revision = this.host.requireStore().revision;
    const applied = plan.commands.length > 0;
    if (applied) revision = this.host.apply(mergeCommands(plan.commands, 'Import from Blender'), source).revision;
    this.lastIr = ir;
    this.noteSync({
      ok: true, direction: 'import', trigger, applied, opCount: plan.summary.opCount, changedScreenIds: applied ? changedScreenIds : [],
      message: applied ? `Imported from Blender: ${plan.summary.widgetsAdded.length} widgets added, ${plan.summary.widgetsUpdated.length} updated, ${plan.summary.motionsSaved.length} motions` : 'Blender scene matches the project (nothing to import)',
    });
    return { ...base, applied, dryRun: false, revision, assetsCopied: copies.map((c) => c.rel), changedScreenIds };
  }

  // ---- headless Blender ---------------------------------------------------------------------------

  private async headless(install: BlenderInstall, command: string, args: string[], opts: { blend?: string; timeoutMs: number; logPath?: string; signal?: AbortSignal }): Promise<{ report: any; run: RunResult; argv: string[] }> {
    this.requireAddonSource();
    const script = join(this.addonDir, 'fm1box_blender', 'headless.py');
    const argv = ['--background', '--factory-startup', ...(opts.blend ? [opts.blend] : []), '--python-exit-code', '1', '--python', script, '--', command, ...args];
    const run = await this.run(install.path, argv, { timeoutMs: opts.timeoutMs, env: this.env, signal: opts.signal });
    if (opts.logPath) writeAtomic(opts.logPath, `$ ${install.path} ${argv.join(' ')}\n\n--- stdout ---\n${run.stdout.slice(-200_000)}\n--- stderr ---\n${run.stderr.slice(-50_000)}\n`);
    const reportAt = args[args.indexOf('--report') + 1];
    let report: any = null;
    if (args.includes('--report') && reportAt && existsSync(reportAt)) {
      try { report = JSON.parse(readFileSync(reportAt, 'utf8')); } catch { report = null; }
    }
    if (run.error === 'ENOENT') fail('blender_not_found', `Blender could not be started (${install.path}).`, { hint: NOT_FOUND_HINT });
    if (run.timedOut) fail('timeout', `Blender did not finish "${command}" within ${Math.round(opts.timeoutMs / 1000)} s.`, { retryable: true });
    if (run.code !== 0 || !report || report.ok !== true) {
      const message = report?.error?.message ?? (run.stderr.trim().split('\n').slice(-3).join(' ') || `exit code ${run.code}`);
      fail(report?.error?.code && report.error.code !== 'blender_script_error' ? String(report.error.code) : 'blender_failed', `Blender ${install.version ?? ''} failed during "${command}": ${String(message).slice(0, 400)}`, {
        hint: opts.logPath ? `See ${slash(opts.logPath)} for Blender's output.` : undefined, details: { exitCode: run.code, argv },
      });
    }
    return { report, run, argv };
  }

  /** Export IR → Blender builds the scene → Blender re-exports → diff. Leaves every artifact in the evidence directory. */
  async roundTrip(input: { screenIds?: string[]; path?: string; tolerance?: number } = {}, signal?: AbortSignal) {
    const install = await this.requireBlender(input.path, signal);
    const irA = this.buildIr(input);
    const stamp = this.now().toISOString().replace(/[:.]/g, '-');
    const dir = this.host.resolveInProject(`blender/roundtrip/${stamp}`);
    this.writeExchange(dir, irA);
    const reportPath = join(dir, EXCHANGE.report), blend = join(dir, 'scene.blend'), logPath = join(dir, 'blender.log');
    const t0 = Date.now();
    const { report, run } = await this.headless(install, 'roundtrip', ['--exchange', dir, '--blend-out', blend, '--report', reportPath], { timeoutMs: 150_000, logPath, signal });
    const irB = this.readIr(dir);
    const diff = diffIr(irA, irB, { tolerance: input.tolerance ?? 0 });
    const reimport = planIrImport(irB, this.host.requireProject());
    const semanticOps = reimport.commands.filter((c) => !c.label.startsWith(`Set blender`)).reduce((n, c) => n + c.ops.length, 0);
    const result = {
      equal: diff.equal, counts: diff.counts, changes: diff.changes.slice(0, 40), truncated: diff.truncated || diff.changes.length > 40,
      /** Ops a real import of the round-tripped scene would apply to the design (0 = nothing would change). */
      reimportDesignOps: semanticOps,
      blender: { path: install.path, version: report.blenderVersion ?? install.version },
      summary: { exported: summarizeIr(irA), returned: summarizeIr(irB) },
      diagnostics: irB.diagnostics.slice(0, 30),
      lossy: KNOWN_LOSSY,
      timings: { blenderProcessMs: run.durationMs, importMs: report.timings?.importMs ?? null, exportMs: report.timings?.exportMs ?? null, totalMs: Date.now() - t0 },
      evidence: { dir: slash(dir), irIn: slash(join(dir, EXCHANGE.fromFm1box)), irOut: slash(join(dir, EXCHANGE.fromBlender)), blend: slash(blend), report: slash(reportPath), log: slash(logPath), diff: slash(join(dir, 'diff.json')) },
    };
    writeAtomic(join(dir, 'diff.json'), `${JSON.stringify({ equal: diff.equal, counts: diff.counts, changes: diff.changes, reimportDesignOps: semanticOps }, null, 2)}\n`);
    return result;
  }

  /** Headless render of every object marked "render as asset" in a saved .blend of this project. */
  async render(input: { blend?: string; engine?: 'BLENDER_WORKBENCH' | 'CYCLES' | 'EEVEE'; antialias?: boolean; importAfter?: boolean; path?: string } = {}, source: Pick<ToolContext, 'source'> | ChangeSource = 'import', signal?: AbortSignal) {
    const install = await this.requireBlender(input.path, signal);
    const rel = guard(() => safeRelativePath(input.blend ?? 'blender/scene.blend'));
    const blend = this.host.resolveInProject(rel);
    if (!existsSync(blend)) {
      fail('blend_not_found', `There is no Blender file at ${rel} in the project.`, { hint: 'Open the project in Blender (blender.openInBlender), mark objects "Render as asset" and save the scene as blender/scene.blend.' });
    }
    const dir = this.exchangeDir();
    mkdirSync(dir, { recursive: true });
    const reportPath = join(dir, EXCHANGE.report), logPath = join(dir, 'blender.log');
    const args = ['--exchange', dir, '--report', reportPath, '--engine', input.engine ?? 'BLENDER_WORKBENCH', ...(input.antialias ? ['--antialias'] : [])];
    const { report, run } = await this.headless(install, 'render', args, { blend, timeoutMs: 540_000, logPath, signal });
    const rendered = (Array.isArray(report.rendered) ? report.rendered : []).map((r: any) => ({
      assetId: String(r.assetId), widgetId: String(r.widgetId), object: String(r.object), path: String(r.path), width: Number(r.width), height: Number(r.height), frames: Number(r.frames),
      bytes: Number(r.bytes), sha256: String(r.sha256), engine: String(r.engine), antialiasing: !!r.antialiasing, targetFormat: String(r.targetFormat), targetBytes: r.targetBytes ?? null,
      quantize: r.quantize ? { uniqueBefore: r.quantize.uniqueBefore, uniqueAfter: r.quantize.uniqueAfter, maxError: r.quantize.maxError, preview: r.quantize.preview } : null,
    }));
    const imported = input.importAfter ? this.importScene({}, source) : null;
    return {
      blender: { path: install.path, version: report.blenderVersion ?? install.version }, blend: rel, rendered, diagnostics: (report.diagnostics ?? []).slice(0, 30),
      timings: { blenderProcessMs: run.durationMs, exportMs: report.timings?.exportMs ?? null }, exchangeDir: slash(dir), log: slash(logPath),
      imported: imported ? { applied: imported.applied, revision: imported.revision, assetsCopied: imported.assetsCopied } : null,
      next: imported ? null : 'Call blender.importScene to bring the rendered assets and image widgets into the project.',
    };
  }

  /** Copy the add-on into the chosen Blender's user add-on directory and enable it (headless). */
  async installAddon(input: { path?: string; enable?: boolean } = {}, signal?: AbortSignal) {
    const install = await this.requireBlender(input.path, signal);
    this.requireAddonSource();
    const admin = join(this.addonDir, 'fm1box_admin.py');
    // An explicitly redirected Blender profile (tests, portable setups). Blender silently IGNORES
    // BLENDER_USER_CONFIG / BLENDER_USER_SCRIPTS when the directory does not exist and falls back to the
    // user's real profile, so the directories are created first and the redirection is verified before
    // anything that saves preferences is allowed to run.
    const isolatedConfig = this.opts.env?.BLENDER_USER_CONFIG ? resolve(this.opts.env.BLENDER_USER_CONFIG) : null;
    if (isolatedConfig) mkdirSync(isolatedConfig, { recursive: true });
    if (this.opts.env?.BLENDER_USER_SCRIPTS) mkdirSync(join(this.opts.env.BLENDER_USER_SCRIPTS, 'addons'), { recursive: true });
    const ask = async (command: string, factory: boolean) => {
      const guardArgs = isolatedConfig && !factory ? ['--require-config-dir', isolatedConfig] : [];
      const argv = ['--background', ...(factory ? ['--factory-startup'] : []), '--python-exit-code', '1', '--python', admin, '--', command, ...guardArgs];
      const r = await this.run(install.path, argv, { timeoutMs: 90_000, env: this.env, signal });
      const line = /^FM1BOX_JSON:(.*)$/m.exec(r.stdout)?.[1];
      let json: any = null;
      try { json = line ? JSON.parse(line) : null; } catch { json = null; }
      if (r.error === 'ENOENT') fail('blender_not_found', `Blender could not be started (${install.path}).`, { hint: NOT_FOUND_HINT });
      if (!json) fail('blender_failed', `Blender did not answer the add-on ${command} request (exit code ${r.code}${r.timedOut ? ', timed out' : ''}).`, { details: { argv, stderr: r.stderr.slice(-600) } });
      // Ground truth from Blender's own console output: which preferences files it touched. Blender 3.6-4.x
      // prints 'Read prefs: "…"' / 'Writing userprefs: "…"'; 5.x prints 'Read user preferences: "…"' /
      // 'Writing user preferences: "…"' after a timestamped log prefix.
      const prefsRead = /Read (?:prefs|user preferences): "([^"]+)"/.exec(r.stdout)?.[1] ?? null;
      const prefsWritten = /Writing (?:userprefs|user preferences): "([^"]+)"/.exec(r.stdout)?.[1] ?? null;
      return { ...(json as { ok: boolean; error?: string; addonsDir: string | null; configDir: string; installed: boolean; installedPath: string | null; installedVersion: string | null; enabled: boolean }), prefsRead, prefsWritten };
    };
    const outsideIsolated = (p: string | null): boolean => !!isolatedConfig && !!p && !isInside(isolatedConfig, resolve(p));
    const paths = await ask('paths', true);
    if (!paths.addonsDir || !/^([a-zA-Z]:[\\/]|\/)/.test(paths.addonsDir)) fail('blender_failed', 'Blender did not report a usable user add-on directory.');
    const target = join(resolve(paths.addonsDir), 'fm1box_blender');
    const files = this.addonFiles();
    const written: Array<{ path: string; bytes: number; sha256: string }> = [];
    const removed: string[] = [];
    mkdirSync(target, { recursive: true });
    const stale = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) { if (entry.name === '__pycache__') { rmSync(full, { recursive: true, force: true }); removed.push(slash(full)); } else stale(full); }
        else if (/\.py$/i.test(entry.name) && !files.has(slash(relative(target, full)))) { rmSync(full, { force: true }); removed.push(slash(full)); }
      }
    };
    stale(target);
    for (const [rel, bytes] of files) {
      const dest = join(target, ...rel.split('/'));
      if (!isInside(target, dest)) fail('unsafe_path', `Add-on file ${rel} escapes the add-on directory.`);
      writeAtomic(dest, bytes);
      written.push({ path: slash(dest), bytes: bytes.length, sha256: sha256(bytes) });
    }
    let enabled: boolean | 'not requested' = 'not requested';
    let status = paths;
    let preferencesFile: string | null = null;
    if (input.enable !== false) {
      if (isolatedConfig) {
        // Pre-flight (writes nothing): start Blender the way `enable` will and see which preferences it reads.
        const probe = await ask('status', false);
        if (outsideIsolated(probe.prefsRead)) {
          fail('profile_isolation_failed', `Blender ignored the redirected profile and read ${probe.prefsRead}; the add-on was copied but NOT enabled, and no preferences were changed.`, { details: { expectedConfigDir: slash(isolatedConfig), written: written.map((w) => w.path) } });
        }
      }
      status = await ask('enable', false);
      preferencesFile = status.prefsWritten ? slash(status.prefsWritten) : null;
      if (outsideIsolated(status.prefsWritten)) {
        fail('profile_isolation_failed', `Blender saved its preferences to ${status.prefsWritten}, outside the redirected profile ${slash(isolatedConfig!)}.`, { details: { preferencesFile, written: written.map((w) => w.path) } });
      }
      if (!status.ok) fail('addon_enable_failed', `The add-on was copied but Blender could not enable it: ${status.error ?? 'unknown error'}`, { hint: 'Enable "fBox" by hand in Blender: Edit → Preferences → Add-ons.', details: { written: written.map((w) => w.path), preferencesFile } });
      enabled = status.enabled;
      this.enabledIn.set(install.path, status.enabled);
    }
    return {
      blender: { path: install.path, version: install.version }, addonsDir: slash(resolve(paths.addonsDir)), installedTo: slash(target), addonVersion: this.addonVersion(),
      written, removed, enabled, preferencesSaved: enabled === true,
      /** The preferences file Blender reported writing (enabling an add-on saves the whole userpref.blend). */
      preferencesFile, configDir: status.configDir || null,
      note: 'Open the 3D viewport sidebar (N) → fBox tab. The add-on only reads and writes files in the exchange folder you give it.',
    };
  }

  /** Export, then start the user's Blender GUI with a startup script that links the exchange folder and imports the IR. */
  async openInBlender(input: { screenIds?: string[]; blend?: string; liveLink?: boolean; path?: string } = {}, signal?: AbortSignal) {
    const install = await this.requireBlender(input.path, signal);
    this.requireAddonSource();
    const exported = this.exportScene({ screenIds: input.screenIds });
    const dir = this.exchangeDir();
    const rel = guard(() => safeRelativePath(input.blend ?? 'blender/scene.blend'));
    const blend = this.host.resolveInProject(rel);
    const hasBlend = existsSync(blend);
    const script = join(dir, 'fm1box_open.py');
    const py = (v: string) => JSON.stringify(v);
    writeAtomic(script, [
      '# Generated by fBox (blender.openInBlender). Links this Blender session to the project\'s exchange folder.',
      'import sys',
      'import bpy',
      `ADDON_PARENT = ${py(this.addonDir)}`,
      `EXCHANGE = ${py(dir)}`,
      `SAVE_AS = ${py(blend)}`,
      `LIVE = ${input.liveLink === false ? 'False' : 'True'}`,
      'if not hasattr(bpy.types.Scene, "fm1box"):',
      '    # The add-on is not installed/enabled in this Blender: load it for this session only.',
      '    if ADDON_PARENT not in sys.path:',
      '        sys.path.insert(0, ADDON_PARENT)',
      '    import fm1box_blender',
      '    fm1box_blender.register()',
      'def _fm1box_start():',
      '    import importlib',
      '    scene = bpy.context.scene',
      '    scene.fm1box.exchange_dir = EXCHANGE',
      '    ui = importlib.import_module(type(scene.fm1box).__module__)',
      '    try:',
      '        ui.do_import(scene)',
      '    except Exception as err:',
      '        print("fBox: import failed:", err)',
      '    scene.fm1box.live_link = LIVE',
      '    print("fBox: linked to", EXCHANGE, "- save the scene as", SAVE_AS, "to enable headless rendering")',
      '    return None',
      'bpy.app.timers.register(_fm1box_start, first_interval=0.5)',
      '',
    ].join('\n'));
    const argv = [...(hasBlend ? [blend] : []), '--python', script];
    let pid: number | null = null;
    try {
      pid = (await this.spawner(install.path, argv, { env: this.env, cwd: dir })).pid;
    } catch (err) {
      fail('blender_failed', `Blender could not be started: ${(err as Error).message}`, { hint: NOT_FOUND_HINT, details: { argv } });
    }
    return {
      launched: true, pid, blender: { path: install.path, version: install.version }, exchangeDir: exported.exchangeDir, startupScript: slash(script), blend: hasBlend ? rel : null,
      liveLink: input.liveLink !== false, summary: exported.summary,
      note: hasBlend ? `Opened ${rel}.` : `No ${rel} yet: Blender starts with a new scene built from the project. Save it as ${rel} to keep 3D sources with the project.`,
    };
  }

  // ---- live reload ----------------------------------------------------------------------------------

  private noteSync(info: Omit<SyncInfo, 'at'>): void {
    this.lastSync = { at: this.now().toISOString(), ...info };
    this.emitStatus();
  }

  private emitStatus(error?: string): void {
    // Same shape as @fm1box/runtime's ServiceStatus so the shell's service indicator can show it; the
    // `blender` field carries what the Twin needs to refresh (changed screens, revision of the sync).
    this.host.emit('service:status', {
      id: 'blender-link', name: 'Blender live link', state: error ? 'unhealthy' : this.watching ? 'running' : 'stopped', managed: true, pid: null, port: null, url: null,
      startedAt: this.watching?.startedAt ?? null, restarts: 0, lastExit: null, nextRestartAt: null, lastError: error ?? null,
      detail: this.lastSync?.message ?? null, blender: { watching: !!this.watching, lastSync: this.lastSync },
    });
  }

  /** Exchange folder files, live-link state and the last sync (works without a project: fields are null). */
  status() {
    let dir: string | null = null;
    try { dir = this.exchangeDir(); } catch { dir = null; }
    const stat = (file: string) => {
      const st = dir ? statSync(join(dir, file), { throwIfNoEntry: false }) : undefined;
      return st ? { modifiedAt: new Date(st.mtimeMs).toISOString(), bytes: st.size } : null;
    };
    return {
      exchangeDir: dir ? slash(dir) : null, watching: !!this.watching, watchingSince: this.watching?.startedAt ?? null, lastSync: this.lastSync,
      fromFm1box: stat(EXCHANGE.fromFm1box), fromBlender: stat(EXCHANGE.fromBlender), blend: dir ? existsSync(join(dirname(dir), 'scene.blend')) : false,
    };
  }

  /** Watch the exchange directory; when Blender rewrites `blender.ir.json`, import it and notify the renderer. */
  watch(input: { removeMissing?: boolean } = {}) {
    const dir = this.exchangeDir();
    if (this.watching && this.watching.dir === dir) return this.status();
    this.unwatch();
    mkdirSync(dir, { recursive: true });
    const file = join(dir, EXCHANGE.fromBlender);
    const st = statSync(file, { throwIfNoEntry: false });
    const debounce = this.opts.watchDebounceMs ?? 250;
    const check = () => {
      const w = this.watching;
      if (!w) return;
      const now = statSync(file, { throwIfNoEntry: false });
      if (!now || (now.mtimeMs === w.mtimeMs && now.size === w.size)) return;
      if (w.timer) clearTimeout(w.timer);
      w.timer = setTimeout(() => {
        const cur = statSync(file, { throwIfNoEntry: false });
        if (!this.watching || !cur) return;
        this.watching.mtimeMs = cur.mtimeMs;
        this.watching.size = cur.size;
        this.watching.timer = null;
        try {
          if (!this.host.getStore()) throw new ToolFailure({ code: 'no_project', message: 'No project is open.' });
          this.importScene({ removeMissing: this.watching.removeMissing }, 'import', dir, 'watch');
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          this.lastSync = { at: this.now().toISOString(), ok: false, direction: 'import', trigger: 'watch', applied: false, opCount: 0, changedScreenIds: [], message };
          this.host.log('warn', 'blender', `Live link import failed: ${message}`);
          this.emitStatus(message);
        }
      }, debounce);
    };
    let watcher: FSWatcher | null = null;
    try {
      watcher = fsWatch(dir, { persistent: false }, (_event, name) => { if (!name || String(name) === EXCHANGE.fromBlender) check(); });
      watcher.on('error', () => undefined);
    } catch {
      watcher = null; // polling below still works (network drives, exotic filesystems)
    }
    const poll = setInterval(check, this.opts.watchPollMs ?? 1000);
    poll.unref?.();
    this.watching = { dir, watcher, poll, timer: null, mtimeMs: st?.mtimeMs ?? 0, size: st?.size ?? -1, removeMissing: input.removeMissing === true, startedAt: this.now().toISOString() };
    this.emitStatus();
    return this.status();
  }

  /** Stop the live-link watcher (no-op when it is not running) and return the status. */
  unwatch() {
    const w = this.watching;
    if (w) {
      w.watcher?.close();
      clearInterval(w.poll);
      if (w.timer) clearTimeout(w.timer);
      this.watching = null;
      this.emitStatus();
    }
    return this.status();
  }

  /** Release timers and file watchers (call on app quit). */
  dispose(): void {
    this.unwatch();
  }
}

/** Create the Blender service for a host (one per app; call `dispose()` on quit to stop the live-link watcher). */
export function createBlenderService(host: HostServices, opts: BlenderServiceOptions = {}): BlenderService {
  return new BlenderService(host, opts);
}

// ---------------------------------------------------------------------------------------------
// Tools
// ---------------------------------------------------------------------------------------------

const ScreenIds = z.array(z.string().min(1)).max(200).optional().describe('Screens to include (default: all).');
const BlenderPath = z.string().min(1).max(1024).optional().describe('Blender executable to use (default: the configured or newest supported install).');

/** Register the `blender.*` tools (family "blender") on a tool registry. */
export function registerBlenderTools(registry: ToolRegistry, service: BlenderService): void {
  const needBlender = async (ctx: ToolContext) => { await service.requireBlender(undefined, ctx.signal); };
  registry.registerAll([
    /** Tool blender.detect: find Blender installs and the add-on state (read-only; starts `blender --version`). */
    defineTool({
      name: 'blender.detect', family: 'blender', version: '1.0.0', readOnly: true, permissions: ['fs.read', 'exec'], timeoutMs: 90_000,
      description: 'Find Blender installs (configured path, PATH, registry / Program Files, /Applications, Linux paths) with versions and whether the fBox add-on is installed. Blender is optional; status "blender_not_found" comes with a remediation.',
      input: z.object({ path: BlenderPath, refresh: z.boolean().default(false) }),
      handler: (input, ctx) => service.detect(input, ctx.signal),
    }),
    /** Tool blender.status: exchange folder files, live-link state and last sync (read-only). */
    defineTool({
      name: 'blender.status', family: 'blender', version: '1.0.0', readOnly: true, permissions: ['project.read'],
      description: 'Exchange folder state: files present, live-link watching, last sync.',
      input: z.object({}),
      handler: () => service.status(),
    }),
    /** Tool blender.installAddon: copy the add-on into Blender's user add-ons and enable it (operator approval for agents). */
    defineTool({
      name: 'blender.installAddon', family: 'blender', version: '1.0.0', permissions: ['fs.write', 'exec'], timeoutMs: 240_000,
      description: 'Copy the fBox add-on into the chosen Blender\'s user add-on directory and enable it with a headless Blender run. Returns every file written.',
      input: z.object({ path: BlenderPath, enable: z.boolean().default(true) }),
      summarize: (i) => `Install the fBox add-on into ${i.path ?? 'the detected Blender'}'s user add-ons and ${i.enable ? 'enable it (saves Blender preferences)' : 'leave it disabled'}`,
      handler: (input, ctx) => service.installAddon(input, ctx.signal),
    }),
    /** Tool blender.exportScene: project → Scene IR + image assets in the exchange folder. */
    defineTool({
      name: 'blender.exportScene', family: 'blender', version: '1.0.0', permissions: ['project.read', 'project.write'], timeoutMs: 60_000,
      description: 'Write the project (or selected screens) as fBox Scene IR plus image assets into <project>/blender/exchange/ for the Blender add-on.',
      input: z.object({ screenIds: ScreenIds, assetByteBudget: z.number().int().positive().optional().describe('Asset byte budget handed to the add-on\'s Validate.') }),
      handler: async (input, ctx) => { await needBlender(ctx); return service.exportScene(input); },
    }),
    /** Tool blender.openInBlender: export, then launch the Blender GUI linked to the exchange folder (operator action). */
    defineTool({
      name: 'blender.openInBlender', family: 'blender', version: '1.0.0', permissions: ['project.read', 'project.write', 'fs.write', 'exec'], timeoutMs: 120_000,
      description: 'Export the project and launch the Blender GUI with the scene loaded and linked (operator action: starts a desktop application).',
      input: z.object({ screenIds: ScreenIds, blend: z.string().max(400).optional().describe('Project-relative .blend to open (default blender/scene.blend when it exists).'), liveLink: z.boolean().default(true), path: BlenderPath }),
      summarize: (i) => `Launch the Blender application${i.path ? ` (${i.path})` : ''} with this project's scene`,
      handler: (input, ctx) => service.openInBlender(input, ctx.signal),
    }),
    /** Tool blender.importScene: blender.ir.json → validated, asset paths checked, applied as ONE undo step. */
    defineTool({
      name: 'blender.importScene', family: 'blender', version: '1.0.0', permissions: ['project.read', 'project.write'], timeoutMs: 120_000,
      description: 'Import blender.ir.json from the exchange folder: validates it, copies rendered assets into assets/, and updates/creates editable widgets, motions and assets as ONE undo step. Returns a change summary and warnings.',
      input: z.object({
        removeMissing: z.boolean().default(false).describe('Also delete widgets of imported screens that Blender no longer has.'),
        dryRun: z.boolean().default(false).describe('Report what would change without touching the project.'),
        allowOtherProject: z.boolean().default(false),
      }),
      handler: async (input, ctx) => { await needBlender(ctx); return service.importScene(input, ctx); },
    }),
    /** Tool blender.copyBufferInfo: where Blender's newest Ctrl+C copy buffer is and when it was written (file stat only). */
    defineTool({
      name: 'blender.copyBufferInfo', family: 'blender', version: '1.0.0', readOnly: true, permissions: ['fs.read'], timeoutMs: 5_000,
      description: 'Where Blender\'s newest Object-mode Ctrl+C copy buffer is and when it was written (milliseconds since 1970), or null. Only checks the file; Blender is not started. The screen editor uses it to decide whether Ctrl+V should paste from Blender.',
      input: z.object({}),
      handler: () => { const f = service.copyBufferCandidates()[0]; return f ? { path: f.path.replace(/\\/g, '/'), modifiedMs: Math.round(f.mtimeMs) } : null; },
    }),
    /** Tool blender.readCopyBuffer: Blender's Ctrl+C copy buffer → fbox/mesh2d-set payload (read-only, headless Blender). */
    defineTool({
      name: 'blender.readCopyBuffer', family: 'blender', version: '1.0.0', readOnly: true, permissions: ['fs.read', 'exec'], timeoutMs: 120_000,
      description: 'Read the objects last copied with Ctrl+C in Blender (Object mode) as 2D meshes: the SELECTED objects only, with modifiers applied (booleans, mirror, arrays, geometry nodes), unselected helpers such as boolean cutters left out, flattened along their flattest axis, faces as filled triangles, layout fitted into the screen. Returns an fbox/mesh2d-set payload for screen.addMesh2d or the screen editor paste. Uses a Blender at least as new as the one that wrote the copy buffer (installed or running).',
      input: z.object({
        copybuffer: z.string().max(1024).optional().describe('Copy-buffer file (default: the newest copybuffer.blend in Blender\'s temp folders).'),
        path: BlenderPath,
        projection: z.enum(['auto', 'top', 'front', 'side']).default('auto'),
        width: z.number().int().min(8).max(4096).optional(), height: z.number().int().min(8).max(4096).optional(),
        allEdges: z.boolean().optional().describe('Keep inner seams between faces as edges (default: outlines only).'),
      }),
      handler: (input, ctx) => service.readCopyBuffer(input, ctx.signal),
    }),
    /** Tool blender.roundTrip: headless export → Blender → export → diff; the project is not changed. */
    defineTool({
      name: 'blender.roundTrip', family: 'blender', version: '1.0.0', permissions: ['project.read', 'project.write', 'exec'], timeoutMs: 180_000,
      description: 'Round-trip check (headless): export IR → Blender builds the scene → Blender exports it again → structural diff. Returns the diff and evidence file paths; the project is not changed.',
      input: z.object({ screenIds: ScreenIds, path: BlenderPath, tolerance: z.number().min(0).max(1).default(0) }),
      handler: (input, ctx) => service.roundTrip(input, ctx.signal),
    }),
    /** Tool blender.render: headless exact-size render of marked objects in the project's .blend. */
    defineTool({
      name: 'blender.render', family: 'blender', version: '1.0.0', permissions: ['project.read', 'project.write', 'exec'], timeoutMs: 600_000,
      description: 'Headless render of every object marked "render as asset" (and sprite sequences) in the project\'s .blend to exact-size PNGs in the exchange folder, with RGB565 previews.',
      input: z.object({
        blend: z.string().max(400).optional().describe('Project-relative .blend (default blender/scene.blend).'),
        engine: z.enum(['BLENDER_WORKBENCH', 'CYCLES', 'EEVEE']).default('BLENDER_WORKBENCH'), antialias: z.boolean().default(false),
        importAfter: z.boolean().default(false).describe('Import the result into the project right away.'), path: BlenderPath,
      }),
      handler: (input, ctx) => service.render(input, ctx, ctx.signal),
    }),
    /** Tool blender.watch: live reload — import whenever Blender rewrites blender.ir.json. */
    defineTool({
      name: 'blender.watch', family: 'blender', version: '1.0.0', permissions: ['project.read', 'project.write'],
      description: 'Live reload: watch the exchange folder and import whenever Blender exports; emits a service:status event (id "blender-link") with the changed screens.',
      input: z.object({ removeMissing: z.boolean().default(false) }),
      handler: async (input, ctx) => { await needBlender(ctx); return service.watch(input); },
    }),
    /** Tool blender.unwatch: stop the live reload watcher. */
    defineTool({
      name: 'blender.unwatch', family: 'blender', version: '1.0.0', permissions: ['project.read'],
      description: 'Stop the live reload watcher.',
      input: z.object({}),
      handler: () => service.unwatch(),
    }),
  ], 'blender');
}

export type { IrChange, IrDiff };

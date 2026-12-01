/**
 * discoverDependencies(): existing Ollama (binary, version, running?, models), Blender installs, Ghidra
 * + Java, zig, git, Python, C compilers, Docker and user-configured JieLi toolchain folders.
 * Existing installs are only observed (a `--version` call, a file read, a loopback HTTP GET) — never
 * modified. Classification lives in ../deps.
 */
import { promises as fsp } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { CATALOG_RECOMMENDED, OLLAMA_RELEASE, findModel, selectOllamaAssets } from '../catalog';
import {
  GENERIC_RULES, JIELI_TOOLCHAIN_FILES, classifyCCompilers, classifyGeneric, classifyGhidra, classifyJieli, classifyOllama,
  compareVersions, extractVersion, javaMajor,
  type DependencyInstance, type DependencyReport, type JieliDirObservation, type OllamaModelInfo, type OllamaObservation,
} from '../deps';
import type { GatewayFetch } from '../lan';
import { defaultSettings, type Settings } from '../settings';
import { safeJson } from '../system';
import { defaultOllamaModelsDir } from './detect';
import { findOnPath, isDirectory, isFile, listDirs, pathExists, readText, run, type Runner } from './exec';
import { createNetGateway } from './gateway';

export interface DiscoverOptions {
  settings?: Settings;
  /** Gateway fetch (loopback is always allowed). Defaults to a gateway with default settings. */
  fetch?: GatewayFetch;
  /** Directory FM1box extracts managed tools into (<dir>/ollama/<version>, <dir>/zig/<version>). */
  managedToolsDir?: string | null;
  /** Model whose `requiresOllama` decides whether an existing Ollama is new enough. Defaults to the catalog default. */
  selectedModel?: string | null;
  /** Additional Ollama base URLs to check (e.g. the managed instance on its own port). */
  extraOllamaUrls?: string[];
  /**
   * Look in the conventional install locations (Program Files, /opt, /usr/local/bin, ~ …) in addition
   * to PATH, settings and environment variables. Default true; tests turn it off to be machine-independent.
   */
  scanDefaultLocations?: boolean;
  onPhase?: (phase: string) => void;
  runner?: Runner;
  platform?: NodeJS.Platform;
  arch?: string;
  env?: NodeJS.ProcessEnv;
}

export interface DependencyDiscovery {
  discoveredAt: string;
  durationMs: number;
  reports: DependencyReport[];
}

interface Ctx {
  runner: Runner;
  platform: NodeJS.Platform;
  arch: string;
  env: NodeJS.ProcessEnv;
  settings: Settings;
  scanDefaults: boolean;
  /** macOS: /usr/bin developer-tool shims open an install dialog when the Command Line Tools are absent. */
  macShimsUsable: boolean;
}

const exe = (ctx: Ctx, name: string) => (ctx.platform === 'win32' ? `${name}.exe` : name);

async function uniquePaths(paths: (string | null | undefined)[]): Promise<string[]> {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const p of paths) {
    if (!p) continue;
    let real = p;
    try {
      real = await fsp.realpath(p);
    } catch {
      continue; // does not exist
    }
    const key = process.platform === 'win32' ? real.toLowerCase() : real;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(p);
  }
  return out;
}

function usable(ctx: Ctx, file: string): boolean {
  return !(ctx.platform === 'darwin' && !ctx.macShimsUsable && file.startsWith('/usr/bin/'));
}

/** Run `<file> <args>` and extract a version from stdout or stderr. */
async function versionOf(ctx: Ctx, file: string, args: string[], timeoutMs = 6000): Promise<{ version: string | null; raw: string; ran: boolean }> {
  if (!usable(ctx, file)) return { version: null, raw: '', ran: false };
  const r = await ctx.runner(file, args, { timeoutMs });
  const raw = `${r.stdout}\n${r.stderr}`;
  return { version: r.error === 'ENOENT' ? null : extractVersion(raw), raw, ran: r.error !== 'ENOENT' };
}

// ---------------------------------------------------------------------------------------------
// Ollama
// ---------------------------------------------------------------------------------------------

/** OLLAMA_HOST forms: "host", "host:port", ":port", "http://host:port". 0.0.0.0 means "all interfaces": talk to loopback. */
export function ollamaBaseUrlFromEnv(env: NodeJS.ProcessEnv): string {
  const raw = env.OLLAMA_HOST?.trim();
  const fallback = 'http://127.0.0.1:11434';
  if (!raw) return fallback;
  try {
    const u = new URL(/^[a-z]+:\/\//i.test(raw) ? raw : `http://${raw.startsWith(':') ? `127.0.0.1${raw}` : raw}`);
    if (u.hostname === '0.0.0.0' || u.hostname === '[::]' || u.hostname === '') u.hostname = '127.0.0.1';
    if (!u.port && u.protocol === 'http:') u.port = '11434';
    return `${u.protocol}//${u.host}`;
  } catch {
    return fallback;
  }
}

export async function queryOllamaApi(fetch: GatewayFetch, baseUrl: string, timeoutMs = 2500): Promise<OllamaObservation['api']> {
  try {
    const res = await fetch(`${baseUrl}/api/version`, { timeoutMs }, { purpose: 'service-health' });
    const body = res.ok ? ((await res.json()) as { version?: unknown }) : null;
    if (!res.ok) await res.body?.cancel().catch(() => undefined);
    if (!body || typeof body.version !== 'string') return { baseUrl, running: false, version: null, models: null, error: `GET /api/version answered HTTP ${res.status} without a version` };
    let models: OllamaModelInfo[] | null = null;
    try {
      const tags = await fetch(`${baseUrl}/api/tags`, { timeoutMs: timeoutMs * 2 }, { purpose: 'service-health' });
      const parsed = tags.ok ? ((await tags.json()) as { models?: unknown }) : null;
      if (parsed && Array.isArray(parsed.models)) {
        models = parsed.models.map((m) => {
          const r = (m ?? {}) as Record<string, unknown>;
          const d = (r.details ?? {}) as Record<string, unknown>;
          const s = (v: unknown) => (typeof v === 'string' && v ? v : null);
          return { name: s(r.name) ?? s(r.model) ?? '(unnamed)', sizeBytes: typeof r.size === 'number' ? r.size : null, parameterSize: s(d.parameter_size), quantization: s(d.quantization_level), family: s(d.family) };
        });
      }
    } catch {
      /* version answered; model list stays unknown */
    }
    return { baseUrl, running: true, version: body.version, models };
  } catch (err) {
    return { baseUrl, running: false, version: null, models: null, error: err instanceof Error ? err.message : String(err) };
  }
}

/** Layouts of the official standalone archives: Windows zip has ollama.exe at the root, Linux tarball has bin/ollama. */
export async function findManagedOllama(managedToolsDir: string | null | undefined, platform: NodeJS.Platform): Promise<{ path: string; version: string }[]> {
  if (!managedToolsDir) return [];
  const out: { path: string; version: string }[] = [];
  for (const dir of await listDirs(path.join(managedToolsDir, 'ollama'))) {
    for (const rel of platform === 'win32' ? ['ollama.exe', path.join('bin', 'ollama.exe')] : [path.join('bin', 'ollama'), 'ollama']) {
      const candidate = path.join(dir, rel);
      if (await isFile(candidate)) {
        out.push({ path: candidate, version: path.basename(dir) });
        break;
      }
    }
  }
  return out;
}

async function discoverOllama(ctx: Ctx, fetch: GatewayFetch, opts: DiscoverOptions): Promise<DependencyReport> {
  const home = os.homedir();
  const defaults = ctx.platform === 'win32'
    ? [ctx.env.LOCALAPPDATA ? path.join(ctx.env.LOCALAPPDATA, 'Programs', 'Ollama', 'ollama.exe') : null, ctx.env.ProgramFiles ? path.join(ctx.env.ProgramFiles, 'Ollama', 'ollama.exe') : null]
    : ctx.platform === 'darwin'
      ? ['/usr/local/bin/ollama', '/opt/homebrew/bin/ollama', '/Applications/Ollama.app/Contents/Resources/ollama']
      : ['/usr/local/bin/ollama', '/usr/bin/ollama', path.join(home, '.local', 'bin', 'ollama')];
  const onPath = await findOnPath('ollama', ctx.env, ctx.platform);
  const configured = ctx.settings.toolchains.ollamaPath;
  const candidates = await uniquePaths([configured, ...onPath, ...(ctx.scanDefaults ? defaults : [])]);
  const instances: DependencyInstance[] = [];
  await Promise.all(candidates.map(async (file) => {
    // `ollama --version` only prints versions (it does not start a server).
    const v = await versionOf(ctx, file, ['--version']);
    const client = /client version is\s+([\w.-]+)/i.exec(v.raw)?.[1] ?? null;
    instances.push({
      path: file, version: client ? extractVersion(client) : v.version,
      source: file === configured ? 'settings (toolchains.ollamaPath)' : onPath.includes(file) ? 'PATH' : 'default install location',
    });
  }));
  instances.sort((a, b) => candidates.indexOf(a.path!) - candidates.indexOf(b.path!));

  const managedAll = await findManagedOllama(opts.managedToolsDir, ctx.platform);
  const managedBest = managedAll.sort((a, b) => compareVersions(b.version, a.version))[0] ?? null;

  // The user's own instance (OLLAMA_HOST or the default port) and, separately, the one FM1box started.
  const userUrl = ollamaBaseUrlFromEnv(ctx.env);
  const api = await queryOllamaApi(fetch, userUrl);
  let managedApi: OllamaObservation['api'] | null = null;
  for (const url of opts.extraOllamaUrls ?? []) {
    if (url === userUrl) continue;
    const a = await queryOllamaApi(fetch, url);
    if (a.running) {
      managedApi = a;
      break;
    }
  }

  const modelTag = opts.selectedModel ?? CATALOG_RECOMMENDED.default4b;
  const model = findModel(modelTag);
  const gpuless = selectOllamaAssets(ctx.platform, ctx.arch);
  const modelsDir = ctx.settings.directories.models ? { path: ctx.settings.directories.models, source: 'settings (directories.models)' } : defaultOllamaModelsDir(ctx.env);
  return classifyOllama(
    {
      instances, api, managedApi, modelsDir: { path: (await pathExists(modelsDir.path)) ? modelsDir.path : null, source: modelsDir.source },
      managed: managedBest ? { path: managedBest.path, version: managedBest.version, source: 'FM1box managed tools directory' } : null,
    },
    { minVersion: model?.requiresOllama ?? null, forModel: model ? model.tag : modelTag, managedVersion: OLLAMA_RELEASE.version, managedAvailable: !!gpuless.main },
  );
}

/**
 * Models present in an Ollama model store, read from its manifest folder
 * (<store>/manifests/<registry>/<namespace>/<name>/<tag>) without a running server.
 * Returns null when the folder is not an Ollama store (unknown), [] when it is empty.
 */
export async function listOllamaStoreModels(modelsDir: string): Promise<string[] | null> {
  const root = path.join(modelsDir, 'manifests');
  if (!(await isDirectory(root))) return null;
  const out: string[] = [];
  for (const registry of await listDirs(root)) {
    for (const ns of await listDirs(registry)) {
      for (const name of await listDirs(ns)) {
        let tags: string[] = [];
        try {
          tags = (await fsp.readdir(name, { withFileTypes: true })).filter((e) => e.isFile()).map((e) => e.name);
        } catch {
          /* unreadable: skip */
        }
        const isLibrary = path.basename(registry) === 'registry.ollama.ai' && path.basename(ns) === 'library';
        const prefix = isLibrary ? '' : path.basename(registry) === 'registry.ollama.ai' ? `${path.basename(ns)}/` : `${path.basename(registry)}/${path.basename(ns)}/`;
        for (const tag of tags) out.push(`${prefix}${path.basename(name)}:${tag}`);
      }
    }
  }
  return out.sort();
}

// ---------------------------------------------------------------------------------------------
// Blender, Ghidra, Java
// ---------------------------------------------------------------------------------------------

async function discoverBlender(ctx: Ctx): Promise<DependencyReport> {
  const home = os.homedir();
  const candidates: (string | null)[] = [ctx.settings.toolchains.blenderPath];
  const sourceOf = new Map<string, string>();
  const add = (p: string, source: string) => {
    candidates.push(p);
    if (!sourceOf.has(p)) sourceOf.set(p, source);
  };
  if (ctx.settings.toolchains.blenderPath) sourceOf.set(ctx.settings.toolchains.blenderPath, 'settings (toolchains.blenderPath)');
  for (const p of await findOnPath('blender', ctx.env, ctx.platform)) add(p, 'PATH');
  if (!ctx.scanDefaults) {
    /* only PATH and the configured path */
  } else if (ctx.platform === 'win32') {
    for (const pf of [ctx.env.ProgramFiles, ctx.env['ProgramFiles(x86)']]) {
      if (!pf) continue;
      for (const dir of await listDirs(path.join(pf, 'Blender Foundation'), /^blender/i)) add(path.join(dir, 'blender.exe'), 'Program Files\\Blender Foundation');
      add(path.join(pf, 'Steam', 'steamapps', 'common', 'Blender', 'blender.exe'), 'Steam library');
    }
  } else if (ctx.platform === 'darwin') {
    add('/Applications/Blender.app/Contents/MacOS/Blender', '/Applications');
    add(path.join(home, 'Applications', 'Blender.app', 'Contents', 'MacOS', 'Blender'), '~/Applications');
  } else {
    for (const root of ['/opt', home, path.join(home, 'Applications')]) {
      for (const dir of await listDirs(root, /^blender/i)) add(path.join(dir, 'blender'), root);
    }
    add('/snap/bin/blender', 'snap');
    add('/var/lib/flatpak/exports/bin/org.blender.Blender', 'flatpak');
  }
  const files = await uniquePaths(candidates);
  const instances: DependencyInstance[] = await Promise.all(files.map(async (file) => {
    // `blender --version` starts Blender far enough to print its version (1–3 s); fall back to the folder name.
    const v = await versionOf(ctx, file, ['--version'], 12_000);
    const fromOutput = /Blender\s+(\d+\.\d+(?:\.\d+)?)/.exec(v.raw)?.[1] ?? null;
    const fromDir = /blender[ -_]?(\d+\.\d+(?:\.\d+)?)/i.exec(path.basename(path.dirname(file)))?.[1] ?? null;
    return {
      path: file, version: fromOutput ?? fromDir, source: sourceOf.get(file) ?? 'found',
      detail: fromOutput ? 'version from `blender --version`' : fromDir ? 'version from the install folder name (blender --version did not answer)' : 'version unknown',
    };
  }));
  return classifyGeneric(GENERIC_RULES.blender, instances);
}

async function discoverJava(ctx: Ctx): Promise<{ report: DependencyReport; major: number | null; version: string | null; path: string | null }> {
  const homes = [ctx.settings.toolchains.javaHome, ctx.env.JAVA_HOME].filter(Boolean) as string[];
  const candidates = await uniquePaths([...homes.map((h) => path.join(h, 'bin', exe(ctx, 'java'))), ...(await findOnPath('java', ctx.env, ctx.platform))]);
  const instances: DependencyInstance[] = [];
  let best: { major: number; version: string | null; path: string } | null = null;
  for (const file of candidates) {
    // On macOS /usr/bin/java is a stub that fails (and may prompt) when no JDK is installed.
    if (ctx.platform === 'darwin' && file === '/usr/bin/java') {
      const jh = await ctx.runner('/usr/libexec/java_home', [], { timeoutMs: 4000 });
      if (!jh.ok) continue;
    }
    const v = await versionOf(ctx, file, ['-version']);
    const major = javaMajor(v.raw);
    if (major === null) continue;
    const version = /version\s+"([^"]+)"/.exec(v.raw)?.[1] ?? String(major);
    instances.push({ path: file, version, source: homes.some((h) => file.startsWith(h)) ? 'JAVA_HOME / settings' : 'PATH' });
    if (!best || major > best.major) best = { major, version, path: file };
  }
  const report = classifyGeneric(GENERIC_RULES.java, instances);
  if (best) {
    report.version = best.version;
    report.path = best.path;
    report.detail = `Java ${best.version} (major ${best.major}).`;
  }
  return { report, major: best?.major ?? null, version: best?.version ?? null, path: best?.path ?? null };
}

/** A Ghidra folder has Ghidra/application.properties with application.version=. */
export async function inspectGhidraDir(dir: string): Promise<{ ok: boolean; version: string | null; problems: string[] }> {
  const props = await readText(path.join(dir, 'Ghidra', 'application.properties'));
  if (props === null) return { ok: false, version: null, problems: ['Ghidra/application.properties not found (not a Ghidra folder)'] };
  const version = /^application\.version\s*=\s*(.+)$/m.exec(props)?.[1]?.trim() ?? null;
  const launcher = (await isFile(path.join(dir, 'ghidraRun'))) || (await isFile(path.join(dir, 'ghidraRun.bat')));
  return { ok: launcher, version, problems: launcher ? [] : ['ghidraRun launcher is missing'] };
}

async function discoverGhidra(ctx: Ctx, java: { major: number | null; version: string | null; path: string | null }): Promise<DependencyReport> {
  const home = os.homedir();
  const explicit: [string | null | undefined, string][] = [[ctx.settings.toolchains.ghidraDir, 'settings (toolchains.ghidraDir)'], [ctx.env.GHIDRA_INSTALL_DIR, 'GHIDRA_INSTALL_DIR']];
  const roots = ctx.platform === 'win32'
    ? ['C:\\', ctx.env.ProgramFiles, 'C:\\tools', home, path.join(home, 'Tools')]
    : ctx.platform === 'darwin' ? ['/Applications', home, '/opt', '/usr/local'] : ['/opt', home, '/usr/share', '/usr/local', path.join(home, 'tools')];
  const dirs: [string, string][] = [];
  for (const [d, source] of explicit) if (d) dirs.push([d, source]);
  if (ctx.scanDefaults) for (const root of roots) if (root) for (const d of await listDirs(root, /^ghidra/i)) dirs.push([d, `found under ${root}`]);
  const instances: DependencyInstance[] = [];
  const seen = new Set<string>();
  for (const [dir, source] of dirs) {
    const key = dir.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const info = await inspectGhidraDir(dir);
    if (info.ok) instances.push({ path: dir, version: info.version, source });
  }
  return classifyGhidra(instances, java);
}

// ---------------------------------------------------------------------------------------------
// zig, git, Python, compilers, Docker, JieLi
// ---------------------------------------------------------------------------------------------

export async function findManagedZig(managedToolsDir: string | null | undefined, platform: NodeJS.Platform): Promise<{ path: string; version: string }[]> {
  if (!managedToolsDir) return [];
  const out: { path: string; version: string }[] = [];
  for (const dir of await listDirs(path.join(managedToolsDir, 'zig'))) {
    const candidate = path.join(dir, platform === 'win32' ? 'zig.exe' : 'zig');
    if (await isFile(candidate)) out.push({ path: candidate, version: path.basename(dir) });
  }
  return out;
}

async function discoverSimple(ctx: Ctx, rule: (typeof GENERIC_RULES)[keyof typeof GENERIC_RULES], names: string[], args: string[], extra: DependencyInstance[] = []): Promise<DependencyReport> {
  const instances: DependencyInstance[] = [...extra];
  const files = await uniquePaths((await Promise.all(names.map((n) => findOnPath(n, ctx.env, ctx.platform)))).flat());
  for (const file of files) {
    if (instances.some((i) => i.path === file)) continue;
    const v = await versionOf(ctx, file, args);
    if (!v.ran || (v.version === null && !/version/i.test(v.raw))) continue; // not runnable or not the tool
    instances.push({ path: file, version: v.version, source: 'PATH' });
  }
  return classifyGeneric(rule, instances);
}

async function discoverPython(ctx: Ctx): Promise<DependencyReport> {
  const files: string[] = [];
  for (const n of ['python3', 'python']) files.push(...(await findOnPath(n, ctx.env, ctx.platform)));
  if (ctx.platform === 'win32') {
    // The Python launcher knows every registered install: " -V:3.12 *        C:\...\python.exe"
    const py = (await findOnPath('py', ctx.env, ctx.platform))[0];
    if (py) {
      const r = await ctx.runner(py, ['-0p'], { timeoutMs: 6000 });
      for (const line of `${r.stdout}\n${r.stderr}`.split(/\r?\n/)) {
        const m = /([A-Za-z]:\\.+?python[\w.]*\.exe)\s*$/i.exec(line);
        if (m) files.push(m[1]!);
      }
    }
  }
  const instances: DependencyInstance[] = [];
  for (const file of await uniquePaths(files)) {
    const v = await versionOf(ctx, file, ['--version']);
    const version = /Python\s+(\d+\.\d+(?:\.\d+)?)/.exec(v.raw)?.[1] ?? null;
    if (version) instances.push({ path: file, version, source: 'PATH / Python launcher' });
  }
  return classifyGeneric(GENERIC_RULES.python, instances);
}

async function discoverCCompilers(ctx: Ctx, zigFound: boolean): Promise<DependencyReport> {
  const instances: DependencyInstance[] = [];
  if (ctx.platform === 'win32' && ctx.scanDefaults) {
    const pf86 = ctx.env['ProgramFiles(x86)'];
    const vswhere = pf86 ? path.join(pf86, 'Microsoft Visual Studio', 'Installer', 'vswhere.exe') : null;
    if (vswhere && (await isFile(vswhere))) {
      const r = await ctx.runner(vswhere, ['-products', '*', '-requires', 'Microsoft.VisualStudio.Component.VC.Tools.x86.x64', '-format', 'json', '-utf8'], { timeoutMs: 10_000 });
      const list = r.ok ? safeJson(r.stdout) : null;
      if (Array.isArray(list)) {
        for (const item of list as Record<string, unknown>[]) {
          const name = typeof item.displayName === 'string' ? item.displayName : 'Visual Studio';
          instances.push({ path: typeof item.installationPath === 'string' ? item.installationPath : null, version: typeof item.installationVersion === 'string' ? item.installationVersion : null, source: `MSVC (${name})` });
        }
      }
    }
  }
  for (const name of ['gcc', 'clang', 'cc']) {
    for (const file of await findOnPath(name, ctx.env, ctx.platform)) {
      const v = await versionOf(ctx, file, ['--version']);
      if (!v.ran || !v.version) continue;
      const kind = /clang/i.test(v.raw) ? 'clang' : /gcc|free software foundation/i.test(v.raw) ? 'gcc' : name;
      if (instances.some((i) => i.path === file)) continue;
      instances.push({ path: file, version: v.version, source: kind });
      break;
    }
  }
  return classifyCCompilers(instances, zigFound);
}

async function discoverDocker(ctx: Ctx): Promise<DependencyReport> {
  const report = await discoverSimple(ctx, GENERIC_RULES.docker, ['docker'], ['--version']);
  if (report.state === 'found' && report.path) {
    const info = await ctx.runner(report.path, ['info', '--format', '{{.ServerVersion}}'], { timeoutMs: 6000 });
    const daemon = info.ok && /\d+\.\d+/.test(info.stdout) ? info.stdout.trim() : null;
    report.extra = { daemonRunning: info.timedOut ? null : !!daemon, daemonVersion: daemon };
    report.detail += daemon ? ` Daemon running (server ${daemon}).` : info.timedOut ? ' Daemon state unknown (docker info timed out).' : ' The Docker daemon is not running.';
  }
  return report;
}

/** Which of the required pi32 toolchain files are missing from a folder. */
export async function inspectJieliDir(dir: string): Promise<{ exists: boolean; missingFiles: string[] }> {
  if (!(await isDirectory(dir))) return { exists: false, missingFiles: [...JIELI_TOOLCHAIN_FILES] };
  const missing: string[] = [];
  for (const rel of JIELI_TOOLCHAIN_FILES) if (!(await isFile(path.join(dir, ...rel.split('/'))))) missing.push(rel);
  return { exists: true, missingFiles: missing };
}

async function discoverJieli(ctx: Ctx): Promise<DependencyReport> {
  const dirs: [string, string][] = ctx.settings.toolchains.jieliDirs.map((d) => [d, 'settings (toolchains.jieliDirs)']);
  if (ctx.env.FM1_PI32_TOOLCHAIN) dirs.push([ctx.env.FM1_PI32_TOOLCHAIN, 'FM1_PI32_TOOLCHAIN environment variable']);
  // The location the official SDK README names; only reported when it actually exists.
  if (ctx.scanDefaults && ctx.platform === 'win32' && (await isDirectory('C:\\JL\\pi32'))) dirs.push(['C:\\JL\\pi32', 'default install location named by the official SDK']);
  const obs: JieliDirObservation[] = [];
  const seen = new Set<string>();
  for (const [dir, source] of dirs) {
    if (seen.has(dir.toLowerCase())) continue;
    seen.add(dir.toLowerCase());
    obs.push({ path: dir, source, ...(await inspectJieliDir(dir)) });
  }
  return classifyJieli(obs, ctx.platform, ctx.arch);
}

// ---------------------------------------------------------------------------------------------
// Entry points
// ---------------------------------------------------------------------------------------------

async function makeCtx(opts: DiscoverOptions): Promise<{ ctx: Ctx; fetch: GatewayFetch }> {
  const settings = opts.settings ?? defaultSettings();
  const platform = opts.platform ?? process.platform;
  const runner = opts.runner ?? run;
  const ctx: Ctx = { runner, platform, arch: opts.arch ?? process.arch, env: opts.env ?? process.env, settings, scanDefaults: opts.scanDefaultLocations !== false, macShimsUsable: true };
  if (platform === 'darwin') ctx.macShimsUsable = (await runner('xcode-select', ['-p'], { timeoutMs: 4000 })).ok;
  const fetch = opts.fetch ?? createNetGateway({ getSettings: () => settings, log: () => undefined }).fetch;
  return { ctx, fetch };
}

/** Only the Ollama part of discovery (used by the service supervisor to pick a binary). */
export async function discoverOllamaReport(opts: DiscoverOptions = {}): Promise<DependencyReport> {
  const { ctx, fetch } = await makeCtx(opts);
  return discoverOllama(ctx, fetch, opts);
}

export async function discoverDependencies(opts: DiscoverOptions = {}): Promise<DependencyDiscovery> {
  const t0 = Date.now();
  const { ctx, fetch } = await makeCtx(opts);
  const platform = ctx.platform;

  opts.onPhase?.('dependencies');
  const managedZig = (await findManagedZig(opts.managedToolsDir, platform)).map((z) => ({ path: z.path, version: z.version, source: 'FM1box managed tools directory' }));
  const javaP = discoverJava(ctx);
  const [ollama, blender, java, zig, git, python, docker, jieli] = await Promise.all([
    discoverOllama(ctx, fetch, opts),
    discoverBlender(ctx),
    javaP.then((j) => j.report),
    discoverSimple(ctx, GENERIC_RULES.zig, ['zig'], ['version'], managedZig),
    discoverSimple(ctx, GENERIC_RULES.git, ['git'], ['--version']),
    discoverPython(ctx),
    discoverDocker(ctx),
    discoverJieli(ctx),
  ]);
  const ghidra = await discoverGhidra(ctx, await javaP);
  const cc = await discoverCCompilers(ctx, zig.state === 'found');
  return { discoveredAt: new Date().toISOString(), durationMs: Date.now() - t0, reports: [ollama, blender, ghidra, java, zig, git, python, cc, docker, jieli] };
}

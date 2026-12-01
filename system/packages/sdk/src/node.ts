/**
 * @fm1box/sdk/node — main-process service: toolchain manager, build engine, package / flash inspection,
 * project sources and git, exposed as tools (`registerSdkTools`).
 *
 * Tool results are compact (small models read them): summaries with counts, paged detail on request.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { describeFwsc, parseFwsc } from '@fm1box/hub';
import { getHardwareProfile } from '@fm1box/project-model';
import { defineTool, fail, type HostServices, type ToolContext, type ToolRegistry } from '@fm1box/tools';
import { formatDiagnostic, summarizeDiagnostics, type Diagnostic } from './diagnostics';
import { parseElf32 } from './elf';
import { buildFlashMap, diffImages, flashSourceFromBytes, type FlashMap } from './flashlayout';
import { parseLinkMap, sizeBreakdown, type SizeBreakdown } from './linkmap';
import { TOOLCHAINS, getToolchainDef } from './toolchains';
import { firmwareKind } from './project';
import type { BuildManifest, StepRecord } from './node/engine';
import { runProcess, sha256Hex } from './node/exec';
import { buildMeasurement, type BuildMeasurement } from './measure';
import { DEV_CANVAS_NATIVE_DIR, DEV_NATIVE_DIR, buildProject, locatePlatform, scaffoldProject } from './node/project-build';
import { ToolchainManager } from './node/toolchain';

export { ToolchainManager, downloadResumable, extractZip, extractTarXz } from './node/toolchain';
export { BuildEngine } from './node/engine';
export type { BuildManifest, StepRecord, ImageResult, FileRef } from './node/engine';
export { buildProject, locatePlatform, scaffoldProject, bspDigest, FELUCCA_BSP_DIGEST, DEV_NATIVE_DIR, DEV_CANVAS_NATIVE_DIR } from './node/project-build';
export { emuCheck, measureAudio, lcdToBmp } from './node/emucheck';
export { runProcess, sha256File, sha256Hex } from './node/exec';

/** Options of registerSdkTools(): extra toolchain roots, native source directories, the git executable and the environment. */
export interface SdkOptions {
  /** Extra directories searched for managed toolchains (the app cache comes first). */
  toolchainRoots?: string[];
  /** Directory with the platform adapter sources (default: <resources>/sdk/native, else packages/sdk/native). */
  nativeDir?: string;
  /** Directory with the canvas band renderer fm1box_gfx.c (default: <resources>/canvas/native, else packages/canvas/native). */
  canvasNativeDir?: string;
  /** Executable used for git.* (default "git" on PATH). */
  gitPath?: string;
  env?: NodeJS.ProcessEnv;
}

/** What registerSdkTools() returns to the main process: the toolchain manager and the last build of the open project. */
export interface SdkService {
  toolchains: ToolchainManager;
  /** Last build of the open project (memory, falling back to build/build-manifest.json). */
  lastBuild(): BuildManifest | null;
}

interface BuildState { running: boolean; startedAt: string | null; step: string | null; done: number; total: number; manifest: BuildManifest | null; controller: AbortController | null }

const here = dirname(fileURLToPath(import.meta.url));
const TEXT_EXT = /\.(c|h|S|s|inc|ld|txt|md|json|toml|ya?ml|ini|cfg)$/i;
const MAX_SOURCE = 512 * 1024;

const hex = (n: number): string => '0x' + n.toString(16).toUpperCase();
const page = <T>(list: readonly T[], offset: number, limit: number): { items: T[]; total: number; offset: number; nextOffset: number | null } => {
  const items = list.slice(offset, offset + limit);
  return { items, total: list.length, offset, nextOffset: offset + limit < list.length ? offset + limit : null };
};
const Paging = { offset: z.number().int().min(0).default(0), limit: z.number().int().min(1).max(200).default(40) };

function compactDiag(d: Diagnostic): Record<string, unknown> {
  return { severity: d.severity, file: d.file, line: d.line, col: d.col, message: d.message, code: d.code, hint: d.hint, ...(d.snippet ? { snippet: d.snippet } : {}) };
}

function buildSummary(m: BuildManifest): Record<string, unknown> {
  const sum = summarizeDiagnostics(m.diagnostics);
  const app = m.images.find((i) => i.name === 'app');
  return {
    ok: m.ok, cancelled: m.cancelled, startedAt: m.startedAt, durationMs: m.durationMs, target: m.meta.platform, toolchain: m.toolchain ? `${m.toolchain.id} (verified, ${m.toolchain.filesVerified} files)` : null,
    executed: m.executed, failedStep: m.failedStep ? `${m.failedStep.kind}: ${m.failedStep.label}` : null,
    errors: sum.errors, warnings: sum.warnings,
    firstErrors: m.diagnostics.filter((d) => d.severity === 'error').slice(0, 5).map(compactDiag),
    package: m.package ? { path: m.package.path, bytes: m.package.bytes, sha256: m.package.sha256, identity: m.package.identity, appBytes: m.package.appBytes, appSlotBytes: m.package.appSlot, appFreeBytes: m.package.appSlot - m.package.appBytes } : null,
    ram: app?.elf ? { staticBytes: app.elf.sections.filter((s) => s.addr >= 0x01c00000 && s.addr < 0x01c80000).reduce((n, s) => n + s.size, 0) } : null,
    next: m.ok ? 'build.map for the size breakdown, package.inspect / flash.layout for the package, twin.open to run it.' : sum.errors ? 'Fix the listed errors (source.read / source.write), then build.run again. build.diagnostics has all of them.' : 'See build.diagnostics.',
  };
}

/** Register the SDK tools: toolchain.status|provision|setPath, build.run|status|diagnostics|clean|manifest|artifacts|map, package.inspect|diff, flash.layout, source.tree|read|search|write (path-scoped to the project) and git.status|commit|log|diff. build.run hands measured sizes to budget.recordBuild when the budget service is registered. */
export function registerSdkTools(registry: ToolRegistry, host: HostServices, opts: SdkOptions = {}): SdkService {
  const env = opts.env ?? process.env;
  const devRoot = resolve(here, '../../../.cache/toolchains');
  const roots = [host.cacheDir('toolchains'), ...(opts.toolchainRoots ?? []), ...(env.FM1BOX_TOOLCHAINS_DIR ? [env.FM1BOX_TOOLCHAINS_DIR] : []), ...(existsSync(devRoot) ? [devRoot] : [])];
  const toolchains = new ToolchainManager({
    managedRoots: roots, settingsFile: join(host.userDataDir, 'sdk', 'toolchains.json'),
    fetch: (url, init) => host.fetch(url, init, { purpose: 'download' }), env,
    log: (level, message) => host.log(level, 'sdk.toolchain', message),
  });
  const bundledNative = join(host.resourcesDir, 'sdk', 'native');
  const nativeDir = opts.nativeDir ?? (existsSync(join(bundledNative, 'fm1box_hal_fm1.c')) ? bundledNative : DEV_NATIVE_DIR);
  const bundledCanvas = join(host.resourcesDir, 'canvas', 'native');
  const canvasNativeDir = opts.canvasNativeDir ?? (existsSync(join(bundledCanvas, 'fm1box_gfx.c')) ? bundledCanvas : DEV_CANVAS_NATIVE_DIR);
  const states = new Map<string, BuildState>();
  const stateFor = (dir: string): BuildState => {
    let s = states.get(dir);
    if (!s) { s = { running: false, startedAt: null, step: null, done: 0, total: 0, manifest: null, controller: null }; states.set(dir, s); }
    return s;
  };
  const loadManifest = (dir: string): BuildManifest | null => {
    const s = stateFor(dir);
    if (s.manifest) return s.manifest;
    try { s.manifest = JSON.parse(readFileSync(join(dir, 'build', 'build-manifest.json'), 'utf8')) as BuildManifest; } catch { s.manifest = null; }
    return s.manifest;
  };
  const requireManifest = (): { dir: string; m: BuildManifest } => {
    const dir = host.requireProjectDir();
    const m = loadManifest(dir);
    if (!m) fail('no_build', 'This project has not been built yet.', { hint: 'Call build.run first.' });
    return { dir, m };
  };
  /** A path inside the project, or (for inspection only) the last build's package when omitted. */
  const packageBytes = (path: string | undefined): { bytes: Uint8Array; label: string } => {
    if (path) {
      const abs = host.resolveInProject(path);
      if (!existsSync(abs)) fail('not_found', `"${path}" does not exist in the project.`, { hint: 'Paths are relative to the project directory, e.g. build/firmware.fwsc or backups/device.bin.' });
      return { bytes: new Uint8Array(readFileSync(abs)), label: path };
    }
    const { dir, m } = requireManifest();
    if (!m.package) fail('no_package', 'The last build produced no package.', { hint: 'Fix the build errors (build.diagnostics) and run build.run again.' });
    return { bytes: new Uint8Array(readFileSync(join(dir, m.package.path))), label: m.package.path };
  };
  const breakdown = (): { b: SizeBreakdown; m: BuildManifest } => {
    const { dir, m } = requireManifest();
    const app = m.images.find((i) => i.name === 'app');
    if (!app?.map || !app.elf) fail('no_map', 'The last build has no linker map (it failed before linking).', { hint: 'Fix the build errors and run build.run again.' });
    const map = parseLinkMap(readFileSync(join(dir, app.map.path), 'utf8'));
    const elf = parseElf32(new Uint8Array(readFileSync(join(dir, app.elf.path))));
    return { b: sizeBreakdown(map, { elf }), m };
  };

  // ---- budget: measured sizes after every successful build -------------------------------------
  type Design = { fingerprint: string; revision: number } | null;
  const designAtStart = async (ctx: ToolContext): Promise<Design> => {
    if (!registry.has('budget.designFingerprint')) return null;
    const r = await registry.invoke<{ fingerprint: string; revision: number }>('budget.designFingerprint', {}, { source: ctx.source, taskId: ctx.taskId, signal: ctx.signal });
    return r.ok ? r.data : null;
  };
  /** Measure the build (linker map + ELF + package) and hand it to budget.recordBuild when the budget service exists. */
  const recordBudget = async (dir: string, m: BuildManifest, design: Design, ctx: ToolContext): Promise<Record<string, unknown>> => {
    const app = m.images.find((i) => i.name === 'app');
    if (!m.package || !app?.map || !app.elf) return { recorded: false, reason: 'the build has no package or linker map' };
    let measurement: BuildMeasurement;
    try {
      const map = parseLinkMap(readFileSync(join(dir, app.map.path), 'utf8'));
      const elf = parseElf32(new Uint8Array(readFileSync(join(dir, app.elf.path))));
      measurement = buildMeasurement({
        target: `${getHardwareProfile(host.getStore()?.project.hardwareProfileId ?? 'fm1').id}/${m.meta.platform}`, appImageBytes: m.package.appBytes, packageSha256: m.package.sha256,
        breakdown: sizeBreakdown(map, { elf }), at: new Date().toISOString(),
        ...(design ? { designFingerprint: design.fingerprint, projectRevision: design.revision } : {}),
      });
    } catch (e) {
      return { recorded: false, reason: `the linker map could not be read: ${e instanceof Error ? e.message : String(e)}` };
    }
    const brief = { appImageBytes: measurement.appImageBytes, staticRamBytes: measurement.staticRamBytes, stackBytes: measurement.stackBytes };
    if (!registry.has('budget.recordBuild')) return { recorded: false, reason: 'the budget service is not running', ...brief };
    const r = await registry.invoke('budget.recordBuild', measurement, { source: ctx.source, taskId: ctx.taskId, signal: ctx.signal });
    return r.ok ? { recorded: true, ...brief } : { recorded: false, reason: `${r.error.code}: ${r.error.message}`, ...brief };
  };

  // ---- toolchains --------------------------------------------------------------------------
  registry.register(defineTool({
    name: 'toolchain.status', family: 'toolchain', version: '1', readOnly: true, permissions: ['fs.read'], timeoutMs: 120_000,
    description: 'Report every toolchain (target compiler, host compiler, packaging files): found | missing | hash-mismatch | unsupported-host, where it is, and what to do next.',
    input: z.object({ id: z.string().optional().describe('One toolchain id; omit for all.'), full: z.boolean().default(false).describe('Re-hash every installed file (slow).') }),
    handler: async (i) => {
      const list = i.id ? [await toolchains.status(i.id, { full: i.full })] : await toolchains.statusAll();
      return {
        host: toolchains.host,
        toolchains: list.map((s) => ({
          id: s.id, name: s.name, role: s.role, state: s.state, root: s.root, origin: s.origin, files: s.state === 'found' ? `${s.matched}/${s.checked} hashes match` : undefined,
          mismatches: s.mismatchCount ? s.mismatches.slice(0, 3) : undefined, redistributable: s.redistributable, licence: s.licence, remediation: s.remediation,
        })),
        canBuildFirmware: list.some((s) => s.role === 'target-compiler' && s.state === 'found') || undefined,
      };
    },
  }));
  registry.register(defineTool({
    name: 'toolchain.provision', family: 'toolchain', version: '1', permissions: ['network', 'fs.write'], timeoutMs: 45 * 60_000,
    description: 'Download (resumable), verify by SHA-256 and unpack a toolchain into the FM1box toolchain cache. For id "ac79-pack-1.2.1" pass `from`: a Felucca-family .fwsc in the project to harvest the three packaging files from (no download).',
    input: z.object({ id: z.string(), force: z.boolean().default(false), from: z.string().optional().describe('Project-relative .fwsc path (ac79-pack-1.2.1 only).') }),
    summarize: (i) => {
      const def = getToolchainDef(i.id);
      return def ? `${def.consent}${def.redistributable ? '' : ' (Not redistributable: stays on this machine.)'}` : `Provision toolchain ${i.id}`;
    },
    handler: async (i, ctx) => {
      if (i.id === 'ac79-pack-1.2.1' && i.from) {
        const r = await toolchains.harvestPackResources(host.resolveInProject(i.from));
        return { id: r.id, state: r.status.state, root: r.root, steps: r.steps };
      }
      if (host.isOffline()) fail('offline', 'Strict offline mode is on; nothing can be downloaded.', { hint: 'Turn strict offline off in Settings, or install the toolchain yourself and call toolchain.setPath.' });
      const r = await toolchains.provision(i.id, { force: i.force, signal: ctx.signal, onProgress: (f, m) => ctx.progress(f, m) });
      return { id: r.id, state: r.status.state, root: r.root, filesVerified: `${r.status.matched}/${r.status.checked}`, steps: r.steps, download: r.download };
    },
  }));
  registry.register(defineTool({
    name: 'toolchain.setPath', family: 'toolchain', version: '1', permissions: ['fs.read', 'fs.write'], timeoutMs: 120_000,
    description: 'Point FM1box at a toolchain you installed yourself (for JieLi: the pi32 folder with bin/clang.exe), or clear the setting with path=null. The installation is hash-verified before it is used.',
    input: z.object({ id: z.string(), path: z.string().nullable() }),
    summarize: (i) => (i.path ? `Use the toolchain at ${i.path} for ${i.id}` : `Forget the configured path of ${i.id}`),
    handler: async (i) => {
      const s = await toolchains.setPath(i.id, i.path);
      return { id: s.id, state: s.state, root: s.root, origin: s.origin, files: `${s.matched}/${s.checked}`, mismatches: s.mismatches.slice(0, 5), remediation: s.remediation };
    },
  }));

  // ---- build ---------------------------------------------------------------------------------
  registry.register(defineTool({
    name: 'build.run', family: 'build', version: '1', permissions: ['project.read', 'project.write', 'exec'], timeoutMs: 20 * 60_000,
    description: 'Build the open project: generate sources, compile (incremental, content-addressed cache), link, cut the app image, package a .fwsc. Returns a summary with the first errors as structured diagnostics (file, line, col, message, hint).',
    input: z.object({ noCache: z.boolean().default(false).describe('Recompile and relink everything.') }),
    summarize: () => 'Compile and package the open project with the verified pi32v2 toolchain',
    handler: async (i, ctx: ToolContext) => {
      const dir = host.requireProjectDir();
      const project = host.requireProject();
      const st = stateFor(dir);
      if (st.running) fail('build_running', 'A build of this project is already running.', { hint: 'Wait for it (build.status) or cancel the running call.', retryable: true });
      const controller = new AbortController();
      const onAbort = (): void => controller.abort();
      ctx.signal.addEventListener('abort', onAbort, { once: true });
      Object.assign(st, { running: true, startedAt: new Date().toISOString(), step: 'preparing', done: 0, total: 0, controller });
      try {
        // The design this build is made from, taken when the build STARTS (an edit during the build makes it stale).
        const design = await designAtStart(ctx);
        const platform = locatePlatform({ resourcesDir: host.resourcesDir, env });
        const r = await buildProject(project, {
          projectDir: dir, toolchains, cacheDir: host.cacheDir('sdk-build'), platform, nativeDir, canvasNativeDir, profile: getHardwareProfile(project.hardwareProfileId),
          signal: controller.signal, noCache: i.noCache,
          onStep: (s: StepRecord, phase, done, total) => {
            st.step = s.label; st.done = done; st.total = total;
            if (phase === 'start') ctx.progress(total ? done / total : 0, s.label);
            else ctx.log(`${s.ok ? (s.cached ? 'cached' : 'ok') : 'FAILED'} ${s.label} (${s.durationMs} ms)`, s.ok ? undefined : s.diagnostics.slice(0, 5).map(formatDiagnostic));
          },
        });
        st.manifest = r.manifest;
        ctx.progress(1, r.manifest.ok ? 'Build finished' : 'Build failed');
        const budget = r.manifest.ok ? await recordBudget(dir, r.manifest, design, ctx) : undefined;
        const p = r.parts;
        return {
          ...buildSummary(r.manifest), scaffolded: r.scaffolded.length ? r.scaffolded : undefined, sources: r.userSources.length,
          firmware: p.kind === 'designed'
            ? { kind: p.kind, screens: p.screens.map((s) => s.name), flow: p.flow ? `${p.flow.states} states, ${p.flow.edges} transitions` : null, instrument: p.instrument ? `${p.instrument.graphId} (${p.instrument.voices} voices)` : null, warnings: p.warnings.slice(0, 5) }
            : { kind: p.kind, application: 'src/' },
          budget,
        };
      } finally {
        ctx.signal.removeEventListener('abort', onAbort);
        Object.assign(st, { running: false, controller: null, step: null });
      }
    },
  }));
  registry.register(defineTool({
    name: 'build.status', family: 'build', version: '1', readOnly: true, permissions: ['project.read'],
    description: 'Is a build running, and how did the last one end (summary, first errors, package size and hash)?',
    input: z.object({}),
    handler: () => {
      const dir = host.requireProjectDir();
      const st = stateFor(dir);
      const m = loadManifest(dir);
      return { running: st.running, progress: st.running ? { step: st.step, done: st.done, total: st.total, startedAt: st.startedAt } : undefined, last: m ? buildSummary(m) : null };
    },
  }));
  registry.register(defineTool({
    name: 'build.diagnostics', family: 'build', version: '1', readOnly: true, permissions: ['project.read'],
    description: 'Errors and warnings of the last build as structured records (file, line, col, severity, message, hint), paged.',
    input: z.object({ severity: z.enum(['error', 'warning', 'note', 'all']).default('all'), file: z.string().optional().describe('Only diagnostics of this file (suffix match).'), ...Paging }),
    handler: (i) => {
      const { m } = requireManifest();
      let list = m.diagnostics;
      if (i.severity !== 'all') list = list.filter((d) => d.severity === i.severity);
      if (i.file) list = list.filter((d) => d.file?.endsWith(i.file!.replace(/\\/g, '/')));
      const order = { error: 0, warning: 1, note: 2 } as const;
      const sorted = [...list].sort((a, b) => order[a.severity] - order[b.severity]);
      const p = page(sorted, i.offset, i.limit);
      return { ok: m.ok, ...summarizeDiagnostics(m.diagnostics), first: undefined, total: p.total, offset: p.offset, nextOffset: p.nextOffset, diagnostics: p.items.map(compactDiag) };
    },
  }));
  registry.register(defineTool({
    name: 'build.clean', family: 'build', version: '1', permissions: ['project.write'],
    description: 'Delete the project\'s build/ directory (objects, ELF, map, package, generated sources). Sources in src/ are never touched; the shared object cache is kept unless cache=true.',
    input: z.object({ cache: z.boolean().default(false).describe('Also clear the shared content-addressed build cache.') }),
    summarize: (i) => `Delete build outputs of the open project${i.cache ? ' and the shared build cache' : ''}`,
    handler: (i) => {
      const dir = host.requireProjectDir();
      const st = stateFor(dir);
      if (st.running) fail('build_running', 'A build is running; cancel it first.');
      const target = host.resolveInProject('build');
      const existed = existsSync(target);
      rmSync(target, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
      st.manifest = null;
      if (i.cache) rmSync(host.cacheDir('sdk-build'), { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
      return { removed: existed ? 'build/' : null, cacheCleared: i.cache };
    },
  }));
  registry.register(defineTool({
    name: 'build.manifest', family: 'build', version: '1', readOnly: true, permissions: ['project.read'],
    description: 'The reproducibility record of the last build: toolchain identity, target platform and licence, sources, every step. section="commands" pages through the exact command lines.',
    input: z.object({ section: z.enum(['summary', 'commands', 'licence']).default('summary'), ...Paging }),
    handler: (i) => {
      const { m } = requireManifest();
      if (i.section === 'licence') return { licence: m.meta.licence, note: m.meta.licenceNote, sources: m.meta.source };
      if (i.section === 'commands') {
        const p = page(m.steps.filter((s) => s.command), i.offset, i.limit);
        return { total: p.total, offset: p.offset, nextOffset: p.nextOffset, commands: p.items.map((s) => ({ seq: s.seq, kind: s.kind, cached: s.cached, ok: s.ok, ms: s.durationMs, cwd: s.command!.cwd, argv: [s.command!.tool, ...s.command!.args] })) };
      }
      return {
        ok: m.ok, plan: m.plan.title, startedAt: m.startedAt, durationMs: m.durationMs, host: m.host, toolchain: m.toolchain, platform: m.meta.platform, licence: m.meta.licence,
        sources: m.meta.source, steps: { total: m.steps.length, ...m.executed, failed: m.steps.filter((s) => !s.ok).length },
        images: m.images.map((im) => ({ name: im.name, objects: im.objects.length, elf: im.elf ? { path: im.elf.path, sha256: im.elf.sha256, entry: hex(im.elf.entry) } : null, map: im.map?.path ?? null, image: im.image ? { path: im.image.path, bytes: im.image.bytes, sha256: im.image.sha256 } : null })),
        package: m.package ? { path: m.package.path, bytes: m.package.bytes, sha256: m.package.sha256, identity: m.package.identity, verified: m.package.verified } : null,
        file: 'build/build-manifest.json',
      };
    },
  }));
  registry.register(defineTool({
    name: 'build.artifacts', family: 'build', version: '1', readOnly: true, permissions: ['project.read'],
    description: 'Tree of the last build\'s outputs with sizes and sha256: objects (and the source each comes from), ELF, linker map, app image, update loader, final package.',
    input: z.object({ objects: z.boolean().default(true).describe('Include the per-object list.') }),
    handler: (i) => {
      const { m } = requireManifest();
      const short = (f: { path: string; bytes: number; sha256: string }): Record<string, unknown> => ({ path: f.path, bytes: f.bytes, sha256: f.sha256.slice(0, 16) });
      return {
        ok: m.ok, builtAt: m.startedAt,
        images: m.images.map((im) => ({
          name: im.name,
          objects: i.objects ? im.objects.map((o) => ({ ...short(o), from: o.src.split('/').slice(-2).join('/'), role: o.role, dependsOn: `${o.deps} files`, cached: o.cached })) : im.objects.length,
          elf: im.elf ? { ...short(im.elf), entry: hex(im.elf.entry), sections: im.elf.sections.map((s) => `${s.name} ${s.size} @${hex(s.addr)}`) } : null,
          map: im.map ? short(im.map) : null, image: im.image ? { ...short(im.image), limit: im.image.maxBytes, parts: im.image.parts.map((p) => `${p.section} ${p.size} @+${p.offset}`) } : null,
          loaderPackage: im.ota ? short(im.ota) : null,
        })),
        package: m.package ? { path: m.package.path, bytes: m.package.bytes, sha256: m.package.sha256, identity: m.package.identity, dependsOn: ['app image', 'update loader', 'uboot.boot', 'cfg_tool.bin', 'eq_cfg_hw.bin'] } : null,
      };
    },
  }));
  registry.register(defineTool({
    name: 'build.map', family: 'build', version: '1', readOnly: true, permissions: ['project.read'],
    description: 'Size breakdown of the last build from the linker map + ELF: by category (app code, platform, fonts, graphics, DSP tables, data, bss), object, section or symbol. Flash and RAM are separate; sorted largest first, paged.',
    input: z.object({ by: z.enum(['category', 'object', 'section', 'symbol', 'memory']).default('category'), filter: z.string().optional().describe('Substring of the name (object / symbol).'), region: z.enum(['flash', 'ram', 'all']).default('all'), ...Paging }),
    handler: (i) => {
      const { b, m } = breakdown();
      const head = { totals: b.totals, appSlotBytes: m.package?.appSlot ?? null, measured: true };
      const f = i.filter?.toLowerCase();
      if (i.by === 'memory') return { ...head, memory: b.memory.map((r) => ({ region: r.name, origin: hex(r.origin), length: r.length, used: r.used, free: r.free })), stackHeap: b.stackHeap.map((s) => ({ name: s.name, value: hex(s.value), bytes: s.bytes })) };
      if (i.by === 'category') return { ...head, categories: b.byCategory.map((c) => ({ category: c.category, label: c.label, flash: c.flash, ram: c.ram })) };
      if (i.by === 'section') return { ...head, sections: b.bySection.map((s) => ({ section: s.key, address: hex(s.address), flash: s.flash, ram: s.ram, kind: s.kind })) };
      if (i.by === 'object') {
        const p = page(b.byObject.filter((o) => !f || o.key.toLowerCase().includes(f)), i.offset, i.limit);
        return { ...head, total: p.total, offset: p.offset, nextOffset: p.nextOffset, objects: p.items.map((o) => ({ object: o.key, flash: o.flash, ram: o.ram, category: o.category })) };
      }
      const syms = b.bySymbol.filter((s) => (i.region === 'all' || s.region === i.region) && (!f || s.name.toLowerCase().includes(f)));
      const p = page(syms, i.offset, i.limit);
      return { ...head, total: p.total, offset: p.offset, nextOffset: p.nextOffset, symbols: p.items.map((s) => ({ name: s.name, bytes: s.size, region: s.region, section: s.section, object: s.object, category: s.category })) };
    },
  }));

  // ---- package / flash -------------------------------------------------------------------------
  const flashMapFor = (path: string | undefined): { map: FlashMap; bytes: Uint8Array; label: string } => {
    const { bytes, label } = packageBytes(path);
    const profile = getHardwareProfile(host.getStore()?.project.hardwareProfileId ?? 'fm1');
    return { map: buildFlashMap(flashSourceFromBytes(bytes, label), profile), bytes, label };
  };
  registry.register(defineTool({
    name: 'package.inspect', family: 'package', version: '1', readOnly: true, permissions: ['project.read'],
    description: 'Verify and describe a .fwsc package (default: the last build output): identity, entries with CRC status, flash image size, app image, sha256. Every CRC in the container is checked.',
    input: z.object({ path: z.string().optional().describe('Project-relative package path; omit for the last build output.') }),
    handler: (i) => {
      const { bytes, label } = packageBytes(i.path);
      let pkg;
      try { pkg = parseFwsc(bytes, { strict: false }); }
      catch (e) { fail('invalid_package', `${label} is not a valid .fwsc package: ${e instanceof Error ? e.message : String(e)}`, { hint: 'flash.layout also accepts raw flash dumps.' }); }
      const d = describeFwsc(pkg);
      const L = pkg.flashLayout;
      return {
        path: label, bytes: bytes.length, sha256: sha256Hex(bytes), identity: pkg.identity, chip: pkg.header.chip, valid: pkg.warnings.length === 0 && pkg.entries.every((e) => e.crcOk),
        entries: pkg.entries.map((e) => ({ name: e.name, type: e.type, bytes: e.length, crcOk: e.crcOk })),
        flashImage: { bytes: L.imageSize, recognized: L.recognized, entryPoint: L.appArea ? hex(L.appArea.entry) : null, appImage: L.appImage ? { start: hex(L.appImage.start), slotBytes: L.appImage.end - L.appImage.start, crcOk: L.appImage.crcOk } : null },
        updateLoaderBytes: pkg.ota.length, warnings: pkg.warnings.slice(0, 8), summary: d,
      };
    },
  }));
  registry.register(defineTool({
    name: 'package.diff', family: 'package', version: '1', readOnly: true, permissions: ['project.read'],
    description: 'What changes between two images, by flash region: `a` is the reference (installed firmware package or a device backup dump), `b` the candidate (default: the last build output). Flags differences in protected regions.',
    input: z.object({ a: z.string().describe('Project-relative path of the reference image (.fwsc or raw dump).'), b: z.string().optional() }),
    handler: (i) => {
      const A = packageBytes(i.a), B = packageBytes(i.b);
      const profile = getHardwareProfile(host.getStore()?.project.hardwareProfileId ?? 'fm1');
      const d = diffImages(flashSourceFromBytes(A.bytes, A.label), flashSourceFromBytes(B.bytes, B.label), profile);
      return {
        summary: d.summary, identical: d.identical, changedBytes: d.totalChangedBytes, changedSectors: d.totalChangedSectors, a: d.a, b: d.b, protectedChanges: d.protectedChanges,
        regions: d.regions.map((r) => ({ name: r.name, range: `${hex(r.start)}-${hex(r.end)}`, status: r.status, changedBytes: r.changedBytes, sectors: r.changedSectors, protected: r.protected || undefined, note: r.note ?? undefined })),
      };
    },
  }));
  registry.register(defineTool({
    name: 'flash.layout', family: 'flash', version: '1', readOnly: true, permissions: ['project.read'],
    description: 'Physical flash map of an image (default: the last build output): regions with verified addresses from the image directory, protected ranges from the hardware profile, storage / loader areas; undeclared ranges are reported as unknown.',
    input: z.object({ path: z.string().optional() }),
    handler: (i) => {
      const { map, label } = flashMapFor(i.path);
      return {
        image: label, identity: map.identity, flashBytes: map.flashBytes, flashBytesConfidence: map.flashBytesConfidence, imageBytes: map.imageBytes, recognized: map.recognized,
        entryPoint: map.entryPoint ? hex(map.entryPoint) : null, app: map.app ? { range: `${hex(map.app.start)}-${hex(map.app.end)}`, slotBytes: map.app.slotBytes, usedBytes: map.app.usedBytes, freeBytes: map.app.slotBytes - map.app.usedBytes, crcOk: map.app.crcOk } : null,
        regions: map.regions.map((r) => ({ name: r.name, start: r.start, end: r.end, range: `${hex(r.start)}-${hex(r.end)}`, bytes: r.end - r.start, kind: r.kind, protected: r.protected, protectedWhy: r.protectedWhy ?? undefined, source: r.source, inImage: r.inImage, usedBytes: r.usedBytes, files: r.files.length ? r.files.map((f) => ({ name: f.name, start: f.start, end: f.end, crcOk: f.crcOk })) : undefined })),
        protectRecord: map.protectRecord ? { range: `${hex(map.protectRecord.start)}-${hex(map.protectRecord.end)}`, meaning: 'unknown (declared by the image directory; its effect on the loader is not established)' } : null,
        warnings: map.warnings.slice(0, 8),
      };
    },
  }));

  // ---- sources ----------------------------------------------------------------------------------
  const walkSources = (dir: string, base: string, out: Array<{ path: string; bytes: number; kind: string }>, kind: string): void => {
    const absDir = join(dir, ...base.split('/'));
    if (!existsSync(absDir)) return;
    for (const e of readdirSync(absDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const rel = `${base}/${e.name}`;
      if (e.isDirectory()) walkSources(dir, rel, out, kind);
      else if (e.isFile()) out.push({ path: rel, bytes: statSync(join(absDir, e.name)).size, kind });
    }
  };
  /** Readable: src/ (user) and build/gen/ (generated, read-only). Writable: src/ only. */
  const sourcePath = (p: string, write: boolean): string => {
    const clean = p.replace(/\\/g, '/').replace(/^\.\//, '');
    const okRead = clean.startsWith('src/') || clean.startsWith('build/gen/');
    if (write ? !clean.startsWith('src/') : !okRead) {
      fail('path_not_allowed', write ? `source.write only writes inside src/ (got "${p}").` : `source tools read src/ and build/gen/ (got "${p}").`, { hint: write ? 'Generated files under build/gen/ are overwritten by every build: change the project instead.' : 'Use a path such as src/app.c.' });
    }
    if (!TEXT_EXT.test(clean)) fail('not_a_source_file', `"${p}" does not have a source file extension.`, { hint: 'Allowed: .c .h .S .inc .ld .txt .md .json' });
    return host.resolveInProject(clean);
  };
  registry.register(defineTool({
    name: 'source.tree', family: 'source', version: '1', readOnly: true, permissions: ['project.read'],
    description: 'Real files that make up the firmware: user sources (src/), generated sources (build/gen/, read-only) and the platform files that are compiled in (names only).',
    input: z.object({}),
    handler: () => {
      const dir = host.requireProjectDir();
      const user: Array<{ path: string; bytes: number; kind: string }> = [];
      const gen: Array<{ path: string; bytes: number; kind: string }> = [];
      walkSources(dir, 'src', user, 'user');
      walkSources(dir, 'build/gen', gen, 'generated');
      const m = loadManifest(dir);
      const platform = m ? m.images.flatMap((im) => im.objects.filter((o) => o.role?.startsWith('platform') || im.name === 'loader').map((o) => ({ file: o.src.split('/').slice(-2).join('/'), role: o.role ?? 'update loader', image: im.name }))) : [];
      const designed = firmwareKind(host.requireProject()) === 'designed';
      return {
        user, generated: gen, platform, firmware: designed ? 'designed: the application is FM1box glue over build/gen/ (screens, flow, instrument)' : 'template: the application is src/',
        note: designed || user.length ? undefined : 'src/ is empty: build.run copies the template application to src/app.c.',
      };
    },
  }));
  registry.register(defineTool({
    name: 'source.read', family: 'source', version: '1', readOnly: true, permissions: ['project.read'],
    description: 'Read a source file (src/... or build/gen/...) with line numbers. Use `line` and `count` to read around a diagnostic.',
    input: z.object({ path: z.string(), line: z.number().int().min(1).default(1), count: z.number().int().min(1).max(400).default(120) }),
    handler: (i) => {
      const abs = sourcePath(i.path, false);
      if (!existsSync(abs)) fail('not_found', `"${i.path}" does not exist.`, { hint: 'source.tree lists the files.' });
      if (statSync(abs).size > MAX_SOURCE) fail('too_large', `"${i.path}" is larger than ${MAX_SOURCE} bytes.`);
      const lines = readFileSync(abs, 'utf8').split(/\r?\n/);
      const from = Math.min(i.line, Math.max(1, lines.length));
      const slice = lines.slice(from - 1, from - 1 + i.count);
      return { path: i.path, totalLines: lines.length, from, to: from + slice.length - 1, generated: i.path.replace(/\\/g, '/').startsWith('build/gen/') || undefined, text: slice.map((l, k) => `${String(from + k).padStart(4)}  ${l}`).join('\n') };
    },
  }));
  registry.register(defineTool({
    name: 'source.search', family: 'source', version: '1', readOnly: true, permissions: ['project.read'],
    description: 'Search the project\'s sources (src/ and build/gen/) for a literal string or a regular expression. Returns file, line and the matching line.',
    input: z.object({ query: z.string().min(1), regex: z.boolean().default(false), limit: z.number().int().min(1).max(200).default(50) }),
    handler: (i) => {
      const dir = host.requireProjectDir();
      let re: RegExp;
      try { re = i.regex ? new RegExp(i.query) : new RegExp(i.query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')); }
      catch (e) { fail('bad_regex', `Invalid regular expression: ${e instanceof Error ? e.message : String(e)}`, { retryable: true }); }
      const files: Array<{ path: string; bytes: number; kind: string }> = [];
      walkSources(dir, 'src', files, 'user');
      walkSources(dir, 'build/gen', files, 'generated');
      const hits: Array<{ file: string; line: number; text: string }> = [];
      let truncated = false;
      for (const f of files) {
        if (!TEXT_EXT.test(f.path) || f.bytes > MAX_SOURCE) continue;
        const lines = readFileSync(join(dir, ...f.path.split('/')), 'utf8').split(/\r?\n/);
        for (let n = 0; n < lines.length; n++) {
          if (!re.test(lines[n])) continue;
          if (hits.length >= i.limit) { truncated = true; break; }
          hits.push({ file: f.path, line: n + 1, text: lines[n].trim().slice(0, 200) });
        }
        if (truncated) break;
      }
      return { matches: hits.length, truncated, hits };
    },
  }));
  registry.register(defineTool({
    name: 'source.write', family: 'source', version: '1', permissions: ['project.write'],
    description: 'Create or change a source file under src/. Either give the whole `content`, or `replace` one exact occurrence of `find` (the usual way to fix a diagnostic). Generated files (build/gen/) cannot be written.',
    input: z.object({ path: z.string(), content: z.string().max(MAX_SOURCE).optional(), find: z.string().min(1).optional(), replace: z.string().optional() })
      .refine((v) => (v.content !== undefined) !== (v.find !== undefined && v.replace !== undefined), { message: 'Give either content, or both find and replace.' }),
    summarize: (i) => `${i.content !== undefined ? 'Write' : 'Edit'} ${i.path}`,
    handler: (i) => {
      const abs = sourcePath(i.path, true);
      let text: string;
      if (i.content !== undefined) text = i.content;
      else {
        if (!existsSync(abs)) fail('not_found', `"${i.path}" does not exist; pass content to create it.`);
        const old = readFileSync(abs, 'utf8');
        const count = old.split(i.find!).length - 1;
        if (count === 0) fail('find_not_found', `The text to replace was not found in ${i.path}.`, { hint: 'Read the file (source.read) and copy the exact text, including whitespace.', retryable: true });
        if (count > 1) fail('find_ambiguous', `The text to replace occurs ${count} times in ${i.path}.`, { hint: 'Include more surrounding text so it is unique.', retryable: true });
        text = old.replace(i.find!, () => i.replace!);
      }
      mkdirSync(dirname(abs), { recursive: true });
      const existed = existsSync(abs);
      writeFileSync(abs, text);
      return { path: i.path, created: !existed, bytes: Buffer.byteLength(text), lines: text.split('\n').length, next: 'build.run' };
    },
  }));

  // ---- git ------------------------------------------------------------------------------------
  const git = async (args: string[], ctx: ToolContext, allowFail = false): Promise<{ code: number | null; stdout: string; stderr: string }> => {
    const dir = host.requireProjectDir();
    const r = await runProcess(opts.gitPath ?? 'git', ['-C', dir, '-c', 'core.quotepath=off', ...args], { cwd: dir, signal: ctx.signal, timeoutMs: 60_000, maxOutput: 512 * 1024, env: { ...env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' } });
    if (r.spawnError) fail('git_missing', 'git is not installed or not on PATH.', { hint: 'Install Git (https://git-scm.com) and restart FM1box; project history is optional and everything else works without it.' });
    if (r.code !== 0 && !allowFail) fail('git_failed', `git ${args[0]} failed: ${(r.stderr || r.stdout).trim().split(/\r?\n/).slice(-2).join(' ').slice(0, 300)}`);
    return r;
  };
  /** True when the project directory is the root of its own repository (not merely inside a parent one). */
  const isRepo = async (ctx: ToolContext): Promise<boolean> => {
    const dir = host.requireProjectDir();
    const r = await git(['rev-parse', '--show-toplevel'], ctx, true);
    if (r.code !== 0) return false;
    const top = resolve(r.stdout.trim());
    return relative(top, resolve(dir)) === '' || top.toLowerCase() === resolve(dir).toLowerCase();
  };
  const NO_REPO = { repository: false, hint: 'This project has no git history yet. git.commit creates the repository (build/ is ignored) and makes the first commit.' };
  registry.register(defineTool({
    name: 'git.status', family: 'git', version: '1', readOnly: true, permissions: ['project.read', 'exec'],
    description: 'Git status of the project directory: branch, changed and untracked files.',
    input: z.object({}),
    handler: async (_i, ctx) => {
      if (!(await isRepo(ctx))) return NO_REPO;
      const r = await git(['status', '--porcelain=v1', '--branch'], ctx);
      const lines = r.stdout.split(/\r?\n/).filter(Boolean);
      const files = lines.filter((l) => !l.startsWith('##')).map((l) => ({ status: l.slice(0, 2).trim() || '?', path: l.slice(3) }));
      return { repository: true, branch: lines.find((l) => l.startsWith('##'))?.slice(3) ?? null, clean: files.length === 0, changed: files.length, files: files.slice(0, 100) };
    },
  }));
  registry.register(defineTool({
    name: 'git.commit', family: 'git', version: '1', permissions: ['project.write', 'exec'],
    description: 'Commit the project\'s current state (project file and src/). Creates the repository on first use, with build/ ignored.',
    input: z.object({ message: z.string().min(1).max(2000) }),
    summarize: (i) => `Commit the project: "${i.message.split('\n')[0].slice(0, 80)}"`,
    handler: async (i, ctx) => {
      const dir = host.requireProjectDir();
      let created = false;
      if (!(await isRepo(ctx))) {
        await git(['init', '-q'], ctx);
        const ignore = join(dir, '.gitignore');
        if (!existsSync(ignore)) writeFileSync(ignore, 'build/\n');
        created = true;
      }
      await git(['add', '-A'], ctx);
      const staged = await git(['diff', '--cached', '--name-only'], ctx);
      if (!staged.stdout.trim()) return { committed: false, reason: 'Nothing changed since the last commit.' };
      // Identity is passed per call so a machine without a global git identity can still commit.
      const who = await git(['config', 'user.name'], ctx, true);
      const idArgs = who.code === 0 && who.stdout.trim() ? [] : ['-c', 'user.name=FM1box', '-c', 'user.email=fm1box@localhost'];
      const r = await runProcess(opts.gitPath ?? 'git', ['-C', dir, ...idArgs, 'commit', '-q', '-m', i.message], { cwd: dir, signal: ctx.signal, timeoutMs: 60_000, env: { ...env, GIT_TERMINAL_PROMPT: '0' } });
      if (r.code !== 0) fail('git_failed', `git commit failed: ${(r.stderr || r.stdout).trim().slice(0, 300)}`);
      const head = await git(['rev-parse', '--short', 'HEAD'], ctx);
      return { committed: true, commit: head.stdout.trim(), files: staged.stdout.trim().split(/\r?\n/).length, repositoryCreated: created || undefined };
    },
  }));
  registry.register(defineTool({
    name: 'git.log', family: 'git', version: '1', readOnly: true, permissions: ['project.read', 'exec'],
    description: 'Recent commits of the project.',
    input: z.object({ limit: z.number().int().min(1).max(100).default(15) }),
    handler: async (i, ctx) => {
      if (!(await isRepo(ctx))) return NO_REPO;
      const r = await git(['log', `-n${i.limit}`, '--pretty=format:%h%x1f%ad%x1f%an%x1f%s', '--date=iso-strict'], ctx, true);
      if (r.code !== 0) return { repository: true, commits: [] };
      return { repository: true, commits: r.stdout.split(/\r?\n/).filter(Boolean).map((l) => { const [commit, date, author, subject] = l.split('\x1f'); return { commit, date, author, subject }; }) };
    },
  }));
  registry.register(defineTool({
    name: 'git.diff', family: 'git', version: '1', readOnly: true, permissions: ['project.read', 'exec'],
    description: 'Uncommitted changes (or staged=true) as a unified diff, optionally for one path. Long diffs are truncated; `stat` gives the per-file summary only.',
    input: z.object({ path: z.string().optional(), staged: z.boolean().default(false), stat: z.boolean().default(false), maxChars: z.number().int().min(200).max(40_000).default(8000) }),
    handler: async (i, ctx) => {
      if (!(await isRepo(ctx))) return NO_REPO;
      const args = ['diff', ...(i.staged ? ['--cached'] : []), ...(i.stat ? ['--stat'] : []), '--no-color'];
      if (i.path) {
        const abs = host.resolveInProject(i.path);
        args.push('--', relative(host.requireProjectDir(), abs).split(sep).join('/'));
      }
      const r = await git(args, ctx);
      return { repository: true, empty: !r.stdout.trim(), truncated: r.stdout.length > i.maxChars, diff: r.stdout.slice(0, i.maxChars) };
    },
  }));

  void isAbsolute; void scaffoldProject; void TOOLCHAINS;
  return { toolchains, lastBuild: () => { const dir = host.getStore() ? host.requireProjectDir() : null; return dir ? loadManifest(dir) : null; } };
}

/**
 * @fm1box/anatomy/node — main-process service + tool registration.
 *
 * The service owns one worker thread (worker.ts) that does all analysis and answers every query; the main
 * thread only validates input, routes messages and applies project commands. Firmware sources and packages are
 * untrusted data: they are read and parsed in the worker, never executed, built or imported.
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { z } from 'zod';
import { SOURCE_LABEL, normalizeHubCatalog, normalizeSourcesSnapshot, readFwscIdentity } from '@fm1box/hub';
import type { FirmwareRecord } from '@fm1box/hub';
import { cmd, getHardwareProfile, newId } from '@fm1box/project-model';
import type { Command, Component, Widget } from '@fm1box/project-model';
import { createWidget, getFont, measureText, validateProps } from '@fm1box/canvas';
import { defineTool, fail } from '@fm1box/tools';
import type { HostServices, ToolContext, ToolDef, ToolRegistry } from '@fm1box/tools';
import type { AnalyzeResult, IndexEntry } from './engine.ts';
import { GHIDRA_EXPORT_SCRIPT, GHIDRA_EXPORT_SCRIPT_SOURCE, GHIDRA_REMEDIATION, parseGhidraExport, planGhidraRun } from './ghidra.ts';
import type { GhidraInstall } from './ghidra.ts';
import { finishMatrix, renderMatrixMarkdown, rowFailed, rowFromSummary, rowNotAnalysed } from './matrix.ts';
import type { CatalogRowInput, FirmwareMatrix, MatrixRow } from './matrix.ts';
import { CAPABILITY_LABEL, ENTITY_KINDS, slugify } from './model.ts';
import type { AnalysisSummary, AnalysisTarget, Entity } from './model.ts';
import { planImport } from './reconstruct.ts';
import type { RuntimeObservation } from './semantic.ts';
import { toCanvasPlan } from './uistudy.ts';
import type { UiElement, UiScreen } from './uistudy.ts';

/** Result of `anatomy.widgetToComponent`. */
export interface WidgetComponentResult {
  applied: boolean;
  componentId: string;
  /** Id of the screen added with `addScreen`, else null. */
  screenId: string | null;
  name: string;
  widgets: number;
  /** Widgets placed from constant arguments of the original. */
  positioned: number;
  /** Widgets whose position the original computes: stacked for editing. */
  stacked: number;
  unmapped: Array<{ elementId: string; why: string }>;
  unmappedTotal: number;
  licence: string;
  mappingConfidence: 'inferred';
  notes: string[];
  /** The project does not list this firmware yet (anatomy.importToProject adds the reference). */
  firmwareRefMissing: boolean;
}

/** Options of {@link createAnatomyService}. */
export interface AnatomyServiceOptions {
  /** Worker entry file. Default: worker.ts beside this module (source layout) or `<resources>/anatomy/anatomy-worker.mjs`. */
  workerEntry?: string | URL;
  /** fm1box_anatomy.wasm. Default: `../assets` beside this module or `<resources>/anatomy/`. */
  wasmPath?: string | null;
  /** Directories (besides the caches and the open project) the agent may analyse files from. */
  allowedRoots?: string[];
  /** Resolve a catalogue id to local paths (wired to the Hub library by the app). */
  resolveFirmware?: (firmwareId: string, version?: string) => Promise<AnalysisTarget | null> | AnalysisTarget | null;
  ghidraHome?: string | null;
  javaHome?: string | null;
  env?: Record<string, string | undefined>;
  /** Process launcher (tests inject a fake). */
  spawnProcess?: typeof spawn;
  /** Where `anatomy.matrix` reads and writes by default. */
  matrixJsonPath?: string;
  matrixMarkdownPath?: string;
}

/** Actionable service error (code + hint), mapped to a tool failure. */
export class AnatomyError extends Error {
  readonly code: string;
  readonly hint?: string;
  constructor(code: string, message: string, hint?: string) { super(message); this.name = 'AnatomyError'; this.code = code; this.hint = hint; }
}

interface Pending { resolve: (v: unknown) => void; reject: (e: Error) => void; onProgress?: (fraction: number, message: string) => void; timer?: ReturnType<typeof setTimeout> }

const here = (): string => { try { return dirname(fileURLToPath(import.meta.url)); } catch { return process.cwd(); } };

/** Main-process anatomy service: owns the worker thread, validates paths, applies project commands. */
export class AnatomyService {
  readonly cacheDir: string;
  readonly wasmPath: string | null;
  private worker: Worker | null = null;
  private pending = new Map<number, Pending>();
  private seq = 1;
  private cancelFlag = new SharedArrayBuffer(4);
  private running: { id: number; firmware: string; startedAt: number; fraction: number; message: string } | null = null;
  readonly host: HostServices;
  readonly options: AnatomyServiceOptions;

  constructor(host: HostServices, options: AnatomyServiceOptions = {}) {
    this.host = host;
    this.options = options;
    this.cacheDir = host.cacheDir('anatomy');
    const candidates = [options.wasmPath ?? null, join(here(), '..', 'assets', 'fm1box_anatomy.wasm'), join(host.resourcesDir, 'anatomy', 'fm1box_anatomy.wasm')].filter((p): p is string => !!p);
    this.wasmPath = options.wasmPath === null ? null : candidates.find((p) => existsSync(p)) ?? null;
  }

  // -- worker -----------------------------------------------------------------------------------
  private workerEntry(): string | URL {
    if (this.options.workerEntry) return this.options.workerEntry;
    const src = join(here(), 'worker.ts');
    if (existsSync(src)) return src;
    const packaged = join(this.host.resourcesDir, 'anatomy', 'anatomy-worker.mjs');
    if (existsSync(packaged)) return packaged;
    throw new AnatomyError('worker_unavailable', 'The anatomy worker entry was not found.', 'The app build must bundle packages/anatomy/src/worker.ts (e.g. `import entry from "@fm1box/anatomy/worker?modulePath"` in electron-vite) and pass it as createAnatomyService(host, { workerEntry }).');
  }

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    const w = new Worker(this.workerEntry(), { workerData: { cacheDir: this.cacheDir, wasmPath: this.wasmPath, cancel: this.cancelFlag } });
    const failAll = (why: string): void => {
      if (this.worker === w) this.worker = null;
      for (const [id, p] of this.pending) { if (p.timer) clearTimeout(p.timer); p.reject(new AnatomyError('worker_crashed', why, 'Retry; the worker restarts on the next call.')); this.pending.delete(id); }
      this.running = null;
    };
    w.on('message', (m: { id: number; ok?: boolean; result?: unknown; error?: { code: string; message: string; hint?: string }; progress?: { fraction: number; message: string } }) => {
      const p = this.pending.get(m.id);
      if (!p) return;
      if (m.progress) { if (this.running?.id === m.id) { this.running.fraction = m.progress.fraction; this.running.message = m.progress.message; } p.onProgress?.(m.progress.fraction, m.progress.message); return; }
      this.pending.delete(m.id);
      if (p.timer) clearTimeout(p.timer);
      if (this.running?.id === m.id) this.running = null;
      if (m.ok) p.resolve(m.result);
      else p.reject(new AnatomyError(m.error?.code ?? 'analysis_error', m.error?.message ?? 'analysis failed', m.error?.hint));
    });
    w.on('error', (err) => { this.host.log('error', 'anatomy', `worker error: ${err.message}`); failAll(`The anatomy worker failed: ${err.message}`); });
    w.on('exit', (code) => { if (this.worker === w) failAll(`The anatomy worker exited (code ${code}).`); });
    w.unref();
    this.worker = w;
    return w;
  }

  call<T>(method: string, args: unknown[], opts: { signal?: AbortSignal; onProgress?: (fraction: number, message: string) => void } = {}): Promise<T> {
    return new Promise<T>((resolvePromise, reject) => {
      let w: Worker;
      try { w = this.ensureWorker(); } catch (err) { reject(err as Error); return; }
      const id = this.seq++;
      const p: Pending = { resolve: resolvePromise as (v: unknown) => void, reject, onProgress: opts.onProgress };
      this.pending.set(id, p);
      const onAbort = (): void => {
        if (!this.pending.has(id)) return;
        Atomics.store(new Int32Array(this.cancelFlag), 0, id);
        // the analysis checks the flag between phases; a worker that does not answer in time is terminated
        p.timer = setTimeout(() => {
          if (!this.pending.has(id)) return;
          this.pending.delete(id);
          reject(new AnatomyError('cancelled', 'Analysis cancelled (the worker was stopped).'));
          const dead = this.worker;
          this.worker = null;
          this.running = null;
          void dead?.terminate();
          for (const [oid, op] of this.pending) { op.reject(new AnatomyError('worker_crashed', 'The anatomy worker was stopped by a cancellation.', 'Retry.')); this.pending.delete(oid); }
        }, 4000);
      };
      if (opts.signal?.aborted) { this.pending.delete(id); reject(new AnatomyError('cancelled', 'Cancelled before it started.')); return; }
      opts.signal?.addEventListener('abort', onAbort, { once: true });
      w.postMessage({ id, method, args });
    });
  }

  async dispose(): Promise<void> {
    const w = this.worker;
    this.worker = null;
    for (const [id, p] of this.pending) { if (p.timer) clearTimeout(p.timer); p.reject(new AnatomyError('worker_crashed', 'The anatomy service was disposed.')); this.pending.delete(id); }
    if (w) await w.terminate();
  }

  // -- analysis ---------------------------------------------------------------------------------
  /** True when `path` may be read on behalf of the agent / an extension. */
  pathAllowed(path: string): boolean {
    const full = resolve(path);
    const roots = [this.host.userDataDir, this.host.cacheDir('firmware'), this.cacheDir, ...(this.options.allowedRoots ?? [])];
    try { roots.push(this.host.requireProjectDir()); } catch { /* no project open */ }
    return roots.some((r) => { const root = resolve(r); return full === root || full.startsWith(root.endsWith(sep) ? root : root + sep); });
  }

  async analyze(target: AnalysisTarget, opts: { force?: boolean; observations?: RuntimeObservation[]; signal?: AbortSignal; onProgress?: (fraction: number, message: string) => void } = {}): Promise<AnalyzeResult> {
    const p = this.call<AnalyzeResult>('analyze', [target, { force: opts.force, observations: opts.observations }], { signal: opts.signal, onProgress: opts.onProgress });
    this.running = { id: this.seq - 1, firmware: `${target.name} ${target.version}`, startedAt: Date.now(), fraction: 0, message: 'queued' };
    return p;
  }

  list(): Promise<IndexEntry[]> { return this.call('list', []); }
  resolveKey(ref: { key?: string; firmwareId?: string; version?: string }): Promise<string> { return this.call('resolveKey', [ref]); }
  status(): { worker: 'idle' | 'running' | 'stopped'; running: AnatomyService['running']; disassembler: { available: boolean; path: string | null; remediation: string | null } } {
    return {
      worker: this.worker ? (this.running ? 'running' : 'idle') : 'stopped', running: this.running,
      disassembler: { available: !!this.wasmPath, path: this.wasmPath, remediation: this.wasmPath ? null : 'Run `node system/scripts/build-anatomy.mjs` (Rust with the wasm32-unknown-unknown target) to build fm1box_anatomy.wasm.' },
    };
  }

  // -- Ghidra (optional) ------------------------------------------------------------------------
  ghidraStatus(): { available: boolean; install: GhidraInstall | null; problems: string[]; remediation: string | null; blocker: string } {
    const env = this.options.env ?? process.env;
    const problems: string[] = [];
    const home = this.options.ghidraHome ?? env.GHIDRA_INSTALL_DIR ?? env.GHIDRA_HOME ?? null;
    let install: GhidraInstall | null = null;
    if (!home) problems.push('No Ghidra installation is configured (GHIDRA_INSTALL_DIR is not set).');
    else {
      const headless = join(home, 'support', process.platform === 'win32' ? 'analyzeHeadless.bat' : 'analyzeHeadless');
      if (!existsSync(headless)) problems.push(`analyzeHeadless was not found at ${headless}.`);
      const javaHome = this.options.javaHome ?? env.JAVA_HOME ?? null;
      const java = javaHome ? join(javaHome, 'bin', process.platform === 'win32' ? 'java.exe' : 'java') : null;
      if (!java || !existsSync(java)) problems.push(javaHome ? `No java executable under JAVA_HOME (${javaHome}).` : 'No JDK is configured (JAVA_HOME is not set).');
      let version: string | null = null;
      try { version = /application\.version=(.+)/.exec(readFileSync(join(home, 'Ghidra', 'application.properties'), 'utf8'))?.[1]?.trim() ?? null; } catch { /* optional */ }
      let hasPi32v2 = false;
      try {
        const procs = join(home, 'Ghidra', 'Processors');
        for (const d of readdirSync(procs)) {
          const langs = join(procs, d, 'data', 'languages');
          if (!existsSync(langs)) continue;
          for (const f of readdirSync(langs)) if (f.endsWith('.ldefs') && /pi32v2/i.test(readFileSync(join(langs, f), 'utf8'))) hasPi32v2 = true;
        }
      } catch { /* optional */ }
      if (!hasPi32v2) problems.push('The pi32v2 language module (kagaimiq/ghidra-jieli) is not installed in Ghidra/Processors.');
      if (existsSync(headless)) install = { home, analyzeHeadless: headless, javaHome, version, hasPi32v2 };
    }
    const available = problems.length === 0 && !!install;
    return { available, install: available ? install : null, problems, remediation: available ? null : GHIDRA_REMEDIATION, blocker: 'B-3: Ghidra and a JDK are user-provided; no real decompilation run is evidenced until they are installed.' };
  }

  async ghidraRun(ref: { key: string }, opts: { maxFunctions?: number; timeoutMs?: number; signal?: AbortSignal } = {}): Promise<{ functions: number; decompiled: number; failed: number; outputPath: string; language: string; warnings: string[]; note: string }> {
    const st = this.ghidraStatus();
    if (!st.available || !st.install) throw new AnatomyError('unavailable', `Ghidra decompilation is unavailable: ${st.problems.join(' ')}`, GHIDRA_REMEDIATION);
    const summary = await this.call<AnalysisSummary>('summary', [ref.key]);
    const image = join(this.cacheDir, 'analyses', ref.key, 'image.bin');
    if (!summary.binary || !existsSync(image)) throw new AnatomyError('no_binary', 'This analysis has no application image to hand to Ghidra.', 'Analyse a package first.');
    const workDir = join(this.cacheDir, 'ghidra', ref.key);
    const scriptDir = join(workDir, 'scripts');
    mkdirSync(scriptDir, { recursive: true });
    writeFileSync(join(scriptDir, GHIDRA_EXPORT_SCRIPT), GHIDRA_EXPORT_SCRIPT_SOURCE);
    const plan = planGhidraRun(st.install, { imagePath: image, baseAddress: summary.binary.appBase, workDir, scriptDir, maxFunctions: opts.maxFunctions });
    const launch = this.options.spawnProcess ?? spawn;
    await new Promise<void>((done, reject) => {
      const child = launch(plan.command, plan.args, { env: { ...process.env, ...plan.env }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, shell: false });
      let tail = '';
      const keep = (b: Buffer): void => { tail = (tail + b.toString('utf8')).slice(-4000); };
      child.stdout?.on('data', keep);
      child.stderr?.on('data', keep);
      const timer = setTimeout(() => { child.kill(); reject(new AnatomyError('timeout', 'Ghidra did not finish in time.', 'Lower maxFunctions or raise the timeout.')); }, opts.timeoutMs ?? 30 * 60_000);
      opts.signal?.addEventListener('abort', () => { child.kill(); reject(new AnatomyError('cancelled', 'Ghidra run cancelled.')); }, { once: true });
      child.on('error', (err) => { clearTimeout(timer); reject(new AnatomyError('ghidra_failed', `Ghidra could not be started: ${err.message}`, GHIDRA_REMEDIATION)); });
      child.on('exit', (code) => { clearTimeout(timer); if (code === 0) done(); else reject(new AnatomyError('ghidra_failed', `analyzeHeadless exited with code ${code}. Last output: ${tail.slice(-600)}`, 'Check that the pi32v2 language module loads in the Ghidra GUI.')); });
    });
    if (!existsSync(plan.outputJson)) throw new AnatomyError('ghidra_failed', 'Ghidra finished without writing the export file.', 'The exporter script did not run; check the script path and Ghidra\'s log.');
    const exp = parseGhidraExport(readFileSync(plan.outputJson, 'utf8'));
    const decompiled = exp.functions.filter((f) => f.decompiled).length;
    return { functions: exp.functions.length, decompiled, failed: exp.functions.length - decompiled, outputPath: plan.outputJson, language: exp.language, warnings: exp.warnings.slice(0, 20), note: 'Decompiler output is an approximation (confidence: decompiled); the pi32v2 language module is early-stage and mis-decodes some instructions.' };
  }

  // -- import ------------------------------------------------------------------------------------
  async importToProject(key: string, opts: { instruments?: boolean; screens?: boolean; controls?: boolean; entityIds?: string[]; role?: 'base' | 'donor'; dryRun?: boolean }, ctx?: Pick<ToolContext, 'source'>): Promise<ReturnType<typeof planImport>['report'] & { applied: boolean; ops: number }> {
    const summary = await this.call<AnalysisSummary>('summary', [key]);
    const entities = await this.call<Entity[]>('allEntities', [key]);
    const project = this.host.requireProject();
    const profile = getHardwareProfile(project.hardwareProfileId);
    const { command, report } = planImport(summary, entities, project, { controls: profile.controls.map((c) => ({ id: c.id, type: c.type, label: c.label })), include: { instruments: opts.instruments, screens: opts.screens, controls: opts.controls }, entityIds: opts.entityIds, role: opts.role });
    if (!command || opts.dryRun) return { ...report, applied: false, ops: command?.ops.length ?? 0 };
    this.host.apply(command, ctx);
    return { ...report, applied: true, ops: command.ops.length };
  }

  // -- widget study → editable component (OP-10) ------------------------------------------------
  /**
   * Turn studied UI elements (one drawing routine / name table, or chosen element ids) into an editable FM1box
   * component: a group of canvas widgets (text, rect, line, ellipse, icon, image, meter, custom), never a bitmap,
   * with provenance (firmware, version, source lines / addresses), the original's licence and the mapping confidence.
   * Optionally also adds a screen with the same widgets. Firmware without a stated licence needs `acceptUnlicensed`.
   */
  async widgetToComponent(key: string, sel: { screenId?: string; elementIds?: string[] }, opts: { name?: string; addScreen?: boolean; acceptUnlicensed?: boolean; dryRun?: boolean } = {}, ctx?: Pick<ToolContext, 'source'>): Promise<WidgetComponentResult> {
    const summary = await this.call<AnalysisSummary>('summary', [key]);
    const { screen, elements } = await this.call<{ screen: UiScreen | null; elements: UiElement[] }>('uiElements', [key, sel]);
    if (!summary.license && !opts.acceptUnlicensed) throw new AnatomyError('licence_unknown', `${summary.name} ${summary.version} states no licence: its UI is treated as all rights reserved.`, 'Pass acceptUnlicensed: true to copy it for private study (the component is marked "no licence"), or pick a firmware with a stated licence.');
    const project = this.host.requireProject();
    const notes0: string[] = [];
    const display = getHardwareProfile(project.hardwareProfileId).display;
    const W = display.width.value ?? 240, H = display.height.value ?? 240;
    if (display.width.value === null || display.height.value === null) notes0.push('The project\'s display size is unknown: elements were clamped to 240x240.');
    const plan = toCanvasPlan(elements, { width: W, height: H });
    const notes: string[] = [...notes0];
    const children: Widget[] = [];
    for (const it of plan.items) {
      let w = it.w, h = it.h;
      if (it.type === 'text') { const font = getFont('6x8'); if (w === null) w = Math.max(6, measureText(String(it.props.text ?? ''), font, 1)); if (h === null) h = font.glyphH; }
      const widget = createWidget(it.type, { id: newId('w'), name: it.name.slice(0, 64), x: it.x, y: it.y, w: w ?? undefined, h: h ?? undefined, props: it.props, bindings: it.binding ? { [it.binding.prop]: { source: it.binding.source, ref: it.binding.ref.slice(0, 120) } } : {} });
      const issues = validateProps(it.type, widget.props);
      if (issues.length) { for (const k of Object.keys(it.props)) if (issues.some((s) => s.startsWith(k))) delete widget.props[k]; widget.props = { ...widget.props }; notes.push(`${it.elementId}: ${issues.join('; ')} (library default used)`); }
      children.push(widget);
      for (const n of it.notes) if (notes.length < 80) notes.push(`${it.elementId}: ${n}`);
    }
    if (!children.length) throw new AnatomyError('nothing_convertible', `None of the ${elements.length} element(s) maps to an editable widget.`, 'Pick another screen (anatomy.widgets lists convertible counts).');
    const minX = Math.min(...children.map((c) => c.x)), minY = Math.min(...children.map((c) => c.y));
    const maxX = Math.max(...children.map((c) => c.x + c.w)), maxY = Math.max(...children.map((c) => c.y + c.h));
    const label = opts.name ?? `${screen?.name ?? 'UI elements'} — ${summary.name} ${summary.version}`;
    const root = createWidget('group', { id: newId('w'), name: label.slice(0, 64), x: minX, y: minY, w: Math.max(1, maxX - minX), h: Math.max(1, maxY - minY) });
    root.children = children.map((c) => ({ ...c, x: c.x - minX, y: c.y - minY }));
    const r0 = screen?.routine ?? elements[0]!.routine;
    const where = r0.file ? `${r0.file}:${r0.line}-${r0.endLine}` : r0.address !== undefined ? `0x${r0.address.toString(16)}` : undefined;
    const licence = summary.license ?? 'NOASSERTION (no licence stated: private study only, do not distribute)';
    const positioned = plan.items.filter((i) => !i.placed).length;
    const component: Component = {
      id: newId('cmp'), name: label.slice(0, 80), root,
      provenance: {
        origin: `anatomy:${summary.firmwareId}`, ...(summary.revision ? { revision: summary.revision } : {}), ...(where ? { path: where } : {}), license: licence, confidence: 'inferred',
        note: `Widget study of ${summary.name} ${summary.version}: ${children.length} widget(s) from ${elements.length} element(s) drawn by ${r0.name}${where ? ` (${where})` : ''}; ${positioned} positioned from constant arguments, ${children.length - positioned} stacked. Source calls are verified-source; the widget mapping is inferred. Analysis ${key}.`,
      },
    };
    const commands: Command[] = [cmd.saveComponent(component)];
    let screenIdOut: string | null = null;
    if (opts.addScreen) {
      screenIdOut = newId('scr');
      commands.push(cmd.addScreen(project, { id: screenIdOut, name: label.slice(0, 64), kind: 'screen', background: '#000000', widgets: children, notes: `Rebuilt from ${summary.name} ${summary.version} by the widget study. ${component.provenance!.note} Licence of the original: ${licence}.` }));
    }
    const fwRef = project.firmware.some((f) => f.id === summary.firmwareId) ? null : summary.firmwareId;
    const result: WidgetComponentResult = {
      applied: false, componentId: component.id, screenId: screenIdOut, name: component.name, widgets: children.length, positioned, stacked: children.length - positioned,
      unmapped: plan.unmapped.slice(0, 40), unmappedTotal: plan.unmapped.length, licence, mappingConfidence: 'inferred', notes: notes.slice(0, 60), firmwareRefMissing: !!fwRef,
    };
    if (opts.dryRun) return result;
    const merged: Command = { label: `Copy ${children.length} widget(s) from ${summary.name} ${summary.version}`, ops: commands.flatMap((c) => c.ops) };
    this.host.apply(merged, ctx);
    return { ...result, applied: true };
  }

  // -- matrix ------------------------------------------------------------------------------------
  matrixPaths():{ json: string; md: string } {
    return { json: this.options.matrixJsonPath ?? join(this.cacheDir, 'matrix', 'firmware-matrix.json'), md: this.options.matrixMarkdownPath ?? join(this.cacheDir, 'matrix', 'firmware-compatibility.md') };
  }
  readMatrix(path = this.matrixPaths().json): FirmwareMatrix | null {
    try { return JSON.parse(readFileSync(path, 'utf8')) as FirmwareMatrix; } catch { return null; }
  }

  /**
   * Analyse every target, add the catalogue rows that have nothing local, write the JSON and the Markdown.
   * Targets run on a pool of `concurrency` worker threads (default: up to 4, one less than the CPUs); targets of one
   * firmware id run on the same worker in order, so they share its incremental fact cache. Analyses are cached by
   * content hash, so a re-run only analyses what changed.
   */
  async runMatrix(corpus: MatrixCorpus, opts: { jsonPath?: string; markdownPath?: string; force?: boolean; signal?: AbortSignal; onProgress?: (fraction: number, message: string) => void; generator?: string; concurrency?: number } = {}): Promise<FirmwareMatrix> {
    const analysedNames = new Map<string, Set<string>>();
    const norm = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, '');
    const normV = (s: string): string => s.toLowerCase().replace(/^v/, '').replace(/[^a-z0-9.]+/g, '');
    const results: Array<MatrixRow | null> = corpus.targets.map(() => null);
    const groups = new Map<string, number[]>();
    corpus.targets.forEach((t, i) => (groups.get(t.target.firmwareId) ?? groups.set(t.target.firmwareId, []).get(t.target.firmwareId)!).push(i));
    // biggest groups first so the pool finishes together
    const queue = [...groups.values()].sort((a, b) => b.length - a.length);
    const cpus = typeof availableParallelism === 'function' ? availableParallelism() : 2;
    const n = Math.max(1, Math.min(opts.concurrency ?? Math.min(4, cpus - 1), queue.length || 1));
    const pool: AnatomyService[] = [this];
    for (let k = 1; k < n; k++) pool.push(new AnatomyService(this.host, { ...this.options, wasmPath: this.wasmPath }));
    let done = 0;
    const runOne = async (svc: AnatomyService, i: number): Promise<void> => {
      const t = corpus.targets[i]!;
      if (opts.signal?.aborted) throw new AnatomyError('cancelled', 'Matrix run cancelled.');
      try {
        const r = await svc.analyze(t.target, { force: opts.force, signal: opts.signal });
        results[i] = rowFromSummary(r.summary, { family: t.family, author: t.author, listedBy: t.listedBy, packagePath: t.packageLabel ?? null, sourceAvailability: t.sourceAvailability });
      } catch (err) {
        const e = err as { code?: string; message?: string };
        if (e.code === 'cancelled') throw err;
        results[i] = rowFailed({ firmwareId: t.target.firmwareId, name: t.target.name, version: t.target.version, family: t.family, packagePath: t.packageLabel ?? null, listedBy: t.listedBy }, `${e.code ?? 'error'}: ${e.message ?? String(err)}`);
      }
      done++;
      opts.onProgress?.(done / Math.max(1, corpus.targets.length), `analysed ${t.target.name} ${t.target.version}`);
    };
    try {
      await Promise.all(pool.map(async (svc) => { for (let g = queue.shift(); g; g = queue.shift()) for (const i of g) await runOne(svc, i); }));
    } finally {
      for (const svc of pool.slice(1)) await svc.dispose();
    }
    const rows: MatrixRow[] = results.filter((r): r is MatrixRow => !!r);
    for (const t of corpus.targets) {
      (analysedNames.get(norm(t.target.name)) ?? analysedNames.set(norm(t.target.name), new Set()).get(norm(t.target.name))!).add(normV(t.target.version));
      for (const alias of t.aliases ?? []) (analysedNames.get(norm(alias)) ?? analysedNames.set(norm(alias), new Set()).get(norm(alias))!).add(normV(t.target.version));
    }
    // catalogue entries with nothing local: one row per firmware + version, merged across catalogues
    const pendingRows = new Map<string, MatrixRow>();
    for (const c of corpus.catalogRows) {
      const versions = analysedNames.get(norm(c.name));
      if (versions?.has(normV(c.version))) {
        for (const r of rows) if (norm(r.name) === norm(c.name) && normV(r.version) === normV(c.version) && !r.listedBy.includes(c.listedBy)) r.listedBy.push(c.listedBy);
        continue;
      }
      const k = `${norm(c.name)}@${normV(c.version)}`;
      const have = pendingRows.get(k);
      if (have) { if (!have.listedBy.includes(c.listedBy)) have.listedBy.push(c.listedBy); if (!have.licence && c.licence) have.licence = c.licence; continue; }
      const row = rowNotAnalysed(c);
      if (versions?.size) row.statusNote = `not analysed (not downloaded); another version is analysed: ${[...versions].join(', ')}`;
      pendingRows.set(k, row);
    }
    rows.push(...pendingRows.values());
    const matrix = finishMatrix(rows, corpus.corpus, opts.generator ?? '@fm1box/anatomy runMatrix', corpus.gaps, corpus.notes);
    const paths = { json: opts.jsonPath ?? this.matrixPaths().json, md: opts.markdownPath ?? this.matrixPaths().md };
    mkdirSync(dirname(paths.json), { recursive: true });
    mkdirSync(dirname(paths.md), { recursive: true });
    writeFileSync(paths.json, JSON.stringify(matrix, null, 1) + '\n');
    writeFileSync(paths.md, renderMatrixMarkdown(matrix));
    opts.onProgress?.(1, 'matrix written');
    return matrix;
  }
}

/** Create the anatomy service for a host (one worker thread, started on first use). */
export function createAnatomyService(host: HostServices, options: AnatomyServiceOptions = {}): AnatomyService {
  return new AnatomyService(host, options);
}

// ---------------------------------------------------------------------------------------------
// Corpus discovery for the matrix
// ---------------------------------------------------------------------------------------------

/** One local firmware (source tree and/or package) to analyse for the matrix. */
export interface MatrixTarget { target: AnalysisTarget; family: string; author?: string | null; listedBy?: string[]; packageLabel?: string | null; sourceAvailability?: MatrixRow['sourceAvailability']; aliases?: string[] }
/** Everything a matrix run covers: local targets and catalogue entries. */
export interface MatrixCorpus { targets: MatrixTarget[]; catalogRows: CatalogRowInput[]; corpus: FirmwareMatrix['corpus']; gaps: string[]; notes: string[] }

/** Source checkouts known to FM1box's discovery (docs/discovery/upstream-inventory.md). Versions are stated only where the inventory verified them. */
export const KNOWN_SOURCE_TREES: ReadonlyArray<{ dir: string; firmwareId: string; name: string; family: string; version: string; licence: string | null; author: string; packages?: string[]; aliases?: string[]; versionNote?: string }> = [
  { dir: 'upstream/m-vave__fm1_open', firmwareId: 'github:m-vave/fm1_open', name: 'FM1 Open (official open firmware)', family: 'M-VAVE official', version: 'V14', licence: 'GPL-3.0-only WITH FM1 SDK linking exception (app); proprietary engine library', author: 'M-VAVE', packages: ['firmware-sources/fm1-editor/official-open-V14/_extracted/_workbench_embedded/FM-1_8000014.fwsc'], aliases: ['Official Open'] },
  { dir: 'firmware-sources/fm1-editor/official-open-V12/_extracted', firmwareId: 'github:m-vave/fm1_open', name: 'FM1 Open (official open firmware)', family: 'M-VAVE official', version: 'V12', licence: 'GPL-3.0-only WITH FM1 SDK linking exception (app); proprietary engine library', author: 'M-VAVE', packages: ['firmware-sources/fm1-editor/official-open-V12/_extracted/_workbench_embedded/FM-1_8000012.fwsc'], aliases: ['Official Open'] },
  { dir: 'upstream/hugelton__Felucca', firmwareId: 'github:hugelton/Felucca', name: 'Felucca', family: 'Felucca', version: '1.8.4', licence: 'GPL-3.0-only', author: 'hugelton', packages: ['hub-samples/felucca-1.8.4/felucca-1.8.4.fwsc', 'firmware-sources/fm1-editor/felucca-v1.8.4/felucca-1.8.4.fwsc'] },
  { dir: 'upstream/hugelton__Felucca-Engines', firmwareId: 'github:hugelton/Felucca-Engines', name: 'Felucca-Engines', family: 'Felucca', version: 'checkout', licence: 'MIT', author: 'hugelton', versionNote: 'engine library, no release version' },
  { dir: 'upstream/hugelton__felucca-bsp', firmwareId: 'github:hugelton/felucca-bsp', name: 'felucca-bsp', family: 'Felucca', version: 'checkout', licence: 'MPL-2.0', author: 'hugelton', versionNote: 'board support package, no release version' },
  { dir: 'upstream/isod89__sloop-fm1', firmwareId: 'github:isod89/sloop-fm1', name: 'SLOOP', family: 'SLOOP', version: '2.8.5', licence: 'GPL-3.0-only', author: 'isod89', packages: ['hub-samples/sloop-2.8.5/sloop-2.8.5.fwsc', 'firmware-sources/fm1-editor/sloop-v2.8.5/sloop-2.8.5.fwsc', 'upstream/isod89__sloop-fm1/docs/firmware/sloop-2.8.5.fwsc'] },
  { dir: 'upstream/zvenson__dinghy', firmwareId: 'github:zvenson/dinghy', name: 'Dinghy', family: 'Dinghy', version: '0.6.1', licence: 'GPL-3.0-only', author: 'zvenson', packages: ['hub-samples/dinghy-0.6.1/dinghy-0.6.1.fwsc'] },
  { dir: 'upstream/MPASTEAU__FM-Stud1o-FM-1-Firmware', firmwareId: 'github:MPASTEAU/FM-Stud1o-FM-1-Firmware', name: 'FM Stud1o', family: 'FM Stud1o', version: 'checkout', licence: 'GPL-3.0', author: 'MPASTEAU', versionNote: 'no release published', aliases: ['FM-Stud1o', 'FM Studio'] },
  { dir: 'upstream/keremimo__melodee', firmwareId: 'github:keremimo/melodee', name: 'Melodee', family: 'Melodee', version: 'checkout', licence: 'GPL-3.0-only', author: 'keremimo', versionNote: 'version of the checkout not established; the 1.6.1 package is analysed separately' },
  { dir: 'upstream/illuminus5__skiff', firmwareId: 'github:illuminus5/skiff', name: 'Skiff', family: 'Skiff', version: 'checkout', licence: 'GPL-3.0-only', author: 'illuminus5', versionNote: 'version of the checkout not established; the 2.7.2 package is analysed separately' },
  { dir: 'upstream/charlesvestal__fm1-base', firmwareId: 'github:charlesvestal/fm1-base', name: 'fm1-base (platform + template)', family: 'fm1-base', version: 'checkout', licence: 'MPL-2.0', author: 'charlesvestal', versionNote: 'no releases' },
  { dir: 'upstream/Quixotic7__RemoteFM1', firmwareId: 'github:Quixotic7/RemoteFM1', name: 'RemoteFM1', family: 'RemoteFM1', version: '0.4.0', licence: 'MPL-2.0 (firmware); GPL-3.0-only (site, tools)', author: 'Quixotic7', packages: ['upstream/Quixotic7__RemoteFM1/web/installer/firmware/remote-0.4.0.fwsc'], aliases: ['Remote FM1'] },
  { dir: 'upstream/AL-255__FM-1-RE', firmwareId: 'github:AL-255/FM-1-RE', name: 'FM-1-RE (reverse-engineering notes)', family: 'Documentation', version: 'checkout', licence: 'WTFPL (notes)', author: 'AL-255' },
  { dir: 'upstream/fm1-dev__wiki', firmwareId: 'github:fm1-dev/wiki', name: 'fm1-dev wiki', family: 'Documentation', version: 'checkout', licence: 'CC BY-SA 4.0', author: 'fm1-dev' },
];

function findFwsc(root: string, out: string[] = [], depth = 0): string[] {
  if (depth > 9) return out;
  let names: string[];
  try { names = readdirSync(root); } catch { return out; }
  for (const n of names.sort()) {
    if (n === '.git' || n === 'node_modules') continue;
    const p = join(root, n);
    let st;
    try { st = statSync(p); } catch { continue; }
    if (st.isDirectory()) findFwsc(p, out, depth + 1);
    else if (/\.fwsc$/i.test(n) && st.size <= 4 * 1024 * 1024) out.push(p);
  }
  return out;
}

/**
 * Build the matrix corpus from a local vendor directory (git-ignored, untrusted) and the discovery snapshots:
 * every known source tree that exists, every distinct `.fwsc` under the vendor directory, and one catalogue row
 * for every entry of the three catalogues.
 */
export function discoverLocalCorpus(vendorRoot: string, discoveryDir: string): MatrixCorpus {
  const targets: MatrixTarget[] = [];
  const notes: string[] = [], gaps: string[] = [];
  const usedPackages = new Set<string>();
  const sha256 = (p: string): string => createHash('sha256').update(readFileSync(p)).digest('hex');
  const rel = (p: string): string => relative(vendorRoot, p).split(sep).join('/');

  // local path -> catalogue item (fm1-editor / m-vave snapshot carries the download inventory)
  const byLocalPath = new Map<string, { firmwareId: string; name: string; version: string; author: string | null; licence: string | null; sa: 'open' | 'closed' | 'unknown'; listedBy: string }>();
  const catalogs: FirmwareMatrix['corpus']['catalogs'] = [];
  const catalogRows: CatalogRowInput[] = [];
  const addRecords = (records: FirmwareRecord[], label: string): void => {
    for (const r of records) {
      const v = r.versions[0];
      catalogRows.push({ firmwareId: r.id, name: r.name, version: v?.version ?? '(no version listed)', family: r.name, author: r.author || null, listedBy: label, sourceAvailability: r.sourceAvailability, licence: r.license, linkOnly: r.linkOnly || !v || v.route.kind === 'none', note: !v ? 'not analysed (listed without any release: watch list / mention only)' : undefined });
      for (const older of r.versions.slice(1)) catalogRows.push({ firmwareId: r.id, name: r.name, version: older.version, family: r.name, author: r.author || null, listedBy: label, sourceAvailability: r.sourceAvailability, licence: r.license, linkOnly: r.linkOnly || older.route.kind === 'none' });
    }
  };
  const hubPath = join(discoveryDir, 'firmware-hub-catalog.json'), srcPath = join(discoveryDir, 'firmware-sources-catalog.json');
  if (existsSync(hubPath)) {
    const j = JSON.parse(readFileSync(hubPath, 'utf8')) as Record<string, unknown>;
    const cat = normalizeHubCatalog(j);
    addRecords(cat.records, SOURCE_LABEL['firmware-hub']);
    catalogs.push({ id: 'thefirmwarehub.com', entries: cat.records.length, fetchedAt: typeof j.fetchedAt === 'string' ? j.fetchedAt : null });
  } else gaps.push('The Firmware Hub catalogue snapshot is missing: its entries are not enumerated.');
  if (existsSync(srcPath)) {
    const j = JSON.parse(readFileSync(srcPath, 'utf8')) as { fetchedAt?: string; sources?: Array<{ id: string; items?: Array<Record<string, any>> }> };
    const s = normalizeSourcesSnapshot(j);
    addRecords(s.fm1Editor, SOURCE_LABEL['fm1-editor']);
    addRecords(s.mvave, SOURCE_LABEL['m-vave']);
    catalogs.push({ id: 'fm1-editor.com/firmware', entries: s.fm1Editor.length, fetchedAt: s.fetchedAt || null }, { id: 'm-vave.com/download', entries: s.mvave.length, fetchedAt: s.fetchedAt || null });
    for (const src of j.sources ?? []) {
      const prefix = src.id === 'm-vave' ? 'mvave' : 'editor';
      for (const it of src.items ?? []) {
        for (const v of (it.versions as Array<Record<string, any>> | undefined) ?? []) {
          const info = { firmwareId: `${prefix}:${String(it.id)}`, name: String(it.name ?? it.id), version: String(v.version ?? ''), author: typeof it.author === 'string' ? it.author : null, licence: typeof it.license === 'string' ? it.license : null, sa: (it.sourceAvailability === 'open' || it.sourceAvailability === 'closed' ? it.sourceAvailability : 'unknown') as 'open' | 'closed' | 'unknown', listedBy: src.id === 'm-vave' ? SOURCE_LABEL['m-vave'] : SOURCE_LABEL['fm1-editor'] };
          for (const lp of [v.localPath, v.embeddedFirmware?.localPath]) if (typeof lp === 'string' && /\.fwsc$/i.test(lp)) byLocalPath.set(lp.replace(/^vendor\//, ''), info);
        }
      }
    }
  } else gaps.push('The fm1-editor.com / m-vave.com snapshot is missing: their entries are not enumerated.');

  // ---- source trees (with the package of the same version where one is local) -----------------
  let trees = 0;
  for (const t of KNOWN_SOURCE_TREES) {
    const dir = join(vendorRoot, t.dir);
    if (!existsSync(dir)) { gaps.push(`Source tree ${t.dir} is not present locally: ${t.name} ${t.version} source is not analysed.`); continue; }
    trees++;
    const pkg = (t.packages ?? []).map((p) => join(vendorRoot, p)).find((p) => existsSync(p)) ?? null;
    const pkgSha = pkg ? sha256(pkg) : null;
    if (pkgSha) usedPackages.add(pkgSha);
    for (const p of t.packages ?? []) { const full = join(vendorRoot, p); if (existsSync(full)) usedPackages.add(sha256(full)); }
    if (t.versionNote) notes.push(`${t.name}: ${t.versionNote}.`);
    targets.push({
      target: { firmwareId: t.firmwareId, name: t.name, version: t.version, sourceDir: dir, packagePath: pkg, license: t.licence, origin: `vendor/${t.dir}`, family: t.family, sourceAvailability: 'open' },
      family: t.family, author: t.author, listedBy: [], packageLabel: pkg ? `vendor/${rel(pkg)}` : null, sourceAvailability: /fm1_open/.test(t.firmwareId) ? 'partial' : 'open', aliases: t.aliases,
    });
  }

  // ---- every other package --------------------------------------------------------------------
  let packages = usedPackages.size;
  const seen = new Set<string>(usedPackages);
  for (const file of findFwsc(vendorRoot)) {
    const digest = sha256(file);
    if (seen.has(digest)) continue;
    seen.add(digest);
    packages++;
    const r = rel(file);
    const cat = byLocalPath.get(r);
    let identity: string | null = null;
    try { identity = readFwscIdentity(new Uint8Array(readFileSync(file))); } catch { identity = null; }
    // a bootloader update package carries a stock-looking identity (FM-1_099): it is not a stock firmware release
    const bootloader = /u-?boot|bootloader/i.test(basename(file));
    const stock = identity && !bootloader ? /^FM-1_0(\d\d)$/.exec(identity) : null;
    const open = identity ? /^FM-1_8(\d{6})$/.exec(identity) : null;
    const dirName = basename(dirname(file));
    const fromFile = /^(.*?)[-_]v?(\d[\w.]*?)(?:[-_](?:[a-z0-9]+))*\.fwsc$/i.exec(basename(file));
    let t: MatrixTarget;
    if (stock) t = { target: { firmwareId: 'mvave:fm-1-stock-firmware', name: 'FM-1 stock firmware', version: `V${stock[1]}`, packagePath: file, license: null, origin: `vendor/${r}`, family: 'M-VAVE official', sourceAvailability: 'closed' }, family: 'M-VAVE official', author: 'M-VAVE', listedBy: [], packageLabel: `vendor/${r}`, sourceAvailability: 'closed', aliases: ['FM-1 (PC Firmware)', 'FM-1'] };
    else if (open) t = { target: { firmwareId: 'github:m-vave/fm1_open', name: 'FM1 Open (official open firmware)', version: `V${Number(open[1])}`, packagePath: file, license: 'GPL-3.0-only WITH FM1 SDK linking exception (app); proprietary engine library', origin: `vendor/${r}`, family: 'M-VAVE official', sourceAvailability: 'open' }, family: 'M-VAVE official', author: 'M-VAVE', listedBy: [], packageLabel: `vendor/${r}`, sourceAvailability: 'partial', aliases: ['Official Open'] };
    else if (cat) t = { target: { firmwareId: cat.firmwareId, name: cat.name, version: cat.version, packagePath: file, license: cat.licence, origin: `vendor/${r}`, family: cat.name, sourceAvailability: cat.sa }, family: cat.name, author: cat.author, listedBy: [cat.listedBy], packageLabel: `vendor/${r}`, sourceAvailability: cat.sa };
    else {
      const name = fromFile ? fromFile[1]! : basename(file, '.fwsc');
      const version = fromFile ? basename(file, '.fwsc').slice(name.length + 1).replace(/^v/, '') : /-v?(\d[\w.]*)$/.exec(dirName)?.[1] ?? 'unversioned';
      const tree = KNOWN_SOURCE_TREES.find((k) => file.startsWith(join(vendorRoot, k.dir) + sep));
      t = { target: { firmwareId: tree ? tree.firmwareId : `local:${digest.slice(0, 12)}`, name: tree && /^remote/.test(name) ? `RemoteFM1 (${name})` : name, version, packagePath: file, license: tree?.licence ?? null, origin: `vendor/${r}`, family: tree?.family ?? name, sourceAvailability: tree ? 'open' : 'unknown' }, family: tree?.family ?? name, author: tree?.author ?? null, listedBy: [], packageLabel: `vendor/${r}`, sourceAvailability: tree ? 'open' : 'unknown' };
    }
    targets.push(t);
  }
  // one row per firmware + version: a second distinct file with the same label gets its file name appended
  const ids = new Map<string, number>();
  for (const t of targets) {
    const k = `${t.target.firmwareId}@${t.target.version}`;
    const n = (ids.get(k) ?? 0) + 1;
    ids.set(k, n);
    if (n > 1 && t.target.packagePath) t.target.version = `${t.target.version} (${basename(t.target.packagePath, '.fwsc')}${n > 2 ? ` #${n}` : ''})`;
  }
  return { targets, catalogRows, corpus: { sourceTrees: trees, packages, catalogEntries: new Set(catalogRows.map((c) => c.firmwareId)).size, catalogs }, gaps, notes };
}

// ---------------------------------------------------------------------------------------------
// Tools
// ---------------------------------------------------------------------------------------------

const Ref = z.object({
  key: z.string().optional().describe('Analysis key from anatomy.status / anatomy.analyze'),
  firmwareId: z.string().optional().describe('Catalogue id (hub:…, editor:…, mvave:…, github:owner/repo, local:…)'),
  version: z.string().optional(),
});
const hexNumber = z.union([z.number().int().nonnegative(), z.string().regex(/^(0x)?[0-9a-fA-F]+$/)]).transform((v) => (typeof v === 'number' ? v : Number.parseInt(v.replace(/^0x/i, ''), 16)));

const ProbeSchema = z.object({
  probeId: z.string().optional(), booted: z.boolean(), halted: z.boolean().optional(), audioFrames: z.number().optional(), litPixels: z.number().optional(),
  unsupported: z.array(z.object({ what: z.string(), address: z.number().optional(), count: z.number().optional() })).optional(), notes: z.array(z.string()).optional(), emulator: z.string().optional(), ranAt: z.string().optional(),
});
const HotSchema = z.array(z.object({ addr: z.number(), count: z.number() }));
const ObservationSchema = z.object({
  traceId: z.string(), hot: HotSchema.optional(), emulator: z.string().optional(),
  profile: z.object({ instructions: z.number().optional(), insns: z.number().optional(), helpers: z.record(z.string(), z.number()).optional(), mem: z.record(z.string(), z.number()).optional() }).nullable().optional(),
  events: z.array(z.object({ event: z.string(), lcdChangedPixels: z.number().optional(), audioRmsBefore: z.number().optional(), audioRmsAfter: z.number().optional(), hot: HotSchema.optional() })).optional(),
});

function compactSummary(s: AnalysisSummary): Record<string, unknown> {
  return {
    key: s.key, firmwareId: s.firmwareId, name: s.name, version: s.version, analyzedAt: s.analyzedAt, world: s.world, licence: s.license, capabilityClass: s.capabilityClass,
    capabilities: s.capabilities.map((c) => ({ id: c.id, label: CAPABILITY_LABEL[c.id], status: c.status, confidence: c.confidence, evidence: c.evidence.slice(0, 3), missing: c.missing.slice(0, 3) })),
    source: s.source ? { files: s.source.files, sourceFiles: s.source.sourceFiles, functions: s.source.functions, callEdges: s.source.callEdges, approximateFunctions: s.source.approximateFunctions, spdx: s.source.spdx } : null,
    binary: s.binary ? { identity: s.binary.identity, crcOk: s.binary.crcOk, appBytes: s.binary.appBytes, entry: s.binary.entry, disassembler: s.binary.disassembler, reachedPct: s.binary.reachedPct, linearPct: s.binary.decodedPct, functions: s.binary.functions, namedFunctions: s.binary.namedFunctions, strings: s.binary.strings, assets: s.binary.assets } : null,
    entities: s.entities, ui: s.ui, cards: s.cards,
    findings: s.findings.map((f) => ({ id: f.id, severity: f.severity, area: f.area, message: f.message.length > 240 ? f.message.slice(0, 237) + '...' : f.message })),
    blockers: s.blockers, nextSteps: s.nextSteps,
  };
}

/** The anatomy.* tool definitions bound to a service. */
export function anatomyTools(service: AnatomyService): ToolDef[] {
  const wrap = async <T>(p: Promise<T>): Promise<T> => {
    try { return await p; } catch (err) {
      const e = err as { code?: string; message?: string; hint?: string };
      return fail(e.code ?? 'anatomy_error', e.message ?? String(err), { hint: e.hint, retryable: e.code === 'worker_crashed' });
    }
  };
  const key = (ref: z.infer<typeof Ref>): Promise<string> => {
    if (!ref.key && !ref.firmwareId) fail('invalid_input', 'Pass `key` or `firmwareId`.', { hint: 'anatomy.status lists analysed firmware with their keys.' });
    return wrap(service.resolveKey(ref));
  };
  const q = <T>(method: string, args: unknown[]): Promise<T> => wrap(service.call<T>(method, args));
  const read = ['fs.read'] as const;

  return [
    defineTool({
      name: 'anatomy.analyze', family: 'anatomy', version: '1.0.0', permissions: ['exec', 'fs.read'], timeoutMs: 15 * 60_000,
      description: 'Dissect one firmware version: source tree and/or package → file inventory, call graph, disassembly, semantic entities, knowledge cards. Incremental (unchanged files are not re-scanned). Returns a compact summary; drill down with anatomy.entities / anatomy.search.',
      input: z.object({
        firmwareId: z.string().min(1), version: z.string().default(''), name: z.string().optional(),
        sourceDir: z.string().optional().describe('Source checkout directory'), packagePath: z.string().optional().describe('.fwsc package, raw flash image or raw app image'),
        mapPath: z.string().optional().describe('Linker map of exactly this build (enables verified function names)'),
        license: z.string().nullable().optional(), family: z.string().optional(), sourceAvailability: z.enum(['open', 'closed', 'unknown']).optional(),
        emuProbe: ProbeSchema.nullable().optional().describe('Result of twin.compat for this package'), observations: z.array(ObservationSchema).optional(), force: z.boolean().default(false),
      }),
      summarize: (i) => `Analyse firmware ${i.name ?? i.firmwareId} ${i.version}`,
      handler: async (i, ctx) => {
        let target: AnalysisTarget | null = null;
        if (!i.sourceDir && !i.packagePath) {
          target = service.options.resolveFirmware ? await service.options.resolveFirmware(i.firmwareId, i.version || undefined) : null;
          if (!target || (!target.sourceDir && !target.packagePath)) fail('nothing_to_analyse', `Nothing local for "${i.firmwareId}"${i.version ? ` ${i.version}` : ''}: no downloaded package and no imported source.`, { hint: 'Download or import it in the Firmware Hub (hub.download / hub.import), or pass sourceDir / packagePath.' });
        }
        const t: AnalysisTarget = { ...(target ?? { firmwareId: i.firmwareId, name: i.name ?? i.firmwareId, version: i.version }), ...(i.sourceDir ? { sourceDir: i.sourceDir } : {}), ...(i.packagePath ? { packagePath: i.packagePath } : {}), ...(i.mapPath ? { mapPath: i.mapPath } : {}), ...(i.name ? { name: i.name } : {}), ...(i.license !== undefined ? { license: i.license } : {}), ...(i.family ? { family: i.family } : {}), ...(i.sourceAvailability ? { sourceAvailability: i.sourceAvailability } : {}), emuProbe: i.emuProbe ?? target?.emuProbe ?? null };
        if (ctx.source !== 'user' && ctx.source !== 'system') for (const p of [i.sourceDir, i.packagePath, i.mapPath]) if (p && !service.pathAllowed(p)) fail('path_not_allowed', `"${p}" is outside the approved roots (firmware library, caches, open project).`, { hint: 'Import the firmware through the Hub, or ask the operator to run the analysis on that path.' });
        const r = await wrap(service.analyze(t, { force: i.force, observations: i.observations as RuntimeObservation[] | undefined, signal: ctx.signal, onProgress: (f, m) => ctx.progress(f, m) }));
        return { cached: r.cached, incremental: r.incremental ? { filesScanned: r.incremental.scanned, filesReused: r.incremental.reused, unitsReextracted: r.incremental.reextractedUnits, unitsReused: r.incremental.reusedUnits } : null, durationMs: r.summary.durationMs, summary: compactSummary(r.summary) };
      },
    }),
    defineTool({
      name: 'anatomy.status', family: 'anatomy', version: '1.0.0', permissions: [...read], readOnly: true,
      description: 'Analysed firmware (keys, world, capability class), whether an analysis is running, and whether the disassembler module is present.',
      input: z.object({ firmwareId: z.string().optional() }),
      handler: async (i) => {
        const all = await q<IndexEntry[]>('list', []);
        const st = service.status();
        return { ...st, analyses: all.filter((e) => !i.firmwareId || e.firmwareId === i.firmwareId).map((e) => ({ key: e.key, firmwareId: e.firmwareId, name: e.name, version: e.version, analyzedAt: e.analyzedAt, world: e.world, hasSource: e.hasSource, hasBinary: e.hasBinary, entities: e.entities, capabilityClass: e.capabilityClass })) };
      },
    }),
    defineTool({
      name: 'anatomy.summary', family: 'anatomy', version: '1.0.0', permissions: [...read], readOnly: true,
      description: 'Compact summary of one analysis: the five capability findings with evidence, counts, findings, blockers and next steps.',
      input: Ref,
      handler: async (i) => compactSummary(await q<AnalysisSummary>('summary', [await key(i)])),
    }),
    defineTool({
      name: 'anatomy.entities', family: 'anatomy', version: '1.0.0', permissions: [...read], readOnly: true,
      description: `List semantic entities (paged). Kinds: ${ENTITY_KINDS.map((k) => k.id).join(', ')}. Confidence: verified-source, measured, observed, decompiled, inferred, unknown.`,
      input: Ref.extend({ kind: z.string().optional(), confidence: z.string().optional(), extractor: z.string().optional(), offset: z.number().int().min(0).default(0), limit: z.number().int().min(1).max(200).default(40) }),
      handler: async (i) => q('entities', [await key(i), { kind: i.kind, confidence: i.confidence, extractor: i.extractor, offset: i.offset, limit: i.limit }]),
    }),
    defineTool({
      name: 'anatomy.entity', family: 'anatomy', version: '1.0.0', permissions: [...read], readOnly: true,
      description: 'One entity in full: summary, parameters, evidence (source file:line ranges, binary address ranges, trace ids), confidence, extractor, open question and next step.',
      input: Ref.extend({ id: z.string().min(1) }),
      handler: async (i) => q('entity', [await key(i), i.id]),
    }),
    defineTool({
      name: 'anatomy.search', family: 'anatomy', version: '1.0.0', permissions: [...read], readOnly: true,
      description: 'Search the knowledge cards (≤120 words each) and, for a bare identifier, the symbol index of one analysis.',
      input: Ref.extend({ query: z.string().min(1), kind: z.string().optional(), confidence: z.string().optional(), limit: z.number().int().min(1).max(30).default(8) }),
      handler: async (i) => q('search', [await key(i), i.query, { kind: i.kind, confidence: i.confidence, limit: i.limit }]),
    }),
    defineTool({
      name: 'anatomy.source.read', family: 'anatomy', version: '1.0.0', permissions: [...read], readOnly: true,
      description: 'Read lines of a file of the analysed source tree (at most 400 lines / 48 kB per call). Not available for binary-only releases.',
      input: Ref.extend({ file: z.string().min(1), line: z.number().int().min(1).default(1), endLine: z.number().int().min(1).optional() }),
      handler: async (i) => q('sourceRead', [await key(i), i.file, i.line, i.endLine]),
    }),
    defineTool({
      name: 'anatomy.files', family: 'anatomy', version: '1.0.0', permissions: [...read], readOnly: true,
      description: 'File inventory of the analysed source tree: language, role, lines, licence header, third-party component.',
      input: Ref.extend({ role: z.string().optional(), language: z.string().optional(), offset: z.number().int().min(0).default(0), limit: z.number().int().min(1).max(500).default(100) }),
      handler: async (i) => q('files', [await key(i), { role: i.role, language: i.language, offset: i.offset, limit: i.limit }]),
    }),
    defineTool({
      name: 'anatomy.callers', family: 'anatomy', version: '1.0.0', permissions: [...read], readOnly: true,
      description: 'Functions that call a named function in the source call graph (name-based; the result says what can defeat it).',
      input: Ref.extend({ function: z.string().min(1), file: z.string().optional() }),
      handler: async (i) => q('callGraph', [await key(i), i.function, 'callers', i.file]),
    }),
    defineTool({
      name: 'anatomy.callees', family: 'anatomy', version: '1.0.0', permissions: [...read], readOnly: true,
      description: 'Functions a named function calls in the source call graph, plus macros invoked and names with no definition in the tree.',
      input: Ref.extend({ function: z.string().min(1), file: z.string().optional() }),
      handler: async (i) => q('callGraph', [await key(i), i.function, 'callees', i.file]),
    }),
    defineTool({
      name: 'anatomy.disassemble', family: 'anatomy', version: '1.0.0', permissions: [...read], readOnly: true,
      description: 'pi32v2 listing from an address (or a function label) of the analysed application image, with function labels, call targets, string references and cross-references. Disassembly only, no decompilation.',
      input: Ref.extend({ address: hexNumber.optional(), function: z.string().optional(), count: z.number().int().min(1).max(400).default(48) }),
      handler: async (i) => q('disassemble', [await key(i), { address: i.address, function: i.function, count: i.count }]),
    }),
    defineTool({
      name: 'anatomy.functions', family: 'anatomy', version: '1.0.0', permissions: [...read], readOnly: true,
      description: 'Functions found in the binary (paged): address, size, how the start was found (entry / call / pointer / prologue), calls, callers, name if any.',
      input: Ref.extend({ query: z.string().optional(), sort: z.enum(['address', 'size', 'callers']).default('address'), origin: z.enum(['entry', 'call', 'pointer', 'prologue']).optional(), named: z.boolean().optional(), offset: z.number().int().min(0).default(0), limit: z.number().int().min(1).max(300).default(40) }),
      handler: async (i) => q('functions', [await key(i), { query: i.query, sort: i.sort, origin: i.origin, named: i.named, offset: i.offset, limit: i.limit }]),
    }),
    defineTool({
      name: 'anatomy.strings', family: 'anatomy', version: '1.0.0', permissions: [...read], readOnly: true,
      description: 'ASCII strings of the firmware image (paged), with how many constant loads and pointer tables reference each.',
      input: Ref.extend({ query: z.string().optional(), referenced: z.boolean().optional(), offset: z.number().int().min(0).default(0), limit: z.number().int().min(1).max(500).default(60) }),
      handler: async (i) => q('strings', [await key(i), { query: i.query, referenced: i.referenced, offset: i.offset, limit: i.limit }]),
    }),
    defineTool({
      name: 'anatomy.regions', family: 'anatomy', version: '1.0.0', permissions: [...read], readOnly: true,
      description: 'Region map of the packaged flash image (boot head, directory, app area, storage) with flash offsets and CPU addresses, read from the image\'s own directory.',
      input: Ref,
      handler: async (i) => q('regions', [await key(i)]),
    }),
    defineTool({
      name: 'anatomy.assets', family: 'anatomy', version: '1.0.0', permissions: [...read], readOnly: true,
      description: 'Assets carved from the binary by heuristics (RGB565 images, fonts, wavetables, samples, lookup tables). Every hit is `inferred` and names its heuristic; previewPath is a PNG on disk.',
      input: Ref,
      handler: async (i) => q('assets', [await key(i)]),
    }),
    defineTool({
      name: 'anatomy.assetPreview', family: 'anatomy', version: '1.0.0', permissions: [...read], readOnly: true,
      description: 'PNG preview (base64) of one carved image-like asset, for display in the Anatomy panel. Every carved asset is a heuristic hit (inferred).',
      input: Ref.extend({ id: z.string().min(1) }),
      handler: async (i) => q('assetPreview', [await key(i), i.id]),
    }),
    defineTool({
      name: 'anatomy.compare', family: 'anatomy', version: '1.0.0', permissions: [...read], readOnly: true, timeoutMs: 120_000,
      description: 'Compare two analyses (two versions or two firmwares): entity-level differences, source-level function and file changes, binary function-level similarity (identical / changed / added / removed), strings, assets and layout.',
      input: z.object({ a: Ref, b: Ref }),
      handler: async (i) => q('compare', [await key(i.a), await key(i.b)]),
    }),
    defineTool({
      name: 'anatomy.observe', family: 'anatomy', version: '1.0.0', permissions: ['fs.write'], timeoutMs: 60_000,
      description: 'Attach runtime observations from the emulator (program-counter samples, the profile report, LCD / audio activity per input event) to an analysis: touched entities are marked observed.',
      input: Ref.extend({ observations: z.array(ObservationSchema).min(1) }),
      handler: async (i) => compactSummary(await q<AnalysisSummary>('observe', [await key(i), i.observations])),
    }),
    defineTool({
      name: 'anatomy.chunks', family: 'anatomy', version: '1.0.0', permissions: [...read], readOnly: true,
      description: 'Knowledge cards of one analysis as plain records {id, title, text, source, lineRange, confidence} for document indexing (paged).',
      input: Ref.extend({ offset: z.number().int().min(0).default(0), limit: z.number().int().min(1).max(1000).default(200) }),
      handler: async (i) => q('chunks', [await key(i), i.offset, i.limit]),
    }),
    defineTool({
      name: 'anatomy.matrix', family: 'anatomy', version: '1.0.0', permissions: ['exec', 'fs.read', 'fs.write'], timeoutMs: 60 * 60_000,
      description: 'Read the per-release capability matrix, or regenerate it by analysing every local firmware (source trees and packages) and enumerating every catalogue entry. Entries that are not downloaded are listed as not analysed.',
      input: z.object({ regenerate: z.boolean().default(false), vendorRoot: z.string().optional(), discoveryDir: z.string().optional(), status: z.string().optional(), family: z.string().optional(), offset: z.number().int().min(0).default(0), limit: z.number().int().min(1).max(500).default(60) }),
      summarize: (i) => (i.regenerate ? 'Regenerate the firmware capability matrix (analyses every local firmware)' : 'Read the firmware capability matrix'),
      handler: async (i, ctx) => {
        let m = service.readMatrix();
        if (i.regenerate) {
          if (!i.vendorRoot || !i.discoveryDir) fail('invalid_input', 'Regenerating needs `vendorRoot` (the local firmware corpus) and `discoveryDir` (the catalogue snapshots).', { hint: 'In a development checkout these are <repo>/vendor and <repo>/docs/discovery.' });
          if (ctx.source !== 'user' && ctx.source !== 'system' && (!service.pathAllowed(i.vendorRoot!) || !service.pathAllowed(i.discoveryDir!))) fail('path_not_allowed', 'The corpus paths are outside the approved roots.', { hint: 'Ask the operator to run the regeneration.' });
          const corpus = discoverLocalCorpus(i.vendorRoot!, i.discoveryDir!);
          m = await wrap(service.runMatrix(corpus, { signal: ctx.signal, onProgress: (f, msg) => ctx.progress(f, msg) }));
        }
        if (!m) return fail('not_found', 'No matrix has been generated yet.', { hint: 'Call anatomy.matrix with regenerate: true.' });
        let rows = m.rows;
        if (i.status) rows = rows.filter((r) => r.status === i.status || (i.status === 'not-analysed' && r.status.startsWith('not-analysed')));
        if (i.family) rows = rows.filter((r) => r.family.toLowerCase().includes(i.family!.toLowerCase()) || r.name.toLowerCase().includes(i.family!.toLowerCase()));
        return {
          generatedAt: m.generatedAt, totals: m.totals, corpus: m.corpus, gaps: m.gaps, paths: service.matrixPaths(), total: rows.length, offset: i.offset,
          rows: rows.slice(i.offset, i.offset + i.limit).map((r) => ({ id: r.id, name: r.name, version: r.version, family: r.family, status: r.status, statusNote: r.statusNote, key: r.analysisKey, source: r.sourceAnalysed ? 'analysed' : r.sourceAvailability, licence: r.licence, world: r.world, crcOk: r.package.crcOk, reachedPct: r.disassembly?.reachedPct ?? null, functions: r.disassembly?.functions ?? null, entities: r.entities?.total ?? null, byConfidence: r.entities?.byConfidence ?? null, capabilities: r.capabilities, emulation: r.emulation.result, listedBy: r.listedBy })),
        };
      },
    }),
    defineTool({
      name: 'anatomy.importToProject', family: 'anatomy', version: '1.0.0', permissions: ['project.write'], timeoutMs: 60_000,
      description: 'Map recognised entities of a source-available firmware into the open project: instruments (kind "source", with sourceRef and default presets), screen stubs and control mappings, each with provenance and licence. Binary-only firmware is refused with the reason. Returns what was and was not mapped.',
      input: Ref.extend({ instruments: z.boolean().default(true), screens: z.boolean().default(true), controls: z.boolean().default(true), entityIds: z.array(z.string()).optional(), role: z.enum(['base', 'donor']).default('donor'), dryRun: z.boolean().default(false) }),
      summarize: (i) => `Import instruments, screens and control map from ${i.firmwareId ?? i.key} into the project`,
      handler: async (i, ctx) => {
        service.host.requireProject();
        const r = await wrap(service.importToProject(await key(i), { instruments: i.instruments, screens: i.screens, controls: i.controls, entityIds: i.entityIds, role: i.role, dryRun: i.dryRun }, ctx));
        return { ...r, unmapped: r.unmapped.slice(0, 60), unmappedTotal: r.unmapped.length };
      },
    }),
    defineTool({
      name: 'anatomy.widgets', family: 'anatomy', version: '1.0.0', permissions: [...read], readOnly: true,
      description: 'Widget study (OP-10): the drawing primitives learned from the firmware, the drawing routines / name tables that use them, and — with screenId — every UI element of one screen (kind, geometry when constant, text, font, colours, bound state, controls, source line). Use the ids with anatomy.widgetToComponent.',
      input: Ref.extend({ screenId: z.string().optional(), query: z.string().optional().describe('Filter screens by routine name, file or drawn text'), withGeometry: z.boolean().optional(), offset: z.number().int().min(0).default(0), limit: z.number().int().min(1).max(300).default(40) }),
      handler: async (i) => {
        const r = await q<any>('widgets', [await key(i), { screenId: i.screenId, query: i.query, withGeometry: i.withGeometry, offset: i.offset, limit: i.limit }]);
        if (!r.screen) return r;
        // compact element records for small models; anatomy.widgetToComponent reads the full ones
        return { totals: r.totals, screen: { id: r.screen.id, name: r.screen.name, entityId: r.screen.entityId, routine: r.screen.routine, inputs: r.screen.inputs, bands: r.screen.bands, elements: r.screen.elements, withGeometry: r.screen.withGeometry, convertible: r.screen.convertible },
          items: r.screen.items.slice(0, 200).map((e: UiElement) => ({ id: e.id, kind: e.kind, primitive: e.primitive, line: e.call.line, geometry: e.geometry, geometryNote: e.geometryNote, text: e.text, textExpr: e.textExpr, font: e.font, fg: e.colors.fg ?? e.colors.fgExpr, bg: e.colors.bg ?? e.colors.bgExpr, bound: e.bound.map((b) => `${b.role}=${b.expr}`).slice(0, 4), repeated: e.repeated, widget: e.mapping.widget, confidence: e.confidence, geometryConfidence: e.geometryConfidence })), itemsTotal: r.screen.items.length };
      },
    }),
    defineTool({
      name: 'anatomy.widgetToComponent', family: 'anatomy', version: '1.0.0', permissions: ['project.write'], timeoutMs: 60_000,
      description: 'Copy studied UI elements of a firmware (one screen from anatomy.widgets, or element ids) into the open project as an editable component made of canvas widgets — never a flattened bitmap — with provenance (firmware, version, source lines), the original licence and the mapping confidence (inferred). addScreen also creates a screen with the widgets. Firmware without a stated licence needs acceptUnlicensed.',
      input: Ref.extend({ screenId: z.string().optional(), elementIds: z.array(z.string()).max(400).optional(), name: z.string().max(80).optional(), addScreen: z.boolean().default(false), acceptUnlicensed: z.boolean().default(false), dryRun: z.boolean().default(false) }),
      summarize: (i) => `Copy firmware widgets (${i.screenId ?? `${i.elementIds?.length ?? 0} elements`}) into the project as a component`,
      handler: async (i, ctx) => {
        service.host.requireProject();
        if (!i.screenId && !i.elementIds?.length) fail('invalid_input', 'Pass screenId or elementIds.', { hint: 'anatomy.widgets lists screens and their element ids.' });
        return wrap(service.widgetToComponent(await key(i), { screenId: i.screenId, elementIds: i.elementIds }, { name: i.name, addScreen: i.addScreen, acceptUnlicensed: i.acceptUnlicensed, dryRun: i.dryRun }, ctx));
      },
    }),
    defineTool({
      name: 'anatomy.ghidra.status', family: 'anatomy', version: '1.0.0', permissions: [...read], readOnly: true,
      description: 'Whether an optional, user-provided Ghidra + JDK + pi32v2 language module is usable for decompilation, with remediation when not.',
      input: z.object({}),
      handler: () => service.ghidraStatus(),
    }),
    defineTool({
      name: 'anatomy.ghidra.run', family: 'anatomy', version: '1.0.0', permissions: ['exec', 'fs.read', 'fs.write'], timeoutMs: 45 * 60_000,
      description: 'Run Ghidra headless on the analysed application image and export functions, cross-references and decompiled C as JSON. Fails with code "unavailable" and remediation when Ghidra is not installed.',
      input: Ref.extend({ maxFunctions: z.number().int().min(1).max(20000).default(4000) }),
      summarize: (i) => `Run Ghidra headless on ${i.firmwareId ?? i.key}`,
      handler: async (i, ctx) => {
        const st = service.ghidraStatus();
        if (!st.available) fail('unavailable', `Ghidra decompilation is unavailable: ${st.problems.join(' ')}`, { hint: GHIDRA_REMEDIATION, retryable: false, details: { blocker: st.blocker } });
        return wrap(service.ghidraRun({ key: await key(i) }, { maxFunctions: i.maxFunctions, signal: ctx.signal }));
      },
    }),
  ];
}

/** Register the anatomy.* tools in a registry. */
export function registerAnatomyTools(registry: ToolRegistry, service: AnatomyService): void {
  registry.registerAll(anatomyTools(service), '@fm1box/anatomy');
}

/** Turn a Hub library record into an analysis target (the newest version with something local). */
export function targetFromHubRecord(rec: FirmwareRecord, libraryRoot: string, version?: string): AnalysisTarget | null {
  const v = (version ? rec.versions.find((x) => x.version === version || x.tag === version) : undefined) ?? rec.versions.find((x) => x.package || x.sourcePath) ?? null;
  if (!v || (!v.package && !v.sourcePath)) return null;
  return {
    firmwareId: rec.id, name: rec.name, version: v.version, sourceDir: v.sourcePath ? join(libraryRoot, v.sourcePath) : null, packagePath: v.package ? join(libraryRoot, v.package.path) : null,
    license: rec.license, origin: rec.provenance.origin, url: rec.links.source ?? rec.links.site ?? null, revision: v.sourceRev, family: rec.name, sourceAvailability: rec.sourceAvailability,
  };
}

export { slugify as anatomySlug };

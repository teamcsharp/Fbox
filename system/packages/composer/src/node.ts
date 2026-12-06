/**
 * @fm1box/composer/node â€” main-process service and the composer.* tools.
 *
 * The composer reads analysed firmware through @fm1box/anatomy (the service when the app passes it, else the
 * anatomy.* tools), plans extractions with the pure planner, keeps the composition in project.settings.composer,
 * writes adapters and byte-identical copies into the project, builds through @fm1box/sdk and runs the result
 * through the Twin's tools. Third-party source is data: it is copied and compiled for the target or for the WASI
 * sandbox, never executed natively on the host.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { z } from 'zod';
import { inspectStarterProject } from './starters';
import { analyzeSourceTree, type Entity, type SourceContext, type SourceFileInput } from '@fm1box/anatomy';
import { instantiateInstrument } from '@fm1box/instruments';
import { cmd, getHardwareProfile, newId, type Command, type ControlMapping, type FirmwareRef, type Project, type Provenance } from '@fm1box/project-model';
import { defineTool, fail, type HostServices, type ToolContext, type ToolDef, type ToolRegistry } from '@fm1box/tools';
import { firmwareKind } from '@fm1box/sdk';
import { DEV_NATIVE_DIR, ToolchainManager, buildProject, locatePlatform } from '@fm1box/sdk/node';
import {
  COMPOSER_COPY_DIR, COMPOSER_SETTINGS_KEY, COMPOSER_SRC_DIR, ComposerSettings, readComposition,
  type CompositionAnalysis, type CompositionElement, type ExtractionPlan, type VerificationCheck,
} from './model.ts';
import { planExtraction, roleOfKind } from './extract.ts';
import { analyzeComposition, uniquePrefix } from './compose.ts';
import { STATE_BINDINGS, generateComposition, type GenerationReport } from './adapters.ts';
import { combineLicences, spdxOf } from './licence.ts';
import { feTablesHeader } from './fetables.ts';
import { DEV_SYSTEM_DIR, findZig } from './verify.ts';
import { runVerification } from './verify-run.ts';

/** One analysis of the anatomy cache index (the fields the composer reads). */
export interface IndexEntry { key: string; firmwareId: string; name: string; version: string; world: string; hasSource: boolean; hasBinary: boolean; capabilityClass: string; sourceRoot: string | null; packagePath: string | null }

/** What the composer needs of the anatomy service (the app passes its AnatomyService). */
export interface AnatomyLike {
  list(): Promise<IndexEntry[]>;
  call<T>(method: string, args: unknown[]): Promise<T>;
}

/** Options of {@link registerComposerTools}. */
export interface ComposerOptions {
  /** The anatomy service: source roots are read directly. Without it the composer reads trees through anatomy.* tools. */
  anatomy?: AnatomyLike | null;
  /** Toolchain manager for component harness builds and zig (default: one over the same roots as the SDK's). */
  toolchains?: ToolchainManager | null;
  /** Explicit zig executable for the WASI component tests. */
  zigPath?: string | null;
  /** packages/sdk/native (to check for the CR-SDK-COMPOSER-1 hooks). */
  sdkNativeDir?: string;
  env?: NodeJS.ProcessEnv;
}

/** Compact firmware summary the composer works with. */
export interface FirmwareInfo { key: string; firmwareId: string; name: string; version: string; licence: string | null; world: string; revision: string | null; hasSource: boolean; hasBinary: boolean; packagePath: string | null; capabilityClass: string }

interface Tree { info: FirmwareInfo; root: string | null; ctx: SourceContext; texts: Map<string, string>; docs: Array<{ path: string; text: string }> }

const SKIP_DIRS = new Set(['.git', 'node_modules', '.venv', '__pycache__', 'target', '.cache', '.idea', '.vscode']);
const TEXT_FOR_PLAN = /\.(c|h|cc|cpp|hpp|inc|inl|S|s|py|sh|mjs|js|ts|md|txt)$|(^|\/)(LICENSE|LICENCE|COPYING|NOTICE)[^/]*$/i;
const sha256 = (b: Uint8Array | string): string => createHash('sha256').update(b).digest('hex');

/** The composer service: plans, composition, generation, copying, reimplementation and verification. */
export class ComposerService {
  readonly host: HostServices;
  readonly registry: ToolRegistry;
  readonly options: ComposerOptions;
  private trees = new Map<string, Tree>();
  private plans = new Map<string, ExtractionPlan>();
  private toolchainManager: ToolchainManager | null = null;

  constructor(registry: ToolRegistry, host: HostServices, options: ComposerOptions = {}) {
    this.registry = registry;
    this.host = host;
    this.options = options;
  }

  // ---- tool plumbing ------------------------------------------------------------------------------------
  /** Invoke another tool as the system and unwrap it; failures become composer failures with the original code. */
  async tool<T>(name: string, input: unknown, ctx?: Pick<ToolContext, 'signal'>): Promise<T> {
    if (!this.registry.has(name)) fail('tool_unavailable', `${name} is not available in this installation.`, { hint: 'The package that provides it is not wired into the app yet.' });
    const r = await this.registry.invoke<T>(name, input, { source: 'system', signal: ctx?.signal });
    if (!r.ok) fail(r.error.code, `${name}: ${r.error.message}`, { hint: r.error.hint, details: r.error.details });
    return r.data;
  }
  /** Is a tool registered (another package wired into this installation)? */
  has(name: string): boolean { return this.registry.has(name); }

  // ---- analyses ------------------------------------------------------------------------------------------
  /** Analysed firmware (anatomy), newest first per firmware. */
  async analyses(): Promise<FirmwareInfo[]> {
    if (this.options.anatomy) {
      const list = await this.options.anatomy.list();
      const out: FirmwareInfo[] = [];
      for (const e of list) out.push({ key: e.key, firmwareId: e.firmwareId, name: e.name, version: e.version, licence: null, world: e.world, revision: null, hasSource: e.hasSource, hasBinary: e.hasBinary, packagePath: e.packagePath, capabilityClass: e.capabilityClass });
      return out;
    }
    const st = await this.tool<{ analyses: Array<{ key: string; firmwareId: string; name: string; version: string; world: string; hasSource: boolean; hasBinary: boolean; capabilityClass: string }> }>('anatomy.status', {});
    return st.analyses.map((e) => ({ ...e, licence: null, revision: null, packagePath: null }));
  }

  /** Full information of one analysis (licence, world, revision, package). */
  async info(key: string): Promise<FirmwareInfo> {
    if (this.options.anatomy) {
      const s = await this.options.anatomy.call<{ firmwareId: string; name: string; version: string; license: string | null; world: string; revision: string | null; hasSource: boolean; hasBinary: boolean; capabilityClass: string }>('summary', [key]);
      const e = (await this.options.anatomy.list()).find((x) => x.key === key);
      return { key, firmwareId: s.firmwareId, name: s.name, version: s.version, licence: s.license, world: s.world, revision: s.revision, hasSource: s.hasSource, hasBinary: s.hasBinary, packagePath: e?.packagePath ?? null, capabilityClass: s.capabilityClass };
    }
    const s = await this.tool<{ firmwareId: string; name: string; version: string; licence: string | null; world: string; capabilityClass: string; source: unknown; binary: unknown }>('anatomy.summary', { key });
    return { key, firmwareId: s.firmwareId, name: s.name, version: s.version, licence: s.licence, world: s.world, revision: null, hasSource: !!s.source, hasBinary: !!s.binary, packagePath: null, capabilityClass: s.capabilityClass };
  }

  /** Resolve an analysis key from a key or a firmware id (+ version). */
  async resolveKey(ref: { key?: string; firmwareId?: string; version?: string }): Promise<string> {
    if (ref.key) return ref.key;
    if (!ref.firmwareId) fail('invalid_input', 'Pass key or firmwareId.', { hint: 'composer.status lists analysed firmware.' });
    const hits = (await this.analyses()).filter((a) => a.firmwareId === ref.firmwareId && (!ref.version || a.version === ref.version));
    if (!hits.length) fail('not_analysed', `${ref.firmwareId}${ref.version ? ` ${ref.version}` : ''} has not been analysed.`, { hint: 'Run anatomy.analyze on it first (Anatomy panel or Firmware Workbench).' });
    return hits[hits.length - 1]!.key;
  }

  /** One anatomy entity in full. */
  async entity(key: string, id: string): Promise<Entity> {
    return this.options.anatomy ? this.options.anatomy.call<Entity>('entity', [key, id]) : this.tool<Entity>('anatomy.entity', { key, id });
  }

  /** Compact anatomy entity rows of one analysis (optionally one kind). */
  async entities(key: string, kind?: string): Promise<Array<{ id: string; kind: string; name: string; confidence: string; where: string | null }>> {
    const r = this.options.anatomy
      ? await this.options.anatomy.call<{ items: Array<{ id: string; kind: string; name: string; confidence: string; where: string | null }> }>('entities', [key, { kind, limit: 500 }])
      : await this.tool<{ items: Array<{ id: string; kind: string; name: string; confidence: string; where: string | null }> }>('anatomy.entities', { key, kind, limit: 200 });
    return r.items;
  }

  /** Widget-study screens (drawing routines) of one analysis; empty when it has no study. */
  async widgetScreens(key: string): Promise<Array<{ id: string; name: string; entityId: string | null; elements: number; convertible: number; where: string }>> {
    try {
      const r = this.options.anatomy
        ? await this.options.anatomy.call<{ screens: Array<{ id: string; name: string; entityId: string | null; elements: number; convertible: number; where: string }> }>('widgets', [key, { limit: 300 }])
        : await this.tool<{ screens: Array<{ id: string; name: string; entityId: string | null; elements: number; convertible: number; where: string }> }>('anatomy.widgets', { key, limit: 300 });
      return r.screens ?? [];
    } catch { return []; }
  }

  // ---- source trees ----------------------------------------------------------------------------------------
  /** The analysed source tree of a firmware as anatomy's source model (cached per analysis key). */
  async tree(key: string, ctx?: Pick<ToolContext, 'signal'>): Promise<Tree> {
    const hit = this.trees.get(key);
    if (hit) return hit;
    const info = await this.info(key);
    const texts = new Map<string, string>();
    let root: string | null = null;
    const inputs: SourceFileInput[] = [];
    if (!info.hasSource) {
      const t: Tree = { info, root: null, ctx: analyzeSourceTree([]), texts, docs: [] };
      this.trees.set(key, t);
      return t;
    }
    if (this.options.anatomy) {
      root = (await this.options.anatomy.list()).find((e) => e.key === key)?.sourceRoot ?? null;
      if (!root || !existsSync(root)) fail('source_unavailable', `The source tree of ${info.name} ${info.version} is no longer at ${root ?? '(not recorded)'}.`, { hint: 'Analyse the firmware again.' });
      const walk = (rel: string): void => {
        let names: string[];
        try { names = readdirSync(join(root!, rel)); } catch { return; }
        for (const n of names.sort()) {
          const r = rel ? `${rel}/${n}` : n;
          let st;
          try { st = statSync(join(root!, r)); } catch { continue; }
          if (st.isDirectory()) { if (!SKIP_DIRS.has(n)) walk(r); continue; }
          if (!st.isFile() || inputs.length > 30000) continue;
          const full = join(root!, r);
          inputs.push({ path: r, bytes: st.size, hash: `${st.size}-${Math.floor(st.mtimeMs)}`, read: () => { let t = texts.get(r); if (t === undefined) { t = readFileSync(full, 'latin1'); texts.set(r, t); } return t; } });
        }
      };
      walk('');
    } else {
      // through the anatomy tools: list the files, read the text ones (paged by the tool's 400-line limit)
      const files: Array<{ path: string; bytes: number; language: string }> = [];
      for (let off = 0; ; off += 500) {
        const page = await this.tool<{ total: number; items: Array<{ path: string; bytes: number; language: string }> }>('anatomy.files', { key, offset: off, limit: 500 }, ctx);
        files.push(...page.items);
        if (off + 500 >= page.total) break;
      }
      for (const f of files) {
        if (!TEXT_FOR_PLAN.test(f.path) || f.bytes > 3 * 1024 * 1024) { inputs.push({ path: f.path, bytes: f.bytes, hash: `size-${f.bytes}`, read: () => '' }); continue; }
        const parts: string[] = [];
        for (let line = 1; ;) {
          const r = await this.tool<{ text: string; endLine: number; totalLines: number }>('anatomy.source.read', { key, file: f.path, line, endLine: line + 399 }, ctx);
          parts.push(r.text);
          if (r.endLine >= r.totalLines) break;
          line = r.endLine + 1;
        }
        const text = parts.join('\n');
        texts.set(f.path, text);
        inputs.push({ path: f.path, bytes: f.bytes, hash: sha256(text).slice(0, 24), read: () => text });
      }
    }
    const sctx = analyzeSourceTree(inputs);
    const docs = sctx.model.files.map((f, i) => ({ f, i })).filter((x) => x.f.role === 'licence' || /(^|\/)(LICENSING|CREDITS|NOTICE|THIRD_PARTY)[^/]*$/i.test(x.f.path)).slice(0, 20).map((x) => ({ path: x.f.path, text: sctx.readText(x.i) }));
    const t: Tree = { info, root, ctx: sctx, texts, docs };
    this.trees.set(key, t);
    return t;
  }

  /** Text of a file of an analysed tree. */
  async fileText(key: string, path: string): Promise<string> {
    const t = await this.tree(key);
    const i = t.ctx.fileIndex.get(path);
    if (i === undefined) fail('not_found', `${path} is not a file of ${t.info.name} ${t.info.version}.`);
    return t.ctx.readText(i);
  }
  /** Bytes of a file of an analysed tree (byte-identical copies need the raw bytes). */
  async fileBytes(key: string, path: string): Promise<Uint8Array> {
    const t = await this.tree(key);
    if (t.root) {
      const full = resolve(t.root, path);
      if (!full.startsWith(resolve(t.root) + sep)) fail('path_outside_tree', `${path} escapes the tree.`);
      return new Uint8Array(readFileSync(full));
    }
    return new Uint8Array(Buffer.from(await this.fileText(key, path), 'latin1'));
  }

  // ---- plans ---------------------------------------------------------------------------------------------
  /** Plan an analysed entity, widget screen, or explicit symbol:<name> source module. Symbol mode requires a real definition and retains inferred instrument classification; dependency closure and portability checks remain unchanged. */
  async plan(key: string, entityId: string, extraSeeds: string[] = [], ctx?: Pick<ToolContext, 'signal'>): Promise<ExtractionPlan> {
    const ck = `${key}#${entityId}#${[...extraSeeds].sort().join(',')}`;
    const hit = this.plans.get(ck);
    if (hit) return hit;
    const tree = await this.tree(key, ctx);
    let entity: Entity;
    let widgetScreenId: string | null = null;
    const screens = await this.widgetScreens(key);
    if (entityId.startsWith('widget:')) {
      const sid = entityId.slice(7);
      const sc = screens.find((s) => s.id === sid);
      if (!sc) fail('not_found', `No studied widget screen ${sid} in ${tree.info.name}.`, { hint: 'composer.elements lists them.' });
      const m = /^(.*):(\d+)-(\d+)$/.exec(sc.where);
      entity = { id: entityId, kind: 'screen', name: sc.name, summary: `Drawing routine ${sc.name} (${sc.elements} UI element(s), ${sc.convertible} convertible) from the widget study.`, confidence: 'inferred', world: tree.info.world as Entity['world'], extractor: 'composer.widget-study', evidence: m ? [{ type: 'source', file: m[1]!, line: Number(m[2]), endLine: Number(m[3]) }] : [], symbols: [sc.name] };
      widgetScreenId = sid;
    } else if(entityId.startsWith('symbol:')){
      const name=entityId.slice(7),symbol=tree.ctx?.model.symbols.find(symbol=>symbol.name===name&&(symbol.kind==='function'||symbol.kind==='global'));
      if(!symbol||!tree.ctx)fail('not_found',`No source definition for ${name}.`);
      const file=tree.ctx!.model.files[symbol!.file]!;
      entity={id:entityId,kind:'instrument',name,summary:`Source module selected by entry ${name}; review its dependencies before integration.`,confidence:'inferred',world:tree.info.world as Entity['world'],extractor:'composer.explicit-symbol',symbols:[name],evidence:[{type:'source',file:file.path,line:symbol!.line,endLine:symbol!.line}]};
    } else {
      entity = await this.entity(key, entityId);
      widgetScreenId = screens.find((s) => s.entityId === entityId || (entity.symbols ?? []).includes(s.name))?.id ?? null;
    }
    const plan = planExtraction({
      key, firmware: { id: tree.info.firmwareId, name: tree.info.name, version: tree.info.version, licence: tree.info.licence, world: tree.info.world, revision: tree.info.revision },
      ctx: tree.info.hasSource ? tree.ctx : null, entity, extraSeeds, docs: tree.docs, controls: getHardwareProfile(this.projectProfileId()).controls, widgetScreenId, hasPackage: tree.info.hasBinary,
    });
    this.plans.set(ck, plan);
    return plan;
  }

  private projectProfileId(): string { return this.host.getStore()?.project.hardwareProfileId ?? 'fm1'; }

  // ---- composition ----------------------------------------------------------------------------------------
  /** The composition of the open project; fails with `invalid_composition` when the stored one does not validate. */
  composition(): ComposerSettings {
    const p = this.host.requireProject();
    const { composition, problem } = readComposition(p.settings);
    if (problem) fail('invalid_composition', problem, { hint: 'Fix or remove project.settings.composer (it is replaced by the next composer.add).' });
    return composition;
  }
  /** Store the composition in project.settings.composer (one undoable command). */
  saveComposition(c: ComposerSettings, label: string, ctx?: Pick<ToolContext, 'source'>): void {
    const command = cmd.setSetting(COMPOSER_SETTINGS_KEY, ComposerSettings.parse(c));
    this.host.apply({ ...command, label }, ctx);
  }

  /** Plans of every element of the composition (failures recorded as missing plans). */
  async elementPlans(c: ComposerSettings, ctx?: Pick<ToolContext, 'signal'>): Promise<{ plans: Record<string, ExtractionPlan | undefined>; errors: Record<string, string> }> {
    const plans: Record<string, ExtractionPlan | undefined> = {};
    const errors: Record<string, string> = {};
    for (const e of c.elements) {
      try { plans[e.id] = await this.plan(e.analysisKey, e.entityId, (e.options.extraSeeds as string[] | undefined) ?? [], ctx); }
      catch (err) { errors[e.id] = (err as Error).message; }
    }
    return { plans, errors };
  }

  /** Project sources outside src/composer that implement fm1box_app.h. */
  appEntryFiles(): string[] {
    let dir: string;
    try { dir = this.host.requireProjectDir(); } catch { return []; }
    const out: string[] = [];
    const walk = (rel: string): void => {
      let names: string[] = [];
      try { names = readdirSync(join(dir, rel)); } catch { return; }
      for (const n of names) {
        const r = `${rel}/${n}`;
        if (r === COMPOSER_SRC_DIR) continue;
        const full = join(dir, r);
        if (statSync(full).isDirectory()) walk(r);
        else if (/\.c$/.test(n) && /\bvoid\s+fm1box_app_init\s*\(\s*void\s*\)\s*\{/.test(readFileSync(full, 'utf8'))) out.push(r);
      }
    };
    walk('src');
    return out;
  }

  /** packages/sdk/native: the option, FM1BOX_SDK_NATIVE_DIR, the bundled resources or the development checkout. */
  sdkNativeDir(): string | null {
    const env = this.options.env ?? process.env;
    const dirs = [this.options.sdkNativeDir, env.FM1BOX_SDK_NATIVE_DIR, join(this.host.resourcesDir, 'sdk', 'native'), DEV_NATIVE_DIR, join(DEV_SYSTEM_DIR, 'packages', 'sdk', 'native')].filter((d): d is string => !!d);
    return dirs.find((d) => existsSync(join(d, 'fm1box_hal_fm1.c'))) ?? null;
  }

  /** Does the SDK glue call the fm1box_ext_* hooks of CR-SDK-COMPOSER-1? */
  sdkHasExtHooks(): boolean {
    const d = this.sdkNativeDir();
    return !!d && existsSync(join(d, 'fm1box_main.c')) && /fm1box_ext_render/.test(readFileSync(join(d, 'fm1box_main.c'), 'utf8'));
  }

  /** Measured size of the platform + a minimal app (system/tests/results/build-template.json), when present. */
  platformBudget(): { appBytes: number; ramBytes: number; evidence: string } | null {
    for (const p of [join(DEV_SYSTEM_DIR, 'tests/results/build-template.json'), join(this.host.resourcesDir, 'sdk', 'build-template.json')]) {
      try {
        const j = JSON.parse(readFileSync(p, 'utf8')) as { measurement?: { appImageBytes?: number; staticRamBytes?: number }; firstBuild?: { package?: { appBytes?: number } } };
        const app = j.measurement?.appImageBytes ?? j.firstBuild?.package?.appBytes;
        if (app) return { appBytes: app, ramBytes: j.measurement?.staticRamBytes ?? 0, evidence: `${p.includes('tests') ? 'system/tests/results/build-template.json' : p} (template project: platform + a 6-voice sine app)` };
      } catch { /* not present */ }
    }
    return null;
  }

  /** composer.analyze: conflicts, control table, licences and budget of the open project's composition. */
  async analyze(ctx?: Pick<ToolContext, 'signal'>): Promise<CompositionAnalysis & { planErrors: Record<string, string> }> {
    const p = this.host.requireProject();
    const c = this.composition();
    const { plans, errors } = await this.elementPlans(c, ctx);
    const profile = getHardwareProfile(p.hardwareProfileId);
    const mode = firmwareKind(p) === 'designed' ? 'ext' : 'app';
    const a = analyzeComposition({ elements: c.elements, plans, resolutions: c.resolutions, controlMap: p.controlMap, profile, mode, appEntryFiles: this.appEntryFiles(), sdkHasExtHooks: this.sdkHasExtHooks(), platform: this.platformBudget() });
    return { ...a, planErrors: errors };
  }

  // ---- generation ------------------------------------------------------------------------------------------
  /** composer.generateAdapters: generate and write (or list, dryRun) every file of the composition; removes files it no longer generates. */
  async generate(opts: { mode?: 'auto' | 'app' | 'ext'; dryRun?: boolean }, ctx?: Pick<ToolContext, 'source' | 'signal'>): Promise<GenerationReport & { written: string[]; removed: string[]; digest: string }> {
    const p = this.host.requireProject();
    const c = this.composition();
    const { plans } = await this.elementPlans(c, ctx);
    const mode = opts.mode && opts.mode !== 'auto' ? opts.mode : firmwareKind(p) === 'designed' ? 'ext' : 'app';
    const sources = new Map<string, string>();
    const licenceFiles: Record<string, string[]> = {};
    for (const e of c.elements.filter((x) => x.mode === 'source')) {
      const plan = plans[e.id];
      if (!plan) continue;
      for (const f of [...plan.files.map((x) => x.path), ...plan.upstreamTests.map((t) => t.file)]) sources.set(`${plan.firmware.key}|${f}`, await this.fileText(plan.firmware.key, f));
      const tree = await this.tree(plan.firmware.key);
      licenceFiles[e.id] = tree.ctx.model.files.filter((f) => f.role === 'licence' && !f.path.includes('/') ).map((f) => f.path).slice(0, 6);
    }
    const report = generateComposition({ elements: c.elements, plans: plans as Record<string, ExtractionPlan>, controlMap: p.controlMap, controls: getHardwareProfile(p.hardwareProfileId).controls, mode, sources, licenceFiles, generatedAt: new Date().toISOString() });
    const digest = sha256(report.files.map((f) => `${f.path}\0${f.content ?? `${f.copy!.analysisKey}|${f.copy!.treePath}`}`).join('\n'));
    if (opts.dryRun) return { ...report, written: [], removed: [], digest };
    const dir = this.host.requireProjectDir();
    const written: string[] = [], removed: string[] = [];
    // remove what the composer generated before and no longer generates (only inside its own two folders)
    const keep = new Set(report.files.map((f) => f.path));
    for (const root of [COMPOSER_SRC_DIR, COMPOSER_COPY_DIR]) {
      const abs = join(dir, root);
      if (!existsSync(abs)) continue;
      const walk = (rel: string): void => {
        for (const n of readdirSync(join(dir, rel))) {
          const r = `${rel}/${n}`;
          if (statSync(join(dir, r)).isDirectory()) walk(r);
          else if (!keep.has(r)) { rmSync(join(dir, r), { force: true }); removed.push(r); }
        }
      };
      walk(root);
    }
    for (const f of report.files) {
      const out = this.host.resolveInProject(f.path);
      mkdirSync(dirname(out), { recursive: true });
      const bytes = f.content !== undefined ? Buffer.from(f.content, 'utf8') : Buffer.from(await this.fileBytes(f.copy!.analysisKey, f.copy!.treePath));
      let same = false;
      try { same = readFileSync(out).equals(bytes); } catch { /* new */ }
      if (!same) { writeFileSync(out, bytes); written.push(f.path); }
    }
    c.generated = { at: new Date().toISOString(), mode, files: report.files.map((f) => f.path), digest };
    this.saveComposition(c, 'Generate composer adapters', ctx);
    return { ...report, written, removed, digest };
  }

  // ---- copy into the project ----------------------------------------------------------------------------------
  /**
   * Copy elements into the project document: instruments (kind "source" with sourceRef), editable canvas components
   * (widget study), control mappings, firmware references, provenance and licences. Source files are written by
   * generate(); this records what the project now contains and where it came from.
   */
  async copyToProject(ids: string[] | undefined, ctx?: Pick<ToolContext, 'source' | 'signal'>): Promise<Record<string, unknown>> {
    const c = this.composition();
    const els = c.elements.filter((e) => !ids || ids.includes(e.id));
    if (!els.length) fail('not_found', 'No such element in the composition.', { hint: 'composer.status lists the elements.' });
    const done: Array<Record<string, unknown>> = [];
    for (const e of els) {
      const project = this.host.requireProject();
      const plan = await this.plan(e.analysisKey, e.entityId, (e.options.extraSeeds as string[] | undefined) ?? [], ctx);
      const ops: Command['ops'] = [];
      const prov: Provenance = { origin: `composer:${e.firmwareId}`, revision: plan.firmware.revision ?? undefined, path: plan.files.map((f) => `${f.path}${f.copy === 'ranges' ? `:${f.ranges.map((r) => r.join('-')).join(',')}` : ''}`).join('; ').slice(0, 900), license: plan.licences.pulledIn.map((x) => x.licence).join(' + ') || (e.licence ?? undefined), confidence: 'verified-source', note: `Extracted by the fBox Composer from ${e.firmwareName} ${e.version} (${plan.entity.id}); verdict ${plan.verdict}; copies in ${COMPOSER_COPY_DIR}/${e.id}/ with PROVENANCE.json.` };
      const out: Record<string, unknown> = { element: e.id, role: e.role, mode: e.mode };
      if (!project.firmware.some((f) => f.id === e.firmwareId)) {
        const ref: FirmwareRef = { id: e.firmwareId, name: `${e.firmwareName}`, version: e.version, role: 'donor', capability: plan.files.length ? 'full-source' : 'binary-only', provenance: { origin: `anatomy:${e.firmwareId}`, revision: plan.firmware.revision ?? undefined, license: plan.firmware.licence ?? undefined, confidence: 'verified-source', note: `Donor of composer element(s); analysis ${e.analysisKey}.` } };
        ops.push(...cmd.addFirmwareRef(project, ref).ops);
      }
      if (e.mode === 'source' && (e.role === 'instrument' || e.role === 'dsp' || e.role === 'effect')) {
        const insId = `ins_${e.id}`;
        const engine = plan.members.find((m) => m.reason === 'seed' && m.kind === 'global')?.name;
        ops.push({ op: 'set', path: ['instruments', insId], value: {
          id: insId, name: `${e.name} (${e.firmwareName})`, category: 'composer', kind: 'source',
          sourceRef: { firmwareId: e.firmwareId, symbol: engine, files: plan.files.filter((f) => f.copy === 'whole').map((f) => `${COMPOSER_COPY_DIR}/${e.id}/${f.path.slice(f.path.lastIndexOf('/') + 1)}`) },
          presets: [{ id: 'defaults', name: 'Defaults', values: Object.fromEntries(plan.provides.params.map((x) => [x.name, x.default])) }],
          screenIds: [], provenance: prov,
        } });
        out.instrument = insId;
        // the engine's own HOME knobs (engine_t .knob) -> encoder.2..5 (KNOB1..4)
        const knobs = await this.engineKnobs(plan);
        const profile = getHardwareProfile(project.hardwareProfileId);
        const maps: ControlMapping[] = [];
        knobs.forEach((k, i) => {
          const ctl = profile.controls.find((x) => x.type === 'encoder' && x.label === `KNOB${i + 1}`);
          if (!ctl || project.controlMap.some((m) => m.controlId === ctl.id && m.scope === '*')) return;
          maps.push({ id: newId('cm'), controlId: ctl.id, event: 'turn', scope: '*', action: { type: 'param.inc', ref: `${e.id}.${k}`, value: 1 } });
        });
        let cm = project;
        for (const m of maps) { ops.push(...cmd.addControlMapping(cm, m).ops); cm = { ...cm, controlMap: [...cm.controlMap, m] }; }
        out.controlMappings = maps.map((m) => `${m.controlId} turn -> ${m.action.ref}`);
      }
      if ((e.role === 'control-map' || plan.requires.controls.length) && e.role !== 'instrument') {
        const maps = this.controlMappingsFrom(plan, e, project);
        let cm = project;
        for (const m of maps.mappings) { ops.push(...cmd.addControlMapping(cm, m).ops); cm = { ...cm, controlMap: [...cm.controlMap, m] }; }
        out.controlMappings = maps.mappings.map((m) => `${m.controlId} ${m.event} -> ${m.action.type} ${m.action.ref} ${m.action.value ?? ''}`.trim());
        out.controlsNotMapped = maps.skipped;
      }
      if (e.role === 'animation') {
        // a page change of the original becomes an fBox motion; its timing is not in the source facts, so the
        // motion is an instant cut until the transition is measured in the emulator (said in its name)
        const motionId = `mo_${e.id}`;
        if (!project.motions[motionId]) ops.push(...cmd.putMotion({ id: motionId, name: `${e.name} (after ${e.firmwareName}; timing not measured)`.slice(0, 80), kind: 'none', direction: 'left', durationMs: 0, easing: 'linear', tracks: [] }).ops);
        out.motion = motionId;
        out.motionNote = 'instant cut: the original\'s transition timing is not derivable from source facts; measure it in the emulator (twin.input + twin.screenshot) and edit the motion';
      }
      // provenance + licences (one entry per element; replaced on a second copy)
      ops.push({ op: 'insert', path: ['provenance'], index: project.provenance.length, value: prov });
      if (ops.length) this.host.apply({ label: `Copy ${e.name} from ${e.firmwareName} into the project`, ops }, ctx);
      // screens / widgets: an editable canvas component through the widget study (separate undo step)
      if (e.role === 'screen' || e.role === 'widget') {
        out.component = await this.canvasComponent(e, plan, ctx);
      }
      done.push(out);
    }
    this.updateLicences(ctx);
    return { copied: done, licences: this.host.requireProject().licenses.filter((l) => l.scope.startsWith('composer')) };
  }

  /** KNOB1..4 parameter names of a Felucca engine_t (`.knob = {P_E.., â€¦}`), from the copied record. */
  private async engineKnobs(plan: ExtractionPlan): Promise<string[]> {
    const g = plan.members.find((m) => m.reason === 'seed' && m.kind === 'global');
    if (!g) return [];
    const text = (await this.fileText(plan.firmware.key, g.file)).split(/\r?\n/).slice(g.line - 1, g.endLine).join('\n');
    const m = /\.knob\s*=\s*\{([^}]*)\}/.exec(text);
    if (!m) return [];
    return m[1]!.split(',').map((s) => s.trim()).map((s) => /^P_E(\d)$/.exec(s)).filter((x): x is RegExpExecArray => !!x).map((x) => plan.provides.params[Number(x[1])]?.name ?? `E${x[1]}`);
  }

  /** Control mappings from the original's control handling (constants mapped by name; actions read from the code). */
  controlMappingsFrom(plan: ExtractionPlan, e: CompositionElement, project: Project): { mappings: ControlMapping[]; skipped: string[] } {
    const mappings: ControlMapping[] = [];
    const skipped: string[] = [];
    for (const c of plan.requires.controls) {
      if (!c.mappedTo) { skipped.push(`${c.control} (${c.where}): no FM-1 control of that name`); continue; }
      if (project.controlMap.some((m) => m.controlId === c.mappedTo) || mappings.some((m) => m.controlId === c.mappedTo)) { skipped.push(`${c.control} -> ${c.mappedTo}: already mapped`); continue; }
      // "set.oct = (uint8_t)(oct + 1)" / "x++" -> param.inc on the composer state the variable binds to
      const act = /(?:\b([A-Za-z_]\w*)\s*\.\s*)?\b([A-Za-z_]\w*)\s*=\s*[^;]*?\b\w+\s*([+-])\s*1\b|\b([A-Za-z_]\w*)\s*(\+\+|--)/.exec(c.action);
      const variable = act ? act[2] ?? act[4] : null;
      const sign = act ? (act[3] ?? (act[5] === '--' ? '-' : '+')) : '+';
      const bind = variable ? STATE_BINDINGS.find((s) => s.re.test(variable)) : null;
      if (!bind || !['octave', 'midi_ch', 'page', 'tempo_bpm10'].includes(bind.field)) { skipped.push(`${c.control} -> ${c.mappedTo}: "${c.action.slice(0, 60)}" is not a composer action`); continue; }
      mappings.push({ id: newId('cm'), controlId: c.mappedTo, event: 'press', scope: '*', action: { type: 'param.inc', ref: `composer.${bind.field}`, value: sign === '-' ? -1 : 1 } });
    }
    void e;
    return { mappings, skipped };
  }

  /** The element as an editable canvas component (anatomy.widgetToComponent over every studied routine it covers). */
  private async canvasComponent(e: CompositionElement, plan: ExtractionPlan, ctx?: Pick<ToolContext, 'signal'>): Promise<Record<string, unknown>> {
    if (!this.has('anatomy.widgetToComponent')) return { created: false, reason: 'anatomy.widgetToComponent is not available' };
    const routines = plan.members.filter((m) => m.reason === 'seed' && m.kind === 'function').map((m) => m.name);
    const screens = (await this.widgetScreens(e.analysisKey)).filter((s) => routines.includes(s.name) || s.id === e.widgetScreenId);
    if (!screens.length) return { created: false, reason: 'the widget study has no screen for these routines' };
    const elementIds: string[] = [];
    for (const s of screens) {
      const r = this.options.anatomy
        ? await this.options.anatomy.call<{ screen: { items: Array<{ id: string }> } | null }>('widgets', [e.analysisKey, { screenId: s.id }])
        : await this.tool<{ items?: Array<{ id: string }> }>('anatomy.widgets', { key: e.analysisKey, screenId: s.id, limit: 300 }, ctx).then((x) => ({ screen: { items: x.items ?? [] } }));
      elementIds.push(...(r.screen?.items ?? []).map((x) => x.id));
    }
    const r = await this.tool<{ componentId: string; widgets: number; positioned: number; stacked: number; licence: string; unmappedTotal: number }>('anatomy.widgetToComponent', { key: e.analysisKey, elementIds: elementIds.slice(0, 400), name: `${e.name} (${e.firmwareName})`.slice(0, 80) }, ctx);
    return { created: true, componentId: r.componentId, widgets: r.widgets, positioned: r.positioned, stacked: r.stacked, unmapped: r.unmappedTotal, licence: r.licence, routines: screens.map((s) => s.name) };
  }

  /** project.licenses: one entry per composer element, plus the platform and the result for the firmware. */
  updateLicences(ctx?: Pick<ToolContext, 'source'>): { result: string; conflicts: string[] } {
    const project = this.host.requireProject();
    const c = this.composition();
    const entries: Array<{ spdx: string; scope: string; text?: string }> = [];
    const items: Array<{ element: string; licence: string | null }> = [];
    for (const e of c.elements.filter((x) => x.mode === 'source')) {
      const plan = [...this.plans.values()].find((p) => p.firmware.key === e.analysisKey && p.entity.id === e.entityId);
      const pulled = plan?.licences.pulledIn ?? [{ licence: e.licence ?? 'none', files: [], family: 'unknown' as const }];
      for (const p of pulled) { entries.push({ spdx: spdxOf(p.licence === 'none' ? null : p.licence), scope: `composer/${e.id}: ${e.name} from ${e.firmwareName} ${e.version}${p.files.length ? ` (${p.files.length} file(s))` : ''}` }); items.push({ element: e.id, licence: p.licence === 'none' ? null : p.licence }); }
    }
    const combo = combineLicences(items);
    if (entries.length) entries.push({ spdx: combo.conflicts.length ? 'NOASSERTION' : spdxOf(combo.result.replace(/ \(whole firmware\)/, '')), scope: `composer: licence of the composed firmware â€” ${combo.result}`, text: [...combo.conflicts, ...combo.notes].join(' ') || undefined });
    const keep = project.licenses.filter((l) => !l.scope.startsWith('composer'));
    const next = [...keep, ...entries];
    if (JSON.stringify(next) !== JSON.stringify(project.licenses)) this.host.apply({ label: 'Update licences (composer)', ops: [{ op: 'set', path: ['licenses'], value: next }] }, ctx);
    return { result: combo.result, conflicts: combo.conflicts };
  }

  // ---- reimplementation ------------------------------------------------------------------------------------------
  /** composer.reimplement: an fBox-native replacement (DSP graph, canvas component, control map) instead of copied code. */
  async reimplement(id: string, ctx?: Pick<ToolContext, 'source' | 'signal'>): Promise<Record<string, unknown>> {
    const c = this.composition();
    const e = c.elements.find((x) => x.id === id) ?? fail('not_found', `No element ${id}.`);
    const plan = await this.plan(e.analysisKey, e.entityId, (e.options.extraSeeds as string[] | undefined) ?? [], ctx);
    const prop = plan.reimplementation;
    if (!prop || prop.kind === 'none') fail('no_reimplementation', `No fBox-native route reproduces ${e.name} (${plan.role}).`, { hint: plan.reasons.join(' ') });
    const project = this.host.requireProject();
    const prov: Provenance = { origin: 'fm1box-composer:reimplementation', license: undefined, confidence: 'inferred', note: `Independent fBox-native reimplementation approximating ${e.name} of ${e.firmwareName} ${e.version} (${plan.entity.id}); no code of the original is copied. Behaviour compared in the emulator by composer.verify.` };
    let created: Record<string, unknown>;
    if (prop.kind === 'dsp-graph') {
      const made = instantiateInstrument(prop.template!, project, { name: `${e.name} (native, after ${e.firmwareName})` });
      this.host.apply(cmd.addInstrument({ ...made.instrument, provenance: prov }, made.graph), ctx);
      created = { instrumentId: made.instrument.id, graphId: made.graph?.id ?? null, template: prop.template };
    } else if (prop.kind === 'canvas-component') {
      if (!prop.widgetScreenId) fail('no_widget_study', `${e.name} has no widget-study screen to rebuild from.`, { hint: 'Draw it in the canvas editor from an emulator screenshot (twin.screenshot).' });
      const r = await this.tool<{ componentId: string; widgets: number; licence: string }>('anatomy.widgetToComponent', { key: e.analysisKey, screenId: prop.widgetScreenId, name: `${e.name} (rebuilt)`.slice(0, 80), acceptUnlicensed: !plan.firmware.licence }, ctx);
      created = { componentId: r.componentId, widgets: r.widgets, note: 'canvas widgets, not code; geometry and text as the study read them (inferred)' };
    } else if (prop.kind === 'control-map') {
      const maps = this.controlMappingsFrom(plan, e, project);
      let cm = project;
      const ops: Command['ops'] = [];
      for (const m of maps.mappings) { ops.push(...cmd.addControlMapping(cm, m).ops); cm = { ...cm, controlMap: [...cm.controlMap, m] }; }
      if (ops.length) this.host.apply({ label: `Control map after ${e.name}`, ops }, ctx);
      created = { controlMappings: maps.mappings.length, skipped: maps.skipped };
    } else {
      created = { motion: 'create it with motion.create (slide / fade / wipe) and the timing measured in the emulator' };
    }
    const c2 = this.composition();
    const el = c2.elements.find((x) => x.id === id)!;
    el.mode = 'reimplement';
    el.options = { ...el.options, reimplementation: created };
    this.saveComposition(c2, `Reimplement ${e.name} natively`, ctx);
    this.updateLicences(ctx);
    return { element: id, kind: prop.kind, why: prop.why, created };
  }

  // ---- verification ----------------------------------------------------------------------------------------------------
  /** The toolchain manager (the option, else one over the same roots as the SDK's). */
  toolchains(): ToolchainManager {
    if (this.options.toolchains) return this.options.toolchains;
    if (!this.toolchainManager) {
      const env = this.options.env ?? process.env;
      const devRoot = join(DEV_SYSTEM_DIR, '.cache', 'toolchains');
      this.toolchainManager = new ToolchainManager({
        managedRoots: [this.host.cacheDir('toolchains'), ...(env.FM1BOX_TOOLCHAINS_DIR ? [env.FM1BOX_TOOLCHAINS_DIR] : []), ...(existsSync(devRoot) ? [devRoot] : [])],
        settingsFile: join(this.host.userDataDir, 'sdk', 'toolchains.json'),
        fetch: (url, init) => this.host.fetch(url, init, { purpose: 'download' }), env,
        log: (level, message) => this.host.log(level, 'composer.toolchain', message),
      });
    }
    return this.toolchainManager;
  }

  /** The zig executable for the WASI component tests, or null when it is not provisioned. */
  async zig(): Promise<string | null> {
    const env = this.options.env ?? process.env;
    let managed: string | null = null;
    try { managed = (await this.toolchains().status('zig-0.17.1')).root ?? null; } catch { managed = null; }
    return findZig([this.options.zigPath, env.FM1BOX_ZIG, managed, join(DEV_SYSTEM_DIR, '.cache', 'toolchains', 'zig-0.17.1')]);
  }

  /** composer.verify: component, integration and regression checks (see verify-run.ts). */
  async verify(opts: { ids?: string[]; elements?: string[]; levels?: Array<'component' | 'integration' | 'regression'>; record?: boolean; build?: boolean }, ctx: ToolContext): Promise<Record<string, unknown>> {
    return runVerification(this, opts, ctx);
  }

  /** composer.status: the composition, the last generation / verification and which services are available. */
  status(): Record<string, unknown> {
    const p = this.host.getStore()?.project ?? null;
    const c = p ? readComposition(p.settings).composition : null;
    return {
      project: p ? { id: p.id, name: p.name, kind: firmwareKind(p) } : null,
      elements: c?.elements.map((e) => ({ id: e.id, name: e.name, firmware: `${e.firmwareName} ${e.version}`, role: e.role, mode: e.mode, verdict: e.verdict, licence: e.licence, prefix: e.prefix })) ?? [],
      favourites: c?.favourites ?? [], resolutions: c?.resolutions.length ?? 0, generated: c?.generated ?? null, lastVerification: c?.lastVerification ?? null,
      services: {
        anatomy: this.options.anatomy ? 'service' : this.has('anatomy.status') ? 'tools' : 'not available',
        build: this.has('build.run') ? 'available' : 'not available (build.run is not registered)',
        twin: this.has('twin.open') && this.has('twin.renderAudio') ? 'available' : 'not available (twin.* tools are not registered: emulator checks are BLOCKED)',
        tests: this.has('tests.add') ? 'available' : 'not available (tests.add is not registered)',
        sdkExtHooks: this.sdkHasExtHooks() ? 'present' : 'absent (CR-SDK-COMPOSER-1): composition works in template projects only',
      },
    };
  }

  /** Text of the fe_tables.h the composer generates (for harnesses). */
  feTables(): string { return feTablesHeader(); }
}

// ---------------------------------------------------------------------------------------------
// Tools
// ---------------------------------------------------------------------------------------------

const Ref = { key: z.string().optional().describe('Analysis key (composer.status / anatomy.status)'), firmwareId: z.string().optional(), version: z.string().optional() };

function compactPlan(p: ExtractionPlan, full: boolean): Record<string, unknown> {
  if (full) return p as unknown as Record<string, unknown>;
  return {
    id: p.id, firmware: `${p.firmware.name} ${p.firmware.version}`, firmwareLicence: p.firmware.licence, entity: p.entity, role: p.role,
    verdict: p.verdict, reasons: p.reasons,
    closure: { definitions: p.members.length, functions: p.members.filter((m) => m.kind === 'function').length, globals: p.members.filter((m) => m.kind === 'global').length, types: p.members.filter((m) => m.kind === 'type').length, macros: p.members.filter((m) => m.kind === 'macro').length, seeds: p.members.filter((m) => m.reason === 'seed').map((m) => m.name).slice(0, 12) },
    files: p.files.map((f) => ({ path: f.path, copy: f.copy, ranges: f.copy === 'ranges' ? f.ranges.slice(0, 12).map((r) => `${r[0]}-${r[1]}`) : undefined, licence: f.licence, licenceEvidence: f.licenceEvidence })),
    requires: {
      host: p.requires.host.slice(0, 30).map((r) => ({ symbol: r.symbol, kind: r.kind, category: r.category, adapter: r.adapter, definedAt: r.definedAt })), hostTotal: p.requires.host.length,
      missingIncludes: p.requires.missingIncludes, state: p.requires.state, buildDefines: p.requires.buildDefines, buffers: p.requires.buffers.slice(0, 10), controls: p.requires.controls.slice(0, 12), storage: p.requires.storage.slice(0, 8), context: p.requires.context.slice(0, 8),
      hostCalls: p.requires.hostCalls.slice(0, 12).map((c) => `${c.caller} -> ${c.fn}(${c.args.join(', ')}) at ${c.where}${c.beforeLoop ? ' (before its loop)' : ''}`),
    },
    provides: { entry: p.provides.entry, functions: p.provides.functions.slice(0, 20), tables: p.provides.tables.slice(0, 20), params: p.provides.params.map((x) => `${x.name} ${x.min}..${x.max} (${x.default})`) },
    licences: p.licences, budget: p.budget, adapters: p.adapters.map((a) => ({ id: a.id, kind: a.kind, generated: a.generated, description: a.description.slice(0, 200) })),
    reimplementation: p.reimplementation, upstreamTests: p.upstreamTests, caveats: p.caveats, confidence: p.confidence,
  };
}

/** The composer.* tool definitions bound to a service. */
export function composerTools(s: ComposerService): ToolDef[] {
  const keyOf = (i: { key?: string; firmwareId?: string; version?: string }): Promise<string> => s.resolveKey(i);
  return [
    defineTool({
      name: 'composer.inspectStarter', family: 'composer', version: '1.0.0', readOnly: true, permissions: ['project.read'],
      description: 'Inspect the current starter project: editable widgets and bindings, DSP nodes, connections, parameters, hardware mappings and provenance. Includes edits since creation; no firmware equivalence is implied.',
      input: z.object({}),
      handler: () => inspectStarterProject(s.host.requireProject()),
    }),
    defineTool({
      name: 'composer.plan', family: 'composer', version: '1.0.0', readOnly: true, permissions: ['fs.read'], timeoutMs: 180_000,
      description: 'Extraction plan of one element of an analysed firmware (an anatomy entity id, "widget:<screen id>" of the widget study, or "symbol:<entry>" for an exact source definition): transitive closure (functions, types, globals, macros), what it needs from its host (APIs, state, init, interrupts, buffers, controls, storage, build defines), what it provides, the files / line ranges to copy, every licence it pulls in, a resource estimate and a portability verdict (portable / adaptable / reimplement / blocked) with reasons and the adapters it needs. full: true returns every member.',
      input: z.object({ ...Ref, entityId: z.string().min(1), extraSeeds: z.array(z.string()).max(40).default([]).describe('More symbols to extract together with the entity (e.g. the other routines of one page)'), full: z.boolean().default(false) }),
      handler: async (i, ctx) => compactPlan(await s.plan(await keyOf(i), i.entityId, i.extraSeeds, ctx), i.full),
    }),
    defineTool({
      name: 'composer.elements', family: 'composer', version: '1.0.0', readOnly: true, permissions: ['fs.read'], timeoutMs: 300_000,
      description: 'Extractable elements of one analysed firmware (instruments, DSP, effects, sequencers, MIDI, screens, transitions, control handlers, studied widget screens) with licence and, when verdicts is true, the portability verdict of each (computed from its extraction plan).',
      input: z.object({ ...Ref, kind: z.string().optional(), query: z.string().optional(), verdicts: z.boolean().default(true), offset: z.number().int().min(0).default(0), limit: z.number().int().min(1).max(80).default(40) }),
      handler: async (i, ctx) => {
        const key = await keyOf(i);
        const info = await s.info(key);
        const kinds = new Set(['instrument', 'dsp', 'effect', 'sequencer', 'midi', 'screen', 'transition', 'input', 'voice', 'storage']);
        let items = (await s.entities(key, i.kind)).filter((e) => kinds.has(e.kind) && e.confidence !== 'unknown').map((e) => ({ id: e.id, kind: e.kind, name: e.name, confidence: e.confidence, where: e.where, role: roleOfKind(e.kind) as string, widget: null as null | { elements: number; convertible: number } }));
        if (!i.kind || i.kind === 'widget' || i.kind === 'screen') for (const w of await s.widgetScreens(key)) if (w.convertible > 0) items.push({ id: `widget:${w.id}`, kind: 'widget', name: w.name, confidence: 'inferred', where: w.where, role: 'widget', widget: { elements: w.elements, convertible: w.convertible } });
        if (i.kind === 'widget') items = items.filter((x) => x.kind === 'widget');
        if (i.query) { const q = i.query.toLowerCase(); items = items.filter((x) => `${x.name} ${x.id} ${x.where ?? ''}`.toLowerCase().includes(q)); }
        const page = items.slice(i.offset, i.offset + i.limit);
        const out = [];
        for (const it of page) {
          let verdict: string | null = null, reason: string | null = null, licence: string | null = info.licence;
          if (i.verdicts) { try { const p = await s.plan(key, it.id, [], ctx); verdict = p.verdict; reason = p.reasons[0] ?? null; licence = p.licences.pulledIn.map((x) => x.licence).join(' + ') || info.licence; } catch (e) { verdict = null; reason = (e as Error).message; } }
          out.push({ ...it, licence, verdict, reason });
        }
        return { key, firmware: { id: info.firmwareId, name: info.name, version: info.version, licence: info.licence, world: info.world, hasSource: info.hasSource }, total: items.length, offset: i.offset, items: out };
      },
    }),
    defineTool({
      name: 'composer.add', family: 'composer', version: '1.0.0', permissions: ['project.write', 'fs.read'], timeoutMs: 180_000,
      description: 'Add an element of an analysed firmware to the project\'s composition (project.settings.composer): plans it, gives it an id and a C prefix, records its licence and verdict. mode: source (copy + adapter), canvas (editable widgets, screens only) or reimplement (fBox-native). Returns the element and its verdict.',
      input: z.object({ ...Ref, entityId: z.string().min(1), name: z.string().max(60).optional(), mode: z.enum(['source', 'canvas', 'reimplement']).optional(), extraSeeds: z.array(z.string()).max(40).default([]), options: z.record(z.string(), z.unknown()).default({}), id: z.string().regex(/^[a-z][a-z0-9_]{1,30}$/).optional() }),
      summarize: (i) => `Add ${i.entityId} of ${i.firmwareId ?? i.key} to the composition`,
      handler: async (i, ctx) => {
        const key = await keyOf(i);
        const plan = await s.plan(key, i.entityId, i.extraSeeds, ctx);
        const c = s.composition();
        if (c.elements.some((e) => e.analysisKey === key && e.entityId === i.entityId)) fail('duplicate', `${plan.entity.name} of ${plan.firmware.name} is already in the composition.`);
        const id = i.id ?? uniquePrefix(`${plan.firmware.name.slice(0, 8)}_${plan.entity.name}`, c.elements.map((e) => e.id)).slice(0, 30);
        if (c.elements.some((e) => e.id === id)) fail('duplicate', `An element ${id} exists.`);
        const mode = i.mode ?? (plan.verdict === 'reimplement' || plan.verdict === 'blocked' ? 'reimplement' : 'source');
        const el: CompositionElement = {
          id, firmwareId: plan.firmware.id, firmwareName: plan.firmware.name, version: plan.firmware.version, analysisKey: key, entityId: i.entityId,
          ...(plan.reimplementation?.widgetScreenId ? { widgetScreenId: plan.reimplementation.widgetScreenId } : {}),
          name: i.name ?? plan.entity.name, role: plan.role, mode, prefix: uniquePrefix(id.replace(/_/g, '').slice(0, 10), c.elements.map((e) => e.prefix)),
          licence: plan.licences.pulledIn.map((x) => x.licence).join(' + ') || plan.firmware.licence, verdict: plan.verdict,
          options: { ...(i.extraSeeds.length ? { extraSeeds: i.extraSeeds } : {}), ...i.options }, addedAt: new Date().toISOString(),
        };
        c.elements.push(el);
        if (!c.favourites.includes(plan.firmware.id)) c.favourites.push(plan.firmware.id);
        s.saveComposition(c, `Add ${el.name} (${plan.firmware.name}) to the composition`, ctx);
        return { element: el, verdict: plan.verdict, reasons: plan.reasons, adapters: plan.adapters.map((a) => `${a.id}${a.generated ? '' : ' (manual)'}`), licence: plan.licences.resultIfAdded };
      },
    }),
    defineTool({
      name: 'composer.remove', family: 'composer', version: '1.0.0', permissions: ['project.write'],
      description: 'Remove an element from the composition (its generated files go away at the next composer.generateAdapters; things already copied into the project stay until removed there).',
      input: z.object({ elementId: z.string() }),
      handler: (i, ctx) => {
        const c = s.composition();
        const idx = c.elements.findIndex((e) => e.id === i.elementId);
        if (idx < 0) fail('not_found', `No element ${i.elementId}.`, { hint: 'composer.status lists them.' });
        const [gone] = c.elements.splice(idx, 1);
        c.resolutions = c.resolutions.filter((r) => !r.conflictId.includes(i.elementId));
        s.saveComposition(c, `Remove ${gone!.name} from the composition`, ctx);
        return { removed: i.elementId, elements: c.elements.length };
      },
    }),
    defineTool({
      name: 'composer.setOptions', family: 'composer', version: '1.0.0', permissions: ['project.write'],
      description: 'Set options of a composition element (merged; null removes one): originalPackage (.fwsc of the original firmware for the regression checks), originalNote, preset, voices, gainShift, mixGain, defines {NAME: value}, extraSeeds.',
      input: z.object({ elementId: z.string(), options: z.record(z.string(), z.unknown()) }),
      handler: (i, ctx) => {
        const c = s.composition();
        const e = c.elements.find((x) => x.id === i.elementId) ?? fail('not_found', `No element ${i.elementId}.`, { hint: 'composer.status lists them.' });
        if (typeof i.options.originalPackage === 'string' && i.options.originalPackage && !existsSync(i.options.originalPackage as string)) fail('not_found', `No file at ${i.options.originalPackage}.`, { hint: 'Give the full path of a .fwsc package of the original firmware.' });
        const next: Record<string, unknown> = { ...e.options };
        for (const [k, v] of Object.entries(i.options)) { if (v === null) delete next[k]; else next[k] = v; }
        e.options = next;
        s.saveComposition(c, `Options of ${e.name}`, ctx);
        return { element: e.id, options: e.options };
      },
    }),
    defineTool({
      name: 'composer.favourite', family: 'composer', version: '1.0.0', permissions: ['project.write'],
      description: 'Put a firmware on (or take it off) the composer\'s favourites shelf.',
      input: z.object({ firmwareId: z.string().min(1), on: z.boolean().default(true) }),
      handler: (i, ctx) => {
        const c = s.composition();
        c.favourites = i.on ? [...new Set([...c.favourites, i.firmwareId])] : c.favourites.filter((f) => f !== i.firmwareId);
        s.saveComposition(c, i.on ? 'Add a favourite firmware' : 'Remove a favourite firmware', ctx);
        return { favourites: c.favourites };
      },
    }),
    defineTool({
      name: 'composer.analyze', family: 'composer', version: '1.0.0', readOnly: true, permissions: ['project.read', 'fs.read'], timeoutMs: 300_000,
      description: 'Analyse the composition: duplicate symbols (prefixing), two audio owners (mixer), two screen owners (pages), control assignments against the FM-1\'s 49 controls with conflicts and free controls, storage claims, app entry (template vs designed project), licence combination with conflicts, and the RAM / flash budget against the hardware profile. Each conflict lists one-click resolutions.',
      input: z.object({}),
      handler: async (_i, ctx) => {
        const a = await s.analyze(ctx);
        return { ...a, controls: a.controls.filter((r) => r.source !== 'host').slice(0, 60), hostKeys: a.controls.filter((r) => r.source === 'host').length, freeControls: a.freeControls };
      },
    }),
    defineTool({
      name: 'composer.resolve', family: 'composer', version: '1.0.0', permissions: ['project.write'],
      description: 'Apply a resolution to a conflict of composer.analyze: rename (element prefix), reassign (move a control mapping to another control), mixer, pages, scope, relocate, drop (remove the element / set a source file aside), accept.',
      input: z.object({ conflictId: z.string(), action: z.enum(['rename', 'reassign', 'mixer', 'relocate', 'drop', 'scope', 'pages', 'accept']), value: z.union([z.string(), z.number()]).optional() }),
      handler: async (i, ctx) => {
        const c = s.composition();
        const a = await s.analyze(ctx);
        const conflict = a.conflicts.find((x) => x.id === i.conflictId) ?? fail('not_found', `No conflict ${i.conflictId}.`, { hint: 'composer.analyze lists the current conflicts.' });
        const effects: string[] = [];
        if (i.action === 'rename' && typeof i.value === 'string' && /^prefix:/.test(conflict.id)) {
          const target = c.elements.find((e) => e.id === conflict.elements[conflict.elements.length - 1]);
          if (target) { target.prefix = i.value; effects.push(`${target.id} prefix -> ${i.value}`); }
        }
        if (i.action === 'reassign' && typeof i.value === 'string' && conflict.kind === 'control') {
          const project = s.host.requireProject();
          const [, controlId, event] = /^control:([^:]+):(.+)$/.exec(conflict.id) ?? [];
          const idx = project.controlMap.map((m, k) => ({ m, k })).filter((x) => x.m.controlId === controlId && x.m.event === event).pop()?.k;
          if (idx !== undefined) { s.host.apply({ label: `Reassign ${controlId} to ${i.value}`, ops: [{ op: 'set', path: ['controlMap', idx, 'controlId'], value: i.value }] }, ctx); effects.push(`control map entry moved ${controlId} -> ${i.value}`); }
          else effects.push('the competing assignment is not in the control map (copy the element\'s controls first): recorded only');
        }
        if (i.action === 'drop' && conflict.kind === 'app-entry' && typeof i.value === 'string') {
          const abs = s.host.resolveInProject(i.value);
          if (existsSync(abs)) { renameSync(abs, `${abs}.off`); effects.push(`${i.value} renamed to ${i.value}.off`); }
        } else if (i.action === 'drop' && conflict.elements.length) {
          const victim = typeof i.value === 'string' && c.elements.some((e) => e.id === i.value) ? conflict.elements.find((x) => x !== i.value) : conflict.elements[conflict.elements.length - 1];
          if (victim) { c.elements = c.elements.filter((e) => e.id !== victim); effects.push(`element ${victim} removed`); }
        }
        c.resolutions.push({ conflictId: i.conflictId, action: i.action, ...(i.value !== undefined ? { value: i.value } : {}), at: new Date().toISOString() });
        s.saveComposition(c, `Resolve ${conflict.kind}: ${i.action}`, ctx);
        return { conflict: conflict.id, action: i.action, effects };
      },
    }),
    defineTool({
      name: 'composer.generateAdapters', family: 'composer', version: '1.0.0', permissions: ['project.write', 'fs.read'], timeoutMs: 300_000,
      description: 'Generate the composition\'s C sources in the project: byte-identical copies + PROVENANCE.json + licence texts under composer/<element>/, one adapter unit per element under src/composer/<element>/ (host API shims, contract, namespacing) and the composer host src/composer/composer_app.c (fm1box_app.h for template projects; fm1box_ext_* hooks for designed projects, which need CR-SDK-COMPOSER-1). dryRun lists the files only.',
      input: z.object({ mode: z.enum(['auto', 'app', 'ext']).default('auto'), dryRun: z.boolean().default(false) }),
      summarize: (i) => (i.dryRun ? 'List the composer\'s generated files' : 'Write the composer adapters and copies into the project'),
      handler: async (i, ctx) => {
        const r = await s.generate({ mode: i.mode, dryRun: i.dryRun }, ctx);
        return { mode: r.mode, digest: r.digest, files: r.files.map((f) => `${f.kind}: ${f.path}`), written: r.written.length, removed: r.removed, elements: r.elements, controls: r.controls, notes: r.notes, problems: r.problems };
      },
    }),
    defineTool({
      name: 'composer.copyToProject', family: 'composer', version: '1.0.0', permissions: ['project.write', 'fs.read'], timeoutMs: 300_000,
      description: 'Copy composition elements into the project document with provenance and licence: instruments as kind "source" with sourceRef, screens / widgets as editable canvas components (widget study), control handlers and engine knobs as control-map entries, the donor firmware references; updates project.licenses (a licence conflict is reported). Source files are written by composer.generateAdapters.',
      input: z.object({ elementIds: z.array(z.string()).optional() }),
      summarize: (i) => `Copy ${i.elementIds?.join(', ') ?? 'every element'} into the project`,
      handler: (i, ctx) => s.copyToProject(i.elementIds, ctx),
    }),
    defineTool({
      name: 'composer.reimplement', family: 'composer', version: '1.0.0', permissions: ['project.write', 'fs.read'], timeoutMs: 180_000,
      description: 'Create an fBox-native replacement for an element that cannot (or should not) be copied: a DSP graph from a built-in template for instruments / DSP / effects, an editable canvas component from the widget study for screens, control-map entries for control handlers. No code of the original is used; provenance says so. The element\'s mode becomes "reimplement".',
      input: z.object({ elementId: z.string() }),
      summarize: (i) => `Reimplement ${i.elementId} natively`,
      handler: (i, ctx) => s.reimplement(i.elementId, ctx),
    }),
    defineTool({
      name: 'composer.verify', family: 'composer', version: '1.0.0', permissions: ['project.read', 'project.write', 'fs.read', 'fs.write', 'exec'], timeoutMs: 45 * 60_000,
      description: 'Verify the composition. Component level: copies byte-identical to the originals, the original\'s own tests (with golden files) compiled to WASI and run in the sandbox, each element built alone with its adapter through the SDK and run in the emulator. Integration: build.run of the project, the firmware in the emulator. Regression: the same MIDI / control script through the ORIGINAL firmware package and the composed one, audio compared with explicit tolerances, screens compared pixel by pixel. record: true writes reports/composer/verify-*.json and adds one project test per check (tests.add) so tests.run re-runs it. ids: re-run only these checks.',
      input: z.object({ ids: z.array(z.string()).optional(), elements: z.array(z.string()).optional(), levels: z.array(z.enum(['component', 'integration', 'regression'])).optional(), record: z.boolean().default(false), build: z.boolean().default(true) }),
      summarize: () => 'Build and test the composition (component, integration and regression checks)',
      handler: (i, ctx) => s.verify(i, ctx),
    }),
    defineTool({
      name: 'composer.status', family: 'composer', version: '1.0.0', readOnly: true, permissions: ['project.read'],
      description: 'The composition of the open project (elements, verdicts, licences, prefixes), favourites, the last generation and verification, and which services the composer can use (anatomy, build, Twin, tests, SDK ext hooks).',
      input: z.object({}),
      handler: () => s.status(),
    }),
    defineTool({
      name: 'composer.analyses', family: 'composer', version: '1.0.0', readOnly: true, permissions: ['fs.read'],
      description: 'Analysed firmware the composer can take elements from (from anatomy), with whether source and a package are available.',
      input: z.object({}),
      handler: async () => ({ analyses: (await s.analyses()).map((a) => ({ key: a.key, firmwareId: a.firmwareId, name: a.name, version: a.version, world: a.world, hasSource: a.hasSource, hasBinary: a.hasBinary, capabilityClass: a.capabilityClass })) }),
    }),
  ];
}

/** Register the composer.* tools; returns the service. */
export function registerComposerTools(registry: ToolRegistry, host: HostServices, options: ComposerOptions = {}): ComposerService {
  const service = new ComposerService(registry, host, options);
  registry.registerAll(composerTools(service), '@fm1box/composer');
  return service;
}

export * from './verify.ts';
export { createLocalHost } from './local-host.ts';

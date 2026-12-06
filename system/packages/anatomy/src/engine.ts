/**
 * Analysis engine (Node, synchronous): ingestion, source + binary analysis, semantic model, cards, cache and
 * every read query. It runs inside the anatomy worker thread (worker.ts); the main process never calls it
 * directly. Everything it reads from firmware sources and packages is treated as untrusted data: files are
 * parsed, never executed, built or imported.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
// The pure .fwsc codec of @fm1box/hub, imported by path: the worker runs this file with Node's type stripping,
// which needs explicit extensions that the hub's package entry does not use.
import { FwscError, decodeFlashImage, parseFwsc } from '../../hub/src/fwsc.ts';
import { analyzeCode, applyMapSymbols, buildRegions, carveAssets, diffBinaries, flashToCpu, fnLabel, functionAt, linkAssetRefs, parseLinkerMap, previewAsset, FM1_TARGET } from './binary.ts';
import type { BinaryDiff, CarvedAsset, CodeAnalysis, LayoutLike, PackageLike, RegionInfo } from './binary.ts';
import { blockersOf, capabilityClassOf, computeCapabilities } from './capability.ts';
import { CardIndex, buildCards, uiCards } from './cards.ts';
import { UI_STUDY_VERSION, studyBinaryUi, studySourceUi } from './uistudy.ts';
import type { UiElement, UiScreen, UiStudy } from './uistudy.ts';
import { Disassembler, formatListingLine, InsnKind, SweepTable } from './disasm.ts';
import type { ListingLine } from './disasm.ts';
import { ANATOMY_SCHEMA, countBy, slugify } from './model.ts';
import type { AnalysisSummary, AnalysisTarget, ApiWorld, BinaryStats, Entity, Finding, KnowledgeCard } from './model.ts';
import { encodePng } from './png.ts';
import { SEMANTIC_VERSION, WORLD_RULES, applyObservations, extractBinaryEntities, extractSourceEntities } from './semantic.ts';
import type { RuntimeObservation, UnitCache } from './semantic.ts';
import { SOURCE_FACTS_VERSION, analyzeSourceTree, callGraphCaveats, callersOf } from './source.ts';
import type { FactStore, FileFacts, SourceFileInput, SourceModel } from './source.ts';

/** Configuration of the analysis engine (cache root, WASM path). */
export interface EngineConfig {
  /** Root of the anatomy cache (host.cacheDir('anatomy')). */
  cacheDir: string;
  /** fm1box_anatomy.wasm, or null when it has not been built. */
  wasmPath: string | null;
}

/** Options of {@link AnatomyEngine.analyze}. */
export interface AnalyzeOptions {
  /** Re-run even when a cached analysis with the same content hash exists. */
  force?: boolean;
  observations?: RuntimeObservation[];
  onProgress?: (fraction: number, message: string) => void;
  cancelled?: () => boolean;
}

/** Result of one analysis: summary, whether it came from the cache, incremental statistics. */
export interface AnalyzeResult { summary: AnalysisSummary; cached: boolean; incremental: { scanned: number; reused: number; reextractedUnits: number; reusedUnits: number; scannedPaths: string[] } | null }

/** Actionable engine error with a code and a hint (turned into a tool failure). */
export class EngineError extends Error {
  readonly code: string;
  readonly hint?: string;
  constructor(code: string, message: string, hint?: string) { super(message); this.name = 'EngineError'; this.code = code; this.hint = hint; }
}

const SKIP_DIRS = new Set(['.git', 'node_modules', '.venv', '__pycache__', 'target', '.cache', '.idea', '.vscode']);
const MAX_FILES = 30000;
const sha = (b: Uint8Array | string, alg = 'sha1'): string => createHash(alg).update(b).digest('hex');

function writeAtomic(path: string, data: string | Uint8Array): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
  writeFileSync(tmp, data);
  renameSync(tmp, path);
}
const readJson = <T>(path: string): T | null => { try { return JSON.parse(readFileSync(path, 'utf8')) as T; } catch { return null; } };

interface FactFile { v: string; facts: Record<string, FileFacts>; units: Record<string, Entity[]> }

interface Loaded {
  summary: AnalysisSummary;
  entities: Entity[];
  cards: KnowledgeCard[];
  index: CardIndex | null;
  source: SourceModel | null;
  binary: StoredBinary | null;
  code: Uint8Array | null;
  /** undefined: not read yet; null: the analysis has no widget study. */
  ui?: UiStudy | null;
}

/** The persisted binary side of an analysis (package entries, regions, code analysis, assets). */
export interface StoredBinary {
  identity: string | null;
  packageKind: 'fwsc' | 'flash' | 'app-raw';
  packageSha256: string;
  entries: Array<{ name: string; type: number; length: number; crcOk: boolean }>;
  regions: RegionInfo[];
  code: CodeAnalysis | null;
  assets: CarvedAsset[];
  codeFlashOffset: number;
  flashBytes: number;
  warnings: string[];
}

/** One analysis in the cache index. */
export interface IndexEntry { key: string; firmwareId: string; name: string; version: string; family: string | null; analyzedAt: string; world: ApiWorld; hasSource: boolean; hasBinary: boolean; entities: number; capabilityClass: string; sourceRoot: string | null; packagePath: string | null }

/** Synchronous analysis engine (runs in the worker thread): ingestion, analysis, cache and every query. */
export class AnatomyEngine {
  private dis: Disassembler | null = null;
  private disFor: string | null = null;
  private loaded = new Map<string, Loaded>();
  readonly cfg: EngineConfig;

  constructor(cfg: EngineConfig) {
    this.cfg = cfg;
    mkdirSync(join(cfg.cacheDir, 'analyses'), { recursive: true });
    mkdirSync(join(cfg.cacheDir, 'facts'), { recursive: true });
    mkdirSync(join(cfg.cacheDir, 'index'), { recursive: true });
  }

  // -- index ---------------------------------------------------------------------------------
  // One file per analysis, so several workers (the matrix pool) can add analyses without a lost update.
  private indexDir(): string { return join(this.cfg.cacheDir, 'index'); }
  list(): IndexEntry[] {
    const all: IndexEntry[] = [];
    let names: string[] = [];
    try { names = readdirSync(this.indexDir()); } catch { /* empty cache */ }
    for (const n of names) if (n.endsWith('.json')) { const e = readJson<IndexEntry>(join(this.indexDir(), n)); if (e?.key) all.push(e); }
    return all.sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version) || a.analyzedAt.localeCompare(b.analyzedAt));
  }
  private upsertIndex(e: IndexEntry): void { writeAtomic(join(this.indexDir(), `${e.key}.json`), JSON.stringify(e)); }
  private dirOf(key: string): string { return join(this.cfg.cacheDir, 'analyses', key); }

  /** Resolve an analysis by key, or by firmware id (+ optional version): the most recent matching analysis. */
  resolveKey(ref: { key?: string; firmwareId?: string; version?: string }): string {
    const all = this.list();
    if (ref.key) { if (all.some((e) => e.key === ref.key)) return ref.key; throw new EngineError('not_analysed', `No analysis with key "${ref.key}".`, 'Call anatomy.status to list analyses, or anatomy.analyze first.'); }
    const hits = all.filter((e) => e.firmwareId === ref.firmwareId && (!ref.version || e.version === ref.version)).sort((a, b) => b.analyzedAt.localeCompare(a.analyzedAt));
    if (!hits.length) throw new EngineError('not_analysed', `Firmware "${ref.firmwareId}"${ref.version ? ` version ${ref.version}` : ''} has not been analysed.`, 'Run anatomy.analyze for it first.');
    return hits[0]!.key;
  }

  private disassembler(): Disassembler | null {
    if (this.dis) return this.dis;
    if (!this.cfg.wasmPath || !existsSync(this.cfg.wasmPath)) return null;
    this.dis = new Disassembler(new Uint8Array(readFileSync(this.cfg.wasmPath)));
    return this.dis;
  }

  // -- ingestion -------------------------------------------------------------------------------
  private walk(root: string, cancelled?: () => boolean): SourceFileInput[] {
    const out: SourceFileInput[] = [];
    const stack = [''];
    while (stack.length) {
      const rel = stack.pop()!;
      if (cancelled?.()) throw new EngineError('cancelled', 'Analysis cancelled.');
      let names: string[];
      try { names = readdirSync(join(root, rel)); } catch { continue; }
      for (const name of names.sort()) {
        const r = rel ? `${rel}/${name}` : name;
        let st;
        try { st = statSync(join(root, r)); } catch { continue; }
        if (st.isDirectory()) { if (!SKIP_DIRS.has(name)) stack.push(r); continue; }
        if (!st.isFile()) continue;
        if (out.length >= MAX_FILES) throw new EngineError('tree_too_large', `Source tree has more than ${MAX_FILES} files.`, 'Point the analysis at the firmware subdirectory.');
        const full = join(root, r);
        // hashing reads every file once; text is re-read lazily only on a cache miss
        let hash: string;
        try { hash = st.size > 64 * 1024 * 1024 ? `size-${st.size}-${Math.floor(st.mtimeMs)}` : sha(readFileSync(full)); } catch { continue; }
        out.push({ path: r, bytes: st.size, hash, read: () => readFileSync(full, 'utf8') });
      }
    }
    return out;
  }

  private openPackage(bytes: Uint8Array): { pkg: PackageLike | null; kind: StoredBinary['packageKind']; problem: string | null; layout: LayoutLike | null; flash: Uint8Array | null } {
    try {
      const pkg = parseFwsc(bytes, { strict: false }) as unknown as PackageLike;
      return { pkg, kind: 'fwsc', problem: null, layout: pkg.flashLayout, flash: pkg.flash };
    } catch (err) {
      const why = err instanceof FwscError ? `${err.code}: ${err.message}` : String(err);
      // a raw flash image (device backup, unpacked flash.bin)?
      if (bytes.length >= 16384 && bytes.length <= 1048576) {
        try {
          const dec = decodeFlashImage(bytes);
          if (dec.layout.recognized && dec.layout.appImage) return { pkg: null, kind: 'flash', problem: null, layout: dec.layout as unknown as LayoutLike, flash: dec.bytes };
        } catch { /* fall through */ }
      }
      return { pkg: null, kind: 'app-raw', problem: why, layout: null, flash: null };
    }
  }

  // -- analysis --------------------------------------------------------------------------------
  analyze(target: AnalysisTarget, opts: AnalyzeOptions = {}): AnalyzeResult {
    const t0 = Date.now();
    const progress = opts.onProgress ?? (() => undefined);
    const cancelled = (): boolean => !!opts.cancelled?.();
    const check = (): void => { if (cancelled()) throw new EngineError('cancelled', 'Analysis cancelled.'); };
    if (!target.sourceDir && !target.packagePath) throw new EngineError('nothing_to_analyse', `"${target.name}" has neither a source directory nor a package.`, 'Download or import the firmware first (hub.download / hub.import), or pass sourceDir / packagePath.');
    if (target.sourceDir && !existsSync(target.sourceDir)) throw new EngineError('not_found', `Source directory not found: ${target.sourceDir}`);
    if (target.packagePath && !existsSync(target.packagePath)) throw new EngineError('not_found', `Package not found: ${target.packagePath}`);

    progress(0.01, 'reading files');
    const inputs = target.sourceDir ? this.walk(target.sourceDir, opts.cancelled) : [];
    const pkgBytes = target.packagePath ? new Uint8Array(readFileSync(target.packagePath)) : null;
    const pkgSha = pkgBytes ? sha(pkgBytes, 'sha256') : '';
    const mapText = target.mapPath && existsSync(target.mapPath) ? readFileSync(target.mapPath, 'utf8') : null;
    const obsDigest = opts.observations?.length ? sha(JSON.stringify(opts.observations)) : '';
    const probeDigest = target.emuProbe ? sha(JSON.stringify(target.emuProbe)) : '';
    const contentHash = sha([ANATOMY_SCHEMA, SEMANTIC_VERSION, SOURCE_FACTS_VERSION, UI_STUDY_VERSION, pkgSha, mapText ? sha(mapText) : '', obsDigest, probeDigest, this.cfg.wasmPath && existsSync(this.cfg.wasmPath) ? 'wasm' : 'nowasm', ...inputs.map((f) => `${f.path}\u0000${f.hash}`)].join('\n'), 'sha256');
    const key = `${slugify(target.firmwareId, 40)}@${slugify(target.version || 'unversioned', 24)}-${contentHash.slice(0, 12)}`;
    const dir = this.dirOf(key);
    if (!opts.force && existsSync(join(dir, 'summary.json'))) {
      const summary = readJson<AnalysisSummary>(join(dir, 'summary.json'));
      if (summary && summary.schema === ANATOMY_SCHEMA) { progress(1, 'cached'); return { summary, cached: true, incremental: null }; }
    }

    const findings: Finding[] = [];
    let entities: Entity[] = [];
    let sourceModel: SourceModel | null = null;
    let world: ApiWorld = 'unknown';
    let worldEvidence: string[] = [];
    let incremental: AnalyzeResult['incremental'] = null;
    let ui: UiStudy | null = null;
    const entryPoints: string[] = [], closedSymbols: string[] = [], missingIncludes: string[] = [], binaryLibraries: string[] = [];

    // ---- source ----------------------------------------------------------------------------
    if (inputs.length) {
      const factPath = join(this.cfg.cacheDir, 'facts', `${slugify(target.firmwareId, 60)}.json`);
      const ff = readJson<FactFile>(factPath);
      const factFile: FactFile = ff && ff.v === `${SOURCE_FACTS_VERSION}/${SEMANTIC_VERSION}` ? ff : { v: `${SOURCE_FACTS_VERSION}/${SEMANTIC_VERSION}`, facts: {}, units: {} };
      const usedFacts = new Set<string>(), usedUnits = new Set<string>();
      const store: FactStore = {
        get: (h) => { const f = factFile.facts[h]; if (f) usedFacts.add(h); return f; },
        set: (h, f) => { factFile.facts[h] = f; usedFacts.add(h); },
      };
      const unitCache: UnitCache = {
        get: (k) => { const u = factFile.units[k]; if (u) usedUnits.add(k); return u; },
        set: (k, e) => { factFile.units[k] = e; usedUnits.add(k); },
      };
      const ctx = analyzeSourceTree(inputs, { store, cancelled, onProgress: (d, n, p) => { if (d % 25 === 0 || d === n) progress(0.03 + 0.42 * (d / n), `scanning ${p}`); } });
      check();
      progress(0.47, 'extracting entities');
      const sem = extractSourceEntities(ctx, { cache: unitCache });
      sourceModel = ctx.model;
      world = sem.world; worldEvidence = sem.worldEvidence;
      entities = sem.entities;
      progress(0.48, 'studying widgets');
      ui = studySourceUi({ ctx, world, entities });
      incremental ={ scanned: ctx.model.stats.scanned, reused: ctx.model.stats.reused, reextractedUnits: sem.reextracted.length, reusedUnits: sem.reusedUnits, scannedPaths: ctx.model.scannedPaths.slice(0, 200) };
      // keep the fact file bounded to what this tree uses (plus nothing else: other versions re-scan what changed)
      for (const h of Object.keys(factFile.facts)) if (!usedFacts.has(h)) delete factFile.facts[h];
      for (const k of Object.keys(factFile.units)) if (!usedUnits.has(k)) delete factFile.units[k];
      writeAtomic(factPath, JSON.stringify(factFile));

      const devRole = (role: string): boolean => !['test', 'tool', 'web', 'host-sim', 'doc'].includes(role);
      for (const rule of WORLD_RULES[world] ?? []) {
        const defs = (ctx.fnByName.get(rule.name) ?? []).map((id) => ctx.model.functions[id]!).filter((f) => devRole(ctx.model.files[f.file]!.role));
        if (defs.length && (rule.kind === 'init' || rule.kind === 'routing')) entryPoints.push(`${rule.name} (${ctx.model.files[defs[0]!.file]!.path}:${defs[0]!.line})`);
        if (!defs.length && ctx.model.symbols.some((s) => s.kind === 'prototype' && s.name === rule.name)) closedSymbols.push(rule.name);
      }
      for (const f of ctx.model.files) {
        if (devRole(f.role)) for (const m of f.missingLocalIncludes) if (missingIncludes.length < 40 && !missingIncludes.includes(m)) missingIncludes.push(m);
        if (/\.(a|lib|o)$/i.test(f.path) && devRole(f.role)) binaryLibraries.push(f.path);
      }
      const st = ctx.model.stats;
      if (st.approximateFunctions) findings.push({ id: 'approx-functions', severity: 'info', area: 'source', message: `${st.approximateFunctions} of ${st.functions} function definitions were recognised approximately (macro-wrapped heads, K&R parameters or conditional alternatives).`, data: { count: st.approximateFunctions } });
      const indirect = ctx.model.functions.reduce((s, f) => s + f.indirectCalls, 0);
      findings.push({ id: 'call-graph-approx', severity: 'info', area: 'source', message: `The call graph is name-based: ${st.callEdges} resolved edges, ${st.unresolvedCalls} calls to names with no definition in the tree, ${indirect} calls through pointers or struct members that are not resolved.`, data: { edges: st.callEdges, unresolved: st.unresolvedCalls, indirect } });
      if (missingIncludes.length) findings.push({ id: 'missing-includes', severity: 'gap', area: 'source', message: `${missingIncludes.length} local include target(s) are not in the tree (${missingIncludes.slice(0, 5).join(', ')}): a submodule or generated file is absent, so entities defined there are missing.`, nextStep: 'Check out the missing submodule(s) at the pinned revision and re-run the analysis.' });
      if (st.filesWithoutLicenceHeader) findings.push({ id: 'licence-headers', severity: 'info', area: 'licence', message: `${st.filesWithoutLicenceHeader} of ${st.sourceFiles} source files carry no SPDX tag or recognisable licence header.` });
    }

    // ---- binary ----------------------------------------------------------------------------
    let stored: StoredBinary | null = null;
    let binStats: BinaryStats | null = null;
    let packageProblem: string | null = null;
    let codeBytes: Uint8Array | null = null, flashBytes: Uint8Array | null = null, sweepRec: Uint8Array | null = null;
    const previews: Array<{ id: string; png: Uint8Array }> = [];
    if (pkgBytes) {
      check();
      progress(0.5, 'parsing package');
      const opened = this.openPackage(pkgBytes);
      let layout = opened.layout, flash = opened.flash;
      let code: Uint8Array | null = null, base = 0, entry: number | null = null, codeFlashOffset = 0;
      if (layout && flash && layout.appImage) {
        code = flash.subarray(layout.appImage.start, layout.appImage.end);
        base = flashToCpu(layout.appImage.start)!;
        entry = layout.appArea?.entry ?? null;
        codeFlashOffset = layout.appImage.start;
      } else if (!layout && /app\.bin$|\.bin$/i.test(target.packagePath ?? '') && pkgBytes.length >= 4096 && pkgBytes.length <= 1048576) {
        // a published raw application image: assume the standard entry address (stated as an assumption below)
        code = pkgBytes; base = FM1_TARGET.entry; entry = FM1_TARGET.entry; flash = pkgBytes; codeFlashOffset = 0;
        packageProblem = null;
        findings.push({ id: 'raw-app-image', severity: 'info', area: 'package', message: `The file is not a .fwsc container (${opened.problem}); it is treated as a raw application image loaded at ${FM1_TARGET.entry.toString(16)} (the address every known package uses). No directory, so no region map and no CRC.` });
      } else if (!layout) {
        packageProblem = `The package could not be parsed (${opened.problem}).`;
        findings.push({ id: 'package-unparsed', severity: 'blocker', area: 'package', message: packageProblem, nextStep: 'Verify the download against its published hash; if it is intact, the container variant needs a codec extension in @fm1box/hub.' });
      }
      if (layout && !layout.appImage) findings.push({ id: 'no-app-image', severity: 'gap', area: 'package', message: 'The flash image has no app.bin record in a recognised application directory; nothing to disassemble.', nextStep: 'Inspect the directory records with hub.inspectPackage.' });
      const pkg = opened.pkg;
      const crcOk = pkg ? pkg.header.crcOk && pkg.header.listCrcOk && pkg.entries.every((e) => e.crcOk) && (layout?.appImage?.crcOk !== false) && (layout?.appArea?.crcOk !== false) : opened.kind === 'flash' ? (layout?.appImage?.crcOk ?? null) : null;
      if (pkg) for (const w of pkg.warnings.slice(0, 6)) findings.push({ id: `pkg-warning-${findings.length}`, severity: 'gap', area: 'package', message: `Package warning: ${w}` });
      const regions = layout ? buildRegions(layout) : [];
      let codeAn: CodeAnalysis | null = null;
      let assets: CarvedAsset[] = [];
      let sweepMs = 0;
      const dis = code ? this.disassembler() : null;
      if (code && !dis) findings.push({ id: 'no-disassembler', severity: 'blocker', area: 'tooling', message: 'The disassembler module fm1box_anatomy.wasm is not present: instructions, functions and cross-references are not available for this image.', nextStep: 'Run `node system/scripts/build-anatomy.mjs` (needs Rust with the wasm32-unknown-unknown target).' });
      if (code && dis) {
        check();
        dis.load(code, base);
        this.disFor = null;
        const ts = Date.now();
        const sweep = dis.sweep((f) => { progress(0.52 + 0.2 * f, 'decoding instructions'); });
        sweepMs = Date.now() - ts;
        check();
        codeAn = analyzeCode(code, sweep, { entry, classes: dis.isaClasses(), flash: flash ?? code, codeFlashOffset, onProgress: (f, ph) => progress(0.72 + 0.1 * f, ph) });
        sweepRec = sweep.rec;
        if (mapText) { const n = applyMapSymbols(codeAn, parseLinkerMap(mapText), target.mapPath!.split(/[\\/]/).pop()!); findings.push({ id: 'map-symbols', severity: 'info', area: 'disassembly', message: `${n} functions were named by address from the linker map ${target.mapPath}.` }); }
        check();
        progress(0.83, 'carving assets');
        const skip: Array<[number, number]> = [];
        for (const f of codeAn.functions) skip.push([f.addr - base + codeFlashOffset, f.end - base + codeFlashOffset]);
        for (const s of codeAn.strings) skip.push([s.flashOffset, s.flashOffset + s.length + 1]);
        assets = carveAssets(flash ?? code, { skip });
        // constant loads per target address (for asset references)
        const constTargets = new Map<number, number>();
        for (let o = 0; o + 2 <= code.length; o += 2) if (sweep.kind(o) === InsnKind.Const && sweep.len(o)) { const v = sweep.operand(o); constTargets.set(v, (constTargets.get(v) ?? 0) + 1); }
        linkAssetRefs(assets, constTargets);
        for (const a of assets.slice(0, 80)) { const img = previewAsset(flash ?? code, a); if (img) { try { previews.push({ id: a.id, png: encodePng(img.width, img.height, img.rgba) }); } catch { /* preview is optional */ } } }

        const c = codeAn;
        if (c.unsupportedOnPath.length) findings.push({ id: 'unsupported-on-path', severity: 'gap', area: 'disassembly', message: `${c.unsupportedOnPath.length} word(s) reached by control flow did not decode: an instruction the ISA table does not cover, or a path followed into data. Addresses: ${c.unsupportedOnPath.slice(0, 12).map((u) => `0x${u.addr.toString(16)} (word ${u.word})`).join(', ')}.`, data: { count: c.unsupportedOnPath.length, addresses: c.unsupportedOnPath.slice(0, 50).map((u) => u.addr) }, nextStep: 'List each address with anatomy.disassemble; report genuine instructions upstream (fm1-emu ISA table).' });
        findings.push({ id: 'undecodable-ranges', severity: 'info', area: 'disassembly', message: `${c.undecodableRangeCount} undecodable run(s) totalling ${c.coverage.undecodableBytes} bytes lie in regions control flow does not reach (mostly data). Largest: ${c.undecodableRanges.slice(0, 5).map((r) => `0x${r.addr.toString(16)} +${r.bytes}`).join(', ') || 'none'}.`, data: { ranges: c.undecodableRangeCount, bytes: c.coverage.undecodableBytes } });
        if (c.decoderTraps.length) findings.push({ id: 'decoder-traps', severity: 'gap', area: 'disassembly', message: `The decoder trapped on ${c.decoderTraps.length} word(s) (treated as undecodable): ${c.decoderTraps.slice(0, 8).map((a) => '0x' + a.toString(16)).join(', ')}.`, data: { count: c.decoderTraps.length } });
        if (c.tableBranches) findings.push({ id: 'table-branches', severity: 'gap', area: 'disassembly', message: `${c.tableBranches} table branch(es) (tbb / tbh) were not followed: their inline tables have no stated length, so the case bodies are reached only if something else branches to them.`, data: { count: c.tableBranches }, nextStep: 'Bound each table by the compare that precedes it (not implemented).' });
        if (c.indirectCalls || c.indirectJumps) findings.push({ id: 'indirect-flow', severity: 'info', area: 'disassembly', message: `${c.indirectCalls} indirect call(s) and ${c.indirectJumps} indirect jump(s) have unresolved targets; ${c.origins.pointer + c.origins.prologue} functions were found only through pointers or prologue patterns (inferred).`, data: { indirectCalls: c.indirectCalls, indirectJumps: c.indirectJumps } });
        if (c.externalTargets.length) findings.push({ id: 'external-targets', severity: 'info', area: 'disassembly', message: `Direct calls or jumps leave the image at ${c.externalTargets.length} distinct target(s), e.g. ${c.externalTargets.slice(0, 5).map((e) => `0x${e.addr.toString(16)}${e.region ? ` (${e.region})` : ''} x${e.count}`).join(', ')}.` });
      }
      if (code) {
        codeBytes = code; flashBytes = flash;
        stored = {
          identity: pkg?.identity || null, packageKind: opened.kind, packageSha256: pkgSha, entries: pkg ? pkg.entries.map((e) => ({ name: e.name, type: e.type, length: e.length, crcOk: e.crcOk })) : [],
          regions, code: codeAn, assets, codeFlashOffset, flashBytes: flash?.length ?? code.length, warnings: pkg?.warnings ?? [],
        };
        const cov = codeAn?.coverage;
        binStats = {
          packageBytes: pkgBytes.length, identity: pkg?.identity || null, parsed: !!layout || opened.kind === 'app-raw', crcOk, flashBytes: flash?.length ?? code.length, appBytes: code.length, appBase: base, entry: codeAn?.entry ?? entry,
          disassembler: dis ? 'wasm' : 'unavailable', reachedBytes: cov?.reachedBytes ?? 0, decodedBytes: cov?.linearBytes ?? 0, undecodableBytes: cov?.undecodableBytes ?? 0, reachedPct: cov?.reachedPctOfContent ?? 0, decodedPct: cov?.linearPctOfContent ?? 0, paddingBytes: cov?.paddingBytes ?? 0,
          instructions: cov?.instructions ?? 0, functions: codeAn?.functions.length ?? 0, functionsFromCalls: codeAn ? codeAn.origins.call + codeAn.origins.entry : 0, functionsFromPrologue: codeAn ? codeAn.origins.prologue + codeAn.origins.pointer : 0,
          namedFunctions: codeAn?.functions.filter((f) => f.name && f.origin !== 'entry').length ?? 0, strings: codeAn?.strings.length ?? 0, assets: assets.length, undecodableRanges: codeAn?.undecodableRangeCount ?? 0,
          fpuInstructions: codeAn?.fpuInstructions ?? 0, indirectCalls: codeAn?.indirectCalls ?? 0, sweepMs,
        };
        findings.push({ id: 'no-decompiler', severity: 'blocker', area: 'tooling', message: 'Decompiled C is not available: Ghidra and a JDK are not installed (blocker B-3), and the public pi32v2 Ghidra module is early-stage. The listing here is disassembly only.', nextStep: 'Install Ghidra + a JDK and the kagaimiq/ghidra-jieli language module, then run anatomy.ghidra.run.' });
        if (!inputs.length) {
          const id = pkg?.identity ?? '';
          world = /^FM-1_0\d\d$/.test(id) ? 'stock-binary' : 'binary-only';
          worldEvidence = [id ? `package identity "${id}"${world === 'stock-binary' ? ' (M-VAVE stock numbering)' : ''}` : 'no source tree and no package identity'];
        }
        const binEntities = extractBinaryEntities({ code: codeAn, assets, regions, identity: pkg?.identity || null, flashBytes: flash?.length ?? code.length, appBytes: code.length, binaryOnly: !inputs.length, world });
        entities = mergeEntities(entities, binEntities);
        if (!ui || !ui.elements.length) { const bu = studyBinaryUi(codeAn, world, binEntities); if (bu.elements.length || !ui) ui = bu; }
      }
    }
    if (!inputs.length && !stored && !packageProblem) packageProblem = 'no application image';

    // ---- observations, capabilities, summary -------------------------------------------------
    check();
    if (opts.observations?.length) entities = applyObservations(entities, stored?.code ?? null, opts.observations, world);
    const behaviour = entities.filter((e) => ['instrument', 'screen', 'input', 'transition', 'sequencer', 'effect', 'midi', 'voice'].includes(e.kind));
    const licence = target.license ?? sourceModel?.dominantLicence ?? null;
    const licenceEvidence: string[] = [];
    if (target.license) licenceEvidence.push(`stated by the catalogue / caller: ${target.license}`);
    if (sourceModel?.dominantLicence) licenceEvidence.push(`SPDX tag in ${sourceModel.stats.spdx[sourceModel.dominantLicence]} source files: ${sourceModel.dominantLicence}`);
    if (sourceModel?.licenceFiles.length) licenceEvidence.push(`licence files: ${sourceModel.licenceFiles.slice(0, 6).join(', ')}`);
    if (!licence) findings.push({ id: 'no-licence', severity: 'gap', area: 'licence', message: 'No licence is stated for this firmware (catalogue, SPDX headers and licence files were checked). It is treated as all rights reserved: inspect and emulate only.', nextStep: 'Ask the maker, or record the licence text if one is published elsewhere.' });
    if (stored && !target.emuProbe) findings.push({ id: 'emulation-not-probed', severity: 'gap', area: 'emulation', message: 'No emulator probe result was supplied: whether this package boots in the Twin is not recorded here.', nextStep: 'Run twin.compat on the package and pass its result as emuProbe.' });
    for (const u of target.emuProbe?.unsupported ?? []) findings.push({ id: `emu-unsupported-${findings.length}`, severity: 'gap', area: 'emulation', message: `Emulator reported unsupported ${u.what}${u.address !== undefined ? ` at 0x${u.address.toString(16)}` : ''}${u.count ? ` (${u.count}x)` : ''}.` });
    const capabilities = computeCapabilities({
      target, world, source: sourceModel?.stats ?? null, entryPoints, closedSymbols, missingIncludes, binaryLibraries, binary: binStats, packageProblem: stored ? null : packageProblem && pkgBytes ? packageProblem : null, probe: target.emuProbe,
      knownBehaviour: { verified: behaviour.filter((e) => e.confidence === 'verified-source').length, inferred: behaviour.filter((e) => e.confidence === 'inferred' || e.confidence === 'decompiled').length, observed: behaviour.filter((e) => e.confidence === 'observed' || e.observed).length }, licence,
    });
    const { blockers, nextSteps } = blockersOf(capabilities, findings);
    const summary: AnalysisSummary = {
      schema: ANATOMY_SCHEMA, key, firmwareId: target.firmwareId, name: target.name, version: target.version || 'unversioned', family: target.family ?? null, analyzedAt: new Date().toISOString(), contentHash, durationMs: 0,
      world, worldEvidence, license: licence, licenseEvidence: licenceEvidence, origin: target.origin ?? null, revision: target.revision ?? null, hasSource: !!sourceModel, hasBinary: !!stored,
      capabilities, capabilityClass: capabilityClassOf(capabilities, world), source: sourceModel?.stats ?? null, binary: binStats,
      entities: { total: entities.length, byKind: countBy(entities, (e) => e.kind), byConfidence: countBy(entities, (e) => e.confidence) },
      ui: ui ? { primitives: ui.totals.primitives, screens: ui.totals.screens, elements: ui.totals.elements, withGeometry: ui.totals.withGeometry, convertible: ui.totals.convertible, source: ui.from } : null,
      cards: 0, findings, blockers, nextSteps,
    };
    progress(0.9, 'writing cards');
    const cards = [...buildCards(summary, entities), ...(ui ? uiCards(summary, ui) : [])];
    summary.cards = cards.length;
    summary.durationMs = Date.now() - t0;

    // ---- persist ---------------------------------------------------------------------------
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    writeAtomic(join(dir, 'entities.json'), JSON.stringify(entities));
    writeAtomic(join(dir, 'cards.json'), JSON.stringify(cards));
    if (sourceModel) writeAtomic(join(dir, 'source.json'), JSON.stringify(sourceModel));
    if (stored) writeAtomic(join(dir, 'binary.json'), JSON.stringify(stored));
    if (ui) writeAtomic(join(dir, 'ui.json'), JSON.stringify(ui));
    if (codeBytes) writeAtomic(join(dir, 'image.bin'), codeBytes);
    if (flashBytes && flashBytes !== codeBytes) writeAtomic(join(dir, 'flash.bin'), flashBytes);
    if (sweepRec) writeAtomic(join(dir, 'sweep.bin'), sweepRec);
    for (const p of previews) writeAtomic(join(dir, 'assets', `${p.id}.png`), p.png);
    writeAtomic(join(dir, 'summary.json'), JSON.stringify(summary)); // last: its presence marks the analysis complete
    this.upsertIndex({ key, firmwareId: summary.firmwareId, name: summary.name, version: summary.version, family: summary.family, analyzedAt: summary.analyzedAt, world, hasSource: summary.hasSource, hasBinary: summary.hasBinary, entities: entities.length, capabilityClass: summary.capabilityClass, sourceRoot: target.sourceDir ? resolve(target.sourceDir) : null, packagePath: target.packagePath ? resolve(target.packagePath) : null });
    this.loaded.delete(key);
    progress(1, 'done');
    return { summary, cached: false, incremental };
  }

  // -- loading -------------------------------------------------------------------------------
  private load(key: string): Loaded {
    let l = this.loaded.get(key);
    if (l) return l;
    const dir = this.dirOf(key);
    const summary = readJson<AnalysisSummary>(join(dir, 'summary.json'));
    if (!summary) throw new EngineError('not_analysed', `Analysis "${key}" is not in the cache.`, 'Run anatomy.analyze again.');
    l = { summary, entities: readJson<Entity[]>(join(dir, 'entities.json')) ?? [], cards: readJson<KnowledgeCard[]>(join(dir, 'cards.json')) ?? [], index: null, source: null, binary: null, code: null };
    if (this.loaded.size >= 4) this.loaded.delete(this.loaded.keys().next().value as string);
    this.loaded.set(key, l);
    return l;
  }
  private source(key: string): SourceModel {
    const l = this.load(key);
    if (!l.source) l.source = readJson<SourceModel>(join(this.dirOf(key), 'source.json'));
    if (!l.source) throw new EngineError('no_source', `${l.summary.name} ${l.summary.version} was analysed without a source tree.`, 'Source views do not apply to a binary-only release; use the binary tools (anatomy.functions, anatomy.disassemble, anatomy.strings).');
    return l.source;
  }
  private binary(key: string): StoredBinary {
    const l = this.load(key);
    if (!l.binary) l.binary = readJson<StoredBinary>(join(this.dirOf(key), 'binary.json'));
    if (!l.binary) throw new EngineError('no_binary', `${l.summary.name} ${l.summary.version} was analysed without a firmware package.`, 'Pass packagePath (or download the package in the Hub) and analyse again.');
    return l.binary;
  }
  private codeOf(key: string): { bin: StoredBinary; code: CodeAnalysis } {
    const bin = this.binary(key);
    if (!bin.code) throw new EngineError('no_disassembly', 'This image was analysed without the disassembler.', 'Build fm1box_anatomy.wasm with `node system/scripts/build-anatomy.mjs` and analyse again.');
    return { bin, code: bin.code };
  }
  private index(key: string): CardIndex {
    const l = this.load(key);
    if (!l.index) {
      const sym = new Map(l.entities.map((e) => [e.id, (e.symbols ?? []).join(' ')]));
      l.index = new CardIndex(l.cards, (c) => (c.entityId ? sym.get(c.entityId) ?? '' : ''));
    }
    return l.index;
  }

  // -- queries ---------------------------------------------------------------------------------
  summary(key: string): AnalysisSummary { return this.load(key).summary; }

  entities(key: string, f: { kind?: string; confidence?: string; extractor?: string; offset?: number; limit?: number } = {}): { total: number; offset: number; items: Array<Pick<Entity, 'id' | 'kind' | 'name' | 'confidence' | 'extractor'> & { where: string | null; observed: boolean }> } {
    let es = this.load(key).entities;
    if (f.kind) es = es.filter((e) => e.kind === f.kind);
    if (f.confidence) es = es.filter((e) => e.confidence === f.confidence);
    if (f.extractor) es = es.filter((e) => e.extractor.startsWith(f.extractor!));
    const offset = f.offset ?? 0, limit = Math.min(f.limit ?? 50, 500);
    return { total: es.length, offset, items: es.slice(offset, offset + limit).map((e) => ({ id: e.id, kind: e.kind, name: e.name, confidence: e.confidence, extractor: e.extractor, where: e.evidence[0] ? whereOf(e.evidence[0]) : null, observed: !!e.observed })) };
  }

  /** Every entity in full (for import planning and bulk consumers). */
  allEntities(key: string): Entity[] { return this.load(key).entities; }

  /** Complete scanned source graph. Unresolved calls remain explicit boundary nodes. */
  systemGraph(key: string) {
    const src = this.source(key), entities = this.allEntities(key);
    const nodes: Array<{id:string;name:string;kind:string;file?:string;line?:number;summary:string;confidence:string}> = [];
    const edges: Array<{from:string;to:string;kind:string;approximate:boolean}> = [];
    const ids = new Set<string>();
    const add = (n: typeof nodes[number]) => { if (!ids.has(n.id)) {ids.add(n.id);nodes.push(n);} };
    const byName = new Map<string, typeof src.functions>();
    for (const fn of src.functions) {
      const list = byName.get(fn.name) ?? []; list.push(fn); byName.set(fn.name,list);
      add({id:`fn:${fn.id}`,name:fn.name,kind:'function',file:src.files[fn.file]!.path,line:fn.line,summary:fn.signature,confidence:fn.approximate?'inferred':'verified-source'});
    }
    for (const fn of src.functions) {
      for (const id of fn.callees) if(src.functions[id]) edges.push({from:`fn:${fn.id}`,to:`fn:${id}`,kind:'calls',approximate:fn.approximate||fn.ambiguous.includes(src.functions[id]!.name)});
      for (const [kind,names] of [['external',fn.external],['macro',fn.macros]] as const) for(const name of names) {
        const id=`${kind}:${name}`;add({id,name,kind,summary:kind==='external'?'Called symbol without a definition in this snapshot.':'Macro invocation; expanded call targets are not proven.',confidence:'unknown'});
        edges.push({from:`fn:${fn.id}`,to:id,kind,approximate:true});
      }
      if(fn.indirectCalls) {
        const id=`indirect:${fn.id}`;add({id,name:`${fn.indirectCalls} indirect call(s)`,kind:'unresolved',summary:'Function-pointer targets require runtime tracing or a firmware-specific adapter.',confidence:'unknown'});
        edges.push({from:`fn:${fn.id}`,to:id,kind:'unresolved',approximate:true});
      }
    }
    const entityIds=new Set(entities.map(e=>e.id));
    for(const e of entities) {
      const evidence=e.evidence.filter(x=>x.type==='source');
      add({id:`entity:${e.id}`,name:e.name,kind:e.kind,file:evidence[0]?.file,line:evidence[0]?.line,summary:e.summary,confidence:e.confidence});
      const linked=new Set<number>();
      for(const symbol of e.symbols??[]) for(const fn of byName.get(symbol)??[]) {
        if(evidence.length&&!evidence.some(ev=>ev.file===src.files[fn.file]!.path))continue;
        linked.add(fn.id);
      }
      if(!linked.size)for(const ev of evidence)for(const fn of src.functions)if(src.files[fn.file]!.path===ev.file&&fn.line<=ev.line&&fn.endLine>=ev.line)linked.add(fn.id);
      for(const id of linked)edges.push({from:`entity:${e.id}`,to:`fn:${id}`,kind:'source evidence',approximate:e.confidence!=='verified-source'});
      for(const id of e.links??[])if(entityIds.has(id))edges.push({from:`entity:${e.id}`,to:`entity:${id}`,kind:'related entity',approximate:true});
    }
    return {nodes,edges,functions:src.functions.length,entities:entities.length,missingIncludes:src.files.flatMap(f=>f.missingLocalIncludes.map(include=>({file:f.path,include}))),note:'Static source relationships, not executable DSP wiring. All scanned functions and semantic entities are included. Dashed links are approximate; indirect calls, macros and missing source are explicit. Runtime-generated pages and signal routing require firmware-specific adapters or tracing.'};
  }

  entity(key: string, id: string): Entity {
    const e = this.load(key).entities.find((x) => x.id === id);
    if (!e) throw new EngineError('not_found', `No entity "${id}" in ${key}.`, 'Ids come from anatomy.entities or anatomy.search.');
    return e;
  }

  search(key: string, query: string, opts: { kind?: string; confidence?: string; limit?: number } = {}): { ms: number; cards: Array<{ id: string; entityId: string | null; title: string; text: string; confidence: string; kind: string; score: number }>; symbols: Array<{ name: string; kind: string; file: string; line: number }> } {
    const idx = this.index(key);
    const t0 = performance.now();
    const hits = idx.search(query, opts);
    const symbols: Array<{ name: string; kind: string; file: string; line: number }> = [];
    const l = this.load(key);
    if (l.summary.hasSource && /^[A-Za-z_][A-Za-z0-9_]*$/.test(query.trim())) {
      const q = query.trim().toLowerCase();
      const src = this.source(key);
      for (const s of src.symbols) { if (s.name.toLowerCase().includes(q)) { symbols.push({ name: s.name, kind: s.kind, file: src.files[s.file]!.path, line: s.line }); if (symbols.length >= 12) break; } }
    }
    return { ms: Math.round((performance.now() - t0) * 100) / 100, cards: hits.map((h) => ({ id: h.card.id, entityId: h.card.entityId, title: h.card.title, text: h.card.text, confidence: h.card.confidence, kind: h.card.kind, score: h.score })), symbols };
  }

  chunks(key: string, offset = 0, limit = 500): { total: number; offset: number; chunks: Array<{ id: string; title: string; text: string; source: string; lineRange: [number, number] | null; confidence: string }> } {
    const cards = this.load(key).cards;
    return { total: cards.length, offset, chunks: cards.slice(offset, offset + limit).map((c) => ({ id: c.id, title: c.title, text: c.text, source: c.source, lineRange: c.lineRange, confidence: c.confidence })) };
  }

  files(key: string, f: { role?: string; language?: string; offset?: number; limit?: number } = {}): { total: number; items: Array<{ path: string; language: string; role: string; lines: number; bytes: number; spdx: string | null; functions: number; component: string | null }> } {
    let fs = this.source(key).files;
    if (f.role) fs = fs.filter((x) => x.role === f.role);
    if (f.language) fs = fs.filter((x) => x.language === f.language);
    const offset = f.offset ?? 0;
    return { total: fs.length, items: fs.slice(offset, offset + Math.min(f.limit ?? 200, 2000)).map((x) => ({ path: x.path, language: x.language, role: x.role, lines: x.lines, bytes: x.bytes, spdx: x.spdx ?? x.licenseHint, functions: x.functions, component: x.component })) };
  }

  sourceRead(key: string, file: string, line = 1, endLine?: number): { file: string; line: number; endLine: number; totalLines: number; text: string; truncated: boolean; language: string; spdx: string | null } {
    const src = this.source(key);
    const rec = src.files.find((f) => f.path === file.replace(/\\/g, '/'));
    if (!rec) throw new EngineError('not_found', `"${file}" is not a file of the analysed tree.`, 'Paths are relative to the tree root; list them with anatomy.entities evidence or anatomy.search.');
    const root = this.list().find((e) => e.key === key)?.sourceRoot;
    if (!root) throw new EngineError('source_unavailable', 'The location of the analysed tree is not recorded.');
    const full = resolve(root, rec.path);
    if (full !== root && !full.startsWith(root.endsWith(sep) ? root : root + sep)) throw new EngineError('path_outside_tree', 'Path escapes the analysed tree.');
    let textAll: string;
    try { textAll = readFileSync(full, 'utf8'); } catch { throw new EngineError('source_unavailable', `The file is no longer at ${full}.`, 'The source tree moved or was removed since the analysis; analyse again.'); }
    const lines = textAll.split(/\r?\n/);
    const from = Math.max(1, Math.min(line, lines.length));
    let to = Math.min(lines.length, endLine ?? from + 79);
    let truncated = false;
    if (to - from + 1 > 400) { to = from + 399; truncated = true; }
    let text = lines.slice(from - 1, to).join('\n');
    if (text.length > 48000) { text = text.slice(0, 48000); truncated = true; }
    return { file: rec.path, line: from, endLine: to, totalLines: lines.length, text, truncated, language: rec.language, spdx: rec.spdx };
  }

  private fnBrief(src: SourceModel, id: number): { name: string; file: string; line: number; endLine: number } { const f = src.functions[id]!; return { name: f.name, file: src.files[f.file]!.path, line: f.line, endLine: f.endLine }; }

  callGraph(key: string, name: string, direction: 'callers' | 'callees', file?: string): { function: string; definitions: number; approximate: boolean; caveats: string[]; items: Array<{ name: string; file: string; line: number; endLine: number }>; macros: string[]; external: string[] } {
    const src = this.source(key);
    let defs = src.functions.filter((f) => f.name === name);
    if (file) defs = defs.filter((f) => src.files[f.file]!.path === file.replace(/\\/g, '/'));
    if (!defs.length) throw new EngineError('not_found', `No function named "${name}"${file ? ` in ${file}` : ''}.`, 'Use anatomy.search with the name to find definitions.');
    const items = new Map<number, true>();
    const caveats = new Set<string>(), macros = new Set<string>(), external = new Set<string>();
    for (const d of defs) {
      for (const c of callGraphCaveats(d)) caveats.add(c);
      if (direction === 'callees') { for (const c of d.callees) items.set(c, true); for (const m of d.macros) macros.add(m); for (const e of d.external) external.add(e); }
      else for (const c of callersOf(src, d.id)) items.set(c, true);
    }
    if (defs.length > 1) caveats.add(`${defs.length} definitions share this name; results are merged`);
    if (direction === 'callers') caveats.add('callers through pointers, tables or macros are not listed');
    return { function: name, definitions: defs.length, approximate: caveats.size > 0, caveats: [...caveats], items: [...items.keys()].slice(0, 200).map((id) => this.fnBrief(src, id)), macros: [...macros].slice(0, 40), external: [...external].slice(0, 60) };
  }

  functions(key: string, f: { query?: string; sort?: 'address' | 'size' | 'callers'; origin?: string; named?: boolean; offset?: number; limit?: number } = {}): { total: number; offset: number; items: Array<{ address: number; runAddress: number | null; label: string; size: number; instructions: number; origin: string; calls: number; callers: number; nameConfidence: string | null; strings: string[] }> } {
    const { code } = this.codeOf(key);
    let fs = code.functions.map((fn, i) => ({ fn, i }));
    if (f.origin) fs = fs.filter((x) => x.fn.origin === f.origin);
    if (f.named) fs = fs.filter((x) => !!x.fn.name);
    if (f.query) { const q = f.query.toLowerCase(); fs = fs.filter((x) => fnLabel(x.fn).toLowerCase().includes(q) || x.fn.addr.toString(16).includes(q.replace(/^0x/, '')) || x.fn.strings.some((s) => code.strings[s]!.text.toLowerCase().includes(q))); }
    if (f.sort === 'size') fs.sort((a, b) => b.fn.size - a.fn.size);
    else if (f.sort === 'callers') fs.sort((a, b) => b.fn.callers - a.fn.callers);
    const offset = f.offset ?? 0;
    return { total: fs.length, offset, items: fs.slice(offset, offset + Math.min(f.limit ?? 50, 500)).map(({ fn }) => ({ address: fn.addr, runAddress: fn.runAddr, label: fnLabel(fn), size: fn.size, instructions: fn.insns, origin: fn.origin, calls: fn.calls.length, callers: fn.callers, nameConfidence: fn.name ? fn.nameConfidence : null, strings: fn.strings.slice(0, 3).map((s) => code.strings[s]!.text.slice(0, 40)) })) };
  }

  strings(key: string, f: { query?: string; referenced?: boolean; offset?: number; limit?: number } = {}): { total: number; offset: number; items: Array<{ address: number; mapped: boolean; text: string; refs: number; tableRefs: number }> } {
    const { code } = this.codeOf(key);
    let ss = code.strings;
    if (f.referenced) ss = ss.filter((s) => s.refs > 0 || s.tableRefs > 0);
    if (f.query) { const q = f.query.toLowerCase(); ss = ss.filter((s) => s.text.toLowerCase().includes(q)); }
    const offset = f.offset ?? 0;
    return { total: ss.length, offset, items: ss.slice(offset, offset + Math.min(f.limit ?? 100, 1000)).map((s) => ({ address: s.addr, mapped: s.mapped, text: s.text, refs: s.refs, tableRefs: s.tableRefs })) };
  }

  assets(key: string): { total: number; note: string; items: Array<CarvedAsset & { previewPath: string | null; confidence: 'inferred' }> } {
    const bin = this.binary(key);
    const dir = join(this.dirOf(key), 'assets');
    return { total: bin.assets.length, note: 'Every item is a heuristic hit (confidence: inferred). Compressed assets are not found.', items: bin.assets.map((a) => { const p = join(dir, `${a.id}.png`); return { ...a, previewPath: existsSync(p) ? p : null, confidence: 'inferred' as const }; }) };
  }

  /** PNG preview of one carved asset as base64 (for the sandboxed renderer, which cannot read cache paths). */
  assetPreview(key: string, id: string): { id: string; mime: 'image/png'; base64: string; bytes: number; heuristic: string; width: number | null; height: number | null } {
    const bin = this.binary(key);
    const a = bin.assets.find((x) => x.id === id);
    if (!a) throw new EngineError('not_found', `No carved asset "${id}".`, 'List assets with anatomy.assets.');
    let png: Buffer;
    try { png = readFileSync(join(this.dirOf(key), 'assets', `${a.id}.png`)); } catch { throw new EngineError('no_preview', `Asset ${id} (${a.kind}) has no image preview: only image-like carvings are rendered.`); }
    return { id, mime: 'image/png', base64: png.toString('base64'), bytes: a.bytes, heuristic: a.heuristic, width: a.width ?? null, height: a.height ?? null };
  }

  regions(key: string):{ identity: string | null; packageKind: string; entries: StoredBinary['entries']; regions: RegionInfo[]; xip: string } {
    const bin = this.binary(key);
    return { identity: bin.identity, packageKind: bin.packageKind, entries: bin.entries, regions: bin.regions, xip: `flash offset off reads at 0x${FM1_TARGET.flashXipBase.toString(16)} + off - 0x${FM1_TARGET.appAreaFlashOffset.toString(16)} (${FM1_TARGET.evidence})` };
  }

  private ensureImage(key: string): { dis: Disassembler; code: Uint8Array } {
    const dis = this.disassembler();
    if (!dis) throw new EngineError('disassembler_unavailable', 'fm1box_anatomy.wasm is not present.', 'Run `node system/scripts/build-anatomy.mjs`.');
    const l = this.load(key);
    if (!l.code) { try { l.code = new Uint8Array(readFileSync(join(this.dirOf(key), 'image.bin'))); } catch { throw new EngineError('no_binary', 'No code image is cached for this analysis.', 'Analyse the package again.'); } }
    if (this.disFor !== key) { dis.load(l.code, l.summary.binary?.appBase ?? FM1_TARGET.entry); this.disFor = key; }
    return { dis, code: l.code };
  }

  disassemble(key: string, q: { address?: number; function?: string; count?: number }): { address: number; function: string | null; functionConfidence: string | null; runAddress: number | null; lines: string[]; next: number | null; xrefs: { callers: Array<{ address: number; label: string }>; callees: Array<{ address: number; label: string }> }; notes: string[] } {
    const { code } = this.codeOf(key);
    const { dis, code: img } = this.ensureImage(key);
    const base = code.base;
    let addr = q.address;
    if (addr === undefined && q.function) {
      const name = q.function.toLowerCase();
      const f = code.functions.find((x) => fnLabel(x).toLowerCase() === name) ?? code.functions.find((x) => fnLabel(x).toLowerCase().includes(name));
      if (!f) throw new EngineError('not_found', `No function "${q.function}".`, 'List functions with anatomy.functions.');
      addr = f.addr;
    }
    if (addr === undefined) addr = code.entry ?? base;
    let a = addr >>> 0;
    if (code.ramCopy && a >= code.ramCopy.ram && a < code.ramCopy.ram + code.ramCopy.size) a = code.ramCopy.flash + (a - code.ramCopy.ram);
    if (a < base || a >= base + img.length) throw new EngineError('address_out_of_range', `0x${a.toString(16)} is outside the application image 0x${base.toString(16)}-0x${(base + img.length).toString(16)}.`);
    const count = Math.max(1, Math.min(q.count ?? 48, 400));
    const fi = functionAt(code.functions, a);
    const fn = fi >= 0 ? code.functions[fi]! : null;
    const inRam = !!code.ramCopy && a >= code.ramCopy.flash && a < code.ramCopy.flash + code.ramCopy.size;
    const notes: string[] = [];
    // code in the RAM copy block is listed at its run address so relative targets come out right
    const delta = inRam ? code.ramCopy!.flash - code.ramCopy!.ram : 0;
    dis.rebase(base - delta);
    let listing: ListingLine[];
    try { listing = dis.listing((a - base) & ~1, count); } finally { dis.rebase(base); }
    if (inRam) notes.push(`This code is copied to RAM at start-up: addresses are shown as it runs (0x${(a - delta).toString(16)}), ${delta.toString(16)}h below its flash position.`);
    const starts = new Map(code.functions.map((f, i) => [f.addr, i]));
    const strAt = new Map(code.strings.map((s) => [s.addr, s.text]));
    const toImage = (x: number): number => (code.ramCopy && x >= code.ramCopy.ram && x < code.ramCopy.ram + code.ramCopy.size ? code.ramCopy.flash + (x - code.ramCopy.ram) : x);
    const lines: string[] = [];
    for (const l of listing) {
      const imgAddr = (l.address + delta) >>> 0;
      const si = starts.get(imgAddr);
      let comment = '';
      if (l.kind === InsnKind.Call || l.kind === InsnKind.Jump || l.kind === InsnKind.Cond) {
        const m = /0x([0-9a-f]{8})/.exec(l.text) ?? /^T ([0-9a-f]+)/.exec(l.micro);
        if (m) { const t = toImage(Number.parseInt(m[1]!, 16)); const ti = starts.get(t); if (ti !== undefined) comment = fnLabel(code.functions[ti]!); }
      } else if (l.kind === InsnKind.Const) {
        const m = /^I r\d+ (\d+)/.exec(l.micro);
        if (m) { const v = Number(m[1]); const s = strAt.get(v); if (s !== undefined) comment = `"${s.slice(0, 40)}"`; else { const ti = starts.get(toImage(v)); if (ti !== undefined) comment = `&${fnLabel(code.functions[ti]!)}`; } }
      }
      lines.push(formatListingLine(l, si !== undefined ? fnLabel(code.functions[si]!) : undefined, comment));
    }
    const last = listing[listing.length - 1];
    const next = last ? ((last.address + delta + (last.length || 2)) >>> 0) : null;
    const callers = fn ? code.functions.filter((f) => f.calls.includes(fi)).slice(0, 40).map((f) => ({ address: f.addr, label: fnLabel(f) })) : [];
    const callees = fn ? fn.calls.slice(0, 60).map((c) => ({ address: code.functions[c]!.addr, label: fnLabel(code.functions[c]!) })) : [];
    if (fn && fn.origin !== 'entry' && fn.origin !== 'call') notes.push(`Function start found by ${fn.origin === 'pointer' ? 'a pointer to a prologue' : 'a prologue pattern in an unreached gap'} (inferred).`);
    if (fn?.indirectCalls) notes.push(`${fn.indirectCalls} indirect call(s) in this function have unresolved targets.`);
    notes.push('Disassembly only: operands come from the ISA table\'s solved slots; classes without solved slots show their template and the emulator micro-op.');
    return { address: a, function: fn ? fnLabel(fn) : null, functionConfidence: fn ? (fn.name ? fn.nameConfidence : fn.origin === 'call' || fn.origin === 'entry' ? 'decompiled' : 'inferred') : null, runAddress: inRam ? (a - delta) >>> 0 : null, lines, next: next !== null && next < base + img.length ? next : null, xrefs: { callers, callees }, notes };
  }

  compare(keyA: string, keyB: string): { a: { key: string; name: string; version: string }; b: { key: string; name: string; version: string }; entities: { common: number; onlyA: number; onlyB: number; changed: number; onlyAItems: string[]; onlyBItems: string[]; changedItems: Array<{ id: string; what: string }>; byKind: Record<string, { a: number; b: number }> }; source: { functionsA: number; functionsB: number; added: string[]; removed: string[]; addedCount: number; removedCount: number; filesChanged: number; filesAdded: number; filesRemoved: number } | null; binary: BinaryDiff | null; notes: string[] } {
    const A = this.load(keyA), B = this.load(keyB);
    const notes: string[] = [];
    const sig = (e: Entity): string => `${e.kind}|${e.name}`;
    const ma = new Map(A.entities.filter((e) => e.confidence !== 'unknown').map((e) => [sig(e), e])), mb = new Map(B.entities.filter((e) => e.confidence !== 'unknown').map((e) => [sig(e), e]));
    const onlyA = [...ma.keys()].filter((k) => !mb.has(k)), onlyB = [...mb.keys()].filter((k) => !ma.has(k));
    const changedItems: Array<{ id: string; what: string }> = [];
    let common = 0;
    for (const [k, ea] of ma) {
      const eb = mb.get(k);
      if (!eb) continue;
      common++;
      const pa = JSON.stringify((ea.params ?? []).map((p) => [p.name, p.min, p.max, p.default])), pb = JSON.stringify((eb.params ?? []).map((p) => [p.name, p.min, p.max, p.default]));
      if (pa !== pb) changedItems.push({ id: ea.id, what: `parameters differ (${ea.params?.length ?? 0} vs ${eb.params?.length ?? 0})` });
      else if (ea.summary !== eb.summary) changedItems.push({ id: ea.id, what: 'description differs' });
    }
    const byKind: Record<string, { a: number; b: number }> = {};
    for (const e of A.entities) (byKind[e.kind] ??= { a: 0, b: 0 }).a++;
    for (const e of B.entities) (byKind[e.kind] ??= { a: 0, b: 0 }).b++;
    let source = null;
    if (A.summary.hasSource && B.summary.hasSource) {
      const sa = this.source(keyA), sb = this.source(keyB);
      const na = new Set(sa.functions.map((f) => f.name)), nb = new Set(sb.functions.map((f) => f.name));
      const added = [...nb].filter((n) => !na.has(n)), removed = [...na].filter((n) => !nb.has(n));
      const ha = new Map(sa.files.map((f) => [f.path, f.hash])), hb = new Map(sb.files.map((f) => [f.path, f.hash]));
      let filesChanged = 0, filesAdded = 0, filesRemoved = 0;
      for (const [p, h] of hb) { const o = ha.get(p); if (o === undefined) filesAdded++; else if (o !== h) filesChanged++; }
      for (const p of ha.keys()) if (!hb.has(p)) filesRemoved++;
      source = { functionsA: sa.functions.length, functionsB: sb.functions.length, added: added.slice(0, 60), removed: removed.slice(0, 60), addedCount: added.length, removedCount: removed.length, filesChanged, filesAdded, filesRemoved };
    } else notes.push('Source-level comparison needs a source tree on both sides.');
    let binary: BinaryDiff | null = null;
    if (A.summary.hasBinary && B.summary.hasBinary) {
      const ba = this.binary(keyA), bb = this.binary(keyB);
      if (ba.code && bb.code) binary = diffBinaries({ label: `${A.summary.name} ${A.summary.version}`, code: ba.code, assets: ba.assets, regions: ba.regions, appBytes: ba.code.length, identity: ba.identity }, { label: `${B.summary.name} ${B.summary.version}`, code: bb.code, assets: bb.assets, regions: bb.regions, appBytes: bb.code.length, identity: bb.identity });
      else notes.push('Binary comparison needs disassembly on both sides.');
    } else notes.push('Binary comparison needs a package on both sides.');
    if (A.summary.world !== B.summary.world) notes.push(`The two sides use different API worlds (${A.summary.world} vs ${B.summary.world}): entity names are compared as written and rarely line up.`);
    return {
      a: { key: keyA, name: A.summary.name, version: A.summary.version }, b: { key: keyB, name: B.summary.name, version: B.summary.version },
      entities: { common, onlyA: onlyA.length, onlyB: onlyB.length, changed: changedItems.length, onlyAItems: onlyA.slice(0, 60), onlyBItems: onlyB.slice(0, 60), changedItems: changedItems.slice(0, 60), byKind }, source, binary, notes,
    };
  }

  private uiOf(key: string): UiStudy | null {
    const l = this.load(key);
    if (l.ui === undefined) l.ui = readJson<UiStudy>(join(this.dirOf(key), 'ui.json'));
    return l.ui;
  }

  /**
   * Widget study (OP-10). Without `screenId`: the studied drawing routines / name tables (paged, filterable by text).
   * With `screenId`: that screen's elements in full.
   */
  widgets(key: string, f: { screenId?: string; query?: string; withGeometry?: boolean; offset?: number; limit?: number } = {}): { totals: UiStudy['totals'] | null; notes: string[]; primitives: Array<{ name: string; kind: string; direct: boolean; declaredOnly: boolean; where: string }>; total: number; offset: number; screens: Array<Pick<UiScreen, 'id' | 'name' | 'entityId' | 'elements' | 'withGeometry' | 'convertible' | 'inputs'> & { where: string }>; screen: (UiScreen & { items: UiElement[] }) | null } {
    const ui = this.uiOf(key);
    const s = this.load(key).summary;
    if (!ui) throw new EngineError('no_widget_study', `${s.name} ${s.version} has no widget study (analysed before the study existed, or nothing to study).`, 'Run anatomy.analyze again with force: true.');
    const where = (r: UiElement['routine']): string => (r.file ? `${r.file}:${r.line}-${r.endLine}` : r.address !== undefined ? `0x${r.address.toString(16)}` : '');
    if (f.screenId) {
      const sc = ui.screens.find((x) => x.id === f.screenId);
      if (!sc) throw new EngineError('not_found', `No studied screen "${f.screenId}".`, 'List screens with anatomy.widgets (no screenId).');
      return { totals: ui.totals, notes: ui.notes, primitives: [], total: 1, offset: 0, screens: [], screen: { ...sc, items: ui.elements.filter((e) => e.screenId === sc.id) } };
    }
    let screens = ui.screens;
    if (f.query) { const q = f.query.toLowerCase(); const hit = new Set(ui.elements.filter((e) => (e.text ?? '').toLowerCase().includes(q) || e.primitive.toLowerCase().includes(q)).map((e) => e.screenId)); screens = screens.filter((x) => x.name.toLowerCase().includes(q) || (x.routine.file ?? '').toLowerCase().includes(q) || hit.has(x.id)); }
    if (f.withGeometry) screens = screens.filter((x) => x.withGeometry > 0);
    const offset = f.offset ?? 0, limit = Math.min(f.limit ?? 40, 300);
    return {
      totals: ui.totals, notes: ui.notes, primitives: ui.primitives.slice(0, 60).map((p) => ({ name: p.name, kind: p.kind, direct: p.direct, declaredOnly: p.declaredOnly, where: `${p.file}:${p.line}` })),
      total: screens.length, offset, screens: screens.slice(offset, offset + limit).map((x) => ({ id: x.id, name: x.name, entityId: x.entityId, elements: x.elements, withGeometry: x.withGeometry, convertible: x.convertible, inputs: x.inputs.slice(0, 8), where: where(x.routine) })), screen: null,
    };
  }

  /** Full element records for conversion (one screen, or a list of element ids). */
  uiElements(key: string, sel: { screenId?: string; elementIds?: string[] }): { screen: UiScreen | null; elements: UiElement[] } {
    const ui = this.uiOf(key);
    if (!ui) throw new EngineError('no_widget_study', 'This analysis has no widget study.', 'Run anatomy.analyze again with force: true.');
    if (sel.elementIds?.length) {
      const want = new Set(sel.elementIds);
      const els = ui.elements.filter((e) => want.has(e.id));
      if (!els.length) throw new EngineError('not_found', 'None of the element ids exist in this analysis.', 'Element ids come from anatomy.widgets with a screenId.');
      return { screen: ui.screens.find((s) => s.id === els[0]!.screenId) ?? null, elements: els };
    }
    const sc = ui.screens.find((s) => s.id === sel.screenId);
    if (!sc) throw new EngineError('not_found', `No studied screen "${sel.screenId}".`, 'List screens with anatomy.widgets.');
    return { screen: sc, elements: ui.elements.filter((e) => e.screenId === sc.id) };
  }

  /** Add runtime observations to an existing analysis (marks entities `observed`, rewrites cards). */
  observe(key: string, observations: RuntimeObservation[]): AnalysisSummary {
    const l = this.load(key);
    const bin = l.summary.hasBinary ? this.binary(key) : null;
    const entities = applyObservations(l.entities, bin?.code ?? null, observations, l.summary.world);
    const summary: AnalysisSummary = { ...l.summary, entities: { total: entities.length, byKind: countBy(entities, (e) => e.kind), byConfidence: countBy(entities, (e) => e.confidence) } };
    const ui = this.uiOf(key);
    const cards = [...buildCards(summary, entities), ...(ui ? uiCards(summary, ui) : [])];
    summary.cards = cards.length;
    const dir = this.dirOf(key);
    writeAtomic(join(dir, 'entities.json'), JSON.stringify(entities));
    writeAtomic(join(dir, 'cards.json'), JSON.stringify(cards));
    writeAtomic(join(dir, 'summary.json'), JSON.stringify(summary));
    this.loaded.delete(key);
    return summary;
  }

  /** Remove one analysis from the cache. */
  drop(key: string): void {
    rmSync(this.dirOf(key), { recursive: true, force: true });
    rmSync(join(this.indexDir(), `${key}.json`), { force: true });
    this.loaded.delete(key);
    if (this.disFor === key) this.disFor = null;
  }
}

function whereOf(e: Entity['evidence'][number]): string {
  if (e.type === 'source') return `${e.file}:${e.line}`;
  if (e.type === 'binary') return `0x${e.address.toString(16)}`;
  if (e.type === 'trace') return `trace ${e.traceId}`;
  return e.item;
}

/** Combine source and binary entities: unknowns give way to anything the other side established. */
function mergeEntities(source: Entity[], binary: Entity[]): Entity[] {
  if (!source.length) return binary;
  const established = new Set([...source, ...binary].filter((e) => e.confidence !== 'unknown').map((e) => e.kind));
  const ids = new Set<string>();
  const out: Entity[] = [];
  for (const e of [...source, ...binary]) {
    if (e.confidence === 'unknown' && (e.extractor === 'unknown.source' || e.extractor === 'unknown.binary') && established.has(e.kind)) continue;
    let id = e.id;
    if (ids.has(id)) { id = `${e.id}-bin`; let n = 2; while (ids.has(id)) id = `${e.id}-bin${n++}`; }
    ids.add(id);
    out.push(id === e.id ? e : { ...e, id });
  }
  return out;
}

export { SweepTable };

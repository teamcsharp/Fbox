/**
 * Extraction planning (pure): from an anatomy entity of a source-available firmware, the transitive closure of
 * what it uses (call graph + identifier references + include graph), the boundary to its host, the files and line
 * ranges to copy, licences, resources and a portability verdict with reasons.
 *
 * Input is anatomy's own source model (`analyzeSourceTree`), so the closure rests on the same facts the Anatomy
 * panel shows. The closure is name-based: macros are not expanded, calls through pointers are followed only as far
 * as the pointer's table names its targets, and both sides of `#if` are taken (an over-approximation, stated as a
 * caveat). The compile of the extracted element with its adapter (composer.verify) is what proves the closure.
 */
import { evalConstExpr, simpleTokens, sizeofType, type Entity, type SourceContext } from '@fm1box/anatomy';
import type { AdapterNeed, ElementRole, EntityParamLike, ExtractionPlan, HostRequirement, PlanFile, PlanMember, ReimplementationProposal, Verdict } from './model.ts';
import { combineLicences, licenceFamily, licenceFromDocs, reusableFamily } from './licence.ts';
import { ADAPTER_LIBRARY, C_RESERVED, C_TYPE_WORDS, classifyExternal, mapControlName } from './world.ts';

/** Roles whose functions and globals are the host's side of the boundary: required, never copied. */
export const BOUNDARY_ROLES = new Set(['driver', 'platform', 'loader']);
/** Roles never used to resolve names (their definitions are not part of any firmware build). */
const IGNORED_ROLES = new Set(['test', 'host-sim', 'tool', 'web', 'doc', 'build', 'licence', 'config']);
/** Entry points and main loops: the host's, never copied unless picked themselves. */
const ENTRY_NAMES = /^(main|app_main|fm1_cstart|app_init|app_frame|app_render|_start|reset_handler|ldr_main|fm1box_app_\w+)$/;
/** Bytes of target code per source line of a function body (pi32v2 -Os, measured on the template build: inferred). */
export const CODE_BYTES_PER_LINE = 10;

/** What `planExtraction` needs. */
export interface PlanInput {
  key: string;
  firmware: { id: string; name: string; version: string; licence: string | null; world: string; revision: string | null };
  /** Anatomy source model of the tree (`analyzeSourceTree`); null for binary-only firmware. */
  ctx: SourceContext | null;
  entity: Entity;
  /** More symbols to seed the closure with (e.g. several screens of one page). */
  extraSeeds?: string[];
  /** Licensing documents of the tree (LICENSING.md, CREDITS.md, …) for files without a header. */
  docs?: Array<{ path: string; text: string }>;
  /** Hardware-profile controls (to map control constants to FM-1 control ids). */
  controls?: ReadonlyArray<{ id: string; type: string; label: string }>;
  /** Widget-study screen id of the same routine, when the study has one (canvas route). */
  widgetScreenId?: string | null;
  /** Firmware package available for emulation (binary-only reimplementation evidence). */
  hasPackage?: boolean;
}

interface Def { name: string; kind: PlanMember['kind']; file: number; line: number; endLine: number; isStatic: boolean; detail?: string }

/** Role of an anatomy entity kind for the composer. */
export function roleOfKind(kind: string): ElementRole {
  switch (kind) {
    case 'instrument': return 'instrument';
    case 'dsp': case 'voice': return 'dsp';
    case 'effect': return 'effect';
    case 'sequencer': case 'timing': return 'sequencer';
    case 'midi': return 'midi';
    case 'screen': return 'screen';
    case 'transition': return 'animation';
    case 'input': return 'control-map';
    case 'storage': return 'storage';
    case 'driver': case 'init': case 'routing': return 'driver';
    case 'widget': return 'widget';
    default: return 'other';
  }
}

/** Built-in FM1box instrument template that approximates a sound source, from its name and description. */
export function reimplementationTemplate(text: string): string {
  const t = text.toLowerCase();
  if (/\bfm\b|operator|dx7|\bfm[0-9]|algorithm/.test(t)) return 'fm1box.fmKeys';
  if (/analog|subtractive|\bsaw|svf|filter|bass|acid|lead/.test(t)) return 'fm1box.subBass';
  if (/drum|kit|perc|kick|snare|hat/.test(t)) return 'fm1box.drumKit';
  if (/pluck|string|physical|karplus|phys/.test(t)) return 'fm1box.pluck';
  if (/sample|slice|adpcm|rompler/.test(t)) return 'fm1box.sampler';
  if (/grain|granular|cloud/.test(t)) return 'fm1box.grainTexture';
  if (/wave|pad|wavetable|chip|lofi|organ|wheel|drawbar|formant|phase/.test(t)) return 'fm1box.wavePad';
  return 'fm1box.subBass';
}

const uniq = <T>(xs: Iterable<T>): T[] => [...new Set(xs)];

/** Lines [line, endLine] of a file (1-based, inclusive). */
function sliceLines(text: string, line: number, endLine: number): string {
  const lines = text.split(/\r?\n/);
  return lines.slice(Math.max(0, line - 1), Math.max(line, endLine)).join('\n');
}

/** End line of a #define that continues with backslashes. */
function macroEnd(text: string, line: number): number {
  const lines = text.split(/\r?\n/);
  let l = line;
  while (l <= lines.length && /\\\s*$/.test(lines[l - 1] ?? '')) l++;
  return l;
}

/** Identifier references of a C fragment, without field accesses, locals, parameters or keywords. */
export function referencedNames(text: string, knownTypes: ReadonlySet<string>, params: readonly string[] = []): { refs: Array<{ name: string; called: boolean; tag: boolean }>; locals: Set<string> } {
  const toks = simpleTokens(text);
  const locals = new Set<string>(params);
  const isType = (i: number): boolean => {
    const t = toks[i];
    if (!t || t.kind !== 'id') return false;
    return C_TYPE_WORDS.has(t.text) || knownTypes.has(t.text) || /_t$/.test(t.text) || (i > 0 && /^(struct|union|enum)$/.test(toks[i - 1]!.text));
  };
  // declarations: <type> [*|const]* name (= ; , [ ) )  and following ", name" in the same statement
  for (let i = 0; i < toks.length; i++) {
    if (!isType(i)) continue;
    let j = i + 1;
    while (toks[j] && (toks[j]!.text === '*' || toks[j]!.text === 'const' || toks[j]!.text === 'volatile' || toks[j]!.text === 'restrict')) j++;
    const name = toks[j];
    const after = toks[j + 1];
    if (!name || name.kind !== 'id' || !after) continue;
    if (!['=', ';', ',', '[', ')'].includes(after.text)) continue;
    if (C_TYPE_WORDS.has(name.text)) continue;
    locals.add(name.text);
    // more declarators of the same statement: , [*] name
    let k = j + 1, depth = 0;
    for (; k < toks.length; k++) {
      const s = toks[k]!.text;
      if (s === '(' || s === '[' || s === '{') depth++;
      else if (s === ')' || s === ']' || s === '}') { if (depth === 0) break; depth--; }
      else if (s === ';' && depth === 0) break;
      else if (s === ',' && depth === 0) {
        let q = k + 1;
        while (toks[q] && toks[q]!.text === '*') q++;
        if (toks[q]?.kind === 'id' && toks[q + 1] && ['=', ';', ',', '['].includes(toks[q + 1]!.text)) locals.add(toks[q]!.text);
      }
    }
  }
  const refs: Array<{ name: string; called: boolean; tag: boolean }> = [];
  const seen = new Set<string>();
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i]!;
    if (t.kind !== 'id') continue;
    const prev = toks[i - 1]?.text;
    if (prev === '.' || prev === '->') continue;
    if (C_RESERVED.has(t.text)) continue;
    // function-pointer declarators `(*name)(` declare a field / variable, they do not use a name
    if (prev === '*' && toks[i - 2]?.text === '(' && toks[i + 1]?.text === ')') continue;
    const tag = prev === 'struct' || prev === 'union' || prev === 'enum';
    if (!tag && locals.has(t.text)) continue;
    // goto labels / case labels of the form `name:` are rare in firmware code; designated initialisers were dropped above
    const called = toks[i + 1]?.text === '(';
    const k = `${t.text}|${tag}`;
    if (seen.has(k)) { if (called) { const r = refs.find((x) => x.name === t.text && x.tag === tag); if (r) r.called = true; } continue; }
    seen.add(k);
    refs.push({ name: t.text, called, tag });
  }
  return { refs, locals };
}

/** Compute the extraction plan of one entity. Deterministic for the same inputs. */
export function planExtraction(input: PlanInput): ExtractionPlan {
  const { ctx, entity } = input;
  const role = roleOfKind(entity.kind);
  const caveats: string[] = [];
  const reasons: string[] = [];
  const firmware = { ...input.firmware, key: input.key };
  const base: Omit<ExtractionPlan, 'verdict' | 'reasons' | 'adapters' | 'reimplementation' | 'confidence'> = {
    schema: 1, id: `${input.key}#${entity.id}`, firmware,
    entity: { id: entity.id, kind: entity.kind, name: entity.name, confidence: entity.confidence, summary: entity.summary },
    role, members: [], files: [],
    requires: { host: [], missingIncludes: [], context: [], buffers: [], state: { reads: [], writes: [] }, init: [], controls: [], storage: [], buildDefines: [], hostCalls: [] },
    provides: { functions: [], tables: [], params: (entity.params ?? []).map((p) => ({ ...p })) as EntityParamLike[], entry: [] },
    licences: { component: input.firmware.licence, pulledIn: [], resultIfAdded: '', reusable: false, notes: [] },
    budget: { codeBytes: 0, ramBytes: 0, flashDataBytes: 0, sectionBytes: {}, unknownSizes: [], confidence: 'inferred' },
    upstreamTests: [], caveats,
  };
  const reimplementation = proposeReimplementation(role, entity, input.widgetScreenId ?? null);

  // ---- no source: binary-only / docs-only ------------------------------------------------------------
  if (!ctx || !ctx.model.files.length) {
    const fam = licenceFamily(input.firmware.licence);
    reasons.push(`${input.firmware.name} ${input.firmware.version} has no source tree in this analysis: nothing can be copied (binary code is not lifted).`);
    const verdict: Verdict = reimplementation.kind === 'none' ? 'blocked' : 'reimplement';
    if (verdict === 'reimplement') reasons.push(`Alternative: ${reimplementation.why}`);
    else reasons.push('No FM1box-native route reproduces this kind of element; observe it in the emulator (twin.open) and rebuild it by hand.');
    base.licences = { ...base.licences, reusable: false, resultIfAdded: 'n/a (nothing copied)', notes: [`Licence of the original: ${input.firmware.licence ?? 'not stated'} (${fam}).`] };
    return { ...base, verdict, reasons, adapters: [], reimplementation, confidence: 'inferred' };
  }

  const model = ctx.model;
  const files = model.files;
  const roleOf = (f: number): string => files[f]!.role;
  const ignored = (f: number): boolean => IGNORED_ROLES.has(roleOf(f));
  const boundary = (f: number): boolean => BOUNDARY_ROLES.has(roleOf(f));
  const textOf = (f: number): string => ctx.readText(f);

  // ---- symbol index ------------------------------------------------------------------------------------
  const defs = new Map<string, Def[]>();
  const add = (d: Def): void => { (defs.get(d.name) ?? defs.set(d.name, []).get(d.name)!).push(d); };
  for (const f of model.functions) add({ name: f.name, kind: 'function', file: f.file, line: f.line, endLine: f.endLine, isStatic: f.isStatic, detail: f.signature });
  for (const g of model.globals) add({ name: g.name, kind: 'global', file: g.file, line: g.line, endLine: g.endLine, isStatic: g.isStatic, detail: g.type });
  const typeNames = new Set<string>();
  for (const [name, list] of ctx.typesByName) {
    for (const t of list) {
      if (t.type.anonymous && !name) continue;
      add({ name, kind: 'type', file: t.file, line: t.type.line, endLine: t.type.endLine, isStatic: false, detail: t.type.kind });
      if (t.type.kind === 'typedef' || t.type.kind === 'struct' || t.type.kind === 'union' || t.type.kind === 'enum') typeNames.add(name);
      for (const m of t.type.members ?? []) add({ name: m.name, kind: 'enum', file: t.file, line: t.type.line, endLine: t.type.endLine, isStatic: false, detail: name });
    }
  }
  for (const [name, list] of ctx.macrosByName) for (const m of list) add({ name, kind: 'macro', file: m.file, line: m.macro.line, endLine: macroEnd(textOf(m.file), m.macro.line), isStatic: false, detail: m.macro.body.slice(0, 80) });

  // reverse include closure: files that (transitively) include a file — the unity-build context of an include unit
  const includers = new Map<number, Set<number>>();
  files.forEach((_, i) => { for (const j of ctx.closure(i)) (includers.get(j) ?? includers.set(j, new Set()).get(j)!).add(i); });
  const includeUnit = (f: number): boolean => /\.c$/.test(files[f]!.path) && [...(includers.get(f) ?? [])].some((k) => !ignored(k) || roleOf(k) === 'test');

  const resolve = (name: string, from: number, tag: boolean): Def | null => {
    let cands = (defs.get(name) ?? []).filter((d) => !ignored(d.file));
    if (tag) cands = cands.filter((d) => d.kind === 'type');
    if (!cands.length) return null;
    const same = cands.filter((d) => d.file === from);
    if (same.length) return same.find((d) => d.kind !== 'macro') ?? same[0]!;
    const reach = new Set(ctx.closure(from));
    const inc = cands.filter((d) => reach.has(d.file));
    if (inc.length) return inc[0]!;
    const ctxFiles = includers.get(from) ?? new Set<number>();
    const sib = cands.filter((d) => ctxFiles.has(d.file) || [...ctxFiles].some((k) => ctx.closure(k).includes(d.file)));
    if (sib.length) return sib.find((d) => !boundary(d.file)) ?? sib[0]!;
    const pub = cands.filter((d) => !d.isStatic);
    return (pub.find((d) => !boundary(d.file)) ?? pub[0] ?? cands[0])!;
  };

  // ---- seeds ---------------------------------------------------------------------------------------------
  const evidence = entity.evidence.filter((e): e is Extract<Entity['evidence'][number], { type: 'source' }> => e.type === 'source');
  const evidenceFiles = new Set(evidence.map((e) => ctx.fileIndex.get(e.file)).filter((x): x is number => x !== undefined));
  const seedNames = uniq([...(entity.symbols ?? []), ...(input.extraSeeds ?? [])]);

  // ---- control handlers: the assignment is data (control -> action); the main loop around it is the host's ------
  if (role === 'control-map') {
    const wanted = new Set(seedNames.filter((n) => /^[A-Z][A-Z0-9_]+$/.test(n)));
    for (const e of evidence) {
      const fi = ctx.fileIndex.get(e.file);
      if (fi === undefined) continue;
      for (const fn of ctx.facts[fi]?.scan?.functions ?? []) {
        if (fn.line > e.endLine || fn.endLine < e.line) continue;
        for (const c of fn.controls) {
          if (wanted.size && !wanted.has(c.control)) continue;
          const mappedTo = input.controls ? mapControlName(c.control, input.controls) : null;
          // one row per control: the first use is the assignment (later uses forward it, e.g. to a link or LED)
          if (base.requires.controls.some((x) => x.control === c.control)) continue;
          base.requires.controls.push({ control: c.control, mappedTo, via: c.via, action: c.action.slice(0, 120), where: `${files[fi]!.path}:${c.line}` });
        }
      }
    }
    const mapped = base.requires.controls.filter((c) => c.mappedTo);
    base.licences = { component: input.firmware.licence, pulledIn: [], resultIfAdded: 'unchanged (control assignments are copied as data, no code)', reusable: true, notes: ['A control assignment is a fact about the original, not code: it is re-entered in the project\'s control map.'] };
    const verdict: Verdict = mapped.length ? 'adaptable' : base.requires.controls.length ? 'adaptable' : 'blocked';
    reasons.push(mapped.length
      ? `${mapped.length} control assignment(s) (${mapped.map((c) => `${c.control} -> ${c.mappedTo}`).slice(0, 4).join(', ')}) are copied into the project's control map; the composer host carries them out.`
      : base.requires.controls.length ? `${base.requires.controls.length} control use(s) found, but no FM-1 control of the same name: map them by hand.` : 'No control use was found in the entity\'s evidence.');
    caveats.push('Controls are mapped to FM-1 control ids by constant name (BTN_OCT_UP -> button.OCT_UP); the constants\' values are not compared with the profile (inferred).');
    return { ...base, verdict, reasons, adapters: [{ id: 'control-table', kind: 'input', description: 'Control-map entries in the project, executed by the composer host\'s control table (src/composer/composer_app.c).', generated: true }], reimplementation, confidence: 'inferred' };
  }
  const members = new Map<string, PlanMember & { def: Def }>();
  const keyOf = (d: Def): string => `${d.kind}:${d.name}:${d.file}:${d.line}`;
  const queue: Array<PlanMember & { def: Def }> = [];
  const push = (d: Def, reason: PlanMember['reason'], via?: string): void => {
    const k = keyOf(d);
    if (members.has(k)) return;
    const m = { name: d.name, kind: d.kind, file: files[d.file]!.path, line: d.line, endLine: d.endLine, isStatic: d.isStatic, reason, ...(via ? { via } : {}), def: d };
    members.set(k, m);
    queue.push(m);
  };
  for (const name of seedNames) {
    const cands = (defs.get(name) ?? []).filter((d) => !ignored(d.file));
    if (!cands.length) continue;
    const inEv = cands.filter((d) => evidenceFiles.has(d.file));
    for (const d of (inEv.length ? inEv : cands).slice(0, 2)) if (d.kind === 'function' || d.kind === 'global') push(d, 'seed');
  }
  for (const e of evidence) {
    const fi = ctx.fileIndex.get(e.file);
    if (fi === undefined || ignored(fi)) continue;
    for (const f of model.functions) if (f.file === fi && f.line <= e.endLine && f.endLine >= e.line && (f.endLine - f.line < 400 || seedNames.includes(f.name))) push({ name: f.name, kind: 'function', file: fi, line: f.line, endLine: f.endLine, isStatic: f.isStatic, detail: f.signature }, 'seed');
    for (const g of model.globals) if (g.file === fi && g.line <= e.endLine && g.endLine >= e.line) push({ name: g.name, kind: 'global', file: fi, line: g.line, endLine: g.endLine, isStatic: g.isStatic, detail: g.type }, 'seed');
  }
  // an entry point / main loop picked as part of a larger seed set is not copied: the composer host replaces it
  for (const [k, m] of [...members]) {
    const fn = m.kind === 'function' ? model.functions.find((f) => f.file === m.def.file && f.line === m.line) : null;
    if (fn && (ENTRY_NAMES.test(fn.name) || ctx.facts[fn.file]?.scan?.functions.find((x) => x.name === fn.name && x.line === fn.line)?.loopLine) && members.size > 1 && !(entity.symbols ?? [])[0]?.startsWith(fn.name)) {
      members.delete(k);
      const idx = queue.indexOf(m);
      if (idx >= 0) queue.splice(idx, 1);
      caveats.push(`${fn.name} (${m.file}:${m.line}) is an entry point / main loop: not copied, the composer host takes its place; its control handling is read as a control map.`);
    }
  }
  const seeds = [...members.values()].map((m) => m.name);

  // ---- closure ------------------------------------------------------------------------------------------
  const requirements = new Map<string, HostRequirement>();
  const require = (name: string, kind: HostRequirement['kind'], usedBy: string, definedAt: { role: string; path: string; line: number } | null): void => {
    let r = requirements.get(name);
    if (!r) {
      const cls = classifyExternal(name, input.firmware.world, definedAt);
      r = { symbol: name, kind, category: cls.category, definedAt: definedAt ? `${definedAt.path}:${definedAt.line}` : null, usedBy: [], adapter: cls.adapter, note: cls.note + (cls.closed ? ' [closed]' : '') };
      requirements.set(name, r);
    }
    if (r.usedBy.length < 6 && !r.usedBy.includes(usedBy)) r.usedBy.push(usedBy);
  };
  const unresolvedLower = new Map<string, string[]>();
  let processed = 0;
  const expandFile = new Set<number>();
  const run = (): void => {
    while (queue.length) {
      const m = queue.shift()!;
      processed++;
      const d = m.def;
      const mac = d.kind === 'macro' ? ctx.macrosByName.get(d.name)?.find((x) => x.file === d.file && x.macro.line === d.line)?.macro : undefined;
      const text = d.kind === 'macro' ? (mac?.body ?? '') : sliceLines(textOf(d.file), d.line, d.endLine);
      const { refs } = referencedNames(text, typeNames, mac?.params ?? []);
      for (const r of refs) {
        if (r.name === d.name) continue;
        const hit = resolve(r.name, d.file, r.tag);
        if (!hit) {
          if (r.tag || r.called || /^[A-Z][A-Z0-9_]+$/.test(r.name) || /_t$/.test(r.name)) require(r.name, r.called ? 'function' : r.tag || /_t$/.test(r.name) ? 'type' : /^[A-Z][A-Z0-9_]+$/.test(r.name) ? 'macro' : 'unknown', m.name, null);
          else (unresolvedLower.get(r.name) ?? unresolvedLower.set(r.name, []).get(r.name)!).push(m.name);
          continue;
        }
        const entry = hit.kind === 'function' && ENTRY_NAMES.test(hit.name);
        if ((boundary(hit.file) && (hit.kind === 'function' || hit.kind === 'global')) || entry) {
          require(hit.name, hit.kind === 'function' ? 'function' : 'global', m.name, { role: roleOf(hit.file), path: files[hit.file]!.path, line: hit.line });
          continue;
        }
        push(hit, 'uses', m.name);
      }
    }
  };
  run();

  // ---- copy mode per file (whole-file copies pull in the rest of the file: fixpoint) ------------------------
  const decideWhole = (f: number): boolean => {
    const p = files[f]!.path;
    if (boundary(f) || ignored(f)) return false;
    if (/\.h$/.test(p)) return !model.functions.some((fn) => fn.file === f && (ENTRY_NAMES.test(fn.name)));
    if (/\.c$/.test(p)) return includeUnit(f) && !model.functions.some((fn) => fn.file === f && (ENTRY_NAMES.test(fn.name) || (ctx.facts[f]?.scan?.functions.find((x) => x.name === fn.name && x.line === fn.line)?.loopLine ?? null) !== null));
    return false;
  };
  for (let pass = 0; pass < 6; pass++) {
    const touched = new Set([...members.values()].map((m) => m.def.file));
    let grew = false;
    for (const f of touched) {
      if (expandFile.has(f) || !decideWhole(f)) continue;
      expandFile.add(f);
      for (const list of defs.values()) for (const d of list) if (d.file === f && (d.kind === 'function' || d.kind === 'global' || d.kind === 'type' || d.kind === 'macro')) { const before = members.size; push(d, 'file'); if (members.size > before) grew = true; }
      // the whole file's local includes come along (headers / units inside the tree)
      for (const inc of files[f]!.includes) {
        if (boundary(inc) || ignored(inc)) continue;
        for (const list of defs.values()) for (const d of list) if (d.file === inc && (d.kind === 'type' || d.kind === 'macro' || d.kind === 'global' || d.kind === 'function')) { const before = members.size; push(d, 'file', files[f]!.path); if (members.size > before) grew = true; }
      }
    }
    run();
    if (!grew) break;
  }

  // ---- files -------------------------------------------------------------------------------------------------
  const byFile = new Map<number, Array<PlanMember & { def: Def }>>();
  for (const m of members.values()) (byFile.get(m.def.file) ?? byFile.set(m.def.file, []).get(m.def.file)!).push(m);
  const treeLicence = input.firmware.licence;
  const planFiles: PlanFile[] = [];
  for (const [f, ms] of [...byFile].sort((a, b) => files[a[0]]!.path.localeCompare(files[b[0]]!.path))) {
    const rec = files[f]!;
    let licence = rec.spdx ?? (rec.licenseHint ? rec.licenseHint.replace(/ \(text\)$/, '') : null);
    let licenceEvidence = rec.spdx ? `${rec.path}: SPDX header` : rec.licenseHint ? `${rec.path}: licence text in the header` : '';
    if (!licence) {
      const doc = licenceFromDocs(rec.path, input.docs ?? []);
      if (doc) { licence = doc.licence; licenceEvidence = `${doc.evidence} names ${rec.path.slice(rec.path.lastIndexOf('/') + 1)}`; }
      else { licence = treeLicence; licenceEvidence = treeLicence ? 'no header: the tree\'s licence applies' : 'no header and no tree licence'; }
    }
    const whole = expandFile.has(f) || (/\.h$/.test(rec.path) && decideWhole(f));
    const ranges = whole ? [[1, rec.lines] as [number, number]] : mergeRanges(ms.map((m) => [m.line, m.endLine] as [number, number]));
    planFiles.push({ path: rec.path, role: rec.role, licence, licenceEvidence, lines: rec.lines, copy: whole ? 'whole' : 'ranges', ranges, includeUnit: includeUnit(f), bytes: rec.bytes });
  }
  const memberList: PlanMember[] = [...members.values()].map(({ def: _d, ...m }) => m).sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);

  // ---- requirements: generated headers, contracts shown by the tree's own hosts --------------------------------
  const toolFiles = files.map((f, i) => ({ f, i })).filter((x) => x.f.role === 'tool' && /\.(py|js|mjs|ts|sh)$/.test(x.f.path));
  const testHosts = files.map((f, i) => ({ f, i })).filter((x) => x.f.role === 'test' && /\.c$/.test(x.f.path));
  for (const r of requirements.values()) {
    if (r.adapter || r.definedAt) continue;
    const gen = toolFiles.find((t) => new RegExp(`\\b${r.symbol}\\b`).test(textOf(t.i)));
    const host = testHosts.find((t) => { const d = defs.get(r.symbol); return d?.some((x) => x.file === t.i); });
    if (host) { r.category = 'host-contract'; r.note = `the host provides it; the tree's own test host defines it at ${host.f.path}:${defs.get(r.symbol)!.find((x) => x.file === host.i)!.line}`; }
    else if (gen) {
      r.category = 'generated';
      const port = ADAPTER_LIBRARY.find((t) => t.generator && gen.f.path.endsWith(t.generator));
      r.note = port ? `generated by ${gen.f.path} (only some configurations use it; the port writes the 44.1 kHz header)` : `generated by ${gen.f.path}`;
      if (port) r.adapter = port.id;
    }
  }
  for (const [name, users] of unresolvedLower) {
    const d = (defs.get(name) ?? []).find((x) => testHosts.some((t) => t.i === x.file));
    if (d) require(name, d.kind === 'global' ? 'global' : 'unknown', users[0]!, null), Object.assign(requirements.get(name)!, { category: 'host-contract', note: `the host provides it; the tree's own test host defines it at ${files[d.file]!.path}:${d.line}` });
  }
  if (unresolvedLower.size) caveats.push(`${unresolvedLower.size} lower-case name(s) are neither defined in the tree nor recognised as locals (${[...unresolvedLower.keys()].slice(0, 8).join(', ')}): read as locals / fields; the compile check catches a wrong guess.`);
  // build-time defines: macros of the closure guarded by #ifndef in the original and set with -D by the build files
  for (const m of memberList.filter((x) => x.kind === 'macro')) {
    const fi = ctx.fileIndex.get(m.file)!;
    const prev = textOf(fi).split(/\r?\n/)[m.line - 2] ?? '';
    void prev;
    if (model.build.defines.some((d) => d === m.name || d.startsWith(`${m.name}=`))) {
      const body = ctx.macrosByName.get(m.name)?.find((x) => x.file === fi)?.macro.body ?? null;
      base.requires.buildDefines.push({ name: m.name, default: body, where: `${m.file}:${m.line}` });
    }
  }
  // missing local includes of copied files
  for (const pf of planFiles) {
    const rec = files[ctx.fileIndex.get(pf.path)!]!;
    for (const inc of rec.missingLocalIncludes) {
      const base0 = inc.slice(inc.lastIndexOf('/') + 1);
      const gen = toolFiles.find((t) => textOf(t.i).includes(base0));
      base.requires.missingIncludes.push({ include: inc, from: pf.path, generator: gen ? gen.f.path : null });
    }
  }
  // includes of the evidence files that are absent (e.g. a submodule): the element's own code may be missing
  if (!members.size) {
    for (const fi of evidenceFiles) for (const inc of files[fi]!.missingLocalIncludes) base.requires.missingIncludes.push({ include: inc, from: files[fi]!.path, generator: null });
  }

  // ---- state, context, controls, storage, buffers, init ---------------------------------------------------------
  const memberNames = new Set(memberList.map((m) => m.name));
  const fnTextCache = new Map<number, string>();
  const fnText = (id: number): string => { let t = fnTextCache.get(id); if (t === undefined) { const f = model.functions[id]!; t = sliceLines(textOf(f.file), f.line, f.endLine); fnTextCache.set(id, t); } return t; };
  for (const g of memberList.filter((m) => m.kind === 'global')) {
    const gi = model.globals.find((x) => x.name === g.name && files[x.file]!.path === g.file && x.line === g.line);
    if (gi?.isConst) continue;
    const re = new RegExp(`\\b${g.name}\\b\\s*(?:\\[[^\\]]*\\]\\s*)?(?:=[^=]|\\+\\+|--|[-+*/|&^]=)`);
    const writers = model.functions.filter((f) => !memberNames.has(f.name) && !ignored(f.file) && f.file === ctx.fileIndex.get(g.file) && re.test(fnText(f.id))).map((f) => f.name);
    if (writers.length) {
      base.requires.state.writes.push(`${g.name} (written by ${writers.slice(0, 3).join(', ')} in the original, not copied)`);
      require(g.name, 'global', g.name, null);
      Object.assign(requirements.get(g.name)!, { category: 'state', adapter: 'state.composer', definedAt: `${g.file}:${g.line}`, note: `copied with the element, but the original sets it in ${writers.slice(0, 3).join(', ')}: the adapter writes it from the composer state` });
    }
  }
  for (const r of requirements.values()) if (r.kind === 'global' && r.category !== 'state') base.requires.state.reads.push(`${r.symbol}${r.definedAt ? ` (${r.definedAt})` : ''}`);
  for (const m of memberList.filter((x) => x.kind === 'function')) {
    const fi = ctx.fileIndex.get(m.file)!;
    const fn = ctx.facts[fi]?.scan?.functions.find((x) => x.name === m.name && x.line === m.line);
    if (!fn) continue;
    for (const a of fn.attrs) if (/AUDIO|ISR|IRQ|RAM|FAST|interrupt/i.test(a)) base.requires.context.push(`${m.name}: ${a}`);
    if (/isr|irq|_audio$|render/i.test(m.name)) base.requires.context.push(`${m.name}: named as an interrupt / audio-render routine`);
    for (const c of fn.controls) base.requires.controls.push({ control: c.control, mappedTo: input.controls ? mapControlName(c.control, input.controls) : null, via: c.via, action: c.action.slice(0, 100), where: `${m.file}:${c.line}` });
    if (/init/i.test(m.name)) base.requires.init.push(`${m.name} (${m.file}:${m.line})`);
  }
  for (const r of requirements.values()) {
    if (r.category === 'storage') base.requires.storage.push({ symbol: r.symbol, detail: r.note, where: r.definedAt ?? r.usedBy.join(', ') });
    if (r.category === 'timer' || r.category === 'audio') base.requires.context.push(`${r.symbol}: ${r.note}`);
  }
  base.requires.context = uniq(base.requires.context).slice(0, 30);
  for (const g of memberList.filter((m) => m.kind === 'global')) {
    const gi = model.globals.find((x) => x.name === g.name && files[x.file]!.path === g.file && x.line === g.line);
    if (!gi) continue;
    const bytes = gi.sizeBytes ?? sizeFromDims(gi.type, gi.dims, ctx.consts, ctx.macrosByName);
    if (gi.section || (bytes ?? 0) >= 256) base.requires.buffers.push({ name: gi.name, bytes, section: gi.section, where: `${g.file}:${g.line}` });
  }
  // how the original's own host code calls the seeds (order, arguments, before / inside its main loop)
  for (const s of memberList.filter((m) => m.reason === 'seed' && m.kind === 'function')) {
    const id = model.functions.find((f) => f.name === s.name && files[f.file]!.path === s.file && f.line === s.line)?.id;
    if (id === undefined) continue;
    for (const caller of model.functions.filter((f) => f.callees.includes(id) && !memberNames.has(f.name) && !ignored(f.file))) {
      const facts = ctx.facts[caller.file]?.scan?.functions.find((x) => x.name === caller.name && x.line === caller.line);
      for (const c of facts?.calls.filter((x) => x.name === s.name) ?? []) {
        base.requires.hostCalls.push({ fn: s.name, caller: caller.name, where: `${files[caller.file]!.path}:${c.line}`, line: c.line, args: c.args ?? [], beforeLoop: facts!.loopLine !== null && c.line < facts!.loopLine, inLoop: !!c.loop });
      }
    }
  }
  base.requires.hostCalls.sort((a, b) => a.where.localeCompare(b.where) || a.line - b.line);

  // ---- provides ----------------------------------------------------------------------------------------------
  base.provides.entry = seeds;
  base.provides.functions = memberList.filter((m) => m.kind === 'function' && (m.reason === 'seed' || !m.isStatic)).map((m) => m.name);
  base.provides.tables = memberList.filter((m) => m.kind === 'global' && model.globals.some((g) => g.name === m.name && g.isConst)).map((m) => m.name);

  // ---- budget ------------------------------------------------------------------------------------------------
  for (const m of memberList) {
    if (m.kind === 'function') base.budget.codeBytes += Math.max(1, m.endLine - m.line + 1) * CODE_BYTES_PER_LINE;
    if (m.kind !== 'global') continue;
    const gi = model.globals.find((x) => x.name === m.name && files[x.file]!.path === m.file && x.line === m.line);
    if (!gi) continue;
    const size = gi.sizeBytes ?? sizeFromDims(gi.type, gi.dims, ctx.consts, ctx.macrosByName);
    if (size === null) { base.budget.unknownSizes.push(m.name); continue; }
    if (gi.section && !/rodata|text/.test(gi.section)) base.budget.sectionBytes[gi.section] = (base.budget.sectionBytes[gi.section] ?? 0) + size;
    else if (gi.isConst) base.budget.flashDataBytes += size;
    else base.budget.ramBytes += size;
  }

  // ---- licences ----------------------------------------------------------------------------------------------
  const copied = planFiles.filter((f) => f.copy !== 'none');
  const byLic = new Map<string, string[]>();
  for (const f of copied) (byLic.get(f.licence ?? 'none') ?? byLic.set(f.licence ?? 'none', []).get(f.licence ?? 'none')!).push(f.path);
  base.licences.pulledIn = [...byLic].map(([licence, fs]) => ({ licence, files: fs, family: licenceFamily(licence === 'none' ? null : licence) }));
  const combo = combineLicences(copied.map((f) => ({ element: f.path, licence: f.licence })));
  base.licences.resultIfAdded = combo.result;
  base.licences.reusable = copied.length > 0 && copied.every((f) => reusableFamily(licenceFamily(f.licence)));
  base.licences.notes = [...combo.notes, ...combo.conflicts];

  // ---- upstream tests -------------------------------------------------------------------------------------------
  const copiedIdx = new Set(copied.map((f) => ctx.fileIndex.get(f.path)!));
  for (const t of testHosts) {
    const reach = ctx.closure(t.i);
    if (!reach.some((x) => copiedIdx.has(x))) continue;
    const dir = t.f.path.slice(0, t.f.path.lastIndexOf('/') + 1);
    const golden = files.find((f) => f.path.startsWith(dir) && /golden/i.test(f.path.slice(dir.length)) && !f.path.slice(dir.length).includes('/'));
    base.upstreamTests.push({ file: t.f.path, golden: golden?.path ?? null });
  }

  // ---- adapters + verdict --------------------------------------------------------------------------------------
  const host = [...requirements.values()].sort((a, b) => a.category.localeCompare(b.category) || a.symbol.localeCompare(b.symbol));
  base.requires.host = host;
  base.members = memberList;
  base.files = planFiles;
  const adapters: AdapterNeed[] = [];
  const addAdapter = (a: AdapterNeed): void => { if (!adapters.some((x) => x.id === a.id)) adapters.push(a); };
  for (const r of host) {
    if (!r.adapter || r.adapter === 'compiler') continue;
    const t = ADAPTER_LIBRARY.find((x) => x.id === r.adapter);
    if (t) addAdapter({ id: t.id, kind: t.kind === 'libc' ? 'manual' : t.kind, description: t.description, generated: true, evidence: t.evidence });
  }
  if (base.requires.buildDefines.length) addAdapter({ id: 'defines.build', kind: 'defines', description: `Build-time defines: ${base.requires.buildDefines.map((d) => d.name).join(', ')}`, generated: true });
  if (memberList.some((m) => (m.kind === 'function' || m.kind === 'global') && !m.isStatic)) addAdapter({ id: 'namespace', kind: 'namespace', description: `Non-static symbols are prefixed per element so two firmwares' names cannot collide: ${memberList.filter((m) => (m.kind === 'function' || m.kind === 'global') && !m.isStatic).slice(0, 8).map((m) => m.name).join(', ')}`, generated: true });
  const manual = host.filter((r) => !r.adapter && r.category !== 'libc');
  for (const r of manual.slice(0, 20)) addAdapter({ id: `manual:${r.symbol}`, kind: 'manual', description: `Provide ${r.kind} ${r.symbol} (${r.category}): ${r.note}${r.definedAt ? `; the original's is at ${r.definedAt}` : ''}`, generated: false });
  for (const mi of base.requires.missingIncludes) if (mi.generator && !adapters.some((a) => a.kind === 'tables')) addAdapter({ id: `include:${mi.include}`, kind: 'include-shim', description: `${mi.include} is generated by ${mi.generator}`, generated: false });
  const libcMissing = host.filter((r) => r.category === 'libc' && !r.adapter);

  let verdict: Verdict;
  const closed = host.filter((r) => /\[closed\]/.test(r.note));
  const fam = licenceFamily(treeLicence);
  const nonReusable = copied.filter((f) => !reusableFamily(licenceFamily(f.licence)));
  const missingSource = base.requires.missingIncludes.filter((m) => !m.generator);
  if (!members.size) {
    verdict = 'blocked';
    reasons.push(`No definition of ${seedNames.slice(0, 4).join(', ') || entity.name} was found in the analysed tree.`);
    if (missingSource.length) reasons.push(`The code is in files that are not in this checkout: ${missingSource.map((m) => `${m.include} (included from ${m.from})`).slice(0, 4).join('; ')}. Typically an absent git submodule.`);
    reasons.push(`Alternative: extract it from a tree that contains its source, or ${reimplementation.kind !== 'none' ? reimplementation.why : 'rebuild it by hand'}.`);
  } else if (!reusableFamily(fam) && fam !== 'weak-copyleft' && !copied.every((f) => reusableFamily(licenceFamily(f.licence)))) {
    verdict = reimplementation.kind === 'none' ? 'blocked' : 'reimplement';
    reasons.push(`The firmware's terms (${treeLicence ?? 'no licence stated'}) do not allow reusing its code: ${nonReusable.length} of ${copied.length} file(s) cannot be copied.`);
    reasons.push(reimplementation.kind === 'none' ? 'No FM1box-native route reproduces it.' : `Proposed: ${reimplementation.why}`);
  } else if (nonReusable.length) {
    verdict = reimplementation.kind === 'none' ? 'blocked' : 'reimplement';
    reasons.push(`Files with terms that forbid reuse are in the closure: ${nonReusable.map((f) => `${f.path} (${f.licence ?? 'no licence'})`).slice(0, 4).join('; ')}.`);
    reasons.push(reimplementation.kind === 'none' ? 'Leave those parts out or ask their authors.' : `Proposed: ${reimplementation.why}`);
  } else if (closed.length) {
    verdict = 'reimplement';
    reasons.push(`It calls into a closed library: ${closed.map((r) => r.symbol).slice(0, 5).join(', ')}. That code is not source and cannot be copied.`);
    reasons.push(`Proposed: ${reimplementation.why}`);
  } else if (missingSource.length && host.some((r) => r.category === 'unknown')) {
    verdict = 'blocked';
    reasons.push(`Source the element needs is missing from the tree: ${missingSource.map((m) => m.include).join(', ')}, and ${host.filter((r) => r.category === 'unknown').length} name(s) it uses are defined nowhere.`);
    reasons.push(`Alternative: ${reimplementation.kind !== 'none' ? reimplementation.why : 'obtain the missing files'}.`);
  } else {
    const needs = host.filter((r) => r.category !== 'libc' || !r.adapter);
    if (!needs.length && !base.requires.missingIncludes.length && !base.requires.buildDefines.length) {
      verdict = 'portable';
      reasons.push(`The closure (${memberList.length} definitions in ${copied.length} file(s)) is self-contained: it uses nothing of its host beyond ${host.length ? host.map((r) => r.symbol).join(', ') : 'plain C'}.`);
      reasons.push('Portable only means no adapter is needed; it still has to pass composer.verify (compile + run) before it is called working.');
    } else {
      verdict = 'adaptable';
      const gen = adapters.filter((a) => a.generated && a.kind !== 'namespace');
      const man = adapters.filter((a) => !a.generated);
      reasons.push(`Reusable (${copied.map((f) => f.licence).filter((x, i, a) => a.indexOf(x) === i).join(', ')}), but it depends on its host: ${needs.length} name(s) — ${summarizeCats(needs)}.`);
      if (gen.length) reasons.push(`Generated adapters cover ${gen.map((a) => a.id).join(', ')}.`);
      if (man.length) reasons.push(`Manual adapter work remains for ${man.length} item(s): ${man.slice(0, 5).map((a) => a.id.replace(/^manual:/, '')).join(', ')}${man.length > 5 ? ', …' : ''}.`);
      if (libcMissing.length) reasons.push(`C library calls without a target implementation: ${libcMissing.map((r) => r.symbol).join(', ')}.`);
    }
  }
  if (base.requires.controls.length && verdict !== 'blocked') reasons.push(`Its control assignments (${base.requires.controls.length}) can also be copied as data into the project's control map (no code).`);
  caveats.push('Call and reference edges are name-based; macros are not expanded and both sides of #if are followed (over-approximation).');
  if (model.functions.some((f) => memberNames.has(f.name) && f.indirectCalls > 0)) caveats.push('Some copied functions call through pointers: their targets are followed only where a copied table names them.');
  const confidence = entity.confidence === 'verified-source' && verdict !== 'blocked' ? 'inferred' : entity.confidence === 'unknown' ? 'unknown' : 'inferred';
  return { ...base, verdict, reasons, adapters, reimplementation: verdict === 'reimplement' || verdict === 'blocked' || reimplementation.kind !== 'none' ? reimplementation : null, confidence };
}

function summarizeCats(rs: HostRequirement[]): string {
  const by = new Map<string, string[]>();
  for (const r of rs) (by.get(r.category) ?? by.set(r.category, []).get(r.category)!).push(r.symbol);
  return [...by].map(([c, s]) => `${c}: ${s.slice(0, 6).join(', ')}${s.length > 6 ? ` +${s.length - 6}` : ''}`).join('; ');
}

/** Size of a global whose dimensions name macros the scanner could not evaluate in its own file (e.g. CV_MAX). */
function sizeFromDims(type: string, dims: string[], consts: Map<string, number>, macros: SourceContext['macrosByName']): number | null {
  const base = sizeofType(type.replace(/^(static|const|volatile|\s)+/g, '').trim());
  if (base === null) return null;
  let n = base;
  const env = (k: string, depth = 0): number | null => {
    const c = consts.get(k);
    if (c !== undefined) return c;
    const body = macros.get(k)?.find((m) => !m.macro.params)?.macro.body;
    return body && depth < 4 ? evalConstExpr(body.replace(/\b(\d+)[uUlL]+\b/g, '$1'), (x) => env(x, depth + 1)) : null;
  };
  for (const d of dims) {
    const v = evalConstExpr(d.replace(/\b(\d+)[uUlL]+\b/g, '$1'), (k) => env(k));
    if (v === null) return null;
    n *= v;
  }
  return n;
}

/** Merge overlapping / adjacent line ranges. */
export function mergeRanges(rs: Array<[number, number]>): Array<[number, number]> {
  const s = [...rs].sort((a, b) => a[0] - b[0]);
  const out: Array<[number, number]> = [];
  for (const r of s) {
    const last = out[out.length - 1];
    if (last && r[0] <= last[1] + 1) last[1] = Math.max(last[1], r[1]);
    else out.push([r[0], r[1]]);
  }
  return out;
}

/** The FM1box-native replacement the composer proposes for a role (no code of the original is used). */
export function proposeReimplementation(role: ElementRole, entity: Pick<Entity, 'name' | 'summary'>, widgetScreenId: string | null): ReimplementationProposal {
  switch (role) {
    case 'instrument': case 'dsp': case 'effect': {
      const template = reimplementationTemplate(`${entity.name} ${entity.summary}`);
      return { kind: 'dsp-graph', template, why: `an FM1box DSP graph from the built-in template ${template}, tuned by ear and by composer.verify's audio comparison against the original in the emulator (an approximation, not a copy)` };
    }
    case 'screen': case 'widget':
      return widgetScreenId
        ? { kind: 'canvas-component', widgetScreenId, why: 'an editable FM1box canvas component rebuilt by the widget study (anatomy.widgetToComponent): widgets, not code' }
        : { kind: 'canvas-component', why: 'an FM1box screen drawn in the canvas editor from a screenshot of the original in the emulator' };
    case 'control-map': return { kind: 'control-map', why: 'the same control assignments entered in the project\'s control map (data, not code)' };
    case 'animation': return { kind: 'motion', why: 'an FM1box motion (slide / fade / wipe) with the original\'s timing measured in the emulator' };
    default: return { kind: 'none', why: 'no FM1box-native equivalent' };
  }
}

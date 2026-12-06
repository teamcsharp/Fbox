/**
 * Editable reconstruction (pure): map recognised entities of a source-available firmware into the fBox project
 * model. Instruments become `source` instruments that reference the original files, pages become screen stubs,
 * control tests become control-map entries — each with provenance and licence, plus a report of what could not
 * be mapped. Nothing here regenerates the firmware's code or layout.
 */
import type { Command, ControlMapping, Instrument, Op, Project, Provenance, Screen } from '@fm1box/project-model';
import { evidenceLabel, slugify } from './model.ts';
import type { AnalysisSummary, Entity } from './model.ts';

/** Options of {@link planImport}. */
export interface ImportOptions {
  /** Hardware controls of the project's profile (id, type, label). */
  controls: ReadonlyArray<{ id: string; type: string; label: string }>;
  /** Limit what is imported. Default: everything recognised. */
  include?: { instruments?: boolean; screens?: boolean; controls?: boolean };
  /** Restrict to these entity ids. */
  entityIds?: string[];
  maxScreens?: number;
  role?: 'base' | 'donor';
}

/** What an import mapped, what it could not map and why, with the licence note. */
export interface ImportReport {
  firmwareId: string;
  version: string;
  allowed: boolean;
  /** Why nothing was imported (binary-only, docs-only). */
  refusal: string | null;
  instruments: Array<{ id: string; name: string; params: number; entityId: string }>;
  screens: Array<{ id: string; name: string; entityId: string }>;
  controlMappings: Array<{ id: string; controlId: string; action: string; entityId: string }>;
  firmwareRefAdded: boolean;
  licence: string | null;
  licenceNote: string | null;
  unmapped: Array<{ entityId: string; name: string; reason: string }>;
  notes: string[];
}

const CONTROL_ALIASES: Record<string, string> = { OCTDN: 'OCT_DOWN', OCTDOWN: 'OCT_DOWN', OCT_DN: 'OCT_DOWN', OCTUP: 'OCT_UP', SEL: 'SCL', SCALE: 'SCL', K1: 'KNOB1', K2: 'KNOB2', K3: 'KNOB3', K4: 'KNOB4', KNOB_1: 'KNOB1', KNOB_2: 'KNOB2', KNOB_3: 'KNOB3', KNOB_4: 'KNOB4', PRESET: 'PRESETS', ALGO: 'ALGORITHM', GLOBAL: 'GLO' };

/** Map a control constant from firmware source (`BTN_PLAY`, `B_OCTDN`, `EN_K1`, `ENC_PRESETS`) to a hardware control id. */
export function mapControlConstant(name: string, controls: ImportOptions['controls']): { id: string; via: string } | null {
  const m = /^(BTN|BUTTON|BUT|B|ENC|EN|ENCODER|KNOB|POT)_(.+)$/.exec(name);
  if (!m) return null;
  const isEnc = /^EN/.test(m[1]!) || m[1] === 'KNOB';
  let key = m[2]!;
  if (m[1] === 'KNOB' && /^\d$/.test(key)) key = `KNOB${key}`;
  const viaAlias = CONTROL_ALIASES[key] && !(isEnc && key === 'SEL');
  if (viaAlias) key = CONTROL_ALIASES[key]!;
  if (isEnc && key === 'SEL') key = 'SELECT';
  const want = key.replace(/_/g, '');
  const pool = controls.filter((c) => (isEnc ? c.type === 'encoder' : m[1] === 'POT' ? c.type === 'pot' : c.type === 'button'));
  const hit = pool.find((c) => c.id.split('.')[1]?.replace(/_/g, '') === want) ?? pool.find((c) => c.label.toUpperCase().replace(/[^A-Z0-9]/g, '') === want) ?? (key === 'OCT_DOWN' ? pool.find((c) => c.label === 'OCT-') : key === 'OCT_UP' ? pool.find((c) => c.label === 'OCT+') : undefined);
  return hit ? { id: hit.id, via: viaAlias ? `alias ${m[2]} = ${key}` : 'name match' } : null;
}

/** Plan source-backed instruments (including explicitly labeled candidates), screen stubs and controls. Existing instrument references are preserved; candidate classification is retained in provenance and is not a playback guarantee. */
export function planImport(summary: AnalysisSummary, entities: readonly Entity[], project: Project, opts: ImportOptions): { command: Command | null; report: ImportReport } {
  const report: ImportReport = { firmwareId: summary.firmwareId, version: summary.version, allowed: false, refusal: null, instruments: [], screens: [], controlMappings: [], firmwareRefAdded: false, licence: summary.license, licenceNote: null, unmapped: [], notes: [] };
  if (!summary.hasSource || summary.capabilityClass === 'binary-only' || summary.capabilityClass === 'docs-only') {
    report.refusal = summary.capabilityClass === 'docs-only'
      ? `${summary.name} ${summary.version} is documentation / notes only: there is nothing to import.`
      : `${summary.name} ${summary.version} was analysed as a binary only. Its instruments, screens and control handling are known as addresses, strings and heuristics, not as source: there is nothing editable to import. Binary inspection (anatomy.functions, anatomy.disassemble, anatomy.strings, anatomy.assets) and emulation in the Twin are the available paths; an editable version needs the maker's source or an independent reimplementation.`;
    return { command: null, report };
  }
  report.allowed = true;
  const want = { instruments: opts.include?.instruments !== false, screens: opts.include?.screens !== false, controls: opts.include?.controls !== false };
  const only = opts.entityIds ? new Set(opts.entityIds) : null;
  const fwSlug = slugify(summary.firmwareId, 32);
  const base: Provenance = { origin: `anatomy:${summary.firmwareId}`, revision: summary.revision ?? undefined, license: summary.license ?? undefined, confidence: 'verified-source', url: undefined, sha256: summary.contentHash.slice(0, 64), note: undefined, path: undefined };
  const prov = (e: Entity): Provenance => ({ ...base, path: e.evidence[0]?.type === 'source' ? `${e.evidence[0].file}:${e.evidence[0].line}` : undefined, confidence: e.confidence, note: `${e.extractor}; analysis ${summary.key}` });
  const ops: Op[] = [];
  const taken = new Set([...Object.keys(project.instruments), ...Object.keys(project.screens)]);
  const uid = (prefix: string, name: string): string => { let id = `${prefix}_${fwSlug}_${slugify(name, 28)}`.replace(/-/g, '_'); let n = 2; while (taken.has(id)) id = `${prefix}_${fwSlug}_${slugify(name, 24)}_${n++}`.replace(/-/g, '_'); taken.add(id); return id; };
  const paramSchemas: Record<string, unknown> = {};

  // ---- instruments ---------------------------------------------------------------------------
  if (want.instruments) {
    for (const e of entities) {
      if (e.kind !== 'instrument' || (only && !only.has(e.id))) continue;
      if (e.confidence === 'unknown') continue;
      if (e.attrs?.paramTable === true || e.extractor === 'felucca.engine-registry') continue; // tables are folded into their instrument; registries are indexes
      if(e.attrs?.hostSimulation)continue;
      if(e.confidence!=='verified-source'&&entities.some(known=>known.kind==='instrument'&&known.confidence==='verified-source'&&!known.attrs?.paramTable&&e.symbols?.some(symbol=>known.symbols?.includes(symbol))))continue;
      if(Object.values(project.instruments).some(instrument=>instrument.sourceRef?.firmwareId===summary.firmwareId&&instrument.sourceRef?.symbol===e.symbols?.[0]))continue;
      const files = [...new Set(e.evidence.filter((x) => x.type === 'source').map((x) => (x as { file: string }).file))];
      if (!files.length) { report.unmapped.push({ entityId: e.id, name: e.name, reason: 'no source location' }); continue; }
      const id = uid('ins', e.name);
      const params = e.params ?? [];
      const values: Record<string, number> = {};
      const seen = new Set<string>();
      const schema = params.map((p) => { let pid = slugify(p.name, 24).replace(/-/g, '_') || 'p'; let n = 2; while (seen.has(pid)) pid = `${pid}_${n++}`; seen.add(pid); values[pid] = p.default; return { id: pid, name: p.name, type: 'int', min: p.min, max: p.max, default: p.default, ...(p.unit ? { unit: p.unit } : {}) }; });
      const ins: Instrument = { id, name: e.name, category: e.confidence==='verified-source'?'imported':'unverified', kind: 'source', sourceRef: { firmwareId: summary.firmwareId, symbol: e.symbols?.[0], files }, presets: params.length ? [{ id: `${id}_defaults`, name: 'Source defaults', values }] : [], screenIds: [], provenance: {...prov(e),note:`${e.summary} ${e.extractor}; analysis ${summary.key}. Source review entry; no independent DSP graph recovered.`} };
      ops.push({ op: 'set', path: ['instruments', id], value: ins });
      if (schema.length) paramSchemas[id] = schema;
      report.instruments.push({ id, name: e.name, params: params.length, entityId: e.id });
      if (!params.length) report.notes.push(`${e.name}: imported without a parameter list (none was found in the open source).`);
    }
  }

  // ---- screens ------------------------------------------------------------------------------
  if (want.screens) {
    const cands = entities.filter((e) => e.kind === 'screen' && e.confidence !== 'unknown' && (!only || only.has(e.id)) && (/page-enum/.test(e.extractor) || e.extractor === 'heuristic.draw-function'));
    const max = opts.maxScreens ?? 60;
    let order = project.screenOrder.length;
    let first: string | null = null;
    for (const e of cands.slice(0, max)) {
      if (e.attrs?.hostSimulation) { report.unmapped.push({ entityId: e.id, name: e.name, reason: 'belongs to a host simulation, not the device firmware' }); continue; }
      const id = uid('scr', e.name);
      const where = e.evidence.slice(0, 3).map(evidenceLabel).join('; ');
      const screen: Screen = {
        id, name: e.name, kind: 'screen', background: '#000000', widgets: [],
        notes: `Stub imported from ${summary.name} ${summary.version} (${summary.firmwareId}). ${e.summary} Evidence: ${where}. Confidence: ${e.confidence} (${e.extractor}). Licence of the original: ${summary.license ?? 'not stated'}. No layout was recovered: redraw it, the original draws with its own code.`,
      };
      ops.push({ op: 'set', path: ['screens', id], value: screen }, { op: 'insert', path: ['screenOrder'], index: order++, value: id });
      first ??= id;
      report.screens.push({ id, name: e.name, entityId: e.id });
    }
    if (first && !project.flow.initial) ops.push({ op: 'set', path: ['flow', 'initial'], value: first });
    for (const e of cands.slice(max)) report.unmapped.push({ entityId: e.id, name: e.name, reason: `over the limit of ${max} screens per import` });
    for (const e of entities) if (e.kind === 'screen' && e.confidence !== 'unknown' && !cands.includes(e) && (!only || only.has(e.id)) && e.extractor !== 'heuristic.name') report.unmapped.push({ entityId: e.id, name: e.name, reason: 'a UI API function or contract hook, not a page' });
  }

  // ---- control map ----------------------------------------------------------------------------
  if (want.controls) {
    let idx = project.controlMap.length;
    for (const e of entities) {
      if (e.kind !== 'input' || e.extractor !== 'generic.control-use' || (only && !only.has(e.id))) continue;
      if (e.attrs?.hostSimulation) continue;
      const constant = String(e.attrs?.control ?? '');
      const hw = mapControlConstant(constant, opts.controls);
      if (!hw) { report.unmapped.push({ entityId: e.id, name: e.name, reason: `no hardware control matches the constant ${constant}` }); continue; }
      const ev = e.evidence[0];
      const quoted = /`([^`]*)`/.exec(e.summary)?.[1] ?? '';
      const nav = /\b(page|screen|view|mode|menu)\s*(\^=|=)\s*([A-Za-z0-9_]+)/.exec(quoted);
      const type: ControlMapping['action']['type'] = nav ? 'navigate' : /transport|clock_toggle|play|stop/i.test(quoted) ? 'transport' : /preset|program/i.test(quoted) ? 'preset' : 'custom';
      const id = `map_${fwSlug}_${slugify(constant, 24)}`.replace(/-/g, '_');
      const mapping: ControlMapping = { id, controlId: hw.id, event: hw.id.startsWith('encoder') ? 'turn' : 'press', scope: '*', action: { type, ref: nav ? nav[3]! : ev ? `${summary.firmwareId}:${evidenceLabel(ev)}` : summary.firmwareId } };
      if (project.controlMap.some((m) => m.id === id)) { report.unmapped.push({ entityId: e.id, name: e.name, reason: 'already imported' }); continue; }
      ops.push({ op: 'insert', path: ['controlMap'], index: idx++, value: mapping });
      report.controlMappings.push({ id, controlId: hw.id, action: `${type}${nav ? ` → ${nav[3]}` : ''} (${hw.via})`, entityId: e.id });
    }
    if (report.controlMappings.length) report.notes.push('Control mappings record which control the source tests and where; the action type is a reading of the guarded statement, not a behavioural guarantee.');
  }

  if (!ops.length) { report.notes.push('Nothing recognised could be mapped.'); return { command: null, report }; }

  // ---- firmware reference, provenance, licence, parameter schemas ------------------------------
  if (!project.firmware.some((f) => f.id === summary.firmwareId && f.version === summary.version)) {
    ops.push({ op: 'insert', path: ['firmware'], index: project.firmware.length, value: { id: summary.firmwareId, name: summary.name, version: summary.version, role: opts.role ?? 'donor', capability: summary.capabilityClass, provenance: { ...base, note: `analysis ${summary.key}` } } });
    report.firmwareRefAdded = true;
  }
  ops.push({ op: 'insert', path: ['provenance'], index: project.provenance.length, value: { ...base, note: `anatomy.importToProject: ${report.instruments.length} instruments, ${report.screens.length} screen stubs, ${report.controlMappings.length} control mappings from ${summary.name} ${summary.version}` } });
  if (summary.license && !project.licenses.some((l) => l.spdx === summary.license && l.scope.includes(summary.firmwareId))) {
    ops.push({ op: 'insert', path: ['licenses'], index: project.licenses.length, value: { spdx: summary.license, scope: `components imported from ${summary.firmwareId} ${summary.version}` } });
    if (/GPL/i.test(summary.license)) report.licenceNote = `The imported items reference ${summary.license} source: a firmware built from them is covered by ${summary.license}.`;
  } else if (!summary.license) report.licenceNote = 'The original states no licence: the references are recorded, but reuse of its code is not cleared.';
  if (Object.keys(paramSchemas).length) ops.push({ op: 'set', path: ['settings', `anatomy.params.${fwSlug}`], value: paramSchemas });
  if (summary.world === 'official-sdk') report.notes.push('The device engine of the official firmware is a closed library: imported instruments reference the open parameter tables, not the engine itself.');
  return { command: { label: `Import from ${summary.name} ${summary.version}`, ops }, report };
}

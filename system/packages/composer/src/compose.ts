/**
 * Composition analysis (pure): what goes wrong when elements of several firmwares meet in one FM1box firmware, and
 * how each problem is resolved — duplicate symbols (prefixing), two audio owners (mixer), two screen owners (pages),
 * competing control assignments against the FM-1's 49 controls, storage claims, the resource budget, licences, and
 * the application entry (fm1box_app.h vs the designed-project glue).
 */
import type { ControlMapping, HardwareProfile } from '@fm1box/project-model';
import type { CompositionAnalysis, CompositionBudget, CompositionElement, Conflict, ConflictResolution, ControlAssignment, ExtractionPlan } from './model.ts';
import { combineLicences } from './licence.ts';

/** Names the composer host and the platform use: an element may not define them (it is prefixed instead). */
export const RESERVED_PREFIXES = /^(fm1box_|composer_|cmp_|fm1_|ota_|usb_|isr_|_start$|main$|memset$|memcpy$|memcmp$)/;

/** Inputs of `analyzeComposition`. */
export interface AnalyzeInput {
  elements: CompositionElement[];
  plans: Record<string, ExtractionPlan | undefined>;
  resolutions: ConflictResolution[];
  controlMap: ControlMapping[];
  profile: Pick<HardwareProfile, 'controls' | 'memory'>;
  /** `app` for a template project, `ext` for a designed project (screens / DSP graphs). */
  mode: 'app' | 'ext';
  /** Project sources outside src/composer that define fm1box_app_* (app mode cannot link with them). */
  appEntryFiles?: string[];
  /** Does the SDK's fm1box_main.c call the fm1box_ext_* hooks (CR-SDK-COMPOSER-1)? */
  sdkHasExtHooks?: boolean;
  /** Measured size of the FM1box platform + a minimal application (build-template.json), with its evidence. */
  platform?: { appBytes: number; ramBytes: number; evidence: string } | null;
}

const AUDIO_ROLES = new Set(['instrument', 'dsp', 'effect']);
const SCREEN_ROLES = new Set(['screen', 'widget']);

/** Analyse a composition: conflicts with one-click resolutions, the control table, licences and the budget. */
export function analyzeComposition(input: AnalyzeInput): CompositionAnalysis {
  const conflicts: Conflict[] = [];
  const notes: string[] = [];
  const els = input.elements;
  const src = els.filter((e) => e.mode === 'source');
  const resolved = (id: string, def: Conflict['resolutions'][number] | null): Conflict['resolved'] => {
    const r = [...input.resolutions].reverse().find((x) => x.conflictId === id);
    if (r) return { action: r.action, value: r.value, by: 'user' };
    return def ? { action: def.action, value: def.value, by: 'default' } : null;
  };
  const add = (c: Omit<Conflict, 'resolved'>, autoDefault = true): void => {
    conflicts.push({ ...c, resolved: resolved(c.id, autoDefault ? c.resolutions[0] ?? null : null) });
  };

  // ---- plans and verdicts --------------------------------------------------------------------------------
  for (const e of els) {
    const p = input.plans[e.id];
    if (!p) { add({ id: `plan:${e.id}`, kind: 'missing-plan', severity: 'blocking', message: `${e.id}: no extraction plan (the firmware analysis ${e.analysisKey} is not available).`, elements: [e.id], resolutions: [{ action: 'drop', label: 'Remove the element' }] }, false); continue; }
    if (e.mode === 'source' && (p.verdict === 'blocked' || p.verdict === 'reimplement')) {
      add({ id: `verdict:${e.id}`, kind: 'verdict', severity: 'blocking', message: `${e.id} (${p.entity.name}): verdict ${p.verdict} — ${p.reasons[0] ?? ''}`, elements: [e.id], resolutions: [...(p.reimplementation && p.reimplementation.kind !== 'none' ? [{ action: 'accept' as const, label: `Reimplement natively: ${p.reimplementation.kind}${p.reimplementation.template ? ` (${p.reimplementation.template})` : ''}` }] : []), { action: 'drop', label: 'Remove the element' }] }, false);
    }
    const manual = p.adapters.filter((a) => !a.generated);
    if (e.mode === 'source' && manual.length && p.verdict !== 'blocked' && p.verdict !== 'reimplement') add({ id: `manual:${e.id}`, kind: 'verdict', severity: 'warning', message: `${e.id}: ${manual.length} adapter item(s) are not generated and need hand-written code: ${manual.slice(0, 4).map((a) => a.id.replace(/^manual:/, '')).join(', ')}.`, elements: [e.id], resolutions: [{ action: 'accept', label: 'Write them in src/ by hand' }, { action: 'drop', label: 'Remove the element' }] }, false);
  }

  // ---- symbols ------------------------------------------------------------------------------------------
  const prefixes = new Map<string, string[]>();
  for (const e of els) (prefixes.get(e.prefix) ?? prefixes.set(e.prefix, []).get(e.prefix)!).push(e.id);
  for (const [pfx, ids] of prefixes) if (ids.length > 1) add({ id: `prefix:${pfx}`, kind: 'symbol', severity: 'blocking', message: `Elements ${ids.join(', ')} share the C prefix "${pfx}": their adapters would define the same names.`, elements: ids, resolutions: ids.slice(1).map((id) => ({ action: 'rename' as const, label: `Prefix ${id} as ${pfx}${ids.indexOf(id) + 1}`, value: `${pfx}${ids.indexOf(id) + 1}` })) }, false);
  const ext = new Map<string, string[]>();
  for (const e of src) {
    const p = input.plans[e.id];
    for (const m of p?.members ?? []) if ((m.kind === 'function' || m.kind === 'global') && !m.isStatic) (ext.get(m.name) ?? ext.set(m.name, []).get(m.name)!).push(e.id);
  }
  for (const [name, ids] of ext) {
    const uniqIds = [...new Set(ids)];
    if (uniqIds.length > 1) add({ id: `symbol:${name}`, kind: 'symbol', severity: 'info', message: `${name} is defined by ${uniqIds.join(' and ')}: each element's copy is renamed with its prefix (${uniqIds.map((i) => `${els.find((e) => e.id === i)!.prefix}_${name}`).join(', ')}).`, elements: uniqIds, resolutions: [{ action: 'rename', label: 'Prefix per element (automatic)' }] });
    else if (RESERVED_PREFIXES.test(name)) add({ id: `symbol:${name}`, kind: 'symbol', severity: 'info', message: `${name} (${uniqIds[0]}) collides with a platform / FM1box name: renamed ${els.find((e) => e.id === uniqIds[0])!.prefix}_${name}.`, elements: uniqIds, resolutions: [{ action: 'rename', label: 'Prefix (automatic)' }] });
  }

  // ---- audio and screen owners ---------------------------------------------------------------------------
  const audio = src.filter((e) => AUDIO_ROLES.has(e.role));
  if (audio.length > 1) add({ id: 'owner:audio', kind: 'audio-owner', severity: 'warning', message: `${audio.length} elements render audio (${audio.map((e) => e.id).join(', ')}): each wants the audio interrupt.`, elements: audio.map((e) => e.id), resolutions: [{ action: 'mixer', label: 'Add a mixer (sum with per-element gain, clip to Q23)' }, { action: 'drop', label: `Keep only ${audio[0]!.id}`, value: audio[0]!.id }] });
  const screens = src.filter((e) => SCREEN_ROLES.has(e.role));
  if (screens.length > 1) add({ id: 'owner:lcd', kind: 'lcd-owner', severity: 'warning', message: `${screens.length} elements draw the whole panel (${screens.map((e) => e.id).join(', ')}).`, elements: screens.map((e) => e.id), resolutions: [{ action: 'pages', label: 'One page each (switch with a navigate control mapping)' }, { action: 'drop', label: `Keep only ${screens[0]!.id}`, value: screens[0]!.id }] });

  // ---- controls -------------------------------------------------------------------------------------------
  const controls = input.profile.controls;
  const rows: ControlAssignment[] = [];
  for (const m of input.controlMap) rows.push({ controlId: m.controlId, event: m.event, scope: m.scope, element: /^([a-z][a-z0-9_]*)\./.exec(m.action.ref)?.[1] ?? (m.action.ref.startsWith('composer') ? 'composer' : 'project'), action: `${m.action.type} ${m.action.ref}${m.action.value !== undefined ? ` ${m.action.value}` : ''}`, source: 'controlMap' });
  if (src.length) for (const k of controls.filter((c) => c.type === 'key')) rows.push({ controlId: k.id, event: 'press', scope: '*', element: 'composer', action: 'note (key + octave)', source: 'host' });
  for (const e of src) {
    for (const c of input.plans[e.id]?.requires.controls ?? []) {
      if (!c.mappedTo) continue;
      if (input.controlMap.some((m) => m.controlId === c.mappedTo)) continue;
      rows.push({ controlId: c.mappedTo, event: 'press', scope: '*', element: e.id, action: `as in the original: ${c.action.slice(0, 60)} (${c.where}; not wired until copied into the control map)`, source: 'element' });
    }
  }
  const overlap = (a: ControlAssignment, b: ControlAssignment): boolean => a.controlId === b.controlId && (a.event === b.event || a.event === 'turn' || b.event === 'turn') && (a.scope === '*' || b.scope === '*' || a.scope === b.scope);
  const used = new Set(rows.map((r) => r.controlId));
  const free = controls.filter((c) => !used.has(c.id) && c.type !== 'key' && c.type !== 'pot').map((c) => c.id);
  const seenPair = new Set<string>();
  for (let i = 0; i < rows.length; i++) for (let j = i + 1; j < rows.length; j++) {
    const a = rows[i]!, b = rows[j]!;
    if (!overlap(a, b) || a.action === b.action) continue;
    if (a.source === 'element' && b.source === 'element' && a.element === b.element) continue;
    const id = `control:${a.controlId}:${a.event}`;
    if (seenPair.has(id)) continue;
    seenPair.add(id);
    const type = controls.find((c) => c.id === a.controlId)?.type;
    const alt = free.filter((f) => controls.find((c) => c.id === f)?.type === type).slice(0, 3);
    const hostKey = a.source === 'host' || b.source === 'host';
    add({
      id, kind: 'control', severity: hostKey ? 'warning' : 'blocking',
      message: `${a.controlId} (${a.event}) is assigned twice: ${a.element}: ${a.action} — and ${b.element}: ${b.action}.`,
      elements: [...new Set([a.element, b.element].filter((x) => x !== 'composer' && x !== 'project'))],
      resolutions: [...alt.map((f) => ({ action: 'reassign' as const, label: `Move ${b.element}'s assignment to ${f}`, value: f })), { action: 'scope', label: 'Limit one of them to a page (scope)' }, { action: 'drop', label: `Drop ${b.element}'s assignment` }],
    }, !hostKey);
  }

  // ---- storage --------------------------------------------------------------------------------------------
  const storage = src.filter((e) => (input.plans[e.id]?.requires.storage.length ?? 0) > 0);
  if (storage.length) add({ id: 'storage', kind: 'storage', severity: storage.length > 1 ? 'blocking' : 'warning', message: `${storage.map((e) => `${e.id} (${input.plans[e.id]!.requires.storage.slice(0, 3).map((s) => s.symbol).join(', ')})`).join('; ')} use${storage.length === 1 ? 's' : ''} the original's flash storage: offsets differ per firmware and the composer host has no storage adapter yet.`, elements: storage.map((e) => e.id), resolutions: [{ action: 'relocate', label: 'Give each its own sector in the project storage region (manual adapter)' }, { action: 'drop', label: 'Leave storage out (settings are not kept)' }] }, false);

  // ---- app entry ----------------------------------------------------------------------------------------------
  if (src.length && input.mode === 'app' && input.appEntryFiles?.length) add({ id: 'app-entry', kind: 'app-entry', severity: 'blocking', message: `${input.appEntryFiles.join(', ')} already implement${input.appEntryFiles.length === 1 ? 's' : ''} fm1box_app.h; the composer host does too: the link would fail with duplicate symbols.`, elements: [], resolutions: [{ action: 'drop', label: `Set ${input.appEntryFiles[0]} aside (renamed to .c.off)`, value: input.appEntryFiles[0] }] }, false);
  if (src.length && input.mode === 'ext' && !input.sdkHasExtHooks) add({ id: 'app-entry', kind: 'app-entry', severity: 'blocking', message: 'The project has screens or DSP graphs, so the SDK\'s fm1box_main.c owns fm1box_app.h; the composer host needs the fm1box_ext_* hooks of change request CR-SDK-COMPOSER-1, which this SDK does not have yet.', elements: [], resolutions: [{ action: 'accept', label: 'Wait for CR-SDK-COMPOSER-1 (adapters are generated in ext mode meanwhile)' }, { action: 'drop', label: 'Build the composition in a template project (no screens / graphs)' }] }, false);

  // ---- licences ---------------------------------------------------------------------------------------------
  const lic = combineLicences(src.flatMap((e) => (input.plans[e.id]?.licences.pulledIn ?? []).map((p) => ({ element: `${e.id}: ${p.files.length} file(s)`, licence: p.licence === 'none' ? null : p.licence }))));
  lic.conflicts.forEach((c, i) => add({ id: `licence:${i}`, kind: 'licence', severity: 'blocking', message: c, elements: src.map((e) => e.id), resolutions: [{ action: 'accept', label: 'Reimplement the element natively (composer.reimplement)' }, { action: 'drop', label: 'Remove the element' }] }, false));

  // ---- budget -------------------------------------------------------------------------------------------------
  const budget: CompositionBudget = {
    codeBytes: 0, ramBytes: 0, flashDataBytes: 0, sectionBytes: {},
    platform: input.platform ?? { appBytes: 0, ramBytes: 0, evidence: 'no measured template build available' },
    limits: { appFlashBytes: input.profile.memory.flashAppBytes.value, ramBytes: input.profile.memory.ramBytes.value },
    appFlashUsePct: null, ramUsePct: null, confidence: 'inferred',
  };
  for (const e of src) {
    const b = input.plans[e.id]?.budget;
    if (!b) continue;
    budget.codeBytes += b.codeBytes; budget.ramBytes += b.ramBytes; budget.flashDataBytes += b.flashDataBytes;
    for (const [s, n] of Object.entries(b.sectionBytes)) budget.sectionBytes[s] = (budget.sectionBytes[s] ?? 0) + n;
  }
  const flash = budget.codeBytes + budget.flashDataBytes + budget.platform.appBytes;
  const ram = budget.ramBytes + budget.platform.ramBytes + Object.values(budget.sectionBytes).reduce((a, b) => a + b, 0);
  if (budget.limits.appFlashBytes) budget.appFlashUsePct = +(100 * flash / budget.limits.appFlashBytes).toFixed(1);
  if (budget.limits.ramBytes) budget.ramUsePct = +(100 * ram / budget.limits.ramBytes).toFixed(1);
  if (budget.appFlashUsePct !== null && budget.appFlashUsePct > 100) add({ id: 'budget:flash', kind: 'budget', severity: 'blocking', message: `Estimated application flash ${flash} B exceeds the ${budget.limits.appFlashBytes} B the profile allows (${budget.appFlashUsePct}%).`, elements: src.map((e) => e.id), resolutions: [{ action: 'drop', label: 'Remove an element' }] }, false);
  if (budget.ramUsePct !== null && budget.ramUsePct > 100) add({ id: 'budget:ram', kind: 'budget', severity: 'blocking', message: `Estimated RAM ${ram} B exceeds the ${budget.limits.ramBytes} B the profile allows (${budget.ramUsePct}%).`, elements: src.map((e) => e.id), resolutions: [{ action: 'drop', label: 'Remove an element' }] }, false);
  if (budget.limits.appFlashBytes === null || budget.limits.ramBytes === null) notes.push('The hardware profile does not establish every memory limit: the budget percentages that need it are unknown.');
  notes.push('Budget numbers are static estimates from source (inferred); composer.verify and build.run replace them with linker-map measurements.');

  // a blocking finding stops blocking only when the user picked a resolution that removes it ("accept" acknowledges)
  const isBlocking = (c: Conflict): boolean => c.severity === 'blocking' && !(c.resolved?.by === 'user' && c.resolved.action !== 'accept');
  return {
    elements: els.length, conflicts, blocking: conflicts.filter(isBlocking).length, controls: rows, freeControls: free,
    licences: { result: lic.result, families: lic.families, conflicts: lic.conflicts }, budget, mode: input.mode, notes: [...notes, ...lic.notes],
  };
}

/** A C identifier prefix for a new element, unique among `taken`. */
export function uniquePrefix(seed: string, taken: Iterable<string>): string {
  const t = new Set(taken);
  const base = (seed.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^[^a-z]+/, '').slice(0, 12) || 'el').replace(/_+$/, '') || 'el';
  if (!t.has(base)) return base;
  for (let i = 2; ; i++) if (!t.has(`${base}${i}`)) return `${base}${i}`;
}

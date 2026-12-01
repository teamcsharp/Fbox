/**
 * C emission for the screen flow.
 *
 *   project ──buildFlowTables──▶ FlowTables (plain numbers) ──renderFlowTablesC──▶ fm1box_flow_tables.{h,c}
 *                                         ▲                                              │
 *                                         └────────────── parseFlowTablesC ◀─────────────┘
 *
 * Design choices:
 *   - Guards are compiled to BYTECODE (guard.ts `compileGuard`) interpreted by `fm1box_guard_eval`, not
 *     to C expressions: generated C then contains data only, the firmware needs no per-project code, and
 *     the TypeScript simulator runs the very same bytes (`runGuardBytecode`).
 *   - Every motion is expanded to explicit tracks (`motionToTracks`) before emission, so the runtime has
 *     one code path for presets and custom motions.
 *   - Edges are sorted by source state (keeping `flow.edges` order inside a state), so a state is a
 *     (first_edge, edge_count) range and matching order equals the simulator's.
 *
 * What is tested: the tables round-trip (emit -> parse the initialisers -> equal model), and — only when
 * a host C compiler is installed — that the C runtime reproduces the TypeScript reference for a set of
 * vectors (c-equivalence.test.ts). What is NOT: anything on the target. The code has not been built
 * with the device toolchain or run in an emulator / on hardware (see `FlowEmitStats`).
 */
import {
  displayGeometry, getHardwareProfile, type HardwareProfile, type MotionTrack, type Project,
} from '@fm1box/project-model';
import { TABLE_BYTES, motionEnvFor } from './cost';
import { EASING_IDS } from './easing';
import { parseTrigger, validateFlow, type FlowFinding, type FlowRuntimeOptions, type ParsedTrigger } from './flow';
import { compileGuard, GUARD_EVENT_VALUE, parseGuard } from './guard';
import { checkMotion, isLayerTarget, LAYER_TARGETS, MOTION_PROPERTIES, motionDuration, motionToTracks } from './motion';
import { FM1BOX_FLOW_C, FM1BOX_FLOW_H } from './native-runtime';

export const FLOW_TABLE_VERSION = 1;
export const NONE8 = 0xff;
export const NONE16 = 0xffff;

export const TRIG_TYPE_IDS = ['button', 'encoder', 'midi', 'timer', 'state', 'boot'] as const;
export const BUTTON_EVENT_IDS = ['press', 'release', 'long', 'double'] as const;
export const ENCODER_EVENT_IDS = ['cw', 'ccw', 'press'] as const;
export const MIDI_EVENT_IDS = ['note-on', 'note-off', 'cc', 'program'] as const;
export const SCREEN_KIND_IDS = ['screen', 'menu', 'dialog', 'mode', 'overlay'] as const;
export const POLICY_IDS = ['snap', 'ignore', 'queue'] as const;
export const EDGE_FLAG_IDLE = 0x01;
export const ACTION_SET_VAR = 0;
export const ACTION_NAVIGATE = 1;
export const TARGET_WIDGET = 3;
/** Timer edges must be among the first 32 edges of their state (one bit each in the runtime). */
export const MAX_TIMER_EDGE_SLOT = 32;
export const DEFAULT_MAX_VARS = 32;
export const DEFAULT_MAX_CONTROLS = 64;

export interface FlowTables {
  version: number;
  display: { width: number; height: number };
  policy: { duringTransition: number; longPressMs: number; doublePressMs: number; synthesizeGestures: number };
  /** Start state index, or 0xFF. */
  initial: number;
  states: { id: string; kind: number; firstEdge: number; edgeCount: number }[];
  /** Control ids; the array index is the control number used by edges and by the firmware glue. */
  controls: string[];
  /** Slot 0 is always the event value (`_value`). */
  variables: { name: string; initial: number }[];
  /** Guard bytecode blob; edges point into it. */
  guards: number[];
  edges: {
    id: string; to: number; trigType: number; trigEvent: number; modifier: number; motion: number; flags: number;
    ref: number; guard: number; param: number;
  }[];
  actions: { scope: number; trigType: number; trigEvent: number; modifier: number; ref: number; kind: number; target: number; value: number }[];
  motions: { id: string; durationMs: number; firstTrack: number; trackCount: number; sprite: number }[];
  tracks: { target: number; prop: number; widget: number; firstKey: number; keyCount: number }[];
  keys: { t: number; value: number; easing: number }[];
  widgets: string[];
  sprites: { id: string; frames: number; width: number; height: number }[];
}

export interface FlowEmitOptions extends Pick<FlowRuntimeOptions, 'duringTransition' | 'longPressMs' | 'doublePressMs' | 'synthesizeGestures'> {
  /** Defaults to the project's hardware profile. */
  profile?: HardwareProfile;
}

/** Thrown when the flow cannot be emitted; `findings` says why (same shape as validateFlow). */
export class FlowEmitError extends Error {
  constructor(message: string, readonly findings: FlowFinding[]) {
    super(message);
    this.name = 'FlowEmitError';
  }
}

function encodeTrigger(
  t: ParsedTrigger, controlIndex: Map<string, number>, varIndex: Map<string, number>,
): { trigType: number; trigEvent: number; ref: number; param: number; flags: number } | string {
  switch (t.type) {
    case 'button': {
      const c = controlIndex.get(t.control);
      if (c === undefined) return `unknown control "${t.control}"`;
      return { trigType: 0, trigEvent: BUTTON_EVENT_IDS.indexOf(t.event), ref: c, param: 0, flags: 0 };
    }
    case 'encoder': {
      const c = controlIndex.get(t.control);
      if (c === undefined) return `unknown control "${t.control}"`;
      return { trigType: 1, trigEvent: ENCODER_EVENT_IDS.indexOf(t.event), ref: c, param: 0, flags: 0 };
    }
    case 'midi': {
      const ev = t.kind === 'note' ? (t.event === 'on' ? 0 : 1) : t.kind === 'cc' ? 2 : 3;
      return { trigType: 2, trigEvent: ev, ref: t.number === null ? NONE16 : t.number, param: 0, flags: 0 };
    }
    case 'timer':
      return { trigType: 3, trigEvent: 0, ref: 0, param: t.ms, flags: t.idle ? EDGE_FLAG_IDLE : 0 };
    case 'state': {
      const v = varIndex.get(t.variable);
      if (v === undefined) return `unknown state variable "${t.variable}"`;
      return { trigType: 4, trigEvent: 0, ref: v, param: 0, flags: 0 };
    }
    case 'boot':
      return { trigType: 5, trigEvent: 0, ref: 0, param: 0, flags: 0 };
  }
}

/**
 * Compile the project's flow, control-map actions and referenced motions into the table model.
 * Throws FlowEmitError when the flow has error-level findings or exceeds a table limit — a flow that
 * does not validate is never emitted.
 */
export function buildFlowTables(project: Project, opts: FlowEmitOptions = {}): FlowTables {
  let profile: HardwareProfile;
  try {
    profile = opts.profile ?? getHardwareProfile(project.hardwareProfileId);
  } catch {
    throw new FlowEmitError(`Hardware profile "${project.hardwareProfileId}" is not available; the flow cannot be emitted without it.`, []);
  }
  const findings = validateFlow(project, profile);
  const errors: FlowFinding[] = findings.filter((f) => f.severity === 'error');
  const fail = (message: string, extra: Partial<FlowFinding> = {}): void => {
    errors.push({ severity: 'error', code: 'limit_exceeded', message, ...extra });
  };
  let geometry: { width: number; height: number };
  try {
    geometry = displayGeometry(profile);
  } catch (err) {
    throw new FlowEmitError((err as Error).message, []);
  }
  if (errors.length > 0) {
    throw new FlowEmitError(`The flow has ${errors.length} error(s); fix them before generating firmware tables. First: ${errors[0]!.message}`, errors);
  }

  const stateIds = [...new Set([...project.screenOrder, ...Object.keys(project.screens)])].filter((id) => project.screens[id]);
  const stateIndex = new Map(stateIds.map((id, i) => [id, i]));
  const controls = profile.controls.map((c) => c.id);
  const controlIndex = new Map(controls.map((id, i) => [id, i]));
  if (controls.length > DEFAULT_MAX_CONTROLS) fail(`${controls.length} controls exceed FM1BOX_FLOW_MAX_CONTROLS (${DEFAULT_MAX_CONTROLS}).`);
  const variables = [{ name: GUARD_EVENT_VALUE, initial: 0 }, ...project.flow.variables.map((v) => ({ name: v.name, initial: Math.trunc(v.initial) | 0 }))];
  const varIndex = new Map(variables.map((v, i) => [v.name, i]));
  if (variables.length > DEFAULT_MAX_VARS) fail(`${variables.length - 1} state variables exceed FM1BOX_FLOW_MAX_VARS - 1 (${DEFAULT_MAX_VARS - 1}).`);

  // motions referenced by edges, in first-use order
  const motionIds: string[] = [];
  for (const e of project.flow.edges) if (e.motionId !== undefined && !motionIds.includes(e.motionId)) motionIds.push(e.motionId);
  if (motionIds.length > 254) fail(`${motionIds.length} motions exceed the table limit of 254.`);
  const motionIndex = new Map(motionIds.map((id, i) => [id, i]));
  const tables: FlowTables = {
    version: FLOW_TABLE_VERSION,
    display: { width: geometry.width, height: geometry.height },
    policy: {
      duringTransition: POLICY_IDS.indexOf(opts.duringTransition ?? 'snap'),
      longPressMs: opts.longPressMs ?? 500,
      doublePressMs: opts.doublePressMs ?? 300,
      synthesizeGestures: opts.synthesizeGestures === false ? 0 : 1,
    },
    initial: project.flow.initial !== undefined ? stateIndex.get(project.flow.initial) ?? NONE8 : NONE8,
    states: [], controls, variables, guards: [], edges: [], actions: [], motions: [], tracks: [], keys: [], widgets: [], sprites: [],
  };
  if (tables.policy.longPressMs > 65535 || tables.policy.doublePressMs > 65535) fail('longPressMs / doublePressMs must be below 65536.');

  for (const id of motionIds) {
    const motion = project.motions[id]!;
    const env = motionEnvFor(project, motion, geometry);
    for (const f of checkMotion(motion, env)) {
      if (f.severity === 'error') errors.push({ severity: 'error', code: 'unknown_motion', message: `Motion "${id}": ${f.message}` });
    }
    const tracks: MotionTrack[] = motionToTracks(motion, env);
    let sprite = NONE8;
    if (tracks.some((t) => t.target === 'sprite') && env.sprite && motion.spriteAssetId) {
      sprite = tables.sprites.findIndex((s) => s.id === motion.spriteAssetId);
      if (sprite < 0) {
        sprite = tables.sprites.length;
        tables.sprites.push({ id: motion.spriteAssetId, frames: env.sprite.frames, width: env.sprite.width, height: env.sprite.height });
      }
    }
    if (tracks.length > 255) fail(`Motion "${id}" has ${tracks.length} tracks (limit 255).`);
    tables.motions.push({ id, durationMs: motionDuration(motion), firstTrack: tables.tracks.length, trackCount: tracks.length, sprite });
    for (const tr of tracks) {
      let target = (LAYER_TARGETS as readonly string[]).indexOf(tr.target);
      let widget = NONE16;
      if (!isLayerTarget(tr.target)) {
        target = TARGET_WIDGET;
        widget = tables.widgets.indexOf(tr.target);
        if (widget < 0) { widget = tables.widgets.length; tables.widgets.push(tr.target); }
      }
      tables.tracks.push({ target, prop: MOTION_PROPERTIES.indexOf(tr.property), widget, firstKey: tables.keys.length, keyCount: tr.keyframes.length });
      for (const k of tr.keyframes) tables.keys.push({ t: k.t, value: k.value, easing: Math.max(0, EASING_IDS.indexOf(k.easing ?? 'linear')) });
    }
  }
  if (tables.tracks.length > 65534 || tables.keys.length > 65534) fail('Too many tracks or keyframes for 16-bit table indices.');

  const guardOffsets = new Map<string, number>();
  for (const id of stateIds) {
    const screen = project.screens[id]!;
    const firstEdge = tables.edges.length;
    let slot = 0;
    for (const e of project.flow.edges) {
      if (e.from !== id) continue;
      const pt = parseTrigger(e.trigger);
      if (!pt.ok) { fail(`Transition "${e.id}": ${pt.message}`, { edgeId: e.id }); continue; }
      const enc = encodeTrigger(pt.trigger, controlIndex, varIndex);
      if (typeof enc === 'string') { fail(`Transition "${e.id}": ${enc}`, { edgeId: e.id }); continue; }
      if (pt.trigger.type === 'timer' && slot >= MAX_TIMER_EDGE_SLOT) {
        fail(`Timer transition "${e.id}" is edge number ${slot + 1} of screen "${id}"; timers must be among a screen's first ${MAX_TIMER_EDGE_SLOT} transitions.`, { edgeId: e.id, screenId: id });
      }
      let modifier = NONE8;
      if (pt.trigger.modifier) {
        const m = controlIndex.get(pt.trigger.modifier);
        if (m === undefined) { fail(`Transition "${e.id}": unknown modifier "${pt.trigger.modifier}"`, { edgeId: e.id }); continue; }
        modifier = m;
      }
      let guard = NONE16;
      const pg = parseGuard(e.condition);
      if (pg.ok && pg.ast) {
        const compiled = compileGuard(pg.ast, (n) => varIndex.get(n));
        if (!compiled.ok) { fail(`Transition "${e.id}" condition: ${compiled.error.message}`, { edgeId: e.id }); continue; }
        const key = compiled.code.join(',');
        const known = guardOffsets.get(key);
        if (known !== undefined) guard = known;
        else {
          guard = tables.guards.length;
          guardOffsets.set(key, guard);
          tables.guards.push(...compiled.code);
        }
      }
      tables.edges.push({
        id: e.id, to: stateIndex.get(e.to)!, ...enc, modifier, guard,
        motion: e.motionId !== undefined ? motionIndex.get(e.motionId) ?? NONE8 : NONE8,
      });
      slot++;
    }
    tables.states.push({ id, kind: Math.max(0, SCREEN_KIND_IDS.indexOf(screen.kind)), firstEdge, edgeCount: tables.edges.length - firstEdge });
  }
  if (tables.guards.length > 65534) fail('Guard bytecode exceeds 65534 bytes.');

  for (const m of project.controlMap) {
    if (m.action.type !== 'state.set' && m.action.type !== 'navigate') continue;
    const control = profile.controls.find((c) => c.id === m.controlId);
    const isEncoder = control ? control.type === 'encoder' : m.event === 'cw' || m.event === 'ccw';
    const pt = parseTrigger({ type: isEncoder ? 'encoder' : 'button', ref: m.controlId, event: m.event, modifier: m.modifier });
    if (!pt.ok) continue;
    const enc = encodeTrigger(pt.trigger, controlIndex, varIndex);
    if (typeof enc === 'string') continue;
    const modifier = pt.trigger.modifier ? controlIndex.get(pt.trigger.modifier) : NONE8;
    const scope = m.scope === '*' ? NONE8 : stateIndex.get(m.scope);
    const target = m.action.type === 'navigate' ? stateIndex.get(m.action.ref) : varIndex.get(m.action.ref);
    // the simulator ignores exactly the same mappings (unknown control, scope, screen or variable)
    if (modifier === undefined || scope === undefined || target === undefined || (m.action.type === 'state.set' && target === 0)) continue;
    tables.actions.push({
      scope, trigType: enc.trigType, trigEvent: enc.trigEvent, modifier, ref: enc.ref,
      kind: m.action.type === 'navigate' ? ACTION_NAVIGATE : ACTION_SET_VAR, target,
      value: m.action.type === 'navigate' ? 0 : Math.trunc(m.action.value ?? 1) | 0,
    });
  }
  if (tables.actions.length > 65534) fail('Too many control-map actions.');
  if (errors.length > 0) {
    throw new FlowEmitError(`The flow cannot be emitted: ${errors[0]!.message}`, errors);
  }
  return tables;
}

// ---------------------------------------------------------------------------------------------
// C text
// ---------------------------------------------------------------------------------------------

const utf8 = new TextEncoder();

/** C string literal (ASCII source): non-printable and non-ASCII bytes as 3-digit octal escapes. */
export function cString(text: string): string {
  let out = '"';
  for (const b of utf8.encode(text)) {
    if (b === 0x22) out += '\\"';
    else if (b === 0x5c) out += '\\\\';
    else if (b === 0x3f) out += '\\?'; // no trigraphs
    else if (b >= 0x20 && b < 0x7f) out += String.fromCharCode(b);
    else out += `\\${b.toString(8).padStart(3, '0')}`;
  }
  return `${out}"`;
}

function parseCString(body: string): string {
  const bytes: number[] = [];
  for (let i = 0; i < body.length; i++) {
    const c = body[i]!;
    if (c !== '\\') { bytes.push(c.charCodeAt(0)); continue; }
    const n = body[++i]!;
    if (n >= '0' && n <= '7') { bytes.push(parseInt(body.slice(i, i + 3), 8)); i += 2; }
    else bytes.push(n.charCodeAt(0));
  }
  return new TextDecoder().decode(new Uint8Array(bytes));
}

/** Upper-case C identifier fragments for ids, made unique within one namespace. */
export function cIdentifiers(ids: readonly string[]): string[] {
  const used = new Set<string>();
  return ids.map((id) => {
    let base = id.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '');
    if (base === '' || /^[0-9]/.test(base)) base = `N${base}`;
    let name = base;
    for (let n = 2; used.has(name); n++) name = `${base}_${n}`;
    used.add(name);
    return name;
  });
}

/** ASCII-only C comment (ids may contain anything; the exact text is in the debug name tables). */
const comment = (text: string): string => `/* ${text.replace(/[^\x20-\x7e]/g, '?').replace(/\*\//g, '* /').replace(/\/\*/g, '/ *')} */`;

function rows(type: string, name: string, items: number[][], notes: string[]): string {
  const n = Math.max(1, items.length);
  const body = items.length === 0
    ? '  { 0 } /* empty */'
    : items.map((r, i) => `  { ${r.join(', ')} },${notes[i] ? ` ${comment(notes[i]!)}` : ''}`).join('\n');
  return `static const ${type} ${name}[${n}] = {\n${body}\n};\n`;
}

function scalars(type: string, name: string, items: number[], perLine: number): string {
  const n = Math.max(1, items.length);
  const vals = items.length === 0 ? [0] : items;
  const lines: string[] = [];
  for (let i = 0; i < vals.length; i += perLine) lines.push(`  ${vals.slice(i, i + perLine).join(', ')},`);
  return `static const ${type} ${name}[${n}] = {\n${lines.join('\n')}\n};\n`;
}

function strings(name: string, items: string[]): string {
  const n = Math.max(1, items.length);
  const body = items.length === 0 ? '  ""' : items.map((s) => `  ${cString(s)},`).join('\n');
  return `const char *const ${name}[${n}] = {\n${body}\n};\n`;
}

const SCALAR_DEFINES: [string, (t: FlowTables) => number][] = [
  ['FM1BOX_FLOW_GEN_VERSION', (t) => t.version],
  ['FM1BOX_FLOW_DISPLAY_W', (t) => t.display.width],
  ['FM1BOX_FLOW_DISPLAY_H', (t) => t.display.height],
  ['FM1BOX_FLOW_DURING_TRANSITION', (t) => t.policy.duringTransition],
  ['FM1BOX_FLOW_INITIAL_STATE', (t) => t.initial],
  ['FM1BOX_FLOW_LONG_PRESS_MS', (t) => t.policy.longPressMs],
  ['FM1BOX_FLOW_DOUBLE_PRESS_MS', (t) => t.policy.doublePressMs],
  ['FM1BOX_FLOW_SYNTH_GESTURES', (t) => t.policy.synthesizeGestures],
  ['FM1BOX_FLOW_STATE_COUNT', (t) => t.states.length],
  ['FM1BOX_FLOW_VAR_COUNT', (t) => t.variables.length],
  ['FM1BOX_FLOW_CONTROL_COUNT', (t) => t.controls.length],
  ['FM1BOX_FLOW_MOTION_COUNT', (t) => t.motions.length],
  ['FM1BOX_FLOW_SPRITE_COUNT', (t) => t.sprites.length],
  ['FM1BOX_FLOW_EDGE_COUNT', (t) => t.edges.length],
  ['FM1BOX_FLOW_ACTION_COUNT', (t) => t.actions.length],
  ['FM1BOX_FLOW_TRACK_COUNT', (t) => t.tracks.length],
  ['FM1BOX_FLOW_KEY_COUNT', (t) => t.keys.length],
  ['FM1BOX_FLOW_GUARD_BYTES', (t) => t.guards.length],
  ['FM1BOX_FLOW_WIDGET_COUNT', (t) => t.widgets.length],
];

/** Render the table model as C99 source (ASCII). */
export function renderFlowTablesC(t: FlowTables): { header: string; source: string } {
  const banner = '/* Generated by FM1box (@fm1box/motion emitFlowC). Do not edit - regenerate from the project. */';
  const defs = (prefix: string, ids: string[], start = 0): string =>
    cIdentifiers(ids.slice(start)).map((n, i) => `#define ${prefix}${n} ${i + start}`).join('\n');
  const header = [
    banner,
    '#ifndef FM1BOX_FLOW_TABLES_H',
    '#define FM1BOX_FLOW_TABLES_H',
    '',
    '#include "fm1box_flow.h"',
    '',
    ...SCALAR_DEFINES.map(([name, get]) => `#define ${name} ${get(t)}`),
    '',
    '/* states (one per screen) */',
    defs('FM1BOX_STATE_', t.states.map((s) => s.id)),
    '',
    '/* hardware controls: map the board\'s input scan to these numbers */',
    defs('FM1BOX_CTRL_', t.controls),
    '',
    '/* state variables (slot 0 is the read-only event value) */',
    defs('FM1BOX_VAR_', t.variables.map((v) => v.name), 1),
    '',
    '/* motions, widgets animated by tracks, sprites */',
    defs('FM1BOX_MOTION_', t.motions.map((m) => m.id)),
    defs('FM1BOX_WIDGET_', t.widgets),
    defs('FM1BOX_SPRITE_', t.sprites.map((s) => s.id)),
    '',
    'extern const fm1box_flow_tables_t fm1box_flow_tables;',
    '',
    '#ifdef FM1BOX_FLOW_DEBUG_NAMES',
    'extern const char *const fm1box_flow_state_names[];',
    'extern const char *const fm1box_flow_edge_names[];',
    'extern const char *const fm1box_flow_control_names[];',
    'extern const char *const fm1box_flow_var_names[];',
    'extern const char *const fm1box_flow_motion_names[];',
    'extern const char *const fm1box_flow_widget_names[];',
    'extern const char *const fm1box_flow_sprite_names[];',
    '#endif',
    '',
    '#endif /* FM1BOX_FLOW_TABLES_H */',
    '',
  ].filter((l, i, a) => !(l === '' && a[i - 1] === '')).join('\n');

  const source = [
    banner,
    '#include "fm1box_flow_tables.h"',
    '',
    '/* compile-time checks against the runtime limits */',
    'typedef char fm1box_flow_check_version[(FM1BOX_FLOW_GEN_VERSION == FM1BOX_FLOW_TABLE_VERSION) ? 1 : -1];',
    'typedef char fm1box_flow_check_vars[(FM1BOX_FLOW_VAR_COUNT <= FM1BOX_FLOW_MAX_VARS) ? 1 : -1];',
    'typedef char fm1box_flow_check_controls[(FM1BOX_FLOW_CONTROL_COUNT <= FM1BOX_FLOW_MAX_CONTROLS) ? 1 : -1];',
    '',
    '/* { first_edge, edge_count, kind } */',
    rows('fm1box_flow_state_t', 'fm1box_flow_states', t.states.map((s) => [s.firstEdge, s.edgeCount, s.kind]), t.states.map((s, i) => `${i} ${s.id}`)),
    '/* { to, trig_type, trig_event, modifier, motion, flags, ref, guard, param } */',
    rows('fm1box_flow_edge_t', 'fm1box_flow_edges',
      t.edges.map((e) => [e.to, e.trigType, e.trigEvent, e.modifier, e.motion, e.flags, e.ref, e.guard, e.param]),
      t.edges.map((e, i) => `${i} ${e.id}`)),
    '/* { scope, trig_type, trig_event, modifier, ref, kind, target, value } */',
    rows('fm1box_flow_action_t', 'fm1box_flow_actions',
      t.actions.map((a) => [a.scope, a.trigType, a.trigEvent, a.modifier, a.ref, a.kind, a.target, a.value]), []),
    scalars('int32_t', 'fm1box_flow_var_init', t.variables.map((v) => v.initial), 8),
    '/* guard bytecode: see FM1BOX_G_* in fm1box_flow.h */',
    scalars('uint8_t', 'fm1box_flow_guards', t.guards, 16),
    '/* { duration_ms, first_track, track_count, sprite } */',
    rows('fm1box_motion_t', 'fm1box_flow_motions', t.motions.map((m) => [m.durationMs, m.firstTrack, m.trackCount, m.sprite]), t.motions.map((m, i) => `${i} ${m.id}`)),
    '/* { target, prop, widget, first_key, key_count } */',
    rows('fm1box_track_t', 'fm1box_flow_tracks', t.tracks.map((r) => [r.target, r.prop, r.widget, r.firstKey, r.keyCount]),
      t.tracks.map((r) => `${r.target === TARGET_WIDGET ? `widget ${t.widgets[r.widget]}` : LAYER_TARGETS[r.target]}.${MOTION_PROPERTIES[r.prop]}`)),
    '/* { t_ms, value, easing } */',
    rows('fm1box_key_t', 'fm1box_flow_keys', t.keys.map((k) => [k.t, k.value, k.easing]), []),
    '/* { frames, width, height } */',
    rows('fm1box_sprite_t', 'fm1box_flow_sprites', t.sprites.map((s) => [s.frames, s.width, s.height]), t.sprites.map((s, i) => `${i} ${s.id}`)),
    'const fm1box_flow_tables_t fm1box_flow_tables = {',
    '  FM1BOX_FLOW_GEN_VERSION, FM1BOX_FLOW_DISPLAY_W, FM1BOX_FLOW_DISPLAY_H,',
    '  FM1BOX_FLOW_DURING_TRANSITION, FM1BOX_FLOW_INITIAL_STATE,',
    '  FM1BOX_FLOW_LONG_PRESS_MS, FM1BOX_FLOW_DOUBLE_PRESS_MS, FM1BOX_FLOW_SYNTH_GESTURES,',
    '  FM1BOX_FLOW_STATE_COUNT, FM1BOX_FLOW_VAR_COUNT, FM1BOX_FLOW_CONTROL_COUNT,',
    '  FM1BOX_FLOW_MOTION_COUNT, FM1BOX_FLOW_SPRITE_COUNT,',
    '  FM1BOX_FLOW_EDGE_COUNT, FM1BOX_FLOW_ACTION_COUNT, FM1BOX_FLOW_TRACK_COUNT, FM1BOX_FLOW_KEY_COUNT, FM1BOX_FLOW_GUARD_BYTES,',
    '  fm1box_flow_states, fm1box_flow_edges, fm1box_flow_actions, fm1box_flow_var_init, fm1box_flow_guards,',
    '  fm1box_flow_motions, fm1box_flow_tracks, fm1box_flow_keys, fm1box_flow_sprites',
    '};',
    '',
    '#ifdef FM1BOX_FLOW_DEBUG_NAMES',
    strings('fm1box_flow_state_names', t.states.map((s) => s.id)),
    strings('fm1box_flow_edge_names', t.edges.map((e) => e.id)),
    strings('fm1box_flow_control_names', t.controls),
    strings('fm1box_flow_var_names', t.variables.map((v) => v.name)),
    strings('fm1box_flow_motion_names', t.motions.map((m) => m.id)),
    strings('fm1box_flow_widget_names', t.widgets),
    strings('fm1box_flow_sprite_names', t.sprites.map((s) => s.id)),
    '#endif',
    '',
  ].join('\n');
  return { header, source };
}

/**
 * Parse generated C back into the table model (the initialisers and #defines only — this is not a C
 * parser). Accepts the header and source text concatenated in any order.
 */
export function parseFlowTablesC(text: string): FlowTables {
  const define = (name: string): number => {
    const m = new RegExp(`#define\\s+${name}\\s+(-?\\d+)\\b`).exec(text);
    if (!m) throw new Error(`parseFlowTablesC: #define ${name} not found`);
    return Number(m[1]);
  };
  const body = (name: string): string => {
    const m = new RegExp(`\\b${name}\\[\\d+\\]\\s*=\\s*\\{([\\s\\S]*?)\\n\\};`).exec(text);
    if (!m) throw new Error(`parseFlowTablesC: array ${name} not found`);
    return m[1]!;
  };
  const stripComments = (s: string): string => s.replace(/\/\*[\s\S]*?\*\//g, '');
  const ints = (s: string): number[] => s.split(',').map((x) => x.trim()).filter((x) => x !== '').map((x) => {
    if (!/^-?\d+$/.test(x)) throw new Error(`parseFlowTablesC: "${x}" is not an integer`);
    return Number(x);
  });
  const rowsOf = (name: string, count: number, width: number): number[][] => {
    const out: number[][] = [];
    const re = /\{([^{}]*)\}/g;
    const src = stripComments(body(name));
    for (let m = re.exec(src); m && out.length < count; m = re.exec(src)) {
      const r = ints(m[1]!);
      if (r.length !== width) throw new Error(`parseFlowTablesC: ${name} row has ${r.length} fields, expected ${width}`);
      out.push(r);
    }
    if (out.length !== count) throw new Error(`parseFlowTablesC: ${name} has ${out.length} rows, expected ${count}`);
    return out;
  };
  const scalarsOf = (name: string, count: number): number[] => {
    const v = ints(stripComments(body(name))).slice(0, count);
    if (v.length !== count) throw new Error(`parseFlowTablesC: ${name} has ${v.length} values, expected ${count}`);
    return v;
  };
  const stringsOf = (name: string, count: number): string[] => {
    const out: string[] = [];
    const re = /"((?:[^"\\]|\\.)*)"/g;
    const src = body(name);
    for (let m = re.exec(src); m && out.length < count; m = re.exec(src)) out.push(parseCString(m[1]!));
    if (out.length !== count) throw new Error(`parseFlowTablesC: ${name} has ${out.length} strings, expected ${count}`);
    return out;
  };

  const nStates = define('FM1BOX_FLOW_STATE_COUNT');
  const nEdges = define('FM1BOX_FLOW_EDGE_COUNT');
  const nVars = define('FM1BOX_FLOW_VAR_COUNT');
  const nMotions = define('FM1BOX_FLOW_MOTION_COUNT');
  const nSprites = define('FM1BOX_FLOW_SPRITE_COUNT');
  const stateNames = stringsOf('fm1box_flow_state_names', nStates);
  const edgeNames = stringsOf('fm1box_flow_edge_names', nEdges);
  const varNames = stringsOf('fm1box_flow_var_names', nVars);
  const motionNames = stringsOf('fm1box_flow_motion_names', nMotions);
  const spriteNames = stringsOf('fm1box_flow_sprite_names', nSprites);
  const varInit = scalarsOf('fm1box_flow_var_init', nVars);
  return {
    version: define('FM1BOX_FLOW_GEN_VERSION'),
    display: { width: define('FM1BOX_FLOW_DISPLAY_W'), height: define('FM1BOX_FLOW_DISPLAY_H') },
    policy: {
      duringTransition: define('FM1BOX_FLOW_DURING_TRANSITION'),
      longPressMs: define('FM1BOX_FLOW_LONG_PRESS_MS'),
      doublePressMs: define('FM1BOX_FLOW_DOUBLE_PRESS_MS'),
      synthesizeGestures: define('FM1BOX_FLOW_SYNTH_GESTURES'),
    },
    initial: define('FM1BOX_FLOW_INITIAL_STATE'),
    states: rowsOf('fm1box_flow_states', nStates, 3).map(([firstEdge, edgeCount, kind], i) => ({ id: stateNames[i]!, kind: kind!, firstEdge: firstEdge!, edgeCount: edgeCount! })),
    controls: stringsOf('fm1box_flow_control_names', define('FM1BOX_FLOW_CONTROL_COUNT')),
    variables: varNames.map((name, i) => ({ name, initial: varInit[i]! })),
    guards: scalarsOf('fm1box_flow_guards', define('FM1BOX_FLOW_GUARD_BYTES')),
    edges: rowsOf('fm1box_flow_edges', nEdges, 9).map((r, i) => ({
      id: edgeNames[i]!, to: r[0]!, trigType: r[1]!, trigEvent: r[2]!, modifier: r[3]!, motion: r[4]!, flags: r[5]!, ref: r[6]!, guard: r[7]!, param: r[8]!,
    })),
    actions: rowsOf('fm1box_flow_actions', define('FM1BOX_FLOW_ACTION_COUNT'), 8).map((r) => ({
      scope: r[0]!, trigType: r[1]!, trigEvent: r[2]!, modifier: r[3]!, ref: r[4]!, kind: r[5]!, target: r[6]!, value: r[7]!,
    })),
    motions: rowsOf('fm1box_flow_motions', nMotions, 4).map((r, i) => ({ id: motionNames[i]!, durationMs: r[0]!, firstTrack: r[1]!, trackCount: r[2]!, sprite: r[3]! })),
    tracks: rowsOf('fm1box_flow_tracks', define('FM1BOX_FLOW_TRACK_COUNT'), 5).map((r) => ({ target: r[0]!, prop: r[1]!, widget: r[2]!, firstKey: r[3]!, keyCount: r[4]! })),
    keys: rowsOf('fm1box_flow_keys', define('FM1BOX_FLOW_KEY_COUNT'), 3).map((r) => ({ t: r[0]!, value: r[1]!, easing: r[2]! })),
    widgets: stringsOf('fm1box_flow_widget_names', define('FM1BOX_FLOW_WIDGET_COUNT')),
    sprites: rowsOf('fm1box_flow_sprites', nSprites, 3).map((r, i) => ({ id: spriteNames[i]!, frames: r[0]!, width: r[1]!, height: r[2]! })),
  };
}

// ---------------------------------------------------------------------------------------------
// emitFlowC
// ---------------------------------------------------------------------------------------------

export interface FlowEmitStats {
  states: number;
  edges: number;
  actions: number;
  variables: number;
  controls: number;
  motions: number;
  tracks: number;
  keyframes: number;
  widgets: number;
  sprites: number;
  guardBytes: number;
  /** How guards are represented in the generated code. */
  guardEncoding: 'bytecode';
  /** Const table bytes (flash). ESTIMATE: assumes natural alignment on a 32-bit target. */
  tableBytes: number;
  /** sizeof(fm1box_flow_t) with the default limits. ESTIMATE, same assumption. */
  runtimeRamBytes: number;
  /** Project motions not referenced by any transition (not emitted). */
  skippedMotions: string[];
  /** Non-blocking validation findings (warnings) of the emitted flow. */
  warnings: string[];
  /** Size figures are derived from the struct layouts, not from a compiled binary. */
  confidence: 'inferred';
  /**
   * 'host-tested': the C runtime reproduced the TypeScript reference on a host compiler
   * (c-equivalence.test.ts). That is the strongest evidence that exists.
   */
  cEquivalence: 'host-tested';
  /** Never built with the device toolchain or run in an emulator / on hardware. */
  targetVerified: false;
}

export interface FlowEmitFile { path: string; content: string; generated: boolean }
export interface FlowEmitResult { files: FlowEmitFile[]; stats: FlowEmitStats; tables: FlowTables }

/** Estimated sizeof(fm1box_flow_t) on a 32-bit target with the default limits. */
export function estimateRuntimeRamBytes(maxVars = DEFAULT_MAX_VARS, maxControls = DEFAULT_MAX_CONTROLS): number {
  const bits = Math.ceil(maxControls / 8);
  const head = 4 + 4 * 4 + 4 /* state, queued, queued_index */ + 12 /* transition */;
  const pad = (n: number): number => Math.ceil(n / 4) * 4;
  return head + maxVars * 4 + pad(4 * bits) + 2 * 4 * maxControls;
}

/**
 * Generate the firmware side of the flow: `fm1box_flow_tables.h/.c` (const tables for states,
 * edges/triggers/guards, actions and motion tracks) plus the fixed runtime `fm1box_flow.h/.c`.
 * Throws FlowEmitError when the flow does not validate.
 */
export function emitFlowC(project: Project, opts: FlowEmitOptions = {}): FlowEmitResult {
  const tables = buildFlowTables(project, opts);
  const { header, source } = renderFlowTablesC(tables);
  const profile = opts.profile ?? getHardwareProfile(project.hardwareProfileId);
  const referenced = new Set(tables.motions.map((m) => m.id));
  const tableBytes = tables.states.length * TABLE_BYTES.state + tables.edges.length * TABLE_BYTES.edge + tables.actions.length * TABLE_BYTES.action
    + tables.variables.length * TABLE_BYTES.variable + tables.guards.length + tables.motions.length * TABLE_BYTES.motion
    + tables.tracks.length * TABLE_BYTES.track + tables.keys.length * TABLE_BYTES.keyframe + tables.sprites.length * TABLE_BYTES.sprite + 64;
  const stats: FlowEmitStats = {
    states: tables.states.length,
    edges: tables.edges.length,
    actions: tables.actions.length,
    variables: tables.variables.length - 1,
    controls: tables.controls.length,
    motions: tables.motions.length,
    tracks: tables.tracks.length,
    keyframes: tables.keys.length,
    widgets: tables.widgets.length,
    sprites: tables.sprites.length,
    guardBytes: tables.guards.length,
    guardEncoding: 'bytecode',
    tableBytes,
    runtimeRamBytes: estimateRuntimeRamBytes(),
    skippedMotions: Object.keys(project.motions).filter((id) => !referenced.has(id)),
    warnings: validateFlow(project, profile).filter((f) => f.severity === 'warning').map((f) => f.message),
    confidence: 'inferred',
    cEquivalence: 'host-tested',
    targetVerified: false,
  };
  return {
    files: [
      { path: 'fm1box_flow_tables.h', content: header, generated: true },
      { path: 'fm1box_flow_tables.c', content: source, generated: true },
      { path: 'fm1box_flow.h', content: FM1BOX_FLOW_H, generated: false },
      { path: 'fm1box_flow.c', content: FM1BOX_FLOW_C, generated: false },
    ],
    stats,
    tables,
  };
}

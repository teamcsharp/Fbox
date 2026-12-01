/**
 * Screen-flow model: trigger parsing, validation and a deterministic state-machine simulator.
 *
 * Semantics (shared with the C runtime in native/fm1box_flow.c):
 *   - The machine is in exactly one screen. A fired edge changes the screen IMMEDIATELY; a motion is a
 *     purely visual overlay ({from, to, motion, startMs}) that runs for the motion's duration.
 *   - An event is matched against the edges that leave the current screen, in `flow.edges` order.
 *     Edges whose `modifier` control is held win over edges without a modifier; then the first edge
 *     whose guard is true fires. If no edge fires, `controlMap` entries with a `navigate` action are
 *     tried the same way (scope = current screen or "*").
 *   - Variable updates (`state` events, `controlMap` `state.set` actions) are applied BEFORE edges are
 *     matched, and each changed variable then raises a `state` trigger of its own.
 *   - `_value` is a read-only guard variable holding the value of the event being processed
 *     (encoder steps, MIDI velocity / CC value / program, new value of a state variable, timer ms).
 *   - Timers count from the moment the screen is fully shown (the end of the incoming motion). A timer
 *     with ref "idle" restarts on every button/encoder/MIDI event. Each timer fires at most once per
 *     visit (idle timers: once per idle period); a false guard at that moment consumes it.
 *   - While a motion is running, `duringTransition` decides what navigation does:
 *       'snap'   (default) the running motion is cut short and the new one starts
 *       'ignore' navigation is dropped until the motion has finished
 *       'queue'  the latest matching edge is remembered and fired when the motion finishes
 *     Variable updates are always applied.
 */
import {
  getHardwareProfile, type ControlMapping, type FlowEdge, type HardwareControl, type HardwareProfile, type Project, type Trigger,
} from '@fm1box/project-model';
import {
  evaluateGuard, GUARD_EVENT_VALUE, GUARD_MAX_STACK, compileGuard, isValidVariableName, normalizeCondition, parseGuard, type GuardAst,
} from './guard';
import { motionDuration } from './motion';

// ---------------------------------------------------------------------------------------------
// Triggers
// ---------------------------------------------------------------------------------------------

export const BUTTON_EVENTS = ['press', 'release', 'long', 'double'] as const;
export const ENCODER_EVENTS = ['cw', 'ccw', 'press'] as const;
export const TRIGGER_TYPES: readonly Trigger['type'][] = ['button', 'encoder', 'midi', 'timer', 'state', 'boot'];
export type ButtonEvent = (typeof BUTTON_EVENTS)[number];
export type EncoderEvent = (typeof ENCODER_EVENTS)[number];
/** Longest timer the device tables store (ms). */
export const MAX_TIMER_MS = 3600000;

export type ParsedTrigger =
  | { type: 'button'; control: string; event: ButtonEvent; modifier?: string }
  | { type: 'encoder'; control: string; event: EncoderEvent; modifier?: string }
  /** number null = any note / controller / program */
  | { type: 'midi'; kind: 'note'; number: number | null; event: 'on' | 'off'; modifier?: string }
  | { type: 'midi'; kind: 'cc' | 'program'; number: number | null; event: 'change'; modifier?: string }
  | { type: 'timer'; ms: number; idle: boolean; modifier?: string }
  | { type: 'state'; variable: string; modifier?: string }
  | { type: 'boot'; modifier?: string };

export type TriggerParseResult = { ok: true; trigger: ParsedTrigger } | { ok: false; code: string; message: string };

/**
 * Interpret a `Trigger`:
 *   button   ref = control id, event = press | release | long | double
 *   encoder  ref = control id, event = cw | ccw | press
 *   midi     ref = "note" | "note:60" | "cc" | "cc:1" | "program" | "program:5";
 *            notes: event = on | off ("press"/"release" are accepted as aliases)
 *   timer    event = milliseconds as a string ("1500"); ref = "" (since the screen was shown) or "idle"
 *   state    ref = variable name; fires whenever the variable changes
 *   boot     fires once at start-up from the start screen
 */
export function parseTrigger(trigger: Trigger): TriggerParseResult {
  const modifier = trigger.modifier && trigger.modifier !== '' ? { modifier: trigger.modifier } : {};
  const ref = (trigger.ref ?? '').trim();
  const event = (trigger.event ?? '').trim();
  switch (trigger.type) {
    case 'button': {
      if (!ref) return { ok: false, code: 'missing_control', message: 'Button trigger has no control.' };
      if (!(BUTTON_EVENTS as readonly string[]).includes(event)) {
        return { ok: false, code: 'invalid_event', message: `Button event "${event}" is not one of ${BUTTON_EVENTS.join(', ')}.` };
      }
      return { ok: true, trigger: { type: 'button', control: ref, event: event as ButtonEvent, ...modifier } };
    }
    case 'encoder': {
      if (!ref) return { ok: false, code: 'missing_control', message: 'Encoder trigger has no control.' };
      if (!(ENCODER_EVENTS as readonly string[]).includes(event)) {
        return { ok: false, code: 'invalid_event', message: `Encoder event "${event}" is not one of ${ENCODER_EVENTS.join(', ')}.` };
      }
      return { ok: true, trigger: { type: 'encoder', control: ref, event: event as EncoderEvent, ...modifier } };
    }
    case 'midi': {
      const m = /^(note|cc|program)(?::(\d{1,3}))?$/.exec(ref);
      if (!m) return { ok: false, code: 'invalid_midi_ref', message: `MIDI trigger ref "${ref}" must be "note", "note:60", "cc", "cc:1", "program" or "program:5".` };
      const number = m[2] === undefined ? null : Number(m[2]);
      if (number !== null && number > 127) return { ok: false, code: 'invalid_midi_ref', message: `MIDI number ${number} is out of range 0..127.` };
      if (m[1] === 'note') {
        const ev = event === 'on' || event === 'press' || event === '' ? 'on' : event === 'off' || event === 'release' ? 'off' : null;
        if (!ev) return { ok: false, code: 'invalid_event', message: `MIDI note event "${event}" must be "on" or "off".` };
        return { ok: true, trigger: { type: 'midi', kind: 'note', number, event: ev, ...modifier } };
      }
      return { ok: true, trigger: { type: 'midi', kind: m[1] as 'cc' | 'program', number, event: 'change', ...modifier } };
    }
    case 'timer': {
      if (!/^\d{1,8}$/.test(event)) return { ok: false, code: 'invalid_timer', message: `Timer needs its delay in milliseconds as the event (got "${event}").` };
      const ms = Number(event);
      if (ms > MAX_TIMER_MS) return { ok: false, code: 'invalid_timer', message: `Timer delay ${ms} ms exceeds the ${MAX_TIMER_MS} ms limit.` };
      if (ref !== '' && ref !== 'idle') return { ok: false, code: 'invalid_timer', message: `Timer ref must be empty or "idle" (got "${ref}").` };
      return { ok: true, trigger: { type: 'timer', ms, idle: ref === 'idle', ...modifier } };
    }
    case 'state': {
      if (!ref) return { ok: false, code: 'missing_variable', message: 'State trigger has no variable.' };
      return { ok: true, trigger: { type: 'state', variable: ref, ...modifier } };
    }
    case 'boot':
      return { ok: true, trigger: { type: 'boot', ...modifier } };
    default:
      return { ok: false, code: 'invalid_trigger_type', message: `Unknown trigger type "${String((trigger as Trigger).type)}".` };
  }
}

/** Canonical identity of a trigger (type + ref + event + modifier) — equal keys are the same trigger. */
export function triggerKey(t: ParsedTrigger): string {
  const mod = t.modifier ? `+${t.modifier}` : '';
  switch (t.type) {
    case 'button': return `button:${t.control}:${t.event}${mod}`;
    case 'encoder': return `encoder:${t.control}:${t.event}${mod}`;
    case 'midi': return `midi:${t.kind}:${t.number ?? '*'}:${t.event}${mod}`;
    case 'timer': return `timer:${t.idle ? 'idle' : 'shown'}:${t.ms}${mod}`;
    case 'state': return `state:${t.variable}${mod}`;
    case 'boot': return `boot${mod}`;
  }
}

function controlLabel(id: string, profile?: HardwareProfile | null): string {
  return profile?.controls.find((c) => c.id === id)?.label ?? id;
}

/** Short human label for an edge trigger, e.g. "HOME", "SAVE long", "EDIT+SELECT cw", "after 1500 ms". */
export function formatTrigger(trigger: Trigger, profile?: HardwareProfile | null): string {
  const p = parseTrigger(trigger);
  if (!p.ok) return `invalid ${trigger.type}`;
  const t = p.trigger;
  const mod = t.modifier ? `${controlLabel(t.modifier, profile)}+` : '';
  switch (t.type) {
    case 'button': return `${mod}${controlLabel(t.control, profile)}${t.event === 'press' ? '' : ` ${t.event}`}`;
    case 'encoder': return `${mod}${controlLabel(t.control, profile)} ${t.event}`;
    case 'midi': return `${mod}MIDI ${t.kind}${t.number === null ? '' : ` ${t.number}`}${t.kind === 'note' ? ` ${t.event}` : ''}`;
    case 'timer': return `${mod}${t.idle ? 'idle' : 'after'} ${t.ms} ms`;
    case 'state': return `${mod}${t.variable} changes`;
    case 'boot': return 'boot';
  }
}

/** Label of an edge for graph views: trigger [condition] ~motion. */
export function formatEdgeLabel(project: Project, edge: FlowEdge, profile?: HardwareProfile | null): string {
  let s = formatTrigger(edge.trigger, profile);
  if (edge.condition && edge.condition.trim() !== '') s += ` [${normalizeCondition(edge.condition)}]`;
  if (edge.motionId) s += ` ~ ${project.motions[edge.motionId]?.name ?? `missing:${edge.motionId}`}`;
  return s;
}

/** Controls that can be used for a trigger type (buttons and keys act as buttons). */
export function controlsForTrigger(profile: HardwareProfile, type: 'button' | 'encoder' | 'modifier'): HardwareControl[] {
  if (type === 'encoder') return profile.controls.filter((c) => c.type === 'encoder');
  return profile.controls.filter((c) => c.type === 'button' || c.type === 'key' || c.type === 'pad' || c.type === 'switch');
}

function profileOf(project: Project, profile?: HardwareProfile | null): HardwareProfile | null {
  if (profile !== undefined) return profile;
  try {
    return getHardwareProfile(project.hardwareProfileId);
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------------------------

export type FlowFindingCode =
  | 'no_screens' | 'missing_initial' | 'edge_missing_screen' | 'unreachable_screen' | 'dead_end' | 'no_way_back'
  | 'ambiguous_trigger' | 'shadowed_transition' | 'unknown_control' | 'control_type_mismatch' | 'unknown_modifier'
  | 'invalid_trigger' | 'unknown_motion' | 'unknown_variable' | 'invalid_condition' | 'duplicate_variable'
  | 'invalid_variable' | 'duplicate_edge_id' | 'unknown_hardware_profile' | 'boot_not_initial' | 'limit_exceeded';

export interface FlowFinding {
  severity: 'error' | 'warning' | 'info';
  code: FlowFindingCode;
  message: string;
  screenId?: string;
  edgeId?: string;
  variable?: string;
  hint?: string;
}

/** Table limits of the generated firmware tables (indices are 8-bit, 0xFF = none). */
export const FLOW_LIMITS = { screens: 254, edges: 65534, variables: 255, motions: 254, controls: 254 } as const;

function navigateMappings(project: Project): ControlMapping[] {
  return project.controlMap.filter((m) => m.action.type === 'navigate' && m.action.ref !== '');
}

/** Successor lists per screen, including `controlMap` navigate actions ("*" scope applies to every screen). */
function successors(project: Project): Map<string, Set<string>> {
  const ids = Object.keys(project.screens);
  const out = new Map<string, Set<string>>(ids.map((id) => [id, new Set<string>()]));
  for (const e of project.flow.edges) {
    if (out.has(e.from) && out.has(e.to)) out.get(e.from)!.add(e.to);
  }
  for (const m of navigateMappings(project)) {
    if (!out.has(m.action.ref)) continue;
    if (m.scope === '*') for (const id of ids) out.get(id)!.add(m.action.ref);
    else out.get(m.scope)?.add(m.action.ref);
  }
  return out;
}

function reach(start: string, succ: Map<string, Set<string>>): Set<string> {
  const seen = new Set<string>([start]);
  const queue = [start];
  while (queue.length) {
    const cur = queue.shift()!;
    for (const n of succ.get(cur) ?? []) if (!seen.has(n)) { seen.add(n); queue.push(n); }
  }
  return seen;
}

/**
 * Validate the screen flow. `profile` defaults to the project's hardware profile; pass null to skip the
 * control checks. Findings are ordered: structure, per-edge (in edge order), reachability.
 */
export function validateFlow(project: Project, profile?: HardwareProfile | null): FlowFinding[] {
  const out: FlowFinding[] = [];
  const hw = profileOf(project, profile);
  if (profile === undefined && !hw) {
    out.push({ severity: 'warning', code: 'unknown_hardware_profile', message: `Hardware profile "${project.hardwareProfileId}" is not available; control ids were not checked.` });
  }
  const flow = project.flow;
  const screenIds = Object.keys(project.screens);
  const screenName = (id: string): string => project.screens[id]?.name ?? id;
  if (screenIds.length === 0) {
    out.push({ severity: 'info', code: 'no_screens', message: 'The project has no screens yet.' });
  } else if (!flow.initial || !project.screens[flow.initial]) {
    out.push({
      severity: 'error', code: 'missing_initial',
      message: flow.initial ? `The start screen "${flow.initial}" does not exist.` : 'No start screen is set.',
      hint: `Set one with flow.setInitial, e.g. "${project.screenOrder[0] ?? screenIds[0]}".`,
    });
  }
  if (screenIds.length > FLOW_LIMITS.screens) out.push({ severity: 'error', code: 'limit_exceeded', message: `${screenIds.length} screens exceed the table limit of ${FLOW_LIMITS.screens}.` });
  if (flow.variables.length > FLOW_LIMITS.variables) out.push({ severity: 'error', code: 'limit_exceeded', message: `${flow.variables.length} state variables exceed the limit of ${FLOW_LIMITS.variables}.` });

  // variables
  const varNames = new Set<string>();
  for (const v of flow.variables) {
    if (varNames.has(v.name)) out.push({ severity: 'error', code: 'duplicate_variable', variable: v.name, message: `State variable "${v.name}" is declared more than once.` });
    varNames.add(v.name);
    if (!isValidVariableName(v.name) || v.name === GUARD_EVENT_VALUE) {
      out.push({ severity: 'error', code: 'invalid_variable', variable: v.name, message: `"${v.name}" is not a valid state variable name.`, hint: 'Use letters, digits, "_" and "." (not starting with a digit); "true", "false" and "_value" are reserved.' });
    } else if (!Number.isInteger(v.initial) || v.initial < -2147483648 || v.initial > 2147483647) {
      out.push({ severity: 'warning', code: 'invalid_variable', variable: v.name, message: `Initial value ${v.initial} of "${v.name}" is not a 32-bit integer; the device truncates it.` });
    }
  }
  const knownVar = (n: string): boolean => varNames.has(n) || n === GUARD_EVENT_VALUE;

  // edges
  const edgeIds = new Set<string>();
  const perScreen = new Map<string, { key: string; cond: string; edge: FlowEdge; timerMs: number | null }[]>();
  for (const e of flow.edges) {
    if (edgeIds.has(e.id)) out.push({ severity: 'error', code: 'duplicate_edge_id', edgeId: e.id, message: `Transition id "${e.id}" is used more than once.` });
    edgeIds.add(e.id);
    for (const end of ['from', 'to'] as const) {
      if (!project.screens[e[end]]) {
        out.push({ severity: 'error', code: 'edge_missing_screen', edgeId: e.id, message: `Transition "${e.id}" ${end === 'from' ? 'starts at' : 'leads to'} screen "${e[end]}", which does not exist.` });
      }
    }
    const pt = parseTrigger(e.trigger);
    if (!pt.ok) {
      out.push({ severity: 'error', code: 'invalid_trigger', edgeId: e.id, screenId: e.from, message: `Transition "${e.id}": ${pt.message}` });
    } else {
      const t = pt.trigger;
      if (hw && (t.type === 'button' || t.type === 'encoder')) {
        const c = hw.controls.find((x) => x.id === t.control);
        if (!c) {
          out.push({ severity: 'error', code: 'unknown_control', edgeId: e.id, screenId: e.from, message: `Transition "${e.id}" uses control "${t.control}", which ${hw.name} does not have.`, hint: `Known ${t.type} controls: ${controlsForTrigger(hw, t.type).slice(0, 12).map((x) => x.id).join(', ')}` });
        } else if (!controlsForTrigger(hw, t.type).includes(c)) {
          out.push({ severity: 'error', code: 'control_type_mismatch', edgeId: e.id, screenId: e.from, message: `Transition "${e.id}" has a ${t.type} trigger on "${c.id}", which is a ${c.type}.` });
        }
      }
      if (hw && t.modifier) {
        const c = hw.controls.find((x) => x.id === t.modifier);
        if (!c || !controlsForTrigger(hw, 'modifier').includes(c)) {
          out.push({ severity: 'error', code: 'unknown_modifier', edgeId: e.id, screenId: e.from, message: `Transition "${e.id}" uses modifier "${t.modifier}", which is not a button on ${hw.name}.` });
        }
      }
      if (t.type === 'state' && !varNames.has(t.variable)) {
        out.push({ severity: 'error', code: 'unknown_variable', edgeId: e.id, variable: t.variable, message: `Transition "${e.id}" is triggered by "${t.variable}", which is not a declared state variable.`, hint: 'Declare it with flow.setVariable.' });
      }
      if (t.type === 'boot' && flow.initial && e.from !== flow.initial) {
        out.push({ severity: 'warning', code: 'boot_not_initial', edgeId: e.id, screenId: e.from, message: `Boot transition "${e.id}" does not start at the start screen, so it can never fire.` });
      }
    }
    const pg = parseGuard(e.condition);
    if (!pg.ok) {
      out.push({ severity: 'error', code: 'invalid_condition', edgeId: e.id, screenId: e.from, message: `Transition "${e.id}" condition: ${pg.error.message} (at character ${pg.error.pos + 1}).` });
    } else {
      for (const name of pg.variables) {
        if (!knownVar(name)) out.push({ severity: 'error', code: 'unknown_variable', edgeId: e.id, variable: name, message: `Transition "${e.id}" condition uses "${name}", which is not a declared state variable.`, hint: 'Declare it with flow.setVariable.' });
      }
      const compiled = compileGuard(pg.ast, (n) => (knownVar(n) ? 0 : undefined));
      if (!compiled.ok && pg.variables.every(knownVar)) {
        out.push({ severity: 'error', code: 'invalid_condition', edgeId: e.id, screenId: e.from, message: `Transition "${e.id}" condition: ${compiled.error.message}`, hint: `At most ${GUARD_MAX_STACK} nested operands.` });
      }
    }
    if (e.motionId !== undefined && !project.motions[e.motionId]) {
      out.push({ severity: 'error', code: 'unknown_motion', edgeId: e.id, screenId: e.from, message: `Transition "${e.id}" uses motion "${e.motionId}", which does not exist.` });
    }
    if (pt.ok) {
      const list = perScreen.get(e.from) ?? [];
      const key = triggerKey(pt.trigger);
      const cond = normalizeCondition(e.condition);
      const same = list.find((x) => x.key === key && x.cond === cond);
      if (same) {
        out.push({ severity: 'error', code: 'ambiguous_trigger', edgeId: e.id, screenId: e.from, message: `Transitions "${same.edge.id}" and "${e.id}" leave "${screenName(e.from)}" on the same trigger (${formatTrigger(e.trigger, hw)}${cond ? ` [${cond}]` : ''}); only the first can ever fire.` });
      } else {
        const blocker = list.find((x) => x.key === key && x.cond === '');
        if (blocker) {
          out.push({ severity: 'warning', code: 'shadowed_transition', edgeId: e.id, screenId: e.from, message: `Transition "${e.id}" can never fire: "${blocker.edge.id}" has the same trigger with no condition and comes first.`, hint: 'Move the conditional transition before the unconditional one, or add a condition to the first.' });
        }
      }
      list.push({ key, cond, edge: e, timerMs: pt.trigger.type === 'timer' && !pt.trigger.idle ? pt.trigger.ms : null });
      perScreen.set(e.from, list);
    }
  }

  // reachability
  if (flow.initial && project.screens[flow.initial] && screenIds.length > 1) {
    const succ = successors(project);
    const reachable = reach(flow.initial, succ);
    for (const id of project.screenOrder.length ? [...new Set([...project.screenOrder, ...screenIds])] : screenIds) {
      if (!project.screens[id]) continue;
      if (!reachable.has(id)) {
        out.push({ severity: 'warning', code: 'unreachable_screen', screenId: id, message: `Screen "${screenName(id)}" cannot be reached from the start screen.` });
        continue;
      }
      if (id === flow.initial) continue;
      const outgoing = [...(succ.get(id) ?? [])].filter((n) => n !== id);
      if (outgoing.length === 0) {
        out.push({ severity: 'warning', code: 'dead_end', screenId: id, message: `Screen "${screenName(id)}" is a dead end: nothing leads out of it.`, hint: 'Add a transition back (for example on HOME).' });
      } else if (!reach(id, succ).has(flow.initial)) {
        out.push({ severity: 'warning', code: 'no_way_back', screenId: id, message: `From screen "${screenName(id)}" there is no way back to the start screen.` });
      }
    }
  }
  return out;
}

/** True when a flow has no error-level findings. */
export function flowIsValid(findings: readonly FlowFinding[]): boolean {
  return !findings.some((f) => f.severity === 'error');
}

// ---------------------------------------------------------------------------------------------
// Simulator
// ---------------------------------------------------------------------------------------------

export type FlowEvent =
  | { type: 'button'; control: string; action: ButtonEvent }
  | { type: 'encoder'; control: string; action: EncoderEvent; steps?: number }
  | { type: 'midi'; kind: 'note'; note: number; on?: boolean; velocity?: number }
  | { type: 'midi'; kind: 'cc'; controller: number; value: number }
  | { type: 'midi'; kind: 'program'; program: number }
  /** "The timer with this delay has elapsed" — normally produced by tick(); can be injected. */
  | { type: 'timer'; ms: number }
  /** A state variable was set (by firmware code, a binding, the user in the simulator ...). */
  | { type: 'state'; name: string; value: number }
  | { type: 'boot' };

export interface ActiveTransition {
  /** Null when the navigation came from a `controlMap` navigate action. */
  edgeId: string | null;
  from: string;
  to: string;
  motionId: string | null;
  startMs: number;
  durationMs: number;
}

export interface VariableUpdate { name: string; from: number; to: number }

export interface FlowStep {
  /** Simulation clock when the step happened. */
  timeMs: number;
  /** Short label of what was processed, e.g. "button.HOME press", "timer 1500 ms", "transition end". */
  event: string;
  outcome: 'navigated' | 'no_match' | 'ignored' | 'queued' | 'completed';
  /** Screen after the step. */
  screen: string | null;
  /** Visual transition in progress after the step. */
  transition: ActiveTransition | null;
  /** Navigations started by this step, in order. */
  fired: ActiveTransition[];
  variableUpdates: VariableUpdate[];
  notes: string[];
}

export interface FlowRuntimeOptions {
  /** Hardware profile (defaults to the project's); used to tell buttons from encoders in `controlMap`. */
  profile?: HardwareProfile | null;
  duringTransition?: 'snap' | 'ignore' | 'queue';
  /** Synthesize `long` (held >= longPressMs, on tick) and `double` (two presses within doublePressMs) from press/release. */
  synthesizeGestures?: boolean;
  longPressMs?: number;
  doublePressMs?: number;
}

export interface FlowRuntimeState {
  timeMs: number;
  screen: string | null;
  transition: ActiveTransition | null;
  variables: Record<string, number>;
  held: string[];
}

export interface FlowRuntime {
  /** Model problems found while compiling the flow (edges with these never fire). */
  readonly problems: FlowFinding[];
  readonly options: Required<Omit<FlowRuntimeOptions, 'profile'>>;
  getState(): FlowRuntimeState;
  /** Process one event at the current simulation time. */
  dispatch(event: FlowEvent): FlowStep;
  /** Advance the clock by `ms`, firing transition ends, timers and long presses in time order. */
  tick(ms: number): FlowStep[];
  /** Back to the start screen at time 0 with initial variables. */
  reset(): void;
}

/** Most events processed at one instant of simulated time before tick() gives up (0 ms timer loops). */
export const FLOW_MAX_EVENTS_PER_INSTANT = 32;
/** Most variable changes of one event that raise a state trigger of their own. */
export const FLOW_MAX_CASCADE = 16;

interface Occurrence {
  type: 'button' | 'encoder' | 'midi' | 'timer' | 'state' | 'boot';
  control?: string;
  event?: string;
  kind?: 'note' | 'cc' | 'program';
  number?: number;
  variable?: string;
  ms?: number;
  /** Restrict matching to one timer edge (tick-generated timers). */
  edgeIndex?: number;
  value: number;
  label: string;
  input: boolean;
}

interface CompiledEdge {
  index: number;
  edge: FlowEdge;
  trigger: ParsedTrigger;
  guard: GuardAst | null;
}

interface CompiledAction {
  mapping: ControlMapping;
  trigger: ParsedTrigger;
}

const toInt32 = (v: number): number => (Number.isFinite(v) ? Math.trunc(v) | 0 : 0);

function matches(t: ParsedTrigger, o: Occurrence): boolean {
  if (t.type !== o.type) return false;
  switch (t.type) {
    case 'button':
    case 'encoder':
      return t.control === o.control && t.event === o.event;
    case 'midi':
      return t.kind === o.kind && t.event === o.event && (t.number === null || t.number === o.number);
    case 'timer':
      return t.ms === o.ms;
    case 'state':
      return t.variable === o.variable;
    case 'boot':
      return true;
  }
}

export function formatFlowEvent(event: FlowEvent): string {
  switch (event.type) {
    case 'button': return `${event.control} ${event.action}`;
    case 'encoder': return `${event.control} ${event.action}${event.steps && event.steps !== 1 ? ` x${event.steps}` : ''}`;
    case 'midi':
      if (event.kind === 'note') return `midi note ${event.note} ${event.on === false ? 'off' : 'on'}`;
      if (event.kind === 'cc') return `midi cc ${event.controller} = ${event.value}`;
      return `midi program ${event.program}`;
    case 'timer': return `timer ${event.ms} ms`;
    case 'state': return `${event.name} = ${event.value}`;
    case 'boot': return 'boot';
  }
}

function toOccurrence(event: FlowEvent): Occurrence {
  switch (event.type) {
    case 'button':
      return { type: 'button', control: event.control, event: event.action, value: event.action === 'release' ? 0 : 1, label: formatFlowEvent(event), input: true };
    case 'encoder':
      return { type: 'encoder', control: event.control, event: event.action, value: toInt32(event.steps ?? 1), label: formatFlowEvent(event), input: true };
    case 'midi':
      if (event.kind === 'note') {
        const on = event.on !== false;
        return { type: 'midi', kind: 'note', number: event.note, event: on ? 'on' : 'off', value: on ? toInt32(event.velocity ?? 127) : 0, label: formatFlowEvent(event), input: true };
      }
      if (event.kind === 'cc') return { type: 'midi', kind: 'cc', number: event.controller, event: 'change', value: toInt32(event.value), label: formatFlowEvent(event), input: true };
      return { type: 'midi', kind: 'program', number: event.program, event: 'change', value: toInt32(event.program), label: formatFlowEvent(event), input: true };
    case 'timer':
      return { type: 'timer', ms: event.ms, value: toInt32(event.ms), label: formatFlowEvent(event), input: false };
    case 'state':
      return { type: 'state', variable: event.name, value: toInt32(event.value), label: formatFlowEvent(event), input: false };
    case 'boot':
      return { type: 'boot', value: 0, label: 'boot', input: false };
  }
}

/**
 * Create a simulator for the project's flow. It never mutates the project; create a new runtime after
 * the flow changes. Edges that cannot be compiled (bad trigger, bad condition, missing screen) are
 * listed in `problems` and never fire.
 */
export function createFlowRuntime(project: Project, options: FlowRuntimeOptions = {}): FlowRuntime {
  const hw = profileOf(project, options.profile);
  const opts = {
    duringTransition: options.duringTransition ?? 'snap',
    synthesizeGestures: options.synthesizeGestures ?? true,
    longPressMs: options.longPressMs ?? 500,
    doublePressMs: options.doublePressMs ?? 300,
  } as const;
  const problems: FlowFinding[] = [];
  const declared = new Set(project.flow.variables.map((v) => v.name));

  const edges: CompiledEdge[] = [];
  project.flow.edges.forEach((edge, index) => {
    const pt = parseTrigger(edge.trigger);
    if (!pt.ok) { problems.push({ severity: 'error', code: 'invalid_trigger', edgeId: edge.id, message: `Transition "${edge.id}": ${pt.message}` }); return; }
    if (!project.screens[edge.from] || !project.screens[edge.to]) {
      problems.push({ severity: 'error', code: 'edge_missing_screen', edgeId: edge.id, message: `Transition "${edge.id}" refers to a screen that does not exist.` });
      return;
    }
    const pg = parseGuard(edge.condition);
    if (!pg.ok) { problems.push({ severity: 'error', code: 'invalid_condition', edgeId: edge.id, message: `Transition "${edge.id}" condition: ${pg.error.message}` }); return; }
    const unknown = pg.variables.find((n) => !declared.has(n) && n !== GUARD_EVENT_VALUE);
    if (unknown) { problems.push({ severity: 'error', code: 'unknown_variable', edgeId: edge.id, variable: unknown, message: `Transition "${edge.id}" condition uses undeclared variable "${unknown}".` }); return; }
    if (edge.motionId !== undefined && !project.motions[edge.motionId]) {
      problems.push({ severity: 'error', code: 'unknown_motion', edgeId: edge.id, message: `Transition "${edge.id}" uses missing motion "${edge.motionId}"; it fires as a cut.` });
    }
    edges.push({ index, edge, trigger: pt.trigger, guard: pg.ast });
  });

  const actions: CompiledAction[] = [];
  for (const mapping of project.controlMap) {
    if (mapping.action.type !== 'state.set' && mapping.action.type !== 'navigate') continue;
    const control = hw?.controls.find((c) => c.id === mapping.controlId);
    const isEncoder = control ? control.type === 'encoder' : mapping.event === 'cw' || mapping.event === 'ccw';
    const pt = parseTrigger({ type: isEncoder ? 'encoder' : 'button', ref: mapping.controlId, event: mapping.event, modifier: mapping.modifier });
    if (!pt.ok) continue;
    if (mapping.action.type === 'navigate' && !project.screens[mapping.action.ref]) continue;
    if (mapping.action.type === 'state.set' && !declared.has(mapping.action.ref)) {
      problems.push({ severity: 'error', code: 'unknown_variable', variable: mapping.action.ref, message: `Control mapping "${mapping.id}" sets undeclared state variable "${mapping.action.ref}"; it is ignored.` });
      continue;
    }
    actions.push({ mapping, trigger: pt.trigger });
  }

  const controlIndex = new Map<string, number>((hw?.controls ?? []).map((c, i) => [c.id, i]));
  const byControlOrder = (a: string, b: string): number =>
    (controlIndex.get(a) ?? 1e9) - (controlIndex.get(b) ?? 1e9) || (a < b ? -1 : a > b ? 1 : 0);

  let timeMs = 0;
  let screen: string | null = null;
  let transition: ActiveTransition | null = null;
  let vars = new Map<string, number>();
  let eventValue = 0;
  let held = new Set<string>();
  let enteredAtMs = 0;
  let lastInputMs = 0;
  let firedTimers = new Set<number>();
  let pressAt = new Map<string, number>();
  let longFired = new Set<string>();
  let lastPressAt = new Map<string, number>();
  let queued: { edge: CompiledEdge | null; action: CompiledAction | null; cause: string } | null = null;

  const reset = (): void => {
    timeMs = 0;
    screen = project.flow.initial && project.screens[project.flow.initial] ? project.flow.initial : null;
    transition = null;
    vars = new Map(project.flow.variables.map((v) => [v.name, toInt32(v.initial)]));
    eventValue = 0;
    held = new Set();
    enteredAtMs = 0;
    lastInputMs = 0;
    firedTimers = new Set();
    pressAt = new Map();
    longFired = new Set();
    lastPressAt = new Map();
    queued = null;
  };
  reset();

  const lookup = (name: string): number | undefined => (name === GUARD_EVENT_VALUE ? eventValue : vars.get(name));
  const guardTrue = (guard: GuardAst | null): boolean => evaluateGuard(guard, lookup) !== 0;
  const modifierOk = (t: ParsedTrigger): boolean => !t.modifier || held.has(t.modifier);

  const newStep = (label: string): FlowStep => ({
    timeMs, event: label, outcome: 'no_match', screen, transition, fired: [], variableUpdates: [], notes: [],
  });
  const seal = (step: FlowStep): FlowStep => {
    step.screen = screen;
    step.transition = transition ? { ...transition } : null;
    step.timeMs = timeMs;
    return step;
  };

  const start = (step: FlowStep, to: string, edge: FlowEdge | null): void => {
    const motion = edge?.motionId !== undefined ? project.motions[edge.motionId] : undefined;
    const durationMs = motion ? motionDuration(motion) : 0;
    const fired: ActiveTransition = { edgeId: edge?.id ?? null, from: screen ?? to, to, motionId: motion ? motion.id : null, startMs: timeMs, durationMs };
    screen = to;
    transition = durationMs > 0 ? fired : null;
    enteredAtMs = timeMs + durationMs;
    firedTimers = new Set();
    queued = null;
    step.fired.push({ ...fired });
    step.outcome = 'navigated';
  };

  /** Find what an occurrence navigates to from the current screen, without doing it. */
  const findNavigation = (o: Occurrence): { edge: CompiledEdge | null; action: CompiledAction | null } | null => {
    if (screen === null) return null;
    for (const wantModifier of [true, false]) {
      for (const ce of edges) {
        if (ce.edge.from !== screen || !!ce.trigger.modifier !== wantModifier) continue;
        if (o.edgeIndex !== undefined && ce.index !== o.edgeIndex) continue;
        if (!matches(ce.trigger, o) || !modifierOk(ce.trigger)) continue;
        if (guardTrue(ce.guard)) return { edge: ce, action: null };
      }
    }
    if (o.edgeIndex !== undefined) return null;
    for (const wantModifier of [true, false]) {
      for (const a of actions) {
        if (a.mapping.action.type !== 'navigate' || !!a.trigger.modifier !== wantModifier) continue;
        if (a.mapping.scope !== '*' && a.mapping.scope !== screen) continue;
        if (matches(a.trigger, o) && modifierOk(a.trigger)) return { edge: null, action: a };
      }
    }
    return null;
  };

  const navigate = (o: Occurrence, step: FlowStep): void => {
    const hit = findNavigation(o);
    if (!hit) return;
    if (transition) {
      if (opts.duringTransition === 'ignore') {
        if (step.outcome !== 'navigated') step.outcome = 'ignored';
        step.notes.push(`${o.label}: navigation ignored while a transition is running`);
        return;
      }
      if (opts.duringTransition === 'queue') {
        queued = { ...hit, cause: o.label };
        if (step.outcome !== 'navigated') step.outcome = 'queued';
        step.notes.push(`${o.label}: queued until the running transition ends`);
        return;
      }
      step.notes.push(`${o.label}: running transition ${transition.from} -> ${transition.to} cut short`);
    }
    if (hit.edge) start(step, hit.edge.edge.to, hit.edge.edge);
    else start(step, hit.action!.mapping.action.ref, null);
  };

  const setVar = (name: string, value: number, step: FlowStep, changed: string[]): void => {
    const from = vars.get(name);
    if (from === undefined) { step.notes.push(`unknown state variable "${name}" was not set`); return; }
    const to = toInt32(value);
    if (from === to) return;
    vars.set(name, to);
    step.variableUpdates.push({ name, from, to });
    if (changed.length < FLOW_MAX_CASCADE) changed.push(name);
    else step.notes.push(`more than ${FLOW_MAX_CASCADE} variable changes in one event: "${name}" raised no state trigger`);
  };

  /** Phase A (bookkeeping + variable updates), phase B (navigation), phase C (state cascades). */
  const processOccurrence = (o: Occurrence, step: FlowStep): void => {
    const changed: string[] = [];
    if (o.input) {
      lastInputMs = timeMs;
      // idle timers re-arm on input
      for (const ce of edges) if (ce.trigger.type === 'timer' && ce.trigger.idle) firedTimers.delete(ce.index);
    }
    eventValue = o.value;
    if (o.type === 'state') setVar(o.variable!, o.value, step, changed);
    const effective = screen;
    for (const a of actions) {
      if (a.mapping.action.type !== 'state.set') continue;
      if (a.mapping.scope !== '*' && a.mapping.scope !== effective) continue;
      if (matches(a.trigger, o) && modifierOk(a.trigger)) setVar(a.mapping.action.ref, a.mapping.action.value ?? 1, step, changed);
    }
    // a state event only navigates when the variable really changed
    if (o.type !== 'state' || changed.includes(o.variable!)) navigate(o, step);
    for (const name of changed) {
      if (o.type === 'state' && name === o.variable) continue;
      const value = vars.get(name) ?? 0;
      eventValue = value;
      navigate({ type: 'state', variable: name, value, label: `${name} = ${value}`, input: false }, step);
    }
  };

  const dispatch = (event: FlowEvent): FlowStep => {
    const o = toOccurrence(event);
    const step = newStep(o.label);
    let synthDouble = false;
    if (event.type === 'button') {
      if (event.action === 'press') {
        held.add(event.control);
        pressAt.set(event.control, timeMs);
        longFired.delete(event.control);
        const prev = lastPressAt.get(event.control);
        if (opts.synthesizeGestures && prev !== undefined && timeMs - prev <= opts.doublePressMs) {
          synthDouble = true;
          lastPressAt.delete(event.control);
        } else lastPressAt.set(event.control, timeMs);
      } else if (event.action === 'release') {
        held.delete(event.control);
        pressAt.delete(event.control);
      } else if (event.action === 'long') longFired.add(event.control);
    }
    processOccurrence(o, step);
    if (synthDouble && event.type === 'button') {
      processOccurrence({ type: 'button', control: event.control, event: 'double', value: 1, label: `${event.control} double`, input: true }, step);
    }
    return seal(step);
  };

  const timerBase = (t: ParsedTrigger & { type: 'timer' }): number => (t.idle ? Math.max(enteredAtMs, lastInputMs) : enteredAtMs);

  const tick = (ms: number): FlowStep[] => {
    const steps: FlowStep[] = [];
    const target = timeMs + Math.max(0, Math.floor(Number.isFinite(ms) ? ms : 0));
    let sameInstant = 0;
    let instant = -1;
    for (;;) {
      // earliest due thing: 0 = transition end, 1 = long press, 2 = timer
      let due = Infinity;
      let kind = -1;
      let which: string | CompiledEdge | null = null;
      if (transition) { due = transition.startMs + transition.durationMs; kind = 0; }
      if (opts.synthesizeGestures) {
        // equal due times resolve in control-table order (the C runtime scans controls by index)
        for (const control of [...pressAt.keys()].sort(byControlOrder)) {
          const at = pressAt.get(control)!;
          if (longFired.has(control)) continue;
          const t = at + opts.longPressMs;
          if (t < due) { due = t; kind = 1; which = control; }
        }
      }
      if (!transition && screen !== null) {
        for (const ce of edges) {
          if (ce.trigger.type !== 'timer' || ce.edge.from !== screen || firedTimers.has(ce.index)) continue;
          const t = timerBase(ce.trigger) + ce.trigger.ms;
          if (t < due) { due = t; kind = 2; which = ce; }
        }
      }
      if (kind < 0 || due > target) break;
      if (due > timeMs) timeMs = due;
      if (timeMs !== instant) { instant = timeMs; sameInstant = 0; }
      if (++sameInstant > FLOW_MAX_EVENTS_PER_INSTANT) {
        const step = newStep('tick');
        step.notes.push(`more than ${FLOW_MAX_EVENTS_PER_INSTANT} events at ${timeMs} ms (timer loop?) — remaining events skipped`);
        steps.push(seal(step));
        break;
      }
      if (kind === 0) {
        const done = transition!;
        const step = newStep('transition end');
        transition = null;
        step.outcome = 'completed';
        step.notes.push(`${done.from} -> ${done.to} finished`);
        const q = queued as { edge: CompiledEdge | null; action: CompiledAction | null; cause: string } | null;
        queued = null;
        if (q) {
          step.notes.push(`queued ${q.cause} fired`);
          if (q.edge) start(step, q.edge.edge.to, q.edge.edge);
          else start(step, q.action!.mapping.action.ref, null);
        }
        steps.push(seal(step));
      } else if (kind === 1) {
        const control = which as string;
        longFired.add(control);
        const step = newStep(`${control} long`);
        processOccurrence({ type: 'button', control, event: 'long', value: 1, label: `${control} long`, input: true }, step);
        // a synthesized long press that nothing reacts to is not worth a trace entry
        if (step.outcome !== 'no_match' || step.variableUpdates.length > 0 || step.notes.length > 0) steps.push(seal(step));
      } else {
        const ce = which as CompiledEdge;
        const t = ce.trigger as ParsedTrigger & { type: 'timer' };
        firedTimers.add(ce.index);
        const step = newStep(`timer ${t.ms} ms${t.idle ? ' idle' : ''}`);
        processOccurrence({ type: 'timer', ms: t.ms, edgeIndex: ce.index, value: toInt32(t.ms), label: step.event, input: false }, step);
        steps.push(seal(step));
      }
    }
    if (target > timeMs) timeMs = target;
    return steps;
  };

  return {
    problems,
    options: opts,
    getState: () => ({
      timeMs, screen, transition: transition ? { ...transition } : null,
      variables: Object.fromEntries(vars), held: [...held],
    }),
    dispatch,
    tick,
    reset,
  };
}

/** One entry of a `simulateFlow` script: an event, or `{ type: 'tick', ms }` to let time pass. */
export type FlowScriptItem = FlowEvent | { type: 'tick'; ms: number };

export interface FlowTrace {
  steps: FlowStep[];
  /** Screens in visiting order (starting with the start screen). */
  visited: string[];
  final: FlowRuntimeState;
  problems: FlowFinding[];
}

/** Run an event script from a fresh runtime and collect the trace. */
export function simulateFlow(project: Project, script: readonly FlowScriptItem[], options: FlowRuntimeOptions = {}): FlowTrace {
  const rt = createFlowRuntime(project, options);
  const steps: FlowStep[] = [];
  const visited: string[] = [];
  const first = rt.getState().screen;
  if (first !== null) visited.push(first);
  for (const item of script) {
    const produced = item.type === 'tick' ? rt.tick(item.ms) : [rt.dispatch(item)];
    for (const s of produced) {
      steps.push(s);
      for (const f of s.fired) visited.push(f.to);
    }
  }
  return { steps, visited, final: rt.getState(), problems: rt.problems };
}

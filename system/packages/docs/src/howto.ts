/**
 * Task-based how-to derivation (pure, deterministic). From the project's screen flow (edges + triggers),
 * its control map and the hardware profile it derives sentences such as
 *
 *   "To reach the Filter page: from Home press EDIT, then turn KNOB1 (encoder 3) clockwise."
 *
 * Paths are shortest paths (breadth-first, edges in project order) from the flow's initial screen.
 */
import type { ControlMapping, FlowEdge, HardwareProfile, Project, Trigger } from '@fm1box/project-model';

/** One navigation step along a flow edge. */
export interface NavStep { edgeId: string; from: string; to: string; action: string; condition?: string }

/** A derived how-to guide. */
export interface HowTo {
  id: string;
  kind: 'navigate' | 'control' | 'unreachable';
  /** "To reach the Filter page". */
  title: string;
  /** Ordered steps, each a short imperative sentence. */
  steps: string[];
  /** The whole guide as one sentence. */
  text: string;
  screenId?: string;
}

/** Human name of a hardware control: its label, plus "encoder N" for encoders (1-based). */
export function controlName(profile: HardwareProfile | null, id: string): string {
  const c = profile?.controls.find((x) => x.id === id);
  const label = c?.label ?? (id.split('.').pop() ?? id).toUpperCase();
  const enc = /^encoder\.(\d+)$/.exec(id);
  return enc ? `${label} (encoder ${Number(enc[1]) + 1})` : label;
}

/** Imperative phrase for a trigger ("press EDIT", "turn KNOB1 (encoder 3) clockwise", "wait 2 s"). */
export function describeTrigger(t: Trigger, profile: HardwareProfile | null): string {
  const name = t.ref ? controlName(profile, t.ref) : 'the control';
  let phrase: string;
  switch (t.type) {
    case 'button': phrase = t.event === 'long' ? `hold ${name}` : t.event === 'double' ? `double-press ${name}` : t.event === 'release' ? `release ${name}` : `press ${name}`; break;
    case 'encoder': phrase = t.event === 'cw' ? `turn ${name} clockwise` : t.event === 'ccw' ? `turn ${name} anticlockwise` : t.event === 'press' ? `push ${name}` : `turn ${name}`; break;
    case 'midi': {
      const m = /^(note|cc):(\d+)$/.exec(t.ref);
      phrase = m ? (m[1] === 'note' ? `send MIDI note ${m[2]}` : `send MIDI CC ${m[2]}`) : t.ref === 'program' ? 'send a MIDI program change' : `send MIDI ${t.ref || 'input'}`;
      break;
    }
    case 'timer': {
      const ms = Number(t.event || t.ref);
      phrase = Number.isFinite(ms) && ms > 0 ? `wait ${ms >= 1000 ? `${Math.round(ms / 100) / 10} s` : `${ms} ms`}` : 'wait';
      break;
    }
    case 'state': phrase = `wait until ${t.ref || 'the state'} changes`; break;
    case 'boot': phrase = 'switch the device on'; break;
    default: phrase = `use ${name}`;
  }
  return t.modifier ? `hold ${controlName(profile, t.modifier)} and ${phrase}` : phrase;
}

const screenName = (p: Project, id: string) => p.screens[id]?.name ?? id;

/** Shortest navigation path from the flow's initial screen to every reachable screen. */
export function shortestPaths(project: Project, profile: HardwareProfile | null): Map<string, NavStep[]> {
  const start = project.flow.initial && project.screens[project.flow.initial] ? project.flow.initial : project.screenOrder[0];
  const paths = new Map<string, NavStep[]>();
  if (!start) return paths;
  paths.set(start, []);
  const queue = [start];
  const edges = project.flow.edges.filter((e) => project.screens[e.from] && project.screens[e.to] && e.trigger.type !== 'boot');
  while (queue.length) {
    const cur = queue.shift()!;
    for (const e of edges) {
      if (e.from !== cur || paths.has(e.to)) continue;
      paths.set(e.to, [...paths.get(cur)!, { edgeId: e.id, from: e.from, to: e.to, action: describeTrigger(e.trigger, profile), ...(e.condition ? { condition: e.condition } : {}) }]);
      queue.push(e.to);
    }
  }
  return paths;
}

function stepSentence(s: NavStep): string {
  return `${s.action}${s.condition ? ` (only when ${s.condition})` : ''}`;
}

/** Action wording of a control mapping ("change Cutoff", "open the Filter page"). */
export function describeMapping(m: ControlMapping, project: Project): string {
  const ref = m.action.ref;
  const param = (() => {
    const [g, pid] = ref.split('.');
    const def = g && pid ? project.graphs[g]?.params.find((x) => x.id === pid) : undefined;
    return def?.name ?? (pid || ref || 'a parameter');
  })();
  switch (m.action.type) {
    case 'param.set': return m.action.value !== undefined ? `set ${param} to ${m.action.value}` : `change ${param}`;
    case 'param.inc': return `change ${param}`;
    case 'note': return ref ? `play note ${ref}` : 'play a note';
    case 'navigate': return `open the ${screenName(project, ref)} page`;
    case 'transport': return ref ? `${ref} the sequencer` : 'start or stop the sequencer';
    case 'preset': return ref ? `load preset ${ref}` : 'change preset';
    case 'state.set': return `set ${ref || 'the state'}${m.action.value !== undefined ? ` to ${m.action.value}` : ''}`;
    default: return ref ? `run ${ref}` : 'run a custom action';
  }
}

/** Gesture for a mapping's control and event ("turn KNOB2 (encoder 4)", "press PLAY"). */
export function mappingGesture(m: ControlMapping, profile: HardwareProfile | null): string {
  const type = profile?.controls.find((c) => c.id === m.controlId)?.type ?? (m.controlId.split('.')[0] as string);
  const trig: Trigger = { type: type === 'encoder' ? 'encoder' : 'button', ref: m.controlId, event: m.event, ...(m.modifier ? { modifier: m.modifier } : {}) };
  if (type === 'encoder' && (m.event === 'turn' || m.event === 'change' || m.event === 'rotate')) return `${m.modifier ? `hold ${controlName(profile, m.modifier)} and ` : ''}turn ${controlName(profile, m.controlId)}`;
  if (type === 'pot' || type === 'fader') return `${m.modifier ? `hold ${controlName(profile, m.modifier)} and ` : ''}move ${controlName(profile, m.controlId)}`;
  if (type === 'key') return `play the ${controlName(profile, m.controlId)} key`;
  return describeTrigger(trig, profile);
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Derive every how-to guide: one per screen (how to reach it) and one per control mapping. */
export function deriveHowTos(project: Project, profile: HardwareProfile | null): HowTo[] {
  const out: HowTo[] = [];
  const paths = shortestPaths(project, profile);
  const startId = project.flow.initial && project.screens[project.flow.initial] ? project.flow.initial : project.screenOrder[0];
  const startName = startId ? screenName(project, startId) : 'the first screen';
  const route = (target: string): string | null => {
    const steps = paths.get(target);
    if (!steps) return null;
    return steps.length ? `from ${startName} ${steps.map(stepSentence).join(', then ')}` : `it is the ${startName} page, shown at start-up`;
  };
  for (const id of project.screenOrder) {
    if (!project.screens[id] || id === startId) continue;
    const name = screenName(project, id);
    const steps = paths.get(id);
    if (steps) {
      out.push({ id: `reach-${id}`, kind: 'navigate', screenId: id, title: `To reach the ${name} page`, steps: [`Start on the ${startName} page.`, ...steps.map((s) => `${cap(stepSentence(s))}.`)], text: `To reach the ${name} page: ${route(id)}.` });
    } else {
      out.push({ id: `reach-${id}`, kind: 'unreachable', screenId: id, title: `The ${name} page`, steps: [`No transition in the screen flow leads to ${name}; add one in the Motion workspace.`], text: `The ${name} page cannot be reached from ${startName} through the screen flow yet.` });
    }
  }
  project.controlMap.forEach((m, i) => {
    const what = describeMapping(m, project);
    const gesture = mappingGesture(m, profile);
    const scoped = m.scope !== '*' && project.screens[m.scope];
    const where = scoped ? route(m.scope) : null;
    const steps = scoped
      ? [...(paths.get(m.scope) ? [`Go to the ${screenName(project, m.scope)} page${where && paths.get(m.scope)!.length ? ` (${where})` : ''}.`] : [`Open the ${screenName(project, m.scope)} page.`]), `${cap(gesture)}.`]
      : [`On any page, ${gesture}.`];
    const text = scoped
      ? `To ${what}: go to the ${screenName(project, m.scope)} page${where && paths.get(m.scope)?.length ? ` (${where})` : ''}, then ${gesture}.`
      : `To ${what}: from any page, ${gesture}.`;
    out.push({ id: `map-${m.id || i}`, kind: 'control', title: `To ${what}`, steps, text, ...(scoped ? { screenId: m.scope } : {}) });
  });
  return out;
}

/** Flow edges as navigation-map rows (from, gesture, to, condition), in project order. */
export function navigationRows(project: Project, profile: HardwareProfile | null): { from: string; gesture: string; to: string; condition: string; edge: FlowEdge }[] {
  return project.flow.edges
    .filter((e) => project.screens[e.from] || e.trigger.type === 'boot')
    .map((e) => ({ from: project.screens[e.from]?.name ?? '(start)', gesture: describeTrigger(e.trigger, profile), to: screenName(project, e.to), condition: e.condition ?? '', edge: e }));
}

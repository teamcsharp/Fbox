/**
 * Graph compiler (pure): validates a DspGraph, schedules it, plans voices and memory, and produces a
 * `Plan` — a JSON-serialisable description that both back ends execute identically:
 *   - `GraphProcessor` (processor.ts): the real-time VM over the generated host kernels;
 *   - `emitGraphC` (emit-c.ts): straight-line C for the target.
 *
 * Signal model: audio = one float per frame; control/event = one float per quantum (default 32 frames).
 * Several edges into one input are summed (each scaled by its `amount`). A control edge into a parameter
 * adds to the parameter's base value and the result is clamped to the parameter range.
 */
import type { DspEdge, DspGraph, HardwareProfile } from '@fm1box/project-model';
import { stateBytes } from './gen-c';
import { bufferFrames, instanceSizes } from './instance';
import type { CheckedKernel, KernelSource, KParam, PortKind } from './lang';
import { getLibrary } from './library';
import { KernelSet } from './registry';

/** Finding severity: any `error` makes the compile fail (`ok: false`); warnings and info never do. */
export type Severity = 'error' | 'warning' | 'info';

/**
 * One validation result of `compileGraph` / `validateGraph`. Codes are stable, e.g. errors `unknown_node_type`,
 * `type_mismatch`, `unconnected_input`, `illegal_cycle`, `no_output`, `param_out_of_range`, `polyphony_limit`,
 * `ram_limit`, `flash_limit`, `cpu_limit`; warnings `unreachable_node`, `ram_high`, `sample_missing`; info
 * `ram_limit_unknown`, `polyphony_unused`.
 */
export interface Finding {
  severity: Severity;
  /** Stable machine-readable code, e.g. "type_mismatch". */
  code: string;
  /** Human-readable explanation naming the node / port / value. */
  message: string;
  /** Node id the finding is about, if any. */
  node?: string;
  /** Edge id, if any. */
  edge?: string;
  /** Port id, if any. */
  port?: string;
  /** Parameter id (node or graph parameter), if any. */
  param?: string;
  /** What to do about it. */
  hint?: string;
}

/** Options of `compileGraph` / `validateGraph`; all optional. */
export interface CompileOptions {
  /** Defaults to the hardware profile's sample rate, else 44100. */
  sampleRate?: number;
  /** Control block in frames; must divide the target's 128-frame callback. Default 32. */
  quantum?: number;
  /** Hardware profile for resource limits. Without it limits are not checked (reported as unknown). */
  profile?: HardwareProfile;
  /** User kernels from project settings (`instruments.customKernels`). */
  customKernels?: Record<string, unknown>;
  /** Known sample slots: frames per slot (for flash estimates and missing-sample warnings). */
  samples?: Record<number, { frames: number; rate: number }>;
  /** Extra scope taps on arbitrary audio outputs. */
  taps?: { id: string; node: string; port: string }[];
  /** Upper bound on polyphony (default 32); more is a `polyphony_limit` error. */
  maxVoices?: number;
}

/** A buffer index or control slot; `voice` = relative to the per-voice region. */
export interface PlanRef { off: number; voice: boolean }

/**
 * One step of a segment, executed once per quantum (per active voice in voice segments):
 *  - `ctl`: control slot `dst` = (base value `base`, or 0 when base is -1) + Σ amount·src, clamped to min..max when `clamp`;
 *  - `mix`: audio buffer `dst` (+= when `accumulate`) Σ gain·src over the quantum's frames;
 *  - `run`: run the kernel of plan node `node` over the quantum.
 */
export type PlanOp =
  | { op: 'ctl'; dst: PlanRef; base: number; min: number; max: number; clamp: boolean; terms: { src: PlanRef; amount: number }[] }
  | { op: 'mix'; dst: PlanRef; accumulate: boolean; terms: { src: PlanRef; gain: number }[] }
  | { op: 'run'; node: number };

/**
 * A run of nodes with the same scope, in execution order. A `voice` segment runs once per active voice;
 * its results that feed global nodes are summed into global accumulators (`sumAudio` / `sumCtl`).
 */
export interface PlanSegment {
  scope: 'voice' | 'global';
  /** Plan node indices in this segment. */
  nodes: number[];
  ops: PlanOp[];
  /** Voice segments: global accumulators cleared before the voice loop … */
  clearBufs: number[];
  clearSlots: number[];
  /** … and filled after each active voice has run its ops. */
  sumAudio: { dst: number; src: number; gain: number }[];
  sumCtl: { dst: number; src: number; amount: number }[];
}

/** A compiled node instance: kernel type, scope and where its state, control slots and audio ports live. */
export interface PlanNode {
  /** Node id in the source graph. */
  id: string;
  /** Kernel id. */
  type: string;
  name?: string;
  scope: 'voice' | 'global';
  /** Custom (user FKL) kernel: interpreted on the host; its definition is in `Plan.customKernels`. */
  custom: boolean;
  /** Offsets relative to the node's region (global or one voice). */
  fOff: number; iOff: number; cOff: number; pOff: number;
  /** Delay lines in the float region: offset and length in frames. */
  bufs: { off: number; frames: number }[];
  /** Audio port -> buffer (inputs, then outputs). */
  ports: PlanRef[];
  /** Index of this node's first parameter in the base-value array. */
  paramBase: number;
  /** Base value of every kernel parameter (defaults overridden by the graph node). */
  params: number[];
  /** Per parameter: true when edges modulate it (then a ctl op computes it every quantum). */
  modulated: boolean[];
  /** Control slots (relative to cOff) that hold a constant: unconnected inputs. */
  constants: { slot: number; value: number }[];
  /** Reset values of the f32 / i32 state fields, in storage order; `seed[k]` = 1 where an i32 field takes the instance seed. */
  init: { f: number[]; i: number[]; seed: number[] };
  /** What the VM needs to know about each parameter (the plan is self-contained: no kernel definitions needed to run it). */
  paramMeta: { id: string; min: number; max: number; integer: boolean; fixed: boolean }[];
  /** Index of each host-fed f32 state field (note, gate, velocity, CC value …) by name. */
  host: Record<string, number>;
}

/** An exposed graph parameter in a plan: setting it writes the same value into every target node parameter. */
export interface PlanGraphParam {
  id: string; name: string; min: number; max: number; default: number; curve: 'linear' | 'log' | 'exp';
  /** MIDI CC number (0..127) that drives this parameter, if mapped. */
  cc?: number;
  /** Value for each controller position 0..127 (float32). Precomputed so host and target map CCs identically, without pow(). */
  ccTable?: number[];
  /** Plan node index and kernel parameter index of each live target. */
  targets: { node: number; param: number }[];
}

/** Map a controller position 0..127 onto a parameter range along its curve. */
export function ccToValue(p: { min: number; max: number; curve?: 'linear' | 'log' | 'exp' }, cc: number): number {
  const t = Math.min(127, Math.max(0, cc)) / 127;
  if (p.curve === 'log' && p.min > 0) return Math.fround(p.min * Math.pow(p.max / p.min, t));
  if (p.curve === 'exp') return Math.fround(p.min + (p.max - p.min) * t * t);
  return Math.fround(p.min + (p.max - p.min) * t);
}

/**
 * The compiled graph: self-contained, JSON-serialisable, executed identically by `GraphProcessor` (host) and
 * the C emitted by `emitGraphC` (target). Offsets index the global region or, for `voice: true` refs, the
 * region of the voice being processed.
 */
export interface Plan {
  version: 1;
  graphId: string;
  name: string;
  /** Hz. */
  sampleRate: number;
  /** Control block in frames (control values update once per quantum). */
  quantum: number;
  /** Number of voices (0 = the graph has no per-voice nodes). */
  voices: number;
  /** Voice mode from the first midi.note node (`mono` / `legato` use one voice). */
  mode: 'poly' | 'mono' | 'legato';
  /** Voice stealing when all voices are busy (`none` drops the new note). */
  steal: 'oldest' | 'quietest' | 'none';
  /** Nodes in execution order. */
  nodes: PlanNode[];
  segments: PlanSegment[];
  /** Region sizes: floats, ints, control slots, audio buffers, port-table entries. */
  global: { f: number; i: number; c: number; a: number; p: number };
  voice: { f: number; i: number; c: number; a: number; p: number };
  /** Length of the parameter base-value array (sum of all nodes' parameter counts). */
  paramCount: number;
  /** Global buffers holding the master output. */
  out: { l: number; r: number };
  graphParams: PlanGraphParam[];
  /** Scope taps (util.tap nodes and `CompileOptions.taps`): audio buffers readable for metering. */
  taps: { id: string; buf: PlanRef }[];
  /** Definitions of the custom kernels this plan uses (interpreted on the host, emitted as C for the target). */
  customKernels: Record<string, KernelSource>;
}

/** Estimated cost of one graph node (all its instances: one per voice for voice-scope nodes). */
export interface NodeCost {
  node: string;
  type: string;
  scope: 'voice' | 'global';
  /** Number of instances (voices for voice-scope nodes, else 1). */
  instances: number;
  /** Bytes for all instances: state structs + delay lines + control slots + audio buffers. */
  ramBytes: number;
  /** State-struct bytes, all instances. */
  stateBytes: number;
  /** Delay-line bytes (4 per frame), all instances. */
  bufferBytes: number;
  /** Weighted operations per output frame, all instances. */
  opsPerSample: number;
  /** Code bytes of the kernel type, attributed to its first node (0 for repeats). */
  codeBytes: number;
}

/**
 * Estimated target resources of a compiled graph, compared against the hardware profile's limits. All
 * numbers are inferred from the IR (see `CODE_BYTES_PER_IR_NODE`, `CYCLES_PER_OP_ASSUMED`), never measured.
 */
export interface ResourceReport {
  /** Every number here is an estimate from the IR, not a measurement on hardware. */
  confidence: 'inferred';
  /** How the estimate was made (assumptions in words). */
  basis: string;
  /** Total RAM, bytes. */
  ramBytes: number;
  /** Total flash (code + tables + samples), bytes. */
  flashBytes: number;
  /** Weighted operations per output frame, whole graph. */
  opsPerSample: number;
  voices: number;
  nodes: NodeCost[];
  overhead: { routingOpsPerSample: number; voiceBookkeepingBytes: number; tableBytes: number; glueCodeBytes: number; sampleBytes: number };
  /** Limits from the hardware profile (null = unknown / no profile) and how firmly each is established. */
  limits: {
    ramBytes: number | null; flashAppBytes: number | null; cpuMhz: number | null;
    ramConfidence: string; flashConfidence: string; cpuConfidence: string;
  };
  /** Fractions of the limit, or null when the limit is unknown. */
  usage: { ram: number | null; flash: number | null; cpu: number | null };
}

/**
 * Result of `compileGraph`. `ok` is false when any finding is an error. Structural errors stop compilation
 * (`plan`, `resources`, `voicePlan` null, `order` empty); resource-limit errors (`ram_limit`, `flash_limit`,
 * `cpu_limit`) are found after planning, so the plan and the estimate are still returned with `ok: false`.
 */
export interface CompileResult {
  ok: boolean;
  findings: Finding[];
  plan: Plan | null;
  resources: ResourceReport | null;
  /** Node ids in execution order (unreachable nodes are not compiled and not listed). */
  order: string[];
  /** Voice count / mode and which nodes run per voice vs. once globally. */
  voicePlan: { voices: number; mode: Plan['mode']; steal: Plan['steal']; voiceNodes: string[]; globalNodes: string[] } | null;
}

/** Inferred bytes of target code per IR node; replace with measured values once a target build exists. */
export const CODE_BYTES_PER_IR_NODE = 6;
/** Inferred CPU cycles per weighted operation on the target; unknown until measured. */
export const CYCLES_PER_OP_ASSUMED = 4;

interface NodeInfo {
  index: number;
  id: string;
  k: CheckedKernel;
  params: number[];
  live: boolean;
  scope: 'voice' | 'global';
  seg: number;
  plan?: PlanNode;
}

interface ResolvedEdge {
  edge: DspEdge;
  src: NodeInfo;
  dst: NodeInfo;
  kind: PortKind;
  /** Source: audio port index or control slot index. */
  srcIndex: number;
  /** Destination: audio port index, or control slot index. */
  dstIndex: number;
  dstIsParam: boolean;
}

function near(want: string, have: string[]): string {
  const family = want.split('.')[0];
  const same = have.filter((h) => h.split('.')[0] === family);
  return (same.length ? same : have).slice(0, 10).join(', ');
}

/**
 * Validate and compile a DSP graph into a `Plan`: resolves node types (built-in + `opts.customKernels`),
 * checks parameters, port kinds, cycles (only through `breaksCycle` nodes) and the single `out.stereo`
 * output, drops nodes that reach neither the output nor a `util.tap`, plans voices from `midi.note` nodes, schedules nodes
 * topologically into voice / global segments, lays out memory and estimates resources against
 * `opts.profile`. Pure and deterministic. Problems are returned as findings, not thrown (an internal
 * scheduler failure, which would be a compiler bug, throws).
 */
export function compileGraph(graph: DspGraph, opts: CompileOptions = {}): CompileResult {
  const findings: Finding[] = [];
  const add = (severity: Severity, code: string, message: string, extra: Partial<Finding> = {}) => findings.push({ severity, code, message, ...extra });
  const fail = (): CompileResult => ({ ok: false, findings, plan: null, resources: null, order: [], voicePlan: null });

  const sampleRate = opts.sampleRate ?? opts.profile?.audio.sampleRate.value ?? 44100;
  const quantum = opts.quantum ?? 32;
  if (!Number.isInteger(quantum) || quantum < 1 || quantum > 128 || 128 % quantum !== 0) {
    add('error', 'bad_quantum', `Control block of ${quantum} frames is not supported`, { hint: 'Use 8, 16, 32, 64 or 128 (it must divide the 128-frame audio callback).' });
    return fail();
  }
  const kset = new KernelSet(opts.customKernels);
  for (const e of kset.errors) add('error', 'custom_kernel_invalid', `Custom kernel "${e.id}" does not compile: ${e.message}`, { hint: 'Fix the kernel code or its port/parameter lists.' });
  const typeIds = kset.all().map((k) => k.def.id);

  // ---- nodes -----------------------------------------------------------------------------------
  const infos: NodeInfo[] = [];
  const byId = new Map<string, NodeInfo>();
  graph.nodes.forEach((node, index) => {
    if (byId.has(node.id) || infos.some((n) => n.id === node.id)) {
      add('error', 'duplicate_node', `Two nodes share the id "${node.id}"`, { node: node.id });
      return;
    }
    const k = kset.get(node.type);
    if (!k) {
      add('error', 'unknown_node_type', `Node "${node.id}" has unknown type "${node.type}"`, { node: node.id, hint: `Known types include: ${near(node.type, typeIds)}. Use dsp.listNodes.` });
      return;
    }
    const params = k.def.params.map((p) => p.default);
    for (const [key, value] of Object.entries(node.params ?? {})) {
      const pi = k.def.params.findIndex((p) => p.id === key);
      if (pi < 0) {
        add('warning', 'unknown_param', `Node "${node.id}" (${node.type}) has no parameter "${key}"`, { node: node.id, param: key, hint: `Parameters: ${k.def.params.map((p) => p.id).join(', ') || 'none'}.` });
        continue;
      }
      const p = k.def.params[pi]!;
      if (!Number.isFinite(value) || value < p.min || value > p.max) {
        add('error', 'param_out_of_range', `${node.id}.${key} = ${value} is outside ${p.min}..${p.max}${p.unit ? ' ' + p.unit : ''}`, { node: node.id, param: key, hint: `Set it between ${p.min} and ${p.max}.` });
        continue;
      }
      if ((p.type === 'int' || p.type === 'enum' || p.type === 'bool') && !Number.isInteger(value)) {
        add('error', 'param_not_integer', `${node.id}.${key} = ${value} must be a whole number`, { node: node.id, param: key, hint: p.options ? `Options: ${p.options.map((o, i) => `${i}=${o}`).join(', ')}.` : undefined });
        continue;
      }
      params[pi] = value;
    }
    const info: NodeInfo = { index, id: node.id, k, params, live: false, scope: 'global', seg: -1 };
    infos.push(info);
    byId.set(node.id, info);
  });

  // ---- edges -----------------------------------------------------------------------------------
  const edges: ResolvedEdge[] = [];
  const edgeIds = new Set<string>();
  const seenPairs = new Set<string>();
  for (const edge of graph.edges) {
    if (edgeIds.has(edge.id)) { add('error', 'duplicate_edge_id', `Two edges share the id "${edge.id}"`, { edge: edge.id }); continue; }
    edgeIds.add(edge.id);
    const src = byId.get(edge.from.node), dst = byId.get(edge.to.node);
    if (!src || !dst) {
      const missing = !src ? edge.from.node : edge.to.node;
      if (!graph.nodes.some((n) => n.id === missing)) add('error', 'unknown_node', `Edge "${edge.id}" refers to missing node "${missing}"`, { edge: edge.id, hint: 'Remove the edge or add the node.' });
      continue;
    }
    const outPort = src.k.def.outputs.find((p) => p.id === edge.from.port && !p.hidden);
    if (!outPort) {
      add('error', 'unknown_port', `${src.id} (${src.k.def.id}) has no output "${edge.from.port}"`, { edge: edge.id, node: src.id, port: edge.from.port, hint: `Outputs: ${src.k.def.outputs.filter((p) => !p.hidden).map((p) => `${p.id} (${p.kind})`).join(', ') || 'none'}.` });
      continue;
    }
    const inPort = dst.k.def.inputs.find((p) => p.id === edge.to.port && !p.hidden);
    const param: KParam | undefined = inPort ? undefined : dst.k.def.params.find((p) => p.id === edge.to.port);
    if (!inPort && !param) {
      const ins = dst.k.def.inputs.filter((p) => !p.hidden).map((p) => `${p.id} (${p.kind})`);
      const mods = dst.k.def.params.filter((p) => !p.static).map((p) => p.id);
      add('error', 'unknown_port', `${dst.id} (${dst.k.def.id}) has no input or parameter "${edge.to.port}"`, { edge: edge.id, node: dst.id, port: edge.to.port, hint: `Inputs: ${ins.join(', ') || 'none'}. Modulatable parameters: ${mods.join(', ') || 'none'}.` });
      continue;
    }
    if (param?.static) {
      add('error', 'param_not_modulatable', `${dst.id}.${param.id} is a compile-time parameter and cannot be modulated`, { edge: edge.id, node: dst.id, param: param.id, hint: 'Set it as a node parameter instead.' });
      continue;
    }
    const dstKind: PortKind = inPort ? inPort.kind : 'control';
    if (outPort.kind !== dstKind) {
      const hint = outPort.kind === 'control' && dstKind === 'audio' ? 'Insert mod.c2a (control to audio).'
        : outPort.kind === 'audio' && dstKind === 'control' ? 'Insert mod.follow (audio to control), or connect to an audio input.'
        : outPort.kind === 'event' ? 'Events trigger envelopes/drums: connect to an event input ("trig").'
        : dstKind === 'event' ? 'Connect an event output (midi.note "trig", util.clock "tick") to this trigger input.'
        : undefined;
      add('error', 'type_mismatch', `Cannot connect ${outPort.kind} output ${src.id}.${outPort.id} to ${dstKind} ${param ? 'parameter' : 'input'} ${dst.id}.${edge.to.port}`, { edge: edge.id, hint });
      continue;
    }
    if (edge.kind !== dstKind) add('warning', 'edge_kind_stale', `Edge "${edge.id}" is labelled ${edge.kind} but connects ${dstKind} ports`, { edge: edge.id, hint: `Set the edge kind to "${dstKind}".` });
    if (!Number.isFinite(edge.amount)) { add('error', 'bad_amount', `Edge "${edge.id}" has a non-finite amount`, { edge: edge.id }); continue; }
    const pair = `${src.id}.${outPort.id}>${dst.id}.${edge.to.port}`;
    if (seenPairs.has(pair)) add('warning', 'duplicate_edge', `${src.id}.${outPort.id} is connected to ${dst.id}.${edge.to.port} more than once (the signals add up)`, { edge: edge.id });
    seenPairs.add(pair);
    const srcIndex = outPort.kind === 'audio'
      ? src.k.layout.audio.findIndex((a) => a.id === outPort.id && a.role === 'out')
      : src.k.layout.control.findIndex((c) => c.id === outPort.id && c.role === 'out');
    const dstIndex = dstKind === 'audio'
      ? dst.k.layout.audio.findIndex((a) => a.id === edge.to.port && a.role === 'in')
      : dst.k.layout.control.findIndex((c) => c.id === edge.to.port && c.role !== 'out');
    edges.push({ edge, src, dst, kind: dstKind, srcIndex, dstIndex, dstIsParam: !!param });
  }

  // ---- outputs, liveness -----------------------------------------------------------------------
  const outs = infos.filter((n) => n.k.def.id === 'out.stereo');
  if (outs.length === 0) add('error', 'no_output', 'The graph has no out.stereo node', { hint: 'Add an out.stereo node and connect the signal to it.' });
  if (outs.length > 1) add('error', 'multiple_outputs', `The graph has ${outs.length} out.stereo nodes (${outs.map((n) => n.id).join(', ')}); exactly one is allowed`, { node: outs[1]!.id, hint: 'Mix the signals (mix.mixer4) into a single out.stereo.' });
  const incoming = new Map<NodeInfo, ResolvedEdge[]>();
  for (const e of edges) (incoming.get(e.dst) ?? incoming.set(e.dst, []).get(e.dst)!).push(e);
  const stack = infos.filter((n) => n.k.def.id === 'out.stereo' || n.k.def.id === 'util.tap');
  for (const n of stack) n.live = true;
  while (stack.length) {
    const n = stack.pop()!;
    for (const e of incoming.get(n) ?? []) if (!e.src.live) { e.src.live = true; stack.push(e.src); }
  }
  for (const n of infos) {
    if (!n.live) add('warning', 'unreachable_node', `Node "${n.id}" (${n.k.def.id}) does not reach the output and is not compiled`, { node: n.id, hint: 'Connect it towards out.stereo, or remove it.' });
  }
  const live = infos.filter((n) => n.live);
  const liveEdges = edges.filter((e) => e.src.live && e.dst.live);
  for (const n of live) {
    const ins = incoming.get(n) ?? [];
    for (const p of n.k.def.inputs) {
      if (p.required && !ins.some((e) => !e.dstIsParam && e.edge.to.port === p.id)) {
        add('error', 'unconnected_input', `Required input ${n.id}.${p.id} (${p.kind}) is not connected`, { node: n.id, port: p.id, hint: `Connect a${p.kind === 'audio' ? 'n audio' : ` ${p.kind}`} output to it.` });
      }
    }
    if (n.k.def.id === 'out.stereo' && !ins.some((e) => !e.dstIsParam)) {
      add('error', 'output_unconnected', `Nothing is connected to ${n.id}`, { node: n.id, hint: 'Connect an audio output to its "in", "l" or "r" input.' });
    }
  }

  // ---- cycles (Tarjan SCC over edges that do not start at a delay node) --------------------------
  const deps = new Map<NodeInfo, NodeInfo[]>();
  for (const n of live) deps.set(n, []);
  for (const e of liveEdges) if (!e.src.k.def.breaksCycle) deps.get(e.src)!.push(e.dst);
  {
    let counter = 0;
    const idx = new Map<NodeInfo, number>(), low = new Map<NodeInfo, number>(), on = new Set<NodeInfo>(), st: NodeInfo[] = [];
    const visit = (v: NodeInfo): void => {
      idx.set(v, counter); low.set(v, counter); counter++;
      st.push(v); on.add(v);
      for (const w of deps.get(v)!) {
        if (!idx.has(w)) { visit(w); low.set(v, Math.min(low.get(v)!, low.get(w)!)); }
        else if (on.has(w)) low.set(v, Math.min(low.get(v)!, idx.get(w)!));
      }
      if (low.get(v) === idx.get(v)) {
        const comp: NodeInfo[] = [];
        let w: NodeInfo;
        do { w = st.pop()!; on.delete(w); comp.push(w); } while (w !== v);
        if (comp.length > 1 || deps.get(v)!.includes(v)) {
          const ids = comp.reverse().map((c) => c.id);
          const audio = liveEdges.some((e) => comp.includes(e.src) && comp.includes(e.dst) && e.kind === 'audio');
          add('error', 'illegal_cycle', `Feedback loop without a delay: ${ids.join(' → ')} → ${ids[0]}`, { node: ids[0], hint: `Insert ${audio ? 'fb.delay' : 'fb.hold'} somewhere in the loop; feedback is only allowed through an explicit delay node.` });
        }
      }
    };
    for (const n of live) if (!idx.has(n)) visit(n);
  }

  // ---- graph parameters --------------------------------------------------------------------------
  const gpIds = new Set<string>();
  for (const gp of graph.params ?? []) {
    if (gpIds.has(gp.id)) add('error', 'duplicate_graph_param', `Two graph parameters share the id "${gp.id}"`, { param: gp.id });
    gpIds.add(gp.id);
    if (!(gp.min <= gp.max) || gp.default < gp.min || gp.default > gp.max) add('error', 'graph_param_range', `Graph parameter "${gp.id}" has an invalid range or default`, { param: gp.id });
    if (!gp.targets.length) add('warning', 'graph_param_unused', `Graph parameter "${gp.id}" has no targets`, { param: gp.id, hint: 'Use dsp.exposeParam to point it at a node parameter.' });
    for (const t of gp.targets) {
      const n = byId.get(t.node);
      const p = n?.k.def.params.find((x) => x.id === t.param);
      if (!n || !p) add('error', 'graph_param_target', `Graph parameter "${gp.id}" targets missing ${t.node}.${t.param}`, { param: gp.id, node: t.node });
      else if (p.static) add('error', 'graph_param_target', `Graph parameter "${gp.id}" targets compile-time parameter ${t.node}.${t.param}`, { param: gp.id, node: t.node, hint: 'Static parameters cannot change while the graph runs.' });
    }
  }

  // ---- voices ----------------------------------------------------------------------------------
  const noteNodes = live.filter((n) => n.k.def.id === 'midi.note');
  let mode: Plan['mode'] = 'poly', steal: Plan['steal'] = 'oldest';
  if (noteNodes.length) {
    const first = noteNodes[0]!;
    const pv = (id: string) => first.params[first.k.def.params.findIndex((p) => p.id === id)]!;
    mode = (['poly', 'mono', 'legato'] as const)[pv('mode')] ?? 'poly';
    steal = (['oldest', 'quietest', 'none'] as const)[pv('steal')] ?? 'oldest';
    for (const other of noteNodes.slice(1)) {
      const mi = other.k.def.params.findIndex((p) => p.id === 'mode'), si = other.k.def.params.findIndex((p) => p.id === 'steal');
      if (other.params[mi] !== pv('mode') || other.params[si] !== pv('steal')) {
        add('warning', 'voice_mode_conflict', `midi.note nodes disagree on voice mode/stealing; "${first.id}" decides`, { node: other.id, hint: 'Give all midi.note nodes the same mode and steal settings.' });
      }
    }
  }
  const maxVoices = opts.maxVoices ?? 32;
  let voices = noteNodes.length ? (mode === 'poly' ? graph.polyphony : 1) : 0;
  if (voices > maxVoices) {
    add('error', 'polyphony_limit', `Polyphony ${voices} exceeds the limit of ${maxVoices} voices`, { hint: `Set polyphony to ${maxVoices} or less.` });
    voices = maxVoices;
  }
  if (!noteNodes.length && graph.polyphony > 1) add('info', 'polyphony_unused', `Polyphony is ${graph.polyphony} but the graph has no midi.note node, so nothing runs per voice`, { hint: 'Add a midi.note node to play notes polyphonically.' });
  if (noteNodes.length && mode !== 'poly' && graph.polyphony > 1) add('info', 'polyphony_ignored', `Voice mode is ${mode}: one voice is used and polyphony ${graph.polyphony} is ignored`);

  // scope: forced by the kernel, otherwise "voice" as soon as any source is per-voice (fixpoint)
  for (const n of live) n.scope = n.k.def.scope === 'voice' && voices > 0 ? 'voice' : 'global';
  for (let changed = true; changed && voices > 0;) {
    changed = false;
    for (const e of liveEdges) {
      if (e.src.scope === 'voice' && e.dst.scope === 'global' && (e.dst.k.def.scope ?? 'auto') === 'auto') { e.dst.scope = 'voice'; changed = true; }
    }
  }

  if (findings.some((f) => f.severity === 'error')) return fail();

  // ---- schedule: topological order, grouping runs of equal scope into segments -------------------
  // A delay node's output is "what it received in the previous block". To make that hold for every
  // consumer regardless of node order, consumers are scheduled BEFORE the delay node (they read its
  // buffer while it still holds the previous block). A delay node has no forward successors, so these
  // reversed dependencies can never create a cycle.
  for (const e of liveEdges) if (e.src.k.def.breaksCycle && e.src !== e.dst) deps.get(e.dst)!.push(e.src);
  const indeg = new Map<NodeInfo, number>();
  for (const n of live) indeg.set(n, 0);
  for (const [, targets] of deps) for (const t of targets) indeg.set(t, indeg.get(t)! + 1);
  const pending = new Set(live);
  const segNodes: { scope: 'voice' | 'global'; nodes: NodeInfo[] }[] = [];
  let scope: 'voice' | 'global' = 'global';
  let stalled = 0;
  while (pending.size) {
    const seg: NodeInfo[] = [];
    for (let progress = true; progress;) {
      progress = false;
      for (const n of live) {
        if (!pending.has(n) || n.scope !== scope || indeg.get(n) !== 0) continue;
        pending.delete(n);
        seg.push(n);
        for (const t of deps.get(n)!) indeg.set(t, indeg.get(t)! - 1);
        progress = true;
      }
    }
    if (seg.length) {
      for (const n of seg) n.seg = segNodes.length;
      segNodes.push({ scope, nodes: seg });
      stalled = 0;
    } else if (++stalled > 2) {
      throw new Error(`graph scheduler made no progress (${[...pending].map((n) => n.id).join(', ')}); this is a compiler bug`);
    }
    scope = scope === 'global' ? 'voice' : 'global';
  }
  const ordered = segNodes.flatMap((s) => s.nodes);

  // ---- memory layout -----------------------------------------------------------------------------
  const g = { f: 0, i: 0, c: 0, a: 1, p: 0 }; // global audio buffer 0 is the shared zero buffer
  const v = { f: 0, i: 0, c: 0, a: 0, p: 0 };
  let paramCount = 0;
  const planIndex = new Map<NodeInfo, number>();
  const nodes: PlanNode[] = ordered.map((n, i) => {
    planIndex.set(n, i);
    const R = n.scope === 'voice' ? v : g;
    const sizes = instanceSizes(n.k);
    const paramMap: Record<string, number> = {};
    n.k.def.params.forEach((p, pi) => { paramMap[p.id] = n.params[pi]!; });
    const fOff = R.f;
    R.f += sizes.floats;
    const bufs = bufferFrames(n.k, paramMap, sampleRate).map((frames) => { const off = R.f; R.f += frames; return { off, frames }; });
    const state = n.k.def.state ?? [];
    const node: PlanNode = {
      id: n.id, type: n.k.def.id, name: graph.nodes[n.index]!.name, scope: n.scope, custom: kset.isCustom(n.k.def.id),
      fOff, iOff: R.i, cOff: R.c, pOff: R.p, bufs,
      ports: n.k.layout.audio.map((a) => (a.role === 'out' ? { off: R.a++, voice: n.scope === 'voice' } : { off: 0, voice: false })),
      paramBase: paramCount, params: n.params.slice(), modulated: n.k.def.params.map(() => false), constants: [],
      init: {
        f: state.filter((s) => s.type === 'f32').map((s) => (typeof s.init === 'number' ? s.init : 0)),
        i: state.filter((s) => s.type === 'i32').map((s) => (typeof s.init === 'number' ? s.init : 0)),
        seed: state.filter((s) => s.type === 'i32').map((s) => (s.init === 'seed' ? 1 : 0)),
      },
      paramMeta: n.k.def.params.map((p) => ({ id: p.id, min: p.min, max: p.max, integer: p.type === 'int' || p.type === 'enum' || p.type === 'bool', fixed: !!p.static })),
      host: Object.fromEntries(state.filter((s) => s.host && s.type === 'f32').map((s) => [s.id, n.k.layout.floats.indexOf(s.id)])),
    };
    R.i += sizes.ints; R.c += sizes.control; R.p += sizes.audio;
    paramCount += n.params.length;
    n.plan = node;
    return node;
  });

  // ---- routing ops -------------------------------------------------------------------------------
  const segments: PlanSegment[] = segNodes.map((s) => ({ scope: s.scope, nodes: s.nodes.map((n) => planIndex.get(n)!), ops: [], clearBufs: [], clearSlots: [], sumAudio: [], sumCtl: [] }));
  const firstSum = { buf: new Map<number, number>(), slot: new Map<number, number>() };
  const noteFirst = (map: Map<number, number>, key: number, seg: number) => map.set(key, Math.min(map.get(key) ?? seg, seg));

  for (const n of ordered) {
    const node = n.plan!, seg = segments[n.seg]!, ins = (incoming.get(n) ?? []).filter((e) => e.src.live);
    const isVoice = n.scope === 'voice';
    // control: parameters and control/event inputs
    n.k.layout.control.forEach((c, slot) => {
      if (c.role === 'out') return;
      const feeding = ins.filter((e) => e.kind !== 'audio' && e.dstIndex === slot);
      if (!feeding.length) {
        if (c.role === 'in') node.constants.push({ slot, value: n.k.def.inputs.find((p) => p.id === c.id)!.default ?? 0 });
        return;
      }
      const terms = feeding.map((e) => {
        const srcSlot = e.src.plan!.cOff + e.srcIndex;
        if (e.src.scope === 'voice' && !isVoice) {
          const acc = g.c++;
          segments[e.src.seg]!.sumCtl.push({ dst: acc, src: srcSlot, amount: e.edge.amount });
          noteFirst(firstSum.slot, acc, e.src.seg);
          return { src: { off: acc, voice: false }, amount: 1 };
        }
        return { src: { off: srcSlot, voice: e.src.scope === 'voice' }, amount: e.edge.amount };
      });
      if (c.role === 'param') {
        const p = n.k.def.params[slot]!;
        node.modulated[slot] = true;
        seg.ops.push({ op: 'ctl', dst: { off: node.cOff + slot, voice: isVoice }, base: node.paramBase + slot, min: p.min, max: p.max, clamp: true, terms });
      } else {
        seg.ops.push({ op: 'ctl', dst: { off: node.cOff + slot, voice: isVoice }, base: -1, min: 0, max: 0, clamp: false, terms });
      }
    });
    // audio inputs
    n.k.layout.audio.forEach((a, port) => {
      if (a.role !== 'in') return;
      const feeding = ins.filter((e) => e.kind === 'audio' && e.dstIndex === port);
      if (!feeding.length) return; // stays on the zero buffer
      const direct = feeding.length === 1 && feeding[0]!.edge.amount === 1 && !(feeding[0]!.src.scope === 'voice' && !isVoice);
      if (direct) { node.ports[port] = e2ref(feeding[0]!); return; }
      const R = isVoice ? v : g;
      const dst: PlanRef = { off: R.a++, voice: isVoice };
      node.ports[port] = dst;
      const terms: { src: PlanRef; gain: number }[] = [];
      let summed = false;
      for (const e of feeding) {
        if (e.src.scope === 'voice' && !isVoice) {
          segments[e.src.seg]!.sumAudio.push({ dst: dst.off, src: e2ref(e).off, gain: e.edge.amount });
          noteFirst(firstSum.buf, dst.off, e.src.seg);
          summed = true;
        } else terms.push({ src: e2ref(e), gain: e.edge.amount });
      }
      if (terms.length) seg.ops.push({ op: 'mix', dst, accumulate: summed, terms });
    });
    seg.ops.push({ op: 'run', node: planIndex.get(n)! });
  }
  function e2ref(e: ResolvedEdge): PlanRef {
    return e.src.plan!.ports[e.srcIndex]!;
  }
  for (const [buf, seg] of firstSum.buf) segments[seg]!.clearBufs.push(buf);
  for (const [slot, seg] of firstSum.slot) segments[seg]!.clearSlots.push(slot);

  // ---- output, taps, graph params ----------------------------------------------------------------
  const outNode = outs[0]!.plan!;
  const outK = outs[0]!.k;
  const out = {
    l: outNode.ports[outK.layout.audio.findIndex((a) => a.id === 'outL')]!.off,
    r: outNode.ports[outK.layout.audio.findIndex((a) => a.id === 'outR')]!.off,
  };
  const taps: Plan['taps'] = [];
  for (const n of ordered) {
    if (n.k.def.id !== 'util.tap') continue;
    taps.push({ id: graph.nodes[n.index]!.name || n.id, buf: n.plan!.ports[n.k.layout.audio.findIndex((a) => a.role === 'out')]! });
  }
  for (const t of opts.taps ?? []) {
    const n = byId.get(t.node);
    const pi = n?.live ? n.k.layout.audio.findIndex((a) => a.id === t.port && a.role === 'out') : -1;
    if (!n || pi < 0) add('warning', 'tap_unresolved', `Tap "${t.id}" points at ${t.node}.${t.port}, which is not a compiled audio output`, { node: t.node, port: t.port });
    else taps.push({ id: t.id, buf: n.plan!.ports[pi]! });
  }
  const graphParams: PlanGraphParam[] = (graph.params ?? []).map((gp) => ({
    id: gp.id, name: gp.name, min: gp.min, max: gp.max, default: gp.default, curve: gp.curve, cc: gp.cc,
    ...(gp.cc !== undefined ? { ccTable: Array.from({ length: 128 }, (_, v) => ccToValue(gp, v)) } : {}),
    targets: gp.targets.filter((t) => byId.get(t.node)?.live).map((t) => {
      const n = byId.get(t.node)!;
      return { node: planIndex.get(n)!, param: n.k.def.params.findIndex((p) => p.id === t.param) };
    }),
  }));
  const customKernels: Record<string, KernelSource> = {};
  for (const n of ordered) if (kset.isCustom(n.k.def.id)) customKernels[n.k.def.id] = n.k.def;

  for (const n of ordered) {
    if (n.k.def.id !== 'sample.player' || !opts.samples) continue;
    const slot = n.params[n.k.def.params.findIndex((p) => p.id === 'slot')]!;
    if (!opts.samples[slot]) add('warning', 'sample_missing', `${n.id} plays sample slot ${slot}, which has no sample assigned`, { node: n.id, hint: 'Assign a sample asset to that slot (project setting "instruments.sampleSlots").' });
  }

  const plan: Plan = {
    version: 1, graphId: graph.id, name: graph.name, sampleRate, quantum, voices, mode, steal, nodes, segments,
    global: g, voice: v, paramCount, out, graphParams, taps, customKernels,
  };
  const resources = estimateResources(plan, kset, opts);
  checkLimits(resources, add);
  return {
    ok: !findings.some((f) => f.severity === 'error'),
    findings, plan, resources,
    order: ordered.map((n) => n.id),
    voicePlan: { voices, mode, steal, voiceNodes: ordered.filter((n) => n.scope === 'voice').map((n) => n.id), globalNodes: ordered.filter((n) => n.scope === 'global').map((n) => n.id) },
  };
}

/** Per-kernel static cost (one instance, default buffer sizes). All inferred from the IR. */
export function kernelCost(k: CheckedKernel, quantum = 32, sampleRate = 44100): { stateBytes: number; bufferBytes: number; codeBytes: number; opsPerSample: number } {
  const lib = getLibrary();
  const defaults: Record<string, number> = {};
  for (const p of k.def.params) defaults[p.id] = p.default;
  let libNodes = 0;
  for (const f of k.uses.fns) libNodes += Math.max(4, lib.fns.get(f)?.cost ?? 0);
  return {
    stateBytes: stateBytes(k.layout),
    bufferBytes: bufferFrames(k, defaults, sampleRate).reduce((s, f) => s + f * 4, 0),
    codeBytes: (k.cost.nodes + libNodes) * CODE_BYTES_PER_IR_NODE,
    opsPerSample: Math.round((k.cost.perSample + k.cost.perBlock / quantum) * 10) / 10,
  };
}

function estimateResources(plan: Plan, kset: KernelSet, opts: CompileOptions): ResourceReport {
  const lib = getLibrary();
  const Q = plan.quantum;
  const seenTypes = new Set<string>(), fns = new Set<string>(), tables = new Set<string>();
  const nodes: NodeCost[] = plan.nodes.map((n) => {
    const k = kset.get(n.type)!;
    const instances = n.scope === 'voice' ? plan.voices : 1;
    const sb = stateBytes(k.layout), bb = n.bufs.reduce((s, b) => s + b.frames * 4, 0);
    const outBufs = k.layout.audio.filter((a) => a.role === 'out').length;
    const per = sb + bb + 4 * k.layout.control.length + outBufs * Q * 4 + 4 * k.layout.audio.length;
    let codeBytes = 0;
    if (!seenTypes.has(n.type)) {
      seenTypes.add(n.type);
      codeBytes = k.cost.nodes * CODE_BYTES_PER_IR_NODE;
      k.uses.fns.forEach((f) => fns.add(f));
      k.uses.tables.forEach((t) => tables.add(t));
    }
    return {
      node: n.id, type: n.type, scope: n.scope, instances, ramBytes: per * instances + 4 * n.params.length,
      stateBytes: sb * instances, bufferBytes: bb * instances,
      opsPerSample: Math.round((k.cost.perSample + k.cost.perBlock / Q) * instances * 10) / 10, codeBytes,
    };
  });
  // routing: mixes cost 2 ops per frame and term, control ops ~3 per term per quantum
  let routing = 0, mixBufs = 0, glueOps = 0;
  for (const seg of plan.segments) {
    const inst = seg.scope === 'voice' ? plan.voices : 1;
    for (const op of seg.ops) {
      glueOps++;
      if (op.op === 'mix') { routing += 2 * op.terms.length * inst; mixBufs += inst; glueOps += op.terms.length; }
      else if (op.op === 'ctl') { routing += ((3 * op.terms.length + 3) / Q) * inst; glueOps += op.terms.length; }
    }
    routing += 3 * seg.sumAudio.length * inst + (2 * seg.sumCtl.length / Q) * inst;
    glueOps += seg.sumAudio.length + seg.sumCtl.length;
  }
  const accumulators = plan.segments.reduce((s, seg) => s + seg.clearBufs.length, 0);
  const tableBytes = [...tables].reduce((s, t) => s + lib.tables.get(t)!.data.length * 4, 0);
  const libBytes = [...fns].reduce((s, f) => s + Math.max(4, lib.fns.get(f)!.cost) * CODE_BYTES_PER_IR_NODE, 0);
  const glueCodeBytes = glueOps * 24 + 1200;
  const voiceBookkeepingBytes = plan.voices * 24 + 64;
  let sampleBytes = 0;
  for (const s of Object.values(opts.samples ?? {})) sampleBytes += s.frames * 2;
  const ramBytes = nodes.reduce((s, n) => s + n.ramBytes, 0) + (mixBufs + accumulators + 1) * Q * 4 + voiceBookkeepingBytes + 2 * 128 * 4;
  const flashBytes = nodes.reduce((s, n) => s + n.codeBytes, 0) + libBytes + tableBytes + glueCodeBytes + sampleBytes;
  const opsPerSample = Math.round((nodes.reduce((s, n) => s + n.opsPerSample, 0) + routing) * 10) / 10;
  const mem = opts.profile?.memory, cpu = opts.profile?.cpu.mhz;
  const ramLimit = mem?.ramBytes.value ?? null, flashLimit = mem?.flashAppBytes.value ?? null, mhz = cpu?.value ?? null;
  return {
    confidence: 'inferred',
    basis: `Counted from the kernel IR: RAM = state structs (4-byte float/int/pointer) + delay lines + control slots + ${Q}-frame audio buffers; ` +
      `code = ${CODE_BYTES_PER_IR_NODE} bytes per IR node (assumed); CPU = weighted operation count per frame (div = 4, sqrt = 6, memory read = 2), ` +
      `worst case with every voice active. Nothing here has been measured on an FM-1.`,
    ramBytes, flashBytes, opsPerSample, voices: plan.voices, nodes,
    overhead: { routingOpsPerSample: Math.round(routing * 10) / 10, voiceBookkeepingBytes, tableBytes, glueCodeBytes, sampleBytes },
    limits: {
      ramBytes: ramLimit, flashAppBytes: flashLimit, cpuMhz: mhz,
      ramConfidence: mem?.ramBytes.confidence ?? 'unknown', flashConfidence: mem?.flashAppBytes.confidence ?? 'unknown', cpuConfidence: cpu?.confidence ?? 'unknown',
    },
    usage: {
      ram: ramLimit ? ramBytes / ramLimit : null,
      flash: flashLimit ? flashBytes / flashLimit : null,
      cpu: mhz ? (opsPerSample * CYCLES_PER_OP_ASSUMED * plan.sampleRate) / (mhz * 1e6) : null,
    },
  };
}

function checkLimits(r: ResourceReport, add: (severity: Severity, code: string, message: string, extra?: Partial<Finding>) => void): void {
  const top = (key: 'ramBytes' | 'opsPerSample') => [...r.nodes].sort((a, b) => b[key] - a[key]).slice(0, 3).map((n) => `${n.node} (${n.type}): ${Math.round(n[key])}`).join('; ');
  const pct = (x: number) => `${Math.round(x * 100)} %`;
  if (r.usage.ram === null) add('info', 'ram_limit_unknown', `Estimated RAM ${r.ramBytes} bytes; the hardware profile does not give a RAM size to check against`);
  else if (r.usage.ram > 1) add('error', 'ram_limit', `Estimated RAM ${r.ramBytes} bytes exceeds the device RAM of ${r.limits.ramBytes} bytes (${pct(r.usage.ram)})`, { hint: `Largest users — ${top('ramBytes')}. Reduce polyphony, delay/buffer lengths or node count.` });
  else if (r.usage.ram > 0.5) add('warning', 'ram_high', `Estimated RAM ${r.ramBytes} bytes is ${pct(r.usage.ram)} of the device RAM, which the rest of the firmware must share`, { hint: `Largest users — ${top('ramBytes')}.` });
  if (r.usage.flash !== null && r.usage.flash > 1) add('error', 'flash_limit', `Estimated code and data ${r.flashBytes} bytes exceed the application flash of ${r.limits.flashAppBytes} bytes`, { hint: 'Use fewer node types or smaller samples.' });
  else if (r.usage.flash !== null && r.usage.flash > 0.5) add('warning', 'flash_high', `Estimated code and data ${r.flashBytes} bytes are ${pct(r.usage.flash)} of the application flash`);
  if (r.usage.cpu === null) {
    add('info', 'cpu_limit_unknown', `Estimated ${r.opsPerSample} operations per frame; the CPU clock of the device is unknown, so the real-time budget cannot be checked`, { hint: `Largest users — ${top('opsPerSample')}.` });
  } else if (r.usage.cpu > 1) {
    add('error', 'cpu_limit', `Estimated CPU load ${pct(r.usage.cpu)} at ${r.limits.cpuMhz} MHz (assuming ${CYCLES_PER_OP_ASSUMED} cycles per operation) exceeds real time`, { hint: `Largest users — ${top('opsPerSample')}. Reduce polyphony or node count.` });
  } else if (r.usage.cpu > 0.6) {
    add('warning', 'cpu_high', `Estimated CPU load ${pct(r.usage.cpu)} at ${r.limits.cpuMhz} MHz (assuming ${CYCLES_PER_OP_ASSUMED} cycles per operation)`, { hint: `Largest users — ${top('opsPerSample')}.` });
  }
}

/** Validation only: findings plus the resource estimate when the graph compiles. */
export function validateGraph(graph: DspGraph, opts: CompileOptions = {}): { ok: boolean; findings: Finding[]; resources: ResourceReport | null } {
  const r = compileGraph(graph, opts);
  return { ok: r.ok, findings: r.findings, resources: r.resources };
}

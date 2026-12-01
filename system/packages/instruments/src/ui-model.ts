/**
 * View-model helpers for the instrument / DSP UI (pure: no React, no DOM). The panels in ui.tsx and the
 * tools in node.ts build the same commands from these, so manual edits and agent edits behave identically.
 */
import { cmd, getHardwareProfile, newId, type Command, type DspEdge, type DspGraph, type HardwareProfile, type Project } from '@fm1box/project-model';
import { instantiateInstrument } from './catalog';
import { customKernelsOf, dspCmd, nodeParamDef, type GraphParam } from './commands';
import { compileGraph, kernelCost, type CompileResult, type Finding, type NodeCost } from './compiler';
import type { CheckedKernel, KParam, PortKind } from './lang';
import { KernelSet } from './registry';

/** Drag-and-drop MIME type carrying a node type id from the palette onto the graph editor. */
export const DSP_NODE_MIME = 'application/x-fm1box-dsp-node';
/** Drag-and-drop MIME type carrying a catalogue instrument id. */
export const INSTRUMENT_MIME = 'application/x-fm1box-instrument';

/** Wire / handle colour per port kind in the graph editor. */
export const PORT_COLORS: Record<PortKind, string> = { audio: '#4c9bf5', control: '#e0a33a', event: '#c678dd' };

/** The project's hardware profile, or undefined when its id is unknown (limits are then not checked). */
export function profileOf(project: Project): HardwareProfile | undefined {
  try { return getHardwareProfile(project.hardwareProfileId); } catch { return undefined; }
}

/** Compile for live validation / cost display. Cheap enough to run on every edit (pure, no audio). */
export function analyzeGraph(project: Project, graph: DspGraph): CompileResult {
  return compileGraph(graph, { profile: profileOf(project), customKernels: customKernelsOf(project) });
}

type RangeLike = { min: number; max: number; curve?: 'linear' | 'log' | 'exp'; type?: string; step?: number; unit?: string; options?: string[] };

/** Slider position 0..1 for a parameter value (log curve for log parameters with a positive range). */
export function paramToNorm(p: RangeLike, value: number): number {
  const v = Math.min(p.max, Math.max(p.min, value));
  if (p.max === p.min) return 0;
  if (p.curve === 'log' && p.min > 0) return Math.log(v / p.min) / Math.log(p.max / p.min);
  if (p.curve === 'exp') return Math.sqrt((v - p.min) / (p.max - p.min));
  return (v - p.min) / (p.max - p.min);
}
/**
 * Inverse of `paramToNorm`: parameter value for slider position t (0..1, clamped), then rounded (whole
 * numbers for int / enum / bool, `step` multiples, else 4 significant digits) and clamped to min..max.
 */
export function normToParam(p: RangeLike, t: number): number {
  const x = Math.min(1, Math.max(0, t));
  let v = p.curve === 'log' && p.min > 0 ? p.min * Math.pow(p.max / p.min, x) : p.curve === 'exp' ? p.min + (p.max - p.min) * x * x : p.min + (p.max - p.min) * x;
  if (p.type === 'int' || p.type === 'enum' || p.type === 'bool') v = Math.round(v);
  else if (p.step) v = Math.round(v / p.step) * p.step;
  else v = Number(v.toPrecision(4));
  return Math.min(p.max, Math.max(p.min, v));
}
/** Display text of a parameter value: the option label for enums, on/off for bools, else a number with precision by magnitude plus the unit. */
export function formatParamValue(p: RangeLike, value: number): string {
  if (p.options) return p.options[Math.round(value)] ?? String(value);
  if (p.type === 'bool') return value >= 0.5 ? 'on' : 'off';
  const abs = Math.abs(value);
  const text = p.type === 'int' ? String(Math.round(value)) : abs >= 1000 ? value.toFixed(0) : abs >= 100 ? value.toFixed(1) : abs >= 1 ? value.toFixed(2) : value.toFixed(3);
  return p.unit ? `${text} ${p.unit}` : text;
}
/** A sensible step for a NumberInput editing this parameter. */
export function paramStep(p: RangeLike): number {
  if (p.type === 'int' || p.type === 'enum' || p.type === 'bool') return 1;
  if (p.step) return p.step;
  const span = p.max - p.min;
  return span > 2000 ? 1 : span > 100 ? 0.1 : span > 10 ? 0.01 : 0.001;
}
/** Byte count as text in B, KiB (1 decimal) or MiB (2 decimals), binary units. */
export const formatBytes = (n: number): string => (n >= 1024 * 1024 ? `${(n / 1048576).toFixed(2)} MiB` : n >= 1024 ? `${(n / 1024).toFixed(1)} KiB` : `${n} B`);

/** A visible port of a node in the graph editor (hidden kernel ports are omitted). */
export interface PortView { id: string; name: string; kind: PortKind; required: boolean; connected: boolean }
/** A node parameter in the editor: its definition, current value, whether an edge modulates it, and the graph parameter exposing it (if any). */
export interface ParamView { def: KParam; value: number; modulated: boolean; exposedAs: string | null }
/** Everything the graph editor shows for one node. */
export interface NodeView {
  id: string;
  /** Kernel id. */
  type: string;
  /** Node name, else its id. */
  title: string;
  /** Kernel category, or `unknown` for an unknown type. */
  category: string;
  /** False when the node type is neither built-in nor a valid custom kernel. */
  known: boolean;
  x: number;
  y: number;
  inputs: PortView[];
  outputs: PortView[];
  params: ParamView[];
  /** Compile findings about this node. */
  errors: Finding[];
  warnings: Finding[];
  /** Voice / global as compiled; null when not compiled (graph error or unreachable node). */
  scope: 'voice' | 'global' | null;
  /** Compiled cost (all instances), else the single-instance kernel estimate; null for unknown types. */
  cost: { opsPerSample: number; ramBytes: number; instances: number } | null;
  /** Rough height for layout and server rendering. */
  height: number;
}
/**
 * An edge in the editor. Handles are `out:<port>` / `in:<port>`; `label` shows the amount (×a) when it is
 * not 1 or the edge modulates a parameter; `broken` marks dangling edges and edges with a compile error.
 */
export interface EdgeView { id: string; source: string; target: string; sourceHandle: string; targetHandle: string; kind: PortKind; amount: number; label: string | null; broken: boolean }
/** The whole editor view of a graph, with the compile result and error / warning counts. */
export interface GraphView { nodes: NodeView[]; edges: EdgeView[]; compiled: CompileResult; errors: number; warnings: number }

/** Maximum number of (non-static) parameter rows drawn inside a node card. */
export const NODE_PARAM_ROWS = 6;

/** Everything the graph editor draws, derived from the project (pure). */
export function buildGraphView(project: Project, graph: DspGraph, compiled: CompileResult = analyzeGraph(project, graph)): GraphView {
  const set = new KernelSet(customKernelsOf(project));
  const costs = new Map<string, NodeCost>((compiled.resources?.nodes ?? []).map((n) => [n.node, n]));
  const nodes: NodeView[] = graph.nodes.map((n) => {
    const k: CheckedKernel | undefined = set.get(n.type);
    const mine = compiled.findings.filter((f) => f.node === n.id);
    const incoming = graph.edges.filter((e) => e.to.node === n.id), outgoing = graph.edges.filter((e) => e.from.node === n.id);
    const inputs: PortView[] = (k?.def.inputs ?? []).filter((p) => !p.hidden).map((p) => ({ id: p.id, name: p.name ?? p.id, kind: p.kind, required: !!p.required, connected: incoming.some((e) => e.to.port === p.id) }));
    const outputs: PortView[] = (k?.def.outputs ?? []).filter((p) => !p.hidden).map((p) => ({ id: p.id, name: p.name ?? p.id, kind: p.kind, required: false, connected: outgoing.some((e) => e.from.port === p.id) }));
    const params: ParamView[] = (k?.def.params ?? []).map((def) => ({
      def, value: n.params[def.id] ?? def.default, modulated: incoming.some((e) => e.to.port === def.id),
      exposedAs: graph.params.find((gp) => gp.targets.some((t) => t.node === n.id && t.param === def.id))?.id ?? null,
    }));
    const c = costs.get(n.id);
    const fallback = k ? kernelCost(k) : null;
    const rows = Math.max(inputs.length, outputs.length) + Math.min(NODE_PARAM_ROWS, params.filter((p) => !p.def.static).length);
    return {
      id: n.id, type: n.type, title: n.name || n.id, category: k?.def.category ?? 'unknown', known: !!k, x: n.pos.x, y: n.pos.y,
      inputs, outputs, params,
      errors: mine.filter((f) => f.severity === 'error'), warnings: mine.filter((f) => f.severity === 'warning'),
      scope: compiled.voicePlan ? (compiled.voicePlan.voiceNodes.includes(n.id) ? 'voice' : compiled.voicePlan.globalNodes.includes(n.id) ? 'global' : null) : null,
      cost: c ? { opsPerSample: c.opsPerSample, ramBytes: c.ramBytes, instances: c.instances } : fallback ? { opsPerSample: fallback.opsPerSample, ramBytes: fallback.stateBytes + fallback.bufferBytes, instances: 1 } : null,
      height: 58 + rows * 20,
    };
  });
  const ids = new Set(graph.nodes.map((n) => n.id));
  const edges: EdgeView[] = graph.edges.map((e) => {
    const isParam = !!nodeParamDef(project, graph, e.to.node, e.to.port);
    return {
      id: e.id, source: e.from.node, target: e.to.node, sourceHandle: `out:${e.from.port}`, targetHandle: `in:${e.to.port}`, kind: e.kind, amount: e.amount,
      label: e.amount !== 1 || isParam ? `×${Number(e.amount.toPrecision(3))}` : null,
      broken: !ids.has(e.from.node) || !ids.has(e.to.node) || compiled.findings.some((f) => f.edge === e.id && f.severity === 'error'),
    };
  });
  return {
    nodes, edges, compiled,
    errors: compiled.findings.filter((f) => f.severity === 'error').length,
    warnings: compiled.findings.filter((f) => f.severity === 'warning').length,
  };
}

/** Kind of a handle ("in:port" / "out:port") on a node, or null when it does not exist. */
export function handleKind(project: Project, graph: DspGraph, nodeId: string, handle: string | null | undefined): PortKind | null {
  const node = graph.nodes.find((n) => n.id === nodeId);
  const k = node ? new KernelSet(customKernelsOf(project)).get(node.type) : undefined;
  if (!k || !handle) return null;
  const [side, port] = [handle.slice(0, handle.indexOf(':')), handle.slice(handle.indexOf(':') + 1)];
  if (side === 'out') return k.def.outputs.find((p) => p.id === port && !p.hidden)?.kind ?? null;
  const input = k.def.inputs.find((p) => p.id === port && !p.hidden);
  if (input) return input.kind;
  const param = k.def.params.find((p) => p.id === port);
  return param && !param.static ? 'control' : null;
}

/** A connection attempt from the editor: node ids and `out:<port>` / `in:<port>` handles, optional amount (default 1). */
export interface ConnectionRequest { source: string; sourceHandle: string | null | undefined; target: string; targetHandle: string | null | undefined; amount?: number }

/**
 * Try a connection. Returns the command, or the reason it is not allowed (the same finding the compiler
 * would report: type mismatch, unknown port, compile-time parameter, feedback loop without a delay).
 */
export function connectCommand(project: Project, graph: DspGraph, c: ConnectionRequest): { command: Command; edge: DspEdge } | { problem: Finding } {
  const fromPort = (c.sourceHandle ?? '').replace(/^out:/, ''), toPort = (c.targetHandle ?? '').replace(/^in:/, '');
  const kind = handleKind(project, graph, c.source, `out:${fromPort}`);
  if (graph.edges.some((e) => e.from.node === c.source && e.from.port === fromPort && e.to.node === c.target && e.to.port === toPort)) {
    return { problem: { severity: 'error', code: 'conflict', message: `${c.source}.${fromPort} is already connected to ${c.target}.${toPort}` } };
  }
  const edge: DspEdge = { id: newId('e'), from: { node: c.source, port: fromPort }, to: { node: c.target, port: toPort }, kind: kind ?? 'audio', amount: c.amount ?? 1 };
  const before = new Set(analyzeGraph(project, graph).findings.filter((f) => f.code === 'illegal_cycle').map((f) => f.message));
  const after = analyzeGraph(project, { ...graph, edges: [...graph.edges, edge] });
  const problem = after.findings.find((f) => f.severity === 'error' && (f.edge === edge.id || (f.code === 'illegal_cycle' && !before.has(f.message))));
  if (problem) return { problem };
  return { command: cmd.connect(project, graph.id, edge), edge };
}

/** Add a node of `type` at a position, with a readable unique id. */
export function addNodeCommand(project: Project, graph: DspGraph, type: string, pos: { x: number; y: number }): { command: Command; nodeId: string } | { problem: string } {
  const k = new KernelSet(customKernelsOf(project)).get(type);
  if (!k) return { problem: `Unknown node type "${type}"` };
  if (type === 'out.stereo' && graph.nodes.some((n) => n.type === 'out.stereo')) return { problem: 'The graph already has an output node; exactly one is allowed.' };
  const base = type.split('.')[1]!.replace(/[^A-Za-z0-9]/g, '');
  let nodeId = base;
  for (let n = 2; graph.nodes.some((x) => x.id === nodeId); n++) nodeId = `${base}${n}`;
  return { command: cmd.addNode(project, graph.id, { id: nodeId, type, params: {}, pos: { x: Math.round(pos.x), y: Math.round(pos.y) } }), nodeId };
}

/** Remove nodes and/or edges in one undo step (graph parameters lose the targets that pointed at removed nodes). */
export function deleteSelectionCommand(project: Project, graph: DspGraph, nodeIds: string[], edgeIds: string[]): Command | null {
  const nodes = new Set(nodeIds.filter((id) => graph.nodes.some((n) => n.id === id)));
  const edgeIdx = graph.edges.map((e, i) => ({ e, i })).filter(({ e }) => edgeIds.includes(e.id) || nodes.has(e.from.node) || nodes.has(e.to.node)).map(({ i }) => i);
  const nodeIdx = graph.nodes.map((n, i) => ({ n, i })).filter(({ n }) => nodes.has(n.id)).map(({ i }) => i);
  if (!edgeIdx.length && !nodeIdx.length) return null;
  const ops: Command['ops'] = [];
  for (const i of edgeIdx.sort((a, b) => b - a)) ops.push({ op: 'remove', path: ['graphs', graph.id, 'edges'], index: i });
  for (const i of nodeIdx.sort((a, b) => b - a)) ops.push({ op: 'remove', path: ['graphs', graph.id, 'nodes'], index: i });
  graph.params.forEach((gp, index) => {
    if (gp.targets.some((t) => nodes.has(t.node))) ops.push({ op: 'set', path: ['graphs', graph.id, 'params', index, 'targets'], value: gp.targets.filter((t) => !nodes.has(t.node)) });
  });
  const what = [nodeIdx.length ? `${nodeIdx.length} node${nodeIdx.length === 1 ? '' : 's'}` : '', !nodeIdx.length && edgeIdx.length ? `${edgeIdx.length} connection${edgeIdx.length === 1 ? '' : 's'}` : ''].filter(Boolean).join(', ');
  return { label: `Delete ${what}`, ops };
}

/** Expose a node parameter as a graph parameter (id derived from the node and parameter). */
export function exposeNodeParamCommand(project: Project, graph: DspGraph, nodeId: string, paramId: string): { command: Command; id: string } | { problem: string } {
  const def = nodeParamDef(project, graph, nodeId, paramId) as (KParam & { name?: string }) | undefined;
  const node = graph.nodes.find((n) => n.id === nodeId);
  if (!def || !node) return { problem: `No parameter ${nodeId}.${paramId}` };
  if (def.static) return { problem: `${nodeId}.${paramId} is a compile-time parameter and cannot be exposed.` };
  let id = paramId;
  for (let n = 2; graph.params.some((p) => p.id === id) || graph.nodes.some((x) => x.id === id); n++) id = n === 2 ? `${nodeId}_${paramId}` : `${nodeId}_${paramId}${n}`;
  const param: GraphParam = {
    id, name: def.name ?? paramId, type: def.type ?? 'float', min: def.min, max: def.max, default: node.params[paramId] ?? def.default, curve: def.curve ?? 'linear',
    ...(def.unit ? { unit: def.unit } : {}), ...(def.step !== undefined ? { step: def.step } : {}), ...(def.options ? { options: def.options } : {}),
    targets: [{ node: nodeId, param: paramId }],
  };
  return { command: dspCmd.exposeParam(project, graph.id, param), id };
}

/** Add a catalogue instrument or engine to the project (Instrument + DspGraph for FM1box instruments). */
export function addCatalogEntryCommand(project: Project, catalogId: string, name?: string): { command: Command; instrumentId: string; graphId: string | null } {
  const made = instantiateInstrument(catalogId, project, { name });
  const ops = [...(made.firmware ? cmd.addFirmwareRef(project, made.firmware).ops : []), ...cmd.addInstrument(made.instrument, made.graph).ops];
  return { command: { label: `Add instrument "${made.instrument.name}"`, ops }, instrumentId: made.instrument.id, graphId: made.graph?.id ?? null };
}

/** A new empty graph instrument (just an output node) to build from scratch. */
export function newInstrumentCommand(project: Project, name = 'New instrument'): { command: Command; instrumentId: string; graphId: string } {
  const instrumentId = newId('ins'), graphId = newId('gr');
  const taken = new Set(Object.values(project.instruments).map((i) => i.name));
  let unique = name;
  for (let n = 2; taken.has(unique); n++) unique = `${name} ${n}`;
  const graph: DspGraph = { id: graphId, name: unique, polyphony: 4, params: [], edges: [], nodes: [{ id: 'out', type: 'out.stereo', params: {}, pos: { x: 520, y: 120 } }] };
  return {
    instrumentId, graphId,
    command: cmd.addInstrument({ id: instrumentId, name: unique, category: 'custom', kind: 'graph', graphId, presets: [], screenIds: [], provenance: { origin: 'user', confidence: 'verified-source' } }, graph),
  };
}

/**
 * Command builders for DSP graphs and instruments that @fm1box/project-model does not provide yet
 * (polyphony, edge amount, exposed graph parameters, presets, custom kernels). They compose plain ops so
 * the renderer and the tools build identical edits. Candidates to move into project-model/commands.ts.
 */
import { cmd, type Command, type DspGraph, type Op, type ParamDef, type Preset, type Project } from '@fm1box/project-model';
import { getBuiltinKernel } from './library';

/** An exposed graph parameter (a ParamDef plus the node parameters it drives). */
export type GraphParam = DspGraph['params'][number];
/** Project settings key holding the custom kernels: `{ [kernelId]: CustomKernelInput }`. */
export const CUSTOM_KERNELS_KEY = 'instruments.customKernels';
/** Project settings key holding the explicit sample-slot order: asset ids, index = slot number. */
export const SAMPLE_SLOTS_KEY = 'instruments.sampleSlots';

function graphOf(project: Project, graphId: string): DspGraph {
  const g = project.graphs[graphId];
  if (!g) throw new Error(`Graph "${graphId}" not found`);
  return g;
}

/** Custom kernels stored in the project (id -> definition). */
export function customKernelsOf(project: Project): Record<string, unknown> {
  const v = project.settings[CUSTOM_KERNELS_KEY];
  return v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
}

/** Parameter definition of a node parameter (built-in or custom kernel), or undefined. */
export function nodeParamDef(project: Project, graph: DspGraph, nodeId: string, paramId: string) {
  const node = graph.nodes.find((n) => n.id === nodeId);
  if (!node) return undefined;
  const builtin = getBuiltinKernel(node.type);
  if (builtin) return builtin.def.params.find((p) => p.id === paramId);
  const custom = customKernelsOf(project)[node.type] as { params?: { id: string; min: number; max: number; default: number; type?: string; static?: boolean }[] } | undefined;
  return custom?.params?.find((p) => p.id === paramId);
}

function clampTo(def: { min: number; max: number; type?: string } | undefined, value: number): number {
  if (!def) return value;
  let x = Math.min(def.max, Math.max(def.min, value));
  if (def.type === 'int' || def.type === 'enum' || def.type === 'bool') x = Math.round(x);
  return x;
}

/**
 * Undoable command builders for DSP graphs, presets, instruments and custom kernels. Each returns a
 * `Command` (label + ops) for `ProjectStore.apply`; nothing is applied here. Builders that look up a node,
 * edge, parameter, preset or instrument throw an Error naming it when it does not exist. Values written to
 * node parameters are clamped to the parameter's range (and rounded for int / enum / bool parameters).
 * Pass a `coalesceKey` for continuous drags so they collapse into one undo step.
 */
export const dspCmd = {
  setPolyphony: (graphId: string, polyphony: number): Command => ({
    label: `Set polyphony to ${polyphony}`, coalesceKey: `polyphony:${graphId}`, ops: [{ op: 'set', path: ['graphs', graphId, 'polyphony'], value: polyphony }],
  }),
  renameGraph: (graphId: string, name: string): Command => ({ label: 'Rename graph', ops: [{ op: 'set', path: ['graphs', graphId, 'name'], value: name }] }),
  renameNode: (project: Project, graphId: string, nodeId: string, name: string): Command => {
    const idx = graphOf(project, graphId).nodes.findIndex((n) => n.id === nodeId);
    if (idx < 0) throw new Error(`Node "${nodeId}" not found`);
    return { label: 'Rename node', ops: [{ op: 'set', path: ['graphs', graphId, 'nodes', idx, 'name'], value: name || undefined }] };
  },
  setEdgeAmount: (project: Project, graphId: string, edgeId: string, amount: number, coalesceKey?: string): Command => {
    const idx = graphOf(project, graphId).edges.findIndex((e) => e.id === edgeId);
    if (idx < 0) throw new Error(`Edge "${edgeId}" not found`);
    return { label: 'Set modulation amount', coalesceKey, ops: [{ op: 'set', path: ['graphs', graphId, 'edges', idx, 'amount'], value: amount }] };
  },
  /** Add a graph parameter, or replace the one with the same id. */
  exposeParam: (project: Project, graphId: string, param: GraphParam): Command => {
    const g = graphOf(project, graphId);
    const idx = g.params.findIndex((p) => p.id === param.id);
    return {
      label: `Expose parameter "${param.name}"`,
      ops: [idx >= 0 ? { op: 'set', path: ['graphs', graphId, 'params', idx], value: param } : { op: 'insert', path: ['graphs', graphId, 'params'], index: g.params.length, value: param }],
    };
  },
  updateGraphParam: (project: Project, graphId: string, paramId: string, patch: Partial<Omit<ParamDef, 'id'>>): Command => {
    const idx = graphOf(project, graphId).params.findIndex((p) => p.id === paramId);
    if (idx < 0) throw new Error(`Graph parameter "${paramId}" not found`);
    return { label: 'Edit parameter', ops: Object.entries(patch).map(([k, v]) => ({ op: 'set', path: ['graphs', graphId, 'params', idx, k], value: v }) as Op) };
  },
  removeGraphParam: (project: Project, graphId: string, paramId: string): Command => {
    const idx = graphOf(project, graphId).params.findIndex((p) => p.id === paramId);
    if (idx < 0) throw new Error(`Graph parameter "${paramId}" not found`);
    return { label: 'Remove parameter', ops: [{ op: 'remove', path: ['graphs', graphId, 'params'], index: idx }] };
  },
  /** Set a graph parameter: stores it as the parameter's value and writes every target node parameter (clamped to that parameter's range). */
  setGraphParam: (project: Project, graphId: string, paramId: string, value: number, coalesceKey?: string): Command => {
    const g = graphOf(project, graphId);
    const idx = g.params.findIndex((p) => p.id === paramId);
    if (idx < 0) throw new Error(`Graph parameter "${paramId}" not found`);
    const gp = g.params[idx]!;
    const x = clampTo(gp, value);
    const ops: Op[] = [{ op: 'set', path: ['graphs', graphId, 'params', idx, 'default'], value: x }];
    for (const t of gp.targets) {
      const ni = g.nodes.findIndex((n) => n.id === t.node);
      if (ni < 0) continue;
      ops.push({ op: 'set', path: ['graphs', graphId, 'nodes', ni, 'params', t.param], value: clampTo(nodeParamDef(project, g, t.node, t.param), x) });
    }
    return { label: `Set ${gp.name}`, coalesceKey, ops };
  },
  /**
   * Apply a set of values (a preset): keys are graph parameter ids or "node.param". Unknown keys are
   * skipped and returned in `skipped` by `resolveValues`.
   */
  applyValues: (project: Project, graphId: string, values: Record<string, number>, label = 'Load preset'): Command => {
    const g = graphOf(project, graphId);
    const ops: Op[] = [];
    for (const [key, value] of Object.entries(values)) {
      if (!Number.isFinite(value)) continue;
      const gi = g.params.findIndex((p) => p.id === key);
      if (gi >= 0) { ops.push(...dspCmd.setGraphParam(project, graphId, key, value).ops); continue; }
      const dot = key.lastIndexOf('.');
      if (dot <= 0) continue;
      const nodeId = key.slice(0, dot), paramId = key.slice(dot + 1);
      const ni = g.nodes.findIndex((n) => n.id === nodeId);
      const def = nodeParamDef(project, g, nodeId, paramId);
      if (ni >= 0 && def) ops.push({ op: 'set', path: ['graphs', graphId, 'nodes', ni, 'params', paramId], value: clampTo(def, value) });
    }
    return { label, ops };
  },
  /** Add a preset, or replace the one with the same id. */
  savePreset: (project: Project, instrumentId: string, preset: Preset): Command => {
    const inst = project.instruments[instrumentId];
    if (!inst) throw new Error(`Instrument "${instrumentId}" not found`);
    const idx = inst.presets.findIndex((p) => p.id === preset.id);
    return {
      label: `Save preset "${preset.name}"`,
      ops: [idx >= 0 ? { op: 'set', path: ['instruments', instrumentId, 'presets', idx], value: preset } : { op: 'insert', path: ['instruments', instrumentId, 'presets'], index: inst.presets.length, value: preset }],
    };
  },
  renamePreset: (project: Project, instrumentId: string, presetId: string, name: string): Command => {
    const idx = project.instruments[instrumentId]?.presets.findIndex((p) => p.id === presetId) ?? -1;
    if (idx < 0) throw new Error(`Preset "${presetId}" not found`);
    return { label: 'Rename preset', ops: [{ op: 'set', path: ['instruments', instrumentId, 'presets', idx, 'name'], value: name }] };
  },
  removePreset: (project: Project, instrumentId: string, presetId: string): Command => {
    const idx = project.instruments[instrumentId]?.presets.findIndex((p) => p.id === presetId) ?? -1;
    if (idx < 0) throw new Error(`Preset "${presetId}" not found`);
    return { label: 'Delete preset', ops: [{ op: 'remove', path: ['instruments', instrumentId, 'presets'], index: idx }] };
  },
  renameInstrument: (instrumentId: string, name: string): Command => ({ label: 'Rename instrument', ops: [{ op: 'set', path: ['instruments', instrumentId, 'name'], value: name }] }),
  /** Remove an instrument and (when no other instrument uses it) its graph. */
  removeInstrument: (project: Project, instrumentId: string, removeGraph = true): Command => {
    const inst = project.instruments[instrumentId];
    if (!inst) throw new Error(`Instrument "${instrumentId}" not found`);
    const ops: Op[] = [...cmd.removeInstrument(instrumentId).ops];
    const shared = Object.values(project.instruments).some((i) => i.id !== instrumentId && i.graphId === inst.graphId);
    if (removeGraph && inst.graphId && project.graphs[inst.graphId] && !shared) ops.push(...cmd.removeGraph(inst.graphId).ops);
    return { label: `Delete instrument "${inst.name}"`, ops };
  },
  /** Store (or with `def: undefined`, delete) a custom kernel definition in the project settings. */
  setCustomKernel: (project: Project, id: string, def: unknown): Command => {
    const next = { ...customKernelsOf(project) };
    if (def === undefined) delete next[id]; else next[id] = def;
    return { ...cmd.setSetting(CUSTOM_KERNELS_KEY, next), label: def === undefined ? `Delete custom node ${id}` : `Define custom node ${id}` };
  },
};

/** Current values of a graph's exposed parameters (what a preset captures). */
export function currentValues(graph: DspGraph): Record<string, number> {
  const out: Record<string, number> = {};
  for (const gp of graph.params) out[gp.id] = gp.default;
  return out;
}

/** Split preset keys into those a graph understands and those it does not. */
export function resolveValues(project: Project, graph: DspGraph, values: Record<string, number>): { known: string[]; skipped: string[] } {
  const known: string[] = [], skipped: string[] = [];
  for (const key of Object.keys(values)) {
    const dot = key.lastIndexOf('.');
    const ok = graph.params.some((p) => p.id === key) || (dot > 0 && !!nodeParamDef(project, graph, key.slice(0, dot), key.slice(dot + 1)));
    (ok ? known : skipped).push(key);
  }
  return { known, skipped };
}

/** Asset ids bound to sample slots: the explicit list in project settings, else all sample assets in order. */
export function sampleSlots(project: Project): string[] {
  const explicit = project.settings[SAMPLE_SLOTS_KEY];
  if (Array.isArray(explicit)) return explicit.filter((x): x is string => typeof x === 'string');
  return Object.values(project.assets).filter((a) => a.kind === 'sample').map((a) => a.id);
}

/**
 * View model of the flow graph for the Flow Editor (pure: no React, no xyflow types).
 * Turns a project + validation findings into positioned nodes and labelled edges.
 */
import type { FlowEdge, HardwareProfile, Project, Screen, Trigger } from '@fm1box/project-model';
import { controlsForTrigger, formatEdgeLabel, parseTrigger, triggerKey, type FlowFinding } from './flow';

export const FLOW_NODE_WIDTH = 132;
export const FLOW_NODE_HEIGHT = 168;
export const FLOW_COLUMN_GAP = 250;
export const FLOW_ROW_GAP = 210;

export interface FlowNodeModel {
  id: string;
  name: string;
  kind: Screen['kind'];
  x: number;
  y: number;
  /** True when the position comes from auto layout (nothing stored in flow.layout yet). */
  autoPlaced: boolean;
  initial: boolean;
  errors: number;
  warnings: number;
  /** Finding messages for the node tooltip. */
  messages: string[];
}

export interface FlowEdgeModel {
  id: string;
  source: string;
  target: string;
  /** trigger [condition] ~ motion */
  label: string;
  severity: 'error' | 'warning' | null;
  messages: string[];
  /** Position among edges with the same source and target (labels are stacked by this). */
  parallelIndex: number;
  parallelCount: number;
  motionId: string | null;
}

export interface FlowGraphModel {
  nodes: FlowNodeModel[];
  edges: FlowEdgeModel[];
  /** Transitions that cannot be drawn because a screen is missing. */
  dangling: FlowEdge[];
}

/** Screens in display order (screenOrder first, then any others). */
export function orderedScreenIds(project: Project): string[] {
  return [...new Set([...project.screenOrder, ...Object.keys(project.screens)])].filter((id) => project.screens[id]);
}

/**
 * Deterministic layered layout: column = distance from the start screen, rows in screen order.
 * Screens that cannot be reached go into one extra column on the right.
 */
export function autoLayoutFlow(project: Project): Record<string, { x: number; y: number }> {
  const ids = orderedScreenIds(project);
  const depth = new Map<string, number>();
  const start = project.flow.initial && project.screens[project.flow.initial] ? project.flow.initial : ids[0];
  if (start !== undefined) {
    depth.set(start, 0);
    const queue = [start];
    while (queue.length) {
      const cur = queue.shift()!;
      for (const e of project.flow.edges) {
        if (e.from !== cur || !project.screens[e.to] || depth.has(e.to)) continue;
        depth.set(e.to, depth.get(cur)! + 1);
        queue.push(e.to);
      }
    }
  }
  const maxDepth = Math.max(-1, ...depth.values());
  const rows = new Map<number, number>();
  const out: Record<string, { x: number; y: number }> = {};
  for (const id of ids) {
    const d = depth.get(id) ?? maxDepth + 1;
    const row = rows.get(d) ?? 0;
    rows.set(d, row + 1);
    out[id] = { x: d * FLOW_COLUMN_GAP, y: row * FLOW_ROW_GAP };
  }
  return out;
}

export function buildFlowGraph(project: Project, findings: readonly FlowFinding[], profile?: HardwareProfile | null): FlowGraphModel {
  const auto = autoLayoutFlow(project);
  const nodes: FlowNodeModel[] = orderedScreenIds(project).map((id) => {
    const s = project.screens[id]!;
    const mine = findings.filter((f) => f.screenId === id && !f.edgeId);
    const stored = project.flow.layout[id];
    const pos = stored ?? auto[id]!;
    return {
      id, name: s.name, kind: s.kind, x: pos.x, y: pos.y, autoPlaced: !stored, initial: project.flow.initial === id,
      errors: mine.filter((f) => f.severity === 'error').length,
      warnings: mine.filter((f) => f.severity === 'warning').length,
      messages: mine.map((f) => f.message),
    };
  });
  const edges: FlowEdgeModel[] = [];
  const dangling: FlowEdge[] = [];
  const groups = new Map<string, FlowEdgeModel[]>();
  for (const e of project.flow.edges) {
    if (!project.screens[e.from] || !project.screens[e.to]) { dangling.push(e); continue; }
    const mine = findings.filter((f) => f.edgeId === e.id);
    const model: FlowEdgeModel = {
      id: e.id, source: e.from, target: e.to, label: formatEdgeLabel(project, e, profile),
      severity: mine.some((f) => f.severity === 'error') ? 'error' : mine.some((f) => f.severity === 'warning') ? 'warning' : null,
      messages: mine.map((f) => f.message), parallelIndex: 0, parallelCount: 1, motionId: e.motionId ?? null,
    };
    const key = `${e.from}\u0000${e.to}`;
    const group = groups.get(key) ?? [];
    model.parallelIndex = group.length;
    group.push(model);
    groups.set(key, group);
    edges.push(model);
  }
  for (const group of groups.values()) for (const m of group) m.parallelCount = group.length;
  return { nodes, edges, dangling };
}

/**
 * Path for edges that a plain left-to-right curve would hide behind the nodes: transitions that lead
 * back to an earlier column loop BELOW the nodes, a transition to the same screen loops ABOVE it.
 * Returns null for ordinary forward edges (the caller draws the default curve). Coordinates are the
 * source handle (right side of a node) and target handle (left side) in flow space.
 */
export function flowEdgeDetour(e: { sourceX: number; sourceY: number; targetX: number; targetY: number; selfLoop: boolean; parallelIndex: number }): { path: string; labelX: number; labelY: number } | null {
  const { sourceX: sx, sourceY: sy, targetX: tx, targetY: ty } = e;
  if (e.selfLoop) {
    const top = Math.min(sy, ty) - (FLOW_NODE_HEIGHT / 2 + 70 + e.parallelIndex * 24);
    return { path: `M ${sx} ${sy} C ${sx + 70} ${top}, ${tx - 70} ${top}, ${tx} ${ty}`, labelX: (sx + tx) / 2, labelY: (sy + ty) / 2 * 0.25 + top * 0.75 };
  }
  if (tx >= sx) return null;
  // cubic with both control points `drop` below: its midpoint sits at 3/4 of the drop
  const drop = FLOW_NODE_HEIGHT / 2 + 90 + e.parallelIndex * 26;
  const reach = Math.min(160, 60 + (sx - tx) / 6);
  const cy1 = sy + drop;
  const cy2 = ty + drop;
  return {
    path: `M ${sx} ${sy} C ${sx + reach} ${cy1}, ${tx - reach} ${cy2}, ${tx} ${ty}`,
    labelX: (sx + tx) / 2,
    labelY: (sy + ty) / 8 + (cy1 + cy2) * 3 / 8,
  };
}

/**
 * Trigger for a newly drawn transition: the first hardware button that does not already leave
 * `from` on a plain press (so a fresh edge is never ambiguous by construction).
 */
export function defaultTriggerFor(project: Project, profile: HardwareProfile | null, from: string): Trigger {
  const used = new Set<string>();
  for (const e of project.flow.edges) {
    if (e.from !== from) continue;
    const pt = parseTrigger(e.trigger);
    if (pt.ok) used.add(triggerKey(pt.trigger));
  }
  const buttons = profile ? controlsForTrigger(profile, 'button').filter((c) => c.type === 'button') : [];
  for (const c of buttons) {
    const trigger: Trigger = { type: 'button', ref: c.id, event: 'press' };
    const pt = parseTrigger(trigger);
    if (pt.ok && !used.has(triggerKey(pt.trigger))) return trigger;
  }
  // no free button (or no profile): a timer the author is expected to change
  for (let ms = 1000; ; ms += 1000) {
    const trigger: Trigger = { type: 'timer', ref: '', event: String(ms) };
    const pt = parseTrigger(trigger);
    if (pt.ok && !used.has(triggerKey(pt.trigger))) return trigger;
  }
}

/** Short problem summary for toolbars, e.g. "2 errors, 1 warning". Empty string when clean. */
export function summarizeFindings(findings: readonly FlowFinding[]): string {
  const e = findings.filter((f) => f.severity === 'error').length;
  const w = findings.filter((f) => f.severity === 'warning').length;
  const parts: string[] = [];
  if (e) parts.push(`${e} error${e === 1 ? '' : 's'}`);
  if (w) parts.push(`${w} warning${w === 1 ? '' : 's'}`);
  return parts.join(', ');
}

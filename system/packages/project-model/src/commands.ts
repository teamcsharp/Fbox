/**
 * Semantic command builders. Each returns a Command (label + invertible ops) for ProjectStore.apply().
 * The renderer, the agent tools and importers all build edits through these so behaviour is identical.
 */
import type { Op } from './ops';
import type { Command } from './store';
import type {
  Asset, Component, ControlMapping, DspEdge, DspGraph, DspNode, FirmwareRef, FlowEdge, Instrument, Motion,
  Project, Screen, Widget,
} from './schema';

/** Locate a widget (including nested group children) and return the op path to it. */
export function findWidgetPath(project: Project, screenId: string, widgetId: string): (string | number)[] | null {
  const screen = project.screens[screenId];
  if (!screen) return null;
  const walk = (widgets: Widget[], base: (string | number)[]): (string | number)[] | null => {
    for (let i = 0; i < widgets.length; i++) {
      const w = widgets[i]!;
      if (w.id === widgetId) return [...base, i];
      if (w.children) {
        const hit = walk(w.children, [...base, i, 'children']);
        if (hit) return hit;
      }
    }
    return null;
  };
  return walk(screen.widgets, ['screens', screenId, 'widgets']);
}

function requirePath(project: Project, screenId: string, widgetId: string): (string | number)[] {
  const p = findWidgetPath(project, screenId, widgetId);
  if (!p) throw new Error(`Widget "${widgetId}" not found on screen "${screenId}"`);
  return p;
}

/**
 * Command builders for every project edit (project, screens, widgets, components, DSP graphs and nodes,
 * instruments, flow, motions, assets, control mappings, firmware references). Builders are pure: they read
 * `project` only to compute indices / paths and throw `Error("… not found")` when a referenced screen, widget,
 * graph, node, edge, transition, mapping or firmware ref does not exist. Removal builders that take an id
 * only (e.g. `removeComponent`) delete the map key and are no-ops if it is absent. Builders taking a
 * `coalesceKey` merge a drag / scrub gesture into one undo step.
 */
export const cmd = {
  // -- project ---------------------------------------------------------------------------------
  renameProject: (name: string): Command => ({ label: 'Rename project', ops: [{ op: 'set', path: ['name'], value: name }] }),
  setSetting: (key: string, value: unknown): Command => ({ label: `Set ${key}`, ops: [{ op: 'set', path: ['settings', key], value }] }),

  setDescription: (description: string): Command => ({ label: 'Edit description', coalesceKey: 'project-description', ops: [{ op: 'set', path: ['description'], value: description }] }),

  // -- screens ---------------------------------------------------------------------------------
  moveScreen: (project: Project, screenId: string, toIndex: number): Command => {
    const from = project.screenOrder.indexOf(screenId);
    if (from < 0) throw new Error(`Screen "${screenId}" not found`);
    const to = Math.max(0, Math.min(project.screenOrder.length - 1, toIndex));
    return { label: 'Reorder screens', ops: from === to ? [] : [{ op: 'move', path: ['screenOrder'], from, to }] };
  },
  renameScreen: (screenId: string, name: string): Command => ({ label: 'Rename screen', ops: [{ op: 'set', path: ['screens', screenId, 'name'], value: name }] }),
  addScreen: (project: Project, screen: Screen): Command => ({
    label: `Add screen "${screen.name}"`,
    ops: [
      { op: 'set', path: ['screens', screen.id], value: screen },
      { op: 'insert', path: ['screenOrder'], index: project.screenOrder.length, value: screen.id },
      ...(project.flow.initial ? [] : [{ op: 'set', path: ['flow', 'initial'], value: screen.id } as Op]),
    ],
  }),
  removeScreen: (project: Project, screenId: string): Command => {
    const ops: Op[] = [];
    // remove flow edges touching the screen (highest index first so indices stay valid)
    for (let i = project.flow.edges.length - 1; i >= 0; i--) {
      const e = project.flow.edges[i]!;
      if (e.from === screenId || e.to === screenId) ops.push({ op: 'remove', path: ['flow', 'edges'], index: i });
    }
    const idx = project.screenOrder.indexOf(screenId);
    if (idx >= 0) ops.push({ op: 'remove', path: ['screenOrder'], index: idx });
    if (project.flow.initial === screenId) {
      ops.push({ op: 'set', path: ['flow', 'initial'], value: project.screenOrder.find((s) => s !== screenId) });
    }
    ops.push({ op: 'set', path: ['screens', screenId], value: undefined });
    return { label: 'Delete screen', ops };
  },
  updateScreen: (screenId: string, patch: Partial<Omit<Screen, 'id' | 'widgets'>>): Command => ({
    label: 'Edit screen',
    ops: Object.entries(patch).map(([k, v]) => ({ op: 'set', path: ['screens', screenId, k], value: v }) as Op),
  }),

  // -- widgets ---------------------------------------------------------------------------------
  addWidget: (project: Project, screenId: string, widget: Widget, index?: number): Command => {
    const screen = project.screens[screenId];
    if (!screen) throw new Error(`Screen "${screenId}" not found`);
    return {
      label: `Add ${widget.type} "${widget.name}"`,
      ops: [{ op: 'insert', path: ['screens', screenId, 'widgets'], index: index ?? screen.widgets.length, value: widget }],
    };
  },
  removeWidgets: (project: Project, screenId: string, widgetIds: string[]): Command => {
    const paths = widgetIds.map((id) => requirePath(project, screenId, id));
    // delete deepest/highest index first so earlier removals do not shift later paths
    paths.sort((a, b) => (b.length - a.length) || ((b[b.length - 1] as number) - (a[a.length - 1] as number)));
    return {
      label: widgetIds.length === 1 ? 'Delete widget' : `Delete ${widgetIds.length} widgets`,
      ops: paths.map((p) => ({ op: 'remove', path: p.slice(0, -1), index: p[p.length - 1] as number }) as Op),
    };
  },
  /** Patch top-level widget fields (x, y, w, h, name, visible, locked, focusIndex). */
  updateWidget: (
    project: Project, screenId: string, widgetId: string,
    patch: Partial<Pick<Widget, 'x' | 'y' | 'w' | 'h' | 'name' | 'visible' | 'locked' | 'focusIndex' | 'type'>>,
    coalesceKey?: string,
  ): Command => {
    const base = requirePath(project, screenId, widgetId);
    return {
      label: 'Edit widget',
      coalesceKey,
      ops: Object.entries(patch).map(([k, v]) => ({ op: 'set', path: [...base, k], value: v }) as Op),
    };
  },
  /** Move/resize several widgets in one undo step (drag, align, distribute, nudge). */
  setWidgetRects: (
    project: Project, screenId: string,
    rects: { id: string; x?: number; y?: number; w?: number; h?: number }[],
    label = 'Move widgets', coalesceKey?: string,
  ): Command => {
    const ops: Op[] = [];
    for (const r of rects) {
      const base = requirePath(project, screenId, r.id);
      for (const k of ['x', 'y', 'w', 'h'] as const) {
        if (r[k] !== undefined) ops.push({ op: 'set', path: [...base, k], value: r[k] });
      }
    }
    return { label, ops, coalesceKey };
  },
  setWidgetProp: (project: Project, screenId: string, widgetId: string, prop: string, value: unknown, coalesceKey?: string): Command => ({
    label: `Set ${prop}`,
    coalesceKey,
    ops: [{ op: 'set', path: [...requirePath(project, screenId, widgetId), 'props', prop], value }],
  }),
  setWidgetBinding: (project: Project, screenId: string, widgetId: string, prop: string, binding: Widget['bindings'][string] | undefined): Command => ({
    label: binding ? `Bind ${prop}` : `Unbind ${prop}`,
    ops: [{ op: 'set', path: [...requirePath(project, screenId, widgetId), 'bindings', prop], value: binding }],
  }),
  reorderWidget: (project: Project, screenId: string, widgetId: string, toIndex: number): Command => {
    const p = requirePath(project, screenId, widgetId);
    return { label: 'Reorder layer', ops: [{ op: 'move', path: p.slice(0, -1), from: p[p.length - 1] as number, to: toIndex }] };
  },

  // -- components ------------------------------------------------------------------------------
  saveComponent: (component: Component): Command => ({
    label: `Save component "${component.name}"`,
    ops: [{ op: 'set', path: ['components', component.id], value: component }],
  }),
  removeComponent: (id: string): Command => ({ label: 'Delete component', ops: [{ op: 'set', path: ['components', id], value: undefined }] }),

  // -- DSP graphs and instruments ----------------------------------------------------------------
  addGraph: (graph: DspGraph): Command => ({ label: `Add DSP graph "${graph.name}"`, ops: [{ op: 'set', path: ['graphs', graph.id], value: graph }] }),
  removeGraph: (id: string): Command => ({ label: 'Delete DSP graph', ops: [{ op: 'set', path: ['graphs', id], value: undefined }] }),
  addNode: (project: Project, graphId: string, node: DspNode): Command => {
    const g = project.graphs[graphId];
    if (!g) throw new Error(`Graph "${graphId}" not found`);
    return { label: `Add node ${node.type}`, ops: [{ op: 'insert', path: ['graphs', graphId, 'nodes'], index: g.nodes.length, value: node }] };
  },
  removeNode: (project: Project, graphId: string, nodeId: string): Command => {
    const g = project.graphs[graphId];
    if (!g) throw new Error(`Graph "${graphId}" not found`);
    const ops: Op[] = [];
    for (let i = g.edges.length - 1; i >= 0; i--) {
      const e = g.edges[i]!;
      if (e.from.node === nodeId || e.to.node === nodeId) ops.push({ op: 'remove', path: ['graphs', graphId, 'edges'], index: i });
    }
    const idx = g.nodes.findIndex((n) => n.id === nodeId);
    if (idx < 0) throw new Error(`Node "${nodeId}" not found`);
    ops.push({ op: 'remove', path: ['graphs', graphId, 'nodes'], index: idx });
    return { label: 'Delete node', ops };
  },
  moveNode: (project: Project, graphId: string, nodeId: string, pos: { x: number; y: number }): Command => {
    const idx = project.graphs[graphId]?.nodes.findIndex((n) => n.id === nodeId) ?? -1;
    if (idx < 0) throw new Error(`Node "${nodeId}" not found`);
    return { label: 'Move node', coalesceKey: `node-move:${nodeId}`, ops: [{ op: 'set', path: ['graphs', graphId, 'nodes', idx, 'pos'], value: pos }] };
  },
  setNodeParam: (project: Project, graphId: string, nodeId: string, param: string, value: number, coalesceKey?: string): Command => {
    const idx = project.graphs[graphId]?.nodes.findIndex((n) => n.id === nodeId) ?? -1;
    if (idx < 0) throw new Error(`Node "${nodeId}" not found`);
    return { label: `Set ${param}`, coalesceKey, ops: [{ op: 'set', path: ['graphs', graphId, 'nodes', idx, 'params', param], value }] };
  },
  connect: (project: Project, graphId: string, edge: DspEdge): Command => {
    const g = project.graphs[graphId];
    if (!g) throw new Error(`Graph "${graphId}" not found`);
    return { label: 'Connect', ops: [{ op: 'insert', path: ['graphs', graphId, 'edges'], index: g.edges.length, value: edge }] };
  },
  disconnect: (project: Project, graphId: string, edgeId: string): Command => {
    const idx = project.graphs[graphId]?.edges.findIndex((e) => e.id === edgeId) ?? -1;
    if (idx < 0) throw new Error(`Edge "${edgeId}" not found`);
    return { label: 'Disconnect', ops: [{ op: 'remove', path: ['graphs', graphId, 'edges'], index: idx }] };
  },
  addInstrument: (instrument: Instrument, graph?: DspGraph): Command => ({
    label: `Add instrument "${instrument.name}"`,
    ops: [
      ...(graph ? [{ op: 'set', path: ['graphs', graph.id], value: graph } as Op] : []),
      { op: 'set', path: ['instruments', instrument.id], value: instrument },
    ],
  }),
  removeInstrument: (id: string): Command => ({ label: 'Delete instrument', ops: [{ op: 'set', path: ['instruments', id], value: undefined }] }),

  // -- flow and motion ---------------------------------------------------------------------------
  addFlowEdge: (project: Project, edge: FlowEdge): Command => ({
    label: 'Add transition',
    ops: [{ op: 'insert', path: ['flow', 'edges'], index: project.flow.edges.length, value: edge }],
  }),
  updateFlowEdge: (project: Project, edgeId: string, patch: Partial<Omit<FlowEdge, 'id'>>): Command => {
    const idx = project.flow.edges.findIndex((e) => e.id === edgeId);
    if (idx < 0) throw new Error(`Transition "${edgeId}" not found`);
    return { label: 'Edit transition', ops: Object.entries(patch).map(([k, v]) => ({ op: 'set', path: ['flow', 'edges', idx, k], value: v }) as Op) };
  },
  removeFlowEdge: (project: Project, edgeId: string): Command => {
    const idx = project.flow.edges.findIndex((e) => e.id === edgeId);
    if (idx < 0) throw new Error(`Transition "${edgeId}" not found`);
    return { label: 'Delete transition', ops: [{ op: 'remove', path: ['flow', 'edges'], index: idx }] };
  },
  setFlowInitial: (screenId: string): Command => ({ label: 'Set start screen', ops: [{ op: 'set', path: ['flow', 'initial'], value: screenId }] }),
  setFlowLayout: (screenId: string, pos: { x: number; y: number }): Command => ({
    label: 'Arrange flow', coalesceKey: `flow-layout:${screenId}`, ops: [{ op: 'set', path: ['flow', 'layout', screenId], value: pos }],
  }),
  putMotion: (motion: Motion): Command => ({ label: `Save motion "${motion.name}"`, ops: [{ op: 'set', path: ['motions', motion.id], value: motion }] }),
  removeMotion: (id: string): Command => ({ label: 'Delete motion', ops: [{ op: 'set', path: ['motions', id], value: undefined }] }),

  // -- assets, control map, firmware refs --------------------------------------------------------
  putAsset: (asset: Asset): Command => ({ label: `Add asset "${asset.name}"`, ops: [{ op: 'set', path: ['assets', asset.id], value: asset }] }),
  removeAsset: (id: string): Command => ({ label: 'Delete asset', ops: [{ op: 'set', path: ['assets', id], value: undefined }] }),
  addControlMapping: (project: Project, mapping: ControlMapping): Command => ({
    label: 'Map control', ops: [{ op: 'insert', path: ['controlMap'], index: project.controlMap.length, value: mapping }],
  }),
  removeControlMapping: (project: Project, id: string): Command => {
    const idx = project.controlMap.findIndex((m) => m.id === id);
    if (idx < 0) throw new Error(`Mapping "${id}" not found`);
    return { label: 'Unmap control', ops: [{ op: 'remove', path: ['controlMap'], index: idx }] };
  },
  removeFirmwareRef: (project: Project, id: string): Command => {
    const idx = project.firmware.findIndex((f) => f.id === id);
    if (idx < 0) throw new Error(`Firmware reference "${id}" not found`);
    return { label: 'Remove firmware reference', ops: [{ op: 'remove', path: ['firmware'], index: idx }] };
  },
  addFirmwareRef: (project: Project, ref: FirmwareRef): Command => ({
    label: `Reference firmware "${ref.name}"`, ops: [{ op: 'insert', path: ['firmware'], index: project.firmware.length, value: ref }],
  }),
};

/**
 * Command builders for screen editing that @fm1box/project-model's `cmd` does not provide yet. Both the
 * React editor and the agent tools build their edits here so manual and agent edits are identical.
 * (Candidates for promotion into project-model/commands.ts — see the package report.)
 */
import { cmd, findWidgetPath, type Binding, type Command, type Component, type Op, type Project, type Screen, type Widget } from '@fm1box/project-model';
import {
  alignRects, assignFocusOrder, cloneWidgets, distributeRects, flattenWidgets, groupWidgets, rectOf, reorderIds, ungroupWidget, unionRects,
  type AlignMode, type IdGen, type Rect, type ZOrderOp,
} from './geometry';

function screenOf(project: Project, screenId: string): Screen {
  const s = project.screens[screenId];
  if (!s) throw new Error(`Screen "${screenId}" not found`);
  return s;
}
function pathOf(project: Project, screenId: string, widgetId: string): (string | number)[] {
  const p = findWidgetPath(project, screenId, widgetId);
  if (!p) throw new Error(`Widget "${widgetId}" not found on screen "${screenId}"`);
  return p;
}
const topLevel = (screen: Screen, ids: readonly string[]): Widget[] => screen.widgets.filter((w) => ids.includes(w.id));

export interface WidgetPatch {
  x?: number; y?: number; w?: number; h?: number; name?: string; visible?: boolean; locked?: boolean;
  /** null removes the focus index. */
  focusIndex?: number | null;
  /** Shallow-merged into props; a value of null removes the key. */
  props?: Record<string, unknown>;
}

export const canvasCmd = {
  /** Replace the top-level widget array (z-order changes, group / ungroup). Unchanged widgets keep identity. */
  setWidgets: (screenId: string, widgets: Widget[], label: string): Command => ({ label, ops: [{ op: 'set', path: ['screens', screenId, 'widgets'], value: widgets }] }),

  insertWidgets: (project: Project, screenId: string, widgets: Widget[], index?: number): Command => {
    const at = index ?? screenOf(project, screenId).widgets.length;
    return {
      label: widgets.length === 1 ? `Add ${widgets[0]!.type} "${widgets[0]!.name}"` : `Add ${widgets.length} widgets`,
      ops: widgets.map((w, i) => ({ op: 'insert', path: ['screens', screenId, 'widgets'], index: at + i, value: w }) as Op),
    };
  },

  /** Patch geometry, flags and props of one widget in a single undo step. */
  patchWidget: (project: Project, screenId: string, widgetId: string, patch: WidgetPatch, coalesceKey?: string): Command => {
    const base = pathOf(project, screenId, widgetId);
    const ops: Op[] = [];
    for (const k of ['x', 'y', 'w', 'h', 'name', 'visible', 'locked'] as const) {
      if (patch[k] !== undefined) ops.push({ op: 'set', path: [...base, k], value: patch[k] });
    }
    if (patch.focusIndex !== undefined) ops.push({ op: 'set', path: [...base, 'focusIndex'], value: patch.focusIndex ?? undefined });
    for (const [k, v] of Object.entries(patch.props ?? {})) ops.push({ op: 'set', path: [...base, 'props', k], value: v ?? undefined });
    return { label: 'Edit widget', ops, coalesceKey };
  },

  setBinding: (project: Project, screenId: string, widgetId: string, prop: string, binding: Binding | undefined): Command =>
    cmd.setWidgetBinding(project, screenId, widgetId, prop, binding),

  group: (project: Project, screenId: string, ids: readonly string[], groupId: string, name?: string): Command => {
    const r = groupWidgets(screenOf(project, screenId).widgets, ids, groupId, name);
    if (!r) throw new Error('Nothing to group: none of the given widgets is a top-level widget of this screen');
    return canvasCmd.setWidgets(screenId, r.widgets, `Group ${r.group.children!.length} widgets`);
  },
  ungroup: (project: Project, screenId: string, groupId: string): { command: Command; childIds: string[] } => {
    const r = ungroupWidget(screenOf(project, screenId).widgets, groupId);
    if (!r) throw new Error(`"${groupId}" is not a top-level group on this screen`);
    return { command: canvasCmd.setWidgets(screenId, r.widgets, 'Ungroup'), childIds: r.childIds };
  },

  zOrder: (project: Project, screenId: string, ids: readonly string[], op: ZOrderOp): Command => {
    const screen = screenOf(project, screenId);
    const order = reorderIds(screen.widgets.map((w) => w.id), ids, op);
    const byId = new Map(screen.widgets.map((w) => [w.id, w]));
    return canvasCmd.setWidgets(screenId, order.map((id) => byId.get(id)!), { front: 'Bring to front', back: 'Send to back', forward: 'Bring forward', backward: 'Send backward' }[op]);
  },

  /** Align top-level widgets to their common bounds, or to `frame` (pass the screen rect to align to the screen). */
  align: (project: Project, screenId: string, ids: readonly string[], mode: AlignMode, frame?: Rect): Command => {
    const items = topLevel(screenOf(project, screenId), ids).filter((w) => !w.locked).map((w) => ({ id: w.id, rect: rectOf(w) }));
    return cmd.setWidgetRects(project, screenId, alignRects(items, mode, frame), `Align ${mode}`);
  },
  distribute: (project: Project, screenId: string, ids: readonly string[], axis: 'h' | 'v'): Command => {
    const items = topLevel(screenOf(project, screenId), ids).filter((w) => !w.locked).map((w) => ({ id: w.id, rect: rectOf(w) }));
    return cmd.setWidgetRects(project, screenId, distributeRects(items, axis), axis === 'h' ? 'Distribute horizontally' : 'Distribute vertically');
  },
  /**
   * Move widgets by (dx, dy). Widgets inside groups (selected by entering the group) move relative to their
   * group; a widget whose group is also in `ids` moves with the group only. Locked widgets do not move.
   */
  nudge: (project: Project, screenId: string, ids: readonly string[], dx: number, dy: number, coalesceKey?: string): Command => {
    const sel = new Set(ids);
    const flat = flattenWidgets(screenOf(project, screenId).widgets);
    const parentOf = new Map(flat.map((f) => [f.widget.id, f.parentId]));
    const ancestorSelected = (id: string): boolean => { for (let p = parentOf.get(id); p; p = parentOf.get(p)) if (sel.has(p)) return true; return false; };
    const items = flat.filter((f) => sel.has(f.widget.id) && !f.widget.locked && !ancestorSelected(f.widget.id)).map((f) => f.widget);
    return cmd.setWidgetRects(project, screenId, items.map((w) => ({ id: w.id, x: w.x + dx, y: w.y + dy })), 'Nudge', coalesceKey);
  },

  /** Write focus indices; `null` clears the focus index of every widget on the screen. */
  setFocusOrder: (project: Project, screenId: string, assignments: readonly { id: string; focusIndex: number }[] | null): Command => {
    const screen = screenOf(project, screenId);
    const next = new Map((assignments ?? []).map((a) => [a.id, a.focusIndex]));
    const ops: Op[] = [];
    for (const f of flattenWidgets(screen.widgets)) {
      const want = next.get(f.widget.id);
      if (want === f.widget.focusIndex) continue;
      if (want === undefined && assignments !== null && f.widget.focusIndex == null) continue;
      ops.push({ op: 'set', path: [...pathOf(project, screenId, f.widget.id), 'focusIndex'], value: want });
    }
    return { label: 'Set focus order', ops };
  },
  autoFocusOrder: (project: Project, screenId: string, mode: 'rows' | 'columns' = 'rows'): Command =>
    canvasCmd.setFocusOrder(project, screenId, assignFocusOrder(screenOf(project, screenId).widgets, { mode })),

  /**
   * Paste widgets with fresh ids (offset so the copy is visible). Names are made unique and focus indices continue
   * after the screen's highest; `ignore` lists top-level widgets to treat as already gone (a cut), and `index` is
   * the layer index to insert at (default: on top).
   */
  paste: (project: Project, screenId: string, widgets: readonly Widget[], idGen: IdGen, opts: { dx?: number; dy?: number; label?: string; ignore?: readonly string[]; index?: number } = {}): { command: Command; ids: string[] } => {
    const screen = screenOf(project, screenId);
    const ignored = new Set(opts.ignore ?? []);
    const flat = flattenWidgets(screen.widgets.filter((w) => !ignored.has(w.id)));
    const maxFocus = flat.reduce((m, f) => Math.max(m, f.widget.focusIndex ?? -1), -1);
    const cloned = cloneWidgets(widgets, idGen, { dx: opts.dx ?? 0, dy: opts.dy ?? 0, existingNames: flat.map((f) => f.widget.name), nextFocusIndex: maxFocus + 1 });
    const command = canvasCmd.insertWidgets(project, screenId, cloned.widgets, opts.index);
    return { command: { ...command, label: opts.label ?? (cloned.widgets.length === 1 ? 'Paste widget' : `Paste ${cloned.widgets.length} widgets`) }, ids: cloned.widgets.map((w) => w.id) };
  },
  duplicate: (project: Project, screenId: string, ids: readonly string[], idGen: IdGen, offset = 8): { command: Command; ids: string[] } =>
    canvasCmd.paste(project, screenId, topLevel(screenOf(project, screenId), ids), idGen, { dx: offset, dy: offset, label: 'Duplicate' }),

  duplicateScreen: (project: Project, screenId: string, newId: string, name: string, idGen: IdGen): Command => {
    const src = screenOf(project, screenId);
    const copy: Screen = { ...src, id: newId, name, widgets: cloneWidgets(src.widgets, idGen).widgets.map((w, i) => ({ ...w, name: src.widgets[i]!.name })) };
    // keep focus indices of the original screen (they are per-screen)
    const restore = (from: readonly Widget[], to: Widget[]): void => from.forEach((w, i) => {
      if (w.focusIndex != null) to[i]!.focusIndex = w.focusIndex;
      if (w.children && to[i]!.children) restore(w.children, to[i]!.children!);
    });
    restore(src.widgets, copy.widgets);
    return { ...cmd.addScreen(project, copy), label: `Duplicate screen "${src.name}"` };
  },

  /** Save widgets as a reusable component (several widgets are wrapped in a group; origin normalised to 0,0). */
  saveComponent: (project: Project, screenId: string, widgetIds: readonly string[], componentId: string, name: string, idGen: IdGen): Command => {
    const members = topLevel(screenOf(project, screenId), widgetIds);
    if (members.length === 0) throw new Error('Select at least one top-level widget to save as a component');
    const cloned = cloneWidgets(members, idGen, { nextFocusIndex: 0 }).widgets.map((w, i) => ({ ...w, name: members[i]!.name }));
    let root: Widget;
    if (cloned.length === 1) root = { ...cloned[0]!, x: 0, y: 0 };
    else {
      const b = unionRects(cloned.map(rectOf))!;
      root = { id: idGen('w'), type: 'group', name, x: 0, y: 0, w: b.w, h: b.h, visible: true, locked: false, props: {}, bindings: {}, children: cloned.map((c) => ({ ...c, x: c.x - b.x, y: c.y - b.y })) };
    }
    const component: Component = { id: componentId, name, root };
    return cmd.saveComponent(component);
  },

  /** Place an instance of a component (a real, editable copy tagged with componentId). */
  instantiateComponent: (project: Project, screenId: string, componentId: string, x: number, y: number, idGen: IdGen): { command: Command; id: string } => {
    const comp = project.components[componentId];
    if (!comp) throw new Error(`Component "${componentId}" not found`);
    const screen = screenOf(project, screenId);
    const flat = flattenWidgets(screen.widgets);
    const maxFocus = flat.reduce((m, f) => Math.max(m, f.widget.focusIndex ?? -1), -1);
    const inst = cloneWidgets([comp.root], idGen, { existingNames: flat.map((f) => f.widget.name), nextFocusIndex: maxFocus + 1 }).widgets[0]!;
    const widget: Widget = { ...inst, x: Math.round(x), y: Math.round(y), componentId };
    return { command: { ...cmd.addWidget(project, screenId, widget), label: `Insert component "${comp.name}"` }, id: widget.id };
  },
};

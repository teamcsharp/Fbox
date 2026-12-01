/**
 * Hardware navigation preview (pure). The FM-1 has no touchscreen: an encoder turn walks the focus order,
 * the direction buttons move to the nearest focusable widget in that direction, the push button enters /
 * leaves "edit" on a value widget (then the encoder changes its value) and a held Shift modifier makes an
 * edit step coarse. The screen editor drives this model from virtual controls and the keyboard; the values
 * it produces are preview-only (never written to the project) and are rendered through `previewRender`.
 *
 * This is the navigation model of the screens FM1box authors (focus table + nearest-neighbour buttons). It is
 * an editor preview: the firmware band renderer receives the focus tables (emitc) but its traversal code is
 * not measured on a device here.
 */
import type { Binding, Project, Widget } from '@fm1box/project-model';
import { sourceDefault, sourceRange, type SourceValues } from './compile';
import { findWidget, flattenWidgets, focusDirectional, focusNext, focusOrder } from './geometry';
import { getWidgetDef } from './widgets';

/** One virtual hardware input of the navigation preview. */
export type NavInput =
  | { type: 'encoder'; dir: 1 | -1 }
  | { type: 'button'; dir: 'up' | 'down' | 'left' | 'right' }
  | { type: 'push' }
  | { type: 'back' };

/** State of the navigation preview: focused widget, edit mode and the previewed values (0..1 per widget). */
export interface NavState {
  focusId: string | null;
  /** True while the encoder edits the focused value widget instead of moving focus. */
  editing: boolean;
  /** Previewed position of each edited value widget, normalised to 0..1 of its range. */
  values: Readonly<Record<string, number>>;
}

/** Fraction of a value range one encoder detent changes (Shift held: coarse step). */
export const NAV_STEP = 1 / 32;
/** Fraction of a value range one encoder detent changes with the Shift modifier held. */
export const NAV_STEP_COARSE = 1 / 4;

/** Initial navigation state for a screen: focus on the first widget of the focus order (or nothing). */
export function navStart(widgets: readonly Widget[]): NavState {
  return { focusId: focusNext(widgets, null, 1), editing: false, values: {} };
}

/** The value property and range of a widget the preview can edit, or null (not a value widget). */
export function navValueOf(w: Widget): { prop: string; range: [number, number] } | null {
  let def;
  try { def = getWidgetDef(w.type); } catch { return null; }
  const prop = def.valueProp;
  if (!prop) return null;
  const dyn = def.dynamic.find((d) => d.key === prop);
  const props = w.props ?? {};
  const r = dyn?.range ? dyn.range(props as Record<string, unknown>, { w: w.w, h: w.h }) : [Number(props.min ?? 0), Number(props.max ?? 1)];
  const lo = Number(r[0]), hi = Number(r[1]);
  return { prop, range: [Number.isFinite(lo) ? lo : 0, Number.isFinite(hi) ? hi : 1] };
}

/** Source range a bound value is previewed over: the binding map's input range, else the source's natural range. */
function bindingRange(b: Binding, project: Project): [number, number] {
  return b.map ? [b.map.inMin, b.map.inMax] : sourceRange(b, project);
}
const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const norm = (v: number, lo: number, hi: number): number => (hi === lo ? 0 : clamp01((v - lo) / (hi - lo)));

/** Current position (0..1) of a value widget: the previewed value, else the static / source default value. */
export function navPosition(state: NavState, w: Widget, project: Project): number {
  const known = state.values[w.id];
  if (known !== undefined) return known;
  const v = navValueOf(w);
  if (!v) return 0;
  const b = w.bindings?.[v.prop];
  if (b) { const [lo, hi] = bindingRange(b, project); return norm(sourceDefault(b, project), lo, hi); }
  return norm(Number((w.props ?? {})[v.prop] ?? v.range[0]), v.range[0], v.range[1]);
}

/**
 * Apply one virtual input. Encoder: next / previous in the focus order (wraps), or, while editing, change the
 * value by one step (coarse with `shift`). Direction buttons: nearest focusable widget in that direction
 * (leave edit mode first). Push: enter / leave edit on a value widget. Back: leave edit, else drop focus.
 */
export function navStep(state: NavState, widgets: readonly Widget[], input: NavInput, opts: { shift?: boolean; project: Project }): NavState {
  const order = focusOrder(widgets);
  const focusId = state.focusId && order.includes(state.focusId) ? state.focusId : null;
  const focused = focusId ? findWidget(widgets, focusId)?.widget ?? null : null;
  switch (input.type) {
    case 'encoder': {
      if (state.editing && focused && navValueOf(focused)) {
        const step = (opts.shift ? NAV_STEP_COARSE : NAV_STEP) * input.dir;
        const pos = clamp01(Math.round((navPosition(state, focused, opts.project) + step) * 1e6) / 1e6);
        return { ...state, focusId, values: { ...state.values, [focused.id]: pos } };
      }
      return { ...state, editing: false, focusId: focusNext(widgets, focusId, input.dir) };
    }
    case 'button': {
      if (!focusId) return { ...state, editing: false, focusId: focusNext(widgets, null, 1) };
      return { ...state, editing: false, focusId: focusDirectional(widgets, focusId, input.dir) ?? focusId };
    }
    case 'push':
      return focused && navValueOf(focused) ? { ...state, focusId, editing: !state.editing } : { ...state, focusId, editing: false };
    case 'back':
      return state.editing ? { ...state, focusId, editing: false } : { ...state, focusId: null, editing: false };
  }
}

/**
 * What to render for the previewed values: a project whose unbound value widgets carry the previewed value
 * (on screen `screenId` only) and the source values for bound ones. The input project is not modified.
 */
export function previewRender(project: Project, screenId: string, values: Readonly<Record<string, number>>): { project: Project; values: SourceValues } {
  const screen = project.screens[screenId];
  const out: SourceValues = {};
  if (!screen || Object.keys(values).length === 0) return { project, values: out };
  const patch = new Map<string, Record<string, unknown>>();
  for (const f of flattenWidgets(screen.widgets)) {
    const t = values[f.widget.id];
    if (t === undefined) continue;
    const v = navValueOf(f.widget);
    if (!v) continue;
    const b = f.widget.bindings?.[v.prop];
    if (b) {
      const [lo, hi] = bindingRange(b, project);
      (out[b.source] ??= {})[b.ref] = lo + t * (hi - lo);
    } else patch.set(f.widget.id, { ...f.widget.props, [v.prop]: v.range[0] + t * (v.range[1] - v.range[0]) });
  }
  if (patch.size === 0) return { project, values: out };
  const walk = (list: readonly Widget[]): Widget[] => list.map((w) => {
    const props = patch.get(w.id);
    const children = w.children ? walk(w.children) : undefined;
    return props || children !== w.children ? { ...w, ...(props ? { props } : {}), ...(children ? { children } : {}) } : w;
  });
  return { project: { ...project, screens: { ...project.screens, [screenId]: { ...screen, widgets: walk(screen.widgets) } } }, values: out };
}

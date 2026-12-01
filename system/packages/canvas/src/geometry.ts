/**
 * Editor geometry — pure functions over widget trees and rectangles: hit-testing, selection bounds,
 * resize handles, snapping, align/distribute, marquee, z-order, clipboard cloning, grouping and hardware
 * focus order. No DOM; everything is unit-tested.
 *
 * Coordinates: top-level widgets are in screen pixels; a group's children are relative to the group origin.
 */
import { Widget as WidgetSchema, type Widget } from '@fm1box/project-model';
import { z } from 'zod';
import type { Rect } from './raster';
import { getWidgetDef } from './widgets';

export type { Rect };
export interface Point { x: number; y: number }

export const rectOf = (w: Pick<Widget, 'x' | 'y' | 'w' | 'h'>): Rect => ({ x: w.x, y: w.y, w: w.w, h: w.h });
export function unionRects(rects: readonly Rect[]): Rect | null {
  if (rects.length === 0) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const r of rects) { x0 = Math.min(x0, r.x); y0 = Math.min(y0, r.y); x1 = Math.max(x1, r.x + r.w); y1 = Math.max(y1, r.y + r.h); }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}
export const rectsIntersect = (a: Rect, b: Rect): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
export const rectContains = (outer: Rect, inner: Rect): boolean =>
  inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.w <= outer.x + outer.w && inner.y + inner.h <= outer.y + outer.h;
export const pointInRect = (r: Rect, x: number, y: number, tol = 0): boolean => x >= r.x - tol && x < r.x + r.w + tol && y >= r.y - tol && y < r.y + r.h + tol;
export function normalizeRect(a: Point, b: Point): Rect {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) };
}
export function intersectionArea(a: Rect, b: Rect): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

// ---------------------------------------------------------------------------------------------
// Tree access
// ---------------------------------------------------------------------------------------------

export interface FlatWidget { widget: Widget; abs: Rect; depth: number; parentId: string | null; topId: string }

/** All widgets in draw order (parents before children) with absolute rectangles. */
export function flattenWidgets(widgets: readonly Widget[]): FlatWidget[] {
  const out: FlatWidget[] = [];
  const walk = (list: readonly Widget[], ox: number, oy: number, depth: number, parentId: string | null, topId: string | null): void => {
    for (const w of list) {
      const abs = { x: ox + w.x, y: oy + w.y, w: w.w, h: w.h };
      out.push({ widget: w, abs, depth, parentId, topId: topId ?? w.id });
      if (w.children) walk(w.children, abs.x, abs.y, depth + 1, w.id, topId ?? w.id);
    }
  };
  walk(widgets, 0, 0, 0, null, null);
  return out;
}
export function findWidget(widgets: readonly Widget[], id: string): FlatWidget | null {
  return flattenWidgets(widgets).find((f) => f.widget.id === id) ?? null;
}
export function absoluteRect(widgets: readonly Widget[], id: string): Rect | null {
  return findWidget(widgets, id)?.abs ?? null;
}
/** Union of the absolute rectangles of `ids`. */
export function selectionBounds(widgets: readonly Widget[], ids: readonly string[]): Rect | null {
  const set = new Set(ids);
  return unionRects(flattenWidgets(widgets).filter((f) => set.has(f.widget.id)).map((f) => f.abs));
}

// ---------------------------------------------------------------------------------------------
// Hit testing
// ---------------------------------------------------------------------------------------------

export interface HitOptions { deep?: boolean; includeLocked?: boolean; includeHidden?: boolean; tolerance?: number }

/**
 * Topmost widget at (x, y). Groups are hit through their children (an empty group is hit by its box);
 * by default the top-level ancestor is returned, with `deep` the innermost child.
 */
export function hitTest(widgets: readonly Widget[], x: number, y: number, opts: HitOptions = {}): string | null {
  const tol = opts.tolerance ?? 0;
  const walk = (list: readonly Widget[], ox: number, oy: number): string | null => {
    for (let i = list.length - 1; i >= 0; i--) {
      const w = list[i]!;
      if (w.visible === false && !opts.includeHidden) continue;
      if (w.locked && !opts.includeLocked) continue;
      const abs = { x: ox + w.x, y: oy + w.y, w: w.w, h: w.h };
      if (w.type === 'group' && w.children && w.children.length) {
        const inner = walk(w.children, abs.x, abs.y);
        if (inner) return opts.deep ? inner : w.id;
        continue;
      }
      // thin widgets get a little slack so 1-pixel lines can be picked
      const slack = Math.max(tol, 0);
      const t = w.w < 4 || w.h < 4 ? slack : 0;
      if (pointInRect(abs, x, y, t)) return w.id;
    }
    return null;
  };
  return walk(widgets, 0, 0);
}

/** Top-level widgets touched by (or, with mode "contain", fully inside) a marquee rectangle. */
export function marqueeSelect(widgets: readonly Widget[], rect: Rect, mode: 'intersect' | 'contain' = 'intersect', opts: { includeLocked?: boolean; includeHidden?: boolean } = {}): string[] {
  const out: string[] = [];
  for (const w of widgets) {
    if (w.visible === false && !opts.includeHidden) continue;
    if (w.locked && !opts.includeLocked) continue;
    const r = rectOf(w);
    const probe = { x: r.x, y: r.y, w: Math.max(1, r.w), h: Math.max(1, r.h) };
    const m = { x: rect.x, y: rect.y, w: Math.max(1, rect.w), h: Math.max(1, rect.h) };
    if (mode === 'contain' ? rectContains(m, probe) : rectsIntersect(m, probe)) out.push(w.id);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Resize handles
// ---------------------------------------------------------------------------------------------

export type Handle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';
export const HANDLES: readonly Handle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
export const HANDLE_CURSORS: Record<Handle, string> = { nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize', n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize' };

export function handlePoints(b: Rect): Record<Handle, Point> {
  const cx = b.x + b.w / 2, cy = b.y + b.h / 2, r = b.x + b.w, bt = b.y + b.h;
  return { nw: { x: b.x, y: b.y }, n: { x: cx, y: b.y }, ne: { x: r, y: b.y }, e: { x: r, y: cy }, se: { x: r, y: bt }, s: { x: cx, y: bt }, sw: { x: b.x, y: bt }, w: { x: b.x, y: cy } };
}
/** Handle under the pointer; corners win over edges. `tol` is in screen pixels (handle half-size / zoom). */
export function hitHandle(b: Rect, x: number, y: number, tol: number): Handle | null {
  const pts = handlePoints(b);
  for (const h of ['nw', 'ne', 'se', 'sw', 'n', 'e', 's', 'w'] as Handle[]) {
    if (Math.abs(x - pts[h].x) <= tol && Math.abs(y - pts[h].y) <= tol) return h;
  }
  return null;
}

export interface ResizeOptions { minW?: number; minH?: number; keepAspect?: boolean; fromCenter?: boolean; bounds?: Rect }

/** Resize `r` by dragging `handle` by (dx, dy). Result is integral and never smaller than the minimum size. */
export function resizeRect(r: Rect, handle: Handle, dx: number, dy: number, opts: ResizeOptions = {}): Rect {
  const minW = Math.max(1, opts.minW ?? 1), minH = Math.max(1, opts.minH ?? 1);
  let x0 = r.x, y0 = r.y, x1 = r.x + r.w, y1 = r.y + r.h;
  const west = handle.includes('w'), east = handle.includes('e'), north = handle.includes('n'), south = handle.includes('s');
  if (west) x0 += dx;
  if (east) x1 += dx;
  if (north) y0 += dy;
  if (south) y1 += dy;
  if (opts.fromCenter) {
    if (west) x1 -= dx;
    if (east) x0 -= dx;
    if (north) y1 -= dy;
    if (south) y0 -= dy;
  }
  let w = x1 - x0, h = y1 - y0;
  if (opts.keepAspect && r.w > 0 && r.h > 0) {
    const horizontal = west || east, vertical = north || south;
    if (horizontal && vertical) {
      const s = Math.max(w / r.w, h / r.h);
      w = r.w * s; h = r.h * s;
    } else if (horizontal) h = (w * r.h) / r.w;
    else w = (h * r.w) / r.h;
  }
  w = Math.max(minW, Math.round(w));
  h = Math.max(minH, Math.round(h));
  // anchor the edges that are not being dragged
  let x: number, y: number;
  if (opts.fromCenter) { x = Math.round(r.x + r.w / 2 - w / 2); y = Math.round(r.y + r.h / 2 - h / 2); }
  else {
    x = west ? r.x + r.w - w : east ? r.x : Math.round(r.x + (r.w - w) / 2);
    y = north ? r.y + r.h - h : south ? r.y : Math.round(r.y + (r.h - h) / 2);
  }
  let out = { x: Math.round(x), y: Math.round(y), w, h };
  if (opts.bounds) {
    const b = opts.bounds;
    const nx0 = Math.max(b.x, out.x), ny0 = Math.max(b.y, out.y);
    const nx1 = Math.min(b.x + b.w, out.x + out.w), ny1 = Math.min(b.y + b.h, out.y + out.h);
    out = { x: nx0, y: ny0, w: Math.max(minW, nx1 - nx0), h: Math.max(minH, ny1 - ny0) };
  }
  return out;
}

/** Map rectangles proportionally from one bounding box to another (multi-selection / group resize). */
export function scaleRects(items: readonly { id: string; rect: Rect }[], from: Rect, to: Rect): { id: string; x: number; y: number; w: number; h: number }[] {
  const sx = from.w > 0 ? to.w / from.w : 1, sy = from.h > 0 ? to.h / from.h : 1;
  return items.map(({ id, rect }) => {
    const x0 = Math.round(to.x + (rect.x - from.x) * sx), y0 = Math.round(to.y + (rect.y - from.y) * sy);
    const x1 = Math.round(to.x + (rect.x + rect.w - from.x) * sx), y1 = Math.round(to.y + (rect.y + rect.h - from.y) * sy);
    return { id, x: x0, y: y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) };
  });
}

/** Child rectangles (relative coordinates, recursive) after a group is resized from `from` to `to` size. */
export function scaleChildren(group: Widget, toW: number, toH: number): { id: string; x: number; y: number; w: number; h: number }[] {
  const out: { id: string; x: number; y: number; w: number; h: number }[] = [];
  const walk = (parent: Widget, w: number, h: number): void => {
    if (!parent.children) return;
    const scaled = scaleRects(parent.children.map((c) => ({ id: c.id, rect: rectOf(c) })), { x: 0, y: 0, w: parent.w, h: parent.h }, { x: 0, y: 0, w, h });
    scaled.forEach((s, i) => { out.push(s); walk(parent.children![i]!, s.w, s.h); });
  };
  walk(group, toW, toH);
  return out;
}

// ---------------------------------------------------------------------------------------------
// Snapping
// ---------------------------------------------------------------------------------------------

export interface Guide { axis: 'x' | 'y'; pos: number; from: number; to: number; kind: 'edge' | 'center' | 'screen' | 'grid' }
export interface SnapOptions {
  /** Grid pitch in pixels (<= 1 disables grid snapping). */
  grid?: number;
  /** Max distance in screen pixels for object / screen snapping. */
  threshold?: number;
  screen?: { width: number; height: number };
  /** Rectangles of the widgets that are not being moved. */
  others?: readonly Rect[];
}

interface Target { pos2: number; kind: Guide['kind']; lo: number; hi: number; center: boolean }

function targets(axis: 'x' | 'y', o: SnapOptions): Target[] {
  const out: Target[] = [];
  const size = axis === 'x' ? o.screen?.width : o.screen?.height;
  const cross = axis === 'x' ? o.screen?.height : o.screen?.width;
  if (size != null && cross != null) {
    out.push({ pos2: 0, kind: 'screen', lo: 0, hi: cross, center: false }, { pos2: size * 2, kind: 'screen', lo: 0, hi: cross, center: false }, { pos2: size, kind: 'screen', lo: 0, hi: cross, center: true });
  }
  for (const r of o.others ?? []) {
    const a = axis === 'x' ? r.x : r.y, len = axis === 'x' ? r.w : r.h;
    const lo = axis === 'x' ? r.y : r.x, hi = lo + (axis === 'x' ? r.h : r.w);
    out.push({ pos2: a * 2, kind: 'edge', lo, hi, center: false }, { pos2: (a + len) * 2, kind: 'edge', lo, hi, center: false }, { pos2: a * 2 + len, kind: 'center', lo, hi, center: true });
  }
  return out;
}

/** Best integral delta that puts one of `probes2` (doubled coordinates) on a target; null when none is near. */
function bestSnap(probes2: { pos2: number; center: boolean }[], tg: Target[], threshold: number): { delta: number; hits: Target[] } | null {
  let best: number | null = null;
  for (const p of probes2) for (const t of tg) {
    if (p.center !== t.center) continue; // edges snap to edges, centres to centres
    const d2 = t.pos2 - p.pos2;
    if (d2 % 2 !== 0) continue;
    const d = d2 / 2;
    if (Math.abs(d) <= threshold && (best === null || Math.abs(d) < Math.abs(best))) best = d;
  }
  if (best === null) return null;
  const hits = tg.filter((t) => probes2.some((p) => p.center === t.center && t.pos2 - p.pos2 === best! * 2));
  return { delta: best, hits };
}

function gridDelta(v: number, grid: number): number {
  return Math.round(v / grid) * grid - v;
}

/** Snap a rectangle being moved. Returns the correction to add and the guide lines to show. */
export function snapMove(rect: Rect, opts: SnapOptions = {}): { dx: number; dy: number; guides: Guide[] } {
  const threshold = opts.threshold ?? 4;
  const guides: Guide[] = [];
  const one = (axis: 'x' | 'y'): number => {
    const a = axis === 'x' ? rect.x : rect.y, len = axis === 'x' ? rect.w : rect.h;
    const lo = axis === 'x' ? rect.y : rect.x, hi = lo + (axis === 'x' ? rect.h : rect.w);
    const snap = bestSnap([{ pos2: a * 2, center: false }, { pos2: (a + len) * 2, center: false }, { pos2: a * 2 + len, center: true }], targets(axis, opts), threshold);
    if (snap) {
      const seen = new Set<number>();
      for (const t of snap.hits) {
        if (seen.has(t.pos2)) { const g = guides.find((q) => q.axis === axis && q.pos === t.pos2 / 2)!; g.from = Math.min(g.from, t.lo); g.to = Math.max(g.to, t.hi); continue; }
        seen.add(t.pos2);
        guides.push({ axis, pos: t.pos2 / 2, from: Math.min(lo, t.lo), to: Math.max(hi, t.hi), kind: t.kind });
      }
      return snap.delta;
    }
    if (opts.grid && opts.grid > 1) return gridDelta(a, opts.grid);
    return 0;
  };
  const dx = one('x'), dy = one('y');
  return { dx, dy, guides };
}

/** Snap the edges moved by a resize handle. */
export function snapResize(rect: Rect, handle: Handle, opts: SnapOptions & { minW?: number; minH?: number } = {}): { rect: Rect; guides: Guide[] } {
  const threshold = opts.threshold ?? 4;
  const guides: Guide[] = [];
  let { x, y, w, h } = rect;
  const edge = (axis: 'x' | 'y', pos: number): number => {
    const lo = axis === 'x' ? rect.y : rect.x, hi = lo + (axis === 'x' ? rect.h : rect.w);
    const snap = bestSnap([{ pos2: pos * 2, center: false }], targets(axis, opts), threshold);
    if (snap) {
      const t = snap.hits[0]!;
      guides.push({ axis, pos: t.pos2 / 2, from: Math.min(lo, ...snap.hits.map((q) => q.lo)), to: Math.max(hi, ...snap.hits.map((q) => q.hi)), kind: t.kind });
      return snap.delta;
    }
    return opts.grid && opts.grid > 1 ? gridDelta(pos, opts.grid) : 0;
  };
  const minW = Math.max(1, opts.minW ?? 1), minH = Math.max(1, opts.minH ?? 1);
  if (handle.includes('w')) { const d = edge('x', x); if (w - d >= minW) { x += d; w -= d; } }
  if (handle.includes('e')) { const d = edge('x', x + w); if (w + d >= minW) w += d; }
  if (handle.includes('n')) { const d = edge('y', y); if (h - d >= minH) { y += d; h -= d; } }
  if (handle.includes('s')) { const d = edge('y', y + h); if (h + d >= minH) h += d; }
  return { rect: { x, y, w, h }, guides };
}

// ---------------------------------------------------------------------------------------------
// Align, distribute, nudge
// ---------------------------------------------------------------------------------------------

export type AlignMode = 'left' | 'right' | 'top' | 'bottom' | 'hcenter' | 'vcenter';
export const ALIGN_MODES: readonly AlignMode[] = ['left', 'hcenter', 'right', 'top', 'vcenter', 'bottom'];
export interface RectItem { id: string; rect: Rect }
export interface Move { id: string; x: number; y: number }

/** Align rectangles to their common bounds, or to `frame` (e.g. the screen) when given or when only one item is selected. */
export function alignRects(items: readonly RectItem[], mode: AlignMode, frame?: Rect): Move[] {
  const target = frame ?? unionRects(items.map((i) => i.rect));
  if (!target) return [];
  return items.map(({ id, rect }) => {
    let { x, y } = rect;
    switch (mode) {
      case 'left': x = target.x; break;
      case 'right': x = target.x + target.w - rect.w; break;
      case 'hcenter': x = Math.round(target.x + (target.w - rect.w) / 2); break;
      case 'top': y = target.y; break;
      case 'bottom': y = target.y + target.h - rect.h; break;
      case 'vcenter': y = Math.round(target.y + (target.h - rect.h) / 2); break;
    }
    return { id, x, y };
  });
}

/** Equalise the gaps between rectangles along an axis; the outermost two stay put. Fewer than 3 items: no change. */
export function distributeRects(items: readonly RectItem[], axis: 'h' | 'v'): Move[] {
  if (items.length < 3) return items.map(({ id, rect }) => ({ id, x: rect.x, y: rect.y }));
  const pos = (r: Rect): number => (axis === 'h' ? r.x : r.y), len = (r: Rect): number => (axis === 'h' ? r.w : r.h);
  const sorted = [...items].sort((a, b) => pos(a.rect) - pos(b.rect) || a.id.localeCompare(b.id));
  const first = sorted[0]!.rect, last = sorted[sorted.length - 1]!.rect;
  const span = pos(last) + len(last) - pos(first);
  const total = sorted.reduce((s, i) => s + len(i.rect), 0);
  const gap = (span - total) / (sorted.length - 1);
  let cursor = pos(first);
  const moved = new Map<string, number>();
  sorted.forEach((it, i) => {
    moved.set(it.id, i === sorted.length - 1 ? pos(last) : Math.round(cursor));
    cursor += len(it.rect) + gap;
  });
  return items.map(({ id, rect }) => (axis === 'h' ? { id, x: moved.get(id)!, y: rect.y } : { id, x: rect.x, y: moved.get(id)! }));
}

export function nudgeRects(items: readonly RectItem[], dx: number, dy: number): Move[] {
  return items.map(({ id, rect }) => ({ id, x: rect.x + dx, y: rect.y + dy }));
}

// ---------------------------------------------------------------------------------------------
// Z-order
// ---------------------------------------------------------------------------------------------

export type ZOrderOp = 'front' | 'back' | 'forward' | 'backward';

/** New back-to-front order after moving `ids` (relative order among the moved ids is preserved). */
export function reorderIds(order: readonly string[], ids: readonly string[], op: ZOrderOp): string[] {
  const sel = new Set(ids.filter((id) => order.includes(id)));
  if (sel.size === 0) return order.slice();
  const moving = order.filter((id) => sel.has(id)), rest = order.filter((id) => !sel.has(id));
  if (op === 'front') return [...rest, ...moving];
  if (op === 'back') return [...moving, ...rest];
  const out = order.slice();
  if (op === 'forward') {
    for (let i = out.length - 2; i >= 0; i--) if (sel.has(out[i]!) && !sel.has(out[i + 1]!)) { const t = out[i]!; out[i] = out[i + 1]!; out[i + 1] = t; }
  } else {
    for (let i = 1; i < out.length; i++) if (sel.has(out[i]!) && !sel.has(out[i - 1]!)) { const t = out[i]!; out[i] = out[i - 1]!; out[i - 1] = t; }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Clipboard, clone, group
// ---------------------------------------------------------------------------------------------

export type IdGen = (prefix: string) => string;

export interface CloneOptions { dx?: number; dy?: number; existingNames?: Iterable<string>; nextFocusIndex?: number }

/** Deep-copy widgets with fresh ids (nested children included). Returns the old -> new id map. */
export function cloneWidgets(widgets: readonly Widget[], idGen: IdGen, opts: CloneOptions = {}): { widgets: Widget[]; idMap: Record<string, string> } {
  const idMap: Record<string, string> = {};
  const names = new Set(opts.existingNames ?? []);
  let focus = opts.nextFocusIndex;
  const uniqueName = (name: string): string => {
    if (!names.has(name)) { names.add(name); return name; }
    const base = name.replace(/ \d+$/, '');
    for (let i = 2; ; i++) { const n = `${base} ${i}`; if (!names.has(n)) { names.add(n); return n; } }
  };
  const copy = (w: Widget, top: boolean): Widget => {
    const id = idGen('w');
    idMap[w.id] = id;
    const out: Widget = {
      ...w, id, name: top ? uniqueName(w.name) : w.name,
      x: w.x + (top ? opts.dx ?? 0 : 0), y: w.y + (top ? opts.dy ?? 0 : 0),
      props: structuredClone(w.props ?? {}), bindings: structuredClone(w.bindings ?? {}),
    };
    if (w.focusIndex != null) { if (focus != null) out.focusIndex = focus++; else delete out.focusIndex; }
    if (w.children) out.children = w.children.map((c) => copy(c, false));
    return out;
  };
  return { widgets: widgets.map((w) => copy(w, true)), idMap };
}

const ClipboardPayload = z.object({ kind: z.literal('fm1box/widgets'), version: z.literal(1), widgets: z.array(WidgetSchema) });
export function serializeClipboard(widgets: readonly Widget[]): string {
  return JSON.stringify({ kind: 'fm1box/widgets', version: 1, widgets });
}
/** Parse clipboard text; null when it is not an FM1box widget payload. */
export function parseClipboard(text: string): Widget[] | null {
  try {
    const r = ClipboardPayload.safeParse(JSON.parse(text));
    return r.success ? r.data.widgets : null;
  } catch { return null; }
}

/** Replace the top-level widgets `ids` with one group (placed at the topmost member's layer). */
export function groupWidgets(widgets: readonly Widget[], ids: readonly string[], groupId: string, name = 'Group'): { widgets: Widget[]; group: Widget } | null {
  const sel = new Set(ids);
  const members = widgets.filter((w) => sel.has(w.id));
  if (members.length < 1) return null;
  const b = unionRects(members.map(rectOf))!;
  const group: Widget = {
    id: groupId, type: 'group', name, x: b.x, y: b.y, w: b.w, h: b.h, visible: true, locked: false, props: {}, bindings: {},
    children: members.map((m) => ({ ...m, x: m.x - b.x, y: m.y - b.y })),
  };
  const lastIndex = widgets.reduce((acc, w, i) => (sel.has(w.id) ? i : acc), -1);
  const out: Widget[] = [];
  widgets.forEach((w, i) => { if (!sel.has(w.id)) out.push(w); if (i === lastIndex) out.push(group); });
  return { widgets: out, group };
}

/** Replace a top-level group by its children (absolute coordinates, same layer position). */
export function ungroupWidget(widgets: readonly Widget[], groupId: string): { widgets: Widget[]; childIds: string[] } | null {
  const index = widgets.findIndex((w) => w.id === groupId && w.type === 'group');
  if (index < 0) return null;
  const g = widgets[index]!;
  const children = (g.children ?? []).map((c) => ({ ...c, x: c.x + g.x, y: c.y + g.y }));
  return { widgets: [...widgets.slice(0, index), ...children, ...widgets.slice(index + 1)], childIds: children.map((c) => c.id) };
}

// ---------------------------------------------------------------------------------------------
// Hardware focus order (encoder / button traversal — the device has no touchscreen)
// ---------------------------------------------------------------------------------------------

export function isFocusable(w: Widget): boolean {
  if (w.focusIndex != null) return true;
  try { return getWidgetDef(w.type).focusable; } catch { return false; }
}

/**
 * Assign focus indices in reading order (rows top-to-bottom, left-to-right inside a row; or columns).
 * Widgets whose centres are within `tolerance` pixels on the cross axis belong to the same row/column.
 */
export function assignFocusOrder(widgets: readonly Widget[], opts: { mode?: 'rows' | 'columns'; tolerance?: number; only?: (w: Widget) => boolean } = {}): { id: string; focusIndex: number }[] {
  const tol = opts.tolerance ?? 8;
  const pick = opts.only ?? isFocusable;
  const items = flattenWidgets(widgets).filter((f) => f.widget.type !== 'group' && f.widget.visible !== false && pick(f.widget))
    .map((f) => ({ id: f.widget.id, cx: f.abs.x + f.abs.w / 2, cy: f.abs.y + f.abs.h / 2 }));
  const major = (i: { cx: number; cy: number }): number => (opts.mode === 'columns' ? i.cx : i.cy);
  const minor = (i: { cx: number; cy: number }): number => (opts.mode === 'columns' ? i.cy : i.cx);
  items.sort((a, b) => major(a) - major(b) || minor(a) - minor(b) || a.id.localeCompare(b.id));
  const lines: (typeof items)[] = [];
  for (const it of items) {
    const line = lines[lines.length - 1];
    if (line && Math.abs(major(it) - major(line[0]!)) <= tol) line.push(it); else lines.push([it]);
  }
  const out: { id: string; focusIndex: number }[] = [];
  for (const line of lines) {
    line.sort((a, b) => minor(a) - minor(b) || a.id.localeCompare(b.id));
    for (const it of line) out.push({ id: it.id, focusIndex: out.length });
  }
  return out;
}

/** Widget ids in traversal order (by focusIndex, ties by layer order). */
export function focusOrder(widgets: readonly Widget[]): string[] {
  return flattenWidgets(widgets)
    .map((f, i) => ({ f, i }))
    .filter(({ f }) => f.widget.focusIndex != null && f.widget.visible !== false)
    .sort((a, b) => a.f.widget.focusIndex! - b.f.widget.focusIndex! || a.i - b.i)
    .map(({ f }) => f.widget.id);
}

/** Next / previous focus target for an encoder turn. */
export function focusNext(widgets: readonly Widget[], current: string | null, dir: 1 | -1, wrap = true): string | null {
  const order = focusOrder(widgets);
  if (order.length === 0) return null;
  const i = current ? order.indexOf(current) : -1;
  if (i < 0) return dir > 0 ? order[0]! : order[order.length - 1]!;
  const n = i + dir;
  if (n < 0 || n >= order.length) return wrap ? order[(n + order.length) % order.length]! : order[i]!;
  return order[n]!;
}

/** Nearest focus target in a direction (for up/down/left/right buttons); null when there is none. */
export function focusDirectional(widgets: readonly Widget[], current: string, dir: 'up' | 'down' | 'left' | 'right'): string | null {
  const flat = flattenWidgets(widgets).filter((f) => f.widget.focusIndex != null && f.widget.visible !== false);
  const cur = flat.find((f) => f.widget.id === current);
  if (!cur) return null;
  const cx = cur.abs.x + cur.abs.w / 2, cy = cur.abs.y + cur.abs.h / 2;
  let best: { id: string; score: number; fi: number } | null = null;
  for (const f of flat) {
    if (f.widget.id === current) continue;
    const dx = f.abs.x + f.abs.w / 2 - cx, dy = f.abs.y + f.abs.h / 2 - cy;
    const along = dir === 'left' ? -dx : dir === 'right' ? dx : dir === 'up' ? -dy : dy;
    const across = Math.abs(dir === 'left' || dir === 'right' ? dy : dx);
    if (along <= 0 || across > along * 2 + 1) continue;
    const score = along + across * 2;
    const fi = f.widget.focusIndex!;
    if (!best || score < best.score || (score === best.score && fi < best.fi)) best = { id: f.widget.id, score, fi };
  }
  return best?.id ?? null;
}

/**
 * Pointer / keyboard interaction state machine of the screen editor — pure, so it is unit-testable.
 * The React layer feeds pointer events (already converted to screen-pixel coordinates) and executes the
 * returned effects (selection changes, widget rectangle edits with a per-gesture coalesce key, guides).
 */
import type { Widget } from '@fm1box/project-model';
import {
  HANDLE_CURSORS, hitHandle, hitTest, marqueeSelect, normalizeRect, rectOf, resizeRect, scaleChildren, scaleRects, selectionBounds, snapMove, snapResize, unionRects,
  type Guide, type Handle, type Point, type Rect, type ZOrderOp,
} from './geometry';
import { getWidgetDef } from './widgets';

export interface PointerInput {
  /** Screen-pixel coordinates (may be fractional / outside the screen). */
  x: number;
  y: number;
  /** Client coordinates, used for panning only. */
  clientX?: number;
  clientY?: number;
  button?: number;
  shift?: boolean;
  ctrl?: boolean;
  alt?: boolean;
  /** Space bar held (pan). */
  space?: boolean;
}

export interface InteractionContext {
  /** Top-level widgets of the current screen, back to front. */
  widgets: readonly Widget[];
  selection: readonly string[];
  screen: { width: number; height: number };
  /** Device pixels per screen pixel. */
  zoom: number;
  snap: { enabled: boolean; grid: number; threshold?: number };
}

interface Origin { id: string; rect: Rect }

export type InteractionState =
  | { mode: 'idle' }
  | { mode: 'press'; start: Point; hitId: string; gesture: string; collapseOnUp: boolean }
  | { mode: 'move'; start: Point; origin: Origin[]; bounds: Rect; gesture: string }
  | { mode: 'resize'; start: Point; handle: Handle; origin: Origin[]; bounds: Rect; gesture: string; /** groups as they were at pointer-down (children scale from these) */ groups: Widget[] }
  | { mode: 'marquee'; start: Point; base: string[] }
  | { mode: 'pan'; lastX: number; lastY: number };

export type Effect =
  | { type: 'select'; ids: string[] }
  | { type: 'rects'; rects: { id: string; x?: number; y?: number; w?: number; h?: number }[]; label: string; coalesceKey: string }
  | { type: 'guides'; guides: Guide[] }
  | { type: 'marquee'; rect: Rect | null }
  | { type: 'pan'; dx: number; dy: number }
  | { type: 'cursor'; cursor: string };

export interface Step { state: InteractionState; effects: Effect[] }

export const IDLE: InteractionState = { mode: 'idle' };
/** Pointer travel (device pixels) before a press becomes a drag. */
export const DRAG_THRESHOLD = 3;
const HANDLE_TOLERANCE = 5;

const unlocked = (ctx: InteractionContext, ids: readonly string[]): Origin[] =>
  ctx.widgets.filter((w) => ids.includes(w.id) && !w.locked).map((w) => ({ id: w.id, rect: rectOf(w) }));

function handleAt(ctx: InteractionContext, p: PointerInput): { handle: Handle; bounds: Rect } | null {
  const movable = unlocked(ctx, ctx.selection);
  if (movable.length === 0) return null;
  const bounds = unionRects(movable.map((o) => o.rect))!;
  const handle = hitHandle(bounds, p.x, p.y, HANDLE_TOLERANCE / ctx.zoom);
  return handle ? { handle, bounds } : null;
}

/** Cursor to show while hovering (no button pressed). */
export function hoverCursor(ctx: InteractionContext, p: PointerInput): string {
  if (p.space) return 'grab';
  const h = handleAt(ctx, p);
  if (h) return HANDLE_CURSORS[h.handle];
  return hitTest(ctx.widgets, p.x, p.y, { tolerance: 2 / ctx.zoom }) ? 'move' : 'default';
}

export function pointerDown(state: InteractionState, ctx: InteractionContext, p: PointerInput, gesture: string): Step {
  if (state.mode !== 'idle') return { state, effects: [] };
  if (p.button === 1 || p.space) return { state: { mode: 'pan', lastX: p.clientX ?? 0, lastY: p.clientY ?? 0 }, effects: [{ type: 'cursor', cursor: 'grabbing' }] };
  if (p.button != null && p.button !== 0) return { state, effects: [] };
  const start = { x: p.x, y: p.y };
  const h = handleAt(ctx, p);
  if (h) {
    const origin = unlocked(ctx, ctx.selection);
    const groups = ctx.widgets.filter((w) => w.type === 'group' && w.children?.length && origin.some((o) => o.id === w.id));
    return { state: { mode: 'resize', start, handle: h.handle, origin, bounds: h.bounds, gesture, groups }, effects: [{ type: 'cursor', cursor: HANDLE_CURSORS[h.handle] }] };
  }
  const hit = hitTest(ctx.widgets, p.x, p.y, { tolerance: 2 / ctx.zoom });
  const additive = !!(p.shift || p.ctrl);
  if (!hit) {
    return { state: { mode: 'marquee', start, base: additive ? ctx.selection.slice() : [] }, effects: additive ? [] : [{ type: 'select', ids: [] }] };
  }
  const selected = ctx.selection.includes(hit);
  if (additive) {
    const ids = selected ? ctx.selection.filter((id) => id !== hit) : [...ctx.selection, hit];
    // toggling off never starts a drag
    return { state: selected ? IDLE : { mode: 'press', start, hitId: hit, gesture, collapseOnUp: false }, effects: [{ type: 'select', ids }] };
  }
  if (selected) return { state: { mode: 'press', start, hitId: hit, gesture, collapseOnUp: ctx.selection.length > 1 }, effects: [] };
  return { state: { mode: 'press', start, hitId: hit, gesture, collapseOnUp: false }, effects: [{ type: 'select', ids: [hit] }] };
}

function moveStep(state: Extract<InteractionState, { mode: 'move' }>, ctx: InteractionContext, p: PointerInput): Step {
  let dx = Math.round(p.x - state.start.x), dy = Math.round(p.y - state.start.y);
  if (p.shift) { if (Math.abs(dx) >= Math.abs(dy)) dy = 0; else dx = 0; }
  let guides: Guide[] = [];
  if (ctx.snap.enabled && !p.alt) {
    const moving = new Set(state.origin.map((o) => o.id));
    const others = ctx.widgets.filter((w) => !moving.has(w.id) && w.visible !== false).map(rectOf);
    const moved = { ...state.bounds, x: state.bounds.x + dx, y: state.bounds.y + dy };
    const s = snapMove(moved, { grid: ctx.snap.grid, threshold: (ctx.snap.threshold ?? 6) / ctx.zoom, screen: ctx.screen, others });
    if (!(p.shift && dx === 0)) dx += s.dx;
    if (!(p.shift && dy === 0)) dy += s.dy;
    guides = s.guides.filter((g) => !(p.shift && ((g.axis === 'x' && dx === 0) || (g.axis === 'y' && dy === 0))));
  }
  return {
    state,
    effects: [
      { type: 'rects', rects: state.origin.map((o) => ({ id: o.id, x: o.rect.x + dx, y: o.rect.y + dy })), label: 'Move widgets', coalesceKey: `move:${state.gesture}` },
      { type: 'guides', guides },
    ],
  };
}

function resizeStep(state: Extract<InteractionState, { mode: 'resize' }>, ctx: InteractionContext, p: PointerInput): Step {
  const dx = Math.round(p.x - state.start.x), dy = Math.round(p.y - state.start.y);
  let minW = 1, minH = 1;
  const single = state.origin.length === 1 ? ctx.widgets.find((w) => w.id === state.origin[0]!.id) : undefined;
  if (single) { try { const d = getWidgetDef(single.type); minW = d.minSize.w; minH = d.minSize.h; } catch { /* unknown type: 1x1 */ } }
  else { minW = state.origin.length; minH = state.origin.length; }
  let next = resizeRect(state.bounds, state.handle, dx, dy, { minW, minH, keepAspect: !!p.shift, fromCenter: !!p.alt });
  let guides: Guide[] = [];
  if (ctx.snap.enabled && !p.alt && !p.shift) {
    const moving = new Set(state.origin.map((o) => o.id));
    const others = ctx.widgets.filter((w) => !moving.has(w.id) && w.visible !== false).map(rectOf);
    const s = snapResize(next, state.handle, { grid: ctx.snap.grid, threshold: (ctx.snap.threshold ?? 6) / ctx.zoom, screen: ctx.screen, others, minW, minH });
    next = s.rect; guides = s.guides;
  }
  const rects: { id: string; x: number; y: number; w: number; h: number }[] = scaleRects(state.origin, state.bounds, next);
  // resizing a group scales its children (their coordinates are relative to the group)
  for (const r of rects.slice()) {
    const group = state.groups.find((q) => q.id === r.id);
    if (group) rects.push(...scaleChildren(group, r.w, r.h));
  }
  return { state, effects: [{ type: 'rects', rects, label: 'Resize widgets', coalesceKey: `resize:${state.gesture}` }, { type: 'guides', guides }] };
}

export function pointerMove(state: InteractionState, ctx: InteractionContext, p: PointerInput): Step {
  switch (state.mode) {
    case 'idle': return { state, effects: [{ type: 'cursor', cursor: hoverCursor(ctx, p) }] };
    case 'press': {
      const dist = Math.max(Math.abs(p.x - state.start.x), Math.abs(p.y - state.start.y)) * ctx.zoom;
      if (dist < DRAG_THRESHOLD) return { state, effects: [] };
      const origin = unlocked(ctx, ctx.selection.includes(state.hitId) ? ctx.selection : [state.hitId]);
      if (origin.length === 0) return { state: IDLE, effects: [] };
      const move: Extract<InteractionState, { mode: 'move' }> = { mode: 'move', start: state.start, origin, bounds: unionRects(origin.map((o) => o.rect))!, gesture: state.gesture };
      return moveStep(move, ctx, p);
    }
    case 'move': return moveStep(state, ctx, p);
    case 'resize': return resizeStep(state, ctx, p);
    case 'marquee': {
      const rect = normalizeRect(state.start, { x: p.x, y: p.y });
      const hits = marqueeSelect(ctx.widgets, rect, p.alt ? 'contain' : 'intersect');
      return { state, effects: [{ type: 'marquee', rect }, { type: 'select', ids: [...new Set([...state.base, ...hits])] }] };
    }
    case 'pan': {
      const cx = p.clientX ?? 0, cy = p.clientY ?? 0;
      return { state: { mode: 'pan', lastX: cx, lastY: cy }, effects: [{ type: 'pan', dx: cx - state.lastX, dy: cy - state.lastY }] };
    }
  }
}

export function pointerUp(state: InteractionState, ctx: InteractionContext, p: PointerInput): Step {
  const effects: Effect[] = [];
  switch (state.mode) {
    case 'press':
      // plain click on one member of a multi-selection selects just that widget
      if (state.collapseOnUp) effects.push({ type: 'select', ids: [state.hitId] });
      break;
    case 'move': case 'resize': effects.push({ type: 'guides', guides: [] }); break;
    case 'marquee': effects.push({ type: 'marquee', rect: null }); break;
    case 'pan': case 'idle': break;
  }
  effects.push({ type: 'cursor', cursor: hoverCursor(ctx, { ...p, space: false }) });
  return { state: IDLE, effects };
}

// ---------------------------------------------------------------------------------------------
// Keyboard
// ---------------------------------------------------------------------------------------------

export interface KeyInput { key: string; shift?: boolean; ctrl?: boolean; alt?: boolean }
export type KeyAction =
  | { type: 'nudge'; dx: number; dy: number }
  | { type: 'delete' } | { type: 'copy' } | { type: 'cut' } | { type: 'paste' } | { type: 'pasteMesh' } | { type: 'duplicate' } | { type: 'selectAll' }
  | { type: 'group' } | { type: 'ungroup' } | { type: 'deselect' } | { type: 'undo' } | { type: 'redo' }
  | { type: 'zorder'; op: ZOrderOp }
  | { type: 'zoom'; dir: 1 | -1 | 0 };

/** Map a key press to an editor action (null = not handled; let the browser have it). */
export function keyAction(k: KeyInput): KeyAction | null {
  const key = k.key.length === 1 ? k.key.toLowerCase() : k.key;
  const step = k.shift ? 10 : 1;
  if (!k.ctrl) {
    switch (key) {
      case 'ArrowLeft': return { type: 'nudge', dx: -step, dy: 0 };
      case 'ArrowRight': return { type: 'nudge', dx: step, dy: 0 };
      case 'ArrowUp': return { type: 'nudge', dx: 0, dy: -step };
      case 'ArrowDown': return { type: 'nudge', dx: 0, dy: step };
      case 'Delete': case 'Backspace': return { type: 'delete' };
      case 'Escape': return { type: 'deselect' };
      case ']': return { type: 'zorder', op: 'forward' };
      case '[': return { type: 'zorder', op: 'backward' };
      case '}': return { type: 'zorder', op: 'front' };
      case '{': return { type: 'zorder', op: 'back' };
      case '+': case '=': return { type: 'zoom', dir: 1 };
      case '-': return { type: 'zoom', dir: -1 };
      case '0': return { type: 'zoom', dir: 0 };
    }
    return null;
  }
  switch (key) {
    case 'c': return { type: 'copy' };
    case 'x': return { type: 'cut' };
    case 'v': return k.shift ? { type: 'pasteMesh' } : { type: 'paste' };
    case 'd': return { type: 'duplicate' };
    case 'a': return { type: 'selectAll' };
    case 'g': return k.shift ? { type: 'ungroup' } : { type: 'group' };
    case 'z': return k.shift ? { type: 'redo' } : { type: 'undo' };
    case 'y': return { type: 'redo' };
    case ']': return { type: 'zorder', op: 'front' };
    case '[': return { type: 'zorder', op: 'back' };
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// View transform (zoom / pan) helpers
// ---------------------------------------------------------------------------------------------

export interface View { zoom: number; panX: number; panY: number }
export const ZOOM_LEVELS: readonly number[] = [1, 2, 3, 4, 5, 6, 8];

/** Largest integer zoom at which the screen fits the viewport (at least 1). */
export function fitZoom(viewW: number, viewH: number, screenW: number, screenH: number, margin = 16): number {
  const z = Math.floor(Math.min((viewW - margin * 2) / screenW, (viewH - margin * 2) / screenH));
  return Math.max(1, Math.min(8, Number.isFinite(z) ? z : 1));
}
/** Centre the screen in the viewport at `zoom`. */
export function centerView(viewW: number, viewH: number, screenW: number, screenH: number, zoom: number): View {
  return { zoom, panX: Math.round((viewW - screenW * zoom) / 2), panY: Math.round((viewH - screenH * zoom) / 2) };
}
/** Zoom one step in or out, keeping the screen point under (cx, cy) (viewport coordinates) fixed. */
export function zoomAt(view: View, dir: 1 | -1, cx: number, cy: number): View {
  const i = ZOOM_LEVELS.indexOf(view.zoom);
  const cur = i >= 0 ? i : ZOOM_LEVELS.findIndex((z) => z >= view.zoom);
  const next = ZOOM_LEVELS[Math.max(0, Math.min(ZOOM_LEVELS.length - 1, (cur < 0 ? ZOOM_LEVELS.length - 1 : cur) + dir))]!;
  if (next === view.zoom) return view;
  const sx = (cx - view.panX) / view.zoom, sy = (cy - view.panY) / view.zoom;
  return { zoom: next, panX: Math.round(cx - sx * next), panY: Math.round(cy - sy * next) };
}
/** Viewport (CSS px relative to the viewport element) -> screen pixel coordinates. */
export function viewToScreen(view: View, vx: number, vy: number): Point {
  return { x: (vx - view.panX) / view.zoom, y: (vy - view.panY) / view.zoom };
}
export function screenToView(view: View, sx: number, sy: number): Point {
  return { x: view.panX + sx * view.zoom, y: view.panY + sy * view.zoom };
}

export { selectionBounds };

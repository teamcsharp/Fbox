/**
 * @fm1box/canvas/ui — the screen designer panels.
 *
 *   ScreenEditor     centre panel: screen tabs, toolbar and the pixel-accurate canvas
 *   WidgetLibrary    left panel: draggable widget types, saved components, image import
 *   LayersPanel      left panel: z-order, visibility, lock, rename, drag reorder
 *   WidgetInspector  inspector for focus "widget" (generated from the widget prop schemas + bindings)
 *   ScreenInspector  inspector for focus "screen" (settings, cost, validation, focus order, display facts)
 *
 * The canvas is painted imperatively by EditorController: pointer events are coalesced per animation
 * frame, run through the pure state machine in interaction.ts, applied with a per-gesture coalesce key
 * (one drag = one undo step) and re-rasterized inside a dirty rectangle. No React state changes per
 * pointer move.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type DragEvent as ReactDragEvent, type ReactNode, type RefObject } from 'react';
import {
  Activity, AlignCenterHorizontal, AlignCenterVertical, AlignEndHorizontal, AlignEndVertical, AlignHorizontalSpaceAround, AlignStartHorizontal,
  AlignStartVertical, AlignVerticalSpaceAround, AudioWaveform, Box, BringToFront, ChartNoAxesColumn, Circle, Component as ComponentIcon, Copy, Eye, EyeOff,
  FileUp, Gauge, Grid2x2, Grid3x3, Group as GroupIcon, Image as ImageIcon, Link, List as ListIcon, ListOrdered, Lock, LockOpen, Magnet, Maximize, Minus,
  PenTool, Piano, Shapes, Play, Plus, Rows3, SendToBack, SlidersVertical, Spline, Square, Star, Table, Trash2, Type, Ungroup, Unlink, X, ZoomIn, ZoomOut,
  ArrowBigUp, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, CircleDot, Gamepad2, RotateCcw, RotateCw, Undo2,
} from 'lucide-react';
import { cmd, getHardwareProfile, getIn, newId, type Binding, type Command, type Project, type Screen, type Widget, type WidgetType } from '@fm1box/project-model';
import {
  applyCommand, Badge, Button, callTool, Checkbox, ConfidenceBadge, cx, EmptyState, Field, getProject, IconButton, isEditableTarget, NumberInput,
  openContextMenu, registerInspector, registerPanels, Section, Select, TextInput, toast, usePanelVisible, useProjectSelector, useSelection,
  type MenuItem, type SelectionState, type SelectOption,
} from '@fm1box/editor/ui';
import {
  ALIGN_MODES, mesh2dFitSize, mesh2dPropsFromPayload, parseMesh2dItems, type Mesh2dPayload, ASSET_OPTIONS_SETTING, bindableProps, canvasCmd, centerView, checkBindingRef, compileScreen, createWidget, DEFAULT_BAND_ROWS, deviceRefs,
  estimateScreenCost, findWidget, fitZoom, flattenWidgets, FONT_IDS, getWidgetDef, handlePoints, HANDLES, hitTest, IDLE, keyAction, listWidgetDefs, parseClipboard,
  pointerDown, pointerMove, pointerUp, quantizeHex, rasterFromWire, rasterize, rectOf, scaleChildren, screenGeometry, screenToView, selectionBounds,
  serializeClipboard, toRGBA, unionRects, validateScreen, viewToScreen, ZOOM_LEVELS, zoomAt,
  focusOrder, navPosition, navStart, navStep, navValueOf, previewRender, sourceRange,
  type AlignMode, type NavInput, type NavState, type FieldDesc, type Finding, type Guide, type Handle, type InteractionContext, type InteractionState, type PointerInput, type RasterImage,
  type Rect, type ScreenCost, type ScreenGeometry, type SourceValues, type Step, type View, type WireImage, type ZOrderOp,
} from './index';
import { subscribeLiveValues, type LiveSourceValues, type LiveUpdate } from '@fm1box/twin/live';

// ---------------------------------------------------------------------------------------------
// Pure helpers (unit-tested)
// ---------------------------------------------------------------------------------------------

export const WIDGET_MIME = 'application/x-fm1box-widget';
const LAYER_MIME = 'application/x-fm1box-layer';

/** Tooltip of the toolbar's "Live" toggle. */
export const LIVE_TOOLTIP = 'Live: bound widgets show the values the FM-1 Twin receives right now (MIDI CC, notes, pitch bend, program from the virtual keyboard, routed MIDI inputs and the emulator; instrument parameters of a running simulation). Preview only: the project is never changed.';

/**
 * Live-mode subscription of one canvas: subscribed to the Twin's live values only while wanted, it keeps the
 * latest batched update (at most 60 per second, none while idle) and calls `onUpdate` for each one.
 */
export class LiveFeed {
  /** The latest update while subscribed, else null. */
  latest: LiveUpdate | null = null;
  private off: (() => void) | null = null;
  constructor(private readonly onUpdate: () => void, private readonly subscribe: typeof subscribeLiveValues = subscribeLiveValues) {}
  /** Subscribe or unsubscribe. Returns what changed: 'started', 'stopped' or null. */
  set(want: boolean): 'started' | 'stopped' | null {
    if (want && !this.off) {
      this.off = this.subscribe((u) => { this.latest = u; this.onUpdate(); }, { maxHz: 60 });
      return 'started';
    }
    if (!want && this.off) {
      this.off();
      this.off = null;
      this.latest = null;
      return 'stopped';
    }
    return null;
  }
  /** True while subscribed. */
  get active(): boolean { return this.off !== null; }
}

/**
 * Values to render in live mode: the Twin's live values, with any navigation-preview values on top (per
 * source and ref). Returns new objects; neither input is modified.
 */
export function liveRenderValues(live: LiveSourceValues, preview?: SourceValues): SourceValues {
  const out: SourceValues = { midi: { ...live.midi }, param: { ...live.param } };
  for (const [source, refs] of Object.entries(preview ?? {}) as [keyof SourceValues, SourceValues[keyof SourceValues]][]) {
    if (refs) out[source] = { ...(out[source] ?? {}), ...refs };
  }
  return out;
}

/**
 * Screen-pixel rectangle that must be re-rasterized to go from `prev` to `next`: the union of the old
 * and new bounds of every top-level widget that changed (plus a small margin), the whole screen when
 * the background or the layer order changed, or null when nothing visible changed.
 */
export function dirtyRectFor(prev: Screen | null | undefined, next: Screen, size: { width: number; height: number }, margin = 2): Rect | null {
  const full: Rect = { x: 0, y: 0, w: size.width, h: size.height };
  if (!prev || prev.background !== next.background) return full;
  if (prev === next || prev.widgets === next.widgets) return null;
  const before = new Map(prev.widgets.map((w) => [w.id, w]));
  const rects: Rect[] = [];
  const commonNext: string[] = [];
  for (const w of next.widgets) {
    const b = before.get(w.id);
    if (!b) { rects.push(rectOf(w)); continue; }
    commonNext.push(w.id);
    if (b !== w) rects.push(rectOf(b), rectOf(w));
  }
  const after = new Set(next.widgets.map((w) => w.id));
  const commonPrev: string[] = [];
  for (const w of prev.widgets) { if (after.has(w.id)) commonPrev.push(w.id); else rects.push(rectOf(w)); }
  for (let i = 0; i < commonPrev.length; i++) if (commonPrev[i] !== commonNext[i]) return full;
  const u = unionRects(rects);
  if (!u) return null;
  const x0 = Math.max(0, Math.floor(u.x) - margin), y0 = Math.max(0, Math.floor(u.y) - margin);
  const x1 = Math.min(size.width, Math.ceil(u.x + u.w) + margin), y1 = Math.min(size.height, Math.ceil(u.y + u.h) + margin);
  return x1 > x0 && y1 > y0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
}

/** Resize-handle squares (viewport CSS pixels) for selection bounds given in screen pixels. */
export function handleBoxes(bounds: Rect, view: View, size = 7): { handle: Handle; x: number; y: number; size: number }[] {
  const pts = handlePoints(bounds);
  return HANDLES.map((handle) => {
    const p = screenToView(view, pts[handle].x, pts[handle].y);
    return { handle, x: Math.round(p.x - size / 2), y: Math.round(p.y - size / 2), size };
  });
}

/** Screen rows where a new band starts (excluding row 0). */
export function bandLines(height: number, bandRows: number): number[] {
  const out: number[] = [];
  if (bandRows < 1) return out;
  for (let y = bandRows; y < height; y += bandRows) out.push(y);
  return out;
}

export interface LayerRow { id: string; name: string; type: string; depth: number; visible: boolean; locked: boolean; focusIndex?: number; parentId: string | null; index: number }

/** Layer list rows, top-most layer first; group children follow their group, indented. */
export function layerRows(widgets: readonly Widget[]): LayerRow[] {
  const out: LayerRow[] = [];
  const walk = (list: readonly Widget[], depth: number, parentId: string | null): void => {
    for (let i = list.length - 1; i >= 0; i--) {
      const w = list[i]!;
      out.push({ id: w.id, name: w.name, type: w.type, depth, visible: w.visible !== false, locked: !!w.locked, focusIndex: w.focusIndex, parentId, index: i });
      if (w.children) walk(w.children, depth + 1, w.id);
    }
  };
  walk(widgets, 0, null);
  return out;
}

/** String that changes only when something the layer list shows changes (not on moves / prop edits). */
export function layerSignature(widgets: readonly Widget[]): string {
  return layerRows(widgets).map((r) => `${r.id}\u0001${r.name}\u0001${r.type}\u0001${r.depth}${r.visible ? 'v' : '-'}${r.locked ? 'l' : '-'}\u0001${r.focusIndex ?? ''}`).join('\u0002');
}

/** Every graph parameter as a binding ref, labelled with the instrument that uses the graph. */
export function paramRefOptions(project: Project): SelectOption[] {
  const out: SelectOption[] = [];
  for (const g of Object.values(project.graphs)) {
    const inst = Object.values(project.instruments).find((i) => i.graphId === g.id);
    for (const p of g.params) out.push({ value: `${g.id}.${p.id}`, label: `${inst ? inst.name : g.name} / ${p.name} (${g.id}.${p.id})` });
  }
  return out;
}

export function midiRefOptions(): SelectOption[] {
  const out: SelectOption[] = ['note', 'velocity', 'pitchbend', 'aftertouch', 'program', 'gate'].map((v) => ({ value: v, label: v }));
  for (let i = 0; i < 128; i++) out.push({ value: `cc:${i}`, label: `CC ${i}` });
  return out;
}

/** Decode a library drag payload; null when it is not one of ours. */
export function parseDropPayload(text: string): { type: WidgetType } | { componentId: string } | null {
  try {
    const v = JSON.parse(text) as { type?: unknown; componentId?: unknown };
    if (typeof v.componentId === 'string' && v.componentId) return { componentId: v.componentId };
    if (typeof v.type === 'string') { getWidgetDef(v.type); return { type: v.type as WidgetType }; }
  } catch { /* not ours */ }
  return null;
}

/**
 * Keyboard stand-ins for the virtual hardware while the navigation preview is on (KeyboardEvent.code):
 * arrows = direction buttons, Enter = push, Escape / Backspace = back, Comma / Period = encoder turn
 * left / right (Shift held = coarse step). Null for every other key.
 */
export function navKeyInput(code: string): NavInput | null {
  switch (code) {
    case 'ArrowUp': return { type: 'button', dir: 'up' };
    case 'ArrowDown': return { type: 'button', dir: 'down' };
    case 'ArrowLeft': return { type: 'button', dir: 'left' };
    case 'ArrowRight': return { type: 'button', dir: 'right' };
    case 'Enter': case 'NumpadEnter': return { type: 'push' };
    case 'Escape': case 'Backspace': return { type: 'back' };
    case 'Comma': return { type: 'encoder', dir: -1 };
    case 'Period': return { type: 'encoder', dir: 1 };
    default: return null;
  }
}

/** Top-left position that centres a w x h box on `point`, snapped to the grid and kept on screen. */
export function dropPosition(size: { w: number; h: number }, point: { x: number; y: number }, grid: number, screen: { width: number; height: number }): { x: number; y: number } {
  const g = grid > 1 ? grid : 1;
  const snap = (v: number): number => Math.round(v / g) * g;
  const x = snap(point.x - size.w / 2), y = snap(point.y - size.h / 2);
  return { x: Math.max(0, Math.min(Math.max(0, screen.width - size.w), x)), y: Math.max(0, Math.min(Math.max(0, screen.height - size.h), y)) };
}

function uniqueName(base: string, taken: Iterable<string>): string {
  const names = new Set(taken);
  if (!names.has(base)) return base;
  for (let i = 2; ; i++) if (!names.has(`${base} ${i}`)) return `${base} ${i}`;
}

const sameValue = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);

/**
 * applyCommand that drops no-op edits: a command made only of `set` ops whose values are already in the
 * project is not applied (text fields can commit twice on Enter + blur; that must not add undo steps).
 */
function commit(command: Command): void {
  const p = getProject();
  if (!p) return;
  if (command.ops.length > 0 && command.ops.every((op) => op.op === 'set')) {
    const ops = command.ops.filter((op) => op.op !== 'set' || !sameValue(getIn(p, op.path), op.value));
    if (ops.length === 0) return;
    applyCommand(ops.length === command.ops.length ? command : { ...command, ops });
    return;
  }
  applyCommand(command);
}

type RectPatch = { id: string; x?: number; y?: number; w?: number; h?: number };
function rectPatch(id: string, key: 'x' | 'y' | 'w' | 'h', value: number): RectPatch {
  return key === 'x' ? { id, x: value } : key === 'y' ? { id, y: value } : key === 'w' ? { id, w: value } : { id, h: value };
}

const sameIds = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((v, i) => v === b[i]);

// ---------------------------------------------------------------------------------------------
// Editor view settings (shared by toolbar and canvas; changes are rare, never per pointer move)
// ---------------------------------------------------------------------------------------------

/**
 * View settings of the screen editor. `simulate` animates bound properties; `live` renders bound widgets from
 * the Twin's live values (@fm1box/twin/live). Both are previews only and are mutually exclusive.
 */
export interface CanvasUiState { snap: boolean; grid: number; showBands: boolean; pixelGrid: boolean; simulate: boolean; live: boolean; showFocus: boolean; zoom: number }
let uiState: CanvasUiState = { snap: true, grid: 2, showBands: false, pixelGrid: true, simulate: false, live: false, showFocus: false, zoom: 2 };
const uiListeners = new Set<() => void>();
export function getCanvasUi(): CanvasUiState { return uiState; }
export function setCanvasUi(patch: Partial<CanvasUiState>): void {
  uiState = { ...uiState, ...patch };
  for (const l of uiListeners) l();
}
const subscribeUi = (cb: () => void): (() => void) => { uiListeners.add(cb); return () => uiListeners.delete(cb); };
function useCanvasUi(): CanvasUiState {
  return useSyncExternalStore(subscribeUi, getCanvasUi, getCanvasUi);
}

// ---------------------------------------------------------------------------------------------
// Canvas gesture flag: while a drag is moving / resizing widgets every animation frame commits an edit.
// Panels that mirror the edited screen (the inspector) hold their snapshot until the gesture ends, so a
// drag costs no React render per pointer move; they render once when it starts and once when it ends.
// ---------------------------------------------------------------------------------------------

let gestureActive = false;
const gestureListeners = new Set<() => void>();
function setGestureActive(on: boolean): void {
  if (gestureActive === on) return;
  gestureActive = on;
  for (const l of gestureListeners) l();
}
const subscribeGesture = (cb: () => void): (() => void) => { gestureListeners.add(cb); return () => gestureListeners.delete(cb); };
/** True while a canvas drag is moving or resizing widgets (panels may defer their updates until it ends). */
export function isCanvasGestureActive(): boolean { return gestureActive; }

// ---------------------------------------------------------------------------------------------
// Hardware navigation preview (virtual encoder / buttons / Shift; preview-only values, never saved)
// ---------------------------------------------------------------------------------------------

/** State of the navigation preview: on/off, the Shift latch and the pure navigation state of one screen. */
export interface NavPreviewState extends NavState { on: boolean; shift: boolean; screenId: string | null }
const NAV_OFF: NavPreviewState = { on: false, shift: false, screenId: null, focusId: null, editing: false, values: {} };
let navPreview: NavPreviewState = NAV_OFF;
const navListeners = new Set<() => void>();
/** Current navigation preview state (read by the canvas controller and the control strip). */
export function getNavPreview(): NavPreviewState { return navPreview; }
function setNavPreview(next: NavPreviewState): void {
  navPreview = next;
  for (const l of navListeners) l();
}
const subscribeNav = (cb: () => void): (() => void) => { navListeners.add(cb); return () => navListeners.delete(cb); };
function useNavPreview(): NavPreviewState { return useSyncExternalStore(subscribeNav, getNavPreview, getNavPreview); }

/**
 * Switch the hardware navigation preview on or off for the current screen. Turning it on focuses the first
 * widget of the focus order; turning it off drops the previewed values (the project is never changed).
 */
export function toggleNavPreview(on = !navPreview.on): void {
  if (!on) { setNavPreview(NAV_OFF); return; }
  const p = getProject();
  const sid = currentScreenId(p);
  const screen = sid ? p!.screens[sid] : undefined;
  setNavPreview({ ...NAV_OFF, on: true, screenId: sid, ...(screen ? navStart(screen.widgets) : {}) });
}
/** Latch or release the virtual Shift modifier of the navigation preview. */
export function setNavShift(shift: boolean): void { if (navPreview.on) setNavPreview({ ...navPreview, shift }); }
/** Feed one virtual hardware input to the navigation preview (`shift` adds to the latched Shift modifier). */
export function navPreviewInput(input: NavInput, shift = false): void {
  if (!navPreview.on) return;
  const p = getProject();
  const sid = currentScreenId(p);
  const screen = sid ? p!.screens[sid] : undefined;
  if (!p || !sid || !screen) return;
  const base: NavPreviewState = navPreview.screenId === sid ? navPreview : { ...navPreview, screenId: sid, ...navStart(screen.widgets) };
  const next = navStep(base, screen.widgets, input, { shift: shift || base.shift, project: p });
  setNavPreview({ ...base, ...next });
}

/** Selection hook whose server snapshot is the live state (zustand's default SSR snapshot is the initial state). */
function useSel<T>(selector: (s: SelectionState) => T): T {
  return useSyncExternalStore(useSelection.subscribe, () => selector(useSelection.getState()), () => selector(useSelection.getState()));
}

function currentScreenId(p: Project | null): string | null {
  if (!p) return null;
  const s = useSelection.getState().screenId;
  if (s && p.screens[s]) return s;
  return p.screenOrder.find((id) => p.screens[id]) ?? null;
}
function useCurrentScreenId(): string | null {
  const sel = useSel((s) => s.screenId);
  const order = useProjectSelector((p) => p.screenOrder, EMPTY_IDS);
  const exists = useProjectSelector((p) => (sel ? !!p.screens[sel] : false), false);
  const firstExisting = useProjectSelector((p) => p.screenOrder.find((id) => p.screens[id]) ?? null, null);
  void order;
  return sel && exists ? sel : firstExisting;
}
const EMPTY_IDS: string[] = [];

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

// ---------------------------------------------------------------------------------------------
// Image assets (converted in the main process, cached here)
// ---------------------------------------------------------------------------------------------

const assetCache = new Map<string, { key: string; img: RasterImage | null }>();
const assetPending = new Set<string>();
let assetVersion = 0;
const assetListeners = new Set<() => void>();
const subscribeAssets = (cb: () => void): (() => void) => { assetListeners.add(cb); return () => assetListeners.delete(cb); };
const EMPTY_ASSETS: Project['assets'] = {};

function assetKey(a: Project['assets'][string], options: unknown): string {
  return `${a.id}:${a.sha256 ?? ''}:${a.bytes}:${a.frames ?? 1}:${a.path}:${JSON.stringify((options as Record<string, unknown> | undefined)?.[a.id] ?? null)}`;
}

/** Decoded image assets of the open project, by asset id. The object identity is stable until an asset changes. */
function useScreenAssets(): Record<string, RasterImage> {
  const assets = useProjectSelector((p) => p.assets, EMPTY_ASSETS);
  const options = useProjectSelector((p) => p.settings[ASSET_OPTIONS_SETTING], undefined as unknown);
  const version = useSyncExternalStore(subscribeAssets, () => assetVersion, () => assetVersion);
  useEffect(() => {
    for (const a of Object.values(assets)) {
      if (a.kind !== 'image' && a.kind !== 'icon' && a.kind !== 'sprite') continue;
      const key = assetKey(a, options);
      if (assetCache.get(a.id)?.key === key || assetPending.has(key)) continue;
      assetPending.add(key);
      callTool<WireImage & { id?: string }>('screen.assetData', { assetId: a.id })
        .then((wire) => { assetCache.set(a.id, { key, img: rasterFromWire(wire) }); })
        .catch((err: unknown) => {
          // the compiler draws a placeholder for missing images; keep the failure so we do not retry in a loop
          assetCache.set(a.id, { key, img: null });
          console.warn(`screen.assetData failed for "${a.id}":`, err instanceof Error ? err.message : err);
        })
        .finally(() => { assetPending.delete(key); assetVersion++; for (const l of assetListeners) l(); });
    }
  }, [assets, options]);
  return useMemo(() => {
    const out: Record<string, RasterImage> = {};
    for (const a of Object.values(assets)) {
      const hit = assetCache.get(a.id);
      if (hit && hit.img && hit.key === assetKey(a, options)) out[a.id] = hit.img;
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assets, options, version]);
}

// ---------------------------------------------------------------------------------------------
// Editing actions (toolbar, context menu, keyboard, layers) — everything goes through applyCommand
// ---------------------------------------------------------------------------------------------

let clipboardText: string | null = null;
/** Pastes since the last copy: each paste lands one step further so repeated pastes do not stack exactly. */
let pasteCount = 0;
/** When this editor last copied widgets (ms since 1970). */
let copiedAt = 0;
/** Modification time of Blender's Ctrl+C copy buffer, refreshed whenever the fBox window gains focus. */
let blenderCopyMs = 0;

/**
 * Refresh `blenderCopyMs` from the `blender.copyBufferInfo` tool (a file stat; Blender is not started).
 * Called on window focus so that coming back from Blender and pressing Ctrl+V pastes Blender's copy.
 *
 * @returns A promise that settles when the time is known (errors are ignored: no Blender integration).
 */
export function refreshBlenderCopyTime(): Promise<void> {
  return callTool<{ modifiedMs: number } | null>('blender.copyBufferInfo', {})
    .then((r) => { blenderCopyMs = r?.modifiedMs ?? 0; })
    .catch(() => undefined);
}
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('focus', () => { void refreshBlenderCopyTime(); });
}

/**
 * Turn pasted meshes into widgets: items with a `placement` (copied as a layout) keep their screen
 * rectangle; others are centred and fitted into half the screen.
 *
 * @param items Parsed mesh payloads.
 * @param geo Screen size.
 * @returns New widgets (ids are replaced again by the paste command).
 */
function meshWidgets(items: readonly Mesh2dPayload[], geo: { width: number; height: number }): Widget[] {
  return items.map((it) => {
    const size = it.placement ? { w: Math.max(1, Math.round(it.placement.w)), h: Math.max(1, Math.round(it.placement.h)) } : mesh2dFitSize(it, Math.floor(geo.width / 2), Math.floor(geo.height / 2));
    const x = it.placement ? Math.round(it.placement.x) : Math.round((geo.width - size.w) / 2);
    const y = it.placement ? Math.round(it.placement.y) : Math.round((geo.height - size.h) / 2);
    return createWidget('mesh2d', { id: newId('w'), name: it.name, x, y, w: size.w, h: size.h, props: mesh2dPropsFromPayload(it) });
  });
}

interface ActionCtx { p: Project; sid: string; screen: Screen; ids: string[]; topIds: string[] }
function actionCtx(): ActionCtx | null {
  const p = getProject();
  const sid = currentScreenId(p);
  if (!p || !sid) return null;
  const screen = p.screens[sid]!;
  const all = new Set(flattenWidgets(screen.widgets).map((f) => f.widget.id));
  const ids = useSelection.getState().widgetIds.filter((id) => all.has(id));
  const top = new Set(screen.widgets.map((w) => w.id));
  return { p, sid, screen, ids, topIds: ids.filter((id) => top.has(id)) };
}
function run(label: string, fn: () => void): void {
  try { fn(); } catch (err) { toast(`${label} failed`, { kind: 'error', detail: err instanceof Error ? err.message : String(err) }); }
}
const select = (ids: string[]): void => useSelection.getState().selectWidgets(ids);

/**
 * Editing actions of the screen editor (toolbar, context menu, keyboard and layer list call these). Each one
 * acts on the current screen and widget selection and applies one undoable command.
 */
export const canvasActions = {
  deleteSelection(): void {
    const c = actionCtx();
    if (!c || c.ids.length === 0) return;
    // a selected child of a selected group is removed with its group
    const flat = flattenWidgets(c.screen.widgets);
    const sel = new Set(c.ids);
    const ids = c.ids.filter((id) => { let f = flat.find((q) => q.widget.id === id); while (f && f.parentId) { if (sel.has(f.parentId)) return false; f = flat.find((q) => q.widget.id === f!.parentId); } return true; });
    run('Delete', () => { commit(cmd.removeWidgets(c.p, c.sid, ids)); select([]); });
  },
  copy(): boolean {
    const c = actionCtx();
    if (!c || c.topIds.length === 0) return false;
    clipboardText = serializeClipboard(c.screen.widgets.filter((w) => c.topIds.includes(w.id)));
    pasteCount = 0;
    copiedAt = Date.now();
    try { void navigator.clipboard?.writeText(clipboardText).catch(() => undefined); } catch { /* clipboard access is best effort */ }
    return true;
  },
  cut(): void { if (canvasActions.copy()) canvasActions.deleteSelection(); },
  /**
   * Paste (Ctrl+V). Order: Blender's Ctrl+C copy buffer when it is newer than this editor's last copy
   * (see refreshBlenderCopyTime); otherwise fBox widgets copied here; otherwise the system clipboard
   * (fBox widgets, or an `fbox/mesh2d` / `fbox/mesh2d-set` payload from the Blender add-on); and as a last
   * resort Blender's copy buffer.
   */
  paste(): void {
    const apply = (text: string | null): boolean => {
      const widgets = text ? parseClipboard(text) : null;
      const c = actionCtx();
      if (!widgets || widgets.length === 0 || !c) return false;
      run('Paste', () => { const step = 8 * ++pasteCount; const r = canvasCmd.paste(c.p, c.sid, widgets, newId, { dx: step, dy: step }); commit(r.command); select(r.ids); });
      return true;
    };
    if (blenderCopyMs > copiedAt && blenderCopyMs > 0) { canvasActions.pasteFromBlender(); return; }
    if (apply(clipboardText)) return;
    try {
      void navigator.clipboard?.readText()
        .then((t) => { if (!apply(t) && !canvasActions.pasteMesh(t)) canvasActions.pasteFromBlender({ quiet: true }); })
        .catch(() => canvasActions.pasteFromBlender({ quiet: true }));
    } catch { /* best effort */ }
  },
  /**
   * Create `mesh2d` widgets from an `fbox/mesh2d` or `fbox/mesh2d-set` payload text (the Blender add-on's
   * "Copy as fBox 2D mesh"). Layout items keep their screen placement; one paste is one undo step.
   *
   * @param text Payload text.
   * @returns true when the text was a mesh payload and widgets were added.
   */
  pasteMesh(text: string | null | undefined): boolean {
    const items = parseMesh2dItems(text);
    const c = actionCtx();
    if (!items || !c) return false;
    run('Paste mesh', () => {
      const r = canvasCmd.paste(c.p, c.sid, meshWidgets(items, screenGeometry(c.p)), newId, { dx: 0, dy: 0 });
      commit(r.command);
      select(r.ids);
      const v = items.reduce((n, i) => n + i.vertices.length, 0), t = items.reduce((n, i) => n + i.tris.length, 0);
      toast(`Pasted ${items.length === 1 ? `mesh "${items[0]!.name}"` : `${items.length} meshes`}`, { kind: 'ok', detail: `${v} vertices, ${t} filled triangles. Bind channel values a1–a4 to animate; give a mesh a focus index to make it a control.` });
    });
    return true;
  },
  /**
   * Paste from Blender (Ctrl+Shift+V): a mesh payload on the system clipboard, else the objects last
   * copied with Ctrl+C in Blender, read through `blender.readCopyBuffer` (selected objects only,
   * modifiers applied, boolean cutters left out, layout fitted into the screen).
   *
   * @param opts.quiet Do not report "nothing to paste" (used as Ctrl+V's last resort).
   */
  pasteFromBlender(opts: { quiet?: boolean } = {}): void {
    const c = actionCtx();
    if (!c) return;
    const geo = screenGeometry(c.p);
    const fromCopyBuffer = (): void => {
      if (!opts.quiet) toast('Reading Blender\'s copy…', { kind: 'info', detail: 'Selected objects with modifiers applied; cutters are left out.' });
      callTool<{ payload: unknown; info?: { kept?: string[]; skipped?: string[] } }>('blender.readCopyBuffer', { width: geo.width, height: geo.height })
        .then((r) => {
          if (!canvasActions.pasteMesh(JSON.stringify(r.payload))) { toast('Blender\'s copy holds no usable geometry', { kind: 'error' }); return; }
          blenderCopyMs = 0;
          copiedAt = Date.now();
          if (r.info?.skipped?.length) toast(`Left out ${r.info.skipped.length} unselected object(s)`, { kind: 'info', detail: r.info.skipped.join(', ') });
        })
        .catch((err: unknown) => { if (!opts.quiet) toast('Paste from Blender failed', { kind: 'error', detail: err instanceof Error ? err.message : String(err) }); });
    };
    try {
      const read = navigator.clipboard?.readText();
      if (!read) { fromCopyBuffer(); return; }
      void read.then((t) => { if (!canvasActions.pasteMesh(t)) fromCopyBuffer(); }).catch(fromCopyBuffer);
    } catch { fromCopyBuffer(); }
  },
  duplicate(): void {
    const c = actionCtx();
    if (!c || c.topIds.length === 0) return;
    run('Duplicate', () => { const r = canvasCmd.duplicate(c.p, c.sid, c.topIds, newId); commit(r.command); select(r.ids); });
  },
  selectAll(): void {
    const c = actionCtx();
    if (c) select(c.screen.widgets.filter((w) => w.visible !== false && !w.locked).map((w) => w.id));
  },
  group(): void {
    const c = actionCtx();
    if (!c || c.topIds.length === 0) return;
    run('Group', () => { const id = newId('w'); commit(canvasCmd.group(c.p, c.sid, c.topIds, id, uniqueName('Group', flattenWidgets(c.screen.widgets).map((f) => f.widget.name)))); select([id]); });
  },
  ungroup(): void {
    const c = actionCtx();
    if (!c) return;
    const groups = c.screen.widgets.filter((w) => c.topIds.includes(w.id) && w.type === 'group').map((w) => w.id);
    const out: string[] = [];
    run('Ungroup', () => {
      for (const g of groups) { const p = getProject(); if (!p) break; const r = canvasCmd.ungroup(p, c.sid, g); commit(r.command); out.push(...r.childIds); }
      if (out.length) select(out);
    });
  },
  zOrder(op: ZOrderOp): void {
    const c = actionCtx();
    if (c && c.topIds.length) run('Reorder', () => commit(canvasCmd.zOrder(c.p, c.sid, c.topIds, op)));
  },
  align(mode: AlignMode): void {
    const c = actionCtx();
    if (!c || c.topIds.length === 0) return;
    const g = screenGeometry(c.p);
    run('Align', () => commit(canvasCmd.align(c.p, c.sid, c.topIds, mode, c.topIds.length === 1 ? { x: 0, y: 0, w: g.width, h: g.height } : undefined)));
  },
  distribute(axis: 'h' | 'v'): void {
    const c = actionCtx();
    if (c && c.topIds.length >= 3) run('Distribute', () => commit(canvasCmd.distribute(c.p, c.sid, c.topIds, axis)));
  },
  /** Move the selected widgets by (dx, dy) pixels; calls sharing a coalesce key form one undo step (a held arrow key). */
  nudge(dx: number, dy: number, coalesceKey?: string): void {
    const c = actionCtx();
    // nested selections (a widget entered inside a group) nudge too, relative to their group
    if (c && c.ids.length) run('Nudge', () => commit(canvasCmd.nudge(c.p, c.sid, c.ids, dx, dy, coalesceKey)));
  },
  setFlag(flag: 'visible' | 'locked', value?: boolean): void {
    const c = actionCtx();
    if (!c || c.ids.length === 0) return;
    const flat = flattenWidgets(c.screen.widgets);
    const first = flat.find((f) => f.widget.id === c.ids[0])!.widget;
    const next = value ?? (flag === 'visible' ? first.visible === false : !first.locked);
    run('Edit', () => { for (const id of c.ids) { const p = getProject(); if (p) commit(cmd.updateWidget(p, c.sid, id, flag === 'visible' ? { visible: next } : { locked: next }, `flag:${flag}:${c.ids.join(',')}`)); } });
  },
  saveAsComponent(): void {
    const c = actionCtx();
    if (!c || c.topIds.length === 0) return;
    const first = c.screen.widgets.find((w) => w.id === c.topIds[0])!;
    const name = uniqueName(c.topIds.length === 1 ? first.name : 'Component', Object.values(c.p.components).map((k) => k.name));
    run('Save component', () => { commit(canvasCmd.saveComponent(c.p, c.sid, c.topIds, newId('cmp'), name, newId)); toast(`Saved component "${name}"`, { kind: 'ok' }); });
  },
  autoFocus(mode: 'rows' | 'columns'): void {
    const c = actionCtx();
    if (c) run('Focus order', () => commit(canvasCmd.autoFocusOrder(c.p, c.sid, mode)));
  },
  clearFocus(): void {
    const c = actionCtx();
    if (c) run('Focus order', () => commit(canvasCmd.setFocusOrder(c.p, c.sid, null)));
  },
  /** Add a widget (or component instance) centred on a screen pixel; defaults to the screen centre. */
  addAt(payload: { type: WidgetType } | { componentId: string }, point?: { x: number; y: number }): void {
    const p = getProject();
    const sid = currentScreenId(p);
    if (!p || !sid) { toast('Add a screen first', { kind: 'warn' }); return; }
    run('Add widget', () => {
      const g = screenGeometry(p);
      const ui = getCanvasUi();
      const at = point ?? { x: g.width / 2, y: g.height / 2 };
      const grid = ui.snap ? ui.grid : 1;
      if ('componentId' in payload) {
        const comp = p.components[payload.componentId];
        if (!comp) throw new Error(`Component "${payload.componentId}" not found`);
        const pos = dropPosition({ w: comp.root.w, h: comp.root.h }, at, grid, g);
        const r = canvasCmd.instantiateComponent(p, sid, payload.componentId, pos.x, pos.y, newId);
        commit(r.command); select([r.id]);
        return;
      }
      const def = getWidgetDef(payload.type);
      const pos = dropPosition(def.defaultSize, at, grid, g);
      const names = flattenWidgets(p.screens[sid]!.widgets).map((f) => f.widget.name);
      const w = createWidget(payload.type, { id: newId('w'), x: pos.x, y: pos.y, name: uniqueName(def.label, names) });
      commit(cmd.addWidget(p, sid, w)); select([w.id]);
    });
  },
};

function contextMenuItems(): MenuItem[] {
  const c = actionCtx();
  const n = c?.topIds.length ?? 0;
  const any = (c?.ids.length ?? 0) > 0;
  const hasGroup = !!c && c.screen.widgets.some((w) => c.topIds.includes(w.id) && w.type === 'group');
  const first = c && c.ids[0] ? findWidget(c.screen.widgets, c.ids[0])?.widget : undefined;
  return [
    { label: 'Cut', shortcut: 'Ctrl+X', disabled: n === 0, onSelect: canvasActions.cut },
    { label: 'Copy', shortcut: 'Ctrl+C', disabled: n === 0, onSelect: () => { canvasActions.copy(); } },
    { label: 'Paste', shortcut: 'Ctrl+V', onSelect: canvasActions.paste },
    { label: 'Paste from Blender', shortcut: 'Ctrl+Shift+V', onSelect: () => canvasActions.pasteFromBlender() },
    { label: 'Duplicate', shortcut: 'Ctrl+D', disabled: n === 0, onSelect: canvasActions.duplicate },
    { label: 'Delete', shortcut: 'Del', danger: true, disabled: !any, onSelect: canvasActions.deleteSelection },
    { separator: true },
    { label: 'Group', shortcut: 'Ctrl+G', disabled: n === 0, onSelect: canvasActions.group },
    { label: 'Ungroup', shortcut: 'Ctrl+Shift+G', disabled: !hasGroup, onSelect: canvasActions.ungroup },
    { label: 'Bring to front', shortcut: 'Ctrl+]', disabled: n === 0, onSelect: () => canvasActions.zOrder('front') },
    { label: 'Send to back', shortcut: 'Ctrl+[', disabled: n === 0, onSelect: () => canvasActions.zOrder('back') },
    { separator: true },
    { label: first?.locked ? 'Unlock' : 'Lock', disabled: !any, onSelect: () => canvasActions.setFlag('locked') },
    { label: first?.visible === false ? 'Show' : 'Hide', disabled: !any, onSelect: () => canvasActions.setFlag('visible') },
    { label: 'Save as component', disabled: n === 0, onSelect: canvasActions.saveAsComponent },
    { separator: true },
    ...ALIGN_MODES.map((m): MenuItem => ({ label: `Align ${ALIGN_LABEL[m]}${n === 1 ? ' (to screen)' : ''}`, disabled: n === 0, onSelect: () => canvasActions.align(m) })),
    { label: 'Distribute horizontally', disabled: n < 3, onSelect: () => canvasActions.distribute('h') },
    { label: 'Distribute vertically', disabled: n < 3, onSelect: () => canvasActions.distribute('v') },
  ];
}
const ALIGN_LABEL: Record<AlignMode, string> = { left: 'left', hcenter: 'centre (horizontal)', right: 'right', top: 'top', vcenter: 'middle (vertical)', bottom: 'bottom' };

// ---------------------------------------------------------------------------------------------
// Imperative canvas controller
// ---------------------------------------------------------------------------------------------

/** Overlay colour of the navigation-preview focus ring while navigating. */
export const NAV_FOCUS_COLOR = '#00e5ff';
/** Overlay colour of the navigation-preview focus ring while the encoder edits the focused value. */
export const NAV_EDIT_COLOR = '#3dff6e';

interface ControllerOptions { snap: boolean; grid: number; showBands: boolean; pixelGrid: boolean; simulate: boolean; live: boolean; showFocus: boolean; assets: Record<string, RasterImage>; visible: boolean }

class EditorController {
  view: View = { zoom: 2, panX: 0, panY: 0 };
  private state: InteractionState = IDLE;
  private guides: Guide[] = [];
  private marquee: Rect | null = null;
  private frame: Uint16Array;
  private image: ImageData | null = null;
  private pctx: CanvasRenderingContext2D | null;
  private octx: CanvasRenderingContext2D | null;
  private painted: Screen | null = null;
  private paintedAssets: unknown = null;
  private paintedGraphs: unknown = null;
  private pending: { p: PointerInput } | null = null;
  private raf = 0;
  private simRaf = 0;
  /** Live mode: subscription to the Twin's live-value hub (batched updates repaint the canvas). */
  private liveFeed = new LiveFeed(() => this.paint(true));
  private gesture = 0;
  private space = false;
  private fitted = false;
  private hostW = 0;
  private hostH = 0;
  private dpr = 1;
  private wheelAcc = 0;
  private nudgeRun = { id: 0, at: 0 };
  private cleanup: (() => void)[] = [];
  private colors = { accent: '#4ea1ff', border: '#555555', warn: '#ffb020', text: '#ffffff' };

  constructor(private host: HTMLDivElement, private pixels: HTMLCanvasElement, private overlay: HTMLCanvasElement, private screenId: string, private geometry: ScreenGeometry, private opts: ControllerOptions) {
    this.frame = new Uint16Array(geometry.width * geometry.height);
    pixels.width = geometry.width;
    pixels.height = geometry.height;
    this.pctx = pixels.getContext('2d');
    this.octx = overlay.getContext('2d');
    if (this.pctx) this.image = this.pctx.createImageData(geometry.width, geometry.height);
    const cs = getComputedStyle(host);
    const v = (name: string, fallback: string): string => cs.getPropertyValue(name).trim() || fallback;
    this.colors = { accent: v('--fm-accent', '#4ea1ff'), border: v('--fm-border', '#555555'), warn: v('--fm-warn', '#ffb020'), text: v('--fm-text', '#ffffff') };

    const on = <K extends keyof HTMLElementEventMap>(type: K, fn: (e: HTMLElementEventMap[K]) => void, o?: AddEventListenerOptions): void => {
      host.addEventListener(type, fn as EventListener, o);
      this.cleanup.push(() => host.removeEventListener(type, fn as EventListener, o));
    };
    on('pointerdown', this.onPointerDown);
    on('pointermove', this.onPointerMove);
    on('pointerup', this.onPointerUp);
    on('pointercancel', this.onPointerUp);
    on('dblclick', this.onDoubleClick);
    on('wheel', this.onWheel, { passive: false });
    on('keydown', this.onKeyDown);
    on('keyup', this.onKeyUp);
    on('contextmenu', this.onContextMenu);
    on('dragover', this.onDragOver);
    on('drop', this.onDrop);
    on('blur', () => { this.space = false; });
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(() => this.resize());
      ro.observe(host);
      this.cleanup.push(() => ro.disconnect());
    }
    this.cleanup.push(useSelection.subscribe(() => { this.publishSelection(); this.drawOverlay(); }));
    // navigation preview: repaint when the previewed values change, redraw the focus highlight otherwise
    let navValues = getNavPreview().values;
    let navOn = getNavPreview().on;
    this.cleanup.push(subscribeNav(() => {
      const n = getNavPreview();
      const repaint = n.values !== navValues || n.on !== navOn;
      navValues = n.values; navOn = n.on;
      if (repaint) this.paint(true);
      this.publishNav();
      this.drawOverlay();
    }));
    this.publishNav();
    this.publishSelection();
    this.resize();
    this.paint(true);
    this.updateSimulation();
    this.updateLive();
  }

  /** Mirror the widget selection onto the viewport element (assistive tooling and automation read it; no React render). */
  private publishSelection(): void {
    const ids = useSelection.getState().widgetIds.join(' ');
    if (this.host.getAttribute('data-selection') !== ids) this.host.setAttribute('data-selection', ids);
  }

  /** Mirror the navigation preview (focused widget and mode) onto the viewport element; attribute writes only. */
  private publishNav(): void {
    const n = this.navHere();
    const set = (name: string, value: string | null): void => {
      if (value === null) { if (this.host.hasAttribute(name)) this.host.removeAttribute(name); }
      else if (this.host.getAttribute(name) !== value) this.host.setAttribute(name, value);
    };
    set('data-nav-mode', n ? (n.editing ? 'edit' : 'navigate') : null);
    set('data-nav-focus', n ? n.focusId ?? '' : null);
  }
  /** The navigation preview state when it is on for this screen, else null. */
  private navHere(): NavPreviewState | null {
    const n = getNavPreview();
    return n.on && (n.screenId === null || n.screenId === this.screenId) ? n : null;
  }

  /** True while a drag gesture is editing widgets (the controller paints those frames itself). */
  busy(): boolean {
    return this.state.mode === 'move' || this.state.mode === 'resize';
  }

  focus(): void {
    this.host.focus({ preventScroll: true });
  }

  dispose(): void {
    if (this.busy()) setGestureActive(false);
    for (const c of this.cleanup) c();
    this.cleanup = [];
    this.liveFeed.set(false);
    if (this.raf) cancelAnimationFrame(this.raf);
    if (this.simRaf) cancelAnimationFrame(this.simRaf);
    this.raf = 0; this.simRaf = 0;
  }

  setOptions(opts: ControllerOptions): void {
    const prev = this.opts;
    this.opts = opts;
    if (prev.assets !== opts.assets || prev.simulate !== opts.simulate || prev.live !== opts.live) this.paint(true);
    this.updateSimulation();
    this.updateLive();
    this.drawOverlay();
  }

  /** The mirrored project changed (edit, undo, agent). Repaints only what differs from the painted screen. */
  projectChanged(): void {
    if (this.opts.simulate && this.simRaf) return;
    const p = getProject();
    const screen = p?.screens[this.screenId];
    if (screen && (screen !== this.painted || p!.graphs !== this.paintedGraphs)) {
      // During a drag the frame loop has already painted this screen (so this is skipped); any other
      // edit (inspector, undo, agent) gets a full repaint, which is cheap and never leaves stale pixels.
      this.paint(this.state.mode !== 'move' && this.state.mode !== 'resize');
    }
    this.drawOverlay();
  }

  // ---- view -----------------------------------------------------------------------------------

  private resize(): void {
    const r = this.host.getBoundingClientRect();
    this.hostW = Math.max(1, Math.round(r.width));
    this.hostH = Math.max(1, Math.round(r.height));
    this.dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
    this.overlay.width = Math.round(this.hostW * this.dpr);
    this.overlay.height = Math.round(this.hostH * this.dpr);
    this.overlay.style.width = `${this.hostW}px`;
    this.overlay.style.height = `${this.hostH}px`;
    if (!this.fitted && r.width > 32 && r.height > 32) { this.fitted = true; this.fit(); return; }
    this.layout();
  }
  fit(): void {
    const g = this.geometry;
    this.setView(centerView(this.hostW, this.hostH, g.width, g.height, fitZoom(this.hostW, this.hostH, g.width, g.height)));
  }
  setZoom(zoom: number): void {
    const cx = this.hostW / 2, cy = this.hostH / 2;
    const s = viewToScreen(this.view, cx, cy);
    this.setView({ zoom, panX: Math.round(cx - s.x * zoom), panY: Math.round(cy - s.y * zoom) });
  }
  zoomStep(dir: 1 | -1, cx = this.hostW / 2, cy = this.hostH / 2): void {
    this.setView(zoomAt(this.view, dir, cx, cy));
  }
  private setView(view: View): void {
    this.view = view;
    if (getCanvasUi().zoom !== view.zoom) setCanvasUi({ zoom: view.zoom });
    this.layout();
  }
  private layout(): void {
    const g = this.geometry, s = this.pixels.style;
    s.left = `${this.view.panX}px`;
    s.top = `${this.view.panY}px`;
    s.width = `${g.width * this.view.zoom}px`;
    s.height = `${g.height * this.view.zoom}px`;
    this.drawOverlay();
  }

  // ---- painting -------------------------------------------------------------------------------

  private updateSimulation(): void {
    const want = this.opts.simulate && this.opts.visible;
    if (want && !this.simRaf) {
      const tick = (): void => {
        this.simRaf = requestAnimationFrame(tick);
        this.paint(true);
      };
      this.simRaf = requestAnimationFrame(tick);
    } else if (!want && this.simRaf) {
      cancelAnimationFrame(this.simRaf);
      this.simRaf = 0;
      this.paint(true);
    }
  }

  /**
   * Live mode: while on (and the panel is visible, and simulate is off) subscribe to the Twin's live values;
   * every batched update (at most 60 per second, none while idle) repaints once. Values are never written to
   * the project.
   */
  private updateLive(): void {
    if (this.liveFeed.set(this.opts.live && this.opts.visible && !this.opts.simulate) === 'stopped') this.paint(true);
  }

  /** Rasterize the screen (inside the dirty rectangle unless `full`) and blit it to the pixel canvas. */
  paint(full: boolean): void {
    const p = getProject();
    const screen = p?.screens[this.screenId];
    if (!p || !screen || !this.pctx || !this.image) return;
    const g = this.geometry, W = g.width;
    const all: Rect = { x: 0, y: 0, w: W, h: g.height };
    const dirty = full || this.opts.simulate || this.paintedAssets !== this.opts.assets || this.paintedGraphs !== p.graphs ? all : dirtyRectFor(this.painted, screen, g);
    this.painted = screen;
    this.paintedAssets = this.opts.assets;
    this.paintedGraphs = p.graphs;
    if (!dirty) return;
    // Simulated time of this frame (whole milliseconds, so screen.render(simulateAtMs) can reproduce it exactly).
    const timeMs = this.opts.simulate ? Math.round(performance.now()) : 0;
    // navigation preview: previewed values are rendered, never written to the project
    const nav = this.opts.simulate ? null : this.navHere();
    const src = nav && Object.keys(nav.values).length ? previewRender(p, this.screenId, nav.values) : null;
    const live = this.opts.live && !this.opts.simulate ? this.liveFeed.latest : null;
    const values = live ? liveRenderValues(live.values, src?.values) : src?.values;
    try {
      const dl = compileScreen(src ? src.project : p, this.screenId, { assets: this.opts.assets, simulate: this.opts.simulate, timeMs, ...(values ? { values } : {}) });
      if (dl.width !== W || dl.height !== g.height) return; // hardware profile changed; the panel remounts
      rasterize(dl, { data: this.frame, width: W, height: g.height }, { clip: dirty });
    } catch (err) {
      console.error('canvas: screen failed to render', err);
      return;
    }
    const y0 = dirty.y, y1 = dirty.y + dirty.h;
    toRGBA(this.frame.subarray(y0 * W, y1 * W), this.image.data.subarray(y0 * W * 4, y1 * W * 4));
    this.pctx.putImageData(this.image, 0, 0, dirty.x, dirty.y, dirty.w, dirty.h);
    // Mirror the simulated time of the frame on screen onto the viewport (like data-selection: an attribute
    // write, no React render), so the frame can be reproduced with screen.render({ simulateAtMs }).
    if (this.opts.simulate) this.host.setAttribute('data-sim-ms', String(timeMs));
    else if (this.host.hasAttribute('data-sim-ms')) this.host.removeAttribute('data-sim-ms');
    // Live mode: which live-value update the frame on screen shows (automation waits for it; no React render)
    if (live) this.host.setAttribute('data-live-seq', String(live.seq));
    else if (this.host.hasAttribute('data-live-seq')) this.host.removeAttribute('data-live-seq');
  }

  drawOverlay(): void {
    const c = this.octx;
    if (!c) return;
    const { zoom, panX, panY } = this.view, g = this.geometry;
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    c.clearRect(0, 0, this.hostW, this.hostH);
    const W = g.width * zoom, H = g.height * zoom;
    c.lineWidth = 1;
    c.setLineDash([]);
    c.strokeStyle = this.colors.border;
    c.strokeRect(panX - 0.5, panY - 0.5, W + 1, H + 1);
    if (this.opts.pixelGrid && zoom >= 6) {
      c.beginPath();
      for (let x = 1; x < g.width; x++) { c.moveTo(panX + x * zoom + 0.5, panY); c.lineTo(panX + x * zoom + 0.5, panY + H); }
      for (let y = 1; y < g.height; y++) { c.moveTo(panX, panY + y * zoom + 0.5); c.lineTo(panX + W, panY + y * zoom + 0.5); }
      c.strokeStyle = 'rgba(128,128,128,0.22)';
      c.stroke();
    }
    if (this.opts.showBands) {
      c.strokeStyle = this.colors.warn;
      c.fillStyle = this.colors.warn;
      c.font = '10px sans-serif';
      c.textBaseline = 'top';
      c.setLineDash([4, 3]);
      c.beginPath();
      for (const y of bandLines(g.height, g.bandRows)) { c.moveTo(panX, panY + y * zoom + 0.5); c.lineTo(panX + W, panY + y * zoom + 0.5); }
      c.stroke();
      c.setLineDash([]);
      if (g.bandRows * zoom >= 11) for (let b = 0; b * g.bandRows < g.height; b++) c.fillText(String(b), panX + W + 4, panY + b * g.bandRows * zoom + 1);
    }
    const p = getProject();
    const screen = p?.screens[this.screenId];
    if (screen) {
      const flat = flattenWidgets(screen.widgets);
      if (this.opts.showFocus) {
        c.font = 'bold 10px sans-serif';
        c.textBaseline = 'top';
        for (const f of flat) {
          if (f.widget.focusIndex == null || f.widget.visible === false) continue;
          const v = screenToView(this.view, f.abs.x, f.abs.y);
          const label = String(f.widget.focusIndex);
          const tw = c.measureText(label).width + 6;
          c.fillStyle = this.colors.warn;
          c.fillRect(Math.round(v.x), Math.round(v.y) - 12, tw, 12);
          c.fillStyle = '#000000';
          c.fillText(label, Math.round(v.x) + 3, Math.round(v.y) - 11);
        }
      }
      const nav = this.navHere();
      const nf = nav?.focusId ? flat.find((f) => f.widget.id === nav.focusId) : undefined;
      if (nav && nf) {
        // focus ring of the navigation preview: cyan while navigating, green while the encoder edits the value
        const v = screenToView(this.view, nf.abs.x, nf.abs.y);
        c.lineWidth = 2;
        c.setLineDash(nav.editing ? [6, 3] : []);
        c.strokeStyle = nav.editing ? NAV_EDIT_COLOR : NAV_FOCUS_COLOR;
        c.strokeRect(Math.round(v.x) - 3, Math.round(v.y) - 3, Math.max(1, nf.abs.w) * zoom + 6, Math.max(1, nf.abs.h) * zoom + 6);
        c.setLineDash([]);
        c.lineWidth = 1;
      }
      const ids = useSelection.getState().widgetIds;
      if (ids.length) {
        const sel = new Set(ids);
        c.strokeStyle = this.colors.accent;
        for (const f of flat) {
          if (!sel.has(f.widget.id)) continue;
          const v = screenToView(this.view, f.abs.x, f.abs.y);
          c.strokeRect(Math.round(v.x) - 0.5, Math.round(v.y) - 0.5, Math.max(1, f.abs.w) * zoom + 1, Math.max(1, f.abs.h) * zoom + 1);
        }
        const movable = screen.widgets.filter((w) => sel.has(w.id) && !w.locked).map(rectOf);
        const bounds = unionRects(movable);
        if (bounds && this.state.mode !== 'move') {
          c.fillStyle = '#ffffff';
          for (const h of handleBoxes(bounds, this.view)) { c.fillRect(h.x, h.y, h.size, h.size); c.strokeRect(h.x + 0.5, h.y + 0.5, h.size - 1, h.size - 1); }
        }
      }
    }
    if (this.guides.length) {
      c.strokeStyle = '#ff3df2';
      c.beginPath();
      for (const gd of this.guides) {
        if (gd.axis === 'x') { const x = panX + gd.pos * zoom + 0.5; c.moveTo(x, panY + gd.from * zoom); c.lineTo(x, panY + gd.to * zoom); }
        else { const y = panY + gd.pos * zoom + 0.5; c.moveTo(panX + gd.from * zoom, y); c.lineTo(panX + gd.to * zoom, y); }
      }
      c.stroke();
    }
    if (this.marquee) {
      const a = screenToView(this.view, this.marquee.x, this.marquee.y);
      c.fillStyle = 'rgba(78,161,255,0.15)';
      c.strokeStyle = this.colors.accent;
      c.fillRect(a.x, a.y, this.marquee.w * zoom, this.marquee.h * zoom);
      c.strokeRect(Math.round(a.x) + 0.5, Math.round(a.y) + 0.5, this.marquee.w * zoom, this.marquee.h * zoom);
    }
  }

  // ---- interaction ----------------------------------------------------------------------------

  private context(): InteractionContext | null {
    const p = getProject();
    const screen = p?.screens[this.screenId];
    if (!screen) return null;
    return { widgets: screen.widgets, selection: useSelection.getState().widgetIds, screen: this.geometry, zoom: this.view.zoom, snap: { enabled: this.opts.snap, grid: this.opts.grid } };
  }
  private input(e: MouseEvent): PointerInput {
    const r = this.host.getBoundingClientRect();
    const s = viewToScreen(this.view, e.clientX - r.left, e.clientY - r.top);
    return { x: s.x, y: s.y, clientX: e.clientX, clientY: e.clientY, button: e.button, shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey, alt: e.altKey, space: this.space };
  }
  private apply(step: Step): void {
    this.state = step.state;
    setGestureActive(this.busy());
    for (const e of step.effects) {
      switch (e.type) {
        case 'select': if (!sameIds(e.ids, useSelection.getState().widgetIds)) select(e.ids); break;
        case 'rects': this.applyRects(e.rects, e.label, e.coalesceKey); break;
        case 'guides': this.guides = e.guides; break;
        case 'marquee': this.marquee = e.rect; break;
        case 'pan': this.view = { ...this.view, panX: this.view.panX + e.dx, panY: this.view.panY + e.dy }; this.layout(); break;
        case 'cursor': this.host.style.cursor = e.cursor; break;
      }
    }
  }
  private applyRects(rects: { id: string; x?: number; y?: number; w?: number; h?: number }[], label: string, coalesceKey: string): void {
    const p = getProject();
    const screen = p?.screens[this.screenId];
    if (!p || !screen) return;
    const flat = new Map(flattenWidgets(screen.widgets).map((f) => [f.widget.id, f.widget]));
    const changed = rects.filter((r) => {
      const w = flat.get(r.id);
      return !!w && ((r.x !== undefined && r.x !== w.x) || (r.y !== undefined && r.y !== w.y) || (r.w !== undefined && r.w !== w.w) || (r.h !== undefined && r.h !== w.h));
    });
    if (changed.length === 0) return;
    try { commit(cmd.setWidgetRects(p, this.screenId, changed, label, coalesceKey)); } catch (err) { console.error('canvas: move failed', err); }
  }

  private onPointerDown = (e: PointerEvent): void => {
    const ctx = this.context();
    if (!ctx) return;
    this.host.focus({ preventScroll: true });
    if (e.button === 2) return; // context menu handles selection
    try { this.host.setPointerCapture(e.pointerId); } catch { /* synthetic events have no capture */ }
    if (e.button === 1) e.preventDefault();
    this.apply(pointerDown(this.state, ctx, this.input(e), `${this.screenId}:${++this.gesture}:${Date.now().toString(36)}`));
    this.drawOverlay();
  };
  private onPointerMove = (e: PointerEvent): void => {
    this.pending = { p: this.input(e) };
    if (!this.raf) this.raf = requestAnimationFrame(this.flushMove);
  };
  /** One state-machine step per animation frame, then an imperative dirty-rect repaint. */
  private flushMove = (): void => {
    this.raf = 0;
    const pend = this.pending;
    this.pending = null;
    const ctx = this.context();
    if (!pend || !ctx) return;
    this.apply(pointerMove(this.state, ctx, pend.p));
    if (this.state.mode === 'move' || this.state.mode === 'resize') {
      if (!this.opts.simulate) this.paint(false);
      this.drawOverlay();
    } else if (this.state.mode === 'marquee') this.drawOverlay();
  };
  private onPointerUp = (e: PointerEvent): void => {
    if (this.raf) { cancelAnimationFrame(this.raf); this.flushMove(); }
    try { if (this.host.hasPointerCapture(e.pointerId)) this.host.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
    const ctx = this.context();
    if (!ctx) { this.state = IDLE; return; }
    const wasEditing = this.state.mode === 'move' || this.state.mode === 'resize';
    this.apply(pointerUp(this.state, ctx, this.input(e)));
    // widgets may draw slightly outside their box: settle with one full repaint at the end of a gesture
    if (wasEditing && !this.opts.simulate) this.paint(true);
    this.drawOverlay();
  };
  private onDoubleClick = (e: MouseEvent): void => {
    const ctx = this.context();
    if (!ctx) return;
    const p = this.input(e);
    const deep = hitTest(ctx.widgets, p.x, p.y, { deep: true, tolerance: 2 / this.view.zoom });
    if (deep) select([deep]);
  };
  private onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    this.wheelAcc += e.deltaY;
    if (Math.abs(this.wheelAcc) < 40) return;
    const dir = this.wheelAcc < 0 ? 1 : -1;
    this.wheelAcc = 0;
    const r = this.host.getBoundingClientRect();
    this.zoomStep(dir, e.clientX - r.left, e.clientY - r.top);
  };
  private onContextMenu = (e: MouseEvent): void => {
    const ctx = this.context();
    if (!ctx) return;
    const p = this.input(e);
    const hit = hitTest(ctx.widgets, p.x, p.y, { tolerance: 2 / this.view.zoom, includeLocked: true });
    if (hit && !ctx.selection.includes(hit)) select([hit]);
    else if (!hit && ctx.selection.length) select([]);
    openContextMenu(e, contextMenuItems());
  };
  private onDragOver = (e: DragEvent): void => {
    if (!e.dataTransfer || !Array.from(e.dataTransfer.types).includes(WIDGET_MIME)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  };
  private onDrop = (e: DragEvent): void => {
    const payload = e.dataTransfer ? parseDropPayload(e.dataTransfer.getData(WIDGET_MIME)) : null;
    if (!payload) return;
    e.preventDefault();
    const p = this.input(e);
    if (useSelection.getState().screenId !== this.screenId) useSelection.getState().selectScreen(this.screenId);
    canvasActions.addAt(payload, { x: p.x, y: p.y });
    this.host.focus({ preventScroll: true });
  };
  private onKeyUp = (e: KeyboardEvent): void => {
    if (e.key === ' ') { this.space = false; if (this.state.mode === 'idle') this.host.style.cursor = 'default'; }
    if (e.key.startsWith('Arrow')) this.nudgeRun.at = 0;
  };
  private onKeyDown = (e: KeyboardEvent): void => {
    if (e.defaultPrevented || isEditableTarget(e.target)) return;
    if (e.key === ' ') { this.space = true; if (this.state.mode === 'idle') this.host.style.cursor = 'grab'; e.preventDefault(); return; }
    if (this.navHere() && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const input = navKeyInput(e.code);
      if (input) { e.preventDefault(); e.stopPropagation(); navPreviewInput(input, e.shiftKey); return; }
    }
    const a = keyAction({ key: e.key, shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey, alt: e.altKey });
    if (!a || a.type === 'undo' || a.type === 'redo') return; // undo / redo belong to the shell
    e.preventDefault();
    e.stopPropagation();
    switch (a.type) {
      case 'nudge': {
        const now = Date.now();
        if (now - this.nudgeRun.at > 800) this.nudgeRun.id++;
        this.nudgeRun.at = now;
        canvasActions.nudge(a.dx, a.dy, `nudge:${this.screenId}:${this.nudgeRun.id}`);
        break;
      }
      case 'delete': canvasActions.deleteSelection(); break;
      case 'copy': canvasActions.copy(); break;
      case 'cut': canvasActions.cut(); break;
      case 'paste': canvasActions.paste(); break;
      case 'pasteMesh': canvasActions.pasteFromBlender(); break;
      case 'duplicate': canvasActions.duplicate(); break;
      case 'selectAll': canvasActions.selectAll(); break;
      case 'group': canvasActions.group(); break;
      case 'ungroup': canvasActions.ungroup(); break;
      case 'deselect': select([]); break;
      case 'zorder': canvasActions.zOrder(a.op); break;
      case 'zoom': if (a.dir === 0) this.fit(); else this.zoomStep(a.dir); break;
    }
  };
}

// ---------------------------------------------------------------------------------------------
// ScreenEditor
// ---------------------------------------------------------------------------------------------

/** Leaf subscriber: tells the controller the project changed. Renders nothing, so no DOM work per edit. */
function ScreenPainter({ screenId, ctl }: { screenId: string; ctl: RefObject<EditorController | null> }) {
  // While a drag is in progress the controller repaints each frame itself, so the snapshot is held
  // stable and React does not re-render even this leaf per pointer move.
  const last = useRef<Screen | undefined>(undefined);
  const screen = useProjectSelector((p) => (ctl.current?.busy() ? last.current : (last.current = p.screens[screenId])), undefined as Screen | undefined);
  const graphs = useProjectSelector((p) => p.graphs, undefined as Project['graphs'] | undefined);
  useEffect(() => { ctl.current?.projectChanged(); }, [screen, graphs, ctl]);
  return null;
}

function Viewport({ screenId, geometry, ctl }: { screenId: string; geometry: ScreenGeometry; ctl: RefObject<EditorController | null> }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const pixelRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const ui = useCanvasUi();
  const visible = usePanelVisible();
  const assets = useScreenAssets();
  const opts: ControllerOptions = { snap: ui.snap, grid: ui.grid, showBands: ui.showBands, pixelGrid: ui.pixelGrid, simulate: ui.simulate, live: ui.live, showFocus: ui.showFocus, assets, visible };
  const optsRef = useRef(opts);
  optsRef.current = opts;
  useLayoutEffect(() => {
    if (!hostRef.current || !pixelRef.current || !overlayRef.current) return;
    const c = new EditorController(hostRef.current, pixelRef.current, overlayRef.current, screenId, geometry, optsRef.current);
    ctl.current = c;
    return () => { c.dispose(); if (ctl.current === c) ctl.current = null; };
  }, [screenId, geometry, ctl]);
  useEffect(() => {
    ctl.current?.setOptions(optsRef.current);
  }, [ui.snap, ui.grid, ui.showBands, ui.pixelGrid, ui.simulate, ui.live, ui.showFocus, assets, visible, ctl]);
  return (
    <div ref={hostRef} className="fmc-viewport" tabIndex={0} role="application" aria-label="Screen canvas" data-testid="canvas-viewport" data-screen={screenId}>
      <canvas ref={pixelRef} className="fmc-pixels" width={geometry.width} height={geometry.height} />
      <canvas ref={overlayRef} className="fmc-overlay" />
      <ScreenPainter screenId={screenId} ctl={ctl} />
    </div>
  );
}

function newScreen(p: Project): Screen {
  return { id: newId('scr'), name: uniqueName('Screen', Object.values(p.screens).map((s) => s.name)), kind: 'screen', background: '#000000', widgets: [] };
}
function addScreen(): void {
  const p = getProject();
  if (!p) return;
  const s = newScreen(p);
  commit(cmd.addScreen(p, s));
  useSelection.getState().selectScreen(s.id);
}

/** Render selectable, renameable screen headers; overflowing rows support desktop wheel browsing without changing the selected screen. */
function ScreenTabs({ screenId }: { screenId: string | null }) {
  const sig = useProjectSelector((p) => p.screenOrder.filter((id) => p.screens[id]).map((id) => `${id}\u0001${p.screens[id]!.name}`).join('\u0002'), '');
  const tabs = useMemo(() => (sig ? sig.split('\u0002').map((t) => { const [id, name] = t.split('\u0001'); return { id: id!, name: name ?? '' }; }) : []), [sig]);
  const [renaming, setRenaming] = useState<string | null>(null);
  const rename = (id: string, name: string): void => { setRenaming(null); const t = name.trim(); if (t) commit({ ...cmd.updateScreen(id, { name: t }), label: 'Rename screen' }); };
  const menu = (id: string): MenuItem[] => [
    { label: 'Rename', onSelect: () => setRenaming(id) },
    { label: 'Duplicate', onSelect: () => { const p = getProject(); const s = p?.screens[id]; if (!p || !s) return; const nid = newId('scr'); commit(canvasCmd.duplicateScreen(p, id, nid, uniqueName(`${s.name} copy`, Object.values(p.screens).map((q) => q.name)), newId)); useSelection.getState().selectScreen(nid); } },
    { label: 'Set as start screen', onSelect: () => commit(cmd.setFlowInitial(id)) },
    { separator: true },
    { label: 'Delete screen', danger: true, onSelect: () => { const p = getProject(); if (!p) return; commit(cmd.removeScreen(p, id)); if (useSelection.getState().screenId === id) useSelection.getState().selectScreen(p.screenOrder.find((q) => q !== id) ?? null); } },
  ];
  return (
    <div className="fm-tabs fmc-screen-tabs" role="tablist" aria-label="Screens" title="Scroll the mouse wheel to browse screens; click a tab to open it">
      {tabs.map((t) => renaming === t.id ? (
        <TextInput key={t.id} className="fmc-tab-rename" value={t.name} autoFocus onCommit={(v) => rename(t.id, v)} onBlur={() => setRenaming(null)} aria-label="Screen name" />
      ) : (
        <button
          key={t.id} type="button" role="tab" aria-selected={t.id === screenId} data-screen={t.id} className={cx('fm-tab', t.id === screenId && 'is-active')}
          onClick={() => useSelection.getState().selectScreen(t.id)} onDoubleClick={() => setRenaming(t.id)} onContextMenu={(e) => openContextMenu(e, menu(t.id))}
          title="Double-click to rename; right-click for more"
        >
          <span>{t.name}</span>
        </button>
      ))}
      <IconButton label="Add screen" onClick={addScreen}><Plus size={14} /></IconButton>
    </div>
  );
}

const ALIGN_ICONS: Record<AlignMode, ReactNode> = {
  left: <AlignStartVertical size={14} />, hcenter: <AlignCenterVertical size={14} />, right: <AlignEndVertical size={14} />,
  top: <AlignStartHorizontal size={14} />, vcenter: <AlignCenterHorizontal size={14} />, bottom: <AlignEndHorizontal size={14} />,
};

function AlignButtons({ count }: { count: number }) {
  return (
    <>
      {ALIGN_MODES.map((m) => (
        <IconButton key={m} label={`Align ${ALIGN_LABEL[m]}${count === 1 ? ' (to screen)' : ''}`} disabled={count === 0} onClick={() => canvasActions.align(m)}>{ALIGN_ICONS[m]}</IconButton>
      ))}
      <IconButton label="Distribute horizontally (3 or more)" disabled={count < 3} onClick={() => canvasActions.distribute('h')}><AlignHorizontalSpaceAround size={14} /></IconButton>
      <IconButton label="Distribute vertically (3 or more)" disabled={count < 3} onClick={() => canvasActions.distribute('v')}><AlignVerticalSpaceAround size={14} /></IconButton>
    </>
  );
}

function EditorToolbar({ ctl }: { ctl: RefObject<EditorController | null> }) {
  const ui = useCanvasUi();
  const count = useSel((s) => s.widgetIds.length);
  const zoomOptions: SelectOption[] = ZOOM_LEVELS.map((z) => ({ value: String(z), label: `${z}x` }));
  if (!ZOOM_LEVELS.includes(ui.zoom)) zoomOptions.push({ value: String(ui.zoom), label: `${ui.zoom}x` });
  return (
    <div
      className="fm-toolbar fmc-toolbar" role="toolbar" aria-label="Screen editor tools"
      // A toolbar button pressed with the mouse hands keyboard focus back to the canvas, so arrow keys, Delete,
      // Ctrl+C ... keep working after it (keyboard activation, detail 0, leaves focus on the button).
      onClick={(e) => { if (e.detail > 0 && (e.target as HTMLElement).closest('button')) ctl.current?.focus(); }}
    >
      <IconButton label="Zoom out (-)" onClick={() => ctl.current?.zoomStep(-1)}><ZoomOut size={14} /></IconButton>
      <Select aria-label="Zoom" className="fmc-zoom" value={String(ui.zoom)} options={zoomOptions} onChange={(v) => ctl.current?.setZoom(Number(v))} />
      <IconButton label="Zoom in (+)" onClick={() => ctl.current?.zoomStep(1)}><ZoomIn size={14} /></IconButton>
      <IconButton label="Fit to panel (0)" onClick={() => ctl.current?.fit()}><Maximize size={14} /></IconButton>
      <span className="fmc-sep" />
      <IconButton label="Snap to grid, widget edges and centres" active={ui.snap} onClick={() => setCanvasUi({ snap: !ui.snap })}><Magnet size={14} /></IconButton>
      <NumberInput aria-label="Grid size" title="Grid size (pixels)" className="fmc-grid" value={ui.grid} min={1} max={32} step={1} unit="px" onChange={(v) => setCanvasUi({ grid: Math.max(1, Math.round(v)) })} />
      <IconButton label="Pixel grid (zoom 6x and up)" active={ui.pixelGrid} onClick={() => setCanvasUi({ pixelGrid: !ui.pixelGrid })}><Grid3x3 size={14} /></IconButton>
      <IconButton label="Band overlay: the device renders the screen in bands" active={ui.showBands} onClick={() => setCanvasUi({ showBands: !ui.showBands })}><Rows3 size={14} /></IconButton>
      <IconButton label="Show hardware focus order" active={ui.showFocus} onClick={() => setCanvasUi({ showFocus: !ui.showFocus })}><ListOrdered size={14} /></IconButton>
      <Button icon={<Play size={14} />} active={ui.simulate} title="Animate every bound property over its range" onClick={() => setCanvasUi({ simulate: !ui.simulate, live: false })}>Simulate values</Button>
      <Button icon={<Activity size={14} />} active={ui.live} data-testid="canvas-live" title={LIVE_TOOLTIP} onClick={() => setCanvasUi({ live: !ui.live, simulate: false })}>Live</Button>
      <NavToggle />
      <span className="fmc-sep" />
      <AlignButtons count={count} />
      <span className="fmc-sep" />
      <IconButton label="Group (Ctrl+G)" disabled={count === 0} onClick={canvasActions.group}><GroupIcon size={14} /></IconButton>
      <IconButton label="Ungroup (Ctrl+Shift+G)" disabled={count === 0} onClick={canvasActions.ungroup}><Ungroup size={14} /></IconButton>
      <IconButton label="Bring to front (Ctrl+])" disabled={count === 0} onClick={() => canvasActions.zOrder('front')}><BringToFront size={14} /></IconButton>
      <IconButton label="Send to back (Ctrl+[)" disabled={count === 0} onClick={() => canvasActions.zOrder('back')}><SendToBack size={14} /></IconButton>
      <Button title="Assign hardware focus order in reading order (rows)" onClick={() => canvasActions.autoFocus('rows')}>Auto focus</Button>
    </div>
  );
}

function NavToggle() {
  const on = useNavPreview().on;
  return (
    <IconButton label="Preview hardware navigation: virtual encoder, buttons and Shift move focus (preview only, nothing is saved)" active={on} onClick={() => toggleNavPreview()}>
      <Gamepad2 size={14} />
    </IconButton>
  );
}

/** Control strip of the navigation preview: virtual encoder, direction buttons, push / back and the Shift modifier. */
function NavPreviewBar({ ctl }: { ctl: RefObject<EditorController | null> }) {
  const nav = useNavPreview();
  if (!nav.on) return null;
  const p = getProject();
  const screen = p && nav.screenId ? p.screens[nav.screenId] : undefined;
  const focused = screen && nav.focusId ? findWidget(screen.widgets, nav.focusId)?.widget : undefined;
  const vo = focused ? navValueOf(focused) : null;
  const pos = focused && vo && p ? navPosition(nav, focused, p) : null;
  const shown = vo && pos !== null ? vo.range[0] + pos * (vo.range[1] - vo.range[0]) : null;
  const send = (input: NavInput): void => { navPreviewInput(input); ctl.current?.focus(); };
  const hw = (label: string, title: string, input: NavInput, icon: ReactNode): ReactNode => (
    <IconButton label={label} title={title} onClick={() => send(input)}>{icon}</IconButton>
  );
  return (
    <div className="fm-toolbar fmc-navbar" role="toolbar" aria-label="Virtual hardware controls" data-testid="nav-preview">
      {hw('Encoder turn left', 'Encoder one detent anticlockwise: previous widget in the focus order, or lower the value while editing (key: comma)', { type: 'encoder', dir: -1 }, <RotateCcw size={14} />)}
      {hw('Encoder turn right', 'Encoder one detent clockwise: next widget in the focus order, or raise the value while editing (key: period)', { type: 'encoder', dir: 1 }, <RotateCw size={14} />)}
      {hw('Push', 'Encoder push: start / stop editing the focused value widget (key: Enter)', { type: 'push' }, <CircleDot size={14} />)}
      <span className="fmc-sep" />
      {hw('Up button', 'Direction button: nearest focusable widget above (key: arrow up)', { type: 'button', dir: 'up' }, <ChevronUp size={14} />)}
      {hw('Down button', 'Direction button: nearest focusable widget below (key: arrow down)', { type: 'button', dir: 'down' }, <ChevronDown size={14} />)}
      {hw('Left button', 'Direction button: nearest focusable widget to the left (key: arrow left)', { type: 'button', dir: 'left' }, <ChevronLeft size={14} />)}
      {hw('Right button', 'Direction button: nearest focusable widget to the right (key: arrow right)', { type: 'button', dir: 'right' }, <ChevronRight size={14} />)}
      {hw('Back button', 'Back: stop editing, or drop the focus (key: Escape)', { type: 'back' }, <Undo2 size={14} />)}
      <span className="fmc-sep" />
      <IconButton label="Shift modifier" title="Shift modifier (latched): an encoder detent changes the edited value in coarse steps. Holding the Shift key does the same." active={nav.shift} onClick={() => { setNavShift(!nav.shift); ctl.current?.focus(); }}>
        <ArrowBigUp size={14} />
      </IconButton>
      <span className="fmc-muted fmc-navstatus" data-testid="nav-status" title="Preview only: values changed here are not saved to the project">
        {focused ? `${nav.editing ? 'Editing' : 'Focus'}: ${focused.name} (${focused.type})${shown !== null ? ` = ${Number(shown.toFixed(3))}` : ''}`
          : screen && focusOrder(screen.widgets).length ? 'No focus: turn the encoder or press a direction button'
          : 'No focusable widget (give widgets a focus index, or use Auto focus)'} · preview only
      </span>
    </div>
  );
}

function geometryOf(p: Project):{ geometry: ScreenGeometry | null; error: string | null } {
  try { return { geometry: screenGeometry(p), error: null }; } catch (err) { return { geometry: null, error: err instanceof Error ? err.message : String(err) }; }
}

/** Centre panel: screen tabs, toolbar and the pixel-accurate canvas of the selected screen. */
export function ScreenEditor() {
  const open = useProjectSelector(() => true, false);
  const profileId = useProjectSelector((p) => p.hardwareProfileId, '');
  const bandOverride = useProjectSelector((p) => p.settings['display.bandRows'], undefined as unknown);
  const screenId = useCurrentScreenId();
  const ctl = useRef<EditorController | null>(null);
  const geo = useMemo(() => {
    const p = getProject();
    return p ? geometryOf(p) : { geometry: null, error: null };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, profileId, bandOverride]);
  if (!open) return <EmptyState title="No project open">Open or create a project to design screens.</EmptyState>;
  return (
    <div className="fmc-editor" data-testid="screen-editor">
      <ScreenTabs screenId={screenId} />
      <EditorToolbar ctl={ctl} />
      <NavPreviewBar ctl={ctl} />
      {geo.error || !geo.geometry ? (
        <EmptyState title="Display geometry is unknown">{geo.error ?? 'The hardware profile does not establish the display size.'}</EmptyState>
      ) : screenId ? (
        <Viewport key={`${screenId}:${geo.geometry.width}x${geo.geometry.height}:${geo.geometry.bandRows}`} screenId={screenId} geometry={geo.geometry} ctl={ctl} />
      ) : (
        <EmptyState title="No screens yet" actions={<Button variant="primary" icon={<Plus size={14} />} onClick={addScreen}>Add screen</Button>}>
          Every screen, menu, dialog and mode is edited independently.
        </EmptyState>
      )}
      <div className="fmc-status">
        {geo.geometry ? `${geo.geometry.width} x ${geo.geometry.height} ${geo.geometry.colorFormat} · ${geo.geometry.bandRows}-row bands · no touchscreen: buttons and encoders only` : ''}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// WidgetLibrary
// ---------------------------------------------------------------------------------------------

const TYPE_ICONS: Record<WidgetType, ReactNode> = {
  text: <Type size={16} />, rect: <Square size={16} />, line: <Minus size={16} />, ellipse: <Circle size={16} />, image: <ImageIcon size={16} />, icon: <Star size={16} />,
  knob: <Gauge size={16} />, fader: <SlidersVertical size={16} />, meter: <ChartNoAxesColumn size={16} />, waveform: <AudioWaveform size={16} />, scope: <Activity size={16} />,
  envelope: <Spline size={16} />, tracker: <Table size={16} />, pianoroll: <Piano size={16} />, sequencer: <Grid2x2 size={16} />, list: <ListIcon size={16} />,
  group: <Box size={16} />, custom: <PenTool size={16} />, mesh2d: <Shapes size={16} />,
};
const CATEGORY_LABEL: Record<string, string> = { basic: 'Basic', control: 'Controls', display: 'Displays', music: 'Music', structure: 'Structure' };

function startDrag(e: ReactDragEvent, payload: object): void {
  e.dataTransfer.setData(WIDGET_MIME, JSON.stringify(payload));
  e.dataTransfer.effectAllowed = 'copy';
}

function ImportImage() {
  const [path, setPath] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = (): void => {
    const file = path.trim();
    if (!file || busy) return;
    setBusy(true);
    const name = file.split(/[\\/]/).pop()?.replace(/\.[^.]+$/, '') || 'image';
    callTool<{ assetId?: string; id?: string }>('screen.importImage', { path: file, name })
      .then((r) => {
        const assetId = r?.assetId ?? r?.id;
        toast(`Imported "${name}"`, { kind: 'ok', detail: assetId ? `Asset ${assetId}. Assign it to an image or icon widget.` : undefined });
        setPath('');
      })
      .catch((err: Error & { hint?: string }) => toast(err.message || 'Image import failed', { kind: 'error', detail: err.hint }))
      .finally(() => setBusy(false));
  };
  return (
    <div className="fm-row fmc-import">
      <TextInput value={path} onChange={setPath} placeholder="Path to a PNG file" aria-label="PNG file path" onKeyDown={(e) => { if (e.key === 'Enter') submit(); }} />
      <Button icon={<FileUp size={14} />} disabled={!path.trim() || busy} onClick={submit}>Import</Button>
    </div>
  );
}

/** Left panel: draggable widget types, saved components and image import. */
export function WidgetLibrary() {
  const open = useProjectSelector(() => true, false);
  const compSig = useProjectSelector((p) => Object.values(p.components).map((c) => `${c.id}\u0001${c.name}\u0001${c.root.type}\u0001${c.root.w}x${c.root.h}`).join('\u0002'), '');
  const components = useMemo(() => (compSig ? compSig.split('\u0002').map((s) => { const [id, name, type, size] = s.split('\u0001'); return { id: id!, name: name ?? '', type: type ?? 'group', size: size ?? '' }; }) : []), [compSig]);
  const defs = useMemo(() => listWidgetDefs(), []);
  const categories = useMemo(() => [...new Set(defs.map((d) => d.category))], [defs]);
  if (!open) return <EmptyState title="No project open" />;
  return (
    <div className="fmc-library" data-testid="widget-library">
      {categories.map((cat) => (
        <Section key={cat} title={CATEGORY_LABEL[cat] ?? cat}>
          <div className="fmc-tiles">
            {defs.filter((d) => d.category === cat).map((d) => (
              <div
                key={d.type} className="fmc-tile" draggable role="button" tabIndex={0} data-widget-type={d.type} title={`${d.description}\nDrag onto the canvas, or double-click to add at the centre.`}
                onDragStart={(e) => startDrag(e, { type: d.type })} onDoubleClick={() => canvasActions.addAt({ type: d.type })}
                onKeyDown={(e) => { if (e.key === 'Enter') canvasActions.addAt({ type: d.type }); }}
              >
                {TYPE_ICONS[d.type]}
                <span>{d.label}</span>
              </div>
            ))}
          </div>
        </Section>
      ))}
      <Section title="Components">
        {components.length === 0 ? (
          <div className="fm-empty fmc-hint">Select widgets on the canvas and choose "Save as component" to reuse them here.</div>
        ) : (
          <ul className="fm-list">
            {components.map((c) => (
              <li
                key={c.id} className="fm-list-item fmc-component" draggable data-component={c.id} title="Drag onto the canvas, or double-click to add at the centre."
                onDragStart={(e) => startDrag(e, { componentId: c.id })} onDoubleClick={() => canvasActions.addAt({ componentId: c.id })}
              >
                <ComponentIcon size={14} />
                <span className="fmc-grow">{c.name}</span>
                <span className="fmc-muted">{c.size}</span>
                <IconButton label={`Delete component "${c.name}"`} onClick={() => commit(cmd.removeComponent(c.id))}><Trash2 size={13} /></IconButton>
              </li>
            ))}
          </ul>
        )}
      </Section>
      <Section title="Import image">
        <ImportImage />
        <div className="fmc-hint">PNG files are copied into the project and converted to RGB565 (or 1-bit for icons).</div>
      </Section>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// LayersPanel
// ---------------------------------------------------------------------------------------------

/** Left panel: layers of the current screen, top-most first. Does not re-render on pure moves. */
export function LayersPanel() {
  const open = useProjectSelector(() => true, false);
  const screenId = useCurrentScreenId();
  const sig = useProjectSelector((p) => (screenId && p.screens[screenId] ? layerSignature(p.screens[screenId]!.widgets) : ''), '');
  const selected = useSel((s) => s.widgetIds);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [dropOn, setDropOn] = useState<string | null>(null);
  const rows = useMemo(() => {
    const p = getProject();
    return p && screenId && p.screens[screenId] ? layerRows(p.screens[screenId]!.widgets) : [];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig, screenId]);
  if (!open) return <EmptyState title="No project open" />;
  if (!screenId) return <EmptyState title="No screen selected" />;
  const edit = (id: string, patch: { name?: string; visible?: boolean; locked?: boolean }): void => {
    const p = getProject();
    if (p) run('Edit layer', () => commit(cmd.updateWidget(p, screenId, id, patch)));
  };
  const drop = (targetId: string, sourceId: string): void => {
    const p = getProject();
    const src = rows.find((r) => r.id === sourceId), dst = rows.find((r) => r.id === targetId);
    if (!p || !src || !dst || src.id === dst.id) return;
    if (src.parentId !== dst.parentId) { toast('Layers can only be reordered within the same group', { kind: 'warn' }); return; }
    run('Reorder', () => commit(cmd.reorderWidget(p, screenId, src.id, dst.index)));
  };
  return (
    <div className="fmc-layers" data-testid="layers-panel">
      {rows.length === 0 ? <EmptyState title="No widgets">Drag a widget from the library onto the canvas.</EmptyState> : (
        <ul className="fm-list" role="listbox" aria-multiselectable aria-label="Layers">
          {rows.map((r) => (
            <li
              key={r.id} role="option" aria-selected={selected.includes(r.id)} data-layer={r.id}
              className={cx('fm-list-item', 'fmc-layer', selected.includes(r.id) && 'is-selected', dropOn === r.id && 'fmc-drop', !r.visible && 'fmc-dim')}
              style={{ paddingLeft: 6 + r.depth * 14 }}
              draggable={renaming !== r.id}
              onDragStart={(e) => { e.dataTransfer.setData(LAYER_MIME, r.id); e.dataTransfer.effectAllowed = 'move'; }}
              onDragOver={(e) => { if (Array.from(e.dataTransfer.types).includes(LAYER_MIME)) { e.preventDefault(); if (dropOn !== r.id) setDropOn(r.id); } }}
              onDragLeave={() => { if (dropOn === r.id) setDropOn(null); }}
              onDrop={(e) => { e.preventDefault(); setDropOn(null); drop(r.id, e.dataTransfer.getData(LAYER_MIME)); }}
              onClick={(e) => useSelection.getState().selectWidgets([r.id], e.shiftKey || e.ctrlKey || e.metaKey)}
              onDoubleClick={() => setRenaming(r.id)}
            >
              <span className="fmc-layer-icon">{TYPE_ICONS[r.type as WidgetType] ?? <Box size={16} />}</span>
              {renaming === r.id ? (
                <TextInput className="fmc-grow" value={r.name} autoFocus aria-label="Layer name" onCommit={(v) => { if (v.trim()) edit(r.id, { name: v.trim() }); }} onBlur={() => setRenaming(null)} onClick={(e) => e.stopPropagation()} />
              ) : <span className="fmc-grow fmc-ellipsis" title={`${r.name} (${r.type})`}>{r.name}</span>}
              {r.focusIndex != null ? <Badge tone="muted" title="Hardware focus index">{r.focusIndex}</Badge> : null}
              <IconButton label={r.visible ? 'Hide' : 'Show'} onClick={(e) => { e.stopPropagation(); edit(r.id, { visible: !r.visible }); }}>{r.visible ? <Eye size={13} /> : <EyeOff size={13} />}</IconButton>
              <IconButton label={r.locked ? 'Unlock' : 'Lock'} active={r.locked} onClick={(e) => { e.stopPropagation(); edit(r.id, { locked: !r.locked }); }}>{r.locked ? <Lock size={13} /> : <LockOpen size={13} />}</IconButton>
              <IconButton label="Delete" onClick={(e) => { e.stopPropagation(); const p = getProject(); if (p) run('Delete', () => { commit(cmd.removeWidgets(p, screenId, [r.id])); select(useSelection.getState().widgetIds.filter((id) => id !== r.id)); }); }}><Trash2 size={13} /></IconButton>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// WidgetInspector
// ---------------------------------------------------------------------------------------------

const hexOrBlack = (v: unknown): string => (typeof v === 'string' && /^#?[0-9a-fA-F]{6}$/.test(v) ? (v.startsWith('#') ? v : `#${v}`) : typeof v === 'string' && /^#?[0-9a-fA-F]{3}$/.test(v) ? '#' + v.replace('#', '').split('').map((c) => c + c).join('') : '#000000');
const fmtBytes = (n: number): string => (n >= 1024 ? `${(n / 1024).toFixed(1)} KB` : `${n} B`);

function JsonField({ field, value, onCommit }: { field: FieldDesc; value: unknown; onCommit: (v: unknown) => void }) {
  const text = useMemo(() => JSON.stringify(value ?? null), [value]);
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const commit = (): void => {
    if (draft === null) return;
    let parsed: unknown;
    try { parsed = JSON.parse(draft); } catch (e) { setError(`Not valid JSON: ${e instanceof Error ? e.message : String(e)}`); return; }
    if (field.schema) {
      const r = field.schema.safeParse(parsed);
      if (!r.success) { setError(r.error.issues.slice(0, 3).map((i) => `${i.path.join('.') || 'value'}: ${i.message}`).join('; ')); return; }
      parsed = r.data;
    }
    setError(null);
    setDraft(null);
    if (JSON.stringify(parsed) !== text) onCommit(parsed);
  };
  return (
    <span className="fmc-json">
      <textarea
        className="fm-input fmc-textarea" spellCheck={false} rows={3} aria-label={field.label} value={draft ?? text}
        onChange={(e) => setDraft(e.target.value)} onBlur={commit}
        onKeyDown={(e) => { if (e.key === 'Escape') { setDraft(null); setError(null); e.stopPropagation(); } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) commit(); }}
      />
      {error ? <span className="fmc-error" role="alert">{error}</span> : null}
    </span>
  );
}

function PropControl({ field, value, project, onChange }: { field: FieldDesc; value: unknown; project: Project; onChange: (v: unknown, coalesce?: string) => void }) {
  const scrub = useRef<string | null>(null);
  switch (field.type) {
    case 'number': case 'int': {
      const step = field.step ?? (field.type === 'int' ? 1 : 0.01);
      return (
        <NumberInput
          aria-label={field.label} value={typeof value === 'number' ? value : Number(field.default) || 0} min={field.min} max={field.max} step={step}
          precision={field.type === 'int' ? 0 : undefined}
          onScrubStart={() => { scrub.current = newId('g'); }} onScrubEnd={() => { scrub.current = null; }}
          onChange={(v) => onChange(field.type === 'int' ? Math.round(v) : v, scrub.current ?? undefined)}
        />
      );
    }
    case 'bool': return <Checkbox checked={value === true} onChange={(v) => onChange(v)} aria-label={field.label} />;
    case 'enum': case 'font': case 'icon': {
      const options = field.type === 'font' ? FONT_OPTIONS : (field.options ?? []);
      const cur = typeof value === 'string' ? value : String(field.default ?? '');
      return <Select aria-label={field.label} value={cur} options={options.includes(cur) ? options : [...options, cur]} onChange={(v) => onChange(v)} />;
    }
    case 'color': {
      const cur = typeof value === 'string' ? value : '';
      const none = cur === '' || cur === 'none' || cur === 'transparent';
      const shown = none ? '' : quantizeHex(cur);
      return (
        <span className="fm-row fmc-color">
          <input type="color" className="fmc-swatch" aria-label={`${field.label} colour`} value={hexOrBlack(cur)} onChange={(e) => onChange(e.target.value.toUpperCase(), 'color')} />
          <TextInput value={cur} placeholder="none" aria-label={`${field.label} hex`} onCommit={(v) => { const t = v.trim(); if (t === '' || /^#?([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(t)) onChange(t === '' ? '' : (t.startsWith('#') ? t : `#${t}`).toUpperCase()); else toast('Use #RRGGBB or leave empty for none', { kind: 'warn' }); }} />
          <IconButton label="No colour" active={none} onClick={() => onChange('')}><X size={12} /></IconButton>
          {!none && shown.toUpperCase() !== hexOrBlack(cur).toUpperCase() ? <span className="fmc-muted" title="RGB565 colour the panel will show">{shown}</span> : null}
        </span>
      );
    }
    case 'asset': {
      const cur = typeof value === 'string' ? value : '';
      const opts: SelectOption[] = [{ value: '', label: '(none)' }, ...Object.values(project.assets).filter((a) => a.kind === 'image' || a.kind === 'icon' || a.kind === 'sprite').map((a) => ({ value: a.id, label: `${a.name}${a.width ? ` (${a.width}x${a.height})` : ''}` }))];
      if (cur && !opts.some((o) => o.value === cur)) opts.push({ value: cur, label: `${cur} (missing)` });
      return <Select aria-label={field.label} value={cur} options={opts} onChange={(v) => onChange(v)} />;
    }
    case 'json': return <JsonField field={field} value={value} onCommit={(v) => onChange(v)} />;
    case 'text':
      return <MultilineText label={field.label} value={typeof value === 'string' ? value : ''} onCommit={(v) => onChange(v)} />;
    default:
      return <TextInput aria-label={field.label} value={typeof value === 'string' ? value : ''} onCommit={(v) => onChange(v)} />;
  }
}
const FONT_OPTIONS: readonly string[] = FONT_IDS;

function MultilineText({ label, value, onCommit }: { label: string; value: string; onCommit: (v: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = (): void => { if (draft !== null && draft !== value) onCommit(draft); setDraft(null); };
  return (
    <textarea
      className="fm-input fmc-textarea" rows={2} spellCheck={false} aria-label={label} value={draft ?? value}
      onChange={(e) => setDraft(e.target.value)} onBlur={commit}
      onKeyDown={(e) => { if (e.key === 'Escape') { setDraft(null); e.stopPropagation(); } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) commit(); }}
    />
  );
}

const VALUE_SOURCES: readonly Binding['source'][] = ['param', 'midi', 'device', 'state', 'storage', 'audio', 'const'];
const ARRAY_SOURCES: readonly Binding['source'][] = ['audio', 'storage'];
const SOURCE_LABEL: Record<Binding['source'], string> = { param: 'Parameter', audio: 'Audio tap', midi: 'MIDI', device: 'Device state', storage: 'Storage', state: 'State variable', const: 'Constant' };

function defaultRef(source: Binding['source'], project: Project): string {
  switch (source) {
    case 'param': return paramRefOptions(project)[0]?.value ?? '';
    case 'midi': return 'cc:1';
    case 'device': return 'battery';
    case 'state': return project.flow.variables[0]?.name ?? '';
    case 'audio': { const g = Object.keys(project.graphs)[0]; return g ? `${g}.out` : ''; }
    case 'const': return '0';
    default: return '';
  }
}

/**
 * Map a binding starts with when "Map range" is switched on: the source's natural range (MIDI CC 0..127,
 * pitch bend -8192..8191, a parameter's min..max, battery 0..100; 0..1 for sources without one) onto the
 * widget's min..max, so switching the map on does not change what the widget shows.
 */
export function defaultMap(binding: Binding, widget: Widget, project: Project): NonNullable<Binding['map']> {
  const [inMin, inMax] = sourceRange(binding, project);
  const lo = Number(widget.props?.min ?? 0), hi = Number(widget.props?.max ?? 1);
  return { inMin, inMax, outMin: Number.isFinite(lo) ? lo : 0, outMax: Number.isFinite(hi) ? hi : 1 };
}

function BindingEditor({ project, screenId, widget, prop, kind }: { project: Project; screenId: string; widget: Widget; prop: string; kind: 'value' | 'array' }) {
  const binding = widget.bindings?.[prop];
  const set = (b: Binding | undefined): void => run('Bind', () => commit(cmd.setWidgetBinding(project, screenId, widget.id, prop, b)));
  const sources = kind === 'array' ? ARRAY_SOURCES : VALUE_SOURCES;
  if (!binding) {
    return (
      <div className="fmc-binding fmc-binding-empty">
        <Button icon={<Link size={12} />} title={`Bind "${prop}" to a data source`} onClick={() => { const source = kind === 'array' ? 'audio' : paramRefOptions(project).length ? 'param' : 'midi'; set({ source, ref: defaultRef(source, project) }); }}>Bind</Button>
      </div>
    );
  }
  const problem = checkBindingRef(binding, project);
  let options: SelectOption[] | null = null;
  if (binding.source === 'param') options = paramRefOptions(project);
  else if (binding.source === 'midi') options = midiRefOptions();
  else if (binding.source === 'device') { try { options = deviceRefs(project).map((r) => ({ value: r, label: r })); } catch { options = null; } }
  else if (binding.source === 'state') options = project.flow.variables.map((v) => ({ value: v.name, label: v.name }));
  if (options && !options.some((o) => o.value === binding.ref)) options = [...options, { value: binding.ref, label: binding.ref ? `${binding.ref} (unknown)` : '(choose)' }];
  const map = binding.map;
  const mapField = (key: 'inMin' | 'inMax' | 'outMin' | 'outMax', label: string): ReactNode => (
    <Field label={label}>
      <NumberInput aria-label={label} value={map?.[key] ?? 0} step={0.01} precision={3} onChange={(v, info) => { if (map && !info.scrubbing) set({ ...binding, map: { ...map, [key]: v } }); }} />
    </Field>
  );
  return (
    <div className="fmc-binding" data-binding={prop}>
      <div className="fm-row">
        <Select aria-label="Binding source" value={binding.source} options={sources.map((s) => ({ value: s, label: SOURCE_LABEL[s] }))} onChange={(source) => set({ ...binding, source, ref: defaultRef(source, project) })} />
        <IconButton label="Remove binding" onClick={() => set(undefined)}><Unlink size={12} /></IconButton>
      </div>
      {options ? (
        <Select aria-label="Binding reference" value={binding.ref} options={options} onChange={(ref) => set({ ...binding, ref })} />
      ) : (
        <TextInput
          aria-label="Binding reference" value={binding.ref} onCommit={(ref) => set({ ...binding, ref: ref.trim() })}
          placeholder={binding.source === 'audio' ? '<graphId>.<tap>' : binding.source === 'const' ? 'number' : binding.source === 'storage' ? 'storage key' : 'reference'}
        />
      )}
      {problem ? <div className="fmc-error" role="alert">{problem}</div> : null}
      {kind === 'value' ? (
        <>
          <Checkbox
            checked={!!map} label="Map range"
            title="Map a source range onto a value range (starts from the source's natural range, e.g. 0..127 for a MIDI CC)"
            onChange={(on) => set(on ? { ...binding, map: defaultMap(binding, widget, project) } : { source: binding.source, ref: binding.ref, ...(binding.format ? { format: binding.format } : {}) })}
          />
          {map ? <div className="fmc-map">{mapField('inMin', 'Source min')}{mapField('inMax', 'Source max')}{mapField('outMin', 'Value min')}{mapField('outMax', 'Value max')}</div> : null}
          <Field label="Format" title={'printf-style: "%d", "%.1f Hz", "%+d st"'}>
            <TextInput aria-label="Number format" value={binding.format ?? ''} placeholder="%d" onCommit={(v) => { const { format: _old, ...rest } = binding; set(v.trim() ? { ...rest, format: v } : rest); }} />
          </Field>
        </>
      ) : null}
    </div>
  );
}

function CostSummary({ cost, widgetId }: { cost: ScreenCost | null; widgetId: string }) {
  const c = cost?.widgets.find((w) => w.widgetId === widgetId);
  if (!c) return <div className="fmc-muted">Cost is estimated for top-level widgets.</div>;
  return (
    <dl className="fmc-facts">
      <dt>Display list</dt><dd>{c.ops} ops · {fmtBytes(c.romBytes)} ROM</dd>
      <dt>Assets</dt><dd>{fmtBytes(c.assetBytes)}</dd>
      <dt>RAM</dt><dd>{fmtBytes(c.ramBytes)} ({c.liveBindings} live binding{c.liveBindings === 1 ? '' : 's'})</dd>
      <dt>Draw cost</dt><dd title="Relative units: approximate pixels visited per full redraw">{c.drawCost}</dd>
      <dt>Dirty bands</dt><dd>{c.bands.length ? `${c.bands.length} (${c.bands[0]}–${c.bands[c.bands.length - 1]})` : 'none (off screen)'}</dd>
    </dl>
  );
}

function useScreenCost(project: Project | null, screenId: string | null, screen: Screen | undefined): ScreenCost | null {
  const settled = useDebounced(screen, 200);
  return useMemo(() => {
    if (!project || !screenId || !settled || project.screens[screenId] !== settled) return null;
    try { return estimateScreenCost(project, screenId); } catch { return null; }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settled, screenId]);
}

function MultiInspector({ project, screenId, screen, ids }: { project: Project; screenId: string; screen: Screen; ids: string[] }) {
  const bounds = selectionBounds(screen.widgets, ids);
  const top = screen.widgets.filter((w) => ids.includes(w.id));
  const moveTo = (axis: 'x' | 'y', v: number): void => {
    if (!bounds) return;
    const d = Math.round(v) - bounds[axis];
    if (d !== 0) run('Move', () => commit(cmd.setWidgetRects(project, screenId, top.filter((w) => !w.locked).map((w) => rectPatch(w.id, axis, w[axis] + d)), 'Move widgets', `multi:${axis}:${ids.join(',')}`)));
  };
  return (
    <div className="fmc-inspector" data-testid="widget-inspector">
      <Section title={`${ids.length} widgets selected`} collapsible={false}>
        <div className="fm-toolbar fmc-wrap"><AlignButtons count={top.length} /></div>
        {bounds ? (
          <div className="fmc-grid2">
            <Field label="X"><NumberInput aria-label="Selection X" value={bounds.x} step={1} onChange={(v) => moveTo('x', v)} /></Field>
            <Field label="Y"><NumberInput aria-label="Selection Y" value={bounds.y} step={1} onChange={(v) => moveTo('y', v)} /></Field>
            <Field label="W"><span className="fmc-muted">{bounds.w}</span></Field>
            <Field label="H"><span className="fmc-muted">{bounds.h}</span></Field>
          </div>
        ) : null}
        <div className="fm-row fmc-wrap">
          <Button icon={<GroupIcon size={14} />} onClick={canvasActions.group}>Group</Button>
          <Button icon={<Copy size={14} />} onClick={canvasActions.duplicate}>Duplicate</Button>
          <Button icon={<ComponentIcon size={14} />} onClick={canvasActions.saveAsComponent}>Save as component</Button>
          <Button variant="danger" icon={<Trash2 size={14} />} onClick={canvasActions.deleteSelection}>Delete</Button>
        </div>
      </Section>
    </div>
  );
}

/** Inspector for the selected widget(s): geometry, generated property fields, bindings and cost. */
export function WidgetInspector() {
  const screenId = useCurrentScreenId();
  const ids = useSel((s) => s.widgetIds);
  // during a canvas drag the screen snapshot is held (one render at the start and one at the end of the gesture)
  const gesture = useSyncExternalStore(subscribeGesture, isCanvasGestureActive, isCanvasGestureActive);
  const held = useRef<Screen | undefined>(undefined);
  const screen = useProjectSelector((p) => (gesture && held.current ? held.current : (held.current = screenId ? p.screens[screenId] : undefined)), undefined as Screen | undefined);
  // graphs / flow / assets feed the binding pickers
  useProjectSelector((p) => p.graphs, undefined as unknown);
  useProjectSelector((p) => p.assets, undefined as unknown);
  const project = getProject();
  const cost = useScreenCost(project, screenId, screen);
  const scrub = useRef<string | null>(null);
  if (!project || !screenId || !screen) return <EmptyState title="No screen selected" />;
  const present = ids.filter((id) => findWidget(screen.widgets, id));
  if (present.length === 0) return <EmptyState title="No widget selected">Click a widget on the canvas or in the layer list.</EmptyState>;
  if (present.length > 1) return <MultiInspector project={project} screenId={screenId} screen={screen} ids={present} />;
  const flat = findWidget(screen.widgets, present[0]!)!;
  const w = flat.widget;
  let def;
  try { def = getWidgetDef(w.type); } catch { return <EmptyState title={`Unknown widget type "${w.type}"`} />; }
  const setRect = (key: 'x' | 'y' | 'w' | 'h', v: number): void => {
    const value = key === 'w' ? Math.max(def.minSize.w, Math.round(v)) : key === 'h' ? Math.max(def.minSize.h, Math.round(v)) : Math.round(v);
    if (value === w[key]) return;
    const rects: RectPatch[] = [rectPatch(w.id, key, value)];
    if (w.type === 'group' && (key === 'w' || key === 'h')) rects.push(...scaleChildren(w, key === 'w' ? value : w.w, key === 'h' ? value : w.h));
    run('Edit', () => commit(cmd.setWidgetRects(project, screenId, rects, key === 'w' || key === 'h' ? 'Resize widget' : 'Move widget', scrub.current ? `rect:${w.id}:${key}:${scrub.current}` : undefined)));
  };
  const rectInput = (key: 'x' | 'y' | 'w' | 'h', label: string): ReactNode => (
    <Field label={label}>
      <NumberInput aria-label={label} value={w[key]} step={1} precision={0} min={key === 'w' || key === 'h' ? 1 : undefined} unit="px" onScrubStart={() => { scrub.current = newId('g'); }} onScrubEnd={() => { scrub.current = null; }} onChange={(v) => setRect(key, v)} />
    </Field>
  );
  const setProp = (key: string, value: unknown, coalesce?: string): void =>
    run('Edit', () => commit(cmd.setWidgetProp(project, screenId, w.id, key, value, coalesce ? `prop:${w.id}:${key}:${coalesce}` : undefined)));
  const groups = [...new Set(def.fields.map((f) => f.group ?? 'Properties'))];
  const bindable = bindableProps(w.type);
  return (
    <div className="fmc-inspector" data-testid="widget-inspector" data-widget={w.id}>
      <Section title={`${def.label}`} collapsible={false}>
        <Field label="Name"><TextInput aria-label="Widget name" value={w.name} onCommit={(v) => { if (v.trim()) run('Rename', () => commit(cmd.updateWidget(project, screenId, w.id, { name: v.trim() }))); }} /></Field>
        <div className="fmc-grid2">{rectInput('x', 'X')}{rectInput('y', 'Y')}{rectInput('w', 'W')}{rectInput('h', 'H')}</div>
        {flat.parentId ? <div className="fmc-muted">Position is relative to its group; absolute ({flat.abs.x}, {flat.abs.y}).</div> : null}
        <div className="fm-row">
          <Checkbox checked={w.visible !== false} label="Visible" onChange={(v) => run('Edit', () => commit(cmd.updateWidget(project, screenId, w.id, { visible: v })))} />
          <Checkbox checked={!!w.locked} label="Locked" onChange={(v) => run('Edit', () => commit(cmd.updateWidget(project, screenId, w.id, { locked: v })))} />
        </div>
        <Field label="Focus" title="Order in which hardware buttons / encoders reach this widget (the device has no touchscreen)">
          <span className="fm-row">
            <Checkbox checked={w.focusIndex != null} aria-label="Focusable" onChange={(on) => run('Edit', () => commit(canvasCmd.patchWidget(project, screenId, w.id, { focusIndex: on ? flattenWidgets(screen.widgets).reduce((m, f) => Math.max(m, (f.widget.focusIndex ?? -1) + 1), 0) : null })))} />
            {w.focusIndex != null ? <NumberInput aria-label="Focus index" value={w.focusIndex} min={0} max={999} step={1} precision={0} onChange={(v, info) => { if (!info.scrubbing) run('Edit', () => commit(canvasCmd.patchWidget(project, screenId, w.id, { focusIndex: Math.round(v) }))); }} /> : <span className="fmc-muted">not reachable by hardware navigation</span>}
          </span>
        </Field>
        {w.componentId ? <div className="fmc-muted">Instance of component "{project.components[w.componentId]?.name ?? w.componentId}" (an editable copy).</div> : null}
      </Section>
      {groups.map((gname) => (
        <Section key={gname} title={gname}>
          {def.fields.filter((f) => (f.group ?? 'Properties') === gname).map((f) => {
            const bound = !!w.bindings?.[f.key];
            const kind = bindable.find((b) => b.key === f.key)?.kind;
            return (
              <div key={f.key} className="fmc-prop" data-prop={f.key}>
                <Field label={f.label} title={f.help} stacked={f.type === 'json' || f.type === 'text'}>
                  {bound && kind === 'value' ? <Badge tone="accent" title="Driven by the binding below">bound</Badge> : <PropControl field={f} value={(w.props ?? {})[f.key]} project={project} onChange={(v, c) => setProp(f.key, v, c)} />}
                </Field>
                {kind ? <BindingEditor project={project} screenId={screenId} widget={w} prop={f.key} kind={kind} /> : null}
              </div>
            );
          })}
        </Section>
      ))}
      {w.type === 'group' ? (
        <Section title="Group"><div className="fm-row"><Button icon={<Ungroup size={14} />} onClick={canvasActions.ungroup}>Ungroup</Button><span className="fmc-muted">{w.children?.length ?? 0} children</span></div></Section>
      ) : null}
      <Section title="Resource cost (estimate)" defaultOpen={false}>
        <CostSummary cost={cost} widgetId={flat.topId} />
      </Section>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// ScreenInspector
// ---------------------------------------------------------------------------------------------

const SCREEN_KINDS: readonly Screen['kind'][] = ['screen', 'menu', 'dialog', 'mode', 'overlay'];
const SEVERITY_TONE: Record<Finding['severity'], 'danger' | 'warn' | 'muted'> = { error: 'danger', warning: 'warn', info: 'muted' };

function DisplayFacts({ project }: { project: Project }) {
  let profile;
  try { profile = getHardwareProfile(project.hardwareProfileId); } catch (err) { return <div className="fmc-error">{err instanceof Error ? err.message : String(err)}</div>; }
  const d = profile.display;
  const rows: { label: string; fact: { value: unknown; confidence: string; evidence?: string }; unit?: string }[] = [
    { label: 'Width', fact: d.width, unit: 'px' }, { label: 'Height', fact: d.height, unit: 'px' }, { label: 'Colour format', fact: d.colorFormat },
    { label: 'Controller', fact: d.controller }, { label: 'Refresh', fact: d.refreshHz, unit: 'Hz' }, { label: 'Touchscreen', fact: d.touch },
  ];
  const override = project.settings['display.bandRows'];
  const hasOverride = typeof override === 'number' && override >= 1;
  return (
    <dl className="fmc-facts" data-testid="display-facts">
      {rows.map((r) => (
        <div key={r.label} className="fmc-fact">
          <dt>{r.label}</dt>
          <dd>
            {r.fact.value == null ? 'unknown' : typeof r.fact.value === 'boolean' ? (r.fact.value ? 'yes' : 'no') : `${String(r.fact.value)}${r.unit ? ` ${r.unit}` : ''}`}{' '}
            <ConfidenceBadge level={r.fact.value == null ? 'unknown' : (r.fact.confidence as Parameters<typeof ConfidenceBadge>[0]['level'])} evidence={r.fact.evidence} />
          </dd>
        </div>
      ))}
      <div className="fmc-fact">
        <dt>Band rows</dt>
        <dd>
          {hasOverride ? `${Math.floor(override as number)} ` : `${DEFAULT_BAND_ROWS} `}
          {hasOverride ? <Badge tone="accent" title='Project setting "display.bandRows"'>project override</Badge> : <ConfidenceBadge level="verified-source" evidence="m-vave/fm1_open app/screen.c:33-35,44; sdk/include/fm1.h:131-139 — no full framebuffer, 16-row band buffer" />}
        </dd>
      </div>
    </dl>
  );
}

/** Inspector for the current screen: settings, cost, validation findings, focus order and display facts. */
export function ScreenInspector() {
  const screenId = useCurrentScreenId();
  const screen = useProjectSelector((p) => (screenId ? p.screens[screenId] : undefined), undefined as Screen | undefined);
  const instrSig = useProjectSelector((p) => Object.values(p.instruments).map((i) => `${i.id}\u0001${i.name}`).join('\u0002'), '');
  const project = getProject();
  const settled = useDebounced(screen, 200);
  const cost = useScreenCost(project, screenId, screen);
  const findings = useMemo(() => {
    if (!project || !screenId || !settled || project.screens[screenId] !== settled) return null;
    try { return validateScreen(project, screenId); } catch { return null; }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settled, screenId]);
  if (!project || !screenId || !screen) return <EmptyState title="No screen selected" />;
  const update = (patch: Parameters<typeof cmd.updateScreen>[1], coalesceKey?: string): void => run('Edit screen', () => commit({ ...cmd.updateScreen(screenId, patch), coalesceKey }));
  const instruments: SelectOption[] = [{ value: '', label: '(none)' }, ...(instrSig ? instrSig.split('\u0002').map((s) => { const [id, name] = s.split('\u0001'); return { value: id!, label: name ?? id! }; }) : [])];
  if (screen.instrumentId && !instruments.some((o) => o.value === screen.instrumentId)) instruments.push({ value: screen.instrumentId, label: `${screen.instrumentId} (missing)` });
  const t = cost?.total;
  return (
    <div className="fmc-inspector" data-testid="screen-inspector" data-screen={screenId}>
      <Section title="Screen" collapsible={false}>
        <Field label="Name"><TextInput aria-label="Screen name" value={screen.name} onCommit={(v) => { if (v.trim()) update({ name: v.trim() }); }} /></Field>
        <Field label="Kind"><Select aria-label="Screen kind" value={screen.kind} options={SCREEN_KINDS} onChange={(kind) => update({ kind })} /></Field>
        <Field label="Background">
          <span className="fm-row fmc-color">
            <input type="color" className="fmc-swatch" aria-label="Background colour" value={hexOrBlack(screen.background)} onChange={(e) => update({ background: e.target.value.toUpperCase() }, `screen-bg:${screenId}`)} />
            <TextInput aria-label="Background hex" value={screen.background} onCommit={(v) => { const s = v.trim(); if (/^#?([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(s)) update({ background: (s.startsWith('#') ? s : `#${s}`).toUpperCase() }); else toast('Use #RRGGBB', { kind: 'warn' }); }} />
            {quantizeHex(screen.background).toUpperCase() !== hexOrBlack(screen.background).toUpperCase() ? <span className="fmc-muted" title="RGB565 colour the panel will show">{quantizeHex(screen.background)}</span> : null}
          </span>
        </Field>
        <Field label="Instrument"><Select aria-label="Instrument" value={screen.instrumentId ?? ''} options={instruments} onChange={(v) => update({ instrumentId: v || undefined })} /></Field>
        <Field label="Notes" stacked><MultilineText label="Notes" value={screen.notes ?? ''} onCommit={(v) => update({ notes: v || undefined })} /></Field>
      </Section>
      <Section title="Hardware focus order">
        <div className="fmc-muted">The device has no touchscreen: buttons and encoders move focus in this order.</div>
        <div className="fm-row fmc-wrap">
          <Button onClick={() => canvasActions.autoFocus('rows')}>Auto (rows)</Button>
          <Button onClick={() => canvasActions.autoFocus('columns')}>Auto (columns)</Button>
          <Button onClick={canvasActions.clearFocus}>Clear</Button>
          <Checkbox checked={getCanvasUi().showFocus} label="Show on canvas" onChange={(v) => setCanvasUi({ showFocus: v })} />
        </div>
      </Section>
      <Section title="Resource cost (estimate)">
        {t ? (
          <dl className="fmc-facts">
            <dt>Flash</dt><dd>{fmtBytes(t.romBytes)} (display list {fmtBytes(t.displayListBytes)}, fonts {fmtBytes(t.fontBytes)}, images {fmtBytes(t.assetBytes)}, tables {fmtBytes(t.tableBytes)})</dd>
            <dt>RAM</dt><dd>{fmtBytes(t.ramBytes)} + band buffer {fmtBytes(t.bandBufferBytes)}</dd>
            <dt>Ops / slots</dt><dd>{t.ops} ops · {t.slots} live binding slot{t.slots === 1 ? '' : 's'}</dd>
            <dt>Draw cost</dt><dd title="Relative units: approximate pixels visited per full redraw">{t.drawCost}</dd>
            <dt>Bands touched</dt><dd>{t.bandsTouched} of {t.bandCount}</dd>
            <dt>Fonts</dt><dd>{cost!.fonts.join(', ') || 'none'}</dd>
          </dl>
        ) : <div className="fmc-muted">Estimating…</div>}
        <div className="fmc-muted">Estimates from the compiled display list; not measured on a device.</div>
      </Section>
      <Section title={`Validation${findings ? ` (${findings.filter((f) => f.severity !== 'info').length})` : ''}`}>
        {!findings ? <div className="fmc-muted">Checking…</div> : findings.length === 0 ? <div className="fmc-muted">No problems found.</div> : (
          <ul className="fm-list fmc-findings">
            {findings.map((f, i) => (
              <li key={i} className={cx('fm-list-item', 'fmc-finding', f.widgetId && 'fmc-clickable')} onClick={() => { if (f.widgetId) select([f.widgetId]); }} title={f.widgetId ? 'Click to select the widget' : undefined}>
                <Badge tone={SEVERITY_TONE[f.severity]}>{f.severity}</Badge>
                <span>{f.message}</span>
              </li>
            ))}
          </ul>
        )}
      </Section>
      <Section title="Display (hardware profile)">
        <DisplayFacts project={project} />
      </Section>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Registration and styles
// ---------------------------------------------------------------------------------------------

/** Register the canvas panels and inspectors with the shell. Safe to call more than once. */
export function registerCanvasUi(): void {
  registerPanels([
    { id: 'canvas.screenEditor', title: 'Screen', component: ScreenEditor, location: 'center', workspaces: ['screens', 'motion', 'instruments'], order: 10 },
    { id: 'canvas.widgetLibrary', title: 'Widgets', component: WidgetLibrary, location: 'left', workspaces: ['screens', 'motion', 'instruments'], order: 20 },
    { id: 'canvas.layers', title: 'Layers', component: LayersPanel, location: 'left', workspaces: ['screens', 'motion', 'instruments'], order: 30 },
  ]);
  registerInspector('widget', WidgetInspector);
  registerInspector('screen', ScreenInspector);
}

/** Extra styles for the canvas panels (the shell injects this once). */
export const canvasCss = `
.fmc-editor { display: flex; flex-direction: column; height: 100%; min-height: 0; background: var(--fm-bg); color: var(--fm-text); }
.fmc-screen-tabs { flex: 0 0 auto; overflow-x: auto; align-items: center; }
.fmc-tab-rename { width: 120px; }
.fmc-toolbar { flex: 0 0 auto; flex-wrap: wrap; gap: 2px; align-items: center; }
.fmc-toolbar .fmc-zoom { width: 64px; }
.fmc-toolbar .fmc-grid { width: 64px; }
.fmc-navbar { flex: 0 0 auto; flex-wrap: wrap; gap: 2px; align-items: center; border-top: 1px solid var(--fm-border); }
.fmc-navstatus { margin-left: 6px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
.fmc-sep { width: 1px; align-self: stretch; margin: 2px 4px; background: var(--fm-border); }
.fmc-viewport { position: relative; flex: 1 1 auto; min-height: 120px; overflow: hidden; outline: none; touch-action: none; user-select: none;
  background-color: var(--fm-bg);
  background-image: linear-gradient(45deg, rgba(128,128,128,.08) 25%, transparent 25%, transparent 75%, rgba(128,128,128,.08) 75%),
    linear-gradient(45deg, rgba(128,128,128,.08) 25%, transparent 25%, transparent 75%, rgba(128,128,128,.08) 75%);
  background-size: 16px 16px; background-position: 0 0, 8px 8px; }
.fmc-viewport:focus-visible { box-shadow: inset 0 0 0 1px var(--fm-accent); }
.fmc-pixels { position: absolute; left: 0; top: 0; image-rendering: pixelated; image-rendering: crisp-edges; image-rendering: pixelated; pointer-events: none; }
.fmc-overlay { position: absolute; left: 0; top: 0; pointer-events: none; }
.fmc-status { flex: 0 0 auto; padding: 2px 8px; font-size: 11px; color: var(--fm-muted); border-top: 1px solid var(--fm-border); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.fmc-library, .fmc-layers, .fmc-inspector { height: 100%; overflow: auto; }
.fmc-tiles { display: grid; grid-template-columns: repeat(auto-fill, minmax(72px, 1fr)); gap: 4px; }
.fmc-tile { display: flex; flex-direction: column; align-items: center; gap: 3px; padding: 6px 2px; border: 1px solid var(--fm-border); border-radius: 4px;
  background: var(--fm-panel); font-size: 11px; text-align: center; cursor: grab; user-select: none; }
.fmc-tile:hover, .fmc-tile:focus-visible { border-color: var(--fm-accent); outline: none; }
.fmc-component { cursor: grab; display: flex; align-items: center; gap: 6px; }
.fmc-import { gap: 4px; }
.fmc-import .fm-input { flex: 1 1 auto; min-width: 0; }
.fmc-hint { font-size: 11px; color: var(--fm-muted); padding: 4px 2px; text-align: left; }
.fmc-layer { display: flex; align-items: center; gap: 4px; cursor: default; }
.fmc-layer.fmc-drop { box-shadow: inset 0 2px 0 var(--fm-accent); }
.fmc-layer.fmc-dim .fmc-grow { opacity: .5; }
.fmc-layer-icon { display: inline-flex; color: var(--fm-muted); }
.fmc-grow { flex: 1 1 auto; min-width: 0; }
.fmc-ellipsis { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.fmc-muted { color: var(--fm-muted); font-size: 11px; }
.fmc-error { color: var(--fm-danger); font-size: 11px; }
.fmc-wrap { flex-wrap: wrap; }
.fmc-grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 2px 8px; }
.fmc-prop { padding: 1px 0; }
.fmc-color { gap: 4px; align-items: center; }
.fmc-color .fm-input { width: 76px; }
.fmc-swatch { width: 24px; height: 20px; padding: 0; border: 1px solid var(--fm-border); background: none; }
.fmc-textarea { width: 100%; min-height: 40px; resize: vertical; font-family: ui-monospace, Consolas, monospace; font-size: 11px; }
.fmc-json { display: flex; flex-direction: column; gap: 2px; width: 100%; }
.fmc-binding { margin: 2px 0 6px 12px; padding: 4px 6px; border-left: 2px solid var(--fm-accent); display: flex; flex-direction: column; gap: 3px; }
.fmc-binding-empty { border-left-color: var(--fm-border); padding: 0 6px; }
.fmc-binding .fm-select, .fmc-binding .fm-input { min-width: 0; flex: 1 1 auto; }
.fmc-map { display: grid; grid-template-columns: 1fr 1fr; gap: 2px 8px; }
.fmc-facts { display: grid; grid-template-columns: max-content 1fr; gap: 2px 10px; margin: 0; font-size: 12px; }
.fmc-facts dt { color: var(--fm-muted); }
.fmc-facts dd { margin: 0; }
.fmc-fact { display: contents; }
.fmc-findings .fmc-finding { display: flex; gap: 6px; align-items: flex-start; font-size: 12px; white-space: normal; }
.fmc-clickable { cursor: pointer; }
`;

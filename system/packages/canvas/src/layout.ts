/**
 * Screen analysis for agents and small models: a compact text description, validation findings, and the
 * deterministic half of image-to-interface (`fromLayoutSpec`): a rough structured layout — as a vision
 * model or a person would write it from a reference image — becomes real, editable widgets.
 */
import { z } from 'zod';
import { Binding, WidgetType, type Project, type Widget } from '@fm1box/project-model';
import { checkBindingRef, compileTemplate, screenGeometry, type ScreenGeometry } from './compile';
import { getFont, measureText } from './fonts';
import { assignFocusOrder, flattenWidgets, intersectionArea, isFocusable, rectOf, type IdGen, type Rect } from './geometry';
import { bindableProps, createWidget, getWidgetDef, validateProps } from './widgets';
import type { RasterImage } from './displaylist';

// ---------------------------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------------------------

export interface Finding {
  severity: 'error' | 'warning' | 'info';
  code:
    | 'off_screen' | 'partly_off_screen' | 'zero_size' | 'overlapping_focusables' | 'unbound_value' | 'missing_asset' | 'unknown_binding_ref'
    | 'unbindable_prop' | 'duplicate_focus_index' | 'not_focusable' | 'no_focus_order' | 'invalid_props' | 'duplicate_id' | 'render_warning' | 'empty_screen';
  widgetId?: string;
  widgetName?: string;
  message: string;
}

export interface ValidateOptions {
  /** Decoded assets; when given, an asset that failed to decode is reported as missing. */
  assets?: Record<string, RasterImage>;
  /** File-existence check for asset paths (node side). */
  assetFileExists?: (path: string) => boolean;
}

export function validateScreen(project: Project, screenId: string, opts: ValidateOptions = {}): Finding[] {
  const screen = project.screens[screenId];
  if (!screen) throw new Error(`Screen "${screenId}" not found`);
  const g = screenGeometry(project);
  const full: Rect = { x: 0, y: 0, w: g.width, h: g.height };
  const out: Finding[] = [];
  const flat = flattenWidgets(screen.widgets);
  const add = (severity: Finding['severity'], code: Finding['code'], w: Widget | null, message: string): void => {
    out.push({ severity, code, ...(w ? { widgetId: w.id, widgetName: w.name } : {}), message });
  };
  if (flat.length === 0) add('info', 'empty_screen', null, 'The screen has no widgets.');
  const seen = new Set<string>();
  const focusSeen = new Map<number, Widget>();
  for (const f of flat) {
    const w = f.widget;
    if (seen.has(w.id)) add('error', 'duplicate_id', w, `Widget id "${w.id}" is used more than once.`);
    seen.add(w.id);
    if (w.visible === false) continue;
    if (w.w <= 0 || w.h <= 0) add('error', 'zero_size', w, `"${w.name}" has zero size (${w.w}x${w.h}).`);
    else if (intersectionArea(f.abs, full) === 0) add('error', 'off_screen', w, `"${w.name}" at (${f.abs.x},${f.abs.y}) is entirely outside the ${g.width}x${g.height} screen.`);
    else if (intersectionArea(f.abs, full) < f.abs.w * f.abs.h) {
      const parts: string[] = [];
      if (f.abs.x < 0) parts.push(`left by ${-f.abs.x}`);
      if (f.abs.y < 0) parts.push(`top by ${-f.abs.y}`);
      if (f.abs.x + f.abs.w > g.width) parts.push(`right by ${f.abs.x + f.abs.w - g.width}`);
      if (f.abs.y + f.abs.h > g.height) parts.push(`bottom by ${f.abs.y + f.abs.h - g.height}`);
      add('warning', 'partly_off_screen', w, `"${w.name}" extends past the screen (${parts.join(', ')} px).`);
    }
    let def;
    try { def = getWidgetDef(w.type); } catch { add('error', 'invalid_props', w, `"${w.name}" has unknown type "${w.type}".`); continue; }
    for (const issue of validateProps(w.type, w.props ?? {})) add('warning', 'invalid_props', w, `"${w.name}" ${issue} (the default is used instead).`);
    const assetId = (w.props ?? {}).assetId;
    if (typeof assetId === 'string' && assetId) {
      const asset = project.assets[assetId];
      if (!asset) add('error', 'missing_asset', w, `"${w.name}" references asset "${assetId}", which is not in the project.`);
      else if (opts.assetFileExists && !opts.assetFileExists(asset.path)) add('error', 'missing_asset', w, `Asset file "${asset.path}" for "${w.name}" does not exist.`);
      else if (opts.assets && !opts.assets[assetId]) add('error', 'missing_asset', w, `Asset "${asset.name}" for "${w.name}" could not be decoded.`);
    } else if (w.type === 'image') add('warning', 'missing_asset', w, `Image "${w.name}" has no asset assigned.`);
    const bindable = bindableProps(w.type);
    for (const [prop, b] of Object.entries(w.bindings ?? {})) {
      if (!bindable.some((p) => p.key === prop)) { add('error', 'unbindable_prop', w, `"${w.name}": property "${prop}" cannot be bound (bindable: ${bindable.map((p) => p.key).join(', ') || 'none'}).`); continue; }
      const why = checkBindingRef(b, project);
      if (why) add('error', 'unknown_binding_ref', w, `"${w.name}".${prop}: ${why}.`);
    }
    if (def.valueProp && !(w.bindings ?? {})[def.valueProp]) add('warning', 'unbound_value', w, `${def.label} "${w.name}" is not bound to a data source; it will always show ${String((w.props ?? {})[def.valueProp] ?? 'its default')}.`);
    if (w.focusIndex != null) {
      const other = focusSeen.get(w.focusIndex);
      if (other) add('warning', 'duplicate_focus_index', w, `"${w.name}" and "${other.name}" share focus index ${w.focusIndex}.`);
      else focusSeen.set(w.focusIndex, w);
    } else if (def.focusable) add('info', 'not_focusable', w, `${def.label} "${w.name}" has no focus index, so hardware navigation cannot reach it.`);
  }
  const focusables = flat.filter((f) => f.widget.visible !== false && f.widget.focusIndex != null);
  for (let i = 0; i < focusables.length; i++) for (let j = i + 1; j < focusables.length; j++) {
    const a = focusables[i]!, b = focusables[j]!;
    const area = intersectionArea(a.abs, b.abs);
    if (area > 0) add('warning', 'overlapping_focusables', a.widget, `Focusable widgets "${a.widget.name}" and "${b.widget.name}" overlap by ${area} px.`);
  }
  if (flat.some((f) => f.widget.visible !== false && isFocusable(f.widget)) && focusables.length === 0) {
    add('info', 'no_focus_order', null, 'No widget has a focus index; run focus-order assignment so buttons / encoders can navigate this screen.');
  }
  try {
    for (const d of compileTemplate(project, screenId, { assets: opts.assets }).diagnostics) {
      if (/is not available$/.test(d.message)) continue; // already reported as missing_asset
      const w = flat.find((f) => f.widget.id === d.widgetId)?.widget ?? null;
      add('warning', 'render_warning', w, `${w ? `"${w.name}": ` : ''}${d.message}.`);
    }
  } catch (e) { add('error', 'render_warning', null, `The screen does not compile: ${e instanceof Error ? e.message : String(e)}`); }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Description
// ---------------------------------------------------------------------------------------------

const short = (s: unknown, n = 24): string => { const t = String(s).replace(/\s+/g, ' '); return t.length > n ? t.slice(0, n - 1) + '…' : t; };

function widgetDetail(w: Widget): string {
  const p = w.props ?? {};
  switch (w.type) {
    case 'text': return `"${short(p.text)}" font ${p.font ?? '6x8'}${p.scale && p.scale !== 1 ? ` x${p.scale}` : ''}`;
    case 'knob': case 'fader': case 'meter': return `value ${p.value ?? '?'} in [${p.min ?? 0}..${p.max ?? 1}]${p.label ? ` label "${short(p.label, 12)}"` : ''}`;
    case 'image': case 'icon': return p.assetId ? `asset ${p.assetId}` : w.type === 'icon' ? `icon ${p.icon ?? 'play'}` : 'no asset';
    case 'list': return `${Array.isArray(p.items) ? p.items.length : 0} items`;
    case 'sequencer': return `${p.steps ?? 16} steps x ${p.rows ?? 1}`;
    case 'tracker': return `${p.rows ?? 8} rows x ${p.columns ?? 4} tracks`;
    case 'pianoroll': return `${Array.isArray(p.notes) ? p.notes.length : 0} notes, ${p.beats ?? 16} beats`;
    case 'group': return `${w.children?.length ?? 0} children`;
    case 'custom': return `${Array.isArray(p.ops) ? p.ops.length : 0} draw ops`;
    case 'rect': case 'ellipse': return [p.fill ? `fill ${p.fill}` : '', p.stroke ? `outline ${p.stroke}` : ''].filter(Boolean).join(' ');
    default: return '';
  }
}

/** One compact line per widget; used by `screen.get` and `screen.describe`. */
export function summarizeWidget(w: Widget, abs: Rect = rectOf(w)): string {
  const bind = Object.entries(w.bindings ?? {}).map(([k, b]) => `${k}<-${b.source}:${b.ref}`).join(' ');
  const flags = [w.visible === false ? 'hidden' : '', w.locked ? 'locked' : '', w.focusIndex != null ? `focus#${w.focusIndex}` : '', w.componentId ? `component ${w.componentId}` : ''].filter(Boolean).join(' ');
  return [`[${w.id}] ${w.type} "${short(w.name, 20)}" at (${abs.x},${abs.y}) ${abs.w}x${abs.h}`, widgetDetail(w), bind, flags].filter(Boolean).join(' | ');
}

/** Plain-text description of a screen's layout for models that cannot look at the picture. */
export function describeScreen(project: Project, screenId: string, opts: ValidateOptions & { maxWidgets?: number } = {}): string {
  const screen = project.screens[screenId];
  if (!screen) throw new Error(`Screen "${screenId}" not found`);
  const g = screenGeometry(project);
  const flat = flattenWidgets(screen.widgets);
  const max = opts.maxWidgets ?? 80;
  const lines: string[] = [];
  lines.push(`Screen "${screen.name}" [${screen.id}] kind=${screen.kind} ${g.width}x${g.height} ${g.colorFormat} background ${screen.background}; ${flat.length} widget(s), drawn back to front; origin top-left; no touchscreen (buttons/encoders only).`);
  flat.slice(0, max).forEach((f, i) => lines.push(`${String(i + 1).padStart(2)}. ${'  '.repeat(f.depth)}${summarizeWidget(f.widget, f.abs)}`));
  if (flat.length > max) lines.push(`    … ${flat.length - max} more widget(s) not listed`);
  const overlaps: string[] = [];
  const vis = flat.filter((f) => f.widget.visible !== false && f.widget.type !== 'group');
  for (let i = 0; i < vis.length && overlaps.length < 12; i++) for (let j = i + 1; j < vis.length && overlaps.length < 12; j++) {
    const a = vis[i]!, b = vis[j]!;
    if (a.topId === b.topId && a.depth !== b.depth) continue;
    const area = intersectionArea(a.abs, b.abs);
    if (area > 0) overlaps.push(`"${short(b.widget.name, 16)}" is drawn over "${short(a.widget.name, 16)}" (${area} px, ${Math.round((100 * area) / Math.max(1, Math.min(a.abs.w * a.abs.h, b.abs.w * b.abs.h)))}% of the smaller)`);
  }
  if (overlaps.length) lines.push('Overlaps: ' + overlaps.join('; ') + '.');
  const order = flat.filter((f) => f.widget.focusIndex != null).sort((a, b) => a.widget.focusIndex! - b.widget.focusIndex!).map((f) => `"${short(f.widget.name, 16)}"`);
  lines.push(order.length ? `Focus order: ${order.join(' -> ')}.` : 'Focus order: none assigned.');
  const findings = validateScreen(project, screenId, opts).filter((f) => f.severity !== 'info');
  if (findings.length) lines.push('Problems: ' + findings.slice(0, 12).map((f) => `[${f.code}] ${f.message}`).join(' ') + (findings.length > 12 ? ` (+${findings.length - 12} more)` : ''));
  else lines.push('Problems: none.');
  return lines.join('\n');
}

// ---------------------------------------------------------------------------------------------
// Layout spec -> widgets
// ---------------------------------------------------------------------------------------------

export const LayoutItem = z.object({
  type: WidgetType,
  x: z.number(),
  y: z.number(),
  w: z.number().positive().optional(),
  h: z.number().positive().optional(),
  /** Widget name; also the visible text of text widgets and the label of knobs when `text` is absent. */
  label: z.string().max(64).optional(),
  text: z.string().max(256).optional(),
  color: z.string().optional(),
  value: z.number().optional(),
  min: z.number().optional(),
  max: z.number().optional(),
  items: z.array(z.string()).optional(),
  props: z.record(z.string(), z.unknown()).optional(),
  bind: Binding.extend({ prop: z.string().optional() }).optional(),
  /** false: do not include in hardware focus navigation. */
  focus: z.boolean().optional(),
});
export type LayoutItem = z.infer<typeof LayoutItem>;

export const LayoutSpec = z.object({
  name: z.string().max(64).optional(),
  background: z.string().optional(),
  /** px: screen (or `reference`) pixels. percent: 0..100 of the screen. fraction: 0..1 of the screen. */
  units: z.enum(['px', 'percent', 'fraction']).default('px'),
  /** Size of the reference image the px coordinates were measured in; they are scaled to the screen. */
  reference: z.object({ width: z.number().positive(), height: z.number().positive() }).optional(),
  /** Snap grid in pixels (default 2). */
  grid: z.number().int().min(1).max(32).default(2),
  /** Edges closer than this are aligned to each other (default 4). */
  tolerance: z.number().min(0).max(32).default(4),
  items: z.array(LayoutItem).min(1).max(200),
});
export type LayoutSpec = z.input<typeof LayoutSpec>;

export interface LayoutResult { widgets: Widget[]; notes: string[]; name?: string; background?: string }

/** Cluster values that are within `tol` of each other and replace each by its cluster's median. */
function cluster(values: number[], tol: number, snap: (v: number) => number): number[] {
  const order = values.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v || a.i - b.i);
  const out = values.slice();
  let start = 0;
  for (let k = 1; k <= order.length; k++) {
    if (k < order.length && order[k]!.v - order[k - 1]!.v <= tol) continue;
    const run = order.slice(start, k);
    if (run.length > 1) {
      const median = snap(run[(run.length - 1) >> 1]!.v);
      for (const r of run) out[r.i] = median;
    }
    start = k;
  }
  return out;
}

/**
 * Turn a rough layout into clean widgets: scale to the screen, apply library defaults, snap to the grid,
 * align near-equal edges, equalise near-equal sizes per widget type, keep everything on screen, separate
 * overlapping controls and assign hardware focus order. Deterministic for a given spec and id generator.
 */
export function fromLayoutSpec(specInput: LayoutSpec, geometry: Pick<ScreenGeometry, 'width' | 'height'>, idGen: IdGen): LayoutResult {
  const spec = LayoutSpec.parse(specInput);
  const { width: W, height: H } = geometry;
  const notes: string[] = [];
  const grid = spec.grid, tol = spec.tolerance;
  const snap = (v: number): number => Math.round(v / grid) * grid;
  const sx = spec.units === 'percent' ? W / 100 : spec.units === 'fraction' ? W : spec.reference ? W / spec.reference.width : 1;
  const sy = spec.units === 'percent' ? H / 100 : spec.units === 'fraction' ? H : spec.reference ? H / spec.reference.height : 1;

  const widgets: Widget[] = spec.items.map((it, index) => {
    const def = getWidgetDef(it.type);
    const props: Record<string, unknown> = { ...(it.props ?? {}) };
    if (it.type === 'text') props.text = it.text ?? it.label ?? 'Text';
    else if (it.text != null && def.fields.some((f) => f.key === 'label')) props.label = it.text;
    else if (it.label != null && it.type === 'knob' && props.label == null) props.label = it.label;
    if (it.value != null && def.fields.some((f) => f.key === 'value')) props.value = it.value;
    if (it.min != null && def.fields.some((f) => f.key === 'min')) props.min = it.min;
    if (it.max != null && def.fields.some((f) => f.key === 'max')) props.max = it.max;
    if (it.items && it.type === 'list') props.items = it.items;
    if (it.color) {
      const key = ['color', 'fill'].find((k) => def.fields.some((f) => f.key === k));
      if (key) props[key] = it.color;
    }
    let w = it.w != null ? it.w * sx : def.defaultSize.w, h = it.h != null ? it.h * sy : def.defaultSize.h;
    if (it.type === 'text') {
      const font = getFont(String(props.font ?? '6x8'));
      const scale = typeof props.scale === 'number' ? props.scale : 1;
      const tw = measureText(String(props.text), font, scale);
      if (it.w == null) w = tw;
      if (it.h == null) h = font.glyphH * scale;
      h = Math.max(h, font.glyphH * scale);
    }
    const widget = createWidget(it.type, { id: idGen('w'), name: it.label ?? it.text?.slice(0, 24) ?? `${def.label} ${index + 1}`, x: it.x * sx, y: it.y * sy, w, h, props });
    if (it.bind) {
      const { prop, ...binding } = it.bind;
      const target = prop ?? def.valueProp ?? bindableProps(it.type)[0]?.key;
      if (target && bindableProps(it.type).some((p) => p.key === target)) widget.bindings[target] = binding;
      else notes.push(`"${widget.name}": binding dropped — ${it.type} has no bindable property${prop ? ` "${prop}"` : ''}.`);
    }
    const issues = validateProps(it.type, widget.props);
    if (issues.length) notes.push(`"${widget.name}": ${issues.join('; ')} — defaults are used for invalid props.`);
    return widget;
  });

  // snap sizes and positions to the grid (text keeps its natural height)
  for (const w of widgets) {
    const def = getWidgetDef(w.type);
    w.w = Math.min(W, Math.max(def.minSize.w, w.type === 'text' ? Math.round(w.w) : Math.max(grid, snap(w.w))));
    w.h = Math.min(H, Math.max(def.minSize.h, w.type === 'text' || w.h <= 2 ? Math.round(w.h) : Math.max(grid, snap(w.h))));
    w.x = snap(w.x); w.y = snap(w.y);
  }
  // equalise near-equal sizes among widgets of one type, then align near-equal edges and centres
  for (const type of new Set(widgets.map((w) => w.type))) {
    const same = widgets.filter((w) => w.type === type);
    if (same.length < 2 || type === 'text') continue;
    const ws = cluster(same.map((w) => w.w), tol, Math.round), hs = cluster(same.map((w) => w.h), tol, Math.round);
    same.forEach((w, i) => { w.w = ws[i]!; w.h = hs[i]!; });
  }
  const xs = cluster(widgets.map((w) => w.x), tol, snap), ys = cluster(widgets.map((w) => w.y), tol, snap);
  widgets.forEach((w, i) => { w.x = xs[i]!; w.y = ys[i]!; });
  // rows of same-type controls that are almost evenly spaced become exactly evenly spaced
  const rows = new Map<string, Widget[]>();
  for (const w of widgets) { const k = `${w.type}:${w.y}:${w.w}`; rows.set(k, [...(rows.get(k) ?? []), w]); }
  for (const row of rows.values()) {
    if (row.length < 3) continue;
    row.sort((a, b) => a.x - b.x);
    const gaps = row.slice(1).map((w, i) => w.x - row[i]!.x);
    const mean = gaps.reduce((s, v) => s + v, 0) / gaps.length;
    if (gaps.every((gp) => Math.abs(gp - mean) <= tol) && gaps.some((gp) => gp !== gaps[0])) {
      const pitch = (row[row.length - 1]!.x - row[0]!.x) / (row.length - 1);
      row.forEach((w, i) => { w.x = Math.round(row[0]!.x + i * pitch); });
      notes.push(`Evenly spaced ${row.length} ${row[0]!.type} widgets in the row at y=${row[0]!.y}.`);
    }
  }
  // keep everything on screen
  for (const w of widgets) {
    const nx = Math.max(0, Math.min(W - w.w, w.x)), ny = Math.max(0, Math.min(H - w.h, w.y));
    if (nx !== w.x || ny !== w.y) { notes.push(`"${w.name}" moved from (${w.x},${w.y}) to (${nx},${ny}) to fit the ${W}x${H} screen.`); w.x = nx; w.y = ny; }
  }
  // separate overlapping controls (decorations such as rect/image/text may legitimately overlap)
  const control = (w: Widget): boolean => getWidgetDef(w.type).focusable || w.type === 'meter';
  const ctl = widgets.filter(control).sort((a, b) => a.y - b.y || a.x - b.x);
  for (let i = 0; i < ctl.length; i++) for (let j = i + 1; j < ctl.length; j++) {
    const a = ctl[i]!, b = ctl[j]!;
    if (intersectionArea(rectOf(a), rectOf(b)) === 0) continue;
    const right = a.x + a.w + grid, below = a.y + a.h + grid;
    if (b.x >= a.x && right + b.w <= W && right - b.x <= b.w) { notes.push(`"${b.name}" overlapped "${a.name}"; moved right to x=${right}.`); b.x = right; }
    else if (below + b.h <= H && below - b.y <= b.h) { notes.push(`"${b.name}" overlapped "${a.name}"; moved down to y=${below}.`); b.y = below; }
    else notes.push(`"${b.name}" still overlaps "${a.name}" — no free space to separate them automatically.`);
  }
  // hardware focus order
  const skip = new Set(spec.items.map((it, i) => (it.focus === false ? widgets[i]!.id : '')).filter(Boolean));
  const forced = new Set(spec.items.map((it, i) => (it.focus === true ? widgets[i]!.id : '')).filter(Boolean));
  for (const a of assignFocusOrder(widgets, { only: (w) => !skip.has(w.id) && (forced.has(w.id) || getWidgetDef(w.type).focusable) })) {
    widgets.find((w) => w.id === a.id)!.focusIndex = a.focusIndex;
  }
  return { widgets, notes, name: spec.name, background: spec.background };
}

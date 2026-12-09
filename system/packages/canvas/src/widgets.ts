/**
 * Widget library: one definition per WidgetType — default size and props, a zod prop schema with
 * inspector field descriptors, the bindable properties, and a renderer that emits display-list ops.
 *
 * Renderers must emit the SAME op structure for every value of their dynamic props and each integer op
 * argument must be an affine function of those props: the screen compiler renders a widget at the ends
 * of each dynamic range and turns the difference into run-time patches (see compile.ts).
 */
import { z } from 'zod';
import type { Binding, Widget, WidgetType } from '@fm1box/project-model';
import { hexToRgb565, isNoColor } from './color';
import { MAX_POLY_POINTS, mulQ14, sinQ14, TURN, clampCoord, type Op, type RasterImage } from './displaylist';
import { DEFAULT_FONT, FONT_IDS, fitText, fontIndex, getFont, layoutText, measureText, parseNumberFormat, type HAlign, type VAlign } from './fonts';
import { MESH2D_CHANNELS, MESH2D_LIMITS, MESH2D_ROTATE_EXACT_DEG, Mesh2dChannel, Mesh2dGeometry, meshIssues, poseMesh2d, sampleInstrumentMesh } from './mesh2d';

// ---------------------------------------------------------------------------------------------
// Field descriptors
// ---------------------------------------------------------------------------------------------

export type FieldType = 'string' | 'text' | 'number' | 'int' | 'bool' | 'color' | 'enum' | 'font' | 'asset' | 'icon' | 'json';

export interface FieldDesc {
  key: string;
  label: string;
  type: FieldType;
  default: unknown;
  min?: number;
  max?: number;
  step?: number;
  options?: readonly string[];
  /** "value": accepts a scalar data binding. "array": accepts a sample-buffer binding (audio tap). */
  bindable?: 'value' | 'array';
  group?: string;
  help?: string;
  /** Schema for `json` fields. */
  schema?: z.ZodType;
}

export interface DynProp {
  key: string;
  /** Property range mapped to 0..1. Omitted: the binding's output range decides (bound read-outs). */
  range?: (props: Record<string, any>, size: { w: number; h: number }) => [number, number];
  /** Quantise to this many steps (integer-valued props such as a list selection). */
  steps?: (props: Record<string, any>, size: { w: number; h: number }) => number;
  /** Only dynamic when a binding exists (e.g. text content). */
  boundOnly?: boolean;
}

export interface WidgetRenderCtx {
  x: number; y: number; w: number; h: number;
  props: Record<string, any>;
  /** Normalised 0..1 value of a dynamic prop. */
  t(key: string): number;
  binding(key: string): Binding | undefined;
  /** Numeric range a dynamic prop covers (prop range or binding output range). */
  range(key: string): [number, number];
  ops: Op[];
  /** Image index for an asset id, or -1 when the asset is not available. */
  image(assetId: string): number;
  icon(name: string): number;
  /** Sample-array index for an array-bindable prop; `fallback` supplies the static data. */
  array(key: string, fallback: () => Int8Array): number;
  frames(assetId: string): number;
  warn(message: string): void;
}

export interface WidgetDef {
  type: WidgetType;
  label: string;
  description: string;
  category: 'basic' | 'control' | 'display' | 'music' | 'structure';
  defaultSize: { w: number; h: number };
  minSize: { w: number; h: number };
  fields: FieldDesc[];
  schema: z.ZodType<Record<string, unknown>>;
  dynamic: DynProp[];
  /** Participates in hardware focus navigation by default. */
  focusable: boolean;
  /** A "value widget": expected to be bound to a data source. */
  valueProp?: string;
  /** Clip drawing to the widget rectangle. */
  clips?: boolean;
  render(ctx: WidgetRenderCtx): void;
}

const COLOR_RE = /^(#?[0-9a-fA-F]{3}|#?[0-9a-fA-F]{6}|none|transparent|)$/;

function fieldSchema(f: FieldDesc): z.ZodType {
  switch (f.type) {
    case 'number': case 'int': {
      let s = z.number();
      if (f.type === 'int') s = s.int();
      if (f.min != null) s = s.min(f.min);
      if (f.max != null) s = s.max(f.max);
      return s;
    }
    case 'bool': return z.boolean();
    case 'enum': return z.enum(f.options as [string, ...string[]]);
    case 'font': return z.enum(FONT_IDS as unknown as [string, ...string[]]);
    case 'color': return z.string().regex(COLOR_RE, 'expected #RRGGBB, #RGB or empty for none');
    case 'json': return f.schema ?? z.unknown();
    default: return z.string();
  }
}

/** Fill in defaults and coerce invalid values without throwing (rendering must never fail on bad props). */
export function coerceProps(def: WidgetDef, raw: Record<string, unknown> | undefined): Record<string, any> {
  const out: Record<string, any> = {};
  const src = raw ?? {};
  for (const f of def.fields) {
    const v = src[f.key];
    let ok: boolean;
    switch (f.type) {
      case 'number': case 'int':
        ok = typeof v === 'number' && Number.isFinite(v);
        if (ok) {
          let n = v as number;
          if (f.type === 'int') n = Math.round(n);
          if (f.min != null && n < f.min) n = f.min;
          if (f.max != null && n > f.max) n = f.max;
          out[f.key] = n;
          continue;
        }
        break;
      case 'bool': ok = typeof v === 'boolean'; break;
      case 'enum': ok = typeof v === 'string' && f.options!.includes(v); break;
      case 'font': ok = typeof v === 'string' && FONT_IDS.includes(v); break;
      case 'color': ok = typeof v === 'string' && COLOR_RE.test(v); break;
      case 'json':
        if (v === undefined) ok = false;
        else if (f.schema) { const r = f.schema.safeParse(v); ok = r.success; if (ok) { out[f.key] = r.data; continue; } }
        else ok = true;
        break;
      default: ok = typeof v === 'string';
    }
    out[f.key] = ok ? v : f.default;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Built-in icons (8x8, 1 bit)
// ---------------------------------------------------------------------------------------------

const ICON_ART: Record<string, string> = {
  play: '.#....../.###..../.#####../.#######/.#####../.###..../.#....../........',
  stop: '......../.######./.######./.######./.######./.######./.######./........',
  pause: '......../.##..##./.##..##./.##..##./.##..##./.##..##./.##..##./........',
  record: '..####../.######./########/########/########/########/.######./..####..',
  up: '...##.../..####../.######./########/...##.../...##.../...##.../........',
  down: '......../...##.../...##.../...##.../########/.######./..####../...##...',
  left: '...#..../..##..../.#######/########/.#######/..##..../...#..../........',
  right: '....#.../....##../#######./########/#######./....##../....#.../........',
  check: '......../.......#/......##/#....##./##..##../.####.../..##..../........',
  cross: '#......#/.#....#./..#..#../...##.../...##.../..#..#../.#....#./#......#',
  note: '...#..../...##.../...#.#../...#..#./...#..../.###..../####..../.##.....',
  wave: '......../.##...../#..#..../#..#...#/....#..#/....#..#/.....##./........',
  battery: '......../#######./#.....##/#.###.##/#.###.##/#.....##/#######./........',
  lock: '..####../.#....#./.#....#./########/########/###..###/########/########',
  plus: '...##.../...##.../...##.../########/########/...##.../...##.../...##...',
  minus: '......../......../......../########/########/......../......../........',
  menu: '......../########/......../########/......../########/......../........',
  dot: '......../..####../.######./.######./.######./.######./..####../........',
  heart: '.##..##./########/########/########/.######./..####../...##.../........',
  speaker: '...#..../..##..#./####...#/####.#.#/####...#/..##..#./...#..../........',
  midi: '..####../.#....#./#.#..#.#/#......#/#.#..#.#/.#.##.#./..####../........',
  loop: '..####../.#....#./#......#/#......#/#....###/.#....#./..###.../........',
};
export const BUILTIN_ICONS: readonly string[] = Object.keys(ICON_ART);
const iconCache = new Map<string, RasterImage>();
export function builtinIcon(name: string): RasterImage | undefined {
  const art = ICON_ART[name];
  if (!art) return undefined;
  let img = iconCache.get(name);
  if (!img) {
    const data = new Uint8Array(8);
    art.split('/').forEach((row, r) => { for (let c = 0; c < 8; c++) if (row[c] === '#') data[r]! |= 0x80 >> c; });
    img = { w: 8, h: 8, format: 'mono1', data, key: -1, frames: 1 };
    iconCache.set(name, img);
  }
  return img;
}

// ---------------------------------------------------------------------------------------------
// Emit helpers
// ---------------------------------------------------------------------------------------------

const R = Math.round;
const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
const col = (hex: unknown, fallback = 0xffff): number => hexToRgb565(hex, fallback);
const has = (hex: unknown): boolean => !isNoColor(hex);
const ALIGN: Record<string, number> = { left: 0, center: 1, right: 2 };

function fill(ops: Op[], x: number, y: number, w: number, h: number, color: number, r = 0): void {
  ops.push({ k: 'fillRect', x: clampCoord(x), y: clampCoord(y), w: clampCoord(w), h: clampCoord(h), r, color });
}
function frame(ops: Op[], x: number, y: number, w: number, h: number, t: number, color: number, r = 0): void {
  ops.push({ k: 'strokeRect', x: clampCoord(x), y: clampCoord(y), w: clampCoord(w), h: clampCoord(h), r, t, color });
}
function line(ops: Op[], x0: number, y0: number, x1: number, y1: number, color: number): void {
  ops.push({ k: 'line', x0: clampCoord(x0), y0: clampCoord(y0), x1: clampCoord(x1), y1: clampCoord(y1), color });
}
/** Push a polyline, splitting it so no op exceeds MAX_POLY_POINTS. */
export function pushPolyline(ops: Op[], pts: number[], color: number, closed: boolean): void {
  const n = pts.length >> 1;
  if (n === 0) return;
  if (n <= MAX_POLY_POINTS) { ops.push({ k: 'polyline', color, closed: closed ? 1 : 0, pts: pts.map(clampCoord) }); return; }
  const all = closed ? [...pts, pts[0]!, pts[1]!] : pts;
  const total = all.length >> 1;
  for (let i = 0; i < total - 1; i += MAX_POLY_POINTS - 1) {
    ops.push({ k: 'polyline', color, closed: 0, pts: all.slice(i * 2, Math.min(total, i + MAX_POLY_POINTS) * 2).map(clampCoord) });
  }
}
function textBox(
  ops: Op[], str: string, fontId: string, scale: number, color: number,
  x: number, y: number, w: number, h: number, align: HAlign = 'left', valign: VAlign = 'top', wrap = false, ellipsis = true,
): void {
  const font = getFont(fontId);
  const lay = layoutText(str, font, { scale, maxWidth: w, maxHeight: h, wrap, ellipsis, align, valign });
  const fi = fontIndex(fontId);
  for (const l of lay.lines) if (l.text.length) ops.push({ k: 'text', x: x + l.x, y: y + l.y, font: fi, scale, color, str: l.text });
}

/** Deterministic integer wave shapes for static previews (-127..127). */
export function waveShape(shape: string, n: number, cycles = 1): Int8Array {
  const out = new Int8Array(n);
  let seed = 0x2545f491;
  for (let i = 0; i < n; i++) {
    const a = Math.floor((i * cycles * TURN) / n) % TURN;
    let v: number;
    switch (shape) {
      case 'saw': v = Math.floor((a * 254) / TURN) - 127; break;
      case 'square': v = a < TURN / 2 ? 100 : -100; break;
      case 'triangle': v = a < TURN / 2 ? Math.floor((a * 508) / TURN) - 127 : 381 - Math.floor((a * 508) / TURN); break;
      case 'noise': seed = (Math.imul(seed, 1664525) + 1013904223) | 0; v = ((seed >>> 24) & 0xff) - 128; if (v < -127) v = -127; break;
      case 'flat': v = 0; break;
      default: v = mulQ14(120, sinQ14(a));
    }
    out[i] = clamp(v, -127, 127);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Custom widget draw ops (user-defined primitives, coordinates in the widget's view box)
// ---------------------------------------------------------------------------------------------

const hex = z.string().regex(COLOR_RE);
const n = z.number().finite();
export const CustomDrawOp = z.discriminatedUnion('op', [
  z.object({ op: z.literal('rect'), x: n, y: n, w: n, h: n, color: hex, radius: n.optional() }),
  z.object({ op: z.literal('frame'), x: n, y: n, w: n, h: n, color: hex, t: n.optional(), radius: n.optional() }),
  z.object({ op: z.literal('line'), x1: n, y1: n, x2: n, y2: n, color: hex }),
  z.object({ op: z.literal('ellipse'), x: n, y: n, w: n, h: n, color: hex, t: n.optional() }),
  z.object({ op: z.literal('arc'), cx: n, cy: n, r: n, t: n.optional(), from: n, to: n, color: hex }),
  z.object({ op: z.literal('polyline'), points: z.array(z.tuple([n, n])).min(1).max(256), color: hex, closed: z.boolean().optional() }),
  z.object({ op: z.literal('text'), x: n, y: n, text: z.string(), color: hex, font: z.string().optional(), scale: n.optional() }),
]);
export type CustomDrawOp = z.infer<typeof CustomDrawOp>;

const NoteSchema = z.object({ n: z.number().int(), s: z.number(), l: z.number() });

// ---------------------------------------------------------------------------------------------
// Definitions
// ---------------------------------------------------------------------------------------------

type DefInput = Omit<WidgetDef, 'schema' | 'minSize' | 'dynamic' | 'focusable'> & Partial<Pick<WidgetDef, 'minSize' | 'dynamic' | 'focusable'>>;
function def(d: DefInput): WidgetDef {
  const shape: Record<string, z.ZodType> = {};
  for (const f of d.fields) shape[f.key] = fieldSchema(f).optional();
  return { minSize: { w: 1, h: 1 }, dynamic: [], focusable: false, ...d, schema: z.looseObject(shape) as unknown as z.ZodType<Record<string, unknown>> };
}

const VALUE_FIELDS: FieldDesc[] = [
  { key: 'value', label: 'Value', type: 'number', default: 0.5, bindable: 'value', group: 'Value' },
  { key: 'min', label: 'Min', type: 'number', default: 0, group: 'Value' },
  { key: 'max', label: 'Max', type: 'number', default: 1, group: 'Value' },
];
const valueDyn: DynProp = { key: 'value', range: (p) => [p.min, p.max] };
const FONT_FIELD: FieldDesc = { key: 'font', label: 'Font', type: 'font', default: DEFAULT_FONT, group: 'Text' };
const unit: DynProp['range'] = () => [0, 1];

const text = def({
  type: 'text', label: 'Text', description: 'Static text, or a formatted number when "text" is bound.', category: 'basic',
  defaultSize: { w: 64, h: 9 }, clips: true,
  fields: [
    { key: 'text', label: 'Text', type: 'text', default: 'Text', bindable: 'value', group: 'Text' },
    FONT_FIELD,
    { key: 'scale', label: 'Scale', type: 'int', default: 1, min: 1, max: 8, group: 'Text' },
    { key: 'color', label: 'Colour', type: 'color', default: '#FFFFFF', group: 'Style' },
    { key: 'bg', label: 'Background', type: 'color', default: '', group: 'Style' },
    { key: 'align', label: 'Align', type: 'enum', options: ['left', 'center', 'right'], default: 'left', group: 'Text' },
    { key: 'valign', label: 'Vertical', type: 'enum', options: ['top', 'middle', 'bottom'], default: 'top', group: 'Text' },
    { key: 'wrap', label: 'Wrap', type: 'bool', default: false, group: 'Text' },
    { key: 'ellipsis', label: 'Ellipsis', type: 'bool', default: true, group: 'Text' },
  ],
  dynamic: [{ key: 'text', boundOnly: true }],
  render(c) {
    const p = c.props;
    if (has(p.bg)) fill(c.ops, c.x, c.y, c.w, c.h, col(p.bg));
    const b = c.binding('text');
    if (b) {
      const font = getFont(p.font);
      const fmt = parseNumberFormat(b.format);
      const [lo, hi] = c.range('text');
      const gh = font.glyphH * p.scale;
      const y = p.valign === 'middle' ? c.y + Math.floor((c.h - gh) / 2) : p.valign === 'bottom' ? c.y + c.h - gh : c.y;
      c.ops.push({
        k: 'number', x: c.x, y, w: c.w, align: ALIGN[p.align] ?? 0, font: fontIndex(p.font), scale: p.scale, color: col(p.color),
        decimals: fmt.decimals, flags: fmt.sign ? 1 : 0, value: R((lo + c.t('text') * (hi - lo)) * 10 ** fmt.decimals), prefix: fmt.prefix, suffix: fmt.suffix,
      });
      return;
    }
    textBox(c.ops, p.text, p.font, p.scale, col(p.color), c.x, c.y, c.w, c.h, p.align, p.valign, p.wrap, p.ellipsis);
  },
});

const rect = def({
  type: 'rect', label: 'Rectangle', description: 'Filled and/or outlined rectangle with optional rounded corners.', category: 'basic',
  defaultSize: { w: 48, h: 32 },
  fields: [
    { key: 'fill', label: 'Fill', type: 'color', default: '#424142', group: 'Style' },
    { key: 'stroke', label: 'Outline', type: 'color', default: '', group: 'Style' },
    { key: 'strokeWidth', label: 'Outline width', type: 'int', default: 1, min: 1, max: 16, group: 'Style' },
    { key: 'radius', label: 'Corner radius', type: 'int', default: 0, min: 0, max: 64, group: 'Style' },
  ],
  render(c) {
    const p = c.props;
    if (has(p.fill)) fill(c.ops, c.x, c.y, c.w, c.h, col(p.fill), p.radius);
    if (has(p.stroke)) frame(c.ops, c.x, c.y, c.w, c.h, p.strokeWidth, col(p.stroke), p.radius);
  },
});

const lineDef = def({
  type: 'line', label: 'Line', description: 'A 1-pixel line across the box diagonal (or a bar when the box is flat).', category: 'basic',
  defaultSize: { w: 48, h: 1 },
  fields: [
    { key: 'color', label: 'Colour', type: 'color', default: '#FFFFFF', group: 'Style' },
    { key: 'flip', label: 'Rising (bottom-left to top-right)', type: 'bool', default: false, group: 'Style' },
    { key: 'thickness', label: 'Thickness (flat lines)', type: 'int', default: 1, min: 1, max: 16, group: 'Style' },
  ],
  render(c) {
    const p = c.props, color = col(p.color);
    if (c.h <= p.thickness || c.w <= p.thickness) { fill(c.ops, c.x, c.y, c.w, c.h, color); return; }
    if (p.flip) line(c.ops, c.x, c.y + c.h - 1, c.x + c.w - 1, c.y, color);
    else line(c.ops, c.x, c.y, c.x + c.w - 1, c.y + c.h - 1, color);
  },
});

const ellipse = def({
  type: 'ellipse', label: 'Ellipse', description: 'Filled and/or outlined ellipse inscribed in the box.', category: 'basic',
  defaultSize: { w: 32, h: 32 },
  fields: [
    { key: 'fill', label: 'Fill', type: 'color', default: '#424142', group: 'Style' },
    { key: 'stroke', label: 'Outline', type: 'color', default: '', group: 'Style' },
    { key: 'strokeWidth', label: 'Outline width', type: 'int', default: 1, min: 1, max: 16, group: 'Style' },
  ],
  render(c) {
    const p = c.props;
    if (has(p.fill)) c.ops.push({ k: 'ellipse', x: c.x, y: c.y, w: c.w, h: c.h, t: 0, color: col(p.fill) });
    if (has(p.stroke)) c.ops.push({ k: 'ellipse', x: c.x, y: c.y, w: c.w, h: c.h, t: p.strokeWidth, color: col(p.stroke) });
  },
});

function missingImage(c: WidgetRenderCtx): void {
  const m = 0xf81f;
  frame(c.ops, c.x, c.y, c.w, c.h, 1, m);
  line(c.ops, c.x, c.y, c.x + c.w - 1, c.y + c.h - 1, m);
  line(c.ops, c.x, c.y + c.h - 1, c.x + c.w - 1, c.y, m);
}

const image = def({
  type: 'image', label: 'Image', description: 'Bitmap asset converted to RGB565 (colour-key transparency) or 1-bit.', category: 'basic',
  defaultSize: { w: 32, h: 32 }, clips: true,
  fields: [
    { key: 'assetId', label: 'Image asset', type: 'asset', default: '', group: 'Image' },
    { key: 'scale', label: 'Scale', type: 'int', default: 1, min: 1, max: 8, group: 'Image' },
    { key: 'frame', label: 'Frame', type: 'int', default: 0, min: 0, max: 255, bindable: 'value', group: 'Image' },
    { key: 'color', label: 'Tint (1-bit images)', type: 'color', default: '#FFFFFF', group: 'Image' },
  ],
  dynamic: [{ key: 'frame', boundOnly: true, range: (p) => [0, Math.max(1, (p.__frames ?? 1) - 1)], steps: (p) => Math.max(1, (p.__frames ?? 1) - 1) }],
  render(c) {
    const p = c.props;
    const idx = p.assetId ? c.image(p.assetId) : -1;
    if (idx < 0) { if (p.assetId) c.warn(`image asset "${p.assetId}" is not available`); missingImage(c); return; }
    const frames = c.frames(p.assetId);
    const frameNo = c.binding('frame') ? R(c.t('frame') * Math.max(0, frames - 1)) : clamp(p.frame, 0, frames - 1);
    c.ops.push({ k: 'blit', x: c.x, y: c.y, img: idx, frame: frameNo, scale: p.scale, color: col(p.color) });
  },
});

const icon = def({
  type: 'icon', label: 'Icon', description: 'Built-in 8x8 1-bit icon (or a 1-bit asset), tinted and integer-scaled.', category: 'basic',
  defaultSize: { w: 16, h: 16 },
  fields: [
    { key: 'icon', label: 'Icon', type: 'icon', default: 'play', options: BUILTIN_ICONS, group: 'Icon' },
    { key: 'assetId', label: 'Custom icon asset', type: 'asset', default: '', group: 'Icon' },
    { key: 'color', label: 'Colour', type: 'color', default: '#FFFFFF', group: 'Icon' },
    { key: 'scale', label: 'Scale', type: 'int', default: 2, min: 1, max: 8, group: 'Icon' },
  ],
  render(c) {
    const p = c.props;
    let idx = -1, iw = 8, ih = 8;
    if (p.assetId) { idx = c.image(p.assetId); if (idx < 0) c.warn(`icon asset "${p.assetId}" is not available`); }
    if (idx < 0) idx = c.icon(BUILTIN_ICONS.includes(p.icon) ? p.icon : 'dot');
    else { const s = c.props.__size as { w: number; h: number } | undefined; if (s) { iw = s.w; ih = s.h; } }
    c.ops.push({ k: 'blit', x: c.x + Math.floor((c.w - iw * p.scale) / 2), y: c.y + Math.floor((c.h - ih * p.scale) / 2), img: idx, frame: 0, scale: p.scale, color: col(p.color) });
  },
});

const KNOB_A0 = -1536, KNOB_SWEEP = 3072; // -135deg .. +135deg

const knob = def({
  type: 'knob', label: 'Knob', description: 'Rotary value indicator (arc + pointer) with optional label / read-out.', category: 'control',
  // clips: the value read-out ("<label> <value>") is formatted at draw time and can be wider than the knob
  defaultSize: { w: 40, h: 50 }, minSize: { w: 9, h: 9 }, focusable: true, valueProp: 'value', clips: true,
  fields: [
    ...VALUE_FIELDS,
    { key: 'color', label: 'Value arc', type: 'color', default: '#FFA200', group: 'Style' },
    { key: 'track', label: 'Track', type: 'color', default: '#424142', group: 'Style' },
    { key: 'pointer', label: 'Pointer', type: 'color', default: '#FFFFFF', group: 'Style' },
    { key: 'thickness', label: 'Arc thickness', type: 'int', default: 3, min: 1, max: 16, group: 'Style' },
    { key: 'label', label: 'Label', type: 'string', default: '', group: 'Text' },
    { key: 'showValue', label: 'Show value', type: 'bool', default: false, group: 'Text' },
    { key: 'decimals', label: 'Decimals', type: 'int', default: 2, min: 0, max: 4, group: 'Text' },
    { ...FONT_FIELD, default: '5x7' },
    { key: 'textColor', label: 'Text colour', type: 'color', default: '#FFFFFF', group: 'Text' },
  ],
  dynamic: [valueDyn],
  render(c) {
    const p = c.props, font = getFont(p.font);
    const labelH = p.label || p.showValue ? font.glyphH + 2 : 0;
    const d = Math.max(5, Math.min(c.w, c.h - labelH));
    const r = (d - 1) >> 1;
    const cx = c.x + (c.w >> 1), cy = c.y + ((c.h - labelH) >> 1);
    const th = clamp(p.thickness, 1, r);
    const t = c.t('value');
    const a = KNOB_A0 + R(KNOB_SWEEP * t);
    c.ops.push({ k: 'arc', cx, cy, r, t: th, a0: KNOB_A0, a1: KNOB_A0 + KNOB_SWEEP, color: col(p.track) });
    c.ops.push({ k: 'arc', cx, cy, r, t: th, a0: KNOB_A0, a1: a, color: col(p.color) });
    c.ops.push({ k: 'needle', cx, cy, r0: (r * 3) >> 3, r1: Math.max(0, r - th - 1), a, color: col(p.pointer) });
    const ty = c.y + c.h - font.glyphH;
    if (p.showValue) {
      const [lo, hi] = c.range('value');
      const label = String(p.label).slice(0, 11);
      c.ops.push({
        k: 'number', x: c.x, y: ty, w: c.w, align: 1, font: fontIndex(p.font), scale: 1, color: col(p.textColor), decimals: p.decimals, flags: 0,
        value: R((lo + t * (hi - lo)) * 10 ** p.decimals), prefix: label ? label + ' ' : '', suffix: '',
      });
    } else if (p.label) textBox(c.ops, p.label, p.font, 1, col(p.textColor), c.x, ty, c.w, font.glyphH, 'center');
  },
});

const fader = def({
  type: 'fader', label: 'Fader', description: 'Linear slider with a track, fill and handle.', category: 'control',
  defaultSize: { w: 16, h: 64 }, minSize: { w: 3, h: 3 }, focusable: true, valueProp: 'value',
  fields: [
    ...VALUE_FIELDS,
    { key: 'orientation', label: 'Orientation', type: 'enum', options: ['vertical', 'horizontal'], default: 'vertical', group: 'Layout' },
    { key: 'trackWidth', label: 'Track width', type: 'int', default: 4, min: 1, max: 64, group: 'Layout' },
    { key: 'handleSize', label: 'Handle size', type: 'int', default: 6, min: 1, max: 64, group: 'Layout' },
    { key: 'track', label: 'Track', type: 'color', default: '#424142', group: 'Style' },
    { key: 'fill', label: 'Fill', type: 'color', default: '#FFA200', group: 'Style' },
    { key: 'handle', label: 'Handle', type: 'color', default: '#FFFFFF', group: 'Style' },
  ],
  dynamic: [valueDyn],
  render(c) {
    const p = c.props, t = c.t('value');
    if (p.orientation === 'horizontal') {
      const tw = clamp(p.trackWidth, 1, c.h), hh = clamp(p.handleSize, 1, c.w), travel = c.w - hh;
      const ty = c.y + ((c.h - tw) >> 1), hx = c.x + R(t * travel);
      fill(c.ops, c.x, ty, c.w, tw, col(p.track));
      fill(c.ops, c.x, ty, hx + (hh >> 1) - c.x, tw, col(p.fill));
      fill(c.ops, hx, c.y, hh, c.h, col(p.handle), 1);
    } else {
      const tw = clamp(p.trackWidth, 1, c.w), hh = clamp(p.handleSize, 1, c.h), travel = c.h - hh;
      const tx = c.x + ((c.w - tw) >> 1), hy = c.y + travel - R(t * travel);
      const fy = hy + (hh >> 1);
      fill(c.ops, tx, c.y, tw, c.h, col(p.track));
      fill(c.ops, tx, fy, tw, c.y + c.h - fy, col(p.fill));
      fill(c.ops, c.x, hy, c.w, hh, col(p.handle), 1);
    }
  },
});

const meter = def({
  type: 'meter', label: 'Meter', description: 'Level meter with low/mid/high colour zones and optional segments.', category: 'display',
  defaultSize: { w: 10, h: 64 }, minSize: { w: 2, h: 2 }, valueProp: 'value',
  fields: [
    ...VALUE_FIELDS,
    { key: 'orientation', label: 'Orientation', type: 'enum', options: ['vertical', 'horizontal'], default: 'vertical', group: 'Layout' },
    { key: 'segments', label: 'Segments (0 = continuous)', type: 'int', default: 12, min: 0, max: 64, group: 'Layout' },
    { key: 'mid', label: 'Mid zone starts at', type: 'number', default: 0.6, min: 0, max: 1, step: 0.05, group: 'Zones' },
    { key: 'high', label: 'High zone starts at', type: 'number', default: 0.85, min: 0, max: 1, step: 0.05, group: 'Zones' },
    { key: 'color', label: 'Low colour', type: 'color', default: '#00FF00', group: 'Style' },
    { key: 'midColor', label: 'Mid colour', type: 'color', default: '#FFFF00', group: 'Style' },
    { key: 'highColor', label: 'High colour', type: 'color', default: '#FF0000', group: 'Style' },
    { key: 'bg', label: 'Unlit colour', type: 'color', default: '#212021', group: 'Style' },
    { key: 'gapColor', label: 'Segment gap colour', type: 'color', default: '#000000', group: 'Style' },
  ],
  dynamic: [valueDyn],
  render(c) {
    const p = c.props, t = c.t('value');
    const vertical = p.orientation !== 'horizontal';
    const len = vertical ? c.h : c.w;
    const mid = R(clamp(p.mid, 0, 1) * len), high = Math.max(mid, R(clamp(p.high, 0, 1) * len));
    const lit = R(t * len);
    if (vertical) {
      fill(c.ops, c.x, c.y + len - mid, c.w, mid, col(p.color));
      fill(c.ops, c.x, c.y + len - high, c.w, high - mid, col(p.midColor));
      fill(c.ops, c.x, c.y, c.w, len - high, col(p.highColor));
      fill(c.ops, c.x, c.y, c.w, len - lit, col(p.bg));
      for (let k = 1; k < p.segments; k++) fill(c.ops, c.x, c.y + len - Math.floor((k * len) / p.segments), c.w, 1, col(p.gapColor));
    } else {
      fill(c.ops, c.x, c.y, mid, c.h, col(p.color));
      fill(c.ops, c.x + mid, c.y, high - mid, c.h, col(p.midColor));
      fill(c.ops, c.x + high, c.y, len - high, c.h, col(p.highColor));
      fill(c.ops, c.x + lit, c.y, len - lit, c.h, col(p.bg));
      for (let k = 1; k < p.segments; k++) fill(c.ops, c.x + Math.floor((k * len) / p.segments), c.y, 1, c.h, col(p.gapColor));
    }
  },
});

const PLOT_MODE: Record<string, number> = { line: 0, fill: 1, bars: 2 };
const PLAYHEAD_FIELDS: FieldDesc[] = [
  { key: 'showPlayhead', label: 'Show playhead', type: 'bool', default: false, group: 'Playhead' },
  { key: 'playhead', label: 'Playhead position', type: 'number', default: 0, min: 0, max: 1, step: 0.01, bindable: 'value', group: 'Playhead' },
  { key: 'playheadColor', label: 'Playhead colour', type: 'color', default: '#FFFFFF', group: 'Playhead' },
];

const waveform = def({
  type: 'waveform', label: 'Waveform', description: 'Static wave shape or a bound sample buffer, with an optional playhead.', category: 'display',
  defaultSize: { w: 96, h: 40 }, minSize: { w: 4, h: 4 },
  fields: [
    { key: 'data', label: 'Sample data', type: 'json', default: null, bindable: 'array', group: 'Data', schema: z.array(z.number()).max(1024).nullable(), help: 'Bind to an audio tap, or give -1..1 samples.' },
    { key: 'shape', label: 'Preview shape', type: 'enum', options: ['sine', 'saw', 'square', 'triangle', 'noise', 'flat'], default: 'sine', group: 'Data' },
    { key: 'cycles', label: 'Cycles', type: 'int', default: 1, min: 1, max: 16, group: 'Data' },
    { key: 'mode', label: 'Mode', type: 'enum', options: ['line', 'fill', 'bars'], default: 'line', group: 'Style' },
    { key: 'color', label: 'Colour', type: 'color', default: '#00FFFF', group: 'Style' },
    { key: 'bg', label: 'Background', type: 'color', default: '#000000', group: 'Style' },
    { key: 'axisColor', label: 'Centre line', type: 'color', default: '#212021', group: 'Style' },
    ...PLAYHEAD_FIELDS,
  ],
  dynamic: [{ key: 'playhead', range: unit }],
  render(c) {
    const p = c.props;
    if (has(p.bg)) fill(c.ops, c.x, c.y, c.w, c.h, col(p.bg));
    if (has(p.axisColor)) fill(c.ops, c.x, c.y + ((c.h - 1) >> 1), c.w, 1, col(p.axisColor));
    const arr = c.array('data', () => Array.isArray(p.data) && p.data.length ? Int8Array.from(p.data as number[], (v) => clamp(R(v * 127), -127, 127)) : waveShape(p.shape, 64, p.cycles));
    c.ops.push({ k: 'plot', x: c.x, y: c.y, w: c.w, h: c.h, arr, mode: PLOT_MODE[p.mode] ?? 0, color: col(p.color) });
    if (p.showPlayhead) fill(c.ops, c.x + R(c.t('playhead') * (c.w - 1)), c.y, 1, c.h, col(p.playheadColor));
  },
});

const scope = def({
  type: 'scope', label: 'Oscilloscope', description: 'Live plot of an audio tap over a graticule.', category: 'display',
  defaultSize: { w: 96, h: 48 }, minSize: { w: 8, h: 8 },
  fields: [
    { key: 'data', label: 'Signal', type: 'json', default: null, bindable: 'array', group: 'Data', schema: z.array(z.number()).max(1024).nullable(), help: 'Bind to an audio tap.' },
    { key: 'mode', label: 'Mode', type: 'enum', options: ['line', 'fill', 'bars'], default: 'line', group: 'Style' },
    { key: 'color', label: 'Trace', type: 'color', default: '#00FF00', group: 'Style' },
    { key: 'bg', label: 'Background', type: 'color', default: '#000000', group: 'Style' },
    { key: 'grid', label: 'Graticule', type: 'bool', default: true, group: 'Style' },
    { key: 'gridColor', label: 'Graticule colour', type: 'color', default: '#212021', group: 'Style' },
    { key: 'divisions', label: 'Divisions', type: 'int', default: 4, min: 1, max: 16, group: 'Style' },
    { key: 'border', label: 'Border', type: 'color', default: '#424142', group: 'Style' },
  ],
  render(c) {
    const p = c.props;
    if (has(p.bg)) fill(c.ops, c.x, c.y, c.w, c.h, col(p.bg));
    if (p.grid) {
      const g = col(p.gridColor);
      for (let k = 1; k < p.divisions; k++) {
        fill(c.ops, c.x + Math.floor((k * (c.w - 1)) / p.divisions), c.y, 1, c.h, g);
        fill(c.ops, c.x, c.y + Math.floor((k * (c.h - 1)) / p.divisions), c.w, 1, g);
      }
    }
    const arr = c.array('data', () => Array.isArray(p.data) && p.data.length ? Int8Array.from(p.data as number[], (v) => clamp(R(v * 127), -127, 127)) : waveShape('sine', 64, 2));
    c.ops.push({ k: 'plot', x: c.x + 1, y: c.y + 1, w: c.w - 2, h: c.h - 2, arr, mode: PLOT_MODE[p.mode] ?? 0, color: col(p.color) });
    if (has(p.border)) frame(c.ops, c.x, c.y, c.w, c.h, 1, col(p.border));
  },
});

const envelope = def({
  type: 'envelope', label: 'Envelope (ADSR)', description: 'ADSR curve; each stage is bindable.', category: 'display',
  defaultSize: { w: 96, h: 40 }, minSize: { w: 9, h: 4 }, focusable: true,
  fields: [
    { key: 'attack', label: 'Attack', type: 'number', default: 0.2, min: 0, max: 1, step: 0.01, bindable: 'value', group: 'Stages' },
    { key: 'decay', label: 'Decay', type: 'number', default: 0.3, min: 0, max: 1, step: 0.01, bindable: 'value', group: 'Stages' },
    { key: 'sustain', label: 'Sustain', type: 'number', default: 0.6, min: 0, max: 1, step: 0.01, bindable: 'value', group: 'Stages' },
    { key: 'release', label: 'Release', type: 'number', default: 0.4, min: 0, max: 1, step: 0.01, bindable: 'value', group: 'Stages' },
    { key: 'color', label: 'Curve', type: 'color', default: '#FFA200', group: 'Style' },
    { key: 'bg', label: 'Background', type: 'color', default: '', group: 'Style' },
    { key: 'points', label: 'Stage markers', type: 'bool', default: true, group: 'Style' },
    { key: 'pointColor', label: 'Marker colour', type: 'color', default: '#FFFFFF', group: 'Style' },
  ],
  dynamic: [{ key: 'attack', range: unit }, { key: 'decay', range: unit }, { key: 'sustain', range: unit }, { key: 'release', range: unit }],
  render(c) {
    const p = c.props;
    if (has(p.bg)) fill(c.ops, c.x, c.y, c.w, c.h, col(p.bg));
    // The 3x3 stage markers are centred on curve points: inset the curve by one pixel so they stay inside
    // the widget box (a constant inset keeps every coordinate affine in the stage values).
    const inset = p.points ? 1 : 0;
    const x0 = c.x + inset;
    const seg = Math.max(0, Math.floor((c.w - 1 - 2 * inset) / 4));
    const yTop = c.y + inset, yBot = c.y + c.h - 1 - inset;
    const xA = x0 + R(c.t('attack') * seg);
    const xD = xA + R(c.t('decay') * seg);
    const xS = x0 + 3 * seg;
    const xR = xS + R(c.t('release') * seg);
    const yS = yBot - R(c.t('sustain') * Math.max(0, yBot - yTop));
    c.ops.push({ k: 'polyline', color: col(p.color), closed: 0, pts: [x0, yBot, xA, yTop, xD, yS, xS, yS, xR, yBot] });
    if (p.points) {
      const m = col(p.pointColor);
      fill(c.ops, xA - 1, yTop - 1, 3, 3, m);
      fill(c.ops, xD - 1, yS - 1, 3, 3, m);
      fill(c.ops, xS - 1, yS - 1, 3, 3, m);
      fill(c.ops, xR - 1, yBot - 1, 3, 3, m);
    }
  },
});

const NOTE_NAMES = ['C-', 'C#', 'D-', 'D#', 'E-', 'F-', 'F#', 'G-', 'G#', 'A-', 'A#', 'B-'];
const HEX2 = (v: number): string => (v & 0xff).toString(16).toUpperCase().padStart(2, '0');

const tracker = def({
  type: 'tracker', label: 'Tracker', description: 'Pattern grid of text cells with row numbers and a cursor row.', category: 'music',
  defaultSize: { w: 120, h: 72 }, minSize: { w: 16, h: 8 }, focusable: true, clips: true,
  fields: [
    { key: 'rows', label: 'Visible rows', type: 'int', default: 8, min: 1, max: 32, group: 'Layout' },
    { key: 'columns', label: 'Tracks', type: 'int', default: 4, min: 1, max: 8, group: 'Layout' },
    { key: 'data', label: 'Cells (rows x tracks)', type: 'json', default: null, group: 'Data', schema: z.array(z.array(z.string().max(12)).max(8)).max(64).nullable() },
    { key: 'firstRow', label: 'First row number', type: 'int', default: 0, min: 0, max: 255, group: 'Data' },
    { key: 'cursorRow', label: 'Cursor row', type: 'int', default: 0, min: 0, max: 31, bindable: 'value', group: 'Data' },
    { key: 'rowNumbers', label: 'Row numbers', type: 'bool', default: true, group: 'Layout' },
    { ...FONT_FIELD, default: '5x7' },
    { key: 'color', label: 'Cell colour', type: 'color', default: '#FFFFFF', group: 'Style' },
    { key: 'dimColor', label: 'Empty / row-number colour', type: 'color', default: '#848284', group: 'Style' },
    { key: 'cursorColor', label: 'Cursor bar', type: 'color', default: '#0041FF', group: 'Style' },
    { key: 'bg', label: 'Background', type: 'color', default: '', group: 'Style' },
  ],
  dynamic: [{ key: 'cursorRow', range: (p) => [0, Math.max(1, p.rows - 1)], steps: (p) => Math.max(1, p.rows - 1) }],
  render(c) {
    const p = c.props, font = getFont(p.font), fi = fontIndex(p.font);
    if (has(p.bg)) fill(c.ops, c.x, c.y, c.w, c.h, col(p.bg));
    const rowH = Math.max(1, Math.floor(c.h / p.rows));
    fill(c.ops, c.x, c.y + R(c.t('cursorRow') * Math.max(1, p.rows - 1)) * rowH, c.w, rowH, col(p.cursorColor));
    const numW = p.rowNumbers ? measureText('00', font) + 4 : 0;
    const colW = Math.floor((c.w - numW) / p.columns);
    const ty = Math.max(0, (rowH - font.glyphH) >> 1);
    const dim = col(p.dimColor), fg = col(p.color);
    for (let r = 0; r < p.rows; r++) {
      const y = c.y + r * rowH + ty;
      if (p.rowNumbers) c.ops.push({ k: 'text', x: c.x + 1, y, font: fi, scale: 1, color: dim, str: HEX2(p.firstRow + r) });
      for (let k = 0; k < p.columns; k++) {
        const given = Array.isArray(p.data) ? p.data[r]?.[k] : undefined;
        const cell: string = given ?? ((r + k) % 4 === 0 ? NOTE_NAMES[(r * 3 + k * 7) % 12]! + (3 + (k & 1)) : '---');
        const s = fitText(cell, font, 1, colW - 2, false);
        if (s) c.ops.push({ k: 'text', x: c.x + numW + k * colW, y, font: fi, scale: 1, color: /^[-. ]*$/.test(cell) ? dim : fg, str: s });
      }
    }
  },
});

const BLACK_KEYS = [false, true, false, true, false, false, true, false, true, false, true, false];

const pianoroll = def({
  type: 'pianoroll', label: 'Piano roll', description: 'Note grid with a key column, beat lines and a playhead.', category: 'music',
  defaultSize: { w: 160, h: 72 }, minSize: { w: 16, h: 8 }, focusable: true, clips: true,
  fields: [
    { key: 'notes', label: 'Notes [{n,s,l}]', type: 'json', default: [{ n: 48, s: 0, l: 2 }, { n: 52, s: 2, l: 2 }, { n: 55, s: 4, l: 3 }, { n: 59, s: 8, l: 4 }, { n: 57, s: 12, l: 2 }], group: 'Data', schema: z.array(NoteSchema).max(256), help: 'n = MIDI note, s = start beat, l = length in beats.' },
    { key: 'lowNote', label: 'Lowest note', type: 'int', default: 48, min: 0, max: 127, group: 'Layout' },
    { key: 'noteRows', label: 'Note rows', type: 'int', default: 12, min: 1, max: 48, group: 'Layout' },
    { key: 'beats', label: 'Beats', type: 'int', default: 16, min: 1, max: 64, group: 'Layout' },
    { key: 'keyWidth', label: 'Key column width', type: 'int', default: 10, min: 0, max: 40, group: 'Layout' },
    { key: 'color', label: 'Note colour', type: 'color', default: '#FFA200', group: 'Style' },
    { key: 'bg', label: 'Background', type: 'color', default: '#000000', group: 'Style' },
    { key: 'gridColor', label: 'Beat line', type: 'color', default: '#212021', group: 'Style' },
    { key: 'barColor', label: 'Bar line', type: 'color', default: '#424142', group: 'Style' },
    { key: 'whiteKey', label: 'White key', type: 'color', default: '#C6C3C6', group: 'Style' },
    { key: 'blackKey', label: 'Black key', type: 'color', default: '#424142', group: 'Style' },
    ...PLAYHEAD_FIELDS,
  ],
  dynamic: [{ key: 'playhead', range: unit }],
  render(c) {
    const p = c.props;
    if (has(p.bg)) fill(c.ops, c.x, c.y, c.w, c.h, col(p.bg));
    const rowH = Math.max(1, Math.floor(c.h / p.noteRows));
    const kw = Math.min(p.keyWidth, c.w - 1);
    const gx = c.x + kw, gw = c.w - kw;
    const rowY = (pitch: number): number => c.y + (p.noteRows - 1 - (pitch - p.lowNote)) * rowH;
    const bx = (beat: number): number => gx + Math.floor((beat * gw) / p.beats);
    const cellH = rowH > 2 ? rowH - 1 : rowH;
    if (kw > 0) for (let r = 0; r < p.noteRows; r++) {
      const pitch = p.lowNote + r;
      fill(c.ops, c.x, rowY(pitch), kw - 1, cellH, col(BLACK_KEYS[pitch % 12] ? p.blackKey : p.whiteKey));
    }
    for (let b = 0; b <= p.beats; b++) {
      const x = b === p.beats ? gx + gw - 1 : bx(b);
      fill(c.ops, x, c.y, 1, p.noteRows * rowH, col(b % 4 === 0 ? p.barColor : p.gridColor));
    }
    const noteColor = col(p.color);
    for (const note of p.notes as { n: number; s: number; l: number }[]) {
      if (note.n < p.lowNote || note.n >= p.lowNote + p.noteRows || note.s >= p.beats || note.s + note.l <= 0) continue;
      const x0 = bx(Math.max(0, note.s)), x1 = bx(Math.min(p.beats, note.s + note.l));
      fill(c.ops, x0 + 1, rowY(note.n), Math.max(1, x1 - x0 - 1), cellH, noteColor);
    }
    if (p.showPlayhead) fill(c.ops, gx + R(c.t('playhead') * (gw - 1)), c.y, 1, c.h, col(p.playheadColor));
  },
});

const sequencer = def({
  type: 'sequencer', label: 'Step sequencer', description: 'Rows of step cells with a position cursor.', category: 'music',
  defaultSize: { w: 160, h: 16 }, minSize: { w: 8, h: 3 }, focusable: true,
  fields: [
    { key: 'steps', label: 'Steps', type: 'int', default: 16, min: 1, max: 64, group: 'Layout' },
    { key: 'rows', label: 'Tracks', type: 'int', default: 1, min: 1, max: 8, group: 'Layout' },
    { key: 'pattern', label: 'Pattern (0/1 per step, per track)', type: 'json', default: [[1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 0]], group: 'Data', schema: z.array(z.array(z.number()).max(64)).max(8) },
    { key: 'position', label: 'Position', type: 'int', default: 0, min: 0, max: 63, bindable: 'value', group: 'Data' },
    { key: 'showCursor', label: 'Show cursor', type: 'bool', default: true, group: 'Data' },
    { key: 'gap', label: 'Gap', type: 'int', default: 2, min: 0, max: 8, group: 'Layout' },
    { key: 'radius', label: 'Corner radius', type: 'int', default: 0, min: 0, max: 8, group: 'Layout' },
    { key: 'color', label: 'Active step', type: 'color', default: '#FFA200', group: 'Style' },
    { key: 'offColor', label: 'Inactive step', type: 'color', default: '#212021', group: 'Style' },
    { key: 'beatColor', label: 'Inactive downbeat', type: 'color', default: '#424142', group: 'Style' },
    { key: 'cursorColor', label: 'Cursor', type: 'color', default: '#FFFFFF', group: 'Style' },
  ],
  dynamic: [{ key: 'position', range: (p) => [0, Math.max(1, p.steps - 1)], steps: (p) => Math.max(1, p.steps - 1) }],
  render(c) {
    const p = c.props;
    const pitch = Math.max(1, Math.floor((c.w + p.gap) / p.steps));
    const cw = Math.max(1, pitch - p.gap);
    const used = p.steps * pitch - (pitch - cw);
    const ox = c.x + Math.max(0, (c.w - used) >> 1);
    const rowPitch = Math.max(1, Math.floor((c.h + p.gap) / p.rows));
    const ch = Math.max(1, rowPitch - p.gap);
    const on = col(p.color), off = col(p.offColor), beat = col(p.beatColor);
    for (let r = 0; r < p.rows; r++) {
      const row = (p.pattern as number[][])[r] ?? [];
      for (let i = 0; i < p.steps; i++) fill(c.ops, ox + i * pitch, c.y + r * rowPitch, cw, ch, row[i]! > 0 ? on : i % 4 === 0 ? beat : off, p.radius);
    }
    if (p.showCursor) frame(c.ops, ox + R(c.t('position') * Math.max(1, p.steps - 1)) * pitch, c.y, cw, p.rows * rowPitch - (rowPitch - ch), 1, col(p.cursorColor), p.radius);
  },
});

const list = def({
  type: 'list', label: 'List', description: 'Vertical list of text rows with a selection bar (menus, presets).', category: 'control',
  defaultSize: { w: 100, h: 60 }, minSize: { w: 8, h: 8 }, focusable: true, clips: true,
  fields: [
    { key: 'items', label: 'Items', type: 'json', default: ['Item 1', 'Item 2', 'Item 3', 'Item 4'], group: 'Data', schema: z.array(z.string().max(64)).max(128) },
    { key: 'selected', label: 'Selected row (visible index)', type: 'int', default: 0, min: 0, max: 127, bindable: 'value', group: 'Data' },
    { key: 'scroll', label: 'First visible item', type: 'int', default: 0, min: 0, max: 127, group: 'Data' },
    { key: 'rowHeight', label: 'Row height (0 = auto)', type: 'int', default: 0, min: 0, max: 64, group: 'Layout' },
    FONT_FIELD,
    { key: 'color', label: 'Text colour', type: 'color', default: '#FFFFFF', group: 'Style' },
    { key: 'selColor', label: 'Selection bar', type: 'color', default: '#0041FF', group: 'Style' },
    { key: 'bg', label: 'Background', type: 'color', default: '', group: 'Style' },
    { key: 'scrollbar', label: 'Scrollbar', type: 'bool', default: true, group: 'Layout' },
    { key: 'scrollColor', label: 'Scrollbar colour', type: 'color', default: '#848284', group: 'Style' },
  ],
  dynamic: [{
    key: 'selected',
    range: (p, s) => [0, Math.max(1, listVisible(p, s.h) - 1)],
    steps: (p, s) => Math.max(1, listVisible(p, s.h) - 1),
  }],
  render(c) {
    const p = c.props, font = getFont(p.font), fi = fontIndex(p.font);
    if (has(p.bg)) fill(c.ops, c.x, c.y, c.w, c.h, col(p.bg));
    const rowH = listRowH(p), visible = listVisible(p, c.h);
    const items = p.items as string[];
    const overflow = items.length > visible;
    const sbW = p.scrollbar && overflow ? 3 : 0;
    fill(c.ops, c.x, c.y + R(c.t('selected') * Math.max(1, visible - 1)) * rowH, c.w - sbW, rowH, col(p.selColor));
    const first = clamp(p.scroll, 0, Math.max(0, items.length - visible));
    const ty = Math.max(0, (rowH - font.glyphH) >> 1), fg = col(p.color);
    for (let k = 0; k < visible && first + k < items.length; k++) {
      const s = fitText(items[first + k]!, font, 1, c.w - sbW - 4, true);
      if (s) c.ops.push({ k: 'text', x: c.x + 2, y: c.y + k * rowH + ty, font: fi, scale: 1, color: fg, str: s });
    }
    if (sbW) {
      const thumbH = Math.max(3, Math.floor((c.h * visible) / items.length));
      const thumbY = c.y + Math.floor(((c.h - thumbH) * first) / Math.max(1, items.length - visible));
      fill(c.ops, c.x + c.w - 2, thumbY, 2, thumbH, col(p.scrollColor));
    }
  },
});
function listRowH(p: Record<string, any>): number {
  return p.rowHeight > 0 ? p.rowHeight : getFont(p.font).lineHeight + 2;
}
function listVisible(p: Record<string, any>, h: number): number {
  return Math.max(1, Math.floor(h / listRowH(p)));
}

const group = def({
  type: 'group', label: 'Group', description: 'Container: children are positioned relative to the group origin.', category: 'structure',
  defaultSize: { w: 64, h: 64 },
  fields: [{ key: 'clip', label: 'Clip children to the group box', type: 'bool', default: false, group: 'Layout' }],
  render() { /* children are compiled by the screen compiler */ },
});

const custom = def({
  type: 'custom', label: 'Custom', description: 'User-defined list of primitive draw ops in a scalable view box — always editable.', category: 'structure',
  defaultSize: { w: 48, h: 48 }, clips: true,
  fields: [
    { key: 'viewW', label: 'View width (0 = pixels)', type: 'number', default: 48, min: 0, max: 4096, group: 'View' },
    { key: 'viewH', label: 'View height (0 = pixels)', type: 'number', default: 48, min: 0, max: 4096, group: 'View' },
    {
      key: 'ops', label: 'Draw ops', type: 'json', group: 'Drawing', schema: z.array(CustomDrawOp).max(256),
      default: [
        { op: 'frame', x: 0, y: 0, w: 48, h: 48, color: '#848284', t: 1, radius: 4 },
        { op: 'polyline', points: [[8, 36], [18, 14], [28, 30], [40, 10]], color: '#FFA200' },
      ],
      help: 'rect, frame, line, ellipse, arc, polyline, text. Coordinates are in view units and scale with the widget.',
    },
  ],
  render(c) {
    const p = c.props;
    const sx = (v: number): number => R(p.viewW > 0 ? (v * c.w) / p.viewW : v);
    const sy = (v: number): number => R(p.viewH > 0 ? (v * c.h) / p.viewH : v);
    const X = (v: number): number => c.x + sx(v), Y = (v: number): number => c.y + sy(v);
    for (const o of p.ops as CustomDrawOp[]) {
      if (!has(o.color)) continue;
      const color = col(o.color);
      switch (o.op) {
        case 'rect': fill(c.ops, X(o.x), Y(o.y), X(o.x + o.w) - X(o.x), Y(o.y + o.h) - Y(o.y), color, Math.max(0, R(o.radius ?? 0))); break;
        case 'frame': frame(c.ops, X(o.x), Y(o.y), X(o.x + o.w) - X(o.x), Y(o.y + o.h) - Y(o.y), Math.max(1, R(o.t ?? 1)), color, Math.max(0, R(o.radius ?? 0))); break;
        case 'line': line(c.ops, X(o.x1), Y(o.y1), X(o.x2), Y(o.y2), color); break;
        case 'ellipse': c.ops.push({ k: 'ellipse', x: clampCoord(X(o.x)), y: clampCoord(Y(o.y)), w: clampCoord(X(o.x + o.w) - X(o.x)), h: clampCoord(Y(o.y + o.h) - Y(o.y)), t: Math.max(0, R(o.t ?? 0)), color }); break;
        case 'arc': {
          const a0 = R((o.from * TURN) / 360), a1 = R((o.to * TURN) / 360);
          const r = Math.max(1, Math.min(sx(o.r), sy(o.r)));
          c.ops.push({ k: 'arc', cx: clampCoord(X(o.cx)), cy: clampCoord(Y(o.cy)), r: clampCoord(r), t: Math.max(1, R(o.t ?? 1)), a0: Math.min(a0, a1), a1: Math.max(a0, a1), color });
          break;
        }
        case 'polyline': pushPolyline(c.ops, o.points.flatMap(([px, py]) => [X(px), Y(py)]), color, !!o.closed); break;
        case 'text': {
          const fontId = o.font && FONT_IDS.includes(o.font) ? o.font : DEFAULT_FONT;
          c.ops.push({ k: 'text', x: clampCoord(X(o.x)), y: clampCoord(Y(o.y)), font: fontIndex(fontId), scale: clamp(R(o.scale ?? 1), 1, 8), color, str: o.text.slice(0, 64) });
          break;
        }
      }
    }
  },
});

const MESH_CHANNEL_KEYS = ['a1', 'a2', 'a3', 'a4'] as const;
const SAMPLE_MESH = sampleInstrumentMesh();

/**
 * Animated 2D instrument picture (OP-22, h1 style): a wireframe mesh whose vertex groups rotate, scale or
 * move with up to four bindable channel values. One `line` op per edge keeps the op structure constant;
 * see mesh2d.ts for the exactness rules of each channel kind.
 */
const mesh2d = def({
  type: 'mesh2d', label: '2D mesh', description: 'Animated instrument picture: a 2D wireframe (pasted from Blender) whose vertex groups rotate, scale or move with bound values.', category: 'display',
  defaultSize: { w: 96, h: 96 }, minSize: { w: 8, h: 8 }, clips: true,
  fields: [
    { key: 'viewW', label: 'View width', type: 'number', default: SAMPLE_MESH.viewW, min: 1, max: 4096, group: 'View', help: 'Width of the mesh coordinate box; it scales to the widget width.' },
    { key: 'viewH', label: 'View height', type: 'number', default: SAMPLE_MESH.viewH, min: 1, max: 4096, group: 'View', help: 'Height of the mesh coordinate box; it scales to the widget height.' },
    {
      key: 'mesh', label: 'Mesh', type: 'json', group: 'Mesh', schema: Mesh2dGeometry,
      default: { vertices: SAMPLE_MESH.vertices, edges: SAMPLE_MESH.edges, groups: SAMPLE_MESH.groups, vertexGroup: SAMPLE_MESH.vertexGroup, tris: SAMPLE_MESH.tris, triColor: SAMPLE_MESH.triColor },
      help: `vertices [[x,y]], edges [[a,b]], tris [[a,b,c]] + triColor, groups [{name,pivot,color}], vertexGroup [index per vertex]. Copy in Blender (Ctrl+C, or fBox → Copy as fBox 2D mesh) and paste here with Ctrl+V. Limits: ${MESH2D_LIMITS.vertices} vertices, ${MESH2D_LIMITS.edges} edges, ${MESH2D_LIMITS.tris} triangles, ${MESH2D_LIMITS.groups} groups.`,
    },
    {
      key: 'channels', label: 'Animation channels', type: 'json', group: 'Animation', schema: z.array(Mesh2dChannel).max(MESH2D_CHANNELS), default: SAMPLE_MESH.channels,
      help: `Up to ${MESH2D_CHANNELS} channels: {group, kind: rotate|scale|offsetX|offsetY, amount}. Channel n is driven by value a<n>. Rotation is exact at both ends and linear in between; keep sweeps ≤ ${MESH2D_ROTATE_EXACT_DEG}°.`,
    },
    ...MESH_CHANNEL_KEYS.map((key, i): FieldDesc => ({ key, label: `Channel ${i + 1} value`, type: 'number', default: 0, min: 0, max: 1, step: 0.01, bindable: 'value', group: 'Animation', help: `0 = rest pose, 1 = full amount of channel ${i + 1}. Bind to MIDI, a parameter, an audio level or state.` })),
    { key: 'color', label: 'Edge colour', type: 'color', default: '#FFFFFF', group: 'Style', help: 'Colour of edges whose group has no colour of its own; empty hides edges.' },
    { key: 'fill', label: 'Fill colour', type: 'color', default: '#848284', group: 'Style', help: 'Colour of filled faces without a material colour; empty hides faces.' },
    { key: 'bg', label: 'Background', type: 'color', default: '', group: 'Style' },
  ],
  dynamic: MESH_CHANNEL_KEYS.map((key) => ({ key, range: unit })),
  render(c) {
    const p = c.props;
    if (has(p.bg)) fill(c.ops, c.x, c.y, c.w, c.h, col(p.bg));
    const g = p.mesh as Mesh2dGeometry;
    const issues = meshIssues(g);
    if (issues.length) { c.warn(`mesh2d: ${issues[0]}`); missingImage(c); return; }
    const channels = (p.channels as Mesh2dChannel[]).slice(0, MESH2D_CHANNELS);
    for (const ch of channels) if (!g.groups.some((grp) => grp.name === ch.group)) c.warn(`mesh2d channel targets missing group "${ch.group}"`);
    const posed = poseMesh2d(g, channels, MESH_CHANNEL_KEYS.map((k) => c.t(k)));
    const X = (v: number): number => c.x + R((v * c.w) / p.viewW), Y = (v: number): number => c.y + R((v * c.h) / p.viewH);
    const base = col(p.color);
    const groupColor = g.groups.map((grp) => (grp.color && has(grp.color) ? col(grp.color) : base));
    if (has(p.fill) || g.triColor.some((x) => has(x))) {
      g.tris.forEach(([a, b, d], i) => {
        const tc = g.triColor[i];
        const color = tc && has(tc) ? col(tc) : has(p.fill) ? col(p.fill) : -1;
        if (color < 0) return;
        c.ops.push({ k: 'tri', x0: clampCoord(X(posed[a]![0])), y0: clampCoord(Y(posed[a]![1])), x1: clampCoord(X(posed[b]![0])), y1: clampCoord(Y(posed[b]![1])), x2: clampCoord(X(posed[d]![0])), y2: clampCoord(Y(posed[d]![1])), color });
      });
    }
    if (!has(p.color)) return;
    for (const [a, b] of g.edges) {
      const gi = g.vertexGroup[a] ?? -1;
      // the far border of the view box maps to x + w / y + h; keep outlines on the widget's last pixel row / column
      const ex = (v: number): number => Math.min(X(v), c.x + c.w - 1), ey = (v: number): number => Math.min(Y(v), c.y + c.h - 1);
      line(c.ops, ex(posed[a]![0]), ey(posed[a]![1]), ex(posed[b]![0]), ey(posed[b]![1]), gi >= 0 ? groupColor[gi] ?? base : base);
    }
  },
});

const DEFS: WidgetDef[] = [text, rect, lineDef, ellipse, image, icon, knob, fader, meter, waveform, scope, envelope, tracker, pianoroll, sequencer, list, group, custom, mesh2d];
const BY_TYPE = new Map<string, WidgetDef>(DEFS.map((d) => [d.type, d]));

export const WIDGET_TYPES: readonly WidgetType[] = DEFS.map((d) => d.type);
export function getWidgetDef(type: string): WidgetDef {
  const d = BY_TYPE.get(type);
  if (!d) throw new Error(`Unknown widget type "${type}"`);
  return d;
}
export function listWidgetDefs(): WidgetDef[] {
  return DEFS.slice();
}
/** Props a prop key may be bound through, with the kind of binding it accepts. */
export function bindableProps(type: string): { key: string; label: string; kind: 'value' | 'array' }[] {
  return getWidgetDef(type).fields.filter((f) => f.bindable).map((f) => ({ key: f.key, label: f.label, kind: f.bindable! }));
}
export function defaultProps(type: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of getWidgetDef(type).fields) out[f.key] = f.default === null || typeof f.default !== 'object' ? f.default : structuredClone(f.default);
  return out;
}
/** Validate props strictly (tools / inspector); returns human-readable issues. */
export function validateProps(type: string, props: Record<string, unknown>): string[] {
  const r = getWidgetDef(type).schema.safeParse(props);
  return r.success ? [] : r.error.issues.map((i) => `${i.path.join('.') || '(props)'}: ${i.message}`);
}

/** Create a widget of `type` with library defaults. */
export function createWidget(
  type: WidgetType,
  init: { id: string; x?: number; y?: number; w?: number; h?: number; name?: string; props?: Record<string, unknown>; bindings?: Record<string, Binding>; focusIndex?: number },
): Widget {
  const d = getWidgetDef(type);
  return {
    id: init.id, type, name: init.name ?? d.label,
    x: Math.round(init.x ?? 0), y: Math.round(init.y ?? 0),
    w: Math.max(d.minSize.w, Math.round(init.w ?? d.defaultSize.w)), h: Math.max(d.minSize.h, Math.round(init.h ?? d.defaultSize.h)),
    visible: true, locked: false,
    props: { ...defaultProps(type), ...(init.props ?? {}) },
    bindings: { ...(init.bindings ?? {}) },
    ...(init.focusIndex != null ? { focusIndex: init.focusIndex } : {}),
    ...(type === 'group' ? { children: [] } : {}),
  };
}

export { KNOB_A0, KNOB_SWEEP };

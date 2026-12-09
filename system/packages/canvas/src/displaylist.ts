/**
 * Display-list IR shared by the TypeScript rasterizer, the editor preview and the C band renderer.
 *
 * A screen compiles to a flat list of primitive ops with absolute integer coordinates. Everything a
 * primitive needs is an integer (colours are RGB565, angles are 1/4096 turn clockwise from 12 o'clock),
 * so the TS rasterizer and the C runtime can be bit-exact without floating point.
 */

export type Op =
  /** Set the clip rectangle (intersected with the screen). */
  | { k: 'clip'; x: number; y: number; w: number; h: number }
  /** Filled rectangle with optional corner radius. */
  | { k: 'fillRect'; x: number; y: number; w: number; h: number; r: number; color: number }
  /** Rectangle outline of thickness `t` (drawn inside the box) with optional corner radius. */
  | { k: 'strokeRect'; x: number; y: number; w: number; h: number; r: number; t: number; color: number }
  /** 1-pixel Bresenham line, both end points included. */
  | { k: 'line'; x0: number; y0: number; x1: number; y1: number; color: number }
  /** Ellipse inscribed in the box; `t` = 0 fills, otherwise a ring of thickness `t`. */
  | { k: 'ellipse'; x: number; y: number; w: number; h: number; t: number; color: number }
  /** Circular ring segment from angle `a0` to `a1` (clockwise), outer radius `r`, thickness `t`. */
  | { k: 'arc'; cx: number; cy: number; r: number; t: number; a0: number; a1: number; color: number }
  /** Radial line from radius `r0` to `r1` at angle `a`. */
  | { k: 'needle'; cx: number; cy: number; r0: number; r1: number; a: number; color: number }
  /** Connected line segments; `pts` is x0,y0,x1,y1,... `closed` joins the last point to the first. */
  | { k: 'polyline'; color: number; closed: number; pts: number[] }
  /** One line of text at its top-left corner. `font` indexes FONTS. */
  | { k: 'text'; x: number; y: number; font: number; scale: number; color: number; str: string }
  /**
   * A number formatted at draw time: `value` is scaled by 10^decimals; `align` 0/1/2 = left/centre/right
   * inside [x, x+w). flags bit 0 = always show the sign.
   */
  | { k: 'number'; x: number; y: number; w: number; align: number; font: number; scale: number; color: number; decimals: number; flags: number; value: number; prefix: string; suffix: string }
  /** Image `img` (index into DisplayList.images), frame `frame`, integer `scale`; `color` tints 1-bit images. */
  | { k: 'blit'; x: number; y: number; img: number; frame: number; scale: number; color: number }
  /** Plot of sample array `arr` (int8) in a box. mode 0 = line, 1 = filled from the centre, 2 = bars from the bottom. */
  | { k: 'plot'; x: number; y: number; w: number; h: number; arr: number; mode: number; color: number }
  /**
   * Filled triangle. A pixel is covered when its centre is inside; centres exactly on an edge belong to the
   * triangle on one side only (shared-edge rule), so meshes of adjacent triangles have no gaps or overlaps.
   * Coordinates outside ±TRI_MAX_COORD are not drawn (keeps the integer edge functions inside 32 bits).
   */
  | { k: 'tri'; x0: number; y0: number; x1: number; y1: number; x2: number; y2: number; color: number };

export type OpKind = Op['k'];

/** Integer argument order per op. This is the wire/patch layout — append only, never reorder. */
export const OP_FIELDS = {
  clip: ['x', 'y', 'w', 'h'],
  fillRect: ['x', 'y', 'w', 'h', 'r', 'color'],
  strokeRect: ['x', 'y', 'w', 'h', 'r', 't', 'color'],
  line: ['x0', 'y0', 'x1', 'y1', 'color'],
  ellipse: ['x', 'y', 'w', 'h', 't', 'color'],
  arc: ['cx', 'cy', 'r', 't', 'a0', 'a1', 'color'],
  needle: ['cx', 'cy', 'r0', 'r1', 'a', 'color'],
  polyline: ['color', 'closed'],
  text: ['x', 'y', 'font', 'scale', 'color'],
  number: ['x', 'y', 'w', 'align', 'font', 'scale', 'color', 'decimals', 'flags', 'value'],
  blit: ['x', 'y', 'img', 'frame', 'scale', 'color'],
  plot: ['x', 'y', 'w', 'h', 'arr', 'mode', 'color'],
  tri: ['x0', 'y0', 'x1', 'y1', 'x2', 'y2', 'color'],
} as const satisfies Record<OpKind, readonly string[]>;

export const OP_CODES: Record<OpKind, number> = {
  clip: 1, fillRect: 2, strokeRect: 3, line: 4, ellipse: 5, arc: 6, needle: 7, polyline: 8, text: 9, number: 10, blit: 11, plot: 12, tri: 13,
};
export const OP_KINDS: OpKind[] = Object.keys(OP_CODES) as OpKind[];
const KIND_BY_CODE = new Map<number, OpKind>(OP_KINDS.map((k) => [OP_CODES[k], k]));

/** Longest polyline one op may carry (bounded so the C renderer can use a fixed argument buffer). */
export const MAX_POLY_POINTS = 30;
/** Largest absolute coordinate a `tri` op is drawn with (larger triangles are skipped, in TS and C alike). */
export const TRI_MAX_COORD = 4095;
/** Full turn in angle units. */
export const TURN = 4096;

export interface RasterImage {
  w: number;
  h: number;
  /** rgb565: Uint16Array w*h. mono1: Uint8Array, rows padded to bytes, bit 7 = leftmost. */
  format: 'rgb565' | 'mono1';
  data: Uint16Array | Uint8Array;
  /** rgb565 colour key treated as transparent, or -1. */
  key: number;
  /** Animation frames stacked vertically (frame height = h / frames). */
  frames: number;
}

export interface DisplayList {
  width: number;
  height: number;
  ops: Op[];
  images: RasterImage[];
  /** Sample arrays for `plot` ops (int8, -127..127). */
  arrays: Int8Array[];
}

/** Logical integer arguments of an op (the patchable fields), in wire order. */
export function opArgs(op: Op): number[] {
  const fields = OP_FIELDS[op.k] as readonly string[];
  const out = new Array<number>(fields.length);
  for (let i = 0; i < fields.length; i++) out[i] = (op as any)[fields[i]!];
  if (op.k === 'polyline') { out.push(op.pts.length >> 1); for (const p of op.pts) out.push(p); }
  return out;
}

/** Copy of `op` with logical argument `index` replaced. */
export function withOpArg(op: Op, index: number, value: number): Op {
  const fields = OP_FIELDS[op.k] as readonly string[];
  if (index < fields.length) return { ...op, [fields[index]!]: value } as Op;
  if (op.k === 'polyline' && index > fields.length) {
    const pts = op.pts.slice();
    pts[index - fields.length - 1] = value;
    return { ...op, pts };
  }
  return op;
}

// ---------------------------------------------------------------------------------------------
// Integer trigonometry (shared table; the C runtime carries the same 65 entries)
// ---------------------------------------------------------------------------------------------

/** sin(i * pi/128) * 16384 for i = 0..64. */
export const SIN_Q14: readonly number[] = [
  0, 402, 804, 1205, 1606, 2006, 2404, 2801, 3196, 3590, 3981, 4370, 4756, 5139, 5520, 5897, 6270, 6639, 7005, 7366, 7723,
  8076, 8423, 8765, 9102, 9434, 9760, 10080, 10394, 10702, 11003, 11297, 11585, 11866, 12140, 12406, 12665, 12916, 13160,
  13395, 13623, 13842, 14053, 14256, 14449, 14635, 14811, 14978, 15137, 15286, 15426, 15557, 15679, 15791, 15893, 15986,
  16069, 16143, 16207, 16261, 16305, 16340, 16364, 16379, 16384,
];

function quarter(f: number): number {
  const i = f >> 4, frac = f & 15;
  if (i >= 64) return SIN_Q14[64]!;
  return SIN_Q14[i]! + (((SIN_Q14[i + 1]! - SIN_Q14[i]!) * frac) >> 4);
}
/** Sine of an angle in 1/4096 turns, Q14 (-16384..16384). */
export function sinQ14(a: number): number {
  a = ((a % TURN) + TURN) % TURN;
  const q = a >> 10, f = a & 1023;
  switch (q) {
    case 0: return quarter(f);
    case 1: return quarter(1024 - f);
    case 2: return 0 - quarter(f);
    default: return 0 - quarter(1024 - f);
  }
}
export function cosQ14(a: number): number {
  return sinQ14(a + 1024);
}
/** r * q14 rounded half away from zero (identical in C; no reliance on arithmetic shifts of negatives). */
export function mulQ14(r: number, q: number): number {
  const v = r * q;
  return v >= 0 ? (v + 8192) >> 14 : -((-v + 8192) >> 14);
}
/** delta * q / 65536 rounded half away from zero; q is a Q16 slot value 0..65536. */
export function scaleQ16(delta: number, q: number): number {
  return delta >= 0 ? Math.floor((delta * q + 32768) / 65536) : -Math.floor((-delta * q + 32768) / 65536);
}

// ---------------------------------------------------------------------------------------------
// Wire encoding (int16 words) — the format of the emitted C tables
// ---------------------------------------------------------------------------------------------

export interface EncodedOps {
  /** header (code | argc << 8) then argc words per op; terminated by a 0 word. */
  words: Int16Array;
  strings: string[];
  /** Word offset of each op header, by op index. */
  offsets: number[];
}

const toI16 = (v: number): number => {
  const t = Math.trunc(v);
  if (t > 32767 || t < -32768) throw new RangeError(`display-list argument ${v} does not fit in int16`);
  return t;
};

export function encodeOps(ops: readonly Op[]): EncodedOps {
  const words: number[] = [];
  const strings: string[] = [];
  const offsets: number[] = [];
  const str = (s: string): number => {
    let i = strings.indexOf(s);
    if (i < 0) { i = strings.length; strings.push(s); }
    return i;
  };
  for (const op of ops) {
    offsets.push(words.length);
    const fields = OP_FIELDS[op.k] as readonly string[];
    const args: number[] = [];
    for (const f of fields) {
      const v = (op as any)[f] as number;
      if (f === 'color') args.push(((v & 0xffff) << 16) >> 16);
      else if (op.k === 'number' && f === 'value') {
        const t = Math.trunc(v) | 0;
        args.push(((t & 0xffff) << 16) >> 16, t >> 16);
      } else args.push(toI16(v));
    }
    if (op.k === 'polyline') {
      if (op.pts.length > MAX_POLY_POINTS * 2) throw new RangeError(`polyline has more than ${MAX_POLY_POINTS} points`);
      args.push(op.pts.length >> 1);
      for (const p of op.pts) args.push(toI16(p));
    } else if (op.k === 'text') args.push(str(op.str));
    else if (op.k === 'number') args.push(str(op.prefix), str(op.suffix));
    words.push(OP_CODES[op.k] | (args.length << 8), ...args);
  }
  words.push(0);
  return { words: Int16Array.from(words), strings, offsets };
}

export function decodeOps(words: ArrayLike<number>, strings: readonly string[]): Op[] {
  const ops: Op[] = [];
  let i = 0;
  while (i < words.length) {
    const head = words[i]!;
    if (head === 0) break;
    const kind = KIND_BY_CODE.get(head & 0xff);
    const argc = (head >> 8) & 0x7f;
    if (!kind) throw new Error(`Unknown display-list opcode ${head & 0xff} at word ${i}`);
    const a = Array.from({ length: argc }, (_, j) => words[i + 1 + j]!);
    i += 1 + argc;
    const fields = OP_FIELDS[kind] as readonly string[];
    const op: any = { k: kind };
    let j = 0;
    for (const f of fields) {
      if (f === 'color') op[f] = a[j++]! & 0xffff;
      else if (kind === 'number' && f === 'value') { op[f] = (a[j]! & 0xffff) | (a[j + 1]! << 16); j += 2; }
      else op[f] = a[j++]!;
    }
    if (kind === 'polyline') { const n = a[j++]!; op.pts = a.slice(j, j + n * 2); }
    else if (kind === 'text') op.str = strings[a[j]!] ?? '';
    else if (kind === 'number') { op.prefix = strings[a[j]!] ?? ''; op.suffix = strings[a[j + 1]!] ?? ''; }
    ops.push(op as Op);
  }
  return ops;
}

/** Clamp to the int16 coordinate range of the wire format. */
export function clampCoord(v: number): number {
  const t = Math.round(v);
  return t > 32767 ? 32767 : t < -32768 ? -32768 : t;
}

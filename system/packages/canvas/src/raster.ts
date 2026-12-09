/**
 * Deterministic software rasterizer for display lists. Integer math only; no DOM.
 *
 * `rasterize()` renders the whole screen; `rasterizeBand()` renders rows [y0, y0+rows) into a band buffer
 * exactly as the device does (the FM-1 firmware has no full framebuffer). Every primitive decides each
 * pixel from the op's own geometry, never from the clip, so the bands are byte-identical to the full
 * render. native/fm1box_gfx.c mirrors this file function by function.
 */
import { cosQ14, mulQ14, sinQ14, TRI_MAX_COORD, TURN, type DisplayList, type Op, type RasterImage } from './displaylist';
import { FONTS, formatScaledInt, glyphIndex, measureText, type BitmapFont } from './fonts';

export interface RasterTarget {
  data: Uint16Array;
  width: number;
  height: number;
}
export interface Rect { x: number; y: number; w: number; h: number }

/** Limits that keep every intermediate product inside 32 bits (64 for the ellipse test) in the C runtime. */
export const MAX_RADIUS = 1024;
export const MAX_ELLIPSE = 2048;
export const MAX_ARC_RADIUS = 4096;

export function createTarget(width: number, height: number): RasterTarget {
  return { data: new Uint16Array(width * height), width, height };
}

/** Corner inset of row `i` (0 = outermost) for corner radius `r`. */
export function cornerInset(r: number, i: number): number {
  if (i >= r) return 0;
  const yy = 2 * (r - i) - 1, lim = 4 * r * r;
  let k = 0;
  while (k < r) {
    const xx = 2 * (r - k) - 1;
    if (xx * xx + yy * yy <= lim) break;
    k++;
  }
  return k;
}

/** First column (0-based from the box's left edge) inside the ellipse on row `i`, or -1 if the row is empty. */
export function ellipseEdge(w: number, h: number, i: number): number {
  const yy = 2 * i + 1 - h;
  const rhs = w * w * h * h - yy * yy * w * w;
  if (rhs < 0) return -1;
  const half = (w + 1) >> 1;
  for (let j = 0; j < half; j++) {
    const xx = 2 * j + 1 - w;
    if (xx * xx * h * h <= rhs) return j;
  }
  return -1;
}

class Raster {
  private buf: Uint16Array;
  private W: number;
  /** base clip: screen ∩ band ∩ caller clip */
  private bx0: number; private by0: number; private bx1: number; private by1: number;
  private cx0 = 0; private cy0 = 0; private cx1 = 0; private cy1 = 0;
  private bufY0: number;

  constructor(private dl: DisplayList, buf: Uint16Array, y0: number, rows: number, clip?: Rect) {
    this.buf = buf;
    this.W = dl.width;
    this.bufY0 = y0;
    this.bx0 = 0; this.bx1 = dl.width;
    this.by0 = Math.max(0, y0); this.by1 = Math.min(dl.height, y0 + rows);
    if (clip) {
      this.bx0 = Math.max(this.bx0, clip.x); this.bx1 = Math.min(this.bx1, clip.x + clip.w);
      this.by0 = Math.max(this.by0, clip.y); this.by1 = Math.min(this.by1, clip.y + clip.h);
    }
    this.cx0 = this.bx0; this.cy0 = this.by0; this.cx1 = this.bx1; this.cy1 = this.by1;
  }

  run(): void {
    if (this.bx0 >= this.bx1 || this.by0 >= this.by1) return;
    for (const op of this.dl.ops) this.exec(op);
  }

  private exec(op: Op): void {
    switch (op.k) {
      case 'clip':
        this.cx0 = Math.max(this.bx0, op.x); this.cy0 = Math.max(this.by0, op.y);
        this.cx1 = Math.min(this.bx1, op.x + op.w); this.cy1 = Math.min(this.by1, op.y + op.h);
        break;
      case 'fillRect': this.fillRect(op.x, op.y, op.w, op.h, op.r, op.color); break;
      case 'strokeRect': this.strokeRect(op.x, op.y, op.w, op.h, op.r, op.t, op.color); break;
      case 'line': this.line(op.x0, op.y0, op.x1, op.y1, op.color); break;
      case 'ellipse': this.ellipse(op.x, op.y, op.w, op.h, op.t, op.color); break;
      case 'arc': this.arc(op.cx, op.cy, op.r, op.t, op.a0, op.a1, op.color); break;
      case 'needle':
        this.line(
          op.cx + mulQ14(op.r0, sinQ14(op.a)), op.cy - mulQ14(op.r0, cosQ14(op.a)),
          op.cx + mulQ14(op.r1, sinQ14(op.a)), op.cy - mulQ14(op.r1, cosQ14(op.a)), op.color,
        );
        break;
      case 'polyline': {
        const p = op.pts, n = p.length >> 1;
        if (n === 1) this.line(p[0]!, p[1]!, p[0]!, p[1]!, op.color);
        for (let i = 0; i + 1 < n; i++) this.line(p[i * 2]!, p[i * 2 + 1]!, p[i * 2 + 2]!, p[i * 2 + 3]!, op.color);
        if (op.closed && n > 2) this.line(p[n * 2 - 2]!, p[n * 2 - 1]!, p[0]!, p[1]!, op.color);
        break;
      }
      case 'text': this.text(op.x, op.y, FONTS[op.font] ?? FONTS[0]!, op.scale, op.color, op.str); break;
      case 'number': {
        const font = FONTS[op.font] ?? FONTS[0]!;
        const scale = op.scale < 1 ? 1 : op.scale;
        const s = op.prefix + formatScaledInt(op.value, op.decimals, (op.flags & 1) !== 0) + op.suffix;
        const tw = measureText(s, font, scale);
        const x = op.align === 1 ? op.x + Math.trunc((op.w - tw) / 2) : op.align === 2 ? op.x + op.w - tw : op.x;
        this.text(x, op.y, font, scale, op.color, s);
        break;
      }
      case 'blit': { const img = this.dl.images[op.img]; if (img) this.blit(op.x, op.y, img, op.frame, op.scale, op.color); break; }
      case 'plot': { const arr = this.dl.arrays[op.arr]; if (arr) this.plot(op.x, op.y, op.w, op.h, arr, op.mode, op.color); break; }
      case 'tri': this.tri(op.x0, op.y0, op.x1, op.y1, op.x2, op.y2, op.color); break;
    }
  }

  /**
   * Filled triangle, bit-identical to gfx_tri in native/fm1box_gfx.c. Works in doubled coordinates so pixel
   * centres (2x+1, 2y+1) and vertices (2x, 2y) are integers; the edge functions stay below 2^28.
   */
  private tri(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number, color: number): void {
    for (const v of [x0, y0, x1, y1, x2, y2]) if (v > TRI_MAX_COORD || v < -TRI_MAX_COORD) return;
    const edge = (ax: number, ay: number, bx: number, by: number, px: number, py: number): number => (bx - ax) * (py - ay) - (by - ay) * (px - ax);
    let area = edge(x0, y0, x1, y1, x2, y2);
    if (area === 0) return;
    if (area < 0) { const tx = x1, ty = y1; x1 = x2; y1 = y2; x2 = tx; y2 = ty; area = -area; }
    // shared-edge rule: an edge a->b owns the centres exactly on it when it runs downwards (or leftwards when flat)
    const owns = (ax: number, ay: number, bx: number, by: number): boolean => by > ay || (by === ay && bx < ax);
    const o0 = owns(x1, y1, x2, y2), o1 = owns(x2, y2, x0, y0), o2 = owns(x0, y0, x1, y1);
    const ya = Math.max(Math.min(y0, y1, y2), this.cy0), yb = Math.min(Math.max(y0, y1, y2) + 1, this.cy1);
    const xa = Math.max(Math.min(x0, x1, x2), this.cx0), xb = Math.min(Math.max(x0, x1, x2) + 1, this.cx1);
    for (let y = ya; y < yb; y++) {
      const py = 2 * y + 1;
      let run = -1;
      for (let x = xa; x < xb; x++) {
        const px = 2 * x + 1;
        const w0 = edge(2 * x1, 2 * y1, 2 * x2, 2 * y2, px, py), w1 = edge(2 * x2, 2 * y2, 2 * x0, 2 * y0, px, py), w2 = edge(2 * x0, 2 * y0, 2 * x1, 2 * y1, px, py);
        const inside = (w0 > 0 || (w0 === 0 && o0)) && (w1 > 0 || (w1 === 0 && o1)) && (w2 > 0 || (w2 === 0 && o2));
        if (inside) { if (run < 0) run = x; } else if (run >= 0) { this.span(y, run, x, color); run = -1; }
      }
      if (run >= 0) this.span(y, run, xb, color);
    }
  }

  /** Fill [xa, xb) on row y, clipped. */
  private span(y: number, xa: number, xb: number, color: number): void {
    if (y < this.cy0 || y >= this.cy1) return;
    if (xa < this.cx0) xa = this.cx0;
    if (xb > this.cx1) xb = this.cx1;
    if (xa >= xb) return;
    const o = (y - this.bufY0) * this.W;
    this.buf.fill(color, o + xa, o + xb);
  }
  private px(x: number, y: number, color: number): void {
    if (x < this.cx0 || x >= this.cx1 || y < this.cy0 || y >= this.cy1) return;
    this.buf[(y - this.bufY0) * this.W + x] = color;
  }

  private fillRect(x: number, y: number, w: number, h: number, r: number, color: number): void {
    if (w <= 0 || h <= 0) return;
    const ya = Math.max(y, this.cy0), yb = Math.min(y + h, this.cy1);
    if (ya >= yb || x >= this.cx1 || x + w <= this.cx0) return;
    if (r > w >> 1) r = w >> 1;
    if (r > h >> 1) r = h >> 1;
    if (r > MAX_RADIUS) r = MAX_RADIUS;
    for (let yy = ya; yy < yb; yy++) {
      const i = yy - y;
      const ins = r > 0 ? (i < r ? cornerInset(r, i) : i >= h - r ? cornerInset(r, h - 1 - i) : 0) : 0;
      this.span(yy, x + ins, x + w - ins, color);
    }
  }

  private strokeRect(x: number, y: number, w: number, h: number, r: number, t: number, color: number): void {
    if (w <= 0 || h <= 0 || t <= 0) return;
    if (2 * t >= w || 2 * t >= h) { this.fillRect(x, y, w, h, r, color); return; }
    const ya = Math.max(y, this.cy0), yb = Math.min(y + h, this.cy1);
    if (ya >= yb || x >= this.cx1 || x + w <= this.cx0) return;
    if (r > w >> 1) r = w >> 1;
    if (r > h >> 1) r = h >> 1;
    if (r > MAX_RADIUS) r = MAX_RADIUS;
    const hi = h - 2 * t, ri = r > t ? r - t : 0;
    for (let yy = ya; yy < yb; yy++) {
      const i = yy - y;
      const ins = r > 0 ? (i < r ? cornerInset(r, i) : i >= h - r ? cornerInset(r, h - 1 - i) : 0) : 0;
      if (i < t || i >= h - t) { this.span(yy, x + ins, x + w - ins, color); continue; }
      const k = i - t;
      const insI = ri > 0 ? (k < ri ? cornerInset(ri, k) : k >= hi - ri ? cornerInset(ri, hi - 1 - k) : 0) : 0;
      this.span(yy, x + ins, x + t + insI, color);
      this.span(yy, x + w - t - insI, x + w - ins, color);
    }
  }

  private line(x0: number, y0: number, x1: number, y1: number, color: number): void {
    // reject when the bounding box misses the clip
    if ((x0 < this.cx0 && x1 < this.cx0) || (x0 >= this.cx1 && x1 >= this.cx1)) return;
    if ((y0 < this.cy0 && y1 < this.cy0) || (y0 >= this.cy1 && y1 >= this.cy1)) return;
    if (y0 === y1) { this.span(y0, Math.min(x0, x1), Math.max(x0, x1) + 1, color); return; }
    const dx = Math.abs(x1 - x0), sx = x0 < x1 ? 1 : -1;
    const dy = -Math.abs(y1 - y0), sy = y0 < y1 ? 1 : -1;
    let err = dx + dy;
    for (;;) {
      this.px(x0, y0, color);
      if (x0 === x1 && y0 === y1) break;
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; x0 += sx; }
      if (e2 <= dx) { err += dx; y0 += sy; }
    }
  }

  private ellipse(x: number, y: number, w: number, h: number, t: number, color: number): void {
    if (w <= 0 || h <= 0 || w > MAX_ELLIPSE || h > MAX_ELLIPSE) return;
    if (w <= 2 || h <= 2) { this.fillRect(x, y, w, h, 0, color); return; }
    const ya = Math.max(y, this.cy0), yb = Math.min(y + h, this.cy1);
    if (ya >= yb || x >= this.cx1 || x + w <= this.cx0) return;
    const wi = w - 2 * t, hi = h - 2 * t;
    for (let yy = ya; yy < yb; yy++) {
      const i = yy - y;
      const a = ellipseEdge(w, h, i);
      if (a < 0) continue;
      if (t > 0 && wi > 0 && hi > 0 && i >= t && i < h - t) {
        const b = wi <= 2 || hi <= 2 ? 0 : ellipseEdge(wi, hi, i - t);
        if (b >= 0) {
          this.span(yy, x + a, x + t + b, color);
          this.span(yy, x + w - t - b, x + w - a, color);
          continue;
        }
      }
      this.span(yy, x + a, x + w - a, color);
    }
  }

  private arc(cx: number, cy: number, r: number, t: number, a0: number, a1: number, color: number): void {
    const sweep = a1 - a0;
    if (r <= 0 || r > MAX_ARC_RADIUS || t <= 0 || sweep <= 0) return;
    const ya = Math.max(cy - r, this.cy0), yb = Math.min(cy + r + 1, this.cy1);
    const xa = Math.max(cx - r, this.cx0), xb = Math.min(cx + r + 1, this.cx1);
    if (ya >= yb || xa >= xb) return;
    const outer = r * r + r;
    const ri = r - t;
    const inner = ri > 0 ? ri * ri + ri : -1;
    const full = sweep >= TURN;
    const d0x = sinQ14(a0), d0y = -cosQ14(a0), d1x = sinQ14(a1), d1y = -cosQ14(a1);
    const wide = sweep > TURN / 2;
    const o0 = (ya - this.bufY0) * this.W;
    for (let yy = ya, o = o0; yy < yb; yy++, o += this.W) {
      const dy = yy - cy;
      for (let xx = xa; xx < xb; xx++) {
        const dx = xx - cx;
        const d2 = dx * dx + dy * dy;
        if (d2 > outer || d2 <= inner) continue;
        if (!full) {
          const c0 = d0x * dy - d0y * dx >= 0; // clockwise from the start direction
          const c1 = dx * d1y - dy * d1x >= 0; // counter-clockwise from the end direction
          if (wide ? !(c0 || c1) : !(c0 && c1)) continue;
        }
        this.buf[o + xx] = color;
      }
    }
  }

  private text(x: number, y: number, font: BitmapFont, scale: number, color: number, str: string): void {
    if (scale < 1) scale = 1;
    const gh = font.glyphH * scale;
    if (y >= this.cy1 || y + gh <= this.cy0) return;
    let penX = x;
    for (let c = 0; c < str.length; c++) {
      const g = glyphIndex(font, str.charCodeAt(c));
      const adv = (font.widths ? font.widths[g]! : font.advance) * scale;
      if (penX < this.cx1 && penX + font.glyphW * scale > this.cx0) {
        const base = g * font.glyphH;
        for (let r = 0; r < font.glyphH; r++) {
          const bits = font.rows[base + r]!;
          if (bits === 0) continue;
          for (let col = 0; col < font.glyphW; col++) {
            if (!(bits & (0x80 >> col))) continue;
            if (scale === 1) this.px(penX + col, y + r, color);
            else for (let sy = 0; sy < scale; sy++) this.span(y + r * scale + sy, penX + col * scale, penX + (col + 1) * scale, color);
          }
        }
      }
      penX += adv;
    }
  }

  private blit(x: number, y: number, img: RasterImage, frame: number, scale: number, color: number): void {
    if (scale < 1) scale = 1;
    const frames = img.frames > 0 ? img.frames : 1;
    const fh = Math.trunc(img.h / frames);
    if (frame < 0) frame = 0;
    if (frame >= frames) frame = frames - 1;
    const ya = Math.max(y, this.cy0), yb = Math.min(y + fh * scale, this.cy1);
    const xa = Math.max(x, this.cx0), xb = Math.min(x + img.w * scale, this.cx1);
    if (ya >= yb || xa >= xb) return;
    const stride = (img.w + 7) >> 3;
    for (let yy = ya; yy < yb; yy++) {
      const sy = frame * fh + Math.trunc((yy - y) / scale);
      const o = (yy - this.bufY0) * this.W;
      for (let xx = xa; xx < xb; xx++) {
        const sx = Math.trunc((xx - x) / scale);
        if (img.format === 'mono1') {
          if (img.data[sy * stride + (sx >> 3)]! & (0x80 >> (sx & 7))) this.buf[o + xx] = color;
        } else {
          const p = img.data[sy * img.w + sx]!;
          if (p !== img.key) this.buf[o + xx] = p;
        }
      }
    }
  }

  private plot(x: number, y: number, w: number, h: number, arr: Int8Array, mode: number, color: number): void {
    const n = arr.length;
    if (w <= 0 || h <= 0 || n === 0) return;
    const xa = Math.max(x, this.cx0), xb = Math.min(x + w, this.cx1);
    if (xa >= xb || y >= this.cy1 || y + h <= this.cy0) return;
    const mid = y + ((h - 1) >> 1);
    const yOf = (i: number): number => {
      const idx = w > 1 ? Math.trunc((i * (n - 1)) / (w - 1)) : 0;
      let v = arr[idx]!;
      if (v < -127) v = -127;
      return y + Math.trunc(((127 - v) * (h - 1) + 127) / 254);
    };
    for (let xx = xa; xx < xb; xx++) {
      const i = xx - x;
      const yi = yOf(i);
      let lo: number, hi: number;
      if (mode === 1) { lo = Math.min(mid, yi); hi = Math.max(mid, yi); }
      else if (mode === 2) { lo = yi; hi = y + h - 1; }
      else {
        const yp = i > 0 ? yOf(i - 1) : yi;
        // join to the previous column without doubling its pixel
        lo = yp < yi ? yp + 1 : yi; hi = yp > yi ? yp - 1 : yi;
        if (lo > hi) { lo = yi; hi = yi; }
      }
      if (lo < this.cy0) lo = this.cy0;
      if (hi >= this.cy1) hi = this.cy1 - 1;
      for (let yy = lo, o = (lo - this.bufY0) * this.W + xx; yy <= hi; yy++, o += this.W) this.buf[o] = color;
    }
  }
}

/** Render the whole display list into `target` (which must match the list's size). */
export function rasterize(dl: DisplayList, target: RasterTarget, opts: { clip?: Rect } = {}): void {
  if (target.width !== dl.width || target.height !== dl.height) {
    throw new Error(`rasterize: target is ${target.width}x${target.height} but the display list is ${dl.width}x${dl.height}`);
  }
  new Raster(dl, target.data, 0, dl.height, opts.clip).run();
}

/**
 * Render rows [y0, y0+rows) into `band` (dl.width * rows words, row 0 = screen row y0).
 * Produces exactly the pixels `rasterize()` produces for those rows.
 */
export function rasterizeBand(dl: DisplayList, y0: number, rows: number, band: Uint16Array, opts: { clip?: Rect } = {}): void {
  if (band.length < dl.width * rows) throw new Error(`rasterizeBand: band buffer holds ${band.length} pixels, needs ${dl.width * rows}`);
  new Raster(dl, band, y0, rows, opts.clip).run();
}

/** Convenience: full render to a fresh buffer. */
export function renderToBuffer(dl: DisplayList): Uint16Array {
  const t = createTarget(dl.width, dl.height);
  rasterize(dl, t);
  return t.data;
}

/** Render by bands of `bandRows` (as the device does) and return the assembled frame. */
export function renderBanded(dl: DisplayList, bandRows: number): Uint16Array {
  const out = new Uint16Array(dl.width * dl.height);
  const band = new Uint16Array(dl.width * bandRows);
  for (let y = 0; y < dl.height; y += bandRows) {
    const rows = Math.min(bandRows, dl.height - y);
    rasterizeBand(dl, y, rows, band);
    out.set(band.subarray(0, dl.width * rows), y * dl.width);
  }
  return out;
}

/** Which bands differ between two frames (true = must be re-sent to the panel). */
export function diffBands(a: Uint16Array, b: Uint16Array, width: number, bandRows: number): boolean[] {
  const rowsTotal = Math.floor(Math.max(a.length, b.length) / width);
  const out: boolean[] = [];
  for (let y = 0; y < rowsTotal; y += bandRows) {
    const from = y * width, to = Math.min(rowsTotal, y + bandRows) * width;
    let dirty = a.length !== b.length;
    for (let i = from; !dirty && i < to; i++) if (a[i] !== b[i]) dirty = true;
    out.push(dirty);
  }
  return out;
}

/** Indices of the bands a rectangle touches. */
export function bandsForRect(r: Rect, bandRows: number, height: number): number[] {
  const y0 = Math.max(0, r.y), y1 = Math.min(height, r.y + r.h);
  const out: number[] = [];
  if (y1 <= y0) return out;
  for (let b = Math.floor(y0 / bandRows); b <= Math.floor((y1 - 1) / bandRows); b++) out.push(b);
  return out;
}

/** Count pixels that differ from `background`. */
export function countNonBackground(buf: Uint16Array, background: number): number {
  let n = 0;
  for (let i = 0; i < buf.length; i++) if (buf[i] !== background) n++;
  return n;
}

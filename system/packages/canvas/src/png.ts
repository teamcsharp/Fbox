/**
 * PNG decode/encode (pure TS on top of fflate's inflate/deflate) and conversion of RGBA images to the
 * panel formats: RGB565 (optional colour-key transparency, optional dithering) and 1-bit.
 */
import { unzlibSync, zlibSync } from 'fflate';
import { rgb565, toRGBA } from './color';
import type { RasterImage } from './displaylist';

export interface RgbaImage { width: number; height: number; rgba: Uint8Array }

const SIG = [137, 80, 78, 71, 13, 10, 26, 10];
let crcTable: Uint32Array | null = null;
export function crc32(data: Uint8Array, crc = 0xffffffff): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  for (let i = 0; i < data.length; i++) crc = crcTable[(crc ^ data[i]!) & 0xff]! ^ (crc >>> 8);
  return crc >>> 0;
}

const be32 = (b: Uint8Array, o: number): number => ((b[o]! << 24) | (b[o + 1]! << 16) | (b[o + 2]! << 8) | b[o + 3]!) >>> 0;

/** Decode a non-interlaced PNG of any colour type / bit depth to RGBA8. Throws on malformed input. */
export function decodePng(bytes: Uint8Array): RgbaImage {
  for (let i = 0; i < 8; i++) if (bytes[i] !== SIG[i]) throw new Error('Not a PNG file (bad signature)');
  let pos = 8;
  let width = 0, height = 0, depth = 0, ctype = 0, interlace = 0;
  let palette: Uint8Array | null = null, trns: Uint8Array | null = null;
  const idat: Uint8Array[] = [];
  let seenIend = false;
  while (pos + 8 <= bytes.length && !seenIend) {
    const len = be32(bytes, pos);
    const type = String.fromCharCode(bytes[pos + 4]!, bytes[pos + 5]!, bytes[pos + 6]!, bytes[pos + 7]!);
    const data = bytes.subarray(pos + 8, pos + 8 + len);
    if (pos + 12 + len > bytes.length) throw new Error(`PNG chunk ${type} is truncated`);
    switch (type) {
      case 'IHDR':
        width = be32(data, 0); height = be32(data, 4); depth = data[8]!; ctype = data[9]!; interlace = data[12]!;
        break;
      case 'PLTE': palette = data; break;
      case 'tRNS': trns = data; break;
      case 'IDAT': idat.push(data); break;
      case 'IEND': seenIend = true; break;
    }
    pos += 12 + len;
  }
  if (!width || !height) throw new Error('PNG has no IHDR chunk');
  if (width > 4096 || height > 4096) throw new Error(`PNG is too large (${width}x${height}; limit 4096x4096)`);
  if (interlace) throw new Error('Interlaced PNGs are not supported; re-save the image without interlacing');
  const channels = ({ 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 } as Record<number, number>)[ctype];
  if (!channels || ![1, 2, 4, 8, 16].includes(depth)) throw new Error(`Unsupported PNG colour type ${ctype} / bit depth ${depth}`);
  if (ctype === 3 && !palette) throw new Error('Indexed PNG has no palette');
  const total = idat.reduce((s, c) => s + c.length, 0);
  const z = new Uint8Array(total);
  let o = 0;
  for (const c of idat) { z.set(c, o); o += c.length; }
  let raw: Uint8Array;
  try { raw = unzlibSync(z); } catch (e) { throw new Error(`PNG image data is corrupt (${e instanceof Error ? e.message : String(e)})`); }
  const bpp = Math.max(1, (channels * depth) >> 3);
  const stride = (width * channels * depth + 7) >> 3;
  if (raw.length < (stride + 1) * height) throw new Error('PNG image data is shorter than the header declares');
  const cur = new Uint8Array(stride), prev = new Uint8Array(stride);
  const rgba = new Uint8Array(width * height * 4);
  const maxV = (1 << depth) - 1;
  /** Unscaled sample `i` of a row (raw bits; 16-bit samples are returned whole). */
  const rawSample = (row: Uint8Array, i: number): number => {
    if (depth === 8) return row[i]!;
    if (depth === 16) return (row[i * 2]! << 8) | row[i * 2 + 1]!;
    const bit = i * depth;
    return (row[bit >> 3]! >> (8 - depth - (bit & 7))) & maxV;
  };
  const sample = (row: Uint8Array, i: number): number => {
    const v = rawSample(row, i);
    return depth === 8 ? v : depth === 16 ? v >> 8 : Math.round((v * 255) / maxV);
  };
  const t16 = (i: number): number => (trns && trns.length >= i * 2 + 2 ? (trns[i * 2]! << 8) | trns[i * 2 + 1]! : -1);
  for (let y = 0; y < height; y++) {
    const off = y * (stride + 1);
    const filter = raw[off]!;
    for (let i = 0; i < stride; i++) {
      const x = raw[off + 1 + i]!;
      const a = i >= bpp ? cur[i - bpp]! : 0, b = prev[i]!, c = i >= bpp ? prev[i - bpp]! : 0;
      let v: number;
      switch (filter) {
        case 0: v = x; break;
        case 1: v = x + a; break;
        case 2: v = x + b; break;
        case 3: v = x + ((a + b) >> 1); break;
        case 4: { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v = x + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c); break; }
        default: throw new Error(`PNG uses unknown filter type ${filter}`);
      }
      cur[i] = v & 0xff;
    }
    for (let x = 0; x < width; x++) {
      const d = (y * width + x) * 4;
      let r: number, g: number, b: number, a = 255;
      switch (ctype) {
        case 0:
          r = g = b = sample(cur, x);
          if (trns && rawSample(cur, x) === t16(0)) a = 0;
          break;
        case 2:
          r = sample(cur, x * 3); g = sample(cur, x * 3 + 1); b = sample(cur, x * 3 + 2);
          if (trns && rawSample(cur, x * 3) === t16(0) && rawSample(cur, x * 3 + 1) === t16(1) && rawSample(cur, x * 3 + 2) === t16(2)) a = 0;
          break;
        case 3: { const i = rawSample(cur, x); r = palette![i * 3] ?? 0; g = palette![i * 3 + 1] ?? 0; b = palette![i * 3 + 2] ?? 0; if (trns && i < trns.length) a = trns[i]!; break; }
        case 4: r = g = b = sample(cur, x * 2); a = sample(cur, x * 2 + 1); break;
        default: r = sample(cur, x * 4); g = sample(cur, x * 4 + 1); b = sample(cur, x * 4 + 2); a = sample(cur, x * 4 + 3);
      }
      rgba[d] = r; rgba[d + 1] = g; rgba[d + 2] = b; rgba[d + 3] = a;
    }
    prev.set(cur);
  }
  return { width, height, rgba };
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)) ^ 0xffffffff);
  return out;
}

/** Encode RGBA8 as a PNG (8-bit RGB when fully opaque, RGBA otherwise). Output is deterministic. */
export function encodePng(width: number, height: number, rgba: Uint8Array | Uint8ClampedArray): Uint8Array {
  if (rgba.length < width * height * 4) throw new Error('encodePng: pixel buffer is too small');
  let opaque = true;
  for (let i = 3; i < width * height * 4; i += 4) if (rgba[i] !== 255) { opaque = false; break; }
  const ch = opaque ? 3 : 4;
  const raw = new Uint8Array((width * ch + 1) * height);
  let o = 0;
  for (let y = 0; y < height; y++) {
    raw[o++] = 0;
    for (let x = 0; x < width; x++) {
      const s = (y * width + x) * 4;
      raw[o++] = rgba[s]!; raw[o++] = rgba[s + 1]!; raw[o++] = rgba[s + 2]!;
      if (!opaque) raw[o++] = rgba[s + 3]!;
    }
  }
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, width); dv.setUint32(4, height);
  ihdr[8] = 8; ihdr[9] = opaque ? 2 : 6;
  const parts = [Uint8Array.from(SIG), chunk('IHDR', ihdr), chunk('IDAT', zlibSync(raw, { level: 9 })), chunk('IEND', new Uint8Array(0))];
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let p = 0;
  for (const part of parts) { out.set(part, p); p += part.length; }
  return out;
}

/** Encode an RGB565 frame as PNG, optionally nearest-neighbour upscaled. */
export function frameToPng(frame: Uint16Array, width: number, height: number, scale = 1): Uint8Array {
  const rgba = toRGBA(frame) as Uint8ClampedArray;
  if (scale <= 1) return encodePng(width, height, rgba);
  const W = width * scale, H = height * scale;
  const big = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) {
    const sy = Math.floor(y / scale);
    for (let x = 0; x < W; x++) {
      const s = (sy * width + Math.floor(x / scale)) * 4, d = (y * W + x) * 4;
      big[d] = rgba[s]!; big[d + 1] = rgba[s + 1]!; big[d + 2] = rgba[s + 2]!; big[d + 3] = 255;
    }
  }
  return encodePng(W, H, big);
}

export interface ConvertOptions {
  format?: 'rgb565' | 'mono1';
  /** none: ignore alpha. key: transparent pixels become the colour key. auto (default): key only if the image has transparency. */
  transparency?: 'none' | 'key' | 'auto';
  /** none | ordered (4x4 Bayer) | fs (Floyd–Steinberg). */
  dither?: 'none' | 'ordered' | 'fs';
  /** Colour key (RGB565) used for transparent pixels. */
  keyColor?: number;
  /** mono1: luminance threshold 0..255 for opaque images. */
  threshold?: number;
  frames?: number;
}

const BAYER4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
const DEFAULT_KEY = 0xf81f;

/** Convert an RGBA image to a panel-format raster image. */
export function convertImage(src: RgbaImage, opts: ConvertOptions = {}): RasterImage {
  const { width: w, height: h, rgba } = src;
  const format = opts.format ?? 'rgb565';
  const dither = opts.dither ?? 'none';
  let hasAlpha = false;
  for (let i = 3; i < w * h * 4; i += 4) if (rgba[i]! < 128) { hasAlpha = true; break; }
  const frames = Math.max(1, Math.floor(opts.frames ?? 1));

  if (format === 'mono1') {
    const stride = (w + 7) >> 3;
    const data = new Uint8Array(stride * h);
    const threshold = opts.threshold ?? 128;
    const err = dither === 'fs' ? new Float64Array(w * h) : null;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        if (rgba[i + 3]! < 128) continue;
        let on: boolean;
        if (hasAlpha && dither === 'none') on = true; // alpha is the mask
        else {
          let lum = (rgba[i]! * 77 + rgba[i + 1]! * 150 + rgba[i + 2]! * 29) >> 8;
          if (dither === 'ordered') on = lum > (BAYER4[(y & 3) * 4 + (x & 3)]! * 16 + 8);
          else if (err) {
            lum += Math.round(err[y * w + x]!);
            on = lum >= threshold;
            const e = lum - (on ? 255 : 0);
            if (x + 1 < w) err[y * w + x + 1]! += (e * 7) / 16;
            if (y + 1 < h) {
              if (x > 0) err[(y + 1) * w + x - 1]! += (e * 3) / 16;
              err[(y + 1) * w + x]! += (e * 5) / 16;
              if (x + 1 < w) err[(y + 1) * w + x + 1]! += e / 16;
            }
          } else on = lum >= threshold;
        }
        if (on) data[y * stride + (x >> 3)]! |= 0x80 >> (x & 7);
      }
    }
    return { w, h, format: 'mono1', data, key: -1, frames };
  }

  const useKey = opts.transparency === 'key' || ((opts.transparency ?? 'auto') === 'auto' && hasAlpha);
  const key = useKey ? (opts.keyColor ?? DEFAULT_KEY) & 0xffff : -1;
  const data = new Uint16Array(w * h);
  // integer error buffers (x16) for Floyd–Steinberg
  const er = dither === 'fs' ? new Int32Array(w * h * 3) : null;
  const q = (v: number, bits: number): number => { const c = v < 0 ? 0 : v > 255 ? 255 : v; return c >> (8 - bits); };
  const expand = (v: number, bits: number): number => (bits === 5 ? (v << 3) | (v >> 2) : (v << 2) | (v >> 4));
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (useKey && rgba[i + 3]! < 128) { data[y * w + x] = key; continue; }
      let r = rgba[i]!, g = rgba[i + 1]!, b = rgba[i + 2]!;
      if (dither === 'ordered') {
        const t = BAYER4[(y & 3) * 4 + (x & 3)]!; // 0..15
        r += (t >> 1) - 4; g += (t >> 2) - 2; b += (t >> 1) - 4;
      } else if (er) {
        const e = (y * w + x) * 3;
        r += er[e]! >> 4; g += er[e + 1]! >> 4; b += er[e + 2]! >> 4;
      }
      const r5 = q(r, 5), g6 = q(g, 6), b5 = q(b, 5);
      if (er) {
        const errs = [r - expand(r5, 5), g - expand(g6, 6), b - expand(b5, 5)];
        for (let c = 0; c < 3; c++) {
          const e = errs[c]!;
          if (x + 1 < w) er[(y * w + x + 1) * 3 + c]! += e * 7;
          if (y + 1 < h) {
            if (x > 0) er[((y + 1) * w + x - 1) * 3 + c]! += e * 3;
            er[((y + 1) * w + x) * 3 + c]! += e * 5;
            if (x + 1 < w) er[((y + 1) * w + x + 1) * 3 + c]! += e;
          }
        }
      }
      let px = (r5 << 11) | (g6 << 5) | b5;
      if (px === key) px ^= 0x0020; // keep opaque pixels distinct from the colour key
      data[y * w + x] = px;
    }
  }
  return { w, h, format: 'rgb565', data, key, frames };
}

/** Decode a PNG and convert it for the panel in one step. */
export function pngToRaster(bytes: Uint8Array, opts: ConvertOptions = {}): RasterImage {
  return convertImage(decodePng(bytes), opts);
}

/** Flash bytes of a converted image (pixel data only). */
export function rasterBytes(img: RasterImage): number {
  return img.data.byteLength;
}

export { rgb565 };

// ---------------------------------------------------------------------------------------------
// Transport of converted images between the main process and the renderer
// ---------------------------------------------------------------------------------------------

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
export function base64Encode(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]!, b = bytes[i + 1], c = bytes[i + 2];
    out += B64[a >> 2]! + B64[((a & 3) << 4) | ((b ?? 0) >> 4)]! + (b === undefined ? '=' : B64[((b & 15) << 2) | ((c ?? 0) >> 6)]!) + (c === undefined ? '=' : B64[c & 63]!);
  }
  return out;
}
export function base64Decode(text: string): Uint8Array {
  const clean = text.replace(/[^A-Za-z0-9+/]/g, '');
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let o = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const v = [0, 1, 2, 3].map((k) => (i + k < clean.length ? B64.indexOf(clean[i + k]!) : 0));
    const n = (v[0]! << 18) | (v[1]! << 12) | (v[2]! << 6) | v[3]!;
    if (o < out.length) out[o++] = (n >> 16) & 0xff;
    if (o < out.length) out[o++] = (n >> 8) & 0xff;
    if (o < out.length) out[o++] = n & 0xff;
  }
  return out;
}

/** JSON-safe form of a RasterImage (rgb565 words are little-endian). */
export interface WireImage { w: number; h: number; format: 'rgb565' | 'mono1'; key: number; frames: number; data: string }

export function rasterToWire(img: RasterImage): WireImage {
  let bytes: Uint8Array;
  if (img.format === 'rgb565') {
    bytes = new Uint8Array(img.data.length * 2);
    for (let i = 0; i < img.data.length; i++) { bytes[i * 2] = img.data[i]! & 0xff; bytes[i * 2 + 1] = img.data[i]! >> 8; }
  } else bytes = img.data as Uint8Array;
  return { w: img.w, h: img.h, format: img.format, key: img.key, frames: img.frames, data: base64Encode(bytes) };
}
export function rasterFromWire(wire: WireImage): RasterImage {
  const bytes = base64Decode(wire.data);
  if (wire.format === 'mono1') {
    if (bytes.length < ((wire.w + 7) >> 3) * wire.h) throw new Error('rasterFromWire: 1-bit image data is too short');
    return { w: wire.w, h: wire.h, format: 'mono1', data: bytes, key: -1, frames: Math.max(1, wire.frames) };
  }
  if (bytes.length < wire.w * wire.h * 2) throw new Error('rasterFromWire: RGB565 image data is too short');
  const data = new Uint16Array(wire.w * wire.h);
  for (let i = 0; i < data.length; i++) data[i] = bytes[i * 2]! | (bytes[i * 2 + 1]! << 8);
  return { w: wire.w, h: wire.h, format: 'rgb565', data, key: wire.key, frames: Math.max(1, wire.frames) };
}

/** Project setting that stores per-asset conversion options: Record<assetId, ConvertOptions>. */
export const ASSET_OPTIONS_SETTING = 'canvas.assetOptions';

/** Conversion options for an asset: explicit project setting, else by asset kind (icons are 1-bit). */
export function assetConvertOptions(project: { settings: Record<string, unknown>; assets: Record<string, { kind: string; frames?: number }> }, assetId: string): ConvertOptions {
  const asset = project.assets[assetId];
  const stored = (project.settings[ASSET_OPTIONS_SETTING] as Record<string, ConvertOptions> | undefined)?.[assetId] ?? {};
  return { format: asset?.kind === 'icon' ? 'mono1' : 'rgb565', transparency: 'auto', dither: 'none', ...stored, frames: asset?.frames ?? stored.frames ?? 1 };
}

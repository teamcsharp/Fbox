/**
 * Small deterministic PNG encoder/decoder (8-bit RGB, filter 0) built on fflate, RGB565 conversion for
 * LCD screenshots, and the snapshot container. Pure: no DOM, no node:.
 */
import { unzlibSync, zlibSync } from 'fflate';
import { FLASH_SIZE, LCD_HEIGHT, LCD_WIDTH, type Fm1Snapshot } from './emulator.ts';

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
export function crc32(bytes: Uint8Array, start = 0, end = bytes.length): number {
  let c = 0xffffffff;
  for (let i = start; i < end; i++) c = CRC_TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out, 4, 8 + data.length));
  return out;
}

/** Encode tightly packed RGB8 pixels as a PNG. The output is byte-identical for identical input. */
export function encodePngRgb(width: number, height: number, rgb: Uint8Array): Uint8Array {
  if (rgb.length !== width * height * 3) throw new Error(`encodePngRgb: expected ${width * height * 3} bytes, got ${rgb.length}`);
  const stride = width * 3;
  const raw = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y++) raw.set(rgb.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, width); dv.setUint32(4, height);
  ihdr[8] = 8; ihdr[9] = 2; // 8-bit truecolour
  const parts = [Uint8Array.from(SIGNATURE), chunk('IHDR', ihdr), chunk('IDAT', zlibSync(raw, { level: 9 })), chunk('IEND', new Uint8Array(0))];
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

/** Decode a PNG written by encodePngRgb (8-bit RGB, no interlace, filter type 0 rows). Used by tests and comparisons. */
export function decodePngRgb(png: Uint8Array): { width: number; height: number; rgb: Uint8Array } {
  for (let i = 0; i < 8; i++) if (png[i] !== SIGNATURE[i]) throw new Error('decodePngRgb: not a PNG');
  const dv = new DataView(png.buffer, png.byteOffset, png.byteLength);
  let o = 8, width = 0, height = 0;
  const idat: Uint8Array[] = [];
  while (o + 12 <= png.length) {
    const len = dv.getUint32(o);
    const type = String.fromCharCode(png[o + 4]!, png[o + 5]!, png[o + 6]!, png[o + 7]!);
    const data = png.subarray(o + 8, o + 8 + len);
    if (crc32(png, o + 4, o + 8 + len) !== dv.getUint32(o + 8 + len)) throw new Error(`decodePngRgb: bad CRC in ${type}`);
    if (type === 'IHDR') {
      width = dv.getUint32(o + 8); height = dv.getUint32(o + 12);
      if (data[8] !== 8 || data[9] !== 2 || data[12] !== 0) throw new Error('decodePngRgb: only 8-bit non-interlaced RGB is supported');
    } else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    o += 12 + len;
  }
  const packed = new Uint8Array(idat.reduce((s, d) => s + d.length, 0));
  let p = 0;
  for (const d of idat) { packed.set(d, p); p += d.length; }
  const raw = unzlibSync(packed);
  const stride = width * 3;
  const rgb = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    if (raw[y * (stride + 1)] !== 0) throw new Error('decodePngRgb: filtered rows are not supported');
    rgb.set(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)), y * stride);
  }
  return { width, height, rgb };
}

/** RGB565 -> RGB8 with bit replication (0x1f -> 255), nearest-neighbour integer upscale. */
export function rgb565ToRgb(frame: Uint16Array, width = LCD_WIDTH, height = LCD_HEIGHT, scale = 1): Uint8Array {
  const s = Math.max(1, Math.floor(scale));
  const W = width * s;
  const out = new Uint8Array(W * height * s * 3);
  for (let y = 0; y < height; y++) {
    const rowStart = y * s * W * 3;
    for (let x = 0; x < width; x++) {
      const v = frame[y * width + x]!;
      const r5 = v >> 11, g6 = (v >> 5) & 0x3f, b5 = v & 0x1f;
      const r = (r5 << 3) | (r5 >> 2), g = (g6 << 2) | (g6 >> 4), b = (b5 << 3) | (b5 >> 2);
      for (let k = 0; k < s; k++) { const o = rowStart + (x * s + k) * 3; out[o] = r; out[o + 1] = g; out[o + 2] = b; }
    }
    for (let k = 1; k < s; k++) out.copyWithin(rowStart + k * W * 3, rowStart, rowStart + W * 3);
  }
  return out;
}

/** RGB565 -> RGBA8 into an existing buffer (ImageData.data); allocation-free. */
export function rgb565ToRgba(frame: Uint16Array, target: Uint8ClampedArray | Uint8Array): void {
  for (let i = 0, o = 0; i < frame.length; i++, o += 4) {
    const v = frame[i]!;
    const r5 = v >> 11, g6 = (v >> 5) & 0x3f, b5 = v & 0x1f;
    target[o] = (r5 << 3) | (r5 >> 2); target[o + 1] = (g6 << 2) | (g6 >> 4); target[o + 2] = (b5 << 3) | (b5 >> 2); target[o + 3] = 255;
  }
}

export function lcdToPng(frame: Uint16Array, scale = 1): Uint8Array {
  const s = Math.max(1, Math.floor(scale));
  return encodePngRgb(LCD_WIDTH * s, LCD_HEIGHT * s, rgb565ToRgb(frame, LCD_WIDTH, LCD_HEIGHT, s));
}

/** Pixels that are not black. */
export function litPixels(frame: Uint16Array): number {
  let n = 0;
  for (let i = 0; i < frame.length; i++) if (frame[i] !== 0) n++;
  return n;
}

// ---------------------------------------------------------------------------------------------
// Snapshot container: "FM1SNAP1" | u32 LE meta length | meta JSON (UTF-8/ASCII) | zlib(flash)
// ---------------------------------------------------------------------------------------------

const SNAP_MAGIC = 'FM1SNAP1';

export interface SnapshotMeta extends Omit<Fm1Snapshot, 'flash'> {
  /** Free-form fields added by the host (name, firmware id, package sha256, created time …). */
  [key: string]: unknown;
}

export function encodeSnapshot(snapshot: Fm1Snapshot, extra: Record<string, unknown> = {}): Uint8Array {
  const { flash, ...meta } = snapshot;
  const json = JSON.stringify({ ...extra, ...meta }).replace(/[\u0080-￿]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
  const packed = zlibSync(flash, { level: 6 });
  const out = new Uint8Array(8 + 4 + json.length + packed.length);
  for (let i = 0; i < 8; i++) out[i] = SNAP_MAGIC.charCodeAt(i);
  new DataView(out.buffer).setUint32(8, json.length, true);
  for (let i = 0; i < json.length; i++) out[12 + i] = json.charCodeAt(i);
  out.set(packed, 12 + json.length);
  return out;
}

export function decodeSnapshotMeta(bytes: Uint8Array): { meta: SnapshotMeta; dataOffset: number } {
  let magic = '';
  for (let i = 0; i < 8; i++) magic += String.fromCharCode(bytes[i] ?? 0);
  if (magic !== SNAP_MAGIC) throw Object.assign(new Error('Not an FM1box Twin snapshot file'), { code: 'invalid_snapshot' });
  const n = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(8, true);
  if (n > bytes.length - 12 || n > 1 << 20) throw Object.assign(new Error('Corrupt snapshot header'), { code: 'invalid_snapshot' });
  let json = '';
  for (let i = 0; i < n; i++) json += String.fromCharCode(bytes[12 + i]!);
  return { meta: JSON.parse(json) as SnapshotMeta, dataOffset: 12 + n };
}

export function decodeSnapshot(bytes: Uint8Array): { snapshot: Fm1Snapshot; meta: SnapshotMeta } {
  const { meta, dataOffset } = decodeSnapshotMeta(bytes);
  const flash = unzlibSync(bytes.subarray(dataOffset));
  if (flash.length !== FLASH_SIZE) throw Object.assign(new Error(`Snapshot flash is ${flash.length} bytes, expected ${FLASH_SIZE}`), { code: 'invalid_snapshot' });
  if (meta.format !== 'fm1box-twin-snapshot' || meta.version !== 1) throw Object.assign(new Error('Unsupported snapshot format/version'), { code: 'invalid_snapshot' });
  return {
    meta,
    snapshot: {
      format: 'fm1box-twin-snapshot', version: 1, tier: 'binary-emu', packageFnv: String(meta.packageFnv), packageBytes: Number(meta.packageBytes), mhz: Number(meta.mhz),
      flashRevision: Number(meta.flashRevision), emulatedMs: Number(meta.emulatedMs), flashBusy: !!meta.flashBusy, flash,
    },
  };
}

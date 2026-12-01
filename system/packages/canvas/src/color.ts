/**
 * Colour utilities for the RGB565 target panel. Pure integer math.
 */

/** Pack 8-bit channels into RGB565 (truncating, as the device driver does). */
export function rgb565(r: number, g: number, b: number): number {
  return (((r & 0xff) >> 3) << 11) | (((g & 0xff) >> 2) << 5) | ((b & 0xff) >> 3);
}

/** Expand RGB565 to 8-bit channels with bit replication (0x1f -> 0xff). */
export function rgb565ToRgb888(c: number): [number, number, number] {
  const r5 = (c >> 11) & 0x1f, g6 = (c >> 5) & 0x3f, b5 = c & 0x1f;
  return [(r5 << 3) | (r5 >> 2), (g6 << 2) | (g6 >> 4), (b5 << 3) | (b5 >> 2)];
}

/** Parse "#RGB" / "#RRGGBB" (leading # optional). Returns null for anything else. */
export function parseHexColor(hex: unknown): { r: number; g: number; b: number } | null {
  if (typeof hex !== 'string') return null;
  let s = hex.trim();
  if (s.startsWith('#')) s = s.slice(1);
  if (/^[0-9a-fA-F]{3}$/.test(s)) s = s[0]! + s[0]! + s[1]! + s[1]! + s[2]! + s[2]!;
  if (!/^[0-9a-fA-F]{6}$/.test(s)) return null;
  const n = parseInt(s, 16);
  return { r: (n >> 16) & 0xff, g: (n >> 8) & 0xff, b: n & 0xff };
}

/** "" / "none" / "transparent" / undefined mean "do not draw". */
export function isNoColor(c: unknown): boolean {
  return c == null || c === '' || c === 'none' || c === 'transparent';
}

export function hexToRgb565(hex: unknown, fallback = 0): number {
  const c = parseHexColor(hex);
  return c ? rgb565(c.r, c.g, c.b) : fallback;
}

export function rgb565ToHex(c: number): string {
  const [r, g, b] = rgb565ToRgb888(c);
  return '#' + ((r << 16) | (g << 8) | b).toString(16).padStart(6, '0').toUpperCase();
}

/** Round-trip a hex colour through the panel format: what the device will actually show. */
export function quantizeHex(hex: string): string {
  return rgb565ToHex(hexToRgb565(hex));
}

/** A small UI palette that is exactly representable in RGB565. */
export const PALETTE: Record<string, string> = {
  black: '#000000', white: '#FFFFFF', gray: '#848284', dim: '#424142', dark: '#212021',
  red: '#FF0000', orange: '#FF8200', amber: '#FFA200', yellow: '#FFFF00', green: '#00FF00',
  teal: '#00C3A5', cyan: '#00FFFF', blue: '#0041FF', purple: '#8400FF', magenta: '#FF00FF', pink: '#FF61A5',
};

let lut: Uint32Array | null = null;
const LITTLE_ENDIAN = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;

/** Convert an RGB565 buffer to RGBA8888 (for canvas ImageData / PNG). `out` is reused when given. */
export function toRGBA(src: Uint16Array, out?: Uint8ClampedArray | Uint8Array): Uint8ClampedArray | Uint8Array {
  const dst = out ?? new Uint8ClampedArray(src.length * 4);
  if (dst.length < src.length * 4) throw new Error('toRGBA: output buffer too small');
  if (LITTLE_ENDIAN && dst.byteOffset % 4 === 0) {
    if (!lut) {
      lut = new Uint32Array(65536);
      for (let c = 0; c < 65536; c++) {
        const [r, g, b] = rgb565ToRgb888(c);
        lut[c] = (0xff000000 | (b << 16) | (g << 8) | r) >>> 0;
      }
    }
    const d32 = new Uint32Array(dst.buffer, dst.byteOffset, src.length);
    for (let i = 0; i < src.length; i++) d32[i] = lut[src[i]!]!;
    return dst;
  }
  for (let i = 0, j = 0; i < src.length; i++, j += 4) {
    const [r, g, b] = rgb565ToRgb888(src[i]!);
    dst[j] = r; dst[j + 1] = g; dst[j + 2] = b; dst[j + 3] = 255;
  }
  return dst;
}

/** FNV-1a (two independent 32-bit lanes) over the pixel words; stable golden hash, 16 hex chars. */
export function hashPixels(buf: Uint16Array): string {
  let a = 0x811c9dc5, b = 0x01000193 ^ 0x5bd1e995;
  for (let i = 0; i < buf.length; i++) {
    const v = buf[i]!;
    a ^= v & 0xff; a = Math.imul(a, 0x01000193);
    a ^= v >> 8; a = Math.imul(a, 0x01000193);
    b ^= v; b = Math.imul(b, 0x5bd1e995); b ^= b >>> 15;
  }
  return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0');
}

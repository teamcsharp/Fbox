import { describe, expect, it } from 'vitest';
import { zlibSync } from 'fflate';
import { rgb565 } from './color';
import {
  assetConvertOptions, base64Decode, base64Encode, convertImage, crc32, decodePng, encodePng, frameToPng, pngToRaster, rasterBytes, rasterFromWire, rasterToWire, type RgbaImage,
} from './png';
import { rng } from './test-fixtures';

function randomImage(w: number, h: number, seed: number, alpha: boolean): RgbaImage {
  const r = rng(seed);
  const rgba = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    rgba[i * 4] = Math.floor(r() * 256); rgba[i * 4 + 1] = Math.floor(r() * 256); rgba[i * 4 + 2] = Math.floor(r() * 256);
    rgba[i * 4 + 3] = alpha ? (r() < 0.3 ? 0 : 255) : 255;
  }
  return { width: w, height: h, rgba };
}

function be32(v: number): number[] { return [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255]; }
function chunk(type: string, data: number[] | Uint8Array): number[] {
  const body = [...type].map((c) => c.charCodeAt(0)).concat([...data]);
  return [...be32(data.length), ...body, ...be32((crc32(Uint8Array.from(body)) ^ 0xffffffff) >>> 0)];
}
/** Hand-build a PNG from raw (already filtered) scanlines. */
function rawPng(w: number, h: number, depth: number, ctype: number, scanlines: number[], extra: number[] = [], interlace = 0): Uint8Array {
  return Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, ...chunk('IHDR', [...be32(w), ...be32(h), depth, ctype, 0, 0, interlace]), ...extra, ...chunk('IDAT', zlibSync(Uint8Array.from(scanlines))), ...chunk('IEND', [])]);
}

describe('PNG encode / decode', () => {
  it('computes CRC-32', () => {
    expect((crc32(Uint8Array.from([...'IEND'].map((c) => c.charCodeAt(0)))) ^ 0xffffffff) >>> 0).toBe(0xae426082);
  });
  it('round-trips opaque and transparent images byte-exactly', () => {
    for (const alpha of [false, true]) {
      const img = randomImage(37, 23, alpha ? 2 : 1, alpha);
      const png = encodePng(img.width, img.height, img.rgba);
      expect([...png.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
      const back = decodePng(png);
      expect(back.width).toBe(37);
      expect(back.height).toBe(23);
      expect(back.rgba).toEqual(img.rgba);
      // encoding is deterministic
      expect(encodePng(img.width, img.height, img.rgba)).toEqual(png);
    }
  });
  it('undoes every scanline filter type', () => {
    // 3x5 RGB image, one filter type per row; expected pixels computed from the PNG filter definitions
    const rows = [[10, 20, 30, 40, 50, 60, 70, 80, 90], [5, 5, 5, 6, 6, 6, 7, 7, 7], [1, 2, 3, 4, 5, 6, 7, 8, 9], [9, 8, 7, 6, 5, 4, 3, 2, 1], [0, 1, 2, 3, 4, 5, 6, 7, 8]];
    const expected: number[][] = [];
    const scan: number[] = [];
    rows.forEach((row, y) => {
      const prev = expected[y - 1] ?? new Array(9).fill(0);
      const out: number[] = [];
      for (let i = 0; i < 9; i++) {
        const a = i >= 3 ? out[i - 3]! : 0, b = prev[i]!, c = i >= 3 ? prev[i - 3]! : 0;
        const paeth = (): number => { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); return pa <= pb && pa <= pc ? a : pb <= pc ? b : c; };
        out.push((row[i]! + [0, a, b, (a + b) >> 1, paeth()][y]!) & 255);
      }
      expected.push(out);
      scan.push(y, ...row);
    });
    const img = decodePng(rawPng(3, 5, 8, 2, scan));
    for (let y = 0; y < 5; y++) for (let x = 0; x < 3; x++) expect([...img.rgba.subarray((y * 3 + x) * 4, (y * 3 + x) * 4 + 4)]).toEqual([...expected[y]!.slice(x * 3, x * 3 + 3), 255]);
  });
  it('decodes palette images with transparency, low bit depths, grey+alpha and 16-bit samples', () => {
    const plte = chunk('PLTE', [255, 0, 0, 0, 255, 0, 0, 0, 255, 9, 9, 9]);
    const trns = chunk('tRNS', [255, 0]);
    const pal = decodePng(rawPng(4, 1, 2, 3, [0, 0b00011011], [...plte, ...trns]));
    expect([...pal.rgba]).toEqual([255, 0, 0, 255, 0, 255, 0, 0, 0, 0, 255, 255, 9, 9, 9, 255]);
    const bits = decodePng(rawPng(8, 1, 1, 0, [0, 0b10100101]));
    expect([...bits.rgba].filter((_, i) => i % 4 === 0)).toEqual([255, 0, 255, 0, 0, 255, 0, 255]);
    const ga = decodePng(rawPng(2, 1, 8, 4, [0, 100, 255, 200, 0]));
    expect([...ga.rgba]).toEqual([100, 100, 100, 255, 200, 200, 200, 0]);
    const deep = decodePng(rawPng(1, 1, 16, 6, [0, 0x12, 0x34, 0x56, 0x78, 0x9a, 0xbc, 0xff, 0xff]));
    expect([...deep.rgba]).toEqual([0x12, 0x56, 0x9a, 0xff]);
  });
  it('reports unusable files with actionable errors', () => {
    expect(() => decodePng(Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8, 9]))).toThrow(/Not a PNG/);
    expect(() => decodePng(rawPng(2, 2, 8, 2, new Array(14).fill(0), [], 1))).toThrow(/Interlaced/);
    expect(() => decodePng(rawPng(2, 2, 8, 2, [0, 1, 2]))).toThrow(/shorter than the header/);
    expect(() => decodePng(rawPng(1, 1, 8, 3, [0, 0]))).toThrow(/no palette/);
    const good = encodePng(2, 2, new Uint8Array(16).fill(255));
    expect(() => decodePng(good.subarray(0, good.length - 20))).toThrow(/truncated|corrupt|shorter/);
    expect(() => encodePng(4, 4, new Uint8Array(8))).toThrow(/too small/);
  });
  it('writes frames as PNG, optionally upscaled', () => {
    const frame = Uint16Array.from([0xf800, 0x07e0, 0x001f, 0xffff]);
    const one = decodePng(frameToPng(frame, 2, 2));
    expect([...one.rgba.subarray(0, 8)]).toEqual([255, 0, 0, 255, 0, 255, 0, 255]);
    const big = decodePng(frameToPng(frame, 2, 2, 3));
    expect(big.width).toBe(6);
    expect([...big.rgba.subarray((5 * 6 + 5) * 4, (5 * 6 + 5) * 4 + 4)]).toEqual([255, 255, 255, 255]);
    expect([...big.rgba.subarray((2 * 6 + 3) * 4, (2 * 6 + 3) * 4 + 3)]).toEqual([0, 255, 0]);
  });
});

describe('conversion to panel formats', () => {
  it('converts to RGB565 and reports flash bytes', () => {
    const img = randomImage(10, 6, 5, false);
    const r = convertImage(img);
    expect(r).toMatchObject({ w: 10, h: 6, format: 'rgb565', key: -1, frames: 1 });
    expect(rasterBytes(r)).toBe(120);
    expect(r.data[0]).toBe(rgb565(img.rgba[0]!, img.rgba[1]!, img.rgba[2]!));
  });
  it('uses a colour key for transparent pixels and keeps opaque pixels distinct from it', () => {
    const rgba = Uint8Array.from([255, 0, 255, 255, 1, 2, 3, 0, 0, 0, 0, 255, 9, 9, 9, 10]);
    const r = convertImage({ width: 4, height: 1, rgba });
    expect(r.key).toBe(0xf81f);
    expect([...r.data]).toEqual([0xf81f ^ 0x20, 0xf81f, 0, 0xf81f]);
    expect(convertImage({ width: 4, height: 1, rgba }, { transparency: 'none' }).key).toBe(-1);
    expect(convertImage({ width: 1, height: 1, rgba: Uint8Array.from([1, 1, 1, 255]) }, { transparency: 'key', keyColor: 0x1234 }).key).toBe(0x1234);
  });
  it('dithers deterministically and reduces banding error', () => {
    // horizontal grey ramp: plain truncation gives flat steps, dithering mixes neighbouring levels
    const w = 64, h = 8;
    const rgba = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) rgba.set([x + 96, x + 96, x + 96, 255], (y * w + x) * 4);
    const src = { width: w, height: h, rgba };
    const plain = convertImage(src), ordered = convertImage(src, { dither: 'ordered' }), fs = convertImage(src, { dither: 'fs' });
    expect(convertImage(src, { dither: 'ordered' }).data).toEqual(ordered.data);
    expect(convertImage(src, { dither: 'fs' }).data).toEqual(fs.data);
    const distinctPerColumn = (d: Uint16Array | Uint8Array): number => { let n = 0; for (let x = 0; x < w; x++) { const s = new Set<number>(); for (let y = 0; y < h; y++) s.add(d[y * w + x]!); if (s.size > 1) n++; } return n; };
    expect(distinctPerColumn(plain.data)).toBe(0);
    expect(distinctPerColumn(ordered.data)).toBeGreaterThan(w / 2);
    expect(distinctPerColumn(fs.data)).toBeGreaterThan(w / 4);
    const meanRed = (d: Uint16Array | Uint8Array): number => { let s = 0; for (const v of d) s += ((v >> 11) << 3) | (v >> 13); return s / d.length; };
    const truth = 96 + 31.5;
    expect(Math.abs(meanRed(fs.data) - truth)).toBeLessThan(Math.abs(meanRed(plain.data) - truth) + 0.5);
  });
  it('converts to 1-bit by alpha mask or by luminance threshold', () => {
    const rgba = Uint8Array.from([0, 0, 0, 255, 0, 0, 0, 0, 255, 255, 255, 255, 0, 0, 0, 0, 255, 255, 255, 255, 0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 255, 255]);
    const mask = convertImage({ width: 9, height: 1, rgba }, { format: 'mono1' });
    expect(mask).toMatchObject({ format: 'mono1', w: 9, h: 1 });
    expect([...mask.data]).toEqual([0b10101111, 0b10000000]);
    const opaque = Uint8Array.from([0, 0, 0, 255, 255, 255, 255, 255, 100, 100, 100, 255, 200, 200, 200, 255]);
    expect([...convertImage({ width: 4, height: 1, rgba: opaque }, { format: 'mono1' }).data]).toEqual([0b01010000]);
    expect([...convertImage({ width: 4, height: 1, rgba: opaque }, { format: 'mono1', threshold: 90 }).data]).toEqual([0b01110000]);
    expect(rasterBytes(mask)).toBe(2);
  });
  it('decodes and converts in one step, carrying the frame count', () => {
    const img = randomImage(4, 8, 11, false);
    const r = pngToRaster(encodePng(4, 8, img.rgba), { frames: 2 });
    expect(r).toMatchObject({ w: 4, h: 8, frames: 2, format: 'rgb565' });
  });
});

describe('renderer transport', () => {
  it('base64 round-trips every length', () => {
    for (let n = 0; n < 20; n++) {
      const bytes = Uint8Array.from({ length: n }, (_, i) => (i * 37 + n) & 255);
      expect(base64Decode(base64Encode(bytes))).toEqual(bytes);
    }
    expect(base64Encode(Uint8Array.from([77, 97, 110]))).toBe('TWFu');
    expect(base64Encode(Uint8Array.from([77]))).toBe('TQ==');
  });
  it('round-trips converted images through the JSON wire form', () => {
    const colour = convertImage(randomImage(7, 5, 3, true));
    const mono = convertImage(randomImage(11, 4, 4, true), { format: 'mono1' });
    for (const img of [colour, mono]) {
      const wire = JSON.parse(JSON.stringify(rasterToWire(img)));
      expect(rasterFromWire(wire)).toEqual(img);
    }
    expect(() => rasterFromWire({ w: 10, h: 10, format: 'rgb565', key: -1, frames: 1, data: 'AAAA' })).toThrow(/too short/);
  });
  it('derives conversion options from the asset kind and project settings', () => {
    const project = { settings: {} as Record<string, unknown>, assets: { a: { kind: 'icon' }, b: { kind: 'sprite', frames: 4 } } };
    expect(assetConvertOptions(project, 'a')).toMatchObject({ format: 'mono1', dither: 'none', frames: 1 });
    expect(assetConvertOptions(project, 'b')).toMatchObject({ format: 'rgb565', frames: 4 });
    project.settings['canvas.assetOptions'] = { a: { format: 'rgb565', dither: 'fs' } };
    expect(assetConvertOptions(project, 'a')).toMatchObject({ format: 'rgb565', dither: 'fs' });
  });
});

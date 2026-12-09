import { describe, expect, it } from 'vitest';
import { hashPixels, hexToRgb565, quantizeHex, rgb565, rgb565ToHex, rgb565ToRgb888, toRGBA, PALETTE } from './color';
import { compileScreen } from './compile';
import { cosQ14, decodeOps, encodeOps, mulQ14, scaleQ16, sinQ14, type DisplayList, type Op } from './displaylist';
import { bandsForRect, cornerInset, countNonBackground, createTarget, diffBands, ellipseEdge, rasterize, rasterizeBand, renderBanded, renderToBuffer } from './raster';
import { addScreen, allTypesScreen, emptyProject, fixtureAssets, randomWidgets, rng, sampleWidget } from './test-fixtures';
import { createWidget, WIDGET_TYPES } from './widgets';

const W = 0xffff;
function dl(ops: Op[], width = 16, height = 12): DisplayList {
  return { width, height, ops, images: [], arrays: [] };
}
function art(list: DisplayList): string[] {
  const buf = renderToBuffer(list);
  const out: string[] = [];
  for (let y = 0; y < list.height; y++) {
    let s = '';
    for (let x = 0; x < list.width; x++) s += buf[y * list.width + x] ? '#' : '.';
    out.push(s);
  }
  return out;
}

describe('colour utilities', () => {
  it('converts hex <-> RGB565', () => {
    expect(rgb565(255, 255, 255)).toBe(0xffff);
    expect(rgb565(255, 0, 0)).toBe(0xf800);
    expect(hexToRgb565('#00FF00')).toBe(0x07e0);
    expect(hexToRgb565('00f')).toBe(0x001f);
    expect(hexToRgb565('nope', 0x1234)).toBe(0x1234);
    expect(rgb565ToHex(0xf800)).toBe('#FF0000');
    expect(rgb565ToRgb888(0xffff)).toEqual([255, 255, 255]);
    expect(rgb565ToRgb888(0x0000)).toEqual([0, 0, 0]);
  });
  it('palette entries survive the panel format unchanged', () => {
    for (const [name, hex] of Object.entries(PALETTE)) expect(quantizeHex(hex), name).toBe(hex);
  });
  it('toRGBA expands pixels and reuses the output buffer', () => {
    const src = Uint16Array.from([0xffff, 0xf800, 0x07e0, 0x001f]);
    const out = toRGBA(src);
    expect([...out]).toEqual([255, 255, 255, 255, 255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255]);
    const again = new Uint8ClampedArray(16);
    expect(toRGBA(src, again)).toBe(again);
    expect(() => toRGBA(src, new Uint8ClampedArray(4))).toThrow(/too small/);
  });
});

describe('integer trigonometry', () => {
  it('hits the cardinal points exactly and is symmetric', () => {
    expect(sinQ14(0)).toBe(0);
    expect(sinQ14(1024)).toBe(16384);
    expect(sinQ14(2048)).toBe(0);
    expect(sinQ14(3072)).toBe(-16384);
    expect(cosQ14(0)).toBe(16384);
    expect(sinQ14(-1024)).toBe(-16384);
    for (let a = 0; a < 4096; a += 7) {
      expect(sinQ14(a) + sinQ14(-a)).toBe(0);
      expect(Math.abs(sinQ14(a) / 16384 - Math.sin((a / 4096) * 2 * Math.PI))).toBeLessThan(0.0005);
    }
  });
  it('rounds half away from zero', () => {
    expect(mulQ14(10, 16384)).toBe(10);
    expect(mulQ14(1, 8192)).toBe(1);
    expect(mulQ14(1, -8192)).toBe(-1);
    expect(scaleQ16(10, 32768)).toBe(5);
    expect(scaleQ16(-10, 32768)).toBe(-5);
    expect(scaleQ16(3, 32768) + scaleQ16(-3, 32768)).toBe(0);
    expect(scaleQ16(100, 65536)).toBe(100);
    expect(scaleQ16(2_000_000_000, 65536)).toBe(2_000_000_000);
  });
});

describe('primitives', () => {
  it('fillRect covers exactly its box and clips to the screen', () => {
    expect(art(dl([{ k: 'fillRect', x: 2, y: 1, w: 4, h: 3, r: 0, color: W }], 8, 5))).toEqual(['........', '..####..', '..####..', '..####..', '........']);
    const buf = renderToBuffer(dl([{ k: 'fillRect', x: -5, y: -5, w: 100, h: 100, r: 0, color: W }], 8, 5));
    expect(countNonBackground(buf, 0)).toBe(40);
    expect(countNonBackground(renderToBuffer(dl([{ k: 'fillRect', x: 2, y: 2, w: 0, h: 5, r: 0, color: W }])), 0)).toBe(0);
  });
  it('rounded rectangles cut the corners symmetrically', () => {
    expect(cornerInset(4, 0)).toBe(2);
    expect(cornerInset(4, 1)).toBe(1);
    expect(cornerInset(4, 2)).toBe(0);
    expect(cornerInset(1, 0)).toBe(0);
    const a = art(dl([{ k: 'fillRect', x: 0, y: 0, w: 12, h: 10, r: 4, color: W }], 12, 10));
    expect(a[0]).toBe('..########..');
    expect(a[1]).toBe('.##########.');
    expect(a[2]).toBe('############');
    expect(a[9]).toBe(a[0]);
    expect(a[8]).toBe(a[1]);
  });
  it('strokeRect draws a frame of the given thickness inside the box', () => {
    expect(art(dl([{ k: 'strokeRect', x: 1, y: 1, w: 6, h: 5, r: 0, t: 1, color: W }], 8, 7))).toEqual(['........', '.######.', '.#....#.', '.#....#.', '.#....#.', '.######.', '........']);
    expect(art(dl([{ k: 'strokeRect', x: 0, y: 0, w: 8, h: 6, r: 0, t: 2, color: W }], 8, 6))).toEqual(['########', '########', '##....##', '##....##', '########', '########']);
    // a stroke thicker than half the box fills it
    expect(countNonBackground(renderToBuffer(dl([{ k: 'strokeRect', x: 0, y: 0, w: 4, h: 4, r: 0, t: 3, color: W }], 4, 4)), 0)).toBe(16);
  });
  it('lines include both end points in every direction', () => {
    expect(art(dl([{ k: 'line', x0: 0, y0: 0, x1: 4, y1: 4, color: W }], 5, 5))).toEqual(['#....', '.#...', '..#..', '...#.', '....#']);
    expect(art(dl([{ k: 'line', x0: 4, y0: 0, x1: 0, y1: 2, color: W }], 5, 3))).toEqual(['....#', '..##.', '##...']);
    expect(art(dl([{ k: 'line', x0: 3, y0: 1, x1: 1, y1: 1, color: W }], 5, 3))[1]).toBe('.###.');
    expect(art(dl([{ k: 'line', x0: 2, y0: 2, x1: 2, y1: 0, color: W }], 5, 3))).toEqual(['..#..', '..#..', '..#..']);
    const fwd = renderToBuffer(dl([{ k: 'line', x0: 1, y0: 2, x1: 14, y1: 9, color: W }]));
    expect(countNonBackground(fwd, 0)).toBe(14);
  });
  it('ellipses are symmetric and rings keep their thickness', () => {
    expect(ellipseEdge(9, 9, 4)).toBe(0);
    const a = art(dl([{ k: 'ellipse', x: 0, y: 0, w: 9, h: 9, t: 0, color: W }], 9, 9));
    expect(a[4]).toBe('#########');
    for (let y = 0; y < 9; y++) {
      expect(a[y]).toBe(a[8 - y]);
      expect(a[y]).toBe([...a[y]!].reverse().join(''));
    }
    const ring = art(dl([{ k: 'ellipse', x: 0, y: 0, w: 11, h: 11, t: 2, color: W }], 11, 11));
    expect(ring[5]).toBe('##.......##');
    expect(ring[0]).toBe(ring[10]);
    // degenerate boxes fall back to rectangles
    expect(countNonBackground(renderToBuffer(dl([{ k: 'ellipse', x: 1, y: 1, w: 2, h: 6, t: 0, color: W }])), 0)).toBe(12);
  });
  it('arcs respect start/end angles, including sweeps over 180 degrees', () => {
    const full = renderToBuffer(dl([{ k: 'arc', cx: 10, cy: 10, r: 8, t: 2, a0: 0, a1: 4096, color: W }], 21, 21));
    const half = renderToBuffer(dl([{ k: 'arc', cx: 10, cy: 10, r: 8, t: 2, a0: 0, a1: 2048, color: W }], 21, 21));
    const three = renderToBuffer(dl([{ k: 'arc', cx: 10, cy: 10, r: 8, t: 2, a0: -1536, a1: 1536, color: W }], 21, 21));
    const nFull = countNonBackground(full, 0), nHalf = countNonBackground(half, 0), nThree = countNonBackground(three, 0);
    expect(nHalf).toBeGreaterThan(nFull * 0.45);
    expect(nHalf).toBeLessThan(nFull * 0.6);
    expect(nThree).toBeGreaterThan(nFull * 0.7);
    expect(nThree).toBeLessThan(nFull * 0.82);
    // clockwise from 12 o'clock: the right half is drawn, the far left is not
    expect(half[10 * 21 + 18]).toBe(W);
    expect(half[10 * 21 + 2]).toBe(0);
    // the knob sweep leaves the bottom open and covers the top
    expect(three[2 * 21 + 10]).toBe(W);
    expect(three[18 * 21 + 10]).toBe(0);
    expect(countNonBackground(renderToBuffer(dl([{ k: 'arc', cx: 10, cy: 10, r: 8, t: 2, a0: 100, a1: 100, color: W }], 21, 21)), 0)).toBe(0);
  });
  it('needles point clockwise from 12 o\'clock', () => {
    const up = art(dl([{ k: 'needle', cx: 5, cy: 5, r0: 0, r1: 4, a: 0, color: W }], 11, 11));
    expect(up.map((r) => r[5]).join('')).toBe('.#####.....');
    const right = art(dl([{ k: 'needle', cx: 5, cy: 5, r0: 2, r1: 4, a: 1024, color: W }], 11, 11));
    expect(right[5]).toBe('.......###.');
  });
  it('clip restricts drawing and is reset by a full-screen clip', () => {
    const a = art(dl([
      { k: 'clip', x: 2, y: 1, w: 3, h: 2 }, { k: 'fillRect', x: 0, y: 0, w: 8, h: 4, r: 0, color: W },
      { k: 'clip', x: 0, y: 0, w: 8, h: 4 }, { k: 'fillRect', x: 7, y: 3, w: 1, h: 1, r: 0, color: W },
    ], 8, 4));
    expect(a).toEqual(['........', '..###...', '..###...', '.......#']);
  });
  it('blits RGB565 with a colour key and 1-bit images with a tint, with integer scaling and frames', () => {
    const img = { w: 2, h: 2, format: 'rgb565' as const, data: Uint16Array.from([1, 0xf81f, 3, 4]), key: 0xf81f, frames: 1 };
    const list: DisplayList = { width: 4, height: 4, ops: [{ k: 'fillRect', x: 0, y: 0, w: 4, h: 4, r: 0, color: 9 }, { k: 'blit', x: 0, y: 0, img: 0, frame: 0, scale: 2, color: 0 }], images: [img], arrays: [] };
    expect([...renderToBuffer(list)]).toEqual([1, 1, 9, 9, 1, 1, 9, 9, 3, 3, 4, 4, 3, 3, 4, 4]);
    const mono = { w: 3, h: 2, format: 'mono1' as const, data: Uint8Array.from([0b10100000, 0b01000000]), key: -1, frames: 2 };
    const m: DisplayList = { width: 3, height: 1, ops: [{ k: 'blit', x: 0, y: 0, img: 0, frame: 1, scale: 1, color: 7 }], images: [mono], arrays: [] };
    expect([...renderToBuffer(m)]).toEqual([0, 7, 0]);
  });
  it('plots sample arrays as a connected line, filled or as bars', () => {
    const arr = Int8Array.from([-127, 127]);
    const base = { x: 0, y: 0, w: 2, h: 5, arr: 0, color: W } as const;
    const line: DisplayList = { width: 2, height: 5, ops: [{ k: 'plot', ...base, mode: 0 }], images: [], arrays: [arr] };
    expect(art(line)).toEqual(['.#', '.#', '.#', '.#', '#.']);
    expect(art({ ...line, ops: [{ k: 'plot', ...base, mode: 2 }] })).toEqual(['.#', '.#', '.#', '.#', '##']);
    expect(art({ ...line, ops: [{ k: 'plot', ...base, mode: 1 }] })).toEqual(['.#', '.#', '##', '#.', '#.']);
  });
  it('formats numbers at draw time with alignment', () => {
    const op: Op = { k: 'number', x: 0, y: 0, w: 40, align: 2, font: 0, scale: 1, color: W, decimals: 1, flags: 0, value: -125, prefix: '', suffix: '' };
    const right = renderToBuffer(dl([op], 40, 8));
    const text = renderToBuffer(dl([{ k: 'text', x: 40 - (5 * 6 - 1), y: 0, font: 0, scale: 1, color: W, str: '-12.5' }], 40, 8));
    expect(hashPixels(right)).toBe(hashPixels(text));
  });
  it('rejects a target of the wrong size', () => {
    expect(() => rasterize(dl([]), createTarget(4, 4))).toThrow(/target is 4x4/);
    expect(() => rasterizeBand(dl([]), 0, 4, new Uint16Array(8))).toThrow(/band buffer/);
  });
});

describe('wire encoding', () => {
  it('round-trips every op kind, including negative coordinates and 32-bit values', () => {
    const ops: Op[] = [
      { k: 'clip', x: 0, y: 0, w: 240, h: 240 },
      { k: 'fillRect', x: -10, y: 5, w: 30, h: 40, r: 3, color: 0xffff },
      { k: 'strokeRect', x: 1, y: 2, w: 3, h: 4, r: 0, t: 2, color: 0x8410 },
      { k: 'line', x0: -5, y0: 300, x1: 20, y1: -7, color: 0xf800 },
      { k: 'ellipse', x: 1, y: 2, w: 30, h: 20, t: 0, color: 1 },
      { k: 'arc', cx: 50, cy: 60, r: 20, t: 3, a0: -1536, a1: 1536, color: 2 },
      { k: 'needle', cx: 50, cy: 60, r0: 4, r1: 15, a: -700, color: 3 },
      { k: 'polyline', color: 4, closed: 1, pts: [0, 0, 5, -5, 10, 0] },
      { k: 'text', x: 3, y: 4, font: 2, scale: 2, color: 5, str: 'Hello "world"' },
      { k: 'number', x: 0, y: 0, w: 60, align: 1, font: 0, scale: 1, color: 6, decimals: 2, flags: 1, value: -123456789, prefix: 'F ', suffix: ' Hz' },
      { k: 'number', x: 0, y: 0, w: 60, align: 0, font: 0, scale: 1, color: 6, decimals: 0, flags: 0, value: 70000, prefix: '', suffix: ' Hz' },
      { k: 'blit', x: 9, y: 8, img: 1, frame: 2, scale: 3, color: 0xffff },
      { k: 'plot', x: 1, y: 1, w: 50, h: 20, arr: 0, mode: 1, color: 0x07e0 },
    ];
    const enc = encodeOps(ops);
    expect(enc.words[enc.words.length - 1]).toBe(0);
    expect(enc.offsets).toHaveLength(ops.length);
    expect(enc.strings).toEqual(['Hello "world"', 'F ', ' Hz', '']);
    expect(decodeOps(enc.words, enc.strings)).toEqual(ops);
  });
  it('refuses arguments that do not fit the wire format', () => {
    expect(() => encodeOps([{ k: 'fillRect', x: 40000, y: 0, w: 1, h: 1, r: 0, color: 0 }])).toThrow(/int16/);
    expect(() => encodeOps([{ k: 'polyline', color: 0, closed: 0, pts: new Array(62).fill(0) }])).toThrow(/more than 30/);
  });
});

describe('band rendering == full rendering', () => {
  const assets = fixtureAssets();
  it('matches for every widget type at band heights 16, 7 and 1', () => {
    const p = emptyProject();
    allTypesScreen(p);
    const list = compileScreen(p, 'all', { assets });
    const full = renderToBuffer(list);
    for (const rows of [16, 7, 1, 240, 100]) expect(hashPixels(renderBanded(list, rows)), `band height ${rows}`).toBe(hashPixels(full));
  });
  it('matches over random screens (primitives at random positions, partly off-screen)', () => {
    for (let seed = 1; seed <= 12; seed++) {
      const p = emptyProject();
      addScreen(p, 's', randomWidgets(seed, 30), { background: '#102030' });
      const list = compileScreen(p, 's', { assets, simulate: seed % 2 === 0, timeMs: seed * 137 });
      const full = renderToBuffer(list);
      const banded = renderBanded(list, 16);
      expect(hashPixels(banded), `seed ${seed}`).toBe(hashPixels(full));
      expect(banded).toEqual(full);
    }
  });
  it('matches for random raw primitives with extreme coordinates', () => {
    const r = rng(99);
    const n = (lo: number, hi: number): number => lo + Math.floor(r() * (hi - lo));
    const ops: Op[] = [{ k: 'fillRect', x: 0, y: 0, w: 64, h: 48, r: 0, color: 1 }];
    for (let i = 0; i < 300; i++) {
      const c = n(2, 65535);
      switch (i % 8) {
        case 0: ops.push({ k: 'fillRect', x: n(-20, 70), y: n(-20, 50), w: n(0, 40), h: n(0, 40), r: n(0, 12), color: c }); break;
        case 1: ops.push({ k: 'strokeRect', x: n(-20, 70), y: n(-20, 50), w: n(0, 40), h: n(0, 40), r: n(0, 12), t: n(0, 5), color: c }); break;
        case 2: ops.push({ k: 'line', x0: n(-30, 90), y0: n(-30, 70), x1: n(-30, 90), y1: n(-30, 70), color: c }); break;
        case 3: ops.push({ k: 'ellipse', x: n(-20, 70), y: n(-20, 50), w: n(0, 40), h: n(0, 40), t: n(0, 4), color: c }); break;
        case 4: ops.push({ k: 'arc', cx: n(-10, 70), cy: n(-10, 55), r: n(1, 25), t: n(1, 6), a0: n(-4096, 4096), a1: n(-4096, 8192), color: c }); break;
        case 5: ops.push({ k: 'needle', cx: n(0, 64), cy: n(0, 48), r0: n(0, 5), r1: n(5, 40), a: n(-5000, 5000), color: c }); break;
        case 6: ops.push({ k: 'polyline', color: c, closed: i % 16 === 6 ? 1 : 0, pts: [n(-5, 70), n(-5, 50), n(-5, 70), n(-5, 50), n(-5, 70), n(-5, 50)] }); break;
        default: ops.push({ k: 'text', x: n(-10, 60), y: n(-10, 50), font: n(0, 4), scale: n(1, 3), color: c, str: 'Ag9?' }); break;
      }
      if (i % 37 === 0) ops.push({ k: 'clip', x: n(0, 30), y: n(0, 20), w: n(5, 60), h: n(5, 40) });
    }
    const list: DisplayList = { width: 64, height: 48, ops, images: [], arrays: [] };
    const full = renderToBuffer(list);
    for (const rows of [16, 5, 1]) expect(renderBanded(list, rows)).toEqual(full);
  });
  it('a clip option restricts a full render to a dirty rectangle without changing pixels inside it', () => {
    const p = emptyProject();
    allTypesScreen(p);
    const list = compileScreen(p, 'all', { assets });
    const full = renderToBuffer(list);
    const t = createTarget(240, 240);
    const clip = { x: 37, y: 21, w: 90, h: 70 };
    rasterize(list, t, { clip });
    for (let y = 0; y < 240; y++) for (let x = 0; x < 240; x++) {
      const inside = x >= clip.x && x < clip.x + clip.w && y >= clip.y && y < clip.y + clip.h;
      if (t.data[y * 240 + x] !== (inside ? full[y * 240 + x] : 0)) throw new Error(`pixel ${x},${y} differs`);
    }
  });
});

describe('determinism and golden hashes', () => {
  const assets = fixtureAssets();
  // Hashes of the 240x240 RGB565 frame of one sample widget per type. A change here means the device
  // output changed: review it, and update the C renderer in step before accepting a new hash.
  const GOLDEN: Record<string, string> = {
    text: 'd67fb42174dad121',
    rect: '17432ced3b17be9c',
    line: '72cfe40d05d5fff9',
    ellipse: 'af8de385e207ccf2',
    image: '233f0e458d0f2232',
    icon: '027d9cbbcefa3595',
    knob: 'f0af8c0cef491ba0',
    fader: 'ca34f4058ad1f9ae',
    meter: '9d561a5505ed0661',
    waveform: 'd89415d9b5639d3f',
    scope: 'b208169fb1e06fb1',
    envelope: 'a526571e76cc9758',
    tracker: 'b645639dbe50b264',
    pianoroll: '0eb14692b81c97b7',
    sequencer: '039e2c6593325642',
    list: 'd8a01066f1589ea5',
    group: '114cbf61915470b4',
    custom: 'f99b819625569621',
    mesh2d: '169b8b50033f36b5',
    all: '28cfb489c08ef73f',
  };
  for (const type of WIDGET_TYPES) {
    it(`renders ${type} identically twice and matches its golden hash`, () => {
      const make = (): Uint16Array => {
        const p = emptyProject();
        addScreen(p, 's', [sampleWidget(type)]);
        return renderToBuffer(compileScreen(p, 's', { assets }));
      };
      const a = make(), b = make();
      expect(hashPixels(a)).toBe(hashPixels(b));
      expect(countNonBackground(a, 0), 'the widget must draw something').toBeGreaterThan(0);
      expect({ [type]: hashPixels(a) }).toEqual({ [type]: GOLDEN[type] });
    });
  }
  it('renders the all-widgets screen to its golden hash', () => {
    const p = emptyProject();
    allTypesScreen(p);
    expect(hashPixels(renderToBuffer(compileScreen(p, 'all', { assets })))).toBe(GOLDEN.all);
  });
});

describe('widgets stay inside their box', () => {
  // The editor repaints dirty rectangles and the cost model maps widget boxes to bands: a widget that
  // draws outside its own box leaves stale pixels and under-counts bands. Default library sizes, and the
  // sample props, at both ends of every stage value.
  for (const type of WIDGET_TYPES) {
    it(`${type} draws only inside its box`, () => {
      const box = { x: 100, y: 100 };
      for (const w of [createWidget(type, { id: 'w', ...box }), sampleWidget(type, 'w', box.x, box.y)]) {
        const p = emptyProject();
        addScreen(p, 's', [w]);
        const frame = renderToBuffer(compileScreen(p, 's', { assets: fixtureAssets() }));
        const outside: string[] = [];
        for (let y = 0; y < 240; y++) for (let x = 0; x < 240; x++) {
          if (frame[y * 240 + x] === 0) continue;
          if (x < w.x || y < w.y || x >= w.x + w.w || y >= w.y + w.h) outside.push(`${x},${y}`);
        }
        expect(outside.slice(0, 8), `${type} ${w.w}x${w.h} draws outside its box`).toEqual([]);
      }
    });
  }
  it('the envelope keeps its markers inside the box at every stage extreme', () => {
    for (const v of [0, 1]) {
      const w = createWidget('envelope', { id: 'e', x: 50, y: 50, props: { attack: v, decay: v, sustain: v, release: v } });
      const p = emptyProject();
      addScreen(p, 's', [w]);
      const frame = renderToBuffer(compileScreen(p, 's'));
      let outside = 0;
      for (let y = 0; y < 240; y++) for (let x = 0; x < 240; x++) if (frame[y * 240 + x] !== 0 && (x < 50 || y < 50 || x >= 50 + w.w || y >= 50 + w.h)) outside++;
      expect(outside, `stage values ${v}`).toBe(0);
    }
  });
});

describe('band bookkeeping', () => {
  it('maps rectangles to bands', () => {
    expect(bandsForRect({ x: 0, y: 0, w: 10, h: 16 }, 16, 240)).toEqual([0]);
    expect(bandsForRect({ x: 0, y: 15, w: 10, h: 2 }, 16, 240)).toEqual([0, 1]);
    expect(bandsForRect({ x: 0, y: -20, w: 10, h: 10 }, 16, 240)).toEqual([]);
    expect(bandsForRect({ x: 0, y: 230, w: 10, h: 100 }, 16, 240)).toEqual([14]);
  });
  it('finds the bands that differ between two frames', () => {
    const a = new Uint16Array(8 * 8), b = new Uint16Array(8 * 8);
    b[8 * 5 + 3] = 1;
    expect(diffBands(a, b, 8, 2)).toEqual([false, false, true, false]);
    expect(diffBands(a, a, 8, 4)).toEqual([false, false]);
  });
});

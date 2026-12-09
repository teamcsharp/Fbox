import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { hashPixels } from './color';
import { compileTemplate, resolveArrays, resolveTemplate, slotValues } from './compile';
import { encodeOps, MAX_POLY_POINTS, OP_CODES, OP_FIELDS, opArgs, scaleQ16, SIN_Q14, withOpArg, type DisplayList, type Op } from './displaylist';
import { cString, emitScreenC, parseCStrings, parseEmittedC, type ParsedScreen } from './emitc';
import { FONTS } from './fonts';
import { MAX_ARC_RADIUS, MAX_ELLIPSE, MAX_RADIUS, renderToBuffer } from './raster';
import { addScreen, allTypesScreen, benchWidgets, emptyProject, fixtureAssets } from './test-fixtures';
import { createWidget } from './widgets';

const native = (name: string): string => readFileSync(fileURLToPath(new URL(`../native/${name}`, import.meta.url)), 'utf8');

/** What the C renderer does with a parsed screen: fetch args, apply patches by op word offset. */
function resolveParsed(s: ParsedScreen, slots: ArrayLike<number>): Op[] {
  const offsets = encodeOps(s.ops).offsets;
  return s.ops.map((op, i) => {
    let out = op;
    for (const p of s.patches.filter((q) => q.op === offsets[i])) out = withOpArg(out, p.arg, opArgs(out)[p.arg]! + scaleQ16(p.delta, slots[p.slot] ?? 0));
    return out;
  });
}

function project() {
  const p = emptyProject();
  allTypesScreen(p);
  const widgets = benchWidgets();
  const scope = widgets.find((w) => w.id === 'b_scope')!;
  scope.bindings.data = { source: 'audio', ref: 'g1.out' };
  addScreen(p, 'bench', widgets, { name: 'Synth "Main" */ page?' });
  const t = createWidget('text', { id: 'tricky', x: 0, y: 0, w: 200, props: { text: 'a\\b "q" ??/ 100%' } });
  addScreen(p, 'strings', [t], { name: 'Strings' });
  return p;
}

describe('emitScreenC', () => {
  const assets = fixtureAssets();
  const p = project();
  const ids = ['all', 'bench', 'strings'];
  const result = emitScreenC(p, ids, { assets });
  const c = result.files.find((f) => f.path.endsWith('.c'))!.content;
  const h = result.files.find((f) => f.path.endsWith('.h'))!.content;
  const parsed = parseEmittedC(c);

  it('emits a header and a source file with one screen struct per screen', () => {
    expect(result.files.map((f) => f.path)).toEqual(['fm1box_screens.h', 'fm1box_screens.c']);
    expect(h).toContain('#define FM1BOX_SCREEN_COUNT 3');
    expect(h).toContain('#define FM1BOX_SCREEN_WIDTH 240');
    expect(h).toContain('#define FM1BOX_BAND_ROWS 16');
    expect(h).toContain('extern const fm1box_screen_t fm1box_screen_all;');
    expect(h).toContain('extern const fm1box_screen_t fm1box_screen_synth_main_page;');
    expect(h).toContain('#define FM1BOX_SCREEN_SYNTH_MAIN_PAGE_SLOT_0 0 /* param:g1.cutoff -> value */');
    expect(c).toContain('#include "fm1box_gfx.h"');
    expect(c).toContain('const fm1box_screen_t *const fm1box_screens[3] = { &fm1box_screen_all, &fm1box_screen_synth_main_page, &fm1box_screen_strings };');
    // only fonts that are used are linked; unused entries are null
    expect(result.stats.fonts).toEqual(['5x7', '6x8']);
    expect(c).toMatch(/fm1box_fonts\[4\] = \{ &fm1box_font_5x7, &fm1box_font_6x8, 0, 0 \}/);
    expect(c).not.toContain('fm1box_font_8x16');
  });

  it('round-trips: the emitted tables parse back to exactly the compiled display list', () => {
    expect(parsed.map((s) => s.id)).toEqual(ids);
    expect(parsed[1]!.name).toBe('Synth "Main" */ page?');
    ids.forEach((id, i) => {
      const t = compileTemplate(p, id, { assets });
      const s = parsed[i]!;
      expect(s.width).toBe(240);
      expect(s.height).toBe(240);
      expect(s.ops, id).toEqual(t.ops);
      const enc = encodeOps(t.ops);
      expect(s.words).toEqual([...enc.words]);
      expect(s.strings).toEqual(enc.strings);
      expect(s.patches).toEqual(t.patches.map((q) => ({ op: enc.offsets[q.op], arg: q.arg, slot: q.slot, delta: q.delta })));
      expect(s.slots.map((x) => [x.source, x.ref, x.steps])).toEqual(t.slots.map((x) => [x.binding.source, x.binding.ref, x.steps]));
      expect(s.arrays.map((a) => a.data)).toEqual(t.arrays.map((a) => [...a.data]));
      expect(s.arrays.map((a) => a.n)).toEqual(t.arrays.map((a) => a.data.length));
    });
  });

  it('applying the emitted patches to the emitted ops renders the same pixels as the TS pipeline', () => {
    const t = compileTemplate(p, 'bench', { assets });
    for (const env of [{}, { simulate: true, timeMs: 400 }, { values: { param: { 'g1.cutoff': 9000, 'g1.res': 0.9 } } }]) {
      const slots = slotValues(t, p, env);
      const arrays = resolveArrays(t, env);
      const viaTables: DisplayList = { width: 240, height: 240, ops: resolveParsed(parsed[1]!, slots), images: t.images, arrays };
      expect(hashPixels(renderToBuffer(viaTables))).toBe(hashPixels(renderToBuffer(resolveTemplate(t, slots, arrays))));
    }
  });

  it('emits slot descriptors in thousandths with dirty-band masks, arrays, images and the focus table', () => {
    const bench = parsed[1]!;
    expect(bench.slots[0]).toMatchObject({ source: 'param', ref: 'g1.cutoff', s0Milli: 20000, s1Milli: 20000000 });
    expect(bench.slots[1]).toMatchObject({ source: 'param', ref: 'g1.res', s0Milli: 0, s1Milli: 1000 });
    // knob b_k0 at y 20..70 (+2 margin) -> bands 1..4
    expect(bench.slots[0]!.dirtyBands).toBe(0b11110);
    expect(bench.arrays.find((a) => a.source === 'audio')).toMatchObject({ ref: 'g1.out', n: 64 });
    expect(bench.focus.map((f) => f.index)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(bench.focus[0]).toMatchObject({ x: 4, y: 20, w: 40, h: 50, name: 'Knob' });
    expect(c).toMatch(/\{ 16, 16, FM1BOX_IMG_RGB565, 1, 63519, fm1box_img\d \}/);
    expect(c).toMatch(/\{ 8, 8, FM1BOX_IMG_MONO1, 1, -1, fm1box_img\d \}/);
    expect(c).toMatch(/static const uint16_t fm1box_img\d\[256\]/);
  });

  it('escapes strings safely for C', () => {
    expect(cString('a\\b "q" ??/ \u0001')).toBe('"a\\\\b \\"q\\" \\?\\?/ \\001"');
    expect(parseCStrings(cString('a\\b "q" ??/ \u0001'))).toEqual(['a\\b "q" ??/ \u0001']);
    expect(parsed[2]!.ops.find((o) => o.k === 'text')).toMatchObject({ str: 'a\\b "q" ??/ 100%' });
    // no trigraph, and no way to close a comment from user text
    expect(c).not.toMatch(/\?\?[=/'()!<>-]/);
    const markers = c.split('\n').filter((l) => l.startsWith('/* @screen'));
    for (const m of markers) expect(m.indexOf('*/')).toBe(m.length - 2);
    for (const line of c.split('\n')) for (let i = 0; i < line.length; i++) expect(line.charCodeAt(i)).toBeLessThan(127);
  });

  it('reports sizes', () => {
    const s = result.stats;
    expect(s.screens.map((x) => x.symbol)).toEqual(['fm1box_screen_all', 'fm1box_screen_synth_main_page', 'fm1box_screen_strings']);
    expect(s.screens[1]).toMatchObject({ slots: 8, focus: 8, arrays: 2 });
    expect(s.screens[1]!.opWords).toBe(parsed[1]!.words.length);
    expect(s.fontBytes).toBe(95 * 7 + 16 + 95 * 8 + 16);
    expect(s.bandBufferBytes).toBe(7680);
    expect(s.romBytes).toBeGreaterThan(s.fontBytes + s.imageBytes);
    expect(s.ramBytes).toBe(7680 + 8 * 4 + 64);
    expect(() => emitScreenC(p, ['nope'])).toThrow(/not found/);
    const empty = emitScreenC(p, []);
    expect(empty.files[1]!.content).toContain('fm1box_screens[1] = { 0 }');
  });

  it('is deterministic', () => {
    expect(emitScreenC(p, ids, { assets }).files).toEqual(result.files);
  });
});

describe('native runtime source stays in step with the TypeScript rasterizer', () => {
  const hdr = native('fm1box_gfx.h');
  const src = native('fm1box_gfx.c');

  it('declares the same op codes and argument layouts', () => {
    const names: Record<string, string> = {
      clip: 'CLIP', fillRect: 'FILL_RECT', strokeRect: 'STROKE_RECT', line: 'LINE', ellipse: 'ELLIPSE', arc: 'ARC', needle: 'NEEDLE', polyline: 'POLYLINE',
      text: 'TEXT', number: 'NUMBER', blit: 'BLIT', plot: 'PLOT', tri: 'TRI',
    };
    for (const [kind, code] of Object.entries(OP_CODES)) {
      const m = new RegExp(`FM1BOX_OP_${names[kind]} = (\\d+),?\\s*/\\* ([^*]*)\\*/`).exec(hdr);
      expect(m, kind).not.toBeNull();
      expect(Number(m![1])).toBe(code);
      // the comment lists the argument order of the wire format
      const documented = m![2]!.replace(/\(.*$/, '').split(',').map((x) => x.trim()).filter(Boolean);
      const fields = [...(OP_FIELDS as Record<string, readonly string[]>)[kind]!];
      const expected = kind === 'polyline' ? ['color', 'closed', 'n', 'x0', 'y0', '...'] : kind === 'text' ? [...fields, 'string'] : kind === 'number' ? [...fields.slice(0, -1), 'value', 'prefix', 'suffix'] : kind === 'blit' ? fields.map((f) => (f === 'img' ? 'image' : f)) : kind === 'plot' ? fields.map((f) => (f === 'arr' ? 'array' : f)) : fields;
      expect(documented.slice(0, expected.length).map((x) => x.split(/\s/)[0]), kind).toEqual(expected);
    }
  });
  it('carries the same sine table and limits', () => {
    const table = /gfx_sin_table\[65\] = \{([^}]*)\}/.exec(src)![1]!.split(',').map((x) => Number(x.trim()));
    expect(table).toEqual([...SIN_Q14]);
    expect(Number(/#define FM1BOX_GFX_MAX_POLY_POINTS (\d+)/.exec(hdr)![1])).toBe(MAX_POLY_POINTS);
    expect(Number(/#define FM1BOX_GFX_MAX_ARGS (\d+)/.exec(hdr)![1])).toBeGreaterThanOrEqual(3 + 2 * MAX_POLY_POINTS);
    expect(Number(/#define GFX_MAX_RADIUS (\d+)/.exec(src)![1])).toBe(MAX_RADIUS);
    expect(Number(/#define GFX_MAX_ELLIPSE (\d+)/.exec(src)![1])).toBe(MAX_ELLIPSE);
    expect(Number(/#define GFX_MAX_ARC_RADIUS (\d+)/.exec(src)![1])).toBe(MAX_ARC_RADIUS);
  });
  it('is plain C99 without heap, floats or library calls, and states the limits of its verification', () => {
    const code = src.replace(/\/\*[\s\S]*?\*\//g, '');
    expect(code).not.toMatch(/\b(malloc|calloc|realloc|free|printf|sprintf|memcpy|memset|strlen)\s*\(/);
    expect(code).not.toMatch(/\b(float|double)\b/);
    expect(code).not.toMatch(/#include <(?!stdint\.h|stddef\.h)/);
    expect(code.match(/#include/g)).toHaveLength(1);
    expect(src).toMatch(/HOST-VERIFIED/);
    expect(hdr).toMatch(/NOT been run on a[\s*]+physical FM-1/);
    // balanced braces / parentheses (cheap syntax sanity; native-gfx.test.ts compiles it when a host compiler exists)
    for (const [open, close] of [['{', '}'], ['(', ')'], ['[', ']']] as const) expect(code.split(open).length, open).toBe(code.split(close).length);
    // every font the emitter can reference fits the uint8 fields of fm1box_font_t
    for (const f of FONTS) expect(Math.max(f.glyphW, f.glyphH, f.advance, f.first, f.count)).toBeLessThan(256);
  });
});

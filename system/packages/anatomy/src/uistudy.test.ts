import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AnatomyEngine } from './engine.ts';
import { rgb565ToHex, toCanvasPlan } from './uistudy.ts';
import type { UiElement } from './uistudy.ts';
import { UI_TREE, WASM_PATH, skipNote, vendorPath, writeTree } from './test-helpers.ts';

let root = '';
let engine: AnatomyEngine;
let key = '';
beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'fm1box-uistudy-'));
  engine = new AnatomyEngine({ cacheDir: join(root, 'cache'), wasmPath: null });
  const tree = writeTree(join(root, 'tree'), UI_TREE);
  key = engine.analyze({ firmwareId: 'local:ui', name: 'UI fixture', version: '1', sourceDir: tree, license: 'GPL-3.0-only' }).summary.key;
});
afterAll(() => { try { rmSync(root, { recursive: true, force: true }); } catch { /* best effort */ } });

const items = (screenId: string): UiElement[] => engine.widgets(key, { screenId }).screen!.items;

describe('widget study (OP-10) on a synthetic strip-canvas UI', () => {
  it('learns the drawing primitives from the tree, with their roles', () => {
    const w = engine.widgets(key);
    const kinds = Object.fromEntries(w.primitives.map((p) => [p.name, p.kind]));
    expect(kinds).toEqual({ cv_begin: 'band', cv_blit: 'place', cv_icon_on: 'icon', cv_line: 'line', cv_rect: 'rect', cv_rrect: 'rrect', cv_text: 'text', lcd_blit: 'image', lcd_fill: 'rect' });
    expect(w.primitives.find((p) => p.name === 'lcd_fill')!.direct).toBe(true);
    expect(w.primitives.find((p) => p.name === 'cv_rect')!.direct).toBe(false);
    expect(w.screens.map((s) => s.id).sort()).toEqual(['ui:firmware-src-ui-ui-header', 'ui:firmware-src-ui-ui-steps']);
    expect(w.totals).toMatchObject({ screens: 2, elements: 8, convertible: 8 });
    expect(engine.summary(key).ui).toMatchObject({ screens: 2, elements: 8, source: 'source' });
  });

  it('extracts each element with geometry, strip offset, text, font, colours and line', () => {
    const h = items('ui:firmware-src-ui-ui-header');
    expect(h.map((e) => [e.kind, e.primitive, e.call.line])).toEqual([['rect', 'cv_rect', 24], ['text', 'cv_text', 25], ['text', 'cv_text', 26], ['line', 'cv_line', 27]]);
    expect(h[0]).toMatchObject({ geometry: { x: 0, y: 0, w: 240, h: 24, space: 'screen' }, colors: { fg: '#000000' }, confidence: 'verified-source', geometryConfidence: 'verified-source' });
    expect(h[1]).toMatchObject({ text: 'TEMPO', font: '&F14', geometry: { x: 4, y: 5, space: 'screen' }, colors: { fg: '#FFFFFF' } });
    expect(h[1]!.assets).toEqual([{ symbol: 'F14', role: 'font', file: 'firmware/src/ui.c', line: 7 }]);
    expect(h[2]).toMatchObject({ text: null, textExpr: 'mode_name', colors: { fg: '#FF0000', fgExpr: 'COL_ACCENT' } });
    expect(h[2]!.bound).toEqual([{ role: 'text', expr: 'mode_name', symbols: ['mode_name'] }]);
    expect(h[3]!.geometry).toMatchObject({ x: 0, y: 23, w: 240, h: 1, space: 'screen' });
    expect(h[0]!.evidence[0]).toEqual({ type: 'source', file: 'firmware/src/ui.c', line: 24, endLine: 24, note: 'cv_rect(0, 0, 240, 24, COL_BG)' });
    expect(h[0]!.routine).toEqual({ name: 'ui_header', file: 'firmware/src/ui.c', line: 21, endLine: 29 });

    const s = items('ui:firmware-src-ui-ui-steps');
    expect(s.map((e) => e.kind)).toEqual(['rrect', 'icon', 'rect', 'rect']);
    expect(s[0]).toMatchObject({ repeated: true, geometry: null, geometryConfidence: 'unknown' });
    expect(s[0]!.geometryNote).toMatch(/computed at run time \(x = i\*30, y = 4, w = 26, h = 32\); drawn inside a loop/);
    expect(s[1]!.geometry).toMatchObject({ x: 100, y: 110, w: 16, h: 16, space: 'screen' });
    expect(s[2]).toMatchObject({ geometry: { x: 0, y: 138, w: null, h: 2 }, geometryConfidence: 'inferred' });
    expect(s[2]!.bound).toEqual([{ role: 'w', expr: 'bpm', symbols: ['bpm'] }]);
    expect(s[3]).toMatchObject({ primitive: 'lcd_fill', geometry: { x: 0, y: 200, w: 240, h: 40, space: 'screen' }, colors: { fg: '#0000FF' }, inputs: ['BTN_PLAY'] });
    expect(engine.widgets(key).screens.find((x) => x.id === 'ui:firmware-src-ui-ui-steps')!.inputs).toEqual(['BTN_PLAY']);
  });

  it('writes a retrieval card per drawing routine', () => {
    const r = engine.search(key, 'TEMPO widgets');
    expect(r.cards[0]!.title).toBe('Widgets: ui_header');
    expect(r.cards[0]!.text).toMatch(/anatomy\.widgetToComponent screenId ui:firmware-src-ui-ui-header/);
    expect(r.cards[0]!.text.split(/\s+/).length).toBeLessThanOrEqual(120);
  });

  it('plans editable canvas widgets (never a bitmap) and says what it could not keep', () => {
    const plan = toCanvasPlan([...items('ui:firmware-src-ui-ui-header'), ...items('ui:firmware-src-ui-ui-steps')]);
    expect(plan.unmapped).toEqual([]);
    expect(plan.items.map((i) => i.type)).toEqual(['rect', 'text', 'text', 'line', 'rect', 'icon', 'rect', 'rect']);
    expect(plan.items[1]).toMatchObject({ props: { text: 'TEMPO', color: '#FFFFFF' }, placed: false });
    expect(plan.items[2]).toMatchObject({ props: { text: '{mode_name}', color: '#FF0000' }, binding: { prop: 'text', source: 'state', ref: 'mode_name' } });
    expect(plan.items[4]).toMatchObject({ placed: true, props: { radius: 4, fill: '#FF0000' } });
    expect(plan.items[4]!.notes.join(' ')).toMatch(/stacked.*repeated in a loop/s);
    expect(plan.items[1]!.notes.join(' ')).toMatch(/font &F14 is not imported/);
    expect(rgb565ToHex(0xF800)).toBe('#FF0000');
    expect(rgb565ToHex(0x07E0)).toBe('#00FF00');
    expect(rgb565ToHex(0x123456)).toBe('#123456');
  });
});

describe('widget study on real firmware', () => {
  const felucca = vendorPath('upstream/hugelton__Felucca');
  it.skipIf(!felucca)(`Felucca: hundreds of elements from its own cv_* primitives${skipNote('upstream/hugelton__Felucca', felucca)}`, () => {
    const k = engine.analyze({ firmwareId: 'github:hugelton/Felucca', name: 'Felucca', version: 'checkout', sourceDir: felucca!, license: 'GPL-3.0-only' }).summary.key;
    const w = engine.widgets(k, { limit: 300 });
    expect(w.primitives.map((p) => p.name)).toEqual(expect.arrayContaining(['cv_rect', 'cv_rrect', 'cv_text', 'cv_text_r', 'cv_icon_mid', 'cv_begin', 'cv_blit', 'lcd_fill']));
    expect(w.totals!.elements).toBeGreaterThan(300);
    expect(w.totals!.convertible / w.totals!.elements).toBeGreaterThan(0.95);
    expect(w.totals!.withGeometry).toBeGreaterThan(50);
    console.log(`[anatomy] Felucca widget study: ${w.totals!.primitives} primitives, ${w.totals!.screens} drawing routines, ${w.totals!.elements} elements, ${w.totals!.withGeometry} with constant geometry, ${w.totals!.convertible} convertible`);
  }, 60_000);

  const v15 = vendorPath('upstream/m-vave__fm1_open/sdk/firmware/FM-1_015.fwsc');
  it.skipIf(!v15)(`stock V15 (binary only): name tables become label elements without geometry${skipNote('stock V15 package', v15)}`, () => {
    const eng = new AnatomyEngine({ cacheDir: join(root, 'cache-bin'), wasmPath: WASM_PATH });
    const k = eng.analyze({ firmwareId: 'mvave:fm-1-stock-firmware', name: 'FM-1 stock firmware', version: 'V15', packagePath: v15! }).summary.key;
    const w = eng.widgets(k);
    expect(w.totals!.elements).toBeGreaterThan(10);
    const first = eng.widgets(k, { screenId: w.screens[0]!.id }).screen!.items[0]!;
    expect(first).toMatchObject({ primitive: 'string-table', geometry: null, confidence: 'inferred', mapping: { widget: 'text', confidence: 'inferred' } });
    expect(first.evidence[0]!.type).toBe('binary');
    expect(eng.summary(k).ui).toMatchObject({ source: 'binary' });
  }, 60_000);
});

import { describe, expect, it } from 'vitest';
import type { Widget } from '@fm1box/project-model';
import { hashPixels } from './color';
import {
  checkBindingRef, compileScreen, compileTemplate, DEFAULT_BAND_ROWS, deviceRefs, estimateScreenCost, getTemplate, quantizeQ16, resolveArrays, resolveTemplate,
  screenGeometry, slotQ16, slotValues, sourceDefault, sourceRange, toSampleArray,
} from './compile';
import { encodeOps, opArgs, type Op } from './displaylist';
import { renderToBuffer } from './raster';
import { addScreen, allTypesScreen, benchWidgets, emptyProject, fixtureAssets, sampleWidget } from './test-fixtures';
import { bindableProps, coerceProps, createWidget, defaultProps, getWidgetDef, listWidgetDefs, validateProps, WIDGET_TYPES } from './widgets';
import { WidgetType } from '@fm1box/project-model';

describe('geometry from the hardware profile', () => {
  it('reads the display size from the profile and the band height from the documented firmware constant', () => {
    const p = emptyProject();
    const g = screenGeometry(p);
    expect(g).toMatchObject({ width: 240, height: 240, colorFormat: 'rgb565', bandRows: DEFAULT_BAND_ROWS });
    expect(screenGeometry({ ...p, settings: { 'display.bandRows': 8 } }).bandRows).toBe(8);
    expect(() => screenGeometry({ ...p, hardwareProfileId: 'nope' })).toThrow(/Unknown hardware profile/);
  });
  it('compiles to whatever geometry it is given (nothing is hardcoded to 240)', () => {
    const p = emptyProject();
    addScreen(p, 's', [sampleWidget('rect', 'r', 2, 2)]);
    const t = compileTemplate(p, 's', { geometry: { width: 128, height: 64 } });
    expect(t.width).toBe(128);
    expect(t.ops[0]).toMatchObject({ k: 'fillRect', x: 0, y: 0, w: 128, h: 64 });
    expect(renderToBuffer(resolveTemplate(t))).toHaveLength(128 * 64);
  });
});

describe('widget library', () => {
  it('defines every WidgetType of the project model', () => {
    expect([...WIDGET_TYPES].sort()).toEqual([...WidgetType.options].sort());
    for (const d of listWidgetDefs()) {
      expect(d.defaultSize.w).toBeGreaterThan(0);
      expect(d.defaultSize.h).toBeGreaterThan(0);
      expect(d.label.length).toBeGreaterThan(0);
      // defaults satisfy the schema, and every field has a usable descriptor
      expect(validateProps(d.type, defaultProps(d.type)), d.type).toEqual([]);
      for (const f of d.fields) {
        expect(f.label.length, `${d.type}.${f.key}`).toBeGreaterThan(0);
        if (f.type === 'enum') expect(f.options!.length).toBeGreaterThan(1);
      }
      // every dynamic prop is a declared bindable field
      for (const dyn of d.dynamic) expect(d.fields.find((f) => f.key === dyn.key)?.bindable, `${d.type}.${dyn.key}`).toBe('value');
    }
  });
  it('value widgets expose value/min/max and a bindable value', () => {
    for (const type of ['knob', 'fader', 'meter'] as const) {
      const d = getWidgetDef(type);
      expect(d.valueProp).toBe('value');
      expect(d.fields.filter((f) => ['value', 'min', 'max'].includes(f.key))).toHaveLength(3);
      expect(bindableProps(type).map((b) => b.key)).toContain('value');
    }
    expect(bindableProps('scope')).toEqual([{ key: 'data', label: 'Signal', kind: 'array' }]);
    expect(bindableProps('envelope').map((b) => b.key)).toEqual(['attack', 'decay', 'sustain', 'release']);
    expect(bindableProps('rect')).toEqual([]);
  });
  it('validates props strictly and coerces them leniently for rendering', () => {
    expect(validateProps('knob', { value: 'high' })).toEqual([expect.stringContaining('value')]);
    expect(validateProps('text', { font: 'comic' })).toHaveLength(1);
    expect(validateProps('rect', { fill: 'red' })).toHaveLength(1);
    expect(validateProps('rect', { fill: '#f00', extra: 1 })).toEqual([]);
    const d = getWidgetDef('knob');
    const c = coerceProps(d, { value: 'high', thickness: 99, color: 7, label: 'ok' });
    expect(c.value).toBe(0.5);
    expect(c.thickness).toBe(16);
    expect(c.color).toBe('#FFA200');
    expect(c.label).toBe('ok');
    expect(coerceProps(getWidgetDef('custom'), { ops: [{ op: 'nope' }] }).ops).toEqual(defaultProps('custom').ops);
  });
  it('createWidget applies defaults and minimum sizes', () => {
    const k = createWidget('knob', { id: 'k', x: 10.4, y: 20.6, w: 2, h: 2 });
    expect(k).toMatchObject({ id: 'k', type: 'knob', x: 10, y: 21, w: 9, h: 9, visible: true, locked: false, bindings: {} });
    expect(createWidget('group', { id: 'g' }).children).toEqual([]);
    expect(() => getWidgetDef('nope')).toThrow(/Unknown widget type/);
  });
  it('never throws on garbage props and reports diagnostics instead', () => {
    const p = emptyProject();
    const widgets: Widget[] = WIDGET_TYPES.map((t, i) => ({ ...createWidget(t, { id: `w${i}`, x: i * 3, y: i * 3 }), props: { value: 'x', min: null, items: 5, notes: 'no', pattern: {}, ops: 1, data: 'bad', assetId: 'missing', font: 3, steps: -4, rows: 1e9 } as Record<string, unknown> }));
    widgets.push({ ...createWidget('rect', { id: 'weird' }), type: 'hologram' as never });
    widgets.push({ ...createWidget('rect', { id: 'zero' }), w: 0 });
    addScreen(p, 's', widgets);
    const t = compileTemplate(p, 's');
    expect(t.diagnostics.map((d) => d.message)).toEqual(expect.arrayContaining(['unknown widget type "hologram"', 'widget has zero size', 'image asset "missing" is not available']));
    expect(() => renderToBuffer(resolveTemplate(t))).not.toThrow();
  });
  it('custom widgets stay a list of editable primitive ops that scale with the widget', () => {
    const p = emptyProject();
    const ops = [
      { op: 'rect', x: 0, y: 0, w: 10, h: 10, color: '#FF0000' },
      { op: 'line', x1: 0, y1: 0, x2: 10, y2: 10, color: '#00FF00' },
      { op: 'text', x: 1, y: 1, text: 'Hi', color: '#FFFFFF' },
      { op: 'arc', cx: 5, cy: 5, r: 4, from: -90, to: 90, color: '#0000FF' },
      { op: 'polyline', points: Array.from({ length: 70 }, (_, i) => [i % 10, (i * 3) % 10]), color: '#FFFF00', closed: true },
    ];
    const w = createWidget('custom', { id: 'c', x: 20, y: 30, w: 40, h: 20, props: { viewW: 10, viewH: 10, ops } });
    addScreen(p, 's', [w]);
    const t = compileTemplate(p, 's');
    const mine = t.ops.slice(t.ranges[0]!.start, t.ranges[0]!.end).filter((o) => o.k !== 'clip');
    expect(mine[0]).toMatchObject({ k: 'fillRect', x: 20, y: 30, w: 40, h: 20 });
    expect(mine[1]).toMatchObject({ k: 'line', x0: 20, y0: 30, x1: 60, y1: 50 });
    expect(mine[2]).toMatchObject({ k: 'text', x: 24, y: 32, str: 'Hi' });
    expect(mine[3]).toMatchObject({ k: 'arc', a0: -1024, a1: 1024 });
    // a long polyline is split into ops the C renderer can hold
    const polys = mine.filter((o): o is Extract<Op, { k: 'polyline' }> => o.k === 'polyline');
    expect(polys.length).toBeGreaterThan(1);
    for (const poly of polys) expect(poly.pts.length).toBeLessThanOrEqual(60);
    expect(() => encodeOps(t.ops)).not.toThrow();
    expect(p.screens.s!.widgets[0]!.props.ops).toBe(ops);
  });
});

describe('bindings, slots and patches', () => {
  function knobScreen(binding?: Widget['bindings'][string], props: Record<string, unknown> = {}) {
    const p = emptyProject();
    const k = createWidget('knob', { id: 'k', x: 30, y: 30, props: { showValue: true, ...props } });
    if (binding) k.bindings.value = binding;
    addScreen(p, 's', [k]);
    return p;
  }

  it('an unbound widget compiles to static ops (constants are folded)', () => {
    const t = compileTemplate(knobScreen(), 's');
    expect(t.slots).toHaveLength(0);
    expect(t.patches).toHaveLength(0);
  });
  it('a bound value becomes one slot with patches on the affected arguments only', () => {
    const p = knobScreen({ source: 'param', ref: 'g1.cutoff' });
    const t = compileTemplate(p, 's');
    expect(t.slots).toEqual([{ widgetId: 'k', prop: 'value', binding: { source: 'param', ref: 'g1.cutoff' }, s0: 20, s1: 20000, steps: 0 }]);
    const patched = t.patches.map((q) => `${t.ops[q.op]!.k}.${q.arg}`);
    expect(patched).toEqual(['arc.5', 'needle.4', 'number.9']);
    expect([...slotValues(t, p)]).toEqual([slotQ16(t.slots[0]!, 440)]);
    expect([...slotValues(t, p, { values: { param: { 'g1.cutoff': 20000 } } })]).toEqual([65536]);
    expect([...slotValues(t, p, { values: { param: { 'g1.cutoff': -5 } } })]).toEqual([0]);
  });
  it('resolving a bound widget at a slot value equals rendering the same constant unbound', () => {
    for (const value of [0, 0.25, 0.5, 0.731, 1]) {
      const bound = knobScreen({ source: 'param', ref: 'g1.res' });
      const fixed = knobScreen(undefined, { value });
      const a = renderToBuffer(compileScreen(bound, 's', { values: { param: { 'g1.res': value } } }));
      const b = renderToBuffer(compileScreen(fixed, 's'));
      expect(hashPixels(a), `value ${value}`).toBe(hashPixels(b));
    }
  });
  it('maps source ranges through an explicit binding map (including inverted ranges)', () => {
    const p = knobScreen({ source: 'midi', ref: 'cc:74', map: { inMin: 0, inMax: 127, outMin: 1, outMax: 0 } });
    const t = compileTemplate(p, 's');
    expect(t.slots[0]).toMatchObject({ s0: 127, s1: 0 });
    expect([...slotValues(t, p, { values: { midi: { 'cc:74': 127 } } })]).toEqual([0]);
    expect([...slotValues(t, p, { values: { midi: { 'cc:74': 0 } } })]).toEqual([65536]);
    // a partial output range extrapolates the source end points
    const q = knobScreen({ source: 'state', ref: 'step', map: { inMin: 0, inMax: 10, outMin: 0.5, outMax: 1 } });
    expect(compileTemplate(q, 's').slots[0]).toMatchObject({ s0: -10, s1: 10 });
    // constants and degenerate maps fold away
    expect(compileTemplate(knobScreen({ source: 'const', ref: '0.5' }), 's').slots).toHaveLength(0);
    expect(compileTemplate(knobScreen({ source: 'state', ref: 'step', map: { inMin: 1, inMax: 1, outMin: 0, outMax: 1 } }), 's').slots).toHaveLength(0);
  });
  it('a const binding renders like the same unbound value', () => {
    const a = renderToBuffer(compileScreen(knobScreen({ source: 'const', ref: '0.3' }), 's'));
    const b = renderToBuffer(compileScreen(knobScreen(undefined, { value: 0.3 }), 's'));
    expect(hashPixels(a)).toBe(hashPixels(b));
  });
  it('multi-parameter widgets are additive: the envelope renders the same bound or constant', () => {
    const p = emptyProject();
    const env = createWidget('envelope', { id: 'e', x: 10, y: 10 });
    for (const stage of ['attack', 'decay', 'sustain', 'release']) env.bindings[stage] = { source: 'state', ref: stage };
    addScreen(p, 's', [env]);
    const t = compileTemplate(p, 's');
    expect(t.slots.map((s) => s.prop)).toEqual(['attack', 'decay', 'sustain', 'release']);
    expect(t.diagnostics).toEqual([]);
    const vals = { attack: 0.9, decay: 0.1, sustain: 0.35, release: 0.6 };
    const q = emptyProject();
    addScreen(q, 's', [createWidget('envelope', { id: 'e', x: 10, y: 10, props: vals })]);
    expect(hashPixels(renderToBuffer(compileScreen(p, 's', { values: { state: vals } })))).toBe(hashPixels(renderToBuffer(compileScreen(q, 's'))));
  });
  it('integer-valued props quantise to whole steps', () => {
    expect(quantizeQ16(30000, 0)).toBe(30000);
    expect(quantizeQ16(-5, 4)).toBe(0);
    expect(quantizeQ16(99999, 4)).toBe(65536);
    expect(quantizeQ16(20000, 4)).toBe(16384);
    const p = emptyProject();
    const seq = createWidget('sequencer', { id: 'q', x: 0, y: 0, w: 160, h: 16 });
    seq.bindings.position = { source: 'state', ref: 'step' };
    addScreen(p, 's', [seq]);
    const t = compileTemplate(p, 's');
    expect(t.slots[0]).toMatchObject({ s0: 0, s1: 15, steps: 15 });
    const xAt = (step: number): number => {
      const dl = resolveTemplate(t, slotValues(t, p, { values: { state: { step } } }));
      const cursor = dl.ops[t.patches[0]!.op]!;
      return opArgs(cursor)[0]!;
    };
    const pitch = xAt(1) - xAt(0);
    expect(pitch).toBeGreaterThan(0);
    for (let s = 0; s < 16; s++) expect(xAt(s)).toBe(xAt(0) + s * pitch);
    expect(xAt(3.4)).toBe(xAt(3));
    expect(sourceDefault({ source: 'state', ref: 'step' }, p)).toBe(3);
  });
  it('bound text becomes a number formatted at draw time', () => {
    const p = emptyProject();
    const txt = createWidget('text', { id: 't', x: 0, y: 0, w: 80, props: { align: 'right' } });
    txt.bindings.text = { source: 'param', ref: 'g1.cutoff', format: '%.1f Hz' };
    addScreen(p, 's', [txt]);
    const t = compileTemplate(p, 's');
    const dl = resolveTemplate(t, slotValues(t, p, { values: { param: { 'g1.cutoff': 1234.5 } } }));
    const num = dl.ops.find((o): o is Extract<Op, { k: 'number' }> => o.k === 'number')!;
    expect(num).toMatchObject({ k: 'number', decimals: 1, suffix: ' Hz', align: 2, w: 80 });
    // read-outs have 16-bit resolution over the bound range (here 20..20000 Hz -> 0.3 Hz)
    expect(Math.abs(num.value - 12345)).toBeLessThanOrEqual(3);
    // sources without a natural range are shown as they are (default read-out range 0..1000)
    const q = emptyProject();
    const st = createWidget('text', { id: 't', x: 0, y: 0, w: 80 });
    st.bindings.text = { source: 'state', ref: 'step' };
    addScreen(q, 's', [st]);
    const qt = compileTemplate(q, 's');
    expect(resolveTemplate(qt, slotValues(qt, q, { values: { state: { step: 742 } } })).ops.find((o) => o.k === 'number')).toMatchObject({ value: 742 });
  });
  it('array bindings feed plots from the environment and fall back to static data', () => {
    const p = emptyProject();
    const scope = createWidget('scope', { id: 'sc', x: 0, y: 0 });
    scope.bindings.data = { source: 'audio', ref: 'g1.out' };
    addScreen(p, 's', [scope, createWidget('waveform', { id: 'wf', x: 0, y: 60, props: { shape: 'square' } })]);
    const t = compileTemplate(p, 's');
    expect(t.arrays.map((a) => !!a.binding)).toEqual([true, false]);
    const live = resolveArrays(t, { values: { audio: { 'g1.out': [1, -1, 0.5, 2] } } });
    expect(live[0]).toHaveLength(64);
    expect(live[0]![0]).toBe(127);
    expect(live[0]![63]).toBe(127);
    expect(live[1]).toBe(t.arrays[1]!.data);
    expect(resolveArrays(t)[0]).toBe(t.arrays[0]!.data);
    expect([...toSampleArray([0, 1], 3)]).toEqual([0, 0, 127]);
  });
  it('simulate mode animates deterministically and stays inside the slot range', () => {
    const p = emptyProject();
    addScreen(p, 's', benchWidgets());
    const t = compileTemplate(p, 's');
    expect(t.slots.length).toBe(8);
    const a = slotValues(t, p, { simulate: true, timeMs: 1234 }), b = slotValues(t, p, { simulate: true, timeMs: 1234 });
    expect([...a]).toEqual([...b]);
    expect([...a]).not.toEqual([...slotValues(t, p, { simulate: true, timeMs: 1900 })]);
    for (let time = 0; time < 5000; time += 333) for (const q of slotValues(t, p, { simulate: true, timeMs: time })) { expect(q).toBeGreaterThanOrEqual(0); expect(q).toBeLessThanOrEqual(65536); }
    const f1 = hashPixels(renderToBuffer(compileScreen(p, 's', { simulate: true, timeMs: 100 })));
    const f2 = hashPixels(renderToBuffer(compileScreen(p, 's', { simulate: true, timeMs: 900 })));
    expect(f1).not.toBe(f2);
  });
  it('knows source ranges and flags unknown refs', () => {
    const p = emptyProject();
    expect(sourceRange({ source: 'param', ref: 'g1.cutoff' }, p)).toEqual([20, 20000]);
    expect(sourceRange({ source: 'midi', ref: 'cc:1' }, p)).toEqual([0, 127]);
    expect(sourceRange({ source: 'midi', ref: 'pitchbend' }, p)).toEqual([-8192, 8191]);
    expect(sourceRange({ source: 'device', ref: 'battery' }, p)).toEqual([0, 100]);
    expect(checkBindingRef({ source: 'param', ref: 'g1.cutoff' }, p)).toBeNull();
    expect(checkBindingRef({ source: 'param', ref: 'g1.nope' }, p)).toMatch(/no parameter/);
    expect(checkBindingRef({ source: 'midi', ref: 'cc:200' }, p)).toMatch(/out of range/);
    expect(checkBindingRef({ source: 'midi', ref: 'wheel' }, p)).toMatch(/unknown MIDI/);
    expect(checkBindingRef({ source: 'state', ref: 'step' }, p)).toBeNull();
    expect(checkBindingRef({ source: 'state', ref: 'ghost' }, p)).toMatch(/no state variable/);
    expect(checkBindingRef({ source: 'audio', ref: 'g1.out' }, p)).toBeNull();
    expect(checkBindingRef({ source: 'audio', ref: 'zz.out' }, p)).toMatch(/no DSP graph/);
    expect(checkBindingRef({ source: 'const', ref: 'abc' }, p)).toMatch(/not a number/);
    expect(deviceRefs(p)).toEqual(expect.arrayContaining(['battery', 'encoder.0', 'button.PLAY']));
    expect(checkBindingRef({ source: 'device', ref: 'encoder.0' }, p)).toBeNull();
    expect(checkBindingRef({ source: 'device', ref: 'touch' }, p)).toMatch(/unknown device state/);
  });
});

describe('screen compilation', () => {
  it('starts with the background, skips hidden widgets and offsets group children', () => {
    const p = emptyProject();
    const g = sampleWidget('group', 'g', 50, 60);
    const hidden = { ...createWidget('rect', { id: 'h', x: 0, y: 0 }), visible: false };
    addScreen(p, 's', [g, hidden], { background: '#FF0000' });
    const t = compileTemplate(p, 's');
    expect(t.ops[0]).toEqual({ k: 'fillRect', x: 0, y: 0, w: 240, h: 240, r: 0, color: 0xf800 });
    expect(t.ranges.map((r) => r.widgetId)).toEqual(['g_a', 'g_b', 'g']);
    expect(t.ranges.find((r) => r.widgetId === 'g_b')!.rect).toEqual({ x: 70, y: 65, w: 40, h: 50 });
    expect(t.ops.find((o) => o.k === 'arc')).toMatchObject({ cx: 90 });
    expect(() => compileTemplate(p, 'missing')).toThrow(/not found/);
  });
  it('nested clips intersect and are restored', () => {
    const p = emptyProject();
    const g = createWidget('group', { id: 'g', x: 10, y: 10, w: 50, h: 20, props: { clip: true } });
    g.children = [createWidget('text', { id: 't', x: 30, y: 5, w: 60, h: 40, props: { text: 'clipped' } })];
    addScreen(p, 's', [g]);
    const clips = compileTemplate(p, 's').ops.filter((o) => o.k === 'clip');
    expect(clips).toEqual([
      { k: 'clip', x: 10, y: 10, w: 50, h: 20 }, { k: 'clip', x: 40, y: 15, w: 20, h: 15 },
      { k: 'clip', x: 10, y: 10, w: 50, h: 20 }, { k: 'clip', x: 0, y: 0, w: 240, h: 240 },
    ]);
  });
  it('sanitises text to the font range so the C tables carry the same strings', () => {
    const p = emptyProject();
    addScreen(p, 's', [createWidget('text', { id: 't', x: 0, y: 0, w: 200, props: { text: 'Café ♫' } })]);
    expect(compileTemplate(p, 's').ops.find((o) => o.k === 'text')).toMatchObject({ str: 'Caf? ?' });
  });
  it('caches templates per screen object', () => {
    const p = emptyProject();
    allTypesScreen(p);
    const assets = fixtureAssets();
    const a = getTemplate(p, 'all', { assets });
    expect(getTemplate(p, 'all', { assets })).toBe(a);
    expect(getTemplate(p, 'all')).not.toBe(a);
    const moved = { ...p, screens: { ...p.screens, all: { ...p.screens.all!, widgets: p.screens.all!.widgets.slice(1) } } };
    expect(getTemplate(moved, 'all', { assets })).not.toBe(a);
  });
});

describe('resource cost estimates', () => {
  it('reports ROM, RAM, draw cost and bands per widget and per screen', () => {
    const p = emptyProject();
    addScreen(p, 's', benchWidgets());
    const cost = estimateScreenCost(p, 's');
    expect(cost.widgets).toHaveLength(40);
    const knob = cost.widgets.find((w) => w.widgetId === 'b_k0')!;
    expect(knob).toMatchObject({ type: 'knob', liveBindings: 1, ramBytes: 4, assetBytes: 0 });
    expect(knob.bands).toEqual([1, 2, 3, 4]);
    expect(knob.romBytes).toBeGreaterThan(40);
    expect(knob.drawCost).toBeGreaterThan(cost.widgets.find((w) => w.widgetId === 'b_led')!.drawCost);
    expect(cost.fonts).toEqual(['5x7', '6x8']);
    expect(cost.total).toMatchObject({ slots: 8, bandBufferBytes: 240 * 16 * 2, bandCount: 15, bandsTouched: 15, ramBytes: 32 });
    expect(cost.total.fontBytes).toBe(95 * 7 + 16 + 95 * 8 + 16);
    expect(cost.total.romBytes).toBe(cost.total.displayListBytes + cost.total.fontBytes + cost.total.assetBytes + cost.total.tableBytes);
    expect(cost.total.ops).toBeGreaterThan(100);
  });
  it('counts image assets and live sample buffers', () => {
    const p = emptyProject();
    const scope = createWidget('scope', { id: 'sc', x: 0, y: 100 });
    scope.bindings.data = { source: 'audio', ref: 'g1.out' };
    addScreen(p, 's', [sampleWidget('image', 'i', 0, 0), scope]);
    const cost = estimateScreenCost(p, 's', { assets: fixtureAssets() });
    expect(cost.widgets[0]!.assetBytes).toBe(16 * 16 * 2 + 12);
    expect(cost.total.assetBytes).toBe(16 * 16 * 2 + 12);
    expect(cost.widgets[1]!.ramBytes).toBe(64);
    expect(cost.total.ramBytes).toBe(64);
  });
});

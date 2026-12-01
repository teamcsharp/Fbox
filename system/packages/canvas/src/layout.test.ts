import { describe, expect, it } from 'vitest';
import { Project, type Widget } from '@fm1box/project-model';
import { intersectionArea, rectOf } from './geometry';
import { describeScreen, fromLayoutSpec, summarizeWidget, validateScreen, type Finding } from './layout';
import { addScreen, allTypesScreen, emptyProject, fixtureAssets, seqIdGen } from './test-fixtures';
import { createWidget } from './widgets';

const codes = (f: Finding[]): string[] => f.map((x) => `${x.code}${x.widgetId ? ':' + x.widgetId : ''}`);
const GEOM = { width: 240, height: 240 };

describe('validateScreen', () => {
  it('reports nothing serious for a clean screen', () => {
    const p = emptyProject();
    const k = createWidget('knob', { id: 'k', x: 10, y: 10, focusIndex: 0 });
    k.bindings.value = { source: 'param', ref: 'g1.cutoff' };
    addScreen(p, 's', [createWidget('text', { id: 't', x: 0, y: 0 }), k]);
    expect(validateScreen(p, 's')).toEqual([]);
    expect(() => validateScreen(p, 'nope')).toThrow(/not found/);
  });
  it('finds off-screen and partly off-screen widgets', () => {
    const p = emptyProject();
    addScreen(p, 's', [createWidget('rect', { id: 'gone', x: 300, y: 10 }), createWidget('rect', { id: 'edge', x: 220, y: 230 }), createWidget('rect', { id: 'neg', x: -10, y: -5, w: 30, h: 30 })]);
    const f = validateScreen(p, 's');
    expect(codes(f)).toEqual(['off_screen:gone', 'partly_off_screen:edge', 'partly_off_screen:neg']);
    expect(f[0]!.severity).toBe('error');
    expect(f[1]!.message).toContain('right by 28, bottom by 22');
    expect(f[2]!.message).toContain('left by 10, top by 5');
  });
  it('finds overlapping focusables, duplicate focus indices and unreachable controls', () => {
    const p = emptyProject();
    const bind = (w: Widget): Widget => { w.bindings.value = { source: 'param', ref: 'g1.res' }; return w; };
    addScreen(p, 's', [
      bind(createWidget('knob', { id: 'a', x: 10, y: 10, focusIndex: 0 })),
      bind(createWidget('knob', { id: 'b', x: 30, y: 30, focusIndex: 0 })),
      bind(createWidget('fader', { id: 'c', x: 200, y: 10 })),
    ]);
    const f = validateScreen(p, 's');
    expect(codes(f)).toEqual(['duplicate_focus_index:b', 'not_focusable:c', 'overlapping_focusables:a']);
    expect(f[2]!.message).toMatch(/overlap by 600 px/);
    // nothing focusable at all -> one screen-level hint
    const q = emptyProject();
    addScreen(q, 's', [bind(createWidget('knob', { id: 'a', x: 10, y: 10 }))]);
    expect(codes(validateScreen(q, 's'))).toEqual(['not_focusable:a', 'no_focus_order']);
  });
  it('finds unbound value widgets, unknown binding refs and bindings on unbindable props', () => {
    const p = emptyProject();
    const k = createWidget('knob', { id: 'k', x: 10, y: 10, focusIndex: 0 });
    k.bindings.value = { source: 'param', ref: 'g9.ghost' };
    const r = createWidget('rect', { id: 'r', x: 100, y: 100 });
    r.bindings.fill = { source: 'state', ref: 'step' };
    const t = createWidget('text', { id: 't', x: 0, y: 200 });
    t.bindings.text = { source: 'midi', ref: 'cc:999' };
    addScreen(p, 's', [k, createWidget('meter', { id: 'm', x: 200, y: 10 }), r, t]);
    const f = validateScreen(p, 's');
    expect(codes(f)).toEqual(['unknown_binding_ref:k', 'unbound_value:m', 'unbindable_prop:r', 'unknown_binding_ref:t']);
    expect(f[0]!.message).toContain('no parameter "g9.ghost"');
    expect(f[1]!.severity).toBe('warning');
    expect(f[2]!.message).toContain('bindable: none');
  });
  it('finds missing assets in the project, on disk and undecodable ones', () => {
    const p = emptyProject();
    addScreen(p, 's', [
      createWidget('image', { id: 'i1', x: 0, y: 0, props: { assetId: 'nope' } }),
      createWidget('image', { id: 'i2', x: 40, y: 0 }),
      createWidget('image', { id: 'i3', x: 80, y: 0, props: { assetId: 'img1' } }),
    ]);
    expect(codes(validateScreen(p, 's'))).toEqual(['missing_asset:i1', 'missing_asset:i2']);
    expect(codes(validateScreen(p, 's', { assetFileExists: () => false }))).toEqual(['missing_asset:i1', 'missing_asset:i2', 'missing_asset:i3']);
    expect(codes(validateScreen(p, 's', { assets: {} }))).toEqual(['missing_asset:i1', 'missing_asset:i2', 'missing_asset:i3']);
    expect(codes(validateScreen(p, 's', { assets: fixtureAssets(), assetFileExists: () => true }))).toEqual(['missing_asset:i1', 'missing_asset:i2']);
  });
  it('finds invalid props, zero sizes, duplicate ids and empty screens', () => {
    const p = emptyProject();
    addScreen(p, 'empty', []);
    expect(codes(validateScreen(p, 'empty'))).toEqual(['empty_screen']);
    addScreen(p, 's', [
      createWidget('text', { id: 'dup', x: 0, y: 0, props: { font: 'comic' } }),
      createWidget('text', { id: 'dup', x: 0, y: 20 }),
      { ...createWidget('rect', { id: 'z', x: 5, y: 5 }), w: 0 },
      { ...createWidget('rect', { id: 'h', x: 999, y: 999 }), visible: false },
    ]);
    const f = validateScreen(p, 's');
    expect(codes(f)).toEqual(['invalid_props:dup', 'duplicate_id:dup', 'zero_size:z', 'render_warning:z']);
  });
});

describe('describeScreen', () => {
  it('gives a compact, model-readable layout description', () => {
    const p = emptyProject();
    const k = createWidget('knob', { id: 'k', x: 10, y: 20, name: 'Cutoff', focusIndex: 0, props: { label: 'CUT' } });
    k.bindings.value = { source: 'param', ref: 'g1.cutoff' };
    const g = createWidget('group', { id: 'g', x: 100, y: 100, w: 50, h: 50, name: 'Panel' });
    g.children = [createWidget('rect', { id: 'gr', x: 5, y: 5, w: 20, h: 20, name: 'Plate' })];
    addScreen(p, 's', [createWidget('text', { id: 't', x: 0, y: 0, name: 'Title', props: { text: 'FM BASS' } }), k, createWidget('rect', { id: 'r', x: 30, y: 40, name: 'Over' }), g], { name: 'Main' });
    const text = describeScreen(p, 's');
    const lines = text.split('\n');
    expect(lines[0]).toBe('Screen "Main" [s] kind=screen 240x240 rgb565 background #000000; 5 widget(s), drawn back to front; origin top-left; no touchscreen (buttons/encoders only).');
    expect(lines[1]).toBe(' 1. [t] text "Title" at (0,0) 64x9 | "FM BASS" font 6x8');
    expect(lines[2]).toBe(' 2. [k] knob "Cutoff" at (10,20) 40x50 | value 0.5 in [0..1] label "CUT" | value<-param:g1.cutoff | focus#0');
    expect(lines[5]).toBe(' 5.   [gr] rect "Plate" at (105,105) 20x20 | fill #424142');
    expect(text).toContain('Overlaps: "Over" is drawn over "Cutoff" (600 px, 39% of the smaller).');
    expect(text).toContain('Focus order: "Cutoff".');
    expect(text).toContain('Problems: none.');
    expect(text.length).toBeLessThan(900);
  });
  it('lists problems and truncates long screens', () => {
    const p = emptyProject();
    addScreen(p, 's', Array.from({ length: 30 }, (_, i) => createWidget('rect', { id: `r${i}`, x: i * 9, y: 400 })));
    const text = describeScreen(p, 's', { maxWidgets: 5 });
    expect(text).toContain('… 25 more widget(s) not listed');
    expect(text).toContain('Problems: [off_screen]');
    expect(text).toContain('(+18 more)');
    expect(text).toContain('Focus order: none assigned.');
  });
  it('summarises every widget type on one line', () => {
    const p = emptyProject();
    const s = allTypesScreen(p);
    for (const w of s.widgets) {
      const line = summarizeWidget(w);
      expect(line).toContain(`[${w.id}] ${w.type}`);
      expect(line).not.toContain('\n');
      expect(line.length).toBeLessThan(160);
    }
  });
});

describe('fromLayoutSpec (deterministic half of image-to-interface)', () => {
  it('creates real, editable widgets with library defaults and focus order', () => {
    const r = fromLayoutSpec({
      name: 'Filter', background: '#101010',
      items: [
        { type: 'text', x: 8, y: 4, text: 'FILTER' },
        { type: 'knob', x: 10, y: 30, label: 'Cutoff', value: 0.4, bind: { source: 'param', ref: 'g1.cutoff' } },
        { type: 'knob', x: 70, y: 30, label: 'Res', bind: { source: 'param', ref: 'g1.res' } },
        { type: 'list', x: 10, y: 120, w: 100, h: 60, items: ['LP', 'HP', 'BP'] },
        { type: 'rect', x: 0, y: 200, w: 240, h: 2, color: '#FF0000' },
      ],
    }, GEOM, seqIdGen());
    expect(r.name).toBe('Filter');
    expect(r.background).toBe('#101010');
    expect(r.widgets.map((w) => w.type)).toEqual(['text', 'knob', 'knob', 'list', 'rect']);
    const [title, cut, res, list, bar] = r.widgets as [Widget, Widget, Widget, Widget, Widget];
    expect(title).toMatchObject({ name: 'FILTER', w: 35, h: 8 });
    expect(title.props.text).toBe('FILTER');
    expect(cut).toMatchObject({ name: 'Cutoff', x: 10, y: 30, w: 40, h: 50, focusIndex: 0 });
    expect(cut.props).toMatchObject({ label: 'Cutoff', value: 0.4, min: 0, max: 1 });
    expect(cut.bindings.value).toEqual({ source: 'param', ref: 'g1.cutoff' });
    expect(res.focusIndex).toBe(1);
    expect(list.focusIndex).toBe(2);
    expect(list.props.items).toEqual(['LP', 'HP', 'BP']);
    expect(bar).toMatchObject({ w: 240, h: 2 });
    expect(bar.props.fill).toBe('#FF0000');
    expect(bar.focusIndex).toBeUndefined();
    // the result is a valid project document
    const p = emptyProject();
    addScreen(p, 's', r.widgets);
    expect(Project.safeParse(p).success).toBe(true);
    expect(validateScreen(p, 's').filter((f) => f.severity === 'error')).toEqual([]);
  });
  it('cleans up rough coordinates: grid snap, aligned rows, equal sizes, even spacing', () => {
    const r = fromLayoutSpec({
      grid: 2, tolerance: 4,
      items: [
        { type: 'knob', x: 9.3, y: 31.2, w: 41, h: 49, label: 'A' },
        { type: 'knob', x: 68.7, y: 29.1, w: 39, h: 52, label: 'B' },
        { type: 'knob', x: 131.2, y: 30.4, w: 40, h: 50, label: 'C' },
        { type: 'knob', x: 189.9, y: 32.8, w: 42, h: 51, label: 'D' },
      ],
    }, GEOM, seqIdGen());
    const ys = new Set(r.widgets.map((w) => w.y)), sizes = new Set(r.widgets.map((w) => `${w.w}x${w.h}`));
    expect(ys.size).toBe(1);
    expect(sizes.size).toBe(1);
    const xs = r.widgets.map((w) => w.x);
    expect(xs[1]! - xs[0]!).toBe(xs[2]! - xs[1]!);
    expect(xs[2]! - xs[1]!).toBe(xs[3]! - xs[2]!);
    for (const w of r.widgets) { expect(Number.isInteger(w.x) && Number.isInteger(w.y) && Number.isInteger(w.w) && Number.isInteger(w.h)).toBe(true); }
    expect(r.notes.join(' ')).toContain('Evenly spaced 4 knob widgets');
  });
  it('scales reference-image, percent and fraction coordinates to the screen', () => {
    const ref = fromLayoutSpec({ reference: { width: 480, height: 480 }, items: [{ type: 'rect', x: 100, y: 200, w: 200, h: 100 }] }, GEOM, seqIdGen());
    expect(rectOf(ref.widgets[0]!)).toEqual({ x: 50, y: 100, w: 100, h: 50 });
    const pct = fromLayoutSpec({ units: 'percent', items: [{ type: 'rect', x: 50, y: 25, w: 25, h: 50 }] }, GEOM, seqIdGen());
    expect(rectOf(pct.widgets[0]!)).toEqual({ x: 120, y: 60, w: 60, h: 120 });
    const fr = fromLayoutSpec({ units: 'fraction', items: [{ type: 'rect', x: 0.5, y: 0, w: 0.5, h: 1 }] }, { width: 128, height: 64 }, seqIdGen());
    expect(rectOf(fr.widgets[0]!)).toEqual({ x: 64, y: 0, w: 64, h: 64 });
  });
  it('keeps widgets on screen, separates overlapping controls and explains what it changed', () => {
    const r = fromLayoutSpec({
      items: [
        { type: 'knob', x: 230, y: 230, label: 'Edge' },
        { type: 'fader', x: 20, y: 20, label: 'F1' },
        { type: 'fader', x: 26, y: 20, label: 'F2' },
        { type: 'rect', x: 0, y: 0, w: 240, h: 100, label: 'Backdrop' },
      ],
    }, GEOM, seqIdGen());
    const [edge, f1, f2, back] = r.widgets as [Widget, Widget, Widget, Widget];
    expect(rectOf(edge)).toEqual({ x: 200, y: 190, w: 40, h: 50 });
    expect(intersectionArea(rectOf(f1), rectOf(f2))).toBe(0);
    expect(f2.x).toBe(f1.x + f1.w + 2);
    // decorations may overlap controls
    expect(intersectionArea(rectOf(back), rectOf(f1))).toBeGreaterThan(0);
    expect(r.notes.some((n) => n.includes('"Edge" moved'))).toBe(true);
    expect(r.notes.some((n) => n.includes('"F2" overlapped "F1"'))).toBe(true);
  });
  it('honours focus overrides and reports unusable bindings and props instead of failing', () => {
    const r = fromLayoutSpec({
      items: [
        { type: 'knob', x: 10, y: 10, label: 'NoFocus', focus: false },
        { type: 'text', x: 10, y: 100, text: 'Menu', focus: true },
        { type: 'rect', x: 100, y: 100, bind: { source: 'state', ref: 'step' } },
        { type: 'text', x: 10, y: 150, text: 'x', props: { font: 'comic' } },
        { type: 'meter', x: 200, y: 10, bind: { source: 'audio', ref: 'g1.level', prop: 'value' } },
      ],
    }, GEOM, seqIdGen());
    expect(r.widgets[0]!.focusIndex).toBeUndefined();
    expect(r.widgets[1]!.focusIndex).toBe(0);
    expect(r.widgets[2]!.bindings).toEqual({});
    expect(r.widgets[4]!.bindings.value).toEqual({ source: 'audio', ref: 'g1.level' });
    expect(r.notes.some((n) => n.includes('binding dropped'))).toBe(true);
    expect(r.notes.some((n) => n.includes('font'))).toBe(true);
  });
  it('is deterministic and validates its input', () => {
    const spec = { items: [{ type: 'knob' as const, x: 3, y: 3 }, { type: 'sequencer' as const, x: 5, y: 200 }] };
    expect(fromLayoutSpec(spec, GEOM, seqIdGen())).toEqual(fromLayoutSpec(spec, GEOM, seqIdGen()));
    expect(() => fromLayoutSpec({ items: [] }, GEOM, seqIdGen())).toThrow();
    expect(() => fromLayoutSpec({ items: [{ type: 'hologram' as never, x: 0, y: 0 }] }, GEOM, seqIdGen())).toThrow();
  });
});

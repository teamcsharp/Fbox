import { describe, expect, it } from 'vitest';
import { compileScreen, type SourceValues } from './compile';
import { NAV_STEP, NAV_STEP_COARSE, navPosition, navStart, navStep, navValueOf, previewRender, type NavState } from './navigation';
import { hashPixels } from './color';
import { renderToBuffer } from './raster';
import { addScreen, emptyProject } from './test-fixtures';
import { createWidget } from './widgets';

/**
 *  K1 (20,20)   K2 (100,20)   F (180,20)
 *  L  (20,140) ------------------------
 */
function fixture() {
  const p = emptyProject();
  const widgets = [
    createWidget('knob', { id: 'k1', x: 20, y: 20, w: 40, h: 50, focusIndex: 0, props: { value: 0.5 } }),
    createWidget('knob', { id: 'k2', x: 100, y: 20, w: 40, h: 50, focusIndex: 1, props: { value: 0.25 } }),
    createWidget('fader', { id: 'f', x: 180, y: 20, w: 16, h: 64, focusIndex: 2, props: { value: 0, min: 0, max: 10 } }),
    createWidget('list', { id: 'l', x: 20, y: 140, w: 200, h: 60, focusIndex: 3 }),
    createWidget('rect', { id: 'r', x: 0, y: 0, w: 10, h: 10 }),
  ];
  addScreen(p, 's', widgets);
  return { p, widgets };
}
const step = (s: NavState, ws: Parameters<typeof navStep>[1], input: Parameters<typeof navStep>[2], p: Parameters<typeof navStep>[3]['project'], shift = false): NavState => navStep(s, ws, input, { shift, project: p });

describe('hardware navigation preview', () => {
  it('starts on the first widget of the focus order; the encoder walks the order and wraps', () => {
    const { p, widgets } = fixture();
    let s = navStart(widgets);
    expect(s).toEqual({ focusId: 'k1', editing: false, values: {} });
    const seen: (string | null)[] = [];
    for (let i = 0; i < 4; i++) { s = step(s, widgets, { type: 'encoder', dir: 1 }, p); seen.push(s.focusId); }
    expect(seen).toEqual(['k2', 'f', 'l', 'k1']);
    s = step(s, widgets, { type: 'encoder', dir: -1 }, p);
    expect(s.focusId).toBe('l');
    expect(navStart([createWidget('rect', { id: 'x', x: 0, y: 0 })]).focusId).toBeNull();
  });

  it('direction buttons go to the nearest focusable widget in that direction, or stay', () => {
    const { p, widgets } = fixture();
    let s = navStart(widgets);
    s = step(s, widgets, { type: 'button', dir: 'right' }, p); expect(s.focusId).toBe('k2');
    s = step(s, widgets, { type: 'button', dir: 'right' }, p); expect(s.focusId).toBe('f');
    s = step(s, widgets, { type: 'button', dir: 'right' }, p); expect(s.focusId).toBe('f');
    s = step(s, widgets, { type: 'button', dir: 'left' }, p); expect(s.focusId).toBe('k2');
    s = step(s, widgets, { type: 'button', dir: 'down' }, p); expect(s.focusId).toBe('l');
    s = step(s, widgets, { type: 'button', dir: 'up' }, p); expect(['k1', 'k2']).toContain(s.focusId);
  });

  it('push edits a value widget: the encoder changes its previewed value (Shift: coarse), clamped to the range', () => {
    const { p, widgets } = fixture();
    let s = navStart(widgets);
    s = step(s, widgets, { type: 'push' }, p);
    expect(s.editing).toBe(true);
    s = step(s, widgets, { type: 'encoder', dir: 1 }, p);
    expect(s.focusId).toBe('k1');
    expect(s.values.k1).toBeCloseTo(0.5 + NAV_STEP, 6);
    s = step(s, widgets, { type: 'encoder', dir: 1 }, p, true);
    expect(s.values.k1).toBeCloseTo(0.5 + NAV_STEP + NAV_STEP_COARSE, 6);
    for (let i = 0; i < 8; i++) s = step(s, widgets, { type: 'encoder', dir: 1 }, p, true);
    expect(s.values.k1).toBe(1);
    // push again: the encoder navigates; the previewed value stays
    s = step(s, widgets, { type: 'push' }, p);
    expect(s.editing).toBe(false);
    s = step(s, widgets, { type: 'encoder', dir: 1 }, p);
    expect(s.focusId).toBe('k2');
    expect(s.values.k1).toBe(1);
    // the fader's own range (0..10) is normalised
    s = step(s, widgets, { type: 'encoder', dir: 1 }, p);
    expect(navPosition(s, widgets[2]!, p)).toBe(0);
    expect(navValueOf(widgets[2]!)).toEqual({ prop: 'value', range: [0, 10] });
  });

  it('push on a widget without a value does not enter edit; back leaves edit, then drops focus; buttons leave edit', () => {
    const { p, widgets } = fixture();
    let s: NavState = { focusId: 'l', editing: false, values: {} };
    s = step(s, widgets, { type: 'push' }, p);
    expect(s.editing).toBe(false);
    s = { focusId: 'k1', editing: true, values: {} };
    s = step(s, widgets, { type: 'back' }, p);
    expect(s).toMatchObject({ focusId: 'k1', editing: false });
    s = step(s, widgets, { type: 'back' }, p);
    expect(s.focusId).toBeNull();
    s = step({ focusId: 'k1', editing: true, values: {} }, widgets, { type: 'button', dir: 'right' }, p);
    expect(s).toMatchObject({ focusId: 'k2', editing: false });
  });

  it('previewRender renders previewed values without changing the project (unbound props and bound sources)', () => {
    const { p } = fixture();
    const k2 = p.screens.s!.widgets[1]!;
    k2.bindings = { value: { source: 'midi', ref: 'cc:74' } };
    const before = JSON.stringify(p);
    const r = previewRender(p, 's', { k1: 1, k2: 0.5 });
    expect(JSON.stringify(p)).toBe(before);
    expect(r.project.screens.s!.widgets[0]!.props.value).toBe(1);
    expect(r.project.screens.s!.widgets[1]).toBe(p.screens.s!.widgets[1]); // bound: unchanged, driven by the source value
    expect(r.values).toEqual({ midi: { 'cc:74': 63.5 } });
    const px = (proj: typeof p, values?: SourceValues) => hashPixels(renderToBuffer(compileScreen(proj, 's', values ? { values } : {})));
    expect(px(r.project, r.values)).not.toBe(px(p));
    expect(previewRender(p, 's', {})).toEqual({ project: p, values: {} });
  });
});

import { beforeEach, describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import type { Fm1boxBridge } from '@fm1box/editor';
import { __setMirrorProject, getInspector, getProject, listPanels, setBridge, useSelection } from '@fm1box/editor/ui';
import type { Project, Screen, Widget } from '@fm1box/project-model';
import { liveValues, type subscribeLiveValues, type LiveUpdate } from '@fm1box/twin/live';
import { compileScreen, createWidget, flattenWidgets, hashPixels, rasterize, WIDGET_TYPES } from './index';
import { addScreen, allTypesScreen, emptyProject } from './test-fixtures';
import {
  bandLines, canvasActions, canvasCss, defaultMap, dirtyRectFor, dropPosition, getCanvasUi, getNavPreview, handleBoxes, LayersPanel, layerRows, layerSignature, midiRefOptions,
  navKeyInput, navPreviewInput, paramRefOptions, parseDropPayload, registerCanvasUi, ScreenEditor, ScreenInspector, setCanvasUi, setNavShift, toggleNavPreview,
  WidgetInspector, WidgetLibrary, WIDGET_MIME, LIVE_TOOLTIP, LiveFeed, liveRenderValues,
} from './ui';

/** Bridge that accepts every project.apply so applyCommand() works against the mirror alone. */
const calls: { name: string; input: unknown }[] = [];
const fakeBridge: Fm1boxBridge = {
  appVersion: 'test', platform: 'test', arch: 'test',
  invokeTool: async (name: string, input?: unknown) => { calls.push({ name, input }); return { ok: true, data: { revision: 0 } as never }; },
  cancelTool: async () => undefined,
  listTools: async () => [],
  respondApproval: async () => undefined,
  on: () => () => undefined,
};

function load(): Project {
  const p = emptyProject();
  allTypesScreen(p);
  __setMirrorProject(p);
  return p;
}
function selectNothing(): void {
  useSelection.setState({ screenId: null, widgetIds: [], focus: null });
}
const screenNow = (id = 'all'): Screen => getProject()!.screens[id]!;
const ids = (id = 'all'): string[] => screenNow(id).widgets.map((w) => w.id);

beforeEach(() => {
  calls.length = 0;
  setBridge(fakeBridge);
  __setMirrorProject(null);
  selectNothing();
});

describe('pure helpers', () => {
  const size = { width: 240, height: 240 };
  const w = (id: string, x: number, y: number, ww = 10, h = 10): Widget => createWidget('rect', { id, x, y, w: ww, h });

  it('dirtyRectFor: full screen for a first paint or a background change', () => {
    const s: Screen = { id: 's', name: 's', kind: 'screen', background: '#000000', widgets: [w('a', 10, 10)] };
    expect(dirtyRectFor(null, s, size)).toEqual({ x: 0, y: 0, w: 240, h: 240 });
    expect(dirtyRectFor(s, { ...s, background: '#FF0000' }, size)).toEqual({ x: 0, y: 0, w: 240, h: 240 });
    expect(dirtyRectFor(s, s, size)).toBeNull();
    expect(dirtyRectFor(s, { ...s, name: 'renamed' }, size)).toBeNull();
  });

  it('dirtyRectFor: union of old and new bounds of the widgets that changed, with a margin, clamped', () => {
    const a = w('a', 10, 10), b = w('b', 100, 100), c = w('c', 200, 200);
    const prev: Screen = { id: 's', name: 's', kind: 'screen', background: '#000000', widgets: [a, b, c] };
    const moved: Screen = { ...prev, widgets: [{ ...a, x: 30, y: 12 }, b, c] };
    expect(dirtyRectFor(prev, moved, size)).toEqual({ x: 8, y: 8, w: 34, h: 16 });
    const off: Screen = { ...prev, widgets: [{ ...a, x: -5, y: -5 }, b, c] };
    expect(dirtyRectFor(prev, off, size)).toEqual({ x: 0, y: 0, w: 22, h: 22 });
    // added and removed widgets
    expect(dirtyRectFor(prev, { ...prev, widgets: [a, b] }, size)).toEqual({ x: 198, y: 198, w: 14, h: 14 });
    expect(dirtyRectFor({ ...prev, widgets: [a, b] }, prev, size)).toEqual({ x: 198, y: 198, w: 14, h: 14 });
    // a widget moving entirely off screen to another off-screen place needs no repaint
    const gone = w('g', 500, 500);
    expect(dirtyRectFor({ ...prev, widgets: [gone] }, { ...prev, widgets: [{ ...gone, x: 600 }] }, size)).toBeNull();
  });

  it('dirtyRectFor: a layer-order change repaints everything', () => {
    const a = w('a', 10, 10), b = w('b', 12, 12);
    const prev: Screen = { id: 's', name: 's', kind: 'screen', background: '#000000', widgets: [a, b] };
    expect(dirtyRectFor(prev, { ...prev, widgets: [b, a] }, size)).toEqual({ x: 0, y: 0, w: 240, h: 240 });
  });

  it('handleBoxes puts eight handles on the bounds in view coordinates', () => {
    const boxes = handleBoxes({ x: 10, y: 20, w: 40, h: 20 }, { zoom: 2, panX: 100, panY: 50 }, 6);
    expect(boxes.map((b) => b.handle)).toEqual(['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']);
    expect(boxes[0]).toEqual({ handle: 'nw', x: 117, y: 87, size: 6 });
    expect(boxes[4]).toEqual({ handle: 'se', x: 197, y: 127, size: 6 });
    expect(boxes[1]).toEqual({ handle: 'n', x: 157, y: 87, size: 6 });
  });

  it('bandLines lists the first row of every band after the first', () => {
    expect(bandLines(240, 16)).toHaveLength(14);
    expect(bandLines(240, 16)[0]).toBe(16);
    expect(bandLines(40, 16)).toEqual([16, 32]);
    expect(bandLines(40, 0)).toEqual([]);
  });

  it('layerRows lists the top-most layer first with group children indented', () => {
    const g = createWidget('group', { id: 'g', x: 0, y: 0 });
    g.children = [w('c1', 0, 0), w('c2', 5, 5)];
    const rows = layerRows([w('a', 0, 0), g, { ...w('b', 0, 0), locked: true, visible: false, focusIndex: 3 }]);
    expect(rows.map((r) => `${r.id}:${r.depth}`)).toEqual(['b:0', 'g:0', 'c2:1', 'c1:1', 'a:0']);
    expect(rows[0]).toMatchObject({ locked: true, visible: false, focusIndex: 3, parentId: null, index: 2 });
    expect(rows[2]).toMatchObject({ parentId: 'g', index: 1 });
  });

  it('layerSignature ignores moves and prop edits but not names, flags or order', () => {
    const a = w('a', 0, 0), b = w('b', 0, 0);
    const sig = layerSignature([a, b]);
    expect(layerSignature([{ ...a, x: 50, props: { fill: '#FF0000' } }, b])).toBe(sig);
    expect(layerSignature([{ ...a, name: 'x' }, b])).not.toBe(sig);
    expect(layerSignature([{ ...a, locked: true }, b])).not.toBe(sig);
    expect(layerSignature([b, a])).not.toBe(sig);
  });

  it('paramRefOptions / midiRefOptions', () => {
    const p = emptyProject();
    p.instruments.i1 = { id: 'i1', name: 'Bass', category: 'custom', kind: 'graph', graphId: 'g1', presets: [], screenIds: [] };
    const opts = paramRefOptions(p);
    expect(opts.map((o) => o.value)).toEqual(['g1.cutoff', 'g1.res', 'g1.attack']);
    expect(opts[0]!.label).toContain('Bass / Cutoff');
    const midi = midiRefOptions();
    expect(midi).toHaveLength(6 + 128);
    expect(midi.some((o) => o.value === 'cc:74')).toBe(true);
  });

  it('parseDropPayload accepts widget types and components only', () => {
    expect(parseDropPayload(JSON.stringify({ type: 'knob' }))).toEqual({ type: 'knob' });
    expect(parseDropPayload(JSON.stringify({ componentId: 'cmp_1' }))).toEqual({ componentId: 'cmp_1' });
    expect(parseDropPayload(JSON.stringify({ type: 'nope' }))).toBeNull();
    expect(parseDropPayload('not json')).toBeNull();
    expect(parseDropPayload('')).toBeNull();
    expect(WIDGET_MIME).toBe('application/x-fm1box-widget');
  });

  it('dropPosition centres on the pointer, snaps and stays on screen', () => {
    const screen = { width: 240, height: 240 };
    expect(dropPosition({ w: 40, h: 50 }, { x: 101, y: 100 }, 4, screen)).toEqual({ x: 80, y: 76 });
    expect(dropPosition({ w: 40, h: 50 }, { x: 101.4, y: 100 }, 1, screen)).toEqual({ x: 81, y: 75 });
    expect(dropPosition({ w: 40, h: 50 }, { x: 0, y: 239 }, 2, screen)).toEqual({ x: 0, y: 190 });
    expect(dropPosition({ w: 300, h: 10 }, { x: 500, y: 5 }, 2, screen)).toEqual({ x: 0, y: 0 });
  });

  it('navKeyInput maps the keyboard onto the virtual hardware of the navigation preview', () => {
    expect(navKeyInput('ArrowUp')).toEqual({ type: 'button', dir: 'up' });
    expect(navKeyInput('ArrowRight')).toEqual({ type: 'button', dir: 'right' });
    expect(navKeyInput('Enter')).toEqual({ type: 'push' });
    expect(navKeyInput('Escape')).toEqual({ type: 'back' });
    expect(navKeyInput('Comma')).toEqual({ type: 'encoder', dir: -1 });
    expect(navKeyInput('Period')).toEqual({ type: 'encoder', dir: 1 });
    expect(navKeyInput('KeyA')).toBeNull();
  });

  it('defaultMap starts a binding map from the source range onto the widget range', () => {
    const p = emptyProject();
    const knob = createWidget('knob', { id: 'k', x: 0, y: 0, props: { min: 0, max: 1 } });
    expect(defaultMap({ source: 'midi', ref: 'cc:74' }, knob, p)).toEqual({ inMin: 0, inMax: 127, outMin: 0, outMax: 1 });
    expect(defaultMap({ source: 'midi', ref: 'pitchbend' }, knob, p)).toEqual({ inMin: -8192, inMax: 8191, outMin: 0, outMax: 1 });
    expect(defaultMap({ source: 'param', ref: 'g1.cutoff' }, knob, p)).toEqual({ inMin: 20, inMax: 20000, outMin: 0, outMax: 1 });
    expect(defaultMap({ source: 'const', ref: '3' }, createWidget('fader', { id: 'f', x: 0, y: 0, props: { min: -12, max: 12 } }), p)).toEqual({ inMin: 0, inMax: 1, outMin: -12, outMax: 12 });
  });
});

describe('live mode', () => {
  const knobScreen = (): Project => {
    const p = emptyProject();
    addScreen(p, 's', [createWidget('knob', { id: 'k', x: 20, y: 20, w: 80, h: 80, props: { min: 0, max: 1 }, bindings: { value: { source: 'midi', ref: 'cc:74' } } })]);
    return p;
  };

  it('liveRenderValues: live MIDI / params with navigation-preview values on top; inputs untouched', () => {
    const live = { midi: { 'cc:74': 10, note: 60 }, param: { 'g1.cutoff': 440 } };
    const frozen = JSON.stringify(live);
    const v = liveRenderValues(live, { midi: { 'cc:74': 99 }, state: { step: 3 } });
    expect(v).toEqual({ midi: { 'cc:74': 99, note: 60 }, param: { 'g1.cutoff': 440 }, state: { step: 3 } });
    expect(JSON.stringify(live)).toBe(frozen);
    expect(liveRenderValues(live)).toEqual(live);
  });

  it('a knob bound to CC 74 renders from the live value exactly like screen.render with that value, and the project is not modified', () => {
    const p = knobScreen();
    const before = JSON.stringify(p);
    const hash = (env: Parameters<typeof compileScreen>[2]): string => {
      const dl = compileScreen(p, 's', env);
      const frame = new Uint16Array(dl.width * dl.height);
      rasterize(dl, { data: frame, width: dl.width, height: dl.height });
      return hashPixels(frame);
    };
    const looks = [0, 64, 127].map((cc) => hash({ values: liveRenderValues({ midi: { 'cc:74': cc }, param: {} }) }));
    expect(new Set(looks).size).toBe(3);
    expect(looks[2]).toBe(hash({ values: { midi: { 'cc:74': 127 } } }));
    expect(JSON.stringify(p)).toBe(before);
  });

  it('LiveFeed subscribes only while wanted, keeps the latest batched update and drops it when stopped', () => {
    const subs: ((u: LiveUpdate) => void)[] = [];
    let unsubscribed = 0;
    const fakeSubscribe = ((fn: (u: LiveUpdate) => void, opts?: { maxHz?: number }) => {
      expect(opts?.maxHz).toBeLessThanOrEqual(60);
      subs.push(fn);
      return () => { unsubscribed++; };
    }) as typeof subscribeLiveValues;
    let paints = 0;
    const feed = new LiveFeed(() => { paints++; }, fakeSubscribe);
    expect(feed.set(false)).toBeNull();
    expect(feed.set(true)).toBe('started');
    expect(feed.set(true)).toBeNull();                          // one subscription, not one per call
    expect(subs).toHaveLength(1);
    subs[0]!({ seq: 7, values: { midi: { 'cc:74': 5 }, param: {} } });
    expect(paints).toBe(1);
    expect(feed.latest?.seq).toBe(7);
    expect(feed.set(false)).toBe('stopped');
    expect(unsubscribed).toBe(1);
    expect(feed.latest).toBeNull();
    expect(feed.active).toBe(false);
  });

  it('LiveFeed on the real hub: Twin MIDI arrives as one batched repaint', async () => {
    liveValues().reset();
    let resolve!: () => void;
    const painted = new Promise<void>((r) => { resolve = r; });
    const feed = new LiveFeed(() => { if (feed.latest?.values.midi['cc:74'] === 77) resolve(); });
    feed.set(true);
    liveValues().feed([0xb0, 74, 3], 'keyboard');
    liveValues().feed([0xb0, 74, 77], 'keyboard');
    await painted;
    feed.set(false);
    liveValues().reset();
  });

  it('the toolbar offers a "Live" toggle with a tooltip next to "Simulate values"; the two are exclusive', () => {
    const p = load();
    __setMirrorProject(p);
    const html = renderToString(<ScreenEditor />);
    const sim = html.indexOf('Simulate values');
    const live = html.search(/<button[^>]*data-testid="canvas-live"[^>]*>/);
    expect(sim).toBeGreaterThan(0);
    expect(live).toBeGreaterThan(sim);
    expect(html.slice(live, html.indexOf('>', live))).toContain(`title="${LIVE_TOOLTIP.replace(/'/g, '&#x27;')}"`);
    setCanvasUi({ live: true, simulate: false });
    expect(getCanvasUi()).toMatchObject({ live: true, simulate: false });
    setCanvasUi({ live: false });
  });
});

describe('navigation preview store', () => {
  beforeEach(() => { toggleNavPreview(false); selectNothing(); });
  it('switches on for the current screen, walks the focus order and never edits the project', () => {
    const p = emptyProject();
    addScreen(p, 's', [
      createWidget('knob', { id: 'a', x: 10, y: 10, focusIndex: 0 }),
      createWidget('knob', { id: 'b', x: 100, y: 10, focusIndex: 1 }),
    ]);
    __setMirrorProject(p);
    const before = JSON.stringify(getProject());
    toggleNavPreview(true);
    expect(getNavPreview()).toMatchObject({ on: true, screenId: 's', focusId: 'a', editing: false });
    navPreviewInput({ type: 'encoder', dir: 1 });
    expect(getNavPreview().focusId).toBe('b');
    navPreviewInput({ type: 'push' });
    navPreviewInput({ type: 'encoder', dir: 1 }, true);
    expect(getNavPreview()).toMatchObject({ editing: true, values: { b: expect.any(Number) } });
    setNavShift(true);
    expect(getNavPreview().shift).toBe(true);
    expect(JSON.stringify(getProject())).toBe(before);
    toggleNavPreview(false);
    expect(getNavPreview()).toMatchObject({ on: false, focusId: null, values: {} });
    navPreviewInput({ type: 'encoder', dir: 1 });
    expect(getNavPreview().on).toBe(false);
  });
});

describe('registration', () => {
  it('registers three panels and two inspectors, idempotently', () => {
    registerCanvasUi();
    registerCanvasUi();
    const mine = listPanels().filter((p) => p.id.startsWith('canvas.'));
    expect(mine.map((p) => p.id).sort()).toEqual(['canvas.layers', 'canvas.screenEditor', 'canvas.widgetLibrary']);
    const byId = Object.fromEntries(mine.map((p) => [p.id, p]));
    expect(byId['canvas.screenEditor']!.location).toBe('center');
    expect(byId['canvas.widgetLibrary']!.location).toBe('left');
    expect(byId['canvas.layers']!.location).toBe('left');
    for (const p of mine) expect(p.workspaces).toEqual(['screens', 'motion', 'instruments']);
    expect(byId['canvas.screenEditor']!.component).toBe(ScreenEditor);
    expect(getInspector('widget')).toBe(WidgetInspector);
    expect(getInspector('screen')).toBe(ScreenInspector);
  });

  it('exports scoped styles that use the shell variables', () => {
    expect(canvasCss).toContain('.fmc-viewport');
    expect(canvasCss).toContain('image-rendering: pixelated');
    expect(canvasCss).toContain('var(--fm-accent)');
    expect(canvasCss).not.toMatch(/<script|javascript:/i);
  });
});

describe('renderToString smoke tests', () => {
  it('every panel renders an empty state without a project', () => {
    for (const C of [ScreenEditor, WidgetLibrary, LayersPanel, WidgetInspector, ScreenInspector]) {
      const html = renderToString(<C />);
      expect(html).toContain('fm-empty');
    }
  });

  it('ScreenEditor shows tabs, the toolbar and both canvases at the profile resolution', () => {
    const p = load();
    addScreen(p, 'menu', []);
    __setMirrorProject(p);
    const html = renderToString(<ScreenEditor />);
    expect(html).toContain('data-testid="screen-editor"');
    expect(html).toContain('data-screen="all"');
    expect(html).toContain('data-screen="menu"');
    expect(html).toContain('Simulate values');
    expect(html).toContain('data-testid="canvas-viewport"');
    expect(html).toMatch(/<canvas class="fmc-pixels" width="240" height="240"/);
    expect(html).toContain('fmc-overlay');
    expect(html).toContain('16-row bands');
    expect(html).toContain('no touchscreen');
  });

  it('ScreenEditor follows the selected screen and offers to add one when there is none', () => {
    const p = load();
    addScreen(p, 'menu', []);
    __setMirrorProject(p);
    useSelection.setState({ screenId: 'menu' });
    expect(renderToString(<ScreenEditor />)).toMatch(/data-testid="canvas-viewport" data-screen="menu"/);
    __setMirrorProject(emptyProject());
    const html = renderToString(<ScreenEditor />);
    expect(html).toContain('No screens yet');
    expect(html).not.toContain('canvas-viewport');
  });

  it('WidgetLibrary lists every widget type as a draggable tile, and saved components', () => {
    const p = load();
    p.components.cmp1 = { id: 'cmp1', name: 'Macro knob', root: createWidget('knob', { id: 'k', x: 0, y: 0 }) };
    __setMirrorProject(p);
    const html = renderToString(<WidgetLibrary />);
    for (const t of WIDGET_TYPES) expect(html).toContain(`data-widget-type="${t}"`);
    expect(html.match(/draggable="true"/g)!.length).toBe(WIDGET_TYPES.length + 1);
    expect(html).toContain('Macro knob');
    expect(html).toContain('data-component="cmp1"');
    expect(html).toContain('Import');
  });

  it('LayersPanel lists layers top-most first and marks the selection', () => {
    load();
    useSelection.setState({ screenId: 'all', widgetIds: ['w_knob'], focus: 'widget' });
    const html = renderToString(<LayersPanel />);
    const order = [...html.matchAll(/data-layer="([^"]+)"/g)].map((m) => m[1]);
    const expected = layerRows(screenNow().widgets).map((r) => r.id);
    expect(order).toEqual(expected);
    expect(order[0]).toBe('w_custom');
    expect(order).toContain('w_group_b');
    expect(html).toMatch(/aria-selected="true" data-layer="w_knob"/);
    expect(html).toContain('knob sample');
  });

  it('WidgetInspector generates fields from the widget definition and a binding editor per bindable prop', () => {
    load();
    useSelection.setState({ screenId: 'all', widgetIds: ['w_knob'], focus: 'widget' });
    let html = renderToString(<WidgetInspector />);
    expect(html).toContain('data-widget="w_knob"');
    for (const label of ['Value arc', 'Arc thickness', 'Show value', 'Min', 'Max', 'Focus']) expect(html).toContain(label);
    expect(html).toContain('data-prop="value"');
    expect(html).toContain('Bind');
    expect(html).toContain('Resource cost');

    const p = getProject()!;
    const knob = p.screens.all!.widgets.find((w) => w.id === 'w_knob')!;
    knob.bindings.value = { source: 'param', ref: 'g1.res', map: { inMin: 0, inMax: 1, outMin: 0, outMax: 1 }, format: '%.2f' };
    __setMirrorProject(p);
    html = renderToString(<WidgetInspector />);
    expect(html).toContain('data-binding="value"');
    expect(html).toContain('g1.res');
    expect(html).toContain('Source min');
    expect(html).toContain('Remove binding');
    expect(html).not.toContain('fmc-error');

    knob.bindings.value = { source: 'param', ref: 'g1.nope' };
    __setMirrorProject(p);
    html = renderToString(<WidgetInspector />);
    expect(html).toContain('fmc-error');
    expect(html).toContain('g1.nope');
  });

  it('WidgetInspector renders every widget type', () => {
    load();
    for (const f of flattenWidgets(screenNow().widgets)) {
      useSelection.setState({ screenId: 'all', widgetIds: [f.widget.id], focus: 'widget' });
      const html = renderToString(<WidgetInspector />);
      expect(html).toContain(`data-widget="${f.widget.id}"`);
    }
  });

  it('WidgetInspector handles no selection, stale ids and multi-selection', () => {
    load();
    useSelection.setState({ screenId: 'all', widgetIds: [], focus: 'screen' });
    expect(renderToString(<WidgetInspector />)).toContain('No widget selected');
    useSelection.setState({ widgetIds: ['does-not-exist'] });
    expect(renderToString(<WidgetInspector />)).toContain('No widget selected');
    useSelection.setState({ widgetIds: ['w_knob', 'w_fader', 'w_meter'] });
    const html = renderToString(<WidgetInspector />);
    expect(html).toContain('3 widgets selected');
    expect(html).toContain('Distribute horizontally');
    expect(html).toContain('Save as component');
  });

  it('ScreenInspector shows settings, cost, findings and display facts with their confidence', () => {
    load();
    useSelection.setState({ screenId: 'all', widgetIds: [], focus: 'screen' });
    const html = renderToString(<ScreenInspector />);
    expect(html).toContain('data-screen="all"');
    expect(html).toContain('Background');
    expect(html).toContain('Bands touched');
    expect(html).toContain('not bound to a data source');
    expect(html).toContain('Auto (rows)');
    expect(html).toContain('Estimates from the compiled display list');
  });

  it('ScreenInspector display facts carry confidence badges; unknown geometry is reported, not invented', () => {
    load();
    useSelection.setState({ screenId: 'all' });
    const html = renderToString(<ScreenInspector />);
    expect(html).toContain('data-testid="display-facts"');
    expect(html).toContain('Band rows');
    // width/height/format/controller are verified from source, touch and refresh rate are only inferred
    expect(html.match(/data-confidence="verified-source"/g)!.length).toBeGreaterThanOrEqual(5);
    expect(html.match(/data-confidence="inferred"/g)!.length).toBe(2);
    const p = getProject()!;
    __setMirrorProject({ ...p, settings: { 'display.bandRows': 8 } });
    expect(renderToString(<ScreenInspector />)).toContain('project override');
    expect(renderToString(<ScreenEditor />)).toContain('8-row bands');
    __setMirrorProject({ ...p, hardwareProfileId: 'nope' });
    expect(renderToString(<ScreenInspector />)).toContain('Unknown hardware profile');
    expect(renderToString(<ScreenEditor />)).toContain('Display geometry is unknown');
  });
});

describe('editing actions against the project mirror', () => {
  it('addAt places a widget centred, snapped and selected; one project.apply per edit', () => {
    load();
    useSelection.setState({ screenId: 'all' });
    setCanvasUi({ snap: true, grid: 4 });
    const before = ids().length;
    canvasActions.addAt({ type: 'knob' }, { x: 101, y: 100 });
    const s = screenNow();
    expect(s.widgets).toHaveLength(before + 1);
    const added = s.widgets[s.widgets.length - 1]!;
    expect(added).toMatchObject({ type: 'knob', x: 80, y: 76, w: 40, h: 50 });
    expect(useSelection.getState().widgetIds).toEqual([added.id]);
    expect(calls.filter((c) => c.name === 'project.apply')).toHaveLength(1);
    canvasActions.addAt({ type: 'text' });
    const t = screenNow().widgets[screenNow().widgets.length - 1]!;
    expect(t.type).toBe('text');
    expect(t.x + t.w / 2).toBeGreaterThan(110);
    expect(t.x + t.w / 2).toBeLessThan(130);
    expect(getCanvasUi().grid).toBe(4);
  });

  it('group / ungroup / duplicate / delete', () => {
    load();
    useSelection.setState({ screenId: 'all', widgetIds: ['w_rect', 'w_line'], focus: 'widget' });
    const n = ids().length;
    canvasActions.group();
    expect(ids()).toHaveLength(n - 1);
    const gid = useSelection.getState().widgetIds[0]!;
    const g = screenNow().widgets.find((w) => w.id === gid)!;
    expect(g.type).toBe('group');
    expect(g.children!.map((c) => c.id)).toEqual(['w_rect', 'w_line']);
    canvasActions.ungroup();
    expect(ids()).toHaveLength(n);
    expect(useSelection.getState().widgetIds).toEqual(['w_rect', 'w_line']);
    canvasActions.duplicate();
    expect(ids()).toHaveLength(n + 2);
    const copies = useSelection.getState().widgetIds;
    expect(copies).toHaveLength(2);
    expect(copies).not.toContain('w_rect');
    canvasActions.deleteSelection();
    expect(ids()).toHaveLength(n);
    expect(useSelection.getState().widgetIds).toEqual([]);
  });

  it('copy / paste gives fresh ids and offsets the copy', () => {
    load();
    useSelection.setState({ screenId: 'all', widgetIds: ['w_knob'], focus: 'widget' });
    expect(canvasActions.copy()).toBe(true);
    const orig = screenNow().widgets.find((w) => w.id === 'w_knob')!;
    canvasActions.paste();
    const pasted = screenNow().widgets.find((w) => w.id === useSelection.getState().widgetIds[0])!;
    expect(pasted.id).not.toBe('w_knob');
    expect(pasted).toMatchObject({ type: 'knob', x: orig.x + 8, y: orig.y + 8 });
    canvasActions.cut();
    expect(screenNow().widgets.some((w) => w.id === pasted.id)).toBe(false);
  });

  it('align, distribute, nudge, z-order, flags', () => {
    load();
    useSelection.setState({ screenId: 'all', widgetIds: ['w_text', 'w_rect', 'w_line'], focus: 'widget' });
    canvasActions.align('top');
    const get = (id: string): Widget => screenNow().widgets.find((w) => w.id === id)!;
    expect(new Set(['w_text', 'w_rect', 'w_line'].map((id) => get(id).y)).size).toBe(1);
    canvasActions.distribute('h');
    canvasActions.nudge(3, -2, 'k');
    canvasActions.nudge(3, -2, 'k');
    expect(get('w_text').y).toBe(get('w_rect').y);
    // a single widget aligns to the screen
    useSelection.setState({ widgetIds: ['w_knob'] });
    canvasActions.align('right');
    expect(get('w_knob').x + get('w_knob').w).toBe(240);
    canvasActions.zOrder('back');
    expect(ids()[0]).toBe('w_knob');
    canvasActions.zOrder('front');
    expect(ids()[ids().length - 1]).toBe('w_knob');
    canvasActions.setFlag('locked');
    expect(get('w_knob').locked).toBe(true);
    canvasActions.setFlag('visible');
    expect(get('w_knob').visible).toBe(false);
    canvasActions.selectAll();
    expect(useSelection.getState().widgetIds).not.toContain('w_knob');
  });

  it('save as component and instantiate it; focus order tools', () => {
    load();
    useSelection.setState({ screenId: 'all', widgetIds: ['w_knob', 'w_fader'], focus: 'widget' });
    canvasActions.saveAsComponent();
    const comps = Object.values(getProject()!.components);
    expect(comps).toHaveLength(1);
    expect(comps[0]!.root.type).toBe('group');
    canvasActions.addAt({ componentId: comps[0]!.id }, { x: 120, y: 120 });
    const inst = screenNow().widgets[screenNow().widgets.length - 1]!;
    expect(inst.componentId).toBe(comps[0]!.id);
    expect(inst.children).toHaveLength(2);
    canvasActions.autoFocus('rows');
    const focus = flattenWidgets(screenNow().widgets).filter((f) => f.widget.focusIndex != null).map((f) => f.widget.focusIndex!);
    expect(focus.length).toBeGreaterThan(3);
    expect(new Set(focus).size).toBe(focus.length);
    canvasActions.clearFocus();
    expect(flattenWidgets(screenNow().widgets).some((f) => f.widget.focusIndex != null)).toBe(false);
  });

  it('actions are no-ops without a project or a selection', () => {
    expect(() => { canvasActions.group(); canvasActions.deleteSelection(); canvasActions.align('left'); canvasActions.paste(); canvasActions.autoFocus('rows'); }).not.toThrow();
    load();
    useSelection.setState({ screenId: 'all', widgetIds: [] });
    const before = screenNow();
    canvasActions.group(); canvasActions.duplicate(); canvasActions.deleteSelection(); canvasActions.zOrder('front'); canvasActions.distribute('h');
    expect(screenNow()).toBe(before);
  });
});

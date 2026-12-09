import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { ProjectStore, type ChangeSource, type Project } from '@fm1box/project-model';
import { ToolFailure, ToolRegistry, type HostServices, type ToolResult } from '@fm1box/tools';
import { hashPixels } from './color';
import { compileScreen } from './compile';
import { registerCanvasTools } from './node';
import { decodePng, encodePng, rasterFromWire, type WireImage } from './png';
import { renderToBuffer } from './raster';
import { emptyProject } from './test-fixtures';

const roots: string[] = [];
afterAll(() => { for (const r of roots) rmSync(r, { recursive: true, force: true, maxRetries: 3 }); });

interface Fake { host: HostServices; store: ProjectStore; dir: string; registry: ToolRegistry; sources: ChangeSource[] }

function setup(project: Project | null = emptyProject()): Fake {
  const dir = mkdtempSync(join(tmpdir(), 'fm1box-canvas-'));
  roots.push(dir);
  const store = project ? new ProjectStore(project) : null;
  const sources: ChangeSource[] = [];
  const need = (): ProjectStore => { if (!store) throw new ToolFailure({ code: 'no_project', message: 'No project is open.' }); return store; };
  const host: HostServices = {
    getStore: () => store,
    requireStore: need,
    requireProject: () => need().project,
    requireProjectDir: () => { need(); return dir; },
    resolveInProject: (rel) => {
      const abs = resolve(dir, rel);
      const r = relative(dir, abs);
      if (r.startsWith('..') || isAbsolute(r)) throw new ToolFailure({ code: 'path_outside_project', message: `"${rel}" is outside the project` });
      return abs;
    },
    apply: (command, ctx) => {
      const source = typeof ctx === 'string' ? ctx : ctx?.source === 'agent' ? 'agent' : 'user';
      sources.push(source);
      try { return need().apply(command, { source }); } catch (e) { throw new ToolFailure({ code: 'invalid_change', message: e instanceof Error ? e.message : String(e) }); }
    },
    userDataDir: dir,
    cacheDir: (name) => { const d = join(dir, '.cache', name); mkdirSync(d, { recursive: true }); return d; },
    resourcesDir: dir,
    fetch: () => Promise.reject(Object.assign(new Error('offline'), { code: 'offline' })),
    isOffline: () => true,
    callRenderer: () => Promise.reject(new ToolFailure({ code: 'renderer_unavailable', message: 'no window' })),
    emit: () => undefined,
    log: () => undefined,
  } as HostServices;
  const registry = new ToolRegistry();
  registerCanvasTools(registry, host);
  return { host, store: store as ProjectStore, dir, registry, sources };
}

async function ok<T = any>(f: Fake, name: string, input: unknown, source: 'user' | 'agent' = 'agent'): Promise<T> {
  const r = (await f.registry.invoke<T>(name, input, { source })) as ToolResult<T>;
  if (!r.ok) throw new Error(`${name} failed: ${r.error.code} ${r.error.message}`);
  return r.data;
}
async function err(f: Fake, name: string, input: unknown): Promise<{ code: string; message: string; hint?: string }> {
  const r = await f.registry.invoke(name, input, { source: 'agent' });
  if (r.ok) throw new Error(`${name} unexpectedly succeeded: ${JSON.stringify(r.data)}`);
  return r.error;
}
function writePng(path: string, w: number, h: number, pixel: (x: number, y: number) => [number, number, number, number]): Uint8Array {
  const rgba = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) rgba.set(pixel(x, y), (y * w + x) * 4);
  const png = encodePng(w, h, rgba);
  writeFileSync(path, png);
  return png;
}

describe('registration', () => {
  it('registers the screen and component tool families with schemas and permissions', () => {
    const f = setup();
    const names = f.registry.list().map((t) => t.name);
    expect(names).toEqual([
      'component.instantiate', 'component.list', 'component.save',
      'screen.add', 'screen.addMesh2d', 'screen.addWidget', 'screen.align', 'screen.assetData', 'screen.bindWidget', 'screen.describe', 'screen.duplicate', 'screen.duplicateWidgets', 'screen.fromLayoutSpec', 'screen.get',
      'screen.group', 'screen.importImage', 'screen.list', 'screen.remove', 'screen.removeWidgets', 'screen.rename', 'screen.render', 'screen.reorder', 'screen.setFocusOrder',
      'screen.updateWidget', 'screen.validate',
    ]);
    for (const t of f.registry.list()) {
      expect(t.description.length, t.name).toBeGreaterThan(20);
      expect(t.inputSchema, t.name).toMatchObject({ type: 'object' });
      expect(t.origin).toBe('canvas');
      if (!t.readOnly) expect(t.permissions, t.name).toContain('project.write');
    }
    expect(f.registry.list().filter((t) => t.readOnly).map((t) => t.name)).toEqual(['component.list', 'screen.assetData', 'screen.describe', 'screen.get', 'screen.list', 'screen.validate']);
    expect(f.registry.get('screen.importImage')!.permissions).toContain('fs.read');
  });
  it('fails with no_project when nothing is open', async () => {
    const f = setup(null);
    expect((await err(f, 'screen.list', {})).code).toBe('no_project');
    expect((await err(f, 'screen.add', { name: 'x' })).code).toBe('no_project');
  });
});

describe('screen and widget editing through tools', () => {
  let f: Fake;
  let screenId: string;
  beforeEach(async () => {
    f = setup();
    screenId = (await ok(f, 'screen.add', { name: 'Main' })).screenId;
  });

  it('adds, lists, renames, duplicates and removes screens; every edit is one attributed undo step', async () => {
    expect(await ok(f, 'screen.list', {})).toEqual({
      display: { width: 240, height: 240, colorFormat: 'rgb565', bandRows: 16, touch: false }, initial: screenId,
      screens: [{ id: screenId, name: 'Main', kind: 'screen', widgets: 0 }],
    });
    await ok(f, 'screen.rename', { screenId, name: 'Home', kind: 'menu', background: '#102030' });
    expect(f.store.project.screens[screenId]).toMatchObject({ name: 'Home', kind: 'menu', background: '#102030' });
    await ok(f, 'screen.addWidget', { screenId, type: 'knob', x: 10, y: 10, focusIndex: 0 });
    const dup = await ok(f, 'screen.duplicate', { screenId });
    expect(dup).toMatchObject({ name: 'Home copy', widgets: 1 });
    expect(f.store.project.screenOrder).toEqual([screenId, dup.screenId]);
    expect(f.store.project.screens[dup.screenId]!.widgets[0]!.id).not.toBe(f.store.project.screens[screenId]!.widgets[0]!.id);
    const removed = await ok(f, 'screen.remove', { screenId: dup.screenId });
    expect(removed).toMatchObject({ removed: dup.screenId, widgetsRemoved: 1 });
    expect(f.store.history().map((h) => h.source)).toEqual(['agent', 'agent', 'agent', 'agent', 'agent']);
    expect(f.sources.every((s) => s === 'agent')).toBe(true);
    // undo walks all the way back to the empty project
    while (f.store.canUndo) f.store.undo();
    expect(f.store.project.screens).toEqual({});
    expect(f.store.project.screenOrder).toEqual([]);
    expect((await err(f, 'screen.rename', { screenId: 'nope', name: 'x' })).code).toBe('not_found');
    expect((await err(f, 'screen.add', { name: 'x', background: 'blue' })).code).toBe('invalid_input');
    expect((await err(f, 'screen.add', { name: '' })).code).toBe('invalid_input');
  });

  it('screen.duplicateWidgets copies widgets with bindings and children (fresh ids, offset, unique names) in one undo step', async () => {
    const a = (await ok(f, 'screen.addWidget', { screenId, type: 'knob', x: 10, y: 12, name: 'Cut', focusIndex: 0 })).widgetId;
    await ok(f, 'screen.bindWidget', { screenId, widgetId: a, prop: 'value', binding: { source: 'midi', ref: 'cc:74', map: { inMin: 0, inMax: 127, outMin: 0, outMax: 1 } } });
    const b = (await ok(f, 'screen.addWidget', { screenId, type: 'rect', x: 60, y: 12, w: 20, h: 10, props: { fill: '#FF0000' } })).widgetId;
    const c = (await ok(f, 'screen.addWidget', { screenId, type: 'rect', x: 90, y: 12, w: 20, h: 10 })).widgetId;
    const g = (await ok(f, 'screen.group', { screenId, widgetIds: [b, c], name: 'Pair' })).groupId;
    expect(f.store.project.screens[screenId]!.widgets.map((w) => w.id)).toEqual([a, g]);
    const depth = f.store.history().length;
    const r = await ok(f, 'screen.duplicateWidgets', { screenId, widgetIds: [g, a] });
    expect(f.store.history().length).toBe(depth + 1);
    const ws = f.store.project.screens[screenId]!.widgets;
    expect(ws).toHaveLength(4);
    const [ca, cg] = [ws[2]!, ws[3]!]; // layer order of the originals (knob below the group)
    expect(r.widgetIds).toEqual([ca.id, cg.id]);
    expect([ca.x, ca.y, cg.x, cg.y]).toEqual([18, 20, 68, 20]);
    expect(ca.bindings.value).toEqual({ source: 'midi', ref: 'cc:74', map: { inMin: 0, inMax: 127, outMin: 0, outMax: 1 } });
    expect(ca.name).not.toBe('Cut');
    expect(ca.focusIndex).toBe(1);
    expect(cg.children!.map((k) => [k.type, k.x, k.y, k.props.fill ?? null])).toEqual([['rect', 0, 0, '#FF0000'], ['rect', 30, 0, '#424142']]);
    expect(cg.children!.every((k) => k.id !== b && k.id !== c)).toBe(true);
    // onto another screen, no offset
    const other = (await ok(f, 'screen.add', { name: 'Other' })).screenId;
    const r2 = await ok(f, 'screen.duplicateWidgets', { screenId, widgetIds: [a], targetScreenId: other, dx: 0, dy: 0 });
    expect(f.store.project.screens[other]!.widgets.map((w) => [w.id, w.x, w.y, w.name])).toEqual([[r2.widgetIds[0], 10, 12, 'Cut']]);
    expect((await err(f, 'screen.duplicateWidgets', { screenId, widgetIds: [f.store.project.screens[screenId]!.widgets[3]!.children![0]!.id] })).code).toBe('not_found');
    expect((await err(f, 'screen.duplicateWidgets', { screenId, widgetIds: [a], targetScreenId: 'nope' })).code).toBe('not_found');
    // cut: true = Cut + Paste: the original goes, the copy takes its name (the name is free once the original is cut)
    const copyName = ca.name;
    const moved = await ok(f, 'screen.duplicateWidgets', { screenId, widgetIds: [ca.id], cut: true });
    const after = f.store.project.screens[screenId]!.widgets;
    expect(after.map((w) => w.id)).toEqual([a, g, cg.id, moved.widgetIds[0]]);
    expect([after[3]!.name, after[3]!.x, after[3]!.y, after[3]!.focusIndex]).toEqual([copyName, 26, 28, 1]);
    f.store.undo();
    expect(f.store.project.screens[screenId]!.widgets.map((w) => w.id)).toEqual([a, g, ca.id, cg.id]);
    f.store.undo(); // copy onto Other
    f.store.undo(); // screen.add Other
    f.store.undo(); // the duplicate on the same screen
    expect(f.store.project.screens[screenId]!.widgets.map((w) => w.id)).toEqual([a, g]);
  });

  it('attributes edits to the calling source', async () => {
    await ok(f, 'screen.addWidget', { screenId, type: 'rect', x: 0, y: 0 }, 'user');
    await ok(f, 'screen.addWidget', { screenId, type: 'rect', x: 0, y: 0 }, 'agent');
    expect(f.store.history().slice(-2).map((h) => h.source)).toEqual(['user', 'agent']);
  });

  it('adds and updates widgets with compact results, and undo restores the previous state', async () => {
    const before = f.store.project;
    const k = await ok(f, 'screen.addWidget', { screenId, type: 'knob', x: 10.4, y: 20, name: 'Cutoff', props: { value: 0.25, label: 'CUT' } });
    expect(k).toEqual({ widgetId: k.widgetId, type: 'knob', name: 'Cutoff', rect: [10, 20, 40, 50] });
    expect(JSON.stringify(k).length).toBeLessThan(120);
    const afterAdd = f.store.project;
    const up = await ok(f, 'screen.updateWidget', { screenId, widgetId: k.widgetId, x: 100, w: 60, props: { value: 0.9, label: null }, focusIndex: 2 });
    expect(up).toEqual({ widgetId: k.widgetId, rect: [100, 20, 60, 50], changed: ['x', 'w', 'focusIndex', 'value', 'label'] });
    const w = f.store.project.screens[screenId]!.widgets[0]!;
    expect(w.props).toMatchObject({ value: 0.9 });
    expect('label' in w.props).toBe(false);
    expect(w.focusIndex).toBe(2);
    f.store.undo();
    expect(f.store.project.screens).toEqual(afterAdd.screens);
    f.store.undo();
    expect(f.store.project.screens).toEqual(before.screens);
    f.store.redo(); f.store.redo();
    expect(f.store.project.screens[screenId]!.widgets[0]!.x).toBe(100);
  });

  it('warns about off-screen placement and rejects invalid props with the field list', async () => {
    const off = await ok(f, 'screen.addWidget', { screenId, type: 'rect', x: 230, y: 230 });
    expect(off.warnings).toEqual(['partly outside the 240x240 screen']);
    const gone = await ok(f, 'screen.updateWidget', { screenId, widgetId: off.widgetId, x: 500 });
    expect(gone.warnings).toEqual(['entirely outside the 240x240 screen']);
    const bad = await err(f, 'screen.addWidget', { screenId, type: 'knob', x: 0, y: 0, props: { value: 'loud' } });
    expect(bad.code).toBe('invalid_props');
    expect(bad.hint).toContain('value:number');
    expect((await err(f, 'screen.updateWidget', { screenId, widgetId: off.widgetId, props: { radius: -3 } })).code).toBe('invalid_props');
    expect((await err(f, 'screen.updateWidget', { screenId, widgetId: off.widgetId })).code).toBe('invalid_input');
    expect((await err(f, 'screen.updateWidget', { screenId, widgetId: 'nope', x: 1 })).code).toBe('not_found');
    expect((await err(f, 'screen.addWidget', { screenId, type: 'hologram', x: 0, y: 0 })).code).toBe('invalid_input');
    expect(f.store.project.screens[screenId]!.widgets).toHaveLength(1);
  });

  it('binds and unbinds with validation of prop and ref', async () => {
    const k = await ok(f, 'screen.addWidget', { screenId, type: 'knob', x: 0, y: 0 });
    expect(await ok(f, 'screen.bindWidget', { screenId, widgetId: k.widgetId, binding: { source: 'param', ref: 'g1.cutoff' } })).toEqual({ widgetId: k.widgetId, prop: 'value', bound: true, source: 'param', ref: 'g1.cutoff' });
    expect(f.store.project.screens[screenId]!.widgets[0]!.bindings.value).toEqual({ source: 'param', ref: 'g1.cutoff' });
    const unknown = await err(f, 'screen.bindWidget', { screenId, widgetId: k.widgetId, binding: { source: 'param', ref: 'g1.volume' } });
    expect(unknown.code).toBe('unknown_binding_ref');
    expect(unknown.hint).toBe('Parameters: g1.cutoff, g1.res, g1.attack.');
    expect((await err(f, 'screen.bindWidget', { screenId, widgetId: k.widgetId, prop: 'color', binding: { source: 'state', ref: 'step' } })).code).toBe('unbindable_prop');
    const r = await ok(f, 'screen.addWidget', { screenId, type: 'rect', x: 0, y: 100 });
    expect((await err(f, 'screen.bindWidget', { screenId, widgetId: r.widgetId, binding: { source: 'state', ref: 'step' } })).hint).toBe('This widget type cannot be bound.');
    const sc = await ok(f, 'screen.addWidget', { screenId, type: 'scope', x: 100, y: 100 });
    expect((await err(f, 'screen.bindWidget', { screenId, widgetId: sc.widgetId, binding: { source: 'const', ref: '1' } })).code).toBe('invalid_input');
    expect(await ok(f, 'screen.bindWidget', { screenId, widgetId: sc.widgetId, binding: { source: 'audio', ref: 'g1.out' } })).toMatchObject({ prop: 'data', bound: true });
    expect(await ok(f, 'screen.bindWidget', { screenId, widgetId: k.widgetId, binding: null })).toMatchObject({ bound: false, changed: true });
    expect(await ok(f, 'screen.bindWidget', { screenId, widgetId: k.widgetId, binding: null })).toMatchObject({ bound: false, changed: false });
    expect(f.store.project.screens[screenId]!.widgets[0]!.bindings).toEqual({});
  });

  it('aligns, distributes, reorders, groups and removes', async () => {
    const ids: string[] = [];
    for (const [x, y] of [[10, 10], [60, 40], [150, 25]] as const) ids.push((await ok(f, 'screen.addWidget', { screenId, type: 'rect', x, y, w: 20, h: 10 })).widgetId);
    const al = await ok(f, 'screen.align', { screenId, widgetIds: ids, mode: 'top' });
    expect(al).toMatchObject({ mode: 'top', moved: 2 });
    expect(Object.values(al.rects).map((r: any) => r[1])).toEqual([10, 10, 10]);
    await ok(f, 'screen.align', { screenId, widgetIds: ids, mode: 'distribute-h' });
    expect(f.store.project.screens[screenId]!.widgets.map((w) => w.x)).toEqual([10, 80, 150]);
    await ok(f, 'screen.align', { screenId, widgetIds: [ids[0]], mode: 'hcenter' });
    expect(f.store.project.screens[screenId]!.widgets[0]!.x).toBe(110);
    expect((await err(f, 'screen.align', { screenId, widgetIds: ids.slice(0, 2), mode: 'distribute-v' })).code).toBe('invalid_input');
    expect((await ok(f, 'screen.reorder', { screenId, widgetIds: [ids[0]], op: 'front' })).order).toEqual([ids[1], ids[2], ids[0]]);
    expect((await ok(f, 'screen.reorder', { screenId, widgetIds: [ids[0]], toIndex: 0 })).order).toEqual(ids);
    expect((await err(f, 'screen.reorder', { screenId, widgetIds: ids, toIndex: 0 })).code).toBe('invalid_input');
    const g = await ok(f, 'screen.group', { screenId, widgetIds: [ids[0], ids[1]], name: 'Pair' });
    expect(g.children).toEqual([ids[0], ids[1]]);
    expect(f.store.project.screens[screenId]!.widgets.map((w) => w.id)).toEqual([g.groupId, ids[2]]);
    expect((await err(f, 'screen.align', { screenId, widgetIds: [ids[0]], mode: 'left' })).code).toBe('not_found');
    // removing a group and one of its children in one call removes the group once
    const rm = await ok(f, 'screen.removeWidgets', { screenId, widgetIds: [ids[0], g.groupId] });
    expect(rm).toEqual({ removed: [g.groupId], remaining: 1 });
    f.store.undo();
    const un = await ok(f, 'screen.group', { screenId, widgetIds: [g.groupId], ungroup: true });
    expect(un.widgetIds).toEqual([ids[0], ids[1]]);
    expect(f.store.project.screens[screenId]!.widgets.map((w) => [w.id, w.x])).toEqual([[ids[0], 110], [ids[1], 80], [ids[2], 150]]);
    expect((await err(f, 'screen.group', { screenId, widgetIds: [ids[0]], ungroup: true })).code).toBe('invalid_input');
    expect((await err(f, 'screen.removeWidgets', { screenId, widgetIds: ['ghost'] })).code).toBe('not_found');
  });

  it('assigns hardware focus order automatically, explicitly, and clears it', async () => {
    const a = (await ok(f, 'screen.addWidget', { screenId, type: 'knob', x: 120, y: 10 })).widgetId;
    const b = (await ok(f, 'screen.addWidget', { screenId, type: 'knob', x: 10, y: 12 })).widgetId;
    const c = (await ok(f, 'screen.addWidget', { screenId, type: 'fader', x: 10, y: 120 })).widgetId;
    expect(await ok(f, 'screen.setFocusOrder', { screenId, mode: 'rows' })).toEqual({ order: [b, a, c], changed: 3 });
    expect(await ok(f, 'screen.setFocusOrder', { screenId, order: [c, a] })).toEqual({ order: [c, a], changed: 2 });
    expect(f.store.project.screens[screenId]!.widgets.map((w) => w.focusIndex)).toEqual([1, undefined, 0]);
    expect(await ok(f, 'screen.setFocusOrder', { screenId, mode: 'clear' })).toEqual({ order: [], changed: 2 });
  });

  it('gets a compact summary and one widget in detail', async () => {
    const k = await ok(f, 'screen.addWidget', { screenId, type: 'knob', x: 10, y: 20, name: 'Cutoff', focusIndex: 0 });
    await ok(f, 'screen.bindWidget', { screenId, widgetId: k.widgetId, binding: { source: 'midi', ref: 'cc:74' } });
    const got = await ok(f, 'screen.get', { screenId });
    expect(got).toMatchObject({ id: screenId, name: 'Main', widgetCount: 1 });
    expect(got.widgets).toEqual([`[${k.widgetId}] knob "Cutoff" at (10,20) 40x50 | value 0.5 in [0..1] | value<-midi:cc:74 | focus#0`]);
    const one = await ok(f, 'screen.get', { screenId, widgetId: k.widgetId });
    expect(one.widget).toMatchObject({ id: k.widgetId, rect: [10, 20, 40, 50], focusIndex: 0, bindings: { value: { source: 'midi', ref: 'cc:74' } } });
    expect(one.bindable).toEqual(['value (value)']);
    expect(one.fields).toContain('thickness:int');
    expect((await err(f, 'screen.get', { screenId: 'nope' })).hint).toContain(screenId);
  });

  it('describes and validates', async () => {
    await ok(f, 'screen.addWidget', { screenId, type: 'knob', x: 10, y: 20, name: 'Cutoff' });
    await ok(f, 'screen.addWidget', { screenId, type: 'image', x: 300, y: 0, name: 'Logo', props: { assetId: 'img1' } });
    const d = await ok(f, 'screen.describe', { screenId });
    expect(d.text).toContain('Screen "Main"');
    expect(d.text).toContain('knob "Cutoff" at (10,20) 40x50');
    expect(d.text).toContain('[off_screen]');
    expect(d.text).toMatch(/Cost \(estimate\): ROM \d+ B, RAM 0 B \+ 7680 B band buffer, \d+ draw ops, touches \d+\/15 bands, 0 live binding\(s\)\./);
    const v = await ok(f, 'screen.validate', { screenId });
    expect(v).toMatchObject({ ok: false, errors: 2, warnings: 1 });
    expect(v.findings.map((x: any) => x.code)).toEqual(['unbound_value', 'off_screen', 'missing_asset']);
    expect(v.findings[2].message).toContain('assets/checker.png');
    const all = await ok(f, 'screen.validate', { screenId, includeInfo: true });
    expect(all.findings.length).toBe(v.findings.length + all.infos);
  });
});

describe('rendering and images', () => {
  it('renders a PNG into reports/ with hash, pixel count and band map', async () => {
    const f = setup();
    const { screenId } = await ok(f, 'screen.add', { name: 'Render Me' });
    await ok(f, 'screen.addWidget', { screenId, type: 'rect', x: 10, y: 20, w: 30, h: 20, props: { fill: '#FF0000' } });
    const k = await ok(f, 'screen.addWidget', { screenId, type: 'knob', x: 100, y: 100 });
    await ok(f, 'screen.bindWidget', { screenId, widgetId: k.widgetId, binding: { source: 'param', ref: 'g1.res' } });
    const revision = f.store.revision;
    const r = await ok(f, 'screen.render', { screenId });
    expect(r.path).toBe(`reports/screen-render-me-${screenId.toLowerCase().replace(/_/g, '-')}.png`);
    expect(existsSync(r.absolutePath)).toBe(true);
    const bytes = new Uint8Array(readFileSync(r.absolutePath));
    expect(r.sha256).toBe(createHash('sha256').update(bytes).digest('hex'));
    expect(r.pngBytes).toBe(bytes.length);
    const png = decodePng(bytes);
    expect([png.width, png.height]).toEqual([240, 240]);
    expect([...png.rgba.subarray((25 * 240 + 15) * 4, (25 * 240 + 15) * 4 + 4)]).toEqual([255, 0, 0, 255]);
    expect(r.pixelHash).toBe(hashPixels(renderToBuffer(compileScreen(f.store.project, screenId))));
    expect(r.bandRows).toBe(16);
    expect(r.contentBands).toBe('011000111000000');
    expect(r.bandPixels[1] + r.bandPixels[2]).toBe(600);
    expect(r.nonBackgroundPixels).toBe(r.bandPixels.reduce((a: number, b: number) => a + b, 0));
    expect(r.bandRenderMatchesFullRender).toBe(true);
    expect(r.liveBindings).toBe(1);
    // rendering does not change the project
    expect(f.store.revision).toBe(revision);
    // binding values change the picture; the same inputs give the same file
    const hi = await ok(f, 'screen.render', { screenId, values: { param: { 'g1.res': 1 } }, fileName: 'hi', scale: 2 });
    expect(hi.path).toBe('reports/hi.png');
    expect([hi.width, hi.height]).toEqual([480, 480]);
    expect(hi.pixelHash).not.toBe(r.pixelHash);
    expect((await ok(f, 'screen.render', { screenId })).sha256).toBe(r.sha256);
    expect((await err(f, 'screen.render', { screenId, fileName: '../evil' })).code).toBe('invalid_input');
  });

  it('imports a PNG as an asset, serves its pixels, and renders it', async () => {
    const f = setup();
    const { screenId } = await ok(f, 'screen.add', { name: 'Img' });
    const src = join(f.dir, 'outside-logo.png');
    const png = writePng(src, 6, 4, (x, y) => (x === 0 ? [0, 0, 0, 0] : [255, y * 60, 0, 255]));
    const imp = await ok(f, 'screen.importImage', { path: src, name: 'Logo' });
    expect(imp).toMatchObject({ name: 'Logo', width: 6, height: 4, frames: 1, format: 'rgb565', transparent: true, fileBytes: png.length, romBytes: 48 });
    expect(imp.path).toMatch(/^assets\/logo-[0-9a-f]{8}\.png$/);
    expect(new Uint8Array(readFileSync(join(f.dir, imp.path)))).toEqual(png);
    const asset = f.store.project.assets[imp.assetId]!;
    expect(asset).toMatchObject({ kind: 'image', width: 6, height: 4, bytes: png.length, sha256: createHash('sha256').update(png).digest('hex') });
    expect(asset.provenance).toMatchObject({ origin: 'agent' });
    expect(f.store.project.settings['canvas.assetOptions']).toEqual({ [imp.assetId]: { format: 'rgb565', dither: 'none', transparency: 'auto' } });
    // importing the same file again updates the same asset instead of duplicating it
    expect((await ok(f, 'screen.importImage', { path: src, name: 'Logo' })).assetId).toBe(imp.assetId);
    expect(Object.keys(f.store.project.assets).filter((id) => f.store.project.assets[id]!.path === imp.path)).toHaveLength(1);

    const wire = await ok<WireImage & { id: string }>(f, 'screen.assetData', { assetId: imp.assetId });
    const img = rasterFromWire(wire);
    expect(img).toMatchObject({ w: 6, h: 4, format: 'rgb565', key: 0xf81f });
    expect(img.data[0]).toBe(0xf81f);
    expect(img.data[1]).toBe(0xf800);

    await ok(f, 'screen.addWidget', { screenId, type: 'image', x: 50, y: 50, props: { assetId: imp.assetId, scale: 2 } });
    const r = await ok(f, 'screen.render', { screenId });
    expect(r.nonBackgroundPixels).toBe(5 * 4 * 4);
    expect(r.assetErrors).toBeUndefined();
    expect((await ok(f, 'screen.validate', { screenId })).ok).toBe(true);

    const icon = await ok(f, 'screen.importImage', { path: src, name: 'Glyph', kind: 'icon' });
    expect(icon).toMatchObject({ format: 'mono1', romBytes: 4, transparent: true });
    f.store.undo();
    expect(f.store.project.assets[icon.assetId]).toBeUndefined();
  });

  it('rejects files that are missing, not PNG, or inconsistent, with actionable errors', async () => {
    const f = setup();
    expect((await err(f, 'screen.importImage', { path: join(f.dir, 'nope.png') })).code).toBe('not_found');
    writeFileSync(join(f.dir, 'notes.png'), 'hello world, definitely not a png');
    const bad = await err(f, 'screen.importImage', { path: 'notes.png' });
    expect(bad.code).toBe('unsupported_image');
    expect(bad.hint).toContain('PNG');
    writePng(join(f.dir, 'strip.png'), 4, 10, () => [1, 2, 3, 255]);
    expect((await err(f, 'screen.importImage', { path: 'strip.png', frames: 3 })).code).toBe('invalid_input');
    expect(await ok(f, 'screen.importImage', { path: 'strip.png', frames: 5, kind: 'sprite' })).toMatchObject({ frames: 5 });
    expect((await err(f, 'screen.assetData', { assetId: 'img1' })).code).toBe('asset_unreadable');
    expect((await err(f, 'screen.assetData', { assetId: 'ghost' })).code).toBe('not_found');
    const { screenId } = await ok(f, 'screen.add', { name: 'S' });
    await ok(f, 'screen.addWidget', { screenId, type: 'image', x: 0, y: 0, props: { assetId: 'img1' } });
    const r = await ok(f, 'screen.render', { screenId });
    expect(r.assetErrors).toEqual({ img1: 'file "assets/checker.png" does not exist' });
    expect(r.warnings[0]).toContain('image asset "img1" is not available');
  });
});

describe('components and layout specs', () => {
  it('saves, lists and instantiates components', async () => {
    const f = setup();
    const { screenId } = await ok(f, 'screen.add', { name: 'A' });
    const a = (await ok(f, 'screen.addWidget', { screenId, type: 'knob', x: 20, y: 20, focusIndex: 0 })).widgetId;
    const b = (await ok(f, 'screen.addWidget', { screenId, type: 'text', x: 20, y: 80, props: { text: 'Cutoff' } })).widgetId;
    const saved = await ok(f, 'component.save', { screenId, widgetIds: [a, b], name: 'Labelled knob' });
    expect(saved).toMatchObject({ name: 'Labelled knob', widgets: 3, size: [64, 69] });
    expect((await ok(f, 'component.list', {})).components).toEqual([{ id: saved.componentId, name: 'Labelled knob', type: 'group', size: [64, 69], widgets: 3 }]);
    const inst = await ok(f, 'component.instantiate', { screenId, componentId: saved.componentId, x: 150, y: 150 });
    expect(inst.rect).toEqual([150, 150, 64, 69]);
    const placed = f.store.project.screens[screenId]!.widgets[2]!;
    expect(placed).toMatchObject({ id: inst.widgetId, componentId: saved.componentId, type: 'group' });
    expect(placed.children![0]!.focusIndex).toBe(1);
    expect((await ok(f, 'component.instantiate', { screenId, componentId: saved.componentId, x: 230, y: 0 })).warnings).toEqual(['partly outside the 240x240 screen']);
    expect((await err(f, 'component.instantiate', { screenId, componentId: 'nope', x: 0, y: 0 })).hint).toContain('Labelled knob');
    expect((await err(f, 'component.save', { screenId, widgetIds: ['ghost'], name: 'x' })).code).toBe('not_found');
  });

  it('builds a new screen from a layout spec in one undoable step', async () => {
    const f = setup();
    const spec = {
      name: 'Filter page', background: '#000820', reference: { width: 480, height: 480 },
      items: [
        { type: 'text', x: 16, y: 8, text: 'FILTER' },
        { type: 'knob', x: 20, y: 61, w: 80, h: 100, label: 'Cutoff', bind: { source: 'param', ref: 'g1.cutoff' } },
        { type: 'knob', x: 140, y: 58, w: 82, h: 98, label: 'Res', bind: { source: 'param', ref: 'g1.res' } },
        { type: 'meter', x: 440, y: 60, w: 20, h: 300 },
      ],
    };
    const r = await ok(f, 'screen.fromLayoutSpec', { spec });
    expect(r.created).toBe(4);
    expect(r.widgets.map((w: any) => [w.type, w.name, w.rect, w.focus])).toEqual([
      ['text', 'FILTER', [8, 4, 35, 8], undefined], ['knob', 'Cutoff', [8, 30, 40, 50], 0], ['knob', 'Res', [70, 30, 40, 50], 1], ['meter', 'Meter 4', [220, 30, 10, 150], undefined],
    ]);
    const screen = f.store.project.screens[r.screenId]!;
    expect(screen).toMatchObject({ name: 'Filter page', background: '#000820' });
    expect(screen.widgets[1]!.bindings.value).toEqual({ source: 'param', ref: 'g1.cutoff' });
    expect(f.store.project.flow.initial).toBe(r.screenId);
    expect(r.problems).toBeUndefined();
    // real widgets: they can be edited with the ordinary tools and render
    await ok(f, 'screen.updateWidget', { screenId: r.screenId, widgetId: r.widgets[1].id, props: { color: '#00FF00' } });
    expect((await ok(f, 'screen.render', { screenId: r.screenId })).liveBindings).toBe(2);
    f.store.undo(); f.store.undo();
    expect(f.store.project.screens).toEqual({});
  });

  it('appends to or replaces an existing screen and reports problems', async () => {
    const f = setup();
    const { screenId } = await ok(f, 'screen.add', { name: 'Existing' });
    await ok(f, 'screen.addWidget', { screenId, type: 'knob', x: 10, y: 10, focusIndex: 0 });
    const add = await ok(f, 'screen.fromLayoutSpec', { screenId, spec: { items: [{ type: 'fader', x: 100, y: 100 }] } });
    expect(f.store.project.screens[screenId]!.widgets).toHaveLength(2);
    expect(f.store.project.screens[screenId]!.widgets[1]!.focusIndex).toBe(1);
    expect(add.screenId).toBe(screenId);
    const rep = await ok(f, 'screen.fromLayoutSpec', { screenId, replace: true, spec: { background: '#FFFFFF', items: [{ type: 'image', x: 0, y: 0, props: { assetId: 'ghost' } }] } });
    expect(f.store.project.screens[screenId]!.widgets).toHaveLength(1);
    expect(f.store.project.screens[screenId]!.background).toBe('#FFFFFF');
    expect(rep.problems).toEqual([expect.stringContaining('[missing_asset]')]);
    expect((await err(f, 'screen.fromLayoutSpec', { spec: { items: [] } })).code).toBe('invalid_input');
    expect((await err(f, 'screen.fromLayoutSpec', { screenId: 'nope', spec: { items: [{ type: 'rect', x: 0, y: 0 }] } })).code).toBe('not_found');
  });
});

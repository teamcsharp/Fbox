import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Project, ProjectStore, WidgetType, createEmptyProject, type Widget } from '@fm1box/project-model';
import {
  BLENDER_SETTINGS_KEY, IR_FORMAT, IR_VERSION, IrError, KNOWN_LOSSY, deepEqual, diffIr, estimateAssetBytes, flattenIrWidgets, focusOrderOf, irToProjectCommands, irWidgetToWidget,
  localPathToFileName, mergeCommands, parseIr, planIrImport, projectToIr, safeAssetPath, scrubProvenance, serializeIr, summarizeIr, validateIr,
  type IrWidget, type SceneIr,
} from './index';
import { PACKAGE_DIR, sampleProject, w } from './test-helpers';

const NOW = new Date('2026-12-01T12:00:00Z');
const toIr = (p: Project, ids?: string[]): SceneIr => projectToIr(p, ids, { now: NOW });
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const fresh = (): Project => createEmptyProject('Fresh', 'prj_fresh', NOW);
function applyAll(project: Project, ir: SceneIr, opts?: { removeMissing?: boolean }): { store: ProjectStore; ops: number } {
  const store = new ProjectStore(project);
  const commands = irToProjectCommands(ir, project, opts);
  for (const c of commands) store.apply(c);
  return { store, ops: commands.reduce((n, c) => n + c.ops.length, 0) };
}
const irWidget = (ir: SceneIr, id: string): IrWidget => flattenIrWidgets(ir.screens.flatMap((s) => s.widgets)).find((x) => x.id === id)!;
const ids = (ws: Widget[]): string[] => ws.map((x) => x.id);
const codeOf = (fn: () => unknown): string => { try { fn(); return 'ok'; } catch (e) { return e instanceof IrError ? e.code : `other:${(e as Error).message}`; } };

describe('Scene IR schema', () => {
  it('is pure: index.ts imports nothing from node, electron, react or the DOM', () => {
    const src = readFileSync(join(PACKAGE_DIR, 'src', 'index.ts'), 'utf8');
    const imports = [...src.matchAll(/from '([^']+)'/g)].map((m) => m[1]);
    expect(imports.sort()).toEqual(['@fm1box/project-model', 'zod']);
    expect(src).not.toMatch(/\b(window|process|globalThis)\.|\bdocument\.(get|query|create|body)|require\(/);
  });

  it('exports a project as versioned IR that validates after a JSON round trip', () => {
    const ir = toIr(sampleProject());
    expect(ir.format).toBe(IR_FORMAT);
    expect(ir.irVersion).toBe(IR_VERSION);
    expect(ir.display).toEqual({ width: 240, height: 240, colorFormat: 'rgb565' }); // from the fm1 hardware profile, not hardcoded
    expect(ir.provenance).toEqual({ source: 'fm1box', exportedAt: '2026-12-01T12:00:00.000Z' });
    const parsed = parseIr(JSON.parse(serializeIr(ir)));
    expect(parsed).toEqual(ir);
    expect(summarizeIr(ir)).toMatchObject({ irVersion: 1, screens: 2, widgets: 22, components: 1, assets: 1, motions: 2, tracks: 12 });
  });

  it('rejects other formats and versions before anything else', () => {
    const ir = toIr(sampleProject());
    expect(codeOf(() => parseIr({ ...ir, irVersion: IR_VERSION + 1 }))).toBe('unsupported_version');
    expect(codeOf(() => parseIr({ ...ir, irVersion: 0 }))).toBe('unsupported_version');
    expect(codeOf(() => parseIr({ ...ir, irVersion: '1' }))).toBe('invalid_ir');
    expect(codeOf(() => parseIr({ ...ir, irVersion: 1.5 }))).toBe('invalid_ir');
    expect(codeOf(() => parseIr({ ...ir, format: 'gltf' }))).toBe('invalid_ir');
    expect(codeOf(() => parseIr(null))).toBe('invalid_ir');
    expect(codeOf(() => parseIr([ir]))).toBe('invalid_ir');
    // a newer version is rejected even when the rest of the document is garbage (no partial reads)
    expect(codeOf(() => parseIr({ format: IR_FORMAT, irVersion: 99, screens: 'nonsense' }))).toBe('unsupported_version');
    try { parseIr({ ...ir, irVersion: 2 }); } catch (e) { expect((e as IrError).hint).toMatch(/Update FM1box|add-on/); }
  });

  it('rejects malformed documents with a path to the problem', () => {
    const ir = clone(toIr(sampleProject()));
    const broken = clone(ir) as any;
    delete broken.screens[0].widgets[0].rect.w;
    expect(() => parseIr(broken)).toThrow(/screens\.0\.widgets\.0\.rect\.w/);
    const badBinding = clone(ir) as any;
    badBinding.screens[0].widgets[2].bindings.value.source = 'telepathy';
    expect(codeOf(() => parseIr(badBinding))).toBe('invalid_ir');
    const nan = clone(ir) as any;
    nan.screens[0].widgets[0].rect.x = 'ten';
    expect(codeOf(() => parseIr(nan))).toBe('invalid_ir');
    const dupWidget = clone(ir);
    dupWidget.screens[1]!.widgets.push(clone(dupWidget.screens[0]!.widgets[0]!));
    expect(() => parseIr(dupWidget)).toThrow(/Duplicate widget id "w_panel"/);
    const dupScreen = clone(ir);
    dupScreen.screens.push({ ...clone(dupScreen.screens[0]!), widgets: [] });
    expect(() => parseIr(dupScreen)).toThrow(/Duplicate screen id/);
  });

  it('rejects unsafe asset paths', () => {
    const ir = toIr(sampleProject());
    for (const path of ['../evil.png', 'assets/../../evil.png', '/etc/passwd', 'C:/Windows/x.png', 'assets\\x.png', 'assets/nul', 'assets/a.png.', '~/x', 'assets/x:stream']) {
      const bad = clone(ir);
      bad.assets[0]!.path = path;
      expect(codeOf(() => parseIr(bad)), path).toBe('unsafe_path');
    }
    expect(safeAssetPath('assets/blender/a.png')).toBe('assets/blender/a.png');
    expect(codeOf(() => safeAssetPath('images/a.png'))).toBe('unsafe_path');
    expect(codeOf(() => safeAssetPath('assets/'))).toBe('unsafe_path');
  });
});

describe('projectToIr', () => {
  it('keeps semantic types, pixel rects, layer order, props, bindings and focus order', () => {
    const p = sampleProject();
    const ir = toIr(p);
    const main = ir.screens[0]!;
    expect(ir.screens.map((s) => [s.id, s.name, s.kind, s.background])).toEqual([['scr_main', 'Main', 'screen', '#000000'], ['scr_menu', 'Menu', 'menu', '#001122']]);
    expect(main.widgets.map((x) => x.z)).toEqual(main.widgets.map((_, i) => i));
    const knob = irWidget(ir, 'w_cutoff');
    expect(knob).toMatchObject({ type: 'knob', name: 'Cutoff', rect: { x: 16, y: 48, w: 48, h: 48 }, focusIndex: 0, visible: true, locked: false });
    expect(knob.bindings.value).toEqual({ source: 'param', ref: 'g_main.cutoff', map: { inMin: 20, inMax: 20000, outMin: 0, outMax: 1 } });
    expect(irWidget(ir, 'w_scope').visible).toBe(false);
    expect(irWidget(ir, 'w_custom')).toMatchObject({ locked: true, props: { ops: [{ op: 'rect', x: 0, y: 0, w: 10, h: 10, color: '#FFFFFF' }] } });
    expect(main.focusOrder).toEqual(['w_cutoff', 'w_volume', 'w_env']); // a group child takes part
    expect(ir.screens[1]!.focusOrder).toEqual(['m_list', 'm_roll', 'm_seq']);
    expect(ir.screens[1]!.notes).toBe('Preset browser');
  });

  it('covers every WidgetType and keeps group children relative to the group', () => {
    const p = fresh();
    const widgets = WidgetType.options.map((type, i) => w(`w_${type}`, type, i * 10, i * 5, 20 + i, 10 + i, type === 'group' ? { children: [w('kid', 'rect', 3, 4, 5, 6)] } : {}));
    const project = Project.parse({ ...p, screens: { s: { id: 's', name: 'All', widgets } }, screenOrder: ['s'] });
    const ir = toIr(project);
    expect(ir.screens[0]!.widgets.map((x) => x.type)).toEqual([...WidgetType.options]);
    expect(irWidget(ir, 'kid').rect).toEqual({ x: 3, y: 4, w: 5, h: 6 });
    const { store } = applyAll(fresh(), ir);
    expect(store.project.screens.s!.widgets).toEqual(project.screens.s!.widgets);
  });

  it('carries components, assets with target formats, and motions in the project-model vocabulary', () => {
    const ir = toIr(sampleProject());
    expect(ir.components.map((c) => [c.id, c.name, c.root.type, c.root.children!.length])).toEqual([['cmp_badge', 'Badge', 'group', 2]]);
    expect(irWidget(ir, 'w_badge').componentId).toBe('cmp_badge');
    expect(ir.assets[0]).toMatchObject({ id: 'ast_logo', kind: 'image', path: 'assets/logo.png', width: 8, height: 8, targetFormat: 'rgb565', role: 'source' });
    expect(ir.assets[0]!.sha256).toMatch(/^[0-9a-f]{64}$/);
    const intro = ir.motions.find((m) => m.id === 'mot_intro')!;
    expect(intro).toMatchObject({ durationMs: 400, easing: 'easeOut', kind: 'custom', timeUnit: 'ms' });
    expect(intro.tracks[1]).toEqual({ target: 'w_title', property: 'opacity', keyframes: [{ t: 0, value: 0, easing: 'easeIn' }, { t: 133, value: 255, easing: 'step' }, { t: 400, value: 128, easing: 'linear' }] });
    expect(ir.motions.find((m) => m.id === 'mot_fade')!.tracks).toEqual([]);
  });

  it('narrows components and assets to the selected screens and reports unknown screens', () => {
    const p = sampleProject();
    const menu = toIr(p, ['scr_menu']);
    expect(menu.screens.map((s) => s.id)).toEqual(['scr_menu']);
    expect(menu.components).toEqual([]);
    expect(menu.assets).toEqual([]);
    expect(menu.motions).toHaveLength(2); // motions always travel; foreign tracks are carried by the add-on
    const main = toIr(p, ['scr_main']);
    expect(main.components.map((c) => c.id)).toEqual(['cmp_badge']);
    expect(main.assets.map((a) => a.id)).toEqual(['ast_logo']);
    expect(codeOf(() => toIr(p, ['nope']))).toBe('not_found');
  });

  it('passes budgets through and estimates device bytes per target format', () => {
    const ir = projectToIr(sampleProject(), undefined, { now: NOW, assetByteBudget: 65536, bandHeight: 16 });
    expect(ir.limits).toEqual({ assetByteBudget: 65536, bandHeight: 16 });
    expect(estimateAssetBytes({ width: 240, height: 240, targetFormat: 'rgb565', bytes: 9 })).toBe(115200);
    expect(estimateAssetBytes({ width: 32, height: 32, frames: 4, targetFormat: 'rgb565', bytes: 9 })).toBe(8192);
    expect(estimateAssetBytes({ width: 9, height: 8, targetFormat: 'mono1', bytes: 9 })).toBe(16);
    expect(estimateAssetBytes({ width: 16, height: 16, targetFormat: 'palette256', bytes: 9 })).toBe(768);
    expect(estimateAssetBytes({ targetFormat: 'source', bytes: 1234 })).toBe(1234);
    expect(estimateAssetBytes({ targetFormat: 'rgb565', bytes: 1234 })).toBeNull();
  });
});

describe('irToProjectCommands', () => {
  it('recreates an equivalent, fully editable project on a fresh project', () => {
    const original = sampleProject();
    const { store } = applyAll(fresh(), toIr(original));
    const rebuilt = store.project;
    expect(rebuilt.screens).toEqual(original.screens);
    expect(rebuilt.screenOrder).toEqual(original.screenOrder);
    expect(rebuilt.components).toEqual(original.components);
    expect(rebuilt.motions).toEqual(original.motions);
    expect(rebuilt.assets).toEqual(original.assets);
    expect(rebuilt.flow.initial).toBe('scr_main');
    expect(Project.safeParse(rebuilt).success).toBe(true);
    // never a flattened screenshot: every widget keeps its own type
    expect(new Set(flattenIrWidgets(toIr(rebuilt).screens.flatMap((s) => s.widgets)).map((x) => x.type)).size).toBeGreaterThanOrEqual(15);
  });

  it('is idempotent: importing the same IR again yields no commands', () => {
    const ir = toIr(sampleProject());
    const { store, ops } = applyAll(fresh(), ir);
    expect(ops).toBeGreaterThan(0);
    expect(irToProjectCommands(ir, store.project)).toEqual([]);
    // and exporting a project then importing it into itself is a no-op too
    expect(irToProjectCommands(toIr(sampleProject()), sampleProject())).toEqual([]);
    expect(diffIr(ir, toIr(store.project), { includeBlender: true }).equal).toBe(true);
  });

  it('updates existing widgets by stable id instead of duplicating them', () => {
    const project = sampleProject();
    const ir = clone(toIr(project));
    const title = irWidget(ir, 'w_title');
    title.rect = { x: 12, y: 10, w: 100, h: 16 };
    title.name = 'Patch name';
    title.props.text = 'Hello';
    delete title.props.align;
    title.bindings.text = { source: 'state', ref: 'bank' };
    title.focusIndex = 5;
    const knob = irWidget(ir, 'w_cutoff');
    delete knob.focusIndex;
    delete knob.bindings.value;
    knob.visible = false;
    irWidget(ir, 'w_dot').rect.x = 60; // nested in a group
    const plan = planIrImport(ir, project);
    expect(plan.commands.map((c) => c.label)).toEqual(['Edit widget', 'Set text', 'Set align', 'Bind text', 'Edit widget', 'Unbind value', 'Edit widget']);
    expect(plan.summary).toMatchObject({ widgetsAdded: [], widgetsRemoved: [], widgetsUpdated: ['w_title', 'w_cutoff', 'w_dot'], screensUpdated: ['scr_main'], opCount: 12 });
    const store = new ProjectStore(project);
    for (const c of plan.commands) store.apply(c);
    const after = store.project.screens.scr_main!.widgets;
    expect(ids(after)).toEqual(ids(project.screens.scr_main!.widgets));
    expect(after[1]).toMatchObject({ id: 'w_title', x: 12, y: 10, w: 100, name: 'Patch name', focusIndex: 5, props: { text: 'Hello', color: '#FFFFFF', scale: 2 }, bindings: { text: { source: 'state', ref: 'bank' } } });
    expect('align' in after[1]!.props).toBe(false);
    expect(after[2]).toMatchObject({ visible: false, bindings: {} });
    expect('focusIndex' in after[2]!).toBe(false);
    expect(after[5]!.children![2]).toMatchObject({ id: 'w_dot', x: 60 });
    expect(irToProjectCommands(ir, store.project)).toEqual([]);
  });

  it('adds, reorders and (only when asked) removes widgets', () => {
    const project = sampleProject();
    const ir = clone(toIr(project));
    const main = ir.screens[0]!;
    main.widgets = main.widgets.filter((x) => x.id !== 'w_icon');
    main.widgets.push({ id: 'w_new', type: 'meter', name: 'New meter', rect: { x: 1, y: 2, w: 3, h: 4 }, z: 0.5, visible: true, locked: false, props: { value: 1 }, bindings: {} });
    irWidget(ir, 'w_scope').z = -1; // send to back
    const keep = planIrImport(ir, project);
    expect(keep.summary).toMatchObject({ widgetsAdded: ['w_new'], widgetsRemoved: [], notInIr: ['w_icon'] });
    const a = applyAll(project, ir).store.project.screens.scr_main!.widgets;
    expect(ids(a)).toEqual(['w_scope', 'w_panel', 'w_new', 'w_title', 'w_cutoff', 'w_volume', 'w_level', 'w_env_group', 'w_logo', 'w_icon', 'w_wave', 'w_custom', 'w_badge']);
    expect(a.find((x) => x.id === 'w_new')).toMatchObject({ type: 'meter', x: 1, y: 2, w: 3, h: 4, props: { value: 1 } });
    const removed = applyAll(project, ir, { removeMissing: true });
    expect(ids(removed.store.project.screens.scr_main!.widgets)).not.toContain('w_icon');
    expect(planIrImport(ir, project, { removeMissing: true }).summary.widgetsRemoved).toEqual(['w_icon']);
    expect(irToProjectCommands(ir, removed.store.project, { removeMissing: true })).toEqual([]);
  });

  it('handles group changes: new child, removed child, child order, regrouping across screens', () => {
    const project = sampleProject();
    const ir = clone(toIr(project));
    const group = irWidget(ir, 'w_env_group');
    group.children!.unshift({ id: 'w_kid', type: 'rect', name: 'Backdrop', rect: { x: 0, y: 0, w: 108, h: 60 }, z: -1, visible: true, locked: false, props: {}, bindings: {} });
    group.children = group.children!.filter((c) => c.id !== 'w_line');
    // move the logo from Main into Menu
    const logo = irWidget(ir, 'w_logo');
    ir.screens[0]!.widgets = ir.screens[0]!.widgets.filter((x) => x.id !== 'w_logo');
    ir.screens[1]!.widgets.push({ ...logo, z: 99 });
    const { store } = applyAll(project, ir);
    const g = store.project.screens.scr_main!.widgets.find((x) => x.id === 'w_env_group')!;
    expect(ids(g.children!)).toEqual(['w_kid', 'w_env', 'w_dot', 'w_line']); // w_line kept (removeMissing off), new child inserted
    expect(ids(store.project.screens.scr_main!.widgets)).not.toContain('w_logo');
    expect(ids(store.project.screens.scr_menu!.widgets).at(-1)).toBe('w_logo');
    const all = Object.values(store.project.screens).flatMap((s) => flattenIrWidgets(toIr(store.project).screens.find((x) => x.id === s.id)!.widgets).map((x) => x.id));
    expect(new Set(all).size).toBe(all.length);
    expect(irToProjectCommands(ir, store.project)).toEqual([]);
    const strict = applyAll(project, ir, { removeMissing: true }).store.project.screens.scr_main!.widgets.find((x) => x.id === 'w_env_group')!;
    expect(ids(strict.children!)).toEqual(['w_kid', 'w_env', 'w_dot']);
  });

  it('imports an unknown widget type as an editable custom widget and restores it on export', () => {
    const project = sampleProject();
    const ir = clone(toIr(project));
    ir.screens[1]!.widgets.push({ id: 'w_future', type: 'sparkline', name: 'Spark', rect: { x: 0, y: 0, w: 40, h: 12 }, z: 50, visible: true, locked: false, props: { points: 12 }, bindings: { data: { source: 'audio', ref: 'g.out' } } });
    expect(parseIr(clone(ir)).screens[1]!.widgets.at(-1)!.type).toBe('sparkline');
    const plan = planIrImport(ir, project);
    expect(plan.warnings.map((d) => d.code)).toEqual(['unknown_widget_type']);
    const store = new ProjectStore(project);
    for (const c of plan.commands) store.apply(c);
    const spark = store.project.screens.scr_menu!.widgets.at(-1)!;
    expect(spark).toMatchObject({ type: 'custom', props: { points: 12, irType: 'sparkline' }, bindings: { data: { source: 'audio', ref: 'g.out' } }, w: 40, h: 12 });
    expect(irWidget(toIr(store.project), 'w_future')).toMatchObject({ type: 'sparkline', props: { points: 12 } });
    expect('irType' in irWidget(toIr(store.project), 'w_future').props).toBe(false);
    expect(irToProjectCommands(ir, store.project)).toEqual([]);
    expect(irWidgetToWidget({ ...irWidget(ir, 'w_future'), type: 'group' }).children).toEqual([]);
  });

  it('keeps opaque Blender state in the project and hands it back verbatim', () => {
    const project = sampleProject();
    const ir = clone(toIr(project));
    ir.blender = { camera: { name: 'FM1box Camera', orthoScale: 240 }, materials: { Gold: { baseColor: [1, 0.8, 0, 1] } } };
    ir.screens[0]!.blender = { object: 'FM1 Screen Main', location: [0, 0, 0] };
    irWidget(ir, 'w_panel').blender = { object: 'Header panel', material: 'Gold', rotation: [0, 0, 0.1] };
    irWidget(ir, 'w_dot').blender = { object: 'Dot' };
    const plan = planIrImport(ir, project);
    expect(plan.commands.map((c) => c.label)).toEqual(['Set blender']);
    expect(plan.summary.blenderStateChanged).toBe(true);
    const store = new ProjectStore(project);
    for (const c of plan.commands) store.apply(c);
    expect(store.project.settings[BLENDER_SETTINGS_KEY]).toMatchObject({ scene: ir.blender, widgets: { w_panel: { material: 'Gold' }, w_dot: { object: 'Dot' } }, screens: { scr_main: { object: 'FM1 Screen Main' } } });
    expect(store.project.screens).toEqual(project.screens); // the design itself did not change
    const back = toIr(store.project);
    expect(back.blender).toEqual(ir.blender);
    expect(irWidget(back, 'w_panel').blender).toEqual({ object: 'Header panel', material: 'Gold', rotation: [0, 0, 0.1] });
    expect(diffIr(ir, back, { includeBlender: true }).equal).toBe(true);
    expect(irToProjectCommands(ir, store.project)).toEqual([]);
  });

  it('turns a rendered asset into an image widget + asset record, not into pixels in the project', () => {
    const project = sampleProject();
    const ir = clone(toIr(project));
    ir.assets.push({ id: 'ast_orb', name: 'Orb', kind: 'image', path: 'assets/blender/ast_orb.png', bytes: 3435, sha256: 'a'.repeat(64), width: 48, height: 48, targetFormat: 'rgb565', role: 'rendered', renderedFrom: { object: 'Orb', engine: 'BLENDER_WORKBENCH', antialiasing: false } });
    ir.screens[0]!.widgets.push({ id: 'w_orb', type: 'image', name: 'Orb', rect: { x: 76, y: 36, w: 48, h: 48 }, z: 100, visible: true, locked: false, props: { assetId: 'ast_orb' }, bindings: {}, blender: { object: 'Orb', renderAsAsset: true } });
    const { store } = applyAll(project, ir);
    expect(store.project.assets.ast_orb).toMatchObject({ kind: 'image', path: 'assets/blender/ast_orb.png', width: 48, height: 48, bytes: 3435 });
    expect(store.project.screens.scr_main!.widgets.at(-1)).toMatchObject({ id: 'w_orb', type: 'image', props: { assetId: 'ast_orb' }, x: 76, y: 36, w: 48, h: 48 });
    const again = toIr(store.project);
    expect(again.assets.find((a) => a.id === 'ast_orb')).toMatchObject({ role: 'rendered', renderedFrom: { object: 'Orb' }, targetFormat: 'rgb565' });
    expect(irWidget(again, 'w_orb').blender).toEqual({ object: 'Orb', renderAsAsset: true });
    expect(irToProjectCommands(ir, store.project)).toEqual([]);
  });

  it('only lets an import create or move asset files under assets/', () => {
    const project = sampleProject();
    const outside = clone(toIr(project));
    outside.assets.push({ id: 'ast_x', name: 'X', kind: 'image', path: 'project.fm1box.json', bytes: 1, targetFormat: 'rgb565', role: 'rendered' });
    expect(codeOf(() => planIrImport(outside, project))).toBe('unsafe_path');
    const moved = clone(toIr(project));
    moved.assets[0]!.path = 'build/logo.png';
    expect(codeOf(() => planIrImport(moved, project))).toBe('unsafe_path');
    // an asset the project already keeps elsewhere may be mentioned unchanged
    const legacy = Project.parse({ ...project, assets: { ast_logo: { ...project.assets.ast_logo!, path: 'images/logo.png' } } });
    expect(irToProjectCommands(toIr(legacy), legacy)).toEqual([]);
  });

  it('merges into ONE undo step that restores the previous project exactly', () => {
    const target = fresh();
    const store = new ProjectStore(target);
    const commands = irToProjectCommands(toIr(sampleProject()), target);
    expect(commands.length).toBeGreaterThan(3);
    store.apply(mergeCommands(commands, 'Import from Blender'), { source: 'import' });
    expect(store.history()).toHaveLength(1);
    expect(store.history()[0]).toMatchObject({ label: 'Import from Blender', source: 'import' });
    expect(Object.keys(store.project.screens)).toEqual(['scr_main', 'scr_menu']);
    store.undo();
    const { modifiedAt: _a, ...undone } = store.project;
    const { modifiedAt: _b, ...before } = target;
    expect(undone).toEqual(before);
    store.redo();
    expect(store.project.screens).toEqual(sampleProject().screens);
  });
});

describe('diffIr', () => {
  it('reports nothing for equal documents and ignores exporter metadata and Blender blocks', () => {
    const a = toIr(sampleProject());
    const b = clone(a);
    b.generator = { tool: 'fm1box-blender-addon', version: '9', blenderVersion: '4.0.2' };
    b.provenance = { source: 'blender', exportedAt: '2030-01-01T00:00:00.000Z' };
    b.diagnostics = [{ code: 'x', severity: 'info', message: 'y' }];
    b.blender = { camera: {} };
    irWidget(b, 'w_panel').blender = { object: 'Panel.001' };
    b.screens[0]!.widgets.forEach((x, i) => { x.z = i * 10 + 3; }); // same ORDER, different raw z
    b.screens[0]!.focusOrder = [];
    expect(diffIr(a, b)).toEqual({ equal: true, changes: [], counts: { added: 0, removed: 0, changed: 0 }, changedScreenIds: [], truncated: false });
    const withBlender = diffIr(a, b, { includeBlender: true });
    expect(withBlender.changes.map((c) => `${c.entity}:${c.id}:${c.field}`)).toEqual(['widget:w_panel:blender', 'blender:scene:blender']);
  });

  it('pinpoints structural changes by id and field', () => {
    const a = toIr(sampleProject());
    const b = clone(a);
    irWidget(b, 'w_title').rect.x = 9;
    irWidget(b, 'w_title').props.text = 'Changed';
    delete irWidget(b, 'w_cutoff').bindings.value;
    irWidget(b, 'w_cutoff').focusIndex = 7;
    irWidget(b, 'w_dot').type = 'rect';
    irWidget(b, 'w_scope').z = -5;
    b.screens[1]!.widgets = b.screens[1]!.widgets.filter((x) => x.id !== 'm_batt');
    b.screens[1]!.widgets.push({ id: 'm_new', type: 'rect', name: 'n', rect: { x: 0, y: 0, w: 1, h: 1 }, z: 99, visible: true, locked: false, props: {}, bindings: {} });
    b.screens[1]!.background = '#FFFFFF';
    b.motions[0]!.tracks[0]!.keyframes[1]!.value = 10;
    b.motions[0]!.durationMs = 500;
    b.assets[0]!.width = 16;
    b.components = [];
    const d = diffIr(a, b);
    expect(d.equal).toBe(false);
    const got = d.changes.map((c) => `${c.kind} ${c.entity} ${c.id}${c.field ? ` ${c.field}` : ''}`);
    for (const want of [
      'changed widget w_title rect.x', 'changed widget w_title props.text', 'changed widget w_cutoff bindings.value', 'changed widget w_cutoff focusIndex',
      'changed widget w_dot type', 'changed widget w_scope order', 'removed widget m_batt', 'added widget m_new', 'changed screen scr_menu background',
      'changed motion mot_intro tracks[w_title.x]', 'changed motion mot_intro durationMs', 'changed asset ast_logo width', 'removed component cmp_badge',
    ]) expect(got, want).toContain(want);
    expect(d.changes.find((c) => c.field === 'rect.x')).toMatchObject({ before: 8, after: 9, screenId: 'scr_main' });
    expect(d.changedScreenIds).toEqual(['scr_main', 'scr_menu']);
    expect(d.counts).toMatchObject({ added: 1, removed: 2 });
    expect(diffIr(a, b, { maxChanges: 3 })).toMatchObject({ truncated: true, equal: false });
  });

  it('honours a numeric tolerance and treats whole-screen adds/removes as one change', () => {
    const a = toIr(sampleProject());
    const b = clone(a);
    irWidget(b, 'w_title').rect.x = 8.00004;
    b.motions[0]!.tracks[0]!.keyframes[0]!.t = 0.4;
    expect(diffIr(a, b).equal).toBe(false);
    expect(diffIr(a, b, { tolerance: 0.5 }).equal).toBe(true);
    const c = clone(a);
    c.screens.pop();
    expect(diffIr(a, c).changes).toEqual([{ kind: 'removed', entity: 'screen', id: 'scr_menu', screenId: 'scr_menu' }]);
    expect(diffIr(c, a).changes).toEqual([{ kind: 'added', entity: 'screen', id: 'scr_menu', screenId: 'scr_menu' }]);
  });
});

describe('validateIr and helpers', () => {
  it('warns about off-screen, clipped, fractional and empty widgets, focus clashes and budgets', () => {
    const ir = clone(toIr(sampleProject()));
    irWidget(ir, 'w_panel').rect = { x: 300, y: 0, w: 10, h: 10 };
    irWidget(ir, 'w_title').rect.x = 200.5;
    irWidget(ir, 'w_volume').focusIndex = 0;
    irWidget(ir, 'w_wave').rect.w = 0;
    irWidget(ir, 'w_dot').rect.x = 200; // 124 + 200 > 240: group offsets count
    irWidget(ir, 'w_icon').props.assetId = 'ast_missing';
    ir.motions[0]!.tracks[0]!.keyframes[1]!.t = 9999;
    const codes = validateIr(ir, { assetByteBudget: 100 }).map((d) => d.code).sort();
    expect(codes).toEqual(['asset_over_budget', 'assets_over_budget', 'duplicate_focus', 'empty_rect', 'keyframe_out_of_range', 'missing_asset', 'non_integer_rect', 'off_screen', 'off_screen', 'partly_off_screen']);
    expect(validateIr(toIr(sampleProject()))).toEqual([]);
  });

  it('has small pure helpers that behave', () => {
    expect(deepEqual({ a: 1, b: undefined, c: [1, { d: 2 }] }, { c: [1, { d: 2 }], a: 1 })).toBe(true);
    expect(deepEqual({ a: 1 }, { a: 1.0001 })).toBe(false);
    expect(deepEqual({ a: 1 }, { a: 1.0001 }, 0.001)).toBe(true);
    expect(deepEqual([1, 2], [1, 2, 3])).toBe(false);
    expect(deepEqual(null, {})).toBe(false);
    const ir = toIr(sampleProject());
    expect(focusOrderOf(ir.screens[0]!.widgets)).toEqual(ir.screens[0]!.focusOrder);
    expect(KNOWN_LOSSY.length).toBeGreaterThan(5);
  });
});

describe('path rule: no local paths enter the project', () => {
  it('reduces absolute provenance paths to file names and keeps relative ones', () => {
    expect(localPathToFileName('C:\\Users\\me\\Desktop\\scene.blend')).toBe('scene.blend');
    expect(localPathToFileName('c:/Users/me/scene.blend')).toBe('scene.blend');
    expect(localPathToFileName('\\\\server\\share\\art\\orb.blend')).toBe('orb.blend');
    expect(localPathToFileName('/home/me/art/orb.blend')).toBe('orb.blend');
    expect(localPathToFileName('~/art/orb.blend')).toBe('orb.blend');
    expect(localPathToFileName('C:\\')).toBe('');
    expect(localPathToFileName('scene.blend')).toBe('scene.blend');
    expect(localPathToFileName('upstream/assets/logo.png')).toBe('upstream/assets/logo.png');
    expect(scrubProvenance(undefined)).toBeUndefined();
    const keep = { origin: 'hub:x', path: 'a/b.png' };
    expect(scrubProvenance(keep)).toBe(keep);
    expect(scrubProvenance({ origin: 'blender:render', path: 'D:/' })).toEqual({ origin: 'blender:render' });
  });

  it('scrubs blendFile, asset and component provenance on import, idempotently', () => {
    const project = sampleProject();
    const raw = clone(toIr(project)) as any;
    raw.provenance = { source: 'blender', exportedAt: NOW.toISOString(), blendFile: 'C:\\Users\\me\\Documents\\scene.blend' };
    raw.assets[0].provenance = { origin: 'blender:render', confidence: 'unknown', path: 'C:\\Users\\me\\Documents\\scene.blend' };
    raw.components = [{ id: 'cmp_x', name: 'X', root: irWidgetToIr(w('cx', 'rect', 0, 0, 4, 4)), provenance: { origin: 'user', confidence: 'unknown', path: '/home/me/x.json' } }];
    const ir = parseIr(raw);
    expect(ir.provenance.blendFile).toBe('scene.blend');
    const plan = planIrImport(ir, project);
    const store = new ProjectStore(project);
    store.apply(mergeCommands(plan.commands, 'Import from Blender'));
    const after = store.project;
    expect(after.assets[ir.assets[0]!.id]!.provenance).toMatchObject({ origin: 'blender:render', path: 'scene.blend' });
    expect(after.components.cmp_x!.provenance).toMatchObject({ path: 'x.json' });
    expect(JSON.stringify(after)).not.toMatch(/Users|home[\\/]me/);
    expect(planIrImport(ir, after).commands).toEqual([]);
  });
});

/** Minimal IR widget for a project widget (top level, z 0). */
function irWidgetToIr(x: Widget): IrWidget {
  return { id: x.id, type: x.type, name: x.name, rect: { x: x.x, y: x.y, w: x.w, h: x.h }, z: 0, visible: true, locked: false, props: { ...x.props }, bindings: {} };
}

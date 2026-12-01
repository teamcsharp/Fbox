import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { ProjectStore, type ChangeEvent, type Command } from '@fm1box/project-model';
import { fail, ToolRegistry, type HostServices, type ToolResult } from '@fm1box/tools';
import { hashFrame, renderTransitionFrame, rgb565ToRgba, solidFrame, testPatternFrame } from './motion';
import { registerMotionTools } from './node';
import { decodePng, encodePng, rgbaToRgb565 } from './node-png';
import { makeProject } from './test-helpers';

const dir = mkdtempSync(join(tmpdir(), 'fm1box-motion-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** A real ProjectStore behind a minimal HostServices; everything unrelated fails loudly if touched. */
function fakeHost(store: ProjectStore | null): HostServices {
  const unused = (name: string) => (): never => { throw new Error(`${name} is not expected to be used by motion tools`); };
  return {
    getStore: () => store,
    requireStore: () => store ?? fail('no_project', 'No project is open.'),
    requireProject: () => (store ?? fail('no_project', 'No project is open.')).project,
    requireProjectDir: () => dir,
    resolveInProject: (rel: string) => {
      const abs = resolve(dir, rel);
      if (abs !== dir && !abs.startsWith(dir + sep)) fail('path_outside_project', `"${rel}" is outside the project.`);
      return abs;
    },
    apply: (command: Command, ctx): ChangeEvent => {
      if (!store) return fail('no_project', 'No project is open.');
      try {
        return store.apply(command, { source: typeof ctx === 'string' ? ctx : ctx?.source === 'agent' ? 'agent' : 'user' });
      } catch (err) {
        return fail('invalid_change', (err as Error).message);
      }
    },
    userDataDir: dir,
    cacheDir: unused('cacheDir'),
    resourcesDir: dir,
    fetch: unused('fetch'),
    isOffline: () => true,
    callRenderer: unused('callRenderer'),
    emit: () => undefined,
    log: () => undefined,
  };
}

let store: ProjectStore;
let registry: ToolRegistry;
const call = async <T = any>(name: string, input: unknown = {}, source: 'user' | 'agent' = 'agent'): Promise<T> => {
  const r: ToolResult<T> = await registry.invoke<T>(name, input, { source });
  if (!r.ok) throw Object.assign(new Error(`${name}: ${r.error.code}: ${r.error.message}`), { error: r.error });
  return r.data;
};
const callErr = async (name: string, input: unknown = {}): Promise<{ code: string; message: string; hint?: string; details?: unknown }> => {
  const r = await registry.invoke(name, input, { source: 'agent' });
  if (r.ok) throw new Error(`${name} unexpectedly succeeded: ${JSON.stringify(r.data)}`);
  return r.error;
};

beforeEach(() => {
  store = new ProjectStore(makeProject());
  registry = new ToolRegistry();
  registerMotionTools(registry, fakeHost(store));
});

describe('tool registration', () => {
  it('registers the flow and motion families with schemas and permissions', () => {
    const names = registry.list().map((t) => t.name);
    expect(names).toEqual([
      'flow.addTransition', 'flow.emitC', 'flow.get', 'flow.removeTransition', 'flow.setInitial', 'flow.setVariable', 'flow.simulate',
      'flow.updateTransition', 'flow.validate', 'motion.cost', 'motion.create', 'motion.list', 'motion.remove', 'motion.renderFrames', 'motion.update',
    ]);
    for (const t of registry.list()) {
      expect(t.inputSchema).toMatchObject({ type: 'object' });
      expect(t.description.length).toBeGreaterThan(20);
      const writes = !t.readOnly;
      expect([t.name, t.permissions.includes('project.write')]).toEqual([t.name, writes]);
    }
  });

  it('fails cleanly without an open project', async () => {
    const r = new ToolRegistry();
    registerMotionTools(r, fakeHost(null));
    const res = await r.invoke('flow.get', {}, { source: 'agent' });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe('no_project');
  });
});

describe('flow tools', () => {
  it('flow.get returns a compact summary', async () => {
    const g = await call('flow.get');
    expect(g).toEqual({
      initial: 'home',
      screens: [{ id: 'home', name: 'Home', kind: 'screen' }, { id: 'menu', name: 'Menu', kind: 'menu' }, { id: 'edit', name: 'Edit', kind: 'screen' }, { id: 'about', name: 'About', kind: 'dialog' }],
      transitions: [
        { id: 'e_home_menu', from: 'home', to: 'menu', trigger: 'HOME', motionId: 'm_slide' },
        { id: 'e_menu_edit', from: 'menu', to: 'edit', trigger: 'EDIT', condition: 'mode == 1', motionId: 'm_fade' },
        { id: 'e_menu_home', from: 'menu', to: 'home', trigger: 'HOME' },
        { id: 'e_edit_home', from: 'edit', to: 'home', trigger: 'HOME' },
      ],
      variables: [{ name: 'mode', initial: 0 }, { name: 'shift', initial: 0 }],
      problems: { errors: 0, warnings: 1 },
    });
    expect((await call('flow.get', { screenId: 'edit' })).transitions.map((t: any) => t.id)).toEqual(['e_menu_edit', 'e_edit_home']);
    expect((await callErr('flow.get', { screenId: 'ghost' })).code).toBe('not_found');
    expect(JSON.stringify(g).length).toBeLessThan(900);
  });

  it('adds, updates and removes transitions through the store, each as one undoable step', async () => {
    const before = store.project;
    const added = await call('flow.addTransition', {
      from: 'home', to: 'about', trigger: { type: 'button', ref: 'button.SAVE', event: 'long', modifier: 'button.EDIT' }, condition: ' shift == 0 ', motionId: 'm_fade', id: 'e_new',
    });
    expect(added).toEqual({ edgeId: 'e_new', transition: { id: 'e_new', from: 'home', to: 'about', trigger: 'EDIT+SAVE long', condition: 'shift == 0', motionId: 'm_fade' } });
    expect(store.project.flow.edges.at(-1)).toEqual({ id: 'e_new', from: 'home', to: 'about', trigger: { type: 'button', ref: 'button.SAVE', event: 'long', modifier: 'button.EDIT' }, condition: 'shift == 0', motionId: 'm_fade' });
    expect(store.history().at(-1)).toMatchObject({ label: 'Add transition', source: 'agent' });

    const upd = await call('flow.updateTransition', { edgeId: 'e_new', to: 'edit', condition: null, motionId: null, trigger: { type: 'timer', event: '1500' } }, 'user');
    expect(upd.transition).toEqual({ id: 'e_new', from: 'home', to: 'edit', trigger: 'after 1500 ms' });
    expect(store.project.flow.edges.at(-1)).toEqual({ id: 'e_new', from: 'home', to: 'edit', trigger: { type: 'timer', ref: '', event: '1500' } });
    expect(store.history().at(-1)).toMatchObject({ label: 'Edit transition', source: 'user' });

    expect(await call('flow.removeTransition', { edgeId: 'e_new' })).toEqual({ removed: 'e_new', transitions: 4 });
    expect(store.history()).toHaveLength(3);
    store.undo(); store.undo(); store.undo();
    expect(store.project.flow).toEqual(before.flow);
    expect(store.canUndo).toBe(false);
    store.redo(); store.redo(); store.redo();
    expect(store.project.flow.edges).toHaveLength(4);
  });

  it('generates ids and reports validation findings caused by the new transition', async () => {
    const dup = await call('flow.addTransition', { from: 'home', to: 'about', trigger: { type: 'button', ref: 'button.HOME' } });
    expect(dup.edgeId).toMatch(/^edge_/);
    expect(dup.findings).toEqual([expect.objectContaining({ severity: 'error', code: 'ambiguous_trigger', edgeId: dup.edgeId })]);
  });

  it('rejects transitions that could never work, with actionable errors and no change', async () => {
    const rev = store.revision;
    const cases: [unknown, string, RegExp][] = [
      [{ from: 'ghost', to: 'menu', trigger: { type: 'boot' } }, 'not_found', /Source screen "ghost"/],
      [{ from: 'home', to: 'ghost', trigger: { type: 'boot' } }, 'not_found', /Target screen "ghost"/],
      [{ from: 'home', to: 'menu', trigger: { type: 'button', ref: 'button.TURBO' } }, 'unknown_control', /no control "button\.TURBO"/],
      [{ from: 'home', to: 'menu', trigger: { type: 'encoder', ref: 'button.SAVE', event: 'cw' } }, 'unknown_control', /is a button/],
      [{ from: 'home', to: 'menu', trigger: { type: 'button', ref: 'button.SAVE', modifier: 'encoder.0' } }, 'unknown_control', /Modifier/],
      [{ from: 'home', to: 'menu', trigger: { type: 'button', ref: 'button.SAVE', event: 'smash' } }, 'invalid_trigger', /press, release, long, double/],
      [{ from: 'home', to: 'menu', trigger: { type: 'timer', event: 'soon' } }, 'invalid_trigger', /milliseconds/],
      [{ from: 'home', to: 'menu', trigger: { type: 'state', ref: 'tempo' } }, 'unknown_variable', /flow\.setVariable|not declared/],
      [{ from: 'home', to: 'menu', trigger: { type: 'boot' }, condition: 'mode = 1' }, 'invalid_condition', /character 6/],
      [{ from: 'home', to: 'menu', trigger: { type: 'boot' }, condition: 'speed > 1' }, 'unknown_variable', /speed/],
      [{ from: 'home', to: 'menu', trigger: { type: 'boot' }, motionId: 'ghost' }, 'not_found', /Motion "ghost"/],
      [{ from: 'home', to: 'menu', trigger: { type: 'boot' }, id: 'e_home_menu' }, 'duplicate_id', /already exists/],
      [{ from: 'home', trigger: { type: 'boot' } }, 'invalid_input', /to/],
    ];
    for (const [input, code, re] of cases) {
      const e = await callErr('flow.addTransition', input);
      expect([input, e.code]).toEqual([input, code]);
      expect(`${e.message} ${e.hint ?? ''}`).toMatch(re);
    }
    expect((await callErr('flow.addTransition', { from: 'home', to: 'menu', trigger: { type: 'button', ref: 'button.TURBO' } })).hint).toContain('button.HOME');
    expect((await callErr('flow.updateTransition', { edgeId: 'ghost', to: 'menu' })).code).toBe('not_found');
    expect((await callErr('flow.updateTransition', { edgeId: 'e_home_menu' })).code).toBe('invalid_input');
    expect((await callErr('flow.removeTransition', { edgeId: 'ghost' })).hint).toContain('e_home_menu');
    expect(store.revision).toBe(rev);
    expect(store.canUndo).toBe(false);
  });

  it('sets the start screen and manages state variables', async () => {
    expect(await call('flow.setInitial', { screenId: 'menu' })).toEqual({ initial: 'menu' });
    expect(store.project.flow.initial).toBe('menu');
    expect((await callErr('flow.setInitial', { screenId: 'ghost' })).code).toBe('not_found');

    expect(await call('flow.setVariable', { name: 'tempo', initial: 120 })).toEqual({ variables: [{ name: 'mode', initial: 0 }, { name: 'shift', initial: 0 }, { name: 'tempo', initial: 120 }], added: 'tempo' });
    expect((await call('flow.setVariable', { name: 'tempo', initial: 90 })).updated).toBe('tempo');
    expect(store.project.flow.variables[2]).toEqual({ name: 'tempo', initial: 90 });
    expect((await callErr('flow.setVariable', { name: '9lives' })).code).toBe('invalid_input');
    expect((await callErr('flow.setVariable', { name: '_value' })).code).toBe('invalid_input');
    expect((await callErr('flow.setVariable', { name: 'tempo', initial: 1.5 })).code).toBe('invalid_input');
    const inUse = await callErr('flow.setVariable', { name: 'mode', remove: true });
    expect(inUse.code).toBe('in_use');
    expect(inUse.message).toContain('e_menu_edit');
    expect((await call('flow.setVariable', { name: 'tempo', remove: true })).removed).toBe('tempo');
    expect((await callErr('flow.setVariable', { name: 'tempo', remove: true })).code).toBe('not_found');
    // setInitial + add + update + remove = 4 undo steps back to the fixture
    for (let i = 0; i < 4; i++) store.undo();
    expect(store.project.flow).toEqual(makeProject().flow);
    expect(store.canUndo).toBe(false);
  });

  it('flow.validate lists findings and motion problems', async () => {
    expect(await call('flow.validate')).toMatchObject({ ok: true, errors: 0, warnings: 1, findings: [{ severity: 'warning', code: 'unreachable_screen', screenId: 'about' }], motionProblems: [] });
    await call('motion.update', { motionId: 'm_slide', tracks: [{ target: 'to', property: 'w', keyframes: [{ t: 0, value: 0 }, { t: 200, value: 240 }] }] });
    await call('flow.addTransition', { from: 'home', to: 'about', trigger: { type: 'button', ref: 'button.HOME' }, id: 'dup' });
    const v = await call('flow.validate', { limit: 1 });
    expect(v).toMatchObject({ ok: false, errors: 1 });
    expect(v.findings).toHaveLength(1);
    expect(v.motionProblems).toContainEqual(expect.objectContaining({ motionId: 'm_slide', severity: 'error', code: 'layer_scale_unsupported' }));
  });

  it('flow.simulate runs an event script and returns the visited screens and transitions', async () => {
    const r = await call('flow.simulate', {
      events: [
        { type: 'button', control: 'button.HOME', action: 'press' }, { type: 'button', control: 'button.HOME', action: 'release' },
        { type: 'tick', ms: 250 }, { type: 'button', control: 'button.EDIT' }, { type: 'state', name: 'mode', value: 1 },
        { type: 'button', control: 'button.EDIT', action: 'release' }, { type: 'button', control: 'button.EDIT' }, { type: 'tick', ms: 100 },
        { type: 'midi', kind: 'cc', controller: 1, value: 64 },
      ],
    });
    expect(r.start).toBe('home');
    expect(r.visited).toEqual(['home', 'menu', 'edit']);
    expect(r.final).toEqual({ screen: 'edit', timeMs: 350, variables: { mode: 1, shift: 0 }, transition: { edgeId: 'e_menu_edit', from: 'menu', to: 'edit', motionId: 'm_fade', startMs: 250, durationMs: 300 } });
    expect(r.trace[0]).toEqual({ t: 0, event: 'button.HOME press', outcome: 'navigated', screen: 'menu', fired: ['e_home_menu: home -> menu (m_slide, 200 ms)'], transition: { from: 'home', to: 'menu', motionId: 'm_slide', startMs: 0, durationMs: 200 } });
    expect(r.trace.map((s: any) => `${s.t} ${s.event} ${s.outcome}`)).toEqual([
      '0 button.HOME press navigated', '0 button.HOME release no_match', '200 transition end completed', '250 button.EDIT press no_match',
      '250 mode = 1 no_match', '250 button.EDIT release no_match', '250 button.EDIT press navigated', '350 midi cc 1 = 64 no_match',
    ]);
    expect(r.trace[4].vars).toEqual({ mode: 1 });
    expect((await call('flow.simulate', { events: [{ type: 'tick', ms: 10 }, { type: 'boot' }], limit: 1 })).truncated).toBeUndefined();
    const many = await call('flow.simulate', { events: Array.from({ length: 6 }, () => ({ type: 'boot' })), limit: 2 });
    expect(many.trace).toHaveLength(2);
    expect(many.truncated).toBe(4);
    expect((await callErr('flow.simulate', { events: [{ type: 'midi', kind: 'cc', value: 3 }] })).message).toMatch(/needs "controller"/);
    expect((await callErr('flow.simulate', { events: [{ type: 'jump' }] })).code).toBe('invalid_input');
    expect(store.canUndo).toBe(false); // read-only
  });

  it('flow.emitC previews generated tables and refuses an invalid flow', async () => {
    const r = await call('flow.emitC', { limit: 12 });
    expect(r.stats).toMatchObject({ states: 4, edges: 4, motions: 2, guardEncoding: 'bytecode', cEquivalence: 'host-tested', targetVerified: false, confidence: 'inferred' });
    expect(r.files.map((f: any) => f.path)).toEqual(['fm1box_flow_tables.h', 'fm1box_flow_tables.c', 'fm1box_flow.h', 'fm1box_flow.c']);
    expect(r.preview.file).toBe('fm1box_flow_tables.c');
    expect(r.preview.text.split('\n')).toHaveLength(12);
    expect(r.preview.text).toContain('#include "fm1box_flow_tables.h"');
    const h = await call('flow.emitC', { file: 'fm1box_flow_tables.h', limit: 400 });
    expect(h.preview.text).toContain('#define FM1BOX_STATE_HOME 0');
    expect((await call('flow.emitC', { file: 'fm1box_flow.c', offset: 5, limit: 3 })).preview).toMatchObject({ offset: 5 });
    await call('flow.updateTransition', { edgeId: 'e_home_menu', motionId: null });
    await call('motion.remove', { motionId: 'm_slide' });
    await call('flow.addTransition', { from: 'home', to: 'about', trigger: { type: 'button', ref: 'button.HOME' }, id: 'dup' });
    const bad = await callErr('flow.emitC');
    expect(bad.code).toBe('flow_invalid');
    expect(bad.hint).toContain('flow.validate');
    expect(bad.details).toEqual([expect.objectContaining({ code: 'ambiguous_trigger' })]);
  });
});

describe('motion tools', () => {
  it('lists motions with usage and estimated cost class', async () => {
    expect(await call('motion.list')).toEqual({
      motions: [
        { id: 'm_slide', name: 'm_slide', kind: 'slide', direction: 'left', durationMs: 200, easing: 'linear', tracks: 0, usedBy: ['e_home_menu'], cost: 'ok' },
        { id: 'm_fade', name: 'm_fade', kind: 'fade', durationMs: 300, easing: 'linear', tracks: 0, usedBy: ['e_menu_edit'], cost: 'expensive' },
      ],
    });
  });

  it('creates a preset motion, optionally assigning it to a transition in one undo step', async () => {
    const created = await call('motion.create', { preset: 'wipe', direction: 'up', durationMs: 250, id: 'm_wipe', assignToEdgeId: 'e_menu_home' });
    expect(created).toMatchObject({ motionId: 'm_wipe', name: 'wipe up', assignedTo: 'e_menu_home', cost: { classification: 'ok', confidence: 'inferred', extraRamBytes: 0 } });
    expect(store.project.motions.m_wipe).toEqual({ id: 'm_wipe', name: 'wipe up', kind: 'wipe', direction: 'up', durationMs: 250, easing: 'easeInOut', tracks: [] });
    expect(store.project.flow.edges[2]!.motionId).toBe('m_wipe');
    store.undo();
    expect(store.project.motions.m_wipe).toBeUndefined();
    expect(store.project.flow.edges[2]!.motionId).toBeUndefined();
    expect(store.canUndo).toBe(false);
    const auto = await call('motion.create', { preset: 'fade' });
    expect(auto.motionId).toMatch(/^motion_/);
    expect(auto.cost).toMatchObject({ classification: 'expensive', alternative: { kind: 'wipe' } });
    expect((await callErr('motion.create', { preset: 'slide', id: 'm_slide' })).code).toBe('duplicate_id');
    expect((await callErr('motion.create', { preset: 'sprite', spriteAssetId: 'ghost' })).code).toBe('not_found');
    expect((await callErr('motion.create', { preset: 'slide', assignToEdgeId: 'ghost' })).code).toBe('not_found');
    expect((await callErr('motion.create', { preset: 'zoom' })).code).toBe('invalid_input');
    expect((await call('motion.create', { preset: 'sprite', id: 'm_sp' })).cost.classification).toBe('unsupported');
  });

  it('updates motions: timing, preset, explicit tracks, expansion — and reports findings', async () => {
    const u = await call('motion.update', { motionId: 'm_slide', durationMs: 400, easing: 'bounce', name: 'Slide in' });
    expect(u).toMatchObject({ motionId: 'm_slide', kind: 'slide', durationMs: 400, tracks: 0 });
    expect(store.project.motions.m_slide).toMatchObject({ name: 'Slide in', durationMs: 400, easing: 'bounce' });
    const expanded = await call('motion.update', { motionId: 'm_slide', expandPreset: true });
    expect(expanded).toMatchObject({ kind: 'custom', tracks: 1 });
    expect(store.project.motions.m_slide!.tracks).toEqual([{ target: 'to', property: 'x', keyframes: [{ t: 0, value: 240, easing: 'bounce' }, { t: 400, value: 0, easing: 'linear' }] }]);
    await call('motion.update', { motionId: 'm_slide', durationMs: 200 });
    expect(store.project.motions.m_slide!.tracks[0]!.keyframes.map((k) => k.t)).toEqual([0, 200]); // keyframes rescaled
    await call('motion.update', { motionId: 'm_slide', durationMs: 100, rescaleKeyframes: false });
    expect(store.project.motions.m_slide!.tracks[0]!.keyframes.map((k) => k.t)).toEqual([0, 100]); // clamped
    const preset = await call('motion.update', { motionId: 'm_slide', kind: 'scroll', direction: 'down' });
    expect(preset).toMatchObject({ kind: 'scroll', tracks: 0 });
    expect(store.project.motions.m_slide).toMatchObject({ kind: 'scroll', direction: 'down', tracks: [] });
    const custom = await call('motion.update', { motionId: 'm_fade', tracks: [{ target: 'to', property: 'opacity', keyframes: [{ t: 0, value: 0 }, { t: 300, value: 1 }] }] });
    expect(custom.kind).toBe('custom');
    expect(custom.findings.map((f: any) => f.code)).toEqual(['opacity_looks_normalised', 'end_state_mismatch']);
    expect((await callErr('motion.update', { motionId: 'm_fade' })).code).toBe('invalid_input');
    expect((await callErr('motion.update', { motionId: 'ghost', name: 'x' })).code).toBe('not_found');
    expect((await callErr('motion.update', { motionId: 'm_fade', durationMs: 999999 })).code).toBe('invalid_input');
    const steps = store.history().length;
    for (let i = 0; i < steps; i++) store.undo();
    expect(store.project.motions).toEqual(makeProject().motions);
  });

  it('removes motions, refusing while in use unless detaching', async () => {
    const inUse = await callErr('motion.remove', { motionId: 'm_slide' });
    expect(inUse.code).toBe('in_use');
    expect(inUse.hint).toContain('detach: true');
    expect(await call('motion.remove', { motionId: 'm_slide', detach: true })).toEqual({ removed: 'm_slide', detachedFrom: ['e_home_menu'] });
    expect(store.project.motions.m_slide).toBeUndefined();
    expect(store.project.flow.edges[0]!.motionId).toBeUndefined();
    store.undo();
    expect(store.project.motions.m_slide).toBeDefined();
    expect(store.project.flow.edges[0]!.motionId).toBe('m_slide');
    expect(store.project).toEqual({ ...makeProject(), modifiedAt: store.project.modifiedAt });
  });

  it('motion.cost returns labelled estimates', async () => {
    const all = await call('motion.cost');
    expect(all.costs.map((c: any) => [c.motionId, c.classification, c.confidence])).toEqual([['m_slide', 'ok', 'inferred'], ['m_fade', 'expensive', 'inferred']]);
    const fade = await call('motion.cost', { motionId: 'm_fade' });
    expect(fade).toMatchObject({
      motionId: 'm_fade', classification: 'expensive', frames: 9, redrawHz: 30, extraRamBytes: 7680, twoFullFramesBytes: 230400, confidence: 'inferred',
      alternative: { kind: 'wipe', direction: 'down' }, peak: { pixels: 57600, blendOps: 57600 },
    });
    expect(fade.assumptions.join(' ')).toMatch(/redraw rate 30 fps/);
    expect((await call('motion.cost', { motionId: 'm_fade', redrawHz: 60 })).frames).toBe(18);
    expect((await callErr('motion.cost', { motionId: 'ghost' })).code).toBe('not_found');
  });

  it('motion.renderFrames writes a contact sheet or frames into reports/ that match the reference compositor', async () => {
    const r = await call('motion.renderFrames', { motionId: 'm_slide', from: { color: '#ff0000' }, to: { pattern: 2 }, frames: 3 });
    expect(r).toMatchObject({ files: ['reports/motion/m_slide.png'], width: 240, height: 240, durationMs: 200, times: [0, 100, 200], cost: 'ok' });
    const from = solidFrame(0xf800, 240, 240);
    const to = testPatternFrame(2, 240, 240);
    const motion = store.project.motions.m_slide!;
    expect(r.hashes).toEqual([0, 100, 200].map((tMs) => hashFrame(renderTransitionFrame({ from, to, motion, tMs, width: 240, height: 240 }))));
    const sheet = decodePng(readFileSync(join(dir, 'reports/motion/m_slide.png')));
    expect([sheet.width, sheet.height]).toEqual([3 * 240 + 4 * 4, 240 + 8]);
    // first tile is the solid red "from" frame; the last tile is the "to" pattern
    expect([...sheet.rgba.subarray((4 * sheet.width + 4) * 4, (4 * sheet.width + 4) * 4 + 4)]).toEqual([255, 0, 0, 255]);
    const lastTile = new Uint8Array(240 * 240 * 4);
    for (let y = 0; y < 240; y++) lastTile.set(sheet.rgba.subarray(((4 + y) * sheet.width + 4 + 2 * 244) * 4, ((4 + y) * sheet.width + 4 + 2 * 244 + 240) * 4), y * 240 * 4);
    expect(hashFrame(rgbaToRgb565(lastTile, 240 * 240))).toBe(hashFrame(to));

    const frames = await call('motion.renderFrames', { motionId: 'm_fade', output: 'frames', times: [0, 150, 9999], name: 'fade-check' });
    expect(frames.files).toEqual(['reports/motion/fade-check/frame-00-0ms.png', 'reports/motion/fade-check/frame-01-150ms.png', 'reports/motion/fade-check/frame-02-300ms.png']);
    for (const f of frames.files) expect(existsSync(join(dir, f))).toBe(true);
    const mid = decodePng(readFileSync(join(dir, frames.files[1])));
    expect(hashFrame(rgbaToRgb565(mid.rgba, 240 * 240))).toBe(frames.hashes[1]);
    expect(store.canUndo).toBe(false); // writes files, not the project document
  });

  it('motion.renderFrames reads PNG and raw RGB565 inputs and rejects bad ones', async () => {
    const pattern = testPatternFrame(5, 240, 240);
    const rgba = new Uint8Array(240 * 240 * 4);
    rgb565ToRgba(pattern, rgba);
    writeFileSync(join(dir, 'a.png'), encodePng(240, 240, rgba));
    const raw = Buffer.alloc(240 * 240 * 2);
    pattern.forEach((c, i) => raw.writeUInt16LE(c, i * 2));
    writeFileSync(join(dir, 'b.rgb565'), raw);
    const be = Buffer.alloc(240 * 240 * 2);
    pattern.forEach((c, i) => be.writeUInt16BE(c, i * 2));
    writeFileSync(join(dir, 'c.bin'), be);
    writeFileSync(join(dir, 'small.png'), encodePng(8, 8, new Uint8Array(8 * 8 * 4)));
    writeFileSync(join(dir, 'junk.png'), Buffer.from('not a png'));
    const viaPng = await call('motion.renderFrames', { motionId: 'm_slide', from: { path: 'a.png' }, to: { path: 'b.rgb565' }, frames: 2, name: 'io' });
    const viaBe = await call('motion.renderFrames', { motionId: 'm_slide', from: { path: 'c.bin', format: 'rgb565be' }, to: { path: 'a.png' }, frames: 2, name: 'io2' });
    // RGB565 -> PNG -> RGB565 is lossless, so all three inputs are the same image
    expect(viaPng.hashes).toEqual([hashFrame(pattern), hashFrame(pattern)]);
    expect(viaBe.hashes).toEqual(viaPng.hashes);
    expect((await callErr('motion.renderFrames', { motionId: 'm_slide', from: { path: 'small.png' } })).code).toBe('size_mismatch');
    expect((await callErr('motion.renderFrames', { motionId: 'm_slide', from: { path: 'junk.png' } })).code).toBe('unreadable_image');
    expect((await callErr('motion.renderFrames', { motionId: 'm_slide', from: { path: 'missing.png' } })).code).toBe('not_found');
    expect((await callErr('motion.renderFrames', { motionId: 'm_slide', from: { path: 'a.png', format: 'rgb565le' } })).code).toBe('size_mismatch');
    expect((await callErr('motion.renderFrames', { motionId: 'm_slide', from: { path: '../outside.png' } })).code).toBe('path_outside_project');
    expect((await callErr('motion.renderFrames', { motionId: 'm_slide', from: { color: 'red' } })).code).toBe('invalid_input');
    expect((await callErr('motion.renderFrames', { motionId: 'ghost' })).code).toBe('not_found');
    expect((await callErr('motion.renderFrames', { motionId: 'm_slide', name: '../x' })).code).toBe('invalid_input');
  });

  it('motion.renderFrames refuses what test images cannot show', async () => {
    await call('motion.update', { motionId: 'm_slide', tracks: [{ target: 'w_title', property: 'x', keyframes: [{ t: 0, value: 0 }, { t: 200, value: 40 }] }] });
    const widget = await callErr('motion.renderFrames', { motionId: 'm_slide' });
    expect(widget.code).toBe('needs_screen_renderer');
    expect((await call('motion.renderFrames', { motionId: 'm_slide', ignoreWidgetTracks: true, frames: 2, name: 'w' })).files).toEqual(['reports/motion/w.png']);
    await call('motion.create', { preset: 'sprite', id: 'm_sp' });
    expect((await callErr('motion.renderFrames', { motionId: 'm_sp' })).code).toBe('motion_unsupported');
  });
});

describe('PNG codec used by the tools', () => {
  it('round-trips RGB and decodes the colour types and filters it claims to support', () => {
    const w = 5, h = 3;
    const rgba = new Uint8Array(w * h * 4);
    for (let i = 0; i < w * h; i++) rgba.set([i * 16, 255 - i * 9, (i * 37) & 255, 255], i * 4);
    const round = decodePng(encodePng(w, h, rgba));
    expect([round.width, round.height]).toEqual([w, h]);
    expect([...round.rgba]).toEqual([...rgba]);
    // 2x2 RGBA, filter type 1 (Sub) on row 0 and 2 (Up) on row 1, from zlib directly
    const zlib = require('node:zlib') as typeof import('node:zlib');
    const row0 = [1, 10, 20, 30, 255, 5, 5, 5, 0]; // Sub: second pixel = first + delta
    const row1 = [2, 1, 1, 1, 0, 1, 1, 1, 0]; // Up: previous row + delta
    const chunk = (type: string, data: Buffer): Buffer => {
      const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
      const body = Buffer.concat([Buffer.from(type), data]);
      const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(body) >>> 0);
      return Buffer.concat([len, body, crc]);
    };
    const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(2, 0); ihdr.writeUInt32BE(2, 4); ihdr[8] = 8; ihdr[9] = 6;
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(Buffer.from([...row0, ...row1]))), chunk('IEND', Buffer.alloc(0))]);
    expect([...decodePng(png).rgba]).toEqual([10, 20, 30, 255, 15, 25, 35, 255, 11, 21, 31, 255, 16, 26, 36, 255]);
    ihdr[12] = 1;
    const interlaced = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(Buffer.from([...row0, ...row1]))), chunk('IEND', Buffer.alloc(0))]);
    expect(() => decodePng(interlaced)).toThrow(/interlaced/);
    expect(() => decodePng(Buffer.from('nope'))).toThrow(/not a PNG/);
    expect(() => encodePng(4, 4, new Uint8Array(3))).toThrow(/too small/);
  });
});

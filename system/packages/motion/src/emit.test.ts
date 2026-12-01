import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { EASING_IDS, Q15_ONE } from './easing';
import {
  buildFlowTables, cIdentifiers, cString, emitFlowC, estimateRuntimeRamBytes, FlowEmitError, NONE16, NONE8, parseFlowTablesC,
  renderFlowTablesC, type FlowTables,
} from './emit';
import { createFlowRuntime } from './flow';
import { GUARD_MAX_STACK, GUARD_OP, runGuardBytecode } from './guard';
import { LAYER_TARGETS, MOTION_PROPERTIES } from './motion';
import { FM1BOX_FLOW_C, FM1BOX_FLOW_H } from './native-runtime';
import { edge, makeProject, motion } from './test-helpers';

/** A flow that exercises every table: all trigger types, modifiers, guards, actions, widgets, a sprite. */
function richProject() {
  return makeProject((p) => {
    p.flow.variables.push({ name: 'ui.page', initial: -3 });
    p.assets.spark = { id: 'spark', name: 'spark', kind: 'sprite', path: 'assets/spark.bin', bytes: 0, width: 32, height: 24, frames: 4 };
    p.motions.m_sprite = motion('m_sprite', { kind: 'sprite', spriteAssetId: 'spark', durationMs: 240 });
    p.motions.m_custom = motion('m_custom', {
      kind: 'custom', durationMs: 150,
      tracks: [
        { target: 'to', property: 'y', keyframes: [{ t: 0, value: -240, easing: 'bounce' }, { t: 150, value: 0, easing: 'linear' }] },
        { target: 'w_title', property: 'opacity', keyframes: [{ t: 0, value: 0, easing: 'easeIn' }, { t: 75, value: 128, easing: 'step' }, { t: 150, value: 255, easing: 'linear' }] },
      ],
    });
    p.motions.m_unused = motion('m_unused', { kind: 'wipe' });
    p.flow.edges.push(
      edge('e_about', 'home', 'about', { type: 'button', ref: 'button.SAVE', event: 'long', modifier: 'button.EDIT' }, { motionId: 'm_sprite' }),
      edge('e_about_home', 'about', 'home', { type: 'timer', ref: 'idle', event: '5000' }, { motionId: 'm_custom' }),
      edge('e_enc', 'home', 'edit', { type: 'encoder', ref: 'encoder.0', event: 'ccw' }, { condition: '_value >= 2 && ui.page != -200000' }),
      edge('e_note', 'home', 'menu', { type: 'midi', ref: 'note', event: 'off' }),
      edge('e_cc', 'home', 'menu', { type: 'midi', ref: 'cc:74' }, { condition: 'mode == 1' }), // same guard bytes as e_menu_edit
      edge('e_state', 'edit', 'menu', { type: 'state', ref: 'shift' }),
      edge('e_boot', 'home', 'menu', { type: 'boot' }, { condition: 'mode == 7' }),
      edge('e_timer', 'edit', 'home', { type: 'timer', event: '90000' }),
    );
    p.controlMap.push(
      { id: 'c1', controlId: 'button.PLAY', event: 'press', scope: '*', action: { type: 'state.set', ref: 'mode', value: -5 } },
      { id: 'c2', controlId: 'encoder.6', event: 'cw', modifier: 'button.REC', scope: 'menu', action: { type: 'navigate', ref: 'about' } },
      { id: 'c3', controlId: 'button.PLAY', event: 'press', scope: '*', action: { type: 'param.set', ref: 'x', value: 1 } },
    );
  });
}

describe('flow tables', () => {
  it('compiles states, sorted edges, guards, actions and motion tracks', () => {
    const t = buildFlowTables(richProject());
    expect(t.display).toEqual({ width: 240, height: 240 });
    expect(t.initial).toBe(0);
    expect(t.states.map((s) => [s.id, s.kind, s.firstEdge, s.edgeCount])).toEqual([['home', 0, 0, 6], ['menu', 1, 6, 2], ['edit', 0, 8, 3], ['about', 2, 11, 1]]);
    expect(t.edges.map((e) => e.id)).toEqual([
      'e_home_menu', 'e_about', 'e_enc', 'e_note', 'e_cc', 'e_boot', 'e_menu_edit', 'e_menu_home', 'e_edit_home', 'e_state', 'e_timer', 'e_about_home',
    ]);
    expect(t.variables).toEqual([{ name: '_value', initial: 0 }, { name: 'mode', initial: 0 }, { name: 'shift', initial: 0 }, { name: 'ui.page', initial: -3 }]);
    const home = t.controls.indexOf('button.HOME');
    const byId = (id: string) => t.edges.find((e) => e.id === id)!;
    expect(byId('e_home_menu')).toMatchObject({ to: 1, trigType: 0, trigEvent: 0, ref: home, modifier: NONE8, guard: NONE16, motion: 0, param: 0, flags: 0 });
    expect(byId('e_about')).toMatchObject({ to: 3, trigType: 0, trigEvent: 2, ref: t.controls.indexOf('button.SAVE'), modifier: t.controls.indexOf('button.EDIT'), motion: 2 });
    expect(byId('e_enc')).toMatchObject({ trigType: 1, trigEvent: 1, ref: t.controls.indexOf('encoder.0') });
    expect(byId('e_note')).toMatchObject({ trigType: 2, trigEvent: 1, ref: NONE16 });
    expect(byId('e_cc')).toMatchObject({ trigType: 2, trigEvent: 2, ref: 74 });
    expect(byId('e_state')).toMatchObject({ trigType: 4, ref: 2 });
    expect(byId('e_boot')).toMatchObject({ trigType: 5 });
    expect(byId('e_timer')).toMatchObject({ trigType: 3, param: 90000, flags: 0 });
    expect(byId('e_about_home')).toMatchObject({ trigType: 3, param: 5000, flags: 1, motion: 3 });
    // identical conditions share one bytecode sequence
    expect(byId('e_cc').guard).toBe(byId('e_menu_edit').guard);
    expect(t.guards.slice(byId('e_cc').guard, byId('e_cc').guard + 6)).toEqual([GUARD_OP.LOAD, 1, GUARD_OP.PUSH8, 1, GUARD_OP.EQ, GUARD_OP.END]);
    expect(t.actions).toEqual([
      { scope: NONE8, trigType: 0, trigEvent: 0, modifier: NONE8, ref: t.controls.indexOf('button.PLAY'), kind: 0, target: 1, value: -5 },
      { scope: 1, trigType: 1, trigEvent: 0, modifier: t.controls.indexOf('button.REC'), ref: t.controls.indexOf('encoder.6'), kind: 1, target: 3, value: 0 },
    ]);
    // only referenced motions, in first-use order; presets are expanded to tracks
    expect(t.motions.map((m) => [m.id, m.durationMs, m.trackCount, m.sprite])).toEqual([['m_slide', 200, 1, NONE8], ['m_fade', 300, 1, NONE8], ['m_sprite', 240, 3, 0], ['m_custom', 150, 2, NONE8]]);
    expect(t.sprites).toEqual([{ id: 'spark', frames: 4, width: 32, height: 24 }]);
    expect(t.widgets).toEqual(['w_title']);
    const custom = t.motions[3]!;
    expect(t.tracks.slice(custom.firstTrack, custom.firstTrack + 2)).toEqual([
      { target: LAYER_TARGETS.indexOf('to'), prop: MOTION_PROPERTIES.indexOf('y'), widget: NONE16, firstKey: expect.any(Number), keyCount: 2 },
      { target: 3, prop: MOTION_PROPERTIES.indexOf('opacity'), widget: 0, firstKey: expect.any(Number), keyCount: 3 },
    ]);
    const k = t.tracks[custom.firstTrack + 1]!;
    expect(t.keys.slice(k.firstKey, k.firstKey + 3)).toEqual([
      { t: 0, value: 0, easing: EASING_IDS.indexOf('easeIn') }, { t: 75, value: 128, easing: EASING_IDS.indexOf('step') }, { t: 150, value: 255, easing: 0 },
    ]);
  });

  it('guard bytecode in the tables evaluates like the simulator', () => {
    const p = richProject();
    const t = buildFlowTables(p);
    const enc = t.edges.find((e) => e.id === 'e_enc')!;
    const vars = new Int32Array([2, 0, 0, -3]);
    expect(runGuardBytecode(t.guards, enc.guard, vars)).toBe(1);
    vars[0] = 1;
    expect(runGuardBytecode(t.guards, enc.guard, vars)).toBe(0);
    vars[0] = 5; vars[3] = -200000;
    expect(runGuardBytecode(t.guards, enc.guard, vars)).toBe(0);
    const rt = createFlowRuntime(p);
    expect(rt.dispatch({ type: 'encoder', control: 'encoder.0', action: 'ccw', steps: 2 }).screen).toBe('edit');
  });

  it('round-trips: emit C, parse the initialisers back, get the same model', () => {
    for (const project of [richProject(), makeProject(), makeProject((p) => { p.flow.edges = []; p.motions = {}; })]) {
      const tables = buildFlowTables(project, { duringTransition: 'queue', longPressMs: 650, doublePressMs: 250, synthesizeGestures: false });
      const { header, source } = renderFlowTablesC(tables);
      expect(parseFlowTablesC(`${header}\n${source}`)).toEqual(tables);
      expect(parseFlowTablesC(`${source}\n${header}`)).toEqual(tables);
    }
  });

  it('round-trips awkward ids and extreme values', () => {
    const tables: FlowTables = {
      version: 1, display: { width: 240, height: 240 },
      policy: { duringTransition: 1, longPressMs: 65535, doublePressMs: 0, synthesizeGestures: 1 },
      initial: NONE8,
      states: [{ id: 'a "quoted" \\ id ??/ */ end', kind: 4, firstEdge: 0, edgeCount: 1 }, { id: 'ünï-çødé ✓', kind: 0, firstEdge: 1, edgeCount: 0 }],
      controls: ['button.A', 'button.A'],
      variables: [{ name: '_value', initial: 0 }, { name: 'min', initial: -2147483648 }, { name: 'max', initial: 2147483647 }],
      guards: [GUARD_OP.PUSH32, 0, 0, 0, 128, GUARD_OP.END],
      edges: [{ id: 'e {1}, {2}', to: 1, trigType: 3, trigEvent: 0, modifier: NONE8, motion: NONE8, flags: 1, ref: 0, guard: 0, param: 3600000 }],
      actions: [{ scope: NONE8, trigType: 0, trigEvent: 3, modifier: 1, ref: 0, kind: 0, target: 2, value: -2147483648 }],
      motions: [{ id: 'm', durationMs: 60000, firstTrack: 0, trackCount: 1, sprite: NONE8 }],
      tracks: [{ target: 0, prop: 11, widget: NONE16, firstKey: 0, keyCount: 2 }],
      keys: [{ t: 0, value: -32768, easing: 5 }, { t: 60000, value: 32767, easing: 0 }],
      widgets: [],
      sprites: [],
    };
    const { header, source } = renderFlowTablesC(tables);
    expect(parseFlowTablesC(header + source)).toEqual(tables);
    expect(/^[\x09\x0a\x20-\x7e]*$/.test(header + source)).toBe(true); // pure ASCII output
    expect(header).toMatch(/#define FM1BOX_CTRL_BUTTON_A 0\n#define FM1BOX_CTRL_BUTTON_A_2 1/);
    expect(() => parseFlowTablesC('int x;')).toThrow(/not found/);
  });

  it('helpers escape strings and make unique identifiers', () => {
    expect(cString('a"b\\c?')).toBe('"a\\"b\\\\c\\?"');
    expect(cString('é\n')).toBe('"\\303\\251\\012"');
    expect(cIdentifiers(['button.HOME', 'button-home', '7up', '', 'ui.page'])).toEqual(['BUTTON_HOME', 'BUTTON_HOME_2', 'N7UP', 'N', 'UI_PAGE']);
  });
});

describe('emitFlowC', () => {
  it('returns the generated tables plus the fixed runtime, with labelled statistics', () => {
    const r = emitFlowC(richProject());
    expect(r.files.map((f) => [f.path, f.generated])).toEqual([
      ['fm1box_flow_tables.h', true], ['fm1box_flow_tables.c', true], ['fm1box_flow.h', false], ['fm1box_flow.c', false],
    ]);
    expect(r.stats).toMatchObject({
      states: 4, edges: 12, actions: 2, variables: 3, controls: 49, motions: 4, tracks: 7, keyframes: 15, widgets: 1, sprites: 1,
      guardEncoding: 'bytecode', skippedMotions: ['m_unused'], confidence: 'inferred', cEquivalence: 'unverified',
    });
    expect(r.stats.guardBytes).toBe(r.tables.guards.length);
    expect(r.stats.tableBytes).toBe(4 * 6 + 12 * 16 + 2 * 12 + 4 * 4 + r.stats.guardBytes + 4 * 6 + 7 * 8 + 15 * 6 + 1 * 6 + 64);
    expect(r.stats.runtimeRamBytes).toBe(estimateRuntimeRamBytes());
    expect(r.stats.runtimeRamBytes).toBe(708);
    const [h, c] = r.files;
    expect(h!.content).toContain('#define FM1BOX_STATE_HOME 0');
    expect(h!.content).toContain('#define FM1BOX_VAR_UI_PAGE 3');
    expect(h!.content).toContain('#define FM1BOX_MOTION_M_SPRITE 2');
    expect(h!.content).toContain('#define FM1BOX_WIDGET_W_TITLE 0');
    expect(h!.content).toMatch(/#define FM1BOX_CTRL_BUTTON_HOME \d+/);
    expect(c!.content).toContain('static const fm1box_flow_edge_t fm1box_flow_edges[12] = {');
    expect(c!.content).toContain('const fm1box_flow_tables_t fm1box_flow_tables = {');
    expect(c!.content).toContain('FM1BOX_FLOW_VAR_COUNT <= FM1BOX_FLOW_MAX_VARS');
    expect(parseFlowTablesC(h!.content + c!.content)).toEqual(r.tables);
    // an empty flow still produces valid (non-zero-length) arrays
    const empty = emitFlowC(makeProject((p) => { p.flow.edges = []; p.motions = {}; }));
    expect(empty.stats).toMatchObject({ edges: 0, motions: 0, tracks: 0, guardBytes: 0 });
    expect(empty.files[1]!.content).toContain('fm1box_flow_edges[1] = {\n  { 0 } /* empty */\n};');
    expect(empty.stats.warnings.length).toBeGreaterThan(0); // unreachable screens are reported, not hidden
  });

  it('refuses to emit a flow that does not validate, saying why', () => {
    const cases: [string, (p: ReturnType<typeof makeProject>) => void, RegExp][] = [
      ['missing start', (p) => { delete p.flow.initial; }, /No start screen/],
      ['bad condition', (p) => { p.flow.edges[0]!.condition = 'mode = 1'; }, /Use "=="/],
      ['unknown control', (p) => { p.flow.edges[0]!.trigger.ref = 'button.TURBO'; }, /button\.TURBO/],
      ['unknown motion', (p) => { p.flow.edges[0]!.motionId = 'ghost'; }, /ghost/],
      ['unsupported motion', (p) => { p.motions.m_slide!.durationMs = 90000; }, /60000 ms limit/],
      ['sprite without asset', (p) => { p.motions.m_slide!.kind = 'sprite'; }, /no sprite asset/],
      ['unknown profile', (p) => { p.hardwareProfileId = 'nope'; }, /Hardware profile "nope"/],
      ['too many variables', (p) => { for (let i = 0; i < 40; i++) p.flow.variables.push({ name: `v${i}`, initial: 0 }); }, /FM1BOX_FLOW_MAX_VARS/],
      ['late timer edge', (p) => {
        for (let i = 0; i < 32; i++) p.flow.edges.push(edge(`k${i}`, 'home', 'menu', { type: 'midi', ref: `note:${i}`, event: 'on' }));
        p.flow.edges.push(edge('late', 'home', 'menu', { type: 'timer', event: '10' }));
      }, /first 32 transitions/],
    ];
    for (const [name, mutate, re] of cases) {
      let error: unknown;
      try {
        // makeProject validates against the schema, so mutate afterwards
        const p = makeProject();
        mutate(p);
        emitFlowC(p);
      } catch (err) { error = err; }
      expect([name, error instanceof FlowEmitError]).toEqual([name, true]);
      const e = error as FlowEmitError;
      expect([name, re.test(e.message) || e.findings.some((f) => re.test(f.message))]).toEqual([name, true]);
    }
  });
});

describe('C runtime sources', () => {
  const native = join(dirname(fileURLToPath(import.meta.url)), '..', 'native');
  const read = (name: string): string => readFileSync(join(native, name), 'utf8').replace(/\r\n/g, '\n');

  it('the embedded copy equals native/fm1box_flow.{h,c} (run native/embed.mjs after editing them)', () => {
    expect(FM1BOX_FLOW_H).toBe(read('fm1box_flow.h'));
    expect(FM1BOX_FLOW_C).toBe(read('fm1box_flow.c'));
  });

  it('header constants agree with the TypeScript definitions', () => {
    const define = (name: string): number => {
      const m = new RegExp(`#define\\s+${name}\\s+(0x[0-9A-Fa-f]+|\\d+)u?\\b`).exec(FM1BOX_FLOW_H);
      if (!m) throw new Error(`missing #define ${name}`);
      return Number(m[1]);
    };
    expect(define('FM1BOX_GUARD_STACK')).toBe(GUARD_MAX_STACK);
    expect(define('FM1BOX_Q15_ONE')).toBe(Q15_ONE);
    expect(define('FM1BOX_FLOW_TABLE_VERSION')).toBe(1);
    expect(define('FM1BOX_FLOW_MAX_VARS')).toBe(32);
    expect(define('FM1BOX_FLOW_MAX_CONTROLS')).toBe(64);
    expect(define('FM1BOX_FLOW_MAX_EVENTS_PER_INSTANT')).toBe(32);
    expect(define('FM1BOX_FLOW_MAX_CHANGED')).toBe(16);
    for (const [name, op] of Object.entries(GUARD_OP)) expect([name, define(`FM1BOX_G_${name}`)]).toEqual([name, op]);
    const easeNames = ['LINEAR', 'IN', 'OUT', 'IN_OUT', 'STEP', 'BOUNCE'];
    EASING_IDS.forEach((_, i) => expect(define(`FM1BOX_EASE_${easeNames[i]}`)).toBe(i));
    const propNames = ['X', 'Y', 'W', 'H', 'OPACITY', 'CLIP_X', 'CLIP_Y', 'CLIP_W', 'CLIP_H', 'FRAME', 'SCROLL_X', 'SCROLL_Y'];
    MOTION_PROPERTIES.forEach((_, i) => expect(define(`FM1BOX_PROP_${propNames[i]}`)).toBe(i));
    expect(define('FM1BOX_PROP_COUNT')).toBe(MOTION_PROPERTIES.length);
    ['FROM', 'TO', 'SPRITE', 'WIDGET'].forEach((n, i) => expect(define(`FM1BOX_TARGET_${n}`)).toBe(i));
    ['BUTTON', 'ENCODER', 'MIDI', 'TIMER', 'STATE', 'BOOT'].forEach((n, i) => expect(define(`FM1BOX_TRIG_${n}`)).toBe(i));
    ['SNAP', 'IGNORE', 'QUEUE'].forEach((n, i) => expect(define(`FM1BOX_POLICY_${n}`)).toBe(i));
    expect(define('FM1BOX_NONE8')).toBe(NONE8);
    expect(define('FM1BOX_NONE16')).toBe(NONE16);
  });

  it('is plain C99 text without allocation, floating point or wide integers, and says it is unverified', () => {
    for (const src of [FM1BOX_FLOW_H, FM1BOX_FLOW_C]) {
      expect(/^[\x0a\x20-\x7e]*$/.test(src)).toBe(true);
      const code = src.replace(/\/\*[\s\S]*?\*\//g, '');
      expect(code).not.toMatch(/\b(malloc|calloc|realloc|free|float|double|int64_t|uint64_t|long long|printf)\b/);
      expect(src).toMatch(/UNVERIFIED/);
    }
    const braces = (s: string, open: string, close: string): number => s.split(open).length - s.split(close).length;
    expect(braces(FM1BOX_FLOW_C, '{', '}')).toBe(0);
    expect(braces(FM1BOX_FLOW_C, '(', ')')).toBe(0);
    // every function declared in the header is defined in the source
    const declared = [...FM1BOX_FLOW_H.matchAll(/^[a-z_0-9 ]+\**\s*\*?(fm1box_[a-z0-9_]+)\(/gm)].map((m) => m[1]!);
    expect(declared.length).toBeGreaterThanOrEqual(14);
    for (const name of declared) expect([name, new RegExp(`\\b${name}\\([^;{]*\\)\\s*\\{`).test(FM1BOX_FLOW_C)]).toEqual([name, true]);
  });
});

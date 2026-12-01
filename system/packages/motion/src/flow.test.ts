import { describe, expect, it } from 'vitest';
import { getHardwareProfile } from '@fm1box/project-model';
import {
  controlsForTrigger, createFlowRuntime, flowIsValid, formatEdgeLabel, formatTrigger, parseTrigger, simulateFlow, triggerKey,
  validateFlow, type FlowFinding, type FlowScriptItem,
} from './flow';
import { edge, makeProject, motion, screen } from './test-helpers';

const press = (control: string): FlowScriptItem => ({ type: 'button', control, action: 'press' });
const release = (control: string): FlowScriptItem => ({ type: 'button', control, action: 'release' });
const tick = (ms: number): FlowScriptItem => ({ type: 'tick', ms });
const codes = (f: FlowFinding[]): string[] => f.map((x) => x.code).sort();

describe('hardware profile assumptions used by these tests', () => {
  it('the FM-1 profile has the controls the fixtures reference', () => {
    const hw = getHardwareProfile('fm1');
    const ids = hw.controls.map((c) => c.id);
    for (const id of ['button.HOME', 'button.EDIT', 'button.SAVE', 'button.PLAY', 'button.REC', 'encoder.0', 'key.07', 'pot.MASTER']) expect(ids).toContain(id);
    expect(controlsForTrigger(hw, 'encoder').every((c) => c.type === 'encoder')).toBe(true);
    expect(controlsForTrigger(hw, 'button').some((c) => c.type === 'key')).toBe(true);
    expect(controlsForTrigger(hw, 'button').some((c) => c.type === 'pot')).toBe(false);
  });
});

describe('triggers', () => {
  it('parses every trigger type into a canonical form', () => {
    expect(parseTrigger({ type: 'button', ref: 'button.HOME', event: 'long', modifier: 'button.EDIT' })).toEqual({ ok: true, trigger: { type: 'button', control: 'button.HOME', event: 'long', modifier: 'button.EDIT' } });
    expect(parseTrigger({ type: 'encoder', ref: 'encoder.0', event: 'ccw' })).toEqual({ ok: true, trigger: { type: 'encoder', control: 'encoder.0', event: 'ccw' } });
    expect(parseTrigger({ type: 'midi', ref: 'note:60', event: 'press' })).toEqual({ ok: true, trigger: { type: 'midi', kind: 'note', number: 60, event: 'on' } });
    expect(parseTrigger({ type: 'midi', ref: 'note', event: 'off' })).toEqual({ ok: true, trigger: { type: 'midi', kind: 'note', number: null, event: 'off' } });
    expect(parseTrigger({ type: 'midi', ref: 'cc:1', event: 'press' })).toEqual({ ok: true, trigger: { type: 'midi', kind: 'cc', number: 1, event: 'change' } });
    expect(parseTrigger({ type: 'midi', ref: 'program', event: 'press' })).toEqual({ ok: true, trigger: { type: 'midi', kind: 'program', number: null, event: 'change' } });
    expect(parseTrigger({ type: 'timer', ref: '', event: '1500' })).toEqual({ ok: true, trigger: { type: 'timer', ms: 1500, idle: false } });
    expect(parseTrigger({ type: 'timer', ref: 'idle', event: '5000' })).toEqual({ ok: true, trigger: { type: 'timer', ms: 5000, idle: true } });
    expect(parseTrigger({ type: 'state', ref: 'mode', event: 'press' })).toEqual({ ok: true, trigger: { type: 'state', variable: 'mode' } });
    expect(parseTrigger({ type: 'boot', ref: '', event: 'press' })).toEqual({ ok: true, trigger: { type: 'boot' } });
  });

  it('rejects malformed triggers with a reason', () => {
    const bad = [
      { type: 'button', ref: '', event: 'press' }, { type: 'button', ref: 'button.HOME', event: 'cw' },
      { type: 'encoder', ref: 'encoder.0', event: 'long' }, { type: 'midi', ref: 'note:200', event: 'on' },
      { type: 'midi', ref: 'sysex', event: 'on' }, { type: 'midi', ref: 'note:60', event: 'bend' },
      { type: 'timer', ref: '', event: 'press' }, { type: 'timer', ref: '', event: '-5' }, { type: 'timer', ref: 'weird', event: '10' },
      { type: 'timer', ref: '', event: '99999999' }, { type: 'state', ref: '', event: 'press' },
    ] as const;
    for (const t of bad) {
      const r = parseTrigger(t);
      expect([t, r.ok]).toEqual([t, false]);
      if (!r.ok) expect(r.message.length).toBeGreaterThan(10);
    }
  });

  it('formats labels with hardware control names and keys identical triggers identically', () => {
    const hw = getHardwareProfile('fm1');
    expect(formatTrigger({ type: 'button', ref: 'button.HOME', event: 'press' }, hw)).toBe('HOME');
    expect(formatTrigger({ type: 'button', ref: 'button.SAVE', event: 'long', modifier: 'button.EDIT' }, hw)).toBe('EDIT+SAVE long');
    expect(formatTrigger({ type: 'encoder', ref: 'encoder.0', event: 'cw' }, hw)).toBe('SELECT cw');
    expect(formatTrigger({ type: 'timer', ref: '', event: '1500' }, hw)).toBe('after 1500 ms');
    expect(formatTrigger({ type: 'timer', ref: 'idle', event: '5000' }, hw)).toBe('idle 5000 ms');
    expect(formatTrigger({ type: 'midi', ref: 'note:60', event: 'on' }, hw)).toBe('MIDI note 60 on');
    expect(formatTrigger({ type: 'midi', ref: 'cc:74', event: 'press' }, hw)).toBe('MIDI cc 74');
    expect(formatTrigger({ type: 'state', ref: 'mode', event: 'press' }, hw)).toBe('mode changes');
    expect(formatTrigger({ type: 'button', ref: '', event: 'press' }, hw)).toBe('invalid button');
    const a = parseTrigger({ type: 'midi', ref: 'note:60', event: 'press' });
    const b = parseTrigger({ type: 'midi', ref: 'note:60', event: 'on' });
    expect(a.ok && b.ok && triggerKey(a.trigger) === triggerKey(b.trigger)).toBe(true);
    const p = makeProject();
    expect(formatEdgeLabel(p, p.flow.edges[1]!, hw)).toBe('EDIT [mode == 1] ~ m_fade');
  });
});

describe('validateFlow', () => {
  it('accepts the reference fixture except for the unreachable screen', () => {
    const f = validateFlow(makeProject());
    expect(flowIsValid(f)).toBe(true);
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ severity: 'warning', code: 'unreachable_screen', screenId: 'about' });
  });

  it('reports a missing or dangling start screen', () => {
    expect(codes(validateFlow(makeProject((p) => { delete p.flow.initial; })))).toContain('missing_initial');
    const f = validateFlow(makeProject((p) => { p.flow.initial = 'ghost'; }));
    expect(f.find((x) => x.code === 'missing_initial')).toMatchObject({ severity: 'error', hint: expect.stringContaining('home') });
    expect(flowIsValid(f)).toBe(false);
  });

  it('reports edges to and from screens that do not exist', () => {
    const f = validateFlow(makeProject((p) => {
      p.flow.edges.push(edge('e_bad_to', 'home', 'nowhere', { type: 'button', ref: 'button.SAVE' }));
      p.flow.edges.push(edge('e_bad_from', 'ghost', 'home', { type: 'button', ref: 'button.SAVE' }));
    }));
    const bad = f.filter((x) => x.code === 'edge_missing_screen');
    expect(bad.map((x) => x.edgeId).sort()).toEqual(['e_bad_from', 'e_bad_to']);
    expect(bad.every((x) => x.severity === 'error')).toBe(true);
  });

  it('reports unreachable screens, dead ends and screens with no way back', () => {
    const f = validateFlow(makeProject((p) => {
      p.screens.trap = screen('trap', 'Trap');
      p.screens.loopA = screen('loopA', 'Loop A');
      p.screens.loopB = screen('loopB', 'Loop B');
      p.screenOrder.push('trap', 'loopA', 'loopB');
      p.flow.edges.push(edge('e_trap', 'home', 'trap', { type: 'button', ref: 'button.SAVE' }));
      p.flow.edges.push(edge('e_loopA', 'home', 'loopA', { type: 'button', ref: 'button.PLAY' }));
      p.flow.edges.push(edge('e_loopAB', 'loopA', 'loopB', { type: 'button', ref: 'button.PLAY' }));
      p.flow.edges.push(edge('e_loopBA', 'loopB', 'loopA', { type: 'button', ref: 'button.PLAY' }));
    }));
    const by = (code: string): (string | undefined)[] => f.filter((x) => x.code === code).map((x) => x.screenId).sort();
    expect(by('unreachable_screen')).toEqual(['about']);
    expect(by('dead_end')).toEqual(['trap']);
    expect(by('no_way_back')).toEqual(['loopA', 'loopB']);
    expect(f.every((x) => x.severity === 'warning')).toBe(true);
  });

  it('counts controlMap navigate actions as a way out', () => {
    const f = validateFlow(makeProject((p) => {
      p.flow.edges.push(edge('e_about', 'home', 'about', { type: 'button', ref: 'button.SAVE' }));
      p.controlMap.push({ id: 'map_home', controlId: 'button.HOME', event: 'long', scope: '*', action: { type: 'navigate', ref: 'home' } });
    }));
    expect(f).toEqual([]);
  });

  it('reports ambiguous and shadowed transitions', () => {
    const f = validateFlow(makeProject((p) => {
      // same trigger + modifier + (normalised) condition as e_menu_edit
      p.flow.edges.push(edge('e_dup', 'menu', 'about', { type: 'button', ref: 'button.EDIT' }, { condition: '(mode==1)' }));
      // unconditional HOME from menu already exists and comes first
      p.flow.edges.push(edge('e_shadow', 'menu', 'about', { type: 'button', ref: 'button.HOME' }, { condition: 'shift' }));
      // a different modifier is a different trigger
      p.flow.edges.push(edge('e_mod', 'menu', 'about', { type: 'button', ref: 'button.HOME', modifier: 'button.EDIT' }));
      // a different condition on the same trigger is fine
      p.flow.edges.push(edge('e_other_cond', 'menu', 'about', { type: 'button', ref: 'button.EDIT' }, { condition: 'mode == 2' }));
    }));
    expect(f.filter((x) => x.code === 'ambiguous_trigger').map((x) => x.edgeId)).toEqual(['e_dup']);
    expect(f.find((x) => x.code === 'ambiguous_trigger')).toMatchObject({ severity: 'error', screenId: 'menu', message: expect.stringContaining('e_menu_edit') });
    expect(f.filter((x) => x.code === 'shadowed_transition').map((x) => x.edgeId)).toEqual(['e_shadow']);
    expect(f.filter((x) => x.edgeId === 'e_mod' || x.edgeId === 'e_other_cond')).toEqual([]);
  });

  it('checks control ids, control types and modifiers against the hardware profile', () => {
    const f = validateFlow(makeProject((p) => {
      p.flow.edges.push(edge('e_unknown', 'home', 'about', { type: 'button', ref: 'button.TURBO' }));
      p.flow.edges.push(edge('e_wrong_type', 'home', 'about', { type: 'encoder', ref: 'button.SAVE', event: 'cw' }));
      p.flow.edges.push(edge('e_pot', 'home', 'about', { type: 'button', ref: 'pot.MASTER' }));
      p.flow.edges.push(edge('e_bad_mod', 'home', 'about', { type: 'button', ref: 'button.PLAY', modifier: 'encoder.0' }));
      p.flow.edges.push(edge('e_key_ok', 'home', 'about', { type: 'button', ref: 'key.07' }));
      p.flow.edges.push(edge('e_enc_ok', 'about', 'home', { type: 'encoder', ref: 'encoder.6', event: 'ccw', modifier: 'button.EDIT' }));
    }));
    expect(f.filter((x) => x.code === 'unknown_control').map((x) => x.edgeId)).toEqual(['e_unknown']);
    expect(f.find((x) => x.code === 'unknown_control')!.hint).toContain('button.HOME');
    expect(f.filter((x) => x.code === 'control_type_mismatch').map((x) => x.edgeId)).toEqual(['e_wrong_type', 'e_pot']);
    expect(f.filter((x) => x.code === 'unknown_modifier').map((x) => x.edgeId)).toEqual(['e_bad_mod']);
    expect(f.filter((x) => x.edgeId === 'e_key_ok' || x.edgeId === 'e_enc_ok')).toEqual([]);
    // without a profile the control checks are skipped, not guessed
    const noHw = validateFlow(makeProject((p) => { p.flow.edges.push(edge('e_unknown', 'home', 'about', { type: 'button', ref: 'button.TURBO' })); }), null);
    expect(noHw.some((x) => x.code === 'unknown_control')).toBe(false);
    const unknownProfile = validateFlow(makeProject((p) => { p.hardwareProfileId = 'nope'; }));
    expect(unknownProfile.find((x) => x.code === 'unknown_hardware_profile')).toMatchObject({ severity: 'warning' });
  });

  it('reports unknown motions, unknown variables, bad conditions and bad triggers', () => {
    const f = validateFlow(makeProject((p) => {
      p.flow.edges.push(edge('e_motion', 'home', 'about', { type: 'button', ref: 'button.SAVE' }, { motionId: 'm_missing' }));
      p.flow.edges.push(edge('e_var', 'home', 'about', { type: 'button', ref: 'button.PLAY' }, { condition: 'speed > 3 && mode == 1' }));
      p.flow.edges.push(edge('e_syntax', 'home', 'about', { type: 'button', ref: 'button.REC' }, { condition: 'mode = 1' }));
      p.flow.edges.push(edge('e_state', 'home', 'about', { type: 'state', ref: 'tempo' }));
      p.flow.edges.push(edge('e_timer', 'home', 'about', { type: 'timer', event: 'soon' }));
      p.flow.edges.push(edge('e_value_ok', 'about', 'home', { type: 'midi', ref: 'cc:1' }, { condition: '_value >= 64' }));
      p.flow.edges.push(edge('e_boot', 'menu', 'home', { type: 'boot' }));
    }));
    expect(f.find((x) => x.code === 'unknown_motion')).toMatchObject({ severity: 'error', edgeId: 'e_motion' });
    expect(f.filter((x) => x.code === 'unknown_variable').map((x) => [x.edgeId, x.variable])).toEqual([['e_var', 'speed'], ['e_state', 'tempo']]);
    expect(f.find((x) => x.code === 'invalid_condition')).toMatchObject({ edgeId: 'e_syntax', message: expect.stringContaining('character 6') });
    expect(f.find((x) => x.code === 'invalid_trigger')).toMatchObject({ edgeId: 'e_timer' });
    expect(f.find((x) => x.code === 'boot_not_initial')).toMatchObject({ severity: 'warning', edgeId: 'e_boot' });
    expect(f.filter((x) => x.edgeId === 'e_value_ok')).toEqual([]);
  });

  it('reports duplicate / invalid variables and duplicate edge ids', () => {
    const f = validateFlow(makeProject((p) => {
      p.flow.variables.push({ name: 'mode', initial: 2 }, { name: '9lives', initial: 0 }, { name: '_value', initial: 0 }, { name: 'ratio', initial: 0.5 });
      p.flow.edges.push(edge('e_home_menu', 'home', 'about', { type: 'button', ref: 'button.SAVE' }));
    }));
    expect(f.find((x) => x.code === 'duplicate_variable')).toMatchObject({ variable: 'mode', severity: 'error' });
    expect(f.filter((x) => x.code === 'invalid_variable').map((x) => [x.variable, x.severity])).toEqual([['9lives', 'error'], ['_value', 'error'], ['ratio', 'warning']]);
    expect(f.find((x) => x.code === 'duplicate_edge_id')).toMatchObject({ edgeId: 'e_home_menu' });
  });

  it('says so when there are no screens', () => {
    const f = validateFlow(makeProject((p) => { p.screens = {}; p.screenOrder = []; p.flow.edges = []; delete p.flow.initial; }));
    expect(f).toEqual([expect.objectContaining({ severity: 'info', code: 'no_screens' })]);
  });
});

describe('flow simulator', () => {
  it('starts at the start screen with initial variables and follows button presses', () => {
    const rt = createFlowRuntime(makeProject());
    expect(rt.getState()).toEqual({ timeMs: 0, screen: 'home', transition: null, variables: { mode: 0, shift: 0 }, held: [] });
    const s = rt.dispatch({ type: 'button', control: 'button.HOME', action: 'press' });
    expect(s).toMatchObject({
      outcome: 'navigated', screen: 'menu', event: 'button.HOME press',
      transition: { edgeId: 'e_home_menu', from: 'home', to: 'menu', motionId: 'm_slide', startMs: 0, durationMs: 200 },
    });
    expect(s.fired).toHaveLength(1);
    expect(rt.getState().held).toEqual(['button.HOME']);
    expect(rt.problems).toEqual([]);
  });

  it('finishes transitions on tick and reports the trace', () => {
    const trace = simulateFlow(makeProject(), [press('button.HOME'), release('button.HOME'), tick(199), tick(1), tick(500)]);
    expect(trace.visited).toEqual(['home', 'menu']);
    expect(trace.steps.map((s) => [s.timeMs, s.event, s.outcome, s.transition?.to ?? null])).toEqual([
      [0, 'button.HOME press', 'navigated', 'menu'],
      [0, 'button.HOME release', 'no_match', 'menu'],
      [200, 'transition end', 'completed', null],
    ]);
    expect(trace.final).toMatchObject({ timeMs: 700, screen: 'menu', transition: null });
  });

  it('evaluates conditions against variables, which state events update', () => {
    const rt = createFlowRuntime(makeProject());
    rt.dispatch({ type: 'button', control: 'button.HOME', action: 'press' });
    rt.tick(1000);
    expect(rt.dispatch({ type: 'button', control: 'button.EDIT', action: 'press' })).toMatchObject({ outcome: 'no_match', screen: 'menu' });
    const set = rt.dispatch({ type: 'state', name: 'mode', value: 1 });
    expect(set.variableUpdates).toEqual([{ name: 'mode', from: 0, to: 1 }]);
    expect(rt.dispatch({ type: 'button', control: 'button.EDIT', action: 'press' })).toMatchObject({
      outcome: 'navigated', screen: 'edit', transition: { edgeId: 'e_menu_edit', motionId: 'm_fade', durationMs: 300, startMs: 1000 },
    });
    const unknown = rt.dispatch({ type: 'state', name: 'nope', value: 3 });
    expect(unknown.variableUpdates).toEqual([]);
    expect(unknown.notes.join(' ')).toContain('unknown state variable "nope"');
  });

  it('prefers a transition whose modifier is held, and falls back when it is not', () => {
    const p = makeProject((q) => {
      q.flow.edges.push(edge('e_home_about_mod', 'home', 'about', { type: 'button', ref: 'button.HOME', modifier: 'button.EDIT' }));
      q.flow.edges.push(edge('e_about_home', 'about', 'home', { type: 'button', ref: 'button.HOME' }));
    });
    // e_home_menu (no modifier) is earlier in the list, but the modifier edge wins while EDIT is held
    const held = simulateFlow(p, [press('button.EDIT'), press('button.HOME')]);
    expect(held.final.screen).toBe('about');
    expect(held.steps[1]!.fired[0]!.edgeId).toBe('e_home_about_mod');
    expect(simulateFlow(p, [press('button.HOME')]).final.screen).toBe('menu');
    // releasing the modifier restores the plain edge
    expect(simulateFlow(p, [press('button.EDIT'), release('button.EDIT'), press('button.HOME')]).final.screen).toBe('menu');
  });

  it('fires timers after the screen is fully shown, once per visit', () => {
    const p = makeProject((q) => {
      q.flow.edges.push(edge('e_menu_timeout', 'menu', 'home', { type: 'timer', event: '1000' }, { motionId: 'm_fade' }));
    });
    const rt = createFlowRuntime(p);
    rt.dispatch({ type: 'button', control: 'button.HOME', action: 'press' }); // 200 ms slide into menu
    expect(rt.tick(1199).map((s) => s.event)).toEqual(['transition end']);
    expect(rt.getState()).toMatchObject({ timeMs: 1199, screen: 'menu' });
    const fired = rt.tick(1);
    expect(fired.map((s) => [s.timeMs, s.event, s.outcome, s.screen])).toEqual([[1200, 'timer 1000 ms', 'navigated', 'home']]);
    expect(fired[0]!.transition).toMatchObject({ edgeId: 'e_menu_timeout', from: 'menu', to: 'home', startMs: 1200, durationMs: 300 });
    expect(rt.tick(10000).map((s) => s.event)).toEqual(['transition end']);
    expect(rt.getState().screen).toBe('home');
  });

  it('consumes a timer whose guard is false, and processes several events inside one tick in time order', () => {
    const p = makeProject((q) => {
      q.flow.edges = [
        edge('t1', 'home', 'menu', { type: 'timer', event: '100' }),
        edge('t2', 'menu', 'edit', { type: 'timer', event: '50' }, { motionId: 'm_slide' }),
        edge('t3', 'edit', 'about', { type: 'timer', event: '10' }, { condition: 'mode == 1' }),
        edge('t4', 'edit', 'home', { type: 'timer', event: '400' }),
      ];
    });
    const rt = createFlowRuntime(p);
    const steps = rt.tick(1000);
    expect(steps.map((s) => [s.timeMs, s.event, s.outcome, s.screen])).toEqual([
      [100, 'timer 100 ms', 'navigated', 'menu'],
      [150, 'timer 50 ms', 'navigated', 'edit'],
      [350, 'transition end', 'completed', 'edit'],
      [360, 'timer 10 ms', 'no_match', 'edit'], // guard false: consumed, never retried
      [750, 'timer 400 ms', 'navigated', 'home'],
      [850, 'timer 100 ms', 'navigated', 'menu'],
      [900, 'timer 50 ms', 'navigated', 'edit'],
    ]);
    expect(rt.getState()).toMatchObject({ timeMs: 1000, screen: 'edit', transition: { to: 'edit', startMs: 900 } });
  });

  it('restarts idle timers on input', () => {
    const p = makeProject((q) => {
      q.flow.edges = [
        edge('e_go', 'home', 'menu', { type: 'button', ref: 'button.HOME' }),
        edge('e_idle', 'menu', 'home', { type: 'timer', ref: 'idle', event: '1000' }),
      ];
    });
    const rt = createFlowRuntime(p, { synthesizeGestures: false });
    rt.dispatch({ type: 'button', control: 'button.HOME', action: 'press' });
    expect(rt.tick(900)).toEqual([]);
    rt.dispatch({ type: 'encoder', control: 'encoder.0', action: 'cw' }); // activity at 900 ms
    expect(rt.tick(900)).toEqual([]); // 1800: only 900 ms idle
    const s = rt.tick(100);
    expect(s.map((x) => [x.timeMs, x.event, x.screen])).toEqual([[1900, 'timer 1000 ms idle', 'home']]);
  });

  it('stops a zero-delay timer loop instead of hanging', () => {
    const p = makeProject((q) => {
      q.flow.edges = [edge('a', 'home', 'menu', { type: 'timer', event: '0' }), edge('b', 'menu', 'home', { type: 'timer', event: '0' })];
    });
    const rt = createFlowRuntime(p);
    const steps = rt.tick(10);
    expect(steps.length).toBe(33);
    expect(steps[steps.length - 1]!.notes.join(' ')).toMatch(/timer loop/);
    expect(rt.getState().timeMs).toBe(10);
  });

  it('synthesizes long and double presses, and accepts explicit ones', () => {
    const p = makeProject((q) => {
      q.flow.edges = [
        edge('e_long', 'home', 'menu', { type: 'button', ref: 'button.SAVE', event: 'long' }),
        edge('e_double', 'menu', 'edit', { type: 'button', ref: 'button.SAVE', event: 'double' }),
        edge('e_release', 'edit', 'home', { type: 'button', ref: 'button.SAVE', event: 'release' }),
      ];
    });
    const rt = createFlowRuntime(p);
    rt.dispatch({ type: 'button', control: 'button.SAVE', action: 'press' });
    expect(rt.tick(499)).toEqual([]);
    expect(rt.tick(1).map((s) => [s.timeMs, s.event, s.screen])).toEqual([[500, 'button.SAVE long', 'menu']]);
    expect(rt.tick(5000)).toEqual([]); // long fires once per press
    rt.dispatch({ type: 'button', control: 'button.SAVE', action: 'release' });
    rt.dispatch({ type: 'button', control: 'button.SAVE', action: 'press' }); // t = 5500
    rt.dispatch({ type: 'button', control: 'button.SAVE', action: 'release' });
    rt.tick(250);
    const second = rt.dispatch({ type: 'button', control: 'button.SAVE', action: 'press' }); // within 300 ms
    expect(second).toMatchObject({ outcome: 'navigated', screen: 'edit' });
    expect(second.fired[0]!.edgeId).toBe('e_double');
    expect(rt.dispatch({ type: 'button', control: 'button.SAVE', action: 'release' }).screen).toBe('home');
    // explicit gesture events work without synthesis; a slow second press is not a double
    const manual = createFlowRuntime(p, { synthesizeGestures: false });
    manual.dispatch({ type: 'button', control: 'button.SAVE', action: 'press' });
    expect(manual.tick(5000)).toEqual([]);
    expect(manual.dispatch({ type: 'button', control: 'button.SAVE', action: 'long' }).screen).toBe('menu');
    expect(manual.dispatch({ type: 'button', control: 'button.SAVE', action: 'double' }).screen).toBe('edit');
    const slow = createFlowRuntime(p);
    slow.dispatch({ type: 'button', control: 'button.SAVE', action: 'long' });
    slow.dispatch({ type: 'button', control: 'button.SAVE', action: 'press' });
    slow.dispatch({ type: 'button', control: 'button.SAVE', action: 'release' });
    slow.tick(301);
    expect(slow.dispatch({ type: 'button', control: 'button.SAVE', action: 'press' }).screen).toBe('menu');
  });

  it('handles encoder and MIDI triggers and exposes the event value to guards', () => {
    const p = makeProject((q) => {
      q.flow.edges = [
        edge('e_cw', 'home', 'menu', { type: 'encoder', ref: 'encoder.0', event: 'cw' }, { condition: '_value >= 2' }),
        edge('e_note', 'menu', 'edit', { type: 'midi', ref: 'note:60', event: 'on' }, { condition: '_value > 100' }),
        edge('e_anyoff', 'edit', 'about', { type: 'midi', ref: 'note', event: 'off' }),
        edge('e_cc', 'about', 'home', { type: 'midi', ref: 'cc:1' }, { condition: '_value >= 64' }),
        edge('e_prog', 'home', 'about', { type: 'midi', ref: 'program:5' }),
      ];
    });
    const rt = createFlowRuntime(p);
    expect(rt.dispatch({ type: 'encoder', control: 'encoder.0', action: 'cw' }).outcome).toBe('no_match');
    expect(rt.dispatch({ type: 'encoder', control: 'encoder.0', action: 'ccw', steps: 3 }).outcome).toBe('no_match');
    expect(rt.dispatch({ type: 'encoder', control: 'encoder.0', action: 'cw', steps: 2 }).screen).toBe('menu');
    expect(rt.dispatch({ type: 'midi', kind: 'note', note: 60, velocity: 64 }).outcome).toBe('no_match');
    expect(rt.dispatch({ type: 'midi', kind: 'note', note: 61, velocity: 127 }).outcome).toBe('no_match');
    expect(rt.dispatch({ type: 'midi', kind: 'note', note: 60, velocity: 127 }).screen).toBe('edit');
    expect(rt.dispatch({ type: 'midi', kind: 'note', note: 72, on: false }).screen).toBe('about');
    expect(rt.dispatch({ type: 'midi', kind: 'cc', controller: 1, value: 63 }).outcome).toBe('no_match');
    expect(rt.dispatch({ type: 'midi', kind: 'cc', controller: 2, value: 127 }).outcome).toBe('no_match');
    expect(rt.dispatch({ type: 'midi', kind: 'cc', controller: 1, value: 64 }).screen).toBe('home');
    expect(rt.dispatch({ type: 'midi', kind: 'program', program: 4 }).outcome).toBe('no_match');
    expect(rt.dispatch({ type: 'midi', kind: 'program', program: 5 }).screen).toBe('about');
  });

  it('fires state triggers when a variable really changes, and boot from the start screen', () => {
    const p = makeProject((q) => {
      q.flow.edges = [
        edge('e_boot', 'home', 'menu', { type: 'boot' }, { condition: 'mode == 0' }),
        edge('e_state', 'menu', 'edit', { type: 'state', ref: 'mode' }, { condition: '_value == 2' }),
        edge('e_timer', 'edit', 'home', { type: 'timer', event: '250' }),
      ];
    });
    const rt = createFlowRuntime(p);
    expect(rt.dispatch({ type: 'boot' }).screen).toBe('menu');
    expect(rt.dispatch({ type: 'boot' }).outcome).toBe('no_match'); // boot edges only leave the start screen
    expect(rt.dispatch({ type: 'state', name: 'mode', value: 0 }).variableUpdates).toEqual([]); // unchanged: no trigger
    expect(rt.dispatch({ type: 'state', name: 'mode', value: 1 })).toMatchObject({ outcome: 'no_match', screen: 'menu' });
    expect(rt.dispatch({ type: 'state', name: 'mode', value: 2 })).toMatchObject({ outcome: 'navigated', screen: 'edit' });
    expect(rt.dispatch({ type: 'timer', ms: 250 }).screen).toBe('home'); // injected "timer elapsed"
  });

  it('applies controlMap state.set and navigate actions', () => {
    const p = makeProject((q) => {
      q.controlMap.push(
        { id: 'm1', controlId: 'button.SAVE', event: 'press', scope: '*', action: { type: 'state.set', ref: 'mode', value: 1 } },
        { id: 'm2', controlId: 'button.SAVE', event: 'release', scope: 'menu', action: { type: 'state.set', ref: 'shift', value: 7 } },
        { id: 'm3', controlId: 'button.REC', event: 'press', scope: '*', action: { type: 'navigate', ref: 'about' } },
        { id: 'm4', controlId: 'button.HOME', event: 'press', scope: '*', action: { type: 'navigate', ref: 'about' } },
        { id: 'm5', controlId: 'button.PLAY', event: 'press', scope: '*', action: { type: 'state.set', ref: 'undeclared', value: 1 } },
      );
      q.flow.edges.push(edge('e_mode', 'menu', 'edit', { type: 'state', ref: 'mode' }, { condition: 'mode == 1' }));
    });
    const rt = createFlowRuntime(p);
    expect(rt.problems.map((x) => x.code)).toEqual(['unknown_variable']);
    // flow edges win over navigate mappings on the same control
    expect(rt.dispatch({ type: 'button', control: 'button.HOME', action: 'press' }).screen).toBe('menu');
    rt.tick(1000);
    // SAVE sets mode = 1, which raises the state trigger on menu
    const s = rt.dispatch({ type: 'button', control: 'button.SAVE', action: 'press' });
    expect(s.variableUpdates).toEqual([{ name: 'mode', from: 0, to: 1 }]);
    expect(s).toMatchObject({ outcome: 'navigated', screen: 'edit' });
    // scope "menu" does not apply on edit
    expect(rt.dispatch({ type: 'button', control: 'button.SAVE', action: 'release' }).variableUpdates).toEqual([]);
    const nav = rt.dispatch({ type: 'button', control: 'button.REC', action: 'press' });
    expect(nav).toMatchObject({ outcome: 'navigated', screen: 'about', transition: null });
    expect(nav.fired[0]).toMatchObject({ edgeId: null, from: 'edit', to: 'about', motionId: null, durationMs: 0 });
  });

  it('snaps a running transition by default when navigation arrives', () => {
    const rt = createFlowRuntime(makeProject());
    rt.dispatch({ type: 'button', control: 'button.HOME', action: 'press' }); // home -> menu, 200 ms
    rt.dispatch({ type: 'button', control: 'button.HOME', action: 'release' });
    rt.tick(50);
    // unrelated input does not disturb the transition
    expect(rt.dispatch({ type: 'encoder', control: 'encoder.0', action: 'cw' })).toMatchObject({ outcome: 'no_match', transition: { to: 'menu', startMs: 0 } });
    const s = rt.dispatch({ type: 'button', control: 'button.HOME', action: 'press' }); // menu -> home (cut)
    expect(s).toMatchObject({ outcome: 'navigated', screen: 'home', transition: null });
    expect(s.notes.join(' ')).toMatch(/cut short/);
    expect(rt.tick(1000)).toEqual([]);
  });

  it('can ignore navigation during a transition, still applying variable updates', () => {
    const rt = createFlowRuntime(makeProject(), { duringTransition: 'ignore' });
    rt.dispatch({ type: 'button', control: 'button.HOME', action: 'press' });
    rt.tick(50);
    rt.dispatch({ type: 'button', control: 'button.HOME', action: 'release' });
    const ignored = rt.dispatch({ type: 'button', control: 'button.HOME', action: 'press' });
    expect(ignored).toMatchObject({ outcome: 'ignored', screen: 'menu', transition: { to: 'menu', startMs: 0 } });
    expect(rt.dispatch({ type: 'state', name: 'mode', value: 1 }).variableUpdates).toHaveLength(1);
    expect(rt.tick(1000).map((x) => x.event)).toEqual(['transition end']);
    expect(rt.getState().screen).toBe('menu');
    expect(rt.dispatch({ type: 'button', control: 'button.EDIT', action: 'press' }).screen).toBe('edit');
  });

  it('can queue the latest navigation until the transition ends', () => {
    const rt = createFlowRuntime(makeProject(), { duringTransition: 'queue' });
    rt.dispatch({ type: 'button', control: 'button.HOME', action: 'press' });
    rt.dispatch({ type: 'state', name: 'mode', value: 1 });
    rt.tick(50);
    expect(rt.dispatch({ type: 'button', control: 'button.EDIT', action: 'press' })).toMatchObject({ outcome: 'queued', screen: 'menu' });
    const steps = rt.tick(150);
    expect(steps).toHaveLength(1);
    expect(steps[0]).toMatchObject({ timeMs: 200, event: 'transition end', outcome: 'navigated', screen: 'edit', transition: { edgeId: 'e_menu_edit', startMs: 200, durationMs: 300 } });
    expect(rt.tick(300).map((x) => [x.timeMs, x.event, x.outcome])).toEqual([[500, 'transition end', 'completed']]);
  });

  it('never fires edges that failed to compile and lists them as problems', () => {
    const p = makeProject((q) => {
      q.flow.edges = [
        edge('bad_cond', 'home', 'menu', { type: 'button', ref: 'button.HOME' }, { condition: 'mode = 1' }),
        edge('bad_var', 'home', 'menu', { type: 'button', ref: 'button.HOME' }, { condition: 'ghost' }),
        edge('bad_screen', 'home', 'nowhere', { type: 'button', ref: 'button.HOME' }),
        edge('bad_trigger', 'home', 'menu', { type: 'timer', event: 'x' }),
        edge('bad_motion', 'home', 'edit', { type: 'button', ref: 'button.EDIT' }, { motionId: 'gone' }),
      ];
    });
    const rt = createFlowRuntime(p);
    expect(rt.problems.map((x) => [x.edgeId, x.code])).toEqual([
      ['bad_cond', 'invalid_condition'], ['bad_var', 'unknown_variable'], ['bad_screen', 'edge_missing_screen'],
      ['bad_trigger', 'invalid_trigger'], ['bad_motion', 'unknown_motion'],
    ]);
    expect(rt.dispatch({ type: 'button', control: 'button.HOME', action: 'press' }).outcome).toBe('no_match');
    expect(rt.tick(100000)).toEqual([]);
    // a missing motion degrades to a cut — reported, not silent
    expect(rt.dispatch({ type: 'button', control: 'button.EDIT', action: 'press' })).toMatchObject({ screen: 'edit', transition: null });
  });

  it('is deterministic and resettable', () => {
    const p = makeProject((q) => {
      q.flow.edges.push(edge('e_menu_timeout', 'menu', 'home', { type: 'timer', event: '700' }, { motionId: 'm_fade' }));
      q.motions.m_cut = motion('m_cut', { kind: 'none' });
    });
    const script: FlowScriptItem[] = [
      press('button.HOME'), tick(30), release('button.HOME'), { type: 'state', name: 'mode', value: 1 }, tick(170),
      press('button.EDIT'), tick(10), press('button.HOME'), tick(2000), press('button.HOME'), tick(2000),
    ];
    const a = simulateFlow(p, script);
    const b = simulateFlow(p, script);
    expect(a).toEqual(b);
    expect(a.visited).toEqual(['home', 'menu', 'edit', 'home', 'menu', 'home']);
    const rt = createFlowRuntime(p);
    rt.dispatch({ type: 'button', control: 'button.HOME', action: 'press' });
    rt.tick(123);
    rt.reset();
    expect(rt.getState()).toEqual({ timeMs: 0, screen: 'home', transition: null, variables: { mode: 0, shift: 0 }, held: [] });
    // a runtime without a start screen stays put
    const none = createFlowRuntime(makeProject((q) => { delete q.flow.initial; }));
    expect(none.getState().screen).toBeNull();
    expect(none.dispatch({ type: 'boot' }).outcome).toBe('no_match');
  });
});

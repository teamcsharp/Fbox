import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { ProjectStore, getHardwareProfile } from '@fm1box/project-model';
import { __setMirrorProject, getInspector, listPanels, useSelection } from '@fm1box/editor/ui';
import { validateFlow } from './flow';
import { FLOW_NODE_HEIGHT, autoLayoutFlow, buildFlowGraph, defaultTriggerFor, flowEdgeDetour, orderedScreenIds, summarizeFindings } from './flowview';
import { applyWidgetOverrides } from './motion';
import { edge, makeProject, motion, screen } from './test-helpers';
import { FlowEdgeInspector, FlowEditor, MotionInspector, TimelinePanel, buildArrangeCommand, motionCss, registerMotionUi } from './ui';

const fm1 = getHardwareProfile('fm1');
// Selection is passed as props: during a server render zustand hooks report their INITIAL state.
const html = (component: unknown, props: Record<string, unknown> = {}): string => renderToString(createElement(component as never, props as never));
const clearSelection = (): void => useSelection.setState({ screenId: null, widgetIds: [], flowEdgeId: null, motionId: null, focus: null });

afterEach(() => {
  __setMirrorProject(null);
  clearSelection();
});

describe('flow graph view model', () => {
  it('routes backward transitions below the nodes and self-transitions above them', () => {
    // forward edge: the caller draws the default curve
    expect(flowEdgeDetour({ sourceX: 100, sourceY: 50, targetX: 300, targetY: 50, selfLoop: false, parallelIndex: 0 })).toBeNull();
    const back = flowEdgeDetour({ sourceX: 600, sourceY: 100, targetX: 0, targetY: 100, selfLoop: false, parallelIndex: 0 })!;
    expect(back.path).toBe('M 600 100 C 760 274, -160 274, 0 100');
    expect(back.labelX).toBe(300);
    expect(back.labelY).toBe(100 + 0.75 * 174); // the curve's midpoint: clear of a node's lower edge
    expect(back.labelY).toBeGreaterThan(100 + FLOW_NODE_HEIGHT / 2);
    const second = flowEdgeDetour({ sourceX: 600, sourceY: 100, targetX: 0, targetY: 100, selfLoop: false, parallelIndex: 1 })!;
    expect(second.labelY).toBeGreaterThan(back.labelY); // parallel back edges do not share a label spot
    const self = flowEdgeDetour({ sourceX: 132, sourceY: 100, targetX: 0, targetY: 100, selfLoop: true, parallelIndex: 0 })!;
    expect(self.labelY).toBeLessThan(100 - FLOW_NODE_HEIGHT / 2);
    expect(self.path.startsWith('M 132 100 C')).toBe(true);
  });

  it('lays screens out in columns by distance from the start screen', () => {
    const p = makeProject();
    expect(orderedScreenIds(p)).toEqual(['home', 'menu', 'edit', 'about']);
    expect(autoLayoutFlow(p)).toEqual({ home: { x: 0, y: 0 }, menu: { x: 250, y: 0 }, edit: { x: 500, y: 0 }, about: { x: 750, y: 0 } });
    const fan = makeProject((q) => { q.flow.edges.push(edge('e2', 'home', 'about', { type: 'button', ref: 'button.SAVE' })); });
    expect(autoLayoutFlow(fan)).toMatchObject({ menu: { x: 250, y: 0 }, about: { x: 250, y: 210 }, edit: { x: 500, y: 0 } });
  });

  it('builds nodes and edges with labels, stored positions, findings and parallel-edge stacking', () => {
    const p = makeProject((q) => {
      q.flow.layout.menu = { x: 33, y: 44 };
      q.flow.edges.push(edge('e_dup', 'menu', 'edit', { type: 'button', ref: 'button.EDIT' }, { condition: 'mode==1' }));
      q.flow.edges.push(edge('e_gone', 'menu', 'nowhere', { type: 'button', ref: 'button.SAVE' }));
    });
    const g = buildFlowGraph(p, validateFlow(p, fm1), fm1);
    expect(g.nodes.map((n) => [n.id, n.x, n.y, n.autoPlaced, n.initial])).toEqual([
      ['home', 0, 0, true, true], ['menu', 33, 44, false, false], ['edit', 500, 0, true, false], ['about', 750, 0, true, false],
    ]);
    expect(g.nodes.find((n) => n.id === 'about')).toMatchObject({ warnings: 1, errors: 0, kind: 'dialog', name: 'About' });
    expect(g.edges.map((e) => [e.id, e.label, e.severity, e.parallelIndex, e.parallelCount])).toEqual([
      ['e_home_menu', 'HOME ~ m_slide', null, 0, 1],
      ['e_menu_edit', 'EDIT [mode == 1] ~ m_fade', null, 0, 2],
      ['e_menu_home', 'HOME', null, 0, 1],
      ['e_edit_home', 'HOME', null, 0, 1],
      ['e_dup', 'EDIT [mode == 1]', 'error', 1, 2],
    ]);
    expect(g.dangling.map((e) => e.id)).toEqual(['e_gone']);
    expect(summarizeFindings(validateFlow(p, fm1))).toBe('2 errors, 1 warning');
    expect(summarizeFindings([])).toBe('');
  });

  it('picks a trigger for a new transition that is not already used from that screen', () => {
    const p = makeProject();
    const first = defaultTriggerFor(p, fm1, 'about');
    expect(first).toEqual({ type: 'button', ref: fm1.controls.find((c) => c.type === 'button')!.id, event: 'press' });
    const fromHome = defaultTriggerFor(p, fm1, 'home');
    expect(fromHome.type).toBe('button');
    expect(fromHome.ref).not.toBe('button.HOME');
    expect(validateFlow(makeProject((q) => { q.flow.edges.push({ id: 'n', from: 'home', to: 'about', trigger: fromHome }); }), fm1).filter((f) => f.edgeId === 'n')).toEqual([]);
    expect(defaultTriggerFor(p, null, 'home')).toEqual({ type: 'timer', ref: '', event: '1000' });
  });

  it('arranging is one command that undoes cleanly', () => {
    const p = makeProject();
    const store = new ProjectStore(p);
    const command = buildArrangeCommand(p);
    expect(command.ops).toHaveLength(4);
    store.apply(command);
    expect(store.project.flow.layout).toEqual(autoLayoutFlow(p));
    expect(store.history()).toHaveLength(1);
    store.undo();
    expect(store.project.flow.layout).toEqual({});
  });

  it('applies widget overrides without touching unrelated screens', () => {
    const p = makeProject((q) => {
      const w = (id: string, children?: any[]) => ({ id, type: 'rect' as const, name: id, x: 1, y: 2, w: 10, h: 10, visible: true, locked: false, props: { frame: 0 }, bindings: {}, ...(children ? { children } : {}) });
      q.screens.home!.widgets.push(w('a'), w('g', [w('b')]));
    });
    const same = applyWidgetOverrides(p, 'home', { zz: { x: 5 } });
    expect(same).toBe(p);
    expect(applyWidgetOverrides(p, 'home', {})).toBe(p);
    const out = applyWidgetOverrides(p, 'home', { a: { x: 50, w: 20 }, b: { y: 9, frame: 3 } });
    expect(out).not.toBe(p);
    expect(out.screens.menu).toBe(p.screens.menu);
    expect(out.screens.home!.widgets[0]).toMatchObject({ id: 'a', x: 50, y: 2, w: 20 });
    expect(out.screens.home!.widgets[1]!.children![0]).toMatchObject({ id: 'b', y: 9, props: { frame: 3 } });
    expect(p.screens.home!.widgets[0]!.x).toBe(1); // input untouched
  });
});

describe('panels (server render smoke tests)', () => {
  it('registers panels and inspectors', () => {
    registerMotionUi();
    const mine = listPanels().filter((p) => p.id.startsWith('motion.'));
    expect(mine.map((p) => [p.id, p.location, p.workspaces])).toEqual([
      ['motion.flowEditor', 'center', ['motion']],
      ['motion.timeline', 'bottom', ['motion']],
      ['motion.flowEditor.screens', 'bottom', ['screens']],
      ['motion.timeline.screens', 'bottom', ['screens']],
    ]);
    // the timeline is the front bottom tab of the Motion workspace: ahead of panels registered for every
    // workspace (the build log uses order 20)
    expect(mine.find((p) => p.id === 'motion.timeline')!.order).toBeLessThan(20);
    expect(getInspector('flowEdge')).toBe(FlowEdgeInspector);
    expect(getInspector('motion')).toBe(MotionInspector);
    expect(motionCss).toContain('.fm-motion-node');
    expect(motionCss).not.toMatch(/url\(|@import|https?:/); // no remote assets under the app CSP
    for (const v of ['--fm-bg', '--fm-panel', '--fm-border', '--fm-text', '--fm-muted', '--fm-accent', '--fm-danger', '--fm-ok', '--fm-warn']) expect(motionCss).toContain(`var(${v}`);
  });

  it('every panel renders an empty state without a project', () => {
    for (const c of [FlowEditor, TimelinePanel, FlowEdgeInspector, MotionInspector]) expect(html(c)).toContain('fm-empty');
  });

  it('FlowEditor renders the graph shell with toolbar and validation summary', () => {
    __setMirrorProject(makeProject());
    const out = html(FlowEditor);
    expect(out).toContain('data-panel="motion.flowEditor"');
    expect(out).toContain('Simulate');
    expect(out).toContain('Set as start');
    expect(out).toContain('1 warning');
    expect(out).toContain('react-flow');
    __setMirrorProject(makeProject((p) => { p.flow.edges.push(edge('dup', 'home', 'about', { type: 'button', ref: 'button.HOME' })); }));
    expect(html(FlowEditor)).toContain('1 error');
    __setMirrorProject(makeProject((p) => { p.screens = {}; p.screenOrder = []; p.flow.edges = []; delete p.flow.initial; }));
    expect(html(FlowEditor)).toContain('No screens yet');
  });

  it('FlowEdgeInspector shows trigger controls from the hardware profile, the condition and the motion', () => {
    __setMirrorProject(makeProject());
    expect(html(FlowEdgeInspector)).toContain('No transition selected');
    const out = html(FlowEdgeInspector, { edgeId: 'e_menu_edit' });
    expect(out).toContain('data-inspector="flowEdge"');
    expect(out).toContain('EDIT (button.EDIT)');
    expect(out).toContain('HOME (button.HOME)'); // every button of the profile is offered
    expect(out).toContain('F3 (key.00)'); // ... and the keys
    expect(out).toContain('value="mode == 1"');
    expect(out).toContain('m_fade');
    expect(out).toContain('expensive');
    expect(out).toContain('State variables');
    expect(out).toContain('Delete transition');
    expect(out).not.toContain('role="alert"');
  });

  it('FlowEdgeInspector shows live problems for a broken transition', () => {
    __setMirrorProject(makeProject((p) => {
      p.flow.edges.push(edge('bad', 'home', 'about', { type: 'button', ref: 'button.TURBO', event: 'smash' }, { condition: 'mode = 1', motionId: 'gone' }));
    }));
    const out = html(FlowEdgeInspector, { edgeId: 'bad' });
    expect(out).toContain('button.TURBO (unknown)');
    expect(out).toContain('role="alert"');
    expect(out).toContain('Use &quot;==&quot; to compare');
    expect(out).toContain('gone (missing)');
    expect(out).toContain('Problems');
  });

  it('FlowEdgeInspector renders each trigger type', () => {
    const triggers = [
      { type: 'encoder', ref: 'encoder.0', event: 'cw' }, { type: 'midi', ref: 'cc:74', event: 'change' }, { type: 'midi', ref: 'note', event: 'off' },
      { type: 'timer', ref: 'idle', event: '5000' }, { type: 'state', ref: 'mode', event: 'change' }, { type: 'boot', ref: '', event: 'press' },
    ] as const;
    const expected = ['SELECT (encoder.0)', 'MIDI message', 'Note event', 'only while idle', 'fires when the value changes', 'boot'];
    triggers.forEach((trigger, i) => {
      __setMirrorProject(makeProject((p) => { p.flow.edges.push({ id: 't', from: 'home', to: 'about', trigger: { ...trigger } }); }));
      expect([trigger.type, html(FlowEdgeInspector, { edgeId: 't' }).includes(expected[i]!)]).toEqual([trigger.type, true]);
    });
  });

  it('MotionInspector shows the estimate, labelled as inferred, and where the motion is used', () => {
    __setMirrorProject(makeProject());
    const out = html(MotionInspector, { motionId: 'm_fade' });
    expect(out).toContain('data-inspector="motion"');
    expect(out).toContain('Cost on device (estimate)');
    expect(out).toContain('data-confidence="inferred"');
    expect(out).toContain('expensive');
    expect(out).toContain('Blends up to 57600 pixels per frame');
    expect(out).toContain('Use wipe down');
    expect(out).toContain('Used by 1 transition');
    expect(out).toContain('Convert to keyframes');
    expect(html(MotionInspector, { motionId: 'ghost' })).toContain('No motion selected');
  });

  it('TimelinePanel renders for a selected motion or the motion of a selected transition', () => {
    __setMirrorProject(makeProject());
    expect(html(TimelinePanel)).toContain('No motion selected');
    const out = html(TimelinePanel, { motionId: 'm_slide' });
    expect(out).toContain('data-panel="motion.timeline"');
    expect(out).toContain('data-motion="m_slide"');
    expect(out).toContain('aria-label="Transition preview"');
    expect(out).toContain('aria-label="Timeline tracks and keyframes"');
    expect(out).toContain('0 / 200 ms');
    expect(out).toContain('ok · est.');
    expect(out).toContain('Home → Menu');
    expect(html(TimelinePanel, { edgeId: 'e_menu_edit' })).toContain('data-motion="m_fade"');
    const cut = html(TimelinePanel, { edgeId: 'e_menu_home' });
    expect(cut).toContain('This transition is a cut');
    expect(cut).toContain('Add a slide motion');
  });

  it('TimelinePanel flags motions the device cannot play and sprite layers it cannot preview', () => {
    __setMirrorProject(makeProject((p) => {
      p.screens.extra = screen('extra');
      p.motions.m_bad = motion('m_bad', { kind: 'custom', tracks: [{ target: 'to', property: 'w', keyframes: [{ t: 0, value: 0, easing: 'linear' }, { t: 200, value: 240, easing: 'linear' }] }] });
      p.assets.spark = { id: 'spark', name: 'spark', kind: 'sprite', path: 'spark.bin', bytes: 0, width: 16, height: 16, frames: 4 };
      p.motions.m_sprite = motion('m_sprite', { kind: 'sprite', spriteAssetId: 'spark' });
    }));
    const bad = html(TimelinePanel, { motionId: 'm_bad' });
    expect(bad).toContain('unsupported · est.');
    expect(bad).toContain('1 problem');
    expect(bad).toContain('previewing the first two screens');
    expect(html(TimelinePanel, { motionId: 'm_sprite' })).toContain('sprite layer not shown');
  });
});

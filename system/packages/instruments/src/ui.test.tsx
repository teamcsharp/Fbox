/**
 * Panels and inspectors: server-render smoke tests against the project mirror, plus the pure view-model
 * helpers that build the editor's commands.
 */
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { __setMirrorProject, getInspector, listPanels, useSelection } from '@fm1box/editor/ui';
import { ProjectStore, createEmptyProject, type Project } from '@fm1box/project-model';
import { dspCmd } from './commands';
import {
  DSP_NODE_MIME, DspGraphEditor, GraphInspector, INSTRUMENT_MIME, InstrumentInspector, InstrumentLibrary, NodeInspector, instrumentsCss, registerInstrumentsUi,
} from './ui';
import {
  addCatalogEntryCommand, addNodeCommand, buildGraphView, connectCommand, deleteSelectionCommand, exposeNodeParamCommand, formatBytes, formatParamValue,
  handleKind, newInstrumentCommand, normToParam, paramStep, paramToNorm,
} from './ui-model';

// Selection is passed as props: during a server render zustand hooks report their INITIAL state.
const html = (component: unknown, props: Record<string, unknown> = {}): string => renderToString(createElement(component as never, props as never));

/** A project with an FM1box instrument (subBass), an official engine and one more graph instrument. */
function project(): { p: Project; bass: { instrumentId: string; graphId: string }; dx7: string; store: ProjectStore } {
  const store = new ProjectStore(createEmptyProject('UI', 'prj_ui', new Date(0)));
  const bass = addCatalogEntryCommand(store.project, 'fm1box.subBass');
  store.apply(bass.command);
  const dx7 = addCatalogEntryCommand(store.project, 'official.dx7');
  store.apply(dx7.command);
  const pluck = addCatalogEntryCommand(store.project, 'fm1box.pluck');
  store.apply(pluck.command);
  return { p: store.project, bass: { instrumentId: bass.instrumentId, graphId: bass.graphId! }, dx7: dx7.instrumentId, store };
}

afterEach(() => {
  __setMirrorProject(null);
  useSelection.setState({ screenId: null, widgetIds: [], graphId: null, nodeIds: [], instrumentId: null, focus: null });
});

describe('registration', () => {
  it('registers the graph editor, the library and the three inspectors', () => {
    registerInstrumentsUi();
    const panels = listPanels();
    expect(panels.find((x) => x.id === 'instruments.graphEditor')).toMatchObject({ location: 'center', workspaces: ['dsp', 'instruments'], component: DspGraphEditor });
    expect(panels.find((x) => x.id === 'instruments.library')).toMatchObject({ location: 'left', workspaces: ['instruments', 'dsp', 'screens'], component: InstrumentLibrary });
    expect(getInspector('instrument')).toBe(InstrumentInspector);
    expect(getInspector('node')).toBe(NodeInspector);
    expect(getInspector('graph')).toBe(GraphInspector);
    expect(instrumentsCss).toContain('.fm-dsp-node');
    expect(DSP_NODE_MIME).toBe('application/x-fm1box-dsp-node');
    expect(INSTRUMENT_MIME).toBe('application/x-fm1box-instrument');
  });
});

describe('DspGraphEditor', () => {
  it('shows empty states without a project or without graphs', () => {
    expect(html(DspGraphEditor)).toContain('No project open');
    __setMirrorProject(createEmptyProject('Empty', 'e', new Date(0)));
    const out = html(DspGraphEditor);
    expect(out).toContain('No DSP graph yet');
    expect(out).toContain('New instrument');
  });

  it('renders nodes with typed ports, parameter sliders, cost and a validation badge', () => {
    const { p, bass } = project();
    __setMirrorProject(p);
    const out = html(DspGraphEditor, { graphId: bass.graphId, fixedSize: { width: 1600, height: 900 } });
    expect(out).toContain('data-panel="instruments.graphEditor"');
    expect(out).toContain(`data-graph="${bass.graphId}"`);
    for (const node of ['note', 'saw', 'filter', 'vca', 'out']) expect(out, node).toContain(`data-node="${node}"`);
    expect(out).toContain('data-type="filter.ladder"');
    expect(out).toContain('data-kind="audio"');
    expect(out).toContain('data-kind="control"');
    expect(out).toContain('data-kind="event"');
    expect(out).toContain('aria-label="filter Cutoff"');   // in-node parameter slider
    expect(out).toContain('graph valid');
    expect(out).toMatch(/\d+ ops\/frame/);
    expect(out).toContain('data-confidence="inferred"');   // cost is an estimate and says so
    expect(out).toContain('aria-label="Polyphony"');
    expect(out).not.toContain('Audition');                 // twin.audition is not registered: no preview button
  });

  it('shows the error count when the graph is invalid', () => {
    const { store, bass } = project();
    const g = store.project.graphs[bass.graphId]!;
    store.apply(deleteSelectionCommand(store.project, g, ['vca'], [])!);
    __setMirrorProject(store.project);
    const out = html(DspGraphEditor, { graphId: bass.graphId });
    expect(out).toMatch(/\d errors?</);
    expect(out).not.toContain('graph valid');
    expect(out).not.toContain('data-node="vca"');
  });
});

describe('InstrumentLibrary', () => {
  it('lists FM1box instruments, official and community engines with tier, licence and provenance, plus project instruments', () => {
    const { p, bass } = project();
    __setMirrorProject(p);
    const out = html(InstrumentLibrary);
    expect(out).toContain('data-panel="instruments.library"');
    expect(out).toContain('FM1box instruments (8)');
    expect(out).toContain('Official firmware engines (6)');
    expect(out).toContain('Community firmware engines (6)');
    expect(out).toContain('data-entry="fm1box.fmBell" data-tier="fm1box-builtin"');
    expect(out).toContain('data-entry="official.drum808" data-tier="official"');
    expect(out).toContain('proprietary on device');
    expect(out).toContain('GPL-3.0-only WITH GPL-3.0-linking-exception');
    expect(out).toContain('data-entry="felucca.wheel" data-tier="community"');
    expect(out).toContain('In this project (3)');
    expect(out).toContain(`data-instrument="${bass.instrumentId}"`);
    // an FM1box instrument row never carries the "official" badge
    const bellRow = out.slice(out.indexOf('data-entry="fm1box.fmBell"'), out.indexOf('data-entry="fm1box.fmKeys"'));
    expect(bellRow).toContain('FM1box');
    expect(bellRow).not.toContain('>official<'); // no official badge (its tooltip says it is NOT an official engine)
    expect(bellRow).toContain('Not an engine of the official firmware');
    const nodesOnly = html(InstrumentLibrary, { initialFilter: 'node' });
    expect(nodesOnly).toContain('data-entry="filter.svf"');
    expect(nodesOnly).toContain('Nodes · physical (1)');
    expect(nodesOnly).not.toContain('data-entry="official.dx7"');
  });
});

describe('inspectors', () => {
  it('InstrumentInspector: parameters, presets and provenance of a graph instrument', () => {
    const { p, bass } = project();
    __setMirrorProject(p);
    expect(html(InstrumentInspector)).toContain('No instrument selected');
    const out = html(InstrumentInspector, { instrumentId: bass.instrumentId });
    expect(out).toContain('data-inspector="instrument"');
    expect(out).toContain('Edit graph');
    for (const name of ['Cutoff', 'Resonance', 'Env decay', 'Glide', 'Drive']) expect(out, name).toContain(name);
    expect(out).toContain('data-graph-param="cutoff"');
    expect(out).toContain('aria-label="Cutoff MIDI CC"');
    for (const preset of ['sub', 'acid', 'round']) expect(out).toContain(`data-preset="${preset}"`);
    expect(out).toContain('Presets (3)');
    expect(out).toContain('FM1box');
    expect(out).toContain('data-confidence="verified-source"');
  });

  it('InstrumentInspector: an official engine is shown as a firmware reference with evidence and unknowns', () => {
    const { p, dx7 } = project();
    __setMirrorProject(p);
    const out = html(InstrumentInspector, { instrumentId: dx7 });
    expect(out).toContain('Engine (firmware reference)');
    expect(out).toContain('proprietary-on-device');
    expect(out).toContain('open-source-simulator');
    expect(out).toContain('GROOVE_DX7');
    expect(out).toContain('FM1box has no DSP graph for this engine');
    expect(out).not.toContain('Edit graph');
    expect(out).toContain('official');
  });

  it('NodeInspector: all parameters with expose buttons, compile-time and modulation badges, cost estimate', () => {
    const { store } = project();
    const pluck = Object.values(store.project.graphs).find((g) => g.name === 'String Pluck')!;
    __setMirrorProject(store.project);
    expect(html(NodeInspector, { graphId: pluck.id })).toContain('No node selected');
    const out = html(NodeInspector, { graphId: pluck.id, nodeId: 'delay' });
    expect(out).toContain('data-inspector="node"');
    expect(out).toContain('fx.delay');
    for (const param of ['time', 'feedback', 'damp', 'mix', 'maxMs']) expect(out).toContain(`data-param="${param}"`);
    expect(out).toContain('compile-time');
    expect(out).toContain('exposed: echo');
    expect(out).toContain('Expose');
    expect(out).toContain('Estimated cost');
    expect(out).toContain('global');
    const pad = addCatalogEntryCommand(store.project, 'fm1box.wavePad');
    store.apply(pad.command);
    __setMirrorProject(store.project);
    const osc = html(NodeInspector, { graphId: pad.graphId, nodeId: 'oscA' }); // an LFO edge modulates its "position" parameter
    expect(osc).toContain('modulated');
    expect(osc).toContain('exposed: position');
    expect(osc).toContain('per voice');
  });

  it('GraphInspector: validation, voice plan, resource use against the profile (unknown CPU limit stays unknown), exposed parameters', () => {
    const { p, bass } = project();
    __setMirrorProject(p);
    const out = html(GraphInspector, { graphId: bass.graphId });
    expect(out).toContain('data-inspector="graph"');
    expect(out).toContain('1 voice · legato');
    expect(out).toContain('Estimated target resources');
    expect(out).toContain('limit unknown');
    expect(out).toContain('data-confidence="unknown"');
    expect(out).toContain('Exposed parameters (5)');
    expect(out).toContain('aria-label="Remove exposed parameter"');
    expect(out).toContain('Nothing here has been measured');
    expect(out).not.toContain('Generate C'); // tool buttons appear only when the tools are registered
  });
});

describe('view model', () => {
  it('maps parameters to slider positions and back along their curve, and formats values', () => {
    const cutoff = { min: 20, max: 20000, curve: 'log' as const, unit: 'Hz' };
    expect(paramToNorm(cutoff, 20)).toBe(0);
    expect(paramToNorm(cutoff, 20000)).toBeCloseTo(1, 10);
    expect(paramToNorm(cutoff, 632.5)).toBeCloseTo(0.5, 3); // geometric middle
    expect(normToParam(cutoff, 0.5)).toBeCloseTo(632.5, 0);
    for (const v of [20, 100, 1000, 12345]) expect(normToParam(cutoff, paramToNorm(cutoff, v)) / v).toBeCloseTo(1, 2);
    const mode = { min: 0, max: 2, type: 'enum', options: ['poly', 'mono', 'legato'] };
    expect(normToParam(mode, 0.6)).toBe(1);
    expect(formatParamValue(mode, 2)).toBe('legato');
    expect(formatParamValue(cutoff, 1234.5)).toBe('1235 Hz');
    expect(formatParamValue({ min: 0, max: 1 }, 0.25)).toBe('0.250');
    expect(formatParamValue({ min: 0, max: 1, type: 'bool' }, 1)).toBe('on');
    expect(paramStep(cutoff)).toBe(1);
    expect(paramStep({ min: 0, max: 1 })).toBe(0.001);
    expect(paramStep(mode)).toBe(1);
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(123368)).toBe('120.5 KiB');
  });

  it('builds the graph view: connected ports, modulated and exposed parameters, edge labels, scopes and cost', () => {
    const { p, bass } = project();
    const view = buildGraphView(p, p.graphs[bass.graphId]!);
    expect(view.errors).toBe(0);
    const filter = view.nodes.find((n) => n.id === 'filter')!;
    expect(filter.inputs.map((i) => [i.id, i.kind, i.connected])).toEqual([['in', 'audio', true], ['mod', 'control', true], ['pitch', 'control', true]]);
    expect(filter.params.find((x) => x.def.id === 'cutoff')).toMatchObject({ value: 220, exposedAs: 'cutoff', modulated: false });
    expect(filter.scope).toBe('voice');
    expect(filter.cost!.opsPerSample).toBeGreaterThan(10);
    expect(view.nodes.find((n) => n.id === 'out')!.scope).toBe('global');
    const mod = view.edges.find((e) => e.target === 'filter' && e.targetHandle === 'in:mod')!;
    expect(mod).toMatchObject({ kind: 'control', label: '×3', sourceHandle: 'out:out', broken: false });
    expect(view.edges.find((e) => e.target === 'vca' && e.targetHandle === 'in:in')!.label).toBeNull();
    expect(handleKind(p, p.graphs[bass.graphId]!, 'filter', 'in:cutoff')).toBe('control'); // parameters are control inputs
    expect(handleKind(p, p.graphs[bass.graphId]!, 'note', 'in:mode')).toBeNull();          // compile-time parameters are not
    expect(handleKind(p, p.graphs[bass.graphId]!, 'note', 'out:trig')).toBe('event');
  });

  it('connects with type checking and explains refusals', () => {
    const { store, bass } = project();
    const g = () => store.project.graphs[bass.graphId]!;
    const bad = connectCommand(store.project, g(), { source: 'aenv', sourceHandle: 'out:out', target: 'out', targetHandle: 'in:in' });
    expect('problem' in bad && bad.problem).toMatchObject({ code: 'type_mismatch' });
    expect('problem' in bad && bad.problem.hint).toContain('mod.c2a');
    const loop = connectCommand(store.project, g(), { source: 'drive', sourceHandle: 'out:out', target: 'filter', targetHandle: 'in:in' });
    expect('problem' in loop && loop.problem.code).toBe('illegal_cycle');
    const dup = connectCommand(store.project, g(), { source: 'saw', sourceHandle: 'out:out', target: 'mix', targetHandle: 'in:in1' });
    expect('problem' in dup && dup.problem.code).toBe('conflict');
    const ok = connectCommand(store.project, g(), { source: 'aenv', sourceHandle: 'out:out', target: 'filter', targetHandle: 'in:res', amount: 0.2 });
    if ('problem' in ok) throw new Error(ok.problem.message);
    store.apply(ok.command);
    expect(g().edges.at(-1)).toMatchObject({ kind: 'control', amount: 0.2, to: { node: 'filter', port: 'res' } });
    store.apply(dspCmd.setEdgeAmount(store.project, g().id, ok.edge.id, 0.5, 'k'));
    store.apply(dspCmd.setEdgeAmount(store.project, g().id, ok.edge.id, 0.6, 'k'));
    expect(g().edges.at(-1)!.amount).toBe(0.6);
    store.undo(); // the two coalesced amount edits are one undo step
    expect(g().edges.at(-1)!.amount).toBe(0.2);
  });

  it('adds nodes with unique ids, deletes selections with their edges, and exposes parameters', () => {
    const { store, bass } = project();
    const g = () => store.project.graphs[bass.graphId]!;
    const a = addNodeCommand(store.project, g(), 'osc.saw', { x: 10.4, y: 20.6 });
    if ('problem' in a) throw new Error(a.problem);
    expect(a.nodeId).toBe('saw2');
    store.apply(a.command);
    expect(g().nodes.at(-1)).toMatchObject({ id: 'saw2', type: 'osc.saw', pos: { x: 10, y: 21 } });
    expect(addNodeCommand(store.project, g(), 'out.stereo', { x: 0, y: 0 })).toEqual({ problem: 'The graph already has an output node; exactly one is allowed.' });
    expect('problem' in addNodeCommand(store.project, g(), 'nope.x', { x: 0, y: 0 })).toBe(true);

    const exposed = exposeNodeParamCommand(store.project, g(), 'saw2', 'gain');
    if ('problem' in exposed) throw new Error(exposed.problem);
    store.apply(exposed.command);
    expect(g().params.at(-1)).toMatchObject({ id: 'gain', min: 0, max: 2, default: 1, targets: [{ node: 'saw2', param: 'gain' }] });
    expect(exposeNodeParamCommand(store.project, g(), 'note', 'mode')).toEqual({ problem: 'note.mode is a compile-time parameter and cannot be exposed.' });
    const again = exposeNodeParamCommand(store.project, g(), 'filter', 'cutoff');
    expect('id' in again && again.id).toBe('filter_cutoff'); // "cutoff" is taken

    const edgesBefore = g().edges.length;
    const del = deleteSelectionCommand(store.project, g(), ['filter', 'saw2'], [])!;
    expect(del.label).toBe('Delete 2 nodes');
    store.apply(del);
    expect(g().nodes.map((n) => n.id)).not.toContain('filter');
    expect(g().edges.length).toBe(edgesBefore - 4);
    expect(g().params.find((x) => x.id === 'cutoff')!.targets).toEqual([]);
    expect(g().params.find((x) => x.id === 'gain')!.targets).toEqual([]);
    expect(deleteSelectionCommand(store.project, g(), ['ghost'], [])).toBeNull();
    store.undo();
    expect(g().edges.length).toBe(edgesBefore);
    expect(g().params.find((x) => x.id === 'cutoff')!.targets).toHaveLength(1);
  });

  it('creates instruments from the catalogue and from scratch', () => {
    const store = new ProjectStore(createEmptyProject('N', 'n', new Date(0)));
    const blank = newInstrumentCommand(store.project);
    store.apply(blank.command);
    expect(store.project.instruments[blank.instrumentId]).toMatchObject({ name: 'New instrument', kind: 'graph', graphId: blank.graphId });
    expect(store.project.graphs[blank.graphId]!.nodes.map((n) => n.type)).toEqual(['out.stereo']);
    const second = newInstrumentCommand(store.project);
    store.apply(second.command);
    expect(store.project.instruments[second.instrumentId]!.name).toBe('New instrument 2');
    const bell = addCatalogEntryCommand(store.project, 'fm1box.fmBell');
    store.apply(bell.command);
    expect(store.project.instruments[bell.instrumentId]!.provenance).toMatchObject({ origin: 'fm1box-builtin', path: 'fm1box.fmBell' });
    expect(store.project.graphs[bell.graphId!]!.polyphony).toBe(8);
    expect(() => addCatalogEntryCommand(store.project, 'osc.sine')).toThrow(/node/);
    expect(store.history()).toHaveLength(3);
  });
});

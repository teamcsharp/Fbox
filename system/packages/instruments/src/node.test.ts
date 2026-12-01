/**
 * Instrument and DSP tools through a real ToolRegistry and ProjectStore, with a fake HostServices that
 * scopes files to a temporary project directory.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { cmd, createEmptyProject, ProjectStore, type ChangeSource, type Project } from '@fm1box/project-model';
import { DEFAULT_POLICY_SETTINGS, DefaultPolicy, ToolFailure, ToolRegistry, type HostServices, type ToolResult } from '@fm1box/tools';
import { CUSTOM_KERNELS_KEY } from './commands';
import { registerInstrumentsTools } from './node';
import { decodeWav, encodeWav } from './render';

const roots: string[] = [];
afterAll(() => { for (const r of roots) rmSync(r, { recursive: true, force: true, maxRetries: 3 }); });

interface Fake { host: HostServices; store: ProjectStore; dir: string; registry: ToolRegistry; sources: ChangeSource[] }

function setup(project: Project | null = createEmptyProject('Test', 'prj_test', new Date(0))): Fake {
  const dir = mkdtempSync(join(tmpdir(), 'fm1box-instruments-'));
  roots.push(dir);
  const store = project ? new ProjectStore(project) : null;
  const sources: ChangeSource[] = [];
  const need = (): ProjectStore => { if (!store) throw new ToolFailure({ code: 'no_project', message: 'No project is open.' }); return store; };
  const host = {
    getStore: () => store,
    requireStore: need,
    requireProject: () => need().project,
    requireProjectDir: () => { need(); return dir; },
    resolveInProject: (rel: string) => {
      const abs = resolve(dir, rel);
      const r = relative(dir, abs);
      if (r.startsWith('..') || isAbsolute(r)) throw new ToolFailure({ code: 'path_outside_project', message: `"${rel}" is outside the project` });
      return abs;
    },
    apply: (command: Parameters<HostServices['apply']>[0], ctx: Parameters<HostServices['apply']>[1]) => {
      const source: ChangeSource = typeof ctx === 'string' ? ctx : ctx?.source === 'agent' ? 'agent' : 'user';
      sources.push(source);
      try { return need().apply(command, { source }); } catch (e) { throw new ToolFailure({ code: 'invalid_change', message: e instanceof Error ? e.message : String(e) }); }
    },
    userDataDir: dir,
    cacheDir: (name: string) => { const d = join(dir, '.cache', name); mkdirSync(d, { recursive: true }); return d; },
    resourcesDir: dir,
    fetch: () => Promise.reject(Object.assign(new Error('offline'), { code: 'offline' })),
    isOffline: () => true,
    callRenderer: () => Promise.reject(new ToolFailure({ code: 'renderer_unavailable', message: 'no window' })),
    emit: () => undefined,
    log: () => undefined,
  } as unknown as HostServices;
  // the default policy with default agent grants: nothing here may need an approval prompt
  const registry = new ToolRegistry({ policy: new DefaultPolicy(() => DEFAULT_POLICY_SETTINGS) });
  registerInstrumentsTools(registry, host);
  return { host, store: store as ProjectStore, dir, registry, sources };
}

async function ok<T = any>(f: Fake, name: string, input: unknown = {}, source: 'user' | 'agent' = 'agent'): Promise<T> {
  const r = (await f.registry.invoke<T>(name, input, { source })) as ToolResult<T>;
  if (!r.ok) throw new Error(`${name} failed: ${r.error.code} ${r.error.message}`);
  return r.data;
}
async function err(f: Fake, name: string, input: unknown = {}) {
  const r = await f.registry.invoke(name, input, { source: 'agent' });
  if (r.ok) throw new Error(`${name} unexpectedly succeeded: ${JSON.stringify(r.data).slice(0, 200)}`);
  return r.error;
}
const size = (x: unknown) => JSON.stringify(x).length;

describe('registration', () => {
  it('registers the instrument and dsp tool families with JSON schemas', () => {
    const f = setup();
    const names = f.registry.list().map((t) => t.name);
    for (const n of ['instrument.catalog', 'instrument.describe', 'instrument.add', 'instrument.remove', 'instrument.setParam', 'instrument.savePreset', 'instrument.loadPreset',
      'dsp.listNodes', 'dsp.describeNode', 'dsp.getGraph', 'dsp.addNode', 'dsp.removeNode', 'dsp.connect', 'dsp.disconnect', 'dsp.setParam', 'dsp.exposeParam', 'dsp.validate',
      'dsp.estimate', 'dsp.render', 'dsp.compare', 'dsp.emitC']) expect(names, n).toContain(n);
    for (const t of f.registry.list()) {
      expect(t.origin).toBe('@fm1box/instruments');
      expect(t.description.length).toBeGreaterThan(40);
      expect((t.inputSchema as { type?: string }).type).toBe('object');
    }
    expect(f.registry.list({ family: 'dsp' }).filter((t) => t.readOnly).map((t) => t.name).sort()).toEqual(['dsp.compare', 'dsp.describeNode', 'dsp.estimate', 'dsp.getGraph', 'dsp.listNodes', 'dsp.validate']);
  });

  it('fails with no_project instead of crashing when nothing is open', async () => {
    const f = setup(null);
    expect((await err(f, 'dsp.getGraph', {})).code).toBe('no_project');
    expect((await err(f, 'instrument.add', { catalogId: 'fm1box.fmBell' })).code).toBe('no_project');
    // the catalogue and node library do not need a project
    expect((await ok(f, 'instrument.catalog', { tier: 'official' })).total).toBe(6);
    expect((await ok(f, 'dsp.describeNode', { type: 'filter.svf' })).outputs.map((o: { id: string }) => o.id)).toEqual(['lp', 'bp', 'hp']);
  });
});

describe('catalogue', () => {
  it('searches compactly and keeps official, community and FM1box entries apart', async () => {
    const f = setup();
    const all = await ok(f, 'instrument.catalog', { limit: 100 });
    expect(all.total).toBeGreaterThanOrEqual(8 + 6 + 6 + 47);
    expect(size(await ok(f, 'instrument.catalog', {}))).toBeLessThan(9000);
    const official = await ok(f, 'instrument.catalog', { tier: 'official' });
    expect(official.entries.map((e: { name: string }) => e.name)).toEqual(['DX7 FM', 'BASS 303', 'DRUM 808', 'PSG', 'PLUCK', 'SAMPLER']);
    for (const e of official.entries) expect(e).toMatchObject({ kind: 'engine', tier: 'official', device: 'proprietary-on-device' });
    const fm = await ok(f, 'instrument.catalog', { query: 'fm', kind: 'instrument' });
    expect(fm.entries.map((e: { id: string }) => e.id).sort()).toEqual(['fm1box.fmBell', 'fm1box.fmKeys']);
    for (const e of fm.entries) expect(e.tier).toBe('fm1box-builtin'); // an FM1box instrument is never labelled official
    const felucca = await ok(f, 'instrument.catalog', { tier: 'community' });
    expect(felucca.entries).toHaveLength(6);
    expect(felucca.entries[0]).toMatchObject({ license: 'MIT', device: 'not-on-official-firmware' });
    expect((await ok(f, 'instrument.catalog', { query: 'zzz-no-such' })).total).toBe(0);
  });

  it('describes catalogue entries with parameters, evidence and unknowns', async () => {
    const f = setup();
    const bass = await ok(f, 'instrument.describe', { id: 'official.bass303' });
    expect(bass).toMatchObject({ scope: 'catalog', tier: 'official', kind: 'engine', license: 'MIT' });
    expect(bass.params.map((p: { name: string }) => p.name)).toEqual(['Cutoff', 'Reso', 'EnvMod', 'Decay', 'Accent', 'Wave', 'Tune', 'Volume', 'Drive', 'DrvTyp', 'Slide', 'AccDec']);
    expect(bass.params.find((p: { name: string }) => p.name === 'DrvTyp')).toMatchObject({ max: 2, default: 1, options: ['Off', 'Soft', 'RAT'] });
    expect(bass.engine).toMatchObject({ kind: 'source', onDevice: 'proprietary-on-device', sourceForm: 'open-source-simulator', symbol: 'GROOVE_303', voices: 4 });
    expect(bass.engine.evidence.join('\n')).toContain('third_party/synth/bass303.c:15-18');
    expect(bass.engine.evidence.join('\n')).toContain('libfm1_engine.a');
    expect(bass.engine.unknowns.join(' ')).toContain('sealed_audio_api');
    expect(bass.targets.join(' ')).toContain('host-ts: unsupported');
    const drums = await ok(f, 'instrument.describe', { id: 'official.drum808' });
    expect(drums.parts.map((p: { id: string }) => p.id)).toEqual(['BD', 'SD', 'LT', 'MT', 'HT', 'RS', 'CP', 'CB', 'CY', 'OH', 'CH', 'KIT']);
    expect(drums.parts.map((p: { params: string[] }) => p.params.length)).toEqual([8, 10, 9, 9, 9, 9, 10, 8, 8, 8, 8, 3]);
    const bell = await ok(f, 'instrument.describe', { id: 'fm1box.fmBell' });
    expect(bell).toMatchObject({ tier: 'fm1box-builtin', kind: 'instrument' });
    expect(bell.cost.confidence).toBe('inferred');
    expect(bell.provenance.origin).toBe('fm1box-builtin');
    expect(bell.engine).toBeUndefined();
    expect((await err(f, 'instrument.describe', { id: 'nope' })).hint).toContain('instrument.catalog');
  });
});

describe('instruments', () => {
  it('adds a built-in instrument with its graph, edits parameters and presets, and removes it (agent-attributed, undoable)', async () => {
    const f = setup();
    const added = await ok(f, 'instrument.add', { catalogId: 'fm1box.subBass', name: 'Bass A' });
    expect(added).toMatchObject({ name: 'Bass A', kind: 'graph', tier: 'fm1box-builtin', polyphony: 1 });
    const inst = f.store.project.instruments[added.instrumentId]!, graph = f.store.project.graphs[added.graphId]!;
    expect(inst.graphId).toBe(graph.id);
    expect(inst.provenance?.origin).toBe('fm1box-builtin');
    expect(graph.nodes.length).toBe(added.nodes);
    expect(f.sources).toEqual(['agent']);
    expect(f.store.history()).toHaveLength(1); // instrument + graph in one undo step

    const set = await ok(f, 'instrument.setParam', { instrumentId: inst.id, param: 'cutoff', value: 999999 });
    expect(set).toMatchObject({ value: 20000, clamped: true });
    expect(f.store.project.graphs[graph.id]!.nodes.find((n) => n.id === 'filter')!.params.cutoff).toBe(20000);
    await ok(f, 'instrument.setParam', { instrumentId: inst.id, param: 'cutoff', value: 700 });
    expect((await err(f, 'instrument.setParam', { instrumentId: inst.id, param: 'wobble', value: 1 })).hint).toContain('cutoff');

    const saved = await ok(f, 'instrument.savePreset', { instrumentId: inst.id, name: 'My Bass' });
    expect(saved.values).toBe(5);
    expect(f.store.project.instruments[inst.id]!.presets.at(-1)).toMatchObject({ name: 'My Bass', values: { cutoff: 700 } });
    const loaded = await ok(f, 'instrument.loadPreset', { instrumentId: inst.id, presetId: 'acid' });
    expect(loaded).toMatchObject({ name: 'Acid', applied: 5 });
    expect(f.store.project.graphs[graph.id]!.params.find((x) => x.id === 'cutoff')!.default).toBe(400);
    await ok(f, 'instrument.loadPreset', { instrumentId: inst.id, presetId: saved.presetId });
    expect(f.store.project.graphs[graph.id]!.nodes.find((n) => n.id === 'filter')!.params.cutoff).toBe(700); // round trip
    expect((await err(f, 'instrument.loadPreset', { instrumentId: inst.id, presetId: 'none' })).hint).toContain('acid');

    const described = await ok(f, 'instrument.describe', { id: inst.id });
    expect(described).toMatchObject({ scope: 'project', kind: 'graph', graphId: graph.id });
    expect(described.params.find((x: { id: string }) => x.id === 'cutoff')).toMatchObject({ value: 700, cc: 74, targets: ['filter.cutoff'] });

    const second = await ok(f, 'instrument.add', { catalogId: 'fm1box.subBass', name: 'Bass A' });
    expect(second.name).toBe('Bass A 2');
    const removed = await ok(f, 'instrument.remove', { instrumentId: inst.id });
    expect(removed.graphRemoved).toBe(graph.id);
    expect(f.store.project.graphs[graph.id]).toBeUndefined();
    f.store.undo();
    expect(f.store.project.instruments[inst.id]!.presets.length).toBe(4);
    expect(f.store.project.graphs[graph.id]!.nodes.length).toBe(added.nodes);
  });

  it('adds official and community engines only as source references, never as FM1box graphs', async () => {
    const f = setup();
    const dx = await ok(f, 'instrument.add', { catalogId: 'official.dx7' });
    expect(dx).toMatchObject({ kind: 'source', tier: 'official', graphId: null, firmwareRefAdded: 'upstream-m-vave-fm1_open' });
    expect(dx.note).toContain('firmware code');
    const inst = f.store.project.instruments[dx.instrumentId]!;
    expect(inst.sourceRef).toMatchObject({ firmwareId: 'upstream-m-vave-fm1_open', symbol: 'GROOVE_DX7' });
    expect(f.store.project.firmware).toHaveLength(1);
    expect(f.store.project.firmware[0]).toMatchObject({ role: 'donor', capability: 'partial-source' });
    expect(Object.keys(f.store.project.graphs)).toHaveLength(0);
    const again = await ok(f, 'instrument.add', { catalogId: 'official.bass303' });
    expect(again.firmwareRefAdded).toBeUndefined(); // the firmware reference is added once
    expect(f.store.project.firmware).toHaveLength(1);
    expect(f.store.project.instruments[again.instrumentId]!.presets[0]!.values).toMatchObject({ cutoff: 64, volume: 96, drvtyp: 1 });
    const fel = await ok(f, 'instrument.add', { catalogId: 'felucca.analog' });
    expect(fel.tier).toBe('community');
    expect(f.store.project.instruments[fel.instrumentId]!.presets.map((p) => p.name)).toContain('ACID');
    // source engines cannot be rendered, edited as a graph, or emitted
    expect((await err(f, 'dsp.render', { instrumentId: dx.instrumentId })).code).toBe('unsupported');
    expect((await err(f, 'instrument.setParam', { instrumentId: dx.instrumentId, param: 'p134', value: 3 })).message).toContain('cannot render');
    expect((await err(f, 'dsp.emitC', { instrumentId: dx.instrumentId })).code).toBe('unsupported');
    expect((await err(f, 'instrument.add', { catalogId: 'osc.sine' })).hint).toContain('dsp.addNode');
  });
});

describe('graph editing', () => {
  async function blank(f: Fake): Promise<string> {
    f.store.apply(cmd.addGraph({ id: 'g1', name: 'Lead', polyphony: 4, nodes: [], edges: [], params: [] }));
    return 'g1';
  }

  it('lists and describes node types compactly', async () => {
    const f = setup();
    const list = await ok(f, 'dsp.listNodes', {});
    expect(list.count).toBe(47);
    expect(size(list)).toBeLessThan(9000);
    expect(list.categories).toContain('physical');
    const filters = await ok(f, 'dsp.listNodes', { category: 'filter' });
    expect(filters.nodes.map((n: { type: string }) => n.type)).toEqual(['filter.svf', 'filter.onepole', 'filter.ladder']);
    expect(filters.nodes[0]).toMatchObject({ in: ['in:audio', 'mod:control', 'pitch:control'], out: ['lp:audio', 'bp:audio', 'hp:audio'] });
    expect((await ok(f, 'dsp.listNodes', { query: 'karplus' })).nodes[0].type).toBe('phys.pluck');
    const d = await ok(f, 'dsp.describeNode', { type: 'fx.delay' });
    expect(d.params.find((p: { id: string }) => p.id === 'maxMs')).toMatchObject({ static: true, unit: 'ms' });
    expect(d.cost).toMatchObject({ confidence: 'inferred', bufferBytes: (Math.ceil(0.4 * 44100) + 4) * 4 });
    expect(d.targets.find((t: { target: string }) => t.target === 'target-c').status).toBe('unverified');
    expect(d.scope).toBe('global');
    expect((await err(f, 'dsp.describeNode', { type: 'filter.moog' })).hint).toContain('filter.ladder');
  });

  it('builds a playable synth step by step with type-checked connections', async () => {
    const f = setup();
    const g = await blank(f);
    const note = await ok(f, 'dsp.addNode', { graphId: g, type: 'midi.note', id: 'note' });
    expect(note.outputs).toContain('note.pitch:control');
    const osc = await ok(f, 'dsp.addNode', { graphId: g, type: 'osc.saw' });
    expect(osc.nodeId).toBe('saw');
    expect((await ok(f, 'dsp.addNode', { graphId: g, type: 'osc.saw' })).nodeId).toBe('saw2'); // unique ids
    await ok(f, 'dsp.removeNode', { graphId: g, nodeId: 'saw2' });
    await ok(f, 'dsp.addNode', { graphId: g, type: 'filter.svf', id: 'filter', params: { cutoff: 800, res: 0.4 } });
    await ok(f, 'dsp.addNode', { graphId: g, type: 'env.adsr', id: 'env', params: { release: 0.2 } });
    await ok(f, 'dsp.addNode', { graphId: g, type: 'mix.vca', id: 'vca' });
    await ok(f, 'dsp.addNode', { graphId: g, type: 'out.stereo', id: 'out' });
    expect((await err(f, 'dsp.addNode', { graphId: g, type: 'out.stereo' })).code).toBe('conflict');
    expect((await err(f, 'dsp.addNode', { graphId: g, type: 'osc.sqr' })).hint).toContain('osc.pulse');
    expect((await err(f, 'dsp.addNode', { graphId: g, type: 'osc.saw', params: { gain: 9 } })).code).toBe('out_of_range');
    expect((await err(f, 'dsp.addNode', { graphId: g, type: 'osc.saw', params: { volume: 1 } })).hint).toContain('gain (0..2)');
    expect((await err(f, 'dsp.addNode', { graphId: 'nope', type: 'osc.saw' })).hint).toContain('g1 ("Lead")');

    const link = await ok(f, 'dsp.connect', { graphId: g, from: 'note.pitch', to: 'saw.pitch' });
    expect(link).toMatchObject({ kind: 'control', link: 'note.pitch -> saw.pitch' });
    await ok(f, 'dsp.connect', { graphId: g, from: 'saw.out', to: 'filter.in' });
    await ok(f, 'dsp.connect', { graphId: g, from: 'note.gate', to: 'env.gate' });
    await ok(f, 'dsp.connect', { graphId: g, from: 'env.out', to: 'filter.mod', amount: 3 });
    await ok(f, 'dsp.connect', { graphId: g, from: 'filter.lp', to: 'vca.in' });
    await ok(f, 'dsp.connect', { graphId: g, from: 'env.out', to: 'vca.cv' });
    await ok(f, 'dsp.connect', { graphId: g, from: 'vca.out', to: 'out.in' });
    // rejected connections leave the graph untouched and explain themselves
    const edgesBefore = f.store.project.graphs.g1!.edges.length;
    const mismatch = await err(f, 'dsp.connect', { graphId: g, from: 'env.out', to: 'out.in' });
    expect(mismatch).toMatchObject({ code: 'type_mismatch', retryable: true });
    expect(mismatch.hint).toContain('mod.c2a');
    expect((await err(f, 'dsp.connect', { graphId: g, from: 'saw.out', to: 'filter.cutoff' })).hint).toContain('mod.follow');
    const loop = await err(f, 'dsp.connect', { graphId: g, from: 'vca.out', to: 'filter.in' });
    expect(loop.code).toBe('illegal_cycle');
    expect(loop.hint).toContain('fb.delay');
    expect((await err(f, 'dsp.connect', { graphId: g, from: 'saw.sub', to: 'filter.in' })).hint).toContain('out:audio');
    expect((await err(f, 'dsp.connect', { graphId: g, from: 'saw.out', to: 'filter.inn' })).code).toBe('unknown_port');
    expect((await err(f, 'dsp.connect', { graphId: g, from: 'saw.out', to: 'filter.in' })).code).toBe('conflict');
    expect((await err(f, 'dsp.connect', { graphId: g, from: 'sawout', to: 'filter.in' })).code).toBe('invalid_input');
    expect(f.store.project.graphs.g1!.edges.length).toBe(edgesBefore);

    const valid = await ok(f, 'dsp.validate', { graphId: g });
    expect(valid).toMatchObject({ ok: true, compiles: true, errors: [], warnings: [], voices: 4, mode: 'poly' });
    expect(valid.order.indexOf('note')).toBeLessThan(valid.order.indexOf('saw'));

    expect(await ok(f, 'dsp.setParam', { graphId: g, nodeId: 'filter', param: 'res', value: 0.7 })).toMatchObject({ node: 'filter', param: 'res', value: 0.7 });
    const range = await err(f, 'dsp.setParam', { graphId: g, nodeId: 'filter', param: 'cutoff', value: 5 });
    expect(range).toMatchObject({ code: 'out_of_range', retryable: true });
    expect(range.message).toContain('20..20000 Hz');
    expect((await err(f, 'dsp.setParam', { graphId: g, nodeId: 'note', param: 'mode', value: 0.5 })).hint).toContain('1=mono');
    expect(await ok(f, 'dsp.setParam', { graphId: g, nodeId: 'note', param: 'mode', value: 1 })).toMatchObject({ option: 'mono' });
    expect((await ok(f, 'dsp.validate', { graphId: g })).info.join(' ')).toContain('polyphony_ignored');
    await ok(f, 'dsp.setParam', { graphId: g, nodeId: 'note', param: 'mode', value: 0 });

    const exposed = await ok(f, 'dsp.exposeParam', { graphId: g, id: 'cutoff', name: 'Cutoff', targets: ['filter.cutoff'], cc: 74 });
    expect(exposed).toMatchObject({ range: [20, 20000], value: 800, cc: 74, replaced: false });
    expect((await ok(f, 'dsp.exposeParam', { graphId: g, id: 'reso', targets: ['filter.res'], cc: 74 })).warning).toContain('CC 74');
    expect((await err(f, 'dsp.exposeParam', { graphId: g, id: 'mode', targets: ['note.mode'] })).message).toContain('compile-time');
    expect((await err(f, 'dsp.exposeParam', { graphId: g, id: 'x', targets: ['filter.q'] })).code).toBe('not_found');
    await ok(f, 'dsp.exposeParam', { graphId: g, id: 'reso', remove: true });
    expect(f.store.project.graphs.g1!.params.map((p) => p.id)).toEqual(['cutoff']);

    const view = await ok(f, 'dsp.getGraph', { graphId: g });
    expect(view.nodes.find((n: { id: string }) => n.id === 'filter')).toEqual({ id: 'filter', type: 'filter.svf', params: { cutoff: 800, res: 0.7 } });
    expect(view.nodes.find((n: { id: string }) => n.id === 'vca')).toEqual({ id: 'vca', type: 'mix.vca' }); // defaults are omitted
    expect(view.edges.find((e: { link: string }) => e.link === 'env.out -> filter.mod')).toMatchObject({ kind: 'control', amount: 3 });
    expect(view.params[0]).toMatchObject({ id: 'cutoff', value: 800, cc: 74, targets: ['filter.cutoff'] });
    expect(size(view)).toBeLessThan(1500);
    expect((await ok(f, 'dsp.getGraph', {})).graphs).toEqual([{ id: 'g1', name: 'Lead', polyphony: 4, nodes: 6, edges: 7, params: 1, instruments: [] }]);

    const poly = await ok(f, 'dsp.setPolyphony', { graphId: g, polyphony: 8 });
    expect(poly).toMatchObject({ polyphony: 8, voices: 8 });
    const gone = await ok(f, 'dsp.disconnect', { graphId: g, from: 'env.out', to: 'filter.mod' });
    expect(gone.removed).toHaveLength(1);
    expect((await err(f, 'dsp.disconnect', { graphId: g, edgeId: 'nope' })).hint).toContain('->');
    const removed = await ok(f, 'dsp.removeNode', { graphId: g, nodeId: 'filter' });
    expect(removed.removedEdges).toHaveLength(2);
    expect(f.store.project.graphs.g1!.params[0]!.targets).toEqual([]); // the exposed parameter lost its target
    expect((await ok(f, 'dsp.validate', { graphId: g })).errors.join(' ')).toContain('unconnected_input');
    expect(f.sources.every((s) => s === 'agent')).toBe(true);
  });

  it('estimates resources with a per-node breakdown and labels them as inferred', async () => {
    const f = setup();
    const added = await ok(f, 'instrument.add', { catalogId: 'fm1box.pluck' });
    const est = await ok(f, 'dsp.estimate', { graphId: added.graphId });
    expect(est.confidence).toBe('inferred');
    expect(est.voices).toBe(6);
    expect(est.ram).toMatchObject({ limit: 523596, limitConfidence: 'verified-source' });
    expect(est.ram.used).toMatch(/ %$/);
    expect(est.cpu).toMatchObject({ clockMhz: null, used: 'unknown', limitConfidence: 'unknown' }); // never invents the CPU budget
    expect(est.nodes[0]).toMatchObject({ node: 'delay', type: 'fx.delay', scope: 'global', instances: 1 });
    expect(est.nodes.find((n: { node: string }) => n.node === 'string')).toMatchObject({ scope: 'voice', instances: 6 });
    expect(est.basis).toContain('Nothing here has been measured');
    f.store.apply(cmd.addGraph({ id: 'broken', name: 'Broken', polyphony: 1, nodes: [], edges: [], params: [] }));
    expect((await err(f, 'dsp.estimate', { graphId: 'broken' })).code).toBe('graph_invalid');
  });

  it('defines custom nodes in the kernel language, rejects bad code with its position, and uses them in graphs', async () => {
    const f = setup();
    const definition = {
      id: 'custom.gainer', name: 'Gainer', inputs: [{ id: 'in', kind: 'audio', required: true }], outputs: [{ id: 'out', kind: 'audio' }],
      params: [{ id: 'amount', name: 'Amount', min: 0, max: 4, default: 2 }], code: 'loop { out = tanh(in * amount); }',
    };
    const bad = await err(f, 'dsp.defineCustomNode', { definition: { ...definition, code: 'loop { out = in * amout; }' } });
    expect(bad).toMatchObject({ code: 'kernel_invalid', retryable: true });
    expect(bad.message).toContain('unknown name "amout"');
    expect(bad.hint).toContain('in * amout');
    expect((await err(f, 'dsp.defineCustomNode', { definition: { ...definition, id: 'osc.fake' } })).message).toContain('custom.myNode');
    const made = await ok(f, 'dsp.defineCustomNode', { definition });
    expect(made).toMatchObject({ type: 'custom.gainer', replaced: false, inputs: ['in:audio'], outputs: ['out:audio'], params: ['amount'] });
    expect(made.note).toContain('interpreter');
    expect(Object.keys(f.store.project.settings[CUSTOM_KERNELS_KEY] as object)).toEqual(['custom.gainer']);
    expect((await ok(f, 'dsp.listNodes', { category: 'custom' })).nodes[0].type).toBe('custom.gainer');
    expect((await ok(f, 'dsp.describeNode', { type: 'custom.gainer' })).tier).toBe('custom');

    f.store.apply(cmd.addGraph({ id: 'g1', name: 'Custom', polyphony: 1, nodes: [], edges: [], params: [] }));
    for (const [type, id] of [['osc.sine', 'osc'], ['custom.gainer', 'drive'], ['out.stereo', 'out']]) await ok(f, 'dsp.addNode', { graphId: 'g1', type, id });
    await ok(f, 'dsp.connect', { graphId: 'g1', from: 'osc.out', to: 'drive.in' });
    await ok(f, 'dsp.connect', { graphId: 'g1', from: 'drive.out', to: 'out.in' });
    const r = await ok(f, 'dsp.render', { graphId: 'g1', script: { duration: 0.25 } });
    expect(r.analysis.peak).toBeCloseTo(Math.tanh(2), 1);
    expect(r.analysis.fundamentalHz).toBeCloseTo(440, 0);
    const c = await ok(f, 'dsp.emitC', { graphId: 'g1' });
    expect(c.customKernels).toEqual(['custom.gainer']);
    expect(readFileSync(join(f.dir, c.dir, 'fm1box_dsp.c'), 'utf8')).toContain('fm1box_k_custom_gainer');
    expect((await err(f, 'dsp.defineCustomNode', { id: 'custom.gainer', remove: true })).code).toBe('in_use');
    await ok(f, 'dsp.removeNode', { graphId: 'g1', nodeId: 'drive' });
    expect(await ok(f, 'dsp.defineCustomNode', { id: 'custom.gainer', remove: true })).toEqual({ removed: 'custom.gainer' });
  });
});

describe('render, compare, emit', () => {
  it('renders a MIDI script to a WAV in reports/, reproducibly, with analysis numbers', async () => {
    const f = setup();
    const added = await ok(f, 'instrument.add', { catalogId: 'fm1box.subBass' });
    const script = { duration: 1, notes: [{ t: 0, note: 45, dur: 0.4, vel: 110 }, { t: 0.5, note: 57, dur: 0.3 }] };
    const r = await ok(f, 'dsp.render', { instrumentId: added.instrumentId, script, name: 'bass test' });
    expect(r.path).toMatch(/^reports\/audio\/bass-test-[0-9a-f]{8}\.wav$/);
    const bytes = readFileSync(join(f.dir, r.path));
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(r.sha256);
    expect(r).toMatchObject({ bytes: 44 + 44100 * 4, bits: 16, sampleRate: 44100, frames: 44100, voices: 1, events: 4 });
    expect(r.analysis).toMatchObject({ seconds: 1, clipping: 0, silent: false });
    expect(r.analysis.peakDb).toBeLessThan(0);
    expect(r.analysis.onsets[0]).toBeLessThan(0.01);
    expect(r.fidelity).toContain('Host simulation');
    expect(size(r)).toBeLessThan(1200);
    const again = await ok(f, 'dsp.render', { instrumentId: added.instrumentId, script, name: 'bass test' });
    expect(again.sha256).toBe(r.sha256); // identical bytes
    const hi = await ok(f, 'dsp.render', { graphId: added.graphId, script, bits: 24 });
    expect(hi.bytes).toBe(44 + 44100 * 6);
    // a preset changes the sound; the demo phrase is used when no script is given
    const acid = await ok(f, 'dsp.render', { instrumentId: added.instrumentId, script, presetId: 'acid' });
    expect(acid.sha256).not.toBe(r.sha256);
    const demo = await ok(f, 'dsp.render', { instrumentId: added.instrumentId });
    expect(demo.analysis.seconds).toBe(2);
    expect((await err(f, 'dsp.render', { instrumentId: added.instrumentId, script: { duration: 500 } })).code).toBe('invalid_input');
    expect((await err(f, 'dsp.render', { instrumentId: added.instrumentId, presetId: 'zzz' })).hint).toContain('acid');
    expect((await err(f, 'dsp.render', {})).code).toBe('invalid_input');

    // golden comparison: identical to itself, different from the acid preset, and against a fresh render
    const same = await ok(f, 'dsp.compare', { golden: r.path, candidate: again.path });
    expect(same).toMatchObject({ equal: true, identical: true, maxAbsDiff: 0 });
    const diff = await ok(f, 'dsp.compare', { golden: r.path, candidate: acid.path });
    expect(diff.equal).toBe(false);
    expect(diff.failed.join(' ')).toContain('maxAbs');
    expect(diff.worstAt.seconds).toBeGreaterThanOrEqual(0);
    const fresh = await ok(f, 'dsp.compare', { golden: r.path, instrumentId: added.instrumentId, script });
    expect(fresh).toMatchObject({ equal: true, identical: true });
    await ok(f, 'instrument.setParam', { instrumentId: added.instrumentId, param: 'cutoff', value: 221 });
    const drift = await ok(f, 'dsp.compare', { golden: r.path, instrumentId: added.instrumentId, script, maxAbs: 0.5, rms: 0.5 });
    expect(drift).toMatchObject({ equal: true, identical: false }); // within a loose tolerance
    expect((await ok(f, 'dsp.compare', { golden: r.path, instrumentId: added.instrumentId, script })).equal).toBe(false);
    expect((await err(f, 'dsp.compare', { golden: 'reports/none.wav', candidate: r.path })).code).toBe('not_found');
    expect((await err(f, 'dsp.compare', { golden: '../outside.wav', candidate: r.path })).code).toBe('path_outside_project');
    writeFileSync(join(f.dir, 'junk.wav'), 'not audio');
    expect((await err(f, 'dsp.compare', { golden: 'junk.wav', candidate: r.path })).code).toBe('invalid_file');
  });

  it('renders the sampler with a sample asset from the project and reports missing samples', async () => {
    const f = setup();
    const added = await ok(f, 'instrument.add', { catalogId: 'fm1box.sampler' });
    const script = { duration: 0.5, notes: [{ t: 0, note: 60, dur: 0.3 }] };
    const silent = await ok(f, 'dsp.render', { instrumentId: added.instrumentId, script });
    expect(silent.analysis.silent).toBe(true);
    expect(silent.warnings.join(' ')).toContain('sample_missing');
    const tone = Float32Array.from({ length: 8000 }, (_, i) => 0.6 * Math.sin((2 * Math.PI * 500 * i) / 44100));
    mkdirSync(join(f.dir, 'assets'), { recursive: true });
    writeFileSync(join(f.dir, 'assets', 'tone.wav'), encodeWav({ left: tone, right: tone, sampleRate: 44100 }, 16));
    f.store.apply(cmd.putAsset({ id: 'smp1', name: 'Tone', kind: 'sample', path: 'assets/tone.wav', bytes: 0 }));
    const r = await ok(f, 'dsp.render', { instrumentId: added.instrumentId, script });
    expect(r.analysis.silent).toBe(false);
    expect(r.analysis.fundamentalHz).toBeCloseTo(500, 0);
    expect(r.warnings).toBeUndefined();
    const audio = decodeWav(new Uint8Array(readFileSync(join(f.dir, r.path))));
    expect(Math.max(...audio.left)).toBeGreaterThan(0.3);
    const c = await ok(f, 'dsp.emitC', { instrumentId: added.instrumentId, embedSamples: true });
    expect(readFileSync(join(f.dir, c.dir, 'fm1box_graph.c'), 'utf8')).toContain('static const int16_t fm1box_sample_0[8000]');
  });

  it('emits C into the project and says plainly that it is unverified on the device', async () => {
    const f = setup();
    const added = await ok(f, 'instrument.add', { catalogId: 'fm1box.fmBell' });
    const r = await ok(f, 'dsp.emitC', { graphId: added.graphId });
    expect(r.dir).toBe('build/dsp/fm-bell');
    expect(r.files.map((x: { path: string }) => x.path)).toEqual(['build/dsp/fm-bell/fm1box_dsp.h', 'build/dsp/fm-bell/fm1box_dsp.c', 'build/dsp/fm-bell/fm1box_graph.h', 'build/dsp/fm-bell/fm1box_graph.c']);
    for (const file of r.files) {
      expect(existsSync(join(f.dir, file.path))).toBe(true);
      expect(createHash('sha256').update(readFileSync(join(f.dir, file.path))).digest('hex')).toBe(file.sha256);
    }
    expect(r).toMatchObject({ entry: 'int fm1box_engine_render(int32_t *output, unsigned frames)', voices: 8, nodes: 8, kernelTypes: 6 });
    expect(r.estimate.confidence).toBe('inferred');
    expect(r.verification).toContain('UNVERIFIED');
    expect(size(r)).toBeLessThan(1800);
    const full = await ok(f, 'dsp.emitC', { graphId: added.graphId, library: 'full', outDir: 'out/c' });
    expect(full.files[1].bytes).toBeGreaterThan(r.files[1].bytes * 3);
    expect((await err(f, 'dsp.emitC', { graphId: added.graphId, outDir: '../../escape' })).code).toBe('path_outside_project');
  });
});

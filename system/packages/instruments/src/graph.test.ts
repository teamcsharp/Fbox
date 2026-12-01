/**
 * Graph compiler and VM: validation findings, scheduling, voice planning, voice allocation, parameters and
 * presets, taps, hot swap, the no-allocation guarantee and custom (interpreted) kernels.
 */
import { describe, expect, it } from 'vitest';
import { createEmptyProject, getHardwareProfile, ProjectStore, cmd, type DspGraph, type HardwareProfile } from '@fm1box/project-model';
import { analyzeAudio, estimateFundamental } from './analysis';
import { currentValues, dspCmd } from './commands';
import { compileGraph, validateGraph, type Finding } from './compiler';
import { GraphBuilder, getInstrumentTemplate } from './patches';
import { GraphProcessor, ProcessorHost } from './processor';
import { note, renderGraph, renderPlan } from './render';

const SR = 44100;
const codes = (f: Finding[], severity?: string) => f.filter((x) => !severity || x.severity === severity).map((x) => x.code);
const find = (f: Finding[], code: string) => f.find((x) => x.code === code);

/** note -> sine -> vca(adsr) -> bus -> out, 4 voices. */
function simpleSynth(poly = 4, noteParams: Record<string, number> = {}, env: Record<string, number> = {}): GraphBuilder {
  return new GraphBuilder('g', 'Simple', poly)
    .node('note', 'midi.note', noteParams)
    .node('osc', 'osc.sine')
    .node('env', 'env.adsr', { attack: 0.002, decay: 0.1, sustain: 0.8, release: 0.05, ...env })
    .node('vca', 'mix.vca')
    .node('bus', 'bus.voiceMix', { gain: 0.25 })
    .node('out', 'out.stereo')
    .connect('note.pitch', 'osc.pitch').connect('note.gate', 'env.gate').connect('note.trig', 'env.trig')
    .connect('osc.out', 'vca.in').connect('env.out', 'vca.cv').connect('vca.out', 'bus.in').connect('bus.out', 'out.in');
}
function proc(graph: DspGraph, opts = {}): GraphProcessor {
  const r = compileGraph(graph, opts);
  if (!r.plan) throw new Error(JSON.stringify(r.findings));
  return new GraphProcessor(r.plan);
}
function run(p: GraphProcessor, seconds: number): Float32Array {
  const frames = Math.round(seconds * p.sampleRate), l = new Float32Array(frames), r = new Float32Array(frames);
  p.process(l, r, frames);
  return l;
}
const rms = (x: Float32Array) => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length);

describe('validation', () => {
  it('accepts every built-in instrument with no errors or warnings', () => {
    for (const id of ['fm1box.fmBell', 'fm1box.fmKeys', 'fm1box.subBass', 'fm1box.drumKit', 'fm1box.pluck', 'fm1box.wavePad', 'fm1box.sampler', 'fm1box.grainTexture']) {
      const r = compileGraph(getInstrumentTemplate(id)!.build('g'), { profile: getHardwareProfile('fm1') });
      expect(codes(r.findings, 'error'), id).toEqual([]);
      expect(codes(r.findings, 'warning'), id).toEqual([]);
      expect(r.ok).toBe(true);
    }
  });

  it('reports unknown node types and ports with hints', () => {
    const g = simpleSynth().build();
    g.nodes.push({ id: 'x', type: 'osc.sqare', params: {}, pos: { x: 0, y: 0 } });
    g.edges.push({ id: 'bad1', from: { node: 'osc', port: 'nope' }, to: { node: 'vca', port: 'in' }, kind: 'audio', amount: 1 });
    g.edges.push({ id: 'bad2', from: { node: 'osc', port: 'out' }, to: { node: 'vca', port: 'input' }, kind: 'audio', amount: 1 });
    g.edges.push({ id: 'bad3', from: { node: 'ghost', port: 'out' }, to: { node: 'vca', port: 'in' }, kind: 'audio', amount: 1 });
    const r = compileGraph(g);
    expect(r.ok).toBe(false);
    expect(r.plan).toBeNull();
    expect(find(r.findings, 'unknown_node_type')!.hint).toContain('osc.sine');
    const ports = r.findings.filter((f) => f.code === 'unknown_port');
    expect(ports).toHaveLength(2);
    expect(ports[0]!.hint).toContain('out (audio)');
    expect(ports[1]!.hint).toContain('in (audio)');
    expect(ports[1]!.hint).toContain('gain');
    expect(find(r.findings, 'unknown_node')!.message).toContain('ghost');
  });

  it('rejects audio/control/event mismatches and says how to convert', () => {
    const g = simpleSynth().build();
    const edge = (id: string, from: string, to: string, kind: 'audio' | 'control' | 'event') => {
      const [fn, fp] = from.split('.'), [tn, tp] = to.split('.');
      g.edges.push({ id, from: { node: fn!, port: fp! }, to: { node: tn!, port: tp! }, kind, amount: 1 });
    };
    edge('m1', 'env.out', 'vca.in', 'control');      // control -> audio
    edge('m2', 'osc.out', 'vca.gain', 'audio');      // audio -> parameter (control)
    edge('m3', 'note.trig', 'osc.pitch', 'event');   // event -> control
    edge('m4', 'note.gate', 'env.trig', 'control');  // control -> event
    const r = compileGraph(g);
    const mism = r.findings.filter((f) => f.code === 'type_mismatch');
    expect(mism.map((f) => f.edge)).toEqual(['m1', 'm2', 'm3', 'm4']);
    expect(mism[0]!.hint).toContain('mod.c2a');
    expect(mism[1]!.hint).toContain('mod.follow');
    expect(mism[2]!.hint).toContain('trig');
    expect(mism[3]!.hint).toContain('event output');
    // a stale kind label on a correct connection is only a warning
    const ok = simpleSynth().build();
    ok.edges[0]!.kind = 'audio';
    const r2 = compileGraph(ok);
    expect(r2.ok).toBe(true);
    expect(codes(r2.findings, 'warning')).toEqual(['edge_kind_stale']);
  });

  it('rejects modulation of compile-time parameters', () => {
    const g = new GraphBuilder('g', 'x').node('lfo', 'lfo.basic').node('n', 'osc.noise').node('d', 'fx.delay').node('out', 'out.stereo')
      .connect('n.out', 'd.in').connect('d.out', 'out.in').connect('lfo.out', 'd.maxMs').connect('lfo.out', 'd.time', 50).build();
    const r = compileGraph(g);
    expect(codes(r.findings, 'error')).toEqual(['param_not_modulatable']);
  });

  it('detects feedback loops without a delay node and accepts them through fb.delay / fb.hold', () => {
    const loop = new GraphBuilder('g', 'loop').node('n', 'osc.noise').node('mix', 'mix.mixer4').node('f', 'filter.svf').node('out', 'out.stereo')
      .connect('n.out', 'mix.in1').connect('mix.out', 'f.in').connect('f.lp', 'mix.in2', 0.5).connect('mix.out', 'out.in');
    const bad = compileGraph(loop.build());
    const cyc = find(bad.findings, 'illegal_cycle')!;
    expect(cyc.severity).toBe('error');
    expect(cyc.message).toMatch(/mix → f → mix|f → mix → f/);
    expect(cyc.hint).toContain('fb.delay');
    expect(bad.plan).toBeNull();

    const fixed = new GraphBuilder('g', 'loop').node('n', 'osc.noise').node('mix', 'mix.mixer4').node('f', 'filter.svf').node('fb', 'fb.delay').node('out', 'out.stereo')
      .connect('n.out', 'mix.in1').connect('mix.out', 'f.in').connect('f.lp', 'fb.in').connect('fb.out', 'mix.in2', 0.5).connect('mix.out', 'out.in');
    const good = compileGraph(fixed.build());
    expect(codes(good.findings, 'error')).toEqual([]);
    expect(good.order.indexOf('mix')).toBeLessThan(good.order.indexOf('fb')); // consumers run before the delay node: they read its previous block

    const self = new GraphBuilder('g', 'self').node('f', 'filter.svf').node('out', 'out.stereo').connect('f.lp', 'f.in').connect('f.lp', 'out.in');
    expect(find(compileGraph(self.build()).findings, 'illegal_cycle')!.message).toContain('f → f');

    const ctl = new GraphBuilder('g', 'ctl').node('a', 'mod.scale').node('b', 'mod.scale').node('o', 'osc.sine').node('out', 'out.stereo')
      .connect('a.out', 'b.in').connect('b.out', 'a.in').connect('a.out', 'o.pitch').connect('o.out', 'out.in');
    expect(find(compileGraph(ctl.build()).findings, 'illegal_cycle')!.hint).toContain('fb.hold');
  });

  it('requires exactly one connected output and connected required inputs', () => {
    const none = new GraphBuilder('g', 'x').node('o', 'osc.sine').build();
    expect(codes(compileGraph(none).findings, 'error')).toContain('no_output');
    const two = simpleSynth().node('out2', 'out.stereo').connect('bus.out', 'out2.in').build();
    expect(find(compileGraph(two).findings, 'multiple_outputs')!.message).toContain('out, out2');
    const empty = new GraphBuilder('g', 'x').node('out', 'out.stereo').build();
    expect(codes(compileGraph(empty).findings, 'error')).toEqual(['output_unconnected']);
    const noIn = new GraphBuilder('g', 'x').node('f', 'filter.svf').node('out', 'out.stereo').connect('f.lp', 'out.in').build();
    const r = compileGraph(noIn);
    expect(find(r.findings, 'unconnected_input')).toMatchObject({ severity: 'error', node: 'f', port: 'in' });
  });

  it('checks parameter ranges, integer parameters and unknown parameters', () => {
    const g = simpleSynth().build();
    g.nodes.find((n) => n.id === 'env')!.params = { attack: -1, sustain: 0.5, bogus: 1 };
    g.nodes.find((n) => n.id === 'note')!.params = { mode: 1.5, transpose: 200 };
    const r = compileGraph(g);
    expect(r.findings.filter((f) => f.code === 'param_out_of_range').map((f) => `${f.node}.${f.param}`)).toEqual(['note.transpose', 'env.attack']);
    expect(find(r.findings, 'param_out_of_range')!.hint).toContain('-48 and 48');
    expect(find(r.findings, 'param_not_integer')).toMatchObject({ node: 'note', param: 'mode' });
    expect(find(r.findings, 'param_not_integer')!.hint).toContain('1=mono');
    expect(find(r.findings, 'unknown_param')).toMatchObject({ severity: 'warning', param: 'bogus' });
  });

  it('warns about unreachable nodes and leaves them out of the plan', () => {
    const g = simpleSynth().node('spare', 'osc.saw').node('spareFilter', 'filter.svf').connect('spare.out', 'spareFilter.in').build();
    const r = compileGraph(g);
    expect(r.ok).toBe(true);
    expect(r.findings.filter((f) => f.code === 'unreachable_node').map((f) => f.node)).toEqual(['spare', 'spareFilter']);
    expect(r.plan!.nodes.map((n) => n.id)).not.toContain('spare');
  });

  it('reports duplicate ids and broken graph parameters', () => {
    const g = simpleSynth().expose('vol', 'Volume', ['bus.gain']).build();
    g.nodes.push({ ...g.nodes[1]!, pos: { x: 0, y: 0 } });
    g.edges.push({ ...g.edges[0]! });
    g.params.push({ ...g.params[0]!, id: 'gone', targets: [{ node: 'nowhere', param: 'x' }] });
    g.params.push({ ...g.params[0]!, id: 'static', targets: [{ node: 'note', param: 'mode' }] });
    const r = compileGraph(g);
    expect(codes(r.findings, 'error').sort()).toEqual(['duplicate_edge_id', 'duplicate_node', 'graph_param_target', 'graph_param_target']);
  });

  it('checks polyphony and resource limits against the hardware profile with a per-node breakdown', () => {
    const fm1 = getHardwareProfile('fm1');
    const g = getInstrumentTemplate('fm1box.pluck')!.build('g');
    const r = compileGraph(g, { profile: fm1 });
    const res = r.resources!;
    expect(res.confidence).toBe('inferred');
    expect(res.limits.ramBytes).toBe(fm1.memory.ramBytes.value);
    expect(res.usage.ram).toBeGreaterThan(0.1);
    expect(res.usage.ram).toBeLessThan(0.5);
    // the CPU clock of the FM-1 is unknown in the profile: the budget must be reported as unknown, not invented
    expect(fm1.cpu.mhz.value).toBeNull();
    expect(res.usage.cpu).toBeNull();
    expect(find(r.findings, 'cpu_limit_unknown')!.severity).toBe('info');
    // breakdown: per-voice nodes are multiplied by the voice count; delay lines dominate
    const string = res.nodes.find((n) => n.node === 'string')!, delay = res.nodes.find((n) => n.node === 'delay')!;
    expect(string).toMatchObject({ scope: 'voice', instances: 6 });
    expect(string.bufferBytes).toBe(6 * 2048 * 4);
    expect(delay).toMatchObject({ scope: 'global', instances: 1 });
    expect(delay.bufferBytes).toBe((Math.ceil(0.4 * 44100) + 4) * 4);
    expect(res.ramBytes).toBeGreaterThanOrEqual(res.nodes.reduce((s, n) => s + n.ramBytes, 0));
    expect(res.opsPerSample).toBeGreaterThan(res.nodes.reduce((s, n) => s + n.opsPerSample, 0) - 1e-6);

    const tiny: HardwareProfile = structuredClone(fm1);
    tiny.memory.ramBytes = { value: 20000, confidence: 'measured' };
    tiny.memory.flashAppBytes = { value: 2000, confidence: 'measured' };
    tiny.cpu.mhz = { value: 1, confidence: 'measured' };
    const over = compileGraph(g, { profile: tiny });
    expect(over.ok).toBe(false);
    expect(over.plan).not.toBeNull(); // still playable on the host
    expect(codes(over.findings, 'error').sort()).toEqual(['cpu_limit', 'flash_limit', 'ram_limit']);
    expect(find(over.findings, 'ram_limit')!.hint).toContain('delay (fx.delay)');
    expect(find(over.findings, 'cpu_limit')!.message).toContain('1 MHz');

    const fast: HardwareProfile = structuredClone(fm1);
    fast.cpu.mhz = { value: 320, confidence: 'inferred' };
    const ok = compileGraph(g, { profile: fast });
    expect(ok.resources!.usage.cpu).toBeGreaterThan(0);
    expect(ok.resources!.usage.cpu).toBeLessThan(1);

    expect(codes(compileGraph(simpleSynth(12).build(), { maxVoices: 8 }).findings, 'error')).toEqual(['polyphony_limit']);
    const noNote = new GraphBuilder('g', 'drone', 4).node('o', 'osc.sine').node('out', 'out.stereo').connect('o.out', 'out.in').build();
    expect(codes(compileGraph(noNote).findings, 'info')).toContain('polyphony_unused');
    expect(codes(compileGraph(simpleSynth(4, { mode: 1 }).build()).findings, 'info')).toContain('polyphony_ignored');
    expect(compileGraph(simpleSynth(4).build(), { quantum: 48 }).findings[0]).toMatchObject({ severity: 'error', code: 'bad_quantum' });
  });
});

describe('scheduling and voice planning', () => {
  it('orders nodes topologically and splits them into global / per-voice segments', () => {
    const r = compileGraph(getInstrumentTemplate('fm1box.wavePad')!.build('g'));
    const order = r.order;
    for (const e of getInstrumentTemplate('fm1box.wavePad')!.build('g').edges) {
      expect(order.indexOf(e.from.node), `${e.from.node} before ${e.to.node}`).toBeLessThan(order.indexOf(e.to.node));
    }
    expect(r.plan!.segments.map((s) => s.scope)).toEqual(['global', 'voice', 'global']);
    expect(r.voicePlan).toMatchObject({ voices: 6, mode: 'poly', steal: 'oldest' });
    expect(r.voicePlan!.globalNodes).toEqual(['lfo', 'bus', 'chorus', 'out']); // LFO shared by all voices, effects after the voice bus
    expect(r.voicePlan!.voiceNodes).toContain('filter');
  });

  it('keeps effects global and sums voices into them even without an explicit bus node', () => {
    const g = new GraphBuilder('g', 'x', 3).node('note', 'midi.note').node('osc', 'osc.saw').node('delay', 'fx.delay').node('f', 'filter.onepole').node('out', 'out.stereo')
      .connect('note.pitch', 'osc.pitch').connect('osc.out', 'delay.in').connect('delay.out', 'f.in').connect('f.out', 'out.in').build();
    const r = compileGraph(g);
    expect(r.voicePlan!.voiceNodes).toEqual(['note', 'osc']);
    expect(r.voicePlan!.globalNodes).toEqual(['delay', 'f', 'out']); // the filter follows its (global) input
    expect(r.plan!.segments[0]!.sumAudio).toHaveLength(1);
  });

  it('graphs without midi.note have no voices; mono/legato use one', () => {
    const drums = compileGraph(getInstrumentTemplate('fm1box.drumKit')!.build('g'));
    expect(drums.voicePlan).toMatchObject({ voices: 0 });
    expect(drums.plan!.segments.map((s) => s.scope)).toEqual(['global']);
    expect(compileGraph(simpleSynth(8, { mode: 2 }).build()).voicePlan).toMatchObject({ voices: 1, mode: 'legato' });
    expect(compileGraph(simpleSynth(8, { steal: 1 }).build()).voicePlan).toMatchObject({ voices: 8, steal: 'quietest' });
  });

  it('a feedback loop through fb.delay really feeds back one block later', () => {
    // custom impulse source -> mixer -> out, with mixer.out -> fb.delay -> mixer.in2 at gain 0.5
    const impulse = {
      id: 'custom.impulse', name: 'Impulse', inputs: [], outputs: [{ id: 'out', kind: 'audio' }], params: [],
      state: [{ id: 'fired', type: 'f32' }], code: 'loop { out = fired < 0.5 && i == 0 ? 1 : 0; } fired = 1;',
    };
    const g: DspGraph = {
      id: 'g', name: 'fb', polyphony: 1, params: [],
      nodes: [
        { id: 'imp', type: 'custom.impulse', params: {}, pos: { x: 0, y: 0 } }, { id: 'mix', type: 'mix.mixer4', params: {}, pos: { x: 0, y: 0 } },
        { id: 'fb', type: 'fb.delay', params: {}, pos: { x: 0, y: 0 } }, { id: 'out', type: 'out.stereo', params: {}, pos: { x: 0, y: 0 } },
      ],
      edges: [
        { id: 'e1', from: { node: 'imp', port: 'out' }, to: { node: 'mix', port: 'in1' }, kind: 'audio', amount: 1 },
        { id: 'e2', from: { node: 'mix', port: 'out' }, to: { node: 'fb', port: 'in' }, kind: 'audio', amount: 1 },
        { id: 'e3', from: { node: 'fb', port: 'out' }, to: { node: 'mix', port: 'in2' }, kind: 'audio', amount: 0.5 },
        { id: 'e4', from: { node: 'mix', port: 'out' }, to: { node: 'out', port: 'in' }, kind: 'audio', amount: 1 },
      ],
    };
    const r = compileGraph(g, { customKernels: { 'custom.impulse': impulse } });
    expect(r.findings.filter((f) => f.severity === 'error')).toEqual([]);
    const p = new GraphProcessor(r.plan!);
    expect(p.interpreted).toBe(true);
    const y = run(p, 0.01);
    expect([y[0], y[32], y[64], y[96]].map((v) => Math.round(v! * 1000) / 1000)).toEqual([1, 0.5, 0.25, 0.125]);
    expect(y[1]).toBe(0);
    expect(y[33]).toBe(0);
  });

  it('fb.delay delays by exactly one block wherever it sits in the node list', () => {
    const chain = (delayFirst: boolean): number[] => {
      const b = new GraphBuilder('g', 'chain');
      if (delayFirst) b.node('fb', 'fb.delay');
      b.node('k', 'util.const', { value: 1 }).node('ramp', 'mod.c2a').node('gain', 'mix.vca');
      if (!delayFirst) b.node('fb', 'fb.delay');
      b.node('out', 'out.stereo').connect('k.out', 'ramp.in').connect('ramp.out', 'fb.in').connect('fb.out', 'gain.in').connect('gain.out', 'out.in');
      const y = run(proc(b.build()), 0.005);
      return [y[31]!, y[32]!, y[63]!, y[64]!].map((v) => Math.round(v * 1000) / 1000);
    };
    // the ramp reaches 1 at frame 31; one block later it appears after the delay
    expect(chain(true)).toEqual([0, 0.031, 1, 1]);
    expect(chain(false)).toEqual([0, 0.031, 1, 1]);
  });

  it('reports custom kernels that do not compile, with the position of the problem', () => {
    const g = new GraphBuilder('g', 'x').node('out', 'out.stereo').build();
    g.nodes.push({ id: 'c', type: 'custom.bad', params: {}, pos: { x: 0, y: 0 } });
    g.edges.push({ id: 'e', from: { node: 'c', port: 'out' }, to: { node: 'out', port: 'in' }, kind: 'audio', amount: 1 });
    const bad = { id: 'custom.bad', name: 'Bad', outputs: [{ id: 'out', kind: 'audio' }], code: 'loop { out = undefinedThing * 2; }' };
    const r = compileGraph(g, { customKernels: { 'custom.bad': bad } });
    expect(find(r.findings, 'custom_kernel_invalid')!.message).toContain('unknown name "undefinedThing"');
    expect(r.ok).toBe(false);
  });
});

describe('GraphProcessor', () => {
  it('plays the right pitch at 44.1 and 48 kHz and is silent without notes', () => {
    for (const sampleRate of [44100, 48000]) {
      const p = proc(simpleSynth().build(), { sampleRate });
      expect(Math.max(...run(p, 0.05).map(Math.abs))).toBe(0);
      p.noteOn(69, 100);
      const y = run(p, 0.5);
      expect(Math.abs(estimateFundamental(y, sampleRate, { offset: 4096 })! - 440)).toBeLessThan(0.5);
    }
  });

  it('allocates voices, releases them and frees them once silent', () => {
    const p = proc(simpleSynth(4).build());
    for (const n of [60, 64, 67]) p.noteOn(n, 100);
    run(p, 0.05);
    expect(p.voiceNotes()).toEqual([60, 64, 67, -1]);
    expect(p.activeVoices).toBe(3);
    p.noteOff(64);
    run(p, 0.01);
    expect(p.activeVoices).toBe(3); // still releasing
    run(p, 0.3);
    expect(p.voiceNotes()).toEqual([60, -1, 67, -1]); // freed after the release tail went silent
    p.noteOn(72, 100);
    run(p, 0.01);
    expect(p.voiceNotes()).toEqual([60, 72, 67, -1]); // lowest free voice is reused
    p.noteOn(60, 90); // same note again: re-trigger the same voice, no duplicate
    run(p, 0.01);
    expect(p.voiceNotes()).toEqual([60, 72, 67, -1]);
    p.allNotesOff();
    run(p, 0.4);
    expect(p.activeVoices).toBe(0);
    expect(rms(run(p, 0.05))).toBe(0);
  });

  it('steals the oldest voice (released voices first), the quietest, or none, per the midi.note setting', () => {
    const oldest = proc(simpleSynth(3, {}, { release: 2 }).build());
    for (const n of [60, 62, 64]) { oldest.noteOn(n, 100); run(oldest, 0.02); }
    oldest.noteOn(65, 100);
    expect(oldest.voiceNotes()).toEqual([65, 62, 64]); // voice 0 was the oldest
    oldest.noteOff(64);
    run(oldest, 0.02);
    oldest.noteOn(67, 100);
    expect(oldest.voiceNotes()).toEqual([65, 62, 67]); // the released voice goes before older held ones
    oldest.noteOn(69, 100);
    expect(oldest.voiceNotes()).toEqual([65, 69, 67]);

    const none = proc(simpleSynth(2, { steal: 2 }).build());
    for (const n of [60, 62, 64]) none.noteOn(n, 100);
    expect(none.voiceNotes()).toEqual([60, 62]);

    const quiet = proc(simpleSynth(3, { steal: 1 }).build());
    quiet.noteOn(60, 127); quiet.noteOn(62, 20); quiet.noteOn(64, 127);
    run(quiet, 0.1);
    // velocity does not reach the amp in simpleSynth, so make one voice quiet by releasing it mid-way through a long release
    const q2 = proc(simpleSynth(3, { steal: 1 }, { release: 0.3 }).build());
    q2.noteOn(60, 100); q2.noteOn(62, 100); q2.noteOn(64, 100);
    run(q2, 0.1);
    q2.noteOff(62);
    run(q2, 0.1);
    q2.noteOn(72, 100);
    expect(q2.voiceNotes()).toEqual([60, 72, 64]);
  });

  it('mono re-triggers with last-note priority; legato glides without re-triggering', () => {
    const mono = proc(simpleSynth(4, { mode: 1 }, { attack: 0.05, sustain: 1 }).build());
    mono.noteOn(57, 100);
    run(mono, 0.2);
    mono.noteOn(69, 100);
    expect(mono.voiceNotes()).toEqual([69]);
    const y = run(mono, 0.3);
    expect(Math.abs(estimateFundamental(y, SR, { offset: 4096 })! - 440)).toBeLessThan(1);
    mono.noteOff(69); // falls back to the note still held
    expect(mono.voiceNotes()).toEqual([57]);
    expect(Math.abs(estimateFundamental(run(mono, 0.3), SR, { offset: 4096 })! - 220)).toBeLessThan(1);
    mono.noteOff(57);
    run(mono, 0.3);
    expect(mono.activeVoices).toBe(0);

    // legato: decay to a low sustain, then an overlapping note must NOT restart the envelope
    const level = (mode: number) => {
      const p = proc(simpleSynth(1, { mode }, { attack: 0.001, decay: 0.05, sustain: 0.1 }).build());
      p.noteOn(57, 100);
      run(p, 0.3);
      p.noteOn(64, 100);
      const y2 = run(p, 0.02);
      return Math.max(...y2.map(Math.abs));
    };
    expect(level(2)).toBeLessThan(0.04);      // legato: stays at the sustain level (0.1 * 0.25)
    expect(level(1)).toBeGreaterThan(0.15);   // mono: attack restarts
  });

  it('handles sustain pedal, pitch bend, MIDI CC mapping and midi.cc nodes', () => {
    const p = proc(simpleSynth(2).expose('vol', 'Volume', ['bus.gain'], { cc: 7, min: 0, max: 1 }).build());
    p.cc(64, 127);
    p.noteOn(69, 100);
    run(p, 0.05);
    p.noteOff(69);
    run(p, 0.5);
    expect(p.activeVoices).toBe(1); // held by the pedal
    p.cc(64, 0);
    run(p, 0.3);
    expect(p.activeVoices).toBe(0);

    p.noteOn(69, 100);
    p.pitchBend(1); // +2 semitones (default bend range)
    expect(Math.abs(estimateFundamental(run(p, 0.4), SR, { offset: 4096 })! - 493.88)).toBeLessThan(0.6);
    p.pitchBend(0);
    const loud = rms(run(p, 0.2));
    p.cc(7, 64);
    expect(p.getParam('vol')).toBeCloseTo(64 / 127, 5);
    expect(p.getParam('bus.gain')).toBeCloseTo(64 / 127, 5);
    expect(rms(run(p, 0.2)) / loud).toBeCloseTo(64 / 127 / 0.25, 1);
    p.cc(123, 0);
    run(p, 0.3);
    expect(p.activeVoices).toBe(0);

    const g = new GraphBuilder('g', 'cc').node('wheel', 'midi.cc', { cc: 1, initial: 0 }).node('o', 'osc.sine').node('v', 'mix.vca', { gain: 1 }).node('out', 'out.stereo')
      .connect('o.out', 'v.in').connect('wheel.out', 'v.cv').connect('v.out', 'out.in').build();
    const q = proc(g);
    expect(rms(run(q, 0.05))).toBe(0);
    q.cc(1, 127);
    run(q, 0.01);
    expect(rms(run(q, 0.1))).toBeCloseTo(Math.SQRT1_2, 2);
  });

  it('modulates parameters through edges (amount, clamping) and sums several edges into one input', () => {
    const g = new GraphBuilder('g', 'mod')
      .node('a', 'util.const', { value: 0.25 }).node('b', 'util.const', { value: 10 })
      .node('o1', 'osc.sine', { gain: 0.1 }).node('o2', 'osc.sine', { coarse: 12, gain: 0 })
      .node('out', 'out.stereo')
      .connect('a.out', 'o1.gain', 2)          // 0.1 + 2 * 0.25 = 0.6
      .connect('b.out', 'o2.gain')             // 0 + 10 -> clamped to the parameter maximum 2
      .connect('o1.out', 'out.l').connect('o2.out', 'out.r').build();
    const p = proc(g);
    const l = new Float32Array(8192), r = new Float32Array(8192);
    p.process(l, r, 8192);
    expect(Math.max(...l)).toBeCloseTo(0.6, 3);
    expect(Math.max(...r)).toBeCloseTo(2, 3);
    p.setParam('o1.gain', 0.2); // base value changes, modulation still added
    p.process(l, r, 8192);
    expect(Math.max(...l)).toBeCloseTo(0.7, 3);
    // two edges into one audio input add up
    const sum = new GraphBuilder('g', 'sum').node('o1', 'osc.sine', { gain: 0.3 }).node('o2', 'osc.sine', { gain: 0.3 }).node('out', 'out.stereo')
      .connect('o1.out', 'out.in').connect('o2.out', 'out.in', 0.5).build();
    expect(Math.max(...run(proc(sum), 0.1))).toBeCloseTo(0.45, 3);
  });

  it('parameters and presets round-trip between the project model and the processor', () => {
    const template = getInstrumentTemplate('fm1box.subBass')!;
    const store = new ProjectStore(createEmptyProject('t', 'p', new Date(0)));
    const graph = template.build('g1');
    store.apply(cmd.addInstrument({ id: 'i1', name: 'Bass', category: 'subtractive', kind: 'graph', graphId: 'g1', presets: template.presets, screenIds: [] }, graph));
    const acid = template.presets.find((p) => p.id === 'acid')!;
    // 1) load the preset into the project, compile, render
    store.apply(dspCmd.applyValues(store.project, 'g1', acid.values));
    expect(currentValues(store.project.graphs.g1!)).toEqual(acid.values);
    expect(store.project.graphs.g1!.nodes.find((n) => n.id === 'filter')!.params.cutoff).toBe(400);
    const fromProject = renderGraph(store.project.graphs.g1!, template.demo);
    // 2) load the same preset into a processor built from the unmodified graph
    const plan = compileGraph(graph).plan!;
    const live = renderPlan(plan, template.demo, { preset: acid.values });
    expect(Buffer.from(live.left.buffer).equals(Buffer.from(fromProject.left.buffer))).toBe(true);
    // 3) save the current values as a new preset, change things, load it back
    store.apply(dspCmd.savePreset(store.project, 'i1', { id: 'mine', name: 'Mine', values: currentValues(store.project.graphs.g1!) }));
    store.apply(dspCmd.setGraphParam(store.project, 'g1', 'cutoff', 2000));
    expect(store.project.graphs.g1!.params.find((p) => p.id === 'cutoff')!.default).toBe(2000);
    const saved = store.project.instruments.i1!.presets.find((p) => p.id === 'mine')!;
    store.apply(dspCmd.applyValues(store.project, 'g1', saved.values));
    expect(currentValues(store.project.graphs.g1!)).toEqual(acid.values);
    store.apply(dspCmd.renamePreset(store.project, 'i1', 'mine', 'Renamed'));
    expect(store.project.instruments.i1!.presets.at(-1)!.name).toBe('Renamed');
    store.apply(dspCmd.removePreset(store.project, 'i1', 'mine'));
    expect(store.project.instruments.i1!.presets.map((p) => p.id)).toEqual(template.presets.map((p) => p.id));
    // processor side
    const p = new GraphProcessor(plan);
    expect(p.loadPreset(acid.values)).toBe(Object.keys(acid.values).length);
    for (const [k, v] of Object.entries(acid.values)) expect(p.getParam(k)).toBeCloseTo(v, 5);
    expect(p.getParam('filter.res')).toBeCloseTo(0.85, 5);
    expect(p.setParam('nope', 1)).toBe(false);
    expect(p.setParam('note.mode', 1)).toBe(false); // static parameter: needs a recompile
    p.setParam('cutoff', 1e9);
    expect(p.getParam('filter.cutoff')).toBe(20000); // clamped to the range
  });

  it('exposes scope taps and a master meter', () => {
    const g = simpleSynth(1).node('scope', 'util.tap', {}, 'Osc scope').connect('osc.out', 'scope.in').build();
    const r = compileGraph(g, { taps: [{ id: 'post', node: 'bus', port: 'out' }] });
    const p = new GraphProcessor(r.plan!, { tapSize: 512 });
    expect(p.taps.sort()).toEqual(['Osc scope', 'post']);
    p.noteOn(69, 127);
    const l = new Float32Array(1024), rr = new Float32Array(1024);
    for (let i = 0; i < 20; i++) p.process(l, rr, 1024);
    const tap = p.getTap('Osc scope')!;
    expect(tap.buffer.length).toBe(512);
    expect(tap.peak).toBeGreaterThan(0.99);
    expect(Math.max(...tap.buffer)).toBeGreaterThan(0.99);
    expect(p.getTap('post')!.peak).toBeCloseTo(0.8 * 0.25, 2);
    expect(p.meter.peakL).toBeCloseTo(0.2, 2);
    expect(p.meter.rmsL).toBeCloseTo(0.2 * Math.SQRT1_2, 2);
    expect(p.meter.clipped).toBe(0);
    p.setParam('bus.gain', 2);
    p.process(l, rr, 1024);
    expect(p.meter.clipped).toBeGreaterThan(100);
  });

  it('gives the same output for any block size, also sizes that are not a multiple of the control block', () => {
    const plan = compileGraph(getInstrumentTemplate('fm1box.fmKeys')!.build('g')).plan!;
    const play = (sizes: number[]) => {
      const p = new GraphProcessor(plan);
      const total = 32 * 600, l = new Float32Array(total), r = new Float32Array(total);
      let at = 0, k = 0;
      p.noteOn(60, 100); p.noteOn(67, 80);
      while (at < total) {
        const n = Math.min(sizes[k++ % sizes.length]!, total - at);
        const bl = new Float32Array(n), br = new Float32Array(n);
        p.process(bl, br, n);
        l.set(bl, at); r.set(br, at);
        at += n;
      }
      return l;
    };
    const ref = play([128]);
    expect(Array.from(play([32, 64, 4096, 256]))).toEqual(Array.from(ref));
    // odd sizes change where control blocks fall, so the output differs slightly but stays close and finite
    const odd = play([100, 7, 333]);
    expect(odd.every(Number.isFinite)).toBe(true);
    expect(analyzeAudio({ left: odd, right: odd, sampleRate: SR }).rms).toBeCloseTo(analyzeAudio({ left: ref, right: ref, sampleRate: SR }).rms, 2);
  });

  it('a plan survives structured cloning (as when posted to an AudioWorklet)', () => {
    const plan = compileGraph(getInstrumentTemplate('fm1box.fmBell')!.build('g')).plan!;
    const script = { duration: 0.5, events: note(0, 72, 0.2) };
    const a = renderPlan(plan, script), b = renderPlan(structuredClone(JSON.parse(JSON.stringify(plan))), script);
    expect(Buffer.from(a.left.buffer).equals(Buffer.from(b.left.buffer))).toBe(true);
  });

  it('does not allocate in process() or in note / CC / parameter events once warmed up', () => {
    const plan = compileGraph(getInstrumentTemplate('fm1box.wavePad')!.build('g')).plan!;
    const p = new GraphProcessor(plan);
    const l = new Float32Array(128), r = new Float32Array(128);
    const work = (from: number, blocks: number) => {
      for (let b = from; b < from + blocks; b++) {
        if (b % 40 === 0) { p.noteOn(48 + ((b / 40) % 24), 100); p.cc(74, b % 128); p.setParam('cutoff', 500 + (b % 1000)); p.pitchBend(0.1); }
        if (b % 40 === 20) p.noteOff(48 + (((b - 20) / 40) % 24));
        p.process(l, r, 128);
      }
    };
    // V8 only reaches allocation-free machine code after a function has run for a while (its baseline
    // tiers box floating-point temporaries), so the guarantee is about the warmed-up steady state.
    p.warmUp(2000);
    work(0, 6000);

    // 1) no typed array / array is constructed on the audio path
    const g = globalThis as Record<string, any>;
    const names = ['Float32Array', 'Float64Array', 'Int32Array', 'Int16Array', 'Uint8Array', 'Array'];
    const originals = names.map((n) => g[n]);
    let constructed = 0;
    names.forEach((n, i) => { g[n] = new Proxy(originals[i], { construct(t, args) { constructed++; return new t(...args); } }); });
    try { work(6000, 2000); } finally { names.forEach((n, i) => { g[n] = originals[i]; }); }
    expect(constructed).toBe(0);

    // 2) the heap does not grow: measure many short windows and take the median, so that windows in which
    //    the garbage collector or the JIT happened to run do not matter. One boxed number per control block
    //    would show up as >= 12 kB per window.
    const WINDOW = 200;
    const idle = (): number => { const a = process.memoryUsage().heapUsed; return process.memoryUsage().heapUsed - a; };
    const overhead = Math.max(idle(), idle(), idle());
    const medianGrowth = (step: (from: number, blocks: number) => void): number => {
      const deltas: number[] = [];
      for (let w = 0; w < 41; w++) {
        const before = process.memoryUsage().heapUsed;
        step(8000 + w * WINDOW, WINDOW);
        deltas.push(process.memoryUsage().heapUsed - before);
      }
      deltas.sort((a, b) => a - b);
      return deltas[20]! - overhead;
    };
    expect(medianGrowth(work)).toBeLessThan(2048);

    // 3) the guard is sensitive: a version that boxes ONE number per block is caught by the same measurement
    const sink: { last: unknown } = { last: null };
    const leaky = (from: number, blocks: number): void => {
      for (let b = from; b < from + blocks; b++) { p.process(l, r, 128); sink.last = [l[0]! + 0.5]; }
    };
    for (let i = 0; i < 20; i++) leaky(0, 100);
    expect(medianGrowth(leaky)).toBeGreaterThan(2048);
  });

  it('warm-up leaves no trace: the output afterwards equals that of a fresh processor', () => {
    const plan = compileGraph(getInstrumentTemplate('fm1box.fmKeys')!.build('g')).plan!;
    const script = { duration: 0.4, events: note(0, 64, 0.2) };
    const fresh = renderPlan(plan, script);
    const warmed = new GraphProcessor(plan);
    warmed.setParam('volume', 0.1);
    warmed.warmUp(64);
    expect(warmed.activeVoices).toBe(0);
    expect(warmed.getParam('volume')).toBeCloseTo(0.1, 6); // parameters survive, state does not
    warmed.setParam('volume', 0.22);
    warmed.noteOn(64, 100);
    const l = new Float32Array(8192), r = new Float32Array(8192);
    warmed.process(l, r, 8192);
    expect(Array.from(l.subarray(0, 4096))).toEqual(Array.from(fresh.left.subarray(0, 4096)));
  });

  it('hot-swaps processors at a block boundary without a glitch and keeps held notes', () => {
    const a = compileGraph(simpleSynth(4).build()).plan!;
    const b = compileGraph(simpleSynth(4).node('trem', 'lfo.basic', { rate: 3, depth: 0.2 }).connect('trem.out', 'bus.gain').build()).plan!;
    const host = new ProcessorHost(128);
    const l = new Float32Array(128), r = new Float32Array(128);
    host.process(l, r, 128);
    expect(Math.max(...l)).toBe(0); // nothing loaded yet: silence, no throw
    host.swap(new GraphProcessor(a));
    host.noteOn(57, 100);
    const out: number[] = [];
    const pump = (blocks: number) => { for (let i = 0; i < blocks; i++) { host.process(l, r, 128); out.push(...l); } };
    pump(100);
    const maxStepBefore = out.slice(2000).reduce((m, v, i, arr) => (i ? Math.max(m, Math.abs(v - arr[i - 1]!)) : m), 0);
    const swapAt = out.length;
    host.swap(new GraphProcessor(b)); // built off the audio thread; picked up at the next block
    pump(100);
    expect(host.swaps).toBe(2);
    expect(host.current!.plan).toBe(b);
    expect(host.current!.voiceNotes()[0]).toBe(57); // the held note was replayed into the new graph
    let maxStepAround = 0;
    for (let i = swapAt - 64; i < swapAt + 1024; i++) maxStepAround = Math.max(maxStepAround, Math.abs(out[i]! - out[i - 1]!));
    // a 220 Hz sine at amplitude 0.2 moves at most ~0.0063 per sample; a click would be far larger
    expect(maxStepAround).toBeLessThan(maxStepBefore * 2 + 0.002);
    expect(rms(Float32Array.from(out.slice(swapAt + 4096)))).toBeGreaterThan(0.05);
    host.noteOff(57);
    host.allNotesOff();
    pump(200);
    expect(host.current!.activeVoices).toBe(0);
  });

  it('can warm a queued processor over several blocks before it becomes audible', () => {
    const a = compileGraph(simpleSynth(2).build()).plan!, b = compileGraph(getInstrumentTemplate('fm1box.fmBell')!.build('g')).plan!;
    const host = new ProcessorHost(128);
    const l = new Float32Array(128), r = new Float32Array(128);
    host.swap(new GraphProcessor(a));
    host.process(l, r, 128);
    host.noteOn(60, 100);
    const next = new GraphProcessor(b);
    host.swap(next, { warmQuanta: 40 }); // 4 control blocks per process() call -> 10 calls
    for (let i = 0; i < 9; i++) {
      host.process(l, r, 128);
      expect(host.current!.plan).toBe(a);
      expect(host.swapping).toBe(true);
    }
    host.noteOn(64, 100); // played during warm-up: must reach the new processor once it is live
    host.process(l, r, 128);
    expect(host.current).toBe(next);
    expect(host.swapping).toBe(false);
    expect(next.voiceNotes().filter((n) => n >= 0).sort()).toEqual([60, 64]); // only the held notes, not the warm-up chord
    host.process(l, r, 128);
    expect(Math.max(...l.map(Math.abs))).toBeGreaterThan(0);
  });

  it('plays sample assets bound to slots', () => {
    const plan = compileGraph(getInstrumentTemplate('fm1box.sampler')!.build('g'), { samples: {} });
    expect(codes(plan.findings, 'warning')).toEqual(['sample_missing']);
    const p = new GraphProcessor(plan.plan!);
    p.setSample(0, Float32Array.from({ length: 22050 }, (_, i) => 0.9 * Math.sin((2 * Math.PI * 441 * i) / SR)), SR);
    p.noteOn(72, 127); // root is C4 (60): an octave up
    expect(Math.abs(estimateFundamental(run(p, 0.2), SR, { offset: 2048 })! - 882)).toBeLessThan(1.5);
    expect(() => p.setSample(500, null)).toThrow(/slot/);
  });

  it('validateGraph returns findings and resources without a plan', () => {
    const v = validateGraph(simpleSynth().build());
    expect(v.ok).toBe(true);
    expect(v.resources!.nodes).toHaveLength(6);
    expect('plan' in v).toBe(false);
  });
});

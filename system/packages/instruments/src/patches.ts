/**
 * FM1box built-in instruments: DSP graph templates assembled from the built-in kernels, with exposed
 * parameters, presets and a short demo phrase. These are FM1box originals — they are NOT engines of the
 * official firmware (those are catalogued separately in official.ts).
 */
import type { DspGraph, DspNode, ParamDef, Preset } from '@fm1box/project-model';
import { getBuiltinKernel } from './library';
import { note, type MidiEvent, type MidiScript } from './render';

type GraphParam = DspGraph['params'][number];

/** Small fluent builder for DspGraphs; edge kinds are taken from the kernel definitions. */
export class GraphBuilder {
  private nodes: DspNode[] = [];
  private edges: DspGraph['edges'] = [];
  private params: GraphParam[] = [];
  constructor(readonly id: string, readonly name: string, readonly polyphony = 1) {}

  node(id: string, type: string, params: Record<string, number> = {}, name?: string): this {
    this.nodes.push({ id, type, params, pos: { x: 0, y: 0 }, ...(name ? { name } : {}) });
    return this;
  }
  /** connect('osc.out', 'filter.in', amount) */
  connect(from: string, to: string, amount = 1): this {
    const [fn, fp] = split(from), [tn, tp] = split(to);
    const src = this.nodes.find((n) => n.id === fn);
    if (!src) throw new Error(`connect: unknown node "${fn}"`);
    const kind = getBuiltinKernel(src.type)?.def.outputs.find((p) => p.id === fp)?.kind;
    if (!kind) throw new Error(`connect: ${src.type} has no output "${fp}"`);
    this.edges.push({ id: `e${this.edges.length + 1}`, from: { node: fn, port: fp }, to: { node: tn, port: tp }, kind, amount });
    return this;
  }
  /** Expose a graph parameter; range/unit/curve default to the first target's definition. */
  expose(id: string, name: string, targets: string[], extra: Partial<ParamDef> = {}): this {
    const [n0, p0] = split(targets[0]!);
    const node = this.nodes.find((n) => n.id === n0);
    const def = node ? getBuiltinKernel(node.type)?.def.params.find((p) => p.id === p0) : undefined;
    if (!node || !def) throw new Error(`expose: unknown target "${targets[0]}"`);
    this.params.push({
      id, name, type: def.type ?? 'float', min: def.min, max: def.max, default: node.params[p0] ?? def.default,
      curve: def.curve ?? 'linear', ...(def.unit ? { unit: def.unit } : {}), ...(def.step ? { step: def.step } : {}),
      ...(def.options ? { options: def.options } : {}), ...extra,
      targets: targets.map((t) => { const [n, p] = split(t); return { node: n, param: p }; }),
    });
    return this;
  }
  build(): DspGraph {
    autoLayout(this.nodes, this.edges);
    return { id: this.id, name: this.name, polyphony: this.polyphony, nodes: this.nodes, edges: this.edges, params: this.params };
  }
}

function split(ref: string): [string, string] {
  const i = ref.lastIndexOf('.');
  if (i <= 0) throw new Error(`"${ref}" should look like "node.port"`);
  return [ref.slice(0, i), ref.slice(i + 1)];
}

/** Left-to-right layered layout by longest path from the sources (feedback edges ignored). */
export function autoLayout(nodes: DspNode[], edges: DspGraph['edges']): void {
  const depth = new Map<string, number>(nodes.map((n) => [n.id, 0]));
  for (let pass = 0; pass < nodes.length; pass++) {
    let changed = false;
    for (const e of edges) {
      const d = (depth.get(e.from.node) ?? 0) + 1;
      if (d > (depth.get(e.to.node) ?? 0) && d <= nodes.length) { depth.set(e.to.node, d); changed = true; }
    }
    if (!changed) break;
  }
  const rows = new Map<number, number>();
  for (const n of nodes) {
    const d = depth.get(n.id) ?? 0, row = rows.get(d) ?? 0;
    rows.set(d, row + 1);
    n.pos = { x: 40 + d * 230, y: 40 + row * 150 };
  }
}

/** A built-in FM1box instrument: a DSP graph template plus presets and a demo phrase. */
export interface InstrumentTemplate {
  /** Catalog id, "fm1box.<name>". */
  id: string;
  name: string;
  category: string;
  description: string;
  tags: string[];
  /** Build a fresh graph with the given id (new objects on every call; nodes auto-laid out). */
  build(graphId: string): DspGraph;
  /** Values keyed by graph parameter id. */
  presets: Preset[];
  /** A short phrase that shows the instrument off (used for audition and golden renders). */
  demo: MidiScript;
}

const seq = (...parts: MidiEvent[][]): MidiEvent[] => parts.flat();

/** All built-in instruments in catalogue order (FM1box originals built from FM1box kernels, not official engines). */
export const INSTRUMENT_TEMPLATES: InstrumentTemplate[] = [
  {
    id: 'fm1box.fmBell', name: 'FM Bell', category: 'fm', tags: ['fm', 'bell', 'poly'],
    description: 'Two-operator FM bell: an inharmonic modulator (ratio 3.5) with a decaying index into a sine carrier. 8 voices.',
    build: (id) => new GraphBuilder(id, 'FM Bell', 8)
      .node('note', 'midi.note')
      .node('envMod', 'env.adsr', { attack: 0.001, decay: 1.2, sustain: 0, release: 0.8 })
      .node('envAmp', 'env.adsr', { attack: 0.002, decay: 2.5, sustain: 0, release: 1.2 })
      .node('amp', 'mod.mul')
      .node('mod', 'fm.op', { ratio: 3.5, level: 1 })
      .node('car', 'fm.op', { ratio: 1, level: 1 })
      .node('bus', 'bus.voiceMix', { gain: 0.3 })
      .node('out', 'out.stereo')
      .connect('note.gate', 'envMod.gate').connect('note.trig', 'envMod.trig')
      .connect('note.gate', 'envAmp.gate').connect('note.trig', 'envAmp.trig')
      .connect('envAmp.out', 'amp.a').connect('note.vel', 'amp.b')
      .connect('note.pitch', 'mod.pitch').connect('note.pitch', 'car.pitch')
      .connect('envMod.out', 'mod.env').connect('amp.out', 'car.env')
      .connect('mod.out', 'car.pm', 0.4)
      .connect('car.out', 'bus.in').connect('bus.out', 'out.in')
      .expose('ratio', 'Mod ratio', ['mod.ratio'], { cc: 20 })
      .expose('index', 'Mod level', ['mod.level'], { cc: 74 })
      .expose('decay', 'Decay', ['envAmp.decay'], { cc: 72 })
      .expose('brightDecay', 'Bright decay', ['envMod.decay'], { cc: 75 })
      .expose('volume', 'Volume', ['bus.gain'], { cc: 7 })
      .build(),
    presets: [
      { id: 'bell', name: 'Bell', values: { ratio: 3.5, index: 1, decay: 2.5, brightDecay: 1.2, volume: 0.3 } },
      { id: 'glass', name: 'Glass', values: { ratio: 7, index: 0.6, decay: 1.4, brightDecay: 0.4, volume: 0.3 } },
      { id: 'chime', name: 'Chime', values: { ratio: 5.19, index: 0.8, decay: 4, brightDecay: 2.5, volume: 0.25 } },
    ],
    demo: { duration: 3, events: seq(note(0, 72, 0.4, 110), note(0.5, 76, 0.4, 90), note(1, 79, 0.4, 100), note(1.5, 84, 0.8, 120)) },
  },
  {
    id: 'fm1box.fmKeys', name: 'FM Keys', category: 'fm', tags: ['fm', 'keys', 'poly', '4-op'],
    description: 'Four-operator FM electric piano: two modulator-carrier stacks (one with feedback) through a chorus. 8 voices.',
    build: (id) => new GraphBuilder(id, 'FM Keys', 8)
      .node('note', 'midi.note')
      .node('envA', 'env.adsr', { attack: 0.002, decay: 1.8, sustain: 0.15, release: 0.35 })
      .node('envB', 'env.adsr', { attack: 0.001, decay: 0.5, sustain: 0, release: 0.2 })
      .node('ampA', 'mod.mul').node('ampB', 'mod.mul')
      .node('m1', 'fm.op', { ratio: 1, level: 0.7, feedback: 0.2 })
      .node('c1', 'fm.op', { ratio: 1, level: 1 })
      .node('m2', 'fm.op', { ratio: 14, level: 0.5 })
      .node('c2', 'fm.op', { ratio: 1, level: 0.6, detune: 4 })
      .node('bus', 'bus.voiceMix', { gain: 0.22 })
      .node('chorus', 'fx.chorus', { rate: 0.6, depth: 0.35, mix: 0.4 })
      .node('out', 'out.stereo')
      .connect('note.gate', 'envA.gate').connect('note.trig', 'envA.trig')
      .connect('note.gate', 'envB.gate').connect('note.trig', 'envB.trig')
      .connect('envA.out', 'ampA.a').connect('note.vel', 'ampA.b')
      .connect('envB.out', 'ampB.a').connect('note.vel', 'ampB.b')
      .connect('note.pitch', 'm1.pitch').connect('note.pitch', 'c1.pitch').connect('note.pitch', 'm2.pitch').connect('note.pitch', 'c2.pitch')
      .connect('ampA.out', 'm1.env').connect('ampA.out', 'c1.env').connect('ampB.out', 'm2.env').connect('ampA.out', 'c2.env')
      .connect('m1.out', 'c1.pm', 0.35).connect('m2.out', 'c2.pm', 0.25)
      .connect('c1.out', 'bus.in').connect('c2.out', 'bus.in')
      .connect('bus.out', 'chorus.in').connect('chorus.l', 'out.l').connect('chorus.r', 'out.r')
      .expose('tine', 'Tine level', ['m2.level'], { cc: 74 })
      .expose('body', 'Body level', ['m1.level'], { cc: 71 })
      .expose('decay', 'Decay', ['envA.decay'], { cc: 72 })
      .expose('chorus', 'Chorus', ['chorus.mix'], { cc: 93 })
      .expose('volume', 'Volume', ['bus.gain'], { cc: 7 })
      .build(),
    presets: [
      { id: 'ep', name: 'E-Piano', values: { tine: 0.5, body: 0.7, decay: 1.8, chorus: 0.4, volume: 0.22 } },
      { id: 'soft', name: 'Soft Keys', values: { tine: 0.15, body: 0.4, decay: 2.5, chorus: 0.55, volume: 0.25 } },
    ],
    demo: { duration: 3, events: seq(note(0, 60, 0.9, 100), note(0, 64, 0.9, 90), note(0, 67, 0.9, 95), note(1, 65, 0.9, 100), note(1, 69, 0.9, 90), note(1, 72, 0.9, 110)) },
  },
  {
    id: 'fm1box.subBass', name: 'Sub Bass', category: 'subtractive', tags: ['bass', 'mono', 'subtractive'],
    description: 'Monophonic legato bass: saw and sub pulse into a ladder filter with envelope and key tracking, then soft drive.',
    build: (id) => new GraphBuilder(id, 'Sub Bass', 1)
      .node('note', 'midi.note', { mode: 2, glide: 0.04 })
      .node('saw', 'osc.saw', { gain: 0.6 })
      .node('sub', 'osc.pulse', { coarse: -12, width: 0.5, gain: 0.5 })
      .node('mix', 'mix.mixer4')
      .node('fenv', 'env.adsr', { attack: 0.002, decay: 0.25, sustain: 0.2, release: 0.15 })
      .node('filter', 'filter.ladder', { cutoff: 220, res: 0.35, keytrack: 0.5, drive: 1.5 })
      .node('aenv', 'env.adsr', { attack: 0.002, decay: 0.3, sustain: 0.8, release: 0.12 })
      .node('amp', 'mod.mul')
      .node('vca', 'mix.vca')
      .node('drive', 'fx.dist', { drive: 6, mode: 0, level: 0.8 })
      .node('out', 'out.stereo')
      .connect('note.pitch', 'saw.pitch').connect('note.pitch', 'sub.pitch').connect('note.pitch', 'filter.pitch')
      .connect('saw.out', 'mix.in1').connect('sub.out', 'mix.in2')
      .connect('note.gate', 'fenv.gate').connect('note.trig', 'fenv.trig')
      .connect('note.gate', 'aenv.gate').connect('note.trig', 'aenv.trig')
      .connect('mix.out', 'filter.in').connect('fenv.out', 'filter.mod', 3)
      .connect('aenv.out', 'amp.a').connect('note.vel', 'amp.b')
      .connect('filter.out', 'vca.in').connect('amp.out', 'vca.cv')
      .connect('vca.out', 'drive.in').connect('drive.out', 'out.in')
      .expose('cutoff', 'Cutoff', ['filter.cutoff'], { cc: 74 })
      .expose('resonance', 'Resonance', ['filter.res'], { cc: 71 })
      .expose('envDecay', 'Env decay', ['fenv.decay'], { cc: 75 })
      .expose('glide', 'Glide', ['note.glide'], { cc: 5 })
      .expose('drive', 'Drive', ['drive.drive'], { cc: 76 })
      .build(),
    presets: [
      { id: 'sub', name: 'Sub', values: { cutoff: 220, resonance: 0.35, envDecay: 0.25, glide: 0.04, drive: 6 } },
      { id: 'acid', name: 'Acid', values: { cutoff: 400, resonance: 0.85, envDecay: 0.18, glide: 0.08, drive: 14 } },
      { id: 'round', name: 'Round', values: { cutoff: 140, resonance: 0.1, envDecay: 0.5, glide: 0, drive: 0 } },
    ],
    demo: { duration: 2, events: seq(note(0, 36, 0.22, 110), note(0.25, 36, 0.22, 90), note(0.5, 48, 0.2, 100), note(0.75, 39, 0.3, 110), note(1.0, 41, 0.22, 100), note(1.25, 36, 0.5, 120)) },
  },
  {
    id: 'fm1box.drumKit', name: 'Drum Kit', category: 'drums', tags: ['drums', 'kit'],
    description: 'Synthesised kick (C1), snare (D1), closed hat (F#1) and open hat (A#1), General MIDI note numbers.',
    build: (id) => new GraphBuilder(id, 'Drum Kit', 1)
      .node('padKick', 'midi.trig', { note: 36 }).node('padSnare', 'midi.trig', { note: 38 })
      .node('padHat', 'midi.trig', { note: 42 }).node('padOpen', 'midi.trig', { note: 46 })
      .node('kick', 'drum.kick').node('snare', 'drum.snare')
      .node('hat', 'drum.hat', { decay: 0.05 }).node('open', 'drum.hat', { decay: 0.4, level: 0.45 })
      .node('mix', 'mix.mixer4', { master: 0.6 })
      .node('out', 'out.stereo')
      .connect('padKick.trig', 'kick.trig').connect('padSnare.trig', 'snare.trig')
      .connect('padHat.trig', 'hat.trig').connect('padOpen.trig', 'open.trig')
      .connect('kick.out', 'mix.in1').connect('snare.out', 'mix.in2').connect('hat.out', 'mix.in3').connect('open.out', 'mix.in4')
      .connect('mix.out', 'out.in')
      .expose('kickTune', 'Kick tune', ['kick.tune'], { cc: 20 })
      .expose('kickDecay', 'Kick decay', ['kick.decay'], { cc: 21 })
      .expose('snareTone', 'Snare tone', ['snare.tone'], { cc: 22 })
      .expose('hatDecay', 'Hat decay', ['hat.decay'], { cc: 23 })
      .expose('volume', 'Volume', ['mix.master'], { cc: 7 })
      .build(),
    presets: [
      { id: 'tight', name: 'Tight', values: { kickTune: 50, kickDecay: 0.35, snareTone: 0.5, hatDecay: 0.05, volume: 0.6 } },
      { id: 'boom', name: 'Boom', values: { kickTune: 42, kickDecay: 0.9, snareTone: 0.3, hatDecay: 0.08, volume: 0.6 } },
    ],
    demo: {
      duration: 2,
      events: seq(
        ...[0, 0.75, 1, 1.75].map((t) => note(t, 36, 0.05, 120)),
        ...[0.5, 1.5].map((t) => note(t, 38, 0.05, 110)),
        ...[0, 0.25, 0.5, 0.75, 1, 1.25, 1.5].map((t, i) => note(t, 42, 0.03, i % 2 ? 70 : 100)),
        note(1.75, 46, 0.05, 100),
      ),
    },
  },
  {
    id: 'fm1box.pluck', name: 'String Pluck', category: 'physical', tags: ['pluck', 'physical', 'poly'],
    description: 'Karplus-Strong plucked string with a touch of delay. 6 voices.',
    build: (id) => new GraphBuilder(id, 'String Pluck', 6)
      .node('note', 'midi.note')
      .node('string', 'phys.pluck', { decay: 2.5, bright: 0.6 })
      .node('bus', 'bus.voiceMix', { gain: 0.6 })
      .node('delay', 'fx.delay', { time: 280, feedback: 0.3, mix: 0.2 })
      .node('out', 'out.stereo')
      .connect('note.pitch', 'string.pitch').connect('note.trig', 'string.trig')
      .connect('string.out', 'bus.in').connect('bus.out', 'delay.in').connect('delay.out', 'out.in')
      .expose('decay', 'Decay', ['string.decay'], { cc: 72 })
      .expose('brightness', 'Brightness', ['string.bright'], { cc: 74 })
      .expose('echo', 'Echo', ['delay.mix'], { cc: 91 })
      .build(),
    presets: [
      { id: 'nylon', name: 'Nylon', values: { decay: 2.5, brightness: 0.6, echo: 0.2 } },
      { id: 'muted', name: 'Muted', values: { decay: 0.4, brightness: 0.25, echo: 0.1 } },
      { id: 'harp', name: 'Harp', values: { decay: 5, brightness: 0.9, echo: 0.3 } },
    ],
    demo: { duration: 3, events: seq(note(0, 52, 0.3), note(0.3, 59, 0.3), note(0.6, 64, 0.3), note(0.9, 68, 0.3), note(1.2, 71, 1)) },
  },
  {
    id: 'fm1box.wavePad', name: 'Wave Pad', category: 'wavetable', tags: ['pad', 'wavetable', 'poly'],
    description: 'Two detuned wavetable oscillators with an LFO sweeping the table position, a state-variable filter and chorus. 6 voices.',
    build: (id) => new GraphBuilder(id, 'Wave Pad', 6)
      .node('note', 'midi.note')
      .node('lfo', 'lfo.basic', { rate: 0.25, shape: 1, depth: 1, unipolar: 1 })
      .node('oscA', 'wt.osc', { position: 0.3, fine: -6, gain: 0.5 })
      .node('oscB', 'wt.osc', { position: 0.45, fine: 7, gain: 0.5 })
      .node('filter', 'filter.svf', { cutoff: 1800, res: 0.15, keytrack: 0.3 })
      .node('env', 'env.adsr', { attack: 0.4, decay: 0.8, sustain: 0.8, release: 0.9 })
      .node('amp', 'mod.mul')
      .node('vca', 'mix.vca')
      .node('bus', 'bus.voiceMix', { gain: 0.35 })
      .node('chorus', 'fx.chorus', { rate: 0.4, depth: 0.6, mix: 0.5 })
      .node('out', 'out.stereo')
      .connect('note.pitch', 'oscA.pitch').connect('note.pitch', 'oscB.pitch').connect('note.pitch', 'filter.pitch')
      .connect('lfo.out', 'oscA.position', 0.3).connect('lfo.out', 'oscB.position', 0.25)
      .connect('oscA.out', 'filter.in').connect('oscB.out', 'filter.in')
      .connect('note.gate', 'env.gate').connect('env.out', 'amp.a').connect('note.vel', 'amp.b')
      .connect('filter.lp', 'vca.in').connect('amp.out', 'vca.cv')
      .connect('vca.out', 'bus.in').connect('bus.out', 'chorus.in').connect('chorus.l', 'out.l').connect('chorus.r', 'out.r')
      .expose('position', 'Wave position', ['oscA.position', 'oscB.position'], { cc: 74 })
      .expose('cutoff', 'Cutoff', ['filter.cutoff'], { cc: 71 })
      .expose('attack', 'Attack', ['env.attack'], { cc: 73 })
      .expose('release', 'Release', ['env.release'], { cc: 72 })
      .expose('motion', 'Motion rate', ['lfo.rate'], { cc: 76 })
      .build(),
    presets: [
      { id: 'glass', name: 'Glass Pad', values: { position: 0.3, cutoff: 1800, attack: 0.4, release: 0.9, motion: 0.25 } },
      { id: 'dark', name: 'Dark Pad', values: { position: 0.1, cutoff: 600, attack: 0.9, release: 1.6, motion: 0.1 } },
    ],
    demo: { duration: 4, events: seq(note(0, 57, 2.2, 90), note(0, 60, 2.2, 80), note(0, 64, 2.2, 85)) },
  },
  {
    id: 'fm1box.sampler', name: 'Sampler', category: 'sampling', tags: ['sampler', 'poly'],
    description: 'Plays the sample in slot 0 chromatically (root C4) with an amplitude envelope. 8 voices. Needs a sample asset assigned to the slot.',
    build: (id) => new GraphBuilder(id, 'Sampler', 8)
      .node('note', 'midi.note')
      .node('player', 'sample.player', { slot: 0, root: 60 })
      .node('env', 'env.adsr', { attack: 0.001, decay: 0.2, sustain: 1, release: 0.15 })
      .node('vca', 'mix.vca')
      .node('bus', 'bus.voiceMix', { gain: 0.7 })
      .node('out', 'out.stereo')
      .connect('note.pitch', 'player.pitch').connect('note.trig', 'player.trig').connect('note.gate', 'player.gate')
      .connect('note.gate', 'env.gate').connect('note.trig', 'env.trig')
      .connect('player.out', 'vca.in').connect('env.out', 'vca.cv')
      .connect('vca.out', 'bus.in').connect('bus.out', 'out.in')
      .expose('tune', 'Tune', ['player.tune'], { cc: 20 })
      .expose('start', 'Start', ['player.start'], { cc: 21 })
      .expose('release', 'Release', ['env.release'], { cc: 72 })
      .expose('volume', 'Volume', ['bus.gain'], { cc: 7 })
      .build(),
    presets: [{ id: 'init', name: 'Init', values: { tune: 0, start: 0, release: 0.15, volume: 0.7 } }],
    demo: { duration: 2, events: seq(note(0, 60, 0.4), note(0.5, 64, 0.4), note(1, 67, 0.6)) },
  },
  {
    id: 'fm1box.grainTexture', name: 'Grain Texture', category: 'granular', tags: ['granular', 'texture', 'drone'],
    description: 'A plucked string feeding the live granulator and a reverb: evolving textures from single notes. 4 voices.',
    build: (id) => new GraphBuilder(id, 'Grain Texture', 4)
      .node('note', 'midi.note')
      .node('string', 'phys.pluck', { decay: 4, bright: 0.8 })
      .node('bus', 'bus.voiceMix', { gain: 0.6 })
      .node('grains', 'gran.cloud', { size: 90, density: 18, pitch: 12, spray: 0.6, mix: 0.6 })
      .node('reverb', 'fx.reverb', { size: 0.8, damp: 0.3, mix: 0.4 })
      .node('out', 'out.stereo')
      .connect('note.pitch', 'string.pitch').connect('note.trig', 'string.trig')
      .connect('string.out', 'bus.in').connect('bus.out', 'grains.in').connect('grains.out', 'reverb.in')
      .connect('reverb.l', 'out.l').connect('reverb.r', 'out.r')
      .expose('grainSize', 'Grain size', ['grains.size'], { cc: 74 })
      .expose('density', 'Density', ['grains.density'], { cc: 71 })
      .expose('shift', 'Pitch shift', ['grains.pitch'], { cc: 76 })
      .expose('space', 'Reverb', ['reverb.mix'], { cc: 91 })
      .build(),
    presets: [
      { id: 'shimmer', name: 'Shimmer', values: { grainSize: 90, density: 18, shift: 12, space: 0.4 } },
      { id: 'cloud', name: 'Cloud', values: { grainSize: 160, density: 40, shift: 0, space: 0.6 } },
    ],
    demo: { duration: 4, events: seq(note(0, 48, 0.5), note(1, 55, 0.5), note(2, 60, 0.5)) },
  },
];

/** Built-in instrument by catalogue id (e.g. `fm1box.fmBell`), or undefined. */
export function getInstrumentTemplate(id: string): InstrumentTemplate | undefined {
  return INSTRUMENT_TEMPLATES.find((t) => t.id === id);
}

/** A longer drum pattern (two bars at 120 bpm) for golden tests. */
export const DRUM_PATTERN: MidiScript = {
  duration: 4,
  events: seq(
    ...[0, 0.75, 1, 1.5, 2, 2.75, 3, 3.5].map((t) => note(t, 36, 0.05, 118)),
    ...[0.5, 1.5, 2.5, 3.5].map((t) => note(t, 38, 0.05, 108)),
    ...Array.from({ length: 16 }, (_, i) => note(i * 0.25, 42, 0.03, i % 2 ? 64 : 100)),
    note(3.75, 46, 0.05, 100),
  ),
};

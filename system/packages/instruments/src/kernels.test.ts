/**
 * Behavioural tests: every built-in kernel is exercised through its generated host kernel and checked
 * against what it is supposed to do (pitch, timing, attenuation, ...), not just "produces numbers".
 */
import { describe, expect, it } from 'vitest';
import { bandEnergy, estimateFundamental, spectralPeak, spectrum } from './analysis';
import { GENERATED_KERNELS } from './generated/kernels';
import { KernelHarness, type HarnessOptions } from './instance';
import { builtinKernels, getBuiltinKernel } from './library';
import { quantizeSample } from './runtime';

const SR = 44100;
const BIN = SR / 8192;
const covered = new Set<string>();

function K(id: string, params: Record<string, number> = {}, opts: HarnessOptions = {}): KernelHarness {
  covered.add(id);
  return new KernelHarness(getBuiltinKernel(id)!, GENERATED_KERNELS[id]!, { params, ...opts });
}
const sine = (hz: number, amp = 1) => (_p: string, i: number) => amp * Math.sin((2 * Math.PI * hz * i) / SR);
const peakHz = (x: Float32Array, offset = 0, size = 8192) => spectralPeak(spectrum(x, SR, size, offset), 20).hz;
/** Magnitude of the spectral component at `hz` (largest bin within +-2 bins). */
function mag(x: Float32Array, hz: number, offset = 0, size = 8192): number {
  const s = spectrum(x, SR, size, offset), c = Math.round(hz / s.binHz);
  let m = 0;
  for (let b = c - 2; b <= c + 2; b++) m = Math.max(m, s.magnitude[b] ?? 0);
  return m;
}
function rms(x: Float32Array, from = 0, to = x.length): number {
  let s = 0;
  for (let i = from; i < to; i++) s += x[i]! * x[i]!;
  return Math.sqrt(s / Math.max(1, to - from));
}
const peak = (x: Float32Array, from = 0, to = x.length) => { let m = 0; for (let i = from; i < to; i++) m = Math.max(m, Math.abs(x[i]!)); return m; };
const mean = (x: Float32Array) => x.reduce((s, v) => s + v, 0) / x.length;
/** Steady-state gain of a filter-like kernel for a sine at `hz`. */
function gainAt(h: KernelHarness, out: string, hz: number, amp = 0.5): number {
  h.reset();
  const y = h.render(out, 16384, sine(hz, amp));
  return (rms(y, 8192) * Math.SQRT2) / amp;
}
/** Energy that is not within +-3 bins of a harmonic of f0, relative to the total (aliasing measure). */
function inharmonicRatio(x: Float32Array, f0: number): number {
  const s = spectrum(x, SR, 16384, 4096);
  let total = 0, off = 0;
  for (let b = 4; b < s.magnitude.length; b++) {
    const e = s.magnitude[b]! ** 2, hz = b * s.binHz, k = Math.round(hz / f0);
    total += e;
    if (k < 1 || Math.abs(hz - k * f0) > 3.5 * s.binHz) off += e;
  }
  return off / total;
}

describe('FM', () => {
  it('fm.op: ratio sets the frequency, pm creates sidebands, feedback adds harmonics, env scales smoothly', () => {
    expect(Math.abs(peakHz(K('fm.op').render('out', 16384)) - 440)).toBeLessThan(BIN);
    expect(Math.abs(peakHz(K('fm.op', { ratio: 2 }).render('out', 16384)) - 880)).toBeLessThan(BIN);
    expect(Math.abs(peakHz(K('fm.op', { detune: 100 }).render('out', 16384)) - 466.16)).toBeLessThan(BIN);
    // phase modulation by a 110 Hz sine with index 0.5 cycles: sidebands at 440 +- 110
    const pm = K('fm.op').render('out', 16384, sine(110, 0.5));
    expect(mag(pm, 550)).toBeGreaterThan(0.2);
    expect(mag(pm, 330)).toBeGreaterThan(0.2);
    expect(mag(K('fm.op').render('out', 16384), 550)).toBeLessThan(1e-3);
    // self feedback turns the sine towards a saw: 2nd harmonic appears
    expect(mag(K('fm.op', { feedback: 0.8 }).render('out', 16384), 880)).toBeGreaterThan(0.05);
    expect(mag(K('fm.op').render('out', 16384), 880)).toBeLessThan(1e-3);
    // level * env, ramped across the block: no step larger than 1/32 of the change
    const h = K('fm.op', { ratio: 0 });
    h.F[0] = 0.25; // phase 0.25 -> sin = 1 with a frozen oscillator (ratio 0)
    const y = h.render('out', 64, undefined, (b) => h.set('env', b === 0 ? 1 : 0));
    expect(y[31]).toBeCloseTo(1, 5);
    expect(y[63]).toBeCloseTo(0, 5);
    for (let i = 33; i < 64; i++) expect(y[i - 1]! - y[i]!).toBeCloseTo(1 / 32, 4);
  });
});

describe('oscillators', () => {
  it('osc.sine: 440 Hz peak within one bin, low distortion, coarse/ratio/gain', () => {
    const y = K('osc.sine').render('out', 16384);
    expect(Math.abs(peakHz(y) - 440)).toBeLessThan(BIN);
    expect(mag(y, 440)).toBeGreaterThan(0.95);
    expect(mag(y, 880)).toBeLessThan(1e-4);
    expect(mag(y, 1320)).toBeLessThan(1e-4);
    expect(Math.abs(peakHz(K('osc.sine', { coarse: 12 }).render('out', 16384)) - 880)).toBeLessThan(BIN);
    expect(Math.abs(peakHz(K('osc.sine', { ratio: 0.5 }).render('out', 16384)) - 220)).toBeLessThan(BIN);
    expect(peak(K('osc.sine', { gain: 0.25 }).render('out', 4096))).toBeCloseTo(0.25, 3);
    const low = K('osc.sine');
    low.set('pitch', 57);
    expect(Math.abs(peakHz(low.render('out', 16384)) - 220)).toBeLessThan(BIN);
  });

  it('osc.saw: harmonic series 1/k and aliasing far below a naive saw', () => {
    const y = K('osc.saw').render('out', 16384);
    expect(Math.abs(peakHz(y) - 440)).toBeLessThan(BIN);
    expect(mag(y, 880) / mag(y, 440)).toBeGreaterThan(0.45);
    expect(mag(y, 880) / mag(y, 440)).toBeLessThan(0.55);
    expect(mag(y, 1320) / mag(y, 440)).toBeGreaterThan(0.3);
    expect(Math.abs(mean(y))).toBeLessThan(0.01);
    // C7 (2093 Hz): compare aliasing with a trivial (non band-limited) saw of the same frequency
    const h = K('osc.saw');
    h.set('pitch', 96);
    const f0 = 440 * 2 ** (27 / 12);
    const blep = h.render('out', 32768);
    const naive = new Float32Array(32768);
    for (let i = 0, ph = 0; i < naive.length; i++) { naive[i] = 2 * ph - 1; ph += f0 / SR; if (ph >= 1) ph -= 1; }
    const a = inharmonicRatio(blep, f0), b = inharmonicRatio(naive, f0);
    expect(a).toBeLessThan(0.002);
    expect(a).toBeLessThan(b / 10);
  });

  it('osc.pulse: square has only odd harmonics, width changes the spectrum, no DC, band-limited', () => {
    const sq = K('osc.pulse').render('out', 16384);
    expect(Math.abs(peakHz(sq) - 440)).toBeLessThan(BIN);
    expect(mag(sq, 880) / mag(sq, 440)).toBeLessThan(0.02);
    expect(mag(sq, 1320) / mag(sq, 440)).toBeGreaterThan(0.28);
    const narrow = K('osc.pulse', { width: 0.25 }).render('out', 16384);
    expect(mag(narrow, 880) / mag(narrow, 440)).toBeGreaterThan(0.5);
    expect(Math.abs(mean(narrow))).toBeLessThan(0.01);
    const h = K('osc.pulse');
    h.set('pitch', 96);
    expect(inharmonicRatio(h.render('out', 32768), 440 * 2 ** (27 / 12))).toBeLessThan(0.004);
  });

  it('osc.tri: odd harmonics falling as 1/k^2, unit amplitude, no drift', () => {
    const y = K('osc.tri').render('out', 32768);
    expect(Math.abs(peakHz(y, 16384) - 440)).toBeLessThan(BIN);
    const h3 = mag(y, 1320, 16384) / mag(y, 440, 16384);
    expect(h3).toBeGreaterThan(0.09);
    expect(h3).toBeLessThan(0.13);
    expect(mag(y, 880, 16384) / mag(y, 440, 16384)).toBeLessThan(0.01);
    expect(peak(y, 16384)).toBeGreaterThan(0.9);
    expect(peak(y, 16384)).toBeLessThan(1.1);
    expect(Math.abs(mean(y.subarray(16384)))).toBeLessThan(0.02);
  });

  it('osc.noise: zero mean, uniform level, flat when white, dark when coloured, seeded per instance', () => {
    const y = K('osc.noise').render('out', 65536);
    expect(Math.abs(mean(y))).toBeLessThan(0.01);
    expect(rms(y)).toBeGreaterThan(0.55);
    expect(rms(y)).toBeLessThan(0.6);
    const s = spectrum(y, SR, 32768);
    const lowBand = bandEnergy(s, 100, 5000), highBand = bandEnergy(s, 15000, 19900);
    expect(lowBand / highBand).toBeGreaterThan(0.7);
    expect(lowBand / highBand).toBeLessThan(1.4);
    const dark = spectrum(K('osc.noise', { color: 1 }).render('out', 65536), SR, 32768);
    expect(bandEnergy(dark, 100, 5000) / bandEnergy(dark, 15000, 19900)).toBeGreaterThan(50);
    const other = K('osc.noise', {}, { seed: 99 }).render('out', 64);
    expect(Array.from(other)).not.toEqual(Array.from(y.subarray(0, 64)));
    expect(Array.from(K('osc.noise').render('out', 64))).toEqual(Array.from(y.subarray(0, 64)));
  });

  it('wt.osc: position 0 is a pure sine, later frames add harmonics, pitch tracks', () => {
    const pure = K('wt.osc').render('out', 16384);
    expect(Math.abs(peakHz(pure) - 440)).toBeLessThan(BIN);
    expect(mag(pure, 880)).toBeLessThan(2e-3);
    const saw = K('wt.osc', { position: 4 / 6.999 }).render('out', 16384);
    expect(mag(saw, 880) / mag(saw, 440)).toBeGreaterThan(0.4);
    const mid = K('wt.osc', { position: 0.5 }).render('out', 16384);
    expect(mag(mid, 1320)).toBeGreaterThan(0.01);
    const h = K('wt.osc', { position: 1 });
    h.set('pitch', 45);
    expect(Math.abs(estimateFundamental(h.render('out', 16384), SR)! - 110)).toBeLessThan(0.5);
  });
});

describe('filters', () => {
  it('filter.svf: 12 dB/oct low-pass and high-pass, band-pass peak, resonance boost, stays stable', () => {
    const h = K('filter.svf', { cutoff: 1000, res: 0 });
    expect(gainAt(h, 'lp', 100)).toBeGreaterThan(0.95);
    expect(gainAt(h, 'lp', 100)).toBeLessThan(1.05);
    expect(gainAt(h, 'lp', 4000)).toBeLessThan(0.075); // two octaves above: about -24 dB
    expect(gainAt(h, 'lp', 4000)).toBeGreaterThan(0.04);
    expect(gainAt(h, 'lp', 8000)).toBeLessThan(0.02);
    expect(gainAt(h, 'hp', 10000)).toBeGreaterThan(0.9);
    expect(gainAt(h, 'hp', 250)).toBeLessThan(0.075);
    expect(gainAt(h, 'bp', 1000)).toBeGreaterThan(gainAt(h, 'bp', 250) * 1.8);
    expect(gainAt(h, 'bp', 1000)).toBeGreaterThan(gainAt(h, 'bp', 4000) * 1.8);
    const reso = K('filter.svf', { cutoff: 1000, res: 0.9 });
    expect(gainAt(reso, 'lp', 1000, 0.05)).toBeGreaterThan(3);
    // cutoff modulation in octaves and key tracking move the corner
    const mod = K('filter.svf', { cutoff: 1000, res: 0 });
    mod.set('mod', 2);
    expect(gainAt(mod, 'lp', 4000)).toBeCloseTo(0.5, 1); // now exactly at the corner: gain = Q = 0.5 at res 0
    expect(gainAt(mod, 'lp', 1000)).toBeGreaterThan(0.9);
    const kt = K('filter.svf', { cutoff: 1000, res: 0, keytrack: 1 });
    kt.set('pitch', 84);
    expect(gainAt(kt, 'lp', 4000)).toBeCloseTo(0.5, 1);
    // maximum resonance with loud noise must stay finite
    const loud = K('filter.svf', { cutoff: 18000, res: 1 });
    const y = loud.render('lp', 44100, (_p, i) => ((i * 7919) % 200) / 100 - 1);
    expect(y.every(Number.isFinite)).toBe(true);
  });

  it('filter.onepole: -3 dB at the cutoff, 6 dB/oct, high-pass is the complement', () => {
    const lp = K('filter.onepole', { cutoff: 1000 });
    expect(gainAt(lp, 'out', 1000)).toBeGreaterThan(0.66);
    expect(gainAt(lp, 'out', 1000)).toBeLessThan(0.75);
    expect(gainAt(lp, 'out', 8000)).toBeLessThan(0.2);
    expect(gainAt(lp, 'out', 50)).toBeGreaterThan(0.98);
    const hp = K('filter.onepole', { cutoff: 1000, mode: 1 });
    expect(gainAt(hp, 'out', 50)).toBeLessThan(0.08);
    expect(gainAt(hp, 'out', 10000)).toBeGreaterThan(0.9);
  });

  it('filter.ladder: 24 dB/oct, resonance peak, saturates instead of blowing up', () => {
    const h = K('filter.ladder', { cutoff: 500, res: 0 });
    expect(gainAt(h, 'out', 50, 0.1)).toBeGreaterThan(0.9);
    const g2 = gainAt(h, 'out', 2000, 0.1), g4 = gainAt(h, 'out', 4000, 0.1);
    expect(g2).toBeLessThan(0.01);
    expect(g2 / g4).toBeGreaterThan(10); // one octave further down: > 20 dB
    const res = K('filter.ladder', { cutoff: 500, res: 0.8 });
    expect(gainAt(res, 'out', 480, 0.02)).toBeGreaterThan(gainAt(res, 'out', 100, 0.02) * 2);
    const wild = K('filter.ladder', { cutoff: 2000, res: 1, drive: 4 });
    const y = wild.render('out', 44100, sine(100, 2));
    expect(y.every(Number.isFinite)).toBe(true);
    expect(peak(y)).toBeLessThan(2);
  });
});

describe('envelopes and LFO', () => {
  const BLOCK = 32 / SR;
  it('env.adsr: attack time, decay to sustain, release to zero, retrigger', () => {
    const h = K('env.adsr', { attack: 0.1, decay: 0.2, sustain: 0.5, release: 0.3 });
    const blocks = Math.round(1.2 / BLOCK);
    const gateOff = Math.round(0.6 / BLOCK);
    const env = h.renderControl('out', blocks, (b) => h.set('gate', b < gateOff ? 1 : 0));
    const at = (t: number) => env[Math.round(t / BLOCK)]!;
    const firstFull = env.findIndex((x) => x >= 1);
    expect(Math.abs(firstFull * BLOCK - 0.1)).toBeLessThan(2 * BLOCK);
    expect(at(0.05)).toBeGreaterThan(0.45);
    expect(at(0.05)).toBeLessThan(0.55);
    expect(at(0.1 + 0.2)).toBeGreaterThan(0.5);
    expect(at(0.1 + 0.2)).toBeLessThan(0.502); // -60 dB of the way from 1 to the sustain level
    expect(at(0.55)).toBeCloseTo(0.5, 3);
    expect(at(0.6 + 0.15)).toBeLessThan(0.02); // half the release time: -30 dB
    expect(at(0.6 + 0.3)).toBeGreaterThan(0.5 * 0.0008); // -60 dB below the level at release ...
    expect(at(0.6 + 0.3)).toBeLessThan(0.5 * 0.0013);    // ... after exactly the release time
    expect(at(0.6 + 0.45)).toBe(0);
    for (let i = 1; i < firstFull; i++) expect(env[i]! - env[i - 1]!).toBeCloseTo(BLOCK / 0.1, 4); // linear attack
    // retrigger while the gate is held restarts the attack from the current level
    h.set('gate', 1).set('trig', 0);
    for (let i = 0; i < 400; i++) h.run();
    const sustained = h.get('out');
    h.set('trig', 1); h.run(); h.set('trig', 0); h.run();
    expect(h.get('out')).toBeGreaterThan(sustained);
  });

  it('env.ar: trigger value scales the peak, optional gate holds, release decays', () => {
    const h = K('env.ar', { attack: 0.01, release: 0.2 });
    const env = h.renderControl('out', Math.round(0.5 / BLOCK), (b) => h.set('trig', b === 0 ? 0.5 : 0));
    expect(Math.max(...env)).toBeCloseTo(0.5, 2);
    expect(env.indexOf(Math.max(...env)) * BLOCK).toBeLessThan(0.02);
    expect(env[Math.round(0.24 / BLOCK)]).toBeLessThan(0.0015);
    expect(env[env.length - 1]).toBe(0);
    const hold = K('env.ar', { attack: 0.01, release: 0.05 });
    const held = hold.renderControl('out', 600, (b) => hold.set('trig', b === 0 ? 1 : 0).set('gate', b < 300 ? 1 : 0));
    expect(held[290]).toBeCloseTo(1, 5);
    expect(held[599]).toBe(0);
  });

  it('env.multi: reaches each level at its time, holds level 3, releases to level 4', () => {
    const h = K('env.multi', { t1: 0.05, l1: 1, t2: 0.1, l2: 0.3, t3: 0.1, l3: 0.6, t4: 0.2, l4: 0 });
    const off = Math.round(0.5 / BLOCK);
    const env = h.renderControl('out', Math.round(0.9 / BLOCK), (b) => h.set('gate', b < off ? 1 : 0));
    const at = (t: number) => env[Math.round(t / BLOCK)]!;
    expect(at(0.052)).toBeCloseTo(1, 1);
    expect(at(0.155)).toBeCloseTo(0.3, 1);
    expect(at(0.26)).toBeCloseTo(0.6, 1);
    expect(at(0.45)).toBeCloseTo(0.6, 5);
    expect(at(0.6)).toBeCloseTo(0.3, 1);
    expect(at(0.72)).toBe(0);
  });

  it('lfo.basic: rate, shapes, unipolar, sample-and-hold, reset', () => {
    const blocks = Math.round(2 / BLOCK);
    const sineLfo = K('lfo.basic', { rate: 5, shape: 0 }).renderControl('out', blocks);
    let crossings = 0;
    for (let i = 1; i < blocks; i++) if (sineLfo[i - 1]! < 0 && sineLfo[i]! >= 0) crossings++;
    expect(crossings).toBeGreaterThanOrEqual(9);
    expect(crossings).toBeLessThanOrEqual(10);
    expect(Math.max(...sineLfo)).toBeGreaterThan(0.98);
    expect(Math.min(...sineLfo)).toBeLessThan(-0.98);
    const sq = K('lfo.basic', { rate: 5, shape: 3 }).renderControl('out', blocks);
    expect(new Set(sq).size).toBe(2);
    const uni = K('lfo.basic', { rate: 5, shape: 1, unipolar: 1, depth: 0.5 }).renderControl('out', blocks);
    expect(Math.min(...uni)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...uni)).toBeLessThanOrEqual(0.5);
    expect(Math.max(...uni)).toBeGreaterThan(0.45);
    const sh = K('lfo.basic', { rate: 10, shape: 4 }).renderControl('out', blocks);
    const distinct = new Set(sh).size;
    expect(distinct).toBeGreaterThanOrEqual(18); // one new random value per cycle: about 20 in 2 s
    expect(distinct).toBeLessThanOrEqual(21);
    const saw = K('lfo.basic', { rate: 1, shape: 2 });
    const reset = saw.renderControl('out', 400, (b) => saw.set('trig', b === 200 ? 1 : 0));
    expect(reset[199]).toBeGreaterThan(-1 + 0.1);
    expect(reset[200]).toBeCloseTo(-1, 5);
    const fast = K('lfo.basic', { rate: 5, shape: 0 });
    fast.set('fm', 1); // one octave up: 10 Hz
    const f = fast.renderControl('out', blocks);
    let c2 = 0;
    for (let i = 1; i < blocks; i++) if (f[i - 1]! < 0 && f[i]! >= 0) c2++;
    expect(c2).toBeGreaterThanOrEqual(19);
  });
});

describe('modulation', () => {
  it('mod.scale / mod.mix / mod.mul: control arithmetic', () => {
    const s = K('mod.scale', { scale: 3, offset: -1 });
    s.set('in', 0.5).run();
    expect(s.get('out')).toBeCloseTo(0.5, 6);
    const m = K('mod.mix', { amountA: 2, amountB: -0.5, offset: 0.25 });
    m.set('a', 0.5).set('b', 1).run();
    expect(m.get('out')).toBeCloseTo(0.75, 6);
    const x = K('mod.mul');
    x.set('a', 0.5).run();
    expect(x.get('out')).toBeCloseTo(0.5, 6); // b defaults to 1
    x.set('b', 0.25).run();
    expect(x.get('out')).toBeCloseTo(0.125, 6);
  });

  it('mod.slew: reaches 63 % after one time constant, separate rise and fall', () => {
    const h = K('mod.slew', { rise: 0.1, fall: 0.02 });
    const up = h.renderControl('out', Math.round(0.1 / (32 / SR)), () => h.set('in', 1));
    expect(up[up.length - 1]).toBeGreaterThan(0.6);
    expect(up[up.length - 1]).toBeLessThan(0.66);
    for (let i = 0; i < 2000; i++) h.run();
    const down = h.renderControl('out', Math.round(0.02 / (32 / SR)), () => h.set('in', 0));
    expect(down[down.length - 1]).toBeLessThan(0.42);
    expect(down[down.length - 1]).toBeGreaterThan(0.33);
    const instant = K('mod.slew', { rise: 0, fall: 0 });
    instant.set('in', 0.7).run();
    expect(instant.get('out')).toBeCloseTo(0.7, 6);
  });

  it('mod.sh: latches on triggers only', () => {
    const h = K('mod.sh');
    h.set('in', 0.3).set('trig', 1).run();
    expect(h.get('out')).toBeCloseTo(0.3, 6);
    h.set('in', 0.9).set('trig', 0).run();
    expect(h.get('out')).toBeCloseTo(0.3, 6);
    h.set('trig', 0.5).run();
    expect(h.get('out')).toBeCloseTo(0.9, 6);
  });

  it('mod.c2a: linear ramp to the control value within one block', () => {
    const h = K('mod.c2a');
    h.set('in', 1).run();
    const y = Array.from(h.audio('out'));
    expect(y[31]).toBeCloseTo(1, 5);
    expect(y[15]).toBeCloseTo(0.5, 5);
    h.run();
    expect(Array.from(h.audio('out')).every((v) => Math.abs(v - 1) < 1e-6)).toBe(true);
  });

  it('mod.follow: tracks the amplitude of the input and releases', () => {
    const h = K('mod.follow', { attack: 1, release: 50 });
    const buf = h.audio('in');
    let n = 0;
    const feed = (amp: number, blocks: number) => { for (let b = 0; b < blocks; b++) { for (let i = 0; i < 32; i++, n++) buf[i] = amp * Math.sin((2 * Math.PI * 1000 * n) / SR); h.run(); } };
    feed(0.5, 400);
    expect(h.get('out')).toBeGreaterThan(0.4);
    expect(h.get('out')).toBeLessThanOrEqual(0.5);
    feed(0, Math.round(0.05 / (32 / SR)));
    expect(h.get('out')).toBeLessThan(0.5 * 0.4);
    feed(0, 2000);
    expect(h.get('out')).toBe(0);
  });
});

describe('sampling, drums, granular, physical', () => {
  it('sample.player: plays at the root, transposes, starts late, loops while gated, stops at the end', () => {
    const data = Float32Array.from({ length: 22050 }, (_, i) => 0.8 * Math.sin((2 * Math.PI * 441 * i) / SR));
    const mk = (params: Record<string, number> = {}) => { const h = K('sample.player', params); h.R[0] = quantizeSample(data, SR); return h; };
    const trig = (h: KernelHarness, frames: number, gate = 0) => h.render('out', frames, undefined, (b) => h.set('trig', b === 0 ? 1 : 0).set('gate', gate));
    const y = trig(mk(), 30000);
    for (let i = 0; i < 2000; i += 37) expect(y[i]).toBeCloseTo(Math.round(data[i]! * 32768) / 32768, 6); // unity pitch: sample for sample
    expect(peak(y, 22100)).toBe(0); // stopped at the end
    const up = mk();
    up.set('pitch', 72);
    expect(Math.abs(peakHz(trig(up, 8192)) - 882)).toBeLessThan(BIN);
    const half = K('sample.player');
    half.R[0] = quantizeSample(data, 22050); // recorded at half the rate: plays an octave lower
    expect(Math.abs(peakHz(trig(half, 16384)) - 220.5)).toBeLessThan(BIN);
    const late = trig(mk({ start: 0.5 }), 12000);
    expect(peak(late, 11100)).toBe(0);
    const looped = trig(mk({ looping: 1, loopStart: 0.2, loopEnd: 0.6 }), 60000, 1);
    expect(rms(looped, 50000)).toBeGreaterThan(0.4);
    const silent = K('sample.player');
    expect(peak(trig(silent, 2048))).toBe(0); // empty slot
    const vel = mk();
    expect(peak(vel.render('out', 4096, undefined, (b) => vel.set('trig', b === 0 ? 0.25 : 0)))).toBeCloseTo(0.2, 2);
  });

  it('drum.kick: silent until triggered, low fundamental with a downward sweep, decays', () => {
    const h = K('drum.kick', { tune: 50, decay: 0.3 });
    expect(peak(h.render('out', 2048))).toBe(0);
    const y = h.render('out', 44100, undefined, (b) => h.set('trig', b === 0 ? 1 : 0));
    expect(peak(y, 0, 2000)).toBeGreaterThan(0.5);
    const s = spectrum(y, SR, 16384);
    expect(bandEnergy(s, 30, 200) / bandEnergy(s, 1000, 20000)).toBeGreaterThan(20);
    const hz = (from: number, to: number) => { let c = 0; for (let i = from + 1; i < to; i++) if (y[i - 1]! < 0 && y[i]! >= 0) c++; return (c * SR) / (to - from); };
    expect(hz(0, 2205)).toBeGreaterThan(hz(8820, 17640) * 1.3); // pitch sweeps down
    expect(Math.abs(hz(8820, 17640) - 50)).toBeLessThan(6);
    expect(rms(y, 30000)).toBeLessThan(0.005);
    const soft = K('drum.kick');
    expect(peak(soft.render('out', 8000, undefined, (b) => soft.set('trig', b === 0 ? 0.2 : 0)))).toBeLessThan(peak(y, 0, 8000) * 0.5);
  });

  it('drum.snare: tonal body plus broadband noise, tone balances them, decays', () => {
    const hit = (params: Record<string, number>) => { const h = K('drum.snare', params); return h.render('out', 22050, undefined, (b) => h.set('trig', b === 0 ? 1 : 0)); };
    const y = hit({ tune: 185, tone: 0.5, decay: 0.2 });
    expect(peak(y, 0, 2000)).toBeGreaterThan(0.3);
    const s = spectrum(y, SR, 8192);
    expect(bandEnergy(s, 150, 400)).toBeGreaterThan(0);
    expect(bandEnergy(s, 3000, 12000)).toBeGreaterThan(bandEnergy(s, 12000, 20000) * 0.2);
    const noisy = spectrum(hit({ tone: 1 }), SR, 8192), tonal = spectrum(hit({ tone: 0 }), SR, 8192);
    const ratio = (sp: typeof s) => bandEnergy(sp, 3000, 16000) / bandEnergy(sp, 100, 600);
    expect(ratio(noisy)).toBeGreaterThan(ratio(tonal) * 5);
    expect(rms(y, 18000)).toBeLessThan(0.003);
  });

  it('drum.hat: bright (high-passed), short when closed and long when open', () => {
    const hit = (params: Record<string, number>) => { const h = K('drum.hat', params); return h.render('out', 44100, undefined, (b) => h.set('trig', b === 0 ? 1 : 0)); };
    const closed = hit({ decay: 0.05 });
    const s = spectrum(closed, SR, 2048);
    expect(bandEnergy(s, 4000, 20000) / bandEnergy(s, 20, 1000)).toBeGreaterThan(20);
    expect(peak(closed, 0, 500)).toBeGreaterThan(0.1);
    expect(rms(closed, 4410, 8820)).toBeLessThan(0.001);
    const open = hit({ decay: 0.5 });
    expect(rms(open, 4410, 8820)).toBeGreaterThan(rms(closed, 4410, 8820) * 20);
  });

  it('gran.cloud: grains replay the input, pitch-shifted when asked, dry when mix is 0', () => {
    const run = (params: Record<string, number>) => K('gran.cloud', { spray: 0, density: 40, size: 80, ...params }).render('out', 44100, sine(440, 0.5));
    const same = run({ pitch: 0 });
    expect(Math.abs(peakHz(same, 22050) - 440)).toBeLessThan(3 * BIN);
    expect(rms(same, 22050)).toBeGreaterThan(0.05);
    const up = run({ pitch: 12 });
    expect(Math.abs(peakHz(up, 22050) - 880)).toBeLessThan(4 * BIN);
    const dry = run({ mix: 0 });
    for (let i = 100; i < 200; i++) expect(dry[i]).toBeCloseTo(0.5 * Math.sin((2 * Math.PI * 440 * i) / SR), 5);
    const sprayed = K('gran.cloud', { spray: 1 }).render('out', 44100, sine(440, 0.5));
    expect(sprayed.every(Number.isFinite)).toBe(true);
  });

  it('phys.pluck: Karplus-Strong pitch within 0.5 %, decays, brightness and decay time behave', () => {
    const pluck = (pitch: number, params: Record<string, number> = {}, frames = 44100) => {
      const h = K('phys.pluck', params);
      h.set('pitch', pitch);
      return h.render('out', frames, undefined, (b) => h.set('trig', b === 0 ? 1 : 0));
    };
    for (const [pitch, hz] of [[45, 110], [57, 220], [69, 440], [76, 659.26], [84, 1046.5]] as const) {
      const y = pluck(pitch);
      const f0 = estimateFundamental(y, SR, { offset: 4096, window: 8192, minHz: 60, maxHz: 2500 })!;
      expect(Math.abs(f0 - hz) / hz, `pitch ${pitch}: ${f0} Hz`).toBeLessThan(0.005);
    }
    const y = pluck(57, { decay: 1 }, 88200);
    expect(peak(y, 0, 4000)).toBeGreaterThan(0.3);
    expect(rms(y, 44100, 48000)).toBeLessThan(rms(y, 2000, 6000) * 0.02); // T60 = 1 s
    const long = pluck(57, { decay: 8 }, 88200);
    expect(rms(long, 44100, 48000)).toBeGreaterThan(rms(y, 44100, 48000) * 10);
    const dull = spectrum(pluck(57, { bright: 0 }), SR, 8192, 8192), bright = spectrum(pluck(57, { bright: 1 }), SR, 8192, 8192);
    const tilt = (s: typeof dull) => bandEnergy(s, 2000, 10000) / bandEnergy(s, 100, 500);
    expect(tilt(bright)).toBeGreaterThan(tilt(dull) * 10);
    expect(peak(K('phys.pluck').render('out', 4096))).toBe(0);
  });
});

describe('mixers', () => {
  it('mix.vca: gain * cv with a click-free ramp', () => {
    const h = K('mix.vca', { gain: 0.5 });
    const y = h.render('out', 96, () => 1, (b) => h.set('cv', b === 1 ? 0 : 1));
    expect(y[31]).toBeCloseTo(0.5, 5);
    expect(y[63]).toBeCloseTo(0, 5);
    expect(y[95]).toBeCloseTo(0.5, 5);
    for (let i = 1; i < 96; i++) expect(Math.abs(y[i]! - y[i - 1]!)).toBeLessThan(0.5 / 32 + 1e-5);
  });

  it('mix.mixer4 / mix.xfade / mix.mul / bus.voiceMix: sums, blends, multiplies, scales', () => {
    const m = K('mix.mixer4', { level1: 1, level2: 0.5, level3: 0, level4: 2, master: 0.5 });
    const y = m.render('out', 32, (p) => ({ in1: 0.2, in2: 0.4, in3: 9, in4: -0.1 })[p]!);
    expect(y[5]).toBeCloseTo((0.2 + 0.2 + 0 - 0.2) * 0.5, 6);
    const x = K('mix.xfade', { mix: 0.25 }).render('out', 32, (p) => (p === 'a' ? 1 : -1));
    expect(x[0]).toBeCloseTo(0.5, 6);
    const ring = K('mix.mul').render('out', 8192, (p, i) => (p === 'a' ? sine(1000)('', i) : sine(300)('', i)));
    expect(mag(ring, 700)).toBeGreaterThan(0.4);
    expect(mag(ring, 1300)).toBeGreaterThan(0.4);
    expect(mag(ring, 1000)).toBeLessThan(0.01);
    const bus = K('bus.voiceMix', { gain: 0.3 }).render('out', 32, () => 0.5);
    expect(bus[10]).toBeCloseTo(0.15, 6);
  });

  it('mix.pan: equal power', () => {
    for (const [pan, l, r] of [[0, Math.SQRT1_2, Math.SQRT1_2], [-1, 1, 0], [1, 0, 1], [0.5, Math.cos(0.375 * Math.PI), Math.sin(0.375 * Math.PI)]] as const) {
      const h = K('mix.pan', { pan });
      h.render('l', 32, () => 1);
      expect(h.audio('l')[3]).toBeCloseTo(l, 4);
      expect(h.audio('r')[3]).toBeCloseTo(r, 4);
      expect(h.audio('l')[3]! ** 2 + h.audio('r')[3]! ** 2).toBeCloseTo(1, 4);
    }
  });
});

describe('effects', () => {
  it('fx.delay: echo arrives exactly at the delay time, feedback repeats it, damping darkens', () => {
    const h = K('fx.delay', { time: 100, feedback: 0.5, damp: 0, mix: 1 });
    const y = h.render('out', 16000, (_p, i) => (i === 0 ? 1 : 0));
    const first = y.indexOf(Math.max(...y));
    expect(first).toBe(4410);
    expect(y[4410]).toBeCloseTo(1, 4);
    expect(y[8820]).toBeCloseTo(0.5, 3);
    expect(y[13230]).toBeCloseTo(0.25, 3);
    expect(peak(y, 1, 4400)).toBe(0);
    const frac = K('fx.delay', { time: 10.01, feedback: 0, mix: 1 }).render('out', 1000, (_p, i) => (i === 0 ? 1 : 0));
    expect(frac[441]! + frac[442]!).toBeCloseTo(1, 2);
    expect(frac[441]).toBeGreaterThan(0.5);
    expect(frac[442]).toBeGreaterThan(0.4); // fractional delay splits the impulse between two samples
    const dry = K('fx.delay', { mix: 0 }).render('out', 64, () => 0.3);
    expect(dry[40]).toBeCloseTo(0.3, 6);
    const damped = K('fx.delay', { time: 50, feedback: 0.9, damp: 1, mix: 1 }).render('out', 44100, (_p, i) => (i < 20 ? (i % 2 ? 1 : -1) : 0));
    const open = K('fx.delay', { time: 50, feedback: 0.9, damp: 0, mix: 1 }).render('out', 44100, (_p, i) => (i < 20 ? (i % 2 ? 1 : -1) : 0));
    expect(rms(damped, 22050)).toBeLessThan(rms(open, 22050) * 0.05);
    // the buffer is sized by the static max time; a longer request is clamped, never out of range
    const clamp = K('fx.delay', { time: 2000, maxMs: 50, mix: 1 }).render('out', 4410, (_p, i) => (i === 0 ? 1 : 0));
    expect(clamp.indexOf(Math.max(...clamp))).toBeLessThan(2300);
  });

  it('fx.chorus: dry when mix is 0, modulated delayed copies in stereo otherwise', () => {
    const dry = K('fx.chorus', { mix: 0 });
    dry.render('l', 2048, sine(440, 0.5));
    expect(dry.audio('l')[7]).toBeCloseTo(dry.audio('in')[7]!, 6);
    const h = K('fx.chorus', { mix: 1, depth: 1, rate: 2 });
    const l = new Float32Array(44100), r = new Float32Array(44100);
    for (let at = 0; at < 44100; at += 32) {
      const n = Math.min(32, 44100 - at), inp = h.audio('in');
      for (let i = 0; i < n; i++) inp[i] = 0.5 * Math.sin((2 * Math.PI * 440 * (at + i)) / SR);
      h.run(n);
      l.set(h.audio('l').subarray(0, n), at); r.set(h.audio('r').subarray(0, n), at);
    }
    expect(peak(l, 0, 200)).toBe(0); // nothing before the minimum delay (6 ms) has passed
    expect(rms(l, 4410)).toBeGreaterThan(0.25);
    let diff = 0;
    for (let i = 4410; i < 44100; i++) diff = Math.max(diff, Math.abs(l[i]! - r[i]!));
    expect(diff).toBeGreaterThan(0.1); // quadrature LFO: the channels differ
    // pitch is modulated: the spectral line is smeared compared with the dry sine
    const s = spectrum(l, SR, 16384, 8192);
    expect(bandEnergy(s, 400, 480)).toBeGreaterThan(0.5 * bandEnergy(s, 20, 20000));
  });

  it('fx.reverb: an impulse becomes a long decaying stereo tail; size lengthens it', () => {
    const tail = (params: Record<string, number>) => {
      const h = K('fx.reverb', { mix: 1, ...params });
      const l = new Float32Array(88192), r = new Float32Array(88192);
      for (let at = 0; at < 88192; at += 32) {
        h.audio('in').fill(0);
        if (at === 0) h.audio('in')[0] = 1;
        h.run();
        l.set(h.audio('l'), at); r.set(h.audio('r'), at);
      }
      return { l, r };
    };
    const big = tail({ size: 0.9, damp: 0.2 }), small = tail({ size: 0, damp: 0.2 });
    expect(rms(big.l, 4410, 8820)).toBeGreaterThan(1e-4);
    expect(rms(big.l, 44100, 48510)).toBeLessThan(rms(big.l, 4410, 8820));
    expect(rms(big.l, 44100, 48510)).toBeGreaterThan(rms(small.l, 44100, 48510) * 10);
    let diff = 0;
    for (let i = 2000; i < 20000; i++) diff = Math.max(diff, Math.abs(big.l[i]! - big.r[i]!));
    expect(diff).toBeGreaterThan(1e-4);
    expect(big.l.every(Number.isFinite)).toBe(true);
    const dry = K('fx.reverb', { mix: 0 });
    dry.render('l', 64, () => 0.25);
    expect(dry.audio('l')[9]).toBeCloseTo(0.25, 6);
  });

  it('fx.dist: soft clip is bounded and adds odd harmonics, hard clips at +-1, fold stays in range', () => {
    const soft = K('fx.dist', { drive: 30, mode: 0, level: 1 }).render('out', 8192, sine(441, 0.5));
    expect(peak(soft)).toBeLessThanOrEqual(1);
    expect(peak(soft)).toBeGreaterThan(0.95);
    expect(mag(soft, 1323)).toBeGreaterThan(0.1);
    expect(mag(soft, 882)).toBeLessThan(0.01);
    const clean = K('fx.dist', { drive: 0, mode: 1, level: 1 }).render('out', 8192, sine(441, 0.5));
    expect(mag(clean, 1323)).toBeLessThan(1e-3);
    const hard = K('fx.dist', { drive: 20, mode: 1, level: 0.5 }).render('out', 8192, sine(441, 0.5));
    expect(peak(hard)).toBeCloseTo(0.5, 5);
    const fold = K('fx.dist', { drive: 24, mode: 2, level: 1 }).render('out', 8192, sine(441, 0.5));
    expect(peak(fold)).toBeLessThanOrEqual(1 + 1e-6);
    expect(mag(fold, 441 * 5)).toBeGreaterThan(0.02);
  });

  it('fx.bitcrush: few amplitude steps, held samples, dry at mix 0', () => {
    const coarse = K('fx.bitcrush', { bits: 2, downsample: 1 }).render('out', 4096, sine(200, 0.9));
    expect(new Set(coarse).size).toBeLessThanOrEqual(5);
    const held = K('fx.bitcrush', { bits: 16, downsample: 8 }).render('out', 4096, sine(200, 0.9));
    let changes = 0;
    for (let i = 1; i < held.length; i++) if (held[i] !== held[i - 1]) changes++;
    expect(changes).toBeLessThanOrEqual(4096 / 8);
    expect(changes).toBeGreaterThan(4096 / 8 - 40);
    const fine = K('fx.bitcrush', { bits: 16, downsample: 1 }).render('out', 256, sine(200, 0.9));
    for (let i = 0; i < 256; i += 17) expect(fine[i]).toBeCloseTo(0.9 * Math.sin((2 * Math.PI * 200 * i) / SR), 4);
    const dry = K('fx.bitcrush', { bits: 1, mix: 0 }).render('out', 64, sine(200, 0.9));
    expect(dry[33]).toBeCloseTo(0.9 * Math.sin((2 * Math.PI * 200 * 33) / SR), 6);
  });
});

describe('utility and MIDI', () => {
  it('midi.note: pitch/frequency/gate/velocity outputs, transpose, bend, glide, one-block trigger', () => {
    const h = K('midi.note', { transpose: 12, bendRange: 2 });
    h.poke('note', 57).poke('gateS', 1).poke('velS', 0.5).poke('trigS', 0.5).run();
    expect(h.get('pitch')).toBe(69);
    expect(h.get('freq')).toBeCloseTo(440, 2);
    expect(h.get('gate')).toBe(1);
    expect(h.get('vel')).toBe(0.5);
    expect(h.get('trig')).toBe(0.5);
    h.run();
    expect(h.get('trig')).toBe(0); // the trigger lasts one block
    h.poke('bend', 1).run();
    expect(h.get('pitch')).toBe(71);
    const g = K('midi.note', { glide: 0.1 });
    g.poke('note', 60).run();
    expect(g.get('pitch')).toBe(60); // first note: no glide
    g.poke('note', 72);
    const path = g.renderControl('pitch', Math.round(0.1 / (32 / SR)));
    expect(path[0]).toBeGreaterThan(60);
    expect(path[0]).toBeLessThan(61);
    expect(path[path.length - 1]).toBeGreaterThan(71.9); // within 60 dB of the target after the glide time
    for (let i = 1; i < path.length; i++) expect(path[i]).toBeGreaterThanOrEqual(path[i - 1]!);
    for (const [note, hz] of [[21, 27.5], [60, 261.626], [108, 4186.01]] as const) {
      const m = K('midi.note');
      m.poke('note', note).run();
      expect(Math.abs(m.get('freq') - hz) / hz).toBeLessThan(1e-5);
    }
  });

  it('midi.trig and midi.cc: host-fed trigger and controller value', () => {
    const t = K('midi.trig', { note: 38 });
    t.run();
    expect(t.get('trig')).toBe(0);
    t.poke('trigS', 0.8).poke('gateS', 1).poke('velS', 0.8).run();
    expect([t.get('trig'), t.get('gate'), t.get('vel')].map((x) => Math.round(x * 100) / 100)).toEqual([0.8, 1, 0.8]);
    t.run();
    expect(t.get('trig')).toBe(0);
    const c = K('midi.cc', { cc: 74, initial: 0.3 });
    c.run();
    expect(c.get('out')).toBeCloseTo(0.3, 6);
    c.poke('value', 0.75).run();
    expect(c.get('out')).toBe(0.75);
  });

  it('util.const / util.clock: constant and tempo ticks', () => {
    const k = K('util.const', { value: -3.5 });
    k.run();
    expect(k.get('out')).toBe(-3.5);
    const clock = K('util.clock', { bpm: 120, division: 4 });
    const blocks = Math.round(2 / (32 / SR));
    const ticks = clock.renderControl('tick', blocks);
    const at = Array.from(ticks.keys()).filter((i) => ticks[i]! > 0);
    expect(at.length).toBe(16); // 8 sixteenth notes per second
    expect(at[0]).toBe(0);
    const interval = (at[at.length - 1]! - at[0]!) / (at.length - 1) * (32 / SR);
    expect(interval).toBeCloseTo(0.125, 3);
    const stopped = K('util.clock');
    stopped.set('run', 0);
    expect(stopped.renderControl('tick', 500).every((x) => x === 0)).toBe(true);
    const r = K('util.clock', { bpm: 60, division: 1 });
    const reset = r.renderControl('tick', 1000, (b) => r.set('reset', b === 500 ? 1 : 0));
    expect(reset[0]).toBe(1);
    expect(reset[500]).toBe(1);
  });

  it('util.tap / fb.delay / fb.hold: transparent pass-through nodes', () => {
    expect(K('util.tap').render('out', 64, sine(1000, 0.4))[17]).toBeCloseTo(0.4 * Math.sin((2 * Math.PI * 1000 * 17) / SR), 6);
    expect(K('fb.delay', { gain: 0.5 }).render('out', 64, () => 0.8)[40]).toBeCloseTo(0.4, 6);
    const h = K('fb.hold', { gain: -1 });
    h.set('in', 0.25).run();
    expect(h.get('out')).toBeCloseTo(-0.25, 6);
  });

  it('out.stereo: mono + left/right inputs, gain, and protection against NaN / runaway levels', () => {
    const h = K('out.stereo', { gain: 0.5 });
    h.render('outL', 32, (p) => ({ in: 0.4, l: 0.2, r: -0.2 })[p]!);
    expect(h.audio('outL')[3]).toBeCloseTo(0.3, 6);
    expect(h.audio('outR')[3]).toBeCloseTo(0.1, 6);
    const bad = K('out.stereo');
    bad.render('outL', 32, (p, i) => (p === 'in' ? (i === 2 ? NaN : i === 3 ? 1e9 : i === 4 ? -1e9 : 0.1) : 0));
    expect(bad.audio('outL')[2]).toBe(0);
    expect(bad.audio('outL')[3]).toBe(8);
    expect(bad.audio('outL')[4]).toBe(-8);
    expect(bad.audio('outL')[5]).toBeCloseTo(0.1, 6);
  });
});

describe('coverage', () => {
  it('every built-in kernel has a behavioural test above', () => {
    const missing = builtinKernels().map((k) => k.def.id).filter((id) => !covered.has(id));
    expect(missing).toEqual([]);
  });
});

/**
 * Built-in DSP kernels — the single source for host (generated TypeScript), interpreter and target (C99).
 * All of these are FM1box originals (provenance `fm1box-builtin`); no upstream engine code is copied here.
 *
 * Conventions
 *  - audio ports: one float per frame; control/event ports and params: one float per block (quantum).
 *  - pitch is a MIDI note number (69 = A4 = 440 Hz); phase is in cycles; times are seconds unless noted.
 *  - a control edge into a parameter adds `amount * source` to the parameter's base value (then clamps).
 *  - event ports carry 0 (nothing) or a positive value (trigger strength, usually velocity 0..1).
 *
 * After editing this file run (from system/):  pnpm exec jiti packages/instruments/scripts/gen-kernels.ts
 */
import type { KernelSource, KParam, PortSpec } from './lang';

const aIn = (id: string, name: string, extra: Partial<PortSpec> = {}): PortSpec => ({ id, kind: 'audio', name, ...extra });
const cIn = (id: string, name: string, def = 0, extra: Partial<PortSpec> = {}): PortSpec => ({ id, kind: 'control', name, default: def, ...extra });
const eIn = (id: string, name: string): PortSpec => ({ id, kind: 'event', name, default: 0 });
const aOut = (id: string, name: string, extra: Partial<PortSpec> = {}): PortSpec => ({ id, kind: 'audio', name, ...extra });
const cOut = (id: string, name: string): PortSpec => ({ id, kind: 'control', name });
const eOut = (id: string, name: string): PortSpec => ({ id, kind: 'event', name });
const P = (id: string, name: string, min: number, max: number, def: number, extra: Partial<KParam> = {}): KParam => ({ id, name, min, max, default: def, ...extra });
const E = (id: string, name: string, options: string[], def = 0, extra: Partial<KParam> = {}): KParam =>
  ({ id, name, type: 'enum', min: 0, max: options.length - 1, default: def, step: 1, options, ...extra });
const B = (id: string, name: string, def = 0): KParam => ({ id, name, type: 'bool', min: 0, max: 1, default: def, step: 1 });

const PITCH = cIn('pitch', 'Pitch (note)', 69);
const COARSE = P('coarse', 'Coarse', -48, 48, 0, { unit: 'st', step: 1, type: 'int' });
const FINE = P('fine', 'Fine', -100, 100, 0, { unit: 'ct' });
const GAIN = P('gain', 'Gain', 0, 2, 1);
const TIME = (id: string, name: string, def: number, min = 0.001, max = 10): KParam => P(id, name, min, max, def, { unit: 's', curve: 'log' });

/** Pure library functions. Every transcendental is built from float32 arithmetic and tables so that host and target agree bit for bit. */
export const LIBRARY_SOURCE = `
fn floor(x) { let c = min(max(x, -2000000000), 2000000000); let t = float(int(c)); return t > c ? t - 1 : t; }
fn fract(x) { let c = min(max(x, -2000000000), 2000000000); let r = c - float(int(c)); return r < 0 ? r + 1 : r; }
fn lerp(a, b, t) { return a + (b - a) * t; }
// sine of a phase given in cycles (1024-point table, linear interpolation)
fn sin1(p) {
  let x = fract(p) * 1024;
  let k = int(x);
  let fr = x - float(k);
  let j = k & 1023;
  let a = sine[j];
  return a + (sine[j + 1] - a) * fr;
}
// fast sine for the audio path: p in cycles, REQUIRES |p| < 1000000 (no range reduction, so it adds no
// latency to feedback loops); negative phases extrapolate from the next table point
fn sinq(p) {
  let x = p * 1024;
  let k = int(x);
  let fr = x - float(k);
  let j = k & 1023;
  let a = sine[j];
  return a + (sine[j + 1] - a) * fr;
}
// 2^x for x in [-60, 60]
fn exp2(x) {
  let c = min(max(x, -60), 60);
  let fl = floor(c + 0.5);
  let r = (c - fl) * 0.69314718;
  let p = 1 + r * (1 + r * (0.5 + r * (0.16666667 + r * (0.041666668 + r * (0.0083333338 + r * 0.0013888889)))));
  return p * pow2[int(fl) + 64];
}
// MIDI note number to Hz
fn mtof(p) { return 440 * exp2((p - 69) * 0.083333336); }
fn db2lin(d) { return exp2(d * 0.1660964); }
// saturating tanh approximation (Pade 5/4), exact limits of +-1
fn tanh(x) {
  let c = min(max(x, -4), 4);
  let q = c * c;
  let y = c * (945 + q * (105 + q)) / (945 + q * (420 + q * 15));
  return min(max(y, -1), 1);
}
// tan(pi * x) for x in (0, 0.49): filter pre-warping
fn tanpi(x) { let h = min(max(x, 0.00001), 0.49) * 0.5; return sin1(h) / sin1(h + 0.25); }
// polynomial band-limited step residual; t = phase in [0,1), dt = phase increment
fn polyblep(t, dt) {
  let r = 0;
  if (t < dt) { let u = t / dt; r = u + u - u * u - 1; }
  else if (t > 1 - dt) { let u = (t - 1) / dt; r = u * u + u + u + 1; }
  return r;
}
// per-sample multiplier that decays by 60 dB in "seconds"
fn t60(seconds, fs) { return exp2(-9.9657843 / (max(seconds, 0.0001) * fs)); }
// 32-bit linear congruential generator and its mapping to [-1, 1)
fn lcg(s: i32) -> i32 { return s * 1664525 + 1013904223; }
fn rnd(s: i32) { return float(s >> 8) * 0.00000011920929; }
`;

/** Interpolated read `v` of delay line `buf`, `d` frames behind write index `w` (needs `ln` = len(buf) in scope). */
const tap = (buf: string, d: string, v: string): string => `
  let ${v}p = float(w) - ${d};
  if (${v}p < 0) { ${v}p = ${v}p + float(ln); }
  let ${v}k = int(${v}p);
  let ${v}f = ${v}p - float(${v}k);
  if (${v}k >= ln) { ${v}k = ${v}k - ln; }
  let ${v}j = ${v}k + 1;
  if (${v}j >= ln) { ${v}j = 0; }
  let ${v} = ${buf}[${v}k];
  ${v} = ${v} + (${buf}[${v}j] - ${v}) * ${v}f;`;

const WRAP = 'phase = phase + inc; if (phase >= 1) { phase = phase - 1; }';
const OSC_INC = 'let inc = min(mtof(pitch + coarse + fine * 0.01) / sr, 0.45);';
const HAT_PARTIALS = [205.3, 304.4, 369.6, 522.7, 540, 800];
const COMBS = [1116, 1188, 1277, 1356];
const ALLPASS = [556, 441, 579, 464];
const GRAINS = [0, 1, 2, 3];

/**
 * Every built-in kernel definition, in palette / generation order (this order is the order of the generated host
 * kernels and of the prototypes in native/fm1box_dsp.h). Edit here, then regenerate (see the file header).
 */
export const KERNEL_SOURCES: KernelSource[] = [
  // ------------------------------------------------------------------------------------- FM
  {
    id: 'fm.op', name: 'FM operator', category: 'fm',
    description: 'Phase-modulation sine operator with ratio, detune and self-feedback. Build algorithms by routing operator outputs into "pm" inputs; the edge amount is the modulation index in cycles.',
    inputs: [PITCH, aIn('pm', 'Phase mod'), cIn('env', 'Level env', 1)],
    outputs: [aOut('out', 'Out')],
    params: [
      P('ratio', 'Ratio', 0, 32, 1, { step: 0.01 }), P('detune', 'Detune', -100, 100, 0, { unit: 'ct' }),
      P('level', 'Level', 0, 1, 1), P('feedback', 'Feedback', 0, 1, 0),
    ],
    state: [{ id: 'phase', type: 'f32' }, { id: 'y1', type: 'f32' }, { id: 'y2', type: 'f32' }, { id: 'lvl', type: 'f32' }],
    code: `
      let inc = min(mtof(pitch + detune * 0.01) * ratio / sr, 0.5);
      let target = level * env;
      let dg = (target - lvl) / nf;
      let g = lvl;
      if (feedback > 0) {
        // self-modulation: each sample depends on the previous two outputs
        let fb = feedback * 0.5;
        loop {
          let y = sinq(phase + min(max(pm, -1000), 1000) + (y1 + y2) * fb);
          y2 = y1;
          y1 = y;
          g = g + dg;
          out = y * g;
          ${WRAP}
        }
      } else {
        loop {
          g = g + dg;
          out = sinq(phase + min(max(pm, -1000), 1000)) * g;
          ${WRAP}
        }
        y1 = 0;
        y2 = 0;
      }
      lvl = target;`,
  },
  // ------------------------------------------------------------------------------------- oscillators
  {
    id: 'osc.sine', name: 'Sine oscillator', category: 'oscillator',
    description: 'Table-lookup sine with linear interpolation and a phase-modulation input.',
    inputs: [PITCH, aIn('pm', 'Phase mod')], outputs: [aOut('out', 'Out')],
    params: [COARSE, FINE, P('ratio', 'Ratio', 0.125, 16, 1), GAIN],
    state: [{ id: 'phase', type: 'f32' }],
    code: `
      let inc = min(mtof(pitch + coarse + fine * 0.01) * ratio / sr, 0.5);
      loop { out = sinq(phase + min(max(pm, -1000), 1000)) * gain; ${WRAP} }`,
  },
  {
    id: 'osc.saw', name: 'Saw oscillator', category: 'oscillator',
    description: 'Band-limited sawtooth (polyBLEP).',
    inputs: [PITCH], outputs: [aOut('out', 'Out')], params: [COARSE, FINE, GAIN],
    state: [{ id: 'phase', type: 'f32' }],
    code: `
      ${OSC_INC}
      loop { out = (2 * phase - 1 - polyblep(phase, inc)) * gain; ${WRAP} }`,
  },
  {
    id: 'osc.pulse', name: 'Pulse oscillator', category: 'oscillator',
    description: 'Band-limited pulse with variable width (polyBLEP on both edges, DC removed).',
    inputs: [PITCH], outputs: [aOut('out', 'Out')],
    params: [COARSE, FINE, P('width', 'Pulse width', 0.05, 0.95, 0.5), GAIN],
    state: [{ id: 'phase', type: 'f32' }],
    code: `
      ${OSC_INC}
      loop {
        let v = phase < width ? 1 : -1;
        v = v + polyblep(phase, inc);
        let t2 = phase - width;
        if (t2 < 0) { t2 = t2 + 1; }
        v = v - polyblep(t2, inc);
        out = (v - (2 * width - 1)) * gain;
        ${WRAP}
      }`,
  },
  {
    id: 'osc.tri', name: 'Triangle oscillator', category: 'oscillator',
    description: 'Band-limited triangle: a polyBLEP square through a leaky integrator.',
    inputs: [PITCH], outputs: [aOut('out', 'Out')], params: [COARSE, FINE, GAIN],
    state: [{ id: 'phase', type: 'f32', init: 0.25 }, { id: 'y', type: 'f32' }],
    code: `
      ${OSC_INC}
      loop {
        let q = phase < 0.5 ? 1 : -1;
        q = q + polyblep(phase, inc);
        let t2 = phase + 0.5;
        if (t2 >= 1) { t2 = t2 - 1; }
        q = q - polyblep(t2, inc);
        y = y + inc * (4 * q - 0.05 * y);
        out = y * gain;
        ${WRAP}
      }`,
  },
  {
    id: 'osc.noise', name: 'Noise', category: 'oscillator',
    description: 'White noise (32-bit LCG) with a one-pole "color" low-pass.',
    inputs: [], outputs: [aOut('out', 'Out')],
    params: [P('color', 'Color', 0, 1, 0), GAIN],
    state: [{ id: 'seed', type: 'i32', init: 'seed' }, { id: 'lp', type: 'f32' }],
    code: `
      let a = 1 - color * 0.98;
      loop { seed = lcg(seed); lp = lp + a * (rnd(seed) - lp); out = lp * gain; }`,
  },
  // ------------------------------------------------------------------------------------- wavetable
  {
    id: 'wt.osc', name: 'Wavetable oscillator', category: 'wavetable',
    description: 'Morphs through 8 built-in single-cycle frames (sine, warm, triangle, soft saw, saw, square, pulse, formant). Tables hold at most 24 harmonics and are not mip-mapped.',
    inputs: [PITCH, aIn('pm', 'Phase mod')], outputs: [aOut('out', 'Out')],
    params: [COARSE, FINE, P('position', 'Position', 0, 1, 0), GAIN],
    state: [{ id: 'phase', type: 'f32' }],
    code: `
      ${OSC_INC}
      let pos = position * 6.999;
      let fi = int(pos);
      let ff = pos - float(fi);
      let b0 = fi * 257;
      let b1 = b0 + 257;
      loop {
        let x = fract(phase + pm) * 256;
        let k = int(x);
        let fr = x - float(k);
        let j = k & 255;
        let a = wavetable[b0 + j];
        a = a + (wavetable[b0 + j + 1] - a) * fr;
        let c = wavetable[b1 + j];
        c = c + (wavetable[b1 + j + 1] - c) * fr;
        out = (a + (c - a) * ff) * gain;
        ${WRAP}
      }`,
  },
  // ------------------------------------------------------------------------------------- filters
  {
    id: 'filter.svf', name: 'State-variable filter', category: 'filter',
    description: 'Zero-delay-feedback (trapezoidal) 12 dB/oct state-variable filter with low-, band- and high-pass outputs.',
    inputs: [aIn('in', 'In', { required: true }), cIn('mod', 'Cutoff mod (oct)'), cIn('pitch', 'Key track pitch', 60)],
    outputs: [aOut('lp', 'Low-pass'), aOut('bp', 'Band-pass'), aOut('hp', 'High-pass')],
    params: [
      P('cutoff', 'Cutoff', 20, 20000, 1000, { unit: 'Hz', curve: 'log' }), P('res', 'Resonance', 0, 1, 0.2),
      P('keytrack', 'Key track', 0, 1, 0),
    ],
    state: [{ id: 'ic1', type: 'f32' }, { id: 'ic2', type: 'f32' }],
    code: `
      let g = tanpi(cutoff * exp2(mod + keytrack * (pitch - 60) * 0.083333336) / sr);
      let k = 2 - 1.96 * res;
      let a1 = 1 / (1 + g * (g + k));
      let a2 = g * a1;
      let a3 = g * a2;
      loop {
        let v3 = in - ic2;
        let v1 = a1 * ic1 + a2 * v3;
        let v2 = ic2 + a2 * ic1 + a3 * v3;
        ic1 = 2 * v1 - ic1;
        ic2 = 2 * v2 - ic2;
        lp = v2;
        bp = v1;
        hp = in - k * v1 - v2;
      }
      if (!(abs(ic1) < 1000000 && abs(ic2) < 1000000)) { ic1 = 0; ic2 = 0; }`,
  },
  {
    id: 'filter.onepole', name: 'One-pole filter', category: 'filter',
    description: '6 dB/oct low-pass or high-pass.',
    inputs: [aIn('in', 'In', { required: true }), cIn('mod', 'Cutoff mod (oct)')], outputs: [aOut('out', 'Out')],
    params: [P('cutoff', 'Cutoff', 20, 20000, 1000, { unit: 'Hz', curve: 'log' }), E('mode', 'Mode', ['low-pass', 'high-pass'])],
    state: [{ id: 'z', type: 'f32' }],
    code: `
      let a = 1 - exp2(-9.0647203 * min(cutoff * exp2(mod), sr * 0.49) / sr);
      loop { z = z + a * (in - z); out = mode < 0.5 ? z : in - z; }
      if (!(abs(z) < 1000000)) { z = 0; }`,
  },
  {
    id: 'filter.ladder', name: 'Ladder filter', category: 'filter',
    description: 'Four cascaded one-pole stages with saturating resonance feedback (24 dB/oct, ladder-style; unit delay in the feedback path).',
    inputs: [aIn('in', 'In', { required: true }), cIn('mod', 'Cutoff mod (oct)'), cIn('pitch', 'Key track pitch', 60)],
    outputs: [aOut('out', 'Out')],
    params: [
      P('cutoff', 'Cutoff', 20, 20000, 1000, { unit: 'Hz', curve: 'log' }), P('res', 'Resonance', 0, 1, 0.3),
      P('drive', 'Drive', 0.1, 4, 1), P('keytrack', 'Key track', 0, 1, 0),
    ],
    state: [{ id: 'z1', type: 'f32' }, { id: 'z2', type: 'f32' }, { id: 'z3', type: 'f32' }, { id: 'z4', type: 'f32' }],
    code: `
      let fc = min(cutoff * exp2(mod + keytrack * (pitch - 60) * 0.083333336), sr * 0.45);
      let g = 1 - exp2(-9.0647203 * fc / sr);
      let k = res * 4;
      loop {
        let x = tanh(in * drive - k * z4);
        z1 = z1 + g * (x - z1);
        z2 = z2 + g * (z1 - z2);
        z3 = z3 + g * (z2 - z3);
        z4 = z4 + g * (z3 - z4);
        out = z4;
      }
      if (!(abs(z4) < 1000000)) { z1 = 0; z2 = 0; z3 = 0; z4 = 0; }`,
  },
  // ------------------------------------------------------------------------------------- envelopes
  {
    id: 'env.adsr', name: 'ADSR envelope', category: 'envelope',
    description: 'Linear attack, exponential decay and release (decay/release times are to -60 dB). A trigger restarts the attack from the current level.',
    inputs: [cIn('gate', 'Gate'), eIn('trig', 'Retrigger')], outputs: [cOut('out', 'Out')],
    params: [TIME('attack', 'Attack', 0.005), TIME('decay', 'Decay', 0.2), P('sustain', 'Sustain', 0, 1, 0.7), TIME('release', 'Release', 0.3)],
    state: [{ id: 'stage', type: 'i32' }, { id: 'level', type: 'f32' }, { id: 'gprev', type: 'f32' }],
    code: `
      if (gate > 0.5 && (gprev <= 0.5 || trig > 0)) { stage = 1; }
      if (gate <= 0.5 && (stage == 1 || stage == 2)) { stage = 3; }
      gprev = gate;
      if (stage == 1) {
        level = level + nf / (attack * sr);
        if (level >= 1) { level = 1; stage = 2; }
      } else if (stage == 2) {
        level = sustain + (level - sustain) * exp2(-9.9657843 * nf / (decay * sr));
      } else if (stage == 3) {
        level = level * exp2(-9.9657843 * nf / (release * sr));
        if (level < 0.0001) { level = 0; stage = 0; }
      }
      out = level;`,
  },
  {
    id: 'env.ar', name: 'AR envelope', category: 'envelope',
    description: 'Trigger-driven attack/release envelope scaled by the trigger value; holds at the peak while the optional gate is high.',
    inputs: [eIn('trig', 'Trigger'), cIn('gate', 'Hold gate')], outputs: [cOut('out', 'Out')],
    params: [TIME('attack', 'Attack', 0.002), TIME('release', 'Release', 0.3)],
    state: [{ id: 'stage', type: 'i32' }, { id: 'level', type: 'f32' }, { id: 'peak', type: 'f32', init: 1 }],
    code: `
      if (trig > 0) { stage = 1; peak = trig; }
      if (stage == 1) {
        level = level + nf / (attack * sr);
        if (level >= 1) { level = 1; stage = 2; }
      } else if (stage == 2) {
        if (gate <= 0.5) { stage = 3; }
      } else if (stage == 3) {
        level = level * exp2(-9.9657843 * nf / (release * sr));
        if (level < 0.0001) { level = 0; stage = 0; }
      }
      out = level * peak;`,
  },
  {
    id: 'env.multi', name: 'Multi-stage envelope', category: 'envelope',
    description: 'Four linear segments: gate on runs to L1, L2 and holds at L3; gate off runs to L4.',
    inputs: [cIn('gate', 'Gate'), eIn('trig', 'Retrigger')], outputs: [cOut('out', 'Out')],
    params: [
      TIME('t1', 'Time 1', 0.01), P('l1', 'Level 1', 0, 1, 1), TIME('t2', 'Time 2', 0.1), P('l2', 'Level 2', 0, 1, 0.6),
      TIME('t3', 'Time 3', 0.3), P('l3', 'Level 3 (sustain)', 0, 1, 0.4), TIME('t4', 'Time 4 (release)', 0.4), P('l4', 'Level 4', 0, 1, 0),
    ],
    state: [{ id: 'stage', type: 'i32' }, { id: 'level', type: 'f32' }, { id: 'from', type: 'f32' }, { id: 'gprev', type: 'f32' }],
    code: `
      if (gate > 0.5 && (gprev <= 0.5 || trig > 0)) { stage = 1; from = level; }
      if (gate <= 0.5 && stage > 0 && stage < 4) { stage = 4; from = level; }
      gprev = gate;
      if (stage > 0) {
        let target = stage == 1 ? l1 : stage == 2 ? l2 : stage == 3 ? l3 : l4;
        let t = stage == 1 ? t1 : stage == 2 ? t2 : stage == 3 ? t3 : t4;
        let step = abs(target - from) * nf / (t * sr);
        let d = target - level;
        if (abs(d) <= step) {
          level = target;
          from = level;
          if (stage < 3) { stage = stage + 1; } else if (stage == 4) { stage = 0; }
        } else {
          level = level + (d > 0 ? step : -step);
        }
      }
      out = level;`,
  },
  // ------------------------------------------------------------------------------------- LFO
  {
    id: 'lfo.basic', name: 'LFO', category: 'lfo',
    description: 'Control-rate low-frequency oscillator: sine, triangle, saw, square or sample-and-hold; optional phase reset.',
    inputs: [eIn('trig', 'Reset'), cIn('fm', 'Rate mod (oct)')], outputs: [cOut('out', 'Out')],
    params: [
      P('rate', 'Rate', 0.01, 50, 2, { unit: 'Hz', curve: 'log' }), E('shape', 'Shape', ['sine', 'triangle', 'saw', 'square', 's&h']),
      P('depth', 'Depth', 0, 1, 1), B('unipolar', 'Unipolar'),
    ],
    state: [{ id: 'phase', type: 'f32' }, { id: 'seed', type: 'i32', init: 'seed' }, { id: 'held', type: 'f32' }],
    code: `
      if (trig > 0) { phase = 0; }
      let v = held;
      if (shape < 0.5) { v = sin1(phase); }
      else if (shape < 1.5) { v = phase < 0.5 ? 4 * phase - 1 : 3 - 4 * phase; }
      else if (shape < 2.5) { v = 2 * phase - 1; }
      else if (shape < 3.5) { v = phase < 0.5 ? 1 : -1; }
      phase = phase + rate * exp2(fm) * nf / sr;
      if (phase >= 1) { phase = fract(phase); seed = lcg(seed); held = rnd(seed); }
      out = (unipolar > 0.5 ? v * 0.5 + 0.5 : v) * depth;`,
  },
  // ------------------------------------------------------------------------------------- modulation
  {
    id: 'mod.scale', name: 'Scale / offset', category: 'modulation',
    description: 'out = in * scale + offset (control rate).',
    inputs: [cIn('in', 'In')], outputs: [cOut('out', 'Out')],
    params: [P('scale', 'Scale', -100, 100, 1), P('offset', 'Offset', -100, 100, 0)],
    code: 'out = in * scale + offset;',
  },
  {
    id: 'mod.mix', name: 'Control mixer', category: 'modulation',
    description: 'out = a * amountA + b * amountB + offset.',
    inputs: [cIn('a', 'A'), cIn('b', 'B')], outputs: [cOut('out', 'Out')],
    params: [P('amountA', 'Amount A', -4, 4, 1), P('amountB', 'Amount B', -4, 4, 1), P('offset', 'Offset', -100, 100, 0)],
    code: 'out = a * amountA + b * amountB + offset;',
  },
  {
    id: 'mod.mul', name: 'Control multiply', category: 'modulation',
    description: 'out = a * b (for example velocity times envelope).',
    inputs: [cIn('a', 'A'), cIn('b', 'B', 1)], outputs: [cOut('out', 'Out')], params: [],
    code: 'out = a * b;',
  },
  {
    id: 'mod.slew', name: 'Slew limiter', category: 'modulation',
    description: 'Exponential lag with separate rise and fall time constants.',
    inputs: [cIn('in', 'In')], outputs: [cOut('out', 'Out')],
    params: [TIME('rise', 'Rise', 0.05, 0, 10), TIME('fall', 'Fall', 0.05, 0, 10)],
    state: [{ id: 'cur', type: 'f32' }],
    code: `
      let d = in - cur;
      let c = d > 0 ? rise : fall;
      cur = cur + d * (c < 0.0005 ? 1 : 1 - exp2(-1.442695 * nf / (c * sr)));
      out = cur;`,
  },
  {
    id: 'mod.sh', name: 'Sample & hold', category: 'modulation',
    description: 'Latches the control input on each trigger.',
    inputs: [cIn('in', 'In'), eIn('trig', 'Trigger')], outputs: [cOut('out', 'Out')], params: [],
    state: [{ id: 'held', type: 'f32' }],
    code: 'if (trig > 0) { held = in; } out = held;',
  },
  {
    id: 'mod.c2a', name: 'Control to audio', category: 'modulation',
    description: 'Converts a control signal to audio rate with a linear ramp across each block.',
    inputs: [cIn('in', 'In')], outputs: [aOut('out', 'Out')], params: [],
    state: [{ id: 'prev', type: 'f32' }],
    code: `
      let d = (in - prev) / nf;
      let v = prev;
      loop { v = v + d; out = v; }
      prev = in;`,
  },
  {
    id: 'mod.follow', name: 'Envelope follower', category: 'modulation',
    description: 'Audio to control: peak follower with attack and release time constants.',
    inputs: [aIn('in', 'In', { required: true })], outputs: [cOut('out', 'Out')],
    params: [P('attack', 'Attack', 0.1, 500, 5, { unit: 'ms', curve: 'log' }), P('release', 'Release', 1, 5000, 120, { unit: 'ms', curve: 'log' })],
    state: [{ id: 'env', type: 'f32' }],
    code: `
      let ca = 1 - exp2(-1442.695 / (attack * sr));
      let cr = 1 - exp2(-1442.695 / (release * sr));
      loop { let x = abs(in); env = env + (x > env ? ca : cr) * (x - env); }
      if (env < 0.000001) { env = 0; }
      out = env;`,
  },
  // ------------------------------------------------------------------------------------- sampling
  {
    id: 'sample.player', name: 'Sample player', category: 'sampling',
    description: 'Plays a mono sample asset from a sample slot with linear interpolation, pitch tracking and a sustain loop (loops while the gate is high).',
    inputs: [cIn('pitch', 'Pitch (note)', 60), eIn('trig', 'Trigger'), cIn('gate', 'Gate')], outputs: [aOut('out', 'Out')],
    params: [
      P('slot', 'Sample slot', 0, 127, 0, { type: 'int', step: 1, static: true }), P('root', 'Root note', 0, 127, 60, { type: 'int', step: 1 }),
      P('tune', 'Tune', -100, 100, 0, { unit: 'ct' }), P('start', 'Start', 0, 1, 0), B('looping', 'Loop'),
      P('loopStart', 'Loop start', 0, 1, 0), P('loopEnd', 'Loop end', 0, 1, 1), GAIN,
    ],
    state: [{ id: 'pos', type: 'f32' }, { id: 'playing', type: 'i32' }, { id: 'amp', type: 'f32' }],
    resources: [{ id: 'sample', kind: 'sample', slotParam: 'slot' }],
    code: `
      let ln = len(sample);
      let lnf = float(ln);
      if (trig > 0) { pos = start * lnf; playing = 1; amp = trig; }
      let step = min(exp2((pitch - root + tune * 0.01) * 0.083333336) * srate(sample) / sr, 64);
      let ls = loopStart * lnf;
      let le = min(max(loopEnd * lnf, ls + 2), lnf - 1);
      let lw = looping > 0.5 && gate > 0.5 && le - ls >= 2 ? 1 : 0;
      loop {
        let y = 0;
        if (playing != 0) {
          let k = int(pos);
          if (k >= ln - 1) { playing = 0; }
          else {
            let a = sample[k];
            y = a + (sample[k + 1] - a) * (pos - float(k));
            pos = pos + step;
            if (lw > 0.5 && pos >= le) { pos = ls + fract((pos - le) / (le - ls)) * (le - ls); }
          }
        }
        out = y * amp * gain;
      }`,
  },
  // ------------------------------------------------------------------------------------- drums
  {
    id: 'drum.kick', name: 'Kick drum', category: 'drums',
    description: 'Synthesised bass drum: sine with a pitch sweep, a noise click and soft saturation.',
    inputs: [eIn('trig', 'Trigger')], outputs: [aOut('out', 'Out')],
    params: [
      P('tune', 'Tune', 30, 120, 50, { unit: 'Hz' }), TIME('decay', 'Decay', 0.35, 0.05, 2), P('punch', 'Punch', 0, 1, 0.6),
      P('click', 'Click', 0, 1, 0.3), P('level', 'Level', 0, 1.5, 0.9),
    ],
    state: [
      { id: 'phase', type: 'f32' }, { id: 'env', type: 'f32' }, { id: 'penv', type: 'f32' }, { id: 'cenv', type: 'f32' },
      { id: 'amp', type: 'f32' }, { id: 'seed', type: 'i32', init: 'seed' },
    ],
    code: `
      if (trig > 0) { env = 1; penv = 1; cenv = 1; phase = 0; amp = trig; }
      let ad = t60(decay, sr);
      let pd = t60(0.06, sr);
      let cd = t60(0.006, sr);
      let k = tune / sr;
      loop {
        seed = lcg(seed);
        let y = sinq(phase) * env + rnd(seed) * cenv * click * 0.5;
        out = tanh(y * amp * 1.5) * level;
        phase = phase + k * (1 + punch * 4 * penv);
        if (phase >= 1) { phase = phase - 1; }
        env = env * ad;
        penv = penv * pd;
        cenv = cenv * cd;
      }
      if (env < 0.00001) { env = 0; penv = 0; cenv = 0; }`,
  },
  {
    id: 'drum.snare', name: 'Snare drum', category: 'drums',
    description: 'Two detuned sine modes for the shell plus high-passed noise for the snares.',
    inputs: [eIn('trig', 'Trigger')], outputs: [aOut('out', 'Out')],
    params: [
      P('tune', 'Tune', 100, 400, 185, { unit: 'Hz' }), P('tone', 'Tone', 0, 1, 0.5), TIME('decay', 'Decay', 0.2, 0.03, 1),
      P('snappy', 'Snappy', 0, 1, 0.6), P('level', 'Level', 0, 1.5, 0.8),
    ],
    state: [
      { id: 'ph1', type: 'f32' }, { id: 'ph2', type: 'f32' }, { id: 'env', type: 'f32' }, { id: 'nenv', type: 'f32' },
      { id: 'lp', type: 'f32' }, { id: 'amp', type: 'f32' }, { id: 'seed', type: 'i32', init: 'seed' },
    ],
    code: `
      if (trig > 0) { env = 1; nenv = 1; ph1 = 0; ph2 = 0; amp = trig; }
      let ad = t60(decay * 0.6, sr);
      let nd = t60(decay * (0.3 + snappy), sr);
      let k1 = tune / sr;
      let k2 = k1 * 1.83;
      let hc = 1 - exp2(-9.0647203 * 1500 / sr);
      let bodyGain = 1 - tone * 0.7;
      let noiseGain = 0.3 + tone;
      loop {
        seed = lcg(seed);
        let w = rnd(seed);
        lp = lp + hc * (w - lp);
        let y = (sinq(ph1) + 0.6 * sinq(ph2)) * env * bodyGain + (w - lp) * nenv * noiseGain;
        out = tanh(y * amp) * level;
        ph1 = ph1 + k1;
        if (ph1 >= 1) { ph1 = ph1 - 1; }
        ph2 = ph2 + k2;
        if (ph2 >= 1) { ph2 = ph2 - 1; }
        env = env * ad;
        nenv = nenv * nd;
      }
      if (env < 0.00001) { env = 0; }
      if (nenv < 0.00001) { nenv = 0; }`,
  },
  {
    id: 'drum.hat', name: 'Hi-hat', category: 'drums',
    description: 'Six inharmonic square partials plus noise through a two-pole high-pass; short decay = closed, long = open.',
    inputs: [eIn('trig', 'Trigger')], outputs: [aOut('out', 'Out')],
    params: [
      P('tune', 'Tune', 0.5, 2, 1), TIME('decay', 'Decay', 0.06, 0.01, 1.5), P('tone', 'Tone', 0, 1, 0.6), P('level', 'Level', 0, 1.5, 0.6),
    ],
    state: [
      ...HAT_PARTIALS.map((_, i) => ({ id: `p${i}`, type: 'f32' as const })),
      { id: 'env', type: 'f32' }, { id: 'h1', type: 'f32' }, { id: 'h2', type: 'f32' }, { id: 'amp', type: 'f32' },
      { id: 'seed', type: 'i32', init: 'seed' },
    ],
    code: `
      if (trig > 0) { env = 1; amp = trig; }
      let ad = t60(decay, sr);
      let k = tune / sr;
      let hc = 1 - exp2(-9.0647203 * (3000 + 6000 * tone) / sr);
      loop {
        seed = lcg(seed);
        let m = rnd(seed) * 2;
        ${HAT_PARTIALS.map((f, i) => `p${i} = p${i} + ${f} * k; if (p${i} >= 1) { p${i} = p${i} - 1; } m = m + (p${i} < 0.5 ? 1 : -1);`).join('\n        ')}
        h1 = h1 + hc * (m - h1);
        let s = m - h1;
        h2 = h2 + hc * (s - h2);
        out = (s - h2) * env * amp * level * 0.25;
        env = env * ad;
      }
      if (env < 0.00001) { env = 0; }`,
  },
  // ------------------------------------------------------------------------------------- granular
  {
    id: 'gran.cloud', name: 'Granular cloud', category: 'granular',
    description: 'Simple live granulator: records the input into a ring buffer and plays up to four Hann-windowed grains with pitch shift and position spray.',
    inputs: [aIn('in', 'In', { required: true })], outputs: [aOut('out', 'Out')],
    params: [
      P('size', 'Grain size', 5, 200, 60, { unit: 'ms' }), P('density', 'Density', 1, 100, 25, { unit: 'Hz', curve: 'log' }),
      P('pitch', 'Pitch', -24, 24, 0, { unit: 'st' }), P('spray', 'Spray', 0, 1, 0.2), P('mix', 'Mix', 0, 1, 1),
      P('maxMs', 'Buffer length', 50, 1000, 300, { unit: 'ms', static: true }),
    ],
    state: [
      { id: 'w', type: 'i32' }, { id: 'next', type: 'i32' }, { id: 'timer', type: 'f32' }, { id: 'seed', type: 'i32', init: 'seed' },
      ...GRAINS.flatMap((g) => [
        { id: `g${g}pos`, type: 'f32' as const }, { id: `g${g}ph`, type: 'f32' as const, init: 1 }, { id: `g${g}step`, type: 'f32' as const },
      ]),
    ],
    buffers: [{ id: 'ring', msParam: 'maxMs' }],
    code: `
      let ln = len(ring);
      let lnf = float(ln);
      let ratio = exp2(pitch * 0.083333336);
      let sizeF = min(max(size * 0.001 * sr, 16), lnf * 0.2);
      let phInc = 1 / sizeF;
      let interval = sr / density;
      let lead = max(ratio - 1, 0) * sizeF + 2;
      loop {
        ring[w] = in;
        timer = timer - 1;
        if (timer <= 0) {
          timer = timer + interval;
          seed = lcg(seed);
          let back = min(lead + spray * (rnd(seed) * 0.5 + 0.5) * lnf * 0.4, lnf - 4);
          let st = float(w) - back;
          if (st < 0) { st = st + lnf; }
          ${GRAINS.map((g) => `${g ? 'else ' : ''}if (next == ${g}) { g${g}pos = st; g${g}ph = 0; g${g}step = ratio; }`).join('\n          ')}
          next = (next + 1) & 3;
        }
        let acc = 0;
        ${GRAINS.map((g) => `if (g${g}ph < 1) {
          let k = int(g${g}pos);
          let fr = g${g}pos - float(k);
          if (k >= ln) { k = k - ln; }
          let j = k + 1;
          if (j >= ln) { j = 0; }
          let a = ring[k];
          let h = sinq(g${g}ph * 0.5);
          acc = acc + (a + (ring[j] - a) * fr) * h * h;
          g${g}ph = g${g}ph + phInc;
          g${g}pos = g${g}pos + g${g}step;
          if (g${g}pos >= lnf) { g${g}pos = g${g}pos - lnf; }
        }`).join('\n        ')}
        out = in * (1 - mix) + acc * mix * 0.7;
        w = w + 1;
        if (w >= ln) { w = 0; }
      }`,
  },
  // ------------------------------------------------------------------------------------- physical modelling
  {
    id: 'phys.pluck', name: 'Plucked string', category: 'physical',
    description: 'Karplus-Strong string: a noise burst circulating in a tuned delay line with a damping low-pass (fractional delay, filter delay compensated).',
    inputs: [PITCH, eIn('trig', 'Pluck')], outputs: [aOut('out', 'Out')],
    params: [
      P('tune', 'Tune', -100, 100, 0, { unit: 'ct' }), TIME('decay', 'Decay', 2, 0.1, 10), P('bright', 'Brightness', 0, 1, 0.6),
      P('level', 'Level', 0, 1.5, 0.8),
    ],
    state: [
      { id: 'w', type: 'i32' }, { id: 'exc', type: 'i32' }, { id: 'lp', type: 'f32' }, { id: 'amp', type: 'f32' },
      { id: 'seed', type: 'i32', init: 'seed' },
    ],
    buffers: [{ id: 'line', frames: 2048 }],
    code: `
      let ln = len(line);
      let a = 0.25 + 0.75 * bright;
      let per = min(max(sr / mtof(pitch + tune * 0.01) - (1 - a) / a, 2), float(ln - 2));
      let fbk = exp2(-9.9657843 * per / (decay * sr));
      if (trig > 0) { exc = int(per) + 1; amp = trig; }
      loop {
        ${tap('line', 'per', 'd')}
        let x = 0;
        if (exc > 0) { seed = lcg(seed); x = rnd(seed) * amp; exc = exc - 1; }
        lp = lp + a * (d - lp);
        let y = x + lp * fbk;
        line[w] = y;
        w = w + 1;
        if (w >= ln) { w = 0; }
        out = y * level;
      }
      if (!(abs(lp) < 100)) { lp = 0; }`,
  },
  // ------------------------------------------------------------------------------------- mixers
  {
    id: 'mix.vca', name: 'VCA', category: 'mixer',
    description: 'out = in * gain * cv, with the gain ramped across each block (click-free envelopes).',
    inputs: [aIn('in', 'In', { required: true }), cIn('cv', 'CV', 1)], outputs: [aOut('out', 'Out')],
    params: [GAIN],
    state: [{ id: 'g', type: 'f32' }],
    code: `
      let target = gain * cv;
      let dg = (target - g) / nf;
      let v = g;
      loop { v = v + dg; out = in * v; }
      g = target;`,
  },
  {
    id: 'mix.mixer4', name: '4-channel mixer', category: 'mixer',
    description: 'Sums four audio inputs with individual levels and a master level.',
    inputs: [aIn('in1', 'In 1'), aIn('in2', 'In 2'), aIn('in3', 'In 3'), aIn('in4', 'In 4')], outputs: [aOut('out', 'Out')],
    params: [P('level1', 'Level 1', 0, 2, 1), P('level2', 'Level 2', 0, 2, 1), P('level3', 'Level 3', 0, 2, 1), P('level4', 'Level 4', 0, 2, 1), P('master', 'Master', 0, 2, 1)],
    code: 'loop { out = (in1 * level1 + in2 * level2 + in3 * level3 + in4 * level4) * master; }',
  },
  {
    id: 'mix.pan', name: 'Pan', category: 'mixer',
    description: 'Equal-power mono to stereo panner.',
    inputs: [aIn('in', 'In', { required: true })], outputs: [aOut('l', 'Left'), aOut('r', 'Right')],
    params: [P('pan', 'Pan', -1, 1, 0)],
    code: `
      let a = (pan + 1) * 0.125;
      let gl = sin1(a + 0.25);
      let gr = sin1(a);
      loop { l = in * gl; r = in * gr; }`,
  },
  {
    id: 'mix.xfade', name: 'Crossfade', category: 'mixer',
    description: 'Linear crossfade between two audio inputs.',
    inputs: [aIn('a', 'A'), aIn('b', 'B')], outputs: [aOut('out', 'Out')], params: [P('mix', 'Mix', 0, 1, 0.5)],
    code: 'loop { out = a + (b - a) * mix; }',
  },
  {
    id: 'mix.mul', name: 'Ring modulator', category: 'mixer',
    description: 'Audio-rate multiply (ring / amplitude modulation).',
    inputs: [aIn('a', 'A', { required: true }), aIn('b', 'B', { required: true })], outputs: [aOut('out', 'Out')], params: [GAIN],
    code: 'loop { out = a * b * gain; }',
  },
  {
    id: 'bus.voiceMix', name: 'Voice mix bus', category: 'mixer', scope: 'global',
    description: 'Sums all voices into one global signal. Everything downstream runs once (effects, master) instead of per voice.',
    inputs: [aIn('in', 'In', { required: true })], outputs: [aOut('out', 'Out')], params: [GAIN],
    code: 'loop { out = in * gain; }',
  },
  // ------------------------------------------------------------------------------------- effects
  {
    id: 'fx.delay', name: 'Delay', category: 'effect', scope: 'global',
    description: 'Feedback delay with a damping low-pass in the loop. Buffer length is the static "max time".',
    inputs: [aIn('in', 'In', { required: true })], outputs: [aOut('out', 'Out')],
    params: [
      P('time', 'Time', 1, 2000, 250, { unit: 'ms' }), P('feedback', 'Feedback', 0, 0.97, 0.4), P('damp', 'Damping', 0, 1, 0.3),
      P('mix', 'Mix', 0, 1, 0.35), P('maxMs', 'Max time', 10, 2000, 400, { unit: 'ms', static: true }),
    ],
    state: [{ id: 'w', type: 'i32' }, { id: 'lp', type: 'f32' }],
    buffers: [{ id: 'line', msParam: 'maxMs' }],
    code: `
      let ln = len(line);
      let t = min(max(time * 0.001 * sr, 1), float(ln - 2));
      let a = 1 - damp * 0.9;
      loop {
        ${tap('line', 't', 'd')}
        lp = lp + a * (d - lp);
        line[w] = in + lp * feedback;
        w = w + 1;
        if (w >= ln) { w = 0; }
        out = in * (1 - mix) + d * mix;
      }
      if (!(abs(lp) < 1000000)) { lp = 0; }`,
  },
  {
    id: 'fx.chorus', name: 'Chorus', category: 'effect', scope: 'global',
    description: 'Stereo chorus: two modulated delay taps in quadrature.',
    inputs: [aIn('in', 'In', { required: true })], outputs: [aOut('l', 'Left'), aOut('r', 'Right')],
    params: [P('rate', 'Rate', 0.05, 8, 0.8, { unit: 'Hz', curve: 'log' }), P('depth', 'Depth', 0, 1, 0.5), P('mix', 'Mix', 0, 1, 0.5)],
    state: [{ id: 'w', type: 'i32' }, { id: 'phase', type: 'f32' }],
    buffers: [{ id: 'line', frames: 2048 }],
    code: `
      let ln = len(line);
      let top = float(ln - 2);
      let base = 0.012 * sr;
      let dep = depth * 0.006 * sr;
      let inc = rate / sr;
      loop {
        line[w] = in;
        let da = min(base + dep * sinq(phase), top);
        let db = min(base + dep * sinq(phase + 0.25), top);
        ${tap('line', 'da', 'x')}
        ${tap('line', 'db', 'y')}
        l = in + (x - in) * mix;
        r = in + (y - in) * mix;
        ${WRAP}
        w = w + 1;
        if (w >= ln) { w = 0; }
      }`,
  },
  {
    id: 'fx.reverb', name: 'Reverb', category: 'effect', scope: 'global',
    description: 'Small Schroeder reverb: four damped comb filters into two all-pass diffusers per channel. Buffer lengths are fixed in frames (tuned for 44.1 kHz).',
    inputs: [aIn('in', 'In', { required: true })], outputs: [aOut('l', 'Left'), aOut('r', 'Right')],
    params: [P('size', 'Size', 0, 1, 0.6), P('damp', 'Damping', 0, 1, 0.4), P('mix', 'Mix', 0, 1, 0.3)],
    state: [
      ...COMBS.flatMap((_, i) => [{ id: `ci${i}`, type: 'i32' as const }, { id: `cf${i}`, type: 'f32' as const }]),
      ...ALLPASS.map((_, i) => ({ id: `ai${i}`, type: 'i32' as const })),
    ],
    buffers: [...COMBS.map((frames, i) => ({ id: `comb${i}`, frames })), ...ALLPASS.map((frames, i) => ({ id: `ap${i}`, frames }))],
    code: `
      let fb = 0.7 + 0.28 * size;
      let d1 = 0.05 + 0.75 * damp;
      let d2 = 1 - d1;
      loop {
        let x = in * 0.03;
        let acc = 0;
        ${COMBS.map((_, i) => `let c${i} = comb${i}[ci${i}];
        acc = acc + c${i};
        cf${i} = c${i} * d2 + cf${i} * d1;
        comb${i}[ci${i}] = x + cf${i} * fb;
        ci${i} = ci${i} + 1;
        if (ci${i} >= len(comb${i})) { ci${i} = 0; }`).join('\n        ')}
        let u = acc;
        let v = acc;
        ${ALLPASS.map((_, i) => { const s = i < 2 ? 'u' : 'v'; return `let b${i} = ap${i}[ai${i}];
        ap${i}[ai${i}] = ${s} + b${i} * 0.5;
        ${s} = b${i} - ${s};
        ai${i} = ai${i} + 1;
        if (ai${i} >= len(ap${i})) { ai${i} = 0; }`; }).join('\n        ')}
        l = in + (u - in) * mix;
        r = in + (v - in) * mix;
      }
      if (!(abs(cf0) < 1000000)) { cf0 = 0; cf1 = 0; cf2 = 0; cf3 = 0; }`,
  },
  {
    id: 'fx.dist', name: 'Distortion', category: 'effect',
    description: 'Drive into a soft clipper, hard clipper or wave folder.',
    inputs: [aIn('in', 'In', { required: true })], outputs: [aOut('out', 'Out')],
    params: [P('drive', 'Drive', 0, 40, 12, { unit: 'dB' }), E('mode', 'Mode', ['soft', 'hard', 'fold']), P('level', 'Level', 0, 1.5, 0.7)],
    code: `
      let g = db2lin(drive);
      loop {
        let x = in * g;
        let y = tanh(x);
        if (mode >= 1.5) { y = 1 - abs(fract(x * 0.25 + 0.25) * 4 - 2); }
        else if (mode >= 0.5) { y = min(max(x, -1), 1); }
        out = y * level;
      }`,
  },
  {
    id: 'fx.bitcrush', name: 'Bit crusher', category: 'effect',
    description: 'Word-length reduction and sample-rate reduction (zero-order hold).',
    inputs: [aIn('in', 'In', { required: true })], outputs: [aOut('out', 'Out')],
    params: [P('bits', 'Bits', 1, 16, 8), P('downsample', 'Downsample', 1, 64, 4, { type: 'int', step: 1 }), P('mix', 'Mix', 0, 1, 1)],
    state: [{ id: 'count', type: 'f32' }, { id: 'held', type: 'f32' }],
    code: `
      let q = exp2(bits - 1);
      let iq = 1 / q;
      loop {
        count = count - 1;
        if (count <= 0) { count = downsample; held = floor(in * q + 0.5) * iq; }
        out = held * mix + in * (1 - mix);
      }`,
  },
  // ------------------------------------------------------------------------------------- utility / MIDI
  {
    id: 'midi.note', name: 'MIDI note', category: 'utility', scope: 'voice',
    description: 'Per-voice note source: pitch (note number incl. bend and glide), frequency, gate, velocity and a trigger on every note-on. Its mode and steal parameters define the voice allocation of the graph.',
    inputs: [],
    outputs: [cOut('pitch', 'Pitch (note)'), cOut('freq', 'Frequency (Hz)'), cOut('gate', 'Gate'), cOut('vel', 'Velocity'), eOut('trig', 'Trigger')],
    params: [
      P('transpose', 'Transpose', -48, 48, 0, { unit: 'st', type: 'int', step: 1 }), P('bendRange', 'Bend range', 0, 24, 2, { unit: 'st' }),
      TIME('glide', 'Glide', 0, 0, 5), E('mode', 'Voice mode', ['poly', 'mono', 'legato'], 0, { static: true }),
      E('steal', 'Voice stealing', ['oldest', 'quietest', 'none'], 0, { static: true }),
    ],
    state: [
      { id: 'note', type: 'f32', init: 60, host: true }, { id: 'gateS', type: 'f32', host: true }, { id: 'velS', type: 'f32', host: true },
      { id: 'trigS', type: 'f32', host: true }, { id: 'bend', type: 'f32', host: true }, { id: 'cur', type: 'f32' },
    ],
    code: `
      let target = note + transpose + bend * bendRange;
      if (glide < 0.001 || cur < 0.5) { cur = target; }
      else { cur = cur + (target - cur) * (1 - exp2(-9.9657843 * nf / (glide * sr))); }
      pitch = cur;
      freq = mtof(cur);
      gate = gateS;
      vel = velS;
      trig = trigS;
      trigS = 0;`,
  },
  {
    id: 'midi.trig', name: 'MIDI note trigger', category: 'utility', scope: 'global',
    description: 'Fires when one specific MIDI note is played (drum pads): trigger with velocity, plus a gate.',
    inputs: [], outputs: [eOut('trig', 'Trigger'), cOut('gate', 'Gate'), cOut('vel', 'Velocity')],
    params: [P('note', 'Note', 0, 127, 36, { type: 'int', step: 1, static: true })],
    state: [{ id: 'trigS', type: 'f32', host: true }, { id: 'gateS', type: 'f32', host: true }, { id: 'velS', type: 'f32', host: true }],
    code: 'trig = trigS; trigS = 0; gate = gateS; vel = velS;',
  },
  {
    id: 'midi.cc', name: 'MIDI CC', category: 'utility', scope: 'global',
    description: 'Value of one MIDI controller scaled to 0..1 (the initial value is used until the controller moves).',
    inputs: [], outputs: [cOut('out', 'Out')],
    params: [P('cc', 'Controller', 0, 127, 1, { type: 'int', step: 1, static: true }), P('initial', 'Initial value', 0, 1, 0)],
    state: [{ id: 'value', type: 'f32', init: -1, host: true }],
    code: 'out = value < 0 ? initial : value;',
  },
  {
    id: 'util.const', name: 'Constant', category: 'utility',
    description: 'A constant control value.',
    inputs: [], outputs: [cOut('out', 'Out')], params: [P('value', 'Value', -1000, 1000, 1)],
    code: 'out = value;',
  },
  {
    id: 'util.clock', name: 'Clock', category: 'utility', scope: 'global',
    description: 'Tempo clock: emits a tick event "division" times per beat (block resolution).',
    inputs: [cIn('run', 'Run', 1), eIn('reset', 'Reset')], outputs: [eOut('tick', 'Tick'), cOut('phase', 'Phase')],
    params: [P('bpm', 'Tempo', 20, 300, 120, { unit: 'bpm' }), P('division', 'Ticks per beat', 1, 24, 4, { type: 'int', step: 1 })],
    state: [{ id: 'ph', type: 'f32', init: 1 }],
    code: `
      if (reset > 0) { ph = 1; }
      let t = 0;
      if (run > 0.5) {
        if (ph >= 1) { ph = ph - 1; t = 1; }
        ph = ph + bpm * division * nf / (60 * sr);
      }
      tick = t;
      phase = ph;`,
  },
  {
    id: 'util.tap', name: 'Scope tap', category: 'utility',
    description: 'Pass-through whose signal is exposed to scope / meter widgets under the node name.',
    inputs: [aIn('in', 'In', { required: true })], outputs: [aOut('out', 'Out')], params: [],
    code: 'loop { out = in; }',
  },
  {
    id: 'fb.delay', name: 'Feedback delay (audio)', category: 'utility', breaksCycle: true,
    description: 'Explicit one-block delay. The only legal way to close an audio feedback loop in a graph.',
    inputs: [aIn('in', 'In', { required: true })], outputs: [aOut('out', 'Out')], params: [P('gain', 'Gain', -1, 1, 1)],
    code: 'loop { out = in * gain; }',
  },
  {
    id: 'fb.hold', name: 'Feedback delay (control)', category: 'utility', breaksCycle: true,
    description: 'Explicit one-block delay for control signals; closes a control feedback loop.',
    inputs: [cIn('in', 'In')], outputs: [cOut('out', 'Out')], params: [P('gain', 'Gain', -1, 1, 1)],
    code: 'out = in * gain;',
  },
  // ------------------------------------------------------------------------------------- output
  {
    id: 'out.stereo', name: 'Stereo output', category: 'output', scope: 'global',
    description: 'The master output of the graph. "in" feeds both channels; "l" and "r" feed one each. Exactly one per graph.',
    inputs: [aIn('in', 'Mono in'), aIn('l', 'Left in'), aIn('r', 'Right in')],
    outputs: [aOut('outL', 'Master L', { hidden: true }), aOut('outR', 'Master R', { hidden: true })],
    params: [GAIN],
    code: `
      loop {
        let a = (in + l) * gain;
        let b = (in + r) * gain;
        outL = a == a ? min(max(a, -8), 8) : 0;
        outR = b == b ? min(max(b, -8), 8) : 0;
      }`,
  },
];

/** Palette categories in display order; every `KernelSource.category` is one of these (`custom` = user-defined FKL kernels). */
export const KERNEL_CATEGORIES = [
  'fm', 'oscillator', 'wavetable', 'filter', 'envelope', 'lfo', 'modulation', 'sampling', 'drums', 'granular', 'physical',
  'mixer', 'effect', 'utility', 'output', 'custom',
] as const;

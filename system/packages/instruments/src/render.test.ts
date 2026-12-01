/**
 * Offline render, WAV encoding, analysis and golden-file comparison.
 */
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { analyzeAudio, compareAudio, detectOnsets, estimateFundamental, fft, spectralPeak, spectrum, type StereoBuffer } from './analysis';
import { DRUM_PATTERN, GraphBuilder, getInstrumentTemplate } from './patches';
import { decodeWav, encodeWav, note, renderGraph, RenderError, toQ23Interleaved } from './render';

const SR = 44100;
const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const tone = (hz: number, amp: number, seconds: number, dc = 0): StereoBuffer => {
  const left = Float32Array.from({ length: Math.round(seconds * SR) }, (_, i) => dc + amp * Math.sin((2 * Math.PI * hz * i) / SR));
  return { left, right: left.slice(), sampleRate: SR };
};

/**
 * Golden renders. The hashes pin the exact 16-bit WAV bytes of three reference patches. They change only
 * when a kernel, the scheduler or a patch changes — then listen to the new render and update them.
 */
const GOLDEN = {
  fmBell: { template: 'fm1box.fmBell', sha256: '647bdfc8f24b128147d84b108f4cc5f7acb757a7a2a2287123f5933ae3990d99' },
  subBass: { template: 'fm1box.subBass', sha256: '6b414ed3552a39bd4fbc8a7c8a82026078e7043b8531eeef95a2f7650dd43113' },
  drumPattern: { template: 'fm1box.drumKit', sha256: 'c016b10dc3f143f7ceac49e94e37f8ae0d86c1a0557ca57e1fcef26e8a8d00f7' },
};

describe('golden renders', () => {
  const render = (key: keyof typeof GOLDEN) => {
    const t = getInstrumentTemplate(GOLDEN[key].template)!;
    return renderGraph(t.build('golden'), key === 'drumPattern' ? DRUM_PATTERN : t.demo);
  };

  for (const key of Object.keys(GOLDEN) as (keyof typeof GOLDEN)[]) {
    it(`${key}: WAV bytes match the pinned sha256 and re-rendering is bit-identical`, () => {
      const a = render(key), wav = encodeWav(a, 16);
      const again = encodeWav(render(key), 16);
      expect(Buffer.from(wav).equals(Buffer.from(again))).toBe(true);
      const hash = sha256(wav);
      if (GOLDEN[key].sha256 === 'PENDING') console.log(`GOLDEN ${key} ${hash}`);
      expect(hash).toBe(GOLDEN[key].sha256);
      expect(compareAudio(a, render(key))).toMatchObject({ equal: true, identical: true, maxAbsDiff: 0 });
    });
  }

  it('the reference patches sound like what they are', () => {
    const bell = analyzeAudio(render('fmBell'));
    expect(bell.clipping).toBe(0);
    expect(bell.peak).toBeGreaterThan(0.1);
    expect(bell.onsets.map((t) => Math.round(t * 20) / 20)).toEqual([0, 0.5, 1, 1.5]);
    expect(Math.abs(bell.dcOffset)).toBeLessThan(0.001);

    const bassBuf = render('subBass'), bass = analyzeAudio(bassBuf);
    expect(bass.clipping).toBe(0);
    expect(bass.rmsDb).toBeGreaterThan(-20);
    // first note is C2 (65.4 Hz) with a sub oscillator one octave below
    expect(Math.abs(estimateFundamental(bassBuf.left, SR, { offset: 2048, window: 4096 })! - 32.7)).toBeLessThan(0.5);
    const s = spectrum(bassBuf.left, SR, 8192, 1024);
    expect(spectralPeak(s, 20).hz).toBeLessThan(200);

    const drums = analyzeAudio(render('drumPattern'));
    expect(drums.clipping).toBe(0);
    expect(drums.fundamentalHz === null || drums.fundamentalHz < 400).toBe(true);
    // hits fall on the 250 ms grid (quiet off-beat hats can be masked by the tail of a louder hit)
    expect(drums.onsets.length).toBeGreaterThanOrEqual(8);
    expect(drums.onsets.length).toBeLessThanOrEqual(16);
    for (const t of drums.onsets) expect(Math.abs(t * 4 - Math.round(t * 4))).toBeLessThan(0.02); // all on the 250 ms grid
  });
});

describe('renderGraph', () => {
  const synth = () => new GraphBuilder('g', 'Blip', 2)
    .node('note', 'midi.note').node('osc', 'osc.sine').node('env', 'env.adsr', { attack: 0.001, decay: 0.05, sustain: 1, release: 0.01 })
    .node('vca', 'mix.vca').node('bus', 'bus.voiceMix', { gain: 0.5 }).node('out', 'out.stereo')
    .connect('note.pitch', 'osc.pitch').connect('note.gate', 'env.gate').connect('osc.out', 'vca.in').connect('env.out', 'vca.cv')
    .connect('vca.out', 'bus.in').connect('bus.out', 'out.in')
    .expose('vol', 'Volume', ['bus.gain']).build();

  it('applies events at control-block boundaries, independent of the render block size', () => {
    const script = { duration: 0.5, events: [...note(0.1003, 69, 0.2), { t: 0.25, type: 'param' as const, id: 'vol', value: 0.25 }] };
    const a = renderGraph(synth(), script, { blockSize: 128 });
    const b = renderGraph(synth(), script, { blockSize: 2048 });
    const c = renderGraph(synth(), script, { blockSize: 32 });
    expect(compareAudio(a, b).identical).toBe(true);
    expect(compareAudio(a, c).identical).toBe(true);
    expect(a.left.length).toBe(22050);
    const first = a.left.findIndex((x) => x !== 0), due = Math.round(0.1003 * SR);
    expect(first).toBeGreaterThanOrEqual(due);       // never early
    expect(first - due).toBeLessThanOrEqual(32 + 1); // at most one control block late (+1: the sine starts at zero)
    const onsets = detectOnsets(a.left, SR);
    expect(onsets).toHaveLength(1);
    expect(Math.abs(onsets[0]! - 0.1003)).toBeLessThan(0.003);
    // the parameter event halves the level from 0.25 s on
    const pk = (from: number, to: number) => Math.max(...a.left.subarray(Math.round(from * SR), Math.round(to * SR)).map(Math.abs));
    expect(pk(0.2, 0.24)).toBeCloseTo(0.5, 2);
    expect(pk(0.26, 0.29)).toBeCloseTo(0.25, 2);
    expect(pk(0.4, 0.5)).toBe(0);
  });

  it('throws a RenderError carrying the findings when the graph does not compile', () => {
    const g = synth();
    g.edges = g.edges.filter((e) => e.to.node !== 'out');
    try {
      renderGraph(g, { duration: 0.1, events: [] });
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(RenderError);
      expect((err as RenderError).findings.some((f) => f.code === 'output_unconnected')).toBe(true);
      expect((err as RenderError).message).toContain('Nothing is connected');
    }
    expect(() => renderGraph(synth(), { duration: 0, events: [] })).toThrow(/duration/);
    expect(() => renderGraph(synth(), { duration: 1e6, events: [] })).toThrow(/duration/);
  });
});

describe('WAV', () => {
  it('writes canonical 16- and 24-bit PCM headers and decodes back within one LSB', () => {
    const buf = tone(1000, 0.5, 0.1);
    buf.right = buf.right.map((x) => -x);
    for (const bits of [16, 24] as const) {
      const wav = encodeWav(buf, bits);
      const dv = new DataView(wav.buffer);
      expect(String.fromCharCode(...wav.subarray(0, 4), ...wav.subarray(8, 16))).toBe('RIFFWAVEfmt ');
      expect(dv.getUint16(20, true)).toBe(1);        // PCM
      expect(dv.getUint16(22, true)).toBe(2);        // stereo
      expect(dv.getUint32(24, true)).toBe(SR);
      expect(dv.getUint16(34, true)).toBe(bits);
      expect(dv.getUint32(28, true)).toBe(SR * 2 * (bits / 8));
      expect(wav.length).toBe(44 + 4410 * 2 * (bits / 8));
      expect(dv.getUint32(4, true)).toBe(wav.length - 8);
      const back = decodeWav(wav);
      expect(back.sampleRate).toBe(SR);
      const cmp = compareAudio(buf, back, { maxAbs: 1 / 2 ** (bits - 1), rms: 1 / 2 ** (bits - 1) });
      expect(cmp.equal).toBe(true);
      expect(cmp.maxAbsDiff).toBeLessThanOrEqual(0.5 / 2 ** (bits - 1) + 1e-9);
    }
  });

  it('saturates, maps NaN to the minimum and converts to the device Q23 format', () => {
    const buf: StereoBuffer = { left: Float32Array.of(2, -2, NaN, 0.5, -0.5, 0), right: new Float32Array(6), sampleRate: SR };
    const back = decodeWav(encodeWav(buf, 16));
    expect(Array.from(back.left)).toEqual([32767 / 32768, -1, -1, 0.5, -0.5, 0]);
    const q = toQ23Interleaved(buf);
    expect([q[0], q[2], q[4], q[6], q[8], q[10]]).toEqual([8388607, -8388608, -8388608, 4194304, -4194304, 0]);
    expect(() => decodeWav(new Uint8Array(10))).toThrow(/RIFF/);
  });
});

describe('analysis', () => {
  it('fft: impulse is flat, a bin-centred sine lands in one bin, Parseval holds', () => {
    const n = 1024, re = new Float64Array(n), im = new Float64Array(n);
    re[0] = 1;
    fft(re, im);
    expect(Math.max(...re) - Math.min(...re)).toBeLessThan(1e-12);
    const x = Float64Array.from({ length: n }, (_, i) => Math.cos((2 * Math.PI * 37 * i) / n) + 0.25 * Math.sin((2 * Math.PI * 100 * i) / n));
    const r2 = x.slice(), i2 = new Float64Array(n);
    fft(r2, i2);
    const magn = Array.from(r2, (v, k) => Math.hypot(v, i2[k]!));
    expect(magn[37]).toBeCloseTo(n / 2, 6);
    expect(magn[100]).toBeCloseTo(n / 8, 6);
    expect(magn.filter((m) => m > 1e-6).length).toBe(4); // +-37, +-100
    const energyTime = x.reduce((s, v) => s + v * v, 0), energyFreq = magn.reduce((s, m) => s + m * m, 0) / n;
    expect(energyFreq).toBeCloseTo(energyTime, 6);
    expect(() => fft(new Float64Array(1000), new Float64Array(1000))).toThrow(/power of two/);
  });

  it('measures peak, RMS, DC offset, clipping, spectral peak and fundamental', () => {
    const a = analyzeAudio(tone(440, 0.5, 1, 0.1));
    expect(a.peak).toBeCloseTo(0.6, 3);
    expect(a.rms).toBeCloseTo(Math.sqrt(0.5 * 0.5 * 0.5 + 0.01), 3);
    expect(a.dcOffset).toBeCloseTo(0.1, 3);
    expect(a.clipping).toBe(0);
    expect(Math.abs(a.spectralPeakHz - 440)).toBeLessThan(SR / 4096);
    expect(Math.abs(a.fundamentalHz! - 440)).toBeLessThan(0.5);
    expect(a.peakDb).toBeCloseTo(-4.4, 1);
    const hot = analyzeAudio(tone(100, 1.5, 0.5));
    expect(hot.clipping).toBeGreaterThan(1000);
    const silence = analyzeAudio({ left: new Float32Array(SR), right: new Float32Array(SR), sampleRate: SR });
    expect(silence).toMatchObject({ silent: true, fundamentalHz: null, onsets: [], peak: 0 });
    // a harmonic-rich tone with a missing fundamental still reports the period
    const rich = Float32Array.from({ length: SR }, (_, i) => [2, 3, 4, 5].reduce((s, h) => s + 0.2 * Math.sin((2 * Math.PI * 110 * h * i) / SR), 0));
    expect(Math.abs(estimateFundamental(rich, SR)! - 110)).toBeLessThan(0.3);
  });

  it('detects onsets of separated notes, also for low bass notes, and none in a steady tone', () => {
    const x = new Float32Array(SR * 2);
    for (const [t, hz] of [[0.25, 40], [0.9, 40], [1.4, 2000]] as const) {
      for (let i = 0; i < 0.3 * SR; i++) x[Math.round(t * SR) + i] = 0.7 * Math.sin((2 * Math.PI * hz * i) / SR) * Math.exp(-i / 3000);
    }
    const on = detectOnsets(x, SR);
    expect(on).toHaveLength(3);
    [0.25, 0.9, 1.4].forEach((t, i) => expect(Math.abs(on[i]! - t)).toBeLessThan(0.01));
    expect(detectOnsets(tone(40, 0.5, 1).left, SR)).toEqual([0]);
  });

  it('compareAudio applies tolerances and locates the largest difference', () => {
    const a = tone(440, 0.5, 0.2), b = tone(440, 0.5, 0.2);
    expect(compareAudio(a, b)).toMatchObject({ equal: true, identical: true });
    b.right[1234] = b.right[1234]! + 0.01;
    const off = compareAudio(a, b);
    expect(off.equal).toBe(false);
    expect(off.identical).toBe(false);
    expect(off.failed.join(' ')).toContain('maxAbs');
    expect(off.maxAbsAt).toMatchObject({ frame: 1234, channel: 'R' });
    expect(off.maxAbsDiff).toBeCloseTo(0.01, 5);
    expect(compareAudio(a, b, { maxAbs: 0.02, rms: 1e-3 }).equal).toBe(true);
    const shorter = { ...a, left: a.left.subarray(0, 8000), right: a.right.subarray(0, 8000) };
    expect(compareAudio(a, shorter).failed.join(' ')).toContain('length');
    expect(compareAudio(a, shorter, { lengthFrames: 1000 }).equal).toBe(true);
    expect(compareAudio(a, { ...a, sampleRate: 48000 }).failed.join(' ')).toContain('sampleRate');
  });
});

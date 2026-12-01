import { describe, expect, it } from 'vitest';
import { AudioCapture, CLIP_THRESHOLD, LevelMeter, analyzeAudio, averageSpectrumDb, compareAudio, compareSpectra, compareStereo, decodeWav, encodeWav, fft, magnitudeSpectrumDb, spectrumPeak, toDb } from './audio.ts';

const SR = 44100;
const sine = (hz: number, n: number, amp = 0.5, phase = 0): Float32Array => Float32Array.from({ length: n }, (_, i) => amp * Math.sin(phase + (2 * Math.PI * hz * i) / SR));

describe('WAV codec', () => {
  it('round-trips 16-bit PCM within one LSB and float32 exactly', () => {
    const l = sine(440, 2000), r = sine(660, 2000, 0.25);
    const pcm = encodeWav([l, r], SR);
    expect(pcm.length).toBe(44 + 2000 * 4);
    expect(String.fromCharCode(...pcm.subarray(0, 4))).toBe('RIFF');
    expect(new DataView(pcm.buffer).getUint32(4, true)).toBe(pcm.length - 8);
    const back = decodeWav(pcm);
    expect(back.sampleRate).toBe(SR);
    expect(back.bitsPerSample).toBe(16);
    expect(back.channels).toHaveLength(2);
    for (let i = 0; i < 2000; i++) { expect(Math.abs(back.channels[0]![i]! - l[i]!)).toBeLessThan(1 / 32767); expect(Math.abs(back.channels[1]![i]! - r[i]!)).toBeLessThan(1 / 32767); }
    const f = decodeWav(encodeWav([l, r], SR, 'float32'));
    expect(f.bitsPerSample).toBe(32);
    expect(Array.from(f.channels[0]!)).toEqual(Array.from(l));
  });
  it('clamps out-of-range samples and rejects bad input', () => {
    const w = decodeWav(encodeWav([Float32Array.of(2, -2, 0)], SR));
    expect(w.channels[0]![0]).toBeCloseTo(1, 4);
    expect(w.channels[0]![1]).toBeCloseTo(-1, 4);
    expect(() => encodeWav([], SR)).toThrow();
    expect(() => encodeWav([new Float32Array(2), new Float32Array(3)], SR)).toThrow(/lengths differ/);
    expect(() => decodeWav(new Uint8Array(50))).toThrow(/not a RIFF/);
  });
});

describe('analysis', () => {
  it('measures peak, RMS and the spectrum peak of a sine', () => {
    const x = sine(1000, SR, 0.5);
    const a = analyzeAudio(x, x, SR);
    expect(a.peak).toBeCloseTo(0.5, 3);
    expect(a.rms).toBeCloseTo(0.5 / Math.SQRT2, 3);
    expect(a.peakDb).toBeCloseTo(-6.02, 1);
    expect(a.spectrumPeakHz).toBeGreaterThan(999);
    expect(a.spectrumPeakHz).toBeLessThan(1001);
    expect(a.clipping).toBe(false);
    expect(a.silent).toBe(false);
    expect(Math.abs(a.dcOffset)).toBeLessThan(1e-3);
    expect(a.seconds).toBe(1);
  });
  it('detects clipping as runs of full-scale samples, not single peaks', () => {
    const clipped = Float32Array.from(sine(200, 8000, 1.6), (v) => Math.max(-1, Math.min(1, v)));
    const a = analyzeAudio(clipped, null, SR);
    expect(a.clipping).toBe(true);
    expect(a.longestClipRun).toBeGreaterThan(10);
    const single = new Float32Array(8000); single[100] = 1;
    const b = analyzeAudio(single, null, SR);
    expect(b.clippedSamples).toBe(1);
    expect(b.clipping).toBe(false);
    expect(CLIP_THRESHOLD).toBeLessThan(1);
  });
  it('reports silence without inventing a spectrum', () => {
    const a = analyzeAudio(new Float32Array(4096), new Float32Array(4096), SR);
    expect(a).toMatchObject({ silent: true, peak: 0, rms: 0, peakDb: null, rmsDb: null, spectrumPeakHz: null, clipping: false });
    expect(toDb(0)).toBeNull();
    expect(toDb(1)).toBe(0);
  });
  it('fft finds a bin-centred tone and rejects non power-of-two sizes', () => {
    const n = 1024, re = new Float32Array(n), im = new Float32Array(n);
    for (let i = 0; i < n; i++) re[i] = Math.cos((2 * Math.PI * 37 * i) / n);
    fft(re, im);
    let best = 0;
    for (let k = 1; k < n / 2; k++) if (Math.hypot(re[k]!, im[k]!) > Math.hypot(re[best]!, im[best]!)) best = k;
    expect(best).toBe(37);
    expect(Math.hypot(re[37]!, im[37]!)).toBeCloseTo(n / 2, 0);
    expect(() => fft(new Float32Array(100), new Float32Array(100))).toThrow(/power of two/);
    const out = magnitudeSpectrumDb(sine(SR / 64, 2048, 1), 0, 2048, new Float32Array(1024));
    expect(out[32]).toBeGreaterThan(-1);
    expect(out[32]).toBeLessThan(1);
    expect(out[300]).toBeLessThan(-60);
    expect(spectrumPeak(new Float32Array(10), SR)).toBeNull();
  });
  it('LevelMeter tracks peak, RMS, hold decay and clipped samples without allocating views', () => {
    const m = new LevelMeter(SR, 50);
    const x = sine(1000, 128, 0.8);
    for (let i = 0; i < 200; i++) m.push(x, 128);
    expect(m.peak).toBeCloseTo(0.8, 1);
    expect(m.rms).toBeCloseTo(0.8 / Math.SQRT2, 1);
    expect(m.clipped).toBe(0);
    const hold = m.peakHold;
    m.push(new Float32Array(128), 128);
    expect(m.peak).toBe(0);
    expect(m.peakHold).toBeLessThan(hold);
    expect(m.peakHold).toBeGreaterThan(hold * 0.9);
    m.push(new Float32Array(128).fill(1), 128);
    expect(m.clipped).toBe(128);
    m.reset();
    expect(m.rms).toBe(0);
  });
  it('AudioCapture concatenates blocks and interleaved frames', () => {
    const c = new AudioCapture(SR);
    c.push(Float32Array.of(1, 2, 3), Float32Array.of(4, 5, 6), 2);
    c.pushInterleaved(Float32Array.of(7, 8, 9, 10), 2);
    const [l, r] = c.channels();
    expect(Array.from(l)).toEqual([1, 2, 7, 9]);
    expect(Array.from(r)).toEqual([4, 5, 8, 10]);
    expect(decodeWav(c.toWav('float32')).channels[0]).toHaveLength(4);
  });
});

describe('comparison', () => {
  it('identical signals: identical, correlation 1, residual at the floor', () => {
    const a = sine(440, 8000);
    const c = compareAudio(a, a.slice());
    expect(c).toMatchObject({ identical: true, lagFrames: 0, maxAbsDiff: 0, residualDb: -200 });
    expect(c.correlation).toBeCloseTo(1, 6);
  });
  it('finds the lag and the gain of a delayed, quieter copy', () => {
    const base = Float32Array.from({ length: 20000 }, (_, i) => Math.sin(i * 0.031) * Math.sin(i * 0.0007) + 0.3 * Math.sin(i * 0.19));
    const delayed = new Float32Array(20000);
    for (let i = 137; i < 20000; i++) delayed[i] = 0.5 * base[i - 137]!;
    const c = compareAudio(base, delayed, { maxLagFrames: 1000, matchGain: true });
    expect(c.lagFrames).toBe(137);
    expect(c.gainDb).toBeCloseTo(6.02, 1);
    expect(c.residualDb).toBeLessThan(-60);
    expect(c.correlation).toBeGreaterThan(0.9999);
    // without alignment the same pair does not match
    expect(compareAudio(base, delayed).residualDb).toBeGreaterThan(-10);
  });
  it('different signals are reported as different; silence gives null metrics', () => {
    const c = compareStereo(sine(440, 8000), null, sine(523, 8000), null);
    expect(c.identical).toBe(false);
    expect(c.residualDb).toBeGreaterThan(-3);
    const s = compareAudio(new Float32Array(100), new Float32Array(100));
    expect(s.correlation).toBeNull();
    expect(s.residualDb).toBeNull();
  });
  it('compareSpectra is phase independent and sees a level change', () => {
    const a = sine(1000, SR, 0.5), b = sine(1000, SR, 0.5, 1.3);
    const same = compareSpectra(a, b, SR);
    expect(same.comparedBands).toBeGreaterThan(0);
    expect(same.maxAbsDiffDb).toBeLessThan(0.5);
    const quieter = compareSpectra(a, sine(1000, SR, 0.25), SR);
    const band = quieter.bands.reduce((m, x) => (x.aDb > m.aDb ? x : m));
    expect(band.diffDb).toBeCloseTo(6.02, 0);
    expect(averageSpectrumDb(a, 4096)).toHaveLength(2048);
  });
});

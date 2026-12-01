/**
 * Align a device capture with a reference render of the same events (an emulator render, or any other
 * reference) before comparing them:
 *
 *   1. global lag   bounded cross-correlation (FFT, exact over ±maxLagMs) of the mono mixes
 *   2. drift        best lag per window (searched near the previous window), slope -> ppm, steps ->
 *                   discontinuities (drift.ts driftFromLags)
 *   3. resample     the reference by the measured clock ratio (windowed sinc) when the drift is credible,
 *                   then the global lag again
 *   4. compare      time domain (compareAudio with gain matching), third-octave spectra (compareSpectra),
 *                   onsets (energy onsets matched within ±50 ms)
 *
 * Every figure describes THIS capture against THIS reference only.
 */
import { compareAudio, compareSpectra, fft, type AudioComparison, type SpectrumComparison } from '../audio.ts';
import { driftFromLags } from './drift.ts';

/** Result of alignCapture. */
export interface AlignResult {
  /** Frames by which the device is late against the reference (positive = the device sounds later). */
  lagFrames: number;
  /** Gain that maps the aligned reference onto the device level (dB). */
  gainDb: number;
  driftPpm: number | null;
  /** Normalised cross-correlation peak of the global alignment (1 = same shape). */
  correlation: number | null;
  windowLags: Array<{ atSeconds: number; lagFrames: number }>;
  discontinuities: Array<{ atSeconds: number; jumpFrames: number }>;
  /** The reference, resampled and shifted so index i corresponds to device frame i (device length). */
  alignedReference: Float32Array;
  comparison: AudioComparison;
  spectrum: SpectrumComparison;
  /** Onsets of the device and the aligned reference, matched within ±50 ms. */
  onsets: { device: number; reference: number; matched: number; meanAbsErrorMs: number | null; maxAbsErrorMs: number | null };
  /** Ratio the reference was resampled by (1 = not resampled). */
  resampleRatio: number;
}

function nextPow2(n: number): number { let p = 1; while (p < n) p *= 2; return p; }

/**
 * Exact cross-correlation c[lag] = sum_i ref[i] * dev[i + lag] for lag in [-maxLag, maxLag] via FFT, and the
 * best lag (largest c). Normalised by the energies of the overlapping parts.
 */
export function crossCorrelateBounded(ref: Float32Array, dev: Float32Array, maxLag: number): { lag: number; peak: number; normalized: number | null } {
  const n = nextPow2(ref.length + dev.length + 1);
  const ar = new Float64Array(n), ai = new Float64Array(n), br = new Float64Array(n), bi = new Float64Array(n);
  for (let i = 0; i < ref.length; i++) ar[i] = ref[i]!;
  for (let i = 0; i < dev.length; i++) br[i] = dev[i]!;
  fft(ar, ai); fft(br, bi);
  // conj(A) * B -> correlation of dev against ref
  for (let k = 0; k < n; k++) {
    const re = ar[k]! * br[k]! + ai[k]! * bi[k]!;
    const im = ar[k]! * bi[k]! - ai[k]! * br[k]!;
    ar[k] = re; ai[k] = -im; // conjugate for the inverse via forward FFT
  }
  fft(ar, ai);
  const lagValue = (lag: number) => ar[(lag + n) % n]! / n;
  const limit = Math.max(0, Math.min(maxLag, n / 2 - 1));
  let best = 0, bestV = -Infinity;
  for (let lag = -limit; lag <= limit; lag++) { const v = lagValue(lag); if (v > bestV) { bestV = v; best = lag; } }
  // normalise by the energies of the overlap at that lag
  let ea = 0, eb = 0;
  const start = Math.max(0, -best), end = Math.min(ref.length, dev.length - best);
  for (let i = start; i < end; i++) { ea += ref[i]! * ref[i]!; eb += dev[i + best]! * dev[i + best]!; }
  const normalized = ea > 1e-18 && eb > 1e-18 ? bestV / Math.sqrt(ea * eb) : null;
  return { lag: best, peak: bestV, normalized };
}

/** Direct search of the best lag in [lo, hi] for one window of the reference. */
function bestLagNear(ref: Float32Array, dev: Float32Array, start: number, len: number, lo: number, hi: number): { lag: number; score: number } {
  let best = lo, bestV = -Infinity;
  for (let lag = lo; lag <= hi; lag++) {
    let s = 0;
    const a = Math.max(start, -lag), b = Math.min(start + len, ref.length, dev.length - lag);
    for (let i = a; i < b; i++) s += ref[i]! * dev[i + lag]!;
    if (s > bestV) { bestV = s; best = lag; }
  }
  return { lag: best, score: bestV };
}

/**
 * Resample with a Hann-windowed sinc. `ratio` = output rate / input rate (output length = round(len * ratio)).
 * Downsampling lowers the cutoff to avoid aliasing.
 */
export function resampleWindowedSinc(input: Float32Array, ratio: number, taps = 32): Float32Array {
  if (!(ratio > 0)) throw new Error('resampleWindowedSinc: ratio must be > 0');
  const outLen = Math.max(0, Math.round(input.length * ratio));
  const out = new Float32Array(outLen);
  const half = Math.max(2, Math.floor(taps / 2));
  const cutoff = Math.min(1, ratio);
  for (let i = 0; i < outLen; i++) {
    const x = i / ratio;
    const c = Math.floor(x);
    let s = 0, wsum = 0;
    for (let k = c - half + 1; k <= c + half; k++) {
      if (k < 0 || k >= input.length) continue;
      const d = x - k;
      const arg = Math.PI * d * cutoff;
      const sinc = Math.abs(arg) < 1e-9 ? 1 : Math.sin(arg) / arg;
      const w = 0.5 + 0.5 * Math.cos((Math.PI * d) / half);
      const v = sinc * w;
      s += input[k]! * v; wsum += v;
    }
    out[i] = wsum > 1e-9 ? s / wsum : 0;
  }
  return out;
}

/** Energy onsets (10 ms hops, rise above the local floor), as frames. */
export function detectOnsets(mono: Float32Array, sampleRate: number, opts: { minGapMs?: number; riseDb?: number; floorDb?: number } = {}): number[] {
  const hop = Math.max(1, Math.round(sampleRate / 200)); // 5 ms
  const blocks = Math.floor(mono.length / hop);
  const env = new Float64Array(blocks);
  for (let b = 0; b < blocks; b++) {
    let s = 0;
    for (let i = 0; i < hop; i++) { const v = mono[b * hop + i]!; s += v * v; }
    env[b] = 10 * Math.log10(s / hop + 1e-20);
  }
  const rise = opts.riseDb ?? 12, floor = opts.floorDb ?? -60, gap = Math.max(1, Math.round((opts.minGapMs ?? 60) / 5));
  const out: number[] = [];
  let last = -Infinity;
  for (let b = 4; b < blocks; b++) {
    const before = Math.min(env[b - 4]!, env[b - 3]!, env[b - 2]!);
    if (env[b]! > floor && env[b]! - before >= rise && b - last >= gap) {
      // refine: first sample above half of the block's peak
      let peak = 0;
      for (let i = 0; i < hop; i++) { const v = Math.abs(mono[b * hop + i]!); if (v > peak) peak = v; }
      let at = b * hop;
      for (let i = (b - 1) * hop; i < (b + 1) * hop && i < mono.length; i++) if (Math.abs(mono[i]!) >= 0.5 * peak) { at = i; break; }
      out.push(at);
      last = b;
    }
  }
  return out;
}

/** Align and compare a mono device capture with a mono reference of the same events. */
export function alignCapture(device: Float32Array, reference: Float32Array, sampleRate: number, opts: { maxLagMs?: number; windowSeconds?: number; maxPpm?: number } = {}): AlignResult {
  const dev = device, ref0 = reference;
  const maxLag = Math.round(((opts.maxLagMs ?? 500) * sampleRate) / 1000);
  const win = Math.max(256, Math.round((opts.windowSeconds ?? 1) * sampleRate));
  const maxPpm = opts.maxPpm ?? 2000;

  // global lag over (at most) the first 20 s: keeps the FFT size bounded for long captures
  const searchFrames = Math.round(20 * sampleRate);
  const g = crossCorrelateBounded(ref0.subarray(0, searchFrames), dev.subarray(0, searchFrames + maxLag), maxLag);

  // per-window lags (tracked from the global lag, allowing up to maxPpm of drift per window)
  const windowLags: Array<{ atSeconds: number; lagFrames: number }> = [];
  let energyAll = 0;
  for (let i = 0; i < ref0.length; i++) energyAll += ref0[i]! * ref0[i]!;
  const meanEnergy = energyAll / Math.max(1, ref0.length);
  let prev = g.lag;
  const radius = 16 + Math.ceil((maxPpm * 1e-6) * win);
  for (let start = 0; start + win <= ref0.length; start += win) {
    let e = 0;
    for (let i = start; i < start + win; i++) e += ref0[i]! * ref0[i]!;
    if (e / win < meanEnergy * 0.05 || e < 1e-12) continue;              // too quiet to time
    const r = bestLagNear(ref0, dev, start, win, prev - radius, prev + radius);
    if (!(r.score > 0)) continue;
    windowLags.push({ atSeconds: +((start + win / 2) / sampleRate).toFixed(4), lagFrames: r.lag });
    prev = r.lag;
  }
  const drift = driftFromLags(windowLags, sampleRate, 'device-vs-reference');
  let ref = ref0, ratio = 1, lag = g.lag, correlation = g.normalized;
  if (drift.ppm !== null && Math.abs(drift.ppm) >= 20 && Math.abs(drift.ppm) <= maxPpm) {
    ratio = 1 / (1 + drift.ppm / 1e6);
    ref = resampleWindowedSinc(ref0, ratio, 32);
    const g2 = crossCorrelateBounded(ref.subarray(0, searchFrames), dev.subarray(0, searchFrames + maxLag), maxLag);
    lag = g2.lag; correlation = g2.normalized;
  }
  const aligned = new Float32Array(dev.length);
  for (let i = 0; i < dev.length; i++) { const k = i - lag; if (k >= 0 && k < ref.length) aligned[i] = ref[k]!; }
  const comparison = compareAudio(dev, aligned, { maxLagFrames: 4, matchGain: true });
  const spectrum = compareSpectra(dev, aligned, sampleRate);
  const od = detectOnsets(dev, sampleRate), or = detectOnsets(aligned, sampleRate);
  const tol = Math.round(0.05 * sampleRate);
  const errs: number[] = [];
  for (const o of or) {
    let best: number | null = null;
    for (const d of od) if (Math.abs(d - o) <= tol && (best === null || Math.abs(d - o) < Math.abs(best - o))) best = d;
    if (best !== null) errs.push(((best - o) * 1000) / sampleRate);
  }
  const absErr = errs.map(Math.abs);
  // gain: compareAudio(a=device, b=aligned reference) gives the gain applied to the reference
  return {
    lagFrames: lag, gainDb: +comparison.gainDb.toFixed(2), driftPpm: drift.ppm, correlation: correlation === null ? null : +correlation.toFixed(4),
    windowLags, discontinuities: drift.discontinuities, alignedReference: aligned, comparison, spectrum,
    onsets: { device: od.length, reference: or.length, matched: errs.length, meanAbsErrorMs: absErr.length ? +(absErr.reduce((a, b) => a + b, 0) / absErr.length).toFixed(2) : null, maxAbsErrorMs: absErr.length ? +Math.max(...absErr).toFixed(2) : null },
    resampleRatio: ratio,
  };
}

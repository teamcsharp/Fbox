/**
 * Align a device capture with a reference render of the same events (an emulator render, or any other
 * reference) before comparing them:
 *
 *   1. lag          bounded cross-correlation (FFT, exact over +/- maxLagMs) of the mono mixes, constrained to
 *                   +/- 5 ms around the median lag of matched onsets (a tonal signal correlates almost as well
 *                   one period off)
 *   2. time scale   the content clock ratio: the resampling of the reference (in ppm) that maximises the
 *                   aligned correlation (coarse grid, then golden section). This is where the FM-1 crystal
 *                   (~+400 ppm) shows: inside each sound, which the device plays at its own rate
 *   3. onset lags   one lag per matched onset; steps between them larger than ONSET_STEP_MS are listed.
 *                   Smaller steps are MIDI timing and firmware block granularity (a firmware reads MIDI once per
 *                   audio block), not lost samples; lost samples show as dropouts and in the residual
 *   4. compare      time domain (compareAudio with gain matching), third-octave spectra after level matching
 *                   (compareSpectra), onsets matched within +/- 50 ms
 *
 * Every figure describes THIS capture against THIS reference only.
 */
import { compareAudio, compareSpectra, fft, type AudioComparison, type SpectrumComparison } from '../audio.ts';
import { USABLE_SECONDS, driftFromLags, type DriftEstimate } from './drift.ts';

/** Result of alignCapture. */
export interface AlignResult {
  /** Frames by which the device is late against the reference (positive = the device sounds later). */
  lagFrames: number;
  /** Gain that maps the aligned reference onto the device level (dB). */
  gainDb: number;
  /** Content clock offset of the device against the reference (ppm, positive = device fast), from the time-scale search; null when no ratio beat 1:1. */
  driftPpm: number | null;
  /** The time-scale estimate in full (kind device-vs-reference), with the onset discontinuities. */
  drift: DriftEstimate;
  /** Normalised correlation of the final alignment (1 = same shape). */
  correlation: number | null;
  /** Lag of every matched onset (frames) at its reference time. */
  windowLags: Array<{ atSeconds: number; lagFrames: number }>;
  discontinuities: Array<{ atSeconds: number; jumpFrames: number }>;
  /** The reference, resampled and shifted so index i corresponds to device frame i (device length). */
  alignedReference: Float32Array;
  comparison: AudioComparison;
  spectrum: SpectrumComparison;
  /** Onsets of the device and the aligned reference, matched within +/- 50 ms. */
  onsets: { device: number; reference: number; matched: number; meanAbsErrorMs: number | null; maxAbsErrorMs: number | null };
  /** Ratio the reference was resampled by (1 = not resampled). */
  resampleRatio: number;
}

/** Steps between onset lags larger than this are listed as discontinuities (ms). */
export const ONSET_STEP_MS = 12;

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
  return { lag: best, peak: bestV, normalized: normalizedAt(ref, dev, best) };
}

/** Pearson-free normalised correlation sum(r*d) / sqrt(sum r^2 * sum d^2) at one lag. */
function normalizedAt(r: Float32Array, d: Float32Array, lag: number, step = 1): number | null {
  let ea = 0, eb = 0, s = 0;
  const a = Math.max(0, -lag), b = Math.min(r.length, d.length - lag);
  for (let i = a; i < b; i += step) { const x = r[i]!, y = d[i + lag]!; ea += x * x; eb += y * y; s += x * y; }
  return ea > 1e-18 && eb > 1e-18 ? s / Math.sqrt(ea * eb) : null;
}

/** Best lag in [lo, hi] by direct search (decimated by `step`, then refined around the winner). */
function bestLagIn(r: Float32Array, d: Float32Array, lo: number, hi: number, step = 1): { lag: number; correlation: number | null } {
  const score = (lag: number, st: number) => {
    let s = 0;
    const a = Math.max(0, -lag), b = Math.min(r.length, d.length - lag);
    for (let i = a; i < b; i += st) s += r[i]! * d[i + lag]!;
    return s;
  };
  let best = lo, bestV = -Infinity;
  const coarse = Math.max(1, step);
  for (let lag = lo; lag <= hi; lag += coarse) { const v = score(lag, step); if (v > bestV) { bestV = v; best = lag; } }
  if (coarse > 1) {
    const c = best;
    bestV = -Infinity;
    for (let lag = Math.max(lo, c - coarse); lag <= Math.min(hi, c + coarse); lag++) { const v = score(lag, 1); if (v > bestV) { bestV = v; best = lag; } }
  }
  return { lag: best, correlation: normalizedAt(r, d, best) };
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
  const width = 2 * half;
  const cutoff = Math.min(1, ratio);
  // kernel table: PHASES fractional offsets (+1 guard row) x width taps, each row normalised to unit sum
  const PHASES = 512;
  const table = new Float64Array((PHASES + 1) * width);
  for (let p = 0; p <= PHASES; p++) {
    let sum = 0;
    for (let j = 0; j < width; j++) {
      const dd = p / PHASES + (half - 1 - j);
      const arg = Math.PI * dd * cutoff;
      const sinc = Math.abs(arg) < 1e-9 ? 1 : Math.sin(arg) / arg;
      const w = Math.abs(dd) >= half ? 0 : 0.5 + 0.5 * Math.cos((Math.PI * dd) / half);
      const v = sinc * w;
      table[p * width + j] = v; sum += v;
    }
    if (Math.abs(sum) > 1e-12) for (let j = 0; j < width; j++) table[p * width + j] = table[p * width + j]! / sum;
  }
  const last = input.length - 1;
  for (let i = 0; i < outLen; i++) {
    const x = i / ratio;
    const c = Math.floor(x);
    const ph = (x - c) * PHASES, p0 = Math.floor(ph), t = ph - p0;
    const row0 = p0 * width, row1 = row0 + width;
    const k0 = c - half + 1;
    let s = 0;
    if (k0 >= 0 && k0 + width - 1 <= last) {
      for (let j = 0; j < width; j++) s += input[k0 + j]! * (table[row0 + j]! + (table[row1 + j]! - table[row0 + j]!) * t);
    } else {
      for (let j = 0; j < width; j++) { const k = k0 + j; if (k >= 0 && k <= last) s += input[k]! * (table[row0 + j]! + (table[row1 + j]! - table[row0 + j]!) * t); }
    }
    out[i] = s;
  }
  return out;
}

/** Energy onsets (5 ms hops, a rise of `riseDb` over the preceding 10-20 ms above `floorDb`), as frames. */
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

/**
 * Align and compare a mono device capture with a mono reference of the same events. See the file header for
 * the steps. `maxPpm` bounds the time-scale search (default 1500 ppm).
 */
export function alignCapture(device: Float32Array, reference: Float32Array, sampleRate: number, opts: { maxLagMs?: number; maxPpm?: number } = {}): AlignResult {
  const dev = device, ref0 = reference;
  const maxLag = Math.round(((opts.maxLagMs ?? 500) * sampleRate) / 1000);
  const maxPpm = opts.maxPpm ?? 1500;
  const searchFrames = Math.round(20 * sampleRate);   // bounds the FFT size for long captures
  const devOnsets = detectOnsets(dev, sampleRate);

  /** Lag of `r` against the device (+ the per-onset lags that went into it). */
  const locate = (r: Float32Array): { lag: number; correlation: number | null; onsetLags: Array<{ atSeconds: number; lagFrames: number }> } => {
    const coarse = crossCorrelateBounded(r.subarray(0, searchFrames), dev.subarray(0, searchFrames + maxLag), maxLag);
    const onsetLags: Array<{ atSeconds: number; lagFrames: number }> = [];
    const slack = Math.round(0.06 * sampleRate);
    for (const o of detectOnsets(r, sampleRate)) {
      const expect = o + coarse.lag, allow = slack + Math.ceil(maxPpm * 1e-6 * o);
      let best: number | null = null;
      for (const d of devOnsets) if (Math.abs(d - expect) <= allow && (best === null || Math.abs(d - expect) < Math.abs(best - expect))) best = d;
      if (best !== null) onsetLags.push({ atSeconds: +(o / sampleRate).toFixed(4), lagFrames: best - o });
    }
    if (onsetLags.length < 2) return { lag: coarse.lag, correlation: coarse.normalized, onsetLags };
    const sorted = onsetLags.map((p) => p.lagFrames).sort((a, b) => a - b);
    const center = sorted[Math.floor(sorted.length / 2)]!;
    const radius = Math.round(0.005 * sampleRate);
    if (Math.abs(coarse.lag - center) <= radius) return { lag: coarse.lag, correlation: coarse.normalized, onsetLags };
    const fine = bestLagIn(r.subarray(0, searchFrames), dev.subarray(0, searchFrames + maxLag), Math.max(-maxLag, center - radius), Math.min(maxLag, center + radius), 2);
    return { lag: fine.lag, correlation: fine.correlation, onsetLags };
  };

  const first = locate(ref0);
  // time-scale search on (at most) the first 8 s, around the first lag
  const segment = ref0.subarray(0, Math.min(ref0.length, Math.round(8 * sampleRate)));
  const devSeg = dev.subarray(0, Math.min(dev.length, segment.length + maxLag));
  const r5 = Math.round(0.005 * sampleRate);
  const corrAt = (ppm: number): { lag: number; c: number } => {
    const rr = ppm === 0 ? segment : resampleWindowedSinc(segment, 1 / (1 + ppm / 1e6), 16);
    const b = bestLagIn(rr, devSeg, first.lag - r5, first.lag + r5, 4);
    return { lag: b.lag, c: b.correlation ?? -1 };
  };
  const base = corrAt(0);
  let bestPpm = 0, bestC = base.c;
  const GRID = 150;
  for (let p = -maxPpm; p <= maxPpm; p += GRID) {
    if (p === 0) continue;
    const v = corrAt(p).c;
    if (v > bestC) { bestC = v; bestPpm = p; }
  }
  {
    // golden section in [best - GRID, best + GRID] (also around 0: the best may lie between grid points)
    let a = bestPpm - GRID, b = bestPpm + GRID;
    const phi = (Math.sqrt(5) - 1) / 2;
    let x1 = b - phi * (b - a), x2 = a + phi * (b - a), f1 = corrAt(x1).c, f2 = corrAt(x2).c;
    for (let it = 0; it < 12; it++) {
      if (f1 > f2) { b = x2; x2 = x1; f2 = f1; x1 = b - phi * (b - a); f1 = corrAt(x1).c; }
      else { a = x1; x1 = x2; f1 = f2; x2 = a + phi * (b - a); f2 = corrAt(x2).c; }
    }
    const xm = f1 > f2 ? x1 : x2, fm = Math.max(f1, f2);
    if (fm >= bestC) { bestPpm = xm; bestC = fm; }
  }
  // a ratio must beat 1:1 clearly to be believed (0.005 of correlation)
  const scaled = bestPpm !== 0 && bestC > base.c + 0.005;
  let ref = ref0, ratio = 1, lag = first.lag, correlation = first.correlation;
  if (scaled) {
    ratio = 1 / (1 + bestPpm / 1e6);
    ref = resampleWindowedSinc(ref0, ratio, 32);
    const second = locate(ref);
    lag = second.lag; correlation = second.correlation;
  }
  const windowLags = first.onsetLags;
  const onsetDrift = driftFromLags(windowLags, sampleRate, 'device-vs-reference', { discontinuityFrames: Math.round(ONSET_STEP_MS * sampleRate / 1000) });
  const seconds = segment.length / sampleRate;
  const drift: DriftEstimate = {
    kind: 'device-vs-reference', ppm: scaled ? +bestPpm.toFixed(1) : null, effectiveRate: scaled ? +(sampleRate * (1 + bestPpm / 1e6)).toFixed(2) : null,
    windowSeconds: +seconds.toFixed(3), confidence: !scaled ? 'none' : seconds >= USABLE_SECONDS ? 'usable' : 'low',
    discontinuities: onsetDrift.discontinuities,
    meaning: `Content time scale of the device against the reference: the resampling (ppm, positive = device fast) that maximises the aligned correlation over the first ${seconds.toFixed(1)} s (correlation ${base.c.toFixed(4)} at 1:1, ${bestC.toFixed(4)} at the best ratio). It reflects the device crystal as seen after any host resampling. Onset-lag slope (MIDI-timing, not the device clock): ${onsetDrift.ppm ?? 'n/a'} ppm.`,
    residualFrames: onsetDrift.residualFrames,
  };

  const aligned = new Float32Array(dev.length);
  for (let i = 0; i < dev.length; i++) { const k = i - lag; if (k >= 0 && k < ref.length) aligned[i] = ref[k]!; }
  const comparison = compareAudio(dev, aligned, { maxLagFrames: 4, matchGain: true });
  // spectra after level matching: the level difference is reported once, as gainDb
  const levelGain = Math.pow(10, comparison.gainDb / 20);
  const leveled = levelGain !== 1 ? aligned.map((v) => v * levelGain) : aligned;
  const spectrum = compareSpectra(dev, leveled, sampleRate);
  const or = detectOnsets(aligned, sampleRate);
  const tol = Math.round(0.05 * sampleRate);
  const errs: number[] = [];
  for (const o of or) {
    let best: number | null = null;
    for (const d of devOnsets) if (Math.abs(d - o) <= tol && (best === null || Math.abs(d - o) < Math.abs(best - o))) best = d;
    if (best !== null) errs.push(((best - o) * 1000) / sampleRate);
  }
  const absErr = errs.map(Math.abs);
  return {
    lagFrames: lag, gainDb: +comparison.gainDb.toFixed(2), driftPpm: drift.ppm, drift, correlation: correlation === null ? null : +correlation.toFixed(4),
    windowLags, discontinuities: onsetDrift.discontinuities, alignedReference: aligned, comparison, spectrum,
    onsets: { device: devOnsets.length, reference: or.length, matched: errs.length, meanAbsErrorMs: absErr.length ? +(absErr.reduce((a, b) => a + b, 0) / absErr.length).toFixed(2) : null, maxAbsErrorMs: absErr.length ? +Math.max(...absErr).toFixed(2) : null },
    resampleRatio: ratio,
  };
}

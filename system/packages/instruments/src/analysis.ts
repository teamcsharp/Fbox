/**
 * Offline audio analysis (pure, deterministic): level statistics, spectrum (own radix-2 FFT),
 * fundamental estimate, onset detection and golden-file comparison.
 */

/** Two equally long float channels (nominal full scale ±1) at `sampleRate` Hz. */
export interface StereoBuffer {
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
}

/** In-place iterative radix-2 FFT. Length must be a power of two. */
export function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  if (n === 0 || (n & (n - 1)) !== 0 || im.length !== n) throw new Error(`fft length must be a power of two (got ${n})`);
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i]!; re[i] = re[j]!; re[j] = tr;
      const ti = im[i]!; im[i] = im[j]!; im[j] = ti;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len, wr = Math.cos(ang), wi = Math.sin(ang), half = len >> 1;
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < half; k++) {
        const a = i + k, b = a + half;
        const xr = re[b]! * cr - im[b]! * ci, xi = re[b]! * ci + im[b]! * cr;
        re[b] = re[a]! - xr; im[b] = im[a]! - xi;
        re[a] = re[a]! + xr; im[a] = im[a]! + xi;
        const nr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = nr;
      }
    }
  }
}

/** Magnitude spectrum produced by `spectrum()`. */
export interface Spectrum {
  /** Magnitude per bin 0..size/2, normalised so a full-scale sine reads about 1. */
  magnitude: Float64Array;
  /** Bin width in Hz (sampleRate / size); bin k is centred on k * binHz. */
  binHz: number;
  /** FFT length in samples (power of two). */
  size: number;
}

/** Hann-windowed magnitude spectrum of `size` samples starting at `offset` (zero-padded past the end). */
export function spectrum(signal: ArrayLike<number>, sampleRate: number, size = 4096, offset = 0): Spectrum {
  const re = new Float64Array(size), im = new Float64Array(size);
  for (let i = 0; i < size; i++) {
    const x = signal[offset + i] ?? 0;
    re[i] = x * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size));
  }
  fft(re, im);
  const magnitude = new Float64Array(size / 2 + 1);
  for (let i = 0; i <= size / 2; i++) magnitude[i] = (Math.hypot(re[i]!, im[i]!) * 4) / size;
  return { magnitude, binHz: sampleRate / size, size };
}

/** Frequency of the strongest spectral peak, refined by parabolic interpolation. */
export function spectralPeak(spec: Spectrum, minHz = 0, maxHz = Infinity): { hz: number; bin: number; magnitude: number } {
  const lo = Math.max(1, Math.ceil(minHz / spec.binHz)), hi = Math.min(spec.magnitude.length - 2, Math.floor(maxHz / spec.binHz));
  let best = lo;
  for (let i = lo; i <= hi; i++) if (spec.magnitude[i]! > spec.magnitude[best]!) best = i;
  const a = spec.magnitude[best - 1] ?? 0, b = spec.magnitude[best]!, c = spec.magnitude[best + 1] ?? 0;
  const denom = a - 2 * b + c;
  const shift = denom !== 0 ? (0.5 * (a - c)) / denom : 0;
  return { hz: (best + shift) * spec.binHz, bin: best, magnitude: b };
}

/** Sum of magnitudes in [fromHz, toHz) as energy (sum of squares). */
export function bandEnergy(spec: Spectrum, fromHz: number, toHz: number): number {
  let e = 0;
  const lo = Math.max(0, Math.floor(fromHz / spec.binHz)), hi = Math.min(spec.magnitude.length, Math.ceil(toHz / spec.binHz));
  for (let i = lo; i < hi; i++) e += spec.magnitude[i]! * spec.magnitude[i]!;
  return e;
}

/**
 * Fundamental frequency by normalised difference function (YIN without the probabilistic steps) over
 * `window` samples at `offset`. Returns null when no clear period is found.
 */
export function estimateFundamental(signal: ArrayLike<number>, sampleRate: number, opts: { offset?: number; window?: number; minHz?: number; maxHz?: number } = {}): number | null {
  const minHz = opts.minHz ?? 25, maxHz = opts.maxHz ?? 4000;
  const maxLag = Math.floor(sampleRate / minHz), minLag = Math.max(2, Math.floor(sampleRate / maxHz));
  const offset = opts.offset ?? 0;
  const window = Math.min(opts.window ?? 4096, signal.length - offset - maxLag);
  if (window < 64) return null;
  const d = new Float64Array(maxLag + 1);
  for (let lag = 1; lag <= maxLag; lag++) {
    let s = 0;
    for (let i = 0; i < window; i++) {
      const diff = (signal[offset + i] as number) - (signal[offset + i + lag] as number);
      s += diff * diff;
    }
    d[lag] = s;
  }
  // cumulative mean normalised difference
  let running = 0;
  const cmnd = new Float64Array(maxLag + 1);
  cmnd[0] = 1;
  for (let lag = 1; lag <= maxLag; lag++) {
    running += d[lag]!;
    cmnd[lag] = running > 0 ? (d[lag]! * lag) / running : 1;
  }
  let pick = -1;
  for (let lag = minLag; lag < maxLag; lag++) {
    if (cmnd[lag]! < 0.15) {
      while (lag + 1 < maxLag && cmnd[lag + 1]! < cmnd[lag]!) lag++;
      pick = lag;
      break;
    }
  }
  if (pick < 0) return null;
  const a = cmnd[pick - 1]!, b = cmnd[pick]!, c = cmnd[pick + 1]!;
  const denom = a - 2 * b + c;
  const shift = denom !== 0 ? (0.5 * (a - c)) / denom : 0;
  return sampleRate / (pick + shift);
}

/**
 * Onset times in seconds (amplitude onsets). A peak envelope over a sliding window (default ~23 ms, long
 * enough to span a period of a low bass note) is compared with its value one window earlier; an onset is
 * where it rises by `ratio`. Resolution is `hop` frames.
 */
export function detectOnsets(signal: ArrayLike<number>, sampleRate: number, opts: { hop?: number; window?: number; ratio?: number; floor?: number; minGap?: number } = {}): number[] {
  const hop = opts.hop ?? 64, ratio = opts.ratio ?? 1.8, minGap = opts.minGap ?? 0.04;
  const span = Math.max(1, Math.round((opts.window ?? 1024) / hop));
  const frames = Math.floor(signal.length / hop);
  const hopPeak = new Float64Array(frames);
  let peak = 0;
  for (let f = 0; f < frames; f++) {
    let m = 0;
    for (let i = 0; i < hop; i++) { const x = Math.abs(signal[f * hop + i] as number); if (x > m) m = x; }
    hopPeak[f] = m;
    if (m > peak) peak = m;
  }
  const env = new Float64Array(frames);
  for (let f = 0; f < frames; f++) {
    let m = 0;
    for (let k = Math.max(0, f - span + 1); k <= f; k++) if (hopPeak[k]! > m) m = hopPeak[k]!;
    env[f] = m;
  }
  const floor = opts.floor ?? Math.max(1e-4, peak * 0.05);
  const onsets: number[] = [];
  let last = -Infinity;
  for (let f = 0; f < frames; f++) {
    const before = f - span >= 0 ? env[f - span]! : 0;
    const t = (f * hop) / sampleRate;
    if (env[f]! > floor && env[f]! > before * ratio && hopPeak[f]! >= env[f]! && t - last >= minGap) {
      onsets.push(t);
      last = t;
    }
  }
  return onsets;
}

/** Result of `analyzeAudio()`. Levels are linear full-scale values; `*Db` fields are dBFS rounded to 0.1 dB (-Infinity for silence). */
export interface AudioAnalysis {
  frames: number;
  seconds: number;
  /** Largest absolute sample over both channels. */
  peak: number;
  peakDb: number;
  /** RMS over both channels. */
  rms: number;
  rmsDb: number;
  /** Mean sample value over both channels. */
  dcOffset: number;
  /** Samples at or beyond full scale (|x| >= 1). */
  clipping: number;
  /** Strongest spectral component of the loudest 4096-sample window (Hz). */
  spectralPeakHz: number;
  /** Estimated fundamental (Hz) or null when not periodic. */
  fundamentalHz: number | null;
  /** Onset times in seconds (see `detectOnsets`), rounded to 0.1 ms. */
  onsets: number[];
  /** Peak below 1e-6 (about -120 dBFS); spectral fields are then 0 / null / empty. */
  silent: boolean;
}

const db = (x: number): number => (x > 0 ? Math.round(200 * Math.log10(x)) / 10 : -Infinity);

/** One-stop analysis of a stereo render (statistics over both channels; pitch/onsets on the mono sum). */
export function analyzeAudio(buf: StereoBuffer): AudioAnalysis {
  const { left, right, sampleRate } = buf;
  const frames = left.length;
  let peak = 0, sum = 0, dc = 0, clipping = 0;
  const mono = new Float32Array(frames);
  for (let i = 0; i < frames; i++) {
    const l = left[i]!, r = right[i]!;
    const al = Math.abs(l), ar = Math.abs(r);
    if (al > peak) peak = al;
    if (ar > peak) peak = ar;
    if (al >= 1) clipping++;
    if (ar >= 1) clipping++;
    sum += l * l + r * r;
    dc += l + r;
    mono[i] = (l + r) * 0.5;
  }
  const rms = frames ? Math.sqrt(sum / (2 * frames)) : 0;
  // loudest window for the spectral measurements
  const size = 4096;
  let bestAt = 0, bestE = -1;
  for (let at = 0; at + size <= frames; at += size / 2) {
    let e = 0;
    for (let i = 0; i < size; i += 4) e += mono[at + i]! * mono[at + i]!;
    if (e > bestE) { bestE = e; bestAt = at; }
  }
  const silent = peak < 1e-6;
  const spec = spectrum(mono, sampleRate, size, bestAt);
  return {
    frames, seconds: frames / sampleRate,
    peak, peakDb: db(peak), rms, rmsDb: db(rms), dcOffset: frames ? dc / (2 * frames) : 0, clipping,
    spectralPeakHz: silent ? 0 : Math.round(spectralPeak(spec, 15).hz * 100) / 100,
    fundamentalHz: silent ? null : roundOrNull(estimateFundamental(mono, sampleRate, { offset: bestAt })),
    onsets: silent ? [] : detectOnsets(mono, sampleRate).map((t) => Math.round(t * 10000) / 10000),
    silent,
  };
}
function roundOrNull(x: number | null): number | null {
  return x === null ? null : Math.round(x * 100) / 100;
}

/** Pass/fail limits for `compareAudio()`; omitted fields take the defaults below. */
export interface CompareTolerances {
  /** Largest allowed absolute sample difference (default 1e-4, about -80 dBFS). */
  maxAbs?: number;
  /** Largest allowed RMS of the difference (default 1e-5). */
  rms?: number;
  /** Allowed difference in length, frames (default 0). */
  lengthFrames?: number;
}

/** Outcome of `compareAudio()`. Differences are measured over the common length of both renders. */
export interface CompareResult {
  /** Within all tolerances (and equal sample rates). */
  equal: boolean;
  /** Which tolerances failed. */
  failed: string[];
  maxAbsDiff: number;
  /** Position of the largest difference. */
  maxAbsAt: { frame: number; seconds: number; channel: 'L' | 'R' } | null;
  rmsDiff: number;
  rmsDiffDb: number;
  /** a.length - b.length, in frames. */
  lengthDiff: number;
  /** Bit-exact, same length and same sample rate. */
  identical: boolean;
  tolerances: Required<CompareTolerances>;
}

/** Compare a render against a golden reference. Deterministic renders should be `identical`. */
export function compareAudio(a: StereoBuffer, b: StereoBuffer, tolerances: CompareTolerances = {}): CompareResult {
  const tol = { maxAbs: tolerances.maxAbs ?? 1e-4, rms: tolerances.rms ?? 1e-5, lengthFrames: tolerances.lengthFrames ?? 0 };
  const failed: string[] = [];
  if (a.sampleRate !== b.sampleRate) failed.push(`sampleRate (${a.sampleRate} vs ${b.sampleRate})`);
  const n = Math.min(a.left.length, b.left.length);
  let maxAbs = 0, at = -1, ch: 'L' | 'R' = 'L', sum = 0, identical = true;
  for (let i = 0; i < n; i++) {
    const dl = a.left[i]! - b.left[i]!, dr = a.right[i]! - b.right[i]!;
    if (dl !== 0 || dr !== 0) identical = false;
    const al = Math.abs(dl), ar = Math.abs(dr);
    if (al > maxAbs) { maxAbs = al; at = i; ch = 'L'; }
    if (ar > maxAbs) { maxAbs = ar; at = i; ch = 'R'; }
    sum += dl * dl + dr * dr;
  }
  const rmsDiff = n ? Math.sqrt(sum / (2 * n)) : 0;
  const lengthDiff = a.left.length - b.left.length;
  if (!(maxAbs <= tol.maxAbs)) failed.push(`maxAbs (${maxAbs.toExponential(3)} > ${tol.maxAbs})`);
  if (!(rmsDiff <= tol.rms)) failed.push(`rms (${rmsDiff.toExponential(3)} > ${tol.rms})`);
  if (Math.abs(lengthDiff) > tol.lengthFrames) failed.push(`length (${a.left.length} vs ${b.left.length} frames)`);
  return {
    equal: failed.length === 0, failed, maxAbsDiff: maxAbs,
    maxAbsAt: at >= 0 ? { frame: at, seconds: at / a.sampleRate, channel: ch } : null,
    rmsDiff, rmsDiffDb: db(rmsDiff), lengthDiff, identical: identical && lengthDiff === 0 && a.sampleRate === b.sampleRate, tolerances: tol,
  };
}

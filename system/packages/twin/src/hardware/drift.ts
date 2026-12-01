/**
 * Clock drift estimators, each labelled with what it actually measures:
 *
 *   context-vs-wall      frames delivered by the AudioContext against performance.now(): the HOST audio clock
 *                        against the system clock. NOT the FM-1's clock.
 *   device-vs-reference  slope of the lag between a device capture and a reference render of the same events:
 *                        the only one that can reflect the FM-1 crystal (~44,117.6 Hz against a nominal
 *                        44,100 = about +400 ppm; fm1_open app/board/fm1_audio.h:19, fm1-dev wiki
 *                        Audio-Output.md), and only as seen after any host resampling.
 *   midi-vs-audio        slope of (audio onset frame - frame predicted from the MIDI send time).
 *
 * A usable figure needs a window of at least USABLE_SECONDS. A step between adjacent lags that departs from
 * the median slope by more than DISCONTINUITY_FRAMES is a discontinuity (dropped/inserted samples), reported
 * separately and removed before the slope is fitted — it is not drift.
 */

/** Which clocks a drift figure compares. */
export type DriftKind = 'context-vs-wall' | 'device-vs-reference' | 'midi-vs-audio';
/** One drift estimate. */
export interface DriftEstimate {
  kind: DriftKind;
  /** Parts per million; positive = the measured clock runs fast. Null when it could not be estimated. */
  ppm: number | null;
  /** nominal * (1 + ppm / 1e6). */
  effectiveRate: number | null;
  windowSeconds: number;
  confidence: 'none' | 'low' | 'usable';
  discontinuities: Array<{ atSeconds: number; jumpFrames: number }>;
  meaning: string;
  /** RMS distance (frames) of the observations from the fitted line, after removing discontinuities. */
  residualFrames?: number;
}

/** Seconds of observation needed for a `usable` figure. */
export const USABLE_SECONDS = 30;
/** Steps larger than this (after removing the median slope) are discontinuities. */
export const DISCONTINUITY_FRAMES = 8;

const MEANING: Record<DriftKind, string> = {
  'context-vs-wall': 'Host audio clock (frames the AudioContext delivered) against performance.now(). This is NOT the device clock: with a USB audio input the OS resamples or slaves to its own clock.',
  'device-vs-reference': 'Device capture against a reference render of the same events: positive = the device content runs faster than nominal. Reflects the device crystal only as seen after any host resampling, and only for content the device times itself (its own sequencer, long tones): onsets of notes triggered by host MIDI follow the host\'s MIDI timing, not the device clock.',
  'midi-vs-audio': 'Audio onsets against MIDI send times: positive = audio arrives progressively earlier than predicted from the MIDI clock.',
};

function fitLine(xs: readonly number[], ys: readonly number[]): { slope: number; intercept: number } | null {
  const n = xs.length;
  if (n < 2) return null;
  let sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (let i = 0; i < n; i++) { sx += xs[i]!; sy += ys[i]!; sxx += xs[i]! * xs[i]!; sxy += xs[i]! * ys[i]!; }
  const d = n * sxx - sx * sx;
  if (!(Math.abs(d) > 1e-12)) return null;
  const slope = (n * sxy - sx * sy) / d;
  return { slope, intercept: (sy - slope * sx) / n };
}

function confidenceOf(span: number, points: number): DriftEstimate['confidence'] {
  if (points < 3 || span < 1) return 'none';
  return span >= USABLE_SECONDS ? 'usable' : 'low';
}

/** `context-vs-wall`: feed (performance.now(), total frames delivered) anchors as they arrive. */
export class ClockDriftEstimator {
  private readonly nominal: number;
  private readonly t: number[] = [];
  private readonly f: number[] = [];
  /** Keep at most this many anchors (oldest dropped); the slope uses all kept ones. */
  static readonly MAX_POINTS = 20_000;
  constructor(nominalRate: number) { this.nominal = nominalRate; }
  /** Add one anchor. */
  push(nowMs: number, totalFrames: number): void {
    if (this.t.length >= ClockDriftEstimator.MAX_POINTS) { this.t.shift(); this.f.shift(); }
    this.t.push(nowMs / 1000); this.f.push(totalFrames);
  }
  /** Current estimate. */
  estimate(): DriftEstimate {
    const span = this.t.length ? this.t[this.t.length - 1]! - this.t[0]! : 0;
    const t0 = this.t[0] ?? 0, f0 = this.f[0] ?? 0;
    const line = fitLine(this.t.map((x) => x - t0), this.f.map((y) => y - f0));
    const conf = confidenceOf(span, this.t.length);
    const rate = line && conf !== 'none' ? line.slope : null;
    const ppm = rate !== null ? (rate / this.nominal - 1) * 1e6 : null;
    return { kind: 'context-vs-wall', ppm: ppm === null ? null : +ppm.toFixed(1), effectiveRate: rate === null ? null : +rate.toFixed(2), windowSeconds: +span.toFixed(3), confidence: conf, discontinuities: [], meaning: MEANING['context-vs-wall'] };
  }
}

/**
 * Drift from a series of lags (frames by which the measured stream is late, at `atSeconds` of the reference).
 * Discontinuities are detected against the median slope and removed before fitting.
 */
export function driftFromLags(lags: ReadonlyArray<{ atSeconds: number; lagFrames: number }>, sampleRate: number, kind: Exclude<DriftKind, 'context-vs-wall'>, opts: { discontinuityFrames?: number } = {}): DriftEstimate {
  const stepLimit = opts.discontinuityFrames ?? DISCONTINUITY_FRAMES;
  const pts = [...lags].filter((p) => Number.isFinite(p.atSeconds) && Number.isFinite(p.lagFrames)).sort((a, b) => a.atSeconds - b.atSeconds);
  const span = pts.length ? pts[pts.length - 1]!.atSeconds - pts[0]!.atSeconds : 0;
  const discontinuities: DriftEstimate['discontinuities'] = [];
  if (pts.length < 3) return { kind, ppm: null, effectiveRate: null, windowSeconds: +span.toFixed(3), confidence: 'none', discontinuities, meaning: MEANING[kind] };
  const rates: number[] = [];
  for (let i = 1; i < pts.length; i++) {
    const dt = pts[i]!.atSeconds - pts[i - 1]!.atSeconds;
    if (dt > 0) rates.push((pts[i]!.lagFrames - pts[i - 1]!.lagFrames) / dt);
  }
  const sorted = [...rates].sort((a, b) => a - b);
  const median = sorted.length ? sorted[Math.floor(sorted.length / 2)]! : 0;
  const corrected: number[] = [pts[0]!.lagFrames];
  let offset = 0;
  for (let i = 1; i < pts.length; i++) {
    const dt = pts[i]!.atSeconds - pts[i - 1]!.atSeconds;
    const step = pts[i]!.lagFrames - pts[i - 1]!.lagFrames;
    const excess = step - median * dt;
    if (Math.abs(excess) > stepLimit) {
      discontinuities.push({ atSeconds: +pts[i]!.atSeconds.toFixed(3), jumpFrames: Math.round(excess) });
      offset += excess;
    }
    corrected.push(pts[i]!.lagFrames - offset);
  }
  const line = fitLine(pts.map((p) => p.atSeconds), corrected);
  const conf = confidenceOf(span, pts.length);
  if (!line || conf === 'none') return { kind, ppm: null, effectiveRate: null, windowSeconds: +span.toFixed(3), confidence: 'none', discontinuities, meaning: MEANING[kind] };
  // lag shrinking over time = the measured stream gets ahead = its clock is fast
  const ppm = (-line.slope / sampleRate) * 1e6;
  let ss = 0;
  for (let i = 0; i < pts.length; i++) { const d = corrected[i]! - (line.slope * pts[i]!.atSeconds + line.intercept); ss += d * d; }
  return { kind, ppm: +ppm.toFixed(1), effectiveRate: +(sampleRate * (1 + ppm / 1e6)).toFixed(2), windowSeconds: +span.toFixed(3), confidence: conf, discontinuities, meaning: MEANING[kind], residualFrames: +Math.sqrt(ss / pts.length).toFixed(2) };
}

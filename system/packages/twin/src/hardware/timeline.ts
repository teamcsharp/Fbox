/**
 * MIDI time -> capture frame. The capture path records anchors `(performance.now() at drain, total frames
 * written so far)`; a least-squares line through them maps any MIDI timestamp on the same clock to the
 * capture frame being written at that moment. The residual says how far individual anchors sit from the
 * line (drain-timer jitter + audio-thread burstiness), i.e. how precise a mapped time can be.
 */

/** A fitted line frame = framesPerMs * timeMs + offsetFrames, with its residuals. */
export interface TimelineFit { framesPerMs: number; offsetFrames: number; residualMsRms: number; residualMsMax: number; points: number }

/** Fit anchors; null with fewer than two distinct times. */
export function fitTimeline(anchors: ReadonlyArray<{ timeMs: number; frame: number }>): TimelineFit | null {
  const pts = anchors.filter((a) => Number.isFinite(a.timeMs) && Number.isFinite(a.frame));
  const n = pts.length;
  if (n < 2) return null;
  const t0 = pts[0]!.timeMs;
  let sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (const p of pts) { const x = p.timeMs - t0; sx += x; sy += p.frame; sxx += x * x; sxy += x * p.frame; }
  const d = n * sxx - sx * sx;
  if (!(d > 1e-9)) return null;
  const slope = (n * sxy - sx * sy) / d;
  if (!(slope > 0)) return null;
  const icept = (sy - slope * sx) / n;           // frame at t0
  let ss = 0, max = 0;
  for (const p of pts) {
    const resMs = (p.frame - (slope * (p.timeMs - t0) + icept)) / slope;
    ss += resMs * resMs;
    if (Math.abs(resMs) > max) max = Math.abs(resMs);
  }
  return { framesPerMs: slope, offsetFrames: icept - slope * t0, residualMsRms: +Math.sqrt(ss / n).toFixed(3), residualMsMax: +max.toFixed(3), points: n };
}

/** Capture frame at a time on the anchors' clock (may be fractional or negative). */
export function frameAt(fit: TimelineFit, timeMs: number): number {
  return fit.framesPerMs * timeMs + fit.offsetFrames;
}

/** Inverse of frameAt. */
export function timeAtFrame(fit: TimelineFit, frame: number): number {
  return (frame - fit.offsetFrames) / fit.framesPerMs;
}

/**
 * Health indicators of a finished capture: levels, DC, clipping runs, digital silence, dropouts, identical
 * channels and whether the samples sit on a 16-bit grid. Indicators, not proofs: every note says what a
 * value can and cannot mean.
 */
import { CLIP_THRESHOLD, analyzeAudio, type AudioAnalysis } from '../audio.ts';

/** Result of analyzeHealth. */
export interface CaptureHealth {
  analysis: AudioAnalysis;
  dcOffset: [number, number];
  peak: [number, number];
  rms: [number, number];
  /** Runs of >= 3 consecutive samples at CLIP_THRESHOLD, both channels together. */
  clipRuns: number;
  /** Every sample exactly 0: the stream is open but mute. */
  digitalSilence: boolean;
  /** Runs of exact zeros (both channels) of >= 64 frames that cut a loud signal off abruptly; first 32. */
  dropouts: Array<{ atFrame: number; frames: number }>;
  channelsIdentical: boolean;
  /** Every sample * 32768 is an integer: an indicator (never proof) of an untouched 16-bit stream. */
  sixteenBitGrid: boolean;
  notes: string[];
}

/** Zero runs at least this long inside a signal are listed as dropouts. */
export const DROPOUT_MIN_FRAMES = 64;

/** Level (max |sample|) next to a zero run that makes it an abrupt cut rather than a decay: -40 dBFS. */
export const EDGE_LEVEL = 0.01;
function edgeLevel(l: Float32Array, r: Float32Array | null, from: number, to: number): number {
  let m = 0;
  for (let i = Math.max(0, from); i < Math.min(l.length, to); i++) { const a = Math.abs(l[i]!), b = r ? Math.abs(r[i]!) : 0; if (a > m) m = a; if (b > m) m = b; }
  return m;
}

function channelStats(x: Float32Array): { dc: number; peak: number; rms: number; clipRuns: number } {
  let sum = 0, sq = 0, peak = 0, run = 0, runs = 0;
  for (let i = 0; i < x.length; i++) {
    const v = x[i]!, a = v < 0 ? -v : v;
    sum += v; sq += v * v;
    if (a > peak) peak = a;
    if (a >= CLIP_THRESHOLD) { run++; if (run === 3) runs++; } else run = 0;
  }
  const n = Math.max(1, x.length);
  return { dc: sum / n, peak, rms: Math.sqrt(sq / n), clipRuns: runs };
}

/** Analyse a finished capture (`r` null for mono). */
export function analyzeHealth(l: Float32Array, r: Float32Array | null, sampleRate: number): CaptureHealth {
  const analysis = analyzeAudio(l, r, sampleRate);
  const a = channelStats(l), b = r ? channelStats(r) : a;
  const n = l.length;
  // dropouts: zero runs (both channels) between non-zero samples
  const dropouts: Array<{ atFrame: number; frames: number }> = [];
  let seenSignal = false, zeroStart = -1, dropoutCount = 0;
  let identical = !!r, grid = true;
  for (let i = 0; i < n; i++) {
    const x = l[i]!, y = r ? r[i]! : x;
    if (r && x !== y) identical = false;
    if (grid) { const sx = x * 32768, sy = y * 32768; if (sx !== Math.round(sx) || sy !== Math.round(sy)) grid = false; }
    const zero = x === 0 && y === 0;
    if (zero) { if (zeroStart < 0) zeroStart = i; }
    else {
      // a dropout cuts a signal off abruptly: loud right before the zeros and right after them (a note that
      // decays to exact zero, or a firmware gating its output between notes, is not a dropout)
      if (zeroStart >= 0 && seenSignal && i - zeroStart >= DROPOUT_MIN_FRAMES && edgeLevel(l, r, zeroStart - 32, zeroStart) > EDGE_LEVEL && edgeLevel(l, r, i, i + 32) > EDGE_LEVEL) {
        dropoutCount++;
        if (dropouts.length < 32) dropouts.push({ atFrame: zeroStart, frames: i - zeroStart });
      }
      zeroStart = -1;
      seenSignal = true;
    }
  }
  const notes: string[] = [];
  const digitalSilence = analysis.silent;
  if (n === 0) notes.push('Nothing was captured.');
  if (digitalSilence && n > 0) notes.push('Every sample is exactly 0: the stream was open but carried no signal (muted device, wrong input, or a firmware that sends silence).');
  if (Math.abs(a.dc) > 0.01 || Math.abs(b.dc) > 0.01) notes.push(`DC offset ${a.dc.toFixed(4)} / ${b.dc.toFixed(4)} (full scale = 1).`);
  if (a.clipRuns + (r ? b.clipRuns : 0) > 0) notes.push(`${a.clipRuns + (r ? b.clipRuns : 0)} clipped run(s) of >= 3 samples at full scale.`);
  if (dropoutCount) notes.push(`${dropoutCount} run(s) of exact digital zeros of >= ${DROPOUT_MIN_FRAMES} frames inside the signal: possible dropped USB packets (or a firmware that gates its output).`);
  if (identical && !digitalSilence) notes.push('Left and right are sample-identical (mono source or a mono path).');
  if (n > 0 && !digitalSilence) notes.push(grid ? 'Samples sit on a 16-bit grid: an indicator, not proof, that the 16-bit stream reached the app unprocessed.' : 'Samples are not on a 16-bit grid: the OS or browser resampled, mixed or processed the stream (or the device sends more than 16 bits).');
  return {
    analysis, dcOffset: [a.dc, b.dc], peak: [a.peak, b.peak], rms: [a.rms, b.rms],
    clipRuns: a.clipRuns + (r ? b.clipRuns : 0), digitalSilence, dropouts, channelsIdentical: identical, sixteenBitGrid: n > 0 && !digitalSilence && grid, notes,
  };
}

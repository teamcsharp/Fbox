/**
 * Fixed-point easing — the single definition shared by the editor preview, the emulator and the
 * firmware runtime (`fm1box_ease_q15` in native/fm1box_flow.c is a transliteration of `easeQ15`).
 *
 * Everything is unsigned Q15 (0 .. 32768 = 0.0 .. 1.0) and every intermediate product fits in an
 * unsigned 32-bit integer, so a C port needs no 64-bit maths, no division by a variable (other than
 * the one in `timeToQ15`) and no floating point. Right shifts are only ever applied to non-negative
 * values, so the result does not depend on how a compiler shifts negative numbers.
 */
import type { Easing } from '@fm1box/project-model';

export const Q15_ONE = 32768;
export const Q15_HALF = 16384;

/** Order is the numeric easing id stored in the generated C tables. Keep in sync with fm1box_flow.h. */
export const EASING_IDS: readonly Easing[] = ['linear', 'easeIn', 'easeOut', 'easeInOut', 'step', 'bounce'];

/** Longest motion the fixed-point time conversion supports without overflowing 32 bits. */
export const MAX_MOTION_MS = 60000;
/** Track values are stored as int16 on the device. */
export const TRACK_VALUE_MIN = -32768;
export const TRACK_VALUE_MAX = 32767;

/* easeOutBounce constants in Q15 (thresholds t = 1/2.75, 2/2.75, 2.5/2.75; centres 1.5/2.75, 2.25/2.75, 2.625/2.75) */
const B_T1 = 11916;
const B_T2 = 23831;
const B_T3 = 29789;
const B_C2 = 17873;
const B_C3 = 26810;
const B_C4 = 31279;
const B_O2 = 24576; // 0.75
const B_O3 = 30720; // 0.9375
const B_O4 = 32256; // 0.984375

/** 7.5625 * d * d in Q15, with d given in Q15 (d may be negative; its square is not). */
function bounceSq(d: number): number {
  const sq = (d * d) >>> 15; // d*d <= 2^30
  return (sq * 121) >>> 4; // 7.5625 = 121/16
}

/**
 * Eased progress for linear progress `u` (Q15). Input is clamped; every easing returns exactly 0 at
 * u <= 0 and exactly 32768 at u >= 32768.
 *
 *   linear     u
 *   easeIn     u^2
 *   easeOut    1 - (1-u)^2
 *   easeInOut  2u^2 for u < 0.5, else 1 - 2(1-u)^2
 *   step       0 until the end of the segment, then 1 (hold)
 *   bounce     easeOutBounce (four parabolas)
 */
export function easeQ15(easing: Easing, u: number): number {
  if (!(u > 0)) return 0;
  if (u >= Q15_ONE) return Q15_ONE;
  u = Math.floor(u);
  switch (easing) {
    case 'linear':
      return u;
    case 'easeIn':
      return (u * u) >>> 15;
    case 'easeOut': {
      const r = Q15_ONE - u;
      return Q15_ONE - ((r * r) >>> 15);
    }
    case 'easeInOut': {
      if (u < Q15_HALF) return (u * u) >>> 14;
      const r = Q15_ONE - u;
      return Q15_ONE - ((r * r) >>> 14);
    }
    case 'step':
      return 0;
    case 'bounce': {
      let v: number;
      if (u < B_T1) v = bounceSq(u);
      else if (u < B_T2) v = bounceSq(u - B_C2) + B_O2;
      else if (u < B_T3) v = bounceSq(u - B_C3) + B_O3;
      else v = bounceSq(u - B_C4) + B_O4;
      return v > Q15_ONE ? Q15_ONE : v;
    }
    default:
      return u;
  }
}

/** Linear progress in Q15 for `elapsed` of `duration` (both in ms, duration <= MAX_MOTION_MS). */
export function timeToQ15(elapsedMs: number, durationMs: number): number {
  if (!(durationMs > 0) || elapsedMs >= durationMs) return Q15_ONE;
  if (!(elapsedMs > 0)) return 0;
  return Math.floor((Math.floor(elapsedMs) * Q15_ONE) / Math.floor(durationMs));
}

/**
 * Interpolate two int16 values by eased progress `e` (Q15), rounding half away from `a`:
 * a ± ((|b - a| * e + 16384) >> 15). |b - a| <= 65535 keeps the product below 2^31.
 */
export function lerpQ15(a: number, b: number, e: number): number {
  if (e <= 0) return a;
  if (e >= Q15_ONE) return b;
  const d = b - a;
  const mag = d < 0 ? -d : d;
  const step = (mag * e + Q15_HALF) >>> 15;
  return d < 0 ? a - step : a + step;
}

/** Sampled curve (steps + 1 points, Q15) — used by tests and to draw easing previews. */
export function easingTable(easing: Easing, steps = 16): number[] {
  const out: number[] = [];
  for (let i = 0; i <= steps; i++) out.push(easeQ15(easing, Math.floor((i * Q15_ONE) / steps)));
  return out;
}

/** Clamp and round a track value to what the device tables can store. */
export function clampTrackValue(v: number): number {
  if (!Number.isFinite(v)) return 0;
  const r = Math.round(v);
  return r < TRACK_VALUE_MIN ? TRACK_VALUE_MIN : r > TRACK_VALUE_MAX ? TRACK_VALUE_MAX : r;
}

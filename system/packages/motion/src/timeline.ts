/**
 * Timeline editor maths and motion editing — pure functions used by `TimelinePanel` (ui.tsx), by the
 * motion tools and by tests. Geometry is in CSS pixels of the timeline canvas; times are milliseconds.
 *
 * Editing a preset motion first "materialises" it: the preset is expanded to explicit tracks
 * (`motionToTracks`) and the motion becomes `kind: 'custom'`, because explicit tracks override the
 * preset anyway and the label should say what the motion really is.
 */
import type { Easing, Motion, MotionTrack } from '@fm1box/project-model';
import { clampTrackValue, MAX_MOTION_MS } from './easing';
import {
  motionDuration, motionToTracks, normalizeTracks, sampleTrack, MAX_KEYFRAMES_PER_TRACK,
  type MotionEnv, type MotionProperty,
} from './motion';

export interface TimelineLayout {
  /** Width of the track-label gutter on the left. */
  labelWidth: number;
  /** Height of the time ruler at the top. */
  rulerHeight: number;
  rowHeight: number;
  /** Total canvas width. */
  width: number;
  /** Padding to the right of the last millisecond so the final keyframe is grabbable. */
  padRight: number;
  durationMs: number;
}

export const DEFAULT_TIMELINE_LAYOUT: Omit<TimelineLayout, 'width' | 'durationMs'> = { labelWidth: 132, rulerHeight: 22, rowHeight: 24, padRight: 14 };

function span(layout: TimelineLayout): number {
  return Math.max(1, layout.width - layout.labelWidth - layout.padRight);
}

/** Canvas x of a time. A zero-length motion maps everything to the left edge of the grid. */
export function timeToX(tMs: number, layout: TimelineLayout): number {
  const d = layout.durationMs;
  return layout.labelWidth + (d > 0 ? (Math.min(d, Math.max(0, tMs)) / d) * span(layout) : 0);
}

/** Time under a canvas x, clamped to 0..duration and rounded to whole milliseconds. */
export function xToTime(x: number, layout: TimelineLayout): number {
  const d = layout.durationMs;
  if (!(d > 0)) return 0;
  const t = ((x - layout.labelWidth) * d) / span(layout); // multiply first: exact for integer pixels
  return Math.min(d, Math.max(0, Math.round(t)));
}

export function rowToY(row: number, layout: TimelineLayout): number {
  return layout.rulerHeight + row * layout.rowHeight;
}

/** Track row under a canvas y, or -1 for the ruler / below the last track. */
export function yToRow(y: number, layout: TimelineLayout, trackCount: number): number {
  if (y < layout.rulerHeight) return -1;
  const row = Math.floor((y - layout.rulerHeight) / layout.rowHeight);
  return row >= 0 && row < trackCount ? row : -1;
}

export function timelineHeight(layout: Pick<TimelineLayout, 'rulerHeight' | 'rowHeight'>, trackCount: number): number {
  return layout.rulerHeight + Math.max(1, trackCount) * layout.rowHeight;
}

/**
 * Snap a time to the nearest candidate (grid step, other keyframes, start/end) when within
 * `thresholdMs`; otherwise return it unchanged (rounded).
 */
export function snapTime(tMs: number, opts: { durationMs: number; stepMs?: number; keyTimes?: readonly number[]; thresholdMs: number }): number {
  const t = Math.min(opts.durationMs, Math.max(0, Math.round(tMs)));
  const candidates: number[] = [0, opts.durationMs, ...(opts.keyTimes ?? [])];
  if (opts.stepMs && opts.stepMs > 0) candidates.push(Math.round(t / opts.stepMs) * opts.stepMs);
  let best = t;
  let bestDist = opts.thresholdMs;
  for (const c of candidates) {
    if (c < 0 || c > opts.durationMs) continue;
    const dist = Math.abs(c - t);
    if (dist <= bestDist) { best = c; bestDist = dist; }
  }
  return best;
}

/** Ruler tick spacing (ms) giving ticks at least `minPx` apart, from a 1-2-5 series. */
export function rulerStep(layout: TimelineLayout, minPx = 48): number {
  const d = layout.durationMs;
  if (!(d > 0)) return 1;
  const msPerPx = d / span(layout);
  const target = msPerPx * minPx;
  let step = 1;
  for (const base of [1, 10, 100, 1000, 10000]) {
    for (const m of [1, 2, 5]) {
      step = base * m;
      if (step >= target) return step;
    }
  }
  return step;
}

export type TimelineHit =
  | { kind: 'keyframe'; track: number; key: number }
  | { kind: 'track'; track: number; tMs: number }
  | { kind: 'ruler'; tMs: number }
  | { kind: 'label'; track: number }
  | { kind: 'none' };

/** What is under a point of the timeline canvas. Keyframes win within `radius` px of their centre. */
export function hitTestTimeline(tracks: readonly MotionTrack[], x: number, y: number, layout: TimelineLayout, radius = 7): TimelineHit {
  if (y < layout.rulerHeight) return x >= layout.labelWidth - radius ? { kind: 'ruler', tMs: xToTime(x, layout) } : { kind: 'none' };
  const row = yToRow(y, layout, tracks.length);
  if (row < 0) return { kind: 'none' };
  if (x < layout.labelWidth - radius) return { kind: 'label', track: row };
  let best = -1;
  let bestDist = radius + 0.001;
  tracks[row]!.keyframes.forEach((k, i) => {
    const dist = Math.abs(timeToX(k.t, layout) - x);
    // on a tie prefer the later keyframe (it is drawn on top)
    if (dist <= bestDist) { best = i; bestDist = dist; }
  });
  if (best >= 0) return { kind: 'keyframe', track: row, key: best };
  return { kind: 'track', track: row, tMs: xToTime(x, layout) };
}

/** Playhead time for a preview that started `elapsedMs` ago. `loop` repeats with a pause at the end. */
export function playheadAt(elapsedMs: number, durationMs: number, loop: boolean, holdMs = 350): { tMs: number; finished: boolean } {
  if (!(durationMs > 0)) return { tMs: 0, finished: true };
  const e = Math.max(0, elapsedMs);
  if (!loop) return { tMs: Math.min(durationMs, Math.floor(e)), finished: e >= durationMs };
  const cycle = durationMs + holdMs;
  return { tMs: Math.min(durationMs, Math.floor(e % cycle)), finished: false };
}

// ---------------------------------------------------------------------------------------------
// Motion editing (each returns a new Motion; inputs are never mutated)
// ---------------------------------------------------------------------------------------------

/** Tracks the timeline shows and edits: explicit tracks, or the expanded preset. */
export function editableTracks(motion: Motion, env: MotionEnv): MotionTrack[] {
  return motionToTracks(motion, env);
}

/** Turn a preset into explicit tracks so that it can be edited keyframe by keyframe. */
export function materializeMotion(motion: Motion, env: MotionEnv): Motion {
  if (motion.tracks.length > 0) return { ...motion, tracks: normalizeTracks(motion.tracks, motionDuration(motion)) };
  return { ...motion, kind: 'custom', tracks: motionToTracks(motion, env) };
}

function withTracks(motion: Motion, env: MotionEnv, edit: (tracks: MotionTrack[]) => void): Motion {
  const m = materializeMotion(motion, env);
  const tracks = m.tracks.map((t) => ({ ...t, keyframes: t.keyframes.map((k) => ({ ...k })) }));
  edit(tracks);
  return { ...m, tracks };
}

/**
 * Move a keyframe in time (and optionally change its value). Keyframes stay sorted; the returned
 * `key` is the keyframe's index after the move.
 */
export function moveKeyframe(motion: Motion, env: MotionEnv, track: number, key: number, tMs: number, value?: number): { motion: Motion; key: number } {
  const d = motionDuration(motion);
  let newIndex = key;
  const out = withTracks(motion, env, (tracks) => {
    const tr = tracks[track];
    const k = tr?.keyframes[key];
    if (!tr || !k) return;
    k.t = Math.min(d, Math.max(0, Math.round(tMs)));
    if (value !== undefined) k.value = clampTrackValue(value);
    const sorted = tr.keyframes.map((kf, i) => ({ kf, i })).sort((a, b) => a.kf.t - b.kf.t || a.i - b.i);
    newIndex = sorted.findIndex((s) => s.i === key);
    tr.keyframes = sorted.map((s) => s.kf);
  });
  return { motion: out, key: newIndex };
}

/** Insert a keyframe; without `value` it takes the track's current value at that time (no visual change). */
export function addKeyframe(motion: Motion, env: MotionEnv, track: number, tMs: number, value?: number, easing: Easing = 'linear'): { motion: Motion; key: number } {
  const d = motionDuration(motion);
  let index = -1;
  const out = withTracks(motion, env, (tracks) => {
    const tr = tracks[track];
    if (!tr || tr.keyframes.length >= MAX_KEYFRAMES_PER_TRACK) return;
    const t = Math.min(d, Math.max(0, Math.round(tMs)));
    const v = value !== undefined ? clampTrackValue(value) : sampleTrack(tr, t) ?? 0;
    // inherit the easing of the segment being split
    let at = tr.keyframes.findIndex((k) => k.t > t);
    if (at < 0) at = tr.keyframes.length;
    const inherit = value === undefined && at > 0 ? tr.keyframes[at - 1]!.easing : easing;
    tr.keyframes.splice(at, 0, { t, value: v, easing: inherit });
    index = at;
  });
  return { motion: out, key: index };
}

/** Delete a keyframe; a track left without keyframes is removed. */
export function deleteKeyframe(motion: Motion, env: MotionEnv, track: number, key: number): Motion {
  return withTracks(motion, env, (tracks) => {
    const tr = tracks[track];
    if (!tr || !tr.keyframes[key]) return;
    tr.keyframes.splice(key, 1);
    if (tr.keyframes.length === 0) tracks.splice(track, 1);
  });
}

export function setKeyframe(motion: Motion, env: MotionEnv, track: number, key: number, patch: { value?: number; easing?: Easing }): Motion {
  return withTracks(motion, env, (tracks) => {
    const k = tracks[track]?.keyframes[key];
    if (!k) return;
    if (patch.value !== undefined) k.value = clampTrackValue(patch.value);
    if (patch.easing !== undefined) k.easing = patch.easing;
  });
}

/** Neutral value of a property (what a layer has when no track animates it). */
export function defaultPropertyValue(target: string, property: MotionProperty, env: MotionEnv): number {
  const w = target === 'sprite' ? env.sprite?.width ?? 0 : env.width;
  const h = target === 'sprite' ? env.sprite?.height ?? 0 : env.height;
  switch (property) {
    case 'opacity': return 255;
    case 'w': case 'clipW': return w;
    case 'h': case 'clipH': return h;
    default: return 0;
  }
}

/** Add a track with two keyframes (start and end) holding the property's neutral value. */
export function addTrack(motion: Motion, env: MotionEnv, target: string, property: MotionProperty): { motion: Motion; track: number } {
  const d = motionDuration(motion);
  let index = -1;
  const out = withTracks(motion, env, (tracks) => {
    const existing = tracks.findIndex((t) => t.target === target && t.property === property);
    if (existing >= 0) { index = existing; return; }
    const v = defaultPropertyValue(target, property, env);
    tracks.push({ target, property, keyframes: [{ t: 0, value: v, easing: motion.easing ?? 'linear' }, { t: d, value: v, easing: 'linear' }] });
    index = tracks.length - 1;
  });
  return { motion: out, track: index };
}

export function removeTrack(motion: Motion, env: MotionEnv, track: number): Motion {
  return withTracks(motion, env, (tracks) => { if (tracks[track]) tracks.splice(track, 1); });
}

/**
 * Change the duration. Explicit keyframes are scaled proportionally (`rescale`, the default) or kept
 * at their times and clamped to the new duration.
 */
export function setMotionDuration(motion: Motion, durationMs: number, rescale = true): Motion {
  const next = Math.min(MAX_MOTION_MS, Math.max(0, Math.round(Number.isFinite(durationMs) ? durationMs : 0)));
  const prev = motionDuration(motion);
  if (motion.tracks.length === 0) return { ...motion, durationMs: next };
  const tracks = motion.tracks.map((tr) => ({
    ...tr,
    keyframes: tr.keyframes.map((k) => ({
      ...k,
      t: rescale && prev > 0 ? Math.round((Math.min(prev, Math.max(0, k.t)) * next) / prev) : Math.min(next, Math.max(0, Math.round(k.t))),
    })),
  }));
  return { ...motion, durationMs: next, tracks };
}

/** Switch to a preset: explicit tracks are dropped so the kind/direction preset takes effect. */
export function applyPreset(motion: Motion, kind: Motion['kind'], direction?: Motion['direction']): Motion {
  return { ...motion, kind, direction: direction ?? motion.direction, tracks: [] };
}

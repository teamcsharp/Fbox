import { describe, expect, it } from 'vitest';
import type { Motion } from '@fm1box/project-model';
import { hashFrame, motionToTracks, renderTransitionFrame, type MotionEnv } from './motion';
import { motion, testFrame } from './test-helpers';
import {
  addKeyframe, addTrack, applyPreset, defaultPropertyValue, deleteKeyframe, editableTracks, hitTestTimeline, materializeMotion,
  moveKeyframe, playheadAt, removeTrack, rowToY, rulerStep, setKeyframe, setMotionDuration, snapTime, timelineHeight, timeToX,
  xToTime, yToRow, type TimelineLayout,
} from './timeline';

const env: MotionEnv = { width: 240, height: 240 };
const layout: TimelineLayout = { labelWidth: 100, rulerHeight: 20, rowHeight: 24, padRight: 10, width: 510, durationMs: 200 };

describe('timeline geometry', () => {
  it('maps time to x and back, clamped and rounded', () => {
    expect(timeToX(0, layout)).toBe(100);
    expect(timeToX(100, layout)).toBe(300);
    expect(timeToX(200, layout)).toBe(500);
    expect(timeToX(999, layout)).toBe(500);
    expect(timeToX(-5, layout)).toBe(100);
    expect(xToTime(100, layout)).toBe(0);
    expect(xToTime(300, layout)).toBe(100);
    expect(xToTime(303, layout)).toBe(102); // 0.5 ms per px rounds to whole ms
    expect(xToTime(5, layout)).toBe(0);
    expect(xToTime(9999, layout)).toBe(200);
    for (let t = 0; t <= 200; t += 7) expect(xToTime(timeToX(t, layout), layout)).toBe(t);
    const zero = { ...layout, durationMs: 0 };
    expect(timeToX(50, zero)).toBe(100);
    expect(xToTime(400, zero)).toBe(0);
  });

  it('maps rows and sizes the canvas', () => {
    expect(rowToY(0, layout)).toBe(20);
    expect(rowToY(2, layout)).toBe(68);
    expect(yToRow(5, layout, 3)).toBe(-1);
    expect(yToRow(20, layout, 3)).toBe(0);
    expect(yToRow(67, layout, 3)).toBe(1);
    expect(yToRow(68, layout, 3)).toBe(2);
    expect(yToRow(92, layout, 3)).toBe(-1);
    expect(timelineHeight(layout, 3)).toBe(92);
    expect(timelineHeight(layout, 0)).toBe(44);
  });

  it('snaps to keyframes, the grid and the ends within a threshold', () => {
    const o = { durationMs: 200, stepMs: 10, keyTimes: [47, 133], thresholdMs: 4 };
    expect(snapTime(45, o)).toBe(47); // keyframe beats the grid line at 50 when nearer
    expect(snapTime(52, o)).toBe(50);
    expect(snapTime(131, o)).toBe(130); // equidistant candidates: the later one in the list (grid) wins
    expect(snapTime(197, o)).toBe(200);
    expect(snapTime(3, o)).toBe(0);
    expect(snapTime(25, { durationMs: 200, thresholdMs: 4 })).toBe(25);
    expect(snapTime(999, o)).toBe(200);
    expect(snapTime(-9, o)).toBe(0);
    expect(snapTime(25.4, { durationMs: 200, thresholdMs: 0 })).toBe(25);
  });

  it('picks a readable ruler step', () => {
    expect(rulerStep(layout)).toBe(50); // 0.5 ms/px, 48 px min => 24 ms => 50
    expect(rulerStep({ ...layout, durationMs: 60000 })).toBe(10000);
    expect(rulerStep({ ...layout, durationMs: 20 })).toBe(5);
    expect(rulerStep({ ...layout, durationMs: 0 })).toBe(1);
  });

  it('hit-tests keyframes, track bodies, the ruler and labels', () => {
    const tracks = motionToTracks(motion('m', { kind: 'scroll', durationMs: 200 }), env); // 2 tracks, keys at 0 and 200
    expect(hitTestTimeline(tracks, 100, 30, layout)).toEqual({ kind: 'keyframe', track: 0, key: 0 });
    expect(hitTestTimeline(tracks, 106, 30, layout)).toEqual({ kind: 'keyframe', track: 0, key: 0 });
    expect(hitTestTimeline(tracks, 497, 50, layout)).toEqual({ kind: 'keyframe', track: 1, key: 1 });
    expect(hitTestTimeline(tracks, 300, 50, layout)).toEqual({ kind: 'track', track: 1, tMs: 100 });
    expect(hitTestTimeline(tracks, 300, 10, layout)).toEqual({ kind: 'ruler', tMs: 100 });
    expect(hitTestTimeline(tracks, 40, 30, layout)).toEqual({ kind: 'label', track: 0 });
    expect(hitTestTimeline(tracks, 300, 200, layout)).toEqual({ kind: 'none' });
    expect(hitTestTimeline(tracks, 20, 5, layout)).toEqual({ kind: 'none' });
    // two keyframes on the same spot: the later (drawn on top) is picked
    const dup = [{ target: 'to', property: 'x' as const, keyframes: [{ t: 50, value: 0, easing: 'linear' as const }, { t: 50, value: 9, easing: 'linear' as const }] }];
    expect(hitTestTimeline(dup, 200, 30, layout)).toEqual({ kind: 'keyframe', track: 0, key: 1 });
  });

  it('computes the playhead for one-shot and looping playback', () => {
    expect(playheadAt(0, 200, false)).toEqual({ tMs: 0, finished: false });
    expect(playheadAt(150.7, 200, false)).toEqual({ tMs: 150, finished: false });
    expect(playheadAt(260, 200, false)).toEqual({ tMs: 200, finished: true });
    expect(playheadAt(260, 200, true)).toEqual({ tMs: 200, finished: false }); // holding on the last frame
    expect(playheadAt(560, 200, true, 350)).toEqual({ tMs: 10, finished: false });
    expect(playheadAt(50, 0, true)).toEqual({ tMs: 0, finished: true });
  });
});

describe('motion editing', () => {
  const base = motion('m', { kind: 'slide', direction: 'left', durationMs: 200, easing: 'easeOut' });

  it('materialises a preset into custom tracks without changing how it looks', () => {
    const custom = materializeMotion(base, env);
    expect(custom.kind).toBe('custom');
    expect(custom.tracks).toEqual(editableTracks(base, env));
    expect(base.tracks).toEqual([]); // input untouched
    const from = testFrame(1, 240, 240), to = testFrame(2, 240, 240);
    for (const tMs of [0, 60, 130, 200]) {
      const a = renderTransitionFrame({ from, to, motion: base, tMs, width: 240, height: 240 });
      const b = renderTransitionFrame({ from, to, motion: custom, tMs, width: 240, height: 240 });
      expect(hashFrame(b)).toBe(hashFrame(a));
    }
    expect(materializeMotion(custom, env)).toEqual(custom);
  });

  it('moves keyframes, keeps them sorted and reports the new index', () => {
    const m3 = addKeyframe(base, env, 0, 100, 60).motion; // keys: 0, 100, 200
    const r = moveKeyframe(m3, env, 0, 0, 150);
    expect(r.motion.tracks[0]!.keyframes.map((k) => [k.t, k.value])).toEqual([[100, 60], [150, 240], [200, 0]]);
    expect(r.key).toBe(1);
    const clamped = moveKeyframe(m3, env, 0, 1, 9999, 12.6);
    // landing exactly on another keyframe keeps the original order (it has not passed it yet)
    expect(clamped.motion.tracks[0]!.keyframes.map((k) => [k.t, k.value])).toEqual([[0, 240], [200, 13], [200, 0]]);
    expect(clamped.key).toBe(1);
    expect(moveKeyframe(m3, env, 0, 1, -50).motion.tracks[0]!.keyframes[1]).toMatchObject({ t: 0, value: 60 });
    expect(moveKeyframe(m3, env, 5, 0, 10).motion).toEqual(materializeMotion(m3, env)); // unknown track: no change
    expect(m3.tracks[0]!.keyframes.map((k) => k.t)).toEqual([0, 100, 200]); // inputs are never mutated
  });

  it('adds a keyframe at the current value so the picture does not jump', () => {
    const r = addKeyframe(base, env, 0, 50);
    expect(r.key).toBe(1);
    const keys = r.motion.tracks[0]!.keyframes;
    expect(keys.map((k) => k.t)).toEqual([0, 50, 200]);
    expect(keys[1]!.value).toBe(135); // easeOut at 25 %: 240 - 240 * 0.4375
    expect(keys[1]!.easing).toBe('easeOut'); // inherits the easing of the segment it splits
    expect(addKeyframe(base, env, 0, 80, 7, 'bounce').motion.tracks[0]!.keyframes[1]).toEqual({ t: 80, value: 7, easing: 'bounce' });
    expect(addKeyframe(base, env, 0, 999).motion.tracks[0]!.keyframes.map((k) => k.t)).toEqual([0, 200, 200]);
    expect(addKeyframe(base, env, 9, 10).key).toBe(-1);
  });

  it('deletes keyframes and drops a track that becomes empty', () => {
    const one = deleteKeyframe(base, env, 0, 0);
    expect(one.tracks[0]!.keyframes).toEqual([{ t: 200, value: 0, easing: 'linear' }]);
    expect(deleteKeyframe(one, env, 0, 0).tracks).toEqual([]);
    expect(deleteKeyframe(base, env, 0, 9)).toEqual(materializeMotion(base, env));
  });

  it('edits keyframe values and easing, and adds / removes tracks', () => {
    const edited = setKeyframe(base, env, 0, 0, { value: 99999, easing: 'bounce' });
    expect(edited.tracks[0]!.keyframes[0]).toEqual({ t: 0, value: 32767, easing: 'bounce' });
    const added = addTrack(base, env, 'from', 'opacity');
    expect(added.track).toBe(1);
    expect(added.motion.tracks[1]).toEqual({ target: 'from', property: 'opacity', keyframes: [{ t: 0, value: 255, easing: 'easeOut' }, { t: 200, value: 255, easing: 'linear' }] });
    expect(addTrack(added.motion, env, 'from', 'opacity').track).toBe(1); // no duplicates
    expect(addTrack(base, env, 'to', 'clipW').motion.tracks[1]!.keyframes[0]!.value).toBe(240);
    expect(removeTrack(added.motion, env, 0).tracks.map((t) => `${t.target}.${t.property}`)).toEqual(['from.opacity']);
    expect(defaultPropertyValue('sprite', 'clipH', { ...env, sprite: { frames: 2, width: 8, height: 6 } })).toBe(6);
    expect(defaultPropertyValue('w1', 'x', env)).toBe(0);
  });

  it('rescales or clamps keyframes when the duration changes', () => {
    const custom: Motion = addKeyframe(base, env, 0, 50, 100).motion; // 0, 50, 200
    expect(setMotionDuration(custom, 400).tracks[0]!.keyframes.map((k) => k.t)).toEqual([0, 100, 400]);
    expect(setMotionDuration(custom, 100, false).tracks[0]!.keyframes.map((k) => k.t)).toEqual([0, 50, 100]);
    expect(setMotionDuration(custom, 0).tracks[0]!.keyframes.map((k) => k.t)).toEqual([0, 0, 0]);
    expect(setMotionDuration(base, 350.4)).toMatchObject({ durationMs: 350, tracks: [] }); // presets just follow
    expect(setMotionDuration(base, 999999).durationMs).toBe(60000);
    expect(setMotionDuration(base, -5).durationMs).toBe(0);
  });

  it('switching to a preset drops explicit tracks', () => {
    const custom = materializeMotion(base, env);
    expect(applyPreset(custom, 'wipe', 'up')).toMatchObject({ kind: 'wipe', direction: 'up', tracks: [] });
    expect(applyPreset(custom, 'fade').direction).toBe('left');
  });
});

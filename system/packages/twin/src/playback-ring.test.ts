import { describe, it, expect, vi } from 'vitest';
import { createPlaybackRing, mapPlaybackRing, writePlayback, readPlayback, queuedFrames, PlaybackConsumer, P, PLAYBACK_CAPACITY, playbackTarget } from './playback-ring';

describe('shared playback queue', () => {
  /** Single processing stalls increase runway even when task scheduling itself has no delay. */
  it('adapts to long core calls without exceeding the latency bound',()=>{
    expect(playbackTarget(2048,60)).toBeGreaterThan(4096);
    expect(playbackTarget(2048,451)).toBe(8192);
    expect(playbackTarget(4096,0)).toBe(4096);
    expect(playbackTarget(2048,0,true)).toBe(2560);
  });
  /** A healthy queue wakes once at the low-water mark instead of once per audio quantum. */
  it('batches refill notifications while preserving the advertised runway', () => {
    const ring = mapPlaybackRing(createPlaybackRing()), block = new Float32Array(2048), out = new Float32Array(128);
    ring.header[P.ENABLED] = 1; ring.header[P.TARGET] = 2048;
    writePlayback(ring, block, block);
    const notify = vi.spyOn(Atomics, 'notify');
    try {
      for (let i = 0; i < 3; i++) readPlayback(ring, out, null);
      expect(notify).not.toHaveBeenCalled();
      readPlayback(ring, out, null);
      expect(notify).toHaveBeenCalledTimes(1); expect(queuedFrames(ring)).toBe(1536);
    } finally { notify.mockRestore(); }
  });
  /** Deliberate producer stalls must ramp instead of switching DC abruptly; recovery waits for useful runway. */
  it('suppresses dropout boundary clicks without hiding missing frames or draining recovery audio', () => {
    const ring = mapPlaybackRing(createPlaybackRing()), consumer = new PlaybackConsumer(ring);
    const block = new Float32Array(128).fill(.5), negative = new Float32Array(128).fill(-.25);
    const l = new Float32Array(128), r = new Float32Array(128);
    ring.header[P.ENABLED] = 1; ring.header[P.TARGET] = 256;
    writePlayback(ring, block, negative); consumer.process(l, r);
    expect(l[127]).toBe(.5); expect(r[127]).toBe(-.25);
    writePlayback(ring, block, negative); consumer.process(l, r);
    expect([...l]).toEqual([...block]); expect([...r]).toEqual([...negative]);
    consumer.process(l, r);
    expect(l[0]).toBeCloseTo(.5 * 63 / 64); expect(r[0]).toBeCloseTo(-.25 * 63 / 64);
    expect(l[63]).toBe(0); expect(l[127]).toBe(0);
    expect(ring.header[P.RECOVERIES]).toBe(1); expect(ring.header[P.MISSING]).toBe(128);
    writePlayback(ring, block, negative); consumer.process(l, r);
    expect(l.every(v => v === 0)).toBe(true); expect(queuedFrames(ring)).toBe(128);
    expect(ring.header[P.MISSING]).toBe(256);
    writePlayback(ring, block, negative); consumer.process(l, r);
    expect(l[0]).toBeCloseTo(.5 / 64); expect(l[63]).toBe(.5);
    expect(ring.header[P.RECOVERING]).toBe(0); expect(ring.header[P.GAPS]).toBe(2);
  });

  /** Source replacement must never leak the previous source's held sample or fade state. */
  it('clears recovery on source reset and handles a one-sample shortage across block boundaries', () => {
    const ring = mapPlaybackRing(createPlaybackRing()), consumer = new PlaybackConsumer(ring);
    const block = new Float32Array(127).fill(.5), l = new Float32Array(128);
    ring.header[P.ENABLED] = 1; ring.header[P.TARGET] = 128;
    writePlayback(ring, block, block); consumer.process(l, null);
    expect(l[127]).toBeCloseTo(.5 * 63 / 64); expect(ring.header[P.MISSING]).toBe(1);
    writePlayback(ring, new Float32Array(128).fill(.5), new Float32Array(128).fill(.5));
    consumer.process(l, null);
    expect(l[0]).toBeCloseTo(.5 * 62 / 64); expect(l[127]).toBe(0);
    expect(queuedFrames(ring)).toBe(128);
    ring.header[P.ENABLED] = 0; ring.header[P.RESET]++;
    consumer.process(l, null);
    expect(l.every(v => v === 0)).toBe(true); expect(queuedFrames(ring)).toBe(0);
    expect(ring.header[P.RECOVERING]).toBe(0); expect(ring.header[P.ACK]).toBe(ring.header[P.RESET]);
  });
  it('preserves stereo order across signed counter and ring wrap', () => {
    const ring = mapPlaybackRing(createPlaybackRing()), out = new Float32Array(4), right = new Float32Array(4);
    ring.header[P.WRITE] = ring.header[P.READ] = 0x7ffffffe; ring.header[P.ENABLED] = 1;
    expect(writePlayback(ring, new Float32Array([1, 2, 3, 4]), new Float32Array([-1, -2, -3, -4]))).toBe(true);
    expect(queuedFrames(ring)).toBe(4); readPlayback(ring, out, right);
    expect([...out]).toEqual([1, 2, 3, 4]); expect([...right]).toEqual([-1, -2, -3, -4]); expect(queuedFrames(ring)).toBe(0);
    expect(ring.header[P.GAPS]).toBe(0);
  });
  it('refuses overflow and measures actual missing frames', () => {
    const ring = mapPlaybackRing(createPlaybackRing()), full = new Float32Array(PLAYBACK_CAPACITY).fill(.25);
    ring.header[P.ENABLED] = 1; expect(writePlayback(ring, full, full)).toBe(true);
    expect(writePlayback(ring, new Float32Array(1), new Float32Array(1))).toBe(false);
    readPlayback(ring, new Float32Array(PLAYBACK_CAPACITY), null);
    const out = new Float32Array(128).fill(1); readPlayback(ring, out, null);
    expect(out.every(n => n === 0)).toBe(true); expect(ring.header[P.GAPS]).toBe(1); expect(ring.header[P.MISSING]).toBe(128);
  });
  it('acknowledges source resets and discards old audio without a false gap', () => {
    const ring = mapPlaybackRing(createPlaybackRing()), block = new Float32Array(128).fill(1);
    writePlayback(ring, block, block); ring.header[P.RESET] = 1;
    const out = new Float32Array(128); readPlayback(ring, out, null);
    expect(queuedFrames(ring)).toBe(0); expect(ring.header[P.ACK]).toBe(1); expect(ring.header[P.GAPS]).toBe(0);
    expect(out.every(n => n === 0)).toBe(true);
  });
});

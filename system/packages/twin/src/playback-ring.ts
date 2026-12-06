/** Single producer (emulator worker), single consumer (audio worklet) stereo playback queue. */
export const PLAYBACK_CAPACITY = 16384;
export const P = { WRITE: 0, READ: 1, ENABLED: 2, RESET: 3, ACK: 4, GAPS: 5, MISSING: 6, TARGET: 7, WORST_US: 8, RECOVERIES: 9, RECOVERING: 10, COUNT: 16 } as const;
export interface PlaybackRing { header: Int32Array; left: Float32Array; right: Float32Array }

/** Increase queue runway after measured scheduler OR core stalls, bounded to 186 ms at 44.1 kHz.
 * This absorbs transient stalls only; insufficient sustained throughput still reports output gaps. */
export function playbackTarget(current:number,stallMs:number,missed=false):number {
  return Math.min(8192,Math.max(current,Math.ceil((Math.max(0,stallMs)*1.5+8)*44.1/128)*128,missed?current+512:current));
}

/** Allocate a fresh shared stereo queue. Throws when SharedArrayBuffer is unavailable. */
export function createPlaybackRing(): SharedArrayBuffer {
  return new SharedArrayBuffer(P.COUNT * 4 + PLAYBACK_CAPACITY * 8);
}
/** Map existing shared memory; no copy or ownership transfer occurs. */
export function mapPlaybackRing(buffer: SharedArrayBuffer): PlaybackRing {
  return { header: new Int32Array(buffer, 0, P.COUNT), left: new Float32Array(buffer, P.COUNT * 4, PLAYBACK_CAPACITY), right: new Float32Array(buffer, P.COUNT * 4 + PLAYBACK_CAPACITY * 4, PLAYBACK_CAPACITY) };
}
/** Unsigned queue depth remains valid when the frame counters wrap after long sessions. */
export function queuedFrames(ring: PlaybackRing): number {
  return (Atomics.load(ring.header, P.WRITE) - Atomics.load(ring.header, P.READ)) >>> 0;
}
/** Publish one complete block, refusing overflow without overwriting unread audio. */
export function writePlayback(ring: PlaybackRing, left: Float32Array, right: Float32Array): boolean {
  const w = Atomics.load(ring.header, P.WRITE);
  if (queuedFrames(ring) + left.length > PLAYBACK_CAPACITY) return false;
  for (let i = 0; i < left.length; i++) { const at = (w + i) & (PLAYBACK_CAPACITY - 1); ring.left[at] = left[i]!; ring.right[at] = right[i]!; }
  Atomics.store(ring.header, P.WRITE, (w + left.length) | 0);
  return true;
}
/** Consume without allocation or blocking; return the number of real frames copied. Reset handshakes discard old-source samples; true gaps output silence and are counted separately from core underruns.
 * Notify the producer after 512 frames of runway are consumed, or immediately when low. This batches
 * normal refills instead of scheduling a worker wake for every 128-frame audio quantum. */
export function readPlayback(ring: PlaybackRing, left: Float32Array, right: Float32Array | null): number {
  const h = ring.header, reset = Atomics.load(h, P.RESET);
  if (reset !== Atomics.load(h, P.ACK)) {
    Atomics.store(h, P.READ, Atomics.load(h, P.WRITE));
    Atomics.store(h, P.ACK, reset);
  }
  if (!Atomics.load(h, P.ENABLED)) { left.fill(0); right?.fill(0); return 0; }
  const r = Atomics.load(h, P.READ), count = Math.min(left.length, queuedFrames(ring));
  for (let i = 0; i < left.length; i++) { const at = (r + i) & (PLAYBACK_CAPACITY - 1); left[i] = i < count ? ring.left[at]! : 0; if (right) right[i] = i < count ? ring.right[at]! : 0; }
  Atomics.store(h, P.READ, (r + count) | 0);
  if (queuedFrames(ring) <= Math.max(0, Atomics.load(h, P.TARGET) - 512)) Atomics.notify(h, P.READ);
  if (count < left.length) { Atomics.add(h, P.GAPS, 1); Atomics.add(h, P.MISSING, left.length - count); }
  return count;
}

/** Output-only underrun recovery. Healthy samples pass unchanged after the initial 64-sample fade-in.
 * A shortage fades the last stereo sample to zero over 64 samples (~1.45 ms at 44.1 kHz), waits for
 * the advertised bounded queue target, then fades in. No allocation, blocking or
 * firmware-state changes occur. All interrupted frames, including recovery silence, stay counted.
 * The tiny fade is click suppression, not reconstruction of missing music or a throughput fix. */
export class PlaybackConsumer {
  private waiting = false;
  private fadeOut = 0;
  private fadeIn = 64;
  private lastL = 0;
  private lastR = 0;
  private stepL = 0;
  private stepR = 0;

  /** Retain one consumer's queue and continuity state for the lifetime of its AudioWorklet node. */
  constructor(private readonly ring: PlaybackRing) {}

  /** Fill one host block, preserving stereo and resetting all continuity state on source reset/off.
   * A null right output still consumes both channels. Recovery never drains a partly refilled queue. */
  process(left: Float32Array, right: Float32Array | null): void {
    const h = this.ring.header;
    if (!Atomics.load(h, P.ENABLED) || Atomics.load(h, P.RESET) !== Atomics.load(h, P.ACK)) {
      readPlayback(this.ring, left, right);
      left.fill(0); right?.fill(0);
      this.waiting = false; this.fadeOut = 0; this.fadeIn = 64;
      this.lastL = 0; this.lastR = 0;
      Atomics.store(h, P.RECOVERING, 0);
      return;
    }
    if (this.waiting) {
      const target = Math.min(PLAYBACK_CAPACITY, Math.max(left.length, Atomics.load(h, P.TARGET) || 2048));
      if (this.fadeOut || queuedFrames(this.ring) < target) {
        this.silence(left, right, 0);
        Atomics.add(h, P.GAPS, 1); Atomics.add(h, P.MISSING, left.length);
        return;
      }
      this.waiting = false; this.fadeIn = 64;
      Atomics.store(h, P.RECOVERING, 0);
    }
    const count = readPlayback(this.ring, left, right);
    for (let i = 0; i < count; i++) {
      const gain = this.fadeIn ? (64 - --this.fadeIn) / 64 : 1;
      this.lastL = left[i]! * gain; this.lastR = (right?.[i] ?? 0) * gain;
      left[i] = this.lastL; if (right) right[i] = this.lastR;
    }
    if (count < left.length) {
      this.waiting = true; this.fadeOut = 64;
      this.stepL = this.lastL / 64; this.stepR = this.lastR / 64;
      Atomics.add(h, P.RECOVERIES, 1); Atomics.store(h, P.RECOVERING, 1);
      this.silence(left, right, count);
    }
  }

  /** Complete a linear ramp into silence from `start`, carrying any unfinished ramp across blocks. */
  private silence(left: Float32Array, right: Float32Array | null, start: number): void {
    for (let i = start; i < left.length; i++) {
      if (this.fadeOut) { this.lastL -= this.stepL; this.lastR -= this.stepR; this.fadeOut--; }
      else { this.lastL = 0; this.lastR = 0; }
      left[i] = this.lastL; if (right) right[i] = this.lastR;
    }
  }
}

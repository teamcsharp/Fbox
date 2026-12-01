/**
 * Single-producer single-consumer capture ring: the audio thread (capture worklet) writes the device's
 * input frames, the UI thread drains them every ~20 ms. Lock-free (Atomics on a shared header) and
 * allocation-free on the producer side.
 *
 * Layout: an Int32 header of RING.WORDS words followed by `capacityFrames * channels` interleaved Float32
 * samples. WRITE, READ and OVERRUN are free-running unsigned 32-bit counters (stored in Int32 slots, read
 * with `>>> 0`). The capacity is a power of two so `counter & (capacity - 1)` stays continuous when a
 * counter wraps past 2^32.
 *
 * When the ring is full the NEW frames are dropped and counted in OVERRUN (the consumer must never see a
 * torn or reordered stream; a gap is reported, not hidden).
 *
 * Pure: no DOM, no node:.
 */

/** Header word indices. */
export const RING = { WRITE: 0, READ: 1, OVERRUN: 2, CHANNELS: 3, CAPACITY: 4, QUANTA: 5, SAMPLE_RATE: 6, FLAGS: 7, WORDS: 8 } as const;

/** FLAGS bits. */
export const RING_FLAG = { CLOSED: 1 } as const;

/** A mapped capture ring (shared or local). */
export interface CaptureRing {
  header: Int32Array;
  data: Float32Array;
  channels: number;
  capacityFrames: number;
  /** True when backed by a SharedArrayBuffer (worklet and UI thread see the same memory). */
  shared: boolean;
}

const HEADER_BYTES = RING.WORDS * 4;

/** Smallest power of two >= n (n >= 1). */
function pow2(n: number): number {
  let p = 1;
  while (p < n) p *= 2;
  return p;
}

/** Bytes needed for a ring of (at least) `capacityFrames` frames: the capacity is rounded up to a power of two. */
export function ringBytes(capacityFrames: number, channels: number): number {
  return HEADER_BYTES + pow2(Math.max(1, Math.floor(capacityFrames))) * Math.max(1, Math.floor(channels)) * 4;
}

/**
 * Create a ring. It is backed by a SharedArrayBuffer when one can be constructed (cross-origin isolated
 * renderer, Node) or when `forceShared` is true; otherwise by a plain ArrayBuffer (`shared: false`, which only
 * works when producer and consumer are in the same thread — tests, fallbacks).
 */
export function createCaptureRing(capacityFrames: number, channels: number, forceShared?: boolean): CaptureRing {
  const ch = Math.max(1, Math.min(8, Math.floor(channels)));
  const cap = pow2(Math.max(128, Math.floor(capacityFrames)));
  const bytes = HEADER_BYTES + cap * ch * 4;
  const SAB = (globalThis as { SharedArrayBuffer?: typeof SharedArrayBuffer }).SharedArrayBuffer;
  let buffer: ArrayBufferLike;
  if (forceShared === false || !SAB) buffer = new ArrayBuffer(bytes);
  else {
    try { buffer = new SAB(bytes); } catch (err) { if (forceShared) throw err; buffer = new ArrayBuffer(bytes); }
  }
  const header = new Int32Array(buffer, 0, RING.WORDS);
  header[RING.CHANNELS] = ch;
  header[RING.CAPACITY] = cap;
  return attachCaptureRing(buffer);
}

/** Map an existing ring buffer (e.g. the one the worklet received in its processorOptions). */
export function attachCaptureRing(buffer: ArrayBufferLike): CaptureRing {
  const header = new Int32Array(buffer, 0, RING.WORDS);
  const channels = header[RING.CHANNELS]!;
  const capacityFrames = header[RING.CAPACITY]!;
  if (!(channels >= 1 && channels <= 8) || !(capacityFrames >= 1) || (capacityFrames & (capacityFrames - 1)) !== 0) {
    throw Object.assign(new Error('Not a capture ring (bad header)'), { code: 'bad_ring' });
  }
  if (buffer.byteLength < HEADER_BYTES + capacityFrames * channels * 4) throw Object.assign(new Error('Capture ring buffer is too small'), { code: 'bad_ring' });
  const SAB = (globalThis as { SharedArrayBuffer?: typeof SharedArrayBuffer }).SharedArrayBuffer;
  return {
    header, data: new Float32Array(buffer, HEADER_BYTES, capacityFrames * channels), channels, capacityFrames,
    shared: !!SAB && buffer instanceof SAB,
  };
}

/**
 * Producer (audio thread). Writes `frames` frames of planar input into the ring. A mono input is copied to
 * every ring channel; missing channels repeat the last present one. Allocation-free.
 * Returns the number of frames written (fewer than `frames` when the ring is full; the rest is counted in OVERRUN).
 */
export function ringWrite(ring: CaptureRing, inputs: readonly Float32Array[], frames: number): number {
  const h = ring.header;
  const nIn = inputs.length;
  if (nIn === 0 || frames <= 0) return 0;
  const cap = ring.capacityFrames, mask = cap - 1, ch = ring.channels, data = ring.data;
  const w = Atomics.load(h, RING.WRITE) >>> 0;
  const r = Atomics.load(h, RING.READ) >>> 0;
  const used = (w - r) >>> 0;
  const free = used >= cap ? 0 : cap - used;
  const n = frames < free ? frames : free;
  for (let c = 0; c < ch; c++) {
    const src = inputs[c < nIn ? c : nIn - 1]!;
    for (let i = 0; i < n; i++) data[(((w + i) & mask) * ch) + c] = src[i]!;
  }
  if (n < frames) Atomics.store(h, RING.OVERRUN, ((Atomics.load(h, RING.OVERRUN) >>> 0) + (frames - n)) | 0);
  Atomics.store(h, RING.QUANTA, ((Atomics.load(h, RING.QUANTA) >>> 0) + 1) | 0);
  Atomics.store(h, RING.WRITE, (w + n) | 0);
  return n;
}

/**
 * Consumer. Copies the waiting frames (interleaved, `ring.channels` per frame) into `target`, as many as fit.
 * `overrunFrames` and `totalWritten` are the producer's free-running totals.
 */
export function ringDrain(ring: CaptureRing, target: Float32Array): { frames: number; overrunFrames: number; totalWritten: number } {
  const h = ring.header;
  const cap = ring.capacityFrames, mask = cap - 1, ch = ring.channels, data = ring.data;
  const w = Atomics.load(h, RING.WRITE) >>> 0;
  const r = Atomics.load(h, RING.READ) >>> 0;
  const available = (w - r) >>> 0;
  const room = Math.floor(target.length / ch);
  const n = available < room ? available : room;
  for (let i = 0; i < n; i++) {
    const src = ((r + i) & mask) * ch, dst = i * ch;
    for (let c = 0; c < ch; c++) target[dst + c] = data[src + c]!;
  }
  Atomics.store(h, RING.READ, (r + n) | 0);
  return { frames: n, overrunFrames: Atomics.load(h, RING.OVERRUN) >>> 0, totalWritten: w };
}

/** Frames waiting to be drained. */
export function ringAvailable(ring: CaptureRing): number {
  return ((Atomics.load(ring.header, RING.WRITE) >>> 0) - (Atomics.load(ring.header, RING.READ) >>> 0)) >>> 0;
}

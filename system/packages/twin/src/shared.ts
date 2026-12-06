/**
 * The state block shared between the AudioWorklet (writer) and the renderer main thread (reader), and the
 * lock-free single-producer/single-consumer rings carried in it.
 *
 * With a SharedArrayBuffer (the app is cross-origin isolated) the audio thread never posts messages for
 * LCD / LED / meter / scope / recording data: it stores into this block and the UI reads it on its own
 * clock. Without one, the same layout lives in a plain ArrayBuffer inside the worklet and the processor
 * falls back to throttled postMessage frames.
 *
 * Pure: usable in the worklet, the main thread and Node tests.
 */
import { CORE_LED_COUNT } from './controls.ts';
import { LCD_HEIGHT, LCD_WIDTH } from './emulator.ts';

export const SHARED_MAGIC = 0x464d3174; // "FM1t"
export const SHARED_VERSION = 3;

// ---- Int32 header slots --------------------------------------------------------------------------
export const H = {
  MAGIC: 0, VERSION: 1,
  /** Seqlock for the LCD copy: odd while the worklet is writing. */
  LCD_SEQ: 2, LCD_REVISION: 3,
  /** Bit flags, see FLAG. */
  FLAGS: 4,
  /** Monotonic session counter: bumped on every boot so the UI can tell sessions apart. */
  SESSION_SEQ: 5,
  /** Fidelity tier of the running session: 0 none, 1 project-sim, 2 binary-emu, 3 hardware, 4 source-wasm. */
  TIER: 6,
  QUANTA: 7,
  FRAMES_LO: 8, FRAMES_HI: 9,
  /** Session short renders (audible gaps) since boot. */
  UNDERRUNS: 10,
  /** Firmware-side starved I2S halves (binary-emu). */
  STARVED: 11,
  /** Quanta whose processing took longer than the quantum itself (wall clock). */
  OVERLOADS: 12,
  /** Quanta whose run budget was cut by the load guard. */
  THROTTLED: 13,
  CLIPPED: 14,
  EMU_MS: 15, IDLE_MS: 16,
  FLASH_REVISION: 17,
  /** Recording ring (interleaved stereo float frames). */
  REC_WRITE: 18, REC_READ: 19, REC_DROPPED: 20,
  SCOPE_WRITE: 21,
  /** Command ring (main -> worklet). */
  CMD_WRITE: 22, CMD_READ: 23, CMD_DROPPED: 24,
  /** MIDI-out / monitor ring (worklet -> main). */
  OUT_WRITE: 25, OUT_READ: 26, OUT_DROPPED: 27,
  /** Transport: beats * 1000, bpm * 1000, sequencer step (-1 stopped). */
  BEATS_MILLI: 28, BPM_MILLI: 29, SEQ_STEP: 30,
  /** Busy time of the last report interval in microseconds, the worst quantum in it, and its length in quanta. */
  BUSY_US: 31, WORST_US: 32, INTERVAL_QUANTA: 33,
  JIT_REGIONS: 34, JIT_FAILED: 35,
  EVENTS_LATE: 36, EVENTS_DROPPED: 37,
  LED_SEQ: 38,
  TIMELINE_MILLI: 39,
  COUNT: 64,
} as const;

export const FLAG = { BOOTED: 1, HALTED: 2, CPU1_FAULT: 4, AUDIO_STARTED: 8, PAUSED: 16, MUTED: 32, RECORDING: 64, TRANSPORT: 128, OVERLOADED: 256, TIMELINE: 512 } as const;

// ---- Float32 meter slots --------------------------------------------------------------------------
export const M = { PEAK_L: 0, PEAK_R: 1, RMS_L: 2, RMS_R: 3, HOLD_L: 4, HOLD_R: 5, GAIN: 6, LOAD: 7, LOAD_WORST: 8, COUNT: 16 } as const;

export const SCOPE_FRAMES = 4096;
/** Recording ring capacity in frames (~1.5 s at 44.1 kHz; the main thread drains it every few tens of ms). */
export const REC_FRAMES = 65536;
export const CMD_SLOTS = 1024;
export const CMD_WORDS = 4;   // delayFrames, kind, a, b
export const OUT_SLOTS = 1024;
export const OUT_WORDS = 4;   // frameLo, packed bytes, length, source

/** Sources of entries in the worklet -> main MIDI ring. */
export const OUT_SRC = { DEVICE: 0, SEQUENCER: 1, CLOCK: 2 } as const;

const LCD_PIXELS = LCD_WIDTH * LCD_HEIGHT;
const OFF_HEADER = 0;
const OFF_METERS = OFF_HEADER + H.COUNT * 4;
const OFF_LEDS = OFF_METERS + M.COUNT * 4;
const OFF_LCD = OFF_LEDS + CORE_LED_COUNT * 4 + 4 /* align */;
const OFF_SCOPE = OFF_LCD + LCD_PIXELS * 2;
const OFF_REC = OFF_SCOPE + SCOPE_FRAMES * 4;
const OFF_CMD = OFF_REC + REC_FRAMES * 2 * 4;
const OFF_OUT = OFF_CMD + CMD_SLOTS * CMD_WORDS * 4;
export const SHARED_BYTES = OFF_OUT + OUT_SLOTS * OUT_WORDS * 4;

export interface SharedState {
  buffer: ArrayBufferLike;
  shared: boolean;
  header: Int32Array;
  meters: Float32Array;
  leds: Float32Array;
  lcd: Uint16Array;
  scope: Float32Array;
  rec: Float32Array;
  cmd: Int32Array;
  out: Int32Array;
}

export function sharedArrayBufferAvailable(): boolean {
  return typeof SharedArrayBuffer !== 'undefined';
}

/** Allocate the block (shared when possible, or when `forceShared` is given). */
export function allocateSharedBuffer(forceShared?: boolean): ArrayBufferLike {
  const shared = forceShared ?? sharedArrayBufferAvailable();
  return shared ? new SharedArrayBuffer(SHARED_BYTES) : new ArrayBuffer(SHARED_BYTES);
}

/** Views over a state block. Both sides call this once with the same buffer. */
export function mapSharedState(buffer: ArrayBufferLike, init = false): SharedState {
  if (buffer.byteLength < SHARED_BYTES) throw new Error(`Twin shared state is ${buffer.byteLength} bytes, expected ${SHARED_BYTES}`);
  const s: SharedState = {
    buffer,
    shared: typeof SharedArrayBuffer !== 'undefined' && buffer instanceof SharedArrayBuffer,
    header: new Int32Array(buffer, OFF_HEADER, H.COUNT),
    meters: new Float32Array(buffer, OFF_METERS, M.COUNT),
    leds: new Float32Array(buffer, OFF_LEDS, CORE_LED_COUNT),
    lcd: new Uint16Array(buffer, OFF_LCD, LCD_PIXELS),
    scope: new Float32Array(buffer, OFF_SCOPE, SCOPE_FRAMES),
    rec: new Float32Array(buffer, OFF_REC, REC_FRAMES * 2),
    cmd: new Int32Array(buffer, OFF_CMD, CMD_SLOTS * CMD_WORDS),
    out: new Int32Array(buffer, OFF_OUT, OUT_SLOTS * OUT_WORDS),
  };
  if (init) { s.header[H.MAGIC] = SHARED_MAGIC; s.header[H.VERSION] = SHARED_VERSION; s.header[H.SEQ_STEP] = -1; }
  else if (s.header[H.MAGIC] !== SHARED_MAGIC || s.header[H.VERSION] !== SHARED_VERSION) throw new Error('Twin shared state has the wrong magic/version');
  return s;
}

// Atomics work on SharedArrayBuffer-backed Int32Arrays and (non-atomically, but correctly) on plain ones.
const load = (a: Int32Array, i: number): number => Atomics.load(a, i);
const store = (a: Int32Array, i: number, v: number): void => { Atomics.store(a, i, v); };

/** main -> worklet: queue an event `delayFrames` after the quantum that picks it up. Returns false when full. */
export function pushCommand(s: SharedState, delayFrames: number, kind: number, a: number, b: number): boolean {
  const h = s.header;
  const w = load(h, H.CMD_WRITE), r = load(h, H.CMD_READ);
  if (((w + 1) % CMD_SLOTS) === r) { Atomics.add(h, H.CMD_DROPPED, 1); return false; }
  const o = w * CMD_WORDS;
  s.cmd[o] = delayFrames; s.cmd[o + 1] = kind; s.cmd[o + 2] = a; s.cmd[o + 3] = b;
  store(h, H.CMD_WRITE, (w + 1) % CMD_SLOTS);
  return true;
}
/** worklet: drain queued commands into `sink(delayFrames, kind, a, b)`. Allocation-free. */
export function drainCommands(s: SharedState, sink: { command(delayFrames: number, kind: number, a: number, b: number): void }): number {
  const h = s.header;
  const w = load(h, H.CMD_WRITE);
  let r = load(h, H.CMD_READ), n = 0;
  while (r !== w) {
    const o = r * CMD_WORDS;
    sink.command(s.cmd[o]!, s.cmd[o + 1]!, s.cmd[o + 2]!, s.cmd[o + 3]!);
    r = (r + 1) % CMD_SLOTS;
    n++;
  }
  if (n) store(h, H.CMD_READ, r);
  return n;
}

/** worklet -> main: MIDI leaving the session / sequencer / clock. */
export function pushOut(s: SharedState, frame: number, packed: number, length: number, source: number): boolean {
  const h = s.header;
  const w = load(h, H.OUT_WRITE), r = load(h, H.OUT_READ);
  if (((w + 1) % OUT_SLOTS) === r) { Atomics.add(h, H.OUT_DROPPED, 1); return false; }
  const o = w * OUT_WORDS;
  s.out[o] = frame | 0; s.out[o + 1] = packed; s.out[o + 2] = length; s.out[o + 3] = source;
  store(h, H.OUT_WRITE, (w + 1) % OUT_SLOTS);
  return true;
}
export function drainOut(s: SharedState, sink: (frame: number, packed: number, length: number, source: number) => void): number {
  const h = s.header;
  const w = load(h, H.OUT_WRITE);
  let r = load(h, H.OUT_READ), n = 0;
  while (r !== w) {
    const o = r * OUT_WORDS;
    sink(s.out[o]! >>> 0, s.out[o + 1]!, s.out[o + 2]!, s.out[o + 3]!);
    r = (r + 1) % OUT_SLOTS;
    n++;
  }
  if (n) store(h, H.OUT_READ, r);
  return n;
}

/** worklet: append stereo frames to the recording ring; frames that do not fit are dropped and counted. */
export function pushRecording(s: SharedState, l: Float32Array, r: Float32Array, frames: number): void {
  const h = s.header;
  let w = load(h, H.REC_WRITE);
  const rd = load(h, H.REC_READ);
  const free = (rd - w - 1 + REC_FRAMES) % REC_FRAMES;
  const n = frames <= free ? frames : free;
  if (n < frames) Atomics.add(h, H.REC_DROPPED, frames - n);
  const rec = s.rec;
  for (let i = 0; i < n; i++) {
    rec[2 * w] = l[i]!; rec[2 * w + 1] = r[i]!;
    w = w + 1 === REC_FRAMES ? 0 : w + 1;
  }
  store(h, H.REC_WRITE, w);
}
/** main: copy what the worklet recorded into `target` (interleaved). Returns frames read. */
export function drainRecording(s: SharedState, target: Float32Array): number {
  const h = s.header;
  const w = load(h, H.REC_WRITE);
  let r = load(h, H.REC_READ), n = 0;
  const max = target.length >> 1;
  while (r !== w && n < max) {
    target[2 * n] = s.rec[2 * r]!; target[2 * n + 1] = s.rec[2 * r + 1]!;
    r = r + 1 === REC_FRAMES ? 0 : r + 1;
    n++;
  }
  if (n) store(h, H.REC_READ, r);
  return n;
}

/** worklet: publish an LCD frame under the seqlock. */
export function publishLcd(s: SharedState, frame: Uint16Array, revision: number): void {
  const h = s.header;
  Atomics.add(h, H.LCD_SEQ, 1);          // odd: writing
  s.lcd.set(frame);
  store(h, H.LCD_REVISION, revision);
  Atomics.add(h, H.LCD_SEQ, 1);          // even: stable
}
/** main: copy the LCD into `target` if a consistent frame is available. Returns its revision, or -1 to retry later. */
export function readLcd(s: SharedState, target: Uint16Array): number {
  const h = s.header;
  const before = load(h, H.LCD_SEQ);
  if (before & 1) return -1;
  target.set(s.lcd);
  const revision = load(h, H.LCD_REVISION);
  return load(h, H.LCD_SEQ) === before ? revision : -1;
}

/** Scope ring: the worklet writes the mono mix; the UI reads the most recent `target.length` samples. */
export function pushScope(s: SharedState, l: Float32Array, r: Float32Array, frames: number): void {
  let w = s.header[H.SCOPE_WRITE]!;
  const scope = s.scope;
  for (let i = 0; i < frames; i++) {
    scope[w] = 0.5 * (l[i]! + r[i]!);
    w = w + 1 === SCOPE_FRAMES ? 0 : w + 1;
  }
  store(s.header, H.SCOPE_WRITE, w);
}
export function readScope(s: SharedState, target: Float32Array): void {
  const w = load(s.header, H.SCOPE_WRITE);
  const n = target.length < SCOPE_FRAMES ? target.length : SCOPE_FRAMES;
  let r = (w - n + SCOPE_FRAMES) % SCOPE_FRAMES;
  for (let i = 0; i < n; i++) {
    target[i] = s.scope[r]!;
    r = r + 1 === SCOPE_FRAMES ? 0 : r + 1;
  }
}

export function framesRendered(s: SharedState): number {
  return (load(s.header, H.FRAMES_HI) >>> 0) * 4294967296 + (load(s.header, H.FRAMES_LO) >>> 0);
}

/**
 * Sample-accurate event scheduling for any TwinSession, plus the musical layer that feeds it: transport,
 * MIDI clock, step sequencer, metronome and a timeline (Standard MIDI File) player.
 *
 * Everything here is allocation-free after construction (typed-array heaps and rings), so the same
 * classes run inside the AudioWorklet's process() and in the offline renderer.
 */
import { EV_MIDI, EV_POT, EV_PRESS, EV_TURN, controlEvent, type ControlAction, type TwinSession } from './session.ts';
import { MAX_RENDER_FRAMES } from './emulator.ts';
import { CLOCK_PPQN, MIDI, type TimedMidi } from './midi.ts';

export function packMidi(bytes: ArrayLike<number>, offset = 0, length = Math.min(3, bytes.length - offset)): number {
  return (bytes[offset]! & 0xff) | ((length > 1 ? bytes[offset + 1]! & 0xff : 0) << 8) | ((length > 2 ? bytes[offset + 2]! & 0xff : 0) << 16);
}

/** Fixed-capacity min-heap of events ordered by (frame, insertion order). */
export class EventQueue {
  readonly capacity: number;
  private readonly frames: Float64Array;
  private readonly seqs: Float64Array;
  private readonly kinds: Uint8Array;
  private readonly as: Int32Array;
  private readonly bs: Int32Array;
  private n = 0;
  private seq = 0;
  /** Events refused because the queue was full. */
  dropped = 0;
  /** Fields of the event returned by the last pop(). */
  kind = 0; a = 0; b = 0; frame = 0;

  constructor(capacity = 4096) {
    this.capacity = capacity;
    this.frames = new Float64Array(capacity);
    this.seqs = new Float64Array(capacity);
    this.kinds = new Uint8Array(capacity);
    this.as = new Int32Array(capacity);
    this.bs = new Int32Array(capacity);
  }
  get size(): number { return this.n; }
  clear(): void { this.n = 0; }
  private less(i: number, j: number): boolean {
    const fi = this.frames[i]!, fj = this.frames[j]!;
    return fi < fj || (fi === fj && this.seqs[i]! < this.seqs[j]!);
  }
  private swap(i: number, j: number): void {
    let t = this.frames[i]!; this.frames[i] = this.frames[j]!; this.frames[j] = t;
    t = this.seqs[i]!; this.seqs[i] = this.seqs[j]!; this.seqs[j] = t;
    let k = this.kinds[i]!; this.kinds[i] = this.kinds[j]!; this.kinds[j] = k;
    k = this.as[i]!; this.as[i] = this.as[j]!; this.as[j] = k;
    k = this.bs[i]!; this.bs[i] = this.bs[j]!; this.bs[j] = k;
  }
  push(frame: number, kind: number, a: number, b: number): boolean {
    if (this.n >= this.capacity) { this.dropped++; return false; }
    let i = this.n++;
    this.frames[i] = frame; this.seqs[i] = this.seq++; this.kinds[i] = kind; this.as[i] = a; this.bs[i] = b;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (!this.less(i, p)) break;
      this.swap(i, p);
      i = p;
    }
    return true;
  }
  /** Frame of the earliest event, or Infinity. */
  peekFrame(): number { return this.n > 0 ? this.frames[0]! : Infinity; }
  /** Remove the earliest event into `kind`/`a`/`b`/`frame`. Returns false when empty. */
  pop(): boolean {
    if (this.n === 0) return false;
    this.frame = this.frames[0]!; this.kind = this.kinds[0]!; this.a = this.as[0]!; this.b = this.bs[0]!;
    const last = --this.n;
    if (last > 0) {
      this.frames[0] = this.frames[last]!; this.seqs[0] = this.seqs[last]!; this.kinds[0] = this.kinds[last]!; this.as[0] = this.as[last]!; this.bs[0] = this.bs[last]!;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < last && this.less(l, m)) m = l;
        if (r < last && this.less(r, m)) m = r;
        if (m === i) break;
        this.swap(i, m);
        i = m;
      }
    }
    return true;
  }
}

/**
 * Drives a session on a frame clock and applies queued events at their exact frame by splitting the
 * render at event boundaries.
 */
export class SessionRunner {
  session: TwinSession;
  readonly queue: EventQueue;
  /** Session clock in frames (frames handed to process() since creation / rebase). */
  frame = 0;
  /** Events applied after their due frame because they were scheduled in the past. */
  late = 0;
  /** Real (firmware-produced) frames of the last process() call. */
  lastReal = 0;

  constructor(session: TwinSession, queueCapacity = 4096) {
    this.session = session;
    this.queue = new EventQueue(queueCapacity);
  }
  /** Schedule at an absolute frame of this runner's clock. */
  schedule(frame: number, kind: number, a: number, b: number): boolean {
    if (frame < this.frame) this.late++;
    return this.queue.push(frame, kind, a, b);
  }
  scheduleIn(delayFrames: number, kind: number, a: number, b: number): boolean {
    return this.queue.push(this.frame + (delayFrames > 0 ? delayFrames : 0), kind, a, b);
  }
  /** Schedule a control action by id (allocates: use from setup code, not from the audio callback). */
  scheduleControl(frame: number, controlId: string, action: ControlAction, value?: number): boolean {
    const e = controlEvent(this.session, controlId, action, value);
    return this.schedule(frame, e.kind, e.a, e.b);
  }
  /** Schedule a MIDI message of any length (split into <= 3-byte events at the same frame, order preserved). */
  scheduleMidi(frame: number, bytes: ArrayLike<number>): boolean {
    let ok = true;
    for (let i = 0; i < bytes.length; i += 3) {
      const len = Math.min(3, bytes.length - i);
      ok = this.schedule(frame, EV_MIDI, packMidi(bytes, i, len), len) && ok;
    }
    return ok;
  }

  /** Render `frames` into outL/outR starting at `offset`, applying due events sample-accurately. */
  process(outL: Float32Array, outR: Float32Array | null, frames: number, offset = 0, realtime = false): number {
    const q = this.queue, session = this.session;
    let pos = 0, real = 0;
    while (pos < frames) {
      while (q.peekFrame() <= this.frame + pos) { q.pop(); session.event(q.kind, q.a, q.b); }
      let end = frames;
      const next = q.peekFrame() - this.frame;
      if (next < end) end = Math.ceil(next);
      if (end - pos > MAX_RENDER_FRAMES) end = pos + MAX_RENDER_FRAMES;
      if (end <= pos) end = pos + 1;
      const n = end - pos;
      const block = session.render(n, realtime);
      const l = block.l, r = block.r;
      for (let i = 0, o = offset + pos; i < n; i++, o++) outL[o] = l[i]!;
      if (outR) for (let i = 0, o = offset + pos; i < n; i++, o++) outR[o] = r[i]!;
      real += block.real;
      pos = end;
    }
    this.frame += frames;
    this.lastReal = real;
    return real;
  }
  /** Advance without keeping the audio. */
  run(frames: number, realtime = false): void {
    for (let left = frames; left > 0; left -= MAX_RENDER_FRAMES) {
      const n = left < MAX_RENDER_FRAMES ? left : MAX_RENDER_FRAMES;
      this.process(SCRATCH_L, SCRATCH_R, n, 0, realtime);
    }
  }
}
const SCRATCH_L = new Float32Array(MAX_RENDER_FRAMES);
const SCRATCH_R = new Float32Array(MAX_RENDER_FRAMES);

// ---------------------------------------------------------------------------------------------
// Event scripts (tools, tests, batch evidence)
// ---------------------------------------------------------------------------------------------

export interface ScriptEvent {
  /** Milliseconds from the start of the script (session clock). */
  atMs: number;
  /** Control id (`button.HOME`, `key.07`, `encoder.2`, `pot.MASTER`) — or use `midi`. */
  control?: string;
  /** Raw MIDI bytes into the device's MIDI IN. */
  midi?: number[];
  /** press | release | tap (press + release after holdMs) | turn (value = clicks) | set (value = 0..1). */
  action?: ControlAction | 'tap';
  value?: number;
  holdMs?: number;
}

/** Queue a script on a runner, relative to the runner's current frame. Returns the frame of the last event. */
export function scheduleScript(runner: SessionRunner, script: readonly ScriptEvent[]): { endFrame: number; events: number } {
  const sr = runner.session.sampleRate;
  const base = runner.frame;
  let endFrame = base, events = 0;
  const at = (ms: number) => base + Math.round((ms * sr) / 1000);
  script.forEach((ev, index) => {
    if (!(ev.atMs >= 0)) throw Object.assign(new Error(`script[${index}]: atMs must be >= 0`), { code: 'invalid_input' });
    const frame = at(ev.atMs);
    let ok = true, last = frame;
    if (ev.midi && ev.midi.length) ok = runner.scheduleMidi(frame, ev.midi);
    else if (ev.control) {
      const action = ev.action ?? 'tap';
      if (action === 'tap') {
        last = at(ev.atMs + (ev.holdMs ?? 80));
        ok = runner.scheduleControl(frame, ev.control, 'press') && runner.scheduleControl(last, ev.control, 'release');
      } else ok = runner.scheduleControl(frame, ev.control, action, ev.value);
    } else throw Object.assign(new Error(`script[${index}]: needs "control" or "midi"`), { code: 'invalid_input' });
    if (!ok) throw Object.assign(new Error(`script[${index}]: the event queue is full (${runner.queue.capacity} events)`), { code: 'queue_full' });
    if (last > endFrame) endFrame = last;
    events++;
  });
  return { endFrame, events };
}

/** Render `frames` offline into new buffers (deterministic: no wall clock involved). */
export function renderOffline(runner: SessionRunner, frames: number): { l: Float32Array; r: Float32Array; realFrames: number } {
  const l = new Float32Array(frames), r = new Float32Array(frames);
  let real = 0;
  for (let o = 0; o < frames; o += 128) real += runner.process(l, r, Math.min(128, frames - o), o, false);
  return { l, r, realFrames: real };
}

// ---------------------------------------------------------------------------------------------
// Transport, clock, sequencer, metronome, timeline player
// ---------------------------------------------------------------------------------------------

export const SEQ_STEPS = 16;

/**
 * The musical layer. Call `advance(frames)` before `runner.process(...)` each quantum: it schedules the
 * notes, clock ticks and timeline events that fall inside [runner.frame, runner.frame + frames) at their
 * exact frames, and records where metronome clicks start so `mixClick` can render them.
 */
export class Musician {
  readonly runner: SessionRunner;
  readonly sampleRate: number;
  bpm = 120;
  playing = false;
  /** Position in beats since start (continues on `continue`). */
  beats = 0;

  // step sequencer
  seqEnabled = false;
  readonly seqNote = new Uint8Array(SEQ_STEPS).fill(60);
  readonly seqVelocity = new Uint8Array(SEQ_STEPS).fill(100);
  readonly seqOn = new Uint8Array(SEQ_STEPS);
  seqLength = SEQ_STEPS;
  seqStepsPerBeat = 4;
  seqGate = 0.5;
  seqChannel = 1;
  /** Step that sounded last (for the UI), -1 when stopped. */
  seqStep = -1;
  private seqHeld = -1;

  // MIDI clock out
  sendClock = false;
  /** Realtime bytes (clock / start / stop / continue) to forward to external MIDI outputs: (status, frame). */
  onRealtimeOut: ((status: number, frame: number) => void) | null = null;
  /** Every message the sequencer / timeline sends to the session, for the monitor and MIDI thru: (packed, len, frame). */
  onNoteOut: ((packed: number, length: number, frame: number) => void) | null = null;

  // metronome
  metronome = false;
  clickGain = 0.25;
  beatsPerBar = 4;
  private clickLeft = 0;
  private clickPhase = 0;
  private clickFreq = 1000;
  private clickStartOffset = -1;
  private clickAccent = false;

  // timeline
  private tlFrames: Float64Array = new Float64Array(0);
  private tlPacked: Int32Array = new Int32Array(0);
  private tlLen: Uint8Array = new Uint8Array(0);
  private tlCount = 0;
  private tlIndex = 0;
  private tlStartFrame = 0;
  tlPlaying = false;
  tlLoop = false;
  private tlDurationFrames = 0;

  constructor(runner: SessionRunner, sampleRate: number = runner.session.sampleRate) {
    this.runner = runner;
    this.sampleRate = sampleRate;
  }

  private realtime(status: number, frame: number): void {
    if (this.sendClock) {
      this.runner.schedule(frame, EV_MIDI, status, 1);
      if (this.onRealtimeOut) this.onRealtimeOut(status, frame);
    }
  }
  start(): void { this.beats = 0; this.playing = true; this.seqStep = -1; this.realtime(MIDI.START, this.runner.frame); }
  continue(): void { if (!this.playing) { this.playing = true; this.realtime(MIDI.CONTINUE, this.runner.frame); } }
  stop(): void {
    if (!this.playing) return;
    this.playing = false;
    this.seqStep = -1;
    this.releaseHeld(this.runner.frame);
    this.realtime(MIDI.STOP, this.runner.frame);
  }
  private releaseHeld(frame: number): void {
    if (this.seqHeld >= 0) {
      const packed = (0x80 | ((this.seqChannel - 1) & 15)) | (this.seqHeld << 8);
      this.runner.schedule(frame, EV_MIDI, packed, 3);
      if (this.onNoteOut) this.onNoteOut(packed, 3, frame);
      this.seqHeld = -1;
    }
  }

  /** Load a timeline (off the audio thread: this allocates). Events must be sorted by time. */
  loadTimeline(events: readonly TimedMidi[]): void {
    let count = 0;
    for (const e of events) count += Math.ceil(e.bytes.length / 3);
    this.tlFrames = new Float64Array(count); this.tlPacked = new Int32Array(count); this.tlLen = new Uint8Array(count);
    let k = 0, end = 0;
    for (const e of events) {
      const f = Math.round(e.seconds * this.sampleRate);
      for (let i = 0; i < e.bytes.length; i += 3) {
        const len = Math.min(3, e.bytes.length - i);
        this.tlFrames[k] = f; this.tlPacked[k] = packMidi(e.bytes, i, len); this.tlLen[k] = len; k++;
      }
      if (f > end) end = f;
    }
    this.tlCount = k; this.tlIndex = 0; this.tlDurationFrames = end; this.tlPlaying = false;
  }
  playTimeline(): void { this.tlIndex = 0; this.tlStartFrame = this.runner.frame; this.tlPlaying = this.tlCount > 0; }
  stopTimeline(): void {
    if (!this.tlPlaying) return;
    this.tlPlaying = false;
    // all notes off on every channel the device may be holding
    for (let ch = 0; ch < 16; ch++) this.runner.schedule(this.runner.frame, EV_MIDI, (0xb0 | ch) | (123 << 8), 3);
  }
  get timelineSeconds(): number { return this.tlDurationFrames / this.sampleRate; }
  get timelinePosition(): number { return this.tlPlaying ? (this.runner.frame - this.tlStartFrame) / this.sampleRate : 0; }

  advance(frames: number): void {
    const runner = this.runner;
    const f0 = runner.frame;
    this.clickStartOffset = -1;

    if (this.tlPlaying) {
      const rel1 = f0 + frames - this.tlStartFrame;
      while (this.tlIndex < this.tlCount && this.tlFrames[this.tlIndex]! < rel1) {
        const i = this.tlIndex++;
        const frame = this.tlStartFrame + this.tlFrames[i]!;
        runner.schedule(frame, EV_MIDI, this.tlPacked[i]!, this.tlLen[i]!);
        if (this.onNoteOut) this.onNoteOut(this.tlPacked[i]!, this.tlLen[i]!, frame);
      }
      if (this.tlIndex >= this.tlCount && rel1 > this.tlDurationFrames) {
        if (this.tlLoop) { this.tlIndex = 0; this.tlStartFrame = f0 + frames; } else this.tlPlaying = false;
      }
    }

    if (!this.playing) return;
    const framesPerBeat = (60 * this.sampleRate) / this.bpm;
    const b0 = this.beats, b1 = b0 + frames / framesPerBeat;
    const frameOfBeat = (beat: number) => f0 + Math.round((beat - b0) * framesPerBeat);
    const EPS = 1e-9;

    // MIDI clock: 24 ticks per beat, tick k at beat k / 24
    if (this.sendClock) {
      for (let k = Math.ceil(b0 * CLOCK_PPQN - EPS); k / CLOCK_PPQN < b1 - EPS; k++) this.realtime(MIDI.CLOCK, frameOfBeat(k / CLOCK_PPQN));
    }
    // metronome: one click per beat (at most one start per quantum at sane tempos)
    for (let k = Math.ceil(b0 - EPS); k < b1 - EPS; k++) {
      if (this.metronome) { this.clickStartOffset = frameOfBeat(k) - f0; this.clickAccent = k % this.beatsPerBar === 0; }
    }
    // step sequencer
    if (this.seqEnabled) {
      const spb = this.seqStepsPerBeat;
      for (let k = Math.ceil(b0 * spb - EPS); k / spb < b1 - EPS; k++) {
        const frame = frameOfBeat(k / spb);
        const step = ((k % this.seqLength) + this.seqLength) % this.seqLength;
        this.releaseHeld(frame);
        this.seqStep = step;
        if (this.seqOn[step]) {
          const note = this.seqNote[step]! & 127, ch = (this.seqChannel - 1) & 15;
          const on = (0x90 | ch) | (note << 8) | ((this.seqVelocity[step]! & 127) << 16);
          const off = (0x80 | ch) | (note << 8);
          const offFrame = frame + Math.max(1, Math.round((framesPerBeat / spb) * this.seqGate));
          runner.schedule(frame, EV_MIDI, on, 3);
          runner.schedule(offFrame, EV_MIDI, off, 3);
          if (this.onNoteOut) { this.onNoteOut(on, 3, frame); this.onNoteOut(off, 3, offFrame); }
        }
      }
    }
    this.beats = b1;
  }

  /** Add the metronome click to the output (call after the session audio is in the buffers). */
  mixClick(outL: Float32Array, outR: Float32Array | null, frames: number, offset = 0): void {
    if (this.clickLeft <= 0 && this.clickStartOffset < 0) return;
    const sr = this.sampleRate, len = Math.round(sr * 0.03);
    for (let i = 0; i < frames; i++) {
      if (i === this.clickStartOffset) { this.clickLeft = len; this.clickPhase = 0; this.clickFreq = this.clickAccent ? 1500 : 1000; }
      if (this.clickLeft > 0) {
        const env = this.clickLeft / len;
        const v = Math.sin(this.clickPhase) * env * env * this.clickGain;
        this.clickPhase += (2 * Math.PI * this.clickFreq) / sr;
        this.clickLeft--;
        outL[offset + i] = outL[offset + i]! + v;
        if (outR) outR[offset + i] = outR[offset + i]! + v;
      }
    }
    this.clickStartOffset = -1;
  }
}

export { EV_MIDI, EV_POT, EV_PRESS, EV_TURN };

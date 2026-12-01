/**
 * Offline rendering (pure, reproducible): a graph + a MIDI event script -> float buffers -> WAV bytes.
 * The same input always produces identical bytes (no time, no randomness outside the seeded kernels,
 * no dither).
 */
import type { DspGraph } from '@fm1box/project-model';
import type { StereoBuffer } from './analysis';
import { compileGraph, type CompileOptions, type Finding, type Plan } from './compiler';
import { GraphProcessor } from './processor';

/**
 * One scripted performance event at time `t` (seconds from the start): note on/off (note 0..127,
 * velocity 1..127, default 100), CC (controller and value 0..127), pitch bend (-1..1), a parameter or
 * preset change (graph parameter ids or "node.param" keys), or all notes off.
 */
export type MidiEvent =
  | { t: number; type: 'noteOn'; note: number; velocity?: number }
  | { t: number; type: 'noteOff'; note: number }
  | { t: number; type: 'cc'; controller: number; value: number }
  | { t: number; type: 'bend'; value: number }
  | { t: number; type: 'param'; id: string; value: number }
  | { t: number; type: 'preset'; values: Record<string, number> }
  | { t: number; type: 'allNotesOff' };

/** Times are seconds from the start. Events take effect at the next control-block boundary (as on the device). */
export interface MidiScript {
  /** Length of the render in seconds. */
  duration: number;
  events: MidiEvent[];
}

/** Convenience: a note-on / note-off pair. */
export function note(t: number, pitch: number, duration: number, velocity = 100): MidiEvent[] {
  return [{ t, type: 'noteOn', note: pitch, velocity }, { t: t + duration, type: 'noteOff', note: pitch }];
}

/** Options of `renderGraph`: compile options plus render settings. */
export interface RenderOptions extends CompileOptions {
  /** Frames per process() call (default 128, the device block). Does not change the output. */
  blockSize?: number;
  /** Sample data per slot. */
  sampleData?: Record<number, { data: ArrayLike<number>; rate: number }>;
  /** Initial parameter values applied before the first block (graph param ids or "node.param"). */
  preset?: Record<string, number>;
}

/** Thrown when a render cannot run: the graph does not compile (`findings` holds why) or the duration is invalid (`findings` empty). */
export class RenderError extends Error {
  constructor(message: string, readonly findings: Finding[]) {
    super(message);
    this.name = 'RenderError';
  }
}

/** Longest offline render, in seconds (10 minutes); longer scripts are rejected with RenderError. */
export const MAX_RENDER_SECONDS = 600;

/**
 * Render an already compiled plan for `script.duration` seconds. Events are applied in time order (ties keep
 * script order) at the control-block boundary at or after their time. Throws RenderError for a duration
 * outside (0, MAX_RENDER_SECONDS].
 */
export function renderPlan(plan: Plan, script: MidiScript, opts: Pick<RenderOptions, 'blockSize' | 'sampleData' | 'preset'> = {}): StereoBuffer {
  if (!(script.duration > 0) || script.duration > MAX_RENDER_SECONDS) throw new RenderError(`Render duration must be between 0 and ${MAX_RENDER_SECONDS} s (got ${script.duration})`, []);
  const proc = new GraphProcessor(plan);
  for (const [slot, s] of Object.entries(opts.sampleData ?? {})) proc.setSample(Number(slot), s.data, s.rate);
  if (opts.preset) proc.loadPreset(opts.preset);
  const sr = plan.sampleRate, Q = plan.quantum;
  const frames = Math.round(script.duration * sr);
  const left = new Float32Array(frames), right = new Float32Array(frames);
  // stable sort by time: simultaneous events keep script order
  const events = script.events.map((e, i) => ({ e, i, at: Math.max(0, Math.round(e.t * sr)) })).sort((a, b) => a.at - b.at || a.i - b.i);
  const block = Math.max(Q, Math.floor((opts.blockSize ?? 128) / Q) * Q);
  const bl = new Float32Array(block), br = new Float32Array(block);
  let next = 0;
  for (let at = 0; at < frames;) {
    // dispatch everything due at or before this quantum boundary, then render up to the next event's quantum
    while (next < events.length && events[next]!.at <= at) dispatch(proc, events[next++]!.e);
    let n = Math.min(block, frames - at);
    if (next < events.length) {
      const due = Math.ceil(events[next]!.at / Q) * Q;
      if (due - at < n) n = Math.max(Q, due - at);
    }
    n = Math.min(n, frames - at);
    proc.process(bl, br, n);
    left.set(bl.subarray(0, n), at);
    right.set(br.subarray(0, n), at);
    at += n;
  }
  return { left, right, sampleRate: sr };
}

function dispatch(proc: GraphProcessor, e: MidiEvent): void {
  switch (e.type) {
    case 'noteOn': proc.noteOn(e.note, e.velocity ?? 100); break;
    case 'noteOff': proc.noteOff(e.note); break;
    case 'cc': proc.cc(e.controller, e.value); break;
    case 'bend': proc.pitchBend(e.value); break;
    case 'param': proc.setParam(e.id, e.value); break;
    case 'preset': proc.loadPreset(e.values); break;
    case 'allNotesOff': proc.allNotesOff(); break;
  }
}

/** Compile and render a graph. Throws RenderError (with the validation findings) when it does not compile. */
export function renderGraph(graph: DspGraph, script: MidiScript, opts: RenderOptions = {}): StereoBuffer & { findings: Finding[] } {
  const samples = opts.samples ?? Object.fromEntries(Object.entries(opts.sampleData ?? {}).map(([slot, s]) => [slot, { frames: s.data.length, rate: s.rate }]));
  const compiled = compileGraph(graph, { ...opts, samples });
  if (!compiled.plan) {
    const errors = compiled.findings.filter((f) => f.severity === 'error');
    throw new RenderError(`Graph "${graph.name}" does not compile: ${errors.slice(0, 3).map((f) => f.message).join('; ')}`, compiled.findings);
  }
  return { ...renderPlan(compiled.plan, script, opts), findings: compiled.findings };
}

// ---------------------------------------------------------------------------------------------
// WAV
// ---------------------------------------------------------------------------------------------

/** Encode as PCM WAV (16- or 24-bit, stereo). Samples are scaled by 2^(bits-1), rounded to nearest and saturated. */
export function encodeWav(buf: StereoBuffer, bits: 16 | 24 = 16): Uint8Array {
  const frames = buf.left.length, bytesPer = bits / 8, dataBytes = frames * 2 * bytesPer;
  const out = new Uint8Array(44 + dataBytes);
  const dv = new DataView(out.buffer);
  const ascii = (at: number, s: string) => { for (let i = 0; i < s.length; i++) out[at + i] = s.charCodeAt(i); };
  ascii(0, 'RIFF'); dv.setUint32(4, 36 + dataBytes, true); ascii(8, 'WAVE'); ascii(12, 'fmt ');
  dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 2, true);
  dv.setUint32(24, buf.sampleRate, true); dv.setUint32(28, buf.sampleRate * 2 * bytesPer, true);
  dv.setUint16(32, 2 * bytesPer, true); dv.setUint16(34, bits, true);
  ascii(36, 'data'); dv.setUint32(40, dataBytes, true);
  const scale = bits === 16 ? 32768 : 8388608, max = scale - 1, min = -scale;
  let at = 44;
  for (let i = 0; i < frames; i++) {
    for (let ch = 0; ch < 2; ch++) {
      const x = ch === 0 ? buf.left[i]! : buf.right[i]!;
      let q = Math.round(x * scale);
      if (!(q >= min)) q = min; // also catches NaN
      if (q > max) q = max;
      if (bits === 16) { dv.setInt16(at, q, true); at += 2; }
      else { out[at] = q & 255; out[at + 1] = (q >> 8) & 255; out[at + 2] = (q >> 16) & 255; at += 3; }
    }
  }
  return out;
}

/** Decode PCM 16/24-bit or 32-bit float WAV (mono is duplicated to both channels). */
export function decodeWav(bytes: Uint8Array): StereoBuffer {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (at: number) => String.fromCharCode(bytes[at]!, bytes[at + 1]!, bytes[at + 2]!, bytes[at + 3]!);
  if (bytes.length < 44 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new Error('Not a RIFF/WAVE file');
  let format = 0, channels = 0, sampleRate = 0, bits = 0, dataAt = -1, dataLen = 0;
  for (let at = 12; at + 8 <= bytes.length;) {
    const id = tag(at), size = dv.getUint32(at + 4, true);
    if (id === 'fmt ') {
      format = dv.getUint16(at + 8, true); channels = dv.getUint16(at + 10, true);
      sampleRate = dv.getUint32(at + 12, true); bits = dv.getUint16(at + 22, true);
      if (format === 0xfffe && size >= 26) format = dv.getUint16(at + 32, true);
    } else if (id === 'data') { dataAt = at + 8; dataLen = Math.min(size, bytes.length - dataAt); }
    at += 8 + size + (size & 1);
  }
  if (dataAt < 0 || !channels) throw new Error('WAV has no fmt/data chunk');
  if (!((format === 1 && (bits === 16 || bits === 24)) || (format === 3 && bits === 32))) throw new Error(`Unsupported WAV format (tag ${format}, ${bits} bits); use 16/24-bit PCM or 32-bit float`);
  const bytesPer = bits / 8, frames = Math.floor(dataLen / (bytesPer * channels));
  const left = new Float32Array(frames), right = new Float32Array(frames);
  for (let i = 0; i < frames; i++) {
    for (let ch = 0; ch < Math.min(2, channels); ch++) {
      const at = dataAt + (i * channels + ch) * bytesPer;
      let x: number;
      if (format === 3) x = dv.getFloat32(at, true);
      else if (bits === 16) x = dv.getInt16(at, true) / 32768;
      else x = ((bytes[at]! | (bytes[at + 1]! << 8) | ((bytes[at + 2]! << 24) >> 8)) as number) / 8388608;
      if (ch === 0) left[i] = x; else right[i] = x;
    }
    if (channels === 1) right[i] = left[i]!;
  }
  return { left, right, sampleRate };
}

/**
 * Convert to the device block format: interleaved stereo, signed Q23 in int32 (rounded to nearest,
 * saturated). Mirrors `fm1box_q23()` in the emitted C exactly.
 */
export function toQ23Interleaved(buf: StereoBuffer): Int32Array {
  const frames = buf.left.length, out = new Int32Array(frames * 2);
  for (let i = 0; i < frames; i++) {
    out[2 * i] = q23(buf.left[i]!);
    out[2 * i + 1] = q23(buf.right[i]!);
  }
  return out;
}
function q23(x: number): number {
  const y = Math.fround(x * 8388608);
  if (!(y > -8388608)) return -8388608;
  if (y >= 8388607) return 8388607;
  return Math.trunc(Math.fround(y + (y >= 0 ? 0.5 : -0.5)));
}

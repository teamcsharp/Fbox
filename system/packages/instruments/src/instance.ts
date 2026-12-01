/**
 * Per-instance memory layout helpers shared by the graph compiler, the VM, the C emitter and the test
 * harness, so all of them size and initialise kernel state identically.
 */
import type { CheckedKernel } from './lang';
import type { KernelFn, SampleRes } from './runtime';
import { EMPTY_SAMPLE, SAMPLE_SLOTS } from './runtime';

/**
 * Frames of each declared buffer for the given (static) parameter values. An `msParam` buffer gets
 * ceil(ms · sampleRate / 1000) + 4 frames (the parameter clamped to its range, plus 4 spare frames).
 */
export function bufferFrames(k: CheckedKernel, params: Record<string, number>, sampleRate: number): number[] {
  return (k.def.buffers ?? []).map((b) => {
    if (b.frames) return b.frames;
    const p = k.def.params.find((x) => x.id === b.msParam)!;
    const ms = Math.min(p.max, Math.max(p.min, params[p.id] ?? p.default));
    return Math.ceil((ms * sampleRate) / 1000) + 4;
  });
}

/** Deterministic PRNG seed for `init: 'seed'` state fields; differs per node and per voice so voices decorrelate. */
export function instanceSeed(nodeIndex: number, voice: number): number {
  return (Math.imul(nodeIndex + 1, 0x9e3779b1) ^ Math.imul(voice + 1, 0x85ebca6b) ^ 0x1234567) | 0;
}

/**
 * Slot counts of one instance (excluding buffer storage): f32 state fields, i32 slots (i32 state plus an
 * (offset, length) pair per buffer), control-vector slots and audio-port entries.
 */
export interface InstanceSizes { floats: number; ints: number; control: number; audio: number }
/** Region sizes one instance of `k` needs; see `InstanceSizes`. */
export function instanceSizes(k: CheckedKernel): InstanceSizes {
  return {
    floats: k.layout.floats.length,
    ints: k.layout.ints.length + 2 * k.layout.buffers.length,
    control: k.layout.control.length,
    audio: k.layout.audio.length,
  };
}

/**
 * Reset the state of one instance in place: state fields to their `init` values (`seed` fields to `seed`),
 * buffer (offset, length) pairs written after the i32 state, and buffer contents zeroed.
 * `bufOffsets[i]` is the absolute offset in F of buffer i, `bufLens[i]` its length in frames.
 */
export function resetInstance(
  k: CheckedKernel, F: Float32Array, I: Int32Array, fo: number, io: number, bufOffsets: ArrayLike<number>, bufLens: ArrayLike<number>, seed: number,
): void {
  const state = k.def.state ?? [];
  let fi = 0, ii = 0;
  for (let s = 0; s < state.length; s++) {
    const st = state[s]!;
    if (st.type === 'f32') F[fo + fi++] = typeof st.init === 'number' ? st.init : 0;
    else I[io + ii++] = st.init === 'seed' ? seed : typeof st.init === 'number' ? st.init : 0;
  }
  for (let b = 0; b < k.layout.buffers.length; b++) {
    const at = bufOffsets[b]!, len = bufLens[b]!;
    I[io + ii++] = at;
    I[io + ii++] = len;
    F.fill(0, at, at + len);
  }
}

/** Options of `KernelHarness`. */
export interface HarnessOptions {
  /** Hz; default 44100. */
  sampleRate?: number;
  /** Maximum frames per run() call (block size of render()); default 32. */
  quantum?: number;
  /** Initial parameter values by id (defaults for the rest); static ones also size the buffers. */
  params?: Record<string, number>;
  /** Value of `init: 'seed'` state fields; default `instanceSeed(0, 0)`. */
  seed?: number;
}

/** Runs one kernel instance in isolation (unit tests, equivalence tests, node previews). */
export class KernelHarness {
  readonly F: Float32Array;
  readonly I: Int32Array;
  readonly C: Float32Array;
  readonly A: Float32Array;
  readonly P: Int32Array;
  readonly R: SampleRes[] = new Array(SAMPLE_SLOTS).fill(EMPTY_SAMPLE);
  readonly sampleRate: number;
  readonly quantum: number;
  private bufOff: number[] = [];
  private bufLen: number[];
  private seed: number;

  constructor(readonly kernel: CheckedKernel, private fn: KernelFn, opts: HarnessOptions = {}) {
    this.sampleRate = opts.sampleRate ?? 44100;
    this.quantum = opts.quantum ?? 32;
    this.seed = opts.seed ?? instanceSeed(0, 0);
    const sizes = instanceSizes(kernel);
    const params: Record<string, number> = {};
    for (const p of kernel.def.params) params[p.id] = opts.params?.[p.id] ?? p.default;
    this.bufLen = bufferFrames(kernel, params, this.sampleRate);
    let total = sizes.floats;
    for (const len of this.bufLen) { this.bufOff.push(total); total += len; }
    this.F = new Float32Array(Math.max(1, total));
    this.I = new Int32Array(Math.max(1, sizes.ints));
    this.C = new Float32Array(Math.max(1, sizes.control));
    this.A = new Float32Array(Math.max(1, sizes.audio) * this.quantum);
    this.P = new Int32Array(Math.max(1, sizes.audio));
    for (let i = 0; i < sizes.audio; i++) this.P[i] = i * this.quantum;
    kernel.layout.control.forEach((c, i) => {
      if (c.role === 'param') this.C[i] = params[c.id]!;
      else if (c.role === 'in') this.C[i] = kernel.def.inputs.find((p) => p.id === c.id)!.default ?? 0;
    });
    this.reset();
  }

  /** Restore the initial state and clear all audio buffers (control values are kept). */
  reset(): void {
    resetInstance(this.kernel, this.F, this.I, 0, 0, this.bufOff, this.bufLen, this.seed);
    this.A.fill(0);
  }
  private ctl(id: string, role?: 'out'): number {
    const i = this.kernel.layout.control.findIndex((c) => c.id === id && (role ? c.role === 'out' : c.role !== 'out'));
    if (i < 0) throw new Error(`${this.kernel.def.id} has no control "${id}"`);
    return i;
  }
  /** Set a parameter or a control/event input. */
  set(id: string, value: number): this {
    this.C[this.ctl(id)] = value;
    return this;
  }
  /** Read a control/event output. */
  get(id: string): number {
    return this.C[this.ctl(id, 'out')]!;
  }
  /** The block buffer of an audio port (inputs: fill before run(); outputs: read after). */
  audio(id: string): Float32Array {
    const i = this.kernel.layout.audio.findIndex((a) => a.id === id);
    if (i < 0) throw new Error(`${this.kernel.def.id} has no audio port "${id}"`);
    return this.A.subarray(i * this.quantum, (i + 1) * this.quantum);
  }
  /** Write a host-fed state field (what the VM does on note/CC events). */
  poke(field: string, value: number): this {
    const fi = this.kernel.layout.floats.indexOf(field);
    if (fi >= 0) this.F[fi] = value;
    else {
      const ii = this.kernel.layout.ints.indexOf(field);
      if (ii < 0) throw new Error(`${this.kernel.def.id} has no state field "${field}"`);
      this.I[ii] = value;
    }
    return this;
  }
  /** Run the kernel once over `frames` (≤ quantum) frames of the port buffers. */
  run(frames: number = this.quantum): void {
    this.fn(this.F, this.I, 0, 0, this.C, 0, this.A, this.P, 0, frames, Math.fround(this.sampleRate), this.R);
  }
  /**
   * Render `frames` of one audio output. `input(port, frame)` feeds audio inputs; `each(block, frame)` runs
   * before every block (to change controls over time).
   */
  render(out: string, frames: number, input?: (port: string, frame: number) => number, each?: (block: number, frame: number) => void): Float32Array {
    const res = new Float32Array(frames);
    const ins = this.kernel.layout.audio.filter((a) => a.role === 'in').map((a) => ({ id: a.id, buf: this.audio(a.id) }));
    const o = this.audio(out);
    for (let at = 0, block = 0; at < frames; at += this.quantum, block++) {
      const n = Math.min(this.quantum, frames - at);
      each?.(block, at);
      if (input) for (const p of ins) for (let i = 0; i < n; i++) p.buf[i] = input(p.id, at + i);
      this.run(n);
      res.set(o.subarray(0, n), at);
    }
    return res;
  }
  /** Run blocks and collect one control output per block. */
  renderControl(out: string, blocks: number, each?: (block: number) => void): Float32Array {
    const res = new Float32Array(blocks);
    for (let b = 0; b < blocks; b++) {
      each?.(b);
      this.run();
      res[b] = this.get(out);
    }
    return res;
  }
}

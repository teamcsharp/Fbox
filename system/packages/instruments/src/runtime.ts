/**
 * Calling convention shared by the generated host kernels, the IR interpreter and the graph VM.
 *
 *   F  float32 state and delay-line memory        fo  first float state field of this instance
 *   I  int32 state; after the declared i32 fields come (offset into F, length) pairs per buffer   io
 *   C  control bus: params, control/event inputs, control/event outputs of this instance          co
 *   A  audio buffers (one quantum each)           P[po + k] = offset in A of audio port k (inputs, then outputs)
 *   n  frames in this block (<= quantum)          sr  sample rate (float32-exact)
 *   R  sample slots
 */
export interface SampleRes {
  /** Mono samples, already quantised to 16-bit steps (k / 32768) so host and target read identical values. */
  data: Float32Array;
  frames: number;
  /** Native sample rate of the recording. */
  rate: number;
}

export type KernelFn = (
  F: Float32Array, I: Int32Array, fo: number, io: number, C: Float32Array, co: number,
  A: Float32Array, P: Int32Array, po: number, n: number, sr: number, R: SampleRes[],
) => void;

export const EMPTY_SAMPLE: SampleRes = { data: new Float32Array(2), frames: 0, rate: 44100 };
export const SAMPLE_SLOTS = 128;

/** Quantise float samples to the 16-bit grid used on the target. */
export function quantizeSample(data: ArrayLike<number>, rate: number): SampleRes {
  const out = new Float32Array(Math.max(2, data.length));
  for (let i = 0; i < data.length; i++) {
    const q = Math.max(-32768, Math.min(32767, Math.round(data[i]! * 32768)));
    out[i] = q / 32768;
  }
  return { data: out, frames: data.length, rate };
}

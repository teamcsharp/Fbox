/**
 * Read-only lookup tables shared by the kernels. They are computed once on the host (deterministic V8
 * math) and emitted as float literals into the C library, so host and target read identical values.
 */
import type { TableDef } from './lang';

/** Entries per sine cycle in the `sine` table (the table has SINE_SIZE + 1 entries; the last is a guard copy of the first). */
export const SINE_SIZE = 1024;
/** Single-cycle frames in the built-in `wavetable` (sine, warm, triangle, soft saw, saw, square, 25 % pulse, formant). */
export const WT_FRAMES = 8;
/** Samples per wavetable frame; each frame is stored with one extra guard sample (WT_SIZE + 1 entries). */
export const WT_SIZE = 256;

function sineTable(): Float32Array {
  const t = new Float32Array(SINE_SIZE + 1);
  for (let i = 0; i <= SINE_SIZE; i++) t[i] = Math.sin((2 * Math.PI * i) / SINE_SIZE);
  // exact symmetry points (keeps DC at zero and the zero crossings exact)
  t[0] = 0; t[SINE_SIZE / 2] = 0; t[SINE_SIZE] = 0; t[SINE_SIZE / 4] = 1; t[(3 * SINE_SIZE) / 4] = -1;
  return t;
}

/** 2^(i - 64) for i in 0..127: the exponent part of exp2(). */
function pow2Table(): Float32Array {
  const t = new Float32Array(128);
  for (let i = 0; i < 128; i++) t[i] = Math.pow(2, i - 64);
  return t;
}

/**
 * Built-in wavetable: 8 single-cycle frames of 256 samples (+1 guard sample each), additive with at most
 * 24 harmonics. Not mip-mapped: notes above ~900 Hz alias for the brighter frames.
 */
function waveTable(): Float32Array {
  const frames: ((h: number) => number)[] = [
    (h) => (h === 1 ? 1 : 0),                                             // sine
    (h) => (h === 1 ? 1 : h === 2 ? 0.5 : h === 3 ? 0.2 : 0),             // warm
    (h) => (h % 2 === 1 && h <= 15 ? ((h >> 1) % 2 ? -1 : 1) / (h * h) : 0), // triangle
    (h) => (h <= 8 ? 1 / (h * Math.sqrt(h)) : 0),                         // soft saw
    (h) => (h <= 24 ? 1 / h : 0),                                         // saw
    (h) => (h % 2 === 1 && h <= 23 ? 1 / h : 0),                          // square
    (h) => (h <= 24 ? Math.sin(Math.PI * h * 0.25) / h : 0),              // 25 % pulse
    (h) => (h <= 24 ? Math.exp(-((h - 7) * (h - 7)) / 6) + 0.3 / h : 0),  // formant
  ];
  const t = new Float32Array(WT_FRAMES * (WT_SIZE + 1));
  frames.forEach((amp, f) => {
    const w = new Float64Array(WT_SIZE);
    let peak = 0;
    for (let i = 0; i < WT_SIZE; i++) {
      let v = 0;
      for (let h = 1; h <= 24; h++) {
        const a = amp(h);
        if (a !== 0) v += a * Math.sin((2 * Math.PI * h * i) / WT_SIZE);
      }
      w[i] = v;
      peak = Math.max(peak, Math.abs(v));
    }
    const base = f * (WT_SIZE + 1);
    for (let i = 0; i < WT_SIZE; i++) t[base + i] = w[i]! / peak;
    t[base + WT_SIZE] = t[base]!;
  });
  return t;
}

let cached: TableDef[] | null = null;
/**
 * The library tables `sine` (1025 entries), `pow2` (128 entries, 2^(i-64)) and `wavetable` (8 × 257),
 * computed once and cached. On the target they cost 4 bytes per entry of read-only data.
 */
export function kernelTables(): TableDef[] {
  cached ??= [
    { id: 'sine', data: sineTable() },
    { id: 'pow2', data: pow2Table() },
    { id: 'wavetable', data: waveTable() },
  ];
  return cached;
}

/** Tables keyed by id, for the generated host kernels. */
export const TABLES: Record<string, Float32Array> = Object.fromEntries(kernelTables().map((t) => [t.id, t.data]));

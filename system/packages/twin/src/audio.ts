/**
 * Audio utilities shared by the worklet, the headless worker and the UI: WAV codec, level/clipping
 * analysis, a radix-2 FFT for spectrum peaks, and an allocation-free running meter.
 * Pure: no DOM, no node:.
 */

export interface WavData { sampleRate: number; channels: Float32Array[]; bitsPerSample: number }

/** Encode float channels as a RIFF/WAVE file: 16-bit PCM (default, TPDF-free plain rounding) or 32-bit float. */
export function encodeWav(channels: readonly Float32Array[], sampleRate: number, format: 'pcm16' | 'float32' = 'pcm16'): Uint8Array {
  if (channels.length < 1 || channels.length > 8) throw new Error(`encodeWav: ${channels.length} channels`);
  const frames = channels[0]!.length;
  for (const c of channels) if (c.length !== frames) throw new Error('encodeWav: channel lengths differ');
  const bytesPer = format === 'pcm16' ? 2 : 4;
  const dataBytes = frames * channels.length * bytesPer;
  const out = new Uint8Array(44 + dataBytes);
  const dv = new DataView(out.buffer);
  const tag = (o: number, s: string) => { for (let i = 0; i < 4; i++) out[o + i] = s.charCodeAt(i); };
  tag(0, 'RIFF'); dv.setUint32(4, 36 + dataBytes, true); tag(8, 'WAVE'); tag(12, 'fmt ');
  dv.setUint32(16, 16, true); dv.setUint16(20, format === 'pcm16' ? 1 : 3, true); dv.setUint16(22, channels.length, true);
  dv.setUint32(24, sampleRate, true); dv.setUint32(28, sampleRate * channels.length * bytesPer, true);
  dv.setUint16(32, channels.length * bytesPer, true); dv.setUint16(34, bytesPer * 8, true);
  tag(36, 'data'); dv.setUint32(40, dataBytes, true);
  let o = 44;
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < channels.length; c++) {
      const v = channels[c]![i]!;
      if (format === 'pcm16') {
        const s = Math.round((v < -1 ? -1 : v > 1 ? 1 : v) * 32767);
        dv.setInt16(o, s, true);
      } else dv.setFloat32(o, v, true);
      o += bytesPer;
    }
  }
  return out;
}

/** Decode PCM16 / PCM24 / float32 WAV files (what encodeWav writes, plus common variants). */
export function decodeWav(bytes: Uint8Array): WavData {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (o: number) => String.fromCharCode(bytes[o]!, bytes[o + 1]!, bytes[o + 2]!, bytes[o + 3]!);
  if (bytes.length < 44 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new Error('decodeWav: not a RIFF/WAVE file');
  let fmt: { format: number; channels: number; rate: number; bits: number } | null = null;
  let o = 12;
  while (o + 8 <= bytes.length) {
    const id = tag(o), size = dv.getUint32(o + 4, true);
    if (id === 'fmt ') fmt = { format: dv.getUint16(o + 8, true), channels: dv.getUint16(o + 10, true), rate: dv.getUint32(o + 12, true), bits: dv.getUint16(o + 22, true) };
    else if (id === 'data') {
      if (!fmt) throw new Error('decodeWav: data chunk before fmt chunk');
      const bytesPer = fmt.bits / 8;
      const frames = Math.floor(Math.min(size, bytes.length - o - 8) / (bytesPer * fmt.channels));
      const channels = Array.from({ length: fmt.channels }, () => new Float32Array(frames));
      let p = o + 8;
      for (let i = 0; i < frames; i++) {
        for (let c = 0; c < fmt.channels; c++) {
          let v: number;
          if (fmt.format === 3 && fmt.bits === 32) v = dv.getFloat32(p, true);
          else if (fmt.bits === 16) v = dv.getInt16(p, true) / 32767;
          else if (fmt.bits === 24) v = ((dv.getInt8(p + 2) << 16) | (dv.getUint8(p + 1) << 8) | dv.getUint8(p)) / 8388607;
          else throw new Error(`decodeWav: unsupported format ${fmt.format}/${fmt.bits} bit`);
          channels[c]![i] = v;
          p += bytesPer;
        }
      }
      return { sampleRate: fmt.rate, channels, bitsPerSample: fmt.bits };
    }
    o += 8 + size + (size & 1);
  }
  throw new Error('decodeWav: no data chunk');
}

/** A sample at or beyond this magnitude counts as clipped (full scale of the 16-bit DAC path, with float slack). */
export const CLIP_THRESHOLD = 0.999;

export interface AudioAnalysis {
  frames: number;
  seconds: number;
  /** Largest absolute sample over both channels (linear, 1 = full scale) and in dBFS. */
  peak: number;
  peakDb: number | null;
  rms: number;
  rmsDb: number | null;
  /** Samples at/over CLIP_THRESHOLD, and the longest run of consecutive clipped samples. */
  clippedSamples: number;
  longestClipRun: number;
  clipping: boolean;
  dcOffset: number;
  /** Frequency (Hz) and level (dB relative to the largest bin = 0) of the strongest spectral peak; null when silent. */
  spectrumPeakHz: number | null;
  spectrumPeakBin: number | null;
  fftSize: number;
  /** True when every sample is exactly 0. */
  silent: boolean;
}

export function toDb(v: number): number | null {
  return v > 0 ? 20 * Math.log10(v) : null;
}

/** In-place iterative radix-2 FFT (re/im length must be a power of two). */
export function fft(re: Float32Array | Float64Array, im: Float32Array | Float64Array): void {
  const n = re.length;
  if (n < 2 || (n & (n - 1)) !== 0 || im.length !== n) throw new Error('fft: length must be a power of two');
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i]!; re[i] = re[j]!; re[j] = tr;
      const ti = im[i]!; im[i] = im[j]!; im[j] = ti;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = -2 * Math.PI / len;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = a + len / 2;
        const xr = re[b]! * cr - im[b]! * ci, xi = re[b]! * ci + im[b]! * cr;
        re[b] = re[a]! - xr; im[b] = im[a]! - xi;
        re[a] = re[a]! + xr; im[a] = im[a]! + xi;
        const nr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr; cr = nr;
      }
    }
  }
}

/** Hann-windowed magnitude spectrum (bins 0..n/2) of `samples` starting at `offset`, written into `out` (dB re 1.0). */
export function magnitudeSpectrumDb(samples: ArrayLike<number>, offset: number, size: number, out: Float32Array, scratchRe?: Float32Array, scratchIm?: Float32Array): Float32Array {
  const re = scratchRe ?? new Float32Array(size), im = scratchIm ?? new Float32Array(size);
  for (let i = 0; i < size; i++) {
    const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (size - 1));
    re[i] = (samples[offset + i] ?? 0) * w;
    im[i] = 0;
  }
  fft(re, im);
  const half = size >> 1;
  for (let k = 0; k < half && k < out.length; k++) {
    const mag = Math.hypot(re[k]!, im[k]!) / (size / 4); // Hann coherent gain 0.5, single-sided x2
    out[k] = mag > 1e-10 ? 20 * Math.log10(mag) : -200;
  }
  return out;
}

/** Strongest spectral peak of a mono signal, averaged over Hann-windowed frames, with parabolic interpolation. */
export function spectrumPeak(mono: Float32Array, sampleRate: number, fftSize = 8192): { hz: number; bin: number } | null {
  let size = fftSize;
  while (size > mono.length && size > 64) size >>= 1;
  if (mono.length < size) return null;
  const half = size >> 1;
  const acc = new Float64Array(half);
  const re = new Float64Array(size), im = new Float64Array(size);
  const hop = size >> 1;
  let frames = 0;
  for (let start = 0; start + size <= mono.length && frames < 64; start += hop, frames++) {
    for (let i = 0; i < size; i++) { re[i] = mono[start + i]! * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (size - 1))); im[i] = 0; }
    fft(re, im);
    for (let k = 0; k < half; k++) acc[k] = acc[k]! + re[k]! * re[k]! + im[k]! * im[k]!;
  }
  let best = 1;
  for (let k = 2; k < half - 1; k++) if (acc[k]! > acc[best]!) best = k;
  if (!(acc[best]! > 1e-18)) return null;
  // parabolic interpolation on log power
  const a = Math.log(acc[best - 1]! + 1e-30), b = Math.log(acc[best]! + 1e-30), c = Math.log(acc[best + 1]! + 1e-30);
  const d = a - 2 * b + c;
  const shift = d !== 0 ? 0.5 * (a - c) / d : 0;
  return { hz: ((best + shift) * sampleRate) / size, bin: best };
}

export function analyzeAudio(l: Float32Array, r: Float32Array | null, sampleRate: number): AudioAnalysis {
  const frames = l.length;
  let peak = 0, sumSq = 0, clipped = 0, run = 0, longest = 0, dc = 0, silent = true;
  const chans = r ? [l, r] : [l];
  for (const ch of chans) {
    run = 0;
    for (let i = 0; i < frames; i++) {
      const v = ch[i]!;
      const a = v < 0 ? -v : v;
      if (v !== 0) silent = false;
      if (a > peak) peak = a;
      sumSq += v * v; dc += v;
      if (a >= CLIP_THRESHOLD) { clipped++; run++; if (run > longest) longest = run; } else run = 0;
    }
  }
  const n = Math.max(1, frames * chans.length);
  const rms = Math.sqrt(sumSq / n);
  let mono = l;
  if (r) { mono = new Float32Array(frames); for (let i = 0; i < frames; i++) mono[i] = 0.5 * (l[i]! + r[i]!); }
  const sp = silent ? null : spectrumPeak(mono, sampleRate);
  return {
    frames, seconds: frames / sampleRate, peak, peakDb: toDb(peak), rms, rmsDb: toDb(rms), clippedSamples: clipped, longestClipRun: longest,
    // one isolated full-scale sample is a legal peak; a run of them is a flattened waveform
    clipping: longest >= 3, dcOffset: dc / n, spectrumPeakHz: sp ? sp.hz : null, spectrumPeakBin: sp ? sp.bin : null, fftSize: 8192, silent,
  };
}

/**
 * Running level meter for the audio thread: peak with hold/decay, RMS over a sliding exponential window,
 * and a clipped-sample counter. `push` allocates nothing.
 */
export class LevelMeter {
  peak = 0;
  peakHold = 0;
  meanSquare = 0;
  clipped = 0;
  private readonly rmsCoef: number;
  private readonly holdDecay: number;
  constructor(sampleRate: number, rmsWindowMs = 300, holdDecayDbPerSec = 12) {
    this.rmsCoef = Math.exp(-1 / ((rmsWindowMs / 1000) * sampleRate));
    this.holdDecay = Math.pow(10, -holdDecayDbPerSec / 20 / sampleRate);
  }
  push(buf: Float32Array, frames: number): void {
    let peak = 0, ms = this.meanSquare, clipped = 0;
    const k = this.rmsCoef;
    for (let i = 0; i < frames; i++) {
      const v = buf[i]!;
      const a = v < 0 ? -v : v;
      if (a > peak) peak = a;
      if (a >= CLIP_THRESHOLD) clipped++;
      ms = k * ms + (1 - k) * v * v;
    }
    this.peak = peak;
    this.meanSquare = ms;
    this.clipped += clipped;
    let hold = this.peakHold;
    for (let i = 0; i < frames; i++) hold *= this.holdDecay;
    this.peakHold = peak > hold ? peak : hold;
  }
  get rms(): number { return Math.sqrt(this.meanSquare); }
  reset(): void { this.peak = 0; this.peakHold = 0; this.meanSquare = 0; this.clipped = 0; }
}

/** Growable capture of stereo float audio (used off the audio thread: worker, main thread). */
export class AudioCapture {
  private chunksL: Float32Array[] = [];
  private chunksR: Float32Array[] = [];
  frames = 0;
  readonly sampleRate: number;
  constructor(sampleRate: number) { this.sampleRate = sampleRate; }
  push(l: Float32Array, r: Float32Array, frames: number): void {
    this.chunksL.push(l.slice(0, frames));
    this.chunksR.push(r.slice(0, frames));
    this.frames += frames;
  }
  /** Append interleaved stereo frames. */
  pushInterleaved(lr: Float32Array, frames: number): void {
    const l = new Float32Array(frames), r = new Float32Array(frames);
    for (let i = 0; i < frames; i++) { l[i] = lr[2 * i]!; r[i] = lr[2 * i + 1]!; }
    this.chunksL.push(l); this.chunksR.push(r);
    this.frames += frames;
  }
  channels(): [Float32Array, Float32Array] {
    const l = new Float32Array(this.frames), r = new Float32Array(this.frames);
    let o = 0;
    for (let i = 0; i < this.chunksL.length; i++) { l.set(this.chunksL[i]!, o); r.set(this.chunksR[i]!, o); o += this.chunksL[i]!.length; }
    return [l, r];
  }
  toWav(format: 'pcm16' | 'float32' = 'pcm16'): Uint8Array {
    return encodeWav(this.channels(), this.sampleRate, format);
  }
  clear(): void { this.chunksL = []; this.chunksR = []; this.frames = 0; }
}

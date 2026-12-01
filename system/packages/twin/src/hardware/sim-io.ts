/**
 * TESTS ONLY — a simulated FM-1 on a simulated cable. Never constructed by shipping code (there is no
 * "simulated device" in the UI: a simulated capture written by the real tools would not be labelled).
 *
 * The device is a render function (synth or emulator) of the MIDI it received; the cable model adds what a
 * real USB audio path adds: the device crystal's ppm, bit depth, latency + jitter, gain, DC, a dropout and
 * clipping, at the host's capture rate.
 */
import type { HardwareIo, HardwareIoDevice, HardwareOpenOptions, HardwareStreamInfo } from '../device.ts';

/** What the simulated cable does to the device's signal. */
export interface CableModel {
  /** Device clock error: +400 = the device runs 400 ppm fast (the FM-1's ~44,117.6 Hz). */
  ppm: number;
  bits: 16 | 24;
  /** MIDI-in to sound latency of the device + USB, and its jitter (uniform ±jitterMs). */
  latencyMs: number;
  jitterMs: number;
  gainDb: number;
  dc?: number;
  /** Real (host) time at which the stream delivers zeros, and for how long. */
  dropoutAtMs?: number;
  dropoutMs?: number;
  /** Clamp at this magnitude (simulates an overdriven input). */
  clipAbove?: number;
  /** Host capture sample rate. */
  hostRate: number;
}

/** A device render: audio (at the device's nominal 44,100 Hz content rate) for MIDI received at `atMs`. */
export type DeviceRender = (midi: ReadonlyArray<{ atMs: number; bytes: number[] }>, durationMs: number, sampleRate: number) => { l: Float32Array; r: Float32Array };

/** Device content sample rate (nominal). */
export const DEVICE_RATE = 44100;

/** Deterministic PRNG (mulberry32) so simulated jitter is reproducible. */
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Apply the cable model offline: device content (at DEVICE_RATE nominal) -> host frames [fromFrame, toFrame).
 * Host frame k is heard at real time k / hostRate and shows content sample k * DEVICE_RATE * (1 + ppm) / hostRate.
 */
export function applyCable(l: Float32Array, r: Float32Array, cable: CableModel, fromFrame: number, toFrame: number): { l: Float32Array; r: Float32Array } {
  const n = Math.max(0, toFrame - fromFrame);
  const ol = new Float32Array(n), or = new Float32Array(n);
  const step = (DEVICE_RATE * (1 + cable.ppm / 1e6)) / cable.hostRate;
  const gain = Math.pow(10, cable.gainDb / 20), dc = cable.dc ?? 0;
  const q = cable.bits === 16 ? 32768 : 8388608;
  const dropFrom = cable.dropoutAtMs !== undefined ? Math.round((cable.dropoutAtMs * cable.hostRate) / 1000) : -1;
  const dropTo = dropFrom >= 0 ? dropFrom + Math.round(((cable.dropoutMs ?? 0) * cable.hostRate) / 1000) : -1;
  const clip = cable.clipAbove ?? 1;
  for (let i = 0; i < n; i++) {
    const k = fromFrame + i;
    if (k >= dropFrom && k < dropTo) continue; // exact zeros: a dropped packet
    const x = k * step, j = Math.floor(x), f = x - j;
    const a0 = j < l.length ? l[j]! : 0, a1 = j + 1 < l.length ? l[j + 1]! : 0;
    const b0 = j < r.length ? r[j]! : 0, b1 = j + 1 < r.length ? r[j + 1]! : 0;
    let vl = (a0 + (a1 - a0) * f) * gain + dc, vr = (b0 + (b1 - b0) * f) * gain + dc;
    vl = vl > clip ? clip : vl < -clip ? -clip : vl;
    vr = vr > clip ? clip : vr < -clip ? -clip : vr;
    ol[i] = Math.max(-1, Math.min((q - 1) / q, Math.round(vl * q) / q));
    or[i] = Math.max(-1, Math.min((q - 1) / q, Math.round(vr * q) / q));
  }
  return { l: ol, r: or };
}

/** A HardwareIo whose "device" is a render function behind a simulated cable, driven by an injected clock. */
export class SimulatedHardwareIo implements HardwareIo {
  readonly simulated = true as const;
  private readonly render: DeviceRender;
  private readonly cable: CableModel;
  private readonly clock: { now(): number; setTimeout(fn: () => void, ms: number): unknown };
  private readonly audioListeners = new Set<(interleaved: Float32Array, frames: number) => void>();
  private readonly midiListeners = new Set<(bytes: Uint8Array, timeMs: number) => void>();
  /** MIDI as the device received it, on the device's content clock (ms). */
  readonly received: { atMs: number; bytes: number[] }[] = [];
  /** MIDI as it was sent, on the host clock. */
  readonly sent: { timeMs: number; bytes: number[] }[] = [];
  private openedAt: number | null = null;
  private emitted = 0;
  private cache: { midiCount: number; durationMs: number; l: Float32Array; r: Float32Array } | null = null;
  private readonly rand = prng(0x5eed);
  private open_ = false;

  constructor(render: DeviceRender, cable: CableModel, clock: { now(): number; setTimeout(fn: () => void, ms: number): unknown }) {
    this.render = render; this.cable = cable; this.clock = clock;
  }

  /** The simulated endpoints. */
  async listInputs(): Promise<HardwareIoDevice[]> {
    return [
      { id: 'sim-audio', kind: 'audio-input', label: 'Simulated FM-1 (cable model)', isFm1: null },
      { id: 'sim-midi-in', kind: 'midi-in', label: 'Simulated FM-1 MIDI', isFm1: null },
      { id: 'sim-midi-out', kind: 'midi-out', label: 'Simulated FM-1 MIDI', isFm1: null },
    ];
  }
  /** Start delivering audio every 10 ms of the injected clock. */
  async open(_options: HardwareOpenOptions): Promise<HardwareStreamInfo> {
    this.openedAt = this.clock.now();
    this.emitted = 0;
    this.open_ = true;
    const tick = () => { if (!this.open_) return; this.pump(); this.clock.setTimeout(tick, 10); };
    this.clock.setTimeout(tick, 10);
    return { sampleRate: this.cable.hostRate, channels: 2, label: 'Simulated FM-1 (cable model)', audio: true, midiIn: true, midiOut: true };
  }
  /** Subscribe to device audio. */
  onAudio(listener: (interleaved: Float32Array, frames: number) => void): () => void { this.audioListeners.add(listener); return () => { this.audioListeners.delete(listener); }; }
  /** Subscribe to device MIDI (the simulated device sends none). */
  onMidi(listener: (bytes: Uint8Array, timeMs: number) => void): () => void { this.midiListeners.add(listener); return () => { this.midiListeners.delete(listener); }; }
  /** The device receives the message after latency ± jitter (on its own, ppm-shifted content clock). */
  sendMidi(bytes: ArrayLike<number>): void {
    if (!this.open_ || this.openedAt === null) return;
    const now = this.clock.now();
    const b = Array.from(bytes as ArrayLike<number>);
    this.sent.push({ timeMs: now, bytes: b });
    const realMs = now - this.openedAt + this.cable.latencyMs + (this.rand() * 2 - 1) * this.cable.jitterMs;
    this.received.push({ atMs: Math.max(0, realMs * (1 + this.cable.ppm / 1e6)), bytes: b });
    this.cache = null;
  }
  /** Stop delivering. */
  async close(): Promise<void> { this.open_ = false; }

  /** Deliver the audio due up to the clock's now. */
  pump(): void {
    if (this.openedAt === null) return;
    const due = Math.floor(((this.clock.now() - this.openedAt) * this.cable.hostRate) / 1000);
    if (due <= this.emitted) return;
    const contentMs = ((due + 64) / this.cable.hostRate) * 1000 * (1 + this.cable.ppm / 1e6) + 50;
    if (!this.cache || this.cache.midiCount !== this.received.length || this.cache.durationMs < contentMs) {
      const durationMs = contentMs + 1000;
      const out = this.render(this.received, durationMs, DEVICE_RATE);
      this.cache = { midiCount: this.received.length, durationMs, l: out.l, r: out.r };
    }
    const chunk = applyCable(this.cache.l, this.cache.r, this.cable, this.emitted, due);
    const frames = due - this.emitted;
    const inter = new Float32Array(frames * 2);
    for (let i = 0; i < frames; i++) { inter[2 * i] = chunk.l[i]!; inter[2 * i + 1] = chunk.r[i]!; }
    this.emitted = due;
    for (const l of this.audioListeners) l(inter, frames);
  }
}

/** A simple deterministic synth "firmware" for tests: a decaying sine per note-on (pitch from the note). */
export const toneRender: DeviceRender = (midi, durationMs, sampleRate) => {
  const n = Math.ceil((durationMs * sampleRate) / 1000);
  const l = new Float32Array(n), r = new Float32Array(n);
  for (const m of midi) {
    if ((m.bytes[0]! & 0xf0) !== 0x90 || !m.bytes[2]) continue;
    const start = Math.round((m.atMs * sampleRate) / 1000);
    const hz = 440 * Math.pow(2, (m.bytes[1]! - 69) / 12);
    const amp = 0.4 * (m.bytes[2]! / 127);
    for (let i = 0; i < Math.round(0.3 * sampleRate) && start + i < n; i++) {
      const env = Math.exp(-i / (0.08 * sampleRate));
      const v = amp * env * Math.sin((2 * Math.PI * hz * i) / sampleRate);
      l[start + i] = l[start + i]! + v; r[start + i] = r[start + i]! + v * 0.9;
    }
  }
  return { l, r };
};

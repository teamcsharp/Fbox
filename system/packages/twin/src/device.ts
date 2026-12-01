/**
 * The `hardware` fidelity tier: a physical FM-1 reached through an injected `HardwareIo` (USB Audio class
 * recording + USB-MIDI). This file defines the extension point and the session built on it; it contains no
 * device access itself. The capture implementation lives elsewhere (reserved: src/hardware/**) and is
 * installed with `setHardwareIo()`. Without one, opening the tier fails with HARDWARE_UNAVAILABLE.
 *
 * What a hardware session can and cannot do (stated in its capabilities and status notes):
 *   - MIDI in/out: yes — the same MIDI events an emulator session gets are sent to the device
 *   - device audio: yes — captured frames feed render(), the meter, the scope and recordings
 *   - panel controls: no — the FM-1 has no remote-control protocol for its buttons/encoders; control events
 *     of a script are counted as undeliverable (never silently dropped)
 *   - LCD / LEDs / snapshots: no
 *
 * Pure: no DOM, no node:.
 */
import { AudioCapture, LevelMeter, analyzeAudio, encodeWav, type AudioAnalysis } from './audio.ts';
import { CORE_LED_COUNT, FM1_CONTROL_BINDINGS, type ControlBinding } from './controls.ts';
import { LCD_HEIGHT, LCD_WIDTH, MAX_RENDER_FRAMES, type AudioBlock, type Fm1Snapshot } from './emulator.ts';
import { MidiRecorder, writeSmf } from './midi.ts';
import type { ScriptEvent } from './scheduler.ts';
import { EV_MIDI, controlEvent, type ControlAction, type ProjectSimDeps, type SessionCapabilities, type SessionStatus, type TwinSession } from './session.ts';
import { TIER_INFO, TwinUnavailableError, type FidelityTier } from './tiers.ts';

/** One endpoint a HardwareIo can open (audio input, MIDI in, MIDI out). */
export interface HardwareIoDevice {
  id: string;
  kind: 'audio-input' | 'midi-in' | 'midi-out';
  label: string;
  /** True when the implementation recognises the endpoint as an FM-1 (by USB ids / name); null = unknown. */
  isFm1: boolean | null;
}
/** Endpoints to open (ids from listInputs); omitted ids are chosen by the implementation. */
export interface HardwareOpenOptions { audioInputId?: string; midiInId?: string; midiOutId?: string }
/** What was opened: device audio format and which MIDI directions exist. */
export interface HardwareStreamInfo {
  /** Sample rate of the captured device audio. */
  sampleRate: number;
  channels: number;
  label: string;
  audio: boolean;
  midiIn: boolean;
  midiOut: boolean;
}

/**
 * Device I/O the hardware tier needs. One implementation per environment (renderer: Web Audio capture +
 * Web MIDI; main process: native capture). All methods may be called from the UI thread.
 */
export interface HardwareIo {
  /** Audio inputs and MIDI ports that could be an FM-1. */
  listInputs(): Promise<HardwareIoDevice[]>;
  /** Open the chosen endpoints. Rejects with an Error carrying `.code` when a device is missing or busy. */
  open(options: HardwareOpenOptions): Promise<HardwareStreamInfo>;
  /**
   * Device audio in: called with interleaved float frames (`channels` per frame) as they are captured.
   * The buffer is only valid during the call. Returns an unsubscribe function.
   */
  onAudio(listener: (interleaved: Float32Array, frames: number) => void): () => void;
  /**
   * Send MIDI to the device (its USB-MIDI OUT endpoint / MIDI IN jack). An implementation may refuse a
   * message (the capture path's allowlist); it then returns false and nothing is sent.
   */
  sendMidi(bytes: ArrayLike<number>): void | boolean;
  /** MIDI coming from the device. `timeMs` is the implementation's monotonic clock. */
  onMidi(listener: (bytes: Uint8Array, timeMs: number) => void): () => void;
  close(): Promise<void>;
}

/** Reason text used everywhere the hardware tier is missing. */
export const HARDWARE_UNAVAILABLE = 'unavailable: no device bridge';

let installed: HardwareIo | null = null;
const ioListeners = new Set<() => void>();
/** Install (or remove, with null) the device I/O implementation used by the hardware tier. */
export function setHardwareIo(io: HardwareIo | null): void {
  installed = io;
  for (const l of ioListeners) l();
}
/** The installed device I/O, or null. */
export function getHardwareIo(): HardwareIo | null { return installed; }
/** Be told when setHardwareIo() installs or removes an implementation. Returns an unsubscribe. */
export function onHardwareIoChange(listener: () => void): () => void {
  ioListeners.add(listener);
  return () => ioListeners.delete(listener);
}

/** Length of the device-audio scope ring (frames). */
export const HARDWARE_SCOPE_FRAMES = 4096;

/** A physical FM-1 behind a HardwareIo. Device audio arrives asynchronously and is pulled by render(). */
export class HardwareSession implements TwinSession {
  readonly tier = 'hardware' as const;
  readonly info = TIER_INFO.hardware;
  readonly sampleRate: number;
  readonly controls: readonly ControlBinding[] = FM1_CONTROL_BINDINGS;
  readonly capabilities: SessionCapabilities = { midiOut: true, snapshots: false, leds: false, lcd: false, panelControls: false };
  onMidiOut: ((status: number, d1: number, d2: number, length: number) => void) | null = null;
  readonly stream: HardwareStreamInfo;
  readonly meterL: LevelMeter;
  readonly meterR: LevelMeter;
  /** Control events that could not be delivered (no remote panel protocol). */
  undeliverable = 0;
  midiSent = 0;
  /** Messages the HardwareIo refused to send (its allowlist). */
  midiRefused = 0;
  midiReceived = 0;

  private readonly io: HardwareIo;
  private readonly ring: Float32Array;      // interleaved stereo
  private readonly ringFrames: number;
  private w = 0;
  private r = 0;
  private overruns = 0;
  private underrunCount = 0;
  private framesCaptured = 0;
  private framesRead = 0;
  private readonly scope = new Float32Array(HARDWARE_SCOPE_FRAMES);
  private scopeW = 0;
  private readonly outL = new Float32Array(MAX_RENDER_FRAMES);
  private readonly outR = new Float32Array(MAX_RENDER_FRAMES);
  private readonly block: AudioBlock;
  private readonly blank = new Uint16Array(LCD_WIDTH * LCD_HEIGHT);
  private readonly noLeds = new Float32Array(CORE_LED_COUNT);
  private readonly tmpL = new Float32Array(4096);
  private readonly tmpR = new Float32Array(4096);
  private readonly unsubscribe: (() => void)[] = [];
  private capture: AudioCapture | null = null;
  private midiLog: MidiRecorder | null = null;
  private clock: () => number;
  private closed = false;

  constructor(io: HardwareIo, stream: HardwareStreamInfo, opts: { now?: () => number; ringSeconds?: number } = {}) {
    this.io = io;
    this.stream = stream;
    this.sampleRate = stream.sampleRate;
    this.clock = opts.now ?? (() => Date.now());
    this.ringFrames = Math.max(4096, Math.round((opts.ringSeconds ?? 4) * stream.sampleRate));
    this.ring = new Float32Array(this.ringFrames * 2);
    this.block = { l: this.outL, r: this.outR, frames: 0, real: 0 };
    this.meterL = new LevelMeter(stream.sampleRate);
    this.meterR = new LevelMeter(stream.sampleRate);
    this.unsubscribe.push(io.onAudio((interleaved, frames) => this.pushAudio(interleaved, frames)));
    this.unsubscribe.push(io.onMidi((bytes, timeMs) => {
      this.midiReceived++;
      this.midiLog?.push(bytes, timeMs);
      if (this.onMidiOut && bytes.length > 0 && bytes.length <= 3) this.onMidiOut(bytes[0]!, bytes[1] ?? 0, bytes[2] ?? 0, bytes.length);
    }));
  }

  /** Device audio in (called by the HardwareIo). */
  private pushAudio(interleaved: Float32Array, frames: number): void {
    const ch = this.stream.channels;
    for (let done = 0; done < frames;) {
      const n = Math.min(this.tmpL.length, frames - done);
      for (let i = 0; i < n; i++) {
        const o = (done + i) * ch;
        const l = interleaved[o]!, r = ch > 1 ? interleaved[o + 1]! : l;
        this.tmpL[i] = l; this.tmpR[i] = r;
        this.scope[this.scopeW] = 0.5 * (l + r);
        this.scopeW = this.scopeW + 1 === HARDWARE_SCOPE_FRAMES ? 0 : this.scopeW + 1;
        const next = this.w + 1 === this.ringFrames ? 0 : this.w + 1;
        if (next === this.r) { this.overruns++; this.r = this.r + 1 === this.ringFrames ? 0 : this.r + 1; } // keep the newest audio
        this.ring[2 * this.w] = l; this.ring[2 * this.w + 1] = r;
        this.w = next;
      }
      this.meterL.push(this.tmpL, n);
      this.meterR.push(this.tmpR, n);
      this.capture?.push(this.tmpL, this.tmpR, n);
      done += n;
    }
    this.framesCaptured += frames;
  }

  /** Frames of device audio waiting to be read. */
  available(): number { return (this.w - this.r + this.ringFrames) % this.ringFrames; }

  /** Pull captured device audio. Frames the device has not delivered yet are zero and counted as underruns. */
  render(frames: number): AudioBlock {
    const n = frames > MAX_RENDER_FRAMES ? MAX_RENDER_FRAMES : frames | 0;
    const have = Math.min(n, this.available());
    for (let i = 0; i < have; i++) {
      this.outL[i] = this.ring[2 * this.r]!; this.outR[i] = this.ring[2 * this.r + 1]!;
      this.r = this.r + 1 === this.ringFrames ? 0 : this.r + 1;
    }
    if (have < n) { this.outL.fill(0, have, n); this.outR.fill(0, have, n); this.underrunCount++; }
    this.framesRead += n;
    this.block.frames = n;
    this.block.real = have;
    return this.block;
  }
  lcd(): Uint16Array { return this.blank; }
  lcdRevision(): number { return 0; }
  leds(): Float32Array { return this.noLeds; }
  /** The most recent device audio (mono mix) for a scope display. */
  readScope(target: Float32Array): void {
    const n = Math.min(target.length, HARDWARE_SCOPE_FRAMES);
    let r = (this.scopeW - n + HARDWARE_SCOPE_FRAMES) % HARDWARE_SCOPE_FRAMES;
    for (let i = 0; i < n; i++) { target[i] = this.scope[r]!; r = r + 1 === HARDWARE_SCOPE_FRAMES ? 0 : r + 1; }
  }

  event(kind: number, a: number, b: number): void {
    if (kind === EV_MIDI) {
      const bytes = b > 2 ? [a & 0xff, (a >> 8) & 0xff, (a >> 16) & 0xff] : b > 1 ? [a & 0xff, (a >> 8) & 0xff] : [a & 0xff];
      this.midi(bytes);
    } else this.undeliverable++;
  }
  input(controlId: string, action: ControlAction, value?: number): void {
    controlEvent(this, controlId, action, value); // validates the id / action like every tier
    this.undeliverable++;
  }
  midi(bytes: ArrayLike<number>): void {
    if (this.closed || bytes.length === 0) return;
    if (this.io.sendMidi(bytes) === false) { this.midiRefused++; return; }
    this.midiSent++;
    this.midiLog?.push(bytes, this.clock());
  }

  // ---- recording ("Capture from device") -----------------------------------------------------------

  get recording(): boolean { return this.capture !== null; }
  startRecording(): void {
    this.capture = new AudioCapture(this.sampleRate);
    this.midiLog = new MidiRecorder();
    this.midiLog.start(this.clock());
  }
  /** Stop and return the device audio as WAV plus every MIDI message sent to / received from it as SMF. */
  stopRecording(format: 'pcm16' | 'float32' = 'pcm16'): { wav: Uint8Array; smf: Uint8Array; frames: number; midiEvents: number; analysis: AudioAnalysis; l: Float32Array; r: Float32Array } | null {
    const cap = this.capture, log = this.midiLog;
    if (!cap || !log) return null;
    this.capture = null; this.midiLog = null;
    log.stop();
    const [l, r] = cap.channels();
    return { wav: encodeWav([l, r], this.sampleRate, format), smf: writeSmf(log.toSmf()), frames: cap.frames, midiEvents: log.count, analysis: analyzeAudio(l, r, this.sampleRate), l, r };
  }

  reset(): void { throw new TwinUnavailableError('hardware', 'A physical FM-1 cannot be power-cycled by the Twin.', 'not_supported'); }
  snapshot(): Fm1Snapshot { throw new TwinUnavailableError('hardware', 'Snapshots are flash images of the emulator; reading a device\'s flash is the bridge package\'s backup function.', 'snapshots_unavailable'); }
  restore(): void { throw new TwinUnavailableError('hardware', 'Restoring flash onto a device is flashing: use the bridge package (operator approval required).', 'snapshots_unavailable'); }

  status(): SessionStatus {
    const notes = [
      `Device: ${this.stream.label} (${this.stream.channels} ch @ ${this.stream.sampleRate} Hz; audio ${this.stream.audio ? 'in' : 'none'}, MIDI in ${this.stream.midiIn ? 'yes' : 'no'}, MIDI out ${this.stream.midiOut ? 'yes' : 'no'})`,
      'Panel controls, LCD and LEDs of a physical FM-1 cannot be driven or read remotely: only MIDI and audio cross the cable.',
    ];
    if (this.undeliverable) notes.push(`${this.undeliverable} control event(s) could not be delivered to the device.`);
    if (this.overruns) notes.push(`${this.overruns} captured frame(s) were overwritten before being read.`);
    return {
      tier: this.tier, booted: !this.closed, halted: false, cpu1Fault: false, timeMs: (this.framesRead * 1000) / this.sampleRate, framesRendered: this.framesRead,
      emulatedMs: null, idleMs: null, starved: 0, underruns: this.underrunCount, audioStarted: this.framesCaptured > 0, lcdRevision: 0, flashRevision: null,
      board: 0, mhz: null, jit: null, notes,
    };
  }
  isHalted(): boolean { return this.closed; }
  underruns(): number { return this.underrunCount; }
  starved(): number { return 0; }
  timeFrames(): number { return this.framesRead; }
  framesFromDevice(): number { return this.framesCaptured; }
  dispose(): void {
    if (this.closed) return;
    this.closed = true;
    for (const u of this.unsubscribe) u();
    void this.io.close().catch(() => undefined);
  }
}

/** Open the hardware tier. Fails loudly, with the reason, when no HardwareIo is installed or the device cannot be opened. */
export async function openHardwareSession(io: HardwareIo | null = getHardwareIo(), options: HardwareOpenOptions = {}, opts: { now?: () => number } = {}): Promise<HardwareSession> {
  if (!io) throw new TwinUnavailableError('hardware', `${HARDWARE_UNAVAILABLE} (no HardwareIo implementation is installed)`, 'no_device_bridge');
  let stream: HardwareStreamInfo;
  try { stream = await io.open(options); }
  catch (err) {
    const e = err as { code?: string; message?: string };
    throw new TwinUnavailableError('hardware', `unavailable: the device could not be opened — ${e?.message ?? String(err)}`, e?.code ?? 'device_open_failed');
  }
  return new HardwareSession(io, stream, opts);
}

/** Result of captureFromDevice: WAV + SMF, counters, analysis and the session status. */
export interface DeviceCaptureResult {
  wav: Uint8Array;
  smf: Uint8Array;
  frames: number;
  sampleRate: number;
  midiEvents: number;
  /** MIDI events of the script that were sent, and control events that could not be (no remote panel). */
  sent: number;
  undeliverable: number;
  analysis: AudioAnalysis;
  status: SessionStatus;
}

/**
 * Send a script to the device in real time (the same ScriptEvent[] an emulator session takes) while
 * recording its audio and MIDI for `durationMs`. Timing uses `timers.setTimeout` (wall clock): it is as
 * precise as the host's timers, unlike the sample-accurate emulator path.
 */
export function captureFromDevice(session: HardwareSession, script: readonly ScriptEvent[], durationMs: number, timers: { setTimeout: (fn: () => void, ms: number) => unknown; clearTimeout?: (h: unknown) => void } = globalThis as never): Promise<DeviceCaptureResult> {
  return new Promise((resolve, reject) => {
    const before = { sent: session.midiSent, undeliverable: session.undeliverable };
    const handles: unknown[] = [];
    try {
      session.startRecording();
      for (const ev of script) {
        const at = Math.max(0, ev.atMs);
        if (ev.midi && ev.midi.length) handles.push(timers.setTimeout(() => session.midi(ev.midi!), at));
        else if (ev.control) {
          const action = ev.action ?? 'tap';
          handles.push(timers.setTimeout(() => {
            try { session.input(ev.control!, action === 'tap' ? 'press' : action, ev.value); } catch { session.undeliverable++; }
          }, at));
        }
      }
      handles.push(timers.setTimeout(() => {
        const rec = session.stopRecording();
        if (!rec) { reject(new Error('The device recording was stopped before the capture finished')); return; }
        resolve({ wav: rec.wav, smf: rec.smf, frames: rec.frames, sampleRate: session.sampleRate, midiEvents: rec.midiEvents, sent: session.midiSent - before.sent, undeliverable: session.undeliverable - before.undeliverable, analysis: rec.analysis, status: session.status() });
      }, Math.max(1, durationMs)));
    } catch (err) {
      for (const h of handles) timers.clearTimeout?.(h);
      reject(err as Error);
    }
  });
}

/** Whether a fidelity tier can be used here, and why not. */
export interface TierAvailability { tier: FidelityTier; label: string; available: boolean; reason: string | null }

/** Availability of the three tiers in a given environment (core present, project-sim backends, HardwareIo). */
export function tierAvailability(ctx: { wasm: boolean; projectSim?: ProjectSimDeps | null; hasProject?: boolean; hardwareIo?: HardwareIo | null }): TierAvailability[] {
  const sim = ctx.projectSim;
  const simOk = !!sim && (!!sim.createProcessor || !!sim.renderScreen);
  const io = ctx.hardwareIo === undefined ? getHardwareIo() : ctx.hardwareIo;
  return [
    { tier: 'project-sim', label: TIER_INFO['project-sim'].label, available: simOk && ctx.hasProject !== false, reason: !simOk ? (sim?.missing.join('; ') || 'project simulation backends are not loaded') : ctx.hasProject === false ? 'no project is open' : (sim!.missing.length ? `partial: ${sim!.missing.join('; ')}` : null) },
    { tier: 'binary-emu', label: TIER_INFO['binary-emu'].label, available: ctx.wasm, reason: ctx.wasm ? null : 'the emulator core (fm1_web.wasm) was not found' },
    { tier: 'hardware', label: TIER_INFO.hardware.label, available: !!io, reason: io ? 'MIDI + device audio only: no remote panel, LCD or snapshots' : `${HARDWARE_UNAVAILABLE} (no HardwareIo implementation is installed)` },
  ];
}

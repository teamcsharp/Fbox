/**
 * Renderer services of the hardware capture path (docs/device-io-design.md §6.5) and the capture controller
 * the Twin's Device tab uses. `registerHardwareCapture()` installs a WebHardwareIo with setHardwareIo() and
 * registers:
 *
 *   twin.hardware.devices   { available, via: 'window', devices, pairing, warnings, simulated: false, validatedOnHardware: false }
 *   twin.hardware.capture   script + record for durationMs (<= 60 s inline), WAV/SMF as base64 + analysis
 *   twin.hw.list            = twin.hardware.devices
 *   twin.hw.start           open the device, start recording, play an optional MIDI script; returns at once
 *   twin.hw.stop            stop, analyse (health, per-note latency, RMS on/off, drift, timeline), manifest
 *   twin.hw.status          state machine snapshot, counters, live level
 *
 * Every result carries `simulated: false` and `validatedOnHardware: false`.
 */
import { create } from 'zustand';
import { callTool as editorCallTool, getBridge, registerRendererService } from '@fm1box/editor/ui';
import { decodeWav } from '../audio.ts';
import { HARDWARE_UNAVAILABLE, HardwareSession, openHardwareSession, setHardwareIo, type HardwareIoDevice, type HardwareOpenOptions } from '../device.ts';
import type { ScriptEvent } from '../scheduler.ts';
import { analyzeActivity, notesFromMessages, type ActivitySummary } from './activity.ts';
import { CAPTURE_WORKLET_URL } from './assets.ts';
import { driftFromLags, type DriftEstimate } from './drift.ts';
import { analyzeHealth, type CaptureHealth } from './health.ts';
import { buildManifest, type CaptureManifest } from './manifest.ts';
import type { PairingInput, PairingResult } from './pairing.ts';
import type { AudioContextLike, MediaDevicesLike, MidiAccessLike } from './platform.ts';
import { INLINE_REPLY_MAX_MS, MAX_RECORD_MS, chunkBytes, finaliseRecording } from './recorder.ts';
import type { CaptureSnapshot, CaptureWarning } from './state.ts';
import { fitTimeline, frameAt, type TimelineFit } from './timeline.ts';
import { WebHardwareIo, type WebHardwareIoDeps } from './web-io.ts';

/** Dependencies (all optional: defaults come from the window). */
export interface HardwareCaptureDeps extends Partial<WebHardwareIoDeps> {
  /** `@fm1box/editor/ui` callTool. */
  callTool?: <T>(name: string, input?: unknown) => Promise<T>;
  /** crypto.subtle SHA-256 as hex. */
  sha256?: (bytes: Uint8Array) => Promise<string>;
  /** Subscribe to the 'device:event' bridge channel. */
  onBridgeEvent?: (handler: (payload: unknown) => void) => () => void;
  /** setTimeout used for scripts and timed captures (tests inject a fake clock). */
  setTimeout?: (fn: () => void, ms: number) => unknown;
  clearTimeout?: (h: unknown) => void;
}

/** Start request of a capture (tool `twin.capture.start`). */
export interface CaptureStartInput extends HardwareOpenOptions {
  /** MIDI events to play to the device, relative to the start of the recording (control events are undeliverable). */
  script?: ScriptEvent[];
  name?: string;
  /** Stop automatically after this many ms (default 60 000, at most MAX_RECORD_MS). */
  maxMs?: number;
  /** "Between notes" starts this long after each note-off (+ latency), past the sound's release (default 150). */
  releaseGuardMs?: number;
}

/** What a finished capture returns (files as base64 when short enough, else written through twin.file.write). */
export interface CaptureOutcome {
  captureId: string; name: string; tier: 'hardware'; simulated: false; validatedOnHardware: false;
  sampleRate: number; frames: number; seconds: number; midiEvents: number;
  sent: number; refused: number; received: number; undeliverable: number;
  analysis: Record<string, unknown>; health: Omit<CaptureHealth, 'analysis'>; activity: ActivitySummary;
  drift: DriftEstimate[]; timeline: TimelineFit | null; pairing: PairingResult | null;
  device: { audio: string | null; midiIn: string | null; midiOut: string | null; contextSampleRate: number | null; trackSampleRate: number | null; trackChannelCount: number | null; baseLatencyMs: number | null };
  /** Messages actually sent, in capture time (ms from the first captured frame). */
  sentEvents: Array<{ atMs: number; bytes: number[] }>;
  /** Messages received from the device, in capture time. */
  receivedEvents: Array<{ atMs: number; bytes: number[] }>;
  warnings: CaptureWarning[]; notes: string[]; manifest: CaptureManifest;
  wavBase64?: string; smfBase64?: string; wavPath?: string; smfPath?: string;
}

/** Live state for the UI. */
export interface CaptureUiState {
  available: boolean;
  snapshot: CaptureSnapshot | null;
  devices: HardwareIoDevice[];
  pairing: PairingResult | null;
  active: { captureId: string; name: string; startedAtMs: number; device: string } | null;
  last: Omit<CaptureOutcome, 'wavBase64' | 'smfBase64'> | null;
  probing: string | null;
  error: string | null;
}
/** Zustand store of the capture controller (Device tab). */
export const useCapture = create<CaptureUiState>(() => ({ available: false, snapshot: null, devices: [], pairing: null, active: null, last: null, probing: null, error: null }));

function defaultSha256(bytes: Uint8Array): Promise<string> {
  const subtle = (globalThis as { crypto?: { subtle?: { digest(a: string, d: BufferSource): Promise<ArrayBuffer> } } }).crypto?.subtle;
  if (!subtle) return Promise.resolve('unavailable');
  return subtle.digest('SHA-256', bytes as unknown as BufferSource).then((b) => Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, '0')).join(''));
}
function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
const r5 = (v: number | null): number | null => (v === null ? null : +v.toFixed(5));
function safeName(s: string): string { return s.replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'capture'; }
function stamp(): string {
  const d = new Date(), p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

/** Owns the one active capture of this window. */
export class CaptureController {
  readonly io: WebHardwareIo;
  private readonly deps: HardwareCaptureDeps;
  private active: {
    id: string; name: string; session: HardwareSession; startedAtMs: number; startFrame: number; timers: unknown[]; auto: unknown;
    script: ScriptEvent[]; options: CaptureStartInput; received: Array<{ timeMs: number; bytes: number[] }>; offMidi: () => void;
  } | null = null;
  private stopping: Promise<CaptureOutcome> | null = null;
  private seq = 0;

  constructor(io: WebHardwareIo, deps: HardwareCaptureDeps) {
    this.io = io;
    this.deps = deps;
    io.onLimit = () => { void this.stop().catch(() => undefined); };
  }
  private setTimer(fn: () => void, ms: number): unknown { return (this.deps.setTimeout ?? ((f: () => void, m: number) => globalThis.setTimeout(f, m)))(fn, ms); }
  private clearTimer(h: unknown): void { (this.deps.clearTimeout ?? ((x: unknown) => globalThis.clearTimeout(x as never)))(h); }

  /** The hardware session of the running capture (meters, scope, mirroring), or null. */
  activeSession(): HardwareSession | null { return this.active?.session ?? null; }

  /** Devices + pairing (re-enumerates). */
  async list(): Promise<Record<string, unknown>> {
    const devices = await this.io.listInputs();
    const pairing = await this.io.pairing();
    useCapture.setState({ available: true, devices, pairing, snapshot: this.io.snapshot(), error: null });
    return { available: true, via: 'window', devices, pairing, warnings: this.io.snapshot().warnings, expectation: pairing.expectation, simulated: false, validatedOnHardware: false };
  }

  /** Open the device and start recording; plays the MIDI part of `script` (relative to now). */
  async start(input: CaptureStartInput): Promise<Record<string, unknown>> {
    if (this.active) throw Object.assign(new Error(`A capture is already running (${this.active.name})`), { code: 'capture_busy', hint: 'Stop it with twin.capture.stop first.' });
    const now = this.deps.now ?? (() => performance.now());
    const session = await openHardwareSession(this.io, { audioInputId: input.audioInputId, midiInId: input.midiInId, midiOutId: input.midiOutId }, { now });
    const id = `cap-${++this.seq}-${Date.now().toString(36)}`;
    const name = safeName(input.name ?? `device-${stamp()}`);
    const received: Array<{ timeMs: number; bytes: number[] }> = [];
    const offMidi = this.io.onMidi((bytes, timeMs) => { if (received.length < 100_000) received.push({ timeMs, bytes: Array.from(bytes) }); });
    session.startRecording();
    const startFrame = this.io.stats().totalFrames;
    const startedAtMs = now();
    this.io.markRecording(true);
    const script = (input.script ?? []).filter((e) => e && e.atMs >= 0);
    const timers: unknown[] = [];
    for (const ev of script) {
      if (ev.midi && ev.midi.length) timers.push(this.setTimer(() => session.midi(ev.midi!), ev.atMs));
      else if (ev.control) timers.push(this.setTimer(() => { try { session.input(ev.control!, ev.action === 'tap' || !ev.action ? 'press' : ev.action, ev.value); } catch { session.undeliverable++; } }, ev.atMs));
    }
    const maxMs = Math.min(MAX_RECORD_MS, Math.max(50, input.maxMs ?? 60_000));
    const auto = this.setTimer(() => { void this.stop().catch(() => undefined); }, maxMs);
    this.active = { id, name, session, startedAtMs, startFrame, timers, auto, script, options: input, received, offMidi };
    useCapture.setState({ active: { captureId: id, name, startedAtMs, device: session.stream.label }, snapshot: this.io.snapshot(), error: null, last: null });
    return { captureId: id, name, state: this.io.snapshot().state, device: session.stream, maxMs, scriptEvents: script.length, warnings: this.io.snapshot().warnings, simulated: false, validatedOnHardware: false };
  }

  /** State, counters and the live level. */
  status(): Record<string, unknown> {
    const a = this.active;
    const st = this.io.stats();
    const snap = this.io.snapshot();
    useCapture.setState({ snapshot: snap });
    return {
      state: snap.state, failure: snap.failure, warnings: snap.warnings, active: a ? { captureId: a.id, name: a.name, seconds: +((st.totalFrames - a.startFrame) / this.io.sampleRate).toFixed(3), device: a.session.stream.label } : null,
      level: a ? { peak: [r5(a.session.meterL.peak), r5(a.session.meterR.peak)], rms: [r5(a.session.meterL.rms), r5(a.session.meterR.rms)] } : null,
      counters: { sent: st.sent, refused: st.refused, received: st.received, sysexDropped: st.sysexDropped, overrunFrames: st.overrunFrames, stalls: snap.stalls },
      drift: st.drift, midiReleased: st.midiReleased, simulated: false, validatedOnHardware: false,
    };
  }

  /** Stop the active capture and analyse it. */
  stop(opts: { inline?: boolean } = {}): Promise<CaptureOutcome> {
    if (this.stopping) return this.stopping;
    const a = this.active;
    if (!a) return Promise.reject(Object.assign(new Error('No capture is running'), { code: 'no_capture', hint: 'Start one with twin.capture.start.' }));
    this.stopping = this.finish(a, opts).finally(() => { this.stopping = null; });
    return this.stopping;
  }

  private async finish(a: NonNullable<CaptureController['active']>, opts: { inline?: boolean }): Promise<CaptureOutcome> {
    for (const t of a.timers) this.clearTimer(t);
    this.clearTimer(a.auto);
    try {
      const rec = a.session.stopRecording('pcm16');
      this.io.markRecording(false);
      a.offMidi();
      const st = this.io.stats();
      const snap = this.io.snapshot();
      const sr = a.session.sampleRate;
      if (!rec) throw Object.assign(new Error('The recording was lost'), { code: 'capture_lost' });
      const fit = fitTimeline(st.anchors);
      const toCapMs = (timeMs: number): number | null => (fit ? ((frameAt(fit, timeMs) - a.startFrame) * 1000) / sr : null);
      const sentEvents = this.io.sentLog.filter((e) => e.timeMs >= a.startedAtMs - 1).map((e) => ({ atMs: +(toCapMs(e.timeMs) ?? e.timeMs - a.startedAtMs).toFixed(3), bytes: e.bytes }));
      const receivedEvents = a.received.map((e) => ({ atMs: +(toCapMs(e.timeMs) ?? e.timeMs - a.startedAtMs).toFixed(3), bytes: e.bytes }));
      const mono = new Float32Array(rec.l.length);
      for (let i = 0; i < mono.length; i++) mono[i] = 0.5 * (rec.l[i]! + rec.r[i]!);
      const notes = notesFromMessages(sentEvents.map((e) => ({ frame: Math.round((e.atMs * sr) / 1000), bytes: e.bytes })));
      const activity = analyzeActivity(mono, sr, notes, { releaseGuardMs: a.options.releaseGuardMs });
      const health = analyzeHealth(rec.l, rec.r, sr);
      const midiDrift = driftFromLags(activity.notes.filter((n) => n.onsetFrame !== null).map((n) => ({ atSeconds: n.onFrame / sr, lagFrames: n.onsetFrame! - n.onFrame })), sr, 'midi-vs-audio');
      const finalised = finaliseRecording({ wav: rec.wav, smf: rec.smf, frames: rec.frames, midiEvents: rec.midiEvents }, sr, snap);
      const sha = this.deps.sha256 ?? defaultSha256;
      const [wavSha, smfSha] = await Promise.all([sha(rec.wav), sha(rec.smf)]);
      const pairing = await this.io.pairing().catch(() => null);
      const cand = pairing?.candidates.find((c) => c.audioDeviceId === this.io.openDevice?.deviceId) ?? null;
      const { analysis: _a, ...healthRest } = health;
      const notesOut = [...finalised.notes, ...health.notes];
      if (a.session.undeliverable) notesOut.push(`${a.session.undeliverable} panel-control event(s) of the script could not be delivered: a physical FM-1 has no remote panel protocol.`);
      if (st.refused) notesOut.push(`${st.refused} outgoing MIDI message(s) were refused by the capture allowlist (only single channel-voice messages are sent).`);
      if (st.sysexDropped) notesOut.push(`${st.sysexDropped} incoming SysEx message(s) were dropped (never recorded).`);
      if (fit) notesOut.push(`MIDI times were mapped to capture frames through a timeline fit over ${fit.points} anchors (residual ${fit.residualMsRms} ms RMS, ${fit.residualMsMax} ms max).`);
      const manifest = buildManifest({
        createdAt: new Date().toISOString(), source: 'usb-audio', simulated: false,
        device: { audioLabel: st.device.audio, midiInName: st.device.midiIn, midiOutName: st.device.midiOut, firmwareIdentity: null, family: null },
        stream: { contextSampleRate: st.contextSampleRate ?? sr, trackSampleRate: st.track.sampleRate, trackChannelCount: st.track.channelCount, channels: 2, processingDisabled: true },
        pairing: { confidence: cand?.confidence ?? 'unknown', evidence: cand?.evidence ?? [] },
        frames: rec.frames, seconds: +(rec.frames / sr).toFixed(4), overrunFrames: snap.overrunFrames, lostAtFrame: snap.lostAtFrame,
        health: healthRest, drift: [st.drift, midiDrift], timeline: fit,
        midi: { sent: sentEvents.length, refused: st.refused, received: receivedEvents.length, sysexRecorded: false },
        files: { wav: { sha256: wavSha, bytes: rec.wav.length }, smf: { sha256: smfSha, bytes: rec.smf.length } },
        warnings: snap.warnings, notes: notesOut,
      });
      const outcome: CaptureOutcome = {
        captureId: a.id, name: a.name, tier: 'hardware', simulated: false, validatedOnHardware: false,
        sampleRate: sr, frames: rec.frames, seconds: +(rec.frames / sr).toFixed(4), midiEvents: rec.midiEvents,
        sent: sentEvents.length, refused: st.refused, received: receivedEvents.length, undeliverable: a.session.undeliverable,
        analysis: { peak: r5(rec.analysis.peak), peakDb: rec.analysis.peakDb, rms: r5(rec.analysis.rms), rmsDb: rec.analysis.rmsDb, clipping: rec.analysis.clipping, dcOffset: r5(rec.analysis.dcOffset), spectrumPeakHz: rec.analysis.spectrumPeakHz, silent: rec.analysis.silent },
        health: healthRest, activity, drift: [st.drift, midiDrift], timeline: fit, pairing,
        device: { audio: st.device.audio, midiIn: st.device.midiIn, midiOut: st.device.midiOut, contextSampleRate: st.contextSampleRate, trackSampleRate: st.track.sampleRate, trackChannelCount: st.track.channelCount, baseLatencyMs: st.baseLatencyMs },
        sentEvents, receivedEvents, warnings: snap.warnings, notes: notesOut, manifest,
      };
      const inline = opts.inline ?? (rec.frames * 1000) / sr <= INLINE_REPLY_MAX_MS;
      if (inline) { outcome.wavBase64 = toBase64(rec.wav); outcome.smfBase64 = toBase64(rec.smf); }
      else {
        const call = this.deps.callTool ?? editorCallTool;
        let first = true, wavPath = '';
        for (const chunk of chunkBytes(rec.wav)) { const r = await call<{ path: string }>('twin.file.write', { kind: 'wav', path: `reports/captures/${a.name}.wav`, dataBase64: toBase64(chunk), append: !first }); wavPath = r.path; first = false; }
        const m = await call<{ path: string }>('twin.file.write', { kind: 'mid', path: `reports/captures/${a.name}.mid`, dataBase64: toBase64(rec.smf) });
        outcome.wavPath = wavPath; outcome.smfPath = m.path;
      }
      const { wavBase64: _w, smfBase64: _s, ...lastOut } = outcome;
      useCapture.setState({ active: null, last: lastOut, snapshot: this.io.snapshot() });
      return outcome;
    } finally {
      this.active = null;
      a.session.dispose();
      await this.io.close().catch(() => undefined);
      useCapture.setState({ active: null, snapshot: this.io.snapshot() });
    }
  }

  /** Operator probe (Device tab button only — never a tool or service). */
  async probe(audioInputId: string, midiOutId: string): Promise<void> {
    useCapture.setState({ probing: audioInputId, error: null });
    try {
      await this.io.probe(audioInputId, midiOutId);
      useCapture.setState({ pairing: await this.io.pairing() });
    } catch (err) {
      useCapture.setState({ error: (err as Error).message });
      throw err;
    } finally { useCapture.setState({ probing: null }); }
  }

  /** Spec §6.5 `twin.hardware.capture`: script + record for durationMs, inline result only. */
  async captureFor(input: CaptureStartInput & { durationMs: number }): Promise<CaptureOutcome> {
    if (!(input.durationMs > 0)) throw Object.assign(new Error('durationMs must be > 0'), { code: 'invalid_input' });
    if (input.durationMs > INLINE_REPLY_MAX_MS) throw Object.assign(new Error(`A ${Math.round(input.durationMs / 1000)} s capture is too long to return inline (limit ${INLINE_REPLY_MAX_MS / 1000} s).`), { code: 'capture_too_long_for_inline', hint: 'Use twin.capture.start / twin.capture.stop, or record from the Twin panel (Device tab), which saves through chunked writes.' });
    await this.start({ ...input, maxMs: input.durationMs + 5000 });
    await new Promise<void>((res) => this.setTimer(res, input.durationMs));
    return this.stop({ inline: true });
  }
}

let current: { io: WebHardwareIo; controller: CaptureController; dispose(): void } | null = null;
/** The capture controller of this window (null until registerHardwareCapture ran). */
export function getCaptureController(): CaptureController | null { return current?.controller ?? null; }

/** Decode a capture WAV (helper for the UI's compare view). */
export function decodeCaptureWav(bytes: Uint8Array): { l: Float32Array; r: Float32Array | null; sampleRate: number } {
  const w = decodeWav(bytes);
  return { l: w.channels[0]!, r: w.channels[1] ?? null, sampleRate: w.sampleRate };
}

/**
 * Install the renderer HardwareIo and register the capture services. Idempotent: a second call returns the
 * first installation.
 */
export function registerHardwareCapture(deps: HardwareCaptureDeps = {}): { io: WebHardwareIo; dispose(): void } {
  if (current) return current;
  const nav = (globalThis as { navigator?: { mediaDevices?: MediaDevicesLike; requestMIDIAccess?: (o: { sysex: false }) => Promise<MidiAccessLike> } }).navigator;
  const mediaDevices = deps.mediaDevices ?? nav?.mediaDevices;
  const requestMidiAccess = deps.requestMidiAccess ?? (nav?.requestMIDIAccess ? (o: { sysex: false }) => nav.requestMIDIAccess!(o) : undefined);
  const AC = (globalThis as { AudioContext?: new (o: unknown) => AudioContextLike }).AudioContext;
  const unavailable = (what: string) => () => { throw Object.assign(new Error(`${what} is not available in this window`), { code: 'context_failed' }); };
  const ioDeps: WebHardwareIoDeps = {
    mediaDevices: mediaDevices ?? { enumerateDevices: async () => [], getUserMedia: async () => { throw Object.assign(new Error('getUserMedia is not available'), { name: 'NotFoundError' }); } },
    requestMidiAccess: requestMidiAccess ?? (async () => { throw new Error('Web MIDI is not available in this window'); }),
    createAudioContext: deps.createAudioContext ?? (AC ? (o) => new AC(o) : unavailable('Web Audio')),
    createWorkletNode: deps.createWorkletNode,
    workletUrl: deps.workletUrl ?? CAPTURE_WORKLET_URL,
    now: deps.now ?? (() => performance.now()),
    timers: deps.timers ?? { setInterval: (fn, ms) => globalThis.setInterval(fn, ms), clearInterval: (h) => globalThis.clearInterval(h as never) },
    identity: deps.identity,
    onState: (s) => { useCapture.setState({ snapshot: s }); deps.onState?.(s); },
  };
  const io = new WebHardwareIo(ioDeps);
  const controller = new CaptureController(io, { ...deps, now: ioDeps.now });
  // Only a window that can capture installs the hardware tier; elsewhere (tests, no Web Audio) the services
  // answer "unavailable" with the reason instead of pretending.
  const capable = !!mediaDevices && (!!deps.createAudioContext || !!AC);
  if (capable) setHardwareIo(io);
  // The first enumerateDevices() of a window can take seconds (measured ~12 s on the development machine
  // with many virtual cameras / audio endpoints; ~0.25 s afterwards): warm it up in the background.
  if (capable && !deps.mediaDevices) void mediaDevices!.enumerateDevices().catch(() => undefined);
  useCapture.setState({ available: capable });
  const guard = <T>(fn: () => T | Promise<T>) => async (): Promise<T> => {
    if (!capable) throw Object.assign(new Error(`${HARDWARE_UNAVAILABLE}: this window has no ${mediaDevices ? 'Web Audio' : 'media devices'} (getUserMedia)`), { code: 'no_device_bridge' });
    return await fn();
  };

  registerRendererService('twin.hardware.devices', () => (capable ? controller.list() : { available: false, via: null, reason: `${HARDWARE_UNAVAILABLE}: no media devices in this window`, devices: [], simulated: false, validatedOnHardware: false }));
  registerRendererService('twin.hw.list', () => guard(() => controller.list())());
  registerRendererService('twin.hw.start', (p) => guard(() => controller.start((p ?? {}) as CaptureStartInput))());
  registerRendererService('twin.hw.stop', (p) => guard(() => controller.stop((p ?? {}) as { inline?: boolean }))());
  registerRendererService('twin.hw.status', () => guard(() => controller.status())());
  registerRendererService('twin.hardware.capture', (p) => guard(async () => {
    const input = (p ?? {}) as CaptureStartInput & { durationMs?: number };
    const r = await controller.captureFor({ ...input, durationMs: input.durationMs ?? 1000 });
    return { ...r, delivered: r.sent };
  })());

  let unsubscribe: () => void = () => undefined;
  const subscribe = deps.onBridgeEvent ?? ((handler: (payload: unknown) => void) => { try { return getBridge().on('device:event', handler); } catch { return () => undefined; } });
  unsubscribe = subscribe((payload) => {
    const e = payload as { type?: string; simulated?: boolean } | null;
    if (!e || e.simulated === true) return;
    if (e.type === 'flash-progress') void io.releaseMidi('flash');
    else if (e.type === 'flash-finished') void io.reacquireMidi();
  });

  current = {
    io, controller,
    dispose: () => { unsubscribe(); io.dispose(); if (capable) setHardwareIo(null); current = null; },
  };
  return current;
}

/** Identity hook type re-export for callers wiring the bridge's identify result. */
export type HardwareIdentity = PairingInput['identity'];

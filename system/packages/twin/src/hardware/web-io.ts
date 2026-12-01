/**
 * WebHardwareIo — the renderer's HardwareIo (docs/device-io-design.md §6.5): device audio through
 * getUserMedia (all processing disabled, explicit deviceId) into the `fm1box-capture` AudioWorklet and a
 * SharedArrayBuffer ring; MIDI through its OWN Web MIDI access requested WITHOUT SysEx.
 *
 * Rules this file keeps:
 *   - every real audio input is listed whatever the firmware is expected to have; alias entries are skipped
 *   - `sendMidi` is the only place under hardware/ that calls `.send(`; the OutgoingMidiGuard allowlist
 *     decides first (no SysEx, no system-common, no running status, one message per call)
 *   - incoming SysEx is dropped and counted (never recorded)
 *   - no monitoring: the worklet output goes through a zero gain (FM1 Open mixes host playback into its
 *     capture stream, so FM1box never plays to the device while capturing)
 *   - a device that disappears (track ended / devicechange) is reported as `lost`, never silently
 *   - while the bridge flashes (device:event flash-progress) the MIDI ports are released and sends refused
 *
 * Renderer-only by construction, but every DOM object comes in through `WebHardwareIoDeps`, so tests run it
 * with plain fakes.
 */
import type { HardwareIo, HardwareIoDevice, HardwareOpenOptions, HardwareStreamInfo } from '../device.ts';
import { ClockDriftEstimator, type DriftEstimate } from './drift.ts';
import { OutgoingMidiGuard } from './midifilter.ts';
import { FM1_NAME_TOKENS, detectOnset, isAliasDevice, scorePairing, type PairingCandidate, type PairingInput, type PairingResult } from './pairing.ts';
import type { AudioContextLike, AudioNodeLike, AudioWorkletNodeLike, CaptureNodeOptions, GainNodeLike, MediaDeviceInfoLike, MediaDevicesLike, MediaStreamLike, MediaTrackLike, MidiAccessLike, MidiInputLike, MidiMessageEventLike, MidiOutputLike } from './platform.ts';
import { RING, RING_FLAG, createCaptureRing, ringDrain, type CaptureRing } from './ring.ts';
import { MAX_RECORD_MS } from './recorder.ts';
import { initialCapture, reduceCapture, type CaptureEvent, type CaptureFailureCode, type CaptureSnapshot, type CaptureWarning } from './state.ts';

/** Everything WebHardwareIo needs from the window. */
export interface WebHardwareIoDeps {
  mediaDevices: MediaDevicesLike;
  requestMidiAccess: (options: { sysex: false }) => Promise<MidiAccessLike>;
  createAudioContext: (options: { sampleRate: number; latencyHint: 'interactive' }) => AudioContextLike;
  /** `new AudioWorkletNode(ctx, name, options)`. */
  createWorkletNode?: (ctx: AudioContextLike, name: string, options: CaptureNodeOptions) => AudioWorkletNodeLike;
  workletUrl: string;
  /** performance.now */
  now: () => number;
  timers: { setInterval(fn: () => void, ms: number): unknown; clearInterval(h: unknown): void };
  /** Optional: the bridge's identify result. */
  identity?: () => Promise<PairingInput['identity']>;
  onState?: (s: CaptureSnapshot) => void;
}

/** Capture sample rate requested from the AudioContext (the FM-1's nominal rate). */
export const CAPTURE_SAMPLE_RATE = 44100;
/** Ring capacity in seconds of audio (rounded up to a power of two frames). */
export const CAPTURE_RING_SECONDS = 4;
/** Drain period of the UI-side timer. */
export const DRAIN_MS = 20;

/** An Error carrying the failure code (HardwareIo.open contract). */
function failure(code: CaptureFailureCode, message: string, hint?: string): Error & { code: CaptureFailureCode; hint?: string } {
  return Object.assign(new Error(message), { code, ...(hint ? { hint } : {}) });
}

const nameMatchesFm1 = (name: string): boolean => { const n = name.toLowerCase(); return FM1_NAME_TOKENS.some((t) => n.includes(t)); };

/** The renderer implementation of HardwareIo. */
export class WebHardwareIo implements HardwareIo {
  private readonly deps: WebHardwareIoDeps;
  private state: CaptureSnapshot = initialCapture();
  private readonly guard = new OutgoingMidiGuard({ realtime: false });
  private access: MidiAccessLike | null = null;
  private accessError: string | null = null;
  private midiIn: MidiInputLike | null = null;
  private midiOut: MidiOutputLike | null = null;
  private midiIds: { inId: string | null; outId: string | null } = { inId: null, outId: null };
  private midiReleased: string | null = null;
  private refusedWhileReleased = 0;
  private received = 0;
  private sysexDropped = 0;
  private ctx: AudioContextLike | null = null;
  private stream: MediaStreamLike | null = null;
  private track: MediaTrackLike | null = null;
  private source: AudioNodeLike | null = null;
  private node: AudioWorkletNodeLike | null = null;
  private gain: GainNodeLike | null = null;
  private ring: CaptureRing | null = null;
  private drainBuf = new Float32Array(2 * 8192);
  private timer: unknown = null;
  private totalFrames = 0;
  private drift = new ClockDriftEstimator(CAPTURE_SAMPLE_RATE);
  private anchors: Array<{ timeMs: number; frame: number }> = [];
  private openInfo: { deviceId: string; label: string } | null = null;
  private trackSettings: { sampleRate: number | null; channelCount: number | null } = { sampleRate: null, channelCount: null };
  private readonly audioListeners = new Set<(interleaved: Float32Array, frames: number) => void>();
  private readonly midiListeners = new Set<(bytes: Uint8Array, timeMs: number) => void>();
  private lastDevices: MediaDeviceInfoLike[] = [];
  private readonly hotplug: NonNullable<PairingInput['hotplug']>[number][] = [];
  private lastProbe: NonNullable<PairingInput['probe']> | null = null;
  private identityValue: PairingInput['identity'] = null;
  private readonly onDeviceChange = () => { void this.deviceChanged(); };
  /** Every outgoing message actually sent, on the `now()` clock (for latency and the MIDI-to-frame timeline). */
  readonly sentLog: Array<{ timeMs: number; bytes: number[] }> = [];
  /** Called when a recording reaches MAX_RECORD_MS (the owner stops it). */
  onLimit: (() => void) | null = null;
  private recordingStartFrame = 0;
  private limitHit = false;

  constructor(deps: WebHardwareIoDeps) {
    this.deps = deps;
    deps.mediaDevices.addEventListener?.('devicechange', this.onDeviceChange);
  }

  private dispatch(e: CaptureEvent): void {
    const next = reduceCapture(this.state, e);
    if (next !== this.state) { this.state = next; this.deps.onState?.(next); }
  }
  private warn(code: CaptureWarning['code'], message: string, atFrame: number | null = null): void {
    this.dispatch({ type: 'warn', warning: { code, message, atFrame } });
  }

  // ---- MIDI access ------------------------------------------------------------------------------------

  private async ensureMidi(): Promise<MidiAccessLike | null> {
    if (this.access) return this.access;
    try {
      const access = await this.deps.requestMidiAccess({ sysex: false });
      this.access = access;
      this.accessError = null;
      if (access.sysexEnabled) this.warn('sysex_access_granted', 'The capture path\'s MIDI access reports SysEx enabled although it asked without SysEx; the outgoing allowlist still refuses every SysEx message.');
      access.onstatechange = (e) => this.midiStateChanged(e?.port ?? null);
      return access;
    } catch (err) {
      this.accessError = `MIDI access was not granted: ${(err as Error)?.message ?? String(err)}`;
      return null;
    }
  }
  private midiStateChanged(port: { id: string; state?: string; type?: string } | null): void {
    if (!port) return;
    const now = this.deps.now();
    this.hotplug.push({ kind: 'midi', id: port.id, atMs: now, event: port.state === 'disconnected' ? 'removed' : 'added' });
    if (this.hotplug.length > 200) this.hotplug.shift();
    if (port.state === 'disconnected' && (port.id === this.midiIds.inId || port.id === this.midiIds.outId) && this.ctx) {
      this.warn('device_lost_during_recording', `MIDI port ${port.id} disconnected.`, this.totalFrames);
    }
  }
  private midiPorts(): Array<{ id: string; name: string; manufacturer?: string; type: 'input' | 'output' }> {
    const out: Array<{ id: string; name: string; manufacturer?: string; type: 'input' | 'output' }> = [];
    const a = this.access;
    if (!a) return out;
    a.inputs.forEach((p) => { if (p.state !== 'disconnected') out.push({ id: p.id, name: p.name ?? 'MIDI input', manufacturer: p.manufacturer ?? undefined, type: 'input' }); });
    a.outputs.forEach((p) => { if (p.state !== 'disconnected') out.push({ id: p.id, name: p.name ?? 'MIDI output', manufacturer: p.manufacturer ?? undefined, type: 'output' }); });
    return out;
  }

  // ---- enumeration + pairing ----------------------------------------------------------------------------

  private async audioInputs(): Promise<MediaDeviceInfoLike[]> {
    const all = await this.deps.mediaDevices.enumerateDevices();
    this.lastDevices = all;
    return all.filter((d) => d.kind === 'audioinput' && !isAliasDevice(d.deviceId));
  }

  /** Audio inputs (every real one) and the MIDI ports of the capture path's own access. */
  async listInputs(): Promise<HardwareIoDevice[]> {
    this.dispatch({ type: 'enumerate' });
    let audio: MediaDeviceInfoLike[];
    try { audio = await this.audioInputs(); }
    catch (err) { this.dispatch({ type: 'fail', code: 'permission_denied', message: `Audio devices could not be listed: ${(err as Error)?.message ?? err}` }); throw failure('permission_denied', `Audio devices could not be listed: ${(err as Error)?.message ?? err}`); }
    if (audio.length && audio.every((d) => !d.label)) this.warn('labels_hidden', 'Device labels are hidden until media access is granted: names appear after the first capture.');
    const fresh = !this.access;
    await this.ensureMidi();
    // A freshly granted access may still be adding its ports (statechange events; seen on Windows right after
    // the window starts): wait until the port count is non-zero and unchanged for 3 looks 100 ms apart, at
    // most 2 s, once per window.
    if (fresh && this.access) {
      let last = -1, stable = 0;
      for (let i = 0; i < 20 && stable < 3; i++) {
        const n = this.access.inputs.size + this.access.outputs.size;
        stable = n > 0 && n === last ? stable + 1 : 0;
        last = n;
        if (stable < 3) await new Promise<void>((res) => setTimeoutLike(this.deps, res, 100));
      }
    }
    const ports = this.midiPorts();
    this.dispatch({ type: 'enumerated', audioInputs: audio.length, midiPorts: ports.length });
    if (this.deps.identity) {
      try { this.identityValue = await this.deps.identity(); } catch { this.identityValue = null; }
    }
    const pairing = scorePairing(this.pairingInput(audio, ports));
    if (pairing.expectation === 'no-audio-input-expected') this.warn('no_usb_audio_expected', 'The identified firmware family (stock) is not known to have a USB audio input (static analysis of V13 only; V15/V16 never examined). Every input is listed anyway.');
    const byId = new Map(pairing.candidates.map((c) => [c.audioDeviceId, c] as const));
    return [
      ...audio.map((d): HardwareIoDevice => ({ id: d.deviceId, kind: 'audio-input', label: d.label || `audio input ${d.deviceId.slice(0, 8)}`, isFm1: byId.get(d.deviceId)?.isFm1 ?? null })),
      ...ports.map((p): HardwareIoDevice => ({ id: p.id, kind: p.type === 'input' ? 'midi-in' : 'midi-out', label: p.name, isFm1: nameMatchesFm1(p.name) ? true : null })),
    ];
  }
  private pairingInput(audio: MediaDeviceInfoLike[], ports: ReturnType<WebHardwareIo['midiPorts']>): PairingInput {
    return { audioInputs: audio.map((a) => ({ deviceId: a.deviceId, label: a.label, groupId: a.groupId })), midiPorts: ports, identity: this.identityValue, hotplug: this.hotplug, probe: this.lastProbe };
  }
  /** Rank the audio inputs (re-enumerates). */
  async pairing(): Promise<PairingResult> {
    const audio = await this.audioInputs();
    await this.ensureMidi();
    const r = scorePairing(this.pairingInput(audio, this.midiPorts()));
    if (this.accessError) r.note += ` ${this.accessError}`;
    return r;
  }
  /** The MIDI in/out whose names share a word with `label` (or the only FM-1-looking pair). */
  private pickMidi(label: string, options: HardwareOpenOptions): { inPort: MidiInputLike | null; outPort: MidiOutputLike | null } {
    const a = this.access;
    if (!a) return { inPort: null, outPort: null };
    const words = label.toLowerCase().split(/[^a-z0-9-]+/).filter((w) => w.length >= 3 && FM1_NAME_TOKENS.some((t) => w.includes(t.replace('-', '')) || w.includes(t)));
    const score = (name: string | null | undefined): number => { const n = (name ?? '').toLowerCase(); return (words.some((w) => n.includes(w)) ? 2 : 0) + (nameMatchesFm1(n) ? 1 : 0); };
    const pick = <T extends { id: string; name?: string | null; state?: string }>(map: { forEach(cb: (p: T) => void): void }, id: string | undefined): T | null => {
      let best: T | null = null, bestScore = 0, found: T | null = null;
      map.forEach((p) => {
        if (id && p.id === id) found = p;
        if (p.state === 'disconnected') return;
        const s = score(p.name);
        if (s > bestScore) { bestScore = s; best = p; }
      });
      return id ? found : best;
    };
    return { inPort: pick<MidiInputLike>(a.inputs, options.midiInId), outPort: pick<MidiOutputLike>(a.outputs, options.midiOutId) };
  }

  // ---- open / close ---------------------------------------------------------------------------------------

  /** Open the device audio (and MIDI). Rejects with an Error carrying `.code`. */
  async open(options: HardwareOpenOptions): Promise<HardwareStreamInfo> {
    if (this.ctx) await this.close();
    this.dispatch({ type: 'open' });
    try {
      const audio = await this.audioInputs();
      await this.ensureMidi();
      let deviceId = options.audioInputId;
      if (!deviceId) {
        const best = scorePairing(this.pairingInput(audio, this.midiPorts())).best;
        if (!best) throw failure('no_input', 'No audio input carries evidence of being the FM-1, and none was chosen.', 'Choose the device audio input explicitly (twin.capture.devices lists them), or probe one.');
        deviceId = best.audioDeviceId;
      }
      const info = audio.find((d) => d.deviceId === deviceId);
      if (!info) throw failure('device_not_found', `Audio input "${deviceId}" is not connected.`, 'Refresh the device list; the id changes when the device is re-plugged.');

      let stream: MediaStreamLike;
      try {
        stream = await this.deps.mediaDevices.getUserMedia({
          audio: { deviceId: { exact: deviceId }, echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: { ideal: 2 }, sampleRate: { ideal: CAPTURE_SAMPLE_RATE } },
          video: false,
        });
      } catch (err) {
        const name = (err as { name?: string })?.name ?? '';
        const msg = (err as Error)?.message ?? String(err);
        if (name === 'NotAllowedError' || name === 'SecurityError') throw failure('permission_denied', `Microphone access was denied: ${msg}`, 'The app origin must be granted the "media" permission.');
        if (name === 'NotFoundError' || name === 'OverconstrainedError') throw failure('device_not_found', `The audio input could not be opened: ${msg}`);
        if (name === 'NotReadableError' || name === 'AbortError') throw failure('device_busy', `The audio input is busy or failed to start: ${msg}`, 'Close other applications using the device in exclusive mode.');
        throw failure('device_not_found', `getUserMedia failed: ${msg}`);
      }
      const track = stream.getAudioTracks()[0] ?? null;
      if (!track) { for (const t of stream.getTracks()) t.stop(); throw failure('device_not_found', 'The stream has no audio track.'); }
      const settings = track.getSettings();
      this.trackSettings = { sampleRate: settings.sampleRate ?? null, channelCount: settings.channelCount ?? null };

      let ctx: AudioContextLike;
      try { ctx = this.deps.createAudioContext({ sampleRate: CAPTURE_SAMPLE_RATE, latencyHint: 'interactive' }); }
      catch (err) { track.stop(); throw failure('context_failed', `The audio context could not be created: ${(err as Error)?.message ?? err}`); }
      try { await ctx.audioWorklet.addModule(this.deps.workletUrl); }
      catch (err) { track.stop(); void ctx.close().catch(() => undefined); throw failure('worklet_failed', `The capture worklet could not be loaded: ${(err as Error)?.message ?? err}`); }
      const ring = createCaptureRing(ctx.sampleRate * CAPTURE_RING_SECONDS, 2);
      if (!ring.shared) { track.stop(); void ctx.close().catch(() => undefined); throw failure('worklet_failed', 'SharedArrayBuffer is not available (the window is not cross-origin isolated): the capture ring cannot be shared with the audio thread.'); }
      ring.header[RING.SAMPLE_RATE] = ctx.sampleRate;
      const makeNode = this.deps.createWorkletNode ?? ((c: AudioContextLike, name: string, o: CaptureNodeOptions) => new (globalThis as unknown as { AudioWorkletNode: new (c: unknown, n: string, o: unknown) => AudioWorkletNodeLike }).AudioWorkletNode(c, name, o));
      let node: AudioWorkletNodeLike;
      try {
        node = makeNode(ctx, 'fm1box-capture', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1], channelCount: 2, channelCountMode: 'explicit', channelInterpretation: 'speakers', processorOptions: { ring: ring.header.buffer } });
      } catch (err) { track.stop(); void ctx.close().catch(() => undefined); throw failure('worklet_failed', `The capture node could not be created: ${(err as Error)?.message ?? err}`); }
      const source = ctx.createMediaStreamSource(stream);
      const gain = ctx.createGain();
      gain.gain.value = 0; // keeps the graph pulled; NO monitoring
      source.connect(node); node.connect(gain); gain.connect(ctx.destination);
      node.onprocessorerror = () => this.lost('the capture worklet crashed');
      track.onended = () => this.lost('the audio track ended (device unplugged or taken away)');
      void ctx.resume?.().catch(() => undefined);

      this.ctx = ctx; this.stream = stream; this.track = track; this.source = source; this.node = node; this.gain = gain; this.ring = ring;
      this.totalFrames = 0; this.anchors = []; this.drift = new ClockDriftEstimator(ctx.sampleRate); this.limitHit = false;
      this.openInfo = { deviceId, label: info.label || deviceId };
      if ((settings.channelCount ?? 2) !== 2 || (settings.sampleRate ?? CAPTURE_SAMPLE_RATE) !== CAPTURE_SAMPLE_RATE) {
        this.warn('format_mismatch', `The device stream is ${settings.channelCount ?? '?'} ch @ ${settings.sampleRate ?? '?'} Hz (expected 2 ch @ ${CAPTURE_SAMPLE_RATE} Hz); the browser converts it.`);
      }
      if (ctx.sampleRate !== CAPTURE_SAMPLE_RATE) this.warn('format_mismatch', `The audio context runs at ${ctx.sampleRate} Hz instead of ${CAPTURE_SAMPLE_RATE} Hz.`);

      // MIDI
      const { inPort, outPort } = this.pickMidi(this.openInfo.label, options);
      if (options.midiInId && !inPort) this.warn('pairing_unconfirmed', `MIDI input "${options.midiInId}" was not found; capturing without device MIDI.`);
      if (options.midiOutId && !outPort) this.warn('pairing_unconfirmed', `MIDI output "${options.midiOutId}" was not found; nothing can be sent to the device.`);
      this.attachMidi(inPort, outPort);

      const pairing = scorePairing(this.pairingInput(audio, this.midiPorts()));
      const cand = pairing.candidates.find((c) => c.audioDeviceId === deviceId);
      if (!cand || cand.confidence === 'unknown' || cand.confidence === 'named') this.warn('pairing_unconfirmed', `"${this.openInfo.label}" is ${cand?.confidence === 'named' ? 'linked to the device by its name only' : 'not linked to the device by any evidence'}; probe it to confirm.`);

      this.timer = this.deps.timers.setInterval(() => this.drain(), DRAIN_MS);
      this.dispatch({ type: 'opened' });
      return { sampleRate: ctx.sampleRate, channels: 2, label: this.openInfo.label, audio: true, midiIn: !!this.midiIn, midiOut: !!this.midiOut };
    } catch (err) {
      const e = err as { code?: CaptureFailureCode; message?: string; hint?: string };
      this.dispatch({ type: 'fail', code: e.code ?? 'device_not_found', message: e.message ?? String(err), hint: e.hint });
      throw err;
    }
  }

  private attachMidi(inPort: MidiInputLike | null, outPort: MidiOutputLike | null): void {
    if (this.midiIn) this.midiIn.onmidimessage = null;
    this.midiIn = inPort; this.midiOut = outPort;
    this.midiIds = { inId: inPort?.id ?? null, outId: outPort?.id ?? null };
    if (inPort) inPort.onmidimessage = (e: MidiMessageEventLike) => this.onIncoming(e);
  }
  private onIncoming(e: MidiMessageEventLike): void {
    const data = e.data;
    if (!data || data.length === 0) return;
    if (data[0] === 0xf0) { this.sysexDropped++; return; }   // incoming SysEx is never recorded
    this.received++;
    for (const l of this.midiListeners) l(data, e.timeStamp);
  }

  /** Drain the ring into the listeners; anchors, drift, stall and limit bookkeeping. */
  private drain(): void {
    const ring = this.ring;
    if (!ring) return;
    let frames = 0, overrun = 0;
    for (;;) {
      const r = ringDrain(ring, this.drainBuf);
      overrun = r.overrunFrames;
      if (r.frames === 0) break;
      frames += r.frames;
      for (const l of this.audioListeners) l(this.drainBuf, r.frames);
      if (r.frames < this.drainBuf.length / ring.channels) break;
    }
    const now = this.deps.now();
    this.totalFrames += frames;
    if (frames > 0) {
      this.anchors.push({ timeMs: now, frame: this.totalFrames });
      if (this.anchors.length > 40_000) this.anchors.splice(0, this.anchors.length - 40_000);
      this.drift.push(now, this.totalFrames);
    }
    this.dispatch({ type: 'frames', frames, overrunFrames: overrun, nowMs: now });
    this.dispatch({ type: 'tick', nowMs: now });
    if (this.state.state === 'recording' && !this.limitHit && ((this.totalFrames - this.recordingStartFrame) * 1000) / (this.ctx?.sampleRate ?? CAPTURE_SAMPLE_RATE) >= MAX_RECORD_MS) {
      this.limitHit = true;
      this.warn('limit_reached', `Recording stopped at the ${MAX_RECORD_MS / 60000}-minute limit.`, this.totalFrames);
      this.onLimit?.();
    }
  }

  private lost(reason: string): void {
    if (!this.ctx) return;
    this.dispatch({ type: 'lost', reason });
  }
  private async deviceChanged(): Promise<void> {
    const before = new Set(this.lastDevices.filter((d) => d.kind === 'audioinput').map((d) => d.deviceId));
    let now: MediaDeviceInfoLike[];
    try { now = await this.deps.mediaDevices.enumerateDevices(); } catch { return; }
    this.lastDevices = now;
    const after = new Set(now.filter((d) => d.kind === 'audioinput').map((d) => d.deviceId));
    const t = this.deps.now();
    for (const id of after) if (!before.has(id)) this.hotplug.push({ kind: 'audio', id, atMs: t, event: 'added' });
    for (const id of before) if (!after.has(id)) this.hotplug.push({ kind: 'audio', id, atMs: t, event: 'removed' });
    while (this.hotplug.length > 200) this.hotplug.shift();
    if (this.openInfo && !after.has(this.openInfo.deviceId)) this.lost('the audio input disappeared from the device list');
  }

  /** Subscribe to device audio (interleaved stereo; the buffer is valid during the call only). */
  onAudio(listener: (interleaved: Float32Array, frames: number) => void): () => void {
    this.audioListeners.add(listener);
    return () => { this.audioListeners.delete(listener); };
  }
  /** Subscribe to device MIDI (SysEx excluded). */
  onMidi(listener: (bytes: Uint8Array, timeMs: number) => void): () => void {
    this.midiListeners.add(listener);
    return () => { this.midiListeners.delete(listener); };
  }

  /** Send ONE allowlisted channel-voice message to the device. Everything else is refused and counted. */
  sendMidi(bytes: ArrayLike<number>): boolean {
    if (this.midiReleased) { this.refusedWhileReleased++; return false; }
    if (!this.guard.allow(bytes)) {
      const r = this.guard.refusals[this.guard.refusals.length - 1];
      this.warn('midi_refused', `Refused an outgoing MIDI message (${r?.reason ?? 'not allowlisted'}): only single channel-voice messages may be sent on the capture path.`);
      return false;
    }
    const out = this.midiOut;
    if (!out) return false;
    const data = Array.from(bytes as ArrayLike<number>, (b) => b & 0xff);
    out.send(data);
    this.sentLog.push({ timeMs: this.deps.now(), bytes: data });
    if (this.sentLog.length > 20_000) this.sentLog.shift();
    return true;
  }

  /** Mark the start / end of a recording (state machine: recording vs armed). */
  markRecording(on: boolean): void {
    if (on) { this.recordingStartFrame = this.totalFrames; this.limitHit = false; this.dispatch({ type: 'record', nowMs: this.deps.now() }); }
    else if (this.state.state === 'recording' || this.state.state === 'stopping') { this.dispatch({ type: 'stop' }); this.dispatch({ type: 'stopped' }); }
  }

  /** Close everything (ports stay granted; the access object is kept for the next open). */
  async close(): Promise<void> {
    if (this.timer !== null) { this.deps.timers.clearInterval(this.timer); this.timer = null; }
    if (this.ring) { this.drain(); Atomics.store(this.ring.header, RING.FLAGS, RING_FLAG.CLOSED); }
    if (this.state.state === 'recording' || this.state.state === 'armed') { this.dispatch({ type: 'stop' }); this.dispatch({ type: 'stopped' }); }
    try { this.source?.disconnect(); } catch { /* already gone */ }
    try { this.node?.disconnect(); } catch { /* already gone */ }
    try { this.gain?.disconnect(); } catch { /* already gone */ }
    if (this.track) this.track.onended = null;
    for (const t of this.stream?.getTracks() ?? []) { try { t.stop(); } catch { /* ignore */ } }
    if (this.midiIn) this.midiIn.onmidimessage = null;
    const ctx = this.ctx;
    this.ctx = null; this.stream = null; this.track = null; this.source = null; this.node = null; this.gain = null; this.ring = null;
    this.midiIn = null; this.midiOut = null; this.openInfo = null;
    if (ctx) await ctx.close().catch(() => undefined);
  }
  /** Stop listening for device changes (after close). */
  dispose(): void {
    void this.close();
    this.deps.mediaDevices.removeEventListener?.('devicechange', this.onDeviceChange);
    if (this.access) this.access.onstatechange = null;
  }

  // ---- beyond HardwareIo ------------------------------------------------------------------------------------

  /** Current state machine snapshot. */
  snapshot(): CaptureSnapshot { return this.state; }
  /** Counters, drift, timeline anchors and the stream format. */
  stats(): { sent: number; refused: number; received: number; sysexDropped: number; refusedWhileReleased: number; overrunFrames: number; drift: DriftEstimate; anchors: Array<{ timeMs: number; frame: number }>; track: { sampleRate: number | null; channelCount: number | null }; contextSampleRate: number | null; baseLatencyMs: number | null; totalFrames: number; midiReleased: string | null; device: { audio: string | null; midiIn: string | null; midiOut: string | null } } {
    return {
      sent: this.sentLog.length, refused: this.guard.refused, received: this.received, sysexDropped: this.sysexDropped, refusedWhileReleased: this.refusedWhileReleased,
      overrunFrames: this.state.overrunFrames, drift: this.drift.estimate(), anchors: this.anchors, track: { ...this.trackSettings },
      contextSampleRate: this.ctx?.sampleRate ?? null, baseLatencyMs: this.ctx?.baseLatency !== undefined ? +(this.ctx.baseLatency * 1000).toFixed(2) : null,
      totalFrames: this.totalFrames, midiReleased: this.midiReleased,
      device: { audio: this.openInfo?.label ?? null, midiIn: this.midiIn?.name ?? null, midiOut: this.midiOut?.name ?? null },
    };
  }
  /** Refusals recorded by the outgoing allowlist (first eight). */
  refusals(): ReadonlyArray<{ reason: string; firstBytes: number[] }> { return this.guard.refusals; }
  /** The identity used for pairing (set by deps.identity or setIdentity). */
  setIdentity(identity: PairingInput['identity']): void { this.identityValue = identity; }

  /**
   * Operator-triggered probe: open `audioInputId` (if not already open on it), send ONE note-on/off to
   * `midiOutId` and look for an onset on that input. The result feeds pairing() as 'probed' evidence.
   */
  async probe(audioInputId: string, midiOutId: string, opts: { note?: number; channel?: number; listenMs?: number } = {}): Promise<PairingCandidate> {
    const wasOpen = this.openInfo?.deviceId === audioInputId;
    if (!wasOpen) await this.open({ audioInputId, midiOutId });
    const sr = this.ctx?.sampleRate ?? CAPTURE_SAMPLE_RATE;
    const listenMs = opts.listenMs ?? 1200;
    const buf = new Float32Array(Math.ceil((sr * (listenMs + 3400)) / 1000));
    let n = 0;
    const off = this.onAudio((inter, frames) => { for (let i = 0; i < frames && n < buf.length; i++) buf[n++] = 0.5 * (inter[2 * i]! + inter[2 * i + 1]!); });
    const ch = Math.max(0, Math.min(15, (opts.channel ?? 1) - 1)), note = opts.note ?? 60;
    let sendFrame = 0, latencyMs: number | null = null, onset: { atFrame: number } | null = null;
    try {
      // a freshly opened stream needs a moment before frames flow: wait for 300 ms of real audio (max 3 s), so
      // the onset is judged against what the input carried before the note
      const lead = Math.round(0.3 * sr);
      for (let waited = 0; n < lead && waited < 3000; waited += 50) await new Promise<void>((res) => setTimeoutLike(this.deps, res, 50));
      sendFrame = n;
      this.sendMidi([0x90 | ch, note, 100]);
      await new Promise<void>((res) => setTimeoutLike(this.deps, res, 400));
      this.sendMidi([0x80 | ch, note, 0]);
      await new Promise<void>((res) => setTimeoutLike(this.deps, res, listenMs - 400));
      onset = sendFrame > 0 ? detectOnset(buf.subarray(0, n), sr, { fromFrame: Math.max(0, sendFrame - Math.round(0.2 * sr)), thresholdDb: -55, minMs: 3, leadMs: Math.min(180, Math.round((sendFrame * 1000) / sr) - 5) }) : null;
      if (onset && onset.atFrame < sendFrame) onset = null; // something was already sounding: not caused by the probe
      latencyMs = onset ? +(((onset.atFrame - sendFrame) * 1000) / sr).toFixed(1) : null;
    } finally {
      off();
      if (!wasOpen) await this.close();
    }
    this.lastProbe = { audioDeviceId: audioInputId, onsetDetected: !!onset, latencyMs };
    const pairing = await this.pairing();
    return pairing.candidates.find((c) => c.audioDeviceId === audioInputId) ?? { audioDeviceId: audioInputId, label: audioInputId, score: onset ? 100 : -50, confidence: onset ? 'probed' : 'unknown', isFm1: onset ? true : null, evidence: [onset ? 'probe: onset detected' : 'probe: no onset'] };
  }

  /** Release the MIDI ports (e.g. while the bridge flashes): sends are refused until reacquireMidi(). */
  async releaseMidi(reason: string): Promise<void> {
    this.midiReleased = reason;
    if (this.midiIn) this.midiIn.onmidimessage = null;
    await Promise.all([this.midiIn?.close?.(), this.midiOut?.close?.()].map((p) => Promise.resolve(p).catch(() => undefined)));
  }
  /** Re-open the ports released by releaseMidi(). */
  async reacquireMidi(): Promise<void> {
    if (!this.midiReleased) return;
    this.midiReleased = null;
    const a = this.access;
    if (!a) return;
    const inPort = this.midiIds.inId ? a.inputs.get(this.midiIds.inId) ?? null : null;
    const outPort = this.midiIds.outId ? a.outputs.get(this.midiIds.outId) ?? null : null;
    if (this.ctx) this.attachMidi(inPort, outPort);
  }
  /** Is a stream open? */
  get isOpen(): boolean { return !!this.ctx; }
  /** The open audio input. */
  get openDevice(): { deviceId: string; label: string } | null { return this.openInfo; }
  /** The capture sample rate of the open stream. */
  get sampleRate(): number { return this.ctx?.sampleRate ?? CAPTURE_SAMPLE_RATE; }
}

/** setTimeout through the injected clock when it offers one (tests), else the global. */
function setTimeoutLike(deps: WebHardwareIoDeps, fn: () => void, ms: number): void {
  const t = deps.timers as unknown as { setTimeout?: (fn: () => void, ms: number) => unknown };
  if (typeof t.setTimeout === 'function') t.setTimeout(fn, ms);
  else globalThis.setTimeout(fn, ms);
}

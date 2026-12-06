/**
 * TwinEngine — the renderer side of the live Twin: owns the AudioContext and the AudioWorklet node that
 * hosts the session, the shared state block, Web MIDI, recording, and the UI store.
 *
 * Renderer only (Web Audio, Web MIDI, DOM timers). Emulation runs in a dedicated worker feeding a
 * shared playback queue; a direct worklet remains available for comparison or non-isolated hosts.
 * This class moves control messages, MIDI and recorded audio between the backend, devices and panels.
 *
 * DAW integration, plainly: a web renderer cannot create OS MIDI ports or audio devices. fBox reaches a
 * DAW only through ports that already exist on the machine — a user-installed loopback MIDI port
 * (loopMIDI on Windows, the IAC Driver on macOS, an ALSA virtual port / snd-virmidi on Linux) selected
 * here as an input and/or output, and an audio loopback device (VB-Cable, BlackHole, a PipeWire/JACK
 * loopback) selected as the audio output. Network MIDI (RTP-MIDI / MIDI 2.0 UDP) is NOT implemented: it
 * needs UDP sockets, which the sandboxed renderer does not have; use the OS's own network-MIDI driver,
 * which then appears here as an ordinary port.
 */
import { create } from 'zustand';
import { callTool, getProject, useSelection } from '@fm1box/editor/ui';
import { TWIN_WASM_URL, TWIN_WORKLET_URL, PLAYBACK_WORKER_URL, PLAYBACK_WORKLET_URL } from './assets.ts';
import { P, createPlaybackRing, mapPlaybackRing, queuedFrames, type PlaybackRing } from './playback-ring.ts';
import { AudioCapture, type AudioAnalysis } from './audio.ts';
import { FM1_CONTROL_BINDINGS } from './controls.ts';
import { observeTwinControl, getTwinControlObservation } from './live.ts';
import { HARDWARE_UNAVAILABLE, getHardwareIo, openHardwareSession, type HardwareIoDevice, type HardwareOpenOptions, type HardwareSession } from './device.ts';
import { DEFAULT_MHZ, LCD_HEIGHT, LCD_WIDTH, type Fm1Snapshot } from './emulator.ts';
import { ClockFollower, DEFAULT_ROUTE, MIDI, MidiRecorder, applyRoute, describeMidi, learnFromMessage, readSmf, smfTimeline, writeSmf, type LearnedSource, type MidiRoute } from './midi.ts';
import { decodeSnapshot, encodeSnapshot, lcdToPng, litPixels } from './png.ts';
import { PROCESSOR_NAME, type BootRequest, type ConfigRequest, type WorkletReply, type WorkletRequest, type ProcessorCheckpoint } from './processor.ts';

/** Local rebuild scene; binary checkpoints require identical core bytes. Hardware connections are not resumed. */
export interface TwinRestartScene {
  version: 1;
  state: Pick<TwinUiState, 'source' | 'sourceLabel' | 'status' | 'mhz' | 'jit' | 'gain' | 'muted' | 'globalVolume' | 'masterPot' | 'seq' | 'transport' | 'timeline' | 'sinkId'>;
  coreHash?: string;
  checkpoint?: ProcessorCheckpoint;
}
import { SEQ_STEPS, packMidi, type ScriptEvent } from './scheduler.ts';
import { EV_MIDI, ProjectSimSession, controlEvent, type ControlAction, type SessionStatus, type SimProject } from './session.ts';
import { FLAG, H, M, OUT_SRC, allocateSharedBuffer, drainOut, drainRecording, framesRendered, mapSharedState, pushCommand, readLcd, readScope, sharedArrayBufferAvailable, type SharedState } from './shared.ts';
import { projectSimDeps } from './sim-deps.ts';
import { getCaptureController } from './hardware/services.ts';
import { liveValues } from './live.ts';
import { TIER_INFO, type FidelityTier, type TierInfo } from './tiers.ts';

export type TwinSourceRef =
  | { kind: 'library'; firmwareId: string; version?: string; label?: string }
  | { kind: 'file'; path: string; label?: string }
  | { kind: 'project-build'; label?: string }
  | { kind: 'project-sim'; instrumentId?: string; graphId?: string; screenId?: string; label?: string }
  | { kind: 'bytes'; label: string; data: Uint8Array; format?: 'vibe-wasm' };

export interface MidiInputState { id: string; name: string; manufacturer: string; connected: boolean; route: MidiRoute; followClock: boolean }
export interface MidiOutputState { id: string; name: string; manufacturer: string; connected: boolean; sendNotes: boolean; sendClock: boolean }
export interface MonitorEntry { n: number; timeMs: number; direction: 'in' | 'out'; port: string; text: string; channel: number | null; hex: string }

/** Live processor diagnostics sampled for the UI. `displayHz` counts changed emulator images
 * submitted to canvas per wall-clock second (zero is valid for static/hidden screens). Load is
 * processing cost, not measured playback speed; actual output starvation is in liveStatus.playback. */
export interface TwinPerf {
  /** Fraction of a quantum's wall time the audio callback used (smoothed), and the worst quantum of the last interval. */
  load: number; loadWorst: number;
  /** Changed emulator LCD images actually submitted to the canvas per wall-clock second; static screens can be zero. */
  displayHz: number;
  /** Session short renders (audible gaps), firmware-starved halves, quanta over budget, quanta throttled by the load guard. */
  underruns: number; starved: number; overloads: number; throttled: number;
  clipped: number;
  emulatedMs: number;
  framesRendered: number;
  lateEvents: number; droppedEvents: number; recDropped: number;
  /** Audio output latency reported by the AudioContext (base + device), and the estimated control-to-ear round trip. */
  outputLatencyMs: number | null; inputLatencyMs: number; roundTripMs: number | null;
  overloaded: boolean; halted: boolean; cpu1Fault: boolean; audioStarted: boolean;
}

export interface TwinUiState {
  status: 'off' | 'starting' | 'running' | 'error';
  error: string | null;
  source: TwinSourceRef | null;
  sourceLabel: string | null;
  tier: FidelityTier | null;
  tierInfo: TierInfo | null;
  notes: string[];
  board: number;
  mhz: number;
  jit: boolean;
  shared: boolean;
  audioState: string;
  sinkId: string;
  gain: number;
  /** Application output level, independent of firmware gain; resets to 5% on app launch. */
  globalVolume: number;
  /** Normalized device master pot, retained separately from the application output volume. */
  masterPot: number;
  muted: boolean;
  recordingAudio: boolean;
  recordingMidi: boolean;
  recordedSeconds: number;
  lastSaved: { kind: string; path: string } | null;
  transport: { playing: boolean; bpm: number; metronome: boolean; sendClock: boolean; followedBpm: number | null };
  seq: { enabled: boolean; on: number[]; notes: number[]; velocities: number[]; length: number; channel: number; gate: number };
  timeline: { name: string; seconds: number; playing: boolean } | null;
  midi: { supported: boolean; access: 'unknown' | 'pending' | 'granted' | 'denied'; error: string | null; inputs: MidiInputState[]; outputs: MidiOutputState[] };
  monitor: MonitorEntry[];
  monitorPaused: boolean;
  learn: { active: boolean; last: LearnedSource | null };
  perf: TwinPerf;
  device: { available: boolean; reason: string | null; open: boolean; label: string | null; inputs: HardwareIoDevice[]; capturing: boolean; mirror: boolean; error: string | null };
}

const EMPTY_PERF: TwinPerf = {
  load: 0, loadWorst: 0, displayHz: 0, underruns: 0, starved: 0, overloads: 0, throttled: 0, clipped: 0, emulatedMs: 0, framesRendered: 0, lateEvents: 0, droppedEvents: 0, recDropped: 0,
  outputLatencyMs: null, inputLatencyMs: 0, roundTripMs: null, overloaded: false, halted: false, cpu1Fault: false, audioStarted: false,
};

export const useTwin = create<TwinUiState>(() => ({
  status: 'off', error: null, source: null, sourceLabel: null, tier: null, tierInfo: null, notes: [], board: 0, mhz: DEFAULT_MHZ, jit: true, shared: false,
  audioState: 'closed', sinkId: '', gain: 1, globalVolume: 0.05, masterPot:900/1023, muted: false, recordingAudio: false, recordingMidi: false, recordedSeconds: 0, lastSaved: null,
  transport: { playing: false, bpm: 120, metronome: false, sendClock: false, followedBpm: null },
  seq: { enabled: false, on: new Array(SEQ_STEPS).fill(0), notes: new Array(SEQ_STEPS).fill(60), velocities: new Array(SEQ_STEPS).fill(100), length: SEQ_STEPS, channel: 1, gate: 0.5 },
  timeline: null,
  midi: { supported: false, access: 'unknown', error: null, inputs: [], outputs: [] },
  monitor: [], monitorPaused: false, learn: { active: false, last: null }, perf: EMPTY_PERF,
  device: { available: false, reason: `${HARDWARE_UNAVAILABLE} (no HardwareIo implementation is installed)`, open: false, label: null, inputs: [], capturing: false, mirror: false, error: null },
}));

const set = (patch: Partial<TwinUiState> | ((s: TwinUiState) => Partial<TwinUiState>)): void => useTwin.setState(patch as never);

export function bytesToBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
export function base64ToBytes(b64: string): Uint8Array {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

interface MidiPortLike { id: string; name?: string | null; manufacturer?: string | null; state?: string }
interface MidiInputLike extends MidiPortLike { onmidimessage: ((e: { data: Uint8Array | null; timeStamp: number }) => void) | null }
interface MidiOutputLike extends MidiPortLike { send(data: number[] | Uint8Array, timestamp?: number): void }
interface MidiAccessLike { inputs: Map<string, MidiInputLike>; outputs: Map<string, MidiOutputLike>; onstatechange: (() => void) | null }

type LearnListener = (source: LearnedSource, bytes: Uint8Array) => void;

/** Own the window's live emulator, output queue, MIDI routing and display diagnostics.
 * `displayPresented(): void` records one changed image after successful canvas submission; call
 * once per rendered emulator image, never for idle RAF ticks or physical Big Screen frames.
 * `liveStatus(): Record<string, unknown>` returns a read-only diagnostic snapshot: display contains
 * canvasUpdatesHz (one-second sample), publishedFrames (shared LCD seqlock count) and targetHz
 * (60 shared, 30 fallback). Static/hidden displays can report zero. Playback gaps are counted
 * separately from core short renders and recordings. These two diagnostic methods perform no
 * device I/O and require no firmware to be running.
 * `captureRestart(): Promise<TwinRestartScene>` captures source/settings and, for original binaries,
 * CPU memory plus queued musical state, then suspends playback. It allocates and rejects capture
 * failures without starting a rebuild. Other tiers retain source/settings for reboot only.
 * `cancelRestart(): void` unpauses the current engine after a failed rebuild; no source is replaced.
 * `restoreRestart(scene: TwinRestartScene): Promise<{exact:boolean}>` restores source, output volume,
 * master pot and musical state. Exact binary resume requires the saved SHA-256 to match the current
 * core; otherwise it boots the source with an explicit limitation note and returns exact:false.
 * Invalid scenes or failed worker boot/restore reject. Physical ports, Big Screen capture and active
 * recording buffers are not restored, and these methods never send physical-device MIDI. */
export class TwinEngine {
  private ctx: AudioContext | null = null;
  private output: GainNode | null = null;
  private node: AudioWorkletNode | null = null;
  private renderWorker: Worker | null = null;
  private playback: PlaybackRing | null = null;
  private preferredBackend: 'buffered-worker' | 'audio-worklet' = 'buffered-worker';
  private auditionNode: AudioWorkletNode | null = null;
  private state: SharedState | null = null;
  private wasm: ArrayBuffer | null = null;
  private seq = 0;
  private requestSeq = 0;
  private pending = new Map<string, { resolve: (m: WorkletReply) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>();
  private pump: ReturnType<typeof setInterval> | null = null;
  private lastPerfAt = 0;
  private displayCount = 0;
  private displaySampleAt = 0;
  private displayHz = 0;
  private capture: AudioCapture | null = null;
  private readonly recScratch = new Float32Array(2 * 16384);
  private midiAccess: MidiAccessLike | null = null;
  private readonly midiRecorder = new MidiRecorder();
  private readonly clock = new ClockFollower();
  private lastBpmPush = 0;
  private monitorSeq = 0;
  private monitorBuffer: MonitorEntry[] = [];
  private learnListeners = new Set<LearnListener>();
  private view: ProjectSimSession | null = null;     // project-sim: screens + flow on the UI thread
  private viewFrames = 0;
  private viewProject: ReturnType<typeof getProject> = null;
  private viewSelection: string | null = null;
  private device: HardwareSession | null = null;
  private ahead = 0;

  // ---- audio graph ----------------------------------------------------------------------------------

  /** Create the audio context and attenuated volume bus. Prefer worker emulation with buffered playback when shared memory is available; direct worklet remains an explicit comparison/fallback. Requires a user gesture; throws on core/worker initialization failure. */
  async ensureAudio(): Promise<void> {
    if (this.node && this.ctx) { this.resume(); return; }
    const AC = (globalThis as { AudioContext?: typeof AudioContext }).AudioContext;
    if (!AC) throw Object.assign(new Error('Web Audio is not available in this window'), { code: 'no_web_audio' });
    if (!this.wasm) {
      const res = await fetch(TWIN_WASM_URL);
      if (!res.ok) throw Object.assign(new Error(`The emulator core could not be loaded (${res.status} ${TWIN_WASM_URL})`), { code: 'no_core' });
      this.wasm = await res.arrayBuffer();
    }
    const ctx = new AC({ sampleRate: 44100, latencyHint: 'interactive' });
    try {
      if (ctx.sampleRate !== 44100) throw Object.assign(new Error(`The audio device refused 44.1 kHz (got ${ctx.sampleRate} Hz); the FM-1 runs at 44.1 kHz`), { code: 'sample_rate' });
      const isolated = (globalThis as { crossOriginIsolated?: boolean }).crossOriginIsolated === true;
      const buffered = this.preferredBackend === 'buffered-worker' && isolated && sharedArrayBufferAvailable();
      const playbackBuffer = buffered ? createPlaybackRing() : null;
      this.playback = playbackBuffer ? mapPlaybackRing(playbackBuffer) : null;
      await ctx.audioWorklet.addModule(buffered ? PLAYBACK_WORKLET_URL : TWIN_WORKLET_URL);
      const node = new AudioWorkletNode(ctx, buffered ? 'fm1box-buffered-playback' : PROCESSOR_NAME, { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2], ...(playbackBuffer ? { processorOptions: { ring: playbackBuffer } } : {}) });
      if (buffered) {
        this.renderWorker = new Worker(PLAYBACK_WORKER_URL, { name: 'fBox firmware audio' });
        this.renderWorker.onmessage = (event: MessageEvent) => this.onReply(event.data as WorkletReply);
        this.renderWorker.onerror = event => set({ status: 'error', error: `Firmware worker failed: ${event.message}` });
      }
      const output = ctx.createGain();
      output.gain.value = useTwin.getState().globalVolume;
      output.connect(ctx.destination);
      node.connect(output);
      this.output = output;
      node.port.onmessage = (e: MessageEvent) => this.onReply(e.data as WorkletReply);
      node.onprocessorerror = () => set({ status: 'error', error: 'The audio worklet processor crashed.' });
      ctx.onstatechange = () => set({ audioState: ctx.state });
      this.ctx = ctx; this.node = node;
      // SharedArrayBuffer needs cross-origin isolation (the app origin is isolated); otherwise the worklet posts throttled frames.
      const buffer = allocateSharedBuffer(isolated && sharedArrayBufferAvailable());
      this.state = mapSharedState(buffer, true);
      const ready = this.expect('ready', 20_000);
      const init = { type: 'init' as const, wasm: this.wasm.slice(0), state: this.state.shared ? buffer : null };
      if (this.renderWorker) this.renderWorker.postMessage({ ...init, ring: playbackBuffer, frame: Math.floor(ctx.currentTime * 44100) });
      else this.post(init);
      const r = await ready;
      set({ shared: r.type === 'ready' ? r.shared : false, audioState: ctx.state });
    } catch (err) {
      this.ctx = null; this.node = null; this.state = null; this.output = null;
      this.renderWorker?.terminate(); this.renderWorker = null; this.playback = null;
      void ctx.close().catch(() => undefined);
      throw err;
    }
    this.resume();
    if (!this.pump) this.pump = setInterval(() => this.tick(), 25);
  }
  /** Ask the context to run. Under an autoplay policy this only takes effect after a user gesture, so it is never awaited. */
  private resume(): void {
    const ctx = this.ctx;
    if (ctx && ctx.state === 'suspended') void ctx.resume().then(() => set({ audioState: ctx.state })).catch(() => undefined);
  }

  /** Send a validated session command to the selected backend; throws before audio initialization. */
  private post(m: WorkletRequest, transfer: Transferable[] = []): void {
    if (!this.node) throw Object.assign(new Error('The Twin audio engine is not started'), { code: 'not_started' });
    if (this.renderWorker) this.renderWorker.postMessage(m, transfer);
    else this.node.port.postMessage(m, transfer);
  }
  /** Select a backend while powered off for controlled A/B profiling; tears down old audio resources without changing the firmware selection or volume. */
  async setAudioBackend(backend: 'buffered-worker' | 'audio-worklet'): Promise<Record<string, unknown>> {
    if (useTwin.getState().status === 'running' || useTwin.getState().status === 'starting') throw new Error('Power off the Twin before changing its audio backend.');
    this.node?.disconnect(); this.auditionNode?.disconnect(); this.auditionNode = null; this.output?.disconnect(); this.renderWorker?.terminate();
    await this.ctx?.close();
    this.ctx = null; this.node = null; this.output = null; this.state = null; this.renderWorker = null; this.playback = null;
    this.preferredBackend = backend;
    return { backend };
  }
  private expect(key: string, timeoutMs = 15_000): Promise<WorkletReply> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(key); reject(Object.assign(new Error(`The audio worklet did not answer (${key})`), { code: 'timeout' })); }, timeoutMs);
      this.pending.set(key, { resolve, reject, timer });
    });
  }
  private settle(key: string, reply: WorkletReply | null, error?: Error): boolean {
    const p = this.pending.get(key);
    if (!p) return false;
    this.pending.delete(key);
    clearTimeout(p.timer);
    if (error) p.reject(error); else p.resolve(reply!);
    return true;
  }
  private onReply(m: WorkletReply): void {
    switch (m.type) {
      case 'ready': this.settle('ready', m); break;
      case 'booted': this.settle(`boot:${m.seq}`, m); break;
      case 'snapshot': this.settle(`req:${m.request}`, m); break;
      case 'checkpoint': this.settle(`req:${m.request}`, m); break;
      case 'restored': this.settle(`req:${m.request}`, m); break;
      case 'status': this.settle(`req:${m.request}`, m); break;
      case 'error': {
        const err = Object.assign(new Error(m.message), { code: m.code });
        const handled = (m.seq !== undefined && this.settle(`boot:${m.seq}`, null, err)) || (m.request !== undefined && this.settle(`req:${m.request}`, null, err)) || this.settle('ready', null, err);
        if (m.fatal) set({ status: 'error', error: m.message });
        else if (!handled) set({ error: m.message });
        break;
      }
      case 'frame': this.onFallbackFrame(m); break;
    }
  }
  /** No SharedArrayBuffer: mirror the posted copies into the local block so every reader works the same way. */
  private onFallbackFrame(m: Extract<WorkletReply, { type: 'frame' }>): void {
    const s = this.state;
    if (!s) return;
    s.header.set(m.header); s.meters.set(m.meters); s.leds.set(m.leds); s.scope.set(m.scope);
    if (m.lcd) { s.lcd.set(m.lcd); }
    if (m.rec && this.capture) this.capture.pushInterleaved(m.rec, m.rec.length / 2);
    if (m.out) for (let i = 0; i + 3 < m.out.length; i += 4) this.onSessionMidi(m.out[i]! >>> 0, m.out[i + 1]!, m.out[i + 2]!, m.out[i + 3]!);
  }

  // ---- sessions -------------------------------------------------------------------------------------

  /** Boot an original source or explicitly selected converted module in the active audio backend. Converted modules require the buffered worker. Resolves after successful boot; rejects without replacing a valid session on validation failure. */
  async start(source: TwinSourceRef, opts: { mhz?: number; jit?: boolean; flashImage?: Uint8Array } = {}): Promise<void> {
    const before = useTwin.getState();
    const mhz = opts.mhz ?? before.mhz, jit = opts.jit ?? before.jit;
    const wasRunning = before.status === 'running';
    set({ status: 'starting', error: null });
    try {
      await this.ensureAudio();
      const seq = ++this.seq;
      let boot: BootRequest, label: string;
      // the UI-thread half of a project simulation; it replaces the current view only once the boot succeeded
      let view: ProjectSimSession | null = null;
      if (source.kind === 'project-sim') {
        const project = getProject();
        if (!project) throw Object.assign(new Error('No project is open'), { code: 'no_project' });
        const deps = projectSimDeps();
        const sim = project as unknown as SimProject;
        this.viewProject = project;
        this.viewSelection = useSelection.getState().screenId;
        const graphId = source.graphId ?? (source.instrumentId ? sim.instruments?.[source.instrumentId]?.graphId : Object.values(sim.instruments ?? {}).find((i) => i.graphId)?.graphId) ?? Object.keys(sim.graphs ?? {})[0];
        label = source.label ?? `${project.name} (simulation)`;
        // screens + flow are simulated here; only the DSP graph goes to the audio thread
        if (deps.renderScreen) view = new ProjectSimSession(sim, { renderScreen: deps.renderScreen, createFlow: deps.createFlow, missing: [] }, { screenId: source.screenId });
        if (graphId && deps.compilePlan) {
          const plan = deps.compilePlan(sim, graphId, 44100);
          boot = { type: 'boot', seq, tier: 'project-sim', project: { graphs: { [graphId]: sim.graphs![graphId]! }, instruments: sim.instruments, controlMap: sim.controlMap }, plan, graphId };
        } else if (view) {
          // display-only simulation: nothing for the audio thread to run
          this.post({ type: 'shutdown' });
          this.afterBoot(source, label, 'project-sim', 0, [...deps.missing, ...(graphId ? [] : ['audio: the project has no DSP graph'])], mhz, jit, view);
          return;
        } else throw Object.assign(new Error(`Project simulation is unavailable: ${deps.missing.join('; ') || 'the project has no graph and no screen'}`), { code: 'tier_unavailable' });
      } else {
        let data: Uint8Array;
        if (source.kind === 'bytes') { data = source.data; label = source.label; }
        else {
          const input = source.kind === 'library' ? { firmwareId: source.firmwareId, version: source.version } : source.kind === 'file' ? { path: source.path } : { source: 'project-build' };
          const r = await callTool<{ dataBase64: string; label: string }>('twin.package.read', input);
          data = base64ToBytes(r.dataBase64); label = source.label ?? r.label;
        }
        this.ahead = 1024;
        boot = { type: 'boot', seq, tier: source.kind === 'bytes' && source.format === 'vibe-wasm' ? 'source-wasm' : 'binary-emu', package: data, mhz, jit, ahead: this.ahead, flashImage: opts.flashImage };
      }
      const booted = this.expect(`boot:${seq}`, 30_000);
      this.post(boot);
      const r = await booted;
      if (r.type !== 'booted') throw new Error('unexpected reply');
      const viewNotes = view ? view.status().notes : [];
      this.afterBoot(source, label, r.tier, r.board, [...r.notes.filter((n) => !/UI thread/.test(n)), ...viewNotes], mhz, jit, view);
      this.pushConfig();
    } catch (err) {
      // the worklet replaces a session only after the new one booted: a failed boot leaves the old one running
      set({ status: wasRunning ? 'running' : 'error', error: (err as { message?: string })?.message ?? String(err) });
      throw err;
    }
  }
  /** Adopt a successful boot and reset source-specific display measurements, preview state and control observation. */
  private afterBoot(source: TwinSourceRef, label: string, tier: FidelityTier, board: number, notes: string[], mhz: number, jit: boolean, view: ProjectSimSession | null): void {
    this.displayCount = 0; this.displayHz = 0; this.displaySampleAt = performance.now();
    this.view?.dispose();
    this.view = view;
    this.viewFrames = 0;
    liveValues().clearParams();
    this.publishParams();
    observeTwinControl(null);
    set({ status: 'running', error: null, source, sourceLabel: label, tier, tierInfo: TIER_INFO[tier], board, notes, mhz, jit });
    set({masterPot:900/1023});
  }

  async stop(): Promise<void> {
    if (this.node) this.post({ type: 'shutdown' });
    this.view?.dispose(); this.view = null;
    liveValues().clearParams();
    observeTwinControl(null);
    set({ status: 'off', tier: null, tierInfo: null, sourceLabel: null, notes: [], error: null, perf: EMPTY_PERF, recordingAudio: false });
    this.capture = null;
    void this.ctx?.suspend().catch(() => undefined);
  }
  /** Power cycle (flash kept) or factory reboot. */
  async reset(factory = false): Promise<void> {
    const s = useTwin.getState();
    if (s.status !== 'running' || !s.source) return;
    if (s.tier === 'binary-emu') this.post({ type: 'reset', factory });
    else await this.start(s.source);
  }
  get running(): boolean { return useTwin.getState().status === 'running'; }

  private pushConfig(): void {
    if (!this.node) return;
    const s = useTwin.getState();
    const c: ConfigRequest = {
      type: 'config', gain: s.gain, muted: s.muted, recording: s.recordingAudio, metronome: s.transport.metronome, bpm: s.transport.bpm, sendClock: s.transport.sendClock,
      seqEnabled: s.seq.enabled, seqChannel: s.seq.channel, seqGate: s.seq.gate, seqLength: s.seq.length,
    };
    this.post(c);
    this.post({ type: 'sequence', notes: s.seq.notes, velocities: s.seq.velocities, on: s.seq.on });
  }
  /** Update Twin gain/mute or application output volume (0–1). Nonfinite volume is ignored; changes ramp over 10 ms and cover playback plus auditions without changing recorded samples. */
  config(patch: Partial<Pick<TwinUiState, 'gain' | 'muted' | 'globalVolume'>>): void {
    const next = { ...patch };
    if (next.globalVolume !== undefined) {
      if (!Number.isFinite(next.globalVolume)) delete next.globalVolume;
      else next.globalVolume = Math.max(0, Math.min(1, next.globalVolume));
    }
    set(next);
    if (this.output && this.ctx) this.output.gain.setTargetAtTime(useTwin.getState().globalVolume, this.ctx.currentTime, 0.01);
    this.pushConfig();
  }
  setTransport(patch: Partial<TwinUiState['transport']>): void { set((s) => ({ transport: { ...s.transport, ...patch } })); this.pushConfig(); }
  setSequence(patch: Partial<TwinUiState['seq']>): void { set((s) => ({ seq: { ...s.seq, ...patch } })); this.pushConfig(); }
  transport(command: 'start' | 'stop' | 'continue'): void {
    if (!this.node || !this.running) return;
    this.post({ type: 'transport', command });
    set((s) => ({ transport: { ...s.transport, playing: command !== 'stop' } }));
  }

  // ---- inputs ---------------------------------------------------------------------------------------

  private sendEvent(kind: number, a: number, b: number, delayFrames = 0): void {
    const st = this.state;
    if (!this.node || !st) return;
    if (st.shared) { if (!pushCommand(st, delayFrames, kind, a, b)) this.post({ type: 'event', delayFrames, kind, a, b }); }
    else this.post({ type: 'event', delayFrames, kind, a, b });
  }
  /** Submit a hardware-profile control to the running session and publish its input observation for inspection. */
  control(controlId: string, action: ControlAction, value?: number, delayMs = 0): void {
    if (!this.running) return;
    const e = controlEvent({ controls: FM1_CONTROL_BINDINGS }, controlId, action, value);
    this.sendEvent(e.kind, e.a, e.b, Math.round(delayMs * 44.1));
    if(controlId==='pot.MASTER'&&action==='set'&&value!==undefined)set({masterPot:Math.max(0,Math.min(1,value))});
    observeTwinControl({controlId,label:FM1_CONTROL_BINDINGS.find(c=>c.id===controlId)?.label??controlId,action,value});
    this.view?.event(e.kind, e.a, e.b);
    this.publishParams();
  }
  /** Expose the simulation's current instrument parameter values to the live-value hub. */
  private publishParams(): void {
    if (this.view) liveValues().setParams(this.view.paramValues());
  }
  /** MIDI into the device's MIDI IN (and to an attached FM-1 when mirroring is on). */
  midiToSession(bytes: ArrayLike<number>, port = 'virtual', delayMs = 0): void {
    if (bytes.length === 0) return;
    const now = performance.now();
    this.logMidi('in', port, bytes, now);
    // every MIDI message that reaches the Twin's MIDI IN (routed ports, keyboards, scripts) is a live value
    liveValues().feed(bytes, port);
    if (useTwin.getState().recordingMidi) this.midiRecorder.push(bytes, now + delayMs);
    if (useTwin.getState().device.mirror) {
      // the running device capture (Device tab) or a session opened with openDevice()
      const target = getCaptureController()?.activeSession() ?? this.device;
      target?.midi(bytes);
    }
    // locally generated notes (virtual / computer keyboard, scripts) also go to the enabled external outputs;
    // MIDI that came in from a port is never echoed back out (no feedback loops through a loopback port)
    if (LOCAL_PORTS.has(port)) this.sendToOutputs(Array.from(bytes as ArrayLike<number>), false);
    if (!this.running) return;
    if (bytes.length <= 3) this.sendEvent(EV_MIDI, packMidi(bytes), bytes.length, Math.round(delayMs * 44.1));
    else this.post({ type: 'midi', bytes: Array.from(bytes as ArrayLike<number>), delayFrames: Math.round(delayMs * 44.1) });
    this.view?.midi(bytes);
  }
  /** Run a script in real time (atMs = delay from now). Used by the twin.live.input renderer service. */
  runScript(script: readonly ScriptEvent[]): { events: number } {
    for (const ev of script) {
      if (ev.midi?.length) this.midiToSession(ev.midi, 'script', ev.atMs);
      else if (ev.control) {
        const action = ev.action ?? 'tap';
        if (action === 'tap') { this.control(ev.control, 'press', undefined, ev.atMs); this.control(ev.control, 'release', undefined, ev.atMs + (ev.holdMs ?? 80)); }
        else this.control(ev.control, action, ev.value, ev.atMs);
      }
    }
    return { events: script.length };
  }

  // ---- display ---------------------------------------------------------------------------------------

  /** Copy the current LCD into `target` when it changed since `knownRevision`. Returns the revision, or -1 when unchanged / unavailable. */
  readLcd(target: Uint16Array, knownRevision: number): number {
    if (this.view) {
      const rev = this.view.lcdRevision();
      if (rev === knownRevision) return -1;
      target.set(this.view.lcd());
      return rev;
    }
    const st = this.state;
    if (!st || !this.running) return -1;
    if (Atomics.load(st.header, H.LCD_REVISION) === knownRevision) return -1;
    return readLcd(st, target);
  }
  /** 41 LED levels (zeros when the tier has none). */
  leds(): Float32Array | null { return this.state && this.running && !this.view ? this.state.leds : null; }
  sharedState(): SharedState | null { return this.state; }
  readScope(target: Float32Array): void { if (this.state) readScope(this.state, target); else target.fill(0); }
  meters(): Float32Array | null { return this.state ? this.state.meters : null; }
  deviceSession(): HardwareSession | null { return this.device; }

  // ---- the 25 ms pump (UI thread; never the audio thread) --------------------------------------------

  private tick(): void {
    const st = this.state;
    if (!st) return;
    if (this.view && this.running && useTwin.getState().source?.kind === 'project-sim') {
      const project = getProject(), previous = this.viewProject;
      if (!project) { void this.stop(); return; }
      if (project !== previous) {
        this.viewProject = project;
        if (!previous || project.id !== previous.id || project.graphs !== previous.graphs || project.instruments !== previous.instruments || project.controlMap !== previous.controlMap) {
          // Recompile audio and mappings when their editable model changes. Invalid graphs surface in the Twin.
          void this.start({kind:'project-sim'}).catch(() => undefined);
          return;
        }
        this.view.updateProject(project as unknown as SimProject);
      }
      const selected = useSelection.getState().screenId;
      if (selected !== this.viewSelection) {
        this.viewSelection = selected;
        if (selected) this.view.previewScreen(selected);
      }
    }
    if (st.shared) {
      drainOut(st, (frame, packed, length, source) => this.onSessionMidi(frame, packed, length, source));
      if (this.capture) {
        for (;;) { const n = drainRecording(st, this.recScratch); if (n === 0) break; this.capture.pushInterleaved(this.recScratch, n); }
      }
    }
    if (this.view && this.ctx) {
      // advance the UI-thread simulation (flow timers, transitions) on the audio clock
      const target = Math.floor(this.ctx.currentTime * 44100);
      let todo = Math.min(target - this.viewFrames, 44100);
      if (this.viewFrames === 0) { this.viewFrames = target; todo = 0; }
      while (todo > 0) { const n = Math.min(1024, todo); this.view.render(n); todo -= n; this.viewFrames += n; }
      this.viewFrames = target;
    }
    if (this.monitorBuffer.length && !useTwin.getState().monitorPaused) {
      const add = this.monitorBuffer; this.monitorBuffer = [];
      set((s) => ({ monitor: [...s.monitor, ...add].slice(-300) }));
    } else if (this.monitorBuffer.length > 2000) this.monitorBuffer.length = 0;
    const now = performance.now();
    if (now - this.lastPerfAt > 250) { this.lastPerfAt = now; this.publishPerf(); }
  }

  /** Count a changed emulator image after canvas submission. This excludes RAF ticks and blank power-off frames. */
  displayPresented(): void { this.displayCount++; }

  /** Publish measured LCD submissions and core timing plus estimated queue/control latency. Worker render overloads are not audio-thread deadline misses; playback-ring counters report actual queue starvation. */
  private publishPerf(): void {
    const st = this.state, ctx = this.ctx;
    if (!st) return;
    const now = performance.now();
    if (!this.displaySampleAt) { this.displaySampleAt = now; this.displayCount = 0; }
    else if (now - this.displaySampleAt >= 1000) {
      this.displayHz = this.displayCount * 1000 / (now - this.displaySampleAt);
      this.displaySampleAt = now; this.displayCount = 0;
    }
    const h = st.header, flags = h[H.FLAGS]!;
    const base = ctx ? ctx.baseLatency : NaN, out = ctx ? (ctx as AudioContext & { outputLatency?: number }).outputLatency ?? NaN : NaN;
    const outputLatencyMs = Number.isFinite(base) || Number.isFinite(out) ? ((Number.isFinite(base) ? base : 0) + (Number.isFinite(out) ? out : 0)) * 1000 : null;
    // a control reaches the session at the next quantum (<= 128 frames) and, in binary-emu, up to `ahead` frames later
    const inputLatencyMs = ((128 + (this.playback ? Atomics.load(this.playback.header, P.TARGET) : 0) + (useTwin.getState().tier === 'binary-emu' ? this.ahead : 0)) * 1000) / 44100;
    const perf: TwinPerf = {
      displayHz: this.displayHz,
      load: st.meters[M.LOAD]!, loadWorst: st.meters[M.LOAD_WORST]!, underruns: h[H.UNDERRUNS]!, starved: h[H.STARVED]!, overloads: h[H.OVERLOADS]!, throttled: h[H.THROTTLED]!, clipped: h[H.CLIPPED]!,
      emulatedMs: h[H.EMU_MS]!, framesRendered: framesRendered(st), lateEvents: h[H.EVENTS_LATE]!, droppedEvents: h[H.EVENTS_DROPPED]! + h[H.CMD_DROPPED]!, recDropped: h[H.REC_DROPPED]!,
      outputLatencyMs, inputLatencyMs, roundTripMs: outputLatencyMs === null ? null : outputLatencyMs + inputLatencyMs,
      overloaded: !!(flags & FLAG.OVERLOADED), halted: !!(flags & FLAG.HALTED), cpu1Fault: !!(flags & FLAG.CPU1_FAULT), audioStarted: !!(flags & FLAG.AUDIO_STARTED),
    };
    const s = useTwin.getState();
    const playing = !!(flags & FLAG.TRANSPORT);
    set({
      perf, recordedSeconds: this.capture ? this.capture.frames / 44100 : s.recordedSeconds,
      ...(playing !== s.transport.playing && s.status === 'running' ? { transport: { ...s.transport, playing } } : {}),
      ...(s.timeline && s.timeline.playing !== !!(flags & FLAG.TIMELINE) ? { timeline: { ...s.timeline, playing: !!(flags & FLAG.TIMELINE) } } : {}),
    });
  }
  /** Sequencer step currently sounding (-1 when stopped); read by the sequencer view's own frame loop. */
  seqStep(): number { return this.state ? this.state.header[H.SEQ_STEP]! : -1; }

  // ---- audio recording ---------------------------------------------------------------------------------

  startAudioRecording(): void {
    if (!this.running) return;
    this.capture = new AudioCapture(44100);
    set({ recordingAudio: true, recordedSeconds: 0 });
    this.pushConfig();
  }
  /** Stop and save the WAV through the twin.file.write tool (project reports/twin/audio/ or a project-relative path). */
  async stopAudioRecording(opts: { name?: string; path?: string } = {}): Promise<{ path: string; bytes: number; seconds: number } | null> {
    const cap = this.capture;
    if (!cap) return null;
    set({ recordingAudio: false });
    this.pushConfig();
    await new Promise((r) => setTimeout(r, 80));           // let the ring drain
    this.tick();
    this.capture = null;
    if (cap.frames === 0) return null;
    const saved = await this.saveBytes('wav', cap.toWav('pcm16'), opts.name ?? `twin-${stamp()}`, opts.path);
    return { ...saved, seconds: cap.frames / 44100 };
  }
  /** Write bytes through the main process (the sandboxed window has no file access), in chunks. */
  async saveBytes(kind: 'wav' | 'mid' | 'png' | 'fm1snap', bytes: Uint8Array, name: string, path?: string): Promise<{ path: string; bytes: number }> {
    const CHUNK = 6 << 20;
    let result = { path: '', bytes: 0 };
    for (let o = 0; o < bytes.length || o === 0; o += CHUNK) {
      result = await callTool<{ path: string; bytes: number }>('twin.file.write', { kind, name, path, dataBase64: bytesToBase64(bytes.subarray(o, o + CHUNK)), append: o > 0 });
      if (bytes.length === 0) break;
    }
    set({ lastSaved: { kind, path: result.path } });
    return result;
  }

  async screenshot(scale = 2, name?: string): Promise<{ path: string; bytes: number; litPixels: number }> {
    const frame = new Uint16Array(LCD_WIDTH * LCD_HEIGHT);
    this.currentLcd(frame);
    const saved = await this.saveBytes('png', lcdToPng(frame, scale), name ?? `twin-${stamp()}`);
    return { ...saved, litPixels: litPixels(frame) };
  }
  /** The LCD as it is now (a consistent copy; retries the seqlock a few times). */
  currentLcd(target: Uint16Array): number {
    if (this.view) { target.set(this.view.lcd()); return this.view.lcdRevision(); }
    const st = this.state;
    if (!st || !this.running) { target.fill(0); return 0; }
    for (let i = 0; i < 8; i++) { const rev = readLcd(st, target); if (rev >= 0) return rev; }
    target.set(st.lcd);
    return st.header[H.LCD_REVISION]!;
  }

  // ---- snapshots -----------------------------------------------------------------------------------------

  /** Capture the running original binary and musical scene for F5. Other tiers retain source/settings and reboot.
   * Allocates off the audio thread, then suspends output/processing until restart or cancellation. */
  async captureRestart(): Promise<TwinRestartScene> {
    const s = useTwin.getState();
    const state = structuredClone({ source:s.source, sourceLabel:s.sourceLabel, status:s.status, mhz:s.mhz, jit:s.jit,
      gain:s.gain, muted:s.muted, globalVolume:s.globalVolume, masterPot:s.masterPot, seq:s.seq, transport:s.transport, timeline:s.timeline, sinkId:s.sinkId });
    let checkpoint: ProcessorCheckpoint | undefined, coreHash: string | undefined;
    if (s.status === 'running' && s.tier === 'binary-emu') {
      this.post({type:'config',paused:true});
      try {
        checkpoint = (await this.request(request=>({type:'checkpoint',request}), 'checkpoint')).checkpoint;
        coreHash = await this.coreDigest();
      } catch (error) { this.post({type:'config',paused:false}); throw error; }
    }
    await this.ctx?.suspend();
    return {version:1,state,checkpoint,coreHash};
  }

  /** Resume the old session after a cancelled/failed rebuild without rebooting firmware. */
  cancelRestart(): void { this.post({type:'config',paused:false}); this.resume(); }

  /** Restore firmware, CPU scene and musical timing after an F5 restart. A changed core causes an explicit reboot notice.
   * No physical MIDI port, capture, recording or external-output connection is restored. */
  async restoreRestart(scene: TwinRestartScene): Promise<{exact:boolean}> {
    if (scene.version !== 1) throw Error('Unsupported restart scene.');
    const s = scene.state;
    this.config({gain:s.gain,muted:s.muted,globalVolume:s.globalVolume});
    this.setTransport({...s.transport,playing:false}); this.setSequence(s.seq);
    set({source:s.source,mhz:s.mhz,jit:s.jit});
    if (s.status !== 'running' || !s.source) return {exact:false};
    const source = scene.checkpoint ? {kind:'bytes' as const,label:s.sourceLabel??'Restored firmware',data:scene.checkpoint.emulator.package} : s.source;
    await this.start(source,{mhz:s.mhz,jit:s.jit});
    const exact = !!scene.checkpoint && scene.coreHash === await this.coreDigest();
    if (exact) {
      await this.request(request=>({type:'resume-checkpoint',request,checkpoint:scene.checkpoint!}), 'restored');
      set({source:s.source,sourceLabel:s.sourceLabel,masterPot:s.masterPot,transport:s.transport,timeline:s.timeline});
    } else {
      set({notes:[...useTwin.getState().notes,'Firmware rebooted: exact scene restore requires an unchanged original-binary core.']});
    }
    if (s.sinkId) await this.setAudioOutput(s.sinkId).catch(()=>undefined);
    return {exact};
  }

  /** SHA-256 binds an internal memory checkpoint to the exact executable core; never apply heap images to another build. */
  private async coreDigest(): Promise<string> {
    if (!this.wasm) throw Error('Emulator core is unavailable.');
    return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',this.wasm)),b=>b.toString(16).padStart(2,'0')).join('');
  }

  private async request<T extends WorkletReply['type']>(make: (request: number) => WorkletRequest, _type: T, transfer: Transferable[] = []): Promise<Extract<WorkletReply, { type: T }>> {
    const request = ++this.requestSeq;
    const reply = this.expect(`req:${request}`);
    this.post(make(request), transfer);
    return (await reply) as Extract<WorkletReply, { type: T }>;
  }
  async snapshotSave(name: string): Promise<{ path: string; bytes: number }> {
    const r = await this.request((request) => ({ type: 'snapshot', request }), 'snapshot');
    const s = useTwin.getState();
    return this.saveBytes('fm1snap', encodeSnapshot(r.snapshot, { name, firmware: s.sourceLabel, createdAt: new Date().toISOString() }), name);
  }
  async snapshotRestore(nameOrPath: string): Promise<void> {
    const file = await callTool<{ dataBase64: string }>('twin.file.read', { path: nameOrPath });
    const snapshot: Fm1Snapshot = decodeSnapshot(base64ToBytes(file.dataBase64)).snapshot;
    await this.request((request) => ({ type: 'restore', request, snapshot }), 'restored');
  }
  /** Request full core status, including JIT compilation failures/timing. Returns null while off; rejects if the backend does not answer. */
  async sessionStatus(): Promise<SessionStatus | null> {
    if (!this.node || !this.running) return this.view ? this.view.status() : null;
    const r = await this.request((request) => ({ type: 'status', request }), 'status');
    return (r.status as SessionStatus | null) ?? (this.view ? this.view.status() : null);
  }

  // ---- audio output device ---------------------------------------------------------------------------------

  async listAudioOutputs(): Promise<{ id: string; label: string }[]> {
    const md = (globalThis as { navigator?: { mediaDevices?: { enumerateDevices(): Promise<{ kind: string; deviceId: string; label: string }[]> } } }).navigator?.mediaDevices;
    if (!md) return [];
    const all = await md.enumerateDevices();
    return all.filter((d) => d.kind === 'audiooutput').map((d, i) => ({ id: d.deviceId, label: d.label || `Output ${i + 1}` }));
  }
  /** Route the Twin's audio to another output device (e.g. an audio loopback device a DAW records from). */
  async setAudioOutput(deviceId: string): Promise<void> {
    await this.ensureAudio();
    const ctx = this.ctx as AudioContext & { setSinkId?: (id: string) => Promise<void> };
    if (!ctx.setSinkId) throw Object.assign(new Error('This runtime cannot switch the audio output device (AudioContext.setSinkId is missing)'), { code: 'not_supported' });
    await ctx.setSinkId(deviceId);
    set({ sinkId: deviceId });
  }

  // ---- Web MIDI ------------------------------------------------------------------------------------------------

  /** Ask for Web MIDI (the main process grants midi + midiSysex to the app origin) and start tracking ports (hot-plug). */
  async initMidi(): Promise<void> {
    const nav = (globalThis as { navigator?: { requestMIDIAccess?: (o?: { sysex?: boolean }) => Promise<unknown> } }).navigator;
    if (!nav?.requestMIDIAccess) { set((s) => ({ midi: { ...s.midi, supported: false, access: 'denied', error: 'Web MIDI is not available in this window.' } })); return; }
    if (this.midiAccess) { this.refreshMidiPorts(); return; }
    set((s) => ({ midi: { ...s.midi, supported: true, access: 'pending', error: null } }));
    try {
      let access: unknown;
      try { access = await nav.requestMIDIAccess({ sysex: true }); } catch { access = await nav.requestMIDIAccess(); }
      this.midiAccess = access as MidiAccessLike;
      this.midiAccess.onstatechange = () => this.refreshMidiPorts();
      set((s) => ({ midi: { ...s.midi, access: 'granted' } }));
      this.refreshMidiPorts();
    } catch (err) {
      set((s) => ({ midi: { ...s.midi, access: 'denied', error: `MIDI access was not granted: ${(err as Error).message}` } }));
    }
  }
  private refreshMidiPorts(): void {
    const access = this.midiAccess;
    if (!access) return;
    const prev = useTwin.getState().midi;
    const inputs: MidiInputState[] = [];
    access.inputs.forEach((port) => {
      const old = prev.inputs.find((i) => i.id === port.id);
      inputs.push({ id: port.id, name: port.name ?? 'MIDI input', manufacturer: port.manufacturer ?? '', connected: port.state !== 'disconnected', route: old?.route ?? { ...DEFAULT_ROUTE }, followClock: old?.followClock ?? false });
      port.onmidimessage = (e) => { if (e.data) this.onMidiInput(port.id, e.data, e.timeStamp); };
    });
    const outputs: MidiOutputState[] = [];
    access.outputs.forEach((port) => {
      const old = prev.outputs.find((o) => o.id === port.id);
      outputs.push({ id: port.id, name: port.name ?? 'MIDI output', manufacturer: port.manufacturer ?? '', connected: port.state !== 'disconnected', sendNotes: old?.sendNotes ?? false, sendClock: old?.sendClock ?? false });
    });
    set((s) => ({ midi: { ...s.midi, inputs, outputs } }));
  }
  setInputRoute(id: string, patch: Partial<MidiRoute> & { followClock?: boolean }): void {
    set((s) => ({ midi: { ...s.midi, inputs: s.midi.inputs.map((i) => (i.id === id ? { ...i, followClock: patch.followClock ?? i.followClock, route: { ...i.route, ...patch } } : patch.followClock ? { ...i, followClock: false } : i)) } }));
  }
  setOutputRoute(id: string, patch: Partial<Pick<MidiOutputState, 'sendNotes' | 'sendClock'>>): void {
    set((s) => ({ midi: { ...s.midi, outputs: s.midi.outputs.map((o) => (o.id === id ? { ...o, ...patch } : o)) } }));
  }
  private onMidiInput(portId: string, data: Uint8Array, timeStamp: number): void {
    const s = useTwin.getState();
    const input = s.midi.inputs.find((i) => i.id === portId);
    if (!input) return;
    const status = data[0]!;
    if (input.followClock && status >= 0xf8) this.followClock(status, timeStamp);
    const routed = applyRoute(data, input.route);
    if (!routed) return;
    if (s.learn.active) {
      const learned = learnFromMessage(routed);
      if (learned) { set({ learn: { active: false, last: learned } }); for (const l of this.learnListeners) l(learned, Uint8Array.from(routed as ArrayLike<number>)); }
    }
    if (status === MIDI.ACTIVE_SENSE) return;
    this.midiToSession(routed, input.name);
  }
  /** Follow an external clock: tempo from the tick spacing, transport from start / stop / continue. */
  private followClock(status: number, timeMs: number): void {
    const bpm = this.clock.feed(status, timeMs);
    if (status === MIDI.START) this.transport('start');
    else if (status === MIDI.STOP) this.transport('stop');
    else if (status === MIDI.CONTINUE) this.transport('continue');
    else if (bpm && timeMs - this.lastBpmPush > 250) {
      this.lastBpmPush = timeMs;
      const rounded = Math.round(bpm * 10) / 10;
      if (rounded !== useTwin.getState().transport.bpm) { set((s) => ({ transport: { ...s.transport, bpm: rounded, followedBpm: rounded } })); this.pushConfig(); }
    }
  }
  /** MIDI produced by the session side (device MIDI out, sequencer / timeline notes, clock): monitor + external outputs. */
  private onSessionMidi(frame: number, packed: number, length: number, source: number): void {
    const bytes = length > 2 ? [packed & 0xff, (packed >> 8) & 0xff, (packed >> 16) & 0xff] : length > 1 ? [packed & 0xff, (packed >> 8) & 0xff] : [packed & 0xff];
    const isClock = source === OUT_SRC.CLOCK;
    if (!isClock || bytes[0] !== MIDI.CLOCK) this.logMidi('out', source === OUT_SRC.DEVICE ? 'device' : source === OUT_SRC.SEQUENCER ? 'sequencer' : 'clock', bytes, performance.now());
    if (!isClock) liveValues().feed(bytes, source === OUT_SRC.DEVICE ? 'device-out' : 'sequencer');
    if (source === OUT_SRC.SEQUENCER && useTwin.getState().recordingMidi) this.midiRecorder.push(bytes, performance.now());
    if (!this.midiAccess) return;
    // schedule at the time the frame reaches the speakers, so external gear stays in step with what is heard
    let at: number | undefined;
    const ctx = this.ctx as (AudioContext & { getOutputTimestamp?: () => { contextTime?: number; performanceTime?: number } }) | null;
    const ts = ctx?.getOutputTimestamp?.();
    if (ts && ts.contextTime !== undefined && ts.performanceTime !== undefined) {
      at = ts.performanceTime + (frame / 44100 - ts.contextTime) * 1000;
      if (!(at > performance.now())) at = undefined;
    }
    this.sendToOutputs(bytes, isClock, at);
  }
  /** Send to every enabled external output (notes or clock, per the output's switches). */
  private sendToOutputs(bytes: number[], isClock: boolean, at?: number): void {
    const access = this.midiAccess;
    if (!access) return;
    for (const o of useTwin.getState().midi.outputs) {
      if (!o.connected || !(isClock ? o.sendClock : o.sendNotes)) continue;
      try { access.outputs.get(o.id)?.send(bytes, at); } catch { /* a port that vanished mid-send is reported by the next statechange */ }
    }
  }
  private logMidi(direction: 'in' | 'out', port: string, bytes: ArrayLike<number>, timeMs: number): void {
    if (bytes[0] === MIDI.CLOCK || bytes[0] === MIDI.ACTIVE_SENSE) return;
    const d = describeMidi(bytes);
    this.monitorBuffer.push({ n: ++this.monitorSeq, timeMs, direction, port, text: d.text, channel: d.channel, hex: Array.from(bytes as ArrayLike<number>, (b) => b.toString(16).padStart(2, '0')).slice(0, 8).join(' ') });
  }
  clearMonitor(): void { this.monitorBuffer = []; set({ monitor: [] }); }
  pauseMonitor(paused: boolean): void { set({ monitorPaused: paused }); }

  /** MIDI learn hook: arm it, the next CC / note / program / bend from an enabled input is reported. */
  startLearn(): void { set((s) => ({ learn: { ...s.learn, active: true } })); }
  cancelLearn(): void { set((s) => ({ learn: { ...s.learn, active: false } })); }
  onLearn(listener: LearnListener): () => void { this.learnListeners.add(listener); return () => this.learnListeners.delete(listener); }

  // ---- MIDI recording and Standard MIDI File playback ----------------------------------------------------------

  startMidiRecording(): void { this.midiRecorder.start(performance.now()); set({ recordingMidi: true }); }
  async stopMidiRecording(name?: string): Promise<{ path: string; bytes: number; events: number } | null> {
    this.midiRecorder.stop();
    set({ recordingMidi: false });
    if (this.midiRecorder.count === 0) return null;
    const saved = await this.saveBytes('mid', writeSmf(this.midiRecorder.toSmf()), name ?? `twin-${stamp()}`);
    return { ...saved, events: this.midiRecorder.count };
  }
  /** Load a .mid for playback by the sample-accurate scheduler in the worklet. */
  loadMidiFile(bytes: Uint8Array, name: string): { seconds: number; events: number } {
    const tl = smfTimeline(readSmf(bytes));
    if (this.node) this.post({ type: 'timeline', events: tl.events });
    set({ timeline: { name, seconds: tl.durationSeconds, playing: false } });
    this.timelineEvents = tl.events;
    return { seconds: tl.durationSeconds, events: tl.events.length };
  }
  private timelineEvents: { seconds: number; bytes: Uint8Array }[] | null = null;
  playMidiFile(play: boolean): void {
    if (!this.node || !this.running || !this.timelineEvents) return;
    if (play) this.post({ type: 'timeline', events: this.timelineEvents, play: true }); else this.post({ type: 'timeline-control', command: 'stop' });
    set((s) => ({ timeline: s.timeline ? { ...s.timeline, playing: play } : null }));
  }

  // ---- audition (a second, independent worklet voice so a running emulation is not disturbed) ---------------------

  /** Play a temporary DSP voice through the application volume bus without interrupting firmware playback. Throws when no project/graph/backend is available or the voice times out. */
  async audition(req: { instrumentId?: string; graphId?: string; note?: number; velocity?: number; ms?: number }): Promise<{ played: boolean; graphId: string; note: number; ms: number; tier: 'project-sim' }> {
    const project = getProject();
    if (!project) throw Object.assign(new Error('No project is open'), { code: 'no_project' });
    const deps = projectSimDeps();
    if (!deps.compilePlan) throw Object.assign(new Error(`Audition is unavailable: ${deps.missing.find((m) => m.startsWith('audio')) ?? 'no DSP backend'}`), { code: 'audition_unavailable' });
    const sim = project as unknown as SimProject;
    const graphId = req.graphId ?? (req.instrumentId ? sim.instruments?.[req.instrumentId]?.graphId : undefined) ?? Object.values(sim.instruments ?? {}).find((i) => i.graphId)?.graphId ?? Object.keys(sim.graphs ?? {})[0];
    if (!graphId || !sim.graphs?.[graphId]) throw Object.assign(new Error(req.instrumentId ? `Instrument "${req.instrumentId}" has no DSP graph` : 'The project has no DSP graph'), { code: 'no_graph' });
    const plan = deps.compilePlan(sim, graphId, 44100);
    await this.ensureAudio();
    const ctx = this.ctx!;
    if (!this.auditionNode) {
      await ctx.audioWorklet.addModule(TWIN_WORKLET_URL);
      this.auditionNode = new AudioWorkletNode(ctx, PROCESSOR_NAME, { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2] });
      this.auditionNode.connect(this.output!);
      this.auditionNode.port.postMessage({ type: 'init', wasm: null, state: null } satisfies WorkletRequest);
    }
    const port = this.auditionNode.port;
    const note = req.note ?? 60, ms = req.ms ?? 500;
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(Object.assign(new Error('The audition voice did not start'), { code: 'timeout' })), 8000);
      port.onmessage = (e: MessageEvent) => {
        const m = e.data as WorkletReply;
        if (m.type === 'booted') { clearTimeout(timer); resolve(); }
        else if (m.type === 'error') { clearTimeout(timer); reject(Object.assign(new Error(m.message), { code: m.code })); }
      };
      port.postMessage({ type: 'boot', seq: ++this.seq, tier: 'project-sim', project: { graphs: { [graphId]: sim.graphs![graphId]! } }, plan, graphId } satisfies WorkletRequest);
    });
    port.postMessage({ type: 'midi', bytes: [0x90, note & 127, (req.velocity ?? 100) & 127] } satisfies WorkletRequest);
    port.postMessage({ type: 'midi', bytes: [0x80, note & 127, 0], delayFrames: Math.round(ms * 44.1) } satisfies WorkletRequest);
    return { played: true, graphId, note, ms, tier: 'project-sim' };
  }

  // ---- hardware tier (device audio + MIDI through an installed HardwareIo) -----------------------------------------

  async refreshDevice(): Promise<void> {
    const io = getHardwareIo();
    if (!io) { set((s) => ({ device: { ...s.device, available: false, reason: `${HARDWARE_UNAVAILABLE} (no HardwareIo implementation is installed)`, inputs: [] } })); return; }
    try { const inputs = await io.listInputs(); set((s) => ({ device: { ...s.device, available: true, reason: null, inputs, error: null } })); }
    catch (err) { set((s) => ({ device: { ...s.device, available: true, reason: null, inputs: [], error: (err as Error).message } })); }
  }
  async openDevice(options: HardwareOpenOptions): Promise<void> {
    this.closeDevice();
    try {
      this.device = await openHardwareSession(getHardwareIo(), options, { now: () => performance.now() });
      const dev = this.device;
      dev.onMidiOut = (status, d1, d2, length) => { const b = [status, d1, d2].slice(0, length); this.logMidi('in', 'FM-1 (device)', b, performance.now()); liveValues().feed(b, 'FM-1 (device)'); };
      set((s) => ({ device: { ...s.device, open: true, label: dev.stream.label, error: null } }));
    } catch (err) {
      set((s) => ({ device: { ...s.device, open: false, label: null, error: (err as Error).message } }));
      throw err;
    }
  }
  closeDevice(): void {
    this.device?.dispose();
    this.device = null;
    set((s) => ({ device: { ...s.device, open: false, label: null, capturing: false } }));
  }
  setDeviceMirror(mirror: boolean): void { set((s) => ({ device: { ...s.device, mirror } })); }
  startDeviceCapture(): void {
    if (!this.device) return;
    this.device.startRecording();
    set((s) => ({ device: { ...s.device, capturing: true } }));
  }
  /** Stop "Capture from device" and save the device's audio (WAV) and MIDI (.mid). */
  async stopDeviceCapture(name?: string): Promise<{ wav: string; mid: string; seconds: number; analysis: AudioAnalysis } | null> {
    const dev = this.device;
    if (!dev) return null;
    const rec = dev.stopRecording();
    set((s) => ({ device: { ...s.device, capturing: false } }));
    if (!rec) return null;
    const stem = name ?? `device-${stamp()}`;
    const wav = await this.saveBytes('wav', rec.wav, stem);
    const mid = await this.saveBytes('mid', rec.smf, stem);
    return { wav: wav.path, mid: mid.path, seconds: rec.frames / dev.sampleRate, analysis: rec.analysis };
  }

  /** Snapshot core, actual canvas-update rate and playback state, including queue starvation/latency.
   * Core recordings/meters are pre-output. LCD updates count changed images, not monitor refreshes;
   * a static screen can correctly report zero. Publication counters include partial firmware draws.
   * Playback recoveries count shortage episodes; rebuffering reports bounded refill waits. Gap/missing
   * counters include all recovery silence, so output fades cannot conceal discontinuity in diagnostics. */
  liveStatus(): Record<string, unknown> {
    const s = useTwin.getState();
    const m = this.meters();
    return {
      status: s.status, error: s.error, source: s.source && s.source.kind !== 'bytes' ? s.source : s.source ? { kind: 'bytes', label: s.source.label } : null, sourceLabel: s.sourceLabel,
      tier: s.tier, tierLabel: s.tierInfo?.label ?? null, unmodelled: s.tierInfo?.unmodelled.map((u) => u.id) ?? [], notes: s.notes, mhz: s.tier === 'binary-emu' ? s.mhz : null, jit: s.tier === 'binary-emu' ? s.jit : null,
      audio: { state: s.audioState, sampleRate: this.ctx?.sampleRate ?? null, sharedArrayBuffer: s.shared, gain: s.gain, muted: s.muted, peak: m ? [+m[M.PEAK_L]!.toFixed(4), +m[M.PEAK_R]!.toFixed(4)] : null, rms: m ? [+m[M.RMS_L]!.toFixed(4), +m[M.RMS_R]!.toFixed(4)] : null },
      globalVolume: s.globalVolume,
      backend: this.renderWorker ? 'buffered-worker' : this.node ? 'audio-worklet' : this.preferredBackend,
      playback: this.playback ? { queuedFrames: queuedFrames(this.playback), targetFrames: Atomics.load(this.playback.header, P.TARGET), bufferMs: Atomics.load(this.playback.header, P.TARGET) / 44.1, gaps: Atomics.load(this.playback.header, P.GAPS), missingFrames: Atomics.load(this.playback.header, P.MISSING), recoveries: Atomics.load(this.playback.header, P.RECOVERIES), rebuffering: !!Atomics.load(this.playback.header, P.RECOVERING), worstRenderMs: Atomics.load(this.playback.header, P.WORST_US) / 1000 } : null,
      display: { canvasUpdatesHz: s.perf.displayHz, publishedFrames: this.state ? (Atomics.load(this.state.header, H.LCD_SEQ) >>> 1) : 0, targetHz: this.state?.shared ? 60 : 30 },
      lastControl: getTwinControlObservation(),
      outputVolume: this.output?.gain.value ?? null,
      perf: s.perf, transport: s.transport, recording: { audio: s.recordingAudio, midi: s.recordingMidi },
      device: { available: s.device.available, reason: s.device.reason, open: s.device.open, label: s.device.label },
    };
  }
  midiDevices(): Record<string, unknown> {
    const s = useTwin.getState().midi;
    return {
      supported: s.supported, access: s.access, error: s.error,
      inputs: s.inputs.map((i) => ({ id: i.id, name: i.name, manufacturer: i.manufacturer, connected: i.connected, toTwin: i.route.enabled, channel: i.route.channel === 0 ? 'omni' : i.route.channel, followClock: i.followClock })),
      outputs: s.outputs.map((o) => ({ id: o.id, name: o.name, manufacturer: o.manufacturer, connected: o.connected, sendNotes: o.sendNotes, sendClock: o.sendClock })),
      note: 'Ports are whatever the OS exposes to Web MIDI. To reach a DAW, install a loopback port (loopMIDI / IAC Driver / ALSA virtual port) and enable it here. Network MIDI is not implemented.',
    };
  }
}

/** `port` labels of MIDI generated inside the app (as opposed to MIDI received from a device). */
const LOCAL_PORTS = new Set(['virtual', 'keyboard', 'script']);

function stamp(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

/**
 * MIDI learn hook for other panels (e.g. a parameter inspector): arms learn and resolves with the next
 * CC / note / program / pitch-bend received from an enabled MIDI input. Call the returned `cancel` to give up.
 */
export function learnMidiSource(): { promise: Promise<LearnedSource>; cancel: () => void } {
  const e = getTwinEngine();
  let off: () => void = () => undefined;
  const promise = new Promise<LearnedSource>((resolve) => { off = e.onLearn((source) => { off(); resolve(source); }); });
  void e.initMidi().then(() => e.startLearn());
  return { promise, cancel: () => { off(); e.cancelLearn(); } };
}

let engine: TwinEngine | null = null;
/** The one live Twin of this window. */
export function getTwinEngine(): TwinEngine {
  engine ??= new TwinEngine();
  return engine;
}

/**
 * TwinProcessorCore — everything the AudioWorklet processor does, as a plain class so the same logic runs
 * in Node tests behind a fake `AudioWorkletProcessor`.
 *
 * Real-time rules honoured by `process()`:
 *   - no allocation: all buffers, rings and the event heap are created at init/boot; LCD / LEDs / meters /
 *     scope / recording / MIDI-out go into the shared state block (see shared.ts)
 *   - no blocking: no Atomics.wait, no I/O; the emulator's work per quantum is capped by a run budget, and a
 *     optional load guard can shrink that budget (off by default: shrinking causes audible starvation)
 *   - no postMessage per quantum: with a SharedArrayBuffer nothing is posted at all while running; without
 *     one, a single throttled (~30 Hz) frame message carries the same data (that fallback allocates)
 * Converted source modules may allocate within their own code or session storage; they do not inherit
 * a real-time allocation guarantee from this host.
 * The one exception for the binary backend is upstream's block JIT: compiling a hot block instantiates a tiny wasm module inside
 * a render (bounded per render by `jitPerRender`, front-loaded in the first seconds). Boot with jit:false
 * for a strictly allocation-free audio thread at 2-4x the CPU cost.
 */
import { ConvertedSession } from './converted-session';
import { LevelMeter } from './audio.ts';
import { Fm1Emulator, type Fm1Snapshot, type EmulatorCheckpoint } from './emulator.ts';
import { captureData, restoreData, type CheckpointData } from './checkpoint-data';

/** Restart-only binary and host musical state, captured between complete audio quanta. */
export interface ProcessorCheckpoint {
  emulator: EmulatorCheckpoint;
  session: CheckpointData;
  runner: CheckpointData;
  queue: CheckpointData;
  musician: CheckpointData;
}
import { Musician, SessionRunner, SEQ_STEPS, packMidi } from './scheduler.ts';
import { BinaryEmuSession, EV_MIDI, ProjectSimSession, type GraphProcessorLike, type SimProject, type TwinSession } from './session.ts';
import { FLAG, H, M, OUT_SRC, allocateSharedBuffer, drainCommands, drainOut, drainRecording, mapSharedState, pushOut, pushRecording, pushScope, publishLcd, type SharedState } from './shared.ts';
import type { TimedMidi } from './midi.ts';
import type { FidelityTier } from './tiers.ts';

/** Name the Twin AudioWorklet processor is registered under. */
export const PROCESSOR_NAME = 'fm1box-twin';

/** Worklet message that boots a session (binary-emu package or project-sim plan). */
export interface BootRequest {
  type: 'boot';
  seq: number;
  tier: FidelityTier;
  /** binary-emu: FWSC package; source-wasm: explicitly selected compatible converted Wasm. */
  package?: ArrayBuffer | Uint8Array;
  /** project-sim: the project fields the audio side needs (graphs, instruments, controlMap) … */
  project?: SimProject;
  /** … and the compiled graph plan (instruments.compileGraph runs on the UI thread, never here). */
  plan?: unknown;
  instrumentId?: string;
  graphId?: string;
  screenId?: string;
  mhz?: number;
  jit?: boolean;
  ahead?: number;
  flashImage?: Uint8Array;
  lcdTimed?: boolean;
  flashPart?: 'p25q80' | 'uc25hq80';
}

/** Worklet message with live settings (gain, mute, transport, sequencer, load guard). */
export interface ConfigRequest {
  type: 'config';
  gain?: number; muted?: boolean; paused?: boolean; recording?: boolean;
  metronome?: boolean; clickGain?: number; beatsPerBar?: number; bpm?: number; sendClock?: boolean;
  seqEnabled?: boolean; seqChannel?: number; seqGate?: number; seqLength?: number; seqStepsPerBeat?: number;
  /** Opt into lossy instruction-budget throttling. Default false preserves audio; true may cause gaps. */
  loadGuard?: boolean; timelineLoop?: boolean;
}

/** Messages the UI thread posts to the worklet. */
export type WorkletRequest =
  | { type: 'init'; wasm: ArrayBuffer | Uint8Array | null; state?: ArrayBufferLike | null }
  | BootRequest
  | ConfigRequest
  | { type: 'event'; delayFrames?: number; kind: number; a: number; b: number }
  | { type: 'midi'; bytes: ArrayLike<number>; delayFrames?: number }
  | { type: 'transport'; command: 'start' | 'stop' | 'continue' }
  | { type: 'sequence'; notes: ArrayLike<number>; velocities: ArrayLike<number>; on: ArrayLike<number> }
  | { type: 'timeline'; events: TimedMidi[]; play?: boolean }
  | { type: 'timeline-control'; command: 'play' | 'stop' }
  | { type: 'snapshot'; request: number }
  | { type: 'checkpoint'; request: number }
  | { type: 'resume-checkpoint'; request: number; checkpoint: ProcessorCheckpoint }
  | { type: 'restore'; request: number; snapshot: Fm1Snapshot }
  | { type: 'reset'; factory?: boolean }
  | { type: 'status'; request: number }
  | { type: 'shutdown' };

/** Messages the worklet posts back. */
export type WorkletReply =
  | { type: 'ready'; shared: boolean; projectSim: string[] }
  | { type: 'booted'; seq: number; tier: FidelityTier; board: number; notes: string[]; restoredSectors: number }
  | { type: 'error'; seq?: number; request?: number; code: string; message: string; fatal?: boolean }
  | { type: 'snapshot'; request: number; snapshot: Fm1Snapshot }
  | { type: 'checkpoint'; request: number; checkpoint: ProcessorCheckpoint }
  | { type: 'restored'; request: number }
  | { type: 'status'; request: number; status: unknown }
  | { type: 'frame'; header: Int32Array; meters: Float32Array; leds: Float32Array; lcd: Uint16Array | null; scope: Float32Array; rec: Float32Array | null; out: Int32Array | null };

/** What TwinProcessorCore needs from its global scope (post, clock, sample rate, frame counter, DSP VM). */
export interface ProcessorHost {
  post(message: WorkletReply, transfer?: Transferable[]): void;
  /** Wall clock in ms (statistics only; never fed to the session). */
  now(): number;
  sampleRate: number;
  /** AudioContext frame of the quantum being processed (stamps outgoing MIDI). */
  currentFrame(): number;
  /**
   * Build the shared DSP VM from a compiled plan (@fm1box/instruments/worklet GraphProcessor). The audio
   * thread only runs the project's audio: screens and the flow runtime are simulated on the UI thread.
   */
  createGraphProcessor?: (plan: unknown) => GraphProcessorLike;
}

const TIER_CODE: Record<FidelityTier, number> = { 'project-sim': 1, 'binary-emu': 2, hardware: 3, 'source-wasm': 4 };
/** The audio-thread load is timed on 1 quantum in this many (a power of two); overloads count sampled quanta. */
export const LOAD_SAMPLE_EVERY = 16;

/** The audio-thread logic of the Twin worklet: sessions, scheduler, metering, shared state. Allocation-free in process(). */
export class TwinProcessorCore {
  private readonly host: ProcessorHost;
  private state: SharedState;
  private wasm: WebAssembly.Module | null = null;
  private session: TwinSession | null = null;
  private runner: SessionRunner | null = null;
  private musician: Musician | null = null;
  private readonly meterL: LevelMeter;
  private readonly meterR: LevelMeter;
  private readonly silenceL = new Float32Array(1024);
  private readonly silenceR = new Float32Array(1024);

  private gain = 1;
  private muted = false;
  private paused = false;
  private recording = false;
  // Preserve the core's bounded run-ahead budget. Cutting it on sampled callback spikes
  // starves stock firmware even when the following callbacks have spare capacity.
  private loadGuard = false;
  private budgetScale = 1;
  private loadEma = 0;

  private sessionSeq = 0;
  private quanta = 0;
  private frames = 0;
  private overloads = 0;
  private throttled = 0;
  private busyMs = 0;
  private worstMs = 0;
  private intervalQuanta = 0;
  private reportFrames = 0;
  private displayFrames = 0;
  private lastLcdRevision = -1;
  private quantumStartFrame = 0;
  private fatal = false;

  constructor(host: ProcessorHost) {
    this.host = host;
    this.state = mapSharedState(allocateSharedBuffer(false), true);
    this.meterL = new LevelMeter(host.sampleRate);
    this.meterR = new LevelMeter(host.sampleRate);
  }

  get sharedState(): SharedState { return this.state; }
  get hasSession(): boolean { return this.session !== null; }

  // ---- messages (not the audio callback: may allocate) ---------------------------------------------

  /** Dispatch serialized controls and restart checkpoints; replies carry failures without discarding a healthy session. */
  async handleMessage(m: WorkletRequest): Promise<void> {
    try {
      switch (m.type) {
        case 'init': {
          if (m.state) this.state = mapSharedState(m.state, false);
          if (m.wasm) this.wasm = await WebAssembly.compile((m.wasm instanceof Uint8Array ? m.wasm : new Uint8Array(m.wasm)) as unknown as BufferSource);
          this.host.post({ type: 'ready', shared: this.state.shared, projectSim: this.host.createGraphProcessor ? [] : ['audio: the GraphProcessor of @fm1box/instruments/worklet is not bundled into the audio worklet'] });
          break;
        }
        case 'boot': this.boot(m); break;
        case 'config': this.configure(m); break;
        case 'event': this.runner?.scheduleIn(m.delayFrames ?? 0, m.kind, m.a, m.b); break;
        case 'midi': {
          const r = this.runner;
          if (r) for (let i = 0; i < m.bytes.length; i += 3) { const len = Math.min(3, m.bytes.length - i); r.scheduleIn(m.delayFrames ?? 0, EV_MIDI, packMidi(m.bytes, i, len), len); }
          break;
        }
        case 'transport': {
          const mu = this.musician;
          if (mu) { if (m.command === 'start') mu.start(); else if (m.command === 'stop') mu.stop(); else mu.continue(); }
          this.publish(false);
          break;
        }
        case 'sequence': {
          const mu = this.musician;
          if (mu) for (let i = 0; i < SEQ_STEPS; i++) { mu.seqNote[i] = m.notes[i] ?? 60; mu.seqVelocity[i] = m.velocities[i] ?? 100; mu.seqOn[i] = m.on[i] ? 1 : 0; }
          break;
        }
        case 'timeline': if (this.musician) { this.musician.loadTimeline(m.events); if (m.play) this.musician.playTimeline(); } break;
        case 'timeline-control': if (this.musician) { if (m.command === 'play') this.musician.playTimeline(); else this.musician.stopTimeline(); } break;
        case 'snapshot': this.host.post({ type: 'snapshot', request: m.request, snapshot: this.requireSession().snapshot() }); break;
        case 'checkpoint': {
          if (!(this.session instanceof BinaryEmuSession) || !this.runner || !this.musician) throw Error('Exact restart checkpoints currently require original binary emulation.');
          drainCommands(this.state, this);
          this.host.post({ type: 'checkpoint', request: m.request, checkpoint: {
            emulator: this.session.emulator.checkpoint(), session: captureData(this.session),
            runner: captureData(this.runner), queue: captureData(this.runner.queue), musician: captureData(this.musician),
          } });
          break;
        }
        case 'resume-checkpoint': {
          if (!(this.session instanceof BinaryEmuSession) || !this.runner || !this.musician) throw Error('No binary session to resume.');
          const saved = m.checkpoint;
          this.session.emulator.restoreCheckpoint(saved.emulator);
          restoreData(this.session, saved.session); restoreData(this.runner, saved.runner);
          restoreData(this.runner.queue, saved.queue); restoreData(this.musician, saved.musician);
          this.afterReboot(); this.host.post({ type: 'restored', request: m.request });
          break;
        }
        case 'restore': this.requireSession().restore(m.snapshot); this.afterReboot(); this.host.post({ type: 'restored', request: m.request }); break;
        case 'reset': this.requireSession().reset({ factory: m.factory }); this.afterReboot(); break;
        case 'status': this.host.post({ type: 'status', request: m.request, status: this.session ? this.session.status() : null }); break;
        case 'shutdown': this.session?.dispose(); this.session = null; this.runner = null; this.musician = null; this.publish(true); break;
      }
    } catch (err) {
      const e = err as { code?: string; message?: string };
      this.host.post({ type: 'error', seq: (m as { seq?: number }).seq, request: (m as { request?: number }).request, code: e?.code ?? 'twin_error', message: e?.message ?? String(err) });
    }
  }

  private requireSession(): TwinSession {
    if (!this.session) throw Object.assign(new Error('No Twin session is running'), { code: 'no_session' });
    return this.session;
  }

  /** Build a session before replacing the old one; cap synchronous compilation bursts to four regions per render. */
  private boot(m: BootRequest): void {
    let session: TwinSession;
    let restoredSectors = 0;
    if (m.tier === 'binary-emu') {
      if (!this.wasm) throw Object.assign(new Error('The emulator core was not delivered to the audio thread (init without wasm)'), { code: 'no_core' });
      if (!m.package) throw Object.assign(new Error('boot: binary-emu needs a .fwsc package'), { code: 'invalid_input' });
      const emu = Fm1Emulator.createSync(this.wasm, { jit: m.jit !== false, jitPerRender: 4, ahead: m.ahead ?? 1024, now: this.host.now });
      const pkg = m.package instanceof Uint8Array ? m.package : new Uint8Array(m.package);
      restoredSectors = emu.bootPackage(pkg, { mhz: m.mhz, flashImage: m.flashImage, lcdTimed: m.lcdTimed, flashPart: m.flashPart }).restoredSectors;
      session = new BinaryEmuSession(emu);
    } else if (m.tier === 'source-wasm') {
      if (!m.package) throw new Error('Converted playback requires an explicitly selected .wasm file.');
      session = new ConvertedSession(m.package instanceof Uint8Array ? m.package : new Uint8Array(m.package));
    } else if (m.tier === 'project-sim') {
      const make = this.host.createGraphProcessor;
      if (!make) throw Object.assign(new Error('Project simulation audio is unavailable: @fm1box/instruments/worklet is not bundled into the audio worklet'), { code: 'tier_unavailable' });
      if (!m.project || !m.plan || !m.graphId) throw Object.assign(new Error('boot: project-sim needs project, graphId and a compiled plan'), { code: 'invalid_input' });
      const processor = make(m.plan);
      session = new ProjectSimSession(m.project, { createProcessor: () => processor, missing: ['display: screens and flow are simulated on the UI thread, not in the audio thread'] }, { sampleRate: this.host.sampleRate, graphId: m.graphId });
    } else {
      throw Object.assign(new Error('unavailable: no device bridge'), { code: 'no_device_bridge' });
    }
    // Replace the running session only after the new one booted.
    const previous = this.musician;
    this.session?.dispose();
    this.session = session;
    const state = this.state;
    session.onMidiOut = (status, d1, d2, length) => { pushOut(state, this.contextFrame(this.runner ? this.runner.frame : 0), status | (d1 << 8) | (d2 << 16), length, OUT_SRC.DEVICE); };
    const runner = new SessionRunner(session, 4096);
    const mu = new Musician(runner, this.host.sampleRate);
    mu.onNoteOut = (packed, length, frame) => { pushOut(state, this.contextFrame(frame), packed, length, OUT_SRC.SEQUENCER); };
    mu.onRealtimeOut = (status, frame) => { pushOut(state, this.contextFrame(frame), status, 1, OUT_SRC.CLOCK); };
    if (previous) {
      // keep the musical setup across firmware changes
      mu.bpm = previous.bpm; mu.metronome = previous.metronome; mu.clickGain = previous.clickGain; mu.beatsPerBar = previous.beatsPerBar; mu.sendClock = previous.sendClock;
      mu.seqEnabled = previous.seqEnabled; mu.seqChannel = previous.seqChannel; mu.seqGate = previous.seqGate; mu.seqLength = previous.seqLength; mu.seqStepsPerBeat = previous.seqStepsPerBeat;
      mu.seqNote.set(previous.seqNote); mu.seqVelocity.set(previous.seqVelocity); mu.seqOn.set(previous.seqOn);
    }
    this.runner = runner;
    this.musician = mu;
    this.sessionSeq++;
    this.fatal = false;
    this.budgetScale = 1; this.loadEma = 0;
    this.afterReboot();
    const status = session.status();
    this.host.post({ type: 'booted', seq: m.seq, tier: session.tier, board: status.board, notes: status.notes, restoredSectors });
  }

  /** Clear source-specific display cadence and overload history, then immediately publish the new source. */
  private afterReboot(): void {
    this.lastLcdRevision = -1;
    this.displayFrames = 0; this.reportFrames = 0;
    this.meterL.reset(); this.meterR.reset();
    this.overloads = 0; this.throttled = 0;
    this.publish(true);
  }

  private configure(m: ConfigRequest): void {
    if (m.gain !== undefined) this.gain = m.gain < 0 ? 0 : m.gain > 4 ? 4 : m.gain;
    if (m.muted !== undefined) this.muted = m.muted;
    if (m.paused !== undefined) this.paused = m.paused;
    if (m.recording !== undefined) this.recording = m.recording;
    if (m.loadGuard !== undefined) { this.loadGuard = m.loadGuard; if (!m.loadGuard) { this.budgetScale = 1; this.session?.setRealtimeScale?.(1); } }
    const mu = this.musician;
    if (mu) {
      if (m.metronome !== undefined) mu.metronome = m.metronome;
      if (m.clickGain !== undefined) mu.clickGain = m.clickGain;
      if (m.beatsPerBar !== undefined) mu.beatsPerBar = Math.max(1, m.beatsPerBar | 0);
      if (m.bpm !== undefined) mu.bpm = m.bpm < 20 ? 20 : m.bpm > 400 ? 400 : m.bpm;
      if (m.sendClock !== undefined) mu.sendClock = m.sendClock;
      if (m.seqEnabled !== undefined) mu.seqEnabled = m.seqEnabled;
      if (m.seqChannel !== undefined) mu.seqChannel = Math.min(16, Math.max(1, m.seqChannel | 0));
      if (m.seqGate !== undefined) mu.seqGate = Math.min(1, Math.max(0.05, m.seqGate));
      if (m.seqLength !== undefined) mu.seqLength = Math.min(SEQ_STEPS, Math.max(1, m.seqLength | 0));
      if (m.seqStepsPerBeat !== undefined) mu.seqStepsPerBeat = Math.min(8, Math.max(1, m.seqStepsPerBeat | 0));
      if (m.timelineLoop !== undefined) mu.tlLoop = m.timelineLoop;
    }
    this.publish(false);
  }

  /** Command ring sink (called from process()). */
  command(delayFrames: number, kind: number, a: number, b: number): void {
    this.runner!.scheduleIn(delayFrames, kind, a, b);
  }

  private contextFrame(runnerFrame: number): number {
    const r = this.runner;
    return this.host.currentFrame() + (r ? runnerFrame - this.quantumStartFrame : 0);
  }

  // ---- the audio callback ---------------------------------------------------------------------------

  process(outL: Float32Array, outR: Float32Array | null, frames: number): void {
    const session = this.session, runner = this.runner, mu = this.musician;
    if (!session || !runner || !mu || this.paused || this.fatal) {
      outL.fill(0, 0, frames);
      if (outR) outR.fill(0, 0, frames);
      return;
    }
    const host = this.host;
    // Timing is sampled on 1 quantum in LOAD_SAMPLE_EVERY: performance.now() returns a boxed double (a heap
    // number) unless the engine inlines it, so timing every quantum would allocate in the audio callback.
    const timed = (this.quanta & (LOAD_SAMPLE_EVERY - 1)) === 0;
    const t0 = timed ? host.now() : 0;
    const state = this.state;
    this.quantumStartFrame = runner.frame;
    drainCommands(state, this);
    mu.advance(frames);
    const right = outR ?? this.silenceR;
    try {
      runner.process(outL, right, frames, 0, true);
    } catch (err) {
      // a trap inside the core: stop this session and say so (exceptional path, allocation is fine here)
      this.fatal = true;
      outL.fill(0, 0, frames); right.fill(0, 0, frames);
      this.publish(true);
      host.post({ type: 'error', code: 'emulator_trap', message: `The emulator stopped inside render: ${String((err as Error)?.message ?? err)}`, fatal: true });
      return;
    }
    const g = this.muted ? 0 : this.gain;
    if (g !== 1) for (let i = 0; i < frames; i++) { outL[i] = outL[i]! * g; right[i] = right[i]! * g; }
    mu.mixClick(outL, right, frames, 0);
    this.meterL.push(outL, frames);
    this.meterR.push(right, frames);
    pushScope(state, outL, right, frames);
    if (this.recording) pushRecording(state, outL, right, frames);

    // statistics and the load guard (on the sampled quanta)
    if (timed) {
      const dt = host.now() - t0;
      const quantumMs = (frames * 1000) / host.sampleRate;
      this.busyMs += dt * LOAD_SAMPLE_EVERY;                  // estimate over all quanta
      if (dt > this.worstMs) this.worstMs = dt;
      if (dt > quantumMs) this.overloads++;
      const load = dt / quantumMs;
      this.loadEma += (load - this.loadEma) * 0.5;
    }
    if (timed && this.loadGuard && session.setRealtimeScale) {
      // only step in when the callback is about to overrun its quantum; give the budget back once there is headroom
      // per sampled quantum: 0.97^16 and 1.01^16 of the per-quantum steps this replaces
      if (this.loadEma > 0.95) this.budgetScale = Math.max(0.1, this.budgetScale * 0.61);
      else if (this.budgetScale < 1 && this.loadEma < 0.75) this.budgetScale = Math.min(1, this.budgetScale * 1.17);
      session.setRealtimeScale(this.budgetScale);
      if (this.budgetScale < 1) this.throttled += LOAD_SAMPLE_EVERY;
    }
    this.quanta++;
    this.frames += frames;
    this.intervalQuanta++;
    // Shared LCD delivery has its own 60 Hz cadence; telemetry and fallback messages stay at 30 Hz.
    this.displayFrames += frames;
    if (this.state.shared && this.displayFrames >= host.sampleRate / 60) {
      this.displayFrames %= host.sampleRate / 60;
      this.publishDisplay(false);
    }
    this.reportFrames += frames;
    if (this.reportFrames >= host.sampleRate / 30) {
      this.reportFrames = 0;
      this.publish(false);
    }
  }

  /** Publish changed RGB565 pixels through the seqlock without copying meters/scope or posting messages.
   * Returns whether a frame was copied. Forced boot/reset publishes also replace stale-source pixels.
   * Firmware revisions include partial LCD writes; this is a delivery cadence, not invented animation. */
  private publishDisplay(force: boolean): boolean {
    const session = this.session;
    if (!session) return false;
    const revision = session.lcdRevision();
    if (!force && revision === this.lastLcdRevision) return false;
    publishLcd(this.state, session.lcd(), revision);
    this.lastLcdRevision = revision;
    return true;
  }

  /** Copy LCD / LEDs / counters into the state block; in fallback mode also post them (throttled by the caller). */
  private publish(force: boolean): void {
    const state = this.state, h = state.header, session = this.session, mu = this.musician;
    let flags = 0;
    let lcdChanged = false;
    if (session) {
      if (force || !state.shared) lcdChanged = this.publishDisplay(force);
      state.leds.set(session.leds());
      Atomics.add(h, H.LED_SEQ, 1);
      flags |= FLAG.BOOTED;
      if (session.isHalted() || this.fatal) flags |= FLAG.HALTED;
      Atomics.store(h, H.UNDERRUNS, session.underruns());
      Atomics.store(h, H.STARVED, session.starved());
      if (session instanceof BinaryEmuSession) {
        const emu = session.emulator;
        if (emu.cpu1Fault()) flags |= FLAG.CPU1_FAULT;
        if (emu.audioStarted) flags |= FLAG.AUDIO_STARTED;
        Atomics.store(h, H.EMU_MS, emu.ms());
        Atomics.store(h, H.IDLE_MS, emu.idleMs());
        Atomics.store(h, H.FLASH_REVISION, emu.flashRevision());
      } else flags |= FLAG.AUDIO_STARTED;
      Atomics.store(h, H.TIER, TIER_CODE[session.tier]);
    } else Atomics.store(h, H.TIER, 0);
    if (this.paused) flags |= FLAG.PAUSED;
    if (this.muted) flags |= FLAG.MUTED;
    if (this.recording) flags |= FLAG.RECORDING;
    if (this.loadEma > 0.95) flags |= FLAG.OVERLOADED;
    if (mu) {
      if (mu.playing) flags |= FLAG.TRANSPORT;
      if (mu.tlPlaying) flags |= FLAG.TIMELINE;
      Atomics.store(h, H.BEATS_MILLI, (mu.beats * 1000) | 0);
      Atomics.store(h, H.BPM_MILLI, (mu.bpm * 1000) | 0);
      Atomics.store(h, H.SEQ_STEP, mu.playing ? mu.seqStep : -1);
      Atomics.store(h, H.TIMELINE_MILLI, (mu.timelinePosition * 1000) | 0);
    }
    const runner = this.runner;
    if (runner) { Atomics.store(h, H.EVENTS_LATE, runner.late); Atomics.store(h, H.EVENTS_DROPPED, runner.queue.dropped); }
    Atomics.store(h, H.FLAGS, flags);
    Atomics.store(h, H.SESSION_SEQ, this.sessionSeq);
    Atomics.store(h, H.QUANTA, this.quanta | 0);
    Atomics.store(h, H.FRAMES_LO, this.frames % 4294967296 | 0);
    Atomics.store(h, H.FRAMES_HI, Math.floor(this.frames / 4294967296));
    Atomics.store(h, H.OVERLOADS, this.overloads);
    Atomics.store(h, H.THROTTLED, this.throttled);
    Atomics.store(h, H.CLIPPED, this.meterL.clipped + this.meterR.clipped);
    Atomics.store(h, H.BUSY_US, (this.busyMs * 1000) | 0);
    Atomics.store(h, H.WORST_US, (this.worstMs * 1000) | 0);
    Atomics.store(h, H.INTERVAL_QUANTA, this.intervalQuanta);
    const mt = state.meters;
    mt[M.PEAK_L] = this.meterL.peak; mt[M.PEAK_R] = this.meterR.peak;
    mt[M.RMS_L] = this.meterL.rms; mt[M.RMS_R] = this.meterR.rms;
    mt[M.HOLD_L] = this.meterL.peakHold; mt[M.HOLD_R] = this.meterR.peakHold;
    mt[M.GAIN] = this.gain; mt[M.LOAD] = this.loadEma;
    const quantumMs = (128 * 1000) / this.host.sampleRate;
    mt[M.LOAD_WORST] = this.worstMs / quantumMs;
    this.busyMs = 0; this.worstMs = 0; this.intervalQuanta = 0;
    if (!state.shared) this.postFallbackFrame(lcdChanged);
  }

  /** No SharedArrayBuffer: one message per report interval carrying copies of the state block (allocates). */
  private postFallbackFrame(lcdChanged: boolean): void {
    const state = this.state;
    const lcd = lcdChanged ? state.lcd.slice() : null;
    let rec: Float32Array | null = null;
    if (this.recording || Atomics.load(state.header, H.REC_WRITE) !== Atomics.load(state.header, H.REC_READ)) {
      const tmp = new Float32Array(8192 * 2);
      const n = drainRecording(state, tmp);
      rec = n > 0 ? tmp.slice(0, n * 2) : null;
    }
    const outs: number[] = [];
    drainOut(state, (frame, packed, length, source) => { outs.push(frame, packed, length, source); });
    const header = state.header.slice(), meters = state.meters.slice(), leds = state.leds.slice(), scope = state.scope.slice();
    const transfer: Transferable[] = [header.buffer, meters.buffer, leds.buffer, scope.buffer];
    if (lcd) transfer.push(lcd.buffer);
    if (rec) transfer.push(rec.buffer);
    this.host.post({ type: 'frame', header, meters, leds, lcd, scope, rec, out: outs.length ? Int32Array.from(outs) : null }, transfer);
  }
}

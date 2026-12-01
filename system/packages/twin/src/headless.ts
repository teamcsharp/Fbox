/**
 * HeadlessTwin — the Twin without a window: sessions advanced only by the calls made here (as fast as the
 * host allows, never tied to wall-clock time), offline audio rendering, screenshots, snapshots, the
 * compatibility probe and the benchmark. The Node worker (twin.worker.ts) is a thin message loop around
 * this class; tests use it in-process.
 *
 * Pure: bytes in, bytes out. File I/O, hashing and tool plumbing live in node.ts.
 */
import { analyzeAudio, encodeWav, type AudioAnalysis } from './audio.ts';
import { DEFAULT_MHZ, EMU_SAMPLE_RATE, Fm1Emulator, fnv1a32Words, type Fm1Snapshot } from './emulator.ts';
import { decodeSnapshot, encodeSnapshot, lcdToPng, litPixels } from './png.ts';
import { SessionRunner, renderOffline, scheduleScript, type ScriptEvent } from './scheduler.ts';
import { BinaryEmuSession, ProjectSimSession, type ProjectSimDeps, type SessionStatus, type SimProject, type TwinSession } from './session.ts';
import { HARDWARE_UNAVAILABLE } from './device.ts';
import { SNAPSHOT_LIMITS, TIER_INFO, TwinUnavailableError, type FidelityTier, type UnmodelledItem } from './tiers.ts';

export interface HeadlessEnv {
  /** The emulator core (bytes or a compiled module). Null: the binary-emu tier is unavailable. */
  wasm: Uint8Array | WebAssembly.Module | null;
  /** Wall clock in ms for measurements. */
  now(): number;
  /** Process memory probe (Node: process.memoryUsage). */
  memory?(): { rss: number; heapUsed: number };
  /** Loads the project-sim backends; rejects or reports `missing` when they are not available. */
  loadSimDeps?(): Promise<ProjectSimDeps>;
}

export interface OpenRequest {
  tier: FidelityTier;
  /** binary-emu: `.fwsc` bytes. */
  package?: Uint8Array;
  /** project-sim: the project document. */
  project?: SimProject;
  instrumentId?: string;
  graphId?: string;
  screenId?: string;
  mhz?: number;
  jit?: boolean;
  /** Session time to run right after power-on so the firmware is up (default 2500 ms; 0 = leave at reset). */
  bootMs?: number;
  /** Encoded snapshot (see png.ts encodeSnapshot) to restore at boot. */
  snapshot?: Uint8Array;
  lcdTimed?: boolean;
  flashPart?: 'p25q80' | 'uc25hq80';
  label?: string;
}

export interface LcdInfo { revision: number; fnv: string; litPixels: number }

export interface OpenResult {
  sessionId: string;
  tier: FidelityTier;
  tierLabel: string;
  /** Peripherals this tier does not model (always returned: mandate §12). */
  unmodelled: UnmodelledItem[];
  doesNotProve: string[];
  bootWallMs: number;
  status: SessionStatus;
  lcd: LcdInfo;
}

export interface CompatRecord {
  schema: 'fm1box.twin.compat/1';
  tier: 'binary-emu';
  packageBytes: number;
  packageFnv: string;
  mhz: number;
  jit: boolean;
  /** 0 FM-1, 1 SMK-37. */
  board: number;
  /** The package was accepted by the core's loader. */
  loads: boolean;
  loadError: string | null;
  /** Measured facts. `null` = not measured (an earlier step failed). */
  halted: boolean | null;
  cpu1Fault: boolean | null;
  bootWallMs: number | null;
  /** Session ms at which the first non-black LCD frame / the first audio frame appeared (null: never within the probe). */
  firstLcdMs: number | null;
  firstAudioMs: number | null;
  litPixels: number | null;
  lcdFnv: string | null;
  /** The LCD changed by itself during 600 ms without input (animation): control responses seen on the LCD are then inconclusive. */
  lcdAnimatesAtIdle: boolean | null;
  control: { tried: { control: string; action: string; lcdChanged: boolean; ledChanged: boolean }[]; responded: 'yes' | 'no' | 'inconclusive'; via: string | null } | null;
  audio: { rmsQuiet: number; rmsAfterStimulus: number; stimulus: string | null; tried: { stimulus: string; rms: number }[]; peak: number; spectrumPeakHz: number | null; sounded: boolean } | null;
  firmwareStarved: number | null;
  /** Audio seconds per wall second over the steady-state window (2 s after the probes). */
  realtimeFactor: number | null;
  emulatedMs: number | null;
  /** What the probe supports saying — and nothing beyond it. */
  summary: { boots: boolean; draws: boolean; sounds: boolean; respondsToControl: 'yes' | 'no' | 'inconclusive' | 'not-tested' };
  claims: string;
  unmodelled: string[];
}

export interface BenchResult {
  mhz: number;
  packageBytes: number;
  runs: {
    jit: boolean;
    /** Compile the core + instantiate + load the package (no emulation yet). */
    coldLoadMs: number;
    /** Wall ms from power-on until the firmware's first audio frame (includes coldLoadMs). */
    coldBootToAudioMs: number | null;
    sessionMsAtAudio: number | null;
    /** Steady state, per ~93 ms window after a 3 s warm-up: realtime factor = audio time / wall time. */
    rtfP50: number; rtfP95Slowest: number; rtfMin: number; rtfMean: number;
    windows: number;
    measuredSeconds: number;
    jitRegions: number;
    wasmMemoryBytes: number;
    halted: boolean;
  }[];
  memory: { rss: number; heapUsed: number } | null;
}

/** Screenshot of any session's LCD as PNG bytes (integer nearest-neighbour scale). */
export function sessionScreenshot(session: Pick<TwinSession, 'lcd'>, scale = 2): Uint8Array {
  return lcdToPng(session.lcd(), Math.min(8, Math.max(1, Math.floor(scale))));
}
/** Record `ms` of any session's audio offline (events already queued on the runner are applied sample-accurately). */
export function recordSession(runner: SessionRunner, ms: number, format: 'pcm16' | 'float32' = 'pcm16'): { wav: Uint8Array; analysis: AudioAnalysis; realFrames: number } {
  const sr = runner.session.sampleRate;
  const { l, r, realFrames } = renderOffline(runner, Math.round((ms * sr) / 1000));
  return { wav: encodeWav([l, r], sr, format), analysis: analyzeAudio(l, r, sr), realFrames };
}

interface Entry { id: string; session: TwinSession; runner: SessionRunner; label: string; lastLcdFnv: string }

function fail(code: string, message: string): never {
  throw Object.assign(new Error(message), { code });
}
function rmsOf(l: Float32Array, r: Float32Array): number {
  let s = 0;
  for (let i = 0; i < l.length; i++) s += l[i]! * l[i]! + r[i]! * r[i]!;
  return Math.sqrt(s / Math.max(1, 2 * l.length));
}
const ms2f = (ms: number, sr: number) => Math.round((ms * sr) / 1000);
const round = (v: number, digits = 5) => +v.toFixed(digits);

export class HeadlessTwin {
  private readonly env: HeadlessEnv;
  private module: WebAssembly.Module | null = null;
  private readonly sessions = new Map<string, Entry>();
  private nextId = 1;
  private simDeps: ProjectSimDeps | null = null;

  constructor(env: HeadlessEnv) { this.env = env; }

  private core(): WebAssembly.Module {
    if (this.module) return this.module;
    const w = this.env.wasm;
    if (!w) throw new TwinUnavailableError('binary-emu', 'The emulator core (fm1_web.wasm) is not available to the Twin worker', 'no_core');
    this.module = w instanceof WebAssembly.Module ? w : new WebAssembly.Module(w as unknown as BufferSource);
    return this.module;
  }
  private async sim(): Promise<ProjectSimDeps> {
    if (this.simDeps) return this.simDeps;
    if (!this.env.loadSimDeps) throw new TwinUnavailableError('project-sim', 'Project simulation backends are not available in this host');
    try { this.simDeps = await this.env.loadSimDeps(); }
    catch (err) { throw new TwinUnavailableError('project-sim', `Project simulation backends failed to load: ${String((err as Error)?.message ?? err)}`); }
    return this.simDeps;
  }
  private entry(id: string): Entry {
    const e = this.sessions.get(id);
    if (!e) fail('no_session', `No Twin session "${id}" (open sessions: ${[...this.sessions.keys()].join(', ') || 'none'})`);
    return e;
  }
  private lcdInfo(session: TwinSession): LcdInfo {
    const lcd = session.lcd();
    return { revision: session.lcdRevision(), fnv: fnv1a32Words(lcd), litPixels: litPixels(lcd) };
  }

  /** Which tiers this host can open, with the reason when it cannot. */
  async availability(): Promise<{ tier: FidelityTier; available: boolean; reason: string | null }[]> {
    let simReason: string | null = null, simOk = false;
    try { const d = await this.sim(); simOk = !!d.createProcessor || !!d.renderScreen; simReason = d.missing.length ? d.missing.join('; ') : null; }
    catch (err) { simReason = (err as Error).message; }
    return [
      { tier: 'project-sim', available: simOk, reason: simReason },
      { tier: 'binary-emu', available: !!this.env.wasm, reason: this.env.wasm ? null : 'fm1_web.wasm not found' },
      { tier: 'hardware', available: false, reason: `${HARDWARE_UNAVAILABLE} (not reachable from the headless worker)` },
    ];
  }

  async open(req: OpenRequest): Promise<OpenResult> {
    const t0 = this.env.now();
    let session: TwinSession;
    if (req.tier === 'binary-emu') {
      if (!req.package) fail('invalid_input', 'binary-emu needs a .fwsc package');
      const flashImage = req.snapshot ? decodeSnapshot(req.snapshot).snapshot.flash : undefined;
      session = BinaryEmuSession.openSync(this.core(), req.package, {
        jit: req.jit !== false, jitPerRender: 0, ahead: 0, mhz: req.mhz ?? DEFAULT_MHZ, flashImage, lcdTimed: req.lcdTimed, flashPart: req.flashPart, now: this.env.now,
      });
    } else if (req.tier === 'project-sim') {
      if (!req.project) fail('invalid_input', 'project-sim needs a project');
      session = new ProjectSimSession(req.project, await this.sim(), { instrumentId: req.instrumentId, graphId: req.graphId, screenId: req.screenId });
    } else {
      // Device I/O is real-time and lives where the HardwareIo is installed (window / main process), not in this offline host.
      throw new TwinUnavailableError('hardware', `${HARDWARE_UNAVAILABLE} (the headless worker has no device I/O; use the twin.hardware.* tools)`, 'no_device_bridge');
    }
    const runner = new SessionRunner(session, 8192);
    const bootMs = req.bootMs ?? 2500;
    if (bootMs > 0) runner.run(ms2f(bootMs, session.sampleRate));
    const id = `twin-${this.nextId++}`;
    const lcd = this.lcdInfo(session);
    this.sessions.set(id, { id, session, runner, label: req.label ?? id, lastLcdFnv: lcd.fnv });
    const info = TIER_INFO[session.tier];
    return { sessionId: id, tier: session.tier, tierLabel: info.label, unmodelled: info.unmodelled, doesNotProve: info.doesNotProve, bootWallMs: round(this.env.now() - t0, 1), status: session.status(), lcd };
  }

  close(id: string): { closed: boolean } {
    const e = this.sessions.get(id);
    if (!e) return { closed: false };
    e.session.dispose();
    this.sessions.delete(id);
    return { closed: true };
  }
  list(): { sessionId: string; tier: FidelityTier; label: string; timeMs: number }[] {
    return [...this.sessions.values()].map((e) => ({ sessionId: e.id, tier: e.session.tier, label: e.label, timeMs: round((e.runner.frame * 1000) / e.session.sampleRate, 1) }));
  }
  status(id: string): { sessionId: string; label: string; status: SessionStatus; lcd: LcdInfo; leds: number[]; queued: number } {
    const e = this.entry(id);
    return { sessionId: id, label: e.label, status: e.session.status(), lcd: this.lcdInfo(e.session), leds: Array.from(e.session.leds(), (v) => round(v, 3)), queued: e.runner.queue.size };
  }

  /** Run a timed script of control / MIDI events, then `settleMs` more, and report what the LCD did. */
  input(id: string, script: readonly ScriptEvent[], settleMs = 250): { events: number; ranMs: number; lcdChanged: boolean; lcd: LcdInfo; status: SessionStatus } {
    const e = this.entry(id);
    const sr = e.session.sampleRate;
    const before = this.lcdInfo(e.session).fnv;
    const start = e.runner.frame;
    const { endFrame, events } = scheduleScript(e.runner, script);
    e.runner.run(endFrame - start + ms2f(settleMs, sr));
    const lcd = this.lcdInfo(e.session);
    e.lastLcdFnv = lcd.fnv;
    return { events, ranMs: round(((e.runner.frame - start) * 1000) / sr, 1), lcdChanged: lcd.fnv !== before, lcd, status: e.session.status() };
  }

  screenshot(id: string, scale = 2): { png: Uint8Array; width: number; height: number; lcd: LcdInfo; tier: FidelityTier } {
    const e = this.entry(id);
    const s = Math.min(8, Math.max(1, Math.floor(scale)));
    return { png: lcdToPng(e.session.lcd(), s), width: 240 * s, height: 240 * s, lcd: this.lcdInfo(e.session), tier: e.session.tier };
  }

  /** Offline, deterministic: schedule `script`, render `durationMs` of audio, return WAV + analysis. */
  renderAudio(id: string, opts: { script?: readonly ScriptEvent[]; durationMs: number; format?: 'pcm16' | 'float32' }): { wav: Uint8Array; analysis: AudioAnalysis; realFrames: number; sampleRate: number; tier: FidelityTier; lcd: LcdInfo; status: SessionStatus } {
    const e = this.entry(id);
    const sr = e.session.sampleRate;
    if (!(opts.durationMs > 0 && opts.durationMs <= 600_000)) fail('invalid_input', 'durationMs must be in (0, 600000]');
    if (opts.script?.length) scheduleScript(e.runner, opts.script);
    const { l, r, realFrames } = renderOffline(e.runner, ms2f(opts.durationMs, sr));
    return { wav: encodeWav([l, r], sr, opts.format ?? 'pcm16'), analysis: analyzeAudio(l, r, sr), realFrames, sampleRate: sr, tier: e.session.tier, lcd: this.lcdInfo(e.session), status: e.session.status() };
  }

  snapshotSave(id: string, extra: Record<string, unknown> = {}): { bytes: Uint8Array; meta: Omit<Fm1Snapshot, 'flash'>; flashFnv: string; limits: typeof SNAPSHOT_LIMITS } {
    const e = this.entry(id);
    // let a flash write in flight finish (bounded) so the image is not captured mid-sector
    if (e.session instanceof BinaryEmuSession) {
      for (let i = 0; i < 40 && e.session.emulator.flashBusy(); i++) e.runner.run(ms2f(25, e.session.sampleRate));
    }
    const snap = e.session.snapshot();
    const { flash, ...meta } = snap;
    let h = 0x811c9dc5;
    for (let i = 0; i < flash.length; i++) h = Math.imul(h ^ flash[i]!, 0x01000193);
    return { bytes: encodeSnapshot(snap, extra), meta, flashFnv: (h >>> 0).toString(16).padStart(8, '0'), limits: SNAPSHOT_LIMITS };
  }
  /** Reboot the session's firmware with a saved flash, then run `bootMs`. */
  snapshotRestore(id: string, bytes: Uint8Array, bootMs = 2500): { restored: true; status: SessionStatus; lcd: LcdInfo } {
    const e = this.entry(id);
    e.session.restore(decodeSnapshot(bytes).snapshot);
    e.runner.queue.clear();
    if (bootMs > 0) e.runner.run(ms2f(bootMs, e.session.sampleRate));
    return { restored: true, status: e.session.status(), lcd: this.lcdInfo(e.session) };
  }
  reset(id: string, opts: { factory?: boolean; bootMs?: number } = {}): { status: SessionStatus; lcd: LcdInfo } {
    const e = this.entry(id);
    e.session.reset({ factory: opts.factory });
    e.runner.queue.clear();
    const bootMs = opts.bootMs ?? 2500;
    if (bootMs > 0) e.runner.run(ms2f(bootMs, e.session.sampleRate));
    return { status: e.session.status(), lcd: this.lcdInfo(e.session) };
  }

  /** Play one note on a project instrument/graph (project-sim) and return the audio. */
  async audition(req: { project: SimProject; instrumentId?: string; graphId?: string; note?: number; velocity?: number; ms?: number; tailMs?: number; format?: 'pcm16' | 'float32' }): Promise<{ wav: Uint8Array; analysis: AudioAnalysis; sampleRate: number; tier: 'project-sim'; notes: string[] }> {
    const deps = await this.sim();
    if (!deps.createProcessor) throw new TwinUnavailableError('project-sim', `Audition is unavailable: ${deps.missing.find((m) => m.startsWith('audio')) ?? 'no DSP backend'}`, 'audition_unavailable');
    const session = new ProjectSimSession(req.project, deps, { instrumentId: req.instrumentId, graphId: req.graphId });
    const runner = new SessionRunner(session);
    const sr = session.sampleRate, note = req.note ?? 60, ms = req.ms ?? 500;
    runner.scheduleMidi(0, [0x90, note & 127, (req.velocity ?? 100) & 127]);
    runner.scheduleMidi(ms2f(ms, sr), [0x80, note & 127, 0]);
    const { l, r } = renderOffline(runner, ms2f(ms + (req.tailMs ?? 500), sr));
    const notes = session.status().notes;
    session.dispose();
    return { wav: encodeWav([l, r], sr, req.format ?? 'pcm16'), analysis: analyzeAudio(l, r, sr), sampleRate: sr, tier: 'project-sim', notes };
  }

  // ---- compatibility probe -------------------------------------------------------------------------

  /**
   * The standard probe on ONE firmware package. Every field of the record is a measurement of this run in
   * the fm1-emu model; `summary` is derived from those measurements only.
   */
  compat(pkg: Uint8Array, opts: { mhz?: number; jit?: boolean; screenshotScale?: number } = {}): { record: CompatRecord; png: Uint8Array | null } {
    const now = this.env.now;
    const mhz = opts.mhz ?? DEFAULT_MHZ, jit = opts.jit !== false;
    const record: CompatRecord = {
      schema: 'fm1box.twin.compat/1', tier: 'binary-emu', packageBytes: pkg.length, packageFnv: '', mhz, jit, board: 0, loads: false, loadError: null,
      halted: null, cpu1Fault: null, bootWallMs: null, firstLcdMs: null, firstAudioMs: null, litPixels: null, lcdFnv: null, lcdAnimatesAtIdle: null,
      control: null, audio: null, firmwareStarved: null, realtimeFactor: null, emulatedMs: null,
      summary: { boots: false, draws: false, sounds: false, respondsToControl: 'not-tested' },
      claims: 'Measured in the fm1-emu model only (binary-emu tier). Not validated against a physical FM-1; says nothing about the unmodelled peripherals.',
      unmodelled: TIER_INFO['binary-emu'].unmodelled.map((u) => u.id),
    };
    const t0 = now();
    let session: BinaryEmuSession;
    try {
      session = BinaryEmuSession.openSync(this.core(), pkg, { jit, jitPerRender: 0, ahead: 0, mhz, now });
    } catch (err) {
      record.loadError = (err as Error).message;
      return { record, png: null };
    }
    const emu = session.emulator;
    record.loads = true;
    record.packageFnv = emu.packageFingerprint();
    record.board = emu.board();
    const sr = session.sampleRate;
    const runner = new SessionRunner(session, 1024);
    const msNow = () => (runner.frame * 1000) / sr;

    // 1. boot: up to 6 s of session time, at least 3 s, noting when the LCD and the audio first appear
    while (msNow() < 6000 && !emu.halted()) {
      runner.run(512);
      if (record.firstAudioMs === null && emu.audioStarted) record.firstAudioMs = round(msNow(), 1);
      if (record.firstLcdMs === null && session.lcdRevision() > 0 && litPixels(session.lcd()) > 0) record.firstLcdMs = round(msNow(), 1);
      if (msNow() >= 3000 && record.firstAudioMs !== null && record.firstLcdMs !== null) break;
    }
    record.bootWallMs = round(now() - t0, 1);
    record.halted = emu.halted();
    record.cpu1Fault = emu.cpu1Fault();
    const lcd0 = session.lcd();
    record.litPixels = litPixels(lcd0);
    record.lcdFnv = fnv1a32Words(lcd0);
    const png = lcdToPng(lcd0, opts.screenshotScale ?? 2);
    record.summary.boots = !record.halted && (record.litPixels > 0 || record.firstAudioMs !== null);
    record.summary.draws = record.litPixels > 0;

    if (!record.halted) {
      // 2. audio: quiet floor, then stimuli until one raises the level
      const measure = (ms: number) => { const a = renderOffline(runner, ms2f(ms, sr)); return { rms: rmsOf(a.l, a.r), l: a.l, r: a.r }; };
      const quiet = measure(400).rms;
      const tried: { stimulus: string; rms: number }[] = [];
      let best: { stimulus: string; rms: number; l: Float32Array; r: Float32Array } | null = null;
      const louder = (rms: number) => rms > Math.max(quiet * 3, 0.002);
      const stimuli: { name: string; on: () => void; off: () => void }[] = [
        { name: 'midi note 60 ch1', on: () => session.midi([0x90, 60, 100]), off: () => session.midi([0x80, 60, 0]) },
        { name: 'midi note 60 ch2', on: () => session.midi([0x91, 60, 100]), off: () => session.midi([0x81, 60, 0]) },
        { name: 'midi note 36 ch10', on: () => session.midi([0x99, 36, 110]), off: () => session.midi([0x89, 36, 0]) },
        { name: 'panel key.07 (C4)', on: () => session.input('key.07', 'press'), off: () => session.input('key.07', 'release') },
      ];
      for (const s of stimuli) {
        s.on();
        const m = measure(500);
        s.off();
        measure(300);
        tried.push({ stimulus: s.name, rms: round(m.rms) });
        if (louder(m.rms)) { best = { stimulus: s.name, ...m }; break; }
      }
      const an = best ? analyzeAudio(best.l, best.r, sr) : null;
      record.audio = {
        rmsQuiet: round(quiet), rmsAfterStimulus: best ? round(best.rms) : round(Math.max(0, ...tried.map((t) => t.rms))), stimulus: best?.stimulus ?? null, tried,
        peak: an ? round(an.peak) : 0, spectrumPeakHz: an?.spectrumPeakHz != null ? round(an.spectrumPeakHz, 1) : null, sounded: !!best,
      };
      record.summary.sounds = !!best;

      // 3. controls: does the LCD (or an LED) react to a control?
      const h = () => fnv1a32Words(session.lcd());
      const idle0 = h();
      runner.run(ms2f(600, sr));
      record.lcdAnimatesAtIdle = h() !== idle0;
      const candidates: { control: string; action: 'tap' | 'turn' }[] = [
        { control: 'encoder.0', action: 'turn' }, { control: 'button.EDIT', action: 'tap' }, { control: 'button.GLO', action: 'tap' },
        { control: 'button.FX', action: 'tap' }, { control: 'button.SEQ', action: 'tap' }, { control: 'encoder.6', action: 'turn' }, { control: 'button.HOME', action: 'tap' },
      ];
      const triedControls: { control: string; action: string; lcdChanged: boolean; ledChanged: boolean }[] = [];
      let via: string | null = null, ledVia: string | null = null;
      for (const c of candidates) {
        const before = h();
        const leds0 = Float32Array.from(session.leds());
        scheduleScript(runner, [c.action === 'turn' ? { atMs: 0, control: c.control, action: 'turn', value: 1 } : { atMs: 0, control: c.control, action: 'tap', holdMs: 120 }]);
        runner.run(ms2f(500, sr));
        const leds1 = session.leds();
        let ledDelta = 0;
        for (let i = 0; i < leds0.length; i++) ledDelta += Math.abs(leds1[i]! - leds0[i]!);
        const lcdChanged = h() !== before, ledChanged = ledDelta > 0.05;
        triedControls.push({ control: c.control, action: c.action, lcdChanged, ledChanged });
        if (ledChanged && !ledVia) ledVia = `${c.control} (LED)`;
        if (lcdChanged && !via) { via = `${c.control} (LCD)`; if (!record.lcdAnimatesAtIdle) break; }
      }
      const responded: 'yes' | 'no' | 'inconclusive' = record.lcdAnimatesAtIdle ? (ledVia ? 'yes' : 'inconclusive') : via || ledVia ? 'yes' : 'no';
      record.control = { tried: triedControls, responded, via: record.lcdAnimatesAtIdle ? ledVia : via ?? ledVia };
      record.summary.respondsToControl = responded;

      // 4. steady-state speed
      const w0 = now();
      runner.run(ms2f(2000, sr));
      const wall = now() - w0;
      record.realtimeFactor = wall > 0 ? round(2000 / wall, 2) : null;
      record.halted = emu.halted();
      record.cpu1Fault = emu.cpu1Fault();
      if (record.halted) record.summary.boots = false;
    }
    record.firmwareStarved = emu.starved();
    record.emulatedMs = emu.ms();
    session.dispose();
    return { record, png };
  }

  // ---- benchmark -------------------------------------------------------------------------------------

  bench(pkg: Uint8Array, wasmBytes: Uint8Array | null, opts: { mhz?: number; seconds?: number; jitModes?: boolean[] } = {}): BenchResult {
    const now = this.env.now;
    const mhz = opts.mhz ?? DEFAULT_MHZ, seconds = Math.min(30, Math.max(1, opts.seconds ?? 4));
    const runs: BenchResult['runs'] = [];
    for (const jit of opts.jitModes ?? [true, false]) {
      const t0 = now();
      // cold: compile the core from bytes when we have them (a cached module would hide the compile cost)
      const module = wasmBytes ? new WebAssembly.Module(wasmBytes as unknown as BufferSource) : this.core();
      const emu = Fm1Emulator.createSync(module, { jit, jitPerRender: 0, ahead: 0, now });
      emu.bootPackage(pkg, { mhz });
      const coldLoadMs = now() - t0;
      const session = new BinaryEmuSession(emu);
      const runner = new SessionRunner(session, 64);
      let coldBootToAudioMs: number | null = null, sessionMsAtAudio: number | null = null;
      while (runner.frame < 8 * EMU_SAMPLE_RATE && !emu.halted()) {
        runner.run(128);
        if (emu.audioStarted) { coldBootToAudioMs = now() - t0; sessionMsAtAudio = (runner.frame * 1000) / EMU_SAMPLE_RATE; break; }
      }
      runner.run(3 * EMU_SAMPLE_RATE); // warm-up: JIT settles, firmware reaches its idle loop
      const WINDOW = 32 * 128;
      const windowMs = (WINDOW * 1000) / EMU_SAMPLE_RATE;
      const n = Math.ceil((seconds * 1000) / windowMs);
      const rtf = new Float64Array(n);
      let total = 0;
      for (let i = 0; i < n; i++) {
        const w0 = now();
        runner.run(WINDOW);
        const dt = now() - w0;
        total += dt;
        rtf[i] = dt > 0 ? windowMs / dt : Infinity;
      }
      const sorted = Array.from(rtf).sort((a, b) => a - b);
      const q = (p: number) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(p * (sorted.length - 1))))]!;
      runs.push({
        jit, coldLoadMs: round(coldLoadMs, 1), coldBootToAudioMs: coldBootToAudioMs === null ? null : round(coldBootToAudioMs, 1), sessionMsAtAudio: sessionMsAtAudio === null ? null : round(sessionMsAtAudio, 1),
        rtfP50: round(q(0.5), 2), rtfP95Slowest: round(q(0.05), 2), rtfMin: round(sorted[0]!, 2), rtfMean: round((n * windowMs) / total, 2),
        windows: n, measuredSeconds: round((n * windowMs) / 1000, 2), jitRegions: emu.stats().jit.regions, wasmMemoryBytes: emu.memoryBytes(), halted: emu.halted(),
      });
    }
    return { mhz, packageBytes: pkg.length, runs, memory: this.env.memory ? this.env.memory() : null };
  }

  dispose(): void {
    for (const e of this.sessions.values()) e.session.dispose();
    this.sessions.clear();
  }
}

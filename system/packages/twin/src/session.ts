/**
 * TwinSession — one surface for every fidelity tier: controls in, LCD + LEDs + audio out, MIDI in/out,
 * reset and snapshots. Hosts (the AudioWorklet processor, the headless worker, tests) only talk to this
 * interface, so a script that drives `binary-emu` drives `project-sim` unchanged.
 *
 * Pure: no DOM, no node:, no cross-package imports (project-sim dependencies are injected).
 */
import { CORE_LED_COUNT, CORE_POT_MAX, FM1_CONTROL_BINDINGS, type ControlBinding } from './controls.ts';
import { EMU_SAMPLE_RATE, Fm1Emulator, LCD_HEIGHT, LCD_WIDTH, MAX_RENDER_FRAMES, type AudioBlock, type BootOptions, type EmulatorOptions, type Fm1Snapshot, type JitStats } from './emulator.ts';
import { TIER_INFO, TwinUnavailableError, type FidelityTier, type TierInfo } from './tiers.ts';

/** Numeric event kinds (allocation-free path: scheduler, shared command ring). */
export const EV_PRESS = 1;   // a = control index, b = 1 down / 0 up
export const EV_TURN = 2;    // a = control index, b = clicks (+ clockwise)
export const EV_POT = 3;     // a = control index, b = 0..1023
export const EV_MIDI = 4;    // a = status | d1 << 8 | d2 << 16, b = byte count (1..3)

export type ControlAction = 'press' | 'release' | 'turn' | 'set';

export interface SessionStatus {
  tier: FidelityTier;
  booted: boolean;
  halted: boolean;
  cpu1Fault: boolean;
  /** Session clock: audio frames rendered since boot/reset, as milliseconds. */
  timeMs: number;
  framesRendered: number;
  /** binary-emu: emulated milliseconds since boot (can run ahead of the audio clock while the firmware boots). */
  emulatedMs: number | null;
  idleMs: number | null;
  /** I2S half buffers the firmware itself failed to refill (binary-emu). */
  starved: number;
  /** Renders that came back short of real audio after audio had started (host could not keep up / budget capped). */
  underruns: number;
  audioStarted: boolean;
  lcdRevision: number;
  flashRevision: number | null;
  /** 0 FM-1, 1 SMK-37 (binary-emu: from the package). */
  board: number;
  mhz: number | null;
  jit: (JitStats & { enabled: boolean }) | null;
  /** Human-readable notes about parts of this session that are inactive (never silently missing). */
  notes: string[];
}

export interface TwinSession {
  readonly tier: FidelityTier;
  readonly info: TierInfo;
  readonly sampleRate: number;
  readonly controls: readonly ControlBinding[];
  readonly capabilities: { midiOut: boolean; snapshots: boolean; leds: boolean };
  /** Render up to 1024 frames. `realtime` caps the work per call (audio thread); offline renders never come back short once audio plays. */
  render(frames: number, realtime?: boolean): AudioBlock;
  /** 240x240 RGB565, a live view valid until the next render. */
  lcd(): Uint16Array;
  lcdRevision(): number;
  /** 41 LED levels (fraction of time lit), indexed by ControlBinding.led. */
  leds(): Float32Array;
  /** Allocation-free input (EV_* kinds; control events address `controls[a]`). */
  event(kind: number, a: number, b: number): void;
  input(controlId: string, action: ControlAction, value?: number): void;
  midi(bytes: ArrayLike<number>): void;
  /** MIDI leaving the device. Called from inside render(); only for sessions with capabilities.midiOut. */
  onMidiOut: ((status: number, d1: number, d2: number, length: number) => void) | null;
  /** Power cycle. `factory` also forgets everything the device stored. */
  reset(opts?: { factory?: boolean }): void;
  snapshot(): Fm1Snapshot;
  restore(snapshot: Fm1Snapshot): void;
  status(): SessionStatus;
  /** Cheap, allocation-free getters for the audio thread. */
  isHalted(): boolean;
  underruns(): number;
  starved(): number;
  timeFrames(): number;
  /** Scale the per-quantum work budget of real-time renders (0..1]; tiers without a budget ignore it. */
  setRealtimeScale?(scale: number): void;
  dispose(): void;
}

export function controlIndex(session: Pick<TwinSession, 'controls'>, controlId: string): number {
  const i = session.controls.findIndex((c) => c.id === controlId);
  if (i < 0) throw Object.assign(new Error(`Unknown control "${controlId}"`), { code: 'unknown_control' });
  return i;
}

/** Translate a control action into an EV_* triple (shared by every tier and by the script scheduler). */
export function controlEvent(session: Pick<TwinSession, 'controls'>, controlId: string, action: ControlAction, value?: number): { kind: number; a: number; b: number } {
  const a = controlIndex(session, controlId);
  const c = session.controls[a]!;
  const wrong = (what: string) => Object.assign(new Error(`"${controlId}" is a ${c.kind}: it cannot be ${what}`), { code: 'wrong_control_kind' });
  switch (action) {
    case 'press': case 'release':
      if (c.kind !== 'button' && c.kind !== 'key') throw wrong('pressed');
      return { kind: EV_PRESS, a, b: action === 'press' ? 1 : 0 };
    case 'turn':
      if (c.kind === 'encoder') return { kind: EV_TURN, a, b: Math.trunc(value ?? 1) };
      throw wrong('turned by clicks (use "set" with 0..1 for a pot)');
    case 'set': {
      if (c.kind !== 'pot') throw wrong('set to a position (use "turn" for an encoder)');
      const v = value ?? 0;
      return { kind: EV_POT, a, b: Math.round((v < 0 ? 0 : v > 1 ? 1 : v) * CORE_POT_MAX) };
    }
    default: throw Object.assign(new Error(`Unknown control action "${String(action)}"`), { code: 'invalid_input' });
  }
}

// ---------------------------------------------------------------------------------------------
// binary-emu
// ---------------------------------------------------------------------------------------------

export interface BinaryEmuOptions extends EmulatorOptions, BootOptions {}

/** fm1-emu running an actual `.fwsc` package. */
export class BinaryEmuSession implements TwinSession {
  readonly tier = 'binary-emu' as const;
  readonly info = TIER_INFO['binary-emu'];
  readonly sampleRate = EMU_SAMPLE_RATE;
  readonly controls: readonly ControlBinding[];
  readonly capabilities = { midiOut: false, snapshots: true, leds: true };
  onMidiOut: ((status: number, d1: number, d2: number, length: number) => void) | null = null;
  readonly emulator: Fm1Emulator;
  private frames = 0;
  private bootBudget: number;

  constructor(emulator: Fm1Emulator, controls: readonly ControlBinding[] = FM1_CONTROL_BINDINGS) {
    this.emulator = emulator;
    this.controls = controls;
    this.bootBudget = 0;
  }

  /** Compile the core, boot `fwsc` and return the session. */
  static async open(wasm: Uint8Array | ArrayBuffer | WebAssembly.Module, fwsc: Uint8Array | ArrayBuffer, opts: BinaryEmuOptions = {}): Promise<BinaryEmuSession> {
    const emu = await Fm1Emulator.create(wasm, opts);
    emu.bootPackage(fwsc, opts);
    return new BinaryEmuSession(emu, opts.controls);
  }
  static openSync(wasm: Uint8Array | ArrayBuffer | WebAssembly.Module, fwsc: Uint8Array | ArrayBuffer, opts: BinaryEmuOptions = {}): BinaryEmuSession {
    const emu = Fm1Emulator.createSync(wasm, opts);
    emu.bootPackage(fwsc, opts);
    return new BinaryEmuSession(emu, opts.controls);
  }

  render(frames: number, realtime = false): AudioBlock {
    const emu = this.emulator;
    let budget: number;
    if (realtime) budget = emu.realtimeBudget(frames);
    else if (emu.audioStarted) budget = 50_000_000;
    else {
      // Booting offline: hand out one quantum's worth of cycles so the frame clock tracks emulated time
      // (the script clock stays meaningful before the firmware's I2S stream exists).
      if (this.bootBudget === 0) this.bootBudget = emu.mhz() * 1e6;
      budget = Math.ceil((this.bootBudget * frames) / EMU_SAMPLE_RATE / 20000) * 20000;
    }
    const block = emu.render(frames, budget);
    this.frames += block.frames;
    return block;
  }
  lcd(): Uint16Array { return this.emulator.lcd(); }
  lcdRevision(): number { return this.emulator.lcdRevision(); }
  leds(): Float32Array { return this.emulator.leds(); }

  event(kind: number, a: number, b: number): void {
    const emu = this.emulator;
    if (kind === EV_MIDI) {
      emu.midiByte(a & 0xff);
      if (b > 1) emu.midiByte((a >> 8) & 0xff);
      if (b > 2) emu.midiByte((a >> 16) & 0xff);
      return;
    }
    const c = this.controls[a];
    if (!c) return;
    if (kind === EV_PRESS) { if (c.kind === 'button' || c.kind === 'key') emu.rawKey(c.coreId, b !== 0); }
    else if (kind === EV_TURN) { if (c.kind === 'encoder') emu.rawEncoder(c.coreId, b); }
    else if (kind === EV_POT) { if (c.kind === 'pot') emu.rawPot(b); }
  }
  input(controlId: string, action: ControlAction, value?: number): void {
    const e = controlEvent(this, controlId, action, value);
    this.event(e.kind, e.a, e.b);
  }
  midi(bytes: ArrayLike<number>): void { this.emulator.midi(bytes); }

  reset(opts: { factory?: boolean } = {}): void { this.emulator.reset(opts); this.frames = 0; }
  snapshot(): Fm1Snapshot { return this.emulator.snapshot(); }
  restore(snapshot: Fm1Snapshot): void { this.emulator.restore(snapshot); this.frames = 0; }

  status(): SessionStatus {
    const s = this.emulator.stats();
    const notes: string[] = [];
    if (s.board === 1) notes.push('This package targets the SMK-37 board: the FM-1 panel controls of this session do not match its wiring.');
    if (s.halted) notes.push('The emulated machine halted (an instruction or access the core cannot run, or a firmware fault).');
    if (s.cpu1Fault) notes.push('Core 1 stopped on a fault; core 0 continues alone.');
    return {
      tier: this.tier, booted: s.booted, halted: s.halted, cpu1Fault: s.cpu1Fault, timeMs: (this.frames * 1000) / this.sampleRate, framesRendered: this.frames,
      emulatedMs: s.ms, idleMs: s.idleMs, starved: s.starved, underruns: s.shortRenders, audioStarted: this.emulator.audioStarted, lcdRevision: s.lcdRevision,
      flashRevision: s.flashRevision, board: s.board, mhz: s.mhz, jit: s.jit, notes,
    };
  }
  isHalted(): boolean { return this.emulator.halted(); }
  underruns(): number { return this.emulator.shortRenderCount(); }
  starved(): number { return this.emulator.starved(); }
  timeFrames(): number { return this.frames; }
  setRealtimeScale(scale: number): void { this.emulator.setBudgetScale(scale); }
  dispose(): void { /* the wasm instance is garbage-collected with the emulator */ }
}

// ---------------------------------------------------------------------------------------------
// project-sim
// ---------------------------------------------------------------------------------------------

/** Shape of the instruments package's DSP VM (`GraphProcessor`) as this package uses it. */
export interface GraphProcessorLike {
  process(outL: Float32Array, outR: Float32Array, frames: number): void;
  noteOn(note: number, velocity: number, channel?: number): void;
  noteOff(note: number, channel?: number): void;
  cc?(controller: number, value: number, channel?: number): void;
  setParam?(id: string, value: number): void;
  pitchBend?(value: number, channel?: number): void;
  reset?(): void;
}
/** Shape of the motion package's flow runtime as this package uses it. */
export interface FlowRuntimeLike {
  getState(): { screen: string | null; variables?: Record<string, number> };
  dispatch(event: Record<string, unknown>): unknown;
  tick(ms: number): unknown[];
  reset(): void;
}
/** The project fields the simulation reads (structurally compatible with @fm1box/project-model Project). */
export interface SimProject {
  screens?: Record<string, unknown>;
  screenOrder?: string[];
  instruments?: Record<string, { id: string; graphId?: string; kind?: string }>;
  graphs?: Record<string, { id: string; params?: { id: string; min?: number; max?: number; default?: number; step?: number }[] }>;
  controlMap?: { controlId: string; event?: string; scope?: string; action: { type: string; ref?: string; value?: number } }[];
}
export interface SimRenderEnv { values: { param: Record<string, number>; midi: Record<string, number>; state: Record<string, number> }; timeMs: number }

export interface ProjectSimDeps {
  /** Build the DSP VM for a graph. Absent when @fm1box/instruments does not (yet) export one. */
  createProcessor?: (project: SimProject, graphId: string, sampleRate: number) => GraphProcessorLike;
  /** Rasterize one screen to 240x240 RGB565. Absent when @fm1box/canvas does not export compileScreen/rasterize. */
  renderScreen?: (project: SimProject, screenId: string, env: SimRenderEnv, target: Uint16Array) => void;
  /** Screen-flow runtime. Absent when @fm1box/motion does not export createFlowRuntime. */
  createFlow?: (project: SimProject) => FlowRuntimeLike;
  /** Why each absent dependency is absent. */
  missing: string[];
}

type AnyModule = Record<string, unknown> | null | undefined;

/**
 * Build ProjectSimDeps from the instruments / canvas / motion module namespaces by probing their exports.
 * Coded against the documented shapes (GraphProcessor: process/noteOn/noteOff/cc/setParam; canvas:
 * compileScreen + rasterize; motion: createFlowRuntime); anything not found is listed in `missing`.
 */
export function adaptProjectSimModules(mods: { instruments?: AnyModule; canvas?: AnyModule; motion?: AnyModule }): ProjectSimDeps {
  const deps: ProjectSimDeps = { missing: [] };
  const ins = mods.instruments, cv = mods.canvas, mo = mods.motion;

  const factory = ins && (ins.createGraphProcessor ?? ins.createProcessor);
  const Ctor = ins && ins.GraphProcessor;
  if (typeof factory === 'function' || typeof Ctor === 'function') {
    deps.createProcessor = (project, graphId, sampleRate) => {
      const attempts: (() => unknown)[] = [];
      if (typeof factory === 'function') attempts.push(() => (factory as Function)(project, graphId, { sampleRate }));
      if (typeof Ctor === 'function') {
        const C = Ctor as unknown as { new (...a: unknown[]): unknown; fromProject?: Function; create?: Function };
        if (typeof C.fromProject === 'function') attempts.push(() => C.fromProject!(project, graphId, { sampleRate }));
        if (typeof C.create === 'function') attempts.push(() => C.create!(project, graphId, { sampleRate }));
        attempts.push(() => new C(project, graphId, { sampleRate }));
      }
      let lastError: unknown = null;
      for (const attempt of attempts) {
        try {
          const p = attempt() as GraphProcessorLike | null;
          if (p && typeof p.process === 'function' && typeof p.noteOn === 'function' && typeof p.noteOff === 'function') return p;
          lastError = new Error('the returned object has no process/noteOn/noteOff');
        } catch (err) { lastError = err; }
      }
      throw new TwinUnavailableError('project-sim', `@fm1box/instruments GraphProcessor could not be created for graph "${graphId}": ${String((lastError as Error)?.message ?? lastError)}`, 'processor_failed');
    };
  } else deps.missing.push('audio: @fm1box/instruments does not export GraphProcessor / createGraphProcessor');

  if (cv && typeof cv.compileScreen === 'function' && typeof cv.rasterize === 'function') {
    const compileScreen = cv.compileScreen as Function, rasterize = cv.rasterize as Function;
    deps.renderScreen = (project, screenId, env, target) => {
      const dl = compileScreen(project, screenId, { values: env.values, timeMs: env.timeMs }) as { width: number; height: number };
      if (dl.width === LCD_WIDTH && dl.height === LCD_HEIGHT) rasterize(dl, { data: target, width: LCD_WIDTH, height: LCD_HEIGHT });
      else {
        // a screen of another size: render to its own buffer and copy the overlapping area
        const tmp = new Uint16Array(dl.width * dl.height);
        rasterize(dl, { data: tmp, width: dl.width, height: dl.height });
        target.fill(0);
        const w = Math.min(dl.width, LCD_WIDTH), h = Math.min(dl.height, LCD_HEIGHT);
        for (let y = 0; y < h; y++) target.set(tmp.subarray(y * dl.width, y * dl.width + w), y * LCD_WIDTH);
      }
    };
  } else deps.missing.push('display: @fm1box/canvas does not export compileScreen + rasterize');

  if (mo && typeof mo.createFlowRuntime === 'function') {
    const create = mo.createFlowRuntime as Function;
    deps.createFlow = (project) => create(project) as FlowRuntimeLike;
  } else deps.missing.push('navigation: @fm1box/motion does not export createFlowRuntime');
  return deps;
}

export interface ProjectSimOptions { sampleRate?: number; instrumentId?: string; graphId?: string; screenId?: string; controls?: readonly ControlBinding[] }

/** Host simulation of an FM1box project. NOT proof of binary compatibility (see TIER_INFO['project-sim']). */
export class ProjectSimSession implements TwinSession {
  readonly tier = 'project-sim' as const;
  readonly info = TIER_INFO['project-sim'];
  readonly sampleRate: number;
  readonly controls: readonly ControlBinding[];
  readonly capabilities = { midiOut: false, snapshots: false, leds: false };
  onMidiOut: ((status: number, d1: number, d2: number, length: number) => void) | null = null;

  private readonly project: SimProject;
  private readonly deps: ProjectSimDeps;
  private readonly opts: ProjectSimOptions;
  private processor: GraphProcessorLike | null = null;
  private flow: FlowRuntimeLike | null = null;
  private graphId: string | null = null;
  private readonly notes: string[] = [];
  private readonly outL = new Float32Array(MAX_RENDER_FRAMES);
  private readonly outR = new Float32Array(MAX_RENDER_FRAMES);
  private readonly block: AudioBlock;
  private readonly frame = new Uint16Array(LCD_WIDTH * LCD_HEIGHT);
  private readonly ledLevels = new Float32Array(CORE_LED_COUNT);
  private readonly env: SimRenderEnv = { values: { param: {}, midi: {}, state: {} }, timeMs: 0 };
  private revision = 0;
  private dirty = true;
  private frames = 0;
  private lastDrawFrame = -1e9;
  private flowDebtFrames = 0;
  private gain = 900 / CORE_POT_MAX;
  private screenOverride: string | null;
  private renderErrors = 0;

  constructor(project: SimProject, deps: ProjectSimDeps, opts: ProjectSimOptions = {}) {
    this.project = project;
    this.deps = deps;
    this.opts = opts;
    this.sampleRate = opts.sampleRate ?? EMU_SAMPLE_RATE;
    this.controls = opts.controls ?? FM1_CONTROL_BINDINGS;
    this.block = { l: this.outL, r: this.outR, frames: 0, real: 0 };
    this.screenOverride = opts.screenId ?? null;
    this.build();
    if (!this.processor && !this.deps.renderScreen) {
      throw new TwinUnavailableError('project-sim', `Project simulation is unavailable: ${this.notes.join('; ') || 'no audio and no display backend'}`);
    }
  }

  private build(): void {
    const { project, deps, opts } = this;
    this.notes.length = 0;
    for (const m of deps.missing) this.notes.push(m);
    this.processor = null;
    this.graphId = null;
    let graphId = opts.graphId ?? null;
    if (!graphId) {
      const instruments = Object.values(project.instruments ?? {});
      const inst = opts.instrumentId ? project.instruments?.[opts.instrumentId] : instruments.find((i) => i.graphId);
      if (opts.instrumentId && !inst) this.notes.push(`audio: instrument "${opts.instrumentId}" is not in the project`);
      graphId = inst?.graphId ?? Object.keys(project.graphs ?? {})[0] ?? null;
    }
    if (deps.createProcessor) {
      if (graphId && project.graphs?.[graphId]) {
        this.processor = deps.createProcessor(project, graphId, this.sampleRate);
        this.graphId = graphId;
        for (const p of project.graphs[graphId]!.params ?? []) this.env.values.param[`${graphId}.${p.id}`] = p.default ?? 0;
      } else this.notes.push('audio: the project has no DSP graph to simulate');
    }
    this.flow = deps.createFlow ? deps.createFlow(project) : null;
    if (deps.renderScreen && !this.currentScreen()) this.notes.push('display: the project has no screen');
    this.dirty = true;
  }

  private currentScreen(): string | null {
    const p = this.project;
    const fromFlow = this.flow?.getState().screen ?? null;
    const id = this.screenOverride ?? fromFlow ?? p.screenOrder?.[0] ?? Object.keys(p.screens ?? {})[0] ?? null;
    return id && p.screens?.[id] ? id : null;
  }

  render(frames: number): AudioBlock {
    const n = frames > MAX_RENDER_FRAMES ? MAX_RENDER_FRAMES : frames | 0;
    if (this.processor) {
      this.processor.process(this.outL, this.outR, n);
      const g = this.gain;
      if (g !== 1) for (let i = 0; i < n; i++) { this.outL[i] = this.outL[i]! * g; this.outR[i] = this.outR[i]! * g; }
    } else { this.outL.fill(0, 0, n); this.outR.fill(0, 0, n); }
    this.frames += n;
    if (this.flow) {
      // advance the flow clock in >= 10 ms steps (timers, transition ends, long presses)
      this.flowDebtFrames += n;
      if (this.flowDebtFrames * 1000 >= 10 * this.sampleRate) {
        const ms = Math.floor((this.flowDebtFrames * 1000) / this.sampleRate);
        this.flowDebtFrames -= (ms * this.sampleRate) / 1000;
        if (this.flow.tick(ms).length > 0) this.dirty = true;
      }
    }
    this.block.frames = n;
    this.block.real = this.processor ? n : 0;
    return this.block;
  }

  /** Redraw at most ~30 times per second of session time, and only when something changed. */
  private draw(): void {
    if (!this.dirty || !this.deps.renderScreen || this.frames - this.lastDrawFrame < this.sampleRate / 30) return;
    const id = this.currentScreen();
    this.dirty = false;
    this.lastDrawFrame = this.frames;
    if (!id) return;
    this.env.timeMs = (this.frames * 1000) / this.sampleRate;
    const vars = this.flow?.getState().variables;
    if (vars) this.env.values.state = vars;
    try {
      this.deps.renderScreen(this.project, id, this.env, this.frame);
      this.revision++;
    } catch (err) {
      if (this.renderErrors++ === 0) this.notes.push(`display: screen "${id}" failed to render: ${String((err as Error)?.message ?? err)}`);
    }
  }
  lcd(): Uint16Array { this.draw(); return this.frame; }
  lcdRevision(): number { this.draw(); return this.revision; }
  leds(): Float32Array { return this.ledLevels; }

  private setParam(ref: string, value: number): void {
    this.env.values.param[ref] = value;
    const g = this.graphId;
    if (g && ref.startsWith(`${g}.`)) this.processor?.setParam?.(ref.slice(g.length + 1), value);
    this.dirty = true;
  }
  /** `controlMap` actions the flow runtime does not own: param.set / param.inc / note. */
  private applyControlMap(controlId: string, event: string, steps: number): void {
    const screen = this.currentScreen();
    for (const m of this.project.controlMap ?? []) {
      if (m.controlId !== controlId || (m.event ?? 'press') !== event) continue;
      if (m.scope && m.scope !== '*' && m.scope !== screen) continue;
      const ref = m.action.ref ?? '';
      if (m.action.type === 'param.set') this.setParam(ref, m.action.value ?? 0);
      else if (m.action.type === 'param.inc') {
        const [gid, pid] = ref.split('.');
        const def = this.project.graphs?.[gid ?? '']?.params?.find((p) => p.id === pid);
        const step = (m.action.value ?? def?.step ?? ((def?.max ?? 1) - (def?.min ?? 0)) / 100) * steps;
        const next = (this.env.values.param[ref] ?? def?.default ?? 0) + step;
        this.setParam(ref, Math.min(def?.max ?? Infinity, Math.max(def?.min ?? -Infinity, next)));
      } else if (m.action.type === 'note' && this.processor) {
        this.processor.noteOn(m.action.value ?? 60, 100, 1);
      }
    }
  }

  event(kind: number, a: number, b: number): void {
    if (kind === EV_MIDI) { this.midi3(a & 0xff, (a >> 8) & 0xff, (a >> 16) & 0xff); return; }
    const c = this.controls[a];
    if (!c) return;
    if (kind === EV_PRESS) {
      const down = b !== 0;
      if (c.kind === 'key' && c.note !== undefined && this.processor) {
        if (down) this.processor.noteOn(c.note, 100, 1); else this.processor.noteOff(c.note, 1);
        this.env.values.midi.note = c.note; this.env.values.midi.gate = down ? 1 : 0; this.env.values.midi.velocity = down ? 100 : 0;
      }
      this.flow?.dispatch({ type: 'button', control: c.id, action: down ? 'press' : 'release' });
      this.applyControlMap(c.id, down ? 'press' : 'release', 1);
      this.dirty = true;
    } else if (kind === EV_TURN && c.kind === 'encoder' && b !== 0) {
      this.flow?.dispatch({ type: 'encoder', control: c.id, action: b > 0 ? 'cw' : 'ccw', steps: Math.abs(b) });
      this.applyControlMap(c.id, b > 0 ? 'cw' : 'ccw', Math.abs(b));
      this.applyControlMap(c.id, 'turn', b);
      this.dirty = true;
    } else if (kind === EV_POT && c.kind === 'pot') {
      this.gain = b / CORE_POT_MAX;
    }
  }
  input(controlId: string, action: ControlAction, value?: number): void {
    const e = controlEvent(this, controlId, action, value);
    this.event(e.kind, e.a, e.b);
  }
  private midi3(status: number, d1: number, d2: number): void {
    const hi = status & 0xf0, ch = (status & 15) + 1;
    const p = this.processor, midi = this.env.values.midi;
    if (hi === 0x90 && d2 > 0) {
      p?.noteOn(d1, d2, ch); midi.note = d1; midi.velocity = d2; midi.gate = 1;
      this.flow?.dispatch({ type: 'midi', kind: 'note', note: d1, on: true, velocity: d2 });
    } else if (hi === 0x80 || hi === 0x90) {
      p?.noteOff(d1, ch); midi.gate = 0;
      this.flow?.dispatch({ type: 'midi', kind: 'note', note: d1, on: false, velocity: 0 });
    } else if (hi === 0xb0) {
      p?.cc?.(d1, d2, ch); midi[`cc:${d1}`] = d2;
      this.flow?.dispatch({ type: 'midi', kind: 'cc', controller: d1, value: d2 });
    } else if (hi === 0xc0) {
      midi.program = d1;
      this.flow?.dispatch({ type: 'midi', kind: 'program', program: d1 });
    } else if (hi === 0xe0) {
      const bend = ((d2 << 7) | d1) - 8192;
      p?.pitchBend?.(bend, ch); midi.pitchbend = bend;
    } else if (hi === 0xd0) midi.aftertouch = d1;
    else return;
    this.dirty = true;
  }
  midi(bytes: ArrayLike<number>): void {
    let i = 0;
    while (i < bytes.length) {
      const s = bytes[i]!;
      if (s < 0x80 || s >= 0xf0) { i++; continue; }
      const n = (s & 0xf0) === 0xc0 || (s & 0xf0) === 0xd0 ? 1 : 2;
      this.midi3(s, bytes[i + 1] ?? 0, n === 2 ? bytes[i + 2] ?? 0 : 0);
      i += 1 + n;
    }
  }

  reset(): void {
    this.processor?.reset?.();
    this.flow?.reset();
    this.env.values = { param: {}, midi: {}, state: {} };
    this.frames = 0; this.lastDrawFrame = -1e9; this.flowDebtFrames = 0;
    this.build();
  }
  snapshot(): Fm1Snapshot { throw new TwinUnavailableError('project-sim', 'Snapshots are flash images: the project-sim tier has no flash. Use the binary-emu tier.', 'snapshots_unavailable'); }
  restore(): void { throw new TwinUnavailableError('project-sim', 'Snapshots are flash images: the project-sim tier has no flash. Use the binary-emu tier.', 'snapshots_unavailable'); }

  status(): SessionStatus {
    return {
      tier: this.tier, booted: true, halted: false, cpu1Fault: false, timeMs: (this.frames * 1000) / this.sampleRate, framesRendered: this.frames,
      emulatedMs: null, idleMs: null, starved: 0, underruns: 0, audioStarted: !!this.processor, lcdRevision: this.lcdRevision(), flashRevision: null,
      board: 0, mhz: null, jit: null, notes: [...this.notes],
    };
  }
  isHalted(): boolean { return false; }
  underruns(): number { return 0; }
  starved(): number { return 0; }
  timeFrames(): number { return this.frames; }
  dispose(): void { this.processor = null; this.flow = null; }
}

// ---------------------------------------------------------------------------------------------
// hardware (interface only — no device bridge exists yet)
// ---------------------------------------------------------------------------------------------

/**
 * What the hardware-in-loop tier needs from the device bridge (@fm1box/bridge). The bridge package does
 * not implement it yet, and the stock firmware exposes no remote-control protocol for the panel or the
 * LCD, so a hardware session can at most send/receive MIDI and capture the device's audio output.
 */
export interface HardwareBridge {
  /** Identity of the attached device, or null when none is connected. */
  device(): { name: string; firmware: string | null; serial: string | null } | null;
  sendMidi(bytes: ArrayLike<number>): void;
  onMidi(listener: (bytes: Uint8Array, timeMs: number) => void): () => void;
  /** Pull captured device audio (interleaved stereo); null when the bridge has no audio return path. */
  readAudio?(target: Float32Array): number;
  /** Remote panel control, if the running firmware offers one. */
  pressControl?(controlId: string, down: boolean): void;
  /** LCD mirror, if the running firmware offers one. */
  readLcd?(): Uint16Array | null;
}

export const HARDWARE_UNAVAILABLE = 'unavailable: no device bridge';

/** Opens a hardware-in-loop session. Always fails today, loudly, with the reason. */
export function openHardwareSession(bridge?: HardwareBridge | null): TwinSession {
  if (!bridge) throw new TwinUnavailableError('hardware', HARDWARE_UNAVAILABLE, 'no_device_bridge');
  if (!bridge.device()) throw new TwinUnavailableError('hardware', 'unavailable: no FM-1 is connected to the device bridge', 'no_device');
  throw new TwinUnavailableError('hardware', 'unavailable: hardware-in-loop sessions are defined (HardwareBridge) but not implemented — no bridge implements the interface yet', 'not_implemented');
}

export interface TierAvailability { tier: FidelityTier; label: string; available: boolean; reason: string | null }

export function tierAvailability(ctx: { wasm: boolean; projectSim?: ProjectSimDeps | null; hasProject?: boolean; bridge?: HardwareBridge | null }): TierAvailability[] {
  const sim = ctx.projectSim;
  const simOk = !!sim && (!!sim.createProcessor || !!sim.renderScreen);
  return [
    { tier: 'project-sim', label: TIER_INFO['project-sim'].label, available: simOk && ctx.hasProject !== false, reason: !simOk ? (sim?.missing.join('; ') || 'project simulation backends are not loaded') : ctx.hasProject === false ? 'no project is open' : (sim!.missing.length ? `partial: ${sim!.missing.join('; ')}` : null) },
    { tier: 'binary-emu', label: TIER_INFO['binary-emu'].label, available: ctx.wasm, reason: ctx.wasm ? null : 'the emulator core (fm1_web.wasm) was not found' },
    { tier: 'hardware', label: TIER_INFO.hardware.label, available: false, reason: ctx.bridge ? 'unavailable: hardware-in-loop sessions are not implemented' : HARDWARE_UNAVAILABLE },
  ];
}

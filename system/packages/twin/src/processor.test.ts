/**
 * The AudioWorklet processor exercised in Node behind a fake `AudioWorkletProcessor` global: the real
 * worklet entry module (twin.worklet.ts) is imported, registers itself, and is driven like the browser
 * would drive it. Verified here: boot, audio, the shared state block, the command / recording rings, the
 * postMessage fallback, and that process() does not allocate.
 */
import { PerformanceObserver } from 'node:perf_hooks';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Fm1Emulator } from './emulator.ts';
import { litPixels } from './png.ts';
import { PROCESSOR_NAME, TwinProcessorCore, type WorkletReply, type WorkletRequest } from './processor.ts';
import { EV_MIDI, EV_PRESS, controlIndex, type GraphProcessorLike } from './session.ts';
import { FM1_CONTROL_BINDINGS } from './controls.ts';
import { FLAG, H, M, SHARED_BYTES, allocateSharedBuffer, drainOut, drainRecording, framesRendered, mapSharedState, pushCommand, readLcd, readScope, type SharedState } from './shared.ts';
import { packMidi } from './scheduler.ts';
import { hasWasm, loadSample, loadWasm, skipReason } from './test-helpers.ts';

// ---- the fake AudioWorkletGlobalScope ---------------------------------------------------------------

class FakePort {
  onmessage: ((e: { data: unknown }) => void) | null = null;
  posted: WorkletReply[] = [];
  postMessage(message: WorkletReply): void { this.posted.push(message); }
}
interface ProcessorInstance { port: FakePort; process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean }
const registered = new Map<string, new () => ProcessorInstance>();
const g = globalThis as unknown as Record<string, unknown>;

beforeAll(async () => {
  g.AudioWorkletProcessor = class { port = new FakePort(); };
  g.registerProcessor = (name: string, ctor: new () => ProcessorInstance) => { registered.set(name, ctor); };
  g.sampleRate = 44100;
  g.currentFrame = 0;
  await import('./twin.worklet.ts');
});
afterAll(() => { for (const k of ['AudioWorkletProcessor', 'registerProcessor', 'sampleRate', 'currentFrame']) delete g[k]; });

async function send(p: ProcessorInstance, m: WorkletRequest): Promise<void> {
  p.port.onmessage!({ data: m });
  // handleMessage is async (the core compiles asynchronously): let it settle
  for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 5));
}
async function waitFor(p: ProcessorInstance, type: WorkletReply['type'], timeoutMs = 20_000): Promise<WorkletReply> {
  const t0 = Date.now();
  for (;;) {
    const m = p.port.posted.find((x) => x.type === type || x.type === 'error');
    if (m) return m;
    if (Date.now() - t0 > timeoutMs) throw new Error(`no "${type}" reply`);
    await new Promise((r) => setTimeout(r, 5));
  }
}
function quanta(p: ProcessorInstance, n: number, out?: { l: Float32Array; r: Float32Array }): void {
  const l = out?.l ?? new Float32Array(128), r = out?.r ?? new Float32Array(128);
  const outputs = [[l, r]];
  for (let i = 0; i < n; i++) { p.process([], outputs); g.currentFrame = (g.currentFrame as number) + 128; }
}

/** Count typed-array / buffer constructions (and slice/subarray copies) made while `fn` runs. */
function countConstructions(fn: () => void): number {
  const names = ['Float32Array', 'Float64Array', 'Int32Array', 'Uint32Array', 'Int16Array', 'Uint16Array', 'Int8Array', 'Uint8Array', 'Uint8ClampedArray', 'ArrayBuffer', 'SharedArrayBuffer', 'DataView'] as const;
  const originals = new Map<string, unknown>();
  let count = 0;
  for (const name of names) {
    const Orig = g[name] as new (...a: unknown[]) => unknown;
    originals.set(name, Orig);
    g[name] = new Proxy(Orig, { construct(target, args, newTarget) { count++; if (count === 1 && process.env.TWIN_TRACE) console.log(new Error('first construction').stack); return Reflect.construct(target, args, newTarget === g[name] ? target : newTarget); } });
  }
  const proto = Object.getPrototypeOf(Float32Array.prototype) as Record<string, unknown>;
  const methods = ['slice', 'subarray', 'map', 'filter'] as const;
  const saved = methods.map((m) => proto[m]);
  methods.forEach((m, i) => { proto[m] = function (this: unknown, ...a: unknown[]) { count++; return (saved[i] as Function).apply(this, a); }; });
  try { fn(); } finally {
    for (const [name, Orig] of originals) g[name] = Orig;
    methods.forEach((m, i) => { proto[m] = saved[i]; });
  }
  return count;
}

describe('twin.worklet.ts registers a working processor', () => {
  /** Changing LCD revisions reach shared readers at 60 Hz without extra messages;
   * unchanged revisions avoid repeated framebuffer copies. Real firmware still drives audio. */
  it.skipIf(!!skipReason('stock-v15'))('delivers shared LCD at 60 Hz independently of telemetry', async () => {
    const replies: WorkletReply[] = [];
    const core = new TwinProcessorCore({ post: m => replies.push(m), now: () => 0, sampleRate: 44100, currentFrame: () => 0 });
    const buffer = allocateSharedBuffer(true); mapSharedState(buffer, true);
    await core.handleMessage({ type: 'init', wasm: loadWasm(), state: buffer });
    await core.handleMessage({ type: 'boot', seq: 1, tier: 'binary-emu', package: loadSample('stock-v15') });
    expect(replies.at(-1)).toMatchObject({ type: 'booted' });
    let revision = 0;
    const spy = vi.spyOn(Fm1Emulator.prototype, 'lcdRevision').mockImplementation(() => ++revision);
    try {
      const h = core.sharedState.header, before = h[H.LCD_SEQ]!, messages = replies.length;
      const l = new Float32Array(128), r = new Float32Array(128);
      for (let n = 0; n < 345; n++) core.process(l, r, 128);
      expect((h[H.LCD_SEQ]! - before) / 2).toBe(60);
      expect(replies.length).toBe(messages);
      spy.mockReturnValue(revision);
      const unchanged = h[H.LCD_SEQ];
      for (let n = 0; n < 100; n++) core.process(l, r, 128);
      expect(h[H.LCD_SEQ]).toBe(unchanged);
    } finally { spy.mockRestore(); }
  }, 30000);
  /** Scheduling spikes must remain observable without starving the firmware's bounded audio budget. */
  it.skipIf(!!skipReason('stock-v15'))('preserves stock audio through sampled wall-clock spikes by default', async () => {
    let clock = 0;
    const replies: WorkletReply[] = [];
    const core = new TwinProcessorCore({ post: (m) => replies.push(m), now: () => (clock += 8), sampleRate: 44100, currentFrame: () => 0 });
    const buffer = allocateSharedBuffer(true);
    mapSharedState(buffer, true);
    await core.handleMessage({ type: 'init', wasm: loadWasm(), state: buffer });
    await core.handleMessage({ type: 'boot', seq: 1, tier: 'binary-emu', package: loadSample('stock-v15') });
    expect(replies.at(-1), JSON.stringify(replies)).toMatchObject({ type: 'booted' });
    const l = new Float32Array(128), r = new Float32Array(128);
    for (let n = 0; n < 1800; n++) core.process(l, r, 128);
    const h = core.sharedState.header;
    expect(h[H.FLAGS]! & FLAG.AUDIO_STARTED).toBeTruthy();
    expect(h[H.OVERLOADS]).toBeGreaterThan(0);
    expect(h[H.THROTTLED]).toBe(0);
    const before = h[H.UNDERRUNS]!;
    await core.handleMessage({ type: 'midi', bytes: [0x90, 60, 100, 0x90, 64, 100, 0x90, 67, 100] });
    for (let n = 0; n < 1000; n++) core.process(l, r, 128);
    expect(h[H.THROTTLED]).toBe(0);
    expect(h[H.UNDERRUNS]).toBe(before);
  }, 30000);

  it('registers under the published name', () => {
    expect([...registered.keys()]).toEqual([PROCESSOR_NAME]);
  });

  it('is silent and does nothing before a session is booted', () => {
    const p = new (registered.get(PROCESSOR_NAME)!)();
    const l = new Float32Array(128).fill(1), r = new Float32Array(128).fill(1);
    expect(p.process([], [[l, r]])).toBe(true);
    expect(l.every((v) => v === 0) && r.every((v) => v === 0)).toBe(true);
    expect(p.process([], [[]])).toBe(true);
    expect(p.port.posted).toHaveLength(0);
  });

  const reason = skipReason('dinghy-0.6.1');
  describe.skipIf(!!reason)(`binary-emu in the worklet${reason ? ` [SKIPPED: ${reason}]` : ''}`, () => {
    let p: ProcessorInstance, state: SharedState;

    beforeAll(async () => {
      p = new (registered.get(PROCESSOR_NAME)!)();
      const buffer = allocateSharedBuffer(true);
      expect(buffer.byteLength).toBe(SHARED_BYTES);
      state = mapSharedState(buffer, true);
      await send(p, { type: 'init', wasm: loadWasm().slice().buffer, state: buffer });
      expect(await waitFor(p, 'ready')).toMatchObject({ type: 'ready', shared: true, projectSim: [] });
      await send(p, { type: 'boot', seq: 1, tier: 'binary-emu', package: loadSample('dinghy-0.6.1'), mhz: 100, jit: false });
      expect(await waitFor(p, 'booted')).toMatchObject({ type: 'booted', seq: 1, tier: 'binary-emu', board: 0 });
    }, 60_000);

    it('boots, plays and publishes LCD / flags / counters through the SharedArrayBuffer without posting', () => {
      const posted = p.port.posted.length;
      quanta(p, 1100);                                    // ~3.2 s
      expect(p.port.posted.length).toBe(posted);          // nothing posted while running
      const h = state.header;
      expect(h[H.FLAGS]! & FLAG.BOOTED).toBeTruthy();
      expect(h[H.FLAGS]! & FLAG.AUDIO_STARTED).toBeTruthy();
      expect(h[H.FLAGS]! & FLAG.HALTED).toBeFalsy();
      expect(h[H.TIER]).toBe(2);
      expect(h[H.SESSION_SEQ]).toBe(1);
      expect(framesRendered(state)).toBeGreaterThan(1000 * 128);
      expect(h[H.EMU_MS]).toBeGreaterThan(1000);
      const lcd = new Uint16Array(240 * 240);
      const revision = readLcd(state, lcd);
      expect(revision).toBeGreaterThan(0);
      expect(litPixels(lcd)).toBeGreaterThan(1000);
    }, 120_000);

    it('takes MIDI from the command ring sample-accurately and fills meters, scope and the recording ring', async () => {
      await send(p, { type: 'config', recording: true, gain: 1, muted: false });
      const rec = new Float32Array(2 * 65536);
      drainRecording(state, rec);
      expect(pushCommand(state, 0, EV_MIDI, packMidi([0x90, 60, 110]), 3)).toBe(true);
      const l = new Float32Array(128), r = new Float32Array(128);
      let energy = 0;
      for (let i = 0; i < 200; i++) { quanta(p, 1, { l, r }); for (const v of l) energy += v * v; }
      expect(energy).toBeGreaterThan(0.5);
      expect(state.meters[M.RMS_L]).toBeGreaterThan(0.005);
      expect(state.meters[M.HOLD_L]).toBeGreaterThan(0.01);
      expect(state.meters[M.LOAD]).toBeGreaterThan(0);
      const scope = new Float32Array(1024);
      readScope(state, scope);
      expect(scope.some((v) => v !== 0)).toBe(true);
      const frames = drainRecording(state, rec);
      expect(frames).toBe(200 * 128);
      // the ring holds exactly what the processor output last
      expect(rec[2 * (frames - 1)]).toBe(l[127]);
      expect(rec[2 * (frames - 1) + 1]).toBe(r[127]);
      pushCommand(state, 0, EV_MIDI, packMidi([0x80, 60, 0]), 3);
      // mute silences the output but the session keeps running
      await send(p, { type: 'config', muted: true, recording: false });
      quanta(p, 4, { l, r });
      expect(l.every((v) => v === 0)).toBe(true);
      expect(state.header[H.FLAGS]! & FLAG.MUTED).toBeTruthy();
      await send(p, { type: 'config', muted: false });
    }, 120_000);

    it('process() constructs no typed arrays and posts nothing (JIT off)', () => {
      quanta(p, 50);
      const posted = p.port.posted.length;
      const l = new Float32Array(128), r = new Float32Array(128);
      const outputs = [[l, r]];
      const idx = controlIndex({ controls: FM1_CONTROL_BINDINGS }, 'button.GLO');
      const constructed = countConstructions(() => {
        for (let i = 0; i < 1500; i++) {
          if (i === 100) pushCommand(state, 0, EV_PRESS, idx, 1);
          if (i === 140) pushCommand(state, 0, EV_PRESS, idx, 0);
          if (i === 300) pushCommand(state, 64, EV_MIDI, packMidi([0x90, 64, 100]), 3);
          if (i === 600) pushCommand(state, 0, EV_MIDI, packMidi([0x80, 64, 0]), 3);
          p.process([], outputs);
        }
      });
      expect(constructed).toBe(0);
      expect(p.port.posted.length).toBe(posted);
      expect(state.header[H.CMD_DROPPED]).toBe(0);
    }, 120_000);

    it('answers snapshot / status requests and survives a failed boot with the old session intact', async () => {
      await send(p, { type: 'snapshot', request: 7 });
      const snap = p.port.posted.find((m) => m.type === 'snapshot');
      expect(snap).toMatchObject({ type: 'snapshot', request: 7 });
      expect((snap as { snapshot: { flash: Uint8Array } }).snapshot.flash).toHaveLength(1 << 20);
      await send(p, { type: 'status', request: 8 });
      expect(p.port.posted.find((m) => m.type === 'status')).toMatchObject({ request: 8, status: { tier: 'binary-emu', halted: false } });
      const before = framesRendered(state);
      await send(p, { type: 'boot', seq: 2, tier: 'binary-emu', package: new Uint8Array(5000) });
      expect(p.port.posted.find((m) => m.type === 'error')).toMatchObject({ type: 'error', seq: 2, code: 'not_a_package' });
      quanta(p, 40);                                    // the old session keeps running (counters are published ~30 times a second)
      expect(state.header[H.SESSION_SEQ]).toBe(1);
      expect(framesRendered(state)).toBeGreaterThan(before + 20 * 128);
      expect(state.header[H.FLAGS]! & FLAG.BOOTED).toBeTruthy();
      await send(p, { type: 'boot', seq: 3, tier: 'hardware' });
      expect(p.port.posted.filter((m) => m.type === 'error').at(-1)).toMatchObject({ seq: 3, code: 'no_device_bridge' });
    }, 60_000);

    it('runs the sequencer and reports its notes and clock through the MIDI-out ring', async () => {
      const out: { frame: number; packed: number; length: number; source: number }[] = [];
      drainOut(state, () => undefined);
      await send(p, { type: 'sequence', notes: [60, 62, 64, 65], velocities: [100, 100, 100, 100], on: [1, 1, 1, 1] });
      await send(p, { type: 'config', bpm: 240, seqEnabled: true, seqLength: 4, sendClock: true });
      await send(p, { type: 'transport', command: 'start' });
      quanta(p, 345);                                   // ~1 s = 4 beats = 16 steps
      await send(p, { type: 'transport', command: 'stop' });
      quanta(p, 2);
      drainOut(state, (frame, packed, length, source) => out.push({ frame, packed, length, source }));
      const noteOns = out.filter((o) => o.source === 1 && (o.packed & 0xf0) === 0x90);
      const clocks = out.filter((o) => o.source === 2 && o.packed === 0xf8);
      expect(noteOns.length).toBeGreaterThanOrEqual(15);
      expect(noteOns.length).toBeLessThanOrEqual(17);
      expect(clocks.length).toBeGreaterThanOrEqual(94);
      expect(clocks.length).toBeLessThanOrEqual(98);
      const gaps = noteOns.slice(1).map((o, i) => o.frame - noteOns[i]!.frame);
      for (const gap of gaps) expect(Math.abs(gap - 44100 / 16)).toBeLessThanOrEqual(1);   // 240 bpm, 4 steps per beat
      expect(out.some((o) => o.packed === 0xfa)).toBe(true);
      expect(out.some((o) => o.packed === 0xfc)).toBe(true);
      expect(state.header[H.SEQ_STEP]).toBe(-1);
    }, 60_000);
  });

  describe.skipIf(!!reason)(`postMessage fallback without SharedArrayBuffer${reason ? ` [SKIPPED: ${reason}]` : ''}`, () => {
    it('posts at most ~30 frame messages per second carrying LCD, LEDs, meters and recorded audio', async () => {
      const p = new (registered.get(PROCESSOR_NAME)!)();
      await send(p, { type: 'init', wasm: loadWasm().slice().buffer, state: null });
      expect(await waitFor(p, 'ready')).toMatchObject({ shared: false });
      await send(p, { type: 'boot', seq: 1, tier: 'binary-emu', package: loadSample('dinghy-0.6.1') });
      await waitFor(p, 'booted');
      quanta(p, 1100);                                  // let the firmware boot before playing a note
      await send(p, { type: 'config', recording: true });
      await send(p, { type: 'midi', bytes: [0x90, 60, 100] });
      p.port.posted.length = 0;
      quanta(p, 690);                                   // ~2 s
      const frames = p.port.posted.filter((m) => m.type === 'frame') as Extract<WorkletReply, { type: 'frame' }>[];
      expect(frames.length).toBeGreaterThan(40);
      expect(frames.length).toBeLessThanOrEqual(62);
      expect(p.port.posted.every((m) => m.type === 'frame')).toBe(true);
      const withLcd = frames.filter((f) => f.lcd);
      expect(withLcd.length).toBeGreaterThan(0);
      expect(litPixels(withLcd.at(-1)!.lcd!)).toBeGreaterThan(1000);
      expect(frames.at(-1)!.header[H.FLAGS]! & FLAG.BOOTED).toBeTruthy();
      const recorded = frames.reduce((n, f) => n + (f.rec ? f.rec.length / 2 : 0), 0);
      expect(recorded).toBeGreaterThan(680 * 128);
      expect(frames.some((f) => f.rec && f.rec.some((v) => v !== 0))).toBe(true);
    }, 120_000);
  });
});

describe('TwinProcessorCore with a project-sim audio session', () => {
  /** A stand-in DSP VM that records note events with the frame they were applied at. */
  class Tone implements GraphProcessorLike {
    frames = 0; held = 0; phase = 0;
    readonly noteFrames = new Float64Array(64);
    notes = 0;
    process(l: Float32Array, r: Float32Array, n: number): void {
      for (let i = 0; i < n; i++) { const v = this.held ? 0.25 * Math.sin(this.phase) : 0; this.phase += 0.0627; l[i] = v; r[i] = v; }
      this.frames += n;
    }
    noteOn(): void { this.noteFrames[this.notes++ & 63] = this.frames; this.held++; }
    noteOff(): void { if (this.held) this.held--; }
  }
  function make(): { core: TwinProcessorCore; tone: Tone; replies: WorkletReply[]; state: SharedState } {
    const tone = new Tone(), replies: WorkletReply[] = [];
    const clock = new Float64Array(1);   // a typed slot: the fake clock itself must not allocate heap numbers
    const core = new TwinProcessorCore({ post: (m) => { replies.push(m); }, now: () => (clock[0] = clock[0]! + 0.25), sampleRate: 44100, currentFrame: () => 0, createGraphProcessor: () => tone });
    return { core, tone, replies, state: core.sharedState };
  }
  /** The UI side allocates and initialises the block, then hands it to the worklet. */
  const sharedBuffer = (): ArrayBufferLike => { const b = allocateSharedBuffer(true); mapSharedState(b, true); return b; };
  const project = { graphs: { g1: { id: 'g1', params: [] } }, instruments: { i1: { id: 'i1', graphId: 'g1' } } };

  it('rejects a state block the UI did not initialise', async () => {
    const { core, replies, state } = make();
    await core.handleMessage({ type: 'init', wasm: null, state: allocateSharedBuffer(true) });
    expect(replies.at(-1)).toMatchObject({ type: 'error' });
    expect((replies.at(-1) as { message: string }).message).toMatch(/magic/);
    expect(core.sharedState).toBe(state);
  });

  it('refuses project-sim without a compiled plan, and labels the tier', async () => {
    const { core, replies } = make();
    await core.handleMessage({ type: 'boot', seq: 1, tier: 'project-sim', project });
    expect(replies.at(-1)).toMatchObject({ type: 'error', code: 'invalid_input' });
    await core.handleMessage({ type: 'boot', seq: 2, tier: 'project-sim', project, graphId: 'g1', plan: { any: 'plan' } });
    expect(replies.at(-1)).toMatchObject({ type: 'booted', tier: 'project-sim' });
    expect((replies.at(-1) as { notes: string[] }).notes.join(' ')).toMatch(/UI thread/);
    expect(core.sharedState.header[H.TIER]).toBe(1);
  });

  it('delivers a delayed command at the exact frame inside a quantum', async () => {
    const { core, tone, state } = make();
    await core.handleMessage({ type: 'init', wasm: null, state: sharedBuffer() });
    const shared = core.sharedState;
    expect(shared).not.toBe(state);
    expect(shared.shared).toBe(true);
    await core.handleMessage({ type: 'boot', seq: 1, tier: 'project-sim', project, graphId: 'g1', plan: {} });
    const l = new Float32Array(128), r = new Float32Array(128);
    for (let i = 0; i < 10; i++) core.process(l, r, 128);
    pushCommand(shared, 37, EV_MIDI, packMidi([0x90, 60, 100]), 3);
    core.process(l, r, 128);
    expect(tone.noteFrames[0]).toBe(10 * 128 + 37);
    expect(l[36]).toBe(0);
    expect(l[38]).not.toBe(0);
  });

  it('never triggers a garbage collection or constructs a typed array over 200,000 quanta', async () => {
    const { core } = make();
    await core.handleMessage({ type: 'init', wasm: null, state: sharedBuffer() });
    await core.handleMessage({ type: 'boot', seq: 1, tier: 'project-sim', project, graphId: 'g1', plan: {} });
    await core.handleMessage({ type: 'config', recording: true, metronome: true, bpm: 140, seqEnabled: true, sendClock: true });
    await core.handleMessage({ type: 'sequence', notes: new Array(16).fill(60), velocities: new Array(16).fill(100), on: new Array(16).fill(1) });
    await core.handleMessage({ type: 'transport', command: 'start' });
    const shared = core.sharedState;
    const l = new Float32Array(128), r = new Float32Array(128), rec = new Float32Array(2 * 8192);
    const run = (n: number) => {
      for (let i = 0; i < n; i++) {
        if ((i & 63) === 0) pushCommand(shared, i & 127, EV_MIDI, 0x90 | (60 << 8) | (100 << 16), 3);
        if ((i & 63) === 32) pushCommand(shared, 0, EV_MIDI, 0x80 | (60 << 8), 3);
        core.process(l, r, 128);
        if ((i & 31) === 0) { drainRecording(shared, rec); drainOut(shared, noop); }
      }
    };
    const noop = () => undefined;
    run(20_000);                                       // warm up: let V8 optimise the loop
    await new Promise((res) => setTimeout(res, 50));
    // Typed-array constructions are counted exactly. GC is process-wide (vitest's own RPC, timers and other
    // work in the worker can collect too), so it is measured up to 3 times: a per-quantum allocation would
    // show in EVERY attempt, as a collection and as heap growth (200,000 quanta x >= 16 bytes >= 3.2 MB).
    const attempts: { gcs: number; heapGrowth: number; constructed: number }[] = [];
    for (let attempt = 0; attempt < 3; attempt++) {
      const gcs: number[] = [];
      const obs = new PerformanceObserver((list) => { for (const e of list.getEntries()) gcs.push(e.startTime); });
      obs.observe({ entryTypes: ['gc'] });
      const heap0 = process.memoryUsage().heapUsed;
      const t0 = performance.now();
      const constructed = countConstructions(() => run(200_000));
      const t1 = performance.now();
      const heap1 = process.memoryUsage().heapUsed;
      await new Promise((res) => setTimeout(res, 100));
      obs.disconnect();
      attempts.push({ gcs: gcs.filter((t) => t >= t0 && t <= t1).length, heapGrowth: heap1 - heap0, constructed });
      if (attempts[attempt]!.gcs === 0 && attempts[attempt]!.heapGrowth < 512 * 1024) break;
    }
    expect(attempts.every((a) => a.constructed === 0)).toBe(true);
    expect(attempts.some((a) => a.gcs === 0 && a.heapGrowth < 512 * 1024), JSON.stringify(attempts)).toBe(true);
    core.process(l, r, 128 * 0 + 128);
    expect(framesRendered(shared)).toBeGreaterThan(219_000 * 128);
    expect(shared.header[H.REC_DROPPED]).toBe(0);
  }, 120_000);
});

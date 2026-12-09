/**
 * The tier abstraction: project-sim against the REAL sibling packages (instruments GraphProcessor, canvas
 * rasterizer, motion flow runtime) and against missing ones; the hardware tier against a fake HardwareIo.
 */
import { describe, expect, it } from 'vitest';
import { analyzeAudio, decodeWav } from './audio.ts';
import { HARDWARE_UNAVAILABLE, HardwareSession, captureFromDevice, getHardwareIo, openHardwareSession, setHardwareIo, tierAvailability } from './device.ts';
import { FakeIo } from './fake-io.ts';
import { demoProject, depsReady } from './test-project.ts';
import { fnv1a32Words } from './emulator.ts';
import { readSmf, smfTimeline } from './midi.ts';
import { litPixels } from './png.ts';
import { SessionRunner, renderOffline, scheduleScript } from './scheduler.ts';
import { ProjectSimSession, adaptProjectSimModules, controlEvent, type SimProject, type TwinSession } from './session.ts';
import { projectSimDeps } from './sim-deps.ts';
import { BINARY_EMU_UNMODELLED, SNAPSHOT_LIMITS, TIER_INFO, TwinUnavailableError } from './tiers.ts';

describe('tier metadata', () => {
  it('labels every tier and lists what binary-emu does not model, with sources', () => {
    expect(Object.keys(TIER_INFO).sort()).toEqual(['binary-emu', 'hardware', 'project-sim', 'source-wasm']);
    for (const t of Object.values(TIER_INFO)) { expect(t.label.length).toBeGreaterThan(3); expect(t.doesNotProve.length).toBeGreaterThan(0); }
    expect(BINARY_EMU_UNMODELLED.map((u) => u.id)).toEqual(expect.arrayContaining(['bluetooth', 'usb', 'midi-out', 'audio-in', 'timing', 'cpu-state']));
    for (const u of BINARY_EMU_UNMODELLED) { expect(u.source).toMatch(/fm1-emu/); expect(u.effect.length).toBeGreaterThan(20); }
    expect(TIER_INFO['project-sim'].doesNotProve.join(' ')).toMatch(/[Bb]inary compatibility/);
    expect(SNAPSHOT_LIMITS.doesNotCapture.join(' ')).toMatch(/RAM/);
  });
});

describe.skipIf(!depsReady)('project-sim with the real instruments / canvas / motion packages', () => {
  const deps = projectSimDeps();

  it('refreshes layouts and selected screens, then resumes flow navigation', () => {
    const p = demoProject();
    const session = new ProjectSimSession(p, deps);
    const initial = fnv1a32Words(session.lcd());
    const edited = structuredClone(p);
    edited.screens.s1!.background = '#ff0000';
    session.updateProject(edited);
    expect(fnv1a32Words(session.lcd())).not.toBe(initial);
    session.previewScreen('s2');
    const second = fnv1a32Words(session.lcd());
    session.previewScreen('s1');
    expect(fnv1a32Words(session.lcd())).not.toBe(second);
    session.input('button.HOME', 'press');
    session.render(1024); session.render(1024);
    expect(fnv1a32Words(session.lcd())).toBe(second);
    session.dispose();
  });

  it('finds all three backends', () => {
    expect(deps.missing).toEqual([]);
    expect(typeof deps.createProcessor).toBe('function');
    expect(typeof deps.renderScreen).toBe('function');
    expect(typeof deps.createFlow).toBe('function');
    expect(typeof deps.compilePlan).toBe('function');
  });

  it('plays the project instrument from a panel key and from MIDI, deterministically', () => {
    const render = (): { l: Float32Array; r: Float32Array } => {
      const s = new ProjectSimSession(demoProject() as unknown as SimProject, deps);
      const runner = new SessionRunner(s);
      scheduleScript(runner, [{ atMs: 10, control: 'key.07', action: 'press' }, { atMs: 300, control: 'key.07', action: 'release' }, { atMs: 400, midi: [0x90, 72, 110] }, { atMs: 700, midi: [0x80, 72, 0] }]);
      return renderOffline(runner, 44100);
    };
    const a = render(), b = render();
    expect(Array.from(a.l)).toEqual(Array.from(b.l));
    const head = analyzeAudio(a.l.subarray(0, 441), a.r.subarray(0, 441), 44100);
    expect(head.silent).toBe(true);                                   // nothing before the key at 10 ms
    const first = analyzeAudio(a.l.subarray(441, 13230), a.r.subarray(441, 13230), 44100);
    expect(first.rms).toBeGreaterThan(0.005);
    const second = analyzeAudio(a.l.subarray(17640, 30870), a.r.subarray(17640, 30870), 44100);
    expect(second.rms).toBeGreaterThan(0.005);
    expect(second.spectrumPeakHz).not.toBeNull();
  });

  it('draws the start screen and follows the flow when a control is pressed', () => {
    const s = new ProjectSimSession(demoProject() as unknown as SimProject, deps);
    const runner = new SessionRunner(s);
    runner.run(4410);
    const rev0 = s.lcdRevision();
    expect(rev0).toBeGreaterThan(0);
    const home = fnv1a32Words(s.lcd());
    expect(litPixels(s.lcd())).toBeGreaterThan(50);
    // an unmapped button changes nothing
    s.input('button.FX', 'press'); s.input('button.FX', 'release');
    runner.run(4410);
    expect(fnv1a32Words(s.lcd())).toBe(home);
    s.input('button.HOME', 'press'); s.input('button.HOME', 'release');
    runner.run(44100);
    expect(fnv1a32Words(s.lcd())).not.toBe(home);
    expect(litPixels(s.lcd())).toBeGreaterThan(40000);                // the second screen has a non-black background
    expect(s.lcdRevision()).toBeGreaterThan(rev0);
    // reset goes back to the start screen
    s.reset();
    runner.run(4410);
    expect(fnv1a32Words(s.lcd())).toBe(home);
  });

  it('is labelled project-sim, refuses snapshots, and the MASTER pot scales the output', () => {
    const s = new ProjectSimSession(demoProject() as unknown as SimProject, deps);
    expect(s.tier).toBe('project-sim');
    expect(s.status()).toMatchObject({ tier: 'project-sim', flashRevision: null, emulatedMs: null, notes: [] });
    expect(() => s.snapshot()).toThrow(TwinUnavailableError);
    expect(() => s.snapshot()).toThrow(/no flash/);
    const runner = new SessionRunner(s);
    s.midi([0x90, 60, 100]);
    s.input('pot.MASTER', 'set', 1);
    const full = analyzeAudio(renderOffline(runner, 8820).l, null, 44100).rms;
    s.reset();
    s.midi([0x90, 60, 100]);
    s.input('pot.MASTER', 'set', 0.25);
    const quarter = analyzeAudio(renderOffline(runner, 8820).l, null, 44100).rms;
    expect(quarter / full).toBeCloseTo(0.25, 1);
  });

  it('the audio-only variant (as booted inside the worklet) never rasterizes', () => {
    const project = demoProject() as unknown as SimProject;
    const processor = deps.createProcessor!(project, 'g1', 44100);
    const s = new ProjectSimSession(project, { createProcessor: () => processor, missing: ['display: on the UI thread'] }, { graphId: 'g1' });
    s.midi([0x90, 60, 100]);
    const block = s.render(128);
    expect(block.real).toBe(128);
    for (let i = 0; i < 50; i++) s.render(128);
    expect(s.lcdRevision()).toBe(0);
    expect(litPixels(s.lcd())).toBe(0);
    expect(s.status().notes).toEqual(['display: on the UI thread']);
  });

  it('reports a graph that does not compile instead of playing silence', () => {
    const p = demoProject() as unknown as SimProject & { graphs: Record<string, { nodes: unknown[]; edges: unknown[] }> };
    p.graphs.g1!.nodes = [{ id: 'x', type: 'no.such.kernel', params: {}, pos: { x: 0, y: 0 } }];
    p.graphs.g1!.edges = [];
    expect(() => new ProjectSimSession(p, deps)).toThrow(/does not compile|no plan/);
  });
});

describe('project-sim with missing backends', () => {
  it('lists what is missing and refuses to open with nothing to simulate', () => {
    const none = adaptProjectSimModules({ instruments: {}, canvas: null, motion: undefined });
    expect(none.missing).toHaveLength(3);
    expect(none.missing.join(' ')).toMatch(/instruments.*canvas.*motion/s);
    expect(() => new ProjectSimSession({}, none)).toThrow(TwinUnavailableError);
    expect(tierAvailability({ wasm: true, projectSim: none, hardwareIo: null })).toEqual([
      expect.objectContaining({ tier: 'project-sim', available: false }),
      expect.objectContaining({ tier: 'binary-emu', available: true, reason: null }),
      expect.objectContaining({ tier: 'hardware', available: false, reason: expect.stringContaining(HARDWARE_UNAVAILABLE) }),
    ]);
  });
  it('runs display-only when only the canvas backend exists, and says audio is missing', () => {
    const calls: string[] = [];
    const deps = adaptProjectSimModules({
      canvas: { compileScreen: (_p: unknown, id: string) => { calls.push(id); return { width: 240, height: 240 }; }, rasterize: (_dl: unknown, t: { data: Uint16Array }) => { t.data.fill(0x07e0); } },
    });
    const s = new ProjectSimSession({ screens: { a: {} }, screenOrder: ['a'] }, deps);
    expect(s.render(128).real).toBe(0);
    expect(litPixels(s.lcd())).toBe(240 * 240);
    expect(calls).toEqual(['a']);
    expect(s.status().notes.join(' ')).toMatch(/audio: .*instruments/);
    // unchanged state is not redrawn
    s.render(128); s.lcd();
    expect(calls).toEqual(['a']);
  });
  it('validates control actions the same way for every tier', () => {
    const s = { controls: [{ id: 'button.HOME', kind: 'button', label: 'HOME', coreId: 8 }, { id: 'encoder.0', kind: 'encoder', label: 'SELECT', coreId: 0 }, { id: 'pot.MASTER', kind: 'pot', label: 'MASTER', coreId: 4 }] } as unknown as Pick<TwinSession, 'controls'>;
    expect(controlEvent(s, 'button.HOME', 'press')).toEqual({ kind: 1, a: 0, b: 1 });
    expect(controlEvent(s, 'encoder.0', 'turn', -3)).toEqual({ kind: 2, a: 1, b: -3 });
    expect(controlEvent(s, 'pot.MASTER', 'set', 2)).toEqual({ kind: 3, a: 2, b: 1023 });
    expect(() => controlEvent(s, 'pot.MASTER', 'press')).toThrow(/cannot be pressed/);
    expect(() => controlEvent(s, 'button.HOME', 'set', 1)).toThrow(/cannot be set/);
  });
});

// ---------------------------------------------------------------------------------------------
// hardware tier
// ---------------------------------------------------------------------------------------------

describe('hardware tier (injected HardwareIo)', () => {
  it('is unavailable, with the reason, when no HardwareIo is installed', async () => {
    expect(getHardwareIo()).toBeNull();
    await expect(openHardwareSession()).rejects.toThrow(HARDWARE_UNAVAILABLE);
    await expect(openHardwareSession(null)).rejects.toMatchObject({ code: 'no_device_bridge', tier: 'hardware' });
    expect(tierAvailability({ wasm: false }).find((t) => t.tier === 'hardware')).toMatchObject({ available: false });
  });

  it('opens through an installed HardwareIo, and reports why a device cannot be opened', async () => {
    const io = new FakeIo();
    setHardwareIo(io);
    try {
      expect(tierAvailability({ wasm: false }).find((t) => t.tier === 'hardware')).toMatchObject({ available: true });
      const s = await openHardwareSession(undefined, { audioInputId: 'a1', midiInId: 'mi', midiOutId: 'mo' });
      expect(io.opened).toEqual({ audioInputId: 'a1', midiInId: 'mi', midiOutId: 'mo' });
      expect(s.tier).toBe('hardware');
      expect(s.sampleRate).toBe(48000);
      expect(s.capabilities).toEqual({ midiOut: true, snapshots: false, leds: false, lcd: false, panelControls: false });
      s.dispose();
      expect(io.closed).toBe(1);
      await expect(openHardwareSession(io, { audioInputId: 'missing' })).rejects.toMatchObject({ code: 'device_not_found', message: expect.stringContaining('could not be opened') });
    } finally { setHardwareIo(null); }
  });

  it('sends the MIDI of a script to the device, meters and records its audio, and counts undeliverable control events', async () => {
    const io = new FakeIo();
    const s = await openHardwareSession(io);
    const out: number[][] = [];
    s.onMidiOut = (st, d1, d2, len) => out.push([st, d1, d2].slice(0, len));
    const r = await captureFromDevice(s, [
      { atMs: 0, midi: [0x90, 60, 100] }, { atMs: 20, midi: [0x80, 60, 0] }, { atMs: 30, control: 'button.HOME' }, { atMs: 40, midi: [0x90, 64, 90] },
    ], 120);
    expect(io.sent).toEqual([[0x90, 60, 100], [0x80, 60, 0], [0x90, 64, 90]]);
    expect(r.sent).toBe(3);
    expect(r.undeliverable).toBe(1);
    expect(r.frames).toBe(960);
    expect(r.sampleRate).toBe(48000);
    expect(r.analysis.peak).toBeGreaterThan(0.4);
    const wav = decodeWav(r.wav);
    expect(wav.sampleRate).toBe(48000);
    expect(wav.channels[0]).toHaveLength(960);
    // the .mid holds what was sent and what the device answered
    const tl = smfTimeline(readSmf(r.smf));
    expect(tl.events.map((e) => e.bytes[0])).toEqual([0x90, 0x90, 0x80, 0x80, 0x90, 0x90]);
    expect(out).toEqual([[0x90, 60, 100], [0x80, 60, 0], [0x90, 64, 90]]);
    expect(s.meterL.peakHold).toBeGreaterThan(0.3);
    const scope = new Float32Array(256);
    s.readScope(scope);
    expect(scope.every((v) => v === 0)).toBe(true);                    // L and R of the fake are opposite: mono mix is 0
    expect(r.status.notes.join(' ')).toMatch(/1 control event/);
    s.dispose();
  });

  it('feeds captured device audio to render() and counts underruns when the device has not delivered', async () => {
    const io = new FakeIo();
    const s: HardwareSession = await openHardwareSession(io);
    expect(s.render(128).real).toBe(0);
    expect(s.underruns()).toBe(1);
    io.emit(300, 0.25);
    expect(s.available()).toBe(300);
    const a = s.render(128);
    expect(a.real).toBe(128);
    expect(a.l[1]).toBeCloseTo(0.25 * Math.sin(0.2), 6);
    expect(a.r[1]).toBeCloseTo(-0.25 * Math.sin(0.2), 6);
    expect(s.render(256).real).toBe(172);
    expect(() => s.snapshot()).toThrow(/bridge package/);
    expect(() => s.reset()).toThrow(TwinUnavailableError);
    expect(litPixels(s.lcd())).toBe(0);
    s.dispose();
    s.midi([0x90, 1, 1]);
    expect(io.sent).toHaveLength(0);
  });
});

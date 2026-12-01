/**
 * twin.* tools through a real ToolRegistry with a fake HostServices, running the real worker_threads
 * worker (from source, through dev-loader.mjs). Also produces the measured evidence files:
 *   system/tests/results/twin-compat-sample.json (+ screenshots/twin-compat-*.png)
 *   system/tests/results/twin-bench.json
 * Cases that need the emulator core or a firmware package SKIP with the reason when it is absent.
 */
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ProjectStore } from '@fm1box/project-model';
import { ToolRegistry, defineTool, fail, type HostServices, type ToolResult } from '@fm1box/tools';
import { decodeWav } from './audio.ts';
import { FakeIo } from './fake-io.ts';
import { readSmf } from './midi.ts';
import { registerTwinTools, type TwinService } from './node.ts';
import { decodePngRgb } from './png.ts';
import { RESULTS_DIR, SAMPLES, WASM_PATH, hasWasm, loadSample, skipReason } from './test-helpers.ts';
import { demoProject, depsReady } from './test-project.ts';

const sha256 = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex');
const tmp = mkdtempSync(join(tmpdir(), 'fm1box-twin-'));
const projectDir = join(tmp, 'project');
const libraryRoot = join(tmp, 'library');
const present = SAMPLES.filter((s) => s.path && hasWasm);
const allPresent = present.length === SAMPLES.length;
const why = (id: string): string => { const r = skipReason(id); return r ? ` [SKIPPED: ${r}]` : ''; };

interface World { registry: ToolRegistry; service: TwinService; rendererCalls: { service: string; payload: unknown }[]; renderer: Map<string, (payload: unknown) => unknown>; store: ProjectStore | null }
let w: World;
const lib: { id: string; name: string; packages: { version: string; sha256: string; size: number; present: boolean }[] }[] = [];

function makeWorld(opts: { hardwareIo?: FakeIo | null; project?: boolean } = {}): World {
  const world: World = { registry: new ToolRegistry(), service: null as unknown as TwinService, rendererCalls: [], renderer: new Map(), store: opts.project === false ? null : new ProjectStore(demoProject()) };
  const host: HostServices = {
    getStore: () => world.store,
    requireStore: () => world.store ?? fail('no_project', 'No project is open.'),
    requireProject: () => (world.store ?? fail('no_project', 'No project is open.')).project,
    requireProjectDir: () => (world.store ? projectDir : fail('no_project', 'No project is open.')),
    resolveInProject: (rel) => {
      const abs = resolve(projectDir, rel);
      if (abs !== projectDir && !abs.startsWith(projectDir + sep)) fail('path_outside_project', `Path escapes the project: ${rel}`);
      return abs;
    },
    apply: () => { throw new Error('not used'); },
    userDataDir: join(tmp, 'userdata'),
    cacheDir: (name) => { const d = join(tmp, 'cache', name); mkdirSync(d, { recursive: true }); return d; },
    resourcesDir: join(tmp, 'no-resources'),
    fetch: async () => { throw new Error('no network in tests'); },
    isOffline: () => true,
    callRenderer: async <T,>(service: string, payload?: unknown) => {
      world.rendererCalls.push({ service, payload });
      const h = world.renderer.get(service);
      if (!h) return fail('renderer_service_unavailable', `Renderer service "${service}" is not registered`);
      return h(payload) as T;
    },
    emit: () => undefined,
    log: () => undefined,
  };
  world.registry.register(defineTool({
    name: 'hub.library', family: 'hub', version: '1.0.0', readOnly: true, permissions: [], description: 'fake library', input: z.object({}),
    handler: () => ({ items: lib, root: libraryRoot }),
  }));
  world.service = registerTwinTools(world.registry, host, { wasmPath: WASM_PATH, hardwareIo: opts.hardwareIo });
  return world;
}

async function call<T = Record<string, unknown>>(name: string, input: unknown = {}, world: World = w): Promise<T> {
  const r = (await world.registry.invoke<T>(name, input, { source: 'agent' })) as ToolResult<T>;
  if (!r.ok) throw Object.assign(new Error(`${name}: ${r.error.code}: ${r.error.message}`), { code: r.error.code, hint: r.error.hint });
  return r.data;
}
async function callError(name: string, input: unknown = {}, world: World = w): Promise<{ code: string; message: string; hint?: string }> {
  const r = await world.registry.invoke(name, input, { source: 'agent' });
  if (r.ok) throw new Error(`${name} unexpectedly succeeded`);
  return r.error;
}

beforeAll(() => {
  mkdirSync(join(projectDir, 'build'), { recursive: true });
  mkdirSync(join(libraryRoot, 'blobs'), { recursive: true });
  for (const s of present) {
    const bytes = loadSample(s.id);
    const hash = sha256(bytes);
    copyFileSync(s.path!, join(libraryRoot, 'blobs', hash));
    lib.push({ id: `test:${s.id}`, name: s.label, packages: [{ version: '1', sha256: hash, size: bytes.length, present: true }] });
  }
  lib.push({ id: 'test:not-downloaded', name: 'Catalogue only', packages: [{ version: '9', sha256: '0'.repeat(64), size: 1, present: false }] });
  w = makeWorld();
});
afterAll(async () => {
  await w.service.dispose();
  rmSync(tmp, { recursive: true, force: true });
});

describe('registerTwinTools', () => {
  it('registers the twin.* family with schemas and permissions', () => {
    const tools = w.registry.list({ family: 'twin' });
    expect(tools.map((t) => t.name)).toEqual([
      'twin.audition', 'twin.bench', 'twin.capture.compare', 'twin.capture.devices', 'twin.capture.start', 'twin.capture.status', 'twin.capture.stop',
      'twin.close', 'twin.compat', 'twin.compatBatch', 'twin.core.read', 'twin.file.read', 'twin.file.write',
      'twin.hardware.capture', 'twin.hardware.devices', 'twin.input', 'twin.live.input', 'twin.live.screenshot', 'twin.live.start', 'twin.live.status', 'twin.live.stop',
      'twin.liveValues', 'twin.midi.devices', 'twin.open', 'twin.package.read', 'twin.renderAudio', 'twin.screenshot', 'twin.snapshot.list', 'twin.snapshot.restore', 'twin.snapshot.save',
      'twin.sources', 'twin.status',
    ]);
    expect(tools.every((t) => t.origin === 'twin' && t.description.length > 20)).toBe(true);
    expect(tools.find((t) => t.name === 'twin.hardware.capture')!.permissions).toContain('device.write');
    expect(tools.find((t) => t.name === 'twin.status')!.readOnly).toBe(true);
  });

  it.skipIf(!hasWasm)('reports sources, tiers and the emulator provenance', async () => {
    const src = await call<{ project: { name: string; graphs: number }; library: { id: string }[]; tiers: { tier: string; available: boolean; reason: string | null }[]; emulatorCore: { license: string; commit: string } }>('twin.sources');
    expect(src.project).toMatchObject({ name: 'Twin demo', graphs: 1, screens: 2, buildPackages: [] });
    expect(src.library.map((l) => l.id)).toEqual(present.map((s) => `test:${s.id}`));
    expect(src.tiers.map((t) => [t.tier, t.available])).toEqual([['project-sim', true], ['binary-emu', true], ['hardware', false]]);
    expect(src.tiers[2]!.reason).toMatch(/unavailable: no device bridge/);
    expect(src.emulatorCore).toMatchObject({ license: 'MIT', upstream: 'https://github.com/joakimeriksson/fm1-emu' });
    const core = await call<{ available: boolean; sha256: string; provenance: { sha256: string } }>('twin.core.read');
    expect(core.sha256).toBe(core.provenance.sha256);          // the shipped binary is the one its provenance file describes
  });
});

describe.skipIf(!!skipReason('dinghy-0.6.1'))(`headless binary-emu session${why('dinghy-0.6.1')}`, () => {
  let sessionId = '';

  it('twin.open boots a library firmware and returns the tier and its unmodelled peripherals', async () => {
    const r = await call<{ sessionId: string; tier: string; unmodelled: { id: string; peripheral: string; effect: string }[]; doesNotProve: string[]; source: { kind: string; sha256: string }; status: { halted: boolean; audioStarted: boolean; emulatedMs: number }; lcd: { litPixels: number } }>('twin.open', { firmwareId: 'test:dinghy-0.6.1' });
    sessionId = r.sessionId;
    expect(r.tier).toBe('binary-emu');
    expect(r.unmodelled.map((u) => u.id)).toEqual(expect.arrayContaining(['bluetooth', 'usb', 'midi-out', 'audio-in']));
    expect(r.doesNotProve.join(' ')).toMatch(/physical FM-1/);
    expect(r.source).toMatchObject({ kind: 'library', firmwareId: 'test:dinghy-0.6.1', sha256: sha256(loadSample('dinghy-0.6.1')) });
    expect(r.status).toMatchObject({ halted: false, audioStarted: true, mhz: 100 });
    expect(r.status.emulatedMs).toBeGreaterThan(2000);
    expect(r.lcd.litPixels).toBeGreaterThan(1000);
    const st = await call<{ sessions: { sessionId: string }[]; tiers: { tier: string; available: boolean }[] }>('twin.status');
    expect(st.sessions.map((s) => s.sessionId)).toContain(sessionId);
    expect(st.tiers.find((t) => t.tier === 'binary-emu')!.available).toBe(true);
  }, 60_000);

  it('twin.input runs a timed control script and reports the LCD change; twin.status shows it', async () => {
    const idle = await call<{ lcdChanged: boolean; lcd: { fnv: string } }>('twin.input', { sessionId, script: [], settleMs: 300 });
    expect(idle.lcdChanged).toBe(false);
    const r = await call<{ events: number; ranMs: number; lcdChanged: boolean; lcd: { fnv: string } }>('twin.input', { sessionId, script: [{ atMs: 0, control: 'button.GLO', action: 'tap', holdMs: 120 }], settleMs: 400 });
    expect(r).toMatchObject({ events: 1, lcdChanged: true });
    expect(r.ranMs).toBeCloseTo(520, -1);
    expect(r.lcd.fnv).not.toBe(idle.lcd.fnv);
    const st = await call<{ tier: string; lcd: { fnv: string }; status: { timeMs: number } }>('twin.status', { sessionId });
    expect(st).toMatchObject({ tier: 'binary-emu', tierLabel: 'Binary emulation (fm1-emu)' });
    expect(st.lcd.fnv).toBe(r.lcd.fnv);
    expect(st.status.timeMs).toBeGreaterThan(3300);
    expect(await callError('twin.input', { sessionId, script: [{ atMs: 0, control: 'button.NOPE' }] })).toMatchObject({ code: 'unknown_control' });
    expect(await callError('twin.input', { sessionId: 'twin-999', script: [] })).toMatchObject({ code: 'no_session' });
    expect((await callError('twin.input', { sessionId, script: [{ atMs: -5, control: 'button.HOME' }] })).code).toBe('invalid_input');
  }, 60_000);

  it('twin.screenshot writes a PNG into the project reports folder with its sha256 and lit-pixel count', async () => {
    const r = await call<{ path: string; sha256: string; width: number; height: number; litPixels: number; tier: string }>('twin.screenshot', { sessionId, scale: 2 });
    expect(r.path.startsWith(join(projectDir, 'reports', 'twin', 'screenshots'))).toBe(true);
    const png = new Uint8Array(readFileSync(r.path));
    expect(sha256(png)).toBe(r.sha256);
    const img = decodePngRgb(png);
    expect([img.width, img.height, r.width, r.height]).toEqual([480, 480, 480, 480]);
    let lit = 0;
    for (let i = 0; i < img.rgb.length; i += 3) if (img.rgb[i] || img.rgb[i + 1] || img.rgb[i + 2]) lit++;
    expect(lit).toBe(r.litPixels * 4);                           // nearest-neighbour 2x: every LCD pixel is 4 PNG pixels
    expect(r.tier).toBe('binary-emu');
    expect(await callError('twin.screenshot', { sessionId, path: '../outside.png' })).toMatchObject({ code: 'path_outside_project' });
  }, 60_000);

  it('twin.renderAudio renders an event script to a WAV with analysis numbers', async () => {
    const r = await call<{ path: string; sha256: string; sampleRate: number; analysis: { peak: number; rms: number; clipping: boolean; spectrumPeakHz: number; seconds: number }; firmwareAudioFrames: number }>('twin.renderAudio', {
      sessionId, durationMs: 1000, script: [{ atMs: 100, midi: [0x90, 69, 100] }, { atMs: 800, midi: [0x80, 69, 0] }], path: 'reports/a440.wav',
    });
    expect(r.path).toBe(join(projectDir, 'reports', 'a440.wav'));
    const wav = decodeWav(new Uint8Array(readFileSync(r.path)));
    expect(wav.sampleRate).toBe(44100);
    expect(wav.channels[0]).toHaveLength(44100);
    expect(r.firmwareAudioFrames).toBe(44100);
    expect(r.analysis.seconds).toBe(1);
    expect(r.analysis.rms).toBeGreaterThan(0.01);
    expect(r.analysis.clipping).toBe(false);
    expect(Math.abs(r.analysis.spectrumPeakHz - 440)).toBeLessThan(3);    // MIDI note 69
    // silence before the note-on at 100 ms: events are applied on the session clock
    expect(wav.channels[0]!.subarray(0, 4000).every((v) => v === 0)).toBe(true);
  }, 60_000);

  it('twin.renderAudio from a fresh boot is deterministic: two renders give the same file hash', async () => {
    const input = { firmwareId: 'test:dinghy-0.6.1', durationMs: 600, script: [{ atMs: 50, control: 'key.07', action: 'press' }, { atMs: 400, control: 'key.07', action: 'release' }] };
    const a = await call<{ sha256: string; analysis: { rms: number }; sessionId: null }>('twin.renderAudio', input);
    const b = await call<{ sha256: string }>('twin.renderAudio', input);
    expect(a.sha256).toBe(b.sha256);
    expect(a.analysis.rms).toBeGreaterThan(0.005);
    expect(a.sessionId).toBeNull();
    const st = await call<{ sessions: unknown[] }>('twin.status');
    expect(st.sessions).toHaveLength(1);                         // the temporary sessions were closed
  }, 120_000);

  it('twin.snapshot.save / list / restore round-trips the flash and documents what a snapshot is not', async () => {
    const saved = await call<{ name: string; path: string; flashFnv: string; doesNotCapture: string[] }>('twin.snapshot.save', { sessionId, name: 'after glo' });
    expect(saved.name).toBe('after-glo');
    expect(saved.path).toBe(join(projectDir, '.fm1box', 'twin', 'snapshots', 'after-glo.fm1snap'));
    expect(saved.doesNotCapture.join(' ')).toMatch(/RAM contents and CPU registers/);
    const list = await call<{ snapshots: { name: string; firmware: string; packageSha256: string }[] }>('twin.snapshot.list');
    expect(list.snapshots).toEqual([expect.objectContaining({ name: 'after-glo', firmware: 'Dinghy 0.6.1 1', packageSha256: sha256(loadSample('dinghy-0.6.1')) })]);
    const restored = await call<{ restored: boolean; status: { halted: boolean; timeMs: number }; lcd: { litPixels: number } }>('twin.snapshot.restore', { sessionId, name: 'after-glo', bootMs: 1500 });
    expect(restored).toMatchObject({ restored: true, status: { halted: false } });
    expect(restored.lcd.litPixels).toBeGreaterThan(1000);
    const again = await call<{ flashFnv: string }>('twin.snapshot.save', { sessionId, name: 'again' });
    expect(again.flashFnv).toBe(saved.flashFnv);
    expect(await callError('twin.snapshot.restore', { sessionId, name: 'nope' })).toMatchObject({ code: 'not_found' });
    // a snapshot of this firmware cannot be restored into another one
    if (!skipReason('felucca-1.8.4')) {
      const other = await call<{ sessionId: string }>('twin.open', { firmwareId: 'test:felucca-1.8.4', bootMs: 200 });
      expect(await callError('twin.snapshot.restore', { sessionId: other.sessionId, name: 'after-glo' })).toMatchObject({ code: 'snapshot_mismatch' });
      await call('twin.close', { sessionId: other.sessionId });
    }
  }, 120_000);

  it('twin.open reports bad sources with actionable errors; twin.close closes', async () => {
    expect(await callError('twin.open', { firmwareId: 'test:nope' })).toMatchObject({ code: 'not_found' });
    expect((await callError('twin.open', { firmwareId: 'test:not-downloaded' })).hint).toMatch(/hub\.download/);
    expect(await callError('twin.open', {})).toMatchObject({ code: 'invalid_input' });
    expect(await callError('twin.open', { source: 'project-build' })).toMatchObject({ code: 'no_build' });
    const bogus = join(projectDir, 'build', 'bogus.fwsc');
    writeFileSync(bogus, new Uint8Array(8192));
    expect(await callError('twin.open', { source: 'project-build' })).toMatchObject({ code: 'not_a_package' });
    rmSync(bogus);
    expect((await callError('twin.open', { tier: 'hardware' })).message).toMatch(/unavailable: no device bridge/);
    // a project build output: the same .fwsc placed under build/
    copyFileSync(SAMPLES.find((s) => s.id === 'dinghy-0.6.1')!.path!, join(projectDir, 'build', 'out.fwsc'));
    const built = await call<{ sessionId: string; source: { kind: string; label: string } }>('twin.open', { source: 'project-build', bootMs: 300, mhz: 60, jit: false });
    expect(built.source).toMatchObject({ kind: 'project-build', label: 'project build out.fwsc' });
    const closed = await call<{ closed: string[]; open: string[] }>('twin.close', { all: true });
    expect(closed.closed).toEqual(expect.arrayContaining([sessionId, built.sessionId]));
    expect(closed.open).toEqual([]);
    expect(await callError('twin.status', { sessionId })).toMatchObject({ code: 'no_session' });
  }, 120_000);

  it('twin.package.read / twin.file.write / twin.file.read move bytes for the sandboxed window', async () => {
    const pkg = await call<{ dataBase64: string; sha256: string; bytes: number }>('twin.package.read', { firmwareId: 'test:dinghy-0.6.1' });
    expect(sha256(new Uint8Array(Buffer.from(pkg.dataBase64, 'base64')))).toBe(pkg.sha256);
    const part1 = Buffer.from([0x4d, 0x54, 0x68, 0x64]).toString('base64'), part2 = Buffer.from([1, 2, 3]).toString('base64');
    const first = await call<{ path: string; bytes: number }>('twin.file.write', { kind: 'mid', name: 'take 1.mid', dataBase64: part1 });
    expect(first.path).toBe(join(projectDir, 'reports', 'twin', 'midi', 'take-1.mid'));
    const second = await call<{ bytes: number; sha256: string }>('twin.file.write', { kind: 'mid', name: 'take 1', dataBase64: part2, append: true });
    expect(second.bytes).toBe(7);
    expect(second.sha256).toBe(sha256(Uint8Array.of(0x4d, 0x54, 0x68, 0x64, 1, 2, 3)));
    const back = await call<{ dataBase64: string }>('twin.file.read', { path: 'reports/twin/midi/take-1.mid' });
    expect(Array.from(Buffer.from(back.dataBase64, 'base64'))).toEqual([0x4d, 0x54, 0x68, 0x64, 1, 2, 3]);
    expect(await callError('twin.file.write', { kind: 'wav', path: 'reports/x.txt', dataBase64: part1 })).toMatchObject({ code: 'invalid_input' });
    expect(await callError('twin.file.write', { kind: 'wav', path: '../../x.wav', dataBase64: part1 })).toMatchObject({ code: 'path_outside_project' });
    expect(await callError('twin.file.read', { path: 'reports/a440.wav' })).toMatchObject({ code: 'invalid_input' });
  }, 60_000);
});

describe.skipIf(!hasWasm || !depsReady)('project-sim tier and audition', () => {
  it('twin.open source "project-sim" simulates the open project in the worker and says what that does not prove', async () => {
    const r = await call<{ sessionId: string; tier: string; tierLabel: string; doesNotProve: string[]; unmodelled: { id: string }[]; lcd: { litPixels: number }; status: { notes: string[] } }>('twin.open', { source: 'project-sim' });
    expect(r).toMatchObject({ tier: 'project-sim', tierLabel: 'Project simulation' });
    expect(r.doesNotProve.join(' ')).toMatch(/Binary compatibility/);
    expect(r.unmodelled.map((u) => u.id)).toContain('target-cpu');
    expect(r.status.notes).toEqual([]);
    expect(r.lcd.litPixels).toBeGreaterThan(50);
    const nav = await call<{ lcdChanged: boolean }>('twin.input', { sessionId: r.sessionId, script: [{ atMs: 0, control: 'button.HOME' }], settleMs: 500 });
    expect(nav.lcdChanged).toBe(true);
    const audio = await call<{ analysis: { rms: number }; tier: string }>('twin.renderAudio', { sessionId: r.sessionId, durationMs: 400, script: [{ atMs: 0, control: 'key.07', action: 'press' }] });
    expect(audio.tier).toBe('project-sim');
    expect(audio.analysis.rms).toBeGreaterThan(0.005);
    expect(await callError('twin.snapshot.save', { sessionId: r.sessionId, name: 'x' })).toMatchObject({ code: 'snapshots_unavailable' });
    await call('twin.close', { sessionId: r.sessionId });
  }, 60_000);

  it('twin.audition offline renders a note of a project instrument; live goes to the window', async () => {
    const off = await call<{ mode: string; tier: string; path: string; analysis: { rms: number; seconds: number; spectrumPeakHz: number } }>('twin.audition', { instrumentId: 'ins1', note: 69, ms: 300, tailMs: 200, mode: 'offline' });
    expect(off).toMatchObject({ mode: 'offline', tier: 'project-sim' });
    expect(off.analysis.seconds).toBe(0.5);
    expect(off.analysis.rms).toBeGreaterThan(0.005);
    expect(existsSync(off.path)).toBe(true);
    // live: no window in this test -> the tool fails loudly instead of pretending
    expect(await callError('twin.audition', { instrumentId: 'ins1' })).toMatchObject({ code: 'renderer_service_unavailable' });
    w.renderer.set('twin.audition', (p) => ({ played: true, echo: p }));
    const live = await call<{ mode: string; played: boolean; echo: { note: number; ms: number } }>('twin.audition', { instrumentId: 'ins1', note: 64, ms: 250 });
    expect(live).toMatchObject({ mode: 'live', tier: 'project-sim', played: true, echo: { instrumentId: 'ins1', note: 64, velocity: 100, ms: 250 } });
    w.renderer.delete('twin.audition');
  }, 60_000);

  it('without a project the project tiers fail with no_project', async () => {
    const bare = makeWorld({ project: false });
    try {
      expect(await callError('twin.open', { source: 'project-sim' }, bare)).toMatchObject({ code: 'no_project' });
      expect(await callError('twin.audition', { mode: 'offline' }, bare)).toMatchObject({ code: 'no_project' });
      const src = await call<{ project: null; tiers: { tier: string; available: boolean }[] }>('twin.sources', {}, bare);
      expect(src.project).toBeNull();
      expect(src.tiers[0]).toMatchObject({ tier: 'project-sim', available: false, reason: 'no project is open' });
    } finally { await bare.service.dispose(); }
  });
});

describe('live and hardware tools', () => {
  it('forward to renderer services and surface their absence', async () => {
    expect(await callError('twin.live.status')).toMatchObject({ code: 'renderer_service_unavailable' });
    w.renderer.set('twin.live.status', () => ({ running: false }));
    w.renderer.set('twin.midi.devices', () => ({ inputs: [{ id: 'i1', name: 'loopMIDI Port' }], outputs: [] }));
    w.renderer.set('twin.live.start', (p) => ({ started: true, input: p }));
    w.renderer.set('twin.live.stop', () => ({ stopped: true }));
    w.renderer.set('twin.live.input', (p) => ({ events: (p as { script: unknown[] }).script.length }));
    w.renderer.set('twin.live.screenshot', () => ({ pngBase64: Buffer.from([1, 2, 3]).toString('base64'), litPixels: 42, tier: 'binary-emu', source: 'x', lcdRevision: 5 }));
    expect(await call('twin.live.status')).toEqual({ running: false });
    expect(await call('twin.midi.devices')).toMatchObject({ inputs: [{ name: 'loopMIDI Port' }] });
    expect(await call('twin.live.start', { firmwareId: 'hub:x', mhz: 80 })).toMatchObject({ started: true, input: { firmwareId: 'hub:x', mhz: 80 } });
    expect(await call('twin.live.input', { script: [{ atMs: 0, midi: [144, 60, 100] }] })).toEqual({ events: 1 });
    expect(await call('twin.live.stop')).toEqual({ stopped: true });
    const shot = await call<{ path: string; sha256: string; litPixels: number }>('twin.live.screenshot', {});
    expect(Array.from(readFileSync(shot.path))).toEqual([1, 2, 3]);
    expect(shot).toMatchObject({ litPixels: 42, sha256: sha256(Uint8Array.of(1, 2, 3)) });
    expect(w.registry.list({ family: 'twin' }).find((t) => t.name === 'twin.liveValues')!.readOnly).toBe(true);
    w.renderer.set('twin.liveValues', (p) => ({ seq: 3, values: { midi: { 'cc:74': 64 }, param: {} }, input: p }));
    expect(await call('twin.liveValues', { channel: 2 })).toMatchObject({ seq: 3, values: { midi: { 'cc:74': 64 } }, input: { channel: 2 } });
    w.renderer.clear();
  });

  it('hardware tools report "unavailable: no device bridge" without a HardwareIo', async () => {
    const d = await call<{ available: boolean; reason: string; devices: unknown[] }>('twin.hardware.devices');
    expect(d).toMatchObject({ available: false, devices: [] });
    expect(d.reason).toMatch(/unavailable: no device bridge/);
    expect(await callError('twin.hardware.capture', { durationMs: 100 })).toMatchObject({ code: 'renderer_service_unavailable' });
  });

  it('with an injected HardwareIo: lists devices, sends the script and records WAV + MIDI', async () => {
    const io = new FakeIo();
    const hw = makeWorld({ hardwareIo: io });
    try {
      const d = await call<{ available: boolean; via: string; devices: { id: string; isFm1: boolean }[] }>('twin.hardware.devices', {}, hw);
      expect(d).toMatchObject({ available: true, via: 'main' });
      expect(d.devices.filter((x) => x.isFm1)).toHaveLength(3);
      const r = await call<{ tier: string; wav: { path: string; sha256: string }; midi: { path: string }; sent: number; undeliverable: number; frames: number; analysis: { peak: number } }>('twin.hardware.capture', {
        audioInputId: 'a1', midiOutId: 'mo', durationMs: 150, name: 'probe', script: [{ atMs: 0, midi: [0x90, 60, 100] }, { atMs: 50, control: 'button.PLAY' }, { atMs: 60, midi: [0x80, 60, 0] }],
      }, hw);
      expect(r).toMatchObject({ tier: 'hardware', sent: 2, undeliverable: 1, frames: 480 });
      expect(io.opened).toEqual({ audioInputId: 'a1', midiInId: undefined, midiOutId: 'mo' });
      expect(io.closed).toBe(1);
      expect(r.wav.path).toBe(join(projectDir, 'reports', 'twin', 'device', 'probe.wav'));
      expect(decodeWav(new Uint8Array(readFileSync(r.wav.path))).sampleRate).toBe(48000);
      expect(readSmf(new Uint8Array(readFileSync(r.midi.path))).tracks[0]!.length).toBeGreaterThan(4);
      expect(r.analysis.peak).toBeGreaterThan(0.4);
      const st = await call<{ tiers: { tier: string; available: boolean }[] }>('twin.status', {}, hw);
      expect(st.tiers.find((t) => t.tier === 'hardware')).toMatchObject({ available: true });
      expect((await callError('twin.open', { tier: 'hardware' }, hw)).message).toMatch(/twin\.hardware\.capture/);
    } finally { await hw.service.dispose(); }
  }, 60_000);

  it('twin.capture.* forward to the window; stop saves WAV + MID + JSON under reports/captures with sha256', async () => {
    expect(await callError('twin.capture.devices')).toMatchObject({ code: 'no_device_bridge' });
    w.renderer.set('twin.hw.list', () => ({ available: true, devices: [], pairing: { best: null } }));
    w.renderer.set('twin.hw.start', (p) => ({ captureId: 'cap-1', echo: p }));
    w.renderer.set('twin.hw.status', () => ({ state: 'recording' }));
    expect(await call('twin.capture.devices')).toMatchObject({ available: true });
    expect(await call('twin.capture.start', { script: [{ atMs: 10, midi: [0x90, 60, 100] }], name: 'x' })).toMatchObject({ captureId: 'cap-1', echo: { name: 'x', maxMs: 60_000 } });
    expect(await call('twin.capture.status')).toEqual({ state: 'recording' });
    w.renderer.clear();
  });

  it.skipIf(!!skipReason('dinghy-0.6.1'))(`twin.capture.compare renders the capture's MIDI in the emulator and reports the comparison${why('dinghy-0.6.1')}`, async () => {
    // a "device" capture made of an emulator render behind a simulated cable (+15 ms, -6 dB, 16-bit): the
    // tool cannot tell, which is why the shipped UI has no simulated device
    const { applyCable } = await import('./hardware/sim-io.ts');
    const { encodeWav } = await import('./audio.ts');
    const script = [0, 1, 2].flatMap((k) => [{ atMs: 400 + k * 800, midi: [0x90, 60 + 4 * k, 100] }, { atMs: 700 + k * 800, midi: [0x80, 60 + 4 * k, 0] }]);
    const ref = await call<{ path: string }>('twin.renderAudio', { firmwareId: 'test:dinghy-0.6.1', script: script.map((e) => ({ ...e, atMs: e.atMs + 15 })), durationMs: 3000, format: 'float32' });
    const r = decodeWav(new Uint8Array(readFileSync(ref.path)));
    const cabled = applyCable(r.channels[0]!, r.channels[1]!, { ppm: 0, bits: 16, latencyMs: 0, jitterMs: 0, gainDb: -6, hostRate: 44100 }, 0, r.channels[0]!.length);
    const wav = encodeWav([cabled.l, cabled.r], 44100, 'pcm16');
    w.renderer.set('twin.hw.stop', () => ({
      name: 'unit capture', tier: 'hardware', simulated: false, validatedOnHardware: false, seconds: 3, sampleRate: 44100,
      wavBase64: Buffer.from(wav).toString('base64'), smfBase64: Buffer.from(Uint8Array.of(0x4d, 0x54, 0x68, 0x64)).toString('base64'),
      sentEvents: script.map((e) => ({ atMs: e.atMs, bytes: e.midi })), notes: [], warnings: [],
      activity: { latencyMs: { median: 15 }, rmsOnMedianDb: -20, rmsOffMedianDb: null, onOffContrastDb: 100, floorDb: null },
      manifest: { files: { wav: { sha256: sha256(wav) } }, pairing: { confidence: 'named', evidence: [] } },
    }));
    const saved = await call<{ files: { wav: { path: string; sha256: string }; mid: { path: string }; manifest: { path: string } }; notes: string[] }>('twin.capture.stop');
    w.renderer.clear();
    expect(saved.files.wav.path).toBe(join(projectDir, 'reports', 'captures', 'unit-capture.wav'));
    expect(saved.files.wav.sha256).toBe(sha256(wav));
    expect(saved.notes.join(' ')).not.toMatch(/differs/);
    expect(JSON.parse(readFileSync(saved.files.manifest.path, 'utf8')).schema).toBe('fm1box.twin.capture/1');
    const cmp = await call<{ hil: string; pass: boolean; reasons: string[]; validatedOnHardware: boolean; measured: { lagMs: number; gainDb: number; correlation: number }; reportPath: string }>('twin.capture.compare', { capture: 'unit capture', firmwareId: 'test:dinghy-0.6.1' });
    expect(cmp.hil).toBe('device-unvalidated');
    expect(cmp.validatedOnHardware).toBe(false);
    expect(cmp.measured.lagMs).toBeGreaterThan(13);
    expect(cmp.measured.lagMs).toBeLessThan(40);
    expect(cmp.measured.gainDb).toBeGreaterThan(-7.5);
    expect(cmp.measured.gainDb).toBeLessThan(-4.5);
    expect(cmp.measured.correlation).toBeGreaterThan(0.8);
    expect(cmp.reasons.join(' ')).toMatch(/below "probed"/);       // a name-only pairing never passes
    expect(JSON.parse(readFileSync(cmp.reportPath, 'utf8')).schema).toBe('fm1box.twin.hil/1');
  }, 180_000);
});

describe.skipIf(present.length === 0)('compatibility evidence', () => {
  it.skipIf(!!skipReason('dinghy-0.6.1'))(`twin.compat probes one package and writes its record and screenshot${why('dinghy-0.6.1')}`, async () => {
    const r = await call<{ loads: boolean; halted: boolean; summary: Record<string, unknown>; audio: { sounded: boolean; spectrumPeakHz: number }; control: { responded: string }; realtimeFactor: number; evidence: { screenshot: string; record: string; screenshotSha256: string }; claims: string }>('twin.compat', { firmwareId: 'test:dinghy-0.6.1' });
    expect(r).toMatchObject({ loads: true, halted: false, tier: 'binary-emu', summary: { boots: true, draws: true, sounds: true, respondsToControl: 'yes' } });
    expect(r.claims).toMatch(/Not validated against a physical FM-1/);
    expect(r.realtimeFactor).toBeGreaterThan(0);
    expect(Math.abs(r.audio.spectrumPeakHz - 261.6)).toBeLessThan(3);
    const png = new Uint8Array(readFileSync(r.evidence.screenshot));
    expect(sha256(png)).toBe(r.evidence.screenshotSha256);
    expect(decodePngRgb(png).width).toBe(480);
    const record = JSON.parse(readFileSync(r.evidence.record, 'utf8'));
    expect(record).toMatchObject({ schema: 'fm1box.twin.compat/1', firmware: { id: 'test:dinghy-0.6.1' }, emulator: { license: 'MIT' }, host: { platform: process.platform } });
    // a file that is not a package is a result, not a crash
    const junk = join(projectDir, 'build', 'junk.fwsc');
    writeFileSync(junk, new Uint8Array(20000).fill(7));
    const bad = await call<{ loads: boolean; loadError: string; summary: { boots: boolean } }>('twin.compat', { path: 'build/junk.fwsc' });
    expect(bad).toMatchObject({ loads: false, summary: { boots: false, draws: false, sounds: false, respondsToControl: 'not-tested' } });
    expect(bad.loadError).toMatch(/not an FM-1/);
    rmSync(junk);
  }, 120_000);

  it(`twin.compatBatch probes the sample firmwares with a concurrency cap, is resumable, and yields tests/results/twin-compat-sample.json${allPresent ? '' : ` [${SAMPLES.length - present.length} package(s) absent: partial]`}`, async () => {
    const progress: number[] = [];
    const first = await w.registry.invoke<{ resultsPath: string; probed: number; alreadyDone: number; failed: number; concurrency: number; totals: Record<string, number>; requested: number }>('twin.compatBatch', { concurrency: 2, resultsPath: 'reports/twin/compat/sample.json' }, { source: 'agent', onProgress: (f) => progress.push(f) });
    if (!first.ok) throw new Error(first.error.message);
    expect(first.data).toMatchObject({ requested: present.length, probed: present.length, alreadyDone: 0, failed: 0, concurrency: Math.min(2, present.length) });
    expect(progress.at(-1)).toBe(1);
    const matrix = JSON.parse(readFileSync(first.data.resultsPath, 'utf8')) as { schema: string; claims: string; entries: Record<string, { firmware: { id: string; label: string; sha256: string }; summary: { boots: boolean; draws: boolean; sounds: boolean; respondsToControl: string }; evidence: { screenshot: string }; halted: boolean; realtimeFactor: number; litPixels: number; bootWallMs: number }>; failures: object };
    expect(matrix.schema).toBe('fm1box.twin.compat-matrix/1');
    expect(Object.keys(matrix.entries)).toHaveLength(present.length);
    for (const e of Object.values(matrix.entries)) {
      expect(e.halted, e.firmware.label).toBe(false);
      expect(e.summary, e.firmware.label).toMatchObject({ boots: true, draws: true, sounds: true });
      expect(existsSync(e.evidence.screenshot)).toBe(true);
    }
    // resumable: nothing is probed twice …
    const second = await call<{ probed: number; alreadyDone: number }>('twin.compatBatch', { concurrency: 2, resultsPath: 'reports/twin/compat/sample.json' });
    expect(second).toMatchObject({ probed: 0, alreadyDone: present.length });
    // … unless the settings differ (another clock is another measurement)
    const subset = await call<{ probed: number; requested: number }>('twin.compatBatch', { firmwareIds: [`test:${present[0]!.id}`, 'test:missing'], mhz: 60, resultsPath: 'reports/twin/compat/sample.json' });
    expect(subset).toMatchObject({ probed: 1, requested: 1 });
    expect(await callError('twin.compatBatch', { firmwareIds: ['test:not-downloaded'] })).toMatchObject({ code: 'nothing_to_do' });

    // publish the sample evidence next to the other measured results
    mkdirSync(join(RESULTS_DIR, 'screenshots'), { recursive: true });
    const entries = Object.values(matrix.entries).map((e) => {
      const id = e.firmware.id.replace('test:', '');
      const shot = join(RESULTS_DIR, 'screenshots', `twin-compat-${id}.png`);
      copyFileSync(e.evidence.screenshot, shot);
      return { ...e, firmware: { ...e.firmware, id, path: SAMPLES.find((s) => s.id === id)!.rel }, evidence: { screenshot: `screenshots/twin-compat-${id}.png`, screenshotSha256: sha256(new Uint8Array(readFileSync(shot))) } };
    });
    writeFileSync(join(RESULTS_DIR, 'twin-compat-sample.json'), JSON.stringify({
      schema: matrix.schema, ranAt: new Date().toISOString(), tool: 'twin.compatBatch (via ToolRegistry, worker_threads)', claims: matrix.claims,
      skipped: SAMPLES.filter((s) => !present.includes(s)).map((s) => ({ id: s.id, reason: skipReason(s.id) })), entries,
    }, null, 2));
  }, 600_000);
});

describe.skipIf(present.length === 0)('benchmark evidence', () => {
  it('twin.bench measures cold boot and steady-state realtime factor with the JIT on and off, written to tests/results/twin-bench.json', async () => {
    const results: Record<string, unknown>[] = [];
    let host: unknown = null, emulator: unknown = null;
    for (const s of present) {
      const r = await call<{ runs: { jit: boolean; coldLoadMs: number; coldBootToAudioMs: number; rtfP50: number; rtfP95Slowest: number; rtfMin: number; windows: number; halted: boolean; wasmMemoryBytes: number }[]; memory: { rss: number }; host: unknown; emulator: unknown; mhz: number }>('twin.bench', { firmwareId: `test:${s.id}`, seconds: 3 });
      expect(r.runs.map((x) => x.jit)).toEqual([true, false]);
      for (const run of r.runs) {
        expect(run.halted).toBe(false);
        expect(run.coldBootToAudioMs).toBeGreaterThan(run.coldLoadMs);
        expect(run.rtfP50).toBeGreaterThan(0);
        expect(run.rtfP95Slowest).toBeLessThanOrEqual(run.rtfP50);
        expect(run.rtfMin).toBeLessThanOrEqual(run.rtfP95Slowest);
        expect(run.windows).toBeGreaterThan(20);
        expect(run.wasmMemoryBytes).toBeGreaterThan(1 << 20);
      }
      expect(r.runs[0]!.rtfP50).toBeGreaterThan(r.runs[1]!.rtfP50);       // the JIT is faster than the interpreter
      expect(r.memory.rss).toBeGreaterThan(0);
      host = r.host; emulator = r.emulator;
      results.push({ id: s.id, label: s.label, mhz: r.mhz, runs: r.runs, workerMemory: r.memory });
    }
    writeFileSync(join(RESULTS_DIR, 'twin-bench.json'), JSON.stringify({
      ranAt: new Date().toISOString(), tool: 'twin.bench (Node worker_threads; not the Electron audio thread)', host, emulator,
      definitions: {
        coldLoadMs: 'compile the core from bytes + instantiate + load the package', coldBootToAudioMs: 'wall ms from power-on to the first audio frame, including coldLoadMs',
        rtf: 'realtime factor = audio time / wall time over ~93 ms windows after a 3 s warm-up; >= 1 is needed for real-time audio', rtfP95Slowest: 'the realtime factor that 95% of windows meet or exceed',
      },
      skipped: SAMPLES.filter((s) => !present.includes(s)).map((s) => ({ id: s.id, reason: skipReason(s.id) })), results,
    }, null, 2));
  }, 900_000);
});

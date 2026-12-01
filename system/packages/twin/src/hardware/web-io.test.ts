/**
 * Renderer part of the capture path with structural fakes (device-io-design §9): T-C8 web-io, T-C9 source
 * scan, T-C10 services / capture controller, T-C11 the capture worklet allocates nothing.
 * Nothing here touches a real device: every "device" is a fake, and results say so only in these tests.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { listRendererServices } from '@fm1box/editor/ui';
import { decodeWav } from '../audio.ts';
import { captureFromDevice, getHardwareIo, openHardwareSession } from '../device.ts';
import { readSmf, smfTimeline } from '../midi.ts';
import { fakeWindow } from './fakes.ts';
import { RING, createCaptureRing, ringAvailable } from './ring.ts';
import { CaptureController, registerHardwareCapture, useCapture } from './services.ts';
import { FakeClock } from './test-clock.ts';
import { WebHardwareIo } from './web-io.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const SOFT_KEY = [0xf0, 0x22, 0x24, 0x35, 0x7d, 0xf7];
const UPDATE = [0xf0, 0x22, 0x24, 0x35, 0x7f, 0xf7];

describe('T-C8 WebHardwareIo with fakes', () => {
  it('lists every real input (no aliases), asks MIDI without SysEx, opens with processing disabled and no monitoring', async () => {
    const clock = new FakeClock();
    const w = fakeWindow(clock);
    const io = new WebHardwareIo(w.deps);
    const list = await io.listInputs();
    expect(w.midiRequests).toEqual([{ sysex: false }]);
    expect(list.filter((d) => d.kind === 'audio-input').map((d) => d.id)).toEqual(['fm1', 'mic']);
    expect(list.find((d) => d.id === 'fm1')!.isFm1).toBe(true);
    expect(list.filter((d) => d.kind === 'midi-out').map((d) => d.label)).toContain('loopMIDI Port');
    const info = await io.open({});
    expect(info).toMatchObject({ sampleRate: 44100, channels: 2, audio: true, midiIn: true, midiOut: true, label: 'Line (3- Felucca) (1209:0001)' });
    expect(w.media.constraints[0]).toEqual({ audio: { deviceId: { exact: 'fm1' }, echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: { ideal: 2 }, sampleRate: { ideal: 44100 } }, video: false });
    expect(w.contexts[0]!.modules).toEqual(['/assets/capture.worklet.js']);
    expect(w.contexts[0]!.gains[0]!.gain.value).toBe(0);
    expect(w.nodes[0]!.name).toBe('fm1box-capture');
    expect(w.nodes[0]!.ring.shared).toBe(true);
    expect(io.snapshot().state).toBe('armed');
    // audio flows to listeners, with anchors for the timeline
    let frames = 0;
    io.onAudio((_b, n) => { frames += n; });
    clock.advance(500);
    expect(frames).toBeGreaterThan(0.45 * 44100);
    expect(io.stats().anchors.length).toBeGreaterThan(10);
    await io.close();
    expect(w.contexts[0]!.closed).toBe(1);
    expect(w.media.track!.stopped).toBe(1);
    expect(w.nodes[0]!.ring.header[RING.FLAGS]! & 1).toBe(1);
  });

  it('maps getUserMedia errors to codes on the rejected Error', async () => {
    for (const [name, code] of [['NotAllowedError', 'permission_denied'], ['NotFoundError', 'device_not_found'], ['OverconstrainedError', 'device_not_found'], ['NotReadableError', 'device_busy']] as const) {
      const w = fakeWindow(new FakeClock());
      w.media.failWith = name;
      const io = new WebHardwareIo(w.deps);
      await expect(io.open({ audioInputId: 'fm1' })).rejects.toMatchObject({ code });
      expect(io.snapshot()).toMatchObject({ state: 'failed', failure: { code } });
    }
    const w = fakeWindow(new FakeClock());
    await expect(new WebHardwareIo(w.deps).open({ audioInputId: 'gone' })).rejects.toMatchObject({ code: 'device_not_found' });
    const w2 = fakeWindow(new FakeClock());
    w2.contexts.length = 0;
    const io2 = new WebHardwareIo({ ...w2.deps, createAudioContext: (o) => { const c = w2.deps.createAudioContext(o); (c as unknown as { failModule: boolean }).failModule = true; return c; } });
    await expect(io2.open({ audioInputId: 'fm1' })).rejects.toMatchObject({ code: 'worklet_failed' });
  });

  it('warns: sysex granted anyway, format mismatch, labels hidden', async () => {
    const w = fakeWindow(new FakeClock(), { sysexEnabled: true });
    w.media.settings = { sampleRate: 48000, channelCount: 1 };
    const io = new WebHardwareIo(w.deps);
    await io.open({ audioInputId: 'fm1' });
    const codes = io.snapshot().warnings.map((x) => x.code);
    expect(codes).toContain('sysex_access_granted');
    expect(codes).toContain('format_mismatch');
    await io.close();
    const w3 = fakeWindow(new FakeClock());
    w3.media.devices = w3.media.devices.map((d) => ({ ...d, label: '' }));
    const io3 = new WebHardwareIo(w3.deps);
    await io3.listInputs();
    expect(io3.snapshot().warnings.map((x) => x.code)).toContain('labels_hidden');
  });

  it('a track that ends while recording is "lost" and the recording is finalised with the frame', async () => {
    const clock = new FakeClock();
    const w = fakeWindow(clock);
    const io = new WebHardwareIo(w.deps);
    await io.open({ audioInputId: 'fm1' });
    io.markRecording(true);
    clock.advance(300);
    w.media.track!.end();
    const s = io.snapshot();
    expect(s.state).toBe('stopping');
    expect(s.lostAtFrame).toBeGreaterThan(0.2 * 44100);
    expect(s.warnings.map((x) => x.code)).toContain('device_lost_during_recording');
    // a device that vanishes from the list while armed is lost
    const w2 = fakeWindow(clock);
    const io2 = new WebHardwareIo(w2.deps);
    await io2.open({ audioInputId: 'fm1' });
    w2.media.unplug('fm1');
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
    expect(io2.snapshot().state).toBe('lost');
  });

  it('drops incoming SysEx (counted, never recorded) and stamps other messages with event.timeStamp', async () => {
    const w = fakeWindow(new FakeClock());
    const io = new WebHardwareIo(w.deps);
    await io.open({ audioInputId: 'fm1' });
    const got: [number[], number][] = [];
    io.onMidi((b, t) => got.push([Array.from(b), t]));
    w.input.emit([0xf0, 0x00, 0x32, 0x45, 0x00, 0xf7], 10);
    w.input.emit([0x90, 60, 100], 1234.5);
    expect(got).toEqual([[[0x90, 60, 100], 1234.5]]);
    expect(io.stats().sysexDropped).toBe(1);
    expect(io.stats().received).toBe(1);
  });

  it('a script with the soft key and the update trigger reaches output.send zero times', async () => {
    const clock = new FakeClock();
    const w = fakeWindow(clock);
    const io = new WebHardwareIo(w.deps);
    const session = await openHardwareSession(io, { audioInputId: 'fm1' }, { now: clock.now });
    const done = captureFromDevice(session, [{ atMs: 10, midi: SOFT_KEY }, { atMs: 20, midi: UPDATE }, { atMs: 30, midi: [0x90, 60, 100] }, { atMs: 40, midi: [0x3c, 0x40] }, { atMs: 50, midi: [0xf8] }], 200, clock);
    clock.advance(250);
    const r = await done;
    expect(w.output.sent.map((s) => s.bytes)).toEqual([[0x90, 60, 100]]);
    expect(r.sent).toBe(1);
    expect(session.midiRefused).toBe(4);
    expect(io.stats().refused).toBe(4);
    expect(io.refusals().map((x) => x.reason)).toEqual(['sysex', 'sysex', 'bad-status', 'realtime']);
    expect(io.snapshot().warnings.map((x) => x.code)).toContain('midi_refused');
    session.dispose();
  });
});

describe('T-C9 source scan', () => {
  const files = readdirSync(HERE).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'));
  const TEST_ONLY = new Set(['fakes.ts', 'test-clock.ts', 'sim-io.ts']);
  const RENDERER = new Set(['web-io.ts', 'services.ts', 'capture.worklet.ts', 'assets.ts']);
  it('".send(" appears only in web-io.ts, inside sendMidi', () => {
    for (const f of files.filter((x) => !TEST_ONLY.has(x))) {
      const src = readFileSync(join(HERE, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
      const hits = [...src.matchAll(/\.send\(/g)];
      if (f !== 'web-io.ts') { expect(hits, f).toHaveLength(0); continue; }
      expect(hits).toHaveLength(1);
      const before = src.slice(0, hits[0]!.index);
      expect(before.lastIndexOf('sendMidi(bytes: ArrayLike<number>)')).toBeGreaterThan(before.lastIndexOf('\n  }\n'));
    }
  });
  it('pure files import no node: module and touch no DOM global', () => {
    for (const f of files.filter((x) => !TEST_ONLY.has(x) && !RENDERER.has(x))) {
      const src = readFileSync(join(HERE, f), 'utf8');
      expect(src, f).not.toMatch(/from ['"]node:/);
      expect(src, f).not.toMatch(/from ['"]react|@fm1box\/editor/);
      const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
      expect(code, f).not.toMatch(/\b(window|document|navigator)\.|new AudioContext|AudioWorkletNode\(/);
    }
  });
});

describe('T-C10 capture controller and services', () => {
  afterEach(() => { useCapture.setState({ active: null, last: null }); });
  it('records a played script: WAV + SMF decode, per-note latency on the timeline, RMS on vs off, flags', async () => {
    const clock = new FakeClock();
    const w = fakeWindow(clock, { latencyMs: 12 });
    const io = new WebHardwareIo(w.deps);
    const ctl = new CaptureController(io, { now: clock.now, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout });
    const script = [60, 64, 67].flatMap((n, i) => [{ atMs: 300 + i * 600, midi: [0x90, n, 100] }, { atMs: 600 + i * 600, midi: [0x80, n, 0] }]);
    const started = await ctl.start({ audioInputId: 'fm1', script, name: 'unit capture', maxMs: 60_000 });
    expect(started).toMatchObject({ simulated: false, validatedOnHardware: false, scriptEvents: 6 });
    clock.advance(2200);
    const r = await ctl.stop();
    expect(r).toMatchObject({ tier: 'hardware', simulated: false, validatedOnHardware: false, name: 'unit-capture', sent: 6, refused: 0 });
    const wav = decodeWav(Uint8Array.from(Buffer.from(r.wavBase64!, 'base64')));
    expect(wav.sampleRate).toBe(44100);
    expect(wav.channels[0]!.length).toBeGreaterThan(2.1 * 44100);
    const smf = smfTimeline(readSmf(Uint8Array.from(Buffer.from(r.smfBase64!, 'base64'))));
    expect(smf.events.filter((e) => e.bytes[0] === 0x90)).toHaveLength(3);
    expect(r.activity.latencyMs.detected).toBe(3);
    // 12 ms device latency, seen through a timeline fit whose residual is the drain/audio-thread phase
    const res = r.timeline!.residualMsMax;
    expect(r.activity.latencyMs.median!).toBeGreaterThan(12 - res - 11);
    expect(r.activity.latencyMs.median!).toBeLessThan(12 + res + 11);
    expect(r.activity.rmsOnMedianDb!).toBeGreaterThan(-15);
    expect(r.activity.onOffContrastDb!).toBeGreaterThan(40);
    expect(r.manifest).toMatchObject({ schema: 1, source: 'usb-audio', simulated: false, validatedOnHardware: false, midi: { sysexRecorded: false } });
    expect(r.manifest.files.wav.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(io.isOpen).toBe(false);
  });

  it('refuses inline captures over 60 s and a second capture while one runs', async () => {
    const clock = new FakeClock();
    const w = fakeWindow(clock);
    const ctl = new CaptureController(new WebHardwareIo(w.deps), { now: clock.now, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout });
    await expect(ctl.captureFor({ audioInputId: 'fm1', durationMs: 60_001 })).rejects.toMatchObject({ code: 'capture_too_long_for_inline' });
    await ctl.start({ audioInputId: 'fm1' });
    await expect(ctl.start({ audioInputId: 'fm1' })).rejects.toMatchObject({ code: 'capture_busy' });
    clock.advance(100);
    await ctl.stop();
    await expect(ctl.stop()).rejects.toMatchObject({ code: 'no_capture' });
  });

  it('registerHardwareCapture installs the HardwareIo, registers the services, and releases MIDI while the bridge flashes', async () => {
    const clock = new FakeClock();
    const w = fakeWindow(clock);
    let emit: (p: unknown) => void = () => undefined;
    const reg = registerHardwareCapture({ ...w.deps, onBridgeEvent: (h) => { emit = h; return () => undefined; } });
    try {
      expect(getHardwareIo()).toBe(reg.io);
      for (const s of ['twin.hardware.capture', 'twin.hardware.devices', 'twin.hw.list', 'twin.hw.start', 'twin.hw.status', 'twin.hw.stop']) expect(listRendererServices()).toContain(s);
      await reg.io.open({ audioInputId: 'fm1' });
      emit({ type: 'flash-progress', simulated: true });
      expect(reg.io.stats().midiReleased).toBeNull();               // a simulated flash touches no port
      emit({ type: 'flash-progress', simulated: false, progress: {} });
      await Promise.resolve();
      expect(reg.io.stats().midiReleased).toBe('flash');
      expect(w.output.closed).toBe(1);
      expect(reg.io.sendMidi([0x90, 60, 100])).toBe(false);
      expect(w.output.sent).toHaveLength(0);
      emit({ type: 'flash-finished', simulated: false, ok: true });
      await Promise.resolve();
      expect(reg.io.stats().midiReleased).toBeNull();
      expect(reg.io.sendMidi([0x90, 60, 100])).toBe(true);
      expect(w.output.sent).toHaveLength(1);
      await reg.io.close();
    } finally { reg.dispose(); }
    expect(getHardwareIo()).toBeNull();
  });
});

describe('T-C11 capture worklet', () => {
  it('process() writes the ring and constructs nothing', async () => {
    let ctor: (new (o: unknown) => { process(i: Float32Array[][]): boolean }) | null = null;
    const g = globalThis as Record<string, unknown>;
    const saved = { rp: g.registerProcessor, awp: g.AudioWorkletProcessor };
    g.registerProcessor = (_name: string, c: unknown) => { ctor = c as never; };
    g.AudioWorkletProcessor = class { port = {}; };
    try {
      await import('./capture.worklet.ts');
      const ring = createCaptureRing(8192, 2, true);
      const proc = new ctor!({ processorOptions: { ring: ring.header.buffer } });
      const inputs = [[new Float32Array(128).fill(0.25), new Float32Array(128).fill(-0.25)]];
      for (let i = 0; i < 1000; i++) proc.process(inputs);   // warm up
      const names = ['Float32Array', 'Float64Array', 'Int32Array', 'Uint32Array', 'Uint8Array', 'ArrayBuffer', 'SharedArrayBuffer', 'DataView', 'Array', 'Object'];
      const originals = new Map<string, unknown>();
      let constructed = 0;
      for (const n of names) {
        const orig = g[n];
        originals.set(n, orig);
        g[n] = new Proxy(orig as object, { construct(t, a, nt) { constructed++; return Reflect.construct(t as never, a, nt); } });
      }
      try {
        // drain between quanta so the ring never fills
        for (let i = 0; i < 20_000; i++) { proc.process(inputs); if ((i & 31) === 31) ring.header[RING.READ] = ring.header[RING.WRITE]!; }
      } finally { for (const [n, o] of originals) g[n] = o; }
      expect(constructed).toBe(0);
      expect(ringAvailable(ring)).toBeLessThanOrEqual(32 * 128);
      expect(ring.header[RING.QUANTA]).toBe(21_000);
      // no channels (source stopped): nothing is written, so the UI sees a stall
      const before = ring.header[RING.WRITE];
      proc.process([[]]);
      expect(ring.header[RING.WRITE]).toBe(before);
    } finally { g.registerProcessor = saved.rp; g.AudioWorkletProcessor = saved.awp; }
  });
});

/**
 * T-C6: alignment and the hardware-in-the-loop comparison against a simulated cable (ppm, bits, latency,
 * jitter, gain, dropout, clipping) — with a deterministic synth reference, and with a binary-emu render of
 * a real firmware when the core and the package are present. Everything here is SIMULATED: these tests show
 * the comparison recovers what the cable model did, not that any hardware behaves this way.
 */
import { describe, expect, it } from 'vitest';
import { captureFromDevice, openHardwareSession } from '../device.ts';
import { decodeWav } from '../audio.ts';
import { readSmf, smfTimeline } from '../midi.ts';
import { SessionRunner, renderOffline, scheduleScript } from '../scheduler.ts';
import { BinaryEmuSession } from '../session.ts';
import { loadSample, skipReason, wasmModuleOnce } from '../test-helpers.ts';
import { alignCapture, crossCorrelateBounded, detectOnsets, resampleWindowedSinc } from './align.ts';
import { runHil } from './hil.ts';
import { DEVICE_RATE, SimulatedHardwareIo, applyCable, toneRender, type CableModel, type DeviceRender } from './sim-io.ts';
import { FakeClock } from './test-clock.ts';

const SR = 44100;
const NOTES = [60, 64, 67, 72, 65];
const midiAt = NOTES.flatMap((n, i) => [{ atMs: 300 + i * 900, bytes: [0x90, n, 100] }, { atMs: 700 + i * 900, bytes: [0x80, n, 0] }]);
const CABLE: CableModel = { ppm: 400, bits: 16, latencyMs: 15, jitterMs: 0, gainDb: -6, hostRate: SR };

/**
 * Offline cable: what a device behind `cable` would have delivered.
 *   'midi-triggered'  notes start when host MIDI arrives (+ latency): onsets follow the HOST clock, only the
 *                     waveforms run at the device rate
 *   'self-clocked'    the device times the pattern itself (its own sequencer): everything runs on the device
 *                     clock, so the content drifts against the host by the crystal's ppm
 */
function capture(render: DeviceRender, cable: CableModel, durationMs: number, mode: 'midi-triggered' | 'self-clocked' = 'midi-triggered'): { l: Float32Array; r: Float32Array } {
  const k = mode === 'midi-triggered' ? 1 + cable.ppm / 1e6 : 1;
  const received = midiAt.map((m) => ({ atMs: (m.atMs + cable.latencyMs) * k, bytes: m.bytes }));
  const dev = render(received, durationMs + 500, DEVICE_RATE);
  return applyCable(dev.l, dev.r, cable, 0, Math.round((durationMs * cable.hostRate) / 1000));
}

describe('alignment primitives', () => {
  it('bounded cross-correlation finds a known lag; resampling keeps a tone', () => {
    const ref = Float32Array.from({ length: 8000 }, (_, i) => Math.sin(i * 0.03) * Math.exp(-((i - 3000) ** 2) / 2e6));
    const dev = new Float32Array(9000); dev.set(ref, 437);
    expect(crossCorrelateBounded(ref, dev, 1000).lag).toBe(437);
    const up = resampleWindowedSinc(Float32Array.from({ length: 4410 }, (_, i) => Math.sin((2 * Math.PI * 441 * i) / SR)), 1.25);
    expect(up.length).toBe(5513);
    // 441 Hz at 1.25x the rate: period 125 samples
    expect(Math.abs(up[1000]! - Math.sin((2 * Math.PI * 1000) / 125))).toBeLessThan(0.02);
    expect(detectOnsets(toneRender(midiAt, 5000, SR).l, SR)).toHaveLength(5);
  });
});

describe('T-C6 hardware-in-the-loop against a simulated cable (synth reference)', () => {
  const durationMs = 5000;
  const ref = toneRender(midiAt, durationMs, SR);
  it('self-clocked content: recovers +400 ppm and resamples the reference to match', () => {
    const cap = capture(toneRender, CABLE, durationMs, 'self-clocked');
    const a = alignCapture(cap.l, ref.l, SR);
    expect(a.driftPpm!).toBeGreaterThan(300);
    expect(a.driftPpm!).toBeLessThan(500);
    expect(a.resampleRatio).toBeLessThan(1);
    expect(a.discontinuities).toEqual([]);
    expect(a.comparison.correlation!).toBeGreaterThan(0.9);
  });

  it('MIDI-triggered notes: recovers lag and gain, passes with the provisional tolerances, and is stamped simulated', () => {
    const cap = capture(toneRender, CABLE, durationMs);
    const a = alignCapture(cap.l, ref.l, SR);
    expect(Math.abs(a.lagFrames - Math.round(0.015 * SR))).toBeLessThanOrEqual(3);
    expect(a.gainDb).toBeGreaterThan(-6.6);
    expect(a.gainDb).toBeLessThan(-5.4);
    // onsets follow the host's MIDI timing; only the waveforms inside the notes run 400 ppm fast — the
    // time-scale search may or may not prefer that ratio over 1:1 for short notes
    expect(a.driftPpm === null || (a.driftPpm > 200 && a.driftPpm < 600)).toBe(true);
    expect(a.discontinuities).toEqual([]);
    expect(a.onsets.matched).toBe(5);
    const hil = runHil({ capture: { ...cap, sampleRate: SR }, reference: { ...ref, sampleRate: SR }, simulated: true, pairingConfidence: 'unknown' });
    expect(hil.hil).toBe('simulated');
    expect(hil.validatedOnHardware).toBe(false);
    expect(hil.reasons).toEqual([]);
    expect(hil.pass).toBe(true);
    expect(hil.align.comparison.correlation!).toBeGreaterThan(0.9);
    expect(hil.health.sixteenBitGrid).toBe(true);
  });

  it('an injected dropout or clipping fails, with the reason', () => {
    const drop = capture(toneRender, { ...CABLE, dropoutAtMs: 1250, dropoutMs: 40 }, durationMs);
    const h1 = runHil({ capture: { ...drop, sampleRate: SR }, reference: { ...ref, sampleRate: SR }, simulated: true, pairingConfidence: 'unknown' });
    expect(h1.pass).toBe(false);
    expect(h1.reasons.join(' ')).toMatch(/dropout/);
    const clip = capture(toneRender, { ...CABLE, gainDb: 12 }, durationMs);
    const h2 = runHil({ capture: { ...clip, sampleRate: SR }, reference: { ...ref, sampleRate: SR }, simulated: true, pairingConfidence: 'unknown' });
    expect(h2.pass).toBe(false);
    expect(h2.reasons.join(' ')).toMatch(/clipped|residual|correlation/);
  });

  it('on a real device below "probed" it cannot pass', () => {
    const cap = capture(toneRender, CABLE, durationMs);
    const named = runHil({ capture: { ...cap, sampleRate: SR }, reference: { ...ref, sampleRate: SR }, simulated: false, pairingConfidence: 'named' });
    expect(named.hil).toBe('device-unvalidated');
    expect(named.pass).toBe(false);
    expect(named.reasons.join(' ')).toMatch(/below "probed"/);
    const probed = runHil({ capture: { ...cap, sampleRate: SR }, reference: { ...ref, sampleRate: SR }, simulated: false, pairingConfidence: 'probed' });
    expect(probed.pass).toBe(true);
    expect(probed.validatedOnHardware).toBe(false);
  });

  it('SimulatedHardwareIo through HardwareSession + captureFromDevice: WAV and SMF decode, MIDI and audio line up', async () => {
    const clock = new FakeClock();
    const io = new SimulatedHardwareIo(toneRender, { ...CABLE, jitterMs: 1 }, clock);
    const session = await openHardwareSession(io, {}, { now: clock.now });
    const done = captureFromDevice(session, midiAt.map((m) => ({ atMs: m.atMs, midi: m.bytes })), 4600, clock);
    clock.advance(4700);
    const r = await done;
    expect(r.sent).toBe(10);
    const wav = decodeWav(r.wav);
    expect(wav.sampleRate).toBe(SR);
    expect(wav.channels[0]!.length).toBeGreaterThan(4.5 * SR);
    const tl = smfTimeline(readSmf(r.smf));
    expect(tl.events.filter((e) => e.bytes[0] === 0x90)).toHaveLength(5);
    const onsets = detectOnsets(wav.channels[0]!, SR);
    expect(onsets.length).toBeGreaterThanOrEqual(4);
    // first note: sent at 300 ms, heard ~15 ms later (latency) on the capture clock
    const lat = (onsets[0]! / SR) * 1000 - tl.events[0]!.seconds * 1000;
    expect(lat).toBeGreaterThan(5);
    expect(lat).toBeLessThan(30);
    session.dispose();
  });
});

describe('T-C6 with a binary-emu reference (real firmware in fm1-emu)', () => {
  const reason = skipReason('dinghy-0.6.1');
  /** Dinghy 0.6.1 in the emulator: boot 3 s, then the MIDI at its times. */
  const emuRender: DeviceRender = (midi, durationMs, sampleRate) => {
    const session = BinaryEmuSession.openSync(wasmModuleOnce(), loadSample('dinghy-0.6.1'), { jit: true, jitPerRender: 0, mhz: 100 });
    const runner = new SessionRunner(session);
    runner.run(3 * 44100);
    scheduleScript(runner, midi.map((m) => ({ atMs: m.atMs, midi: m.bytes })));
    const out = renderOffline(runner, Math.round((durationMs * sampleRate) / 1000));
    return { l: out.l, r: out.r };
  };
  it.skipIf(!!reason)(`recovers the cable from a Dinghy render${reason ? ` [SKIPPED: ${reason}]` : ''}`, () => {
    const durationMs = 5000;
    const ref = emuRender(midiAt, durationMs, SR);
    const cap = capture(emuRender, CABLE, durationMs);
    const hil = runHil({ capture: { ...cap, sampleRate: SR }, reference: { ...ref, sampleRate: SR }, simulated: true, pairingConfidence: 'unknown' });
    console.log('dinghy hil', JSON.stringify({ lag: hil.align.lagFrames, gain: hil.align.gainDb, corr: hil.align.comparison.correlation, x: hil.align.correlation, drift: hil.align.driftPpm, onsets: hil.align.onsets, reasons: hil.reasons }));
    // the firmware reads MIDI in its own processing loop, so a 15 ms later arrival moves its audio by
    // 15 ms rounded up to the firmware's processing granularity: at least the cable latency, never less
    expect(hil.align.lagFrames).toBeGreaterThanOrEqual(Math.round(0.015 * SR) - 4);
    expect(hil.align.lagFrames).toBeLessThan(Math.round(0.060 * SR));
    expect(hil.align.gainDb).toBeGreaterThan(-7.5);
    expect(hil.align.gainDb).toBeLessThan(-4.5);
    expect(hil.hil).toBe('simulated');
    expect(hil.validatedOnHardware).toBe(false);
    expect(hil.align.comparison.correlation!).toBeGreaterThan(0.8);
  }, 120_000);
});

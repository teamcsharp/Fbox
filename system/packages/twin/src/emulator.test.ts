/**
 * Fm1Emulator against the real core and real firmware packages. Each case SKIPS (with the reason in its
 * name) when the core or the package is absent.
 */
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { EmulatorError, FLASH_SIZE, Fm1Emulator, fnv1a32, fnv1a32Words, packChangedSectors, SECTOR_SIZE } from './emulator.ts';
import { litPixels } from './png.ts';
import { SessionRunner, scheduleScript, renderOffline } from './scheduler.ts';
import { BinaryEmuSession } from './session.ts';
import { SAMPLES, hasWasm, loadSample, skipReason, wasmModuleOnce } from './test-helpers.ts';

const sha = (b: ArrayBufferView): string => createHash('sha256').update(Buffer.from(b.buffer, b.byteOffset, b.byteLength)).digest('hex');
const title = (name: string, id: string): string => { const r = skipReason(id); return r ? `${name} [SKIPPED: ${r}]` : name; };
const rms = (a: Float32Array): number => Math.sqrt(a.reduce((s, v) => s + v * v, 0) / Math.max(1, a.length));

function open(id: string, opts: { jit?: boolean; mhz?: number } = {}): { session: BinaryEmuSession; runner: SessionRunner } {
  const session = BinaryEmuSession.openSync(wasmModuleOnce(), loadSample(id), { jit: opts.jit !== false, jitPerRender: 0, mhz: opts.mhz ?? 100 });
  return { session, runner: new SessionRunner(session) };
}

/** A fixed stimulus: boot 2 s, a control, a MIDI note, 1 s of audio. Returns hashes of everything observable. */
function runFixture(id: string, jit: boolean): { lcd: string; audio: string; flash: string; ms: number } {
  const { session, runner } = open(id, { jit });
  runner.run(2 * 44100);
  scheduleScript(runner, [
    { atMs: 0, control: 'button.EDIT', action: 'tap', holdMs: 100 },
    { atMs: 250, midi: [0x90, 64, 100] },
    { atMs: 700, midi: [0x80, 64, 0] },
  ]);
  const { l, r } = renderOffline(runner, 44100);
  return { lcd: sha(session.lcd()), audio: sha(l) + sha(r), flash: fnv1a32(session.emulator.flashImage()), ms: session.emulator.ms() };
}

describe('Fm1Emulator (real core, real firmware)', () => {
  for (const s of SAMPLES) {
    it.skipIf(!!skipReason(s.id))(title(`${s.label}: boots, draws, does not halt`, s.id), () => {
      const { session, runner } = open(s.id);
      runner.run(3 * 44100);
      const st = session.status();
      expect(st.booted).toBe(true);
      expect(st.halted).toBe(false);
      expect(st.audioStarted).toBe(true);
      expect(st.lcdRevision).toBeGreaterThan(0);
      expect(litPixels(session.lcd())).toBeGreaterThan(1000);
      expect(st.emulatedMs).toBeGreaterThan(2500);
      // (the stock firmware restarts its I2S stream once while booting: that gap is a short render)
      expect(st.underruns).toBeLessThanOrEqual(2);
      expect(st.tier).toBe('binary-emu');
      expect(session.info.unmodelled.map((u) => u.id)).toEqual(expect.arrayContaining(['bluetooth', 'usb', 'midi-out']));
    }, 120_000);
  }

  it.skipIf(!!skipReason('felucca-1.8.4'))(title('is deterministic: two runs give identical LCD, audio and flash hashes; the JIT changes nothing', 'felucca-1.8.4'), () => {
    const a = runFixture('felucca-1.8.4', true);
    const b = runFixture('felucca-1.8.4', true);
    const c = runFixture('felucca-1.8.4', false);
    expect(b).toEqual(a);
    expect(c).toEqual(a);
  }, 240_000);

  it.skipIf(!!skipReason('sloop-2.8.5'))(title('is deterministic on a second firmware (SLOOP)', 'sloop-2.8.5'), () => {
    expect(runFixture('sloop-2.8.5', true)).toEqual(runFixture('sloop-2.8.5', true));
  }, 240_000);

  it.skipIf(!!skipReason('stock-v15'))(title('control ids reach the firmware: button.EDIT changes the stock LCD and lights an LED; an unknown id throws', 'stock-v15'), () => {
    const { session, runner } = open('stock-v15');
    runner.run(3 * 44100);
    const before = fnv1a32Words(session.lcd());
    const leds0 = Float32Array.from(session.leds());
    // nothing pressed: the stock home screen is static
    runner.run(22050);
    expect(fnv1a32Words(session.lcd())).toBe(before);
    session.input('button.EDIT', 'press');
    runner.run(4410);
    session.input('button.EDIT', 'release');
    runner.run(22050);
    expect(fnv1a32Words(session.lcd())).not.toBe(before);
    const leds1 = session.leds();
    let delta = 0;
    for (let i = 0; i < leds0.length; i++) delta += Math.abs(leds1[i]! - leds0[i]!);
    expect(delta).toBeGreaterThan(0.01);
    expect(() => session.input('button.NOPE', 'press')).toThrow(/Unknown control/);
    expect(() => session.input('encoder.0', 'press')).toThrow(/cannot be pressed/);
    expect(() => session.input('button.HOME', 'turn', 1)).toThrow(/cannot be turned/);
  }, 120_000);

  it.skipIf(!!skipReason('sloop-2.8.5'))(title('encoder ids reach the firmware: encoder.0 (SELECT) changes the SLOOP screen, and the direction matters', 'sloop-2.8.5'), () => {
    const turned = (clicks: number): { idle: string; after: string } => {
      const { session, runner } = open('sloop-2.8.5');
      runner.run(3 * 44100);
      const idle = fnv1a32Words(session.lcd());
      session.input('encoder.0', 'turn', clicks);
      runner.run(22050);
      return { idle, after: fnv1a32Words(session.lcd()) };
    };
    const cw = turned(1), ccw = turned(-1), none = turned(0);
    expect(none.after).toBe(none.idle);          // the screen is static without input
    expect(cw.after).not.toBe(cw.idle);
    expect(ccw.after).not.toBe(ccw.idle);
    expect(cw.after).not.toBe(ccw.after);
  }, 240_000);

  it.skipIf(!!skipReason('dinghy-0.6.1'))(title('panel keys and the MASTER pot reach the firmware: key.07 sounds on Dinghy, MASTER at 0 silences it', 'dinghy-0.6.1'), () => {
    const { session, runner } = open('dinghy-0.6.1');
    runner.run(3 * 44100);
    expect(rms(renderOffline(runner, 8820).l)).toBe(0);
    session.input('key.07', 'press');
    const loud = rms(renderOffline(runner, 22050).l);
    expect(loud).toBeGreaterThan(0.005);
    session.input('pot.MASTER', 'set', 0);
    renderOffline(runner, 22050);
    const quiet = rms(renderOffline(runner, 22050).l);
    expect(quiet).toBeLessThan(loud * 0.05);
    session.input('key.07', 'release');
  }, 120_000);

  for (const s of SAMPLES) {
    it.skipIf(!!skipReason(s.id))(title(`${s.label}: a MIDI note produces audio`, s.id), () => {
      const { session, runner } = open(s.id);
      runner.run(3 * 44100);
      const quiet = rms(renderOffline(runner, 17640).l);
      session.midi([0x90, 60, 100]);
      const note = renderOffline(runner, 22050);
      session.midi([0x80, 60, 0]);
      expect(rms(note.l)).toBeGreaterThan(Math.max(0.005, quiet * 3));
      expect(note.realFrames).toBe(22050);
    }, 120_000);
  }

  it.skipIf(!!skipReason('sloop-2.8.5'))(title('snapshot round-trip: firmware saves to flash -> snapshot -> factory reboot -> restore -> same flash', 'sloop-2.8.5'), () => {
    const { session, runner } = open('sloop-2.8.5');
    const emu = session.emulator;
    runner.run(3 * 44100);
    const base = fnv1a32(emu.flashBase());
    expect(fnv1a32(emu.flashImage())).toBe(base);
    expect(emu.flashRevision()).toBe(0);
    // the firmware's own save: SLOOP writes its state when SAVE is confirmed after an edit
    scheduleScript(runner, [
      { atMs: 0, control: 'button.SAVE', action: 'tap', holdMs: 150 },
      { atMs: 2500, control: 'button.SAVE', action: 'tap', holdMs: 1500 },
      { atMs: 5000, control: 'encoder.2', action: 'turn', value: 3 },
      { atMs: 5200, control: 'button.SAVE', action: 'tap' },
      { atMs: 5600, control: 'button.SAVE', action: 'tap' },
    ]);
    runner.run(8 * 44100);
    expect(emu.flashRevision()).toBeGreaterThan(0);
    expect(emu.flashBusy()).toBe(false);
    const snap = session.snapshot();
    const saved = fnv1a32(snap.flash);
    expect(saved).not.toBe(base);
    expect(snap.flash).toHaveLength(FLASH_SIZE);
    expect(packChangedSectors(emu.flashBase(), snap.flash).sectors).toBeGreaterThan(0);

    // power cycle keeps the flash
    session.reset();
    expect(fnv1a32(emu.flashImage())).toBe(saved);
    // a factory reboot forgets it
    session.reset({ factory: true });
    expect(fnv1a32(emu.flashImage())).toBe(base);
    expect(emu.flashRevision()).toBe(0);
    // restore brings the exact image back, and the firmware boots with it
    session.restore(snap);
    expect(fnv1a32(emu.flashImage())).toBe(saved);
    runner.run(2 * 44100);
    expect(session.status().halted).toBe(false);
    expect(litPixels(session.lcd())).toBeGreaterThan(1000);

    // a snapshot of another firmware is refused
    expect(() => emu.restore({ ...snap, packageFnv: 'deadbeef' })).toThrow(/another firmware package/);
  }, 240_000);

  it.skipIf(!hasWasm)('rejects what is not a package, bad clocks and bad flash images', async () => {
    const emu = await Fm1Emulator.create(wasmModuleOnce());
    expect(() => emu.bootPackage(new Uint8Array(4096))).toThrow(EmulatorError);
    expect(() => emu.bootPackage(new Uint8Array(4096), { mhz: 0 })).toThrow(/mhz/);
    expect(() => emu.bootPackage(new Uint8Array(4096), { flashImage: new Uint8Array(10) })).toThrow(/flashImage/);
    expect(() => emu.snapshot()).toThrow(/No firmware is booted/);
    // an unbooted emulator renders silence and a blank LCD instead of crashing
    const block = emu.render(128);
    expect(block.real).toBe(0);
    expect(Array.from(block.l.subarray(0, 128)).every((v) => v === 0)).toBe(true);
    expect(litPixels(emu.lcd())).toBe(0);
    expect(emu.stats().booted).toBe(false);
  });

  it.skipIf(!!skipReason('dinghy-0.6.1'))(title('reports statistics and the core block profile', 'dinghy-0.6.1'), () => {
    const emu = Fm1Emulator.createSync(wasmModuleOnce(), { jit: true, jitPerRender: 0, now: () => performance.now() });
    emu.bootPackage(loadSample('dinghy-0.6.1'), { mhz: 100, profile: true });
    for (let i = 0; i < 700; i++) emu.render(128);
    const st = emu.stats();
    expect(st).toMatchObject({ booted: true, board: 0, mhz: 100, halted: false, cpu1Fault: false, flashBusy: false });
    expect(st.ms).toBeGreaterThan(1500);
    expect(st.idleMs).toBeGreaterThan(0);
    expect(st.idleMs).toBeLessThan(st.ms);
    expect(st.framesRendered).toBe(700 * 128);
    expect(st.jit.enabled).toBe(true);
    expect(st.jit.regions).toBeGreaterThan(10);
    expect(st.jit.failed).toBe(0);
    expect(st.jit.compileMs).toBeGreaterThan(0);
    expect(emu.memoryBytes()).toBeGreaterThan(8 << 20);
    const report = emu.profileReport() as unknown[];
    expect(Array.isArray(report)).toBe(true);
    expect(report).toHaveLength(2);                                   // [cpu0, cpu1 | null]
    expect(report[0]).toBeTypeOf('object');
    // real-time budgets: generous while booting, 1.5 quanta once audio plays (with run-ahead on)
    emu.setAhead(1024);
    expect(emu.realtimeBudget(128)).toBe(Math.ceil(100e6 * 1.5 * 128 / 44100));
    emu.setBudgetScale(0.5);
    expect(emu.realtimeBudget(128)).toBe(Math.floor(Math.ceil(100e6 * 1.5 * 128 / 44100) * 0.5));
  }, 120_000);

  it('packs only the changed sectors of a flash image', () => {
    const base = new Uint8Array(FLASH_SIZE).fill(0xff), flash = base.slice();
    flash[5 * SECTOR_SIZE + 7] = 1; flash[200 * SECTOR_SIZE] = 2;
    const { records, sectors } = packChangedSectors(base, flash);
    expect(sectors).toBe(2);
    expect(records).toHaveLength(2 * (4 + SECTOR_SIZE));
    const dv = new DataView(records.buffer);
    expect(dv.getUint32(0, true)).toBe(5 * SECTOR_SIZE);
    expect(dv.getUint32(4 + SECTOR_SIZE, true)).toBe(200 * SECTOR_SIZE);
    expect(records[4 + 7]).toBe(1);
    expect(() => packChangedSectors(base, new Uint8Array(3))).toThrow(/Flash images/);
  });
});

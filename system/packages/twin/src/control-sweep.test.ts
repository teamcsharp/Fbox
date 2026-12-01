/**
 * Control-mapping evidence: every one of the 49 hardware-profile controls is operated on a REAL firmware in
 * the emulator (stock V15 and SLOOP 2.8.5), and what changed is recorded: LCD, LEDs, audio. Written to
 * tests/results/twin-control-map.json. A control that changed nothing is reported as "no observable
 * reaction in this state" — never as a wrong mapping (firmwares ignore many controls on their home screen).
 * SKIPS with the reason when the core or a package is absent.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FM1_CONTROL_BINDINGS } from './controls.ts';
import { fnv1a32Words } from './emulator.ts';
import { SessionRunner, renderOffline } from './scheduler.ts';
import { BinaryEmuSession } from './session.ts';
import { RESULTS_DIR, hasWasm, loadSample, sample, skipReason, wasmModuleOnce } from './test-helpers.ts';

interface Row { control: string; kind: string; action: string; lcdChanged: boolean; ledChanged: boolean; audioRms: number; sounded: boolean }

function sweep(id: string): { rows: Row[]; reacted: number } {
  const session = BinaryEmuSession.openSync(wasmModuleOnce(), loadSample(id), { jit: true, jitPerRender: 0, mhz: 100 });
  const runner = new SessionRunner(session);
  runner.run(3 * 44100);
  const rows: Row[] = [];
  const rms = (a: Float32Array) => Math.sqrt(a.reduce((s, v) => s + v * v, 0) / Math.max(1, a.length));
  for (const b of FM1_CONTROL_BINDINGS) {
    if (b.id === 'pot.MASTER') continue;                 // operated last: it scales everything after it
    runner.run(4410);
    const lcd0 = fnv1a32Words(session.lcd());
    const led0 = Float32Array.from(session.leds());
    let action: string;
    let audio: Float32Array;
    if (b.kind === 'encoder') {
      action = 'turn +2';
      session.input(b.id, 'turn', 2);
      audio = renderOffline(runner, 13230).l;
      session.input(b.id, 'turn', -2);                   // back where it was
    } else {
      action = 'press 300 ms';
      session.input(b.id, 'press');
      audio = renderOffline(runner, 13230).l;
      session.input(b.id, 'release');
    }
    runner.run(8820);
    const lcdChanged = fnv1a32Words(session.lcd()) !== lcd0;
    const leds = session.leds();
    let ledDelta = 0;
    for (let i = 0; i < leds.length; i++) ledDelta += Math.abs(leds[i]! - led0[i]!);
    const a = rms(audio);
    rows.push({ control: b.id, kind: b.kind, action, lcdChanged, ledChanged: ledDelta > 0.01, audioRms: +a.toFixed(5), sounded: a > 0.002 });
    // HOME after every control keeps the firmware near its home screen
    if (b.id !== 'button.HOME') { session.input('button.HOME', 'press'); runner.run(2205); session.input('button.HOME', 'release'); runner.run(4410); }
  }
  // MASTER pot: key.07 held, pot 1 -> 0 must change the level
  session.input('pot.MASTER', 'set', 1);
  session.input('key.07', 'press');
  const loud = rms(renderOffline(runner, 13230).l);
  session.input('pot.MASTER', 'set', 0);
  renderOffline(runner, 8820);
  const quiet = rms(renderOffline(runner, 13230).l);
  session.input('key.07', 'release');
  rows.push({ control: 'pot.MASTER', kind: 'pot', action: 'set 1 -> 0 while key.07 sounds', lcdChanged: false, ledChanged: false, audioRms: +quiet.toFixed(5), sounded: loud > 0.002 && quiet < loud * 0.5 });
  const reacted = rows.filter((r) => r.lcdChanged || r.ledChanged || r.sounded).length;
  return { rows, reacted };
}

describe('control mapping on real firmware (all 49 controls)', () => {
  const ids = ['stock-v15', 'sloop-2.8.5'];
  const reasons = ids.map((id) => skipReason(id));
  it.skipIf(!hasWasm || reasons.every((r) => !!r))(`operates every control and records the reaction${reasons.some((r) => r) ? ` [partly SKIPPED: ${reasons.filter(Boolean).join('; ')}]` : ''}`, () => {
    const out: Record<string, unknown> = {
      schema: 'fm1box.twin.control-map/1', ranAt: new Date().toISOString(), tier: 'binary-emu',
      claims: 'Each row is what happened in the fm1-emu model when that control id was operated on that firmware from (near) its home screen. "No reaction" means none was observable in that state, not a mapping error.',
      firmwares: {} as Record<string, unknown>,
    };
    const union = new Set<string>();
    for (const id of ids) {
      if (skipReason(id)) continue;
      const r = sweep(id);
      for (const row of r.rows) if (row.lcdChanged || row.ledChanged || row.sounded) union.add(row.control);
      (out.firmwares as Record<string, unknown>)[id] = { label: sample(id).label, controls: r.rows.length, reacted: r.reacted, rows: r.rows };
      expect(r.rows).toHaveLength(49);
    }
    out.reactedOnAtLeastOneFirmware = { count: union.size, of: 49, silent: FM1_CONTROL_BINDINGS.map((b) => b.id).filter((c) => !union.has(c)) };
    mkdirSync(RESULTS_DIR, { recursive: true });
    writeFileSync(`${RESULTS_DIR}/twin-control-map.json`, JSON.stringify(out, null, 2));
    console.log('control map', JSON.stringify(out.reactedOnAtLeastOneFirmware), Object.fromEntries(Object.entries(out.firmwares as Record<string, { reacted: number }>).map(([k, v]) => [k, v.reacted])));
    // all 27 keys must sound on stock (they are its keyboard)
    const stock = (out.firmwares as Record<string, { rows: Row[] }>)['stock-v15'];
    if (stock) expect(stock.rows.filter((r) => r.kind === 'key' && r.sounded).length).toBe(27);
    expect(union.size).toBeGreaterThanOrEqual(40);
  }, 600_000);
});

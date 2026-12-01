/**
 * Cross-firmware routes end to end on the SIMULATED device: plan -> engine -> simulated firmware's own step 1 ->
 * loader -> new firmware -> identity. Stock, FM1 Open, Felucca 1.7+, Skiff (equal boot head) and a firmware with an
 * undocumented updater, and the transitions between them. SIMULATION ONLY — nothing here is evidence about hardware.
 */
import { describe, expect, it } from 'vitest';
import { parseFwsc } from '@fm1box/hub';
import {
  SimulatedFm1, buildSyntheticFirmware, interpretStage1Stop, runSimulatedUpdate, simIdentify, sha256Hex,
  type SimVariant, type UpdateResult,
} from './index';
import { engineOptionsFor } from './testkit';

// one package of every family (synthetic; "V15" and "V16" differ in their boot head like the real ones)
const FW = {
  stockV15: buildSyntheticFirmware({ identity: 'FM-1_SIM015', seed: 115, bootSeed: 0x51, loader: 'vendor-like' }),
  stockV16: buildSyntheticFirmware({ identity: 'FM-1_SIM016', seed: 116, bootSeed: 0x16, loader: 'vendor-like' }),
  felucca: buildSyntheticFirmware({ identity: 'FM-1_SIM918', seed: 118, bootSeed: 0x7a, loader: 'felucca-family' }),
  skiff27: buildSyntheticFirmware({ identity: 'FM-1_SIM727', seed: 127, bootSeed: 0x51, loader: 'felucca-family' }),
  skiff28: buildSyntheticFirmware({ identity: 'FM-1_SIM728', seed: 128, bootSeed: 0x7b, loader: 'felucca-family' }),
  open14: buildSyntheticFirmware({ identity: 'FM-1_SIM8000014', seed: 114, bootSeed: 0x51, layout: 'open', loader: 'vendor-like' }),
  other: buildSyntheticFirmware({ identity: 'FM-1_SIM555', seed: 155, bootSeed: 0x7c, loader: 'felucca-family' }),
  unknownLoader: buildSyntheticFirmware({ identity: 'FM-1_SIM556', seed: 156, bootSeed: 0x7d, loader: 'unknown' }),
};
const OPEN_BUILD = '14'.repeat(32);
const PINS = [sha256Hex(FW.stockV15.fwsc)];

/** A simulated unit running `installed`; `unitHead` = which stock boot head the unit carries (its history). */
function unit(installed: Uint8Array, variant: SimVariant, opts: { unitHead?: 'v15' | 'v16'; portName?: string; buildId?: string } = {}) {
  // the unit's boot head is the stock version it ran first; the installed firmware keeps it (Felucca-family loaders never write it)
  const headDonor = opts.unitHead === 'v16' ? FW.stockV16 : FW.stockV15;
  const sim = new SimulatedFm1({
    installed, variant, portName: opts.portName, buildId: opts.buildId,
    knownFirmware: [{ fwsc: FW.stockV15.fwsc }, { fwsc: FW.stockV16.fwsc }, { fwsc: FW.felucca.fwsc }, { fwsc: FW.skiff27.fwsc }, { fwsc: FW.skiff28.fwsc }, { fwsc: FW.open14.fwsc, buildId: OPEN_BUILD }, { fwsc: FW.other.fwsc, variant: 'other-firmware' }, { fwsc: FW.unknownLoader.fwsc }],
    rebootMs: 50, readTryMs: 200,
  });
  if (opts.unitHead) {
    // put the donor's head on the unit (as if it had run that stock version before)
    const flash = (sim as unknown as { flash: Uint8Array }).flash;
    flash.set(parseFwsc(headDonor.fwsc).flashRaw.subarray(0, 0x4000), 0);
    sim.powerCycle(0);
  }
  const clock = { now: 0 };
  const flash = (fwsc: Uint8Array, buildId?: string): { result: UpdateResult; plan: ReturnType<typeof engineOptionsFor>['plan'] } => {
    const device = simIdentify(sim, clock).identity;
    const { options, plan } = engineOptionsFor(fwsc, device, { buildId, openReturnPins: PINS, timing: { reconnectMs: 5000 } });
    if (plan.feasibility !== 'direct') return { result: null as unknown as UpdateResult, plan };
    return { result: runSimulatedUpdate(options, sim, clock), plan };
  };
  return { sim, clock, flash, who: () => simIdentify(sim, clock).identity };
}

describe('Skiff (equal boot head) — the attached unit\'s route back to stock', () => {
  it('a unit that ran V15 before Skiff: V16 is refused within the head reads, nothing written; V15 then goes through', () => {
    const u = unit(FW.skiff27.fwsc, 'felucca-family', { unitHead: 'v15', portName: 'Felucca' });
    expect(u.who()).toMatchObject({ identityText: 'FM-1_SIM727', firmwareFamily: 'felucca-family', firmwareName: 'SIMULATED Skiff 2.7 (Felucca fork)' });
    const before = u.sim.state().flashSha256;
    const v16 = u.flash(FW.stockV16.fwsc);
    expect(v16.plan).toMatchObject({ feasibility: 'direct', route: 'felucca-equal-head->stock', risk: { class: 'boot-head-rewrite' } });
    expect(v16.result.ok).toBe(false);
    expect(v16.result.destructiveWriteStarted).toBe(false);
    expect(v16.result.stage1.requests).toBeGreaterThanOrEqual(4);
    expect(v16.result.stage1.requests).toBeLessThanOrEqual(35);
    expect(u.sim.state().lastRefusal).toMatch(/^-5/);
    expect(u.sim.state().flashSha256).toBe(before);
    expect(interpretStage1Stop(v16.plan, v16.result.stage1.requests)).toMatch(/FM-1_015\.fwsc \(V15\)/);
    const v15 = u.flash(FW.stockV15.fwsc);
    expect(v15.result).toMatchObject({ ok: true, identityAfter: 'FM-1_SIM015', loaderIdentity: 'ota-FM-1_015', automaticRetries: 0 });
    expect(u.sim.state()).toMatchObject({ variant: 'stock', bootHeadValid: true, appValid: true, updateRecord: false });
  });
  it('a unit that ran V16 before Skiff goes back to V16', () => {
    const u = unit(FW.skiff27.fwsc, 'felucca-family', { unitHead: 'v16', portName: 'Felucca' });
    const r = u.flash(FW.stockV16.fwsc);
    expect(r.result).toMatchObject({ ok: true, identityAfter: 'FM-1_SIM016' });
    expect(u.who()).toMatchObject({ firmwareFamily: 'stock', portName: 'FM-1 Midi' });
  });
  it('Skiff updates within its line (app area only: the boot head is untouched) and refuses an unclassified loader by itself', () => {
    const u = unit(FW.skiff27.fwsc, 'felucca-family', { unitHead: 'v15', portName: 'Felucca' });
    const head = sha256Hex(u.sim.flashRange(0, 0x4000));
    const r = u.flash(FW.skiff28.fwsc);
    expect(r.plan).toMatchObject({ feasibility: 'direct', requiresRouteAcknowledgement: false, risk: { class: 'app-area' }, expectedLoaderIdentity: 'ota-FM-1_900' });
    expect(r.result).toMatchObject({ ok: true, identityAfter: 'FM-1_SIM728' });
    expect(sha256Hex(u.sim.flashRange(0, 0x4000))).toBe(head);
    const bad = u.flash(FW.unknownLoader.fwsc);
    expect(bad.plan.feasibility).toBe('via-intermediate');
    expect(bad.plan.hops[0]!.needs.kind).toBe('stock-v15');
  });
});

describe('stock, Felucca, FM1 Open and other firmware: every family into every other', () => {
  it('stock V15 -> Felucca -> stock V16 -> FM1 Open -> stock V15 (armed by hash) -> Felucca', () => {
    const u = unit(FW.stockV15.fwsc, 'stock');
    const steps: Array<[Uint8Array, string, string, string?]> = [
      [FW.felucca.fwsc, 'FM-1_SIM918', 'stock->felucca'],
      [FW.stockV16.fwsc, 'FM-1_SIM016', 'felucca-bootable-head->stock'],
      [FW.open14.fwsc, 'FM-1_SIM8000014', 'stock->fm1-open', OPEN_BUILD],
      [FW.stockV15.fwsc, 'FM-1_SIM015', 'fm1-open->stock-v15 (armed by hash)'],
      [FW.felucca.fwsc, 'FM-1_SIM918', 'stock->felucca'],
    ];
    for (const [fwsc, after, route, buildId] of steps) {
      const r = u.flash(fwsc, buildId);
      expect(r.plan.route).toBe(route);
      expect(r.result, route).toMatchObject({ ok: true, identityAfter: after, automaticRetries: 0 });
      expect(u.sim.state()).toMatchObject({ bootHeadValid: true, appValid: true, updateRecord: false });
    }
  });
  it('FM1 Open refuses anything it was not armed for: the plan names stock V15 as the first hop instead of flashing', () => {
    const u = unit(FW.open14.fwsc, 'fm1-open', { buildId: OPEN_BUILD });
    const r = u.flash(FW.felucca.fwsc);
    expect(r.plan).toMatchObject({ feasibility: 'via-intermediate', hops: [{ needs: { kind: 'stock-v15' } }, { needs: { kind: 'this-package' } }] });
    expect(u.sim.state().sectorsWritten).toBe(0);
  });
  it('stock refuses a repeat of its version; the plan goes through a Felucca-family firmware and back', () => {
    const u = unit(FW.stockV15.fwsc, 'stock');
    expect(u.flash(FW.stockV15.fwsc).plan).toMatchObject({ feasibility: 'via-intermediate', hops: [{ needs: { kind: 'felucca-loader-firmware' } }, { needs: { kind: 'this-package' } }] });
    expect(u.flash(FW.felucca.fwsc).result.ok).toBe(true);
    expect(u.flash(FW.stockV15.fwsc).result).toMatchObject({ ok: true, identityAfter: 'FM-1_SIM015' });
  });
  it('a firmware with an undocumented updater: the hub-style route (acknowledged) to Felucca, then back to stock', () => {
    const u = unit(FW.other.fwsc, 'other-firmware');
    const r = u.flash(FW.felucca.fwsc);
    expect(r.plan).toMatchObject({ feasibility: 'direct', from: { updater: 'other-app' }, requiresRouteAcknowledgement: true });
    expect(r.result).toMatchObject({ ok: true, identityAfter: 'FM-1_SIM918' });
    expect(u.flash(FW.stockV15.fwsc).result).toMatchObject({ ok: true, identityAfter: 'FM-1_SIM015' });
  });
  it('Felucca -> another custom line is direct but asks for the route acknowledgement; stock -> other firmware is direct', () => {
    const u = unit(FW.felucca.fwsc, 'felucca-family');
    const r = u.flash(FW.skiff27.fwsc);
    expect(r.plan).toMatchObject({ requiresRouteAcknowledgement: true, risk: { class: 'app-area' } });
    expect(r.result).toMatchObject({ ok: true, identityAfter: 'FM-1_SIM727' });
    const s = unit(FW.stockV16.fwsc, 'stock');
    expect(s.flash(FW.other.fwsc).result).toMatchObject({ ok: true, identityAfter: 'FM-1_SIM555' });
  });
});

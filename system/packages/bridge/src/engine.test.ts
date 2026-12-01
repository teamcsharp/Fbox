/**
 * Update engine against the simulated device: full flash, every injected fault, no retry, recovery step.
 * SIMULATION ONLY — nothing here is evidence about hardware.
 */
import { describe, expect, it } from 'vitest';
import { parseFwsc } from '@fm1box/hub';
import {
  ENTER_UPDATE, SimulatedFm1, UpdateEngine, buildSyntheticFirmware, describeMessage, encodeBlockRequest, encodeIdentityReply, observeState,
  recoveryAfterFailure, recoveryGuide, runSimulatedUpdate, simIdentify, simStability, KNOWN_FLASH_PARTS,
  type SimFaults, type SimulatedFm1Options, type UpdateResult,
} from './index';
import { engineOptionsFor, rehearsalSet } from './testkit';

const set = rehearsalSet();
const same = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((v, i) => v === b[i]);

function rig(opts: Partial<SimulatedFm1Options> = {}, target = set.update.fwsc) {
  const sim = new SimulatedFm1({ installed: set.installed.fwsc, variant: 'felucca-family', knownFirmware: [{ fwsc: set.update.fwsc }, { fwsc: set.headRewriting.fwsc }], ...opts });
  const clock = { now: 0 };
  const id = simIdentify(sim, clock).identity;
  const sent: Uint8Array[] = [];
  const flash = (fwsc = target, faults?: SimFaults, script?: NonNullable<Parameters<typeof runSimulatedUpdate>[3]>['script']): UpdateResult => {
    if (faults) sim.setFaults(faults);
    const device = simIdentify(sim, clock).identity;
    return runSimulatedUpdate(engineOptionsFor(fwsc, device).options, sim, clock, { onHostSend: (b) => sent.push(b), script });
  };
  return { sim, clock, id, flash, sent };
}

describe('simulated device identity', () => {
  it('answers like the firmware it models, and the scan sees no MIDI port in ROM mode', () => {
    const { sim, clock, id } = rig();
    expect(id).toMatchObject({ product: 'FM-1', identityText: 'FM-1_SIM015', loaderState: 'app', confidence: 'high' });
    expect(simStability(sim, clock, 5)).toMatchObject({ attempts: 5, replies: 5, identical: true });

    const loader = rig({ startMode: 'update-loader' });
    expect(loader.id).toMatchObject({ loaderState: 'update-loader', identityText: 'ota-FM-1_900' });

    const rom = rig({ startMode: 'rom' });
    expect(rom.sim.ports()).toEqual([]);
    expect(rom.id).toMatchObject({ loaderState: 'rom', identityText: null });
    expect(rom.sim.usb()).toEqual({ vid: 0x4c4a, pid: 0x8057 });

    const other = rig({ variant: 'other-product', identity: 'SMK-37 Pro_016' });
    expect(other.id).toMatchObject({ product: 'SMK-37 Pro' });
    expect(observeState({ identity: other.id, matchingPorts: 1 })).toBe('wrong-product');

    const part = rig({ flashJedecId: 0xef4014, reportFlashId: true });
    expect(part.id.flashJedecId).toBe(0xef4014);
    expect(observeState({ identity: part.id, matchingPorts: 1, knownFlashParts: KNOWN_FLASH_PARTS })).toBe('unknown-flash-part');
  });
});

describe('full simulated flash', () => {
  it('verify stage -> loader re-enumerates -> write stage -> reboot -> identity check', () => {
    const { sim, flash, sent } = rig();
    const before = sim.state();
    const r = flash();
    expect(r.ok).toBe(true);
    expect(r).toMatchObject({ simulated: true, automaticRetries: 0, identityBefore: 'FM-1_SIM015', loaderIdentity: 'ota-FM-1_900', identityAfter: 'FM-1_SIM016', deviceState: 'updated', destructiveWriteStarted: true });
    expect(r.stage1.finished && r.stage2.finished).toBe(true);
    // stage 1 pulls the header and the loader only; stage 2 pulls the whole image (twice: check pass, then write pass)
    expect(r.stage1.bytesCovered).toBeLessThan(r.stage2.bytesCovered);
    const pkg = parseFwsc(set.update.fwsc);
    expect(r.stage2.bytesServed).toBeGreaterThan(pkg.flashRaw.length);
    // the flash now holds the package's app area; the boot head was NOT touched by this (Felucca-style) loader
    const after = sim.state();
    expect(same(sim.flashRange(0x4000, pkg.flashRaw.length), pkg.flashRaw.subarray(0x4000))).toBe(true);
    expect(after.bootHeadSha256).toBe(before.bootHeadSha256);
    expect(after).toMatchObject({ mode: 'app', identity: 'FM-1_SIM016', appValid: true, bootHeadValid: true, updateRecord: false });
    // exactly two upgrade commands were sent, one per stage
    expect(sent.filter((b) => describeMessage(b).kind === 'enter-update').length).toBe(2);
    // the last block of the loader is a partial one (like the stock loader's 481-byte tail) and was served with its exact length
    expect(r.log.some((l) => /\+(?!512)\d+$/.test(l.text) && l.dir === 'tx')).toBe(true);
    // the firmware reads the loader's first block twice by design (as real firmware does); that is not a rejection
    expect(r.stage1.repeats).toBe(1);
  });

  it('a loader that rewrites the boot head does so (why full-restore is a separate mode)', () => {
    const { sim, flash } = rig({ variant: 'stock' }, set.headRewriting.fwsc);
    const before = sim.state().bootHeadSha256;
    const r = flash();
    expect(r.ok).toBe(true);
    expect(sim.state().bootHeadSha256).not.toBe(before);
    expect(same(sim.flashRange(0, 0x4000), parseFwsc(set.headRewriting.fwsc).flashRaw.subarray(0, 0x4000))).toBe(true);
  });

  it('resumes at the write stage when the device is already in the package loader', () => {
    const { sim, flash, id, sent } = rig({ startMode: 'update-loader' });
    expect(id.loaderState).toBe('update-loader');
    const r = flash();
    expect(r.ok).toBe(true);
    expect(r.stage1.requests).toBe(0);
    expect(sent.filter((b) => describeMessage(b).kind === 'enter-update').length).toBe(1);
    expect(sim.state().identity).toBe('FM-1_SIM016');
  });

  it('felucca-bsp firmware that shortens its identity for the plain query is asked for the whole one', () => {
    const { sim, clock, id } = rig({ identity: 'FM-1_6010000' });
    expect(id.identityText).toBe('FM-1_6010000'); // pre-flight reads the whole identity
    const r = runSimulatedUpdate(engineOptionsFor(set.update.fwsc, id).options, sim, clock);
    expect(r.identityBefore).toBe('FM-1_6010000');
    expect(r.log.filter((l) => l.dir === 'rx' && /identity/.test(l.text)).slice(0, 2).map((l) => l.text)).toEqual(['identity "FM-1_601"', 'identity "FM-1_6010000"']);
    expect(r.stage1.finished).toBe(true); // identification did not stop it
  });

  it('FM1 Open: capability, arm with the build id, then build confirmation', () => {
    const open = buildSyntheticFirmware({ identity: 'FM-1_SIM8000014', seed: 31, layout: 'open', loader: 'vendor-like' });
    const next = buildSyntheticFirmware({ identity: 'FM-1_SIM8000015', seed: 32, layout: 'open', loader: 'vendor-like' });
    const sim = new SimulatedFm1({ installed: open.fwsc, variant: 'fm1-open', buildId: '11'.repeat(32), knownFirmware: [{ fwsc: next.fwsc, variant: 'fm1-open', buildId: '22'.repeat(32) }] });
    const clock = { now: 0 };
    const device = simIdentify(sim, clock).identity;
    expect(device).toMatchObject({ firmwareFamily: 'fm1-open', capability: { family: 7, state: 0, build: '11'.repeat(32) } });
    const sent: Uint8Array[] = [];
    const r = runSimulatedUpdate(engineOptionsFor(next.fwsc, device, { buildId: '22'.repeat(32) }).options, sim, clock, { onHostSend: (b) => sent.push(b) });
    expect(r.ok).toBe(true);
    expect(sent.map((b) => describeMessage(b).commandName).filter(Boolean)).toContain('arm');
    expect(r.log.some((l) => /build 2222222222222222… matches/.test(l.text))).toBe(true);
    // without arming, FM1 Open ignores the upgrade command: an un-armed (legacy) attempt times out with nothing written
    const sim2 = new SimulatedFm1({ installed: open.fwsc, variant: 'fm1-open', buildId: '11'.repeat(32) });
    const o = engineOptionsFor(next.fwsc, device, { buildId: '22'.repeat(32) }).options;
    const r2 = runSimulatedUpdate({ ...o, entry: 'legacy' }, sim2, { now: 0 });
    expect(r2.failure).toMatchObject({ kind: 'timeout', deviceState: 'app-running-staging-discarded' });
    expect(sim2.state().sectorsErased).toBe(0);
  });
});

describe('failure classification — the engine stops, reports and never retries', () => {
  const cases: Array<{ name: string; opts?: Partial<SimulatedFm1Options>; faults: SimFaults; kind: string; state: string; stage: number; erased: 'none' | 'some'; modeAfter: string; recovery: string }> = [
    { name: 'cable pulled in the verify stage', faults: { unplugAtByte: { stage: 1, bytes: 2000 } }, kind: 'device_disconnected', state: 'app-running-staging-discarded', stage: 1, erased: 'none', modeAfter: 'app', recovery: 'app-running' },
    { name: 'cable pulled in the write stage', faults: { unplugAtByte: { stage: 2, bytes: 90_000 } }, kind: 'device_disconnected', state: 'app-area-partially-written', stage: 2, erased: 'some', modeAfter: 'update-loader', recovery: 'update-loader' },
    { name: 'device stalls in the verify stage', faults: { stallAfterRequests: { stage: 1, requests: 4 } }, kind: 'timeout', state: 'app-running-staging-discarded', stage: 1, erased: 'none', modeAfter: 'app', recovery: 'app-running' },
    { name: 'device stalls in the write stage', faults: { stallAfterRequests: { stage: 2, requests: 200 } }, kind: 'timeout', state: 'app-area-partially-written', stage: 2, erased: 'some', modeAfter: 'update-loader', recovery: 'update-loader' },
    { name: 'device rejects the checksum of one block (verify stage)', faults: { rejectChecksum: { stage: 1, index: 3 } }, kind: 'checksum_rejected', state: 'app-running-staging-discarded', stage: 1, erased: 'none', modeAfter: 'app', recovery: 'app-running' },
    { name: 'device rejects the checksum of one block (write stage)', faults: { rejectChecksum: { stage: 2, index: 150 } }, kind: 'checksum_rejected', state: 'app-area-partially-written', stage: 2, erased: 'some', modeAfter: 'update-loader', recovery: 'update-loader' },
    { name: 'corrupted loader bytes are caught by the package CRC before staging', faults: { corruptBlock: { stage: 1, index: 4, how: 'payload' } }, kind: 'timeout', state: 'app-running-staging-discarded', stage: 1, erased: 'none', modeAfter: 'app', recovery: 'app-running' },
    { name: 'corrupted image bytes are caught by the loader before it erases anything', faults: { corruptBlock: { stage: 2, index: 40, how: 'payload' } }, kind: 'timeout', state: 'app-area-partially-written', stage: 2, erased: 'none', modeAfter: 'update-loader', recovery: 'update-loader' },
    { name: 'the loader never appears after stage 1', faults: { loaderNeverAppears: true }, kind: 'timeout', state: 'loader-pending-app-intact', stage: 1, erased: 'none', modeAfter: 'dead', recovery: 'update-loader' },
    { name: 'the new firmware never comes back', faults: { appNeverReturns: true }, kind: 'verification_failed', state: 'written-not-verified', stage: 3, erased: 'some', modeAfter: 'dead', recovery: 'port-silent' },
    { name: 'the device comes back with another identity', faults: { identityAfterFlash: 'FM-1_SIM099' }, kind: 'verification_failed', state: 'written-not-verified', stage: 3, erased: 'some', modeAfter: 'app', recovery: 'port-silent' },
  ];

  for (const c of cases) {
    it(c.name, () => {
      const { sim, flash, sent } = rig(c.opts);
      const r = flash(undefined, c.faults);
      expect(r.ok).toBe(false);
      expect(r.failure).toMatchObject({ kind: c.kind, deviceState: c.state, stage: c.stage });
      expect(r.failure!.nextStep.length).toBeGreaterThan(40);
      expect(r.automaticRetries).toBe(0);
      // no retry: the upgrade command was sent at most once per stage reached
      const upgrades = sent.filter((b) => describeMessage(b).kind === 'enter-update').length;
      expect(upgrades).toBe(c.stage >= 2 ? 2 : 1);
      expect(r.log.some((l) => /no automatic retry/.test(l.text))).toBe(true);
      const st = sim.state();
      expect(c.erased === 'none' ? st.sectorsErased === 0 : st.sectorsErased > 0).toBe(true);
      if (st.cable === false) sim.plugCable();
      // let the device finish giving up on its pending read
      for (let t = 0; t < 400; t++) sim.tick(1e7 + t * 100);
      expect(sim.state().mode).toBe(c.modeAfter);
      expect(recoveryAfterFailure(r.failure!).firstCheck).toBe(c.recovery);
      expect(recoveryGuide(recoveryAfterFailure(r.failure!).firstCheck).validation).toMatch(/NOT validated on hardware/);
    });
  }

  it('a frame damaged in transit is re-requested by the device and the update still completes (protocol-level retry, not ours)', () => {
    const { flash } = rig();
    const r = flash(undefined, { corruptBlock: { stage: 2, index: 30, how: 'frame' } });
    expect(r.ok).toBe(true);
    expect(r.stage2.repeats).toBe(1);
  });

  it('power loss in the write stage leaves the loader; the same package resumes with a new attempt', () => {
    const { sim, clock, flash } = rig();
    const r = flash(undefined, { powerLossAtSector: { index: 3 } });
    expect(r.failure).toMatchObject({ kind: 'device_disconnected', deviceState: 'app-area-partially-written', stage: 2 });
    expect(sim.state()).toMatchObject({ mode: 'off' });
    sim.powerCycle(clock.now);
    const st = sim.state();
    expect(st).toMatchObject({ mode: 'update-loader', appValid: false, bootHeadValid: true, updateRecord: true });
    const seen = simIdentify(sim, clock).identity;
    expect(observeState({ identity: seen, matchingPorts: 1 })).toBe('update-loader');
    expect(recoveryGuide('update-loader').fm1box.join(' ')).toMatch(/SAME package/);
    // a NEW attempt (in the app: a new tool call and approval) resumes at the write stage and finishes
    const again = flash();
    expect(again.ok).toBe(true);
    expect(again.stage1.requests).toBe(0);
    expect(sim.state()).toMatchObject({ mode: 'app', identity: 'FM-1_SIM016', appValid: true });
  });

  it('power loss with the update record gone leaves a unit with no USB: only hardware recovery remains', () => {
    const { sim, clock, flash } = rig();
    flash(undefined, { powerLossAtSector: { index: 0, recordSurvives: false } });
    sim.powerCycle(clock.now);
    expect(sim.state()).toMatchObject({ mode: 'dead', appValid: false });
    expect(sim.ports()).toEqual([]);
    expect(observeState({ identity: simIdentify(sim, clock).identity, matchingPorts: 0 })).toBe('nothing-on-usb');
    expect(recoveryGuide('nothing-on-usb').external).toMatch(/USB_KEY/);
  });

  it('power loss while a head-rewriting loader writes sector 0 bricks the boot head: mask-ROM mode, external tool', () => {
    const { sim, clock, flash } = rig({ variant: 'stock' }, set.headRewriting.fwsc);
    const r = flash(undefined, { powerLossAtSector: { index: 0 } });
    expect(r.failure!.deviceState).toBe('app-area-partially-written');
    sim.powerCycle(clock.now);
    expect(sim.state()).toMatchObject({ mode: 'rom', bootHeadValid: false });
    const seen = simIdentify(sim, clock).identity;
    expect(seen.loaderState).toBe('rom');
    expect(observeState({ identity: seen, matchingPorts: 0 })).toBe('mask-rom');
    const step = recoveryGuide('mask-rom');
    expect(step.external).toMatch(/MvaveFM1Unbricker/);
    expect(step.fm1box.join(' ')).toMatch(/rom_transport_unavailable/);
  });

  it('repeated power cycles in update mode end in mask-ROM mode (why the guide forbids them)', () => {
    const { sim, clock, flash } = rig();
    flash(undefined, { powerLossAtSector: { index: 2 } });
    sim.powerCycle(clock.now);
    expect(sim.state().mode).toBe('update-loader');
    sim.powerCycle(clock.now);
    expect(sim.state().mode).toBe('rom');
    expect(recoveryGuide('update-loader').doNot.join(' ')).toMatch(/power-cycle the unit twice/);
  });

  it('wrong target: the device changed between pre-flight and start — nothing is sent after the identity query', () => {
    const { sim, clock, id, sent } = rig();
    const o = engineOptionsFor(set.update.fwsc, { ...id, identityText: 'FM-1_SIM014' }).options;
    const r = runSimulatedUpdate(o, sim, clock, { onHostSend: (b) => sent.push(b) });
    expect(r.failure).toMatchObject({ kind: 'wrong_target', deviceState: 'unchanged', stage: 0 });
    expect(sent.map((b) => describeMessage(b).kind)).toEqual(['frame']); // only the identity query
    expect(sim.state().sectorsErased).toBe(0);
  });

  it('wrong target: a foreign update loader shows up after stage 1 — the write stage is not started', () => {
    const { sim, clock, id } = rig();
    const o = { ...engineOptionsFor(set.update.fwsc, id).options, expectedLoaderIdentity: 'ota-FM-1_777' };
    const r = runSimulatedUpdate(o, sim, clock);
    expect(r.failure).toMatchObject({ kind: 'wrong_target', deviceState: 'loader-pending-app-intact' });
    expect(r.destructiveWriteStarted).toBe(false);
    expect(sim.state().sectorsErased).toBe(0);
  });

  it('stock firmware refuses a repeat of the installed image; firmware that does not know the flash part starts nothing', () => {
    const a = rig({ variant: 'stock' }, set.installed.fwsc);
    const r = a.flash();
    expect(r.failure).toMatchObject({ kind: 'timeout', deviceState: 'app-running-staging-discarded' });
    expect(a.sim.state().lastRefusal).toMatch(/already installed/);
    const b = rig({ updateBrokenOnThisFlash: true });
    const r2 = b.flash();
    expect(r2.failure!.message).toMatch(/never requested data/);
    expect(r2.stage1.requests).toBe(0);
  });

  it('protocol errors: bad length, out-of-range address, end of the wrong stage', () => {
    const { id } = rig();
    const base = engineOptionsFor(set.update.fwsc, id).options;
    const drive = (request: Uint8Array) => {
      const e = new UpdateEngine(base);
      e.start(0, { id: 'p', name: 'FM-1 Midi' });
      e.drain();
      e.receive(encodeIdentityReply('FM-1_SIM015'), 1);
      expect(e.drain().some((x) => x.type === 'send' && x.bytes.length === ENTER_UPDATE.length)).toBe(true);
      e.receive(request, 2);
      return e.result!;
    };
    expect(drive(encodeBlockRequest(0, 513)).failure).toMatchObject({ kind: 'protocol_error' });
    expect(drive(encodeBlockRequest(base.image.length - 10, 512)).failure).toMatchObject({ kind: 'protocol_error' });
    expect(drive(encodeBlockRequest(0xf0000000, 8)).failure).toMatchObject({ kind: 'protocol_error' });
    expect(drive(encodeBlockRequest(0xe0000000, 4)).failure).toMatchObject({ kind: 'protocol_error' });
  });

  it('the engine is single-use and ignores everything after it stopped', () => {
    const { id } = rig();
    const e = new UpdateEngine(engineOptionsFor(set.update.fwsc, id).options);
    e.start(0, { id: 'p', name: 'FM-1 Midi' });
    e.portLost(5);
    const result = e.result!;
    expect(result.failure).toMatchObject({ kind: 'device_disconnected', deviceState: 'unchanged' });
    e.drain();
    e.receive(encodeIdentityReply('FM-1_SIM015'), 6);
    e.tick(1e9);
    e.portAttached({ id: 'q', name: 'FM-1 Midi' }, 7);
    expect(e.drain()).toEqual([]);
    expect(e.result).toBe(result);
    expect(() => e.start(8, { id: 'p', name: 'FM-1 Midi' })).toThrow(/single-use/);
  });

  it('operator cancel in the verify stage leaves the firmware running', () => {
    const { sim, clock, id } = rig();
    let cancelled = false;
    const r = runSimulatedUpdate(engineOptionsFor(set.update.fwsc, id).options, sim, clock, {
      script: ({ engine, now }) => { if (!cancelled && engine.phase === 'stage1' && engine.progressSnapshot().requests >= 3) { cancelled = true; engine.cancel(now); } },
    });
    expect(r.failure).toMatchObject({ kind: 'cancelled', deviceState: 'app-running-staging-discarded' });
    expect(sim.state().sectorsErased).toBe(0);
  });
});

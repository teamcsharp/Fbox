/**
 * Safety gates: every gate individually failing blocks flashing; the mandate's negative cases each produce a
 * specific refusal (wrong hardware, invalid package, over budget, missing / stale / corrupt backup, protected region).
 */
import { describe, expect, it } from 'vitest';
import { getHardwareProfile } from '@fm1box/project-model';
import {
  analyzePackage, buildSyntheticFirmware, decodeCapability, decodeFrame, decodeIdentityReply, encodeCapabilityReply, encodeIdentityReply,
  fullRestorePhrase, hardwareFacts, packageFactsJson, preflightChecks, preflightVerdict, readDeviceIdentity, STOCK_V15_SHA256, VENDOR_LOADER_SHA256,
  type BackupFacts, type Check, type DeviceIdentity, type PackageFacts, type PreflightContext,
} from './index';
import { rehearsalSet } from './testkit';

const hw = hardwareFacts(getHardwareProfile('fm1'));
const set = rehearsalSet();
const facts = (fwsc: Uint8Array): PackageFacts => packageFactsJson(analyzePackage(fwsc)) as PackageFacts;
const device = (text: string, port = 'FM-1 Midi', jedec: number | null = null): DeviceIdentity =>
  readDeviceIdentity({ portName: port, reply: decodeIdentityReply(decodeFrame(encodeIdentityReply(text, jedec))!.payload) });
const backup = (over: Partial<BackupFacts> = {}): BackupFacts => ({
  id: 'bk_1', kind: 'reference-package', exists: true, readable: true, parseOk: true, hashOk: true, createdAt: '2026-12-01T10:00:00.000Z',
  identity: 'FM-1_SIM015', product: 'FM-1', family: 'stock', sha256: 'aa'.repeat(32), simulated: true, ...over,
});

/** A context in which every gate passes (simulated device, app-only loader). */
function good(over: Partial<PreflightContext> = {}): PreflightContext {
  const pkg = facts(set.update.fwsc);
  return {
    mode: 'app-only', requestedBy: 'user', simulated: true, hardware: hw, device: device('FM-1_SIM015'), stability: { attempts: 5, replies: 5, identical: true },
    pkg, expectedSha256: pkg.sha256, budget: { verdict: 'ok', detail: 'within budget' }, backup: backup(), lastSuccessfulFlashAt: null,
    romFallbackAcknowledged: true, romTransportAvailable: false, powerAcknowledged: true, ...over,
  };
}
const byId = (checks: Check[], id: string): Check => checks.find((c) => c.id === id)!;

describe('hardware facts come from the profile', () => {
  it('boot head 0x0000–0x4000 is protected; key_mac ends the flash; user storage is known', () => {
    expect(hw.flashBytes).toBe(1048576);
    expect(hw.bootHeadEnd).toBe(0x4000);
    expect(hw.protectedRegions.find((r) => r.kind === 'boot-head')).toMatchObject({ start: 0, end: 0x4000 });
    expect(hw.protectedRegions.some((r) => r.start === 0xff000 && r.end === 0x100000)).toBe(true);
    expect(hw.userStorage).toEqual({ start: 0x7c000, end: 0xff000 });
    expect(hw.usb.rom).toEqual({ vid: 0x4c4a, pid: 0x8057 });
  });
});

describe('preflightChecks', () => {
  it('all gates pass in the baseline, and flashing is allowed', () => {
    const checks = preflightChecks(good());
    expect(checks.filter((c) => c.blocking).map((c) => [c.id, c.status])).toEqual([
      ['device.identity', 'pass'], ['device.hardware', 'pass'], ['package.valid', 'pass'], ['package.sha256', 'pass'], ['package.chip', 'pass'],
      ['package.target', 'pass'], ['layout.fits', 'pass'], ['layout.protected', 'pass'], ['budget', 'pass'], ['connection.stable', 'pass'],
      ['backup.known-good', 'pass'], ['recovery.path', 'pass'], ['power', 'pass'],
    ]);
    expect(preflightVerdict(checks)).toMatchObject({ allowed: true, refusal: null });
    // the backup gate says precisely what a reference package does not contain
    expect(byId(checks, 'backup.known-good').detail).toMatch(/does NOT contain user patches/);
    expect(byId(checks, 'layout.user-data')).toMatchObject({ blocking: false });
    expect(byId(checks, 'recovery.path').detail).toMatch(/MvaveFM1Unbricker.*FM1box cannot do this step itself/);
  });

  const invalid = set.update.fwsc.slice();
  invalid[5000]! ^= 0xff;
  const bigFlash = { ...facts(set.update.fwsc), flashBytes: 0x100000, writeSpan: { start: 0x4000, end: 0x100000, basis: 'source' as const, detail: '' } };

  const table: Array<{ name: string; over: Partial<PreflightContext>; gate: string; status: 'fail' | 'unknown'; code: string; says: RegExp }> = [
    { name: 'no device answers', over: { device: readDeviceIdentity({}) }, gate: 'device.identity', status: 'unknown', code: 'device_not_identified', says: /No device answered/ },
    { name: 'port present but silent', over: { device: readDeviceIdentity({ portName: 'FM-1 Midi' }) }, gate: 'device.identity', status: 'unknown', code: 'device_not_identified', says: /No device answered/ },
    { name: 'device in mask-ROM mode', over: { device: readDeviceIdentity({ usb: { vid: 0x4c4a, pid: 0x8057 } }) }, gate: 'device.identity', status: 'fail', code: 'device_not_identified', says: /mask-ROM download mode/ },
    { name: 'WRONG HARDWARE: another M-VAVE product', over: { device: device('SMK-37 Pro_016', 'USB-Midi') }, gate: 'device.hardware', status: 'fail', code: 'wrong_hardware', says: /Wrong hardware: the device identifies as "SMK-37 Pro"/ },
    { name: 'WRONG HARDWARE: an undocumented flash part', over: { device: device('FM-1_SIM015', 'FM-1 Midi', 0xef4014) }, gate: 'device.hardware', status: 'fail', code: 'wrong_hardware', says: /flash part 0xEF4014/ },
    { name: 'INVALID PACKAGE: a damaged byte breaks a CRC', over: { pkg: packageFactsJson(analyzePackage(invalid)) }, gate: 'package.valid', status: 'fail', code: 'invalid_package', says: /Invalid package \(bad_entry_crc\)/ },
    { name: 'INVALID PACKAGE: not a package at all', over: { pkg: packageFactsJson(analyzePackage(new Uint8Array(4000).fill(7))) }, gate: 'package.valid', status: 'fail', code: 'invalid_package', says: /Invalid package/ },
    { name: 'INVALID PACKAGE: truncated', over: { pkg: packageFactsJson(analyzePackage(set.update.fwsc.subarray(0, 30000))) }, gate: 'package.valid', status: 'fail', code: 'invalid_package', says: /truncated|Invalid package/ },
    { name: 'no package', over: { pkg: null }, gate: 'package.valid', status: 'unknown', code: 'invalid_package', says: /No package/ },
    { name: 'hash differs from the expected one', over: { expectedSha256: '00'.repeat(32) }, gate: 'package.sha256', status: 'fail', code: 'hash_mismatch', says: /SHA-256 mismatch/ },
    { name: 'nobody stated the expected hash', over: { expectedSha256: null }, gate: 'package.sha256', status: 'unknown', code: 'not_verified', says: /nothing states which hash/ },
    { name: 'package for another chip', over: { pkg: { ...facts(set.update.fwsc), chip: 'AC696N' } }, gate: 'package.chip', status: 'fail', code: 'invalid_package', says: /AC696N/ },
    { name: 'package for another product', over: { pkg: { ...facts(set.update.fwsc), product: 'SMK-37 Pro' } }, gate: 'package.target', status: 'fail', code: 'wrong_target', says: /for product "SMK-37 Pro"/ },
    { name: 'stock already runs this version (stock refuses repeats): an intermediate firmware is needed', over: { pkg: facts(set.installed.fwsc), expectedSha256: facts(set.installed.fwsc).sha256 }, gate: 'package.target', status: 'fail', code: 'wrong_target', says: /NO DIRECT PATH.*already runs FM-1_SIM015.*repeat/ },
    { name: 'firmware with an undocumented updater, route not acknowledged', over: { device: device('FM-1_SIM555') }, gate: 'package.target', status: 'unknown', code: 'not_verified', says: /ROUTE NOT ACKNOWLEDGED.*not documented/ },
    { name: 'image larger than the writable flash', over: { pkg: bigFlash }, gate: 'layout.fits', status: 'fail', code: 'layout_does_not_fit', says: /beyond the last writable address 0xFF000/ },
    { name: 'image is not whole sectors', over: { pkg: { ...facts(set.update.fwsc), flashBytes: 0x10100 } }, gate: 'layout.fits', status: 'fail', code: 'layout_does_not_fit', says: /whole number of 4096-byte sectors/ },
    { name: 'flash image without a valid layout', over: { pkg: { ...facts(set.update.fwsc), layoutRecognized: false } }, gate: 'layout.fits', status: 'fail', code: 'layout_does_not_fit', says: /no valid JieLi layout/ },
    { name: 'profile does not establish the flash size', over: { hardware: { ...hw, flashBytes: null } }, gate: 'layout.fits', status: 'unknown', code: 'layout_does_not_fit', says: /does not establish/ },
    { name: 'PROTECTED REGION: the loader rewrites the boot head', over: { pkg: facts(set.headRewriting.fwsc), expectedSha256: facts(set.headRewriting.fwsc).sha256 }, gate: 'layout.protected', status: 'fail', code: 'protected_region', says: /Protected-region write refused.*boot head.*0x00000–0x03FFF/ },
    { name: 'PROTECTED REGION: the image reaches per-unit key_mac', over: { pkg: { ...bigFlash, flashBytes: 0x10000, declaredRegions: [{ name: 'key_mac', start: 0xff000, end: 0x100000 }] } }, gate: 'layout.protected', status: 'fail', code: 'protected_region', says: /per-unit data.*refused in every mode/ },
    { name: 'OVER BUDGET', over: { budget: { verdict: 'over', detail: 'App flash is over budget: 470000 of 453921 bytes.' } }, gate: 'budget', status: 'fail', code: 'over_budget', says: /Over budget: App flash is over budget/ },
    { name: 'no budget verdict', over: { budget: null }, gate: 'budget', status: 'unknown', code: 'not_verified', says: /no verdict/ },
    { name: 'budget unknown (no measured build)', over: { budget: { verdict: 'unknown', detail: 'no current measured build' } }, gate: 'budget', status: 'unknown', code: 'not_verified', says: /no current measured build/ },
    { name: 'connection not tested', over: { stability: null }, gate: 'connection.stable', status: 'unknown', code: 'not_verified', says: /not tested/ },
    { name: 'too few round trips', over: { stability: { attempts: 3, replies: 3, identical: true } }, gate: 'connection.stable', status: 'unknown', code: 'not_verified', says: /Only 3 of the required 5/ },
    { name: 'a round trip was lost', over: { stability: { attempts: 5, replies: 4, identical: true } }, gate: 'connection.stable', status: 'fail', code: 'unstable_connection', says: /4 of 5 identity queries/ },
    { name: 'identity answers differed', over: { stability: { attempts: 5, replies: 5, identical: false } }, gate: 'connection.stable', status: 'fail', code: 'unstable_connection', says: /answers differed/ },
    { name: 'MISSING BACKUP', over: { backup: null }, gate: 'backup.known-good', status: 'fail', code: 'backup_missing', says: /No backup exists/ },
    { name: 'CORRUPT BACKUP: hash mismatch', over: { backup: backup({ hashOk: false, problem: 'SHA-256 of the file does not match the recorded one' }) }, gate: 'backup.known-good', status: 'fail', code: 'backup_corrupt', says: /corrupt or unreadable.*SHA-256/ },
    { name: 'CORRUPT BACKUP: no longer parses', over: { backup: backup({ parseOk: false }) }, gate: 'backup.known-good', status: 'fail', code: 'backup_corrupt', says: /corrupt or unreadable/ },
    { name: 'CORRUPT BACKUP: file gone', over: { backup: backup({ readable: false }) }, gate: 'backup.known-good', status: 'fail', code: 'backup_corrupt', says: /missing or unreadable/ },
    { name: 'STALE BACKUP: older than the last successful flash', over: { lastSuccessfulFlashAt: '2026-12-01T11:00:00.000Z' }, gate: 'backup.known-good', status: 'fail', code: 'backup_stale', says: /stale.*before the last successful flash/ },
    { name: 'backup belongs to real hardware, target is simulated', over: { backup: backup({ simulated: false }) }, gate: 'backup.known-good', status: 'fail', code: 'backup_missing', says: /hardware backup cannot be used for the simulated device/ },
    { name: 'backup of another product', over: { backup: backup({ product: 'SMK-37 Pro' }) }, gate: 'backup.known-good', status: 'fail', code: 'backup_missing', says: /for product "SMK-37 Pro"/ },
    { name: 'ROM fallback not prepared', over: { romFallbackAcknowledged: false }, gate: 'recovery.path', status: 'unknown', code: 'no_recovery_path', says: /operator must confirm/ },
    { name: 'power not confirmed', over: { powerAcknowledged: false }, gate: 'power', status: 'unknown', code: 'not_verified', says: /Battery level cannot be read over MIDI/ },
  ];

  for (const row of table) {
    it(`blocks: ${row.name}`, () => {
      const checks = preflightChecks(good(row.over));
      const c = byId(checks, row.gate);
      expect([c.status, c.blocking]).toEqual([row.status, true]);
      expect(c.detail).toMatch(row.says);
      const v = preflightVerdict(checks);
      expect(v.allowed).toBe(false);
      expect(v.blockers.map((b) => b.id)).toContain(row.gate);
      expect(v.refusal!.code).toBe(row.code);
    });
  }

  it('every blocking gate alone is sufficient to refuse (unknown counts as refusal)', () => {
    const base = preflightChecks(good());
    for (const c of base.filter((x) => x.blocking)) {
      for (const status of ['fail', 'unknown'] as const) {
        const mutated = base.map((x) => (x.id === c.id ? { ...x, status } : x));
        expect(preflightVerdict(mutated).allowed).toBe(false);
      }
    }
    // a non-blocking information check never refuses
    expect(preflightVerdict(base.map((x) => (x.blocking ? x : { ...x, status: 'unknown' as const }))).allowed).toBe(true);
  });

  it('a missing backup also removes the recovery path', () => {
    const checks = preflightChecks(good({ backup: null }));
    expect(byId(checks, 'recovery.path')).toMatchObject({ status: 'fail' });
  });

  it('a hardware target refuses synthetic simulation packages', () => {
    const checks = preflightChecks(good({ simulated: false, backup: backup({ simulated: false }) }));
    expect(byId(checks, 'package.valid')).toMatchObject({ status: 'fail' });
    expect(byId(checks, 'package.valid').detail).toMatch(/synthetic simulation package/);
    expect(preflightVerdict(checks).refusal!.code).toBe('invalid_package');
  });
});

describe('full restore is a separate, stronger mode', () => {
  const pkg = facts(set.headRewriting.fwsc);
  const ctx = (over: Partial<PreflightContext> = {}) => good({ pkg, expectedSha256: pkg.sha256, mode: 'full-restore', ...over });
  const phrase = fullRestorePhrase('FM-1_SIM015');

  it('needs the typed phrase that names the device', () => {
    expect(phrase).toBe('OVERWRITE BOOT HEAD ON FM-1_SIM015');
    expect(byId(preflightChecks(ctx()), 'layout.protected')).toMatchObject({ status: 'fail' });
    expect(byId(preflightChecks(ctx({ fullRestoreConfirmation: 'yes' })), 'layout.protected').detail).toMatch(/typed confirmation/);
    expect(byId(preflightChecks(ctx({ fullRestoreConfirmation: fullRestorePhrase('FM-1_SIM016') })), 'layout.protected').status).toBe('fail');
    const ok = preflightChecks(ctx({ fullRestoreConfirmation: phrase }));
    expect(byId(ok, 'layout.protected')).toMatchObject({ status: 'pass' });
    expect(byId(ok, 'layout.protected').detail).toMatch(/FULL RESTORE confirmed by the operator.*WILL be rewritten/);
    expect(preflightVerdict(ok).allowed).toBe(true);
  });
  it('can never be started by the agent or an extension, even with the phrase', () => {
    for (const requestedBy of ['agent', 'extension', 'system'] as const) {
      const c = byId(preflightChecks(ctx({ fullRestoreConfirmation: phrase, requestedBy })), 'layout.protected');
      expect(c.status).toBe('fail');
      expect(c.detail).toMatch(/only be started by the operator/);
    }
  });
  it('the phrase does not unlock per-unit regions and is ignored in app-only mode', () => {
    const perUnit = { ...pkg, flashBytes: 0x10000, writeSpan: { ...pkg.writeSpan, end: 0x100000 }, declaredRegions: [{ name: 'key_mac', start: 0xff000, end: 0x100000 }] };
    expect(byId(preflightChecks(ctx({ pkg: perUnit, fullRestoreConfirmation: phrase })), 'layout.protected').status).toBe('fail');
    expect(byId(preflightChecks(ctx({ mode: 'app-only', fullRestoreConfirmation: phrase })), 'layout.protected').status).toBe('fail');
  });
});

describe('firmware-family rules', () => {
  const openDevice = (build: string): DeviceIdentity => readDeviceIdentity({
    portName: 'FM-1', reply: decodeIdentityReply(decodeFrame(encodeIdentityReply('FM-1_8000014'))!.payload),
    capability: decodeCapability(decodeFrame(encodeCapabilityReply({ family: 7, state: 0, build }))!.payload),
  });
  const real = (identity: string, family: PackageFacts['family'], sha256 = 'cc'.repeat(32)): PackageFacts => ({ ...facts(set.update.fwsc), identity, family, sha256, product: 'FM-1' });
  const target = (d: DeviceIdentity, p: PackageFacts, buildId?: string) => byId(preflightChecks(good({ simulated: false, backup: backup({ simulated: false }), device: d, pkg: p, expectedSha256: p.sha256, buildId })), 'package.target');

  it('the target gate follows the plan: direct passes, an unrecommended route waits for the acknowledgement, no path refuses', () => {
    const vendor = (identity: string, flashBytes: number, sha256 = 'cc'.repeat(32), family: PackageFacts['family'] = 'stock'): PackageFacts => ({ ...real(identity, family, sha256), loaderKind: 'vendor', loaderSha256: VENDOR_LOADER_SHA256, flashBytes });
    expect(target(device('FM-1_015'), vendor('FM-1_8000014', 0x73000, 'cc'.repeat(32), 'fm1-open')).status).toBe('pass');
    // FM1 Open device
    expect(target(openDevice('11'.repeat(32)), real('FM-1_8000015', 'fm1-open')).detail).toMatch(/none was supplied/);
    expect(target(openDevice('11'.repeat(32)), real('FM-1_8000015', 'fm1-open'), '22'.repeat(32)).status).toBe('pass');
    expect(target(openDevice('22'.repeat(32)), real('FM-1_8000015', 'fm1-open'), '22'.repeat(32)).detail).toMatch(/NOTHING TO DO.*already runs exactly this build/);
    expect(target(openDevice('11'.repeat(32)), real('FM-1_918', 'felucca-family')).detail).toMatch(/NO DIRECT PATH.*armed for.*Go through stock V15 first/);
    expect(target(openDevice('11'.repeat(32)), vendor('FM-1_015', 0x93000, STOCK_V15_SHA256)).status).toBe('pass');
    expect(target(openDevice('11'.repeat(32)), vendor('FM-1_015', 0x93000)).status).toBe('fail'); // a V15 that is not the pinned file
    // an Open-looking identity that did not answer the capability query cannot be armed
    expect(target(device('FM-1_8000014'), real('FM-1_8000015', 'fm1-open'), '22'.repeat(32)).status).toBe('unknown');
    // Felucca family
    expect(target(device('FM-1_918'), vendor('FM-1_015', 0x93000)).status).toBe('pass');
    expect(target(device('FM-1_918'), real('FM-1_919', 'felucca-family')).status).toBe('pass');
    expect(target(device('FM-1_918'), real('FM-1_900', 'felucca-family')).detail).toMatch(/ROUTE NOT ACKNOWLEDGED.*bricked units/);
    expect(byId(preflightChecks(good({ simulated: false, backup: backup({ simulated: false }), device: device('FM-1_918'), pkg: real('FM-1_900', 'felucca-family'), expectedSha256: 'cc'.repeat(32), routeAcknowledged: true })), 'package.target').status).toBe('pass');
  });

  it('a device in an update loader only takes the package that loader belongs to', () => {
    const vendor = (identity: string): PackageFacts => ({ ...real(identity, 'stock'), loaderKind: 'vendor', loaderSha256: VENDOR_LOADER_SHA256 });
    expect(target(device('ota-FM-1_015', 'ota-FM-1'), vendor('FM-1_015')).status).toBe('pass');
    expect(target(device('ota-FM-1_900', 'Felucca Update'), vendor('FM-1_015')).status).toBe('fail');
    expect(target(device('ota-FM-1_900', 'Felucca Update'), { ...real('FM-1_918', 'felucca-family'), loaderKind: 'felucca-family' }).status).toBe('pass');
    expect(target(device('ota-FM-1_015', 'ota-FM-1'), { ...real('FM-1_601', 'unknown'), loaderKind: 'unknown' }).status).toBe('unknown');
  });
});

describe('package facts', () => {
  it('derive the write span from the loader the package carries', () => {
    const app = facts(set.update.fwsc);
    expect(app).toMatchObject({ loaderKind: 'felucca-family', layoutRecognized: true, allCrcOk: true, chip: 'AC791N', identity: 'FM-1_SIM016' });
    expect(app.writeSpan).toMatchObject({ start: 0x4000, basis: 'source' });
    const head = facts(set.headRewriting.fwsc);
    expect(head).toMatchObject({ loaderKind: 'unknown' });
    expect(head.writeSpan).toMatchObject({ start: 0, basis: 'assumed' });
    expect(head.bootHeadSha256).not.toBe(app.bootHeadSha256);
    expect(app.declaredRegions.map((r) => r.name)).toEqual(expect.arrayContaining(['VM', 'BTIF', 'USR', 'key_mac']));
    const open = facts(buildSyntheticFirmware({ identity: 'FM-1_SIM8000014', layout: 'open' }).fwsc);
    expect(open.family).toBe('fm1-open');
    expect(open.declaredRegions.find((r) => r.name === 'USER')).toMatchObject({ start: 0x7c000 });
  });
});

describe('findings of 2026-12-01 (real-hardware identity, read-only ROM helper)', () => {
  it('a read-only ROM helper never satisfies the recovery-path gate on its own', () => {
    const checks = preflightChecks(good({ romFallbackAcknowledged: false, romTransportAvailable: true, simulated: false, backup: backup({ simulated: false }) }));
    expect(byId(checks, 'recovery.path')).toMatchObject({ status: 'unknown' });
    expect(byId(checks, 'recovery.path').detail).not.toMatch(/can read and restore/);
    expect(byId(checks, 'recovery.path').detail).toMatch(/read-only ROM helper can make a full dump first/);
    expect(preflightVerdict(checks).allowed).toBe(false);
  });
  it('the identity read from the attached unit (FM-1_727 on port "Felucca") is Skiff 2.7; without the port hint it stays unknown (Optimist range)', () => {
    const d = device('FM-1_727', 'Felucca');
    expect(d).toMatchObject({ product: 'FM-1', firmwareFamily: 'felucca-family', firmwareName: 'Skiff 2.7 (Felucca fork)', loaderState: 'app', confidence: 'high', version: '727' });
    expect(device('FM-1_727', 'FM-1 Midi')).toMatchObject({ firmwareFamily: 'unknown', firmwareName: 'Optimist (own firmware)' });
    // Skiff -> a Felucca-loader package of another line: the route needs the operator's acknowledgement
    const checks = preflightChecks(good({ device: d, simulated: false, backup: backup({ simulated: false, identity: 'FM-1_727' }) }));
    expect(byId(checks, 'package.target').detail).toMatch(/Skiff 2\.7/);
  });
  it('without a backup, the explicit "no read-back over MIDI" acknowledgement satisfies the backup and recovery gates; a corrupt backup still refuses', () => {
    const ok = preflightChecks(good({ backup: null, noReadbackAcknowledged: true }));
    expect(byId(ok, 'backup.known-good')).toMatchObject({ status: 'pass' });
    expect(byId(ok, 'backup.known-good').detail).toMatch(/NO read-back over MIDI/);
    expect(byId(ok, 'recovery.path').status).toBe('pass');
    expect(byId(preflightChecks(good({ backup: backup({ hashOk: false }), noReadbackAcknowledged: true })), 'backup.known-good').status).toBe('fail');
  });
});
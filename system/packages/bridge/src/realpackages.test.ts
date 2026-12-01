/**
 * Package facts for REAL firmware packages (vendor/ is git-ignored: each case skips with a reason when absent),
 * plus small pure checks that have no better home.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { getHardwareProfile } from '@fm1box/project-model';
import { parseFwsc } from '@fm1box/hub';
import {
  KNOWN_RELEASE_HASHES, READBACK_PATHS, RECOVERY_TREE, STOCK_V15_SHA256, STOCK_V16_SHA256, analyzeImage, decodeFrame, decodeIdentityReply, encodeIdentityReply,
  fullRestorePhrase, planFlash, preflightChecks, preflightVerdict, analyzePackage, describeOverwrite, examineImage, expectedLoaderIdentity,
  hardwareFacts, inspectBackupPayload, observeState, packageFactsJson, readDeviceIdentity, recoveryAfterFailure, verifyBackup, type BackupRecord, type ObservedState,
  type PackageFacts,
} from './index';
import { rehearsalSet } from './testkit';
import { matchAudioInput } from './webmidi';

const systemDir = resolve(__dirname, '../../..');
const find = (rel: string): string | undefined => [resolve(systemDir, 'vendor'), resolve(systemDir, '../vendor')].map((r) => resolve(r, rel)).find((p) => existsSync(p));
const REAL = [
  { rel: 'upstream/m-vave__fm1_open/sdk/firmware/FM-1_015.fwsc', identity: 'FM-1_015', family: 'stock', loaderKind: 'vendor', loaderIdentity: 'ota-FM-1_015', writeStart: 0 },
  { rel: 'hub-samples/felucca-1.8.4/felucca-1.8.4.fwsc', identity: 'FM-1_918', family: 'felucca-family', loaderKind: 'felucca-family', loaderIdentity: 'ota-FM-1_900', writeStart: 0x4000 },
  { rel: 'hub-samples/sloop-2.8.5/sloop-2.8.5.fwsc', identity: 'FM-1_900', family: 'felucca-family', loaderKind: 'felucca-family', loaderIdentity: 'ota-FM-1_900', writeStart: 0x4000 },
  { rel: 'hub-samples/dinghy-0.6.1/dinghy-0.6.1.fwsc', identity: 'FM-1_996', family: 'felucca-family', loaderKind: 'felucca-family', loaderIdentity: 'ota-FM-1_900', writeStart: 0x4000 },
];
const hw = hardwareFacts(getHardwareProfile('fm1'));

describe('real packages', () => {
  for (const c of REAL) {
    const path = find(c.rel);
    it.skipIf(!path)(`${c.identity}: loader kind, write span and layout${path ? '' : ` [SKIPPED: vendor/${c.rel} is absent — vendor/ is git-ignored]`}`, () => {
      const bytes = new Uint8Array(readFileSync(path!));
      const p = packageFactsJson(analyzePackage(bytes)) as PackageFacts;
      expect(p).toMatchObject({ ok: true, identity: c.identity, family: c.family, loaderKind: c.loaderKind, allCrcOk: true, layoutRecognized: true, chip: 'AC791N', product: 'FM-1' });
      expect(p.writeSpan.start).toBe(c.writeStart);
      expect(expectedLoaderIdentity(p)).toBe(c.loaderIdentity);
      const o = describeOverwrite(p, hw);
      expect(o.overwrites.join(' ').includes('BOOT HEAD')).toBe(c.writeStart === 0);
      expect(inspectBackupPayload(bytes)).toMatchObject({ ok: true, kind: 'reference-package', identity: c.identity });
    });
  }
  const stock = find(REAL[0]!.rel);
  it.skipIf(!stock)(`stock V15: file and boot-head hashes equal the published ones${stock ? '' : ' [SKIPPED: stock V15 package absent]'}`, () => {
    const bytes = new Uint8Array(readFileSync(stock!));
    const p = packageFactsJson(analyzePackage(bytes)) as PackageFacts;
    expect(p.sha256).toBe(STOCK_V15_SHA256);
    // independent constants from the MIT unbricker (fm1_unbrick.py:116-131)
    expect(p.bootHeadSha256).toBe(KNOWN_RELEASE_HASHES.find((k) => k.identity === 'FM-1_015' && k.what === 'boot-head')!.sha256);
    const ex = examineImage(parseFwsc(bytes).flashRaw);
    expect(ex.matches.map((m) => m.detail)).toEqual(expect.arrayContaining([expect.stringMatching(/boot-head hash equals the published M-VAVE stock V15/), expect.stringMatching(/firmware-0x4000-0x92FFF hash equals/)]));
    expect(ex.best).toMatchObject({ identity: 'FM-1_015', match: 'hash-table' });
  });
});

describe('the attached unit’s first flash, planned with the real packages (Skiff 2.7.2 -> stock V16)', () => {
  const skiffPath = find('firmware-sources/fm1-editor/skiff-v2.7.2/skiff-2.7.2.fwsc');
  const v16Path = find('firmware-sources/m-vave/fm-1-V16/FM-1.fwsc');
  const openPath = find('firmware-sources/fm1-editor/official-open-V14/_extracted/_workbench_embedded/FM-1_8000014.fwsc');
  const skiffUnit = readDeviceIdentity({ portName: 'Felucca', reply: decodeIdentityReply(decodeFrame(encodeIdentityReply('FM-1_727'))!.payload) });
  it.skipIf(!skiffPath || !v16Path)(`real Skiff 2.7.2 and V16 facts; the planner and every gate for FM-1_727 -> FM-1_016${skiffPath && v16Path ? '' : ' [SKIPPED: vendor packages absent]'}`, () => {
    const skiff = packageFactsJson(analyzePackage(new Uint8Array(readFileSync(skiffPath!)))) as PackageFacts;
    const v16 = packageFactsJson(analyzePackage(new Uint8Array(readFileSync(v16Path!)))) as PackageFacts;
    expect(skiff).toMatchObject({ identity: 'FM-1_727', family: 'felucca-family', loaderKind: 'felucca-family', loaderIdentityHint: 'ota-FM-1_727', flashBytes: 0x93000 });
    expect(v16).toMatchObject({ identity: 'FM-1_016', family: 'stock', loaderKind: 'vendor', flashBytes: 0xa9000, sha256: STOCK_V16_SHA256 });
    const plan = planFlash(skiffUnit, v16);
    expect(plan).toMatchObject({ feasibility: 'direct', entry: 'legacy', expectedLoaderIdentity: 'ota-FM-1_015', risk: { class: 'boot-head-rewrite', mode: 'full-restore' }, requiresRouteAcknowledgement: false });
    // the update of Skiff itself (same line) is app-area only
    expect(planFlash(skiffUnit, skiff)).toMatchObject({ feasibility: 'direct', risk: { class: 'app-area' }, expectedLoaderIdentity: 'ota-FM-1_727' });
    // every gate, as the operator will run them: hardware, full restore, the Skiff package as backup
    const checks = preflightChecks({
      mode: 'full-restore', fullRestoreConfirmation: fullRestorePhrase('FM-1_727'), requestedBy: 'user', simulated: false, hardware: hw, device: skiffUnit,
      stability: { attempts: 5, replies: 5, identical: true }, pkg: v16, expectedSha256: STOCK_V16_SHA256, budget: { verdict: 'not-applicable', detail: 'official release' },
      backup: { id: 'bk', kind: 'reference-package', exists: true, readable: true, parseOk: true, hashOk: true, createdAt: '2026-12-01T10:00:00Z', identity: 'FM-1_727', product: 'FM-1', family: 'felucca-family', sha256: skiff.sha256, simulated: false },
      lastSuccessfulFlashAt: null, romFallbackAcknowledged: true, romTransportAvailable: false, powerAcknowledged: true,
    });
    expect(checks.filter((c) => c.blocking && c.status !== 'pass').map((c) => `${c.id}: ${c.detail}`)).toEqual([]);
    expect(preflightVerdict(checks).allowed).toBe(true);
    // in app-only mode the boot-head write is refused
    expect(preflightVerdict(preflightChecks({ ...({} as never), mode: 'app-only', requestedBy: 'user', simulated: false, hardware: hw, device: skiffUnit, stability: { attempts: 5, replies: 5, identical: true }, pkg: v16, expectedSha256: STOCK_V16_SHA256, budget: { verdict: 'not-applicable', detail: '' }, backup: null, noReadbackAcknowledged: true, lastSuccessfulFlashAt: null, romFallbackAcknowledged: true, romTransportAvailable: false, powerAcknowledged: true })).refusal!.code).toBe('protected_region');
  });
  it.skipIf(!openPath)('real FM1 Open V14 from Skiff: no direct path (Skiff refuses flash.bin 0x73000), the plan goes through stock V15', () => {
    const open = packageFactsJson(analyzePackage(new Uint8Array(readFileSync(openPath!)))) as PackageFacts;
    expect(open).toMatchObject({ family: 'fm1-open', loaderKind: 'vendor', flashBytes: 0x73000 });
    expect(planFlash(skiffUnit, open)).toMatchObject({ feasibility: 'via-intermediate', hops: [{ needs: { kind: 'stock-v15', sha256: STOCK_V15_SHA256 } }, { needs: { kind: 'this-package' } }] });
  });
});

describe('image analysis and backups (pure)', () => {
  const set = rehearsalSet();
  it('a 1 MiB dump with a valid layout is a full-flash backup; garbage of that size is not', () => {
    const dump = new Uint8Array(0x100000).fill(0xff);
    dump.set(parseFwsc(set.installed.fwsc).flashRaw, 0);
    expect(inspectBackupPayload(dump)).toMatchObject({ ok: true, kind: 'full-flash-dump' });
    expect(analyzeImage(dump)).toMatchObject({ bootHeadValid: true, appValid: true, chipKey: '0x980F', appAreaEnd: 0x10000 });
    expect(inspectBackupPayload(new Uint8Array(0x100000))).toMatchObject({ ok: false, code: 'not_a_flash_image' });
    const half = dump.slice();
    half.fill(0xff, 0x6000, 0x8000);
    expect(analyzeImage(half)).toMatchObject({ bootHeadValid: true, appValid: false });
    const ex = examineImage(half, [{ name: 'installed', identity: 'FM-1_SIM015', sha256: 'x', flashRaw: parseFwsc(set.installed.fwsc).flashRaw }]);
    expect(ex.best).toMatchObject({ match: 'similar', bootHeadEqual: true });
    expect(ex.best!.similarity).toBeGreaterThan(0.8);
  });
  it('verifyBackup names what is wrong', () => {
    const check = inspectBackupPayload(set.installed.fwsc);
    const record: BackupRecord = {
      schema: 1, id: 'bk_t', kind: 'reference-package', deviceKey: 'k', device: { identityText: 'FM-1_SIM015', product: 'FM-1', family: 'stock', portName: null }, file: 'package.fwsc',
      sha256: check.sha256, size: set.installed.fwsc.length, identity: 'FM-1_SIM015', createdAt: '2026-12-01T00:00:00Z', source: 'simulation', simulated: true, label: '', preserves: [], doesNotPreserve: [],
    };
    expect(verifyBackup(record, set.installed.fwsc)).toMatchObject({ readable: true, parseOk: true, hashOk: true });
    expect(verifyBackup(record, null)).toMatchObject({ readable: false, problem: expect.stringMatching(/missing or unreadable/) });
    const bad = set.installed.fwsc.slice();
    bad[7000]! ^= 1;
    expect(verifyBackup(record, bad)).toMatchObject({ hashOk: false, problem: expect.stringMatching(/SHA-256/) });
    expect(verifyBackup({ ...record, kind: 'full-flash-dump' }, set.installed.fwsc)).toMatchObject({ parseOk: false });
  });
});

describe('recovery tree and read-back table', () => {
  it('every state has a step, every "next" leads to a state, and nothing claims hardware validation', () => {
    const states = Object.keys(RECOVERY_TREE) as ObservedState[];
    expect([...states].sort()).toEqual(['app-running', 'app-unexpected-firmware', 'mask-rom', 'nothing-on-usb', 'port-silent', 'unknown-flash-part', 'update-loader', 'wrong-product']);
    for (const s of states) {
      const step = RECOVERY_TREE[s];
      expect(step.state).toBe(s);
      expect(step.sources.length).toBeGreaterThan(0);
      for (const n of step.next) expect(n.state === 'done' || n.state in RECOVERY_TREE).toBe(true);
    }
    expect(RECOVERY_TREE['mask-rom'].meaning).toMatch(/sandboxed renderer cannot issue/);
    expect(READBACK_PATHS.find((p) => p.id === 'sysex-update')!.status).toBe('impossible');
  });
  it('observes the state from what answered', () => {
    expect(observeState({ identity: null, matchingPorts: 0 })).toBe('nothing-on-usb');
    expect(observeState({ identity: readDeviceIdentity({ portName: 'FM-1 Midi' }), matchingPorts: 1 })).toBe('port-silent');
    expect(observeState({ identity: null, matchingPorts: 0, romDiskSeen: true })).toBe('mask-rom');
    expect(recoveryAfterFailure({ kind: 'timeout', message: '', phase: 'stage2', stage: 2, deviceState: 'app-area-partially-written', nextStep: 'x' })).toEqual({ firstCheck: 'update-loader', advice: 'x' });
  });
  it('pairs the audio input by label, and only when it is unambiguous', () => {
    const devs = [{ kind: 'audioinput', label: 'FM-1 Audio', deviceId: 'a' }, { kind: 'audioinput', label: 'Webcam', deviceId: 'b' }, { kind: 'audiooutput', label: 'FM-1 Audio', deviceId: 'c' }];
    expect(matchAudioInput('FM-1 Midi', devs)).toEqual({ deviceId: 'a', label: 'FM-1 Audio' });
    expect(matchAudioInput('FM-1 Midi', [...devs, { kind: 'audioinput', label: 'FM-1 (2)', deviceId: 'd' }])).toBeNull();
    expect(matchAudioInput('FM-1 Midi', [{ kind: 'audioinput', label: '', deviceId: 'a' }])).toBeNull(); // labels hidden without permission
    expect(matchAudioInput(null, devs)).toBeNull();
  });
});

describe('package purity and ownership', () => {
  it('the pure entry and everything it exports import no node:, electron or react and touch no DOM globals', () => {
    const pure = ['index', 'protocol', 'identity', 'sha256', 'package', 'engine', 'gates', 'recovery', 'extract', 'backup', 'synthetic', 'simdevice', 'simulate', 'services'];
    for (const name of pure) {
      const src = readFileSync(resolve(__dirname, `${name}.ts`), 'utf8');
      expect([name, /from '(node:[^']+|electron|react[^']*|fs|path)'/.test(src)]).toEqual([name, false]);
      expect([name, /\b(document|window|navigator)\./.test(src)]).toEqual([name, false]);
    }
  });
  it('the pure entry never reaches the ROM helper\'s node or UI parts; node.ts uses only its pure modules', () => {
    // romhelper/ is the TypeScript side of the native ROM helper (docs/device-io-design.md §4), owned by this package.
    expect(existsSync(resolve(__dirname, 'romhelper'))).toBe(true);
    const index = readFileSync(resolve(__dirname, 'index.ts'), 'utf8');
    expect(index).not.toMatch(/romhelper\/(node|ui|supervisor|loader-store)/);
    const node = readFileSync(resolve(__dirname, 'node.ts'), 'utf8');
    for (const m of node.matchAll(/from '\.\/romhelper\/([a-z-]+)'/g)) expect(['dumpmap', 'protocol', 'errors', 'consent', 'index']).toContain(m[1]);
    for (const f of readdirSync(__dirname).filter((x) => /\.(ts|tsx)$/.test(x) && !/\.test\./.test(x))) {
      expect([f, /from '\.\/romhelper\/(testkit|sim-transport)'/.test(readFileSync(resolve(__dirname, f), 'utf8'))]).toEqual([f, false]);
    }
  });
});

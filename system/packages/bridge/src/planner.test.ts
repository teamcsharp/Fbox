/**
 * Cross-firmware planner: every (device state -> package) pair of the transition matrix, with the route, entry,
 * risk class and refusal the vendored sources support. Pure (no simulator); crossflash.test.ts drives the routes
 * through the engine and the simulated device.
 */
import { describe, expect, it } from 'vitest';
import {
  STOCK_V15_SHA256, STOCK_V16_SHA256, VENDOR_LOADER_SHA256, analyzePackage, decodeCapability, decodeFrame, decodeIdentityReply, encodeCapabilityReply,
  encodeIdentityReply, firmwareLineOf, interpretStage1Stop, packageFactsJson, planFlash, readDeviceIdentity, updaterOf,
  type DeviceIdentity, type FlashPlan, type PackageFacts,
} from './index';
import { rehearsalSet } from './testkit';

const set = rehearsalSet();
const base = packageFactsJson(analyzePackage(set.update.fwsc)) as PackageFacts;
const dev = (text: string, port = 'FM-1 Midi'): DeviceIdentity => readDeviceIdentity({ portName: port, reply: decodeIdentityReply(decodeFrame(encodeIdentityReply(text))!.payload) });
const open = (build = '11'.repeat(32)): DeviceIdentity => readDeviceIdentity({
  portName: 'FM-1', reply: decodeIdentityReply(decodeFrame(encodeIdentityReply('FM-1_8000014'))!.payload),
  capability: decodeCapability(decodeFrame(encodeCapabilityReply({ family: 7, state: 0, build }))!.payload),
});
const pkg = (identity: string, family: PackageFacts['family'], loaderKind: PackageFacts['loaderKind'], flashBytes: number, sha256 = 'cc'.repeat(32), hint: string | null = null): PackageFacts => ({
  ...base, identity, family, loaderKind, flashBytes, sha256, product: 'FM-1', loaderIdentityHint: hint, loaderSha256: loaderKind === 'vendor' ? VENDOR_LOADER_SHA256 : 'dd'.repeat(32),
});

// real-package facts (sizes and loaders as measured on the vendored packages, realpackages.test.ts)
const P = {
  v15: pkg('FM-1_015', 'stock', 'vendor', 0x93000, STOCK_V15_SHA256),
  v16: pkg('FM-1_016', 'stock', 'vendor', 0xa9000, STOCK_V16_SHA256),
  open14: pkg('FM-1_8000014', 'fm1-open', 'vendor', 0x73000),
  felucca: pkg('FM-1_918', 'felucca-family', 'felucca-family', 0x93000, 'cc'.repeat(32), 'ota-FM-1_900'),
  felucca19: pkg('FM-1_919', 'felucca-family', 'felucca-family', 0x93000, 'cc'.repeat(32), 'ota-FM-1_900'),
  skiff28: pkg('FM-1_728', 'felucca-family', 'felucca-family', 0x93000, 'cc'.repeat(32), 'ota-FM-1_728'),
  bigApp: pkg('FM-1_6010000', 'unknown', 'felucca-family', 0xe0000),
  unknownLoader: pkg('FM-1_555', 'unknown', 'unknown', 0x93000),
};
const D = {
  stock15: dev('FM-1_015'), stock16: dev('FM-1_016'), open: open(),
  felucca18: dev('FM-1_918', 'Felucca'), felucca15: dev('FM-1_915', 'Felucca'), skiff: dev('FM-1_727', 'Felucca'), sloop: dev('FM-1_900', 'Felucca'),
  other: dev('FM-1_555'), optimistOrSkiff: dev('FM-1_727', 'FM-1 Midi'),
  ota15: dev('ota-FM-1_015', 'ota-FM-1'), ota900: dev('ota-FM-1_900', 'Felucca Update'),
  rom: readDeviceIdentity({ usb: { vid: 0x4c4a, pid: 0x8057 } }), nothing: readDeviceIdentity({}),
};

type Row = [keyof typeof D, keyof typeof P, FlashPlan['feasibility'], { entry?: FlashPlan['entry']; risk?: FlashPlan['risk']['class']; ack?: boolean; says?: RegExp; buildId?: string }];
const MATRIX: Row[] = [
  // stock -> anything: stock accepts every well-formed FM-1 package except a repeat of its own version
  ['stock15', 'v15', 'via-intermediate', { says: /repeat of the installed version/ }],
  ['stock15', 'v16', 'direct', { entry: 'legacy', risk: 'boot-head-rewrite', ack: false }],
  ['stock16', 'v15', 'direct', { entry: 'legacy', risk: 'boot-head-rewrite', says: /garbage presets/ }],
  ['stock16', 'v16', 'via-intermediate', { says: /already runs FM-1_016/ }],
  ['stock15', 'open14', 'direct', { entry: 'legacy', risk: 'boot-head-rewrite' }],
  ['stock15', 'felucca', 'direct', { entry: 'legacy', risk: 'app-area', ack: false }],
  ['stock16', 'skiff28', 'direct', { entry: 'legacy', risk: 'app-area', ack: false }],
  ['stock15', 'bigApp', 'direct', { entry: 'legacy', risk: 'app-area' }],
  ['stock15', 'unknownLoader', 'direct', { risk: 'unknown-loader', ack: true }],
  // FM1 Open: armed builds and the pinned V15 only
  ['open', 'v15', 'direct', { entry: 'tagged', risk: 'boot-head-rewrite' }],
  ['open', 'v16', 'via-intermediate', { says: /Go through stock V15 first/ }],
  ['open', 'open14', 'direct', { entry: 'tagged', buildId: '22'.repeat(32) }],
  ['open', 'open14', 'none', { says: /none was supplied/ }],
  ['open', 'open14', 'nothing-to-do', { buildId: '11'.repeat(32), says: /already runs exactly this build/ }],
  ['open', 'felucca', 'via-intermediate', { says: /armed for/ }],
  ['open', 'unknownLoader', 'via-intermediate', {}],
  // Felucca 1.7+: own loader, or any writer with a bootable boot area
  ['felucca18', 'v15', 'direct', { entry: 'legacy', risk: 'boot-head-rewrite', says: /boot area is one the FM-1 boots/ }],
  ['felucca18', 'v16', 'direct', { risk: 'boot-head-rewrite' }],
  ['felucca18', 'open14', 'direct', { risk: 'boot-head-rewrite' }],
  ['felucca18', 'felucca19', 'direct', { risk: 'app-area', ack: false }],
  ['felucca18', 'skiff28', 'direct', { risk: 'app-area', ack: true, says: /bricked units/ }],
  ['felucca18', 'unknownLoader', 'direct', { risk: 'unknown-loader', ack: true }],
  // Felucca < 1.7: the boot head must equal the unit's
  ['felucca15', 'v16', 'direct', { risk: 'boot-head-rewrite', says: /refuses with -5/ }],
  ['felucca15', 'unknownLoader', 'via-intermediate', { says: /-7/ }],
  // Skiff (the attached unit): equal head, size rule, official or own loader only
  ['skiff', 'v16', 'direct', { entry: 'legacy', risk: 'boot-head-rewrite', ack: false, says: /refuses with -5/ }],
  ['skiff', 'v15', 'direct', { risk: 'boot-head-rewrite', says: /USR image over Skiff's pattern pool/ }],
  ['skiff', 'open14', 'via-intermediate', { says: /0x73000.*-15/ }],
  ['skiff', 'felucca', 'direct', { risk: 'app-area', ack: true }],
  ['skiff', 'skiff28', 'direct', { risk: 'app-area', ack: false }],
  ['skiff', 'bigApp', 'via-intermediate', { says: /exactly 0x93000/ }],
  ['skiff', 'unknownLoader', 'via-intermediate', { says: /-7/ }],
  // other Felucca-family lines: head rule undocumented
  ['sloop', 'v16', 'direct', { risk: 'boot-head-rewrite', says: /-5/ }],
  ['sloop', 'felucca', 'direct', { ack: true }],
  // firmware with an undocumented updater: the hub's generic route, acknowledged
  ['other', 'v16', 'direct', { entry: 'legacy', risk: 'boot-head-rewrite', ack: true }],
  ['other', 'felucca', 'direct', { risk: 'app-area', ack: true }],
  ['other', 'unknownLoader', 'direct', { risk: 'unknown-loader', ack: true }],
  ['optimistOrSkiff', 'v16', 'direct', { ack: true, says: /cannot tell which/ }],
  // update loaders finish their own package only
  ['ota15', 'v15', 'direct', { entry: 'loader' }],
  ['ota15', 'felucca', 'none', { says: /not FM-1_918's loader/ }],
  ['ota900', 'felucca', 'direct', { entry: 'loader' }],
  ['ota900', 'v16', 'none', {}],
  // no MIDI
  ['rom', 'v16', 'none', { says: /mask-ROM.*MvaveFM1Unbricker/ }],
  ['nothing', 'v16', 'none', { says: /No firmware or loader answered/ }],
];

const text = (p: FlashPlan): string => [p.refusal?.reason, p.refusal?.action, p.routeWarning, ...p.mayRefuse, ...p.dataLoss].join(' ');

describe('planFlash: the transition matrix', () => {
  for (const [d, k, feasibility, want] of MATRIX) {
    it(`${d} -> ${k}: ${feasibility}${want.entry ? `, ${want.entry}` : ''}${want.risk ? `, ${want.risk}` : ''}${want.ack ? ', route acknowledgement' : ''}`, () => {
      const plan = planFlash(D[d], P[k], { buildId: want.buildId ?? null });
      expect(plan.feasibility).toBe(feasibility);
      if (want.entry) expect(plan.entry).toBe(want.entry);
      if (want.risk) expect(plan.risk.class).toBe(want.risk);
      if (want.ack !== undefined) expect(plan.requiresRouteAcknowledgement).toBe(want.ack);
      if (want.says) expect(text(plan)).toMatch(want.says);
      // every plan states a recovery path; a refusal always names an action
      expect(plan.recovery.steps.length).toBeGreaterThan(0);
      if (feasibility !== 'direct') expect(plan.refusal?.action.length).toBeGreaterThan(10);
      if (feasibility === 'direct') {
        expect(plan.steps.map((s) => s.id)).toEqual(expect.arrayContaining(['transfer', 'verify', 'reboot', 'verify-identity']));
        expect(plan.operatorActions.join(' ')).toMatch(/Click Flash: that one click is the approval for this one attempt/);
        expect(plan.risk.mode).toBe(plan.risk.class === 'app-area' ? 'app-only' : 'full-restore');
      }
      if (feasibility === 'via-intermediate') expect(plan.hops.at(-1)!.needs.kind).toBe('this-package');
    });
  }
});

describe('planFlash: the attached unit (Skiff 2.7, FM-1_727 on "Felucca") back to stock V16', () => {
  it('direct, legacy entry, full restore, M-VAVE loader ota-FM-1_015, the head check named, Skiff data loss named', () => {
    const plan = planFlash(D.skiff, P.v16);
    expect(plan).toMatchObject({
      route: 'felucca-equal-head->stock', feasibility: 'direct', entry: 'legacy', expectedLoaderIdentity: 'ota-FM-1_015',
      from: { identity: 'FM-1_727', line: { id: 'skiff', name: 'Skiff 2.7' }, updater: 'felucca-equal-head' },
      to: { identity: 'FM-1_016', line: { id: 'stock' }, loader: 'vendor', flashBytes: 0xa9000 },
      risk: { class: 'boot-head-rewrite', mode: 'full-restore' }, requiresRouteAcknowledgement: false,
    });
    expect(plan.steps.map((s) => s.id)).toEqual(['identify', 'enter-loader', 'await-loader', 'transfer', 'verify', 'reboot', 'verify-identity']);
    expect(plan.mayRefuse.join(' ')).toMatch(/ran V16 before Skiff goes back to V16/);
    expect(plan.operatorActions.join(' ')).toMatch(/This route needs FULL RESTORE: the boot head of FM-1_727 will be written/);
    expect(plan.operatorActions.join(' ')).toMatch(/OCT− and OCT\+ for 5 s/);
    expect(plan.dataLoss.join(' ')).toMatch(/Reset Patches/);
    expect(plan.recovery.summary).toMatch(/Full-restore route/);
  });
  it('a stage-1 stop is interpreted from where Skiff stopped reading', () => {
    const plan = planFlash(D.skiff, P.v16);
    expect(interpretStage1Stop(plan, 2)).toMatch(/before 2\.0\.2/);
    expect(interpretStage1Stop(plan, 20)).toMatch(/boot head is not the one on this unit.*FM-1_015\.fwsc \(V15\)/);
    expect(interpretStage1Stop(planFlash(D.skiff, P.v15), 20)).toMatch(/V16 \(FM-1_016\)/);
    expect(interpretStage1Stop(plan, 300)).toBeNull();
  });
});

describe('lines and updaters', () => {
  it('reads each firmware line, and the Skiff / Optimist collision by the port name', () => {
    expect(firmwareLineOf('FM-1_016')).toMatchObject({ id: 'stock', name: 'M-VAVE stock V16' });
    expect(firmwareLineOf('FM-1_8000014')).toMatchObject({ id: 'fm1-open' });
    expect(firmwareLineOf('FM-1_918')).toMatchObject({ id: 'felucca' });
    expect(firmwareLineOf('FM-1_996')).toMatchObject({ id: 'fm1-99x', name: 'Dinghy' });
    expect(firmwareLineOf('FM-1_727', { portName: 'Felucca' })).toMatchObject({ id: 'skiff', name: 'Skiff 2.7' });
    expect(firmwareLineOf('FM-1_727', { loaderKind: 'felucca-family' })).toMatchObject({ id: 'skiff' });
    expect(firmwareLineOf('FM-1_727')).toMatchObject({ family: 'unknown' });
    expect(firmwareLineOf('FM-1_SIM728', { loaderKind: 'felucca-family' })).toMatchObject({ id: 'skiff' });
    expect(updaterOf(D.skiff).kind).toBe('felucca-equal-head');
    expect(updaterOf(D.felucca18).kind).toBe('felucca-bootable-head');
    expect(updaterOf(D.sloop).kind).toBe('felucca-head-unknown');
    expect(updaterOf(D.other).kind).toBe('other-app');
  });
  it('a real Skiff package is felucca-family with its own loader identity', () => {
    expect(P.skiff28.family).toBe('felucca-family');
    expect(planFlash(D.skiff, P.skiff28).expectedLoaderIdentity).toBe('ota-FM-1_728');
  });
});

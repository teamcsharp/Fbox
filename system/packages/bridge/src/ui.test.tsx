import { renderToString } from 'react-dom/server';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDialog, listPanels, listRendererServices, listWorkbenchTabs } from '@fm1box/editor/ui';
import { getHardwareProfile } from '@fm1box/project-model';
import { RECOVERY_TREE, analyzePackage, hardwareFacts, packageFactsJson, preflightChecks, preflightVerdict, readDeviceIdentity, type ObservedState } from './index';
import { rehearsalSet } from './testkit';
import { DeployTab, DeviceCard, DevicePanel, EMPTY_FORM, GateTable, PlanView, RecoveryDocView, RecoveryStepView, bridgeCss, libraryBlobPath, registerBridgeUi, sameLineCandidates, stockCandidates, useBridgeUi, type DeviceInfo, type GateView, type PickablePackage } from './ui';
import { STOCK_V15_SHA256, STOCK_V16_SHA256, decodeFrame, decodeIdentityReply, encodeIdentityReply, planFlash, type PackageFacts } from './index';

const device: DeviceInfo = {
  simulated: false, identity: 'FM-1_015', product: 'FM-1', firmwareFamily: 'stock', firmwareName: 'M-VAVE stock', version: '015', loaderState: 'app', confidence: 'high',
  hardwareRevisionHints: ['flash part: not reported over MIDI by this firmware'], notes: [], midi: { inputId: 'i1', outputId: 'o1', portName: 'FM-1 Midi' }, audioInputLabel: 'FM-1 Audio', state: 'app-running',
};

function gates(): GateView {
  const set = rehearsalSet();
  const pkg = packageFactsJson(analyzePackage(set.headRewriting.fwsc));
  const checks = preflightChecks({
    mode: 'app-only', requestedBy: 'user', simulated: true, hardware: hardwareFacts(getHardwareProfile('fm1')), device: readDeviceIdentity({}), stability: null, pkg,
    expectedSha256: null, budget: null, backup: null, lastSuccessfulFlashAt: null, romFallbackAcknowledged: false, romTransportAvailable: false, powerAcknowledged: false,
  });
  const v = preflightVerdict(checks);
  return { simulated: true, allowed: v.allowed, refusal: v.refusal, checks, package: null, overwrites: ['the BOOT HEAD 0x00000–0x03FFF'], notPreserved: ['user patches'], fullRestore: true, note: 'SIMULATION: no hardware is involved.' };
}

beforeEach(() => {
  useBridgeUi.setState({ tab: 'device', sim: null, busy: null, error: null, device: null, backups: [], gates: null, progress: null, outcome: null, boot: null, recoveryState: null, recoveryDoc: null, library: { items: [], error: null }, form: { ...EMPTY_FORM } });
});

describe('bridge UI', () => {
  it('registers the Device panel in the deployment workspace and the Web MIDI renderer services', () => {
    registerBridgeUi();
    registerBridgeUi(); // idempotent
    expect(listPanels().find((p) => p.id === 'bridge.device')).toMatchObject({ title: 'Device', location: 'right', workspaces: ['deployment'] });
    expect(listRendererServices()).toEqual(expect.arrayContaining(['bridge.scan', 'bridge.identify', 'bridge.stability', 'bridge.flash', 'bridge.cancel', 'bridge.probe']));
    expect(bridgeCss).toMatch(/\.fm-bridge-sim-banner/);
  });

  it('renders the hardware panel: not-validated notice, no simulation banner', () => {
    useBridgeUi.setState({ device });
    const html = renderToString(<DevicePanel />);
    expect(html).toContain('data-mode="hardware"');
    expect(html).not.toContain('bridge-sim-banner');
    expect(html).toMatch(/NOT validated on hardware by fBox as of 2026-12-01/);
    expect(html).toContain('FM-1_015');
    expect(html).toContain('FM-1 Audio');
    expect(html).toContain('Rehearse with simulated device');
  });

  it('rehearsal mode is unmistakable', () => {
    useBridgeUi.setState({ sim: { sim: 'sim1', packages: { update: { path: '/x/update.fwsc', sha256: 'ab'.repeat(32), identity: 'FM-1_SIM016' } } }, device: { ...device, simulated: true, identity: 'FM-1_SIM015' }, tab: 'flash' });
    const html = renderToString(<DevicePanel />);
    expect(html).toContain('data-mode="simulation"');
    expect(html).toContain('bridge-sim-banner');
    expect(html).toMatch(/No hardware is touched/);
    expect(html).toContain('Flash the SIMULATED device');
    expect(html).not.toContain('asks for approval');
  });

  it('shows the gate table with the specific refusal, and the flash button stays disabled', () => {
    useBridgeUi.setState({ tab: 'flash', device, gates: gates() });
    const html = renderToString(<DevicePanel />);
    expect(html).toContain('data-testid="bridge-gates"');
    expect(html).toMatch(/data-gate="backup\.known-good" data-status="fail"/);
    expect(html).toMatch(/data-gate="power" data-status="unknown"/);
    expect(html).toContain('Flashing is not possible');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*data-testid="bridge-flash-button"|data-testid="bridge-flash-button"[^>]*disabled=""/);
    expect(renderToString(<GateTable gates={null} />)).toContain('Run the pre-flight checks');
  });

  it('states exactly what a backup is and is not', () => {
    useBridgeUi.setState({ tab: 'backups', backups: [{ id: 'bk_1', kind: 'reference-package', identity: 'FM-1_015', deviceIdentity: 'FM-1_015', sha256: 'cd'.repeat(32), createdAt: '2026-12-01T10:00:00Z', label: 'bench', doesNotPreserve: 'user patches' }] });
    const html = renderToString(<DevicePanel />);
    expect(html).toMatch(/cannot read the flash/);
    expect(html).toMatch(/does <strong>not<\/strong> contain your\s+patches, projects, samples or settings/);
    expect(html).toContain('never exported with a project');
    expect(html).toContain('Restore… (asks for approval)');
  });

  it('renders every recovery step and the feasibility statement', () => {
    for (const state of Object.keys(RECOVERY_TREE) as ObservedState[]) {
      const html = renderToString(<RecoveryStepView step={RECOVERY_TREE[state]} />);
      expect(html).toContain(`data-state="${state}"`);
      expect(html).toContain('docs/recovery.md');
    }
    useBridgeUi.setState({ tab: 'recovery', recoveryState: 'mask-rom' });
    const html = renderToString(<DevicePanel />);
    expect(html).toContain('MvaveFM1Unbricker');
    expect(html).toMatch(/WebUSB refuses to claim mass-storage interfaces/);
    expect(renderToString(<DeviceCard device={null} />)).toContain('No device identified yet');
  });
  it('registers the Deploy workbench tab and the read-only extraction dialog', () => {
    registerBridgeUi();
    expect(listWorkbenchTabs().find((t) => t.id === 'bridge.deploy')).toMatchObject({ title: 'Deploy' });
    expect(listWorkbenchTabs().find((t) => t.id === 'bridge.deploy')!.appliesTo!({ capability: 'docs-only' })).toBe(false);
    expect(getDialog('bridge.romExtract')).toBeTruthy();
    expect(bridgeCss).toMatch(/\.fm-romx/);
    const html = renderToString(<DeployTab firmwareId="felucca" />);
    expect(html).toContain('data-testid="bridge-deploy-tab"');
    expect(html).toMatch(/opens the one-click flash dialog/);
    expect(libraryBlobPath('C:\\lib\\', 'ab'.repeat(32))).toBe(`C:\\lib\\blobs\\${'ab'.repeat(32)}`);
    expect(libraryBlobPath('/home/u/lib', 'cd'.repeat(32))).toBe(`/home/u/lib/blobs/${'cd'.repeat(32)}`);
  });

  it('renders docs/recovery.md as text, never as HTML', () => {
    const html = renderToString(<RecoveryDocView doc={{ markdown: '# FM-1 recovery procedure\n\n<script>alert(1)</script> **Never** write the boot head.', updatedAt: '2026-12-01' }} />);
    expect(html).toContain('data-testid="bridge-recovery-doc"');
    expect(html).toContain('FM-1 recovery procedure');
    expect(html).not.toContain('<script>');
    expect(renderToString(<RecoveryDocView doc={{ error: 'renderer test' }} />)).toContain('could not be loaded');
  });

  it('every control of every tab has a tooltip', () => {
    for (const [tab, extra] of [['device', {}], ['flash', { gates: gates() }], ['backups', {}], ['recovery', { recoveryState: 'mask-rom' }]] as const) {
      useBridgeUi.setState({ tab, device, backups: [{ id: 'bk_1', kind: 'reference-package', identity: 'FM-1_015', deviceIdentity: 'FM-1_015', sha256: 'cd'.repeat(32), createdAt: 'x', label: '', doesNotPreserve: '' }], ...extra });
      const html = renderToString(<DevicePanel />);
      for (const ctl of html.match(/<(button|input|select)\b[^>]*>/g) ?? []) {
        if (/fm-section-toggle/.test(ctl)) continue; // shared Section primitive (editor owner)
        expect(ctl, `${tab}: ${ctl}`).toMatch(/title="[^"]+"/);
      }
    }
    useBridgeUi.setState({ sim: { sim: 'sim1', packages: {} }, tab: 'device' });
    for (const ctl of renderToString(<DevicePanel />).match(/<(button|input|select)\b[^>]*>/g) ?? []) if (!/fm-section-toggle/.test(ctl)) expect(ctl).toMatch(/title="[^"]+"/);
  });

  it('the Flash tab offers ANY firmware, the shortcuts and the plan with steps, risk, operator actions and recovery', () => {
    const skiffDevice: DeviceInfo = { ...device, identity: 'FM-1_727', firmwareFamily: 'felucca-family', firmwareName: 'Skiff 2.7 (Felucca fork)', version: '727', midi: { inputId: 'i', outputId: 'o', portName: 'Felucca' } };
    const v16Facts = { ...(packageFactsJson(analyzePackage(rehearsalSet().update.fwsc)) as PackageFacts), identity: 'FM-1_016', family: 'stock' as const, loaderKind: 'vendor' as const, flashBytes: 0xa9000, sha256: STOCK_V16_SHA256 };
    const plan = planFlash(readDeviceIdentity({ portName: 'Felucca', reply: decodeIdentityReply(decodeFrame(encodeIdentityReply('FM-1_727'))!.payload) }), v16Facts);
    useBridgeUi.setState({ tab: 'flash', device: skiffDevice, gates: { ...gates(), plan }, library: { items: [{ source: 'hub library', name: 'M-VAVE stock', version: 'V16', identity: 'FM-1_016', sha256: STOCK_V16_SHA256, path: '/lib/blobs/v16' }], error: null } });
    const html = renderToString(<DevicePanel />);
    expect(html).toContain('data-testid="bridge-firmware-picker"');
    expect(html).toContain('Go back to stock');
    expect(html).toContain('Update current firmware');
    expect(html).toMatch(/data-testid="bridge-plan" data-feasibility="direct" data-risk="boot-head-rewrite"/);
    expect(html).toMatch(/FULL RESTORE — the boot head/);
    expect(html).toMatch(/Use FULL RESTORE mode/);
    expect(html).toMatch(/data-step="enter-loader"/);
    expect(html).toMatch(/This route needs FULL RESTORE: the boot head of FM-1_727 will be written/);
    expect(html).toMatch(/Click Flash: that one click is the approval/);
    expect(html).not.toMatch(/OVERWRITE BOOT HEAD|type FLASH|typing FLASH/i);
    expect(html).toMatch(/ran V16 before Skiff/);
    expect(html).toMatch(/no read-back over MIDI/);
    // every button and input carries a tooltip
    expect(html.match(/<button(?![^>]*title=)[^>]*>/g) ?? []).toEqual([]);
    // a route through another firmware offers the package for its first hop
    const v15: PickablePackage = { source: 'hub library', name: 'M-VAVE stock', version: 'V15', identity: 'FM-1_015', sha256: STOCK_V15_SHA256, path: '/lib/blobs/v15' };
    const via = planFlash(readDeviceIdentity({ portName: 'Felucca', reply: decodeIdentityReply(decodeFrame(encodeIdentityReply('FM-1_727'))!.payload) }), { ...v16Facts, identity: 'FM-1_8000014', family: 'fm1-open', flashBytes: 0x73000, sha256: 'ee'.repeat(32) });
    const hop = renderToString(<PlanView plan={via} items={[v15]} mode="app-only" />);
    expect(hop).toMatch(/data-feasibility="via-intermediate"/);
    expect(hop).toContain('Use FM-1_015');
  });

  it('shortcut candidates: stock V16 before V15; the same firmware line for an update', () => {
    const items: PickablePackage[] = [
      { source: 'l', name: 'stock', version: 'V15', identity: 'FM-1_015', sha256: STOCK_V15_SHA256, path: 'a' },
      { source: 'l', name: 'stock', version: 'V16', identity: 'FM-1_016', sha256: STOCK_V16_SHA256, path: 'b' },
      { source: 'l', name: 'Skiff', version: '2.8', identity: 'FM-1_728', sha256: 'aa'.repeat(32), path: 'c' },
      { source: 'l', name: 'Felucca', version: '1.8.4', identity: 'FM-1_918', sha256: 'bb'.repeat(32), path: 'd' },
    ];
    expect(stockCandidates(items).map((p) => p.identity)).toEqual(['FM-1_016', 'FM-1_015']);
    expect(sameLineCandidates(items, { identity: 'FM-1_727', midi: { inputId: 'i', outputId: 'o', portName: 'Felucca' } }).map((p) => p.identity)).toEqual(['FM-1_728']);
    expect(sameLineCandidates(items, { identity: 'FM-1_917', midi: null }).map((p) => p.identity)).toEqual(['FM-1_918']);
  });
});

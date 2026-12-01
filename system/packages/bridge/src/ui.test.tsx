import { renderToString } from 'react-dom/server';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDialog, listPanels, listRendererServices, listWorkbenchTabs } from '@fm1box/editor/ui';
import { getHardwareProfile } from '@fm1box/project-model';
import { RECOVERY_TREE, analyzePackage, hardwareFacts, packageFactsJson, preflightChecks, preflightVerdict, readDeviceIdentity, type ObservedState } from './index';
import { rehearsalSet } from './testkit';
import { DeployTab, DeviceCard, DevicePanel, EMPTY_FORM, GateTable, RecoveryDocView, RecoveryStepView, bridgeCss, libraryBlobPath, registerBridgeUi, useBridgeUi, type DeviceInfo, type GateView } from './ui';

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
  return { simulated: true, allowed: v.allowed, refusal: v.refusal, checks, package: null, overwrites: ['the BOOT HEAD 0x00000–0x03FFF'], notPreserved: ['user patches'], fullRestorePhrase: null, note: 'SIMULATION: no hardware is involved.' };
}

beforeEach(() => {
  useBridgeUi.setState({ tab: 'device', sim: null, busy: null, error: null, device: null, backups: [], gates: null, progress: null, outcome: null, boot: null, recoveryState: null, recoveryDoc: null, form: { ...EMPTY_FORM } });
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
    expect(html).toMatch(/NOT validated on hardware by FM1box as of 2026-12-01/);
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
    expect(html).toMatch(/Flashing itself happens in the Device panel/);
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
});

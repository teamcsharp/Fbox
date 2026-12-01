/**
 * The one-click flash dialog end to end against the SIMULATED device: dialog actions -> callTool -> ToolRegistry with
 * the real DefaultPolicy -> approval request -> the shell's one-click claim (oneclick.ts, as ApprovalHost uses it)
 * -> device.simulate.flash. No hardware path is involved anywhere in this file.
 */
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { renderToString } from 'react-dom/server';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { getDialog, setBridge } from '@fm1box/editor/ui';
import { DEFAULT_POLICY_SETTINGS, DefaultPolicy, ToolRegistry, fail, type ApprovalRequest, type HostServices } from '@fm1box/tools';
import { registerBridgeTools } from './node';
import { claimOneClickApproval } from './oneclick';
import {
  EMPTY_FORM, FLASH_DIALOG, FlashDialog, ONE_CLICK_CONFIRMS, blockedReason, bridgeActions, flashDialogActions, registerBridgeUi, riskLine, simKeyFor, useBridgeUi, useFlashDialog,
  type GateView,
} from './ui';

const roots: string[] = [];
afterAll(() => { for (const r of roots) rmSync(r, { recursive: true, force: true, maxRetries: 3 }); });

interface Rig { registry: ToolRegistry; approvals: Array<ApprovalRequest & { answeredBy: 'one-click' | 'modal' }>; modalAnswer: { value: boolean }; calls: string[] }

/** A registry like the app's, and a fake preload bridge that plays ApprovalHost: claim first, otherwise "the modal". */
function makeRig(): Rig {
  const root = mkdtempSync(join(tmpdir(), 'fm1box-flashdlg-'));
  roots.push(root);
  const host = {
    getStore: () => null, requireStore: () => fail('no_project', 'none'), requireProject: () => fail('no_project', 'none'), requireProjectDir: () => fail('no_project', 'no project is open'),
    resolveInProject: () => fail('no_project', 'none'), apply: () => fail('unsupported', 'not used'), userDataDir: root,
    cacheDir: (name: string) => { const d = join(root, 'cache', name); mkdirSync(d, { recursive: true }); return d; },
    resourcesDir: join(root, 'resources'), fetch: async () => { throw new Error('no network in tests'); }, isOffline: () => true,
    callRenderer: async () => fail('renderer_service_unavailable', 'hardware is never used in this test'),
    emit: () => undefined, log: () => undefined,
  } as unknown as HostServices;
  const approvals: Rig['approvals'] = [];
  const modalAnswer = { value: false };
  const calls: string[] = [];
  const registry = new ToolRegistry({
    policy: new DefaultPolicy(() => DEFAULT_POLICY_SETTINGS),
    requestApproval: async (req) => {
      const claim = claimOneClickApproval(req);
      approvals.push({ ...req, answeredBy: claim ? 'one-click' : 'modal' });
      return claim ? true : modalAnswer.value;
    },
  });
  registerBridgeTools(registry, host);
  setBridge({
    invokeTool: (name: string, input: unknown) => { calls.push(name); return registry.invoke(name, input, { source: 'user' }); },
    on: () => () => undefined, respondApproval: async () => undefined, cancelTool: async () => undefined, listTools: async () => registry.list(),
  } as never);
  return { registry, approvals, modalAnswer, calls };
}

let rig: Rig;
beforeEach(() => {
  rig = makeRig();
  useBridgeUi.setState({ tab: 'device', sim: null, busy: null, error: null, device: null, backups: [], gates: null, progress: null, outcome: null, boot: null, recoveryState: null, recoveryDoc: null, library: null, form: { ...EMPTY_FORM } });
  flashDialogActions.reset();
});

describe('one-click flash dialog', () => {
  it('is a registered dialog and renders the picker with a rehearsal switch, every control with a tooltip', () => {
    registerBridgeUi();
    expect(getDialog(FLASH_DIALOG)).toMatchObject({ title: 'Flash firmware to FM-1' });
    const html = renderToString(<FlashDialog />);
    expect(html).toContain('data-testid="flash-picker"');
    expect(html).toContain('Rehearse on a simulated FM-1');
    expect(html).toMatch(/Drop a local <code>.fwsc<\/code>/);
    for (const ctl of html.match(/<(button|input|select)\b[^>]*>/g) ?? []) expect(ctl, ctl).toMatch(/title="[^"]+"/);
    expect(rig.calls).toEqual([]); // opening the picker sends nothing to any device
  });

  it('two clicks from a firmware card: dialog ready -> Flash -> flashed; the click answered the one approval', async () => {
    await bridgeActions.startRehearsal('stock');
    const sim = useBridgeUi.getState().sim!;
    // click 1: the card's "Flash to FM-1" opens the dialog, which prepares by itself
    const t0 = Date.now();
    await flashDialogActions.prepare({ firmwareId: 'felucca', name: 'Felucca', version: '1.8.4' });
    let st = useFlashDialog.getState();
    expect(st.phase).toBe('ready');
    expect(st.pkg).toMatchObject({ source: 'simulator', path: sim.packages['x-felucca']!.path });
    expect(st.device).toMatchObject({ simulated: true, identity: 'FM-1_SIM015' });
    expect(riskLine(st.gates!.plan)).toEqual({ text: 'Writes the app area only — the boot area is never touched', tone: 'ok' });
    expect(st.mode).toBe('app-only');
    expect(st.readyAt! - t0).toBeLessThan(5000);
    const ready = renderToString(<FlashDialog props={{ target: st.target! }} />);
    expect(ready).toMatch(/data-testid="flash-go"(?![^>]*disabled)/);
    expect(ready).toContain(ONE_CLICK_CONFIRMS[0]);
    expect(rig.approvals).toHaveLength(0); // nothing asked before the click
    // click 2: Flash
    await flashDialogActions.flash();
    st = useFlashDialog.getState();
    expect(st.phase).toBe('done');
    expect(st.outcome).toMatchObject({ ok: true, simulated: true, flashedAndReidentified: true, device: { after: 'FM-1_SIM918' } });
    expect(rig.approvals).toHaveLength(1);
    expect(rig.approvals[0]).toMatchObject({ tool: 'device.simulate.flash', source: 'user', answeredBy: 'one-click', permissions: expect.arrayContaining(['flash']) });
    const done = renderToString(<FlashDialog props={{ target: st.target! }} />);
    expect(done).toMatch(/Flashed Felucca .* — device now reports FM-1_SIM918/);
    expect(done).toContain('data-ok="true"');
  });

  it('a blocking gate disables Flash with the plain reason; nothing is asked and nothing is written', async () => {
    await bridgeActions.startRehearsal('stock');
    // the simulator's own installed firmware: stock refuses a repeat -> no direct path
    await flashDialogActions.prepare({ firmwareId: null, name: 'Installed', version: null, simKey: 'installed' });
    const st = useFlashDialog.getState();
    expect(st.phase).toBe('blocked');
    expect(st.reason).toMatch(/already runs FM-1_SIM015/);
    const html = renderToString(<FlashDialog props={{ target: st.target! }} />);
    expect(html).toMatch(/data-testid="flash-blocked"/);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*data-testid="flash-go"|data-testid="flash-go"[^>]*disabled=""/);
    await flashDialogActions.flash(); // a click on a disabled button does nothing
    expect(rig.calls.filter((c) => c.endsWith('.flash'))).toEqual([]);
    expect(rig.approvals).toHaveLength(0);
  });

  it('Skiff: V16 refused before anything is written -> one click "Try V15 instead" -> V15 flashed (a new approval)', async () => {
    await bridgeActions.startRehearsal('skiff');
    await flashDialogActions.prepare({ firmwareId: 'mvave-fm1-stock', name: 'M-VAVE stock', version: 'V16' });
    let st = useFlashDialog.getState();
    expect(st.phase).toBe('ready');
    expect(st.mode).toBe('full-restore');
    expect(riskLine(st.gates!.plan)).toEqual({ text: 'Rewrites the boot area (needed to return to stock)', tone: 'danger' });
    await flashDialogActions.flash();
    st = useFlashDialog.getState();
    expect(st.phase).toBe('failed');
    expect(st.outcome).toMatchObject({ ok: false, destructiveWriteStarted: false });
    expect(st.fallback).toMatchObject({ label: 'Try V15 instead', target: { simKey: 'x-stock-v15' } });
    expect(rig.approvals).toHaveLength(1);
    const failed = renderToString(<FlashDialog props={{ target: st.target! }} />);
    expect(failed).toContain('data-testid="flash-try-v15"');
    expect(failed).toMatch(/Nothing was written/);
    expect(failed).toContain('data-testid="flash-recovery"');
    // no automatic retry happened: still exactly one flash call
    expect(rig.calls.filter((c) => c === 'device.simulate.flash')).toHaveLength(1);
    await flashDialogActions.tryFallback();
    st = useFlashDialog.getState();
    expect(st.phase).toBe('done');
    expect(st.outcome).toMatchObject({ ok: true, flashedAndReidentified: true, device: { after: 'FM-1_SIM015' } });
    expect(rig.approvals.map((a) => a.answeredBy)).toEqual(['one-click', 'one-click']);
  });

  it('a flash approval the dialog did not arm still goes to the modal (an agent-style call)', async () => {
    await bridgeActions.startRehearsal('stock');
    const sim = useBridgeUi.getState().sim!;
    const p = sim.packages['x-felucca']!;
    const r = await rig.registry.invoke('device.simulate.flash', { sim: sim.sim, packagePath: p.path, expectedSha256: p.sha256, expectDeviceIdentity: 'FM-1_SIM015', packageOrigin: 'external', acknowledge: { power: true, romFallback: true, noReadback: true, route: true }, rehearseApproval: true, approvalNonce: '12'.repeat(16) }, { source: 'agent' });
    expect(r.ok).toBe(false);
    expect(rig.approvals).toMatchObject([{ source: 'agent', answeredBy: 'modal' }]);
  });

  it('helpers: simulator stand-ins, risk line, blocked reason', () => {
    expect(simKeyFor({ firmwareId: 'skiff', name: 'Skiff', version: '2.8' })).toBe('x-skiff');
    expect(simKeyFor({ firmwareId: 'm-vave-stock', name: 'M-VAVE stock', version: 'V15' })).toBe('x-stock-v15');
    expect(simKeyFor({ firmwareId: 'm-vave-stock', name: 'M-VAVE stock', version: 'V16' })).toBe('x-stock-v16');
    expect(simKeyFor({ firmwareId: 'fm1-open', name: 'FM1 Open', version: 'V14' })).toBe('x-fm1-open');
    expect(simKeyFor({ firmwareId: 'dinghy', name: 'Dinghy', version: null })).toBe('x-other');
    expect(riskLine(null)).toBeNull();
    const g = { allowed: false, refusal: { code: 'backup_missing', message: 'Known-good backup: none' }, plan: null } as unknown as GateView;
    expect(blockedReason(g)).toBe('Known-good backup: none');
    expect(blockedReason({ ...g, allowed: true })).toBeNull();
  });
});

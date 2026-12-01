/**
 * @fm1box/bridge/ui — the Device panel (deployment workspace), the "Deploy" tab of the Firmware Workbench, and the
 * renderer services that run the protocol engines over Web MIDI.
 *
 * The panel never flashes by itself: every action is a tool call. `device.flash` / `device.restore` carry the
 * `flash` permission, so the shell's approval modal (typed FLASH) appears for each one. The rehearsal mode drives a
 * simulated device through `device.simulate.*` and is visually unmistakable (striped banner, "SIMULATION" on every
 * result). Every control has a `title` tooltip.
 */
import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { create } from 'zustand';
import { FlaskConical, HardDriveDownload, LifeBuoy, RefreshCw, ShieldCheck, TriangleAlert, Usb } from 'lucide-react';
import {
  Badge, Button, Checkbox, Field, ProgressBar, Section, Select, Tabs, TextInput, callTool, cx, registerPanel, registerRendererService, registerWorkbenchTab, toast,
  useBridgeEvent, useDialog,
} from '@fm1box/editor/ui';
import { parseMarkdown } from '@fm1box/hub';
import { MarkdownView } from '@fm1box/hub/ui';
import {
  READBACK_PATHS, RECOVERY_TREE, ROM_RECOVERY_FEASIBILITY, STOCK_V15_SHA256, STOCK_V16_SHA256, VALIDATION_STATEMENT, firmwareLineOf,
  type Check, type FlashPlan, type ObservedState, type RecoveryStep, type UpdateProgress,
} from './index';
import { createBridgeRendererServices } from './renderer';
import { ROM_EXTRACT_DIALOG, registerRomHelperUi, romHelperCss } from './romhelper/ui';
import type { DeviceEvent } from './services';
import type { WebMidiAccessLike } from './webmidi';

/** Stylesheet of the Device panel, the Deploy tab and the extraction dialog. */
export const bridgeCss = `
.fm-bridge { display: flex; flex-direction: column; height: 100%; min-height: 0; font-size: 12px; }
.fm-bridge-body { flex: 1; min-height: 0; overflow: auto; padding: 8px; display: flex; flex-direction: column; gap: 8px; }
.fm-bridge-sim-banner { padding: 6px 10px; font-weight: 700; letter-spacing: .06em; text-transform: uppercase; color: #1b1300;
  background: repeating-linear-gradient(135deg, var(--fm-warn, #e0a030) 0 14px, #f4d58a 14px 28px); border-bottom: 2px solid var(--fm-warn, #e0a030); }
.fm-bridge.is-sim .fm-bridge-body { box-shadow: inset 0 0 0 3px var(--fm-warn, #e0a030); }
.fm-bridge-hw-banner { padding: 4px 10px; color: var(--fm-muted); border-bottom: 1px solid var(--fm-border); }
.fm-bridge-card { border: 1px solid var(--fm-border); border-radius: 6px; padding: 8px; background: var(--fm-panel); display: grid; grid-template-columns: 110px 1fr; gap: 3px 8px; }
.fm-bridge-card dt { color: var(--fm-muted); } .fm-bridge-card dd { margin: 0; word-break: break-word; }
.fm-bridge-gates td, .fm-bridge-gates th { vertical-align: top; padding: 4px 6px; }
.fm-bridge-gates td.detail { color: var(--fm-muted); }
.fm-bridge-gates tr.is-fail td.detail, .fm-bridge-gates tr.is-unknown td.detail { color: inherit; }
.fm-bridge-refusal { border: 1px solid var(--fm-danger); border-radius: 6px; padding: 8px; color: var(--fm-danger); }
.fm-bridge-note { color: var(--fm-muted); }
.fm-bridge-warn { border-left: 3px solid var(--fm-warn); padding: 4px 8px; }
.fm-bridge-danger { border-left: 3px solid var(--fm-danger); padding: 4px 8px; }
.fm-bridge-step h4 { margin: 8px 0 2px; font-size: 12px; } .fm-bridge-step ul { margin: 0; padding-left: 18px; }
.fm-bridge-stage { display: grid; grid-template-columns: 90px 1fr 110px; gap: 8px; align-items: center; }
.fm-bridge-mono { font-family: var(--fm-mono, ui-monospace, monospace); font-size: 11px; word-break: break-all; }
.fm-bridge-doc { border: 1px solid var(--fm-border); border-radius: 6px; padding: 8px; max-height: 60vh; overflow: auto; }
${romHelperCss}
`;

// ---------------------------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------------------------

/** What the panel shows about the identified device (from `device.identify`). */
export interface DeviceInfo {
  simulated: boolean;
  identity: string | null;
  product: string | null;
  firmwareFamily: string;
  firmwareName: string | null;
  version: string | null;
  loaderState: string;
  confidence: string;
  hardwareRevisionHints: string[];
  notes: string[];
  midi: { inputId: string; outputId: string; portName: string } | null;
  audioInputLabel: string | null;
  state: ObservedState;
}
/** One row of the backups list. */
export interface BackupRow {
  id: string; kind: string; identity: string | null; deviceIdentity: string | null; sha256: string; createdAt: string; label: string; doesNotPreserve: string;
}
/** `device.preflight` result as the panel uses it. */
export interface GateView {
  simulated: boolean;
  allowed: boolean;
  refusal: { code: string; message: string } | null;
  checks: Check[];
  package: { identity?: string; sha256?: string; size?: number; loaderKind?: string; error?: string | null } | null;
  overwrites: string[];
  notPreserved: string[];
  fullRestorePhrase: string | null;
  note: string;
  /** The cross-firmware route (planner.ts) for this device and package; null without both. */
  plan?: FlashPlan | null;
}
/** `device.flash` / `device.simulate.flash` result as the panel uses it. */
export interface FlashOutcome {
  simulated: boolean; ok: boolean; flashedAndReidentified: boolean; summary: string; evidencePath: string;
  failure: { kind: string; message: string; nextStep: string; likelyDeviceState: string; recoveryState: ObservedState } | null;
  stages: { verify: { requests: number; bytes: number; finished: boolean }; write: { requests: number; bytes: number; finished: boolean } };
}
/** A simulated device created for rehearsal. */
export interface SimInfo { sim: string; packages: Record<string, { path: string; sha256: string; identity: string; buildId?: string }> }

/** One package the firmware picker offers: from the hub library, the simulator, or a local file. */
export interface PickablePackage {
  /** Where it comes from, shown to the operator. */
  source: string;
  name: string;
  version: string;
  identity: string | null;
  sha256: string;
  path: string;
  buildId?: string;
}

/** Firmware a rehearsal device can run. */
export type RehearsalVariant = 'stock' | 'fm1-open' | 'felucca-family' | 'skiff' | 'other-firmware';
const REHEARSAL_OPTIONS: Array<{ value: RehearsalVariant; label: string }> = [
  { value: 'stock', label: 'stock' }, { value: 'skiff', label: 'Skiff (like the attached unit)' }, { value: 'felucca-family', label: 'Felucca' },
  { value: 'fm1-open', label: 'FM1 Open' }, { value: 'other-firmware', label: 'other firmware' },
];

/** Panel tabs. */
export type BridgeTab = 'device' | 'flash' | 'backups' | 'recovery';

/** The panel's state (zustand). */
export interface BridgeUiState {
  tab: BridgeTab;
  /** null = real hardware. */
  sim: SimInfo | null;
  busy: string | null;
  error: string | null;
  device: DeviceInfo | null;
  backups: BackupRow[];
  gates: GateView | null;
  progress: UpdateProgress | null;
  outcome: FlashOutcome | null;
  boot: { verified: boolean; identity: string | null; expectedIdentity: string | null; notVerified: string[] } | null;
  recoveryState: ObservedState | null;
  /** docs/recovery.md as served by `app.docs.read`, or the reason it could not be loaded. */
  recoveryDoc: { markdown: string; updatedAt: string } | { error: string } | null;
  /** Packages offered by the firmware picker (hub library or simulator); null = not loaded yet. */
  library: { items: PickablePackage[]; error: string | null } | null;
  form: { packagePath: string; expectedSha256: string; buildId: string; origin: 'project-build' | 'external'; mode: 'app-only' | 'full-restore'; phrase: string; ackPower: boolean; ackRom: boolean; ackRoute: boolean; ackNoReadback: boolean; filter: string; backupPath: string; backupLabel: string };
  set: (patch: Partial<BridgeUiState>) => void;
  setForm: (patch: Partial<BridgeUiState['form']>) => void;
}

/** A blank flash form. */
export const EMPTY_FORM: BridgeUiState['form'] = { packagePath: '', expectedSha256: '', buildId: '', origin: 'project-build', mode: 'app-only', phrase: '', ackPower: false, ackRom: false, ackRoute: false, ackNoReadback: false, filter: '', backupPath: '', backupLabel: '' };

/** The panel's store. */
export const useBridgeUi = create<BridgeUiState>((set) => ({
  tab: 'device', sim: null, busy: null, error: null, device: null, backups: [], gates: null, progress: null, outcome: null, boot: null, recoveryState: null, recoveryDoc: null,
  library: null,
  form: { ...EMPTY_FORM },
  set: (patch) => set(patch),
  setForm: (patch) => set((s) => ({ form: { ...s.form, ...patch } })),
}));

/** Store hook whose server snapshot is the live state (zustand's default server snapshot is the initial state). */
function useUi(): BridgeUiState {
  return useSyncExternalStore(useBridgeUi.subscribe, useBridgeUi.getState, useBridgeUi.getState);
}

const simArg = (): { sim?: string } => { const s = useBridgeUi.getState().sim; return s ? { sim: s.sim } : {}; };

async function run<T>(label: string, fn: () => Promise<T>): Promise<T | null> {
  const { set } = useBridgeUi.getState();
  set({ busy: label, error: null });
  try { return await fn(); }
  catch (err) {
    const e = err as { message?: string; hint?: string };
    set({ error: `${e.message ?? String(err)}${e.hint ? ` — ${e.hint}` : ''}` });
    return null;
  } finally { set({ busy: null }); }
}

function flashInput() {
  const { form, device } = useBridgeUi.getState();
  return {
    packagePath: form.packagePath.trim(), expectedSha256: form.expectedSha256.trim() || undefined, buildId: form.buildId.trim() || undefined,
    packageOrigin: form.origin, mode: form.mode, fullRestoreConfirmation: form.mode === 'full-restore' ? form.phrase : undefined,
    acknowledge: { power: form.ackPower, romFallback: form.ackRom, route: form.ackRoute, noReadback: form.ackNoReadback },
    ...(device?.midi && !useBridgeUi.getState().sim ? { midiInputId: device.midi.inputId, midiOutputId: device.midi.outputId } : {}),
  };
}

/** Panel actions; each one is one or more tool calls. */
export const bridgeActions = {
  async identify(): Promise<void> {
    const d = await run('Identifying…', () => callTool<DeviceInfo>('device.identify', simArg()));
    useBridgeUi.getState().set({ device: d, recoveryState: d?.state ?? useBridgeUi.getState().recoveryState });
    await bridgeActions.loadBackups();
  },
  async loadBackups(): Promise<void> {
    const r = await run('Loading backups…', () => callTool<{ backups: BackupRow[] }>('device.listBackups', simArg()));
    if (r) useBridgeUi.getState().set({ backups: r.backups });
  },
  async addBackup(): Promise<void> {
    const { form } = useBridgeUi.getState();
    const r = await run('Verifying and storing the backup…', () => callTool<{ id: string; warning: string | null }>('device.backup', { ...simArg(), path: form.backupPath.trim(), label: form.backupLabel }));
    if (r) { toast(r.warning ?? `Backup ${r.id} stored`, { kind: r.warning ? 'warn' : 'ok' }); await bridgeActions.loadBackups(); }
  },
  async verifyBackup(id: string): Promise<void> {
    const r = await run('Verifying…', () => callTool<{ ok: boolean; problem: string | null }>('device.verifyBackup', { id }));
    if (r) toast(r.ok ? 'Backup re-read, re-parsed and hash-verified' : `Backup is NOT usable: ${r.problem}`, { kind: r.ok ? 'ok' : 'error' });
  },
  async preflight(): Promise<void> {
    const g = await run('Running the pre-flight checks…', () => callTool<GateView>('device.preflight', { ...simArg(), ...flashInput() }));
    useBridgeUi.getState().set({ gates: g });
  },
  /** One tool call = one attempt. The shell shows the approval modal for the hardware tool. */
  async flash(): Promise<void> {
    const st = useBridgeUi.getState();
    if (!st.device?.identity) return;
    st.set({ outcome: null, progress: null, boot: null });
    const input = { ...flashInput(), expectDeviceIdentity: st.device.identity };
    const r = await run(st.sim ? 'SIMULATION: flashing the simulated device…' : 'Waiting for approval, then flashing…', () => callTool<FlashOutcome>(st.sim ? 'device.simulate.flash' : 'device.flash', { ...simArg(), ...input }));
    useBridgeUi.getState().set({ outcome: r, recoveryState: r?.failure?.recoveryState ?? useBridgeUi.getState().recoveryState });
    await bridgeActions.identify();
    await bridgeActions.preflight();
  },
  async restore(backupId: string): Promise<void> {
    const st = useBridgeUi.getState();
    if (!st.device?.identity) return;
    const input = { backupId, expectDeviceIdentity: st.device.identity, mode: st.form.mode, fullRestoreConfirmation: st.form.mode === 'full-restore' ? st.form.phrase : undefined, acknowledge: { power: st.form.ackPower, romFallback: st.form.ackRom, route: st.form.ackRoute, noReadback: st.form.ackNoReadback } };
    const r = await run(st.sim ? 'SIMULATION: restoring…' : 'Waiting for approval, then restoring…', () => callTool<FlashOutcome>(st.sim ? 'device.simulate.restore' : 'device.restore', { ...simArg(), ...input }));
    useBridgeUi.getState().set({ outcome: r, tab: 'flash' });
    await bridgeActions.identify();
  },
  async verifyBoot(): Promise<void> {
    const r = await run('Checking the device after the flash…', () => callTool<NonNullable<BridgeUiState['boot']>>('device.verifyBoot', { ...simArg(), probe: true }));
    useBridgeUi.getState().set({ boot: r });
  },
  /** Create a simulated unit running `variant` (e.g. `skiff` to rehearse the route of the attached Skiff unit). */
  async startRehearsal(variant: RehearsalVariant = 'stock'): Promise<void> {
    const r = await run('Creating a simulated device…', () => callTool<SimInfo>('device.simulate.create', { variant, label: `rehearsal (${variant})` }));
    if (!r) return;
    const up = r.packages.update;
    useBridgeUi.getState().set({ sim: r, library: null, device: null, gates: null, outcome: null, progress: null, boot: null, backups: [], form: { ...EMPTY_FORM, origin: 'external', packagePath: up?.path ?? '', expectedSha256: up?.sha256 ?? '', backupPath: r.packages.installed?.path ?? '', backupLabel: 'simulated unit' } });
    await bridgeActions.identify();
  },
  async stopRehearsal(): Promise<void> {
    const s = useBridgeUi.getState().sim;
    if (s) await run('Removing the simulated device…', () => callTool('device.simulate.destroy', { sim: s.sim }));
    useBridgeUi.getState().set({ sim: null, library: null, device: null, gates: null, outcome: null, progress: null, boot: null, backups: [], form: { ...EMPTY_FORM } });
  },
  async simPower(action: 'power-cycle' | 'unplug' | 'plug'): Promise<void> {
    const s = useBridgeUi.getState().sim;
    if (!s) return;
    await run('Simulated device…', () => callTool('device.simulate.power', { sim: s.sim, action }));
    await bridgeActions.identify();
  },
  async simFault(faults: Record<string, unknown>): Promise<void> {
    const s = useBridgeUi.getState().sim;
    if (!s) return;
    const r = await run('Arming the fault…', () => callTool('device.simulate.fault', { sim: s.sim, ...faults }));
    if (r) toast('Fault armed for the next simulated flash', { kind: 'info' });
  },
  /** Load docs/recovery.md through the app's document tool (main process). */
  async loadRecoveryDoc(): Promise<void> {
    try {
      const d = await callTool<{ markdown: string; updatedAt: string }>('app.docs.read', { id: 'recovery.md' });
      useBridgeUi.getState().set({ recoveryDoc: { markdown: d.markdown, updatedAt: d.updatedAt } });
    } catch (err) {
      useBridgeUi.getState().set({ recoveryDoc: { error: (err as { message?: string }).message ?? String(err) } });
    }
  },
  /** Open the read-only mask-ROM extraction dialog. */
  openExtraction(): void { useDialog.getState().show(ROM_EXTRACT_DIALOG); },
  /** Fill the firmware picker: the simulator's packages in rehearsal, else every package present in the hub library. */
  async loadLibrary(): Promise<void> {
    const st = useBridgeUi.getState();
    if (st.sim) {
      st.set({ library: { items: Object.entries(st.sim.packages).map(([k, p]) => ({ source: 'simulator', name: k, version: '', identity: p.identity, sha256: p.sha256, path: p.path, buildId: p.buildId })), error: null } });
      return;
    }
    try {
      const r = await callTool<{ items: LibraryItem[]; root: string }>('hub.library', {});
      const items: PickablePackage[] = [];
      for (const it of r.items) for (const p of it.packages) if (p.present) items.push({ source: 'hub library', name: it.name, version: p.version, identity: p.identity, sha256: p.sha256, path: libraryBlobPath(r.root, p.sha256) });
      st.set({ library: { items, error: null } });
    } catch (err) {
      st.set({ library: { items: [], error: (err as { message?: string }).message ?? String(err) } });
    }
  },
  /** Choose a package (any firmware) and plan it against the connected device. */
  async pick(p: PickablePackage): Promise<void> {
    const st = useBridgeUi.getState();
    st.setForm({ packagePath: p.path, expectedSha256: p.sha256, origin: 'external', buildId: p.buildId ?? '', ackRoute: false });
    st.set({ tab: 'flash', gates: null, outcome: null });
    if (!useBridgeUi.getState().device) await bridgeActions.identify();
    await bridgeActions.preflight();
  },
  /** "Go back to stock": stock V16 from the library (M-VAVE's current download), else V15. */
  async goStock(): Promise<void> {
    const items = useBridgeUi.getState().library?.items ?? [];
    const p = stockCandidates(items)[0];
    if (!p) { useBridgeUi.getState().set({ error: 'No stock package (FM-1_016 / FM-1_015) is in the library. Download M-VAVE\'s FM-1.fwsc (V16) or FM-1_015.fwsc (V15) in the firmware hub first.' }); return; }
    await bridgeActions.pick(p);
  },
  /** "Update current firmware": the newest library package of the line the device runs. */
  async updateCurrent(): Promise<void> {
    const st = useBridgeUi.getState();
    const p = st.device ? sameLineCandidates(st.library?.items ?? [], st.device)[0] : undefined;
    if (!p) { st.set({ error: `No other package of ${st.device?.firmwareName ?? 'the installed firmware'} is in the library. Download its newest release in the firmware hub first.` }); return; }
    await bridgeActions.pick(p);
  },
};

/** Stock packages in the picker, V16 first (its hash is the published one), then V15. */
export function stockCandidates(items: PickablePackage[]): PickablePackage[] {
  const rank = (p: PickablePackage): number => (p.sha256 === STOCK_V16_SHA256 ? 0 : /^FM-1_(SIM)?016$/.test(p.identity ?? '') ? 1 : p.sha256 === STOCK_V15_SHA256 ? 2 : /^FM-1_(SIM)?015$/.test(p.identity ?? '') ? 3 : 9);
  return items.filter((p) => rank(p) < 9).sort((a, b) => rank(a) - rank(b));
}

/** Packages of the device's own firmware line other than the installed one, newest identity first. */
export function sameLineCandidates(items: PickablePackage[], device: Pick<DeviceInfo, 'identity' | 'midi'>): PickablePackage[] {
  const line = firmwareLineOf(device.identity, { portName: device.midi?.portName ?? null });
  if (line.id === 'none') return [];
  return items
    .filter((p) => p.identity && p.identity !== device.identity && firmwareLineOf(p.identity, { portName: device.midi?.portName ?? null, loaderKind: line.id === 'skiff' ? 'felucca-family' : undefined }).id === line.id)
    .sort((a, b) => (b.identity ?? '').localeCompare(a.identity ?? '') || b.version.localeCompare(a.version));
}

// ---------------------------------------------------------------------------------------------
// Views
// ---------------------------------------------------------------------------------------------

const tone = (status: string): 'ok' | 'danger' | 'warn' => (status === 'pass' ? 'ok' : status === 'fail' ? 'danger' : 'warn');

/** Identity card: what the device said and how sure FM1box is. */
export function DeviceCard({ device }: { device: DeviceInfo | null }) {
  if (!device) return <div className="fm-empty">No device identified yet. Connect one FM-1 by USB and press Scan.</div>;
  return (
    <dl className="fm-bridge-card" data-testid="bridge-device-card">
      <dt>Identity</dt><dd><strong>{device.identity ?? 'no answer'}</strong> {device.simulated ? <Badge tone="warn" title="This is the simulated device, not hardware">SIMULATED</Badge> : null}</dd>
      <dt>Product</dt><dd>{device.product ?? 'unknown'}</dd>
      <dt>Firmware</dt><dd>{device.firmwareName ?? device.firmwareFamily} {device.version ? `(version ${device.version})` : ''} <span className="fm-bridge-note">family: {device.firmwareFamily}</span></dd>
      <dt>State</dt><dd><Badge tone={device.loaderState === 'app' ? 'ok' : device.loaderState === 'update-loader' ? 'warn' : 'danger'} title="Loader state as identified">{device.loaderState}</Badge> — {RECOVERY_TREE[device.state].title}</dd>
      <dt>Confidence</dt><dd><Badge tone={device.confidence === 'high' ? 'ok' : 'warn'} title="How certain the identification is (port name + identity reply)">{device.confidence}</Badge></dd>
      <dt>MIDI port</dt><dd>{device.midi ? device.midi.portName : 'none'}</dd>
      <dt>Audio input</dt><dd>{device.audioInputLabel ?? 'not matched'}</dd>
      <dt>Hardware</dt><dd>{device.hardwareRevisionHints.join('; ') || 'no hints'}</dd>
      {device.notes.length ? <><dt>Notes</dt><dd>{device.notes.join(' ')}</dd></> : null}
    </dl>
  );
}

/** The live gate table of `device.preflight`. */
export function GateTable({ gates }: { gates: GateView | null }) {
  if (!gates) return <div className="fm-empty">Run the pre-flight checks to see the gate table.</div>;
  return (
    <div className="fm-col" data-testid="bridge-gates">
      <table className="fm-table fm-bridge-gates">
        <thead><tr><th>Gate</th><th>Status</th><th>Detail</th></tr></thead>
        <tbody>
          {gates.checks.map((c) => (
            <tr key={c.id} className={`is-${c.status}`} data-gate={c.id} data-status={c.status}>
              <td>{c.title}{c.blocking ? '' : ' (information)'}</td>
              <td><Badge tone={c.blocking ? tone(c.status) : c.status === 'pass' ? 'ok' : 'muted'} title={c.blocking ? 'Blocking: flashing is possible only when this is "pass"; "unknown" blocks too' : 'Information only'}>{c.status}</Badge></td>
              <td className="detail">{c.detail}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {gates.refusal ? <div className="fm-bridge-refusal" data-testid="bridge-refusal"><strong>Flashing is not possible ({gates.refusal.code}).</strong> {gates.refusal.message}</div> : <div><Badge tone="ok" title="Every blocking gate passed just now; they are checked again immediately before writing">all blocking gates pass</Badge></div>}
      {gates.overwrites.length ? <div className="fm-bridge-danger"><strong>Will be overwritten:</strong> {gates.overwrites.join('; ')}</div> : null}
      {gates.notPreserved.length ? <div className="fm-bridge-warn"><strong>Not preserved:</strong> {gates.notPreserved.join('; ')}</div> : null}
      <div className="fm-bridge-note">{gates.note}</div>
    </div>
  );
}

function ProgressView({ progress, outcome, simulated }: { progress: UpdateProgress | null; outcome: FlashOutcome | null; simulated: boolean }) {
  if (!progress && !outcome) return null;
  const stage = (n: 1 | 2, label: string) => {
    const done = outcome ? (n === 1 ? outcome.stages.verify.finished : outcome.stages.write.finished) : !!progress && progress.stage > n;
    const active = !!progress && progress.stage === n;
    const stats = outcome ? (n === 1 ? outcome.stages.verify : outcome.stages.write) : active ? { requests: progress!.requests, bytes: progress!.bytesCovered } : null;
    return (
      <div className="fm-bridge-stage" key={n}>
        <span>{label}</span>
        <ProgressBar value={done ? 1 : active ? progress!.fraction : 0} tone={n === 2 && active ? 'warn' : undefined} />
        <span className="fm-bridge-note">{stats ? `${stats.requests} blocks, ${stats.bytes} bytes` : ''}</span>
      </div>
    );
  };
  return (
    <div className="fm-col" data-testid="bridge-progress">
      {simulated ? <Badge tone="warn" title="Nothing here involves hardware">SIMULATION — no hardware involved</Badge> : null}
      {stage(1, 'Stage 1: verify')}
      {stage(2, 'Stage 2: WRITE')}
      {progress && !outcome ? <div>{progress.message}</div> : null}
      {outcome ? (
        <div className={outcome.ok ? 'fm-bridge-warn' : 'fm-bridge-refusal'} data-testid="bridge-outcome">
          <strong>{outcome.summary}</strong>
          {outcome.failure ? <div>{outcome.failure.message} Likely device state: {outcome.failure.likelyDeviceState}. <em>{outcome.failure.nextStep}</em></div> : null}
          <div className="fm-bridge-mono">Evidence: {outcome.evidencePath}</div>
        </div>
      ) : null}
    </div>
  );
}

/** One step of the recovery decision tree. */
export function RecoveryStepView({ step }: { step: RecoveryStep }) {
  const list = (title: string, items: string[]): ReactNode => (items.length ? <><h4>{title}</h4><ul>{items.map((x, i) => <li key={i}>{x}</li>)}</ul></> : null);
  return (
    <div className="fm-bridge-step" data-testid="bridge-recovery-step" data-state={step.state}>
      <strong>{step.title}</strong>
      <p>{step.meaning}</p>
      {list('FM1box does (each one started by you)', step.fm1box)}
      {list('You do', step.operator)}
      {step.external ? <><h4>Needs a tool outside FM1box</h4><p>{step.external}</p></> : null}
      {list('Do not', step.doNot)}
      {list('Then', step.next.map((n) => `If ${n.when}: ${n.state === 'done' ? 'done' : RECOVERY_TREE[n.state].title}`))}
      <p className="fm-bridge-note">Sources: {step.sources.join('; ')}. Full procedure: docs/recovery.md, section “{step.doc}”.</p>
    </div>
  );
}

/** docs/recovery.md, rendered as text (never as HTML). */
export function RecoveryDocView({ doc }: { doc: BridgeUiState['recoveryDoc'] }) {
  if (!doc) return <div className="fm-empty">Loading docs/recovery.md…</div>;
  if ('error' in doc) return <div className="fm-bridge-warn" data-testid="bridge-recovery-doc-error">docs/recovery.md could not be loaded ({doc.error}). The decision tree above has the same steps.</div>;
  return (
    <div className="fm-bridge-doc" data-testid="bridge-recovery-doc">
      <div className="fm-bridge-note">docs/recovery.md — updated {doc.updatedAt}</div>
      <MarkdownView blocks={parseMarkdown(doc.markdown)} />
    </div>
  );
}

function RecoveryTab() {
  const { device, recoveryState, recoveryDoc, set } = useUi();
  const state: ObservedState = recoveryState ?? device?.state ?? 'nothing-on-usb';
  useEffect(() => { if (!useBridgeUi.getState().recoveryDoc) void bridgeActions.loadRecoveryDoc(); }, []);
  return (
    <div className="fm-col">
      <div className="fm-bridge-danger">{VALIDATION_STATEMENT}</div>
      <Field label="Observed state" title="Pick the state you see if it differs from the one FM1box observed">
        <Select<ObservedState> value={state} onChange={(v) => set({ recoveryState: v })} title="Device state for the recovery step" options={(Object.keys(RECOVERY_TREE) as ObservedState[]).map((k) => ({ value: k, label: RECOVERY_TREE[k].title }))} />
      </Field>
      <RecoveryStepView step={RECOVERY_TREE[state]} />
      <Section title="Full recovery procedure (docs/recovery.md)">
        <RecoveryDocView doc={recoveryDoc} />
        <Button onClick={() => void bridgeActions.loadRecoveryDoc()} title="Read docs/recovery.md again">Reload document</Button>
      </Section>
      <Section title="Can FM1box do mask-ROM recovery itself?">
        <p>{ROM_RECOVERY_FEASIBILITY.reason}</p>
        <p>{ROM_RECOVERY_FEASIBILITY.mainReason}</p>
        <p>{ROM_RECOVERY_FEASIBILITY.supportedDesign}</p>
        <Button icon={<HardDriveDownload size={14} />} onClick={() => bridgeActions.openExtraction()} title="Read-only: read the whole flash in mask-ROM download mode with the optional ROM helper (asks for three confirmations)">Read firmware in mask-ROM mode…</Button>
      </Section>
      <Section title="Reading firmware out of a device" defaultOpen={false}>
        <table className="fm-table"><tbody>
          {READBACK_PATHS.map((p) => <tr key={p.id}><td>{p.transport}</td><td><Badge tone={p.status === 'impossible' ? 'danger' : p.status === 'implemented' ? 'ok' : 'warn'} title="What FM1box can do on this path">{p.status}</Badge></td><td>{p.reads}. {p.fm1box}</td></tr>)}
        </tbody></table>
      </Section>
    </div>
  );
}

const FEASIBILITY: Record<FlashPlan['feasibility'], { tone: 'ok' | 'warn' | 'danger'; label: string }> = {
  direct: { tone: 'ok', label: 'direct route' }, 'via-intermediate': { tone: 'warn', label: 'needs another firmware first' },
  'nothing-to-do': { tone: 'warn', label: 'nothing to do' }, none: { tone: 'danger', label: 'no documented path' },
};
const RISK: Record<FlashPlan['risk']['class'], string> = {
  'app-area': 'app area only — the boot head is never written',
  'boot-head-rewrite': 'FULL RESTORE — the boot head (bootloader) is rewritten',
  'unknown-loader': 'unclassified loader — whole image assumed (full restore)',
};

/** The plan for the chosen package: route, risk, ordered steps, what the operator does, refusals and recovery. */
export function PlanView({ plan, items, mode }: { plan: FlashPlan | null | undefined; items: PickablePackage[]; mode: 'app-only' | 'full-restore' }) {
  if (!plan) return <div className="fm-empty">Pick a firmware and run the checks to see the plan.</div>;
  const f = FEASIBILITY[plan.feasibility];
  const list = (title: string, xs: string[], testid?: string): ReactNode => (xs.length ? <><h4>{title}</h4><ul data-testid={testid}>{xs.map((x, i) => <li key={i}>{x}</li>)}</ul></> : null);
  const hopPackage = (h: FlashPlan['hops'][number]): PickablePackage | undefined => {
    if (h.needs.kind === 'stock-v15') return items.find((p) => p.sha256 === h.needs.sha256) ?? items.find((p) => /^FM-1_(SIM)?015$/.test(p.identity ?? ''));
    if (h.needs.kind === 'felucca-loader-firmware') return items.find((p) => /^FM-1_(SIM)?91\d$/.test(p.identity ?? ''));
    return undefined;
  };
  return (
    <div className="fm-col fm-bridge-step" data-testid="bridge-plan" data-feasibility={plan.feasibility} data-risk={plan.risk.class}>
      <div>
        <strong>{plan.from.line.name}</strong> ({plan.from.identity ?? '?'}) → <strong>{plan.to.line.name}</strong> ({plan.to.identity}){' '}
        <Badge tone={f.tone} title="Whether a documented path leads from the firmware on the unit to this package">{f.label}</Badge>{' '}
        {plan.feasibility === 'direct' ? <Badge tone={plan.risk.class === 'app-area' ? 'ok' : 'danger'} title={plan.risk.detail}>{RISK[plan.risk.class]}</Badge> : null}
      </div>
      <div className="fm-bridge-note" title="How the firmware on the unit treats a package (the running firmware decides, not FM1box)">{plan.from.updaterNote}</div>
      {plan.refusal ? <div className="fm-bridge-refusal" data-testid="bridge-plan-refusal"><strong>{plan.refusal.reason}</strong> {plan.refusal.action}</div> : null}
      {plan.feasibility === 'direct' && plan.risk.mode !== mode ? (
        <div className="fm-bridge-danger">This route needs <strong>{plan.risk.mode === 'full-restore' ? 'FULL RESTORE' : 'app-only'}</strong> mode.{' '}
          <Button onClick={() => useBridgeUi.getState().setForm({ mode: plan.risk.mode, phrase: '' })} title="Switch the flash mode to what this route requires; a full restore still needs the typed phrase">{`Use ${plan.risk.mode === 'full-restore' ? 'FULL RESTORE' : 'app-only'} mode`}</Button>
        </div>
      ) : null}
      {plan.routeWarning ? <div className="fm-bridge-warn" data-testid="bridge-plan-warning"><strong>Route warning.</strong> {plan.routeWarning}</div> : null}
      {plan.hops.length ? (
        <>
          <h4>{plan.feasibility === 'direct' ? 'Alternative route' : 'Route through another firmware (one flash and one approval each)'}</h4>
          <ol>{plan.hops.map((h) => { const p = hopPackage(h); return (
            <li key={h.n}>{h.title} — <span className="fm-bridge-note">{h.why}</span>{' '}
              {p ? <Button onClick={() => void bridgeActions.pick(p)} title={`Plan ${p.identity} (${p.sha256.slice(0, 12)}…) for this step`}>{`Use ${p.identity}`}</Button> : h.needs.kind !== 'this-package' ? <span className="fm-bridge-note">(not in the library — download it in the firmware hub)</span> : null}
            </li>); })}</ol>
        </>
      ) : null}
      {plan.steps.length ? <><h4>Steps</h4><ol data-testid="bridge-plan-steps">{plan.steps.map((s) => <li key={s.id} data-step={s.id}><Badge tone="muted" title="Who acts in this step">{s.actor}</Badge> <strong>{s.title}</strong> — <span className="fm-bridge-note">{s.detail}</span></li>)}</ol></> : null}
      {list('You do', plan.operatorActions, 'bridge-plan-operator')}
      {list('The firmware on the unit may refuse (nothing is written)', plan.mayRefuse)}
      {list('Lost or changed on the unit', plan.dataLoss)}
      {list(`Recovery on this route — ${plan.recovery.summary}`, plan.recovery.steps)}
      <p className="fm-bridge-note">Route {plan.route}. Sources: {plan.sources.join('; ')}.</p>
    </div>
  );
}

/** Pick ANY firmware: hub library (or the simulator's packages), shortcuts, or a local file. */
function FirmwarePicker() {
  const { library, form, setForm, device, busy, sim } = useUi();
  useEffect(() => { if (!useBridgeUi.getState().library) void bridgeActions.loadLibrary(); }, [sim]);
  const items = library?.items ?? [];
  const q = form.filter.trim().toLowerCase();
  const shown = items.filter((p) => !q || `${p.name} ${p.version} ${p.identity ?? ''} ${p.sha256}`.toLowerCase().includes(q)).slice(0, 60);
  return (
    <div className="fm-col" data-testid="bridge-firmware-picker">
      <div className="fm-row">
        <Button onClick={() => void bridgeActions.goStock()} disabled={!!busy || !device?.identity} data-testid="bridge-go-stock" title="Plan M-VAVE's official firmware (V16, else V15) from the library for the connected device">Go back to stock</Button>
        <Button onClick={() => void bridgeActions.updateCurrent()} disabled={!!busy || !device?.identity} data-testid="bridge-update-current" title="Plan the newest library package of the firmware line the device runs now">Update current firmware</Button>
        <Button onClick={() => void bridgeActions.loadLibrary()} disabled={!!busy} title="Read the firmware library again">Reload library</Button>
      </div>
      <Field label="Any firmware" hint={`${items.length} package(s) ${sim ? 'of the simulator' : 'in the offline hub library'}`} title="Filter by name, version, identity or hash"><TextInput value={form.filter} onChange={(v) => setForm({ filter: v })} placeholder="e.g. felucca, FM-1_016, skiff" title="Filter the list" /></Field>
      {library?.error ? <div className="fm-bridge-warn">The library could not be read ({library.error}). Use a local file below.</div> : null}
      {shown.length ? (
        <ul className="fm-list">
          {shown.map((p) => (
            <li className="fm-list-item" key={`${p.sha256}-${p.name}`} data-identity={p.identity ?? ''}>
              <span><strong>{p.identity ?? 'package'}</strong> {p.name} {p.version ? <Badge tone="muted" title="Version">{p.version}</Badge> : null} <span className="fm-bridge-note">{p.source} · {p.sha256.slice(0, 12)}…</span></span>{' '}
              <Button onClick={() => void bridgeActions.pick(p)} disabled={!!busy} title="Plan this firmware for the connected device and run every safety gate (sends only identity queries)">{form.expectedSha256 === p.sha256 ? 'Selected — plan again' : 'Plan this'}</Button>
            </li>
          ))}
        </ul>
      ) : <div className="fm-empty">{items.length ? 'No package matches the filter.' : 'The library has no packages yet: download firmware in the firmware hub, or give a local file below.'}</div>}
    </div>
  );
}

function FlashTab() {
  const { device, gates, progress, outcome, boot, form, setForm, sim, busy, library } = useUi();
  const canFlash = !!gates?.allowed && !!device?.identity && !busy;
  return (
    <div className="fm-col">
      <Section title="1 · Firmware — any FM-1 firmware">
        <FirmwarePicker />
      </Section>
      <Section title="2 · Plan" actions={<Button icon={<ShieldCheck size={14} />} onClick={() => void bridgeActions.preflight()} disabled={!!busy || !form.packagePath.trim()} title="Identify the device, plan the route and evaluate every gate (sends only identity queries)">Plan and check</Button>}>
        <PlanView plan={gates?.plan} items={library?.items ?? []} mode={form.mode} />
      </Section>
      <Section title="3 · Package details and confirmations">
        {sim ? (
          <Field label="Synthetic package" title="Packages built for the simulated device; never flashable to hardware">
            <Select value={form.packagePath} title="Synthetic package to rehearse with" onChange={(v) => { const p = Object.values(sim.packages).find((x) => x.path === v); setForm({ packagePath: v, expectedSha256: p?.sha256 ?? '', buildId: p?.buildId ?? '' }); }}
              options={Object.entries(sim.packages).map(([k, p]) => ({ value: p.path, label: `${k} — ${p.identity}` }))} />
          </Field>
        ) : (
          <Field label="Package (.fwsc) — or a local file" hint="Absolute path; filled in by the picker above" title="The .fwsc package to write"><TextInput value={form.packagePath} onChange={(v) => setForm({ packagePath: v })} placeholder="C:\\…\\firmware.fwsc" title="Absolute path of the .fwsc package" /></Field>
        )}
        <Field label="Expected SHA-256" hint="From the library record or the build report" title="The flash is refused unless the package has exactly this hash"><TextInput value={form.expectedSha256} onChange={(v) => setForm({ expectedSha256: v })} title="64 hex digits" /></Field>
        {!sim ? <Field label="Origin" title="Project builds need a budget verdict; official/community releases do not"><Select value={form.origin} title="Where the package comes from" onChange={(v) => setForm({ origin: v as 'project-build' | 'external' })} options={[{ value: 'project-build', label: 'Built from this project (budget verdict required)' }, { value: 'external', label: 'Official / community release' }]} /></Field> : null}
        {!sim ? <Field label="FM1 Open build id" hint="Only for FM1 Open packages" title="build-identity.json of the SDK build"><TextInput value={form.buildId} onChange={(v) => setForm({ buildId: v })} title="64 hex digits, FM1 Open only" /></Field> : null}
        <Field label="Mode" title="App-only never writes the boot head"><Select value={form.mode} title="Flash mode" onChange={(v) => setForm({ mode: v as 'app-only' | 'full-restore' })} options={[{ value: 'app-only', label: 'App only — boot head is never written' }, { value: 'full-restore', label: 'FULL RESTORE — rewrites the boot head' }]} /></Field>
        {form.mode === 'full-restore' ? (
          <div className="fm-bridge-danger">
            Full restore lets the package’s loader rewrite the bootloader. A power loss during that write leaves only mask-ROM recovery.
            <Field label={`Type: ${gates?.fullRestorePhrase ?? 'OVERWRITE BOOT HEAD ON <identity>'}`} title="Operator only; the agent can never start a full restore"><TextInput value={form.phrase} onChange={(v) => setForm({ phrase: v })} title="Type the phrase exactly" /></Field>
          </div>
        ) : null}
        <Checkbox checked={form.ackPower} onChange={(v) => setForm({ ackPower: v })} label="Battery is charged and the device is on a direct USB port" title="Battery level cannot be read over MIDI; you confirm it" />
        <Checkbox checked={form.ackRom} onChange={(v) => setForm({ ackRom: v })} label="The mask-ROM fallback is prepared (unbricker tool, stock package, data cable) — see Recovery" title="FM1box cannot write in mask-ROM mode; the external tool is the fallback" />
        <Checkbox checked={form.ackNoReadback} onChange={(v) => setForm({ ackNoReadback: v })} label="I understand there is no read-back over MIDI: FM1box cannot back up the firmware, patches or settings on the unit" title="Without a registered backup this acknowledgement is required; your own data must be saved with the firmware's own tools" />
        {gates?.plan?.requiresRouteAcknowledgement ? <Checkbox checked={form.ackRoute} onChange={(v) => setForm({ ackRoute: v })} label={`I accept this route: ${gates.plan.routeWarning ?? ''}`} title="This route is not the community's recommended one, or the running firmware's updater is undocumented" /> : null}
      </Section>
      <Section title="4 · Safety gates" actions={<Button icon={<ShieldCheck size={14} />} onClick={() => void bridgeActions.preflight()} disabled={!!busy} title="Identify the device and evaluate every gate (sends only identity queries)">Run checks</Button>}>
        <GateTable gates={gates} />
      </Section>
      <Section title="5 · Flash">
        <div className="fm-row">
          <Button variant={sim ? 'primary' : 'danger'} disabled={!canFlash} onClick={() => void bridgeActions.flash()} data-testid="bridge-flash-button" title={sim ? 'Rehearse the flash on the simulated device' : 'One attempt; the approval dialog asks you to type FLASH; every gate is checked again before writing'}>
            {sim ? 'Flash the SIMULATED device' : 'Flash the device… (asks for approval)'}
          </Button>
          <span className="fm-bridge-note">One attempt. On any failure FM1box stops and tells you what to do; it never retries by itself.</span>
        </div>
        <ProgressView progress={progress} outcome={outcome} simulated={!!sim} />
      </Section>
      <Section title="6 · After the flash — identity verification">
        <Button onClick={() => void bridgeActions.verifyBoot()} disabled={!!busy} title="Identify again and compare with the flashed package; sound, keys and display must be checked by you">Verify boot</Button>
        {boot ? (
          <div className={boot.verified ? 'fm-bridge-warn' : 'fm-bridge-refusal'} data-testid="bridge-boot">
            {boot.verified ? `The device answers ${boot.identity}, as expected.` : `Not verified: the device answers ${boot.identity ?? 'nothing'}, expected ${boot.expectedIdentity ?? 'unknown'}.`}
            {' '}Not checked by FM1box: {boot.notVerified.join(', ')} — check them on the unit.
          </div>
        ) : null}
      </Section>
    </div>
  );
}

function BackupsTab() {
  const { backups, form, setForm, busy, sim } = useUi();
  return (
    <div className="fm-col">
      <div className="fm-bridge-warn" data-testid="bridge-backup-truth">
        <strong>What a backup is.</strong> The update protocol cannot read the flash, so FM1box cannot copy your device over MIDI. A backup here is a verified package of the
        firmware that is on the device (it can be installed again), or a 1 MiB flash image read in mask-ROM mode. A package backup does <strong>not</strong> contain your
        patches, projects, samples or settings — save those with the firmware’s own tools. Backups stay on this computer and are never exported with a project.
      </div>
      <Section title="Add a backup">
        <Field label="File" hint=".fwsc package of the installed firmware, or a 1 MiB flash image" title="The file is hashed, parsed and copied into the app cache"><TextInput value={form.backupPath} onChange={(v) => setForm({ backupPath: v })} title="Absolute path of the package or flash image" /></Field>
        <Field label="Label" hint="Units cannot be told apart over MIDI — label them yourself" title="Your own label for the unit"><TextInput value={form.backupLabel} onChange={(v) => setForm({ backupLabel: v })} title="Label" /></Field>
        <div className="fm-row">
          <Button onClick={() => void bridgeActions.addBackup()} disabled={!!busy || !form.backupPath.trim()} title="Verify the file and store it as a known-good backup">Verify and store</Button>
          {!sim ? <Button icon={<HardDriveDownload size={14} />} onClick={() => bridgeActions.openExtraction()} title="Read-only: read the whole 1 MiB flash in mask-ROM mode (needs the optional ROM helper and your own RAM loader)">Read full flash (mask-ROM)…</Button> : null}
        </div>
      </Section>
      <Section title={`Backups${sim ? ' (simulation)' : ''}`} actions={<Button onClick={() => void bridgeActions.loadBackups()} disabled={!!busy} title="Reload the list">Reload</Button>}>
        {backups.length === 0 ? <div className="fm-empty">No backups yet. Flashing is refused without one.</div> : (
          <ul className="fm-list" data-testid="bridge-backups">
            {backups.map((b) => (
              <li className="fm-list-item" key={b.id}>
                <div><strong>{b.identity ?? 'flash image'}</strong> <Badge tone="muted" title="Backup kind">{b.kind}</Badge> {b.label} <span className="fm-bridge-note">{b.createdAt} · for {b.deviceIdentity ?? 'unidentified device'}</span></div>
                <div className="fm-bridge-mono">{b.sha256}</div>
                <div className="fm-row">
                  <Button onClick={() => void bridgeActions.verifyBackup(b.id)} disabled={!!busy} title="Re-read, re-hash and re-parse the stored file">Verify</Button>
                  {b.kind === 'reference-package'
                    ? <Button variant="danger" onClick={() => void bridgeActions.restore(b.id)} disabled={!!busy} title={sim ? 'Rehearse the restore on the simulated device' : 'Its own approval, same gates, one attempt'}>{sim ? 'Restore (simulated)' : 'Restore… (asks for approval)'}</Button>
                    : <span className="fm-bridge-note">restorable only in mask-ROM mode, with the external tool</span>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
}

function DeviceTab() {
  const { device, sim, busy } = useUi();
  return (
    <div className="fm-col">
      <div className="fm-toolbar">
        <Button icon={<RefreshCw size={14} />} onClick={() => void bridgeActions.identify()} disabled={!!busy} title="Find the device and ask for its identity (read-only identity query)">Scan</Button>
        {sim ? (
          <>
            <Button onClick={() => void bridgeActions.simPower('power-cycle')} disabled={!!busy} title="Simulated device: power-cycle">Power-cycle</Button>
            <Button onClick={() => void bridgeActions.simPower('unplug')} disabled={!!busy} title="Simulated device: pull the USB cable">Unplug</Button>
            <Button onClick={() => void bridgeActions.simPower('plug')} disabled={!!busy} title="Simulated device: plug the USB cable in">Plug in</Button>
          </>
        ) : null}
      </div>
      <DeviceCard device={device} />
      {sim ? (
        <Section title="Inject a fault into the next simulated flash">
          <div className="fm-row">
            <Button onClick={() => void bridgeActions.simFault({ unplugAtByte: { stage: 2, bytes: 60000 } })} title="The cable is pulled 60 kB into the write stage">Unplug in write stage</Button>
            <Button onClick={() => void bridgeActions.simFault({ powerLossAtSector: { index: 2 } })} title="Power fails while the third sector is written">Power loss while writing</Button>
            <Button onClick={() => void bridgeActions.simFault({ stallAfterRequests: { stage: 2, requests: 100 } })} title="The device stops requesting data">Stall</Button>
            <Button onClick={() => void bridgeActions.simFault({ rejectChecksum: { stage: 1, index: 3 } })} title="The device rejects block 3 of the verify stage">Reject checksum</Button>
            <Button onClick={() => void bridgeActions.simFault({ corruptBlock: { stage: 2, index: 20, how: 'payload' } })} title="Block 20 of the write stage arrives corrupted">Corrupt block</Button>
            <Button onClick={() => void bridgeActions.simFault({})} title="Remove every armed fault">Clear</Button>
          </div>
        </Section>
      ) : null}
    </div>
  );
}

/** The Device panel (id `bridge.device`, deployment workspace). */
export function DevicePanel() {
  const { tab, sim, busy, error, set } = useUi();
  useBridgeEvent('device:event', (payload) => {
    const e = payload as DeviceEvent;
    if (e.type === 'flash-progress') useBridgeUi.getState().set({ progress: e.progress });
    if (e.type === 'backups-changed') void bridgeActions.loadBackups();
  });
  const [started, setStarted] = useState(false);
  const [rehearseAs, setRehearseAs] = useState<RehearsalVariant>('stock');
  useEffect(() => { if (!started) { setStarted(true); void bridgeActions.loadBackups(); } }, [started]);
  return (
    <div className={cx('fm-bridge', sim && 'is-sim')} data-testid="bridge-panel" data-mode={sim ? 'simulation' : 'hardware'}>
      {sim
        ? <div className="fm-bridge-sim-banner" data-testid="bridge-sim-banner"><FlaskConical size={14} /> Simulation — rehearsal with a simulated device. No hardware is touched. Nothing here proves anything about a real FM-1.</div>
        : <div className="fm-bridge-hw-banner"><Usb size={12} /> Physical device. {VALIDATION_STATEMENT}</div>}
      <div className="fm-toolbar">
        <Tabs<BridgeTab> active={tab} onChange={(t) => set({ tab: t })} tabs={[
          { id: 'device', label: 'Device', title: 'Identity and connection' },
          { id: 'flash', label: 'Flash', title: 'Package, safety gates, flash and post-flash check' },
          { id: 'backups', label: 'Backups', title: 'Known-good backups (local only)' },
          { id: 'recovery', label: 'Recovery', icon: <LifeBuoy size={12} />, title: 'Recovery steps for the observed state and docs/recovery.md' },
        ]} />
        {sim
          ? <Button onClick={() => void bridgeActions.stopRehearsal()} disabled={!!busy} title="Remove the simulated device and return to hardware">Leave rehearsal</Button>
          : (
            <>
              <Select<RehearsalVariant> value={rehearseAs} onChange={(v) => setRehearseAs(v)} options={REHEARSAL_OPTIONS} title="Firmware the simulated FM-1 starts with; every route from it can be rehearsed with the simulator's cross-firmware packages" />
              <Button icon={<FlaskConical size={14} />} onClick={() => void bridgeActions.startRehearsal(rehearseAs)} disabled={!!busy} title="Practise the whole flash and recovery flow on a simulated FM-1; no hardware is touched">Rehearse with simulated device</Button>
            </>
          )}
      </div>
      <div className="fm-bridge-body">
        {busy ? <div><ProgressBar /> {busy}</div> : null}
        {error ? <div className="fm-bridge-refusal" data-testid="bridge-error"><TriangleAlert size={12} /> {error}</div> : null}
        {tab === 'device' ? <DeviceTab /> : tab === 'flash' ? <FlashTab /> : tab === 'backups' ? <BackupsTab /> : <RecoveryTab />}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Firmware Workbench tab "Deploy"
// ---------------------------------------------------------------------------------------------

interface LibraryItem { id: string; name: string; packages: Array<{ version: string; sha256: string; size: number; identity: string | null; verifiedBy?: string; present: boolean }> }

/** Path of a library blob from the library root (the renderer has no `node:path`). */
export function libraryBlobPath(root: string, sha256: string): string {
  const sep = root.includes('\\') ? '\\' : '/';
  return `${root.replace(/[\\/]+$/, '')}${sep}blobs${sep}${sha256}`;
}

/** Workbench tab: pick a library package of this firmware, check it against the connected device, hand it to the Device panel. */
export function DeployTab({ firmwareId }: { firmwareId: string }) {
  const ui = useUi();
  const [lib, setLib] = useState<{ item: LibraryItem | null; root: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    void callTool<{ items: LibraryItem[]; root: string }>('hub.library', {}).then((r) => { if (alive) setLib({ item: r.items.find((i) => i.id === firmwareId) ?? null, root: r.root }); }).catch((e) => { if (alive) setErr((e as Error).message); });
    return () => { alive = false; };
  }, [firmwareId]);
  const use = async (sha256: string) => {
    if (!lib) return;
    useBridgeUi.getState().set({ tab: 'flash', gates: null, outcome: null });
    useBridgeUi.getState().setForm({ packagePath: libraryBlobPath(lib.root, sha256), expectedSha256: sha256, origin: 'external' });
    if (!useBridgeUi.getState().device) await bridgeActions.identify();
    await bridgeActions.preflight();
  };
  return (
    <div className="fm-col" data-testid="bridge-deploy-tab">
      <div className="fm-bridge-danger">{VALIDATION_STATEMENT}</div>
      {ui.sim ? <div className="fm-bridge-sim-banner">Simulation mode is on in the Device panel — leave it there to check against hardware.</div> : null}
      {err ? <div className="fm-bridge-refusal">{err}</div> : null}
      {!lib ? <div className="fm-empty">Loading the library…</div> : !lib.item || !lib.item.packages.some((p) => p.present) ? (
        <div className="fm-empty">No package of this firmware is in the offline library. Download or import it first (Versions / Package tabs).</div>
      ) : (
        <Section title="Packages in the library">
          <ul className="fm-list">
            {lib.item.packages.filter((p) => p.present).map((p) => (
              <li className="fm-list-item" key={p.sha256}>
                <div><strong>{p.identity ?? 'package'}</strong> <Badge tone="muted" title="Version">{p.version}</Badge> <span className="fm-bridge-note">{p.size} bytes{p.verifiedBy ? ` · verified by ${p.verifiedBy}` : ''}</span></div>
                <div className="fm-bridge-mono">{p.sha256}</div>
                <Button icon={<ShieldCheck size={14} />} onClick={() => void use(p.sha256)} disabled={!!ui.busy} title="Identify the connected device and run every safety gate for this package (sends only identity queries)">Check against the connected device</Button>
              </li>
            ))}
          </ul>
        </Section>
      )}
      <DeviceCard device={ui.device} />
      <GateTable gates={ui.gates} />
      <div className="fm-bridge-note">Flashing itself happens in the Device panel (Deployment workspace → Device → Flash) with its own approval; this tab only prepares and checks.</div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Registration
// ---------------------------------------------------------------------------------------------

let registered = false;

/** Register the Device panel, the Deploy workbench tab, the extraction dialog and the Web MIDI renderer services. */
export function registerBridgeUi(): void {
  registerPanel({ id: 'bridge.device', title: 'Device', component: DevicePanel, location: 'right', workspaces: ['deployment'], order: 20 });
  registerWorkbenchTab({ id: 'bridge.deploy', title: 'Deploy', order: 60, component: DeployTab, appliesTo: (fw) => fw.capability !== 'docs-only' });
  registerRomHelperUi();
  if (registered) return;
  registered = true;
  const nav = (globalThis as { navigator?: { requestMIDIAccess?: (o: { sysex: boolean }) => Promise<unknown>; mediaDevices?: { enumerateDevices?: () => Promise<Array<{ kind: string; label: string; deviceId: string }>> } } }).navigator;
  const handlers = createBridgeRendererServices({
    midiAccess: async () => {
      if (!nav?.requestMIDIAccess) throw new Error('Web MIDI is not available in this window.');
      return (await nav.requestMIDIAccess({ sysex: true })) as WebMidiAccessLike;
    },
    enumerateMedia: async () => (await nav?.mediaDevices?.enumerateDevices?.()) ?? [],
    onProgress: (progress) => useBridgeUi.getState().set({ progress }),
  });
  for (const [name, handler] of Object.entries(handlers)) registerRendererService(name, handler);
}

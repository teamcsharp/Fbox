/**
 * @fm1box/bridge/ui — the Device panel (deployment workspace) and the renderer services that run the protocol
 * engines over Web MIDI.
 *
 * The panel never flashes by itself: every action is a tool call. `device.flash` / `device.restore` carry the
 * `flash` permission, so the shell's approval modal appears for each one. The rehearsal mode drives a simulated
 * device through `device.simulate.*` and is visually unmistakable (striped banner, "SIMULATION" on every result).
 */
import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { create } from 'zustand';
import { FlaskConical, LifeBuoy, RefreshCw, ShieldCheck, TriangleAlert, Usb } from 'lucide-react';
import { Badge, Button, Checkbox, Field, ProgressBar, Section, Select, Tabs, TextInput, callTool, cx, registerPanel, registerRendererService, toast, useBridgeEvent } from '@fm1box/editor/ui';
import {
  READBACK_PATHS, RECOVERY_TREE, ROM_RECOVERY_FEASIBILITY, VALIDATION_STATEMENT,
  type Check, type ObservedState, type RecoveryStep, type UpdateProgress,
} from './index';
import { createBridgeRendererServices } from './renderer';
import type { DeviceEvent } from './services';
import type { WebMidiAccessLike } from './webmidi';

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
`;

// ---------------------------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------------------------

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
export interface BackupRow {
  id: string; kind: string; identity: string | null; deviceIdentity: string | null; sha256: string; createdAt: string; label: string; doesNotPreserve: string;
}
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
}
export interface FlashOutcome {
  simulated: boolean; ok: boolean; flashedAndReidentified: boolean; summary: string; evidencePath: string;
  failure: { kind: string; message: string; nextStep: string; likelyDeviceState: string; recoveryState: ObservedState } | null;
  stages: { verify: { requests: number; bytes: number; finished: boolean }; write: { requests: number; bytes: number; finished: boolean } };
}
export interface SimInfo { sim: string; packages: Record<string, { path: string; sha256: string; identity: string }> }

export type BridgeTab = 'device' | 'flash' | 'backups' | 'recovery';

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
  form: { packagePath: string; expectedSha256: string; buildId: string; origin: 'project-build' | 'external'; mode: 'app-only' | 'full-restore'; phrase: string; ackPower: boolean; ackRom: boolean; backupPath: string; backupLabel: string };
  set: (patch: Partial<BridgeUiState>) => void;
  setForm: (patch: Partial<BridgeUiState['form']>) => void;
}

export const EMPTY_FORM: BridgeUiState['form'] = { packagePath: '', expectedSha256: '', buildId: '', origin: 'project-build', mode: 'app-only', phrase: '', ackPower: false, ackRom: false, backupPath: '', backupLabel: '' };

export const useBridgeUi = create<BridgeUiState>((set) => ({
  tab: 'device', sim: null, busy: null, error: null, device: null, backups: [], gates: null, progress: null, outcome: null, boot: null, recoveryState: null,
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
    acknowledge: { power: form.ackPower, romFallback: form.ackRom },
    ...(device?.midi && !useBridgeUi.getState().sim ? { midiInputId: device.midi.inputId, midiOutputId: device.midi.outputId } : {}),
  };
}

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
    const input = { backupId, expectDeviceIdentity: st.device.identity, mode: st.form.mode, fullRestoreConfirmation: st.form.mode === 'full-restore' ? st.form.phrase : undefined, acknowledge: { power: st.form.ackPower, romFallback: st.form.ackRom } };
    const r = await run(st.sim ? 'SIMULATION: restoring…' : 'Waiting for approval, then restoring…', () => callTool<FlashOutcome>(st.sim ? 'device.simulate.restore' : 'device.restore', { ...simArg(), ...input }));
    useBridgeUi.getState().set({ outcome: r, tab: 'flash' });
    await bridgeActions.identify();
  },
  async verifyBoot(): Promise<void> {
    const r = await run('Checking the device after the flash…', () => callTool<NonNullable<BridgeUiState['boot']>>('device.verifyBoot', { ...simArg(), probe: true }));
    useBridgeUi.getState().set({ boot: r });
  },
  async startRehearsal(): Promise<void> {
    const r = await run('Creating a simulated device…', () => callTool<SimInfo>('device.simulate.create', { variant: 'stock', label: 'rehearsal' }));
    if (!r) return;
    const up = r.packages.update;
    useBridgeUi.getState().set({ sim: r, device: null, gates: null, outcome: null, progress: null, boot: null, backups: [], form: { ...EMPTY_FORM, origin: 'external', packagePath: up?.path ?? '', expectedSha256: up?.sha256 ?? '', backupPath: r.packages.installed?.path ?? '', backupLabel: 'simulated unit' } });
    await bridgeActions.identify();
  },
  async stopRehearsal(): Promise<void> {
    const s = useBridgeUi.getState().sim;
    if (s) await run('Removing the simulated device…', () => callTool('device.simulate.destroy', { sim: s.sim }));
    useBridgeUi.getState().set({ sim: null, device: null, gates: null, outcome: null, progress: null, boot: null, backups: [], form: { ...EMPTY_FORM } });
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
};

// ---------------------------------------------------------------------------------------------
// Views
// ---------------------------------------------------------------------------------------------

const tone = (status: string): 'ok' | 'danger' | 'warn' => (status === 'pass' ? 'ok' : status === 'fail' ? 'danger' : 'warn');

export function DeviceCard({ device }: { device: DeviceInfo | null }) {
  if (!device) return <div className="fm-empty">No device identified yet. Connect one FM-1 by USB and press Scan.</div>;
  return (
    <dl className="fm-bridge-card" data-testid="bridge-device-card">
      <dt>Identity</dt><dd><strong>{device.identity ?? 'no answer'}</strong> {device.simulated ? <Badge tone="warn">SIMULATED</Badge> : null}</dd>
      <dt>Product</dt><dd>{device.product ?? 'unknown'}</dd>
      <dt>Firmware</dt><dd>{device.firmwareName ?? device.firmwareFamily} {device.version ? `(version ${device.version})` : ''}</dd>
      <dt>State</dt><dd><Badge tone={device.loaderState === 'app' ? 'ok' : device.loaderState === 'update-loader' ? 'warn' : 'danger'}>{device.loaderState}</Badge> — {RECOVERY_TREE[device.state].title}</dd>
      <dt>Confidence</dt><dd><Badge tone={device.confidence === 'high' ? 'ok' : 'warn'}>{device.confidence}</Badge></dd>
      <dt>MIDI port</dt><dd>{device.midi ? device.midi.portName : 'none'}</dd>
      <dt>Audio input</dt><dd>{device.audioInputLabel ?? 'not matched'}</dd>
      <dt>Hardware</dt><dd>{device.hardwareRevisionHints.join('; ') || 'no hints'}</dd>
      {device.notes.length ? <><dt>Notes</dt><dd>{device.notes.join(' ')}</dd></> : null}
    </dl>
  );
}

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
              <td><Badge tone={c.blocking ? tone(c.status) : c.status === 'pass' ? 'ok' : 'muted'}>{c.status}</Badge></td>
              <td className="detail">{c.detail}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {gates.refusal ? <div className="fm-bridge-refusal" data-testid="bridge-refusal"><strong>Flashing is not possible ({gates.refusal.code}).</strong> {gates.refusal.message}</div> : <div><Badge tone="ok">all blocking gates pass</Badge></div>}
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
      {simulated ? <Badge tone="warn">SIMULATION — no hardware involved</Badge> : null}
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

function RecoveryTab() {
  const { device, recoveryState, set } = useUi();
  const state: ObservedState = recoveryState ?? device?.state ?? 'nothing-on-usb';
  return (
    <div className="fm-col">
      <div className="fm-bridge-danger">{VALIDATION_STATEMENT}</div>
      <Field label="Observed state">
        <Select<ObservedState> value={state} onChange={(v) => set({ recoveryState: v })} options={(Object.keys(RECOVERY_TREE) as ObservedState[]).map((k) => ({ value: k, label: RECOVERY_TREE[k].title }))} />
      </Field>
      <RecoveryStepView step={RECOVERY_TREE[state]} />
      <Section title="Can FM1box do mask-ROM recovery itself?">
        <p>{ROM_RECOVERY_FEASIBILITY.reason}</p>
        <p>{ROM_RECOVERY_FEASIBILITY.mainReason}</p>
        <p>{ROM_RECOVERY_FEASIBILITY.supportedDesign}</p>
      </Section>
      <Section title="Reading firmware out of a device" defaultOpen={false}>
        <table className="fm-table"><tbody>
          {READBACK_PATHS.map((p) => <tr key={p.id}><td>{p.transport}</td><td><Badge tone={p.status === 'impossible' ? 'danger' : p.status === 'implemented' ? 'ok' : 'warn'}>{p.status}</Badge></td><td>{p.reads}. {p.fm1box}</td></tr>)}
        </tbody></table>
      </Section>
    </div>
  );
}

function FlashTab() {
  const { device, gates, progress, outcome, boot, form, setForm, sim, busy } = useUi();
  const canFlash = !!gates?.allowed && !!device?.identity && !busy;
  return (
    <div className="fm-col">
      <Section title="1 · Package">
        {sim ? (
          <Field label="Synthetic package">
            <Select value={form.packagePath} onChange={(v) => { const p = Object.values(sim.packages).find((x) => x.path === v); setForm({ packagePath: v, expectedSha256: p?.sha256 ?? '' }); }}
              options={Object.entries(sim.packages).map(([k, p]) => ({ value: p.path, label: `${k} — ${p.identity}` }))} />
          </Field>
        ) : (
          <Field label="Package (.fwsc)" hint="Absolute path, e.g. from the firmware library or the build output"><TextInput value={form.packagePath} onChange={(v) => setForm({ packagePath: v })} placeholder="C:\\…\\firmware.fwsc" /></Field>
        )}
        <Field label="Expected SHA-256" hint="From the library record or the build report"><TextInput value={form.expectedSha256} onChange={(v) => setForm({ expectedSha256: v })} /></Field>
        {!sim ? <Field label="Origin"><Select value={form.origin} onChange={(v) => setForm({ origin: v as 'project-build' | 'external' })} options={[{ value: 'project-build', label: 'Built from this project (budget verdict required)' }, { value: 'external', label: 'Official / community release' }]} /></Field> : null}
        {!sim ? <Field label="FM1 Open build id" hint="Only for FM1 Open packages"><TextInput value={form.buildId} onChange={(v) => setForm({ buildId: v })} /></Field> : null}
        <Field label="Mode"><Select value={form.mode} onChange={(v) => setForm({ mode: v as 'app-only' | 'full-restore' })} options={[{ value: 'app-only', label: 'App only — boot head is never written' }, { value: 'full-restore', label: 'FULL RESTORE — rewrites the boot head' }]} /></Field>
        {form.mode === 'full-restore' ? (
          <div className="fm-bridge-danger">
            Full restore lets the package’s loader rewrite the bootloader. A power loss during that write leaves only mask-ROM recovery.
            <Field label={`Type: ${gates?.fullRestorePhrase ?? 'OVERWRITE BOOT HEAD ON <identity>'}`}><TextInput value={form.phrase} onChange={(v) => setForm({ phrase: v })} /></Field>
          </div>
        ) : null}
        <Checkbox checked={form.ackPower} onChange={(v) => setForm({ ackPower: v })} label="Battery is charged and the device is on a direct USB port" />
        <Checkbox checked={form.ackRom} onChange={(v) => setForm({ ackRom: v })} label="The mask-ROM fallback is prepared (unbricker tool, stock package, data cable) — see Recovery" />
      </Section>
      <Section title="2 · Safety gates" actions={<Button icon={<ShieldCheck size={14} />} onClick={() => void bridgeActions.preflight()} disabled={!!busy}>Run checks</Button>}>
        <GateTable gates={gates} />
      </Section>
      <Section title="3 · Flash">
        <div className="fm-row">
          <Button variant={sim ? 'primary' : 'danger'} disabled={!canFlash} onClick={() => void bridgeActions.flash()} data-testid="bridge-flash-button">
            {sim ? 'Flash the SIMULATED device' : 'Flash the device… (asks for approval)'}
          </Button>
          <span className="fm-bridge-note">One attempt. On any failure FM1box stops and tells you what to do; it never retries by itself.</span>
        </div>
        <ProgressView progress={progress} outcome={outcome} simulated={!!sim} />
      </Section>
      <Section title="4 · After the flash">
        <Button onClick={() => void bridgeActions.verifyBoot()} disabled={!!busy}>Verify boot</Button>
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
        <Field label="File" hint=".fwsc package of the installed firmware, or a 1 MiB flash image"><TextInput value={form.backupPath} onChange={(v) => setForm({ backupPath: v })} /></Field>
        <Field label="Label" hint="Units cannot be told apart over MIDI — label them yourself"><TextInput value={form.backupLabel} onChange={(v) => setForm({ backupLabel: v })} /></Field>
        <Button onClick={() => void bridgeActions.addBackup()} disabled={!!busy || !form.backupPath.trim()}>Verify and store</Button>
      </Section>
      <Section title={`Backups${sim ? ' (simulation)' : ''}`} actions={<Button onClick={() => void bridgeActions.loadBackups()} disabled={!!busy}>Reload</Button>}>
        {backups.length === 0 ? <div className="fm-empty">No backups yet. Flashing is refused without one.</div> : (
          <ul className="fm-list" data-testid="bridge-backups">
            {backups.map((b) => (
              <li className="fm-list-item" key={b.id}>
                <div><strong>{b.identity ?? 'flash image'}</strong> <Badge tone="muted">{b.kind}</Badge> {b.label} <span className="fm-bridge-note">{b.createdAt} · for {b.deviceIdentity ?? 'unidentified device'}</span></div>
                <div className="fm-bridge-mono">{b.sha256}</div>
                <div className="fm-row">
                  <Button onClick={() => void bridgeActions.verifyBackup(b.id)} disabled={!!busy}>Verify</Button>
                  {b.kind === 'reference-package' ? <Button variant="danger" onClick={() => void bridgeActions.restore(b.id)} disabled={!!busy}>{sim ? 'Restore (simulated)' : 'Restore… (asks for approval)'}</Button> : <span className="fm-bridge-note">restorable only in mask-ROM mode</span>}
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
        <Button icon={<RefreshCw size={14} />} onClick={() => void bridgeActions.identify()} disabled={!!busy}>Scan</Button>
        {sim ? (
          <>
            <Button onClick={() => void bridgeActions.simPower('power-cycle')} disabled={!!busy}>Power-cycle</Button>
            <Button onClick={() => void bridgeActions.simPower('unplug')} disabled={!!busy}>Unplug</Button>
            <Button onClick={() => void bridgeActions.simPower('plug')} disabled={!!busy}>Plug in</Button>
          </>
        ) : null}
      </div>
      <DeviceCard device={device} />
      {sim ? (
        <Section title="Inject a fault into the next simulated flash">
          <div className="fm-row">
            <Button onClick={() => void bridgeActions.simFault({ unplugAtByte: { stage: 2, bytes: 60000 } })}>Unplug in write stage</Button>
            <Button onClick={() => void bridgeActions.simFault({ powerLossAtSector: { index: 2 } })}>Power loss while writing</Button>
            <Button onClick={() => void bridgeActions.simFault({ stallAfterRequests: { stage: 2, requests: 100 } })}>Stall</Button>
            <Button onClick={() => void bridgeActions.simFault({ rejectChecksum: { stage: 1, index: 3 } })}>Reject checksum</Button>
            <Button onClick={() => void bridgeActions.simFault({ corruptBlock: { stage: 2, index: 20, how: 'payload' } })}>Corrupt block</Button>
            <Button onClick={() => void bridgeActions.simFault({})}>Clear</Button>
          </div>
        </Section>
      ) : null}
    </div>
  );
}

export function DevicePanel() {
  const { tab, sim, busy, error, set } = useUi();
  useBridgeEvent('device:event', (payload) => {
    const e = payload as DeviceEvent;
    if (e.type === 'flash-progress') useBridgeUi.getState().set({ progress: e.progress });
    if (e.type === 'backups-changed') void bridgeActions.loadBackups();
  });
  const [started, setStarted] = useState(false);
  useEffect(() => { if (!started) { setStarted(true); void bridgeActions.loadBackups(); } }, [started]);
  return (
    <div className={cx('fm-bridge', sim && 'is-sim')} data-testid="bridge-panel" data-mode={sim ? 'simulation' : 'hardware'}>
      {sim
        ? <div className="fm-bridge-sim-banner" data-testid="bridge-sim-banner"><FlaskConical size={14} /> Simulation — rehearsal with a simulated device. No hardware is touched. Nothing here proves anything about a real FM-1.</div>
        : <div className="fm-bridge-hw-banner"><Usb size={12} /> Physical device. {VALIDATION_STATEMENT}</div>}
      <div className="fm-toolbar">
        <Tabs<BridgeTab> active={tab} onChange={(t) => set({ tab: t })} tabs={[{ id: 'device', label: 'Device' }, { id: 'flash', label: 'Flash' }, { id: 'backups', label: 'Backups' }, { id: 'recovery', label: 'Recovery', icon: <LifeBuoy size={12} /> }]} />
        {sim
          ? <Button onClick={() => void bridgeActions.stopRehearsal()} disabled={!!busy}>Leave rehearsal</Button>
          : <Button icon={<FlaskConical size={14} />} onClick={() => void bridgeActions.startRehearsal()} disabled={!!busy}>Rehearse with simulated device</Button>}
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
// Registration
// ---------------------------------------------------------------------------------------------

let registered = false;

/** Register the Device panel and the Web MIDI renderer services (scan / identify / stability / flash / cancel / probe). */
export function registerBridgeUi(): void {
  registerPanel({ id: 'bridge.device', title: 'Device', component: DevicePanel, location: 'right', workspaces: ['deployment'], order: 20 });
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

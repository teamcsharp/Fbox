/**
 * @fm1box/runtime/ui — first-run SetupWizard and SettingsDialog (React, renderer side).
 *
 * Everything here talks to the main process through tools only (`@fm1box/editor/ui`); there is no
 * network access and no Node API in this file. Styling is plain CSS (`runtimeCss`, classes prefixed
 * `fm-rt-`) on top of the shell's `--fm-*` variables.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { invokeTool, registerDialog, useBridgeEvent, useDialog, useTool } from '@fm1box/editor/ui';
import type { ModelChoice, ProvisionPlan, ProvisionStep } from './catalog';
import type { DependencySummary } from './deps';
import { LAN_PROBE_LIMITS } from './netclass';
import { fmtBytes, fmtDuration, type AuditEntry, type ProvisionJobStatus, type ServiceStatus, type SetupProgressEvent } from './services';
import { MODEL_ROLE_IDS, type ModelRoleId, type Profile, type Settings, type SettingsView } from './settings';
import type { SystemInfo, SystemSummary } from './system';
import { WIZARD_STEPS, type ComponentsReport, type RemovableId, type RemoveDataResult, type SetupView, type SmokeReport, type UninstallItem, type UninstallPlan, type WizardStepId } from './wizard';

// ---------------------------------------------------------------------------------------------
// Stylesheet
// ---------------------------------------------------------------------------------------------

export const runtimeCss = `
.fm-rt{color:var(--fm-text);font-size:13px;line-height:1.45;display:flex;flex-direction:column;height:100%;min-height:0;background:var(--fm-bg)}
.fm-rt *{box-sizing:border-box}
.fm-rt h1{font-size:18px;margin:0;font-weight:600}
.fm-rt h2{font-size:15px;margin:0 0 6px;font-weight:600}
.fm-rt h3{font-size:12px;margin:14px 0 6px;font-weight:600;text-transform:uppercase;letter-spacing:.04em;color:var(--fm-muted)}
.fm-rt p{margin:0 0 8px}
.fm-rt-muted{color:var(--fm-muted)}
.fm-rt-header{display:flex;align-items:center;gap:12px;padding:12px 16px;border-bottom:1px solid var(--fm-border);background:var(--fm-panel)}
.fm-rt-header .fm-rt-grow{flex:1;min-width:0}
.fm-rt-body{display:flex;flex:1;min-height:0}
.fm-rt-nav{width:230px;flex:none;border-right:1px solid var(--fm-border);background:var(--fm-panel);overflow:auto;padding:8px 0;margin:0;list-style:none}
.fm-rt-nav li{display:flex;align-items:center;gap:8px;padding:7px 14px;color:var(--fm-muted)}
.fm-rt-nav li[data-current="true"]{color:var(--fm-text);background:var(--fm-bg);box-shadow:inset 3px 0 0 var(--fm-accent)}
.fm-rt-nav li[data-status="done"]{color:var(--fm-text)}
.fm-rt-nav button{all:unset;cursor:pointer;flex:1}
.fm-rt-dot{width:9px;height:9px;border-radius:50%;flex:none;border:1px solid var(--fm-border);background:transparent}
.fm-rt-dot[data-tone="ok"]{background:var(--fm-ok);border-color:var(--fm-ok)}
.fm-rt-dot[data-tone="warn"]{background:var(--fm-warn);border-color:var(--fm-warn)}
.fm-rt-dot[data-tone="danger"]{background:var(--fm-danger);border-color:var(--fm-danger)}
.fm-rt-dot[data-tone="accent"]{background:var(--fm-accent);border-color:var(--fm-accent)}
.fm-rt-main{flex:1;min-width:0;overflow:auto;padding:18px 22px}
.fm-rt-footer{display:flex;gap:8px;align-items:center;padding:10px 16px;border-top:1px solid var(--fm-border);background:var(--fm-panel)}
.fm-rt-footer .fm-rt-grow{flex:1}
.fm-rt-btn{font:inherit;color:var(--fm-text);background:var(--fm-panel);border:1px solid var(--fm-border);border-radius:5px;padding:5px 12px;cursor:pointer}
.fm-rt-btn:hover:not(:disabled){border-color:var(--fm-accent)}
.fm-rt-btn:disabled{opacity:.5;cursor:default}
.fm-rt-btn[data-kind="primary"]{background:var(--fm-accent);border-color:var(--fm-accent);color:var(--fm-bg);font-weight:600}
.fm-rt-btn[data-kind="danger"]{border-color:var(--fm-danger);color:var(--fm-danger)}
.fm-rt-btn[data-kind="link"]{border:none;background:none;padding:0;color:var(--fm-accent);text-decoration:underline}
.fm-rt-input,.fm-rt select{font:inherit;color:var(--fm-text);background:var(--fm-bg);border:1px solid var(--fm-border);border-radius:5px;padding:5px 8px;min-width:0}
.fm-rt-input{width:100%}
.fm-rt-row{display:flex;gap:8px;align-items:center;margin:0 0 8px}
.fm-rt-row>.fm-rt-grow{flex:1;min-width:0}
.fm-rt-field{display:grid;grid-template-columns:170px 1fr;gap:8px;align-items:center;margin:0 0 8px}
.fm-rt-field>label{color:var(--fm-muted)}
.fm-rt-card{border:1px solid var(--fm-border);border-radius:7px;background:var(--fm-panel);padding:10px 12px;margin:0 0 10px}
.fm-rt-card[data-selected="true"]{border-color:var(--fm-accent);box-shadow:0 0 0 1px var(--fm-accent)}
.fm-rt-cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:10px;margin:0 0 10px}
.fm-rt-cards>.fm-rt-card{margin:0;cursor:pointer;text-align:left;font:inherit;color:inherit}
.fm-rt-badge{display:inline-block;font-size:11px;line-height:1;padding:3px 7px;border-radius:9px;border:1px solid var(--fm-border);color:var(--fm-muted);white-space:nowrap}
.fm-rt-badge[data-tone="ok"]{border-color:var(--fm-ok);color:var(--fm-ok)}
.fm-rt-badge[data-tone="warn"]{border-color:var(--fm-warn);color:var(--fm-warn)}
.fm-rt-badge[data-tone="danger"]{border-color:var(--fm-danger);color:var(--fm-danger)}
.fm-rt-badge[data-tone="accent"]{border-color:var(--fm-accent);color:var(--fm-accent)}
.fm-rt-table{width:100%;border-collapse:collapse;margin:0 0 10px}
.fm-rt-table th{text-align:left;font-weight:600;color:var(--fm-muted);font-size:11px;text-transform:uppercase;letter-spacing:.04em}
.fm-rt-table th,.fm-rt-table td{padding:5px 8px;border-bottom:1px solid var(--fm-border);vertical-align:top}
.fm-rt-table td.fm-rt-num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
.fm-rt-mono{font-family:ui-monospace,Consolas,monospace;font-size:12px;word-break:break-all}
.fm-rt-bar{height:7px;border-radius:4px;background:var(--fm-border);overflow:hidden;min-width:60px}
.fm-rt-bar>i{display:block;height:100%;background:var(--fm-accent);transition:width .2s}
.fm-rt-bar[data-indeterminate="true"]>i{width:35%;animation:fm-rt-slide 1.2s linear infinite}
@keyframes fm-rt-slide{from{margin-left:-35%}to{margin-left:100%}}
.fm-rt-alert{border:1px solid var(--fm-border);border-left:3px solid var(--fm-warn);border-radius:5px;padding:8px 10px;margin:0 0 10px;background:var(--fm-panel)}
.fm-rt-alert[data-tone="danger"]{border-left-color:var(--fm-danger)}
.fm-rt-alert[data-tone="ok"]{border-left-color:var(--fm-ok)}
.fm-rt-tabs{display:flex;gap:2px;padding:0 12px;border-bottom:1px solid var(--fm-border);background:var(--fm-panel)}
.fm-rt-tabs button{all:unset;cursor:pointer;padding:8px 12px;color:var(--fm-muted);border-bottom:2px solid transparent}
.fm-rt-tabs button[aria-selected="true"]{color:var(--fm-text);border-bottom-color:var(--fm-accent)}
.fm-rt-ready{text-align:center;padding:40px 20px}
.fm-rt-ready .fm-rt-mark{width:64px;height:64px;border-radius:50%;border:3px solid var(--fm-ok);color:var(--fm-ok);font-size:34px;line-height:58px;margin:0 auto 14px}
.fm-rt-ready[data-verified="false"] .fm-rt-mark{border-color:var(--fm-warn);color:var(--fm-warn)}
.fm-rt-ready ul{text-align:left;max-width:760px;margin:8px auto}
.fm-rt-ready ol{text-align:left;max-width:760px;margin:8px auto;padding-left:20px}
.fm-rt-log{max-height:180px;overflow:auto;background:var(--fm-bg);border:1px solid var(--fm-border);border-radius:5px;padding:6px 8px;white-space:pre-wrap}
.fm-rt-check{display:flex;gap:8px;align-items:flex-start;margin:0 0 8px}
.fm-rt-check input{margin-top:2px}
.fm-rt-badge[data-tone="muted"]{border-style:dashed}
.fm-rt-chips{display:flex;flex-wrap:wrap;gap:4px;margin:4px 0 0}
.fm-rt-chip{font-family:ui-monospace,Consolas,monospace;font-size:11px;line-height:1;padding:3px 6px;border-radius:4px;border:1px solid var(--fm-border);background:var(--fm-bg);color:var(--fm-text);white-space:nowrap}
.fm-rt-details{border:1px solid var(--fm-border);border-radius:6px;margin:0 0 8px;background:var(--fm-panel)}
.fm-rt-details>summary{cursor:pointer;padding:6px 10px;user-select:none}
.fm-rt-details>summary:focus-visible{outline:1px solid var(--fm-accent)}
.fm-rt-details>div{padding:0 10px 6px}
.fm-rt-details .fm-rt-table{margin:0}
.fm-rt-details .fm-rt-table tr:last-child td{border-bottom:none}
.fm-rt-main h2{margin-top:0}
`;

// ---------------------------------------------------------------------------------------------
// Small building blocks
// ---------------------------------------------------------------------------------------------

type Tone = 'ok' | 'warn' | 'danger' | 'accent' | 'muted';
interface UiError { code?: string; message: string; hint?: string }

const TONES: Record<string, Tone> = {
  found: 'ok', reachable: 'ok', pass: 'ok', done: 'ok', running: 'ok', fits: 'ok', allow: 'ok', external: 'ok',
  outdated: 'warn', unauthorized: 'warn', blocked: 'warn', tight: 'warn', backoff: 'warn', unhealthy: 'warn', skipped: 'muted', cancelled: 'warn', starting: 'accent', active: 'accent', stopping: 'accent',
  incompatible: 'danger', fail: 'danger', failed: 'danger', deny: 'danger', 'too-large': 'danger',
  // "offline" (nothing answers) is deliberately not the tone of "incompatible" (something answers, but it is no inference server).
  missing: 'muted', pending: 'muted', stopped: 'muted', offline: 'muted', cpu: 'accent',
};
export const toneOf = (state: string | null | undefined): Tone => (state ? TONES[state] ?? 'muted' : 'muted');

function Badge({ state, children }: { state: string | null | undefined; children?: ReactNode }) {
  return <span className="fm-rt-badge" data-tone={toneOf(state)}>{children ?? state ?? 'unknown'}</span>;
}
/**
 * Button of the runtime dialogs. Most buttons disable themselves while their action runs; a focused
 * button that becomes disabled would drop the keyboard focus to <body>, outside the dialog, where Escape
 * and Tab no longer reach it. The focus is handed to the surrounding dialog instead.
 */
function Btn({ kind, children, disabled, onFocus, onBlur, ...rest }: { kind?: 'primary' | 'danger' | 'link'; children: ReactNode } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  const ref = useRef<HTMLButtonElement>(null);
  const focused = useRef(false);
  useLayoutEffect(() => {
    if (!disabled || !(focused.current || document.activeElement === ref.current)) return;
    focused.current = false;
    const holder = ref.current?.closest<HTMLElement>('[role="dialog"]');
    if (holder && (document.activeElement === ref.current || document.activeElement === document.body || !document.activeElement)) holder.focus({ preventScroll: true });
  }, [disabled]);
  return (
    <button ref={ref} type="button" className="fm-rt-btn" data-kind={kind} disabled={disabled}
      onFocus={(e) => { focused.current = true; onFocus?.(e); }} onBlur={(e) => { if (!e.currentTarget.disabled) focused.current = false; onBlur?.(e); }} {...rest}>{children}</button>
  );
}
function Bar({ value, max }: { value: number | null; max: number | null }) {
  const known = value !== null && max !== null && max > 0;
  return (
    <div className="fm-rt-bar" data-indeterminate={!known} role="progressbar" aria-valuemin={0} aria-valuemax={known ? max! : undefined} aria-valuenow={known ? value! : undefined}>
      <i style={known ? { width: `${Math.min(100, (value! / max!) * 100)}%` } : undefined} />
    </div>
  );
}
function ErrorBox({ error, onRetry }: { error: UiError | null | undefined; onRetry?: () => void }) {
  if (!error) return null;
  return (
    <div className="fm-rt-alert" data-tone="danger" role="alert">
      <strong>{error.message}</strong>
      {error.hint ? <div className="fm-rt-muted">{error.hint}</div> : null}
      {onRetry ? <div style={{ marginTop: 6 }}><Btn title="Do the failed action again" onClick={onRetry}>Try again</Btn></div> : null}
    </div>
  );
}
const unknownText = (v: unknown): string => (v === null || v === undefined || v === 'unknown' ? 'unknown' : String(v));

async function call<T>(name: string, input?: unknown): Promise<T> {
  const r = await invokeTool<T>(name, input ?? {});
  if (r.ok) return r.data;
  throw Object.assign(new Error(r.error.message), { code: r.error.code, hint: r.error.hint });
}
const toUiError = (e: unknown): UiError => ({ message: e instanceof Error ? e.message : String(e), code: (e as UiError)?.code, hint: (e as UiError)?.hint });

/** Run tool calls with busy / error state. */
function useAction(): { busy: boolean; error: UiError | null; run: <T>(work: () => Promise<T>) => Promise<T | undefined>; clear: () => void } {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<UiError | null>(null);
  const run = useCallback(async <T,>(work: () => Promise<T>): Promise<T | undefined> => {
    setBusy(true);
    setError(null);
    try {
      return await work();
    } catch (e) {
      setError(toUiError(e));
      return undefined;
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, error, run, clear: () => setError(null) };
}

function useProgressEvents(): { job: ProvisionJobStatus | null; smoke: Extract<SetupProgressEvent, { kind: 'smoke' }> | null; lan: Extract<SetupProgressEvent, { kind: 'lan' }> | null; phase: string | null; wizardTick: number } {
  const [job, setJob] = useState<ProvisionJobStatus | null>(null);
  const [smoke, setSmoke] = useState<Extract<SetupProgressEvent, { kind: 'smoke' }> | null>(null);
  const [lan, setLan] = useState<Extract<SetupProgressEvent, { kind: 'lan' }> | null>(null);
  const [phase, setPhase] = useState<string | null>(null);
  const [wizardTick, setWizardTick] = useState(0);
  useBridgeEvent('setup:progress', (payload) => {
    const e = payload as SetupProgressEvent;
    if (!e || typeof e !== 'object') return;
    if (e.kind === 'provision') setJob(e.job);
    else if (e.kind === 'smoke') setSmoke(e);
    else if (e.kind === 'lan') setLan(e);
    else if (e.kind === 'detect') setPhase(e.phase);
    else if (e.kind === 'wizard') setWizardTick((t) => t + 1);
  });
  useEffect(() => {
    void invokeTool<{ job: ProvisionJobStatus | null }>('provision.status').then((r) => { if (r.ok && r.data.job) setJob((cur) => cur ?? r.data.job); });
  }, []);
  return { job, smoke, lan, phase, wizardTick };
}

// ---------------------------------------------------------------------------------------------
// Shared panels
// ---------------------------------------------------------------------------------------------

function SystemTable({ summary }: { summary: SystemSummary }) {
  const gpus = summary.gpus === 'unknown' ? 'unknown' : summary.gpus.length === 0 ? 'none detected' : summary.gpus.map((g) => `${g.name} — ${g.memoryGiB === null ? 'memory unknown' : `${g.memoryGiB} GiB ${g.memoryKind}`}, driver ${g.driver}`).join('; ');
  const rows: [string, string][] = [
    ['Operating system', `${summary.os}, ${summary.arch}`], ['Processor', summary.cpu], ['Memory', summary.ramGiB === null ? 'unknown' : `${summary.ramGiB} GiB`], ['Graphics', gpus],
    ['Acceleration', summary.acceleration.join(', ') || 'unknown'],
    ...summary.disks.map((d): [string, string] => [`Free space (${d.role})`, `${d.freeGiB === null ? 'unknown' : `${d.freeGiB} GiB`} — ${d.path}`]),
    ['Audio endpoints', unknownText(summary.audioEndpoints)], ['MIDI endpoints', unknownText(summary.midiEndpoints)], ['USB devices', unknownText(summary.usbDevices)],
  ];
  return (
    <table className="fm-rt-table"><tbody>
      {rows.map(([k, v]) => <tr key={k}><td className="fm-rt-muted" style={{ width: 170 }}>{k}</td><td>{v}</td></tr>)}
    </tbody></table>
  );
}

/** Names behind the counts of the summary: what was enumerated and by which command. Nothing is listed that was not detected. */
function SystemDevices({ info }: { info: SystemInfo }) {
  const count = (f: { value: unknown[] | null }) => (f.value === null ? 'unknown' : String(f.value.length));
  return (
    <div data-testid="system-devices">
      <details className="fm-rt-details" data-list="acceleration">
        <summary>Acceleration backends <span className="fm-rt-muted">({info.acceleration.filter((a) => a.available === true).map((a) => a.id).join(', ') || 'none verified'})</span></summary>
        <div><table className="fm-rt-table"><tbody>
          {info.acceleration.map((a) => <tr key={a.id}><td style={{ width: 90 }}>{a.id}</td><td style={{ width: 110 }}><Badge state={a.available === true ? 'found' : a.available === false ? 'missing' : null}>{a.available === true ? 'available' : a.available === false ? 'not available' : 'unknown'}</Badge></td><td className="fm-rt-muted">{a.evidence}</td></tr>)}
        </tbody></table></div>
      </details>
      <details className="fm-rt-details" data-list="audio">
        <summary>Audio endpoints <span className="fm-rt-muted">({count(info.audio)})</span></summary>
        <div>{info.audio.value === null ? <p className="fm-rt-muted">{info.audio.source}</p> : info.audio.value.length === 0 ? <p className="fm-rt-muted">None present.</p> : (
          <table className="fm-rt-table"><tbody>{info.audio.value.map((e, i) => <tr key={`${e.id ?? ''}${e.name}${i}`}><td>{e.name}</td><td className="fm-rt-muted" style={{ width: 90 }}>{e.direction}</td></tr>)}</tbody></table>
        )}{info.audio.value !== null ? <p className="fm-rt-muted">Source: {info.audio.source}</p> : null}</div>
      </details>
      <details className="fm-rt-details" data-list="midi">
        <summary>MIDI endpoints <span className="fm-rt-muted">({count(info.midi)})</span></summary>
        <div>{info.midi.value === null ? <p className="fm-rt-muted">{info.midi.source}</p> : info.midi.value.length === 0 ? <p className="fm-rt-muted">None present.</p> : (
          <table className="fm-rt-table"><tbody>{info.midi.value.map((e, i) => <tr key={`${e.id ?? ''}${e.name}${e.direction}${i}`}><td>{e.name}</td><td className="fm-rt-muted" style={{ width: 90 }}>{e.direction}</td></tr>)}</tbody></table>
        )}{info.midi.value !== null ? <p className="fm-rt-muted">Source: {info.midi.source}. Ports are only listed; none is opened.</p> : null}</div>
      </details>
      <details className="fm-rt-details" data-list="usb">
        <summary>USB devices <span className="fm-rt-muted">({count(info.usb)})</span></summary>
        <div>{info.usb.value === null ? <p className="fm-rt-muted">{info.usb.source}</p> : info.usb.value.length === 0 ? <p className="fm-rt-muted">None present.</p> : (
          <table className="fm-rt-table"><tbody>{info.usb.value.map((d, i) => (
            <tr key={`${d.vid}${d.pid}${d.serial ?? ''}${i}`}>
              <td>{d.name ?? <span className="fm-rt-muted">name unknown</span>}{d.match ? <> <Badge state="found">{d.match}</Badge></> : null}</td>
              <td className="fm-rt-mono" style={{ width: 100 }}>{d.vid}:{d.pid}</td>
              <td className="fm-rt-muted">{d.manufacturer ?? ''}</td>
            </tr>
          ))}</tbody></table>
        )}{info.usb.value !== null ? <p className="fm-rt-muted">Source: {info.usb.source}</p> : null}</div>
      </details>
      {info.warnings.length ? <div className="fm-rt-alert">Detection reported {info.warnings.length} problem(s):<ul>{info.warnings.map((w) => <li key={w}>{w}</li>)}</ul></div> : null}
    </div>
  );
}

function DependencyTable({ items }: { items: DependencySummary[] }) {
  return (
    <table className="fm-rt-table" data-testid="dependency-table">
      <thead><tr><th>Tool</th><th>State</th><th>Version</th><th>Found</th><th>What to do</th></tr></thead>
      <tbody>
        {items.map((d) => (
          <tr key={d.id} data-dep={d.id} data-state={d.state}>
            <td>{d.name}<div className="fm-rt-muted">{d.need}</div></td>
            <td><Badge state={d.state} /></td>
            <td>{d.version ?? (d.state === 'missing' ? '—' : 'unknown')}</td>
            <td>
              {d.detail ? <span className="fm-rt-muted">{d.detail}</span> : null}
              {d.models === null ? <div className="fm-rt-muted">Its models could not be listed.</div> : d.models?.length ? <div className="fm-rt-chips" aria-label={`Models in ${d.name}`}>{d.models.map((m) => <span key={m} className="fm-rt-chip">{m}</span>)}</div> : null}
            </td>
            <td className="fm-rt-muted">{d.remediation || 'Nothing — it will be reused.'}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function JobView({ job, onCancel }: { job: ProvisionJobStatus | null; onCancel: () => void }) {
  if (!job) return null;
  return (
    <div className="fm-rt-card">
      <div className="fm-rt-row">
        <strong className="fm-rt-grow">Downloads</strong><Badge state={job.state} />
        {job.state === 'running' ? <Btn kind="danger" title="Stop the downloads; partial files are kept and resume next time" onClick={onCancel}>Cancel</Btn> : null}
      </div>
      {job.steps.map((s) => (
        <div key={s.id} style={{ marginBottom: 8 }}>
          <div className="fm-rt-row" style={{ marginBottom: 3 }}>
            <span className="fm-rt-grow">{s.title}</span>
            <span className="fm-rt-muted">{s.state === 'running' ? `${fmtBytes(s.bytes)} of ${fmtBytes(s.total)}${s.bytesPerSecond ? ` · ${fmtBytes(s.bytesPerSecond)}/s` : ''}${s.etaSeconds !== null ? ` · ${fmtDuration(s.etaSeconds)} left` : ''}` : ''}</span>
            <Badge state={s.state} />
          </div>
          {s.state === 'running' ? <><Bar value={s.bytes} max={s.total} /><div className="fm-rt-muted">{s.phase}</div></> : null}
          {s.error ? <ErrorBox error={{ message: s.error.message, hint: s.error.hint ?? undefined }} /> : null}
        </div>
      ))}
      {job.resumable ? <div className="fm-rt-muted">Partial downloads are kept: starting again continues where it stopped.</div> : null}
    </div>
  );
}

/** Plan steps of the given dependencies with sizes, consent and progress. */
function ProvisionPanel({ plan, job, only, selectedModel, onDone, reload }: { plan: ProvisionPlan; job: ProvisionJobStatus | null; only: (s: ProvisionStep) => boolean; selectedModel?: string | null; onDone?: () => void; reload: () => void }) {
  const steps = plan.steps.filter(only);
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const [consent, setConsent] = useState(false);
  const act = useAction();
  const isPicked = (s: ProvisionStep) => picked[s.id] ?? s.selectedByDefault;
  const downloadable = steps.filter((s) => (s.kind === 'download-extract' || s.kind === 'model-pull') && !s.blocked);
  const chosen = downloadable.filter(isPicked);
  const total = chosen.reduce((sum, s) => sum + (s.downloadBytes ?? 0), 0);
  const unknown = chosen.some((s) => s.downloadBytes === null);
  const running = job?.state === 'running';
  const lastState = useRef(job?.state);
  useEffect(() => {
    if (lastState.current === 'running' && job && job.state !== 'running') {
      reload();
      if (job.state === 'done') onDone?.();
    }
    lastState.current = job?.state;
  }, [job, onDone, reload]);

  return (
    <div>
      <table className="fm-rt-table" data-testid="provision-table">
        <thead><tr><th /><th>Step</th><th>Download</th><th>Memory (est.)</th></tr></thead>
        <tbody>
          {steps.map((s) => {
            const fixed = s.kind === 'reuse' || s.kind === 'user-import' || !!s.blocked;
            return (
              <tr key={s.id} data-plan-step={s.id} data-kind={s.kind}>
                <td>{fixed ? <Badge state={s.kind === 'reuse' ? 'found' : s.blocked ? 'blocked' : 'pending'}>{s.kind === 'reuse' ? 'ready' : s.blocked ? 'blocked' : 'yours'}</Badge> : <input type="checkbox" aria-label={s.title} title={`Include “${s.title}” in the download`} checked={isPicked(s)} disabled={running} onChange={(e) => setPicked((p) => ({ ...p, [s.id]: e.target.checked }))} />}</td>
                <td>{s.title}<div className="fm-rt-muted">{s.blocked ?? s.reason}</div></td>
                <td className="fm-rt-num">{s.kind === 'reuse' ? '—' : s.downloadBytes === null ? 'size not yet known' : fmtBytes(s.downloadBytes)}</td>
                <td className="fm-rt-num">{s.memoryEstimateBytes ? `~${fmtBytes(s.memoryEstimateBytes)}` : '—'}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {chosen.length > 0 && !running ? (
        <div className="fm-rt-card">
          <label className="fm-rt-check">
            <input type="checkbox" data-testid="provision-consent" title="Your agreement to download the listed items; nothing is downloaded without it" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
            <span>I agree to download {fmtBytes(total)}{unknown ? ' plus items whose size is shown when the download starts' : ''} from the official sources (github.com/ollama, registry.ollama.ai, ziglang.org). Files are checksum-verified; interrupted downloads resume.</span>
          </label>
          <Btn kind="primary" data-testid="provision-start" title="Download, verify and install the ticked items (needs your agreement above)" disabled={!consent || act.busy} onClick={() => void act.run(() => call('provision.start', { stepIds: chosen.map((s) => s.id), consent: true, ...(selectedModel ? { selectedModel } : {}) }))}>Download and install</Btn>
        </div>
      ) : null}
      <ErrorBox error={act.error} />
      <JobView job={job} onCancel={() => void call('provision.cancel')} />
      {plan.disk.enoughForDefaults === false ? <div className="fm-rt-alert">Free disk space looks too small for this selection ({fmtBytes(plan.disk.toolsFreeBytes)} for tools, {fmtBytes(plan.disk.modelsFreeBytes)} for models).</div> : null}
    </div>
  );
}

interface LanRow { baseUrl: string; sources: string[]; providerId: string | null; state: string; serverType: string; serverVersion: string | null; authRequired: boolean | null; models: string[]; modelCount: number; toolCalling: boolean | null; vision: boolean | null; latencyMs: number | null; detail: string }
interface LanResult { durationMs: number; candidates: LanRow[]; refused: { subject: string; reason: string }[]; subnet: { ran: boolean; reason: string; hostsProbed: number; subnets: string[] }; mdns: { ran: boolean; reason: string } }
interface AddResult { provider: Settings['providers'][number]; class: string; probe: { state: string; serverType: string; serverVersion?: string | null; models: string[]; modelCount?: number; toolCalling: boolean | null; vision: boolean | null; latencyMs: number | null; detail: string } | null }
/** What the last test of an endpoint in this dialog session found. */
interface ProbeView { state: string; serverType: string; serverVersion: string | null; models: string[]; modelCount: number; toolCalling: boolean | null; vision: boolean | null; latencyMs: number | null; detail: string }
const tri = (v: boolean | null): string => (v === null ? 'unknown' : v ? 'yes' : 'no');
const urlKey = (u: string): string => u.replace(/\/+$/, '').toLowerCase();
/** What each state means, in the operator's words (shown under the badge when no probe detail is at hand). */
const STATE_HELP: Record<string, string> = {
  reachable: 'An inference server answers here.',
  unauthorized: 'A server answers but wants an API key.',
  incompatible: 'Something answers, but it is not an inference server FM1box can use.',
  offline: 'Nothing answers at this address.',
};

function ModelNames({ models, total }: { models: string[]; total: number }) {
  if (total === 0) return <span className="fm-rt-muted">none</span>;
  const shown = models.slice(0, 6);
  return <div className="fm-rt-chips">{shown.map((m) => <span key={m} className="fm-rt-chip">{m}</span>)}{total > shown.length ? <span className="fm-rt-muted">+{total - shown.length} more</span> : null}</div>;
}

/** Saved endpoints, manual entry and consented discovery. */
function EndpointManager({ settings, onChanged, lanProgress }: { settings: Settings; onChanged: () => void; lanProgress: { phase: string; done: number; total: number } | null }) {
  const [url, setUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [consent, setConsent] = useState(false);
  const [result, setResult] = useState<LanResult | null>(null);
  const [probes, setProbes] = useState<Record<string, ProbeView>>({});
  const act = useAction();
  const lanReady = settings.lanEnabled && !settings.offline;
  const add = (target: string, source: 'manual' | 'discovered', key?: string) => act.run(async () => {
    const r = await call<AddResult>('lan.addEndpoint', { url: target, source, ...(key ? { apiKey: key } : {}) });
    const p = r.probe;
    if (p) setProbes((m) => ({ ...m, [urlKey(r.provider.baseUrl)]: { state: p.state, serverType: p.serverType, serverVersion: p.serverVersion ?? null, models: p.models, modelCount: p.modelCount ?? p.models.length, toolCalling: p.toolCalling, vision: p.vision, latencyMs: p.latencyMs, detail: p.detail } }));
    setUrl('');
    setApiKey('');
    onChanged();
  });
  const discover = (active: boolean) => act.run(async () => {
    const r = await call<LanResult>('lan.discover', active ? { consent: true, subnetProbe: true, mdns: true } : {});
    setResult(r);
    setProbes((m) => ({ ...m, ...Object.fromEntries(r.candidates.map((c): [string, ProbeView] => [urlKey(c.baseUrl), { state: c.state, serverType: c.serverType, serverVersion: c.serverVersion, models: c.models, modelCount: c.modelCount, toolCalling: c.toolCalling, vision: c.vision, latencyMs: c.latencyMs, detail: c.detail }])) }));
  });
  const found = result?.candidates.filter((c) => !c.providerId && !settings.providers.some((p) => urlKey(p.baseUrl) === urlKey(c.baseUrl))) ?? [];

  return (
    <div data-testid="endpoint-manager">
      {settings.offline ? <div className="fm-rt-alert">Strict offline mode is on: only services on this computer can be reached.</div>
        : !settings.lanEnabled ? <div className="fm-rt-alert">Private network services are off. Only services on this computer (127.0.0.1) can be added. Turn on “Private network services” or choose the private network profile to use servers on your LAN.</div> : null}
      <h3>Saved endpoints</h3>
      {settings.providers.length === 0 ? <p className="fm-rt-muted">None yet.</p> : (
        <table className="fm-rt-table" data-testid="endpoint-table">
          <thead><tr><th>Endpoint</th><th>State</th><th>Models</th><th>Tool calling</th><th>Vision</th><th>Latency</th><th /></tr></thead>
          <tbody>
            {settings.providers.map((p) => {
              const live = probes[urlKey(p.baseUrl)];
              const state = live?.state ?? p.lastProbe?.state ?? null;
              const latency = live ? live.latencyMs : p.lastProbe?.latencyMs ?? null;
              return (
                <tr key={p.id} data-endpoint={p.baseUrl} data-provider={p.id} data-state={state ?? 'not-checked'}>
                  <td>{p.label || p.id}<div className="fm-rt-mono fm-rt-muted">{p.baseUrl}</div><div className="fm-rt-muted">{live?.serverType && live.serverType !== 'unknown' ? live.serverType : p.kind}{live?.serverVersion ? ` ${live.serverVersion}` : ''} · {p.source}{p.secretRef ? ' · key stored' : ''}</div></td>
                  <td>{state ? <><Badge state={state} /><div className="fm-rt-muted">{live?.detail ?? STATE_HELP[state] ?? ''}</div></> : <span className="fm-rt-muted">not checked</span>}</td>
                  <td data-col="models">{live ? <ModelNames models={live.models} total={live.modelCount} /> : p.lastProbe ? <span className="fm-rt-muted">{p.lastProbe.modelCount} model(s) at the last check</span> : <span className="fm-rt-muted">—</span>}</td>
                  <td data-col="tools">{live ? tri(live.toolCalling) : <span className="fm-rt-muted">—</span>}</td>
                  <td data-col="vision">{live ? tri(live.vision) : <span className="fm-rt-muted">—</span>}</td>
                  <td data-col="latency" className="fm-rt-num">{latency === null ? '—' : `${latency} ms`}</td>
                  <td>
                    <div className="fm-rt-row" style={{ margin: 0 }}>
                      <Btn disabled={act.busy} title="Contact this endpoint again" onClick={() => void add(p.baseUrl, p.source === 'discovered' ? 'discovered' : 'manual')}>Test</Btn>
                      <Btn disabled={act.busy} title="Forget this endpoint, its stored API key and any model role that uses it" onClick={() => void act.run(async () => { await call('lan.removeEndpoint', { id: p.id }); onChanged(); })}>Remove</Btn>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      <h3>Add by address</h3>
      <div className="fm-rt-row">
        <input className="fm-rt-input fm-rt-grow" aria-label="Endpoint address" title="Address of an inference server: host, host:port or http(s) URL. Only this address is contacted." placeholder="host, host:port or http(s)://… (e.g. 192.168.1.20:11434)" value={url} onChange={(e) => setUrl(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && url.trim() && !act.busy) void add(url.trim(), 'manual', apiKey || undefined); }} />
        <input className="fm-rt-input" style={{ width: 190 }} type="password" autoComplete="off" aria-label="API key" title="Optional API key; stored in the operating system's credential storage, never in settings or project files" placeholder="API key (optional)" value={apiKey} onChange={(e) => setApiKey(e.target.value)} />
        <Btn kind="primary" disabled={!url.trim() || act.busy} title="Contact this address once, identify the server and save it as an approved endpoint" onClick={() => void add(url.trim(), 'manual', apiKey || undefined)}>Test and add</Btn>
      </div>
      <p className="fm-rt-muted">Only the address you type is contacted. An API key is stored in the operating system's credential storage, never in settings or project files.</p>
      <ErrorBox error={act.error} />
      <h3>Find servers on my network</h3>
      <div className="fm-rt-row"><Btn disabled={act.busy || settings.providers.length === 0} title="Contact the saved endpoints again and show their current state" onClick={() => void discover(false)}>Check saved endpoints</Btn></div>
      <label className="fm-rt-check">
        <input type="checkbox" checked={consent} disabled={!lanReady} title="Your consent for a bounded search of your own private network" onChange={(e) => setConsent(e.target.checked)} />
        <span>Allow FM1box to look for inference servers on the private network this computer is directly attached to: an mDNS query and a connection attempt to ports {LAN_PROBE_LIMITS.ports.join(', ')} on at most {LAN_PROBE_LIMITS.maxHosts} addresses. Public addresses are never contacted.</span>
      </label>
      <div className="fm-rt-row"><Btn disabled={!consent || !lanReady || act.busy} title="Look for inference servers on your private network (needs the consent above)" onClick={() => void discover(true)}>Search my network</Btn>{act.busy && lanProgress ? <span className="fm-rt-muted">{lanProgress.phase}: {lanProgress.done} / {lanProgress.total}</span> : null}</div>
      {result ? (
        <div>
          <p className="fm-rt-muted">{result.subnet.ran ? `${result.subnet.reason} (${result.subnet.subnets.join(', ')}). ` : ''}{result.mdns.ran ? `mDNS: ${result.mdns.reason}. ` : ''}Took {(result.durationMs / 1000).toFixed(1)} s.</p>
          {found.length === 0 ? <p className="fm-rt-muted">{result.subnet.ran || result.mdns.ran ? 'No further servers found.' : 'Saved endpoints were checked; their state is shown above.'}</p> : (
            <table className="fm-rt-table" data-testid="endpoint-found">
              <thead><tr><th>Server</th><th>State</th><th>Models</th><th>Tool calling</th><th>Vision</th><th>Latency</th><th /></tr></thead>
              <tbody>
                {found.map((c) => (
                  <tr key={c.baseUrl} data-endpoint={c.baseUrl} data-state={c.state}>
                    <td><span className="fm-rt-mono">{c.baseUrl}</span><div className="fm-rt-muted">{c.serverType}{c.serverVersion ? ` ${c.serverVersion}` : ''} · {c.sources.join(', ')}</div></td>
                    <td><Badge state={c.state} /><div className="fm-rt-muted">{c.detail}</div></td>
                    <td><ModelNames models={c.models} total={c.modelCount} /></td>
                    <td>{tri(c.toolCalling)}</td><td>{tri(c.vision)}</td>
                    <td className="fm-rt-num">{c.latencyMs === null ? '—' : `${c.latencyMs} ms`}</td>
                    <td>{c.state === 'reachable' || c.state === 'unauthorized' ? <Btn disabled={act.busy} title="Save this server as an approved endpoint" onClick={() => void add(c.baseUrl, 'discovered')}>Approve</Btn> : null}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {result.refused.length ? <details><summary className="fm-rt-muted">{result.refused.length} not contacted</summary><ul>{result.refused.map((r) => <li key={r.subject}><span className="fm-rt-mono">{r.subject}</span> — {r.reason}</li>)}</ul></details> : null}
        </div>
      ) : null}
    </div>
  );
}

function DirField({ label, value, placeholder, onChange }: { label: string; value: string | null; placeholder: string; onChange: (v: string | null) => void }) {
  return (
    <div className="fm-rt-field">
      <label>{label}</label>
      <div className="fm-rt-row" style={{ margin: 0 }}>
        <input className="fm-rt-input fm-rt-grow" aria-label={label} title={`${label}: type a folder path; empty uses the default shown`} value={value ?? ''} placeholder={placeholder} onChange={(e) => onChange(e.target.value.trim() ? e.target.value : null)} />
        <Btn title={`Choose the ${label.toLowerCase()} folder with the system folder picker`} onClick={() => void invokeTool<{ path: string | null }>('settings.pickDirectory', { title: label, ...(value ? { defaultPath: value } : {}) }).then((r) => { if (r.ok && r.data.path) onChange(r.data.path); })}>Browse…</Btn>
      </div>
    </div>
  );
}

/** Workspace / cache / model folders, device profile and audio / MIDI routing. */
function ConfigureForm({ view, system, onSaved, deviceProfiles, saveLabel }: { view: SettingsView; system: SystemInfo | null; onSaved: () => void; deviceProfiles?: { id: string; label: string }[]; saveLabel: string }) {
  const s = view.settings;
  const [dirs, setDirs] = useState(s.directories);
  const [device, setDevice] = useState(s.deviceProfile);
  const [audio, setAudio] = useState(s.audio);
  const [midiIn, setMidiIn] = useState(s.midi.inputs);
  const act = useAction();
  const outputs = (system?.audio.value ?? []).filter((e) => e.direction !== 'input');
  const inputs = (system?.audio.value ?? []).filter((e) => e.direction !== 'output');
  const midiInputs = (system?.midi.value ?? []).filter((e) => e.direction !== 'output');
  const save = () => act.run(async () => {
    await call('settings.set', { patch: { directories: dirs, deviceProfile: device, audio, midi: { inputs: midiIn } } });
    onSaved();
  });
  return (
    <div>
      <h3>Folders</h3>
      <DirField label="Workspace (your projects)" value={dirs.workspace} placeholder={view.effective.workspace} onChange={(v) => setDirs((d) => ({ ...d, workspace: v }))} />
      <DirField label="Cache" value={dirs.cache} placeholder={view.effective.cache} onChange={(v) => setDirs((d) => ({ ...d, cache: v }))} />
      <DirField label="AI models" value={dirs.models} placeholder={`${view.effective.models} (${view.effective.modelsSource})`} onChange={(v) => setDirs((d) => ({ ...d, models: v }))} />
      <h3>Device</h3>
      <div className="fm-rt-field">
        <label>Device profile</label>
        {deviceProfiles?.length
          ? <select aria-label="Device profile" title="Hardware profile of your FM-1 (display, buttons, encoders)" value={device ?? ''} onChange={(e) => setDevice(e.target.value || null)}><option value="">Not chosen</option>{deviceProfiles.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</select>
          : <input className="fm-rt-input" aria-label="Device profile" title="Hardware profile id of your FM-1; no profiles were offered by this build" value={device ?? ''} placeholder="not chosen" onChange={(e) => setDevice(e.target.value.trim() || null)} />}
      </div>
      <h3>Audio and MIDI</h3>
      <div className="fm-rt-field">
        <label>Audio output</label>
        <select aria-label="Audio output" title="Where the emulator plays sound; only devices detected on this computer are offered" value={audio.outputDevice ?? ''} onChange={(e) => setAudio((a) => ({ ...a, outputDevice: e.target.value || null }))}>
          <option value="">System default</option>
          {outputs.map((e) => <option key={`${e.id ?? ''}${e.name}`} value={e.name}>{e.name}</option>)}
          {audio.outputDevice && !outputs.some((e) => e.name === audio.outputDevice) ? <option value={audio.outputDevice}>{audio.outputDevice} (not connected)</option> : null}
        </select>
      </div>
      <div className="fm-rt-field">
        <label>Audio input</label>
        <select aria-label="Audio input" title="Audio input FM1box may record from; none is opened until a feature asks for it" value={audio.inputDevice ?? ''} onChange={(e) => setAudio((a) => ({ ...a, inputDevice: e.target.value || null }))}>
          <option value="">None</option>
          {inputs.map((e) => <option key={`${e.id ?? ''}${e.name}`} value={e.name}>{e.name}</option>)}
        </select>
      </div>
      <div className="fm-rt-field">
        <label>MIDI inputs</label>
        <div>
          {system?.midi.value === null || system === null ? <span className="fm-rt-muted">MIDI ports could not be listed here ({system?.midi.source ?? 'detection has not run'}); they can still be chosen in the Twin panel.</span>
            : midiInputs.length === 0 ? <span className="fm-rt-muted">No MIDI input connected.</span>
              : midiInputs.map((e) => (
                <label key={`${e.id ?? ''}${e.name}`} className="fm-rt-check" style={{ margin: 0 }}>
                  <input type="checkbox" title={`Use the MIDI input “${e.name}”`} checked={midiIn.includes(e.name)} onChange={(ev) => setMidiIn((m) => (ev.target.checked ? [...m, e.name] : m.filter((x) => x !== e.name)))} /><span>{e.name}</span>
                </label>
              ))}
        </div>
      </div>
      <ErrorBox error={act.error} />
      <Btn kind="primary" disabled={act.busy} title="Store the folders, device profile and audio / MIDI routing" onClick={() => void save()}>{saveLabel}</Btn>
    </div>
  );
}

function SmokeResults({ report, testId = 'smoke-results' }: { report: SmokeReport; testId?: string }) {
  return (
    <table className="fm-rt-table" data-testid={testId} data-verdict={report.verdict}>
      <thead><tr><th>Check</th><th>Result</th><th>Details</th></tr></thead>
      <tbody>
        {report.results.map((r) => (
          <tr key={r.id} data-check={r.id} data-status={r.status}>
            <td>{r.title}</td><td><Badge state={r.status} /></td>
            <td>{r.detail}{r.remediation ? <div className="fm-rt-muted">{r.remediation}</div> : null}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * "Test" for an endpoint + model: a real chat request and a real tool-call request (models.test). The
 * result table stays until the endpoint or model changes; a model the server lacks fails with its HTTP error.
 */
function ModelTest({ providerId, model, testId }: { providerId: string; model: string; testId: string }) {
  const act = useAction();
  const [report, setReport] = useState<{ key: string; report: SmokeReport } | null>(null);
  const key = `${providerId}\n${model.trim()}`;
  const shown = report?.key === key ? report.report : null;
  return (
    <div data-testid={testId} data-verdict={shown?.verdict ?? ''}>
      <div className="fm-rt-row">
        <Btn disabled={!providerId || !model.trim() || act.busy} data-testid={`${testId}-run`} title="Send this model one chat request and one tool-call request now, and show what came back"
          onClick={() => void act.run(async () => setReport({ key, report: await call<SmokeReport>('models.test', { providerId, model: model.trim() }) }))}>{act.busy ? 'Testing…' : 'Test inference and tool calling'}</Btn>
        {shown ? <span className="fm-rt-muted">{shown.verdict === 'pass' ? 'Both checks passed.' : 'Not usable as it is: see below.'}</span> : null}
      </div>
      <ErrorBox error={act.error} />
      {shown ? <SmokeResults report={shown} testId={`${testId}-results`} /> : null}
    </div>
  );
}

function ModelLine({ label, choice }: { label: string; choice: ModelChoice | null }) {
  if (!choice) return null;
  return (
    <tr>
      <td className="fm-rt-muted">{label}</td><td className="fm-rt-mono">{choice.tag}</td><td>{choice.params} {choice.quant}</td>
      <td className="fm-rt-num">{fmtBytes(choice.downloadBytes)}</td><td className="fm-rt-num">~{fmtBytes(choice.memoryEstimateBytes)}</td>
      <td><Badge state={choice.fit}>{choice.fit === 'fits' ? 'fits GPU' : choice.fit === 'tight' ? 'tight' : choice.fit === 'cpu' ? 'CPU' : 'too large'}</Badge></td>
    </tr>
  );
}

// ---------------------------------------------------------------------------------------------
// Setup wizard
// ---------------------------------------------------------------------------------------------

export interface SetupWizardProps {
  /** Called when the operator leaves the wizard from the ready state. */
  onDone?: () => void;
  /** Hardware profiles offered in the configure step (from @fm1box/bridge). */
  deviceProfiles?: { id: string; label: string }[];
}

const PROFILES: { id: Profile; title: string; text: string }[] = [
  { id: 'standalone', title: 'Standalone', text: 'Everything runs on this computer. No network is needed after setup. Recommended.' },
  { id: 'private-network', title: 'Private network', text: 'Also use inference servers on your own network that you approve. Nothing leaves your network.' },
  // Remote build, Blender and emulation workers are not implemented: the card promises only what exists.
  { id: 'developer', title: 'Developer', text: 'Private network, for working on FM1box itself. Only inference servers can be added in this build; remote build, Blender and emulation workers are not available yet.' },
];

type Advance = (input: Record<string, unknown>) => Promise<SetupView | undefined>;

function InferenceStep({ advance, job, busy }: { advance: Advance; job: ProvisionJobStatus | null; busy: boolean }) {
  const [selected, setSelected] = useState<string | null>(null);
  const plan = useTool<ProvisionPlan>('provision.plan', selected ? { selectedModel: selected } : {}, [selected]);
  const ollama = useTool<{ reports: { extra?: { models?: { name: string }[] | null } }[] }>('system.dependencies', { id: 'ollama' }, [plan.data?.createdAt]);
  const settings = useTool<SettingsView>('settings.get', {}, [plan.data?.createdAt]);
  const act = useAction();
  const rec = plan.data?.recommendation;
  const model = selected ?? rec?.default?.tag ?? null;
  const installed = ollama.data?.reports[0]?.extra?.models?.map((m) => m.name) ?? [];
  const modelStep = plan.data?.steps.find((s) => s.id === 'model-default');
  const ready = !!model && modelStep?.kind === 'reuse' && modelStep.model === model && plan.data?.steps.find((s) => s.id === 'ollama')?.kind === 'reuse';
  const options = [...new Set([rec?.default?.tag, rec?.optional7b?.tag, rec?.stepUp?.tag, rec?.cpuFallback?.tag, ...installed].filter((t): t is string => !!t))];
  const lanProviders = settings.data?.settings.providers.filter((p) => p.source !== 'managed' && p.source !== 'local') ?? [];
  const [lanProvider, setLanProvider] = useState('');
  const [lanModel, setLanModel] = useState('');

  const useLocal = () => act.run(async () => {
    const caps = [rec?.default, rec?.optional7b, rec?.stepUp].find((c) => c?.tag === model)?.capabilities ?? [];
    const role = { providerId: 'local-ollama', model };
    const embedding = plan.data?.steps.find((s) => s.id === 'model-embedding');
    // Roles first: starting Ollama then picks the instance that can serve the selected model.
    await call('settings.set', { patch: { modelRoles: { coding: role, planning: role, ...(caps.includes('vision') ? { vision: role } : {}), ...(embedding?.kind === 'reuse' && embedding.model ? { embedding: { providerId: 'local-ollama', model: embedding.model } } : {}) } } });
    await call('services.start', { id: 'ollama' });
    await advance({ action: 'complete', summary: `Using ${model} on local Ollama.` });
  });
  const useLan = () => act.run(async () => {
    const role = { providerId: lanProvider, model: lanModel.trim() };
    await call('settings.set', { patch: { modelRoles: { coding: role, planning: role } } });
    await advance({ action: 'complete', summary: `Using ${role.model} on ${lanProvider}.` });
  });

  if (plan.loading && !plan.data) return <p className="fm-rt-muted">Working out what this computer can run…</p>;
  if (plan.error || !plan.data || !rec) return <ErrorBox error={plan.error ?? { message: 'No plan available.' }} onRetry={plan.reload} />;
  return (
    <div data-testid="inference-step" data-ready={ready} data-model={model ?? ''}>
      <p>FM1box runs a small language model on this computer through Ollama. {rec.mode === 'cpu' ? 'No usable GPU acceleration was verified, so the model will run on the processor (slower).' : `Detected ${rec.gpuName ?? 'a GPU'} with ${fmtBytes(rec.gpuMemoryBytes)} of ${rec.mode === 'unified' ? 'unified' : 'video'} memory.`}</p>
      <table className="fm-rt-table">
        <thead><tr><th /><th>Model</th><th>Size</th><th>Download</th><th>Memory (est.)</th><th>Fit</th></tr></thead>
        <tbody>
          <ModelLine label="Recommended" choice={rec.default} />
          <ModelLine label="Optional 7–8B" choice={rec.optional7b} />
          <ModelLine label="Step-up" choice={rec.stepUp} />
          <ModelLine label="Embeddings" choice={rec.embedding} />
          {rec.cpuFallback && rec.cpuFallback.tag !== rec.default?.tag ? <ModelLine label="CPU fallback" choice={rec.cpuFallback} /> : null}
        </tbody>
      </table>
      {rec.notes.map((n) => <div key={n} className="fm-rt-alert">{n}</div>)}
      <p className="fm-rt-muted">{rec.basis}</p>
      <div className="fm-rt-field">
        <label>Assistant model</label>
        <select aria-label="Assistant model" data-testid="inference-model" title="Model recorded for the assistant and checked by the smoke test (the Assistant panel of this build does not read this choice yet); already downloaded models need no download" value={model ?? ''} onChange={(e) => setSelected(e.target.value || null)}>
          {options.map((t) => <option key={t} value={t}>{t}{installed.includes(t) ? ' (already downloaded)' : ''}</option>)}
        </select>
      </div>
      {plan.data.warnings.map((w) => <div key={w} className="fm-rt-alert">{w}</div>)}
      <ProvisionPanel plan={plan.data} job={job} only={(s) => s.dependency === 'ollama' || s.dependency === 'model'} selectedModel={selected} reload={plan.reload} />
      <ErrorBox error={act.error} />
      <div className="fm-rt-row">
        <Btn kind="primary" data-testid="inference-continue" title="Use this model for the assistant and continue" disabled={!ready || plan.loading || act.busy || busy || job?.state === 'running'} onClick={() => void useLocal()}>Use {model ?? 'this model'} and continue</Btn>
        {!ready ? <span className="fm-rt-muted" data-testid="inference-blocked">Nothing is downloaded without your agreement. Agree and download the items above first, or choose a model that is already downloaded.</span> : null}
      </div>
      {lanProviders.length ? (
        <details>
          <summary data-testid="inference-lan" title="Use a model on an approved server instead of the local Ollama">Use a server on my private network instead</summary>
          <div className="fm-rt-row" style={{ marginTop: 8 }}>
            <select value={lanProvider} data-testid="inference-lan-provider" aria-label="Endpoint" title="An approved endpoint on your private network" onChange={(e) => setLanProvider(e.target.value)}><option value="">Choose an endpoint…</option>{lanProviders.map((p) => <option key={p.id} value={p.id}>{p.label || p.id}</option>)}</select>
            <input className="fm-rt-input fm-rt-grow" data-testid="inference-lan-model" aria-label="Model on that server" title="Model name as that server lists it; a name the server does not offer is refused" placeholder="model name on that server" value={lanModel} onChange={(e) => setLanModel(e.target.value)} />
            <Btn disabled={!lanProvider || !lanModel.trim() || act.busy} data-testid="inference-lan-use" title="Use this model on that endpoint for the assistant and continue" onClick={() => void useLan()}>Use and continue</Btn>
          </div>
          <ModelTest providerId={lanProvider} model={lanModel} testId="inference-lan-test" />
        </details>
      ) : null}
      <p className="fm-rt-muted">The model chosen here is recorded for the assistant and verified by the smoke test. The Assistant panel of this build does not read this choice yet.</p>
    </div>
  );
}

function ImportsPanel({ plan, reload }: { plan: ProvisionPlan; reload: () => void }) {
  const [paths, setPaths] = useState<Record<string, string>>({});
  const [results, setResults] = useState<Record<string, { ok: boolean; problems: string[]; version: string | null }>>({});
  const act = useAction();
  const imports = plan.steps.filter((s) => s.import);
  const run = (step: ProvisionStep, pick: boolean) => act.run(async () => {
    const id = step.import!.id;
    const r = await call<{ ok: boolean; problems: string[]; version: string | null }>('provision.importPath', { id, ...(pick || !paths[id]?.trim() ? {} : { path: paths[id]!.trim() }) });
    setResults((x) => ({ ...x, [id]: r }));
    if (r.ok) reload();
  });
  return (
    <div>
      {imports.map((s) => {
        const e = s.import!;
        const r = results[e.id];
        return (
          <div key={s.id} className="fm-rt-card">
            <div className="fm-rt-row"><strong className="fm-rt-grow">{e.name}</strong><Badge state={s.kind === 'reuse' ? 'found' : 'missing'}>{s.kind === 'reuse' ? 'found' : 'not provided'}</Badge></div>
            <p className="fm-rt-muted">{s.kind === 'reuse' ? s.reason : e.explanation}</p>
            {s.kind !== 'reuse' ? (
              <>
                <p>{e.expects}</p>
                <div className="fm-rt-row">
                  <input className="fm-rt-input fm-rt-grow" aria-label={`${e.name} path`} title={`Where ${e.name} is installed: ${e.expects}`} placeholder="path" value={paths[e.id] ?? ''} onChange={(ev) => setPaths((p) => ({ ...p, [e.id]: ev.target.value }))} />
                  <Btn disabled={act.busy || !paths[e.id]?.trim()} title={`Check that this path really holds ${e.name}; it is recorded only when the check passes`} onClick={() => void run(s, false)}>Check and import</Btn>
                  <Btn disabled={act.busy} title={`Pick the ${e.name} location with the system file dialog, then check it`} onClick={() => void run(s, true)}>Browse…</Btn>
                </div>
              </>
            ) : null}
            {r ? <div className="fm-rt-alert" data-tone={r.ok ? 'ok' : 'danger'}>{r.ok ? `Imported${r.version ? ` (version ${r.version})` : ''}.` : 'Not usable:'} {r.problems.join('; ')}</div> : null}
          </div>
        );
      })}
      <ErrorBox error={act.error} />
    </div>
  );
}

function FirmwareStep({ job }: { job: ProvisionJobStatus | null }) {
  const plan = useTool<ProvisionPlan>('provision.plan', {}, []);
  const act = useAction();
  if (plan.loading && !plan.data) return <p className="fm-rt-muted">Checking firmware tooling…</p>;
  if (plan.error || !plan.data) return <ErrorBox error={plan.error ?? { message: 'No plan available.' }} onRetry={plan.reload} />;
  const zig = plan.data.steps.find((s) => s.id === 'zig');
  return (
    <div>
      <p>Host and preview builds use the zig toolchain, which FM1box can download for you. Tools FM1box may not redistribute are imported from where you installed them.</p>
      <h3>Compiler</h3>
      <ProvisionPanel plan={plan.data} job={job} only={(s) => s.dependency === 'zig'} reload={plan.reload} />
      {zig?.kind === 'download-extract' && zig.downloadBytes === null && !zig.blocked ? <div className="fm-rt-row"><Btn disabled={act.busy} title="Ask ziglang.org for the current zig release and its size (one request; nothing is downloaded)" onClick={() => void act.run(async () => { await call('provision.resolve'); plan.reload(); })}>Look up the download size</Btn></div> : null}
      <ErrorBox error={act.error} />
      <h3>You provide</h3>
      <ImportsPanel plan={plan.data} reload={plan.reload} />
      <h3>Shipped with FM1box</h3>
      <ComponentsPanel />
    </div>
  );
}

/** Components the build ships (emulator, local documentation, SDK reference inputs, recovery helper): found / missing, or "not checked". */
function ComponentsPanel() {
  const r = useTool<ComponentsReport>('system.components', {}, []);
  if (!r.data) return r.error ? <ErrorBox error={r.error} onRetry={r.reload} /> : <p className="fm-rt-muted">Checking…</p>;
  if (!r.data.injected) {
    return (
      <div className="fm-rt-alert" data-testid="components" data-injected="false">
        <strong>Not checked.</strong> This build does not tell setup where its bundled components are (emulator, local documentation, SDK reference inputs, recovery helper), so their presence was not verified here.
      </div>
    );
  }
  return (
    <table className="fm-rt-table" data-testid="components" data-injected="true">
      <thead><tr><th>Component</th><th>State</th><th>Needed for</th><th>Location</th></tr></thead>
      <tbody>
        {r.data.components.map((c) => (
          <tr key={c.id} data-component={c.id} data-state={c.state}>
            <td>{c.name}</td><td><Badge state={c.state} /></td><td className="fm-rt-muted">{c.purpose}</td>
            <td><span className="fm-rt-mono">{c.path}</span>{c.bytes !== null ? <div className="fm-rt-muted">{fmtBytes(c.bytes)}</div> : null}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function ConfigureStep({ advance, deviceProfiles }: { advance: Advance; deviceProfiles?: SetupWizardProps['deviceProfiles'] }) {
  const view = useTool<SettingsView>('settings.get', {}, []);
  const system = useTool<SystemInfo>('system.detect', { detail: true }, []);
  if (!view.data) return view.error ? <ErrorBox error={view.error} onRetry={view.reload} /> : <p className="fm-rt-muted">Loading settings…</p>;
  return <ConfigureForm view={view.data} system={system.data ?? null} deviceProfiles={deviceProfiles} saveLabel="Save and continue" onSaved={() => void advance({ action: 'complete' })} />;
}

/** Steps the wizard runs by itself; their result stays on screen until the operator continues. */
const AUTO_STEPS: readonly WizardStepId[] = ['detect', 'discover'];
/** Answers can arrive out of order (pushed progress vs. the reply of a long call): never go back to an older state. */
const newerView = (prev: SetupView | null, next: SetupView): SetupView => (prev && prev.state.updatedAt > next.state.updatedAt ? prev : next);

function DetectResult({ summary }: { summary: SystemSummary }) {
  const detail = useTool<SystemInfo>('system.detect', { detail: true }, []);
  return (
    <div data-testid="detect-result">
      <SystemTable summary={summary} />
      {detail.data ? <SystemDevices info={detail.data} /> : detail.error ? <ErrorBox error={detail.error} onRetry={detail.reload} /> : <p className="fm-rt-muted">Loading the device lists…</p>}
    </div>
  );
}

/**
 * The last step. Three honest states: verified (every smoke check ran and passed), not fully verified
 * (no failure, but some checks could not run: they are named), and with limitations (the operator
 * accepted failed checks).
 */
function ReadyPanel({ view, onFinish }: { view: SetupView; onFinish: () => void }) {
  const v = view.view;
  const smoke = view.smokeReport;
  const total = smoke?.results.length ?? null;
  const notRun = v.unverified;
  const state = v.degraded ? 'degraded' : notRun.length ? 'unverified' : v.verified ? 'verified' : 'unverified';
  const headline = state === 'degraded' ? 'FM1box is ready, with limitations' : state === 'unverified' ? 'FM1box is ready, not fully verified' : 'FM1box is ready';
  const names = notRun.map((u) => u.title).join(', ');
  const body = state === 'degraded'
    ? 'Some checks failed and you chose to continue. The failed checks and what to do about them are listed below; repair them any time in Settings → Diagnostics.'
    : state === 'unverified'
      ? notRun.length
        ? `${notRun.length}${total !== null ? ` of ${total}` : ''} smoke checks could not run on this computer: ${names}. What they stand for has not been shown to work here. Each is listed below with what it needs; run the smoke test again any time in Settings → Diagnostics.`
        : 'The smoke test result is not available, so nothing is shown as verified. Run it again in Settings → Diagnostics.'
      : 'Every smoke check ran and passed on this computer.';
  return (
    <div className="fm-rt-ready" data-testid="setup-ready" data-state={state} data-degraded={v.degraded} data-verified={v.verified} data-unverified={notRun.map((u) => u.id).join(' ')}>
      <div className="fm-rt-mark" aria-hidden="true">{v.verified ? '✓' : '!'}</div>
      <h1>{headline}</h1>
      <p className="fm-rt-muted">{body}</p>
      {notRun.length ? (
        <ul data-testid="setup-unverified">
          {notRun.map((u) => <li key={u.id} data-check={u.id}><strong>{u.title}</strong> — {u.status === 'blocked' ? 'could not run' : 'not run'}{u.remediation ? <div className="fm-rt-muted">{u.remediation}</div> : null}</li>)}
        </ul>
      ) : null}
      {smoke ? <div style={{ textAlign: 'left', maxWidth: 760, margin: '16px auto' }}><SmokeResults report={smoke} /></div> : null}
      <GuidedExample />
      <Btn kind="primary" data-testid="setup-finish" title="Close setup and start using FM1box" onClick={onFinish}>Start using FM1box</Btn>
    </div>
  );
}

/** Name of the project the guided example creates in the workspace. */
const GUIDED_EXAMPLE = 'Guided example';

/**
 * First steps after setup: creates (or reopens) a project named "Guided example" in the workspace through
 * the project tools and shows a short walkthrough. The project starts empty: this build has no bundled
 * example content.
 */
function GuidedExample() {
  const act = useAction();
  const [opened, setOpened] = useState<{ path: string; name: string } | null>(null);
  const start = () => act.run(async () => {
    const list = await call<{ projects?: { name?: string; path?: string }[] }>('project.list').catch(() => ({ projects: [] as { name?: string; path?: string }[] }));
    const existing = list.projects?.find((p) => p.name === GUIDED_EXAMPLE && p.path);
    setOpened(existing ? await call<{ path: string; name: string }>('project.open', { path: existing.path }) : await call<{ path: string; name: string }>('project.create', { name: GUIDED_EXAMPLE }));
  });
  return (
    <div className="fm-rt-card" style={{ textAlign: 'left', maxWidth: 760, margin: '16px auto' }} data-testid="guided-example" data-open={!!opened}>
      <div className="fm-rt-row" style={{ margin: 0 }}>
        <strong className="fm-rt-grow">Guided example</strong>
        <Btn disabled={act.busy || !!opened} data-testid="guided-example-start" title={`Create a project named “${GUIDED_EXAMPLE}” in your workspace (or reopen it) and show the first steps`} onClick={() => void start()}>{opened ? 'Opened' : 'Open the guided example'}</Btn>
      </div>
      <ErrorBox error={act.error} />
      {opened ? (
        <>
          <p className="fm-rt-muted" style={{ marginTop: 8 }}>Opened <span className="fm-rt-mono" data-testid="guided-example-path">{opened.path}</span>. It starts empty; this build has no bundled example content.</p>
          <ol data-testid="guided-example-steps">
            <li>Screens workspace: draw a first screen on the 240 × 240 canvas, the size of the FM-1 display.</li>
            <li>Assistant panel: ask for a change in plain words. Every change it makes is an undoable step in the project history.</li>
            <li>Deployment workspace: build and check the budget. Writing to a connected FM-1 always asks you first.</li>
          </ol>
        </>
      ) : <p className="fm-rt-muted" style={{ margin: '6px 0 0' }}>A project to try FM1box on, with the first three things to do.</p>}
    </div>
  );
}

/**
 * First-run setup dialog (runtime.setup): nine steps from detection to a ready state that says how much
 * was verified. Progress is kept by the main process, so the wizard resumes after a pause or a restart.
 */
export function SetupWizard({ props }: { props?: SetupWizardProps }) {
  const [view, setViewRaw] = useState<SetupView | null>(null);
  const setView = useCallback((next: SetupView) => setViewRaw((prev) => newerView(prev, next)), []);
  const [exported, setExported] = useState<string | null>(null);
  /** A finished automatic step whose result is being looked at (the wizard itself may already be further). */
  const [review, setReview] = useState<WizardStepId | null>(null);
  const act = useAction();
  const auto = useAction();
  const events = useProgressEvents();
  const dialog = useDialog();
  const autoRan = useRef(new Set<string>());

  const refresh = useCallback(() => act.run(async () => setView(await call<SetupView>('setup.state'))), [act.run, setView]);
  useEffect(() => { void refresh(); }, [refresh]);
  // Progress pushed by the main process: re-read the state without touching the busy flag.
  useEffect(() => {
    if (events.wizardTick === 0) return;
    void invokeTool<SetupView>('setup.state').then((r) => { if (r.ok) setView(r.data); });
  }, [events.wizardTick, setView]);
  const advance: Advance = useCallback((input) => act.run(async () => {
    const next = await call<SetupView>('setup.advance', input);
    setView(next);
    return next;
  }), [act.run, setView]);
  const repair = (step: WizardStepId) => act.run(async () => setView(await call<SetupView>('setup.repair', { step })));

  // Detection and discovery start by themselves; everything else waits for the operator.
  const current = view?.state.current;
  const step = current ? view!.state.steps[current] : null;
  useEffect(() => {
    if (!view || !current || !step || view.state.cancelled || act.busy || auto.busy) return;
    if (!AUTO_STEPS.includes(current) || step.status !== 'pending') return;
    // A run that was interrupted (setup paused or the app closed while it ran) keeps its attempt count: run it again.
    const key = `${current}:${step.attempts}:${step.interrupted}`;
    if (autoRan.current.has(key)) return;
    autoRan.current.add(key);
    void auto.run(async () => {
      try {
        const next = await call<SetupView>('setup.advance', { action: 'run' });
        setView(next);
        if (next.state.steps[current].status === 'done') setReview((r) => r ?? current);
      } catch (e) {
        // Pausing setup while a step runs ends that run; the step runs again on resume.
        if ((e as UiError).code !== 'cancelled') throw e;
      }
    });
  }, [view, current, step, act.busy, auto.busy, auto.run, setView]);

  if (!view || !current || !step) {
    return <div className="fm-rt fm-rt-wizard" data-testid="setup-wizard" data-step="loading"><div className="fm-rt-main">{act.error ? <ErrorBox error={act.error} onRetry={() => void refresh()} /> : <p className="fm-rt-muted">Loading setup…</p>}</div></div>;
  }
  const cancelled = view.state.cancelled;
  const viewing: WizardStepId = cancelled ? current : review ?? current;
  const vstep = view.state.steps[viewing];
  const info = view.steps.find((s) => s.id === viewing)!;
  const reviewing = !cancelled && review !== null && review !== current;
  const working = act.busy || (!reviewing && (step.status === 'active' || (AUTO_STEPS.includes(current) && auto.busy)));
  const done = (id: WizardStepId) => view.state.steps[id].status === 'done' && view.state.steps[id].data !== undefined;
  const finish = () => { props?.onDone?.(); dialog.close(); };
  const leaveReview = () => setReview((r) => (r === 'detect' && done('discover') ? 'discover' : null));
  const chosenProfile: Profile = view.state.profile ?? 'standalone';
  const continueStep = async () => {
    // Standalone is the default: continuing without touching the cards chooses it.
    if (current === 'profile' && !view.state.profile && !(await advance({ action: 'set-profile', profile: 'standalone' }))) return;
    await advance({ action: 'complete' });
  };
  const goBack = () => {
    if (viewing === 'discover' && reviewing) setReview('detect');
    else if (!reviewing && current === 'profile' && done('discover')) setReview('discover');
    else void advance({ action: 'back' });
  };
  const canGoBack = !cancelled && !working && (reviewing ? viewing !== 'detect' : view.view.canGoBack);

  let panel: ReactNode;
  if (cancelled) {
    panel = <div className="fm-rt-alert" data-testid="setup-paused">Setup is paused. A running smoke test was stopped; a detection that was still running is discarded and runs again on resume. Your progress is saved, also across a restart; resume when you are ready.<div style={{ marginTop: 8 }}><Btn kind="primary" data-testid="setup-paused-resume" title="Continue setup where it was paused" onClick={() => void advance({ action: 'resume' })}>Resume setup</Btn></div></div>;
  } else if (viewing === 'detect') {
    const summary = vstep.data as SystemSummary | undefined;
    panel = working ? <><p>Looking at this computer{events.phase ? ` (${events.phase})` : ''}…</p><Bar value={null} max={null} /></>
      : summary && vstep.status === 'done' ? <><DetectResult key={vstep.finishedAt ?? ''} summary={summary} /><div className="fm-rt-row"><Btn title="Look at this computer again (the smoke test is verified again afterwards)" onClick={() => void repair('detect')}>Detect again</Btn><span className="fm-rt-muted">Detected {vstep.finishedAt ? new Date(vstep.finishedAt).toLocaleTimeString() : ''}. Values that could not be read are shown as unknown.</span></div></>
        : vstep.status === 'failed' ? null : <Btn kind="primary" title="Read the operating system, processor, graphics, memory, disks and devices of this computer" onClick={() => void advance({ action: 'run' })}>Detect this computer</Btn>;
  } else if (viewing === 'discover') {
    const items = vstep.data as DependencySummary[] | undefined;
    panel = working ? <><p>Looking for tools that are already installed{events.phase ? ` (${events.phase})` : ''}…</p><Bar value={null} max={null} /></>
      : items && vstep.status === 'done' ? <><DependencyTable items={items} /><div className="fm-rt-row"><Btn title="Look for installed tools again; existing installs are never modified" onClick={() => void repair('discover')}>Scan again</Btn><span className="fm-rt-muted">Existing installs are reused and never modified. Missing tools are offered in the following steps.</span></div></>
        : vstep.status === 'failed' ? null : <Btn kind="primary" title="Look for Ollama, Blender, compilers, Ghidra and other tools that are already installed" onClick={() => void advance({ action: 'run' })}>Find existing tools</Btn>;
  } else if (current === 'profile') {
    const summary = view.state.steps.detect.data as SystemSummary | undefined;
    const found = view.state.steps.discover.data as DependencySummary[] | undefined;
    panel = (
      <div>
        <p>How should FM1box work on this computer? You can change this later in Settings.</p>
        <div className="fm-rt-cards" role="radiogroup" aria-label="Profile">
          {PROFILES.map((p) => (
            <button key={p.id} type="button" role="radio" className="fm-rt-card" data-profile={p.id} data-selected={chosenProfile === p.id} aria-checked={chosenProfile === p.id} title={`Choose the ${p.title.toLowerCase()} profile: ${p.text}`} disabled={act.busy} onClick={() => void advance({ action: 'set-profile', profile: p.id })}>
              <h2>{p.title}{p.id === 'standalone' ? <> <Badge state="found">default</Badge></> : null}</h2><span className="fm-rt-muted">{p.text}</span>
            </button>
          ))}
        </div>
        <p className="fm-rt-muted">There is no account, no telemetry and no cloud fallback in any profile.</p>
        {summary ? <details className="fm-rt-details"><summary><strong>This computer</strong></summary><div><SystemTable summary={summary} /></div></details> : null}
        {found ? <details className="fm-rt-details"><summary><strong>Tools found</strong> <span className="fm-rt-muted">({found.filter((d) => d.state === 'found').length} of {found.length})</span></summary><div><DependencyTable items={found} /></div></details> : null}
      </div>
    );
  } else if (current === 'lan-discovery') {
    panel = <LanStep lanProgress={events.lan} />;
  } else if (current === 'inference') {
    panel = <InferenceStep advance={advance} job={events.job} busy={act.busy} />;
  } else if (current === 'firmware-tooling') {
    panel = <FirmwareStep job={events.job} />;
  } else if (current === 'configure') {
    panel = <ConfigureStep advance={advance} deviceProfiles={props?.deviceProfiles} />;
  } else if (current === 'smoke-test') {
    panel = (
      <div data-testid="smoke-step">
        <p>A quick end-to-end check of this installation. Nothing is written to a device. A check that cannot run is reported as blocked, never as passed.</p>
        {working ? <><Bar value={events.smoke?.done ?? null} max={events.smoke?.total ?? null} /><p className="fm-rt-muted">{events.smoke?.running ? `Running: ${events.smoke.running}` : 'Starting…'}</p></> : null}
        {view.smokeReport && !working && step.status !== 'pending' ? <SmokeResults report={view.smokeReport} /> : null}
        {!working ? (
          <div className="fm-rt-row">
            {step.status !== 'failed' ? <Btn kind="primary" data-testid="smoke-run" title="Run the six checks; a check that cannot run is reported as blocked, never as passed" onClick={() => void advance({ action: 'run' })}>Run the checks</Btn> : null}
            {step.status === 'failed' ? <Btn data-testid="smoke-accept" title="Finish setup although not every check passed; the failed checks stay listed" onClick={() => void advance({ action: 'accept-degraded' })}>Continue with limitations</Btn> : null}
          </div>
        ) : null}
      </div>
    );
  } else {
    panel = <ReadyPanel view={view} onFinish={finish} />;
  }

  const hasContinue = reviewing || viewing === 'detect' || viewing === 'discover' || current === 'profile' || current === 'lan-discovery' || current === 'firmware-tooling';
  const canContinue = !cancelled && !working && (reviewing || (current !== 'detect' && current !== 'discover'));
  const percent = Math.round(view.view.fraction * 100);
  const position = WIZARD_STEPS.indexOf(viewing) + 1;
  return (
    <div className="fm-rt fm-rt-wizard" data-testid="setup-wizard" data-step={viewing} data-current={current} data-status={vstep.status} data-working={working} data-paused={cancelled}>
      <div className="fm-rt-header">
        <div className="fm-rt-grow">
          <h1>Set up FM1box</h1>
          <div className="fm-rt-row" style={{ margin: '6px 0 0' }}>
            <div className="fm-rt-grow" data-testid="setup-progress" data-percent={percent}><Bar value={percent} max={100} /></div>
            <span className="fm-rt-muted" data-testid="setup-progress-text">Step {position} of {WIZARD_STEPS.length} · {percent}%</span>
          </div>
        </div>
        <Btn disabled={act.busy} data-testid="setup-export" title="Write everything FM1box knows about this setup to one JSON file (no secrets)" onClick={() => void act.run(async () => setExported((await call<{ path: string }>('settings.exportDiagnostics', {})).path))}>Export diagnostics</Btn>
        {current !== 'ready' ? (cancelled ? <Btn kind="primary" data-testid="setup-resume" title="Continue setup where it was paused" onClick={() => void advance({ action: 'resume' })}>Resume</Btn> : <Btn data-testid="setup-pause" title="Stop what is running and keep the progress; resume any time (also after a restart)" onClick={() => void advance({ action: 'cancel' })}>Pause setup</Btn>) : null}
      </div>
      <div className="fm-rt-body">
        <ol className="fm-rt-nav" data-testid="setup-steps">
          {WIZARD_STEPS.map((id) => {
            const st = view.state.steps[id];
            const title = view.steps.find((s) => s.id === id)?.title ?? id;
            // A smoke test that finished with checks that never ran is not shown as a clean pass.
            const partly = id === 'smoke-test' && st.status === 'done' && (view.view.unverified.length > 0 || view.view.degraded);
            const tone = id === current && !cancelled ? (st.status === 'failed' ? 'danger' : 'accent') : partly ? 'warn' : toneOf(st.status);
            const idle = !working && !cancelled;
            const viewable = idle && AUTO_STEPS.includes(id) && done(id) && id !== viewing;
            const returnable = idle && reviewing && id === current;
            const repairable = idle && !AUTO_STEPS.includes(id) && id !== 'ready' && id !== current && (st.status === 'done' || st.status === 'failed' || st.status === 'skipped');
            return (
              <li key={id} data-step={id} data-current={id === viewing} data-status={st.status} data-tone={tone} data-partial={partly || undefined} title={st.summary ?? st.error?.message ?? undefined}>
                <span className="fm-rt-dot" data-tone={tone} />
                {viewable ? <button type="button" title="Show what was found" onClick={() => setReview(id)}>{title}</button>
                  : returnable ? <button type="button" title="Back to the current step" onClick={() => setReview(null)}>{title}</button>
                    : repairable ? <button type="button" title="Do this step again" onClick={() => { setReview(null); void repair(id); }}>{title}</button>
                      : <span style={{ flex: 1 }}>{title}</span>}
                {st.interrupted ? <Badge state="warn">interrupted</Badge> : st.status === 'failed' ? <Badge state="failed" /> : st.status === 'skipped' ? <Badge state="skipped" /> : partly ? <Badge state="blocked">{view.view.degraded ? 'limited' : 'partly run'}</Badge> : null}
              </li>
            );
          })}
        </ol>
        <div className="fm-rt-main" data-testid="setup-main">
          <h2>{info.title}</h2>
          <p className="fm-rt-muted">{info.description}</p>
          {vstep.interrupted && !cancelled ? <div className="fm-rt-alert" data-testid="step-interrupted">This step was interrupted last time and runs again.</div> : null}
          {vstep.status === 'failed' && vstep.error && !cancelled && !working ? (
            <div className="fm-rt-alert" data-tone="danger" role="alert" data-testid="step-failure">
              <strong>{vstep.error.message}</strong>
              {vstep.error.remediation ? <div>{vstep.error.remediation}</div> : null}
              <div className="fm-rt-muted">Attempt {vstep.attempts}{vstep.finishedAt ? `, ${new Date(vstep.finishedAt).toLocaleTimeString()}` : ''}. “Export diagnostics” writes everything FM1box knows about this failure to a file.</div>
              <div style={{ marginTop: 6 }}><Btn kind="primary" data-testid="step-repair" title="Run this step again" onClick={() => void repair(viewing)}>{viewing === 'smoke-test' ? 'Repair: run the checks again' : 'Repair: run this step again'}</Btn></div>
            </div>
          ) : null}
          <ErrorBox error={act.error ?? auto.error} />
          {exported ? <div className="fm-rt-alert" data-tone="ok" data-testid="setup-exported">Diagnostics written to <span className="fm-rt-mono">{exported}</span> (no secrets included).</div> : null}
          {panel}
        </div>
      </div>
      {current !== 'ready' ? (
        <div className="fm-rt-footer">
          <Btn disabled={!canGoBack} data-testid="setup-back" title="Go to the previous step" onClick={goBack}>Back</Btn>
          <span className="fm-rt-grow" />
          {view.view.canSkip && !reviewing ? <Btn disabled={working} data-testid="setup-skip" title="This step is optional: skip it for now (Settings can do it later)" onClick={() => void advance({ action: 'skip' })}>Skip</Btn> : null}
          {hasContinue ? <Btn kind="primary" disabled={!canContinue} data-testid="setup-continue" title="Accept this step and go to the next one" onClick={() => (reviewing ? leaveReview() : void continueStep())}>Continue</Btn> : null}
        </div>
      ) : null}
    </div>
  );
}

function LanStep({ lanProgress }: { lanProgress: { phase: string; done: number; total: number } | null }) {
  const view = useTool<SettingsView>('settings.get', {}, []);
  if (!view.data) return view.error ? <ErrorBox error={view.error} onRetry={view.reload} /> : <p className="fm-rt-muted">Loading…</p>;
  return (
    <div>
      <p>Optional. If you run Ollama, llama.cpp or vLLM on another computer in your own network, FM1box can use it. Add it by address, or let FM1box look for it.</p>
      <EndpointManager settings={view.data.settings} onChanged={view.reload} lanProgress={lanProgress} />
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Settings dialog
// ---------------------------------------------------------------------------------------------

export interface SettingsDialogProps {
  tab?: SettingsTab;
  deviceProfiles?: { id: string; label: string }[];
  /** Model switching hook: called after a model role was changed and saved. */
  onModelRoleChange?: (role: ModelRoleId, value: { providerId: string; model: string } | null) => void;
}
export type SettingsTab = 'general' | 'ai' | 'network' | 'dependencies' | 'diagnostics' | 'audit';
const TABS: { id: SettingsTab; title: string; help: string }[] = [
  { id: 'general', title: 'General', help: 'Profile, strict offline mode, folders, device profile, audio and MIDI' },
  { id: 'ai', title: 'Local AI', help: 'Models per role, recommended models, model downloads and the Ollama service' },
  { id: 'network', title: 'Network', help: 'Approved inference endpoints on this computer or your private network' },
  { id: 'dependencies', title: 'Dependencies', help: 'Installed tools, repair of managed tools, and tools you provide' },
  { id: 'diagnostics', title: 'Diagnostics', help: 'Diagnostics export, setup steps, and removing FM1box data before uninstalling (projects are kept)' },
  { id: 'audit', title: 'Network log', help: 'Every network destination FM1box contacted or refused' },
];

function Toggle({ label, help, checked, onChange, disabled, testId }: { label: string; help: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; testId?: string }) {
  return (
    <label className="fm-rt-check" title={help}>
      <input type="checkbox" role="switch" data-testid={testId} title={help} checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span><strong>{label}</strong><div className="fm-rt-muted">{help}</div></span>
    </label>
  );
}

function GeneralTab({ view, reload, deviceProfiles }: { view: SettingsView; reload: () => void; deviceProfiles?: SettingsDialogProps['deviceProfiles'] }) {
  const s = view.settings;
  const system = useTool<SystemInfo>('system.detect', { detail: true }, []);
  const act = useAction();
  const set = (patch: Record<string, unknown>) => act.run(async () => { await call('settings.set', { patch }); reload(); });
  return (
    <div>
      {view.load?.outcome === 'recovered' ? <div className="fm-rt-alert" data-tone="danger">The settings file could not be used ({view.load.problem}). Defaults are in effect; the original was kept at <span className="fm-rt-mono">{view.load.backupFile}</span>.</div> : null}
      <h3>Profile</h3>
      <div className="fm-rt-cards" data-testid="settings-profiles">
        {PROFILES.map((p) => (
          <button key={p.id} type="button" className="fm-rt-card" data-profile={p.id} data-selected={s.profile === p.id} aria-pressed={s.profile === p.id} title={`Use the ${p.title.toLowerCase()} profile: ${p.text}`} disabled={act.busy} onClick={() => void set({ profile: p.id })}>
            <strong>{p.title}</strong><div className="fm-rt-muted">{p.text}</div>
          </button>
        ))}
      </div>
      <h3>Network</h3>
      <Toggle label="Strict offline mode" testId="settings-offline" checked={s.offline} disabled={act.busy} onChange={(v) => void set({ offline: v })}
        help="Nothing leaves this computer: no downloads, no private network servers, no name lookups. Only services on 127.0.0.1 are reachable. Everything that is already installed keeps working." />
      <Toggle label="Private network services" testId="settings-lan" checked={s.lanEnabled} disabled={act.busy || s.offline} onChange={(v) => void set({ lanEnabled: v })}
        help={s.offline ? 'Has no effect while strict offline mode is on.' : 'Allow FM1box to contact the endpoints you approved on your own network. Unapproved addresses stay blocked.'} />
      <ErrorBox error={act.error} />
      <ConfigureForm key={JSON.stringify([s.directories, s.deviceProfile, s.audio, s.midi])} view={view} system={system.data ?? null} deviceProfiles={deviceProfiles} saveLabel="Save" onSaved={reload} />
    </div>
  );
}

/** Managed and reused services; `onChanged` runs after a start / stop / restart (starting Ollama adds the local endpoint). */
function ServicesPanel({ onChanged }: { onChanged?: () => void }) {
  const list = useTool<{ services: ServiceStatus[]; logs?: { at: string; stream: string; line: string }[] }>('services.list', {}, []);
  const [logs, setLogs] = useState<{ id: string; lines: { at: string; stream: string; line: string }[] } | null>(null);
  const act = useAction();
  useBridgeEvent('service:status', () => list.reload());
  const op = (tool: string, id: string) => act.run(async () => { await call(tool, { id }); list.reload(); onChanged?.(); });
  const services = list.data?.services ?? [];
  return (
    <div>
      {services.length === 0 ? <p className="fm-rt-muted">No service has been started in this session. <Btn kind="link" disabled={act.busy} data-testid="services-start-ollama" title="Reuse an Ollama that already runs (never stopped by FM1box), or start one on 127.0.0.1" onClick={() => void op('services.start', 'ollama')}>Start Ollama</Btn></p> : (
        <table className="fm-rt-table">
          <thead><tr><th>Service</th><th>State</th><th>Address</th><th /></tr></thead>
          <tbody>
            {services.map((s) => (
              <tr key={s.id}>
                <td>{s.name}<div className="fm-rt-muted">{s.detail ?? (s.lastError ? `Last error: ${s.lastError}` : s.restarts ? `${s.restarts} automatic restart(s)` : '')}</div></td>
                <td><Badge state={s.state}>{s.state === 'external' ? 'running (yours)' : s.state}</Badge></td>
                <td className="fm-rt-mono">{s.url ?? '—'}</td>
                <td>
                  {s.managed ? (
                    <div className="fm-rt-row" style={{ margin: 0 }}>
                      {s.state === 'stopped' || s.state === 'failed' ? <Btn disabled={act.busy} title={`Start ${s.name}`} onClick={() => void op('services.start', s.id)}>Start</Btn> : <Btn disabled={act.busy} title={`Stop ${s.name} (FM1box started it)`} onClick={() => void op('services.stop', s.id)}>Stop</Btn>}
                      <Btn disabled={act.busy} title={`Stop and start ${s.name} again`} onClick={() => void op('services.restart', s.id)}>Restart</Btn>
                      <Btn title={`Show the last 200 output lines of ${s.name}`} onClick={() => void act.run(async () => setLogs({ id: s.id, lines: (await call<{ logs?: { at: string; stream: string; line: string }[] }>('services.list', { logsFor: s.id, logLines: 200 })).logs ?? [] }))}>Log</Btn>
                    </div>
                  ) : <span className="fm-rt-muted">not managed by FM1box</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <ErrorBox error={act.error ?? list.error} />
      {logs ? <div className="fm-rt-log fm-rt-mono" aria-label={`Log of ${logs.id}`}>{logs.lines.length ? logs.lines.map((l) => `${l.at.slice(11, 19)} ${l.stream === 'supervisor' ? '·' : l.stream === 'stderr' ? '!' : ' '} ${l.line}`).join('\n') : 'No output yet.'}</div> : null}
    </div>
  );
}

function AiTab({ view, reload, job, onModelRoleChange }: { view: SettingsView; reload: () => void; job: ProvisionJobStatus | null; onModelRoleChange?: SettingsDialogProps['onModelRoleChange'] }) {
  const s = view.settings;
  const plan = useTool<ProvisionPlan>('provision.plan', {}, []);
  const ollama = useTool<{ reports: { state: string; detail: string; extra?: { models?: { name: string }[] | null } }[] }>('system.dependencies', { id: 'ollama', refresh: true }, [job?.state]);
  const act = useAction();
  const installed = ollama.data?.reports[0]?.extra?.models?.map((m) => m.name) ?? [];
  const setRole = (role: ModelRoleId, providerId: string, model: string) => act.run(async () => {
    const value = providerId && model.trim() ? { providerId, model: model.trim() } : null;
    await call('settings.set', { patch: { modelRoles: { [role]: value } } });
    onModelRoleChange?.(role, value);
    reload();
  });
  const rec = plan.data?.recommendation;
  return (
    <div>
      <h3>Models in use</h3>
      {s.providers.length === 0 ? <div className="fm-rt-alert">No inference endpoint is configured yet. Start Ollama below, or add a private network endpoint under Network.</div> : null}
      <datalist id="fm-rt-models">{installed.map((m) => <option key={m} value={m} />)}</datalist>
      {MODEL_ROLE_IDS.map((role) => {
        const cur = s.modelRoles[role];
        return (
          <div key={`${role}:${cur?.providerId ?? ''}:${cur?.model ?? ''}`} className="fm-rt-field" data-role={role}>
            <label>{ROLE_LABELS[role]}</label>
            <RoleEditor role={role} label={ROLE_LABELS[role]} providers={s.providers} current={cur} disabled={act.busy} onSave={(p, m) => void setRole(role, p, m)} />
          </div>
        );
      })}
      <p className="fm-rt-muted" data-testid="roles-note">These choices are recorded, and the smoke test checks the assistant / coding model. The Assistant panel of this build does not read them yet: it chooses its model provider itself. On an 8 GB card models load one at a time.</p>
      <ErrorBox error={act.error} />
      <h3>Recommended for this computer</h3>
      {rec ? (
        <>
          <table className="fm-rt-table"><tbody>
            <ModelLine label="Default" choice={rec.default} /><ModelLine label="Optional 7–8B" choice={rec.optional7b} /><ModelLine label="Step-up" choice={rec.stepUp} /><ModelLine label="Embeddings" choice={rec.embedding} />
          </tbody></table>
          <p className="fm-rt-muted">{rec.basis}</p>
        </>
      ) : plan.error ? <ErrorBox error={plan.error} onRetry={plan.reload} /> : <p className="fm-rt-muted">Loading…</p>}
      <h3>Download models</h3>
      {plan.data ? <ProvisionPanel plan={plan.data} job={job} only={(st) => st.dependency === 'ollama' || st.dependency === 'model'} reload={() => { plan.reload(); ollama.reload(); }} /> : null}
      <h3>Import a GGUF file</h3>
      <GgufImport onImported={() => ollama.reload()} />
      <h3>Services</h3>
      <ServicesPanel onChanged={reload} />
      <p className="fm-rt-muted">Acceleration: Ollama picks CUDA, ROCm / Vulkan or Metal itself when a usable GPU and driver are present, and runs on the processor otherwise. FM1box does not override that choice; its model recommendation assumes processor-only speed when no acceleration was verified on this computer.</p>
    </div>
  );
}

/** Import a local .gguf file into the Ollama FM1box uses (models.importGguf); nothing is downloaded. */
function GgufImport({ onImported }: { onImported: () => void }) {
  const [file, setFile] = useState('');
  const [name, setName] = useState('');
  const [result, setResult] = useState<{ ok: boolean; name: string; problems: string[]; output: string } | null>(null);
  const act = useAction();
  return (
    <div data-testid="gguf-import">
      <div className="fm-rt-row">
        <input className="fm-rt-input fm-rt-grow" aria-label="GGUF file" title="Full path of a .gguf model file on this computer" placeholder="path to a .gguf file" value={file} onChange={(e) => setFile(e.target.value)} />
        <input className="fm-rt-input" style={{ width: 170 }} aria-label="Model name" title="Name the model gets in Ollama, for example my-model:q4" placeholder="name, e.g. my-model:q4" value={name} onChange={(e) => setName(e.target.value)} />
        <Btn disabled={act.busy || !file.trim() || !name.trim()} data-testid="gguf-import-run" title="Check the file is GGUF, then add it to Ollama with “ollama create” (local only, nothing is downloaded)"
          onClick={() => void act.run(async () => { const r = await call<{ ok: boolean; name: string; problems: string[]; output: string }>('models.importGguf', { path: file.trim(), name: name.trim() }); setResult(r); if (r.ok) onImported(); })}>{act.busy ? 'Importing…' : 'Import'}</Btn>
      </div>
      <ErrorBox error={act.error} />
      {result ? <div className="fm-rt-alert" role="status" data-testid="gguf-import-result" data-ok={result.ok} data-tone={result.ok ? 'ok' : 'danger'}>{result.ok ? `Imported as ${result.name}.` : `Not imported: ${result.problems.join('; ')}`}{result.output ? <div className="fm-rt-mono fm-rt-muted">{result.output.slice(-400)}</div> : null}</div> : null}
    </div>
  );
}

const ROLE_LABELS: Record<ModelRoleId, string> = { coding: 'Assistant / coding', vision: 'Images', planning: 'Planning', embedding: 'Document search' };

function RoleEditor({ role, label, providers, current, disabled, onSave }: { role: ModelRoleId; label: string; providers: Settings['providers']; current: { providerId: string; model: string } | null; disabled: boolean; onSave: (providerId: string, model: string) => void }) {
  const [provider, setProvider] = useState(current?.providerId ?? '');
  const [model, setModel] = useState(current?.model ?? '');
  const dirty = provider !== (current?.providerId ?? '') || model !== (current?.model ?? '');
  return (
    <div>
      <div className="fm-rt-row" style={{ margin: 0 }}>
        <select value={provider} aria-label={`${label}: endpoint`} title={`Endpoint that serves the ${label.toLowerCase()} model`} onChange={(e) => setProvider(e.target.value)}><option value="">Not set</option>{providers.map((p) => <option key={p.id} value={p.id}>{p.label || p.id}</option>)}</select>
        <input className="fm-rt-input fm-rt-grow" list="fm-rt-models" placeholder="model" aria-label={`${label}: model`} title="Model name on that endpoint (for example qwen3:4b)" value={model} onChange={(e) => setModel(e.target.value)} />
        <Btn disabled={disabled || !dirty} title={`Record this model for ${label.toLowerCase()} (the Assistant panel of this build does not read it yet)`} onClick={() => onSave(provider, model)}>Apply</Btn>
      </div>
      {role !== 'embedding' ? <ModelTest providerId={provider} model={model} testId={`role-test-${role}`} /> : null}
    </div>
  );
}

function DependenciesTab({ job }: { job: ProvisionJobStatus | null }) {
  const [refresh, setRefresh] = useState(false);
  const deps = useTool<{ dependencies: DependencySummary[]; discoveredAt: string }>('system.dependencies', { refresh }, [refresh, job?.state]);
  const plan = useTool<ProvisionPlan>('provision.plan', {}, [deps.data?.discoveredAt]);
  return (
    <div>
      <div className="fm-rt-row"><span className="fm-rt-grow fm-rt-muted" data-testid="deps-checked" data-at={deps.data?.discoveredAt ?? ''}>{deps.data ? `Checked ${new Date(deps.data.discoveredAt).toLocaleString()}` : 'Checking…'}</span><Btn disabled={deps.loading} data-testid="deps-rescan" title="Look for installed tools again (existing installs are never modified)" onClick={() => { setRefresh(true); deps.reload(); }}>Scan again</Btn></div>
      {deps.error ? <ErrorBox error={deps.error} onRetry={deps.reload} /> : deps.data ? <DependencyTable items={deps.data.dependencies} /> : <Bar value={null} max={null} />}
      <h3>Repair</h3>
      <p className="fm-rt-muted" data-testid="deps-repair">Download again what FM1box manages itself. Existing installs of your own are never modified.</p>
      {plan.data ? <ProvisionPanel plan={plan.data} job={job} only={(s) => s.dependency === 'ollama' || s.dependency === 'zig'} reload={() => { plan.reload(); deps.reload(); }} /> : null}
      <h3>You provide</h3>
      {plan.data ? <ImportsPanel plan={plan.data} reload={() => { plan.reload(); deps.reload(); }} /> : null}
      <h3>Shipped with FM1box</h3>
      <ComponentsPanel />
    </div>
  );
}

function DiagnosticsTab() {
  const setup = useTool<SetupView>('setup.state', {}, []);
  const uninstall = useTool<UninstallPlan>('app.uninstallPlan', {}, []);
  const [exported, setExported] = useState<{ path: string; bytes: number } | null>(null);
  const act = useAction();
  const dialog = useDialog();
  const repair = (step: WizardStepId) => act.run(async () => { await call('setup.repair', { step }); setup.reload(); });
  return (
    <div>
      <h3>Diagnostics export</h3>
      <p>One JSON file with system information, dependency states, settings, service states, recent logs and the network log. It contains no API keys, project contents or conversations.</p>
      <div className="fm-rt-row">
        <Btn kind="primary" disabled={act.busy} data-testid="diag-export-pick" title="Choose where to save the diagnostics file" onClick={() => void act.run(async () => setExported(await call<{ path: string; bytes: number }>('settings.exportDiagnostics', { pick: true })))}>Export diagnostics…</Btn>
        <Btn disabled={act.busy} data-testid="diag-export-app" title="Save the diagnostics file in the app's diagnostics folder" onClick={() => void act.run(async () => setExported(await call<{ path: string; bytes: number }>('settings.exportDiagnostics', {})))}>Export to the app folder</Btn>
      </div>
      {exported ? <div className="fm-rt-alert" data-tone="ok" data-testid="diag-exported" data-bytes={exported.bytes}>Written {fmtBytes(exported.bytes)} to <span className="fm-rt-mono">{exported.path}</span></div> : null}
      <ErrorBox error={act.error} />
      <h3>Setup</h3>
      {setup.data ? (
        <>
          <table className="fm-rt-table" data-testid="diag-setup"><tbody>
            {WIZARD_STEPS.filter((id) => id !== 'ready').map((id) => {
              const st = setup.data!.state.steps[id];
              return (
                <tr key={id} data-step={id} data-status={st.status} data-attempts={st.attempts}>
                  <td>{setup.data!.steps.find((x) => x.id === id)?.title ?? id}</td><td><Badge state={st.status} /></td>
                  <td className="fm-rt-muted">{st.error?.message ?? st.summary ?? ''}{st.error?.remediation ? <div>{st.error.remediation}</div> : null}</td>
                  <td><Btn disabled={act.busy} title="Do this setup step again; the smoke test is verified again afterwards" onClick={() => void repair(id)}>Run again</Btn></td>
                </tr>
              );
            })}
          </tbody></table>
          {setup.data.smokeReport ? <SmokeResults report={setup.data.smokeReport} /> : null}
          <Btn title="Open the first-run setup wizard at its current step" onClick={() => dialog.show('runtime.setup')}>Open the setup wizard</Btn>
        </>
      ) : <ErrorBox error={setup.error} onRetry={setup.reload} />}
      <h3>Before uninstalling: remove FM1box data</h3>
      {uninstall.data ? <RemoveData plan={uninstall.data} /> : <ErrorBox error={uninstall.error} onRetry={uninstall.reload} />}
    </div>
  );
}

const itemPath = (p: UninstallItem): ReactNode => (p.path ? <> — <span className="fm-rt-mono">{p.path}{p.files ? ` (${p.files.join(', ')})` : ''}</span></> : null);

/**
 * The removal plan and the action that carries it out (app.removeData). Nothing is deleted until the
 * operator ticks the confirmation and presses "Delete now"; the workspace is never part of it.
 */
function RemoveData({ plan }: { plan: UninstallPlan }) {
  const [ticked, setTicked] = useState<Partial<Record<RemovableId, boolean>>>({});
  const [confirm, setConfirm] = useState(false);
  const [done, setDone] = useState<RemoveDataResult | null>(null);
  const act = useAction();
  const include = plan.optional.filter((o) => o.id && ticked[o.id]).map((o) => o.id!);
  return (
    <div className="fm-rt-card" data-testid="uninstall-plan" data-installer-removes-app-data={String(plan.installerRemovesAppData)}>
      {plan.notes.map((n) => <p key={n} className="fm-rt-muted">{n}</p>)}
      <strong>Always kept</strong>
      <ul data-section="preserves">{plan.preserves.map((p) => <li key={`${p.what}${p.path}`}>{p.what}{itemPath(p)}<div className="fm-rt-muted">{p.why}</div></li>)}</ul>
      <strong>Deleted by “Remove FM1box data”</strong>
      <ul data-section="removes">{plan.removes.map((p) => <li key={`${p.id}${p.path}`} data-item={p.id}>{p.what}{itemPath(p)}</li>)}</ul>
      {plan.optional.length ? (
        <>
          <strong>Deleted only if you tick them</strong>
          <ul data-section="optional" style={{ listStyle: 'none', paddingLeft: 0 }}>
            {plan.optional.map((p) => (
              <li key={`${p.id}${p.path}`} data-item={p.id}>
                <label className="fm-rt-check" style={{ margin: 0 }}>
                  <input type="checkbox" title={`Also delete: ${p.what}`} checked={!!(p.id && ticked[p.id])} disabled={!!done} onChange={(e) => setTicked((t) => ({ ...t, [p.id!]: e.target.checked }))} />
                  <span>{p.what}{itemPath(p)}<div className="fm-rt-muted">{p.why}</div></span>
                </label>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {done ? (
        <div className="fm-rt-alert" data-tone={done.failed.length ? 'danger' : 'ok'} role="status" data-testid="remove-data-result" data-removed={done.removed.map((r) => r.id).join(' ')} data-failed={done.failed.map((f) => f.id).join(' ')}>
          <strong>Deleted: {done.removed.map((r) => r.what).join('; ') || 'nothing'}.</strong>
          {done.failed.length ? <div>Not deleted: {done.failed.map((f) => `${f.what} (${f.error})`).join('; ')}</div> : null}
          <div>Quit FM1box now. Until you do, the lines it logs go to a new log file. The next start begins with first-run setup; your projects are still in the workspace folder.</div>
        </div>
      ) : (
        <>
          <label className="fm-rt-check">
            <input type="checkbox" data-testid="remove-data-confirm" title="Confirm that the items listed above are deleted" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} />
            <span>Delete the items listed under “Deleted by Remove FM1box data”{include.length ? ' and the ticked ones' : ''}. Stored credentials cannot be recovered. Your projects are kept.</span>
          </label>
          <Btn kind="danger" data-testid="remove-data-run" disabled={!confirm || act.busy} title="Delete the listed FM1box data now (needs the confirmation above); FM1box must be restarted afterwards"
            onClick={() => void act.run(async () => setDone(await call<RemoveDataResult>('app.removeData', { consent: true, include })))}>Delete now</Btn>
        </>
      )}
      <ErrorBox error={act.error} />
    </div>
  );
}

function AuditTab() {
  const [deniedOnly, setDeniedOnly] = useState(false);
  const log = useTool<{ file: string | null; count: number; entries: AuditEntry[] }>('net.auditLog', { limit: 300, deniedOnly }, [deniedOnly]);
  const entries = useMemo(() => [...(log.data?.entries ?? [])].reverse(), [log.data]);
  return (
    <div>
      <p>Every network destination FM1box contacted or refused. {log.data?.file ? <>The full log is the file <span className="fm-rt-mono">{log.data.file}</span>; it is also part of the diagnostics export.</> : null}</p>
      <div className="fm-rt-row">
        <label className="fm-rt-check" style={{ margin: 0 }} title="Show only destinations FM1box refused to contact"><input type="checkbox" data-testid="audit-denied-only" title="Show only destinations FM1box refused to contact" checked={deniedOnly} onChange={(e) => setDeniedOnly(e.target.checked)} /><span>Refused only</span></label>
        <span className="fm-rt-grow" /><Btn disabled={log.loading} data-testid="audit-refresh" title="Read the network log again" onClick={log.reload}>Refresh</Btn>
      </div>
      {log.error ? <ErrorBox error={log.error} onRetry={log.reload} /> : entries.length === 0 ? <p className="fm-rt-muted">{log.loading ? 'Loading…' : 'Nothing recorded.'}</p> : (
        <table className="fm-rt-table" data-testid="audit-table" data-denied-only={deniedOnly}>
          <thead><tr><th>Time</th><th>Destination</th><th>Kind</th><th>Purpose</th><th>Decision</th></tr></thead>
          <tbody>
            {entries.map((e, i) => (
              <tr key={`${e.at}${i}`} data-host={e.host} data-decision={e.decision} data-purpose={e.purpose}>
                <td className="fm-rt-num">{e.at.replace('T', ' ').slice(0, 19)}</td>
                <td><span className="fm-rt-mono">{e.method} {e.url}</span>{e.redirectedFrom ? <div className="fm-rt-muted">redirected from {e.redirectedFrom}</div> : null}{e.note ? <div className="fm-rt-muted">{e.note}</div> : null}</td>
                <td>{e.class}</td><td>{e.purpose}</td>
                <td><Badge state={e.decision}>{e.decision === 'allow' ? (e.status ? `sent · ${e.status}` : e.error ? 'sent · failed' : 'allowed') : 'refused'}</Badge>{e.decision === 'deny' || e.error ? <div className="fm-rt-muted">{e.error ?? e.reason}</div> : null}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

/**
 * Settings dialog (runtime.settings): profile and offline mode, model roles and model tests, endpoints,
 * dependencies, diagnostics with "Remove FM1box data", and the network log.
 */
export function SettingsDialog({ props }: { props?: SettingsDialogProps }) {
  const [tab, setTab] = useState<SettingsTab>(props?.tab ?? 'general');
  const view = useTool<SettingsView>('settings.get', {}, []);
  const events = useProgressEvents();
  return (
    <div className="fm-rt fm-rt-settings">
      <div className="fm-rt-tabs" role="tablist">
        {TABS.map((t) => <button key={t.id} type="button" role="tab" data-tab={t.id} aria-selected={tab === t.id} title={t.help} onClick={() => setTab(t.id)}>{t.title}</button>)}
      </div>
      <div className="fm-rt-main" role="tabpanel">
        {!view.data ? (view.error ? <ErrorBox error={view.error} onRetry={view.reload} /> : <p className="fm-rt-muted">Loading settings…</p>)
          : tab === 'general' ? <GeneralTab view={view.data} reload={view.reload} deviceProfiles={props?.deviceProfiles} />
            : tab === 'ai' ? <AiTab view={view.data} reload={view.reload} job={events.job} onModelRoleChange={props?.onModelRoleChange} />
              : tab === 'network' ? <EndpointManager settings={view.data.settings} onChanged={view.reload} lanProgress={events.lan} />
                : tab === 'dependencies' ? <DependenciesTab job={events.job} />
                  : tab === 'diagnostics' ? <DiagnosticsTab />
                    : <AuditTab />}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Registration
// ---------------------------------------------------------------------------------------------

/** Inject `runtimeCss` once and register the two dialogs with the shell. */
export function registerRuntimeUi(): void {
  if (typeof document !== 'undefined' && !document.getElementById('fm-rt-style')) {
    const style = document.createElement('style');
    style.id = 'fm-rt-style';
    style.textContent = runtimeCss;
    document.head.appendChild(style);
  }
  registerDialog('runtime.setup', { title: 'Set up FM1box', component: SetupWizard, width: 1100, height: 760 });
  registerDialog('runtime.settings', { title: 'Settings', component: SettingsDialog, width: 980, height: 720 });
}

/** Presentational pieces exposed for tests only. */
export const __testing = { SystemTable, SystemDevices, DependencyTable, JobView, SmokeResults, EndpointManager, ConfigureForm, ProvisionPanel, AuditTab };

/**
 * File → "Export customer copy…" (operator directive OP-9): decant a clean, deployable zip of FM1box.
 * The dialog shows exactly what goes in and what is deliberately left out before anything is written.
 */
import { useEffect, useState } from 'react';
import { Button, Checkbox, ProgressBar, getBridge, invokeTool, registerCommand, registerDialog, toast, useBridgeEvent, useDialog, useTool } from '@fm1box/editor/ui';

interface Plan {
  version: string;
  platforms: { included: { platform: string; file: string; bytes: number }[]; unavailable: { platform: string; reason: string }[] };
  entries: { path: string; bytes: number; kind: string }[];
  totalBytes: number;
  docs: number;
  projects: number;
  excluded: { what: string; why: string }[];
  warnings: string[];
}
interface ExportResult { path: string; bytes: number; sha256: string; files: number; platforms: string[]; platformsNotIncluded: string[]; docs: number; projects: number; warnings: string[] }
interface ProjectList { projects: { name: string; path: string; modifiedAt: string }[] }

const mb = (n: number) => (n >= 1 << 20 ? `${(n / (1 << 20)).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const PLATFORM_LABEL: Record<string, string> = { 'win-x64': 'Windows x64', 'linux-x64': 'Linux x64', 'linux-arm64': 'Linux ARM64', 'mac-arm64': 'macOS (Apple silicon)', 'mac-x64': 'macOS (Intel)' };

/**
 * Dialog `shell.customerCopy`: previews the customer copy (`app.customerCopy.plan`: platforms included or
 * unavailable with the reason, docs, manifest, deliberate exclusions, warnings), lets the operator add
 * workspace projects as examples, and exports with live progress and Cancel — either into the workspace
 * exports folder or to a location chosen in the native save dialog. Shows the path, size and SHA-256 afterwards.
 */
export function CustomerCopyDialog() {
  const close = useDialog((s) => s.close);
  const [selected, setSelected] = useState<string[]>([]);
  const plan = useTool<Plan>('app.customerCopy.plan', { projects: selected }, [selected.join('|')]);
  const projects = useTool<ProjectList>('project.list', {});
  const [busy, setBusy] = useState<{ callId: string; fraction: number; message: string } | null>(null);
  const [result, setResult] = useState<ExportResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  useBridgeEvent('tool:progress', (p) => {
    setBusy((b) => (b && p.callId === b.callId ? { ...b, fraction: p.fraction, message: p.message ?? '' } : b));
  });
  useEffect(() => { setResult(null); setError(null); }, [selected.join('|')]); // eslint-disable-line react-hooks/exhaustive-deps

  const run = async (pick: boolean) => {
    const callId = `customer-copy-${Date.now().toString(36)}`;
    setBusy({ callId, fraction: 0, message: 'Preparing' });
    setError(null); setResult(null);
    const r = await invokeTool<ExportResult>('app.customerCopy.export', { pick, projects: selected }, { callId });
    setBusy(null);
    if (r.ok) { setResult(r.data); toast('Customer copy exported', { kind: 'ok', detail: r.data.path }); }
    else if (r.error.code !== 'cancelled') setError(`${r.error.message}${r.error.hint ? ` — ${r.error.hint}` : ''}`);
  };

  const p = plan.data;
  return (
    <div className="fm-col" style={{ gap: 10, height: '100%', minHeight: 0 }} data-testid="customer-copy">
      <div className="fm-scroll" style={{ flex: 1, minHeight: 0, overflow: 'auto', paddingRight: 4 }}>
        <p style={{ margin: '0 0 8px', color: 'var(--fm-muted)' }}>
          Creates one zip that a customer can unpack and run with their own FM-1. It contains the application, a launcher, the
          documentation and licence notices. It contains nothing from this installation.
        </p>
        {plan.loading && !p ? <div className="fm-empty">Checking what is available…</div> : null}
        {plan.error ? <div className="fm-badge fm-badge-danger">{plan.error.message}</div> : null}
        {p ? (
          <>
            <div className="fm-section-title">Included (FM1box {p.version})</div>
            <table className="fm-table" style={{ width: '100%' }}>
              <tbody>
                {p.platforms.included.map((x) => (
                  <tr key={x.platform} data-platform-included={x.platform}><td>{PLATFORM_LABEL[x.platform] ?? x.platform}</td><td>{x.file}</td><td style={{ textAlign: 'right' }}>{mb(x.bytes)}</td><td><span className="fm-badge fm-badge-ok">included</span></td></tr>
                ))}
                {p.platforms.unavailable.map((x) => (
                  <tr key={x.platform} data-platform-unavailable={x.platform} title={x.reason}><td>{PLATFORM_LABEL[x.platform] ?? x.platform}</td><td colSpan={2} style={{ color: 'var(--fm-muted)' }}>{x.reason}</td><td><span className="fm-badge fm-badge-muted">not available</span></td></tr>
                ))}
                <tr><td>Documentation and licences</td><td>{p.docs} files in docs/</td><td /><td><span className={`fm-badge ${p.docs ? 'fm-badge-ok' : 'fm-badge-warn'}`}>{p.docs ? 'included' : 'missing'}</span></td></tr>
                <tr><td>Manifest</td><td>manifest.json with a SHA-256 for every file, README.txt</td><td /><td><span className="fm-badge fm-badge-ok">included</span></td></tr>
              </tbody>
            </table>

            <div className="fm-section-title" style={{ marginTop: 12 }}>Example projects (optional)</div>
            {projects.data?.projects.length ? projects.data.projects.map((pr) => (
              <div key={pr.path} className="fm-row">
                <Checkbox checked={selected.includes(pr.path)} label={pr.name} title={`Include "${pr.name}" as an example project (.fm1box archive)`}
                  onChange={(on: boolean) => setSelected((s) => (on ? [...s, pr.path] : s.filter((x) => x !== pr.path)))} />
              </div>
            )) : <div style={{ color: 'var(--fm-muted)' }}>No projects in the workspace.</div>}
            <div style={{ color: 'var(--fm-muted)', fontSize: 11, marginTop: 2 }}>Selected projects are added as .fm1box archives without conversations, device backups, recordings or build caches.</div>

            <div className="fm-section-title" style={{ marginTop: 12 }}>Never included</div>
            <ul style={{ margin: 0, paddingLeft: 18 }}>
              {p.excluded.map((e) => <li key={e.what} style={{ marginBottom: 3 }}><strong>{e.what}</strong> <span style={{ color: 'var(--fm-muted)' }}>— {e.why}</span></li>)}
            </ul>
            {p.warnings.map((w) => <div key={w} className="fm-badge fm-badge-warn" style={{ marginTop: 8, display: 'block' }}>{w}</div>)}
          </>
        ) : null}
        {error ? <div className="fm-badge fm-badge-danger" style={{ marginTop: 8, display: 'block', whiteSpace: 'normal' }} data-testid="customer-copy-error">{error}</div> : null}
        {result ? (
          <div className="fm-section" style={{ marginTop: 10 }} data-testid="customer-copy-result">
            <div className="fm-section-title">Exported</div>
            <div className="fm-code" style={{ wordBreak: 'break-all' }}>{result.path}</div>
            <div style={{ color: 'var(--fm-muted)', marginTop: 4 }}>{mb(result.bytes)} · {result.files} files · platforms: {result.platforms.join(', ')}</div>
            <div className="fm-code" style={{ wordBreak: 'break-all', fontSize: 11, marginTop: 4 }}>SHA-256 {result.sha256}</div>
            <div className="fm-row" style={{ marginTop: 6 }}><Button title="Show the exported zip in the system file manager" onClick={() => void invokeTool('app.customerCopy.reveal', { path: result.path })}>Show in folder</Button></div>
          </div>
        ) : null}
      </div>
      {busy ? <ProgressBar value={busy.fraction} label={busy.message || 'Writing'} /> : null}
      <div className="fm-row" style={{ justifyContent: 'flex-end', gap: 8 }}>
        {busy
          ? <Button title="Stop the export; the partial zip is deleted" onClick={() => void getBridge().cancelTool(busy.callId)}>Cancel</Button>
          : <Button title="Close this dialog (Esc)" onClick={close}>Close</Button>}
        <Button disabled={!!busy || !p || p.platforms.included.length === 0} onClick={() => void run(false)} title="Writes into the workspace exports folder">Export to workspace</Button>
        <Button variant="primary" title="Pick where to save the zip, then export" disabled={!!busy || !p || p.platforms.included.length === 0} onClick={() => void run(true)}>Choose location and export…</Button>
      </div>
    </div>
  );
}

/** Register the `shell.customerCopy` dialog and the File menu command "Export customer copy…" that opens it. */
export function registerCustomerCopy(): void {
  registerDialog('shell.customerCopy', { title: 'Export customer copy', component: CustomerCopyDialog, width: 760, height: 640 });
  registerCommand({
    id: 'shell.exportCustomerCopy', title: 'Export customer copy…', group: 'File', separator: true,
    run: () => useDialog.getState().show('shell.customerCopy'),
  });
}

/**
 * @fm1box/blender/ui — the "Blender" panel (id `blender.link`): detected installs, add-on install state,
 * Export / Open in Blender / Import, live-link toggle with the last sync, validation warnings and the
 * round-trip check. Blender is optional: with no install the panel explains how to get one and nothing
 * else in the app is affected. Every action is a `blender.*` tool call; the panel holds no logic of its own.
 */
import { useEffect } from 'react';
import { create } from 'zustand';
import { callTool, registerPanels, useBridgeEvent, useProjectMeta } from '@fm1box/editor/ui';
import type { IrChange, IrDiagnostic } from './index';

/** Stylesheet of the Blender panel (inject once via the renderer's feature registry). */
export const blenderCss = `
.fm-blender { display: flex; flex-direction: column; gap: 8px; height: 100%; min-height: 0; overflow: auto; padding: 8px; font-size: 12px; color: var(--fm-text); }
.fm-blender .fm-row { flex-wrap: wrap; gap: 6px; align-items: center; }
.fm-blender-path { color: var(--fm-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; flex: 1 1 160px; }
.fm-blender-note { color: var(--fm-muted); }
.fm-blender-error { color: var(--fm-danger); }
.fm-blender-ok { color: var(--fm-ok); }
.fm-blender-diag { display: flex; gap: 6px; align-items: baseline; padding: 2px 0; }
.fm-blender-change { font-family: var(--fm-mono, ui-monospace, monospace); font-size: 11px; padding: 1px 0; overflow-wrap: anywhere; }
`;

// ---------------------------------------------------------------------------------------------
// View model (mirrors the JSON the blender.* tools return)
// ---------------------------------------------------------------------------------------------

/** A Blender install as the panel shows it (subset of blender.detect's `BlenderInstall`). */
export interface UiInstall {
  path: string;
  version: string | null;
  source: string;
  supported: boolean;
  note: string | null;
  addon: { dir: string | null; installed: boolean; version: string | null; upToDate: boolean; enabled: boolean | 'unknown' };
}
/** blender.detect result as the panel uses it. */
export interface UiDetect {
  status: 'ok' | 'blender_not_found';
  installs: UiInstall[];
  selected: UiInstall | null;
  addon: { version: string | null; available: boolean; irVersion: number };
  remediation: string | null;
}
/** Last sync between FM1box and Blender (from blender.status or the `service:status` event). */
export interface UiSync { at: string; ok: boolean; direction: 'export' | 'import'; trigger: 'manual' | 'watch'; applied: boolean; opCount: number; changedScreenIds: string[]; message: string }
/** blender.status result as the panel uses it. */
export interface UiStatus { exchangeDir: string | null; watching: boolean; lastSync: UiSync | null; fromFm1box: { modifiedAt: string } | null; fromBlender: { modifiedAt: string } | null; blend: boolean }
interface Count { count: number; ids: string[] }
/** blender.importScene result as the panel uses it. */
export interface UiImport {
  applied: boolean;
  dryRun: boolean;
  summary: { screensAdded: Count; widgetsAdded: Count; widgetsUpdated: Count; widgetsRemoved: Count; widgetsReordered: Count; assetsSaved: Count; motionsSaved: Count; notInIr: Count; opCount: number };
  warnings: IrDiagnostic[];
  warningCount: number;
  assetsCopied: string[];
}
/** blender.roundTrip result as the panel uses it. */
export interface UiRoundTrip {
  equal: boolean;
  counts: { added: number; removed: number; changed: number };
  changes: IrChange[];
  truncated: boolean;
  reimportDesignOps: number;
  blender: { path: string; version: string | null };
  timings: { blenderProcessMs: number; importMs: number | null; exportMs: number | null; totalMs: number };
  evidence: { dir: string };
  lossy: string[];
}

/** State of the Blender panel. */
export interface BlenderUiState {
  detect: UiDetect | null;
  status: UiStatus | null;
  selectedPath: string | null;
  removeMissing: boolean;
  busy: string | null;
  error: { code?: string; message: string; hint?: string } | null;
  notice: string | null;
  lastImport: UiImport | null;
  roundTrip: UiRoundTrip | null;
}
const INITIAL: BlenderUiState = { detect: null, status: null, selectedPath: null, removeMissing: false, busy: null, error: null, notice: null, lastImport: null, roundTrip: null };
/** Zustand store of the Blender panel. */
export const useBlenderUi = create<BlenderUiState>(() => ({ ...INITIAL }));
/** Reset the panel state (tests, project switch). */
export function resetBlenderUi(): void {
  useBlenderUi.setState({ ...INITIAL });
}

/** Everything the panel can do; each action is one `blender.*` tool call. */
export interface BlenderActions {
  detect(refresh?: boolean): void;
  select(path: string): void;
  installAddon(): void;
  exportScene(): void;
  openInBlender(): void;
  importScene(dryRun?: boolean): void;
  setRemoveMissing(value: boolean): void;
  toggleLiveLink(): void;
  roundTrip(): void;
}

async function act<T>(label: string, tool: string, input: unknown, onDone: (result: T) => Partial<BlenderUiState>): Promise<void> {
  useBlenderUi.setState({ busy: label, error: null, notice: null });
  try {
    const result = await callTool<T>(tool, input);
    useBlenderUi.setState({ busy: null, ...onDone(result) });
  } catch (err) {
    const e = err as { code?: string; message?: string; hint?: string };
    useBlenderUi.setState({ busy: null, error: { code: e.code, message: e.message ?? String(err), hint: e.hint } });
  }
  void refreshStatus();
}
async function refreshStatus(): Promise<void> {
  try {
    useBlenderUi.setState({ status: await callTool<UiStatus>('blender.status', {}) });
  } catch {
    /* no project open: the panel shows its empty state */
  }
}
const chosen = (): string | undefined => useBlenderUi.getState().selectedPath ?? undefined;

/** Default actions: call the tools over the bridge and store the results in `useBlenderUi`. */
export const blenderActions: BlenderActions = {
  detect: (refresh = false) => void act<UiDetect>('Looking for Blender…', 'blender.detect', { refresh }, (detect) => ({ detect, selectedPath: useBlenderUi.getState().selectedPath ?? detect.selected?.path ?? null })),
  select: (path) => useBlenderUi.setState({ selectedPath: path }),
  installAddon: () => void act<{ written: unknown[]; enabled: boolean | string; installedTo: string }>('Installing the add-on…', 'blender.installAddon', { path: chosen() }, (r) => {
    blenderActions.detect(true);
    return { notice: `Add-on installed (${r.written.length} files) to ${r.installedTo}${r.enabled === true ? ' and enabled' : ''}.` };
  }),
  exportScene: () => void act<{ summary: { screens: number; widgets: number; motions: number }; assetsCopied: string[] }>('Exporting…', 'blender.exportScene', {}, (r) => ({
    notice: `Exported ${r.summary.screens} screens, ${r.summary.widgets} widgets, ${r.summary.motions} motions${r.assetsCopied.length ? `, ${r.assetsCopied.length} assets` : ''}.`,
  })),
  openInBlender: () => void act<{ note: string }>('Starting Blender…', 'blender.openInBlender', { path: chosen() }, (r) => ({ notice: `Blender is starting. ${r.note}` })),
  importScene: (dryRun = false) => void act<UiImport>(dryRun ? 'Checking…' : 'Importing…', 'blender.importScene', { removeMissing: useBlenderUi.getState().removeMissing, dryRun }, (r) => ({
    lastImport: r,
    notice: r.dryRun ? `Import would apply ${r.summary.opCount} changes.` : r.applied ? `Imported from Blender (${r.summary.opCount} changes, one undo step).` : 'The Blender scene already matches the project.',
  })),
  setRemoveMissing: (value) => useBlenderUi.setState({ removeMissing: value }),
  toggleLiveLink: () => {
    const on = useBlenderUi.getState().status?.watching === true;
    void act<UiStatus>(on ? 'Stopping live link…' : 'Starting live link…', on ? 'blender.unwatch' : 'blender.watch', on ? {} : { removeMissing: useBlenderUi.getState().removeMissing }, (status) => ({ status }));
  },
  roundTrip: () => void act<UiRoundTrip>('Round trip through Blender…', 'blender.roundTrip', { path: chosen() }, (roundTrip) => ({ roundTrip })),
};

// ---------------------------------------------------------------------------------------------
// View
// ---------------------------------------------------------------------------------------------

const time = (iso: string | null | undefined): string => (iso ? iso.slice(11, 19) : '');
const short = (v: unknown): string => {
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return s === undefined ? '—' : s.length > 60 ? `${s.slice(0, 57)}…` : s;
};

function AddonBadge({ install, sourceVersion }: { install: UiInstall; sourceVersion: string | null }) {
  const a = install.addon;
  if (!a.installed) return <span className="fm-badge fm-badge-muted" title={a.dir ?? undefined}>add-on not installed</span>;
  if (!a.upToDate) return <span className="fm-badge fm-badge-warn" title={`Installed ${a.version ?? '?'}; FM1box ships ${sourceVersion ?? '?'}`}>add-on outdated</span>;
  return <span className="fm-badge fm-badge-ok" title={a.dir ?? undefined}>add-on {a.version ?? ''}{a.enabled === true ? ' · enabled' : a.enabled === 'unknown' ? ' · enabled state unknown' : ''}</span>;
}

/** Pure view of the Blender panel (state + actions in, markup out). */
export function BlenderPanelView({ state, actions, projectOpen }: { state: BlenderUiState; actions: BlenderActions; projectOpen: boolean }) {
  const { detect, status, busy, error, notice, lastImport, roundTrip } = state;
  const installs = detect?.installs ?? [];
  const current = installs.find((i) => i.path === state.selectedPath) ?? detect?.selected ?? null;
  const ready = !!current && projectOpen && !busy;
  const warnings = lastImport?.warnings ?? [];
  return (
    <div className="fm-blender" data-testid="blender-panel">
      {busy ? <div className="fm-progress is-indeterminate" role="progressbar"><div className="fm-progress-bar" /><span className="fm-progress-label">{busy}</span></div> : null}
      {error ? (
        <div className="fm-blender-error" role="alert" data-error={error.code}>
          {error.message}{error.hint ? <div className="fm-blender-note">{error.hint}</div> : null}
        </div>
      ) : null}
      {notice ? <div className="fm-blender-ok" role="status">{notice}</div> : null}

      <section className="fm-section">
        <div className="fm-section-title">
          <span>Blender (optional)</span>
          <button type="button" className="fm-btn fm-btn-ghost" disabled={!!busy} onClick={() => actions.detect(true)} title="Search this machine for Blender again (configured path, PATH, standard install folders)">Rescan</button>
        </div>
        {!detect ? <div className="fm-empty">Looking for Blender…</div> : installs.length === 0 ? (
          <div className="fm-empty" data-status="blender_not_found">
            <div className="fm-empty-title">Blender was not found</div>
            <div className="fm-empty-text">{detect.remediation}</div>
          </div>
        ) : (
          <div className="fm-list" role="listbox" aria-label="Blender installs">
            {installs.map((i) => (
              <div key={i.path} role="option" aria-selected={i.path === current?.path} className={`fm-list-item${i.path === current?.path ? ' is-selected' : ''}`} onClick={() => actions.select(i.path)} title={`${i.path}\nfound via ${i.source}${i.note ? `\n${i.note}` : ''}`}>
                <div className="fm-row">
                  <span className={`fm-badge ${i.supported ? 'fm-badge-ok' : 'fm-badge-warn'}`}>{i.version ? `Blender ${i.version}` : 'version unknown'}</span>
                  {!i.supported ? <span className="fm-badge fm-badge-warn">untested version</span> : null}
                  <AddonBadge install={i} sourceVersion={detect.addon.version} />
                  <span className="fm-blender-path">{i.path}</span>
                </div>
              </div>
            ))}
          </div>
        )}
        {current ? (
          <div className="fm-row">
            <button type="button" className="fm-btn" disabled={!!busy || !detect?.addon.available} onClick={actions.installAddon} title="Copy the FM1box add-on into this Blender's user add-ons and enable it (saves Blender's preferences)">
              {current.addon.installed ? (current.addon.upToDate ? 'Reinstall add-on' : 'Update add-on') : 'Install add-on'}
            </button>
            <span className="fm-blender-note">Scene IR v{detect?.addon.irVersion} · add-on {detect?.addon.version ?? 'missing'} · the add-on is a separate GPL program that only exchanges files</span>
          </div>
        ) : null}
      </section>

      <section className="fm-section">
        <div className="fm-section-title"><span>Exchange</span></div>
        {!projectOpen ? <div className="fm-empty">Open a project to exchange scenes with Blender.</div> : (
          <div className="fm-col">
            <div className="fm-row">
              <button type="button" className="fm-btn" disabled={!ready} onClick={actions.exportScene} title="Write the project as Scene IR plus image assets into the exchange folder for the add-on">Export</button>
              <button type="button" className="fm-btn fm-btn-primary" disabled={!ready} onClick={actions.openInBlender} title="Export, then start Blender with the scene loaded and linked to this project">Open in Blender</button>
              <button type="button" className="fm-btn" disabled={!ready} onClick={() => actions.importScene(false)} title="Bring Blender's export into the project as editable widgets, motions and assets (one undo step)">Import</button>
              <button type="button" className="fm-btn fm-btn-ghost" disabled={!ready} onClick={() => actions.importScene(true)} title="Show what an import would change without changing the project">Preview import</button>
              <button type="button" className={`fm-btn${status?.watching ? ' is-active' : ''}`} aria-pressed={status?.watching === true} disabled={!ready} onClick={actions.toggleLiveLink} title="Live reload: import automatically whenever Blender exports to the exchange folder">
                {status?.watching ? 'Live link: on' : 'Live link: off'}
              </button>
            </div>
            <label className="fm-field">
              <span className="fm-label">Delete widgets removed in Blender</span>
              <input type="checkbox" title="When importing, delete widgets of imported screens that no longer exist in Blender (default: keep them)" checked={state.removeMissing} onChange={(e) => actions.setRemoveMissing(e.target.checked)} />
            </label>
            {status?.exchangeDir ? <code className="fm-code" title="Give this folder to the add-on (FM1box panel in Blender)">{status.exchangeDir}</code> : null}
            <div className="fm-blender-note" data-testid="blender-last-sync">
              {status?.lastSync
                ? <>Last sync {time(status.lastSync.at)} ({status.lastSync.trigger === 'watch' ? 'live' : 'manual'} {status.lastSync.direction}): <span className={status.lastSync.ok ? '' : 'fm-blender-error'}>{status.lastSync.message}</span></>
                : 'No sync yet.'}
              {status?.fromBlender ? <> · Blender exported at {time(status.fromBlender.modifiedAt)}</> : null}
            </div>
          </div>
        )}
      </section>

      {lastImport ? (
        <section className="fm-section">
          <div className="fm-section-title"><span>{lastImport.dryRun ? 'Import preview' : 'Last import'}</span><span className="fm-badge">{lastImport.summary.opCount} changes</span></div>
          <div className="fm-row">
            <span className="fm-badge">{lastImport.summary.widgetsAdded.count} widgets added</span>
            <span className="fm-badge">{lastImport.summary.widgetsUpdated.count} updated</span>
            <span className="fm-badge">{lastImport.summary.widgetsReordered.count} reordered</span>
            <span className="fm-badge">{lastImport.summary.widgetsRemoved.count} removed</span>
            <span className="fm-badge">{lastImport.summary.motionsSaved.count} motions</span>
            <span className="fm-badge">{lastImport.summary.assetsSaved.count} assets</span>
            {lastImport.summary.notInIr.count ? <span className="fm-badge fm-badge-warn" title={lastImport.summary.notInIr.ids.join(', ')}>{lastImport.summary.notInIr.count} not in Blender (kept)</span> : null}
          </div>
        </section>
      ) : null}

      <section className="fm-section">
        <div className="fm-section-title"><span>Validation</span>{lastImport ? <span className={`fm-badge ${lastImport.warningCount ? 'fm-badge-warn' : 'fm-badge-ok'}`}>{lastImport.warningCount}</span> : null}</div>
        {!lastImport ? <div className="fm-empty">Warnings from Blender's Validate and from the import appear here.</div>
          : warnings.length === 0 ? <div className="fm-blender-ok">No warnings.</div>
            : (
              <div className="fm-list">
                {warnings.map((w, i) => (
                  <div key={`${w.code}-${w.target ?? ''}-${i}`} className="fm-list-item fm-blender-diag">
                    <span className={`fm-badge ${w.severity === 'error' ? 'fm-badge-danger' : w.severity === 'info' ? 'fm-badge-muted' : 'fm-badge-warn'}`}>{w.code}</span>
                    <span>{w.message}</span>
                  </div>
                ))}
                {lastImport.warningCount > warnings.length ? <div className="fm-blender-note">… and {lastImport.warningCount - warnings.length} more</div> : null}
              </div>
            )}
      </section>

      <section className="fm-section">
        <div className="fm-section-title">
          <span>Round-trip check</span>
          <button type="button" className="fm-btn" disabled={!ready} onClick={actions.roundTrip} title="Export → Blender builds the scene → Blender exports again → compare">Run</button>
        </div>
        {!roundTrip ? <div className="fm-empty">Runs Blender headless and compares what comes back with what was sent. The project is not changed.</div> : (
          <div className="fm-col" data-roundtrip={roundTrip.equal ? 'equal' : 'different'}>
            <div className="fm-row">
              <span className={`fm-badge ${roundTrip.equal ? 'fm-badge-ok' : 'fm-badge-danger'}`}>{roundTrip.equal ? 'identical' : `${roundTrip.changes.length}${roundTrip.truncated ? '+' : ''} differences`}</span>
              <span className="fm-badge">Blender {roundTrip.blender.version ?? '?'}</span>
              <span className="fm-badge">{roundTrip.timings.totalMs} ms</span>
              <span className="fm-badge" title="Design edits a real import of the returned scene would make">{roundTrip.reimportDesignOps} design changes on re-import</span>
            </div>
            {roundTrip.changes.map((c, i) => (
              <div key={`${c.entity}-${c.id}-${c.field ?? c.kind}-${i}`} className="fm-blender-change">
                {c.kind} {c.entity} {c.id}{c.field ? ` · ${c.field}: ${short(c.before)} → ${short(c.after)}` : ''}
              </div>
            ))}
            <code className="fm-code" title="Evidence: both IR files, the .blend, Blender's log and the diff">{roundTrip.evidence.dir}</code>
            <details>
              <summary className="fm-blender-note">Not preserved bit for bit ({roundTrip.lossy.length})</summary>
              {roundTrip.lossy.map((l) => <div key={l} className="fm-blender-note">{l}</div>)}
            </details>
          </div>
        )}
      </section>
    </div>
  );
}

/** Dock panel `blender.link` (motion + screens workspaces). */
export function BlenderPanel() {
  const state = useBlenderUi();
  const meta = useProjectMeta();
  useEffect(() => {
    if (!useBlenderUi.getState().detect) blenderActions.detect(false);
  }, []);
  useEffect(() => {
    if (meta.open) void refreshStatus();
    else useBlenderUi.setState({ status: null, lastImport: null, roundTrip: null });
  }, [meta.open, meta.path]);
  useBridgeEvent('service:status', (payload) => {
    const p = payload as { id?: string; blender?: { watching?: boolean; lastSync?: UiSync | null } } | null;
    if (!p || p.id !== 'blender-link' || !p.blender) return;
    const prev = useBlenderUi.getState().status;
    useBlenderUi.setState({ status: { exchangeDir: prev?.exchangeDir ?? null, fromFm1box: prev?.fromFm1box ?? null, fromBlender: prev?.fromBlender ?? null, blend: prev?.blend ?? false, watching: p.blender.watching === true, lastSync: p.blender.lastSync ?? null } });
  });
  return <BlenderPanelView state={state} actions={blenderActions} projectOpen={meta.open} />;
}

/** Register the `blender.link` dock panel (bottom dock, motion and screens workspaces). */
export function registerBlenderUi(): void {
  registerPanels([{ id: 'blender.link', title: 'Blender', component: BlenderPanel, location: 'bottom', workspaces: ['motion', 'screens'], order: 80 }]);
}

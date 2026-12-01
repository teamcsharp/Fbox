/**
 * @fm1box/budget/ui — the persistent bottom hardware resource bar and the breakdown panel.
 * Estimates are computed in the renderer directly from the mirrored project (no IPC, no inference), so
 * the bar follows edits immediately; measured values arrive from the main process after builds / runs.
 */
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { create } from 'zustand';
import { getHardwareProfile } from '@fm1box/project-model';
import { invokeTool, registerPanels, registerResourceBar, useBridgeEvent, useProject, useProjectMeta, useSelection } from '@fm1box/editor/ui';
import { computeBudget, formatBytes, type BudgetCategory, type BudgetItem, type BudgetLine, type BudgetReport, type Measurements } from './index';

export const budgetCss = `
.fm-budget-bar { display: flex; align-items: stretch; gap: 2px; height: 30px; padding: 0 6px; background: var(--fm-panel); border-top: 1px solid var(--fm-border); font: 11px/1 var(--fm-font, system-ui); color: var(--fm-text); user-select: none; overflow: hidden; }
.fm-budget-seg { display: flex; flex-direction: column; justify-content: center; gap: 3px; min-width: 96px; flex: 1 1 0; padding: 2px 8px; border: 0; background: transparent; color: inherit; text-align: left; cursor: pointer; border-radius: 3px; }
.fm-budget-seg:hover, .fm-budget-seg.is-active { background: var(--fm-panel-2, rgba(255,255,255,.06)); }
.fm-budget-seg-top { display: flex; justify-content: space-between; gap: 6px; white-space: nowrap; }
.fm-budget-seg-label { color: var(--fm-muted); }
.fm-budget-seg-src { font-size: 9px; text-transform: uppercase; letter-spacing: .04em; color: var(--fm-muted); }
.fm-budget-seg-src.is-measured { color: var(--fm-ok); }
.fm-budget-track { height: 4px; border-radius: 2px; background: rgba(127,127,127,.25); overflow: hidden; }
.fm-budget-fill { height: 100%; background: var(--fm-accent); }
.fm-budget-fill.is-warn { background: var(--fm-warn); }
.fm-budget-fill.is-over { background: var(--fm-danger); }
.fm-budget-fill.is-unknown { background: repeating-linear-gradient(45deg, rgba(127,127,127,.5) 0 4px, transparent 4px 8px); width: 100% !important; }
.fm-budget-verdict { display: flex; align-items: center; padding: 0 8px; white-space: nowrap; gap: 6px; }
.fm-budget-dot { width: 8px; height: 8px; border-radius: 50%; background: var(--fm-muted); }
.fm-budget-dot.is-ok { background: var(--fm-ok); } .fm-budget-dot.is-warn { background: var(--fm-warn); } .fm-budget-dot.is-over { background: var(--fm-danger); }
.fm-budget-panel { display: flex; flex-direction: column; height: 100%; min-height: 0; }
.fm-budget-rows { overflow: auto; flex: 1; min-height: 0; }
.fm-budget-row { display: grid; grid-template-columns: 1fr 90px 70px 80px; gap: 8px; align-items: center; padding: 3px 8px; border-bottom: 1px solid var(--fm-border); cursor: default; }
.fm-budget-row.is-clickable { cursor: pointer; } .fm-budget-row.is-clickable:hover { background: var(--fm-panel-2, rgba(255,255,255,.05)); }
.fm-budget-row .num { text-align: right; font-variant-numeric: tabular-nums; }
.fm-budget-note { padding: 4px 8px; color: var(--fm-muted); font-size: 11px; }
.fm-budget-blocker { padding: 4px 8px; color: var(--fm-danger); font-size: 12px; }
.fm-budget-warning { padding: 4px 8px; color: var(--fm-warn); font-size: 12px; }
`;

interface BudgetUiState {
  category: BudgetCategory | null;
  measurements: Measurements;
  setCategory: (c: BudgetCategory | null) => void;
  setMeasurements: (m: Measurements) => void;
}
const useBudgetUi = create<BudgetUiState>((set) => ({
  category: null, measurements: {},
  setCategory: (category) => set({ category }),
  setMeasurements: (measurements) => set({ measurements }),
}));

/** Live report for the open project. Recomputed after edits (deferred one frame so drags never wait on it). */
export function useBudgetReport(): BudgetReport | null {
  const project = useProject();
  const meta = useProjectMeta();
  const measurements = useBudgetUi((s) => s.measurements);
  const setMeasurements = useBudgetUi((s) => s.setMeasurements);
  const [report, setReport] = useState<BudgetReport | null>(null);
  const pending = useRef<ReturnType<typeof setTimeout> | null>(null);

  const reload = () => { void invokeTool<Measurements>('budget.measurements').then((r) => setMeasurements(r.ok ? r.data ?? {} : {})); };
  useEffect(reload, [meta.path]); // eslint-disable-line react-hooks/exhaustive-deps
  useBridgeEvent('service:status', (p) => {
    const e = p as { service?: string; event?: string } | null;
    if (e?.service === 'budget') reload();
  });

  useEffect(() => {
    if (!project) { setReport(null); return; }
    if (pending.current) clearTimeout(pending.current);
    pending.current = setTimeout(() => {
      pending.current = null;
      try {
        setReport(computeBudget(project, getHardwareProfile(project.hardwareProfileId), { measurements, revision: meta.revision }));
      } catch (e) {
        console.error('budget computation failed', e);
      }
    }, 30);
    return () => { if (pending.current) clearTimeout(pending.current); };
  }, [project, measurements, meta.revision]);
  return report;
}

function valueText(l: BudgetLine): string {
  if (l.used == null) return 'unknown';
  if (l.unit === 'fraction') return `${Math.round(l.used * 100)}%`;
  return l.limit != null ? `${formatBytes(l.used)} / ${formatBytes(l.limit)}` : formatBytes(l.used);
}
const srcLabel = (l: BudgetLine) => (l.source === 'measured' ? 'meas' : l.source === 'estimate' ? 'est' : '?');

function Segment({ line, active, onClick }: { line: BudgetLine; active: boolean; onClick: () => void }) {
  const width: CSSProperties = { width: `${Math.min(100, Math.round((line.fraction ?? 0) * 100))}%` };
  const title = `${line.label}: ${valueText(line)} — ${line.source}${line.limit != null ? ` (limit ${line.limitConfidence})` : ' (limit unknown)'}\n${line.notes.join('\n')}`;
  return (
    <button type="button" className={`fm-budget-seg${active ? ' is-active' : ''}`} title={title} onClick={onClick} data-budget-category={line.category} data-budget-status={line.status}>
      <span className="fm-budget-seg-top">
        <span className="fm-budget-seg-label">{line.label}</span>
        <span>{valueText(line)} <span className={`fm-budget-seg-src${line.source === 'measured' ? ' is-measured' : ''}`}>{srcLabel(line)}</span></span>
      </span>
      <span className="fm-budget-track"><span className={`fm-budget-fill is-${line.status}`} style={width} /></span>
    </button>
  );
}

/** Persistent bottom bar (registered with registerResourceBar). */
export function ResourceBar() {
  const report = useBudgetReport();
  const category = useBudgetUi((s) => s.category);
  const setCategory = useBudgetUi((s) => s.setCategory);
  if (!report) return <div className="fm-budget-bar"><span className="fm-budget-verdict"><span className="fm-budget-dot" />No project open</span></div>;
  const worst = report.verdict.blockers.some((b) => /over budget|not supported/.test(b)) ? 'over' : report.verdict.warnings.length ? 'warn' : report.verdict.deployable ? 'ok' : 'unknown';
  const verdictText = worst === 'over' ? 'Over budget' : report.verdict.deployable ? 'Within budget (measured)' : report.measuredBuildAt ? 'Rebuild needed' : 'Estimates only — not built';
  return (
    <div className="fm-budget-bar" role="status" aria-label="Hardware budget" data-budget-compute-ms={report.computeMs.toFixed(1)}>
      {report.lines.map((l) => (
        <Segment key={l.category} line={l} active={category === l.category} onClick={() => setCategory(category === l.category ? null : l.category)} />
      ))}
      <span className="fm-budget-verdict" title={[...report.verdict.blockers, ...report.verdict.warnings].join('\n') || 'No issues'} data-budget-deployable={String(report.verdict.deployable)}>
        <span className={`fm-budget-dot is-${worst}`} />{verdictText}
      </span>
    </div>
  );
}

function ItemRows({ items, depth, total }: { items: BudgetItem[]; depth: number; total: number | null }) {
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const sel = useSelection();
  const select = (i: BudgetItem) => {
    const e = i.entity;
    if (!e) return;
    if (e.type === 'screen') sel.selectScreen(e.id);
    else if (e.type === 'widget') { if (e.parentId) sel.selectScreen(e.parentId); sel.selectWidgets([e.id]); }
    else if (e.type === 'graph') sel.selectGraph(e.id);
    else if (e.type === 'node') { if (e.parentId) sel.selectGraph(e.parentId); sel.selectNodes([e.id]); }
    else if (e.type === 'motion') sel.selectMotion(e.id);
    else if (e.type === 'instrument') sel.selectInstrument(e.id);
    else if (e.type === 'asset') sel.selectAsset(e.id);
  };
  return (
    <>
      {items.map((i) => (
        <div key={i.id}>
          <div className={`fm-budget-row${i.entity || i.children?.length ? ' is-clickable' : ''}`} title={i.detail} onClick={() => { if (i.children?.length) setOpen((o) => ({ ...o, [i.id]: !o[i.id] })); select(i); }}>
            <span style={{ paddingLeft: depth * 14 }}>{i.children?.length ? (open[i.id] ? '▾ ' : '▸ ') : ''}{i.label}</span>
            <span className="num">{formatBytes(i.value)}</span>
            <span className="num">{total ? `${((i.value / total) * 100).toFixed(1)}%` : ''}</span>
            <span><span className={`fm-badge ${i.source === 'measured' ? 'fm-badge-ok' : 'fm-badge-muted'}`}>{i.source === 'measured' ? 'measured' : i.confidence}</span></span>
          </div>
          {open[i.id] && i.children ? <ItemRows items={i.children} depth={depth + 1} total={total} /> : null}
        </div>
      ))}
    </>
  );
}

/** Click-through breakdown: per instrument, screen, asset, function and library. */
export function BudgetPanel() {
  const report = useBudgetReport();
  const category = useBudgetUi((s) => s.category);
  const setCategory = useBudgetUi((s) => s.setCategory);
  const line = useMemo(() => report?.lines.find((l) => l.category === (category ?? 'appFlash')) ?? null, [report, category]);
  if (!report || !line) return <div className="fm-empty">Open a project to see its hardware budget.</div>;
  return (
    <div className="fm-budget-panel">
      <div className="fm-toolbar">
        <select className="fm-select" value={line.category} onChange={(e) => setCategory(e.target.value as BudgetCategory)} aria-label="Budget category">
          {report.lines.map((l) => <option key={l.category} value={l.category}>{l.label}</option>)}
        </select>
        <span>{valueText(line)}</span>
        <span className={`fm-badge ${line.status === 'over' ? 'fm-badge-danger' : line.status === 'warn' ? 'fm-badge-warn' : line.status === 'ok' ? 'fm-badge-ok' : 'fm-badge-muted'}`}>{line.status}</span>
        <span className="fm-badge fm-badge-muted">{line.source}</span>
        <span className="fm-badge fm-badge-muted">limit: {line.limit == null ? 'unknown' : line.limitConfidence}</span>
        <span style={{ marginLeft: 'auto' }} className="fm-budget-note">computed in {report.computeMs.toFixed(1)} ms</span>
      </div>
      {report.verdict.blockers.map((b) => <div key={b} className="fm-budget-blocker">Blocks deployment: {b}</div>)}
      {report.verdict.warnings.map((w) => <div key={w} className="fm-budget-warning">{w}</div>)}
      {line.notes.map((n) => <div key={n} className="fm-budget-note">{n}</div>)}
      <div className="fm-budget-rows">
        {line.items.length === 0 ? <div className="fm-empty">{line.used == null ? 'Not measured yet.' : 'Nothing in this category.'}</div> : <ItemRows items={line.items} depth={0} total={line.unit === 'bytes' ? line.used : null} />}
        {report.suggestions.length > 0 && <div className="fm-section-title" style={{ padding: '8px 8px 2px' }}>Suggestions (nothing is changed automatically)</div>}
        {report.suggestions.map((s) => <div key={s.title} className="fm-budget-note"><strong>{s.title}</strong> — {s.detail}{s.saving ? ` (≈ ${formatBytes(s.saving)})` : ''}</div>)}
        {report.errors.map((e) => <div key={e.where} className="fm-budget-warning">Not estimated — {e.where}: {e.message}</div>)}
      </div>
    </div>
  );
}

export function registerBudgetUi(): void {
  registerResourceBar(ResourceBar);
  registerPanels([{ id: 'budget.breakdown', title: 'Budget', component: BudgetPanel, location: 'bottom', workspaces: ['deployment', 'testing', 'instruments', 'screens', 'dsp', 'motion'], order: 60 }]);
}

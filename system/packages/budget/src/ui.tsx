/**
 * @fm1box/budget/ui — the persistent bottom hardware resource bar and the breakdown (dock panel + drawer).
 *
 * Estimates are computed in the renderer directly from the mirrored project (no IPC, no inference), so
 * the bar follows edits immediately; measured values arrive from the main process after builds / runs.
 * One computation feeds every view: the bar owns the driver, the panel and the drawer read its result.
 *
 * Clicking a segment opens that category's breakdown: in the Budget dock panel when it is the visible tab,
 * otherwise in a drawer above the bar (so it works in every workspace, with or without the dock panel).
 */
import { memo, useEffect, useRef, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { ChevronDown, ChevronRight, X } from 'lucide-react';
import { create } from 'zustand';
import { getHardwareProfile } from '@fm1box/project-model';
import {
  ConfidenceBadge, invokeTool, registerPanels, registerResourceBar, runCommand, useBridgeEvent, usePanelVisible, useProject, useProjectMeta, useSelection,
} from '@fm1box/editor/ui';
import {
  computeBudget, formatBytes, formatItemValue, formatLineValue, GROUP_TITLES, verdictText,
  type BudgetCategory, type BudgetEntity, type BudgetGroup, type BudgetItem, type BudgetLine, type BudgetReport, type Measurements,
} from './index';

/** Stylesheet of the resource bar, drawer and breakdown panel (injected once by the shell). */
export const budgetCss = `
.fm-budget-root { display: flex; flex-direction: column; min-width: 0; white-space: normal; font: 11px/1.2 var(--fm-font, system-ui); color: var(--fm-text); }
.fm-budget-bar { display: flex; align-items: stretch; gap: 1px; height: 38px; padding: 0 4px; background: var(--fm-panel); border-top: 1px solid var(--fm-border); user-select: none; overflow: hidden; }
.fm-budget-seg { position: relative; display: flex; flex-direction: column; justify-content: center; gap: 2px; min-width: 0; flex: 1 1 0; padding: 3px 8px 6px; border: 0; background: transparent; color: inherit; font: inherit; text-align: left; cursor: pointer; border-radius: 3px; }
.fm-budget-seg:hover { background: var(--fm-panel-2); }
.fm-budget-seg.is-active { background: var(--fm-panel-3); }
.fm-budget-seg:focus-visible { outline: none; box-shadow: inset var(--fm-focus); }
.fm-budget-seg-top { display: flex; align-items: baseline; justify-content: space-between; gap: 6px; min-width: 0; }
.fm-budget-seg-label { color: var(--fm-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
.fm-budget-seg-src { flex: none; font-size: 9px; letter-spacing: .04em; text-transform: uppercase; white-space: nowrap; color: var(--fm-faint); }
.fm-budget-seg-src.is-estimate { color: var(--fm-muted); }
.fm-budget-seg-src.is-measured { color: var(--fm-ok); }
.fm-budget-seg-src.is-stale { color: var(--fm-warn); }
.fm-budget-seg-value { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-variant-numeric: tabular-nums; color: var(--fm-text-strong); }
.fm-budget-seg-value.is-unknown { color: var(--fm-muted); font-style: italic; }
.fm-budget-seg-value .fm-budget-sub { color: var(--fm-muted); }
.fm-budget-seg-value .fm-budget-partial { font-style: italic; }
.fm-budget-seg.is-over .fm-budget-seg-value { color: var(--fm-danger); font-weight: 600; }
.fm-budget-seg.is-warn .fm-budget-seg-value { color: var(--fm-warn); }
.fm-budget-track { position: absolute; left: 8px; right: 8px; bottom: 3px; height: 3px; border-radius: 2px; background: rgba(127,127,127,.25); overflow: hidden; }
.fm-budget-track.is-unknown { background: none; border-top: 1px dashed var(--fm-faint); height: 0; bottom: 5px; border-radius: 0; }
.fm-budget-fill { display: block; height: 100%; min-width: 1px; background: var(--fm-accent); }
.fm-budget-fill.is-warn { background: var(--fm-warn); }
.fm-budget-fill.is-over { background: var(--fm-danger); }
.fm-budget-verdict { display: flex; align-items: center; flex: none; max-width: 320px; padding: 0 8px; gap: 6px; border: 0; background: transparent; color: inherit; font: inherit; white-space: nowrap; cursor: pointer; border-radius: 3px; border-left: 1px solid var(--fm-border); margin-left: 3px; }
.fm-budget-verdict-text { overflow: hidden; text-overflow: ellipsis; min-width: 0; }
.fm-budget-verdict:hover { background: var(--fm-panel-2); }
.fm-budget-verdict:focus-visible { outline: none; box-shadow: inset var(--fm-focus); }
.fm-budget-verdict.is-over, .fm-budget-verdict.is-unsupported { color: var(--fm-danger); font-weight: 600; }
.fm-budget-verdict.is-rebuild { color: var(--fm-warn); }
.fm-budget-verdict.is-static { cursor: default; border-left: 0; }
.fm-budget-dot { flex: none; width: 8px; height: 8px; border-radius: 50%; background: var(--fm-muted); }
.fm-budget-dot.is-ok { background: var(--fm-ok); } .fm-budget-dot.is-rebuild { background: var(--fm-warn); } .fm-budget-dot.is-over, .fm-budget-dot.is-unsupported { background: var(--fm-danger); }
.fm-budget-drawer { height: min(300px, 42vh); min-height: 150px; border-top: 1px solid var(--fm-border-strong); background: var(--fm-panel); }
.fm-budget-panel { display: flex; flex-direction: column; height: 100%; min-height: 0; min-width: 0; background: var(--fm-panel); font: var(--fm-font-size, 12px)/1.35 var(--fm-font, system-ui); color: var(--fm-text); white-space: normal; }
.fm-budget-head { flex-wrap: wrap; row-gap: 2px; }
.fm-budget-head-value { font-variant-numeric: tabular-nums; color: var(--fm-text-strong); white-space: nowrap; }
.fm-budget-head-meta { margin-left: auto; color: var(--fm-muted); font-size: 11px; white-space: nowrap; }
.fm-budget-scroll { overflow: auto; flex: 1 1 0; min-height: 0; }
.fm-budget-cols, .fm-budget-row { display: grid; grid-template-columns: minmax(0, 1fr) 84px 54px 76px; column-gap: 8px; align-items: center; padding: 0 8px; }
.fm-budget-cols { position: sticky; top: 0; z-index: 1; height: 20px; background: var(--fm-panel); border-bottom: 1px solid var(--fm-border); color: var(--fm-muted); font-size: 10px; letter-spacing: .05em; text-transform: uppercase; }
.fm-budget-cols .num, .fm-budget-row .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.fm-budget-group { padding: 6px 8px 2px; color: var(--fm-muted); font-size: 10px; font-weight: 600; letter-spacing: .05em; text-transform: uppercase; }
.fm-budget-row { min-height: var(--fm-row-h, 22px); border-bottom: 1px solid rgba(255,255,255,.04); cursor: default; outline: none; }
.fm-budget-row.is-clickable { cursor: pointer; }
.fm-budget-row.is-clickable:hover { background: rgba(255,255,255,.04); }
.fm-budget-row:focus-visible { box-shadow: inset var(--fm-focus); }
.fm-budget-row.is-selected { background: var(--fm-accent-soft); }
.fm-budget-row.is-unknown .num { color: var(--fm-muted); font-style: italic; }
.fm-budget-name { display: flex; align-items: center; gap: 3px; min-width: 0; }
.fm-budget-name > span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.fm-budget-twisty { flex: none; width: 14px; height: 14px; display: inline-flex; align-items: center; justify-content: center; color: var(--fm-muted); border-radius: 2px; }
.fm-budget-twisty.is-clickable { cursor: pointer; }
.fm-budget-twisty.is-clickable:hover { color: var(--fm-text-strong); background: rgba(255,255,255,.08); }
.fm-budget-kind { flex: none; color: var(--fm-faint); font-size: 10px; }
.fm-budget-note { padding: 3px 8px; color: var(--fm-muted); font-size: 11px; }
.fm-budget-blocker { padding: 3px 8px; color: var(--fm-danger); }
.fm-budget-warning { padding: 3px 8px; color: var(--fm-warn); }
.fm-budget-suggestion { display: block; width: 100%; padding: 3px 8px; border: 0; background: transparent; color: var(--fm-text); font: inherit; text-align: left; }
.fm-budget-suggestion.is-clickable { cursor: pointer; }
.fm-budget-suggestion.is-clickable:hover { background: rgba(255,255,255,.04); }
.fm-budget-suggestion span { color: var(--fm-muted); }
`;

const EMPTY: Measurements = {};
/** At most one recomputation per display frame while edits stream in (a drag is many edits per second). */
const FRAME_MS = 16;

interface BudgetUiState {
  category: BudgetCategory;
  /** The drawer above the bar is open (it shows only while the dock panel is not the visible tab). */
  drawerOpen: boolean;
  /** The Budget dock panel is currently the visible tab of its group. */
  panelVisible: boolean;
  expanded: Record<string, boolean>;
  measurements: Measurements;
  report: BudgetReport | null;
  /** Revision of the project the report was computed from. */
  reportRevision: number;
  failure: string | null;
}
const useBudgetUi = create<BudgetUiState>(() => ({
  category: 'appFlash', drawerOpen: false, panelVisible: false, expanded: {}, measurements: EMPTY, report: null, reportRevision: 0, failure: null,
}));

/** Live report for the open project (null when none is open). Computed once, by the resource bar. */
export function useBudgetReport(): BudgetReport | null {
  return useBudgetUi((s) => s.report);
}

/** Show a category's breakdown: in the dock panel when it is visible, otherwise in the drawer. */
export function showBudgetCategory(category: BudgetCategory, opts: { toggle?: boolean } = {}): void {
  const s = useBudgetUi.getState();
  if (s.panelVisible) { useBudgetUi.setState({ category, drawerOpen: false }); return; }
  if (opts.toggle && s.drawerOpen && s.category === category) useBudgetUi.setState({ drawerOpen: false });
  else useBudgetUi.setState({ category, drawerOpen: true });
}

let loadSeq = 0;
function reloadMeasurements(projectOpen: boolean): void {
  const mine = ++loadSeq;
  if (!projectOpen) { useBudgetUi.setState({ measurements: EMPTY }); return; }
  void invokeTool<Measurements>('budget.measurements').then((r) => {
    if (mine !== loadSeq) return; // a newer request is on its way
    if (!r.ok && r.error.code !== 'no_project') console.error(`budget.measurements failed: ${r.error.message}`);
    useBudgetUi.setState({ measurements: r.ok ? r.data ?? EMPTY : EMPTY });
  });
}

/** Keeps the shared report current. Renders nothing; lives in the always-mounted resource bar. */
function BudgetDriver() {
  const project = useProject();
  const meta = useProjectMeta();
  const measurements = useBudgetUi((s) => s.measurements);
  const latest = useRef<{ project: typeof project; measurements: Measurements; revision: number }>({ project: null, measurements: EMPTY, revision: 0 });
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const open = meta.open;
  const path = meta.path;

  useEffect(() => { reloadMeasurements(open); }, [open, path]);
  useBridgeEvent('service:status', (p) => {
    const e = p as { service?: string } | null;
    if (e?.service === 'budget') reloadMeasurements(latest.current.project != null);
  });

  const revision = meta.revision;
  useEffect(() => {
    latest.current = { project, measurements, revision };
    if (!project) {
      if (timer.current != null) { clearTimeout(timer.current); timer.current = null; }
      useBudgetUi.setState({ report: null, failure: null, drawerOpen: false });
      return;
    }
    if (timer.current != null) return; // a computation is already scheduled; it reads the latest state
    const run = (): void => {
      timer.current = null;
      const s = latest.current;
      if (!s.project) return;
      try {
        const report = computeBudget(s.project, getHardwareProfile(s.project.hardwareProfileId), { measurements: s.measurements, revision: s.revision });
        useBudgetUi.setState({ report, reportRevision: s.revision, failure: null });
      } catch (e) {
        // Never keep showing numbers that no longer describe the project.
        console.error('budget computation failed', e);
        useBudgetUi.setState({ report: null, failure: e instanceof Error ? e.message : String(e) });
      }
    };
    timer.current = setTimeout(run, useBudgetUi.getState().report ? FRAME_MS : 0);
  }, [project, measurements, revision]);
  useEffect(() => () => { if (timer.current != null) clearTimeout(timer.current); }, []);
  return null;
}

// ---------------------------------------------------------------------------------------------
// Bar
// ---------------------------------------------------------------------------------------------

/** "estimate" / "measured" / "unknown", or what must be redone when a measurement is of an older design. */
export function sourceLabel(l: Pick<BudgetLine, 'source' | 'stale' | 'category' | 'caveat'>): string {
  if (l.source === 'measured' && l.stale) return l.category === 'appFlash' || l.category === 'staticRam' ? 'rebuild needed' : 're-run needed';
  if (l.source === 'measured' && l.caveat) return `measured · ${l.caveat}`;
  return l.source;
}

const Segment = memo(function Segment({ line, active }: { line: BudgetLine; active: boolean }) {
  const unknown = line.fraction == null;
  const width: CSSProperties = { width: `${Math.min(100, Math.max(0, (line.fraction ?? 0) * 100)).toFixed(1)}%` };
  const src = sourceLabel(line);
  const headroom = line.unit === 'fraction' && line.used != null ? ` · ${Math.max(0, Math.round((1 - line.used) * 100))}% headroom` : '';
  const title = [
    `${line.label}: ${formatLineValue(line)}${line.partial ? ' + parts of unknown size' : ''}${headroom} — ${src}`,
    line.limit != null ? `limit ${line.limitConfidence}` : 'limit unknown',
    ...line.notes, 'Click for the breakdown.',
  ].join('\n');
  return (
    <button
      type="button" className={`fm-budget-seg is-${line.status}${active ? ' is-active' : ''}`} title={title} aria-pressed={active}
      onClick={() => showBudgetCategory(line.category, { toggle: true })}
      data-budget-category={line.category} data-budget-status={line.status} data-budget-source={line.source} data-budget-stale={line.stale ? 'true' : 'false'}
      data-budget-partial={line.partial ? 'true' : 'false'} data-budget-used={line.used ?? 'unknown'}
    >
      <span className="fm-budget-seg-top">
        <span className="fm-budget-seg-label">{line.label}</span>
        <span className={`fm-budget-seg-src is-${line.stale ? 'stale' : line.source}`} data-budget-src>{src}</span>
      </span>
      <span className={`fm-budget-seg-value${line.used == null ? ' is-unknown' : ''}`} data-budget-value>
        {formatLineValue(line)}
        {/* Unknown contributions are left out of an estimate: say so instead of letting them read as zero. */}
        {line.partial ? <span className="fm-budget-sub fm-budget-partial"> + unknown</span> : null}
        {line.unit === 'fraction' && line.used != null ? <span className="fm-budget-sub">{headroom}</span> : null}
        {line.used == null && line.secondary ? <span className="fm-budget-sub"> · {line.secondary}</span> : null}
      </span>
      {/* An unknown value has no fill at all: it must never look like "0% used". */}
      <span className={`fm-budget-track${unknown ? ' is-unknown' : ''}`} data-budget-track={unknown ? 'unknown' : 'known'}>
        {unknown ? null : <span className={`fm-budget-fill is-${line.status}`} style={width} />}
      </span>
    </button>
  );
});

function Bar() {
  const report = useBudgetUi((s) => s.report);
  const failure = useBudgetUi((s) => s.failure);
  const revision = useBudgetUi((s) => s.reportRevision);
  const category = useBudgetUi((s) => s.category);
  const showing = useBudgetUi((s) => s.drawerOpen || s.panelVisible);
  if (!report) {
    return (
      <div className="fm-budget-bar" role="status" aria-label="Hardware budget">
        <span className={`fm-budget-verdict is-static${failure ? ' is-over' : ''}`} data-budget-failure={failure ? 'true' : undefined}>
          <span className={`fm-budget-dot${failure ? ' is-over' : ''}`} />{failure ? `Budget could not be computed: ${failure}` : 'No project open'}
        </span>
      </div>
    );
  }
  const v = report.verdict;
  // over with no line over = audio underruns (a timing overrun): the CPU line explains it
  const worst = report.lines.find((l) => l.status === 'over') ?? (v.state === 'over' ? report.lines.find((l) => l.category === 'dspCpu') : undefined) ?? report.lines.find((l) => l.stale) ?? null;
  const text = verdictText(v);
  return (
    <div className="fm-budget-bar" role="status" aria-label="Hardware budget" data-budget-compute-ms={report.computeMs.toFixed(1)} data-budget-revision={revision}>
      {report.lines.map((l) => <Segment key={l.category} line={l} active={showing && category === l.category} />)}
      <button
        type="button" className={`fm-budget-verdict is-${v.state}`}
        title={[`${text}${v.deployable ? ' — deployable' : ' — deployment blocked'}`, ...v.blockers.map((b) => `Blocks: ${b}`), ...v.warnings, 'Click for the breakdown of the line that needs attention.'].join('\n')}
        data-budget-deployable={String(v.deployable)} data-budget-verdict={v.state} data-budget-unknown={v.unknown.join(' ')}
        onClick={() => showBudgetCategory(worst?.category ?? category)}
      >
        <span className={`fm-budget-dot is-${v.state}`} /><span className="fm-budget-verdict-text">{text}</span>
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Breakdown
// ---------------------------------------------------------------------------------------------

const WORKSPACE_OF: Record<BudgetEntity['type'], string> = { screen: 'screens', widget: 'screens', graph: 'dsp', node: 'dsp', instrument: 'instruments', motion: 'motion', asset: 'screens' };

/** Select a project entity so the editors and the inspector follow. */
export function selectBudgetEntity(e: BudgetEntity | undefined): void {
  if (!e) return;
  const sel = useSelection.getState();
  if (e.type === 'screen') sel.selectScreen(e.id);
  else if (e.type === 'widget') { if (e.parentId && sel.screenId !== e.parentId) sel.selectScreen(e.parentId); sel.selectWidgets([e.id]); }
  else if (e.type === 'graph') sel.selectGraph(e.id);
  else if (e.type === 'node') { if (e.parentId && sel.graphId !== e.parentId) sel.selectGraph(e.parentId); sel.selectNodes([e.id]); }
  else if (e.type === 'motion') sel.selectMotion(e.id);
  else if (e.type === 'instrument') sel.selectInstrument(e.id);
  else if (e.type === 'asset') sel.selectAsset(e.id);
}

function isSelected(e: BudgetEntity | undefined, s: ReturnType<typeof useSelection.getState>): boolean {
  if (!e) return false;
  switch (e.type) {
    case 'screen': return s.focus === 'screen' && s.screenId === e.id;
    case 'widget': return s.focus === 'widget' && s.widgetIds.includes(e.id) && (!e.parentId || s.screenId === e.parentId);
    case 'graph': return s.focus === 'graph' && s.graphId === e.id;
    case 'node': return s.focus === 'node' && s.nodeIds.includes(e.id);
    case 'motion': return s.focus === 'motion' && s.motionId === e.id;
    case 'instrument': return s.focus === 'instrument' && s.instrumentId === e.id;
    case 'asset': return s.focus === 'asset' && s.assetId === e.id;
  }
}

const toggleExpanded = (id: string, open?: boolean): void => useBudgetUi.setState((s) => ({ expanded: { ...s.expanded, [id]: open ?? !s.expanded[id] } }));

const Row = memo(function Row({ item, line, depth, share }: { item: BudgetItem; line: BudgetLine; depth: number; share: number | null }) {
  const open = useBudgetUi((s) => !!s.expanded[item.id]);
  const selected = useSelection((s) => isSelected(item.entity, s));
  const hasChildren = !!item.children?.length;
  const clickable = hasChildren || !!item.entity;
  // A row that selects something only ever EXPANDS on click: collapsing under the pointer would move the rows
  // below it (and break a double-click). The twisty and ArrowLeft collapse it; a pure group row toggles.
  const activate = (): void => {
    if (hasChildren) toggleExpanded(item.id, item.entity ? true : undefined);
    selectBudgetEntity(item.entity);
  };
  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); activate(); }
    else if (e.key === 'ArrowRight' && hasChildren && !open) { e.preventDefault(); toggleExpanded(item.id, true); }
    else if (e.key === 'ArrowLeft' && hasChildren && open) { e.preventDefault(); toggleExpanded(item.id, false); }
  };
  return (
    <>
      <div
        className={`fm-budget-row${clickable ? ' is-clickable' : ''}${selected ? ' is-selected' : ''}${item.value == null ? ' is-unknown' : ''}`}
        role="row" tabIndex={clickable ? 0 : -1}
        title={[item.detail, item.entity ? 'Click to select it, double-click to open its workspace.' : hasChildren ? 'Click to expand.' : undefined].filter(Boolean).join('\n') || undefined}
        aria-expanded={hasChildren ? open : undefined} aria-selected={selected}
        data-budget-item={item.id} data-budget-kind={item.kind} data-budget-group={item.group} data-budget-depth={depth} data-budget-bytes={item.value ?? 'unknown'}
        data-entity-type={item.entity?.type} data-entity-id={item.entity?.id}
        onClick={clickable ? activate : undefined} onKeyDown={clickable ? onKeyDown : undefined}
        onDoubleClick={item.entity ? () => { runCommand(`shell.workspace.${WORKSPACE_OF[item.entity!.type]}`); } : undefined}
      >
        <span className="fm-budget-name" style={{ paddingLeft: depth * 14 }}>
          {hasChildren ? (
            <span
              className="fm-budget-twisty is-clickable" title={open ? 'Collapse' : 'Expand'} data-budget-twisty
              onClick={(e) => { e.stopPropagation(); toggleExpanded(item.id); }} onDoubleClick={(e) => e.stopPropagation()}
            >
              {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
            </span>
          ) : <span className="fm-budget-twisty" />}
          <span>{item.label}</span>
          {depth === 0 ? <span className="fm-budget-kind">{item.kind}</span> : null}
        </span>
        <span className="num">{formatItemValue(line, item)}</span>
        <span className="num">{share != null && item.value != null && share > 0 ? `${((item.value / share) * 100).toFixed(1)}%` : ''}</span>
        <span><ConfidenceBadge level={item.confidence} evidence={item.source === 'measured' ? 'Measured value' : item.source === 'unknown' ? 'Unknown until measured' : 'Estimate derived from the design'} /></span>
      </div>
      {open && item.children ? item.children.map((c) => <Row key={c.id} item={c} line={line} depth={depth + 1} share={share} />) : null}
    </>
  );
});

/** What the percentage column is a share of: the line total, for rows that are part of that total. */
function shareBase(line: BudgetLine, group: BudgetGroup, items: BudgetItem[]): number | null {
  if (line.itemUnit === 'ops') return group === 'design' ? items.reduce((a, i) => a + (i.value ?? 0), 0) || null : null;
  if (group === 'design' && line.source !== 'estimate') return null; // estimates attribute a measured total; they are not shares of it
  return line.used;
}

const STATUS_BADGE: Record<BudgetLine['status'], string> = { over: 'fm-badge-danger', warn: 'fm-badge-warn', ok: 'fm-badge-ok', unknown: 'fm-badge-muted' };
const STATUS_TEXT: Record<BudgetLine['status'], string> = { over: 'over budget', warn: 'near limit', ok: 'within limit', unknown: 'unknown' };
const RAM_CATEGORIES: BudgetCategory[] = ['staticRam', 'dynamicRam', 'stack', 'audioBuffers', 'graphics'];

function BreakdownView({ onClose }: { onClose?: () => void }) {
  const report = useBudgetUi((s) => s.report);
  const category = useBudgetUi((s) => s.category);
  const line = report?.lines.find((l) => l.category === category) ?? null;
  if (!report || !line) return <div className="fm-empty">Open a project to see its hardware budget.</div>;
  const groups = (Object.keys(GROUP_TITLES) as BudgetGroup[]).map((g) => ({ g, items: line.items.filter((i) => i.group === g) })).filter((x) => x.items.length > 0);
  const src = sourceLabel(line);
  const ram = report.ramTotal;
  return (
    <div className="fm-budget-panel" data-testid="budget-breakdown" data-budget-category={line.category}>
      <div className="fm-toolbar fm-budget-head">
        <select className="fm-select" value={line.category} onChange={(e) => useBudgetUi.setState({ category: e.target.value as BudgetCategory })} aria-label="Budget category" title="Budget category to break down">
          {report.lines.map((l) => <option key={l.category} value={l.category}>{l.label}</option>)}
        </select>
        <span className="fm-budget-head-value" data-testid="budget-head-value" title={line.partial ? 'Contributions of unknown size are not included in this estimate' : undefined}>
          {formatLineValue(line)}{line.partial ? ' + unknown' : ''}
        </span>
        <span className={`fm-badge ${STATUS_BADGE[line.status]}`} data-testid="budget-head-status">{STATUS_TEXT[line.status]}</span>
        <span className={`fm-badge ${line.stale ? 'fm-badge-warn' : line.source === 'measured' ? 'fm-badge-ok' : 'fm-badge-muted'}`} data-testid="budget-head-source">{src}</span>
        {line.limit != null && line.unit === 'bytes' ? <span className="fm-budget-note" style={{ padding: 0 }}>limit</span> : null}
        {line.limit != null && line.unit === 'bytes' ? <ConfidenceBadge level={line.limitConfidence} evidence={line.limitEvidence} /> : null}
        {RAM_CATEGORIES.includes(line.category) ? (
          <span className="fm-budget-note" style={{ padding: 0 }} data-testid="budget-ram-total">
            RAM total {formatBytes(ram.used)}{ram.limit != null ? ` / ${formatBytes(ram.limit)}` : ''}{ram.includesUnknown ? ' + unknown heap / stack' : ''}
          </span>
        ) : null}
        <span className="fm-budget-head-meta">computed in {report.computeMs.toFixed(1)} ms</span>
        {onClose ? <button type="button" className="fm-btn fm-btn-ghost fm-btn-icon fm-btn-sm" title="Close (Esc)" aria-label="Close breakdown" data-testid="budget-drawer-close" onClick={onClose}><X size={13} /></button> : null}
      </div>
      <div className="fm-budget-scroll" role="table" aria-label={`${line.label} breakdown`}>
        {report.verdict.blockers.map((b) => <div key={b} className="fm-budget-blocker" data-testid="budget-blocker">Blocks deployment: {b}</div>)}
        {report.verdict.warnings.map((w) => <div key={w} className="fm-budget-warning">{w}</div>)}
        {line.notes.map((n) => <div key={n} className="fm-budget-note">{n}</div>)}
        {groups.length === 0 ? (
          <div className="fm-budget-note" data-testid="budget-empty">{line.used == null ? 'Not measured yet — nothing to break down.' : 'Nothing in this category.'}</div>
        ) : (
          <div className="fm-budget-cols" role="row"><span>Item</span><span className="num">{line.itemUnit === 'ops' ? 'Load' : 'Size'}</span><span className="num">Share</span><span>Evidence</span></div>
        )}
        {groups.map(({ g, items }) => (
          <div key={g} data-budget-group-section={g}>
            {groups.length > 1 || g !== 'design' ? <div className="fm-budget-group">{GROUP_TITLES[g]}</div> : null}
            {items.map((i) => <Row key={i.id} item={i} line={line} depth={0} share={shareBase(line, g, items)} />)}
          </div>
        ))}
        {report.suggestions.length > 0 ? <div className="fm-budget-group" data-testid="budget-suggestions">Suggestions — nothing is changed automatically</div> : null}
        {report.suggestions.map((s) => (
          <button
            key={s.title} type="button" className={`fm-budget-suggestion${s.entity ? ' is-clickable' : ''}`} data-budget-suggestion={s.category} title={s.entity ? 'Select it in the editor (nothing is changed)' : 'A suggestion only: nothing is changed automatically'}
            onClick={s.entity ? () => selectBudgetEntity(s.entity) : undefined}
          >
            <strong>{s.title}</strong> <span>— {s.detail}{s.saving ? ` (saves about ${formatBytes(s.saving)})` : ''}</span>
          </button>
        ))}
        {report.errors.map((e) => <div key={e.where} className="fm-budget-warning" data-testid="budget-not-estimated">Not estimated — {e.where}: {e.message}</div>)}
      </div>
    </div>
  );
}

/** Dock panel "Budget": the breakdown of the category chosen in the bar (or in its own selector). */
export function BudgetPanel() {
  const visible = usePanelVisible();
  useEffect(() => {
    // while the dock panel is the visible tab it is the breakdown; the drawer would only repeat it
    useBudgetUi.setState(visible ? { panelVisible: true, drawerOpen: false } : { panelVisible: false });
    return () => useBudgetUi.setState({ panelVisible: false });
  }, [visible]);
  return <BreakdownView />;
}

function Drawer() {
  const shown = useBudgetUi((s) => s.drawerOpen && !s.panelVisible && !!s.report);
  if (!shown) return null;
  return (
    <div className="fm-budget-drawer" data-testid="budget-drawer">
      <BreakdownView onClose={() => useBudgetUi.setState({ drawerOpen: false })} />
    </div>
  );
}

/** Persistent bottom bar (registered with registerResourceBar), with the breakdown drawer above it. */
export function ResourceBar() {
  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (e.key === 'Escape' && useBudgetUi.getState().drawerOpen) { e.stopPropagation(); useBudgetUi.setState({ drawerOpen: false }); }
  };
  return (
    <div className="fm-budget-root" onKeyDown={onKeyDown}>
      <BudgetDriver />
      <Drawer />
      <Bar />
    </div>
  );
}

/** Register the resource bar and the Budget dock panel with the shell. */
export function registerBudgetUi(): void {
  registerResourceBar(ResourceBar);
  registerPanels([{ id: 'budget.breakdown', title: 'Budget', component: BudgetPanel, location: 'bottom', workspaces: ['deployment', 'testing', 'instruments', 'screens', 'dsp', 'motion'], order: 60 }]);
}

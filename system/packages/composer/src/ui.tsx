/**
 * @fm1box/composer/ui — the Composer board (deployment workspace, centre) and the Firmware Workbench tab "Compose".
 *
 * Favourites shelf → element browser of one analysed firmware (kind filter, search, licence + portability badges,
 * widget screens) → drag an element onto the composition board → conflicts with one-click resolutions, licence
 * summary, budget impact → "Generate adapters" and "Build & test" with the verification results.
 * Everything goes through composer.* tools; firmware text is shown as text nodes only.
 */
import { useEffect, useMemo, useState, type DragEvent, type ReactNode } from 'react';
import { Blocks, Copy, FlaskConical, Hammer, Layers, Plus, RefreshCw, Search, Star, Trash2, Wand2 } from 'lucide-react';
import {
  Badge, Button, EmptyState, ProgressBar, Select, TextInput, callTool, cx, registerPanels, registerWorkbenchTab, toast, useProject, useTool,
  type BadgeTone,
} from '@fm1box/editor/ui';
import { readComposition, type CompositionElement, type Conflict } from './model.ts';
import { inspectStarterProject } from './starters';
import { SourceWorkspace } from './SourceWorkspace';
import { FirmwareSystemMap } from './SystemMap';

/** Stylesheet of the composer panels (injected once by the shell). */
export const composerCss = `
.cmp-root { display: grid; grid-template-columns: minmax(170px, 210px) minmax(260px, 1fr) minmax(300px, 1.2fr); height: 100%; min-height: 0; background: var(--fm-panel); }
.cmp-col { display: flex; flex-direction: column; min-height: 0; border-right: 1px solid var(--fm-border); }
.cmp-col:last-child { border-right: 0; }
.cmp-head { display: flex; align-items: center; gap: var(--fm-space-2); padding: var(--fm-space-2); border-bottom: 1px solid var(--fm-border); font-weight: 600; flex-wrap: wrap; }
.cmp-head .cmp-grow { flex: 1 1 auto; }
.cmp-scroll { flex: 1 1 0; min-height: 0; overflow: auto; padding: var(--fm-space-2); }
.cmp-fw { display: flex; align-items: center; gap: var(--fm-space-1); width: 100%; text-align: left; padding: 4px 6px; border-radius: var(--fm-radius); border: 1px solid transparent; background: none; color: inherit; cursor: pointer; }
.cmp-fw:hover { background: var(--fm-panel-2); }
.cmp-fw.is-active { border-color: var(--fm-accent, #4b8bff); background: var(--fm-selection, rgba(80,140,255,.15)); }
.cmp-fw small { color: var(--fm-muted); display: block; }
.cmp-el { border: 1px solid var(--fm-border); border-radius: var(--fm-radius); padding: 6px 8px; margin-bottom: 6px; cursor: grab; background: var(--fm-bg); }
.cmp-el.is-selected { outline: 2px solid var(--fm-accent, #4b8bff); }
.cmp-el-title { display: flex; gap: var(--fm-space-1); align-items: center; flex-wrap: wrap; font-weight: 600; }
.cmp-el-why { font-size: var(--fm-font-size-sm); color: var(--fm-muted); margin-top: 2px; }
.cmp-drop { border: 2px dashed var(--fm-border); border-radius: var(--fm-radius); padding: var(--fm-space-2); min-height: 90px; margin-bottom: var(--fm-space-2); }
.cmp-drop.is-over { border-color: var(--fm-accent, #4b8bff); background: var(--fm-selection, rgba(80,140,255,.12)); }
.cmp-card { border: 1px solid var(--fm-border); border-radius: var(--fm-radius); padding: 6px 8px; margin-bottom: 6px; background: var(--fm-bg); }
.cmp-card-actions { display: flex; gap: 4px; flex-wrap: wrap; margin-top: 4px; }
.cmp-section { margin: var(--fm-space-2) 0; }
.cmp-section h4 { margin: 0 0 4px; font-size: var(--fm-font-size-sm); text-transform: uppercase; letter-spacing: .04em; color: var(--fm-muted); }
.cmp-conflict { border-left: 3px solid var(--fm-border); padding: 4px 8px; margin-bottom: 6px; }
.cmp-conflict[data-severity="blocking"] { border-color: var(--fm-danger, #e5484d); }
.cmp-conflict[data-severity="warning"] { border-color: var(--fm-warn, #f5a524); }
.cmp-conflict-actions { display: flex; gap: 4px; flex-wrap: wrap; margin-top: 4px; }
.cmp-bar { height: 8px; border-radius: 4px; background: var(--fm-panel-2); overflow: hidden; }
.cmp-bar > span { display: block; height: 100%; background: var(--fm-accent, #4b8bff); }
.cmp-kv { display: grid; grid-template-columns: max-content 1fr; gap: 2px var(--fm-space-2); font-size: var(--fm-font-size-sm); }
.cmp-results { width: 100%; border-collapse: collapse; font-size: var(--fm-font-size-sm); }
.cmp-results td, .cmp-results th { text-align: left; padding: 2px 4px; border-bottom: 1px solid var(--fm-border); vertical-align: top; }
.cmp-plan pre { white-space: pre-wrap; font-family: var(--fm-mono); font-size: 12px; margin: 0; }
.cmp-muted { color: var(--fm-muted); }
`;

// ---------------------------------------------------------------------------------------------
// Shapes returned by the tools
// ---------------------------------------------------------------------------------------------

interface AnalysisRow { key: string; firmwareId: string; name: string; version: string; world: string; hasSource: boolean; hasBinary: boolean; capabilityClass: string }
interface ElementRow { id: string; kind: string; name: string; confidence: string; where: string | null; role: string; licence: string | null; verdict: string | null; reason: string | null; widget: { elements: number; convertible: number } | null }
interface ElementsResult { key: string; firmware: { id: string; name: string; version: string; licence: string | null; world: string; hasSource: boolean }; total: number; items: ElementRow[] }
interface AnalyzeResult { conflicts: Conflict[]; blocking: number; licences: { result: string; conflicts: string[] }; budget: { codeBytes: number; ramBytes: number; flashDataBytes: number; sectionBytes: Record<string, number>; appFlashUsePct: number | null; ramUsePct: number | null; limits: { appFlashBytes: number | null; ramBytes: number | null }; platform: { appBytes: number; evidence: string } }; controls: Array<{ controlId: string; event: string; element: string; action: string }>; freeControls: string[]; mode: string; notes: string[] }
interface VerifyResult { summary: { total: number; pass: number; fail: number; blocked: number }; checks: Array<{ id: string; status: string; what: string; reason?: string; measured: Record<string, unknown> }>; recordPath: string | null; twin: string }

/** Drag payload of an element (dataTransfer type). */
export const DRAG_TYPE = 'application/x-fm1box-composer-element';

/** Badge tone of a portability verdict. */
export function verdictTone(v: string | null | undefined): BadgeTone {
  return v === 'portable' ? 'ok' : v === 'adaptable' ? 'accent' : v === 'reimplement' ? 'warn' : v === 'blocked' ? 'danger' : 'muted';
}
/** One-line meaning of a verdict, for tooltips. */
export function verdictTitle(v: string | null | undefined): string {
  switch (v) {
    case 'portable': return 'Portable: everything it uses is inside its copied closure or on the fBox target (still needs composer.verify to be called working).';
    case 'adaptable': return 'Adaptable: reusable, but needs adapters for its host (generated where the adapter library has them).';
    case 'reimplement': return 'Reimplement: cannot be reused legitimately or technically; an fBox-native replacement is proposed.';
    case 'blocked': return 'Blocked: neither reuse nor reimplementation is possible here; see the reasons.';
    default: return 'Verdict not computed yet.';
  }
}

const brief = (v: unknown): string => {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : v.toFixed(4);
  if (typeof v === 'string') return v;
  return JSON.stringify(v).slice(0, 160);
};

// ---------------------------------------------------------------------------------------------
// Presentational pieces
// ---------------------------------------------------------------------------------------------

/** One extractable element: name, kind, licence and verdict badges; draggable onto the board. */
export function ElementCard({ el, firmwareKey, selected, onSelect, onAdd }: { el: ElementRow; firmwareKey: string; selected?: boolean; onSelect?: () => void; onAdd?: () => void }) {
  const onDragStart = (e: DragEvent<HTMLDivElement>): void => {
    e.dataTransfer.setData(DRAG_TYPE, JSON.stringify({ key: firmwareKey, entityId: el.id, name: el.name }));
    e.dataTransfer.setData('text/plain', `${el.name} (${el.id})`);
    e.dataTransfer.effectAllowed = 'copy';
  };
  return (
    <div className={cx('cmp-el', selected && 'is-selected')} draggable onDragStart={onDragStart} onClick={onSelect} data-testid="composer-element" data-id={el.id} data-verdict={el.verdict ?? ''} title={`Drag onto the composition board, or click to see its extraction plan. ${el.where ?? ''}`}>
      <div className="cmp-el-title">
        <span>{el.name}</span>
        <Badge tone="muted" title="Element kind (anatomy entity kind or widget screen)">{el.kind}</Badge>
        <Badge tone={verdictTone(el.verdict)} title={verdictTitle(el.verdict)}>{el.verdict ?? '…'}</Badge>
        <Badge tone="default" title="Licence(s) the copied files carry">{el.licence ?? 'no licence'}</Badge>
        {onAdd ? <Button icon={<Plus size={12} />} variant="ghost" onClick={(e) => { e.stopPropagation(); onAdd(); }} title="Add this element to the composition (composer.add)" data-testid="composer-add">Add</Button> : null}
      </div>
      {el.reason ? <div className="cmp-el-why">{el.reason}</div> : null}
      {el.widget ? <div className="cmp-el-why">Widget study: {el.widget.convertible} of {el.widget.elements} element(s) map to canvas widgets</div> : null}
    </div>
  );
}

/** A conflict with its one-click resolutions. */
export function ConflictRow({ c, onResolve }: { c: Conflict; onResolve: (action: string, value?: string | number) => void }) {
  return (
    <div className="cmp-conflict" data-severity={c.severity} data-testid="composer-conflict" data-id={c.id}>
      <div><Badge tone={c.severity === 'blocking' ? 'danger' : c.severity === 'warning' ? 'warn' : 'muted'} title="How serious the finding is">{c.severity}</Badge> {c.message}</div>
      {c.resolved ? <div className="cmp-muted">Resolution in effect: {c.resolved.action}{c.resolved.value !== undefined ? ` (${c.resolved.value})` : ''} — {c.resolved.by === 'user' ? 'chosen' : 'automatic default'}</div> : null}
      <div className="cmp-conflict-actions">
        {c.resolutions.map((r, i) => <Button key={i} variant="ghost" onClick={() => onResolve(r.action, r.value)} title={`Apply: ${r.label} (composer.resolve)`} data-testid="composer-resolve" data-action={r.action}>{r.label}</Button>)}
      </div>
    </div>
  );
}

/** Budget impact bars (estimates are inferred until a build measures them). */
export function BudgetView({ b }: { b: AnalyzeResult['budget'] }) {
  const bar = (pct: number | null, label: string): ReactNode => (
    <div title={`${label}: ${pct === null ? 'unknown (the hardware profile does not establish the limit)' : `${pct}% of the limit`}`}>
      <div className="cmp-kv"><span>{label}</span><span>{pct === null ? 'unknown' : `${pct}%`}</span></div>
      <div className="cmp-bar"><span style={{ width: `${Math.min(100, pct ?? 0)}%` }} /></div>
    </div>
  );
  return (
    <div data-testid="composer-budget">
      {bar(b.appFlashUsePct, `App flash (est. ${b.codeBytes + b.flashDataBytes + b.platform.appBytes} B of ${b.limits.appFlashBytes ?? '?'} B)`)}
      {bar(b.ramUsePct, `RAM (est. ${b.ramBytes + Object.values(b.sectionBytes).reduce((a, x) => a + x, 0)} B of ${b.limits.ramBytes ?? '?'} B)`)}
      <div className="cmp-muted" title={b.platform.evidence}>Estimates from source (inferred); a build measures them. Platform: {b.platform.appBytes} B.</div>
    </div>
  );
}

/** The original firmware package a source element is regression-tested against (Enter saves). */
export function OriginalField({ element, onSave }: { element: CompositionElement; onSave: (path: string) => void }) {
  return (
    <div className="cmp-original" style={{ display: 'flex', gap: 4, alignItems: 'center', marginTop: 4 }}>
      <span className="cmp-muted">Original:</span>
      <TextInput value={String(element.options.originalPackage ?? '')} onCommit={(d) => onSave(d.trim())} placeholder="path of the original .fwsc (regression)" aria-label={`Original package of ${element.name}`} title="The .fwsc of the original firmware this element is compared with in the emulator (Enter to save; empty = the analysed package, if any)" data-testid="composer-original" />
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// The board
// ---------------------------------------------------------------------------------------------

/** Composer board: favourites, element browser, composition with conflicts, licences, budget and verification. */
export function ComposerPanel() {
  const project = useProject();
  const [sourceMode,setSourceMode] = useState(true);
  const sourceStarter = project?.settings.starter as {kind?:string;analysisKey?:string;analysisStale?:boolean} | undefined;
  const comp = useMemo(() => (project ? readComposition(project.settings).composition : null), [project]);
  const analyses = useTool<{ analyses: AnalysisRow[] }>(project ? 'composer.analyses' : null, {}, [project?.id]);
  const [fwKey, setFwKey] = useState<string | null>(null);
  const [kind, setKind] = useState('');
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [together, setTogether] = useState<string[]>([]);
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [verify, setVerify] = useState<VerifyResult | null>(null);
  const [gen, setGen] = useState<{ files: string[]; problems: string[]; notes: string[] } | null>(null);
  const elementRequest = useTool<ElementsResult>(fwKey ? 'composer.elements' : null, { key: fwKey, kind: kind || undefined, query: query || undefined, limit: 40 }, [fwKey, kind, query]);
  const elements = {...elementRequest, data: elementRequest.data?.key === fwKey ? elementRequest.data : undefined};
  const plan = useTool<Record<string, any>>(fwKey && selected ? 'composer.plan' : null, { key: fwKey, entityId: selected }, [fwKey, selected]);
  const analysis = useTool<AnalyzeResult>(project && comp?.elements.length ? 'composer.analyze' : null, {}, [project?.id, JSON.stringify(comp?.elements.map((e) => [e.id, e.prefix, e.mode])), comp?.resolutions.length, project?.controlMap.length]);
  const library = useTool<{ items: Array<{ id: string; name: string; packages?: Array<{ version: string; present: boolean }> }> }>(project ? 'hub.library' : null, {}, [project?.id]);
  const list = analyses.data?.analyses ?? [];
  const favs = list.filter((a) => comp?.favourites.includes(a.firmwareId));
  const notAnalysed = (library.data?.items ?? []).filter((i) => !list.some((a) => a.firmwareId === i.id));
  useEffect(() => { if (!fwKey && list.length && sourceStarter?.kind !== 'source') setFwKey((favs[0] ?? list.find((a) => a.hasSource) ?? list[0])!.key); }, [list.length]);
  useEffect(()=>{setSourceMode(true);setFwKey(null);setSelected(null);},[project?.id]);
  useEffect(()=>{if(sourceStarter?.analysisKey)setFwKey(sourceStarter.analysisKey);},[sourceStarter?.analysisKey]);

  if (!project) return <EmptyState icon={<Blocks size={20} />} title="No project open">Open or create a project to compose firmware from analysed firmwares.</EmptyState>;
  if(sourceStarter?.kind==='source' && sourceMode) return <SourceWorkspace key={project.id} onDissect={()=>{setSourceMode(false);analyses.reload();}}/>;

  const run = async (label: string, f: () => Promise<void>): Promise<void> => {
    setBusy(label);
    try { await f(); } catch (e) { toast(`${label} failed`, { kind: 'error', detail: (e as Error).message }); } finally { setBusy(null); }
  };
  const add = (key: string, entityId: string, extraSeeds: string[] = []): Promise<void> => run('Add element', async () => {
    const r = await callTool<{ element: CompositionElement; verdict: string }>('composer.add', { key, entityId, extraSeeds });
    toast(`Added ${r.element.name}: ${r.verdict}`, { kind: r.verdict === 'blocked' ? 'warn' : 'ok' });
  });
  const selectedRow = elements.data?.items.find((x) => x.id === selected) ?? null;
  const siblings = selectedRow && (selectedRow.kind === 'screen' || selectedRow.kind === 'widget') ? (elements.data?.items ?? []).filter((x) => x.id !== selected && x.kind === selectedRow.kind && x.where?.split(':')[0] === selectedRow.where?.split(':')[0]) : [];
  const onDrop = (e: DragEvent<HTMLDivElement>): void => {
    e.preventDefault();
    setOver(false);
    const raw = e.dataTransfer.getData(DRAG_TYPE);
    if (!raw) return;
    const p = JSON.parse(raw) as { key: string; entityId: string };
    void add(p.key, p.entityId);
  };
  const favourite = (firmwareId: string, on: boolean): void => { void run('Favourite', async () => { await callTool('composer.favourite', { firmwareId, on }); }); };

  return (
    <div className="cmp-root" data-testid="composer-board">
      {/* ---- favourites + analysed firmware ---- */}
      <div className="cmp-col" data-testid="composer-favourites">
        <div className="cmp-head"><Star size={14} /> Firmwares <span className="cmp-grow" /><Button variant="ghost" icon={<RefreshCw size={12} />} onClick={() => analyses.reload()} title="Reload the analysed firmware list (composer.analyses)" aria-label="Reload firmware list" /></div>
        <div className="cmp-scroll">
          {sourceStarter?.kind==='source' ? <><Button onClick={()=>setSourceMode(true)}>Edit original source</Button>{sourceStarter.analysisStale?<p className="cmp-muted">Source needs analysis. Open the source editor and choose Analyse &amp; dissect.</p>:null}</> : null}
          {project.settings.starter && sourceStarter?.kind!=='source' ? <section className="cmp-section" data-testid="starter-inspection">
            <h4>Starter anatomy</h4>
            <p className="cmp-muted">Editable fBox-native design. Inspect its widgets, bindings, DSP and provenance below; edit in Screens or DSP. Analyse the original firmware in Anatomy to compare or compose its source elements.</p>
            <details><summary title="Show the current design, including your edits">Inspect starter contents</summary><pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontSize: 10 }}>{JSON.stringify(inspectStarterProject(project), null, 2)}</pre></details>
          </section> : null}
          {analyses.loading && !list.length ? <ProgressBar value={null} label="Loading analyses…" /> : null}
          {!list.length && !analyses.loading ? <EmptyState title="Nothing analysed">Analyse a firmware in the Anatomy workspace first.</EmptyState> : null}
          {[...favs, ...list.filter((a) => !favs.includes(a))].map((a) => (
            <div key={a.key} style={{ display: 'flex', alignItems: 'center' }}>
              <button className={cx('cmp-fw', fwKey === a.key && 'is-active')} onClick={() => { setFwKey(a.key); setSelected(null); }} data-testid="composer-fw" data-key={a.key} data-firmware={a.firmwareId} title={`Browse the elements of ${a.name} ${a.version} (${a.capabilityClass}, ${a.world})`}>
                <span>{a.name}<small>{a.version} · {a.hasSource ? 'source' : 'binary only'}</small></span>
              </button>
              <Button variant="ghost" icon={<Star size={12} fill={comp?.favourites.includes(a.firmwareId) ? 'currentColor' : 'none'} />} onClick={() => favourite(a.firmwareId, !comp?.favourites.includes(a.firmwareId))} title={comp?.favourites.includes(a.firmwareId) ? 'Remove from favourites' : 'Add to favourites'} aria-label="Toggle favourite" />
            </div>
          ))}
          {notAnalysed.length ? (
            <div className="cmp-section" data-testid="composer-library">
              <h4>Hub library, not analysed</h4>
              {notAnalysed.map((i) => (
                <div key={i.id} style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                  <span className="cmp-grow" title={i.id}>{i.name}</span>
                  <Button variant="ghost" icon={<RefreshCw size={12} />} disabled={!!busy} onClick={() => void run('Analyse', async () => { await callTool('anatomy.analyze', { firmwareId: i.id }); analyses.reload(); })} title={`Analyse ${i.name} so its elements can be composed (anatomy.analyze)`} data-testid="composer-analyse">Analyse</Button>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      </div>

      {/* ---- element browser ---- */}
      <div className="cmp-col" data-testid="composer-elements">
        <div className="cmp-head">
          <Layers size={14} /> {elements.data ? `${elements.data.firmware.name} ${elements.data.firmware.version}` : 'Elements'}
          {elements.data ? <Badge tone="default" title="Licence of the firmware">{elements.data.firmware.licence ?? 'no licence'}</Badge> : null}
          <span className="cmp-grow" />
          <Select value={kind} onChange={setKind} aria-label="Element kind" title="Show only one kind of element" options={[{ value: '', label: 'All kinds' }, ...['instrument', 'dsp', 'effect', 'sequencer', 'midi', 'screen', 'transition', 'input', 'widget'].map((k) => ({ value: k, label: k }))]} />
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><Search size={12} /><TextInput value={query} onChange={setQuery} placeholder="Search" aria-label="Search elements" title="Filter elements by name, id or file" /></span>
        </div>
        <div className="cmp-scroll">
          {elements.loading ? <ProgressBar value={null} label="Planning elements (closure, licences, verdicts)…" /> : null}
          {elements.error ? <div className="cmp-muted">{elements.error.message}</div> : null}
          {(elements.data?.items ?? []).map((el) => <ElementCard key={el.id} el={el} firmwareKey={elements.data!.key} selected={selected === el.id} onSelect={() => { setSelected(el.id); setTogether([]); }} onAdd={() => void add(elements.data!.key, el.id)} />)}
          {selected && plan.data ? (
            <div className="cmp-plan cmp-section" data-testid="composer-plan">
              <h4>Extraction plan</h4>
              <div className="cmp-kv">
                <span>Verdict</span><span><Badge tone={verdictTone(plan.data.verdict)} title={verdictTitle(plan.data.verdict)}>{plan.data.verdict}</Badge></span>
                <span>Closure</span><span>{plan.data.closure.definitions} definitions ({plan.data.closure.functions} functions) in {plan.data.files.length} file(s)</span>
                <span>Host needs</span><span>{plan.data.requires.hostTotal} name(s): {plan.data.requires.host.slice(0, 8).map((r: any) => `${r.symbol} (${r.category}${r.adapter ? '' : ', manual'})`).join(', ')}</span>
                <span>Licences</span><span>{plan.data.licences.pulledIn.map((p: any) => `${p.licence} (${p.files.length})`).join(', ') || 'none'} → {plan.data.licences.resultIfAdded}</span>
                <span>Budget</span><span>~{plan.data.budget.codeBytes} B code, {plan.data.budget.flashDataBytes} B tables, {plan.data.budget.ramBytes} B RAM (inferred)</span>
              </div>
              <ul>{plan.data.reasons.map((r: string, i: number) => <li key={i}>{r}</li>)}</ul>
              {plan.data.reimplementation ? <div className="cmp-muted">Alternative: {plan.data.reimplementation.why}</div> : null}
              {siblings.length ? (
                <div className="cmp-section" data-testid="composer-together">
                  <h4>Extract together (one page)</h4>
                  {siblings.map((s) => (
                    <label key={s.id} style={{ display: 'block' }} title={`Also extract ${s.name} (${s.where ?? ''}) into the same element`}>
                      <input type="checkbox" checked={together.includes(s.name)} onChange={(ev) => setTogether((t) => (ev.target.checked ? [...t, s.name] : t.filter((x) => x !== s.name)))} data-testid="composer-together-item" data-name={s.name} title={`Also extract ${s.name}`} /> {s.name}
                    </label>
                  ))}
                  <Button icon={<Plus size={12} />} variant="primary" disabled={!!busy} onClick={() => void add(elements.data!.key, selected!, together).then(() => setTogether([]))} title="Add the selected routine and the ticked ones as one element (composer.add with extraSeeds)" data-testid="composer-add-together">Add together ({together.length + 1})</Button>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>

      {/* ---- composition board ---- */}
      <div className="cmp-col">
        <div className="cmp-head">
          <Blocks size={14} /> Composition ({comp?.elements.length ?? 0})
          <span className="cmp-grow" />
          <Button icon={<Wand2 size={13} />} disabled={!!busy || !comp?.elements.length} onClick={() => void run('Generate adapters', async () => { const r = await callTool<{ files: string[]; problems: string[]; notes: string[] }>('composer.generateAdapters', {}); setGen(r); toast(`Generated ${r.files.length} file(s)${r.problems.length ? `, ${r.problems.length} problem(s)` : ''}`, { kind: r.problems.length ? 'warn' : 'ok' }); })} title="Write the adapters, the composer host and the byte-identical copies into the project (composer.generateAdapters)" data-testid="composer-generate">Generate adapters</Button>
          <Button icon={<FlaskConical size={13} />} variant="primary" disabled={!!busy || !comp?.elements.length} onClick={() => void run('Build & test', async () => { await callTool('composer.generateAdapters', {}); const r = await callTool<VerifyResult>('composer.verify', { record: true }); setVerify(r); toast(`Verification: ${r.summary.pass} pass, ${r.summary.fail} fail, ${r.summary.blocked} blocked`, { kind: r.summary.fail ? 'error' : r.summary.blocked ? 'warn' : 'ok' }); })} title="Generate, build with the SDK, run the component, integration and regression checks in the emulator and record them as project tests (composer.verify)" data-testid="composer-verify">Build &amp; test</Button>
        </div>
        <div className="cmp-scroll">
          {busy ? <ProgressBar value={null} label={`${busy}…`} /> : null}
          <div className={cx('cmp-drop', over && 'is-over')} data-testid="composer-dropzone" onDragOver={(e) => { if (e.dataTransfer.types.includes(DRAG_TYPE)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; setOver(true); } }} onDragLeave={() => setOver(false)} onDrop={onDrop} title="Drop elements here to add them to the composition">
            {!comp?.elements.length ? <div className="cmp-muted">Drag elements here from the browser.</div> : null}
            {comp?.elements.map((e) => (
              <div key={e.id} className="cmp-card" data-testid="composer-card" data-id={e.id} data-mode={e.mode}>
                <div className="cmp-el-title"><span>{e.name}</span><Badge tone="muted" title="Role in the composition">{e.role}</Badge><Badge tone={verdictTone(e.verdict)} title={verdictTitle(e.verdict)}>{e.verdict}</Badge><Badge tone="default" title="Licence of the copied files">{e.licence ?? 'no licence'}</Badge><Badge tone={e.mode === 'reimplement' ? 'warn' : 'accent'} title="How it enters the project: copied source behind an adapter, canvas widgets, or a native reimplementation">{e.mode}</Badge></div>
                <div className="cmp-el-why">{e.firmwareName} {e.version} · prefix {e.prefix}_ · {e.entityId}</div>
                {e.mode === 'source' && ['instrument', 'dsp', 'effect', 'screen', 'widget'].includes(e.role) ? (
                  <OriginalField element={e} onSave={(path) => run('Set original', async () => { await callTool('composer.setOptions', { elementId: e.id, options: { originalPackage: path || null } }); toast(path ? `Regression original of ${e.name}: ${path}` : `No regression original for ${e.name}`, { kind: 'ok' }); })} />
                ) : null}
                <div className="cmp-card-actions">
                  <Button variant="ghost" icon={<Copy size={12} />} onClick={() => void run('Copy to project', async () => { await callTool('composer.copyToProject', { elementIds: [e.id] }); toast(`${e.name} copied into the project with provenance`, { kind: 'ok' }); })} title="Copy it into the project: instrument / canvas component / control map, with provenance and licence (composer.copyToProject)" data-testid="composer-copy">Copy to project</Button>
                  <Button variant="ghost" icon={<Hammer size={12} />} onClick={() => void run('Reimplement', async () => { const r = await callTool<{ kind: string }>('composer.reimplement', { elementId: e.id }); toast(`Native ${r.kind} created`, { kind: 'ok' }); })} title="Create an fBox-native replacement instead of copying code (composer.reimplement)" data-testid="composer-reimplement">Reimplement</Button>
                  <Button variant="ghost" icon={<Trash2 size={12} />} onClick={() => void run('Remove', async () => { await callTool('composer.remove', { elementId: e.id }); })} title="Remove it from the composition (composer.remove)" aria-label={`Remove ${e.name}`} data-testid="composer-remove" />
                </div>
              </div>
            ))}
          </div>
          {analysis.data ? (
            <>
              <div className="cmp-section" data-testid="composer-conflicts" data-blocking={analysis.data.blocking}>
                <h4>Conflicts ({analysis.data.conflicts.length}, {analysis.data.blocking} blocking)</h4>
                {!analysis.data.conflicts.length ? <div className="cmp-muted">No conflicts.</div> : null}
                {analysis.data.conflicts.map((c) => <ConflictRow key={c.id} c={c} onResolve={(action, value) => void run('Resolve', async () => { await callTool('composer.resolve', { conflictId: c.id, action, value }); analysis.reload(); })} />)}
              </div>
              <div className="cmp-section" data-testid="composer-licences">
                <h4>Licences</h4>
                <div title={analysis.data.licences.conflicts.join(' ') || 'No licence conflict'}>{analysis.data.licences.result}</div>
              </div>
              <div className="cmp-section">
                <h4>Budget impact</h4>
                <BudgetView b={analysis.data.budget} />
              </div>
              <div className="cmp-section" data-testid="composer-controls">
                <h4>Control assignments ({analysis.data.controls.length})</h4>
                <table className="cmp-results"><tbody>{analysis.data.controls.slice(0, 20).map((r, i) => <tr key={i}><td>{r.controlId}</td><td>{r.event}</td><td>{r.element}</td><td>{r.action}</td></tr>)}</tbody></table>
                <div className="cmp-muted" title="Controls nobody uses yet (not counting the 27 keys, which play notes)">Free: {analysis.data.freeControls.join(', ') || 'none'}</div>
              </div>
            </>
          ) : analysis.loading ? <ProgressBar value={null} label="Analysing the composition…" /> : null}
          {gen ? <div className="cmp-section" data-testid="composer-generated"><h4>Generated ({gen.files.length} files)</h4>{gen.problems.map((p, i) => <div key={i} className="cmp-muted">⚠ {p}</div>)}{gen.notes.map((p, i) => <div key={i} className="cmp-muted">{p}</div>)}</div> : null}
          {verify ? (
            <div className="cmp-section" data-testid="composer-results" data-pass={verify.summary.pass} data-fail={verify.summary.fail} data-blocked={verify.summary.blocked}>
              <h4>Build &amp; test: {verify.summary.pass} pass · {verify.summary.fail} fail · {verify.summary.blocked} blocked</h4>
              <table className="cmp-results"><thead><tr><th>Check</th><th>Status</th><th>Numbers / reason</th></tr></thead><tbody>
                {verify.checks.map((c) => <tr key={c.id} data-check={c.id} data-status={c.status} title={c.what}><td>{c.id}</td><td><Badge tone={c.status === 'PASS' ? 'ok' : c.status === 'FAIL' ? 'danger' : 'warn'} title={c.what}>{c.status}</Badge></td><td>{c.reason ?? Object.entries(c.measured).slice(0, 4).map(([k, v]) => `${k}=${brief(v)}`).join(' ')}</td></tr>)}
              </tbody></table>
              {verify.recordPath ? <div className="cmp-muted">Recorded in {verify.recordPath}; every check is a project test (tests.run re-runs them).</div> : null}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Firmware Workbench tab
// ---------------------------------------------------------------------------------------------

/** Workbench tab "Compose": the firmware's extractable elements with "Add to composition". */
export function ComposeTab({ firmwareId }: { firmwareId: string }) {
  const project = useProject();
  const r = useTool<ElementsResult>(project ? 'composer.elements' : null, { firmwareId, limit: 60 }, [firmwareId, project?.id]);
  const [added, setAdded] = useState<string[]>([]);
  if (!project) return <EmptyState title="No project open">Open a project to compose with this firmware.</EmptyState>;
  if (r.loading) return <ProgressBar value={null} label="Planning the firmware's elements…" />;
  if (r.error) return <EmptyState title="Not available for composing">{r.error.message}{r.error.hint ? ` ${r.error.hint}` : ''}</EmptyState>;
  const data = r.data!;
  return (
    <div data-testid="composer-tab">
      <div className="cmp-head">{data.firmware.name} {data.firmware.version} <Badge tone="default" title="Licence of the firmware">{data.firmware.licence ?? 'no licence'}</Badge> <span className="cmp-muted">{data.total} element(s)</span></div>
      <div className="cmp-scroll">
        {data.items.map((el) => <ElementCard key={el.id} el={el} firmwareKey={data.key} onAdd={added.includes(el.id) ? undefined : () => void callTool('composer.add', { key: data.key, entityId: el.id }).then(() => { setAdded((a) => [...a, el.id]); toast(`Added ${el.name} to the composition`, { kind: 'ok' }); }, (e: Error) => toast('Add failed', { kind: 'error', detail: e.message }))} />)}
      </div>
    </div>
  );
}

/** Register the composer board (deployment workspace, centre) and the Firmware Workbench tab "Compose". */
export function registerComposerUi(): void {
  registerPanels([{id:'composer.system',title:'Firmware map',component:FirmwareSystemMap,location:'center',workspaces:'*',order:80}]);
  registerPanels([{ id: 'composer.board', title: 'Composer', component: ComposerPanel, location: 'center', workspaces: ['deployment'], order: 10 }]);
  registerWorkbenchTab({ id: 'composer.extract', title: 'Compose', order: 60, component: ComposeTab, appliesTo: (fw) => fw.kind !== 'link-only' });
}

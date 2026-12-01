/**
 * @fm1box/anatomy/ui — the Anatomy explorer panel (anatomy workspace, centre) and the Firmware Workbench tabs
 * "Anatomy" and "Compare".
 *
 * Everything comes from anatomy.* tools; the renderer never reads analysis files. Firmware text (source lines,
 * strings, entity summaries) is untrusted and is rendered as text nodes only. Every entity, element and card shows
 * its confidence; widget copies are editable canvas widgets, never bitmaps.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Binary, Boxes, Copy, FileCode, GitCompare, LayoutGrid, Microscope, RefreshCw, Search, Table2 } from 'lucide-react';
import {
  Badge, Button, Checkbox, ConfidenceBadge, EmptyState, ProgressBar, Select, SplitPane, Tabs, TextInput, Tree, callTool, cx, invokeTool, registerPanels, registerWorkbenchTab, toast, useTool,
  type ConfidenceLevel, type TreeNode,
} from '@fm1box/editor/ui';
import { CAPABILITY_IDS, CAPABILITY_LABEL, ENTITY_KINDS, evidenceLabel } from './model.ts';
import type { CapabilityId, Entity, EvidenceRef } from './model.ts';
import type { UiElement } from './uistudy.ts';

// ---------------------------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------------------------

/** Stylesheet of the anatomy panels (injected once by {@link registerAnatomyUi}). */
export const anatomyCss = `
.ana-root { display: flex; flex-direction: column; height: 100%; min-height: 0; background: var(--fm-panel); }
.ana-toolbar { display: flex; flex-wrap: wrap; gap: var(--fm-space-2); align-items: center; padding: var(--fm-space-2); border-bottom: 1px solid var(--fm-border); }
.ana-toolbar .fm-select { max-width: 320px; }
.ana-search { display: flex; align-items: center; gap: var(--fm-space-1); min-width: 180px; flex: 1 1 200px; }
.ana-search .fm-input { flex: 1; min-width: 0; }
.ana-body { flex: 1 1 0; min-height: 0; display: flex; flex-direction: column; }
.ana-scroll { overflow: auto; min-height: 0; flex: 1 1 0; padding: var(--fm-space-2); }
.ana-detail h3 { margin: 0 0 var(--fm-space-2); font-size: var(--fm-font-size-lg, 14px); display: flex; gap: var(--fm-space-2); align-items: center; flex-wrap: wrap; }
.ana-summary { white-space: pre-wrap; margin: 0 0 var(--fm-space-3); }
.ana-muted { color: var(--fm-muted); }
.ana-kv { display: grid; grid-template-columns: max-content 1fr; gap: 2px var(--fm-space-3); font-size: var(--fm-font-size-sm); margin-bottom: var(--fm-space-3); }
.ana-table { width: 100%; border-collapse: collapse; font-size: var(--fm-font-size-sm); }
.ana-table th, .ana-table td { text-align: left; padding: 2px 6px; border-bottom: 1px solid var(--fm-border); vertical-align: top; }
.ana-table th { position: sticky; top: 0; background: var(--fm-panel-2); font-weight: 600; }
.ana-table tr.is-selected td { background: var(--fm-selection, rgba(80,140,255,.15)); }
.ana-table tr[data-clickable] { cursor: pointer; }
.ana-evidence { list-style: none; margin: 0 0 var(--fm-space-3); padding: 0; }
.ana-evidence li { padding: 2px 0; }
.ana-evidence button { font-family: var(--fm-mono); font-size: var(--fm-font-size-sm); }
.ana-code { font-family: var(--fm-mono); font-size: 12px; line-height: 1.45; margin: 0; white-space: pre; overflow: auto; background: var(--fm-bg); border: 1px solid var(--fm-border); border-radius: var(--fm-radius); padding: var(--fm-space-2) 0; }
.ana-code .ana-line { display: block; padding: 0 var(--fm-space-2); }
.ana-code .ana-line.is-hit { background: rgba(255, 196, 0, .18); }
.ana-code .ana-ln { display: inline-block; min-width: 4ch; margin-right: 1.5ch; text-align: right; color: var(--fm-muted); user-select: none; }
.ana-xrefs { display: flex; flex-wrap: wrap; gap: var(--fm-space-1); margin: var(--fm-space-2) 0; }
.ana-cards { list-style: none; margin: 0; padding: 0; }
.ana-cards li { padding: var(--fm-space-2); border-bottom: 1px solid var(--fm-border); cursor: pointer; }
.ana-cards li:hover { background: var(--fm-panel-2); }
.ana-cards .ana-card-title { font-weight: 600; display: flex; gap: var(--fm-space-2); align-items: center; }
.ana-preview { image-rendering: pixelated; max-width: 100%; border: 1px solid var(--fm-border); background: #000; }
.ana-lcd { background: #000; border: 1px solid var(--fm-border); max-width: 360px; width: 100%; height: auto; }
.ana-caps { display: flex; flex-wrap: wrap; gap: var(--fm-space-1); margin-bottom: var(--fm-space-2); }
.ana-stat { display: inline-flex; flex-direction: column; padding: var(--fm-space-2) var(--fm-space-3); border: 1px solid var(--fm-border); border-radius: var(--fm-radius); margin: 0 var(--fm-space-2) var(--fm-space-2) 0; }
.ana-stat b { font-size: 16px; }
`;

// ---------------------------------------------------------------------------------------------
// Data shapes returned by the tools (renderer side)
// ---------------------------------------------------------------------------------------------

/** One analysis as listed by `anatomy.status`. */
export interface AnalysisListItem { key: string; firmwareId: string; name: string; version: string; analyzedAt: string; world: string; hasSource: boolean; hasBinary: boolean; entities: number; capabilityClass: string }
/** Compact entity row of `anatomy.entities`. */
export interface EntityRow { id: string; kind: string; name: string; confidence: string; extractor: string; where: string | null; observed: boolean }
/** Compact summary of `anatomy.summary`. */
export interface SummaryView {
  key: string; firmwareId: string; name: string; version: string; world: string; licence: string | null; capabilityClass: string;
  capabilities: Array<{ id: CapabilityId; label: string; status: string; confidence: string; evidence: string[]; missing: string[] }>;
  source: { files: number; sourceFiles: number; functions: number; callEdges: number } | null;
  binary: { identity: string | null; appBytes: number; reachedPct: number; linearPct: number; functions: number; strings: number; assets: number } | null;
  entities: { total: number; byKind: Record<string, number>; byConfidence: Record<string, number> };
  ui: { screens: number; elements: number; withGeometry: number; convertible: number; source: string } | null;
  findings: Array<{ id: string; severity: string; message: string }>;
}
interface SearchResult { ms: number; cards: Array<{ id: string; entityId: string | null; title: string; text: string; confidence: string; kind: string }>; symbols: Array<{ name: string; kind: string; file: string; line: number }> }
interface SourceSlice { file: string; line: number; endLine: number; totalLines: number; text: string; truncated: boolean }
interface Listing { address: number; function: string | null; functionConfidence: string | null; lines: string[]; next: number | null; xrefs: { callers: Array<{ address: number; label: string }>; callees: Array<{ address: number; label: string }> }; notes: string[] }
/** `anatomy.compare` result (the parts the view shows). */
export interface CompareView {
  a: { key: string; name: string; version: string }; b: { key: string; name: string; version: string };
  entities: { common: number; onlyA: number; onlyB: number; changed: number; onlyAItems: string[]; onlyBItems: string[]; byKind: Record<string, { a: number; b: number }> };
  source: { functionsA: number; functionsB: number; addedCount: number; removedCount: number; added: string[]; removed: string[]; filesChanged: number; filesAdded: number; filesRemoved: number } | null;
  binary: { functions: { a: number; b: number; identical: number; changed: number; added: number; removed: number }; strings: { added: string[]; removed: string[] } } | null;
  notes: string[];
}
/** `anatomy.matrix` result (the parts the table shows). */
export interface MatrixView {
  generatedAt: string;
  totals: Record<string, number>;
  total: number;
  rows: Array<{ id: string; name: string; version: string; family: string; status: string; statusNote: string; key: string | null; source: string; licence: string | null; world: string | null; reachedPct: number | null; entities: number | null; capabilities: Record<string, string> | null; emulation: string }>;
}
interface WidgetsList { totals: { primitives: number; screens: number; elements: number; withGeometry: number; convertible: number } | null; notes: string[]; total: number; screens: Array<{ id: string; name: string; entityId: string | null; elements: number; withGeometry: number; convertible: number; inputs: string[]; where: string }> }
interface WidgetScreen { screen: { id: string; name: string; routine: UiElement['routine']; inputs: string[]; elements: number; withGeometry: number; convertible: number }; items: Array<Pick<UiElement, 'id' | 'kind' | 'primitive' | 'geometry' | 'geometryNote' | 'text' | 'textExpr' | 'font' | 'repeated' | 'confidence' | 'geometryConfidence'> & { line: number | null; fg: string | null; bg: string | null; bound: string[]; widget: string | null }>; itemsTotal: number }

const KIND_LABEL = new Map(ENTITY_KINDS.map((k) => [k.id as string, k.label]));
const conf = (c: string | null | undefined): ConfidenceLevel => (c ?? 'unknown') as ConfidenceLevel;
const capTone = (s: string): 'ok' | 'warn' | 'danger' | 'muted' | 'accent' => (s === 'available' ? 'ok' : s === 'partial' ? 'accent' : s === 'candidate' || s === 'not-probed' ? 'warn' : s === 'blocked' ? 'danger' : 'muted');
const hexAddr = (n: number): string => '0x' + (n >>> 0).toString(16).padStart(8, '0');

// ---------------------------------------------------------------------------------------------
// Presentational pieces (pure: data in, markup out; tested with react-dom/server)
// ---------------------------------------------------------------------------------------------

/** Entity tree grouped by kind, each entity with its confidence badge. */
export function EntityTree({ entities, selectedId, onSelect }: { entities: readonly EntityRow[]; selectedId?: string | null; onSelect?: (id: string) => void }) {
  const nodes = useMemo<TreeNode[]>(() => {
    const byKind = new Map<string, EntityRow[]>();
    for (const e of entities) (byKind.get(e.kind) ?? byKind.set(e.kind, []).get(e.kind)!).push(e);
    return ENTITY_KINDS.filter((k) => byKind.has(k.id)).map((k) => ({
      id: `kind:${k.id}`, label: `${k.label} (${byKind.get(k.id)!.length})`, selectable: false, title: k.covers,
      children: byKind.get(k.id)!.map((e) => ({ id: e.id, label: e.name, title: `${e.extractor}${e.where ? ` · ${e.where}` : ''}`, badge: <ConfidenceBadge level={conf(e.confidence)} evidence={e.where ?? undefined} compact />, muted: e.confidence === 'unknown' })),
    }));
  }, [entities]);
  if (!entities.length) return <EmptyState icon={<Boxes size={20} />} title="No entities">Analyse a firmware to see its semantic model.</EmptyState>;
  return <Tree nodes={nodes} selectedId={selectedId ?? null} onSelect={(id) => onSelect?.(id)} />;
}

/** Source lines with line numbers; lines `hit[0]..hit[1]` are highlighted. Text nodes only. */
export function SourceViewer({ slice, hit }: { slice: SourceSlice; hit?: [number, number] }) {
  const lines = slice.text.split('\n');
  return (
    <div data-testid="anatomy-source">
      <div className="ana-muted" title="File and lines shown">{slice.file} · lines {slice.line}-{slice.endLine} of {slice.totalLines}{slice.truncated ? ' (truncated)' : ''}</div>
      <pre className="ana-code">{lines.map((t, i) => { const n = slice.line + i; const on = !!hit && n >= hit[0] && n <= hit[1]; return <span key={n} className={cx('ana-line', on && 'is-hit')} data-line={n}><span className="ana-ln">{n}</span>{t}{'\n'}</span>; })}</pre>
    </div>
  );
}

/** Disassembly listing with clickable cross-references. */
export function DisassemblyViewer({ listing, onGoto }: { listing: Listing; onGoto?: (address: number) => void }) {
  return (
    <div data-testid="anatomy-disassembly">
      <div className="ana-muted">{listing.function ? <>Function <b>{listing.function}</b> <ConfidenceBadge level={conf(listing.functionConfidence)} compact /></> : 'Outside any discovered function'} · {hexAddr(listing.address)}</div>
      {listing.xrefs.callers.length ? <div className="ana-xrefs"><span className="ana-muted">Called by:</span>{listing.xrefs.callers.slice(0, 24).map((x) => <Button key={`c${x.address}`} variant="ghost" title={`Go to ${x.label} at ${hexAddr(x.address)}`} onClick={() => onGoto?.(x.address)}>{x.label}</Button>)}</div> : null}
      {listing.xrefs.callees.length ? <div className="ana-xrefs"><span className="ana-muted">Calls:</span>{listing.xrefs.callees.slice(0, 24).map((x) => <Button key={`e${x.address}`} variant="ghost" title={`Go to ${x.label} at ${hexAddr(x.address)}`} onClick={() => onGoto?.(x.address)}>{x.label}</Button>)}</div> : null}
      <pre className="ana-code">{listing.lines.map((l, i) => <span key={i} className="ana-line">{l}{'\n'}</span>)}</pre>
      {listing.next !== null ? <Button variant="ghost" title="Continue the listing after the last instruction" onClick={() => onGoto?.(listing.next!)}>More…</Button> : null}
      {listing.notes.map((n, i) => <div key={i} className="ana-muted">{n}</div>)}
    </div>
  );
}

/** Evidence list; each item can be opened in the source / disassembly viewer. */
export function EvidenceList({ evidence, onOpen }: { evidence: readonly EvidenceRef[]; onOpen?: (e: EvidenceRef) => void }) {
  if (!evidence.length) return <div className="ana-muted">No evidence location.</div>;
  return (
    <ul className="ana-evidence" data-testid="anatomy-evidence">
      {evidence.map((e, i) => (
        <li key={i}>
          {e.type === 'source' || e.type === 'binary'
            ? <Button variant="ghost" title={e.type === 'source' ? 'Open these lines in the source viewer' : 'Open this address in the disassembly'} onClick={() => onOpen?.(e)}>{evidenceLabel(e)}</Button>
            : <span>{evidenceLabel(e)}</span>}
          {e.note ? <span className="ana-muted"> — {e.note}</span> : null}
        </li>
      ))}
    </ul>
  );
}

/** Full entity: summary, parameters, open question, evidence, and the copy action for instruments and screens. */
export function EntityDetail({ entity, onOpen, onCopy }: { entity: Entity; onOpen?: (e: EvidenceRef) => void; onCopy?: (e: Entity) => void }) {
  const copyable = entity.kind === 'instrument' || entity.kind === 'screen';
  return (
    <div className="ana-detail" data-testid="anatomy-entity">
      <h3>{entity.name} <Badge tone="muted" title={KIND_LABEL.get(entity.kind) ?? entity.kind}>{entity.kind}</Badge> <ConfidenceBadge level={conf(entity.confidence)} evidence={entity.extractor} />{entity.observed ? <Badge tone="accent" title={`Touched by runtime trace ${entity.observed.traceId}`}>observed ×{entity.observed.hits}</Badge> : null}</h3>
      <p className="ana-summary">{entity.summary}</p>
      <div className="ana-kv"><span className="ana-muted">Extractor</span><span>{entity.extractor}</span><span className="ana-muted">World</span><span>{entity.world}</span><span className="ana-muted">Id</span><span>{entity.id}</span></div>
      {entity.question ? <div className="ana-kv"><span className="ana-muted">Open question</span><span>{entity.question}</span><span className="ana-muted">Next step</span><span>{entity.nextStep}</span></div> : null}
      {entity.params?.length ? (
        <table className="ana-table" data-testid="anatomy-params"><thead><tr><th>Parameter</th><th>Min</th><th>Max</th><th>Default</th><th>Line</th></tr></thead>
          <tbody>{entity.params.map((p) => <tr key={p.name}><td>{p.name}</td><td>{p.min}</td><td>{p.max}</td><td>{p.default}</td><td>{p.line ?? ''}</td></tr>)}</tbody></table>
      ) : null}
      <h4>Evidence</h4>
      <EvidenceList evidence={entity.evidence} onOpen={onOpen} />
      {copyable ? <Button icon={<Copy size={13} />} variant="primary" title={entity.kind === 'instrument' ? 'Import this instrument into the open project (anatomy.importToProject), with provenance and licence' : 'Copy this screen into the open project (editable widgets when the widget study has it, else a screen stub)'} onClick={() => onCopy?.(entity)} data-testid="anatomy-copy">Copy to project</Button> : null}
    </div>
  );
}

/** Schematic of studied UI elements: outlines and text at their constant positions (SVG; not a rendering of the firmware). */
export function WidgetSchematic({ items, width = 240, height = 240 }: { items: WidgetScreen['items']; width?: number; height?: number }) {
  const placed = items.filter((e) => e.geometry && e.geometry.space === 'screen');
  return (
    <svg className="ana-lcd" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`Schematic of ${placed.length} positioned elements`} data-testid="anatomy-schematic">
      <title>Positions as written in the firmware's constant arguments; computed positions are not shown.</title>
      {placed.map((e) => {
        const g = e.geometry!;
        const stroke = e.fg ?? '#8a8d94';
        if (e.kind === 'text') return <text key={e.id} x={g.x} y={g.y + 9} fontSize={9} fill={e.fg ?? '#ffffff'} fontFamily="monospace">{e.text ?? (e.textExpr ? `{${e.textExpr}}` : '…')}</text>;
        if (e.kind === 'line') return <line key={e.id} x1={g.x} y1={g.rising ? g.y + (g.h ?? 1) - 1 : g.y} x2={g.x + (g.w ?? 1) - 1} y2={g.rising ? g.y : g.y + (g.h ?? 1) - 1} stroke={stroke} />;
        if (e.kind === 'ellipse' || e.kind === 'ring') return <ellipse key={e.id} cx={g.x + (g.w ?? 8) / 2} cy={g.y + (g.h ?? 8) / 2} rx={(g.w ?? 8) / 2} ry={(g.h ?? 8) / 2} fill={e.kind === 'ring' ? 'none' : e.fg ?? 'none'} stroke={stroke} />;
        return <rect key={e.id} x={g.x} y={g.y} width={g.w ?? 8} height={g.h ?? 8} rx={e.kind === 'rrect' ? 3 : 0} fill={e.kind === 'frame' ? 'none' : e.fg ?? 'none'} fillOpacity={e.kind === 'frame' ? undefined : 0.6} stroke={stroke} />;
      })}
    </svg>
  );
}

/** Element table of one studied screen. */
export function WidgetTable({ items }: { items: WidgetScreen['items'] }) {
  return (
    <table className="ana-table" data-testid="anatomy-widget-table">
      <thead><tr><th>#</th><th>Kind</th><th>Primitive</th><th>Line</th><th>Geometry</th><th>Text</th><th>Colour</th><th>Bound to</th><th>Widget</th><th>Confidence</th></tr></thead>
      <tbody>{items.map((e) => (
        <tr key={e.id}>
          <td>{e.id.slice(e.id.lastIndexOf('#') + 1)}</td><td>{e.kind}{e.repeated ? ' ×n' : ''}</td><td>{e.primitive}</td><td>{e.line ?? ''}</td>
          <td title={e.geometryNote ?? undefined}>{e.geometry ? `${e.geometry.x},${e.geometry.y} ${e.geometry.w ?? '?'}×${e.geometry.h ?? '?'}${e.geometry.space === 'band' ? ' (strip)' : ''}` : <span className="ana-muted">computed</span>}</td>
          <td>{e.text ?? (e.textExpr ? <span className="ana-muted">{e.textExpr}</span> : '')}</td><td>{e.fg ?? ''}</td><td>{e.bound.join('; ')}</td><td>{e.widget ?? <span className="ana-muted">none</span>}</td>
          <td><ConfidenceBadge level={conf(e.confidence)} compact /> <ConfidenceBadge level={conf(e.geometryConfidence)} evidence="geometry" compact /></td>
        </tr>))}</tbody>
    </table>
  );
}

/** Version / firmware comparison summary. */
export function CompareSummary({ result }: { result: CompareView }) {
  const f = result.binary?.functions;
  return (
    <div className="ana-detail" data-testid="anatomy-compare">
      <h3>{result.a.name} {result.a.version} → {result.b.name} {result.b.version}</h3>
      <div>
        <span className="ana-stat" title="Entities present in both analyses"><b>{result.entities.common}</b>common entities</span>
        <span className="ana-stat" title="Entities only in the first"><b>{result.entities.onlyA}</b>only in {result.a.version}</span>
        <span className="ana-stat" title="Entities only in the second"><b>{result.entities.onlyB}</b>only in {result.b.version}</span>
        <span className="ana-stat" title="Same entity, different parameters or description"><b>{result.entities.changed}</b>changed</span>
      </div>
      {f ? (
        <div data-testid="anatomy-compare-binary">
          <h4>Binary (function level)</h4>
          <span className="ana-stat" title="Functions matched with an identical instruction shape"><b>{f.identical}</b>identical</span>
          <span className="ana-stat" title="Matched functions whose body changed"><b>{f.changed}</b>changed</span>
          <span className="ana-stat" title="Functions only in the newer image"><b>{f.added}</b>added</span>
          <span className="ana-stat" title="Functions only in the older image"><b>{f.removed}</b>removed</span>
          <span className="ana-stat" title="Functions found in each image"><b>{f.a} → {f.b}</b>functions</span>
          <div className="ana-muted">Strings: +{result.binary!.strings.added.length} / −{result.binary!.strings.removed.length}{result.binary!.strings.added.length ? ` (e.g. ${result.binary!.strings.added.slice(0, 6).map((s) => `"${s}"`).join(', ')})` : ''}</div>
        </div>
      ) : null}
      {result.source ? (
        <div data-testid="anatomy-compare-source">
          <h4>Source</h4>
          <div>Functions {result.source.functionsA} → {result.source.functionsB}: +{result.source.addedCount} / −{result.source.removedCount}; files changed {result.source.filesChanged}, added {result.source.filesAdded}, removed {result.source.filesRemoved}.</div>
          {result.source.added.length ? <div className="ana-muted">Added: {result.source.added.slice(0, 20).join(', ')}</div> : null}
        </div>
      ) : null}
      <table className="ana-table"><thead><tr><th>Kind</th><th>{result.a.version}</th><th>{result.b.version}</th></tr></thead>
        <tbody>{Object.entries(result.entities.byKind).map(([k, v]) => <tr key={k}><td>{KIND_LABEL.get(k) ?? k}</td><td>{v.a}</td><td>{v.b}</td></tr>)}</tbody></table>
      {result.notes.map((n, i) => <div key={i} className="ana-muted">{n}</div>)}
    </div>
  );
}

/** The per-release capability matrix as a table. */
export function MatrixTable({ matrix, onOpen }: { matrix: MatrixView; onOpen?: (key: string) => void }) {
  return (
    <div data-testid="anatomy-matrix">
      <div className="ana-muted">Generated {matrix.generatedAt} · {matrix.totals.rows} rows: {matrix.totals.analysed} analysed, {matrix.totals.failed} failed, {matrix.totals.notDownloaded} not downloaded, {matrix.totals.linkOnly} link-only · showing {matrix.rows.length} of {matrix.total}</div>
      <table className="ana-table">
        <thead><tr><th>Firmware</th><th>Version</th><th>Status</th><th>Source</th><th>Licence</th><th>World</th><th title="Share of the app image reached by control flow">Reached %</th><th>Entities</th>{CAPABILITY_IDS.map((id) => <th key={id} title={CAPABILITY_LABEL[id]}>{CAPABILITY_LABEL[id].split(' ')[0]}{id === 'binary-inspection' || id === 'binary-emulation' ? ` ${CAPABILITY_LABEL[id].split(' ')[1]}` : ''}</th>)}</tr></thead>
        <tbody>{matrix.rows.map((r) => (
          <tr key={r.id} data-clickable={r.key ? '' : undefined} onClick={() => r.key && onOpen?.(r.key)} title={r.statusNote}>
            <td>{r.name}</td><td>{r.version}</td><td>{r.status === 'analysed' ? <Badge tone="ok">analysed</Badge> : r.status === 'analysis-failed' ? <Badge tone="danger">failed</Badge> : <Badge tone="muted">{r.status.startsWith('not-analysed') ? 'not analysed' : r.status}</Badge>}</td>
            <td>{r.source}</td><td>{r.licence ?? 'not stated'}</td><td>{r.world ?? '–'}</td><td>{r.reachedPct ?? '–'}</td><td>{r.entities ?? '–'}</td>
            {CAPABILITY_IDS.map((id) => <td key={id}>{r.capabilities ? <Badge tone={capTone(r.capabilities[id] ?? '')}>{r.capabilities[id]}</Badge> : '–'}</td>)}
          </tr>))}</tbody>
      </table>
    </div>
  );
}

/** Capability findings of one analysis (the five capabilities are separate). */
export function CapabilityStrip({ summary }: { summary: SummaryView }) {
  return (
    <div className="ana-caps" data-testid="anatomy-capabilities">
      {summary.capabilities.map((c) => <Badge key={c.id} tone={capTone(c.status)} title={`${c.label}: ${c.status}\n${c.evidence.join('\n')}${c.missing.length ? `\nMissing: ${c.missing.join('; ')}` : ''}`}>{c.label}: {c.status}</Badge>)}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Containers
// ---------------------------------------------------------------------------------------------

type View = 'structure' | 'widgets' | 'search' | 'compare' | 'matrix';
/** Props of {@link AnatomyPanel}: all optional (the docked panel passes none). */
export interface AnatomyPanelProps {
  /** Restrict the picker to one firmware (Workbench tabs). */
  firmwareId?: string;
  initialView?: 'structure' | 'widgets' | 'search' | 'compare' | 'matrix';
  /** Show one analysis without the picker. */
  fixedKey?: string;
}
type Viewer = { kind: 'source'; file: string; line: number; endLine: number } | { kind: 'binary'; address: number } | { kind: 'asset'; id: string } | null;

const errText = (e: unknown): string => { const x = e as { message?: string; hint?: string }; return `${x.message ?? String(e)}${x.hint ? ` — ${x.hint}` : ''}`; };

function useAnalyses(firmwareId?: string): { list: AnalysisListItem[]; loading: boolean; reload: () => void; disassembler: boolean | null } {
  const q = useTool<{ analyses: AnalysisListItem[]; disassembler: { available: boolean } }>('anatomy.status', firmwareId ? { firmwareId } : {}, [firmwareId]);
  return { list: q.data?.analyses ?? [], loading: q.loading, reload: q.reload, disassembler: q.data ? q.data.disassembler.available : null };
}

function ViewerPane({ akey, viewer, setViewer }: { akey: string; viewer: Viewer; setViewer: (v: Viewer) => void }) {
  const [state, setState] = useState<{ source?: SourceSlice; listing?: Listing; png?: string; error?: string }>({});
  useEffect(() => {
    let alive = true;
    setState({});
    if (!viewer) return;
    const p = viewer.kind === 'source' ? callTool<SourceSlice>('anatomy.source.read', { key: akey, file: viewer.file, line: Math.max(1, viewer.line - 8), endLine: viewer.endLine + 24 }).then((source) => ({ source }))
      : viewer.kind === 'binary' ? callTool<Listing>('anatomy.disassemble', { key: akey, address: viewer.address, count: 64 }).then((listing) => ({ listing }))
      : callTool<{ base64: string }>('anatomy.assetPreview', { key: akey, id: viewer.id }).then((a) => ({ png: `data:image/png;base64,${a.base64}` }));
    p.then((s) => alive && setState(s), (e) => alive && setState({ error: errText(e) }));
    return () => { alive = false; };
  }, [akey, viewer]);
  if (!viewer) return <EmptyState icon={<FileCode size={20} />} title="Nothing open">Pick an evidence location to read the source lines or the disassembly.</EmptyState>;
  if (state.error) return <div className="ana-muted" role="alert">{state.error}</div>;
  if (state.source && viewer.kind === 'source') return <SourceViewer slice={state.source} hit={[viewer.line, viewer.endLine]} />;
  if (state.listing) return <DisassemblyViewer listing={state.listing} onGoto={(address) => setViewer({ kind: 'binary', address })} />;
  if (state.png) return <img className="ana-preview" src={state.png} alt="Carved asset preview (heuristic)" title="Carved by a heuristic: inferred" />;
  return <ProgressBar value={null} label="Loading…" />;
}

function StructureView({ akey, focusId }: { akey: string; focusId?: string | null }) {
  const ents = useTool<{ items: EntityRow[] }>('anatomy.entities', { key: akey, limit: 200 }, [akey]);
  const [all, setAll] = useState<EntityRow[]>([]);
  const [sel, setSel] = useState<string | null>(focusId ?? null);
  const [entity, setEntity] = useState<Entity | null>(null);
  const [viewer, setViewer] = useState<Viewer>(null);
  useEffect(() => { if (focusId) setSel(focusId); }, [focusId]);
  // page through every entity (200 per call)
  useEffect(() => {
    let alive = true;
    setAll([]);
    (async () => {
      const out: EntityRow[] = [];
      for (let offset = 0; offset < 5000; offset += 200) {
        const r = await invokeTool<{ total: number; items: EntityRow[] }>('anatomy.entities', { key: akey, offset, limit: 200 });
        if (!r.ok) break;
        out.push(...r.data.items);
        if (out.length >= r.data.total) break;
      }
      if (alive) setAll(out);
    })();
    return () => { alive = false; };
  }, [akey]);
  useEffect(() => {
    let alive = true;
    if (!sel) { setEntity(null); return; }
    callTool<Entity>('anatomy.entity', { key: akey, id: sel }).then((e) => { if (!alive) return; setEntity(e); const ev = e.evidence.find((x) => x.type === 'source' || x.type === 'binary'); if (ev?.type === 'source') setViewer({ kind: 'source', file: ev.file, line: ev.line, endLine: ev.endLine }); else if (ev?.type === 'binary') setViewer({ kind: 'binary', address: ev.address }); else if (e.kind === 'asset' && typeof e.attrs?.assetId === 'string') setViewer({ kind: 'asset', id: e.attrs.assetId }); }, () => alive && setEntity(null));
    return () => { alive = false; };
  }, [akey, sel]);
  const open = (e: EvidenceRef): void => { if (e.type === 'source') setViewer({ kind: 'source', file: e.file, line: e.line, endLine: e.endLine }); else if (e.type === 'binary') setViewer({ kind: 'binary', address: e.address }); };
  const copy = async (e: Entity): Promise<void> => {
    try {
      if (e.kind === 'screen') {
        const w = await callTool<WidgetsList>('anatomy.widgets', { key: akey, query: e.symbols?.[0] ?? e.name, limit: 5 });
        const hit = w.screens.find((s) => s.entityId === e.id || s.name === e.symbols?.[0]);
        if (hit) { const r = await callTool<{ widgets: number; licence: string }>('anatomy.widgetToComponent', { key: akey, screenId: hit.id, addScreen: true }); toast.ok(`Copied ${r.widgets} editable widget(s) into the project`, `Licence of the original: ${r.licence}`); return; }
      }
      const r = await callTool<{ applied: boolean; refusal?: string; unmappedTotal: number }>('anatomy.importToProject', { key: akey, entityIds: [e.id], instruments: e.kind === 'instrument', screens: e.kind === 'screen', controls: false });
      if (r.applied) toast.ok('Imported into the project', `${r.unmappedTotal} item(s) could not be mapped`); else toast.warn('Not imported', r.refusal);
    } catch (err) { toast.error('Copy failed', errText(err)); }
  };
  return (
    <SplitPane initial={300} storageKey="anatomy.structure.split">
      <div className="ana-scroll" data-testid="anatomy-tree">{ents.loading && !all.length ? <ProgressBar value={null} label="Loading entities…" /> : <EntityTree entities={all.length ? all : ents.data?.items ?? []} selectedId={sel} onSelect={setSel} />}</div>
      <SplitPane direction="vertical" fixed="second" initial={300} storageKey="anatomy.viewer.split">
        <div className="ana-scroll">{entity ? <EntityDetail entity={entity} onOpen={open} onCopy={(x) => void copy(x)} /> : <EmptyState icon={<Microscope size={20} />} title="Pick an entity">Every entity carries evidence (source lines or addresses) and a confidence.</EmptyState>}</div>
        <div className="ana-scroll"><ViewerPane akey={akey} viewer={viewer} setViewer={setViewer} /></div>
      </SplitPane>
    </SplitPane>
  );
}

function WidgetsView({ akey }: { akey: string }) {
  const [query, setQuery] = useState('');
  const list = useTool<WidgetsList>('anatomy.widgets', { key: akey, query: query || undefined, limit: 300 }, [akey, query]);
  const [sel, setSel] = useState<string | null>(null);
  const one = useTool<WidgetScreen>(sel ? 'anatomy.widgets' : null, { key: akey, screenId: sel }, [akey, sel]);
  const [addScreen, setAddScreen] = useState(true);
  const copy = async (): Promise<void> => {
    if (!sel) return;
    let r = await invokeTool<{ widgets: number; positioned: number; stacked: number; licence: string }>('anatomy.widgetToComponent', { key: akey, screenId: sel, addScreen });
    if (!r.ok && r.error.code === 'licence_unknown') {
      if (!globalThis.confirm?.(`${r.error.message}\n\nCopy it anyway for private study? The component will be marked "no licence".`)) return;
      r = await invokeTool('anatomy.widgetToComponent', { key: akey, screenId: sel, addScreen, acceptUnlicensed: true });
    }
    if (r.ok) toast.ok(`Copied ${r.data.widgets} editable widget(s)`, `${r.data.positioned} positioned, ${r.data.stacked} stacked · licence: ${r.data.licence}`);
    else toast.error('Copy failed', `${r.error.message}${r.error.hint ? ` — ${r.error.hint}` : ''}`);
  };
  const t = list.data?.totals;
  return (
    <SplitPane initial={320} storageKey="anatomy.widgets.split">
      <div className="ana-scroll" data-testid="anatomy-widget-screens">
        <div className="ana-search"><Search size={13} /><TextInput value={query} onCommit={setQuery} placeholder="Filter by routine, file or text" title="Filter the studied drawing routines" /></div>
        {t ? <div className="ana-muted">{t.screens} routines · {t.elements} elements · {t.withGeometry} with constant geometry · {t.convertible} convertible</div> : null}
        {list.error ? <div role="alert" className="ana-muted">{list.error.message}{list.error.hint ? ` — ${list.error.hint}` : ''}</div> : null}
        <table className="ana-table"><thead><tr><th>Routine</th><th title="Elements / with geometry / convertible">El.</th></tr></thead>
          <tbody>{(list.data?.screens ?? []).map((s) => <tr key={s.id} data-clickable="" className={cx(sel === s.id && 'is-selected')} onClick={() => setSel(s.id)} title={s.where}><td>{s.name}</td><td>{s.elements}/{s.withGeometry}/{s.convertible}</td></tr>)}</tbody></table>
        {(list.data?.notes ?? []).map((n, i) => <div key={i} className="ana-muted">{n}</div>)}
      </div>
      <div className="ana-scroll">
        {one.data ? (
          <div className="ana-detail">
            <h3>{one.data.screen.name} <span className="ana-muted">{one.data.screen.routine.file ? `${one.data.screen.routine.file}:${one.data.screen.routine.line}-${one.data.screen.routine.endLine}` : ''}</span></h3>
            <div className="ana-toolbar">
              <Button icon={<Copy size={13} />} variant="primary" onClick={() => void copy()} title="Copy these elements into the open project as an editable component of canvas widgets, with provenance and licence (anatomy.widgetToComponent)" data-testid="anatomy-copy-widgets">Copy to project</Button>
              <Checkbox checked={addScreen} onChange={setAddScreen} label="Also add a screen" title="Also create a project screen holding the copied widgets" />
              {one.data.screen.inputs.length ? <span className="ana-muted" title="Control constants the drawing routine tests">Inputs: {one.data.screen.inputs.join(', ')}</span> : null}
            </div>
            <WidgetSchematic items={one.data.items} />
            <WidgetTable items={one.data.items} />
          </div>
        ) : <EmptyState icon={<LayoutGrid size={20} />} title="Pick a drawing routine">Each routine lists the UI elements it draws, with the source line of every call.</EmptyState>}
      </div>
    </SplitPane>
  );
}

function SearchView({ akey, onPick }: { akey: string; onPick: (entityId: string) => void }) {
  const [q, setQ] = useState('');
  const r = useTool<SearchResult>(q ? 'anatomy.search' : null, { key: akey, query: q, limit: 20 }, [akey, q]);
  return (
    <div className="ana-scroll" data-testid="anatomy-search">
      <div className="ana-search"><Search size={13} /><TextInput value={q} onCommit={setQ} placeholder="Search entities, widgets, findings…" title="Search the knowledge cards of this analysis (Enter)" /></div>
      {r.data ? <div className="ana-muted">{r.data.cards.length} card(s) in {r.data.ms} ms</div> : null}
      <ul className="ana-cards">{(r.data?.cards ?? []).map((c) => <li key={c.id} onClick={() => c.entityId && onPick(c.entityId)} title={c.entityId ? 'Open the entity' : c.id}><div className="ana-card-title">{c.title} <ConfidenceBadge level={conf(c.confidence)} compact /></div><div>{c.text}</div></li>)}</ul>
      {r.data?.symbols.length ? <><h4>Symbols</h4><ul className="ana-cards">{r.data.symbols.map((s) => <li key={`${s.file}:${s.line}`}>{s.name} <span className="ana-muted">{s.kind} · {s.file}:{s.line}</span></li>)}</ul></> : null}
    </div>
  );
}

function CompareContainer({ akey, others }: { akey: string; others: AnalysisListItem[] }) {
  const [other, setOther] = useState<string>('');
  const r = useTool<CompareView>(other ? 'anatomy.compare' : null, { a: { key: akey }, b: { key: other } }, [akey, other]);
  return (
    <div className="ana-scroll">
      <div className="ana-toolbar"><GitCompare size={14} /><Select value={other} onChange={setOther} options={[{ value: '', label: 'Compare with…' }, ...others.filter((o) => o.key !== akey).map((o) => ({ value: o.key, label: `${o.name} ${o.version}` }))]} title="Second analysis to compare against" aria-label="Compare with" /></div>
      {r.loading ? <ProgressBar value={null} label="Comparing…" /> : r.error ? <div role="alert">{r.error.message}</div> : r.data ? <CompareSummary result={r.data} /> : <EmptyState icon={<GitCompare size={20} />} title="Pick a second analysis">Two versions of one firmware compare at function level (binary) and file level (source).</EmptyState>}
    </div>
  );
}

function MatrixContainer({ onOpen }: { onOpen: (key: string) => void }) {
  const [status, setStatus] = useState('');
  const r = useTool<MatrixView>('anatomy.matrix', { status: status || undefined, limit: 500 }, [status]);
  return (
    <div className="ana-scroll">
      <div className="ana-toolbar"><Table2 size={14} /><Select value={status} onChange={setStatus} options={[{ value: '', label: 'All rows' }, { value: 'analysed', label: 'Analysed' }, { value: 'analysis-failed', label: 'Failed' }, { value: 'not-analysed', label: 'Not analysed' }]} title="Filter the matrix by status" aria-label="Matrix filter" /></div>
      {r.error ? <EmptyState icon={<Table2 size={20} />} title="No matrix yet">{r.error.message}{r.error.hint ? ` — ${r.error.hint}` : ''}</EmptyState> : r.data ? <MatrixTable matrix={r.data} onOpen={onOpen} /> : <ProgressBar value={null} label="Loading…" />}
    </div>
  );
}

/**
 * The Anatomy explorer (panel id `anatomy.explorer`): firmware / version picker, entity tree with confidence
 * badges, source viewer with line highlight, disassembly with cross-references, asset preview, evidence, search,
 * widget study with "Copy to project", Compare and the capability matrix.
 */
export function AnatomyPanel({ firmwareId, initialView = 'structure', fixedKey }: AnatomyPanelProps) {
  const { list, loading, reload, disassembler } = useAnalyses(firmwareId);
  const [key, setKey] = useState<string>(fixedKey ?? '');
  const [view, setView] = useState<View>(initialView);
  const [focus, setFocus] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => { if (!key && list.length) setKey(list[list.length - 1]!.key); }, [list, key]);
  const current = list.find((a) => a.key === key) ?? null;
  const summary = useTool<SummaryView>(key ? 'anatomy.summary' : null, { key }, [key]);
  const analyse = async (force: boolean): Promise<void> => {
    if (!current && !firmwareId) return;
    setBusy('Analysing…');
    try { await callTool('anatomy.analyze', { firmwareId: current?.firmwareId ?? firmwareId, version: current?.version ?? '', force }); reload(); summary.reload(); }
    catch (err) { toast.error('Analysis failed', errText(err)); }
    finally { setBusy(null); }
  };
  const tabs = [
    { id: 'structure' as const, label: 'Structure', icon: <Boxes size={13} />, title: 'Semantic model: entities, evidence, source and disassembly' },
    { id: 'widgets' as const, label: 'Widgets', icon: <LayoutGrid size={13} />, title: 'Widget study: UI elements of every drawing routine, copyable into the project' },
    { id: 'search' as const, label: 'Search', icon: <Search size={13} />, title: 'Search the knowledge cards' },
    { id: 'compare' as const, label: 'Compare', icon: <GitCompare size={13} />, title: 'Compare two versions or two firmwares' },
    { id: 'matrix' as const, label: 'Matrix', icon: <Table2 size={13} />, title: 'Per-release capability matrix of every known firmware' },
  ];
  let body: ReactNode;
  if (view === 'matrix') body = <MatrixContainer onOpen={(k) => { setKey(k); setView('structure'); }} />;
  else if (!key) body = <EmptyState icon={<Microscope size={20} />} title={loading ? 'Loading analyses…' : 'No analysis yet'} actions={firmwareId ? <Button variant="primary" onClick={() => void analyse(false)} title="Dissect this firmware (anatomy.analyze)">Analyse</Button> : undefined}>{firmwareId ? 'This firmware has not been dissected yet.' : 'Analyse a firmware from the Firmware Hub or its Workbench.'}</EmptyState>;
  else if (view === 'structure') body = <StructureView akey={key} focusId={focus} />;
  else if (view === 'widgets') body = <WidgetsView akey={key} />;
  else if (view === 'search') body = <SearchView akey={key} onPick={(id) => { setFocus(id); setView('structure'); }} />;
  else body = <CompareContainer akey={key} others={list} />;
  return (
    <div className="ana-root" data-testid="anatomy-panel">
      <div className="ana-toolbar">
        <Microscope size={14} />
        {fixedKey ? null : <Select value={key} onChange={setKey} options={[{ value: '', label: list.length ? 'Choose an analysis…' : 'No analyses' }, ...list.map((a) => ({ value: a.key, label: `${a.name} ${a.version}${a.hasSource ? ' · source' : ''}${a.hasBinary ? ' · binary' : ''}` }))]} title="Firmware and version to explore" aria-label="Firmware and version" />}
        <Button icon={<RefreshCw size={13} />} onClick={() => void analyse(true)} disabled={!current && !firmwareId} title="Analyse again (re-scans only what changed)">Re-analyse</Button>
        {disassembler === false ? <Badge tone="warn" title="fm1box_anatomy.wasm is missing: binary views are unavailable">no disassembler</Badge> : disassembler ? <Badge tone="muted" title="pi32v2 disassembler module loaded"><Binary size={11} /> pi32v2</Badge> : null}
        {current ? <Badge tone="muted" title={`API world: ${current.world}`}>{current.capabilityClass}</Badge> : null}
        {busy ? <ProgressBar value={null} label={busy} /> : null}
      </div>
      {summary.data && view !== 'matrix' ? <div style={{ padding: '0 8px' }}><CapabilityStrip summary={summary.data} /></div> : null}
      <Tabs tabs={tabs} active={view} onChange={setView} aria-label="Anatomy views" />
      <div className="ana-body">{body}</div>
    </div>
  );
}

/** Workbench tab "Anatomy": the explorer for one firmware. */
export function AnatomyStructureTab({ firmwareId }: { firmwareId: string }) {
  return <AnatomyPanel firmwareId={firmwareId} />;
}

/** Workbench tab "Compare": versions of one firmware (or another firmware) side by side. */
export function AnatomyCompareTab({ firmwareId }: { firmwareId: string }) {
  return <AnatomyPanel firmwareId={firmwareId} initialView="compare" />;
}

let registered = false;
/** Register the Anatomy panel (anatomy workspace, centre), the Workbench tabs and the stylesheet. Idempotent. */
export function registerAnatomyUi(): void {
  if (typeof document !== 'undefined' && !document.getElementById('fm-anatomy-style')) {
    const style = document.createElement('style');
    style.id = 'fm-anatomy-style';
    style.textContent = anatomyCss;
    document.head.appendChild(style);
  }
  registerPanels([{ id: 'anatomy.explorer', title: 'Anatomy', component: () => <AnatomyPanel />, location: 'center', workspaces: ['anatomy'], order: 10 }]);
  registerWorkbenchTab({ id: 'anatomy.structure', title: 'Anatomy', order: 40, component: AnatomyStructureTab, appliesTo: (fw) => fw.kind !== 'link-only' });
  registerWorkbenchTab({ id: 'anatomy.compare', title: 'Compare', order: 45, component: AnatomyCompareTab, appliesTo: (fw) => fw.capability !== 'docs-only' && fw.kind !== 'link-only' });
  registered = true;
}

/** True once {@link registerAnatomyUi} ran (for the shell's diagnostics). */
export const anatomyUiRegistered = (): boolean => registered;

/**
 * @fm1box/docs/ui — documentation and changelog in the app (OP-11 / OP-12 / OP-13).
 *
 *   dialog  docs.changelog   the product changelog (ledger style by default), live-updating
 *   dialog  docs.browser     every product doc + generated app reference / hotkeys / API reference
 *   panel   docs.viewer      the same browser as a dock tab in every workspace
 *   panel   docs.project     generate, preview, polish (optional local AI) and export the open project's docs
 *
 * Every view is a DocView: style switcher, search, version filter (changelog), outline, copy as markdown and
 * export (HTML / markdown / PDF). Styles render the same DocModel, so switching never changes content.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { BookOpen, Copy, Download, RefreshCw, Sparkles, Wand2 } from 'lucide-react';
import {
  Button, EmptyState, IconButton, Select, callTool, getBridge, invokeTool, listCommands, listDialogs, listPanels, openContextMenu,
  registerCommand, registerDialog, registerPanels, runCommand, toast, useBridgeEvent, useDialog, usePanelVisible, useProjectMeta, type MenuItem,
} from '@fm1box/editor/ui';
import { buildDocModel, docCounts, filterDoc, type DocKind, type DocModel } from './model';
import { PROJECT_DOC_KINDS, type ProjectDocKind } from './project';
import { BASE_CSS, defaultStyleFor, getDocStyle, listDocStyles, registerDocProfile } from './styles';
import type {DocProfile} from './profiles';
import {DocumentationStyleLibrary} from './StyleLibrary';

export { registerDocStyle, listDocStyles, getDocStyle, defaultStyleFor, type DocStyle, type DocStyleProps } from './styles';

// ---------------------------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------------------------

/** Source of a document for the docs.* tools (mirrors the zod schema in node.ts). */
export interface DocSource {
  type: 'product' | 'markdown' | 'project' | 'app';
  id?: string;
  markdown?: string;
  kind?: DocKind;
  title?: string;
  screenshots?: boolean;
  ui?: unknown;
  query?: string;
  version?: string;
}

const STYLE_KEY = (kind: DocKind) => `fm1box.docs.style.${kind}`;
function storedStyle(kind: DocKind): string {
  try { const v = localStorage.getItem(STYLE_KEY(kind)); if (v && getDocStyle(v)) return v; } catch { /* storage unavailable */ }
  return defaultStyleFor(kind);
}
function storeStyle(kind: DocKind, id: string): void {
  try { localStorage.setItem(STYLE_KEY(kind), id); } catch { /* ignore */ }
}

/** Renderer registrations for the app reference (only the renderer knows them). */
export function uiInfo() {
  return {
    panels: listPanels().map((p) => ({ id: p.id, title: p.title, location: p.location, workspaces: p.workspaces === '*' ? '*' as const : [...p.workspaces] })),
    dialogs: listDialogs().map((d) => ({ id: d.id, title: d.title })),
    commands: listCommands().filter((c) => !c.hidden).map((c) => ({ id: c.id, title: c.title, group: c.group, keys: c.keys === undefined ? undefined : Array.isArray(c.keys) ? [...c.keys] : c.keys })),
  };
}

/** Handle a link clicked inside a document: https → system browser, fm1box: → an app action. */
export function openDocLink(href: string): void {
  if (href.startsWith('https://')) {
    void invokeTool('app.openExternal', { url: href }).then((r) => { if (!r.ok) toast.error('Could not open the link', r.error.message); });
    return;
  }
  const target = href.slice('fm1box:'.length);
  if (target === 'customer-copy') { if (!runCommand('shell.exportCustomerCopy')) toast.warn('Export customer copy is not available here.'); return; }
  if (target.startsWith('command/')) { if (!runCommand(target.slice(8))) toast.warn(`Command “${target.slice(8)}” is not available.`); return; }
  if (target.startsWith('dialog/')) { useDialog.getState().show(target.slice(7)); return; }
  if (target.startsWith('doc/')) { useDialog.getState().show('docs.browser', { doc: target.slice(4) }); return; }
  toast.warn(`Unknown in-app link ${href}`);
}

async function exportDoc(source: DocSource, style: string, format: 'html' | 'md' | 'pdf', destination: 'project' | 'workspace' | 'dialog'): Promise<{ path?: string; canceled?: boolean } | null> {
  const r = await invokeTool<{ path?: string; bytes?: number; canceled?: boolean }>('docs.export', { source, style, format, destination });
  if (!r.ok) { toast.error(`Export failed: ${r.error.message}`, r.error.hint); return null; }
  if (r.data.canceled) return { canceled: true };
  toast.ok(`Exported ${format.toUpperCase()}`, r.data.path);
  return { path: r.data.path };
}

// ---------------------------------------------------------------------------------------------
// DocView: one document, any style
// ---------------------------------------------------------------------------------------------

/** Props of DocView. */
export interface DocViewProps {
  doc: DocModel;
  /** How the docs.export tool gets the same document. */
  source: DocSource | null;
  images?: Record<string, string>;
  /** Extra controls at the left of the toolbar. */
  toolbarStart?: ReactNode;
  /** Extra controls at the right of the toolbar. */
  toolbarEnd?: ReactNode;
  /** Status line under the toolbar. */
  status?: ReactNode;
  testId?: string;
  outline?: boolean;
}

/** Interactive viewer: style switcher, search, version filter, outline, copy and export. */
export function DocView({ doc, source, images, toolbarStart, toolbarEnd, status, testId, outline = true }: DocViewProps) {
  const [style, setStyle] = useState(() => storedStyle(doc.kind));
  const [,refreshProfiles]=useState(0);
  useEffect(()=>{let active=true;void callTool<{profiles:DocProfile[];projectStyle?:string}>('docs.styles',{}).then(r=>{if(!active)return;r.profiles.forEach(registerDocProfile);refreshProfiles(n=>n+1);if(source?.type==='project'&&r.projectStyle)setStyle(r.projectStyle);}).catch(()=>undefined);return()=>{active=false;};},[doc.id,doc.markdown]);
  const [query, setQuery] = useState('');
  const [version, setVersion] = useState('');
  const [lastExport, setLastExport] = useState<string | null>(null);
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => { setStyle(storedStyle(doc.kind)); }, [doc.kind]);
  const filtered = useMemo(() => filterDoc(doc, { query, version: version || null }), [doc, query, version]);
  const def = getDocStyle(style) ?? getDocStyle(defaultStyleFor(doc.kind))!;
  const Comp = def.Component;
  const counts = docCounts(filtered);
  const resolveImage = useCallback((src: string) => images?.[src] ?? null, [images]);
  const exportTo = (format: 'html' | 'md' | 'pdf', destination: 'project' | 'workspace' | 'dialog') => {
    if (!source) return;
    void exportDoc({ ...source, ...(query ? { query } : {}), ...(version ? { version } : {}) }, def.id, format, destination).then((r) => { if (r?.path) setLastExport(r.path); });
  };
  const exportMenu = (x: number, y: number) => {
    const projectOpen = !!(globalThis as { document?: unknown }).document && document.querySelector('.fm-app[data-project="open"]') !== null;
    const items: MenuItem[] = [
      { id: 'docs.export.html.workspace', label: 'HTML → workspace/docs-exports', onSelect: () => exportTo('html', 'workspace') },
      { id: 'docs.export.pdf.workspace', label: 'PDF → workspace/docs-exports', onSelect: () => exportTo('pdf', 'workspace') },
      { id: 'docs.export.md.workspace', label: 'Markdown → workspace/docs-exports', onSelect: () => exportTo('md', 'workspace') },
      { separator: true },
      { id: 'docs.export.html.project', label: 'HTML → project reports/docs', disabled: !projectOpen, onSelect: () => exportTo('html', 'project') },
      { id: 'docs.export.pdf.project', label: 'PDF → project reports/docs', disabled: !projectOpen, onSelect: () => exportTo('pdf', 'project') },
      { id: 'docs.export.md.project', label: 'Markdown → project reports/docs', disabled: !projectOpen, onSelect: () => exportTo('md', 'project') },
      { separator: true },
      { id: 'docs.export.html.dialog', label: 'Save HTML as…', onSelect: () => exportTo('html', 'dialog') },
      { id: 'docs.export.pdf.dialog', label: 'Save PDF as…', onSelect: () => exportTo('pdf', 'dialog') },
      { id: 'docs.export.md.dialog', label: 'Save markdown as…', onSelect: () => exportTo('md', 'dialog') },
    ];
    openContextMenu({ x, y }, items, { minWidth: 260 });
  };
  const jump = (id: string) => {
    const el = body.current?.querySelector(`[id="${CSS.escape(id)}"]`);
    el?.scrollIntoView({ block: 'start' });
  };
  return (
    <div className="fmdv" data-testid={testId} data-doc-id={doc.id} data-doc-kind={doc.kind} data-style={def.id}>
      <div className="fmdv-toolbar">
        {toolbarStart}
        <Button title="Browse, edit, preview, import and export reusable documentation styles and the standalone viewer package" onClick={()=>useDialog.getState().show('docs.styles')}>Style library</Button>
        <Select
          value={def.id}
          data-testid="docs-style"
          aria-label="Visual style"
          title="Visual style: every style shows the same content"
          options={listDocStyles().map((s) => ({ value: s.id, label: s.name }))}
          onChange={(id) => { setStyle(id); storeStyle(doc.kind, id); }}
        />
        <input
          type="search" className="fm-input fmdv-search" data-testid="docs-search" value={query} placeholder="Search this document…" spellCheck={false}
          title="Show only entries containing every word you type" aria-label="Search this document" onChange={(e) => setQuery(e.target.value)}
        />
        {doc.releases.length ? (
          <Select
            value={version} data-testid="docs-version" aria-label="Release" title="Show one release only"
            options={[{ value: '', label: 'All releases' }, ...doc.releases.map((r) => ({ value: r.version, label: r.date ? `${r.version} — ${r.date}` : `${r.version} (unreleased)` }))]}
            onChange={setVersion}
          />
        ) : null}
        <span className="fmdv-count fm-muted" data-testid="docs-count" title="Entries shown">{counts.items} {doc.kind === 'changelog' ? 'changes' : 'entries'}</span>
        <span className="fm-spacer" />
        {toolbarEnd}
        <IconButton label="Copy as markdown" data-testid="docs-copy" onClick={() => { void navigator.clipboard.writeText(doc.markdown).then(() => toast.ok('Markdown copied'), (e: unknown) => toast.error('Copy failed', String(e))); }}><Copy size={14} /></IconButton>
        <Button data-testid="docs-export" icon={<Download size={14} />} disabled={!source} title={source ? 'Export as self-contained HTML, markdown or PDF' : 'This document cannot be exported'} onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); exportMenu(r.left, r.bottom + 2); }}>Export</Button>
      </div>
      {status || lastExport ? <div className="fmdv-status">{status}{lastExport ? <span className="fm-selectable" data-testid="docs-export-result" title={lastExport}>Last export: {lastExport}</span> : null}</div> : null}
      <div className="fmdv-main">
        {outline && doc.outline.length > 1 ? (
          <nav className="fmdv-outline fm-scroll" aria-label="Outline" data-testid="docs-outline">
            {doc.outline.filter((o) => o.level <= 3).map((o) => (
              <button key={o.id} type="button" className={`fmdv-outline-item is-l${o.level}`} title={`Go to ${o.text}`} onClick={() => jump(o.id)}>{o.text}</button>
            ))}
          </nav>
        ) : null}
        <div className="fmdv-body fm-scroll fm-selectable" ref={body} data-testid="docs-body">
          <Comp key={`${def.id}:${doc.id}`} doc={filtered} mode="app" resolveImage={resolveImage} onLink={openDocLink} />
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Changelog
// ---------------------------------------------------------------------------------------------

interface ChangelogData { markdown: string; updatedAt: string; live: boolean; appVersion: string }

/** True for the docs service event that says a product document changed on disk. */
const isDocsEvent = (p: unknown, event?: string): p is { service: 'docs'; event: string; id?: string } => {
  const o = p as { service?: string; event?: string } | null;
  return !!o && o.service === 'docs' && (!event || o.event === event);
};

/** The product changelog, ledger style by default; refreshes when docs/changelog.md changes. */
export function ChangelogViewer() {
  const [data, setData] = useState<ChangelogData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshed, setRefreshed] = useState(0);
  const load = useCallback(() => {
    void invokeTool<ChangelogData>('app.changelog', {}).then((r) => {
      if (r.ok) { setData(r.data); setError(null); setRefreshed((n) => n + 1); } else setError(r.error.message);
    });
  }, []);
  useEffect(load, [load]);
  useBridgeEvent('service:status', (p) => { if (isDocsEvent(p, 'changelog-changed')) load(); });
  const doc = useMemo(() => (data ? buildDocModel(data.markdown, { id: 'changelog', kind: 'changelog' }) : null), [data]);
  if (error) return <EmptyState title="The changelog could not be loaded">{error}</EmptyState>;
  if (!doc || !data) return <div className="fm-muted fmdv-loading">Loading the changelog…</div>;
  const newest = doc.releases[0];
  const dated = doc.releases.find((r) => r.date);
  const matches = dated?.version === data.appVersion;
  const status = (
    <span className={matches ? 'fmdv-ok' : 'fmdv-warn'} data-testid="changelog-version-status" data-refreshed={refreshed} title={data.live ? 'Read live from docs/changelog.md; updates while open' : 'The changelog bundled with this build'}>
      {matches ? `Up to date with fBox ${data.appVersion}` : `Newest release ${dated?.version ?? '—'} does not match the app version ${data.appVersion}`}
      {newest && !newest.date ? ` · ${newest.version} is unreleased` : ''}
      {' · '}{data.live ? 'live from docs/changelog.md' : 'bundled copy'} · updated {new Date(data.updatedAt).toLocaleString()}
    </span>
  );
  return <DocView doc={doc} source={{ type: 'product', id: 'changelog.md', kind: 'changelog' }} status={status} testId="changelog-viewer" outline />;
}

// ---------------------------------------------------------------------------------------------
// Documentation browser
// ---------------------------------------------------------------------------------------------

interface ListedDoc { id: string; title: string; updatedAt?: string; live?: boolean }
type Entry = { key: string; title: string; group: 'Product' | 'Generated'; source: DocSource };

/** Every product document plus the generated app reference / hotkeys / API reference, in any style. */
export function DocsBrowser({ props }: { props?: { doc?: string } }) {
  const [list, setList] = useState<ListedDoc[] | null>(null);
  const [selected, setSelected] = useState<string | null>(props?.doc ? `product:${props.doc}` : null);
  const [loaded, setLoaded] = useState<{ key: string; doc: DocModel; source: DocSource } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    void invokeTool<{ documents: ListedDoc[] }>('app.docs.list', {}).then((r) => { if (r.ok) setList(r.data.documents); else setError(r.error.message); });
  }, [tick]);
  useBridgeEvent('service:status', (p) => { if (isDocsEvent(p)) setTick((t) => t + 1); });
  const entries: Entry[] = useMemo(() => [
    ...(list ?? []).map((d): Entry => ({ key: `product:${d.id}`, title: d.title, group: 'Product', source: { type: 'product', id: d.id } })),
    { key: 'app:reference', title: 'App reference (tools)', group: 'Generated', source: { type: 'app', id: 'reference' } },
    { key: 'app:hotkeys', title: 'App keyboard shortcuts', group: 'Generated', source: { type: 'app', id: 'hotkeys' } },
  ], [list]);
  const current = selected ?? entries.find((e) => e.key !== 'product:changelog.md')?.key ?? null;
  useEffect(() => {
    const entry = entries.find((e) => e.key === current);
    if (!entry) return;
    let alive = true;
    setError(null);
    const load = async () => {
      let markdown: string, kind: DocKind, title: string;
      if (entry.source.type === 'product') {
        const d = await callTool<{ markdown: string; title: string }>('app.docs.read', { id: entry.source.id });
        markdown = d.markdown; title = d.title; kind = entry.source.id === 'changelog.md' ? 'changelog' : entry.source.id === 'api-reference.md' ? 'reference' : 'manual';
      } else {
        const ui = uiInfo();
        const d = await callTool<{ markdown: string; title: string; kind: DocKind }>('docs.generateApp', { kind: entry.source.id, ui });
        markdown = d.markdown; title = d.title; kind = d.kind;
        entry.source = { ...entry.source, ui };
      }
      return { key: entry.key, doc: buildDocModel(markdown, { id: entry.key.replace(/[^a-z0-9-]+/gi, '-'), kind, title }), source: entry.source };
    };
    load().then((v) => { if (alive) setLoaded(v); }, (e: Error & { hint?: string }) => { if (alive) { setLoaded(null); setError(`${e.message}${e.hint ? ` — ${e.hint}` : ''}`); } });
    return () => { alive = false; };
  }, [current, entries, tick]);
  return (
    <div className="fmdb" data-testid="docs-browser">
      <nav className="fmdb-list fm-scroll" aria-label="Documents">
        {(['Product', 'Generated'] as const).map((g) => (
          <div key={g} className="fmdb-group">
            <div className="fmdb-group-title">{g === 'Product' ? 'Product documentation' : 'Generated from the app'}</div>
            {entries.filter((e) => e.group === g).map((e) => (
              <button key={e.key} type="button" className={`fmdb-item${e.key === current ? ' is-active' : ''}`} data-doc-key={e.key} aria-pressed={e.key === current} title={`Open ${e.title}`} onClick={() => setSelected(e.key)}>{e.title}</button>
            ))}
          </div>
        ))}
        {list === null && !error ? <div className="fm-muted fmdb-note">Loading…</div> : null}
      </nav>
      <div className="fmdb-view">
        {error ? <EmptyState title="This document is not available">{error}</EmptyState>
          : loaded && loaded.key === current ? <DocView doc={loaded.doc} source={loaded.source} testId="docs-view" toolbarEnd={<IconButton label="Reload" onClick={() => setTick((t) => t + 1)}><RefreshCw size={14} /></IconButton>} />
          : <div className="fm-muted fmdv-loading">Loading…</div>}
      </div>
    </div>
  );
}

/** Dock panel "docs.viewer": the documentation browser, loaded only while its tab is visible. */
export function DocsPanel() {
  const visible = usePanelVisible();
  const [seen, setSeen] = useState(visible);
  useEffect(() => { if (visible) setSeen(true); }, [visible]);
  return <div className="fm-panel fmdv-panel" data-testid="docs-panel">{seen ? <DocsBrowser /> : null}</div>;
}

// ---------------------------------------------------------------------------------------------
// Project documentation (generate, preview, optional AI polish, export)
// ---------------------------------------------------------------------------------------------

const KIND_LABEL: Record<ProjectDocKind, string> = { manual: 'Manual', pitch: 'Pitch', hotkeys: 'Controls card', howto: 'How-to guides', 'firmware-page': 'Firmware page', changelog: 'Changelog' };

/** Line diff (LCS) for the polish preview. */
export function lineDiff(a: string, b: string): { op: ' ' | '-' | '+'; text: string }[] {
  const x = a.split('\n').slice(0, 600), y = b.split('\n').slice(0, 600);
  const dp: number[][] = Array.from({ length: x.length + 1 }, () => new Array<number>(y.length + 1).fill(0));
  for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) dp[i]![j] = x[i] === y[j] ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
  const out: { op: ' ' | '-' | '+'; text: string }[] = [];
  let i = 0, j = 0;
  while (i < x.length && j < y.length) {
    if (x[i] === y[j]) { out.push({ op: ' ', text: x[i]! }); i++; j++; }
    else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) out.push({ op: '-', text: x[i++]! });
    else out.push({ op: '+', text: y[j++]! });
  }
  while (i < x.length) out.push({ op: '-', text: x[i++]! });
  while (j < y.length) out.push({ op: '+', text: y[j++]! });
  return out;
}

interface Generated { kind: ProjectDocKind; docKind: DocKind; title: string; markdown: string; images?: Record<string, string>; warnings?: string[] }

async function polishWithAgent(markdown: string, signal: { cancelled: boolean }): Promise<string> {
  const budget = 3300;
  const head = markdown.length > budget ? markdown.slice(0, markdown.lastIndexOf('\n## ', budget) > 200 ? markdown.lastIndexOf('\n## ', budget) : budget) : markdown;
  const tail = markdown.slice(head.length);
  const goal = 'Improve the wording of this FM-1 firmware documentation for musicians: clearer, friendlier sentences. Keep every fact, number, control name, link, image and the markdown structure (front-matter, headings, lists, tables) exactly. Do not add features or claims. Do not call any tools. Reply with only the rewritten markdown.\n\n' + head;
  const started = await callTool<{ taskId: string }>('agent.startTask', { goal: goal.slice(0, 4000), role: 'coding' });
  const deadline = Date.now() + 240_000;
  while (Date.now() < deadline) {
    if (signal.cancelled) { void invokeTool('agent.cancelTask', { taskId: started.taskId }); throw new Error('cancelled'); }
    await new Promise((r) => setTimeout(r, 1500));
    const t = await callTool<{ status: string; result?: unknown; blocker?: unknown }>('agent.getTask', { taskId: started.taskId });
    if (t.status === 'done') {
      const r = t.result as string | { summary?: string; text?: string; answer?: string } | undefined;
      const text = typeof r === 'string' ? r : r?.text ?? r?.answer ?? r?.summary ?? '';
      const md = text.replace(/^```(?:markdown|md)?\s*\n/, '').replace(/\n```\s*$/, '').trim();
      if (!md) throw new Error('The model returned no text.');
      return `${md}\n${tail}`;
    }
    if (t.status === 'failed' || t.status === 'blocked') throw new Error(`The assistant task ${t.status}${t.blocker ? `: ${JSON.stringify(t.blocker).slice(0, 200)}` : ''}`);
  }
  void invokeTool('agent.cancelTask', { taskId: started.taskId });
  throw new Error('The local model did not answer within 4 minutes.');
}

/** Dock panel "docs.project": the open project's generated documentation. */
export function ProjectDocsPanel() {
  const { open, revision } = useProjectMeta();
  const visible = usePanelVisible();
  const [kind, setKind] = useState<ProjectDocKind>('manual');
  const [gen, setGen] = useState<Generated | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [polish, setPolish] = useState<{ state: 'running' | 'review'; text?: string; error?: string } | null>(null);
  const [agentAvailable, setAgentAvailable] = useState(false);
  const cancel = useRef({ cancelled: false });
  const generatedAt = useRef<number | null>(null);
  useEffect(() => { void getBridge().listTools().then((t) => setAgentAvailable(t.some((x) => x.name === 'agent.startTask')), () => setAgentAvailable(false)); }, []);
  const generate = useCallback(async (k: ProjectDocKind) => {
    setBusy(true); setError(null); setPolish(null);
    const r = await invokeTool<Generated>('docs.generateProject', { kind: k, screenshots: true, includeImages: true });
    setBusy(false);
    if (r.ok) { setGen(r.data); generatedAt.current = revision; } else { setGen(null); setError(`${r.error.message}${r.error.hint ? ` — ${r.error.hint}` : ''}`); }
  }, [revision]);
  useEffect(() => { if (open && visible && !busy && (!gen || gen.kind !== kind)) void generate(kind); }, [open, visible, kind]); // eslint-disable-line react-hooks/exhaustive-deps
  const doc = useMemo(() => (gen ? buildDocModel(gen.markdown, { id: `project-${gen.kind}`, kind: gen.docKind, title: gen.title }) : null), [gen]);
  if (!open) return <div className="fm-panel" data-testid="project-docs"><EmptyState icon={<BookOpen size={22} />} title="No project open">Open a project to generate its manual, pitch, controls card and how-to guides.</EmptyState></div>;
  const stale = generatedAt.current !== null && generatedAt.current !== revision;
  const polished = !!gen && gen.markdown.includes('<!-- polished -->');
  const source: DocSource | null = gen ? (polished ? { type: 'markdown', markdown: gen.markdown, kind: gen.docKind, title: gen.title, id: `${gen.kind}-polished` } : { type: 'project', id: gen.kind, screenshots: true }) : null;
  const startPolish = () => {
    if (!gen) return;
    cancel.current = { cancelled: false };
    setPolish({ state: 'running' });
    polishWithAgent(gen.markdown, cancel.current).then((text) => setPolish({ state: 'review', text }), (e: Error) => setPolish(e.message === 'cancelled' ? null : { state: 'review', error: e.message }));
  };
  const kindSelect = (
    <Select<ProjectDocKind>
      value={kind} data-testid="project-docs-kind" aria-label="Document" title="Which document to generate from the open project"
      options={PROJECT_DOC_KINDS.map((k) => ({ value: k, label: KIND_LABEL[k] }))} onChange={(k) => setKind(k)}
    />
  );
  const actions = (
    <>
      <Button data-testid="project-docs-generate" icon={<Wand2 size={14} />} disabled={busy} title="Regenerate from the current project (deterministic)" onClick={() => void generate(kind)}>{busy ? 'Generating…' : stale ? 'Regenerate (project changed)' : 'Regenerate'}</Button>
      <Button data-testid="project-docs-polish" icon={<Sparkles size={14} />} disabled={!gen || !agentAvailable || polish?.state === 'running'} title={agentAvailable ? 'Optional: let the local model improve the wording. You review the changes as a diff and accept or discard them.' : 'Needs the assistant (agent tools are not available)'} onClick={startPolish}>Polish wording…</Button>
    </>
  );
  return (
    <div className="fm-panel fmdp" data-testid="project-docs" data-kind={kind} data-busy={busy ? 'true' : 'false'}>
      {polish ? (
        <div className="fmdp-polish" data-testid="project-docs-polish-review">
          {polish.state === 'running' ? (
            <div className="fmdp-polish-head"><span>The local model is polishing the wording… (optional step; nothing changes until you accept)</span><Button title="Stop the polish task" onClick={() => { cancel.current.cancelled = true; setPolish(null); }}>Cancel</Button></div>
          ) : polish.error ? (
            <div className="fmdp-polish-head is-error"><span>Polish failed: {polish.error}</span><Button title="Close this message" onClick={() => setPolish(null)}>Close</Button></div>
          ) : (
            <>
              <div className="fmdp-polish-head"><span>Review the suggested wording. Removed lines are red, added lines green.</span>
                <Button variant="primary" data-testid="project-docs-polish-accept" title="Use the polished wording for preview and export" onClick={() => { setGen((g) => (g ? { ...g, markdown: `${polish.text!.trimEnd()}\n<!-- polished -->\n` } : g)); setPolish(null); }}>Accept</Button>
                <Button title="Keep the deterministic text" onClick={() => setPolish(null)}>Discard</Button>
              </div>
              <pre className="fmdp-diff fm-scroll">{lineDiff(gen!.markdown, polish.text!).filter((l, i, all) => l.op !== ' ' || all.slice(Math.max(0, i - 2), i + 3).some((n) => n.op !== ' ')).map((l, i) => <div key={i} className={`fmdp-diff-${l.op === '+' ? 'add' : l.op === '-' ? 'del' : 'ctx'}`}>{l.op} {l.text}</div>)}</pre>
            </>
          )}
        </div>
      ) : null}
      {error ? <EmptyState title="Could not generate the document" actions={kindSelect}>{error}</EmptyState>
        : doc && gen ? <DocView doc={doc} source={source} images={gen.images} testId="project-docs-view" toolbarStart={kindSelect} toolbarEnd={actions} status={gen.warnings?.length ? <span className="fmdv-warn">{gen.warnings.join(' · ')}</span> : polished ? <span className="fmdv-ok">Polished wording accepted (regenerate to return to the deterministic text)</span> : null} />
        : <div className="fmdv-loading fm-muted">{busy ? 'Generating…' : 'Preparing…'} {kindSelect}</div>}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// registration
// ---------------------------------------------------------------------------------------------

/** Register the docs dialogs, panels and commands. */
export function registerDocsUi(): void {
  registerDialog('docs.styles',{title:'Documentation styles',component:DocumentationStyleLibrary,width:1300,height:880});
  registerCommand({id:'docs.openStyles',title:'Documentation styles',group:'Help',run:()=>useDialog.getState().show('docs.styles')});
  registerDialog('docs.changelog', { title: 'Changelog', component: ChangelogViewer, width: 1280, height: 860 });
  registerDialog('docs.browser', { title: 'Documentation', component: DocsBrowser, width: 1320, height: 880 });
  registerPanels([
    { id: 'docs.viewer', title: 'Documentation', component: DocsPanel, location: 'center', workspaces: '*', order: 950 },
    { id: 'docs.project', title: 'Project docs', component: ProjectDocsPanel, location: 'center', workspaces: ['testing', 'deployment'], order: 940 },
  ]);
  registerCommand({ id: 'docs.openChangelog', title: 'Changelog', group: 'Help', separator: true, run: () => useDialog.getState().show('docs.changelog') });
  registerCommand({ id: 'docs.openDocumentation', title: 'Documentation', group: 'Help', keys: 'F1', run: () => useDialog.getState().show('docs.browser') });
  // "/" focuses the search box of a feature-index document shown in a dock panel (inside dialogs the
  // document handles "/" itself, because dialogs keep keys away from global shortcuts)
  registerCommand({
    id: 'docs.focusSearch', title: 'Search the documentation', group: 'Help', keys: '/', hidden: true,
    when: () => typeof document !== 'undefined' && !!document.querySelector('.fm-dock .fmd-index-search'),
    run: () => { const el = document.querySelector<HTMLInputElement>('.fm-dock .fmd-index-search'); el?.focus(); el?.select(); },
  });
}

/** Stylesheet of the docs package: every style's CSS plus the viewer chrome. */
export const docsCss = `${BASE_CSS}
${listDocStyles().map((s) => s.exportCss).join('\n')}
.fmdv { display: flex; flex-direction: column; height: 100%; min-height: 0; min-width: 0; }
.fmdv-toolbar { display: flex; align-items: center; gap: 6px; padding: 6px 8px; border-bottom: 1px solid var(--fm-border); background: var(--fm-panel); flex: none; flex-wrap: wrap; }
.fmdv-toolbar .fm-select { max-width: 280px; }
.fmdv-search { width: 220px; height: 26px; }
.fmdv-count { font-size: var(--fm-font-size-sm); white-space: nowrap; }
.fmdv-status { display: flex; gap: 14px; flex-wrap: wrap; padding: 4px 10px; font-size: var(--fm-font-size-sm); color: var(--fm-muted); border-bottom: 1px solid var(--fm-border); background: var(--fm-panel-2); flex: none; }
.fmdv-ok { color: var(--fm-ok); }
.fmdv-warn { color: var(--fm-warn); }
.fmdv-main { flex: 1 1 0; min-height: 0; display: flex; }
.fmdv-outline { flex: none; width: 210px; overflow: auto; border-right: 1px solid var(--fm-border); padding: 8px 0; background: var(--fm-panel); }
.fmdv-outline-item { display: block; width: 100%; text-align: left; background: none; border: 0; color: var(--fm-text); font: inherit; font-size: var(--fm-font-size-sm); padding: 3px 12px; cursor: pointer; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.fmdv-outline-item.is-l3 { padding-left: 24px; color: var(--fm-muted); }
.fmdv-outline-item:hover { background: var(--fm-panel-2); color: var(--fm-text-strong); }
.fmdv-body { flex: 1 1 0; min-width: 0; overflow: auto; background: #2b2d31; user-select: text; }
.fmdv-body > .fmd-root { min-height: 100%; }
.fmdv-loading { padding: 24px; display: flex; gap: 10px; align-items: center; }
.fmdv-panel { height: 100%; }
.fm-modal-body > .fmdv, .fm-modal-body > .fmdb { height: 100%; }
.fmdb { display: flex; height: 100%; min-height: 0; }
.fmdb-list { flex: none; width: 220px; overflow: auto; border-right: 1px solid var(--fm-border); padding: 8px 0; background: var(--fm-panel); }
.fmdb-group { margin-bottom: 12px; }
.fmdb-group-title { font-size: 10px; letter-spacing: .08em; text-transform: uppercase; color: var(--fm-faint); padding: 4px 12px; }
.fmdb-item { display: block; width: 100%; text-align: left; border: 0; background: none; color: var(--fm-text); font: inherit; padding: 4px 12px; cursor: pointer; }
.fmdb-item:hover { background: var(--fm-panel-2); }
.fmdb-item.is-active { background: var(--fm-accent-soft); color: var(--fm-text-strong); box-shadow: inset 2px 0 0 var(--fm-accent); }
.fmdb-note { padding: 8px 12px; }
.fmdb-view { flex: 1 1 0; min-width: 0; min-height: 0; display: flex; flex-direction: column; }
.fmdp { display: flex; flex-direction: column; height: 100%; min-height: 0; }
.fmdp-polish { flex: none; max-height: 45%; display: flex; flex-direction: column; border-bottom: 1px solid var(--fm-border); background: var(--fm-panel-2); }
.fmdp-polish-head { display: flex; align-items: center; gap: 8px; padding: 6px 10px; }
.fmdp-polish-head > span { flex: 1; }
.fmdp-polish-head.is-error { color: var(--fm-danger); }
.fmdp-diff { margin: 0; padding: 6px 10px; overflow: auto; font-family: var(--fm-mono); font-size: 11px; white-space: pre-wrap; }
.fmdp-diff-add { color: var(--fm-ok); background: rgba(60, 180, 90, .10); }
.fmdp-diff-del { color: var(--fm-danger); background: rgba(220, 70, 70, .10); text-decoration: line-through; }
.fmdp-diff-ctx { color: var(--fm-muted); }
.fm-modal-body:has(> .fmdv), .fm-modal-body:has(> .fmdb) { padding: 0; overflow: hidden; }
`;

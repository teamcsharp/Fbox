/**
 * Documentation style registry and the built-in styles (operator directives OP-11 / OP-12 / OP-13).
 *
 * A style is a React component over the SAME DocModel plus a self-contained stylesheet (`exportCss`,
 * scoped under `.fmd-<id>`). Styles never fetch, never read the DOM during render and use only system
 * font stacks, so they render identically in the app, in `renderToStaticMarkup` (HTML / PDF export) and
 * in tests. Each display name says which documentation tradition the layout emulates; no text, logo,
 * image or font of those products is used.
 */
import { useMemo, useRef, useState, type ComponentType, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { Blocks, DocEnvContext, DocImage, DocLink, Inlines, type DocRenderEnv, type RenderMode } from './blocks';
import { inlineText, type Block, type Inline } from './markdown';
import {DocProfile} from './profiles';

/** Register a validated data-only custom style in either the renderer or HTML exporter. */
export function registerDocProfile(input:unknown):void {
  const p=DocProfile.parse(input), base=getDocStyle(p.base)!;
  const font=p.font==='mono'?'monospace':p.font==='serif'?'Georgia,serif':'system-ui,sans-serif';
  const css=`${base.exportCss}\n.fmd-${p.id} .fmd-root{background:${p.background};color:${p.foreground};font-family:${font};font-size:${p.fontSize}px}.fmd-${p.id} h1,.fmd-${p.id} h2,.fmd-${p.id} h3{color:${p.foreground}}.fmd-${p.id} a{color:${p.accent}}`;
  registerDocStyle({id:p.id,name:p.name,description:p.evidence.join(' '),kinds:['manual','reference','hotkeys','pitch','firmware-page'],exportCss:css,Component:(props)=><div className={`fmd-${p.id}`}><style>{css}</style><base.Component {...props}/></div>});
}
import { docCounts, firstSentence, itemMatches, queryTerms, summaryRest, type DocGroup, type DocItem, type DocKind, type DocModel } from './model';

/** Props every style component receives. */
export interface DocStyleProps {
  doc: DocModel;
  mode: RenderMode;
  resolveImage?: (src: string) => string | null;
  onLink?: (href: string) => void;
}

/** A registered documentation style. */
export interface DocStyle {
  /** Neutral id, e.g. "feature-index". */
  id: string;
  /** Display name naming the inspiration, e.g. "Feature index (Groove OS layout)". */
  name: string;
  description: string;
  /** Kinds this style is designed for (every style still renders every kind). */
  kinds: DocKind[];
  Component: ComponentType<DocStyleProps>;
  /** Stylesheet for this style, scoped under `.fmd-<id>`; inlined into exported HTML. */
  exportCss: string;
}

const styles = new Map<string, DocStyle>();

/** Register (or replace) a documentation style. */
export function registerDocStyle(style: DocStyle): void {
  if (!/^[a-z][a-z0-9-]{1,40}$/.test(style.id)) throw new Error(`Invalid doc style id "${style.id}"`);
  styles.set(style.id, style);
}
/** All registered styles in registration order. */
export function listDocStyles(): DocStyle[] {
  return [...styles.values()];
}
/** One style by id. */
export function getDocStyle(id: string): DocStyle | undefined {
  return styles.get(id);
}
/** The style a document kind opens in by default (the changelog opens in the ledger, OP-11). */
export function defaultStyleFor(kind: DocKind): string {
  return ({ changelog: 'ledger', manual: 'pdf-manual', reference: 'readable', hotkeys: 'hotkeys', pitch: 'firmware-card', 'firmware-page': 'firmware-card' } as const)[kind];
}

/** Wrap a style's markup with the render environment and the shared root class. */
function Root({ id, env, children, className, onKeyDown, label }: { id: string; env: DocRenderEnv; children: ReactNode; className?: string; onKeyDown?: (e: ReactKeyboardEvent<HTMLDivElement>) => void; label: string }) {
  return (
    <DocEnvContext.Provider value={env}>
      <div className={`fmd-root fmd-${id}${className ? ` ${className}` : ''}`} data-doc-style={id} tabIndex={env.mode === 'app' ? -1 : undefined} onKeyDown={onKeyDown} aria-label={label} role="document">
        {children}
      </div>
    </DocEnvContext.Provider>
  );
}
const envOf = (p: DocStyleProps): DocRenderEnv => ({ mode: p.mode, resolveImage: p.resolveImage, onLink: p.onLink });
const pad2 = (n: number) => String(n).padStart(2, '0');
const unitOf = (doc: DocModel) => doc.frontMatter.unit ?? (doc.kind === 'changelog' ? 'changes' : doc.kind === 'hotkeys' ? 'controls' : 'features');
const versionOf = (doc: DocModel) => doc.frontMatter.version ?? doc.releases[0]?.version ?? '';
const dateOf = (doc: DocModel) => doc.frontMatter.date ?? doc.releases.find((r) => r.date)?.date ?? '';
/** Entry text: the item's own markup when it has any, else its summary. */
function ItemText({ item }: { item: DocItem }) {
  return item.inline.length ? <Inlines nodes={item.inline} /> : <>{item.summary}</>;
}

/** Shared base stylesheet (every exported page includes it). */
export const BASE_CSS = `
.fmd-root { box-sizing: border-box; -webkit-font-smoothing: antialiased; text-rendering: optimizeLegibility; outline: none; }
.fmd-root *, .fmd-root *::before, .fmd-root *::after { box-sizing: border-box; }
.fmd-root img { max-width: 100%; height: auto; image-rendering: pixelated; }
.fmd-root a { color: inherit; }
.fmd-root code { font-family: ui-monospace, "SF Mono", "Cascadia Mono", Consolas, "Liberation Mono", monospace; font-size: .92em; }
.fmd-root pre.fmd-code { overflow: auto; padding: 12px 14px; border-radius: 4px; }
.fmd-root .fmd-table-wrap { overflow-x: auto; }
.fmd-root table.fmd-table { border-collapse: collapse; width: 100%; }
.fmd-root table.fmd-table th, .fmd-root table.fmd-table td { text-align: left; padding: 6px 10px; vertical-align: top; }
.fmd-root .fmd-figure { margin: 16px 0; }
.fmd-root .fmd-figure figcaption { font-size: .85em; opacity: .7; margin-top: 6px; }
.fmd-root .fmd-img-missing { display: inline-block; padding: 18px 12px; border: 1px dashed currentColor; opacity: .55; font-size: .85em; }
.fmd-root .fmd-num { margin-right: .5em; opacity: .6; font-variant-numeric: tabular-nums; }
.fmd-root li.fmd-task { list-style: none; }
.fmd-root li.fmd-task input { margin: 0 6px 0 -18px; }
.fmd-root .fmd-sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); }
`;

// =============================================================================================
// 1. ledger — OP-11 reference image: grey page, thin light type, version | date | feature columns
// =============================================================================================

function Ledger(p: DocStyleProps) {
  const { doc } = p;
  const isLog = doc.releases.length > 0;
  const bands = isLog
    ? doc.releases.map((r) => ({ id: r.id, a: r.version, b: r.date ?? 'unreleased', link: r.download, note: r.note, items: r.items }))
    : doc.groups.map((g) => ({ id: g.id, a: pad2(g.number), b: g.title, link: null, note: g.lead, items: g.items }));
  return (
    <Root id="ledger" env={envOf(p)} label={doc.title}>
      <header className="fmd-ledger-title">
        <h1>{doc.title}</h1>
        {doc.subtitle ? <p>{doc.subtitle}</p> : null}
      </header>
      <div className="fmd-ledger-head" aria-hidden="true">
        <span>{isLog ? 'OS' : 'section'}</span>
        <span>{isLog ? 'date' : 'title'}</span>
        <span />
        <span>{isLog ? 'new update features:' : 'contents:'}</span>
      </div>
      {bands.length === 0 ? <p className="fmd-ledger-empty">Nothing matches.</p> : null}
      {bands.map((band) => (
        <section key={band.id} id={band.id} className="fmd-ledger-band" data-release={isLog ? band.a : undefined}>
          <div className="fmd-ledger-row">
            <div className="fmd-ledger-version">
              <span className="fmd-ledger-big">{band.a}</span>
              {band.link ? <DocLink href={band.link.href} className="fmd-ledger-dl">{band.link.label}</DocLink> : null}
            </div>
            <div className="fmd-ledger-date"><span className="fmd-ledger-big">{band.b}</span>{band.note ? <span className="fmd-ledger-note"><Inlines nodes={band.note} /></span> : null}</div>
          </div>
          {band.items.length ? (
            <ul className="fmd-ledger-features">
              {band.items.map((it) => <li key={it.id} id={it.id} data-item-id={it.id}><ItemText item={it} /></li>)}
            </ul>
          ) : !isLog ? <div className="fmd-ledger-blocks"><Blocks blocks={doc.groups.find((g) => g.id === band.id)?.blocks.filter((b) => b !== doc.groups.find((g) => g.id === band.id)?.blocks.find((x) => x.t === 'paragraph')) ?? []} /></div> : null}
        </section>
      ))}
    </Root>
  );
}

const LEDGER_CSS = `
.fmd-ledger { background: #4a4a4a; color: #d4d4d4; font-family: "Helvetica Neue", "Segoe UI", "Segoe UI Light", Roboto, Arial, sans-serif; font-weight: 300; padding: 48px 56px 96px; min-height: 100%; letter-spacing: .01em; }
.fmd-ledger a { color: #e6e6e6; }
.fmd-ledger-title { margin-bottom: 40px; }
.fmd-ledger-title h1 { font-weight: 200; font-size: 15px; letter-spacing: .12em; text-transform: lowercase; margin: 0; color: #bdbdbd; }
.fmd-ledger-title p { margin: 6px 0 0; font-size: 13px; color: #a8a8a8; max-width: 60ch; }
.fmd-ledger-head { display: grid; grid-template-columns: 18% 22% 10% 1fr; font-size: 13px; color: #bdbdbd; padding-bottom: 14px; border-bottom: 1px solid rgba(235,235,235,.45); }
.fmd-ledger-band { border-bottom: 1px solid rgba(235,235,235,.45); padding: 26px 0 30px; }
.fmd-ledger-row { display: grid; grid-template-columns: 18% 32% 1fr; align-items: start; }
.fmd-ledger-big { display: block; font-size: 34px; font-weight: 200; line-height: 1.05; color: #ececec; font-variant-numeric: tabular-nums; }
.fmd-ledger-dl { display: inline-block; margin-top: 8px; font-size: 11px; color: #cfcfcf; text-decoration: underline; text-underline-offset: 3px; }
.fmd-ledger-note { display: block; margin-top: 10px; font-size: 12px; color: #b5b5b5; max-width: 42ch; line-height: 1.5; }
.fmd-ledger-features { margin: 22px 0 0 50%; padding: 0; list-style: none; columns: 3 160px; column-gap: 34px; font-size: 12.5px; line-height: 1.45; color: #d9d9d9; }
.fmd-ledger-features li { position: relative; padding-left: 14px; margin: 0 0 9px; break-inside: avoid; }
.fmd-ledger-features li::before { content: ""; position: absolute; left: 0; top: .5em; width: 5px; height: 5px; border-radius: 50%; background: #9c9c9c; }
.fmd-ledger-features code { color: #f0f0f0; }
.fmd-ledger-blocks { margin: 18px 0 0 50%; font-size: 13px; line-height: 1.55; }
.fmd-ledger-empty { padding: 30px 0; color: #bdbdbd; }
@media (max-width: 760px) { .fmd-ledger-features, .fmd-ledger-blocks { margin-left: 0; } .fmd-ledger-row { grid-template-columns: 40% 1fr; } }
`;

// =============================================================================================
// 2. feature-index — OP-12 "groove" reference image: near-black, search + "/" key, chips, numbered
//    groups, expandable hairline rows. Changelog entries are grouped by their area: prefix.
// =============================================================================================

const KIND_LINE: Record<DocKind, string> = { changelog: 'Every change, by area.', manual: 'Every feature at a glance.', reference: 'Every function, by family.', hotkeys: 'Every control at a glance.', pitch: 'What it does, at a glance.', 'firmware-page': 'Everything it does, at a glance.' };

function FeatureIndex(p: DocStyleProps) {
  const { doc, mode } = p;
  const [query, setQuery] = useState('');
  const [group, setGroup] = useState<string | null>(null);
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => new Set());
  const [countsOpen, setCountsOpen] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const live = mode === 'app';
  const unit = unitOf(doc);
  const total = docCounts(doc);
  const terms = queryTerms(query);
  const shown = useMemo(() => doc.groups
    .filter((g) => !group || g.id === group)
    .map((g) => ({ g, items: g.items.filter((it) => itemMatches(it, terms)) }))
    .filter((x) => !terms.length || x.items.length), [doc, group, terms.join(' ')]); // eslint-disable-line react-hooks/exhaustive-deps
  const shownItems = shown.reduce((n, x) => n + x.items.length, 0);
  const sample = [doc.groups[0]?.items[0]?.title, doc.groups[1]?.title, doc.groups[0]?.items[0]?.code].filter(Boolean).map((s) => String(s).split(/\s+/).slice(0, 2).join(' ')).join(', ');
  const toggle = (id: string) => setOpen((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const t = e.target as HTMLElement;
    const typing = t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable;
    if (e.key === '/' && !typing && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); e.stopPropagation(); searchRef.current?.focus(); searchRef.current?.select(); }
    else if (e.key === 'Escape' && t === searchRef.current && query) { e.preventDefault(); e.stopPropagation(); setQuery(''); }
  };
  const [head1, ...headRest] = doc.title.split(/\s*[—:]\s*/);
  const introText = doc.intro.map((b) => (b.t === 'paragraph' ? inlineText(b.c) : '')).join(' ');
  const second = headRest.join(' ') || (doc.subtitle && !introText.startsWith(doc.subtitle.replace(/…$/, '')) ? firstSentence(doc.subtitle, 64) : KIND_LINE[doc.kind]);
  return (
    <Root id="feature-index" env={envOf(p)} label={doc.title} onKeyDown={live ? onKeyDown : undefined}>
      <header className="fmd-fi-hero">
        <h1 className="fmd-fi-headline"><span>{head1}</span><span className="fmd-fi-headline-2">{second}</span></h1>
        {doc.intro.length ? <div className="fmd-fi-intro"><Blocks blocks={doc.intro.filter((b) => b.t === 'paragraph').slice(0, 2)} /></div> : null}
      </header>
      {live ? (
        <div className={`fmd-fi-counts${countsOpen ? ' is-open' : ''}`}>
          <button type="button" className="fmd-fi-label fmd-fi-counts-toggle" aria-expanded={countsOpen} title="Show or hide the number of entries per group" onClick={() => setCountsOpen((o) => !o)}>
            <span>{countsOpen ? '−' : '+'}</span> Counts at a glance
          </button>
          {countsOpen ? <ul className="fmd-fi-counts-list">{doc.groups.map((g) => <li key={g.id}><span>{g.title}</span><b>{g.items.length}</b></li>)}</ul> : null}
        </div>
      ) : (
        <details className="fmd-fi-counts"><summary className="fmd-fi-label">Counts at a glance</summary><ul className="fmd-fi-counts-list">{doc.groups.map((g) => <li key={g.id}><span>{g.title}</span><b>{g.items.length}</b></li>)}</ul></details>
      )}
      <div className="fmd-fi-controls">
        <div className="fmd-fi-searchcol">
          {live ? (
            <label className="fmd-fi-search">
              <input ref={searchRef} type="search" className="fmd-index-search" data-testid="fmd-index-search" value={query} placeholder={`Search: ${sample || 'name, code'}…`} aria-label={`Search ${unit}`} title={`Search ${unit} by name, code or description (press / to focus)`} spellCheck={false} onChange={(e) => setQuery(e.target.value)} />
              <kbd className="fmd-fi-key" aria-hidden="true">/</kbd>
            </label>
          ) : null}
          <div className="fmd-fi-label fmd-fi-counter" data-testid="fmd-index-counter">
            {terms.length || group ? `${shownItems} of ${total.items} ${unit} in ${shown.length} groups` : `${total.items} ${unit} in ${total.groups} groups`}
          </div>
        </div>
        <div className="fmd-fi-chips" role={live ? 'toolbar' : undefined} aria-label="Groups">
          {live ? (
            <>
              <button type="button" className={`fmd-fi-chip fmd-index-chip${group === null ? ' is-active' : ''}`} data-group="all" aria-pressed={group === null} title="Show every group" onClick={() => setGroup(null)}>All <span>{total.items}</span></button>
              {doc.groups.map((g) => (
                <button key={g.id} type="button" className={`fmd-fi-chip fmd-index-chip${group === g.id ? ' is-active' : ''}`} data-group={g.id} aria-pressed={group === g.id} title={`Show only ${g.title}`} onClick={() => setGroup(group === g.id ? null : g.id)}>{g.title} <span>{g.items.length}</span></button>
              ))}
              <span className="fmd-fi-spacer" />
              <button type="button" className="fmd-fi-chip fmd-fi-ghost" data-action="expand-all" title="Expand every row" onClick={() => { setOpen(new Set(doc.groups.flatMap((g) => g.items.map((i) => i.id)))); setHidden(new Set()); }}>Expand all</button>
              <button type="button" className="fmd-fi-chip fmd-fi-ghost" data-action="collapse-all" title="Collapse every row" onClick={() => setOpen(new Set())}>Collapse all</button>
            </>
          ) : doc.groups.map((g) => <a key={g.id} className="fmd-fi-chip" href={`#${g.id}`}>{g.title} <span>{g.items.length}</span></a>)}
        </div>
      </div>
      {shown.length === 0 ? <p className="fmd-fi-empty" data-testid="fmd-index-empty">No {unit} match “{query}”.</p> : null}
      {shown.map(({ g, items }) => <IndexGroup key={g.id} g={g} items={items} unit={unit} live={live} open={open} toggle={toggle} hidden={hidden.has(g.id)} onHide={() => setHidden((s) => { const n = new Set(s); if (n.has(g.id)) n.delete(g.id); else n.add(g.id); return n; })} />)}
    </Root>
  );
}

function IndexGroup({ g, items, unit, live, open, toggle, hidden, onHide }: { g: DocGroup; items: DocItem[]; unit: string; live: boolean; open: ReadonlySet<string>; toggle: (id: string) => void; hidden: boolean; onHide: () => void }) {
  // rows made from the section's own paragraphs already show its text: use the H2 as the headline and do
  // not repeat the paragraph above or below the rows (defect seen 2026-12-01)
  const textRows = g.itemsFrom === 'paragraphs' || g.itemsFrom === 'section';
  const lead = g.lead && !textRows ? inlineText(g.lead) : '';
  const headline = lead ? firstSentence(lead, 110) : g.title;
  const rest = lead && headline.length < lead.length ? lead.slice(headline.replace(/…$/, '').length).trim() : '';
  const extraBlocks = g.items.length === 0 && !textRows ? g.blocks : [];
  return (
    <section className="fmd-fi-group" id={g.id} data-group-id={g.id}>
      <div className="fmd-fi-group-head">
        <div className="fmd-fi-label fmd-fi-group-label">{pad2(g.number)} · {g.title}<br />{g.items.length} {unit}</div>
        <div className="fmd-fi-group-text">
          <h2>{headline}</h2>
          {rest ? <p>{rest}</p> : null}
          {live && g.items.length ? <button type="button" className="fmd-fi-chip fmd-fi-hide" title={hidden ? `Show the ${unit} of ${g.title}` : `Hide the ${unit} of ${g.title}`} aria-expanded={!hidden} onClick={onHide}>{hidden ? `+ Show the ${unit}` : `— Hide the ${unit}`}</button> : null}
        </div>
        {g.hero ? <div className="fmd-fi-hero-img"><DocImage src={g.hero.src} alt={g.hero.alt} /></div> : null}
      </div>
      {extraBlocks.length ? <div className="fmd-fi-blocks"><Blocks blocks={extraBlocks} /></div> : null}
      {hidden ? null : (
        <div className="fmd-fi-rows">
          {items.map((it) => live ? (
            <div key={it.id} id={it.id} className={`fmd-fi-row fmd-index-row${open.has(it.id) ? ' is-open' : ''}`} data-item-id={it.id}>
              <button type="button" className="fmd-fi-rowhead" aria-expanded={open.has(it.id)} title={open.has(it.id) ? 'Collapse' : 'Expand'} onClick={() => toggle(it.id)}>
                <span className="fmd-fi-code">{it.code}</span>
                <span className="fmd-fi-name">{it.title}</span>
                <span className="fmd-fi-desc">{summaryRest(it)}</span>
                <span className="fmd-fi-plus" aria-hidden="true">{open.has(it.id) ? '−' : '+'}</span>
              </button>
              {open.has(it.id) ? <RowBody item={it} /> : null}
            </div>
          ) : (
            <details key={it.id} id={it.id} className="fmd-fi-row" data-item-id={it.id}>
              <summary className="fmd-fi-rowhead"><span className="fmd-fi-code">{it.code}</span><span className="fmd-fi-name">{it.title}</span><span className="fmd-fi-desc">{summaryRest(it)}</span><span className="fmd-fi-plus" aria-hidden="true">+</span></summary>
              <RowBody item={it} />
            </details>
          ))}
        </div>
      )}
    </section>
  );
}

function RowBody({ item }: { item: DocItem }) {
  return (
    <div className="fmd-fi-rowbody">
      {item.body.length ? <Blocks blocks={item.body} /> : <p><ItemText item={item} /></p>}
      {item.meta ? <div className="fmd-fi-label">since {item.meta}</div> : null}
    </div>
  );
}

const MONO = 'ui-monospace, "SF Mono", "Cascadia Mono", Consolas, "Liberation Mono", monospace';
const FEATURE_INDEX_CSS = `
.fmd-feature-index { background: #111; color: #e9e9e9; font-family: "Inter", "Helvetica Neue", "Segoe UI", Roboto, Arial, sans-serif; padding: 56px 56px 120px; min-height: 100%; }
.fmd-fi-label { font-family: ${MONO}; font-size: 10.5px; letter-spacing: .14em; text-transform: uppercase; color: #8d8d8d; }
.fmd-fi-headline { font-weight: 200; font-size: 54px; line-height: 1.02; letter-spacing: -.02em; margin: 0 0 22px; color: #fff; max-width: 15em; }
.fmd-fi-headline span { display: block; }
.fmd-fi-headline-2 { color: #9a9a9a; }
.fmd-fi-intro { max-width: 62ch; color: #9b9b9b; font-size: 15px; line-height: 1.6; }
.fmd-fi-counts { margin: 34px 0 0; padding: 14px 0; border-top: 1px solid #2a2a2a; border-bottom: 1px solid #2a2a2a; }
.fmd-fi-counts summary, .fmd-fi-counts-toggle { cursor: pointer; background: none; border: 0; padding: 0; color: #8d8d8d; }
.fmd-fi-counts-toggle span { display: inline-block; width: 1.2em; color: #e9e9e9; }
.fmd-fi-counts-list { list-style: none; margin: 14px 0 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 6px 28px; font-family: ${MONO}; font-size: 11px; text-transform: uppercase; letter-spacing: .1em; color: #9b9b9b; }
.fmd-fi-counts-list li { display: flex; justify-content: space-between; border-bottom: 1px solid #1f1f1f; padding: 4px 0; }
.fmd-fi-counts-list b { color: #fff; font-weight: 400; }
.fmd-fi-controls { display: grid; grid-template-columns: minmax(220px, 300px) 1fr; gap: 28px; margin: 30px 0 46px; align-items: start; }
.fmd-fi-search { position: relative; display: block; }
.fmd-fi-search input { width: 100%; background: transparent; border: 1px solid #3a3a3a; color: #fff; font: 14px/1.2 inherit; font-family: inherit; padding: 11px 36px 11px 12px; border-radius: 0; outline: none; }
.fmd-fi-search input:focus { border-color: #d9d9d9; }
.fmd-fi-search input::placeholder { color: #6f6f6f; }
.fmd-fi-key { position: absolute; right: 10px; top: 50%; transform: translateY(-50%); font-family: ${MONO}; font-size: 11px; color: #8d8d8d; border: 1px solid #3a3a3a; padding: 1px 6px; }
.fmd-fi-counter { margin-top: 12px; }
.fmd-fi-chips { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.fmd-fi-chip { font-family: ${MONO}; font-size: 10.5px; letter-spacing: .12em; text-transform: uppercase; color: #cfcfcf; background: transparent; border: 1px solid #3a3a3a; padding: 6px 10px; cursor: pointer; text-decoration: none; border-radius: 0; line-height: 1.2; }
.fmd-fi-chip span { color: #7e7e7e; margin-left: 4px; }
.fmd-fi-chip:hover { border-color: #8d8d8d; color: #fff; }
.fmd-fi-chip.is-active { background: #f2f2f2; color: #111; border-color: #f2f2f2; }
.fmd-fi-chip.is-active span { color: #555; }
.fmd-fi-ghost { border-color: transparent; color: #9b9b9b; }
.fmd-fi-spacer { flex: 1; }
.fmd-fi-empty { color: #8d8d8d; padding: 30px 0; }
.fmd-fi-group { margin: 0 0 64px; }
.fmd-fi-group-head { display: grid; grid-template-columns: minmax(180px, 260px) 1fr auto; gap: 28px; padding-top: 18px; border-top: 1px solid #2a2a2a; margin-bottom: 22px; }
.fmd-fi-group-label { line-height: 1.7; }
.fmd-fi-group-text h2 { font-weight: 300; font-size: 28px; line-height: 1.18; margin: 0 0 12px; color: #fff; letter-spacing: -.01em; max-width: 26em; }
.fmd-fi-group-text p { color: #9b9b9b; max-width: 64ch; line-height: 1.6; margin: 0 0 16px; font-size: 14px; }
.fmd-fi-hero-img img { max-width: 260px; border: 1px solid #2a2a2a; }
.fmd-fi-blocks { margin-left: calc(min(260px, 30%) + 28px); color: #c8c8c8; line-height: 1.6; font-size: 14px; }
.fmd-fi-rows { border-top: 1px solid #2a2a2a; }
.fmd-fi-row { border-bottom: 1px solid #222; }
.fmd-fi-rowhead { display: grid; grid-template-columns: 54px minmax(140px, 28%) 1fr 28px; gap: 16px; align-items: baseline; width: 100%; background: none; border: 0; color: inherit; font: inherit; text-align: left; padding: 13px 0; cursor: pointer; list-style: none; }
.fmd-fi-rowhead::-webkit-details-marker { display: none; }
.fmd-fi-rowhead:hover .fmd-fi-name { color: #fff; }
.fmd-fi-rowhead:focus-visible { outline: 1px solid #8d8d8d; outline-offset: 2px; }
.fmd-fi-code { font-family: ${MONO}; font-size: 10.5px; letter-spacing: .1em; color: #7e7e7e; }
.fmd-fi-name { font-weight: 600; font-size: 14px; color: #ececec; }
.fmd-fi-name::first-letter { text-transform: uppercase; }
.fmd-fi-desc { color: #8f8f8f; font-size: 13.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
.fmd-fi-plus { text-align: right; color: #bdbdbd; font-size: 18px; line-height: 1; }
.fmd-fi-rowbody { padding: 0 0 18px calc(54px + 16px); color: #c3c3c3; font-size: 14px; line-height: 1.6; max-width: 90ch; }
.fmd-fi-rowbody .fmd-fi-label { margin-top: 8px; }
.fmd-feature-index table.fmd-table th, .fmd-feature-index table.fmd-table td { border-bottom: 1px solid #2a2a2a; }
.fmd-feature-index pre.fmd-code { background: #1b1b1b; }
@media print { .fmd-feature-index { background: #fff; color: #111; } .fmd-fi-headline, .fmd-fi-name, .fmd-fi-group-text h2 { color: #111; } details.fmd-fi-row > .fmd-fi-rowbody { display: block; } }
`;

// =============================================================================================
// 3. pdf-manual — printable manual: cover, contents, numbered chapters, page-like sheets, print CSS
// =============================================================================================

function PdfManual(p: DocStyleProps) {
  const { doc } = p;
  const isLog = doc.releases.length > 0;
  const chapters = isLog
    ? doc.releases.map((r, i) => ({ id: r.id, n: i + 1, title: `Version ${r.version}`, sub: r.date ?? 'unreleased', body: null as Block[] | null, items: r.items, note: r.note }))
    : doc.groups.map((g) => ({ id: g.id, n: g.number, title: g.title, sub: '', body: g.blocks, items: [] as DocItem[], note: null }));
  const numbering = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of chapters) {
      let k = 0;
      for (const b of c.body ?? []) if (b.t === 'heading' && b.level === 3) map.set(b.id, `${c.n}.${++k}`);
    }
    return map;
  }, [doc]); // eslint-disable-line react-hooks/exhaustive-deps
  const version = versionOf(doc);
  const date = dateOf(doc);
  const kindLabel = ({ changelog: 'Release history', manual: 'User manual', reference: 'Reference manual', hotkeys: 'Controls reference', pitch: 'Product overview', 'firmware-page': 'Firmware sheet' } as const)[doc.kind];
  return (
    <Root id="pdf-manual" env={envOf(p)} label={doc.title}>
      <section className="fmd-page fmd-cover">
        <div className="fmd-cover-kind">{kindLabel}</div>
        <h1 className="fmd-cover-title">{doc.title}</h1>
        {doc.subtitle ? <p className="fmd-cover-sub">{doc.subtitle}</p> : null}
        <div className="fmd-cover-meta">{[version && `Version ${version}`, date].filter(Boolean).join(' · ')}</div>
      </section>
      <section className="fmd-page fmd-contents" id="contents">
        <h2 className="fmd-page-h">Contents</h2>
        <ol className="fmd-toc">
          {chapters.map((c) => (
            <li key={c.id}>
              <DocLink href={`#${c.id}`}><span className="fmd-toc-n">{c.n}</span><span className="fmd-toc-t">{c.title}</span><span className="fmd-toc-dots" /><span className="fmd-toc-p">{c.n + 2}</span></DocLink>
            </li>
          ))}
        </ol>
        {doc.intro.length ? <div className="fmd-manual-intro"><h3>About this document</h3><Blocks blocks={doc.intro} /></div> : null}
        <footer className="fmd-page-foot"><span>{doc.title}</span><span>2</span></footer>
      </section>
      {chapters.map((c) => (
        <section key={c.id} id={c.id} className="fmd-page fmd-chapter">
          <header className="fmd-page-run"><span>{doc.title}</span><span>{c.n} · {c.title}</span></header>
          <div className="fmd-chapter-n">{c.n}</div>
          <h2 className="fmd-chapter-t">{c.title}</h2>
          {c.sub ? <div className="fmd-chapter-sub">{c.sub}</div> : null}
          {c.note ? <p className="fmd-chapter-note"><Inlines nodes={c.note} /></p> : null}
          <div className="fmd-chapter-body">
            {c.body ? <Blocks blocks={c.body} number={(id) => numbering.get(id)} /> : (
              <ul>{c.items.map((it) => <li key={it.id} id={it.id}><ItemText item={it} /></li>)}</ul>
            )}
          </div>
          <footer className="fmd-page-foot"><span>{doc.title}</span><span>{c.n + 2}</span></footer>
        </section>
      ))}
    </Root>
  );
}

const PDF_MANUAL_CSS = `
.fmd-pdf-manual { background: #8a8d93; padding: 32px 0 64px; min-height: 100%; font-family: "Helvetica Neue", "Segoe UI", Roboto, Arial, sans-serif; color: #1d1d1f; counter-reset: page; }
.fmd-page { position: relative; width: 210mm; max-width: calc(100% - 32px); min-height: 297mm; margin: 0 auto 28px; background: #fff; padding: 26mm 22mm 28mm; box-shadow: 0 2px 14px rgba(0,0,0,.35); font-size: 10.5pt; line-height: 1.55; }
.fmd-cover { display: flex; flex-direction: column; justify-content: center; padding-bottom: 60mm; background: #fff; border-top: 14mm solid #1d1d1f; }
.fmd-cover-kind { font-size: 9pt; letter-spacing: .22em; text-transform: uppercase; color: #6e6e73; margin-bottom: 8mm; }
.fmd-cover-title { font-size: 40pt; line-height: 1.04; font-weight: 700; letter-spacing: -.02em; margin: 0 0 6mm; }
.fmd-cover-sub { font-size: 14pt; color: #424245; max-width: 32em; margin: 0 0 10mm; font-weight: 300; }
.fmd-cover-meta { font-size: 10pt; color: #6e6e73; border-top: 1px solid #d2d2d7; padding-top: 4mm; }
.fmd-page-h { font-size: 22pt; font-weight: 700; margin: 0 0 10mm; }
.fmd-toc { list-style: none; padding: 0; margin: 0; }
.fmd-toc li a { display: flex; align-items: baseline; gap: 8px; text-decoration: none; padding: 2.2mm 0; border-bottom: 1px solid #ececf0; }
.fmd-toc-n { width: 2em; font-weight: 700; font-variant-numeric: tabular-nums; }
.fmd-toc-dots { flex: 1; border-bottom: 1px dotted #b0b0b8; transform: translateY(-3px); }
.fmd-toc-p { color: #6e6e73; font-variant-numeric: tabular-nums; }
.fmd-manual-intro { margin-top: 12mm; color: #424245; }
.fmd-manual-intro h3 { font-size: 11pt; text-transform: uppercase; letter-spacing: .12em; color: #6e6e73; }
.fmd-page-run { position: absolute; top: 10mm; left: 22mm; right: 22mm; display: flex; justify-content: space-between; font-size: 8pt; color: #86868b; letter-spacing: .04em; }
.fmd-page-foot { position: absolute; bottom: 10mm; left: 22mm; right: 22mm; display: flex; justify-content: space-between; font-size: 8pt; color: #86868b; border-top: 1px solid #ececf0; padding-top: 2mm; }
.fmd-chapter-n { font-size: 56pt; font-weight: 800; line-height: 1; color: #d2d2d7; }
.fmd-chapter-t { font-size: 24pt; margin: 2mm 0 2mm; letter-spacing: -.01em; }
.fmd-chapter-sub { color: #6e6e73; margin-bottom: 6mm; }
.fmd-chapter-note { font-style: italic; color: #424245; }
.fmd-chapter-body h3 { font-size: 13pt; margin: 7mm 0 2mm; }
.fmd-chapter-body h4 { font-size: 11pt; margin: 5mm 0 1mm; }
.fmd-chapter-body table.fmd-table { font-size: 9.5pt; margin: 3mm 0; }
.fmd-chapter-body table.fmd-table th { border-bottom: 1.5px solid #1d1d1f; font-weight: 600; }
.fmd-chapter-body table.fmd-table td { border-bottom: 1px solid #e5e5ea; }
.fmd-chapter-body pre.fmd-code { background: #f5f5f7; }
.fmd-chapter-body blockquote { margin: 4mm 0; padding: 2mm 5mm; border-left: 3px solid #1d1d1f; background: #f5f5f7; }
.fmd-chapter-body .fmd-figure img { border: 1px solid #d2d2d7; max-width: 60%; }
@page { size: A4; margin: 0; }
@media print {
  .fmd-pdf-manual { background: #fff; padding: 0; }
  .fmd-page { box-shadow: none; margin: 0; max-width: none; width: auto; min-height: 297mm; break-after: page; page-break-after: always; }
  .fmd-page:last-child { break-after: auto; page-break-after: auto; }
}
`;

// =============================================================================================
// 4. firmware-card — firmware-hub page style: hero, badges, pill actions, specs, features, install box
// =============================================================================================

const INSTALL_RE = /install|quick ?start|getting started|60 seconds|setup|flash/i;
const SPECS_RE = /spec|technical|at a glance|hardware/i;
const FEATURES_RE = /feature|highlight|what.?s new|headline/i;

/**
 * What the firmware hub can tell this style about a firmware it names: the maker's cached hero, logo and accent
 * colour (raster data URIs, in the app only — exported files never embed maker imagery) and a credit with the source.
 */
export interface FirmwareCardMedia { id: string; name: string; maker: string; hero: string | null; logo: string | null; accent: string | null; sourceUrl: string | null; credit: string }

/** Ask the hub (if it installed its lookup under Symbol.for('fm1box.firmwareMedia')) about a firmware name or id. */
function firmwareMedia(nameOrId: string): FirmwareCardMedia | null {
  const fn = (globalThis as Record<symbol, unknown>)[Symbol.for('fm1box.firmwareMedia')];
  if (typeof fn !== 'function' || !nameOrId.trim()) return null;
  try { return (fn as (n: string) => FirmwareCardMedia | null)(nameOrId) ?? null; } catch { return null; }
}

/** Firmwares a document references in a "Firmware | … | Role" table (the generated provenance section): name and role. */
function referencedFirmware(doc: DocModel): Array<{ name: string; role: string }> {
  const out: Array<{ name: string; role: string }> = [];
  const walk = (blocks: readonly Block[]): void => {
    for (const b of blocks) {
      if (b.t === 'table') {
        const head = b.head.map((h) => inlineText(h).trim().toLowerCase());
        const fi = head.indexOf('firmware');
        const ri = head.indexOf('role');
        if (fi < 0) continue;
        for (const row of b.rows) {
          const name = inlineText(row[fi] ?? []).trim();
          if (name && !out.some((x) => x.name === name)) out.push({ name, role: ri >= 0 ? inlineText(row[ri] ?? []).trim() : '' });
        }
      } else if (b.t === 'blockquote') walk(b.blocks);
      else if (b.t === 'list') for (const it of b.items) walk(it.blocks);
    }
  };
  walk(doc.intro);
  for (const g of doc.groups) walk(g.blocks);
  return out;
}

function FirmwareCard(p: DocStyleProps) {
  const { doc } = p;
  const app = p.mode === 'app';
  // The firmware this page is about (front matter `firmware: hub:felucca`) and the donor / base firmwares it names.
  const self = doc.frontMatter.firmware ? firmwareMedia(doc.frontMatter.firmware) : null;
  const donors = referencedFirmware(doc).map((r) => ({ ...r, media: firmwareMedia(r.name) })).filter((r): r is { name: string; role: string; media: FirmwareCardMedia } => !!r.media);
  const accentStyle = self?.accent && /^#[0-9a-f]{6}$/i.test(self.accent) ? ({ ['--fmd-fc-accent' as string]: self.accent } as CSSProperties) : undefined;
  const install = doc.groups.find((g) => INSTALL_RE.test(g.title));
  const specs = doc.groups.find((g) => SPECS_RE.test(g.title) && g.blocks.some((b) => b.t === 'table'));
  const featureGroup = doc.groups.find((g) => FEATURES_RE.test(g.title));
  const features: DocItem[] = featureGroup?.items ?? (doc.releases[0]?.items ?? doc.groups.flatMap((g) => g.items)).slice(0, 12);
  const rest = doc.groups.filter((g) => g !== install && g !== specs && g !== featureGroup);
  const badges = [...(doc.frontMatter.badges ?? '').split(',').map((b) => b.trim()).filter(Boolean), versionOf(doc) && `v${versionOf(doc).replace(/^v/, '')}`, doc.kind.replace('-', ' ')].filter(Boolean) as string[];
  const hero = doc.groups.find((g) => g.hero)?.hero ?? null;
  return (
    <Root id="firmware-card" env={envOf(p)} label={doc.title}>
      <header className="fmd-fc-hero" style={accentStyle}>
        {hero ? <div className="fmd-fc-shot"><DocImage src={hero.src} alt={hero.alt} /></div> : app && self && (self.hero || self.logo) ? (
          <figure className="fmd-fc-shot fmd-fc-maker-shot"><DocImage src={(self.hero ?? self.logo)!} alt={`${self.name} (picture by ${self.maker})`} /><figcaption>{self.sourceUrl ? <DocLink href={self.sourceUrl}>{self.credit}</DocLink> : self.credit}</figcaption></figure>
        ) : null}
        <div className="fmd-fc-heading">
          {app && self?.logo && self.hero ? <img className="fmd-fc-logo" src={self.logo} alt={`${self.name} logo`} title={self.credit} /> : null}
          <h1>{doc.title}</h1>
          {doc.subtitle ? <p className="fmd-fc-sub">{doc.subtitle}</p> : null}
          <div className="fmd-fc-badges">{badges.map((b) => <span key={b} className="fmd-fc-badge">{b}</span>)}</div>
          <div className="fmd-fc-pills">
            {install ? <DocLink href={`#${install.id}`} className="fmd-fc-pill is-primary">{/install|flash/i.test(install.title) ? 'Install' : 'Quick start'}</DocLink> : null}
            {featureGroup || features.length ? <DocLink href="#fmd-fc-features" className="fmd-fc-pill">Features</DocLink> : null}
            {rest[0] ? <DocLink href={`#${rest[0].id}`} className="fmd-fc-pill">Full manual</DocLink> : null}
          </div>
        </div>
      </header>
      <div className="fmd-fc-body" style={accentStyle}>
        <main className="fmd-fc-main">
          {features.length ? (
            <section id="fmd-fc-features" className="fmd-fc-section">
              <h2>{featureGroup?.title ?? (doc.releases.length ? `New in ${doc.releases[0]!.version}` : 'Features')}</h2>
              <ul className="fmd-fc-features">{features.map((it) => <li key={it.id} id={it.id}><strong>{it.title}</strong>{it.summary && it.summary !== it.title ? <span>{it.summary}</span> : null}</li>)}</ul>
            </section>
          ) : null}
          {doc.intro.length && !doc.releases.length ? <section className="fmd-fc-section"><Blocks blocks={doc.intro.filter((b) => !(b.t === 'paragraph' && inlineText(b.c).startsWith(doc.subtitle.replace(/…$/, '').slice(0, 30)) && doc.subtitle))} /></section> : null}
          {rest.map((g) => (
            <section key={g.id} id={g.id} className="fmd-fc-section">
              <h2>{g.title}</h2>
              {g.items.length && g.blocks.every((b) => b.t !== 'heading' || b.level !== 3) ? (
                <>
                  {g.lead ? <p className="fmd-fc-lead"><Inlines nodes={g.lead} /></p> : null}
                  <dl className="fmd-fc-entries">{g.items.map((it) => <div key={it.id} id={it.id}><dt>{it.title}</dt><dd>{it.summary === it.title ? '' : it.summary}</dd></div>)}</dl>
                </>
              ) : <Blocks blocks={g.blocks} />}
            </section>
          ))}
          {doc.releases.slice(1).map((r) => (
            <section key={r.id} id={r.id} className="fmd-fc-section">
              <h2>{r.version}{r.date ? <span className="fmd-fc-date"> · {r.date}</span> : null}</h2>
              <ul className="fmd-fc-features">{r.items.map((it) => <li key={it.id}><ItemText item={it} /></li>)}</ul>
            </section>
          ))}
        </main>
        <aside className="fmd-fc-aside">
          {specs ? <section id={specs.id} className="fmd-fc-box"><h3>{specs.title}</h3><Blocks blocks={specs.blocks} /></section> : (
            <section className="fmd-fc-box"><h3>At a glance</h3>
              <table className="fmd-table"><tbody>
                {[['Version', versionOf(doc)], ['Date', dateOf(doc)], ['Sections', String(doc.groups.length)], ['Entries', String(docCounts(doc).items)]].filter(([, v]) => v).map(([k, v]) => <tr key={k}><th>{k}</th><td>{v}</td></tr>)}
              </tbody></table>
            </section>
          )}
          {install ? <section id={install.id} className="fmd-fc-box fmd-fc-install"><h3>{install.title}</h3><Blocks blocks={install.blocks} /></section> : null}
          {donors.length ? (
            <section className="fmd-fc-box fmd-fc-donors" data-donors={donors.length}><h3>Built on</h3>
              <ul>{donors.map((d) => (
                <li key={d.name} data-firmware={d.media.id}>
                  {app && (d.media.logo ?? d.media.hero) ? <DocImage src={(d.media.logo ?? d.media.hero)!} alt={`${d.name} (by ${d.media.maker})`} className="fmd-fc-donor-img" /> : null}
                  <span><strong>{d.name}</strong>{d.role ? <em> · {d.role}</em> : null}<br /><small>{d.media.sourceUrl ? <DocLink href={d.media.sourceUrl}>{d.media.credit}</DocLink> : d.media.credit}</small></span>
                </li>
              ))}</ul>
              <p className="fmd-fc-credit-note">Names, logos and pictures belong to their makers and are shown only to identify the firmware{app ? '' : '; exported files do not include them'}.</p>
            </section>
          ) : null}
        </aside>
      </div>
    </Root>
  );
}

const FIRMWARE_CARD_CSS = `
.fmd-firmware-card { background: #fbfbfd; color: #1f1f24; font-family: "Inter", "Helvetica Neue", "Segoe UI", Roboto, Arial, sans-serif; padding: 40px 48px 80px; min-height: 100%; font-size: 14.5px; line-height: 1.6; }
.fmd-fc-hero { display: flex; gap: 32px; align-items: flex-end; padding-bottom: 26px; border-bottom: 1px solid #e3e1ea; }
.fmd-fc-shot img { width: 180px; border-radius: 6px; border: 1px solid #e3e1ea; background: #000; }
.fmd-fc-heading h1 { font-size: 40px; line-height: 1.1; margin: 0; padding-bottom: 8px; border-bottom: 3px solid var(--fmd-fc-accent, #7a5cc4); display: inline-block; letter-spacing: -.01em; }
.fmd-fc-sub { font-size: 17px; color: #55525f; margin: 12px 0 14px; max-width: 46em; }
.fmd-fc-badges { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 16px; }
.fmd-fc-badge { font-size: 11px; font-weight: 600; letter-spacing: .04em; text-transform: uppercase; color: #5b4796; background: #efeaf9; border-radius: 999px; padding: 3px 10px; }
.fmd-fc-pills { display: flex; gap: 8px; flex-wrap: wrap; }
.fmd-fc-pill { display: inline-block; border: 1px solid #c9c2dd; border-radius: 999px; padding: 6px 16px; text-decoration: none; font-weight: 600; font-size: 13px; color: #3c3557; }
.fmd-fc-pill.is-primary { background: var(--fmd-fc-accent, #7a5cc4); border-color: var(--fmd-fc-accent, #7a5cc4); color: #fff; }
.fmd-fc-body { display: grid; grid-template-columns: minmax(0, 1fr) 300px; gap: 40px; margin-top: 30px; }
.fmd-fc-section { margin-bottom: 34px; }
.fmd-fc-section h2 { font-size: 20px; margin: 0 0 12px; padding-bottom: 6px; border-bottom: 1px solid #e3e1ea; }
.fmd-fc-date { color: #8a8696; font-weight: 400; font-size: 15px; }
.fmd-fc-features { list-style: none; padding: 0; margin: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 10px 22px; }
.fmd-fc-features li { padding-left: 16px; position: relative; }
.fmd-fc-features li::before { content: ""; position: absolute; left: 0; top: .62em; width: 6px; height: 6px; border-radius: 50%; background: var(--fmd-fc-accent, #7a5cc4); }
.fmd-fc-features strong { display: block; }
.fmd-fc-features span { color: #5f5b6b; font-size: 13.5px; }
.fmd-fc-lead { color: #55525f; }
.fmd-fc-entries { margin: 0; }
.fmd-fc-entries > div { display: grid; grid-template-columns: minmax(120px, 30%) 1fr; gap: 14px; padding: 6px 0; border-bottom: 1px dashed #ebe8f2; }
.fmd-fc-entries dt { font-family: ui-monospace, "SF Mono", "Cascadia Mono", Consolas, monospace; font-size: 12.5px; font-weight: 600; }
.fmd-fc-entries dd { margin: 0; color: #4c4957; }
.fmd-fc-box { background: #fff; border: 1px solid #e3e1ea; border-radius: 10px; padding: 16px 18px; margin-bottom: 18px; font-size: 13.5px; }
.fmd-fc-box h3 { margin: 0 0 10px; font-size: 13px; text-transform: uppercase; letter-spacing: .08em; color: #5b4796; }
.fmd-fc-box table.fmd-table th, .fmd-fc-box table.fmd-table td { padding: 4px 6px; border-bottom: 1px solid #f0eef5; }
.fmd-fc-install { border-color: var(--fmd-fc-accent, #7a5cc4); background: #f7f4fd; }
.fmd-fc-install ol { padding-left: 20px; }
.fmd-firmware-card pre.fmd-code { background: #f3f1f8; }
.fmd-firmware-card table.fmd-table th, .fmd-firmware-card table.fmd-table td { border-bottom: 1px solid #ece9f3; }
.fmd-fc-maker-shot { margin: 0; }
.fmd-fc-maker-shot img { width: 240px; max-height: 180px; object-fit: cover; }
.fmd-fc-maker-shot figcaption, .fmd-fc-credit-note { font-size: 11px; color: #8a8696; margin-top: 4px; }
.fmd-fc-logo { width: 56px; height: 56px; object-fit: contain; display: block; margin-bottom: 8px; }
.fmd-fc-donors ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 10px; }
.fmd-fc-donors li { display: flex; gap: 10px; align-items: center; }
.fmd-fc-donor-img { width: 40px; height: 40px; object-fit: contain; border-radius: 6px; background: #fff; border: 1px solid #ece9f3; flex: none; }
.fmd-fc-donors small a { color: inherit; }
@media (max-width: 900px) { .fmd-fc-body { grid-template-columns: 1fr; } }
`;

// =============================================================================================
// 5. hotkeys — controls reference grid: grouped cards of keycaps + actions
// =============================================================================================

function keyParts(title: string): string[] | null {
  if (title.length > 48) return null;
  const parts = title.split(/\s*\+\s*|\s+then\s+|\s*,\s*|\s+or\s+/).map((s) => s.replace(/\s*\([^)]*\)\s*$/, '').trim()).filter(Boolean);
  return parts.length ? parts.slice(0, 5) : null;
}

function Hotkeys(p: DocStyleProps) {
  const { doc } = p;
  const groups = doc.groups;
  return (
    <Root id="hotkeys" env={envOf(p)} label={doc.title}>
      <header className="fmd-hk-head">
        <div className="fmd-hk-kicker">Controls reference</div>
        <h1>{doc.title}</h1>
        {doc.subtitle ? <p>{doc.subtitle}</p> : null}
        <nav className="fmd-hk-nav">{groups.map((g) => <DocLink key={g.id} href={`#${g.id}`}>{g.title}</DocLink>)}</nav>
      </header>
      <div className="fmd-hk-grid">
        {groups.map((g) => (
          <section key={g.id} id={g.id} className="fmd-hk-card">
            <h2><span className="fmd-hk-n">{pad2(g.number)}</span>{g.title}</h2>
            {g.items.length ? (
              <ul className="fmd-hk-list">
                {g.items.map((it) => {
                  const keys = keyParts(it.title);
                  return (
                    <li key={it.id} id={it.id} data-item-id={it.id}>
                      <span className="fmd-hk-keys">{keys ? keys.map((k, i) => <kbd key={i}>{k}</kbd>) : <b>{it.title}</b>}</span>
                      <span className="fmd-hk-action">{it.summary === it.title ? '' : it.summary}</span>
                    </li>
                  );
                })}
              </ul>
            ) : <div className="fmd-hk-blocks"><Blocks blocks={g.blocks} /></div>}
          </section>
        ))}
      </div>
    </Root>
  );
}

const HOTKEYS_CSS = `
.fmd-hotkeys { background: #16181d; color: #e4e6eb; font-family: "Inter", "Helvetica Neue", "Segoe UI", Roboto, Arial, sans-serif; padding: 44px 48px 80px; min-height: 100%; }
.fmd-hk-kicker { font-family: ${MONO}; font-size: 11px; letter-spacing: .18em; text-transform: uppercase; color: #8b93a3; }
.fmd-hk-head h1 { font-size: 34px; font-weight: 700; margin: 6px 0 8px; letter-spacing: -.01em; }
.fmd-hk-head p { color: #a0a7b4; margin: 0 0 18px; max-width: 70ch; }
.fmd-hk-nav { display: flex; flex-wrap: wrap; gap: 6px 14px; padding-bottom: 22px; border-bottom: 1px solid #2a2e37; margin-bottom: 26px; }
.fmd-hk-nav a { font-size: 12.5px; color: #c9ced8; text-decoration: none; border-bottom: 1px dotted #5b6272; }
.fmd-hk-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(330px, 1fr)); gap: 18px; align-items: start; }
.fmd-hk-card { background: #1e2128; border: 1px solid #2a2e37; border-radius: 10px; padding: 14px 16px 10px; break-inside: avoid; }
.fmd-hk-card h2 { font-size: 14px; margin: 0 0 10px; display: flex; gap: 8px; align-items: baseline; text-transform: uppercase; letter-spacing: .08em; color: #f1f3f6; }
.fmd-hk-n { font-family: ${MONO}; font-size: 11px; color: #6f7686; }
.fmd-hk-list { list-style: none; margin: 0; padding: 0; }
.fmd-hk-list li { display: grid; grid-template-columns: minmax(110px, auto) 1fr; gap: 12px; align-items: baseline; padding: 6px 0; border-top: 1px solid #262a32; font-size: 13px; }
.fmd-hk-keys { display: flex; flex-wrap: wrap; gap: 4px; }
.fmd-hk-keys kbd { font-family: ${MONO}; font-size: 11px; font-weight: 600; color: #15171c; background: linear-gradient(#f4f5f7, #d9dce2); border-radius: 4px; padding: 2px 7px; box-shadow: 0 2px 0 #9aa0ab; white-space: nowrap; }
.fmd-hk-keys b { font-size: 12.5px; }
.fmd-hk-action { color: #b9bfcb; }
.fmd-hk-blocks { font-size: 13px; color: #c9ced8; line-height: 1.55; }
.fmd-hotkeys table.fmd-table th, .fmd-hotkeys table.fmd-table td { border-bottom: 1px solid #2a2e37; }
@media print { .fmd-hotkeys { background: #fff; color: #111; } .fmd-hk-card { background: #fff; border-color: #ccc; } .fmd-hk-action { color: #333; } }
`;

// =============================================================================================
// 6. readable — plain, comfortable article
// =============================================================================================

function Readable(p: DocStyleProps) {
  const { doc } = p;
  return (
    <Root id="readable" env={envOf(p)} label={doc.title}>
      <article className="fmd-rd-article">
        <h1>{doc.title}</h1>
        {doc.subtitle && doc.kind !== 'changelog' ? null : doc.subtitle ? <p className="fmd-rd-sub">{doc.subtitle}</p> : null}
        {doc.releases.length ? (
          <>
            {doc.intro.length ? <Blocks blocks={doc.intro} /> : null}
            {doc.releases.map((r) => (
              <section key={r.id} id={r.id}>
                <h2>{r.version}{r.date ? <span className="fmd-rd-date"> — {r.date}</span> : null}</h2>
                {r.download ? <p><DocLink href={r.download.href}>{r.download.label}</DocLink></p> : null}
                {r.note ? <blockquote><p><Inlines nodes={r.note} /></p></blockquote> : null}
                <ul>{r.items.map((it) => <li key={it.id} id={it.id}><ItemText item={it} /></li>)}</ul>
              </section>
            ))}
          </>
        ) : (
          <>
            <Blocks blocks={doc.intro} />
            {doc.groups.map((g) => <section key={g.id} id={g.id}><h2>{g.title}</h2><Blocks blocks={g.blocks} /></section>)}
          </>
        )}
      </article>
    </Root>
  );
}

// =============================================================================================
// 7. skiff-learn — OP-21: a tutorial "learn" layout modelled on the structure of Skiff's learn page
//    (illuminus5.github.io/skiff/learn): numbered chapters with an uppercase kicker and an underlined
//    title, a short "what you'll learn" lead, numbered step rows and keycap control labels. Original
//    CSS and palette; no text, fonts or images are copied (only generic condensed font fallbacks).
// =============================================================================================

/**
 * Skiff-learn style: chapters (H2 groups) as numbered lessons, items as numbered steps, inline code as
 * keycaps (write controls as `SHIFT`, `KNOB 1`). Changelogs render releases as chapters.
 *
 * @param p Style props (document, render mode, image resolver).
 * @returns The rendered document.
 */
function SkiffLearn(p: DocStyleProps) {
  const { doc } = p;
  const chapters = doc.releases.length
    ? doc.releases.map((r, i) => ({ id: r.id, n: i + 1, kicker: r.date ?? 'Release', title: r.version, lead: null as Inline[] | null, steps: r.items, blocks: [] as Block[] }))
    : doc.groups.map((g) => ({ id: g.id, n: g.number, kicker: g.items.length ? `${g.items.length} ${g.items.length === 1 ? 'step' : 'steps'}` : 'Read', title: g.title, lead: g.itemsFrom === 'paragraphs' || g.itemsFrom === 'section' ? null : g.lead, steps: g.items, blocks: g.items.length ? [] : g.blocks }));
  return (
    <Root id="skiff-learn" env={envOf(p)} label={doc.title}>
      <header className="fmd-sl-hero">
        <div className="fmd-sl-eyebrow">Learn</div>
        <h1>{doc.title}</h1>
        {doc.subtitle ? <p className="fmd-sl-sub">{doc.subtitle}</p> : null}
        {chapters.length ? (
          <nav className="fmd-sl-toc" aria-label="Chapters">
            {chapters.map((c) => <a key={c.id} href={`#${c.id}`} title={`Go to chapter ${pad2(c.n)}: ${c.title}`}><span>{pad2(c.n)}</span>{c.title}</a>)}
          </nav>
        ) : null}
      </header>
      {doc.intro.length && !doc.releases.length ? <div className="fmd-sl-intro"><Blocks blocks={doc.intro} /></div> : null}
      {chapters.map((c) => (
        <section key={c.id} id={c.id} className="fmd-sl-chapter">
          <div className="fmd-sl-num" aria-hidden="true">{pad2(c.n)}</div>
          <div className="fmd-sl-body">
            <div className="fmd-sl-kicker">{c.kicker}</div>
            <h2>{c.title}</h2>
            {c.lead ? <p className="fmd-sl-lead"><Inlines nodes={c.lead} /></p> : null}
            {c.steps.length ? (
              <ol className="fmd-sl-steps">
                {c.steps.map((it, i) => (
                  <li key={it.id} id={it.id}>
                    <span className="fmd-sl-step" aria-hidden="true">{i + 1}</span>
                    <div>
                      <h3>{it.title}</h3>
                      {it.body.length ? <Blocks blocks={it.body} /> : summaryRest(it) ? <p>{summaryRest(it)}</p> : null}
                      {it.meta ? <div className="fmd-sl-meta">since {it.meta}</div> : null}
                    </div>
                  </li>
                ))}
              </ol>
            ) : <Blocks blocks={c.blocks} />}
          </div>
        </section>
      ))}
    </Root>
  );
}

const SKIFF_LEARN_CSS = `
.fmd-skiff-learn { background: #f4f1ea; color: #1d1f24; font-family: "Inter Tight", "Inter", "Segoe UI", Roboto, Arial, sans-serif; padding: 40px 40px 120px; min-height: 100%; font-size: 16px; line-height: 1.6; }
.fmd-skiff-learn h1, .fmd-skiff-learn h2, .fmd-sl-num, .fmd-sl-kicker, .fmd-sl-eyebrow, .fmd-sl-toc span, .fmd-sl-step { font-family: "Barlow Condensed", "Roboto Condensed", "Arial Narrow", "Segoe UI", sans-serif; }
.fmd-sl-hero { max-width: 980px; margin: 0 auto 40px; }
.fmd-sl-eyebrow { text-transform: uppercase; letter-spacing: .18em; font-size: 13px; color: #d4502a; font-weight: 700; }
.fmd-skiff-learn h1 { font-size: 56px; line-height: 1; margin: 6px 0 12px; font-weight: 700; text-transform: uppercase; letter-spacing: .01em; }
.fmd-sl-sub { font-size: 19px; color: #4a4d55; max-width: 62ch; margin: 0 0 20px; }
.fmd-sl-toc { display: flex; flex-wrap: wrap; gap: 8px; }
.fmd-sl-toc a { display: inline-flex; gap: 8px; align-items: baseline; padding: 6px 12px; border: 1.5px solid #1d1f24; border-radius: 999px; color: #1d1f24; text-decoration: none; font-size: 14px; }
.fmd-sl-toc a:hover { background: #1d1f24; color: #f4f1ea; }
.fmd-sl-toc span { font-weight: 700; color: #d4502a; }
.fmd-sl-intro { max-width: 980px; margin: 0 auto 24px; }
.fmd-sl-chapter { max-width: 980px; margin: 0 auto; display: grid; grid-template-columns: 96px 1fr; gap: 24px; padding: 36px 0; border-top: 2px solid #1d1f24; }
.fmd-sl-num { font-size: 64px; line-height: .9; font-weight: 700; color: #d4502a; }
.fmd-sl-kicker { text-transform: uppercase; letter-spacing: .16em; font-size: 13px; font-weight: 700; color: #6b6e76; }
.fmd-skiff-learn h2 { font-size: 36px; line-height: 1.05; margin: 4px 0 14px; text-transform: uppercase; padding-bottom: 8px; border-bottom: 2px dashed #b9b3a6; }
.fmd-sl-lead { font-size: 17px; color: #3a3d44; margin: 0 0 16px; }
.fmd-sl-steps { list-style: none; margin: 0; padding: 0; counter-reset: none; }
.fmd-sl-steps > li { display: grid; grid-template-columns: 36px 1fr; gap: 14px; padding: 14px 0; border-bottom: 1px solid #ddd7cb; }
.fmd-sl-step { display: inline-flex; align-items: center; justify-content: center; width: 30px; height: 30px; border-radius: 50%; background: #1d1f24; color: #f4f1ea; font-weight: 700; font-size: 16px; }
.fmd-sl-steps h3 { margin: 2px 0 4px; font-size: 18px; }
.fmd-sl-steps p { margin: 0 0 6px; }
.fmd-sl-meta { font-size: 12px; color: #8a8d94; text-transform: uppercase; letter-spacing: .08em; }
.fmd-skiff-learn a { color: #b33f1c; }
.fmd-skiff-learn :not(pre) > code { display: inline-block; padding: 1px 7px; margin: 0 1px; border: 1.5px solid #1d1f24; border-bottom-width: 3px; border-radius: 5px; background: #fff; font: 600 13px/1.4 "Barlow Condensed", "Arial Narrow", sans-serif; text-transform: uppercase; letter-spacing: .04em; }
.fmd-skiff-learn pre.fmd-code { background: #1d1f24; color: #f4f1ea; border-radius: 8px; font-size: 14px; }
.fmd-skiff-learn table.fmd-table { font-size: 15px; background: #fff; border: 1.5px solid #1d1f24; }
.fmd-skiff-learn table.fmd-table th { background: #1d1f24; color: #f4f1ea; text-transform: uppercase; letter-spacing: .06em; font-size: 12px; }
.fmd-skiff-learn table.fmd-table td { border-bottom: 1px solid #ddd7cb; }
.fmd-skiff-learn blockquote { margin: 12px 0; padding: 10px 16px; background: #fff3ea; border-left: 4px solid #d4502a; }
@media (max-width: 760px) { .fmd-sl-chapter { grid-template-columns: 1fr; } .fmd-sl-num { font-size: 44px; } .fmd-skiff-learn h1 { font-size: 40px; } }
@media print { .fmd-skiff-learn { background: #fff; } .fmd-sl-toc { display: none; } }
`;

const READABLE_CSS = `
.fmd-readable { background: #fdfcfa; color: #232323; font-family: Charter, "Bitstream Charter", "Sitka Text", Cambria, Georgia, serif; padding: 48px 32px 96px; min-height: 100%; font-size: 17px; line-height: 1.65; }
.fmd-rd-article { max-width: 72ch; margin: 0 auto; }
.fmd-rd-article h1 { font-size: 2.1em; line-height: 1.15; margin: 0 0 .3em; }
.fmd-rd-sub { color: #666; font-size: 1.1em; margin-top: 0; }
.fmd-rd-article h2 { font-size: 1.45em; margin: 1.8em 0 .5em; padding-bottom: .2em; border-bottom: 1px solid #e6e2da; }
.fmd-rd-article h3 { font-size: 1.15em; margin: 1.4em 0 .4em; }
.fmd-rd-date { color: #8a8a8a; font-weight: 400; }
.fmd-readable a { color: #1f5fa8; }
.fmd-readable blockquote { margin: 1em 0; padding: .2em 1em; border-left: 3px solid #d8d2c4; color: #555; }
.fmd-readable pre.fmd-code { background: #f3f1ec; font-size: 14px; }
.fmd-readable table.fmd-table { font-size: 15px; }
.fmd-readable table.fmd-table th { border-bottom: 2px solid #d8d2c4; }
.fmd-readable table.fmd-table td { border-bottom: 1px solid #ebe7df; }
`;

// ---------------------------------------------------------------------------------------------

registerDocStyle({ id: 'ledger', name: 'Ledger (release-sheet layout)', description: 'Grey release sheet: version, date and a bulleted feature list flowing into columns. The default changelog style.', kinds: ['changelog', 'manual', 'reference'], Component: Ledger, exportCss: LEDGER_CSS });
registerDocStyle({ id: 'feature-index', name: 'Feature index (Groove OS layout)', description: 'Dark searchable index: “/” search, group chips with counts, numbered groups and expandable rows.', kinds: ['changelog', 'manual', 'reference', 'hotkeys'], Component: FeatureIndex, exportCss: FEATURE_INDEX_CSS });
registerDocStyle({ id: 'pdf-manual', name: 'Printable manual (PDF manual layout)', description: 'Paged manual with cover, contents and numbered chapters; prints and exports to PDF.', kinds: ['manual', 'reference', 'changelog', 'pitch'], Component: PdfManual, exportCss: PDF_MANUAL_CSS });
registerDocStyle({ id: 'firmware-card', name: 'Firmware page (Firmware Hub layout)', description: 'Product page: hero, badges, specs, feature list and an install box.', kinds: ['firmware-page', 'pitch', 'changelog'], Component: FirmwareCard, exportCss: FIRMWARE_CARD_CSS });
registerDocStyle({ id: 'hotkeys', name: 'Controls reference (H1 hotkeys layout)', description: 'Grid of control groups with keycaps and the action of each control.', kinds: ['hotkeys', 'reference'], Component: Hotkeys, exportCss: HOTKEYS_CSS });
registerDocStyle({ id: 'skiff-learn', name: 'Learn chapters (Skiff learn layout)', description: 'Tutorial layout: numbered chapters with kickers, numbered steps and keycap control labels (write controls as `SHIFT`).', kinds: ['manual', 'hotkeys', 'pitch', 'firmware-page', 'reference', 'changelog'], Component: SkiffLearn, exportCss: SKIFF_LEARN_CSS });
registerDocStyle({ id: 'readable', name: 'Readable (plain article)', description: 'Plain, comfortable reading layout of the markdown.', kinds: ['changelog', 'manual', 'reference', 'hotkeys', 'pitch', 'firmware-page'], Component: Readable, exportCss: READABLE_CSS });

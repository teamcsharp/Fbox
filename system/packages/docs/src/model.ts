/**
 * The document model every visual style renders. It is derived ONLY from markdown (plus the changelog
 * conventions of `@fm1box/editor` for changelog documents), so switching style never changes content:
 * styles choose a presentation of the same groups, items, releases and blocks.
 *
 *   H1 (or front-matter `title`)      → title; the first paragraph / front-matter `tagline` → subtitle
 *   H2 sections                       → groups (numbered 01, 02 …)
 *   H3 subsections / list items /     → items of a group (code "M6", bold name, one-line summary, body)
 *   table rows / paragraphs (in that preference; a section with none of these becomes one item, so
 *   index styles never show a group with 0 entries)
 *   changelog releases                → releases; changelog items are also grouped by their `area:` prefix
 */
import { parseChangelog, type ChangelogRelease, type InlineToken } from '@fm1box/editor';
import { blocksText, inlineText, outlineOf, parseInlines, parseMarkdown, slugify, type Block, type Inline } from './markdown';

/** Kinds of document the generators produce and the styles declare support for. */
export type DocKind = 'changelog' | 'manual' | 'reference' | 'hotkeys' | 'pitch' | 'firmware-page';
/** Every document kind, in menu order. */
export const DOC_KINDS: readonly DocKind[] = ['changelog', 'manual', 'reference', 'hotkeys', 'pitch', 'firmware-page'];

/** One feature / change / entry row. */
export interface DocItem {
  /** Stable anchor id. */
  id: string;
  /** Short code: first letter of the group + 1-based index ("M6"). */
  code: string;
  /** Bold name. */
  title: string;
  /** One-line description (plain text). */
  summary: string;
  /** Rich content shown when the row is expanded. */
  body: Block[];
  /** Inline rendering of the full entry (lists / changelog bullets keep their markup). */
  inline: Inline[];
  /** Id of the group it belongs to. */
  group: string;
  /** Extra label, e.g. the release version of a changelog entry. */
  meta?: string;
}

/** An H2 section (or a changelog area). */
export interface DocGroup {
  id: string;
  /** 1-based. */
  number: number;
  title: string;
  /** First paragraph of the section, if any. */
  lead: Inline[] | null;
  /** All blocks of the section (excluding its H2). */
  blocks: Block[];
  items: DocItem[];
  /** First image in the section (hero), if any. */
  hero: { src: string; alt: string } | null;
  /**
   * Where the items came from. "paragraphs" / "section": the rows already show the section's text, so
   * styles must not repeat the lead paragraph as a headline or the blocks below the group head.
   */
  itemsFrom?: 'h3' | 'list' | 'table' | 'paragraphs' | 'section' | 'changelog';
}

/** A changelog release in the document model. */
export interface DocRelease {
  id: string;
  version: string;
  date: string | null;
  download: { label: string; href: string } | null;
  note: Inline[] | null;
  items: DocItem[];
}

/** The style-independent document. */
export interface DocModel {
  id: string;
  kind: DocKind;
  title: string;
  subtitle: string;
  frontMatter: Record<string, string>;
  /** Blocks before the first H2 (title and subtitle paragraph removed). */
  intro: Block[];
  /** The whole body (H1 removed) for linear styles. */
  blocks: Block[];
  groups: DocGroup[];
  /** Changelog documents only (newest first). */
  releases: DocRelease[];
  outline: { id: string; level: number; text: string }[];
  /** The markdown source this model was built from. */
  markdown: string;
}

const tokensToInlines = (tokens: readonly InlineToken[]): Inline[] => tokens.map((t): Inline => {
  if (t.type === 'text') return { t: 'text', v: t.text };
  if (t.type === 'code') return { t: 'code', v: t.text };
  if (t.type === 'strong') return { t: 'strong', c: [{ t: 'text', v: t.text }] };
  if (t.type === 'em') return { t: 'em', c: [{ t: 'text', v: t.text }] };
  return { t: 'link', href: t.url, c: [{ t: 'text', v: t.text }] };
});

/** First sentence (or the whole string when short), at most `max` characters, never mid-word. */
export function firstSentence(text: string, max = 72): string {
  const t = text.replace(/\s+/g, ' ').trim();
  const m = /^(.{8,}?[.!?])(\s|$)/.exec(t);
  const s = m && m[1]!.length <= max ? m[1]! : t;
  if (s.length <= max) return s;
  const cut = s.slice(0, max);
  const sp = cut.lastIndexOf(' ');
  return `${(sp > max * 0.5 ? cut.slice(0, sp) : cut).replace(/[,;:\s—–-]+$/, '')}…`;
}

/** Split an entry into a name and a description: "**Name** — desc", "Name: desc", "Name — desc". */
export function splitEntry(inline: readonly Inline[]): { title: string; summary: string } {
  const text = inlineText(inline).replace(/\s+/g, ' ').trim();
  const first = inline[0];
  if (first && (first.t === 'strong' || first.t === 'code')) {
    const name = inlineText([first]).trim();
    const rest = text.slice(name.length).replace(/^\s*[—–:\-|]\s*/, '').trim();
    if (name) return { title: name, summary: rest || name };
  }
  const sep = /^(.{2,60}?)\s+[—–]\s+(.+)$/.exec(text) ?? /^([^:]{2,48}):\s+(.+)$/.exec(text);
  if (sep) return { title: sep[1]!.trim(), summary: sep[2]!.trim() };
  return { title: shortName(text), summary: text };
}

/** A short name for a free-text entry: the phrase before the first clause break (2–7 words), else its first words. */
export function shortName(text: string): string {
  const t = text.replace(/\s+/g, ' ').trim();
  const words = t.split(' ');
  if (words.length <= 7) return t.replace(/[.;:,]+$/, '');
  const m = /^(.+?)(?:,|;|:| — | – | \(| with | for | that | which | so | when | from | to | in | on | via | using )/.exec(t);
  const phrase = m?.[1]?.trim();
  const n = phrase ? phrase.split(' ').length : 0;
  if (phrase && n >= 2 && n <= 7) return phrase;
  return `${words.slice(0, 6).join(' ').replace(/[.,;:]+$/, '')}…`;
}

/** The part of a summary that the title does not already say (for one-line row descriptions). */
export function summaryRest(item: { title: string; summary: string }): string {
  const t = item.title.replace(/…$/, '').trim();
  if (item.summary === item.title) return '';
  if (t && item.summary.toLowerCase().startsWith(t.toLowerCase())) return item.summary.slice(t.length).replace(/^[\s,;:.!?—–-]+/, '').trim();
  return item.summary;
}

function codeFor(groupTitle: string, index: number): string {
  const letter = (groupTitle.match(/[A-Za-z0-9]/)?.[0] ?? 'X').toUpperCase();
  return `${letter}${index + 1}`;
}

function firstImage(blocks: readonly Block[]): { src: string; alt: string } | null {
  for (const b of blocks) {
    const inl = b.t === 'paragraph' || b.t === 'heading' ? b.c : null;
    if (inl) for (const n of inl) if (n.t === 'image') return { src: n.src, alt: n.alt };
  }
  return null;
}

/**
 * Items of a section and where they came from (see DocGroup.itemsFrom).
 *
 * Preference: H3 subsections, top-level list items, table rows, then paragraphs (each non-image
 * paragraph is a row: "**Name** — text" / "Name: text" splits, else a short name of its first phrase,
 * with following non-paragraph blocks such as code or quotes kept in that row's body). A section with
 * none of these (only code, images, …) becomes a single row named after the section.
 *
 * @param groupId Anchor id of the section.
 * @param groupTitle Its H2 text (row codes use its first letter).
 * @param blocks The section's blocks.
 * @returns Items and their source; empty only for an empty section.
 */
function sectionItems(groupId: string, groupTitle: string, blocks: readonly Block[]): { items: DocItem[]; from: NonNullable<DocGroup['itemsFrom']> } {
  const structured = itemsOf(groupId, groupTitle, blocks);
  if (structured.items.length) return structured;
  const items: DocItem[] = [];
  const paras = blocks.filter((b) => b.t === 'paragraph' && !b.c.every((n) => n.t === 'image'));
  if (paras.length) {
    let cur: { inline: Inline[]; body: Block[] } | null = null;
    const flush = () => {
      if (!cur) return;
      const { title, summary } = splitEntry(cur.inline);
      const code = codeFor(groupTitle, items.length);
      items.push({ id: `${groupId}-${code.toLowerCase()}`, code, title: title || groupTitle, summary: summary || title, body: cur.body.length > 1 ? cur.body : [], inline: cur.inline, group: groupId });
    };
    for (const b of blocks) {
      if (b.t === 'paragraph' && !b.c.every((n) => n.t === 'image')) { flush(); cur = { inline: b.c, body: [b] }; }
      else if (cur) cur.body.push(b);
    }
    flush();
    return { items, from: 'paragraphs' };
  }
  if (blocks.length) {
    const code = codeFor(groupTitle, 0);
    items.push({ id: `${groupId}-${code.toLowerCase()}`, code, title: groupTitle, summary: firstSentence(blocksText(blocks), 140) || groupTitle, body: [...blocks], inline: [{ t: 'text', v: groupTitle }], group: groupId });
    return { items, from: 'section' };
  }
  return { items, from: 'section' };
}

function itemsOf(groupId: string, groupTitle: string, blocks: readonly Block[]): { items: DocItem[]; from: NonNullable<DocGroup['itemsFrom']> } {
  const items: DocItem[] = [];
  const add = (title: string, summary: string, body: Block[], inline: Inline[], anchor?: string) => {
    const code = codeFor(groupTitle, items.length);
    items.push({ id: anchor ?? `${groupId}-${code.toLowerCase()}`, code, title, summary, body, inline, group: groupId });
  };
  // 1. H3 subsections
  if (blocks.some((b) => b.t === 'heading' && b.level === 3)) {
    let cur: { h: Extract<Block, { t: 'heading' }>; body: Block[] } | null = null;
    const flush = () => {
      if (!cur) return;
      const para = cur.body.find((b) => b.t === 'paragraph');
      const summary = para && para.t === 'paragraph' ? inlineText(para.c) : firstSentence(blocksText(cur.body), 140);
      add(cur.h.text, summary.replace(/\s+/g, ' ').trim(), cur.body, cur.h.c, cur.h.id);
    };
    for (const b of blocks) {
      if (b.t === 'heading' && b.level === 3) { flush(); cur = { h: b, body: [] }; }
      else if (cur) cur.body.push(b);
    }
    flush();
    return { items, from: 'h3' };
  }
  // 2. top-level list items
  const lists = blocks.filter((b): b is Extract<Block, { t: 'list' }> => b.t === 'list');
  if (lists.length) {
    for (const l of lists) for (const it of l.items) {
      const head = it.blocks[0];
      const inline = head && (head.t === 'paragraph' || head.t === 'heading') ? head.c : [];
      const { title, summary } = splitEntry(inline);
      if (!title) continue;
      add(title, summary, it.blocks.slice(head && head.t === 'paragraph' ? 1 : 0).length ? it.blocks : [], inline);
    }
    return { items, from: 'list' };
  }
  // 3. table rows: first cell is the name, the rest the description
  for (const b of blocks) {
    if (b.t !== 'table') continue;
    for (const r of b.rows) {
      const title = inlineText(r[0] ?? []).trim();
      if (!title) continue;
      const rest = r.slice(1).map((c) => inlineText(c).trim()).filter(Boolean);
      const inline: Inline[] = [{ t: 'strong', c: r[0] ?? [] }, ...(rest.length ? [{ t: 'text' as const, v: ` — ${rest.join(' · ')}` }] : [])];
      add(title, rest.join(' · ') || title, [], inline);
    }
  }
  return { items, from: 'table' };
}

/** Build the model from a product / generated markdown document. */
export function buildDocModel(markdown: string, opts: { id?: string; kind?: DocKind; title?: string } = {}): DocModel {
  const kind = (opts.kind ?? inferKind(markdown, opts.id)) as DocKind;
  if (kind === 'changelog') return buildChangelogModel(markdown, opts);
  const md = parseMarkdown(markdown);
  let blocks = md.blocks;
  let title = md.frontMatter.title ?? opts.title ?? '';
  const h1 = blocks.findIndex((b) => b.t === 'heading' && b.level === 1);
  if (h1 >= 0 && h1 === blocks.findIndex((b) => b.t === 'heading')) {
    const h = blocks[h1] as Extract<Block, { t: 'heading' }>;
    if (!md.frontMatter.title) title = h.text;
    blocks = [...blocks.slice(0, h1), ...blocks.slice(h1 + 1)];
  }
  const firstH2 = blocks.findIndex((b) => b.t === 'heading' && b.level <= 2);
  let intro = firstH2 < 0 ? blocks : blocks.slice(0, firstH2);
  let subtitle = md.frontMatter.tagline ?? md.frontMatter.subtitle ?? '';
  if (!subtitle) {
    const p = intro.find((b) => b.t === 'paragraph');
    if (p && p.t === 'paragraph' && !p.c.some((n) => n.t === 'image')) subtitle = firstSentence(inlineText(p.c), 160);
  }
  const groups: DocGroup[] = [];
  let cur: { h: Extract<Block, { t: 'heading' }>; body: Block[] } | null = null;
  const flush = () => {
    if (!cur) return;
    const lead = cur.body.find((b) => b.t === 'paragraph' && !b.c.every((n) => n.t === 'image'));
    const { items, from } = sectionItems(cur.h.id, cur.h.text, cur.body);
    groups.push({
      id: cur.h.id, number: groups.length + 1, title: cur.h.text, lead: lead && lead.t === 'paragraph' ? lead.c : null,
      blocks: cur.body, items, itemsFrom: from, hero: firstImage(cur.body),
    });
  };
  for (const b of firstH2 < 0 ? [] : blocks.slice(firstH2)) {
    if (b.t === 'heading' && b.level <= 2) { flush(); cur = { h: b, body: [] }; }
    else if (cur) cur.body.push(b);
  }
  flush();
  if (!title) title = opts.title ?? groups[0]?.title ?? 'Untitled';
  if (!groups.length && intro.length) {
    // a document without sections is one group, so index-like styles still have rows
    const id = slugify(title);
    const { items, from } = sectionItems(id, title, intro);
    groups.push({ id, number: 1, title, lead: null, blocks: intro, items, itemsFrom: from, hero: firstImage(intro) });
    intro = [];
  }
  return { id: opts.id ?? slugify(title), kind, title, subtitle, frontMatter: md.frontMatter, intro, blocks, groups, releases: [], outline: outlineOf(blocks), markdown };
}

/** Kind from front-matter `kind:`, the document id, or the presence of changelog release headings. */
export function inferKind(markdown: string, id?: string): DocKind {
  const fm = /^---\r?\n[\s\S]*?^kind:\s*([a-z-]+)\s*$/m.exec(markdown.slice(0, 2000));
  if (fm && (DOC_KINDS as readonly string[]).includes(fm[1]!)) return fm[1] as DocKind;
  if (id && /changelog/i.test(id)) return 'changelog';
  return 'manual';
}

const AREA_TITLES: Record<string, string> = {
  app: 'App and shell', security: 'Security', setup: 'Setup', assistant: 'Assistant', tools: 'Tools', project: 'Projects',
  screens: 'Screens', motion: 'Motion', dsp: 'Sound and DSP', budget: 'Resource budget', hub: 'Firmware hub', anatomy: 'Anatomy',
  composer: 'Composer', emulator: 'Emulator', device: 'Device', build: 'Build', export: 'Export', docs: 'Documentation', fix: 'Fixes',
  general: 'General',
};

/** Human title for a changelog area prefix. */
export function areaTitle(area: string): string {
  return AREA_TITLES[area] ?? area.charAt(0).toUpperCase() + area.slice(1);
}

/** Build the model of a changelog (docs/changelog.md conventions, see @fm1box/editor changelog.ts). */
export function buildChangelogModel(markdown: string, opts: { id?: string; title?: string } = {}): DocModel {
  const log = parseChangelog(markdown);
  const md = parseMarkdown(markdown);
  const byArea = new Map<string, DocItem[]>();
  const releases: DocRelease[] = log.releases.map((r: ChangelogRelease) => {
    const rid = `v${slugify(r.version)}`;
    const items = r.items.map((it, k): DocItem => {
      const area = it.area ?? 'general';
      const text = it.area ? it.text.replace(/^[^:]+:\s*/, '') : it.text;
      let inline = tokensToInlines(it.inline);
      if (it.area && inline[0]?.t === 'text') inline = [{ t: 'text', v: inline[0].v.replace(/^[^:]+:\s*/, '') }, ...inline.slice(1)];
      const { title } = splitEntry(parseInlines(text));
      const item: DocItem = { id: `${rid}-${k + 1}`, code: '', title, summary: text, body: [], inline, group: `area-${slugify(area)}`, meta: r.version };
      if (!byArea.has(area)) byArea.set(area, []);
      byArea.get(area)!.push(item);
      return item;
    });
    return {
      id: rid, version: r.version, date: r.date,
      download: r.download ? { label: r.download.label, href: r.download.url } : null,
      note: r.note ? tokensToInlines(r.note) : null, items,
    };
  });
  // groups: areas in first-appearance order (newest release first), codes per area
  const groups: DocGroup[] = [...byArea.entries()].map(([area, items], gi) => {
    const title = areaTitle(area);
    items.forEach((it, k) => { it.code = codeFor(title, k); });
    const versions = [...new Set(items.map((i) => i.meta))];
    return {
      id: `area-${slugify(area)}`, number: gi + 1, title, items, hero: null, blocks: [],
      lead: [{ t: 'text', v: `${items.length} change${items.length === 1 ? '' : 's'} to ${title.toLowerCase()} across ${versions.length} release${versions.length === 1 ? '' : 's'}.` }],
    };
  });
  const body = md.blocks.filter((b) => !(b.t === 'heading' && b.level === 1));
  return {
    id: opts.id ?? 'changelog', kind: 'changelog', title: log.title || opts.title || 'Changelog', subtitle: firstSentence(log.intro, 160),
    frontMatter: md.frontMatter, intro: log.intro ? [{ t: 'paragraph', c: parseInlines(log.intro) }] : [],
    blocks: body, groups, releases, outline: releases.map((r) => ({ id: r.id, level: 2, text: r.date ? `${r.version} — ${r.date}` : r.version })), markdown,
  };
}

/** Filter options shared by every viewer. */
export interface DocFilter {
  /** Free text: every whitespace-separated term must match (case-insensitive). */
  query?: string;
  /** Changelog: only this release version. */
  version?: string | null;
  /** Only this group id. */
  group?: string | null;
}

/** True when an item matches every term of the query. */
export function itemMatches(item: DocItem, terms: readonly string[]): boolean {
  if (!terms.length) return true;
  const hay = `${item.code} ${item.title} ${item.summary} ${item.meta ?? ''} ${blocksText(item.body)}`.toLowerCase();
  return terms.every((t) => hay.includes(t));
}

/** Split a search query into lower-case terms. */
export const queryTerms = (q: string | undefined): string[] => (q ?? '').toLowerCase().split(/\s+/).map((t) => t.trim()).filter(Boolean).slice(0, 12);

/**
 * Narrow a model (search, version, group). The result is still a complete model, so every style shows the
 * same filtered content. Groups without matching items are dropped only when a filter is active.
 */
export function filterDoc(doc: DocModel, f: DocFilter): DocModel {
  const terms = queryTerms(f.query);
  const version = f.version || null;
  const group = f.group || null;
  if (!terms.length && !version && !group) return doc;
  const keep = (it: DocItem) => itemMatches(it, terms) && (!version || it.meta === version || !it.meta) && (!group || it.group === group);
  const releases = doc.releases.filter((r) => !version || r.version === version).map((r) => ({ ...r, items: r.items.filter(keep) })).filter((r) => r.items.length || (!terms.length && !group));
  const groups = doc.groups
    .filter((g) => !group || g.id === group)
    .map((g) => {
      const items = g.items.filter(keep);
      const textHit = terms.length > 0 && !g.items.length && terms.every((t) => `${g.title} ${blocksText(g.blocks)}`.toLowerCase().includes(t));
      return { ...g, items, match: items.length > 0 || textHit || (!terms.length && (!version || doc.kind !== 'changelog')) };
    })
    .filter((g) => g.match)
    .map(({ match: _m, ...g }) => g);
  return { ...doc, releases, groups };
}

/** Counts used by headers ("140 FEATURES IN 14 GROUPS"). */
export function docCounts(doc: DocModel): { items: number; groups: number; releases: number } {
  return { items: doc.groups.reduce((n, g) => n + g.items.length, 0), groups: doc.groups.length, releases: doc.releases.length };
}

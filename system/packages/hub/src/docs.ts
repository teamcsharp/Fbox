/**
 * Firmware documentation helpers (pure): Markdown outline + safe block model for the reader, and a
 * deterministic comparison of two firmwares' documentation — section-level diff by heading plus a
 * side-by-side feature / controls table where headings match. No model is involved.
 *
 * Documentation is untrusted text: it is only ever parsed into plain strings, never into HTML.
 */

// ---------------------------------------------------------------------------------------------
// Markdown block model
// ---------------------------------------------------------------------------------------------

export type MdBlock =
  | { type: 'heading'; level: number; text: string; anchor: string; line: number }
  | { type: 'para'; text: string }
  | { type: 'code'; lang: string; text: string }
  | { type: 'list'; ordered: boolean; items: string[] }
  | { type: 'table'; header: string[]; rows: string[][] }
  | { type: 'quote'; text: string }
  | { type: 'rule' };

/** Inline Markdown -> plain text (links become "text (url)", images "[image: alt]", emphasis markers dropped). */
export function inlineText(s: string): string {
  return s
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, (_m, alt: string) => (alt ? `[image: ${alt}]` : '[image]'))
    .replace(/\[([^\]]+)\]\(((?:[^()\s]|\([^()\s]*\))+)(?:\s+"[^"]*")?\)/g, (_m, t: string, u: string) => (/^https?:/i.test(u) ? `${t} (${u})` : t))
    .replace(/<\/?[a-zA-Z][^>]*>/g, '')
    .replace(/(\*\*|__)(.+?)\1/g, '$2')
    .replace(/(^|[\s(])[*_]([^*_\n]+)[*_](?=[\s).,;:!?]|$)/g, '$1$2')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeHeading(title: string): string {
  return inlineText(title)
    .toLowerCase()
    .normalize('NFKD')
    .replace(/^[#\s]+/, '')
    .replace(/^[\d.)\s]+(?=\D)/, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

const splitRow = (line: string): string[] => line.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map((c) => inlineText(c.replace(/\\\|/g, '|')));
const isTableSep = (line: string): boolean => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line);
const LIST_ITEM = /^(\s*)([-*+]|\d{1,3}[.)])\s+(.*)$/;

/** Parse Markdown (or plain text) into blocks. Deliberately small: enough for READMEs, manuals and changelogs. */
export function parseMarkdown(src: string): MdBlock[] {
  const lines = String(src).replace(/\r\n?/g, '\n').split('\n');
  const blocks: MdBlock[] = [];
  const anchors = new Map<string, number>();
  const anchorFor = (text: string): string => {
    const base = normalizeHeading(text).replace(/\s+/g, '-') || 'section';
    const n = (anchors.get(base) ?? 0) + 1;
    anchors.set(base, n);
    return n === 1 ? base : `${base}-${n}`;
  };
  let para: string[] = [];
  const flush = (): void => {
    if (para.length) { const text = inlineText(para.join(' ')); if (text) blocks.push({ type: 'para', text }); para = []; }
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fence = /^\s*(```+|~~~+)\s*([\w+-]*)/.exec(line);
    if (fence) {
      flush();
      const body: string[] = [];
      for (i++; i < lines.length && !lines[i].trimStart().startsWith(fence[1]); i++) body.push(lines[i]);
      blocks.push({ type: 'code', lang: fence[2] ?? '', text: body.join('\n') });
      continue;
    }
    const h = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (h) { flush(); const text = inlineText(h[2]); blocks.push({ type: 'heading', level: h[1].length, text, anchor: anchorFor(text), line: i + 1 }); continue; }
    if (i + 1 < lines.length && /^\s*(=+|-+)\s*$/.test(lines[i + 1]) && line.trim() && !LIST_ITEM.test(line) && !line.includes('|') && para.length === 0) {
      const text = inlineText(line);
      blocks.push({ type: 'heading', level: lines[i + 1].trim()[0] === '=' ? 1 : 2, text, anchor: anchorFor(text), line: i + 1 });
      i++;
      continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { flush(); blocks.push({ type: 'rule' }); continue; }
    if (line.includes('|') && i + 1 < lines.length && isTableSep(lines[i + 1])) {
      flush();
      const header = splitRow(line);
      const rows: string[][] = [];
      for (i += 2; i < lines.length && lines[i].includes('|') && lines[i].trim(); i++) rows.push(splitRow(lines[i]));
      i--;
      blocks.push({ type: 'table', header, rows });
      continue;
    }
    const li = LIST_ITEM.exec(line);
    if (li) {
      flush();
      const ordered = /\d/.test(li[2]);
      const items: string[] = [];
      for (; i < lines.length; i++) {
        const m = LIST_ITEM.exec(lines[i]);
        if (m) items.push(inlineText(m[3].replace(/^\[[ xX]\]\s*/, '')));
        else if (lines[i].trim() && /^\s{2,}/.test(lines[i]) && items.length) items[items.length - 1] += ' ' + inlineText(lines[i]);
        else break;
      }
      i--;
      blocks.push({ type: 'list', ordered, items });
      continue;
    }
    if (/^\s*>/.test(line)) {
      flush();
      const body: string[] = [];
      for (; i < lines.length && /^\s*>/.test(lines[i]); i++) body.push(lines[i].replace(/^\s*>\s?/, ''));
      i--;
      blocks.push({ type: 'quote', text: inlineText(body.join(' ')) });
      continue;
    }
    if (!line.trim()) { flush(); continue; }
    para.push(line.trim());
  }
  flush();
  return blocks;
}

export interface OutlineItem {
  level: number;
  title: string;
  anchor: string;
  line: number;
}
export function outlineOf(blocks: readonly MdBlock[]): OutlineItem[] {
  const out: OutlineItem[] = [];
  for (const b of blocks) if (b.type === 'heading') out.push({ level: b.level, title: b.text, anchor: b.anchor, line: b.line });
  return out;
}

// ---------------------------------------------------------------------------------------------
// Sections
// ---------------------------------------------------------------------------------------------

export interface DocSection {
  /** Normalised heading used for matching across firmwares. */
  key: string;
  title: string;
  level: number;
  /** Title of the document the section comes from. */
  doc: string;
  /** Plain-text lines of the section body. */
  lines: string[];
  blocks: MdBlock[];
}

function blockLines(b: MdBlock): string[] {
  switch (b.type) {
    case 'para': return [b.text];
    case 'quote': return [`> ${b.text}`];
    case 'code': return b.text.split('\n').map((l) => `    ${l}`);
    case 'list': return b.items.map((it, i) => (b.ordered ? `${i + 1}. ${it}` : `- ${it}`));
    case 'table': return [b.header.join(' | '), ...b.rows.map((r) => r.join(' | '))];
    default: return [];
  }
}

/** Split one document into sections by heading. Text before the first heading becomes a section named after the document. */
export function sectionsOf(docTitle: string, text: string): DocSection[] {
  const blocks = parseMarkdown(text);
  const out: DocSection[] = [];
  let cur: DocSection | null = null;
  for (const b of blocks) {
    if (b.type === 'heading') {
      cur = { key: normalizeHeading(b.text), title: b.text, level: b.level, doc: docTitle, lines: [], blocks: [] };
      out.push(cur);
      continue;
    }
    if (!cur) {
      cur = { key: normalizeHeading(docTitle) || 'document', title: docTitle, level: 1, doc: docTitle, lines: [], blocks: [] };
      out.push(cur);
    }
    cur.blocks.push(b);
    cur.lines.push(...blockLines(b));
  }
  return out.filter((s) => s.key);
}

// ---------------------------------------------------------------------------------------------
// Line diff
// ---------------------------------------------------------------------------------------------

export interface DiffLine {
  op: ' ' | '+' | '-';
  text: string;
}

/** Longest-common-subsequence line diff. Falls back to a set difference when the inputs are too large for the table. */
export function diffLines(a: readonly string[], b: readonly string[]): DiffLine[] {
  const n = a.length;
  const m = b.length;
  if (n * m > 4_000_000) {
    const inB = new Set(b);
    const inA = new Set(a);
    return [...a.filter((l) => !inB.has(l)).map((text): DiffLine => ({ op: '-', text })), ...b.filter((l) => !inA.has(l)).map((text): DiffLine => ({ op: '+', text }))];
  }
  const w = m + 1;
  const t = new Uint32Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) t[i * w + j] = a[i] === b[j] ? t[(i + 1) * w + j + 1] + 1 : Math.max(t[(i + 1) * w + j], t[i * w + j + 1]);
  }
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) { out.push({ op: ' ', text: a[i] }); i++; j++; }
    else if (t[(i + 1) * w + j] >= t[i * w + j + 1]) out.push({ op: '-', text: a[i++] });
    else out.push({ op: '+', text: b[j++] });
  }
  while (i < n) out.push({ op: '-', text: a[i++] });
  while (j < m) out.push({ op: '+', text: b[j++] });
  return out;
}

// ---------------------------------------------------------------------------------------------
// Feature / controls extraction
// ---------------------------------------------------------------------------------------------

export interface FeatureItem {
  /** Normalised item name used for matching. */
  key: string;
  item: string;
  value: string;
}

const TERM = /^(.{1,80}?)\s*(?::|—|–|\s-\s|=>|→)\s+(.+)$/;

/** Items of a section: table rows (first cell = item) and list items ("Term: value", "Term — value", or the bare item). */
export function extractFeatures(section: Pick<DocSection, 'blocks'>): FeatureItem[] {
  const out: FeatureItem[] = [];
  const seen = new Set<string>();
  const add = (item: string, value: string): void => {
    const key = normalizeHeading(item);
    if (!key || seen.has(key)) return;
    seen.add(key);
    out.push({ key, item: item.trim(), value: value.trim() });
  };
  for (const b of section.blocks) {
    if (b.type === 'table') {
      for (const r of b.rows) if (r[0]) add(r[0], r.slice(1).filter(Boolean).join(' | '));
    } else if (b.type === 'list') {
      for (const it of b.items) {
        const m = TERM.exec(it);
        if (m) add(m[1], m[2]);
        else add(it.length > 80 ? it.slice(0, 80) : it, it.length > 80 ? it : 'listed');
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Comparison
// ---------------------------------------------------------------------------------------------

export interface DocInput {
  title: string;
  text: string;
}

export type SectionStatus = 'same' | 'changed' | 'only-a' | 'only-b';

export interface SectionComparison {
  key: string;
  title: string;
  status: SectionStatus;
  a: { doc: string; lines: number } | null;
  b: { doc: string; lines: number } | null;
  added: number;
  removed: number;
  /** Line diff for changed sections (capped; `truncated` says so). */
  diff: DiffLine[];
  truncated: boolean;
}

export interface FeatureTable {
  key: string;
  heading: string;
  rows: Array<{ item: string; a: string | null; b: string | null; status: 'same' | 'different' | 'only-a' | 'only-b' }>;
}

export interface DocsComparison {
  summary: { sectionsA: number; sectionsB: number; same: number; changed: number; onlyA: number; onlyB: number; tables: number };
  sections: SectionComparison[];
  /** Side-by-side feature / controls tables for headings present in both documentation sets. */
  tables: FeatureTable[];
}

function collect(docs: readonly DocInput[]): Map<string, DocSection> {
  const map = new Map<string, DocSection>();
  for (const d of docs) {
    for (const s of sectionsOf(d.title, d.text)) {
      const prev = map.get(s.key);
      // The same heading in several documents (or twice in one): merge bodies in order.
      if (prev) { prev.lines.push(...s.lines); prev.blocks.push(...s.blocks); }
      else map.set(s.key, { ...s, lines: [...s.lines], blocks: [...s.blocks] });
    }
  }
  return map;
}

export function compareDocs(a: readonly DocInput[], b: readonly DocInput[], opts: { maxDiffLines?: number } = {}): DocsComparison {
  const cap = opts.maxDiffLines ?? 200;
  const sa = collect(a);
  const sb = collect(b);
  const sections: SectionComparison[] = [];
  const tables: FeatureTable[] = [];
  const summary = { sectionsA: sa.size, sectionsB: sb.size, same: 0, changed: 0, onlyA: 0, onlyB: 0, tables: 0 };
  for (const [key, x] of sa) {
    const y = sb.get(key);
    if (!y) {
      summary.onlyA++;
      sections.push({ key, title: x.title, status: 'only-a', a: { doc: x.doc, lines: x.lines.length }, b: null, added: 0, removed: x.lines.length, diff: [], truncated: false });
      continue;
    }
    const d = diffLines(x.lines, y.lines);
    const added = d.filter((l) => l.op === '+').length;
    const removed = d.filter((l) => l.op === '-').length;
    const status: SectionStatus = added || removed ? 'changed' : 'same';
    if (status === 'same') summary.same++;
    else summary.changed++;
    const changedOnly = status === 'changed' ? d.filter((l, i) => l.op !== ' ' || d[i - 1]?.op !== ' ' || d[i + 1]?.op !== ' ') : [];
    sections.push({
      key, title: x.title, status, a: { doc: x.doc, lines: x.lines.length }, b: { doc: y.doc, lines: y.lines.length }, added, removed,
      diff: changedOnly.slice(0, cap), truncated: changedOnly.length > cap,
    });
    const fa = extractFeatures(x);
    const fb = extractFeatures(y);
    if (fa.length || fb.length) {
      const rows: FeatureTable['rows'] = [];
      const mb = new Map(fb.map((f) => [f.key, f]));
      for (const f of fa) {
        const g = mb.get(f.key);
        if (g) { rows.push({ item: f.item, a: f.value, b: g.value, status: f.value === g.value ? 'same' : 'different' }); mb.delete(f.key); }
        else rows.push({ item: f.item, a: f.value, b: null, status: 'only-a' });
      }
      for (const g of mb.values()) rows.push({ item: g.item, a: null, b: g.value, status: 'only-b' });
      tables.push({ key, heading: x.title, rows });
    }
  }
  for (const [key, y] of sb) {
    if (sa.has(key)) continue;
    summary.onlyB++;
    sections.push({ key, title: y.title, status: 'only-b', a: null, b: { doc: y.doc, lines: y.lines.length }, added: y.lines.length, removed: 0, diff: [], truncated: false });
  }
  summary.tables = tables.length;
  return { summary, sections, tables };
}

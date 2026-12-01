/**
 * Small, safe CommonMark-subset markdown engine (pure: no DOM, no node:, no React).
 *
 * Supported: front-matter (`---` key: value `---`), ATX and setext headings (with stable ids), paragraphs,
 * emphasis / strong / code spans, links (https:, fm1box: and #anchors only), images (relative paths
 * resolved by the caller, or inline data:image URIs only), bullet / ordered / task lists incl. nesting,
 * GFM tables, blockquotes, fenced and indented code blocks, horizontal rules, hard line breaks.
 *
 * Raw HTML is NEVER interpreted: it stays literal text and is escaped by every renderer. Unsafe link
 * targets (javascript:, data:, vbscript:, file:, protocol-relative …) degrade to plain text.
 */

/** Inline node of the markdown AST. */
export type Inline =
  | { t: 'text'; v: string }
  | { t: 'code'; v: string }
  | { t: 'strong'; c: Inline[] }
  | { t: 'em'; c: Inline[] }
  | { t: 'link'; href: string; c: Inline[] }
  | { t: 'image'; src: string; alt: string }
  | { t: 'br' };

/** One item of a list: its own blocks plus an optional task checkbox state. */
export interface ListItem { blocks: Block[]; checked: boolean | null }

/** Block node of the markdown AST. */
export type Block =
  | { t: 'heading'; level: number; id: string; text: string; c: Inline[] }
  | { t: 'paragraph'; c: Inline[] }
  | { t: 'list'; ordered: boolean; start: number; items: ListItem[] }
  | { t: 'table'; align: ('left' | 'right' | 'center' | null)[]; head: Inline[][]; rows: Inline[][][] }
  | { t: 'blockquote'; blocks: Block[] }
  | { t: 'code'; lang: string; v: string }
  | { t: 'hr' };

/** A parsed markdown document. */
export interface MdDocument {
  /** `key: value` pairs of a leading front-matter block (keys lower-cased). */
  frontMatter: Record<string, string>;
  blocks: Block[];
}

// ---------------------------------------------------------------------------------------------
// URL policy
// ---------------------------------------------------------------------------------------------

const CONTROL = new RegExp('[\\u0000-\\u001f\\u007f-\\u009f\\u200b-\\u200f\\u2028\\u2029\\ufeff]', 'g');

/**
 * Returns the link target when it is allowed (https:, fm1box:, or a same-document #anchor), else null.
 * Control and zero-width characters are removed before the scheme check so `java\tscript:` cannot slip through.
 */
export function safeLinkHref(raw: string): string | null {
  const href = decodeEntities(raw).replace(CONTROL, '').trim();
  if (!href || /[\s<>"'`\\]/.test(href)) return null;
  if (/^#[A-Za-z0-9_.:-]{1,120}$/.test(href)) return href;
  if (/^https:\/\/[^/?#]+/i.test(href)) return href;
  if (/^fm1box:[A-Za-z0-9/_.:?=&-]{1,200}$/.test(href)) return href;
  return null;
}

/**
 * Returns the image source when it is local: a relative path inside the document's folder (no scheme,
 * no leading slash, no `..`) or an inline raster data URI. Remote images are never loaded.
 */
export function safeImageSrc(raw: string): string | null {
  const src = decodeEntities(raw).replace(CONTROL, '').trim();
  if (!src) return null;
  if (/^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$/.test(src)) return src;
  if (/^[a-z][a-z0-9+.-]*:/i.test(src) || src.startsWith('/') || src.startsWith('\\') || src.startsWith('//')) return null;
  if (/[<>"'`\s\\]/.test(src) || src.split('/').some((seg) => seg === '..')) return null;
  return /^[\w./ -]{1,200}$/.test(src) ? src : null;
}

const NAMED: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', copy: '©', reg: '®', trade: '™',
  mdash: '—', ndash: '–', hellip: '…', middot: '·', times: '×', rarr: '→', larr: '←', laquo: '«', raquo: '»',
};

/** Decode the common named and all numeric character references (used for text and before URL checks). */
export function decodeEntities(s: string): string {
  if (!s.includes('&')) return s;
  return s.replace(/&(#[xX][0-9a-fA-F]{1,6}|#\d{1,7}|[a-zA-Z]{2,8});/g, (m, body: string) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' || body[1] === 'X' ? Number.parseInt(body.slice(2), 16) : Number.parseInt(body.slice(1), 10);
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return '�';
      return String.fromCodePoint(code);
    }
    return NAMED[body] ?? m;
  });
}

/** Escape text for HTML element content and attribute values. */
export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => (c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : c === '"' ? '&quot;' : '&#39;'));
}

/** GitHub-style slug: lower case, punctuation removed, spaces to dashes. Never empty. */
export function slugify(text: string): string {
  const s = text.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9\s_-]/g, '').trim().replace(/[\s_]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
  return (s || 'section').slice(0, 80);
}

// ---------------------------------------------------------------------------------------------
// Inline parser
// ---------------------------------------------------------------------------------------------

const PUNCT = /[!-/:-@[-`{-~]/;

function findClosingBracket(src: string, open: number): number {
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    const c = src[i];
    if (c === '\\') { i++; continue; }
    if (c === '`') { const end = src.indexOf('`', i + 1); if (end > 0) { i = end; continue; } }
    if (c === '[') depth++;
    else if (c === ']') { depth--; if (depth === 0) return i; }
  }
  return -1;
}

/** Parse `(dest "title")` right after a `]`. Returns the destination and the index after `)`. */
function parseDestination(src: string, at: number): { dest: string; end: number } | null {
  if (src[at] !== '(') return null;
  let i = at + 1;
  while (src[i] === ' ') i++;
  let dest = '';
  if (src[i] === '<') {
    const close = src.indexOf('>', i);
    if (close < 0) return null;
    dest = src.slice(i + 1, close);
    i = close + 1;
  } else {
    let depth = 0;
    const start = i;
    for (; i < src.length; i++) {
      const c = src[i]!;
      if (c === '\\') { i++; continue; }
      if (c === '(') depth++;
      else if (c === ')') { if (depth === 0) break; depth--; }
      else if (c === ' ') break;
    }
    dest = src.slice(start, i);
  }
  while (src[i] === ' ') i++;
  if (src[i] === '"' || src[i] === "'") {
    const q = src[i]!;
    const close = src.indexOf(q, i + 1);
    if (close < 0) return null;
    i = close + 1;
    while (src[i] === ' ') i++;
  }
  if (src[i] !== ')') return null;
  return { dest: dest.replace(/\\([!-/:-@[-`{-~])/g, '$1'), end: i + 1 };
}

/** Parse inline markdown into an inline AST. Never throws; malformed markup stays literal text. */
export function parseInlines(src: string, depth = 0): Inline[] {
  const out: Inline[] = [];
  let buf = '';
  const flush = () => { if (buf) { const last = out[out.length - 1]; if (last?.t === 'text') last.v += decodeEntities(buf); else out.push({ t: 'text', v: decodeEntities(buf) }); buf = ''; } };
  const push = (node: Inline) => { flush(); out.push(node); };
  if (depth > 8) return [{ t: 'text', v: decodeEntities(src) }];
  let i = 0;
  while (i < src.length) {
    const c = src[i]!;
    // escapes and hard breaks
    if (c === '\\') {
      const n = src[i + 1];
      if (n === '\n') { push({ t: 'br' }); i += 2; continue; }
      if (n !== undefined && PUNCT.test(n)) { buf += n === '&' ? '&amp;' : n; i += 2; continue; }
      buf += c; i++; continue;
    }
    if (c === '\n') {
      if (/ {2,}$/.test(buf)) { buf = buf.replace(/ +$/, ''); push({ t: 'br' }); } else { buf = buf.replace(/ +$/, ''); buf += ' '; }
      i++;
      while (src[i] === ' ') i++;
      continue;
    }
    // code spans: a run of N backticks closes with the same run
    if (c === '`') {
      let n = 1;
      while (src[i + n] === '`') n++;
      const fence = '`'.repeat(n);
      let close = src.indexOf(fence, i + n);
      while (close >= 0 && src[close + n] === '`') close = src.indexOf(fence, close + n + 1);
      if (close >= 0) {
        let code = src.slice(i + n, close).replace(/\n/g, ' ');
        if (code.length > 2 && code.startsWith(' ') && code.endsWith(' ') && code.trim()) code = code.slice(1, -1);
        push({ t: 'code', v: code });
        i = close + n;
        continue;
      }
      buf += fence; i += n; continue;
    }
    // autolinks <https://…>; any other <…> is literal text (raw HTML is never interpreted)
    if (c === '<') {
      const close = src.indexOf('>', i);
      if (close > i) {
        const inner = src.slice(i + 1, close);
        const href = /^[a-z][a-z0-9+.-]*:[^\s<>]*$/i.test(inner) ? safeLinkHref(inner) : null;
        if (href) { push({ t: 'link', href, c: [{ t: 'text', v: inner }] }); i = close + 1; continue; }
      }
      buf += c; i++; continue;
    }
    // images and links
    if (c === '!' && src[i + 1] === '[') {
      const close = findClosingBracket(src, i + 1);
      const dest = close > 0 ? parseDestination(src, close + 1) : null;
      if (dest) {
        const alt = inlineText(parseInlines(src.slice(i + 2, close), depth + 1));
        const safe = safeImageSrc(dest.dest);
        push(safe ? { t: 'image', src: safe, alt } : { t: 'text', v: alt ? `[image: ${alt}]` : '[image]' });
        i = dest.end;
        continue;
      }
    }
    if (c === '[') {
      const close = findClosingBracket(src, i);
      const dest = close > 0 ? parseDestination(src, close + 1) : null;
      if (dest) {
        const children = parseInlines(src.slice(i + 1, close), depth + 1);
        const href = safeLinkHref(dest.dest);
        if (href) push({ t: 'link', href, c: children });
        else { flush(); for (const ch of children) out.push(ch); }
        i = dest.end;
        continue;
      }
    }
    // emphasis: ** / __ strong, * / _ em (underscore only at word boundaries)
    if (c === '*' || c === '_') {
      const double = src[i + 1] === c;
      const marker = double ? c + c : c;
      const prev = i > 0 ? src[i - 1]! : ' ';
      const next = src[i + marker.length];
      const leftFlanking = next !== undefined && !/\s/.test(next);
      const intraword = c === '_' && /[A-Za-z0-9]/.test(prev);
      if (leftFlanking && !intraword) {
        let close = i + marker.length;
        let found = -1;
        while ((close = src.indexOf(marker, close)) >= 0) {
          const before = src[close - 1]!;
          const after = src[close + marker.length];
          const rightFlanking = !/\s/.test(before) && close > i + marker.length;
          const ok = rightFlanking && (c === '*' || after === undefined || !/[A-Za-z0-9]/.test(after));
          // a single * must not close on half of a ** run
          if (ok && !(marker.length === 1 && (src[close + 1] === c || src[close - 1] === c))) { found = close; break; }
          close += marker.length;
        }
        if (found > 0) {
          const children = parseInlines(src.slice(i + marker.length, found), depth + 1);
          push(double ? { t: 'strong', c: children } : { t: 'em', c: children });
          i = found + marker.length;
          continue;
        }
      }
      buf += marker; i += marker.length; continue;
    }
    buf += c;
    i++;
  }
  flush();
  return out;
}

/** Plain text of inline nodes (markup removed). */
export function inlineText(nodes: readonly Inline[]): string {
  let s = '';
  for (const n of nodes) {
    if (n.t === 'text' || n.t === 'code') s += n.v;
    else if (n.t === 'br') s += ' ';
    else if (n.t === 'image') s += n.alt;
    else s += inlineText(n.c);
  }
  return s;
}

// ---------------------------------------------------------------------------------------------
// Block parser
// ---------------------------------------------------------------------------------------------

const RE_FENCE = /^ {0,3}(`{3,}|~{3,})\s*([^`\s]*)[^`]*$/;
const RE_ATX = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/;
const RE_HR = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const RE_QUOTE = /^ {0,3}>/;
const RE_BULLET = /^( {0,3})([-*+])([ \t]+|$)(.*)$/;
const RE_ORDERED = /^( {0,3})(\d{1,9})([.)])([ \t]+|$)(.*)$/;
const RE_TABLE_DELIM = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;

function indentOf(line: string): number {
  let n = 0;
  for (const ch of line) { if (ch === ' ') n++; else if (ch === '\t') n += 4 - (n % 4); else break; }
  return n;
}
function dedent(line: string, n: number): string {
  let removed = 0, i = 0;
  while (i < line.length && removed < n) {
    if (line[i] === ' ') removed++;
    else if (line[i] === '\t') removed += 4 - (removed % 4);
    else break;
    i++;
  }
  return line.slice(i);
}
const isBlank = (l: string) => l.trim() === '';

function splitRow(line: string): string[] {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  const cells: string[] = [];
  let cur = '';
  let inCode = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (c === '\\' && s[i + 1] === '|') { cur += '|'; i++; continue; }
    if (c === '`') inCode = !inCode;
    if (c === '|' && !inCode) { cells.push(cur.trim()); cur = ''; continue; }
    cur += c;
  }
  cells.push(cur.trim());
  return cells;
}

function listMarker(line: string): { ordered: boolean; start: number; contentIndent: number; rest: string; bullet: string } | null {
  const b = RE_BULLET.exec(line);
  if (b && !RE_HR.test(line)) {
    const pad = b[3]!.length > 4 ? 1 : Math.max(1, b[3]!.length);
    return { ordered: false, start: 1, contentIndent: b[1]!.length + 1 + pad, rest: b[3]!.length > 4 ? ' '.repeat(b[3]!.length - 1) + b[4]! : b[4]!, bullet: b[2]! };
  }
  const o = RE_ORDERED.exec(line);
  if (o) {
    const pad = o[4]!.length > 4 ? 1 : Math.max(1, o[4]!.length);
    return { ordered: true, start: Number(o[2]), contentIndent: o[1]!.length + o[2]!.length + 1 + pad, rest: o[5]!, bullet: o[3]! };
  }
  return null;
}

/** True when the line starts a block that interrupts a paragraph. */
function interrupts(line: string, next: string | undefined): boolean {
  if (RE_FENCE.test(line) || RE_ATX.test(line) || RE_HR.test(line) || RE_QUOTE.test(line)) return true;
  const m = listMarker(line);
  if (m && m.rest.trim() !== '' && (!m.ordered || m.start === 1)) return true;
  if (line.includes('|') && next !== undefined && RE_TABLE_DELIM.test(next) && next.includes('-')) return true;
  return false;
}

interface ParseState { ids: Map<string, number> }

function uniqueId(state: ParseState, text: string): string {
  const base = slugify(text);
  const n = state.ids.get(base) ?? 0;
  state.ids.set(base, n + 1);
  return n === 0 ? base : `${base}-${n + 1}`;
}

function parseBlocks(lines: string[], state: ParseState, depth: number): Block[] {
  const blocks: Block[] = [];
  if (depth > 12) {
    const text = lines.join('\n').trim();
    return text ? [{ t: 'paragraph', c: [{ t: 'text', v: text }] }] : [];
  }
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (isBlank(line)) { i++; continue; }

    // fenced code
    const fence = RE_FENCE.exec(line);
    if (fence) {
      const marker = fence[1]!;
      const indent = indentOf(line);
      const body: string[] = [];
      i++;
      while (i < lines.length) {
        const l = lines[i]!;
        if (new RegExp(`^ {0,3}${marker[0] === '`' ? '`' : '~'}{${marker.length},}\\s*$`).test(l)) { i++; break; }
        body.push(dedent(l, indent));
        i++;
      }
      blocks.push({ t: 'code', lang: fence[2]!.replace(/[^\w+#.-]/g, '').slice(0, 20), v: body.join('\n') });
      continue;
    }
    // indented code
    if (indentOf(line) >= 4) {
      const body: string[] = [];
      while (i < lines.length && (indentOf(lines[i]!) >= 4 || (isBlank(lines[i]!) && i + 1 < lines.length && indentOf(lines[i + 1]!) >= 4))) {
        body.push(dedent(lines[i]!, 4));
        i++;
      }
      blocks.push({ t: 'code', lang: '', v: body.join('\n').replace(/\n+$/, '') });
      continue;
    }
    // ATX heading
    const atx = RE_ATX.exec(line);
    if (atx) {
      const raw = (atx[2] ?? '').trim();
      const c = parseInlines(raw);
      const text = inlineText(c);
      blocks.push({ t: 'heading', level: atx[1]!.length, id: uniqueId(state, text), text, c });
      i++;
      continue;
    }
    if (RE_HR.test(line)) { blocks.push({ t: 'hr' }); i++; continue; }
    // blockquote
    if (RE_QUOTE.test(line)) {
      const inner: string[] = [];
      while (i < lines.length && !isBlank(lines[i]!)) {
        const l = lines[i]!;
        if (RE_QUOTE.test(l)) inner.push(l.replace(/^ {0,3}> ?/, ''));
        else if (inner.length && !interrupts(l, lines[i + 1])) inner.push(l); // lazy continuation
        else break;
        i++;
      }
      blocks.push({ t: 'blockquote', blocks: parseBlocks(inner, state, depth + 1) });
      continue;
    }
    // list
    const first = listMarker(line);
    if (first) {
      const items: ListItem[] = [];
      const kind = first.ordered ? 'o' : 'b';
      while (i < lines.length) {
        const m = listMarker(lines[i]!);
        if (!m || (m.ordered ? 'o' : 'b') !== kind || indentOf(lines[i]!) >= first.contentIndent) break;
        const itemLines = [m.rest];
        const contentIndent = m.contentIndent;
        i++;
        while (i < lines.length) {
          const l = lines[i]!;
          if (isBlank(l)) {
            // a blank line continues the item only when the next non-blank line is indented into it
            let j = i + 1;
            while (j < lines.length && isBlank(lines[j]!)) j++;
            if (j < lines.length && indentOf(lines[j]!) >= Math.min(contentIndent, 2) && !listMarkerAtLevel(lines[j]!, contentIndent)) {
              for (; i < j; i++) itemLines.push('');
              continue;
            }
            break;
          }
          const ind = indentOf(l);
          if (ind >= contentIndent) { itemLines.push(dedent(l, contentIndent)); i++; continue; }
          if (listMarker(l) && ind < contentIndent) {
            // a nested list indented by at least two spaces belongs to the item
            if (ind >= 2) { itemLines.push(dedent(l, Math.min(ind, contentIndent))); i++; continue; }
            break;
          }
          if (ind >= 2) { itemLines.push(dedent(l, ind)); i++; continue; }
          // lazy paragraph continuation
          const prev = itemLines[itemLines.length - 1] ?? '';
          if (!isBlank(prev) && !interrupts(l, lines[i + 1])) { itemLines.push(l.trim()); i++; continue; }
          break;
        }
        let checked: boolean | null = null;
        const task = /^\[([ xX])\][ \t]+/.exec(itemLines[0] ?? '');
        if (task) { checked = task[1] !== ' '; itemLines[0] = itemLines[0]!.slice(task[0].length); }
        items.push({ blocks: parseBlocks(itemLines, state, depth + 1), checked });
        // blank lines between items
        let j = i;
        while (j < lines.length && isBlank(lines[j]!)) j++;
        if (j < lines.length && listMarker(lines[j]!) && indentOf(lines[j]!) < first.contentIndent) {
          const m2 = listMarker(lines[j]!)!;
          if ((m2.ordered ? 'o' : 'b') === kind) i = j;
        }
      }
      blocks.push({ t: 'list', ordered: first.ordered, start: first.start, items });
      continue;
    }
    // table
    const next = lines[i + 1];
    if (line.includes('|') && next !== undefined && RE_TABLE_DELIM.test(next) && next.includes('-')) {
      const head = splitRow(line);
      const delims = splitRow(next);
      if (delims.length === head.length) {
        const align = delims.map((d) => (d.startsWith(':') && d.endsWith(':') ? 'center' : d.endsWith(':') ? 'right' : d.startsWith(':') ? 'left' : null));
        const rows: Inline[][][] = [];
        i += 2;
        while (i < lines.length && !isBlank(lines[i]!) && lines[i]!.includes('|') && !interrupts(lines[i]!.replace(/\|/g, ''), undefined)) {
          const cells = splitRow(lines[i]!);
          rows.push(head.map((_, k) => parseInlines(cells[k] ?? '')));
          i++;
        }
        blocks.push({ t: 'table', align, head: head.map((h) => parseInlines(h)), rows });
        continue;
      }
    }
    // paragraph (with setext heading detection)
    const para: string[] = [line.replace(/^\s+/, '')];
    i++;
    let setext = 0;
    while (i < lines.length) {
      const l = lines[i]!;
      if (isBlank(l)) break;
      if (/^ {0,3}=+\s*$/.test(l)) { setext = 1; i++; break; }
      if (/^ {0,3}-+\s*$/.test(l)) { setext = 2; i++; break; }
      if (interrupts(l, lines[i + 1])) break;
      para.push(l.replace(/^\s+/, ''));
      i++;
    }
    const text = para.join('\n').replace(/[ \t]+$/, '');
    if (setext) {
      const c = parseInlines(text);
      const plain = inlineText(c);
      blocks.push({ t: 'heading', level: setext, id: uniqueId(state, plain), text: plain, c });
    } else {
      blocks.push({ t: 'paragraph', c: parseInlines(text) });
    }
  }
  return blocks;
}

function listMarkerAtLevel(line: string, contentIndent: number): boolean {
  return !!listMarker(line) && indentOf(line) < Math.min(2, contentIndent);
}

/** Split a leading `---` front-matter block (simple `key: value` lines) from the body. */
export function splitFrontMatter(markdown: string): { frontMatter: Record<string, string>; body: string; bodyLine: number } {
  const text = markdown.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n');
  const fm: Record<string, string> = {};
  if (!text.startsWith('---\n')) return { frontMatter: fm, body: text, bodyLine: 1 };
  const lines = text.split('\n');
  const end = lines.findIndex((l, i) => i > 0 && i < 80 && /^(---|\.\.\.)\s*$/.test(l));
  if (end < 0) return { frontMatter: fm, body: text, bodyLine: 1 };
  for (const l of lines.slice(1, end)) {
    const m = /^([A-Za-z][\w-]{0,40}):\s*(.*)$/.exec(l);
    if (m) fm[m[1]!.toLowerCase()] = m[2]!.trim().replace(/^(["'])(.*)\1$/, '$2');
  }
  return { frontMatter: fm, body: lines.slice(end + 1).join('\n'), bodyLine: end + 2 };
}

/** Parse markdown into front-matter + block AST. Pure and total: it never throws on any input. */
export function parseMarkdown(markdown: string): MdDocument {
  const { frontMatter, body } = splitFrontMatter(String(markdown ?? ''));
  // bounded work: absurdly large inputs are truncated rather than freezing the UI
  const limited = body.length > 2_000_000 ? body.slice(0, 2_000_000) : body;
  const lines = limited.replace(/\u0000/g, '�').split('\n');
  return { frontMatter, blocks: parseBlocks(lines, { ids: new Map() }, 0) };
}

/** Headings of a block list (document outline), depth-first, including headings nested in quotes. */
export function outlineOf(blocks: readonly Block[], maxLevel = 3): { id: string; level: number; text: string }[] {
  const out: { id: string; level: number; text: string }[] = [];
  for (const b of blocks) if (b.t === 'heading' && b.level <= maxLevel) out.push({ id: b.id, level: b.level, text: b.text });
  return out;
}

/** Plain text of blocks (for search indexes and summaries). */
export function blocksText(blocks: readonly Block[]): string {
  const parts: string[] = [];
  const walk = (bs: readonly Block[]) => {
    for (const b of bs) {
      if (b.t === 'heading' || b.t === 'paragraph') parts.push(inlineText(b.c));
      else if (b.t === 'code') parts.push(b.v);
      else if (b.t === 'blockquote') walk(b.blocks);
      else if (b.t === 'list') for (const it of b.items) walk(it.blocks);
      else if (b.t === 'table') { parts.push(b.head.map(inlineText).join(' ')); for (const r of b.rows) parts.push(r.map(inlineText).join(' ')); }
    }
  };
  walk(blocks);
  return parts.join('\n');
}

// ---------------------------------------------------------------------------------------------
// HTML string renderer (export). Every piece of text and every attribute value is escaped.
// ---------------------------------------------------------------------------------------------

/** Options for the HTML string renderer. */
export interface HtmlOptions {
  /** Map a relative image path to an inline data URI; null renders the alt text in a placeholder. */
  resolveImage?: (src: string) => string | null;
  /** Shift heading levels (e.g. 1 renders `#` as h2). */
  headingOffset?: number;
}

/** Render inline nodes to an escaped HTML string. */
export function inlinesToHtml(nodes: readonly Inline[], opts: HtmlOptions = {}): string {
  let s = '';
  for (const n of nodes) {
    switch (n.t) {
      case 'text': s += escapeHtml(n.v); break;
      case 'code': s += `<code>${escapeHtml(n.v)}</code>`; break;
      case 'strong': s += `<strong>${inlinesToHtml(n.c, opts)}</strong>`; break;
      case 'em': s += `<em>${inlinesToHtml(n.c, opts)}</em>`; break;
      case 'br': s += '<br>'; break;
      case 'link': {
        const href = safeLinkHref(n.href);
        s += href ? `<a href="${escapeHtml(href)}">${inlinesToHtml(n.c, opts)}</a>` : inlinesToHtml(n.c, opts);
        break;
      }
      case 'image': {
        const src = resolveImageSrc(n.src, opts.resolveImage);
        s += src ? `<img src="${escapeHtml(src)}" alt="${escapeHtml(n.alt)}">` : `<span class="fmd-img-missing">${escapeHtml(n.alt || 'image')}</span>`;
        break;
      }
    }
  }
  return s;
}

/** Resolve an image source for output: inline data URIs pass, relative paths go through the resolver. */
export function resolveImageSrc(src: string, resolve?: (src: string) => string | null): string | null {
  if (src.startsWith('data:image/')) return safeImageSrc(src);
  const r = resolve?.(src) ?? null;
  return r && /^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$/.test(r) ? r : null;
}

/** Render blocks to an escaped HTML string. */
export function blocksToHtml(blocks: readonly Block[], opts: HtmlOptions = {}): string {
  let s = '';
  for (const b of blocks) {
    switch (b.t) {
      case 'heading': {
        const lv = Math.min(6, Math.max(1, b.level + (opts.headingOffset ?? 0)));
        s += `<h${lv} id="${escapeHtml(b.id)}">${inlinesToHtml(b.c, opts)}</h${lv}>\n`;
        break;
      }
      case 'paragraph': s += `<p>${inlinesToHtml(b.c, opts)}</p>\n`; break;
      case 'hr': s += '<hr>\n'; break;
      case 'code': s += `<pre><code${b.lang ? ` class="language-${escapeHtml(b.lang)}"` : ''}>${escapeHtml(b.v)}</code></pre>\n`; break;
      case 'blockquote': s += `<blockquote>\n${blocksToHtml(b.blocks, opts)}</blockquote>\n`; break;
      case 'list': {
        const tag = b.ordered ? 'ol' : 'ul';
        s += `<${tag}${b.ordered && b.start !== 1 ? ` start="${b.start}"` : ''}>\n`;
        for (const it of b.items) {
          const box = it.checked === null ? '' : `<input type="checkbox" disabled${it.checked ? ' checked' : ''}> `;
          const only = it.blocks.length === 1 && it.blocks[0]!.t === 'paragraph' ? it.blocks[0] : null;
          s += `<li>${box}${only && only.t === 'paragraph' ? inlinesToHtml(only.c, opts) : blocksToHtml(it.blocks, opts)}</li>\n`;
        }
        s += `</${tag}>\n`;
        break;
      }
      case 'table': {
        const al = (k: number) => (b.align[k] ? ` style="text-align:${b.align[k]}"` : '');
        s += '<table>\n<thead><tr>' + b.head.map((h, k) => `<th${al(k)}>${inlinesToHtml(h, opts)}</th>`).join('') + '</tr></thead>\n<tbody>\n';
        for (const r of b.rows) s += '<tr>' + r.map((c, k) => `<td${al(k)}>${inlinesToHtml(c, opts)}</td>`).join('') + '</tr>\n';
        s += '</tbody>\n</table>\n';
        break;
      }
    }
  }
  return s;
}

/** Convenience: markdown → escaped HTML fragment. */
export function markdownToHtml(markdown: string, opts: HtmlOptions = {}): string {
  return blocksToHtml(parseMarkdown(markdown).blocks, opts);
}

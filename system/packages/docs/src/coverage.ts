/**
 * Documentation coverage extractor (pure, dependency-free; loaded directly by `scripts/gen-api-docs.mjs`
 * through Node's type stripping, so it must stay self-contained with erasable TypeScript only).
 *
 * TypeScript 7 ships a native compiler without the classic JavaScript compiler API, so this module uses
 * a careful tokenizer that understands line / block / doc comments, '…' and "…" strings, template
 * literals with nested `${ … }` expressions, regular-expression literals and JSX closing tags. On top of it:
 *   - extractApi():      exported symbols of a module with their JSDoc/TSDoc (summary, tags, signature)
 *   - extractTools():    tool definitions (`name: 'family.verb'` + `family:` objects) and their descriptions
 *   - extractControls(): JSX buttons / inputs / selects (and kit equivalents) with or without a tooltip
 */

/** A lexical token. */
export interface Token {
  type: 'doc' | 'comment' | 'string' | 'template' | 'regex' | 'ident' | 'number' | 'punct';
  value: string;
  start: number;
  end: number;
  line: number;
  /** Brace depth (code `{ }` only) at the token's start. */
  depth: number;
}

const REGEX_PREV_PUNCT = new Set(['(', ',', '=', ':', '[', '!', '&', '|', '?', '{', '}', ';', '+', '-', '*', '%', '<', '>', '~', '^', '=>', '&&', '||', '??', '==', '===', '!=', '!==', '+=', '-=', '*=', '/=', 'return']);
const REGEX_PREV_WORD = new Set(['return', 'typeof', 'case', 'do', 'else', 'in', 'of', 'new', 'delete', 'void', 'throw', 'yield', 'await', 'instanceof']);
const PUNCT3 = ['===', '!==', '...', '**=', '>>>', '<<=', '>>=', '&&=', '||=', '??='];
const PUNCT2 = ['=>', '==', '!=', '<=', '>=', '&&', '||', '??', '?.', '++', '--', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '**', '<<', '>>'];

/** Tokenize TypeScript / TSX source. Never throws: unterminated constructs end at end of line / file. */
export function tokenize(src: string): Token[] {
  const out: Token[] = [];
  let i = 0, line = 1, depth = 0;
  // stack of template-expression brace depths (code inside `${ … }`)
  const tpl: number[] = [];
  const n = src.length;
  const countLines = (from: number, to: number) => { for (let k = from; k < to; k++) if (src.charCodeAt(k) === 10) line++; };
  const prevSignificant = (): Token | undefined => {
    for (let k = out.length - 1; k >= 0; k--) if (out[k]!.type !== 'comment' && out[k]!.type !== 'doc') return out[k];
    return undefined;
  };
  const push = (type: Token['type'], start: number, end: number) => {
    const t: Token = { type, value: src.slice(start, end), start, end, line, depth };
    out.push(t);
    countLines(start, end);
  };
  /** Scan a template literal body starting after a backtick or a closing `}` of an expression. */
  const scanTemplate = (start: number, from: number): void => {
    let k = from;
    while (k < n) {
      const c = src[k]!;
      if (c === '\\') { k += 2; continue; }
      if (c === '`') { k++; push('template', start, k); i = k; return; }
      if (c === '$' && src[k + 1] === '{') { k += 2; push('template', start, k); tpl.push(depth); i = k; return; }
      k++;
    }
    push('template', start, n); i = n;
  };
  while (i < n) {
    const c = src[i]!;
    if (c === '\n') { line++; i++; continue; }
    if (c === ' ' || c === '\t' || c === '\r' || c === '\f' || c === '\v' || c === '\ufeff') { i++; continue; }
    // comments
    if (c === '/' && src[i + 1] === '/') { let k = src.indexOf('\n', i); if (k < 0) k = n; push('comment', i, k); i = k; continue; }
    if (c === '/' && src[i + 1] === '*') {
      let k = src.indexOf('*/', i + 2);
      k = k < 0 ? n : k + 2;
      push(src[i + 2] === '*' && src[i + 3] !== '/' ? 'doc' : 'comment', i, k);
      i = k;
      continue;
    }
    // strings (a quote that does not close on its line is JSX text, e.g. an apostrophe: it ends at the newline)
    if (c === '"' || c === "'") {
      let k = i + 1;
      while (k < n && src[k] !== c && src[k] !== '\n') { if (src[k] === '\\') k++; k++; }
      push('string', i, Math.min(n, src[k] === c ? k + 1 : k));
      i = src[k] === c ? k + 1 : k;
      continue;
    }
    if (c === '`') { scanTemplate(i, i + 1); continue; }
    // closing brace of a template expression resumes the template
    if (c === '}' && tpl.length && tpl[tpl.length - 1] === depth) { tpl.pop(); scanTemplate(i, i + 1); continue; }
    if (/[A-Za-z_$À-￿]/.test(c)) {
      let k = i + 1;
      while (k < n && /[\w$À-￿]/.test(src[k]!)) k++;
      push('ident', i, k); i = k; continue;
    }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1] ?? ''))) {
      let k = i + 1;
      while (k < n && /[\w.]/.test(src[k]!)) k++;
      push('number', i, k); i = k; continue;
    }
    // regex literal vs division
    if (c === '/') {
      const prev = prevSignificant();
      const isRegex = prev?.value !== '<' && (!prev || (prev.type === 'punct' && REGEX_PREV_PUNCT.has(prev.value) && prev.value !== '}' && prev.value !== ')' && prev.value !== ']') || (prev.type === 'ident' && REGEX_PREV_WORD.has(prev.value)));
      if (isRegex) {
        let k = i + 1, cls = false, ok = false;
        while (k < n && src[k] !== '\n') {
          const ch = src[k]!;
          if (ch === '\\') { k += 2; continue; }
          if (ch === '[') cls = true;
          else if (ch === ']') cls = false;
          else if (ch === '/' && !cls) { ok = true; k++; break; }
          k++;
        }
        if (ok) { while (k < n && /[a-z]/i.test(src[k]!)) k++; push('regex', i, k); i = k; continue; }
      }
    }
    // punctuation
    const p3 = src.slice(i, i + 3), p2 = src.slice(i, i + 2);
    const p = PUNCT3.includes(p3) ? p3 : PUNCT2.includes(p2) ? p2 : c;
    if (p === '{') { push('punct', i, i + 1); depth++; i++; continue; }
    if (p === '}') { depth = Math.max(0, depth - 1); push('punct', i, i + 1); i++; continue; }
    push('punct', i, i + p.length);
    i += p.length;
  }
  return out;
}

/** Parsed JSDoc / TSDoc comment. */
export interface DocComment { summary: string; text: string; tags: { tag: string; text: string }[] }

/** Parse a `/** … *\/` comment into summary, full text and tags. */
export function parseDocComment(raw: string): DocComment {
  const body = raw.replace(/^\/\*\*/, '').replace(/\*\/$/, '').split('\n').map((l) => l.replace(/^\s*\* ?/, '').replace(/\s+$/, '')).join('\n').trim();
  const tags: { tag: string; text: string }[] = [];
  const lines = body.split('\n');
  const textLines: string[] = [];
  let cur: { tag: string; text: string } | null = null;
  for (const l of lines) {
    const m = /^@(\w+)\s*(.*)$/.exec(l.trim());
    if (m) { cur = { tag: m[1]!, text: m[2]! }; tags.push(cur); continue; }
    if (cur) cur.text += (cur.text ? ' ' : '') + l.trim();
    else textLines.push(l);
  }
  const text = textLines.join('\n').trim();
  const summary = (text.split(/\n\s*\n/)[0] ?? '').replace(/\s+/g, ' ').trim();
  return { summary, text, tags };
}

/** An exported symbol of a module. */
export interface ApiSymbol {
  name: string;
  kind: 'function' | 'const' | 'let' | 'var' | 'class' | 'interface' | 'type' | 'enum' | 'namespace' | 'default';
  line: number;
  documented: boolean;
  summary: string;
  doc: DocComment | null;
  signature: string;
}

const DECL = new Set(['function', 'const', 'let', 'var', 'class', 'interface', 'type', 'enum', 'namespace', 'module']);
const MODIFIERS = new Set(['async', 'declare', 'abstract', 'default', 'export', 'readonly']);

function signatureFrom(src: string, tokens: Token[], from: number): string {
  const start = tokens[from]!.start;
  let k = from, parens = 0;
  for (; k < tokens.length; k++) {
    const t = tokens[k]!;
    if (t.type !== 'punct') continue;
    if (t.value === '(' || t.value === '<' && tokens[k - 1]?.type === 'ident') parens++;
    else if ((t.value === ')' || t.value === '>') && parens > 0) parens--;
    else if (parens === 0 && (t.value === '{' || t.value === '=' || t.value === ';')) break;
    if (t.start - start > 400) break;
  }
  const end = tokens[k]?.start ?? src.length;
  return src.slice(start, end).replace(/\s+/g, ' ').replace(/^export\s+/, '').trim().slice(0, 240);
}

/** Exported symbols of a TypeScript module with their doc comments. Re-exports (`export … from`) are skipped. */
export function extractApi(src: string): ApiSymbol[] {
  const tokens = tokenize(src);
  const code = tokens.filter((t) => t.type !== 'comment');
  const symbols: ApiSymbol[] = [];
  const local = new Map<string, { kind: ApiSymbol['kind']; doc: DocComment | null; line: number; signature: string }>();
  const exportedLocal: { name: string; local: string; line: number }[] = [];
  const docBefore = (k: number): DocComment | null => {
    const prev = code[k - 1];
    return prev?.type === 'doc' ? parseDocComment(prev.value) : null;
  };
  /** Column 0 of a line: formatted code puts top-level statements there even if brace counting drifted. */
  const atColumn0 = (t: Token) => t.start === 0 || src[t.start - 1] === '\n';
  for (let k = 0; k < code.length; k++) {
    const t = code[k]!;
    if (t.type !== 'ident') continue;
    const topLevel = t.depth === 0 || (t.value === 'export' && atColumn0(t));
    if (!topLevel) continue;
    // record top-level local declarations too (for `export { a, b }`)
    let j = k;
    const isExport = t.value === 'export';
    if (!isExport && !DECL.has(t.value) && !MODIFIERS.has(t.value)) continue;
    if (!isExport && (code[k - 1]?.type === 'ident' && MODIFIERS.has(code[k - 1]!.value))) continue; // handled from its first modifier
    if (!isExport && code[k - 1] && !(code[k - 1]!.type === 'punct' && [';', '}', ')'].includes(code[k - 1]!.value)) && code[k - 1]!.type !== 'doc' && k > 0) {
      // a declaration keyword in the middle of an expression (e.g. `x = function () {}`) is not a statement
      if (!(code[k - 1]!.type === 'string' || code[k - 1]!.type === 'template' || code[k - 1]!.type === 'regex' || code[k - 1]!.type === 'number' || code[k - 1]!.type === 'ident')) continue;
      if (code[k - 1]!.line === t.line) continue;
    }
    const doc = docBefore(k);
    if (isExport) {
      j = k + 1;
      const next = code[j];
      if (!next) continue;
      if (next.type === 'punct' && next.value === '*') continue; // export * from
      if (next.type === 'punct' && next.value === '{' || (next.value === 'type' && code[j + 1]?.value === '{')) {
        // export { a, b as c } [from '…']
        let m = next.value === 'type' ? j + 2 : j + 1;
        const names: { name: string; local: string; line: number }[] = [];
        for (; m < code.length && code[m]!.value !== '}'; m++) {
          const a = code[m]!;
          if (a.type !== 'ident' || a.value === 'type') continue;
          const as = code[m + 1]?.value === 'as' ? code[m + 2] : null;
          names.push({ name: as?.value ?? a.value, local: a.value, line: a.line });
          if (as) m += 2;
        }
        const from = code[m + 1]?.value === 'from';
        if (!from) exportedLocal.push(...names);
        k = m;
        continue;
      }
    }
    // skip modifiers
    let isDefault = false;
    while (code[j] && code[j]!.type === 'ident' && MODIFIERS.has(code[j]!.value)) { if (code[j]!.value === 'default') isDefault = true; j++; }
    const kw = code[j];
    if (!kw) continue;
    let kind: ApiSymbol['kind'];
    let nameTok: Token | undefined;
    if (kw.type === 'ident' && DECL.has(kw.value)) {
      kind = (kw.value === 'module' ? 'namespace' : kw.value) as ApiSymbol['kind'];
      nameTok = code[j + 1];
      if (nameTok?.value === '*') nameTok = code[j + 2]; // function*
      if (kw.value === 'type' && !(nameTok?.type === 'ident' && code[j + 2] && ['=', '<'].includes(code[j + 2]!.value))) { if (!isExport) continue; }
    } else if (isExport && isDefault) {
      kind = 'default';
      nameTok = undefined;
    } else continue;
    if (!isExport && (kind === 'default')) continue;
    if (nameTok && nameTok.type === 'punct' && (nameTok.value === '{' || nameTok.value === '[')) {
      // destructuring: export const { a, b } = …
      if (isExport) {
        let m = j + 2;
        for (; m < code.length && code[m]!.value !== '=' ; m++) if (code[m]!.type === 'ident' && code[m + 1]?.value !== ':') symbols.push({ name: code[m]!.value, kind, line: code[m]!.line, documented: !!doc?.summary, summary: doc?.summary ?? '', doc, signature: '' });
      }
      continue;
    }
    const name = isDefault && (!nameTok || nameTok.type !== 'ident' || nameTok.value === '(' ) ? 'default' : nameTok?.type === 'ident' ? nameTok.value : 'default';
    const entry = { kind, doc, line: t.line, signature: signatureFrom(src, code, k) };
    if (isExport) symbols.push({ name, kind, line: t.line, documented: !!doc?.summary, summary: doc?.summary ?? '', doc, signature: entry.signature });
    else if (!local.has(name)) local.set(name, entry);
  }
  for (const e of exportedLocal) {
    if (symbols.some((s) => s.name === e.name)) continue;
    const l = local.get(e.local);
    symbols.push({ name: e.name, kind: l?.kind ?? 'const', line: l?.line ?? e.line, documented: !!l?.doc?.summary, summary: l?.doc?.summary ?? '', doc: l?.doc ?? null, signature: l?.signature ?? '' });
  }
  // an overloaded function is one symbol; it is documented when any declaration is
  const merged = new Map<string, ApiSymbol>();
  for (const s of symbols) {
    const prev = merged.get(s.name);
    if (!prev) merged.set(s.name, s);
    else if (!prev.documented && s.documented) merged.set(s.name, { ...s, line: prev.line });
  }
  return [...merged.values()];
}

/** A tool definition found in source. */
export interface ToolSource { name: string; family: string; line: number; description: string }

const TOOL_NAME = /^[a-z][a-zA-Z0-9]*(\.[a-zA-Z][a-zA-Z0-9]*)+$/;
const unquote = (t: Token): string | null => (t.type === 'string' ? t.value.slice(1, -1) : t.type === 'template' && t.value.endsWith('`') && t.value.startsWith('`') ? t.value.slice(1, -1) : null);

/** Tool definitions: object literals with `name: 'family.verb'` and a `family:` key. */
export function extractTools(src: string): ToolSource[] {
  const code = tokenize(src).filter((t) => t.type !== 'comment' && t.type !== 'doc');
  const frames: Record<string, { value: string | null; line: number; concat: string }>[] = [];
  const out: ToolSource[] = [];
  for (let k = 0; k < code.length; k++) {
    const t = code[k]!;
    if (t.type === 'punct' && t.value === '{') { frames.push({}); continue; }
    if (t.type === 'punct' && t.value === '}') {
      const f = frames.pop();
      if (f?.name?.value && TOOL_NAME.test(f.name.value) && f.family) out.push({ name: f.name.value, family: f.family.value ?? '', line: f.name.line, description: f.description?.concat ?? '' });
      continue;
    }
    const frame = frames[frames.length - 1];
    if (!frame) continue;
    const prev = code[k - 1];
    if ((t.type === 'ident' || t.type === 'string') && code[k + 1]?.value === ':' && prev && (prev.value === '{' || prev.value === ',')) {
      const key = t.type === 'string' ? t.value.slice(1, -1) : t.value;
      if (key !== 'name' && key !== 'family' && key !== 'description') continue;
      const v = code[k + 2];
      const first = v ? unquote(v) : null;
      // join "a" + "b" concatenations and template pieces of the value
      let concat = first ?? '';
      let m = k + 3;
      while (code[m]?.value === '+' && code[m + 1] && unquote(code[m + 1]!) !== null) { concat += unquote(code[m + 1]!)!; m += 2; }
      if (v && v.type === 'template' && !v.value.endsWith('`')) {
        concat = v.value.slice(1, -2);
        for (let q = k + 3; q < code.length && q < k + 400; q++) { const w = code[q]!; if (w.type === 'template') { concat += ` ${w.value.replace(/^\}/, '').replace(/(`|\$\{)$/, '')}`; if (w.value.endsWith('`')) break; } }
      }
      frame[key] = { value: first, line: t.line, concat };
    }
  }
  return out;
}

/** A JSX control and whether it carries a tooltip / accessible name. */
export interface ControlSource { tag: string; line: number; hasTooltip: boolean; via: string | null }

const CONTROL_TAGS = /<(button|input|select|textarea|Button|IconButton|Select|TextInput|NumberInput|Checkbox|Slider)(?=[\s/>])/g;

/** JSX controls in a TSX source (inside code only; matches in strings and comments are ignored). */
export function extractControls(src: string): ControlSource[] {
  const tokens = tokenize(src);
  // terminated string literals are masked; an unterminated "string" is JSX text with an apostrophe
  const masked = tokens.filter((t) => t.type === 'comment' || t.type === 'doc' || t.type === 'template' || t.type === 'regex' || (t.type === 'string' && t.value.length >= 2 && t.value.endsWith(t.value[0]!)))
    .map((t) => [t.start, t.end] as const);
  const inMasked = (pos: number) => masked.some(([a, b]) => pos >= a && pos < b);
  const out: ControlSource[] = [];
  CONTROL_TAGS.lastIndex = 0;
  for (let m = CONTROL_TAGS.exec(src); m; m = CONTROL_TAGS.exec(src)) {
    if (inMasked(m.index)) continue;
    // the character before "<" must make it a JSX tag, not a comparison / generic argument
    const before = src.slice(Math.max(0, m.index - 30), m.index).replace(/\s+$/, '');
    if (/[\w)\]]$/.test(before) && !/\b(return|\?|:|&&|\|\|)$/.test(before)) continue;
    // scan attributes to the end of the opening tag
    let k = m.index + m[0].length, brace = 0;
    let attrs = '';
    while (k < src.length) {
      const c = src[k]!;
      if (brace === 0 && (c === '>' || (c === '/' && src[k + 1] === '>'))) break;
      if (c === '"' || c === "'") { const q = src.indexOf(c, k + 1); attrs += src.slice(k, q < 0 ? src.length : q + 1); k = q < 0 ? src.length : q + 1; continue; }
      if (c === '`') { const q = src.indexOf('`', k + 1); attrs += src.slice(k, q < 0 ? src.length : q + 1); k = q < 0 ? src.length : q + 1; continue; }
      if (c === '{') brace++;
      else if (c === '}') brace--;
      attrs += c;
      k++;
    }
    const tag = m[1]!;
    if (tag === 'input' && /\btype=["'](hidden)["']/.test(attrs)) continue;
    const top = attrs.replace(/\{[^{}]*\}/g, (s) => s.replace(/\b(title|aria-label|label)=/g, '')); // ignore attributes inside expressions
    const via = /(^|\s)title=/.test(top) ? 'title' : /(^|\s)aria-label=/.test(top) ? 'aria-label' : /(^|\s)aria-labelledby=/.test(top) ? 'aria-labelledby' : tag === 'IconButton' && /(^|\s)label=/.test(top) ? 'label' : null;
    const line = src.slice(0, m.index).split('\n').length;
    out.push({ tag, line, hasTooltip: via !== null, via });
  }
  return out;
}

/** Render API docs of one package as markdown (used for the bundled reference). */
export function apiDocsToMarkdown(pkg: string, modules: { file: string; symbols: ApiSymbol[] }[]): string {
  const esc = (s: string) => s.replace(/([\\`*_[\]<>|#])/g, '\\$1');
  const parts = [`## ${pkg}`];
  for (const m of modules) {
    if (!m.symbols.length) continue;
    parts.push(`### ${esc(m.file)}`);
    for (const s of m.symbols) {
      const sig = s.signature ? `\`${s.signature.replace(/`/g, "'")}\`` : `\`${s.name}\``;
      parts.push(`- **${esc(s.name)}** (${s.kind}) — ${s.summary ? esc(s.summary) : '_undocumented_'}\n  ${sig}`);
    }
  }
  return parts.join('\n\n');
}

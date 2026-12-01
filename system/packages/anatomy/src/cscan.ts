/**
 * Tolerant C / C++ declaration scanner (pure TypeScript, no parser generator, no native code).
 *
 * It is not a compiler front end. It tokenises a file, follows brace depth, and recognises top-level
 * definitions well enough for navigation and for the semantic extractors: functions (signature, line range,
 * callees), structs / unions / enums / typedefs, macros (with numeric values where they evaluate), globals
 * (with array sizes where computable) and include directives. Both branches of every `#if` are scanned;
 * brace depth is restored at `#else` so alternative branches do not unbalance it. Anything it had to guess
 * (macro-wrapped definitions, K&R parameter lists, declarators it could not name) is flagged `approximate`.
 */

/** Version of the C scanner's output; part of the fact-cache key. */
export const CSCAN_VERSION = 5;

/** An #include directive. */
export interface CInclude { target: string; system: boolean; line: number }
/** A #define, with its parameters, body and constant value when it evaluates. */
export interface CMacro { name: string; params: string[] | null; body: string; line: number; value: number | null }
/**
 * One direct call. `args` holds the top-level argument texts (whitespace-normalised, each capped at 64 characters,
 * at most 10) when the argument list is short enough to keep; it is absent for long or unbalanced lists.
 * `depth` is the brace depth inside the function body (0 = top level), `loop` is true inside a for / while / do body.
 */
export interface CCallSite { name: string; line: number; args?: string[]; depth?: number; loop?: boolean }
/** A control constant (button, encoder, key) tested or passed in a function. */
export interface CControlUse {
  /** Control constant as written, e.g. `BTN_PLAY`, `EN_K1`, `ENC_KNOB3`. */
  control: string;
  line: number;
  /** How it was used: inside an `if (...)` condition, a `case` label, or as a call argument. */
  via: 'if' | 'case' | 'arg';
  /** Trimmed text of the statement the condition guards / the call it is passed to. */
  action: string;
}
/** An assignment to a UI state variable (page, screen, mode, …). */
export interface CStateSet { variable: string; value: string; line: number }
/** A function definition found by the tolerant scanner, with its body facts. */
export interface CFunction {
  name: string;
  signature: string;
  line: number;
  endLine: number;
  isStatic: boolean;
  /** Ordered direct call sites by name (macros included; resolved at tree level). Capped. */
  calls: CCallSite[];
  /** Calls through something that is not a plain name: `p->render(...)`, `(*fp)(...)`, `table[i](...)`. */
  indirectCalls: number;
  /** Identifiers used as values (assigned, passed, stored): candidates for function-pointer use. Capped. */
  refs: string[];
  strings: Array<{ text: string; line: number }>;
  controls: CControlUse[];
  stateSets: CStateSet[];
  /** Attribute / section macros seen in the head, e.g. `FM1_AUDIO_CODE`. */
  attrs: string[];
  approximate: boolean;
  /** `for (;;)` / `while (1)` line inside the body, if any (start of the main loop). */
  loopLine: number | null;
}
/** A function declaration without a body. */
export interface CPrototype { name: string; signature: string; line: number }
/** A struct / union field. */
export interface CField { name: string; type: string; dims: string[]; fnptr: boolean; line: number }
/** An enum member with its value when it evaluates. */
export interface CEnumMember { name: string; value: number | null; line: number }
/** A struct, union, enum, typedef or class declaration. */
export interface CType {
  kind: 'struct' | 'union' | 'enum' | 'typedef' | 'class';
  name: string;
  line: number;
  endLine: number;
  fields?: CField[];
  members?: CEnumMember[];
  /** typedef: the aliased type text */
  alias?: string;
  anonymous?: boolean;
}
/** Summary of a global's initialiser (rows, numeric preview, referenced names, capped text). */
export interface CGlobalInit {
  /** Top-level elements of a brace initialiser (rows of a table), when it is one. */
  count: number | null;
  numeric: boolean;
  preview: number[];
  /** Initialiser source text, whitespace-normalised and capped. */
  text: string;
  truncated: boolean;
  /** Identifiers inside the initialiser (function / table references). Capped. */
  refs: string[];
}
/** A file-scope variable definition. */
export interface CGlobal {
  name: string;
  type: string;
  line: number;
  endLine: number;
  isStatic: boolean;
  isConst: boolean;
  isExtern: boolean;
  dims: string[];
  init: CGlobalInit | null;
  /** Section attribute text when present (`.pool`, `.volatile_ram.fm1`, …). */
  section: string | null;
}
/** Everything the scanner found in one C / C++ file. */
export interface CScanResult {
  version: number;
  lines: number;
  includes: CInclude[];
  macros: CMacro[];
  functions: CFunction[];
  prototypes: CPrototype[];
  types: CType[];
  globals: CGlobal[];
  /** Top-level `NAME(args);` / `NAME(args) { … }` forms that are macro invocations, by name. */
  macroCalls: Array<{ name: string; line: number }>;
  /** Number of constructs the scanner skipped without classifying. */
  skipped: number;
}

// ---------------------------------------------------------------------------------------------
// Tokeniser
// ---------------------------------------------------------------------------------------------

const T_ID = 1, T_NUM = 2, T_STR = 3, T_CHR = 4, T_PUN = 5, T_PP = 6;
interface Tok { t: number; s: string; line: number; endLine?: number }

const isIdStart = (c: number): boolean => (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95 || c === 36 || c > 127;
const isIdPart = (c: number): boolean => isIdStart(c) || (c >= 48 && c <= 57);
const isDigit = (c: number): boolean => c >= 48 && c <= 57;

/** Tokenise C / C++ source (comments dropped, preprocessor lines kept as single tokens). */
export function tokenizeC(text: string): Tok[] {
  const out: Tok[] = [];
  const n = text.length;
  let i = 0, line = 1, lineStart = true;
  while (i < n) {
    const c = text.charCodeAt(i);
    if (c === 10) { line++; i++; lineStart = true; continue; }
    if (c === 32 || c === 9 || c === 13 || c === 12 || c === 11) { i++; continue; }
    if (c === 92 && (text.charCodeAt(i + 1) === 10 || (text.charCodeAt(i + 1) === 13 && text.charCodeAt(i + 2) === 10))) { i += text.charCodeAt(i + 1) === 13 ? 3 : 2; line++; continue; }
    if (c === 47) {
      const d = text.charCodeAt(i + 1);
      if (d === 47) { // line comment (honours backslash continuation)
        i += 2;
        while (i < n) { const e = text.charCodeAt(i); if (e === 10) { if (text.charCodeAt(i - 1) === 92 || (text.charCodeAt(i - 1) === 13 && text.charCodeAt(i - 2) === 92)) { line++; i++; continue; } break; } i++; }
        continue;
      }
      if (d === 42) {
        i += 2;
        while (i < n && !(text.charCodeAt(i) === 42 && text.charCodeAt(i + 1) === 47)) { if (text.charCodeAt(i) === 10) line++; i++; }
        i += 2;
        continue;
      }
    }
    if (c === 35 && lineStart) { // preprocessor directive, joined across continuations, comments removed
      const startLine = line;
      let s = '';
      i++;
      while (i < n) {
        const e = text.charCodeAt(i);
        if (e === 10) break;
        if (e === 92) {
          const f = text.charCodeAt(i + 1);
          if (f === 10) { i += 2; line++; s += ' '; continue; }
          if (f === 13 && text.charCodeAt(i + 2) === 10) { i += 3; line++; s += ' '; continue; }
        }
        if (e === 47 && text.charCodeAt(i + 1) === 47) { while (i < n && text.charCodeAt(i) !== 10) i++; break; }
        if (e === 47 && text.charCodeAt(i + 1) === 42) {
          i += 2;
          while (i < n && !(text.charCodeAt(i) === 42 && text.charCodeAt(i + 1) === 47)) { if (text.charCodeAt(i) === 10) line++; i++; }
          i += 2; s += ' ';
          continue;
        }
        if (e === 34 || e === 39) { // keep literals intact (a `//` inside a string is not a comment)
          const q = e; let j = i + 1;
          while (j < n && text.charCodeAt(j) !== q && text.charCodeAt(j) !== 10) { if (text.charCodeAt(j) === 92) j++; j++; }
          s += text.slice(i, Math.min(j + 1, n)); i = j + 1;
          continue;
        }
        if (e !== 13) s += text[i];
        i++;
      }
      out.push({ t: T_PP, s: s.trim(), line: startLine, endLine: line });
      continue;
    }
    lineStart = false;
    if (isIdStart(c)) {
      let j = i + 1;
      while (j < n && isIdPart(text.charCodeAt(j))) j++;
      // string / char prefixes: L"..", u8"..", R"(..)" are rare in firmware; the literal that follows is tokenised on its own
      out.push({ t: T_ID, s: text.slice(i, j), line });
      i = j;
      continue;
    }
    if (isDigit(c) || (c === 46 && isDigit(text.charCodeAt(i + 1)))) {
      let j = i + 1;
      while (j < n) {
        const e = text.charCodeAt(j);
        if (isIdPart(e) || e === 46 || e === 39) { j++; continue; }
        if ((e === 43 || e === 45) && /[eEpP]/.test(text[j - 1]!) && !/^0[xX]/.test(text.slice(i, i + 2))) { j++; continue; }
        break;
      }
      out.push({ t: T_NUM, s: text.slice(i, j), line });
      i = j;
      continue;
    }
    if (c === 34 || c === 39) {
      const startLine = line;
      let j = i + 1;
      while (j < n && text.charCodeAt(j) !== c) {
        const e = text.charCodeAt(j);
        if (e === 92) { if (text.charCodeAt(j + 1) === 10) line++; j += 2; continue; }
        if (e === 10) { line++; if (c === 39) break; }
        j++;
      }
      out.push({ t: c === 34 ? T_STR : T_CHR, s: text.slice(i + 1, j), line: startLine });
      i = j + 1;
      continue;
    }
    if (c === 58 && text.charCodeAt(i + 1) === 58) { out.push({ t: T_PUN, s: '::', line }); i += 2; continue; }
    if (c === 45 && text.charCodeAt(i + 1) === 62) { out.push({ t: T_PUN, s: '->', line }); i += 2; continue; }
    out.push({ t: T_PUN, s: text[i]!, line });
    i++;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Constant expressions
// ---------------------------------------------------------------------------------------------

/** Lookup of named constants for constant-expression evaluation. */
export type ConstEnv = (name: string) => number | null | undefined;

/** Parse a C integer / float literal (suffixes allowed), or null. */
export function parseCNumber(s: string): number | null {
  let t = s.replace(/'/g, '');
  if (/^0[xX][0-9a-fA-F]+[uUlL]*$/.test(t)) return Number.parseInt(t.replace(/[uUlL]+$/, ''), 16);
  if (/^0[bB][01]+[uUlL]*$/.test(t)) return Number.parseInt(t.slice(2).replace(/[uUlL]+$/, ''), 2);
  if (/^0[0-7]+[uUlL]*$/.test(t)) return Number.parseInt(t.replace(/[uUlL]+$/, ''), 8);
  if (/^[0-9]+[uUlL]*$/.test(t)) return Number.parseInt(t, 10);
  t = t.replace(/[fFlL]$/, '');
  if (/^([0-9]+\.?[0-9]*|\.[0-9]+)([eE][+-]?[0-9]+)?$/.test(t)) return Number.parseFloat(t);
  return null;
}

const CAST_WORDS = new Set(['unsigned', 'signed', 'int', 'long', 'short', 'char', 'float', 'double', 'size_t', 'uint8_t', 'uint16_t', 'uint32_t', 'uint64_t', 'int8_t', 'int16_t', 'int32_t', 'int64_t', 'const', 'uintptr_t', 'intptr_t', 'bool']);
const BIN_PREC: Record<string, number> = { '||': 1, '&&': 2, '|': 3, '^': 4, '&': 5, '==': 6, '!=': 6, '<': 7, '>': 7, '<=': 7, '>=': 7, '<<': 8, '>>': 8, '+': 9, '-': 9, '*': 10, '/': 10, '%': 10 };

/** Evaluate an integer constant expression; null when it does not evaluate (unknown identifier, sizeof, …). */
export function evalConstExpr(expr: string | Tok[], env?: ConstEnv, depth = 0): number | null {
  if (depth > 12) return null;
  const toks = typeof expr === 'string' ? tokenizeC(expr) : expr;
  if (!toks.length || toks.length > 200) return null;
  let p = 0;
  const peekOp = (): string | null => {
    const a = toks[p];
    if (!a || a.t !== T_PUN) return null;
    const b = toks[p + 1];
    const two = b && b.t === T_PUN ? a.s + b.s : '';
    if (two === '<<' || two === '>>' || two === '==' || two === '!=' || two === '<=' || two === '>=' || two === '&&' || two === '||') return two;
    return a.s in BIN_PREC ? a.s : null;
  };
  const primary = (): number | null => {
    const a = toks[p];
    if (!a) return null;
    if (a.t === T_NUM) { p++; return parseCNumber(a.s); }
    if (a.t === T_CHR) { p++; return a.s.length === 1 ? a.s.charCodeAt(0) : a.s === '\\0' ? 0 : a.s === '\\n' ? 10 : null; }
    if (a.t === T_ID) {
      if (a.s === 'sizeof' || a.s === 'defined' || a.s === 'offsetof') return null;
      p++;
      if (toks[p]?.s === '(') return null; // function-like macro / call
      const v = env?.(a.s);
      return typeof v === 'number' ? v : null;
    }
    if (a.t === T_PUN) {
      if (a.s === '(') {
        // cast: ( type-words [*] ) expr
        let q = p + 1, cast = false;
        while (toks[q] && toks[q]!.t === T_ID && (CAST_WORDS.has(toks[q]!.s) || /_t$/.test(toks[q]!.s))) { q++; cast = true; }
        while (cast && toks[q]?.s === '*') q++;
        if (cast && toks[q]?.s === ')' && toks[q + 1] && toks[q + 1]!.s !== ')' && !(toks[q + 1]!.t === T_PUN && toks[q + 1]!.s in BIN_PREC && toks[q + 1]!.s !== '-' && toks[q + 1]!.s !== '+' && toks[q + 1]!.s !== '&' && toks[q + 1]!.s !== '*')) {
          p = q + 1;
          return unary();
        }
        p++;
        const v = binary(0);
        if (toks[p]?.s !== ')') return null;
        p++;
        return v;
      }
    }
    return null;
  };
  const unary = (): number | null => {
    const a = toks[p];
    if (a && a.t === T_PUN) {
      if (a.s === '-') { p++; const v = unary(); return v === null ? null : -v; }
      if (a.s === '+') { p++; return unary(); }
      if (a.s === '~') { p++; const v = unary(); return v === null ? null : (~v) >>> 0; }
      if (a.s === '!') { p++; const v = unary(); return v === null ? null : v ? 0 : 1; }
    }
    return primary();
  };
  const binary = (min: number): number | null => {
    let lhs = unary();
    for (;;) {
      const op = peekOp();
      if (!op || BIN_PREC[op]! < min) break;
      p += op.length;
      const rhs = binary(BIN_PREC[op]! + 1);
      if (lhs === null || rhs === null) { lhs = null; continue; }
      switch (op) {
        case '+': lhs = lhs + rhs; break;
        case '-': lhs = lhs - rhs; break;
        case '*': lhs = lhs * rhs; break;
        case '/': lhs = rhs === 0 ? null : Math.trunc(lhs / rhs); break;
        case '%': lhs = rhs === 0 ? null : lhs % rhs; break;
        case '<<': lhs = rhs > 52 ? null : lhs * 2 ** rhs; break;
        case '>>': lhs = Math.floor(lhs / 2 ** rhs); break;
        case '&': lhs = Number(BigInt(Math.trunc(lhs)) & BigInt(Math.trunc(rhs))); break;
        case '|': lhs = Number(BigInt(Math.trunc(lhs)) | BigInt(Math.trunc(rhs))); break;
        case '^': lhs = Number(BigInt(Math.trunc(lhs)) ^ BigInt(Math.trunc(rhs))); break;
        case '==': lhs = lhs === rhs ? 1 : 0; break;
        case '!=': lhs = lhs !== rhs ? 1 : 0; break;
        case '<': lhs = lhs < rhs ? 1 : 0; break;
        case '>': lhs = lhs > rhs ? 1 : 0; break;
        case '<=': lhs = lhs <= rhs ? 1 : 0; break;
        case '>=': lhs = lhs >= rhs ? 1 : 0; break;
        case '&&': lhs = lhs && rhs ? 1 : 0; break;
        case '||': lhs = lhs || rhs ? 1 : 0; break;
      }
    }
    return lhs;
  };
  const v = binary(0);
  if (p !== toks.length) return null;
  return v !== null && Number.isFinite(v) ? v : null;
}

// ---------------------------------------------------------------------------------------------
// Scanner
// ---------------------------------------------------------------------------------------------

const KEYWORDS = new Set([
  'if', 'for', 'while', 'switch', 'return', 'sizeof', 'do', 'else', 'case', 'default', 'goto', 'break', 'continue', 'defined',
  'typeof', '__typeof__', 'alignof', '_Alignof', '__attribute__', '__attribute', '_Static_assert', 'static_assert', 'asm', '__asm__', '__asm',
  'catch', 'throw', 'new', 'delete', 'decltype', 'offsetof', '__builtin_expect', '__builtin_offsetof', '_Generic', 'alignas', '_Alignas', '__declspec',
]);
const STORAGE = new Set(['static', 'extern', 'inline', '__inline', '__inline__', 'const', 'volatile', 'register', 'constexpr', '_Noreturn', 'noinline', '__weak', 'weak', 'restrict', '__restrict']);
const AGG = new Set(['struct', 'union', 'enum', 'class']);
const CONTROL_RE = /^(?:BTN|BUTTON|BUT|B|EN|ENC|ENCODER|KNOB|KEY|K|PAD|SW|POT)_[A-Z0-9_]+$/;
const STATE_VARS = new Set(['page', 'screen', 'mode', 'view', 'ui_page', 'cur_page', 'ui_mode', 'layer', 'menu', 'state', 'ui_state', 'screen_id', 'page_id', 'current_page', 'ui_screen']);
const MAX_CALLS = 600, MAX_REFS = 120, MAX_STRINGS = 60, MAX_CONTROLS = 200, MAX_INIT_TEXT = 6000, MAX_INIT_REFS = 400;

// Joins token texts. Pieces are collected in an array and the last character is tracked separately: reading the end
// of a growing concatenated string flattens it every time, which made a 2 MB table (FatFs ffunicode.c) take 30 s.
// Callers that keep only a prefix pass `maxLen`; the walk stops once that many characters exist.
const text = (toks: readonly Tok[], from = 0, to = toks.length, maxLen = Infinity): string => {
  const parts: string[] = [];
  let len = 0, last = -1;
  for (let i = from; i < to; i++) {
    const t = toks[i]!;
    const piece = t.t === T_STR ? `"${t.s}"` : t.t === T_CHR ? `'${t.s}'` : t.s;
    if (last >= 0 && needsSpace(last, piece.charCodeAt(0))) { parts.push(' '); len++; }
    parts.push(piece);
    len += piece.length;
    last = piece.charCodeAt(piece.length - 1);
    if (len > maxLen) break;
  }
  return parts.join('');
};
function needsSpace(a: number, b: number): boolean {
  const wa = isIdPart(a) || a === 34 || a === 39, wb = isIdPart(b) || b === 34 || b === 39;
  if (wa && wb) return true;
  if (a === 44 /* , */) return true;
  if ((a === 41 /* ) */ || a === 42 /* * */) && wb) return a === 41;
  return false;
}

/** Index of the token matching the opener at `i` (`(`, `{`, `[`), or toks.length when unbalanced. */
function matchClose(toks: readonly Tok[], i: number): number {
  const open = toks[i]!.s, close = open === '(' ? ')' : open === '{' ? '}' : ']';
  let d = 0;
  for (let j = i; j < toks.length; j++) {
    const t = toks[j]!;
    if (t.t !== T_PUN) continue;
    if (t.s === open) d++;
    else if (t.s === close) { d--; if (d === 0) return j; }
  }
  return toks.length;
}

function splitTop(toks: readonly Tok[], sep: string): Tok[][] {
  const out: Tok[][] = [];
  let cur: Tok[] = [], d = 0;
  for (const t of toks) {
    if (t.t === T_PUN) {
      if (t.s === '(' || t.s === '{' || t.s === '[') d++;
      else if (t.s === ')' || t.s === '}' || t.s === ']') d--;
      else if (t.s === sep && d === 0) { out.push(cur); cur = []; continue; }
    }
    cur.push(t);
  }
  if (cur.length) out.push(cur);
  return out;
}

/** Remove `__attribute__((…))`, `__declspec(…)`, `alignas(…)`, `asm("…")` groups; returns the section name when one is set. */
function stripAttributes(toks: Tok[]): { toks: Tok[]; section: string | null } {
  const out: Tok[] = [];
  let section: string | null = null;
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i]!;
    if (t.t === T_ID && (t.s === '__attribute__' || t.s === '__attribute' || t.s === '__declspec' || t.s === 'alignas' || t.s === '_Alignas' || t.s === '__asm__' || t.s === 'asm') && toks[i + 1]?.s === '(') {
      const e = matchClose(toks, i + 1);
      for (let j = i + 2; j < e; j++) if (toks[j]!.t === T_ID && toks[j]!.s === 'section' && toks[j + 2]?.t === T_STR) section = toks[j + 2]!.s;
      i = e;
      continue;
    }
    out.push(t);
  }
  return { toks: out, section };
}

interface Declarator { name: string | null; type: string; dims: string[]; fnptr: boolean; init: Tok[] | null; line: number }

/** Split `type a[3], *b = x` style declarations into declarators. `base` is the token run before the first declarator. */
function parseDeclarators(toks: Tok[]): Declarator[] {
  const parts = splitTop(toks, ',');
  const out: Declarator[] = [];
  let baseType = '';
  parts.forEach((part, idx) => {
    let init: Tok[] | null = null;
    let d = 0, eq = -1;
    for (let i = 0; i < part.length; i++) {
      const t = part[i]!;
      if (t.t !== T_PUN) continue;
      if (t.s === '(' || t.s === '[' || t.s === '{') d++;
      else if (t.s === ')' || t.s === ']' || t.s === '}') d--;
      else if (t.s === '=' && d === 0 && part[i + 1]?.s !== '=' && part[i - 1]?.s !== '=' && part[i - 1]?.s !== '!' && part[i - 1]?.s !== '<' && part[i - 1]?.s !== '>') { eq = i; break; }
    }
    let decl = part;
    if (eq >= 0) { init = part.slice(eq + 1); decl = part.slice(0, eq); }
    // bit-field width
    const colon = decl.findIndex((t, i) => t.t === T_PUN && t.s === ':' && i > 0);
    if (colon > 0) decl = decl.slice(0, colon);
    const dims: string[] = [];
    let end = decl.length;
    while (end > 0 && decl[end - 1]!.s === ']') {
      let j = end - 1, dd = 0;
      for (; j >= 0; j--) { const s = decl[j]!.s; if (decl[j]!.t === T_PUN && s === ']') dd++; else if (decl[j]!.t === T_PUN && s === '[') { dd--; if (dd === 0) break; } }
      if (j < 0) break;
      dims.unshift(text(decl, j + 1, end - 1));
      end = j;
    }
    decl = decl.slice(0, end);
    let name: string | null = null, fnptr = false, typeToks: Tok[] = decl;
    // function pointer / parenthesised declarator: `ret (*name)(args)` or `ret (*name[4])(args)`
    const lp = decl.findIndex((t) => t.t === T_PUN && t.s === '(');
    if (lp >= 0 && (decl[lp + 1]?.s === '*' || decl[lp + 1]?.s === '^')) {
      const rp = matchClose(decl, lp);
      for (let j = lp + 1; j < rp; j++) if (decl[j]!.t === T_ID && !STORAGE.has(decl[j]!.s)) { name = decl[j]!.s; break; }
      for (let j = lp + 1; j < rp; j++) if (decl[j]!.s === '[') { const e = matchClose(decl, j); dims.push(text(decl, j + 1, e)); j = e; }
      fnptr = decl[rp + 1]?.s === '(';
      typeToks = [...decl.slice(0, lp), ...decl.slice(lp, lp + 2), ...decl.slice(rp)];
    } else {
      let j = decl.length - 1;
      while (j >= 0 && decl[j]!.t !== T_ID) j--;
      if (j >= 0) { name = decl[j]!.s; typeToks = decl.slice(0, j); }
    }
    if (idx === 0) {
      let k = typeToks.length;
      while (k > 0 && typeToks[k - 1]!.s === '*') k--;
      baseType = text(typeToks, 0, k);
    }
    const stars = idx === 0 ? '' : typeToks.filter((t) => t.s === '*').map(() => '*').join('');
    out.push({ name, type: idx === 0 ? text(typeToks) : (baseType + (stars ? ' ' + stars : '')), dims, fnptr, init, line: part[0]?.line ?? 0 });
  });
  return out;
}

function summariseInit(init: Tok[], env: ConstEnv): CGlobalInit {
  let count: number | null = null, numeric = false;
  const preview: number[] = [];
  const refs: string[] = [];
  const seen = new Set<string>();
  for (const t of init) if (t.t === T_ID && !seen.has(t.s) && refs.length < MAX_INIT_REFS) { seen.add(t.s); refs.push(t.s); }
  if (init[0]?.s === '{') {
    const e = matchClose(init, 0);
    const rows = splitTop(init.slice(1, e), ',').filter((r) => r.length > 0);
    count = rows.length;
    numeric = rows.length > 0;
    for (const r of rows) {
      const v = r.length <= 8 ? evalConstExpr(r, env) : null;
      if (v === null) { numeric = false; if (preview.length >= 16) break; continue; }
      if (preview.length < 16) preview.push(v);
      else if (!numeric) break;
    }
    if (!numeric) preview.length = Math.min(preview.length, 16);
  } else {
    const v = evalConstExpr(init, env);
    if (v !== null) { numeric = true; preview.push(v); }
  }
  let s = text(init, 0, init.length, MAX_INIT_TEXT);
  const truncated = s.length > MAX_INIT_TEXT;
  if (truncated) s = s.slice(0, MAX_INIT_TEXT);
  return { count, numeric, preview, text: s, truncated, refs };
}

/** Tolerant single-pass C / C++ declaration scanner: functions with line ranges, calls (with arguments), types, macros, globals, includes, control uses. */
export function scanC(source: string): CScanResult {
  const toks = tokenizeC(source);
  const res: CScanResult = { version: CSCAN_VERSION, lines: 1, includes: [], macros: [], functions: [], prototypes: [], types: [], globals: [], macroCalls: [], skipped: 0 };
  for (let i = 0; i < source.length; i++) if (source.charCodeAt(i) === 10) res.lines++;

  const consts = new Map<string, number>();
  const macroBodies = new Map<string, string>();
  const env: ConstEnv = (name) => {
    const v = consts.get(name);
    if (v !== undefined) return v;
    const b = macroBodies.get(name);
    if (b !== undefined && b.length < 200) { macroBodies.delete(name); const r = evalConstExpr(b, env, 1); macroBodies.set(name, b); if (r !== null) consts.set(name, r); return r; }
    return null;
  };

  // ---- directives --------------------------------------------------------------------------
  const code: Tok[] = [];
  /** code-token index where each directive sits, to restore brace depth at #else. */
  const condMarks: Array<{ at: number; kind: 'if' | 'else' | 'endif' }> = [];
  for (const t of toks) {
    if (t.t !== T_PP) { code.push(t); continue; }
    const m = /^([a-z_]+)\s*(.*)$/s.exec(t.s);
    if (!m) continue;
    const dir = m[1]!, rest = m[2]!;
    if (dir === 'include' || dir === 'include_next' || dir === 'import') {
      const q = /^"([^"]+)"/.exec(rest), a = /^<([^>]+)>/.exec(rest);
      if (q) res.includes.push({ target: q[1]!, system: false, line: t.line });
      else if (a) res.includes.push({ target: a[1]!, system: true, line: t.line });
    } else if (dir === 'define') {
      const dm = /^([A-Za-z_$][A-Za-z0-9_$]*)(\(([^)]*)\))?\s*(.*)$/s.exec(rest);
      if (dm) {
        const params = dm[2] !== undefined ? dm[3]!.split(',').map((s) => s.trim()).filter(Boolean) : null;
        const body = dm[4]!.replace(/\s+/g, ' ').trim();
        res.macros.push({ name: dm[1]!, params, body: body.length > 400 ? body.slice(0, 400) : body, line: t.line, value: null });
        if (!params && body) macroBodies.set(dm[1]!, body);
      }
    } else if (dir === 'if' || dir === 'ifdef' || dir === 'ifndef') condMarks.push({ at: code.length, kind: 'if' });
    else if (dir === 'else' || dir === 'elif' || dir === 'elifdef' || dir === 'elifndef') condMarks.push({ at: code.length, kind: 'else' });
    else if (dir === 'endif') condMarks.push({ at: code.length, kind: 'endif' });
  }
  for (const m of res.macros) if (!m.params && m.body) m.value = evalConstExpr(m.body, env, 1);

  // ---- brace depth per token, corrected for conditional branches -----------------------------
  // depthFix[i] = amount to add to the running depth before token i (restores the depth of the matching #if at #else).
  const fix = new Map<number, number>();
  {
    let d = 0, mi = 0;
    const stack: number[] = [];
    for (let i = 0; i <= code.length; i++) {
      while (mi < condMarks.length && condMarks[mi]!.at === i) {
        const mk = condMarks[mi++]!;
        if (mk.kind === 'if') stack.push(d);
        else if (mk.kind === 'else') { const base = stack[stack.length - 1]; if (base !== undefined && base !== d) { fix.set(i, (fix.get(i) ?? 0) + (base - d)); d = base; } }
        else stack.pop();
      }
      const t = code[i];
      if (t && t.t === T_PUN) { if (t.s === '{') d++; else if (t.s === '}') d = Math.max(0, d - 1); }
    }
  }
  /** Matching `}` for the `{` at i, honouring the conditional corrections. */
  let cutByCond = false;
  const closeBrace = (i: number): number => {
    let d = 0;
    cutByCond = false;
    for (let j = i; j < code.length; j++) {
      const f = j > i ? fix.get(j) : undefined;
      if (f) { d += f; if (d <= 0) { cutByCond = true; return j - 1; } }
      const t = code[j]!;
      if (t.t !== T_PUN) continue;
      if (t.s === '{') d++;
      else if (t.s === '}') { d--; if (d === 0) return j; }
    }
    return code.length - 1;
  };

  const functionNames = new Set<string>();

  const analyseBody = (fn: CFunction, from: number, to: number): void => {
    const calls = fn.calls, refs = new Set<string>();
    let parenIf: { until: number; controls: Array<{ control: string; line: number }> } | null = null;
    let depth = 0;
    const loopEnds: number[] = [];
    for (let i = from; i < to; i++) {
      const t = code[i]!;
      while (loopEnds.length && loopEnds[loopEnds.length - 1]! < i) loopEnds.pop();
      if (t.t === T_STR) {
        if (fn.strings.length < MAX_STRINGS && t.s.length >= 2 && t.s.length <= 120) fn.strings.push({ text: t.s, line: t.line });
        continue;
      }
      if (t.t === T_PUN) {
        if (t.s === '{') depth++;
        else if (t.s === '}') depth = Math.max(0, depth - 1);
        if (t.s === '(' && i > from) {
          const prev = code[i - 1]!;
          if (prev.t === T_PUN && (prev.s === ')' || prev.s === ']')) {
            // `(*fp)(…)`, `tab[i](…)`, `(cast)(x)` — count only when the previous group is not a keyword condition
            const open = (() => { let d = 0; for (let j = i - 1; j >= from; j--) { const s = code[j]!; if (s.t !== T_PUN) continue; if (s.s === ')' || s.s === ']') d++; else if (s.s === '(' || s.s === '[') { d--; if (d === 0) return j; } } return -1; })();
            const before = open > from ? code[open - 1]! : null;
            const isCtl = before && before.t === T_ID && KEYWORDS.has(before.s);
            const looksCast = prev.s === ')' && open >= 0 && code.slice(open + 1, i - 1).every((x) => x.t === T_ID || x.s === '*') && i - 1 - open - 1 <= 4 && code[open + 1]?.s !== '*';
            if (!isCtl && !looksCast && (prev.s === ']' || code[open + 1]?.s === '*')) fn.indirectCalls++;
          }
        }
        continue;
      }
      if (t.t !== T_ID) continue;
      const next = code[i + 1], prev = i > from ? code[i - 1]! : null;
      if ((t.s === 'for' && next?.s === '(' && code[i + 2]?.s === ';' && code[i + 3]?.s === ';' && code[i + 4]?.s === ')') ||
          (t.s === 'while' && next?.s === '(' && code[i + 2]?.t === T_NUM && code[i + 2]?.s !== '0' && code[i + 3]?.s === ')' && code[i + 4]?.s !== ';')) {
        if (fn.loopLine === null) fn.loopLine = t.line;
      }
      if ((t.s === 'for' || t.s === 'while') && next?.s === '(' || (t.s === 'do' && next?.s === '{')) {
        // extent of the loop body, so calls inside it can be marked as repeated
        const bodyAt = t.s === 'do' ? i + 1 : matchClose(code, i + 1) + 1;
        let end = bodyAt;
        if (code[bodyAt]?.s === '{') end = Math.min(closeBrace(bodyAt), to);
        else if (code[bodyAt]?.s !== ';') { let d = 0; while (end < to) { const x = code[end]!; if (x.t === T_PUN) { if (x.s === '(' || x.s === '{') d++; else if (x.s === ')' || x.s === '}') d--; else if (x.s === ';' && d <= 0) break; } end++; } }
        if (end > i && (!loopEnds.length || end <= loopEnds[loopEnds.length - 1]!)) loopEnds.push(end);
        else if (end > i) { loopEnds.push(end); loopEnds.sort((a, b) => b - a); }
      }
      if (t.s === 'if' && next?.s === '(') {
        const e = matchClose(code, i + 1);
        const found: Array<{ control: string; line: number }> = [];
        for (let j = i + 2; j < e && j < to; j++) if (code[j]!.t === T_ID && CONTROL_RE.test(code[j]!.s) && code[j + 1]?.s !== '(') found.push({ control: code[j]!.s, line: code[j]!.line });
        if (found.length && fn.controls.length < MAX_CONTROLS) {
          // the guarded statement: a block or up to the next `;`
          let s = e + 1, stop: number;
          if (code[s]?.s === '{') stop = Math.min(closeBrace(s), to);
          else { stop = s; let d = 0; while (stop < to) { const x = code[stop]!; if (x.t === T_PUN) { if (x.s === '(' || x.s === '{') d++; else if (x.s === ')' || x.s === '}') d--; else if (x.s === ';' && d <= 0) break; } stop++; } }
          let action = text(code, s, Math.min(stop + 1, s + 60));
          if (action.length > 140) action = action.slice(0, 137) + '...';
          for (const f of found) fn.controls.push({ control: f.control, line: f.line, via: 'if', action });
        }
        void parenIf; parenIf = null;
        continue;
      }
      if (t.s === 'case' && next?.t === T_ID && CONTROL_RE.test(next.s) && fn.controls.length < MAX_CONTROLS) {
        let stop = i + 3, d = 0;
        while (stop < to) { const x = code[stop]!; if (x.t === T_ID && (x.s === 'case' || x.s === 'default' || x.s === 'break') && d === 0) break; if (x.t === T_PUN) { if (x.s === '{') d++; else if (x.s === '}') { if (d === 0) break; d--; } } stop++; }
        let action = text(code, i + 3, Math.min(stop, i + 60));
        if (action.length > 140) action = action.slice(0, 137) + '...';
        fn.controls.push({ control: next.s, line: next.line, via: 'case', action });
        continue;
      }
      if (KEYWORDS.has(t.s)) continue;
      if (next && next.t === T_PUN && next.s === '(') {
        if (prev && prev.t === T_PUN && (prev.s === '.' || prev.s === '->')) { fn.indirectCalls++; continue; }
        if (calls.length < MAX_CALLS) {
          const site: CCallSite = { name: t.s, line: t.line };
          const close = matchClose(code, i + 1);
          if (close < to && close - i <= 160) {
            const args: string[] = [];
            let d = 0, s0 = i + 2, ok = true;
            for (let j = i + 2; j <= close; j++) {
              const x = code[j]!;
              if (x.t === T_PUN) {
                if (x.s === '(' || x.s === '[' || x.s === '{') d++;
                else if ((x.s === ')' || x.s === ']' || x.s === '}') && j < close) d--;
                if ((x.s === ',' && d === 0) || j === close) {
                  if (j > s0) { let a = text(code, s0, j); if (a.length > 64) a = a.slice(0, 61) + '...'; args.push(a); }
                  s0 = j + 1;
                  if (args.length > 10) { ok = false; break; }
                }
              }
            }
            if (ok) site.args = args;
          }
          if (depth) site.depth = depth;
          if (loopEnds.length) site.loop = true;
          calls.push(site);
        }
        // control constant passed straight into a call: `plat_enc(EN_K1)`, `link_enc_take(ENC_KNOB1)`
        const a = code[i + 2], b = code[i + 3];
        if (a && a.t === T_ID && CONTROL_RE.test(a.s) && b && (b.s === ')' || b.s === ',') && fn.controls.length < MAX_CONTROLS) {
          // capture the enclosing statement
          let s = i, e = i;
          while (s > from && !(code[s - 1]!.t === T_PUN && (code[s - 1]!.s === ';' || code[s - 1]!.s === '{' || code[s - 1]!.s === '}'))) s--;
          let d = 0;
          while (e < to) { const x = code[e]!; if (x.t === T_PUN) { if (x.s === '{') d++; else if (x.s === '}') { d--; if (d <= 0) break; } else if (x.s === ';' && d === 0) break; } e++; }
          let action = text(code, s, Math.min(e + 1, s + 70));
          if (action.length > 140) action = action.slice(0, 137) + '...';
          fn.controls.push({ control: a.s, line: a.line, via: 'arg', action });
        }
        continue;
      }
      // value use: `= name`, `(name,`, `, name)`, `&name`
      if (prev && prev.t === T_PUN && next && next.t === T_PUN && (prev.s === '=' || prev.s === ',' || prev.s === '(' || prev.s === '&' || prev.s === '?' || prev.s === ':' || prev.s === '{') && (next.s === ',' || next.s === ')' || next.s === ';' || next.s === '}' || next.s === ':')) {
        if (refs.size < MAX_REFS && t.s.length > 2 && !/^[A-Z0-9_]+$/.test(t.s)) refs.add(t.s);
      }
      // state variable assignment: `page = X;` / `page ^= 1u;`
      if (STATE_VARS.has(t.s) && next && next.t === T_PUN && prev?.s !== '.' && prev?.s !== '->') {
        let k = i + 1, op = '';
        while (code[k] && code[k]!.t === T_PUN && '=^|&+-'.includes(code[k]!.s) && k < i + 3) { op += code[k]!.s; k++; }
        if ((op === '=' || op === '^=' || op === '|=' || op === '+=' || op === '-=') && code[k] && code[k]!.s !== '=') {
          let e = k; let d = 0;
          while (e < to && e < k + 12) { const x = code[e]!; if (x.t === T_PUN) { if (x.s === '(') d++; else if (x.s === ')') { if (d === 0) break; d--; } else if ((x.s === ';' || x.s === ',') && d === 0) break; } e++; }
          if (fn.stateSets.length < 80) fn.stateSets.push({ variable: t.s, value: (op === '=' ? '' : op + ' ') + text(code, k, e), line: t.line });
        }
      }
    }
    fn.refs = [...refs];
  };

  const addAggregate = (kw: string, name: string | null, open: number, close: number, startLine: number): CType => {
    const body = code.slice(open + 1, close);
    const ty: CType = { kind: kw as CType['kind'], name: name ?? `<anonymous@${startLine}>`, line: startLine, endLine: code[close]?.line ?? startLine, anonymous: !name };
    if (kw === 'enum') {
      ty.members = [];
      let next: number | null = 0;
      for (const part of splitTop(body, ',')) {
        if (!part.length || part[0]!.t !== T_ID) continue;
        let v: number | null = next;
        if (part[1]?.s === '=') v = evalConstExpr(part.slice(2), env);
        ty.members.push({ name: part[0]!.s, value: v, line: part[0]!.line });
        if (v !== null) consts.set(part[0]!.s, v);
        next = v === null ? null : v + 1;
      }
    } else {
      ty.fields = [];
      let cur: Tok[] = [], d = 0;
      for (let i = 0; i < body.length; i++) {
        const t = body[i]!;
        if (t.t === T_PUN) {
          if (t.s === '{') {
            // nested aggregate: skip its body, keep a marker so the declarator after it is named
            let dd = 0, j = i;
            for (; j < body.length; j++) { const s = body[j]!; if (s.t !== T_PUN) continue; if (s.s === '{') dd++; else if (s.s === '}') { dd--; if (dd === 0) break; } }
            cur.push({ t: T_ID, s: '{…}', line: t.line });
            i = j;
            continue;
          }
          if (t.s === '(' || t.s === '[') d++;
          else if (t.s === ')' || t.s === ']') d--;
          else if (t.s === ';' && d === 0) {
            if (cur.length) {
              const nested = cur.some((x) => x.s === '{…}');
              const clean = stripAttributes(cur).toks;
              if (nested) {
                const k = clean.findIndex((x) => x.s === '{…}');
                const head = text(clean, 0, k) + ' {…}';
                const decls = clean.slice(k + 1);
                if (decls.length) for (const dcl of parseDeclarators(decls)) { if (dcl.name) ty.fields.push({ name: dcl.name, type: head, dims: dcl.dims, fnptr: false, line: dcl.line || t.line }); }
                else ty.fields.push({ name: '<anonymous>', type: head, dims: [], fnptr: false, line: cur[0]!.line });
              } else if (clean.some((x) => x.s === '(' ) && !clean.some((x, xi) => x.s === '(' && clean[xi + 1]?.s === '*')) {
                // C++ method declaration inside a class/struct: not a field
              } else {
                for (const dcl of parseDeclarators(clean)) if (dcl.name) ty.fields.push({ name: dcl.name, type: dcl.type, dims: dcl.dims, fnptr: dcl.fnptr, line: dcl.line || t.line });
              }
            }
            cur = [];
            continue;
          }
        }
        cur.push(t);
      }
    }
    res.types.push(ty);
    return ty;
  };

  const addGlobals = (declToks: Tok[], typeOverride: string | null, storage: { isStatic: boolean; isConst: boolean; isExtern: boolean }, section: string | null, endLine: number): void => {
    for (const d of parseDeclarators(declToks)) {
      if (!d.name || KEYWORDS.has(d.name)) { res.skipped++; continue; }
      const type = typeOverride ? (typeOverride + (d.type && d.type !== typeOverride ? ' ' + d.type : '')).trim() : d.type;
      res.globals.push({
        name: d.name, type: type || 'int', line: d.line || endLine, endLine, isStatic: storage.isStatic, isConst: storage.isConst || /\bconst\b/.test(type), isExtern: storage.isExtern,
        dims: d.dims, init: d.init ? summariseInit(d.init, env) : null, section,
      });
    }
  };

  // ---- top level ---------------------------------------------------------------------------
  let i = 0;
  let head: Tok[] = [];
  let kr = false;
  let altCut = -1;
  const n = code.length;
  const flagsOf = (h: Tok[]) => ({ isStatic: h.some((t) => t.t === T_ID && t.s === 'static'), isConst: h.some((t) => t.t === T_ID && t.s === 'const'), isExtern: h.some((t) => t.t === T_ID && t.s === 'extern') });

  const finishStatement = (h0: Tok[], endLine: number): void => {
    if (!h0.length) return;
    const { toks: h, section } = stripAttributes(h0);
    if (!h.length) return;
    const first = h[0]!;
    if (first.t === T_ID && (first.s === 'using' || first.s === 'template' || first.s === 'namespace' || first.s === 'friend' || first.s === 'public' || first.s === 'private' || first.s === 'protected')) return;
    if (first.t === T_ID && (first.s === '_Static_assert' || first.s === 'static_assert')) return;
    const st = flagsOf(h);
    if (first.t === T_ID && first.s === 'typedef') {
      const body = h.slice(1);
      const ds = parseDeclarators(body);
      for (const d of ds) if (d.name) res.types.push({ kind: 'typedef', name: d.name, line: first.line, endLine, alias: (d.type + (d.fnptr ? ' (fn ptr)' : '') + d.dims.map((x) => `[${x}]`).join('')).trim() });
      return;
    }
    // forward declarations: `struct foo;`
    if (h.length <= 3 && h.some((t) => t.t === T_ID && AGG.has(t.s)) && !h.some((t) => t.s === '(' || t.s === '=')) return;
    const hasEq = (() => { let d = 0; for (const t of h) { if (t.t !== T_PUN) continue; if (t.s === '(' || t.s === '[' || t.s === '{') d++; else if (t.s === ')' || t.s === ']' || t.s === '}') d--; else if (t.s === '=' && d === 0) return true; } return false; })();
    const lp = h.findIndex((t) => t.t === T_PUN && t.s === '(');
    if (lp >= 0 && !hasEq) {
      const before = h[lp - 1];
      const fnptrVar = h[lp + 1]?.s === '*' || h[lp + 1]?.s === '^';
      if (fnptrVar) { addGlobals(h, null, st, section, endLine); return; }
      if (before && before.t === T_ID && !KEYWORDS.has(before.s)) {
        if (lp === 1 || h.slice(0, lp - 1).every((t) => t.t === T_ID && STORAGE.has(t.s))) {
          // no return type: a macro invocation (`MODULE_INIT(x);`) rather than a prototype
          res.macroCalls.push({ name: before.s, line: before.line });
          return;
        }
        res.prototypes.push({ name: before.s, signature: text(h), line: before.line });
        return;
      }
      res.skipped++;
      return;
    }
    if (lp >= 0 && hasEq && h[lp - 1]?.t === T_ID && lp === 1) { res.macroCalls.push({ name: h[0]!.s, line: h[0]!.line }); return; }
    if (h.length === 1 && h[0]!.t === T_ID) { res.macroCalls.push({ name: h[0]!.s, line: h[0]!.line }); return; }
    addGlobals(h, null, st, section, endLine);
  };

  while (i < n) {
    const t = code[i]!;
    if (t.t === T_PUN && t.s === ';') {
      // K&R: `int f(a, b) int a; char *b; { … }` — the parameter declarations end in `;` before the body
      if (!kr && head.length) {
        const lp = head.findIndex((x) => x.t === T_PUN && x.s === '(');
        if (lp > 0 && head[lp - 1]!.t === T_ID) {
          const rp = matchClose(head, lp);
          const inner = head.slice(lp + 1, rp);
          const identList = inner.length > 0 && inner.every((x, k) => (k % 2 === 0 ? x.t === T_ID && !CAST_WORDS.has(x.s) && x.s !== 'void' : x.s === ','));
          if (identList && rp < head.length - 1 && head.slice(rp + 1).some((x) => x.t === T_ID) && !head.slice(rp + 1).some((x) => x.s === '=' || x.s === '(')) kr = true;
        }
      }
      if (kr) { head.push(t); i++; continue; }
      finishStatement(head, t.line);
      head = [];
      i++;
      continue;
    }
    if (t.t === T_PUN && t.s === '}') { head = []; kr = false; i++; continue; } // closes a transparent block (extern "C", namespace)
    if (t.t === T_PUN && t.s === '{') {
      const close = closeBrace(i);
      const cut = cutByCond;
      const { toks: h, section } = stripAttributes(head);
      const startLine = h[0]?.line ?? t.line;
      // transparent blocks
      if ((h.length === 2 && h[0]!.s === 'extern' && h[1]!.t === T_STR) || (h.length >= 1 && h[0]!.t === T_ID && h[0]!.s === 'namespace' && h.length <= 3 && !h.some((x) => x.s === '('))) { head = []; i++; continue; }
      const st = flagsOf(h);
      // top-level `=` → initialiser of a global
      let eq = -1;
      { let d = 0; for (let k = 0; k < h.length; k++) { const x = h[k]!; if (x.t !== T_PUN) continue; if (x.s === '(' || x.s === '[') d++; else if (x.s === ')' || x.s === ']') d--; else if (x.s === '=' && d === 0) { eq = k; break; } } }
      if (eq >= 0) {
        // collect through the terminating `;`
        let e = close + 1, d = 0;
        while (e < n) { const x = code[e]!; if (x.t === T_PUN) { if (x.s === '{' || x.s === '(' || x.s === '[') d++; else if (x.s === '}' || x.s === ')' || x.s === ']') d--; else if (x.s === ';' && d <= 0) break; } e++; }
        const full = [...h, ...code.slice(i, e)];
        if (h[0]?.s === 'typedef') res.skipped++;
        else addGlobals(full, null, st, section, code[Math.min(e, n - 1)]!.line);
        head = []; kr = false;
        i = e + 1;
        continue;
      }
      // aggregate definition: … struct|union|enum|class [Name] [: base] {
      let aggAt = -1;
      for (let k = h.length - 1; k >= 0 && k >= h.length - 6; k--) if (h[k]!.t === T_ID && AGG.has(h[k]!.s)) { aggAt = k; break; }
      if (aggAt >= 0 && !h.slice(aggAt).some((x) => x.s === '(' || x.s === ')')) {
        let kw = h[aggAt]!.s;
        let nameTok = h[aggAt + 1];
        if (kw === 'enum' && nameTok && (nameTok.s === 'class' || nameTok.s === 'struct')) nameTok = h[aggAt + 2];
        const name = nameTok && nameTok.t === T_ID && nameTok.s !== 'final' ? nameTok.s : null;
        const ty = addAggregate(kw, name, i, close, startLine);
        // declarators after the body, up to `;`
        let e = close + 1, d = 0;
        while (e < n) { const x = code[e]!; if (x.t === T_PUN) { if (x.s === '{' || x.s === '(' || x.s === '[') d++; else if (x.s === '}' || x.s === ')' || x.s === ']') d--; else if (x.s === ';' && d <= 0) break; } e++; }
        const tailRaw = code.slice(close + 1, e);
        const tailAttr = stripAttributes(tailRaw);
        const tail = tailAttr.toks;
        if (tail.length) {
          const isTypedef = h.some((x) => x.t === T_ID && x.s === 'typedef');
          if (isTypedef) {
            for (const d2 of parseDeclarators(tail)) if (d2.name) {
              if (ty.anonymous) { ty.name = d2.name; ty.anonymous = false; }
              else if (d2.name !== ty.name) res.types.push({ kind: 'typedef', name: d2.name, line: startLine, endLine: code[Math.min(e, n - 1)]!.line, alias: `${kw} ${ty.name}` });
            }
          } else {
            addGlobals(tail, `${kw} ${name ?? '{…}'}`, st, tailAttr.section ?? section, code[Math.min(e, n - 1)]!.line);
            const g = res.globals[res.globals.length - 1];
            if (g && ty.anonymous) ty.name = `<anonymous ${kw} of ${g.name}>`;
          }
        }
        head = []; kr = false;
        i = e + 1;
        continue;
      }
      // function definition
      const lp = h.findIndex((x) => x.t === T_PUN && x.s === '(');
      if (lp > 0) {
        let nameTok: Tok | null = null, approximate = kr;
        let sigEnd = h.length;
        if (kr) { const rp = matchClose(h, lp); sigEnd = rp + 1; }
        const before = h[lp - 1]!;
        if (h[lp + 1]?.s === '*' && h[lp + 2]?.t === T_ID && h[lp + 3]?.s === '(') { nameTok = h[lp + 2]!; approximate = true; } // `ret (*name(args))(args2)`
        else if (before.t === T_ID && !KEYWORDS.has(before.s)) nameTok = before;
        else if (before.t === T_PUN && before.s === ')') { // `ret (*name(args))(args2)`
          approximate = true;
          for (let k = 0; k < lp; k++) if (h[k]!.s === '(' && h[k + 1]?.s === '*' && h[k + 2]?.t === T_ID) { nameTok = h[k + 2]!; break; }
        } else if (before.t === T_PUN && before.s === '::') { // C++ operator / destructor forms
          approximate = true;
        }
        // C++ `Class::method(` → qualified name
        let name = nameTok?.s ?? null;
        if (nameTok) { const k = h.indexOf(nameTok); if (k >= 2 && h[k - 1]!.s === '::' && h[k - 2]!.t === T_ID) name = `${h[k - 2]!.s}::${nameTok.s}`; }
        if (name) {
          const noReturnType = h.slice(0, h.indexOf(nameTok!)).every((x) => x.t === T_ID && STORAGE.has(x.s));
          const macroWrapped = noReturnType && !name.includes('::');
          if (macroWrapped) {
            // `DEFINE_HANDLER(name) { … }`: a macro-defined function; name it after the first argument when that is an identifier
            const arg = h[lp + 1];
            res.macroCalls.push({ name, line: nameTok!.line });
            name = arg && arg.t === T_ID && h[lp + 2] && (h[lp + 2]!.s === ')' || h[lp + 2]!.s === ',') ? arg.s : name;
            approximate = true;
          }
          const attrs: string[] = [];
          for (const x of h.slice(0, h.indexOf(nameTok!))) if (x.t === T_ID && /^[A-Z][A-Z0-9_]{3,}$/.test(x.s)) attrs.push(x.s);
          if (section) attrs.push(`section:${section}`);
          const fn: CFunction = {
            name, signature: text(h, 0, sigEnd), line: nameTok!.line, endLine: code[close]?.line ?? t.line, isStatic: st.isStatic,
            calls: [], indirectCalls: 0, refs: [], strings: [], controls: [], stateSets: [], attrs, approximate, loopLine: null,
          };
          if (fn.signature.length > 300) fn.signature = fn.signature.slice(0, 297) + '...';
          analyseBody(fn, i + 1, cut ? close + 1 : close);
          // `#if A  void f(void) {  #else  void f(int y) {  #endif  … }`: the first head was cut at the #else; fold the alternative into it
          const prev = res.functions[res.functions.length - 1];
          if (prev && altCut === res.functions.length - 1 && prev.name === fn.name) {
            prev.endLine = fn.endLine; prev.approximate = true;
            for (const c of fn.calls) if (prev.calls.length < MAX_CALLS) prev.calls.push(c);
            prev.indirectCalls += fn.indirectCalls; prev.refs = [...new Set([...prev.refs, ...fn.refs])].slice(0, MAX_REFS);
            prev.strings.push(...fn.strings); prev.controls.push(...fn.controls); prev.stateSets.push(...fn.stateSets);
            prev.loopLine = prev.loopLine ?? fn.loopLine;
            altCut = -1;
          } else {
            res.functions.push(fn);
            altCut = cut ? res.functions.length - 1 : -1;
            if (cut) fn.approximate = true;
          }
          functionNames.add(name);
        } else res.skipped++;
        head = []; kr = false;
        i = close + 1;
        continue;
      }
      // unclassified block
      res.skipped++;
      head = []; kr = false;
      i = close + 1;
      continue;
    }
    head.push(t);
    i++;
  }
  if (head.length > 1) res.skipped++;
  return res;
}

// ---------------------------------------------------------------------------------------------
// Sizes
// ---------------------------------------------------------------------------------------------

const SCALAR_SIZE: Record<string, number> = {
  char: 1, 'signed char': 1, 'unsigned char': 1, uint8_t: 1, int8_t: 1, bool: 1, _Bool: 1, u8: 1, s8: 1,
  short: 2, 'unsigned short': 2, uint16_t: 2, int16_t: 2, u16: 2, s16: 2,
  int: 4, unsigned: 4, 'unsigned int': 4, long: 4, 'unsigned long': 4, uint32_t: 4, int32_t: 4, float: 4, size_t: 4, u32: 4, s32: 4, uintptr_t: 4, intptr_t: 4,
  'long long': 8, 'unsigned long long': 8, uint64_t: 8, int64_t: 8, double: 8, u64: 8, s64: 8,
};

/** Size in bytes of a C type on the pi32v2 target (ILP32, 4-byte pointers); null when not computable. */
export function sizeofType(type: string, structSize?: (name: string) => number | null | undefined): number | null {
  let t = type.replace(/\b(static|extern|const|volatile|register|inline|restrict|__restrict)\b/g, ' ').replace(/\b[A-Z][A-Z0-9_]{3,}\b/g, ' ').replace(/\s+/g, ' ').trim();
  if (!t) return null;
  if (t.includes('*')) return 4;
  if (t in SCALAR_SIZE) return SCALAR_SIZE[t]!;
  const m = /^(struct|union|enum)\s+([A-Za-z_][A-Za-z0-9_]*)$/.exec(t);
  if (m) { if (m[1] === 'enum') return 4; return structSize?.(m[2]!) ?? null; }
  if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(t)) return structSize?.(t) ?? null;
  return null;
}

/** Natural-alignment struct size from its fields; null when any field is not computable. */
export function sizeofFields(kind: 'struct' | 'union' | 'class', fields: readonly CField[], env: ConstEnv, structSize?: (name: string) => number | null | undefined): number | null {
  let off = 0, maxAlign = 1, maxSize = 0;
  for (const f of fields) {
    const base = f.fnptr ? 4 : sizeofType(f.type, structSize);
    if (base === null) return null;
    let count = 1;
    for (const d of f.dims) { const v = d === '' ? null : evalConstExpr(d, env); if (v === null) return null; count *= v; }
    const align = Math.min(base, 8) || 1;
    const a = base > 8 ? 4 : align;
    maxAlign = Math.max(maxAlign, a);
    if (kind === 'union') maxSize = Math.max(maxSize, base * count);
    else { off = Math.ceil(off / a) * a; off += base * count; }
  }
  const size = kind === 'union' ? maxSize : off;
  return Math.ceil(size / maxAlign) * maxAlign;
}

// ---------------------------------------------------------------------------------------------
// Bounded macro expansion (used for parameter tables written through small macros)
// ---------------------------------------------------------------------------------------------

/** Expand object-like and function-like macros in `source` text. Bounded depth and output size; unknown names stay as written. */
export function expandMacros(source: string, macros: ReadonlyMap<string, { params: string[] | null; body: string }>, maxOut = 60000): string {
  const run = (src: string, depth: number, active: ReadonlySet<string>): string => {
    if (depth > 6) return src;
    const toks = tokenizeC(src);
    let out = '';
    for (let i = 0; i < toks.length; i++) {
      const t = toks[i]!;
      if (out.length > maxOut) return out;
      let piece: string;
      const m = t.t === T_ID && !active.has(t.s) ? macros.get(t.s) : undefined;
      if (m && m.params === null) piece = run(m.body, depth + 1, new Set([...active, t.s]));
      else if (m && m.params && toks[i + 1]?.s === '(') {
        const e = matchClose(toks, i + 1);
        const args = splitTop(toks.slice(i + 2, e), ',').map((a) => text(a));
        let body = m.body;
        // parameter substitution on token boundaries
        const bt = tokenizeC(body);
        body = '';
        for (const b of bt) {
          const k = b.t === T_ID ? m.params.indexOf(b.s) : -1;
          const s = k >= 0 ? (args[k] ?? '') : b.t === T_STR ? `"${b.s}"` : b.t === T_CHR ? `'${b.s}'` : b.s;
          body += (body && needsSpace(body.charCodeAt(body.length - 1), s.charCodeAt(0)) ? ' ' : '') + s;
        }
        piece = run(body, depth + 1, new Set([...active, t.s]));
        i = e;
      } else piece = t.t === T_STR ? `"${t.s}"` : t.t === T_CHR ? `'${t.s}'` : t.s;
      out += (out && piece && needsSpace(out.charCodeAt(out.length - 1), piece.charCodeAt(0)) ? ' ' : '') + piece;
    }
    return out;
  };
  return run(source, 0, new Set());
}

/** Split a brace initialiser's text into its top-level rows (text of each element). */
export function initRows(initText: string): string[] {
  const toks = tokenizeC(initText);
  if (toks[0]?.s !== '{') return [];
  const e = matchClose(toks, 0);
  return splitTop(toks.slice(1, e), ',').filter((r) => r.length).map((r) => text(r));
}

/** Tokens of a C fragment as plain strings with their kind (`id`, `num`, `str`, `chr`, `pun`). */
export function simpleTokens(src: string): Array<{ kind: 'id' | 'num' | 'str' | 'chr' | 'pun'; text: string; line: number }> {
  const names = ['', 'id', 'num', 'str', 'chr', 'pun', 'pun'] as const;
  return tokenizeC(src).filter((t) => t.t !== T_PP).map((t) => ({ kind: names[t.t]! as 'id', text: t.s, line: t.line }));
}

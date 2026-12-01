/**
 * Structured diagnostics from compiler and linker output (pure).
 *
 * Parses what JieLi's clang 4.0.1 and its GNU ld 2.26 print (formats captured from real runs, see
 * `__fixtures__/`) into `{file, line, col, severity, message, hint}` records that the build log panel can
 * jump to and that a small model can act on without reading raw tool output.
 */

export type Severity = 'error' | 'warning' | 'note';

/** One compiler / linker / packer finding in structured form: severity, file:line:col, message, a stable code and a hint for the common cases. */
export interface Diagnostic {
  severity: Severity;
  /** Path as the tool printed it, normalised to forward slashes (relative to the build root when the tool was given a relative path). */
  file: string | null;
  line: number | null;
  col: number | null;
  message: string;
  /** Warning flag (`-Wunused-variable`) or a stable code assigned here (`undefined-symbol`, `region-overflow`, ...). */
  code: string | null;
  /** What to do about it, for the common cases. */
  hint: string | null;
  /** Which tool said it. */
  tool: 'cc' | 'ld' | 'pack' | 'check';
  /** The offending source line as echoed by clang, when present. */
  snippet?: string;
  /** Symbol or identifier the message is about. */
  symbol?: string;
}

const CLANG = /^((?:[A-Za-z]:)?[^:\n]*?):(\d+):(\d+): (fatal error|error|warning|note): (.*)$/;
const CLANG_NOLOC = /^(?:clang(?:\.exe)?|[^\s:]*clang(?:\.exe)?): (fatal error|error|warning): (.*)$/;
const LD_AT = /^(.+?):(?:(\d+):)? ?(undefined reference to|multiple definition of) [`'"]([^`'"]+)[`'"]/;
const LD_FUNC = /^((?:[A-Za-z]:)?[^:\n]+?)(?:\(([^)]*)\))?: [Ii]n function [`'"]([^`'"]+)[`'"]:?$/;
const LD_LOC = /^((?:[A-Za-z]:)?[^:\n(]+?)(?::(\d+))?:?\(([^)]+)\): (.*)$/;
const LD_GENERIC = /^(?:(?:[A-Za-z]:)?[^:\n]*[\\/])?(?:pi32v2-)?ld(?:\.lld)?(?:\.exe)?: (?:(error|warning): )?(.*)$/;

interface Rule { test: RegExp; code: string; hint: (m: RegExpExecArray) => string; symbol?: number }

const RULES: Rule[] = [
  { test: /use of undeclared identifier '([^']+)'/, code: 'undeclared-identifier', symbol: 1, hint: (m) => `"${m[1]}" is not declared in this file. Declare it, fix the spelling, or include the header that declares it.` },
  { test: /implicit declaration of function '([^']+)'/, code: 'implicit-function', symbol: 1, hint: (m) => `"${m[1]}" is called without a declaration. Include the header that declares it. The firmware is freestanding: libc calls such as printf/malloc do not exist; use the platform API (plat.h / fm1box_*.h).` },
  { test: /unknown type name '([^']+)'/, code: 'unknown-type', symbol: 1, hint: (m) => (/^u?int(8|16|32|64)_t$|^bool$|^size_t$/.test(m[1]) ? `Add #include <${m[1] === 'bool' ? 'stdbool.h' : m[1] === 'size_t' ? 'stddef.h' : 'stdint.h'}> at the top of the file.` : `Type "${m[1]}" is not defined here. Include the header that defines it or fix the spelling.`) },
  { test: /expected ';'/, code: 'expected-semicolon', hint: () => 'A statement is missing its terminating ";". Add it at the reported position (usually the end of the previous line).' },
  { test: /expected '\)'|expected '\}'|expected expression|extraneous closing brace/, code: 'syntax', hint: () => 'Brackets or braces are unbalanced near the reported position; check the lines just above it.' },
  { test: /'([^']+)' file not found/, code: 'include-not-found', symbol: 1, hint: (m) => `Header "${m[1]}" is not on the include path. Project headers go in src/ and are included with quotes; only the compiler's own headers (stdint.h, stddef.h, stdbool.h, stdarg.h, limits.h) exist as <system> headers.` },
  { test: /conflicting types for '([^']+)'/, code: 'conflicting-types', symbol: 1, hint: (m) => `"${m[1]}" is declared twice with different types. Make the definition match the prototype in the header.` },
  { test: /redefinition of '([^']+)'/, code: 'redefinition', symbol: 1, hint: (m) => `"${m[1]}" is defined more than once. Remove the duplicate, or mark helper functions in headers "static inline".` },
  { test: /too (few|many) arguments to function call/, code: 'argument-count', hint: () => 'The call does not match the function\'s parameter list. Check the prototype (the note that follows names it).' },
  { test: /incompatible (pointer|integer) (types|to pointer conversion|to integer conversion)/, code: 'incompatible-types', hint: () => 'The value\'s type does not match what is expected. Fix the type or add an explicit conversion if it is intended.' },
  { test: /stack frame size of (\d+) bytes .* exceeds limit/, code: 'frame-too-large', hint: (m) => `This function uses ${m[1]} bytes of stack. Move large local arrays to static storage (the main stack is small).` },
  { test: /unused variable '([^']+)'/, code: 'unused-variable', symbol: 1, hint: (m) => `Remove "${m[1]}" or use it.` },
  { test: /undefined reference to [`'"](__(?:u?div|u?mod|u?divmod)di[34])[`'"]/, code: 'div64', symbol: 1, hint: () => 'A 64-bit division or modulo was compiled to a library call that this platform does not provide. Use 32-bit arithmetic, shifts, or a reciprocal multiply (see zvenson/dinghy docs/RULES.md).' },
  { test: /undefined reference to [`'"](__(?:add|sub|mul|div|eq|ne|lt|le|gt|ge|fix|fixuns|float|floatun|extend|trunc|neg|unord)[a-z]*[sdt]f[a-z0-9]*)[`'"]/, code: 'softfloat', symbol: 1, hint: () => 'Floating-point code needs a runtime routine that is not linked. Use fixed-point (Q15/Q23) arithmetic, or compile the unit with -mcpu=r3 -mfprev1 for single-precision hardware float and avoid double.' },
  { test: /undefined reference to [`'"](printf|sprintf|snprintf|malloc|free|calloc|realloc|puts|putchar|fopen|exit|abort|rand|srand|qsort|sin|cos|sinf|cosf|sqrtf?|powf?|expf?|logf?|tanhf?|fabsf?|floorf?|ceilf?)[`'"]/, code: 'no-libc', symbol: 1, hint: (m) => `"${m[1]}" is a hosted C library function; this firmware links no libc. Use the FM1box runtime (fm1box_dsp.h tables for sin/exp, static buffers instead of malloc) or implement it in the project.` },
  { test: /undefined reference to [`'"]([^`'"]+)[`'"]/, code: 'undefined-symbol', symbol: 1, hint: (m) => `"${m[1]}" is declared and used but never defined. Add the source file that defines it to the project, fix the spelling, or remove the call.` },
  { test: /multiple definition of [`'"]([^`'"]+)[`'"]/, code: 'multiple-definition', symbol: 1, hint: (m) => `"${m[1]}" is defined in more than one object. Keep one definition; declare it "extern" in headers, or "static" if each file needs its own.` },
  { test: /region [`'"]?(\w+)[`'"]? overflowed by (\d+) bytes/, code: 'region-overflow', symbol: 1, hint: (m) => (/XIP|rom|flash/i.test(m[1]) ? `The firmware is ${m[2]} bytes too large for the application flash. build.map shows the largest objects and symbols; remove features, shrink tables/assets, or compile with -Os/-Oz.` : `Static RAM use exceeds region ${m[1]} by ${m[2]} bytes. Shrink buffers (voices, delay lines, frame buffers) or move large zero-initialised arrays to the pool region.`) },
  { test: /section [`'"]?(\S+?)[`'"]? will not fit in region [`'"]?(\w+)/, code: 'region-overflow', symbol: 2, hint: (m) => `Section ${m[1]} does not fit in memory region ${m[2]}; see the "overflowed by" line for the amount.` },
  { test: /relocation truncated to fit: \S+ against undefined symbol [`'"]([^`'"]+)[`'"]/, code: 'undefined-symbol-reloc', symbol: 1, hint: (m) => `Follows from the undefined symbol "${m[1]}": fix that error and this one disappears.` },
  { test: /cannot find (-l\S+|\S+): No such file/, code: 'missing-input', hint: (m) => `The linker input ${m[1]} does not exist. An earlier compile step probably failed; fix that first.` },
  { test: /cannot open linker script file/, code: 'missing-linker-script', hint: () => 'The linker script is missing. Run build.clean and build again; if it persists the target platform files are incomplete.' },
];

function classify(message: string): { code: string | null; hint: string | null; symbol?: string } {
  for (const r of RULES) {
    const m = r.test.exec(message);
    if (m) return { code: r.code, hint: r.hint(m), symbol: r.symbol ? m[r.symbol] : undefined };
  }
  return { code: null, hint: null };
}

const norm = (p: string): string => p.replace(/\\/g, '/');

/** Parse clang's stderr. Notes are kept (they carry "previous definition is here" locations). */
export function parseCompilerOutput(text: string): Diagnostic[] {
  const out: Diagnostic[] = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    let m = CLANG.exec(line);
    if (m) {
      const sev: Severity = m[4] === 'warning' ? 'warning' : m[4] === 'note' ? 'note' : 'error';
      let message = m[5];
      let code: string | null = null;
      const flag = /\s\[(-W[^\]]+)\]$/.exec(message);
      if (flag) { code = flag[1].split(',')[0]; message = message.slice(0, flag.index); }
      const c = classify(message);
      const d: Diagnostic = { severity: sev, file: norm(m[1]), line: Number(m[2]), col: Number(m[3]), message, code: c.code ?? code, hint: sev === 'note' ? null : c.hint, tool: 'cc', symbol: c.symbol };
      const next = lines[i + 1];
      if (next !== undefined && next.trim() && !CLANG.test(next) && /^\s*\^|^\s*~/.test(lines[i + 2] ?? '')) d.snippet = next.trim().slice(0, 200);
      out.push(d);
      continue;
    }
    m = CLANG_NOLOC.exec(line);
    if (m) {
      const c = classify(m[2]);
      out.push({ severity: m[1] === 'warning' ? 'warning' : 'error', file: null, line: null, col: null, message: m[2], code: c.code, hint: c.hint, tool: 'cc', symbol: c.symbol });
    }
  }
  return out;
}

/** Parse GNU ld / ld.lld stderr. */
export function parseLinkerOutput(text: string): Diagnostic[] {
  const out: Diagnostic[] = [];
  let inFunction: string | null = null;
  const seen = new Set<string>();
  const push = (d: Diagnostic): void => {
    const key = `${d.file}|${d.line}|${d.message}`;
    if (!seen.has(key)) { seen.add(key); out.push(d); }
  };
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trimEnd();
    if (!line) continue;
    const fn = LD_FUNC.exec(line);
    if (fn) { inFunction = fn[3]; continue; }
    // "ld: obj.o: in function `f': file.c:(.text+0x10): undefined reference to `x'" style, possibly prefixed by the ld path
    const body = line.replace(/^(?:[A-Za-z]:)?[^\s:]*ld(?:\.lld)?(?:\.exe)?: (?=.*(?:undefined reference|multiple definition))/, '');
    let m = LD_LOC.exec(body);
    if (m && /undefined reference|multiple definition|relocation truncated|first defined here/.test(m[4])) {
      const c = classify(m[4]);
      const isNote = /first defined here/.test(m[4]);
      push({ severity: isNote ? 'note' : 'error', file: norm(m[1]), line: m[2] ? Number(m[2]) : null, col: null, message: inFunction && !isNote ? `${m[4]} (in function ${inFunction}, ${m[3]})` : m[4], code: c.code, hint: c.hint, tool: 'ld', symbol: c.symbol });
      continue;
    }
    m = LD_AT.exec(body);
    if (m) {
      const msg = `${m[3]} \`${m[4]}'`;
      const c = classify(msg);
      push({ severity: 'error', file: norm(m[1]), line: m[2] ? Number(m[2]) : null, col: null, message: msg, code: c.code, hint: c.hint, tool: 'ld', symbol: c.symbol });
      continue;
    }
    m = LD_GENERIC.exec(line);
    if (m) {
      const c = classify(m[2]);
      const sev: Severity = m[1] === 'warning' || /^warning:/.test(m[2]) ? 'warning' : 'error';
      push({ severity: sev, file: null, line: null, col: null, message: m[2].replace(/^warning: /, ''), code: c.code, hint: c.hint, tool: 'ld', symbol: c.symbol });
    }
  }
  return out;
}

/** Error and warning counts of a diagnostic list, and the first error. */
export interface DiagnosticSummary { errors: number; warnings: number; first: Diagnostic | null }
/** Count errors and warnings and pick the first error (what a build summary shows). */
export function summarizeDiagnostics(list: readonly Diagnostic[]): DiagnosticSummary {
  let errors = 0, warnings = 0;
  let first: Diagnostic | null = null;
  for (const d of list) {
    if (d.severity === 'error') { errors++; first ??= d; } else if (d.severity === 'warning') warnings++;
  }
  return { errors, warnings, first: first ?? list.find((d) => d.severity === 'warning') ?? null };
}

/** One line per diagnostic, the way a compiler prints it: for logs and compact tool results. */
export function formatDiagnostic(d: Diagnostic): string {
  const loc = d.file ? `${d.file}${d.line !== null ? `:${d.line}${d.col !== null ? `:${d.col}` : ''}` : ''}: ` : '';
  return `${loc}${d.severity}: ${d.message}${d.hint ? `  [hint: ${d.hint}]` : ''}`;
}

/**
 * Parse a Makefile-style dependency file written by `clang -MD -MF`. Returns the prerequisites (the source
 * first, then every header), with `\ ` unescaped and Windows drive letters kept intact.
 */
export function parseDepFile(text: string): string[] {
  const joined = text.replace(/\\\r?\n/g, ' ');
  // The target ends at the first ':' that is followed by whitespace (a drive-letter colon is followed by '\' or '/').
  const colon = /:(?=\s)/.exec(joined);
  if (!colon) return [];
  const rest = joined.slice(colon.index + 1);
  const out: string[] = [];
  let cur = '';
  for (let i = 0; i < rest.length; i++) {
    const ch = rest[i];
    if (ch === '\\' && rest[i + 1] === ' ') { cur += ' '; i++; continue; }
    if (ch === '$' && rest[i + 1] === '$') { cur += '$'; i++; continue; }
    if (/\s/.test(ch)) { if (cur) { out.push(cur); cur = ''; } continue; }
    cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}

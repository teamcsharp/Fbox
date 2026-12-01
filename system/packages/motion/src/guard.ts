/**
 * Guard expressions for `FlowEdge.condition`.
 *
 * A deliberately tiny, total language — it can only read state variables and compare integers:
 *
 *   expr    := or
 *   or      := and ( '||' and )*
 *   and     := equality ( '&&' equality )*
 *   equality:= relation ( ('==' | '!=') relation )*
 *   relation:= unary ( ('<' | '<=' | '>' | '>=') unary )*
 *   unary   := '!' unary | primary
 *   primary := INTEGER | '-' INTEGER | 'true' | 'false' | IDENT | '(' expr ')'
 *
 * Values are 32-bit signed integers (that is what the firmware runtime stores); comparisons and
 * logical operators yield 0 or 1; a bare identifier is "true" when non-zero. There is no assignment,
 * no arithmetic, no calls, no member access, no strings — and no `eval`/`Function` anywhere: the
 * source is tokenised by hand and evaluated by walking the AST or by the stack bytecode below, which
 * is exactly what the C runtime (`native/fm1box_flow.c`, `fm1box_guard_eval`) interprets.
 */

export type GuardBinOp = '==' | '!=' | '<' | '<=' | '>' | '>=' | '&&' | '||';

export type GuardAst =
  | { type: 'num'; value: number }
  | { type: 'var'; name: string }
  | { type: 'not'; arg: GuardAst }
  | { type: 'bin'; op: GuardBinOp; left: GuardAst; right: GuardAst };

export interface GuardError {
  message: string;
  /** 0-based character offset in the source. */
  pos: number;
}

export type GuardParseResult =
  /** `ast` is null for an empty condition (always true). `variables` lists referenced identifiers once each. */
  | { ok: true; ast: GuardAst | null; variables: string[] }
  | { ok: false; error: GuardError };

/** Hard limits: they keep the parser non-recursive-bomb-safe and the firmware interpreter stack fixed. */
export const GUARD_MAX_LENGTH = 256;
export const GUARD_MAX_DEPTH = 24;
export const GUARD_MAX_STACK = 8;
export const INT32_MIN = -2147483648;
export const INT32_MAX = 2147483647;

/** Read-only variable every guard may use: the value carried by the triggering event (see flow.ts). */
export const GUARD_EVENT_VALUE = '_value';
export const GUARD_RESERVED_WORDS: readonly string[] = ['true', 'false'];

const IDENT_RE = /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*$/;

/** A legal state-variable name (also what the guard tokenizer accepts as an identifier). */
export function isValidVariableName(name: string): boolean {
  return IDENT_RE.test(name) && !GUARD_RESERVED_WORDS.includes(name) && name.length <= 48;
}

type Tok =
  | { k: 'num'; v: number; pos: number }
  | { k: 'id'; v: string; pos: number }
  | { k: 'op'; v: string; pos: number }
  | { k: 'end'; pos: number };

class GuardSyntaxError extends Error {
  constructor(message: string, readonly pos: number) {
    super(message);
  }
}

const isDigit = (c: string): boolean => c >= '0' && c <= '9';
const isIdentStart = (c: string): boolean => (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c === '_';
const isIdentPart = (c: string): boolean => isIdentStart(c) || isDigit(c);

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i]!;
    if (c === ' ' || c === '\t' || c === '\n' || c === '\r') { i++; continue; }
    if (isDigit(c)) {
      const start = i;
      while (i < src.length && isDigit(src[i]!)) i++;
      const next = src[i] ?? '';
      if (next === '.') throw new GuardSyntaxError('Only whole numbers are supported (the device stores 32-bit integers)', i);
      if (isIdentPart(next)) throw new GuardSyntaxError(`Unexpected "${next}" after number`, i);
      const v = Number(src.slice(start, i));
      if (!Number.isSafeInteger(v) || v > INT32_MAX + 1) throw new GuardSyntaxError('Number is out of the 32-bit integer range', start);
      out.push({ k: 'num', v, pos: start });
      continue;
    }
    if (isIdentStart(c)) {
      const start = i;
      i++;
      while (i < src.length) {
        const d = src[i]!;
        if (isIdentPart(d)) { i++; continue; }
        // a dot is part of the identifier only when another identifier segment follows ("ui.mode")
        if (d === '.' && i + 1 < src.length && isIdentStart(src[i + 1]!)) { i += 2; continue; }
        break;
      }
      out.push({ k: 'id', v: src.slice(start, i), pos: start });
      continue;
    }
    const two = src.slice(i, i + 2);
    if (two === '==' || two === '!=' || two === '<=' || two === '>=' || two === '&&' || two === '||') {
      out.push({ k: 'op', v: two, pos: i });
      i += 2;
      continue;
    }
    if (c === '<' || c === '>' || c === '!' || c === '(' || c === ')' || c === '-') {
      out.push({ k: 'op', v: c, pos: i });
      i++;
      continue;
    }
    if (c === '=') throw new GuardSyntaxError('Use "==" to compare (assignment is not allowed in a condition)', i);
    if (c === '&' || c === '|') throw new GuardSyntaxError(`Use "${c}${c}" (bitwise operators are not supported)`, i);
    throw new GuardSyntaxError(`Unexpected character "${c}"`, i);
  }
  out.push({ k: 'end', pos: src.length });
  return out;
}

/** Parse a guard expression. Never throws; anything outside the grammar is a located error. */
export function parseGuard(source: string | undefined | null): GuardParseResult {
  const src = source ?? '';
  if (src.trim() === '') return { ok: true, ast: null, variables: [] };
  if (src.length > GUARD_MAX_LENGTH) {
    return { ok: false, error: { message: `Condition is longer than ${GUARD_MAX_LENGTH} characters`, pos: GUARD_MAX_LENGTH } };
  }
  try {
    const toks = tokenize(src);
    let p = 0;
    const peek = (): Tok => toks[p]!;
    const isOp = (v: string): boolean => { const t = peek(); return t.k === 'op' && t.v === v; };
    const describe = (t: Tok): string => (t.k === 'end' ? 'end of condition' : `"${t.k === 'num' ? t.v : t.v}"`);

    const primary = (depth: number): GuardAst => {
      if (depth > GUARD_MAX_DEPTH) throw new GuardSyntaxError(`Condition is nested deeper than ${GUARD_MAX_DEPTH} levels`, peek().pos);
      const t = peek();
      if (t.k === 'num') {
        p++;
        if (t.v > INT32_MAX) throw new GuardSyntaxError('Number is out of the 32-bit integer range', t.pos);
        return { type: 'num', value: t.v };
      }
      if (t.k === 'op' && t.v === '-') {
        p++;
        const n = peek();
        if (n.k !== 'num') throw new GuardSyntaxError('"-" may only be used in front of a number (arithmetic is not supported)', t.pos);
        p++;
        return { type: 'num', value: n.v === 0 ? 0 : -n.v };
      }
      if (t.k === 'id') {
        p++;
        if (t.v === 'true') return { type: 'num', value: 1 };
        if (t.v === 'false') return { type: 'num', value: 0 };
        const after = peek();
        if (after.k === 'op' && after.v === '(') throw new GuardSyntaxError('Function calls are not allowed in a condition', after.pos);
        return { type: 'var', name: t.v };
      }
      if (t.k === 'op' && t.v === '(') {
        p++;
        const e = or(depth + 1);
        if (!isOp(')')) throw new GuardSyntaxError(`Expected ")" but found ${describe(peek())}`, peek().pos);
        p++;
        return e;
      }
      throw new GuardSyntaxError(`Expected a variable, number or "(" but found ${describe(t)}`, t.pos);
    };
    const unary = (depth: number): GuardAst => {
      if (isOp('!')) {
        if (depth > GUARD_MAX_DEPTH) throw new GuardSyntaxError(`Condition is nested deeper than ${GUARD_MAX_DEPTH} levels`, peek().pos);
        p++;
        return { type: 'not', arg: unary(depth + 1) };
      }
      return primary(depth);
    };
    const binary = (next: (d: number) => GuardAst, ops: readonly string[]) => (depth: number): GuardAst => {
      let left = next(depth);
      for (;;) {
        const t = peek();
        if (t.k !== 'op' || !ops.includes(t.v)) return left;
        p++;
        left = { type: 'bin', op: t.v as GuardBinOp, left, right: next(depth) };
      }
    };
    const relation = binary(unary, ['<', '<=', '>', '>=']);
    const equality = binary(relation, ['==', '!=']);
    const and = binary(equality, ['&&']);
    const or: (depth: number) => GuardAst = binary(and, ['||']);

    const ast = or(0);
    const rest = peek();
    if (rest.k !== 'end') throw new GuardSyntaxError(`Unexpected ${describe(rest)}`, rest.pos);
    return { ok: true, ast, variables: guardVariables(ast) };
  } catch (err) {
    if (err instanceof GuardSyntaxError) return { ok: false, error: { message: err.message, pos: err.pos } };
    throw err;
  }
}

/** Identifiers referenced by an AST, first-use order, without duplicates. */
export function guardVariables(ast: GuardAst | null): string[] {
  const seen: string[] = [];
  const walk = (n: GuardAst): void => {
    if (n.type === 'var') { if (!seen.includes(n.name)) seen.push(n.name); }
    else if (n.type === 'not') walk(n.arg);
    else if (n.type === 'bin') { walk(n.left); walk(n.right); }
  };
  if (ast) walk(ast);
  return seen;
}

const toInt32 = (v: number): number => v | 0;

function applyBin(op: GuardBinOp, a: number, b: number): number {
  switch (op) {
    case '==': return a === b ? 1 : 0;
    case '!=': return a !== b ? 1 : 0;
    case '<': return a < b ? 1 : 0;
    case '<=': return a <= b ? 1 : 0;
    case '>': return a > b ? 1 : 0;
    case '>=': return a >= b ? 1 : 0;
    case '&&': return a !== 0 && b !== 0 ? 1 : 0;
    case '||': return a !== 0 || b !== 0 ? 1 : 0;
  }
}

export class GuardEvalError extends Error {
  constructor(message: string, readonly variable?: string) {
    super(message);
    this.name = 'GuardEvalError';
  }
}

/**
 * Evaluate an AST. `lookup` returns the variable value or `undefined` for an unknown name (which
 * throws GuardEvalError — an unknown variable is a model error, not "false").
 * `&&`/`||` evaluate both sides (there are no side effects, so this equals short-circuiting).
 */
export function evaluateGuard(ast: GuardAst | null, lookup: (name: string) => number | undefined): number {
  if (!ast) return 1;
  const ev = (n: GuardAst): number => {
    switch (n.type) {
      case 'num': return toInt32(n.value);
      case 'var': {
        const v = lookup(n.name);
        if (v === undefined) throw new GuardEvalError(`Unknown state variable "${n.name}"`, n.name);
        return toInt32(v);
      }
      case 'not': return ev(n.arg) === 0 ? 1 : 0;
      case 'bin': return applyBin(n.op, ev(n.left), ev(n.right));
    }
  };
  return ev(ast);
}

/** Canonical text of a guard (used to compare conditions and to display them). */
export function formatGuard(ast: GuardAst | null): string {
  if (!ast) return '';
  const prec = (n: GuardAst): number => {
    if (n.type !== 'bin') return n.type === 'not' ? 5 : 6;
    if (n.op === '||') return 1;
    if (n.op === '&&') return 2;
    if (n.op === '==' || n.op === '!=') return 3;
    return 4;
  };
  const fmt = (n: GuardAst): string => {
    switch (n.type) {
      case 'num': return String(n.value);
      case 'var': return n.name;
      case 'not': return `!${prec(n.arg) < 5 ? `(${fmt(n.arg)})` : fmt(n.arg)}`;
      case 'bin': {
        const me = prec(n);
        const l = prec(n.left) < me ? `(${fmt(n.left)})` : fmt(n.left);
        const r = prec(n.right) <= me ? `(${fmt(n.right)})` : fmt(n.right);
        return `${l} ${n.op} ${r}`;
      }
    }
  };
  return fmt(ast);
}

/** Canonical form of a condition string, or the trimmed source when it does not parse. */
export function normalizeCondition(source: string | undefined | null): string {
  const r = parseGuard(source);
  return r.ok ? formatGuard(r.ast) : (source ?? '').trim();
}

// ---------------------------------------------------------------------------------------------
// Bytecode (what the firmware interprets)
// ---------------------------------------------------------------------------------------------

/** One-byte opcodes of the guard stack machine. Operands follow the opcode. Keep in sync with fm1box_flow.h. */
export const GUARD_OP = {
  END: 0x00,
  /** push sign-extended 8-bit immediate */
  PUSH8: 0x01,
  /** push 32-bit little-endian immediate */
  PUSH32: 0x02,
  /** push variable; operand = variable index (0 is the event value) */
  LOAD: 0x03,
  NOT: 0x10,
  EQ: 0x11,
  NE: 0x12,
  LT: 0x13,
  LE: 0x14,
  GT: 0x15,
  GE: 0x16,
  AND: 0x17,
  OR: 0x18,
} as const;

const BIN_OPCODE: Record<GuardBinOp, number> = {
  '==': GUARD_OP.EQ, '!=': GUARD_OP.NE, '<': GUARD_OP.LT, '<=': GUARD_OP.LE, '>': GUARD_OP.GT, '>=': GUARD_OP.GE,
  '&&': GUARD_OP.AND, '||': GUARD_OP.OR,
};

export type GuardCompileResult =
  | { ok: true; code: number[]; maxStack: number }
  | { ok: false; error: GuardError };

/** Compile to bytecode (postfix). `varIndex` maps a variable name to its slot (0..255) or undefined. */
export function compileGuard(ast: GuardAst | null, varIndex: (name: string) => number | undefined): GuardCompileResult {
  const code: number[] = [];
  let depth = 0;
  let maxStack = 0;
  let error: GuardError | null = null;
  const push = (): void => { depth++; if (depth > maxStack) maxStack = depth; };
  const emit = (n: GuardAst): void => {
    if (error) return;
    switch (n.type) {
      case 'num': {
        const v = toInt32(n.value);
        if (v >= -128 && v <= 127) code.push(GUARD_OP.PUSH8, v & 0xff);
        else code.push(GUARD_OP.PUSH32, v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff);
        push();
        return;
      }
      case 'var': {
        const idx = varIndex(n.name);
        if (idx === undefined || idx < 0 || idx > 255) { error = { message: `Unknown state variable "${n.name}"`, pos: 0 }; return; }
        code.push(GUARD_OP.LOAD, idx);
        push();
        return;
      }
      case 'not':
        emit(n.arg);
        code.push(GUARD_OP.NOT);
        return;
      case 'bin':
        emit(n.left);
        emit(n.right);
        code.push(BIN_OPCODE[n.op]);
        depth--;
        return;
    }
  };
  if (ast) emit(ast);
  else { code.push(GUARD_OP.PUSH8, 1); maxStack = 1; }
  if (error) return { ok: false, error };
  if (maxStack > GUARD_MAX_STACK) {
    return { ok: false, error: { message: `Condition needs ${maxStack} stack slots; the device interpreter has ${GUARD_MAX_STACK}. Simplify the nesting.`, pos: 0 } };
  }
  code.push(GUARD_OP.END);
  return { ok: true, code, maxStack };
}

/**
 * Reference interpreter for the bytecode — a line-for-line model of `fm1box_guard_eval` in C.
 * Returns the top of stack as 0/1-or-value; malformed code yields 0 (the C side does the same).
 */
export function runGuardBytecode(code: ArrayLike<number>, offset: number, vars: ArrayLike<number>): number {
  const stack = new Int32Array(GUARD_MAX_STACK);
  let sp = 0;
  let pc = offset;
  for (;;) {
    if (pc >= code.length) return 0;
    const op = code[pc++]!;
    switch (op) {
      case GUARD_OP.END:
        return sp > 0 ? stack[sp - 1]! : 0;
      case GUARD_OP.PUSH8: {
        if (sp >= GUARD_MAX_STACK || pc >= code.length) return 0;
        const b = code[pc++]! & 0xff;
        stack[sp++] = b >= 128 ? b - 256 : b;
        break;
      }
      case GUARD_OP.PUSH32: {
        if (sp >= GUARD_MAX_STACK || pc + 3 >= code.length) return 0;
        stack[sp++] = (code[pc]! & 0xff) | ((code[pc + 1]! & 0xff) << 8) | ((code[pc + 2]! & 0xff) << 16) | ((code[pc + 3]! & 0xff) << 24);
        pc += 4;
        break;
      }
      case GUARD_OP.LOAD: {
        if (sp >= GUARD_MAX_STACK || pc >= code.length) return 0;
        const idx = code[pc++]! & 0xff;
        if (idx >= vars.length) return 0;
        stack[sp++] = vars[idx]! | 0;
        break;
      }
      case GUARD_OP.NOT:
        if (sp < 1) return 0;
        stack[sp - 1] = stack[sp - 1] === 0 ? 1 : 0;
        break;
      case GUARD_OP.EQ: case GUARD_OP.NE: case GUARD_OP.LT: case GUARD_OP.LE:
      case GUARD_OP.GT: case GUARD_OP.GE: case GUARD_OP.AND: case GUARD_OP.OR: {
        if (sp < 2) return 0;
        const b = stack[--sp]!;
        const a = stack[sp - 1]!;
        let r = 0;
        if (op === GUARD_OP.EQ) r = a === b ? 1 : 0;
        else if (op === GUARD_OP.NE) r = a !== b ? 1 : 0;
        else if (op === GUARD_OP.LT) r = a < b ? 1 : 0;
        else if (op === GUARD_OP.LE) r = a <= b ? 1 : 0;
        else if (op === GUARD_OP.GT) r = a > b ? 1 : 0;
        else if (op === GUARD_OP.GE) r = a >= b ? 1 : 0;
        else if (op === GUARD_OP.AND) r = a !== 0 && b !== 0 ? 1 : 0;
        else r = a !== 0 || b !== 0 ? 1 : 0;
        stack[sp - 1] = r;
        break;
      }
      default:
        return 0;
    }
  }
}

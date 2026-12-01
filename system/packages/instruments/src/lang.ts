/**
 * FKL — the FM1box Kernel Language: the single source for every DSP kernel.
 *
 * A kernel is a small typed definition (ports, params, state, buffers) plus a body written in a
 * restricted statement language: float32 / int32 arithmetic, a fixed set of primitives, pure library
 * functions, read-only tables and statically sized buffers. No allocation, no recursion, no unbounded
 * loops (the only loop is the per-sample `loop { }` over the current block).
 *
 * This file is the front end (lexer, parser, type checker) producing a typed AST. Three back ends consume
 * that AST and must agree: `gen-ts.ts` (static host kernels, written at dev time), `gen-c.ts` (C99 for the
 * target) and `interp.ts` (runtime interpreter for user "custom DSP" nodes; no eval / new Function).
 *
 * Pure: no node:, no DOM.
 */

/** FKL value types: 32-bit IEEE float, wrapping 32-bit signed integer, and the comparison result type (not storable). */
export type Ty = 'f32' | 'i32' | 'bool';
/**
 * Port signal class. `audio`: one float32 buffer per block (one sample per frame, nominally -1..1);
 * `control`: one float32 value per block on the control bus; `event`: a control-bus value that carries
 * a trigger / gate (non-zero = on).
 */
export type PortKind = 'audio' | 'control' | 'event';

/** One input or output of a kernel, as declared in its FKL definition. */
export interface PortSpec {
  /** Identifier used in the kernel body (an audio input reads the current frame and is only valid inside `loop { }`; outputs are write-only). */
  id: string;
  kind: PortKind;
  /** Display name; defaults to the id. */
  name?: string;
  /** Validation error when nothing is connected. */
  required?: boolean;
  /** Value of an unconnected control/event input. */
  default?: number;
  /** Not connectable in a graph (e.g. the master buffers of out.stereo). */
  hidden?: boolean;
  description?: string;
}

/**
 * A kernel parameter. Parameters occupy the first slots of the instance's control vector (in declaration
 * order) and are read by the body as float32 regardless of `type`.
 */
export interface KParam {
  id: string;
  name: string;
  /** Editor semantics only (`int` / `bool` / `enum` values are whole numbers stored as float). Default `float`. */
  type?: 'float' | 'int' | 'bool' | 'enum';
  /** Inclusive range, in `unit`. */
  min: number;
  max: number;
  default: number;
  step?: number;
  /** Display unit, e.g. `Hz`, `ms`, `dB`, `st` (semitones), `%`. */
  unit?: string;
  /** Knob response: how a normalised 0..1 control maps onto min..max. Default `linear`. */
  curve?: 'linear' | 'log' | 'exp';
  /** Labels of an `enum` parameter; value k selects `options[k]`. */
  options?: string[];
  /** Compile-time parameter (buffer sizes, sample slot, voice mode): cannot be modulated, changing it needs a recompile. */
  static?: boolean;
}

/** A persistent per-instance state variable (kept between blocks; one 4-byte field of the C state struct). */
export interface StateSpec {
  id: string;
  type: 'f32' | 'i32';
  /** Reset value. `seed` = a per-instance, per-voice deterministic PRNG seed. */
  init?: number | 'seed';
  /** Written by the host (note/CC dispatch), read by the kernel. */
  host?: boolean;
}

/**
 * A float32 delay line / scratch buffer owned by the instance (4 bytes per frame). Its length is fixed at
 * compile time; the body reads / writes it as `id[k]` (k: i32) and gets its length with `len(id)`. The kernel
 * must keep k in 0..len-1: the generated TS and C do not bounds-check (out of range is undefined behaviour in C);
 * only the interpreter traps it (KernelRuntimeError).
 */
export interface BufferSpec {
  id: string;
  /** Fixed length in frames … */
  frames?: number;
  /** … or derived from a static parameter given in milliseconds. */
  msParam?: string;
}

/** A read-only external resource: a mono 16-bit sample from the project's sample slots (see `SampleRes`). */
export interface ResourceSpec {
  id: string;
  kind: 'sample';
  /** Static int parameter selecting the sample slot. */
  slotParam: string;
}

/** Polyphony scope of a kernel instance; see `KernelSource.scope`. */
export type KernelScope = 'auto' | 'voice' | 'global';

/**
 * The single-source definition of a DSP kernel: metadata plus an FKL body (`code`). All back ends (host TS,
 * interpreter, C99) are derived from it, so this is also the documentation source for the firmware kernel.
 */
export interface KernelSource {
  /** Dotted id, e.g. `osc.sine`; custom kernels use `custom.<name>`. */
  id: string;
  name: string;
  /** Palette group (see `KERNEL_CATEGORIES`); `custom` for user kernels. */
  category: string;
  description: string;
  inputs: PortSpec[];
  outputs: PortSpec[];
  params: KParam[];
  state?: StateSpec[];
  buffers?: BufferSpec[];
  resources?: ResourceSpec[];
  /** `voice`: per-voice source; `global`: always one instance (voices are summed into it); `auto`: follows its inputs. */
  scope?: KernelScope;
  /** Reads its input one block late, so it may close a feedback loop. */
  breaksCycle?: boolean;
  /** FKL body: statements run once per block; `loop { }` runs its body once per frame (`i` = frame index). */
  code: string;
}

// ---------------------------------------------------------------------------------------------
// Typed AST
// ---------------------------------------------------------------------------------------------

/**
 * Typed FKL expression node (output of the checker, input of every back end). `index`/`slot` fields are
 * resolved positions: state index in the layout, control-vector slot, audio-port slot, local slot.
 */
export type Expr =
  | { k: 'num'; v: number; t: 'f32' | 'i32' }
  | { k: 'local'; name: string; slot: number; t: Ty }
  | { k: 'state'; id: string; t: 'f32' | 'i32'; index: number }
  | { k: 'ctl'; id: string; index: number }
  | { k: 'ain'; id: string; index: number }
  | { k: 'sr' }
  | { k: 'n' }
  | { k: 'nf' }
  | { k: 'i' }
  | { k: 'bin'; op: '+' | '-' | '*' | '/' | '&' | '|' | '^' | '<<' | '>>' | '>>>'; a: Expr; b: Expr; t: 'f32' | 'i32' }
  | { k: 'cmp'; op: '<' | '<=' | '>' | '>=' | '==' | '!='; a: Expr; b: Expr }
  | { k: 'logic'; op: '&&' | '||'; a: Expr; b: Expr }
  | { k: 'not'; a: Expr }
  | { k: 'neg'; a: Expr; t: 'f32' | 'i32' }
  | { k: 'sel'; c: Expr; a: Expr; b: Expr; t: Ty }
  | { k: 'prim'; fn: 'abs' | 'sqrt' | 'min' | 'max' | 'float' | 'int'; args: Expr[]; t: 'f32' | 'i32' }
  | { k: 'call'; fn: string; args: Expr[]; t: 'f32' | 'i32' }
  | { k: 'bufRead'; buf: string; index: number; idx: Expr }
  | { k: 'bufLen'; buf: string; index: number }
  | { k: 'tabRead'; table: string; idx: Expr }
  | { k: 'tabLen'; table: string; length: number }
  | { k: 'resRead'; res: string; index: number; idx: Expr }
  | { k: 'resLen'; res: string; index: number }
  | { k: 'resRate'; res: string; index: number };

/** Typed FKL statement node. `aout` writes the current frame of an audio output, `cout` a control output; `loop` is the per-frame loop. */
export type Stmt =
  | { k: 'let'; name: string; slot: number; t: Ty; e: Expr }
  | { k: 'setLocal'; name: string; slot: number; e: Expr }
  | { k: 'setState'; id: string; index: number; t: 'f32' | 'i32'; e: Expr }
  | { k: 'aout'; id: string; index: number; e: Expr }
  | { k: 'cout'; id: string; index: number; e: Expr }
  | { k: 'bufWrite'; buf: string; index: number; idx: Expr; e: Expr }
  | { k: 'if'; c: Expr; a: Stmt[]; b: Stmt[] }
  | { k: 'loop'; body: Stmt[] };

/** Static type of a typed expression (control values, audio samples, buffer/table/sample reads and `sr` are f32; counts and indices are i32). */
export function typeOf(e: Expr): Ty {
  switch (e.k) {
    case 'num': case 'local': case 'state': case 'bin': case 'neg': case 'sel': case 'prim': case 'call': return e.t;
    case 'ctl': case 'ain': case 'sr': case 'nf': case 'bufRead': case 'tabRead': case 'resRead': case 'resRate': return 'f32';
    case 'n': case 'i': case 'bufLen': case 'tabLen': case 'resLen': return 'i32';
    case 'cmp': case 'logic': case 'not': return 'bool';
  }
}

/** A checked pure library function (`fn name(a, b: i32) -> f32 { …; return e; }`); inlined into kernels by the TS back end, `static inline` in C. */
export interface FnDef {
  name: string;
  params: { name: string; t: 'f32' | 'i32'; slot: number }[];
  ret: 'f32' | 'i32';
  body: Stmt[];
  result: Expr;
  locals: number;
  /** Operation count of one call (see `opCost`). */
  cost: number;
  uses: { fns: string[]; tables: string[] };
}

/**
 * Memory layout of one kernel instance, shared by every back end (see the calling convention in runtime.ts):
 * the order of state fields, control-vector slots and audio-port slots. Changing the order of a kernel's
 * declarations changes this layout (and the C struct).
 */
export interface KernelLayout {
  /** f32 state fields in storage order. */
  floats: string[];
  /** i32 state fields in storage order; followed by (offset, length) pairs for each buffer. */
  ints: string[];
  /** Buffer ids in storage order. */
  buffers: string[];
  /** Control vector: params, then control/event inputs, then control/event outputs. */
  control: { id: string; role: 'param' | 'in' | 'out'; kind: 'control' | 'event' }[];
  /** Audio port table: audio inputs, then audio outputs. */
  audio: { id: string; role: 'in' | 'out' }[];
  /** Sample resource ids. */
  resources: string[];
}

/** A kernel that passed the type checker: its definition, layout, typed body and cost estimate. */
export interface CheckedKernel {
  def: KernelSource;
  layout: KernelLayout;
  body: Stmt[];
  /** Number of local-variable slots the body needs (interpreter frame size). */
  locals: number;
  /** Library functions and tables the body references (only these are emitted into C). */
  uses: { fns: string[]; tables: string[] };
  /** Weighted operation counts (see `exprCost`): per frame inside `loop`, per block outside it, and AST size. */
  cost: { perSample: number; perBlock: number; nodes: number };
}

/** A read-only float32 lookup table (emitted as a `static const float[]` in C; 4 bytes per entry). */
export interface TableDef {
  id: string;
  data: Float32Array;
}

/** The checked library kernels may call: pure functions and lookup tables, by name. */
export interface Library {
  fns: Map<string, FnDef>;
  tables: Map<string, TableDef>;
}

/**
 * Parse / type / layout error in FKL source or a kernel definition. `where` names the kernel or library
 * (prefixed to the message); `pos` is the character offset in the source when known.
 */
export class KernelError extends Error {
  constructor(message: string, readonly where: string, readonly pos?: number) {
    super(`${where}: ${message}`);
    this.name = 'KernelError';
  }
}

// ---------------------------------------------------------------------------------------------
// Lexer
// ---------------------------------------------------------------------------------------------

interface Tok { t: 'num' | 'id' | 'op' | 'eof'; v: string; pos: number }

const OPS = ['>>>', '<<', '>>', '<=', '>=', '==', '!=', '&&', '||', '+=', '-=', '*=', '->',
  '+', '-', '*', '/', '<', '>', '=', '!', '&', '|', '^', '?', ':', ';', ',', '(', ')', '{', '}', '[', ']'];

function lex(src: string, where: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i]!;
    if (c === ' ' || c === '\t' || c === '\n' || c === '\r') { i++; continue; }
    if (c === '/' && src[i + 1] === '/') { while (i < src.length && src[i] !== '\n') i++; continue; }
    if ((c >= '0' && c <= '9') || (c === '.' && src[i + 1]! >= '0' && src[i + 1]! <= '9')) {
      const m = /^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/i.exec(src.slice(i))!;
      out.push({ t: 'num', v: m[0], pos: i });
      i += m[0].length;
      continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i))!;
      out.push({ t: 'id', v: m[0], pos: i });
      i += m[0].length;
      continue;
    }
    const op = OPS.find((o) => src.startsWith(o, i));
    if (!op) throw new KernelError(`unexpected character "${c}"`, where, i);
    out.push({ t: 'op', v: op, pos: i });
    i += op.length;
  }
  out.push({ t: 'eof', v: '', pos: src.length });
  return out;
}

// ---------------------------------------------------------------------------------------------
// Parser (untyped tree)
// ---------------------------------------------------------------------------------------------

type U =
  | { u: 'num'; v: number; isInt: boolean; pos: number }
  | { u: 'id'; name: string; pos: number }
  | { u: 'un'; op: '-' | '!'; a: U; pos: number }
  | { u: 'bin'; op: string; a: U; b: U; pos: number }
  | { u: 'tern'; c: U; a: U; b: U; pos: number }
  | { u: 'call'; name: string; args: U[]; pos: number }
  | { u: 'index'; name: string; idx: U; pos: number };

type US =
  | { u: 'let'; name: string; ty?: 'f32' | 'i32'; e: U; pos: number }
  | { u: 'assign'; name: string; e: U; pos: number }
  | { u: 'store'; name: string; idx: U; e: U; pos: number }
  | { u: 'if'; c: U; a: US[]; b: US[]; pos: number }
  | { u: 'loop'; body: US[]; pos: number };

interface UFn { name: string; params: { name: string; t: 'f32' | 'i32' }[]; ret: 'f32' | 'i32'; body: US[]; result: U; pos: number }

const BIN_LEVELS: string[][] = [
  ['||'], ['&&'], ['==', '!=', '<', '<=', '>', '>='], ['|'], ['^'], ['&'], ['<<', '>>', '>>>'], ['+', '-'], ['*', '/'],
];

class Parser {
  private p = 0;
  constructor(private toks: Tok[], private where: string) {}

  private get cur(): Tok { return this.toks[this.p]!; }
  private err(msg: string, tok: Tok = this.cur): never { throw new KernelError(msg, this.where, tok.pos); }
  private isOp(v: string): boolean { return this.cur.t === 'op' && this.cur.v === v; }
  private isId(v: string): boolean { return this.cur.t === 'id' && this.cur.v === v; }
  private eat(v: string): void {
    if (!this.isOp(v)) this.err(`expected "${v}" but found "${this.cur.v || 'end of code'}"`);
    this.p++;
  }
  private ident(): string {
    if (this.cur.t !== 'id') this.err(`expected a name but found "${this.cur.v || 'end of code'}"`);
    return this.toks[this.p++]!.v;
  }
  private type(): 'f32' | 'i32' {
    const t = this.ident();
    if (t !== 'f32' && t !== 'i32') this.err(`unknown type "${t}" (use f32 or i32)`);
    return t as 'f32' | 'i32';
  }
  atEnd(): boolean { return this.cur.t === 'eof'; }

  expr(): U {
    const c = this.binary(0);
    if (this.isOp('?')) {
      const pos = this.cur.pos;
      this.p++;
      const a = this.expr();
      this.eat(':');
      const b = this.expr();
      return { u: 'tern', c, a, b, pos };
    }
    return c;
  }
  private binary(level: number): U {
    if (level >= BIN_LEVELS.length) return this.unary();
    let a = this.binary(level + 1);
    while (this.cur.t === 'op' && BIN_LEVELS[level]!.includes(this.cur.v)) {
      const op = this.cur.v, pos = this.cur.pos;
      this.p++;
      const b = this.binary(level + 1);
      a = { u: 'bin', op, a, b, pos };
    }
    return a;
  }
  private unary(): U {
    if (this.isOp('-') || this.isOp('!')) {
      const op = this.cur.v as '-' | '!', pos = this.cur.pos;
      this.p++;
      return { u: 'un', op, a: this.unary(), pos };
    }
    return this.primary();
  }
  private primary(): U {
    const tok = this.cur;
    if (tok.t === 'num') {
      this.p++;
      return { u: 'num', v: Number(tok.v), isInt: /^\d+$/.test(tok.v), pos: tok.pos };
    }
    if (tok.t === 'id') {
      this.p++;
      if (this.isOp('(')) {
        this.p++;
        const args: U[] = [];
        if (!this.isOp(')')) { do { args.push(this.expr()); } while (this.isOp(',') && ++this.p); }
        this.eat(')');
        return { u: 'call', name: tok.v, args, pos: tok.pos };
      }
      if (this.isOp('[')) {
        this.p++;
        const idx = this.expr();
        this.eat(']');
        return { u: 'index', name: tok.v, idx, pos: tok.pos };
      }
      return { u: 'id', name: tok.v, pos: tok.pos };
    }
    if (this.isOp('(')) {
      this.p++;
      const e = this.expr();
      this.eat(')');
      return e;
    }
    return this.err(`unexpected "${tok.v || 'end of code'}"`);
  }

  block(): US[] {
    this.eat('{');
    const out: US[] = [];
    while (!this.isOp('}')) {
      if (this.atEnd()) this.err('missing "}"');
      out.push(this.stmt());
    }
    this.p++;
    return out;
  }
  stmt(): US {
    const pos = this.cur.pos;
    if (this.isId('let')) {
      this.p++;
      const name = this.ident();
      let ty: 'f32' | 'i32' | undefined;
      if (this.isOp(':')) { this.p++; ty = this.type(); }
      this.eat('=');
      const e = this.expr();
      this.eat(';');
      return { u: 'let', name, ty, e, pos };
    }
    if (this.isId('if')) return this.ifStmt();
    if (this.isId('loop')) {
      this.p++;
      return { u: 'loop', body: this.block(), pos };
    }
    const name = this.ident();
    if (this.isOp('[')) {
      this.p++;
      const idx = this.expr();
      this.eat(']');
      this.eat('=');
      const e = this.expr();
      this.eat(';');
      return { u: 'store', name, idx, e, pos };
    }
    for (const op of ['+=', '-=', '*=']) {
      if (this.isOp(op)) {
        this.p++;
        const e = this.expr();
        this.eat(';');
        return { u: 'assign', name, e: { u: 'bin', op: op[0]!, a: { u: 'id', name, pos }, b: e, pos }, pos };
      }
    }
    this.eat('=');
    const e = this.expr();
    this.eat(';');
    return { u: 'assign', name, e, pos };
  }
  private ifStmt(): US {
    const pos = this.cur.pos;
    this.p++;
    this.eat('(');
    const c = this.expr();
    this.eat(')');
    const a = this.block();
    let b: US[] = [];
    if (this.isId('else')) {
      this.p++;
      b = this.isId('if') ? [this.ifStmt()] : this.block();
    }
    return { u: 'if', c, a, b, pos };
  }
  stmts(): US[] {
    const out: US[] = [];
    while (!this.atEnd()) out.push(this.stmt());
    return out;
  }
  fns(): UFn[] {
    const out: UFn[] = [];
    while (!this.atEnd()) {
      const pos = this.cur.pos;
      if (!this.isId('fn')) this.err('expected "fn"');
      this.p++;
      const name = this.ident();
      this.eat('(');
      const params: UFn['params'] = [];
      if (!this.isOp(')')) {
        do {
          const pn = this.ident();
          let t: 'f32' | 'i32' = 'f32';
          if (this.isOp(':')) { this.p++; t = this.type(); }
          params.push({ name: pn, t });
        } while (this.isOp(',') && ++this.p);
      }
      this.eat(')');
      let ret: 'f32' | 'i32' = 'f32';
      if (this.isOp('->')) { this.p++; ret = this.type(); }
      this.eat('{');
      const body: US[] = [];
      while (!this.isId('return')) {
        if (this.atEnd()) this.err(`function "${name}" must end with "return <expr>;"`);
        body.push(this.stmt());
      }
      this.p++;
      const result = this.expr();
      this.eat(';');
      this.eat('}');
      out.push({ name, params, ret, body, result, pos });
    }
    return out;
  }
}

// ---------------------------------------------------------------------------------------------
// Type checker
// ---------------------------------------------------------------------------------------------

const RESERVED = new Set(['sr', 'n', 'nf', 'i', 'let', 'if', 'else', 'loop', 'fn', 'return', 'f32', 'i32',
  'abs', 'sqrt', 'min', 'max', 'float', 'int', 'clamp', 'len', 'srate']);

/** Derive the instance layout from a definition (pure; does not check the body). */
export function layoutOf(def: KernelSource): KernelLayout {
  const state = def.state ?? [];
  const control: KernelLayout['control'] = [];
  for (const p of def.params) control.push({ id: p.id, role: 'param', kind: 'control' });
  for (const p of def.inputs) if (p.kind !== 'audio') control.push({ id: p.id, role: 'in', kind: p.kind });
  for (const p of def.outputs) if (p.kind !== 'audio') control.push({ id: p.id, role: 'out', kind: p.kind });
  const audio: KernelLayout['audio'] = [];
  for (const p of def.inputs) if (p.kind === 'audio') audio.push({ id: p.id, role: 'in' });
  for (const p of def.outputs) if (p.kind === 'audio') audio.push({ id: p.id, role: 'out' });
  return {
    floats: state.filter((s) => s.type === 'f32').map((s) => s.id),
    ints: state.filter((s) => s.type === 'i32').map((s) => s.id),
    buffers: (def.buffers ?? []).map((b) => b.id),
    control,
    audio,
    resources: (def.resources ?? []).map((r) => r.id),
  };
}

interface Scope { vars: Map<string, { t: Ty; slot: number }>; parent: Scope | null }

class Checker {
  slots = 0;
  inLoop = false;
  fnsUsed = new Set<string>();
  tablesUsed = new Set<string>();
  private scope: Scope = { vars: new Map(), parent: null };

  constructor(private lib: Library, private where: string, private kernel: { def: KernelSource; layout: KernelLayout } | null) {}

  err(msg: string, pos?: number): never { throw new KernelError(msg, this.where, pos); }

  push(): void { this.scope = { vars: new Map(), parent: this.scope }; }
  pop(): void { this.scope = this.scope.parent!; }
  lookup(name: string): { t: Ty; slot: number } | undefined {
    for (let s: Scope | null = this.scope; s; s = s.parent) {
      const v = s.vars.get(name);
      if (v) return v;
    }
    return undefined;
  }
  declare(name: string, t: Ty, pos?: number): number {
    if (RESERVED.has(name)) this.err(`"${name}" is a reserved word`, pos);
    if (this.lookup(name)) this.err(`"${name}" is already declared`, pos);
    if (this.kernel && this.kernelName(name)) this.err(`local "${name}" hides a ${this.kernelName(name)} of the same name`, pos);
    if (this.lib.fns.has(name) || this.lib.tables.has(name)) this.err(`"${name}" is a library name`, pos);
    const slot = this.slots++;
    this.scope.vars.set(name, { t, slot });
    return slot;
  }
  private kernelName(name: string): string | null {
    if (!this.kernel) return null;
    const { def } = this.kernel;
    if (def.state?.some((s) => s.id === name)) return 'state field';
    if (def.params.some((p) => p.id === name)) return 'parameter';
    if (def.inputs.some((p) => p.id === name)) return 'input';
    if (def.outputs.some((p) => p.id === name)) return 'output';
    if (def.buffers?.some((b) => b.id === name)) return 'buffer';
    if (def.resources?.some((r) => r.id === name)) return 'resource';
    return null;
  }

  private isLit(u: U): boolean {
    return u.u === 'num' || (u.u === 'un' && u.op === '-' && this.isLit(u.a));
  }

  /** Infer an expression. `want` only steers numeric literals (they adapt to their context). */
  expr(u: U, want?: Ty): Expr {
    switch (u.u) {
      case 'num': {
        if (want === 'i32') {
          if (!Number.isInteger(u.v) || Math.abs(u.v) > 0x7fffffff) this.err(`${u.v} is not a valid i32 literal`, u.pos);
          return { k: 'num', v: u.v, t: 'i32' };
        }
        const v = Math.fround(u.v);
        if (!Number.isFinite(v)) this.err(`literal ${u.v} does not fit a float32`, u.pos);
        return { k: 'num', v, t: 'f32' };
      }
      case 'id': return this.ident(u.name, u.pos);
      case 'un': {
        if (u.op === '!') return { k: 'not', a: this.cond(u.a) };
        const a = this.expr(u.a, want);
        const t = typeOf(a);
        if (t === 'bool') this.err('cannot negate a condition with "-"', u.pos);
        if (a.k === 'num') return { k: 'num', v: -a.v, t: a.t };
        return { k: 'neg', a, t: t as 'f32' | 'i32' };
      }
      case 'bin': return this.binary(u, want);
      case 'tern': {
        const c = this.cond(u.c);
        const [a, b] = this.pair(u.a, u.b, want);
        const t = typeOf(a);
        if (t !== typeOf(b)) this.err(`both branches of "?:" must have the same type (${t} vs ${typeOf(b)})`, u.pos);
        return { k: 'sel', c, a, b, t };
      }
      case 'call': return this.call(u, want);
      case 'index': {
        const idx = this.expr(u.idx, 'i32');
        if (typeOf(idx) !== 'i32') this.err(`index of "${u.name}" must be i32 (use int(x))`, u.pos);
        if (this.kernel) {
          const bi = this.kernel.layout.buffers.indexOf(u.name);
          if (bi >= 0) return { k: 'bufRead', buf: u.name, index: bi, idx };
          const ri = this.kernel.layout.resources.indexOf(u.name);
          if (ri >= 0) return { k: 'resRead', res: u.name, index: ri, idx };
        }
        if (this.lib.tables.has(u.name)) {
          this.tablesUsed.add(u.name);
          return { k: 'tabRead', table: u.name, idx };
        }
        return this.err(`"${u.name}" is not a buffer, sample or table`, u.pos);
      }
    }
  }

  /** Infer two operands that must agree; a literal adapts to the other side. */
  private pair(ua: U, ub: U, want?: Ty): [Expr, Expr] {
    const la = this.isLit(ua), lb = this.isLit(ub);
    if (la && !lb) { const b = this.expr(ub, want); return [this.expr(ua, typeOf(b)), b]; }
    const a = this.expr(ua, want);
    return [a, this.expr(ub, lb ? typeOf(a) : want)];
  }

  cond(u: U): Expr {
    const e = this.expr(u);
    if (typeOf(e) !== 'bool') this.err('expected a condition (comparison), got a number', u.pos);
    return e;
  }

  private binary(u: Extract<U, { u: 'bin' }>, want?: Ty): Expr {
    const op = u.op;
    if (op === '&&' || op === '||') return { k: 'logic', op, a: this.cond(u.a), b: this.cond(u.b) };
    if (['==', '!=', '<', '<=', '>', '>='].includes(op)) {
      const [a, b] = this.pair(u.a, u.b);
      const ta = typeOf(a), tb = typeOf(b);
      if (ta === 'bool' || tb === 'bool') this.err(`cannot compare conditions with "${op}"`, u.pos);
      if (ta !== tb) this.err(`"${op}" compares ${ta} with ${tb}; convert with float() or int()`, u.pos);
      return { k: 'cmp', op: op as any, a, b };
    }
    const bitwise = ['&', '|', '^', '<<', '>>', '>>>'].includes(op);
    const [a, b] = this.pair(u.a, u.b, bitwise ? 'i32' : want === 'bool' ? undefined : want);
    const ta = typeOf(a), tb = typeOf(b);
    if (ta === 'bool' || tb === 'bool') this.err(`"${op}" needs numbers, not conditions`, u.pos);
    if (ta !== tb) this.err(`"${op}" mixes ${ta} and ${tb}; convert with float() or int()`, u.pos);
    if (bitwise && ta !== 'i32') this.err(`"${op}" needs i32 operands`, u.pos);
    if (op === '/' && ta !== 'f32') this.err('"/" needs f32 operands (i32 division is not supported)', u.pos);
    return { k: 'bin', op: op as any, a, b, t: ta as 'f32' | 'i32' };
  }

  private ident(name: string, pos: number): Expr {
    const local = this.lookup(name);
    if (local) return { k: 'local', name, slot: local.slot, t: local.t };
    if (this.kernel) {
      const { def, layout } = this.kernel;
      const st = def.state?.find((s) => s.id === name);
      if (st) return { k: 'state', id: name, t: st.type, index: (st.type === 'f32' ? layout.floats : layout.ints).indexOf(name) };
      const ci = layout.control.findIndex((c) => c.id === name && c.role !== 'out');
      if (ci >= 0) return { k: 'ctl', id: name, index: ci };
      const ai = layout.audio.findIndex((a) => a.id === name && a.role === 'in');
      if (ai >= 0) {
        if (!this.inLoop) this.err(`audio input "${name}" can only be read inside loop { }`, pos);
        return { k: 'ain', id: name, index: ai };
      }
      if (def.outputs.some((o) => o.id === name)) this.err(`output "${name}" is write-only`, pos);
      if (name === 'sr') return { k: 'sr' };
      if (name === 'n') return { k: 'n' };
      if (name === 'nf') return { k: 'nf' };
      if (name === 'i') {
        if (!this.inLoop) this.err('"i" (frame index) only exists inside loop { }', pos);
        return { k: 'i' };
      }
    }
    return this.err(`unknown name "${name}"`, pos);
  }

  private call(u: Extract<U, { u: 'call' }>, want?: Ty): Expr {
    const { name, args, pos } = u;
    const need = (n: number) => { if (args.length !== n) this.err(`${name}() takes ${n} argument${n === 1 ? '' : 's'}`, pos); };
    const f32 = (a: U): Expr => {
      const e = this.expr(a, 'f32');
      if (typeOf(e) !== 'f32') this.err(`${name}() needs f32 arguments`, a.pos);
      return e;
    };
    switch (name) {
      case 'abs': need(1); return { k: 'prim', fn: 'abs', args: [f32(args[0]!)], t: 'f32' };
      case 'sqrt': need(1); return { k: 'prim', fn: 'sqrt', args: [f32(args[0]!)], t: 'f32' };
      case 'min': case 'max': {
        need(2);
        const [a, b] = this.pair(args[0]!, args[1]!, want === 'i32' ? 'i32' : undefined);
        const t = typeOf(a);
        if (t === 'bool' || t !== typeOf(b)) this.err(`${name}() needs two numbers of the same type`, pos);
        return { k: 'prim', fn: name, args: [a, b], t: t as 'f32' | 'i32' };
      }
      case 'clamp': {
        need(3);
        return this.call({ u: 'call', name: 'min', pos, args: [{ u: 'call', name: 'max', pos, args: [args[0]!, args[1]!] }, args[2]!] }, want);
      }
      case 'float': {
        need(1);
        const e = this.expr(args[0]!, 'i32');
        if (typeOf(e) !== 'i32') this.err('float() converts an i32', pos);
        return { k: 'prim', fn: 'float', args: [e], t: 'f32' };
      }
      case 'int': need(1); return { k: 'prim', fn: 'int', args: [f32(args[0]!)], t: 'i32' };
      case 'len': case 'srate': {
        need(1);
        const a = args[0]!;
        if (a.u !== 'id') this.err(`${name}() takes a buffer, sample or table name`, pos);
        if (this.kernel) {
          const bi = this.kernel.layout.buffers.indexOf(a.name);
          if (bi >= 0 && name === 'len') return { k: 'bufLen', buf: a.name, index: bi };
          const ri = this.kernel.layout.resources.indexOf(a.name);
          if (ri >= 0) return name === 'len' ? { k: 'resLen', res: a.name, index: ri } : { k: 'resRate', res: a.name, index: ri };
        }
        const tab = this.lib.tables.get(a.name);
        if (tab && name === 'len') return { k: 'tabLen', table: a.name, length: tab.data.length };
        return this.err(`${name}(${a.name}): no such ${name === 'len' ? 'buffer, sample or table' : 'sample'}`, pos);
      }
    }
    const fn = this.lib.fns.get(name);
    if (!fn) this.err(`unknown function "${name}"`, pos);
    need(fn.params.length);
    const out = args.map((a, i) => {
      const e = this.expr(a, fn.params[i]!.t);
      if (typeOf(e) !== fn.params[i]!.t) this.err(`argument ${i + 1} of ${name}() must be ${fn.params[i]!.t}`, a.pos);
      return e;
    });
    this.fnsUsed.add(name);
    return { k: 'call', fn: name, args: out, t: fn.ret };
  }

  stmts(list: US[]): Stmt[] {
    return list.map((s) => this.stmt(s));
  }

  private stmt(s: US): Stmt {
    switch (s.u) {
      case 'let': {
        const e = this.expr(s.e, s.ty);
        const t = typeOf(e);
        if (t === 'bool') this.err('a local cannot hold a condition; use it directly in if/?:', s.pos);
        if (s.ty && s.ty !== t) this.err(`"${s.name}" is declared ${s.ty} but the value is ${t}`, s.pos);
        return { k: 'let', name: s.name, slot: this.declare(s.name, t, s.pos), t, e };
      }
      case 'assign': return this.assign(s);
      case 'store': {
        const bi = this.kernel ? this.kernel.layout.buffers.indexOf(s.name) : -1;
        if (bi < 0) this.err(`"${s.name}" is not a writable buffer`, s.pos);
        const idx = this.expr(s.idx, 'i32');
        if (typeOf(idx) !== 'i32') this.err('buffer index must be i32', s.pos);
        const e = this.expr(s.e, 'f32');
        if (typeOf(e) !== 'f32') this.err('buffers hold f32', s.pos);
        return { k: 'bufWrite', buf: s.name, index: bi, idx, e };
      }
      case 'if': {
        const c = this.cond(s.c);
        this.push();
        const a = this.stmts(s.a);
        this.pop();
        this.push();
        const b = this.stmts(s.b);
        this.pop();
        return { k: 'if', c, a, b };
      }
      case 'loop': {
        if (!this.kernel) this.err('loop { } is only allowed in a kernel body', s.pos);
        if (this.inLoop) this.err('loop { } cannot be nested', s.pos);
        this.inLoop = true;
        this.push();
        const body = this.stmts(s.body);
        this.pop();
        this.inLoop = false;
        return { k: 'loop', body };
      }
    }
  }

  private assign(s: Extract<US, { u: 'assign' }>): Stmt {
    const local = this.lookup(s.name);
    const value = (t: 'f32' | 'i32'): Expr => {
      const e = this.expr(s.e, t);
      if (typeOf(e) !== t) this.err(`"${s.name}" is ${t} but the value is ${typeOf(e)}`, s.pos);
      return e;
    };
    if (local) {
      if (local.t === 'bool') this.err('cannot assign a condition', s.pos);
      return { k: 'setLocal', name: s.name, slot: local.slot, e: value(local.t as 'f32' | 'i32') };
    }
    if (this.kernel) {
      const { def, layout } = this.kernel;
      const st = def.state?.find((x) => x.id === s.name);
      if (st) return { k: 'setState', id: s.name, t: st.type, index: (st.type === 'f32' ? layout.floats : layout.ints).indexOf(s.name), e: value(st.type) };
      const out = def.outputs.find((o) => o.id === s.name);
      if (out) {
        if (out.kind === 'audio') {
          if (!this.inLoop) this.err(`audio output "${s.name}" can only be written inside loop { }`, s.pos);
          return { k: 'aout', id: s.name, index: layout.audio.findIndex((a) => a.id === s.name && a.role === 'out'), e: value('f32') };
        }
        if (this.inLoop) this.err(`${out.kind} output "${s.name}" is written once per block, outside loop { }`, s.pos);
        return { k: 'cout', id: s.name, index: layout.control.findIndex((c) => c.id === s.name && c.role === 'out'), e: value('f32') };
      }
      if (this.kernelName(s.name)) this.err(`${this.kernelName(s.name)} "${s.name}" is read-only`, s.pos);
    }
    return this.err(`cannot assign to unknown name "${s.name}" (declare it with let)`, s.pos);
  }
}

// ---------------------------------------------------------------------------------------------
// Cost model (operation counts; everything derived from it is an estimate)
// ---------------------------------------------------------------------------------------------

/** Weighted operation count of an expression: add/sub/mul/compare/select = 1, divide = 4, sqrt = 6, memory read = 2. */
export function exprCost(e: Expr, lib: Library): number {
  switch (e.k) {
    case 'num': case 'local': case 'state': case 'ctl': case 'sr': case 'n': case 'nf': case 'i': case 'bufLen': case 'tabLen': case 'resLen': case 'resRate': return 0;
    case 'ain': return 1;
    case 'bin': return (e.op === '/' ? 4 : 1) + exprCost(e.a, lib) + exprCost(e.b, lib);
    case 'cmp': case 'logic': return 1 + exprCost(e.a, lib) + exprCost(e.b, lib);
    case 'not': case 'neg': return 1 + exprCost(e.a, lib);
    case 'sel': return 1 + exprCost(e.c, lib) + Math.max(exprCost(e.a, lib), exprCost(e.b, lib));
    case 'prim': return (e.fn === 'sqrt' ? 6 : 1) + e.args.reduce((s, a) => s + exprCost(a, lib), 0);
    case 'call': return 2 + (lib.fns.get(e.fn)?.cost ?? 0) + e.args.reduce((s, a) => s + exprCost(a, lib), 0);
    case 'bufRead': case 'tabRead': case 'resRead': return 2 + exprCost(e.idx, lib);
  }
}

function stmtsCost(list: Stmt[], lib: Library): { block: number; sample: number } {
  let block = 0, sample = 0;
  for (const s of list) {
    switch (s.k) {
      case 'let': case 'setLocal': case 'setState': block += exprCost(s.e, lib); break;
      case 'aout': case 'cout': block += 1 + exprCost(s.e, lib); break;
      case 'bufWrite': block += 2 + exprCost(s.idx, lib) + exprCost(s.e, lib); break;
      case 'if': {
        const a = stmtsCost(s.a, lib), b = stmtsCost(s.b, lib);
        block += 1 + exprCost(s.c, lib) + Math.max(a.block, b.block);
        sample += Math.max(a.sample, b.sample);
        break;
      }
      case 'loop': sample += stmtsCost(s.body, lib).block + 2; break;
    }
  }
  return { block, sample };
}

function countNodes(list: Stmt[]): number {
  const e = (x: Expr): number => {
    switch (x.k) {
      case 'bin': case 'cmp': case 'logic': return 1 + e(x.a) + e(x.b);
      case 'not': case 'neg': return 1 + e(x.a);
      case 'sel': return 1 + e(x.c) + e(x.a) + e(x.b);
      case 'prim': case 'call': return 1 + x.args.reduce((s, a) => s + e(a), 0);
      case 'bufRead': case 'tabRead': case 'resRead': return 1 + e(x.idx);
      default: return 1;
    }
  };
  let nodes = 0;
  for (const s of list) {
    switch (s.k) {
      case 'let': case 'setLocal': case 'setState': case 'aout': case 'cout': nodes += 1 + e(s.e); break;
      case 'bufWrite': nodes += 1 + e(s.idx) + e(s.e); break;
      case 'if': nodes += 1 + e(s.c) + countNodes(s.a) + countNodes(s.b); break;
      case 'loop': nodes += 2 + countNodes(s.body); break;
    }
  }
  return nodes;
}

// ---------------------------------------------------------------------------------------------
// Entry points
// ---------------------------------------------------------------------------------------------

/** Parse and check a library of pure functions (`fn name(a, b: i32) -> f32 { …; return e; }`). */
export function compileLibrary(source: string, tables: TableDef[]): Library {
  const lib: Library = { fns: new Map(), tables: new Map(tables.map((t) => [t.id, t])) };
  const ufns = new Parser(lex(source, 'library'), 'library').fns();
  for (const u of ufns) {
    const where = `fn ${u.name}`;
    if (RESERVED.has(u.name) || lib.fns.has(u.name) || lib.tables.has(u.name)) throw new KernelError(`name "${u.name}" is already taken`, where);
    const ck = new Checker(lib, where, null);
    const params = u.params.map((p) => ({ name: p.name, t: p.t, slot: ck.declare(p.name, p.t) }));
    const body = ck.stmts(u.body);
    const result = ck.expr(u.result, u.ret);
    if (typeOf(result) !== u.ret) throw new KernelError(`returns ${typeOf(result)} but is declared -> ${u.ret}`, where);
    const cost = stmtsCost(body, lib).block + exprCost(result, lib);
    lib.fns.set(u.name, { name: u.name, params, ret: u.ret, body, result, locals: ck.slots, cost, uses: { fns: [...ck.fnsUsed], tables: [...ck.tablesUsed] } });
  }
  return lib;
}

const ID_RE = /^[a-z][a-zA-Z0-9]*(\.[a-zA-Z0-9]+)+$/;
const NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** Check a kernel definition (metadata + body) against a library. Throws KernelError with an actionable message. */
export function compileKernel(def: KernelSource, lib: Library): CheckedKernel {
  const where = `kernel ${def.id}`;
  if (!ID_RE.test(def.id)) throw new KernelError('id must look like "family.name"', where);
  const names = new Map<string, string>();
  const claim = (name: string, what: string) => {
    if (!NAME_RE.test(name)) throw new KernelError(`${what} id "${name}" must be a plain identifier`, where);
    if (RESERVED.has(name) || lib.fns.has(name) || lib.tables.has(name)) throw new KernelError(`${what} id "${name}" is a reserved or library name`, where);
    if (names.has(name)) throw new KernelError(`"${name}" is used for both a ${names.get(name)} and a ${what}`, where);
    names.set(name, what);
  };
  for (const p of def.params) {
    claim(p.id, 'parameter');
    if (!(p.min <= p.max) || p.default < p.min || p.default > p.max) throw new KernelError(`parameter "${p.id}" has an invalid range/default`, where);
  }
  for (const p of def.inputs) claim(p.id, 'input');
  for (const p of def.outputs) claim(p.id, 'output');
  for (const s of def.state ?? []) claim(s.id, 'state field');
  for (const b of def.buffers ?? []) {
    claim(b.id, 'buffer');
    if (b.msParam) {
      const p = def.params.find((x) => x.id === b.msParam);
      if (!p || !p.static) throw new KernelError(`buffer "${b.id}" must be sized by a static parameter`, where);
    } else if (!b.frames || b.frames < 1 || !Number.isInteger(b.frames)) {
      throw new KernelError(`buffer "${b.id}" needs frames or msParam`, where);
    }
  }
  for (const r of def.resources ?? []) {
    claim(r.id, 'resource');
    const p = def.params.find((x) => x.id === r.slotParam);
    if (!p || !p.static) throw new KernelError(`resource "${r.id}" must be selected by a static parameter`, where);
  }
  const layout = layoutOf(def);
  const ck = new Checker(lib, where, { def, layout });
  const body = ck.stmts(new Parser(lex(def.code, where), where).stmts());
  const cost = stmtsCost(body, lib);
  // close over library dependencies
  const fns = new Set<string>(), tables = new Set<string>(ck.tablesUsed);
  const visit = (name: string) => {
    if (fns.has(name)) return;
    const fn = lib.fns.get(name)!;
    for (const d of fn.uses.fns) visit(d);
    for (const t of fn.uses.tables) tables.add(t);
    fns.add(name);
  };
  for (const f of ck.fnsUsed) visit(f);
  return {
    def, layout, body, locals: ck.slots,
    uses: { fns: [...lib.fns.keys()].filter((f) => fns.has(f)), tables: [...tables].sort() },
    cost: { perSample: cost.sample, perBlock: cost.block, nodes: countNodes(body) },
  };
}

/** C / TS identifier for a kernel id ("osc.sine" -> "osc_sine"). */
export function cName(id: string): string {
  return id.replace(/[^A-Za-z0-9]/g, '_');
}

/** Names a body actually touches, so back ends only declare what is used. Keys: `state:x`, `ctl:x`, `ain:x`, `aout:x`, `buf:x`, `res:x`, `nf`, `sr`. */
export function collectUsage(body: Stmt[]): Set<string> {
  const used = new Set<string>();
  const e = (x: Expr): void => {
    switch (x.k) {
      case 'state': used.add(`state:${x.id}`); break;
      case 'ctl': used.add(`ctl:${x.id}`); break;
      case 'ain': used.add(`ain:${x.id}`); break;
      case 'sr': used.add('sr'); break;
      case 'nf': used.add('nf'); break;
      case 'bin': case 'cmp': case 'logic': e(x.a); e(x.b); break;
      case 'not': case 'neg': e(x.a); break;
      case 'sel': e(x.c); e(x.a); e(x.b); break;
      case 'prim': case 'call': x.args.forEach(e); break;
      case 'bufRead': used.add(`buf:${x.buf}`); e(x.idx); break;
      case 'bufLen': used.add(`buf:${x.buf}`); break;
      case 'tabRead': e(x.idx); break;
      case 'resRead': used.add(`res:${x.res}`); e(x.idx); break;
      case 'resLen': case 'resRate': used.add(`res:${x.res}`); break;
      default: break;
    }
  };
  const s = (list: Stmt[]): void => {
    for (const st of list) {
      switch (st.k) {
        case 'let': case 'setLocal': e(st.e); break;
        case 'setState': used.add(`state:${st.id}`); e(st.e); break;
        case 'aout': used.add(`aout:${st.id}`); e(st.e); break;
        case 'cout': e(st.e); break;
        case 'bufWrite': used.add(`buf:${st.buf}`); e(st.idx); e(st.e); break;
        case 'if': e(st.c); s(st.a); s(st.b); break;
        case 'loop': s(st.body); break;
      }
    }
  };
  s(body);
  return used;
}

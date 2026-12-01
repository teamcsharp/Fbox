/**
 * FKL back end 3: interpreter. Turns a checked kernel into a KernelFn by composing closures — no eval and
 * no `new Function`, so it runs under the renderer's strict CSP. It is several times slower than the
 * generated kernels and is used for (a) user "custom DSP" nodes defined at runtime and (b) the
 * equivalence tests against the generated TypeScript.
 *
 * It doubles as a sanitizer: out-of-range buffer/table/sample indices and float->int conversions that
 * would be undefined behaviour in C throw a KernelRuntimeError instead of silently reading garbage.
 */
import type { CheckedKernel, Expr, Library, Stmt } from './lang';
import type { KernelFn, SampleRes } from './runtime';

/**
 * Thrown by an interpreted kernel at run time when it does something that would be undefined behaviour in
 * the generated C: a buffer / table / sample index outside 0..len-1, or `int(x)` with x outside the int32
 * range. The message names the kernel (or library function) and the offending access.
 */
export class KernelRuntimeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'KernelRuntimeError';
  }
}

interface Env {
  F: Float32Array; I: Int32Array; fo: number; io: number; C: Float32Array; co: number;
  A: Float32Array; P: Int32Array; po: number; n: number; sr: number; nf: number; R: SampleRes[];
  i: number;
  /** Locals of the kernel body. */
  L: Float64Array;
}

type Ev = (env: Env, L: Float64Array) => number;
type Ex = (env: Env, L: Float64Array) => void;

const f = Math.fround;

class Compiler {
  private fns = new Map<string, (args: number[], env: Env) => number>();
  constructor(private lib: Library, private where: string, private k: CheckedKernel | null) {}

  private fail(msg: string): never { throw new KernelRuntimeError(`${this.where}: ${msg}`); }

  fn(name: string): (args: number[], env: Env) => number {
    let fn = this.fns.get(name);
    if (fn) return fn;
    const def = this.lib.fns.get(name);
    if (!def) throw new KernelRuntimeError(`${this.where}: unknown function ${name}`);
    const sub = new Compiler(this.lib, `fn ${name}`, null);
    sub.fns = this.fns;
    const body = sub.stmts(def.body);
    const result = sub.expr(def.result);
    const frame = new Float64Array(Math.max(1, def.locals));
    const slots = def.params.map((p) => p.slot);
    fn = (args, env) => {
      for (let i = 0; i < slots.length; i++) frame[slots[i]!] = args[i]!;
      body(env, frame);
      return result(env, frame);
    };
    this.fns.set(name, fn);
    return fn;
  }

  expr(e: Expr): Ev {
    switch (e.k) {
      case 'num': { const v = e.v; return () => v; }
      case 'local': { const s = e.slot; return (_env, L) => L[s]!; }
      case 'state': {
        const ix = e.index;
        return e.t === 'f32' ? (env) => env.F[env.fo + ix]! : (env) => env.I[env.io + ix]!;
      }
      case 'ctl': { const ix = e.index; return (env) => env.C[env.co + ix]!; }
      case 'ain': { const ix = e.index; return (env) => env.A[env.P[env.po + ix]! + env.i]!; }
      case 'sr': return (env) => env.sr;
      case 'n': return (env) => env.n;
      case 'nf': return (env) => env.nf;
      case 'i': return (env) => env.i;
      case 'bin': {
        const a = this.expr(e.a), b = this.expr(e.b);
        if (e.t === 'f32') {
          switch (e.op) {
            case '+': return (env, L) => f(a(env, L) + b(env, L));
            case '-': return (env, L) => f(a(env, L) - b(env, L));
            case '*': return (env, L) => f(a(env, L) * b(env, L));
            case '/': return (env, L) => f(a(env, L) / b(env, L));
          }
          throw new Error('unreachable');
        }
        switch (e.op) {
          case '+': return (env, L) => (a(env, L) + b(env, L)) | 0;
          case '-': return (env, L) => (a(env, L) - b(env, L)) | 0;
          case '*': return (env, L) => Math.imul(a(env, L), b(env, L));
          case '&': return (env, L) => a(env, L) & b(env, L);
          case '|': return (env, L) => a(env, L) | b(env, L);
          case '^': return (env, L) => a(env, L) ^ b(env, L);
          case '<<': return (env, L) => a(env, L) << b(env, L);
          case '>>': return (env, L) => a(env, L) >> b(env, L);
          case '>>>': return (env, L) => (a(env, L) >>> b(env, L)) | 0;
        }
        throw new Error('unreachable');
      }
      case 'cmp': {
        const a = this.expr(e.a), b = this.expr(e.b);
        switch (e.op) {
          case '<': return (env, L) => (a(env, L) < b(env, L) ? 1 : 0);
          case '<=': return (env, L) => (a(env, L) <= b(env, L) ? 1 : 0);
          case '>': return (env, L) => (a(env, L) > b(env, L) ? 1 : 0);
          case '>=': return (env, L) => (a(env, L) >= b(env, L) ? 1 : 0);
          case '==': return (env, L) => (a(env, L) === b(env, L) ? 1 : 0);
          case '!=': return (env, L) => (a(env, L) !== b(env, L) ? 1 : 0);
        }
        throw new Error('unreachable');
      }
      case 'logic': {
        const a = this.expr(e.a), b = this.expr(e.b);
        return e.op === '&&'
          ? (env, L) => (a(env, L) !== 0 && b(env, L) !== 0 ? 1 : 0)
          : (env, L) => (a(env, L) !== 0 || b(env, L) !== 0 ? 1 : 0);
      }
      case 'not': { const a = this.expr(e.a); return (env, L) => (a(env, L) !== 0 ? 0 : 1); }
      case 'neg': {
        const a = this.expr(e.a);
        return e.t === 'f32' ? (env, L) => -a(env, L) : (env, L) => (-a(env, L)) | 0;
      }
      case 'sel': {
        const c = this.expr(e.c), a = this.expr(e.a), b = this.expr(e.b);
        return (env, L) => (c(env, L) !== 0 ? a(env, L) : b(env, L));
      }
      case 'prim': {
        const a = this.expr(e.args[0]!);
        const b = e.args[1] ? this.expr(e.args[1]) : a;
        switch (e.fn) {
          case 'abs': return (env, L) => Math.abs(a(env, L));
          case 'sqrt': return (env, L) => f(Math.sqrt(a(env, L)));
          case 'min': return (env, L) => { const x = a(env, L), y = b(env, L); return x < y ? x : y; };
          case 'max': return (env, L) => { const x = a(env, L), y = b(env, L); return x > y ? x : y; };
          case 'float': return (env, L) => f(a(env, L));
          case 'int': return (env, L) => {
            const x = a(env, L);
            if (!(x > -2147483649 && x < 2147483648)) this.fail(`int(${x}) is outside the int32 range (undefined behaviour in C)`);
            return x | 0;
          };
        }
        throw new Error('unreachable');
      }
      case 'call': {
        const fn = this.fn(e.fn);
        const args = e.args.map((a) => this.expr(a));
        const n = args.length;
        // One argument buffer per call site: there is no recursion, so a call site is never re-entered,
        // and all arguments are evaluated before the callee (whose frame is shared between calls) runs.
        const vals: number[] = new Array(n).fill(0);
        return (env, L) => {
          for (let i = 0; i < n; i++) vals[i] = args[i]!(env, L);
          return fn(vals, env);
        };
      }
      case 'bufRead': {
        const at = (this.k?.layout.ints.length ?? 0) + 2 * e.index, idx = this.expr(e.idx), name = e.buf;
        return (env, L) => {
          const i = idx(env, L), len = env.I[env.io + at + 1]!;
          if (!(i >= 0 && i < len)) this.fail(`read ${name}[${i}] is outside 0..${len - 1}`);
          return env.F[env.I[env.io + at]! + i]!;
        };
      }
      case 'bufLen': { const at = (this.k?.layout.ints.length ?? 0) + 2 * e.index + 1; return (env) => env.I[env.io + at]!; }
      case 'tabRead': {
        const tab = this.lib.tables.get(e.table)!.data, idx = this.expr(e.idx), name = e.table;
        return (env, L) => {
          const i = idx(env, L);
          if (!(i >= 0 && i < tab.length)) this.fail(`read ${name}[${i}] is outside 0..${tab.length - 1}`);
          return tab[i]!;
        };
      }
      case 'tabLen': { const v = e.length; return () => v; }
      case 'resRead': {
        const slot = this.resSlot(e.res), idx = this.expr(e.idx), name = e.res;
        return (env, L) => {
          const r = env.R[env.C[env.co + slot]! | 0]!, i = idx(env, L);
          if (!(i >= 0 && i < r.frames)) this.fail(`read ${name}[${i}] is outside 0..${r.frames - 1}`);
          return r.data[i]!;
        };
      }
      case 'resLen': { const slot = this.resSlot(e.res); return (env) => env.R[env.C[env.co + slot]! | 0]!.frames; }
      case 'resRate': { const slot = this.resSlot(e.res); return (env) => f(env.R[env.C[env.co + slot]! | 0]!.rate); }
    }
  }

  private resSlot(res: string): number {
    const def = this.k!.def.resources!.find((r) => r.id === res)!;
    return this.k!.layout.control.findIndex((c) => c.id === def.slotParam);
  }

  stmts(list: Stmt[]): Ex {
    const parts = list.map((s) => this.stmt(s));
    if (parts.length === 1) return parts[0]!;
    return (env, L) => { for (let i = 0; i < parts.length; i++) parts[i]!(env, L); };
  }

  private stmt(s: Stmt): Ex {
    switch (s.k) {
      case 'let': case 'setLocal': { const slot = s.slot, e = this.expr(s.e); return (env, L) => { L[slot] = e(env, L); }; }
      case 'setState': {
        const ix = s.index, e = this.expr(s.e);
        return s.t === 'f32' ? (env, L) => { env.F[env.fo + ix] = e(env, L); } : (env, L) => { env.I[env.io + ix] = e(env, L); };
      }
      case 'aout': { const ix = s.index, e = this.expr(s.e); return (env, L) => { env.A[env.P[env.po + ix]! + env.i] = e(env, L); }; }
      case 'cout': { const ix = s.index, e = this.expr(s.e); return (env, L) => { env.C[env.co + ix] = e(env, L); }; }
      case 'bufWrite': {
        const at = this.k!.layout.ints.length + 2 * s.index, idx = this.expr(s.idx), e = this.expr(s.e), name = s.buf;
        return (env, L) => {
          const i = idx(env, L), len = env.I[env.io + at + 1]!;
          if (!(i >= 0 && i < len)) this.fail(`write ${name}[${i}] is outside 0..${len - 1}`);
          env.F[env.I[env.io + at]! + i] = e(env, L);
        };
      }
      case 'if': {
        const c = this.expr(s.c), a = this.stmts(s.a), b = this.stmts(s.b);
        return (env, L) => { if (c(env, L) !== 0) a(env, L); else b(env, L); };
      }
      case 'loop': {
        const body = this.stmts(s.body);
        return (env, L) => { for (env.i = 0; env.i < env.n; env.i++) body(env, L); };
      }
    }
  }
}

/** Build a host kernel function from a checked kernel by interpretation. */
export function interpretKernel(k: CheckedKernel, lib: Library): KernelFn {
  const c = new Compiler(lib, `kernel ${k.def.id}`, k);
  const body = c.stmts(k.body);
  const env: Env = {
    F: null as any, I: null as any, fo: 0, io: 0, C: null as any, co: 0, A: null as any, P: null as any, po: 0,
    n: 0, sr: 0, nf: 0, R: null as any, i: 0, L: new Float64Array(Math.max(1, k.locals)),
  };
  return (F, I, fo, io, C, co, A, P, po, n, sr, R) => {
    env.F = F; env.I = I; env.fo = fo; env.io = io; env.C = C; env.co = co; env.A = A; env.P = P; env.po = po;
    env.n = n; env.sr = sr; env.nf = f(n); env.R = R; env.i = 0;
    body(env, env.L);
  };
}

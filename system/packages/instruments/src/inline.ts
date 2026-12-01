/**
 * Inlining pass for the TypeScript back end: replaces every library call in a kernel body by the callee's
 * statements (with fresh local names). The generated host kernels then contain no calls that pass or
 * return floating-point values, so V8 never has to box a number on the audio thread — independent of its
 * inlining heuristics. Library functions are pure and total, so evaluating a call that sat in an untaken
 * `?:` branch is harmless.
 */
import { typeOf, type Expr, type Library, type Stmt } from './lang';

/**
 * Return a new body with every library call expanded in place (callee locals renamed `<fn>_<n>_<name>`,
 * results in `<fn>_<n>_ret`) and min/max operands hoisted into temporaries `t_<n>`. Introduced locals have
 * slot -1, so the result is for code generation only, not for the interpreter. The input is not mutated.
 */
export function inlineCalls(body: Stmt[], lib: Library): Stmt[] {
  let counter = 0;

  /** Rewrite `e`; statements needed before it are appended to `pre`. `rename` maps callee slots to fresh names. */
  function expr(e: Expr, pre: Stmt[], rename: Map<number, string> | null): Expr {
    const r = (x: Expr): Expr => expr(x, pre, rename);
    switch (e.k) {
      case 'local': return rename ? { ...e, name: rename.get(e.slot) ?? e.name } : e;
      case 'bin': return { ...e, a: r(e.a), b: r(e.b) };
      case 'cmp': case 'logic': return { ...e, a: r(e.a), b: r(e.b) };
      case 'not': case 'neg': return { ...e, a: r(e.a) };
      case 'sel': return { ...e, c: r(e.c), a: r(e.a), b: r(e.b) };
      case 'prim': {
        const args = e.args.map(r);
        if (e.fn !== 'min' && e.fn !== 'max') return { ...e, args };
        // min/max print as `a < b ? a : b`: make both operands atoms so nothing is evaluated twice
        return { ...e, args: args.map((a) => (isAtom(a) ? a : temp(a, pre))) };
      }
      case 'bufRead': case 'tabRead': case 'resRead': return { ...e, idx: r(e.idx) };
      case 'call': {
        const fn = lib.fns.get(e.fn)!;
        const id = ++counter;
        const names = new Map<number, string>();
        const fresh = (slot: number, name: string): string => {
          const n = `${fn.name}_${id}_${name}`;
          names.set(slot, n);
          return n;
        };
        // arguments are evaluated in the caller's context, before the callee body
        const args = e.args.map(r);
        fn.params.forEach((p, i) => pre.push({ k: 'let', name: fresh(p.slot, p.name), slot: -1, t: p.t, e: args[i]! }));
        pre.push(...stmts(fn.body, names, fresh));
        const result = `${fn.name}_${id}_ret`;
        pre.push({ k: 'let', name: result, slot: -1, t: fn.ret, e: expr(fn.result, pre, names) });
        return { k: 'local', name: result, slot: -1, t: fn.ret };
      }
      default: return e;
    }
  }

  function isAtom(e: Expr): boolean {
    return e.k === 'num' || e.k === 'local' || e.k === 'state' || e.k === 'ctl' || e.k === 'sr' || e.k === 'n' || e.k === 'nf' || e.k === 'i';
  }
  function temp(e: Expr, pre: Stmt[]): Expr {
    const name = `t_${++counter}`;
    const t = typeOf(e);
    pre.push({ k: 'let', name, slot: -1, t, e });
    return { k: 'local', name, slot: -1, t };
  }

  function stmts(list: Stmt[], rename: Map<number, string> | null, fresh?: (slot: number, name: string) => string): Stmt[] {
    const out: Stmt[] = [];
    for (const s of list) {
      switch (s.k) {
        case 'let': {
          const e = expr(s.e, out, rename);
          out.push({ ...s, name: fresh ? fresh(s.slot, s.name) : s.name, e });
          break;
        }
        case 'setLocal': {
          const e = expr(s.e, out, rename);
          out.push({ ...s, name: rename?.get(s.slot) ?? s.name, e });
          break;
        }
        case 'setState': case 'aout': case 'cout': out.push({ ...s, e: expr(s.e, out, rename) }); break;
        case 'bufWrite': {
          const idx = expr(s.idx, out, rename);
          out.push({ ...s, idx, e: expr(s.e, out, rename) });
          break;
        }
        case 'if': {
          const c = expr(s.c, out, rename);
          out.push({ k: 'if', c, a: stmts(s.a, rename, fresh), b: stmts(s.b, rename, fresh) });
          break;
        }
        case 'loop': out.push({ k: 'loop', body: stmts(s.body, rename, fresh) }); break;
      }
    }
    return out;
  }
  return stmts(body, null);
}

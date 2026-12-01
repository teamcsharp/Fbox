/**
 * FKL back end 1: TypeScript. Run at development time (scripts/gen-kernels.ts) to write the static host
 * kernels in src/generated/kernels.ts. Every f32 operation is wrapped in Math.fround so host arithmetic
 * is single precision like the target's. Library calls and min/max are inlined (inline.ts): the kernels
 * are leaf functions, so nothing on the audio path passes or returns a floating-point value through a
 * call (which V8 would have to box whenever it chose not to inline).
 */
import { inlineCalls } from './inline';
import { cName, collectUsage, type CheckedKernel, type Expr, type Library, type Stmt } from './lang';

function lit(v: number, t: 'f32' | 'i32'): string {
  const s = String(t === 'f32' ? Math.fround(v) : v);
  return v < 0 || Object.is(v, -0) ? `(${s})` : s;
}

/**
 * TypeScript for a typed expression with float32 semantics: every f32 operation is wrapped in `f()`
 * (Math.fround), i32 arithmetic uses `| 0` / Math.imul so it wraps like C. Throws when a library call is
 * still present (run `inlineCalls` first).
 */
export function tsExpr(e: Expr): string {
  switch (e.k) {
    case 'num': return lit(e.v, e.t);
    case 'local': return `v_${e.name}`;
    case 'state': return `s_${e.id}`;
    case 'ctl': return `c_${e.id}`;
    case 'ain': return `A[a_${e.id} + i]`;
    case 'sr': return 'sr';
    case 'n': return 'n';
    case 'nf': return 'nf';
    case 'i': return 'i';
    case 'bin': {
      const a = tsExpr(e.a), b = tsExpr(e.b);
      if (e.t === 'f32') return `f(${a} ${e.op} ${b})`;
      switch (e.op) {
        case '*': return `Math.imul(${a}, ${b})`;
        case '+': case '-': case '>>>': return `((${a} ${e.op} ${b}) | 0)`;
        default: return `(${a} ${e.op} ${b})`;
      }
    }
    case 'cmp': return `(${tsExpr(e.a)} ${e.op === '==' ? '===' : e.op === '!=' ? '!==' : e.op} ${tsExpr(e.b)})`;
    case 'logic': return `(${tsExpr(e.a)} ${e.op} ${tsExpr(e.b)})`;
    case 'not': return `(!${tsExpr(e.a)})`;
    case 'neg': return e.t === 'f32' ? `(-${tsExpr(e.a)})` : `((-${tsExpr(e.a)}) | 0)`;
    case 'sel': return `(${tsExpr(e.c)} ? ${tsExpr(e.a)} : ${tsExpr(e.b)})`;
    case 'prim': {
      const a = e.args.map(tsExpr);
      switch (e.fn) {
        case 'abs': return `Math.abs(${a[0]})`;
        case 'sqrt': return `f(Math.sqrt(${a[0]}))`;
        // operands are atoms after inlineCalls(), so repeating them costs nothing
        case 'min': return `(${a[0]} < ${a[1]} ? ${a[0]} : ${a[1]})`;
        case 'max': return `(${a[0]} > ${a[1]} ? ${a[0]} : ${a[1]})`;
        case 'float': return `f(${a[0]})`;
        case 'int': return `(${a[0]} | 0)`;
      }
      break;
    }
    case 'call': throw new Error(`call to ${e.fn} was not inlined`);
    case 'bufRead': return `F[b_${e.buf} + ${tsExpr(e.idx)}]`;
    case 'bufLen': return `bl_${e.buf}`;
    case 'tabRead': return `T_${e.table}[${tsExpr(e.idx)}]`;
    case 'tabLen': return String(e.length);
    case 'resRead': return `r_${e.res}_d[${tsExpr(e.idx)}]`;
    case 'resLen': return `r_${e.res}_n`;
    case 'resRate': return `r_${e.res}_r`;
  }
  throw new Error('unreachable');
}

/** TypeScript for a statement list, each line prefixed with `ind`; `loop { }` becomes `for (let i = 0; i < n; i++)`. */
export function tsStmts(list: Stmt[], ind: string): string {
  let out = '';
  for (const s of list) {
    switch (s.k) {
      case 'let': out += `${ind}let v_${s.name} = ${tsExpr(s.e)};\n`; break;
      case 'setLocal': out += `${ind}v_${s.name} = ${tsExpr(s.e)};\n`; break;
      case 'setState': out += `${ind}s_${s.id} = ${tsExpr(s.e)};\n`; break;
      case 'aout': out += `${ind}A[a_${s.id} + i] = ${tsExpr(s.e)};\n`; break;
      case 'cout': out += `${ind}C[co + ${s.index}] = ${tsExpr(s.e)};\n`; break;
      case 'bufWrite': out += `${ind}F[b_${s.buf} + ${tsExpr(s.idx)}] = ${tsExpr(s.e)};\n`; break;
      case 'if':
        out += `${ind}if ${tsExpr(s.c)} {\n${tsStmts(s.a, ind + '  ')}${ind}}`;
        out += s.b.length ? ` else {\n${tsStmts(s.b, ind + '  ')}${ind}}\n` : '\n';
        break;
      case 'loop': out += `${ind}for (let i = 0; i < n; i++) {\n${tsStmts(s.body, ind + '  ')}${ind}}\n`; break;
    }
  }
  return out;
}

const off = (base: string, i: number): string => (i === 0 ? base : `${base} + ${i}`);

/**
 * One host kernel as a `KernelFn`-shaped function `k_<id>`: inlines library calls, loads only the state,
 * control slots, audio ports and sample resources the body uses, runs the body and writes state back.
 */
export function tsKernel(k: CheckedKernel, lib: Library): string {
  const { def, layout } = k;
  const body = inlineCalls(k.body, lib);
  const used = collectUsage(body);
  let pre = '', post = '';
  if (used.has('nf')) pre += '  const nf = f(n);\n';
  layout.floats.forEach((id, i) => {
    if (!used.has(`state:${id}`)) return;
    pre += `  let s_${id} = F[${off('fo', i)}];\n`;
    post += `  F[${off('fo', i)}] = s_${id};\n`;
  });
  layout.ints.forEach((id, i) => {
    if (!used.has(`state:${id}`)) return;
    pre += `  let s_${id} = I[${off('io', i)}];\n`;
    post += `  I[${off('io', i)}] = s_${id};\n`;
  });
  layout.buffers.forEach((id, i) => {
    if (!used.has(`buf:${id}`)) return;
    const at = layout.ints.length + 2 * i;
    pre += `  const b_${id} = I[${off('io', at)}], bl_${id} = I[${off('io', at + 1)}];\n`;
  });
  layout.control.forEach((c, i) => {
    if (c.role !== 'out' && used.has(`ctl:${c.id}`)) pre += `  const c_${c.id} = C[${off('co', i)}];\n`;
  });
  layout.audio.forEach((a, i) => {
    if (used.has(`${a.role === 'in' ? 'ain' : 'aout'}:${a.id}`)) pre += `  const a_${a.id} = P[${off('po', i)}];\n`;
  });
  for (const r of def.resources ?? []) {
    if (!used.has(`res:${r.id}`)) continue;
    const slot = layout.control.findIndex((c) => c.id === r.slotParam);
    pre += `  const r_${r.id} = R[C[${off('co', slot)}] | 0], r_${r.id}_d = r_${r.id}.data, r_${r.id}_n = r_${r.id}.frames, r_${r.id}_r = f(r_${r.id}.rate);\n`;
  }
  const sig = 'F: Float32Array, I: Int32Array, fo: number, io: number, C: Float32Array, co: number, A: Float32Array, P: Int32Array, po: number, n: number, sr: number, R: SampleRes[]';
  return `/** ${def.id} — ${def.name} */\nfunction k_${cName(def.id)}(${sig}): void {\n${pre}${tsStmts(body, '  ')}${post}}\n`;
}

/** The whole generated module: library functions, kernels, and the id -> function table. */
export function generateTsModule(lib: Library, kernels: CheckedKernel[]): string {
  const tables = new Set<string>();
  for (const k of kernels) k.uses.tables.forEach((x) => tables.add(x));
  let out = [
    '/* eslint-disable */',
    '// GENERATED FILE — do not edit. Source: src/kernels.ts (FKL). Regenerate with:',
    '//   pnpm exec jiti packages/instruments/scripts/gen-kernels.ts      (from system/)',
    '// Float32 semantics: every f32 operation is rounded with Math.fround. Library functions and min/max are',
    '// inlined: the kernels are leaf functions, so no floating-point value is passed or returned through a call.',
    "import type { KernelFn, SampleRes } from '../runtime';",
    "import { TABLES } from '../tables';",
    '',
    'const f = Math.fround;',
    '',
  ].join('\n');
  for (const t of [...tables].sort()) out += `const T_${t} = TABLES.${t}!;\n`;
  out += '\n';
  for (const k of kernels) out += tsKernel(k, lib) + '\n';
  out += '/**\n * Host kernels for every built-in FKL kernel, keyed by kernel id (e.g. `osc.sine`). Each follows the KernelFn\n'
    + ' * calling convention (runtime.ts), uses float32 arithmetic and is bit-identical to `interpretKernel` (kernels.equiv.test.ts).\n */\n';
  out += 'export const GENERATED_KERNELS: Record<string, KernelFn> = {\n';
  for (const k of kernels) out += `  '${k.def.id}': k_${cName(k.def.id)},\n`;
  out += '};\n';
  return out;
}

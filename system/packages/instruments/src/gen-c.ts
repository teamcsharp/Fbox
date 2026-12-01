/**
 * FKL back end 2: C99 for the target (JieLi pi32v2, vendor clang 4.0.1). Pure string generation, so it
 * runs both at development time (native/fm1box_dsp.h/.c) and at runtime (per-graph emission).
 *
 * The generated code uses only float / int32_t arithmetic, `sqrtf` and `fabsf`; no allocation, no
 * recursion, no library calls in loops other than those two. int32 arithmetic wraps (done in uint32_t).
 * Whether this C produces the same samples as the host kernels is UNVERIFIED until it has been compiled
 * and run (see c.test.ts, which does so when a C compiler is available).
 */
import { cName, collectUsage, type CheckedKernel, type Expr, type FnDef, type KernelLayout, type Library, type Stmt, type TableDef } from './lang';

/** Shortest decimal literal that reads back as exactly this float32. */
export function cFloat(v: number): string {
  const x = Math.fround(v);
  if (!Number.isFinite(x)) throw new Error(`cannot emit non-finite float literal ${v}`);
  let s = '';
  if (Number.isInteger(x) && Math.abs(x) < 1e7) s = `${x}.0`;
  else {
    for (let p = 1; p <= 9; p++) {
      s = x.toPrecision(p);
      if (Math.fround(Number(s)) === x) break;
    }
    if (!/[.e]/.test(s)) s += '.0';
  }
  if (Object.is(x, -0)) s = '-0.0';
  return x < 0 || Object.is(x, -0) ? `(${s}f)` : `${s}f`;
}

function cInt(v: number): string {
  if (v === -2147483648) return '(-2147483647 - 1)';
  return v < 0 ? `(${v})` : String(v);
}

const U = (s: string): string => `(uint32_t)${s}`;

/**
 * C99 for a typed expression. f32 literals are exact float32 (`cFloat`); i32 `+ - * << >>>` go through
 * uint32_t so overflow wraps as in the host kernels; shift counts are masked to 0..31; sample reads convert
 * int16 to float by k / 32768. Throws for an unknown node kind.
 */
export function cExpr(e: Expr): string {
  switch (e.k) {
    case 'num': return e.t === 'f32' ? cFloat(e.v) : cInt(e.v);
    case 'local': return `v_${e.name}`;
    case 'state': return `s_${e.id}`;
    case 'ctl': return `c_${e.id}`;
    case 'ain': return `a_${e.id}[i]`;
    case 'sr': return 'FM1BOX_SR';
    case 'n': return 'n';
    case 'nf': return 'nf';
    case 'i': return 'i';
    case 'bin': {
      const a = cExpr(e.a), b = cExpr(e.b);
      if (e.t === 'f32') return `(${a} ${e.op} ${b})`;
      switch (e.op) {
        case '+': case '-': case '*': return `(int32_t)(${U(a)} ${e.op} ${U(b)})`;
        case '<<': return `(int32_t)(${U(a)} << (${b} & 31))`;
        case '>>': return `(${a} >> (${b} & 31))`;
        case '>>>': return `(int32_t)(${U(a)} >> (${b} & 31))`;
        default: return `(${a} ${e.op} ${b})`;
      }
    }
    case 'cmp': return `(${cExpr(e.a)} ${e.op} ${cExpr(e.b)})`;
    case 'logic': return `(${cExpr(e.a)} ${e.op} ${cExpr(e.b)})`;
    case 'not': return `(!${cExpr(e.a)})`;
    case 'neg': return e.t === 'f32' ? `(-${cExpr(e.a)})` : `(int32_t)(0u - ${U(cExpr(e.a))})`;
    case 'sel': return `(${cExpr(e.c)} ? ${cExpr(e.a)} : ${cExpr(e.b)})`;
    case 'prim': {
      const a = e.args.map(cExpr);
      switch (e.fn) {
        case 'abs': return `fabsf(${a[0]})`;
        case 'sqrt': return `sqrtf(${a[0]})`;
        case 'min': return `${e.t === 'f32' ? 'fm1box_min' : 'fm1box_imin'}(${a[0]}, ${a[1]})`;
        case 'max': return `${e.t === 'f32' ? 'fm1box_max' : 'fm1box_imax'}(${a[0]}, ${a[1]})`;
        case 'float': return `(float)(${a[0]})`;
        case 'int': return `(int32_t)(${a[0]})`;
      }
      break;
    }
    case 'call': return `fm1box_${e.fn}(${e.args.map(cExpr).join(', ')})`;
    case 'bufRead': return `b_${e.buf}[${cExpr(e.idx)}]`;
    case 'bufLen': return `bl_${e.buf}`;
    case 'tabRead': return `fm1box_t_${e.table}[${cExpr(e.idx)}]`;
    case 'tabLen': return String(e.length);
    case 'resRead': return `((float)r_${e.res}->data[${cExpr(e.idx)}] * 3.0517578125e-05f)`;
    case 'resLen': return `r_${e.res}->frames`;
    case 'resRate': return `r_${e.res}->rate`;
  }
  throw new Error('unreachable');
}

const cType = (t: string): string => (t === 'i32' ? 'int32_t' : 'float');

/** C99 for a statement list, each line prefixed with `ind`; `loop { }` becomes `for (i = 0; i < n; i++)`. */
export function cStmts(list: Stmt[], ind: string): string {
  let out = '';
  for (const s of list) {
    switch (s.k) {
      case 'let': out += `${ind}${cType(s.t)} v_${s.name} = ${cExpr(s.e)};\n`; break;
      case 'setLocal': out += `${ind}v_${s.name} = ${cExpr(s.e)};\n`; break;
      case 'setState': out += `${ind}s_${s.id} = ${cExpr(s.e)};\n`; break;
      case 'aout': out += `${ind}a_${s.id}[i] = ${cExpr(s.e)};\n`; break;
      case 'cout': out += `${ind}c[${s.index}] = ${cExpr(s.e)};\n`; break;
      case 'bufWrite': out += `${ind}b_${s.buf}[${cExpr(s.idx)}] = ${cExpr(s.e)};\n`; break;
      case 'if':
        out += `${ind}if ${cExpr(s.c)} {\n${cStmts(s.a, ind + '  ')}${ind}}`;
        out += s.b.length ? ` else {\n${cStmts(s.b, ind + '  ')}${ind}}\n` : '\n';
        break;
      case 'loop': out += `${ind}for (i = 0; i < n; i++) {\n${cStmts(s.body, ind + '  ')}${ind}}\n`; break;
    }
  }
  return out;
}

function cFn(fn: FnDef): string {
  const params = fn.params.map((p) => `${cType(p.t)} v_${p.name}`).join(', ');
  return `static inline ${cType(fn.ret)} fm1box_${fn.name}(${params}) {\n${cStmts(fn.body, '  ')}  return ${cExpr(fn.result)};\n}\n`;
}

/** RAM of one instance's state struct on a 32-bit target (4-byte float, int32_t and pointer), excluding buffer storage. */
export function stateBytes(layout: KernelLayout): number {
  return Math.max(4, 4 * (layout.floats.length + layout.ints.length) + 8 * layout.buffers.length);
}

/** C type name of a kernel's instance state struct (`osc.sine` -> `fm1box_k_osc_sine_t`). */
export function cStructName(id: string): string { return `fm1box_k_${cName(id)}_t`; }
/** C function name of a kernel (`osc.sine` -> `fm1box_k_osc_sine`). */
export function cFnName(id: string): string { return `fm1box_k_${cName(id)}`; }

/**
 * The instance state struct: f32 state fields, i32 state fields, then a (pointer, length) pair per buffer,
 * in layout order (a struct with no fields gets a dummy `unused_`). The caller owns buffer storage.
 */
export function cKernelStruct(k: CheckedKernel): string {
  const { layout } = k;
  const fields = [
    ...layout.floats.map((id) => `  float ${id};`),
    ...layout.ints.map((id) => `  int32_t ${id};`),
    ...layout.buffers.map((id) => `  float *${id}; int32_t ${id}_len;`),
  ];
  if (!fields.length) fields.push('  int32_t unused_;');
  return `typedef struct {\n${fields.join('\n')}\n} ${cStructName(k.def.id)};\n`;
}

/** C-comment-safe text on one line. */
const cText = (s: string): string => s.replace(/\*\//g, '* /').replace(/\s+/g, ' ').trim();

/**
 * Doc comment for a kernel's prototype in fm1box_dsp.h: what it does, and the meaning of every slot of the
 * control vector `c[]` and audio port table `a[]` (the layout callers must follow), plus buffers and
 * sample resources. Derived from the FKL definition, so it cannot drift from the code.
 */
function cKernelDoc(k: CheckedKernel): string {
  const { def, layout } = k;
  const lines = [`/* ${cText(def.id)} — ${cText(def.name)} [${cText(def.category)}${def.scope && def.scope !== 'auto' ? `, ${def.scope}` : ''}${def.breaksCycle ? ', one-block delay' : ''}]`];
  if (def.description) lines.push(` *   ${cText(def.description)}`);
  const unit = (u?: string): string => (u ? ` ${cText(u)}` : '');
  layout.control.forEach((c, i) => {
    if (c.role === 'param') {
      const p = def.params.find((x) => x.id === c.id)!;
      const opts = p.options ? ` {${p.options.map((o, j) => `${j}=${cText(o)}`).join(', ')}}` : '';
      lines.push(` *   c[${i}] param ${c.id}: ${cText(p.name)}, ${p.min}..${p.max}${unit(p.unit)}, default ${p.default}${opts}${p.static ? ' (static)' : ''}`);
    } else {
      const port = (c.role === 'in' ? def.inputs : def.outputs).find((x) => x.id === c.id)!;
      const dflt = c.role === 'in' ? `, default ${port.default ?? 0}` : '';
      lines.push(` *   c[${i}] ${c.role === 'in' ? 'in' : 'out'} ${c.id}: ${cText(port.name ?? c.id)} (${c.kind}${dflt})`);
    }
  });
  layout.audio.forEach((a, i) => {
    const port = (a.role === 'in' ? def.inputs : def.outputs).find((x) => x.id === a.id)!;
    lines.push(` *   a[${i}] ${a.role} ${a.id}: ${cText(port.name ?? a.id)} (audio, n frames)`);
  });
  for (const b of def.buffers ?? []) lines.push(` *   buffer ${b.id}: ${b.frames !== undefined ? `${b.frames} frames` : `sized from param "${b.msParam}" (ms)`}`);
  for (const r of def.resources ?? []) lines.push(` *   ${r.kind} ${r.id}: fm1box_samples[c[slot of "${r.slotParam}"]]`);
  return `${lines.join('\n')}\n */\n`;
}

/**
 * Prototype `void fm1box_k_<id>(state *s, float *c, float *const *a, int32_t n)`, placed in FM1BOX_AUDIO_CODE:
 * s = instance state, c = control vector, a = audio port pointers (inputs then outputs), n = frames.
 */
export function cKernelProto(k: CheckedKernel): string {
  return `FM1BOX_AUDIO_CODE void ${cFnName(k.def.id)}(${cStructName(k.def.id)} *s, float *c, float *const *a, int32_t n)`;
}

/**
 * Kernel function definition: loads the used state into locals, runs the body, stores the state back.
 * Sample resources read `fm1box_samples[(int32_t)c[slot]]` with no range check on the slot index.
 */
export function cKernelFn(k: CheckedKernel): string {
  const { def, layout } = k;
  const used = collectUsage(k.body);
  let pre = '  int32_t i;\n  (void)s; (void)c; (void)a; (void)n; (void)i;\n', post = '';
  if (used.has('nf')) pre += '  const float nf = (float)n;\n';
  for (const id of layout.floats) {
    if (!used.has(`state:${id}`)) continue;
    pre += `  float s_${id} = s->${id};\n`;
    post += `  s->${id} = s_${id};\n`;
  }
  for (const id of layout.ints) {
    if (!used.has(`state:${id}`)) continue;
    pre += `  int32_t s_${id} = s->${id};\n`;
    post += `  s->${id} = s_${id};\n`;
  }
  for (const id of layout.buffers) {
    if (used.has(`buf:${id}`)) pre += `  float *const b_${id} = s->${id}; const int32_t bl_${id} = s->${id}_len;\n`;
  }
  layout.control.forEach((cv, i) => {
    if (cv.role !== 'out' && used.has(`ctl:${cv.id}`)) pre += `  const float c_${cv.id} = c[${i}];\n`;
  });
  layout.audio.forEach((p, i) => {
    if (p.role === 'in' && used.has(`ain:${p.id}`)) pre += `  const float *const a_${p.id} = a[${i}];\n`;
    if (p.role === 'out' && used.has(`aout:${p.id}`)) pre += `  float *const a_${p.id} = a[${i}];\n`;
  });
  for (const r of def.resources ?? []) {
    if (!used.has(`res:${r.id}`)) continue;
    const slot = layout.control.findIndex((cv) => cv.id === r.slotParam);
    pre += `  const fm1box_sample_t *const r_${r.id} = &fm1box_samples[(int32_t)c[${slot}]];\n`;
  }
  return `/* ${def.id} — ${def.name} */\n${cKernelProto(k)} {\n${pre}${cStmts(k.body, '  ')}${post}}\n`;
}

/** A lookup table as `FM1BOX_AUDIO_DATA static const float fm1box_t_<id>[]` with exact float32 literals, 8 per line. */
export function cTable(t: TableDef): string {
  const rows: string[] = [];
  for (let i = 0; i < t.data.length; i += 8) {
    rows.push('  ' + Array.from(t.data.subarray(i, i + 8), (v) => cFloat(v)).join(', '));
  }
  return `FM1BOX_AUDIO_DATA static const float fm1box_t_${t.id}[${t.data.length}] = {\n${rows.join(',\n')}\n};\n`;
}

/** The C kernel library for a set of kernels: fm1box_dsp.h and fm1box_dsp.c contents. */
export interface DspLibraryC {
  /** fm1box_dsp.h: configuration macros, sample type, and per kernel a doc comment, state struct and prototype. */
  header: string;
  /** fm1box_dsp.c: the used tables, library functions (static inline) and kernel functions. */
  source: string;
  /** Bytes of read-only table data (4 bytes per entry). */
  tableBytes: number;
}

/** Emit the kernel library for a set of kernels (all built-ins for native/, or just those a graph uses). */
export function emitDspLibrary(lib: Library, kernels: CheckedKernel[], opts: { banner?: string } = {}): DspLibraryC {
  const fns = new Set<string>(), tables = new Set<string>();
  for (const k of kernels) {
    k.uses.fns.forEach((x) => fns.add(x));
    k.uses.tables.forEach((x) => tables.add(x));
  }
  const banner = opts.banner ?? 'GENERATED by @fm1box/instruments from the FKL kernel definitions — do not edit.';
  const header = `/* fm1box_dsp.h — ${banner}
 * FM1box DSP kernels, C99. Float32 arithmetic only; no allocation; bounded time per block.
 * Host/target sample equivalence is UNVERIFIED until this file has been compiled and compared. */
#ifndef FM1BOX_DSP_H
#define FM1BOX_DSP_H
#include <stdint.h>

/* Sample rate the kernels run at (the FM-1 SDK block format is 44100 Hz nominal). */
#ifndef FM1BOX_SR
#define FM1BOX_SR 44100.0f
#endif
/* Section attributes for code/data that must stay callable from the audio interrupt.
 * On the FM-1 map these to the SDK's FM1_AUDIO_CODE / FM1_AUDIO_DATA. */
#ifndef FM1BOX_AUDIO_CODE
#define FM1BOX_AUDIO_CODE
#endif
#ifndef FM1BOX_AUDIO_DATA
#define FM1BOX_AUDIO_DATA
#endif

/* A mono 16-bit sample asset. The graph file defines fm1box_samples[]. */
typedef struct { const int16_t *data; int32_t frames; float rate; } fm1box_sample_t;
extern const fm1box_sample_t fm1box_samples[];

/* Kernel calling convention: s = instance state, c = control vector (params, control inputs,
 * control outputs), a = audio port pointers (inputs then outputs), n = frames in this block. */
${kernels.map((k) => `${cKernelDoc(k)}${cKernelStruct(k)}${cKernelProto(k)};\n`).join('\n')}
#endif
`;
  let tableBytes = 0;
  let source = `/* fm1box_dsp.c — ${banner} */
#include <math.h>
#include "fm1box_dsp.h"

#ifdef _MSC_VER
#pragma fp_contract(off)
#else
#pragma STDC FP_CONTRACT OFF
#endif

static inline float fm1box_min(float a, float b) { return a < b ? a : b; }
static inline float fm1box_max(float a, float b) { return a > b ? a : b; }
static inline int32_t fm1box_imin(int32_t a, int32_t b) { return a < b ? a : b; }
static inline int32_t fm1box_imax(int32_t a, int32_t b) { return a > b ? a : b; }

`;
  for (const t of [...tables].sort()) {
    const def = lib.tables.get(t)!;
    tableBytes += def.data.length * 4;
    source += cTable(def) + '\n';
  }
  for (const fn of lib.fns.values()) if (fns.has(fn.name)) source += cFn(fn) + '\n';
  for (const k of kernels) source += cKernelFn(k) + '\n';
  return { header, source, tableBytes };
}

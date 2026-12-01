/**
 * The kernel language: parsing, type checking (with actionable errors), the three back ends on small
 * programs, the interpreter's sanitizer and the inlining pass.
 */
import { describe, expect, it } from 'vitest';
import { cKernelFn, emitDspLibrary } from './gen-c';
import { tsKernel } from './gen-ts';
import { inlineCalls } from './inline';
import { KernelHarness } from './instance';
import { interpretKernel, KernelRuntimeError } from './interp';
import { collectUsage, compileKernel, KernelError, layoutOf, type KernelSource, type Stmt } from './lang';
import { getLibrary } from './library';

const lib = getLibrary();
const base: KernelSource = {
  id: 'test.k', name: 'Test', category: 'test', description: '',
  inputs: [{ id: 'in', kind: 'audio' }, { id: 'cv', kind: 'control', default: 0.5 }, { id: 'trig', kind: 'event' }],
  outputs: [{ id: 'out', kind: 'audio' }, { id: 'level', kind: 'control' }],
  params: [{ id: 'gain', name: 'Gain', min: 0, max: 2, default: 1 }, { id: 'size', name: 'Size', min: 1, max: 100, default: 10, static: true }],
  state: [{ id: 'acc', type: 'f32' }, { id: 'count', type: 'i32' }, { id: 'seed', type: 'i32', init: 'seed' }],
  buffers: [{ id: 'line', frames: 8 }, { id: 'ring', msParam: 'size' }],
  code: '',
};
const kernel = (code: string, patch: Partial<KernelSource> = {}) => compileKernel({ ...base, ...patch, code }, lib);
const fails = (code: string, patch: Partial<KernelSource> = {}): KernelError => {
  try { kernel(code, patch); } catch (e) { if (e instanceof KernelError) return e; throw e; }
  throw new Error(`expected "${code}" to be rejected`);
};

describe('layout', () => {
  it('orders state, control slots and audio ports deterministically', () => {
    expect(layoutOf(base)).toEqual({
      floats: ['acc'], ints: ['count', 'seed'], buffers: ['line', 'ring'],
      control: [
        { id: 'gain', role: 'param', kind: 'control' }, { id: 'size', role: 'param', kind: 'control' },
        { id: 'cv', role: 'in', kind: 'control' }, { id: 'trig', role: 'in', kind: 'event' }, { id: 'level', role: 'out', kind: 'control' },
      ],
      audio: [{ id: 'in', role: 'in' }, { id: 'out', role: 'out' }],
      resources: [],
    });
  });
});

describe('type checker', () => {
  it('accepts well-typed programs and lets literals adapt to their context', () => {
    const k = kernel(`
      let half = gain * 0.5;            // f32 literal
      count = (count + 1) & 7;          // i32 literals
      let k: i32 = 3;
      if (count == k && cv > 0.25) { acc = acc + float(count); }
      loop {
        line[i & 7] = in;
        out = line[(i + 1) & 7] * half + (trig > 0 ? 1 : -1) * 0.001;
      }
      level = min(max(acc, -1), 1);`);
    expect(k.cost.perSample).toBeGreaterThan(5);
    expect(k.cost.perBlock).toBeGreaterThan(3);
    expect(k.uses.fns).toEqual([]);
    expect([...collectUsage(k.body)].sort()).toEqual(['ain:in', 'aout:out', 'buf:line', 'ctl:cv', 'ctl:gain', 'ctl:trig', 'state:acc', 'state:count']);
    expect(kernel('level = mtof(cv) + sin1(acc);').uses).toEqual({ fns: ['floor', 'fract', 'sin1', 'exp2', 'mtof'], tables: ['pow2', 'sine'] });
  });

  it('rejects type errors with a message that says what to do', () => {
    expect(fails('level = count;').message).toContain('"level" is f32 but the value is i32');
    expect(fails('count = acc;').message).toContain('"count" is i32 but the value is f32');
    expect(fails('level = acc + count;').message).toContain('convert with float() or int()');
    expect(fails('count = count / 2;').message).toContain('i32 division is not supported');
    expect(fails('level = acc & 3;').message).toContain('needs i32 operands');
    expect(fails('count = 1.5;').message).toContain('not a valid i32 literal');
    expect(fails('if (acc) { level = 1; }').message).toContain('expected a condition');
    expect(fails('let ok = acc > 0;').message).toContain('cannot hold a condition');
    expect(fails('level = acc > 0 ? acc : count;').message).toContain('same type');
    expect(fails('loop { out = line[acc]; }').message).toContain('must be i32 (use int(x))');
    expect(fails('level = sqrt(count);').message).toContain('needs f32');
    expect(fails('level = mtof(1, 2);').message).toContain('takes 1 argument');
    expect(fails('level = nothing(1);').message).toContain('unknown function "nothing"');
  });

  it('enforces where ports may be used and that names do not clash', () => {
    expect(fails('level = in;').message).toContain('can only be read inside loop');
    expect(fails('out = 1;').message).toContain('can only be written inside loop');
    expect(fails('loop { level = 1; }').message).toContain('written once per block');
    expect(fails('loop { out = out; }').message).toContain('write-only');
    expect(fails('loop { loop { out = 1; } }').message).toContain('cannot be nested');
    expect(fails('gain = 1;').message).toContain('parameter "gain" is read-only');
    expect(fails('level = i;').message).toContain('only exists inside loop');
    expect(fails('let gain = 1;').message).toContain('hides a parameter');
    expect(fails('let x = 1; let x = 2;').message).toContain('already declared');
    expect(fails('let floor = 1;').message).toContain('library name');
    expect(fails('x = 1;').message).toContain('declare it with let');
    expect(fails('level = undefinedName;').message).toContain('unknown name "undefinedName"');
    expect(fails('', { params: [{ id: 'sr', name: 'x', min: 0, max: 1, default: 0 }] }).message).toContain('reserved');
    expect(fails('', { state: [{ id: 'gain', type: 'f32' }] }).message).toContain('used for both');
    expect(fails('', { buffers: [{ id: 'b', msParam: 'gain' }] }).message).toContain('static parameter');
    expect(fails('', { id: 'nodot' }).message).toContain('family.name');
  });

  it('reports syntax errors with a position', () => {
    const e = fails('level = (acc + ;');
    expect(e.message).toContain('unexpected ";"');
    expect(e.pos).toBe(15);
    expect(fails('level = acc').message).toContain('expected ";"');
    expect(fails('if (acc > 0) { level = 1;').message).toContain('missing "}"');
    expect(fails('level = 1 $ 2;').message).toContain('unexpected character "$"');
    expect(fails('let x: f64 = 1;').message).toContain('unknown type "f64"');
  });
});

describe('back ends on a small program', () => {
  const k = kernel(`
    if (trig > 0) { acc = 0; count = 0; }
    let g = gain * cv;
    loop {
      seed = lcg(seed);
      acc = acc + in * g;
      count = count + 1;
      line[count & 7] = acc;
      out = tanh(acc) + rnd(seed) * 0.001 + line[(count + 4) & 7] * 0.01;
    }
    level = acc;`);

  it('TypeScript: float32 rounding on every f32 operation, wrapping int32 arithmetic, no calls', () => {
    const ts = tsKernel(k, lib);
    expect(ts).toContain('function k_test_k(F: Float32Array, I: Int32Array,');
    expect(ts).toContain('let s_acc = F[fo];');
    expect(ts).toContain('F[fo] = s_acc;');
    expect(ts).toContain('const b_line = I[io + 2], bl_line = I[io + 3];');
    expect(ts).toContain('s_acc = f(s_acc + f(A[a_in + i] * v_g));');
    expect(ts).toContain('s_count = ((s_count + 1) | 0);');
    expect(ts).toContain('Math.imul(');                      // the LCG multiply wraps like uint32
    expect(ts).not.toMatch(/fn_\w+\(/);                      // library functions are inlined
    expect(ts).not.toContain('ring');                        // unused buffers are not declared
  });

  it('C: plain float expressions, unsigned wrap-around for int32, state struct access', () => {
    const c = cKernelFn(k);
    expect(c).toContain('void fm1box_k_test_k(fm1box_k_test_k_t *s, float *c, float *const *a, int32_t n)');
    expect(c).toContain('float s_acc = s->acc;');
    expect(c).toContain('s_acc = (s_acc + (a_in[i] * v_g));');
    expect(c).toContain('s_count = (int32_t)((uint32_t)s_count + (uint32_t)1);');
    expect(c).toContain('fm1box_tanh(s_acc)');
    expect(c).toContain('float *const b_line = s->line; const int32_t bl_line = s->line_len;');
    const libC = emitDspLibrary(lib, [k]);
    expect(libC.header).toContain('typedef struct {\n  float acc;\n  int32_t count;\n  int32_t seed;\n  float *line; int32_t line_len;\n  float *ring; int32_t ring_len;\n} fm1box_k_test_k_t;');
    expect(libC.source).toContain('static inline float fm1box_tanh(float v_x)');
    expect(libC.source).toContain('static inline int32_t fm1box_lcg(int32_t v_s)');
    expect(libC.source).not.toContain('fm1box_t_sine'); // only the tables this kernel needs
  });

  it('interpreter: runs the same program and keeps its state between blocks', () => {
    const h = new KernelHarness(k, interpretKernel(k, lib), { params: { gain: 2 } });
    h.audio('in').fill(0.01);
    h.run();
    expect(h.get('level')).toBeCloseTo(32 * 0.01 * 2 * 0.5, 5);
    expect(h.I[0]).toBe(32);
    h.run();
    expect(h.get('level')).toBeCloseTo(64 * 0.01, 5);
    h.set('trig', 1).run();
    expect(h.I[0]).toBe(32); // reset by the trigger, then counted one block
  });
});

describe('interpreter as a sanitizer', () => {
  it('throws on out-of-range buffer, table and float-to-int conversions that would be undefined in C', () => {
    const run = (code: string) => {
      const k = kernel(code);
      const h = new KernelHarness(k, interpretKernel(k, lib));
      h.audio('in').fill(1);
      h.run();
    };
    expect(() => run('loop { out = line[i]; }')).toThrow(KernelRuntimeError);
    expect(() => run('loop { out = line[i]; }')).toThrow(/read line\[8\] is outside 0\.\.7/);
    expect(() => run('loop { line[i - 1] = in; out = 0; }')).toThrow(/write line\[-1\]/);
    expect(() => run('level = sine[2000];')).toThrow(/read sine\[2000\]/);
    expect(() => run('count = int(cv * 10000000000);')).toThrow(/outside the int32 range/);
    expect(() => run('count = int(acc / acc);')).toThrow(/int\(NaN\)/);
    expect(() => run('loop { out = line[i & 7]; }')).not.toThrow();
  });
});

describe('inlining', () => {
  it('replaces every call, keeps evaluation order and leaves no call behind', () => {
    const k = kernel('level = lerp(mtof(cv), fract(acc + 0.25), 0.5); loop { out = sin1(in) > 0 ? polyblep(acc, 0.1) : 0; }');
    const inlined = inlineCalls(k.body, lib);
    const calls = (list: Stmt[]): number => JSON.stringify(list).split('"k":"call"').length - 1;
    expect(calls(k.body)).toBe(5);
    expect(calls(inlined)).toBe(0);
    expect(inlined.length).toBeGreaterThan(k.body.length);
    // generated names are unique per call site
    const names = [...JSON.stringify(inlined).matchAll(/"k":"let","name":"([^"]+)"/g)].map((m) => m[1]!);
    expect(names.filter((n) => n.endsWith('_ret')).length).toBe(new Set(names.filter((n) => n.endsWith('_ret'))).size);
    expect(names.some((n) => /^exp2_\d+_c$/.test(n))).toBe(true); // nested: mtof -> exp2 -> floor
    expect(names.some((n) => /^floor_\d+_t$/.test(n))).toBe(true);
  });
});

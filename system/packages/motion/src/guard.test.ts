import { describe, expect, it } from 'vitest';
import {
  compileGuard, evaluateGuard, formatGuard, GuardEvalError, GUARD_MAX_LENGTH, GUARD_MAX_STACK, GUARD_OP, isValidVariableName,
  normalizeCondition, parseGuard, runGuardBytecode,
} from './guard';
import { lcg } from './test-helpers';

const vars: Record<string, number> = { mode: 1, shift: 0, level: 5, 'ui.page': 3, neg: -4 };
const lookup = (n: string): number | undefined => (Object.prototype.hasOwnProperty.call(vars, n) ? vars[n] : undefined);

function ev(src: string): number {
  const r = parseGuard(src);
  if (!r.ok) throw new Error(`${src}: ${r.error.message}`);
  return evaluateGuard(r.ast, lookup);
}

describe('guard parser and evaluator', () => {
  it('evaluates comparisons, logic and parentheses over state variables', () => {
    const cases: [string, number][] = [
      ['mode == 1', 1], ['mode != 1', 0], ['level < 5', 0], ['level <= 5', 1], ['level > 4', 1], ['level >= 6', 0],
      ['mode == 1 && shift', 0], ['mode == 1 && !shift', 1], ['shift || level > 4', 1], ['!(mode == 1)', 0],
      ['ui.page == 3', 1], ['neg == -4', 1], ['neg < 0 && level > -1', 1], ['true', 1], ['false', 0], ['!false', 1],
      ['mode', 1], ['shift', 0], ['level', 5], ['  ( ( mode ) )  ', 1],
      // precedence: || lowest, then &&, then == / !=, then relational, then !
      ['shift || mode && level', 1], ['(shift || mode) && shift', 0], ['1 < 2 == 1', 1], ['!shift == mode', 1],
      ['0 == 1 || 2 > 1 && 3 >= 3', 1], ['!!level', 1],
    ];
    for (const [src, want] of cases) expect([src, ev(src)]).toEqual([src, want]);
  });

  it('treats an empty condition as always true', () => {
    for (const src of ['', '   ', undefined, null]) {
      const r = parseGuard(src);
      expect(r).toEqual({ ok: true, ast: null, variables: [] });
      expect(evaluateGuard(null, lookup)).toBe(1);
    }
  });

  it('reports the referenced variables once each, in first-use order', () => {
    const r = parseGuard('mode == 1 && (shift || mode > level) && _value < 3');
    expect(r.ok && r.variables).toEqual(['mode', 'shift', 'level', '_value']);
  });

  it('rejects everything outside the grammar with a located error', () => {
    const bad: [string, RegExp][] = [
      ['mode = 1', /Use "=="/], ['mode + 1 == 2', /Unexpected character "\+"/], ['mode - 1', /Unexpected "-"/],
      ['alert(1)', /Function calls/], ['mode.toString()', /Function calls/], ['a; b', /Unexpected character ";"/],
      ['"x" == 1', /Unexpected character/], ["'x'", /Unexpected character/], ['a ? b : c', /Unexpected character "\?"/],
      ['1.5 > 1', /whole numbers/], ['a & b', /Use "&&"/], ['a | b', /Use "\|\|"/], ['a[0]', /Unexpected character "\["/],
      ['{}', /Unexpected character/], ['`x`', /Unexpected character/], ['a => a', /Use "=="/], ['mode ==', /end of condition/],
      ['(mode == 1', /Expected "\)"/], ['mode == 1)', /Unexpected "\)"/], ['== 1', /Expected a variable/], ['1 2', /Unexpected "2"/],
      ['-mode', /only be used in front of a number/], ['3x', /after number/], ['99999999999', /32-bit/], ['2147483648', /32-bit/],
      ['a.', /Unexpected character "\."/], ['a..b', /Unexpected character "\."/], ['\\u0061', /Unexpected character/],
      ['mode == 1 // c', /Unexpected character "\/"/], ['constructor.constructor("return 1")()', /Function calls|Unexpected/],
    ];
    for (const [src, re] of bad) {
      const r = parseGuard(src);
      expect([src, r.ok]).toEqual([src, false]);
      if (!r.ok) {
        expect(r.error.message).toMatch(re);
        expect(r.error.pos).toBeGreaterThanOrEqual(0);
        expect(r.error.pos).toBeLessThanOrEqual(src.length);
      }
    }
    expect(parseGuard('-2147483648').ok).toBe(true);
    const long = parseGuard(`mode == 1 ${'&& mode == 1 '.repeat(40)}`);
    expect(long.ok).toBe(false);
    if (!long.ok) expect(long.error.message).toContain(String(GUARD_MAX_LENGTH));
    const deep = parseGuard(`${'('.repeat(30)}1${')'.repeat(30)}`);
    expect(deep.ok).toBe(false);
    if (!deep.ok) expect(deep.error.message).toMatch(/nested deeper/);
    expect(parseGuard('!'.repeat(40) + 'a').ok).toBe(false);
  });

  it('never resolves identifiers through object prototypes', () => {
    for (const name of ['constructor', '__proto__', 'toString', 'hasOwnProperty', 'prototype']) {
      const r = parseGuard(`${name} == 1`);
      expect(r.ok).toBe(true);
      if (r.ok) expect(() => evaluateGuard(r.ast, lookup)).toThrow(GuardEvalError);
    }
    const r = parseGuard('nope');
    if (r.ok) expect(() => evaluateGuard(r.ast, lookup)).toThrow(/Unknown state variable "nope"/);
  });

  it('formats canonically so equal conditions compare equal', () => {
    expect(normalizeCondition('mode==1&&!shift')).toBe('mode == 1 && !shift');
    expect(normalizeCondition('  (mode == 1)   && (!shift) ')).toBe('mode == 1 && !shift');
    expect(normalizeCondition('(a || b) && c')).toBe('(a || b) && c');
    expect(normalizeCondition('a || b && c')).toBe('a || b && c');
    expect(normalizeCondition('!(a == 1)')).toBe('!(a == 1)');
    expect(normalizeCondition('a == (b == c)')).toBe('a == (b == c)');
    expect(normalizeCondition('true')).toBe('1');
    expect(normalizeCondition('mode = 1')).toBe('mode = 1'); // unparsable text is kept verbatim
    for (const src of ['a || b && c', '(a || b) && !c', 'a < b == (c >= -3)', '!(a && b) || c != 0']) {
      const once = normalizeCondition(src);
      expect(normalizeCondition(once)).toBe(once);
      const p1 = parseGuard(src);
      const p2 = parseGuard(once);
      if (p1.ok && p2.ok) expect(p2.ast).toEqual(p1.ast);
    }
    const r = parseGuard('a && b');
    expect(r.ok && formatGuard(r.ast)).toBe('a && b');
  });

  it('validates variable names', () => {
    for (const ok of ['mode', '_x', 'ui.page', 'a1', 'A_b.c_d']) expect([ok, isValidVariableName(ok)]).toEqual([ok, true]);
    for (const bad of ['', '1a', 'a b', 'a-b', 'true', 'false', 'a.', '.a', 'a..b', 'é', 'x'.repeat(49)]) expect([bad, isValidVariableName(bad)]).toEqual([bad, false]);
  });
});

describe('guard bytecode', () => {
  const names = ['_value', 'a', 'b', 'c', 'd'];
  const index = (n: string): number | undefined => { const i = names.indexOf(n); return i < 0 ? undefined : i; };

  it('compiles to postfix opcodes with small and large immediates', () => {
    const r = parseGuard('a == 1 && b != -200000');
    if (!r.ok) throw new Error('parse');
    const c = compileGuard(r.ast, index);
    expect(c.ok && c.code).toEqual([
      GUARD_OP.LOAD, 1, GUARD_OP.PUSH8, 1, GUARD_OP.EQ,
      GUARD_OP.LOAD, 2, GUARD_OP.PUSH32, 0xc0, 0xf2, 0xfc, 0xff, GUARD_OP.NE,
      GUARD_OP.AND, GUARD_OP.END,
    ]);
    expect(c.ok && c.maxStack).toBe(3);
    const empty = compileGuard(null, index);
    expect(empty.ok && empty.code).toEqual([GUARD_OP.PUSH8, 1, GUARD_OP.END]);
  });

  it('gives the same result as the AST evaluator for many expressions and values', () => {
    const exprs = [
      'a', '!a', 'a == b', 'a != b', 'a < b', 'a <= b', 'a > b', 'a >= b', 'a && b', 'a || b',
      'a == 1 && (b || !c) && d >= -2', '!(a < b) || c == 127 || d == -128', 'a < b == (c > d)', '_value > 63 && a',
      'a == 2147483647 || b == -2147483648', '(a || b) && (c || d) && !(a && d)', 'a < 128 && b > -129',
    ];
    const rnd = lcg(42);
    const pick = [0, 1, -1, 2, 127, 128, -128, -129, 255, 65535, 2147483647, -2147483648];
    for (const src of exprs) {
      const p = parseGuard(src);
      if (!p.ok) throw new Error(src);
      const c = compileGuard(p.ast, index);
      if (!c.ok) throw new Error(c.error.message);
      for (let i = 0; i < 200; i++) {
        const values = new Int32Array(names.length).map(() => pick[rnd() % pick.length]!);
        const want = evaluateGuard(p.ast, (n) => values[names.indexOf(n)]);
        expect([src, [...values], runGuardBytecode(c.code, 0, values)]).toEqual([src, [...values], want]);
      }
    }
  });

  it('refuses unknown variables and expressions deeper than the device stack', () => {
    const p = parseGuard('zz == 1');
    if (!p.ok) throw new Error('parse');
    const c = compileGuard(p.ast, index);
    expect(c.ok).toBe(false);
    if (!c.ok) expect(c.error.message).toContain('zz');
    let src = 'a';
    for (let i = 0; i < GUARD_MAX_STACK; i++) src = `a == (${src})`;
    const deep = parseGuard(src);
    if (!deep.ok) throw new Error(deep.error.message);
    const dc = compileGuard(deep.ast, index);
    expect(dc.ok).toBe(false);
    if (!dc.ok) expect(dc.error.message).toMatch(/stack slots/);
    // left-nested chains stay shallow
    const chain = parseGuard(Array.from({ length: 20 }, () => 'a == 1').join(' && '));
    if (!chain.ok) throw new Error('chain');
    const cc = compileGuard(chain.ast, index);
    expect(cc.ok && cc.maxStack).toBe(3);
  });

  it('returns 0 for malformed bytecode instead of reading out of bounds', () => {
    const v = new Int32Array([0, 1]);
    expect(runGuardBytecode([], 0, v)).toBe(0);
    expect(runGuardBytecode([GUARD_OP.EQ, GUARD_OP.END], 0, v)).toBe(0); // stack underflow
    expect(runGuardBytecode([GUARD_OP.LOAD, 9, GUARD_OP.END], 0, v)).toBe(0); // bad variable slot
    expect(runGuardBytecode([GUARD_OP.PUSH32, 1, 2], 0, v)).toBe(0); // truncated
    expect(runGuardBytecode([0x7f], 0, v)).toBe(0); // unknown opcode
    expect(runGuardBytecode([GUARD_OP.PUSH8, 1], 0, v)).toBe(0); // missing END
    const overflow = Array.from({ length: GUARD_MAX_STACK + 1 }, () => [GUARD_OP.PUSH8, 1]).flat();
    expect(runGuardBytecode([...overflow, GUARD_OP.END], 0, v)).toBe(0);
    expect(runGuardBytecode([GUARD_OP.END, GUARD_OP.LOAD, 1, GUARD_OP.END], 1, v)).toBe(1); // offset into a blob
  });
});

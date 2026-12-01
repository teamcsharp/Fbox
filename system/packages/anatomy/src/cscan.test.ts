import { describe, expect, it } from 'vitest';
import { evalConstExpr, expandMacros, initRows, parseCNumber, scanC, sizeofFields, sizeofType, tokenizeC } from './cscan.ts';

const byName = <T extends { name: string }>(xs: T[], name: string): T => {
  const x = xs.find((v) => v.name === name);
  if (!x) throw new Error(`missing ${name}; have ${xs.map((v) => v.name).join(', ')}`);
  return x;
};

describe('C tokenizer + constant expressions', () => {
  it('skips comments, keeps strings with comment-like text, joins directive continuations', () => {
    const t = tokenizeC('int a; // x { \n/* { */ char *s = "/* not */ // a comment";\n#define X(a) \\\n  (a + 1) /* tail */\nint b;');
    expect(t.filter((x) => x.s === '{').length).toBe(0);
    expect(t.find((x) => x.t === 3)!.s).toBe('/* not */ // a comment');
    const pp = t.find((x) => x.t === 6)!;
    expect(pp.s).toBe('define X(a)    (a + 1)');
    expect(pp.line).toBe(3);
    expect(t[t.length - 2]!.line).toBe(5);
  });
  it('evaluates integer constant expressions', () => {
    expect(parseCNumber('0x1F')).toBe(31);
    expect(parseCNumber('44100u')).toBe(44100);
    expect(parseCNumber('1.5f')).toBe(1.5);
    expect(evalConstExpr('(1u << 4) | 3')).toBe(19);
    expect(evalConstExpr('240U * 16U')).toBe(3840);
    expect(evalConstExpr('0x1C7FE00 - 0x1C00000 - 52 - 128')).toBe(523596);
    expect(evalConstExpr('N * 2 + 1', (n) => (n === 'N' ? 8 : null))).toBe(17);
    expect(evalConstExpr('(uint32_t)7 + 1')).toBe(8);
    expect(evalConstExpr('sizeof(x) / sizeof(x[0])')).toBeNull();
    expect(evalConstExpr('UNKNOWN + 1')).toBeNull();
    expect(evalConstExpr('-(3) + ~0 * 0')).toBe(-3);
  });
});

const lineOf = (needle: string): number => TRICKY.split(/\n/).findIndex((l) => l.includes(needle)) + 1;
const TRICKY = `/* SPDX-License-Identifier: MIT */
#include <stdint.h>
#include "plat.h"
#define NV 4u
#define BLOCK (NV * 64)
#define ATTR __attribute__((section(".ram_code"), noinline))
#define P(n, d) {n, 127, d, 0}
#define DECLARE_HANDLER(name) static void name##_handler(int ev)
#if defined(HOST)
#define LOG(...) printf(__VA_ARGS__)
#else
#define LOG(...)
#endif

typedef struct point { int16_t x, y; } point_t;
typedef int (*cmp_fn)(const void *, const void *);
enum mode { MODE_A, MODE_B = 4, MODE_C, MODE_COUNT };
enum { ANON_ONE = 1 << 3 };

static struct {
    volatile uint32_t inc;
    struct { uint8_t lo, hi; } range[2];
    union { uint32_t w; uint8_t b[4]; } u;
    void (*on_note)(int note, int vel);
    uint8_t note;
} voice[NV];

static const uint16_t SINE_TAB[8] = { 0, 12539, 23170, 30273, 32767, 30273, 23170, 12539 };
static const struct fm_page { const char *title; uint8_t parameter[4]; } fm_pages[] = {
    {"TUNE/LVL", {20, 18, 19, 16}},
    {"OP RATES", {0, 1, 2, 3}} };
extern int shared_counter;
uint8_t pool[BLOCK] __attribute__((section(".pool")));
static int (*handlers[3])(int);

int add(int a, int b);
ATTR int fm1_engine_render(int32_t *output, unsigned frames)
{
    for (unsigned i = 0; i < frames; i++) { output[i] = 0; }  /* { brace in comment */
    if (frames) { mix(output); } else { char c = '}'; (void)c; }
    return 0;
}

/* K&R style */
int old_style(a, b)
    int a;
    char *b;
{
    return a + *b;
}

static void (*get_handler(int which))(int)
{
    return which ? on_a : on_b;
}

DECLARE_HANDLER(key)
{
    if (ev & (1u << BTN_PLAY)) { transport_toggle(); page = PAGE_SEQ; }
    switch (ev) { case BTN_HOME: page = 0; break; default: break; }
    voice[0].on_note(60, 100);
    (*handlers[1])(ev);
    table[ev](1);
    e = plat_enc(EN_K1);
}

#ifdef A
static void twin(void) {
    if (x) {
#else
static void twin(int y) {
    if (y) {
#endif
        shared();
    }
}

void after(void) { for (;;) { poll(); } }

extern "C" {
void inside_extern(void) { helper(); }
}
`;

describe('C scanner on tricky fixtures', () => {
  const r = scanC(TRICKY);
  it('finds includes and macros with numeric values', () => {
    expect(r.includes).toEqual([{ target: 'stdint.h', system: true, line: 2 }, { target: 'plat.h', system: false, line: 3 }]);
    expect(byName(r.macros, 'NV').value).toBe(4);
    expect(byName(r.macros, 'BLOCK').value).toBe(256);
    expect(byName(r.macros, 'P').params).toEqual(['n', 'd']);
    expect(byName(r.macros, 'ATTR').value).toBeNull();
    expect(r.macros.filter((m) => m.name === 'LOG').length).toBe(2);
  });
  it('finds types: typedef struct, function-pointer typedef, enums with values, nested anonymous structs', () => {
    const point = byName(r.types, 'point');
    expect(point.kind).toBe('struct');
    expect(point.fields!.map((f) => f.name)).toEqual(['x', 'y']);
    expect(r.types.some((t) => t.kind === 'typedef' && t.name === 'point_t')).toBe(true);
    expect(byName(r.types, 'cmp_fn').alias).toContain('fn ptr');
    expect(byName(r.types, 'mode').members).toEqual([
      { name: 'MODE_A', value: 0, line: lineOf('enum mode') }, { name: 'MODE_B', value: 4, line: lineOf('enum mode') }, { name: 'MODE_C', value: 5, line: lineOf('enum mode') }, { name: 'MODE_COUNT', value: 6, line: lineOf('enum mode') },
    ]);
    expect(r.types.some((t) => t.kind === 'enum' && t.members?.[0]?.name === 'ANON_ONE' && t.members[0].value === 8)).toBe(true);
    const anon = r.types.find((t) => t.name.includes('voice'))!;
    expect(anon.fields!.map((f) => f.name)).toEqual(['inc', 'range', 'u', 'on_note', 'note']);
    expect(anon.fields!.find((f) => f.name === 'on_note')!.fnptr).toBe(true);
    expect(anon.fields!.find((f) => f.name === 'range')!.dims).toEqual(['2']);
  });
  it('finds globals with dimensions, initialisers and sections', () => {
    const voice = byName(r.globals, 'voice');
    expect(voice.dims).toEqual(['NV']);
    expect(voice.isStatic).toBe(true);
    const tab = byName(r.globals, 'SINE_TAB');
    expect(tab.init).toMatchObject({ count: 8, numeric: true });
    expect(tab.init!.preview.slice(0, 3)).toEqual([0, 12539, 23170]);
    expect(tab.isConst).toBe(true);
    const pages = byName(r.globals, 'fm_pages');
    expect(pages.init!.count).toBe(2);
    expect(pages.type).toContain('struct fm_page');
    expect(initRows(pages.init!.text)[1]).toContain('"OP RATES"');
    expect(byName(r.globals, 'shared_counter').isExtern).toBe(true);
    expect(byName(r.globals, 'pool')).toMatchObject({ dims: ['BLOCK'], section: '.pool' });
    expect(byName(r.globals, 'handlers').dims).toEqual(['3']);
  });
  it('finds functions with signatures and line ranges, including K&R and function-returning-pointer forms', () => {
    expect(byName(r.prototypes, 'add').signature).toBe('int add(int a, int b)');
    const render = byName(r.functions, 'fm1_engine_render');
    expect(render.line).toBe(lineOf('ATTR int fm1_engine_render'));
    expect(render.endLine).toBe(lineOf('ATTR int fm1_engine_render') + 5);
    expect(render.attrs).toContain('ATTR');
    expect(render.calls.map((c) => c.name)).toEqual(['mix']);
    const kr = byName(r.functions, 'old_style');
    expect(kr.approximate).toBe(true);
    expect(kr.signature).toBe('int old_style(a, b)');
    expect([kr.line, kr.endLine]).toEqual([lineOf('int old_style(a, b)'), lineOf('return a + *b;') + 1]);
    const gh = byName(r.functions, 'get_handler');
    expect(gh.approximate).toBe(true);
    expect(gh.refs).toEqual(expect.arrayContaining(['on_a', 'on_b']));
  });
  it('flags macro-defined functions and records control use, state changes and indirect calls', () => {
    const h = byName(r.functions, 'key');
    expect(h.approximate).toBe(true);
    expect(r.macroCalls.some((m) => m.name === 'DECLARE_HANDLER')).toBe(true);
    expect(h.controls.map((c) => [c.control, c.via])).toEqual([['BTN_PLAY', 'if'], ['BTN_HOME', 'case'], ['EN_K1', 'arg']]);
    expect(h.controls[0]!.action).toContain('transport_toggle');
    expect(h.stateSets.map((s) => [s.variable, s.value])).toEqual([['page', 'PAGE_SEQ'], ['page', '0']]);
    expect(h.indirectCalls).toBe(3);
    expect(h.calls.map((c) => c.name)).toEqual(['transport_toggle', 'plat_enc']);
  });
  it('keeps brace depth across #if/#else alternatives and sees code after them', () => {
    const twins = r.functions.filter((f) => f.name === 'twin');
    expect(twins.length).toBe(1);
    expect(twins[0]!.calls.map((c) => c.name)).toContain('shared');
    expect(twins[0]!.approximate).toBe(true);
    expect(byName(r.functions, 'after').loopLine).toBe(lineOf('void after(void)'));
    expect(byName(r.functions, 'inside_extern').calls[0]!.name).toBe('helper');
  });
});

describe('sizes and macro expansion', () => {
  it('computes ILP32 sizes with natural alignment', () => {
    expect(sizeofType('const uint16_t')).toBe(2);
    expect(sizeofType('const char *const')).toBe(4);
    expect(sizeofType('struct foo', (n) => (n === 'foo' ? 12 : null))).toBe(12);
    expect(sizeofType('mystery_t')).toBeNull();
    const r = scanC('struct s { uint8_t a; uint32_t b; uint16_t c[3]; void (*f)(void); };');
    expect(sizeofFields('struct', r.types[0]!.fields!, () => null)).toBe(20);
    const u = scanC('union u { uint32_t w; uint8_t b[6]; };');
    expect(sizeofFields('union', u.types[0]!.fields!, () => null)).toBe(8);
  });
  it('expands small table macros', () => {
    const macros = new Map([
      ['P', { params: ['n', 'd'], body: '{n,127,d,0}' }],
      ['DR', { params: null, body: 'P("Drive",0),{"Dist",6,0,dist_names}' }],
      ['SELF', { params: null, body: 'SELF + 1' }],
    ]);
    const out = expandMacros('{P("Level",64),DR,P("Pan",64)}', macros);
    expect(initRows(out)).toEqual(['{"Level", 127, 64, 0}', '{"Drive", 127, 0, 0}', '{"Dist", 6, 0, dist_names}', '{"Pan", 127, 64, 0}']);
    expect(expandMacros('SELF', macros)).toBe('SELF+1');
  });
});

describe('scanner robustness', () => {
  it('never throws on truncated or garbage input', () => {
    const samples = ['', '{', '}}}}', 'int f(', 'struct {', '#define', '"unterminated', "'", 'int a = {{{', '#if 1\n{\n#else\n', TRICKY.slice(0, 700), TRICKY.slice(300, 1500)];
    for (const s of samples) expect(() => scanC(s)).not.toThrow();
    let seed = 12345;
    const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
    const alphabet = '{}()[];,=*#"\'\\/\n abcXYZ019_<>:&|!~+-.?';
    for (let k = 0; k < 300; k++) {
      let s = '';
      for (let j = 0; j < 400; j++) s += alphabet[Math.floor(rnd() * alphabet.length)];
      expect(() => scanC(s)).not.toThrow();
    }
  });
});

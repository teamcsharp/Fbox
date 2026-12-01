/**
 * Target C emission.
 *
 * Part 1 always runs: structure of the emitted C (entry shape, static memory, no allocation, float-only).
 * Part 2 compiles the emitted C with whatever C compiler this machine has and compares its output with
 * the host VM sample for sample. It is SKIPPED, with the reason in the test name, when no compiler is
 * found. A pass there verifies host == C on the HOST CPU only — never the pi32v2 target build.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { DspGraph } from '@fm1box/project-model';
import { compileGraph } from './compiler';
import { emitGraphC } from './emit-c';
import { cFloat } from './gen-c';
import { builtinKernels } from './library';
import { DRUM_PATTERN, GraphBuilder, getInstrumentTemplate } from './patches';
import { GraphProcessor } from './processor';
import { toQ23Interleaved, type MidiEvent, type MidiScript } from './render';

const SR = 44100;
const RESULTS = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'tests', 'results', 'dsp-c-equivalence.json');
const stripComments = (c: string) => c.replace(/\/\*[\s\S]*?\*\//g, '');

/** A graph that uses every kernel the built-in instruments do not, including audio and control feedback. */
function kitchenSink(): DspGraph {
  return new GraphBuilder('sink', 'Kitchen sink', 2)
    .node('note', 'midi.note').node('clock', 'util.clock', { bpm: 240, division: 4 })
    .node('sine', 'osc.sine').node('tri', 'osc.tri', { coarse: 7 }).node('noise', 'osc.noise', { color: 0.5 })
    .node('follow', 'mod.follow', { attack: 1, release: 20 }).node('sh', 'mod.sh').node('slew', 'mod.slew', { rise: 0.01, fall: 0.05 })
    .node('scale', 'mod.scale', { scale: 0.8, offset: 0.1 }).node('xf', 'mix.xfade')
    .node('ar', 'env.ar', { attack: 0.002, release: 0.08 }).node('arAudio', 'mod.c2a').node('ring', 'mix.mul')
    .node('multi', 'env.multi').node('wheel', 'midi.cc', { cc: 1, initial: 0.5 }).node('cmix', 'mod.mix', { amountA: 1, amountB: 0.5 })
    .node('k', 'util.const', { value: 1.5 }).node('lp', 'filter.onepole', { cutoff: 800 }).node('sum', 'mix.mixer4')
    .node('crush', 'fx.bitcrush', { bits: 6, downsample: 3 }).node('fb', 'fb.delay', { gain: 0.5 })
    .node('hold', 'fb.hold', { gain: 0.9 }).node('hscale', 'mod.scale', { scale: 0.5, offset: 0.2 })
    .node('pan', 'mix.pan').node('tap', 'util.tap').node('out', 'out.stereo')
    .connect('note.pitch', 'sine.pitch').connect('note.pitch', 'tri.pitch')
    .connect('noise.out', 'follow.in').connect('follow.out', 'sh.in').connect('clock.tick', 'sh.trig').connect('sh.out', 'slew.in')
    .connect('slew.out', 'scale.in').connect('scale.out', 'xf.mix')
    .connect('sine.out', 'xf.a').connect('tri.out', 'xf.b')
    .connect('clock.tick', 'ar.trig').connect('ar.out', 'arAudio.in').connect('xf.out', 'ring.a').connect('arAudio.out', 'ring.b')
    .connect('note.gate', 'multi.gate').connect('multi.out', 'cmix.a').connect('wheel.out', 'cmix.b').connect('cmix.out', 'ring.gain')
    .connect('ring.out', 'lp.in').connect('k.out', 'lp.mod')
    .connect('lp.out', 'sum.in1').connect('fb.out', 'sum.in2', 0.4).connect('noise.out', 'sum.in3', 0.05)
    .connect('sum.out', 'crush.in').connect('crush.out', 'fb.in')
    .connect('hold.out', 'hscale.in').connect('hscale.out', 'hold.in').connect('hscale.out', 'pan.pan')
    .connect('crush.out', 'pan.in').connect('pan.l', 'tap.in').connect('tap.out', 'out.l').connect('pan.r', 'out.r')
    .expose('tone', 'Tone', ['lp.cutoff'], { cc: 74 })
    .build();
}

const WOBBLE = {
  id: 'custom.wobble', name: 'Wobble', description: 'Tremolo with drive (custom kernel used to test interpreter vs C).',
  inputs: [{ id: 'in', kind: 'audio', required: true }], outputs: [{ id: 'out', kind: 'audio' }],
  params: [{ id: 'rate', name: 'Rate', min: 0.1, max: 40, default: 6 }, { id: 'drive', name: 'Drive', min: 0.1, max: 10, default: 3 }],
  state: [{ id: 'ph', type: 'f32' }, { id: 'count', type: 'i32' }],
  code: `
    let inc = rate / sr;
    loop {
      ph = fract(ph + inc);
      count = (count + 1) & 255;
      out = tanh(in * drive) * (0.5 + 0.5 * sin1(ph)) * (count < 128 ? 1 : 0.8);
    }`,
};
function customGraph(): DspGraph {
  const g = new GraphBuilder('custom', 'Custom', 2).node('note', 'midi.note').node('osc', 'osc.saw').node('out', 'out.stereo').connect('note.pitch', 'osc.pitch').build();
  g.nodes.push({ id: 'wob', type: 'custom.wobble', params: { rate: 9 }, pos: { x: 0, y: 0 } });
  g.edges.push({ id: 'c1', from: { node: 'osc', port: 'out' }, to: { node: 'wob', port: 'in' }, kind: 'audio', amount: 0.7 });
  g.edges.push({ id: 'c2', from: { node: 'wob', port: 'out' }, to: { node: 'out', port: 'in' }, kind: 'audio', amount: 0.5 });
  return g;
}

describe('emitGraphC: structure', () => {
  const bell = emitGraphC(getInstrumentTemplate('fm1box.fmBell')!.build('bell'));

  it('emits the kernel library and the graph with the SDK callback shape', () => {
    expect(bell.ok).toBe(true);
    expect(Object.keys(bell.files).sort()).toEqual(['fm1box_dsp.c', 'fm1box_dsp.h', 'fm1box_graph.c', 'fm1box_graph.h']);
    const h = bell.files['fm1box_graph.h']!, c = bell.files['fm1box_graph.c']!;
    expect(h).toContain('int fm1box_engine_render(int32_t *output, unsigned frames);');
    expect(h).toContain('#define FM1BOX_VOICES 8');
    expect(h).toContain('#define FM1BOX_QUANTUM 32');
    expect(h).toContain('#define FM1BOX_BLOCK_FRAMES 128');
    expect(h).toMatch(/FM1BOX_P_mod_ratio = \d+/);
    expect(h).toMatch(/FM1BOX_GP_index = 1/);
    expect(c).toContain('if (!output || frames != FM1BOX_BLOCK_FRAMES) return -1;'); // same contract as fm1_engine_render
    expect(c).toContain('float y = x * 8388608.0f;');                                // signed Q23
    expect(c).toContain('o[2u * i + 1u]');                                           // interleaved stereo
    expect(c).toContain('#ifdef FM1BOX_DEFINE_FM1_ENGINE_RENDER');                   // SDK symbol only on request
    expect(c).toContain('static fm1box_voice_t fm1box_vs[8];');
    expect(c).toContain('fm1box_k_fm_op(&vp->n');
    expect(c).toContain('if (controller == 74) fm1box_set_graph_param(1, fm1box_cc_1[value]);');
    expect(c).toContain('static const float fm1box_cc_1[128] = {');
    expect(bell.stats).toMatchObject({ voices: 8, quantum: 32, nodes: 8, params: expect.any(Number) });
    expect(bell.stats!.kernelTypes.sort()).toEqual(['bus.voiceMix', 'env.adsr', 'fm.op', 'midi.note', 'mod.mul', 'out.stereo']);
    expect(bell.stats!.verification).toContain('UNVERIFIED');
    expect(bell.stats!.resources!.confidence).toBe('inferred');
  });

  it('uses static memory and float32 only: no allocation, no stdio, no double arithmetic', () => {
    for (const [name, text] of Object.entries(bell.files)) {
      const code = stripComments(text);
      expect(code, name).not.toMatch(/\b(malloc|calloc|realloc|free|alloca|printf|puts|fopen|double|long double)\b/);
      // every floating literal carries the f suffix (a bare 1.5 would silently compute in double)
      expect(code.match(/(?<![\w.])\d+\.\d*(?:e[-+]?\d+)?(?![\w.])/g) ?? [], name).toEqual([]);
    }
    const dsp = stripComments(bell.files['fm1box_dsp.c']!);
    expect(dsp).toContain('#pragma STDC FP_CONTRACT OFF');
    expect([...dsp.matchAll(/\b(\w+)\s*\(/g)].map((m) => m[1]).filter((f) => /^(sin|cos|tan|exp|pow|log)\w*f?$/.test(f!))).toEqual([]); // no libm transcendentals
  });

  it('emits only the kernels a graph uses unless the full library is requested', () => {
    const dsp = bell.files['fm1box_dsp.c']!;
    expect(dsp).toContain('void fm1box_k_fm_op(');
    expect(dsp).not.toContain('fm1box_k_fx_reverb');
    expect(dsp).not.toContain('fm1box_t_wavetable');
    const full = emitGraphC(getInstrumentTemplate('fm1box.fmBell')!.build('bell'), { library: 'full' });
    for (const k of builtinKernels()) expect(full.files['fm1box_dsp.h'], k.def.id).toContain(`fm1box_k_${k.def.id.replace('.', '_')}_t;`);
    expect(full.files['fm1box_dsp.c']!.length).toBeGreaterThan(dsp.length * 3);
  });

  it('handles voice modes, drum triggers, samples and custom kernels', () => {
    const bass = emitGraphC(getInstrumentTemplate('fm1box.subBass')!.build('b')).files['fm1box_graph.c']!;
    expect(bass).toContain('fm1box_stack_remove(note);');          // mono/legato note stack
    expect(bass).toContain('!(had && fm1box_v_gate[0])');          // legato: no re-trigger while a note is held
    const drums = emitGraphC(getInstrumentTemplate('fm1box.drumKit')!.build('d')).files;
    expect(drums['fm1box_graph.h']).toContain('#define FM1BOX_VOICES 0');
    expect(drums['fm1box_graph.c']).toMatch(/if \(note == 36\) \{ g\.n\d+\.trigS = vel;/);
    const sampler = emitGraphC(getInstrumentTemplate('fm1box.sampler')!.build('s'), { sampleData: { 0: { data: [0, 0.5, -0.5, 1], rate: 32000 } } }).files['fm1box_graph.c']!;
    expect(sampler).toContain('static const int16_t fm1box_sample_0[4] = {\n  0, 16384, -16384, 32767\n};');
    expect(sampler).toContain('{ fm1box_sample_0, 4, 32000.0f }');
    const custom = emitGraphC(customGraph(), { customKernels: { 'custom.wobble': WOBBLE } });
    expect(custom.ok).toBe(true);
    expect(custom.stats!.customKernels).toEqual(['custom.wobble']);
    expect(custom.files['fm1box_dsp.c']).toContain('void fm1box_k_custom_wobble(fm1box_k_custom_wobble_t *s, float *c, float *const *a, int32_t n)');
  });

  it('returns findings and no files for a graph that does not compile', () => {
    const g = getInstrumentTemplate('fm1box.fmBell')!.build('bell');
    g.edges = g.edges.filter((e) => e.to.node !== 'out');
    const r = emitGraphC(g);
    expect(r).toMatchObject({ ok: false, files: {}, stats: null });
    expect(r.findings.some((f) => f.code === 'output_unconnected')).toBe(true);
  });

  it('prints float literals that read back as exactly the same float32', () => {
    const values = [0, 1, -1, 0.1, 1 / 3, 1e-7, 3.4028234663852886e38, 1.401298464324817e-45, 440, 0.0833333358168602, -2000000000, 16777217, 1.1920929e-7];
    for (let i = 0; i < 2000; i++) values.push(Math.fround((Math.sin(i * 12.9898) * 43758.5453) % 1000) * 10 ** ((i % 21) - 10));
    for (const v of values) {
      const lit = cFloat(v);
      expect(lit).toMatch(/^\(?-?\d[\d.e+-]*f\)?$/);
      expect(lit).toMatch(/[.e]/);
      expect(Math.fround(Number(lit.replace(/[()f]/g, ''))), lit).toBe(Math.fround(v));
    }
    expect(() => cFloat(Infinity)).toThrow();
  });
});

// ---------------------------------------------------------------------------------------------
// Part 2: compile and compare, when a C compiler exists
// ---------------------------------------------------------------------------------------------

interface Compiler {
  name: string;
  version: string;
  /** Build `sources` into `exe` in each directory; one result per directory. */
  build(dirs: string[], sources: string[], exe: string): { ok: boolean; log: string }[];
}

function run(cmd: string, args: string[], cwd?: string): { ok: boolean; out: string } {
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8', timeout: 120000, windowsHide: true });
  return { ok: r.status === 0 && !r.error, out: `${r.stdout ?? ''}${r.stderr ?? ''}${r.error ? String(r.error) : ''}` };
}

/** Look for zig, clang, gcc and cl on PATH, then for an MSVC installation via vswhere. */
function probeCompiler(): { compiler: Compiler | null; probed: string[] } {
  const probed: string[] = [];
  const unix = (name: string, cmd: string, pre: string[]): Compiler | null => {
    probed.push(name);
    const v = run(cmd, [...pre, '--version']);
    if (!v.ok) return null;
    return {
      name, version: v.out.split('\n')[0]!.trim(),
      build: (dirs, sources, exe) => dirs.map((dir) => {
        const r = run(cmd, [...pre, '-std=c99', '-O2', '-ffp-contract=off', '-fno-fast-math', '-o', exe, ...sources, '-lm'], dir);
        return { ok: r.ok, log: r.out };
      }),
    };
  };
  const found = unix('zig cc', 'zig', ['cc']) ?? unix('clang', 'clang', []) ?? unix('gcc', 'gcc', []);
  if (found) return { compiler: found, probed };
  if (process.platform === 'win32') {
    // one batch file for all directories: setting up the MSVC environment (vcvars) takes seconds, so do it once
    const msvc = (label: string, setup: string): Compiler => ({
      name: label, version: 'cl',
      build: (dirs, sources, exe) => {
        const bat = join(dirs[0]!, '..', 'build_all.bat');
        const lines = ['@echo off', setup, ...dirs.flatMap((d) => [`pushd "${d}"`, `cl /nologo /O2 /fp:precise /W3 /Fe:${exe} ${sources.join(' ')} > build.log 2>&1`, 'echo %errorlevel% > build.status', 'popd'])];
        writeFileSync(bat, lines.filter(Boolean).join('\r\n') + '\r\n');
        const r = spawnSync('cmd.exe', ['/d', '/c', bat], { encoding: 'utf8', timeout: 600000, windowsHide: true });
        return dirs.map((d) => {
          const status = existsSync(join(d, 'build.status')) ? readFileSync(join(d, 'build.status'), 'utf8').trim() : `batch failed: ${r.stdout ?? ''}${r.stderr ?? ''}`;
          const log = existsSync(join(d, 'build.log')) ? readFileSync(join(d, 'build.log'), 'utf8') : '';
          return { ok: status === '0', log: `${log}${status === '0' ? '' : ` [status ${status}]`}` };
        });
      },
    });
    probed.push('cl');
    if (run('cl', []).out.includes('Microsoft')) return { compiler: msvc('MSVC cl (PATH)', ''), probed };
    probed.push('MSVC via vswhere');
    const vswhere = join(process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', 'Microsoft Visual Studio', 'Installer', 'vswhere.exe');
    if (existsSync(vswhere)) {
      const r = run(vswhere, ['-latest', '-products', '*', '-requires', 'Microsoft.VisualStudio.Component.VC.Tools.x86.x64', '-property', 'installationPath']);
      const vcvars = join(r.out.trim().split(/\r?\n/)[0] ?? '', 'VC', 'Auxiliary', 'Build', 'vcvars64.bat');
      if (r.ok && existsSync(vcvars)) return { compiler: msvc('MSVC cl (vswhere, x64)', `call "${vcvars}" >nul 2>&1`), probed };
    }
  }
  return { compiler: null, probed };
}

interface BlockEvent { block: number; type: 0 | 1 | 2 | 3 | 4; a: number; b: number; f: number }

/** Quantise a script to 128-frame blocks so host and C apply every event at the same instant. */
function toBlockEvents(script: MidiScript, extra: MidiEvent[] = []): BlockEvent[] {
  return [...script.events, ...extra].map((e, i) => {
    const block = Math.round((e.t * SR) / 128);
    switch (e.type) {
      case 'noteOn': return { block, type: 0 as const, a: e.note, b: e.velocity ?? 100, f: 0, i };
      case 'noteOff': return { block, type: 1 as const, a: e.note, b: 0, f: 0, i };
      case 'cc': return { block, type: 2 as const, a: e.controller, b: e.value, f: 0, i };
      case 'bend': return { block, type: 3 as const, a: 0, b: 0, f: Math.fround(e.value), i };
      default: throw new Error(`event ${e.type} is not used in the C comparison`);
    }
  }).sort((x, y) => x.block - y.block || x.i - y.i);
}

function harnessC(events: BlockEvent[], blocks: number): string {
  return `#define _CRT_SECURE_NO_WARNINGS
#include <stdio.h>
#include <stdint.h>
#include "fm1box_graph.h"
typedef struct { int block, type, a, b; float f; } ev_t;
static const ev_t evs[] = {
${events.map((e) => `  { ${e.block}, ${e.type}, ${e.a}, ${e.b}, ${cFloat(e.f)} }`).join(',\n') || '  { 1000000, 0, 0, 0, 0.0f }'}
};
int main(int argc, char **argv) {
  static int32_t out[256];
  int b, e = 0, n = (int)(sizeof(evs) / sizeof(evs[0]));
  FILE *fp;
  if (argc < 2) return 3;
  fp = fopen(argv[1], "wb");
  if (!fp) return 4;
  fm1box_graph_init();
  if (fm1box_engine_render(out, 64) != -1 || fm1box_engine_render(0, 128) != -1) return 5; /* contract check */
  for (b = 0; b < ${blocks}; b++) {
    while (e < n && evs[e].block <= b) {
      switch (evs[e].type) {
        case 0: fm1box_note_on(evs[e].a, evs[e].b); break;
        case 1: fm1box_note_off(evs[e].a); break;
        case 2: fm1box_cc(evs[e].a, evs[e].b); break;
        case 3: fm1box_pitch_bend(evs[e].f); break;
        default: break;
      }
      e++;
    }
    if (fm1box_engine_render(out, 128) != 0) return 2;
    fwrite(out, sizeof(int32_t), 256, fp);
  }
  fclose(fp);
  return 0;
}
`;
}

function hostQ23(graph: DspGraph, events: BlockEvent[], blocks: number, opts: { customKernels?: Record<string, unknown>; sample?: Float32Array }): Int32Array {
  const plan = compileGraph(graph, { customKernels: opts.customKernels }).plan!;
  const p = new GraphProcessor(plan);
  if (opts.sample) p.setSample(0, opts.sample, 32000);
  const left = new Float32Array(blocks * 128), right = new Float32Array(blocks * 128);
  const l = new Float32Array(128), r = new Float32Array(128);
  let e = 0;
  for (let b = 0; b < blocks; b++) {
    for (; e < events.length && events[e]!.block <= b; e++) {
      const ev = events[e]!;
      if (ev.type === 0) p.noteOn(ev.a, ev.b);
      else if (ev.type === 1) p.noteOff(ev.a);
      else if (ev.type === 2) p.cc(ev.a, ev.b);
      else if (ev.type === 3) p.pitchBend(ev.f);
    }
    p.process(l, r, 128);
    left.set(l, b * 128); right.set(r, b * 128);
  }
  return toQ23Interleaved({ left, right, sampleRate: SR });
}

const { compiler, probed } = probeCompiler();
const skipReason = compiler ? '' : ` — SKIPPED: no C compiler found (probed ${probed.join(', ')}); host/C equivalence is UNVERIFIED on this machine`;

describe('emitGraphC: compiled C against the host VM', () => {
  const sample = Float32Array.from({ length: 12000 }, (_, i) => 0.8 * Math.sin(i * 0.071) * Math.exp(-i / 5000));
  const expressive: MidiEvent[] = [
    { t: 0.2, type: 'cc', controller: 74, value: 100 }, { t: 0.35, type: 'bend', value: 0.5 }, { t: 0.6, type: 'cc', controller: 74, value: 20 },
    { t: 0.7, type: 'bend', value: -0.25 }, { t: 0.9, type: 'cc', controller: 64, value: 127 }, { t: 1.4, type: 'cc', controller: 64, value: 0 },
    { t: 0.5, type: 'cc', controller: 1, value: 90 },
  ];
  const cases: { name: string; graph: DspGraph; script: MidiScript; customKernels?: Record<string, unknown> }[] = [
    ...['fm1box.fmBell', 'fm1box.fmKeys', 'fm1box.subBass', 'fm1box.pluck', 'fm1box.wavePad', 'fm1box.sampler', 'fm1box.grainTexture'].map((id) => {
      const t = getInstrumentTemplate(id)!;
      return { name: id, graph: t.build('g'), script: { duration: Math.min(t.demo.duration, 2.5), events: [...t.demo.events, ...expressive] } };
    }),
    { name: 'fm1box.drumKit (pattern)', graph: getInstrumentTemplate('fm1box.drumKit')!.build('g'), script: { ...DRUM_PATTERN, duration: 2 } },
    {
      name: 'kitchen sink (feedback, clock, all remaining kernels)', graph: kitchenSink(),
      script: { duration: 2, events: [{ t: 0, type: 'noteOn', note: 57, velocity: 100 }, { t: 0.3, type: 'noteOn', note: 64, velocity: 80 }, { t: 0.8, type: 'noteOff', note: 57 }, { t: 1.0, type: 'noteOn', note: 72, velocity: 127 }, { t: 1.5, type: 'noteOff', note: 64 }, ...expressive] },
    },
    {
      name: 'custom kernel (interpreter vs C)', graph: customGraph(), customKernels: { 'custom.wobble': WOBBLE },
      script: { duration: 1, events: [{ t: 0, type: 'noteOn', note: 45, velocity: 100 }, { t: 0.4, type: 'noteOn', note: 52, velocity: 100 }, { t: 0.6, type: 'noteOff', note: 45 }] },
    },
  ];

  it('the comparison graphs cover every built-in kernel', () => {
    const used = new Set(cases.flatMap((c) => c.graph.nodes.map((n) => n.type)));
    expect(builtinKernels().map((k) => k.def.id).filter((id) => !used.has(id))).toEqual([]);
  });

  it.skipIf(!compiler)(`compiles with the local C compiler and matches the host sample for sample${skipReason}`, () => {
    const cc = compiler!;
    const dir = mkdtempSync(join(tmpdir(), 'fm1box-c-'));
    const report: { name: string; frames: number; identical: boolean; maxDiffLsb: number; differingSamples: number; peakLsb: number }[] = [];
    const exe = process.platform === 'win32' ? 'run.exe' : 'run';
    try {
      const jobs = cases.map((c, index) => {
        const sub = join(dir, `case${index}`);
        mkdirSync(sub);
        const emitted = emitGraphC(c.graph, { customKernels: c.customKernels, sampleData: { 0: { data: sample, rate: 32000 } } });
        expect(emitted.ok, c.name).toBe(true);
        for (const [name, text] of Object.entries(emitted.files)) writeFileSync(join(sub, name), text);
        const events = toBlockEvents(c.script);
        const blocks = Math.round((c.script.duration * SR) / 128);
        writeFileSync(join(sub, 'main.c'), harnessC(events, blocks));
        return { c, sub, events, blocks };
      });
      const builds = cc.build(jobs.map((j) => j.sub), ['main.c', 'fm1box_graph.c', 'fm1box_dsp.c'], exe);
      jobs.forEach(({ c, sub, events, blocks }, index) => {
        const built = builds[index]!;
        expect(built.ok, `${c.name}: ${cc.name} failed: ${built.log.slice(0, 3000)}`).toBe(true);
        expect(built.log, `${c.name}: compiler warnings`).not.toMatch(/warning/i);
        const ran = run(join(sub, exe), ['out.bin'], sub);
        expect(ran.ok, `${c.name}: harness exited with an error ${ran.out}`).toBe(true);
        const bytes = readFileSync(join(sub, 'out.bin'));
        const native = new Int32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4);
        const host = hostQ23(c.graph, events, blocks, { customKernels: c.customKernels, sample });
        expect(native.length, c.name).toBe(host.length);
        let maxDiff = 0, differing = 0, peak = 0;
        for (let i = 0; i < host.length; i++) {
          const d = Math.abs(host[i]! - native[i]!);
          if (d > 0) differing++;
          if (d > maxDiff) maxDiff = d;
          if (Math.abs(host[i]!) > peak) peak = Math.abs(host[i]!);
        }
        report.push({ name: c.name, frames: blocks * 128, identical: differing === 0, maxDiffLsb: maxDiff, differingSamples: differing, peakLsb: peak });
        expect(peak, `${c.name} rendered silence`).toBeGreaterThan(8388608 * 0.01);
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    mkdirSync(dirname(RESULTS), { recursive: true });
    writeFileSync(RESULTS, JSON.stringify({
      test: 'emitGraphC output compiled natively and compared with GraphProcessor (signed Q23, 128-frame blocks)',
      measuredAt: new Date().toISOString(),
      compiler: cc.name, compilerVersion: cc.version, platform: `${process.platform} ${process.arch}`,
      scope: 'Host CPU only. This does NOT verify the pi32v2 target build (vendor clang 4.0.1) or behaviour on an FM-1.',
      allIdentical: report.every((r) => r.identical),
      cases: report,
    }, null, 2) + '\n');
    console.log(`C equivalence (${cc.name}): ${report.map((r) => `${r.name}: ${r.identical ? 'identical' : `max ${r.maxDiffLsb} LSB in ${r.differingSamples} samples`}`).join('; ')}`);
    for (const r of report) expect(r.maxDiffLsb, `${r.name}: host and C differ`).toBe(0);
  }, 600000);
});

describe('emitProjectGraphC', () => {
  it('emits { path, content } files for a project graph, with the short entry points a firmware template calls', async () => {
    const { createEmptyProject, ProjectStore, cmd: projectCmd } = await import('@fm1box/project-model');
    const { emitProjectGraphC } = await import('./emit-c');
    const store = new ProjectStore(createEmptyProject('C', 'c', new Date(0)));
    store.apply(projectCmd.addGraph(getInstrumentTemplate('fm1box.pluck')!.build('g1')));
    const r = emitProjectGraphC(store.project, 'g1');
    expect(r.ok).toBe(true);
    expect(r.files.map((f) => f.path)).toEqual(['build/gen/fm1box_dsp.h', 'build/gen/fm1box_dsp.c', 'build/gen/fm1box_graph.h', 'build/gen/fm1box_graph.c']);
    const header = r.files[2]!.content, source = r.files[3]!.content;
    expect(header).toContain('void fm1box_dsp_render(int32_t *out, uint32_t frames);');
    expect(header).toContain('void fm1box_dsp_note(uint8_t note, uint8_t velocity);');
    expect(source).toContain('void fm1box_dsp_render(int32_t *out, uint32_t frames) { (void)fm1box_engine_render(out, (unsigned)frames); }');
    expect(r.stats!.resources!.limits.ramBytes).toBe(523596); // the project's hardware profile was used
    expect(emitProjectGraphC(store.project, 'nope')).toMatchObject({ ok: false, files: [], stats: null });
    expect(emitProjectGraphC(store.project, 'g1', { dir: 'out/' }).files[0]!.path).toBe('out/fm1box_dsp.h');
  });
});

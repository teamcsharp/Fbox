/**
 * C <-> TypeScript pixel equivalence of the native band renderer (native/fm1box_gfx.c), on a HOST compiler.
 *
 * Emits real screens with emitScreenC (every widget type, the bench, and 2D meshes with filled triangles),
 * compiles them with fm1box_gfx.c and a small harness, renders each screen band by band for several slot
 * vectors (all 0, all 1, half, pseudo-random), and compares a hash of every pixel row with the TypeScript
 * rasterizer (resolveTemplate + renderToBuffer) for the same slot values.
 *
 * Needs a C compiler (gcc, clang or cc on PATH, MSVC Build Tools on Windows; override with FM1BOX_CC).
 * Without one the suite is SKIPPED with that reason in its name. A pass proves equivalence for these
 * vectors on the host toolchain only; it says nothing about the device toolchain or its timing.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Project } from '@fm1box/project-model';
import { compileTemplate, resolveArrays, resolveTemplate } from './compile';
import { emitScreenC } from './emitc';
import { mesh2dPropsFromPayload, sampleInstrumentMesh, type Mesh2dPayload } from './mesh2d';
import { renderToBuffer } from './raster';
import { addScreen, allTypesScreen, benchWidgets, emptyProject, fixtureAssets } from './test-fixtures';
import { createWidget } from './widgets';

type Compiler = { kind: 'msvc'; vcvars: string; label: string } | { kind: 'cc'; cmd: string; label: string };

/**
 * Find a host C compiler: FM1BOX_CC, else gcc/clang/cc on PATH, else (Windows) MSVC Build Tools/Visual Studio
 * 2022 or 2019 via vcvars64.bat.
 * @returns The compiler to use, or null when none is installed (the suite is then skipped).
 */
function findCompiler(): Compiler | null {
  const override = process.env.FM1BOX_CC;
  for (const cmd of override ? [override] : ['gcc', 'clang', 'cc']) {
    const r = spawnSync(cmd, ['--version'], { encoding: 'utf8' });
    if (!r.error && r.status === 0) return { kind: 'cc', cmd, label: `${cmd} (${(r.stdout || '').split('\n')[0]!.trim().slice(0, 60)})` };
  }
  if (process.platform === 'win32') {
    const roots = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles].filter((x): x is string => !!x);
    for (const root of roots) for (const year of ['2022', '2019']) for (const edition of ['BuildTools', 'Community', 'Professional', 'Enterprise']) {
      const vcvars = join(root, 'Microsoft Visual Studio', year, edition, 'VC', 'Auxiliary', 'Build', 'vcvars64.bat');
      if (existsSync(vcvars)) return { kind: 'msvc', vcvars, label: `MSVC ${year} ${edition}` };
    }
  }
  return null;
}

/**
 * FNV-1a over 16-bit pixel words, the same arithmetic as the C harness (uint32 wrap-around).
 * @param px Pixel buffer (RGB565).
 * @param from First index (inclusive).
 * @param to Last index (exclusive).
 * @returns The 32-bit hash as an unsigned number.
 */
function fnvWords(px: Uint16Array, from: number, to: number): number {
  let h = 0x811c9dc5;
  for (let i = from; i < to; i++) { h ^= px[i]!; h = Math.imul(h, 16777619) >>> 0; }
  return h >>> 0;
}

/**
 * Deterministic pseudo-random generator (LCG) for slot vectors.
 * @param seed Starting state.
 * @returns A function giving integers in [0, 2^31).
 */
function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return s & 0x7fffffff; };
}

/** A mesh whose filled triangles share edges, overlap the widget border and use several colours. */
function triangleMesh(): Mesh2dPayload {
  return {
    kind: 'fbox/mesh2d', version: 1, name: 'tris', viewW: 100, viewH: 100,
    vertices: [[0, 0], [100, 0], [100, 100], [0, 100], [50, 50], [50, -10], [110, 50]],
    edges: [[0, 1], [1, 2], [2, 3], [3, 0], [0, 2]],
    tris: [[0, 1, 4], [1, 2, 4], [2, 3, 4], [3, 0, 4], [5, 1, 6]],
    triColor: ['#ff0000', '#00ff00', '#0000ff', '', '#ffff00'],
    groups: [{ name: 'hub', color: '#ffffff', pivot: [50, 50] }],
    vertexGroup: [-1, -1, -1, -1, 0, -1, -1],
    channels: [{ group: 0, kind: 'offsetX', amount: 20 }, { group: 0, kind: 'rotate', amount: 45 }],
  } as unknown as Mesh2dPayload;
}

/** Project with every widget type, the bench and a 2D-mesh screen (sample instrument + triangle mesh). */
function project(): Project {
  const p = emptyProject();
  allTypesScreen(p);
  addScreen(p, 'bench', benchWidgets());
  const drum = createWidget('mesh2d', { id: 'drum', x: 10, y: 10, w: 140, h: 140, props: mesh2dPropsFromPayload(sampleInstrumentMesh()) });
  const tris = createWidget('mesh2d', { id: 'tris', x: 130, y: 120, w: 100, h: 100, props: mesh2dPropsFromPayload(triangleMesh()) });
  for (const [w, n] of [[drum, 3], [tris, 2]] as const) {
    w.bindings = {};
    for (let i = 1; i <= n; i++) w.bindings[`a${i}`] = { source: 'param', ref: `g1.p${i}` };
  }
  addScreen(p, 'mesh', [drum, tris]);
  return p;
}

const HARNESS_C = `#include <stdio.h>
#include <stdint.h>
#include "fm1box_gfx.h"
#include "fm1box_screens.h"
#include "harness_data.h"

static uint16_t frame[240 * 240];

int main(void) {
  int c, y, r, x;
  for (c = 0; c < CASE_COUNT; c++) {
    const fm1box_screen_t *s = fm1box_screens[CASE_SCREEN[c]];
    fm1box_gfx_state_t st;
    int32_t rows = BAND_ROWS;
    st.slots = CASE_SLOTS[c];
    st.arrays = 0;
    for (x = 0; x < s->width * s->height; x++) frame[x] = 0;
    for (y = 0; y < s->height; y += rows) {
      int32_t n = (y + rows > s->height) ? s->height - y : rows;
      fm1box_gfx_render_band(s, &st, y, n, frame + y * s->width);
    }
    for (r = 0; r < s->height; r++) {
      uint32_t h = 0x811c9dc5u;
      for (x = 0; x < s->width; x++) { h ^= frame[r * s->width + x]; h *= 16777619u; }
      printf("%d %d %08x\\n", c, r, (unsigned)h);
    }
  }
  return 0;
}
`;

const compiler = findCompiler();
const suiteName = compiler
  ? `native band renderer equals the TypeScript rasterizer, pixel row by pixel row (host compiler: ${compiler.label})`
  : 'native band renderer equals the TypeScript rasterizer [SKIPPED: no C compiler found — install gcc/clang/MSVC or set FM1BOX_CC]';

describe.skipIf(!compiler)(suiteName, () => {
  const assets = fixtureAssets();
  const p = project();
  const ids = ['all', 'bench', 'mesh'];
  const emitted = emitScreenC(p, ids, { assets });
  const templates = ids.map((id) => compileTemplate(p, id, { assets }));
  const cases: { screen: number; slots: Int32Array; label: string }[] = [];
  templates.forEach((t, screen) => {
    const n = t.slots.length;
    const rnd = lcg(1000 + screen);
    cases.push({ screen, label: `${ids[screen]} all 0`, slots: new Int32Array(n) });
    cases.push({ screen, label: `${ids[screen]} all 1`, slots: new Int32Array(n).fill(65536) });
    cases.push({ screen, label: `${ids[screen]} half`, slots: new Int32Array(n).fill(32768) });
    for (let k = 0; k < 3; k++) cases.push({ screen, label: `${ids[screen]} random ${k}`, slots: Int32Array.from({ length: n }, () => rnd() % 65537) });
  });
  let dir = '';
  let buildLog = '';
  let lines: string[] = [];

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'fm1box-gfx-'));
    const native = (name: string): string => readFileSync(fileURLToPath(new URL(`../native/${name}`, import.meta.url)), 'utf8');
    writeFileSync(join(dir, 'fm1box_gfx.c'), native('fm1box_gfx.c'));
    writeFileSync(join(dir, 'fm1box_gfx.h'), native('fm1box_gfx.h'));
    for (const f of emitted.files) writeFileSync(join(dir, f.path), f.content);
    const maxSlots = Math.max(1, ...templates.map((t) => t.slots.length));
    writeFileSync(join(dir, 'harness_data.h'), [
      `#define CASE_COUNT ${cases.length}`,
      `#define BAND_ROWS ${emitted.stats.bandRows}`,
      `static const int CASE_SCREEN[${cases.length}] = { ${cases.map((c) => c.screen).join(', ')} };`,
      `static const int32_t CASE_SLOTS[${cases.length}][${maxSlots}] = {`,
      ...cases.map((c) => `  { ${c.slots.length ? Array.from(c.slots).join(', ') : '0'} },`),
      '};', '',
    ].join('\n'));
    writeFileSync(join(dir, 'harness.c'), HARNESS_C);
    const sources = ['harness.c', 'fm1box_gfx.c', ...emitted.files.filter((f) => f.path.endsWith('.c')).map((f) => f.path)];
    const exe = join(dir, process.platform === 'win32' ? 'harness.exe' : 'harness');
    let build;
    if (compiler!.kind === 'msvc') {
      writeFileSync(join(dir, 'build.bat'), `@echo off\r\ncall "${compiler!.vcvars}" >nul 2>nul\r\ncl /nologo /W3 /O1 /TC /Fe:harness.exe ${sources.join(' ')}\r\n`);
      build = spawnSync('cmd.exe', ['/d', '/c', join(dir, 'build.bat')], { cwd: dir, encoding: 'utf8' });
    } else {
      build = spawnSync(compiler!.cmd, ['-std=c99', '-O1', '-Wall', '-Wextra', '-o', exe, ...sources], { cwd: dir, encoding: 'utf8' });
    }
    buildLog = `${build.stdout ?? ''}\n${build.stderr ?? ''}`;
    if (build.error || build.status !== 0 || !existsSync(exe)) throw new Error(`C build failed (status ${build.status}):\n${buildLog}`);
    const run = spawnSync(exe, [], { cwd: dir, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    if (run.error || run.status !== 0) throw new Error(`harness failed (status ${run.status}): ${run.error?.message ?? run.stderr}`);
    lines = run.stdout.split(/\r?\n/).filter((l) => l !== '');
  }, 180000);

  afterAll(() => { if (dir) rmSync(dir, { recursive: true, force: true }); });

  it('compiles the renderer and the emitted screens without warnings', () => {
    expect(buildLog.split(/\r?\n/).filter((l) => /warning/i.test(l))).toEqual([]);
  });

  it('every row of every case matches the TypeScript rasterizer (all widget types, bench, 2D meshes with triangles)', () => {
    const mismatches: string[] = [];
    cases.forEach((c, ci) => {
      const t = templates[c.screen]!;
      const px = renderToBuffer(resolveTemplate(t, c.slots, resolveArrays(t, {})));
      for (let r = 0; r < t.height; r++) {
        const want = fnvWords(px, r * t.width, (r + 1) * t.width).toString(16).padStart(8, '0');
        const got = lines.find((l) => l.startsWith(`${ci} ${r} `))?.split(' ')[2];
        if (got !== want) mismatches.push(`${c.label} row ${r}: C ${got} TS ${want}`);
      }
    });
    expect(mismatches.slice(0, 20)).toEqual([]);
    expect(lines).toHaveLength(cases.reduce((n, c) => n + templates[c.screen]!.height, 0));
  });

  it('the mesh cases really animate (different slot values give different pixels)', () => {
    const meshCases = cases.map((c, i) => ({ c, i })).filter(({ c }) => ids[c.screen] === 'mesh');
    const frames = new Set(meshCases.map(({ i }) => lines.filter((l) => l.startsWith(`${i} `)).map((l) => l.split(' ')[2]).join()));
    expect(frames.size).toBeGreaterThanOrEqual(4);
  });
});

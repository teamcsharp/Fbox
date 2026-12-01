/**
 * C <-> TypeScript equivalence of the flow runtime, on a HOST compiler.
 *
 * Builds native/fm1box_flow.c + the tables generated for a fixture project + a small harness, runs it,
 * and compares every printed line with what the TypeScript reference computes: easing, time conversion,
 * interpolation, blending, guard bytecode, motion sampling, the state machine driven by a pseudo-random
 * event script under all three transition policies, and band-composited frames.
 *
 * This needs a C compiler (MSVC, gcc or clang; override with FM1BOX_CC). Without one the suite is
 * SKIPPED with that reason in its name. A pass proves equivalence for these vectors on the host
 * toolchain only — it says nothing about the target (pi32v2) toolchain or timing on the device.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { displayGeometry, getHardwareProfile, type Project } from '@fm1box/project-model';
import { motionEnvFor } from './cost';
import { easeQ15, EASING_IDS, lerpQ15, timeToQ15 } from './easing';
import { BUTTON_EVENT_IDS, buildFlowTables, emitFlowC, ENCODER_EVENT_IDS, NONE16, type FlowTables } from './emit';
import { createFlowRuntime, type FlowEvent, type FlowScriptItem } from './flow';
import { runGuardBytecode } from './guard';
import {
  blend565, isLayerTarget, MOTION_PROPERTIES, motionDuration, motionToTracks, opacityToA5, renderTransitionFrame, sampleTrack, sampleTracks,
  testPatternFrame, type SpriteSheet,
} from './motion';
import { lcg, richProject } from './test-helpers';

// ---- compiler discovery ---------------------------------------------------------------------------
type Compiler = { kind: 'msvc'; vcvars: string; label: string } | { kind: 'cc'; cmd: string; label: string };

function findCompiler(): Compiler | null {
  const override = process.env.FM1BOX_CC;
  for (const cmd of override ? [override] : ['gcc', 'clang', 'cc']) {
    const r = spawnSync(cmd, ['--version'], { encoding: 'utf8' });
    if (!r.error && r.status === 0) return { kind: 'cc', cmd, label: `${cmd} (${(r.stdout || '').split('\n')[0]!.trim().slice(0, 60)})` };
  }
  if (process.platform === 'win32') {
    const roots = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles].filter((x): x is string => !!x);
    for (const root of roots) {
      for (const year of ['2022', '2019']) {
        for (const edition of ['BuildTools', 'Community', 'Professional', 'Enterprise']) {
          const vcvars = join(root, 'Microsoft Visual Studio', year, edition, 'VC', 'Auxiliary', 'Build', 'vcvars64.bat');
          if (existsSync(vcvars)) return { kind: 'msvc', vcvars, label: `MSVC ${year} ${edition}` };
        }
      }
    }
  }
  return null;
}

const compiler = findCompiler();
const suiteName = compiler
  ? `C runtime equals the TypeScript reference (host compiler: ${compiler.label})`
  : 'C runtime equals the TypeScript reference [SKIPPED: no C compiler found — install gcc/clang/MSVC or set FM1BOX_CC]';

// ---- shared deterministic vectors -------------------------------------------------------------------
const FNV_INIT = 0x811c9dc5;
const fnv16 = (h: number, v: number): number => {
  h = Math.imul(h ^ (v & 0xff), 0x01000193);
  return Math.imul(h ^ ((v >> 8) & 0xff), 0x01000193);
};
const hex = (h: number): string => (h >>> 0).toString(16).padStart(8, '0');
const hashPixels = (px: Uint16Array): number => { let h = FNV_INIT; for (let i = 0; i < px.length; i++) h = fnv16(h, px[i]!); return h; };

const LERP_VALUES = [-32768, -240, -1, 0, 1, 5, 240, 32767];
const GUARD_PICK = [0, 1, -1, 2, 127, 128, -128, -129, 255, 65535, 2147483647, -2147483648, -200000, -3, 7];
const SPRITE_KEY = 0xf81f;
const BACKGROUND = 0x0841;
const spritePx = (f: number, x: number, y: number): number => ((x + y + f) % 5 === 0 ? SPRITE_KEY : (x * 1237 + y * 4099 + f * 9973) & 0xffff);

/** Pseudo-random event script over the controls and variables the fixture flow reacts to. */
function makeScript(tables: FlowTables, steps: number): FlowScriptItem[] {
  const rnd = lcg(7);
  const pick = <T>(list: readonly T[]): T => list[rnd() % list.length]!;
  const buttons = ['button.HOME', 'button.EDIT', 'button.SAVE', 'button.PLAY', 'button.REC'];
  const out: FlowScriptItem[] = [{ type: 'boot' }];
  while (out.length < steps) {
    const roll = rnd() % 100;
    if (roll < 30) out.push({ type: 'tick', ms: pick([1, 7, 16, 33, 60, 100, 150, 250, 400, 600, 5000]) });
    else if (roll < 52) out.push({ type: 'button', control: pick(buttons), action: 'press' });
    else if (roll < 68) out.push({ type: 'button', control: pick(buttons), action: 'release' });
    else if (roll < 72) out.push({ type: 'button', control: 'button.SAVE', action: pick(['long', 'double'] as const) });
    else if (roll < 79) out.push({ type: 'encoder', control: pick(['encoder.0', 'encoder.6']), action: pick(['cw', 'ccw'] as const), steps: 1 + (rnd() % 3) });
    else if (roll < 84) out.push({ type: 'midi', kind: 'note', note: rnd() % 128, on: rnd() % 2 === 0, velocity: rnd() % 128 });
    else if (roll < 88) out.push({ type: 'midi', kind: 'cc', controller: pick([74, 1]), value: rnd() % 128 });
    else if (roll < 90) out.push({ type: 'midi', kind: 'program', program: rnd() % 8 });
    else if (roll < 97) out.push({ type: 'state', name: pick(['mode', 'mode', 'shift', 'ui.page']), value: pick([0, 1, 1, 7, -200000]) });
    else if (roll < 99) out.push({ type: 'timer', ms: pick([5000, 90000]) });
    else out.push({ type: 'boot' });
  }
  // sanity: everything referenced exists in the tables
  for (const e of out) {
    if ((e.type === 'button' || e.type === 'encoder') && !tables.controls.includes(e.control)) throw new Error(`script uses unknown control ${e.control}`);
    if (e.type === 'state' && !tables.variables.some((v) => v.name === e.name)) throw new Error(`script uses unknown variable ${e.name}`);
  }
  return out;
}

function encodeEvent(item: FlowScriptItem, tables: FlowTables): number[] {
  if (item.type === 'tick') return [1, 0, 0, 0, item.ms];
  const e: FlowEvent = item;
  switch (e.type) {
    case 'button': return [0, 0, (BUTTON_EVENT_IDS as readonly string[]).indexOf(e.action), tables.controls.indexOf(e.control), 0];
    case 'encoder': return [0, 1, (ENCODER_EVENT_IDS as readonly string[]).indexOf(e.action), tables.controls.indexOf(e.control), e.steps ?? 1];
    case 'midi':
      if (e.kind === 'note') return [0, 2, e.on === false ? 1 : 0, e.note, e.on === false ? 0 : e.velocity ?? 127];
      if (e.kind === 'cc') return [0, 2, 2, e.controller, e.value];
      return [0, 2, 3, e.program, e.program];
    case 'timer': return [0, 3, 0, 0, e.ms];
    case 'state': return [0, 4, 0, tables.variables.findIndex((v) => v.name === e.name), e.value];
    case 'boot': return [0, 5, 0, 0, 0];
  }
}

/** Everything the harness prints, computed by the TypeScript reference. */
function expectedLines(project: Project, tables: FlowTables, script: FlowScriptItem[], sheet: SpriteSheet): string[] {
  const lines: string[] = [];
  const { width: W, height: H } = tables.display;
  EASING_IDS.forEach((easing, id) => {
    let h = FNV_INIT;
    for (let u = 0; u <= 32768; u++) h = fnv16(h, easeQ15(easing, u));
    lines.push(`ease ${id} ${hex(h)}`);
  });
  {
    const rnd = lcg(1);
    let h = FNV_INIT;
    for (let i = 0; i < 3000; i++) { const d = 1 + (rnd() % 60000); const e = rnd() % (d + 6); h = fnv16(h, timeToQ15(e, d)); }
    lines.push(`time ${hex(h)}`);
  }
  {
    let h = FNV_INIT;
    for (const a of LERP_VALUES) for (const b of LERP_VALUES) {
      for (let e = 0; e <= 32768; e += 97) h = fnv16(h, lerpQ15(a, b, e) & 0xffff);
      h = fnv16(h, lerpQ15(a, b, 32768) & 0xffff);
    }
    lines.push(`lerp ${hex(h)}`);
  }
  {
    const rnd = lcg(2);
    let h = FNV_INIT;
    for (let i = 0; i < 5000; i++) { const fg = rnd() & 0xffff; const bg = rnd() & 0xffff; const a = rnd() % 33; h = fnv16(h, blend565(fg, bg, a)); }
    lines.push(`blend ${hex(h)}`);
    let ha = FNV_INIT;
    for (let o = -10; o <= 300; o++) ha = fnv16(ha, opacityToA5(o));
    lines.push(`a5 ${hex(ha)}`);
  }
  tables.edges.forEach((e, i) => {
    if (e.guard === NONE16) return;
    const rnd = lcg(3 + i);
    let h = FNV_INIT;
    for (let n = 0; n < 64; n++) {
      const vars = new Int32Array(tables.variables.length).map(() => GUARD_PICK[rnd() % GUARD_PICK.length]!);
      h = fnv16(h, runGuardBytecode(tables.guards, e.guard, vars) & 0xffff);
    }
    lines.push(`guard ${i} ${hex(h)}`);
  });
  tables.motions.forEach((m, i) => {
    const motion = project.motions[m.id]!;
    const env = motionEnvFor(project, motion, { width: W, height: H });
    const tracks = motionToTracks(motion, env);
    const duration = motionDuration(motion);
    let h = FNV_INIT;
    let hw = FNV_INIT;
    for (let t = 0; t <= duration + 10; t += 3) {
      const s = sampleTracks(tracks, t, duration, env);
      for (const layer of [s.layers.from, s.layers.to, s.layers.sprite]) for (const p of MOTION_PROPERTIES) h = fnv16(h, layer[p] & 0xffff);
      for (const tr of tracks) {
        if (isLayerTarget(tr.target)) continue;
        hw = fnv16(hw, tables.widgets.indexOf(tr.target));
        hw = fnv16(hw, MOTION_PROPERTIES.indexOf(tr.property));
        hw = fnv16(hw, sampleTrack(tr, Math.min(t, duration))! & 0xffff);
      }
    }
    lines.push(`msample ${i} ${hex(h)} ${hex(hw)}`);
  });
  const stateIndex = new Map(tables.states.map((s, i) => [s.id, i]));
  const motionIndex = new Map(tables.motions.map((m, i) => [m.id, i]));
  const patterns = tables.states.map((_s, i) => testPatternFrame(i + 1, W, H));
  const stillHash = patterns.map((p) => hex(hashPixels(p)));
  const frame = new Uint16Array(W * H);
  (['snap', 'ignore', 'queue'] as const).forEach((policy, p) => {
    const rt = createFlowRuntime(project, { duringTransition: policy });
    script.forEach((item, i) => {
      if (item.type === 'tick') rt.tick(item.ms);
      else rt.dispatch(item);
      const s = rt.getState();
      const state = s.screen === null ? 255 : stateIndex.get(s.screen)!;
      const tr = s.transition;
      const trFields = tr
        ? [1, stateIndex.get(tr.from)!, stateIndex.get(tr.to)!, tr.motionId === null ? 255 : motionIndex.get(tr.motionId)!, tr.startMs, tr.durationMs]
        : [0, 255, 255, 255, 0, 0];
      let fh = '-';
      if (tr && tr.motionId !== null) {
        renderTransitionFrame({
          from: patterns[stateIndex.get(tr.from)!]!, to: patterns[stateIndex.get(tr.to)!]!, motion: project.motions[tr.motionId]!, tMs: s.timeMs - tr.startMs,
          width: W, height: H, background: BACKGROUND, sprite: sheet, widgetTracks: 'ignore',
        }, frame);
        fh = hex(hashPixels(frame));
      } else if (state !== 255) fh = stillHash[state]!;
      const vars = tables.variables.slice(1).map((v) => s.variables[v.name]);
      lines.push(`flow ${p} ${i} ${s.timeMs} ${state} ${trFields.join(' ')} | ${vars.join(' ')} | ${fh}`);
    });
  });
  return lines;
}

const HARNESS_C = String.raw`
#include <stdio.h>
#include "fm1box_flow_tables.h"
#include "harness_data.h"

#define FNV_INIT 2166136261u
static uint32_t fnv16(uint32_t h, uint32_t v) {
  h = (h ^ (v & 0xFFu)) * 16777619u;
  h = (h ^ ((v >> 8) & 0xFFu)) * 16777619u;
  return h;
}
static uint32_t lcg_state;
static uint32_t lcg(void) { lcg_state = lcg_state * 1664525u + 1013904223u; return lcg_state; }

#define W FM1BOX_FLOW_DISPLAY_W
#define H FM1BOX_FLOW_DISPLAY_H
static uint16_t pattern_px(int seed, int x, int y) {
  int r = ((x * 31) / (W - 1) + seed * 7) & 31;
  int g = (((y * 63) / (H - 1)) ^ (seed * 21)) & 63;
  int b = ((((x >> 3) ^ (y >> 3)) & 1) * 31 + seed * 3) & 31;
  return (uint16_t)((r << 11) | (g << 5) | b);
}
static void render_rows(void *user, uint8_t state, uint16_t y, uint16_t rows, uint16_t *dst) {
  uint16_t r; int x;
  (void)user;
  for (r = 0; r < rows; r++) for (x = 0; x < W; x++) dst[(uint32_t)r * W + (uint32_t)x] = pattern_px((int)state + 1, x, (int)y + (int)r);
}
static uint16_t sprite_buf[256];
static const uint16_t *sprite_row(void *user, uint8_t sprite, uint16_t frame, uint16_t y) {
  int x;
  (void)user; (void)sprite;
  for (x = 0; x < SPRITE_W; x++) {
    sprite_buf[x] = (uint16_t)(((x + (int)y + (int)frame) % 5 == 0) ? SPRITE_KEY : ((x * 1237 + (int)y * 4099 + (int)frame * 9973) & 0xFFFF));
  }
  return sprite_buf;
}
static uint32_t widget_hash;
static void widget_cb(void *user, uint16_t widget, uint8_t prop, int16_t value) {
  (void)user;
  widget_hash = fnv16(widget_hash, widget);
  widget_hash = fnv16(widget_hash, prop);
  widget_hash = fnv16(widget_hash, (uint32_t)(uint16_t)value);
}

static uint16_t frame_buf[(uint32_t)W * H];
static uint16_t band_buf[(uint32_t)W * 16];
static uint16_t scratch_buf[(uint32_t)W * 16];
static fm1box_flow_t flow;

int main(void) {
  static const int16_t lerp_values[8] = { -32768, -240, -1, 0, 1, 5, 240, 32767 };
  static const int32_t guard_pick[15] = { 0, 1, -1, 2, 127, 128, -128, -129, 255, 65535, 2147483647, (-2147483647 - 1), -200000, -3, 7 };
  const fm1box_flow_tables_t *t = &fm1box_flow_tables;
  fm1box_compose_hooks_t hooks;
  uint32_t h, u, i;
  int a, b, p;

  for (i = 0; i < 6u; i++) {
    h = FNV_INIT;
    for (u = 0; u <= 32768u; u++) h = fnv16(h, fm1box_ease_q15((uint8_t)i, u));
    printf("ease %u %08x\n", (unsigned)i, (unsigned)h);
  }
  lcg_state = 1u; h = FNV_INIT;
  for (i = 0; i < 3000u; i++) { uint32_t d = 1u + (lcg() % 60000u); uint32_t e = lcg() % (d + 6u); h = fnv16(h, fm1box_time_q15(e, d)); }
  printf("time %08x\n", (unsigned)h);

  h = FNV_INIT;
  for (a = 0; a < 8; a++) for (b = 0; b < 8; b++) {
    for (u = 0; u <= 32768u; u += 97u) h = fnv16(h, (uint32_t)(uint16_t)fm1box_lerp_q15(lerp_values[a], lerp_values[b], (uint16_t)u));
    h = fnv16(h, (uint32_t)(uint16_t)fm1box_lerp_q15(lerp_values[a], lerp_values[b], (uint16_t)32768u));
  }
  printf("lerp %08x\n", (unsigned)h);

  lcg_state = 2u; h = FNV_INIT;
  for (i = 0; i < 5000u; i++) { uint16_t fg = (uint16_t)(lcg() & 0xFFFFu); uint16_t bg = (uint16_t)(lcg() & 0xFFFFu); uint8_t al = (uint8_t)(lcg() % 33u); h = fnv16(h, fm1box_blend565(fg, bg, al)); }
  printf("blend %08x\n", (unsigned)h);
  h = FNV_INIT;
  for (a = -10; a <= 300; a++) h = fnv16(h, fm1box_opacity_a5((int16_t)a));
  printf("a5 %08x\n", (unsigned)h);

  for (i = 0; i < t->edge_count; i++) {
    int n; uint8_t v;
    int32_t vars[FM1BOX_FLOW_MAX_VARS];
    if (t->edges[i].guard == FM1BOX_NONE16) continue;
    lcg_state = 3u + i; h = FNV_INIT;
    for (n = 0; n < 64; n++) {
      for (v = 0; v < t->var_count; v++) vars[v] = guard_pick[lcg() % 15u];
      h = fnv16(h, (uint32_t)fm1box_guard_eval(t->guards, t->guard_bytes, t->edges[i].guard, vars, t->var_count) & 0xFFFFu);
    }
    printf("guard %u %08x\n", (unsigned)i, (unsigned)h);
  }

  for (i = 0; i < t->motion_count; i++) {
    uint32_t tm; int L; unsigned pr;
    fm1box_layer_t layers[3];
    h = FNV_INIT; widget_hash = FNV_INIT;
    for (tm = 0; tm <= (uint32_t)t->motions[i].duration_ms + 10u; tm += 3u) {
      fm1box_motion_sample(t, (uint8_t)i, tm, layers, widget_cb, 0);
      for (L = 0; L < 3; L++) for (pr = 0; pr < FM1BOX_PROP_COUNT; pr++) h = fnv16(h, (uint32_t)(uint16_t)layers[L].v[pr]);
    }
    printf("msample %u %08x %08x\n", (unsigned)i, (unsigned)h, (unsigned)widget_hash);
  }

  hooks.user = 0;
  hooks.render_rows = render_rows;
  hooks.sprite_row = sprite_row;
  hooks.background = BACKGROUND;
  hooks.sprite_key = SPRITE_KEY;
  for (p = 0; p < 3; p++) {
    fm1box_flow_tables_t tp = fm1box_flow_tables;
    tp.during_transition = (uint8_t)p;
    fm1box_flow_init(&flow, &tp);
    for (i = 0; i < EV_COUNT; i++) {
      uint16_t y; uint8_t v;
      if (EVENTS[i][0] == 1) {
        fm1box_flow_tick(&flow, (uint32_t)EVENTS[i][4]);
      } else {
        fm1box_flow_event_t e;
        e.type = (uint8_t)EVENTS[i][1]; e.event = (uint8_t)EVENTS[i][2]; e.ref = (uint16_t)EVENTS[i][3]; e.value = EVENTS[i][4];
        fm1box_flow_dispatch(&flow, &e);
      }
      printf("flow %d %u %u %u ", p, (unsigned)i, (unsigned)flow.time_ms, (unsigned)flow.state);
      if (flow.tr.active) printf("1 %u %u %u %u %u", (unsigned)flow.tr.from, (unsigned)flow.tr.to, (unsigned)flow.tr.motion, (unsigned)flow.tr.start_ms, (unsigned)flow.tr.duration_ms);
      else printf("0 255 255 255 0 0");
      printf(" |");
      for (v = 1; v < tp.var_count; v++) printf(" %ld", (long)flow.vars[v]);
      printf(" | ");
      if (flow.state == FM1BOX_NONE8) { printf("-\n"); continue; }
      for (y = 0; y < H; y = (uint16_t)(y + 16u)) {
        uint32_t k;
        fm1box_flow_compose_band(&flow, y, 16u, band_buf, scratch_buf, &hooks);
        for (k = 0; k < (uint32_t)W * 16u; k++) frame_buf[(uint32_t)y * W + k] = band_buf[k];
      }
      h = FNV_INIT;
      for (u = 0; u < (uint32_t)W * H; u++) h = fnv16(h, frame_buf[u]);
      printf("%08x\n", (unsigned)h);
    }
  }
  return 0;
}
`;

describe.skipIf(!compiler)(suiteName, () => {
  const dir = mkdtempSync(join(tmpdir(), 'fm1box-flowc-'));
  let actual: string[] = [];
  let expected: string[] = [];
  let buildLog = '';
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  beforeAll(() => {
    const project = richProject();
    const profile = getHardwareProfile(project.hardwareProfileId);
    const out = emitFlowC(project, { profile });
    const tables = buildFlowTables(project, { profile });
    const { width, height } = displayGeometry(profile);
    expect(height % 16).toBe(0);
    const sp = tables.sprites[0]!;
    const sheet: SpriteSheet = { width: sp.width, height: sp.height, frames: sp.frames, pixels: new Uint16Array(sp.width * sp.height * sp.frames), transparentKey: SPRITE_KEY };
    for (let f = 0; f < sp.frames; f++) for (let y = 0; y < sp.height; y++) for (let x = 0; x < sp.width; x++) sheet.pixels[f * sp.width * sp.height + y * sp.width + x] = spritePx(f, x, y);
    const script = makeScript(tables, 260);
    expected = expectedLines(project, tables, script, sheet);
    for (const f of out.files) writeFileSync(join(dir, f.path), f.content);
    writeFileSync(join(dir, 'harness_data.h'), [
      `#define EV_COUNT ${script.length}u`,
      `#define SPRITE_W ${sp.width}`,
      `#define SPRITE_KEY ${SPRITE_KEY}`,
      `#define BACKGROUND ${BACKGROUND}`,
      `static const int32_t EVENTS[${script.length}][5] = {`,
      ...script.map((e) => `  { ${encodeEvent(e, tables).join(', ')} },`),
      '};',
      '',
    ].join('\n'));
    writeFileSync(join(dir, 'harness.c'), HARNESS_C);
    void width;
    const sources = ['harness.c', 'fm1box_flow.c', 'fm1box_flow_tables.c'];
    const exe = join(dir, process.platform === 'win32' ? 'harness.exe' : 'harness');
    let build;
    if (compiler!.kind === 'msvc') {
      writeFileSync(join(dir, 'build.bat'), `@echo off\r\ncall "${compiler!.vcvars}" >nul 2>nul\r\ncl /nologo /W3 /O1 /TC /Fe:harness.exe ${sources.join(' ')}\r\n`);
      // absolute path: cmd.exe may be configured not to search the current directory
      build = spawnSync('cmd.exe', ['/d', '/c', join(dir, 'build.bat')], { cwd: dir, encoding: 'utf8' });
    } else {
      build = spawnSync(compiler!.cmd, ['-std=c99', '-O1', '-Wall', '-Wextra', '-o', exe, ...sources], { cwd: dir, encoding: 'utf8' });
    }
    buildLog = `${build.stdout ?? ''}\n${build.stderr ?? ''}`;
    if (build.error || build.status !== 0 || !existsSync(exe)) throw new Error(`C build failed (status ${build.status}):\n${buildLog}`);
    const run = spawnSync(exe, [], { cwd: dir, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    if (run.error || run.status !== 0) throw new Error(`harness failed (status ${run.status}): ${run.error?.message ?? run.stderr}`);
    actual = run.stdout.split(/\r?\n/).filter((l) => l !== '');
  }, 120000);

  const section = (lines: string[], prefix: string): string[] => lines.filter((l) => l.startsWith(prefix));

  it('compiles without warnings', () => {
    expect(buildLog).not.toMatch(/warning/i);
  });
  it('fixed-point easing, time conversion, interpolation and blending match', () => {
    for (const p of ['ease ', 'time ', 'lerp ', 'blend ', 'a5 ']) expect(section(actual, p)).toEqual(section(expected, p));
    expect(section(actual, 'ease ')).toHaveLength(6);
  });
  it('guard bytecode evaluates identically', () => {
    expect(section(actual, 'guard ')).toEqual(section(expected, 'guard '));
    expect(section(actual, 'guard ').length).toBeGreaterThanOrEqual(3);
  });
  it('motion tracks sample identically (layers and widget overrides)', () => {
    expect(section(actual, 'msample ')).toEqual(section(expected, 'msample '));
    expect(section(actual, 'msample ')).toHaveLength(4);
  });
  it('the state machine and the band compositor follow the simulator step by step, for all transition policies', () => {
    for (const p of [0, 1, 2]) {
      const a = section(actual, `flow ${p} `);
      const e = section(expected, `flow ${p} `);
      expect(a.length).toBe(e.length);
      const firstDiff = a.findIndex((line, i) => line !== e[i]);
      expect(firstDiff === -1 ? null : { step: firstDiff, c: a[firstDiff], ts: e[firstDiff] }).toBeNull();
    }
    // the script really exercises navigation, variables and composited transitions
    const flow0 = section(expected, 'flow 0 ');
    expect(new Set(flow0.map((l) => l.split(' ')[4])).size).toBe(4); // all four screens visited
    expect(flow0.filter((l) => l.split(' ')[5] === '1').length).toBeGreaterThan(20); // steps with a running transition
    expect(new Set(flow0.map((l) => l.split(' | ')[1])).size).toBeGreaterThan(5); // variable states
    expect(section(expected, 'flow 1 ')).not.toEqual(section(expected, 'flow 0 ').map((l) => l.replace('flow 0', 'flow 1')));
    expect(section(expected, 'flow 2 ')).not.toEqual(section(expected, 'flow 0 ').map((l) => l.replace('flow 0', 'flow 2')));
  });
});

/**
 * Micro-benchmark: the work one pointer-move frame has to do in the editor — compile the screen, rasterize
 * it and convert to RGBA — for a realistic 40-widget screen. The budget is one 60 Hz frame (16 ms).
 * Results are printed as "[canvas bench]" lines (p50 / p95 in milliseconds).
 */
import { describe, expect, it } from 'vitest';
import { toRGBA } from './color';
import { compileTemplate, resolveArrays, resolveTemplate, slotValues } from './compile';
import { unionRects, rectOf } from './geometry';
import { createTarget, rasterize } from './raster';
import { addScreen, benchWidgets, emptyProject } from './test-fixtures';

const FRAME_BUDGET_MS = 16;

function percentiles(samples: number[]): { p50: number; p95: number; max: number } {
  const s = [...samples].sort((a, b) => a - b);
  return { p50: s[Math.floor(s.length * 0.5)]!, p95: s[Math.floor(s.length * 0.95)]!, max: s[s.length - 1]! };
}
const fmt = (v: number): string => v.toFixed(3);

describe('compile + rasterize benchmark (40 widgets)', () => {
  const widgets = benchWidgets();

  it('has exactly 40 widgets', () => {
    expect(widgets).toHaveLength(40);
  });

  it('full frame: compile + resolve + rasterize + RGBA stays within a 16 ms frame', () => {
    const p = emptyProject();
    addScreen(p, 's', widgets);
    const target = createTarget(240, 240);
    const rgba = new Uint8ClampedArray(240 * 240 * 4);
    const frame = (i: number): void => {
      const t = compileTemplate(p, 's'); // no cache: worst case, every widget recompiled
      const env = { simulate: true, timeMs: i * 16 };
      rasterize(resolveTemplate(t, slotValues(t, p, env), resolveArrays(t, env)), target);
      toRGBA(target.data, rgba);
    };
    for (let i = 0; i < 30; i++) frame(i); // warm up the JIT
    const samples: number[] = [];
    for (let i = 0; i < 200; i++) { const t0 = performance.now(); frame(i); samples.push(performance.now() - t0); }
    const r = percentiles(samples);
    console.log(`[canvas bench] full frame (compile+rasterize+toRGBA, 40 widgets, 240x240): p50 ${fmt(r.p50)} ms, p95 ${fmt(r.p95)} ms, max ${fmt(r.max)} ms`);
    expect(r.p95).toBeLessThan(FRAME_BUDGET_MS);
  });

  it('drag frame: recompile after a move + dirty-rect rasterize stays within a 16 ms frame', () => {
    let p = emptyProject();
    addScreen(p, 's', widgets);
    const target = createTarget(240, 240);
    const rgba = new Uint8ClampedArray(240 * 240 * 4);
    rasterize(resolveTemplate(compileTemplate(p, 's')), target);
    const frame = (i: number): void => {
      const screen = p.screens.s!;
      const index = 5; // a knob
      const before = screen.widgets[index]!;
      const after = { ...before, x: 4 + (i % 60), y: 20 + ((i * 3) % 40) };
      p = { ...p, screens: { ...p.screens, s: { ...screen, widgets: screen.widgets.map((w, k) => (k === index ? after : w)) } } };
      const dirty = unionRects([rectOf(before), rectOf(after)])!;
      const t = compileTemplate(p, 's');
      rasterize(resolveTemplate(t, slotValues(t, p)), target, { clip: { x: dirty.x - 2, y: dirty.y - 2, w: dirty.w + 4, h: dirty.h + 4 } });
      toRGBA(target.data, rgba);
    };
    for (let i = 0; i < 30; i++) frame(i);
    const samples: number[] = [];
    for (let i = 0; i < 200; i++) { const t0 = performance.now(); frame(i); samples.push(performance.now() - t0); }
    const r = percentiles(samples);
    console.log(`[canvas bench] drag frame (recompile + dirty-rect rasterize + toRGBA): p50 ${fmt(r.p50)} ms, p95 ${fmt(r.p95)} ms, max ${fmt(r.max)} ms`);
    expect(r.p95).toBeLessThan(FRAME_BUDGET_MS);
  });

  it('compile only and rasterize only (for attribution)', () => {
    const p = emptyProject();
    addScreen(p, 's', widgets);
    const t = compileTemplate(p, 's');
    const dl = resolveTemplate(t, slotValues(t, p));
    const target = createTarget(240, 240);
    for (let i = 0; i < 30; i++) { compileTemplate(p, 's'); rasterize(dl, target); }
    const c: number[] = [], r: number[] = [];
    for (let i = 0; i < 200; i++) {
      let t0 = performance.now(); compileTemplate(p, 's'); c.push(performance.now() - t0);
      t0 = performance.now(); rasterize(dl, target); r.push(performance.now() - t0);
    }
    const pc = percentiles(c), pr = percentiles(r);
    console.log(`[canvas bench] compile only: p50 ${fmt(pc.p50)} ms, p95 ${fmt(pc.p95)} ms | rasterize only: p50 ${fmt(pr.p50)} ms, p95 ${fmt(pr.p95)} ms | ${t.ops.length} ops`);
    expect(pc.p95 + pr.p95).toBeLessThan(FRAME_BUDGET_MS);
  });
});

import { describe, expect, it } from 'vitest';
import { hashPixels } from './color';
import { compileTemplate, resolveArrays, resolveTemplate, slotValues } from './compile';
import { encodeOps, opArgs, scaleQ16, withOpArg, type DisplayList, type Op } from './displaylist';
import { emitScreenC, parseEmittedC, type ParsedScreen } from './emitc';
import { mesh2dBudget, mesh2dFitSize, mesh2dPropsFromPayload, meshIssues, parseMesh2dClipboard, parseMesh2dItems, poseMesh2d, sampleInstrumentMesh, MESH2D_KIND } from './mesh2d';
import { countNonBackground, renderToBuffer } from './raster';
import { addScreen, emptyProject } from './test-fixtures';
import { createWidget, validateProps } from './widgets';

/** Same patch application as the C band renderer (see emitc.test.ts). */
function resolveParsed(s: ParsedScreen, slots: ArrayLike<number>): Op[] {
  const offsets = encodeOps(s.ops).offsets;
  return s.ops.map((op, i) => {
    let out = op;
    for (const p of s.patches.filter((q) => q.op === offsets[i])) out = withOpArg(out, p.arg, opArgs(out)[p.arg]! + scaleQ16(p.delta, slots[p.slot] ?? 0));
    return out;
  });
}

/** A project with one screen holding the sample mesh, channel 1 bound to velocity, 2 to CC 74, 3 to CC 1. */
function meshProject() {
  const p = emptyProject();
  const sample = sampleInstrumentMesh();
  const w = createWidget('mesh2d', {
    id: 'm1', x: 40, y: 40, w: 160, h: 160, props: mesh2dPropsFromPayload(sample),
    bindings: { a1: { source: 'midi', ref: 'velocity' }, a2: { source: 'midi', ref: 'cc:74' }, a3: { source: 'midi', ref: 'cc:1' } },
  });
  addScreen(p, 'inst', [w], { name: 'Instrument' });
  return p;
}

describe('mesh2d payload', () => {
  it('accepts the built-in sample and rejects malformed or inconsistent payloads', () => {
    const sample = sampleInstrumentMesh();
    expect(meshIssues(sample)).toEqual([]);
    expect(parseMesh2dClipboard(JSON.stringify(sample))?.edges.length).toBe(sample.edges.length);
    expect(parseMesh2dClipboard('not json')).toBeNull();
    expect(parseMesh2dClipboard(JSON.stringify({ ...sample, kind: 'fm1box/widgets' }))).toBeNull();
    expect(parseMesh2dClipboard(JSON.stringify({ ...sample, edges: [[0, 9999]] }))).toBeNull();
    expect(parseMesh2dClipboard(JSON.stringify({ ...sample, vertexGroup: [7] }))).toBeNull();
    expect(sample.kind).toBe(MESH2D_KIND);
  });

  it('poses groups: rest pose is identity, offset/scale/rotate move only their group', () => {
    const g = { vertices: [[10, 10], [20, 10], [0, 0]] as [number, number][], groups: [{ name: 'a', pivot: [10, 10] as [number, number] }], vertexGroup: [0, 0, -1] };
    expect(poseMesh2d(g, [{ group: 'a', kind: 'rotate', amount: 90 }], [0])).toEqual(g.vertices);
    const rot = poseMesh2d(g, [{ group: 'a', kind: 'rotate', amount: 90 }], [1]);
    expect(rot[1]![0]).toBeCloseTo(10); expect(rot[1]![1]).toBeCloseTo(20); // clockwise on a y-down screen
    expect(rot[2]).toEqual([0, 0]);
    expect(poseMesh2d(g, [{ group: 'a', kind: 'scale', amount: 1 }], [1])[1]).toEqual([30, 10]);
    expect(poseMesh2d(g, [{ group: 'a', kind: 'offsetY', amount: 5 }], [0.5])[1]).toEqual([20, 12.5]);
  });

  it('reports budget figures and unsupported set-ups', () => {
    const s = sampleInstrumentMesh();
    const b = mesh2dBudget(s, s.channels);
    expect(b).toMatchObject({ vertices: s.vertices.length, edges: s.edges.length, lineOps: s.edges.length, unsupported: [] });
    const bad = mesh2dBudget(s, [{ group: 'nope', kind: 'rotate', amount: 120 }]);
    expect(bad.unsupported.join('\n')).toMatch(/missing group "nope"/);
    expect(bad.unsupported.join('\n')).toMatch(/chord/);
    expect(mesh2dFitSize({ viewW: 200, viewH: 100 }, 120, 120)).toEqual({ w: 120, h: 60 });
  });
});

describe('mesh2d widget', () => {
  it('validates its props and draws one line op per edge', () => {
    const s = sampleInstrumentMesh();
    expect(validateProps('mesh2d', mesh2dPropsFromPayload(s))).toEqual([]);
    const p = meshProject();
    const t = compileTemplate(p, 'inst');
    expect(t.diagnostics).toEqual([]);
    expect(t.ops.filter((o) => o.k === 'line')).toHaveLength(s.edges.length);
    expect(t.slots.map((x) => x.prop)).toEqual(['a1', 'a2', 'a3']);
    expect(t.patches.length).toBeGreaterThan(0);
  });

  it('animates with MIDI: different values give different pixels; rest values match the static pose', () => {
    const p = meshProject();
    const t = compileTemplate(p, 'inst');
    const frame = (values: Record<string, number>) => {
      const env = { values: { midi: values } };
      return renderToBuffer(resolveTemplate(t, slotValues(t, p, env), resolveArrays(t, env)));
    };
    const rest = frame({ velocity: 0, 'cc:74': 0, 'cc:1': 0 });
    const hit = frame({ velocity: 127, 'cc:74': 127, 'cc:1': 127 });
    const half = frame({ velocity: 64, 'cc:74': 0, 'cc:1': 0 });
    expect(countNonBackground(rest, 0)).toBeGreaterThan(200);
    expect(hashPixels(hit)).not.toBe(hashPixels(rest));
    expect(hashPixels(half)).not.toBe(hashPixels(rest));
    expect(hashPixels(half)).not.toBe(hashPixels(hit));
  });

  it('C tables with patches render the same pixels as the TypeScript pipeline at several MIDI values', () => {
    const p = meshProject();
    const result = emitScreenC(p, ['inst']);
    const c = result.files.find((f) => f.path.endsWith('.c'))!.content;
    const parsed = parseEmittedC(c)[0]!;
    const t = compileTemplate(p, 'inst');
    expect(parsed.ops).toEqual(t.ops);
    for (const midi of [{ velocity: 0 }, { velocity: 100, 'cc:74': 30 }, { velocity: 127, 'cc:74': 127, 'cc:1': 127 }] as Record<string, number>[]) {
      const env = { values: { midi } };
      const slots = slotValues(t, p, env);
      const arrays = resolveArrays(t, env);
      const viaC: DisplayList = { width: 240, height: 240, ops: resolveParsed(parsed, slots), images: t.images, arrays };
      expect(hashPixels(renderToBuffer(viaC))).toBe(hashPixels(renderToBuffer(resolveTemplate(t, slots, arrays))));
    }
  });

  it('shows a diagnostic (not a crash) for an inconsistent mesh', () => {
    const p = emptyProject();
    const w = createWidget('mesh2d', { id: 'bad', props: { mesh: { vertices: [[0, 0]], edges: [[0, 5]], groups: [], vertexGroup: [] } } });
    addScreen(p, 's', [w]);
    const t = compileTemplate(p, 's');
    expect(t.diagnostics.map((d) => d.message).join('\n')).toMatch(/mesh2d: edge 0 references vertex 5/);
  });
});

describe('tri op (filled faces)', () => {
  const draw = (ops: Op[]): Uint16Array => renderToBuffer({ width: 240, height: 240, ops, images: [], arrays: [] });
  it('two triangles sharing a diagonal cover a rectangle exactly once, with no gaps', () => {
    const a = draw([{ k: 'tri', x0: 10, y0: 10, x1: 60, y1: 10, x2: 60, y2: 40, color: 1 }]);
    const b = draw([{ k: 'tri', x0: 10, y0: 10, x1: 60, y1: 40, x2: 10, y2: 40, color: 1 }]);
    let both = 0, either = 0;
    for (let i = 0; i < a.length; i++) { if (a[i] && b[i]) both++; if (a[i] || b[i]) either++; }
    expect(both).toBe(0);
    expect(either).toBe(50 * 30);
  });
  it('is independent of vertex order and skips degenerate or out-of-range triangles', () => {
    const cw = draw([{ k: 'tri', x0: 5, y0: 5, x1: 80, y1: 20, x2: 30, y2: 90, color: 7 }]);
    const ccw = draw([{ k: 'tri', x0: 5, y0: 5, x1: 30, y1: 90, x2: 80, y2: 20, color: 7 }]);
    expect(hashPixels(cw)).toBe(hashPixels(ccw));
    expect(countNonBackground(draw([{ k: 'tri', x0: 0, y0: 0, x1: 50, y1: 50, x2: 100, y2: 100, color: 7 }]), 0)).toBe(0);
    expect(countNonBackground(draw([{ k: 'tri', x0: 0, y0: 0, x1: 5000, y1: 0, x2: 0, y2: 50, color: 7 }]), 0)).toBe(0);
  });
  it('round-trips through the C tables', () => {
    const p = emptyProject();
    const filled = { ...sampleInstrumentMesh(), vertices: [[0, 0], [100, 0], [100, 100], [0, 100]] as [number, number][], edges: [[0, 1], [1, 2], [2, 3], [3, 0]] as [number, number][], vertexGroup: [], groups: [], channels: [], tris: [[0, 1, 2], [0, 2, 3]] as [number, number, number][], triColor: ['#FF0000', ''] };
    addScreen(p, 'f', [createWidget('mesh2d', { id: 'f', x: 10, y: 10, w: 100, h: 60, props: mesh2dPropsFromPayload(filled) })]);
    const t = compileTemplate(p, 'f');
    expect(t.ops.filter((o) => o.k === 'tri')).toHaveLength(2);
    const parsed = parseEmittedC(emitScreenC(p, ['f']).files.find((f) => f.path.endsWith('.c'))!.content)[0]!;
    expect(parsed.ops).toEqual(t.ops);
    const px = renderToBuffer(resolveTemplate(t, []));
    expect(px[30 * 240 + 100]).toBe(0xf800); // red upper-right triangle
    expect(px[60 * 240 + 15]).toBe(0x8410); // default fill #848284 lower-left
  });
});

describe('mesh sets (layouts copied from Blender)', () => {
  it('parses a set with placements and rejects inconsistent items', () => {
    const one = { ...sampleInstrumentMesh(), placement: { x: 0, y: 0, w: 120, h: 120 } };
    const items = parseMesh2dItems(JSON.stringify({ kind: 'fbox/mesh2d-set', version: 1, items: [one, { ...one, name: 'B', placement: { x: 120, y: 0, w: 120, h: 120 } }] }));
    expect(items?.map((i) => i.placement?.x)).toEqual([0, 120]);
    expect(parseMesh2dItems(JSON.stringify(one))).toHaveLength(1);
    expect(parseMesh2dItems(JSON.stringify({ kind: 'fbox/mesh2d-set', version: 1, items: [{ ...one, edges: [[0, 999]] }] }))).toBeNull();
  });
});

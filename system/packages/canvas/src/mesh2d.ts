/**
 * 2D instrument meshes ("h1-style" animated instrument pictures, OP-22).
 *
 * A `mesh2d` widget draws a flattened 2D wireframe — vertices, edges and named vertex groups — inside a
 * scalable view box. Up to {@link MESH2D_CHANNELS} animation channels (`a1`…`a4`, each 0..1 and bindable
 * to any data source: MIDI note/velocity/CC, parameters, audio level, device or flow state) move one vertex
 * group each: rotate about the group pivot, scale about it, or offset it.
 *
 * Every edge always becomes exactly one `line` display-list op, so the op structure never depends on the
 * channel values. The screen compiler renders the two end poses of each channel and turns the
 * difference into linear run-time patches, which means:
 *
 * - offset and scale channels are exact at every value (they are affine in the channel value);
 * - rotate channels are exact at both ends and interpolated linearly (along the chord) in between, in the
 *   editor preview, the PNG renderer and the C band renderer alike. Keep a rotation sweep at or below
 *   {@link MESH2D_ROTATE_EXACT_DEG} degrees for a visually circular motion;
 * - several channels on the same group that interact non-linearly (rotate + scale) are reported by the
 *   compiler's existing "interact non-linearly" diagnostic.
 *
 * Faces arrive triangulated (`tris`) and are drawn as filled `tri` ops (per-triangle material colour or the
 * widget fill colour) before the edges, so borders, panels and button shapes look solid on the device.
 *
 * The clipboard/exchange payload `fbox/mesh2d` v1 is produced by the Blender add-on operator
 * "Copy as fBox 2D mesh" (packages/blender/addon/fm1box_blender/mesh2d.py) and pasted into the screen
 * editor with Ctrl+V / Ctrl+Shift+V or created through the `screen.addMesh2d` tool.
 */
import { z } from 'zod';

/** Number of animation channels a mesh2d widget carries (props `a1` … `a4`). */
export const MESH2D_CHANNELS = 4;
/** Hard limits that keep one widget within the band renderer's per-frame budget. */
export const MESH2D_LIMITS = { vertices: 1024, edges: 512, tris: 512, groups: 8, setItems: 32 } as const;
/** Rotation sweep (degrees) up to which chord interpolation stays visually close to a true arc. */
export const MESH2D_ROTATE_EXACT_DEG = 60;
/** Clipboard / exchange payload kind. */
export const MESH2D_KIND = 'fbox/mesh2d';
/** Clipboard payload kind for several meshes copied together (a layout). */
export const MESH2D_SET_KIND = 'fbox/mesh2d-set';

const finite = z.number().finite();
const hexColor = z.string().regex(/^(#?[0-9a-fA-F]{3}|#?[0-9a-fA-F]{6}|)$/);

/** A named vertex group: the unit an animation channel moves. */
export const Mesh2dGroup = z.object({
  name: z.string().min(1).max(32),
  /** Pivot in view units (rotation / scale centre). */
  pivot: z.tuple([finite, finite]),
  /** Edge colour of edges whose first vertex belongs to this group; empty = the widget colour. */
  color: hexColor.optional(),
});
export type Mesh2dGroup = z.infer<typeof Mesh2dGroup>;

/** Geometry of a mesh2d widget (also the core of the clipboard payload). */
export const Mesh2dGeometry = z.object({
  /** Vertex positions in view units, origin top-left, y down. */
  vertices: z.array(z.tuple([finite, finite])).max(MESH2D_LIMITS.vertices),
  /** Vertex index pairs. */
  edges: z.array(z.tuple([z.number().int().min(0), z.number().int().min(0)])).max(MESH2D_LIMITS.edges),
  groups: z.array(Mesh2dGroup).max(MESH2D_LIMITS.groups).default([]),
  /** Group index per vertex (-1 = no group, never animated). Missing entries count as -1. */
  vertexGroup: z.array(z.number().int().min(-1)).max(MESH2D_LIMITS.vertices).default([]),
  /** Filled triangles (vertex index triples), drawn before the edges. Faces from Blender arrive triangulated. */
  tris: z.array(z.tuple([z.number().int().min(0), z.number().int().min(0), z.number().int().min(0)])).max(MESH2D_LIMITS.tris).default([]),
  /** Colour per triangle (material colour); missing or empty = the widget's fill colour. */
  triColor: z.array(hexColor).max(MESH2D_LIMITS.tris).default([]),
});
export type Mesh2dGeometry = z.infer<typeof Mesh2dGeometry>;

/** What one animation channel does to its group. */
export const Mesh2dChannel = z.object({
  /** Group name (see Mesh2dGeometry.groups). */
  group: z.string(),
  kind: z.enum(['rotate', 'scale', 'offsetX', 'offsetY']),
  /**
   * Amount at channel value 1: degrees (clockwise) for rotate, added scale factor for scale
   * (0.5 → 1.0 … 1.5), view units for offsets. Channel value 0 is always the rest pose.
   */
  amount: finite,
});
export type Mesh2dChannel = z.infer<typeof Mesh2dChannel>;

/** The `fbox/mesh2d` v1 clipboard / exchange payload. */
export const Mesh2dPayload = Mesh2dGeometry.extend({
  kind: z.literal(MESH2D_KIND),
  version: z.literal(1),
  name: z.string().max(64).default('Mesh'),
  /** View box the vertices live in (the widget scales it to its pixel size). */
  viewW: finite.positive(),
  viewH: finite.positive(),
  /** Suggested channel set-up (the paste handler copies it into the widget). */
  channels: z.array(Mesh2dChannel).max(MESH2D_CHANNELS).default([]),
  /** Where it came from, e.g. { tool: "blender", object: "Drum", projection: "front" }. */
  source: z.record(z.string(), z.unknown()).optional(),
  /** Screen rectangle (pixels) to paste at, for meshes copied as part of a layout. Omitted: centred, fitted. */
  placement: z.object({ x: finite, y: finite, w: finite.positive(), h: finite.positive() }).optional(),
});
export type Mesh2dPayload = z.infer<typeof Mesh2dPayload>;

/** Several meshes copied together; each item carries its `placement` so the layout survives the paste. */
export const Mesh2dSetPayload = z.object({
  kind: z.literal(MESH2D_SET_KIND),
  version: z.literal(1),
  items: z.array(Mesh2dPayload).min(1).max(MESH2D_LIMITS.setItems),
  source: z.record(z.string(), z.unknown()).optional(),
});
export type Mesh2dSetPayload = z.infer<typeof Mesh2dSetPayload>;

/**
 * Parse clipboard text as one mesh or a mesh set and return the meshes it holds.
 *
 * @param text Raw clipboard text (JSON, `fbox/mesh2d` or `fbox/mesh2d-set`).
 * @returns The validated meshes (one for a single payload), or null when the text is neither (never throws).
 */
export function parseMesh2dItems(text: string | null | undefined): Mesh2dPayload[] | null {
  const one = parseMesh2dClipboard(text);
  if (one) return [one];
  if (!text || text.length > 8_000_000) return null;
  try {
    const r = Mesh2dSetPayload.safeParse(JSON.parse(text));
    if (!r.success || r.data.items.some((i) => meshIssues(i).length > 0)) return null;
    return r.data.items;
  } catch { return null; }
}

/**
 * Parse clipboard text as an `fbox/mesh2d` payload.
 *
 * @param text Raw clipboard text (JSON).
 * @returns The validated payload, or null when the text is not a valid mesh payload (never throws).
 * @example parseMesh2dClipboard('{"kind":"fbox/mesh2d","version":1,...}')?.vertices.length
 */
export function parseMesh2dClipboard(text: string | null | undefined): Mesh2dPayload | null {
  if (!text || text.length > 2_000_000) return null;
  try {
    const r = Mesh2dPayload.safeParse(JSON.parse(text));
    if (!r.success) return null;
    return meshIssues(r.data).length ? null : r.data;
  } catch { return null; }
}

/**
 * Structural problems of a mesh that the schema cannot express (edge indices out of range, vertex
 * group indices pointing at missing groups, duplicate group names).
 *
 * @param g Geometry to check.
 * @returns Human-readable issues; empty when the mesh is consistent.
 */
export function meshIssues(g: Pick<Mesh2dGeometry, 'vertices' | 'edges' | 'groups' | 'vertexGroup'> & { tris?: Mesh2dGeometry['tris'] }): string[] {
  const out: string[] = [];
  const nv = g.vertices.length;
  g.edges.forEach(([a, b], i) => { if (a >= nv || b >= nv) out.push(`edge ${i} references vertex ${Math.max(a, b)} of ${nv}`); });
  (g.tris ?? []).forEach((t, i) => { if (t.some((v) => v >= nv)) out.push(`triangle ${i} references vertex ${Math.max(...t)} of ${nv}`); });
  g.vertexGroup.forEach((gi, i) => { if (gi >= g.groups.length) out.push(`vertex ${i} references group ${gi} of ${g.groups.length}`); });
  const names = new Set<string>();
  for (const grp of g.groups) { if (names.has(grp.name)) out.push(`duplicate group name "${grp.name}"`); names.add(grp.name); }
  return out;
}

/**
 * Pose a mesh: apply every channel at its value to the vertices of its group.
 *
 * Per group, channels apply in channel order (a1 first). Ungrouped vertices never move.
 *
 * @param g Mesh geometry in view units.
 * @param channels Channel definitions (index i is driven by `values[i]`).
 * @param values Channel values 0..1 (missing = 0, the rest pose).
 * @returns New vertex positions in view units (same order as `g.vertices`).
 */
export function poseMesh2d(g: Pick<Mesh2dGeometry, 'vertices' | 'groups' | 'vertexGroup'>, channels: readonly Mesh2dChannel[], values: readonly number[]): [number, number][] {
  const byGroup = g.groups.map((grp) => channels.map((c, i) => ({ c, t: values[i] ?? 0 })).filter((x) => x.c.group === grp.name));
  return g.vertices.map(([vx, vy], i) => {
    const gi = g.vertexGroup[i] ?? -1;
    if (gi < 0 || gi >= g.groups.length) return [vx, vy];
    const [px, py] = g.groups[gi]!.pivot;
    let x = vx, y = vy;
    for (const { c, t } of byGroup[gi]!) {
      if (t === 0) continue;
      switch (c.kind) {
        case 'offsetX': x += c.amount * t; break;
        case 'offsetY': y += c.amount * t; break;
        case 'scale': { const s = 1 + c.amount * t; x = px + (x - px) * s; y = py + (y - py) * s; break; }
        case 'rotate': {
          const a = (c.amount * t * Math.PI) / 180, cs = Math.cos(a), sn = Math.sin(a);
          const dx = x - px, dy = y - py;
          // y grows downwards, so this is a clockwise rotation on screen for positive angles
          x = px + dx * cs - dy * sn; y = py + dx * sn + dy * cs;
          break;
        }
      }
    }
    return [x, y];
  });
}

/**
 * Per-frame budget figures of a mesh2d widget, reported next to the display-list cost estimate.
 *
 * @param g Mesh geometry.
 * @param channels Channel definitions.
 * @returns Counts plus `unsupported` reasons (empty when the mesh fits the limits and the IR).
 */
export function mesh2dBudget(g: Pick<Mesh2dGeometry, 'vertices' | 'edges' | 'groups'> & { tris?: Mesh2dGeometry['tris'] }, channels: readonly Mesh2dChannel[]): {
  vertices: number; edges: number; tris: number; groups: number; channels: number; lineOps: number; triOps: number; romBytes: number; unsupported: string[];
} {
  const tris = g.tris?.length ?? 0;
  const unsupported: string[] = [];
  if (g.vertices.length > MESH2D_LIMITS.vertices) unsupported.push(`more than ${MESH2D_LIMITS.vertices} vertices`);
  if (g.edges.length > MESH2D_LIMITS.edges) unsupported.push(`more than ${MESH2D_LIMITS.edges} edges`);
  if (tris > MESH2D_LIMITS.tris) unsupported.push(`more than ${MESH2D_LIMITS.tris} triangles`);
  if (g.groups.length > MESH2D_LIMITS.groups) unsupported.push(`more than ${MESH2D_LIMITS.groups} groups`);
  for (const c of channels) {
    if (!g.groups.some((grp) => grp.name === c.group)) unsupported.push(`channel targets missing group "${c.group}"`);
    if (c.kind === 'rotate' && Math.abs(c.amount) > MESH2D_ROTATE_EXACT_DEG) unsupported.push(`rotation of ${c.amount}° on "${c.group}" is drawn along its chord between the end poses`);
  }
  // one line op = header + 5 int16 arguments (12 bytes); one tri op = header + 7 (16 bytes)
  return { vertices: g.vertices.length, edges: g.edges.length, tris, groups: g.groups.length, channels: channels.length, lineOps: g.edges.length, triOps: tris, romBytes: g.edges.length * 12 + tris * 16, unsupported };
}

/**
 * Turn a pasted payload into the props of a mesh2d widget.
 *
 * @param p Parsed payload.
 * @returns Props for `createWidget('mesh2d', { props })` (channel values start at the rest pose).
 */
export function mesh2dPropsFromPayload(p: Mesh2dPayload): Record<string, unknown> {
  return {
    viewW: p.viewW, viewH: p.viewH,
    mesh: { vertices: p.vertices, edges: p.edges, groups: p.groups, vertexGroup: p.vertexGroup, tris: p.tris, triColor: p.triColor },
    channels: p.channels, a1: 0, a2: 0, a3: 0, a4: 0,
  };
}

/**
 * Pixel size for a pasted mesh: the view box scaled to fit `maxW` × `maxH` (aspect kept, at least 8 px).
 *
 * @param p Payload (its view box).
 * @param maxW Largest width in pixels.
 * @param maxH Largest height in pixels.
 */
export function mesh2dFitSize(p: Pick<Mesh2dPayload, 'viewW' | 'viewH'>, maxW = 120, maxH = 120): { w: number; h: number } {
  const s = Math.min(maxW / p.viewW, maxH / p.viewH);
  return { w: Math.max(8, Math.round(p.viewW * s)), h: Math.max(8, Math.round(p.viewH * s)) };
}

/**
 * A small built-in instrument picture (a drum with a beater and a speaker cone) used by the
 * "Instrument pictures (h1 style)" starter screen and as the widget's default.
 *
 * Groups: `beater` (rotates on note velocity), `skin` (scales with the audio level), `cone` (offset by CC).
 *
 * @returns A valid payload in a 100 × 100 view box.
 */
export function sampleInstrumentMesh(): Mesh2dPayload {
  const v: [number, number][] = [];
  const e: [number, number][] = [];
  const vg: number[] = [];
  const add = (x: number, y: number, g: number): number => { v.push([x, y]); vg.push(g); return v.length - 1; };
  const ring = (cx: number, cy: number, rx: number, ry: number, n: number, g: number): void => {
    const first = v.length;
    for (let i = 0; i < n; i++) add(cx + rx * Math.cos((i * 2 * Math.PI) / n), cy + ry * Math.sin((i * 2 * Math.PI) / n), g);
    for (let i = 0; i < n; i++) e.push([first + i, first + ((i + 1) % n)]);
  };
  // drum shell (static): two ellipses and two sides
  ring(40, 52, 28, 8, 16, -1);
  ring(40, 80, 28, 8, 16, -1);
  e.push([0, 16], [8, 24]);
  // skin (scales with level)
  ring(40, 52, 20, 5, 12, 1);
  // beater (rotates about its handle end)
  const h0 = add(78, 20, 0), h1 = add(52, 46, 0), b0 = add(48, 42, 0), b1 = add(56, 50, 0);
  e.push([h0, h1], [b0, b1], [b0, h1], [h1, b1]);
  // speaker cone (moves with a CC)
  const c0 = add(80, 64, 2), c1 = add(94, 56, 2), c2 = add(94, 92, 2), c3 = add(80, 84, 2);
  e.push([c0, c1], [c1, c2], [c2, c3], [c3, c0]);
  const groups: Mesh2dGroup[] = [
    { name: 'beater', pivot: [78, 20], color: '#FFA200' },
    { name: 'skin', pivot: [40, 52], color: '#00FFFF' },
    { name: 'cone', pivot: [87, 74], color: '#FFFFFF' },
  ];
  // rest pose: beater raised 30° above the skin; channel 1 (velocity) swings it down onto the skin
  const raised = poseMesh2d({ vertices: v, groups, vertexGroup: vg }, [{ group: 'beater', kind: 'rotate', amount: -30 }], [1]);
  return {
    kind: MESH2D_KIND, version: 1, name: 'Drum and speaker', viewW: 100, viewH: 100,
    vertices: raised.map(([x, y]) => [Math.round(x * 100) / 100, Math.round(y * 100) / 100]), edges: e, vertexGroup: vg, groups, tris: [], triColor: [],
    channels: [
      { group: 'beater', kind: 'rotate', amount: 30 },
      { group: 'skin', kind: 'scale', amount: 0.25 },
      { group: 'cone', kind: 'offsetX', amount: 4 },
    ],
    source: { tool: 'fbox', note: 'built-in sample' },
  };
}

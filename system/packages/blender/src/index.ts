/**
 * @fm1box/blender — FM1box Scene IR (pure: no node:, no DOM, no React).
 *
 * The Scene IR is the versioned, file-based exchange format between the FM1box project model and the
 * Blender add-on (packages/blender/addon). It is semantic: every widget keeps its type, pixel rectangle,
 * props, bindings and focus order, so a round trip through Blender yields EDITABLE widgets — never a
 * flattened screenshot. Blender-only state (camera, materials, object names) travels in opaque `blender`
 * blocks that FM1box stores verbatim (project.settings.blender) and hands back on the next export.
 *
 *   projectToIr(project, screenIds?)        project  -> IR
 *   irToProjectCommands(ir, project)        IR       -> Command[] (create/update by stable id; idempotent)
 *   diffIr(a, b)                            structural diff (live reload, round-trip check)
 *   parseIr(raw)                            validate + version gate
 *   validateIr(ir)                          design warnings (off-screen, non-integer, budget, focus ...)
 *
 * The format is documented in packages/blender/IR.md. The Python mirror lives in addon/fm1box_blender/ir.py.
 */
import { z } from 'zod';
import {
  Asset, Binding, Component, Easing, MotionTrack, Motion, ProjectStore, Provenance, Screen, Widget, WidgetType,
  assertSafeRelativePath, cmd, displayGeometry, findWidgetPath, getHardwareProfile,
  type Command, type Project,
} from '@fm1box/project-model';

/** Package name (used in logs and the feature registry). */
export const PACKAGE = '@fm1box/blender';

// ---------------------------------------------------------------------------------------------
// Schema
// ---------------------------------------------------------------------------------------------

/** Value of the `format` field that identifies an FM1box Scene IR document. */
export const IR_FORMAT = 'fm1box-scene-ir';
/** Bump on any incompatible change; additive optional fields do not bump it. */
export const IR_VERSION = 1;
/** Oldest IR this build still reads. */
export const IR_MIN_VERSION = 1;
/** Where the opaque Blender blocks are kept inside the project document. */
export const BLENDER_SETTINGS_KEY = 'blender';
/** File names inside `<project>/blender/exchange/`. */
export const EXCHANGE = {
  dir: 'blender/exchange',
  fromFm1box: 'fm1box.ir.json',
  fromBlender: 'blender.ir.json',
  report: 'blender.report.json',
} as const;

/** Every widget type the project model knows; any other IR type imports as `custom`. */
export const WIDGET_TYPES: readonly WidgetType[] = WidgetType.options;

/**
 * What a trip through Blender does NOT preserve bit for bit. Everything else (types, rectangles, props,
 * bindings, focus order, layer order, groups, motion tracks) is expected to come back identical.
 */
export const KNOWN_LOSSY: readonly string[] = [
  'numbers: rectangles and keyframe values are rounded to 4 decimals (Blender stores 32-bit floats); integers are exact',
  'keyframe time: rounded to whole milliseconds (the FM1box motion convention); Blender frames are fractional at 60 fps',
  'z: renumbered 0..n-1 per sibling list (the ORDER is preserved)',
  'focusOrder: recomputed from focusIndex',
  'generator / provenance.exportedAt / diagnostics: rewritten by each exporter',
  'easing authored in Blender with Bezier, Sine, Cubic, Quart, Quint, Expo, Circ, Back or Elastic is approximated by linear / easeIn / easeOut / easeInOut / bounce (reported as easing_approximated)',
  'animation channels with no FM1box equivalent (rotation, location Z, scale Z, colour ...) are not exported (reported as unsupported_channel)',
  'components: carried through verbatim, not editable in Blender',
  '3D source geometry of rendered assets exists only in the .blend; a scene rebuilt from IR shows the rendered PNG on a plane',
  'provenance paths: an absolute local path (provenance.blendFile, asset/component provenance.path) is reduced to its file name on both sides, so no user or directory names enter a project',
];

/** Intended on-device encoding of an image asset. `source` = not converted (fonts, samples, data). */
export const IrTargetFormat = z.enum(['rgb565', 'mono1', 'palette16', 'palette256', 'gray4', 'source']);
/** Intended on-device encoding of an image asset (see `IrTargetFormat`). */
export type IrTargetFormat = z.infer<typeof IrTargetFormat>;

const Opaque = z.record(z.string(), z.unknown());

/** Pixel rectangle; y grows downwards. Top-level widgets: screen space; group children: relative to the group. */
export const IrRect = z.object({ x: z.number().finite(), y: z.number().finite(), w: z.number().finite(), h: z.number().finite() });
/** Pixel rectangle (see `IrRect`). */
export type IrRect = z.infer<typeof IrRect>;

/** A widget in the IR: a semantic, editable element (never a picture of one). */
export interface IrWidget {
  /** Stable id (`fm1box_id` custom property in Blender). */
  id: string;
  /** A WidgetType, or an unknown string from a newer exporter (imported as `custom`). */
  type: string;
  name: string;
  /** Pixels; top-level widgets in screen space, group children relative to the group origin. */
  rect: IrRect;
  /** Layer order among siblings (ascending = back to front). */
  z: number;
  visible: boolean;
  locked: boolean;
  props: Record<string, unknown>;
  bindings: Record<string, Binding>;
  focusIndex?: number;
  componentId?: string;
  children?: IrWidget[];
  /** Opaque Blender-side state for this object (name, material, rotation, render-as-asset flag ...). */
  blender?: Record<string, unknown>;
}

/** Schema of `IrWidget` (recursive: groups carry children). */
export const IrWidget: z.ZodType<IrWidget> = z.lazy(() =>
  z.object({
    id: z.string().min(1),
    type: z.string().min(1),
    name: z.string(),
    rect: IrRect,
    z: z.number().finite().default(0),
    visible: z.boolean().default(true),
    locked: z.boolean().default(false),
    props: z.record(z.string(), z.unknown()).default({}),
    bindings: z.record(z.string(), Binding).default({}),
    focusIndex: z.number().int().optional(),
    componentId: z.string().optional(),
    children: z.array(IrWidget).optional(),
    blender: Opaque.optional(),
  }),
) as z.ZodType<IrWidget>;

/** A screen (menu, dialog, mode, overlay): widgets back to front plus the hardware focus order. */
export const IrScreen = z.object({
  id: z.string().min(1),
  name: z.string(),
  kind: z.enum(['screen', 'menu', 'dialog', 'mode', 'overlay']).default('screen'),
  background: z.string().default('#000000'),
  instrumentId: z.string().optional(),
  notes: z.string().optional(),
  widgets: z.array(IrWidget).default([]),
  /** Widget ids in hardware focus order. Redundant with `focusIndex` (which is authoritative on import). */
  focusOrder: z.array(z.string()).default([]),
  blender: Opaque.optional(),
});
/** A screen of the IR (see `IrScreen`). */
export type IrScreen = z.infer<typeof IrScreen>;

/** A reusable widget tree; v1 carries components through Blender verbatim. */
export const IrComponent = z.object({ id: z.string().min(1), name: z.string(), root: IrWidget, provenance: Provenance.optional() });
/** A component of the IR (see `IrComponent`). */
export type IrComponent = z.infer<typeof IrComponent>;

/** An asset record. `role: "rendered"` marks PNGs the add-on rendered from a marked 3D object. */
export const IrAsset = z.object({
  id: z.string().min(1),
  name: z.string(),
  kind: z.enum(['image', 'icon', 'font', 'sample', 'sprite', 'midi', 'data']),
  /** Relative to the project directory AND to the exchange directory. New / rendered files must be under `assets/`. */
  path: z.string().min(1),
  bytes: z.number().int().nonnegative().default(0),
  sha256: z.string().regex(/^[0-9a-f]{64}$/).optional(),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  /** Sprite sheets: number of frames laid out left-to-right; `width` is the width of ONE frame. */
  frames: z.number().int().positive().optional(),
  targetFormat: IrTargetFormat.default('source'),
  /** `source`: an artist-supplied file. `rendered`: produced by rendering a marked Blender object. */
  role: z.enum(['source', 'rendered']).default('source'),
  renderedFrom: z.object({
    object: z.string(),
    engine: z.string().optional(),
    antialiasing: z.boolean().optional(),
    frameStart: z.number().int().optional(),
    frameCount: z.number().int().positive().optional(),
  }).optional(),
  provenance: Provenance.optional(),
});
/** An asset of the IR (see `IrAsset`). */
export type IrAsset = z.infer<typeof IrAsset>;

/** A motion in project-model vocabulary: keyframe `t` in milliseconds, opacity 0..255. */
export const IrMotion = z.object({
  id: z.string().min(1),
  name: z.string(),
  kind: z.enum(['none', 'slide', 'fade', 'wipe', 'scroll', 'sprite', 'custom']).default('custom'),
  direction: z.enum(['left', 'right', 'up', 'down']).default('left'),
  durationMs: z.number().min(0).default(200),
  easing: Easing.default('easeInOut'),
  /** Project-model vocabulary: keyframe `t` in milliseconds, `easing` shapes the segment to the NEXT key. */
  tracks: z.array(MotionTrack).default([]),
  spriteAssetId: z.string().optional(),
  timeUnit: z.literal('ms').default('ms'),
});
/** A motion of the IR (see `IrMotion`). */
export type IrMotion = z.infer<typeof IrMotion>;

/** A warning produced by an exporter or by validation; diagnostics never block an import. */
export const IrDiagnostic = z.object({
  code: z.string(),
  severity: z.enum(['info', 'warning', 'error']).default('warning'),
  /** Widget / asset / motion id or Blender object name the message is about. */
  target: z.string().optional(),
  message: z.string(),
});
/** A diagnostic (see `IrDiagnostic`). */
export type IrDiagnostic = z.infer<typeof IrDiagnostic>;

/** The whole Scene IR document (format `fm1box-scene-ir`, integer `irVersion`). See IR.md. */
export const SceneIr = z.object({
  format: z.literal(IR_FORMAT),
  irVersion: z.number().int(),
  generator: z.object({ tool: z.string(), version: z.string().default('0'), blenderVersion: z.string().optional() }),
  project: z.object({ id: z.string(), name: z.string() }),
  display: z.object({ width: z.number().int().positive(), height: z.number().int().positive(), colorFormat: z.string() }),
  /** Budgets handed from FM1box to the add-on's Validate operator. */
  limits: z.object({ assetByteBudget: z.number().int().positive().optional(), bandHeight: z.number().int().positive().optional() }).default({}),
  screens: z.array(IrScreen).default([]),
  components: z.array(IrComponent).default([]),
  assets: z.array(IrAsset).default([]),
  motions: z.array(IrMotion).default([]),
  /** Warnings produced by the exporter (the add-on's Validate + conversion notes). */
  diagnostics: z.array(IrDiagnostic).default([]),
  /** Opaque 3D-only state (camera, materials, scene settings, unmanaged objects). Round-trips verbatim. */
  blender: Opaque.default({}),
  provenance: z.object({
    source: z.enum(['fm1box', 'blender']),
    exportedAt: z.string(),
    projectRevision: z.number().int().optional(),
    blendFile: z.string().optional(),
    note: z.string().optional(),
  }),
});
/** A validated Scene IR document (see `SceneIr`). */
export type SceneIr = z.infer<typeof SceneIr>;

/** Error with a machine-readable code; tool handlers turn it into a tool failure with the same code. */
export class IrError extends Error {
  constructor(readonly code: 'invalid_ir' | 'unsupported_version' | 'unsafe_path' | 'display_unknown' | 'not_found', message: string, readonly hint?: string) {
    super(message);
    this.name = 'IrError';
  }
}

/** Validate untrusted IR. Rejects other formats and versions outside IR_MIN_VERSION..IR_VERSION before anything else. */
export function parseIr(raw: unknown): SceneIr {
  if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) throw new IrError('invalid_ir', 'Scene IR must be a JSON object.');
  const head = raw as { format?: unknown; irVersion?: unknown };
  if (head.format !== IR_FORMAT) throw new IrError('invalid_ir', `Not an FM1box Scene IR file (format is ${JSON.stringify(head.format)?.slice(0, 60)}, expected "${IR_FORMAT}").`);
  if (typeof head.irVersion !== 'number' || !Number.isInteger(head.irVersion)) throw new IrError('invalid_ir', 'Scene IR has no integer irVersion.');
  if (head.irVersion > IR_VERSION) {
    throw new IrError('unsupported_version', `Scene IR v${head.irVersion} is newer than this FM1box supports (v${IR_VERSION}).`, 'Update FM1box, or reinstall the FM1box add-on from this FM1box so both sides speak the same IR version.');
  }
  if (head.irVersion < IR_MIN_VERSION) {
    throw new IrError('unsupported_version', `Scene IR v${head.irVersion} is older than this FM1box reads (v${IR_MIN_VERSION}+).`, 'Reinstall the FM1box add-on in Blender and export again.');
  }
  const r = SceneIr.safeParse(raw);
  if (!r.success) {
    throw new IrError('invalid_ir', `Scene IR failed validation: ${r.error.issues.slice(0, 4).map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ')}`);
  }
  const seen = new Set<string>();
  const walk = (ws: IrWidget[], where: string): void => {
    for (const w of ws) {
      if (seen.has(w.id)) throw new IrError('invalid_ir', `Duplicate widget id "${w.id}" (${where}). Ids must be unique across the whole IR.`);
      seen.add(w.id);
      if (w.children) walk(w.children, where);
    }
  };
  const screenIds = new Set<string>();
  for (const s of r.data.screens) {
    if (screenIds.has(s.id)) throw new IrError('invalid_ir', `Duplicate screen id "${s.id}".`);
    screenIds.add(s.id);
    walk(s.widgets, `screen ${s.id}`);
  }
  for (const a of r.data.assets) safeRelativePath(a.path);
  if (r.data.provenance.blendFile) r.data.provenance.blendFile = localPathToFileName(r.data.provenance.blendFile);
  return r.data;
}

/**
 * The path rule for provenance (same as the add-on's): a path that names a place on the author's machine —
 * drive letter, UNC share, leading `/` or `~` — is reduced to its file name, so user and directory names never
 * enter a project or archive. Relative paths (e.g. a path inside an upstream repository) are kept as they are.
 */
export function localPathToFileName(path: string): string {
  if (!/^(?:[a-zA-Z]:|[\\/]|~)/.test(path)) return path;
  const name = path.split(/[\\/]+/).filter(Boolean).pop() ?? '';
  return /^[a-zA-Z]:$/.test(name) || name === '~' ? '' : name;
}

/** `provenance` with any local absolute `path` reduced to a file name (see localPathToFileName). */
export function scrubProvenance<T extends { path?: string } | undefined>(provenance: T): T {
  if (!provenance || typeof provenance.path !== 'string') return provenance;
  const path = localPathToFileName(provenance.path);
  if (path === provenance.path) return provenance;
  const out = { ...provenance } as { path?: string };
  if (path) out.path = path;
  else delete out.path;
  return out as T;
}

/** Every path in an IR is untrusted: relative, forward slashes, no traversal, drive letters or device names. */
export function safeRelativePath(path: string): string {
  try {
    return assertSafeRelativePath(path);
  } catch (err) {
    throw new IrError('unsafe_path', `Unsafe asset path in Scene IR: ${(err as Error).message}`);
  }
}

/**
 * Stricter rule for anything an import CREATES or MOVES: the file must live under `assets/`.
 * (Assets a project already has may sit elsewhere in the project; the IR may mention them but can never
 * re-point them outside `assets/`.)
 */
export function safeAssetPath(path: string): string {
  const safe = safeRelativePath(path);
  if (!safe.startsWith('assets/') || safe === 'assets/') throw new IrError('unsafe_path', `Asset path must be a file under assets/: ${JSON.stringify(path).slice(0, 120)}`);
  return safe;
}

// ---------------------------------------------------------------------------------------------
// Small pure helpers
// ---------------------------------------------------------------------------------------------

function isPlain(v: unknown): v is Record<string, unknown> {
  return v != null && typeof v === 'object' && !Array.isArray(v);
}

/** Deep equality that ignores key order, treats `undefined` like a missing key and compares numbers within `tol`. */
export function deepEqual(a: unknown, b: unknown, tol = 0): boolean {
  if (a === b) return true;
  if (typeof a === 'number' && typeof b === 'number') return (Number.isNaN(a) && Number.isNaN(b)) || Math.abs(a - b) <= tol;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!deepEqual(a[i], b[i], tol)) return false;
    return true;
  }
  if (isPlain(a) && isPlain(b)) {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    for (const k of keys) {
      const av = a[k], bv = b[k];
      if (av === undefined && bv === undefined) continue;
      if (!deepEqual(av, bv, tol)) return false;
    }
    return true;
  }
  return false;
}

function stripUndefined<T>(v: T): T {
  if (Array.isArray(v)) return v.map(stripUndefined) as unknown as T;
  if (isPlain(v)) {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) if (x !== undefined) out[k] = stripUndefined(x);
    return out as T;
  }
  return v;
}

const ASSET_PROP_KEYS = ['assetId', 'fontAssetId', 'iconAssetId', 'spriteAssetId'] as const;

interface BlenderSettings {
  scene?: Record<string, unknown>;
  screens?: Record<string, Record<string, unknown>>;
  widgets?: Record<string, Record<string, unknown>>;
  assets?: Record<string, { targetFormat?: IrTargetFormat; role?: 'source' | 'rendered'; renderedFrom?: IrAsset['renderedFrom'] }>;
}
function readBlenderSettings(project: Project): BlenderSettings {
  const raw = project.settings[BLENDER_SETTINGS_KEY];
  if (!isPlain(raw)) return {};
  const rec = (v: unknown) => (isPlain(v) ? (v as Record<string, any>) : undefined);
  return { scene: rec(raw.scene), screens: rec(raw.screens), widgets: rec(raw.widgets), assets: rec(raw.assets) };
}

/** Device encoding an asset gets when nobody chose one: icons 1-bit, images/sprites in the display format, the rest unconverted. */
export function defaultTargetFormat(kind: IrAsset['kind'], colorFormat: string): IrTargetFormat {
  if (kind === 'icon') return 'mono1';
  if (kind === 'image' || kind === 'sprite') return colorFormat === 'mono1' ? 'mono1' : colorFormat === 'gray4' ? 'gray4' : 'rgb565';
  return 'source';
}

/** Bytes an asset occupies on the device in its target format (null when it is not a converted image). */
export function estimateAssetBytes(asset: Pick<IrAsset, 'width' | 'height' | 'frames' | 'targetFormat' | 'bytes'>): number | null {
  if (asset.targetFormat === 'source') return asset.bytes || null;
  if (!asset.width || !asset.height) return null;
  const px = asset.width * asset.height * (asset.frames ?? 1);
  switch (asset.targetFormat) {
    case 'rgb565': return px * 2;
    case 'mono1': return Math.ceil(asset.width / 8) * asset.height * (asset.frames ?? 1);
    case 'gray4': case 'palette16': return Math.ceil(px / 2) + (asset.targetFormat === 'palette16' ? 32 : 0);
    case 'palette256': return px + 512;
    default: return null;
  }
}

// ---------------------------------------------------------------------------------------------
// Project -> IR
// ---------------------------------------------------------------------------------------------

/** Options for `projectToIr`. */
export interface ProjectToIrOptions {
  /** Override the display (tests); by default it is read from the project's hardware profile. */
  display?: { width: number; height: number; colorFormat: string };
  assetByteBudget?: number;
  bandHeight?: number;
  now?: Date;
  projectRevision?: number;
  generatorVersion?: string;
}

function widgetToIr(w: Widget, index: number, blender: BlenderSettings): IrWidget {
  const props = { ...w.props };
  let type: string = w.type;
  // An unknown IR type was imported as `custom` with the original name kept in props.irType: restore it.
  if (w.type === 'custom' && typeof props.irType === 'string' && props.irType && !(WIDGET_TYPES as readonly string[]).includes(props.irType)) {
    type = props.irType;
    delete props.irType;
  }
  const out: IrWidget = {
    id: w.id, type, name: w.name,
    rect: { x: w.x, y: w.y, w: w.w, h: w.h },
    z: index,
    visible: w.visible !== false,
    locked: w.locked === true,
    props: stripUndefined(props),
    bindings: stripUndefined({ ...w.bindings }),
  };
  if (w.focusIndex != null) out.focusIndex = w.focusIndex;
  if (w.componentId) out.componentId = w.componentId;
  if (w.children) out.children = w.children.map((c, i) => widgetToIr(c, i, blender));
  const b = blender.widgets?.[w.id];
  if (b && Object.keys(b).length) out.blender = b;
  return out;
}

/** Flatten widgets depth-first (parents before children). */
export function flattenIrWidgets(widgets: readonly IrWidget[]): IrWidget[] {
  const out: IrWidget[] = [];
  const walk = (ws: readonly IrWidget[]) => { for (const w of ws) { out.push(w); if (w.children) walk(w.children); } };
  walk(widgets);
  return out;
}

/** Focus order of a screen: widgets with a focusIndex, ascending; ties keep layer order. */
export function focusOrderOf(widgets: readonly IrWidget[]): string[] {
  return flattenIrWidgets(widgets)
    .map((w, i) => ({ w, i }))
    .filter((e) => e.w.focusIndex != null)
    .sort((a, b) => a.w.focusIndex! - b.w.focusIndex! || a.i - b.i)
    .map((e) => e.w.id);
}

/**
 * Convert a project (or only `screenIds`) to Scene IR. When `screenIds` is given, only the components and
 * assets those screens reference are included; motions are always included (tracks that target widgets
 * outside the exported screens are carried through Blender untouched).
 */
export function projectToIr(project: Project, screenIds?: readonly string[], opts: ProjectToIrOptions = {}): SceneIr {
  let display = opts.display;
  if (!display) {
    try {
      display = displayGeometry(getHardwareProfile(project.hardwareProfileId));
    } catch (err) {
      throw new IrError('display_unknown', `Cannot export: ${(err as Error).message}`, 'Pick a hardware profile with an established display size.');
    }
  }
  const blender = readBlenderSettings(project);
  const order = [...project.screenOrder.filter((id) => project.screens[id]), ...Object.keys(project.screens).filter((id) => !project.screenOrder.includes(id))];
  const wanted = screenIds ? [...new Set(screenIds)] : order;
  const screens: IrScreen[] = [];
  for (const id of wanted) {
    const s = project.screens[id];
    if (!s) throw new IrError('not_found', `Screen "${id}" does not exist in the project.`);
    const widgets = s.widgets.map((w, i) => widgetToIr(w, i, blender));
    const scr: IrScreen = { id: s.id, name: s.name, kind: s.kind ?? 'screen', background: s.background ?? '#000000', widgets, focusOrder: focusOrderOf(widgets) };
    if (s.instrumentId) scr.instrumentId = s.instrumentId;
    if (s.notes != null) scr.notes = s.notes;
    const sb = blender.screens?.[s.id];
    if (sb && Object.keys(sb).length) scr.blender = sb;
    screens.push(scr);
  }

  // References (only used to narrow the export when screenIds is given).
  const usedComponents = new Set<string>(), usedAssets = new Set<string>();
  const scan = (w: IrWidget) => {
    if (w.componentId) usedComponents.add(w.componentId);
    for (const k of ASSET_PROP_KEYS) { const v = w.props[k]; if (typeof v === 'string' && v) usedAssets.add(v); }
    w.children?.forEach(scan);
  };
  screens.forEach((s) => s.widgets.forEach(scan));
  const components: IrComponent[] = [];
  for (const c of Object.values(project.components)) {
    if (screenIds && !usedComponents.has(c.id)) continue;
    const root = widgetToIr(c.root, 0, blender);
    scan(root);
    components.push(stripUndefined({ id: c.id, name: c.name, root, provenance: c.provenance }));
  }
  const motions: IrMotion[] = Object.values(project.motions).map((m) => {
    if (m.spriteAssetId) usedAssets.add(m.spriteAssetId);
    return stripUndefined({
      id: m.id, name: m.name, kind: m.kind ?? 'slide', direction: m.direction ?? 'left', durationMs: m.durationMs ?? 200, easing: m.easing ?? 'easeInOut',
      tracks: (m.tracks ?? []).map((t) => ({ target: t.target, property: t.property, keyframes: t.keyframes.map((k) => ({ t: k.t, value: k.value, easing: k.easing ?? 'linear' })) })),
      spriteAssetId: m.spriteAssetId, timeUnit: 'ms' as const,
    });
  });
  const assets: IrAsset[] = [];
  for (const a of Object.values(project.assets)) {
    if (screenIds && !usedAssets.has(a.id)) continue;
    const meta = blender.assets?.[a.id];
    assets.push(stripUndefined({
      id: a.id, name: a.name, kind: a.kind, path: a.path, bytes: a.bytes ?? 0, sha256: a.sha256, width: a.width, height: a.height, frames: a.frames,
      targetFormat: meta?.targetFormat ?? defaultTargetFormat(a.kind, display.colorFormat),
      role: meta?.role ?? 'source', renderedFrom: meta?.renderedFrom, provenance: a.provenance,
    }));
  }
  const limits: SceneIr['limits'] = {};
  if (opts.assetByteBudget) limits.assetByteBudget = Math.floor(opts.assetByteBudget);
  if (opts.bandHeight) limits.bandHeight = Math.floor(opts.bandHeight);
  const ir: SceneIr = {
    format: IR_FORMAT, irVersion: IR_VERSION,
    generator: { tool: 'fm1box', version: opts.generatorVersion ?? '0.1.0' },
    project: { id: project.id, name: project.name },
    display: { width: display.width, height: display.height, colorFormat: display.colorFormat },
    limits, screens, components, assets, motions, diagnostics: [],
    blender: blender.scene ?? {},
    provenance: stripUndefined({ source: 'fm1box' as const, exportedAt: (opts.now ?? new Date()).toISOString(), projectRevision: opts.projectRevision }),
  };
  return ir;
}

// ---------------------------------------------------------------------------------------------
// IR -> project commands
// ---------------------------------------------------------------------------------------------

/** Options for `planIrImport` / `irToProjectCommands`. */
export interface ImportOptions {
  /** Delete widgets of the imported screens that are absent from the IR (default false: they are reported instead). */
  removeMissing?: boolean;
}

/** What an import changes, by id (shown in the panel and returned by blender.importScene). */
export interface ImportSummary {
  screensAdded: string[];
  screensUpdated: string[];
  widgetsAdded: string[];
  widgetsUpdated: string[];
  widgetsRemoved: string[];
  widgetsReordered: string[];
  componentsSaved: string[];
  assetsSaved: string[];
  motionsSaved: string[];
  /** Widgets on imported screens that the IR does not mention (kept unless removeMissing). */
  notInIr: string[];
  blenderStateChanged: boolean;
  opCount: number;
}

/** Commands of an import (valid in sequence), their summary and warnings. */
export interface ImportPlan {
  commands: Command[];
  summary: ImportSummary;
  warnings: IrDiagnostic[];
}

function sortByZ(widgets: readonly IrWidget[]): IrWidget[] {
  return widgets.map((w, i) => ({ w, i })).sort((a, b) => a.w.z - b.w.z || a.i - b.i).map((e) => e.w);
}

/** IR widget -> canonical project widget (defaults filled by the project schema). */
export function irWidgetToWidget(w: IrWidget, warnings?: IrDiagnostic[]): Widget {
  let type = w.type as WidgetType;
  const props: Record<string, unknown> = { ...w.props };
  if (!(WIDGET_TYPES as readonly string[]).includes(w.type)) {
    warnings?.push({ code: 'unknown_widget_type', severity: 'warning', target: w.id, message: `Widget "${w.name}" has type "${w.type}", which this FM1box does not know; imported as an editable "custom" widget (original type kept in props.irType).` });
    type = 'custom';
    props.irType = w.type;
  }
  const raw: Record<string, unknown> = {
    id: w.id, type, name: w.name, x: w.rect.x, y: w.rect.y, w: w.rect.w, h: w.rect.h,
    visible: w.visible, locked: w.locked, props: stripUndefined(props), bindings: stripUndefined({ ...w.bindings }),
  };
  if (w.focusIndex != null) raw.focusIndex = w.focusIndex;
  if (w.componentId) raw.componentId = w.componentId;
  if (w.children) raw.children = sortByZ(w.children).map((c) => irWidgetToWidget(c, warnings));
  else if (type === 'group') raw.children = [];
  return Widget.parse(raw);
}

function findWidget(project: Project, screenId: string, widgetId: string): Widget | null {
  const path = findWidgetPath(project, screenId, widgetId);
  if (!path) return null;
  let cur: any = project;
  for (const seg of path) cur = cur?.[seg as any];
  return (cur as Widget) ?? null;
}

/** Target sibling order: IR widgets in IR order; widgets the IR does not mention stay behind their old predecessor. */
function targetOrder(current: readonly string[], desired: readonly string[]): string[] {
  const inIr = new Set(desired);
  const result = desired.filter((id) => current.includes(id));
  let anchor: string | null = null;
  for (const id of current) {
    if (inIr.has(id)) { anchor = id; continue; }
    const at = anchor == null ? 0 : result.indexOf(anchor) + 1;
    result.splice(at, 0, id);
    anchor = id;
  }
  return result;
}

/**
 * Plan the edits that make `project` match `ir`. Widgets, screens, components, assets and motions are
 * matched by id: existing ones are updated field by field, new ones are created, and nothing is ever
 * flattened to an image. Applying the plan and planning again yields no commands (idempotent).
 *
 * Commands are built with the project-model builders against a scratch store, so each command is valid
 * against the state left by the previous one; `mergeCommands` turns them into a single undo step.
 */
export function planIrImport(ir: SceneIr, project: Project, opts: ImportOptions = {}): ImportPlan {
  const scratch = new ProjectStore(project);
  const commands: Command[] = [];
  const warnings: IrDiagnostic[] = [];
  const summary: ImportSummary = {
    screensAdded: [], screensUpdated: [], widgetsAdded: [], widgetsUpdated: [], widgetsRemoved: [], widgetsReordered: [],
    componentsSaved: [], assetsSaved: [], motionsSaved: [], notInIr: [], blenderStateChanged: false, opCount: 0,
  };
  const mark = (list: string[], id: string) => { if (!list.includes(id)) list.push(id); };
  const P = () => scratch.project;
  const push = (c: Command): boolean => {
    if (c.ops.length === 0) return false;
    scratch.apply(c, { validate: false });
    commands.push(c);
    summary.opCount += c.ops.length;
    return true;
  };

  // ---- assets ---------------------------------------------------------------------------------
  const assetMeta: NonNullable<BlenderSettings['assets']> = {};
  for (const a of ir.assets) {
    const existing = P().assets[a.id];
    const path = existing && existing.path === a.path ? safeRelativePath(a.path) : safeAssetPath(a.path);
    const desired = Asset.parse(stripUndefined({
      id: a.id, name: a.name, kind: a.kind, path, bytes: a.bytes, sha256: a.sha256, width: a.width, height: a.height, frames: a.frames,
      provenance: scrubProvenance(a.provenance ?? existing?.provenance),
    }));
    if (!existing || !deepEqual(existing, desired)) { push(cmd.putAsset(desired)); mark(summary.assetsSaved, a.id); }
    const meta = stripUndefined({ targetFormat: a.targetFormat, role: a.role, renderedFrom: a.renderedFrom });
    const isDefault = a.role === 'source' && !a.renderedFrom && a.targetFormat === defaultTargetFormat(a.kind, ir.display.colorFormat);
    if (!isDefault) assetMeta[a.id] = meta;
  }

  // ---- components -------------------------------------------------------------------------------
  for (const c of ir.components) {
    const desired = Component.parse(stripUndefined({ id: c.id, name: c.name, root: irWidgetToWidget(c.root, warnings), provenance: scrubProvenance(c.provenance ?? P().components[c.id]?.provenance) }));
    const existing = P().components[c.id];
    if (!existing || !deepEqual(existing, desired)) { push(cmd.saveComponent(desired)); mark(summary.componentsSaved, c.id); }
  }

  // ---- widgets that changed parent or screen: remove them from the old place first ---------------
  const irLocation = new Map<string, string>();
  const locate = (ws: readonly IrWidget[], screenId: string, parent: string) => {
    for (const w of ws) { irLocation.set(w.id, `${screenId}\u0000${parent}`); if (w.children) locate(w.children, screenId, w.id); }
  };
  for (const s of ir.screens) locate(s.widgets, s.id, '');
  for (const screenId of Object.keys(P().screens)) {
    const stale: string[] = [];
    const walk = (ws: readonly Widget[], parent: string) => {
      for (const w of ws) {
        const want = irLocation.get(w.id);
        if (want !== undefined && want !== `${screenId}\u0000${parent}`) { stale.push(w.id); continue; }
        if (w.children) walk(w.children, w.id);
      }
    };
    walk(P().screens[screenId]!.widgets, '');
    if (stale.length) push(cmd.removeWidgets(P(), screenId, stale));
  }

  // ---- screens and widgets ------------------------------------------------------------------------
  const widgetBlocks: Record<string, Record<string, unknown>> = {};
  const screenBlocks: Record<string, Record<string, unknown>> = {};
  const collectBlocks = (ws: readonly IrWidget[]) => {
    for (const w of ws) { if (w.blender && Object.keys(w.blender).length) widgetBlocks[w.id] = w.blender; if (w.children) collectBlocks(w.children); }
  };

  /** True when `existing` cannot be turned into `desired` with the builders (needs a nested insert or a componentId change). */
  const structuralMismatch = (existing: Widget, desired: Widget): boolean => {
    if ((existing.componentId ?? undefined) !== (desired.componentId ?? undefined)) return true;
    if (!!existing.children !== !!desired.children) return true;
    for (const d of desired.children ?? []) {
      const e = existing.children!.find((c) => c.id === d.id);
      if (!e || structuralMismatch(e, d)) return true;
    }
    return false;
  };
  /** Desired widget plus (unless removeMissing) the existing children the IR does not mention. */
  const mergeKept = (existing: Widget | undefined, desired: Widget): Widget => {
    if (!desired.children) return desired;
    const children = desired.children.map((d) => mergeKept(existing?.children?.find((c) => c.id === d.id), d));
    if (!opts.removeMissing) {
      for (const c of existing?.children ?? []) if (!irLocation.has(c.id)) { children.push(c); mark(summary.notInIr, c.id); }
    }
    return { ...desired, children };
  };

  const reorder = (screenId: string, parentId: string | null, desiredIds: string[]) => {
    const list = () => (parentId ? findWidget(P(), screenId, parentId)?.children ?? [] : P().screens[screenId]!.widgets).map((w) => w.id);
    const target = targetOrder(list(), desiredIds);
    for (let i = 0; i < target.length; i++) {
      if (list()[i] === target[i]) continue;
      if (push(cmd.reorderWidget(P(), screenId, target[i]!, i))) mark(summary.widgetsReordered, target[i]!);
    }
  };

  const updateInPlace = (screenId: string, existing: Widget, desired: Widget) => {
    let changed = false;
    const patch: Record<string, unknown> = {};
    for (const k of ['x', 'y', 'w', 'h', 'name', 'visible', 'locked', 'type'] as const) if (!deepEqual(existing[k], desired[k])) patch[k] = desired[k];
    if ((existing.focusIndex ?? undefined) !== (desired.focusIndex ?? undefined)) patch.focusIndex = desired.focusIndex;
    if (Object.keys(patch).length) changed = push(cmd.updateWidget(P(), screenId, existing.id, patch as any)) || changed;
    for (const k of new Set([...Object.keys(existing.props ?? {}), ...Object.keys(desired.props)])) {
      if (!deepEqual(existing.props?.[k], desired.props[k])) changed = push(cmd.setWidgetProp(P(), screenId, existing.id, k, desired.props[k])) || changed;
    }
    for (const k of new Set([...Object.keys(existing.bindings ?? {}), ...Object.keys(desired.bindings)])) {
      if (!deepEqual(existing.bindings?.[k], desired.bindings[k])) changed = push(cmd.setWidgetBinding(P(), screenId, existing.id, k, desired.bindings[k])) || changed;
    }
    if (changed) mark(summary.widgetsUpdated, existing.id);
    if (desired.children) {
      const wantIds = new Set(desired.children.map((c) => c.id));
      for (const d of desired.children) updateInPlace(screenId, existing.children!.find((c) => c.id === d.id)!, d);
      const extra = (existing.children ?? []).filter((c) => !wantIds.has(c.id)).map((c) => c.id);
      if (extra.length) {
        if (opts.removeMissing) { push(cmd.removeWidgets(P(), screenId, extra)); extra.forEach((id) => mark(summary.widgetsRemoved, id)); }
        else extra.forEach((id) => mark(summary.notInIr, id));
      }
      reorder(screenId, existing.id, desired.children.map((c) => c.id));
    }
  };

  for (const s of ir.screens) {
    collectBlocks(s.widgets);
    if (s.blender && Object.keys(s.blender).length) screenBlocks[s.id] = s.blender;
    const desiredWidgets = sortByZ(s.widgets).map((w) => irWidgetToWidget(w, warnings));
    const existingScreen = P().screens[s.id];
    if (!existingScreen) {
      const screen = Screen.parse(stripUndefined({ id: s.id, name: s.name, kind: s.kind, background: s.background, instrumentId: s.instrumentId, notes: s.notes, widgets: desiredWidgets }));
      push(cmd.addScreen(P(), screen));
      mark(summary.screensAdded, s.id);
      flattenIrWidgets(s.widgets).forEach((w) => mark(summary.widgetsAdded, w.id));
      continue;
    }
    const patch: Record<string, unknown> = {};
    if (existingScreen.name !== s.name) patch.name = s.name;
    if ((existingScreen.kind ?? 'screen') !== s.kind) patch.kind = s.kind;
    if ((existingScreen.background ?? '#000000') !== s.background) patch.background = s.background;
    if ((existingScreen.instrumentId ?? undefined) !== (s.instrumentId ?? undefined)) patch.instrumentId = s.instrumentId;
    if ((existingScreen.notes ?? undefined) !== (s.notes ?? undefined)) patch.notes = s.notes;
    if (Object.keys(patch).length && push(cmd.updateScreen(s.id, patch as any))) mark(summary.screensUpdated, s.id);

    const before = commands.length;
    const wantIds = new Set(desiredWidgets.map((w) => w.id));
    for (const d of desiredWidgets) {
      const existing = P().screens[s.id]!.widgets.find((w) => w.id === d.id);
      if (!existing) {
        push(cmd.addWidget(P(), s.id, d));
        const src = s.widgets.find((w) => w.id === d.id)!;
        flattenIrWidgets([src]).forEach((w) => mark(summary.widgetsAdded, w.id));
      } else if (structuralMismatch(existing, d)) {
        const index = P().screens[s.id]!.widgets.findIndex((w) => w.id === d.id);
        push(cmd.removeWidgets(P(), s.id, [d.id]));
        push(cmd.addWidget(P(), s.id, mergeKept(existing, d), index));
        mark(summary.widgetsUpdated, d.id);
      } else {
        updateInPlace(s.id, existing, d);
      }
    }
    const extra = P().screens[s.id]!.widgets.filter((w) => !wantIds.has(w.id)).map((w) => w.id);
    if (extra.length) {
      if (opts.removeMissing) { push(cmd.removeWidgets(P(), s.id, extra)); extra.forEach((id) => mark(summary.widgetsRemoved, id)); }
      else extra.forEach((id) => mark(summary.notInIr, id));
    }
    reorder(s.id, null, desiredWidgets.map((w) => w.id));
    if (commands.length > before) mark(summary.screensUpdated, s.id);
  }

  // ---- motions ------------------------------------------------------------------------------------
  for (const m of ir.motions) {
    const desired = Motion.parse(stripUndefined({
      id: m.id, name: m.name, kind: m.kind, direction: m.direction, durationMs: m.durationMs, easing: m.easing,
      tracks: m.tracks.map((t) => ({ target: t.target, property: t.property, keyframes: t.keyframes.map((k) => ({ t: k.t, value: k.value, easing: k.easing ?? 'linear' })) })),
      spriteAssetId: m.spriteAssetId,
    }));
    const existing = P().motions[m.id];
    if (!existing || !deepEqual(existing, desired)) { push(cmd.putMotion(desired)); mark(summary.motionsSaved, m.id); }
  }

  // ---- opaque Blender state --------------------------------------------------------------------------
  const prev = readBlenderSettings(P());
  const next: BlenderSettings = stripUndefined({
    scene: Object.keys(ir.blender).length ? ir.blender : prev.scene,
    screens: { ...(prev.screens ?? {}), ...screenBlocks },
    widgets: { ...(prev.widgets ?? {}), ...widgetBlocks },
    assets: { ...(prev.assets ?? {}), ...assetMeta },
  });
  for (const k of ['screens', 'widgets', 'assets'] as const) if (!Object.keys(next[k] ?? {}).length) delete next[k];
  const prevRaw = P().settings[BLENDER_SETTINGS_KEY];
  const hasNext = Object.keys(next).length > 0;
  if ((hasNext || prevRaw !== undefined) && !deepEqual(prevRaw ?? {}, next)) {
    push(cmd.setSetting(BLENDER_SETTINGS_KEY, next));
    summary.blenderStateChanged = true;
  }
  return { commands, summary, warnings };
}

/** The commands that make `project` match `ir` (see planIrImport for the summary and warnings). */
export function irToProjectCommands(ir: SceneIr, project: Project, opts: ImportOptions = {}): Command[] {
  return planIrImport(ir, project, opts).commands;
}

/** Concatenate commands (already valid in sequence) into ONE undo step. */
export function mergeCommands(commands: readonly Command[], label: string): Command {
  return { label, ops: commands.flatMap((c) => c.ops) };
}

// ---------------------------------------------------------------------------------------------
// Structural diff
// ---------------------------------------------------------------------------------------------

/** One structural difference found by `diffIr`. */
export interface IrChange {
  kind: 'added' | 'removed' | 'changed';
  entity: 'display' | 'screen' | 'widget' | 'component' | 'asset' | 'motion' | 'blender';
  id: string;
  screenId?: string;
  /** Dotted field for `changed`, e.g. "rect.x", "props.fill", "bindings.value", "order", "tracks[w1.x]". */
  field?: string;
  before?: unknown;
  after?: unknown;
}

/** Result of `diffIr`. */
export interface IrDiff {
  equal: boolean;
  changes: IrChange[];
  counts: { added: number; removed: number; changed: number };
  /** Screens whose pixels may differ (what the Twin has to refresh). */
  changedScreenIds: string[];
  /** True when `changes` was cut at `maxChanges`. */
  truncated: boolean;
}

/** Options for `diffIr`. */
export interface DiffOptions {
  /** Absolute tolerance for numbers (rects, keyframe times and values). Default 0. */
  tolerance?: number;
  /** Also compare the opaque `blender` blocks (default false: they are not part of the design). */
  includeBlender?: boolean;
  /** Ignore asset byte size / hash differences (default false). */
  ignoreAssetBytes?: boolean;
  maxChanges?: number;
}

interface FlatWidget { w: IrWidget; screenId: string; parent: string; order: number }

function flatWidgets(ir: SceneIr): Map<string, FlatWidget> {
  const out = new Map<string, FlatWidget>();
  const walk = (ws: readonly IrWidget[], screenId: string, parent: string) => {
    sortByZ(ws).forEach((w, order) => {
      out.set(w.id, { w, screenId, parent, order });
      if (w.children) walk(w.children, screenId, w.id);
    });
  };
  for (const s of ir.screens) walk(s.widgets, s.id, '');
  return out;
}

/**
 * Structural, id-based comparison of two IR documents. Ignores generator, provenance, diagnostics and
 * (by default) the opaque Blender blocks; layer order is compared as sibling order, not raw `z`.
 */
export function diffIr(a: SceneIr, b: SceneIr, opts: DiffOptions = {}): IrDiff {
  const tol = opts.tolerance ?? 0;
  const max = opts.maxChanges ?? 500;
  const changes: IrChange[] = [];
  const screens = new Set<string>();
  let truncated = false;
  const add = (c: IrChange) => {
    if (c.screenId) screens.add(c.screenId);
    if (changes.length >= max) { truncated = true; return; }
    changes.push(c);
  };
  const field = (entity: IrChange['entity'], id: string, name: string, before: unknown, after: unknown, screenId?: string) => {
    if (!deepEqual(before, after, tol)) add(stripUndefined({ kind: 'changed' as const, entity, id, screenId, field: name, before, after }));
  };
  const record = (entity: IrChange['entity'], id: string, prefix: string, x: Record<string, unknown> | undefined, y: Record<string, unknown> | undefined, screenId?: string) => {
    for (const k of new Set([...Object.keys(x ?? {}), ...Object.keys(y ?? {})])) field(entity, id, `${prefix}.${k}`, x?.[k], y?.[k], screenId);
  };

  for (const k of ['width', 'height', 'colorFormat'] as const) field('display', 'display', k, a.display[k], b.display[k]);

  // screens
  const sa = new Map(a.screens.map((s) => [s.id, s])), sb = new Map(b.screens.map((s) => [s.id, s]));
  for (const [id, s] of sa) {
    const t = sb.get(id);
    if (!t) { add({ kind: 'removed', entity: 'screen', id, screenId: id }); continue; }
    for (const k of ['name', 'kind', 'background', 'instrumentId', 'notes'] as const) field('screen', id, k, s[k], t[k], id);
    if (opts.includeBlender) field('screen', id, 'blender', s.blender ?? {}, t.blender ?? {}, id);
  }
  for (const id of sb.keys()) if (!sa.has(id)) add({ kind: 'added', entity: 'screen', id, screenId: id });

  // widgets
  const wa = flatWidgets(a), wb = flatWidgets(b);
  for (const [id, x] of wa) {
    const y = wb.get(id);
    if (!y) { if (sb.has(x.screenId)) add({ kind: 'removed', entity: 'widget', id, screenId: x.screenId }); continue; }
    const sid = y.screenId;
    if (x.screenId !== y.screenId) { screens.add(x.screenId); field('widget', id, 'screen', x.screenId, y.screenId, sid); }
    field('widget', id, 'parent', x.parent, y.parent, sid);
    field('widget', id, 'order', x.order, y.order, sid);
    for (const k of ['type', 'name', 'visible', 'locked', 'focusIndex', 'componentId'] as const) field('widget', id, k, x.w[k], y.w[k], sid);
    record('widget', id, 'rect', x.w.rect, y.w.rect, sid);
    record('widget', id, 'props', x.w.props, y.w.props, sid);
    record('widget', id, 'bindings', x.w.bindings, y.w.bindings, sid);
    if (opts.includeBlender) field('widget', id, 'blender', x.w.blender ?? {}, y.w.blender ?? {}, sid);
  }
  for (const [id, y] of wb) if (!wa.has(id) && sa.has(y.screenId)) add({ kind: 'added', entity: 'widget', id, screenId: y.screenId });

  // components
  const ca = new Map(a.components.map((c) => [c.id, c])), cb = new Map(b.components.map((c) => [c.id, c]));
  const normWidget = (w: IrWidget): unknown => ({ ...w, z: undefined, blender: opts.includeBlender ? w.blender : undefined, children: w.children ? sortByZ(w.children).map(normWidget) : undefined });
  for (const [id, c] of ca) {
    const d = cb.get(id);
    if (!d) { add({ kind: 'removed', entity: 'component', id }); continue; }
    field('component', id, 'name', c.name, d.name);
    field('component', id, 'root', normWidget(c.root), normWidget(d.root));
  }
  for (const id of cb.keys()) if (!ca.has(id)) add({ kind: 'added', entity: 'component', id });

  // assets
  const aa = new Map(a.assets.map((x) => [x.id, x])), ab = new Map(b.assets.map((x) => [x.id, x]));
  for (const [id, x] of aa) {
    const y = ab.get(id);
    if (!y) { add({ kind: 'removed', entity: 'asset', id }); continue; }
    const keys = ['name', 'kind', 'path', 'width', 'height', 'frames', 'targetFormat', 'role', ...(opts.ignoreAssetBytes ? [] : ['bytes', 'sha256'])] as const;
    for (const k of keys) field('asset', id, k, (x as any)[k], (y as any)[k]);
  }
  for (const id of ab.keys()) if (!aa.has(id)) add({ kind: 'added', entity: 'asset', id });

  // motions
  const ma = new Map(a.motions.map((m) => [m.id, m])), mb = new Map(b.motions.map((m) => [m.id, m]));
  const trackMap = (m: IrMotion) => new Map(m.tracks.map((t) => [`${t.target}.${t.property}`, t.keyframes.map((k) => ({ t: k.t, value: k.value, easing: k.easing ?? 'linear' }))]));
  for (const [id, m] of ma) {
    const n = mb.get(id);
    if (!n) { add({ kind: 'removed', entity: 'motion', id }); continue; }
    for (const k of ['name', 'kind', 'direction', 'durationMs', 'easing', 'spriteAssetId'] as const) field('motion', id, k, m[k], n[k]);
    const ta = trackMap(m), tb = trackMap(n);
    for (const k of new Set([...ta.keys(), ...tb.keys()])) field('motion', id, `tracks[${k}]`, ta.get(k), tb.get(k));
  }
  for (const id of mb.keys()) if (!ma.has(id)) add({ kind: 'added', entity: 'motion', id });

  if (opts.includeBlender) field('blender', 'scene', 'blender', a.blender, b.blender);

  const counts = { added: 0, removed: 0, changed: 0 };
  for (const c of changes) counts[c.kind]++;
  return { equal: changes.length === 0 && !truncated, changes, counts, changedScreenIds: [...screens].sort(), truncated };
}

// ---------------------------------------------------------------------------------------------
// Design validation (mirrors addon/fm1box_blender/validate.py)
// ---------------------------------------------------------------------------------------------

/** Options for `validateIr`. */
export interface ValidateOptions {
  assetByteBudget?: number;
}

/** Warnings an artist should see before the IR is imported: nothing here blocks the import. */
export function validateIr(ir: SceneIr, opts: ValidateOptions = {}): IrDiagnostic[] {
  const out: IrDiagnostic[] = [];
  const { width: W, height: H } = ir.display;
  const assets = new Map(ir.assets.map((a) => [a.id, a]));
  for (const s of ir.screens) {
    const focus = new Map<number, string>();
    const walk = (ws: readonly IrWidget[], ox: number, oy: number) => {
      for (const w of ws) {
        const x = ox + w.rect.x, y = oy + w.rect.y;
        if (![w.rect.x, w.rect.y, w.rect.w, w.rect.h].every(Number.isInteger)) {
          out.push({ code: 'non_integer_rect', severity: 'warning', target: w.id, message: `"${w.name}" on "${s.name}" has a non-integer rectangle (${w.rect.x}, ${w.rect.y}, ${w.rect.w}x${w.rect.h}); the device draws whole pixels.` });
        }
        if (w.rect.w <= 0 || w.rect.h <= 0) out.push({ code: 'empty_rect', severity: 'warning', target: w.id, message: `"${w.name}" on "${s.name}" has no area (${w.rect.w}x${w.rect.h}).` });
        else if (x + w.rect.w <= 0 || y + w.rect.h <= 0 || x >= W || y >= H) out.push({ code: 'off_screen', severity: 'warning', target: w.id, message: `"${w.name}" on "${s.name}" is completely outside the ${W}x${H} display.` });
        else if (x < 0 || y < 0 || x + w.rect.w > W || y + w.rect.h > H) out.push({ code: 'partly_off_screen', severity: 'warning', target: w.id, message: `"${w.name}" on "${s.name}" extends beyond the ${W}x${H} display and will be clipped.` });
        if (!(WIDGET_TYPES as readonly string[]).includes(w.type)) out.push({ code: 'unknown_widget_type', severity: 'warning', target: w.id, message: `"${w.name}" has unknown type "${w.type}" (will import as "custom").` });
        if (w.focusIndex != null) {
          const other = focus.get(w.focusIndex);
          if (other) out.push({ code: 'duplicate_focus', severity: 'warning', target: w.id, message: `"${w.name}" and widget ${other} on "${s.name}" share focus index ${w.focusIndex}.` });
          else focus.set(w.focusIndex, w.id);
        }
        for (const k of ASSET_PROP_KEYS) {
          const v = w.props[k];
          if (typeof v === 'string' && v && !assets.has(v)) out.push({ code: 'missing_asset', severity: 'warning', target: w.id, message: `"${w.name}" references asset ${v}, which is not in the IR.` });
        }
        if (w.children) walk(w.children, x, y);
      }
    };
    walk(s.widgets, 0, 0);
    const derived = focusOrderOf(s.widgets);
    if (s.focusOrder.length && !deepEqual(s.focusOrder, derived)) out.push({ code: 'focus_order_mismatch', severity: 'info', target: s.id, message: `Screen "${s.name}": focusOrder disagrees with the widgets' focusIndex values; focusIndex wins.` });
  }
  const budget = opts.assetByteBudget ?? ir.limits.assetByteBudget;
  let total = 0;
  for (const a of ir.assets) {
    const bytes = estimateAssetBytes(a);
    if (bytes == null) continue;
    total += bytes;
    if (budget && bytes > budget) out.push({ code: 'asset_over_budget', severity: 'warning', target: a.id, message: `Asset "${a.name}" needs ${bytes} bytes as ${a.targetFormat}, more than the whole asset budget (${budget} bytes).` });
  }
  if (budget && total > budget) out.push({ code: 'assets_over_budget', severity: 'warning', message: `Assets need ${total} bytes on the device, over the budget of ${budget} bytes.` });
  for (const m of ir.motions) {
    for (const t of m.tracks) {
      if (t.keyframes.some((k) => k.t < 0 || k.t > m.durationMs)) out.push({ code: 'keyframe_out_of_range', severity: 'warning', target: m.id, message: `Motion "${m.name}": a keyframe of ${t.target}.${t.property} lies outside 0..${m.durationMs} ms.` });
    }
  }
  return out;
}

/** Counts for tool results (small models read these). */
export function summarizeIr(ir: SceneIr): { irVersion: number; source: string; screens: number; widgets: number; components: number; assets: number; renderedAssets: number; motions: number; tracks: number; diagnostics: number } {
  return {
    irVersion: ir.irVersion, source: ir.provenance.source,
    screens: ir.screens.length, widgets: ir.screens.reduce((n, s) => n + flattenIrWidgets(s.widgets).length, 0),
    components: ir.components.length, assets: ir.assets.length, renderedAssets: ir.assets.filter((a) => a.role === 'rendered').length,
    motions: ir.motions.length, tracks: ir.motions.reduce((n, m) => n + m.tracks.length, 0), diagnostics: ir.diagnostics.length,
  };
}

/** Stable JSON text (2-space, trailing newline) — what both sides write to the exchange directory. */
export function serializeIr(ir: SceneIr): string {
  return `${JSON.stringify(ir, null, 2)}\n`;
}

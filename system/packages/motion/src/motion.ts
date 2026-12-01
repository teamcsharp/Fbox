/**
 * Transition engine: presets, track sampling and the RGB565 compositor.
 *
 * Model conventions (the project schema leaves these open, so they are fixed here and in the C runtime):
 *   - `Keyframe.t` is in MILLISECONDS from the start of the motion (0 .. durationMs), rounded to integers.
 *   - `Keyframe.easing` shapes the segment from that keyframe to the NEXT one (CSS semantics).
 *   - Track values are integers (int16 on the device). `opacity` is 0..255 and is quantised to 33 levels
 *     (0..32) when blending; positions/clips/scroll are pixels; `frame` is a sprite frame index.
 *   - Track targets: "from" (outgoing screen), "to" (incoming screen), "sprite" (the motion's sprite
 *     asset, drawn centred on top) or a widget id (re-rendered by the screen renderer with overrides).
 *   - Layer clip rectangles and scroll offsets are in LAYER-LOCAL coordinates (before x/y translation);
 *     scroll wraps around inside the layer.
 *   - Layers are composited back-to-front: background colour, `from`, `to`, `sprite`.
 *
 * Every output pixel depends only on its own row of each layer, so a frame can be produced one band at
 * a time (`renderTransitionBand`) — which is the only way the FM-1 firmware can draw (it has a
 * 240x16 band buffer and no full framebuffer).
 */
import type { Easing, Motion, MotionTrack, Project, Widget } from '@fm1box/project-model';
import { clampTrackValue, easeQ15, lerpQ15, MAX_MOTION_MS, timeToQ15 } from './easing';

export type MotionProperty = MotionTrack['property'];
export type MotionKind = Motion['kind'];
export type MotionDirection = Motion['direction'];

/** Order is the numeric property id stored in the generated C tables. Keep in sync with fm1box_flow.h. */
export const MOTION_PROPERTIES: readonly MotionProperty[] = [
  'x', 'y', 'w', 'h', 'opacity', 'clipX', 'clipY', 'clipW', 'clipH', 'frame', 'scrollX', 'scrollY',
];
export const MOTION_KINDS: readonly MotionKind[] = ['none', 'slide', 'fade', 'wipe', 'scroll', 'sprite', 'custom'];
export const MOTION_DIRECTIONS: readonly MotionDirection[] = ['left', 'right', 'up', 'down'];
/** Reserved track targets (order = numeric target id in the C tables; anything else is a widget id). */
export const LAYER_TARGETS = ['from', 'to', 'sprite'] as const;
export type LayerTarget = (typeof LAYER_TARGETS)[number];
export const MAX_KEYFRAMES_PER_TRACK = 255;

/** Properties a track may animate on a widget: its rectangle (Widget.x/y/w/h) and its `frame` prop. */
export const WIDGET_TRACK_PROPERTIES = ['x', 'y', 'w', 'h', 'frame'] as const;

export interface MotionEnv {
  /** Display size in pixels. */
  width: number;
  height: number;
  /** Geometry of the motion's sprite asset, when it has one and its size is known. */
  sprite?: { frames: number; width: number; height: number };
  /**
   * Why `sprite` is absent although the motion names a sprite asset whose size is known: the sheet cannot be
   * split into equal frames (its height does not divide by its frame count). checkMotion reports it as
   * `sprite_invalid_sheet` instead of the generic `sprite_missing`.
   */
  spriteSheetError?: string;
}

export interface LayerState {
  x: number;
  y: number;
  /** Present for completeness; layers cannot be scaled (see checkMotion: layer_scale_unsupported). */
  w: number;
  h: number;
  /** 0..255 */
  opacity: number;
  clipX: number;
  clipY: number;
  clipW: number;
  clipH: number;
  frame: number;
  scrollX: number;
  scrollY: number;
}

export type WidgetOverrides = Record<string, Partial<Record<MotionProperty, number>>>;

export interface MotionSample {
  /** Sample time clamped to 0..durationMs. */
  tMs: number;
  durationMs: number;
  done: boolean;
  layers: { from: LayerState; to: LayerState; sprite: LayerState };
  /** Sampled values of tracks that target widget ids. */
  widgets: WidgetOverrides;
}

export function isLayerTarget(target: string): target is LayerTarget {
  return target === 'from' || target === 'to' || target === 'sprite';
}

/** Effective duration in whole milliseconds (0 for a cut). */
export function motionDuration(motion: Pick<Motion, 'kind' | 'durationMs' | 'tracks'>): number {
  if (motion.kind === 'none' && motion.tracks.length === 0) return 0;
  const d = Math.round(Number.isFinite(motion.durationMs) ? motion.durationMs : 0);
  return d < 0 ? 0 : d > MAX_MOTION_MS ? MAX_MOTION_MS : d;
}

/** Sort keyframes by time (stable), round/clamp times into 0..duration and values into int16. */
export function normalizeTracks(tracks: readonly MotionTrack[], durationMs: number): MotionTrack[] {
  const out: MotionTrack[] = [];
  for (const tr of tracks) {
    if (!tr.keyframes || tr.keyframes.length === 0) continue;
    const keyframes = tr.keyframes
      .map((k, i) => ({
        t: Math.min(durationMs, Math.max(0, Math.round(Number.isFinite(k.t) ? k.t : 0))),
        value: clampTrackValue(k.value),
        easing: (k.easing ?? 'linear') as Easing,
        i,
      }))
      .sort((a, b) => a.t - b.t || a.i - b.i)
      .map(({ t, value, easing }) => ({ t, value, easing }));
    out.push({ target: tr.target, property: tr.property, keyframes });
  }
  return out;
}

function ramp(target: string, property: MotionProperty, a: number, b: number, d: number, easing: Easing): MotionTrack {
  return { target, property, keyframes: [{ t: 0, value: a, easing }, { t: d, value: b, easing: 'linear' }] };
}

/**
 * Expand a motion into explicit tracks, so every preset can be inspected and edited in the timeline and
 * the firmware only ever interprets tracks. Explicit `motion.tracks` win over the kind/direction preset.
 *
 * Presets ("direction" = the way the content/reveal edge travels):
 *   none    no tracks (the incoming screen simply replaces the outgoing one)
 *   slide   COVER: `to` slides in over a stationary `from`
 *   scroll  PUSH: `from` and `to` move together like one strip
 *   fade    cross-fade: `to` opacity 0 -> 255 over `from`
 *   wipe    `to` is revealed by a moving clip edge; nothing moves
 *   sprite  sprite frames 0..N-1 play centred on top; the screen underneath cuts from/to at the midpoint
 *   custom  only explicit tracks
 */
export function motionToTracks(motion: Motion, env: MotionEnv): MotionTrack[] {
  const d = motionDuration(motion);
  if (motion.tracks.length > 0) return normalizeTracks(motion.tracks, d);
  const { width: W, height: H } = env;
  const e = motion.easing ?? 'linear';
  const dir = motion.direction ?? 'left';
  switch (motion.kind) {
    case 'slide':
      if (dir === 'left') return [ramp('to', 'x', W, 0, d, e)];
      if (dir === 'right') return [ramp('to', 'x', -W, 0, d, e)];
      if (dir === 'up') return [ramp('to', 'y', H, 0, d, e)];
      return [ramp('to', 'y', -H, 0, d, e)];
    case 'scroll':
      if (dir === 'left') return [ramp('from', 'x', 0, -W, d, e), ramp('to', 'x', W, 0, d, e)];
      if (dir === 'right') return [ramp('from', 'x', 0, W, d, e), ramp('to', 'x', -W, 0, d, e)];
      if (dir === 'up') return [ramp('from', 'y', 0, -H, d, e), ramp('to', 'y', H, 0, d, e)];
      return [ramp('from', 'y', 0, H, d, e), ramp('to', 'y', -H, 0, d, e)];
    case 'fade':
      return [ramp('to', 'opacity', 0, 255, d, e)];
    case 'wipe':
      if (dir === 'left') return [ramp('to', 'clipX', W, 0, d, e)];
      if (dir === 'right') return [ramp('to', 'clipW', 0, W, d, e)];
      if (dir === 'up') return [ramp('to', 'clipY', H, 0, d, e)];
      return [ramp('to', 'clipH', 0, H, d, e)];
    case 'sprite': {
      const frames = Math.max(1, env.sprite?.frames ?? 1);
      const mid = Math.round(d / 2);
      return [
        ramp('sprite', 'frame', 0, frames - 1, d, e),
        { target: 'from', property: 'opacity', keyframes: [{ t: 0, value: 255, easing: 'step' }, { t: mid, value: 0, easing: 'linear' }] },
        { target: 'to', property: 'opacity', keyframes: [{ t: 0, value: 0, easing: 'step' }, { t: mid, value: 255, easing: 'linear' }] },
      ];
    }
    case 'none':
    case 'custom':
    default:
      return [];
  }
}

/** Value of one (normalised) track at `tMs`; undefined for an empty track. */
export function sampleTrack(track: MotionTrack, tMs: number): number | undefined {
  const k = track.keyframes;
  const n = k.length;
  if (n === 0) return undefined;
  if (tMs < k[0]!.t) return k[0]!.value;
  if (tMs >= k[n - 1]!.t) return k[n - 1]!.value;
  let i = 0;
  while (i + 1 < n && k[i + 1]!.t <= tMs) i++;
  const a = k[i]!;
  const b = k[i + 1]!;
  const u = timeToQ15(tMs - a.t, b.t - a.t);
  return lerpQ15(a.value, b.value, easeQ15(a.easing ?? 'linear', u));
}

function defaultLayer(w: number, h: number): LayerState {
  return { x: 0, y: 0, w, h, opacity: 255, clipX: 0, clipY: 0, clipW: w, clipH: h, frame: 0, scrollX: 0, scrollY: 0 };
}

/** Sample already-expanded tracks (see motionToTracks). Later tracks override earlier ones on the same target/property. */
export function sampleTracks(tracks: readonly MotionTrack[], tMs: number, durationMs: number, env: MotionEnv): MotionSample {
  const t = Math.min(durationMs, Math.max(0, Math.floor(Number.isFinite(tMs) ? tMs : 0)));
  const sw = env.sprite?.width ?? 0;
  const sh = env.sprite?.height ?? 0;
  const layers = { from: defaultLayer(env.width, env.height), to: defaultLayer(env.width, env.height), sprite: defaultLayer(sw, sh) };
  const widgets: WidgetOverrides = {};
  for (const tr of tracks) {
    const v = sampleTrack(tr, t);
    if (v === undefined) continue;
    if (isLayerTarget(tr.target)) layers[tr.target][tr.property] = v;
    else (widgets[tr.target] ??= {})[tr.property] = v;
  }
  return { tMs: t, durationMs, done: t >= durationMs, layers, widgets };
}

/** Layer transforms and widget overrides of a motion at `tMs`. */
export function sampleMotion(motion: Motion, tMs: number, env: MotionEnv): MotionSample {
  return sampleTracks(motionToTracks(motion, env), tMs, motionDuration(motion), env);
}

/** What a motion needs from its host in order to be drawn. */
export function motionRequirements(motion: Motion, env: MotionEnv): { widgetTargets: string[]; sprite: boolean } {
  const tracks = motionToTracks(motion, env);
  const widgetTargets: string[] = [];
  let sprite = false;
  for (const tr of tracks) {
    if (tr.target === 'sprite') sprite = true;
    else if (!isLayerTarget(tr.target) && !widgetTargets.includes(tr.target)) widgetTargets.push(tr.target);
  }
  return { widgetTargets, sprite };
}

/**
 * Apply sampled widget-track values to one screen: x/y/w/h replace the widget rectangle, `frame`
 * replaces `props.frame`. Returns the same project when nothing on that screen is animated;
 * otherwise a copy that shares everything untouched (so renderers can cache by identity).
 */
export function applyWidgetOverrides(project: Project, screenId: string, overrides: WidgetOverrides): Project {
  const screen = project.screens[screenId];
  if (!screen || Object.keys(overrides).length === 0) return project;
  const patch = (widgets: Widget[]): Widget[] => {
    let changed = false;
    const next = widgets.map((w) => {
      let out = w;
      const o = Object.prototype.hasOwnProperty.call(overrides, w.id) ? overrides[w.id] : undefined;
      if (o) {
        out = { ...w };
        for (const k of ['x', 'y', 'w', 'h'] as const) if (o[k] !== undefined) out[k] = o[k]!;
        if (o.frame !== undefined) out.props = { ...w.props, frame: o.frame };
      }
      if (w.children) {
        const kids = patch(w.children);
        if (kids !== w.children) out = { ...out, children: kids };
      }
      if (out !== w) changed = true;
      return out;
    });
    return changed ? next : widgets;
  };
  const widgets = patch(screen.widgets);
  if (widgets === screen.widgets) return project;
  return { ...project, screens: { ...project.screens, [screenId]: { ...screen, widgets } } };
}

// ---------------------------------------------------------------------------------------------
// Static checks
// ---------------------------------------------------------------------------------------------

/** One problem checkMotion found; `code` is stable for tools and tests, `message` is for people. */
export interface MotionFinding {
  severity: 'error' | 'warning';
  code:
    | 'layer_scale_unsupported' | 'duration_too_long' | 'too_many_keyframes' | 'sprite_missing' | 'sprite_invalid_sheet'
    | 'opacity_out_of_range' | 'opacity_looks_normalised' | 'keyframe_outside_duration' | 'value_clamped'
    | 'end_state_mismatch' | 'duplicate_track' | 'frame_out_of_range' | 'empty_custom' | 'widget_property_unsupported';
  message: string;
  track?: number;
}

/** Problems a motion would have on the target. Errors mean "cannot be built as authored". */
export function checkMotion(motion: Motion, env: MotionEnv): MotionFinding[] {
  const out: MotionFinding[] = [];
  const d = motionDuration(motion);
  if (motion.durationMs > MAX_MOTION_MS) {
    out.push({ severity: 'error', code: 'duration_too_long', message: `Duration ${motion.durationMs} ms exceeds the ${MAX_MOTION_MS} ms limit of the fixed-point timeline.` });
  }
  if (motion.kind === 'custom' && motion.tracks.length === 0) {
    out.push({ severity: 'warning', code: 'empty_custom', message: 'Custom motion has no tracks: it behaves like a cut that lasts for its duration.' });
  }
  const seen = new Set<string>();
  motion.tracks.forEach((tr, i) => {
    const key = `${tr.target}\u0000${tr.property}`;
    if (seen.has(key)) out.push({ severity: 'warning', code: 'duplicate_track', track: i, message: `More than one track animates ${tr.target}.${tr.property}; the later one wins.` });
    seen.add(key);
    if (tr.keyframes.length > MAX_KEYFRAMES_PER_TRACK) {
      out.push({ severity: 'error', code: 'too_many_keyframes', track: i, message: `Track ${tr.target}.${tr.property} has ${tr.keyframes.length} keyframes (limit ${MAX_KEYFRAMES_PER_TRACK}).` });
    }
    if (tr.keyframes.some((k) => k.t < 0 || k.t > d)) {
      out.push({ severity: 'warning', code: 'keyframe_outside_duration', track: i, message: `Track ${tr.target}.${tr.property} has keyframes outside 0..${d} ms; they are clamped.` });
    }
    if (tr.keyframes.some((k) => clampTrackValue(k.value) !== k.value)) {
      out.push({ severity: 'warning', code: 'value_clamped', track: i, message: `Track ${tr.target}.${tr.property} has non-integer or out-of-range values; the device stores 16-bit integers.` });
    }
    if (tr.property === 'opacity' && tr.keyframes.length > 0) {
      const vals = tr.keyframes.map((k) => k.value);
      if (vals.some((v) => v < 0 || v > 255)) {
        out.push({ severity: 'warning', code: 'opacity_out_of_range', track: i, message: `Opacity on ${tr.target} must be 0..255.` });
      } else if (vals.every((v) => v <= 1) && vals.some((v) => v > 0)) {
        out.push({ severity: 'warning', code: 'opacity_looks_normalised', track: i, message: `Opacity on ${tr.target} only uses 0..1 — opacity is 0..255 here, so this layer stays invisible.` });
      }
    }
    if (!isLayerTarget(tr.target) && !(WIDGET_TRACK_PROPERTIES as readonly string[]).includes(tr.property)) {
      out.push({ severity: 'error', code: 'widget_property_unsupported', track: i, message: `Track ${tr.target}.${tr.property}: widgets can only animate ${WIDGET_TRACK_PROPERTIES.join(', ')} (the screen renderer has no per-widget ${tr.property}). Animate the whole screen layer ("from"/"to") instead.` });
    }
    if (isLayerTarget(tr.target) && (tr.property === 'w' || tr.property === 'h')) {
      out.push({ severity: 'error', code: 'layer_scale_unsupported', track: i, message: `Track ${tr.target}.${tr.property} would scale a whole layer; the device has no scaler. Use clipW/clipH (reveal) or x/y (move).` });
    }
  });
  const tracks = motionToTracks(motion, env);
  const usesSprite = motion.kind === 'sprite' && motion.tracks.length === 0 ? true : tracks.some((tr) => tr.target === 'sprite');
  if (usesSprite) {
    if (!env.sprite && env.spriteSheetError) {
      out.push({ severity: 'error', code: 'sprite_invalid_sheet', message: env.spriteSheetError });
    } else if (!env.sprite || env.sprite.frames < 1 || env.sprite.width < 1 || env.sprite.height < 1) {
      out.push({ severity: 'error', code: 'sprite_missing', message: 'This motion draws a sprite but has no sprite asset with known frame count and size.' });
    } else {
      const frames = env.sprite.frames;
      tracks.forEach((tr, i) => {
        if (tr.target === 'sprite' && tr.property === 'frame' && tr.keyframes.some((k) => k.value < 0 || k.value >= frames)) {
          out.push({ severity: 'warning', code: 'frame_out_of_range', track: i, message: `Sprite frame keyframes outside 0..${frames - 1} are clamped.` });
        }
      });
    }
  }
  const end = sampleTracks(tracks, d, d, env).layers.to;
  const covers = end.x === 0 && end.y === 0 && end.opacity >= 252 && end.clipX <= 0 && end.clipY <= 0
    && end.clipX + end.clipW >= env.width && end.clipY + end.clipH >= env.height && end.scrollX === 0 && end.scrollY === 0;
  if (!covers) {
    out.push({ severity: 'warning', code: 'end_state_mismatch', message: 'The incoming screen is not fully in place at the end of the motion; there will be a visible jump when the transition completes.' });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Pixels
// ---------------------------------------------------------------------------------------------

export function rgb565(r: number, g: number, b: number): number {
  return (((r & 0xff) >> 3) << 11) | (((g & 0xff) >> 2) << 5) | ((b & 0xff) >> 3);
}

/** "#rgb" / "#rrggbb" to RGB565; null when the text is not a hex colour. */
export function parseColor565(text: string): number | null {
  const m = /^#?([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.exec(text.trim());
  if (!m) return null;
  let hex = m[1]!;
  if (hex.length === 3) hex = hex[0]! + hex[0]! + hex[1]! + hex[1]! + hex[2]! + hex[2]!;
  const n = parseInt(hex, 16);
  return rgb565((n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff);
}

export function solidFrame(color565: number, width: number, height: number): Uint16Array {
  return new Uint16Array(width * height).fill(color565 & 0xffff);
}

/**
 * A deterministic, clearly synthetic RGB565 test image (gradient + 8 px checker; differs per seed).
 * Used where no rendered screen is available (tool test frames, labelled placeholders, tests).
 */
export function testPatternFrame(seed: number, width: number, height: number): Uint16Array {
  const out = new Uint16Array(width * height);
  const wd = Math.max(1, width - 1);
  const hd = Math.max(1, height - 1);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const r = (x * 31 / wd + seed * 7) & 31;
      const g = ((y * 63 / hd) ^ (seed * 21)) & 63;
      const b = ((((x >> 3) ^ (y >> 3)) & 1) * 31 + seed * 3) & 31;
      out[y * width + x] = (r << 11) | (g << 5) | b;
    }
  }
  return out;
}

/** Expand RGB565 to RGBA8888 (for a canvas ImageData or a PNG). `out` must hold 4 bytes per pixel. */
export function rgb565ToRgba(pixels: Uint16Array, out: Uint8ClampedArray | Uint8Array): void {
  for (let i = 0, o = 0; i < pixels.length; i++, o += 4) {
    const c = pixels[i]!;
    const r = c >> 11;
    const g = (c >> 5) & 0x3f;
    const b = c & 0x1f;
    out[o] = (r << 3) | (r >> 2);
    out[o + 1] = (g << 2) | (g >> 4);
    out[o + 2] = (b << 3) | (b >> 2);
    out[o + 3] = 255;
  }
}

/** FNV-1a (32-bit) over the pixel words, as 8 hex digits — a stable fingerprint for golden tests and reports. */
export function hashFrame(pixels: Uint16Array): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < pixels.length; i++) {
    const c = pixels[i]!;
    h = Math.imul(h ^ (c & 0xff), 0x01000193);
    h = Math.imul(h ^ (c >> 8), 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

/** 0..255 opacity to the 0..32 blend level used on the device. */
export function opacityToA5(opacity: number): number {
  const o = opacity < 0 ? 0 : opacity > 255 ? 255 : opacity | 0;
  return (o + 4) >> 3;
}

/**
 * Blend `fg` over `bg` with a 0..32 alpha: both pixels are spread to 0x07E0F81F so the three channels
 * are scaled with two multiplies; every intermediate fits in an unsigned 32-bit integer.
 * `fm1box_blend565` in C is the same expression.
 */
export function blend565(fg: number, bg: number, a5: number): number {
  if (a5 <= 0) return bg;
  if (a5 >= 32) return fg;
  const f = ((fg | (fg << 16)) >>> 0) & 0x07e0f81f;
  const b = ((bg | (bg << 16)) >>> 0) & 0x07e0f81f;
  const m = (((f * a5 + b * (32 - a5)) >>> 5) & 0x07e0f81f) >>> 0;
  return (m | (m >>> 16)) & 0xffff;
}

// ---------------------------------------------------------------------------------------------
// Compositor
// ---------------------------------------------------------------------------------------------

/** A full RGB565 frame (width x height), or a provider that renders it with widget overrides applied. */
export type FrameInput = Uint16Array | ((overrides: WidgetOverrides) => Uint16Array);

/** Sprite frames stacked vertically: frame i occupies rows i*height .. (i+1)*height - 1. */
export interface SpriteSheet {
  width: number;
  height: number;
  frames: number;
  pixels: Uint16Array;
  /** Optional colour key: pixels with this RGB565 value are not drawn. */
  transparentKey?: number;
}

/** The parts of a converted image asset (canvas `RasterImage`) that a sprite sheet is built from. */
export interface SpriteRaster {
  w: number;
  h: number;
  format: 'rgb565' | 'mono1';
  data: Uint16Array | Uint8Array;
  /** RGB565 colour key of transparent pixels, or -1. */
  key: number;
}

/**
 * Sprite sheet from a converted image asset whose frames are stacked vertically (the layout
 * screen.importImage stores). Null when the image is not RGB565 or does not have the size `frame` implies.
 */
export function spriteSheetFromRaster(img: SpriteRaster, frame: { width: number; height: number; frames: number }): SpriteSheet | null {
  if (img.format !== 'rgb565' || !(img.data instanceof Uint16Array)) return null;
  if (img.w !== frame.width || img.h !== frame.height * frame.frames || img.data.length !== img.w * img.h) return null;
  return { width: frame.width, height: frame.height, frames: frame.frames, pixels: img.data, ...(img.key >= 0 ? { transparentKey: img.key } : {}) };
}

export interface TransitionFrameInput {
  from: FrameInput;
  to: FrameInput;
  motion: Motion;
  tMs: number;
  width: number;
  height: number;
  /** RGB565 colour shown where no layer covers the display (default black). */
  background?: number;
  sprite?: SpriteSheet;
  /** Tracks that target widget ids need frame PROVIDERS; with plain frames: 'error' (default) throws, 'ignore' skips them. */
  widgetTracks?: 'error' | 'ignore';
  /** Pre-expanded tracks (motionToTracks) to avoid re-expanding the preset on every frame. */
  tracks?: readonly MotionTrack[];
}

export interface TransitionBandInput extends TransitionFrameInput {
  /** First display row of the band and its height in rows. */
  bandY: number;
  bandRows: number;
}

interface PixelLayer {
  px: Uint16Array;
  /** offset of the layer's first pixel inside `px` (sprite frame selection) */
  base: number;
  w: number;
  h: number;
  st: LayerState;
  a5: number;
  key: number;
}

interface Prepared {
  width: number;
  height: number;
  background: number;
  layers: PixelLayer[];
}

function envOf(input: TransitionFrameInput): MotionEnv {
  return {
    width: input.width,
    height: input.height,
    sprite: input.sprite ? { frames: input.sprite.frames, width: input.sprite.width, height: input.sprite.height } : undefined,
  };
}

function prepare(input: TransitionFrameInput): Prepared {
  const { width, height } = input;
  if (!(width > 0) || !(height > 0)) throw new Error('renderTransitionFrame: width and height must be positive');
  const env = envOf(input);
  const tracks = input.tracks ?? motionToTracks(input.motion, env);
  const sample = sampleTracks(tracks, input.tMs, motionDuration(input.motion), env);
  const hasWidgetTracks = Object.keys(sample.widgets).length > 0;
  const resolve = (src: FrameInput, name: string): Uint16Array => {
    let px: Uint16Array;
    if (typeof src === 'function') px = src(sample.widgets);
    else {
      if (hasWidgetTracks && (input.widgetTracks ?? 'error') === 'error') {
        throw new Error(
          `Motion "${input.motion.id}" animates widgets (${Object.keys(sample.widgets).join(', ')}) but "${name}" is a static frame. ` +
          'Pass a frame provider that re-renders the screen with the overrides, or set widgetTracks: "ignore".',
        );
      }
      px = src;
    }
    if (px.length !== width * height) throw new Error(`renderTransitionFrame: "${name}" frame has ${px.length} pixels, expected ${width}x${height} = ${width * height}`);
    return px;
  };
  const layers: PixelLayer[] = [];
  const fromPx = resolve(input.from, 'from');
  const toPx = resolve(input.to, 'to');
  layers.push({ px: fromPx, base: 0, w: width, h: height, st: sample.layers.from, a5: opacityToA5(sample.layers.from.opacity), key: -1 });
  layers.push({ px: toPx, base: 0, w: width, h: height, st: sample.layers.to, a5: opacityToA5(sample.layers.to.opacity), key: -1 });
  const usesSprite = tracks.some((tr) => tr.target === 'sprite');
  if (usesSprite) {
    const sp = input.sprite;
    if (!sp) throw new Error(`Motion "${input.motion.id}" draws a sprite but no sprite sheet was supplied to the compositor.`);
    if (sp.frames < 1 || sp.pixels.length < sp.width * sp.height * sp.frames) throw new Error('renderTransitionFrame: sprite sheet is smaller than width x height x frames');
    const st = { ...sample.layers.sprite };
    const frame = Math.min(sp.frames - 1, Math.max(0, st.frame));
    // sprite x/y are offsets from the centred position
    st.x += (width - sp.width) >> 1;
    st.y += (height - sp.height) >> 1;
    layers.push({ px: sp.pixels, base: frame * sp.width * sp.height, w: sp.width, h: sp.height, st, a5: opacityToA5(st.opacity), key: sp.transparentKey ?? -1 });
  }
  return { width, height, background: (input.background ?? 0) & 0xffff, layers };
}

const wrap = (v: number, m: number): number => ((v % m) + m) % m;

/** Composite display rows [y0, y0 + rows) into `out` starting at `outOffset`. Rows are independent of each other. */
function compositeRows(p: Prepared, y0: number, rows: number, out: Uint16Array, outOffset: number): void {
  const W = p.width;
  for (let r = 0; r < rows; r++) {
    const py = y0 + r;
    const o = outOffset + r * W;
    out.fill(p.background, o, o + W);
    if (py < 0 || py >= p.height) continue;
    for (const L of p.layers) {
      if (L.a5 === 0 || L.w <= 0 || L.h <= 0) continue;
      const st = L.st;
      const ly = py - st.y;
      if (ly < 0 || ly >= L.h || ly < st.clipY || ly >= st.clipY + st.clipH) continue;
      // visible span in layer-local x
      let lx0 = Math.max(0, st.clipX, -st.x);
      let lx1 = Math.min(L.w, st.clipX + st.clipW, W - st.x);
      if (lx1 <= lx0) continue;
      const row = L.base + wrap(ly + st.scrollY, L.h) * L.w;
      const sx = st.scrollX;
      const dst = o + st.x;
      if (L.a5 === 32 && L.key < 0 && sx === 0) {
        out.set(L.px.subarray(row + lx0, row + lx1), dst + lx0);
        continue;
      }
      for (let lx = lx0; lx < lx1; lx++) {
        const c = L.px[row + (sx === 0 ? lx : wrap(lx + sx, L.w))]!;
        if (c === L.key) continue;
        out[dst + lx] = L.a5 === 32 ? c : blend565(c, out[dst + lx]!, L.a5);
      }
    }
  }
}

/** Composite one full frame of a transition. Pass `out` to reuse a buffer (width x height). */
export function renderTransitionFrame(input: TransitionFrameInput, out?: Uint16Array): Uint16Array {
  const p = prepare(input);
  const target = out ?? new Uint16Array(p.width * p.height);
  if (target.length < p.width * p.height) throw new Error('renderTransitionFrame: output buffer is too small');
  compositeRows(p, 0, p.height, target, 0);
  return target;
}

/**
 * Composite one band (rows bandY .. bandY + bandRows - 1). The pixels are identical to the same rows of
 * `renderTransitionFrame`; rows past the bottom of the display are filled with the background colour.
 */
export function renderTransitionBand(input: TransitionBandInput, out?: Uint16Array): Uint16Array {
  const p = prepare(input);
  const rows = Math.max(0, Math.floor(input.bandRows));
  const target = out ?? new Uint16Array(p.width * rows);
  if (target.length < p.width * rows) throw new Error('renderTransitionBand: output buffer is too small');
  compositeRows(p, Math.floor(input.bandY), rows, target, 0);
  return target;
}

/** Create a motion from a preset with sensible defaults. */
export function createPresetMotion(
  id: string, kind: MotionKind,
  opts: { name?: string; direction?: MotionDirection; durationMs?: number; easing?: Easing; spriteAssetId?: string } = {},
): Motion {
  const direction = opts.direction ?? 'left';
  const directional = kind === 'slide' || kind === 'wipe' || kind === 'scroll';
  return {
    id,
    name: opts.name ?? (directional ? `${kind} ${direction}` : kind),
    kind,
    direction,
    durationMs: opts.durationMs ?? (kind === 'none' ? 0 : 200),
    easing: opts.easing ?? (kind === 'fade' || kind === 'sprite' ? 'linear' : 'easeInOut'),
    tracks: [],
    ...(opts.spriteAssetId ? { spriteAssetId: opts.spriteAssetId } : {}),
  };
}

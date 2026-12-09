/**
 * Screen compiler: project Screen -> ScreenTemplate (static ops + binding slots + patches) -> DisplayList.
 *
 * Dynamic (bindable) properties never change the op structure. A widget is rendered with each dynamic
 * prop at 0 and at 1; the per-argument difference becomes a patch `arg += delta * slot / 65536`. The
 * editor preview, the PNG renderer and the C runtime all resolve the same template with the same integer
 * rule, so a bound screen looks the same everywhere for the same slot values.
 */
import { displayGeometry, getHardwareProfile, type Binding, type Project, type Widget } from '@fm1box/project-model';
import { hexToRgb565 } from './color';
import { encodeOps, opArgs, scaleQ16, sinQ14, TURN, withOpArg, type DisplayList, type Op, type RasterImage } from './displaylist';
import { FONTS, fontRomBytes } from './fonts';
import { bandsForRect, type Rect } from './raster';
import { builtinIcon, coerceProps, getWidgetDef, waveShape, type WidgetDef, type WidgetRenderCtx } from './widgets';

/**
 * Rows per band of the firmware's band renderer: 240 x 16 pixels (7,680 bytes), FM1_SCREEN_DMA_PIXELS.
 * Evidence: m-vave/fm1_open app/screen.c:33-35,44 and sdk/include/fm1.h:131-139 (verified-source), see
 * docs/discovery/hardware-and-toolchain.md §2.1. Override per project with settings["display.bandRows"].
 */
export const DEFAULT_BAND_ROWS = 16;

export interface ScreenGeometry { width: number; height: number; colorFormat: string; bandRows: number }

/** Display geometry from the project's hardware profile (throws when the profile does not establish it). */
export function screenGeometry(project: Pick<Project, 'hardwareProfileId' | 'settings'>): ScreenGeometry {
  const g = displayGeometry(getHardwareProfile(project.hardwareProfileId));
  const override = project.settings?.['display.bandRows'];
  const bandRows = typeof override === 'number' && override >= 1 ? Math.floor(override) : DEFAULT_BAND_ROWS;
  return { width: g.width, height: g.height, colorFormat: g.colorFormat, bandRows };
}

// ---------------------------------------------------------------------------------------------
// Environment and binding sources
// ---------------------------------------------------------------------------------------------

export type SourceValues = Partial<Record<Binding['source'], Record<string, number | ArrayLike<number>>>>;

export interface RenderEnv {
  /** Live values by source and ref, e.g. { param: { "g1.cutoff": 440 }, midi: { "cc:74": 64 } }. */
  values?: SourceValues;
  /** Decoded image assets by asset id. */
  assets?: Record<string, RasterImage>;
  timeMs?: number;
  /** Ignore `values` and animate every bound property over its full range (editor "simulate" mode). */
  simulate?: boolean;
}

const MIDI_RE = /^(cc:(\d{1,3})|note|velocity|aftertouch|program|pitchbend|clock|gate)$/;

/** Natural range of a binding source (used when the binding has no explicit map). */
export function sourceRange(b: Binding, project: Project): [number, number] {
  switch (b.source) {
    case 'param': {
      const p = findParam(project, b.ref);
      return p ? [p.min, p.max] : [0, 1];
    }
    case 'midi': return b.ref === 'pitchbend' ? [-8192, 8191] : b.ref === 'gate' || b.ref === 'clock' ? [0, 1] : [0, 127];
    case 'device': return b.ref === 'battery' ? [0, 100] : [0, 1];
    default: return [0, 1];
  }
}

/**
 * Whether a source has a natural range that is scaled onto the property range when the binding has no map.
 * Parameters, MIDI and device state do; state variables, storage values and constants are used as the
 * property value directly (identity) unless a map is given.
 */
export function hasNaturalRange(b: Binding, project: Project): boolean {
  switch (b.source) {
    case 'param': return !!findParam(project, b.ref);
    case 'midi': case 'device': case 'audio': return true;
    default: return false;
  }
}
/** Range assumed for a read-out bound to a source without a natural range and without a map. */
export const DEFAULT_READOUT_RANGE: [number, number] = [0, 1000];

export function findParam(project: Project, ref: string): { min: number; max: number; default: number; name: string } | undefined {
  const dot = ref.indexOf('.');
  if (dot < 0) return undefined;
  return project.graphs[ref.slice(0, dot)]?.params.find((p) => p.id === ref.slice(dot + 1));
}

/** Value a source has when nothing live is supplied. */
export function sourceDefault(b: Binding, project: Project): number {
  switch (b.source) {
    case 'param': return findParam(project, b.ref)?.default ?? 0;
    case 'state': return project.flow.variables.find((v) => v.name === b.ref)?.initial ?? 0;
    case 'const': { const v = Number.parseFloat(b.ref); return Number.isFinite(v) ? v : 0; }
    default: return sourceRange(b, project)[0];
  }
}

/** Refs a `device` binding may use: battery level plus the hardware profile's physical controls. */
export function deviceRefs(project: Pick<Project, 'hardwareProfileId'>): string[] {
  return ['battery', ...getHardwareProfile(project.hardwareProfileId).controls.map((c) => c.id)];
}

/** Why a binding ref cannot be resolved, or null when it is fine. */
export function checkBindingRef(b: Binding, project: Project): string | null {
  switch (b.source) {
    case 'param': return findParam(project, b.ref) ? null : `no parameter "${b.ref}" (expected "<graphId>.<paramId>")`;
    case 'audio': {
      const dot = b.ref.indexOf('.');
      return dot > 0 && project.graphs[b.ref.slice(0, dot)] ? null : `no DSP graph for audio tap "${b.ref}" (expected "<graphId>.<tap>")`;
    }
    case 'midi': {
      const m = MIDI_RE.exec(b.ref);
      if (!m) return `unknown MIDI source "${b.ref}" (use cc:<0-127>, note, velocity, aftertouch, program, pitchbend, gate, clock)`;
      return m[2] != null && Number(m[2]) > 127 ? `MIDI CC ${m[2]} is out of range` : null;
    }
    case 'device': return deviceRefs(project).includes(b.ref) ? null : `unknown device state "${b.ref}"`;
    case 'state': return project.flow.variables.some((v) => v.name === b.ref) ? null : `no state variable "${b.ref}"`;
    case 'const': return Number.isFinite(Number.parseFloat(b.ref)) ? null : `constant "${b.ref}" is not a number`;
    case 'storage': return b.ref.trim() ? null : 'storage key is empty';
  }
}

// ---------------------------------------------------------------------------------------------
// Template
// ---------------------------------------------------------------------------------------------

export interface SlotDef {
  widgetId: string;
  prop: string;
  binding: Binding;
  /** Source values that map to slot value 0 and 65536. */
  s0: number;
  s1: number;
  /** Quantisation steps (0 = continuous). */
  steps: number;
}
export interface Patch { op: number; arg: number; slot: number; delta: number }
export interface ArraySource {
  widgetId: string;
  prop: string;
  /** Live source; undefined = static data only. */
  binding?: Binding;
  data: Int8Array;
}
export interface WidgetRange { widgetId: string; type: string; start: number; end: number; rect: Rect }
export interface Diagnostic { widgetId: string; message: string }

export interface ScreenTemplate {
  screenId: string;
  width: number;
  height: number;
  ops: Op[];
  images: RasterImage[];
  /** "asset:<id>" or "icon:<name>" per image. */
  imageKeys: string[];
  arrays: ArraySource[];
  slots: SlotDef[];
  /** Sorted by op index. */
  patches: Patch[];
  ranges: WidgetRange[];
  diagnostics: Diagnostic[];
}

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

/** Quantise a Q16 slot value to `steps` equal steps exactly as the C runtime does. */
export function quantizeQ16(q: number, steps: number): number {
  if (q < 0) q = 0;
  if (q > 65536) q = 65536;
  if (steps <= 0) return q;
  const k = Math.floor((q * steps + 32768) / 65536);
  return Math.floor((k * 65536) / steps);
}

interface Build {
  project: Project;
  assets: Record<string, RasterImage>;
  t: ScreenTemplate;
  clip: Rect;
}

function intersect(a: Rect, b: Rect): Rect {
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y);
  return { x, y, w: Math.max(0, Math.min(a.x + a.w, b.x + b.w) - x), h: Math.max(0, Math.min(a.y + a.h, b.y + b.h) - y) };
}

function sameStructure(a: Op[], b: Op[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i]!, y = b[i]!;
    if (x.k !== y.k) return false;
    if (x.k === 'text' && x.str !== (y as typeof x).str) return false;
    if (x.k === 'number' && (x.prefix !== (y as typeof x).prefix || x.suffix !== (y as typeof x).suffix)) return false;
    if (x.k === 'polyline' && x.pts.length !== (y as typeof x).pts.length) return false;
  }
  return true;
}

interface ActiveDyn { key: string; lo: number; hi: number; steps: number; binding?: Binding; constT: number }

function bindingEnds(b: Binding, lo: number, hi: number, project: Project): { s0: number; s1: number } | { constT: number } {
  if (b.source === 'const') return { constT: hi !== lo ? clamp01((sourceDefault(b, project) - lo) / (hi - lo)) : 0 };
  const [inMin, inMax] = b.map ? [b.map.inMin, b.map.inMax] : hasNaturalRange(b, project) ? sourceRange(b, project) : [lo, hi];
  const [outMin, outMax] = b.map ? [b.map.outMin, b.map.outMax] : [lo, hi];
  if (outMax === outMin || inMax === inMin || hi === lo) return { constT: hi !== lo ? clamp01((outMin - lo) / (hi - lo)) : 0 };
  const at = (o: number): number => inMin + ((o - outMin) / (outMax - outMin)) * (inMax - inMin);
  return { s0: at(lo), s1: at(hi) };
}

const ascii = (s: string): string => (/^[ -~]*$/.test(s) ? s : s.replace(/[^ -~]/g, '?'));

function compileWidget(b: Build, w: Widget, ox: number, oy: number): void {
  const t = b.t;
  const x = ox + Math.round(w.x), y = oy + Math.round(w.y), ww = Math.round(w.w), wh = Math.round(w.h);
  const rect: Rect = { x, y, w: ww, h: wh };
  const start = t.ops.length;
  const diag = (message: string): void => { if (!t.diagnostics.some((d) => d.widgetId === w.id && d.message === message)) t.diagnostics.push({ widgetId: w.id, message }); };
  let def: WidgetDef;
  try { def = getWidgetDef(w.type); } catch { diag(`unknown widget type "${w.type}"`); return; }
  const props = coerceProps(def, w.props);
  const outerClip = b.clip;

  if (w.type === 'group') {
    if (props.clip) { b.clip = intersect(outerClip, rect); t.ops.push({ k: 'clip', ...b.clip }); }
    for (const child of w.children ?? []) if (child.visible !== false) compileWidget(b, child, x, y);
    if (props.clip) { b.clip = outerClip; t.ops.push({ k: 'clip', ...outerClip }); }
    t.ranges.push({ widgetId: w.id, type: w.type, start, end: t.ops.length, rect });
    return;
  }
  if (ww <= 0 || wh <= 0) { diag('widget has zero size'); t.ranges.push({ widgetId: w.id, type: w.type, start, end: start, rect }); return; }

  if (typeof props.assetId === 'string' && props.assetId) {
    const img = b.assets[props.assetId];
    if (img) { props.__frames = img.frames; props.__size = { w: img.w, h: img.h }; }
  }
  const size = { w: ww, h: wh };
  const bindings = w.bindings ?? {};
  const active: ActiveDyn[] = [];
  const ranges = new Map<string, [number, number]>();
  for (const d of def.dynamic) {
    const binding = bindings[d.key];
    if (!binding && d.boundOnly) continue;
    const [lo, hi] = d.range ? d.range(props, size) : binding?.map ? [binding.map.outMin, binding.map.outMax] : binding ? (hasNaturalRange(binding, b.project) ? sourceRange(binding, b.project) : DEFAULT_READOUT_RANGE) : [0, 1];
    ranges.set(d.key, [lo, hi]);
    const steps = d.steps ? d.steps(props, size) : 0;
    const raw = Number(props[d.key]);
    const constT = hi !== lo && Number.isFinite(raw) ? clamp01((raw - lo) / (hi - lo)) : 0;
    active.push({ key: d.key, lo, hi, steps, binding, constT });
  }

  const image = (key: string, img: RasterImage | undefined): number => {
    if (!img) return -1;
    let i = t.imageKeys.indexOf(key);
    if (i < 0) { i = t.images.length; t.images.push(img); t.imageKeys.push(key); }
    return i;
  };
  const render = (tv: (key: string) => number): Op[] => {
    const ops: Op[] = [];
    const ctx: WidgetRenderCtx = {
      x, y, w: ww, h: wh, props, ops,
      t: tv,
      binding: (key) => bindings[key],
      range: (key) => ranges.get(key) ?? [0, 1],
      image: (assetId) => image('asset:' + assetId, b.assets[assetId]),
      icon: (name) => image('icon:' + name, builtinIcon(name)),
      frames: (assetId) => b.assets[assetId]?.frames ?? 1,
      array: (key, fallback) => {
        let i = t.arrays.findIndex((a) => a.widgetId === w.id && a.prop === key);
        if (i < 0) { i = t.arrays.length; t.arrays.push({ widgetId: w.id, prop: key, binding: bindings[key], data: fallback() }); }
        return i;
      },
      warn: diag,
    };
    def.render(ctx);
    return ops;
  };

  if (def.clips) { b.clip = intersect(outerClip, rect); t.ops.push({ k: 'clip', ...b.clip }); }
  const base0 = t.ops.length;
  let ops: Op[];
  if (active.length === 0) {
    ops = render(() => 0);
  } else {
    const base = render(() => 0);
    const baseArgs = base.map(opArgs);
    const ends = active.map((a) => render((key) => (key === a.key ? 1 : 0)));
    if (ends.every((e) => sameStructure(base, e))) {
      ops = base.slice();
      const acc = baseArgs.map((a) => a.slice());
      const pending: Patch[] = [];
      active.forEach((a, j) => {
        const e = a.binding ? bindingEnds(a.binding, a.lo, a.hi, b.project) : { constT: a.constT };
        let slot = -1;
        let q = 0;
        if ('constT' in e) q = quantizeQ16(Math.round(e.constT * 65536), a.steps);
        else { slot = t.slots.length; t.slots.push({ widgetId: w.id, prop: a.key, binding: a.binding!, s0: e.s0, s1: e.s1, steps: a.steps }); }
        ends[j]!.forEach((op, i) => {
          const args = opArgs(op);
          for (let k = 0; k < args.length; k++) {
            const delta = args[k]! - baseArgs[i]![k]!;
            if (delta === 0) continue;
            if (slot < 0) acc[i]![k]! += scaleQ16(delta, q);
            else pending.push({ op: base0 + i, arg: k, slot, delta });
          }
        });
      });
      for (let i = 0; i < ops.length; i++) {
        for (let k = 0; k < acc[i]!.length; k++) if (acc[i]![k] !== baseArgs[i]![k]) ops[i] = withOpArg(ops[i]!, k, acc[i]![k]!);
      }
      t.patches.push(...pending);
      if (active.length > 1) {
        const all = render(() => 1);
        const additive = sameStructure(base, all) && all.every((op, i) => opArgs(op).every((v, k) => {
          let sum = baseArgs[i]![k]!;
          for (const e of ends) sum += opArgs(e[i]!)[k]! - baseArgs[i]![k]!;
          return sum === v;
        }));
        if (!additive) diag('bindable properties interact non-linearly; the device rendering may differ from a direct render');
      }
    } else {
      // Structure depends on the value: render once at the current/default values (not live on device).
      diag('a bindable property changes the drawing structure; it is rendered statically');
      ops = render((key) => {
        const a = active.find((d) => d.key === key);
        if (!a) return 0;
        if (!a.binding) return a.constT;
        return a.hi !== a.lo ? clamp01((sourceDefault(a.binding, b.project) - a.lo) / (a.hi - a.lo)) : 0;
      });
    }
  }
  for (const op of ops) {
    // the fonts cover ASCII 32..126; keep strings in that range so the emitted C tables are identical
    if (op.k === 'text') op.str = ascii(op.str);
    else if (op.k === 'number') { op.prefix = ascii(op.prefix); op.suffix = ascii(op.suffix); }
  }
  t.ops.push(...ops);
  if (def.clips) { b.clip = outerClip; t.ops.push({ k: 'clip', ...outerClip }); }
  t.ranges.push({ widgetId: w.id, type: w.type, start, end: t.ops.length, rect });
}

export interface CompileOptions { assets?: Record<string, RasterImage>; geometry?: { width: number; height: number } }

/** Compile a screen to a template. Throws when the screen does not exist. */
export function compileTemplate(project: Project, screenId: string, opts: CompileOptions = {}): ScreenTemplate {
  const screen = project.screens[screenId];
  if (!screen) throw new Error(`Screen "${screenId}" not found`);
  const g = opts.geometry ?? screenGeometry(project);
  const t: ScreenTemplate = { screenId, width: g.width, height: g.height, ops: [], images: [], imageKeys: [], arrays: [], slots: [], patches: [], ranges: [], diagnostics: [] };
  const full: Rect = { x: 0, y: 0, w: g.width, h: g.height };
  t.ops.push({ k: 'fillRect', x: 0, y: 0, w: g.width, h: g.height, r: 0, color: hexToRgb565(screen.background, 0) });
  const b: Build = { project, assets: opts.assets ?? {}, t, clip: full };
  for (const w of screen.widgets) if (w.visible !== false) compileWidget(b, w, 0, 0);
  t.patches.sort((p, q) => p.op - q.op || p.arg - q.arg || p.slot - q.slot);
  return t;
}

const templateCache = new WeakMap<object, { graphs: unknown; assets: unknown; w: number; h: number; t: ScreenTemplate }>();
/** compileTemplate with a per-screen cache (valid while the screen, graphs and assets objects are unchanged). */
export function getTemplate(project: Project, screenId: string, opts: CompileOptions = {}): ScreenTemplate {
  const screen = project.screens[screenId];
  if (!screen) throw new Error(`Screen "${screenId}" not found`);
  const g = opts.geometry ?? screenGeometry(project);
  const hit = templateCache.get(screen);
  if (hit && hit.graphs === project.graphs && hit.assets === opts.assets && hit.w === g.width && hit.h === g.height) return hit.t;
  const t = compileTemplate(project, screenId, { ...opts, geometry: g });
  templateCache.set(screen, { graphs: project.graphs, assets: opts.assets, w: g.width, h: g.height, t });
  return t;
}

function hashRef(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

/** Slot value (Q16, 0..65536) for a raw source value. */
export function slotQ16(slot: Pick<SlotDef, 's0' | 's1' | 'steps'>, sourceValue: number): number {
  const span = slot.s1 - slot.s0;
  const q = span === 0 ? 0 : Math.round(((sourceValue - slot.s0) / span) * 65536);
  return quantizeQ16(q, slot.steps);
}

/** Evaluate every slot of a template against the environment. */
export function slotValues(t: ScreenTemplate, project: Project, env: RenderEnv = {}): Int32Array {
  const out = new Int32Array(t.slots.length);
  const time = env.timeMs ?? 0;
  t.slots.forEach((s, i) => {
    if (env.simulate) {
      const h = hashRef(s.binding.source + ':' + s.binding.ref);
      const period = 1500 + (h % 2500);
      const a = Math.floor((time * TURN) / period) + (h % TURN);
      out[i] = quantizeQ16(32768 + sinQ14(a) * 2, s.steps);
      return;
    }
    const live = env.values?.[s.binding.source]?.[s.binding.ref];
    out[i] = slotQ16(s, typeof live === 'number' && Number.isFinite(live) ? live : sourceDefault(s.binding, project));
  });
  return out;
}

/** Resample -1..1 float samples to `n` int8 samples. */
export function toSampleArray(src: ArrayLike<number>, n: number): Int8Array {
  const out = new Int8Array(n);
  if (src.length === 0) return out;
  for (let i = 0; i < n; i++) {
    const v = Number(src[n > 1 ? Math.floor((i * (src.length - 1)) / (n - 1)) : 0]);
    out[i] = Number.isFinite(v) ? Math.max(-127, Math.min(127, Math.round(v * 127))) : 0;
  }
  return out;
}

/** Sample arrays for a template: live data from the environment where bound, static data otherwise. */
export function resolveArrays(t: ScreenTemplate, env: RenderEnv = {}): Int8Array[] {
  return t.arrays.map((a) => {
    if (!a.binding) return a.data;
    if (env.simulate) {
      const h = hashRef(a.binding.ref);
      const shift = Math.floor(((env.timeMs ?? 0) * a.data.length) / 1000) % a.data.length;
      const wave = waveShape('sine', a.data.length, 1 + (h % 3));
      const out = new Int8Array(a.data.length);
      for (let i = 0; i < out.length; i++) out[i] = wave[(i + shift) % out.length]!;
      return out;
    }
    const live = env.values?.[a.binding.source]?.[a.binding.ref];
    return live != null && typeof live !== 'number' && live.length > 0 ? toSampleArray(live, a.data.length) : a.data;
  });
}

/** Apply slot values to a template. `slots` are Q16 values in template slot order. */
export function resolveTemplate(t: ScreenTemplate, slots: ArrayLike<number> = [], arrays?: Int8Array[]): DisplayList {
  let ops = t.ops;
  if (t.patches.length) {
    ops = t.ops.slice();
    let i = 0;
    while (i < t.patches.length) {
      const index = t.patches[i]!.op;
      let op = ops[index]!;
      const args = opArgs(op);
      const changed = new Map<number, number>();
      for (; i < t.patches.length && t.patches[i]!.op === index; i++) {
        const p = t.patches[i]!;
        changed.set(p.arg, (changed.get(p.arg) ?? args[p.arg]!) + scaleQ16(p.delta, slots[p.slot] ?? 0));
      }
      for (const [arg, value] of changed) op = withOpArg(op, arg, value);
      ops[index] = op;
    }
  }
  return { width: t.width, height: t.height, ops, images: t.images, arrays: arrays ?? t.arrays.map((a) => a.data) };
}

/** Compile and resolve a screen in one step. */
export function compileScreen(project: Project, screenId: string, env: RenderEnv = {}): DisplayList {
  const t = getTemplate(project, screenId, { assets: env.assets });
  return resolveTemplate(t, slotValues(t, project, env), resolveArrays(t, env));
}

// ---------------------------------------------------------------------------------------------
// Resource cost estimates
// ---------------------------------------------------------------------------------------------

export function imageRomBytes(img: RasterImage): number {
  return img.data.byteLength + 12;
}

/** Relative per-frame draw cost of one op: approximate pixels visited plus a fixed dispatch overhead. */
export function opDrawCost(op: Op, dl: Pick<DisplayList, 'images' | 'arrays'>): number {
  const OVERHEAD = 16;
  switch (op.k) {
    case 'clip': return 4;
    case 'fillRect': return OVERHEAD + Math.max(0, op.w) * Math.max(0, op.h);
    case 'strokeRect': return OVERHEAD + 2 * op.t * (Math.max(0, op.w) + Math.max(0, op.h));
    case 'line': return OVERHEAD + Math.max(Math.abs(op.x1 - op.x0), Math.abs(op.y1 - op.y0)) + 1;
    case 'ellipse': return OVERHEAD + Math.max(0, op.w) * Math.max(0, op.h);
    case 'arc': return OVERHEAD + (2 * op.r + 1) * (2 * op.r + 1) * 2;
    case 'needle': return OVERHEAD + Math.abs(op.r1 - op.r0) + 1;
    case 'polyline': { let c = OVERHEAD; for (let i = 0; i + 3 < op.pts.length; i += 2) c += Math.max(Math.abs(op.pts[i + 2]! - op.pts[i]!), Math.abs(op.pts[i + 3]! - op.pts[i + 1]!)) + 1; return c; }
    case 'text': { const f = FONTS[op.font] ?? FONTS[0]!; return OVERHEAD + op.str.length * f.glyphW * f.glyphH * op.scale * op.scale; }
    case 'number': { const f = FONTS[op.font] ?? FONTS[0]!; return OVERHEAD + 24 + 8 * f.glyphW * f.glyphH * op.scale * op.scale; }
    case 'blit': { const img = dl.images[op.img]; return OVERHEAD + (img ? img.w * Math.trunc(img.h / Math.max(1, img.frames)) * op.scale * op.scale : 0); }
    case 'plot': return OVERHEAD + Math.max(0, op.w) * (Math.max(0, op.h) >> 1) + op.w * 4;
    case 'tri': { const w = Math.max(op.x0, op.x1, op.x2) - Math.min(op.x0, op.x1, op.x2) + 1, h = Math.max(op.y0, op.y1, op.y2) - Math.min(op.y0, op.y1, op.y2) + 1; return OVERHEAD + w * h; }
  }
}

export interface WidgetCost {
  widgetId: string;
  type: string;
  ops: number;
  /** Display-list words + strings for this widget (assets and fonts are counted once per screen). */
  romBytes: number;
  /** Image assets this widget references (shared images are counted for each user here). */
  assetBytes: number;
  /** Run-time state: 4 bytes per live binding slot plus live sample buffers. */
  ramBytes: number;
  /** Relative draw cost per full redraw. */
  drawCost: number;
  /** Bands that must be re-sent when this widget changes. */
  bands: number[];
  liveBindings: number;
}
export interface ScreenCost {
  screenId: string;
  widgets: WidgetCost[];
  fonts: string[];
  total: {
    ops: number; romBytes: number; displayListBytes: number; fontBytes: number; assetBytes: number; tableBytes: number;
    ramBytes: number; bandBufferBytes: number; drawCost: number; bandsTouched: number; bandCount: number; slots: number;
  };
}

const SLOT_ROM_BYTES = 16, PATCH_ROM_BYTES = 8;

/** Estimate ROM/RAM/draw cost of a screen and of each widget on it (top-level widgets; groups include children). */
export function estimateScreenCost(project: Project, screenId: string, opts: CompileOptions & { bandRows?: number } = {}): ScreenCost {
  const g = opts.geometry ?? screenGeometry(project);
  const bandRows = opts.bandRows ?? screenGeometry(project).bandRows;
  const t = compileTemplate(project, screenId, { ...opts, geometry: g });
  const dl = resolveTemplate(t, slotValues(t, project));
  const screen = project.screens[screenId]!;
  const topLevel = new Set(screen.widgets.map((w) => w.id));
  const fontsUsed = new Set<number>();
  for (const op of t.ops) if (op.k === 'text' || op.k === 'number') fontsUsed.add(op.font);
  const widgets: WidgetCost[] = [];
  for (const r of t.ranges) {
    if (!topLevel.has(r.widgetId)) continue;
    const ops = t.ops.slice(r.start, r.end);
    const enc = encodeOps(ops);
    const stringBytes = enc.strings.reduce((s, x) => s + x.length + 1, 0);
    const imgs = new Set<number>();
    const arrs = new Set<number>();
    let draw = 0;
    for (let i = r.start; i < r.end; i++) {
      const op = dl.ops[i]!;
      draw += opDrawCost(op, dl);
      if (op.k === 'blit') imgs.add(op.img);
      if (op.k === 'plot') arrs.add(op.arr);
    }
    const slotIds = new Set(t.patches.filter((p) => p.op >= r.start && p.op < r.end).map((p) => p.slot));
    const patchCount = t.patches.filter((p) => p.op >= r.start && p.op < r.end).length;
    let ram = slotIds.size * 4, staticArr = 0;
    for (const a of arrs) { const src = t.arrays[a]!; if (src.binding) ram += src.data.length; else staticArr += src.data.length; }
    widgets.push({
      widgetId: r.widgetId, type: r.type, ops: ops.length,
      romBytes: (enc.words.length - 1) * 2 + stringBytes + staticArr + patchCount * PATCH_ROM_BYTES + slotIds.size * SLOT_ROM_BYTES,
      assetBytes: [...imgs].reduce((s, i) => s + imageRomBytes(t.images[i]!), 0),
      ramBytes: ram, drawCost: draw, bands: bandsForRect(r.rect, bandRows, g.height), liveBindings: slotIds.size,
    });
  }
  const enc = encodeOps(t.ops);
  const displayListBytes = enc.words.length * 2 + enc.strings.reduce((s, x) => s + x.length + 1, 0) + t.arrays.reduce((s, a) => s + (a.binding ? 0 : a.data.length), 0);
  const fontBytes = [...fontsUsed].reduce((s, i) => s + fontRomBytes(FONTS[i] ?? FONTS[0]!), 0);
  const assetBytes = t.images.reduce((s, img) => s + imageRomBytes(img), 0);
  const tableBytes = t.slots.length * SLOT_ROM_BYTES + t.patches.length * PATCH_ROM_BYTES;
  const bandBufferBytes = g.width * bandRows * 2;
  const bands = new Set<number>();
  for (const w of widgets) for (const bnd of w.bands) bands.add(bnd);
  return {
    screenId, widgets, fonts: [...fontsUsed].sort().map((i) => (FONTS[i] ?? FONTS[0]!).id),
    total: {
      ops: t.ops.length, displayListBytes, fontBytes, assetBytes, tableBytes,
      romBytes: displayListBytes + fontBytes + assetBytes + tableBytes,
      ramBytes: t.slots.length * 4 + t.arrays.reduce((s, a) => s + (a.binding ? a.data.length : 0), 0),
      bandBufferBytes, drawCost: dl.ops.reduce((s, op) => s + opDrawCost(op, dl), 0),
      bandsTouched: bands.size, bandCount: Math.ceil(g.height / bandRows), slots: t.slots.length,
    },
  };
}

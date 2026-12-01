/**
 * @fm1box/budget — persistent hardware budget engine (pure).
 *
 * Combines (a) immediate ESTIMATES derived from the project (screens, motions, DSP graphs, assets) with
 * (b) MEASURED values recorded after builds (linker map, package) and runtime tests (emulator or device),
 * against limits from the evidence-labelled hardware profile. Rules from the mandate:
 *   - physical flash capacity is never treated as usable application flash;
 *   - runtime voice buffers are RAM, never flash;
 *   - unknown values are shown as unknown, not guessed;
 *   - overruns block deployment; optimizations are suggested, never applied silently.
 *
 * Shared data is counted once: a font used by five screens, an image placed on two screens, a sprite used
 * by two motions, a DSP kernel used by three instruments and a lookup table used by several kernels each
 * appear as ONE row (as the code generators emit them: one pool per firmware image).
 */
import { compileTemplate, estimateScreenCost, FONTS, fontRomBytes, imageRomBytes, screenGeometry, ASSET_OPTIONS_SETTING, type RasterImage } from '@fm1box/canvas';
import { CODE_BYTES_PER_IR_NODE, compileGraph, customKernelsOf, getLibrary, KernelSet, sampleSlots } from '@fm1box/instruments';
import { estimateProjectMotionCost } from '@fm1box/motion';
import type { Confidence, DspGraph, HardwareProfile, Instrument, Project } from '@fm1box/project-model';

/** The eight budget lines of the resource bar, in display order. */
export type BudgetCategory = 'appFlash' | 'staticRam' | 'dynamicRam' | 'stack' | 'audioBuffers' | 'graphics' | 'storage' | 'dspCpu';
/** Where a figure comes from: derived from the design, measured (build / runtime test), or not known. */
export type BudgetSource = 'estimate' | 'measured' | 'unknown';
/** ok below WARN_FRACTION, warn from it, over above the limit, unknown when used or limit is unknown. */
export type BudgetStatus = 'ok' | 'warn' | 'over' | 'unknown';
/** Sections of a breakdown. Measured rows (linker map) and design estimates are never mixed in one list. */
export type BudgetGroup = 'category' | 'object' | 'symbol' | 'runtime' | 'design';

/** Section headings of the breakdown, per group. */
export const GROUP_TITLES: Record<BudgetGroup, string> = {
  category: 'Measured — linker map by category',
  object: 'Measured — by library / object file',
  symbol: 'Measured — largest functions and symbols',
  runtime: 'Measured — runtime test',
  design: 'Design estimate — per screen, instrument, motion and asset',
};
const GROUP_ORDER: BudgetGroup[] = ['category', 'object', 'symbol', 'runtime', 'design'];

/** Project entity a breakdown row or suggestion points at (selected when it is clicked). */
export type BudgetEntity = { type: 'screen' | 'widget' | 'graph' | 'node' | 'motion' | 'asset' | 'instrument'; id: string; parentId?: string };

/** One row of a breakdown (an instrument, screen, widget, asset, function, library, linker-map section ...). */
export interface BudgetItem {
  id: string;
  label: string;
  kind: 'instrument' | 'graph' | 'screen' | 'widget' | 'motion' | 'asset' | 'library' | 'function' | 'section' | 'runtime' | 'platform';
  /** Project entity to select when the item is clicked. */
  entity?: BudgetEntity;
  /** In the line's `itemUnit`. null = the size is unknown (never shown as zero). */
  value: number | null;
  source: BudgetSource;
  confidence: Confidence;
  detail?: string;
  children?: BudgetItem[];
  group: BudgetGroup;
}

/** One budget category: its figure against its limit, where both come from, and its breakdown. */
export interface BudgetLine {
  category: BudgetCategory;
  label: string;
  unit: 'bytes' | 'fraction';
  /** Unit of the item values: bytes, or weighted operations per output frame for the CPU line. */
  itemUnit: 'bytes' | 'ops';
  used: number | null;
  limit: number | null;
  /** used / limit, or null when either is unknown. */
  fraction: number | null;
  source: BudgetSource;
  confidence: Confidence;
  limitConfidence: Confidence;
  limitEvidence?: string;
  status: BudgetStatus;
  /** The value was measured on a design that has since changed (rebuild / re-run needed). */
  stale: boolean;
  /** An estimate whose figure leaves out contributions of unknown size (never set on a measured or unknown line). */
  partial: boolean;
  /** Short qualifier of a measured value that is not hardware proof, e.g. "emulator". */
  caveat?: string;
  /** Extra figure for the bar, e.g. "1397 ops/frame" when the load cannot be expressed as a percentage. */
  secondary?: string;
  /** Largest first within each group; groups in the order category, object, symbol, runtime, design. */
  items: BudgetItem[];
  notes: string[];
}

/** Measured after a build (linker map + package) — recorded by the SDK package. */
export interface BuildMeasurement {
  at: string;
  /** Revision counter of the session that built it (informational: revisions restart when a project is reopened). */
  projectRevision: number | null;
  /** designFingerprint() of the design that was built. Without it the build cannot be matched to a design. */
  designFingerprint?: string;
  target: string;
  packageSha256?: string;
  /** Bytes of the application image written to the app flash region. */
  appImageBytes: number;
  /**
   * Size of the application slot in the measured package's own flash layout (bytes). When present it is the
   * app-flash limit of the measurement: the package, not the profile, decides which layout is deployed.
   */
  appSlotBytes?: number;
  /** Id of the measured package's flash layout, e.g. "community-fm1" or "official". */
  layout?: string;
  /** .data + .bss (and other static RAM sections). */
  staticRamBytes: number;
  stackBytes?: number;
  heapBytes?: number;
  /** Size attribution from the map: category → bytes, and the largest symbols/objects. */
  flashByCategory?: Record<string, number>;
  ramByCategory?: Record<string, number>;
  topSymbols?: { name: string; bytes: number; region: 'flash' | 'ram'; object?: string }[];
  topObjects?: { name: string; flashBytes: number; ramBytes: number }[];
}

/** Measured while running (emulator or device) — recorded by the Twin / bridge packages. */
export interface RuntimeMeasurement {
  at: string;
  source: 'emulator' | 'device';
  packageSha256?: string;
  /** designFingerprint() of the design that was running. */
  designFingerprint?: string;
  /** Fraction of CPU time spent idle while the test sequence played (1 = fully idle). */
  cpuIdleFraction?: number;
  audioUnderruns?: number;
  stackHighWaterBytes?: number;
  heapHighWaterBytes?: number;
  note?: string;
}

/** The measurements recorded for a project (.fm1box/measurements.json). */
export interface Measurements {
  build?: BuildMeasurement;
  runtime?: RuntimeMeasurement;
}

/** Overall budget state; see BudgetVerdict.state. */
export type VerdictState = 'ok' | 'over' | 'unsupported' | 'rebuild' | 'unbuilt';

/**
 * Whether the design may be deployed, and why not. Used as the deploy safety gate.
 *
 * Blocking policy: deployment is blocked by any line over its limit (estimate or measurement), by a measured
 * CPU busy fraction of 100 % (no headroom for the audio deadline), by audio underruns in a runtime test of the
 * current design (emulator runs included: a device run without underruns replaces that measurement), by an
 * unsupported feature, and by the lack of a measured build of the current design. A value that is UNKNOWN
 * (not measured, e.g. CPU load, stack or heap high-water before any runtime test) does not block, because
 * nothing is known to be over; it is listed in `unknown` and in the warnings, so "within budget" never
 * claims more than was measured.
 */
export interface BudgetVerdict {
  /** True only when a measured build exists, matches the current design and nothing is over budget. */
  deployable: boolean;
  /** over: a limit is exceeded · unsupported: the design uses something the hardware cannot do · rebuild: the measured build is of an older design · unbuilt: estimates only. */
  state: VerdictState;
  /** The first reason deployment is blocked (null when deployable). */
  reason: string | null;
  blockers: string[];
  warnings: string[];
  /** Budget lines whose figure is unknown (the verdict says nothing about them). */
  unknown: BudgetCategory[];
}

/** An optimization hint. Suggestions are only offered, never applied. */
export interface BudgetSuggestion {
  category: BudgetCategory;
  title: string;
  detail: string;
  /** Estimated saving in the line's unit; null when it cannot be estimated. */
  saving: number | null;
  entity?: BudgetEntity;
}

/** Everything computeBudget() derives for one project and hardware profile. */
export interface BudgetReport {
  profileId: string;
  lines: BudgetLine[];
  /** All RAM categories together against the RAM limit. */
  ramTotal: { used: number | null; limit: number | null; fraction: number | null; status: BudgetStatus; includesUnknown: boolean };
  verdict: BudgetVerdict;
  suggestions: BudgetSuggestion[];
  /** Estimators that failed (the affected values are shown as unknown, never as zero). */
  errors: { where: string; message: string }[];
  computeMs: number;
  measuredBuildAt: string | null;
  measuredRuntimeAt: string | null;
  /** A measured build exists but was made from a different design. */
  buildStale: boolean;
  /** A runtime measurement exists but was taken on a different design or package. */
  runtimeStale: boolean;
}

/** Share of a limit from which a line is shown as near its limit (warn). */
export const WARN_FRACTION = 0.85;

const now = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now());
const statusOf = (fraction: number | null): BudgetStatus => (fraction == null ? 'unknown' : fraction > 1 ? 'over' : fraction >= WARN_FRACTION ? 'warn' : 'ok');
const STATUS_RANK: Record<BudgetStatus, number> = { unknown: 0, ok: 1, warn: 2, over: 3 };
const worseStatus = (a: BudgetStatus, b: BudgetStatus): BudgetStatus => (STATUS_RANK[b] > STATUS_RANK[a] ? b : a);
/** Short names of the lines for the verdict text ("CPU, stack, heap unknown"). */
const SHORT_NAME: Record<BudgetCategory, string> = {
  appFlash: 'flash', staticRam: 'static RAM', dynamicRam: 'heap', stack: 'stack', audioBuffers: 'audio buffers', graphics: 'graphics', storage: 'samples', dspCpu: 'CPU',
};
/** What is not known when a line is unknown, for the verdict warning. */
const UNKNOWN_NAME: Record<BudgetCategory, string> = {
  appFlash: 'app flash use', staticRam: 'static RAM use', dynamicRam: 'heap high-water mark', stack: 'stack high-water mark', audioBuffers: 'audio buffer use',
  graphics: 'graphics RAM use', storage: 'sample data size', dspCpu: 'CPU load',
};
const sum = (items: BudgetItem[]): number => items.reduce((a, i) => a + (i.value ?? 0), 0);
const byValue = (a: BudgetItem, b: BudgetItem): number => (b.value ?? -1) - (a.value ?? -1);
const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
const quoteList = (names: string[], max = 4): string => names.slice(0, max).map((n) => `"${n}"`).join(', ') + (names.length > max ? ` and ${names.length - max} more` : '');

// ---------------------------------------------------------------------------------------------
// Design fingerprint: identifies the design a measurement belongs to, across sessions.
// ---------------------------------------------------------------------------------------------

function cyrb53(str: string, seed: number): string {
  let h1 = 0xdeadbeef ^ seed, h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
}
const digest = (s: string): string => cyrb53(s, 1) + cyrb53(s, 2);

// Project objects are immutable (every edit creates new objects along the changed path), so the canonical
// form of an unchanged entity can be cached by identity: an edit re-hashes only what it touched.
const canonCache = new WeakMap<object, string>();
function canon(v: unknown, depth: number): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
  const hit = canonCache.get(v);
  if (hit !== undefined) return hit;
  let s: string;
  if (Array.isArray(v)) s = `[${v.map((x) => canon(x, depth + 1)).join(',')}]`;
  else {
    const o = v as Record<string, unknown>;
    s = `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canon(o[k], depth + 1)}`).join(',')}}`;
  }
  if (depth > 2) return s;
  const out = s.length > 48 ? `#${digest(s)}` : s;
  canonCache.set(v, out);
  return out;
}

/**
 * Content hash of everything in the project except its modification time. Two projects with the same
 * fingerprint describe the same firmware design, whatever session or revision counter produced them.
 * (Not cryptographic: it guards against stale measurements, not against forgery.)
 */
export function designFingerprint(project: Project): string {
  const p = project as unknown as Record<string, unknown>;
  const parts = Object.keys(p).filter((k) => k !== 'modifiedAt' && p[k] !== undefined).sort().map((k) => `${k}:${canon(p[k], 1)}`);
  return `fp1-${digest(parts.join('|'))}`;
}

// ---------------------------------------------------------------------------------------------
// Per-entity caches keyed by object identity. The project store shares structure between revisions, so
// an untouched screen / graph / motion keeps its identity and its cached cost: an edit recomputes only
// what changed (target: cached estimates well under 500 ms).
// ---------------------------------------------------------------------------------------------

type ScreenCost = ReturnType<typeof estimateScreenCost>;
type GraphResult = ReturnType<typeof compileGraph>;
type MotionCost = ReturnType<typeof estimateProjectMotionCost>;
interface ScreenHit { stubs: unknown; components: unknown; geometry: string; cost: ScreenCost; images: { key: string; bytes: number }[] }
const screenCache = new WeakMap<object, ScreenHit>();
const graphCache = new WeakMap<object, { profile: unknown; custom: unknown; result: GraphResult }>();
const motionCache = new WeakMap<object, { assets: unknown; screens: unknown; profile: unknown; cost: MotionCost }>();
const kernelSetCache = new WeakMap<object, KernelSet>();
let builtinKernelSet: KernelSet | null = null;

interface AssetStubs { assets: unknown; options: unknown; images: Record<string, RasterImage>; unknownSize: string[] }
let stubCache: AssetStubs | null = null;

/**
 * Stand-ins for the project's image assets with the exact converted size (RGB565: 2 bytes per pixel,
 * 1-bit: rows padded to bytes), built from the asset metadata. The pixel content is irrelevant to cost.
 */
function assetStubs(project: Project): AssetStubs {
  const options = project.settings[ASSET_OPTIONS_SETTING];
  if (stubCache && stubCache.assets === project.assets && stubCache.options === options) return stubCache;
  const images: Record<string, RasterImage> = {};
  const unknownSize: string[] = [];
  const stored = (options && typeof options === 'object' ? options : {}) as Record<string, { format?: string } | undefined>;
  for (const a of Object.values(project.assets)) {
    if (a.kind !== 'image' && a.kind !== 'icon' && a.kind !== 'sprite') continue;
    if (!a.width || !a.height) { unknownSize.push(a.id); continue; }
    const mono = (stored[a.id]?.format ?? (a.kind === 'icon' ? 'mono1' : 'rgb565')) === 'mono1';
    images[a.id] = {
      w: a.width, h: a.height, format: mono ? 'mono1' : 'rgb565', key: -1, frames: Math.max(1, a.frames ?? 1),
      data: mono ? new Uint8Array(((a.width + 7) >> 3) * a.height) : new Uint16Array(a.width * a.height),
    };
  }
  stubCache = { assets: project.assets, options, images, unknownSize };
  return stubCache;
}

/** Ids of the image assets the design refers to (widget props.assetId at any depth, component roots, motion sprites). */
function usedImageAssets(project: Project): Set<string> {
  const used = new Set<string>();
  const visit = (w: { props?: Record<string, unknown>; children?: unknown[] } | undefined): void => {
    if (!w) return;
    const id = w.props?.assetId;
    if (typeof id === 'string' && id) used.add(id);
    for (const c of w.children ?? []) visit(c as typeof w);
  };
  for (const s of Object.values(project.screens)) for (const w of s.widgets) visit(w as never);
  for (const c of Object.values(project.components)) visit(c.root as never);
  for (const m of Object.values(project.motions)) if (m.spriteAssetId) used.add(m.spriteAssetId);
  return used;
}

function kernelSetFor(project: Project): KernelSet {
  const custom = customKernelsOf(project);
  if (Object.keys(custom).length === 0) return (builtinKernelSet ??= new KernelSet());
  let set = kernelSetCache.get(custom);
  if (!set) { set = new KernelSet(custom); kernelSetCache.set(custom, set); }
  return set;
}

/** Inputs of computeBudget() besides the project and profile. */
export interface ComputeOptions {
  measurements?: Measurements;
  /** Revision of the open project (informational; measurements are matched by design fingerprint). */
  revision?: number | null;
}

interface Shared { bytes: number; users: string[]; entity?: BudgetEntity }

/**
 * Compute the hardware budget of a project against a hardware profile: estimates from the design, combined with
 * the recorded build / runtime measurements when they were taken on this design (matched by designFingerprint).
 * Pure and cached per entity, so it can run on every edit. Unknown values stay null; nothing is guessed.
 */
export function computeBudget(project: Project, profile: HardwareProfile, opts: ComputeOptions = {}): BudgetReport {
  const t0 = now();
  const errors: BudgetReport['errors'] = [];
  const m = opts.measurements ?? {};
  const mem = profile.memory;
  const est = <K extends BudgetItem['kind']>(kind: K, id: string, label: string, value: number | null, extra: Partial<BudgetItem> = {}): BudgetItem =>
    ({ id, label, kind, value, source: value == null ? 'unknown' : 'estimate', confidence: value == null ? 'unknown' : 'inferred', group: 'design', ...extra });

  // ---- estimates ---------------------------------------------------------------------------------
  const flashItems: BudgetItem[] = [];
  const staticRamItems: BudgetItem[] = [];
  const audioItems: BudgetItem[] = [];
  const graphicsItems: BudgetItem[] = [];
  const sampleItems: BudgetItem[] = [];
  const cpuItems: BudgetItem[] = [];
  const suggestions: BudgetSuggestion[] = [];
  /** Offered only when RAM or CPU is near or over its limit (see the end of this function). */
  const polyphonyHints: BudgetSuggestion[] = [];
  const blockers: string[] = [];
  const warnings: string[] = [];
  const sampleNotes: string[] = [];
  let unsupported = false;

  // -- screens: own display list + tables per screen; fonts, images and icons pooled across screens --
  const fonts = new Map<string, Shared>();
  const images = new Map<string, Shared>();
  let bandBufferBytes = 0;
  let stubs: AssetStubs | null = null;
  try { stubs = assetStubs(project); } catch (e) { errors.push({ where: 'image assets', message: (e as Error).message }); }
  const screenIds = project.screenOrder.length ? project.screenOrder : Object.keys(project.screens);
  let geometryKey = '';
  try { const g = screenGeometry(project); geometryKey = `${g.width}x${g.height}/${g.bandRows}`; } catch (e) { errors.push({ where: 'display geometry', message: (e as Error).message }); }
  for (const screenId of screenIds) {
    const screen = project.screens[screenId];
    if (!screen) continue;
    try {
      let hit = screenCache.get(screen);
      if (!hit || hit.stubs !== stubs || hit.components !== project.components || hit.geometry !== geometryKey) {
        const assets = stubs?.images ?? {};
        const t = compileTemplate(project, screenId, { assets });
        hit = {
          stubs, components: project.components, geometry: geometryKey, cost: estimateScreenCost(project, screenId, { assets }),
          images: t.images.map((img, i) => ({ key: t.imageKeys[i] ?? `image:${i}`, bytes: imageRomBytes(img) })),
        };
        screenCache.set(screen, hit);
      }
      const c = hit.cost;
      bandBufferBytes = Math.max(bandBufferBytes, c.total.bandBufferBytes);
      for (const id of c.fonts) {
        const f = FONTS.find((x) => x.id === id);
        if (!f) continue;
        const s = fonts.get(id) ?? { bytes: fontRomBytes(f), users: [] };
        s.users.push(screen.name);
        fonts.set(id, s);
      }
      for (const img of hit.images) {
        const s = images.get(img.key) ?? { bytes: img.bytes, users: [] };
        s.users.push(`screen "${screen.name}"`);
        images.set(img.key, s);
      }
      const own = c.total.displayListBytes + c.total.tableBytes;
      const pooled = c.total.fontBytes + c.total.assetBytes;
      flashItems.push(est('screen', `screen:${screenId}`, `Screen "${screen.name}"`, own, {
        entity: { type: 'screen', id: screenId },
        detail: `display list ${c.total.displayListBytes} B + binding tables ${c.total.tableBytes} B, ${plural(c.widgets.length, 'widget')}${pooled ? `. Its fonts and images (${pooled} B) are listed once, as shared rows` : ''}`,
        children: c.widgets.map((w) => est('widget', `widget:${screenId}:${w.widgetId}`, `${w.type} ${w.widgetId}`, w.romBytes, {
          entity: { type: 'widget', id: w.widgetId, parentId: screenId },
          detail: `${plural(w.ops, 'draw op')}, draw cost ${Math.round(w.drawCost)}${w.assetBytes ? `; draws ${w.assetBytes} B of image data (shared row)` : ''}`,
        })).sort(byValue),
      }));
      if (c.total.ramBytes > 0) {
        graphicsItems.push(est('screen', `screen-ram:${screenId}`, `Screen "${screen.name}" binding slots + live plot buffers`, c.total.ramBytes, {
          entity: { type: 'screen', id: screenId }, detail: `${plural(c.total.slots, 'live binding slot')} × 4 B plus live sample buffers`,
          children: c.widgets.filter((w) => w.ramBytes > 0).map((w) => est('widget', `widget-ram:${screenId}:${w.widgetId}`, `${w.type} ${w.widgetId}`, w.ramBytes, { entity: { type: 'widget', id: w.widgetId, parentId: screenId } })).sort(byValue),
        }));
      }
    } catch (e) {
      errors.push({ where: `screen ${screenId}`, message: (e as Error).message });
    }
  }
  for (const [id, s] of fonts) {
    flashItems.push(est('library', `font:${id}`, `Font "${id}"`, s.bytes, { detail: `linked once; used by ${plural(s.users.length, 'screen')}: ${quoteList(s.users)}` }));
  }

  // -- motions: tables per motion; one sprite per asset; one scratch band for all transitions --------
  const scratchUsers: { name: string; id: string; bytes: number }[] = [];
  for (const motion of Object.values(project.motions)) {
    try {
      let hit = motionCache.get(motion);
      if (!hit || hit.assets !== project.assets || hit.screens !== project.screens || hit.profile !== profile) {
        hit = { assets: project.assets, screens: project.screens, profile, cost: estimateProjectMotionCost(project, motion.id, profile) };
        motionCache.set(motion, hit);
      }
      const c = hit.cost;
      const entity: BudgetEntity = { type: 'motion', id: motion.id };
      if (c.tableBytes > 0) flashItems.push(est('motion', `motion:${motion.id}`, `Motion "${motion.name}"`, c.tableBytes, { entity, detail: `track and keyframe tables (${c.kind}, ${c.durationMs} ms)${c.spriteFlashBytes ? '; its sprite is listed as an asset row' : ''}` }));
      if (c.spriteFlashBytes > 0 && motion.spriteAssetId) {
        const key = `asset:${motion.spriteAssetId}`;
        const s = images.get(key) ?? { bytes: 0, users: [] };
        s.bytes = Math.max(s.bytes, c.spriteFlashBytes);
        s.users.push(`motion "${motion.name}"`);
        images.set(key, s);
      }
      if (c.extraRamBytes > 0) scratchUsers.push({ name: motion.name, id: motion.id, bytes: c.extraRamBytes });
      if (c.classification === 'unsupported') { unsupported = true; blockers.push(`Motion "${motion.name}" is not supported on this hardware: ${c.reason}`); }
      else if (c.classification === 'expensive') warnings.push(`Motion "${motion.name}" is expensive: ${c.reason}`);
      if (c.alternative && c.classification !== 'ok') {
        suggestions.push({ category: 'graphics', title: `Use ${c.alternative.kind}${c.alternative.direction ? ` (${c.alternative.direction})` : ''} instead of ${c.kind} for "${motion.name}"`, detail: c.alternative.note, saving: null, entity });
      }
    } catch (e) {
      errors.push({ where: `motion ${motion.id}`, message: (e as Error).message });
    }
  }
  for (const [key, s] of images) {
    const assetId = key.startsWith('asset:') ? key.slice(6) : null;
    const asset = assetId ? project.assets[assetId] : undefined;
    const label = asset ? `${asset.kind === 'sprite' ? 'Sprite' : 'Image'} "${asset.name}"` : key.startsWith('icon:') ? `Built-in icon "${key.slice(5)}"` : key;
    flashItems.push(est(asset ? 'asset' : 'library', `image:${key}`, label, s.bytes, {
      ...(asset ? { entity: { type: 'asset' as const, id: asset.id } } : {}),
      detail: `${asset?.width && asset.height ? `${asset.width}×${asset.height} px converted for the panel; ` : ''}stored once; used by ${s.users.length === 1 ? s.users[0] : `${s.users.length} places: ${s.users.slice(0, 4).join(', ')}`}`,
    }));
  }
  if (stubs?.unknownSize.length) {
    // Only an image the firmware carries counts: one placed on a screen or component, or a motion's sprite.
    const used = usedImageAssets(project);
    for (const id of stubs.unknownSize) {
      const a = project.assets[id];
      if (a && used.has(id)) flashItems.push(est('asset', `image:asset:${id}`, `Image "${a.name}"`, null, { entity: { type: 'asset', id }, detail: 'pixel size is not recorded for this asset: its flash use is unknown until it is re-imported or a build is measured' }));
    }
  }
  if (bandBufferBytes > 0) graphicsItems.push(est('platform', 'band-buffer', 'Display band buffer', bandBufferBytes, { confidence: 'verified-source', detail: 'one band of the display (the firmware has no full framebuffer)' }));
  if (scratchUsers.length) {
    const top = [...scratchUsers].sort((a, b) => b.bytes - a.bytes)[0]!;
    graphicsItems.push(est('motion', 'scratch-band', 'Transition scratch band', top.bytes, {
      entity: { type: 'motion', id: top.id },
      detail: `one extra band buffer, shared by the ${plural(scratchUsers.length, 'motion')} that shift, clip or blend a layer: ${quoteList(scratchUsers.map((u) => u.name))} (only one transition runs at a time)`,
    }));
  }

  // -- DSP: per instrument; kernel code, library functions and lookup tables pooled across graphs -----
  const usersOfGraph = new Map<string, Instrument[]>();
  for (const inst of Object.values(project.instruments)) {
    if (inst.kind === 'graph' && inst.graphId) usersOfGraph.set(inst.graphId, [...(usersOfGraph.get(inst.graphId) ?? []), inst]);
    else if (inst.kind === 'source') {
      const unknown = { entity: { type: 'instrument' as const, id: inst.id }, detail: 'imported engine source: its size and load are unknown until a build and a runtime test are measured' };
      flashItems.push(est('instrument', `instrument-src:${inst.id}`, `Instrument "${inst.name}" (imported source)`, null, unknown));
      staticRamItems.push(est('instrument', `instrument-src-ram:${inst.id}`, `Instrument "${inst.name}" (imported source)`, null, unknown));
      cpuItems.push(est('instrument', `instrument-src-cpu:${inst.id}`, `Instrument "${inst.name}" (imported source)`, null, unknown));
    }
  }
  const kernelTypes = new Map<string, Shared & { graphs: Set<string> }>();
  const libFns = new Map<string, Shared>();
  const libTables = new Map<string, Shared>();
  const dspRows: { graph: DspGraph; owner: string; entity: BudgetEntity; kind: 'instrument' | 'graph'; r: NonNullable<GraphResult['resources']> }[] = [];
  let cpuOps: number | null = 0;
  let cpuFraction: number | null = 0;
  let kset: KernelSet | null = null;
  let custom: unknown = null;
  try { custom = customKernelsOf(project); kset = kernelSetFor(project); } catch (e) { errors.push({ where: 'DSP kernels', message: (e as Error).message }); }
  const lib = getLibrary();
  for (const graph of Object.values(project.graphs)) {
    try {
      let hit = graphCache.get(graph);
      if (!hit || hit.profile !== profile || hit.custom !== custom) {
        hit = { profile, custom, result: compileGraph(graph, { profile, customKernels: custom as Record<string, unknown> }) };
        graphCache.set(graph, hit);
      }
      const r = hit.result.resources;
      if (!r) {
        errors.push({ where: `graph ${graph.id}`, message: `DSP graph "${graph.name}" does not compile: ${hit.result.findings.slice(0, 2).map((f) => (f as { message?: string }).message ?? '').join('; ')}` });
        cpuOps = null; cpuFraction = null;
        continue;
      }
      const users = usersOfGraph.get(graph.id) ?? [];
      const owner = users.length ? `Instrument "${users[0]!.name}"${users.length > 1 ? ` (+${users.length - 1} sharing its graph)` : ''}` : `DSP graph "${graph.name}" (no instrument)`;
      const entity: BudgetEntity = users.length ? { type: 'instrument', id: users[0]!.id } : { type: 'graph', id: graph.id };
      dspRows.push({ graph, owner, entity, kind: users.length ? 'instrument' : 'graph', r });
      for (const n of r.nodes) {
        const k = kset?.get(n.type);
        const t = kernelTypes.get(n.type) ?? { bytes: k ? k.cost.nodes * CODE_BYTES_PER_IR_NODE : n.codeBytes, users: [], graphs: new Set<string>(), entity: { type: 'node' as const, id: n.node, parentId: graph.id } };
        if (!t.graphs.has(graph.id)) { t.graphs.add(graph.id); t.users.push(users[0]?.name ?? graph.name); }
        kernelTypes.set(n.type, t);
        for (const f of k?.uses.fns ?? []) {
          const s = libFns.get(f) ?? { bytes: Math.max(4, lib.fns.get(f)?.cost ?? 0) * CODE_BYTES_PER_IR_NODE, users: [] };
          if (!s.users.includes(n.type)) s.users.push(n.type);
          libFns.set(f, s);
        }
        for (const tb of k?.uses.tables ?? []) {
          const s = libTables.get(tb) ?? { bytes: (lib.tables.get(tb)?.data.length ?? 0) * 4, users: [] };
          if (!s.users.includes(n.type)) s.users.push(n.type);
          libTables.set(tb, s);
        }
      }
      if (cpuOps != null) cpuOps += r.opsPerSample;
      // once unknown, the total stays unknown (null + x would silently restart the sum at x)
      cpuFraction = cpuFraction == null || r.usage.cpu == null ? null : cpuFraction + r.usage.cpu;
    } catch (e) {
      errors.push({ where: `graph ${graph.id}`, message: (e as Error).message });
      cpuOps = null; cpuFraction = null;
    }
  }
  for (const { graph, owner, entity, kind, r } of dspRows) {
    const nodeEntity = (node: string): BudgetEntity => ({ type: 'node', id: node, parentId: graph.id });
    // flash: glue + the kernel types only this graph uses (shared ones are pooled below)
    const exclusive = r.nodes.filter((n, i) => kernelTypes.get(n.type)?.graphs.size === 1 && r.nodes.findIndex((x) => x.type === n.type) === i);
    const code = [
      est('function', `glue:${graph.id}`, 'routing + voice glue code', r.overhead.glueCodeBytes, { detail: 'generated graph code: mixes, control routing, voice allocation' }),
      ...exclusive.map((n) => est('function', `kernel:${graph.id}:${n.type}`, `${n.type} kernel`, kernelTypes.get(n.type)!.bytes, { entity: nodeEntity(n.node), detail: `code of the ${n.type} node type (${CODE_BYTES_PER_IR_NODE} B per IR node, assumed)` })),
    ].sort(byValue);
    flashItems.push(est(kind, `graph:${graph.id}`, `${owner} — DSP code`, sum(code), { entity, detail: r.basis, children: code }));
    // RAM: node state is static RAM; port buffers, delay lines and mix buffers are audio buffers. Never flash.
    const nodeState = r.nodes.reduce((a, n) => a + n.stateBytes, 0);
    const nodeRam = r.nodes.reduce((a, n) => a + n.ramBytes, 0);
    const mixBytes = Math.max(0, r.ramBytes - nodeRam - r.overhead.voiceBookkeepingBytes);
    staticRamItems.push(est(kind, `graph-state:${graph.id}`, `${owner} — voice + node state (${plural(r.voices, 'voice')})`, nodeState + r.overhead.voiceBookkeepingBytes, {
      entity, detail: 'state structs of every node instance plus voice bookkeeping (RAM, never flash)',
      children: [
        ...r.nodes.filter((n) => n.stateBytes > 0).map((n) => est('function', `node-state:${graph.id}:${n.node}`, `${n.node} (${n.type}) ×${n.instances}`, n.stateBytes, { entity: nodeEntity(n.node) })),
        est('function', `voice-book:${graph.id}`, 'voice bookkeeping', r.overhead.voiceBookkeepingBytes),
      ].sort(byValue),
    }));
    audioItems.push(est(kind, `graph-buffers:${graph.id}`, `${owner} — audio buffers`, nodeRam - nodeState + mixBytes, {
      entity, detail: 'per-node output buffers, delay lines and control slots plus mix / output block buffers (RAM, never flash)',
      children: [
        ...r.nodes.filter((n) => n.ramBytes - n.stateBytes > 0).map((n) => est('function', `node-buffers:${graph.id}:${n.node}`, `${n.node} (${n.type}) ×${n.instances}`, n.ramBytes - n.stateBytes, { entity: nodeEntity(n.node), detail: n.bufferBytes ? `includes ${n.bufferBytes} B of delay lines` : undefined })),
        est('function', `mix-buffers:${graph.id}`, 'mix, accumulator and output block buffers', mixBytes),
      ].sort(byValue),
    }));
    cpuItems.push(est(kind, `graph-cpu:${graph.id}`, owner, r.opsPerSample, {
      entity, detail: 'weighted operations per output frame with every voice active (worst case)',
      children: [
        ...r.nodes.map((n) => est('function', `node-cpu:${graph.id}:${n.node}`, `${n.node} (${n.type}) ×${n.instances}`, n.opsPerSample, { entity: nodeEntity(n.node) })),
        est('function', `routing-cpu:${graph.id}`, 'routing and mixing', r.overhead.routingOpsPerSample),
      ].sort(byValue),
    }));
    if (r.voices > 1) {
      polyphonyHints.push({ category: 'staticRam', title: `Reduce polyphony of "${graph.name}"`, detail: `Each voice costs about ${Math.round(r.ramBytes / r.voices)} bytes of RAM and ${Math.round(r.opsPerSample / r.voices)} ops/sample.`, saving: Math.round(r.ramBytes / r.voices), entity });
    }
  }
  const pool = (id: string, label: string, detail: string, rows: BudgetItem[]): void => {
    if (rows.length) flashItems.push(est('library', id, label, sum(rows), { detail, children: rows.sort(byValue) }));
  };
  pool('dsp-shared-kernels', 'Shared DSP kernels', 'node types used by more than one instrument: linked once',
    [...kernelTypes].filter(([, t]) => t.graphs.size > 1).map(([type, t]) => est('function', `kernel:${type}`, `${type} kernel`, t.bytes, { entity: t.entity, detail: `used by ${quoteList(t.users)}` })));
  pool('dsp-library', 'DSP function library', 'helper functions the kernels call: linked once',
    [...libFns].map(([name, s]) => est('function', `libfn:${name}`, `${name}()`, s.bytes, { detail: `called by ${s.users.slice(0, 5).join(', ')}${s.users.length > 5 ? ' …' : ''}` })));
  pool('dsp-tables', 'DSP lookup tables', 'read-only tables (flash): one copy for all kernels',
    [...libTables].map(([name, s]) => est('function', `table:${name}`, `${name} table`, s.bytes, { detail: `read by ${s.users.slice(0, 5).join(', ')}${s.users.length > 5 ? ' …' : ''}` })));

  // -- samples: the code generator embeds the samples that sample.player nodes play in the app image ---
  const slotDefault = kset?.get('sample.player')?.def.params.find((p) => p.id === 'slot')?.default ?? 0;
  const playedSlots = new Map<number, string[]>();
  for (const graph of Object.values(project.graphs)) {
    for (const n of graph.nodes) {
      if (n.type !== 'sample.player') continue;
      const slot = Math.round(n.params.slot ?? slotDefault);
      playedSlots.set(slot, [...(playedSlots.get(slot) ?? []), usersOfGraph.get(graph.id)?.[0]?.name ?? graph.name]);
    }
  }
  let slots: string[] = [];
  try { slots = sampleSlots(project); } catch (e) { errors.push({ where: 'sample slots', message: (e as Error).message }); }
  const embedded = new Set<string>();
  for (const [slot, players] of [...playedSlots].sort((a, b) => a[0] - b[0])) {
    const asset = slots[slot] ? project.assets[slots[slot]!] : undefined;
    if (!asset || embedded.has(asset.id)) continue;
    embedded.add(asset.id);
    const row = est('asset', `sample:${asset.id}`, `Sample "${asset.name}" (slot ${slot})`, asset.bytes > 0 ? asset.bytes : null, {
      entity: { type: 'asset', id: asset.id },
      detail: asset.bytes > 0
        ? `embedded in the application image as 16-bit mono for ${quoteList([...new Set(players)])}; estimated from the file size (${asset.bytes} B: exact for a 16-bit mono WAV, smaller for stereo or 24-bit sources)`
        : 'file size is not recorded for this asset: its flash use is unknown until a build is measured',
    });
    sampleItems.push(row);
    flashItems.push({ ...row, id: `flash-${row.id}` });
  }
  const idle = Object.values(project.assets).filter((a) => a.kind === 'sample' && !embedded.has(a.id));
  if (idle.length) sampleNotes.push(`Not part of the firmware: ${plural(idle.length, 'sample asset')} (${quoteList(idle.map((a) => a.name))}) ${idle.length === 1 ? 'is' : 'are'} not in a slot that a sample.player node plays.`);

  const a = profile.audio;
  if (a.blockSize.value != null && a.channels.value != null) {
    audioItems.push(est('platform', 'audio-block', 'Output block buffer', a.blockSize.value * a.channels.value * 4, { detail: `${a.blockSize.value} frames × ${a.channels.value} channels × 32-bit (block format from the hardware profile; that the firmware holds exactly one such buffer is assumed)` }));
  }

  // ---- measurements: do they describe the current design? -------------------------------------------
  const build = m.build;
  const rt = m.runtime;
  const fingerprint = build || rt ? designFingerprint(project) : null;
  const buildCurrent = !!build && build.designFingerprint != null && build.designFingerprint === fingerprint;
  const runtimeCurrent = !!rt && rt.designFingerprint != null && rt.designFingerprint === fingerprint
    && (!build?.packageSha256 || !rt.packageSha256 || build.packageSha256 === rt.packageSha256);
  const buildStale = !!build && !buildCurrent;
  const runtimeStale = !!rt && !runtimeCurrent;

  // ---- lines -----------------------------------------------------------------------------------------
  const lines: BudgetLine[] = [];
  type LimitFact = { value: number | null; confidence: Confidence; evidence?: string } | null;
  const line = (category: BudgetCategory, label: string, used: number | null, limitFact: LimitFact, source: BudgetSource, confidence: Confidence, items: BudgetItem[], notes: string[], extra: Partial<BudgetLine> = {}): BudgetLine => {
    const unit = extra.unit ?? 'bytes';
    const limit = limitFact?.value ?? null;
    const fraction = unit === 'fraction' ? used : used != null && limit != null && limit > 0 ? used / limit : null;
    const sorted = GROUP_ORDER.flatMap((g) => items.filter((i) => i.group === g).sort(byValue));
    // Only an estimate leaves unknown contributions out of its figure; a measured total already contains them.
    const l: BudgetLine = {
      category, label, unit, itemUnit: 'bytes', used, limit, fraction, source: used == null ? 'unknown' : source, confidence: used == null ? 'unknown' : confidence,
      limitConfidence: limitFact?.confidence ?? 'unknown', limitEvidence: limitFact?.evidence, status: statusOf(fraction), stale: false,
      partial: used != null && source === 'estimate' && items.some((i) => i.group === 'design' && i.value == null), items: sorted, notes, ...extra,
    };
    if (l.partial && l.source === 'estimate') l.notes = [...l.notes, `${plural(items.filter((i) => i.value == null).length, 'contribution')} of unknown size ${items.filter((i) => i.value == null).length === 1 ? 'is' : 'are'} not included in this figure.`];
    lines.push(l);
    return l;
  };
  const measured = (group: BudgetGroup, kind: BudgetItem['kind'], id: string, label: string, value: number, detail?: string): BudgetItem =>
    ({ id, label, kind, value, source: 'measured', confidence: 'measured', group, ...(detail ? { detail } : {}) });
  const mapItems = (region: 'flash' | 'ram'): BudgetItem[] => {
    if (!build) return [];
    const cats = Object.entries((region === 'flash' ? build.flashByCategory : build.ramByCategory) ?? {});
    const objs = (build.topObjects ?? []).map((o) => ({ name: o.name, bytes: region === 'flash' ? o.flashBytes : o.ramBytes })).filter((o) => o.bytes > 0);
    const syms = (build.topSymbols ?? []).filter((s) => s.region === region);
    return [
      ...cats.map(([k, v]) => measured('category', 'section', `${region}-cat:${k}`, k, v)),
      ...objs.slice(0, 60).map((o) => measured('object', 'library', `${region}-obj:${o.name}`, o.name, o.bytes)),
      ...syms.slice(0, 60).map((s) => measured('symbol', 'function', `${region}-sym:${s.name}`, s.name, s.bytes, s.object)),
    ];
  };
  const staleNote = 'Measured on a different design: the project changed after this build. Rebuild to measure the current design; its estimates are listed below the measured rows.';
  const attribution = 'Design estimates below attribute the measured total; they are not added to it.';

  // Application flash: the app slot of the measured package's layout when the build states it, otherwise the usable
  // app flash of the profile — never the physical flash size.
  const profileFlash = mem.flashAppBytes;
  const profileFlashText = `${profileFlash.value ?? '?'} bytes (${profileFlash.evidence ?? 'hardware profile'})`;
  const slot = build?.appSlotBytes ?? null;
  const layoutName = build?.layout ?? build?.target ?? 'unknown';
  const flashLimit: LimitFact = slot != null
    ? { value: slot, confidence: 'measured', evidence: `app slot of the measured package (layout ${layoutName})` }
    : profileFlash;
  const flashNotes: string[] = [];
  if (slot != null) {
    flashNotes.push(`Limit is the ${slot}-byte app slot of the measured package (layout ${layoutName}), not the ${mem.flashPhysicalBytes.value ?? '?'}-byte physical flash.`);
    if (slot !== profileFlash.value) {
      flashNotes.push(`The hardware profile's usable application area is ${profileFlashText}: this package uses a different layout, so its own slot is the limit.`);
      if (buildCurrent) warnings.push(`App flash is judged against the measured package's app slot (${slot} B, layout ${layoutName}), not the hardware profile's ${profileFlashText}.`);
    }
  } else {
    flashNotes.push(`Limit is the usable application area (${profileFlash.evidence ?? 'hardware profile'}), not the ${mem.flashPhysicalBytes.value ?? '?'}-byte physical flash.`);
    if (build) {
      flashNotes.push('The measured build does not state its package\'s app slot, so the limit is the hardware profile\'s layout, which may differ from the layout of the package.');
      if (buildCurrent) warnings.push(`The measured build does not state its package's app slot: app flash is judged against the hardware profile's usable area, ${profileFlashText}.`);
    }
  }
  if (build) {
    flashNotes.push(buildCurrent ? attribution : staleNote);
    line('appFlash', 'App flash', build.appImageBytes, flashLimit, 'measured', 'measured', [...mapItems('flash'), ...flashItems], flashNotes, { stale: buildStale });
  } else {
    flashNotes.push('Estimate covers design content only (screens, DSP, motions, samples). Platform, engine and library code are unknown until the first build is measured.');
    line('appFlash', 'App flash', sum(flashItems), flashLimit, 'estimate', 'inferred', flashItems, flashNotes);
  }

  const ramLimit = mem.ramBytes;
  if (build) {
    line('staticRam', 'Static RAM', build.staticRamBytes, ramLimit, 'measured', 'measured', [...mapItems('ram'), ...staticRamItems],
      ['.data + .bss from the linker map. Includes voice state, audio and graphics buffers when they are statically allocated.', buildCurrent ? attribution : staleNote], { stale: buildStale });
  } else {
    line('staticRam', 'Static RAM', sum(staticRamItems), ramLimit, 'estimate', 'inferred', staticRamItems, ['Design state only (DSP voice and node state); platform and library statics are unknown until a build is measured.']);
  }
  const rtNote = rt ? `High-water mark from the ${rt.source}${rt.source === 'emulator' ? ' (emulated: not proof of hardware behaviour)' : ''}.${runtimeStale ? ' Measured on a different design or package: re-run the test.' : ''}` : '';
  const rtConfidence: Confidence = rt?.source === 'device' ? 'measured' : 'observed';
  const rtCaveat = rt?.source === 'emulator' ? { caveat: 'emulator' } : {};
  const heapUsed = rt?.heapHighWaterBytes ?? null;
  line('dynamicRam', 'Heap', heapUsed, build?.heapBytes != null ? { value: build.heapBytes, confidence: 'measured', evidence: 'heap size from the measured build' } : mem.heapBytes, 'measured', rtConfidence,
    heapUsed == null ? [] : [measured('runtime', 'runtime', 'heap-high-water', 'Heap high-water mark', heapUsed, rt!.note)],
    heapUsed == null ? ['Unknown: no runtime high-water mark has been measured. FM1box-generated code does not allocate in the audio path.'] : [rtNote], heapUsed == null ? {} : { stale: runtimeStale, ...rtCaveat });
  const stackUsed = rt?.stackHighWaterBytes ?? null;
  line('stack', 'Stack', stackUsed, build?.stackBytes != null ? { value: build.stackBytes, confidence: 'measured', evidence: 'stack size from the measured build' } : mem.stackBytes, 'measured', rtConfidence,
    stackUsed == null ? [] : [measured('runtime', 'runtime', 'stack-high-water', 'Stack high-water mark', stackUsed, rt!.note)],
    stackUsed == null ? ['Unknown: stack size and high-water mark have not been measured.'] : [rtNote], stackUsed == null ? {} : { stale: runtimeStale, ...rtCaveat });
  const inStatics = build ? ' Already contained in the measured static RAM figure when statically allocated.' : '';
  line('audioBuffers', 'Audio buffers', sum(audioItems), ramLimit, 'estimate', 'inferred', audioItems, [`RAM (never flash). Shown as a share of total RAM.${inStatics}`]);
  line('graphics', 'Graphics', sum(graphicsItems), ramLimit, 'estimate', 'inferred', graphicsItems, [`Band buffer, transition scratch band and live screen data (RAM). Image and font data are part of app flash.${inStatics}`]);
  line('storage', 'Samples / storage', sum(sampleItems), flashLimit, 'estimate', 'inferred', sampleItems, [
    'Sample data the firmware carries. The FM1box code generator embeds the samples its sample.player nodes play in the application image, so this is a share of app flash (included in the App flash figure, not added to it).',
    mem.storageBytes.value != null
      ? `The ${mem.storageBytes.value}-byte user storage partition is separate: the generated firmware places nothing there at build time, and its use at run time is unknown until measured.`
      : 'The size of the user storage partition is unknown.',
    ...sampleNotes,
  ]);

  // DSP CPU / timing headroom
  const deadline = a.blockSize.value != null && a.sampleRate.value ? `Audio deadline: one ${a.blockSize.value}-frame block every ${((a.blockSize.value / a.sampleRate.value) * 1000).toFixed(2)} ms at ${a.sampleRate.value} Hz.` : 'Audio deadline unknown: the profile does not give block size and sample rate.';
  const opsText = cpuOps != null && cpuItems.length ? `${Math.round(cpuOps)} ops/frame` : undefined;
  // Without DSP graphs there is nothing to estimate, but the platform's own load is still unknown: never "0%".
  const cpuEstimate = cpuItems.length === 0 ? null : cpuFraction;
  const cpuEstimateNote = cpuItems.length === 0
    ? 'Unknown: there are no DSP graphs to estimate, and the platform and engine load is unknown until a runtime test is measured.'
    : cpuEstimate == null
      ? `Unknown: ${profile.cpu.mhz.value == null ? 'the CPU clock is not established' : 'a DSP graph does not compile'}, so ${cpuOps != null ? `${Math.round(cpuOps)} weighted operations per frame` : 'the operation count'} cannot be converted to a load figure. Run the design in the emulator or on a device to measure it.`
      : 'Estimated DSP load with every voice of every instrument active (worst case); run the design in the emulator or on a device to measure it.';
  /** Why the CPU line is over budget, in the verdict's words (null when it is not over). */
  let cpuOverReason: string | null = null;
  if (rt?.cpuIdleFraction != null) {
    const busy = 1 - rt.cpuIdleFraction;
    const where = `on the ${rt.source}${rt.source === 'emulator' ? ' (emulated timing)' : ''}`;
    // A fully busy CPU has no headroom left for the audio deadline: that is an overrun, not "near the limit".
    const measuredStatus: BudgetStatus = busy >= 1 ? 'over' : statusOf(busy);
    // A measurement of an older design must not hide an estimated overrun of the current one: the worse of the two counts.
    const estimateStatus = statusOf(cpuEstimate);
    const status = runtimeStale ? worseStatus(measuredStatus, estimateStatus) : measuredStatus;
    if (status === 'over') {
      cpuOverReason = runtimeStale && STATUS_RANK[estimateStatus] > STATUS_RANK[measuredStatus]
        ? `CPU is over budget: the current design is estimated at ${Math.round((cpuEstimate ?? 0) * 100)}% (estimate, worst case); the last runtime test was of an older design.`
        : `CPU is over budget: ${Math.round(busy * 100)}% busy measured ${where}, no headroom left for the audio deadline${runtimeStale ? ' (measured on an older design)' : ''}.`;
    }
    line('dspCpu', 'CPU', busy, { value: 1, confidence: 'measured' }, 'measured', rtConfidence,
      [measured('runtime', 'runtime', 'cpu-busy', `Busy time measured on the ${rt.source}`, Math.round(busy * 1000) / 10, rt.note), ...cpuItems],
      [
        `Measured busy fraction on the ${rt.source}${rt.source === 'emulator' ? ' (emulated timing is not proof of hardware timing)' : ''}: ${Math.round((1 - busy) * 100)}% headroom.${busy >= 1 ? ' No headroom: the audio deadline cannot be met.' : ''}`,
        ...(runtimeStale ? [
          'Measured on a different design or package: re-run the test.',
          `Current design: ${cpuEstimate == null ? 'the estimate is unknown' : `estimated at ${Math.round(cpuEstimate * 100)}% (worst case)`}. The status shown is the worse of the old measurement and the current estimate.`,
        ] : []),
        ...(rt.audioUnderruns ? [`${plural(rt.audioUnderruns, 'audio underrun')} recorded.`] : []), deadline,
      ], { unit: 'fraction', itemUnit: 'ops', stale: runtimeStale, status, ...rtCaveat });
  } else {
    line('dspCpu', 'CPU', cpuEstimate, { value: 1, confidence: profile.cpu.mhz.confidence, evidence: profile.cpu.mhz.evidence }, 'estimate', 'inferred', cpuItems, [cpuEstimateNote, deadline],
      { unit: 'fraction', itemUnit: 'ops', ...(opsText ? { secondary: opsText } : {}) });
  }

  // ---- RAM total + verdict ---------------------------------------------------------------------------------
  const ramLines = lines.filter((l) => ['staticRam', 'dynamicRam', 'stack', 'audioBuffers', 'graphics'].includes(l.category));
  // With a measured build, statics already contain the estimated buffers: do not count them twice.
  const counted = build ? ramLines.filter((l) => ['staticRam', 'dynamicRam', 'stack'].includes(l.category)) : ramLines;
  const ramUsed = counted.reduce((acc, l) => acc + (l.used ?? 0), 0);
  const includesUnknown = counted.some((l) => l.used == null);
  const ramFraction = ramLimit.value ? ramUsed / ramLimit.value : null;
  const ramTotal = { used: ramUsed, limit: ramLimit.value, fraction: ramFraction, status: statusOf(ramFraction), includesUnknown };

  const over: string[] = [];
  for (const l of lines) {
    if (l.category === 'storage') continue; // a share of app flash: the app-flash line carries the verdict
    if (l.status === 'over') over.push(l.category === 'dspCpu' && cpuOverReason ? cpuOverReason : `${l.label} is over budget: ${fmt(l)}${l.source === 'estimate' ? ' (estimate)' : l.stale ? ' (measured on an older design)' : ''}.`);
    else if (l.status === 'warn') warnings.push(`${l.label} is at ${Math.round((l.fraction ?? 0) * 100)}% of its limit.`);
  }
  if (ramTotal.status === 'over') over.push(`Total RAM is over budget: ${ramUsed} of ${ramLimit.value} bytes.`);
  // Underruns are a missed audio deadline: a timing overrun. Measured on the current design they block (an emulator
  // run too: a later device run without underruns replaces the measurement); on an older design they are a warning.
  if (rt?.audioUnderruns) {
    const n = plural(rt.audioUnderruns, 'audio underrun');
    if (runtimeCurrent) over.push(`${n} recorded on the ${rt.source} running this design: the audio deadline was missed.${rt.source === 'emulator' ? ' Emulator underruns block deployment too; a device run without underruns replaces this measurement.' : ''}`);
    else warnings.push(`${n} recorded in the last runtime test, on an older design or package.`);
  }
  blockers.unshift(...over);
  if (!build) blockers.push('No measured build: build the project so flash and RAM use are measured from the linker map before deploying.');
  else if (!buildCurrent) blockers.push(build.designFingerprint ? 'The measured build does not match the current design: rebuild before deploying.' : 'The measured build does not say which design it was built from (no design fingerprint or revision), so it cannot be matched to the current design: rebuild before deploying.');
  if (errors.length) warnings.push(`${errors.length} part(s) of the design could not be estimated and are not included.`);
  if (runtimeStale) warnings.push('The runtime measurements were taken on a different design or package: re-run the runtime test.');
  // Unknown is not "within budget": say what the verdict does not cover. (Unknown does not block: nothing is known to be over.)
  const unknownLines = lines.filter((l) => l.used == null && l.category !== 'storage');
  if (unknownLines.length) {
    const names = unknownLines.map((l) => UNKNOWN_NAME[l.category]);
    warnings.push(`Not measured: ${names.join(', ')}. ${unknownLines.length === 1 ? 'It is' : 'They are'} unknown, so the verdict does not cover ${unknownLines.length === 1 ? 'it' : 'them'}; run a runtime test in the emulator or on a device to measure ${unknownLines.length === 1 ? 'it' : 'them'}.`);
  }

  // Optimization hints for categories at or over their limit. Nothing is ever applied automatically.
  const largest = (items: BudgetItem[], category: BudgetCategory, what: string, count: number): void => {
    for (const top of items.filter((i) => i.group === 'design' && (i.value ?? 0) > 0).sort(byValue).slice(0, count)) {
      suggestions.push({ category, title: `Large ${what} user: ${top.label} (${top.value} B estimated)`, detail: top.detail ?? 'Review whether it can be simplified, shared or reduced in size.', saving: null, entity: top.entity });
    }
  };
  const flashLine = lines.find((l) => l.category === 'appFlash')!;
  if (flashLine.status === 'over' || flashLine.status === 'warn') {
    largest(flashItems, 'appFlash', 'flash', 3);
    const sym = flashLine.items.filter((i) => i.group === 'symbol').sort(byValue)[0];
    if (sym) suggestions.push({ category: 'appFlash', title: `Largest measured symbol: ${sym.label} (${sym.value} B)`, detail: `${sym.detail ? `In ${sym.detail}. ` : ''}Check whether the code or table behind it is needed in this build.`, saving: null });
    if (fonts.size > 1) {
      const smallest = [...fonts].sort((x, y) => x[1].bytes - y[1].bytes)[0]!;
      suggestions.push({ category: 'appFlash', title: `Use fewer fonts (${fonts.size} are linked)`, detail: `Each font is linked once for all screens. Replacing "${smallest[0]}" with another font already in use would save its ${smallest[1].bytes} B.`, saving: smallest[1].bytes });
    }
  }
  const tight = (s: BudgetStatus | undefined): boolean => s === 'over' || s === 'warn';
  const ramTight = tight(ramTotal.status) || lines.some((l) => ['staticRam', 'audioBuffers'].includes(l.category) && tight(l.status));
  if (ramTight || tight(lines.find((l) => l.category === 'dspCpu')?.status)) suggestions.push(...polyphonyHints);
  if (tight(ramTotal.status)) largest([...staticRamItems, ...audioItems, ...graphicsItems], 'staticRam', 'RAM', 3);

  const state: VerdictState = over.length ? 'over' : unsupported ? 'unsupported' : !build ? 'unbuilt' : !buildCurrent ? 'rebuild' : 'ok';
  return {
    profileId: profile.id, lines, ramTotal,
    verdict: { deployable: blockers.length === 0, state, reason: blockers[0] ?? null, blockers, warnings, unknown: unknownLines.map((l) => l.category) },
    suggestions, errors, computeMs: now() - t0,
    measuredBuildAt: build?.at ?? null, measuredRuntimeAt: rt?.at ?? null, buildStale, runtimeStale,
  };
}

function fmt(l: BudgetLine): string {
  if (l.unit === 'fraction') return `${Math.round((l.used ?? 0) * 100)}%`;
  return `${l.used} of ${l.limit} bytes`;
}

/**
 * Human-readable byte count: "512 B", "27.3 KiB" (one decimal below 100 KiB, so typical edits stay visible),
 * "443 KiB", "1.00 MiB"; null reads "unknown", never zero.
 */
export function formatBytes(n: number | null): string {
  if (n == null) return 'unknown';
  if (n < 1024) return `${Math.round(n)} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 100 * 1024 ? 1 : 0)} KiB`;
  return `${(n / 1024 / 1024).toFixed(2)} MiB`;
}

/** An item value in the unit of its line; unknown reads "unknown". */
export function formatItemValue(line: Pick<BudgetLine, 'itemUnit'>, item: Pick<BudgetItem, 'value' | 'group' | 'kind'>): string {
  if (item.value == null) return 'unknown';
  if (line.itemUnit === 'ops') return item.group === 'runtime' ? `${item.value}%` : `${Math.round(item.value * 10) / 10} ops`;
  return formatBytes(item.value);
}

/** The headline figure of a line, e.g. "1.3 KiB / 443 KiB", "42%", "unknown". */
export function formatLineValue(l: Pick<BudgetLine, 'used' | 'limit' | 'unit'>): string {
  if (l.unit === 'fraction') return l.used == null ? 'unknown' : `${Math.round(l.used * 100)}%`;
  if (l.used == null) return l.limit != null ? `unknown / ${formatBytes(l.limit)}` : 'unknown';
  return `${formatBytes(l.used)} / ${l.limit != null ? formatBytes(l.limit) : 'unknown'}`;
}

/**
 * The verdict as the bar shows it. "Within budget" names what is unknown, e.g.
 * "Measured within budget · CPU, stack, heap unknown", so it never claims more than was measured.
 */
export function verdictText(v: Pick<BudgetVerdict, 'state' | 'unknown'>): string {
  switch (v.state) {
    case 'ok': return v.unknown.length ? `Measured within budget · ${v.unknown.map((c) => SHORT_NAME[c]).join(', ')} unknown` : 'Within budget (measured)';
    case 'over': return 'Over budget';
    case 'unsupported': return 'Not supported on this hardware';
    case 'rebuild': return 'Rebuild needed';
    case 'unbuilt': return 'Estimates only — not built';
  }
}

/** Find an item anywhere in a line's breakdown tree. */
export function findBudgetItem(items: BudgetItem[], id: string): BudgetItem | undefined {
  for (const i of items) {
    if (i.id === id) return i;
    const hit = i.children ? findBudgetItem(i.children, id) : undefined;
    if (hit) return hit;
  }
  return undefined;
}

/** Compact, model-friendly summary of a report. */
export function summarizeBudget(report: BudgetReport) {
  return {
    deployable: report.verdict.deployable,
    state: report.verdict.state,
    blockers: report.verdict.blockers,
    warnings: report.verdict.warnings,
    unknown: report.verdict.unknown,
    lines: report.lines.map((l) => ({
      category: l.category, used: l.used, limit: l.limit, percent: l.fraction == null ? null : Math.round(l.fraction * 1000) / 10,
      source: l.source, status: l.status, ...(l.stale ? { stale: true } : {}), ...(l.caveat ? { caveat: l.caveat } : {}), ...(l.secondary ? { secondary: l.secondary } : {}),
      top: l.items.slice(0, 3).map((i) => ({ label: i.label, value: i.value == null ? null : Math.round(i.value) })),
    })),
    ramTotal: report.ramTotal,
    suggestions: report.suggestions.slice(0, 5).map((s) => ({ title: s.title, detail: s.detail, saving: s.saving })),
    measuredBuildAt: report.measuredBuildAt, measuredRuntimeAt: report.measuredRuntimeAt,
    buildStale: report.buildStale, runtimeStale: report.runtimeStale,
  };
}

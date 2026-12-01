/**
 * Cost model for motions on a band-rendering target.
 *
 * EVERYTHING here is an ESTIMATE derived from the hardware profile and from how the generated runtime
 * (native/fm1box_flow.c) draws a transition; nothing has been measured on a device or in an emulator.
 * Results therefore carry `confidence: 'inferred'` and list their assumptions. Replace with measured
 * numbers (budget package) when a build + emulator/device run exists.
 *
 * Drawing model: the display has no full framebuffer. A frame is produced band by band; for each band
 * the runtime asks the screen renderer for the rows of each visible layer and composes them:
 *   - a layer that is opaque, unshifted in x, unclipped in x and unscrolled is rendered straight into
 *     the band buffer (no extra memory);
 *   - a layer that is shifted/clipped/scrolled horizontally or translucent must be rendered into
 *     a SECOND band buffer first and then copied or blended into the band (one extra band buffer of RAM);
 *   - only bands that contain changed pixels are redrawn and pushed to the panel.
 * Keeping two full frames instead would need 2 x width x height x bytesPerPixel of RAM, which the FM-1
 * cannot spare — that is why whole-frame effects are costed per band and flagged.
 */
import type { Confidence, HardwareProfile, Motion, MotionTrack, Project } from '@fm1box/project-model';
import {
  checkMotion, isLayerTarget, motionDuration, motionToTracks, opacityToA5, sampleTracks,
  type LayerState, type MotionDirection, type MotionEnv, type MotionFinding, type MotionKind,
} from './motion';

export interface RenderTargetFact<T> { value: T; confidence: Confidence; note?: string }

/** The display/memory facts the cost model needs, each with where it came from. */
export interface RenderTarget {
  profileId: string;
  width: number;
  height: number;
  bytesPerPixel: number;
  /** Rows per band buffer; null when the profile does not establish band rendering. */
  bandRows: RenderTargetFact<number | null>;
  /** Whether firmware keeps a full framebuffer (false for the FM-1). */
  fullFramebuffer: RenderTargetFact<boolean | null>;
  ramBytes: RenderTargetFact<number | null>;
  flashAppBytes: RenderTargetFact<number | null>;
  panelRefreshHz: RenderTargetFact<number | null>;
  /** Frame rate the estimate is computed for. */
  redrawHz: RenderTargetFact<number>;
}

export const DEFAULT_ASSUMED_REDRAW_HZ = 30;

function bytesPerPixelOf(format: string | null): number {
  switch ((format ?? '').toLowerCase()) {
    case 'mono1': return 1 / 8;
    case 'gray4': return 0.5;
    case 'rgb888': return 3;
    case 'rgb565': return 2;
    default: return 2;
  }
}

/**
 * Derive the render target from a hardware profile. The band buffer is not a structured profile field:
 * it is read from the profile note "NNNxMM-pixel band buffer" (verified-source for the FM-1). The app
 * redraw rate is NOT established by discovery (the stock app redraws on events), so unless the caller
 * supplies one the model assumes min(panel refresh, 30) fps and says so.
 */
export function renderTargetFromProfile(profile: HardwareProfile, opts: { redrawHz?: number } = {}): RenderTarget {
  const w = profile.display.width.value;
  const h = profile.display.height.value;
  if (w == null || h == null) throw new Error(`Display size of "${profile.name}" is unknown; motion costs cannot be estimated.`);
  let bandRows: RenderTargetFact<number | null> = { value: null, confidence: 'unknown', note: 'profile does not describe a band buffer' };
  let fullFramebuffer: RenderTargetFact<boolean | null> = { value: null, confidence: 'unknown' };
  for (const note of profile.notes) {
    const m = /(\d+)\s*x\s*(\d+)-pixel band buffer/i.exec(note);
    if (m && Number(m[1]) === w) {
      bandRows = { value: Number(m[2]), confidence: profile.display.width.confidence, note: 'from profile note' };
    }
    if (/no full framebuffer/i.test(note)) fullFramebuffer = { value: false, confidence: profile.display.width.confidence, note: 'from profile note' };
  }
  const refresh = profile.display.refreshHz;
  const redrawHz: RenderTargetFact<number> = opts.redrawHz && opts.redrawHz > 0
    ? { value: opts.redrawHz, confidence: 'inferred', note: 'supplied by caller' }
    : { value: Math.min(refresh.value ?? DEFAULT_ASSUMED_REDRAW_HZ, DEFAULT_ASSUMED_REDRAW_HZ), confidence: 'inferred', note: 'app redraw rate is unknown (the stock app is event-driven); assumed' };
  return {
    profileId: profile.id,
    width: w,
    height: h,
    bytesPerPixel: bytesPerPixelOf(profile.display.colorFormat.value),
    bandRows,
    fullFramebuffer,
    ramBytes: { value: profile.memory.ramBytes.value, confidence: profile.memory.ramBytes.confidence },
    flashAppBytes: { value: profile.memory.flashAppBytes.value, confidence: profile.memory.flashAppBytes.confidence },
    panelRefreshHz: { value: refresh.value, confidence: refresh.confidence },
    redrawHz,
  };
}

/**
 * Sprite geometry (size of ONE frame) for a motion, from its asset; undefined when missing or incomplete.
 * A sprite asset is a sheet as screen.importImage stores it: `width` x `height` is the whole PNG and the
 * `frames` are stacked vertically, so a frame is `width` x `height / frames` (a height that does not divide
 * by the frame count is not a valid sheet).
 */
export function spriteEnvOf(project: Pick<Project, 'assets'> | null | undefined, motion: Motion): MotionEnv['sprite'] {
  const a = motion.spriteAssetId ? project?.assets[motion.spriteAssetId] : undefined;
  if (!a || !a.width || !a.height) return undefined;
  const frames = Math.max(1, a.frames ?? 1);
  if (a.height % frames !== 0) return undefined;
  return { frames, width: a.width, height: a.height / frames };
}

/** MotionEnv for a project motion on a hardware profile. */
export function motionEnvFor(project: Pick<Project, 'assets'> | null | undefined, motion: Motion, size: { width: number; height: number }): MotionEnv {
  return { width: size.width, height: size.height, sprite: spriteEnvOf(project, motion) };
}

export type CostClass = 'ok' | 'expensive' | 'unsupported';

export interface CostThresholds {
  /** Mean relative CPU cost per frame above which a motion is "expensive" (1.0 = one plain full-screen redraw). */
  expensiveCpu: number;
  /** Fraction of the display blended per frame (peak) above which a motion is "expensive". */
  expensiveBlendFraction: number;
  /** Fraction of application flash a sprite may use before it is "expensive" / "unsupported". */
  expensiveFlashFraction: number;
  unsupportedFlashFraction: number;
  /** Fraction of RAM extra buffers may use before "expensive" / "unsupported". */
  expensiveRamFraction: number;
  unsupportedRamFraction: number;
}
export const DEFAULT_COST_THRESHOLDS: CostThresholds = {
  expensiveCpu: 1.5,
  expensiveBlendFraction: 0.25,
  expensiveFlashFraction: 0.1,
  unsupportedFlashFraction: 0.5,
  expensiveRamFraction: 0.05,
  unsupportedRamFraction: 0.25,
};

/** Relative weights of the per-pixel work (inferred, not measured). */
export const COST_WEIGHTS = { render: 1, push: 1, copy: 0.25, blend: 2 } as const;

/** Bytes per table entry in the generated C (see emit.ts / fm1box_flow.h). */
export const TABLE_BYTES = { motion: 6, track: 8, keyframe: 6, edge: 16, state: 6, variable: 4, action: 12, sprite: 6 } as const;

export interface MotionCost {
  motionId: string;
  kind: MotionKind;
  durationMs: number;
  /** Frames drawn at `redrawHz` (at least 1 for a non-zero duration). */
  frames: number;
  redrawHz: number;
  /** Extra RAM beyond the one band buffer every app already has. */
  extraRamBytes: number;
  /** What keeping two full frames would cost instead (for comparison; not used by the runtime). */
  twoFullFramesBytes: number;
  /** Flash for sprite frames (raw, uncompressed pixels) plus the motion's track tables. */
  flashBytes: number;
  spriteFlashBytes: number;
  tableBytes: number;
  /** Pixels that change and must be re-sent to the panel per frame. */
  pixelsPerFrame: { mean: number; peak: number };
  /** Layer pixels rendered per frame (overlapping layers count twice). */
  renderedPixelsPerFrame: { mean: number; peak: number };
  /** Per-pixel alpha blends per frame. */
  blendOpsPerFrame: { mean: number; peak: number };
  /** Bands redrawn per frame. */
  bandsPerFrame: { mean: number; peak: number };
  /** Relative CPU cost per frame; 1.0 = rendering and pushing one plain full screen. */
  cpuCostPerFrame: { mean: number; peak: number };
  /** Bytes sent to the panel per second at `redrawHz` (mean). */
  busBytesPerSecond: number;
  classification: CostClass;
  /** One-line human reason for the classification. */
  reason: string;
  reasons: string[];
  /** Cheaper motion to use instead, when there is one. */
  alternative?: { kind: MotionKind; direction?: MotionDirection; note: string };
  findings: MotionFinding[];
  /** Always 'inferred' until a measured cost replaces this estimate. */
  confidence: 'inferred';
  assumptions: string[];
}

interface Span { lo: number; hi: number }

function layerSpan(st: LayerState, lw: number, lh: number, a5: number, W: number, py: number): Span | null {
  if (a5 === 0 || lw <= 0 || lh <= 0) return null;
  const ly = py - st.y;
  if (ly < 0 || ly >= lh || ly < st.clipY || ly >= st.clipY + st.clipH) return null;
  const lo = Math.max(0, st.clipX, -st.x) + st.x;
  const hi = Math.min(lw, st.clipX + st.clipW, W - st.x) + st.x;
  return hi > lo ? { lo, hi } : null;
}

function sameContent(a: LayerState, b: LayerState): boolean {
  return a.x === b.x && a.y === b.y && a.scrollX === b.scrollX && a.scrollY === b.scrollY && a.frame === b.frame
    && opacityToA5(a.opacity) === opacityToA5(b.opacity);
}

/** True when the runtime can render this layer straight into the band (no scratch band needed). */
function directRender(st: LayerState, lw: number, W: number, a5: number): boolean {
  return a5 === 32 && st.x === 0 && st.scrollX === 0 && lw === W && st.clipX <= 0 && st.clipX + st.clipW >= W;
}

/**
 * Estimate what a motion costs on the target. `project` is used to size the sprite asset and to judge
 * widget tracks; it may be omitted for a bare motion.
 */
export function estimateMotionCost(
  motion: Motion, target: RenderTarget,
  opts: { project?: Pick<Project, 'assets' | 'screens'> | null; thresholds?: Partial<CostThresholds>; suggest?: boolean } = {},
): MotionCost {
  const th = { ...DEFAULT_COST_THRESHOLDS, ...opts.thresholds };
  const W = target.width;
  const H = target.height;
  const screenPx = W * H;
  const env = motionEnvFor(opts.project ?? null, motion, target);
  const findings = checkMotion(motion, env);
  const tracks: MotionTrack[] = motionToTracks(motion, env);
  const durationMs = motionDuration(motion);
  const hz = target.redrawHz.value;
  const frames = durationMs > 0 ? Math.max(1, Math.ceil((durationMs * hz) / 1000)) : 0;
  const bandRows = target.bandRows.value ?? H;
  const bandBytes = Math.ceil(W * bandRows * target.bytesPerPixel);
  const assumptions: string[] = [
    `redraw rate ${hz} fps (${target.redrawHz.note ?? target.redrawHz.confidence})`,
    'per-pixel weights render 1 : push 1 : copy 0.25 : blend 2 are not measured',
    'screens are re-rendered per band by the screen renderer; its real cost depends on widget content',
  ];
  if (target.bandRows.value == null) assumptions.push('band height unknown: one band covering the whole display was assumed, so RAM figures are worst-case');
  if (target.panelRefreshHz.value != null && hz > target.panelRefreshHz.value) assumptions.push(`redraw rate exceeds the panel refresh (${target.panelRefreshHz.value} Hz)`);

  const widgetTargets = [...new Set(tracks.filter((t) => !isLayerTarget(t.target)).map((t) => t.target))];
  const spriteUsed = tracks.some((t) => t.target === 'sprite');
  const sw = env.sprite?.width ?? 0;
  const sh = env.sprite?.height ?? 0;
  const dims = { from: [W, H], to: [W, H], sprite: [sw, sh] } as const;
  const names = spriteUsed ? (['from', 'to', 'sprite'] as const) : (['from', 'to'] as const);

  let sumPx = 0, peakPx = 0, sumRender = 0, peakRender = 0, sumBlend = 0, peakBlend = 0, sumBands = 0, peakBands = 0, sumCpu = 0, peakCpu = 0;
  let needsScratch = false;
  let prev = sampleTracks(tracks, 0, durationMs, env);
  // widget area touched per frame: bounding boxes of animated widgets, when the project knows them
  let widgetPx = 0;
  if (widgetTargets.length > 0) {
    assumptions.push('widget tracks redraw the whole widget rectangle every frame');
    for (const id of widgetTargets) {
      let found = false;
      for (const s of Object.values(opts.project?.screens ?? {})) {
        const stack = [...s.widgets];
        while (stack.length) {
          const w = stack.pop()!;
          if (w.id === id) { widgetPx += Math.min(screenPx, Math.max(0, w.w) * Math.max(0, w.h)); found = true; }
          if (w.children) stack.push(...w.children);
        }
      }
      if (!found) widgetPx += screenPx; // unknown widget: assume the worst
    }
    widgetPx = Math.min(screenPx, widgetPx);
  }

  for (let f = 1; f <= frames; f++) {
    const t = f === frames ? durationMs : Math.floor((f * 1000) / hz);
    const cur = sampleTracks(tracks, t, durationMs, env);
    let touched = 0, rendered = 0, blended = 0, copied = 0, bands = 0;
    let bandDirty = false;
    for (let y = 0; y < H; y++) {
      if (y % bandRows === 0) bandDirty = false;
      let lo = Infinity, hi = -Infinity;
      const spans: (Span | null)[] = [];
      for (const n of names) {
        const [lw, lh] = dims[n];
        const a = prev.layers[n], b = cur.layers[n];
        const a5 = opacityToA5(b.opacity);
        const sb = layerSpan(b, lw, lh, a5, W, y);
        const sa = layerSpan(a, lw, lh, opacityToA5(a.opacity), W, y);
        spans.push(sb);
        if (sameContent(a, b)) {
          // only the visible span may have changed: the symmetric difference is dirty
          if (!sa && !sb) continue;
          if (sa && sb && sa.lo === sb.lo && sa.hi === sb.hi) continue;
          if (sa && sb) {
            if (sa.lo !== sb.lo) { lo = Math.min(lo, sa.lo, sb.lo); hi = Math.max(hi, Math.max(sa.lo, sb.lo)); }
            if (sa.hi !== sb.hi) { lo = Math.min(lo, Math.min(sa.hi, sb.hi)); hi = Math.max(hi, sa.hi, sb.hi); }
          } else {
            const s = (sa ?? sb)!;
            lo = Math.min(lo, s.lo); hi = Math.max(hi, s.hi);
          }
        } else {
          if (sa) { lo = Math.min(lo, sa.lo); hi = Math.max(hi, sa.hi); }
          if (sb) { lo = Math.min(lo, sb.lo); hi = Math.max(hi, sb.hi); }
        }
      }
      if (hi > lo) {
        touched += hi - lo;
        if (!bandDirty) { bandDirty = true; bands++; }
        names.forEach((n, i) => {
          const s = spans[i];
          if (!s) return;
          const [lw] = dims[n];
          const st = cur.layers[n];
          const a5 = opacityToA5(st.opacity);
          const overlap = Math.max(0, Math.min(hi, s.hi) - Math.max(lo, s.lo));
          if (overlap === 0) return;
          // the renderer produces whole rows of a layer; the compositor then uses the visible part
          if (n === 'sprite') {
            // sprite rows are read straight from flash: copied or blended, never rendered, no scratch band
            if (a5 === 32) copied += overlap;
          } else {
            rendered += lw;
            if (!directRender(st, lw, W, a5)) { needsScratch = true; if (a5 === 32) copied += overlap; }
          }
          if (a5 > 0 && a5 < 32) blended += overlap;
        });
      }
    }
    if (widgetPx > 0) {
      touched = Math.min(screenPx, touched + widgetPx);
      rendered += widgetPx;
      bands = Math.max(bands, Math.min(Math.ceil(H / bandRows), Math.ceil(widgetPx / (W * bandRows))));
    }
    const cpu = (rendered * COST_WEIGHTS.render + touched * COST_WEIGHTS.push + copied * COST_WEIGHTS.copy + blended * COST_WEIGHTS.blend)
      / (screenPx * (COST_WEIGHTS.render + COST_WEIGHTS.push));
    sumPx += touched; peakPx = Math.max(peakPx, touched);
    sumRender += rendered; peakRender = Math.max(peakRender, rendered);
    sumBlend += blended; peakBlend = Math.max(peakBlend, blended);
    sumBands += bands; peakBands = Math.max(peakBands, bands);
    sumCpu += cpu; peakCpu = Math.max(peakCpu, cpu);
    prev = cur;
  }
  const n = Math.max(1, frames);
  const round2 = (v: number): number => Math.round(v * 100) / 100;
  const mean = (v: number): number => Math.round(v / n);

  const spriteFlashBytes = spriteUsed && env.sprite ? Math.ceil(env.sprite.frames * sw * sh * target.bytesPerPixel) : 0;
  if (spriteFlashBytes > 0) assumptions.push('sprite frames stored as raw uncompressed pixels and drawn straight from flash');
  const keyCount = tracks.reduce((s, t) => s + t.keyframes.length, 0);
  const tableBytes = TABLE_BYTES.motion + tracks.length * TABLE_BYTES.track + keyCount * TABLE_BYTES.keyframe;
  const extraRamBytes = needsScratch ? bandBytes : 0;

  const reasons: string[] = [];
  let classification: CostClass = 'ok';
  const raise = (c: CostClass, reason: string): void => {
    if (c === 'unsupported') { if (classification !== 'unsupported') reasons.unshift(reason); else reasons.push(reason); classification = 'unsupported'; return; }
    reasons.push(reason);
    if (classification === 'ok') classification = c;
  };
  for (const f of findings) if (f.severity === 'error') raise('unsupported', f.message);
  const ram = target.ramBytes.value;
  const flash = target.flashAppBytes.value;
  if (ram != null && extraRamBytes > ram * th.unsupportedRamFraction) raise('unsupported', `Needs ${extraRamBytes} bytes of extra RAM, more than ${Math.round(th.unsupportedRamFraction * 100)} % of the device's ${ram} bytes.`);
  else if (ram != null && extraRamBytes > ram * th.expensiveRamFraction) raise('expensive', `Needs ${extraRamBytes} bytes of extra RAM (${(extraRamBytes / ram * 100).toFixed(1)} % of RAM).`);
  if (flash != null && spriteFlashBytes > flash * th.unsupportedFlashFraction) {
    raise('unsupported', `Sprite frames need ${spriteFlashBytes} bytes of flash, more than ${Math.round(th.unsupportedFlashFraction * 100)} % of the ${flash}-byte application area.`);
  } else if (flash != null && spriteFlashBytes > flash * th.expensiveFlashFraction) {
    raise('expensive', `Sprite frames need ${spriteFlashBytes} bytes of flash (${(spriteFlashBytes / flash * 100).toFixed(1)} % of the application area).`);
  }
  if (peakBlend > screenPx * th.expensiveBlendFraction) {
    raise('expensive', `Blends up to ${peakBlend} pixels per frame (${Math.round(peakBlend / screenPx * 100)} % of the display): both screens are re-rendered per band and mixed pixel by pixel, using a second ${bandBytes}-byte band buffer.`);
  }
  const meanCpu = sumCpu / n;
  if (meanCpu > th.expensiveCpu && !reasons.some((r) => r.startsWith('Blends'))) {
    raise('expensive', `Redraw work per frame is about ${round2(meanCpu)}x a plain full-screen redraw.`);
  }
  if (classification === 'ok' && widgetTargets.length > 0 && widgetPx >= screenPx) {
    raise('expensive', 'Animates widgets whose size is unknown; assumed to redraw the whole screen every frame.');
  }
  // Suggest the cheapest preset that this same model rates "ok" and cheaper than the motion.
  let alternative: MotionCost['alternative'];
  if (classification !== 'ok' && opts.suggest !== false) {
    const vertical: MotionDirection = motion.direction === 'up' || motion.direction === 'down' ? motion.direction : 'down';
    const candidates: { kind: MotionKind; direction: MotionDirection }[] = [];
    if ((motion.kind === 'slide' || motion.kind === 'scroll') && motion.tracks.length === 0 && vertical !== motion.direction) candidates.push({ kind: motion.kind, direction: vertical });
    if (motion.kind === 'scroll' && motion.tracks.length === 0) candidates.push({ kind: 'slide', direction: motion.direction });
    candidates.push({ kind: 'wipe', direction: vertical });
    let best: { c: MotionCost; kind: MotionKind; direction: MotionDirection } | null = null;
    for (const cand of candidates) {
      const c = estimateMotionCost({ ...motion, kind: cand.kind, direction: cand.direction, tracks: [], spriteAssetId: undefined }, target, { ...opts, suggest: false });
      if (c.classification !== 'ok') continue;
      if (classification === 'expensive' && c.cpuCostPerFrame.mean >= meanCpu) continue;
      if (!best || c.cpuCostPerFrame.mean < best.c.cpuCostPerFrame.mean) best = { c, ...cand };
    }
    if (best) {
      const why = peakBlend > 0 ? ' No per-pixel blending. (A dithered dissolve is not available in the motion schema.)' : '';
      alternative = {
        kind: best.kind, direction: best.direction,
        note: `${best.kind} ${best.direction}: about ${best.c.cpuCostPerFrame.mean}x a full redraw per frame and ${best.c.extraRamBytes} bytes of extra RAM (estimate), instead of ${round2(meanCpu)}x and ${extraRamBytes} bytes.${why}`,
      };
    }
  }
  const reason = classification === 'ok'
    ? (frames === 0 ? 'Instant cut: nothing to animate.' : `About ${round2(meanCpu)}x a full redraw per frame, ${extraRamBytes} bytes extra RAM (estimate).`)
    : reasons[0]!;

  return {
    motionId: motion.id,
    kind: motion.kind,
    durationMs,
    frames,
    redrawHz: hz,
    extraRamBytes,
    twoFullFramesBytes: Math.ceil(2 * screenPx * target.bytesPerPixel),
    flashBytes: spriteFlashBytes + tableBytes,
    spriteFlashBytes,
    tableBytes,
    pixelsPerFrame: { mean: mean(sumPx), peak: peakPx },
    renderedPixelsPerFrame: { mean: mean(sumRender), peak: peakRender },
    blendOpsPerFrame: { mean: mean(sumBlend), peak: peakBlend },
    bandsPerFrame: { mean: round2(sumBands / n), peak: peakBands },
    cpuCostPerFrame: { mean: round2(meanCpu), peak: round2(peakCpu) },
    busBytesPerSecond: Math.round((sumPx / n) * target.bytesPerPixel * hz),
    classification,
    reason,
    reasons,
    ...(alternative ? { alternative } : {}),
    findings,
    confidence: 'inferred',
    assumptions,
  };
}

/** Estimate a project motion on the project's hardware profile. */
export function estimateProjectMotionCost(project: Project, motionId: string, profile: HardwareProfile, opts: { redrawHz?: number; thresholds?: Partial<CostThresholds> } = {}): MotionCost {
  const motion = project.motions[motionId];
  if (!motion) throw new Error(`Motion "${motionId}" not found`);
  return estimateMotionCost(motion, renderTargetFromProfile(profile, { redrawHz: opts.redrawHz }), { project, thresholds: opts.thresholds });
}

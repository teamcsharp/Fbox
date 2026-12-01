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
 */
import { estimateScreenCost } from '@fm1box/canvas';
import { compileGraph } from '@fm1box/instruments';
import { estimateProjectMotionCost } from '@fm1box/motion';
import type { Confidence, HardwareProfile, Project } from '@fm1box/project-model';

export type BudgetCategory = 'appFlash' | 'staticRam' | 'dynamicRam' | 'stack' | 'audioBuffers' | 'graphics' | 'storage' | 'dspCpu';
export type BudgetSource = 'estimate' | 'measured' | 'unknown';
export type BudgetStatus = 'ok' | 'warn' | 'over' | 'unknown';

export interface BudgetItem {
  id: string;
  label: string;
  kind: 'instrument' | 'graph' | 'screen' | 'widget' | 'motion' | 'asset' | 'library' | 'function' | 'section' | 'runtime' | 'platform';
  /** Project entity to select when the item is clicked. */
  entity?: { type: 'screen' | 'widget' | 'graph' | 'node' | 'motion' | 'asset' | 'instrument'; id: string; parentId?: string };
  value: number;
  source: BudgetSource;
  confidence: Confidence;
  detail?: string;
  children?: BudgetItem[];
}

export interface BudgetLine {
  category: BudgetCategory;
  label: string;
  unit: 'bytes' | 'fraction';
  used: number | null;
  limit: number | null;
  /** used / limit, or null when either is unknown. */
  fraction: number | null;
  source: BudgetSource;
  confidence: Confidence;
  limitConfidence: Confidence;
  limitEvidence?: string;
  status: BudgetStatus;
  items: BudgetItem[];
  notes: string[];
}

/** Measured after a build (linker map + package) — recorded by the SDK package. */
export interface BuildMeasurement {
  at: string;
  projectRevision: number | null;
  target: string;
  packageSha256?: string;
  /** Bytes of the application image written to the app flash region. */
  appImageBytes: number;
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
  /** Fraction of CPU time spent idle while the test sequence played (1 = fully idle). */
  cpuIdleFraction?: number;
  audioUnderruns?: number;
  stackHighWaterBytes?: number;
  heapHighWaterBytes?: number;
  note?: string;
}

export interface Measurements {
  build?: BuildMeasurement;
  runtime?: RuntimeMeasurement;
}

export interface BudgetVerdict {
  /** True only when a measured build exists, matches the current design revision and nothing is over budget. */
  deployable: boolean;
  blockers: string[];
  warnings: string[];
}

export interface BudgetSuggestion {
  category: BudgetCategory;
  title: string;
  detail: string;
  /** Estimated saving in the line's unit; null when it cannot be estimated. */
  saving: number | null;
  entity?: BudgetItem['entity'];
}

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
}

export const WARN_FRACTION = 0.85;

const now = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now());
const statusOf = (fraction: number | null): BudgetStatus => (fraction == null ? 'unknown' : fraction > 1 ? 'over' : fraction >= WARN_FRACTION ? 'warn' : 'ok');
const sum = (items: BudgetItem[]): number => items.reduce((a, i) => a + i.value, 0);

// Per-entity caches keyed by object identity. The project store shares structure between revisions, so
// an untouched screen / graph / motion keeps its identity and its cached cost: an edit recomputes only
// what changed (target: cached estimates well under 500 ms).
type ScreenCost = ReturnType<typeof estimateScreenCost>;
type GraphResult = ReturnType<typeof compileGraph>;
type MotionCost = ReturnType<typeof estimateProjectMotionCost>;
const screenCache = new WeakMap<object, { assets: unknown; components: unknown; cost: ScreenCost }>();
const graphCache = new WeakMap<object, { profile: unknown; result: GraphResult }>();
const motionCache = new WeakMap<object, { assets: unknown; screens: unknown; cost: MotionCost }>();

export interface ComputeOptions {
  measurements?: Measurements;
  /** Revision of the project the measurements must match to count as current. */
  revision?: number | null;
}

export function computeBudget(project: Project, profile: HardwareProfile, opts: ComputeOptions = {}): BudgetReport {
  const t0 = now();
  const errors: BudgetReport['errors'] = [];
  const m = opts.measurements ?? {};
  const mem = profile.memory;

  // ---- estimates ---------------------------------------------------------------------------------
  const flashItems: BudgetItem[] = [];
  const staticRamItems: BudgetItem[] = [];
  const audioItems: BudgetItem[] = [];
  const graphicsItems: BudgetItem[] = [];
  const storageItems: BudgetItem[] = [];
  const cpuItems: BudgetItem[] = [];
  const suggestions: BudgetSuggestion[] = [];
  const blockers: string[] = [];
  const warnings: string[] = [];
  let bandBufferBytes = 0;
  let cpuOpsPerSample: number | null = 0;
  let cpuFractionEstimate: number | null = 0;

  for (const screenId of project.screenOrder.length ? project.screenOrder : Object.keys(project.screens)) {
    const screen = project.screens[screenId];
    if (!screen) continue;
    try {
      let hit = screenCache.get(screen);
      if (!hit || hit.assets !== project.assets || hit.components !== project.components) {
        hit = { assets: project.assets, components: project.components, cost: estimateScreenCost(project, screenId) };
        screenCache.set(screen, hit);
      }
      const c = hit.cost;
      bandBufferBytes = Math.max(bandBufferBytes, c.total.bandBufferBytes);
      flashItems.push({
        id: `screen:${screenId}`, label: `Screen "${screen.name}"`, kind: 'screen', entity: { type: 'screen', id: screenId }, value: c.total.romBytes,
        source: 'estimate', confidence: 'inferred',
        detail: `display list ${c.total.displayListBytes} B, tables ${c.total.tableBytes} B, fonts ${c.total.fontBytes} B, images ${c.total.assetBytes} B (fonts/images shared with other screens are counted per screen: upper bound)`,
        children: c.widgets.map((w) => ({
          id: `widget:${screenId}:${w.widgetId}`, label: `${w.type} ${w.widgetId}`, kind: 'widget' as const, entity: { type: 'widget' as const, id: w.widgetId, parentId: screenId },
          value: w.romBytes + w.assetBytes, source: 'estimate' as const, confidence: 'inferred' as const, detail: `${w.ops} draw ops, draw cost ${Math.round(w.drawCost)}`,
        })).sort((a, b) => b.value - a.value),
      });
      if (c.total.ramBytes > 0) {
        staticRamItems.push({ id: `screen-ram:${screenId}`, label: `Screen "${screen.name}" binding slots + live buffers`, kind: 'screen', entity: { type: 'screen', id: screenId }, value: c.total.ramBytes, source: 'estimate', confidence: 'inferred' });
      }
    } catch (e) {
      errors.push({ where: `screen ${screenId}`, message: (e as Error).message });
    }
  }

  for (const graph of Object.values(project.graphs)) {
    try {
      let hit = graphCache.get(graph);
      if (!hit || hit.profile !== profile) {
        hit = { profile, result: compileGraph(graph, { profile, customKernels: project.settings['instruments.customKernels'] as Record<string, unknown> | undefined }) };
        graphCache.set(graph, hit);
      }
      const r = hit.result.resources;
      if (!r) {
        errors.push({ where: `graph ${graph.id}`, message: `DSP graph "${graph.name}" does not compile: ${hit.result.findings.slice(0, 2).map((f) => (f as { message?: string }).message ?? '').join('; ')}` });
        cpuOpsPerSample = null; cpuFractionEstimate = null;
        continue;
      }
      const entity = { type: 'graph' as const, id: graph.id };
      flashItems.push({
        id: `graph:${graph.id}`, label: `DSP "${graph.name}" code + tables`, kind: 'graph', entity, value: r.flashBytes, source: 'estimate', confidence: 'inferred', detail: r.basis,
        children: r.nodes.filter((n) => n.codeBytes > 0).map((n) => ({ id: `node-code:${graph.id}:${n.node}`, label: `${n.type}`, kind: 'function' as const, entity: { type: 'node' as const, id: n.node, parentId: graph.id }, value: n.codeBytes, source: 'estimate' as const, confidence: 'inferred' as const })),
      });
      const buffers = r.nodes.reduce((a, n) => a + n.bufferBytes, 0);
      const state = r.ramBytes - buffers;
      // Voice state and buffers are RAM. They are never added to flash.
      staticRamItems.push({
        id: `graph-state:${graph.id}`, label: `DSP "${graph.name}" voice + node state (${r.voices} voice${r.voices === 1 ? '' : 's'})`, kind: 'graph', entity, value: Math.max(0, state), source: 'estimate', confidence: 'inferred',
        children: r.nodes.map((n) => ({ id: `node-state:${graph.id}:${n.node}`, label: `${n.type} ×${n.instances}`, kind: 'function' as const, entity: { type: 'node' as const, id: n.node, parentId: graph.id }, value: n.stateBytes, source: 'estimate' as const, confidence: 'inferred' as const })),
      });
      audioItems.push({ id: `graph-buffers:${graph.id}`, label: `DSP "${graph.name}" audio/delay buffers`, kind: 'graph', entity, value: buffers, source: 'estimate', confidence: 'inferred' });
      cpuItems.push({ id: `graph-cpu:${graph.id}`, label: `DSP "${graph.name}"`, kind: 'graph', entity, value: r.opsPerSample, source: 'estimate', confidence: 'inferred', detail: 'weighted operations per output frame (all voices)' });
      if (cpuOpsPerSample != null) cpuOpsPerSample += r.opsPerSample;
      if (cpuFractionEstimate != null) cpuFractionEstimate = r.usage.cpu == null ? null : cpuFractionEstimate + r.usage.cpu;
      if (r.voices > 1) {
        suggestions.push({ category: 'staticRam', title: `Reduce polyphony of "${graph.name}"`, detail: `Each voice costs about ${Math.round(r.ramBytes / r.voices)} bytes of RAM and ${Math.round(r.opsPerSample / r.voices)} ops/sample.`, saving: Math.round(r.ramBytes / r.voices), entity });
      }
    } catch (e) {
      errors.push({ where: `graph ${graph.id}`, message: (e as Error).message });
      cpuOpsPerSample = null; cpuFractionEstimate = null;
    }
  }

  for (const motion of Object.values(project.motions)) {
    try {
      let hit = motionCache.get(motion);
      if (!hit || hit.assets !== project.assets || hit.screens !== project.screens) {
        hit = { assets: project.assets, screens: project.screens, cost: estimateProjectMotionCost(project, motion.id, profile) };
        motionCache.set(motion, hit);
      }
      const c = hit.cost;
      const entity = { type: 'motion' as const, id: motion.id };
      if (c.flashBytes > 0) flashItems.push({ id: `motion:${motion.id}`, label: `Motion "${motion.name}"`, kind: 'motion', entity, value: c.flashBytes, source: 'estimate', confidence: 'inferred', detail: `sprite ${c.spriteFlashBytes} B, tables ${c.tableBytes} B` });
      if (c.extraRamBytes > 0) graphicsItems.push({ id: `motion-ram:${motion.id}`, label: `Motion "${motion.name}" scratch buffers`, kind: 'motion', entity, value: c.extraRamBytes, source: 'estimate', confidence: 'inferred' });
      if (c.classification === 'unsupported') blockers.push(`Motion "${motion.name}" is not supported on this hardware: ${c.reason}`);
      else if (c.classification === 'expensive') warnings.push(`Motion "${motion.name}" is expensive: ${c.reason}`);
      if (c.alternative && c.classification !== 'ok') {
        suggestions.push({ category: 'graphics', title: `Use ${c.alternative.kind}${c.alternative.direction ? ` (${c.alternative.direction})` : ''} instead of ${c.kind} for "${motion.name}"`, detail: c.alternative.note, saving: null, entity });
      }
    } catch (e) {
      errors.push({ where: `motion ${motion.id}`, message: (e as Error).message });
    }
  }

  if (bandBufferBytes > 0) graphicsItems.unshift({ id: 'band-buffer', label: 'Display band buffer', kind: 'runtime', value: bandBufferBytes, source: 'estimate', confidence: 'verified-source', detail: 'one band of the display (the firmware has no full framebuffer)' });
  const a = profile.audio;
  if (a.blockSize.value != null && a.channels.value != null) {
    audioItems.unshift({ id: 'audio-block', label: 'Output block buffer', kind: 'runtime', value: a.blockSize.value * a.channels.value * 4, source: 'estimate', confidence: a.blockSize.confidence, detail: `${a.blockSize.value} frames × ${a.channels.value} channels × 32-bit` });
  }
  for (const asset of Object.values(project.assets)) {
    if (asset.kind === 'sample') storageItems.push({ id: `asset:${asset.id}`, label: `Sample "${asset.name}"`, kind: 'asset', entity: { type: 'asset', id: asset.id }, value: asset.bytes, source: 'estimate', confidence: 'inferred', detail: 'stored in the sample/user storage region, not in application flash' });
  }

  // ---- lines -----------------------------------------------------------------------------------------
  const lines: BudgetLine[] = [];
  const build = m.build;
  const buildCurrent = !!build && (opts.revision == null || build.projectRevision == null || build.projectRevision === opts.revision);
  const line = (category: BudgetCategory, label: string, used: number | null, limitFact: { value: number | null; confidence: Confidence; evidence?: string } | null, source: BudgetSource, confidence: Confidence, items: BudgetItem[], notes: string[], unit: 'bytes' | 'fraction' = 'bytes'): BudgetLine => {
    const limit = limitFact?.value ?? null;
    const fraction = unit === 'fraction' ? used : used != null && limit != null && limit > 0 ? used / limit : null;
    const l: BudgetLine = {
      category, label, unit, used, limit, fraction, source: used == null ? 'unknown' : source, confidence: used == null ? 'unknown' : confidence,
      limitConfidence: limitFact?.confidence ?? 'unknown', limitEvidence: limitFact?.evidence, status: statusOf(fraction),
      items: items.sort((x, y) => y.value - x.value), notes,
    };
    lines.push(l);
    return l;
  };

  // Application flash: usable app flash from the profile — never the physical flash size.
  const flashNotes = [`Limit is the usable application area (${mem.flashAppBytes.evidence ?? 'hardware profile'}), not the ${mem.flashPhysicalBytes.value ?? '?'}-byte physical flash.`];
  if (build) {
    const measuredItems: BudgetItem[] = Object.entries(build.flashByCategory ?? {}).map(([k, v]) => ({ id: `flash-cat:${k}`, label: k, kind: 'section' as const, value: v, source: 'measured' as const, confidence: 'measured' as const }));
    for (const s of (build.topSymbols ?? []).filter((x) => x.region === 'flash').slice(0, 40)) measuredItems.push({ id: `sym:${s.name}`, label: s.name, kind: 'function', value: s.bytes, source: 'measured', confidence: 'measured', detail: s.object });
    if (!buildCurrent) flashNotes.push('The measured build is older than the current design; estimates of the design are listed below it.');
    line('appFlash', 'App flash', build.appImageBytes, mem.flashAppBytes, 'measured', 'measured', [...measuredItems, ...flashItems], flashNotes);
  } else {
    flashNotes.push('Estimate covers design content only (screens, DSP, motions). Platform, engine and library code are unknown until the first build is measured.');
    line('appFlash', 'App flash', flashItems.length ? sum(flashItems) : 0, mem.flashAppBytes, 'estimate', 'inferred', flashItems, flashNotes);
  }

  const ramLimit = mem.ramBytes;
  if (build) {
    const ramItems: BudgetItem[] = Object.entries(build.ramByCategory ?? {}).map(([k, v]) => ({ id: `ram-cat:${k}`, label: k, kind: 'section' as const, value: v, source: 'measured' as const, confidence: 'measured' as const }));
    for (const s of (build.topSymbols ?? []).filter((x) => x.region === 'ram').slice(0, 40)) ramItems.push({ id: `sym:${s.name}`, label: s.name, kind: 'function', value: s.bytes, source: 'measured', confidence: 'measured', detail: s.object });
    line('staticRam', 'Static RAM', build.staticRamBytes, ramLimit, 'measured', 'measured', [...ramItems, ...staticRamItems], ['.data + .bss from the linker map. Includes voice state, audio and graphics buffers when they are statically allocated.']);
  } else {
    line('staticRam', 'Static RAM', sum(staticRamItems), ramLimit, 'estimate', 'inferred', staticRamItems, ['Design state only; platform and library statics are unknown until a build is measured.']);
  }
  const heapUsed = m.runtime?.heapHighWaterBytes ?? null;
  line('dynamicRam', 'Heap', heapUsed, build?.heapBytes != null ? { value: build.heapBytes, confidence: 'measured' } : mem.heapBytes, 'measured', 'measured', [],
    heapUsed == null ? ['Unknown: no runtime high-water mark has been measured. FM1box-generated code does not allocate in the audio path.'] : [`High-water mark from ${m.runtime!.source}.`]);
  const stackUsed = m.runtime?.stackHighWaterBytes ?? null;
  line('stack', 'Stack', stackUsed, build?.stackBytes != null ? { value: build.stackBytes, confidence: 'measured' } : mem.stackBytes, 'measured', 'measured', [],
    stackUsed == null ? ['Unknown: stack size and high-water mark have not been measured.'] : [`High-water mark from ${m.runtime!.source}.`]);
  line('audioBuffers', 'Audio buffers', audioItems.length ? sum(audioItems) : 0, ramLimit, 'estimate', 'inferred', audioItems, ['RAM (never flash). Shown as a share of total RAM.']);
  line('graphics', 'Graphics', graphicsItems.length ? sum(graphicsItems) : 0, ramLimit, 'estimate', 'inferred', graphicsItems, ['Band buffer and transition scratch buffers (RAM). Image and font data are part of app flash.']);
  line('storage', 'Samples / storage', storageItems.length ? sum(storageItems) : 0, mem.storageBytes, 'estimate', 'inferred', storageItems, ['User storage region; separate from application flash.']);

  // DSP CPU / timing headroom
  const rt = m.runtime;
  if (rt?.cpuIdleFraction != null) {
    line('dspCpu', 'CPU', 1 - rt.cpuIdleFraction, { value: 1, confidence: 'measured' }, 'measured', rt.source === 'device' ? 'measured' : 'observed', cpuItems,
      [`Measured busy fraction on the ${rt.source}${rt.source === 'emulator' ? ' (emulated timing is not proof of hardware timing)' : ''}.`, ...(rt.audioUnderruns ? [`${rt.audioUnderruns} audio underruns recorded.`] : [])], 'fraction');
  } else {
    line('dspCpu', 'CPU', cpuItems.length ? cpuFractionEstimate : 0, { value: 1, confidence: profile.cpu.mhz.confidence }, 'estimate', 'inferred', cpuItems,
      cpuFractionEstimate == null && cpuItems.length ? [`Unknown: the CPU clock is not established, so ${cpuOpsPerSample ?? '?'} ops/sample cannot be converted to a load figure. Run the design in the emulator to measure it.`] : ['Estimated DSP load; run the design in the emulator or on a device to measure it.'], 'fraction');
  }

  // ---- RAM total + verdict ---------------------------------------------------------------------------------
  const ramLines = lines.filter((l) => ['staticRam', 'dynamicRam', 'stack', 'audioBuffers', 'graphics'].includes(l.category));
  // With a measured build, statics already contain the estimated buffers: do not count them twice.
  const counted = build ? ramLines.filter((l) => ['staticRam', 'dynamicRam', 'stack'].includes(l.category)) : ramLines;
  const ramUsed = counted.reduce((acc, l) => acc + (l.used ?? 0), 0);
  const includesUnknown = counted.some((l) => l.used == null);
  const ramFraction = ramLimit.value ? ramUsed / ramLimit.value : null;
  const ramTotal = { used: ramUsed, limit: ramLimit.value, fraction: ramFraction, status: statusOf(ramFraction), includesUnknown };

  for (const l of lines) {
    if (l.status === 'over') blockers.push(`${l.label} is over budget: ${fmt(l)}.`);
    else if (l.status === 'warn') warnings.push(`${l.label} is at ${Math.round((l.fraction ?? 0) * 100)}% of its limit.`);
  }
  if (ramTotal.status === 'over') blockers.push(`Total RAM is over budget: ${ramUsed} of ${ramLimit.value} bytes.`);
  if (!build) blockers.push('No measured build: build the project so flash and RAM use are measured from the linker map before deploying.');
  else if (!buildCurrent) blockers.push('The measured build does not match the current design revision: rebuild before deploying.');
  if (errors.length) warnings.push(`${errors.length} part(s) of the design could not be estimated and are not included.`);
  if (rt?.audioUnderruns) warnings.push(`${rt.audioUnderruns} audio underruns were recorded in the last runtime test.`);

  const biggest = (items: BudgetItem[], category: BudgetCategory) => {
    const top = [...items].sort((x, y) => y.value - x.value)[0];
    if (top && top.value > 0) suggestions.push({ category, title: `Largest ${category === 'appFlash' ? 'flash' : 'RAM'} user: ${top.label}`, detail: top.detail ?? 'Review whether it can be simplified, shared or reduced in size.', saving: null, entity: top.entity });
  };
  const flashLine = lines.find((l) => l.category === 'appFlash')!;
  if (flashLine.status === 'over' || flashLine.status === 'warn') biggest(flashItems, 'appFlash');
  if (ramTotal.status === 'over' || ramTotal.status === 'warn') biggest([...staticRamItems, ...audioItems, ...graphicsItems], 'staticRam');

  return {
    profileId: profile.id, lines, ramTotal,
    verdict: { deployable: blockers.length === 0, blockers, warnings },
    suggestions, errors, computeMs: now() - t0,
    measuredBuildAt: build?.at ?? null, measuredRuntimeAt: rt?.at ?? null,
  };
}

function fmt(l: BudgetLine): string {
  if (l.unit === 'fraction') return `${Math.round((l.used ?? 0) * 100)}%`;
  return `${l.used} of ${l.limit} bytes`;
}

export function formatBytes(n: number | null): string {
  if (n == null) return 'unknown';
  if (n < 1024) return `${Math.round(n)} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} KiB`;
  return `${(n / 1024 / 1024).toFixed(2)} MiB`;
}

/** Compact, model-friendly summary of a report. */
export function summarizeBudget(report: BudgetReport) {
  return {
    deployable: report.verdict.deployable,
    blockers: report.verdict.blockers,
    warnings: report.verdict.warnings,
    lines: report.lines.map((l) => ({
      category: l.category, used: l.used, limit: l.limit, percent: l.fraction == null ? null : Math.round(l.fraction * 1000) / 10,
      source: l.source, status: l.status, top: l.items.slice(0, 3).map((i) => ({ label: i.label, value: Math.round(i.value) })),
    })),
    ramTotal: report.ramTotal,
    suggestions: report.suggestions.slice(0, 5).map((s) => ({ title: s.title, detail: s.detail, saving: s.saving })),
    measuredBuildAt: report.measuredBuildAt, measuredRuntimeAt: report.measuredRuntimeAt,
  };
}

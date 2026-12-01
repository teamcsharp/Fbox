/**
 * @fm1box/budget/node — budget tools for the agent, the bridge's deploy gate and measurement recording.
 * Measurements live beside the project (`.fm1box/measurements.json`): they are derived data, not design,
 * so they are not part of the undo history. Each measurement is stamped with the fingerprint of the design
 * it was taken on; a measurement of another design is reported as stale and never unlocks deployment.
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { z } from 'zod';
import { getHardwareProfile } from '@fm1box/project-model';
import { defineTool, fail, type HostServices, type ToolRegistry } from '@fm1box/tools';
import { computeBudget, designFingerprint, findBudgetItem, summarizeBudget, type BudgetCategory, type BudgetReport, type Measurements } from './index';

const MEASUREMENTS_FILE = '.fm1box/measurements.json';
const Fingerprint = z.string().regex(/^fp1-[a-f0-9]{32}$/);

const BuildMeasurementSchema = z.object({
  at: z.string().optional(),
  projectRevision: z.number().int().nullable().optional(),
  designFingerprint: Fingerprint.optional(),
  target: z.string().max(80),
  packageSha256: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  appImageBytes: z.number().int().nonnegative(),
  appSlotBytes: z.number().int().positive().optional().describe('App slot of the measured package flash layout (bytes): the app-flash limit of this build.'),
  layout: z.string().max(40).optional().describe('Flash layout id of the measured package, e.g. community-fm1 or official.'),
  staticRamBytes: z.number().int().nonnegative(),
  stackBytes: z.number().int().nonnegative().optional(),
  heapBytes: z.number().int().nonnegative().optional(),
  flashByCategory: z.record(z.string(), z.number().nonnegative()).optional(),
  ramByCategory: z.record(z.string(), z.number().nonnegative()).optional(),
  topSymbols: z.array(z.object({ name: z.string().max(200), bytes: z.number().nonnegative(), region: z.enum(['flash', 'ram']), object: z.string().max(200).optional() })).max(200).optional(),
  topObjects: z.array(z.object({ name: z.string().max(200), flashBytes: z.number().nonnegative(), ramBytes: z.number().nonnegative() })).max(200).optional(),
});
const RuntimeMeasurementSchema = z.object({
  at: z.string().optional(),
  source: z.enum(['emulator', 'device']),
  packageSha256: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  designFingerprint: Fingerprint.optional(),
  cpuIdleFraction: z.number().min(0).max(1).optional(),
  audioUnderruns: z.number().int().nonnegative().optional(),
  stackHighWaterBytes: z.number().int().nonnegative().optional(),
  heapHighWaterBytes: z.number().int().nonnegative().optional(),
  note: z.string().max(300).optional(),
});
/** Shape of the file on disk (it may have been written by an older version or edited by hand). */
const StoredSchema = z.object({
  build: BuildMeasurementSchema.extend({ at: z.string(), projectRevision: z.number().int().nullable() }).optional(),
  runtime: RuntimeMeasurementSchema.extend({ at: z.string() }).optional(),
});

/** The budget service of the main process: reads and records the measurements of the open project and computes its report. */
export interface BudgetService {
  /** The recorded measurements (an unreadable file reads as "nothing measured"). */
  measurements(): Promise<Measurements>;
  /** Budget report of the open project with its recorded measurements. */
  report(): Promise<BudgetReport>;
  /**
   * Record a build measurement. It counts for the open design only when it names the design it was built from
   * (designFingerprint, or projectRevision equal to the open revision); without either it is recorded unmatched
   * and blocks deployment until a rebuild.
   */
  recordBuild(m: z.infer<typeof BuildMeasurementSchema>): Promise<void>;
  /** Record a runtime measurement; it counts for the open design only when its designFingerprint matches. */
  recordRuntime(m: z.infer<typeof RuntimeMeasurementSchema>): Promise<void>;
  /** Forget every recorded measurement. */
  clear(): Promise<void>;
  /** Fingerprint and revision of the open design: a build pipeline reads it when the build STARTS. */
  design(): { fingerprint: string; revision: number };
}

/** Create the budget service; measurements are stored in `.fm1box/measurements.json` beside the open project. */
export function createBudgetService(host: HostServices): BudgetService {
  const file = () => host.resolveInProject(MEASUREMENTS_FILE);
  const read = async (): Promise<Measurements> => {
    let text: string;
    try { text = await readFile(file(), 'utf8'); } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return {};
      throw e;
    }
    let raw: unknown;
    try { raw = JSON.parse(text); } catch { raw = undefined; }
    const parsed = StoredSchema.safeParse(raw);
    if (!parsed.success) {
      // An unreadable file must not unlock anything: treat it as "nothing measured" and say so.
      host.log('warn', 'budget', `Ignoring ${MEASUREMENTS_FILE}: it is not a valid measurements file (${parsed.error.issues[0]?.message ?? 'not JSON'}). Rebuild to measure again.`);
      return {};
    }
    return parsed.data as Measurements;
  };
  const write = async (m: Measurements): Promise<void> => {
    const f = file();
    await mkdir(dirname(f), { recursive: true });
    const tmp = `${f}.tmp-${process.pid}`;
    await writeFile(tmp, JSON.stringify(m, null, 2), 'utf8');
    await rename(tmp, f);
    host.emit('service:status', { service: 'budget', event: 'measurements-changed' });
  };
  const design = () => {
    const store = host.requireStore();
    return { fingerprint: designFingerprint(store.project), revision: store.revision };
  };
  return {
    measurements: read,
    design,
    async report() {
      const store = host.requireStore();
      const profile = getHardwareProfile(store.project.hardwareProfileId);
      return computeBudget(store.project, profile, { measurements: await read(), revision: store.revision });
    },
    async recordBuild(m) {
      const d = design();
      const cur = await read();
      // The caller must name the design it built: its fingerprint, or the revision of this session it started from.
      // A build of another revision, or one that names neither, is recorded WITHOUT the current fingerprint: it
      // cannot be matched to the open design and blocks deployment until a rebuild (never "current" by default).
      const fingerprint = m.designFingerprint ?? (m.projectRevision != null && m.projectRevision === d.revision ? d.fingerprint : undefined);
      if (m.designFingerprint == null && m.projectRevision == null) host.log('warn', 'budget', 'budget.recordBuild without designFingerprint or projectRevision: recorded as unmatched (it blocks deployment until a build that names its design).');
      const { designFingerprint: _given, ...rest } = m;
      await write({ ...cur, build: { ...rest, at: m.at ?? new Date().toISOString(), projectRevision: m.projectRevision ?? null, ...(fingerprint ? { designFingerprint: fingerprint } : {}) } });
    },
    async recordRuntime(m) {
      const d = design();
      const cur = await read();
      // Only a run that names the design it ran (fingerprint taken when the run started) counts for that design.
      if (m.designFingerprint == null) host.log('warn', 'budget', 'budget.recordRuntime without designFingerprint: recorded as unmatched (shown as "re-run needed").');
      await write({ ...cur, runtime: { ...m, at: m.at ?? new Date().toISOString() } });
    },
    async clear() { await write({}); },
  };
}

const CATEGORIES = ['appFlash', 'staticRam', 'dynamicRam', 'stack', 'audioBuffers', 'graphics', 'storage', 'dspCpu'] as const;

/** Register the budget.* tools (report, breakdown, verdict, suggest, designFingerprint, recordBuild, recordRuntime, measurements, clearMeasurements). */
export function registerBudgetTools(registry: ToolRegistry, service: BudgetService): void {
  registry.registerAll([
    defineTool({
      name: 'budget.report', family: 'budget', version: '1.1.0', readOnly: true, permissions: ['project.read'],
      description: 'Hardware budget of the open project: app flash, RAM (static, heap, stack, audio, graphics), samples and CPU — each labelled estimate / measured / unknown (stale when measured on an older design) — plus the deploy verdict.',
      input: z.object({}),
      handler: async () => summarizeBudget(await service.report()),
    }),
    defineTool({
      name: 'budget.breakdown', family: 'budget', version: '1.1.0', readOnly: true, permissions: ['project.read'],
      description: 'Per-instrument / screen / widget / asset / function / library breakdown of one budget category, largest first within each group (measured linker-map groups first, then the design estimate). Pass parent (an item id) to list its children.',
      input: z.object({ category: z.enum(CATEGORIES), offset: z.number().int().min(0).default(0), limit: z.number().int().min(1).max(100).default(25), parent: z.string().optional() }),
      handler: async (input) => {
        const report = await service.report();
        const line = report.lines.find((l) => l.category === (input.category as BudgetCategory));
        if (!line) return fail('not_found', `No budget category "${input.category}"`);
        let items = line.items;
        if (input.parent) {
          const p = findBudgetItem(items, input.parent);
          if (!p) return fail('not_found', `No item "${input.parent}" in ${input.category}`, { hint: 'Call budget.breakdown without parent to list item ids.' });
          items = p.children ?? [];
        }
        return {
          category: line.category, used: line.used, limit: line.limit, source: line.source, status: line.status, stale: line.stale, unit: line.itemUnit, notes: line.notes, total: items.length,
          items: items.slice(input.offset, input.offset + input.limit).map((i) => ({
            id: i.id, label: i.label, kind: i.kind, group: i.group, value: i.value == null ? null : Math.round(i.value * 10) / 10, source: i.source, confidence: i.confidence, detail: i.detail, children: i.children?.length ?? 0, entity: i.entity,
          })),
        };
      },
    }),
    defineTool({
      name: 'budget.verdict', family: 'budget', version: '1.1.0', readOnly: true, permissions: ['project.read'],
      description: 'Whether the open project may be deployed: false (with the reason) when anything is over budget (including a measured CPU with no headroom or audio underruns on the current design) or no measured build of the current design exists. Lists the lines that are unknown (they do not block). Used as a flashing safety gate.',
      input: z.object({}),
      handler: async () => { const r = await service.report(); return { ...r.verdict, measuredBuildAt: r.measuredBuildAt, measuredRuntimeAt: r.measuredRuntimeAt, buildStale: r.buildStale, runtimeStale: r.runtimeStale }; },
    }),
    defineTool({
      name: 'budget.suggest', family: 'budget', version: '1.0.0', readOnly: true, permissions: ['project.read'],
      description: 'Optimization suggestions for over-budget or near-limit categories. Suggestions are never applied automatically and never remove requested functionality.',
      input: z.object({}),
      handler: async () => { const r = await service.report(); return { suggestions: r.suggestions, note: 'Nothing has been changed. Apply a suggestion with the corresponding edit tool if the operator agrees.' }; },
    }),
    defineTool({
      name: 'budget.designFingerprint', family: 'budget', version: '1.0.0', readOnly: true, permissions: ['project.read'],
      description: 'Fingerprint and revision of the open design. A build pipeline reads it when a build starts and passes it to budget.recordBuild, so a design edited during the build is not mistaken for the one that was measured.',
      input: z.object({}),
      handler: () => service.design(),
    }),
    defineTool({
      name: 'budget.recordBuild', family: 'budget', version: '1.1.0', permissions: ['project.write'],
      description: 'Record measured sizes from a finished build (linker map + package, with the app slot and layout of the package). Called by the build pipeline. The measurement is tied to the design it was built from: pass designFingerprint (from budget.designFingerprint when the build started) or projectRevision; a build that names neither is recorded unmatched and blocks deployment.',
      input: BuildMeasurementSchema,
      handler: async (input) => { await service.recordBuild(input); return summarizeBudget(await service.report()); },
    }),
    defineTool({
      name: 'budget.recordRuntime', family: 'budget', version: '1.1.0', permissions: ['project.write'],
      description: 'Record runtime measurements (CPU idle fraction, underruns, stack/heap high-water marks) from an emulator or device test. Pass designFingerprint (taken when the run started) and the package sha256; without the fingerprint the run is recorded unmatched. Emulator values are shown as measured with an emulation caveat; 100% busy or any underrun on the current design blocks deployment.',
      input: RuntimeMeasurementSchema,
      handler: async (input) => { await service.recordRuntime(input); return summarizeBudget(await service.report()); },
    }),
    defineTool({
      name: 'budget.measurements', family: 'budget', version: '1.0.0', readOnly: true, permissions: ['project.read'],
      description: 'Raw recorded build and runtime measurements for the open project.',
      input: z.object({}),
      handler: () => service.measurements(),
    }),
    defineTool({
      name: 'budget.clearMeasurements', family: 'budget', version: '1.0.0', permissions: ['project.write'],
      description: 'Forget recorded measurements (the bar returns to estimates).',
      input: z.object({}),
      handler: async () => { await service.clear(); return { cleared: true }; },
    }),
  ]);
}

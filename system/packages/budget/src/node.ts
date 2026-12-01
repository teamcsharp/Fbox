/**
 * @fm1box/budget/node — budget tools for the agent, the bridge's deploy gate and measurement recording.
 * Measurements live beside the project (`.fm1box/measurements.json`): they are derived data, not design,
 * so they are not part of the undo history.
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { z } from 'zod';
import { getHardwareProfile } from '@fm1box/project-model';
import { defineTool, fail, type HostServices, type ToolRegistry } from '@fm1box/tools';
import { computeBudget, summarizeBudget, type BudgetCategory, type BudgetReport, type Measurements } from './index';

const MEASUREMENTS_FILE = '.fm1box/measurements.json';

const BuildMeasurementSchema = z.object({
  at: z.string().optional(),
  projectRevision: z.number().int().nullable().optional(),
  target: z.string().max(80),
  packageSha256: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  appImageBytes: z.number().int().nonnegative(),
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
  cpuIdleFraction: z.number().min(0).max(1).optional(),
  audioUnderruns: z.number().int().nonnegative().optional(),
  stackHighWaterBytes: z.number().int().nonnegative().optional(),
  heapHighWaterBytes: z.number().int().nonnegative().optional(),
  note: z.string().max(300).optional(),
});

export interface BudgetService {
  measurements(): Promise<Measurements>;
  report(): Promise<BudgetReport>;
  recordBuild(m: z.infer<typeof BuildMeasurementSchema>): Promise<void>;
  recordRuntime(m: z.infer<typeof RuntimeMeasurementSchema>): Promise<void>;
  clear(): Promise<void>;
}

export function createBudgetService(host: HostServices): BudgetService {
  const file = () => host.resolveInProject(MEASUREMENTS_FILE);
  const read = async (): Promise<Measurements> => {
    try { return JSON.parse(await readFile(file(), 'utf8')) as Measurements; } catch { return {}; }
  };
  const write = async (m: Measurements): Promise<void> => {
    const f = file();
    await mkdir(dirname(f), { recursive: true });
    const tmp = `${f}.tmp-${process.pid}`;
    await writeFile(tmp, JSON.stringify(m, null, 2), 'utf8');
    await rename(tmp, f);
    host.emit('service:status', { service: 'budget', event: 'measurements-changed' });
  };
  return {
    measurements: read,
    async report() {
      const store = host.requireStore();
      const profile = getHardwareProfile(store.project.hardwareProfileId);
      return computeBudget(store.project, profile, { measurements: await read(), revision: store.revision });
    },
    async recordBuild(m) {
      const store = host.requireStore();
      const cur = await read();
      await write({ ...cur, build: { ...m, at: m.at ?? new Date().toISOString(), projectRevision: m.projectRevision === undefined ? store.revision : m.projectRevision } });
    },
    async recordRuntime(m) {
      const cur = await read();
      await write({ ...cur, runtime: { ...m, at: m.at ?? new Date().toISOString() } });
    },
    async clear() { await write({}); },
  };
}

const CATEGORIES = ['appFlash', 'staticRam', 'dynamicRam', 'stack', 'audioBuffers', 'graphics', 'storage', 'dspCpu'] as const;

export function registerBudgetTools(registry: ToolRegistry, service: BudgetService): void {
  registry.registerAll([
    defineTool({
      name: 'budget.report', family: 'budget', version: '1.0.0', readOnly: true, permissions: ['project.read'],
      description: 'Hardware budget of the open project: app flash, RAM (static, heap, stack, audio, graphics), storage and CPU — each labelled estimate / measured / unknown — plus the deploy verdict.',
      input: z.object({}),
      handler: async () => summarizeBudget(await service.report()),
    }),
    defineTool({
      name: 'budget.breakdown', family: 'budget', version: '1.0.0', readOnly: true, permissions: ['project.read'],
      description: 'Per-instrument / screen / asset / function / library breakdown of one budget category, largest first.',
      input: z.object({ category: z.enum(CATEGORIES), offset: z.number().int().min(0).default(0), limit: z.number().int().min(1).max(100).default(25), parent: z.string().optional() }),
      handler: async (input) => {
        const report = await service.report();
        const line = report.lines.find((l) => l.category === (input.category as BudgetCategory));
        if (!line) return fail('not_found', `No budget category "${input.category}"`);
        let items = line.items;
        if (input.parent) {
          const p = items.find((i) => i.id === input.parent);
          if (!p) return fail('not_found', `No item "${input.parent}" in ${input.category}`, { hint: 'Call budget.breakdown without parent to list item ids.' });
          items = p.children ?? [];
        }
        return {
          category: line.category, used: line.used, limit: line.limit, source: line.source, status: line.status, notes: line.notes, total: items.length,
          items: items.slice(input.offset, input.offset + input.limit).map((i) => ({ id: i.id, label: i.label, kind: i.kind, value: Math.round(i.value), source: i.source, confidence: i.confidence, detail: i.detail, children: i.children?.length ?? 0, entity: i.entity })),
        };
      },
    }),
    defineTool({
      name: 'budget.verdict', family: 'budget', version: '1.0.0', readOnly: true, permissions: ['project.read'],
      description: 'Whether the open project may be deployed: false when anything is over budget or no current measured build exists. Used as a flashing safety gate.',
      input: z.object({}),
      handler: async () => { const r = await service.report(); return { ...r.verdict, measuredBuildAt: r.measuredBuildAt, measuredRuntimeAt: r.measuredRuntimeAt }; },
    }),
    defineTool({
      name: 'budget.suggest', family: 'budget', version: '1.0.0', readOnly: true, permissions: ['project.read'],
      description: 'Optimization suggestions for over-budget or near-limit categories. Suggestions are never applied automatically and never remove requested functionality.',
      input: z.object({}),
      handler: async () => { const r = await service.report(); return { suggestions: r.suggestions, note: 'Nothing has been changed. Apply a suggestion with the corresponding edit tool if the operator agrees.' }; },
    }),
    defineTool({
      name: 'budget.recordBuild', family: 'budget', version: '1.0.0', permissions: ['project.write'],
      description: 'Record measured sizes from a finished build (linker map + package). Called by the build pipeline.',
      input: BuildMeasurementSchema,
      handler: async (input) => { await service.recordBuild(input); return summarizeBudget(await service.report()); },
    }),
    defineTool({
      name: 'budget.recordRuntime', family: 'budget', version: '1.0.0', permissions: ['project.write'],
      description: 'Record runtime measurements (CPU idle fraction, underruns, stack/heap high-water marks) from an emulator or device test.',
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

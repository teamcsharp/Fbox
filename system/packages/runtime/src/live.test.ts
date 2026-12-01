/**
 * Live smoke test: runs the real detectSystem() + discoverDependencies() on this machine and writes
 * system/tests/results/system-detect.json. It asserts invariants that hold on any machine (internal
 * consistency, no guessed values); the JSON is the evidence to compare against the actual hardware.
 *
 * Skips (with the reason in the test name) when FM1BOX_SKIP_LIVE=1 or the platform has no detection routine.
 */
import { promises as fsp } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { findModel, planProvisioning, recommendModels, summarizeDependencies, summarizeSystem, versionAtLeast } from './index';
import { createMemoryHost, createRuntimeService, defaultOllamaModelsDir, detectSystem, discoverDependencies, ollamaBaseUrlFromEnv, queryOllamaApi, createNetGateway } from './node';
import { defaultSettings } from './settings';

const here = path.dirname(fileURLToPath(import.meta.url));
const resultsFile = path.resolve(here, '../../../tests/results/system-detect.json');

const skipReason = process.env.FM1BOX_SKIP_LIVE === '1'
  ? 'FM1BOX_SKIP_LIVE=1'
  : !['win32', 'linux', 'darwin'].includes(process.platform) ? `no detection routine for ${process.platform}` : null;

describe.skipIf(skipReason !== null)(`live system detection${skipReason ? ` (skipped: ${skipReason})` : ''}`, () => {
  it('detects this machine, discovers dependencies and writes tests/results/system-detect.json', async () => {
    const system = await detectSystem({
      paths: { workspace: path.join(os.homedir(), 'Documents', 'FM1box'), models: defaultOllamaModelsDir().path, appData: os.tmpdir() },
    });
    const discovery = await discoverDependencies();
    const recommendation = recommendModels(system);
    const ollama = discovery.reports.find((r) => r.id === 'ollama')!;
    const models = ((ollama.extra?.models ?? []) as { name: string }[] | null)?.map((m) => m.name) ?? [];
    const plan = planProvisioning({ system, dependencies: discovery.reports, offline: false, installedModels: models });

    await fsp.mkdir(path.dirname(resultsFile), { recursive: true });
    await fsp.writeFile(resultsFile, `${JSON.stringify({
      generatedBy: '@fm1box/runtime live.test.ts',
      summary: { system: summarizeSystem(system), dependencies: summarizeDependencies(discovery.reports) },
      system, dependencies: discovery,
      recommendation,
      provisioningPlan: plan.steps.map((s) => ({ id: s.id, kind: s.kind, title: s.title, downloadBytes: s.downloadBytes, selectedByDefault: s.selectedByDefault })),
    }, null, 2)}\n`);

    // Facts Node itself knows must agree with what was detected.
    expect(system.os.platform.value).toBe(process.platform);
    expect(system.os.arch.value).toBe(process.arch);
    expect(system.memory.totalBytes.value).toBeGreaterThan(256 * 1024 * 1024);
    expect(system.cpu.logicalCores.value).toBe(os.availableParallelism());
    if (system.cpu.physicalCores.value !== null) expect(system.cpu.physicalCores.value).toBeLessThanOrEqual(system.cpu.logicalCores.value!);

    // Every fact names its source; unknown stays null with an "unknown:" source.
    const walk = (v: unknown, trail: string): void => {
      if (Array.isArray(v)) return v.forEach((x, i) => walk(x, `${trail}[${i}]`));
      if (typeof v !== 'object' || v === null) return;
      const o = v as Record<string, unknown>;
      if ('value' in o && 'source' in o) {
        expect(typeof o.source, `${trail}.source`).toBe('string');
        expect((o.source as string).length, `${trail}.source`).toBeGreaterThan(0);
        if (o.value === null) expect(o.source as string, trail).toMatch(/^unknown: /);
      }
      for (const [k, x] of Object.entries(o)) walk(x, `${trail}.${k}`);
    };
    walk(system, 'system');

    for (const gpu of system.gpus.value ?? []) {
      if (gpu.memoryBytes.value !== null) expect(gpu.memoryBytes.value).toBeGreaterThan(64 * 1024 * 1024);
    }
    expect(system.acceleration.map((a) => a.id)).toEqual(['cuda', 'rocm', 'vulkan', 'metal', 'cpu']);
    expect(system.acceleration.find((a) => a.id === 'cpu')!.available).toBe(true);
    for (const d of system.disks) if (d.freeBytes.value !== null && d.totalBytes.value !== null) expect(d.freeBytes.value).toBeLessThanOrEqual(d.totalBytes.value);

    // Dependency reports: one per id, each with a state and (unless found) a remediation.
    expect(discovery.reports.map((r) => r.id)).toEqual(['ollama', 'blender', 'ghidra', 'java', 'zig', 'git', 'python', 'c-compiler', 'docker', 'jieli-toolchain']);
    for (const r of discovery.reports) {
      expect(['found', 'missing', 'outdated', 'incompatible']).toContain(r.state);
      if (r.state !== 'found') expect(r.remediation.length, `${r.id} remediation`).toBeGreaterThan(10);
      if (r.state === 'found' && r.id !== 'c-compiler') expect(r.path, `${r.id} path`).toBeTruthy();
    }
    // If an Ollama answers, its version and model list came from its own API.
    if (ollama.extra?.running) {
      expect(typeof ollama.extra.apiVersion).toBe('string');
      expect(Array.isArray(ollama.extra.models)).toBe(true);
    }
    expect(plan.steps.find((s) => s.id === 'ollama')).toBeTruthy();
  }, 120_000);

  it('reuses the Ollama that is already running on this machine without starting or stopping anything', async (ctx) => {
    const url = ollamaBaseUrlFromEnv(process.env);
    const api = await queryOllamaApi(createNetGateway({ getSettings: () => defaultSettings(), log: () => undefined }).fetch, url);
    // Only observe: when nothing is running, ensureOllama would start a process, which a smoke test must not do.
    // ...and only with a model this server is new enough for, so nothing has to be started side by side.
    const model = api.running ? api.models?.find((m) => versionAtLeast(api.version, findModel(m.name)?.requiresOllama ?? null) === true) : undefined;
    if (!model) return ctx.skip();
    const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'fm1box-live-'));
    const service = createRuntimeService(createMemoryHost(root));
    try {
      await service.init();
      const used = await service.ensureOllama(model.name);
      expect(used).toBe(url);
      expect(service.serviceList()).toEqual([expect.objectContaining({ id: 'ollama', state: 'external', managed: false, url, pid: null })]);
      await expect(service.serviceStop('ollama')).rejects.toMatchObject({ code: 'external_service' });
      await service.shutdown();
      expect((await queryOllamaApi(createNetGateway({ getSettings: () => defaultSettings(), log: () => undefined }).fetch, url)).running).toBe(true);
      // every request went to loopback and is in the audit log
      const audit = await service.auditLog(100);
      expect(audit.length).toBeGreaterThan(0);
      expect(audit.every((e) => e.class === 'loopback' && e.decision === 'allow')).toBe(true);
    } finally {
      await service.shutdown();
      await fsp.rm(root, { recursive: true, force: true }).catch(() => undefined);
    }
  }, 60_000);
});

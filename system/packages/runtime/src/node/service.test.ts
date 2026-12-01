import { promises as fsp } from 'node:fs';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_POLICY_SETTINGS, DefaultPolicy, ToolRegistry, type ApprovalRequest, type Permission, type ToolResult } from '@fm1box/tools';
import type { ProvisionPlan } from '../catalog';
import { JIELI_TOOLCHAIN_FILES, type DependencySummary } from '../deps';
import type { SettingsView } from '../settings';
import type { SystemSummary } from '../system';
import type { DiagnosticsBundle, SetupView, SmokeChecks, UninstallPlan } from '../wizard';
import type { Runner } from './exec';
import { listOllamaStoreModels } from './discover';
import { createMemoryHost, createRuntimeService, type RuntimeDeps, type RuntimeService } from './service';
import { json, removeDir, startServer, tempDir, type TestServer } from './test-helpers';
import { registerRuntimeTools, runtimeTools } from './tools';

/** No external program exists in these tests: every spawn "fails" with ENOENT, instantly. */
const noPrograms: Runner = async () => ({ ok: false, code: null, stdout: '', stderr: '', timedOut: false, error: 'ENOENT', durationMs: 0 });

let dir: string;
let ollama: TestServer;
let ollamaVersion: string;
let approvals: ApprovalRequest[];
let approve: boolean;
let live: RuntimeService[];

beforeEach(async () => {
  dir = await tempDir();
  ollamaVersion = '0.22.1';
  approvals = [];
  approve = true;
  live = [];
  ollama = await startServer((req, res) => {
    if (req.url === '/api/version') return json(res, 200, { version: ollamaVersion });
    if (req.url === '/api/tags') return json(res, 200, { models: [{ name: 'qwen3:8b', size: 5225388164, details: { parameter_size: '8.2B', quantization_level: 'Q4_K_M', family: 'qwen3' } }] });
    if (req.url === '/api/show') return json(res, 200, { capabilities: ['completion', 'tools', 'thinking'] });
    res.writeHead(404).end();
  });
});
afterEach(async () => {
  await Promise.all(live.map((s) => s.shutdown()));
  await ollama.close();
  await removeDir(dir);
});

async function boot(extra: RuntimeDeps = {}) {
  const host = createMemoryHost(dir);
  const service = createRuntimeService(host, { runner: noPrograms, env: { PATH: '', OLLAMA_HOST: `127.0.0.1:${ollama.port}` }, scanDefaultLocations: false, ...extra });
  live.push(service);
  const init = await service.init();
  const registry = new ToolRegistry({
    policy: new DefaultPolicy(() => ({ ...DEFAULT_POLICY_SETTINGS, ...service.policySettings() })),
    requestApproval: async (req) => { approvals.push(req); return approve; },
  });
  registerRuntimeTools(registry, service);
  const call = <T,>(name: string, input: unknown = {}, source: 'user' | 'agent' | 'extension' = 'user') => registry.invoke<T>(name, input, { source });
  const ok = async <T,>(name: string, input: unknown = {}): Promise<T> => {
    const r = await call<T>(name, input);
    if (!r.ok) throw new Error(`${name} failed: ${r.error.code} ${r.error.message}`);
    return r.data;
  };
  return { host, service, registry, call, ok, init };
}
const errorOf = (r: ToolResult<unknown>) => (r.ok ? null : r.error);

describe('runtime tools', () => {
  it('registers the documented tool surface with the right permissions', async () => {
    const { registry, service } = await boot();
    const perms = Object.fromEntries(registry.list().map((t) => [t.name, t.permissions])) as Record<string, Permission[]>;
    expect(perms).toEqual({
      'app.uninstallPlan': [], 'app.removeData': ['fs.write', 'secrets', 'destructive'],
      'lan.addEndpoint': ['fs.write', 'secrets'], 'lan.discover': ['lan'], 'lan.removeEndpoint': ['fs.write', 'secrets'],
      'models.test': ['network'], 'models.importGguf': ['fs.read', 'exec'], 'system.components': ['fs.read'],
      'net.auditLog': [],
      'provision.cancel': [], 'provision.importPath': ['fs.read', 'fs.write'], 'provision.plan': ['fs.read', 'exec', 'device.read'], 'provision.resolve': ['network'],
      'provision.start': ['network', 'fs.write', 'exec'], 'provision.status': [],
      'services.list': [], 'services.restart': ['exec'], 'services.start': ['exec'], 'services.stop': ['exec'],
      'settings.exportDiagnostics': ['fs.write'], 'settings.get': [], 'settings.pickDirectory': ['fs.read'], 'settings.set': ['fs.write'], 'settings.setSecret': ['secrets'],
      'setup.advance': ['exec', 'device.read', 'fs.write'], 'setup.repair': ['exec', 'device.read', 'fs.write'], 'setup.runSmokeTest': ['exec', 'device.read'], 'setup.state': [],
      'system.dependencies': ['fs.read', 'exec'], 'system.detect': ['device.read'],
    });
    expect(registry.list().every((t) => t.origin === '@fm1box/runtime' && /^\d+\.\d+\.\d+$/.test(t.version))).toBe(true);
    expect(runtimeTools(service).every((t) => t.description.length > 20 && t.family === t.name.split('.')[0])).toBe(true);
    // no telemetry, and no tool that hands out a secret
    expect(registry.list().some((t) => /telemetry|getSecret|readSecret/i.test(t.name))).toBe(false);
  });

  it('secrets go to the host credential store only; they never reach settings, tools output or disk', async () => {
    const { host, call, ok } = await boot();
    expect(await ok('settings.setSecret', { name: 'lan:token', value: 'tok-SUPERSECRET-1' })).toEqual({ name: 'lan:token', stored: true });
    expect(host.secretValues.get('lan:token')).toBe('tok-SUPERSECRET-1');
    const view = await ok<SettingsView>('settings.get');
    expect(view.secrets).toEqual({ available: true, names: ['lan:token'] });
    expect(JSON.stringify(view)).not.toContain('SUPERSECRET');
    // settings refuse to carry a secret at all
    expect(errorOf(await call('settings.set', { patch: { lanToken: 'tok-SUPERSECRET-1' } }))).toMatchObject({ code: 'invalid_input' });
    expect(errorOf(await call('settings.set', { patch: { providers: [{ id: 'x', kind: 'ollama', baseUrl: 'http://127.0.0.1:1', apiKey: 'tok-SUPERSECRET-1' }] } }))).toMatchObject({ code: 'invalid_input' });
    await ok('settings.set', { patch: { deviceProfile: 'fm1' } });
    // nothing under the app's directories contains the value
    const files: string[] = [];
    const walk = async (d: string): Promise<void> => {
      for (const e of await fsp.readdir(d, { withFileTypes: true }).catch(() => [])) e.isDirectory() ? await walk(path.join(d, e.name)) : files.push(path.join(d, e.name));
    };
    await walk(dir);
    expect(files.some((f) => f.endsWith('settings.json'))).toBe(true);
    for (const f of files) expect(await fsp.readFile(f, 'utf8'), f).not.toContain('SUPERSECRET');
    // the agent and extensions cannot use the secrets tools at all (policy), with or without approval
    expect(errorOf(await call('settings.setSecret', { name: 'lan:token', value: 'x' }, 'agent'))).toMatchObject({ code: 'denied' });
    expect(errorOf(await call('settings.setSecret', { name: 'lan:token', value: null }, 'extension'))).toMatchObject({ code: 'denied' });
    expect(errorOf(await call('lan.addEndpoint', { url: '127.0.0.1:1' }, 'agent'))).toMatchObject({ code: 'denied' });
    expect(host.secretValues.get('lan:token')).toBe('tok-SUPERSECRET-1');
    expect(await ok('settings.setSecret', { name: 'lan:token', value: null })).toEqual({ name: 'lan:token', stored: false });
    expect(host.secretValues.size).toBe(0);
    expect(errorOf(await call('settings.setSecret', { name: 'bad name!', value: 'x' }))).toMatchObject({ code: 'invalid_input' });
  });

  it('a model cannot change the network posture or consent on the operator\'s behalf', async () => {
    const { call, ok, service } = await boot();
    await ok('settings.set', { patch: { offline: true } });
    // approved by the operator prompt or not, the handler refuses operator-only keys from the agent
    for (const patch of [{ offline: false }, { lanEnabled: true }, { profile: 'developer' }, { providers: [] }, { services: { ollamaMode: 'managed' } }]) {
      expect(errorOf(await call('settings.set', { patch }, 'agent')), JSON.stringify(patch)).toMatchObject({ code: 'denied' });
    }
    expect(approvals.every((a) => a.tool === 'settings.set' && a.source === 'agent')).toBe(true);
    expect(service.settings.get()).toMatchObject({ offline: true, lanEnabled: false, profile: 'standalone' });
    // harmless settings are possible for the agent, but only with the operator's approval (fs.write)
    approve = false;
    expect(errorOf(await call('settings.set', { patch: { audio: { sampleRate: 44100 } } }, 'agent'))).toMatchObject({ code: 'not_approved' });
    approve = true;
    expect((await call('settings.set', { patch: { audio: { sampleRate: 44100 } } }, 'agent')).ok).toBe(true);
    // strict offline: network and LAN tools are denied for everyone, including the operator
    for (const [tool, input] of [['provision.start', { consent: true }], ['provision.resolve', {}], ['lan.discover', { consent: true, subnetProbe: true }]] as const) {
      expect(errorOf(await call(tool, input, 'user')), tool).toMatchObject({ code: 'denied', message: expect.stringContaining('strict offline') });
    }
    // online again: the agent still cannot consent to downloads or to probing the network
    await ok('settings.set', { patch: { offline: false, profile: 'private-network' } });
    expect(service.settings.get().lanEnabled).toBe(true); // the profile brings its LAN default
    expect(errorOf(await call('provision.start', { consent: true }, 'agent'))).toMatchObject({ code: 'denied', message: expect.stringContaining('local operator') });
    expect(errorOf(await call('lan.discover', { consent: true, subnetProbe: true }, 'agent'))).toMatchObject({ code: 'denied' });
    expect(errorOf(await call('setup.advance', { action: 'accept-degraded' }, 'agent'))).toMatchObject({ code: 'denied' });
    // and the operator without consent gets told why
    expect(errorOf(await call('lan.discover', { subnetProbe: true }))).toMatchObject({ code: 'consent_required' });
  });

  it('settings survive a restart and the audit log is readable through a tool', async () => {
    const first = await boot();
    expect(first.init).toMatchObject({ settings: { outcome: 'fresh' }, setup: 'fresh', firstRun: true });
    await first.ok('settings.set', { patch: { directories: { workspace: path.join(dir, 'ws') }, midi: { inputs: ['FM-1 MIDI 1'] } } });
    await first.ok('system.dependencies', { refresh: true }); // talks to the (fake) local Ollama through the gateway
    const audit = await first.ok<{ count: number; file: string; entries: { host: string; class: string; decision: string; purpose: string }[] }>('net.auditLog', { limit: 50 });
    expect(audit.count).toBeGreaterThanOrEqual(2);
    expect(audit.entries.every((e) => e.class === 'loopback' && e.decision === 'allow')).toBe(true);
    expect(audit.file).toBe(path.join(dir, 'logs', 'net-audit.jsonl'));
    await first.service.shutdown();

    const second = await boot();
    expect(second.init.settings).toMatchObject({ outcome: 'loaded' });
    expect((await second.ok<SettingsView>('settings.get')).settings).toMatchObject({ directories: { workspace: path.join(dir, 'ws') }, midi: { inputs: ['FM-1 MIDI 1'] } });
    expect((await second.ok<{ count: number }>('net.auditLog', {})).count).toBe(audit.count);
    expect((await second.ok<{ count: number }>('net.auditLog', { deniedOnly: true })).count).toBe(0);
  });
});

describe('detection and provisioning plan through tools', () => {
  it('reports unknowns as unknown when no OS tool answers, and still knows what Node knows', async () => {
    const { ok } = await boot();
    const r = await ok<{ summary: SystemSummary; warnings: string[] }>('system.detect', { refresh: true });
    expect(r.summary.arch).toBe(process.arch);
    expect(r.summary.ramGiB).toBeGreaterThan(0);
    expect(r.summary.acceleration).toEqual(['cpu']); // nothing else was evidenced
    if (process.platform === 'win32') {
      expect(r.summary.gpus).toBe('unknown');
      expect(r.summary.usbDevices).toBe('unknown');
      expect(r.warnings.join(' ')).toContain('PowerShell');
    }
    expect(r.summary.disks.map((d) => d.role)).toEqual(['workspace', 'models', 'cache', 'appData']);
  });

  it('finds the running Ollama, classifies it against the selected model and plans accordingly', async () => {
    const { ok } = await boot();
    const deps = await ok<{ dependencies: DependencySummary[] }>('system.dependencies', { refresh: true });
    const byId = Object.fromEntries(deps.dependencies.map((d) => [d.id, d]));
    expect(byId.ollama).toMatchObject({ state: 'outdated', version: '0.22.1' });
    expect(byId.ollama!.remediation).toContain('side by side');
    expect(byId.zig).toMatchObject({ state: 'missing' });
    expect(byId.git).toMatchObject({ state: 'missing' });
    const detail = await ok<{ reports: { extra: { running: boolean; baseUrl: string; models: { name: string }[] } }[] }>('system.dependencies', { id: 'ollama' });
    expect(detail.reports[0]!.extra).toMatchObject({ running: true, baseUrl: `http://127.0.0.1:${ollama.port}`, models: [{ name: 'qwen3:8b' }] });

    const plan = await ok<ProvisionPlan>('provision.plan');
    const steps = Object.fromEntries(plan.steps.map((s) => [s.id, s]));
    expect(steps['model-default']).toMatchObject({ kind: 'model-pull', needsConsent: true });
    expect(steps['model-default']!.downloadBytes).toBeGreaterThan(1e9);
    expect(steps['model-default']!.memoryEstimateBytes).toBeGreaterThan(1e9);
    expect(steps.zig).toMatchObject({ kind: 'download-extract', downloadBytes: null });
    expect(steps['import-jieli-toolchain']!.kind).toMatch(/user-import|reuse/);
    // the installed qwen3:8b states no minimum Ollama version: reuse both, download nothing for it
    const reuse = await ok<ProvisionPlan>('provision.plan', { selectedModel: 'qwen3:8b' });
    expect(reuse.steps.find((s) => s.id === 'ollama')).toMatchObject({ kind: 'reuse' });
    expect(reuse.steps.find((s) => s.id === 'model-default')).toMatchObject({ kind: 'reuse', model: 'qwen3:8b', downloadBytes: 0 });
  });
});

describe('Ollama model store on disk', () => {
  it('lists models from the manifest folders without a running server', async () => {
    const store = path.join(dir, 'models');
    expect(await listOllamaStoreModels(store)).toBeNull(); // not a store: unknown, not "empty"
    const manifest = async (...parts: string[]) => {
      await fsp.mkdir(path.join(store, 'manifests', ...parts.slice(0, -1)), { recursive: true });
      await fsp.writeFile(path.join(store, 'manifests', ...parts), '{}');
    };
    await fsp.mkdir(path.join(store, 'manifests'), { recursive: true });
    expect(await listOllamaStoreModels(store)).toEqual([]);
    await manifest('registry.ollama.ai', 'library', 'qwen3.5', '4b-q4_K_M');
    await manifest('registry.ollama.ai', 'library', 'nomic-embed-text', 'v1.5');
    await manifest('registry.ollama.ai', 'someuser', 'custom', 'latest');
    await manifest('hf.co', 'org', 'model-GGUF', 'Q4_K_M');
    expect(await listOllamaStoreModels(store)).toEqual(['hf.co/org/model-GGUF:Q4_K_M', 'nomic-embed-text:v1.5', 'qwen3.5:4b-q4_K_M', 'someuser/custom:latest']);
  });
});

describe('Ollama supervision rules', () => {
  it('reuses a running, new-enough Ollama as an external service and never stops it', async () => {
    const { service, call, ok } = await boot();
    const url = await service.ensureOllama('qwen3:8b');
    expect(url).toBe(`http://127.0.0.1:${ollama.port}`);
    const list = (await ok<{ services: { id: string; state: string; managed: boolean; url: string }[] }>('services.list')).services;
    expect(list).toEqual([expect.objectContaining({ id: 'ollama', state: 'external', managed: false, url })]);
    expect(errorOf(await call('services.stop', { id: 'ollama' }))).toMatchObject({ code: 'external_service' });
    expect(errorOf(await call('services.restart', { id: 'ollama' }))).toMatchObject({ code: 'external_service' });
    await service.shutdown();
    expect((await fetch(`${url}/api/version`)).status).toBe(200); // still running after app exit
    // the local provider is recorded (loopback, no secret) for the agent to use
    expect(service.settings.get().providers).toEqual([expect.objectContaining({ id: 'local-ollama', kind: 'ollama', baseUrl: url, source: 'local', approved: true, secretRef: null })]);
  });

  it('does not touch an Ollama that is too old; without a managed copy it says what to do', async () => {
    const { service, call } = await boot();
    await expect(service.ensureOllama('qwen3.5:4b-q4_K_M')).rejects.toMatchObject({ code: 'ollama_missing', hint: expect.stringContaining('provision.start') });
    // the user's instance is listed, untouched
    expect(service.serviceList()).toEqual([expect.objectContaining({ id: 'ollama-user', state: 'external', managed: false })]);
    expect(errorOf(await call('services.start', { id: 'ollama' }))).toMatchObject({ code: 'ollama_missing' });
    await service.updateSettings({ services: { ollamaMode: 'external' } }, 'user');
    await expect(service.ensureOllama('qwen3.5:4b-q4_K_M')).rejects.toMatchObject({ code: 'ollama_outdated' });
    ollamaVersion = '0.40.19';
    expect(await service.ensureOllama('qwen3.5:4b-q4_K_M')).toBe(`http://127.0.0.1:${ollama.port}`);
  });
});

describe('endpoints and user-provided imports', () => {
  it('adds, probes and removes an endpoint; its key lives in the credential store', async () => {
    const { ok, call, host, service } = await boot();
    const added = await ok<{ provider: { id: string; kind: string; approved: boolean; secretRef: string | null; lastProbe: { state: string; modelCount: number } }; class: string; probe: { state: string; models: string[] } }>(
      'lan.addEndpoint', { url: `127.0.0.1:${ollama.port}`, apiKey: 'key-ABCDEF', label: 'Bench box' });
    expect(added).toMatchObject({ class: 'loopback', probe: { state: 'reachable', models: ['qwen3:8b'] }, provider: { kind: 'ollama', approved: true, lastProbe: { state: 'reachable', modelCount: 1 } } });
    const id = added.provider.id;
    expect(added.provider.secretRef).toBe(`provider:${id}:apiKey`);
    expect(host.secretValues.get(`provider:${id}:apiKey`)).toBe('key-ABCDEF');
    expect(JSON.stringify(service.settings.get())).not.toContain('key-ABCDEF');
    await ok('settings.set', { patch: { modelRoles: { coding: { providerId: id, model: 'qwen3:8b' } } } });

    // private address without LAN mode, public address without confirmation: refused, nothing saved
    expect(errorOf(await call('lan.addEndpoint', { url: '192.168.1.20:11434' }))).toMatchObject({ code: 'lan-disabled', hint: expect.stringContaining('Enable LAN') });
    expect(errorOf(await call('lan.addEndpoint', { url: 'https://93.184.216.34/v1' }))).toMatchObject({ code: 'public_endpoint' });
    expect(errorOf(await call('lan.addEndpoint', { url: 'http://user:pw@127.0.0.1:1' }))).toMatchObject({ code: 'invalid_input' });
    expect(service.settings.get().providers).toHaveLength(1);

    expect(await ok('lan.removeEndpoint', { id })).toEqual({ removed: true });
    expect(service.settings.get().providers).toEqual([]);
    expect(service.settings.get().modelRoles.coding).toBeNull();
    expect(host.secretValues.size).toBe(0);
    expect(await ok('lan.removeEndpoint', { id })).toEqual({ removed: false });
  });

  it('validates user-provided toolchain folders before recording them', async () => {
    const { ok, service } = await boot();
    const empty = path.join(dir, 'JL', 'pi32');
    await fsp.mkdir(path.join(empty, 'bin'), { recursive: true });
    const bad = await ok<{ ok: boolean; problems: string[] }>('provision.importPath', { id: 'jieli-toolchain', path: empty });
    expect(bad.ok).toBe(false);
    expect(bad.problems).toEqual(JIELI_TOOLCHAIN_FILES.map((f) => `missing ${f}`));
    expect(service.settings.get().toolchains.jieliDirs).toEqual([]);
    for (const f of JIELI_TOOLCHAIN_FILES) await fsp.writeFile(path.join(empty, ...f.split('/')), '');
    expect(await ok<{ ok: boolean }>('provision.importPath', { id: 'jieli-toolchain', path: empty })).toMatchObject({ ok: true, path: empty });
    expect(service.settings.get().toolchains.jieliDirs).toEqual([empty]);
    expect((await ok<{ ok: boolean; problems: string[] }>('provision.importPath', { id: 'jieli-toolchain', path: path.join(dir, 'nope') })).problems).toEqual(['the folder does not exist']);

    const ghidra = path.join(dir, 'ghidra_11.3.1_PUBLIC');
    await fsp.mkdir(path.join(ghidra, 'Ghidra'), { recursive: true });
    await fsp.writeFile(path.join(ghidra, 'Ghidra', 'application.properties'), 'application.name=Ghidra\napplication.version=11.3.1\n');
    expect(await ok<{ ok: boolean; problems: string[] }>('provision.importPath', { id: 'ghidra', path: ghidra })).toMatchObject({ ok: false, problems: ['ghidraRun launcher is missing'] });
    await fsp.writeFile(path.join(ghidra, 'ghidraRun'), '#!/bin/sh\n');
    expect(await ok('provision.importPath', { id: 'ghidra', path: ghidra })).toMatchObject({ ok: true, version: '11.3.1' });
    expect(service.settings.get().toolchains.ghidraDir).toBe(ghidra);
    // Ghidra without Java is reported as incompatible with a remediation, not as found
    const deps = await ok<{ dependencies: DependencySummary[] }>('system.dependencies', { refresh: true });
    expect(deps.dependencies.find((d) => d.id === 'ghidra')).toMatchObject({ state: 'incompatible', version: '11.3.1', remediation: expect.stringContaining('JDK 21') });
    // no dialog available in this host: a missing path is an actionable error
    const noPath = await (await boot()).call('provision.importPath', { id: 'blender' });
    expect(errorOf(noPath)).toMatchObject({ code: 'no_dialog' });
  });
});

describe('setup wizard through tools', () => {
  const smoke = (over: SmokeChecks = {}): SmokeChecks => ({
    localInference: async () => ({ status: 'pass', detail: 'answered in 0.8 s', evidence: { latencyMs: 800 } }),
    toolCall: async () => ({ status: 'pass', detail: 'valid tool call' }),
    firmwareBuild: async () => ({ status: 'pass', detail: 'fixture verified' }),
    emulatorLaunch: async () => ({ status: 'pass', detail: 'started' }),
    audioMidi: async () => ({ status: 'pass', detail: 'ok' }),
    deviceDetection: async () => ({ status: 'blocked', detail: 'No FM-1 attached.' }),
    ...over,
  });

  it('runs first-run setup to ready, persists every step and resumes after a restart', async () => {
    const a = await boot({ smokeChecks: smoke() });
    let v = await a.ok<SetupView>('setup.state');
    expect(v.view).toMatchObject({ current: 'detect', ready: false, fraction: 0 });
    expect(v.steps.map((s) => s.id)).toEqual(['detect', 'discover', 'profile', 'lan-discovery', 'inference', 'firmware-tooling', 'configure', 'smoke-test', 'ready']);

    v = await a.ok<SetupView>('setup.advance', { action: 'run' });
    expect(v.state.steps.detect).toMatchObject({ status: 'done' });
    expect(v.state.steps.detect.summary).toContain(process.arch);
    v = await a.ok<SetupView>('setup.advance', { action: 'run' });
    expect(v.state.steps.discover.status).toBe('done');
    expect(v.state.steps.discover.summary).toMatch(/of 10 tools found/);
    expect(v.view.current).toBe('profile');

    // interactive steps cannot be "run", and cannot be completed before they are true
    expect(errorOf(await a.call('setup.advance', { action: 'run' }))).toMatchObject({ code: 'interactive_step' });
    expect(errorOf(await a.call('setup.advance', { action: 'complete' }))).toMatchObject({ code: 'profile_not_chosen' });
    await a.ok('setup.advance', { action: 'set-profile', profile: 'standalone' });
    v = await a.ok<SetupView>('setup.advance', { action: 'complete' });
    expect(v.view.current).toBe('inference'); // LAN discovery does not exist in standalone
    expect(v.state.steps['lan-discovery'].status).toBe('skipped');
    expect(errorOf(await a.call('setup.advance', { action: 'complete' }))).toMatchObject({ code: 'inference_not_configured' });
    expect(errorOf(await a.call('setup.advance', { action: 'skip' }))).toMatchObject({ code: 'not_skippable' });

    // --- the app is closed here, in the middle of setup ---
    await a.service.shutdown();
    const b = await boot({ smokeChecks: smoke() });
    expect(b.init).toMatchObject({ setup: 'resumed', firstRun: true });
    v = await b.ok<SetupView>('setup.state');
    expect(v.view.current).toBe('inference');
    expect(v.state.steps.detect.status).toBe('done');
    expect(v.state.profile).toBe('standalone');

    // pick the model the local Ollama already has
    await b.service.ensureOllama('qwen3:8b');
    await b.ok('settings.set', { patch: { modelRoles: { coding: { providerId: 'local-ollama', model: 'qwen3:8b' } } } });
    v = await b.ok<SetupView>('setup.advance', { action: 'complete', summary: 'Using qwen3:8b on the existing Ollama.' });
    expect(v.view.current).toBe('firmware-tooling');
    v = await b.ok<SetupView>('setup.advance', { action: 'skip', reason: 'later' });
    expect(v.view.current).toBe('configure');
    const workspace = path.join(dir, 'My Projects');
    await b.ok('settings.set', { patch: { directories: { workspace } } });
    v = await b.ok<SetupView>('setup.advance', { action: 'complete' });
    expect((await fsp.stat(workspace)).isDirectory()).toBe(true);
    expect(v.view.current).toBe('smoke-test');

    v = await b.ok<SetupView>('setup.advance', { action: 'run' });
    expect(v.smokeReport).toMatchObject({ verdict: 'incomplete', acceptable: true, counts: { pass: 5, blocked: 1, fail: 0 } });
    expect(v.view).toMatchObject({ current: 'ready', ready: true, degraded: false, fraction: 1, verified: false });
    // one check could not run: ready, but not presented as verified
    expect(v.view.unverified.map((u) => [u.id, u.status])).toEqual([['deviceDetection', 'blocked']]);
    expect(v.state.steps.ready.summary).toMatch(/not fully verified/);
    expect(v.state.steps['smoke-test'].summary).toBe('5 passed, 1 blocked, 0 skipped.');
    expect(b.host.events.some((e) => e.channel === 'setup:progress' && (e.payload as { kind: string; ready?: boolean }).kind === 'wizard' && (e.payload as { ready?: boolean }).ready === true)).toBe(true);

    // ready is remembered
    await b.service.shutdown();
    const c = await boot();
    expect(c.init).toMatchObject({ firstRun: false });
    expect((await c.ok<SetupView>('setup.state')).view.ready).toBe(true);
  });

  it('a failing smoke test blocks ready, shows remediation, and can be repaired or accepted with limitations', async () => {
    let inferenceWorks = false;
    const checks = smoke({ localInference: async () => (inferenceWorks ? { status: 'pass', detail: 'ok' } : { status: 'fail', detail: 'model "qwen3:8b" not found', remediation: 'Pull the model in Settings → Local AI.' }) });
    const { ok, call, service } = await boot({ smokeChecks: checks });
    await ok('setup.advance', { action: 'run' });
    await ok('setup.advance', { action: 'run' });
    await ok('setup.advance', { action: 'set-profile', profile: 'standalone' });
    await ok('setup.advance', { action: 'complete' });
    await service.ensureOllama('qwen3:8b');
    await ok('settings.set', { patch: { modelRoles: { coding: { providerId: 'local-ollama', model: 'qwen3:8b' } }, directories: { workspace: path.join(dir, 'ws') } } });
    await ok('setup.advance', { action: 'complete' });
    await ok('setup.advance', { action: 'skip' });
    await ok('setup.advance', { action: 'complete' });

    let v = await ok<SetupView>('setup.advance', { action: 'run' });
    expect(v.view).toMatchObject({ current: 'smoke-test', ready: false, failed: ['smoke-test'] });
    expect(v.state.steps['smoke-test'].error).toMatchObject({ message: expect.stringContaining('Local inference — fail'), remediation: 'Pull the model in Settings → Local AI.' });
    const results = Object.fromEntries(v.smokeReport!.results.map((r) => [r.id, r.status]));
    expect(results).toMatchObject({ localInference: 'fail', toolCall: 'blocked', firmwareBuild: 'pass', deviceDetection: 'blocked' });

    // repair: fix the cause, re-run the step
    inferenceWorks = true;
    v = await ok<SetupView>('setup.repair', { step: 'smoke-test' });
    expect(v.view).toMatchObject({ ready: true, degraded: false });
    expect(v.state.steps['smoke-test'].attempts).toBe(2);

    // repairing an earlier step re-verifies with the smoke test before ready is shown again
    v = await ok<SetupView>('setup.repair', { step: 'detect' });
    expect(v.state.steps.detect).toMatchObject({ status: 'done', attempts: 2 });
    expect(v.view).toMatchObject({ current: 'smoke-test', ready: false });
    inferenceWorks = false;
    v = await ok<SetupView>('setup.runSmokeTest') as unknown as SetupView;
    v = await ok<SetupView>('setup.state');
    expect(v.view.failed).toEqual(['smoke-test']);
    v = await ok<SetupView>('setup.advance', { action: 'accept-degraded' });
    expect(v.view).toMatchObject({ ready: true, degraded: true });

    // cancel / resume
    await ok('setup.repair', { step: 'configure' });
    v = await ok<SetupView>('setup.advance', { action: 'cancel' });
    expect(v.view.cancelled).toBe(true);
    expect(errorOf(await call('setup.advance', { action: 'complete' }))).toMatchObject({ code: 'cancelled' });
    v = await ok<SetupView>('setup.advance', { action: 'resume' });
    expect(v.view).toMatchObject({ cancelled: false, current: 'configure' });
  });

  it('without injected checks the smoke test is blocked, not passed', async () => {
    const { ok } = await boot();
    const report = await ok<{ verdict: string; acceptable: boolean; counts: Record<string, number>; results: { status: string; remediation: string }[] }>('setup.runSmokeTest', {});
    expect(report).toMatchObject({ verdict: 'incomplete', acceptable: false, counts: { pass: 0, blocked: 6 } });
    expect(report.results.every((r) => r.remediation.length > 0)).toBe(true);
  });

  it('pause, resume, and the paused discovery finishing late: the resumed run (attempt 2) owns the result', async () => {
    // Discovery asks a (fake) git for its version; that call waits on a gate, so the test decides when each run finishes.
    const bin = path.join(dir, 'bin');
    await fsp.mkdir(bin, { recursive: true });
    const fakeGit = path.join(bin, process.platform === 'win32' ? 'git.exe' : 'git');
    await fsp.writeFile(fakeGit, '', { mode: 0o755 });
    let blockNext: Promise<void> | null = null;
    let blocked = 0;
    const runner: Runner = async (command, args, opts) => {
      console.log('RUNNER', command, args.join(' '));
      // compared by name: discovery resolves the path (8.3 short names, symlinks)
      const gate = path.basename(command).toLowerCase() === path.basename(fakeGit).toLowerCase() ? blockNext : null;
      if (gate) {
        blockNext = null;
        blocked++;
        await gate;
      }
      return noPrograms(command, args, opts);
    };
    const { ok, call } = await boot({ runner, env: { PATH: bin, OLLAMA_HOST: `127.0.0.1:${ollama.port}` } });
    await ok('setup.advance', { action: 'run' }); // detect
    let open1!: () => void;
    blockNext = new Promise<void>((r) => { open1 = r; });
    const run1 = call<SetupView>('setup.advance', { action: 'run' });
    for (let i = 0; i < 2000 && blocked < 1; i++) await new Promise((r) => setTimeout(r, 5));
    console.log('RUNNER waited', blocked, JSON.stringify((await ok<SetupView>('setup.state')).state.steps.discover));
    expect(blocked).toBe(1);
    expect((await ok<SetupView>('setup.state')).state.steps.discover).toMatchObject({ status: 'active', attempts: 1 });
    await ok('setup.advance', { action: 'cancel' });
    let v = await ok<SetupView>('setup.advance', { action: 'resume' });
    expect(v.state.steps.discover).toMatchObject({ status: 'pending', interrupted: true });
    let open2!: () => void;
    blockNext = new Promise<void>((r) => { open2 = r; });
    const run2 = call<SetupView>('setup.advance', { action: 'run' });
    for (let i = 0; i < 200 && blocked < 2; i++) await new Promise((r) => setTimeout(r, 5));
    expect(blocked).toBe(2);
    // the paused run finishes first, while attempt 2 is running: its result is dropped
    open1();
    const r1 = await run1;
    expect(errorOf(r1)).toMatchObject({ code: 'cancelled' });
    v = await ok<SetupView>('setup.state');
    expect(v.state.current).toBe('discover');
    expect(v.state.steps.discover).toMatchObject({ status: 'active', attempts: 2 });
    open2();
    const r2 = await run2;
    expect(r2.ok).toBe(true);
    v = await ok<SetupView>('setup.state');
    expect(v.state.steps.discover).toMatchObject({ status: 'done', attempts: 2, interrupted: false });
    expect(v.state.current).toBe('profile');
  });

  it('the smoke-test step cannot be completed without a fresh, acceptable run', async () => {
    const { ok, call, service } = await boot({ smokeChecks: smoke({ localInference: async () => ({ status: 'fail', detail: 'no answer' }) }) });
    await ok('setup.advance', { action: 'run' });
    await ok('setup.advance', { action: 'run' });
    await ok('setup.advance', { action: 'set-profile', profile: 'standalone' });
    await ok('setup.advance', { action: 'complete' });
    await service.ensureOllama('qwen3:8b');
    await ok('settings.set', { patch: { modelRoles: { coding: { providerId: 'local-ollama', model: 'qwen3:8b' } }, directories: { workspace: path.join(dir, 'ws') } } });
    await ok('setup.advance', { action: 'complete' });
    await ok('setup.advance', { action: 'skip' });
    await ok('setup.advance', { action: 'complete' });
    expect(errorOf(await call('setup.advance', { action: 'complete' }))).toMatchObject({ code: 'step_not_run' });
    await ok('setup.advance', { action: 'run' });
    expect(errorOf(await call('setup.advance', { action: 'complete' }))).toMatchObject({ code: 'smoke_not_passed' });
    expect((await ok<SetupView>('setup.state')).view.ready).toBe(false);
  });

  it('a model the endpoint does not offer is refused when the Local AI step is completed (N4)', async () => {
    const { ok, call, service } = await boot();
    await ok('setup.advance', { action: 'run' });
    await ok('setup.advance', { action: 'run' });
    await ok('setup.advance', { action: 'set-profile', profile: 'standalone' });
    await ok('setup.advance', { action: 'complete' });
    await service.ensureOllama('qwen3:8b');
    await ok('settings.set', { patch: { modelRoles: { coding: { providerId: 'local-ollama', model: 'no-such-model:1b' } } } });
    const refused = errorOf(await call('setup.advance', { action: 'complete' }));
    expect(refused).toMatchObject({ code: 'model_not_available' });
    expect(refused!.message).toContain('qwen3:8b');
    // "name" and "name:latest" are the same Ollama model; the listed one is accepted
    await ok('settings.set', { patch: { modelRoles: { coding: { providerId: 'local-ollama', model: 'qwen3:8b' } } } });
    expect((await ok<SetupView>('setup.advance', { action: 'complete' })).view.current).toBe('firmware-tooling');
  });
});

describe('models, components and removing FM1box data', () => {
  it('models.test runs a real chat against the endpoint: a model the server lacks fails with its HTTP error', async () => {
    const { ok, service } = await boot();
    await service.ensureOllama('qwen3:8b');
    const report = await ok<{ verdict: string; acceptable: boolean; results: { id: string; status: string; detail: string; remediation: string }[] }>('models.test', { providerId: 'local-ollama', model: 'no-such-model:1b' });
    expect(report.verdict).toBe('fail');
    expect(report.acceptable).toBe(false);
    expect(report.results.map((r) => [r.id, r.status])).toEqual([['localInference', 'fail'], ['toolCall', 'blocked']]);
    expect(report.results[0]!.detail).toMatch(/HTTP 404/);
    expect(report.results[0]!.remediation).toMatch(/has no-such-model:1b/);
    expect(errorOf(await (await boot()).call('models.test', { providerId: 'nowhere', model: 'x' }))).toMatchObject({ code: 'invalid_input' });
  });

  it('models.importGguf checks the file before anything runs', async () => {
    const { ok } = await boot();
    const missing = await ok<{ ok: boolean; problems: string[] }>('models.importGguf', { path: path.join(dir, 'nope.gguf'), name: 'mine:q4' });
    expect(missing).toMatchObject({ ok: false, problems: ['the file does not exist or cannot be read'] });
    const notGguf = path.join(dir, 'fake.gguf');
    await fsp.writeFile(notGguf, 'PK\u0003\u0004 not a model');
    expect(await ok<{ ok: boolean; problems: string[] }>('models.importGguf', { path: notGguf, name: 'mine:q4' })).toMatchObject({ ok: false, problems: [expect.stringContaining('not a GGUF file')] });
    const badName = await ok<{ ok: boolean; problems: string[] }>('models.importGguf', { path: notGguf, name: 'has spaces' });
    expect(badName.problems[0]).toMatch(/model name/);
  });

  it('system.components says when the build listed nothing, and checks what it lists', async () => {
    expect(await (await boot()).ok('system.components')).toMatchObject({ injected: false, components: [] });
    const file = path.join(dir, 'emu.wasm');
    await fsp.writeFile(file, Buffer.alloc(10));
    const r = await (await boot({ bundledComponents: [
      { id: 'emulator', name: 'Emulator', purpose: 'Twin', path: file },
      { id: 'docs', name: 'Docs', purpose: 'Help', path: path.join(dir, 'missing-docs') },
    ] })).ok<{ injected: boolean; components: { id: string; state: string; bytes: number | null }[] }>('system.components');
    expect(r.injected).toBe(true);
    expect(r.components.map((c) => [c.id, c.state, c.bytes])).toEqual([['emulator', 'found', 10], ['docs', 'missing', null]]);
  });

  it('app.removeData deletes credentials, tools, logs, diagnostics and setup state, keeps the workspace, and needs consent', async () => {
    const { ok, call, host, service } = await boot();
    const workspace = path.join(dir, 'Projects');
    await fsp.mkdir(path.join(workspace, 'Song'), { recursive: true });
    await fsp.writeFile(path.join(workspace, 'Song', 'project.json'), '{"keep":true}');
    await ok('settings.set', { patch: { directories: { workspace } } });
    await ok('settings.setSecret', { name: 'provider:x:apiKey', value: 'sk-remove-me' });
    await ok('setup.advance', { action: 'run' });
    await ok('settings.exportDiagnostics', {});
    await fsp.mkdir(path.join(host.paths.userData, 'tools', 'zig'), { recursive: true });
    await service.net.fetch(`http://127.0.0.1:${ollama.port}/api/version`, {}, { purpose: 'service-health' }).then((r) => r.text());
    await service.net.flush();
    const ud = host.paths.userData;
    for (const p of [path.join(ud, 'settings.json'), path.join(ud, 'setup-state.json'), path.join(ud, 'diagnostics'), host.paths.logs]) expect(await fsp.stat(p).then(() => true, () => false)).toBe(true);

    expect(errorOf(await call('app.removeData', {}))).toMatchObject({ code: 'consent_required' });
    expect(errorOf(await call('app.removeData', { consent: true }, 'agent'))).toBeTruthy();
    expect(host.secretValues.size).toBe(1);

    const r = await ok<{ removed: { id: string }[]; failed: unknown[]; credentialsDeleted: string[] }>('app.removeData', { consent: true });
    expect(r.failed).toEqual([]);
    expect(r.credentialsDeleted).toEqual(['provider:x:apiKey']);
    expect(r.removed.map((x) => x.id).sort()).toEqual(['credentials', 'diagnostics', 'download-cache', 'logs', 'managed-tools', 'settings']);
    expect(host.secretValues.size).toBe(0);
    for (const p of [path.join(ud, 'settings.json'), path.join(ud, 'setup-state.json'), path.join(ud, 'diagnostics'), path.join(ud, 'tools'), host.paths.logs]) expect(await fsp.stat(p).then(() => true, () => false)).toBe(false);
    expect(await fsp.readFile(path.join(workspace, 'Song', 'project.json'), 'utf8')).toBe('{"keep":true}');
    // nothing is written again until FM1box restarts
    expect(errorOf(await call('settings.set', { patch: { offline: true } }))).toMatchObject({ code: 'data_removed' });
    expect(errorOf(await call('setup.advance', { action: 'run' }))).toMatchObject({ code: 'data_removed' });
    expect(await fsp.stat(path.join(ud, 'settings.json')).then(() => true, () => false)).toBe(false);
  });
});

describe('credentials passed to tools', () => {
  it('reach OS credential storage but never the tool-call record, approvals or the result', async () => {
    const KEY = 'sk-CALLLOG-0123456789abcdef';
    const records: unknown[] = [];
    const host = createMemoryHost(dir);
    const service = createRuntimeService(host, { runner: noPrograms, env: { PATH: '', OLLAMA_HOST: `127.0.0.1:${ollama.port}` }, scanDefaultLocations: false });
    live.push(service);
    await service.init();
    const asked: ApprovalRequest[] = [];
    // The product policy lets the operator store credentials without a prompt; this policy asks for every
    // call so the approval path is exercised and can be checked for the key.
    const registry = new ToolRegistry({
      policy: { evaluate: () => ({ action: 'ask', reason: 'every call is approved explicitly in this test' }) },
      requestApproval: async (req) => { asked.push(req); return true; },
      onCall: (r) => records.push(r),
    });
    registerRuntimeTools(registry, service);
    const added = await registry.invoke('lan.addEndpoint', { url: `127.0.0.1:${ollama.port}`, apiKey: KEY }, { source: 'user' });
    expect(added.ok).toBe(true);
    const stored = await registry.invoke('settings.setSecret', { name: 'provider:other:apiKey', value: `${KEY}-2` }, { source: 'user' });
    expect(stored).toMatchObject({ ok: true, data: { stored: true } });
    // the real values arrived where they belong
    expect(host.secretValues.get(`provider:127-0-0-1-${ollama.port}:apiKey`)).toBe(KEY);
    expect(host.secretValues.get('provider:other:apiKey')).toBe(`${KEY}-2`);
    // …and nowhere else
    const logged = JSON.stringify(records);
    expect(logged).not.toContain(KEY);
    expect(logged).toContain('"apiKey":"[redacted]"');
    expect(logged).toContain('"value":"[redacted]"');
    expect(JSON.stringify(added)).not.toContain(KEY);
    // both calls went through an approval request, and neither request carries the key
    expect(asked.map((a) => a.tool)).toEqual(['lan.addEndpoint', 'settings.setSecret']);
    expect(JSON.stringify(structuredClone(asked))).not.toContain(KEY); // what crosses IPC to an approval dialog
    expect(JSON.stringify(asked)).not.toContain(KEY);
    expect(JSON.stringify(asked)).toContain('[redacted]');
    expect(asked.map((a) => a.summary).join(' ')).not.toContain(KEY);
    // deleting still works (null passes through unchanged)
    expect(await registry.invoke('settings.setSecret', { name: 'provider:other:apiKey', value: null }, { source: 'user' })).toMatchObject({ ok: true, data: { stored: false } });
    expect(host.secretValues.has('provider:other:apiKey')).toBe(false);
  });
});

describe('diagnostics and uninstall', () => {
  it('exports one JSON bundle with system, dependencies, settings, logs and audit log — without secrets', async () => {
    const { ok, host, service } = await boot();
    await ok('settings.setSecret', { name: 'provider:spark:apiKey', value: 'sk-DIAGSECRET-0123456789abcdef' });
    await ok('settings.set', { patch: { directories: { workspace: path.join(dir, 'ws') } } });
    await service.net.fetch(`http://127.0.0.1:${ollama.port}/api/version?token=sk-DIAGSECRET-0123456789abcdef`, { headers: { authorization: 'Bearer sk-DIAGSECRET-0123456789abcdef' } }, { purpose: 'service-health' }).then((r) => r.text());
    const out = await ok<{ path: string; bytes: number; sections: string[]; auditEntries: number }>('settings.exportDiagnostics', {});
    expect(out.path.startsWith(path.join(host.paths.userData, 'diagnostics'))).toBe(true);
    expect(out.sections).toEqual(expect.arrayContaining(['system', 'dependencies', 'settings', 'wizard', 'services', 'recentLogs', 'auditLog', 'secretNames']));
    const text = await fsp.readFile(out.path, 'utf8');
    expect(Buffer.byteLength(text)).toBe(out.bytes);
    const bundle = JSON.parse(text) as DiagnosticsBundle;
    expect(bundle).toMatchObject({ format: 'fm1box-diagnostics', formatVersion: 1, appVersion: '0.0.0-test', secretNames: ['provider:spark:apiKey'] });
    expect(text).not.toContain('DIAGSECRET');
    expect(bundle.system!.os.arch.value).toBe(process.arch);
    expect(bundle.dependencies!.map((d) => d.id)).toContain('ollama');
    expect(bundle.settings.directories.workspace).toBe(path.join(dir, 'ws'));
    expect(bundle.auditLog.length).toBe(out.auditEntries);
    expect(bundle.auditLog.at(-1)).toMatchObject({ class: 'loopback', decision: 'allow' });
    expect(bundle.recentLogs.length).toBeGreaterThan(0);
    // an explicit path is honoured
    const custom = path.join(dir, 'out', 'diag.json');
    expect((await ok<{ path: string }>('settings.exportDiagnostics', { path: custom })).path).toBe(custom);
    expect(JSON.parse(await fsp.readFile(custom, 'utf8')).format).toBe('fm1box-diagnostics');
  });

  it('the uninstall plan preserves user projects and everything FM1box did not install', async () => {
    const { ok, host } = await boot();
    const workspace = path.join(dir, 'Music Projects');
    await ok('settings.set', { patch: { directories: { workspace, models: path.join(dir, 'models') } } });
    await ok('settings.setSecret', { name: 'lan:token', value: 'x' });
    const plan = await ok<UninstallPlan>('app.uninstallPlan');
    expect(plan.preserves[0]).toMatchObject({ path: workspace, what: 'Your projects (workspace folder)' });
    expect(plan.removes.map((r) => r.path)).toEqual(expect.arrayContaining([host.paths.userData, path.join(host.paths.userData, 'tools'), host.paths.logs]));
    expect(plan.removes.map((r) => r.path)).not.toContain(workspace);
    expect(plan.removes.find((r) => r.path === null)!.what).toContain('lan:token');
    expect(plan.optional.map((o) => o.path)).toEqual([path.join(dir, 'models')]);
    // default workspace (no setting) is preserved too
    const fresh = await (await boot()).ok<UninstallPlan>('app.uninstallPlan');
    expect(fresh.preserves[0]!.path).toBe(workspace);
  });
});

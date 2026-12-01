import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { DEFAULT_POLICY_SETTINGS, DefaultPolicy, defineTool, ToolRegistry, type ApprovalRequest, type ToolCallRecord } from '@fm1box/tools';
import { createAgentService, registerAgentTools, type AgentService, type AgentServiceEvent, type AgentServiceSettings } from './node';
import type { SessionOptions, TaskRecord } from './session';
import { fakeOllama, ollamaReply, type FakeOllama, type FakeOllamaOptions } from './testing-http';
import type { FetchLike } from './types';

const LOCAL = 'http://127.0.0.1:11434';
const LAN = 'http://10.20.30.40:11434';
const MODELS: FakeOllamaOptions['models'] = [
  { name: 'toolsy:4b', capabilities: ['completion', 'tools', 'thinking'], contextLength: 32768, params: '4.0B' },
  { name: 'plain:8b', capabilities: ['completion'], contextLength: 8192, params: '8.0B' },
  { name: 'seer:4b', capabilities: ['completion', 'vision', 'tools'], contextLength: 32768 },
  { name: 'nomic-embed-text:v1.5', capabilities: ['embedding'], contextLength: 2048, params: '137M' },
];

const dirs: string[] = [];
const services: AgentService[] = [];
afterEach(async () => {
  for (const s of services.splice(0)) await s.dispose().catch(() => undefined);
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function tempDir(): string {
  const d = mkdtempSync(join(tmpdir(), 'fm1box-agent-'));
  dirs.push(d);
  return d;
}

interface World {
  registry: ToolRegistry;
  service: AgentService;
  fake: FakeOllama;
  events: AgentServiceEvent[];
  settings: AgentServiceSettings;
  records: ToolCallRecord[];
  approvals: ApprovalRequest[];
  dataDir: string;
  presetReads: number[];
  user: <T = any>(name: string, input?: unknown, opts?: { onProgress?: (f: number, m?: string) => void; signal?: AbortSignal }) => Promise<T>;
  raw: (name: string, input: unknown, source?: 'user' | 'agent') => ReturnType<ToolRegistry['invoke']>;
}

function world(opts: { dataDir?: string; fake?: FakeOllamaOptions; fetch?: (inner: FetchLike) => FetchLike; approve?: boolean; sessionOptions?: Partial<SessionOptions> } = {}): World {
  const dataDir = opts.dataDir ?? tempDir();
  const settings: AgentServiceSettings = { ...DEFAULT_POLICY_SETTINGS, sequentialLoading: true, idleUnloadMs: 0 };
  const records: ToolCallRecord[] = [];
  const approvals: ApprovalRequest[] = [];
  const events: AgentServiceEvent[] = [];
  const presetReads: number[] = [];
  const registry = new ToolRegistry({
    policy: new DefaultPolicy(() => ({ ...DEFAULT_POLICY_SETTINGS, ...settings }) as typeof DEFAULT_POLICY_SETTINGS),
    requestApproval: async (req) => { approvals.push(req); return opts.approve ?? false; },
    onCall: (r) => records.push(r),
  });
  registry.register(defineTool({
    name: 'preset.get', family: 'preset', version: '1.0.0', description: 'Read one preset slot', permissions: ['project.read'], readOnly: true,
    input: z.object({ slot: z.number().int().min(0).max(127) }),
    handler: (i) => { presetReads.push(i.slot); return { slot: i.slot, name: i.slot === 3 ? 'Warm Keys' : null }; },
  }));
  const fake = fakeOllama({ models: MODELS, tagsHaveCapabilities: true, ...opts.fake });
  const service = createAgentService({
    registry, dataDir, fetch: opts.fetch ? opts.fetch(fake.fetch) : fake.fetch, getSettings: () => settings,
    emit: (channel, payload) => { expect(channel).toBe('agent:event'); events.push(payload); },
    getProjectRevision: () => 12, sessionOptions: opts.sessionOptions,
  });
  services.push(service);
  registerAgentTools(registry, service);
  const raw: World['raw'] = (name, input, source = 'user') => registry.invoke(name, input, { source });
  const user: World['user'] = async (name, input = {}, o = {}) => {
    const r = await registry.invoke(name, input, { source: 'user', onProgress: o.onProgress, signal: o.signal });
    if (!r.ok) throw Object.assign(new Error(`${name} failed: ${r.error.code}: ${r.error.message}`), { error: r.error });
    return r.data as any;
  };
  return { registry, service, fake, events, settings, records, approvals, dataDir, presetReads, user, raw };
}

const taskEvents = (w: World) => w.events.filter((e) => e.kind === 'task').map((e) => (e as { event: { type: string } }).event);

describe('registerAgentTools', () => {
  it('registers every agent and docs tool with a schema', () => {
    const w = world();
    const names = w.registry.list().map((t) => t.name);
    for (const n of [
      'agent.listProviders', 'agent.addProvider', 'agent.removeProvider', 'agent.probeProvider', 'agent.listModels', 'agent.pullModel',
      'agent.importGguf', 'agent.setRole', 'agent.unloadModel', 'agent.benchmark', 'agent.verifyModel', 'agent.startTask', 'agent.sendMessage',
      'agent.pauseTask', 'agent.resumeTask', 'agent.cancelTask', 'agent.getTask', 'agent.listTasks', 'docs.search', 'docs.index',
    ]) expect(names).toContain(n);
    const byName = Object.fromEntries(w.registry.list().map((t) => [t.name, t]));
    expect(byName['agent.pullModel']!.permissions).toEqual(['network']); // a pull always downloads from the internet
    expect(byName['agent.accessLan']!.permissions).toEqual(['lan']);
    expect(byName['agent.accessNetwork']!.permissions).toEqual(['network']);
    expect(byName['agent.accessSecrets']!.permissions).toEqual(['secrets']);
    expect(byName['agent.startTask']!.inputSchema).toMatchObject({ type: 'object', required: ['goal'] });
  });
});

describe('providers, models and roles', () => {
  it('adds a loopback provider with auto-detection, lists models, and persists across restarts', async () => {
    const w = world();
    const added = await w.user('agent.addProvider', { baseUrl: `${LOCAL}/` });
    expect(added).toMatchObject({ id: 'ollama-127-0-0-1-11434', kind: 'ollama', baseUrl: LOCAL, scope: 'loopback', state: 'reachable', version: '0.40.19', models: 4, hasApiKey: false });
    // Loopback needs no permission gate.
    expect(w.records.some((r) => r.tool.startsWith('agent.access'))).toBe(false);

    const probe = await w.user('agent.probeProvider', { id: added.id });
    expect(probe).toMatchObject({ kind: 'ollama', state: 'reachable', reachable: true, compatible: true, models: 4 });
    const tools = await w.user('agent.listModels', { providerId: added.id, capability: 'tools' });
    expect(tools.models.map((m: any) => m.id)).toEqual(['toolsy:4b', 'seer:4b']);
    expect(tools.models[0]).toMatchObject({ params: '4.0B', contextLength: 32768, capabilities: ['tools', 'thinking', 'jsonSchema'] });

    const role = await w.user('agent.setRole', { role: 'coding', providerId: added.id, model: 'toolsy:4b', contextLimit: 4096, options: { temperature: 0.2, num_gpu: 24 } });
    expect(role).toEqual({ role: 'coding', slot: { providerId: added.id, model: 'toolsy:4b', contextLimit: 4096, options: { temperature: 0.2, num_gpu: 24 } }, warnings: [] });
    await w.service.dispose();

    const again = world({ dataDir: w.dataDir });
    await again.service.ready;
    expect(again.service.listProviders()).toMatchObject([{ id: added.id, kind: 'ollama', baseUrl: LOCAL, state: 'unknown' }]);
    expect(again.service.router.getRole('coding')).toMatchObject({ model: 'toolsy:4b', contextLimit: 4096 });
    expect(JSON.parse(readFileSync(join(w.dataDir, 'providers.json'), 'utf8')).providers[0]).not.toHaveProperty('apiKey');
  });

  it('validates role assignments against live capabilities', async () => {
    const w = world();
    const { id } = await w.user('agent.addProvider', { baseUrl: LOCAL, kind: 'ollama', id: 'local' });
    const bad = await w.raw('agent.setRole', { role: 'coding', providerId: id, model: 'nomic-embed-text:v1.5' });
    expect(bad).toMatchObject({ ok: false, error: { code: 'capability_mismatch' } });
    expect(await w.raw('agent.setRole', { role: 'embedding', providerId: id, model: 'toolsy:4b' })).toMatchObject({ ok: false, error: { code: 'capability_mismatch' } });
    expect(await w.raw('agent.setRole', { role: 'vision', providerId: id, model: 'plain:8b' })).toMatchObject({ ok: false, error: { code: 'capability_mismatch' } });
    const missing = await w.raw('agent.setRole', { role: 'coding', providerId: id, model: 'qwen3.5:4b-q4_K_M' });
    expect(missing).toMatchObject({ ok: false, error: { code: 'model_not_found' } });
    if (!missing.ok) expect(missing.error.hint).toContain('agent.pullModel');

    const plain = await w.user('agent.setRole', { role: 'planning', providerId: id, model: 'plain:8b' });
    expect(plain.slot.contextLimit).toBe(8192);
    expect(plain.warnings[0]).toContain('validated structured output');
    const capped = await w.user('agent.setRole', { role: 'embedding', providerId: id, model: 'nomic-embed-text:v1.5', contextLimit: 8192 });
    expect(capped.slot.contextLimit).toBe(2048);
    expect(capped.warnings[0]).toContain('exceeds the model maximum 2048');
    expect((await w.user('agent.setRole', { role: 'planning', clear: true })).slot).toBeNull();

    const removed = await w.user('agent.removeProvider', { id });
    expect(removed).toEqual({ removed: true, clearedRoles: ['embedding'] });
    expect(await w.raw('agent.probeProvider', { id })).toMatchObject({ ok: false, error: { code: 'not_found' } });
  });

  it('enforces host-scoped permissions: none for loopback, lan for private ranges, network for public hosts', async () => {
    const w = world();
    // LAN host while LAN mode is off: denied by policy before any request is sent.
    const denied = await w.raw('agent.addProvider', { baseUrl: LAN, kind: 'ollama' });
    expect(denied).toMatchObject({ ok: false, error: { code: 'denied' } });
    if (!denied.ok) expect(denied.error.message).toContain('LAN services are not enabled');
    expect(w.fake.log).toHaveLength(0);

    w.settings.lanEnabled = true;
    const added = await w.user('agent.addProvider', { baseUrl: LAN, kind: 'ollama', id: 'lan' });
    expect(added).toMatchObject({ scope: 'lan', state: 'reachable' });
    expect(w.records.filter((r) => r.tool === 'agent.accessLan' && r.ok)).toHaveLength(1);
    expect(w.records.find((r) => r.tool === 'agent.accessLan' && r.ok)!.input).toEqual({ host: '10.20.30.40:11434', purpose: 'add provider' });

    // Every later contact with that host goes through the same gate.
    w.settings.lanEnabled = false;
    expect(await w.raw('agent.probeProvider', { id: 'lan' })).toMatchObject({ ok: false, error: { code: 'denied' } });
    expect(await w.raw('agent.listModels', { providerId: 'lan' })).toMatchObject({ ok: false, error: { code: 'denied' } });

    // Public host: strict offline denies; the agent needs operator approval; the operator may proceed.
    w.settings.offline = true;
    expect(await w.raw('agent.addProvider', { baseUrl: 'https://models.example.com/v1', kind: 'openai-compat' })).toMatchObject({ ok: false, error: { code: 'denied' } });
    w.settings.offline = false;
    const before = w.fake.log.length;
    const asAgent = await w.raw('agent.addProvider', { baseUrl: 'https://models.example.com/v1', kind: 'openai-compat' }, 'agent');
    expect(asAgent).toMatchObject({ ok: false, error: { code: 'not_approved' } });
    expect(w.approvals.at(-1)).toMatchObject({ tool: 'agent.accessNetwork', source: 'agent', permissions: ['network'], summary: 'Contact remote model server models.example.com (add provider)' });
    expect(w.fake.log.length).toBe(before);

    // API keys are secrets: the agent can never set one.
    const key = await w.raw('agent.addProvider', { baseUrl: LOCAL, kind: 'ollama', apiKey: 'sk-test' }, 'agent');
    expect(key).toMatchObject({ ok: false, error: { code: 'denied' } });
    const userKey = await w.user('agent.addProvider', { baseUrl: LOCAL, kind: 'ollama', id: 'keyed', apiKey: 'sk-test' });
    expect(userKey).toMatchObject({ hasApiKey: true, apiKeyPersisted: false }); // no secret store wired: memory only, and said so
    expect(readFileSync(join(w.dataDir, 'providers.json'), 'utf8')).not.toContain('sk-test');
    expect(w.fake.log.at(-1)!.headers.authorization).toBe('Bearer sk-test');
  });

  it('pulls with progress, resumes, and reports "requires a newer Ollama" as its own error', async () => {
    const layer = (completed: number) => ({ status: 'pulling aaa', digest: 'sha256:aaa', total: 1000, completed });
    const w = world({
      fake: {
        version: '0.22.1', models: MODELS,
        pull: {
          'small:1b': [{ status: 'pulling manifest' }, layer(250), layer(600), layer(1000), { status: 'verifying sha256 digest' }, { status: 'success' }],
          'qwen3.5:4b-q4_K_M': [{ status: 'pulling manifest' }, { error: 'pull model manifest: 412: \nThe model you are attempting to pull requires a newer version of Ollama.\n\nPlease download the latest version at:\n\n\thttps://ollama.com/download\n' }],
        },
      },
    });
    await w.user('agent.addProvider', { baseUrl: LOCAL, kind: 'ollama', id: 'local' });
    const progress: Array<[number, string | undefined]> = [];
    const done = await w.user('agent.pullModel', { providerId: 'local', model: 'small:1b' }, { onProgress: (f, m) => progress.push([f, m]) });
    expect(done).toEqual({ model: 'small:1b', totalBytes: 1000, resumedFromBytes: 250 }); // the server already had 250 bytes: a resumed pull
    expect(progress.map(([f]) => f)).toEqual([0, 0.25, 0.6, 0.999, 0.999, 1]);
    expect(w.events.filter((e) => e.kind === 'pull').at(-1)).toMatchObject({ status: 'done', model: 'small:1b' });
    expect(JSON.parse(readFileSync(join(w.dataDir, 'pulls.json'), 'utf8')).pulls[0]).toMatchObject({ model: 'small:1b', status: 'done', completedBytes: 1000 });

    const newer = await w.raw('agent.pullModel', { providerId: 'local', model: 'qwen3.5:4b-q4_K_M' });
    expect(newer).toMatchObject({ ok: false, error: { code: 'requires_newer_server' } });
    if (!newer.ok) {
      expect(newer.error.message).toBe('Model "qwen3.5:4b-q4_K_M" requires a newer Ollama than Ollama 0.22.1 at http://127.0.0.1:11434.');
      expect(newer.error.hint).toContain('Update Ollama');
    }

    w.settings.offline = true;
    expect(await w.raw('agent.pullModel', { providerId: 'local', model: 'small:1b' })).toMatchObject({ ok: false, error: { code: 'denied' } });
  });

  it('imports a GGUF: hashes the file, uploads the blob once, creates the model', async () => {
    const w = world();
    await w.user('agent.addProvider', { baseUrl: LOCAL, kind: 'ollama', id: 'local' });
    const dir = tempDir();
    const file = join(dir, 'tiny-model.gguf');
    const bytes = Buffer.concat([Buffer.from('GGUF'), Buffer.alloc(5000, 7)]);
    writeFileSync(file, bytes);
    const digest = `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
    const steps: string[] = [];
    const r = await w.user('agent.importGguf', { providerId: 'local', path: file, model: 'tiny-import' }, { onProgress: (_f, m) => { if (m && steps.at(-1) !== m) steps.push(m); } });
    expect(r).toEqual({ model: 'tiny-import', digest, bytes: 5004, uploaded: true });
    expect(w.fake.created).toEqual([{ model: 'tiny-import', files: { 'tiny-model.gguf': digest }, stream: true }]);
    expect(steps).toEqual(['hashing', 'uploading', 'creating model', 'parsing GGUF', 'writing manifest', 'success', 'done']);
    expect((await w.user('agent.importGguf', { providerId: 'local', path: file, model: 'tiny-import-2' })).uploaded).toBe(false); // blob already present

    const notGguf = join(dir, 'notes.gguf');
    writeFileSync(notGguf, 'hello world');
    expect(await w.raw('agent.importGguf', { providerId: 'local', path: notGguf, model: 'x' })).toMatchObject({ ok: false, error: { code: 'invalid_input' } });
    expect(await w.raw('agent.importGguf', { providerId: 'local', path: join(dir, 'missing.gguf'), model: 'x' })).toMatchObject({ ok: false, error: { code: 'not_found' } });
  });

  it('verifies, benchmarks and unloads through the tools', async () => {
    const w = world({ fake: { models: MODELS, tagsHaveCapabilities: true, chat: [
      ollamaReply({ toolCalls: [{ name: 'fm1_slot_status', arguments: { slot: 7 } }] }),
      ollamaReply({ content: '1 2 3' }), ollamaReply({ content: '1 2 3' }),
    ] } });
    await w.user('agent.addProvider', { baseUrl: LOCAL, kind: 'ollama', id: 'local' });
    const verified = await w.user('agent.verifyModel', { providerId: 'local', model: 'toolsy:4b' });
    expect(verified).toMatchObject([{ capability: 'tools', ok: true, tokensPerSecond: 20 }]);
    expect(JSON.parse(readFileSync(join(w.dataDir, 'providers.json'), 'utf8')).providers[0].verified['toolsy:4b'].tools.ok).toBe(true);

    await w.user('agent.setRole', { role: 'coding', providerId: 'local', model: 'toolsy:4b', contextLimit: 4096 });
    const bench = await w.user('agent.benchmark', { role: 'coding', runs: 2 });
    expect(bench).toMatchObject({ model: 'toolsy:4b', runs: 2, coldLoadNote: null, tokensPerSecond: { p50: 20, p95: 20 } });
    expect(bench.coldLoadMs).toBeTypeOf('number');
    expect(w.fake.unloads).toEqual(['toolsy:4b']); // unloaded before the cold-load measurement
    expect(readFileSync(join(w.dataDir, 'benchmarks.jsonl'), 'utf8').trim().split('\n')).toHaveLength(1);

    expect(await w.user('agent.unloadModel', { role: 'coding' })).toEqual({ unloaded: true, providerId: 'local', model: 'toolsy:4b' });
    expect(w.fake.unloads).toEqual(['toolsy:4b', 'toolsy:4b']);
  });
});

describe('tasks through the service', () => {
  it('runs a task end to end over HTTP with native tools and persists task, events and evidence', async () => {
    const w = world({ fake: { models: MODELS, tagsHaveCapabilities: true, chat: [
      ollamaReply({ toolCalls: [{ name: 'preset_get', arguments: { slot: 3 } }] }),
      ollamaReply({ content: 'Preset 3 is called Warm Keys.' }),
    ] } });
    await w.user('agent.addProvider', { baseUrl: LOCAL, kind: 'ollama', id: 'local' });
    await w.user('agent.setRole', { role: 'coding', providerId: 'local', model: 'toolsy:4b', contextLimit: 4096 });
    const started = await w.user('agent.startTask', { goal: 'What is preset 3 called?' });
    expect(started.status).toBe('running');
    const task = (await w.service.waitForTask(started.taskId))!;
    expect(task).toMatchObject({ status: 'done', final: 'Preset 3 is called Warm Keys.', mode: 'native' });
    expect(w.presetReads).toEqual([3]);
    expect(w.records.find((r) => r.tool === 'preset.get')).toMatchObject({ source: 'agent', taskId: task.id, ok: true });

    const chats = w.fake.log.filter((r) => r.path === '/api/chat');
    // Few tools registered: all are inlined and the harness's own agent.* tools are never offered to the model.
    expect(chats[0]!.body.tools.map((t: any) => t.function.name)).toEqual(['docs_index', 'docs_search', 'preset_get']);
    expect(chats[0]!.body).toMatchObject({ think: false, options: { num_ctx: 4096 } });
    expect(chats[1]!.body.messages.at(-1)).toMatchObject({ role: 'tool', tool_name: 'preset_get' });

    const got = await w.user('agent.getTask', { taskId: task.id });
    expect(got).toMatchObject({ id: task.id, status: 'done', final: 'Preset 3 is called Warm Keys.', evidenceCount: 1, plan: [{ status: 'done' }] });
    expect(got.toolCalls[0]).toMatchObject({ tool: 'preset.get', ok: true, evidenceRef: 'ev1' });
    expect(got.messages).toBeUndefined();
    const ev = await w.user('agent.getTask', { taskId: task.id, evidenceId: 'ev1' });
    expect(ev.evidence).toMatchObject({ tool: 'preset.get', result: { ok: true, data: { name: 'Warm Keys' } } });
    expect((await w.user('agent.listTasks', {})).tasks[0]).toMatchObject({ id: task.id, status: 'done', interrupted: false, steps: { done: 1, total: 1 } });

    await w.service.dispose();
    const dir = join(w.dataDir, 'tasks', task.id);
    expect(JSON.parse(readFileSync(join(dir, 'task.json'), 'utf8')).status).toBe('done');
    expect(existsSync(join(dir, 'evidence', 'ev1.json'))).toBe(true);
    const logged = readFileSync(join(dir, 'events.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l).type);
    expect(logged).toContain('tool_call');
    expect(logged).toContain('tool_result');
    expect(logged).not.toContain('token'); // tokens are streamed, not logged
    expect(taskEvents(w).some((e) => e.type === 'token')).toBe(true);
    expect(task.checkpoints[0]).toMatchObject({ projectRevision: 12 });
  });

  it('negotiates the structured strategy for a model without the tools capability', async () => {
    const w = world({ fake: { models: MODELS, tagsHaveCapabilities: true, chat: [
      ollamaReply({ content: '{"action":"preset_get","action_input":{"slot":3}}' }),
      ollamaReply({ content: '{"action":"final","action_input":"Warm Keys"}' }),
    ] } });
    await w.user('agent.addProvider', { baseUrl: LOCAL, kind: 'ollama', id: 'local' });
    await w.user('agent.setRole', { role: 'coding', providerId: 'local', model: 'plain:8b' });
    const { taskId } = await w.user('agent.startTask', { goal: 'What is preset 3 called?' });
    const task = (await w.service.waitForTask(taskId))!;
    expect(task).toMatchObject({ status: 'done', final: 'Warm Keys', mode: 'structured' });
    const first = w.fake.log.find((r) => r.path === '/api/chat')!.body;
    expect(first.tools).toBeUndefined();
    expect(first.format.anyOf.length).toBeGreaterThan(1);
  });

  it('refuses to start without a model and gates a LAN-hosted role', async () => {
    const w = world();
    const none = await w.raw('agent.startTask', { goal: 'anything' });
    expect(none).toMatchObject({ ok: false, error: { code: 'role_unset' } });
    if (!none.ok) expect(none.error.hint).toContain('agent.setRole');

    w.settings.lanEnabled = true;
    await w.user('agent.addProvider', { baseUrl: LAN, kind: 'ollama', id: 'lan' });
    await w.user('agent.setRole', { role: 'coding', providerId: 'lan', model: 'toolsy:4b' });
    w.settings.lanEnabled = false;
    expect(await w.raw('agent.startTask', { goal: 'anything' })).toMatchObject({ ok: false, error: { code: 'denied' } });
  });

  it('crash recovery from disk: a new service instance resumes the task after its last completed step', async () => {
    const dataDir = tempDir();
    let hang = false;
    const hanging = (inner: FetchLike): FetchLike => (url, init) => {
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
      if (hang && url.endsWith('/api/chat') && body?.messages?.length) {
        return new Promise((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))));
      }
      return inner(url, init);
    };
    const a = world({ dataDir, fetch: hanging, fake: { models: MODELS, tagsHaveCapabilities: true, chat: [
      ollamaReply({ toolCalls: [{ name: 'preset_get', arguments: { slot: 3 } }] }),
      ollamaReply({ content: 'Preset 3 is Warm Keys.' }),
      ollamaReply({ toolCalls: [{ name: 'preset_get', arguments: { slot: 4 } }] }),
    ] } });
    await a.user('agent.addProvider', { baseUrl: LOCAL, kind: 'ollama', id: 'local' });
    await a.user('agent.setRole', { role: 'coding', providerId: 'local', model: 'toolsy:4b', contextLimit: 4096 });
    const { taskId } = await a.user('agent.startTask', { goal: 'Check two presets', plan: ['Read preset 3', 'Read preset 4'] });
    // Let step 1 finish and step 2 run its tool, then the "process dies" during the next model call.
    const file = join(dataDir, 'tasks', taskId, 'task.json');
    const t0 = Date.now();
    for (;;) {
      hang = a.presetReads.length >= 2;
      const disk = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as TaskRecord) : null;
      if (hang && disk && disk.toolCalls.length === 2) break;
      if (Date.now() - t0 > 5000) throw new Error('task did not reach the crash point');
      await new Promise((r) => setTimeout(r, 5));
    }
    const crashed = JSON.parse(readFileSync(file, 'utf8')) as TaskRecord;
    expect(crashed.status).toBe('running');
    expect(crashed.plan.map((p) => p.status)).toEqual(['done', 'running']);

    // Second process: same data directory, nothing else shared.
    const b = world({ dataDir, fake: { models: MODELS, tagsHaveCapabilities: true, chat: [ollamaReply({ content: 'Preset 3 is Warm Keys; preset 4 is empty.' })] } });
    await b.service.ready;
    expect((await b.user('agent.listTasks', {})).tasks[0]).toMatchObject({ id: taskId, status: 'running', interrupted: true, steps: { done: 1, total: 2 } });
    expect(await b.user('agent.resumeTask', { taskId })).toMatchObject({ taskId });
    const task = (await b.service.waitForTask(taskId))!;
    expect(task).toMatchObject({ status: 'done', final: 'Preset 3 is Warm Keys; preset 4 is empty.' });
    expect(task.plan.map((p) => [p.status, p.attempts])).toEqual([['done', 1], ['done', 1]]);
    expect(b.presetReads).toEqual([]); // completed tool calls were not repeated
    expect(b.fake.log.filter((r) => r.path === '/api/chat')).toHaveLength(1);
    expect(task.checkpoints.map((c) => c.stepId)).toEqual(['s1', 's2']);
    await a.service.cancelTask(taskId).catch(() => undefined);
  });

  it('pauses, resumes and cancels through the tools', async () => {
    let hang = true;
    const hanging = (inner: FetchLike): FetchLike => (url, init) => {
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
      if (hang && url.endsWith('/api/chat') && body?.messages?.length) {
        return new Promise((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))));
      }
      return inner(url, init);
    };
    const w = world({ fetch: hanging, sessionOptions: { challengeUngroundedFinal: false }, fake: { models: MODELS, tagsHaveCapabilities: true, chat: [ollamaReply({ content: 'Warm Keys' })] } });
    await w.user('agent.addProvider', { baseUrl: LOCAL, kind: 'ollama', id: 'local' });
    await w.user('agent.setRole', { role: 'coding', providerId: 'local', model: 'toolsy:4b' });
    const { taskId } = await w.user('agent.startTask', { goal: 'What is preset 3 called?' });
    await new Promise((r) => setTimeout(r, 30));
    expect(await w.user('agent.pauseTask', { taskId })).toEqual({ taskId, status: 'paused' });
    expect(await w.user('agent.sendMessage', { taskId, text: 'Answer briefly.' })).toMatchObject({ status: 'paused', queued: 1 });
    hang = false;
    await w.user('agent.resumeTask', { taskId });
    const done = (await w.service.waitForTask(taskId))!;
    expect(done.status).toBe('done');
    expect(w.fake.log.filter((r) => r.path === '/api/chat').at(-1)!.body.messages.at(-1).content).toContain('OPERATOR MESSAGE: Answer briefly.');
    expect(await w.raw('agent.resumeTask', { taskId })).toMatchObject({ ok: false, error: { code: 'task_closed' } });

    hang = true;
    const second = await w.user('agent.startTask', { goal: 'Another question' });
    await new Promise((r) => setTimeout(r, 30));
    expect(await w.user('agent.cancelTask', { taskId: second.taskId })).toEqual({ taskId: second.taskId, status: 'failed' });
    expect((await w.user('agent.getTask', { taskId: second.taskId })).error).toMatchObject({ code: 'cancelled' });
    expect(await w.raw('agent.getTask', { taskId: 'task_nope' })).toMatchObject({ ok: false, error: { code: 'not_found' } });
  });
});

describe('docs.index and docs.search', () => {
  it('indexes a tree incrementally, persists the index and returns passages with path and line range', async () => {
    const root = tempDir();
    mkdirSync(join(root, 'guide'));
    mkdirSync(join(root, 'node_modules', 'junk'), { recursive: true });
    writeFileSync(join(root, 'guide', 'midi.md'), '# MIDI\n\nIntro.\n\n## Program change\n\nThe pedal listens for program change messages on channel 1.\n');
    writeFileSync(join(root, 'guide', 'display.md'), '# Display\n\nThe OLED panel is 128x64 pixels.\n');
    writeFileSync(join(root, 'driver.c'), 'void oled_init(void) {\n  spi_begin();\n}\n');
    writeFileSync(join(root, 'node_modules', 'junk', 'skip.md'), '# Skip\n\nprogram change junk\n');
    writeFileSync(join(root, 'blob.bin'), Buffer.from([0, 1, 2, 3]));

    const w = world();
    const first = await w.user('docs.index', { roots: [root] });
    expect(first).toMatchObject({ files: 3, changed: 3, removed: 0 });
    expect(first.chunks).toBeGreaterThanOrEqual(4);
    const found = await w.user('docs.search', { query: 'program change channel', k: 3 });
    expect(found.reranked).toBe(false);
    expect(found.hits[0]).toMatchObject({ path: join(root, 'guide', 'midi.md'), lines: '5-7', title: 'MIDI > Program change' });
    expect(found.hits.every((h: any) => !h.path.includes('node_modules'))).toBe(true);
    expect(found.ms).toBeLessThan(100);
    expect((await w.user('docs.search', { query: 'spi_begin' })).hits[0]).toMatchObject({ path: join(root, 'driver.c'), lines: '1-3' });

    // Incremental: one file edited, one deleted, one untouched.
    writeFileSync(join(root, 'guide', 'display.md'), '# Display\n\nThe OLED panel is 128x64 pixels with a zeta controller.\n');
    unlinkSync(join(root, 'driver.c'));
    expect(await w.user('docs.index', { roots: [root] })).toMatchObject({ files: 2, changed: 1, removed: 1 });
    expect((await w.user('docs.search', { query: 'zeta controller' })).hits[0].path).toBe(join(root, 'guide', 'display.md'));
    expect((await w.user('docs.search', { query: 'spi_begin' })).hits).toEqual([]); // the deleted file left the index
    await w.service.dispose();

    // A new service reads the persisted index: no re-indexing needed.
    const again = world({ dataDir: w.dataDir });
    expect((await again.user('docs.search', { query: 'program change' })).hits[0].lines).toBe('5-7');
    expect(await again.user('docs.index', { roots: [root] })).toMatchObject({ files: 2, changed: 0, removed: 0 });

    // The agent may only index approved roots; rerank without an embedding model fails loudly.
    again.settings.agentGrants = [...DEFAULT_POLICY_SETTINGS.agentGrants];
    expect(await again.raw('docs.index', { roots: [root] }, 'agent')).toMatchObject({ ok: false, error: { code: 'denied' } });
    again.settings.docRoots = [root];
    expect(await again.raw('docs.index', { roots: [join(root, 'guide')] }, 'agent')).toMatchObject({ ok: true });
    expect(await again.raw('docs.index', { roots: [join(root, '..')] }, 'agent')).toMatchObject({ ok: false, error: { code: 'denied' } });
    expect(await again.raw('docs.search', { query: 'program change', rerank: true })).toMatchObject({ ok: false, error: { code: 'role_unset' } });
  });

  it('reranks with the embedding role when asked', async () => {
    const root = tempDir();
    writeFileSync(join(root, 'a.md'), '# Tempo\n\nThe tempo knob sets the tempo.\n');
    writeFileSync(join(root, 'b.md'), '# Sync\n\nExternal clock sets the tempo too.\n');
    const w = world();
    await w.user('agent.addProvider', { baseUrl: LOCAL, kind: 'ollama', id: 'local' });
    await w.user('agent.setRole', { role: 'embedding', providerId: 'local', model: 'nomic-embed-text:v1.5' });
    await w.user('docs.index', { roots: [root] });
    const r = await w.user('docs.search', { query: 'tempo', rerank: true });
    expect(r.reranked).toBe(true);
    expect(r.hits).toHaveLength(2);
    expect(w.fake.log.filter((x) => x.path === '/api/embed')).toHaveLength(1);
  });
});

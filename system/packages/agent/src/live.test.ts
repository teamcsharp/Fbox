/**
 * Live integration tests against real Ollama servers. Each endpoint is probed first; when it is down (or the
 * model is missing) the tests skip with the exact reason, and the reason is written to the results file.
 *
 * What is proven per endpoint: a REAL tool-call round trip — the model asks for a registered tool, the harness
 * executes it through the ToolRegistry (policy included), and the model produces a final answer that contains a
 * value only the tool could have supplied. Measured metrics go to system/tests/results/agent-live.json.
 *
 * Endpoints can be overridden with FM1BOX_LIVE_OLLAMA_LOCAL / FM1BOX_LIVE_OLLAMA_LAN / FM1BOX_LIVE_LAN_MODEL;
 * FM1BOX_LIVE=0 disables the file; FM1BOX_LIVE_BENCH=1 adds a benchmark of the local model (slow cold load).
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { DEFAULT_POLICY_SETTINGS, DefaultPolicy, defineTool, ToolRegistry, type ToolCallRecord } from '@fm1box/tools';
import { compareVersions } from './http';
import { createAgentService, registerAgentTools, type AgentServiceEvent, type AgentServiceSettings } from './node';
import { OllamaProvider } from './providers/ollama';
import { ModelRouter } from './routing';
import { AgentSession, type AgentEvent } from './session';
import type { ToolMode } from './strategy';
import { MemoryTaskStore } from './testing';
import { ProviderError, type FetchLike, type ProviderInfo, type RoleSlot } from './types';

const ENABLED = process.env.FM1BOX_LIVE !== '0';
const LOCAL_URL = process.env.FM1BOX_LIVE_OLLAMA_LOCAL ?? 'http://127.0.0.1:11434';
const LAN_URL = process.env.FM1BOX_LIVE_OLLAMA_LAN ?? 'http://10.89.1.246:11434';
const LAN_MODEL = process.env.FM1BOX_LIVE_LAN_MODEL ?? 'hf.co/webAI-Official/TwIL-LM3-Pro:Q8_0';
/** From docs/discovery/model-catalog.json: qwen3.5:4b-q4_K_M requires Ollama >= 0.30.0. */
const NEW_MODEL = 'qwen3.5:4b-q4_K_M';
const NEW_MODEL_MIN_OLLAMA = '0.30.0';
const RESULTS_FILE = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'tests', 'results', 'agent-live.json');

const realFetch: FetchLike = (url, init) => fetch(url, init);

interface LiveResult {
  test: string;
  endpoint: string;
  serverVersion: string | null;
  model: string | null;
  strategy: ToolMode | null;
  pass: boolean;
  skipped: string | null;
  firstTokenMs: number | null;
  totalMs: number | null;
  tokensPerSecond: number | null;
  modelCalls: number | null;
  toolCalls: number | null;
  repairs: number | null;
  detail: string;
}

const results: LiveResult[] = [];
const blank = (test: string, endpoint: string): LiveResult => ({ test, endpoint, serverVersion: null, model: null, strategy: null, pass: false, skipped: null, firstTokenMs: null, totalMs: null, tokensPerSecond: null, modelCalls: null, toolCalls: null, repairs: null, detail: '' });
const tempDirs: string[] = [];

/** The registered tool the model must call. The preset name is invented, so only the tool can supply it. */
function presetTool(reads: number[]) {
  return defineTool({
    name: 'preset.get', family: 'preset', version: '1.0.0', description: 'Read one preset slot of the FM-1 and return its name and algorithm.', permissions: ['project.read'], readOnly: true,
    input: z.object({ slot: z.number().int().min(0).max(127).describe('Preset slot number') }),
    handler: (i) => { reads.push(i.slot); return { slot: i.slot, name: 'Aurora Shimmer', algorithm: 'plate reverb' }; },
  });
}
const GOAL = 'Read preset slot 3 with the preset_get tool, then tell me the name of that preset.';

interface Endpoint {
  label: string;
  url: string;
  info: ProviderInfo | null;
  down: string | null;
}
const endpoints: Record<'local' | 'lan', Endpoint> = {
  local: { label: 'local Ollama', url: LOCAL_URL, info: null, down: null },
  lan: { label: 'LAN Ollama', url: LAN_URL, info: null, down: null },
};

async function probeEndpoint(e: Endpoint): Promise<void> {
  if (!ENABLED) { e.down = 'live tests disabled (FM1BOX_LIVE=0)'; return; }
  try {
    e.info = await new OllamaProvider({ id: 'probe', baseUrl: e.url, fetch: realFetch }).probe({ timeoutMs: 4000 });
    if (e.info.state !== 'reachable') e.down = `${e.label} at ${e.url} is ${e.info.state}: ${e.info.reason}`;
  } catch (err) {
    e.down = `${e.label} at ${e.url} could not be probed: ${err instanceof Error ? err.message : String(err)}`;
  }
}

/** Full path: service + tools + policy + registry + session, against the real server. */
async function serviceRoundTrip(test: string, e: Endpoint, model: string): Promise<LiveResult> {
  const out = blank(test, e.url);
  out.serverVersion = e.info!.version;
  out.model = model;
  const dataDir = mkdtempSync(join(tmpdir(), 'fm1box-agent-live-'));
  tempDirs.push(dataDir);
  const settings: AgentServiceSettings = { ...DEFAULT_POLICY_SETTINGS, lanEnabled: true, sequentialLoading: false, idleUnloadMs: 0 };
  const records: ToolCallRecord[] = [];
  const reads: number[] = [];
  const events: AgentServiceEvent[] = [];
  const registry = new ToolRegistry({ policy: new DefaultPolicy(() => ({ ...DEFAULT_POLICY_SETTINGS, lanEnabled: true })), onCall: (r) => records.push(r) });
  registry.register(presetTool(reads));
  const service = createAgentService({ registry, dataDir, fetch: realFetch, getSettings: () => settings, emit: (_c, p) => events.push(p) });
  registerAgentTools(registry, service);
  const user = async (name: string, input: unknown): Promise<any> => {
    const r = await registry.invoke(name, input, { source: 'user' });
    if (!r.ok) throw new Error(`${name}: ${r.error.code}: ${r.error.message}`);
    return r.data;
  };
  try {
    await user('agent.addProvider', { baseUrl: e.url, kind: 'auto', id: 'live' });
    await user('agent.setRole', { role: 'coding', providerId: 'live', model, contextLimit: 4096, options: { temperature: 0 } });
    const t0 = performance.now();
    const { taskId } = await user('agent.startTask', { goal: GOAL });
    const task = (await service.waitForTask(taskId))!;
    out.totalMs = Math.round(performance.now() - t0);
    const modelMetrics = events.filter((ev) => ev.kind === 'task' && ev.event.type === 'metrics' && ev.event.scope === 'model').map((ev) => (ev as { event: Extract<AgentEvent, { scope: 'model' }> }).event);
    const speeds = modelMetrics.map((m) => m.tokensPerSecond).filter((x): x is number => x !== null);
    out.strategy = task.mode;
    out.firstTokenMs = modelMetrics[0]?.firstTokenMs ?? null;
    out.tokensPerSecond = speeds.length ? Math.round((speeds.reduce((a, b) => a + b, 0) / speeds.length) * 10) / 10 : null;
    out.modelCalls = task.metrics.modelCalls;
    out.toolCalls = task.metrics.toolCalls;
    out.repairs = task.metrics.repairs;
    const executed = records.some((r) => r.tool === 'preset.get' && r.source === 'agent' && r.ok && r.taskId === taskId);
    const answered = task.status === 'done' && /aurora\s+shimmer/i.test(task.final ?? '');
    out.pass = executed && answered;
    out.detail = out.pass
      ? `model called preset.get(${JSON.stringify({ slot: reads[0] })}) through the registry and answered: ${(task.final ?? '').slice(0, 160)}`
      : `status=${task.status}; tool executed=${executed}; final=${JSON.stringify((task.final ?? '').slice(0, 200))}; blocker=${task.blocker ? `${task.blocker.code}: ${task.blocker.reason}` : 'none'}`;
  } finally {
    await service.dispose().catch(() => undefined);
  }
  return out;
}

beforeAll(async () => {
  await Promise.all([probeEndpoint(endpoints.local), probeEndpoint(endpoints.lan)]);
}, 30_000);

afterAll(() => {
  for (const d of tempDirs) rmSync(d, { recursive: true, force: true });
  if (!ENABLED) return; // an explicitly disabled run must not overwrite measured results
  mkdirSync(dirname(RESULTS_FILE), { recursive: true });
  writeFileSync(RESULTS_FILE, `${JSON.stringify({
    generatedAt: new Date().toISOString(),
    note: 'Measured by packages/agent/src/live.test.ts against real servers. totalMs is wall time for the whole task (all model calls + tool execution); firstTokenMs is the first model call; tokensPerSecond is the mean of the server-reported generation speed per call.',
    endpoints: Object.fromEntries(Object.entries(endpoints).map(([k, e]) => [k, { url: e.url, state: e.info?.state ?? 'not probed', version: e.info?.version ?? null, latencyMs: e.info?.latencyMs ?? null, models: e.info?.models.length ?? null, down: e.down }])),
    results,
  }, null, 2)}\n`);
});

describe('live: local Ollama', () => {
  const e = endpoints.local;

  it('real tool-call round trip through the ToolRegistry', async (ctx) => {
    const name = 'local tool-call round trip';
    if (e.down) { results.push({ ...blank(name, e.url), skipped: e.down }); ctx.skip(e.down); }
    const chat = e.info!.models.filter((m) => m.capabilities.embedding !== true && !m.remote);
    const model = chat.find((m) => m.capabilities.tools === true)?.id ?? chat.find((m) => m.id === 'llama3:8b')?.id ?? chat[0]?.id;
    if (!model) {
      const reason = `${e.label} at ${e.url} (v${e.info!.version}) has no chat model installed`;
      results.push({ ...blank(name, e.url), serverVersion: e.info!.version, skipped: reason });
      ctx.skip(reason);
    }
    const r = await serviceRoundTrip(name, e, model!);
    results.push(r);
    console.info(`[live] ${name}: ${JSON.stringify(r)}`);
    expect(r.pass, r.detail).toBe(true);
  }, 600_000);

  it('structured fallback round trip on a model without the tools capability', async (ctx) => {
    const name = 'local tool-call round trip (structured fallback, no native tools)';
    if (e.down) { results.push({ ...blank(name, e.url), skipped: e.down }); ctx.skip(e.down); }
    const candidates = e.info!.models.filter((m) => m.capabilities.tools === false && m.capabilities.embedding !== true && !m.remote);
    const model = candidates.find((m) => m.id === 'llama3:8b')?.id ?? candidates.sort((a, b) => (a.sizeBytes ?? 0) - (b.sizeBytes ?? 0))[0]?.id;
    if (!model) {
      const reason = `${e.label} at ${e.url} (v${e.info!.version}) has no chat model without native tool calling, so the negotiated fallback cannot be exercised here`;
      results.push({ ...blank(name, e.url), serverVersion: e.info!.version, skipped: reason });
      ctx.skip(reason);
    }
    const r = await serviceRoundTrip(name, e, model!);
    results.push(r);
    console.info(`[live] ${name}: ${JSON.stringify(r)}`);
    expect(r.strategy).toBe('structured'); // negotiated from /api/show capabilities, not assumed
    expect(r.pass, r.detail).toBe(true);
  }, 600_000);

  it('reports "model requires newer Ollama" as a distinct actionable error on an old server', async (ctx) => {
    const name = 'local pull on outdated server';
    if (e.down) { results.push({ ...blank(name, e.url), skipped: e.down }); ctx.skip(e.down); }
    const version = e.info!.version!;
    const skip = compareVersions(version, NEW_MODEL_MIN_OLLAMA) >= 0
      ? `${e.label} is v${version}, which is new enough for ${NEW_MODEL}; nothing to verify`
      : e.info!.models.some((m) => m.id === NEW_MODEL) ? `${NEW_MODEL} is already installed` : null;
    if (skip) { results.push({ ...blank(name, e.url), serverVersion: version, model: NEW_MODEL, skipped: skip }); ctx.skip(skip); }
    const provider = new OllamaProvider({ id: 'local', baseUrl: e.url, fetch: realFetch });
    await provider.probe();
    const controller = new AbortController();
    // Safety: if the server unexpectedly starts downloading, stop at the first byte report.
    const err = await provider.pull(NEW_MODEL, { signal: controller.signal, onProgress: (p) => { if (p.totalBytes > 0) controller.abort(); } }).then(() => null, (x) => x);
    const r = { ...blank(name, e.url), serverVersion: version, model: NEW_MODEL };
    r.pass = err instanceof ProviderError && err.code === 'requires_newer_server';
    r.detail = err instanceof ProviderError ? `${err.code}: ${err.message} | hint: ${err.hint}` : `unexpected: ${String(err)}`;
    results.push(r);
    console.info(`[live] ${name}: ${r.detail}`);
    expect(err).toBeInstanceOf(ProviderError);
    expect(err.code).toBe('requires_newer_server');
    expect(err.message).toContain(version);
    expect(err.hint).toContain('Update Ollama');
  }, 120_000);

  it.runIf(process.env.FM1BOX_LIVE_BENCH === '1')('benchmark: cold load, first token, tokens/s', async (ctx) => {
    const name = 'local benchmark';
    if (e.down) { results.push({ ...blank(name, e.url), skipped: e.down }); ctx.skip(e.down); }
    const model = e.info!.models.find((m) => m.id === 'llama3:8b')?.id ?? e.info!.models.find((m) => m.capabilities.embedding !== true)?.id;
    if (!model) ctx.skip('no chat model installed');
    const provider = new OllamaProvider({ id: 'local', baseUrl: e.url, fetch: realFetch });
    const router = new ModelRouter({ getProvider: () => provider });
    const b = await router.benchmark({ providerId: 'local', model: model!, options: { num_ctx: 4096 } }, { runs: 3 });
    router.dispose();
    results.push({ ...blank(name, e.url), serverVersion: e.info!.version, model: model!, pass: true, firstTokenMs: b.firstTokenMs.p50, totalMs: b.totalMs.p50, tokensPerSecond: b.tokensPerSecond.p50, detail: `coldLoadMs=${b.coldLoadMs}; firstTokenMs p50/p95=${b.firstTokenMs.p50}/${b.firstTokenMs.p95}; tokens/s p50/p95=${b.tokensPerSecond.p50}/${b.tokensPerSecond.p95}; runs=${b.runs}` });
    expect(b.coldLoadMs).toBeGreaterThan(0);
  }, 600_000);
});

describe('live: LAN Ollama', () => {
  const e = endpoints.lan;
  const missing = () => (e.down ?? (e.info!.models.some((m) => m.id === LAN_MODEL) ? null : `${e.label} at ${e.url} (v${e.info!.version}) does not have the model ${LAN_MODEL}`));

  it('capability negotiation matches a live tool-calling probe', async (ctx) => {
    const name = 'LAN verifyToolCalling';
    const reason = missing();
    if (reason) { results.push({ ...blank(name, e.url), skipped: reason }); ctx.skip(reason); }
    const info = e.info!.models.find((m) => m.id === LAN_MODEL)!;
    const provider = new OllamaProvider({ id: 'lan', baseUrl: e.url, fetch: realFetch });
    const check = await provider.verifyToolCalling(LAN_MODEL, { options: { num_ctx: 4096 } });
    results.push({ ...blank(name, e.url), serverVersion: e.info!.version, model: LAN_MODEL, strategy: 'native', pass: check.ok, firstTokenMs: check.metrics?.firstTokenMs ?? null, totalMs: check.metrics?.totalMs ?? null, tokensPerSecond: check.metrics?.tokensPerSecond ?? null, modelCalls: 1, detail: `reported tools=${info.capabilities.tools}, thinking=${info.capabilities.thinking}, params=${info.params}, context=${info.contextLength}; live probe: ${check.detail}` });
    console.info(`[live] ${name}: ${check.detail} (${JSON.stringify(check.metrics)})`);
    expect(info.capabilities.tools).toBe(true);
    expect(check.ok, check.detail).toBe(true);
  }, 300_000);

  it('real native tool-call round trip through the ToolRegistry', async (ctx) => {
    const name = 'LAN tool-call round trip (native)';
    const reason = missing();
    if (reason) { results.push({ ...blank(name, e.url), skipped: reason }); ctx.skip(reason); }
    const r = await serviceRoundTrip(name, e, LAN_MODEL);
    results.push(r);
    console.info(`[live] ${name}: ${JSON.stringify(r)}`);
    expect(r.strategy).toBe('native');
    expect(r.pass, r.detail).toBe(true);
  }, 600_000);

  it('the structured fallback also completes the round trip on the same small model', async (ctx) => {
    const name = 'LAN tool-call round trip (structured fallback)';
    const reason = missing();
    if (reason) { results.push({ ...blank(name, e.url), skipped: reason }); ctx.skip(reason); }
    const provider = new OllamaProvider({ id: 'lan', baseUrl: e.url, fetch: realFetch });
    const records: ToolCallRecord[] = [];
    const reads: number[] = [];
    const registry = new ToolRegistry({ policy: new DefaultPolicy(() => DEFAULT_POLICY_SETTINGS), onCall: (r) => records.push(r) });
    registry.register(presetTool(reads));
    const slot: RoleSlot = { providerId: 'lan', model: LAN_MODEL, contextLimit: 4096, options: { temperature: 0 } };
    const events: AgentEvent[] = [];
    const session = AgentSession.create({
      tools: registry, store: new MemoryTaskStore(), emit: (ev) => events.push(ev),
      acquireModel: async () => ({ provider, slot, release: () => undefined }),
      toolModeFor: () => 'structured',
    }, { goal: GOAL });
    const t0 = performance.now();
    const task = await session.start();
    const metrics = events.filter((ev): ev is Extract<AgentEvent, { scope: 'model' }> => ev.type === 'metrics' && ev.scope === 'model');
    const speeds = metrics.map((m) => m.tokensPerSecond).filter((x): x is number => x !== null);
    const executed = records.some((r) => r.tool === 'preset.get' && r.source === 'agent' && r.ok);
    const r: LiveResult = {
      ...blank(name, e.url), serverVersion: e.info!.version, model: LAN_MODEL, strategy: task.mode,
      pass: executed && task.status === 'done' && /aurora\s+shimmer/i.test(task.final ?? ''),
      firstTokenMs: metrics[0]?.firstTokenMs ?? null, totalMs: Math.round(performance.now() - t0),
      tokensPerSecond: speeds.length ? Math.round((speeds.reduce((a, b) => a + b, 0) / speeds.length) * 10) / 10 : null,
      modelCalls: task.metrics.modelCalls, toolCalls: task.metrics.toolCalls, repairs: task.metrics.repairs,
      detail: `status=${task.status}; final=${JSON.stringify((task.final ?? '').slice(0, 160))}; blocker=${task.blocker ? `${task.blocker.code}: ${task.blocker.reason}` : 'none'}`,
    };
    results.push(r);
    console.info(`[live] ${name}: ${JSON.stringify(r)}`);
    expect(r.pass, r.detail).toBe(true);
  }, 600_000);

  it('verifyVision exercises a real vision model with a real image', async (ctx) => {
    const name = 'LAN verifyVision';
    if (e.down) { results.push({ ...blank(name, e.url), skipped: e.down }); ctx.skip(e.down); }
    const vision = e.info!.models.filter((m) => m.capabilities.vision === true && !m.remote && (m.sizeBytes ?? Infinity) < 8e9);
    const model = vision.find((m) => m.id === 'qwen3.5:2b')?.id ?? vision.sort((a, b) => (a.sizeBytes ?? 0) - (b.sizeBytes ?? 0))[0]?.id;
    if (!model) {
      const reason = `${e.label} at ${e.url} has no local vision-capable model under 8 GB`;
      results.push({ ...blank(name, e.url), serverVersion: e.info!.version, skipped: reason });
      ctx.skip(reason);
    }
    const provider = new OllamaProvider({ id: 'lan', baseUrl: e.url, fetch: realFetch });
    const check = await provider.verifyVision(model!, { options: { num_ctx: 2048 } });
    results.push({ ...blank(name, e.url), serverVersion: e.info!.version, model: model!, pass: check.ok, firstTokenMs: check.metrics?.firstTokenMs ?? null, totalMs: check.metrics?.totalMs ?? null, tokensPerSecond: check.metrics?.tokensPerSecond ?? null, modelCalls: 1, detail: check.detail });
    console.info(`[live] ${name} (${model}): ${check.detail}`);
    expect(check.ok, check.detail).toBe(true);
  }, 300_000);

  it('benchmark: cold load, first token, tokens/s (p50/p95)', async (ctx) => {
    const name = 'LAN benchmark';
    const reason = missing();
    if (reason) { results.push({ ...blank(name, e.url), skipped: reason }); ctx.skip(reason); }
    const provider = new OllamaProvider({ id: 'lan', baseUrl: e.url, fetch: realFetch });
    const router = new ModelRouter({ getProvider: () => provider });
    const b = await router.benchmark({ providerId: 'lan', model: LAN_MODEL, options: { num_ctx: 4096 }, think: false }, { runs: 3 });
    router.dispose();
    const detail = `coldLoadMs=${b.coldLoadMs}; firstTokenMs p50/p95=${b.firstTokenMs.p50}/${b.firstTokenMs.p95}; tokens/s p50/p95=${b.tokensPerSecond.p50}/${b.tokensPerSecond.p95}; runs=${b.runs}`;
    results.push({ ...blank(name, e.url), serverVersion: e.info!.version, model: LAN_MODEL, pass: true, firstTokenMs: b.firstTokenMs.p50, totalMs: b.totalMs.p50, tokensPerSecond: b.tokensPerSecond.p50, modelCalls: b.runs, detail });
    console.info(`[live] ${name}: ${detail}`);
    expect(b.coldLoadMs).toBeGreaterThan(0);
    expect(b.tokensPerSecond.p50).toBeGreaterThan(0);
  }, 600_000);
});

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { defaultSettings, type ProviderEndpoint, type Settings } from '../settings';
import { runSmokeTest } from '../wizard';
import { createInferenceSmokeChecks, stripThinking } from './smoke';
import { json, startServer, testGateway, type TestServer } from './test-helpers';

let server: TestServer;
/** What the fake server answers to the next /api/chat or /v1/chat/completions request. */
let reply: (body: Record<string, unknown>) => { status: number; body: unknown };

beforeEach(async () => {
  reply = () => ({ status: 404, body: { error: 'not set' } });
  server = await startServer((req, res, raw) => {
    const r = reply(raw ? JSON.parse(raw) : {});
    json(res, r.status, r.body);
  });
});
afterEach(async () => {
  await server.close();
});

const provider = (over: Partial<ProviderEndpoint> = {}): ProviderEndpoint => ({
  id: 'local-ollama', kind: 'ollama', label: 'Local Ollama', baseUrl: server.url, source: 'local', approved: true, secretRef: null, addedAt: new Date(0).toISOString(), lastProbe: null, ...over,
});
function setup(patch: Partial<Settings>, secrets: Record<string, string> = {}, ensure?: (model: string) => Promise<string>) {
  const t = testGateway(patch);
  const ensured: string[] = [];
  const checks = createInferenceSmokeChecks({
    getSettings: () => t.settings, fetch: t.gateway.fetch, localProviderId: 'local-ollama', timeoutMs: 5000,
    getSecret: async (n) => secrets[n] ?? null,
    ensureLocalOllama: async (m) => { ensured.push(m); return ensure ? ensure(m) : server.url; },
  });
  return { ...t, checks, ensured, run: () => runSmokeTest(checks, { only: ['localInference', 'toolCall'] }) };
}
const role = (providerId: string, model: string) => ({ ...defaultSettings().modelRoles, coding: { providerId, model, numCtx: null } });
const ollamaChat = (message: Record<string, unknown>) => ({ status: 200, body: { model: 'qwen3:4b', message: { role: 'assistant', content: '', ...message }, eval_count: 12, eval_duration: 400_000_000, done: true } });

describe('built-in inference smoke checks', () => {
  it('without an assistant model both checks are blocked, never passed', async () => {
    const { run } = setup({});
    const report = await run();
    expect(report.results.map((r) => r.status)).toEqual(['blocked', 'blocked']);
    expect(report.results[0]!.detail).toMatch(/No model is selected/);
    expect(server.requests).toEqual([]);
  });

  it('passes on a real answer and a correct tool call from Ollama, and says what it measured', async () => {
    reply = (b) => (b.tools ? ollamaChat({ tool_calls: [{ function: { name: 'set_led_color', arguments: { color: 'green' } } }] }) : ollamaChat({ content: '<think>short</think>Ready' }));
    const { run, ensured } = setup({ providers: [provider()], modelRoles: role('local-ollama', 'qwen3:4b') });
    const report = await run();
    expect(report.results.map((r) => [r.id, r.status])).toEqual([['localInference', 'pass'], ['toolCall', 'pass']]);
    expect(report.results[0]!.detail).toMatch(/qwen3:4b on Local Ollama .* answered "Ready" in \d+\.\d s, 30 tokens\/s/);
    expect(report.results[0]!.evidence).toMatchObject({ model: 'qwen3:4b', evalCount: 12, tokensPerSecond: 30, reply: 'Ready' });
    expect(report.results[1]!.detail).toContain('set_led_color({"color":"green"})');
    expect(ensured).toEqual(['qwen3:4b', 'qwen3:4b']); // the local Ollama is made available for the model first
    const bodies = server.requests.map((r) => JSON.parse(r.body));
    expect(server.requests.map((r) => `${r.method} ${r.url}`)).toEqual(['POST /api/chat', 'POST /api/chat']);
    expect(bodies[0]).toMatchObject({ model: 'qwen3:4b', stream: false });
    expect(bodies[0].tools).toBeUndefined();
    expect(bodies[1].tools[0].function.name).toBe('set_led_color');
  });

  it('fails (not passes) when the model answers with text, the wrong tool or the wrong argument', async () => {
    const { run } = setup({ providers: [provider()], modelRoles: role('local-ollama', 'tiny:1b') });
    for (const [message, pattern] of [
      [{ content: 'I would set it to green.' }, /answered with text instead of a tool call/],
      [{ tool_calls: [{ function: { name: 'play_note', arguments: {} } }] }, /called play_note/],
      [{ tool_calls: [{ function: { name: 'set_led_color', arguments: { color: 'red' } } }] }, /\{"color":"red"\} instead of \{"color":"green"\}/],
    ] as const) {
      reply = (b) => (b.tools ? ollamaChat(message) : ollamaChat({ content: 'ready' }));
      const report = await run();
      expect(report.results.map((r) => r.status)).toEqual(['pass', 'fail']);
      expect(report.results[1]!.detail).toMatch(pattern);
      expect(report.results[1]!.remediation).toMatch(/Pick the recommended model/);
      expect(report.acceptable).toBe(false);
    }
  });

  it('keeps a reasoning model’s thoughts out of the answer and leaves the think flag to the server', async () => {
    reply = () => ollamaChat({ content: 'ready', thinking: 'The user wants one word. I will say ready.' });
    const { checks } = setup({ providers: [provider()], modelRoles: role('local-ollama', 'qwen3:4b') });
    const out = await checks.localInference({ signal: new AbortController().signal, previous: {} });
    expect(out).toMatchObject({ status: 'pass', evidence: { reply: 'ready' } });
    const body = JSON.parse(server.requests[0]!.body);
    expect('think' in body).toBe(false);
    expect(body.options.num_predict).toBeGreaterThanOrEqual(1024);
  });

  it('uses the OpenAI-compatible API with the stored key for other server types', async () => {
    reply = (b) => ({
      status: 200,
      body: { choices: [{ message: b.tools ? { content: null, tool_calls: [{ type: 'function', function: { name: 'set_led_color', arguments: '{"color":"green"}' } }] } : { content: 'ready' } }], usage: { completion_tokens: 2 } },
    });
    const p = provider({ id: 'spark-8000', kind: 'vllm', label: 'spark', source: 'manual', secretRef: 'provider:spark-8000:apiKey' });
    const { run, ensured } = setup({ providers: [p], modelRoles: role('spark-8000', 'qwen3-8b') }, { 'provider:spark-8000:apiKey': 'sk-SMOKE-1234' });
    const report = await run();
    expect(report.results.map((r) => r.status)).toEqual(['pass', 'pass']);
    expect(server.requests.map((r) => r.url)).toEqual(['/v1/chat/completions', '/v1/chat/completions']);
    expect(server.requests.every((r) => r.headers.authorization === 'Bearer sk-SMOKE-1234')).toBe(true);
    expect(ensured).toEqual([]); // only the local provider is started on demand
    expect(JSON.stringify(report)).not.toContain('sk-SMOKE-1234');
  });

  it('fails with the reason when the endpoint does not answer, or Ollama cannot be made available', async () => {
    const dead = provider({ id: 'dead-9', kind: 'ollama', label: '127.0.0.1:9', baseUrl: 'http://127.0.0.1:9', source: 'manual' });
    const a = setup({ providers: [dead], modelRoles: role('dead-9', 'qwen3:4b') });
    let report = await a.run();
    expect(report.results.map((r) => r.status)).toEqual(['fail', 'blocked']);
    expect(report.results[0]!.detail).toMatch(/127\.0\.0\.1:9.* did not answer/);
    expect(report.results[0]!.remediation).toMatch(/Settings → Network → Test/);
    expect(report.results[1]!.detail).toMatch(/Not run because "Local inference" did not pass/);

    const b = setup({ providers: [provider()], modelRoles: role('local-ollama', 'qwen3:4b') }, {}, async () => { throw Object.assign(new Error('Ollama is not installed'), { hint: 'Run Setup → Local AI.' }); });
    report = await b.run();
    expect(report.results[0]).toMatchObject({ status: 'fail', detail: expect.stringContaining('Ollama is not installed'), remediation: 'Run Setup → Local AI.' });

    const c = setup({ providers: [], modelRoles: role('gone', 'x') });
    report = await c.run();
    expect(report.results[0]).toMatchObject({ status: 'fail', detail: expect.stringContaining('"gone" that is not configured') });
  });

  it('strips reasoning preambles', () => {
    expect(stripThinking('<think>a\nb</think>\n\nready')).toBe('ready');
    expect(stripThinking('partial reasoning</think> ready')).toBe('ready');
    expect(stripThinking('ready')).toBe('ready');
  });
});

import { describe, expect, it } from 'vitest';
import { classifyHost, compareVersions, normalizeBaseUrl, permissionForUrl } from '../http';
import { fakeFetch, fakeOllama, jsonResponse, ollamaReply, streamResponse, type FakeRequest } from '../testing-http';
import { ProviderError, type FetchLike, type PullProgress } from '../types';
import { OllamaProvider } from './ollama';
import { OpenAICompatProvider, detectServer } from './openai-compat';

const offlineFetch: FetchLike = async () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } }); };

describe('host classification and permissions', () => {
  it('maps loopback / private / public hosts to none / lan / network', () => {
    expect(classifyHost('http://127.0.0.1:11434')).toBe('loopback');
    expect(classifyHost('http://localhost:8000/v1')).toBe('loopback');
    expect(classifyHost('http://[::1]:11434')).toBe('loopback');
    expect(classifyHost('http://10.89.1.246:11434')).toBe('lan');
    expect(classifyHost('http://192.168.1.20:8080')).toBe('lan');
    expect(classifyHost('http://172.20.0.5:8000')).toBe('lan');
    expect(classifyHost('http://172.32.0.5:8000')).toBe('public');
    expect(classifyHost('http://studio-box.local:11434')).toBe('lan');
    expect(classifyHost('http://[fe80::1]:11434')).toBe('lan');
    expect(classifyHost('https://api.example.com/v1')).toBe('public');
    expect(classifyHost('http://8.8.8.8:11434')).toBe('public');
    expect(permissionForUrl('http://127.0.0.1:11434')).toBeNull();
    expect(permissionForUrl('http://10.0.0.2:11434')).toBe('lan');
    expect(permissionForUrl('https://ollama.com')).toBe('network');
  });

  it('normalises base URLs and compares versions', () => {
    expect(normalizeBaseUrl('http://localhost:8000/v1/')).toBe('http://localhost:8000');
    expect(normalizeBaseUrl(' http://127.0.0.1:11434/ ')).toBe('http://127.0.0.1:11434');
    expect(() => normalizeBaseUrl('ftp://x')).toThrow();
    expect(compareVersions('0.22.1', '0.30.0')).toBe(-1);
    expect(compareVersions('0.40.19', '0.40.4')).toBe(1);
    expect(compareVersions('v0.40.20-rc0', '0.40.20')).toBe(0);
  });
});

describe('OllamaProvider', () => {
  it('probes a current server using /api/tags capabilities (no /api/show round trips)', async () => {
    const fake = fakeOllama({
      version: '0.40.19', tagsHaveCapabilities: true,
      models: [
        { name: 'qwen3.5:4b-q4_K_M', capabilities: ['completion', 'vision', 'tools', 'thinking'], contextLength: 262144, params: '4.21B' },
        { name: 'nomic-embed-text:v1.5', capabilities: ['embedding'], contextLength: 2048, params: '137M' },
      ],
    });
    const info = await new OllamaProvider({ id: 'o', baseUrl: 'http://127.0.0.1:11434/', fetch: fake.fetch }).probe();
    expect(info).toMatchObject({ kind: 'ollama', version: '0.40.19', state: 'reachable', reachable: true, compatible: true, reason: null });
    expect(info.latencyMs).toBeTypeOf('number');
    expect(info.models[0]).toMatchObject({ id: 'qwen3.5:4b-q4_K_M', params: '4.21B', contextLength: 262144, capabilities: { tools: true, vision: true, thinking: true, embedding: false, jsonSchema: true } });
    expect(info.models[1]!.capabilities).toMatchObject({ embedding: true, tools: false, jsonSchema: false });
    expect(fake.log.some((r) => r.path === '/api/show')).toBe(false);
  });

  it('falls back to /api/show on an old server and keeps capabilities it cannot learn as unknown', async () => {
    const fake = fakeOllama({ version: '0.22.1', models: [{ name: 'llama3:8b', capabilities: ['completion'], contextLength: 8192, params: '8.0B' }] });
    const info = await new OllamaProvider({ id: 'o', baseUrl: 'http://127.0.0.1:11434', fetch: fake.fetch }).probe();
    expect(info.state).toBe('reachable');
    expect(info.models[0]).toMatchObject({ id: 'llama3:8b', contextLength: 8192, capabilities: { tools: false, vision: false, jsonSchema: true } });
    expect(fake.log.filter((r) => r.path === '/api/show')).toHaveLength(1);
  });

  it('reports offline, unauthorized and incompatible as distinct states', async () => {
    const offline = await new OllamaProvider({ id: 'o', baseUrl: 'http://127.0.0.1:11434', fetch: offlineFetch }).probe();
    expect(offline).toMatchObject({ state: 'offline', reachable: false, compatible: false });
    expect(offline.reason).toContain('ECONNREFUSED');

    const unauthorized = await new OllamaProvider({ id: 'o', baseUrl: 'http://10.0.0.9:11434', fetch: fakeFetch([() => jsonResponse({ error: 'unauthorized' }, 401)]) }).probe();
    expect(unauthorized).toMatchObject({ state: 'unauthorized', reachable: true, compatible: false });

    const notOllama = await new OllamaProvider({ id: 'o', baseUrl: 'http://127.0.0.1:8080', fetch: fakeFetch([]) }).probe();
    expect(notOllama).toMatchObject({ state: 'incompatible', reachable: true, compatible: false });
    expect(notOllama.reason).toContain('not as an Ollama server');

    const tooOld = await new OllamaProvider({ id: 'o', baseUrl: 'http://127.0.0.1:11434', fetch: fakeOllama({ version: '0.3.9' }).fetch }).probe();
    expect(tooOld).toMatchObject({ state: 'incompatible', version: '0.3.9', compatible: false });
    expect(tooOld.reason).toContain('Update Ollama');
  });

  it('streams chat, accumulates tool calls across chunk boundaries and reports metrics', async () => {
    const fake = fakeOllama({
      models: [{ name: 'm', capabilities: ['completion', 'tools'] }],
      chat: [ollamaReply({ thinking: 'hmm', content: 'Let me check the preset.', toolCalls: [{ name: 'preset_get', arguments: { slot: 3 } }] })],
    });
    const tokens: string[] = [];
    const p = new OllamaProvider({ id: 'o', baseUrl: 'http://127.0.0.1:11434', fetch: fake.fetch });
    const r = await p.chat({
      model: 'm',
      messages: [{ role: 'user', content: 'hi' }, { role: 'assistant', content: '', toolCalls: [{ name: 'a_b', arguments: { x: 1 } }] }, { role: 'tool', toolName: 'a_b', content: 'ok' }],
      tools: [{ name: 'preset_get', description: 'd', parameters: { type: 'object' } }],
      format: { type: 'object' }, options: { num_ctx: 4096, temperature: 0 }, think: false, keepAliveSec: 300,
    }, { onToken: (t, ch) => tokens.push(`${ch}:${t}`) });
    expect(r.message.content).toBe('Let me check the preset.');
    expect(r.message.thinking).toBe('hmm');
    expect(r.message.toolCalls).toEqual([{ name: 'preset_get', arguments: { slot: 3 } }]);
    expect(r.metrics).toMatchObject({ promptTokens: 50, completionTokens: 30, tokensPerSecond: 20, loadMs: 100 });
    expect(r.metrics.firstTokenMs).not.toBeNull();
    expect(tokens[0]).toBe('thinking:hmm');
    const sent = fake.log.find((x) => x.path === '/api/chat')!.body;
    expect(sent).toMatchObject({ stream: true, think: false, keep_alive: 300, format: { type: 'object' }, options: { num_ctx: 4096, temperature: 0 } });
    expect(sent.tools[0]).toEqual({ type: 'function', function: { name: 'preset_get', description: 'd', parameters: { type: 'object' } } });
    // Native shapes from discovery: arguments is an object, tool results use tool_name.
    expect(sent.messages[1].tool_calls[0].function).toEqual({ name: 'a_b', arguments: { x: 1 } });
    expect(sent.messages[2]).toEqual({ role: 'tool', content: 'ok', tool_name: 'a_b' });
  });

  it('classifies errors: tools unsupported, missing model, mid-stream error', async () => {
    const fake = fakeOllama({ models: [{ name: 'llama3:8b', capabilities: ['completion'] }], chat: [[{ message: { role: 'assistant', content: 'par' }, done: false }, { error: 'llama runner process has terminated' }]] });
    const p = new OllamaProvider({ id: 'o', baseUrl: 'http://127.0.0.1:11434', fetch: fake.fetch });
    await expect(p.chat({ model: 'llama3:8b', messages: [{ role: 'user', content: 'x' }], tools: [{ name: 't', description: '', parameters: {} }] })).rejects.toMatchObject({ code: 'tools_unsupported' });
    await expect(p.chat({ model: 'nope', messages: [{ role: 'user', content: 'x' }] })).rejects.toMatchObject({ code: 'model_not_found' });
    await expect(p.chat({ model: 'llama3:8b', messages: [{ role: 'user', content: 'x' }] })).rejects.toMatchObject({ code: 'http_error' });
  });

  it('pull aggregates layer progress and turns "requires a newer Ollama" into a distinct actionable error', async () => {
    const fake = fakeOllama({
      version: '0.22.1',
      pull: {
        'ok:1b': [
          { status: 'pulling manifest' },
          { status: 'pulling aaa', digest: 'sha256:aaa', total: 1000 },
          { status: 'pulling aaa', digest: 'sha256:aaa', total: 1000, completed: 400 },
          { status: 'pulling bbb', digest: 'sha256:bbb', total: 1000, completed: 1000 },
          { status: 'pulling aaa', digest: 'sha256:aaa', total: 1000, completed: 1000 },
          { status: 'verifying sha256 digest' }, { status: 'writing manifest' }, { status: 'success' },
        ],
        'qwen3.5:4b-q4_K_M': [
          { status: 'pulling manifest' },
          { error: 'pull model manifest: 412: \nThe model you are attempting to pull requires a newer version of Ollama.\n\nPlease download the latest version at:\n\n\thttps://ollama.com/download\n' },
        ],
      },
    });
    const p = new OllamaProvider({ id: 'o', baseUrl: 'http://127.0.0.1:11434', fetch: fake.fetch });
    await p.probe();
    const seen: PullProgress[] = [];
    const done = await p.pull('ok:1b', { onProgress: (x) => seen.push(x) });
    expect(done).toEqual({ model: 'ok:1b', totalBytes: 2000 });
    expect(seen.map((x) => x.fraction)).toEqual([null, 0, 0.4, 0.7, 0.999, 0.999, 0.999, 1]);

    const err = await p.pull('qwen3.5:4b-q4_K_M').catch((e) => e);
    expect(err).toBeInstanceOf(ProviderError);
    expect(err.code).toBe('requires_newer_server');
    expect(err.message).toContain('0.22.1');
    expect(err.hint).toContain('Update Ollama');
    await expect(p.pull('missing:1b')).rejects.toMatchObject({ code: 'model_not_found' });
  });

  it('pull can be cancelled mid-stream', async () => {
    const controller = new AbortController();
    const fetch: FetchLike = async (_url, init) => {
      const body = new ReadableStream<Uint8Array>({
        start(c) {
          c.enqueue(new TextEncoder().encode('{"status":"pulling aaa","digest":"sha256:aaa","total":100,"completed":10}\n'));
          init?.signal?.addEventListener('abort', () => c.error(Object.assign(new Error('aborted'), { name: 'AbortError' })));
        },
      });
      return new Response(body, { status: 200 });
    };
    const p = new OllamaProvider({ id: 'o', baseUrl: 'http://127.0.0.1:11434', fetch });
    const pending = p.pull('big:1b', { signal: controller.signal, onProgress: () => controller.abort() });
    await expect(pending).rejects.toMatchObject({ code: 'cancelled' });
  });

  it('loads, unloads with keep_alive 0, embeds and imports a GGUF through blobs + create', async () => {
    const fake = fakeOllama({ models: [{ name: 'm', capabilities: ['completion'] }] });
    const p = new OllamaProvider({ id: 'o', baseUrl: 'http://127.0.0.1:11434', fetch: fake.fetch });
    expect((await p.load('m', { options: { num_ctx: 2048 } })).loadMs).toBeGreaterThanOrEqual(0);
    await p.unload('m');
    expect(fake.unloads).toEqual(['m']);
    expect(fake.log.filter((r) => r.path === '/api/chat').map((r) => r.body.keep_alive)).toEqual([undefined, 0]);
    expect(await p.embed('e', ['a', 'bb'])).toEqual([[1, 1, 0.5], [2, 1, 0.5]]);

    const digest = `sha256:${'ab'.repeat(32)}`;
    expect(await p.hasBlob(digest)).toBe(false);
    await p.uploadBlob(digest, 'GGUFdata');
    expect(await p.hasBlob(digest)).toBe(true);
    const statuses: string[] = [];
    await p.createFromBlobs('my-model', { 'model.gguf': digest }, { onStatus: (s) => statuses.push(s) });
    expect(fake.created[0]).toEqual({ model: 'my-model', files: { 'model.gguf': digest }, stream: true });
    expect(statuses).toEqual(['parsing GGUF', 'writing manifest', 'success']);
  });

  it('verifyToolCalling exercises the endpoint and judges the actual reply', async () => {
    const fake = fakeOllama({
      models: [{ name: 'good', capabilities: ['completion', 'tools'] }, { name: 'chatty', capabilities: ['completion', 'tools'] }, { name: 'plain', capabilities: ['completion'] }],
      chat: [ollamaReply({ toolCalls: [{ name: 'fm1_slot_status', arguments: { slot: 7 } }] }), ollamaReply({ content: 'Slot 7 is fine.' })],
    });
    const p = new OllamaProvider({ id: 'o', baseUrl: 'http://127.0.0.1:11434', fetch: fake.fetch });
    expect(await p.verifyToolCalling('good')).toMatchObject({ capability: 'tools', ok: true });
    const chatty = await p.verifyToolCalling('chatty');
    expect(chatty.ok).toBe(false);
    expect(chatty.detail).toContain('answered in text');
    const plain = await p.verifyToolCalling('plain');
    expect(plain.ok).toBe(false);
    expect(plain.detail).toContain('does not support native tool calling');
    await expect(p.verifyToolCalling('absent')).rejects.toMatchObject({ code: 'model_not_found' });
  });
});

const sseBody = (events: unknown[]) => `${events.map((e) => `data: ${typeof e === 'string' ? e : JSON.stringify(e)}\n\n`).join('')}data: [DONE]\n\n`;

function llamaServer(opts: { apiKey?: string; log?: FakeRequest[]; chat?: unknown[] } = {}): FetchLike {
  const guard = (r: FakeRequest) => (opts.apiKey && r.headers.authorization !== `Bearer ${opts.apiKey}` ? jsonResponse({ error: { message: 'Invalid API Key', type: 'authentication_error', code: 401 } }, 401, { server: 'llama.cpp' }) : undefined);
  return fakeFetch([
    (r) => (r.path === '/health' ? jsonResponse({ status: 'ok' }, 200, { server: 'llama.cpp' }) : undefined),
    (r) => (r.path === '/props' ? guard(r) ?? jsonResponse({ default_generation_settings: { n_ctx: 8192 }, total_slots: 1, build_info: 'b1234-abcdef', modalities: { vision: false }, chat_template_caps: { supports_tools: true, supports_system_role: true } }, 200, { server: 'llama.cpp' }) : undefined),
    (r) => (r.path === '/v1/models' ? guard(r) ?? jsonResponse({ object: 'list', data: [{ id: 'qwen3-4b.gguf', object: 'model', owned_by: 'llamacpp', meta: { n_ctx_train: 262144, n_params: 4022468096, size: 2497293931 } }] }) : undefined),
    (r) => (r.path === '/v1/chat/completions' ? guard(r) ?? streamResponse(sseBody(opts.chat ?? []), { status: 200, headers: { 'content-type': 'text/event-stream' } }) : undefined),
    (r) => (r.path === '/v1/embeddings' ? jsonResponse({ data: [{ index: 1, embedding: [2] }, { index: 0, embedding: [1] }] }) : undefined),
  ], opts.log);
}

describe('OpenAICompatProvider and server detection', () => {
  it('detects llama-server and reads context, tools and vision from /props', async () => {
    const p = new OpenAICompatProvider({ id: 'l', baseUrl: 'http://127.0.0.1:9931/v1', fetch: llamaServer() });
    const info = await p.probe();
    expect(info).toMatchObject({ kind: 'llama-server', state: 'reachable', compatible: true, version: 'b1234-abcdef' });
    expect(p.kind).toBe('llama-server');
    expect(info.models[0]).toMatchObject({ id: 'qwen3-4b.gguf', params: '4.02B', contextLength: 8192, capabilities: { tools: true, vision: false, thinking: null, embedding: null, jsonSchema: true } });
  });

  it('identifies a key-protected llama-server as unauthorized, and sends Bearer auth when a key is set', async () => {
    const noKey = await new OpenAICompatProvider({ id: 'l', baseUrl: 'http://127.0.0.1:9931', fetch: llamaServer({ apiKey: 's3cret' }) }).probe();
    expect(noKey).toMatchObject({ kind: 'llama-server', state: 'unauthorized', reachable: true, compatible: false });
    const log: FakeRequest[] = [];
    const withKey = await new OpenAICompatProvider({ id: 'l', baseUrl: 'http://127.0.0.1:9931', fetch: llamaServer({ apiKey: 's3cret', log }), apiKey: 's3cret' }).probe();
    expect(withKey.state).toBe('reachable');
    expect(log.every((r) => r.headers.authorization === 'Bearer s3cret')).toBe(true);
  });

  it('detects vLLM (version + empty health) and leaves unreported capabilities unknown', async () => {
    const fetch = fakeFetch([
      (r) => (r.path === '/health' ? new Response('', { status: 200 }) : undefined),
      (r) => (r.path === '/version' ? jsonResponse({ version: '0.34.0' }) : undefined),
      (r) => (r.path === '/v1/models' ? jsonResponse({ object: 'list', data: [{ id: 'Qwen/Qwen3-4B', owned_by: 'vllm', max_model_len: 40960 }] }) : undefined),
    ]);
    const info = await new OpenAICompatProvider({ id: 'v', baseUrl: 'http://localhost:8000/v1', fetch }).probe();
    expect(info).toMatchObject({ kind: 'vllm', version: '0.34.0', state: 'reachable' });
    expect(info.models[0]).toMatchObject({ id: 'Qwen/Qwen3-4B', contextLength: 40960, capabilities: { tools: null, vision: null, jsonSchema: null } });
  });

  it('detects Ollama first, a generic /v1 server last, and unknown servers as incompatible', async () => {
    expect((await detectServer('http://127.0.0.1:11434', fakeOllama({ version: '0.40.19' }).fetch)).kind).toBe('ollama');
    const generic = fakeFetch([(r) => (r.path === '/v1/models' ? jsonResponse({ object: 'list', data: [{ id: 'x', owned_by: 'someone' }] }) : undefined)]);
    expect((await detectServer('http://127.0.0.1:1234', generic)).kind).toBe('openai-compat');
    const unknown = await new OpenAICompatProvider({ id: 'u', baseUrl: 'http://127.0.0.1:1234', fetch: fakeFetch([]) }).probe();
    expect(unknown).toMatchObject({ state: 'incompatible', reachable: true, compatible: false });
    const offline = await new OpenAICompatProvider({ id: 'u', baseUrl: 'http://127.0.0.1:1234', fetch: offlineFetch }).probe();
    expect(offline).toMatchObject({ state: 'offline', reachable: false });
  });

  it('streams chat over SSE: content, reasoning, tool-call argument deltas, usage and timings', async () => {
    const log: FakeRequest[] = [];
    const chat = [
      { choices: [{ delta: { role: 'assistant', reasoning_content: 'think' } }] },
      { choices: [{ delta: { content: 'Check' } }] },
      { choices: [{ delta: { content: 'ing.' } }] },
      { choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_1', function: { name: 'preset_get', arguments: '{"sl' } }] } }] },
      { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: 'ot":3}' } }] } }] },
      { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
      { choices: [], usage: { prompt_tokens: 80, completion_tokens: 24 }, timings: { predicted_per_second: 41.26 } },
    ];
    const p = new OpenAICompatProvider({ id: 'l', baseUrl: 'http://127.0.0.1:9931', fetch: llamaServer({ log, chat }) });
    const tokens: string[] = [];
    const r = await p.chat({
      model: 'qwen3-4b.gguf',
      messages: [
        { role: 'user', content: 'look', images: ['iVBORw0KGgo='] },
        { role: 'assistant', content: '', toolCalls: [{ id: 'call_0', name: 'a_b', arguments: { x: 1 } }] },
        { role: 'tool', toolName: 'a_b', toolCallId: 'call_0', content: 'ok' },
      ],
      tools: [{ name: 'preset_get', description: 'd', parameters: { type: 'object' } }],
      format: { type: 'object' }, options: { temperature: 0, num_predict: 64, num_ctx: 4096 },
    }, { onToken: (t, ch) => tokens.push(`${ch}:${t}`) });
    expect(r.message).toMatchObject({ content: 'Checking.', thinking: 'think', toolCalls: [{ id: 'call_1', name: 'preset_get', arguments: { slot: 3 } }] });
    expect(r.doneReason).toBe('tool_calls');
    expect(r.metrics).toMatchObject({ promptTokens: 80, completionTokens: 24, tokensPerSecond: 41.3 });
    expect(tokens).toEqual(['thinking:think', 'content:Check', 'content:ing.']);
    const sent = log.find((x) => x.path === '/v1/chat/completions')!.body;
    expect(sent.response_format).toEqual({ type: 'json_schema', json_schema: { name: 'reply', strict: true, schema: { type: 'object' } } });
    expect(sent).toMatchObject({ stream: true, temperature: 0, max_tokens: 64 });
    expect(sent.tool_choice).toBeUndefined(); // not supported by Ollama's /v1
    expect(sent.num_ctx).toBeUndefined();
    expect(sent.messages[0].content[1].image_url.url).toBe('data:image/png;base64,iVBORw0KGgo=');
    expect(sent.messages[1].tool_calls[0]).toEqual({ id: 'call_0', type: 'function', function: { name: 'a_b', arguments: '{"x":1}' } });
    expect(sent.messages[2]).toEqual({ role: 'tool', tool_call_id: 'call_0', content: 'ok' });
  });

  it('keeps malformed tool-call arguments as data instead of throwing', async () => {
    const chat = [{ choices: [{ delta: { tool_calls: [{ index: 0, id: 'c', function: { name: 'preset_get', arguments: '{"slot": 3' } }] } }] }];
    const r = await new OpenAICompatProvider({ id: 'l', baseUrl: 'http://127.0.0.1:9931', fetch: llamaServer({ chat }) }).chat({ model: 'm', messages: [{ role: 'user', content: 'x' }] });
    expect(r.message.toolCalls![0]).toMatchObject({ name: 'preset_get', arguments: {}, argumentsError: 'arguments were not a JSON object', argumentsRaw: '{"slot": 3' });
  });

  it('orders embeddings by index and reports load/unload as unsupported', async () => {
    const p = new OpenAICompatProvider({ id: 'l', baseUrl: 'http://127.0.0.1:9931', fetch: llamaServer() });
    expect(await p.embed('e', ['a', 'b'])).toEqual([[1], [2]]);
    await expect(p.unload()).rejects.toMatchObject({ code: 'unsupported' });
    await expect(p.load()).rejects.toMatchObject({ code: 'unsupported' });
  });

  // The exact vLLM error text is UNKNOWN in discovery (not tested against a real server); this pins the classifier only.
  it('maps a vLLM-style tool-choice refusal to tools_unsupported in verifyToolCalling', async () => {
    const fetch = fakeFetch([(r) => (r.path === '/v1/chat/completions' ? jsonResponse({ error: { message: '"auto" tool choice requires --enable-auto-tool-choice and --tool-call-parser to be set', type: 'BadRequestError', code: 400 } }, 400) : undefined)]);
    const check = await new OpenAICompatProvider({ id: 'v', baseUrl: 'http://localhost:8000', fetch }).verifyToolCalling('Qwen/Qwen3-4B');
    expect(check.ok).toBe(false);
    expect(check.detail).toContain('cannot do native tool calling');
  });
});

/**
 * OpenAI-compatible adapter for llama.cpp `llama-server`, vLLM and generic /v1 servers.
 * Server-type detection and capability sources follow docs/discovery/models-and-providers.md §4.
 * Nothing is assumed identical between servers: what a server does not report stays `null` (unknown).
 */
import { call, errorText, normalizeBaseUrl, sse, tryParseJson } from '../http';
import {
  ProviderError,
  type CapabilityCheck, type ChatMessage, type ChatMetrics, type ChatOptions, type ChatRequest, type ChatResult,
  type FetchLike, type LoadedModel, type ModelInfo, type ModelOptions, type Provider, type ProviderInfo, type ProviderKind,
  type ToolCall,
} from '../types';
import { TOOL_PROBE, VISION_PROBE, judgeToolProbe, judgeVisionProbe } from './probes';

/** What `detectServer` found behind a base URL. */
export interface DetectResult {
  /** null = the host answered but no known API was recognised. */
  kind: ProviderKind | null;
  version: string | null;
  /** /api/version answered at all (any status). When false nothing else was tried. */
  reachable: boolean;
  /** /props or /v1/models answered 401/403. */
  unauthorized: boolean;
  /** llama-server answering 503 "Loading model". */
  loading: boolean;
  /** Why detection failed (network error or unrecognised API), else null. */
  reason: string | null;
  /** Round-trip of the first request in ms. */
  latencyMs: number | null;
  /** Raw /props (llama-server) and /v1/models payloads when they were readable. */
  props: Record<string, any> | null;
  models: Array<Record<string, any>> | null;
}

/** Options of `detectServer`. */
export interface DetectOptions {
  /** Sent as `Authorization: Bearer …` only when set. */
  apiKey?: string;
  signal?: AbortSignal;
  /** Per-request timeout in ms (default 4000). */
  timeoutMs?: number;
  /** Clock in ms (tests); default performance.now. */
  now?: () => number;
}

/**
 * Identify the server behind a base URL. Order (discovery §4): Ollama (/api/version + "Ollama is running"),
 * llama-server (Server header, /props, /health {"status":"ok"}), vLLM (/version + empty /health), then
 * generic OpenAI-compatible (/v1/models list). The Authorization header is sent only when a key is configured.
 */
export async function detectServer(baseUrlRaw: string, fetchFn: FetchLike, opts: DetectOptions = {}): Promise<DetectResult> {
  const baseUrl = normalizeBaseUrl(baseUrlRaw);
  const now = opts.now ?? (() => performance.now());
  const timeoutMs = opts.timeoutMs ?? 4000;
  const headers: Record<string, string> = opts.apiKey ? { authorization: `Bearer ${opts.apiKey}` } : {};
  const out: DetectResult = { kind: null, version: null, reachable: false, unauthorized: false, loading: false, reason: null, latencyMs: null, props: null, models: null };
  const get = (path: string) => call(fetchFn, baseUrl + path, { method: 'GET', headers }, { signal: opts.signal, timeoutMs });
  const body = async (res: Response): Promise<{ text: string; json: any }> => {
    const text = await res.text().catch(() => '');
    return { text, json: tryParseJson(text) };
  };
  let sawLlamaHeader = false;
  const note = (res: Response) => { if (/llama\.cpp/i.test(res.headers.get('server') ?? '')) sawLlamaHeader = true; };

  const soft = async (path: string): Promise<{ res: Response; text: string; json: any } | null> => {
    try {
      const res = await get(path);
      note(res);
      return { res, ...(await body(res)) };
    } catch (err) {
      if (err instanceof ProviderError && err.code === 'cancelled') throw err;
      return null;
    }
  };

  // 1. Ollama
  const t0 = now();
  let first: Response;
  try {
    first = await get('/api/version');
  } catch (err) {
    if (err instanceof ProviderError && err.code === 'cancelled') throw err;
    out.reason = err instanceof Error ? err.message : String(err);
    return out; // offline: do not burn more timeouts on the other paths
  }
  out.latencyMs = Math.round(now() - t0);
  out.reachable = true;
  note(first);
  const v = await body(first);
  if (first.ok && v.json && typeof v.json.version === 'string') {
    const root = await soft('/');
    if (root && /Ollama is running/i.test(root.text)) {
      out.kind = 'ollama';
      out.version = v.json.version;
    }
  }

  if (out.kind === null) {
    // 2. llama-server
    const health = await soft('/health');
    const healthOkJson = !!health && health.res.status === 200 && health.json?.status === 'ok';
    const healthLoading = !!health && health.res.status === 503 && /loading/i.test(health.json?.error?.message ?? '');
    if (sawLlamaHeader || healthOkJson || healthLoading) {
      out.kind = 'llama-server';
      out.loading = healthLoading;
    }
    const vllmHealth = !!health && health.res.status === 200 && health.text.trim() === '';
    if (out.kind === 'llama-server' || !vllmHealth) {
      const props = await soft('/props');
      if (props?.res.ok && props.json && props.json.default_generation_settings && props.json.build_info !== undefined) {
        out.kind = 'llama-server';
        out.props = props.json;
        out.version = typeof props.json.build_info === 'string' ? props.json.build_info : null;
      } else if (props && (props.res.status === 401 || props.res.status === 403) && out.kind === 'llama-server') {
        out.unauthorized = true;
      }
    }

    // 3. vLLM
    if (out.kind === null && vllmHealth) {
      const version = await soft('/version');
      if (version?.res.ok && version.json && typeof version.json.version === 'string') {
        out.kind = 'vllm';
        out.version = version.json.version;
      }
    }
  }

  // 4. /v1/models (model list for every OpenAI-compatible server; also the generic fallback verdict)
  const models = await soft('/v1/models');
  if (models) {
    if (models.res.status === 401 || models.res.status === 403) {
      out.unauthorized = true;
    } else if (models.res.ok && models.json && Array.isArray(models.json.data)) {
      out.models = models.json.data;
      if (out.kind === null) {
        const owners = new Set<string>(models.json.data.map((m: any) => String(m?.owned_by ?? '')));
        // owned_by is a hint, not proof (Ollama's is the model owner's username and only defaults to "library").
        out.kind = owners.has('llamacpp') ? 'llama-server' : owners.has('vllm') ? 'vllm' : 'openai-compat';
      }
    }
  }
  if (out.kind === null && !out.unauthorized) {
    out.reason = `${baseUrl} is reachable but did not answer as Ollama, llama-server, vLLM or an OpenAI-compatible /v1 API.`;
  }
  return out;
}

/** Construction options of OpenAICompatProvider. */
export interface OpenAICompatProviderOptions {
  /** Provider id used in role slots and error messages. */
  id: string;
  baseUrl: string;
  /** Policy-enforcing HTTP gateway; the provider never calls global fetch. */
  fetch: FetchLike;
  /** Bearer key for servers started with --api-key. */
  apiKey?: string;
  /** Clock in ms (tests). */
  now?: () => number;
}

/**
 * Provider for llama-server, vLLM and generic /v1 servers. Chat streams over SSE from /v1/chat/completions;
 * `num_ctx` / `num_gpu` cannot be set per request (server launch options), `load` / `unload` throw
 * ProviderError `unsupported`, and capabilities the server does not report stay null until a live probe.
 */
export class OpenAICompatProvider implements Provider {
  readonly id: string;
  readonly baseUrl: string;
  private readonly fetchFn: FetchLike;
  private readonly apiKey?: string;
  private readonly now: () => number;
  private detected: ProviderKind = 'openai-compat';

  constructor(opts: OpenAICompatProviderOptions) {
    this.id = opts.id;
    this.baseUrl = normalizeBaseUrl(opts.baseUrl);
    this.fetchFn = opts.fetch;
    this.apiKey = opts.apiKey;
    this.now = opts.now ?? (() => performance.now());
  }

  /** "openai-compat" until a probe identifies the concrete server type. */
  get kind(): ProviderKind {
    return this.detected;
  }

  private headers(json = true): Record<string, string> {
    const h: Record<string, string> = {};
    if (json) h['content-type'] = 'application/json';
    if (this.apiKey) h.authorization = `Bearer ${this.apiKey}`;
    return h;
  }

  private classify(status: number, message: string, model?: string): ProviderError {
    const where = `${this.detected} server at ${this.baseUrl}`;
    if (status === 401 || status === 403) return new ProviderError('unauthorized', `The ${where} rejected the API key (HTTP ${status}).`, { status, hint: 'Set a valid API key for this provider.' });
    if (/tool/i.test(message) && /auto.tool.choice|tool-call-parser|not support|unsupported|jinja|template/i.test(message)) {
      return new ProviderError('tools_unsupported', `The ${where} cannot do native tool calling for "${model ?? '?'}": ${message}`, {
        status, hint: 'Use the structured-output strategy, or restart the server with tool calling enabled (vLLM: --enable-auto-tool-choice --tool-call-parser <name>; llama-server: Jinja templates).',
      });
    }
    if (status === 404) return new ProviderError('model_not_found', `The ${where} has no model "${model ?? '?'}" (or the endpoint does not exist): ${message}`, { status, hint: 'Check the model id against agent.listModels.' });
    if (status === 400 || status === 422) return new ProviderError('bad_request', `The ${where} rejected the request: ${message}`, { status });
    if (status === 503) return new ProviderError('http_error', `The ${where} is not ready: ${message}`, { status, hint: 'The server is still loading its model; retry shortly.' });
    return new ProviderError('http_error', `The ${where} failed (HTTP ${status}): ${message}`, { status });
  }

  async probe(opts: { signal?: AbortSignal; timeoutMs?: number } = {}): Promise<ProviderInfo> {
    const d = await detectServer(this.baseUrl, this.fetchFn, { apiKey: this.apiKey, signal: opts.signal, timeoutMs: opts.timeoutMs, now: this.now });
    const info: ProviderInfo = {
      kind: d.kind ?? 'openai-compat', baseUrl: this.baseUrl, version: d.version, state: 'offline', reachable: d.reachable,
      compatible: false, reason: d.reason, models: [], latencyMs: d.latencyMs,
    };
    if (!d.reachable) return info;
    if (d.kind) this.detected = d.kind;
    if (d.unauthorized) {
      info.state = 'unauthorized';
      info.reason = `The ${info.kind} server at ${this.baseUrl} requires an API key${this.apiKey ? ' and rejected the configured one' : ''} (HTTP 401). Set a valid key for this provider.`;
      return info;
    }
    if (d.kind === null) {
      info.state = 'incompatible';
      return info;
    }
    info.compatible = true;
    info.state = 'reachable';
    if (d.loading) info.reason = 'llama-server is still loading its model; the model list is not available yet.';
    info.models = (d.models ?? []).map((m) => modelInfoFrom(d.kind!, m, d.props));
    return info;
  }

  async chat(req: ChatRequest, opts: ChatOptions = {}): Promise<ChatResult> {
    const body: Record<string, unknown> = {
      model: req.model,
      messages: req.messages.map(toOpenAIMessage),
      stream: true,
      stream_options: { include_usage: true },
    };
    if (req.tools?.length) body.tools = req.tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } }));
    if (req.format === 'json') body.response_format = { type: 'json_object' };
    else if (req.format) body.response_format = { type: 'json_schema', json_schema: { name: 'reply', strict: true, schema: req.format } };
    // The OpenAI API cannot set context size or GPU layers (num_ctx / num_gpu are server launch options).
    if (req.options?.temperature !== undefined) body.temperature = req.options.temperature;
    if (req.options?.num_predict !== undefined) body.max_tokens = req.options.num_predict;
    if (req.options?.seed !== undefined) body.seed = req.options.seed;
    if (req.options?.top_p !== undefined) body.top_p = req.options.top_p;

    const t0 = this.now();
    const res = await call(this.fetchFn, `${this.baseUrl}/v1/chat/completions`, { method: 'POST', headers: this.headers(), body: JSON.stringify(body) }, { signal: opts.signal });
    if (!res.ok) throw this.classify(res.status, await errorText(res), req.model);

    let content = '';
    let thinking = '';
    let firstTokenMs: number | null = null;
    let finishReason: string | null = null;
    let usage: { prompt_tokens?: number; completion_tokens?: number } | null = null;
    let timings: { predicted_per_second?: number } | null = null;
    const partial = new Map<number, { id?: string; name: string; args: string }>();
    const mark = () => { if (firstTokenMs === null) firstTokenMs = Math.round(this.now() - t0); };

    const consume = (obj: any, streaming: boolean) => {
      if (obj?.error) {
        const message = typeof obj.error === 'string' ? obj.error : String(obj.error?.message ?? JSON.stringify(obj.error));
        throw this.classify(typeof obj.error?.code === 'number' ? obj.error.code : 500, message, req.model);
      }
      if (obj?.usage) usage = obj.usage;
      if (obj?.timings) timings = obj.timings;
      const choice = obj?.choices?.[0];
      if (!choice) return;
      if (typeof choice.finish_reason === 'string') finishReason = choice.finish_reason;
      const delta = streaming ? choice.delta : choice.message;
      if (!delta) return;
      const reasoning = typeof delta.reasoning_content === 'string' ? delta.reasoning_content : typeof delta.reasoning === 'string' ? delta.reasoning : '';
      if (reasoning) { mark(); thinking += reasoning; opts.onToken?.(reasoning, 'thinking'); }
      if (typeof delta.content === 'string' && delta.content) { mark(); content += delta.content; opts.onToken?.(delta.content, 'content'); }
      if (Array.isArray(delta.tool_calls)) {
        delta.tool_calls.forEach((tc: any, i: number) => {
          mark();
          const index = typeof tc.index === 'number' ? tc.index : i;
          const slot = partial.get(index) ?? { name: '', args: '' };
          if (typeof tc.id === 'string' && tc.id) slot.id = tc.id;
          if (typeof tc.function?.name === 'string') slot.name += tc.function.name;
          const a = tc.function?.arguments;
          if (typeof a === 'string') slot.args += a;
          else if (a && typeof a === 'object') slot.args += JSON.stringify(a);
          partial.set(index, slot);
        });
      }
    };

    if ((res.headers.get('content-type') ?? '').includes('text/event-stream')) {
      for await (const payload of sse(res, opts.signal)) {
        const obj = tryParseJson(payload);
        if (obj) consume(obj, true);
      }
    } else {
      const obj = tryParseJson(await res.text());
      if (!obj) throw new ProviderError('bad_response', `The ${this.detected} server at ${this.baseUrl} returned a non-JSON chat response.`);
      consume(obj, false);
      mark();
    }

    const totalMs = Math.round(this.now() - t0);
    const u = usage as { prompt_tokens?: number; completion_tokens?: number } | null;
    const tm = timings as { predicted_per_second?: number } | null;
    const completionTokens = typeof u?.completion_tokens === 'number' ? u.completion_tokens : null;
    let tokensPerSecond: number | null = null;
    if (typeof tm?.predicted_per_second === 'number') tokensPerSecond = Math.round(tm.predicted_per_second * 10) / 10;
    else if (completionTokens !== null && firstTokenMs !== null && totalMs > firstTokenMs) tokensPerSecond = Math.round((completionTokens / ((totalMs - firstTokenMs) / 1000)) * 10) / 10;
    const metrics: ChatMetrics = {
      firstTokenMs, totalMs, loadMs: null,
      promptTokens: typeof u?.prompt_tokens === 'number' ? u.prompt_tokens : null,
      completionTokens, tokensPerSecond,
    };
    const message: ChatMessage = { role: 'assistant', content };
    if (thinking) message.thinking = thinking;
    const toolCalls: ToolCall[] = [...partial.entries()].sort((a, b) => a[0] - b[0]).map(([, p]) => {
      const tc: ToolCall = { name: p.name, arguments: {} };
      if (p.id) tc.id = p.id;
      const parsed = p.args.trim() === '' ? {} : tryParseJson(p.args);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) tc.arguments = parsed as Record<string, unknown>;
      else { tc.argumentsError = 'arguments were not a JSON object'; tc.argumentsRaw = p.args.slice(0, 2000); }
      return tc;
    });
    if (toolCalls.length) message.toolCalls = toolCalls;
    return { message, doneReason: finishReason, metrics };
  }

  async embed(model: string, input: string[], opts: { signal?: AbortSignal } = {}): Promise<number[][]> {
    if (!input.length) return [];
    const res = await call(this.fetchFn, `${this.baseUrl}/v1/embeddings`, { method: 'POST', headers: this.headers(), body: JSON.stringify({ model, input }) }, { signal: opts.signal });
    if (!res.ok) throw this.classify(res.status, await errorText(res), model);
    const body = tryParseJson(await res.text()) as { data?: Array<{ index?: number; embedding?: number[] }> } | undefined;
    if (!body || !Array.isArray(body.data) || body.data.length !== input.length) {
      throw new ProviderError('bad_response', `/v1/embeddings returned ${Array.isArray(body?.data) ? body.data.length : 'no'} vectors for ${input.length} inputs.`);
    }
    return [...body.data].sort((a, b) => (a.index ?? 0) - (b.index ?? 0)).map((d) => d.embedding ?? []);
  }

  async load(): Promise<{ loadMs: number }> {
    throw new ProviderError('unsupported', `The ${this.detected} server at ${this.baseUrl} loads its model at launch; there is no load API.`, { hint: 'Cold-load time cannot be measured for this provider.' });
  }

  async unload(): Promise<void> {
    throw new ProviderError('unsupported', `The ${this.detected} server at ${this.baseUrl} keeps its model loaded; there is no unload API.`, { hint: 'Stop the server process to free its memory.' });
  }

  /** llama-server and vLLM hold their models in memory for the life of the process. */
  async loaded(opts: { signal?: AbortSignal } = {}): Promise<LoadedModel[]> {
    const info = await this.probe({ signal: opts.signal });
    if (info.state !== 'reachable') throw new ProviderError(info.state === 'unauthorized' ? 'unauthorized' : info.state === 'offline' ? 'offline' : 'incompatible', info.reason ?? `Provider ${this.id} is ${info.state}.`);
    return info.models.map((m) => ({ model: m.id, sizeBytes: m.sizeBytes ?? null, sizeVramBytes: null, contextLength: m.contextLength, expiresAt: null }));
  }

  async verifyToolCalling(model: string, opts: { signal?: AbortSignal; options?: ModelOptions } = {}): Promise<CapabilityCheck> {
    try {
      const r = await this.chat({ model, messages: TOOL_PROBE.messages, tools: [TOOL_PROBE.tool], options: { temperature: 0, num_predict: 256, ...opts.options } }, { signal: opts.signal });
      return judgeToolProbe(model, r);
    } catch (err) {
      if (err instanceof ProviderError && (err.code === 'tools_unsupported' || err.code === 'bad_request')) {
        return { capability: 'tools', model, ok: false, detail: err.message, metrics: null };
      }
      throw err;
    }
  }

  async verifyVision(model: string, opts: { signal?: AbortSignal; options?: ModelOptions } = {}): Promise<CapabilityCheck> {
    try {
      const r = await this.chat({ model, messages: VISION_PROBE.messages, options: { temperature: 0, num_predict: 256, ...opts.options } }, { signal: opts.signal });
      return judgeVisionProbe(model, r);
    } catch (err) {
      if (err instanceof ProviderError && (err.code === 'bad_request' || (err.code === 'http_error' && err.status !== 503))) {
        return { capability: 'vision', model, ok: false, detail: err.message, metrics: null };
      }
      throw err;
    }
  }
}

function formatParams(n: unknown): string | null {
  if (typeof n !== 'number' || !Number.isFinite(n) || n <= 0) return null;
  if (n >= 1e9) return `${(n / 1e9).toFixed(2).replace(/\.?0+$/, '')}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1).replace(/\.0$/, '')}M`;
  return String(n);
}

function modelInfoFrom(kind: ProviderKind, m: Record<string, any>, props: Record<string, any> | null): ModelInfo {
  const id = String(m.id ?? '');
  if (kind === 'llama-server') {
    const caps = (props?.chat_template_caps ?? {}) as Record<string, unknown>;
    const tools = typeof caps.supports_tools === 'boolean' ? caps.supports_tools : typeof caps.supports_tool_calls === 'boolean' ? caps.supports_tool_calls : null;
    const inputs: unknown = m.architecture?.input_modalities;
    const vision = typeof props?.modalities?.vision === 'boolean' ? props.modalities.vision : Array.isArray(inputs) ? inputs.includes('image') : null;
    const nCtx = props?.default_generation_settings?.n_ctx;
    return {
      id,
      params: formatParams(m.meta?.n_params),
      contextLength: typeof nCtx === 'number' && nCtx > 0 ? nCtx : typeof m.meta?.n_ctx_train === 'number' ? m.meta.n_ctx_train : null,
      capabilities: { tools, vision, thinking: null, embedding: null, jsonSchema: true },
      sizeBytes: typeof m.meta?.size === 'number' ? m.meta.size : null,
    };
  }
  if (kind === 'vllm') {
    // vLLM reports no capabilities over HTTP: tools and vision must be established with a live probe.
    return {
      id, params: null, contextLength: typeof m.max_model_len === 'number' ? m.max_model_len : null,
      capabilities: { tools: null, vision: null, thinking: null, embedding: null, jsonSchema: null },
    };
  }
  return { id, params: null, contextLength: null, capabilities: { tools: null, vision: null, thinking: null, embedding: null, jsonSchema: null } };
}

function mimeOf(base64: string): string {
  if (base64.startsWith('/9j/')) return 'image/jpeg';
  if (base64.startsWith('R0lG')) return 'image/gif';
  if (base64.startsWith('UklG')) return 'image/webp';
  return 'image/png';
}

function toOpenAIMessage(m: ChatMessage, index: number): Record<string, unknown> {
  if (m.role === 'tool') {
    return { role: 'tool', tool_call_id: m.toolCallId ?? `call_${index}`, content: m.content };
  }
  if (m.role === 'assistant' && m.toolCalls?.length) {
    return {
      role: 'assistant',
      content: m.content || null,
      tool_calls: m.toolCalls.map((tc, i) => ({ id: tc.id ?? `call_${index}_${i}`, type: 'function', function: { name: tc.name, arguments: JSON.stringify(tc.arguments ?? {}) } })),
    };
  }
  if (m.images?.length) {
    return {
      role: m.role,
      content: [
        { type: 'text', text: m.content },
        ...m.images.map((img) => ({ type: 'image_url', image_url: { url: img.startsWith('data:') ? img : `data:${mimeOf(img)};base64,${img}` } })),
      ],
    };
  }
  return { role: m.role, content: m.content };
}

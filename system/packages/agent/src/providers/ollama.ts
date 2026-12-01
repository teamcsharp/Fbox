/**
 * Ollama adapter (native API). Shapes follow docs/discovery/models-and-providers.md §3:
 * /api/version, /api/tags, /api/show (capabilities), /api/ps, /api/chat (tools + `format` schema),
 * /api/embed, /api/pull (NDJSON progress, server-side resume), /api/blobs + /api/create (GGUF import),
 * load/unload through /api/chat with empty messages and keep_alive.
 */
import { call, compareVersions, errorText, mapLimit, ndjson, normalizeBaseUrl, tryParseJson } from '../http';
import {
  ProviderError,
  type CapabilityCheck, type ChatMessage, type ChatMetrics, type ChatOptions, type ChatRequest, type ChatResult,
  type FetchLike, type LoadedModel, type ModelCapabilities, type ModelInfo, type ModelOptions, type Provider,
  type ProviderInfo, type PullProgress, type ToolCall,
} from '../types';
import { TOOL_PROBE, VISION_PROBE, judgeToolProbe, judgeVisionProbe } from './probes';

/**
 * Oldest Ollama this harness drives. JSON-schema `format` (structured outputs) is the newest API feature the
 * fallback strategy depends on; it appeared in the 0.5 line (from release history, not re-verified in discovery).
 * Verified live against 0.22.1 and 0.35.1.
 */
export const MIN_OLLAMA_VERSION = '0.5.0';

const NEWER_SERVER_RE = /requires a newer version of ollama|newer version of ollama|manifest: 412/i;

/** Construction options of OllamaProvider. */
export interface OllamaProviderOptions {
  /** Provider id used in role slots and error messages. */
  id: string;
  baseUrl: string;
  /** Policy-enforcing HTTP gateway; the provider never calls global fetch. */
  fetch: FetchLike;
  /** Only for hosted/proxied Ollama; the local API has no authentication. */
  apiKey?: string;
  /** Clock in ms (tests). */
  now?: () => number;
}

/**
 * Provider for the native Ollama API. Probing rejects servers older than MIN_OLLAMA_VERSION as
 * `incompatible`; capabilities come from /api/show. Also supports pulling models with progress, GGUF import,
 * and load / unload with measured load time. Errors are mapped to ProviderError codes (e.g.
 * `requires_newer_server`, `tools_unsupported`, `model_not_found`, `digest_mismatch`).
 */
export class OllamaProvider implements Provider {
  readonly kind = 'ollama' as const;
  readonly id: string;
  readonly baseUrl: string;
  private readonly fetchFn: FetchLike;
  private readonly apiKey?: string;
  private readonly now: () => number;
  private version: string | null = null;

  constructor(opts: OllamaProviderOptions) {
    this.id = opts.id;
    this.baseUrl = normalizeBaseUrl(opts.baseUrl);
    this.fetchFn = opts.fetch;
    this.apiKey = opts.apiKey;
    this.now = opts.now ?? (() => performance.now());
  }

  private headers(json = true): Record<string, string> {
    const h: Record<string, string> = {};
    if (json) h['content-type'] = 'application/json';
    if (this.apiKey) h.authorization = `Bearer ${this.apiKey}`;
    return h;
  }

  private get(path: string, opts: { signal?: AbortSignal; timeoutMs?: number } = {}): Promise<Response> {
    return call(this.fetchFn, this.baseUrl + path, { method: 'GET', headers: this.headers(false) }, opts);
  }

  private post(path: string, body: unknown, opts: { signal?: AbortSignal; timeoutMs?: number } = {}): Promise<Response> {
    return call(this.fetchFn, this.baseUrl + path, { method: 'POST', headers: this.headers(), body: JSON.stringify(body) }, opts);
  }

  /** Map an Ollama error (HTTP status + message) to a stable, actionable ProviderError. */
  private classify(status: number, message: string, model?: string): ProviderError {
    const where = `Ollama${this.version ? ` ${this.version}` : ''} at ${this.baseUrl}`;
    if (NEWER_SERVER_RE.test(message) || status === 412) {
      return new ProviderError('requires_newer_server', `${model ? `Model "${model}"` : 'This model'} requires a newer Ollama than ${where}.`, {
        status, hint: 'Update Ollama on that host (https://ollama.com/download), or choose a model that this version supports.',
      });
    }
    if (status === 401 || status === 403) return new ProviderError('unauthorized', `${where} rejected the credentials (HTTP ${status}).`, { status, hint: 'Set a valid API key for this provider.' });
    if (/does not support tools/i.test(message)) return new ProviderError('tools_unsupported', `Model "${model}" does not support native tool calling on ${where}.`, { status, hint: 'Use the structured-output strategy for this model, or pick a model with the "tools" capability.' });
    if (status === 404 || /not found|file does not exist/i.test(message)) {
      return new ProviderError('model_not_found', `Model "${model ?? '?'}" is not available on ${where}: ${message}`, { status, hint: 'Pull the model first (agent.pullModel) or check the model name.' });
    }
    if (/digest mismatch/i.test(message)) return new ProviderError('digest_mismatch', message, { status, hint: 'The download was corrupted; pull the model again.' });
    if (status === 400) return new ProviderError('bad_request', `${where} rejected the request: ${message}`, { status });
    return new ProviderError('http_error', `${where} failed (HTTP ${status}): ${message}`, { status });
  }

  private async ensureOk(res: Response, model?: string): Promise<Response> {
    if (res.ok) return res;
    throw this.classify(res.status, await errorText(res), model);
  }

  async probe(opts: { signal?: AbortSignal; timeoutMs?: number } = {}): Promise<ProviderInfo> {
    const timeoutMs = opts.timeoutMs ?? 4000;
    const info: ProviderInfo = { kind: 'ollama', baseUrl: this.baseUrl, version: null, state: 'offline', reachable: false, compatible: false, reason: null, models: [], latencyMs: null };
    const t0 = this.now();
    let res: Response;
    try {
      res = await this.get('/api/version', { signal: opts.signal, timeoutMs });
    } catch (err) {
      if (err instanceof ProviderError && err.code === 'cancelled') throw err;
      info.reason = err instanceof Error ? err.message : String(err);
      return info;
    }
    info.latencyMs = Math.round(this.now() - t0);
    info.reachable = true;
    if (res.status === 401 || res.status === 403) {
      info.state = 'unauthorized';
      info.reason = `The server at ${this.baseUrl} requires credentials (HTTP ${res.status}). Set an API key for this provider.`;
      return info;
    }
    const body = res.ok ? (tryParseJson(await res.text()) as { version?: unknown } | undefined) : undefined;
    if (!body || typeof body.version !== 'string') {
      info.state = 'incompatible';
      info.reason = `${this.baseUrl} answered HTTP ${res.status} on /api/version but not as an Ollama server. Check the address, or add it as an OpenAI-compatible provider.`;
      return info;
    }
    info.version = body.version;
    this.version = body.version;
    if (compareVersions(body.version, MIN_OLLAMA_VERSION) < 0) {
      info.state = 'incompatible';
      info.reason = `Ollama ${body.version} is older than the minimum supported ${MIN_OLLAMA_VERSION} (no JSON-schema structured output). Update Ollama on that host.`;
      return info;
    }
    try {
      info.models = await this.listModels({ signal: opts.signal, timeoutMs: Math.max(timeoutMs, 8000) });
    } catch (err) {
      if (err instanceof ProviderError && err.code === 'cancelled') throw err;
      info.state = err instanceof ProviderError && err.code === 'unauthorized' ? 'unauthorized' : 'incompatible';
      info.reason = `Ollama ${body.version} answered /api/version but listing models failed: ${err instanceof Error ? err.message : String(err)}`;
      return info;
    }
    info.state = 'reachable';
    info.compatible = true;
    return info;
  }

  /** Model list with capabilities. Uses /api/tags fields when present, otherwise one /api/show per model. */
  async listModels(opts: { signal?: AbortSignal; timeoutMs?: number } = {}): Promise<ModelInfo[]> {
    const res = await this.ensureOk(await this.get('/api/tags', opts));
    const body = tryParseJson(await res.text()) as { models?: unknown } | undefined;
    if (!body || !Array.isArray(body.models)) throw new ProviderError('bad_response', '/api/tags did not return a model list.');
    const version = this.version;
    return mapLimit(body.models as Array<Record<string, any>>, 4, async (m) => {
      const id = String(m.model ?? m.name ?? '');
      const details = (m.details ?? {}) as Record<string, any>;
      const base: ModelInfo = {
        id,
        params: typeof details.parameter_size === 'string' && details.parameter_size ? details.parameter_size : null,
        contextLength: typeof details.context_length === 'number' ? details.context_length : null,
        capabilities: capabilitiesFrom(Array.isArray(m.capabilities) ? m.capabilities : null, version),
        sizeBytes: typeof m.size === 'number' ? m.size : null,
        quantization: typeof details.quantization_level === 'string' && details.quantization_level ? details.quantization_level : null,
        family: typeof details.family === 'string' && details.family ? details.family : null,
        requires: null,
        remote: typeof m.remote_host === 'string' && m.remote_host.length > 0,
      };
      if (Array.isArray(m.capabilities) && base.contextLength !== null) return base;
      try {
        const shown = await this.show(id, opts);
        return { ...base, ...shown, params: shown.params ?? base.params };
      } catch (err) {
        if (err instanceof ProviderError && err.code === 'cancelled') throw err;
        return base; // capabilities stay unknown (null) rather than guessed
      }
    });
  }

  /** /api/show for one model: capabilities, maximum context length, declared minimum server version. */
  async show(model: string, opts: { signal?: AbortSignal; timeoutMs?: number } = {}): Promise<Pick<ModelInfo, 'capabilities' | 'contextLength' | 'requires' | 'params'>> {
    const res = await this.ensureOk(await this.post('/api/show', { model }, opts), model);
    const body = (tryParseJson(await res.text()) ?? {}) as Record<string, any>;
    const modelInfo = (body.model_info ?? {}) as Record<string, unknown>;
    let contextLength: number | null = null;
    for (const [k, v] of Object.entries(modelInfo)) {
      if (k.endsWith('.context_length') && typeof v === 'number') contextLength = v;
    }
    return {
      capabilities: capabilitiesFrom(Array.isArray(body.capabilities) ? body.capabilities : null, this.version),
      contextLength,
      requires: typeof body.requires === 'string' && body.requires ? body.requires : null,
      params: typeof body.details?.parameter_size === 'string' && body.details.parameter_size ? body.details.parameter_size : null,
    };
  }

  async chat(req: ChatRequest, opts: ChatOptions = {}): Promise<ChatResult> {
    const body: Record<string, unknown> = { model: req.model, messages: req.messages.map(toOllamaMessage), stream: true };
    if (req.tools?.length) body.tools = req.tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } }));
    if (req.format !== undefined) body.format = req.format;
    if (req.options && Object.keys(req.options).length) body.options = req.options;
    if (req.think !== undefined) body.think = req.think;
    if (req.keepAliveSec !== undefined) body.keep_alive = req.keepAliveSec;

    const t0 = this.now();
    const res = await this.ensureOk(await this.post('/api/chat', body, { signal: opts.signal }), req.model);
    let content = '';
    let thinking = '';
    const toolCalls: ToolCall[] = [];
    let firstTokenMs: number | null = null;
    let final: Record<string, any> | null = null;
    const mark = () => { if (firstTokenMs === null) firstTokenMs = Math.round(this.now() - t0); };
    for await (const chunk of ndjson(res, opts.signal)) {
      if (typeof chunk.error === 'string') throw this.classify(res.status === 200 ? 500 : res.status, chunk.error, req.model);
      const msg = chunk.message as Record<string, any> | undefined;
      if (msg) {
        if (typeof msg.thinking === 'string' && msg.thinking) { mark(); thinking += msg.thinking; opts.onToken?.(msg.thinking, 'thinking'); }
        if (typeof msg.content === 'string' && msg.content) { mark(); content += msg.content; opts.onToken?.(msg.content, 'content'); }
        if (Array.isArray(msg.tool_calls)) {
          for (const tc of msg.tool_calls) { mark(); toolCalls.push(fromOllamaToolCall(tc)); }
        }
      }
      if (chunk.done === true) final = chunk as Record<string, any>;
    }
    if (!final) throw new ProviderError('bad_response', `The chat stream from ${this.baseUrl} ended without a final message.`, { hint: 'The server may have crashed or run out of memory; check its log.' });
    const totalMs = Math.round(this.now() - t0);
    const evalCount = typeof final.eval_count === 'number' ? final.eval_count : null;
    const evalNs = typeof final.eval_duration === 'number' ? final.eval_duration : null;
    const metrics: ChatMetrics = {
      firstTokenMs,
      totalMs,
      loadMs: typeof final.load_duration === 'number' ? Math.round(final.load_duration / 1e6) : null,
      promptTokens: typeof final.prompt_eval_count === 'number' ? final.prompt_eval_count : null,
      completionTokens: evalCount,
      tokensPerSecond: evalCount !== null && evalNs ? round1(evalCount / (evalNs / 1e9)) : null,
    };
    const message: ChatMessage = { role: 'assistant', content };
    if (thinking) message.thinking = thinking;
    if (toolCalls.length) message.toolCalls = toolCalls;
    return { message, doneReason: typeof final.done_reason === 'string' ? final.done_reason : null, metrics };
  }

  async embed(model: string, input: string[], opts: { signal?: AbortSignal } = {}): Promise<number[][]> {
    if (!input.length) return [];
    const res = await this.ensureOk(await this.post('/api/embed', { model, input }, opts), model);
    const body = tryParseJson(await res.text()) as { embeddings?: unknown } | undefined;
    if (!body || !Array.isArray(body.embeddings) || body.embeddings.length !== input.length) {
      throw new ProviderError('bad_response', `/api/embed returned ${Array.isArray(body?.embeddings) ? body.embeddings.length : 'no'} vectors for ${input.length} inputs.`);
    }
    return body.embeddings as number[][];
  }

  async load(model: string, opts: { options?: ModelOptions; keepAliveSec?: number; signal?: AbortSignal } = {}): Promise<{ loadMs: number }> {
    const t0 = this.now();
    const body: Record<string, unknown> = { model, messages: [], stream: false };
    if (opts.options && Object.keys(opts.options).length) body.options = opts.options;
    if (opts.keepAliveSec !== undefined) body.keep_alive = opts.keepAliveSec;
    const res = await this.ensureOk(await this.post('/api/chat', body, { signal: opts.signal }), model);
    await res.text();
    return { loadMs: Math.round(this.now() - t0) };
  }

  async unload(model: string, opts: { signal?: AbortSignal } = {}): Promise<void> {
    let res = await this.post('/api/chat', { model, messages: [], keep_alive: 0, stream: false }, { signal: opts.signal, timeoutMs: 30_000 });
    if (res.status === 400) {
      // Embedding-only models cannot go through /api/chat; unload them through /api/embed.
      await res.text().catch(() => undefined);
      res = await this.post('/api/embed', { model, input: '', keep_alive: 0 }, { signal: opts.signal, timeoutMs: 30_000 });
    }
    await this.ensureOk(res, model);
    await res.text().catch(() => undefined);
  }

  async loaded(opts: { signal?: AbortSignal } = {}): Promise<LoadedModel[]> {
    const res = await this.ensureOk(await this.get('/api/ps', { signal: opts.signal, timeoutMs: 8000 }));
    const body = tryParseJson(await res.text()) as { models?: unknown } | undefined;
    if (!body || !Array.isArray(body.models)) throw new ProviderError('bad_response', '/api/ps did not return a model list.');
    return (body.models as Array<Record<string, any>>).map((m) => ({
      model: String(m.model ?? m.name ?? ''),
      sizeBytes: typeof m.size === 'number' ? m.size : null,
      sizeVramBytes: typeof m.size_vram === 'number' ? m.size_vram : null,
      contextLength: typeof m.context_length === 'number' ? m.context_length : null,
      expiresAt: typeof m.expires_at === 'string' ? m.expires_at : null,
    }));
  }

  /**
   * Pull a model. Progress is aggregated over layers. Resume is server-side: cancelling (AbortSignal) and
   * calling pull again continues from the bytes already downloaded.
   */
  async pull(model: string, opts: { signal?: AbortSignal; onProgress?: (p: PullProgress) => void } = {}): Promise<{ model: string; totalBytes: number }> {
    const res = await this.ensureOk(await this.post('/api/pull', { model, stream: true }, { signal: opts.signal }), model);
    const layers = new Map<string, { total: number; completed: number }>();
    let success = false;
    for await (const chunk of ndjson(res, opts.signal)) {
      if (typeof chunk.error === 'string') throw this.classify(res.status === 200 ? 500 : res.status, chunk.error, model);
      const status = typeof chunk.status === 'string' ? chunk.status : '';
      if (typeof chunk.digest === 'string' && typeof chunk.total === 'number') {
        layers.set(chunk.digest, { total: chunk.total, completed: typeof chunk.completed === 'number' ? chunk.completed : layers.get(chunk.digest)?.completed ?? 0 });
      }
      let total = 0;
      let completed = 0;
      for (const l of layers.values()) { total += l.total; completed += Math.min(l.completed, l.total); }
      if (status === 'success') success = true;
      opts.onProgress?.({
        status,
        digest: typeof chunk.digest === 'string' ? chunk.digest : undefined,
        completedBytes: completed,
        totalBytes: total,
        fraction: success ? 1 : total > 0 ? Math.min(0.999, completed / total) : null,
      });
    }
    if (!success) throw new ProviderError('bad_response', `The pull of "${model}" ended without a success status.`, { hint: 'Run the pull again; it resumes from the bytes already downloaded.' });
    let totalBytes = 0;
    for (const l of layers.values()) totalBytes += l.total;
    return { model, totalBytes };
  }

  /** HEAD /api/blobs/sha256:<hex> — true when the server already has the blob. */
  async hasBlob(digest: string, opts: { signal?: AbortSignal } = {}): Promise<boolean> {
    const res = await call(this.fetchFn, `${this.baseUrl}/api/blobs/${digest}`, { method: 'HEAD', headers: this.headers(false) }, { signal: opts.signal, timeoutMs: 15_000 });
    if (res.status === 200) return true;
    if (res.status === 404) return false;
    throw this.classify(res.status, await errorText(res));
  }

  /** POST /api/blobs/sha256:<hex> with the file as the body. The server verifies the digest (400 on mismatch). */
  async uploadBlob(digest: string, body: BodyInit, opts: { signal?: AbortSignal } = {}): Promise<void> {
    const res = await call(this.fetchFn, `${this.baseUrl}/api/blobs/${digest}`, {
      method: 'POST', headers: { ...this.headers(false), 'content-type': 'application/octet-stream' }, body, duplex: 'half',
    }, { signal: opts.signal });
    if (res.status === 201 || res.status === 200) { await res.text().catch(() => undefined); return; }
    const message = await errorText(res);
    if (res.status === 400) throw new ProviderError('digest_mismatch', `The server rejected the uploaded file (digest check): ${message}`, { status: 400, hint: 'The file changed during upload or is corrupt; retry the import.' });
    throw this.classify(res.status, message);
  }

  /** POST /api/create with `files` (the current shape; there is no Modelfile/path field any more). */
  async createFromBlobs(model: string, files: Record<string, string>, opts: { signal?: AbortSignal; onStatus?: (status: string) => void; parameters?: Record<string, unknown>; template?: string; system?: string } = {}): Promise<void> {
    const body: Record<string, unknown> = { model, files, stream: true };
    if (opts.parameters) body.parameters = opts.parameters;
    if (opts.template) body.template = opts.template;
    if (opts.system) body.system = opts.system;
    const res = await this.ensureOk(await this.post('/api/create', body, { signal: opts.signal }), model);
    let success = false;
    for await (const chunk of ndjson(res, opts.signal)) {
      if (typeof chunk.error === 'string') throw this.classify(res.status === 200 ? 500 : res.status, chunk.error, model);
      if (typeof chunk.status === 'string') {
        opts.onStatus?.(chunk.status);
        if (chunk.status === 'success') success = true;
      }
    }
    if (!success) {
      throw new ProviderError('bad_response', `Creating "${model}" ended without a success status.`, {
        hint: `Ollama${this.version ? ` ${this.version}` : ''} may predate the files-based /api/create; update Ollama on that host.`,
      });
    }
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
      if (err instanceof ProviderError && (err.code === 'bad_request' || err.code === 'http_error')) {
        return { capability: 'vision', model, ok: false, detail: err.message, metrics: null };
      }
      throw err;
    }
  }
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function capabilitiesFrom(caps: string[] | null, version: string | null): ModelCapabilities {
  if (!caps) return { tools: null, vision: null, thinking: null, embedding: null, jsonSchema: null };
  const has = (c: string) => caps.includes(c);
  const completion = has('completion');
  return {
    tools: has('tools'),
    vision: has('vision'),
    thinking: has('thinking'),
    embedding: has('embedding'),
    // `format` with a schema is a server feature, available to every completion model on a supported server.
    jsonSchema: completion ? (version ? compareVersions(version, MIN_OLLAMA_VERSION) >= 0 : null) : false,
  };
}

function toOllamaMessage(m: ChatMessage): Record<string, unknown> {
  const out: Record<string, unknown> = { role: m.role, content: m.content };
  if (m.images?.length) out.images = m.images;
  if (m.role === 'assistant' && m.toolCalls?.length) {
    out.tool_calls = m.toolCalls.map((tc) => ({ ...(tc.id ? { id: tc.id } : {}), function: { name: tc.name, arguments: tc.arguments } }));
  }
  if (m.role === 'tool' && m.toolName) out.tool_name = m.toolName;
  return out;
}

function fromOllamaToolCall(tc: any): ToolCall {
  const fn = (tc?.function ?? {}) as { name?: unknown; arguments?: unknown };
  const call: ToolCall = { name: typeof fn.name === 'string' ? fn.name : '', arguments: {} };
  if (typeof tc?.id === 'string') call.id = tc.id;
  const args = fn.arguments;
  if (args && typeof args === 'object' && !Array.isArray(args)) {
    call.arguments = args as Record<string, unknown>;
  } else if (typeof args === 'string') {
    const parsed = tryParseJson(args);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) call.arguments = parsed as Record<string, unknown>;
    else { call.argumentsError = 'arguments were not a JSON object'; call.argumentsRaw = args.slice(0, 2000); }
  } else if (args !== undefined && args !== null) {
    call.argumentsError = 'arguments were not a JSON object';
    call.argumentsRaw = JSON.stringify(args).slice(0, 2000);
  }
  return call;
}

/**
 * Test support only: in-process HTTP fakes — a FetchLike that answers like a model server.
 */
import type { FetchLike } from './types';

/** A request seen by a fake server: upper-case method, URL path, lower-cased headers, JSON-parsed body when possible. */
export interface FakeRequest {
  method: string;
  path: string;
  headers: Record<string, string>;
  body: any;
}

/** Stream text in small pieces so tests exercise chunk-boundary buffering. */
export function streamResponse(text: string, init: ResponseInit = {}, pieceSize = 37): Response {
  const bytes = new TextEncoder().encode(text);
  let offset = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (offset >= bytes.length) { controller.close(); return; }
      controller.enqueue(bytes.slice(offset, offset + pieceSize));
      offset += pieceSize;
    },
  });
  return new Response(body, init);
}

/** A JSON Response with `content-type: application/json` (default status 200). */
export function jsonResponse(value: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json', ...headers } });
}

/** A route handler: return a Response to answer, or undefined to let the next route try. */
export type Route = (req: FakeRequest) => Response | Promise<Response> | undefined;

/** Build a FetchLike from route handlers; unmatched paths answer 404. Honors an already-aborted signal. */
export function fakeFetch(routes: Route[], log: FakeRequest[] = []): FetchLike {
  return async (url, init = {}) => {
    if (init.signal?.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' });
    const u = new URL(url);
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries((init.headers ?? {}) as Record<string, string>)) headers[k.toLowerCase()] = v;
    let body: any = init.body;
    if (typeof body === 'string') { try { body = JSON.parse(body); } catch { /* keep text */ } }
    const req: FakeRequest = { method: (init.method ?? 'GET').toUpperCase(), path: u.pathname, headers, body };
    log.push(req);
    for (const route of routes) {
      const res = await route(req);
      if (res) return res;
    }
    return new Response('404 page not found', { status: 404 });
  };
}

/** A model served by fakeOllama. */
export interface FakeOllamaModel {
  name: string;
  /** Ollama capability names (default ["completion"]); include "tools" to accept tool requests. */
  capabilities?: string[];
  /** Context length in tokens (default 8192). */
  contextLength?: number;
  /** Parameter size label (default "4.0B"). */
  params?: string;
}

/** Behaviour of a fakeOllama server. */
export interface FakeOllamaOptions {
  /** Reported /api/version (default "0.40.19"). */
  version?: string;
  models?: FakeOllamaModel[];
  /** Newer servers put capabilities / context_length in /api/tags; old ones need /api/show. */
  tagsHaveCapabilities?: boolean;
  /** One entry per /api/chat call that has messages: the NDJSON objects to stream. */
  chat?: Array<Record<string, unknown>[] | ((body: any) => Record<string, unknown>[])>;
  /** NDJSON objects for /api/pull, per model. */
  pull?: Record<string, Record<string, unknown>[]>;
  /** Blob digests already present (HEAD /api/blobs answers 200 for these). */
  blobs?: Set<string>;
}

/** A fake Ollama: its FetchLike plus recorded traffic for assertions. */
export interface FakeOllama {
  fetch: FetchLike;
  /** Every request, in order. */
  log: FakeRequest[];
  /** Models unloaded via keep_alive 0. */
  unloads: string[];
  /** Bodies of /api/create calls (GGUF imports). */
  created: any[];
  /** Remaining scripted chat replies (tests may push more). */
  chat: NonNullable<FakeOllamaOptions['chat']>;
}

/**
 * In-process Ollama fake: /, /api/version, /api/tags, /api/show, /api/ps, /api/chat (load/unload, tools gate,
 * scripted NDJSON streams), /api/pull, /api/embed, /api/blobs and /api/create. Unknown paths answer 404.
 */
export function fakeOllama(o: FakeOllamaOptions = {}): FakeOllama {
  const log: FakeRequest[] = [];
  const unloads: string[] = [];
  const created: any[] = [];
  const models = o.models ?? [];
  const chat = [...(o.chat ?? [])];
  const blobs = o.blobs ?? new Set<string>();
  const nd = (objs: Record<string, unknown>[]) => streamResponse(`${objs.map((x) => JSON.stringify(x)).join('\n')}\n`, { status: 200, headers: { 'content-type': 'application/x-ndjson' } });
  const fetch = fakeFetch([
    (r) => (r.path === '/' ? new Response('Ollama is running') : undefined),
    (r) => (r.path === '/api/version' ? jsonResponse({ version: o.version ?? '0.40.19' }) : undefined),
    (r) => (r.path === '/api/tags' ? jsonResponse({
      models: models.map((m) => ({
        name: m.name, model: m.name, size: 1000,
        details: { parameter_size: m.params ?? '4.0B', quantization_level: 'Q4_K_M', family: 'test', ...(o.tagsHaveCapabilities ? { context_length: m.contextLength ?? 8192 } : {}) },
        ...(o.tagsHaveCapabilities ? { capabilities: m.capabilities ?? ['completion'] } : {}),
      })),
    }) : undefined),
    (r) => {
      if (r.path !== '/api/show') return undefined;
      const m = models.find((x) => x.name === r.body?.model);
      if (!m) return jsonResponse({ error: `model '${r.body?.model}' not found` }, 404);
      return jsonResponse({ capabilities: m.capabilities ?? ['completion'], details: { parameter_size: m.params ?? '4.0B' }, model_info: { 'general.architecture': 'test', 'test.context_length': m.contextLength ?? 8192 } });
    },
    (r) => (r.path === '/api/ps' ? jsonResponse({ models: [] }) : undefined),
    (r) => {
      if (r.path !== '/api/chat') return undefined;
      const body = r.body ?? {};
      const m = models.find((x) => x.name === body.model);
      if (!m) return jsonResponse({ error: `model '${body.model}' not found` }, 404);
      if (Array.isArray(body.messages) && body.messages.length === 0) {
        if (body.keep_alive === 0) unloads.push(body.model);
        return jsonResponse({ model: body.model, message: { role: 'assistant', content: '' }, done: true, done_reason: body.keep_alive === 0 ? 'unload' : 'load' });
      }
      if (body.tools?.length && !(m.capabilities ?? []).includes('tools')) return jsonResponse({ error: `registry.ollama.ai/library/${body.model} does not support tools` }, 400);
      const entry = chat.shift();
      if (!entry) return jsonResponse({ error: 'fake: no scripted chat reply left' }, 500);
      return nd(typeof entry === 'function' ? entry(body) : entry);
    },
    (r) => {
      if (r.path !== '/api/pull') return undefined;
      const script = o.pull?.[r.body?.model];
      return nd(script ?? [{ status: 'pulling manifest' }, { error: 'pull model manifest: file does not exist' }]);
    },
    (r) => {
      if (r.path !== '/api/embed') return undefined;
      const input: string[] = Array.isArray(r.body?.input) ? r.body.input : [r.body?.input];
      return jsonResponse({ model: r.body?.model, embeddings: input.map((t) => [t.length % 7, 1, 0.5]) });
    },
    (r) => {
      if (!r.path.startsWith('/api/blobs/')) return undefined;
      const digest = r.path.slice('/api/blobs/'.length);
      if (r.method === 'HEAD') return new Response(null, { status: blobs.has(digest) ? 200 : 404 });
      blobs.add(digest);
      return new Response(null, { status: 201 });
    },
    (r) => {
      if (r.path !== '/api/create') return undefined;
      created.push(r.body);
      return nd([{ status: 'parsing GGUF' }, { status: 'writing manifest' }, { status: 'success' }]);
    },
  ], log);
  return { fetch, log, unloads, created, chat };
}

/** NDJSON chunks of one Ollama chat reply. */
export function ollamaReply(reply: { content?: string; toolCalls?: Array<{ name: string; arguments: unknown }>; thinking?: string }): Record<string, unknown>[] {
  const chunks: Record<string, unknown>[] = [];
  if (reply.thinking) chunks.push({ message: { role: 'assistant', content: '', thinking: reply.thinking }, done: false });
  const text = reply.content ?? '';
  for (let i = 0; i < text.length; i += 12) chunks.push({ message: { role: 'assistant', content: text.slice(i, i + 12) }, done: false });
  if (reply.toolCalls) chunks.push({ message: { role: 'assistant', content: '', tool_calls: reply.toolCalls.map((tc) => ({ function: { name: tc.name, arguments: tc.arguments } })) }, done: false });
  chunks.push({ message: { role: 'assistant', content: '' }, done: true, done_reason: 'stop', total_duration: 2e9, load_duration: 1e8, prompt_eval_count: 50, prompt_eval_duration: 5e8, eval_count: 30, eval_duration: 1.5e9 });
  return chunks;
}

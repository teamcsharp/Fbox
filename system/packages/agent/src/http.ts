/**
 * HTTP helpers shared by the provider adapters: host classification (for permissions), request with
 * timeout + cancellation mapped to ProviderError, and streaming NDJSON / SSE decoding.
 */
import { ProviderError, type FetchLike } from './types';

/** Where a URL points: this machine, a private / link-local network, or the public internet. */
export type HostScope = 'loopback' | 'lan' | 'public';

/** Classify the destination of a URL. Decides which permission a call needs (none / lan / network). */
export function classifyHost(url: string): HostScope {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return 'public';
  }
  if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1);
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(host);
  if (mapped) host = mapped[1]!;
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (v4) {
    const a = Number(v4[1]);
    const b = Number(v4[2]);
    if (a === 127 || host === '0.0.0.0') return 'loopback';
    if (a === 10) return 'lan';
    if (a === 172 && b >= 16 && b <= 31) return 'lan';
    if (a === 192 && b === 168) return 'lan';
    if (a === 169 && b === 254) return 'lan';
    if (a === 100 && b >= 64 && b <= 127) return 'lan'; // RFC 6598 shared address space
    return 'public';
  }
  if (host.includes(':')) {
    if (host === '::1') return 'loopback';
    if (/^f[cd][0-9a-f]{2}:/.test(host)) return 'lan'; // fc00::/7 unique local
    if (/^fe[89ab][0-9a-f]:/.test(host)) return 'lan'; // fe80::/10 link local
    return 'public';
  }
  if (host === 'localhost' || host.endsWith('.localhost')) return 'loopback';
  if (host.endsWith('.local') || host.endsWith('.lan') || host.endsWith('.home.arpa')) return 'lan';
  if (host.length > 0 && !host.includes('.')) return 'lan'; // single-label names resolve on the local network
  return 'public';
}

/** Permission a tool call needs to contact this URL: none for loopback, "lan" for private ranges, else "network". */
export function permissionForUrl(url: string): 'lan' | 'network' | null {
  const scope = classifyHost(url);
  return scope === 'loopback' ? null : scope === 'lan' ? 'lan' : 'network';
}

/** Strip trailing slashes and a trailing /v1 so adapters can append their own paths. */
export function normalizeBaseUrl(url: string): string {
  const trimmed = url.trim().replace(/\/+$/, '').replace(/\/v1$/i, '').replace(/\/+$/, '');
  const u = new URL(trimmed); // throws on an invalid URL
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error(`Unsupported protocol "${u.protocol}" (expected http or https)`);
  return trimmed;
}

/** Compare dotted versions ("0.22.1" vs "0.30.0"). Pre-release suffixes are ignored. */
export function compareVersions(a: string, b: string): number {
  const pa = a.replace(/^v/, '').split(/[.+-]/).map((x) => parseInt(x, 10));
  const pb = b.replace(/^v/, '').split(/[.+-]/).map((x) => parseInt(x, 10));
  for (let i = 0; i < 3; i++) {
    const x = Number.isFinite(pa[i]) ? pa[i]! : 0;
    const y = Number.isFinite(pb[i]) ? pb[i]! : 0;
    if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}

/** True for a DOM/Node abort error (`name === 'AbortError'` or `code === 'ABORT_ERR'`). */
export function isAbortError(err: unknown): boolean {
  return !!err && typeof err === 'object' && ((err as { name?: string }).name === 'AbortError' || (err as { code?: string }).code === 'ABORT_ERR');
}

/** Options of `call()`. */
export interface CallOptions {
  /** Caller cancellation; also cancels a streaming body after the headers arrived. */
  signal?: AbortSignal;
  /** Time allowed until response headers arrive. Streaming bodies are not limited by it. */
  timeoutMs?: number;
}

/**
 * Perform one request through the injected fetch. Network failures become ProviderError("offline"),
 * caller cancellation becomes ProviderError("cancelled"). HTTP status handling is left to the caller.
 */
export async function call(fetchFn: FetchLike, url: string, init: RequestInit & { duplex?: 'half' } = {}, opts: CallOptions = {}): Promise<Response> {
  const controller = new AbortController();
  let timedOut = false;
  const onAbort = () => controller.abort(opts.signal?.reason);
  if (opts.signal?.aborted) throw new ProviderError('cancelled', 'The request was cancelled.');
  opts.signal?.addEventListener('abort', onAbort, { once: true });
  const timer = opts.timeoutMs ? setTimeout(() => { timedOut = true; controller.abort(new Error('timeout')); }, opts.timeoutMs) : undefined;
  try {
    // On success the abort link stays in place: the caller's signal must still cancel a streaming body.
    return await fetchFn(url, { ...init, signal: controller.signal });
  } catch (err) {
    opts.signal?.removeEventListener('abort', onAbort);
    if (opts.signal?.aborted) throw new ProviderError('cancelled', 'The request was cancelled.');
    if (timedOut) throw new ProviderError('offline', `No response from ${originOf(url)} within ${opts.timeoutMs} ms.`, { hint: 'Check that the server is running and reachable.' });
    if (err instanceof ProviderError) throw err;
    const cause = (err as { cause?: { code?: string; message?: string } })?.cause;
    const detail = cause?.code ?? cause?.message ?? (err instanceof Error ? err.message : String(err));
    throw new ProviderError('offline', `Cannot reach ${originOf(url)}: ${detail}`, { hint: 'Check that the server is running, the address is correct and network policy allows this host.' });
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function originOf(url: string): string {
  try { return new URL(url).origin; } catch { return url; }
}

/** Read a response body as text chunks; cancellation surfaces as ProviderError("cancelled"). */
async function* textChunks(res: Response, signal?: AbortSignal): AsyncGenerator<string> {
  if (!res.body) {
    yield await res.text();
    return;
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  const onAbort = () => { void reader.cancel().catch(() => undefined); };
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    for (;;) {
      if (signal?.aborted) throw new ProviderError('cancelled', 'The request was cancelled.');
      let chunk: ReadableStreamReadResult<Uint8Array>;
      try {
        chunk = await reader.read();
      } catch (err) {
        if (signal?.aborted || isAbortError(err)) throw new ProviderError('cancelled', 'The request was cancelled.');
        throw new ProviderError('offline', `Connection lost while streaming: ${err instanceof Error ? err.message : String(err)}`);
      }
      if (chunk.done) {
        if (signal?.aborted) throw new ProviderError('cancelled', 'The request was cancelled.');
        break;
      }
      yield decoder.decode(chunk.value, { stream: true });
    }
    const tail = decoder.decode();
    if (tail) yield tail;
  } finally {
    signal?.removeEventListener('abort', onAbort);
    try { reader.releaseLock(); } catch { /* already released */ }
  }
}

/** Newline-delimited JSON (Ollama streaming). Lines that are not JSON are skipped. */
export async function* ndjson(res: Response, signal?: AbortSignal): AsyncGenerator<Record<string, unknown>> {
  let buffer = '';
  for await (const text of textChunks(res, signal)) {
    buffer += text;
    let nl: number;
    while ((nl = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (!line) continue;
      const obj = tryParseJson(line);
      if (obj && typeof obj === 'object') yield obj as Record<string, unknown>;
    }
  }
  const last = buffer.trim();
  if (last) {
    const obj = tryParseJson(last);
    if (obj && typeof obj === 'object') yield obj as Record<string, unknown>;
  }
}

/** Server-sent events (OpenAI-compatible streaming). Yields each `data:` payload; stops at [DONE]. */
export async function* sse(res: Response, signal?: AbortSignal): AsyncGenerator<string> {
  let buffer = '';
  const flush = function* (block: string): Generator<string> {
    const data: string[] = [];
    for (const raw of block.split(/\r?\n/)) {
      if (raw.startsWith('data:')) data.push(raw.slice(5).replace(/^ /, ''));
    }
    if (data.length) yield data.join('\n');
  };
  for await (const text of textChunks(res, signal)) {
    buffer += text;
    for (;;) {
      const m = /\r?\n\r?\n/.exec(buffer);
      if (!m) break;
      const block = buffer.slice(0, m.index);
      buffer = buffer.slice(m.index + m[0].length);
      for (const payload of flush(block)) {
        if (payload === '[DONE]') return;
        yield payload;
      }
    }
  }
  for (const payload of flush(buffer)) {
    if (payload === '[DONE]') return;
    yield payload;
  }
}

/** JSON.parse that returns undefined instead of throwing on malformed input. */
export function tryParseJson(text: string): unknown {
  try { return JSON.parse(text); } catch { return undefined; }
}

/** Read an error body without throwing; returns the server's message when it has one. */
export async function errorText(res: Response): Promise<string> {
  let body = '';
  try { body = await res.text(); } catch { /* ignore */ }
  const parsed = tryParseJson(body) as { error?: unknown; message?: unknown } | undefined;
  if (parsed && typeof parsed === 'object') {
    const e = parsed.error;
    if (typeof e === 'string') return e;
    if (e && typeof e === 'object' && typeof (e as { message?: unknown }).message === 'string') return (e as { message: string }).message;
    if (typeof parsed.message === 'string') return parsed.message;
  }
  return body.trim().slice(0, 300) || `HTTP ${res.status}`;
}

/**
 * The p-th percentile (0..100) of the finite values, linearly interpolated between ranks; null when there
 * are none. Used for benchmark latency summaries.
 */
export function percentile(values: number[], p: number): number | null {
  const v = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const rank = (p / 100) * (v.length - 1);
  const lo = Math.floor(rank);
  const hi = Math.ceil(rank);
  return lo === hi ? v[lo]! : v[lo]! + (v[hi]! - v[lo]!) * (rank - lo);
}

/** Run async jobs with bounded concurrency, preserving order. */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    for (;;) {
      const i = next++;
      if (i >= items.length) return;
      out[i] = await fn(items[i]!, i);
    }
  });
  await Promise.all(workers);
  return out;
}

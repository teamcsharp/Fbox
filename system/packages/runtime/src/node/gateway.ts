/**
 * Network gateway — the only way FM1box code performs HTTP.
 *
 * For every request (and every redirect hop) it resolves the host, classifies the destination
 * (loopback / private / link-local / public), applies the offline + LAN rule (`decideNet`), pins the
 * connection to the addresses it classified (no DNS rebinding between check and connect) and appends
 * one line to the JSONL audit log. It never retries against a different host and has no cloud fallback.
 */
import * as dns from 'node:dns';
import { promises as fsp } from 'node:fs';
import * as http from 'node:http';
import * as https from 'node:https';
import type { LookupFunction } from 'node:net';
import * as path from 'node:path';
import type { GatewayFetch, GatewayRequestInit } from '../lan';
import {
  classifyIp, decideNet, defaultPort, isIpLiteral, isLocalhostName, normalizeHost, parseIpv4, redactUrl, worstClass,
  type HostPort, type NetClass, type NetDecision, type NetDenyCode, type NetDestination, type NetPurpose,
} from '../netclass';
import type { AuditEntry } from '../services';
import { netPolicyFromSettings, type Settings } from '../settings';
import { errMessage } from './exec';

export class NetDeniedError extends Error {
  readonly code: NetDenyCode;
  constructor(readonly decision: NetDecision, readonly url: string) {
    super(`Network request blocked: ${decision.reason}`);
    this.name = 'NetDeniedError';
    this.code = decision.code as NetDenyCode;
  }
}

export interface NetGatewayOptions {
  getSettings: () => Settings;
  log: (level: 'debug' | 'info' | 'warn' | 'error', message: string, data?: unknown) => void;
  /** JSONL audit file. Without it the audit log is kept in memory only (tests). */
  auditFile?: string;
  /** Hostname → addresses. Defaults to the OS resolver (dns.lookup, all addresses). */
  resolveHost?: (host: string) => Promise<string[]>;
  maxRedirects?: number;
  /** Rotate the audit file when it grows beyond this size. */
  maxAuditBytes?: number;
  now?: () => Date;
}

export interface NetCheck {
  destination: NetDestination | null;
  decision: NetDecision;
}

export interface NetGateway {
  fetch: GatewayFetch;
  /** Classify and decide without sending anything (still audited as a denial when it would be denied). */
  check(url: string, purpose: NetPurpose): Promise<NetCheck>;
  /** Operator-approved temporary endpoint (e.g. a host the operator typed, or a consented probe hit). Returns a revoke function. */
  grantSession(endpoint: HostPort, ttlMs: number): () => void;
  /** Record a non-HTTP network action (TCP port probe, mDNS query) in the same audit log. */
  audit(entry: Omit<AuditEntry, 'at'> & { at?: string }): void;
  readAuditLog(opts?: { limit?: number }): Promise<AuditEntry[]>;
  readonly auditFile: string | null;
  /** Wait until every audit line written so far is on disk. */
  flush(): Promise<void>;
}

const defaultResolve = async (host: string): Promise<string[]> => {
  const all = await dns.promises.lookup(host, { all: true, verbatim: true });
  return all.map((a) => a.address);
};

const RING_SIZE = 2000;

/** Bytes of response body buffered for a slow reader before the socket is paused. */
const BODY_BUFFER_BYTES = 16 * 1024 * 1024;

/**
 * Response body as a web stream. Unlike a plain Readable.toWeb(), a transport failure is only reported
 * after the chunks that arrived before it have been read: an interrupted download keeps every byte it
 * received, so the Range resume continues from there instead of from an earlier offset.
 */
function bodyStream(res: http.IncomingMessage): ReadableStream<Uint8Array> {
  let failure: Error | null = null;
  /** The web stream has been closed, errored or cancelled: nothing may touch the controller any more. */
  let settled = false;
  const queueEmpty = (c: ReadableStreamDefaultController<Uint8Array>) => (c.desiredSize ?? 0) >= BODY_BUFFER_BYTES;
  const reportFailure = (c: ReadableStreamDefaultController<Uint8Array>) => {
    if (settled || !failure) return;
    settled = true;
    c.error(failure);
  };
  return new ReadableStream<Uint8Array>(
    {
      start(controller) {
        const fail = (err: Error) => {
          if (settled || failure) return;
          failure = err;
          if (queueEmpty(controller)) reportFailure(controller); // nothing buffered: report now; otherwise pull() does
        };
        res.on('data', (chunk: Buffer) => {
          if (settled) return;
          controller.enqueue(new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength));
          if ((controller.desiredSize ?? 0) <= 0) res.pause(); // the reader is far behind: stop reading the socket
        });
        res.once('end', () => {
          if (settled || failure) return;
          settled = true;
          controller.close();
        });
        res.once('error', fail);
        res.once('aborted', () => fail(new Error('connection closed before the response was complete')));
        res.once('close', () => {
          if (!res.complete) fail(new Error('connection closed before the response was complete'));
        });
      },
      pull(controller) {
        // Called after each read while there is room: once the queue is empty, everything received
        // before a failure has been handed out and the failure can surface.
        if (failure) {
          if (queueEmpty(controller)) reportFailure(controller);
        } else if (res.isPaused()) res.resume();
      },
      cancel(reason) {
        settled = true;
        res.destroy(reason instanceof Error ? reason : undefined);
      },
    },
    new ByteLengthQueuingStrategy({ highWaterMark: BODY_BUFFER_BYTES }),
  );
}

export function createNetGateway(options: NetGatewayOptions): NetGateway {
  const resolveHost = options.resolveHost ?? defaultResolve;
  const maxRedirects = options.maxRedirects ?? 5;
  const maxAuditBytes = options.maxAuditBytes ?? 5 * 1024 * 1024;
  const now = options.now ?? (() => new Date());
  const ring: AuditEntry[] = [];
  const sessions = new Map<string, { endpoint: HostPort; expires: number }>();
  let writeChain: Promise<void> = Promise.resolve();
  let auditDirReady = false;

  function audit(entry: Omit<AuditEntry, 'at'> & { at?: string }): void {
    const full: AuditEntry = { at: entry.at ?? now().toISOString(), ...entry } as AuditEntry;
    ring.push(full);
    if (ring.length > RING_SIZE) ring.splice(0, ring.length - RING_SIZE);
    const file = options.auditFile;
    if (!file) return;
    const line = `${JSON.stringify(full)}\n`;
    writeChain = writeChain.then(async () => {
      try {
        if (!auditDirReady) {
          await fsp.mkdir(path.dirname(file), { recursive: true });
          auditDirReady = true;
        }
        const size = await fsp.stat(file).then((s) => s.size, () => 0);
        if (size > maxAuditBytes) await fsp.rename(file, `${file}.1`).catch(() => undefined);
        await fsp.appendFile(file, line, 'utf8');
      } catch (err) {
        options.log('warn', `audit log write failed: ${errMessage(err)}`);
      }
    });
  }

  function activeSessions(): HostPort[] {
    const t = now().getTime();
    const out: HostPort[] = [];
    for (const [key, s] of sessions) {
      if (s.expires <= t) sessions.delete(key);
      else out.push(s.endpoint);
    }
    return out;
  }

  async function resolveDestination(u: URL): Promise<{ dest: NetDestination | null; denial: NetDecision | null; cls: NetClass | 'unresolved' }> {
    const host = normalizeHost(u.hostname);
    const port = u.port ? Number(u.port) : defaultPort(u.protocol);
    if (isIpLiteral(host)) {
      const cls = classifyIp(host);
      return { dest: { host, port, cls, addresses: [host] }, denial: null, cls };
    }
    if (isLocalhostName(host)) return { dest: { host, port, cls: 'loopback', addresses: ['127.0.0.1'] }, denial: null, cls: 'loopback' };
    // A DNS query is itself a transmission to another machine: strict offline never resolves names.
    if (options.getSettings().offline) {
      return { dest: null, cls: 'unresolved', denial: { allow: false, code: 'offline', reason: `strict offline mode is on: "${host}" was not resolved or contacted` } };
    }
    let addresses: string[];
    try {
      addresses = (await resolveHost(host)).filter((a) => isIpLiteral(a));
    } catch (err) {
      return { dest: null, cls: 'unresolved', denial: { allow: false, code: 'resolve-failed', reason: `could not resolve "${host}": ${errMessage(err)}` } };
    }
    if (addresses.length === 0) {
      return { dest: null, cls: 'unresolved', denial: { allow: false, code: 'resolve-failed', reason: `"${host}" resolved to no address` } };
    }
    // The name is judged by its least trusted address.
    const cls = worstClass(addresses.map(classifyIp));
    return { dest: { host, port, cls, addresses }, denial: null, cls };
  }

  async function evaluate(u: URL, purpose: NetPurpose): Promise<{ dest: NetDestination | null; decision: NetDecision; cls: NetClass | 'unresolved' }> {
    if (u.protocol !== 'http:' && u.protocol !== 'https:') {
      return { dest: null, cls: 'unresolved', decision: { allow: false, code: 'unsupported-scheme', reason: `scheme ${u.protocol} is not allowed` } };
    }
    const r = await resolveDestination(u);
    if (!r.dest) return { dest: null, cls: r.cls, decision: r.denial! };
    const policy = netPolicyFromSettings(options.getSettings(), activeSessions());
    return { dest: r.dest, cls: r.cls, decision: decideNet(r.dest, policy, purpose) };
  }

  function baseAudit(u: URL, purpose: NetPurpose, method: string, dest: NetDestination | null, cls: NetClass | 'unresolved', decision: NetDecision, redirectedFrom?: string) {
    return {
      purpose, method, url: redactUrl(u.href), host: normalizeHost(u.hostname), port: u.port ? Number(u.port) : defaultPort(u.protocol),
      addresses: dest?.addresses ?? [], class: cls, decision: decision.allow ? ('allow' as const) : ('deny' as const), code: decision.code, reason: decision.reason,
      ...(redirectedFrom ? { redirectedFrom } : {}),
    };
  }

  /** One HTTP exchange, connected only to the addresses that were classified. */
  function send(u: URL, dest: NetDestination, method: string, headers: Record<string, string>, body: Uint8Array | null, signal: AbortSignal): Promise<http.IncomingMessage> {
    return new Promise((resolve, reject) => {
      const pinned = dest.addresses.map((a) => ({ address: a, family: parseIpv4(a) ? 4 : 6 }));
      // Prefer IPv4 when both exist: local inference servers commonly bind 127.0.0.1 / 0.0.0.0 only.
      pinned.sort((a, b) => a.family - b.family);
      const lookup: LookupFunction = (_hostname, opts, cb) => {
        if (typeof opts === 'object' && opts && (opts as dns.LookupOptions).all) (cb as unknown as (e: null, a: typeof pinned) => void)(null, pinned);
        else (cb as unknown as (e: null, a: string, f: number) => void)(null, pinned[0]!.address, pinned[0]!.family);
      };
      const lib = u.protocol === 'https:' ? https : http;
      const req = lib.request(
        {
          protocol: u.protocol, hostname: normalizeHost(u.hostname), port: dest.port, path: `${u.pathname}${u.search}`,
          method, headers, lookup, signal, agent: false,
          ...(u.protocol === 'https:' && !isIpLiteral(dest.host) ? { servername: dest.host } : {}),
        },
        (res) => resolve(res),
      );
      req.on('error', reject);
      if (body) req.write(body);
      req.end();
    });
  }

  const fetchImpl: GatewayFetch = async (url, init = {}, opts = { purpose: 'other' }) => {
    const purpose = opts.purpose ?? 'other';
    let u: URL;
    try {
      u = new URL(url);
    } catch {
      const decision: NetDecision = { allow: false, code: 'invalid-destination', reason: 'unparseable URL' };
      audit({ purpose, method: init.method ?? 'GET', url: '(unparseable url)', host: '', port: 0, addresses: [], class: 'unresolved', decision: 'deny', code: decision.code, reason: decision.reason });
      throw new NetDeniedError(decision, url);
    }
    let method = (init.method ?? 'GET').toUpperCase();
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(init.headers ?? {})) headers[k.toLowerCase()] = v;
    let body: Uint8Array | null = null;
    if (init.json !== undefined) {
      body = Buffer.from(JSON.stringify(init.json), 'utf8');
      headers['content-type'] ??= 'application/json';
    } else if (typeof init.body === 'string') body = Buffer.from(init.body, 'utf8');
    else if (init.body) body = init.body;
    if (body) headers['content-length'] = String(body.byteLength);
    headers['accept-encoding'] ??= 'identity';
    // A neutral client name: requests never identify the user, the machine or the project.
    headers['user-agent'] ??= 'node';

    const controller = new AbortController();
    const onAbort = () => controller.abort(init.signal?.reason);
    if (init.signal?.aborted) controller.abort(init.signal.reason);
    else init.signal?.addEventListener('abort', onAbort, { once: true });
    const timer = init.timeoutMs ? setTimeout(() => controller.abort(new Error(`request timed out after ${init.timeoutMs} ms`)), init.timeoutMs) : null;
    const cleanup = () => {
      if (timer) clearTimeout(timer);
      init.signal?.removeEventListener('abort', onAbort);
    };

    let redirectedFrom: string | undefined;
    try {
      for (let hop = 0; ; hop++) {
        // Every hop — including redirect targets — is classified and decided again.
        const { dest, decision, cls } = await evaluate(u, purpose);
        const entry = baseAudit(u, purpose, method, dest, cls, decision, redirectedFrom);
        if (!decision.allow || !dest) {
          audit(entry);
          options.log('info', `net: denied ${method} ${entry.url} (${decision.code})`);
          throw new NetDeniedError(decision, u.href);
        }
        if (hop > maxRedirects) {
          const tooMany: NetDecision = { allow: false, code: 'too-many-redirects', reason: `more than ${maxRedirects} redirects` };
          audit({ ...entry, decision: 'deny', code: tooMany.code, reason: tooMany.reason });
          throw new NetDeniedError(tooMany, u.href);
        }
        let res: http.IncomingMessage;
        try {
          res = await send(u, dest, method, { ...headers, host: u.host }, body, controller.signal);
        } catch (err) {
          const message = controller.signal.aborted ? errMessage(controller.signal.reason ?? err) : errMessage(err);
          audit({ ...entry, error: message });
          throw Object.assign(new Error(`${method} ${redactUrl(u.href)} failed: ${message}`), { code: (err as NodeJS.ErrnoException)?.code ?? 'network_error', cause: err });
        }
        const status = res.statusCode ?? 0;
        audit({ ...entry, status });

        const location = res.headers.location;
        if ([301, 302, 303, 307, 308].includes(status) && location) {
          res.resume(); // discard the redirect body
          const nextUrl = new URL(location, u);
          const refusal = init.allowRedirect?.(nextUrl.href) ?? null;
          if (refusal) {
            const refused: NetDecision = { allow: false, code: 'redirect-refused' as NetDecision['code'], reason: refusal };
            audit({ ...entry, decision: 'deny', code: refused.code, reason: refused.reason });
            throw new NetDeniedError(refused, nextUrl.href);
          }
          if (status === 303 || ((status === 301 || status === 302) && method !== 'GET' && method !== 'HEAD')) {
            method = 'GET';
            body = null;
            delete headers['content-length'];
            delete headers['content-type'];
          }
          // Credentials are never forwarded to a different host.
          if (normalizeHost(nextUrl.hostname) !== normalizeHost(u.hostname) || nextUrl.port !== u.port || nextUrl.protocol !== u.protocol) {
            delete headers.authorization;
            delete headers['x-api-key'];
            delete headers.cookie;
          }
          redirectedFrom = redactUrl(u.href);
          u = nextUrl;
          continue;
        }

        const responseHeaders = new Headers();
        for (let i = 0; i + 1 < res.rawHeaders.length; i += 2) {
          try {
            responseHeaders.append(res.rawHeaders[i]!, res.rawHeaders[i + 1]!);
          } catch {
            /* skip headers the WHATWG Headers class rejects */
          }
        }
        const nullBody = method === 'HEAD' || status === 204 || status === 205 || status === 304 || status < 200;
        if (nullBody) res.resume();
        // The timeout covers the body too: stop the timer only when the stream ends.
        res.once('close', cleanup);
        const response = new Response(nullBody ? null : bodyStream(res), {
          status: status >= 200 && status <= 599 ? status : 502,
          statusText: res.statusMessage ?? '',
          headers: responseHeaders,
        });
        Object.defineProperty(response, 'url', { value: u.href });
        return response;
      }
    } catch (err) {
      cleanup();
      throw err;
    }
  };

  return {
    fetch: fetchImpl,
    async check(url, purpose) {
      let u: URL;
      try {
        u = new URL(url);
      } catch {
        return { destination: null, decision: { allow: false, code: 'invalid-destination', reason: 'unparseable URL' } };
      }
      const { dest, decision, cls } = await evaluate(u, purpose);
      if (!decision.allow) audit({ ...baseAudit(u, purpose, 'CHECK', dest, cls, decision) });
      return { destination: dest, decision };
    },
    grantSession(endpoint, ttlMs) {
      const key = `${normalizeHost(endpoint.host)}:${endpoint.port}`;
      sessions.set(key, { endpoint: { host: normalizeHost(endpoint.host), port: endpoint.port }, expires: now().getTime() + Math.max(0, ttlMs) });
      return () => void sessions.delete(key);
    },
    audit,
    async readAuditLog(opts = {}) {
      const limit = Math.max(1, Math.min(opts.limit ?? 500, 10_000));
      const file = options.auditFile;
      if (!file) return ring.slice(-limit);
      await writeChain;
      const out: AuditEntry[] = [];
      for (const f of [`${file}.1`, file]) {
        let text: string;
        try {
          text = await fsp.readFile(f, 'utf8');
        } catch {
          continue;
        }
        for (const line of text.split('\n')) {
          if (!line.trim()) continue;
          try {
            out.push(JSON.parse(line) as AuditEntry);
          } catch {
            /* a torn line from a crash: skip it */
          }
        }
      }
      return out.slice(-limit);
    },
    auditFile: options.auditFile ?? null,
    flush: () => writeChain,
  };
}

/** JSON over the gateway with a timeout; throws on non-2xx. */
export async function fetchJson<T = unknown>(fetch: GatewayFetch, url: string, init: GatewayRequestInit, purpose: NetPurpose): Promise<T> {
  const res = await fetch(url, init, { purpose });
  if (!res.ok) {
    await res.body?.cancel().catch(() => undefined);
    throw Object.assign(new Error(`${init.method ?? 'GET'} ${redactUrl(url)} answered HTTP ${res.status}`), { status: res.status });
  }
  return (await res.json()) as T;
}

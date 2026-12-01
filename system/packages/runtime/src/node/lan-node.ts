/**
 * LAN discovery of inference / development servers — strictly bounded and opt-in.
 *
 * Sources: hosts the operator typed, saved endpoints, an mDNS browse and a TCP connect probe of the
 * machine's own directly attached RFC 1918 subnet(s). The last two only run with LAN mode on, strict
 * offline off and an explicit `consent: true` from the operator; the probe plan (hosts, ports, caps)
 * comes from `planSubnetProbe` and can never contain a public address.
 */
import * as dgram from 'node:dgram';
import * as net from 'node:net';
import * as os from 'node:os';
import {
  unreachableProbe,
  type CandidateSource, type EndpointModel, type EndpointProbeRequest, type EndpointProbeResult, type GatewayFetch,
  type LanCandidate, type LanDiscoveryRequest, type LanDiscoveryResult, type ProbeEndpoint, type PullModel,
} from '../lan';
import {
  LAN_PROBE_LIMITS, MDNS_ADDRESS, MDNS_PORT, MDNS_SERVICE_TYPES, decodeMdnsResponse, encodeMdnsQuery, hostPortOfUrl,
  isInferenceAdvertisement, isRfc1918, mdnsServicesFromRecords, normalizeEndpointInput, planSubnetProbe,
  type MdnsService, type NetInterfaceInfo,
} from '../netclass';
import type { Settings } from '../settings';
import { errMessage } from './exec';
import { NetDeniedError, type NetGateway } from './gateway';

export class LanRefusedError extends Error {
  constructor(readonly code: 'consent_required' | 'lan_disabled' | 'offline', message: string, readonly hint: string) {
    super(message);
    this.name = 'LanRefusedError';
  }
}

// ---------------------------------------------------------------------------------------------
// Primitives
// ---------------------------------------------------------------------------------------------

export type TcpProbe = (host: string, port: number, timeoutMs: number) => Promise<boolean>;

/** True when a TCP connection to host:port is accepted within the timeout. Sends no payload. */
export const tcpProbe: TcpProbe = (host, port, timeoutMs) =>
  new Promise<boolean>((resolve) => {
    const socket = new net.Socket();
    let done = false;
    const finish = (open: boolean) => {
      if (done) return;
      done = true;
      socket.destroy();
      resolve(open);
    };
    socket.setTimeout(timeoutMs, () => finish(false));
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
    socket.connect({ host, port });
  });

export async function runPool<T, R>(items: T[], concurrency: number, fn: (item: T) => Promise<R>, signal?: AbortSignal): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    for (;;) {
      const i = next++;
      if (i >= items.length || signal?.aborted) return;
      out[i] = await fn(items[i]!);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, items.length)) }, worker));
  return out;
}

export function localInterfaces(): NetInterfaceInfo[] {
  const out: NetInterfaceInfo[] = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const i of list ?? []) out.push({ name, address: i.address, netmask: i.netmask, family: i.family, internal: i.internal });
  }
  return out;
}

export type MdnsBrowse = (opts: { timeoutMs: number; serviceTypes: readonly string[] }) => Promise<MdnsService[]>;

/**
 * One-shot DNS-SD browse without dependencies: a PTR query sent from an ephemeral UDP port to
 * 224.0.0.251:5353. Responders answer such "legacy unicast" queries directly to the sender (RFC 6762
 * §6.7), so no multicast group membership is needed. Best effort: a firewall may drop the answers.
 */
export const mdnsBrowse: MdnsBrowse = ({ timeoutMs, serviceTypes }) =>
  new Promise<MdnsService[]>((resolve) => {
    const records: ReturnType<typeof decodeMdnsResponse> = [];
    let socket: dgram.Socket;
    try {
      socket = dgram.createSocket({ type: 'udp4', reuseAddr: false });
    } catch {
      resolve([]);
      return;
    }
    let closed = false;
    const finish = () => {
      if (closed) return;
      closed = true;
      try {
        socket.close();
      } catch {
        /* already closed */
      }
      resolve(mdnsServicesFromRecords(records, serviceTypes));
    };
    socket.on('error', finish);
    socket.on('message', (msg) => {
      // Only link-local / private senders are considered; anything else is dropped.
      records.push(...decodeMdnsResponse(new Uint8Array(msg.buffer, msg.byteOffset, msg.byteLength)));
    });
    socket.bind(0, () => {
      try {
        const query = encodeMdnsQuery(serviceTypes);
        socket.send(query, MDNS_PORT, MDNS_ADDRESS, (err) => {
          if (err) finish();
        });
      } catch {
        finish();
      }
    });
    setTimeout(finish, timeoutMs).unref?.();
  });

// ---------------------------------------------------------------------------------------------
// Built-in basic endpoint probe (used when @fm1box/agent does not inject its own)
// ---------------------------------------------------------------------------------------------

interface Got { status: number; json: unknown; text: string; server: string | null; ms: number }

/**
 * Identifies Ollama, llama.cpp `llama-server`, vLLM and generic OpenAI-compatible servers with the
 * detection rules from docs/discovery/models-and-providers.md §4. It reads what the servers report
 * about themselves; it does not send a generation request, so tool calling / vision stay `null`
 * wherever the server does not declare them (vLLM, generic OpenAI-compatible).
 */
export function createBasicEndpointProbe(): ProbeEndpoint {
  return async (req: EndpointProbeRequest): Promise<EndpointProbeResult> => {
    const base = req.baseUrl.replace(/\/+$/, '').replace(/\/v1$/, '');
    const per = Math.max(300, Math.min(req.timeoutMs, 5000));
    let anyAnswer = false;
    let firstLatency: number | null = null;
    let lastError = '';
    const auth: Record<string, string> = req.apiKey ? { authorization: `Bearer ${req.apiKey}` } : {};

    const get = async (p: string, withAuth = false, init: { method?: string; json?: unknown } = {}): Promise<Got | null> => {
      const t0 = Date.now();
      try {
        const res = await req.fetch(`${base}${p}`, { method: init.method ?? 'GET', json: init.json, headers: withAuth ? auth : {}, timeoutMs: per, signal: req.signal }, { purpose: 'lan-probe' });
        const text = (await res.text()).slice(0, 2_000_000);
        const ms = Date.now() - t0;
        anyAnswer = true;
        firstLatency ??= ms;
        let json: unknown = null;
        try {
          json = text ? JSON.parse(text) : null;
        } catch {
          json = null;
        }
        return { status: res.status, json, text, server: res.headers.get('server'), ms };
      } catch (err) {
        if (err instanceof NetDeniedError) throw err;
        lastError = errMessage(err);
        return null;
      }
    };
    const obj = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {});
    const openAiModels = (json: unknown): EndpointModel[] | null => {
      const data = obj(json).data;
      if (!Array.isArray(data)) return null;
      return data.map((m) => {
        const r = obj(m);
        const meta = obj(r.meta);
        const ctx = typeof r.max_model_len === 'number' ? r.max_model_len : typeof meta.n_ctx_train === 'number' ? meta.n_ctx_train : null;
        return { id: typeof r.id === 'string' ? r.id : '(unnamed)', contextLength: ctx };
      });
    };
    const result = (r: Partial<EndpointProbeResult> & Pick<EndpointProbeResult, 'state' | 'serverType' | 'detail'>): EndpointProbeResult => ({
      serverVersion: null, authRequired: null, models: [], api: { native: false, openaiCompatible: null }, toolCalling: null, vision: null, latencyMs: firstLatency, ...r,
    });

    try {
      // 1. Ollama: /api/version answers JSON {version}.
      const ver = await get('/api/version');
      if (ver && ver.status === 200 && typeof obj(ver.json).version === 'string') {
        const tags = await get('/api/tags');
        const list = Array.isArray(obj(tags?.json).models) ? (obj(tags!.json).models as unknown[]) : [];
        const models: EndpointModel[] = [];
        for (const m of list.slice(0, 64)) {
          const name = obj(m).name ?? obj(m).model;
          if (typeof name !== 'string') continue;
          const model: EndpointModel = { id: name };
          if (models.length < 12) {
            const show = await get('/api/show', false, { method: 'POST', json: { model: name } });
            const caps = obj(show?.json).capabilities;
            if (Array.isArray(caps)) model.capabilities = caps.filter((c): c is string => typeof c === 'string');
            const info = obj(obj(show?.json).model_info);
            const ctxKey = Object.keys(info).find((k) => k.endsWith('.context_length'));
            if (ctxKey && typeof info[ctxKey] === 'number') model.contextLength = info[ctxKey] as number;
          }
          models.push(model);
        }
        const declared = models.filter((m) => m.capabilities);
        return result({
          state: 'reachable', serverType: 'ollama', serverVersion: obj(ver.json).version as string, authRequired: false, models,
          api: { native: true, openaiCompatible: true },
          toolCalling: declared.length ? declared.some((m) => m.capabilities!.includes('tools')) : null,
          vision: declared.length ? declared.some((m) => m.capabilities!.includes('vision')) : null,
          detail: `Ollama ${obj(ver.json).version} with ${models.length} model(s)${models.length ? '' : ' — pull a model before using it'}.`,
        });
      }

      // 2. llama.cpp llama-server: Server header, /props or /health {"status":"ok"}.
      const health = await get('/health');
      const props = await get('/props', true);
      const isLlamaCpp = /llama\.cpp/i.test(health?.server ?? props?.server ?? ver?.server ?? '') || (props?.status === 200 && 'default_generation_settings' in obj(props.json));
      if (isLlamaCpp) {
        const v1 = await get('/v1/models', true);
        if (props?.status === 401 || v1?.status === 401) {
          return result({ state: 'unauthorized', serverType: 'llamacpp', authRequired: true, api: { native: true, openaiCompatible: true }, detail: req.apiKey ? 'llama-server rejected the stored API key.' : 'llama-server requires an API key.' });
        }
        const p = obj(props?.json);
        const caps = obj(p.chat_template_caps);
        const modal = obj(p.modalities);
        return result({
          state: health?.status === 503 ? 'incompatible' : 'reachable', serverType: 'llamacpp', authRequired: !!req.apiKey ? null : false,
          serverVersion: typeof obj(p.build_info).version === 'string' ? (obj(p.build_info).version as string) : typeof p.build_info === 'string' ? p.build_info : null,
          models: openAiModels(v1?.json) ?? [], api: { native: true, openaiCompatible: true },
          toolCalling: typeof caps.supports_tools === 'boolean' ? caps.supports_tools : typeof caps.supports_tool_calls === 'boolean' ? caps.supports_tool_calls : null,
          vision: typeof modal.vision === 'boolean' ? modal.vision : null,
          detail: health?.status === 503 ? 'llama-server is still loading its model (HTTP 503).' : 'llama.cpp llama-server.',
        });
      }

      // 3. vLLM: /version JSON {version} and /health 200 with an empty body.
      const vllmVersion = await get('/version');
      const v1 = await get('/v1/models', true);
      const looksVllm = vllmVersion?.status === 200 && typeof obj(vllmVersion.json).version === 'string' && health?.status === 200 && health.text.trim() === '';
      if (looksVllm || (Array.isArray(obj(v1?.json).data) && (obj(v1!.json).data as unknown[]).some((m) => obj(m).owned_by === 'vllm'))) {
        if (v1?.status === 401 || v1?.status === 403) {
          return result({ state: 'unauthorized', serverType: 'vllm', serverVersion: obj(vllmVersion?.json).version as string ?? null, authRequired: true, api: { native: false, openaiCompatible: true }, detail: req.apiKey ? 'vLLM rejected the stored API key.' : 'vLLM requires an API key.' });
        }
        const models = openAiModels(v1?.json);
        return result({
          state: models ? 'reachable' : 'incompatible', serverType: 'vllm', serverVersion: typeof obj(vllmVersion?.json).version === 'string' ? (obj(vllmVersion!.json).version as string) : null,
          authRequired: req.apiKey ? null : false, models: models ?? [], api: { native: false, openaiCompatible: models ? true : null },
          detail: models ? 'vLLM. Tool calling depends on its launch flags and is not reported over HTTP: unknown until tested with a tools request.' : `vLLM answered, but /v1/models returned HTTP ${v1?.status ?? 'nothing'}.`,
        });
      }

      // 4. Generic OpenAI-compatible.
      if (v1 && (v1.status === 401 || v1.status === 403)) {
        return result({ state: 'unauthorized', serverType: 'openai-compatible', authRequired: true, api: { native: false, openaiCompatible: null }, detail: req.apiKey ? 'The server rejected the stored API key.' : 'The server requires an API key.' });
      }
      const generic = openAiModels(v1?.json);
      if (v1?.status === 200 && generic) {
        return result({ state: 'reachable', serverType: 'openai-compatible', authRequired: req.apiKey ? null : false, models: generic, api: { native: false, openaiCompatible: true }, detail: 'OpenAI-compatible server (type not identified). Tool calling and vision are unknown until tested.' });
      }
      if (anyAnswer) {
        return result({ state: 'incompatible', serverType: 'unknown', detail: 'Something answers HTTP on this port, but it is not Ollama, llama-server, vLLM or an OpenAI-compatible API.' });
      }
      return unreachableProbe(lastError || 'no answer');
    } catch (err) {
      if (err instanceof NetDeniedError) return unreachableProbe(`blocked by network policy: ${err.decision.reason}`);
      return unreachableProbe(errMessage(err));
    }
  };
}

/** Pull a model through Ollama's /api/pull NDJSON stream (resumable on the Ollama side). */
export function createOllamaPullModel(): PullModel {
  return async ({ model, baseUrl, fetch, signal, onProgress }) => {
    const res = await fetch(`${baseUrl.replace(/\/+$/, '')}/api/pull`, { method: 'POST', json: { model, stream: true }, signal }, { purpose: 'provision' });
    if (!res.ok || !res.body) {
      const text = await res.text().catch(() => '');
      throw new Error(`Ollama refused to pull ${model}: HTTP ${res.status} ${text.slice(0, 200)}`);
    }
    const decoder = new TextDecoder();
    let buffer = '';
    let success = false;
    // Layers download one after another; report the sum so progress never runs backwards.
    const layers = new Map<string, { total: number; completed: number }>();
    const handle = (line: string) => {
      if (!line.trim()) return;
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(line) as Record<string, unknown>;
      } catch {
        return;
      }
      if (typeof msg.error === 'string') throw new Error(`Ollama pull of ${model} failed: ${msg.error}`);
      const status = typeof msg.status === 'string' ? msg.status : '';
      if (status === 'success') success = true;
      if (typeof msg.digest === 'string' && typeof msg.total === 'number') {
        layers.set(msg.digest, { total: msg.total, completed: typeof msg.completed === 'number' ? msg.completed : layers.get(msg.digest)?.completed ?? 0 });
      }
      let total = 0;
      let completed = 0;
      for (const l of layers.values()) {
        total += l.total;
        completed += l.completed;
      }
      onProgress?.({ status, totalBytes: layers.size ? total : null, completedBytes: layers.size ? completed : null });
    };
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let nl: number;
      while ((nl = buffer.indexOf('\n')) >= 0) {
        handle(buffer.slice(0, nl));
        buffer = buffer.slice(nl + 1);
      }
    }
    handle(buffer);
    if (!success) throw new Error(`Ollama pull of ${model} ended without "success"`);
  };
}

// ---------------------------------------------------------------------------------------------
// Discovery
// ---------------------------------------------------------------------------------------------

export interface LanContext {
  getSettings: () => Settings;
  gateway: NetGateway;
  /** From @fm1box/agent; the built-in basic probe is used when absent. */
  probeEndpoint?: ProbeEndpoint;
  getSecret?: (name: string) => Promise<string | null>;
  interfaces?: () => NetInterfaceInfo[];
  tcpProbe?: TcpProbe;
  mdnsBrowse?: MdnsBrowse;
  onProgress?: (phase: string, done: number, total: number) => void;
  signal?: AbortSignal;
  probeTimeoutMs?: number;
}

const SESSION_TTL_MS = 90_000;

export async function discoverLan(request: LanDiscoveryRequest, ctx: LanContext): Promise<LanDiscoveryResult> {
  const t0 = Date.now();
  const settings = ctx.getSettings();
  const consent = request.consent === true;
  const wantsActive = request.subnetProbe === true || request.mdns === true;

  // Active discovery is refused outright unless every precondition holds. Nothing is sent before this.
  if (wantsActive) {
    if (settings.offline) throw new LanRefusedError('offline', 'LAN discovery is blocked: strict offline mode is on', 'Turn off strict offline mode in Settings first.');
    if (!settings.lanEnabled) throw new LanRefusedError('lan_disabled', 'LAN discovery is blocked: LAN services are not enabled', 'Enable LAN services in Settings (or choose the private network profile) first.');
    if (!consent) throw new LanRefusedError('consent_required', 'LAN discovery needs explicit operator consent', 'Confirm the discovery prompt; FM1box never probes a network without it.');
  }

  const probe = ctx.probeEndpoint ?? createBasicEndpointProbe();
  const probedBy: LanCandidate['probedBy'] = ctx.probeEndpoint ? 'agent' : 'basic';
  const refused: LanDiscoveryResult['refused'] = [];
  const wanted = new Map<string, { baseUrl: string; sources: Set<CandidateSource>; providerId: string | null; secretRef: string | null; session: boolean }>();
  const add = (baseUrl: string, source: CandidateSource, extra: { providerId?: string; secretRef?: string | null; session?: boolean } = {}) => {
    const key = baseUrl.toLowerCase();
    const cur = wanted.get(key) ?? { baseUrl, sources: new Set<CandidateSource>(), providerId: null, secretRef: null, session: false };
    cur.sources.add(source);
    cur.providerId ??= extra.providerId ?? null;
    cur.secretRef ??= extra.secretRef ?? null;
    cur.session ||= !!extra.session;
    wanted.set(key, cur);
  };

  // 1. Saved endpoints.
  if (request.includeSaved !== false) {
    for (const p of settings.providers) add(p.baseUrl.replace(/\/+$/, ''), p.source === 'managed' || p.source === 'local' ? 'local' : 'saved', { providerId: p.id, secretRef: p.secretRef });
  }

  // 2. Hosts the operator typed: typing a host is the approval to contact that one host.
  for (const raw of request.manual ?? []) {
    const baseUrl = normalizeEndpointInput(raw);
    if (!baseUrl) {
      refused.push({ subject: raw, reason: 'not a host, host:port or http(s) URL (credentials in URLs are not accepted)' });
      continue;
    }
    add(baseUrl, 'manual', { session: true });
  }

  // 3. mDNS browse (consented).
  const mdns: LanDiscoveryResult['mdns'] = { ran: false, reason: request.mdns === true ? '' : 'not requested', services: 0 };
  if (request.mdns === true) {
    ctx.onProgress?.('mdns', 0, 1);
    ctx.gateway.audit({ purpose: 'lan-probe', method: 'MDNS', url: `mdns://${MDNS_ADDRESS}:${MDNS_PORT}`, host: MDNS_ADDRESS, port: MDNS_PORT, addresses: [MDNS_ADDRESS], class: 'link-local', decision: 'allow', code: 'ok', reason: 'operator-consented DNS-SD browse', note: `PTR ${MDNS_SERVICE_TYPES.join(', ')}` });
    const services = (await (ctx.mdnsBrowse ?? mdnsBrowse)({ timeoutMs: 800, serviceTypes: MDNS_SERVICE_TYPES })).filter(isInferenceAdvertisement);
    mdns.ran = true;
    mdns.services = services.length;
    mdns.reason = services.length ? 'advertisements found' : 'no inference server advertised itself (Ollama, llama.cpp and vLLM do not advertise)';
    for (const s of services) {
      const address = s.addresses.find((a) => isRfc1918(a));
      if (!address || !s.port) {
        refused.push({ subject: s.instance, reason: 'advertised without a private IPv4 address or port' });
        continue;
      }
      add(`http://${address}:${s.port}`, 'mdns', { session: true });
    }
  }

  // 4. Bounded subnet probe (consented).
  const subnet: LanDiscoveryResult['subnet'] = { ran: false, reason: request.subnetProbe === true ? '' : 'not requested', subnets: [], hostsProbed: 0, portsProbed: [], truncated: false, openPorts: 0 };
  if (request.subnetProbe === true) {
    const plan = planSubnetProbe((ctx.interfaces ?? localInterfaces)(), { ports: request.ports });
    refused.push(...plan.refused);
    subnet.subnets = plan.subnets.map((s) => (s.narrowed ? `${s.cidr} (narrowed from ${s.attachedCidr})` : s.cidr));
    subnet.portsProbed = plan.ports;
    subnet.truncated = plan.truncated;
    if (plan.hosts.length === 0 || plan.ports.length === 0) {
      subnet.reason = 'this machine has no directly attached private IPv4 subnet to probe';
    } else {
      const targets: { host: string; port: number }[] = [];
      // Defence in depth: the plan only yields RFC 1918 hosts; anything else is dropped here too.
      for (const host of plan.hosts) if (isRfc1918(host)) for (const port of plan.ports) targets.push({ host, port });
      const probeTcp = ctx.tcpProbe ?? tcpProbe;
      let done = 0;
      const open: { host: string; port: number }[] = [];
      await runPool(targets, LAN_PROBE_LIMITS.concurrency, async (t) => {
        if (await probeTcp(t.host, t.port, LAN_PROBE_LIMITS.perHostTimeoutMs)) open.push(t);
        if (++done % 64 === 0 || done === targets.length) ctx.onProgress?.('subnet-probe', done, targets.length);
      }, ctx.signal);
      subnet.ran = true;
      subnet.hostsProbed = plan.hosts.length;
      subnet.openPorts = open.length;
      subnet.reason = `probed ${plan.hosts.length} host(s) on ports ${plan.ports.join(', ')}`;
      ctx.gateway.audit({
        purpose: 'lan-probe', method: 'TCP-CONNECT', url: `tcp://${plan.subnets.map((s) => s.cidr).join(',')}`, host: plan.subnets.map((s) => s.cidr).join(','), port: 0, addresses: [], class: 'private',
        decision: 'allow', code: 'ok', reason: 'operator-consented bounded subnet probe',
        note: `${plan.hosts.length} hosts x ports ${plan.ports.join('/')}; ${open.length} open: ${open.map((o) => `${o.host}:${o.port}`).join(', ') || 'none'}`,
      });
      for (const o of open) add(`http://${o.host}:${o.port}`, 'subnet-probe', { session: true });
    }
  }

  // 5. Judge every candidate.
  const candidates: LanCandidate[] = [];
  const list = [...wanted.values()];
  let judged = 0;
  ctx.onProgress?.('probe', 0, list.length);
  await runPool(list, 8, async (c) => {
    const hp = hostPortOfUrl(c.baseUrl);
    const sources = [...c.sources];
    try {
      if (!hp) {
        refused.push({ subject: c.baseUrl, reason: 'not an http(s) URL' });
        return;
      }
      const revoke = c.session ? ctx.gateway.grantSession(hp, SESSION_TTL_MS) : null;
      try {
        const check = await ctx.gateway.check(c.baseUrl, 'lan-probe');
        if (check.destination?.cls === 'public' && !c.providerId) {
          refused.push({ subject: c.baseUrl, reason: 'public address: LAN discovery never contacts public ranges' });
          return;
        }
        if (!check.decision.allow) {
          refused.push({ subject: c.baseUrl, reason: check.decision.reason });
          return;
        }
        const apiKey = c.secretRef && ctx.getSecret ? await ctx.getSecret(c.secretRef).catch(() => null) : null;
        let result: EndpointProbeResult;
        try {
          result = await probe({ baseUrl: c.baseUrl, apiKey, timeoutMs: ctx.probeTimeoutMs ?? 4000, signal: ctx.signal, fetch: ctx.gateway.fetch, deep: request.deep });
        } catch (err) {
          result = unreachableProbe(err instanceof NetDeniedError ? `blocked by network policy: ${err.decision.reason}` : errMessage(err));
        }
        candidates.push({ baseUrl: c.baseUrl, host: hp.host, port: hp.port, sources, providerId: c.providerId, probe: result, probedBy });
      } finally {
        revoke?.();
      }
    } finally {
      ctx.onProgress?.('probe', ++judged, list.length);
    }
  }, ctx.signal);

  const rank: Record<string, number> = { reachable: 0, unauthorized: 1, incompatible: 2, offline: 3 };
  candidates.sort((a, b) => rank[a.probe.state]! - rank[b.probe.state]! || a.baseUrl.localeCompare(b.baseUrl));
  return { startedAt: new Date(t0).toISOString(), durationMs: Date.now() - t0, candidates, subnet, mdns, refused };
}

export type { GatewayFetch };

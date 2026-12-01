import { afterEach, describe, expect, it } from 'vitest';
import { unreachableProbe, type EndpointProbeRequest, type EndpointProbeResult } from '../lan';
import { LAN_PROBE_LIMITS, isRfc1918, type MdnsService, type NetInterfaceInfo } from '../netclass';
import type { Settings } from '../settings';
import { LanRefusedError, createBasicEndpointProbe, createOllamaPullModel, discoverLan, runPool, tcpProbe, type LanContext } from './lan-node';
import { json, startServer, testGateway, type TestServer } from './test-helpers';

const servers: TestServer[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => s.close()));
});
const serve = async (...args: Parameters<typeof startServer>) => {
  const s = await startServer(...args);
  servers.push(s);
  return s;
};

const iface = (address: string, netmask: string, name = 'eth0'): NetInterfaceInfo => ({ name, address, netmask, family: 'IPv4', internal: false });
const reachable = (over: Partial<EndpointProbeResult> = {}): EndpointProbeResult => ({
  state: 'reachable', serverType: 'ollama', serverVersion: '0.40.19', authRequired: false, models: [{ id: 'qwen3.5:4b-q4_K_M', capabilities: ['tools', 'vision'] }],
  api: { native: true, openaiCompatible: true }, toolCalling: true, vision: true, latencyMs: 12, detail: 'ok', ...over,
});

interface Harness {
  ctx: LanContext;
  settings: Settings;
  tcpCalls: { host: string; port: number; timeoutMs: number }[];
  probed: string[];
  maxInFlight: () => number;
  gateway: ReturnType<typeof testGateway>['gateway'];
}

function harness(opts: {
  settings?: Partial<Settings>; interfaces?: NetInterfaceInfo[]; open?: string[]; probe?: (req: EndpointProbeRequest) => EndpointProbeResult | Promise<EndpointProbeResult>;
  mdns?: MdnsService[]; hosts?: Record<string, string[]>;
} = {}): Harness {
  const t = testGateway(opts.settings ?? {}, opts.hosts ?? {});
  const tcpCalls: Harness['tcpCalls'] = [];
  const probed: string[] = [];
  let inFlight = 0;
  let max = 0;
  const ctx: LanContext = {
    getSettings: () => t.settings, gateway: t.gateway,
    interfaces: () => opts.interfaces ?? [iface('192.168.1.50', '255.255.255.0')],
    tcpProbe: async (host, port, timeoutMs) => {
      tcpCalls.push({ host, port, timeoutMs });
      max = Math.max(max, ++inFlight);
      await new Promise((r) => setTimeout(r, 1));
      inFlight--;
      return (opts.open ?? []).includes(`${host}:${port}`);
    },
    mdnsBrowse: async () => opts.mdns ?? [],
    probeEndpoint: async (req) => {
      probed.push(req.baseUrl);
      return opts.probe ? opts.probe(req) : reachable();
    },
  };
  return { ctx, settings: t.settings, tcpCalls, probed, maxInFlight: () => max, gateway: t.gateway };
}

describe('LAN discovery is opt-in', () => {
  it('refuses the subnet probe and mDNS without explicit consent, and sends nothing', async () => {
    const h = harness({ settings: { lanEnabled: true } });
    for (const request of [{ subnetProbe: true }, { subnetProbe: true, consent: false }, { mdns: true }, { subnetProbe: true, consent: 'yes' as unknown as boolean }, { subnetProbe: true, consent: 1 as unknown as boolean }]) {
      const err = await discoverLan(request, h.ctx).then(() => null, (e: unknown) => e);
      expect(err).toBeInstanceOf(LanRefusedError);
      expect((err as LanRefusedError).code).toBe('consent_required');
    }
    expect(h.tcpCalls).toEqual([]);
    expect(h.probed).toEqual([]);
    expect(await h.gateway.readAuditLog()).toEqual([]);
  });

  it('refuses when LAN mode is off or strict offline is on, even with consent', async () => {
    const off = harness({ settings: { lanEnabled: false } });
    await expect(discoverLan({ subnetProbe: true, consent: true }, off.ctx)).rejects.toMatchObject({ code: 'lan_disabled' });
    const offline = harness({ settings: { lanEnabled: true, offline: true } });
    await expect(discoverLan({ subnetProbe: true, mdns: true, consent: true }, offline.ctx)).rejects.toMatchObject({ code: 'offline' });
    expect(off.tcpCalls.length + offline.tcpCalls.length).toBe(0);
  });

  it('without consent only saved and typed endpoints are checked; the network is not swept', async () => {
    const h = harness({ settings: { lanEnabled: true, providers: [{ id: 'spark', kind: 'ollama', label: '', baseUrl: 'http://192.168.1.20:11434', source: 'manual', approved: true, secretRef: null, addedAt: null, lastProbe: null }] } });
    const r = await discoverLan({ manual: ['192.168.1.30:8000'] }, h.ctx);
    expect(h.tcpCalls).toEqual([]);
    expect(r.subnet).toMatchObject({ ran: false, reason: 'not requested', hostsProbed: 0 });
    expect(r.mdns.ran).toBe(false);
    expect(h.probed.sort()).toEqual(['http://192.168.1.20:11434', 'http://192.168.1.30:8000']);
    expect(r.candidates.map((c) => [c.baseUrl, c.sources, c.providerId])).toEqual([
      ['http://192.168.1.20:11434', ['saved'], 'spark'],
      ['http://192.168.1.30:8000', ['manual'], null],
    ]);
  });
});

describe('LAN discovery is bounded', () => {
  it('probes only the own private /24, the fixed ports, with capped concurrency and timeout', async () => {
    const h = harness({
      settings: { lanEnabled: true },
      interfaces: [iface('10.20.30.40', '255.255.0.0'), iface('203.0.113.9', '255.255.255.0', 'wan0'), iface('100.100.5.5', '255.192.0.0', 'tailscale0'), { name: 'lo', address: '127.0.0.1', netmask: '255.0.0.0', family: 'IPv4', internal: true }],
      open: ['10.20.30.7:11434', '10.20.30.99:8000'],
    });
    const r = await discoverLan({ subnetProbe: true, consent: true, includeSaved: false }, h.ctx);

    expect(h.tcpCalls).toHaveLength(253 * LAN_PROBE_LIMITS.ports.length);
    expect(h.tcpCalls.every((c) => isRfc1918(c.host) && c.host.startsWith('10.20.30.'))).toBe(true);
    expect(h.tcpCalls.every((c) => LAN_PROBE_LIMITS.ports.includes(c.port))).toBe(true);
    expect(h.tcpCalls.every((c) => c.timeoutMs <= 400)).toBe(true);
    expect(h.tcpCalls.some((c) => c.host === '10.20.30.40')).toBe(false); // not itself
    expect(new Set(h.tcpCalls.map((c) => c.host)).size).toBeLessThanOrEqual(LAN_PROBE_LIMITS.maxHosts);
    expect(h.maxInFlight()).toBeLessThanOrEqual(LAN_PROBE_LIMITS.concurrency);
    expect(h.maxInFlight()).toBeGreaterThan(1);

    expect(r.subnet).toMatchObject({ ran: true, hostsProbed: 253, portsProbed: [...LAN_PROBE_LIMITS.ports], truncated: false, openPorts: 2, subnets: ['10.20.30.0/24 (narrowed from 10.20.0.0/16)'] });
    expect(r.refused.map((x) => x.subject)).toEqual(['wan0 203.0.113.9', 'tailscale0 100.100.5.5']);
    expect(h.probed.sort()).toEqual(['http://10.20.30.7:11434', 'http://10.20.30.99:8000']); // only open ports get an HTTP probe
    expect(r.candidates.every((c) => c.sources.includes('subnet-probe') && c.probedBy === 'agent')).toBe(true);

    // the sweep is on record, including what answered
    const audit = await h.gateway.readAuditLog();
    const sweep = audit.find((e) => e.method === 'TCP-CONNECT')!;
    expect(sweep).toMatchObject({ purpose: 'lan-probe', decision: 'allow', host: '10.20.30.0/24' });
    expect(sweep.note).toContain('253 hosts');
    expect(sweep.note).toContain('10.20.30.7:11434');
    // approval for the probe was temporary: afterwards the hosts are not approved endpoints
    expect((await h.gateway.check('http://10.20.30.7:11434/api/tags', 'inference')).decision).toMatchObject({ allow: false, code: 'lan-not-approved' });
  });

  it('caps the total at 512 hosts across interfaces and ignores ports outside the list', async () => {
    const h = harness({ settings: { lanEnabled: true }, interfaces: [iface('192.168.1.2', '255.255.255.0'), iface('192.168.2.2', '255.255.255.0', 'eth1'), iface('172.16.9.2', '255.255.255.0', 'eth2')] });
    const r = await discoverLan({ subnetProbe: true, consent: true, ports: [11434, 22, 3389] }, h.ctx);
    expect(new Set(h.tcpCalls.map((c) => c.host)).size).toBe(512);
    expect(new Set(h.tcpCalls.map((c) => c.port))).toEqual(new Set([11434]));
    expect(r.subnet).toMatchObject({ truncated: true, hostsProbed: 512, portsProbed: [11434] });
    expect(r.refused.map((x) => x.subject)).toEqual(expect.arrayContaining(['port 22', 'port 3389']));
  });

  it('a machine with only public or no interfaces probes nothing', async () => {
    const h = harness({ settings: { lanEnabled: true }, interfaces: [iface('198.51.100.7', '255.255.255.0', 'wan0')] });
    const r = await discoverLan({ subnetProbe: true, consent: true }, h.ctx);
    expect(h.tcpCalls).toEqual([]);
    expect(r.subnet).toMatchObject({ ran: false, hostsProbed: 0 });
    expect(r.subnet.reason).toContain('no directly attached private IPv4 subnet');
  });

  it('never contacts public addresses: typed public hosts and public mDNS answers are refused', async () => {
    const h = harness({
      settings: { lanEnabled: true }, hosts: { 'api.example.com': ['93.184.216.34'], 'gpu.lan': ['192.168.1.77'] },
      mdns: [
        { instance: 'Evil._ollama._tcp.local', serviceType: '_ollama._tcp.local', host: 'evil.local', port: 11434, addresses: ['8.8.8.8'], txt: [] },
        { instance: 'Good._ollama._tcp.local', serviceType: '_ollama._tcp.local', host: 'good.local', port: 11434, addresses: ['192.168.1.88'], txt: [] },
        { instance: 'Printer._http._tcp.local', serviceType: '_http._tcp.local', host: 'printer.local', port: 631, addresses: ['192.168.1.9'], txt: [] },
      ],
    });
    const r = await discoverLan({ consent: true, mdns: true, manual: ['8.8.8.8:11434', 'https://api.example.com/v1', 'gpu.lan', 'http://user:pw@192.168.1.5:8000', '   '] }, h.ctx);
    expect(h.probed.sort()).toEqual(['http://192.168.1.88:11434', 'http://gpu.lan:11434']);
    const refused = Object.fromEntries(r.refused.map((x) => [x.subject, x.reason]));
    expect(refused['http://8.8.8.8:11434']).toContain('public address');
    expect(refused['https://api.example.com/v1']).toContain('public address');
    expect(refused['Evil._ollama._tcp.local']).toContain('private IPv4');
    expect(refused['http://user:pw@192.168.1.5:8000']).toContain('credentials');
    expect(r.mdns).toMatchObject({ ran: true, services: 2 }); // the printer is not an inference advertisement
    expect(r.candidates.find((c) => c.baseUrl === 'http://192.168.1.88:11434')!.sources).toEqual(['mdns']);
  });

  it('typed private hosts need LAN mode; loopback always works', async () => {
    const h = harness({ settings: { lanEnabled: false } });
    const r = await discoverLan({ manual: ['192.168.1.30:8000', '127.0.0.1:11434'] }, h.ctx);
    expect(h.probed).toEqual(['http://127.0.0.1:11434']);
    expect(r.refused).toEqual([{ subject: 'http://192.168.1.30:8000', reason: expect.stringContaining('LAN services are not enabled') }]);
  });
});

describe('LAN discovery reports states distinctly', () => {
  it('reachable, unauthorized, incompatible and offline are separate outcomes, best first', async () => {
    const byHost: Record<string, EndpointProbeResult> = {
      'http://192.168.1.10:11434': reachable(),
      'http://192.168.1.11:8000': reachable({ state: 'unauthorized', serverType: 'vllm', authRequired: true, models: [], toolCalling: null, vision: null, detail: 'vLLM requires an API key.' }),
      'http://192.168.1.12:8080': reachable({ state: 'incompatible', serverType: 'unknown', models: [], detail: 'not an inference API' }),
    };
    const h = harness({ settings: { lanEnabled: true }, probe: (req) => { if (req.baseUrl.includes('.13:')) throw new Error('connect ETIMEDOUT'); return byHost[req.baseUrl]!; } });
    const r = await discoverLan({ manual: ['192.168.1.13:1234', '192.168.1.12:8080', '192.168.1.11:8000', '192.168.1.10'] }, h.ctx);
    expect(r.candidates.map((c) => [c.host, c.port, c.probe.state])).toEqual([
      ['192.168.1.10', 11434, 'reachable'], ['192.168.1.11', 8000, 'unauthorized'], ['192.168.1.12', 8080, 'incompatible'], ['192.168.1.13', 1234, 'offline'],
    ]);
    expect(r.candidates[3]!.probe.detail).toContain('ETIMEDOUT');
    expect(r.candidates[1]!.probe.authRequired).toBe(true);
  });

  it('passes the stored credential of a saved endpoint to the probe, never anything else', async () => {
    const seen: (string | null | undefined)[] = [];
    const h = harness({
      settings: { lanEnabled: true, providers: [{ id: 'vllm', kind: 'vllm', label: '', baseUrl: 'http://192.168.1.11:8000', source: 'manual', approved: true, secretRef: 'provider:vllm:apiKey', addedAt: null, lastProbe: null }] },
      probe: (req) => { seen.push(req.apiKey); return reachable(); },
    });
    h.ctx.getSecret = async (name) => (name === 'provider:vllm:apiKey' ? 'key-123' : null);
    await discoverLan({ manual: ['192.168.1.12:8000'] }, h.ctx);
    expect(seen.sort()).toEqual(['key-123', null]);
  });
});

describe('built-in basic endpoint probe', () => {
  const probe = createBasicEndpointProbe();
  const run = (baseUrl: string, apiKey?: string) => probe({ baseUrl, apiKey, timeoutMs: 2000, fetch: testGateway().gateway.fetch });

  it('identifies Ollama and reads per-model capabilities', async () => {
    const s = await serve((req, res, body) => {
      if (req.url === '/api/version') return json(res, 200, { version: '0.40.19' });
      if (req.url === '/api/tags') return json(res, 200, { models: [{ name: 'qwen3.5:4b-q4_K_M' }, { name: 'nomic-embed-text:v1.5' }] });
      if (req.url === '/api/show') {
        const model = (JSON.parse(body) as { model: string }).model;
        return json(res, 200, model.startsWith('qwen') ? { capabilities: ['completion', 'tools', 'vision', 'thinking'], model_info: { 'qwen35.context_length': 262144 } } : { capabilities: ['embedding'] });
      }
      res.writeHead(404).end();
    });
    const r = await run(s.url);
    expect(r).toMatchObject({ state: 'reachable', serverType: 'ollama', serverVersion: '0.40.19', authRequired: false, toolCalling: true, vision: true, api: { native: true, openaiCompatible: true } });
    expect(r.models).toEqual([{ id: 'qwen3.5:4b-q4_K_M', capabilities: ['completion', 'tools', 'vision', 'thinking'], contextLength: 262144 }, { id: 'nomic-embed-text:v1.5', capabilities: ['embedding'] }]);
    expect(r.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it('identifies llama-server, with and without an API key', async () => {
    const s = await serve((req, res) => {
      const authed = req.headers.authorization === 'Bearer good';
      const h = { server: 'llama.cpp' };
      if (req.url === '/health') return json(res, 200, { status: 'ok' }, h);
      if (req.url === '/props') return authed ? json(res, 200, { default_generation_settings: { n_ctx: 8192 }, build_info: 'b5000', chat_template_caps: { supports_tools: true }, modalities: { vision: false } }, h) : json(res, 401, { error: { message: 'Invalid API Key' } }, h);
      if (req.url === '/v1/models') return authed ? json(res, 200, { object: 'list', data: [{ id: 'qwen', owned_by: 'llamacpp', meta: { n_ctx_train: 40960 } }] }, h) : json(res, 401, {}, h);
      json(res, 404, {}, h);
    });
    expect(await run(s.url)).toMatchObject({ state: 'unauthorized', serverType: 'llamacpp', authRequired: true });
    expect(await run(s.url, 'good')).toMatchObject({ state: 'reachable', serverType: 'llamacpp', serverVersion: 'b5000', toolCalling: true, vision: false, models: [{ id: 'qwen', contextLength: 40960 }] });
  });

  it('identifies vLLM and leaves tool calling unknown', async () => {
    const s = await serve((req, res) => {
      if (req.url === '/version') return json(res, 200, { version: '0.34.0' });
      if (req.url === '/health') return void res.writeHead(200).end();
      if (req.url === '/v1/models') return json(res, 200, { object: 'list', data: [{ id: 'Qwen/Qwen3-8B', owned_by: 'vllm', max_model_len: 32768 }] });
      res.writeHead(404).end();
    });
    const r = await run(s.url);
    expect(r).toMatchObject({ state: 'reachable', serverType: 'vllm', serverVersion: '0.34.0', toolCalling: null, vision: null, models: [{ id: 'Qwen/Qwen3-8B', contextLength: 32768 }] });
    expect(r.detail).toContain('unknown until tested');
  });

  it('generic OpenAI-compatible, unauthorized, incompatible and offline are told apart', async () => {
    const generic = await serve((req, res) => (req.url === '/v1/models' ? json(res, 200, { object: 'list', data: [{ id: 'm1', owned_by: 'someone' }] }) : void res.writeHead(404).end()));
    expect(await run(`${generic.url}/v1`)).toMatchObject({ state: 'reachable', serverType: 'openai-compatible', toolCalling: null });
    const locked = await serve((req, res) => (req.url === '/v1/models' ? json(res, 401, { error: 'no key' }) : void res.writeHead(404).end()));
    expect(await run(locked.url)).toMatchObject({ state: 'unauthorized', serverType: 'openai-compatible', authRequired: true });
    const web = await serve((_req, res) => void res.writeHead(200, { 'content-type': 'text/html' }).end('<html>router admin</html>'));
    expect(await run(web.url)).toMatchObject({ state: 'incompatible', serverType: 'unknown' });
    const closed = await serve((_req, res) => void res.end());
    await closed.close();
    expect(await run(closed.url)).toMatchObject({ state: 'offline', serverType: 'unknown', latencyMs: null });
    // blocked by policy is reported, not thrown
    const blocked = await probe({ baseUrl: 'http://192.168.77.1:11434', timeoutMs: 500, fetch: testGateway().gateway.fetch });
    expect(blocked.state).toBe('offline');
    expect(blocked.detail).toContain('blocked by network policy');
    expect(unreachableProbe('x')).toMatchObject({ state: 'offline', detail: 'x' });
  });
});

describe('primitives', () => {
  it('tcpProbe reports open and closed loopback ports within the timeout', async () => {
    const s = await serve((_req, res) => void res.end('ok'));
    expect(await tcpProbe('127.0.0.1', s.port, 400)).toBe(true);
    await s.close();
    const t0 = Date.now();
    expect(await tcpProbe('127.0.0.1', s.port, 400)).toBe(false);
    expect(Date.now() - t0).toBeLessThan(1500);
  });

  it('runPool keeps order and respects the concurrency cap', async () => {
    let inFlight = 0;
    let max = 0;
    const out = await runPool([5, 4, 3, 2, 1, 0], 2, async (n) => {
      max = Math.max(max, ++inFlight);
      await new Promise((r) => setTimeout(r, n));
      inFlight--;
      return n * 2;
    });
    expect(out).toEqual([10, 8, 6, 4, 2, 0]);
    expect(max).toBe(2);
  });

  it('pulls a model through /api/pull and sums layer progress', async () => {
    const s = await serve((req, res, body) => {
      if (req.url !== '/api/pull') return void res.writeHead(404).end();
      const { model } = JSON.parse(body) as { model: string };
      res.writeHead(200, { 'content-type': 'application/x-ndjson' });
      if (model === 'broken:1b') return void res.end(`${JSON.stringify({ status: 'pulling manifest' })}\n${JSON.stringify({ error: 'pull model manifest: file does not exist' })}\n`);
      const lines = [
        { status: 'pulling manifest' }, { status: 'pulling aaa', digest: 'sha256:aaa', total: 1000 }, { status: 'pulling aaa', digest: 'sha256:aaa', total: 1000, completed: 600 },
        { status: 'pulling aaa', digest: 'sha256:aaa', total: 1000, completed: 1000 }, { status: 'pulling bbb', digest: 'sha256:bbb', total: 500, completed: 500 },
        { status: 'verifying sha256 digest' }, { status: 'writing manifest' }, { status: 'success' },
      ];
      res.end(lines.map((l) => JSON.stringify(l)).join('\n'));
    });
    const pull = createOllamaPullModel();
    const progress: [number | null, number | null][] = [];
    await pull({ model: 'qwen3.5:4b-q4_K_M', baseUrl: s.url, fetch: testGateway().gateway.fetch, onProgress: (p) => progress.push([p.completedBytes, p.totalBytes]) });
    expect(progress[0]).toEqual([null, null]);
    expect(progress).toContainEqual([600, 1000]);
    expect(progress.at(-1)).toEqual([1500, 1500]);
    expect(JSON.parse(s.requests[0]!.body)).toEqual({ model: 'qwen3.5:4b-q4_K_M', stream: true });
    await expect(pull({ model: 'broken:1b', baseUrl: s.url, fetch: testGateway().gateway.fetch })).rejects.toThrow(/file does not exist/);
  });
});

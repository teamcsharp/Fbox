import { promises as fsp } from 'node:fs';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AuditEntry } from '../services';
import { NetDeniedError, fetchJson } from './gateway';
import { json, ownPrivateIpv4, removeDir, startServer, tempDir, testGateway, type TestServer } from './test-helpers';

let server: TestServer;
let other: TestServer;
let dir: string;

beforeEach(async () => {
  dir = await tempDir();
  other = await startServer((req, res) => json(res, 200, { landed: req.url, auth: req.headers.authorization ?? null }));
  server = await startServer((req, res, body) => {
    const u = new URL(req.url ?? '/', 'http://x');
    if (u.pathname === '/hello') return json(res, 200, { hello: 'world', method: req.method, body });
    if (u.pathname === '/to-private') return void res.writeHead(302, { location: 'http://10.255.255.1:9/secret' }).end();
    if (u.pathname === '/to-public') return void res.writeHead(307, { location: 'https://93.184.216.34/v1/chat/completions' }).end();
    if (u.pathname === '/to-name') return void res.writeHead(302, { location: 'http://gpu.lan:11434/api/version' }).end();
    if (u.pathname === '/to-other') return void res.writeHead(302, { location: `${other.url}/landed` }).end();
    if (u.pathname === '/relative') return void res.writeHead(301, { location: '/hello?x=1' }).end();
    if (u.pathname === '/loop') return void res.writeHead(302, { location: '/loop' }).end();
    if (u.pathname === '/slow') return void setTimeout(() => json(res, 200, {}), 2000);
    if (u.pathname === '/nocontent') return void res.writeHead(204).end();
    if (u.pathname === '/truncated') {
      // Announces 100 kB, sends 60 kB, then closes the connection.
      res.writeHead(200, { 'content-length': '100000' });
      return void res.write(Buffer.alloc(60_000, 7), () => req.socket.end());
    }
    res.writeHead(404).end('nope');
  });
});
afterEach(async () => {
  await server.close();
  await other.close();
  await removeDir(dir);
});

const denied = async (p: Promise<unknown>): Promise<NetDeniedError> => {
  const err = await p.then(() => null, (e: unknown) => e);
  expect(err).toBeInstanceOf(NetDeniedError);
  return err as NetDeniedError;
};

describe('net gateway: offline enforcement', () => {
  it('allows loopback in strict offline and records it', async () => {
    const { gateway } = testGateway({ offline: true });
    const res = await gateway.fetch(`${server.url}/hello`, { method: 'POST', json: { a: 1 } }, { purpose: 'service-health' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ hello: 'world', method: 'POST', body: '{"a":1}' });
    const [entry] = await gateway.readAuditLog();
    expect(entry).toMatchObject({ purpose: 'service-health', method: 'POST', host: '127.0.0.1', port: server.port, class: 'loopback', decision: 'allow', code: 'ok', status: 200, addresses: ['127.0.0.1'] });
    // "localhost" is loopback by definition and is not sent to a resolver
    const viaName = await gateway.fetch(`http://localhost:${server.port}/hello`, {}, { purpose: 'other' });
    expect(viaName.status).toBe(200);
    await viaName.body?.cancel();
  });

  it('strict offline denies public and private IPs without connecting, and never resolves a hostname', async () => {
    const { gateway, resolved } = testGateway({ offline: true, lanEnabled: true, providers: [{ id: 'spark', kind: 'ollama', label: '', baseUrl: 'http://10.89.1.246:11434', source: 'manual', approved: true, secretRef: null, addedAt: null, lastProbe: null }] }, { 'github.com': ['140.82.112.3'] });
    expect((await denied(gateway.fetch('https://140.82.112.3/x', {}, { purpose: 'provision' }))).code).toBe('offline');
    expect((await denied(gateway.fetch('http://10.89.1.246:11434/api/tags', {}, { purpose: 'inference' }))).code).toBe('offline');
    expect((await denied(gateway.fetch('http://[2606:4700:4700::1111]/', {}, { purpose: 'other' }))).code).toBe('offline');
    expect((await denied(gateway.fetch('https://github.com/ollama/ollama/releases', {}, { purpose: 'provision' }))).code).toBe('offline');
    expect(resolved).toEqual([]); // a DNS query is itself an external transmission
    const log = await gateway.readAuditLog();
    expect(log.map((e) => e.decision)).toEqual(['deny', 'deny', 'deny', 'deny']);
    expect(log[3]).toMatchObject({ host: 'github.com', class: 'unresolved', code: 'offline', addresses: [] });
  });

  it('turning offline off allows public destinations again (decision only; nothing is sent here)', async () => {
    const t = testGateway({ offline: true }, { 'github.com': ['140.82.112.3'] });
    expect((await t.gateway.check('https://github.com/x', 'provision')).decision).toMatchObject({ allow: false, code: 'offline' });
    t.settings.offline = false;
    const check = await t.gateway.check('https://github.com/x', 'provision');
    expect(check.decision.allow).toBe(true);
    expect(check.destination).toMatchObject({ host: 'github.com', port: 443, cls: 'public', addresses: ['140.82.112.3'] });
    // never a cloud fallback for inference
    expect((await t.gateway.check('https://github.com/v1/chat/completions', 'inference')).decision).toMatchObject({ allow: false, code: 'cloud-inference-not-configured' });
  });

  it('rejects non-http schemes, unparseable URLs and unroutable addresses', async () => {
    const { gateway } = testGateway();
    expect((await denied(gateway.fetch('file:///etc/passwd'))).code).toBe('unsupported-scheme');
    expect((await denied(gateway.fetch('ftp://127.0.0.1/x'))).code).toBe('unsupported-scheme');
    expect((await denied(gateway.fetch('not a url'))).code).toBe('invalid-destination');
    expect((await denied(gateway.fetch('http://0.0.0.0:11434/'))).code).toBe('invalid-destination');
    expect((await denied(gateway.fetch('http://224.0.0.251/'))).code).toBe('invalid-destination');
  });
});

describe('net gateway: hostnames are resolved, then classified', () => {
  it('a name resolving to a private address gets the LAN rules', async () => {
    const t = testGateway({}, { 'gpu.lan': ['192.168.50.7'], 'mixed.example': ['127.0.0.1', '10.0.0.9'] });
    expect((await denied(t.gateway.fetch('http://gpu.lan:11434/api/version', {}, { purpose: 'inference' }))).code).toBe('lan-disabled');
    t.settings.lanEnabled = true;
    expect((await denied(t.gateway.fetch('http://gpu.lan:11434/api/version', {}, { purpose: 'inference' }))).code).toBe('lan-not-approved');
    // one private address makes the whole name private, even if another address is loopback
    expect((await denied(t.gateway.fetch('http://mixed.example/'))).code).toBe('lan-not-approved');
    expect(t.resolved).toEqual(['gpu.lan', 'gpu.lan', 'mixed.example']);
    const log = await t.gateway.readAuditLog();
    expect(log[0]).toMatchObject({ host: 'gpu.lan', class: 'private', addresses: ['192.168.50.7'], decision: 'deny', code: 'lan-disabled' });
    // approving the endpoint (by name, with its port) flips the decision
    t.settings.providers = [{ id: 'gpu', kind: 'ollama', label: '', baseUrl: 'http://gpu.lan:11434', source: 'manual', approved: true, secretRef: null, addedAt: null, lastProbe: null }];
    expect((await t.gateway.check('http://gpu.lan:11434/api/version', 'inference')).decision.allow).toBe(true);
    expect((await t.gateway.check('http://gpu.lan:8000/v1/models', 'inference')).decision).toMatchObject({ allow: false, code: 'lan-not-approved' });
    // an unapproved provider entry does not open the gate
    t.settings.providers = [{ ...t.settings.providers[0]!, approved: false }];
    expect((await t.gateway.check('http://gpu.lan:11434/api/version', 'inference')).decision).toMatchObject({ allow: false, code: 'lan-not-approved' });
  });

  it('connects only to the address it classified (no second DNS lookup)', async () => {
    // "pinned.test" does not exist in DNS: the request can only succeed through the pinned address.
    const t = testGateway({}, { 'pinned.test': ['127.0.0.1'] });
    const res = await t.gateway.fetch(`http://pinned.test:${server.port}/hello`, {}, { purpose: 'other' });
    expect(res.status).toBe(200);
    await res.body?.cancel();
    expect(server.requests.at(-1)!.headers.host).toBe(`pinned.test:${server.port}`);
    expect(t.resolved).toEqual(['pinned.test']);
  });

  it('reports resolver failures as a denial without sending anything', async () => {
    const { gateway } = testGateway();
    const err = await denied(gateway.fetch('http://does-not-exist.invalid/'));
    expect(err.code).toBe('resolve-failed');
  });

  it.skipIf(!ownPrivateIpv4())('reaches an approved private address when LAN mode is on, and session approvals expire', async () => {
    const ip = ownPrivateIpv4()!;
    const lan = await startServer((_req, res) => json(res, 200, { lan: true }), '0.0.0.0');
    try {
      let now = new Date('2026-12-01T00:00:00Z');
      const t = testGateway({ lanEnabled: true }, {}, { now: () => now });
      const url = `http://${ip}:${lan.port}/x`;
      expect((await denied(t.gateway.fetch(url, {}, { purpose: 'lan-probe' }))).code).toBe('lan-not-approved');
      const revoke = t.gateway.grantSession({ host: ip, port: lan.port }, 60_000);
      expect(await fetchJson(t.gateway.fetch, url, {}, 'lan-probe')).toEqual({ lan: true });
      now = new Date('2026-12-01T00:02:00Z'); // past the TTL
      expect((await denied(t.gateway.fetch(url, {}, { purpose: 'lan-probe' }))).code).toBe('lan-not-approved');
      t.gateway.grantSession({ host: ip, port: lan.port }, 60_000);
      revoke();
      expect((await t.gateway.check(url, 'lan-probe')).decision.allow).toBe(false);
      t.settings.lanEnabled = false;
      t.gateway.grantSession({ host: ip, port: lan.port }, 60_000);
      expect((await t.gateway.check(url, 'lan-probe')).decision).toMatchObject({ allow: false, code: 'lan-disabled' });
    } finally {
      await lan.close();
    }
  });
});

describe('net gateway: caller redirect rules', () => {
  it('a redirect refused by the caller is never contacted', async () => {
    const { gateway } = testGateway();
    const err = await denied(gateway.fetch(`${server.url}/to-other`, { allowRedirect: (u) => (u.startsWith(other.url) ? 'host is on the deny list' : null) }, { purpose: 'other' }));
    expect(err.code).toBe('redirect-refused');
    expect(other.requests).toHaveLength(0);
    const log = await gateway.readAuditLog();
    expect(log.at(-1)).toMatchObject({ decision: 'deny', code: 'redirect-refused', reason: 'host is on the deny list' });
    // allowed by the rule → followed as usual
    const ok = await gateway.fetch(`${server.url}/to-other`, { allowRedirect: () => null }, { purpose: 'other' });
    expect(ok.status).toBe(200);
    await ok.body?.cancel();
    expect(other.requests).toHaveLength(1);
  });
});

describe('net gateway: redirects are re-checked', () => {
  it('a redirect from loopback to a private address is blocked at the second hop', async () => {
    const { gateway } = testGateway();
    const err = await denied(gateway.fetch(`${server.url}/to-private`, {}, { purpose: 'other' }));
    expect(err.code).toBe('lan-disabled');
    const log = await gateway.readAuditLog();
    expect(log).toHaveLength(2);
    expect(log[0]).toMatchObject({ class: 'loopback', decision: 'allow', status: 302 });
    expect(log[1]).toMatchObject({ host: '10.255.255.1', port: 9, class: 'private', decision: 'deny', code: 'lan-disabled', redirectedFrom: `${server.url}/to-private` });
  });

  it('a redirect to a public address is blocked in strict offline and for inference', async () => {
    const offline = testGateway({ offline: true });
    expect((await denied(offline.gateway.fetch(`${server.url}/to-public`, {}, { purpose: 'other' }))).code).toBe('offline');
    const online = testGateway();
    expect((await denied(online.gateway.fetch(`${server.url}/to-public`, { method: 'POST', json: {} }, { purpose: 'inference' }))).code).toBe('cloud-inference-not-configured');
    const log = await online.gateway.readAuditLog();
    expect(log[1]).toMatchObject({ host: '93.184.216.34', port: 443, class: 'public', decision: 'deny' });
  });

  it('a redirect to a hostname is resolved and classified before anything is sent', async () => {
    const t = testGateway({}, { 'gpu.lan': ['172.16.4.4'] });
    expect((await denied(t.gateway.fetch(`${server.url}/to-name`))).code).toBe('lan-disabled');
    expect(t.resolved).toEqual(['gpu.lan']);
    const offline = testGateway({ offline: true }, { 'gpu.lan': ['172.16.4.4'] });
    expect((await denied(offline.gateway.fetch(`${server.url}/to-name`))).code).toBe('offline');
    expect(offline.resolved).toEqual([]);
  });

  it('follows same-class redirects, drops credentials across hosts and stops loops', async () => {
    const { gateway } = testGateway();
    const rel = await gateway.fetch(`${server.url}/relative`, {}, { purpose: 'other' });
    expect(await rel.json()).toMatchObject({ hello: 'world' });
    const res = await gateway.fetch(`${server.url}/to-other`, { headers: { Authorization: 'Bearer secret-token' } }, { purpose: 'other' });
    expect(await res.json()).toEqual({ landed: '/landed', auth: null });
    expect(server.requests.at(-1)!.headers.authorization).toBe('Bearer secret-token'); // sent to the host it was meant for only
    expect((await denied(gateway.fetch(`${server.url}/loop`))).code).toBe('too-many-redirects');
  });
});

describe('net gateway: audit log', () => {
  it('writes one JSON line per destination, without query strings or credentials, and survives a reload', async () => {
    const auditFile = path.join(dir, 'logs', 'net-audit.jsonl');
    const a = testGateway({}, {}, { auditFile });
    const ok = await a.gateway.fetch(`${server.url}/hello?token=SECRET123#frag`, { headers: { authorization: 'Bearer SECRET456' } }, { purpose: 'catalog' });
    await ok.body?.cancel();
    await denied(a.gateway.fetch('http://192.168.9.9:8000/v1/models?key=SECRET789', {}, { purpose: 'inference' }));
    a.gateway.audit({ purpose: 'lan-probe', method: 'TCP-CONNECT', url: 'tcp://192.168.1.0/24', host: '192.168.1.0/24', port: 0, addresses: [], class: 'private', decision: 'allow', code: 'ok', reason: 'operator-consented bounded subnet probe', note: '253 hosts' });
    await a.gateway.flush();

    const text = await fsp.readFile(auditFile, 'utf8');
    const lines = text.trim().split('\n').map((l) => JSON.parse(l) as AuditEntry);
    expect(lines).toHaveLength(3);
    expect(text).not.toMatch(/SECRET/);
    expect(lines[0]).toMatchObject({ purpose: 'catalog', url: `${server.url}/hello?…`, decision: 'allow', status: 200 });
    expect(lines[1]).toMatchObject({ purpose: 'inference', url: 'http://192.168.9.9:8000/v1/models?…', decision: 'deny', code: 'lan-disabled' });
    expect(lines[2]).toMatchObject({ method: 'TCP-CONNECT', note: '253 hosts' });
    expect(lines.every((l) => !Number.isNaN(Date.parse(l.at)))).toBe(true);

    // a new gateway instance (app restart) reads the same file; limit returns the newest entries
    const b = testGateway({}, {}, { auditFile });
    expect(await b.gateway.readAuditLog()).toHaveLength(3);
    expect((await b.gateway.readAuditLog({ limit: 1 }))[0]!.method).toBe('TCP-CONNECT');
    // a torn last line (crash mid-write) is skipped, not fatal
    await fsp.appendFile(auditFile, '{"at":"2026-');
    expect(await b.gateway.readAuditLog()).toHaveLength(3);
  });

  it('rotates when the file grows past the cap and still returns both parts', async () => {
    const auditFile = path.join(dir, 'audit.jsonl');
    const { gateway } = testGateway({}, {}, { auditFile, maxAuditBytes: 600 });
    for (let i = 0; i < 12; i++) gateway.audit({ purpose: 'other', method: 'GET', url: `http://127.0.0.1/${i}`, host: '127.0.0.1', port: 80, addresses: ['127.0.0.1'], class: 'loopback', decision: 'allow', code: 'ok', reason: 'loopback' });
    await gateway.flush();
    expect((await fsp.stat(`${auditFile}.1`)).size).toBeGreaterThan(0);
    const all = await gateway.readAuditLog({ limit: 100 });
    expect(all.at(-1)!.url).toBe('http://127.0.0.1/11');
    expect(all.length).toBeGreaterThanOrEqual(6);
  });
});

describe('net gateway: transport', () => {
  it('supports timeouts, cancellation, bodiless statuses and reports connection errors', async () => {
    const { gateway } = testGateway();
    await expect(gateway.fetch(`${server.url}/slow`, { timeoutMs: 80 }, { purpose: 'other' })).rejects.toThrow(/timed out after 80 ms/);
    const controller = new AbortController();
    const p = gateway.fetch(`${server.url}/slow`, { signal: controller.signal }, { purpose: 'other' });
    setTimeout(() => controller.abort(new Error('user cancelled')), 30);
    await expect(p).rejects.toThrow(/user cancelled/);
    const none = await gateway.fetch(`${server.url}/nocontent`, {}, { purpose: 'other' });
    expect(none.status).toBe(204);
    expect(await none.text()).toBe('');
    const closedPort = other.port;
    await other.close();
    await expect(gateway.fetch(`http://127.0.0.1:${closedPort}/x`, { timeoutMs: 3000 }, { purpose: 'other' })).rejects.toThrow(/failed/);
    const log = await gateway.readAuditLog();
    expect(log.at(-1)).toMatchObject({ decision: 'allow', class: 'loopback' });
    expect(log.at(-1)!.error).toBeTruthy(); // allowed, attempted, failed: all three are on record
    await expect(fetchJson(gateway.fetch, `${server.url}/missing`, {}, 'other')).rejects.toThrow(/HTTP 404/);
  });

  it('a connection that closes mid-body delivers every byte it received, then fails (never a silent short body)', async () => {
    const { gateway } = testGateway();
    const res = await gateway.fetch(`${server.url}/truncated`, {}, { purpose: 'provision' });
    expect(res.status).toBe(200);
    const reader = res.body!.getReader();
    let received = 0;
    let failure: unknown = null;
    for (;;) {
      try {
        const { done, value } = await reader.read();
        if (done) break;
        received += value.byteLength;
      } catch (err) {
        failure = err;
        break;
      }
    }
    expect(received).toBe(60_000);
    expect(failure).toBeInstanceOf(Error);
    // the convenience readers reject as well
    const again = await gateway.fetch(`${server.url}/truncated`, {}, { purpose: 'provision' });
    await expect(again.arrayBuffer()).rejects.toThrow();
  });
});

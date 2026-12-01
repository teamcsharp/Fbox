/** Shared helpers for the node-side tests (not exported from the package). */
import { promises as fsp } from 'node:fs';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';
import { defaultSettings, type Settings } from '../settings';
import { createNetGateway, type NetGateway, type NetGatewayOptions } from './gateway';

export interface TestServer {
  url: string;
  port: number;
  requests: { method: string; url: string; headers: http.IncomingHttpHeaders; body: string }[];
  close(): Promise<void>;
}

export type Handler = (req: http.IncomingMessage, res: http.ServerResponse, body: string) => void | Promise<void>;

/** HTTP server on 127.0.0.1 (or `host`) with an ephemeral port. */
export function startServer(handler: Handler, host = '127.0.0.1'): Promise<TestServer> {
  return new Promise((resolve, reject) => {
    const requests: TestServer['requests'] = [];
    const sockets = new Set<import('node:net').Socket>();
    const server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8');
        requests.push({ method: req.method ?? '', url: req.url ?? '', headers: req.headers, body });
        Promise.resolve(handler(req, res, body)).catch((err) => {
          if (!res.headersSent) res.writeHead(500);
          res.end(String(err));
        });
      });
    });
    server.on('connection', (s) => {
      sockets.add(s);
      s.on('close', () => sockets.delete(s));
    });
    server.once('error', reject);
    server.listen(0, host, () => {
      const port = (server.address() as AddressInfo).port;
      resolve({
        url: `http://127.0.0.1:${port}`, port, requests,
        close: () => new Promise<void>((done) => {
          for (const s of sockets) s.destroy();
          server.close(() => done());
        }),
      });
    });
  });
}

export const json = (res: http.ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void => {
  res.writeHead(status, { 'content-type': 'application/json', ...headers });
  res.end(JSON.stringify(body));
};

export async function tempDir(prefix = 'fm1box-runtime-'): Promise<string> {
  return fsp.mkdtemp(path.join(os.tmpdir(), prefix));
}

export async function removeDir(dir: string): Promise<void> {
  await fsp.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => undefined);
}

export interface TestGateway {
  gateway: NetGateway;
  settings: Settings;
  /** Hostnames the fake resolver was asked for. */
  resolved: string[];
}

/** Gateway over mutable settings with a fake resolver (no real DNS in tests). */
export function testGateway(patch: Partial<Settings> = {}, hosts: Record<string, string[]> = {}, extra: Partial<NetGatewayOptions> = {}): TestGateway {
  const settings: Settings = { ...defaultSettings(), ...patch };
  const resolved: string[] = [];
  const gateway = createNetGateway({
    getSettings: () => settings,
    log: () => undefined,
    resolveHost: async (host) => {
      resolved.push(host);
      const a = hosts[host];
      if (!a) throw new Error(`ENOTFOUND ${host}`);
      return a;
    },
    ...extra,
  });
  return { gateway, settings, resolved };
}

export async function waitFor<T>(probe: () => T | undefined | null | false, timeoutMs = 8000, intervalMs = 15): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const v = probe();
    if (v) return v;
    if (Date.now() > deadline) throw new Error(`condition not met within ${timeoutMs} ms`);
    await new Promise((r) => setTimeout(r, intervalMs));
  }
}

/** First RFC 1918 IPv4 address of this machine, if it has one. */
export function ownPrivateIpv4(): string | null {
  for (const list of Object.values(os.networkInterfaces())) {
    for (const i of list ?? []) {
      if (i.family === 'IPv4' && !i.internal && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(i.address)) return i.address;
    }
  }
  return null;
}

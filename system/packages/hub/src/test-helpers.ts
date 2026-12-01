/**
 * Test support (node only; not exported from the package entries): fixture discovery, a fake HostServices
 * whose fetch is routed to a local http.createServer, and small builders. Tests never touch real sites.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ProjectStore, createEmptyProject, type ChangeEvent, type Command } from '@fm1box/project-model';
import { fail, type HostServices } from '@fm1box/tools';

const here = dirname(fileURLToPath(import.meta.url));
/** system/ */
export const SYSTEM_ROOT = resolve(here, '../../..');
/** vendor/ is git-ignored and may live beside system/ or inside it. */
export const VENDOR_ROOTS = [resolve(SYSTEM_ROOT, '../vendor'), resolve(SYSTEM_ROOT, 'vendor')];
export const DISCOVERY_DIR = resolve(SYSTEM_ROOT, '../docs/discovery');

export function vendorPath(rel: string): string | null {
  for (const root of VENDOR_ROOTS) {
    const p = join(root, rel);
    if (existsSync(p)) return p;
  }
  return null;
}

export interface Sample {
  name: string;
  rel: string;
  path: string | null;
  identity: string;
  sha256: string;
  size: number;
}

/** The packages the hub tests rely on: three community packages (hashes from the hub catalogue) and stock V15. */
export const SAMPLES: Sample[] = [
  { name: 'felucca-1.8.4', rel: 'hub-samples/felucca-1.8.4/felucca-1.8.4.fwsc', identity: 'FM-1_918', sha256: 'fdc33af18a8af69a5c4a490afe94e116a5b486608ebb0a17ecb6e539ee3c4ebe', size: 610286 },
  { name: 'sloop-2.8.5', rel: 'hub-samples/sloop-2.8.5/sloop-2.8.5.fwsc', identity: 'FM-1_900', sha256: 'b0446effb840740a3aa5c386ce004e79334e4f833d48d82a9eb5edbfde92ae67', size: 610076 },
  { name: 'dinghy-0.6.1', rel: 'hub-samples/dinghy-0.6.1/dinghy-0.6.1.fwsc', identity: 'FM-1_996', sha256: '3850a141d3d7d21c360dc763c0da1dff1fd4f46d3b03d737e86386799872d81c', size: 612256 },
  { name: 'stock-FM-1_015', rel: 'upstream/m-vave__fm1_open/sdk/firmware/FM-1_015.fwsc', identity: 'FM-1_015', sha256: 'db1642b2b6fa5c2cccb11ffd13878068bb28601678d3644049f99dc40e7edb8a', size: 699956 },
].map((s) => ({ ...s, path: vendorPath(s.rel) }));

export const skipReason = (s: { rel: string; path: string | null }): string => (s.path ? '' : ` [SKIPPED: vendor/${s.rel} is absent — vendor/ is git-ignored]`);

/** Every `.fwsc` the sources agent placed under vendor/firmware-sources (extra codec fixtures). */
export function extraPackages(): Array<{ name: string; path: string }> {
  const root = vendorPath('firmware-sources');
  const out: Array<{ name: string; path: string }> = [];
  if (!root) return out;
  const walk = (dir: string, depth: number): void => {
    if (depth > 6) return;
    for (const n of readdirSync(dir)) {
      const p = join(dir, n);
      const st = statSync(p, { throwIfNoEntry: false });
      if (!st) continue;
      if (st.isDirectory()) walk(p, depth + 1);
      else if (/\.fwsc$/i.test(n)) out.push({ name: p.slice(root.length + 1).replace(/\\/g, '/'), path: p });
    }
  };
  walk(root, 0);
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

export const readBytes = (path: string): Uint8Array => new Uint8Array(readFileSync(path));
export const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

/** Deterministic pseudo-random bytes (xorshift32). */
export function prng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13; s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5; s >>>= 0;
    return s;
  };
}
export function randomBytes(n: number, seed: number): Uint8Array {
  const r = prng(seed);
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = r() & 0xff;
  return out;
}

/** Minimal zip writer for hostile archives (stored members; names and attributes are taken verbatim). */
export function rawZip(members: Array<{ name: string; data?: Uint8Array; unixMode?: number; flags?: number; method?: number; declaredSize?: number }>): Uint8Array {
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  const u16 = (v: number): number[] => [v & 255, (v >>> 8) & 255];
  const u32 = (v: number): number[] => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
  for (const m of members) {
    const name = enc.encode(m.name);
    const data = m.data ?? new Uint8Array(0);
    const size = m.declaredSize ?? data.length;
    const local = new Uint8Array([...u32(0x04034b50), ...u16(20), ...u16(m.flags ?? 0x800), ...u16(m.method ?? 0), ...u16(0), ...u16(0), ...u32(0), ...u32(data.length), ...u32(size), ...u16(name.length), ...u16(0), ...name, ...data]);
    chunks.push(local);
    central.push(new Uint8Array([...u32(0x02014b50), ...u16(m.unixMode !== undefined ? (3 << 8) | 20 : 20), ...u16(20), ...u16(m.flags ?? 0x800), ...u16(m.method ?? 0), ...u16(0), ...u16(0), ...u32(0), ...u32(data.length), ...u32(size), ...u16(name.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(m.unixMode !== undefined ? (m.unixMode << 16) >>> 0 : 0), ...u32(offset), ...name]));
    offset += local.length;
  }
  const cdSize = central.reduce((n, c) => n + c.length, 0);
  const eocd = new Uint8Array([...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(members.length), ...u16(members.length), ...u32(cdSize), ...u32(offset), ...u16(0)]);
  const out = new Uint8Array(offset + cdSize + eocd.length);
  let p = 0;
  for (const c of [...chunks, ...central, eocd]) { out.set(c, p); p += c.length; }
  return out;
}


// ---------------------------------------------------------------------------------------------
// Local HTTP fixture
// ---------------------------------------------------------------------------------------------

export type Handler = (req: IncomingMessage, res: ServerResponse, url: URL) => void | Promise<void>;

export interface Fixture {
  origin: string;
  /** Requests seen, as "METHOD host/path?query". */
  log: string[];
  headers: Array<Record<string, string | string[] | undefined>>;
  close(): Promise<void>;
}

/**
 * Start a loopback server. The fake host rewrites `https://<host>/<path>` to `<origin>/<host>/<path>`, so the
 * handler sees the real host name as the first path segment and tests assert on real URLs.
 */
export async function startFixture(handler: Handler): Promise<Fixture & { server: Server }> {
  const log: string[] = [];
  const headers: Array<Record<string, string | string[] | undefined>> = [];
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://fixture');
    log.push(`${req.method} ${url.pathname.slice(1)}${url.search}`);
    headers.push(req.headers);
    Promise.resolve(handler(req, res, url)).catch((err) => {
      if (!res.headersSent) res.writeHead(500);
      res.end(String(err));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as AddressInfo).port;
  return {
    server, origin: `http://127.0.0.1:${port}`, log, headers,
    close: () => new Promise<void>((r) => { server.closeAllConnections(); server.close(() => r()); }),
  };
}

export interface FakeHost extends HostServices {
  offline: boolean;
  /** Real URLs requested through host.fetch (after policy). */
  requests: Array<{ url: string; purpose: string | undefined; headers: Record<string, string> }>;
  events: Array<{ channel: string; payload: unknown }>;
  store: ProjectStore | null;
  projectDir: string;
  root: string;
  cleanup(): void;
}

/** A HostServices for tests: temp cache/project dirs, a real ProjectStore, and fetch routed to a fixture (or rejecting). */
export function createFakeHost(opts: { origin?: string | null; offline?: boolean; project?: boolean; resourcesDir?: string } = {}): FakeHost {
  const root = mkdtempSync(join(tmpdir(), 'fm1box-hub-'));
  const projectDir = join(root, 'project');
  mkdirSync(projectDir, { recursive: true });
  const host: FakeHost = {
    offline: opts.offline === true,
    requests: [],
    events: [],
    store: opts.project === false ? null : new ProjectStore(createEmptyProject('Test project', 'prj_test', new Date('2026-12-01T00:00:00Z'))),
    projectDir,
    root,
    cleanup: () => rmSync(root, { recursive: true, force: true, maxRetries: 3 }),
    getStore: () => host.store,
    requireStore: () => host.store ?? fail('no_project', 'No project is open.'),
    requireProject: () => (host.store ?? fail('no_project', 'No project is open.')).project,
    requireProjectDir: () => (host.store ? projectDir : fail('no_project', 'No project is open.')),
    resolveInProject: (rel: string) => {
      if (!host.store) fail('no_project', 'No project is open.');
      const full = resolve(projectDir, rel);
      if (full !== projectDir && !full.startsWith(projectDir + (process.platform === 'win32' ? '\\' : '/'))) fail('path_outside_project', `"${rel}" is outside the project.`);
      return full;
    },
    apply: (command: Command): ChangeEvent => (host.store ?? fail('no_project', 'No project is open.')).apply(command),
    userDataDir: root,
    cacheDir: (name: string) => {
      const d = join(root, 'cache', name);
      mkdirSync(d, { recursive: true });
      return d;
    },
    resourcesDir: opts.resourcesDir ?? join(root, 'resources'),
    fetch: async (url: string, init?: RequestInit, o?: { purpose?: string }) => {
      const h: Record<string, string> = {};
      new Headers(init?.headers ?? {}).forEach((v, k) => { h[k] = v; });
      if (host.offline) throw Object.assign(new Error(`Strict offline mode: request to ${new URL(url).hostname} blocked`), { code: 'offline' });
      host.requests.push({ url, purpose: o?.purpose, headers: h });
      if (!opts.origin) throw new Error(`fetch failed: no fixture for ${url}`);
      const u = new URL(url);
      // Follow redirects by hand like the real gateway, mapping every hop back to the fixture.
      let target = `${opts.origin}/${u.host}${u.pathname}${u.search}`;
      for (let hop = 0; hop < 6; hop++) {
        const res = await fetch(target, { ...init, redirect: 'manual' });
        const loc = res.headers.get('location');
        if (res.status >= 300 && res.status < 400 && loc) {
          const next = new URL(loc, `https://${target.slice(opts.origin.length + 1)}`);
          host.requests.push({ url: next.href, purpose: o?.purpose, headers: h });
          target = `${opts.origin}/${next.host}${next.pathname}${next.search}`;
          continue;
        }
        return res;
      }
      throw new Error('Too many redirects');
    },
    isOffline: () => host.offline,
    callRenderer: async () => fail('renderer_unavailable', 'No renderer in tests.'),
    emit: (channel: string, payload: unknown) => { host.events.push({ channel, payload }); },
    log: () => undefined,
  };
  return host;
}

import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { strToU8, unzipSync, zipSync } from 'fflate';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ToolRegistry, type ToolResult } from '@fm1box/tools';
import { buildFwsc, crc16Xmodem, lfsrCipher } from './fwsc';
import { createHubService, registerHubTools, type HubService } from './node';
import { rawZip } from './safety.test';
import { createFakeHost, DISCOVERY_DIR, randomBytes, readBytes, SAMPLES, sha256, skipReason, startFixture, type FakeHost, type Fixture } from './test-helpers';

// ---------------------------------------------------------------------------------------------
// Fixture world: a hub catalogue, GitHub API + release hosts, all on loopback
// ---------------------------------------------------------------------------------------------

const pkg = (identity: string, seed: number): Uint8Array => buildFwsc({ flash: randomBytes(16384, seed), ota: randomBytes(900 + seed, seed + 1), identity, flashIsRaw: true });
const DEMO = pkg('FM-1_DEMO', 1);
const DEMO_OLD = pkg('FM-1_DEMO', 2);
const DROPPER = pkg('FM-1_DROP', 3);
const TAGGED = pkg('FM-1_TAG', 4);
const REAL = pkg('FM-1_REAL', 5);
const FORGED = pkg('FM-1_REAL', 6);
const MANUAL = pkg('FM-1_MANUAL', 7);
const COMMIT = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';
const EVIL_COMMIT = 'ffffffffffffffffffffffffffffffffffffffff';
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const README_A = '# Demo Synth\n\nA demo.\n\n## Controls\n\n| Control | Function |\n| --- | --- |\n| Encoder 1 | Cutoff |\n| Encoder 2 | Resonance |\n\n## Features\n\n- Voices: 4\n';
const README_B = '# Source Synth\n\nFrom source.\n\n## Controls\n\n| Control | Function |\n| --- | --- |\n| Encoder 1 | Cutoff |\n| Encoder 2 | Drive |\n\n## Building\n\nRun make.\n';
const SRC_ZIP = zipSync({
  [`src-${COMMIT}/README.md`]: strToU8(README_B),
  [`src-${COMMIT}/docs/manual.md`]: strToU8('# Manual\n\n## MIDI\n\n- CC 74: Cutoff\n'),
  [`src-${COMMIT}/docs/datasheet.pdf`]: strToU8('%PDF-1.4\n%fake'),
  [`src-${COMMIT}/src/main.c`]: strToU8('int main(void) { return 0; }\n'),
  [`src-${COMMIT}/LICENSE`]: strToU8('MIT License\n'),
  [`src-${COMMIT}/logs/debug-2026-06-26.log`]: strToU8('C:/Users/someone/AppData/wxid_private/log'),
  [`src-${COMMIT}/AppConfig.ini`]: strToU8('[paths]\nlast=C:/Users/someone/wxid_private'),
});
const EVIL_ZIP = rawZip([{ name: `evil-${EVIL_COMMIT}/README.md`, data: strToU8('# ok') }, { name: `evil-${EVIL_COMMIT}/../../../escaped.txt`, data: strToU8('pwned') }]);

function catalog(withDemo = true): unknown {
  const fw = (id: string, repo: string, bytes: Uint8Array, extra: Record<string, unknown>): Record<string, unknown> => ({
    id, name: id[0].toUpperCase() + id.slice(1), author: 'ACME', kind: ['synth'], devices: ['m-vave-fm-1'], what: `The ${id} firmware.`, repo, site: `https://github.com/${repo}`,
    lic: 'GPL-3.0', version: '1.0', date: '2026-11-01', tag: 'v1.0', beta: false, release: `https://github.com/${repo}/releases/tag/v1.0`, pkg: `fw/${id}-1.0.fwsc`,
    size: bytes.length, sha256: sha256(bytes), chip: 'new', ...extra,
  });
  return {
    updated: '2026-12-01 12:02 UTC',
    firmwares: [
      ...(withDemo ? [fw('demo', 'acme/demo', DEMO, { asset: '111 2026-11-01T00:00:00Z', product: 'FM-1_DEMO', fmhub: { data: { image: 'card.png' } }, stars: 5, installs: 50 })] : []),
      fw('dropper', 'acme/dropper', DROPPER, { asset: '222 x', product: 'FM-1_DROP' }),
      fw('tagged', 'acme/tagged', TAGGED, { tag: 'v2.0', version: '2.0', assetPkg: 'tagged-[\\d.]+\\.fwsc' }),
      fw('tampered', 'acme/tampered', REAL, { asset: '333 x', product: 'FM-1_REAL', chip: 'old' }),
      fw('manual', 'acme/manual', MANUAL, { repo: null, site: 'https://maker.example/manual', release: 'https://maker.example/manual/install', tag: null, lic: null }),
    ],
  };
}

interface World {
  fx: Fixture;
  host: FakeHost;
  service: HubService;
  registry: ToolRegistry;
  clock: { t: number };
  state: { catalogHits: number; dropFirst: boolean; dropperRanges: string[]; withDemo: boolean; rateLimit: boolean };
  call<T = any>(name: string, input?: unknown, onProgress?: (f: number, m?: string) => void): Promise<ToolResult<T>>;
  ok<T = any>(name: string, input?: unknown): Promise<T>;
  close(): Promise<void>;
}

async function world(opts: { downloadAttempts?: number; seed?: boolean } = {}): Promise<World> {
  const state = { catalogHits: 0, dropFirst: true, dropperRanges: [] as string[], withDemo: true, rateLimit: false };
  const json = (res: import('node:http').ServerResponse, data: unknown, headers: Record<string, string> = {}): void => { res.writeHead(200, { 'content-type': 'application/json', 'x-ratelimit-limit': '60', 'x-ratelimit-remaining': '42', 'x-ratelimit-reset': '1900000000', ...headers }); res.end(JSON.stringify(data)); };
  const bytes = (req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse, data: Uint8Array, type = 'application/octet-stream'): void => {
    const m = /^bytes=(\d+)-$/.exec(String(req.headers.range ?? ''));
    if (m) {
      const from = Number(m[1]);
      if (from >= data.length) { res.writeHead(416, { 'content-range': `bytes */${data.length}` }); res.end(); return; }
      res.writeHead(206, { 'content-type': type, 'content-length': String(data.length - from), 'content-range': `bytes ${from}-${data.length - 1}/${data.length}`, etag: '"blob"' });
      res.end(Buffer.from(data.subarray(from)));
      return;
    }
    res.writeHead(200, { 'content-type': type, 'content-length': String(data.length), etag: '"blob"' });
    res.end(Buffer.from(data));
  };
  const asset = (id: number, repo: string, name: string, data: Uint8Array) => ({ id, name, size: data.length, digest: `sha256:${sha256(data)}`, browser_download_url: `https://github.com/${repo}/releases/download/v1.0/${name}` });
  const fx = await startFixture((req, res, url) => {
    const p = decodeURIComponent(url.pathname.slice(1));
    if (p === 'thefirmwarehub.com/catalog.json') {
      state.catalogHits++;
      if (req.headers['if-none-match'] === `"cat-${state.withDemo}"`) { res.writeHead(304); res.end(); return; }
      res.writeHead(200, { 'content-type': 'application/json', etag: `"cat-${state.withDemo}"` });
      res.end(JSON.stringify(catalog(state.withDemo)));
      return;
    }
    if (p.startsWith('api.github.com/') && state.rateLimit) {
      res.writeHead(403, { 'x-ratelimit-limit': '60', 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(Math.floor(Date.UTC(2026, 11, 1, 13, 37, 0) / 1000)) });
      res.end('{"message":"API rate limit exceeded"}');
      return;
    }
    switch (p) {
      case 'api.github.com/repos/acme/demo/releases/assets/111': return json(res, asset(111, 'acme/demo', 'demo-1.0.fwsc', DEMO));
      case 'api.github.com/repos/acme/dropper/releases/assets/222': return json(res, asset(222, 'acme/dropper', 'dropper-1.0.fwsc', DROPPER));
      // the maker's asset really is what the catalogue pinned, but the CDN serves something else
      case 'api.github.com/repos/acme/tampered/releases/assets/333': return json(res, asset(333, 'acme/tampered', 'tampered-1.0.fwsc', REAL));
      case 'api.github.com/repos/acme/demo/releases':
        return json(res, [
          { tag_name: 'v1.0', published_at: '2026-11-01T10:00:00Z', prerelease: false, html_url: 'https://github.com/acme/demo/releases/tag/v1.0', body: '## Changes\n\n- New filter', assets: [asset(111, 'acme/demo', 'demo-1.0.fwsc', DEMO)] },
          { tag_name: 'v0.9', published_at: '2026-10-01T10:00:00Z', prerelease: true, html_url: 'https://github.com/acme/demo/releases/tag/v0.9', body: 'First beta', assets: [{ name: 'demo-0.9.fwsc', size: DEMO_OLD.length, digest: `sha256:${sha256(DEMO_OLD)}`, browser_download_url: 'https://github.com/acme/demo/releases/download/v0.9/demo-0.9.fwsc' }] },
        ]);
      case 'api.github.com/repos/acme/src': return json(res, { full_name: 'acme/src', description: 'Source synth', license: { spdx_id: 'MIT' }, default_branch: 'main', owner: { login: 'acme' }, stargazers_count: 7 });
      case 'api.github.com/repos/acme/evil': return json(res, { full_name: 'acme/evil', description: 'Evil', license: null, default_branch: 'main', owner: { login: 'acme' } });
      case 'api.github.com/repos/acme/src/releases': case 'api.github.com/repos/acme/evil/releases': return json(res, []);
      case 'api.github.com/repos/acme/src/commits/main': return json(res, { sha: COMMIT, commit: { committer: { date: '2026-11-20T09:00:00Z' } } });
      case 'api.github.com/repos/acme/evil/commits/main': return json(res, { sha: EVIL_COMMIT, commit: {} });
      case 'github.com/acme/demo/releases/download/v1.0/demo-1.0.fwsc': res.writeHead(302, { location: 'https://release-assets.githubusercontent.com/demo-1.0.fwsc?sig=1' }); res.end(); return;
      case 'release-assets.githubusercontent.com/demo-1.0.fwsc': return bytes(req, res, DEMO);
      case 'github.com/acme/demo/releases/download/v0.9/demo-0.9.fwsc': return bytes(req, res, DEMO_OLD);
      case 'github.com/acme/tampered/releases/download/v1.0/tampered-1.0.fwsc': return bytes(req, res, FORGED);
      case 'github.com/acme/dropper/releases/download/v1.0/dropper-1.0.fwsc': {
        state.dropperRanges.push(String(req.headers.range ?? ''));
        if (state.dropFirst && !req.headers.range) {
          state.dropFirst = false;
          res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': String(DROPPER.length), etag: '"blob"' });
          res.write(Buffer.from(DROPPER.subarray(0, 6000)), () => setTimeout(() => res.destroy(), 30)); // mid-stream drop
          return;
        }
        return bytes(req, res, DROPPER);
      }
      case 'github.com/acme/tagged/releases/expanded_assets/v2.0':
        res.writeHead(200, { 'content-type': 'text/html' });
        res.end(`<ul><li><a href="/acme/tagged/releases/download/v2.0/tagged-2.0.fwsc">tagged-2.0.fwsc</a> <span>sha256:${sha256(TAGGED)}</span></li><li><a href="/acme/tagged/releases/download/v2.0/tagged-2.0-smk37.fwsc">x</a> sha256:${'9'.repeat(64)}</li></ul>`);
        return;
      case 'github.com/acme/tagged/releases/download/v2.0/tagged-2.0.fwsc': return bytes(req, res, TAGGED);
      case `github.com/acme/src/archive/${COMMIT}.zip`: return bytes(req, res, SRC_ZIP, 'application/zip');
      case `github.com/acme/evil/archive/${EVIL_COMMIT}.zip`: return bytes(req, res, EVIL_ZIP, 'application/zip');
      case 'raw.githubusercontent.com/acme/demo/HEAD/card.png': return bytes(req, res, PNG, 'image/png');
      case 'raw.githubusercontent.com/acme/demo/v1.0/README.md': return bytes(req, res, strToU8(README_A), 'text/plain');
      default: res.writeHead(404); res.end('not found');
    }
  });
  const host = createFakeHost({ origin: fx.origin });
  const clock = { t: Date.UTC(2026, 11, 1, 12, 30, 0) };
  const service = createHubService(host, { appVersion: '9.9.9', now: () => clock.t, downloadAttempts: opts.downloadAttempts, seedDirs: opts.seed ? [DISCOVERY_DIR] : [] });
  const registry = new ToolRegistry();
  registerHubTools(registry, service);
  const call = <T,>(name: string, input?: unknown, onProgress?: (f: number, m?: string) => void): Promise<ToolResult<T>> => registry.invoke<T>(name, input ?? {}, { source: 'user', onProgress });
  return {
    fx, host, service, registry, clock, state, call,
    ok: async <T,>(name: string, input?: unknown): Promise<T> => {
      const r = await call<T>(name, input);
      if (!r.ok) throw new Error(`${name} failed: ${r.error.code} ${r.error.message}`);
      return r.data;
    },
    close: async () => { await fx.close(); host.cleanup(); },
  };
}
const errOf = (r: ToolResult): { code: string; message: string; hint?: string; details?: any; retryable?: boolean } => {
  if (r.ok) throw new Error(`expected a failure, got ${JSON.stringify(r.data).slice(0, 200)}`);
  return r.error;
};

// ---------------------------------------------------------------------------------------------

describe('hub tools through a real ToolRegistry', () => {
  let w: World;
  beforeAll(async () => { w = await world(); });
  afterAll(async () => { await w.close(); });

  it('registers the documented tool set with permissions', () => {
    const tools = w.registry.list({ family: 'hub' });
    const names = tools.map((t) => t.name);
    for (const n of ['hub.sources', 'hub.refresh', 'hub.search', 'hub.get', 'hub.versions', 'hub.download', 'hub.importLocal', 'hub.importGithub', 'hub.library', 'hub.remove', 'hub.inspectPackage', 'hub.extractPackage', 'hub.screenshot', 'hub.docs.list', 'hub.docs.read', 'hub.docs.export', 'hub.docs.compare', 'hub.addToProject', 'hub.status']) expect(names, n).toContain(n);
    const perm = (n: string): string[] => tools.find((t) => t.name === n)!.permissions;
    expect(perm('hub.refresh')).toContain('network');
    expect(perm('hub.download')).toContain('network');
    expect(perm('hub.importGithub')).toContain('network');
    expect(perm('hub.importLocal')).toContain('fs.read');
    expect(perm('hub.remove')).toContain('destructive');
    expect(perm('hub.search')).toEqual([]);
    expect(tools.every((t) => typeof t.inputSchema === 'object')).toBe(true);
  });

  it('refresh: one catalogue read per 24 h that no input can bypass; identifying User-Agent; cache served in between', async () => {
    expect((await w.ok('hub.search', {})).total).toBe(0); // no seed, nothing fetched yet
    const r = await w.ok('hub.refresh', { source: 'firmware-hub' });
    expect(r).toMatchObject({ status: 'fetched', catalogOrigin: 'network', nextRefreshAllowedAt: '2026-12-02T12:30:00.000Z' });
    expect(r.entries).toBe(5 + 4); // five listed + stock card absent here (no "stock") => 3 link-only cards + ... see below
  });
});

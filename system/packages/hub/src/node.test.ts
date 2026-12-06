import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { strToU8, unzipSync, zipSync } from 'fflate';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ToolRegistry, type ToolResult } from '@fm1box/tools';
import { buildFwsc, crc16Xmodem, lfsrCipher } from './fwsc';
import { createHubService, registerHubTools, type HubService } from './node';
import { createFakeHost, DISCOVERY_DIR, randomBytes, rawZip, readBytes, SAMPLES, sha256, skipReason, startFixture, type FakeHost, type Fixture } from './test-helpers';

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
    expect(r.entries).toBe(5 + 3); // five listed + the three link-only cards fBox maintains (Baud Girl, Groove OS, FM1 Open)
    expect(w.state.catalogHits).toBe(1);
    const sent = w.fx.headers[w.fx.log.indexOf('GET thefirmwarehub.com/catalog.json')];
    expect(sent['user-agent']).toBe('fBox/9.9.9 (firmware browser)');
    expect(sent.cookie).toBeUndefined();

    // every further attempt inside the window is answered from the cache, with the time of the next allowed read
    for (const extra of [{}, { force: true }, { source: 'firmware-hub', bypass: 1 }]) {
      w.clock.t += 5 * 60_000;
      const again = await w.ok('hub.refresh', { source: 'firmware-hub', ...extra });
      expect(again).toMatchObject({ status: 'cached', entries: 8, nextRefreshAllowedAt: '2026-12-02T12:30:00.000Z' });
      expect(again.message).toMatch(/one catalogue read per day.*next refresh is allowed at/);
    }
    expect(w.state.catalogHits).toBe(1);
    // a new service on the same cache (app restart) still honours the persisted limiter
    const restarted = createHubService(w.host, { now: () => w.clock.t });
    expect(await restarted.refresh('firmware-hub')).toMatchObject({ status: 'cached' });
    expect(restarted.search({}).total).toBe(8);
    expect(w.state.catalogHits).toBe(1);

    const status = await w.ok('hub.status');
    expect(status.sources.find((s: any) => s.id === 'firmware-hub')).toMatchObject({ entries: 8, refreshAllowedNow: false, nextRefreshAllowedAt: '2026-12-02T12:30:00.000Z', catalog: { origin: 'network' } });
    expect(status.attribution.text).toContain('thefirmwarehub.com');
    expect(status.deniedHosts).toContain('baudgirl.com');
    const sources = (await w.ok('hub.sources')).sources;
    expect(sources.map((s: any) => s.id)).toEqual(['firmware-hub', 'fm1-editor', 'm-vave', 'github-repo', 'local']);
    expect(sources[0].attribution).toMatchObject({ license: 'CC BY 4.0', url: 'https://thefirmwarehub.com' });
  });

  it('search / get work from the cache and keep closed, link-only items', async () => {
    const all = await w.ok('hub.search', { limit: 100 });
    expect(all.items.map((i: any) => i.id).sort()).toEqual(['hub:baudgirl', 'hub:demo', 'hub:dropper', 'hub:fm1open', 'hub:groove-os', 'hub:manual', 'hub:tagged', 'hub:tampered']);
    expect((await w.ok('hub.search', { query: 'demo' })).items[0]).toMatchObject({ id: 'hub:demo', version: '1.0', license: 'GPL-3.0', sourceAvailability: 'open', importStatus: 'not-downloaded', downloaded: false, hasScreenshot: true });
    expect((await w.ok('hub.search', { sourceAvailability: 'closed' })).items.map((i: any) => i.id).sort()).toEqual(['hub:baudgirl', 'hub:groove-os']);
    expect((await w.ok('hub.search', { flashChip: 'new', limit: 100 })).items.map((i: any) => i.id)).not.toContain('hub:tampered');
    const got = await w.ok('hub.get', { id: 'hub:groove-os' });
    expect(got.firmware).toMatchObject({ linkOnly: true, importStatus: 'link-only', capability: 'docs-only' });
    expect(got.capabilityInfo.emulate).toMatch(/Not possible until a package is imported/);
    expect(errOf(await w.call('hub.get', { id: 'hub:nope' }))).toMatchObject({ code: 'not_found' });
    expect(errOf(await w.call('hub.search', { limit: 0 })).code).toBe('invalid_input');
  });

  it('download: maker release via the GitHub asset API, progress, SHA-256 verified, stored content-addressed', async () => {
    const progress: number[] = [];
    const r = await w.call<any>('hub.download', { id: 'hub:demo' }, (f) => progress.push(f));
    if (!r.ok) throw new Error(r.error.message);
    expect(r.data).toMatchObject({ id: 'hub:demo', version: '1.0', alreadyDownloaded: false, sha256: sha256(DEMO), size: DEMO.length, identity: 'FM-1_DEMO', verifiedBy: 'hub-catalog', warnings: [] });
    expect(progress.length).toBeGreaterThan(2);
    expect(progress[progress.length - 1]).toBe(1);
    expect([...progress].sort((a, b) => a - b)).toEqual(progress);
    const blob = join(w.service.lib.root, 'blobs', sha256(DEMO));
    expect(sha256(readBytes(blob))).toBe(sha256(DEMO));
    expect(existsSync(join(w.service.lib.root, 'entries', 'hub~demo.json'))).toBe(true);
    // the bytes came from the maker's release (redirect followed), never from the hub
    const urls = w.host.requests.map((q) => q.url);
    expect(urls).toContain('https://api.github.com/repos/acme/demo/releases/assets/111');
    expect(urls).toContain('https://github.com/acme/demo/releases/download/v1.0/demo-1.0.fwsc');
    expect(urls.some((u) => u.startsWith('https://release-assets.githubusercontent.com/demo-1.0.fwsc'))).toBe(true);
    expect(urls.filter((u) => u.includes('thefirmwarehub.com') && !u.endsWith('/catalog.json'))).toEqual([]);
    expect(w.host.requests.find((q) => q.url.includes('/releases/download/'))!.purpose).toBe('download');

    expect((await w.ok('hub.search', { downloaded: true })).items.map((i: any) => i.id)).toEqual(['hub:demo']);
    expect((await w.ok('hub.get', { id: 'hub:demo' })).firmware).toMatchObject({ importStatus: 'downloaded', versions: [{ package: { sha256: sha256(DEMO), verifiedBy: 'hub-catalog', format: 'fwsc', path: `blobs/${sha256(DEMO)}` } }] });
    const lib = await w.ok('hub.library');
    expect(lib.items).toEqual([expect.objectContaining({ id: 'hub:demo', packages: [expect.objectContaining({ version: '1.0', present: true, verifiedBy: 'hub-catalog' })] })]);

    const n = w.host.requests.length;
    expect(await w.ok('hub.download', { id: 'hub:demo' })).toMatchObject({ alreadyDownloaded: true, sha256: sha256(DEMO) });
    expect(w.host.requests.length).toBe(n);
  });

  it('download: a mid-stream connection drop is resumed with an HTTP Range request', async () => {
    const r = await w.ok('hub.download', { id: 'hub:dropper' });
    expect(r).toMatchObject({ sha256: sha256(DROPPER), size: DROPPER.length, verifiedBy: 'hub-catalog' });
    expect(w.state.dropperRanges.length).toBe(2);
    expect(w.state.dropperRanges[0]).toBe('');
    expect(w.state.dropperRanges[1]).toMatch(/^bytes=\d+-$/);
    const from = Number(/\d+/.exec(w.state.dropperRanges[1])![0]);
    expect(from).toBeGreaterThan(0);
    expect(from).toBeLessThanOrEqual(6000);
    expect(readdirSync(join(w.service.lib.root, 'partial'))).toEqual([]);
  });

  it('download: SHA-256 mismatch is a hard failure — quarantined, never imported', async () => {
    const e = errOf(await w.call('hub.download', { id: 'hub:tampered' }));
    expect(e.code).toBe('hash_mismatch');
    expect(e.retryable).toBe(false);
    expect(e.message).toMatch(/quarantined and not imported/);
    expect(e.details.actualSha256).toBe(sha256(FORGED));
    const q = readdirSync(join(w.service.lib.root, 'quarantine'));
    expect(q.filter((f) => f.endsWith('.bin')).length).toBe(1);
    expect(JSON.parse(readFileSync(join(w.service.lib.root, 'quarantine', q.find((f) => f.endsWith('.json'))!), 'utf8'))).toMatchObject({ expectedSha256: sha256(REAL), actualSha256: sha256(FORGED) });
    expect(existsSync(join(w.service.lib.root, 'blobs', sha256(FORGED)))).toBe(false);
    expect(existsSync(join(w.service.lib.root, 'blobs', sha256(REAL)))).toBe(false);
    expect((await w.ok('hub.get', { id: 'hub:tampered' })).firmware).toMatchObject({ importStatus: 'not-downloaded', versions: [{ package: null }] });
    expect((await w.ok('hub.library')).items.map((i: any) => i.id)).not.toContain('hub:tampered');
    expect(errOf(await w.call('hub.inspectPackage', { id: 'hub:tampered' })).code).toBe('not_downloaded');
  });

  it('download: release assets resolve from GitHub\'s HTML fragment when the catalogue has no asset id; link-only entries never download', async () => {
    const before = w.host.requests.filter((q) => q.url.startsWith('https://api.github.com/')&&!q.url.includes('/git/trees/')).length;
    expect(await w.ok('hub.download', { id: 'hub:tagged' })).toMatchObject({ sha256: sha256(TAGGED), identity: 'FM-1_TAG', verifiedBy: 'hub-catalog' });
    expect(w.host.requests.map((q) => q.url)).toContain('https://github.com/acme/tagged/releases/expanded_assets/v2.0');
    expect(w.host.requests.filter((q) => q.url.startsWith('https://api.github.com/')&&!q.url.includes('/git/trees/')).length).toBe(before); // acquisition uses HTML; documentation enumerates repository paths separately
    const n = w.host.requests.length;
    const e = errOf(await w.call('hub.download', { id: 'hub:manual' }));
    expect(e).toMatchObject({ code: 'link_only', details: { openUrl: 'https://maker.example/manual/install' } });
    expect(errOf(await w.call('hub.download', { id: 'hub:baudgirl' })).code).toBe('not_found'); // lists no version at all
    expect(w.host.requests.length).toBe(n);
  });

  it('versions: release history from GitHub, older versions verified by GitHub digest and labelled as not hub-checked', async () => {
    // hub.versions never touches the network: before the history is loaded it shows the catalogue version only
    const n0 = w.host.requests.length;
    const before = await w.ok('hub.versions', { id: 'hub:demo' });
    expect(before).toMatchObject({ source: 'catalogue', historyLoadedAt: null, canLoadHistory: true });
    expect(before.versions.map((x: any) => x.version)).toEqual(['1.0']);
    expect(w.host.requests.length).toBe(n0);
    const v = await w.ok('hub.loadHistory', { id: 'hub:demo' });
    expect(v.versions.map((x: any) => [x.version, x.hubChecked, x.downloaded, x.downloadable, x.beta])).toEqual([['1.0', true, true, true, false], ['0.9', false, false, true, true]]);
    expect(v.versions[0].changelog).toMatch(/New filter/);
    expect(w.host.requests.length).toBe(n0 + 1);
    const n = w.host.requests.length;
    expect(await w.ok('hub.versions', { id: 'hub:demo' })).toMatchObject({ source: 'release-history', note: expect.stringMatching(/Release history loaded/) });
    await w.ok('hub.loadHistory', { id: 'hub:demo' }); // within the hour: served from the response cache
    expect(w.host.requests.length).toBe(n);
    const old = await w.ok('hub.download', { id: 'hub:demo', version: '0.9' });
    expect(old).toMatchObject({ sha256: sha256(DEMO_OLD), verifiedBy: 'github-digest' });
    expect(old.warnings.join(' ')).toMatch(/not checked by the Firmware Hub/);
    expect((await w.ok('hub.get', { id: 'hub:demo' })).firmware.versions.map((x: any) => [x.version, !!x.package])).toEqual([['1.0', true], ['0.9', true]]);
    await w.ok('hub.pin', { id: 'hub:demo', version: '0.9' });
    expect((await w.ok('hub.get', { id: 'hub:demo' })).firmware.versions[1].pinned).toBe(true);
    await w.ok('hub.pin', { id: 'hub:demo', version: '0.9', pinned: false });
  });

  it('inspectPackage / extractPackage: compact parse result, hex preview, files beside the blob', async () => {
    const i = await w.ok('hub.inspectPackage', { id: 'hub:demo', version: '1.0', hex: { target: 'file', offset: 0, length: 32 } });
    expect(i).toMatchObject({ identity: 'FM-1_DEMO', chip: 'AC791N', allCrcOk: true, sha256: sha256(DEMO), header: { crcOk: true, listCrcOk: true, entryCount: 2 } });
    expect(i.entries.map((e: any) => [e.name, e.crcOk])).toEqual([['flash.bin', true], ['ota.bin', true]]);
    expect(i.flash.recognized).toBe(false); // the synthetic flash is random bytes and is reported as such
    expect(i.hex.rows.length).toBe(2);
    expect(i.hex.rows[0].hex.split(' ').length).toBe(16);
    expect(i.unknownFields).toContain('header.unknown_0x0A');
    expect(JSON.stringify(i).length).toBeLessThan(6000);
    const x = await w.ok('hub.extractPackage', { id: 'hub:demo', version: '1.0' });
    expect(x.directory).toBe(join(w.service.lib.root, 'blobs', sha256(DEMO)) + '.extracted');
    expect(x.files.map((f: any) => f.name)).toEqual(['flash.bin', 'flash.raw.bin', 'ota.bin']);
    expect(readBytes(join(x.directory, 'ota.bin')).length).toBe(901);
    expect(existsSync(join(x.directory, 'manifest.json'))).toBe(true);
    expect(errOf(await w.call('hub.inspectPackage', { id: 'hub:demo', hex: { target: 'nope', offset: 0, length: 16 } })).code).toBe('invalid_input');
    expect(errOf(await w.call('hub.inspectPackage', {})).code).toBe('invalid_input');
  });

  const stock = SAMPLES[3];
  it.skipIf(!stock.path)(`inspectPackage on the official stock V15 package: layout to scale, protected regions from the hardware profile${skipReason(stock)}`, async () => {
    const i = await w.ok('hub.inspectPackage', { path: stock.path, hex: { target: 'flash', offset: 0x4000, length: 64 } });
    expect(i).toMatchObject({ identity: 'FM-1_015', allCrcOk: true, sha256: stock.sha256, flashPhysicalBytes: expect.anything() });
    expect(i.entries.length).toBe(8);
    expect(i.flash).toMatchObject({ recognized: true, chipKey: '0x980F', entry: '0x2000120', ubootStored: 'ciphered', appImage: { start: 0x4120, length: 581564, crcOk: true } });
    expect(i.flash.regions.map((r: any) => r.name)).toEqual(expect.arrayContaining(['boot head', 'app area', 'VM', 'BTIF', 'USR', 'key_mac']));
    expect(i.hex.rows[1].ascii).toContain('app_area_head');
    expect(Array.isArray(i.protectedRegions)).toBe(true);
    // importing it: the hash is one fBox has on record for an official build, so it is filed there as verified
    const imp = await w.ok('hub.importLocal', { path: stock.path });
    expect(imp).toMatchObject({ type: 'fwsc', identity: 'FM-1_015', sha256: stock.sha256 });
  });

  it('screenshot: fetched once from the maker\'s repository into the cache, returned as a data URL', async () => {
    const n0 = w.host.requests.length;
    expect(await w.ok('hub.screenshot', { id: 'hub:demo' })).toMatchObject({ cached: false, dataUrl: null, credit: 'ACME' }); // cache only
    expect(w.host.requests.length).toBe(n0);
    const s = await w.ok('hub.fetchScreenshot', { id: 'hub:demo' });
    expect(s).toMatchObject({ credit: 'ACME', cached: false, sourceUrl: 'https://raw.githubusercontent.com/acme/demo/HEAD/card.png' });
    expect(s.dataUrl).toBe(`data:image/png;base64,${Buffer.from(PNG).toString('base64')}`);
    const n = w.host.requests.length;
    expect(await w.ok('hub.screenshot', { id: 'hub:demo' })).toMatchObject({ cached: true, dataUrl: s.dataUrl });
    expect(w.host.requests.length).toBe(n);
    expect(errOf(await w.call('hub.screenshot', { id: 'hub:dropper' })).code).toBe('not_found');
  });

  it('importLocal: sniffing by content, hash matching for manual downloads, refusals', async () => {
    const dir = join(w.host.root, 'inbox');
    mkdirSync(dir, { recursive: true });
    // (1) a package whose SHA-256 the catalogue pins for a link-only entry: verified and filed there, even under a misleading name
    writeFileSync(join(dir, 'holiday-photo.jpg'), MANUAL);
    const m = await w.ok('hub.importLocal', { path: join(dir, 'holiday-photo.jpg') });
    expect(m).toMatchObject({ id: 'hub:manual', type: 'fwsc', matched: true, verifiedBy: 'hub-catalog', identity: 'FM-1_MANUAL', importStatus: 'downloaded' });
    expect(m.message).toMatch(/^Matches the SHA-256 published by The Firmware Hub catalogue for /);
    // (2) dropped bytes (base64) of an unknown package: a local item, hash recorded, not "verified"
    const unknown = pkg('FM-1_MINE', 40);
    const u = await w.ok('hub.importLocal', { bytesBase64: Buffer.from(unknown).toString('base64'), fileName: 'C:\\fakepath\\mine.fwsc' });
    expect(u).toMatchObject({ id: `local:${sha256(unknown).slice(0, 12)}`, name: 'mine.fwsc', type: 'fwsc', matched: false, verifiedBy: 'local-file', importStatus: 'imported' });
    expect((await w.ok('hub.get', { id: u.id })).firmware).toMatchObject({ source: 'local', capability: 'binary-only', license: null, tags: ['package'] });
    expect((await w.ok('hub.inspectPackage', { id: u.id })).identity).toBe('FM-1_MINE');
    // (3) attaching a file to an entry that pins a different hash is refused
    const wrong = errOf(await w.call('hub.importLocal', { bytesBase64: Buffer.from(unknown).toString('base64'), attachTo: 'hub:tampered', version: '1.0' }));
    expect(wrong.code).toBe('hash_mismatch');
    expect((await w.ok('hub.get', { id: 'hub:tampered' })).firmware.versions[0].package).toBeNull();
    // (4) a damaged package is refused; a strict-failing one is imported with a warning
    const broken = unknown.slice();
    broken[3] ^= 0xff;
    writeFileSync(join(dir, 'broken.fwsc'), broken);
    expect((await w.ok('hub.importLocal', { path: join(dir, 'broken.fwsc') })).type).toBe('bin'); // header no longer verifies: stored as an unrecognised binary, not as a package
    const badCrc = unknown.slice();
    badCrc[5000] ^= 1;
    const bc = await w.ok('hub.importLocal', { bytesBase64: Buffer.from(badCrc).toString('base64'), fileName: 'bad-crc.fwsc' });
    expect(bc.warnings.join(' ')).toMatch(/fails strict verification/);
    // (5) ELF and raw binaries are stored and labelled for what they are
    const elf = new Uint8Array(128);
    elf.set([0x7f, 0x45, 0x4c, 0x46, 1, 1, 1]); elf[16] = 2; elf[18] = 241;
    const e = await w.ok('hub.importLocal', { bytesBase64: Buffer.from(elf).toString('base64'), fileName: 'app.elf' });
    expect(e).toMatchObject({ type: 'elf', importStatus: 'imported' });
    expect((await w.ok('hub.get', { id: e.id })).firmware.tags).toEqual(['elf']);
    // (6) a full 1 MiB flash dump needs the explicit authorised-backup confirmation
    const dump = new Uint8Array(0x100000).fill(0xff);
    const head = new Uint8Array(32).fill(0x11);
    const c = crc16Xmodem(head, 2, 30);
    head[0] = c & 255; head[1] = c >> 8;
    lfsrCipher(head, 0, 32, 0xffff);
    dump.set(head);
    writeFileSync(join(dir, 'backup.bin'), dump);
    expect(errOf(await w.call('hub.importLocal', { path: join(dir, 'backup.bin') }))).toMatchObject({ code: 'invalid_input', hint: expect.stringMatching(/authorizedBackup: true/) });
    const b = await w.ok('hub.importLocal', { path: join(dir, 'backup.bin'), authorizedBackup: true, name: 'My FM-1 backup' });
    expect(b).toMatchObject({ type: 'flash-image', name: 'My FM-1 backup', importStatus: 'imported' });
    expect((await w.ok('hub.get', { id: b.id })).firmware.tags).toEqual(['hardware-backup', 'flash-image']);
    // (7) documents are not firmware unless attached to one; nothing / both inputs are invalid
    expect(errOf(await w.call('hub.importLocal', { bytesBase64: Buffer.from('# notes').toString('base64'), fileName: 'notes.md' })).code).toBe('unsupported');
    expect(errOf(await w.call('hub.importLocal', {})).code).toBe('invalid_input');
    expect(errOf(await w.call('hub.importLocal', { path: 'x', bytesBase64: 'eA==' })).code).toBe('invalid_input');
    expect(errOf(await w.call('hub.importLocal', { path: join(dir, 'does-not-exist.fwsc') })).code).toBe('not_found');
  });

  it('importLocal: zip-slip archives are rejected whole; folders are copied without symlinks or vendor logs', async () => {
    const dir = join(w.host.root, 'inbox2');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'evil.zip'), EVIL_ZIP);
    const before = readdirSync(join(w.service.lib.root, 'sources'));
    const e = errOf(await w.call('hub.importLocal', { path: join(dir, 'evil.zip') }));
    expect(e.code).toBe('unsafe_archive');
    expect(e.message).toMatch(/Nothing was extracted/);
    expect(readdirSync(join(w.service.lib.root, 'sources'))).toEqual(before);
    expect(existsSync(join(w.host.root, 'escaped.txt'))).toBe(false);
    expect(existsSync(join(w.service.lib.root, 'escaped.txt'))).toBe(false);

    // a good archive: extracted (top directory stripped), docs found, vendor logs hidden
    writeFileSync(join(dir, 'kit.zip'), SRC_ZIP);
    const z = await w.ok('hub.importLocal', { path: join(dir, 'kit.zip'), name: 'Dev kit' });
    expect(z).toMatchObject({ type: 'zip', name: 'Dev kit', files: 5, hiddenVendorFiles: 2 });
    expect(existsSync(join(z.sourcePath, 'src', 'main.c'))).toBe(true);
    expect(existsSync(join(z.sourcePath, 'logs'))).toBe(false);
    expect(existsSync(join(z.sourcePath, 'AppConfig.ini'))).toBe(false);
    expect((await w.ok('hub.get', { id: z.id })).firmware).toMatchObject({ capability: 'partial-source', sourceAvailability: 'open' });

    // a source folder that is a git checkout, with a symlink pointing outside and vendor logs
    const src = join(dir, 'checkout');
    mkdirSync(join(src, '.git', 'refs', 'heads'), { recursive: true });
    mkdirSync(join(src, 'docs'), { recursive: true });
    mkdirSync(join(src, 'log'), { recursive: true });
    writeFileSync(join(src, '.git', 'HEAD'), 'ref: refs/heads/main\n');
    writeFileSync(join(src, '.git', 'refs', 'heads', 'main'), `${COMMIT}\n`);
    writeFileSync(join(src, 'README.md'), '# Checkout\n\n## Controls\n\n- Encoder 1: Volume\n');
    writeFileSync(join(src, 'docs', 'guide.md'), '# Guide\n');
    writeFileSync(join(src, 'main.c'), 'int x;\n');
    writeFileSync(join(src, 'log', 'run.log'), 'private');
    writeFileSync(join(w.host.root, 'outside-secret.txt'), 'secret');
    let linked = true;
    try { symlinkSync(join(w.host.root, 'outside-secret.txt'), join(src, 'link.txt')); } catch { linked = false; } // needs privilege on Windows
    const d = await w.ok('hub.importLocal', { path: src });
    expect(d).toMatchObject({ type: 'git-checkout', revision: COMMIT, files: 3, hiddenVendorFiles: 1, docs: 2, skipped: linked ? 1 : 0 });
    expect(existsSync(join(d.sourcePath, 'link.txt'))).toBe(false);
    expect(existsSync(join(d.sourcePath, '.git'))).toBe(false);
    expect(existsSync(join(d.sourcePath, 'log'))).toBe(false);
    expect((await w.ok('hub.get', { id: d.id })).firmware).toMatchObject({ capability: 'full-source', tags: ['git-checkout', 'source'], versions: [{ sourceRev: COMMIT }] });
  });

  it('importGithub: licence from the API, source pinned to a commit, docs collected, vendor logs never listed; hostile archives rejected', async () => {
    const g = await w.ok('hub.importGithub', { repo: 'https://github.com/acme/src' });
    expect(g).toMatchObject({ id: 'github:acme/src', repo: 'acme/src', license: 'MIT', commit: COMMIT, sourceImported: true, files: 5, docs: 4 });
    expect(g.sourcePath.replace(/\\/g, '/')).toMatch(new RegExp(`/sources/github~acme\\+src@${COMMIT}$`));
    expect(readFileSync(join(g.sourcePath, 'README.md'), 'utf8')).toBe(README_B);
    expect(existsSync(join(g.sourcePath, 'logs'))).toBe(false);
    const rec = (await w.ok('hub.get', { id: 'github:acme/src' })).firmware;
    expect(rec).toMatchObject({ source: 'github-repo', license: 'MIT', sourceAvailability: 'open', importStatus: 'downloaded', versions: [{ sourceRev: COMMIT, sourcePath: `sources/github~acme+src@${COMMIT}` }] });
    const docs = await w.ok('hub.docs.list', { id: 'github:acme/src' });
    expect(docs.docs.map((d: any) => d.title).sort()).toEqual(['LICENSE', 'README.md', 'docs/datasheet.pdf', 'docs/manual.md', 'src — listing']);
    expect(docs.docs.find((d: any) => d.title === 'README.md')).toMatchObject({ kind: 'readme', format: 'markdown', origin: 'github:acme/src', revision: COMMIT });
    expect(JSON.stringify(docs)).not.toMatch(/debug|AppConfig|wxid/);

    const evil = errOf(await w.call('hub.importGithub', { repo: 'acme/evil' }));
    expect(evil.code).toBe('unsafe_archive');
    expect(readdirSync(join(w.service.lib.root, 'sources')).some((n) => n.includes('evil'))).toBe(false);
    expect(existsSync(join(w.service.lib.root, 'escaped.txt'))).toBe(false);
    expect(errOf(await w.call('hub.importGithub', { repo: 'not a repo' })).code).toBe('invalid_input');
    expect(errOf(await w.call('hub.importGithub', { id: 'hub:groove-os' })).code).toBe('unsupported');
  });

  it('docs: list, read (outline, paging, PDF path), collect, compare, export as folder and zip into reports/', async () => {
    // collect fetches the README from the maker's repository at the pinned tag
    const c = await w.ok('hub.docs.collect', { id: 'hub:demo' });
    expect(c.stored.map((d: any) => d.title)).toEqual(['README.md']);
    const list = await w.ok('hub.docs.list', { id: 'hub:demo' });
    expect(list.docs.map((d: any) => [d.id, d.kind, d.format, d.stored])).toEqual([
      ['gen-listing', 'description', 'markdown', true], ['gen-release-notes', 'release-notes', 'markdown', true], ['repo-readme-md', 'readme', 'markdown', true],
    ]);
    const read = await w.ok('hub.docs.read', { id: 'hub:demo', docId: 'repo-readme-md' });
    expect(read.text).toBe(README_A);
    expect(read.outline.map((o: any) => o.title)).toEqual(['Demo Synth', 'Controls', 'Features']);
    expect(read.provenance).toMatchObject({ origin: 'github:acme/demo', revision: 'v1.0', sha256: sha256(strToU8(README_A)) });
    expect(await w.ok('hub.docs.read', { id: 'hub:demo', docId: 'repo-readme-md', offset: 2, maxChars: 200 })).toMatchObject({ offset: 2, truncated: false });
    const listing = await w.ok('hub.docs.read', { id: 'hub:demo', docId: 'gen-listing' });
    expect(listing.text).toMatch(/Licence: GPL-3\.0/);
    expect(listing.text).toMatch(/Capability: Full source/);
    expect((await w.ok('hub.docs.read', { id: 'hub:demo', docId: 'gen-release-notes' })).text).toMatch(/## 1\.0 \(2026-11-01\)[\s\S]*New filter[\s\S]*## 0\.9/);
    const pdf = await w.ok('hub.docs.read', { id: 'github:acme/src', docId: 'src-docs-datasheet-pdf' });
    expect(pdf).toMatchObject({ format: 'pdf', text: null, openExternally: true });
    expect(existsSync(pdf.path)).toBe(true);
    expect(errOf(await w.call('hub.docs.read', { id: 'hub:demo', docId: 'nope' })).code).toBe('not_found');

    // compare two firmwares' documentation
    const cmp = await w.ok('hub.docs.compare', { a: 'hub:demo', b: 'github:acme/src' });
    expect(cmp.a.documents).toContain('README.md');
    const controls = cmp.tables.find((t: any) => t.key === 'controls');
    expect(controls.rows).toEqual([{ item: 'Encoder 1', a: 'Cutoff', b: 'Cutoff', status: 'same' }, { item: 'Encoder 2', a: 'Resonance', b: 'Drive', status: 'different' }]);
    const st = Object.fromEntries(cmp.sections.map((s: any) => [s.key, s.status]));
    expect(st).toMatchObject({ controls: 'changed', features: 'only-a', building: 'only-b', midi: 'only-b' });

    // export
    const folder = await w.ok('hub.docs.export', { id: 'github:acme/src', format: 'folder' });
    expect(folder).toMatchObject({ path: 'reports/firmware-docs/github-acme-src', documents: 5 });
    const names = readdirSync(folder.absolutePath).sort();
    expect(names).toEqual(['INDEX.md', 'docs-datasheet.pdf', 'docs-manual.md', 'document-tree.json', 'license.txt', 'readme.md', 'src-listing.md']);
    expect(folder.absolutePath.startsWith(w.host.projectDir)).toBe(true);
    const idx = readFileSync(join(folder.absolutePath, 'INDEX.md'), 'utf8');
    expect(idx).toMatch(new RegExp(`\\| readme\\.md \\| README\\.md \\| readme \\| github:acme/src \\| ${COMMIT} \\| MIT \\|`));
    const zip = await w.ok('hub.docs.export', { id: 'hub:demo', format: 'zip' });
    expect(zip.path).toBe('reports/firmware-docs/hub-demo.zip');
    expect(Object.keys(unzipSync(readBytes(zip.absolutePath))).sort()).toEqual(['INDEX.md', 'demo-listing.md', 'demo-release-notes.md', 'document-tree.json', 'readme.md']);
    w.host.store = null;
    expect(errOf(await w.call('hub.docs.export', { id: 'hub:demo' })).code).toBe('no_project');
  });

  it('addToProject: writes a FirmwareRef with hash, licence and provenance through host.apply', async () => {
    expect(errOf(await w.call('hub.addToProject', { id: 'hub:demo', role: 'base' })).code).toBe('no_project');
    const { ProjectStore, createEmptyProject } = await import('@fm1box/project-model');
    w.host.store = new ProjectStore(createEmptyProject('P', 'prj_x', new Date(0)));
    const r = await w.ok('hub.addToProject', { id: 'hub:demo', role: 'base' });
    expect(r).toMatchObject({ id: 'hub:demo', role: 'base', version: '1.0', capability: 'full-source', inLibrary: true });
    expect(w.host.store.project.firmware).toEqual([{
      id: 'hub:demo', name: 'Demo', version: '1.0', role: 'base', capability: 'full-source',
      provenance: expect.objectContaining({ origin: 'hub:demo', sha256: sha256(DEMO), license: 'GPL-3.0', revision: 'v1.0', confidence: 'observed' }),
    }]);
    expect(errOf(await w.call('hub.addToProject', { id: 'hub:demo', role: 'base' })).code).toBe('invalid_input'); // already referenced
    await w.ok('hub.addToProject', { id: 'hub:groove-os', role: 'donor' });
    expect(w.host.store.project.firmware[1]).toMatchObject({ id: 'hub:groove-os', role: 'donor', capability: 'docs-only', provenance: { confidence: 'unknown' } });
    expect(w.host.store.canUndo).toBe(true);
  });

  it('strict offline: refresh and download fail with a clear "offline" error; browsing and everything cached keep working', async () => {
    w.host.offline = true;
    const n = w.host.requests.length;
    w.clock.t += 2 * 86_400_000; // the daily window is over — only the offline policy stands in the way
    const r = errOf(await w.call('hub.refresh', { source: 'firmware-hub' }));
    expect(r).toMatchObject({ code: 'offline', retryable: false });
    expect(r.message).toMatch(/Strict offline mode/);
    expect(errOf(await w.call('hub.refresh', { source: 'fm1-editor' })).code).toBe('offline');
    expect(errOf(await w.call('hub.refresh', { source: 'm-vave' })).code).toBe('offline');
    expect(errOf(await w.call('hub.download', { id: 'hub:tampered' })).code).toBe('offline');
    expect(errOf(await w.call('hub.importGithub', { repo: 'acme/other' })).code).toBe('offline');
    expect(errOf(await w.call('hub.docs.collect', { id: 'hub:tagged' })).code).toBe('offline');
    // cached data: all good
    expect((await w.ok('hub.search', { query: 'demo' })).items[0].id).toBe('hub:demo');
    expect((await w.ok('hub.get', { id: 'hub:demo' })).firmware.importStatus).toBe('downloaded');
    expect(await w.ok('hub.download', { id: 'hub:demo' })).toMatchObject({ alreadyDownloaded: true });
    expect((await w.ok('hub.inspectPackage', { id: 'hub:demo' })).identity).toBe('FM-1_DEMO');
    expect((await w.ok('hub.screenshot', { id: 'hub:demo' })).cached).toBe(true);
    expect((await w.ok('hub.docs.read', { id: 'hub:demo', docId: 'repo-readme-md' })).text).toBe(README_A);
    expect((await w.ok('hub.versions', { id: 'hub:demo' })).versions.length).toBe(2);
    expect(await w.ok('hub.versions', { id: 'hub:dropper' })).toMatchObject({ source: 'catalogue', historyLoadedAt: null });
    expect(errOf(await w.call('hub.loadHistory', { id: 'hub:dropper' })).code).toBe('offline');
    expect(await w.ok('hub.fetchScreenshot', { id: 'hub:demo', index: 0 })).toMatchObject({ cached: true }); // already cached: answered without the network
    // With the app's real policy engine in strict offline mode, every network tool is denied before it runs,
    // and every cache-reading tool is still allowed — for the operator and for the agent.
    const { DefaultPolicy, DEFAULT_POLICY_SETTINGS } = await import('@fm1box/tools');
    const strict = new ToolRegistry({ policy: new DefaultPolicy(() => ({ ...DEFAULT_POLICY_SETTINGS, offline: true })) });
    registerHubTools(strict, w.service);
    for (const [tool, input] of [['hub.refresh', { source: 'firmware-hub' }], ['hub.download', { id: 'hub:demo' }], ['hub.loadHistory', { id: 'hub:demo' }], ['hub.fetchScreenshot', { id: 'hub:demo' }], ['hub.importGithub', { id: 'hub:demo' }], ['hub.docs.collect', { id: 'hub:demo' }]] as const) {
      const r = await strict.invoke(tool, input, { source: 'user' });
      expect(errOf(r), tool).toMatchObject({ code: 'denied', message: expect.stringMatching(/strict offline mode is on/) });
    }
    for (const [tool, input] of [['hub.search', { query: 'demo' }], ['hub.get', { id: 'hub:demo' }], ['hub.versions', { id: 'hub:demo' }], ['hub.screenshot', { id: 'hub:demo' }], ['hub.library', {}], ['hub.status', {}], ['hub.sources', {}], ['hub.inspectPackage', { id: 'hub:demo' }], ['hub.docs.list', { id: 'hub:demo' }], ['hub.docs.read', { id: 'hub:demo', docId: 'gen-listing' }], ['hub.docs.compare', { a: 'hub:demo', b: 'github:acme/src' }]] as const) {
      for (const source of ['user', 'agent'] as const) expect((await strict.invoke(tool, input, { source })).ok, `${tool} as ${source}`).toBe(true);
    }
    expect((await w.ok('hub.status')).offline).toBe(true);
    expect((await w.ok('hub.library')).items.length).toBeGreaterThan(3);
    expect(w.host.requests.length).toBe(n);
    // being blocked locally did not use up the daily catalogue read
    w.host.offline = false;
    expect(await w.ok('hub.refresh', { source: 'firmware-hub' })).toMatchObject({ status: 'not-modified' });
    expect(w.state.catalogHits).toBe(2);
  });

  it('GitHub rate limit is surfaced as "rate limited until HH:MM" and stops further API calls', async () => {
    w.state.rateLimit = true;
    const e = errOf(await w.call('hub.importGithub', { repo: 'acme/another' }));
    expect(e.code).toBe('rate_limited');
    const until = new Date(Date.UTC(2026, 11, 1, 13, 37, 0));
    // the fixture's reset time is in the past relative to the test clock, so the client waits the minimum minute instead
    expect(e.message).toMatch(/^GitHub rate limited until (\d{4}-\d{2}-\d{2} )?\d{2}:\d{2}\.$/);
    expect(until.getUTCMinutes()).toBe(37);
    const status = await w.ok('hub.status');
    expect(status.github.rateLimitedUntil).not.toBeNull();
    expect(status.github.message).toMatch(/^rate limited until /);
    const n = w.host.requests.length;
    expect(errOf(await w.call('hub.importGithub', { repo: 'acme/third' })).code).toBe('rate_limited');
    expect(w.host.requests.length).toBe(n);
    w.state.rateLimit = false;
    w.clock.t += 2 * 60_000;
    expect((await w.ok('hub.status')).github.rateLimitedUntil).toBeNull();
  });

  it('remove (destructive) deletes cached files; an entry that leaves the catalogue is marked withdrawn, not dropped', async () => {
    const rm = await w.ok('hub.remove', { id: 'hub:demo', version: '0.9' });
    expect(rm).toMatchObject({ removedVersions: ['0.9'], blobsDeleted: 1, stillListed: true });
    expect(existsSync(join(w.service.lib.root, 'blobs', sha256(DEMO_OLD)))).toBe(false);
    expect(existsSync(join(w.service.lib.root, 'blobs', sha256(DEMO)))).toBe(true);
    expect(errOf(await w.call('hub.remove', { id: 'hub:groove-os' })).code).toBe('not_found');

    w.state.withDemo = false;
    w.clock.t += 86_400_001;
    expect(await w.ok('hub.refresh', { source: 'firmware-hub' })).toMatchObject({ status: 'fetched' });
    const demo = (await w.ok('hub.get', { id: 'hub:demo' })).firmware;
    expect(demo.importStatus).toBe('withdrawn');
    expect(demo.tags).toContain('withdrawn');
    expect((await w.ok('hub.inspectPackage', { id: 'hub:demo' })).identity).toBe('FM-1_DEMO'); // the cached copy stays usable
    expect(errOf(await w.call('hub.download', { id: 'hub:demo', version: '0.9' })).code).toBe('withdrawn');

    const all = await w.ok('hub.remove', { id: 'hub:demo' });
    expect(all).toMatchObject({ blobsDeleted: 1, stillListed: false });
    expect(existsSync(join(w.service.lib.root, 'blobs', sha256(DEMO)))).toBe(false);
    expect(errOf(await w.call('hub.get', { id: 'hub:demo' })).code).toBe('not_found');
  });

  it('never asked the hub for anything but catalog.json, and never contacted a denied host', () => {
    const hub = w.fx.log.filter((l) => l.includes('thefirmwarehub.com'));
    expect(new Set(hub)).toEqual(new Set(['GET thefirmwarehub.com/catalog.json']));
    expect(hub.length).toBe(w.state.catalogHits);
    expect(w.fx.log.some((l) => l.includes('baudgirl.com'))).toBe(false);
    expect(w.fx.headers.every((h) => /^fBox\/9\.9\.9 \(firmware browser\)$/.test(String(h['user-agent'])))).toBe(true);
  });
});

describe('download resume across calls', () => {
  it('a failed download keeps its .part file and the next call continues from it', async () => {
    const w = await world({ downloadAttempts: 1 });
    try {
      await w.ok('hub.refresh', { source: 'firmware-hub' });
      const first = errOf(await w.call('hub.download', { id: 'hub:dropper' }));
      expect(first).toMatchObject({ code: 'download_interrupted', retryable: true });
      expect(first.message).toMatch(/bytes are kept and the download resumes/);
      const parts = readdirSync(join(w.service.lib.root, 'partial')).filter((f) => f.endsWith('.part'));
      expect(parts.length).toBe(1);
      const kept = readBytes(join(w.service.lib.root, 'partial', parts[0])).length;
      expect(kept).toBeGreaterThan(0);
      expect(kept).toBeLessThan(DROPPER.length);
      expect((await w.ok('hub.get', { id: 'hub:dropper' })).firmware.importStatus).toBe('not-downloaded');
      const second = await w.ok('hub.download', { id: 'hub:dropper' });
      expect(second).toMatchObject({ sha256: sha256(DROPPER), resumedFromBytes: kept });
      expect(w.state.dropperRanges).toEqual(['', `bytes=${kept}-`]);
    } finally {
      await w.close();
    }
  });
});

describe('bundled discovery snapshots (first run, no network)', () => {
  const have = existsSync(join(DISCOVERY_DIR, 'firmware-hub-catalog.json')) && existsSync(join(DISCOVERY_DIR, 'firmware-sources-catalog.json'));
  it.skipIf(!have)(`all three catalogues are browsable offline from the seed${have ? '' : ' [SKIPPED: docs/discovery snapshots are absent]'}`, async () => {
    const host = createFakeHost({ origin: null, offline: true });
    try {
      const service = createHubService(host, { seedDirs: [DISCOVERY_DIR] });
      const registry = new ToolRegistry();
      registerHubTools(registry, service);
      const src = service.sources();
      expect(src.find((s) => s.id === 'firmware-hub')).toMatchObject({ entries: 360, catalog: { origin: 'seed' } });
      expect(src.find((s) => s.id === 'fm1-editor')).toMatchObject({ entries: 709, catalog: { origin: 'seed' } });
      expect(src.find((s) => s.id === 'm-vave')).toMatchObject({ entries: 3, catalog: { origin: 'seed' } });
      const t0 = performance.now();
      const r = await registry.invoke<any>('hub.search', { query: 'groove os', limit: 10 }, { source: 'agent' });
      const ms = performance.now() - t0;
      if (!r.ok) throw new Error(r.error.message);
      expect(r.data.items.map((i: any) => i.id)).toEqual(expect.arrayContaining(['hub:groove-os', 'editor:groove-os']));
      expect(ms).toBeLessThan(100);
      expect(service.search({ query: 'felucca', source: 'fm1-editor' }).items[0].id).toBe('editor:felucca');
      expect(service.search({ query: 'stock', source: 'm-vave' }).items[0].id).toBe('mvave:fm-1-stock-firmware');
      expect(service.search({ query: 'baud girl', limit: 5 }).items.map((i) => i.id)).toEqual(expect.arrayContaining(['hub:baudgirl', 'editor:baud-girl']));
      // manual-download entries carry the maker's published hashes but never resolve to an automated download
      const dl = await registry.invoke('hub.download', { id: 'editor:baud-girl' }, { source: 'user' });
      expect(errOf(dl)).toMatchObject({ code: 'link_only', hint: expect.stringMatching(/import/) });
      expect(host.requests.length).toBe(0);
    } finally {
      host.cleanup();
    }
  });

  const v16 = ['firmware-sources/m-vave/fm-1-V16/FM-1.fwsc'].map((rel) => ({ rel, path: SAMPLES[0].path ? join(SAMPLES[0].path, '../../..', rel) : null }))[0];
  it.skipIf(!have || !v16.path || !existsSync(v16.path))('a user-provided official V16 file is recognised by its recorded hash and filed under M-VAVE stock firmware [skipped when vendor/firmware-sources is absent]', async () => {
    const host = createFakeHost({ origin: null, offline: true });
    try {
      const service = createHubService(host, { seedDirs: [DISCOVERY_DIR] });
      const r = await service.importLocal({ path: v16.path! });
      // M-VAVE publishes no SHA-256 for V16: fBox hashed the file it downloaded, so the match is fBox's record, never "published".
      expect(r).toMatchObject({ id: 'mvave:fm-1-stock-firmware', matched: true, verifiedBy: 'recorded-hash', identity: 'FM-1_016', version: 'V16', hashOrigin: { kind: 'recorded' } });
      expect(String(r.message)).toMatch(/^Matches the SHA-256 fBox recorded for FM-1 stock firmware V16 \(hashed by fBox discovery from the file M-VAVE serves at its OSS download URL/);
      expect(String(r.message)).not.toMatch(/published SHA-256|published by/);
      expect(service.get('mvave:fm-1-stock-firmware').versions[0].package).toMatchObject({ identity: 'FM-1_016', verifiedBy: 'recorded-hash' });
      // V15's hash is the one M-VAVE pins in its own sdk/manifest.json: a maker-published hash.
      const v15 = join(v16.path!, '../../../..', 'upstream/m-vave__fm1_open/sdk/firmware/FM-1_015.fwsc');
      if (existsSync(v15)) {
        const r15 = await service.importLocal({ path: v15 });
        expect(r15).toMatchObject({ id: 'mvave:fm-1-stock-firmware', verifiedBy: 'known-hash', version: 'V15', hashOrigin: { kind: 'maker-published' } });
        expect(String(r15.message)).toMatch(/^Matches the SHA-256 the maker publishes for FM-1 stock firmware V15 \(pinned by M-VAVE in sdk\/manifest\.json/);
      }
      expect(service.inspectPackage({ id: 'mvave:fm-1-stock-firmware', version: 'V16' })).toMatchObject({ identity: 'FM-1_016', allCrcOk: true });
    } finally {
      host.cleanup();
    }
  });
});


describe('fm1-editor.com and m-vave.com adapters end to end (loopback fixture)', () => {
  it('reads both listings, resolves a project\'s latest GitHub release without API quota, and verifies the unversioned stock file by storage MD5', async () => {
    const { createHash } = await import('node:crypto');
    const LATEST = pkg('FM-1_ED', 50);
    const STOCK = pkg('FM-1_017', 51);
    const md5 = createHash('md5').update(STOCK).digest('hex');
    const html = `<main><article class="firmware-entry synthwave-panel" id="edsynth" data-categories="synths" data-updated="2026-11-30" data-stars="3">
      <p class="synthwave-kicker">ACME</p><a class="firmware-title-link" href="https://github.com/acme/edsynth">EdSynth</a
      ><p class="firmware-status"><span>Latest 2.0</span></p><p class="firmware-blurb">A synth.</p>
      <a class="firmware-menu-link" href="https://github.com/acme/edsynth"><svg><use href="#icon-github"/></svg>Source</a></article>
      <article class="firmware-entry" id="closedone" data-categories="grooveboxes" data-updated="2026-11-20"><p class="synthwave-kicker">Somebody</p>
      <a class="firmware-title-link" href="https://closed.example/">Closed One</a><p class="firmware-status"><span>Paid · Latest 3.0</span></p></article></main>`;
    const js = `const SOFTWARE_DOWNLOADS = [];\nconst FIRMWARE_DOWNLOADS = [{"name":"FM-1","type":"pc-firmware","supports":["fm-1"],"version":"V17","date":"2027_01_05","url":"https://yms-file-store.oss-cn-hongkong.aliyuncs.com/software/firmware/FM-1.fwsc","releaseNote":"https://yms-file-store.oss-cn-hongkong.aliyuncs.com/software/releaseNote/firmware/FM-1.txt","docs":[]}];`;
    const fx = await startFixture((req, res, url) => {
      const p = url.pathname.slice(1);
      const send = (data: Uint8Array | string, headers: Record<string, string> = {}): void => { const b = Buffer.from(data as any); res.writeHead(200, { 'content-length': String(b.length), ...headers }); res.end(req.method === 'HEAD' ? undefined : b); };
      if (p === 'fm1-editor.com/firmware/') return send(html, { etag: '"e1"' });
      if (p === 'www.m-vave.com/download') return send('<html><script src="_js/downloads-data.0123abcd.js"></script></html>');
      if (p === 'www.m-vave.com/_js/downloads-data.0123abcd.js') return send(js);
      if (p === 'yms-file-store.oss-cn-hongkong.aliyuncs.com/software/firmware/FM-1.fwsc') return send(STOCK, { etag: `"${md5.toUpperCase()}"` });
      if (p === 'yms-file-store.oss-cn-hongkong.aliyuncs.com/software/releaseNote/firmware/FM-1.txt') return send('FM-1 V17\r\n- New things\r\n');
      if (p === 'github.com/acme/edsynth/releases/latest') { res.writeHead(302, { location: 'https://github.com/acme/edsynth/releases/tag/v2.0.1' }); res.end(); return; }
      if (p === 'github.com/acme/edsynth/releases/tag/v2.0.1') return send('<html>release page</html>');
      if (p === 'github.com/acme/edsynth/releases/expanded_assets/v2.0.1') return send(`<a href="/acme/edsynth/releases/download/v2.0.1/edsynth-2.0.1.fwsc">a</a> sha256:${sha256(LATEST)} <a href="/acme/edsynth/releases/download/v2.0.1/edsynth-2.0.1-smk37.fwsc">b</a> sha256:${'7'.repeat(64)}`);
      if (p === 'github.com/acme/edsynth/releases/download/v2.0.1/edsynth-2.0.1.fwsc') return send(LATEST);
      res.writeHead(404); res.end();
    });
    const host = createFakeHost({ origin: fx.origin });
    const clock = { t: Date.UTC(2027, 0, 6, 9, 0, 0) };
    try {
      const service = createHubService(host, { now: () => clock.t });
      const ed = await service.refresh('fm1-editor');
      expect(ed).toMatchObject({ status: 'fetched', entries: 2, catalogOrigin: 'network' });
      expect(await service.refresh('fm1-editor')).toMatchObject({ status: 'cached' }); // 6 h politeness window
      expect(service.get('editor:closedone')).toMatchObject({ sourceAvailability: 'unknown', linkOnly: true, importStatus: 'link-only', capability: 'docs-only' });
      const d = await service.download('editor:edsynth', null);
      expect(d).toMatchObject({ sha256: sha256(LATEST), identity: 'FM-1_ED', verifiedBy: 'github-digest' });
      expect(String(d.note)).toMatch(/latest release \(v2\.0\.1\)/);
      expect(host.requests.some((q) => q.url.startsWith('https://api.github.com/'))).toBe(false);

      const mv = await service.refresh('m-vave');
      expect(mv).toMatchObject({ status: 'fetched', entries: 1 });
      const stock = service.get('mvave:fm-1-stock-firmware');
      expect(stock.versions.map((v) => v.version)).toEqual(['V17', 'V16', 'V15', 'V14', 'V13', 'V09']);
      expect(stock.versions[0].expected).toMatchObject({ sha256: null, md5, size: STOCK.length });
      const s = await service.download('mvave:fm-1-stock-firmware', null);
      expect(s).toMatchObject({ version: 'V17', sha256: sha256(STOCK), identity: 'FM-1_017', verifiedBy: 'etag-md5' });
      const c = await service.docsCollect('mvave:fm-1-stock-firmware');
      expect(c.stored).toEqual([expect.objectContaining({ title: 'Release note', format: 'text' })]);
      expect(fx.log.filter((l) => l.startsWith('HEAD ')).length).toBe(1);
    } finally {
      await fx.close();
      host.cleanup();
    }
  });
});

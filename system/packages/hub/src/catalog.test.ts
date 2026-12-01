import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  findMvaveDataScript, forbiddenUrlReason, githubBlobToRaw, HUB_ATTRIBUTION, isPrivateVendorFile, KNOWN_OFFICIAL_PACKAGES, normalizeFm1Editor, normalizeHubCatalog, normalizeMvaveDownloads,
  normalizeSourcesSnapshot, parseFm1EditorHtml, parseMvaveDownloadsScript, pickFwscAsset,
} from './catalog';
import { CAPABILITY_INFO, emptyVersion, githubRepoOf, hashMatchMessage, recordFileKey, strongerVerification, summarize, verificationFor, type FirmwareRecord } from './model';
import { CatalogIndex } from './search';
import {
  firmwareHubSource, GithubClient, githubVersions, HubError, limiterRecord, limiterState, mergeVersions, parseExpandedAssets, resolveRoute, userAgentFor, type KvStore, type SourceContext,
} from './sources';
import { DISCOVERY_DIR } from './test-helpers';

const hubSnapshotPath = join(DISCOVERY_DIR, 'firmware-hub-catalog.json');
const sourcesSnapshotPath = join(DISCOVERY_DIR, 'firmware-sources-catalog.json');
const haveHub = existsSync(hubSnapshotPath);
const haveSources = existsSync(sourcesSnapshotPath);
const hubSkip = haveHub ? '' : ' [SKIPPED: docs/discovery/firmware-hub-catalog.json is absent]';
const srcSkip = haveSources ? '' : ' [SKIPPED: docs/discovery/firmware-sources-catalog.json is absent]';
const loadHub = () => normalizeHubCatalog(JSON.parse(readFileSync(hubSnapshotPath, 'utf8')));

class MemKv implements KvStore {
  map = new Map<string, unknown>();
  get<T>(k: string): T | undefined { return this.map.get(k) as T | undefined; }
  set(k: string, v: unknown): void { this.map.set(k, JSON.parse(JSON.stringify(v))); }
  delete(k: string): void { this.map.delete(k); }
}

function stubCtx(respond: (url: string, init: RequestInit) => Response | Promise<Response>, clock: { t: number }): SourceContext & { calls: Array<{ url: string; headers: Record<string, string> }>; kv: MemKv } {
  const calls: Array<{ url: string; headers: Record<string, string> }> = [];
  const kv = new MemKv();
  const host = {
    fetch: async (url: string, init?: RequestInit) => {
      const headers: Record<string, string> = {};
      new Headers(init?.headers ?? {}).forEach((v, k) => { headers[k] = v; });
      calls.push({ url, headers });
      return respond(url, init ?? {});
    },
    isOffline: () => false,
    log: () => undefined,
  };
  const userAgent = userAgentFor('1.2.3');
  const now = () => clock.t;
  return { host, kv, now, userAgent, github: new GithubClient({ host, kv, now, userAgent }), calls };
}

describe('Firmware Hub catalogue normalisation (discovery snapshot)', () => {
  it.skipIf(!haveHub)(`356 catalogue entries, named styles present, closed and link-only entries retained${hubSkip}`, () => {
    const cat = loadHub();
    expect(cat.shape).toBe('snapshot');
    expect(cat.catalogCount).toBe(356);
    expect(cat.records.length).toBe(360);
    expect(new Set(cat.records.map((r) => r.id)).size).toBe(360);
    const by = (id: string): FirmwareRecord => cat.records.find((r) => r.id === id)!;
    for (const [id, name] of [['hub:felucca', 'Felucca'], ['hub:melodee', 'Melodee'], ['hub:sloop', 'SLOOP'], ['hub:skiff', 'Skiff'], ['hub:dinghy', 'Dinghy']]) {
      expect(by(id), id).toBeDefined();
      expect(by(id).name).toBe(name);
      expect(by(id)).toMatchObject({ source: 'firmware-hub', kind: 'community', sourceAvailability: 'open', capability: 'full-source', importStatus: 'not-downloaded', license: 'GPL-3.0' });
    }
    expect(by('hub:felucca').versions[0]).toMatchObject({
      version: '1.8.4', date: '2026-11-27', tag: 'v1.8.4', identity: 'FM-1_918', hubChecked: true,
      expected: { sha256: 'fdc33af18a8af69a5c4a490afe94e116a5b486608ebb0a17ecb6e539ee3c4ebe', size: 610286, fileName: 'felucca-1.8.4.fwsc' },
      route: { kind: 'github-asset', repo: 'hugelton/Felucca', assetId: '800634112' },
    });
    expect(by('hub:felucca').repo).toBe('hugelton/Felucca');
    expect(by('hub:skiff').compatibility).toMatchObject({ devices: ['m-vave-fm-1'], flashChip: 'new' });
    // melodee carries a build attestation: the source is pinned to its commit, not just the tag
    expect(by('hub:melodee').versions[0].sourceRev).toMatch(/^[0-9a-f]{40}$/);

    // closed-source / link-only items are records, not omissions
    expect(by('hub:baudgirl')).toMatchObject({ sourceAvailability: 'closed', linkOnly: true, importStatus: 'link-only', capability: 'docs-only', license: null });
    expect(by('hub:baudgirl').links.install).toBe('https://baudgirl.com/work/FM-1+VA/install');
    expect(by('hub:groove-os')).toMatchObject({ name: 'Groove OS', sourceAvailability: 'closed', linkOnly: true, importStatus: 'link-only', capability: 'docs-only' });
    expect(by('hub:fm1open')).toMatchObject({ kind: 'official', capability: 'partial-source', linkOnly: true });
    expect(by('hub:official-v15')).toMatchObject({ kind: 'official', capability: 'binary-only', importStatus: 'not-downloaded' });
    expect(by('hub:official-v15').versions[0].route).toEqual({ kind: 'url', url: 'https://raw.githubusercontent.com/m-vave/fm1_open/b178ac43c25f010c60a878056fb5331fe693fd62/sdk/firmware/FM-1_015.fwsc' });
    expect(by('hub:official-v15').versions[0].expected.sha256).toBe(KNOWN_OFFICIAL_PACKAGES['FM-1_015'].sha256);

    // counts stated by the discovery report
    const listed = cat.records.filter((r) => r.listing === 'catalog');
    // 329 entries carry a maker asset id; one of them (mikufm) is link-only and is therefore not auto-downloaded
    expect(listed.filter((r) => r.versions[0].route.kind === 'github-asset').length).toBe(328);
    expect(by('hub:mikufm')).toMatchObject({ linkOnly: true, importStatus: 'link-only' });
    expect(listed.filter((r) => r.license === null).length).toBe(7);
    expect(listed.filter((r) => r.compatibility.flashChip === 'old').length).toBe(66);
    expect(listed.filter((r) => r.versions[0].beta).length).toBe(141);
    expect(listed.every((r) => /^[0-9a-f]{64}$/.test(r.versions[0].expected.sha256 ?? ''))).toBe(true);
    // no route ever points at the hub's own mirrors
    for (const r of cat.records) for (const v of r.versions) if (v.route.kind === 'url') expect(forbiddenUrlReason(v.route.url), r.id).toBeNull();
    expect(listed.filter((r) => r.screenshots.length > 0).length).toBe(251);
    expect(listed.flatMap((r) => r.screenshots).every((s) => s.url.startsWith('https://raw.githubusercontent.com/'))).toBe(true);
    // a licence with an SDK exception is not presented as full source
    expect(listed.filter((r) => /SDK exception/.test(r.license ?? '')).every((r) => r.capability === 'partial-source')).toBe(true);
    expect(cat.attribution.text).toContain('thefirmwarehub.com');
  });

  it('live catalog.json shape: fields map, stock image and link-only cards are added, junk is ignored', () => {
    const live = {
      license: { license: 'CC-BY-4.0' }, updated: '2026-12-01 12:02 UTC',
      firmwares: [
        {
          id: 'felucca', name: 'Felucca', author: 'Leo Kuroshita (Hügelton Instruments)', kind: ['groove', 'dev'], devices: ['m-vave-fm-1'], what: 'The custom firmware the others build on.',
          repo: 'hugelton/Felucca', site: 'https://github.com/hugelton/Felucca', lic: 'GPL-3.0', source: 'https://github.com/hugelton/Felucca/tree/v1.8.4', version: '1.8.4', date: '2026-11-27',
          beta: false, release: 'https://github.com/hugelton/Felucca/releases/tag/v1.8.4', tag: 'v1.8.4', asset: '800634112 2026-11-27T13:36:45Z', pkg: 'fw/felucca-1.8.4.fwsc',
          size: 610286, sha256: 'fdc33af18a8af69a5c4a490afe94e116a5b486608ebb0a17ecb6e539ee3c4ebe', product: 'FM-1_918', ident: 'FM-1_91\\d', chip: 'new', loader: null,
          hid: { keyboard: false, mouse: false }, base: [], dinghy: false, editor: 'https://hugelton.github.io/Felucca/webapp/editor/', stars: 805, installs: 5986, talk: 'javascript:alert(1)',
          fmhub: { data: { image: '../../etc/passwd' } }, somethingNew: { nested: true },
        },
        { id: 'etch', name: 'ETCH', author: 'SikkenWorks', kind: 'synth', devices: ['m-vave-fm-1'], repo: 'SikkenWorks/ETCH', lic: null, version: '1.0', tag: 'v1.0', assetPkg: 'etch-[\\d.]+\\.fwsc', pkg: 'fw/etch-1.0.fwsc', size: 300000, sha256: 'a'.repeat(64), chip: 'old', fmhub: { data: { image: 'SW-ETCH1.png' } }, vintage: true },
        { id: 'mikufm', name: 'Miku-FM', author: 'x', kind: 'synth', linkOnly: true, pkg: 'https://example.com/miku.fwsc', install: 'https://example.com/install', sha256: 'b'.repeat(64), size: 1, version: '0.9' },
        null, 'junk', { name: 'no id' },
      ],
      stock: { pkg: 'fw/mvave/FM-1_015.fwsc', sha256: KNOWN_OFFICIAL_PACKAGES['FM-1_015'].sha256, size: 699956, product: 'FM-1_015', license: 'Apache-2.0', source: 'https://github.com/m-vave/fm1_open/blob/b178ac43c25f010c60a878056fb5331fe693fd62/sdk/firmware/FM-1_015.fwsc' },
    };
    const cat = normalizeHubCatalog(live, '2026-12-01T12:10:00Z');
    expect(cat.shape).toBe('live');
    expect(cat.catalogCount).toBe(3);
    expect(cat.records.map((r) => r.id)).toEqual(['hub:felucca', 'hub:etch', 'hub:mikufm', 'hub:official-v15', 'hub:baudgirl', 'hub:groove-os', 'hub:fm1open']);
    const [fel, etch, miku, stock] = cat.records;
    expect(fel.versions[0].route).toEqual({ kind: 'github-asset', repo: 'hugelton/Felucca', assetId: '800634112' });
    expect(fel.links.discussion).toBeNull(); // javascript: URL dropped
    expect(fel.screenshots).toEqual([]); // traversal in a maker-supplied image path dropped
    expect(fel.stats).toEqual({ stars: 805, installs: 5986 });
    expect(etch.versions[0].route).toEqual({ kind: 'github-tag', repo: 'SikkenWorks/ETCH', tag: 'v1.0', assetPattern: 'etch-[\\d.]+\\.fwsc' });
    expect(etch).toMatchObject({ license: null, style: ['synth'], tags: ['vintage'] });
    expect(etch.licenseNote).toMatch(/Not stated/);
    expect(etch.screenshots[0]).toMatchObject({ url: 'https://raw.githubusercontent.com/SikkenWorks/ETCH/HEAD/SW-ETCH1.png', credit: 'SikkenWorks' });
    expect(miku).toMatchObject({ linkOnly: true, importStatus: 'link-only' });
    expect(miku.versions[0].route).toMatchObject({ kind: 'none', openUrl: 'https://example.com/install' });
    expect(stock.versions[0].route).toMatchObject({ kind: 'url' });
    expect(() => normalizeHubCatalog({ nope: 1 })).toThrow(/Not a Firmware Hub catalogue/);
  });

  it('URL rules: only catalog.json on the hub, denied hosts, private vendor files', () => {
    expect(forbiddenUrlReason('https://thefirmwarehub.com/catalog.json')).toBeNull();
    expect(forbiddenUrlReason('https://thefirmwarehub.com/fw/felucca-1.8.4.fwsc')).toMatch(/catalog\.json only/);
    expect(forbiddenUrlReason('https://thefirmwarehub.com/src/felucca-1.8.4.tar.gz')).not.toBeNull();
    expect(forbiddenUrlReason('https://thefirmwarehub.com/fw/cards/x.webp')).not.toBeNull();
    expect(forbiddenUrlReason('https://thefirmwarehub.com/')).not.toBeNull();
    expect(forbiddenUrlReason('https://baudgirl.com/fm1/firmware/FM-1+VA-102.fwsc')).toMatch(/does not allow automated downloads/);
    expect(forbiddenUrlReason('https://www.baudgirl.com/x')).not.toBeNull();
    expect(forbiddenUrlReason('file:///etc/passwd')).not.toBeNull();
    expect(forbiddenUrlReason('https://github.com/hugelton/Felucca/releases/download/v1.8.4/felucca-1.8.4.fwsc')).toBeNull();
    expect(isPrivateVendorFile('FM1/log/2026-06-26.log')).toBe(true);
    expect(isPrivateVendorFile('FM1/AppConfig.ini')).toBe(true);
    expect(isPrivateVendorFile('FM1\\logs\\session.txt')).toBe(true);
    expect(isPrivateVendorFile('docs/README.md')).toBe(false);
    expect(isPrivateVendorFile('sdk/firmware/FM-1_015.fwsc')).toBe(false);
    expect(githubBlobToRaw('https://github.com/o/r/blob/abc/x/y.fwsc')).toBe('https://raw.githubusercontent.com/o/r/abc/x/y.fwsc');
    expect(githubRepoOf('https://github.com/hugelton/Felucca/tree/v1.8.4')).toBe('hugelton/Felucca');
    expect(githubRepoOf('https://evil.example/github.com/a/b')).toBeNull();
    expect(recordFileKey('github:owner/repo')).toBe('github~owner+repo');
    expect(Object.keys(CAPABILITY_INFO).sort()).toEqual(['binary-only', 'docs-only', 'full-source', 'partial-source']);
  });
});

describe('fm1-editor.com and m-vave.com', () => {
  it.skipIf(!haveSources)(`discovery snapshot: every fm1-editor entry and the watch list become records; closed items stay${srcSkip}`, () => {
    const s = normalizeSourcesSnapshot(JSON.parse(readFileSync(sourcesSnapshotPath, 'utf8')));
    expect(s.fm1Editor.length).toBe(539 + 170);
    expect(new Set(s.fm1Editor.map((r) => r.id)).size).toBe(s.fm1Editor.length);
    const by = (id: string): FirmwareRecord => s.fm1Editor.find((r) => r.id === id)!;
    expect(by('editor:felucca').versions.length).toBe(1); // the app.bin and .fwsc rows of one version are merged
    expect(by('editor:felucca').versions[0]).toMatchObject({ route: { kind: 'url', url: 'https://github.com/hugelton/Felucca/releases/download/v1.8.4/felucca-1.8.4.fwsc' }, expected: { sha256: 'fdc33af18a8af69a5c4a490afe94e116a5b486608ebb0a17ecb6e539ee3c4ebe', size: 610286 }, identity: 'FM-1_918' });
    expect(by('editor:abyss').versions[0].route).toEqual({ kind: 'github-latest', repo: 'Tentacletunes/abyss', assetPattern: null });
    const groove = by('editor:groove-os');
    expect(groove).toMatchObject({ name: 'Groove OS', author: 'Peter Gombos', sourceAvailability: 'unknown', capability: 'docs-only', linkOnly: true, importStatus: 'link-only', license: null });
    expect(groove.tags).toContain('Paid');
    expect(groove.docs[0]).toMatchObject({ kind: 'manual', format: 'link', url: 'https://www.groove-os.com/manual' });
    const baud = by('editor:baud-girl');
    expect(baud.versions.length).toBe(12);
    expect(baud.versions.every((v) => v.route.kind === 'none' && /^[0-9a-f]{64}$/.test(v.expected.sha256 ?? ''))).toBe(true);
    expect(baud).toMatchObject({ linkOnly: true, importStatus: 'link-only', capability: 'binary-only' });
    expect(baud.versions[0].route).toMatchObject({ kind: 'none', reason: expect.stringMatching(/download it in your browser and import/) });
    expect(by('editor:official-open')).toMatchObject({ kind: 'official', capability: 'partial-source' });
    expect(s.fm1Editor.filter((r) => r.listing === 'watch-list').length).toBe(170);
    expect(s.fm1Editor.filter((r) => r.listing === 'watch-list').every((r) => r.importStatus === 'link-only' && r.capability === 'docs-only')).toBe(true);
    // nothing is routed to a denied or non-allow-listed host
    for (const r of s.fm1Editor) for (const v of r.versions) if (v.route.kind === 'url') expect(forbiddenUrlReason(v.route.url), r.id).toBeNull();

    const stock = s.mvave.find((r) => r.id === 'mvave:fm-1-stock-firmware')!;
    expect(stock).toMatchObject({ kind: 'official', sourceAvailability: 'closed', capability: 'binary-only', license: null });
    expect(stock.versions.map((v) => v.version)).toEqual(['V16', 'V15', 'V14', 'V13', 'V09']);
    expect(stock.versions[0]).toMatchObject({ identity: 'FM-1_016', route: { kind: 'url', url: 'https://yms-file-store.oss-cn-hongkong.aliyuncs.com/software/firmware/FM-1.fwsc' }, expected: { sha256: KNOWN_OFFICIAL_PACKAGES['FM-1_016'].sha256, md5: 'a21368e070b534cdabfe69f43d5023fa' } });
    expect(stock.versions[1].route.kind).toBe('url');
    expect(stock.versions[2].route.kind).toBe('none'); // V14: user-provided file
    expect(stock.versions[2].expected.sha256).toBe(KNOWN_OFFICIAL_PACKAGES['FM-1_014'].sha256);
    expect(stock.versions[3].expected.sha256).toBeNull(); // V13: unknown stays unknown
    expect(stock.versions[0].changelog).toMatch(/multitimbral/);
    expect(stock.docs.map((d) => d.kind)).toContain('changelog');
    expect(s.mvave.filter((r) => r.tags.includes('tool')).every((r) => r.linkOnly && r.capability === 'docs-only')).toBe(true);

    // Where each hash came from: only hashes someone else publishes are "published"; the rest are FM1box's own record.
    expect(stock.versions[0].expected.origin).toMatchObject({ kind: 'recorded', source: expect.stringMatching(/OSS download URL/) });
    expect(stock.versions[1].expected.origin).toMatchObject({ kind: 'maker-published', source: expect.stringMatching(/sdk\/manifest\.json/) });
    expect(stock.versions[2].expected.origin).toMatchObject({ kind: 'recorded', source: expect.stringMatching(/carved .* M-UPGRADE-FM1\.exe/) });
    expect(verificationFor('m-vave', stock.versions[0])).toBe('recorded-hash');
    expect(verificationFor('m-vave', stock.versions[1])).toBe('known-hash');
    const open = by('editor:official-open').versions;
    expect(open.map((v) => v.expected.origin?.kind)).toEqual(['recorded', 'recorded']); // images extracted from the Workbench HTML
    expect(open[0].expected.origin?.source).toMatch(/extracted .* FM1-Open-V14-Workbench\.html, whose own SHA-256 is published \(the image inside has none\)/);
    expect(by('editor:felucca').versions[0].expected.origin).toMatchObject({ kind: 'github-digest' });
    expect(verificationFor('fm1-editor', by('editor:felucca').versions[0])).toBe('github-digest');
    expect(baud.versions[0].expected.origin).toMatchObject({ kind: 'maker-published', source: 'published by the maker on baudgirl.com' });
  });

  it('hash-match wording follows who stands behind the hash', () => {
    const o = { kind: 'recorded' as const, source: 'carved from X', at: '2026-12-01' };
    expect(hashMatchMessage('Stock V14', 'recorded-hash', o)).toBe('Matches the SHA-256 FM1box recorded for Stock V14 (carved from X, 2026-12-01). Nobody publishes a hash for this file, so this shows it is the same file FM1box examined, not that its maker vouches for it. Filed there.');
    expect(hashMatchMessage('A 1', 'hub-catalog', null)).toBe('Matches the SHA-256 published by The Firmware Hub catalogue for A 1: verified and filed there.');
    expect(hashMatchMessage('A 1', 'known-hash', null)).toMatch(/^Matches the SHA-256 the maker publishes for A 1/);
    // no recorded origin (e.g. a catalogue cached before origins were kept): treated as FM1box's own record
    const v = emptyVersion('1');
    v.expected.sha256 = 'a'.repeat(64);
    expect(verificationFor('fm1-editor', v)).toBe('recorded-hash');
    expect(verificationFor('firmware-hub', { ...v, hubChecked: true })).toBe('hub-catalog');
    expect(strongerVerification('recorded-hash', 'known-hash')).toBe('known-hash');
    expect(strongerVerification('github-digest', 'recorded-hash')).toBe('github-digest');
  });

  it('parses the listing HTML by the documented rules (wrapped closing tags, comments, watch list)', () => {
    const html = `<!doctype html><main>
      <!-- example: <article class="firmware-entry" id="example"><a class="firmware-title-link" href="https://x.example">Example</a></article> -->
      <article class="firmware-entry synthwave-panel" id="skiff" data-categories="synths grooveboxes" data-updated="2026-11-25" data-stars="412">
        <p class="synthwave-kicker">illuminus5</p>
        <h2><a class="firmware-title-link" href="https://github.com/illuminus5/skiff">Skiff
        </a
        ></h2>
        <p class="firmware-status"><span class="firmware-tag">Works with this editor</span><span>Beta · Latest 2.7.2</span>
          <span class="firmware-updated">Updated <time datetime="2026-11-25">25 Nov</time></span></p>
        <p class="firmware-blurb">Built on Felucca &amp; friends.</p><p class="firmware-blurb">Second line.</p>
        <a class="firmware-link-main" href="https://github.com/illuminus5/skiff/releases/tag/v2.7.2"><svg><use href="#icon-tag"></use></svg>Release</a
        >
        <a class="firmware-menu-link" href="https://github.com/illuminus5/skiff"><svg><use href="#icon-github"/></svg>Source</a>
        <a class="firmware-menu-link" href="https://illuminus5.github.io/skiff/manual.html"><svg><use href="#icon-book"/></svg>Manual</a>
        <a class="firmware-menu-link" href="javascript:alert(1)"><svg><use href="#icon-play"/></svg>Try</a>
      </article>
      <article class="firmware-entry synthwave-panel" id="groove-os" data-categories="grooveboxes" data-updated="2026-11-20" data-pinned>
        <p class="synthwave-kicker">Peter Gombos</p><a class="firmware-title-link" href="https://www.groove-os.com/">Groove OS</a>
        <p class="firmware-status"><span>Paid · Latest 3.0</span><span>Not on GitHub</span></p>
        <p class="firmware-blurb">An eight-track groovebox.</p>
      </article>
      <ul><li class="firmware-watch-item"><a href="https://github.com/twaroshinto/AEther">AEther</a> A spectral synthesiser.</li></ul></main>`;
    const parsed = parseFm1EditorHtml(html);
    expect(parsed.items.map((i) => i.id)).toEqual(['skiff', 'groove-os']);
    expect(parsed.items[0]).toMatchObject({ name: 'Skiff', author: 'illuminus5', version: '2.7.2', stage: 'Beta', updated: '2026-11-25', stars: 412, pinned: false, categories: ['synths', 'grooveboxes'], editorTags: ['Works with this editor'], description: 'Built on Felucca & friends. Second line.' });
    expect(parsed.items[0].links.map((l) => l.role)).toEqual([null, 'release', 'source', 'manual']);
    expect(parsed.items[1]).toMatchObject({ version: '3.0', stage: 'Paid', pinned: true, stars: null });
    expect(parsed.watchList).toEqual([{ name: 'AEther', author: 'unknown', url: 'https://github.com/twaroshinto/AEther', description: 'AEther A spectral synthesiser.' }]);
    const recs = normalizeFm1Editor(parsed, '2026-12-01T00:00:00Z');
    expect(recs.map((r) => r.id)).toEqual(['editor:skiff', 'editor:groove-os', 'editor:watch-aether-unknown']);
    expect(recs[0]).toMatchObject({ repo: 'illuminus5/skiff', sourceAvailability: 'open', capability: 'full-source', style: ['synths', 'grooveboxes'] });
    expect(recs[0].versions[0]).toMatchObject({ version: '2.7.2', beta: true, route: { kind: 'github-latest', repo: 'illuminus5/skiff' } });
    expect(recs[0].docs[0]).toMatchObject({ kind: 'manual', url: 'https://illuminus5.github.io/skiff/manual.html' });
    expect(recs[1]).toMatchObject({ sourceAvailability: 'unknown', linkOnly: true, importStatus: 'link-only', capability: 'docs-only' });
    expect(parseFm1EditorHtml('<html>nothing</html>').items).toEqual([]);
  });

  it('parses the m-vave downloads script without evaluating it', () => {
    const page = '<html><script src="_js/site.js"></script><script src="_js/downloads-data.acdd298e1861bbcb.js"></script></html>';
    expect(findMvaveDataScript(page)).toBe('https://www.m-vave.com/_js/downloads-data.acdd298e1861bbcb.js');
    expect(findMvaveDataScript('<script src="https://evil.example/downloads-data.abc.js"></script>')).toBeNull();
    expect(findMvaveDataScript('<html></html>')).toBeNull();
    const js = `// Generated from downloads/catalog.json by downloads/build.py.
const SOFTWARE_DOWNLOADS = [{"id":"m-upgrade","name":"M-UPGRADE","type":"pc","version":"3.11","date":"2026_11_27","supports":["fm-1","smk-37"],"links":[{"label":"Windows","url":"https://yms-file-store.oss-cn-hongkong.aliyuncs.com/software/pc/M-UPGRADE.zip","primary":true}]},{"id":"other","name":"Other","supports":["tank-g"],"links":[]}];
const FIRMWARE_DOWNLOADS = [{"name":"TANK-G","type":"pc-firmware","supports":["tank-g"],"version":"V3","url":"https://x.example/t.bin"},{"name":"FM-1","type":"pc-firmware","supports":["fm-1"],"version":"V16","date":"2026_10_21","url":"https://yms-file-store.oss-cn-hongkong.aliyuncs.com/software/firmware/FM-1.fwsc","releaseNote":"https://yms-file-store.oss-cn-hongkong.aliyuncs.com/software/releaseNote/firmware/FM-1.txt","docs":[{"label":"MIDI CONTROL EN ]","url":"https://yms-file-store.oss-cn-hongkong.aliyuncs.com/software/releaseNote/firmware/FM-1%20MIDI%20EN.docx"}]}];
window.alert("never run");`;
    const data = parseMvaveDownloadsScript(js);
    expect(data.firmware.length).toBe(2);
    expect(data.software.length).toBe(2);
    const recs = normalizeMvaveDownloads(data, '2026-12-01T00:00:00Z');
    expect(recs.map((r) => r.id)).toEqual(['mvave:fm-1-stock-firmware', 'mvave:m-upgrade']);
    expect(recs[0].versions.map((v) => v.version)).toEqual(['V16', 'V15', 'V14', 'V13', 'V09']);
    expect(recs[0].versions[0]).toMatchObject({ date: '2026-10-21', identity: 'FM-1_016', route: { kind: 'url' }, expected: { sha256: KNOWN_OFFICIAL_PACKAGES['FM-1_016'].sha256 } });
    expect(recs[0].docs.map((d) => d.title)).toEqual(['Release note', 'MIDI CONTROL EN ]']);
    // a build FM1box has no record of: no hash is invented
    const next = normalizeMvaveDownloads({ firmware: [{ ...data.firmware[1], version: 'V17', date: '2027_01_05' }], software: [] }, 'x');
    expect(next[0].versions[0]).toMatchObject({ version: 'V17', identity: null, expected: { sha256: null, size: null } });
    expect(next[0].versions.map((v) => v.version)).toEqual(['V17', 'V16', 'V15', 'V14', 'V13', 'V09']);
    expect(parseMvaveDownloadsScript('const FIRMWARE_DOWNLOADS = [oops')).toEqual({ firmware: [], software: [] });
  });

  it('picks the FM-1 package among release assets', () => {
    const a = (name: string) => ({ name });
    expect(pickFwscAsset([a('x-1.0.fwsc'), a('x-1.0-app.bin'), a('x-1.0-smk37.fwsc'), a('x-1.0-mke-p37.fwsc')])?.name).toBe('x-1.0.fwsc');
    expect(pickFwscAsset([a('a.fwsc'), a('b.fwsc')])).toBeNull();
    expect(pickFwscAsset([a('a.fwsc'), a('b-2.1.fwsc')], 'b-[\\d.]+\\.fwsc')?.name).toBe('b-2.1.fwsc');
    expect(pickFwscAsset([a('a.fwsc')], '(((')?.name).toBe('a.fwsc'); // an invalid pattern from a catalogue is ignored
    expect(pickFwscAsset([a('readme.md')])).toBeNull();
    const html = `<li><a href="/o/r/releases/download/v1/x-1.0.fwsc" rel="nofollow">x-1.0.fwsc</a><span>sha256:${'c'.repeat(64)}</span><span>602 KB</span></li>
      <li><a href="/o/r/releases/download/v1/x-1.0-app.bin">x</a></li><li><a href="/other/repo/releases/download/v1/evil.fwsc">e</a> sha256:${'d'.repeat(64)}</li>`;
    expect(parseExpandedAssets(html, 'o/r')).toEqual([
      { name: 'x-1.0.fwsc', url: 'https://github.com/o/r/releases/download/v1/x-1.0.fwsc', sha256: 'c'.repeat(64), size: null },
      { name: 'x-1.0-app.bin', url: 'https://github.com/o/r/releases/download/v1/x-1.0-app.bin', sha256: null, size: null }, // the digest after another repo's link is not its own
    ]);
  });
});

describe('search', () => {
  it.skipIf(!haveHub)(`returns in < 100 ms on the 356-entry hub catalogue; filters work${hubSkip}`, () => {
    const cat = loadHub();
    const t0 = performance.now();
    const index = new CatalogIndex(cat.records);
    const buildMs = performance.now() - t0;
    expect(index.size).toBe(360);
    const queries = ['felucca', 'sloop', 'drum machine', 'fm synth sequencer', 'wavetable', 'tracker', 'dx7', 'granular ambient', 'zvenson', 'groove', 'a', 'seq', 'chord arpeggiator', 'GPL-3.0', 'feluca'];
    const times: number[] = [];
    for (let round = 0; round < 5; round++) {
      for (const q of queries) {
        const t = performance.now();
        const r = index.search({ query: q, limit: 60 });
        times.push(performance.now() - t);
        expect(r.total).toBeGreaterThanOrEqual(0);
      }
      const t = performance.now();
      index.search({ limit: 400, sort: 'installs', sourceAvailability: 'open', flashChip: 'new' });
      times.push(performance.now() - t);
    }
    times.sort((a, b) => a - b);
    const max = times[times.length - 1];
    const median = times[Math.floor(times.length / 2)];
    // eslint-disable-next-line no-console
    console.log(`[hub search] index build ${buildMs.toFixed(1)} ms; ${times.length} searches: median ${median.toFixed(2)} ms, max ${max.toFixed(2)} ms`);
    expect(max).toBeLessThan(100);

    expect(index.search({ query: 'felucca' }).ids[0]).toBe('hub:felucca');
    expect(index.search({ query: 'feluca' }).ids).toContain('hub:felucca'); // typo tolerance
    expect(index.search({ query: 'Groove OS' }).ids).toContain('hub:groove-os');
    expect(index.search({ limit: 1000 }).total).toBe(360);
    expect(index.search({ sourceAvailability: 'closed', limit: 1000 }).ids.sort()).toEqual(['hub:baudgirl', 'hub:groove-os']);
    expect(index.search({ kind: 'official' }).total).toBe(2);
    expect(index.search({ license: 'MIT', limit: 1000 }).total).toBe(12);
    expect(index.search({ license: 'none', importStatus: 'not-downloaded', limit: 1000 }).total).toBe(7);
    expect(index.search({ style: 'tracker', limit: 1000 }).total).toBe(13);
    expect(index.search({ flashChip: 'new', limit: 1000 }).total).toBe(360 - 66);
    expect(index.search({ downloaded: true }).total).toBe(0);
    expect(index.search({ importStatus: 'link-only', limit: 1000 }).total).toBeGreaterThanOrEqual(3);
    expect(index.search({ stableOnly: true, limit: 1000 }).total).toBe(360 - 141);
    const facets = index.search({ limit: 1 }).facets;
    expect(facets.source).toEqual({ 'firmware-hub': 360 });
    expect(facets.style.synth).toBe(146);
    const top = index.search({ sort: 'installs', limit: 3 }).ids;
    expect(top).toEqual(['hub:sloop', 'hub:jiant', 'hub:skiff']);
    const paged = index.search({ sort: 'name', offset: 10, limit: 5 });
    expect(paged.ids.length).toBe(5);
    expect(paged.total).toBe(360);

    // upsert / remove keep the index consistent
    const fel = index.get('hub:felucca')!;
    index.upsert({ ...fel, importStatus: 'downloaded', versions: [{ ...fel.versions[0], package: { sha256: 'f'.repeat(64), size: 1, path: 'blobs/x', fileName: null, identity: null, format: 'fwsc', verifiedBy: 'hub-catalog', verifiedAt: 'now' } }] });
    expect(index.search({ downloaded: true }).ids).toEqual(['hub:felucca']);
    expect(summarize(index.get('hub:felucca')!)).toMatchObject({ downloaded: true, version: '1.8.4', flashChip: 'new' });
    index.remove('hub:felucca');
    expect(index.search({ query: 'felucca' }).ids).not.toContain('hub:felucca');
    expect(index.size).toBe(359);
  });
});

describe('refresh limiter and GitHub client', () => {
  it('limiter: one attempt per window, persisted, not shortened by a clock set backwards', () => {
    const kv = new MemKv();
    const DAY = 86_400_000;
    const t0 = Date.UTC(2026, 11, 1, 12, 0, 0);
    expect(limiterState(kv, 'firmware-hub', DAY, t0)).toEqual({ allowed: true, lastAttemptAt: null, nextAllowedAt: null });
    limiterRecord(kv, 'firmware-hub', t0);
    expect(limiterState(kv, 'firmware-hub', DAY, t0 + 1)).toEqual({ allowed: false, lastAttemptAt: t0, nextAllowedAt: t0 + DAY });
    expect(limiterState(kv, 'firmware-hub', DAY, t0 + DAY - 1).allowed).toBe(false);
    expect(limiterState(kv, 'firmware-hub', DAY, t0 + DAY).allowed).toBe(true);
    expect(limiterState(kv, 'firmware-hub', DAY, t0 - 5 * DAY).allowed).toBe(false);
    expect(limiterState(kv, 'fm1-editor', DAY, t0 + 1).allowed).toBe(true); // per source
  });

  it('hub adapter: once per 24 h, identifying User-Agent, ETag, bad bodies never replace the cache', async () => {
    const clock = { t: Date.UTC(2026, 11, 1, 12, 0, 0) };
    let mode: 'ok' | 'garbage' | '304' | '500' = 'ok';
    const body = JSON.stringify({ updated: 'u1', firmwares: [{ id: 'one', name: 'One', author: 'a', repo: 'a/one', version: '1', asset: '5 x', sha256: 'e'.repeat(64), size: 9, pkg: 'fw/one-1.fwsc' }] });
    const ctx = stubCtx((_url, init) => {
      if (mode === '500') return new Response('no', { status: 500 });
      if (mode === 'garbage') return new Response('<html>', { status: 200 });
      if (mode === '304' && new Headers(init.headers).get('if-none-match') === '"v1"') return new Response(null, { status: 304 });
      return new Response(body, { status: 200, headers: { etag: '"v1"' } });
    }, clock);
    const r1 = await firmwareHubSource.refreshCatalog(ctx, { haveCache: false });
    expect(r1.status).toBe('fetched');
    expect(r1.entries!.map((e) => e.id)).toContain('hub:one');
    expect(ctx.calls.length).toBe(1);
    expect(ctx.calls[0].url).toBe('https://thefirmwarehub.com/catalog.json');
    expect(ctx.calls[0].headers['user-agent']).toBe('FM1box/1.2.3 (firmware browser)');
    expect(ctx.calls[0].headers['if-none-match']).toBeUndefined();

    // inside the window: no request at all, however often it is asked
    for (let i = 0; i < 5; i++) {
      clock.t += 60_000;
      const r = await firmwareHubSource.refreshCatalog(ctx, { haveCache: true });
      expect(r).toMatchObject({ status: 'cached', entries: null });
      expect(r.message).toMatch(/next refresh is allowed at/);
      expect(r.nextAllowedAt).toBe(Date.UTC(2026, 11, 2, 12, 0, 0));
    }
    expect(ctx.calls.length).toBe(1);

    // after 24 h: conditional request
    clock.t = Date.UTC(2026, 11, 2, 12, 0, 1);
    mode = '304';
    const r3 = await firmwareHubSource.refreshCatalog(ctx, { haveCache: true });
    expect(r3).toMatchObject({ status: 'not-modified', entries: null });
    expect(ctx.calls[1].headers['if-none-match']).toBe('"v1"');
    expect(ctx.calls.length).toBe(2);

    // a failed read also uses up the day's attempt, and a bad body keeps the old ETag
    clock.t += 86_400_000 + 1;
    mode = 'garbage';
    await expect(firmwareHubSource.refreshCatalog(ctx, { haveCache: true })).rejects.toMatchObject({ code: 'bad_catalog' });
    clock.t += 1000;
    expect((await firmwareHubSource.refreshCatalog(ctx, { haveCache: true })).status).toBe('cached');
    clock.t += 86_400_000 + 1;
    mode = '500';
    await expect(firmwareHubSource.refreshCatalog(ctx, { haveCache: true })).rejects.toMatchObject({ code: 'http_error' });
    expect(ctx.calls[ctx.calls.length - 1].headers['if-none-match']).toBe('"v1"');
    expect(ctx.calls.length).toBe(4);
  });

  it('hub adapter: a request blocked by offline policy does not use up the daily read', async () => {
    const clock = { t: 1_800_000_000_000 };
    let offline = true;
    const ctx = stubCtx(() => {
      if (offline) throw Object.assign(new Error('blocked'), { code: 'offline' });
      return new Response(JSON.stringify({ firmwares: [{ id: 'x', sha256: 'e'.repeat(64) }] }), { status: 200 });
    }, clock);
    await expect(firmwareHubSource.refreshCatalog(ctx)).rejects.toMatchObject({ code: 'offline' });
    offline = false;
    expect((await firmwareHubSource.refreshCatalog(ctx)).status).toBe('fetched');
  });

  it('GitHub client: caches, revalidates with ETag, and stops at the rate limit until the reset time', async () => {
    const clock = { t: Date.UTC(2026, 11, 1, 10, 0, 0) };
    const reset = Math.floor(Date.UTC(2026, 11, 1, 12, 30, 0) / 1000);
    let remaining = 2;
    const ctx = stubCtx((url, init) => {
      const h = new Headers(init.headers);
      if (remaining <= 0) return new Response('{"message":"API rate limit exceeded"}', { status: 403, headers: { 'x-ratelimit-limit': '60', 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset) } });
      if (h.get('if-none-match') === '"r1"') return new Response(null, { status: 304, headers: { 'x-ratelimit-remaining': String(remaining), 'x-ratelimit-reset': String(reset) } });
      remaining--;
      const data = url.includes('/releases') ? [{ tag_name: 'v2.0', published_at: '2026-11-01T00:00:00Z', prerelease: false, html_url: 'https://github.com/o/r/releases/tag/v2.0', body: 'notes', assets: [{ name: 'r-2.0.fwsc', size: 10, digest: `sha256:${'1'.repeat(64)}`, browser_download_url: 'https://github.com/o/r/releases/download/v2.0/r-2.0.fwsc' }, { name: 'r-2.0-smk37.fwsc', browser_download_url: 'https://github.com/o/r/releases/download/v2.0/r-2.0-smk37.fwsc' }] }, { tag_name: 'v1.0', draft: true }] : { full_name: 'o/r' };
      return new Response(JSON.stringify(data), { status: 200, headers: { etag: '"r1"', 'x-ratelimit-limit': '60', 'x-ratelimit-remaining': String(remaining), 'x-ratelimit-reset': String(reset) } });
    }, clock);

    const v = await githubVersions(ctx, 'o/r');
    expect(v.versions.length).toBe(1);
    expect(v.versions[0]).toMatchObject({ version: '2.0', tag: 'v2.0', date: '2026-11-01', hubChecked: false, changelog: 'notes', expected: { sha256: '1'.repeat(64), size: 10, fileName: 'r-2.0.fwsc' }, route: { kind: 'url' } });
    expect(ctx.calls.length).toBe(1);
    expect(ctx.calls[0].headers.accept).toBe('application/vnd.github+json');
    await githubVersions(ctx, 'o/r'); // fresh cache: no request
    expect(ctx.calls.length).toBe(1);
    clock.t += 3_600_001; // TTL passed: revalidation with the ETag (a 304 costs no quota)
    const again = await githubVersions(ctx, 'o/r');
    expect(again.stale).toBe(false);
    expect(ctx.calls[1].headers['if-none-match']).toBe('"r1"');

    // quota used up: the next uncached call is refused with the reset time, and no further requests go out
    await ctx.github.api('/repos/o/r');
    expect(remaining).toBe(0);
    expect(ctx.github.status().limitedUntil).toBe(reset * 1000);
    const before = ctx.calls.length;
    const err = await ctx.github.api('/repos/o/other').catch((e) => e);
    expect(err).toBeInstanceOf(HubError);
    expect(err.code).toBe('rate_limited');
    const hh = new Date(reset * 1000);
    expect(err.message).toBe(`GitHub rate limited until ${String(hh.getHours()).padStart(2, '0')}:${String(hh.getMinutes()).padStart(2, '0')}.`);
    expect(ctx.calls.length).toBe(before);
    // cached data is still served, flagged stale
    clock.t += 30 * 60_000;
    const stale = await ctx.github.api('/repos/o/r', { ttlMs: 1 });
    expect(stale).toMatchObject({ fromCache: true, stale: true });
    expect(ctx.calls.length).toBe(before);
    // after the reset the client asks again
    clock.t = reset * 1000 + 1000;
    remaining = 5;
    expect(ctx.github.status().limitedUntil).toBeNull();
    await ctx.github.api('/repos/o/other');
    expect(ctx.calls.length).toBe(before + 1);
    await expect(githubVersions(ctx, '../evil')).rejects.toMatchObject({ code: 'invalid_input' });
  });

  it('download routes: catalogue hash must agree with the maker\'s asset; link-only and denied hosts never resolve', async () => {
    const clock = { t: 1_800_000_000_000 };
    const want = 'fdc33af18a8af69a5c4a490afe94e116a5b486608ebb0a17ecb6e539ee3c4ebe';
    let digest = `sha256:${want}`;
    const ctx = stubCtx((url) => {
      if (url.endsWith('/releases/assets/800634112')) return new Response(JSON.stringify({ id: 800634112, name: 'felucca-1.8.4.fwsc', size: 610286, digest, browser_download_url: 'https://github.com/hugelton/Felucca/releases/download/v1.8.4/felucca-1.8.4.fwsc' }), { status: 200 });
      return new Response('{}', { status: 404 });
    }, clock);
    const cat = normalizeHubCatalog({ firmwares: [{ id: 'felucca', name: 'Felucca', author: 'a', repo: 'hugelton/Felucca', version: '1.8.4', tag: 'v1.8.4', asset: '800634112 x', size: 610286, sha256: want, pkg: 'fw/felucca-1.8.4.fwsc' }] });
    const fel = cat.records[0];
    const plan = await resolveRoute(ctx, fel, fel.versions[0]);
    expect(plan).toMatchObject({ url: 'https://github.com/hugelton/Felucca/releases/download/v1.8.4/felucca-1.8.4.fwsc', sha256: want, size: 610286, verifiedBy: 'hub-catalog' });
    expect(ctx.calls.map((c) => c.url)).toEqual(['https://api.github.com/repos/hugelton/Felucca/releases/assets/800634112']);

    digest = `sha256:${'0'.repeat(64)}`;
    ctx.kv.map.clear();
    await expect(resolveRoute(ctx, fel, fel.versions[0])).rejects.toMatchObject({ code: 'catalog_mismatch' });

    const baud = cat.records.find((r) => r.id === 'hub:baudgirl')!;
    expect(baud.versions.length).toBe(0);
    const denied = { ...fel, versions: [{ ...fel.versions[0], route: { kind: 'url' as const, url: 'https://baudgirl.com/fm1/firmware/FM-1+VA-102.fwsc' } }] };
    const calls = ctx.calls.length;
    await expect(resolveRoute(ctx, denied, denied.versions[0])).rejects.toMatchObject({ code: 'forbidden_source' });
    const mirror = { ...fel, versions: [{ ...fel.versions[0], route: { kind: 'url' as const, url: 'https://thefirmwarehub.com/fw/felucca-1.8.4.fwsc' } }] };
    await expect(resolveRoute(ctx, mirror, mirror.versions[0])).rejects.toMatchObject({ code: 'forbidden_source' });
    const none = { ...fel, versions: [{ ...fel.versions[0], route: { kind: 'none' as const, reason: 'Installed from its maker\'s own page.', openUrl: 'https://example.com/install' } }] };
    await expect(resolveRoute(ctx, none, none.versions[0])).rejects.toMatchObject({ code: 'link_only', details: { openUrl: 'https://example.com/install' } });
    expect(ctx.calls.length).toBe(calls);
    expect(HUB_ATTRIBUTION.license).toBe('CC BY 4.0');
    expect(mergeVersions(fel.versions, [{ ...fel.versions[0], hubChecked: false, changelog: 'x' }, { ...fel.versions[0], version: '1.8.3', tag: 'v1.8.3', hubChecked: false }]).map((v) => [v.version, v.hubChecked, v.changelog])).toEqual([['1.8.4', true, 'x'], ['1.8.3', false, null]]);
  });
});

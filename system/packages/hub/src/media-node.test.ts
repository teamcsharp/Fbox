import { deflateSync } from 'node:zlib';
import { crc32 } from 'node:zlib';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { normalizeHubCatalog } from './catalog';
import { fixtureRewrite, MediaService } from './media-node';
import type { FirmwareRecord } from './model';
import { createFakeHost, startFixture, type FakeHost, type Fixture } from './test-helpers';

/** A real (tiny) PNG of one colour. */
export function pngOf(w: number, h: number, rgb: [number, number, number]): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.set(rgb, y * (w * 3 + 1) + 1 + x * 3);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 17, 8, 0, 90, 0, 160, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xff, 0xd9]);

const README = `<p align="center"><img src="docs/logo.svg" alt="Skipper logo"></p>

![build](https://img.shields.io/badge/build-passing-green)

Skipper is a **pocket sequencer** for the FM-1 with its own sound engine.

![Main screen](docs/screen.jpg)
![Elsewhere](https://i.imgur.com/abc.png)
![Huge](docs/huge.png)
![Not a picture](docs/fake.png)

## Features
- 16 steps
`;
const DIRTY_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 4" onload="alert(1)"><script>alert(1)</script><rect width="4" height="4" fill="#e65014"/></svg>';

function catalogRecord(over: Record<string, unknown> = {}): FirmwareRecord {
  return normalizeHubCatalog({ firmwares: [{ id: 'skipper', name: 'Skipper', author: 'Ada Maker', repo: 'adamaker/skipper', lic: 'GPL-3.0', version: '1.0', site: 'https://skipper.example/', fmhub: { data: { image: 'card.png' } }, ...over }] }, '2026-12-01T12:00:00Z').records.find((r) => r.id === 'hub:skipper')!;
}

let fx: Fixture | null = null;
let host: FakeHost | null = null;
afterEach(async () => { host?.cleanup(); host = null; await fx?.close(); fx = null; });

async function setup(routes: Record<string, (res: import('node:http').ServerResponse) => void>, opts: { offline?: boolean } = {}) {
  fx = await startFixture((_req, res, url) => {
    const key = url.pathname.slice(1);
    const r = routes[key] ?? routes[`${key}${url.search}`];
    if (r) return r(res);
    res.writeHead(404, { 'content-type': 'text/plain' }); res.end('not found');
  });
  host = createFakeHost({ origin: fx.origin, offline: opts.offline });
  const media = new MediaService(host, { userAgent: 'FM1box/9.9 (firmware browser)', hostIntervalMs: 0, unrewrite: fixtureRewrite(fx.origin).unrewrite });
  return media;
}
const send = (type: string, body: string | Buffer, status = 200) => (res: import('node:http').ServerResponse) => { res.writeHead(status, { 'content-type': type }); res.end(body); };

const MAKER_ROUTES = () => ({
  'raw.githubusercontent.com/adamaker/skipper/HEAD/card.png': send('image/png', pngOf(64, 36, [230, 80, 20])),
  'raw.githubusercontent.com/adamaker/skipper/HEAD/README.md': send('text/plain', README),
  'raw.githubusercontent.com/adamaker/skipper/HEAD/docs/logo.svg': send('image/svg+xml', DIRTY_SVG),
  'raw.githubusercontent.com/adamaker/skipper/HEAD/docs/screen.jpg': send('image/jpeg', JPEG),
  'raw.githubusercontent.com/adamaker/skipper/HEAD/docs/huge.png': send('image/png', Buffer.concat([pngOf(2, 2, [1, 2, 3]), Buffer.alloc(2_200_000)])),
  'raw.githubusercontent.com/adamaker/skipper/HEAD/docs/fake.png': send('image/png', '<html><script>alert(1)</script></html>'),
  'github.com/robots.txt': send('text/plain', 'User-agent: *\nDisallow: /*/raw/\nDisallow: /*/tree/\n'),
  'github.com/adamaker/skipper': send('text/html', '<html><head><meta property="og:image" content="https://repository-images.githubusercontent.com/1/abc"><meta property="og:description" content="Pocket sequencer - adamaker/skipper"></head></html>'),
  'repository-images.githubusercontent.com/robots.txt': send('application/xml', '<Error>AccessDenied</Error>', 403),
  'repository-images.githubusercontent.com/1/abc': send('image/png', pngOf(128, 64, [20, 80, 230])),
  'api.github.com/repos/adamaker/skipper/releases/latest': send('application/json', JSON.stringify({ html_url: 'https://github.com/adamaker/skipper/releases/tag/v1', assets: [{ name: 'skipper.fwsc', browser_download_url: 'https://github.com/adamaker/skipper/releases/download/v1/skipper.fwsc' }, { name: 'panel.webp', browser_download_url: 'https://github.com/adamaker/skipper/releases/download/v1/panel.webp' }] })),
  'github.com/adamaker/skipper/releases/download/v1/panel.webp': send('image/webp', Buffer.from('RIFF\x10\x00\x00\x00WEBPVP8X\x0a\x00\x00\x00\x00\x00\x00\x00\x3f\x00\x00\x1f\x00\x00', 'latin1')),
  'skipper.example/robots.txt': send('text/plain', 'User-agent: *\nDisallow: /private/\n'),
  'skipper.example/': send('text/html', '<html><head><meta property="og:image" content="/og.png"><meta name="theme-color" content="#e65014"><meta name="description" content="The pocket sequencer for your FM-1."><link rel="icon" type="image/svg+xml" href="/private/logo.svg"></head><body><img class="logo" src="/brand.png"></body></html>'),
  'skipper.example/og.png': send('image/png', pngOf(120, 63, [230, 80, 20])),
  'skipper.example/brand.png': send('image/png', pngOf(32, 32, [230, 80, 20])),
});

describe('MediaService.refresh against a local fixture', () => {
  it('collects the maker\'s pictures, logo, tagline, colour and README under every rule and records what it refused', async () => {
    const media = await setup(MAKER_ROUTES());
    const m = await media.refresh(catalogRecord());
    const byUrl = Object.fromEntries(m.items.map((i) => [i.url, i]));
    // catalogue picture first, as the hero
    expect(m.items[0]).toMatchObject({ role: 'hero', source: 'catalog-picture', type: 'png', width: 64, height: 36, maker: 'Ada Maker' });
    expect(m.items[0].note).toMatch(/© Ada Maker\. Shown to identify Skipper/);
    expect(byUrl['https://raw.githubusercontent.com/adamaker/skipper/HEAD/docs/logo.svg']).toMatchObject({ role: 'logo', source: 'readme', ref: 'docs/logo.svg', type: 'svg' });
    expect(byUrl['https://raw.githubusercontent.com/adamaker/skipper/HEAD/docs/screen.jpg']).toMatchObject({ role: 'gallery', type: 'jpeg', width: 160, height: 90 });
    expect(byUrl['https://repository-images.githubusercontent.com/1/abc']).toMatchObject({ role: 'social', source: 'social-preview' });
    expect(byUrl['https://github.com/adamaker/skipper/releases/download/v1/panel.webp']).toMatchObject({ source: 'release-asset', type: 'webp', width: 64, height: 32 });
    expect(byUrl['https://skipper.example/og.png']).toMatchObject({ role: 'social', source: 'maker-site', sourcePage: 'https://skipper.example/' });
    expect(byUrl['https://skipper.example/brand.png']).toMatchObject({ role: 'logo', source: 'maker-site' });
    expect(Object.keys(byUrl).some((u) => u.endsWith('.fwsc'))).toBe(false);
    // sanitised SVG on disk
    const svg = readFileSync(join(media.root, 'blobs', `${byUrl['https://raw.githubusercontent.com/adamaker/skipper/HEAD/docs/logo.svg'].key}.svg`), 'utf8');
    expect(svg).toContain('fill="#e65014"');
    expect(svg).not.toMatch(/script|onload/);
    // refused, with reasons; never requested
    const why = (u: string) => m.refused.find((r) => r.url === u)?.reason ?? '';
    expect(why('https://i.imgur.com/abc.png')).toMatch(/not hosted by the maker/);
    expect(why('https://skipper.example/private/logo.svg')).toMatch(/robots\.txt does not allow it \(Disallow: \/private\/\)/);
    expect(m.notes.join('\n')).toMatch(/huge\.png.*larger than the 2097152-byte cap/);
    expect(m.notes.join('\n')).toMatch(/fake\.png.*not a PNG, JPEG, GIF, WebP or SVG image/);
    expect(m.notes.join('\n')).toMatch(/1 status badge/);
    const requested = fx!.log.join('\n');
    for (const never of ['i.imgur.com', 'img.shields.io', 'skipper.example/private', 'skipper.fwsc', 'thefirmwarehub.com']) expect(requested).not.toContain(never);
    // robots.txt read once per host, before anything else on that host
    expect(fx!.log.filter((l) => l === 'GET raw.githubusercontent.com/robots.txt')).toHaveLength(1);
    expect(fx!.log.indexOf('GET skipper.example/robots.txt')).toBeLessThan(fx!.log.indexOf('GET skipper.example/'));
    // identifying User-Agent on every request
    expect(fx!.headers.every((h) => String(h['user-agent']).startsWith('FM1box/9.9'))).toBe(true);
    // maker texts
    expect(m.tagline).toBe('The pocket sequencer for your FM-1.');
    expect(m.themeColor).toBe('#e65014');
    const got = media.get('hub:skipper');
    expect(got.readme?.markdown).toContain('Skipper is a **pocket sequencer**');
    expect(got.readme?.markdown).not.toMatch(/<p|shields/);
    expect(got.images.find((i) => i.role === 'logo')?.dataUrl).toMatch(/^data:image\/svg\+xml;base64,/);
    // cached for a day: a second refresh sends nothing
    const before = fx!.log.length;
    expect((await media.refresh(catalogRecord())).fromCache).toBe(true);
    expect(fx!.log.length).toBe(before);
    expect(media.list().firmware.map((f) => f.id)).toEqual(['hub:skipper']);
  });

  it('never contacts denied hosts or the hub\'s mirrors and offers the maker\'s page instead', async () => {
    const media = await setup(MAKER_ROUTES());
    const rec = catalogRecord({ repo: undefined, site: 'https://www.baudgirl.com/fm1/', fmhub: undefined });
    rec.screenshots = [{ url: 'https://thefirmwarehub.com/fw/cards/skipper.webp', credit: 'Ada Maker', cached: null }];
    const m = await media.refresh(rec);
    expect(m.items).toEqual([]);
    expect(m.viewOnMakerSite).toBe('https://www.baudgirl.com/fm1/');
    expect(m.refused.map((r) => r.url)).toEqual(expect.arrayContaining(['https://www.baudgirl.com/fm1/', 'https://thefirmwarehub.com/fw/cards/skipper.webp']));
    expect(fx!.log).toEqual([]);
  });

  it('a host whose robots.txt answers 5xx is not fetched from; a redirect to a denied host is not stored', async () => {
    const media = await setup({
      ...MAKER_ROUTES(),
      'skipper.example/robots.txt': send('text/plain', 'down', 503),
      'raw.githubusercontent.com/adamaker/skipper/HEAD/card.png': (res) => { res.writeHead(302, { location: 'https://baudgirl.com/x.png' }); res.end(); },
    });
    const m = await media.refresh(catalogRecord());
    expect(m.refused.some((r) => r.reason.includes('skipper.example/robots.txt could not be read'))).toBe(true);
    expect(fx!.log.some((l) => l.startsWith('GET skipper.example/') && !l.endsWith('robots.txt'))).toBe(false);
    expect(m.items.some((i) => i.url.endsWith('card.png'))).toBe(false);
    expect(m.refused.find((r) => r.url.endsWith('card.png'))?.reason).toMatch(/redirected to a host FM1box does not fetch from/);
  });

  it('an oversized maker page is read only up to the cap (its head still counts); an oversized picture is refused', async () => {
    const big = '<html><head><meta property="og:image" content="/og.png"><meta name="theme-color" content="#e65014"></head><body>' + 'x'.repeat(2_000_000) + '</body></html>';
    const media = await setup({ ...MAKER_ROUTES(), 'skipper.example/': send('text/html', big) });
    const m = await media.refresh(catalogRecord());
    expect(m.items.some((i) => i.url === 'https://skipper.example/og.png')).toBe(true);
    expect(m.themeColor).toBe('#e65014');
    expect(m.notes.join('\n')).toMatch(/huge\.png.*cap/);
  });

  it('strict offline: refresh is refused before any request; the cached imagery keeps working', async () => {
    const media = await setup(MAKER_ROUTES());
    await media.refresh(catalogRecord());
    const sent = fx!.log.length;
    host!.offline = true;
    await expect(media.refresh(catalogRecord(), { force: true })).rejects.toMatchObject({ code: 'offline' });
    expect(() => media.startJob([catalogRecord()])).toThrow(/Strict offline/);
    expect(fx!.log.length).toBe(sent);
    const got = media.get('hub:skipper', { roles: ['hero', 'logo'] });
    expect(got.images.map((i) => i.role)).toEqual(['hero', 'logo', 'logo']);
    expect(got.images[0].dataUrl).toMatch(/^data:image\/png;base64,iVBOR/);
    expect(media.list().firmware[0].items.length).toBeGreaterThan(4);
  });

  it('background job refreshes several firmwares with a concurrency cap and reports progress', async () => {
    const media = await setup(MAKER_ROUTES());
    const recs = ['a', 'b', 'c', 'd'].map((x) => ({ ...catalogRecord({ site: undefined }), id: `hub:${x}`, name: x.toUpperCase() }));
    const job = media.startJob(recs);
    expect(job).toMatchObject({ total: 4, running: true });
    expect(media.startJob(recs)).toBe(job); // one job at a time
    const done = await media.waitForJob();
    expect(done).toMatchObject({ total: 4, done: 4, failed: 0, running: false });
    expect(media.list().firmware.map((f) => f.id).sort()).toEqual(['hub:a', 'hub:b', 'hub:c', 'hub:d']);
    // the same picture URL is stored once
    expect(readdirSync(join(media.root, 'blobs'))).toHaveLength(media.meta('hub:a')!.items.length);
    expect(fx!.log.filter((l) => l.endsWith('card.png'))).toHaveLength(1);
    expect(existsSync(join(media.root, 'index.json'))).toBe(true);
    expect(media.root).toMatch(/cache[\\/]hub-media$/);
  });
});

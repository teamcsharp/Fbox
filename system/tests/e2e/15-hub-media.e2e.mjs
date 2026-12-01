// Maker imagery in the running app: thumbnails and logos on cards, the Workbench product page, credits, the deny
// list, robots.txt, strict offline, and that no cached imagery ends up in a project or an export.
// Pictures come from a LOCAL fixture server (FM1BOX_HUB_MEDIA_BASE, honoured only with FM1BOX_E2E=1): the app maps
// https://<host>/<path> to <fixture>/<host>/<path> while every policy decision is made on the real URL. Nothing here
// reaches the internet; the network audit log is checked for that. The optional last test is the manual real run.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';

const HUB = '[data-testid="hub-browser"]';
const WB = '[data-testid="firmware-workbench"]';

/** A real PNG: a coloured block with a darker band (so the accent colour is measurable). */
function png(w, h, rgb, band = null) {
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.set(band && y > h * 0.7 ? band : rgb, y * (w * 3 + 1) + 1 + x * 3);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const LOGO_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" onload="window.__pwned=1"><script>window.__pwned=1</script><rect width="64" height="64" rx="12" fill="#ffffff"/><circle cx="32" cy="32" r="22" fill="#1e88e5"/><path d="M20 40 L32 16 L44 40 Z" fill="#0d47a1"/></svg>';
const SKIFF_README = `<p align="center"><img src="docs/skiff-logo.svg" alt="Skiff logo" width="160"></p>

[![CI](https://github.com/illuminus5/skiff/actions/workflows/ci.yml/badge.svg)](https://github.com/illuminus5/skiff/actions)

Skiff is a fast little **sampler and sequencer** for the M-VAVE FM-1, made by illuminus5.

![Main screen](docs/screen.png)
![Someone else's picture](https://i.imgur.com/notmine.png)

## Features

- 8 sample slots with **chop** and **stretch**
- Song mode: chain 16 patterns

## Install

1. Open the web installer.
2. Flash.
`;

function fixtureRoutes() {
  const t = (type, body, status = 200) => ({ type, body, status });
  return {
    // robots.txt per host: raw (404 = no restrictions), github.com (wildcard rules), the maker's Pages site (one disallow)
    'github.com/robots.txt': t('text/plain', 'User-agent: *\nDisallow: /*/raw/\nDisallow: /*/tree/\n'),
    'illuminus5.github.io/robots.txt': t('text/plain', 'User-agent: *\nDisallow: /skiff/private/\n'),
    'raw.githubusercontent.com/illuminus5/skiff/HEAD/README.md': t('text/plain', SKIFF_README),
    'raw.githubusercontent.com/illuminus5/skiff/HEAD/docs/skiff-logo.svg': t('image/svg+xml', LOGO_SVG),
    'raw.githubusercontent.com/illuminus5/skiff/HEAD/docs/screen.png': t('image/png', png(320, 180, [30, 30, 36], [30, 136, 229])),
    'github.com/illuminus5/skiff': t('text/html', '<html><head><meta property="og:image" content="https://opengraph.githubassets.com/1/illuminus5/skiff"><meta property="og:description" content="Sampler for the FM-1 - illuminus5/skiff"></head></html>'),
    'illuminus5.github.io/skiff/': t('text/html', '<html><head><meta property="og:image" content="https://illuminus5.github.io/skiff/og.png"><meta name="theme-color" content="#1e88e5"><meta name="description" content="Skiff: chop, stretch and sequence samples on your FM-1."><link rel="icon" type="image/png" sizes="192x192" href="/skiff/private/icon.png"></head><body><h1>Skiff</h1></body></html>'),
    'illuminus5.github.io/skiff/og.png': t('image/png', png(600, 315, [30, 136, 229], [13, 71, 161])),
    // SLOOP: only a README picture and the owner avatar as logo
    'raw.githubusercontent.com/isod89/sloop-fm1/HEAD/README.md': t('text/plain', '# SLOOP\n\nA looper firmware for the FM-1 with overdub and undo.\n\n![SLOOP](assets/sloop.png)\n'),
    'raw.githubusercontent.com/isod89/sloop-fm1/HEAD/assets/sloop.png': t('image/png', png(400, 225, [233, 30, 99], [136, 14, 79])),
    'github.com/isod89/sloop-fm1': t('text/html', '<html><head><meta property="og:image" content="https://repository-images.githubusercontent.com/42/sloop-social"></head></html>'),
    'repository-images.githubusercontent.com/42/sloop-social': t('image/png', png(640, 320, [233, 30, 99])),
    'avatars.githubusercontent.com/isod89': t('image/png', png(64, 64, [255, 193, 7])),
  };
}

async function startFixture() {
  const routes = fixtureRoutes();
  const log = [];
  const agents = [];
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://fixture');
    const key = url.pathname.slice(1);
    log.push(`${key}${url.search}`);
    agents.push(String(req.headers['user-agent'] ?? ''));
    const r = routes[key];
    if (!r) { res.writeHead(404, { 'content-type': 'text/plain' }); res.end('not found'); return; }
    res.writeHead(r.status, { 'content-type': r.type, 'content-length': Buffer.byteLength(r.body) });
    res.end(r.body);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { origin: `http://127.0.0.1:${server.address().port}`, log, agents, close: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }) };
}

function watch(page) {
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console.error: ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  return errors;
}
async function assertClean(a, errors) {
  const diag = await a.page.evaluate(() => window.__fm1boxDiag);
  assert.deepEqual(diag.csp, [], 'no CSP violations');
  assert.deepEqual(diag.errors, [], 'no renderer errors');
  assert.deepEqual(errors, [], 'no console errors / page errors');
  assert.equal(await a.page.evaluate(() => window.__pwned ?? null), null, 'no script from an SVG ever ran');
}
function walkFiles(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const n of readdirSync(dir)) { const p = join(dir, n); if (statSync(p).isDirectory()) walkFiles(p, out); else out.push(p); }
  return out;
}
async function search(page, text) {
  await page.click(`${HUB} input[type="search"]`);
  await page.keyboard.press('Control+A');
  await page.keyboard.type(text, { delay: 5 });
  await page.waitForFunction(([sel, q]) => document.querySelector(`${sel} .hub-results`)?.dataset.query === q, [HUB, text]);
}
async function closeWorkbench(page) {
  await page.click('[role="dialog"]:has([data-testid="firmware-workbench"]) button[aria-label="Close"]');
  await page.waitForSelector(WB, { state: 'detached' });
}

export const tests = {
  async 'maker imagery: cards, product page, credits, deny list, robots.txt, offline cache, nothing in projects or exports'({ launchApp }) {
    const fx = await startFixture();
    const a = await launchApp({ env: { FM1BOX_HUB_MEDIA_BASE: fx.origin } });
    const errors = watch(a.page);
    const { page } = a;
    try {
      await page.waitForSelector('.fm-app[data-ready="true"]');
      const created = await a.tool('project.create', { name: 'Media' });
      assert.equal(created.ok, true);
      await page.click('.fm-workspace-tabs [data-tab="anatomy"]');
      await page.waitForSelector(`${HUB} .hub-card`);

      // 1. selecting a firmware fetches its maker imagery once; the details show the maker's picture and logo
      await search(page, 'skiff');
      await page.locator(`${HUB} .hub-results [role="option"][data-id="hub:skiff"]`).click();
      await page.waitForSelector(`${HUB} [data-testid="hub-details"] .hub-thumb[data-has-media="true"]`, { timeout: 60_000 });
      const skiff = (await a.tool('hub.media.list', { ids: ['hub:skiff'] })).data.firmware[0];
      const roles = Object.fromEntries(skiff.items.map((i) => [i.url, `${i.role}/${i.source}/${i.type}`]));
      assert.equal(roles['https://raw.githubusercontent.com/illuminus5/skiff/HEAD/docs/skiff-logo.svg'], 'logo/readme/svg');
      assert.equal(roles['https://illuminus5.github.io/skiff/og.png'], 'hero/maker-site/png', JSON.stringify(roles));
      assert.equal(roles['https://raw.githubusercontent.com/illuminus5/skiff/HEAD/docs/screen.png'], 'gallery/readme/png');
      assert.equal(skiff.themeColor, '#1e88e5');
      assert.equal(skiff.tagline, 'Skiff: chop, stretch and sequence samples on your FM-1.');
      for (const it of skiff.items) { assert.equal(it.maker, 'illuminus5'); assert.match(it.note, /© illuminus5\. Shown to identify Skiff/); assert.match(it.fetchedAt, /^\d{4}-/); }
      const refusedWhy = Object.fromEntries(skiff.refused.map((r) => [r.url, r.reason]));
      assert.match(refusedWhy['https://i.imgur.com/notmine.png'], /not hosted by the maker/);
      assert.match(refusedWhy['https://illuminus5.github.io/skiff/private/icon.png'], /robots\.txt does not allow it/);
      assert.match(skiff.notes.join(' '), /no custom social preview/);
      await a.shot('hub-media-e2e-details');

      // 2. the toolbar fetches the visible firmwares in the background; cards then show thumbnail + logo
      await search(page, 'sloop');
      const sloopCard = page.locator(`${HUB} .hub-results [role="option"][data-id="hub:sloop"]`);
      await sloopCard.waitFor();
      const btn = page.locator(`${HUB} [data-testid="hub-media-refresh"]`);
      assert.match(await btn.getAttribute('title'), /makers' own sources/);
      await btn.click();
      await page.waitForSelector(`${HUB} .hub-results [data-id="hub:sloop"] .hub-thumb[data-has-media="true"] img.hub-thumb-logo`, { timeout: 60_000 });
      const sloop = (await a.tool('hub.media.list', { ids: ['hub:sloop'] })).data.firmware[0];
      assert.deepEqual(sloop.items.map((i) => `${i.role}/${i.source}`).sort(), ['gallery/readme', 'hero/social-preview', 'logo/github-avatar'].sort());
      assert.match(await page.locator(`${HUB} [data-id="hub:sloop"] .hub-thumb-credit`).innerText(), /©/);
      await page.click(`${HUB} button[aria-label="List view"]`);
      await page.waitForSelector(`${HUB} .hub-row[data-id="hub:sloop"] .hub-thumb-small[data-has-media="true"]`);
      await page.click(`${HUB} button[aria-label="Grid view"]`);
      await search(page, 's');
      await a.shot('hub-media-e2e-browser');

      // 3. the Workbench Overview is the maker's product page: accent header, logo, tagline, hero, gallery, README, credits
      await search(page, 'skiff');
      await page.locator(`${HUB} .hub-results [role="option"][data-id="hub:skiff"]`).dblclick();
      await page.waitForSelector(`${WB} [data-testid="hub-product-page"][data-has-media="true"]`);
      await page.waitForSelector(`${WB} [data-testid="hub-pp-hero"] img`);
      await page.waitForSelector(`${WB} .hub-pp-readme .fmd-readable`);
      const pp = page.locator(`${WB} [data-testid="hub-product-page"]`);
      await page.waitForFunction((sel) => !!document.querySelector(`${sel} [data-testid="hub-product-page"]`)?.dataset.accent, WB);
      const accent = await pp.getAttribute('data-accent');
      const headBg = await page.locator(`${WB} .hub-pp-head`).evaluate((el) => getComputedStyle(el).backgroundColor);
      assert.match(accent, /^#[0-9a-f]{6}$/);
      assert.notEqual(headBg, 'rgba(0, 0, 0, 0)', 'the header is painted in the maker\'s colour');
      const ppText = await pp.innerText();
      assert.match(ppText, /Skiff: chop, stretch and sequence samples on your FM-1\./);
      assert.match(ppText, /sampler and sequencer/, 'the README is rendered');
      assert.match(ppText, /belong to their makers/);
      assert.ok((await page.locator(`${WB} .hub-pp .hub-credit`).count()) >= 3, 'pictures and text blocks carry credits');
      assert.equal(await page.locator(`${WB} .hub-pp-readme img`).count() >= 1, true, 'README pictures come from the cache');
      assert.equal(await page.locator(`${WB} .hub-pp-readme`).evaluate((el) => el.innerHTML.includes('<script')), false);
      assert.match(await page.locator(`${WB} .hub-pp-logo`).getAttribute('src'), /^data:image\/svg\+xml;base64,/);
      assert.ok((await page.locator(`${WB} .hub-pp-gallery .hub-pp-shot`).count()) >= 2);
      await page.locator(`${WB} .hub-pp-gallery .hub-pp-shot`).nth(1).click();
      assert.match(await page.locator(`${WB} tr[data-feature="emulate"]`).innerText(), /Emulate/, 'FM1box facts follow the product page');
      await a.shot('hub-media-e2e-product');
      await closeWorkbench(page);

      // 4. a denied maker site: nothing is requested, the product page links to the maker's site instead
      await search(page, 'baud girl');
      const bg = page.locator(`${HUB} .hub-results [role="option"]`).first();
      const bgId = await bg.getAttribute('data-id');
      await bg.dblclick();
      await page.waitForSelector(`${WB} [data-testid="hub-view-on-maker-site"]`, { timeout: 30_000 });
      const bgMedia = (await a.tool('hub.media.list', { ids: [bgId] })).data.firmware[0];
      assert.match(bgMedia.viewOnMakerSite, /baudgirl\.com/);
      assert.equal(bgMedia.items.length, 0);
      await a.shot('hub-media-e2e-denied');
      await closeWorkbench(page);

      // 5. rules visible in what was requested: never the hub, never the denied host, robots.txt first, identifying UA
      for (const l of fx.log) assert.doesNotMatch(l, /thefirmwarehub\.com|baudgirl\.com|i\.imgur\.com|\/private\/|opengraph\.githubassets/, `requested ${l}`);
      for (const host of ['github.com', 'illuminus5.github.io', 'raw.githubusercontent.com']) {
        const first = fx.log.findIndex((l) => l.startsWith(`${host}/`));
        assert.equal(fx.log[first], `${host}/robots.txt`, `${host}: robots.txt is read before anything else`);
        assert.equal(fx.log.filter((l) => l === `${host}/robots.txt`).length, 1, `${host}: robots.txt read once`);
      }
      assert.ok(fx.agents.every((ua) => /^FM1box\/\S+ \(firmware browser\)$/.test(ua)), `identifying User-Agent (${[...new Set(fx.agents)].join(' | ')})`);
      const audit = (await a.tool('net.auditLog', { limit: 1000 })).data.entries;
      const publicHosts = audit.filter((e) => e.decision !== 'deny' && !/^(127\.0\.0\.1|localhost|::1)$/.test(e.host ?? ''));
      assert.deepEqual(publicHosts, [], `nothing but the loopback fixture was contacted: ${JSON.stringify(publicHosts).slice(0, 300)}`);

      // 6. cached imagery never travels: it lives in the app cache only — not in the project, not in exports
      const mediaRoot = join(a.userData, 'cache', 'hub-media');
      const blobs = walkFiles(join(mediaRoot, 'blobs'));
      assert.ok(blobs.length >= 5, `pictures cached under the user data cache (${blobs.length})`);
      const blobSha = new Set(blobs.map((p) => createHash('sha256').update(readFileSync(p)).digest('hex')));
      const blobB64 = blobs.map((p) => readFileSync(p).toString('base64').slice(0, 80));
      assert.equal((await a.tool('hub.addToProject', { id: 'hub:skiff', role: 'donor' })).ok, true);
      const exp = await a.tool('docs.export', { source: { type: 'project', id: 'firmware-page', screenshots: false }, style: 'firmware-card', format: 'html', destination: 'project' });
      assert.equal(exp.ok, true, JSON.stringify(exp).slice(0, 300));
      const html = readFileSync(exp.data.path, 'utf8');
      assert.match(html, /Skiff/);
      assert.match(html, /© illuminus5/, 'the export credits the donor firmware\'s maker');
      assert.match(html, /exported files do not include them/);
      for (const b of blobB64) assert.ok(!html.includes(b), 'no cached maker picture is embedded in an exported document');
      const projectFiles = walkFiles(created.data.path);
      for (const f of projectFiles) {
        assert.ok(!blobSha.has(createHash('sha256').update(readFileSync(f)).digest('hex')), `${f} is not a cached maker picture`);
        assert.doesNotMatch(f.replace(/\\/g, '/'), /hub-media/);
      }
      const cc = await a.tool('app.customerCopy.plan', {});
      if (cc.ok) {
        assert.ok(cc.data.excluded.some((e) => /firmware library and catalog caches/i.test(e.what)), 'the customer copy plan lists caches as excluded');
        assert.ok(!JSON.stringify(cc.data.entries ?? []).includes('hub-media'), 'no hub-media file is planned into a customer copy');
      }

      // 7. strict offline: fetching is refused; cached imagery keeps working
      assert.equal((await a.tool('policy.set', { offline: true })).ok, true);
      const before = fx.log.length;
      const refused = await a.tool('hub.media.refresh', { id: 'hub:skiff', force: true });
      assert.equal(refused.ok, false);
      assert.match(`${refused.error.code} ${refused.error.message}`, /offline/i);
      const cached = await a.tool('hub.media.get', { id: 'hub:skiff', roles: ['hero', 'logo'] });
      assert.equal(cached.ok, true);
      assert.ok(cached.data.images.length >= 2 && cached.data.images.every((i) => i.dataUrl.startsWith('data:image/')));
      await page.waitForSelector(`${HUB} [data-testid="hub-offline"]`);
      await search(page, 'skiff');
      await page.locator(`${HUB} .hub-results [role="option"][data-id="hub:skiff"]`).dblclick();
      await page.waitForSelector(`${WB} [data-testid="hub-pp-hero"] img`);
      await closeWorkbench(page);
      assert.equal(fx.log.length, before, 'nothing was requested under strict offline');
      await assertClean(a, errors);
      return { metrics: { requests: fx.log.length, skiffPictures: skiff.items.length, sloopPictures: sloop.items.length, refusedForSkiff: skiff.refused.length, accent, cachedBlobs: blobs.length, exportBytes: html.length } };
    } finally { await a.cleanup(); await fx.close(); }
  },

  async 'MANUAL real run: maker imagery of the 10 most popular FM-1 firmwares from the real sources (FM1BOX_REAL_MEDIA=1)'({ launchApp }) {
    if (process.env.FM1BOX_REAL_MEDIA !== '1') return { status: 'SKIPPED', reason: 'manual run only: reaches the internet (set FM1BOX_REAL_MEDIA=1); tests never do by default' };
    const ids = ['hub:sloop', 'hub:jiant', 'hub:skiff', 'hub:felucca', 'hub:amb', 'hub:fmini', 'hub:obervave', 'hub:mutable', 'hub:melodee', 'hub:dinghy'];
    const a = await launchApp();
    const { page } = a;
    try {
      await page.waitForSelector('.fm-app[data-ready="true"]');
      await a.tool('project.create', { name: 'Real media' });
      const hubRefresh = await a.tool('hub.refresh', { source: 'firmware-hub' });
      const job = await a.tool('hub.media.refresh', { ids });
      assert.equal(job.ok, true, JSON.stringify(job).slice(0, 300));
      for (let i = 0; i < 600; i++) {
        const l = await a.tool('hub.media.list', { ids });
        if (!l.data.job?.running) break;
        await page.waitForTimeout(1000);
      }
      const list = (await a.tool('hub.media.list', { ids })).data;
      const per = Object.fromEntries(list.firmware.map((m) => [m.id, {
        pictures: m.items.map((i) => `${i.role}:${i.source}:${new URL(i.url).hostname}`), tagline: m.tagline, themeColor: m.themeColor, readme: !!m.readme,
        refused: m.refused.map((r) => `${r.url} — ${r.reason}`).slice(0, 8), notes: m.notes.slice(0, 6), viewOnMakerSite: m.viewOnMakerSite,
      }]));
      await page.click('.fm-workspace-tabs [data-tab="anatomy"]');
      await page.waitForSelector(`${HUB} .hub-card`);
      await page.click(`${HUB} .hub-sources [role="tab"][data-source="firmware-hub"]`);
      await page.waitForTimeout(500);
      await page.waitForFunction((sel) => document.querySelectorAll(`${sel} .hub-thumb[data-has-media="true"]`).length >= 6, HUB, { timeout: 60_000 }).catch(() => undefined);
      await page.waitForTimeout(1500);
      await a.shot('hub-media-browser');
      await search(page, 'felucca');
      await page.locator(`${HUB} .hub-results [role="option"][data-id="hub:felucca"]`).dblclick();
      await page.waitForSelector(`${WB} [data-testid="hub-product-page"]`);
      await page.waitForSelector(`${WB} [data-testid="hub-pp-hero"] img`, { timeout: 30_000 }).catch(() => undefined);
      await page.waitForTimeout(1500);
      await a.shot('hub-media-product-felucca');
      await closeWorkbench(page);
      await search(page, 'skiff');
      await page.locator(`${HUB} .hub-results [role="option"][data-id="hub:skiff"]`).dblclick();
      await page.waitForSelector(`${WB} [data-testid="hub-product-page"]`);
      await page.waitForTimeout(2000);
      await a.shot('hub-media-product-skiff');
      return { metrics: { hubRefresh: hubRefresh.ok ? hubRefresh.data.status ?? 'ok' : hubRefresh.error.message, job: list.job, firmware: per } };
    } finally { await a.cleanup(); }
  },
};

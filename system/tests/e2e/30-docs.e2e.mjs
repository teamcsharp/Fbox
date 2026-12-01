// OP-11 / OP-12 / OP-13: app-icon menu, splash + welcome on demand, the live changelog in the ledger and
// feature-index styles, product documentation in every style, generated project docs, HTML / PDF export.
// Real input (clicks, keys) throughout; nothing touches hardware. docs/changelog.md is restored afterwards.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const STYLES = ['ledger', 'feature-index', 'pdf-manual', 'firmware-card', 'hotkeys', 'readable'];

function watch(page) {
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console.error: ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  return errors;
}
async function assertClean(a, errors) {
  const diag = await a.page.evaluate(() => window.__fm1boxDiag);
  assert.ok(diag, 'renderer diagnostics buffer must exist');
  assert.deepEqual(diag.csp, [], 'no CSP violations');
  assert.deepEqual(diag.errors, [], 'no renderer errors');
  assert.ok(diag.features.some((f) => f.name === 'docs' && f.ok), 'the docs feature package registered');
  assert.deepEqual(errors, [], 'no console errors');
}
const ok = (r, what) => { assert.equal(r.ok, true, `${what}: ${JSON.stringify(r).slice(0, 400)}`); return r.data; };

async function openAppMenu(page, item) {
  await page.click('[data-testid="app-menu"]');
  await page.waitForSelector(`[data-menu-id="${item}"]`);
  await page.click(`[data-menu-id="${item}"]`);
}

/** A small project made through tools: three screens, a widget each, transitions, an instrument. */
async function fixtureProject(a) {
  ok(await a.tool('project.create', { name: 'Docs Fixture' }), 'project.create');
  const home = ok(await a.tool('screen.add', { name: 'Home' }), 'screen.add Home').screenId;
  const filter = ok(await a.tool('screen.add', { name: 'Filter' }), 'screen.add Filter').screenId;
  const env = ok(await a.tool('screen.add', { name: 'Envelope' }), 'screen.add Envelope').screenId;
  for (const [id, text] of [[home, 'HOME'], [filter, 'FILTER'], [env, 'ENV']]) ok(await a.tool('screen.addWidget', { screenId: id, type: 'text', x: 20, y: 20, props: { text } }), `text on ${text}`);
  ok(await a.tool('screen.addWidget', { screenId: filter, type: 'knob', x: 90, y: 100, name: 'Cutoff' }), 'knob');
  ok(await a.tool('flow.addTransition', { from: home, to: filter, trigger: { type: 'button', ref: 'button.EDIT', event: 'press' } }), 'home→filter');
  ok(await a.tool('flow.addTransition', { from: filter, to: env, trigger: { type: 'encoder', ref: 'encoder.2', event: 'cw' } }), 'filter→env');
  ok(await a.tool('flow.addTransition', { from: env, to: home, trigger: { type: 'button', ref: 'button.HOME', event: 'press' } }), 'env→home');
  const inst = await a.tool('instrument.add', { catalogId: 'fm1box.fmBell', name: 'Glass Bell' });
  return { home, filter, env, instrument: inst.ok };
}

export const tests = {
  async 'docs: app menu, splash, welcome, live changelog (ledger + feature index), docs in every style, project docs, HTML/PDF export'({ launchApp, systemDir }) {
    const changelogFile = resolve(systemDir, '../docs/changelog.md');
    const originalChangelog = readFileSync(changelogFile, 'utf8');
    const a = await launchApp();
    const { page } = a;
    const errors = watch(page);
    const metrics = {};
    try {
      await page.waitForSelector('.fm-app[data-ready="true"]');
      const appVersion = await page.evaluate(() => window.fm1box.appVersion);
      const fx = await fixtureProject(a);
      await page.waitForSelector('[data-testid="navigator"]');

      // ---- app-icon menu -------------------------------------------------------------------------
      await page.click('[data-testid="app-menu"]');
      for (const id of ['appmenu.splash', 'appmenu.welcome', 'appmenu.changelog', 'appmenu.docs', 'appmenu.about']) await page.waitForSelector(`[data-menu-id="${id}"]`);
      await a.shot('docs-app-menu');
      await page.keyboard.press('Escape');

      // ---- splash on demand: Escape and click both dismiss -----------------------------------------
      await openAppMenu(page, 'appmenu.splash');
      await page.waitForSelector('[data-testid="splash-overlay"]');
      assert.match(await page.textContent('[data-testid="splash-version"]'), new RegExp(`v${appVersion.replace(/\./g, '\\.')}`));
      await a.shot('docs-splash');
      await page.keyboard.press('Escape');
      await page.waitForSelector('[data-testid="splash-overlay"]', { state: 'detached' });
      await openAppMenu(page, 'appmenu.splash');
      await page.waitForSelector('[data-testid="splash-overlay"]');
      await page.mouse.click(400, 400);
      await page.waitForSelector('[data-testid="splash-overlay"]', { state: 'detached' });

      // ---- welcome over an open project -------------------------------------------------------------
      await openAppMenu(page, 'appmenu.welcome');
      await page.waitForSelector('[data-testid="welcome-overlay"]');
      assert.equal(await page.textContent('[data-testid="project-name"]'), 'Docs Fixture', 'the project stays open under the welcome screen');
      assert.ok(await page.locator('[data-testid="dock"]').count(), 'the dock is still mounted');
      await a.shot('docs-welcome-over-project');
      await page.keyboard.press('Escape');
      await page.waitForSelector('[data-testid="welcome-overlay"]', { state: 'detached' });

      // ---- about -------------------------------------------------------------------------------------
      await openAppMenu(page, 'appmenu.about');
      await page.waitForSelector('[data-testid="about-dialog"]');
      await page.waitForFunction((v) => document.querySelector('[data-testid="about-version"]')?.textContent === v, appVersion);
      await page.keyboard.press('Escape');

      // ---- changelog: ledger (OP-11 reference layout) -----------------------------------------------
      await openAppMenu(page, 'appmenu.changelog');
      await page.waitForSelector('[data-testid="changelog-viewer"][data-style="ledger"] .fmd-ledger-band');
      const ledger = await page.evaluate(() => {
        const root = document.querySelector('.fmd-ledger');
        const band = root.querySelector('.fmd-ledger-band');
        const ul = band.querySelector('.fmd-ledger-features');
        const cs = getComputedStyle(root);
        const ulcs = getComputedStyle(ul);
        const big = band.querySelectorAll('.fmd-ledger-big');
        return {
          head: root.querySelector('.fmd-ledger-head').textContent, version: big[0].textContent, date: big[1].textContent,
          download: band.querySelector('.fmd-ledger-dl')?.textContent ?? null, bullets: ul.querySelectorAll('li').length,
          background: cs.backgroundColor, columns: ulcs.columnCount, ulLeft: ul.getBoundingClientRect().left - root.getBoundingClientRect().left, rootWidth: root.getBoundingClientRect().width,
          bulletBefore: getComputedStyle(ul.querySelector('li'), '::before').borderRadius,
        };
      });
      assert.match(ledger.head, /OS\s*date\s*new update features:/);
      assert.equal(ledger.version, appVersion, 'the newest release matches the app version');
      assert.match(ledger.date, /^\d{4}\.\d{2}\.\d{2}$/);
      assert.equal(ledger.download, 'click to download');
      assert.ok(ledger.bullets >= 10, `bulleted features (${ledger.bullets})`);
      assert.equal(ledger.background, 'rgb(74, 74, 74)', 'dark grey page');
      assert.equal(ledger.columns, '3', 'features flow into columns');
      assert.ok(ledger.ulLeft >= ledger.rootWidth * 0.45, 'features sit on the right half');
      assert.equal(ledger.bulletBefore, '50%', 'round bullets');
      assert.match(await page.textContent('[data-testid="changelog-version-status"]'), /Up to date with FM1box/);
      await a.shot('docs-changelog-ledger');

      // ---- changelog: feature index (OP-12) ---------------------------------------------------------
      await page.selectOption('[data-testid="changelog-viewer"] [data-testid="docs-style"]', 'feature-index');
      await page.waitForSelector('[data-testid="changelog-viewer"][data-style="feature-index"] .fmd-index-row');
      const rowsAll = await page.locator('.fmd-index-row').count();
      assert.match(await page.textContent('[data-testid="fmd-index-counter"]'), /\d+ changes in \d+ groups/i);
      await page.click('.fmd-fi-headline');          // focus inside the document, then "/" focuses the search
      await page.keyboard.press('/');
      assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-testid')), 'fmd-index-search', '"/" focuses the search box');
      await page.keyboard.type('offline');
      await page.waitForFunction((n) => document.querySelectorAll('.fmd-index-row').length < n && document.querySelectorAll('.fmd-index-row').length > 0, rowsAll);
      const rowsSearch = await page.locator('.fmd-index-row').count();
      assert.match(await page.textContent('[data-testid="fmd-index-counter"]'), new RegExp(`${rowsSearch} of ${rowsAll}`));
      await page.fill('[data-testid="fmd-index-search"]', '');
      await page.click('.fmd-index-chip[data-group="area-security"]');
      await page.waitForFunction(() => [...document.querySelectorAll('.fmd-fi-group')].every((g) => g.getAttribute('data-group-id') === 'area-security'));
      const secRows = await page.locator('.fmd-index-row').count();
      assert.ok(secRows > 0 && secRows < rowsAll, 'chips filter groups');
      await page.click('[data-action="expand-all"]');
      assert.equal(await page.locator('.fmd-index-row.is-open').count(), secRows, 'expand all');
      await a.shot('docs-changelog-feature-index');
      await page.click('[data-action="collapse-all"]');
      assert.equal(await page.locator('.fmd-index-row.is-open').count(), 0, 'collapse all');
      await page.locator('.fmd-index-row .fmd-fi-rowhead').first().click();
      assert.equal(await page.locator('.fmd-index-row.is-open').count(), 1, 'one row expands with its +');
      await page.click('.fmd-index-chip[data-group="all"]');

      // ---- live update: append an entry from outside while the viewer is open ------------------------
      const probe = `docs: e2e live update probe ${Date.now().toString(36)}`;
      const t0 = Date.now();
      execFileSync(process.execPath, [resolve(systemDir, 'scripts/changelog.mjs'), 'add', probe], { cwd: systemDir, stdio: 'pipe' });
      await page.waitForFunction((text) => document.querySelector('[data-testid="changelog-viewer"]')?.textContent.includes(text), probe.replace(/^docs: /, ''), { timeout: 15_000 });
      metrics.liveUpdateMs = Date.now() - t0;
      await page.selectOption('[data-testid="changelog-viewer"] [data-testid="docs-style"]', 'ledger');
      await page.waitForFunction((text) => document.querySelector('.fmd-ledger')?.textContent.includes(text), probe.replace(/^docs: /, ''));
      await a.shot('docs-changelog-live-update');
      // version filter + search in the viewer
      await page.fill('[data-testid="changelog-viewer"] [data-testid="docs-search"]', 'emulator');
      await page.waitForFunction(() => document.querySelectorAll('.fmd-ledger-features li').length > 0 && [...document.querySelectorAll('.fmd-ledger-features li')].every((li) => /emulator/i.test(li.textContent)));
      await page.fill('[data-testid="changelog-viewer"] [data-testid="docs-search"]', '');
      await page.keyboard.press('Escape');
      await page.waitForSelector('[data-testid="changelog-viewer"]', { state: 'detached' });
      writeFileSync(changelogFile, originalChangelog);

      // ---- product documentation in every style ----------------------------------------------------
      await openAppMenu(page, 'appmenu.docs');
      await page.waitForSelector('[data-testid="docs-browser"]');
      await page.click('[data-doc-key="product:setup.md"]');
      await page.waitForSelector('[data-testid="docs-view"][data-doc-id="product-setup-md"]');
      for (const style of STYLES) {
        await page.selectOption('[data-testid="docs-view"] [data-testid="docs-style"]', style);
        await page.waitForSelector(`[data-testid="docs-view"][data-style="${style}"] .fmd-${style}`);
        await a.shot(`docs-doc-${style}`);
      }
      // outline navigation scrolls the document
      const outline = page.locator('[data-testid="docs-view"] [data-testid="docs-outline"] button');
      if (await outline.count() > 2) {
        await outline.nth(2).click();
        await page.waitForTimeout(200);
      }
      // generated app reference (every registered tool) and app hotkeys
      await page.click('[data-doc-key="app:reference"]');
      await page.waitForSelector('[data-testid="docs-view"][data-doc-kind="reference"]');
      assert.match(await page.textContent('[data-testid="docs-view"]'), /docs\.render/);
      await page.click('[data-doc-key="app:hotkeys"]');
      await page.waitForSelector('[data-testid="docs-view"][data-doc-kind="hotkeys"]');
      await page.selectOption('[data-testid="docs-view"] [data-testid="docs-style"]', 'hotkeys');
      await page.waitForSelector('.fmd-hotkeys kbd');
      await a.shot('docs-app-hotkeys');
      await page.keyboard.press('Escape');

      // ---- generated project docs (tools) -----------------------------------------------------------
      const manual = ok(await a.tool('docs.generateProject', { kind: 'manual', screenshots: true }), 'manual');
      assert.match(manual.markdown, /## How-to guides/);
      assert.match(manual.markdown, /To reach the Filter page: from Home press EDIT\./);
      assert.ok(manual.screenshots.length >= 3, `screenshots rendered (${manual.screenshots.length})`);
      const again = ok(await a.tool('docs.generateProject', { kind: 'manual', screenshots: true }), 'manual again');
      assert.equal(again.sha256, manual.sha256, 'deterministic output');
      const pitch = ok(await a.tool('docs.generateProject', { kind: 'pitch', screenshots: true }), 'pitch');
      assert.match(pitch.markdown, /## What you can do in 60 seconds/);
      const hotkeys = ok(await a.tool('docs.generateProject', { kind: 'hotkeys', screenshots: false }), 'hotkeys');
      assert.match(hotkeys.markdown, /\| EDIT \|/);
      metrics.instrumentAdded = fx.instrument;

      // ---- project docs panel (Testing workspace) ----------------------------------------------------
      await page.click('.fm-workspace-tabs [data-tab="testing"]');
      await page.waitForSelector('[data-testid="dock"][data-workspace="testing"]');
      const projectTab = page.locator('[data-testid="dock"] .dv-default-tab-content', { hasText: 'Project docs' });
      await projectTab.first().click();
      await page.waitForSelector('[data-testid="project-docs-view"]', { timeout: 30_000 });
      await page.waitForSelector('[data-testid="project-docs-view"] .fmd-root img');
      await a.shot('docs-project-manual');
      for (const kind of ['pitch', 'hotkeys']) {
        await page.selectOption('[data-testid="project-docs-kind"]', kind);
        await page.waitForSelector(`[data-testid="project-docs"][data-kind="${kind}"][data-busy="false"] [data-testid="project-docs-view"]`, { timeout: 30_000 });
        await page.waitForSelector(`[data-testid="project-docs-view"][data-doc-id="project-${kind}"]`);
        await a.shot(`docs-project-${kind}`);
      }

      // ---- exports ---------------------------------------------------------------------------------
      const html = ok(await a.tool('docs.export', { source: { type: 'project', id: 'manual', screenshots: true }, style: 'pdf-manual', format: 'html', destination: 'project' }), 'export html');
      assert.ok(existsSync(html.path) && /reports[\\/]docs[\\/]/.test(html.path), html.path);
      const htmlText = readFileSync(html.path, 'utf8');
      assert.ok(htmlText.startsWith('<!doctype html>'));
      assert.ok(!/<script/i.test(htmlText) && !/(src|href)="https?:/i.test(htmlText), 'self-contained HTML');
      assert.match(htmlText, /src="data:image\/png;base64,/);
      const pdf = ok(await a.tool('docs.export', { source: { type: 'project', id: 'manual', screenshots: true }, style: 'pdf-manual', format: 'pdf', destination: 'project' }), 'export pdf');
      assert.ok(existsSync(pdf.path));
      const pdfBytes = readFileSync(pdf.path);
      assert.equal(pdfBytes.subarray(0, 5).toString('latin1'), '%PDF-');
      metrics.pdfBytes = pdfBytes.length;
      const clHtml = ok(await a.tool('docs.export', { source: { type: 'product', id: 'changelog.md' }, style: 'ledger', format: 'html', destination: 'workspace' }), 'changelog html');
      assert.ok(existsSync(clHtml.path) && readFileSync(clHtml.path, 'utf8').includes('new update features:'));
      const md = ok(await a.tool('docs.export', { source: { type: 'project', id: 'pitch' }, format: 'md', destination: 'workspace' }), 'md');
      assert.ok(readFileSync(md.path, 'utf8').includes('## Highlights'));
      // the UI export menu
      await page.click('[data-testid="project-docs-view"] [data-testid="docs-export"]');
      await page.click('[data-menu-id="docs.export.pdf.workspace"]');
      await page.waitForSelector('[data-testid="docs-export-result"]', { timeout: 60_000 });
      const uiPdf = (await page.getAttribute('[data-testid="docs-export-result"]', 'title')) ?? '';
      assert.ok(existsSync(uiPdf) && readFileSync(uiPdf).subarray(0, 5).toString('latin1') === '%PDF-', `UI PDF export ${uiPdf}`);
      // path validation: outside the workspace / project is refused
      const outside = await a.tool('app.docs.exportPdf', { html: htmlText, path: resolve(a.userData, 'outside.pdf') });
      assert.equal(outside.ok, false);
      assert.equal(outside.error.code, 'path_not_allowed');
      const traversal = await a.tool('app.docs.exportPdf', { html: htmlText, path: `${a.workspace}\\..\\escape.pdf` });
      assert.equal(traversal.ok, false);
      const styles = ok(await a.tool('docs.styles', {}), 'styles');
      assert.deepEqual(styles.styles.map((s) => s.id).sort(), [...STYLES].sort());
      const cov = ok(await a.tool('docs.coverage', {}), 'coverage');
      metrics.toolsDescribed = `${cov.tools.described}/${cov.tools.total}`;

      await assertClean(a, errors);
      return { metrics };
    } finally {
      writeFileSync(changelogFile, originalChangelog);
      await a.cleanup();
    }
  },
};

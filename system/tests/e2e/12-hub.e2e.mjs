// Firmware Hub browser + Firmware Workbench popup in the running app (§9, OP-3..OP-6; R9.1–R9.6, N1, N5, N9).
// Everything here is offline: catalogues come from the bundled seed, packages from vendor/ on disk. Nothing touches hardware.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { basename, join, resolve } from 'node:path';

const vendorRoots = [resolve(process.cwd(), 'vendor'), resolve(process.cwd(), '../vendor')];
const findVendor = (rel) => vendorRoots.map((r) => join(r, rel)).find((p) => existsSync(p)) ?? null;
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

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
  assert.deepEqual(errors, [], 'no console errors');
}
const HUB = '[data-testid="hub-browser"]';
async function openHub(a, name = 'Hub') {
  await a.page.waitForSelector('.fm-app[data-ready="true"]');
  const created = await a.tool('project.create', { name });
  assert.equal(created.ok, true, JSON.stringify(created));
  await a.page.click('.fm-workspace-tabs [data-tab="anatomy"]');
  await a.page.waitForSelector('[data-testid="dock"][data-workspace="anatomy"]');
  await a.page.waitForSelector(`${HUB} .hub-card`);
  return created.data;
}

export const tests = {
  async 'explore'({ launchApp }) {
    const a = await launchApp();
    const errors = watch(a.page);
    const { page } = a;
    try {
      await openHub(a);
      for (const [i, name] of ['The Firmware Hub', 'fm1-editor.com', 'M-VAVE official'].entries()) {
        await page.locator(`${HUB} .hub-sources [role="tab"]`, { hasText: name }).click();
        await page.waitForTimeout(400);
        console.log(name, await page.locator(`${HUB} .hub-card`).count(), await page.locator(`${HUB} .hub-chips .fm-muted`).last().innerText());
        await a.shot('hub12-explore-src' + i);
      }
      await page.locator(`${HUB} .hub-sources [role="tab"]`, { hasText: 'All sources' }).click();
      await page.fill(`${HUB} input[type="search"]`, 'baud');
      await page.waitForTimeout(500);
      await a.shot('hub12-explore-search');
      await page.click(`${HUB} [aria-label="List view"]`);
      await page.waitForTimeout(200);
      await page.locator(`${HUB} .hub-row`).first().click();
      await page.waitForTimeout(500);
      await a.shot('hub12-explore-list');
      await page.click(`${HUB} .hub-details button:has-text("Open workbench")`);
      await page.waitForSelector('[data-testid="firmware-workbench"]');
      await page.waitForTimeout(500);
      await a.shot('hub12-explore-wb-overview');
      for (const t of ['Versions', 'Package', 'Documentation']) {
        const tab = page.locator('[data-testid="firmware-workbench"] [role="tab"]', { hasText: t });
        if (await tab.count()) { await tab.click(); await page.waitForTimeout(600); await a.shot('hub12-explore-wb-' + t); } else console.log('no tab', t);
      }
      console.log(errors);
    } finally { await a.cleanup(); }
  },
};

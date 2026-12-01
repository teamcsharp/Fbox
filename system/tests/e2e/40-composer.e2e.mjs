// Firmware Composer in the running app with real input (mandate §11, OP-10, gate G5): analyse two firmwares,
// browse their elements on the Composer board (Deployment workspace), DRAG the Felucca-Engines ANALOG engine onto the
// composition with the mouse, pick Dinghy's main page (several routines ticked and extracted together) and its
// OCT-/OCT+ control handling, copy them into the project, generate the adapters, then "Build & test" from the board.
// Offline: firmware comes from vendor/ on disk. Nothing touches the physical FM-1 (emulator only).
// Needs a build with the composer wired (PM wiring, or the private build packages/composer/e2e/electron.vite.composer.config.mjs).
import assert from 'node:assert/strict';
import { existsSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const vendorRoots = [resolve(process.cwd(), 'vendor'), resolve(process.cwd(), '../vendor'), resolve(process.cwd(), '../../vendor'), resolve(process.cwd(), '../../../vendor')];
const findVendor = (rel) => vendorRoots.map((r) => join(r, rel)).find((p) => existsSync(p)) ?? null;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const BOARD = '[data-testid="composer-board"]';

function watch(page) {
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console.error: ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  return errors;
}
async function tool(a, name, input) {
  const r = await a.tool(name, input ?? {});
  if (!r.ok) throw new Error(`${name} failed: ${r.error.code}: ${r.error.message}`);
  return r.data;
}
async function selectFirmware(page, firmwareId) {
  const btn = page.locator(`${BOARD} [data-testid="composer-fw"][data-firmware="${firmwareId}"]`).first();
  await btn.waitFor({ timeout: 20_000 });
  await btn.click();
  await page.waitForFunction(([sel, id]) => document.querySelector(`${sel} [data-testid="composer-fw"][data-firmware="${id}"]`)?.classList.contains('is-active'), [BOARD, firmwareId]);
}
const card = (page, id) => page.locator(`${BOARD} [data-testid="composer-element"][data-id="${id}"]`);
const cards = (page) => page.evaluate((sel) => document.querySelectorAll(`${sel} [data-testid="composer-card"]`).length, BOARD);

/** The dev checkout's toolchains, platform and SDK sources (an unpackaged build does not bundle them). */
function devEnv(systemDir) {
  return {
    FM1BOX_TOOLCHAINS_DIR: join(systemDir, '.cache', 'toolchains'),
    FM1BOX_FELUCCA_BSP: findVendor('upstream/hugelton__felucca-bsp') ?? '',
    FM1BOX_SDK_NATIVE_DIR: join(systemDir, 'packages', 'sdk', 'native'),
  };
}

/** Everything up to generated adapters, through the UI with the mouse and the keyboard. Returns the project. */
async function composeThroughUi(a, trees, step) {
  const { page } = a;
  await page.waitForSelector('.fm-app[data-ready="true"]');
  const project = await tool(a, 'project.create', { name: 'Composer e2e' });
  const t0 = Date.now();
  await tool(a, 'anatomy.analyze', { firmwareId: 'github:hugelton/Felucca-Engines', version: 'checkout', name: 'Felucca-Engines', sourceDir: trees.engines, license: 'MIT', family: 'Felucca' });
  await tool(a, 'anatomy.analyze', { firmwareId: 'github:zvenson/dinghy', version: '0.6.1', name: 'Dinghy', sourceDir: trees.dinghy, packagePath: trees.dinghyPkg, license: 'GPL-3.0-only', family: 'Dinghy' });
  step('analysed', { ms: Date.now() - t0 });

  await page.click('.fm-workspace-tabs [data-tab="deployment"]');
  await page.waitForSelector(BOARD, { timeout: 20_000 });
  await page.click(`${BOARD} [aria-label="Reload firmware list"]`);
  await a.shot('composer40-01-board');

  // A: Felucca-Engines -> instruments -> click ANALOG for its plan, then drag it onto the composition
  await selectFirmware(page, 'github:hugelton/Felucca-Engines');
  await page.selectOption(`${BOARD} select[aria-label="Element kind"]`, 'instrument');
  const analog = card(page, 'instrument:eng-analog-eng-analog');
  await analog.waitFor({ timeout: 60_000 });
  assert.equal(await analog.getAttribute('data-verdict'), 'adaptable');
  await analog.click();
  await page.waitForSelector(`${BOARD} [data-testid="composer-plan"]`, { timeout: 30_000 });
  const planText = await page.locator(`${BOARD} [data-testid="composer-plan"]`).innerText();
  assert.match(planText, /adaptable/);
  assert.match(planText, /MIT/);
  await a.shot('composer40-02-plan-analog');
  await analog.dragTo(page.locator(`${BOARD} [data-testid="composer-dropzone"]`));
  await page.waitForFunction((sel) => document.querySelectorAll(`${sel} [data-testid="composer-card"]`).length === 1, BOARD, { timeout: 30_000 });
  step('dragged ANALOG onto the board', { cards: await cards(page) });

  // B: Dinghy -> studied widget routines -> draw_head with the routines drawn with it, ticked, added together
  await selectFirmware(page, 'github:zvenson/dinghy');
  await page.selectOption(`${BOARD} select[aria-label="Element kind"]`, 'widget');
  await page.click(`${BOARD} input[aria-label="Search elements"]`);
  await page.keyboard.type('draw_', { delay: 20 });
  const head = page.locator(`${BOARD} [data-testid="composer-element"]`, { hasText: 'draw_head' }).first();
  await head.waitFor({ timeout: 60_000 });
  await head.click();
  await page.waitForSelector(`${BOARD} [data-testid="composer-together"]`, { timeout: 30_000 });
  const ticked = [];
  for (const n of ['draw_note', 'draw_keys', 'draw_status', 'draw_midi']) {
    const box = page.locator(`${BOARD} [data-testid="composer-together-item"][data-name="${n}"]`);
    if (await box.count()) { await box.check(); ticked.push(n); }
  }
  assert.deepEqual(ticked, ['draw_note', 'draw_keys', 'draw_status', 'draw_midi'], 'the page routines are offered together');
  await page.click(`${BOARD} [data-testid="composer-add-together"]`);
  await page.waitForFunction((sel) => document.querySelectorAll(`${sel} [data-testid="composer-card"]`).length === 2, BOARD, { timeout: 30_000 });
  step('added the Dinghy page', { ticked });

  // B: the OCT-/OCT+ handling (its Add button)
  await page.fill(`${BOARD} input[aria-label="Search elements"]`, '');
  await page.selectOption(`${BOARD} select[aria-label="Element kind"]`, 'input');
  const oct = card(page, 'input:dinghy-btn-oct-up');
  await oct.waitFor({ timeout: 60_000 });
  await oct.locator('[data-testid="composer-add"]').click();
  await page.waitForFunction((sel) => document.querySelectorAll(`${sel} [data-testid="composer-card"]`).length === 3, BOARD, { timeout: 30_000 });
  await a.shot('composer40-03-composition');

  // conflicts / licences / budget
  await page.waitForSelector(`${BOARD} [data-testid="composer-licences"]`, { timeout: 60_000 });
  const licence = await page.locator(`${BOARD} [data-testid="composer-licences"]`).innerText();
  assert.match(licence, /GPL-3\.0-only \(whole firmware\)/, 'MIT engine + GPL page = a GPL-3.0-only firmware');
  assert.equal(Number(await page.locator(`${BOARD} [data-testid="composer-conflicts"]`).getAttribute('data-blocking')), 0);
  assert.ok(await page.locator(`${BOARD} [data-testid="composer-budget"]`).count());

  // copy every element into the project
  const copyButtons = page.locator(`${BOARD} [data-testid="composer-card"] [data-testid="composer-copy"]`);
  const nCopy = await copyButtons.count();
  for (let i = 0; i < nCopy; i++) { await copyButtons.nth(i).click(); await sleep(1500); }
  let p = null;
  for (let i = 0; i < 40; i++) {
    p = (await tool(a, 'project.get', {})).project;
    if (p.provenance.filter((x) => /^composer:/.test(x.origin)).length >= nCopy && Object.keys(p.components).length) break;
    await sleep(500);
  }
  const sourceIns = Object.values(p.instruments).filter((i) => i.kind === 'source');
  assert.ok(sourceIns.some((i) => i.sourceRef?.firmwareId === 'github:hugelton/Felucca-Engines'), 'ANALOG is a source instrument with sourceRef');
  assert.ok(Object.values(p.components).some((c) => /anatomy:github:zvenson\/dinghy/.test(c.provenance?.origin ?? '')), 'the Dinghy page is an editable canvas component with provenance');
  assert.ok(p.controlMap.some((m) => m.controlId === 'button.OCT_UP' && m.action.ref === 'composer.octave'), 'OCT+ is in the control map');
  assert.ok(p.licenses.some((l) => /licence of the composed firmware/.test(l.scope) && l.spdx === 'GPL-3.0-only'));
  step('copied into the project', { instruments: sourceIns.map((i) => i.name), components: Object.keys(p.components).length, controlMap: p.controlMap.map((m) => `${m.controlId}->${m.action.ref}`), licences: p.licenses.map((l) => l.spdx) });

  // generate adapters
  await page.click(`${BOARD} [data-testid="composer-generate"]`);
  await page.waitForSelector(`${BOARD} [data-testid="composer-generated"]`, { timeout: 120_000 });
  const gen = await page.locator(`${BOARD} [data-testid="composer-generated"]`).innerText();
  assert.doesNotMatch(gen, /⚠/, `generation without problems: ${gen}`);
  assert.ok(existsSync(join(project.path, 'src', 'composer', 'composer_app.c')));
  await a.shot('composer40-04-generated');
  return project;
}

const needed = () => ({ engines: findVendor('upstream/hugelton__Felucca-Engines'), dinghy: findVendor('upstream/zvenson__dinghy'), dinghyPkg: findVendor('hub-samples/dinghy-0.6.1/dinghy-0.6.1.fwsc') });
async function wired(a) {
  await a.page.waitForSelector('.fm-app[data-ready="true"]');
  const tools = await a.page.evaluate(() => window.fm1box.listTools());
  return new Set((Array.isArray(tools) ? tools : tools.tools ?? []).map((t) => t.name ?? t)).has('composer.plan');
}

export const tests = {
  async 'compose by drag and click: plan, drag, page routines together, controls, copy to project, generate'({ launchApp, resultsDir }) {
    const trees = needed();
    const missing = Object.entries(trees).filter(([, v]) => !v).map(([k]) => k);
    if (missing.length) return { status: 'BLOCKED', reason: `vendor files not present: ${missing.join(', ')}` };
    const a = await launchApp();
    const errors = watch(a.page);
    const steps = [];
    const step = (name, data) => { steps.push({ name, ...data }); console.log(name, JSON.stringify(data)); };
    try {
      if (!(await wired(a))) return { status: 'BLOCKED', reason: 'the composer is not wired into this build (no composer.* tools): build with packages/composer/e2e/electron.vite.composer.config.mjs or after the PM wiring' };
      await composeThroughUi(a, trees, step);
      assert.deepEqual(errors, [], 'no console errors');
      writeFileSync(join(resultsDir, 'composer-e2e-ui.json'), JSON.stringify({ ranAt: new Date().toISOString(), steps }, null, 2));
      return { metrics: { steps: steps.length } };
    } finally { await a.cleanup(); }
  },

  async 'Build & test from the board: SDK builds, WASI component test, emulator harness, integration and regression'({ launchApp, resultsDir, systemDir }) {
    const trees = needed();
    const missing = Object.entries(trees).filter(([, v]) => !v).map(([k]) => k);
    if (missing.length) return { status: 'BLOCKED', reason: `vendor files not present: ${missing.join(', ')}` };
    const a = await launchApp({ env: devEnv(systemDir) });
    const errors = watch(a.page);
    const steps = [];
    const step = (name, data) => { steps.push({ name, ...data }); console.log(name, JSON.stringify(data)); };
    try {
      if (!(await wired(a))) return { status: 'BLOCKED', reason: 'the composer is not wired into this build' };
      await composeThroughUi(a, trees, step);
      const { page } = a;
      // the engine's original behaviour is Felucca 1.8.4 (it plays ANALOG on track 1 at power-on): type its package path
      const felucca = findVendor('hub-samples/felucca-1.8.4/felucca-1.8.4.fwsc');
      if (felucca) {
        const field = page.locator(`${BOARD} [data-testid="composer-card"]`, { hasText: 'ANALOG' }).locator('[data-testid="composer-original"]');
        await field.click();
        await page.keyboard.type(felucca, { delay: 0 });
        await page.keyboard.press('Enter');
        let saved = false;
        for (let i = 0; i < 30 && !saved; i++) { await sleep(300); saved = JSON.stringify((await tool(a, 'project.get', {})).project.settings.composer ?? {}).includes('felucca-1.8.4.fwsc'); }
        assert.ok(saved, 'the original package was saved with the element');
        step('original for the audio regression', { felucca });
      }
      const tb = Date.now();
      await page.click(`${BOARD} [data-testid="composer-verify"]`);
      await page.waitForSelector(`${BOARD} [data-testid="composer-results"]`, { timeout: 25 * 60_000 });
      const res = page.locator(`${BOARD} [data-testid="composer-results"]`);
      const summary = { pass: Number(await res.getAttribute('data-pass')), fail: Number(await res.getAttribute('data-fail')), blocked: Number(await res.getAttribute('data-blocked')), ms: Date.now() - tb };
      const rows = await res.locator('tr[data-check]').evaluateAll((trs) => trs.map((r) => ({ id: r.dataset.check, status: r.dataset.status, detail: r.innerText.slice(0, 240) })));
      step('build & test', { summary, rows });
      await a.shot('composer40-05-results');
      assert.equal(summary.fail, 0, `no failing check: ${JSON.stringify(rows.filter((r) => r.status === 'FAIL'))}`);
      for (const kind of ['copies', 'upstream-test', 'harness-build', 'harness-run']) {
        const mine = rows.filter((r) => r.id.startsWith('component:') && r.id.endsWith(`:${kind}`));
        assert.ok(mine.length && mine.every((r) => r.status === 'PASS'), `component ${kind} checks pass (${JSON.stringify(mine)})`);
      }
      const tests = await tool(a, 'tests.list', {});
      assert.ok(tests.length >= rows.length, 'every check is recorded as a project test');
      assert.deepEqual(errors, [], 'no console errors');
      writeFileSync(join(resultsDir, 'composer-e2e-build.json'), JSON.stringify({ ranAt: new Date().toISOString(), summary, steps }, null, 2));
      const blocked = rows.filter((r) => r.status === 'BLOCKED');
      if (blocked.length) return { status: 'BLOCKED', reason: `${blocked.length} check(s) BLOCKED by the environment, every other check passes: ${blocked.map((r) => r.detail.split('\t').pop()).filter((x, i, l) => l.indexOf(x) === i).slice(0, 3).join(' | ')}`, metrics: { summary } };
      return { metrics: { summary } };
    } finally { await a.cleanup(); }
  },
};

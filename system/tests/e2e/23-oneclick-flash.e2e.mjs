// One-click flashing (OP-18, 2026-12-01): "click, confirm and boom" — driven end to end against the SIMULATED FM-1.
//
// HARDWARE RULE: an FM-1 may be attached to the machine running this. Nothing here may reach it. Every test switches
// the dialog to rehearsal (a simulated FM-1, `device.simulate.*`) from the picker BEFORE any firmware is chosen: the
// picker itself sends nothing to any device, and once a rehearsal is active the dialog only calls simulate tools and
// `device.identify` / `device.preflight` with the `sim` id. Each test asserts the dialog was in simulation mode at every
// step and that the simulated unit (not hardware) changed. Strict offline is on: nothing is downloaded.
//
// What is measured: clicks from a firmware card to a running flash (target: 2) and the time from that first click to
// the dialog being ready (Flash enabled after the package, the device and every gate were checked).
import assert from 'node:assert/strict';

const DLG = '[data-testid="flash-dialog"]';
const HUB = '[data-testid="hub-browser"]';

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
  assert.deepEqual(errors, [], 'no console errors / page errors');
}

/** Record every data-mode the dialog shows, to prove it never ran in hardware mode once a target was chosen. */
async function recordModes(page) {
  await page.evaluate((sel) => {
    window.__flashModes = [];
    const seen = () => { const el = document.querySelector(sel); if (el && el.dataset.phase !== 'pick') window.__flashModes.push(`${el.dataset.phase}:${el.dataset.mode}`); };
    new MutationObserver(seen).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-phase', 'data-mode'] });
  }, DLG);
}
const modes = (page) => page.evaluate(() => window.__flashModes ?? []);

/** Welcome screen (no project): open the one-click dialog and switch it to a simulated FM-1 before choosing anything. */
async function startRehearsalFromPicker(a, via) {
  const { page } = a;
  if (via === 'welcome') await page.click('[data-testid="welcome-flash"]');
  else if (via === 'file-menu') { await page.click('[data-testid="menu-file"]'); await page.click('[data-menu-id="shell.flashFirmware"]'); }
  else { await page.click('[data-testid="app-menu"]'); await page.click('[data-menu-id="appmenu.flash"]'); }
  await page.waitForSelector(`${DLG}[data-phase="pick"] [data-testid="flash-picker"]`);
  assert.equal(await page.getAttribute(DLG, 'data-mode'), 'hardware', 'the picker starts on hardware but has sent nothing yet');
  await page.selectOption('[data-testid="flash-rehearse-variant"]', 'skiff'); // like the attached unit
  await page.click('[data-testid="flash-rehearse"]');
  await page.waitForSelector(`${DLG}[data-mode="simulation"] [data-testid="flash-sim-banner"]`);
  await page.waitForSelector('[data-testid="flash-leave-rehearsal"]');
}

async function simIdentity(a) {
  const list = await a.tool('device.simulate.list', {});
  assert.equal(list.ok, true, JSON.stringify(list));
  assert.equal(list.data.sims.length, 1);
  return list.data.sims[0].identity;
}

export const tests = {
  async 'one-click flash from a firmware card: 2 clicks to a running flash, no second modal, result with the new identity (simulated FM-1)'({ launchApp }) {
    const a = await launchApp();
    const errors = watch(a.page);
    const { page } = a;
    try {
      await page.waitForSelector('.fm-app[data-ready="true"]');
      assert.equal((await a.tool('policy.set', { offline: true })).ok, true);
      await page.waitForSelector('[data-testid="welcome"]');
      // the flash path works from the welcome screen: no project is open
      assert.equal(await page.getAttribute('.fm-app', 'data-project'), 'none');
      await recordModes(page);
      await startRehearsalFromPicker(a, 'welcome');
      await page.click('[data-testid="flash-cancel"]');
      await page.waitForSelector(DLG, { state: 'detached' });
      assert.equal(await simIdentity(a), 'FM-1_SIM727');

      // the firmware cards live in the Firmware Hub browser (Anatomy workspace)
      assert.equal((await a.tool('project.create', { name: 'OneClick' })).ok, true);
      await page.click('.fm-workspace-tabs [data-tab="anatomy"]');
      await page.waitForSelector(`${HUB} .hub-card`);
      // The catalogue is paginated; Felucca is not guaranteed to be on the initial page.
      await page.getByRole('searchbox', { name: 'Search firmware', exact: true }).fill('Felucca');
      const card = page.locator(`${HUB} .hub-card`).filter({ has: page.locator('.hub-card-name', { hasText: /^Felucca$/ }) }).filter({ has: page.locator('[data-testid="hub-flash"]') }).first();
      await card.waitFor();
      const cardName = (await card.locator('.hub-card-name').textContent()).trim();
      const selectedBefore = await page.locator(`${HUB} .hub-card.is-selected`).count();

      // CLICK 1: "Flash to FM-1" on the card
      let clicks = 0;
      const t0 = Date.now();
      await card.locator('[data-testid="hub-flash"]').click(); clicks++;
      await page.waitForSelector(`${DLG}[data-phase="ready"]`, { timeout: 30_000 });
      const readyMs = Date.now() - t0;
      const readyMsInDialog = Number(await page.getAttribute(DLG, 'data-ready-ms'));
      assert.equal(await page.locator(`${HUB} .hub-card.is-selected`).count(), selectedBefore, 'the button does not select the card or open the workbench');
      assert.equal(await page.locator('[data-testid="firmware-workbench"]').count(), 0);
      assert.match(await page.textContent('[data-testid="flash-target"]'), new RegExp(cardName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
      assert.match(await page.textContent('[data-testid="flash-device"]'), /Skiff.*FM-1_SIM727/);
      assert.match(await page.textContent('[data-testid="flash-risk"]'), /Writes the app area only/);
      assert.match(await page.textContent('[data-testid="flash-route-warning"]'), /Custom firmware straight over another custom firmware/);
      assert.match(await page.textContent('[data-testid="flash-confirms"]'), /battery is charged/);
      assert.equal(await page.isDisabled('[data-testid="flash-go"]'), false);
      await a.shot('oneclick-ready');

      // CLICK 2: Flash — the click is the approval: no approval modal appears
      await page.click('[data-testid="flash-go"]'); clicks++;
      const running = await page.waitForFunction((sel) => { const p = document.querySelector(sel)?.dataset.phase; return p === 'flashing' || p === 'done' ? p : null; }, DLG, { timeout: 15_000 });
      const clicksToRunning = clicks;
      assert.ok(['flashing', 'done'].includes(await running.jsonValue()));
      await page.waitForSelector(`${DLG}[data-phase="done"]`, { timeout: 120_000 });
      assert.equal(await page.locator('[data-testid="approval-modal"]').count(), 0, 'no second modal for a flash started in the dialog');
      const result = await page.textContent('[data-testid="flash-result"]');
      assert.equal(await page.getAttribute('[data-testid="flash-result"]', 'data-ok'), 'true');
      assert.match(result, /Flashed .+ — device now reports FM-1_SIM9\d\d/);
      await a.shot('oneclick-done');
      assert.match(await simIdentity(a), /^FM-1_SIM9\d\d$/, 'the SIMULATED unit took the firmware');

      // every state the dialog showed after a target was chosen was simulation
      const seen = await modes(page);
      assert.ok(seen.length > 0);
      assert.deepEqual(seen.filter((m) => !m.endsWith(':simulation')), [], `dialog modes: ${seen.join(', ')}`);
      await page.click('[data-testid="flash-cancel"]');
      await assertClean(a, errors);
      return { metrics: { clicksFromCardToRunningFlash: clicksToRunning, clickToDialogReadyMs: readyMs, dialogPrepareMs: readyMsInDialog, firmware: cardName } };
    } finally { await a.cleanup(); }
  },

  async 'File → Flash firmware… without a project: stock V16 refused by Skiff (nothing written) → one click "Try V15 instead" → flashed (simulated FM-1)'({ launchApp }) {
    const a = await launchApp();
    const errors = watch(a.page);
    const { page } = a;
    try {
      await page.waitForSelector('.fm-app[data-ready="true"]');
      assert.equal((await a.tool('policy.set', { offline: true })).ok, true);
      await recordModes(page);
      await startRehearsalFromPicker(a, 'file-menu');
      // search the hub catalogue / library from the picker
      await page.fill('[data-testid="flash-search"]', 'stock firmware');
      const row = page.locator('[data-testid="flash-results"] li').filter({ hasText: 'FM-1 stock firmware' }).first();
      await row.waitFor();
      await row.locator('button').click();
      await page.waitForSelector(`${DLG}[data-phase="ready"]`, { timeout: 30_000 });
      assert.match(await page.textContent('[data-testid="flash-risk"]'), /Rewrites the boot area \(needed to return to stock\)/);
      assert.match(await page.textContent('[data-testid="flash-target"]'), /FM-1_SIM016/);
      await page.click('[data-testid="flash-go"]');
      await page.waitForSelector(`${DLG}[data-phase="failed"]`, { timeout: 120_000 });
      assert.equal(await page.locator('[data-testid="approval-modal"]').count(), 0);
      const failure = await page.textContent('[data-testid="flash-failure"]');
      assert.match(failure, /Nothing was written/);
      assert.match(await page.textContent('[data-testid="flash-fallback-detail"]'), /boot head is not the one on this unit/);
      assert.ok(await page.isVisible('[data-testid="flash-recovery"]'), 'the recovery link is offered');
      assert.equal(await simIdentity(a), 'FM-1_SIM727', 'the refusal wrote nothing');
      // never retried by itself: still failed, still Skiff, until the operator clicks
      await page.waitForTimeout(500);
      assert.equal(await page.getAttribute(DLG, 'data-phase'), 'failed');
      await a.shot('oneclick-v16-refused');

      await page.click('[data-testid="flash-try-v15"]');
      await page.waitForSelector(`${DLG}[data-phase="done"]`, { timeout: 120_000 });
      assert.equal(await page.locator('[data-testid="approval-modal"]').count(), 0);
      assert.match(await page.textContent('[data-testid="flash-result"]'), /— device now reports FM-1_SIM015/);
      assert.equal(await simIdentity(a), 'FM-1_SIM015');
      const seen = await modes(page);
      assert.deepEqual(seen.filter((m) => !m.endsWith(':simulation')), [], `dialog modes: ${seen.join(', ')}`);
      await page.click('[data-testid="flash-cancel"]');
      await assertClean(a, errors);
      return { metrics: { fallbackClicks: 1 } };
    } finally { await a.cleanup(); }
  },

  async 'the app menu opens the dialog too; Cancel closes it without contacting any device'({ launchApp }) {
    const a = await launchApp();
    const errors = watch(a.page);
    const { page } = a;
    try {
      await page.waitForSelector('.fm-app[data-ready="true"]');
      await page.click('[data-testid="app-menu"]');
      await page.click('[data-menu-id="appmenu.flash"]');
      await page.waitForSelector(`${DLG}[data-phase="pick"]`);
      assert.equal(await page.locator('[data-testid="flash-go"]').isDisabled(), true, 'nothing to flash before a firmware is chosen');
      await page.click('[data-testid="flash-cancel"]');
      await page.waitForSelector(DLG, { state: 'detached' });
      const sims = await a.tool('device.simulate.list', {});
      assert.equal(sims.data.sims.length, 0);
      await assertClean(a, errors);
    } finally { await a.cleanup(); }
  },
};

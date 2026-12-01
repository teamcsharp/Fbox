// Persistent hardware resource bar (budget engine): replaces the shell's "engine not loaded" state,
// shows every budget category with evidence-based limits, follows project edits, and stays fast.
import assert from 'node:assert/strict';

const CATEGORIES = ['appFlash', 'staticRam', 'dynamicRam', 'stack', 'audioBuffers', 'graphics', 'storage', 'dspCpu'];
const waitForShell = (page) => page.waitForSelector('.fm-app[data-ready="true"]');
const segments = (page) => page.locator('[data-testid="resource-bar"] .fm-budget-seg').evaluateAll((els) => Object.fromEntries(els.map((e) => [e.dataset.budgetCategory, { text: e.textContent, status: e.dataset.budgetStatus, title: e.title }])));
const computeMs = async (page) => Number.parseFloat(await page.getAttribute('[data-testid="resource-bar"] .fm-budget-bar', 'data-budget-compute-ms'));

function widget(id, type, x, y, w, h, props = {}) {
  return { id, type, name: id, x, y, w, h, visible: true, locked: false, props, bindings: {} };
}

export const tests = {
  async 'resource bar: 8 segments + verdict, evidence-based flash limit, follows edits, computes fast'({ launchApp }) {
    const a = await launchApp();
    const { page } = a;
    const errors = [];
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push(e.message));
    try {
      await waitForShell(page);
      const features = await page.evaluate(() => window.__fm1boxDiag.features);
      const budget = features.find((f) => f.name === 'budget');
      if (!budget) return { status: 'SKIPPED', reason: 'the budget package is not wired in registry.ts' };
      assert.equal(budget.ok, true, `budget UI registered (${budget.error ?? ''})`);
      assert.equal(await page.locator('style[data-fm-pkg="budget"]').count(), 1, 'the package stylesheet is injected exactly once');
      assert.equal(await page.getAttribute('[data-testid="resource-bar"]', 'data-engine'), 'loaded');
      assert.equal(await page.locator('[data-testid="resource-engine-missing"]').count(), 0, 'the "engine not loaded" state is replaced');
      // without a project the bar says so instead of showing numbers
      assert.match(await page.textContent('[data-testid="resource-bar"]'), /No project open/);

      const created = await a.tool('project.create', { name: 'Budget' });
      assert.equal(created.ok, true, JSON.stringify(created));
      await page.waitForSelector('[data-testid="resource-bar"] .fm-budget-seg');
      const empty = await segments(page);
      assert.deepEqual(Object.keys(empty).sort(), [...CATEGORIES].sort(), 'one segment per budget category');
      assert.equal(await page.locator('[data-testid="resource-bar"] .fm-budget-seg').count(), 8);
      const verdict = (await page.textContent('[data-testid="resource-bar"] .fm-budget-verdict')).trim();
      assert.ok(verdict.length > 0, 'a verdict is shown');
      assert.equal(await page.getAttribute('[data-testid="resource-bar"] .fm-budget-verdict', 'data-budget-deployable'), 'false', 'estimates alone never read as deployable');

      // the app-flash limit is the usable application region from the hardware profile (~443 KiB), not the 1 MiB chip
      assert.match(empty.appFlash.text, /\/ 443(\.\d)? KiB/, `app flash limit (${empty.appFlash.text})`);
      assert.doesNotMatch(empty.appFlash.text, /MiB/, 'the limit is not the physical flash size');
      const profile = await a.tool('hardware.profile', { id: 'fm1' });
      const flashApp = profile.data.memory.flashAppBytes.value;
      assert.ok(flashApp > 400 * 1024 && flashApp < 500 * 1024, `profile app flash is ${flashApp} bytes`);
      assert.match(empty.appFlash.title, /estimate|measured|unknown/, 'each segment states where its number comes from');
      const firstCompute = await computeMs(page);
      assert.ok(firstCompute < 500, `first computation took ${firstCompute} ms`);
      await a.shot('shell-budget-bar-empty');

      // add a screen with widgets through the authoritative path; the bar must follow
      const widgets = [
        widget('w_title', 'text', 8, 8, 224, 24, { text: 'FM1box budget test', font: 'default', color: '#ffffff' }),
        widget('w_bg', 'rect', 0, 40, 240, 120, { fill: '#203040' }),
        widget('w_cutoff', 'knob', 20, 60, 48, 48, { value: 0.5, min: 0, max: 1 }),
        widget('w_res', 'knob', 96, 60, 48, 48, { value: 0.2, min: 0, max: 1 }),
        widget('w_level', 'meter', 180, 50, 16, 100, { value: 0.7 }),
        widget('w_scope', 'scope', 8, 170, 224, 60, {}),
      ];
      const screen = { id: 's_budget', name: 'Budget screen', kind: 'screen', background: '#000000', widgets };
      const applied = await a.tool('project.apply', { command: { label: 'Add screen with widgets', ops: [
        { op: 'set', path: ['screens', 's_budget'], value: screen },
        { op: 'insert', path: ['screenOrder'], index: 0, value: 's_budget' },
        { op: 'set', path: ['flow', 'initial'], value: 's_budget' },
      ] } });
      assert.equal(applied.ok, true, JSON.stringify(applied));
      await page.waitForFunction((before) => {
        const seg = document.querySelector('[data-testid="resource-bar"] [data-budget-category="appFlash"]');
        return !!seg && seg.textContent !== before;
      }, empty.appFlash.text, { timeout: 5000 });
      const filled = await segments(page);
      const changed = CATEGORIES.filter((c) => filled[c].text !== empty[c].text);
      assert.ok(changed.includes('appFlash'), `app flash changed after adding widgets (changed: ${changed.join(', ')})`);
      assert.match(filled.appFlash.text, /\/ 443(\.\d)? KiB/, 'the limit itself did not move');
      const secondCompute = await computeMs(page);
      assert.ok(secondCompute < 500, `recomputation took ${secondCompute} ms`);
      // the navigator saw the same change (one project state for every view)
      assert.equal(await page.locator('[data-testid="navigator"] [data-node-id="screen:s_budget"]').count(), 1);

      // a segment opens its breakdown in the Budget panel
      await page.click('[data-testid="resource-bar"] [data-budget-category="appFlash"]');
      assert.equal(await page.locator('[data-testid="resource-bar"] .fm-budget-seg.is-active').count(), 1);
      await page.locator('[data-testid="dock"] .dv-default-tab', { hasText: 'Budget' }).click();
      await page.waitForSelector('.fm-budget-panel .fm-budget-row');
      await a.shot('shell-budget-bar');

      // undo removes the screen and the numbers go back
      await a.tool('project.undo', {});
      await page.waitForFunction((before) => document.querySelector('[data-testid="resource-bar"] [data-budget-category="appFlash"]')?.textContent === before, empty.appFlash.text, { timeout: 5000 });

      const diag = await page.evaluate(() => window.__fm1boxDiag);
      assert.deepEqual(diag.csp, [], 'injecting the package stylesheet does not violate the CSP');
      assert.deepEqual(diag.errors, []);
      assert.deepEqual(errors, []);
      return { metrics: { firstComputeMs: firstCompute, recomputeMs: secondCompute, appFlashEmpty: empty.appFlash.text.trim(), appFlashWithScreen: filled.appFlash.text.trim(), changedCategories: changed, verdict } };
    } finally { await a.cleanup(); }
  },
};

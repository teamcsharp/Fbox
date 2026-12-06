// G3 shell: welcome, navigator CRUD with keyboard undo/redo, workspaces + layout persistence,
// command palette, approval modal, log / inspector / resource bar, and a clean console throughout.
import assert from 'node:assert/strict';

const WORKSPACES = ['instruments', 'screens', 'dsp', 'motion', 'anatomy', 'testing', 'deployment'];
const SHELL_PANELS = ['shell.history', 'shell.inspector', 'shell.log', 'shell.navigator'];
/** Panels a default arrangement must contain: the shell's own, plus whatever feature panels are registered for it. */
const assertDefaultPanels = (ids, what) => {
  for (const id of SHELL_PANELS) assert.ok(ids.includes(id), `${what}: ${id} is open (got ${ids.join(', ')})`);
  // the center holds either a registered feature editor or the shell's placeholder — never nothing
  assert.ok(ids.includes('shell.centerPlaceholder') || ids.some((id) => !id.startsWith('shell.')), `${what}: the center is filled (got ${ids.join(', ')})`);
};

/** Collect console errors and uncaught page errors for the lifetime of a page. */
function watch(page) {
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console.error: ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  return errors;
}
/** No console errors, no uncaught errors, no CSP violations (also those from before the listeners attached). */
async function assertClean(a, errors) {
  const diag = await a.page.evaluate(() => window.__fm1boxDiag);
  assert.ok(diag, 'renderer diagnostics buffer must exist');
  assert.deepEqual(diag.csp, [], 'no CSP violations');
  assert.deepEqual(diag.errors, [], 'no renderer errors');
  assert.deepEqual(diag.features.filter((f) => !f.ok), [], 'every feature package registered');
  assert.deepEqual(errors, [], 'no console errors');
}
const screenRows = (page) => navRows(page, 'screen');
const screenNames = (page) => screenRows(page).locator('.fm-tree-label').allTextContents();
async function projectDoc(a) {
  const r = await a.tool('project.get', {});
  assert.equal(r.ok, true, JSON.stringify(r));
  return r.data.project;
}
const orderedScreenNames = (p) => p.screenOrder.map((id) => p.screens[id].name);
/** Wait until the authoritative project satisfies `check` (edits are optimistic; main applies them right after). */
async function waitForProject(a, check, what) {
  const deadline = Date.now() + 5000;
  let last;
  while (Date.now() < deadline) {
    last = await projectDoc(a);
    if (check(last)) return last;
    await a.page.waitForTimeout(40);
  }
  assert.fail(`authoritative project never reached: ${what} (screens: ${JSON.stringify(orderedScreenNames(last))})`);
}
async function createViaWelcome(a, name) {
  await a.page.waitForSelector('[data-testid="welcome"]');
  await a.page.fill('[data-testid="new-project-name"]', name);
  await a.page.click('[data-testid="new-project-create"]');
  await a.page.waitForSelector('[data-testid="navigator"]');
}
async function openDock(a, name) {
  await waitForShell(a.page);
  const created = await a.tool('project.create', { name });
  assert.equal(created.ok, true, JSON.stringify(created));
  await a.page.waitForSelector('[data-testid="navigator"]');
  return created.data;
}
/** Ids of the panels in the dock (visible or behind another tab), as published by the dock element. */
const openPanelIds = async (page) => ((await page.getAttribute('[data-testid="dock"]', 'data-panels')) ?? '').split(' ').filter(Boolean);
const waitForPanel = (page, id, open) => page.waitForFunction(([panel, want]) => {
  const ids = (document.querySelector('[data-testid="dock"]')?.getAttribute('data-panels') ?? '').split(' ');
  return ids.includes(panel) === want;
}, [id, open]);
/** The shell has rendered and the project mirror is connected. */
const waitForShell = (page) => page.waitForSelector('.fm-app[data-ready="true"]');
const tabTitles = (page) => page.locator('[data-testid="dock"] .dv-default-tab-content').allTextContents();
/**
 * The dock tab whose title is exactly `title`. A substring match is ambiguous once feature panels land
 * (e.g. 'Log' also matched the SDK's "Build Log" tab).
 */
const dockTab = (page, title) => page.locator('[data-testid="dock"] .dv-default-tab')
  .filter({ has: page.locator('.dv-default-tab-content', { hasText: new RegExp(`^${title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) }) });
/**
 * Navigator rows of one entity kind. Scoped to the navigator: other panels' trees may list the same entities
 * under the same `<kind>:<id>` ids (the SDK's "Source layout" tree shows motions, screens, instruments, assets).
 */
const navRows = (page, kind) => page.locator(`[data-testid="navigator"] [data-node-id^="${kind}:"]`);

export const tests = {
  async 'welcome → create project → navigator shows it'({ launchApp }) {
    const a = await launchApp();
    const errors = watch(a.page);
    try {
      await waitForShell(a.page);
      await a.page.waitForSelector('[data-testid="welcome"]');
      await a.page.waitForSelector('[data-testid="no-projects"]');
      const perf = await a.page.evaluate(() => new Promise((resolve) => {
        const read = () => (window.__fm1boxPerf?.firstRenderMs !== undefined ? resolve(window.__fm1boxPerf) : setTimeout(read, 20));
        read();
      }));
      assert.equal(await a.page.locator('[data-testid="project-title"]').count(), 0);
      assert.equal(await a.page.locator('.fm-workspace-tabs .fm-tab').count(), 0, 'workspaces hidden before opening a project');
      // the persistent resource bar is always present: the budget engine's bar, or the explicit "not loaded" state
      const engine = await a.page.getAttribute('[data-testid="resource-bar"]', 'data-engine');
      if (engine === 'missing') assert.match(await a.page.textContent('[data-testid="resource-engine-missing"]'), /Resource engine not loaded/);
      else assert.equal(engine, 'loaded');
      assert.equal(await a.page.locator('[data-testid="tb-save"]').count(), 0, 'save hidden without a project');
      await a.shot('shell-welcome');

      await createViaWelcome(a, 'Shell Synth');
      assert.equal(await a.page.textContent('[data-testid="navigator-project"]'), 'Shell Synth');
      assert.equal(await a.page.textContent('[data-testid="project-name"]'), 'Shell Synth');
      assert.equal((await projectDoc(a)).name, 'Shell Synth');
      for (const group of ['screen', 'instrument', 'graph', 'motion', 'asset', 'firmware']) {
        assert.equal(await a.page.locator(`[data-node-id="group:${group}"]`).count(), 1, `navigator group ${group}`);
      }
      assertDefaultPanels(await openPanelIds(a.page), 'default arrangement');
      assert.equal(await a.page.getAttribute('[data-testid="inspector"]', 'data-focus'), 'project');
      assert.equal(await a.page.inputValue('[data-testid="project-name-input"]'), 'Shell Synth');
      // hardware facts carry their evidence level
      assert.ok(await a.page.locator('[data-testid="inspector"] [data-confidence]').count() >= 5, 'hardware facts show confidence badges');
      await a.shot('shell-project-created');
      await a.tool('project.save', {});

      // close → welcome lists the project (workspace list and recent)
      await a.page.click('[data-testid="menu-file"]');
      await a.page.click('[data-menu-id="shell.closeProject"]');
      await a.page.waitForSelector('[data-testid="welcome"]');
      await a.page.waitForSelector('[data-testid="workspace-projects"] [data-project-name="Shell Synth"]');
      assert.equal(await a.page.locator('[data-testid="recent-projects"] [data-project-name="Shell Synth"]').count(), 1, 'recent project listed');
      await a.shot('shell-welcome-with-projects');
      await a.page.click('[data-testid="workspace-projects"] [data-project-name="Shell Synth"]');
      await a.page.waitForSelector('[data-testid="navigator"]');
      assert.equal(await a.page.textContent('[data-testid="project-name"]'), 'Shell Synth');
      await assertClean(a, errors);
      return { metrics: { shellFirstCommitMs: perf.firstCommitMs, shellFirstRenderMs: perf.firstRenderMs, firstRenderSinceNavigationMs: perf.firstRenderSinceNavigationMs, registrationMs: perf.registeredMs, mirrorReadyMs: perf.mirrorReadyMs } };
    } finally { await a.cleanup(); }
  },

  async 'screens: add, rename, duplicate, reorder, delete through the UI with keyboard undo/redo'({ launchApp }) {
    const a = await launchApp();
    const errors = watch(a.page);
    const { page } = a;
    try {
      await openDock(a, 'Screens');
      // add two screens with the navigator button
      await page.click('[data-testid="nav-add-screen"]');
      await page.click('[data-testid="nav-add-screen"]');
      assert.deepEqual(await screenNames(page), ['Screen 1', 'Screen 2']);
      await waitForProject(a, (p) => p.screenOrder.length === 2, 'two screens');
      assert.equal(await page.getAttribute('[data-testid="inspector"]', 'data-focus'), 'screen', 'inspector follows the selection');

      // rename with F2; Ctrl+Z typed inside the rename field must NOT undo a project change
      await screenRows(page).nth(0).click();
      await page.keyboard.press('F2');
      await page.waitForSelector('.fm-tree-edit');
      await page.keyboard.press('Control+z');
      await page.waitForTimeout(150);
      assert.equal((await projectDoc(a)).screenOrder.length, 2, 'shortcut must not fire while typing');
      await page.keyboard.press('Control+a');
      await page.keyboard.type('Main Menu');
      await page.keyboard.press('Enter');
      await waitForProject(a, (p) => orderedScreenNames(p)[0] === 'Main Menu', 'rename');
      assert.deepEqual(await screenNames(page), ['Main Menu', 'Screen 2']);

      // delete the second screen with the Delete key
      await screenRows(page).nth(1).click();
      await page.keyboard.press('Delete');
      await waitForProject(a, (p) => p.screenOrder.length === 1, 'delete');
      assert.deepEqual(await screenNames(page), ['Main Menu']);
      await a.shot('shell-navigator-after-delete');

      // undo ×2 (delete, rename), then redo both ways (Ctrl+Shift+Z and Ctrl+Y)
      await page.keyboard.press('Control+z');
      await waitForProject(a, (p) => p.screenOrder.length === 2, 'undo delete');
      assert.deepEqual(await screenNames(page), ['Main Menu', 'Screen 2']);
      await page.keyboard.press('Control+z');
      await waitForProject(a, (p) => orderedScreenNames(p)[0] === 'Screen 1', 'undo rename');
      assert.deepEqual(await screenNames(page), ['Screen 1', 'Screen 2']);
      await page.keyboard.press('Control+Shift+z');
      await waitForProject(a, (p) => orderedScreenNames(p)[0] === 'Main Menu', 'redo rename');
      await page.keyboard.press('Control+y');
      await waitForProject(a, (p) => p.screenOrder.length === 1, 'redo delete');
      assert.deepEqual(await screenNames(page), ['Main Menu']);
      await page.keyboard.press('Control+z');
      await waitForProject(a, (p) => p.screenOrder.length === 2, 'undo delete again');

      // context menu: duplicate, then reorder with Alt+Arrow and the menu
      await screenRows(page).nth(0).click({ button: 'right' });
      await page.click('[data-menu-id="duplicate"]');
      await waitForProject(a, (p) => p.screenOrder.length === 3, 'duplicate');
      assert.deepEqual(await screenNames(page), ['Main Menu', 'Main Menu copy', 'Screen 2']);
      await page.keyboard.press('Alt+ArrowDown'); // the copy is selected
      await waitForProject(a, (p) => orderedScreenNames(p).join('|') === 'Main Menu|Screen 2|Main Menu copy', 'move down');
      await screenRows(page).nth(2).click({ button: 'right' });
      await page.click('[data-menu-id="move-up"]');
      await waitForProject(a, (p) => orderedScreenNames(p).join('|') === 'Main Menu|Main Menu copy|Screen 2', 'move up');
      assert.deepEqual(await screenNames(page), ['Main Menu', 'Main Menu copy', 'Screen 2']);
      // drag and drop: drop the last screen on the upper half of the first row → it becomes the first screen
      await screenRows(page).nth(2).dragTo(screenRows(page).nth(0), { targetPosition: { x: 60, y: 3 } });
      await waitForProject(a, (p) => orderedScreenNames(p).join('|') === 'Screen 2|Main Menu|Main Menu copy', 'drag reorder');
      assert.deepEqual(await screenNames(page), ['Screen 2', 'Main Menu', 'Main Menu copy']);

      // other entity kinds: instrument (+ its graph), motion — add, then delete via the context menu
      await page.click('[data-testid="nav-add-instrument"]');
      await page.click('[data-testid="nav-add-motion"]');
      const withMore = await waitForProject(a, (p) => Object.keys(p.instruments).length === 1 && Object.keys(p.motions).length === 1, 'instrument + motion');
      assert.equal(Object.keys(withMore.graphs).length, 1, 'a new instrument brings its DSP graph');
      await navRows(page, 'motion').click({ button: 'right' });
      await page.click('[data-menu-id="delete"]');
      await waitForProject(a, (p) => Object.keys(p.motions).length === 0, 'delete motion');

      // history panel lists the steps and can undo from its toolbar
      await dockTab(page, 'History').click();
      await page.waitForSelector('[data-testid="history-panel"] .fm-history-row');
      const steps = await page.locator('[data-testid="history-panel"] .fm-history-row').count();
      assert.ok(steps >= 6, `history lists the undoable steps (got ${steps})`);
      assert.match((await page.locator('[data-testid="history-panel"] .fm-history-row').last().textContent()) ?? '', /Delete motion/);
      await page.click('[data-testid="history-undo"]');
      await waitForProject(a, (p) => Object.keys(p.motions).length === 1, 'undo from history panel');
      await a.shot('shell-history');

      // toolbar undo/redo reflect availability; the save indicator settles on "Saved"
      assert.equal(await page.isDisabled('[data-testid="tb-undo"]'), false);
      assert.equal(await page.isDisabled('[data-testid="tb-redo"]'), false);
      await page.waitForSelector('[data-testid="project-title"][data-save-state="saved"]', { timeout: 5000 });

      // inspector edit of the project name is a normal undoable command
      await dockTab(page, 'Inspector').click();
      await page.click('[data-testid="navigator-project"]');
      await page.fill('[data-testid="project-name-input"]', 'Renamed Project');
      await page.keyboard.press('Enter');
      await waitForProject(a, (p) => p.name === 'Renamed Project', 'inspector rename');
      assert.equal(await page.textContent('[data-testid="project-name"]'), 'Renamed Project');
      await assertClean(a, errors);
    } finally { await a.cleanup(); }
  },

  async 'workspace switching changes panels, layouts persist per workspace and across relaunch'({ launchApp }) {
    const a = await launchApp({ keep: true });
    let errors = watch(a.page);
    try {
      await openDock(a, 'Layouts');
      const budgetLoaded = (await a.page.evaluate(() => window.__fm1boxDiag.features)).some((f) => f.name === 'budget' && f.ok);
      // every workspace: switch with the switcher, check the arrangement, take the screenshot
      for (const ws of WORKSPACES) {
        await a.page.click(`.fm-workspace-tabs [data-tab="${ws}"]`);
        await a.page.waitForSelector(`[data-testid="dock"][data-workspace="${ws}"]`);
        const label = (await a.page.textContent(`.fm-workspace-tabs [data-tab="${ws}"]`)).trim();
        const tabs = await tabTitles(a.page);
        // A workspace either has a registered center editor, or the placeholder tab named after the workspace.
        const hasPlaceholder = (await a.page.locator('[data-testid="center-placeholder"]').count()) > 0;
        if (hasPlaceholder) assert.ok(tabs.includes(label), `center tab is named after the workspace (${label}; tabs: ${tabs.join(', ')})`);
        else assert.ok(tabs.length > 4, `${ws}: a feature editor fills the center (tabs: ${tabs.join(', ')})`);
        for (const t of ['Project', 'Inspector', 'History', 'Log']) assert.ok(tabs.includes(t), `${ws}: ${t} panel present`);
        // a feature panel appears exactly in the workspaces its PanelDef names (budget.breakdown: all but anatomy)
        if (budgetLoaded) assert.equal((await openPanelIds(a.page)).includes('budget.breakdown'), ws !== 'anatomy', `${ws}: budget panel follows PanelDef.workspaces`);
        if (hasPlaceholder) assert.match(await a.page.textContent('[data-testid="center-placeholder"]'), new RegExp(`No editor is loaded for the ${label} workspace`));
        await a.shot(`shell-workspace-${ws}`);
      }
      // keyboard: Ctrl+3 = DSP
      await a.page.locator('[data-testid="navigator"] .fm-tree').focus();
      await a.page.keyboard.press('Control+3');
      await a.page.waitForSelector('[data-testid="dock"][data-workspace="dsp"]');

      // change the DSP arrangement only: close the Log panel from the View menu
      await a.page.click('[data-testid="menu-view"]');
      await a.page.click('[data-menu-id="panel:shell.log"]');
      await waitForPanel(a.page, 'shell.log', false);
      assert.ok(!(await openPanelIds(a.page)).includes('shell.log'));
      // another workspace still has it …
      await a.page.keyboard.press('Control+4');
      await a.page.waitForSelector('[data-testid="dock"][data-workspace="motion"]');
      assert.ok((await openPanelIds(a.page)).includes('shell.log'), 'motion keeps its own arrangement');
      // … and DSP remembers it was closed
      await a.page.keyboard.press('Control+3');
      await a.page.waitForSelector('[data-testid="dock"][data-workspace="dsp"]');
      assert.ok(!(await openPanelIds(a.page)).includes('shell.log'), 'dsp arrangement persisted across a switch');
      await a.page.waitForTimeout(400); // debounced layout save
      await assertClean(a, errors);
    } finally { await a.app.close(); }

    const b = await launchApp({ userData: a.userData, workspace: a.workspace });
    errors = watch(b.page);
    try {
      await b.page.waitForSelector('[data-testid="welcome"]');
      assert.equal(await b.page.getAttribute('.fm-workspace-tabs .fm-tab.is-active', 'data-tab'), 'dsp', 'workspace choice survives a relaunch');
      await b.page.click('[data-testid="workspace-projects"] [data-project-name="Layouts"]');
      await b.page.waitForSelector('[data-testid="dock"][data-workspace="dsp"]');
      await b.page.waitForSelector('[data-testid="navigator"]');
      assert.ok(!(await openPanelIds(b.page)).includes('shell.log'), 'dsp layout survives a relaunch');
      await b.shot('shell-workspace-dsp-restored');
      // reset layout brings the default arrangement back
      await b.page.click('[data-testid="menu-view"]');
      await b.page.click('[data-menu-id="shell.resetLayout"]');
      await waitForPanel(b.page, 'shell.log', true);
      assertDefaultPanels(await openPanelIds(b.page), 'reset layout');
      await assertClean(b, errors);
    } finally { await b.cleanup(); }
  },

  async 'command palette opens, filters and runs commands; shortcuts stay out of text fields'({ launchApp }) {
    const a = await launchApp();
    const errors = watch(a.page);
    const { page } = a;
    try {
      await openDock(a, 'Palette');
      await page.click('[data-testid="nav-add-screen"]');
      await waitForProject(a, (p) => p.screenOrder.length === 1, 'one screen');

      await page.keyboard.press('Control+k');
      await page.waitForSelector('[data-testid="command-palette"]');
      const all = await page.locator('[data-testid="palette-list"] [data-palette-id]').evaluateAll((els) => els.map((e) => e.dataset.paletteId));
      for (const id of ['command:shell.newProject', 'command:shell.save', 'command:shell.undo', 'command:shell.workspace.motion', 'command:shell.resetLayout', 'command:shell.shortcuts', 'panel:shell.log', 'panel:shell.inspector']) {
        assert.ok(all.includes(id), `palette lists ${id}`);
      }
      // typing (including Ctrl+Z and digits) in the palette must not trigger project shortcuts
      await page.keyboard.press('Control+z');
      await page.keyboard.type('workspace motion');
      await page.waitForTimeout(100);
      assert.equal((await projectDoc(a)).screenOrder.length, 1, 'Ctrl+Z in the palette input did not undo');
      assert.equal(await page.getAttribute('[data-testid="palette-list"] .is-active', 'data-palette-id'), 'command:shell.workspace.motion');
      await a.shot('shell-command-palette');
      await page.keyboard.press('Enter');
      await page.waitForSelector('[data-testid="dock"][data-workspace="motion"]');
      assert.equal(await page.locator('[data-testid="command-palette"]').count(), 0, 'palette closes after running');

      // open from the title bar, run a dialog command, close with Escape
      await page.click('[data-testid="tb-palette"]');
      await page.fill('[data-testid="palette-input"]', 'keyboard');
      await page.keyboard.press('Enter');
      await page.waitForSelector('[data-testid="dialog-shell.shortcuts"]');
      for (const id of ['shell.undo', 'shell.redo', 'shell.save', 'shell.commandPalette', 'shell.delete', 'shell.workspace.screens']) {
        assert.equal(await page.locator(`[data-testid="shortcuts-dialog"] [data-shortcut="${id}"]`).count(), 1, `cheat sheet lists ${id}`);
      }
      await a.shot('shell-shortcuts');
      await page.keyboard.press('Escape');
      await page.waitForSelector('[data-testid="dialog-shell.shortcuts"]', { state: 'detached' });

      // a panel entry re-opens a closed panel
      await page.click('[data-testid="menu-view"]');
      await page.click('[data-menu-id="panel:shell.history"]');
      await waitForPanel(page, 'shell.history', false);
      await page.keyboard.press('Control+k');
      await page.fill('[data-testid="palette-input"]', 'show panel history');
      await page.keyboard.press('Enter');
      await waitForPanel(page, 'shell.history', true);

      // Ctrl+K toggles; Escape closes
      await page.keyboard.press('Control+k');
      await page.waitForSelector('[data-testid="command-palette"]');
      await page.keyboard.press('Control+k');
      await page.waitForSelector('[data-testid="command-palette"]', { state: 'detached' });

      // log panel: main-process lines arrive, level filter works, copy reports the count
      await dockTab(page, 'Log').click();
      await page.waitForSelector('[data-testid="log-panel"] .fm-log-row');
      const lines = await page.locator('[data-testid="log-panel"] .fm-log-row').allTextContents();
      assert.ok(lines.some((l) => /Opened project "Palette"/.test(l)), `log shows the main-process project line (got ${lines.length} lines)`);
      await page.click('[data-testid="log-level-info"]');
      assert.equal(await page.locator('[data-testid="log-panel"] .fm-log-row[data-level="info"]').count(), 0, 'info lines hidden by the level filter');
      await page.click('[data-testid="log-level-info"]');
      await page.selectOption('[data-testid="log-scope"]', 'project');
      const scoped = await page.locator('[data-testid="log-panel"] .fm-log-row .fm-log-scope-cell').allTextContents();
      assert.ok(scoped.length > 0 && scoped.every((s) => s === 'project'), 'scope filter');
      await page.click('[data-testid="log-copy"]');
      await page.waitForSelector('[data-toast="ok"]');
      await a.shot('shell-log');
      await assertClean(a, errors);
    } finally { await a.cleanup(); }
  },

  async 'editing stays local: a scrub or typing does not touch the rest of the shell; one scrub is one undo step'({ launchApp }) {
    const a = await launchApp();
    const errors = watch(a.page);
    const { page } = a;
    try {
      await openDock(a, 'Perf');
      await page.click('[data-testid="nav-add-screen"]');
      await page.click('[data-testid="nav-add-motion"]');
      await waitForProject(a, (p) => Object.keys(p.motions).length === 1, 'one motion');
      assert.equal(await page.getAttribute('[data-testid="inspector"]', 'data-focus'), 'motion');
      await page.waitForSelector('[data-testid="project-title"][data-save-state="saved"]');
      const motionId = Object.keys((await projectDoc(a)).motions)[0];
      assert.equal((await projectDoc(a)).motions[motionId].durationMs, 200);

      // Observe DOM mutations in the parts of the shell that have nothing to do with the edit, and frame times.
      const observe = (regions) => page.evaluate((list) => {
        window.__observers?.forEach((o) => o.disconnect());
        window.__mutations = {};
        window.__observers = list.map(([name, selector]) => {
          const el = document.querySelector(selector);
          if (!el) throw new Error('no element for ' + selector);
          window.__mutations[name] = 0;
          const o = new MutationObserver((records) => { window.__mutations[name] += records.length; });
          o.observe(el, { subtree: true, childList: true, attributes: true, characterData: true });
          return o;
        });
        window.__frames = [];
        cancelAnimationFrame(window.__raf);
        let last = performance.now();
        const tick = (t) => { window.__frames.push(t - last); last = t; window.__raf = requestAnimationFrame(tick); };
        window.__raf = requestAnimationFrame(tick);
      }, regions);
      const readObserved = () => page.evaluate(() => {
        cancelAnimationFrame(window.__raf);
        const frames = window.__frames.slice(1);
        return {
          mutations: window.__mutations, frames: frames.length, maxFrameMs: Math.round(Math.max(0, ...frames) * 10) / 10,
          meanFrameMs: frames.length ? Math.round((frames.reduce((x, y) => x + y, 0) / frames.length) * 10) / 10 : 0,
        };
      });

      await dockTab(page, 'Log').click();
      await page.waitForSelector('[data-testid="log-panel"]');
      // 1) drag-to-scrub the motion duration: 60 pointer moves, 4 px each = +600 ms
      //    (the resource bar is not in this list: the budget engine recomputes on every project change by design)
      await observe([['menubar', '.fm-menubar'], ['workspaceTabs', '.fm-workspace-tabs'], ['navigator', '[data-testid="navigator"]'], ['log', '[data-testid="log-panel"]']]);
      const box = await page.locator('[data-testid="inspector"] input[aria-label="Duration"]').boundingBox();
      const x = box.x + 12, y = box.y + box.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      for (let i = 1; i <= 60; i++) await page.mouse.move(x + i * 4, y);
      await page.mouse.up();
      await waitForProject(a, (p) => p.motions[motionId].durationMs === 800, 'scrubbed duration');
      assert.equal(await page.inputValue('[data-testid="inspector"] input[aria-label="Duration"]'), '800');
      const scrub = await readObserved();
      assert.deepEqual(scrub.mutations, { menubar: 0, workspaceTabs: 0, navigator: 0, log: 0 }, 'a scrub re-renders nothing outside the inspector, undo buttons, save indicator and the live resource bar');
      assert.ok(scrub.maxFrameMs < 120, 'no long frame while scrubbing (max ' + scrub.maxFrameMs + ' ms)');
      // the whole gesture is one undo step
      await page.locator('[data-testid="navigator"] .fm-tree').focus();
      await page.keyboard.press('Control+z');
      await waitForProject(a, (p) => p.motions[motionId].durationMs === 200, 'one undo reverts the whole scrub');
      assert.equal(Object.keys((await projectDoc(a)).motions).length, 1, 'the undo did not reach past the scrub');

      // 2) typing in a shell panel (log filter): the title bar, navigator, inspector and resource bar stay untouched
      await page.waitForSelector('[data-testid="project-title"][data-save-state="saved"]');
      await page.waitForTimeout(200);
      await observe([['menubar', '.fm-menubar'], ['projectTitle', '[data-testid="project-title"]'], ['workspaceTabs', '.fm-workspace-tabs'], ['navigator', '[data-testid="navigator"]'], ['inspector', '[data-testid="inspector"]'], ['resourceBar', '[data-testid="resource-bar"]']]);
      await page.click('[data-testid="log-panel"] .fm-log-search');
      await page.keyboard.type('no such log line, forty characters long');
      await page.waitForTimeout(100);
      const typing = await readObserved();
      assert.deepEqual(typing.mutations, { menubar: 0, projectTitle: 0, workspaceTabs: 0, navigator: 0, inspector: 0, resourceBar: 0 }, 'typing re-renders only the panel being typed in');
      assert.match(await page.textContent('[data-testid="log-count"]'), /^0 of \d+$/);

      // minimum window size: nothing in the chrome is clipped
      await a.app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].setSize(1100, 700); });
      await page.waitForFunction(() => window.innerWidth <= 1100);
      await page.waitForTimeout(250);
      const clipped = await page.evaluate(() => {
        const bar = document.querySelector('[data-testid="titlebar"]').getBoundingClientRect();
        return [...document.querySelectorAll('.fm-workspace-tabs .fm-tab, [data-testid="tb-settings"], [data-testid="status-area"]')]
          .filter((el) => { const r = el.getBoundingClientRect(); return r.left < bar.left - 0.5 || r.right > bar.right + 0.5; })
          .map((el) => el.textContent || el.getAttribute('data-testid'));
      });
      const center = await page.evaluate(() => { const c = document.querySelector('.fm-titlebar-center'); return { scroll: c.scrollWidth, client: c.clientWidth }; });
      assert.deepEqual(clipped, [], 'title bar controls stay inside the window at minimum width');
      assert.ok(center.scroll <= center.client + 1, 'workspace switcher fits at minimum width (' + center.scroll + ' > ' + center.client + ')');
      await a.shot('shell-min-size');
      await assertClean(a, errors);
      return { metrics: { scrubFrames: scrub.frames, scrubMaxFrameMs: scrub.maxFrameMs, scrubMeanFrameMs: scrub.meanFrameMs, typingMaxFrameMs: typing.maxFrameMs } };
    } finally { await a.cleanup(); }
  },

  async 'approval (real tool call): flash is a one-click confirm (no typed word, OP-18); Deny → not_approved; Approve runs the tool; every call asks again'({ launchApp }) {
    const a = await launchApp();
    const errors = watch(a.page);
    const { page } = a;
    try {
      await openDock(a, 'Approvals');
      const tools = await page.evaluate(() => window.fm1box.listTools());
      const probe = tools.find((t) => t.name === 'e2e.fakeFlash');
      if (!probe) return { status: 'BLOCKED', reason: 'the test-only tool e2e.fakeFlash is not registered (main registers it when FM1BOX_E2E=1)' };
      assert.deepEqual([...probe.permissions].sort(), ['device.write', 'flash']);
      const invoke = (label) => page.evaluate((l) => window.fm1box.invokeTool('e2e.fakeFlash', { label: l }), label);
      const modal = '[data-testid="approval-modal"]';

      // 1) the prompt shows what is being asked, with the flash danger treatment — Deny fails the call
      const first = invoke('image A');
      await page.waitForSelector(modal);
      assert.equal(await page.textContent('[data-testid="approval-tool"]'), 'e2e.fakeFlash');
      assert.equal(await page.textContent('[data-testid="approval-source"]'), 'you');
      const permissions = await page.textContent('[data-testid="approval-permissions"]');
      assert.match(permissions, /FLASH FIRMWARE/);
      assert.match(permissions, /write to device/);
      assert.match(await page.textContent('[data-testid="approval-summary"]'), /TEST: pretend to flash "image A"/);
      assert.equal(await page.locator(`${modal}.fm-modal-danger`).count(), 1, 'flash gets the danger treatment');
      assert.equal(await page.locator('[data-testid="approval-flash-warning"]').count(), 1);
      assert.equal(await page.isVisible('[data-testid="approval-input"]'), false, 'input JSON is collapsed by default');
      await page.click('[data-testid="approval-input-toggle"]');
      assert.match(await page.textContent('[data-testid="approval-input"]'), /"label": "image A"/);
      assert.equal(await page.locator('[data-testid="approval-flash-confirm"]').count(), 0, 'no typed confirmation word any more (OP-18)');
      assert.equal(await page.isDisabled('[data-testid="approval-approve"]'), false, 'flash is approved with one click');
      assert.match(await page.textContent('[data-testid="approval-approve"]'), /Flash device/);
      await a.shot('shell-approval-flash');
      await page.click('[data-testid="approval-deny"]');
      const denied = await first;
      assert.equal(denied.ok, false);
      assert.equal(denied.error.code, 'not_approved');
      await page.waitForSelector(modal, { state: 'detached' });

      // 2) the same call again asks again (never cached); one click on Approve runs the tool
      const second = invoke('image B');
      await page.waitForSelector(modal);
      assert.match(await page.textContent('[data-testid="approval-summary"]'), /image B/);
      await page.click('[data-testid="approval-approve"]');
      const approved = await second;
      assert.equal(approved.ok, true, JSON.stringify(approved));
      assert.deepEqual(approved.data, { simulated: true, flashed: false, label: 'image B' });
      await page.waitForSelector(modal, { state: 'detached' });

      // 3) two invocations → two prompts, answered one at a time; an approval never carries over to the next call
      const third = invoke('image C');
      const fourth = invoke('image D');
      await page.waitForFunction(() => /1 more waiting/.test(document.querySelector('[data-testid="approval-modal"] .fm-modal-title')?.textContent ?? ''));
      assert.match(await page.textContent('[data-testid="approval-summary"]'), /image C/);
      await page.keyboard.press('Escape'); // Escape denies
      assert.equal((await third).error?.code, 'not_approved');
      await page.waitForFunction(() => /image D/.test(document.querySelector('[data-testid="approval-summary"]')?.textContent ?? ''));
      assert.doesNotMatch(await page.textContent(`${modal} .fm-modal-title`), /more waiting/);
      await page.click('[data-testid="approval-approve"]');
      assert.deepEqual((await fourth).data, { simulated: true, flashed: false, label: 'image D' });
      await page.waitForSelector(modal, { state: 'detached' });

      // the decisions are in the log
      await dockTab(page, 'Log').click();
      const log = (await page.locator('[data-testid="log-panel"] .fm-log-row').allTextContents()).join('\n');
      assert.equal((log.match(/Denied e2e\.fakeFlash/g) ?? []).length, 2);
      assert.equal((log.match(/Approved e2e\.fakeFlash/g) ?? []).length, 2);
      await assertClean(a, errors);
      return { metrics: { prompts: 4, denied: 2, approved: 2 } };
    } finally { await a.cleanup(); }
  },

  async 'approval modal variants (agent / extension sources, non-flash, queue) answer through the respond IPC'({ launchApp }) {
    const a = await launchApp();
    const errors = watch(a.page);
    const { page } = a;
    try {
      await openDock(a, 'Approval variants');
      // Requests from the agent and from extensions cannot be produced by a renderer tool call (the renderer
      // always calls as "user"), so these are emitted by the main process over the real preload channel and
      // the decision is observed at the real `fm1box:approval:respond` IPC handler (re-registered to record it).

      await a.app.evaluate(({ ipcMain }) => {
        globalThis.__approvalResponses = [];
        ipcMain.removeHandler('fm1box:approval:respond');
        ipcMain.handle('fm1box:approval:respond', (_event, id, approved) => { globalThis.__approvalResponses.push({ id, approved }); });
      });
      const emit = (id, request) => a.app.evaluate(({ BrowserWindow }, payload) => {
        BrowserWindow.getAllWindows()[0].webContents.send('fm1box:event', 'approval:request', payload);
      }, { id, request });
      const responses = () => a.app.evaluate(() => globalThis.__approvalResponses);

      await emit('apr_test_1', { tool: 'project.export', source: 'agent', permissions: ['fs.write', 'destructive'], summary: 'Overwrite C:\\exports\\synth.zip with the current project', input: { path: 'C:\\exports\\synth.zip', overwrite: true } });
      await emit('apr_test_2', { tool: 'device.flash', source: 'user', permissions: ['device.write', 'flash'], summary: 'Flash build 0.3.1 to FM-1 (serial unknown)', input: { artifact: 'build/fm1.ufw', verify: true } });

      // first request: agent, non-flash
      await page.waitForSelector('[data-testid="approval-modal"]');
      assert.equal(await page.textContent('[data-testid="approval-tool"]'), 'project.export');
      assert.equal(await page.textContent('[data-testid="approval-source"]'), 'AI agent');
      assert.match(await page.textContent('[data-testid="approval-permissions"]'), /write files.*destructive/);
      assert.match(await page.textContent('[data-testid="approval-summary"]'), /Overwrite C:\\exports\\synth\.zip/);
      assert.match(await page.textContent('[data-testid="approval-modal"] .fm-modal-title'), /1 more waiting/);
      assert.equal(await page.locator('[data-testid="approval-modal"] [data-flash="true"]').count(), 0);
      assert.equal(await page.isVisible('[data-testid="approval-input"]'), false, 'input JSON is collapsed by default');
      await page.click('[data-testid="approval-input-toggle"]');
      assert.match(await page.textContent('[data-testid="approval-input"]'), /"overwrite": true/);
      // global shortcuts are inert while the modal has focus
      await page.keyboard.press('Control+k');
      await page.waitForTimeout(100);
      assert.equal(await page.locator('[data-testid="command-palette"]').count(), 0);
      await a.shot('shell-approval');
      await page.click('[data-testid="approval-deny"]');
      await page.waitForSelector('[data-approval-id="apr_test_2"]');
      assert.deepEqual(await responses(), [{ id: 'apr_test_1', approved: false }]);

      // second request: flash — danger treatment, one-click confirm (no typed word, OP-18). It carries no nonce the
      // one-click dialog armed, so it is shown as a modal like any agent-initiated flash.
      assert.equal(await page.locator('[data-testid="approval-modal"].fm-modal-danger').count(), 1);
      assert.equal(await page.locator('[data-testid="approval-flash-warning"]').count(), 1);
      assert.equal(await page.textContent('[data-testid="approval-source"]'), 'you');
      assert.equal(await page.locator('[data-testid="approval-flash-confirm"]').count(), 0);
      assert.equal(await page.isDisabled('[data-testid="approval-approve"]'), false);
      await page.click('[data-testid="approval-approve"]');
      await page.waitForSelector('[data-testid="approval-modal"]', { state: 'detached' });
      assert.deepEqual(await responses(), [{ id: 'apr_test_1', approved: false }, { id: 'apr_test_2', approved: true }]);

      // Escape denies
      await emit('apr_test_3', { tool: 'net.download', source: 'extension', permissions: ['network'], summary: 'Download firmware index', input: {} });
      await page.waitForSelector('[data-approval-id="apr_test_3"]');
      assert.equal(await page.textContent('[data-testid="approval-source"]'), 'extension');
      await page.keyboard.press('Escape');
      await page.waitForSelector('[data-testid="approval-modal"]', { state: 'detached' });
      assert.deepEqual((await responses())[2], { id: 'apr_test_3', approved: false });

      // an agent-initiated flash is never answered by the one-click path, even carrying a nonce-shaped value
      await emit('apr_test_4', { tool: 'device.flash', source: 'agent', permissions: ['flash', 'device.write'], summary: 'FLASH the physical FM-1 that answers "FM-1_727"', input: { packagePath: 'C:\\x.fwsc', expectedSha256: 'ab'.repeat(32), expectDeviceIdentity: 'FM-1_727', approvalNonce: 'ab'.repeat(16) } });
      await page.waitForSelector('[data-approval-id="apr_test_4"][data-flash="true"]');
      assert.equal(await page.textContent('[data-testid="approval-source"]'), 'AI agent');
      await page.click('[data-testid="approval-deny"]');
      await page.waitForSelector('[data-testid="approval-modal"]', { state: 'detached' });
      assert.deepEqual((await responses())[3], { id: 'apr_test_4', approved: false });
      await assertClean(a, errors);
      return { metrics: { approvalPath: 'main-emitted approval:request events; decisions observed at the respond IPC handler' } };
    } finally { await a.cleanup(); }
  },
};

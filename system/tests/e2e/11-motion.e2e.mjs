// Screen-flow editor and motion timeline (§8 second paragraph; R8.5 R8.6 R8.7 R8.8 R17.1) in the real app.
// Everything that claims interaction uses real pointer / keyboard input; tools are used for setup and as the oracle.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';

// ---------------------------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------------------------

/** Collect console errors and uncaught page errors for the lifetime of a page. */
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
const ok = (r, what) => { assert.equal(r.ok, true, `${what}: ${JSON.stringify(r).slice(0, 400)}`); return r.data; };
const waitForShell = (page) => page.waitForSelector('.fm-app[data-ready="true"]');
async function projectDoc(a) { return ok(await a.tool('project.get', {}), 'project.get').project; }
async function history(a) { return ok(await a.tool('project.historyState', { limit: 200 }), 'project.historyState'); }
/** Number of undo steps recorded so far (the authoritative history in the main process). */
async function undoDepth(a) { return (await history(a)).recent.length; }
async function lastLabel(a) { return (await history(a)).recent.at(-1)?.label ?? null; }
/** Wait until the authoritative project satisfies `check` (UI edits are optimistic; main applies them right after). */
async function waitForProject(a, check, what, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    last = await projectDoc(a);
    if (check(last)) return last;
    await a.page.waitForTimeout(40);
  }
  assert.fail(`authoritative project never reached: ${what} — flow ${JSON.stringify(last.flow).slice(0, 600)}`);
}
const rgb565 = (hex) => {
  const n = parseInt(hex.slice(1), 16);
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  return ((r >> 3) << 11) | ((g >> 2) << 5) | (b >> 3);
};
/** RGB565 → the RGBA bytes a canvas shows (same expansion as the product: bit replication). */
const expand565 = (v) => {
  const r = (v >> 11) & 31, g = (v >> 5) & 63, b = v & 31;
  return [(r << 3) | (r >> 2), (g << 2) | (g >> 4), (b << 3) | (b >> 2)];
};

const SCREENS = [
  { name: 'Home', background: '#102040', label: 'HOME' },
  { name: 'Menu', background: '#603010', label: 'MENU' },
  { name: 'Edit', background: '#0c4020', label: 'EDIT' },
];

/** Project with three screens (created through tools), each with a distinguishing widget. Opens the Motion workspace. */
async function setup(a, name, opts = {}) {
  await waitForShell(a.page);
  ok(await a.tool('project.create', { name }), 'project.create');
  const ids = [];
  for (const s of SCREENS) {
    const id = ok(await a.tool('screen.add', { name: s.name, background: s.background }), 'screen.add').screenId;
    ids.push(id);
    ok(await a.tool('screen.addWidget', { screenId: id, type: 'rect', x: 20 + ids.length * 30, y: 30, w: 90, h: 60, props: { fill: '#f0f0f0' } }), 'screen.addWidget rect');
    ok(await a.tool('screen.addWidget', { screenId: id, type: 'text', x: 20, y: 150, w: 200, h: 40, props: { text: s.label } }), 'screen.addWidget text');
  }
  await a.page.waitForSelector('[data-testid="navigator"]');
  if (opts.workspace !== false) await openMotionWorkspace(a);
  return ids;
}
async function openMotionWorkspace(a) {
  await a.page.click('.fm-workspace-tabs [data-tab="motion"]');
  await a.page.waitForSelector('[data-testid="dock"][data-workspace="motion"]');
  await a.page.waitForSelector('[data-panel="motion.flowEditor"] .react-flow__node', { timeout: 10000 });
}
const flowNode = (page, screenId) => page.locator(`[data-panel="motion.flowEditor"] .react-flow__node[data-id="${screenId}"]`);
async function nodeBox(page, screenId) {
  const box = await flowNode(page, screenId).boundingBox();
  assert.ok(box && box.width > 20 && box.height > 20, `node ${screenId} is laid out (${JSON.stringify(box)})`);
  return box;
}
/** Canvas pixels of a node thumbnail as {w,h,center:[r,g,b],hash}. */
const thumbInfo = (page, screenId) => page.evaluate((id) => {
  const c = document.querySelector(`[data-panel="motion.flowEditor"] [data-screen="${id}"] canvas.fm-motion-thumb`);
  if (!c) return null;
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  let h = 2166136261;
  for (let i = 0; i < d.length; i += 4) { h = Math.imul(h ^ d[i], 16777619); h = Math.imul(h ^ d[i + 1], 16777619); h = Math.imul(h ^ d[i + 2], 16777619); }
  const at = (x, y) => { const o = (y * c.width + x) * 4; return [d[o], d[o + 1], d[o + 2]]; };
  return { w: c.width, h: c.height, corner: at(2, 2), hash: h >>> 0, placeholder: c.dataset.placeholder ?? null, cssW: c.getBoundingClientRect().width };
}, screenId);

/** Zoom of the flow viewport (screen px per flow unit). */
const flowZoom = (page) => page.evaluate(() => {
  const el = document.querySelector('[data-panel="motion.flowEditor"] .react-flow__viewport');
  const m = /scale\(([\d.]+)\)/.exec(el.style.transform);
  return Number(m[1]);
});
/** Position of a node in flow coordinates, as drawn. */
const nodePos = (page, screenId) => page.evaluate((id) => {
  const el = document.querySelector(`[data-panel="motion.flowEditor"] .react-flow__node[data-id="${id}"]`);
  const m = /translate\((-?[\d.]+)px,\s*(-?[\d.]+)px\)/.exec(el.style.transform);
  return { x: Number(m[1]), y: Number(m[2]) };
}, screenId);
async function handleBox(page, screenId, kind) {
  const box = await flowNode(page, screenId).locator(`.react-flow__handle.${kind}`).boundingBox();
  assert.ok(box, `${kind} handle of ${screenId}`);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}
/** Draw a transition with the mouse: press on the source handle of `from`, drag, release over the target handle of `to`. */
async function connectByDrag(a, from, to) {
  const { page } = a;
  const before = (await projectDoc(a)).flow.edges.map((e) => e.id);
  const s = await handleBox(page, from, 'source');
  const t = await handleBox(page, to, 'target');
  await page.mouse.move(s.x, s.y);
  await page.mouse.down();
  await page.mouse.move((s.x + t.x) / 2, (s.y + t.y) / 2 + 20, { steps: 8 });
  // the rubber-band line is visible while dragging
  await page.waitForSelector('[data-panel="motion.flowEditor"] .react-flow__connection-path', { state: 'attached', timeout: 2000 });
  await page.mouse.move(t.x, t.y, { steps: 8 });
  await page.mouse.up();
  const p = await waitForProject(a, (x) => x.flow.edges.length === before.length + 1, `a transition ${from} → ${to} was created by the drag`);
  return p.flow.edges.find((e) => !before.includes(e.id)).id;
}
/** Run `fn` while sampling requestAnimationFrame intervals in the page; returns frame-time percentiles (ms). */
async function withFrameTimes(page, fn) {
  await page.evaluate(() => {
    const w = window;
    w.__ft = { times: [], on: true };
    let last = performance.now();
    const loop = (now) => { if (!w.__ft.on) return; w.__ft.times.push(now - last); last = now; requestAnimationFrame(loop); };
    requestAnimationFrame((now) => { last = now; requestAnimationFrame(loop); });
  });
  await fn();
  const times = await page.evaluate(() => { window.__ft.on = false; return window.__ft.times; });
  return pct(times);
}
function pct(values) {
  const v = [...values].sort((x, y) => x - y);
  const q = (f) => (v.length ? Math.round(v[Math.min(v.length - 1, Math.floor(f * v.length))] * 100) / 100 : null);
  return { n: v.length, p50: q(0.5), p95: q(0.95), max: v.length ? Math.round(v[v.length - 1] * 100) / 100 : null };
}

// ---------------------------------------------------------------------------------------------
// tests
// ---------------------------------------------------------------------------------------------

export const tests = {
  async 'flow editor: one node per screen with a live thumbnail of the real rasterizer output'({ launchApp }) {
    const a = await launchApp();
    const errors = watch(a.page);
    const { page } = a;
    try {
      const ids = await setup(a, 'Flow Nodes');
      await page.waitForFunction((n) => document.querySelectorAll('[data-panel="motion.flowEditor"] .react-flow__node').length === n, ids.length);
      const hashes = new Set();
      for (let i = 0; i < ids.length; i++) {
        const box = await nodeBox(page, ids[i]);
        assert.ok(box.x >= 0 && box.y >= 0, 'node is inside the window');
        assert.equal(await flowNode(page, ids[i]).locator('.fm-motion-node-name').textContent(), SCREENS[i].name);
        const t = await thumbInfo(page, ids[i]);
        assert.ok(t, `thumbnail canvas of ${SCREENS[i].name}`);
        assert.equal(t.placeholder, null, 'thumbnail comes from the screen renderer, not the placeholder pattern');
        assert.deepEqual([t.w, t.h], [240, 240], 'thumbnail is rendered at the display resolution');
        assert.deepEqual(t.corner, expand565(rgb565(SCREENS[i].background)), `thumbnail shows the background of ${SCREENS[i].name}`);
        hashes.add(t.hash);
      }
      assert.equal(hashes.size, ids.length, 'every screen has its own thumbnail');
      // the first screen is the start screen and is flagged
      assert.equal(await flowNode(page, ids[0]).locator('[aria-label="Start screen"]').count(), 1);
      await a.shot('motion-flow-nodes');

      // live: an edit made elsewhere (tool) repaints the thumbnail without reopening the panel
      const before = await thumbInfo(page, ids[1]);
      ok(await a.tool('screen.rename', { screenId: ids[1], background: '#a00000' }), 'screen.rename');
      await page.waitForFunction(([id, want]) => {
        const c = document.querySelector(`[data-panel="motion.flowEditor"] [data-screen="${id}"] canvas.fm-motion-thumb`);
        const d = c?.getContext('2d').getImageData(2, 2, 1, 1).data;
        return d && d[0] === want[0] && d[1] === want[1] && d[2] === want[2];
      }, [ids[1], expand565(rgb565('#a00000'))], { timeout: 5000 });
      const after = await thumbInfo(page, ids[1]);
      assert.notEqual(after.hash, before.hash, 'thumbnail repainted');
      // a fourth screen appears as a fourth node; removing it removes the node
      const extra = ok(await a.tool('screen.add', { name: 'Extra', background: '#202020' }), 'screen.add').screenId;
      await flowNode(page, extra).waitFor({ timeout: 5000 });
      ok(await a.tool('screen.remove', { screenId: extra }), 'screen.remove');
      await flowNode(page, extra).waitFor({ state: 'detached', timeout: 5000 });
      await assertClean(a, errors);
      return { metrics: { nodes: ids.length, thumbnailCssPx: after.cssW } };
    } finally { await a.cleanup(); }
  },

  async 'flow editor: dragging a node persists its layout and is one undo step per drag'({ launchApp }) {
    const a = await launchApp({ keep: true });
    const errors = watch(a.page);
    const { page } = a;
    let metrics = {};
    let ids;
    let projectPath;
    let finalLayout;
    try {
      ids = await setup(a, 'Flow Drag');
      projectPath = ok(await a.tool('project.get', {}), 'project.get').path;
      const zoom = await flowZoom(page);
      const depth0 = await undoDepth(a);
      assert.deepEqual((await projectDoc(a)).flow.layout, {}, 'nothing is stored before the first drag (auto layout)');
      const b0 = await nodeBox(page, ids[0]);
      const pos0 = await nodePos(page, ids[0]);

      // drag Home by its header: real pointer, many intermediate moves
      const from = { x: b0.x + b0.width / 2, y: b0.y + 12 };
      let drop;
      const frames = await withFrameTimes(page, async () => {
        await page.mouse.move(from.x, from.y);
        await page.mouse.down();
        await page.mouse.move(from.x - 90, from.y + 60, { steps: 30 });
        // mid-drag: the node follows the pointer, nothing has been committed yet
        const mid = await nodeBox(page, ids[0]);
        assert.ok(Math.abs(mid.x - (b0.x - 90)) <= 3 && Math.abs(mid.y - (b0.y + 60)) <= 3, `node follows the pointer (${JSON.stringify(mid)} from ${JSON.stringify(b0)})`);
        assert.equal(await undoDepth(a), depth0, 'no command while the pointer is still down');
        await page.mouse.move(from.x - 140, from.y + 90, { steps: 20 });
        drop = { box: await nodeBox(page, ids[0]), pos: await nodePos(page, ids[0]) };
        await page.mouse.up();
      });
      // the node travels with the pointer (the library starts a drag after a 1 px threshold, i.e. one pointer step here)
      assert.ok(Math.abs(drop.box.x - (b0.x - 140)) <= 4 && Math.abs(drop.box.y - (b0.y + 90)) <= 4, `node travelled with the pointer (${JSON.stringify(drop.box)} from ${JSON.stringify(b0)})`);
      assert.ok(Math.abs(drop.pos.x - (pos0.x - 140 / zoom)) <= 4 / zoom && Math.abs(drop.pos.y - (pos0.y + 90 / zoom)) <= 4 / zoom, 'flow-space displacement = pointer displacement / zoom');
      const want = { x: Math.round(drop.pos.x), y: Math.round(drop.pos.y) };
      const p1 = await waitForProject(a, (p) => !!p.flow.layout[ids[0]], 'layout stored after the drag');
      const stored = p1.flow.layout[ids[0]];
      assert.ok(stored.x === want.x && stored.y === want.y, `stored ${JSON.stringify(stored)} ≈ ${JSON.stringify(want)}`);
      assert.deepEqual(Object.keys(p1.flow.layout), [ids[0]], 'only the dragged node gets a stored position');
      assert.equal(await undoDepth(a), depth0 + 1, 'the whole drag is ONE undo step');
      assert.equal(await lastLabel(a), 'Arrange flow');
      const b1 = await nodeBox(page, ids[0]);
      assert.ok(Math.abs(b1.x - drop.box.x) <= 1 && Math.abs(b1.y - drop.box.y) <= 1, `node stays where it was dropped (${JSON.stringify(b1)} vs ${JSON.stringify(drop.box)})`);

      // a second drag of the same node is a second step (it must not coalesce with the first)
      await page.mouse.move(b1.x + b1.width / 2, b1.y + 12);
      await page.mouse.down();
      await page.mouse.move(b1.x + b1.width / 2 + 40, b1.y + 12 - 30, { steps: 12 });
      await page.mouse.up();
      const p2 = await waitForProject(a, (p) => p.flow.layout[ids[0]] && p.flow.layout[ids[0]].x !== stored.x, 'second drag stored');
      assert.equal(await undoDepth(a), depth0 + 2, 'second drag = second undo step');
      finalLayout = p2.flow.layout[ids[0]];

      // keyboard undo steps back one drag at a time; redo restores
      await page.keyboard.press('Control+z');
      await waitForProject(a, (p) => p.flow.layout[ids[0]]?.x === stored.x && p.flow.layout[ids[0]]?.y === stored.y, 'undo → position after the first drag');
      await page.waitForFunction(([id, x, y]) => {
        const el = document.querySelector(`[data-panel="motion.flowEditor"] .react-flow__node[data-id="${id}"]`);
        const m = /translate\((-?[\d.]+)px,\s*(-?[\d.]+)px\)/.exec(el?.style.transform ?? '');
        return m && Math.abs(Number(m[1]) - x) < 1 && Math.abs(Number(m[2]) - y) < 1;
      }, [ids[0], stored.x, stored.y]);
      await page.keyboard.press('Control+z');
      await waitForProject(a, (p) => !p.flow.layout[ids[0]], 'undo → auto layout again');
      await page.keyboard.press('Control+y');
      await page.keyboard.press('Control+y');
      await waitForProject(a, (p) => p.flow.layout[ids[0]]?.x === finalLayout.x && p.flow.layout[ids[0]]?.y === finalLayout.y, 'redo twice → final position');
      await a.shot('motion-flow-dragged');
      ok(await a.tool('project.save', {}), 'project.save');
      await assertClean(a, errors);
      metrics = { zoom, dragFrameMsP50: frames.p50, dragFrameMsP95: frames.p95, dragFrameMsMax: frames.max, dragFrames: frames.n };
    } finally { await a.app.close().catch(() => undefined); }

    // the layout survives closing the app and opening the project again
    const b = await launchApp({ userData: a.userData, workspace: a.workspace });
    try {
      await waitForShell(b.page);
      ok(await b.tool('project.open', { path: projectPath }), 'project.open');
      await b.page.waitForSelector('[data-testid="navigator"]');
      await openMotionWorkspace(b);
      assert.deepEqual((await projectDoc(b)).flow.layout[ids[0]], finalLayout, 'layout is in the saved project');
      const pos = await nodePos(b.page, ids[0]);
      assert.deepEqual(pos, finalLayout, 'the node is drawn at the stored position after a restart');
      return { metrics };
    } finally { await b.cleanup(); }
  },

  async 'flow editor: dragging from a handle to another node creates a transition (one undo step), Delete removes it'({ launchApp }) {
    const a = await launchApp();
    const errors = watch(a.page);
    const { page } = a;
    try {
      const ids = await setup(a, 'Flow Connect');
      const depth0 = await undoDepth(a);
      const boxesBefore = await Promise.all(ids.map((id) => nodeBox(page, id)));
      const edgeId = await connectByDrag(a, ids[0], ids[1]);
      const p = await projectDoc(a);
      // drawing a connection must not make any screen jump (the automatic layout depends on the edges)
      await page.waitForTimeout(150);
      const boxesAfter = await Promise.all(ids.map((id) => nodeBox(page, id)));
      boxesAfter.forEach((b, i) => assert.ok(Math.abs(b.x - boxesBefore[i].x) <= 1 && Math.abs(b.y - boxesBefore[i].y) <= 1, `${SCREENS[i].name} stays in place when a transition is drawn (${JSON.stringify(b)} vs ${JSON.stringify(boxesBefore[i])})`));
      assert.equal(p.flow.edges.length, 1);
      const e = p.flow.edges[0];
      assert.deepEqual([e.from, e.to], [ids[0], ids[1]]);
      // the default trigger is a real button of the hardware profile
      const profile = ok(await a.tool('hardware.profile', {}), 'hardware.profile');
      const buttons = profile.controls.filter((c) => c.type === 'button').map((c) => c.id);
      assert.equal(e.trigger.type, 'button');
      assert.ok(buttons.includes(e.trigger.ref), `default trigger ${e.trigger.ref} is a profile button`);
      assert.equal(await undoDepth(a), depth0 + 1, 'connecting is one undo step');
      assert.equal(await lastLabel(a), 'Add transition');
      // the edge is drawn, labelled, selected, and the inspector shows it
      await page.waitForSelector(`[data-panel="motion.flowEditor"] .react-flow__edge[data-id="${edgeId}"] path.react-flow__edge-path`, { state: 'attached' });
      const label = page.locator(`[data-panel="motion.flowEditor"] [data-edge="${edgeId}"]`);
      const buttonLabel = profile.controls.find((c) => c.id === e.trigger.ref).label;
      assert.ok((await label.textContent()).includes(buttonLabel), `edge label names the control (${await label.textContent()} / ${buttonLabel})`);
      assert.match(await label.getAttribute('class'), /is-selected/);
      await page.waitForSelector('[data-testid="inspector"] [data-inspector="flowEdge"]');
      assert.equal(await page.getAttribute('[data-testid="inspector"]', 'data-focus'), 'flowEdge');
      await a.shot('motion-flow-connected');

      // a second connection from the same screen never duplicates the trigger (no ambiguity by construction)
      const edge2 = await connectByDrag(a, ids[0], ids[2]);
      const p2 = await projectDoc(a);
      const e2 = p2.flow.edges.find((x) => x.id === edge2);
      assert.notEqual(e2.trigger.ref, e.trigger.ref, 'second transition gets a different free button');
      assert.equal(ok(await a.tool('flow.validate', {}), 'flow.validate').errors, 0);

      // a connection dropped on empty canvas creates nothing
      const hb = await handleBox(page, ids[1], 'source');
      await page.mouse.move(hb.x, hb.y);
      await page.mouse.down();
      await page.mouse.move(hb.x + 60, hb.y - 150, { steps: 10 });
      await page.mouse.up();
      await page.waitForTimeout(200);
      assert.equal((await projectDoc(a)).flow.edges.length, 2, 'dropping on the pane adds no transition');

      // click the first edge label, press Delete: removed in one step; Ctrl+Z brings it back
      await label.click();
      await page.waitForFunction((id) => document.querySelector(`[data-edge="${id}"]`)?.classList.contains('is-selected'), edgeId);
      await page.keyboard.press('Delete');
      await waitForProject(a, (x) => x.flow.edges.length === 1 && x.flow.edges[0].id === edge2, 'edge deleted with the Delete key');
      assert.equal(await lastLabel(a), 'Delete transition');
      await page.keyboard.press('Control+z');
      await waitForProject(a, (x) => x.flow.edges.length === 2, 'undo restores the transition');
      await page.waitForSelector(`[data-panel="motion.flowEditor"] [data-edge="${edgeId}"]`);
      await assertClean(a, errors);
      return { metrics: { defaultTriggers: [e.trigger.ref, e2.trigger.ref] } };
    } finally { await a.cleanup(); }
  },

  async 'transition inspector: trigger types with controls from the FM-1 profile, live guard errors, motion assignment'({ launchApp }) {
    const a = await launchApp();
    const errors = watch(a.page);
    const { page } = a;
    try {
      const ids = await setup(a, 'Flow Inspector');
      const edgeId = await connectByDrag(a, ids[0], ids[1]);
      const insp = page.locator('[data-testid="inspector"] [data-inspector="flowEdge"]');
      await insp.waitFor();
      const edge = async () => (await projectDoc(a)).flow.edges.find((e) => e.id === edgeId);
      const waitEdge = (check, what) => waitForProject(a, (p) => { const e = p.flow.edges.find((x) => x.id === edgeId); return !!e && check(e, p); }, what);
      const sel = (label) => insp.locator(`select[aria-label="${label}"]`);
      const optionValues = (label) => sel(label).locator('option').evaluateAll((os) => os.map((o) => o.value));
      const edgeLabel = () => page.locator(`[data-panel="motion.flowEditor"] [data-edge="${edgeId}"]`).textContent();
      const profile = ok(await a.tool('hardware.profile', {}), 'hardware.profile');
      const byType = (t) => profile.controls.filter((c) => c.type === t).map((c) => c.id);
      assert.equal(byType('button').length, 14, 'FM-1 profile: 14 buttons');
      assert.equal(byType('key').length, 27, 'FM-1 profile: 27 keys');
      assert.equal(byType('encoder').length, 7, 'FM-1 profile: 7 encoders');

      // ---- button: the control list is exactly the profile's buttons and keys
      assert.deepEqual(await optionValues('Trigger type'), ['button', 'encoder', 'midi', 'timer', 'state', 'boot']);
      assert.deepEqual(await optionValues('Hardware control'), profile.controls.filter((c) => ['button', 'key', 'pad', 'switch'].includes(c.type)).map((c) => c.id));
      let depth = await undoDepth(a);
      await sel('Hardware control').selectOption('button.HOME');
      await waitEdge((e) => e.trigger.ref === 'button.HOME', 'control = HOME');
      assert.equal(await undoDepth(a), depth + 1, 'choosing a control is one undo step');
      assert.deepEqual(await optionValues('Control event'), ['press', 'release', 'long', 'double']);
      await sel('Control event').selectOption('long');
      await waitEdge((e) => e.trigger.event === 'long', 'event = long');
      // modifier ("while held"): none + the profile's buttons (keys are not offered as modifiers)
      assert.deepEqual(await optionValues('Modifier'), ['', ...byType('button')]);
      await sel('Modifier').selectOption('button.EDIT');
      await waitEdge((e) => e.trigger.modifier === 'button.EDIT', 'modifier = EDIT');
      await page.waitForFunction((id) => /EDIT\+HOME long/.test(document.querySelector(`[data-edge="${id}"]`)?.textContent ?? ''), edgeId);
      await sel('Modifier').selectOption('');
      await waitEdge((e) => e.trigger.modifier === undefined, 'modifier cleared');

      // ---- encoder: keyboard on the native select (real key input), list = the profile's 7 encoders
      await sel('Trigger type').focus();
      await page.keyboard.press('ArrowDown');
      await waitEdge((e) => e.trigger.type === 'encoder', 'trigger type = encoder (keyboard)');
      assert.deepEqual(await optionValues('Hardware control'), byType('encoder'));
      assert.deepEqual(await optionValues('Control event'), ['cw', 'ccw', 'press']);
      await sel('Hardware control').selectOption('encoder.3');
      await sel('Control event').selectOption('ccw');
      await waitEdge((e) => e.trigger.ref === 'encoder.3' && e.trigger.event === 'ccw', 'encoder.3 ccw');
      const enc3 = profile.controls.find((c) => c.id === 'encoder.3').label;
      assert.ok((await edgeLabel()).includes(`${enc3} ccw`), `edge label shows the encoder (${await edgeLabel()})`);

      // ---- MIDI: note / cc / program with an optional number
      await sel('Trigger type').selectOption('midi');
      await waitEdge((e) => e.trigger.type === 'midi' && e.trigger.ref === 'note:60' && e.trigger.event === 'on', 'midi note 60 on');
      const midiNumber = insp.locator('input[aria-label="MIDI number"]');
      await midiNumber.click();
      await page.keyboard.press('Control+a');
      await page.keyboard.type('64');
      await page.keyboard.press('Enter');
      await waitEdge((e) => e.trigger.ref === 'note:64', 'midi note 64');
      await sel('Note event').selectOption('off');
      await waitEdge((e) => e.trigger.event === 'off', 'note off');
      assert.match(await edgeLabel(), /MIDI note 64 off/);
      await sel('MIDI message').selectOption('cc');
      await waitEdge((e) => e.trigger.ref === 'cc:64' && e.trigger.event === 'change', 'cc 64');
      await insp.locator('label.fm-checkbox:has-text("specific") input').uncheck();
      await waitEdge((e) => e.trigger.ref === 'cc', 'any cc');
      assert.equal(await midiNumber.count(), 0, 'no number field for "any"');

      // ---- timer
      await sel('Trigger type').selectOption('timer');
      await waitEdge((e) => e.trigger.type === 'timer' && e.trigger.event === '1000', 'timer 1000 ms');
      const delay = insp.locator('input[aria-label="Timer delay"]');
      await delay.click();
      await page.keyboard.press('Control+a');
      await page.keyboard.type('250');
      await page.keyboard.press('Enter');
      await waitEdge((e) => e.trigger.event === '250' && e.trigger.ref === '', 'timer 250 ms');
      assert.match(await edgeLabel(), /after 250 ms/);
      await insp.locator('label.fm-checkbox:has-text("only while idle") input').check();
      await waitEdge((e) => e.trigger.ref === 'idle', 'idle timer');
      assert.match(await edgeLabel(), /idle 250 ms/);

      // ---- state: needs a declared variable; an undeclared one is an error that is shown, not hidden
      await sel('Trigger type').selectOption('state');
      await waitEdge((e) => e.trigger.type === 'state', 'state trigger');
      await insp.locator('[role="alert"]').first().waitFor();
      assert.equal(ok(await a.tool('flow.validate', {}), 'flow.validate').ok, false, 'a state trigger without a variable is an error');
      await page.waitForFunction((id) => document.querySelector(`[data-edge="${id}"]`)?.classList.contains('is-error'), edgeId);
      const varsToggle = insp.locator('button.fm-section-toggle', { hasText: 'State variables' });
      if ((await varsToggle.getAttribute('aria-expanded')) !== 'true') await varsToggle.click();
      const newVar = insp.locator('input[aria-label="New variable name"]');
      await newVar.click();
      await page.keyboard.type('1bad');
      assert.equal(await newVar.getAttribute('aria-invalid'), 'true', 'invalid variable names are rejected while typing');
      assert.equal(await insp.getByRole('button', { name: 'Add', exact: true }).isDisabled(), true);
      await page.keyboard.press('Control+a');
      await page.keyboard.type('mode');
      await insp.getByRole('button', { name: 'Add', exact: true }).click();
      await waitForProject(a, (p) => p.flow.variables.some((v) => v.name === 'mode' && v.initial === 0), 'variable "mode" declared');
      await sel('State variable').selectOption('mode');
      await waitEdge((e) => e.trigger.ref === 'mode', 'state trigger on mode');
      assert.match(await edgeLabel(), /mode changes/);
      await page.waitForFunction((id) => !document.querySelector(`[data-edge="${id}"]`)?.classList.contains('is-error'), edgeId);

      // ---- guard condition: parse errors appear while typing and an invalid expression is never committed
      await sel('Trigger type').selectOption('button');
      await waitEdge((e) => e.trigger.type === 'button', 'back to a button trigger');
      const cond = insp.locator('input[aria-label="Condition"]');
      const alert = insp.locator('.fm-field:has(input[aria-label="Condition"]) [role="alert"]');
      await cond.click();
      await page.keyboard.type('mode == ');
      await alert.waitFor();
      assert.match(await alert.textContent(), /^Character \d+: /, `parse error with position (${await alert.textContent()})`);
      assert.equal(await cond.getAttribute('aria-invalid'), 'true');
      const errText1 = await alert.textContent();
      await page.keyboard.type('1 &&');
      await alert.waitFor();
      assert.notEqual(await alert.textContent(), errText1, 'the error follows the text');
      await a.shot('motion-inspector-guard-error');
      depth = await undoDepth(a);
      await page.keyboard.press('Enter');
      await page.keyboard.press('Tab');
      await page.waitForTimeout(150);
      assert.equal((await edge()).condition, undefined, 'an expression that does not parse is not stored');
      assert.equal(await undoDepth(a), depth, 'no undo step for the rejected text');
      assert.equal(await cond.inputValue(), 'mode == 1 &&', 'the draft and its error stay visible');
      await cond.click();
      await page.keyboard.press('End');
      await page.keyboard.type(' !shift');
      await alert.waitFor({ state: 'detached' });
      assert.equal(await cond.getAttribute('aria-invalid'), 'false');
      // a variable that is not declared is called out with a one-click fix
      const declare = insp.getByRole('button', { name: 'Declare' });
      await declare.waitFor();
      await declare.click();
      await waitForProject(a, (p) => p.flow.variables.some((v) => v.name === 'shift'), 'variable "shift" declared from the condition field');
      await cond.click();
      await page.keyboard.press('Enter');
      await waitEdge((e) => e.condition === 'mode == 1 && !shift', 'condition committed');
      assert.match(await edgeLabel(), /\[mode == 1 && !shift\]/);
      assert.equal(ok(await a.tool('flow.validate', {}), 'flow.validate').errors, 0);

      // ---- motion: create + assign in one step, switch to cut and back
      depth = await undoDepth(a);
      await insp.getByRole('button', { name: 'New motion' }).click();
      const withMotion = await waitEdge((e) => !!e.motionId, 'motion created and assigned');
      const motionId = withMotion.flow.edges.find((e) => e.id === edgeId).motionId;
      assert.ok(withMotion.motions[motionId], 'the motion exists in the project');
      assert.equal(await undoDepth(a), depth + 1, 'create + assign is one undo step');
      assert.deepEqual(await optionValues('Motion'), ['', motionId]);
      assert.match(await insp.locator('.fm-badge', { hasText: 'est.' }).first().textContent(), /^(ok|expensive|unsupported) · est\.$/);
      await sel('Motion').selectOption('');
      await waitEdge((e) => e.motionId === undefined, 'cut');
      await sel('Motion').selectOption(motionId);
      await waitEdge((e) => e.motionId === motionId, 'motion assigned from the list');
      assert.ok((await edgeLabel()).includes(withMotion.motions[motionId].name), 'edge label names the motion');
      // the timeline follows the selected transition
      await page.waitForSelector(`[data-panel="motion.timeline"][data-motion="${motionId}"]`);
      await a.shot('motion-inspector-transition');
      await assertClean(a, errors);
      return { metrics: { buttonControls: byType('button').length, keyControls: byType('key').length, encoderControls: byType('encoder').length } };
    } finally { await a.cleanup(); }
  },
};

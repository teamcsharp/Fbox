// Screen editor (package canvas) in the running app: real pointer + keyboard input against the Screens workspace.
// Requirements exercised: R6.1, R6.2, R6.6, R8.1, R8.3, R8.4, R8.5, R17.1 (see the individual tests).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';

// ---------------------------------------------------------------------------------------------
// Harness helpers
// ---------------------------------------------------------------------------------------------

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
const waitForShell = (page) => page.waitForSelector('.fm-app[data-ready="true"]');
const VIEWPORT = '[data-testid="canvas-viewport"]';

async function ok(a, name, input) {
  const r = await a.tool(name, input);
  assert.equal(r.ok, true, `${name} failed: ${JSON.stringify(r.error ?? r)}`);
  return r.data;
}
async function projectDoc(a) { return (await ok(a, 'project.get', {})).project; }
/** Wait until the authoritative (main-process) project satisfies `check`. Edits are optimistic in the renderer. */
async function waitForProject(a, check, what) {
  const deadline = Date.now() + 5000;
  let last;
  while (Date.now() < deadline) {
    last = await projectDoc(a);
    let pass = false;
    try { pass = !!check(last); } catch { pass = false; }
    if (pass) return last;
    await a.page.waitForTimeout(30);
  }
  assert.fail(`authoritative project never reached: ${what}\nscreens: ${JSON.stringify(Object.values(last.screens).map((s) => ({ id: s.id, widgets: s.widgets.map((w) => `${w.id}:${w.type}@${w.x},${w.y} ${w.w}x${w.h}`) })))}`);
}
async function history(a) { return ok(a, 'project.historyState', { limit: 200 }); }

/** Create a project and show the Screens workspace (screen editor in the centre). */
async function openScreens(a, name) {
  await waitForShell(a.page);
  await ok(a, 'project.create', { name });
  await a.page.waitForSelector('[data-testid="navigator"]');
  await a.page.click('.fm-workspace-tabs [data-tab="screens"]');
  await a.page.waitForSelector('[data-testid="dock"][data-workspace="screens"]');
  await a.page.waitForSelector('[data-testid="screen-editor"]');
}
/** Bring a dock panel to the front by clicking its tab. */
async function showPanel(page, title, testId) {
  const sel = `[data-testid="${testId}"]`;
  if (await page.locator(sel).isVisible().catch(() => false)) return;
  await page.locator('[data-testid="dock"] .dv-default-tab-content', { hasText: new RegExp(`^${title}$`) }).first().click();
  await page.waitForSelector(sel, { state: 'visible' });
}
const showLibrary = (page) => showPanel(page, 'Widgets', 'widget-library');
const showLayers = (page) => showPanel(page, 'Layers', 'layers-panel');

/** Where the 240x240 device screen is on the page: client origin of pixel (0,0) and the zoom factor. */
async function view(page) {
  return page.evaluate((sel) => {
    const c = document.querySelector(`${sel} canvas.fmc-pixels`);
    const r = c.getBoundingClientRect();
    const h = document.querySelector(sel).getBoundingClientRect();
    return { left: r.left, top: r.top, zoom: r.width / c.width, width: c.width, height: c.height, host: { left: h.left, top: h.top, width: h.width, height: h.height } };
  }, VIEWPORT);
}
/** Client coordinates of the centre of device pixel (sx, sy). */
const at = (v, sx, sy) => ({ x: v.left + (sx + 0.5) * v.zoom, y: v.top + (sy + 0.5) * v.zoom });
/** Client coordinates of the device-pixel boundary (sx, sy) (edges and resize handles sit on boundaries). */
const edge = (v, sx, sy) => ({ x: v.left + sx * v.zoom, y: v.top + sy * v.zoom });
async function selection(page) {
  return ((await page.getAttribute(VIEWPORT, 'data-selection')) ?? '').split(' ').filter(Boolean);
}
async function waitSelection(page, ids, what = '') {
  try {
    await page.waitForFunction(([sel, want]) => (document.querySelector(sel)?.getAttribute('data-selection') ?? '') === want, [VIEWPORT, ids.join(' ')], { timeout: 3000 });
  } catch { assert.deepEqual(await selection(page), ids, `selection ${what}`); }
}
/** A real mouse drag between two client points. */
async function drag(page, from, to, opts = {}) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: opts.steps ?? 12 });
  if (opts.hold) await opts.hold();
  await page.mouse.up();
}
/** Two animation frames: everything scheduled by the last input has been painted. */
const settle = (page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(null)))));
const widgetsOf = (p, sid) => p.screens[sid].widgets;
const byId = (p, sid, id) => p.screens[sid].widgets.find((w) => w.id === id);
const rect = (w) => ({ x: w.x, y: w.y, w: w.w, h: w.h });

/** RGBA bytes of the on-screen device canvas (its backing store is exactly the device resolution). */
async function canvasPixels(page) {
  const b64 = await page.evaluate((sel) => {
    const c = document.querySelector(`${sel} canvas.fmc-pixels`);
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let s = '';
    for (let i = 0; i < d.length; i += 8192) s += String.fromCharCode(...d.subarray(i, i + 8192));
    return btoa(s);
  }, VIEWPORT);
  return new Uint8Array(Buffer.from(b64, 'base64'));
}
/** Count overlay-canvas pixels (device pixels of the overlay) matching a colour predicate, optionally inside a client rect. */
async function overlayCount(page, kind, clientRect) {
  return page.evaluate(([sel, kind, cr]) => {
    const c = document.querySelector(`${sel} canvas.fmc-overlay`);
    const host = document.querySelector(sel).getBoundingClientRect();
    const dpr = c.width / host.width;
    const x0 = cr ? Math.max(0, Math.floor((cr.x - host.left) * dpr)) : 0, y0 = cr ? Math.max(0, Math.floor((cr.y - host.top) * dpr)) : 0;
    const x1 = cr ? Math.min(c.width, Math.ceil((cr.x + cr.w - host.left) * dpr)) : c.width, y1 = cr ? Math.min(c.height, Math.ceil((cr.y + cr.h - host.top) * dpr)) : c.height;
    if (x1 <= x0 || y1 <= y0) return 0;
    const d = c.getContext('2d').getImageData(x0, y0, x1 - x0, y1 - y0).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i], g = d[i + 1], b = d[i + 2], al = d[i + 3];
      if (al === 0) continue;
      if (kind === 'any') n++;
      else if (kind === 'guide') { if (r > 200 && g < 110 && b > 200 && al > 128) n++; }                  // #ff3df2
      else if (kind === 'grid') { if (Math.abs(r - 128) < 12 && Math.abs(g - 128) < 12 && Math.abs(b - 128) < 12 && al < 120) n++; } // rgba(128,128,128,.22)
      else if (kind === 'white') { if (r > 240 && g > 240 && b > 240 && al > 200) n++; }
    }
    return n;
  }, [VIEWPORT, kind, clientRect ?? null]);
}

/** Minimal PNG decoder (8-bit RGB / RGBA, non-interlaced) for comparing screen.render output with the canvas. */
function decodePng(file) {
  const buf = readFileSync(file);
  assert.equal(buf.subarray(1, 4).toString('latin1'), 'PNG', 'PNG signature');
  let off = 8, width = 0, height = 0, colorType = 0, depth = 0, interlace = 0;
  const idat = [];
  while (off < buf.length) {
    const len = buf.readUInt32BE(off), type = buf.subarray(off + 4, off + 8).toString('latin1'), data = buf.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR') { width = data.readUInt32BE(0); height = data.readUInt32BE(4); depth = data[8]; colorType = data[9]; interlace = data[12]; }
    else if (type === 'IDAT') idat.push(data);
    off += 12 + len;
  }
  assert.equal(depth, 8, 'PNG bit depth');
  assert.equal(interlace, 0, 'PNG not interlaced');
  assert.ok(colorType === 2 || colorType === 6, `PNG colour type ${colorType}`);
  const bpp = colorType === 6 ? 4 : 3, stride = width * bpp;
  const raw = inflateSync(Buffer.concat(idat));
  const out = new Uint8Array(width * height * 4);
  let prev = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)];
    const line = Uint8Array.from(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
    for (let i = 0; i < stride; i++) {
      const left = i >= bpp ? line[i - bpp] : 0, up = prev[i], ul = i >= bpp ? prev[i - bpp] : 0;
      let add = 0;
      if (f === 1) add = left; else if (f === 2) add = up; else if (f === 3) add = (left + up) >> 1;
      else if (f === 4) { const p = left + up - ul, pa = Math.abs(p - left), pb = Math.abs(p - up), pc = Math.abs(p - ul); add = pa <= pb && pa <= pc ? left : pb <= pc ? up : ul; }
      line[i] = (line[i] + add) & 255;
    }
    for (let x = 0; x < width; x++) {
      out[(y * width + x) * 4] = line[x * bpp]; out[(y * width + x) * 4 + 1] = line[x * bpp + 1]; out[(y * width + x) * 4 + 2] = line[x * bpp + 2];
      out[(y * width + x) * 4 + 3] = bpp === 4 ? line[x * bpp + 3] : 255;
    }
    prev = line;
  }
  return { width, height, rgba: out };
}
/** Number of pixels that differ between the on-screen canvas and screen.render (1x) for the same screen. */
async function diffAgainstRender(a, sid, fileName) {
  const r = await ok(a, 'screen.render', { screenId: sid, scale: 1, fileName });
  const png = decodePng(r.absolutePath);
  const px = await canvasPixels(a.page);
  assert.equal(png.rgba.length, px.length, 'canvas and render have the same size');
  let diff = 0, first = null;
  for (let i = 0; i < px.length; i += 4) {
    if (px[i] !== png.rgba[i] || px[i + 1] !== png.rgba[i + 1] || px[i + 2] !== png.rgba[i + 2]) { diff++; if (!first) first = { x: (i / 4) % png.width, y: Math.floor(i / 4 / png.width), canvas: [px[i], px[i + 1], px[i + 2]], render: [png.rgba[i], png.rgba[i + 1], png.rgba[i + 2]] }; }
  }
  return { diff, first, render: r, px };
}
/** Non-background pixels of the canvas inside a device-pixel rectangle. */
function nonBackground(px, width, r, bg = [0, 0, 0]) {
  let n = 0;
  for (let y = Math.max(0, r.y); y < Math.min(240, r.y + r.h); y++) for (let x = Math.max(0, r.x); x < Math.min(width, r.x + r.w); x++) {
    const i = (y * width + x) * 4;
    if (px[i] !== bg[0] || px[i + 1] !== bg[1] || px[i + 2] !== bg[2]) n++;
  }
  return n;
}
const pct = (sorted, p) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))];
const round1 = (n) => Math.round(n * 10) / 10;

/** Add a screen with the editor's own button and return its id. */
async function addScreenViaUi(a) {
  const before = (await projectDoc(a)).screenOrder.length;
  const empty = a.page.locator('[data-testid="screen-editor"] .fm-empty button', { hasText: 'Add screen' });
  if (await empty.count()) await empty.click();
  else await a.page.click('[data-testid="screen-editor"] [aria-label="Add screen"]');
  const p = await waitForProject(a, (q) => q.screenOrder.length === before + 1, 'screen added');
  await a.page.waitForSelector(VIEWPORT);
  return p.screenOrder[p.screenOrder.length - 1];
}
/**
 * Drag a tile from the widget library with the real mouse and drop it with its centre on device pixel (sx, sy).
 * Returns the new widget. (Several moves over the target: Chromium only allows a drop after a dragover.)
 */
async function dropFromLibrary(a, sid, source, sx, sy) {
  const { page } = a;
  await showLibrary(page);
  const before = new Set(widgetsOf(await projectDoc(a), sid).map((w) => w.id));
  await page.locator(source).scrollIntoViewIfNeeded();
  const box = await page.locator(source).boundingBox();
  assert.ok(box, `${source} is on screen`);
  const v = await view(page);
  const to = edge(v, sx, sy);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 12, box.y + box.height / 2 + 6, { steps: 3 });
  await page.mouse.move(to.x, to.y, { steps: 10 });
  await page.mouse.move(to.x, to.y);
  await page.mouse.up();
  const p = await waitForProject(a, (q) => widgetsOf(q, sid).some((w) => !before.has(w.id)), `widget dropped from ${source}`);
  return widgetsOf(p, sid).find((w) => !before.has(w.id));
}
const tile = (type) => `[data-testid="widget-library"] [data-widget-type="${type}"]`;

/** Launch the app, run `fn`, assert a clean console, screenshot on failure, always clean up. */
function scenario(tag, fn) {
  return async ({ launchApp }) => {
    const a = await launchApp();
    const errors = watch(a.page);
    try {
      const out = await fn(a, a.page);
      await assertClean(a, errors);
      return out;
    } catch (err) {
      await a.shot(`canvas-fail-${tag}`).catch(() => undefined);
      if (errors.length) console.log(`console errors during "${tag}": ${errors.join(' || ')}`);
      throw err;
    } finally { await a.cleanup(); }
  };
}
/** A screen with widgets created through the agent-facing tools (the interactions under test then use real input). */
async function seed(a, widgets, name = 'Main') {
  const sid = (await ok(a, 'screen.add', { name })).screenId;
  const ids = [];
  for (const w of widgets) ids.push((await ok(a, 'screen.addWidget', { screenId: sid, ...w })).widgetId);
  await a.page.waitForSelector(`${VIEWPORT}[data-screen="${sid}"]`);
  await settle(a.page);
  return { sid, ids };
}
/** Real mouse click on device pixel (sx, sy), optionally with modifier keys held. */
async function clickAt(page, v, sx, sy, opts = {}) {
  for (const m of opts.modifiers ?? []) await page.keyboard.down(m);
  await page.mouse.click(at(v, sx, sy).x, at(v, sx, sy).y, { button: opts.button ?? 'left' });
  for (const m of opts.modifiers ?? []) await page.keyboard.up(m);
}
const toolbar = (label) => `.fmc-toolbar [aria-label^="${label}"]`;

// ---------------------------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------------------------

export const tests = {
  // R8.1, R6.6, R6.1: screens are created in the editor; a library tile dragged to the canvas creates a widget at the drop pixel.
  'create screens; drag a widget type from the library and drop it at a chosen pixel': scenario('drop', async (a, page) => {
    {
      await openScreens(a, 'Canvas Drop');
      assert.match(await page.textContent('[data-testid="screen-editor"]'), /No screens yet/);
      const sid = await addScreenViaUi(a);
      assert.equal(await page.getAttribute(VIEWPORT, 'data-screen'), sid, 'the new screen is shown');
      assert.match(await page.textContent('.fmc-status'), /240 x 240 rgb565 · 16-row bands · no touchscreen/);
      const v = await view(page);
      assert.equal(v.width, 240); assert.equal(v.height, 240);
      assert.ok(Number.isInteger(v.zoom) && v.zoom >= 1, `integer zoom (${v.zoom})`);
      assert.ok(v.left >= v.host.left && v.left + 240 * v.zoom <= v.host.left + v.host.width + 0.5, 'the screen fits horizontally after the initial fit');
      assert.ok(v.top >= v.host.top && v.top + 240 * v.zoom <= v.host.top + v.host.height + 0.5, 'the screen fits vertically after the initial fit');

      // drop a rectangle centred on pixel (100, 80): default 2 px grid, so x/y are the snapped top-left
      const w = await dropFromLibrary(a, sid, tile('rect'), 100, 80);
      assert.equal(w.type, 'rect');
      const expX = Math.round((100 - w.w / 2) / 2) * 2, expY = Math.round((80 - w.h / 2) / 2) * 2;
      assert.deepEqual({ x: w.x, y: w.y }, { x: expX, y: expY }, `rect dropped at (100,80) → top-left (${expX},${expY}) for ${w.w}x${w.h}`);
      await waitSelection(page, [w.id], 'the dropped widget is selected');
      assert.equal(await page.getAttribute('[data-testid="inspector"]', 'data-focus'), 'widget');
      assert.equal(await page.getAttribute('[data-testid="widget-inspector"]', 'data-widget'), w.id);

      // a second type at another pixel
      const k = await dropFromLibrary(a, sid, tile('knob'), 180, 170);
      assert.equal(k.type, 'knob');
      assert.ok(Math.abs(k.x + k.w / 2 - 180) <= 1 && Math.abs(k.y + k.h / 2 - 170) <= 1, `knob centre (${k.x + k.w / 2},${k.y + k.h / 2}) within 1 px (grid 2) of the drop point (180,170)`);
      // dropped near the corner it stays on screen
      const t = await dropFromLibrary(a, sid, tile('text'), 2, 2);
      assert.deepEqual({ x: t.x, y: t.y }, { x: 0, y: 0 }, 'a drop at the corner is kept on screen');
      await settle(page);
      const px = await canvasPixels(page);
      assert.ok(nonBackground(px, 240, rect(w)) > 0, 'the rectangle is painted');
      assert.ok(nonBackground(px, 240, rect(k)) > 0, 'the knob is painted');
      await a.shot('canvas-01-dropped');

      // each drop is one undo step
      await page.click(VIEWPORT, { position: { x: 5, y: 5 } });
      await page.keyboard.press('Control+z');
      await waitForProject(a, (q) => widgetsOf(q, sid).length === 2, 'undo removes the text');
      await page.keyboard.press('Control+z');
      await page.keyboard.press('Control+z');
      await waitForProject(a, (q) => widgetsOf(q, sid).length === 0, 'undo removes all three');
      await page.keyboard.press('Control+Shift+z');
      await page.keyboard.press('Control+y');
      const p2 = await waitForProject(a, (q) => widgetsOf(q, sid).length === 2, 'redo restores two');
      assert.deepEqual(rect(byId(p2, sid, w.id)), rect(w));

      // a second screen is independent (R8.1)
      const sid2 = await addScreenViaUi(a);
      assert.notEqual(sid2, sid);
      assert.equal(await page.getAttribute(VIEWPORT, 'data-screen'), sid2);
      const e = await dropFromLibrary(a, sid2, tile('ellipse'), 120, 120);
      const p3 = await projectDoc(a);
      assert.equal(widgetsOf(p3, sid).length, 2, 'first screen untouched');
      assert.equal(widgetsOf(p3, sid2).length, 1);
      assert.equal(e.type, 'ellipse');
      await page.click(`.fmc-screen-tabs [data-screen="${sid}"]`);
      await page.waitForSelector(`${VIEWPORT}[data-screen="${sid}"]`);
    }
  }),

  // R6.1 (undo/redo, snapping), R6.6: select, drag-move (one drag = one undo step), resize handles, snapping guides.
  'select, drag-move as one undo step, resize with handles, snapping guides': scenario('move', async (a, page) => {
    await openScreens(a, 'Canvas Move');
    const { sid, ids: [A, B] } = await seed(a, [
      { type: 'rect', x: 20, y: 20, w: 40, h: 30, name: 'A' },
      { type: 'rect', x: 130, y: 110, w: 50, h: 40, name: 'B', props: { fill: '#FF0000' } },
    ]);
    const v = await view(page);
    const depth0 = (await history(a)).recent.length;

    // click selects; the overlay shows the selection outline with 8 white handles
    await page.mouse.click(at(v, 40, 35).x, at(v, 40, 35).y);
    await waitSelection(page, [A], 'click selects A');
    await settle(page);
    const handleBox = { x: edge(v, 20, 20).x - 6, y: edge(v, 20, 20).y - 6, w: 40 * v.zoom + 12, h: 30 * v.zoom + 12 };
    const white = await overlayCount(page, 'white', handleBox);
    assert.ok(white >= 8 * 20, `8 resize handles are drawn (white overlay pixels: ${white})`);
    assert.equal((await history(a)).recent.length, depth0, 'selecting is not an undo step');
    // click on empty canvas deselects; click B selects B
    await page.mouse.click(at(v, 220, 20).x, at(v, 220, 20).y);
    await waitSelection(page, [], 'click on empty space deselects');
    await page.mouse.click(at(v, 150, 130).x, at(v, 150, 130).y);
    await waitSelection(page, [B]);

    // snapping off → the drag moves by exactly the pointer travel
    await page.click(toolbar('Snap to grid'));
    assert.equal(await page.getAttribute(toolbar('Snap to grid'), 'aria-pressed'), 'false');
    await drag(page, at(v, 40, 35), at(v, 40 + 31, 35 + 23), { steps: 25 });
    let p = await waitForProject(a, (q) => byId(q, sid, A).x === 51 && byId(q, sid, A).y === 43, 'A moved by (+31,+23) with snapping off');
    assert.deepEqual(rect(byId(p, sid, A)), { x: 51, y: 43, w: 40, h: 30 });
    await waitSelection(page, [A], 'dragging an unselected widget selects it');
    const h1 = await history(a);
    assert.equal(h1.recent.length, depth0 + 1, `one drag (25 pointer moves) is exactly one undo step (labels: ${h1.recent.map((r) => r.label).join(' | ')})`);
    // pixels follow: the canvas shows A at its new place and equals the reference renderer
    await settle(page);
    let d = await diffAgainstRender(a, sid, 'e2e-move.png');
    assert.equal(d.diff, 0, `canvas equals screen.render after the move (first difference: ${JSON.stringify(d.first)})`);
    assert.ok(nonBackground(d.px, 240, { x: 51, y: 43, w: 40, h: 30 }) > 0, 'A is painted at the new position');
    assert.equal(nonBackground(d.px, 240, { x: 20, y: 20, w: 30, h: 22 }), 0, 'nothing is left behind at the old position');

    // Ctrl+Z undoes the whole drag, Ctrl+Shift+Z redoes it
    await page.keyboard.press('Control+z');
    p = await waitForProject(a, (q) => byId(q, sid, A).x === 20 && byId(q, sid, A).y === 20, 'Ctrl+Z restores the position before the drag');
    await settle(page);
    d = await diffAgainstRender(a, sid, 'e2e-move.png');
    assert.equal(d.diff, 0, 'canvas repainted after undo');
    assert.ok(nonBackground(d.px, 240, { x: 20, y: 20, w: 40, h: 30 }) > 0, 'A is back at the old position on screen');
    await page.keyboard.press('Control+Shift+z');
    await waitForProject(a, (q) => byId(q, sid, A).x === 51 && byId(q, sid, A).y === 43, 'redo');

    // resize with the south-east handle (snapping still off): +20 / +11
    await page.mouse.click(at(v, 60, 50).x, at(v, 60, 50).y);
    await waitSelection(page, [A]);
    await drag(page, edge(v, 91, 73), edge(v, 111, 84), { steps: 15 });
    p = await waitForProject(a, (q) => byId(q, sid, A).w === 60 && byId(q, sid, A).h === 41, 'SE handle resized A to 60x41');
    assert.deepEqual(rect(byId(p, sid, A)), { x: 51, y: 43, w: 60, h: 41 });
    assert.equal((await history(a)).recent.length, depth0 + 2, 'one resize drag is one undo step');
    // west handle moves the left edge only
    await drag(page, edge(v, 51, 63), edge(v, 41, 70), { steps: 10 });
    p = await waitForProject(a, (q) => byId(q, sid, A).x === 41, 'W handle moved the left edge');
    assert.deepEqual(rect(byId(p, sid, A)), { x: 41, y: 43, w: 70, h: 41 }, 'the W handle changes x and w only');
    // north handle
    await drag(page, edge(v, 76, 43), edge(v, 80, 33), { steps: 10 });
    p = await waitForProject(a, (q) => byId(q, sid, A).y === 33, 'N handle moved the top edge');
    assert.deepEqual(rect(byId(p, sid, A)), { x: 41, y: 33, w: 70, h: 51 });
    // a handle cannot shrink a widget below its minimum size
    await drag(page, edge(v, 111, 84), edge(v, 20, 10), { steps: 10 });
    p = await waitForProject(a, (q) => byId(q, sid, A).w < 70, 'SE handle dragged past the origin');
    assert.ok(byId(p, sid, A).w >= 1 && byId(p, sid, A).h >= 1, `size stays positive (${byId(p, sid, A).w}x${byId(p, sid, A).h})`);
    await page.keyboard.press('Control+z');
    p = await waitForProject(a, (q) => byId(q, sid, A).w === 70 && byId(q, sid, A).h === 51, 'undo the shrink');
    await settle(page);
    d = await diffAgainstRender(a, sid, 'e2e-move.png');
    assert.equal(d.diff, 0, 'canvas equals screen.render after resizes and undo');

    // snapping on: dragging A so its left edge comes within 2 px of the left edge of B snaps to it and shows a guide
    await page.click(toolbar('Snap to grid'));
    assert.equal(await page.getAttribute(toolbar('Snap to grid'), 'aria-pressed'), 'true');
    assert.equal(await overlayCount(page, 'guide'), 0, 'no guides while idle');
    let guidesMidDrag = 0;
    // A is at (41,33) 70x51; B is at (130,110): pointer travel (+87,+2) puts the left edge at 128 → snaps to 130
    await drag(page, at(v, 60, 50), at(v, 60 + 87, 50 + 2), { steps: 20, hold: async () => { await settle(page); guidesMidDrag = await overlayCount(page, 'guide'); await a.shot('canvas-02-guides'); } });
    p = await waitForProject(a, (q) => byId(q, sid, A).x !== 41, 'A dragged towards B');
    assert.equal(byId(p, sid, A).x, 130, 'the left edge of A snapped onto the left edge of B');
    assert.equal(byId(p, sid, A).y % 2, 0, 'the free axis snapped to the 2 px grid');
    assert.ok(Math.abs(byId(p, sid, A).y - 35) <= 2, `y within grid snapping of the pointer travel (${byId(p, sid, A).y})`);
    assert.ok(guidesMidDrag > 20, `a snapping guide is drawn during the drag (magenta overlay pixels: ${guidesMidDrag})`);
    await settle(page);
    assert.equal(await overlayCount(page, 'guide'), 0, 'guides disappear when the drag ends');

    // Alt suspends snapping for one drag
    const yBefore = byId(p, sid, A).y;
    await page.keyboard.down('Alt');
    await drag(page, at(v, 150, 50), at(v, 150 - 33, 50 + 5), { steps: 10 });
    await page.keyboard.up('Alt');
    p = await waitForProject(a, (q) => byId(q, sid, A).x === 97, 'Alt-drag moved A by exactly -33');
    assert.equal(byId(p, sid, A).y, yBefore + 5, 'Alt-drag moved A by exactly +5 (no grid snap)');
    await a.shot('canvas-02-move-resize');
  }),

  // R6.1: multi-select (marquee, shift-click), keyboard shortcuts (nudge, copy/paste, duplicate, delete, select all), undo.
  'marquee and shift-click multi-select, arrow-key nudge, copy / paste / duplicate / cut / delete': scenario('select', async (a, page) => {
    await openScreens(a, 'Canvas Select');
    const { sid, ids: [A, B, C] } = await seed(a, [
      { type: 'rect', x: 20, y: 20, w: 40, h: 30, name: 'A' },
      { type: 'rect', x: 80, y: 20, w: 40, h: 30, name: 'B' },
      { type: 'rect', x: 150, y: 150, w: 40, h: 30, name: 'C' },
    ]);
    const v = await view(page);
    const depth0 = (await history(a)).recent.length;
    const click = (sx, sy, opts) => clickAt(page, v, sx, sy, opts);

    // marquee over A and B: the selection follows the rubber band while dragging
    let mid = null, marqueePixels = 0;
    await drag(page, at(v, 8, 8), at(v, 100, 60), { steps: 12, hold: async () => {
      await settle(page);
      mid = await selection(page);
      marqueePixels = await overlayCount(page, 'any', { x: at(v, 30, 55).x, y: at(v, 30, 55).y, w: 20, h: 4 });
      await a.shot('canvas-03-marquee');
    } });
    assert.deepEqual(mid, [A, B], 'marquee selects what it touches during the drag');
    assert.ok(marqueePixels > 0, 'the rubber band is drawn');
    await waitSelection(page, [A, B], 'after the marquee');
    assert.match(await page.textContent('[data-testid="widget-inspector"]'), /2 widgets selected/);
    assert.equal(await overlayCount(page, 'any', { x: at(v, 30, 55).x, y: at(v, 30, 55).y, w: 20, h: 4 }), 0, 'the rubber band is gone after release');
    // shift-click adds, shift-click on a selected widget removes it
    await click(170, 165, { modifiers: ['Shift'] });
    await waitSelection(page, [A, B, C], 'shift-click adds C');
    await click(100, 35, { modifiers: ['Shift'] });
    await waitSelection(page, [A, C], 'shift-click on B removes it');
    // shift-marquee adds to the selection
    await page.keyboard.down('Shift');
    await drag(page, at(v, 130, 8), at(v, 110, 40), { steps: 8 });
    await page.keyboard.up('Shift');
    await waitSelection(page, [A, C, B], 'shift-marquee adds B');
    // plain click on one member of a multi-selection collapses to it
    await click(40, 35);
    await waitSelection(page, [A], 'click on a member selects only it');
    assert.equal((await history(a)).recent.length, depth0, 'selection changes are never undo steps');

    // dragging one member of a multi-selection moves all of them, in one undo step
    await click(100, 35, { modifiers: ['Shift'] });
    await waitSelection(page, [A, B]);
    await page.click(toolbar('Snap to grid'));
    await drag(page, at(v, 40, 35), at(v, 40 + 10, 35 + 60), { steps: 12 });
    let p = await waitForProject(a, (q) => byId(q, sid, A).y === 80 && byId(q, sid, B).y === 80, 'A and B moved together');
    assert.deepEqual([rect(byId(p, sid, A)), rect(byId(p, sid, B))], [{ x: 30, y: 80, w: 40, h: 30 }, { x: 90, y: 80, w: 40, h: 30 }]);
    await waitSelection(page, [A, B], 'the multi-selection survives its own drag');
    assert.equal((await history(a)).recent.length, depth0 + 1);
    await page.keyboard.press('Control+z');
    await waitForProject(a, (q) => byId(q, sid, A).y === 20 && byId(q, sid, B).y === 20 && byId(q, sid, A).x === 20, 'undo moves both back');

    // arrow keys nudge by 1 px, Shift+arrow by 10 px
    await click(40, 35);
    await waitSelection(page, [A]);
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowDown');
    p = await waitForProject(a, (q) => byId(q, sid, A).x === 21 && byId(q, sid, A).y === 21, 'arrow keys nudge by one pixel');
    await page.keyboard.press('Shift+ArrowRight');
    await page.keyboard.press('Shift+ArrowUp');
    p = await waitForProject(a, (q) => byId(q, sid, A).x === 31 && byId(q, sid, A).y === 11, 'Shift+arrow nudges by ten pixels');
    // a held key (auto-repeat) is one undo step
    const depth1 = (await history(a)).recent.length;
    for (let i = 0; i < 6; i++) await page.keyboard.down('ArrowLeft');
    await page.keyboard.up('ArrowLeft');
    p = await waitForProject(a, (q) => byId(q, sid, A).x === 25, 'six repeats of ArrowLeft');
    assert.equal((await history(a)).recent.length, depth1 + 1, 'a held arrow key is one undo step');
    await page.keyboard.press('Control+z');
    await waitForProject(a, (q) => byId(q, sid, A).x === 31, 'undo restores the position before the key was held');
    await settle(page);
    assert.equal((await diffAgainstRender(a, sid, 'e2e-select.png')).diff, 0, 'canvas equals screen.render after nudges and undo');

    // copy / paste: the copy is offset, selected, and each further paste moves on
    await page.keyboard.press('Control+c');
    await page.keyboard.press('Control+v');
    p = await waitForProject(a, (q) => widgetsOf(q, sid).length === 4, 'paste adds a widget');
    const P1 = widgetsOf(p, sid)[3];
    assert.deepEqual(rect(P1), { x: 39, y: 19, w: 40, h: 30 }, 'the pasted copy is offset by 8 px');
    assert.notEqual(P1.name, 'A', 'the copy gets a unique name');
    await waitSelection(page, [P1.id], 'the pasted widget is selected');
    await page.keyboard.press('Control+v');
    p = await waitForProject(a, (q) => widgetsOf(q, sid).length === 5, 'second paste');
    const P2 = widgetsOf(p, sid)[4];
    assert.deepEqual(rect(P2), { x: 47, y: 27, w: 40, h: 30 }, 'a second paste does not land exactly on the first');
    assert.equal(p.screenOrder.length, 1, 'Ctrl+V did not touch the screen list');

    // Ctrl+D duplicates the selection (the shell also binds Ctrl+D for the navigator: it must not fire)
    await page.keyboard.press('Control+d');
    p = await waitForProject(a, (q) => widgetsOf(q, sid).length === 6, 'duplicate');
    const D = widgetsOf(p, sid)[5];
    assert.deepEqual(rect(D), { x: 55, y: 35, w: 40, h: 30 });
    await waitSelection(page, [D.id]);
    assert.equal(p.screenOrder.length, 1, 'Ctrl+D duplicated the widget, not the screen');

    // Delete removes the selection only
    await page.keyboard.press('Delete');
    p = await waitForProject(a, (q) => widgetsOf(q, sid).length === 5, 'Delete removes the selected widget');
    assert.equal(byId(p, sid, D.id), undefined);
    assert.equal(p.screenOrder.length, 1, 'Delete did not delete the screen');
    await waitSelection(page, []);
    // Ctrl+A, cut, paste
    await page.keyboard.press('Control+a');
    await waitSelection(page, [A, B, C, P1.id, P2.id], 'Ctrl+A selects every widget');
    await page.keyboard.press('Escape');
    await waitSelection(page, [], 'Escape deselects');
    await click(170, 165);
    await waitSelection(page, [C]);
    await page.keyboard.press('Control+x');
    p = await waitForProject(a, (q) => widgetsOf(q, sid).length === 4 && !byId(q, sid, C), 'cut removes C');
    await page.keyboard.press('Control+v');
    p = await waitForProject(a, (q) => widgetsOf(q, sid).length === 5, 'paste after cut');
    assert.deepEqual(rect(widgetsOf(p, sid)[4]), { x: 158, y: 158, w: 40, h: 30 });
    await settle(page);
    assert.equal((await diffAgainstRender(a, sid, 'e2e-select.png')).diff, 0, 'canvas equals screen.render after clipboard edits');

    // undo all the way back to the seeded screen, then redo everything
    const steps = (await history(a)).recent.length - depth0;
    for (let i = 0; i < steps; i++) await page.keyboard.press('Control+z');
    p = await waitForProject(a, (q) => widgetsOf(q, sid).length === 3 && byId(q, sid, A).x === 20 && byId(q, sid, A).y === 20, `undo x${steps} returns to the seeded screen`);
    assert.deepEqual(widgetsOf(p, sid).map((w) => w.id), [A, B, C]);
    for (let i = 0; i < steps; i++) await page.keyboard.press('Control+Shift+z');
    p = await waitForProject(a, (q) => widgetsOf(q, sid).length === 5, 'redo everything');
    assert.deepEqual(rect(widgetsOf(p, sid)[4]), { x: 158, y: 158, w: 40, h: 30 });
    await settle(page);
    assert.equal((await diffAgainstRender(a, sid, 'e2e-select.png')).diff, 0, 'canvas equals screen.render after undo/redo of everything');
    return { metrics: { undoRedoSteps: steps } };
  }),

  // R6.1: alignment, distribution, grouping and z-order from the toolbar and keyboard.
  'align, distribute, group / ungroup, z-order': scenario('arrange', async (a, page) => {
    await openScreens(a, 'Canvas Arrange');
    const { sid, ids: [A, B, C] } = await seed(a, [
      { type: 'rect', x: 20, y: 20, w: 40, h: 30, name: 'A', props: { fill: '#FF0000' } },
      { type: 'rect', x: 90, y: 60, w: 30, h: 50, name: 'B', props: { fill: '#00FF00' } },
      { type: 'rect', x: 170, y: 130, w: 50, h: 20, name: 'C', props: { fill: '#0000FF' } },
    ]);
    const v = await view(page);
    const click = (sx, sy, opts) => clickAt(page, v, sx, sy, opts);
    const xs = (p) => [A, B, C].map((id) => byId(p, sid, id).x), ys = (p) => [A, B, C].map((id) => byId(p, sid, id).y);
    const undo = async (what, check) => { await page.keyboard.press('Control+z'); return waitForProject(a, check, `undo ${what}`); };
    const seeded = (q) => xs(q).join() === '20,90,170' && ys(q).join() === '20,60,130';

    assert.equal(await page.isDisabled(toolbar('Align left')), true, 'align is disabled without a selection');
    await click(40, 35);
    await page.keyboard.press('Control+a');
    await waitSelection(page, [A, B, C]);
    assert.equal(await page.isDisabled(toolbar('Align left')), false);
    const depth0 = (await history(a)).recent.length;

    await page.click(toolbar('Align left'));
    let p = await waitForProject(a, (q) => xs(q).join() === '20,20,20', 'align left');
    assert.equal((await history(a)).recent.length, depth0 + 1, 'aligning three widgets is one undo step');
    await undo('align left', seeded);
    await page.click(toolbar('Align right'));
    await waitForProject(a, (q) => xs(q).join() === '180,190,170', 'align right (right edges at 220)');
    await undo('align right', seeded);
    await page.click(toolbar('Align centre (horizontal)'));
    await waitForProject(a, (q) => xs(q).join() === '100,105,95', 'align horizontal centres (x = 120)');
    await undo('align hcenter', seeded);
    await page.click(toolbar('Align top'));
    await waitForProject(a, (q) => ys(q).join() === '20,20,20', 'align top');
    await undo('align top', seeded);
    await page.click(toolbar('Align bottom'));
    await waitForProject(a, (q) => ys(q).join() === '120,100,130', 'align bottom (bottom edges at 150)');
    await undo('align bottom', seeded);
    await page.click(toolbar('Align middle (vertical)'));
    await waitForProject(a, (q) => ys(q).join() === '70,60,75', 'align vertical middles (y = 85)');
    await undo('align vcenter', seeded);

    await page.click(toolbar('Distribute horizontally'));
    await waitForProject(a, (q) => xs(q).join() === '20,100,170', 'distribute horizontally: equal 40 px gaps');
    await page.click(toolbar('Distribute vertically'));
    p = await waitForProject(a, (q) => ys(q).join() === '20,65,130', 'distribute vertically: equal 15 px gaps');
    await undo('distribute v', (q) => ys(q).join() === '20,60,130');
    await undo('distribute h', seeded);

    // a single widget aligns to the screen
    await click(40, 35);
    await waitSelection(page, [A]);
    assert.equal(await page.isDisabled(toolbar('Distribute horizontally')), true, 'distribute needs three widgets');
    await page.click(toolbar('Align right'));
    await waitForProject(a, (q) => byId(q, sid, A).x === 200, 'a single widget aligns to the right screen edge');
    await undo('align to screen', seeded);

    // group A + B with Ctrl+G
    await click(40, 35);
    await click(100, 80, { modifiers: ['Shift'] });
    await waitSelection(page, [A, B]);
    await page.keyboard.press('Control+g');
    p = await waitForProject(a, (q) => widgetsOf(q, sid).some((w) => w.type === 'group'), 'Ctrl+G groups');
    const G = widgetsOf(p, sid).find((w) => w.type === 'group');
    assert.deepEqual(rect(G), { x: 20, y: 20, w: 100, h: 90 }, 'the group covers its children');
    assert.deepEqual(G.children.map((c) => [c.id, c.x, c.y]), [[A, 0, 0], [B, 70, 40]], 'children keep their place, relative to the group');
    assert.equal(widgetsOf(p, sid).length, 2);
    await waitSelection(page, [G.id], 'the new group is selected');
    await settle(page);
    assert.equal((await diffAgainstRender(a, sid, 'e2e-arrange.png')).diff, 0, 'grouping does not change a pixel');
    // dragging a child drags the whole group
    await page.click(toolbar('Snap to grid'));
    await drag(page, at(v, 100, 80), at(v, 110, 100), { steps: 10 });
    p = await waitForProject(a, (q) => byId(q, sid, G.id).x === 30 && byId(q, sid, G.id).y === 40, 'the group moves as one');
    assert.deepEqual(byId(p, sid, G.id).children.map((c) => [c.x, c.y]), [[0, 0], [70, 40]]);
    // resizing the group scales its children
    await drag(page, edge(v, 130, 130), edge(v, 180, 175), { steps: 10 });
    p = await waitForProject(a, (q) => byId(q, sid, G.id).w === 150 && byId(q, sid, G.id).h === 135, 'the group is resized by its SE handle');
    const kids = byId(p, sid, G.id).children;
    assert.deepEqual(kids.map((c) => rect(c)), [{ x: 0, y: 0, w: 60, h: 45 }, { x: 105, y: 60, w: 45, h: 75 }], 'children scale with the group (x1.5)');
    await settle(page);
    assert.equal((await diffAgainstRender(a, sid, 'e2e-arrange.png')).diff, 0, 'canvas equals screen.render after the group resize');
    await page.keyboard.press('Control+z');
    await waitForProject(a, (q) => byId(q, sid, G.id).w === 100, 'undo the group resize in one step');
    // double-click enters the group: the child is selected and shown in the inspector
    await page.mouse.dblclick(at(v, 110, 100).x, at(v, 110, 100).y);
    await waitSelection(page, [B], 'double-click selects the child inside the group');
    assert.equal(await page.getAttribute('[data-testid="widget-inspector"]', 'data-widget'), B);
    assert.match(await page.textContent('[data-testid="widget-inspector"]'), /relative to its group/);
    // ungroup with Ctrl+Shift+G
    await click(110, 100);
    await waitSelection(page, [G.id]);
    await page.keyboard.press('Control+Shift+g');
    p = await waitForProject(a, (q) => widgetsOf(q, sid).length === 3 && !widgetsOf(q, sid).some((w) => w.type === 'group'), 'Ctrl+Shift+G ungroups');
    assert.deepEqual([rect(byId(p, sid, A)), rect(byId(p, sid, B))], [{ x: 30, y: 40, w: 40, h: 30 }, { x: 100, y: 80, w: 30, h: 50 }], 'children return with absolute coordinates');
    await waitSelection(page, [A, B], 'the former children are selected');
    // group and ungroup with the toolbar buttons
    await page.click(toolbar('Group'));
    p = await waitForProject(a, (q) => widgetsOf(q, sid).some((w) => w.type === 'group'), 'toolbar group');
    await page.click(toolbar('Ungroup'));
    p = await waitForProject(a, (q) => !widgetsOf(q, sid).some((w) => w.type === 'group'), 'toolbar ungroup');

    // z-order: overlap A (red) and B (green), then change which one is on top
    await ok(a, 'screen.updateWidget', { screenId: sid, widgetId: A, x: 100, y: 100 });
    await ok(a, 'screen.updateWidget', { screenId: sid, widgetId: B, x: 110, y: 90 });
    await settle(page);
    const order = async () => widgetsOf(await projectDoc(a), sid).map((w) => w.id);
    const topColour = async () => { await settle(page); const px = await canvasPixels(page); const i = (110 * 240 + 120) * 4; return [px[i], px[i + 1], px[i + 2]].join(); };
    await click(105, 125);
    await waitSelection(page, [A], 'A is picked where it is not covered');
    const start = await order();
    const iA = start.indexOf(A), iB = start.indexOf(B);
    assert.ok(iA >= 0 && iB >= 0);
    await page.click(toolbar('Bring to front'));
    await waitForProject(a, (q) => widgetsOf(q, sid).at(-1).id === A, 'bring to front');
    assert.equal(await topColour(), '255,0,0', 'A (red) is painted over B');
    await page.click(toolbar('Send to back'));
    await waitForProject(a, (q) => widgetsOf(q, sid)[0].id === A, 'send to back');
    assert.equal(await topColour(), '0,255,0', 'B (green) is painted over A');
    await page.keyboard.press(']');
    p = await waitForProject(a, (q) => widgetsOf(q, sid)[1].id === A, '] moves one layer forward');
    await page.keyboard.press('[');
    await waitForProject(a, (q) => widgetsOf(q, sid)[0].id === A, '[ moves one layer backward');
    await page.keyboard.press('Control+]');
    await waitForProject(a, (q) => widgetsOf(q, sid).at(-1).id === A, 'Ctrl+] brings to front');
    await page.keyboard.press('Control+[');
    await waitForProject(a, (q) => widgetsOf(q, sid)[0].id === A, 'Ctrl+[ sends to back');
    await page.keyboard.press('Control+z');
    await waitForProject(a, (q) => widgetsOf(q, sid).at(-1).id === A, 'undo a z-order change');
    assert.equal(await topColour(), '255,0,0');
    assert.equal((await diffAgainstRender(a, sid, 'e2e-arrange.png')).diff, 0, 'canvas equals screen.render after z-order changes');

    // context menu on the canvas: right-click selects and offers the same actions
    await page.mouse.click(at(v, 190, 140).x, at(v, 190, 140).y, { button: 'right' });
    await waitSelection(page, [C], 'right-click selects the widget under the pointer');
    await page.waitForSelector('.fm-menu');
    await a.shot('canvas-04-context-menu');
    await page.locator('.fm-menu .fm-menu-item', { hasText: 'Align left (to screen)' }).click();
    await waitForProject(a, (q) => byId(q, sid, C).x === 0, 'context menu → align left to screen');
    await a.shot('canvas-04-arranged');
  }),

  // R6.1 (layers): the Layers panel lists, selects, reorders (drag), hides, locks, renames and deletes.
  'layers panel: select, drag to reorder, visibility, lock, rename, delete': scenario('layers', async (a, page) => {
    await openScreens(a, 'Canvas Layers');
    const { sid, ids: [A, B, C] } = await seed(a, [
      { type: 'rect', x: 20, y: 20, w: 60, h: 60, name: 'Red', props: { fill: '#FF0000' } },
      { type: 'rect', x: 50, y: 50, w: 60, h: 60, name: 'Green', props: { fill: '#00FF00' } },
      { type: 'rect', x: 80, y: 80, w: 60, h: 60, name: 'Blue', props: { fill: '#0000FF' } },
    ]);
    const v = await view(page);
    await showLayers(page);
    const rows = () => page.locator('[data-testid="layers-panel"] [data-layer]');
    const rowIds = () => rows().evaluateAll((els) => els.map((e) => e.getAttribute('data-layer')));
    const row = (id) => page.locator(`[data-testid="layers-panel"] [data-layer="${id}"]`);
    const colourAt = async (sx, sy) => { await settle(page); const px = await canvasPixels(page); const i = (sy * 240 + sx) * 4; return [px[i], px[i + 1], px[i + 2]].join(); };
    assert.deepEqual(await rowIds(), [C, B, A], 'layers are listed top-most first');
    assert.deepEqual(await rows().locator('.fmc-ellipsis').allTextContents(), ['Blue', 'Green', 'Red']);

    // click selects (canvas and inspector follow), Ctrl+click adds
    await row(B).locator('.fmc-ellipsis').click();
    await waitSelection(page, [B], 'clicking a layer selects the widget');
    assert.equal(await row(B).getAttribute('aria-selected'), 'true');
    assert.equal(await page.getAttribute('[data-testid="widget-inspector"]', 'data-widget'), B);
    await row(A).locator('.fmc-ellipsis').click({ modifiers: ['Control'] });
    await waitSelection(page, [B, A], 'Ctrl+click adds a layer to the selection');
    // selecting on the canvas highlights the layer row
    await clickAt(page, v, 130, 130);
    await waitSelection(page, [C]);
    assert.equal(await row(C).getAttribute('aria-selected'), 'true');
    assert.equal(await row(B).getAttribute('aria-selected'), 'false');

    // drag the top layer onto the bottom one: it becomes the back-most widget
    assert.equal(await colourAt(85, 85), '0,0,255', 'blue is on top where all three overlap');
    const depth0 = (await history(a)).recent.length;
    const from = await row(C).locator('.fmc-ellipsis').boundingBox(), to = await row(A).locator('.fmc-ellipsis').boundingBox();
    await page.mouse.move(from.x + 20, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + 24, from.y + from.height / 2 + 6, { steps: 3 });
    await page.mouse.move(to.x + 20, to.y + to.height / 2, { steps: 8 });
    await page.mouse.move(to.x + 21, to.y + to.height / 2);
    await page.mouse.up();
    let p = await waitForProject(a, (q) => widgetsOf(q, sid).map((w) => w.id).join() === [C, A, B].join(), 'dragging the top layer onto the bottom layer sends it to the back');
    assert.deepEqual(await rowIds(), [B, A, C]);
    assert.equal(await colourAt(85, 85), '0,255,0', 'green is now on top in the overlap');
    assert.equal((await history(a)).recent.length, depth0 + 1, 'a layer drag is one undo step');
    await page.keyboard.press('Control+z');
    await waitForProject(a, (q) => widgetsOf(q, sid).map((w) => w.id).join() === [A, B, C].join(), 'undo the reorder');
    assert.deepEqual(await rowIds(), [C, B, A]);

    // hide: the widget is not painted and cannot be picked on the canvas
    await row(C).locator('[aria-label="Hide"]').click();
    p = await waitForProject(a, (q) => byId(q, sid, C).visible === false, 'hide Blue');
    assert.equal(await colourAt(130, 130), '0,0,0', 'a hidden widget is not painted');
    assert.equal(await colourAt(85, 85), '0,255,0');
    assert.equal(await row(C).locator('[aria-label="Show"]').count(), 1, 'the eye button now shows');
    await clickAt(page, v, 130, 130);
    await waitSelection(page, [], 'a hidden widget is not picked on the canvas');
    assert.equal((await diffAgainstRender(a, sid, 'e2e-layers.png')).diff, 0, 'screen.render agrees that the hidden widget is absent');
    await row(C).locator('[aria-label="Show"]').click();
    await waitForProject(a, (q) => byId(q, sid, C).visible !== false, 'show Blue');
    assert.equal(await colourAt(130, 130), '0,0,255');

    // lock: the widget stays painted but cannot be picked or dragged on the canvas
    await row(C).locator('[aria-label="Lock"]').click();
    await waitForProject(a, (q) => byId(q, sid, C).locked === true, 'lock Blue');
    await drag(page, at(v, 130, 130), at(v, 180, 180), { steps: 8 });
    await page.waitForTimeout(150);
    p = await projectDoc(a);
    assert.deepEqual(rect(byId(p, sid, C)), { x: 80, y: 80, w: 60, h: 60 }, 'a locked widget does not move');
    assert.ok(!(await selection(page)).includes(C), 'a locked widget is not selected by the marquee that started on it');
    // ... it can still be selected from the layer list, and then shows no resize handles
    await row(C).locator('.fmc-ellipsis').click();
    await waitSelection(page, [C]);
    await settle(page);
    assert.equal(await overlayCount(page, 'white', { x: edge(v, 80, 80).x - 6, y: edge(v, 80, 80).y - 6, w: 60 * v.zoom + 12, h: 60 * v.zoom + 12 }), 0, 'a locked widget has no resize handles');
    await page.locator(VIEWPORT).focus();
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(150);
    assert.equal(byId(await projectDoc(a), sid, C).x, 80, 'a locked widget is not nudged');
    await row(C).locator('[aria-label="Unlock"]').click();
    await waitForProject(a, (q) => !byId(q, sid, C).locked, 'unlock Blue');

    // rename with a double-click
    await row(B).locator('.fmc-ellipsis').dblclick();
    await page.waitForSelector('[data-testid="layers-panel"] input[aria-label="Layer name"]');
    await page.keyboard.press('Control+a');
    await page.keyboard.type('Lime');
    await page.keyboard.press('Enter');
    await waitForProject(a, (q) => byId(q, sid, B).name === 'Lime', 'rename a layer');
    assert.deepEqual(await rows().locator('.fmc-ellipsis').allTextContents(), ['Blue', 'Lime', 'Red']);
    assert.equal(await page.locator('[data-testid="layers-panel"] input[aria-label="Layer name"]').count(), 0, 'the rename field closes');

    // delete from the layer row
    await row(A).locator('[aria-label="Delete"]').click();
    await waitForProject(a, (q) => widgetsOf(q, sid).length === 2 && !byId(q, sid, A), 'delete a layer');
    assert.deepEqual(await rowIds(), [C, B]);
    await page.locator(VIEWPORT).focus();
    await page.keyboard.press('Control+z');
    await waitForProject(a, (q) => widgetsOf(q, sid).map((w) => w.id).join() === [A, B, C].join(), 'undo the delete restores the layer at its place');
    assert.deepEqual(await rowIds(), [C, B, A]);
    // groups are listed with their children indented
    await ok(a, 'screen.group', { screenId: sid, widgetIds: [A, B], name: 'Pair' });
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="layers-panel"] [data-layer]').length === 4);
    assert.deepEqual(await rows().locator('.fmc-ellipsis').allTextContents(), ['Blue', 'Pair', 'Lime', 'Red']);
    await a.shot('canvas-05-layers');
  }),

  // R6.6, R8.1 (pixel-accurate canvas): zoom, pan, pixel grid at high zoom, 16-row band overlay.
  'zoom and pan, pixel grid at high zoom, 16-row band overlay, pixel-exact magnification': scenario('zoom', async (a, page) => {
    await openScreens(a, 'Canvas Zoom');
    const { sid, ids: [A, T] } = await seed(a, [
      { type: 'rect', x: 100, y: 100, w: 40, h: 30, name: 'A', props: { fill: '#FF8800' } },
      { type: 'text', x: 20, y: 20, w: 120, h: 20, name: 'T', props: { text: 'Pixel 123' } },
    ]);
    const zoomValue = () => page.inputValue('.fmc-toolbar select[aria-label="Zoom"]');
    let v = await view(page);
    const fitZoom = v.zoom;
    assert.equal(await zoomValue(), String(fitZoom), 'the zoom selector shows the fitted zoom');

    // toolbar buttons step through integer zoom levels, keeping the screen centre fixed
    const centreBefore = { x: (v.host.left + v.host.width / 2 - v.left) / v.zoom, y: (v.host.top + v.host.height / 2 - v.top) / v.zoom };
    await page.click(toolbar('Zoom in'));
    v = await view(page);
    assert.equal(v.zoom, fitZoom + 1, 'zoom in');
    assert.equal(await zoomValue(), String(fitZoom + 1));
    const centreAfter = { x: (v.host.left + v.host.width / 2 - v.left) / v.zoom, y: (v.host.top + v.host.height / 2 - v.top) / v.zoom };
    assert.ok(Math.abs(centreAfter.x - centreBefore.x) <= 1 && Math.abs(centreAfter.y - centreBefore.y) <= 1, 'zooming keeps the viewport centre on the same device pixel');
    await page.click(toolbar('Zoom out'));
    await page.click(toolbar('Zoom out'));
    v = await view(page);
    assert.equal(v.zoom, Math.max(1, fitZoom - 1), 'zoom out');
    await page.selectOption('.fmc-toolbar select[aria-label="Zoom"]', '4');
    v = await view(page);
    assert.equal(v.zoom, 4, 'the selector sets the zoom');

    // what is on screen is an exact 4x magnification of the device pixels (no smoothing)
    const dpr = await page.evaluate(() => window.devicePixelRatio);
    await page.keyboard.press('Escape');
    await settle(page);
    const px = await canvasPixels(page);
    const clipDev = { x: 20, y: 20, w: 60, h: 16 };
    const clip = { x: v.left + clipDev.x * 4, y: v.top + clipDev.y * 4, width: clipDev.w * 4, height: clipDev.h * 4 };
    assert.ok(clip.x >= v.host.left && clip.y >= v.host.top && clip.x + clip.width <= v.host.left + v.host.width && clip.y + clip.height <= v.host.top + v.host.height, 'the compared region is inside the viewport');
    const shotFile = `${a.workspace}/magnified.png`;
    await page.screenshot({ path: shotFile, clip, scale: 'css' });
    const shot = decodePng(shotFile);
    assert.equal(shot.width, clip.width);
    let blurry = 0, lit = 0;
    for (let y = 0; y < shot.height; y++) for (let x = 0; x < shot.width; x++) {
      const i = (y * shot.width + x) * 4, j = ((clipDev.y + (y >> 2)) * 240 + clipDev.x + (x >> 2)) * 4;
      if (shot.rgba[i] !== px[j] || shot.rgba[i + 1] !== px[j + 1] || shot.rgba[i + 2] !== px[j + 2]) blurry++;
      if (px[j] || px[j + 1] || px[j + 2]) lit++;
    }
    assert.ok(lit > 200, `the compared region contains text pixels (${lit})`);
    assert.equal(blurry, 0, `every device pixel is shown as a uniform 4x4 block of the same colour (devicePixelRatio ${dpr}; mismatching screen pixels: ${blurry})`);

    // wheel zoom keeps the device pixel under the pointer in place
    const anchor = at(v, 120, 115);
    await page.mouse.move(anchor.x, anchor.y);
    await page.mouse.wheel(0, -120);
    await settle(page);
    v = await view(page);
    assert.equal(v.zoom, 5, 'wheel up zooms in one level');
    assert.ok(Math.abs((anchor.x - v.left) / v.zoom - 120.5) <= 0.5 && Math.abs((anchor.y - v.top) / v.zoom - 115.5) <= 0.5, 'the pixel under the pointer stays under the pointer');
    await page.mouse.wheel(0, 120);
    await settle(page);
    assert.equal((await view(page)).zoom, 4, 'wheel down zooms out');
    // keyboard: + / - / 0 (fit)
    await page.locator(VIEWPORT).focus();
    await page.keyboard.press('+');
    assert.equal((await view(page)).zoom, 5, '+ zooms in');
    await page.keyboard.press('-');
    assert.equal((await view(page)).zoom, 4, '- zooms out');

    // pan with the middle mouse button and with Space + drag: the view moves, nothing is edited or selected
    const depth0 = (await history(a)).recent.length;
    v = await view(page);
    const mid = { x: v.host.left + v.host.width / 2, y: v.host.top + v.host.height / 2 };
    await page.mouse.move(mid.x, mid.y);
    await page.mouse.down({ button: 'middle' });
    await page.mouse.move(mid.x - 70, mid.y + 40, { steps: 8 });
    await page.mouse.up({ button: 'middle' });
    await settle(page);
    let v2 = await view(page);
    assert.deepEqual({ dx: Math.round(v2.left - v.left), dy: Math.round(v2.top - v.top) }, { dx: -70, dy: 40 }, 'middle-button drag pans by the pointer travel');
    await page.keyboard.down('Space');
    await drag(page, mid, { x: mid.x + 55, y: mid.y - 25 }, { steps: 8 });
    await page.keyboard.up('Space');
    await settle(page);
    const v3 = await view(page);
    assert.deepEqual({ dx: Math.round(v3.left - v2.left), dy: Math.round(v3.top - v2.top) }, { dx: 55, dy: -25 }, 'Space + drag pans');
    assert.equal((await history(a)).recent.length, depth0, 'panning and zooming are not undo steps');
    assert.deepEqual(await selection(page), [], 'panning selects nothing');
    assert.deepEqual(rect(byId(await projectDoc(a), sid, A)), { x: 100, y: 100, w: 40, h: 30 }, 'panning moves no widget');

    // pointer mapping stays exact after zoom + pan: click picks A, a drag moves it by the device-pixel travel
    v = await view(page);
    await clickAt(page, v, 120, 115);
    await waitSelection(page, [A], 'click hits the widget at the panned / zoomed position');
    await page.click(toolbar('Snap to grid'));
    await drag(page, at(v, 120, 115), at(v, 120 - 17, 115 + 9), { steps: 12 });
    let p = await waitForProject(a, (q) => byId(q, sid, A).x === 83 && byId(q, sid, A).y === 109, 'drag at 4x moves by exactly (-17,+9) device pixels');
    await page.click(toolbar('Snap to grid'));
    await page.keyboard.press('Control+z');
    await waitForProject(a, (q) => byId(q, sid, A).x === 100, 'undo');
    await page.keyboard.press('Escape');

    // pixel grid: off below 6x, drawn at 6x and 8x, and it can be switched off
    const inside = (vv) => ({ x: Math.max(vv.host.left, vv.left) + 8, y: Math.max(vv.host.top, vv.top) + 8, w: 200, h: 200 });
    await settle(page);
    assert.equal(await overlayCount(page, 'grid', inside(await view(page))), 0, 'no pixel grid at 4x');
    await page.selectOption('.fmc-toolbar select[aria-label="Zoom"]', '6');
    await settle(page);
    v = await view(page);
    const grid6 = await overlayCount(page, 'grid', inside(v));
    // a 200x200 css-px window at 6x holds about 33 vertical and 33 horizontal lines of 200 px each
    assert.ok(grid6 > 9000 && grid6 < 16000, `pixel grid lines are drawn at 6x (grid pixels in a 200x200 window: ${grid6})`);
    await a.shot('canvas-06-pixel-grid');
    assert.equal(await page.getAttribute(toolbar('Pixel grid'), 'aria-pressed'), 'true');
    await page.click(toolbar('Pixel grid'));
    await settle(page);
    assert.equal(await overlayCount(page, 'grid', inside(v)), 0, 'the pixel grid can be switched off');
    await page.click(toolbar('Pixel grid'));
    await page.selectOption('.fmc-toolbar select[aria-label="Zoom"]', '8');
    await settle(page);
    v = await view(page);
    const grid8 = await overlayCount(page, 'grid', inside(v));
    assert.ok(grid8 > 6500 && grid8 < grid6, `at 8x the grid is coarser (${grid8} < ${grid6})`);

    // band overlay: dashed lines every 16 device rows (the panel is rendered in 16-row bands), numbered at the right
    await page.locator(VIEWPORT).focus();
    await page.keyboard.press('0');
    await settle(page);
    v = await view(page);
    assert.equal(v.zoom, fitZoom, '0 fits the screen to the panel again');
    const bandRowsOn = async () => page.evaluate(([sel, left, top, zoom]) => {
      const c = document.querySelector(`${sel} canvas.fmc-overlay`);
      const host = document.querySelector(sel).getBoundingClientRect();
      const dpr = c.width / host.width;
      const x0 = Math.round((left - host.left + 4) * dpr), w = Math.round((240 * zoom - 8) * dpr);
      const y0 = Math.round((top - host.top + 2) * dpr), h = Math.round((240 * zoom - 4) * dpr);
      const d = c.getContext('2d').getImageData(x0, y0, w, h).data;
      const rows = [];
      for (let y = 0; y < h; y++) { let n = 0; for (let x = 0; x < w; x++) if (d[(y * w + x) * 4 + 3] > 0) n++; if (n > w * 0.3) rows.push(Math.round(((y0 + y) / dpr - (top - host.top)) / zoom * 100) / 100); }
      return rows;
    }, [VIEWPORT, v.left, v.top, v.zoom]);
    assert.deepEqual(await bandRowsOn(), [], 'no band lines by default');
    assert.equal(await page.getAttribute(toolbar('Band overlay'), 'aria-pressed'), 'false');
    await page.click(toolbar('Band overlay'));
    await settle(page);
    const lines = await bandRowsOn();
    assert.deepEqual(lines.map((y) => Math.round(y)), [16, 32, 48, 64, 80, 96, 112, 128, 144, 160, 176, 192, 208, 224], `band boundaries every 16 rows (got ${lines.join(', ')})`);
    const labels = await overlayCount(page, 'any', { x: v.left + 240 * v.zoom + 3, y: v.top, w: 14, h: 240 * v.zoom });
    assert.ok(labels > 100, `bands are numbered at the right edge (label pixels: ${labels})`);
    await a.shot('canvas-06-bands');
    await page.click(toolbar('Band overlay'));
    await settle(page);
    assert.deepEqual(await bandRowsOn(), [], 'the band overlay toggles off');
    return { metrics: { fitZoom, devicePixelRatio: dpr, magnifiedMismatchPixels: blurry } };
  }),
};

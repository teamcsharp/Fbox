// Screen editor (package canvas) in the running app: real pointer + keyboard input against the Screens workspace.
// Requirements exercised: R6.1, R6.2, R6.6, R8.1, R8.3, R8.4, R8.5, R8.10, R17.1, OP-10 (see the individual tests;
// each test says which half of a requirement it covers when it covers only part of it).
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus, totalmem } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync, inflateSync } from 'node:zlib';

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
/**
 * Count overlay-canvas pixels (device pixels of the overlay) matching a colour predicate, optionally inside a client rect.
 * `kind` is 'any' | 'guide' | 'grid' | 'white', or { rgb: [r, g, b], tol } for one exact colour (opaque pixels only).
 */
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
      else if (typeof kind === 'object') { const t = kind.tol ?? 8; if (al > 200 && Math.abs(r - kind.rgb[0]) <= t && Math.abs(g - kind.rgb[1]) <= t && Math.abs(b - kind.rgb[2]) <= t) n++; }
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
/**
 * Arm a probe that times one keyboard edit to the canvas: on the next `key` keydown it records whether the device
 * canvas already shows the change when the event has been handled (`sync`), how many animation frames passed
 * before the change was on the canvas (`frames`, 0 = inside the event) and the time since the event (`ms`).
 * The change is watched at one device pixel (sx, sy) or, with opts.region, as any change inside a rectangle.
 */
async function armPixelProbe(page, key, sx, sy, opts = {}) {
  await page.evaluate(([sel, key, sx, sy, region]) => {
    const c = document.querySelector(`${sel} canvas.fmc-pixels`);
    const ctx = c.getContext('2d');
    const r = region ?? { x: sx, y: sy, w: 1, h: 1 };
    const read = () => { const d = ctx.getImageData(r.x, r.y, r.w, r.h).data; let h = 0; for (let i = 0; i < d.length; i++) h = (h * 31 + d[i]) | 0; return region ? String(h) : `${d[0]},${d[1]},${d[2]}`; };
    const before = read();
    window.__probe = { before, done: false };
    let t0 = 0;
    const onCapture = (e) => { if (e.key === key) t0 = e.timeStamp; };
    const onBubble = (e) => {
      if (e.key !== key) return;
      window.removeEventListener('keydown', onCapture, true);
      window.removeEventListener('keydown', onBubble, false);
      const now = read();
      if (now !== before) { window.__probe = { before, after: now, sync: true, frames: 0, ms: performance.now() - t0, done: true }; return; }
      let frames = 0;
      const tick = () => {
        frames++;
        const cur = read();
        if (cur !== before) window.__probe = { before, after: cur, sync: false, frames, ms: performance.now() - t0, done: true };
        else if (frames < 120) requestAnimationFrame(tick);
        else window.__probe = { before, after: cur, sync: false, frames, ms: performance.now() - t0, done: true, timeout: true };
      };
      requestAnimationFrame(tick);
    };
    window.addEventListener('keydown', onCapture, true);
    window.addEventListener('keydown', onBubble, false);
  }, [VIEWPORT, key, sx, sy, opts.region ?? null]);
}
/** The device canvas and the simulated time it shows, read together (between two animation frames). */
async function simFrame(page) {
  const r = await page.evaluate((sel) => {
    const host = document.querySelector(sel);
    const c = host.querySelector('canvas.fmc-pixels');
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let s = '';
    for (let i = 0; i < d.length; i += 8192) s += String.fromCharCode(...d.subarray(i, i + 8192));
    return { ms: Number(host.getAttribute('data-sim-ms')), b64: btoa(s) };
  }, VIEWPORT);
  return { ms: r.ms, px: new Uint8Array(Buffer.from(r.b64, 'base64')) };
}
async function readPixelProbe(page) {
  await page.waitForFunction(() => window.__probe?.done === true, null, { timeout: 5000 });
  return page.evaluate(() => window.__probe);
}
/** #rrggbb / #rgb / rgb(...) → [r, g, b]. */
function parseColour(s) {
  const t = String(s).trim();
  let m = /^#([0-9a-f]{6})$/i.exec(t);
  if (m) return [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16));
  m = /^#([0-9a-f]{3})$/i.exec(t);
  if (m) return [0, 1, 2].map((i) => parseInt(m[1][i] + m[1][i], 16));
  m = /rgba?\((\d+)[ ,]+(\d+)[ ,]+(\d+)/i.exec(t);
  if (m) return [Number(m[1]), Number(m[2]), Number(m[3])];
  throw new Error(`cannot parse colour "${s}"`);
}
/** Minimal PNG encoder (8-bit RGBA, filter 0) for test inputs. */
function encodePng(width, height, rgba) {
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type, 'latin1'), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 6;
  const raw = Buffer.alloc(height * (width * 4 + 1));
  for (let y = 0; y < height; y++) Buffer.from(rgba.buffer, rgba.byteOffset + y * width * 4, width * 4).copy(raw, y * (width * 4 + 1) + 1);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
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

      // R8.1: menus and dialogs are screens of their own kind, chosen in the screen inspector and edited independently
      const kindSel = '[data-testid="screen-inspector"] select[aria-label="Screen kind"]';
      await page.click(`.fmc-screen-tabs [data-screen="${sid2}"]`);
      await page.waitForSelector(`[data-testid="screen-inspector"][data-screen="${sid2}"]`);
      assert.deepEqual(await page.locator(`${kindSel} option`).evaluateAll((els) => els.map((o) => o.value)), ['screen', 'menu', 'dialog', 'mode', 'overlay'], 'the kind selector offers every screen kind');
      await page.selectOption(kindSel, 'menu');
      await waitForProject(a, (q) => q.screens[sid2].kind === 'menu', 'second screen becomes a menu');
      const sid3 = await addScreenViaUi(a);
      await page.waitForSelector(`[data-testid="screen-inspector"][data-screen="${sid3}"]`);
      await page.selectOption(kindSel, 'dialog');
      await waitForProject(a, (q) => q.screens[sid3].kind === 'dialog', 'third screen becomes a dialog');
      const dl = await dropFromLibrary(a, sid3, tile('text'), 120, 60);
      const p4 = await projectDoc(a);
      assert.deepEqual([sid, sid2, sid3].map((id) => [p4.screens[id].kind, widgetsOf(p4, id).length]), [['screen', 2], ['menu', 1], ['dialog', 1]], 'screen, menu and dialog each keep their own kind and widgets');
      assert.equal(widgetsOf(p4, sid3)[0].id, dl.id);
      const listed = await ok(a, 'screen.list', {});
      assert.deepEqual(listed.screens.map((s) => s.kind), ['screen', 'menu', 'dialog'], 'screen.list reports the kinds');
      await settle(page);
      assert.equal((await diffAgainstRender(a, sid3, 'e2e-dialog.png')).diff, 0, 'the dialog screen is painted like any screen');
      await page.locator(VIEWPORT).focus();
      await page.keyboard.press('Control+z');
      await waitForProject(a, (q) => widgetsOf(q, sid3).length === 0, 'undo the drop on the dialog');
      await page.keyboard.press('Control+z');
      await waitForProject(a, (q) => q.screens[sid3].kind === 'screen', 'undo the kind change');
      assert.equal((await projectDoc(a)).screens[sid2].kind, 'menu', 'undo on the dialog does not touch the menu');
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
      // the text sits near the vertical centre: at 4x only ~130 device rows around the centre fit the panel
      { type: 'text', x: 20, y: 140, w: 120, h: 20, name: 'T', props: { text: 'Pixel 123' } },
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
    const clipDev = { x: 20, y: 140, w: 60, h: 16 };
    // centre the compared region in the panel first (middle-button pan), so the check does not depend on the window size
    const centreOf = (vv) => ({ x: vv.host.left + vv.host.width / 2, y: vv.host.top + vv.host.height / 2 });
    const regionMid = at(v, clipDev.x + clipDev.w / 2, clipDev.y + clipDev.h / 2);
    const panBy = { x: Math.round(centreOf(v).x - regionMid.x), y: Math.round(centreOf(v).y - regionMid.y) };
    const panDrag = async (d) => {
      const c = centreOf(await view(page));
      await page.mouse.move(c.x, c.y);
      await page.mouse.down({ button: 'middle' });
      await page.mouse.move(c.x + d.x, c.y + d.y, { steps: 6 });
      await page.mouse.up({ button: 'middle' });
      await settle(page);
    };
    await panDrag(panBy);
    v = await view(page);
    const clip = { x: v.left + clipDev.x * 4, y: v.top + clipDev.y * 4, width: clipDev.w * 4, height: clipDev.h * 4 };
    assert.ok(clip.x >= v.host.left && clip.y >= v.host.top && clip.x + clip.width <= v.host.left + v.host.width && clip.y + clip.height <= v.host.top + v.host.height,
      `the compared region is inside the viewport after centring it (clip ${JSON.stringify(clip)}, panel ${JSON.stringify(v.host)})`);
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
    // pan back so the screen centre is in the middle of the panel again
    await panDrag({ x: -panBy.x, y: -panBy.y });
    v = await view(page);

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

  // R8.3, R6.6: every widget type in the library is dropped with the real mouse and painted, pixel-identical to screen.render (1x).
  'every widget type: dropped from the library, painted non-empty, identical to screen.render at 1x': scenario('types', async (a, page) => {
    await openScreens(a, 'Canvas Types');
    const sid = await addScreenViaUi(a);
    await showLibrary(page);
    const types = await page.locator('[data-testid="widget-library"] [data-widget-type]').evaluateAll((els) => els.map((e) => e.getAttribute('data-widget-type')));
    // R8.3: text, fonts, shapes, images, icons, knobs, faders, meters, waveform/oscilloscope, envelope, tracker, piano roll, sequencer, custom
    for (const t of ['text', 'rect', 'line', 'ellipse', 'image', 'icon', 'knob', 'fader', 'meter', 'waveform', 'scope', 'envelope', 'tracker', 'pianoroll', 'sequencer', 'list', 'custom']) {
      assert.ok(types.includes(t), `the library offers "${t}" (offered: ${types.join(', ')})`);
    }
    const painted = {};
    for (const type of types) {
      const w = await dropFromLibrary(a, sid, tile(type), 120, 120);
      assert.equal(w.type, type);
      await waitSelection(page, [w.id], `the dropped ${type} is selected`);
      await settle(page);
      const d = await diffAgainstRender(a, sid, `e2e-type-${type}.png`);
      assert.equal(d.diff, 0, `${type}: canvas equals screen.render at 1x (first difference: ${JSON.stringify(d.first)})`);
      const n = nonBackground(d.px, 240, rect(w));
      painted[type] = n;
      if (type === 'group') assert.equal(n, 0, 'an empty group is a container and draws nothing of its own');
      else assert.ok(n > 0, `${type} paints pixels inside its box (${n})`);
      assert.equal(nonBackground(d.px, 240, { x: 0, y: 0, w: 240, h: 240 }), n, `${type} draws nothing outside its box`);
      if (type === 'pianoroll' || type === 'knob' || type === 'custom') await a.shot(`canvas-07-type-${type}`);
      // Delete with the keyboard: the screen is empty again
      await page.keyboard.press('Delete');
      await waitForProject(a, (q) => widgetsOf(q, sid).length === 0, `${type} deleted`);
    }
    // everything at once (non-overlapping grid of drops), still pixel-identical
    const placed = [];
    const cells = types.filter((t) => t !== 'group');
    for (let i = 0; i < cells.length; i++) placed.push(await ok(a, 'screen.addWidget', { screenId: sid, type: cells[i], x: (i % 4) * 60, y: Math.floor(i / 4) * 48, w: 56, h: 44 }));
    await settle(page);
    const all = await diffAgainstRender(a, sid, 'e2e-types-all.png');
    assert.equal(all.diff, 0, `all ${cells.length} types together: canvas equals screen.render (first difference: ${JSON.stringify(all.first)})`);
    await a.shot('canvas-07-all-types');
    return { metrics: { widgetTypes: types.length, paintedPixelsByType: painted } };
  }),

  // R6.1 (property inspector), R17.1 (editor feedback): inspector edits are on the canvas by the next animation frame; undo/redo.
  'inspector property editing: next-frame pixel feedback, scrub is one undo step, undo / redo': scenario('inspector', async (a, page) => {
    await openScreens(a, 'Canvas Inspector');
    const { sid, ids: [A, T] } = await seed(a, [
      { type: 'rect', x: 40, y: 40, w: 60, h: 40, name: 'A', props: { fill: '#FF0000' } },
      { type: 'text', x: 20, y: 150, w: 160, h: 20, name: 'T', props: { text: 'Hello' } },
    ]);
    const v = await view(page);
    await clickAt(page, v, 70, 60);
    await waitSelection(page, [A]);
    const insp = '[data-testid="widget-inspector"]';
    await page.waitForSelector(`${insp}[data-widget="${A}"]`);
    const latencies = [];
    const depth0 = (await history(a)).recent.length;

    // fill colour: type a hex value + Enter → pixels change before the next frame is drawn
    const fillHex = page.locator(`${insp} [data-prop="fill"] input[aria-label="Fill hex"]`);
    await fillHex.click();
    await page.keyboard.press('Control+a');
    await page.keyboard.type('#00FF00');
    await armPixelProbe(page, 'Enter', 70, 60);
    await page.keyboard.press('Enter');
    let probe = await readPixelProbe(page);
    assert.equal(probe.after, '0,255,0', `the rectangle turns green on the canvas (${JSON.stringify(probe)})`);
    assert.ok(probe.frames <= 1, `the new colour is on the canvas by the next animation frame after the key press (frames waited: ${probe.frames}, painted inside the event: ${probe.sync})`);
    latencies.push(probe.ms);
    let p = await waitForProject(a, (q) => byId(q, sid, A).props.fill === '#00FF00', 'fill committed');
    assert.equal((await history(a)).recent.length, depth0 + 1, 'one edit, one undo step');

    // X: type a number + Enter
    const xInput = page.locator(`${insp} input[aria-label="X"]`);
    await xInput.click();
    await page.keyboard.press('Control+a');
    await page.keyboard.type('120');
    await armPixelProbe(page, 'Enter', 150, 60);
    await page.keyboard.press('Enter');
    probe = await readPixelProbe(page);
    assert.equal(probe.after, '0,255,0', 'the rectangle is painted at its new x');
    assert.ok(probe.frames <= 1, `x edit: next-frame feedback (frames: ${probe.frames})`);
    latencies.push(probe.ms);
    await waitForProject(a, (q) => byId(q, sid, A).x === 120, 'x committed');
    // Arrow Up steps the focused field by one
    await page.keyboard.press('ArrowUp'); // still in X → 121
    await waitForProject(a, (q) => byId(q, sid, A).x === 121, 'ArrowUp in the X field steps by 1');
    // H via ArrowUp: the bottom row 80 becomes painted
    const hInput = page.locator(`${insp} input[aria-label="H"]`);
    await hInput.click();
    await armPixelProbe(page, 'ArrowUp', 130, 80);
    await page.keyboard.press('ArrowUp');
    probe = await readPixelProbe(page);
    assert.equal(probe.after, '0,255,0', 'the rectangle grows by one row');
    assert.ok(probe.frames <= 1, `h step: next-frame feedback (frames: ${probe.frames})`);
    latencies.push(probe.ms);
    await waitForProject(a, (q) => byId(q, sid, A).h === 41, 'h stepped');
    await settle(page);
    assert.equal((await diffAgainstRender(a, sid, 'e2e-inspector.png')).diff, 0, 'canvas equals screen.render after inspector edits');

    // scrub W with the mouse (drag across the field): many intermediate values, one undo step
    const depthScrub = (await history(a)).recent.length;
    await page.keyboard.press('Escape');
    const wBox = await page.locator(`${insp} input[aria-label="W"]`).boundingBox();
    await drag(page, { x: wBox.x + 10, y: wBox.y + wBox.height / 2 }, { x: wBox.x + 10 + 40, y: wBox.y + wBox.height / 2 }, { steps: 20 });
    p = await waitForProject(a, (q) => byId(q, sid, A).w === 70, 'scrubbing W by 40 px (4 px per step) adds 10');
    assert.equal((await history(a)).recent.length, depthScrub + 1, 'a scrub gesture is one undo step');
    await settle(page);
    assert.equal((await diffAgainstRender(a, sid, 'e2e-inspector.png')).diff, 0, 'canvas equals screen.render after the scrub');

    // text content of the text widget (multi-line field, Ctrl+Enter commits)
    await clickAt(page, v, 30, 155);
    await waitSelection(page, [T]);
    await page.waitForSelector(`${insp}[data-widget="${T}"]`);
    const before = nonBackground(await canvasPixels(page), 240, { x: 20, y: 150, w: 160, h: 20 });
    await page.locator(`${insp} [data-prop="text"] textarea`).click();
    await page.keyboard.press('Control+a');
    await page.keyboard.type('Hello FM-1 world');
    await armPixelProbe(page, 'Enter', 0, 0, { region: { x: 20, y: 150, w: 160, h: 20 } });
    await page.keyboard.press('Control+Enter');
    probe = await readPixelProbe(page);
    assert.ok(probe.frames <= 1, `text edit: next-frame feedback (frames: ${probe.frames})`);
    latencies.push(probe.ms);
    await waitForProject(a, (q) => byId(q, sid, T).props.text === 'Hello FM-1 world', 'text committed');
    const after = nonBackground(await canvasPixels(page), 240, { x: 20, y: 150, w: 160, h: 20 });
    assert.ok(after > before, `the longer text paints more pixels (${before} → ${after})`);
    // an enum (font) and a bool (wrap) from the generated fields
    const fontSel = page.locator(`${insp} [data-prop="font"] select`);
    const fonts = await fontSel.locator('option').evaluateAll((els) => els.map((e) => e.value));
    assert.ok(fonts.length >= 2, `several fonts are offered (${fonts.join(', ')})`);
    const curFont = await fontSel.inputValue();
    const newFont = fonts.find((f) => f !== curFont);
    await fontSel.selectOption(newFont);
    await waitForProject(a, (q) => byId(q, sid, T).props.font === newFont, `font changed ${curFont} → ${newFont}`);
    await settle(page);
    assert.equal((await diffAgainstRender(a, sid, 'e2e-inspector.png')).diff, 0, 'canvas equals screen.render after the font change');
    await a.shot('canvas-08-inspector');

    // undo everything with the keyboard (focus back on the canvas), then redo
    await page.locator(VIEWPORT).focus();
    const steps = (await history(a)).recent.length - depth0;
    for (let i = 0; i < steps; i++) await page.keyboard.press('Control+z');
    p = await waitForProject(a, (q) => byId(q, sid, A).props.fill === '#FF0000' && byId(q, sid, A).x === 40 && byId(q, sid, A).w === 60 && byId(q, sid, T).props.text === 'Hello', `undo x${steps}`);
    await settle(page);
    assert.equal((await diffAgainstRender(a, sid, 'e2e-inspector.png')).diff, 0, 'canvas equals screen.render after undoing every inspector edit');
    for (let i = 0; i < steps; i++) await page.keyboard.press('Control+Shift+z');
    await waitForProject(a, (q) => byId(q, sid, A).props.fill === '#00FF00' && byId(q, sid, A).w === 70 && byId(q, sid, T).props.text === 'Hello FM-1 world', 'redo all');
    const sorted = [...latencies].sort((x, y) => x - y);
    return { metrics: { editToPixelsMs: latencies.map(round1), editToPixelsP50Ms: round1(pct(sorted, 50)), editToPixelsMaxMs: round1(sorted.at(-1)), undoSteps: steps } };
  }),

  // R8.4: the binding editor binds widget properties to data sources; "Simulate values" animates them on the canvas,
  // and every simulated frame is reproduced pixel-for-pixel by screen.render({ simulateAtMs }).
  'binding editor: bind, map, format, unbind; simulated values match screen.render(simulateAtMs)': scenario('binding', async (a, page) => {
    await openScreens(a, 'Canvas Binding');
    const { sid, ids: [K, F, T] } = await seed(a, [
      { type: 'knob', x: 20, y: 20, w: 48, h: 56, name: 'Cutoff', props: { value: 0.25 } },
      { type: 'fader', x: 100, y: 20, w: 16, h: 80, name: 'Level', props: { value: 0.5 } },
      { type: 'text', x: 20, y: 120, w: 140, h: 12, name: 'Readout', props: { text: '---' } },
    ]);
    const v = await view(page);
    const insp = '[data-testid="widget-inspector"]';
    const depth0 = (await history(a)).recent.length;

    // knob value → MIDI CC 74, through the binding editor
    await clickAt(page, v, 44, 40);
    await waitSelection(page, [K]);
    const kv = `${insp}[data-widget="${K}"] [data-prop="value"]`;
    await page.waitForSelector(kv);
    await page.locator(`${kv} button`, { hasText: 'Bind' }).click();
    let p = await waitForProject(a, (q) => !!byId(q, sid, K).bindings?.value, 'Bind creates a binding');
    await page.locator(`${kv} select[aria-label="Binding source"]`).selectOption('midi');
    await waitForProject(a, (q) => byId(q, sid, K).bindings.value.source === 'midi', 'source → MIDI');
    await page.locator(`${kv} select[aria-label="Binding reference"]`).selectOption('cc:74');
    p = await waitForProject(a, (q) => byId(q, sid, K).bindings.value.ref === 'cc:74', 'ref → CC 74');
    assert.match(await page.textContent(kv), /bound/, 'the bound property shows "bound" instead of its static control');
    // switching "Map range" on starts from the CC's natural range 0..127 (not 0..1, which would saturate at CC >= 1)
    const renderCc = async (cc) => (await ok(a, 'screen.render', { screenId: sid, values: { midi: { 'cc:74': cc } }, fileName: `e2e-bind-${cc}.png` })).sha256;
    const unmapped = [await renderCc(1), await renderCc(64), await renderCc(127)];
    await page.locator(`${kv} label`, { hasText: 'Map range' }).locator('input').check();
    p = await waitForProject(a, (q) => !!byId(q, sid, K).bindings.value.map, 'Map range adds a map');
    assert.deepEqual(byId(p, sid, K).bindings.value, { source: 'midi', ref: 'cc:74', map: { inMin: 0, inMax: 127, outMin: 0, outMax: 1 } }, 'the map starts from the natural CC range onto the knob range');
    assert.deepEqual([await renderCc(1), await renderCc(64), await renderCc(127)], unmapped, 'switching the map on does not change what any CC value shows');
    // edit the map: value max 0.5 → CC 127 shows the knob half way
    const valMax = page.locator(`${kv} input[aria-label="Value max"]`);
    await valMax.click();
    await page.keyboard.press('Control+a');
    await page.keyboard.type('0.5');
    await page.keyboard.press('Enter');
    p = await waitForProject(a, (q) => byId(q, sid, K).bindings.value.map?.outMax === 0.5, 'value max 0.5');
    assert.deepEqual(byId(p, sid, K).bindings.value, { source: 'midi', ref: 'cc:74', map: { inMin: 0, inMax: 127, outMin: 0, outMax: 0.5 } });
    // the binding is real: the deterministic renderer follows the CC value through the map
    const [r1, r64, r127] = [await renderCc(1), await renderCc(64), await renderCc(127)];
    assert.ok(r1 !== r64 && r64 !== r127, 'CC 74 = 1, 64 and 127 render three different knobs (no saturation)');
    assert.notEqual(r127, unmapped[2], 'with value max 0.5, CC 127 no longer shows the knob fully turned');

    // text → constant 440 with a printf format
    await clickAt(page, v, 30, 125);
    await waitSelection(page, [T]);
    const tv = `${insp}[data-widget="${T}"] [data-prop="text"]`;
    await page.waitForSelector(tv);
    const beforeText = nonBackground(await canvasPixels(page), 240, { x: 20, y: 120, w: 140, h: 12 });
    await page.locator(`${tv} button`, { hasText: 'Bind' }).click();
    await waitForProject(a, (q) => !!byId(q, sid, T).bindings?.text, 'bind text');
    await page.locator(`${tv} select[aria-label="Binding source"]`).selectOption('const');
    await waitForProject(a, (q) => byId(q, sid, T).bindings.text.source === 'const', 'source → constant');
    const ref = page.locator(`${tv} input[aria-label="Binding reference"]`);
    await ref.click();
    await page.keyboard.press('Control+a');
    await page.keyboard.type('440');
    await page.keyboard.press('Enter');
    await waitForProject(a, (q) => byId(q, sid, T).bindings.text.ref === '440', 'constant 440');
    const fmt = page.locator(`${tv} input[aria-label="Number format"]`);
    await fmt.click();
    await page.keyboard.type('%d Hz');
    await page.keyboard.press('Enter');
    p = await waitForProject(a, (q) => byId(q, sid, T).bindings.text.format === '%d Hz', 'format "%d Hz"');
    await settle(page);
    let d = await diffAgainstRender(a, sid, 'e2e-bind.png');
    assert.equal(d.diff, 0, `canvas equals screen.render with the bindings (first difference: ${JSON.stringify(d.first)})`);
    const afterText = nonBackground(d.px, 240, { x: 20, y: 120, w: 140, h: 12 });
    assert.notEqual(afterText, beforeText, `the read-out now shows the formatted number (${beforeText} → ${afterText} lit pixels)`);
    const desc = await ok(a, 'screen.get', { screenId: sid });
    assert.match(JSON.stringify(desc), /cc:74/, 'screen.get reports the MIDI binding');
    await a.shot('canvas-09-bindings');

    // Simulate values: the bound knob animates; each frame equals screen.render at the frame's simulated time
    const sim = page.locator('.fmc-toolbar button', { hasText: 'Simulate values' });
    await sim.click();
    assert.equal(await sim.getAttribute('aria-pressed'), 'true');
    await page.waitForFunction((sel) => document.querySelector(sel)?.hasAttribute('data-sim-ms'), VIEWPORT);
    const knobHashes = new Set();
    let faderStatic = true;
    const faderRef = nonBackground(d.px, 240, { x: 100, y: 20, w: 16, h: 80 });
    for (let i = 0; i < 5; i++) {
      await page.waitForTimeout(170);
      const f = await simFrame(page);
      const r = await ok(a, 'screen.render', { screenId: sid, simulateAtMs: f.ms, fileName: 'e2e-sim.png' });
      const png = decodePng(r.absolutePath);
      let diff = 0;
      for (let j = 0; j < f.px.length; j += 4) if (f.px[j] !== png.rgba[j] || f.px[j + 1] !== png.rgba[j + 1] || f.px[j + 2] !== png.rgba[j + 2]) diff++;
      assert.equal(diff, 0, `simulated frame at t=${f.ms} ms equals screen.render({ simulateAtMs: ${f.ms} })`);
      let h = 0;
      for (let y = 20; y < 76; y++) for (let x = 20; x < 68; x++) { const j = (y * 240 + x) * 4; h = (h * 31 + f.px[j] * 7 + f.px[j + 1] * 3 + f.px[j + 2]) | 0; }
      knobHashes.add(h);
      if (nonBackground(f.px, 240, { x: 100, y: 20, w: 16, h: 80 }) !== faderRef) faderStatic = false;
    }
    assert.ok(knobHashes.size >= 3, `the bound knob animates while simulating (${knobHashes.size} distinct looks in 5 samples)`);
    assert.ok(faderStatic, 'the unbound fader does not move while simulating');
    await a.shot('canvas-09-simulating');
    await sim.click();
    await page.waitForFunction((sel) => !document.querySelector(sel)?.hasAttribute('data-sim-ms'), VIEWPORT);
    await settle(page);
    d = await diffAgainstRender(a, sid, 'e2e-bind.png');
    assert.equal(d.diff, 0, 'after simulation the canvas shows the static values again');

    // unbind, then undo everything back to the unbound screen
    await clickAt(page, v, 44, 40);
    await waitSelection(page, [K]);
    await page.locator(`${kv} [aria-label="Remove binding"]`).click();
    await waitForProject(a, (q) => !byId(q, sid, K).bindings?.value, 'Remove binding');
    await page.locator(VIEWPORT).focus();
    const steps = (await history(a)).recent.length - depth0;
    for (let i = 0; i < steps; i++) await page.keyboard.press('Control+z');
    p = await waitForProject(a, (q) => !byId(q, sid, K).bindings?.value && !byId(q, sid, T).bindings?.text, `undo x${steps}`);
    await settle(page);
    assert.equal((await diffAgainstRender(a, sid, 'e2e-bind.png')).diff, 0, 'canvas equals screen.render after undoing the bindings');
    assert.equal(byId(p, sid, F).bindings?.value, undefined);
    return { metrics: { bindingEditSteps: steps, simulatedFramesCompared: 5, distinctKnobFrames: knobHashes.size } };
  }),

  // R6.1 (reusable components), R8.1: save a selection as a component, place instances by dragging from the library.
  'components: save selection, drag an instance from the library, instances are editable copies, undo': scenario('components', async (a, page) => {
    await openScreens(a, 'Canvas Components');
    const { sid, ids: [A, B] } = await seed(a, [
      { type: 'rect', x: 20, y: 20, w: 40, h: 30, name: 'Pad', props: { fill: '#FF0000' } },
      { type: 'knob', x: 70, y: 16, w: 30, h: 36, name: 'Knob' },
    ]);
    const v = await view(page);
    const depth0 = (await history(a)).recent.length;
    await drag(page, at(v, 10, 10), at(v, 110, 60), { steps: 8 });
    await waitSelection(page, [A, B], 'marquee selects both');
    await page.mouse.click(at(v, 40, 35).x, at(v, 40, 35).y, { button: 'right' });
    await page.waitForSelector('.fm-menu');
    await waitSelection(page, [A, B], 'right-click on a selected widget keeps the selection');
    await page.locator('.fm-menu .fm-menu-item', { hasText: 'Save as component' }).click();
    let p = await waitForProject(a, (q) => Object.keys(q.components).length === 1, 'component saved');
    const comp = Object.values(p.components)[0];
    assert.equal(comp.root.type, 'group', 'two widgets are saved as a group');
    assert.deepEqual(comp.root.children.map((c) => [c.type, c.name, c.x, c.y, c.w, c.h]), [['rect', 'Pad', 0, 4, 40, 30], ['knob', 'Knob', 50, 0, 30, 36]], 'children keep their layout, relative to the component');
    assert.equal((await history(a)).recent.length, depth0 + 1, 'saving a component is one undo step');
    const listed = await ok(a, 'component.list', {});
    assert.deepEqual(listed.components.map((c) => [c.id, c.name, c.widgets]), [[comp.id, comp.name, 3]], 'component.list reports it');
    await showLibrary(page);
    const item = `[data-testid="widget-library"] [data-component="${comp.id}"]`;
    await page.waitForSelector(item);
    assert.match(await page.textContent(item), /80x36/, 'the library shows the component size');

    // drag it from the library to a pixel: an editable instance with new ids
    const inst = await dropFromLibrary(a, sid, item, 160, 150);
    assert.equal(inst.type, 'group');
    assert.equal(inst.componentId, comp.id, 'the instance remembers its component');
    assert.deepEqual({ x: inst.x, y: inst.y }, { x: 120, y: 132 }, 'centred on the drop pixel (80x36 → top-left 120,132 on the 2 px grid)');
    const kidIds = inst.children.map((c) => c.id);
    assert.ok(!kidIds.includes(A) && !kidIds.includes(B) && !kidIds.includes(comp.root.children[0].id), 'instances get fresh ids');
    await waitSelection(page, [inst.id]);
    assert.match(await page.textContent('[data-testid="widget-inspector"]'), /Instance of component/);
    await settle(page);
    let d = await diffAgainstRender(a, sid, 'e2e-components.png');
    assert.equal(d.diff, 0, 'canvas equals screen.render with the instance');
    assert.ok(nonBackground(d.px, 240, { x: 120, y: 136, w: 40, h: 30 }) > 0, 'the instance is painted');

    // edit the instance's child: the component and the original stay as they were
    await page.mouse.dblclick(at(v, 140, 150).x, at(v, 140, 150).y);
    const child = inst.children[0].id;
    await waitSelection(page, [child], 'double-click enters the instance');
    const fill = page.locator(`[data-testid="widget-inspector"][data-widget="${child}"] input[aria-label="Fill hex"]`);
    await fill.click();
    await page.keyboard.press('Control+a');
    await page.keyboard.type('#0000FF');
    await page.keyboard.press('Enter');
    p = await waitForProject(a, (q) => byId(q, sid, inst.id).children[0].props.fill === '#0000FF', 'instance child recoloured');
    assert.equal(p.components[comp.id].root.children[0].props.fill, '#FF0000', 'the saved component is unchanged');
    assert.equal(byId(p, sid, A).props.fill, '#FF0000', 'the original widget is unchanged');
    // a second instance with a double-click on the library entry (screen centre)
    await page.locator(item).dblclick();
    p = await waitForProject(a, (q) => widgetsOf(q, sid).filter((w) => w.componentId === comp.id).length === 2, 'double-click places a second instance');
    const inst2 = widgetsOf(p, sid).filter((w) => w.componentId === comp.id)[1];
    assert.equal(inst2.children[0].props.fill, '#FF0000', 'a new instance comes from the component, not from the edited instance');
    assert.notEqual(inst2.name, inst.name, 'instances get unique names');
    await settle(page);
    assert.equal((await diffAgainstRender(a, sid, 'e2e-components.png')).diff, 0);
    await a.shot('canvas-10-components');

    // the same through the tools (R6.2): instantiate gives the same structure
    const viaTool = await ok(a, 'component.instantiate', { screenId: sid, componentId: comp.id, x: 0, y: 200 });
    p = await projectDoc(a);
    const shape = (w) => [w.type, w.w, w.h, w.componentId, (w.children ?? []).map((c) => [c.type, c.x, c.y, c.w, c.h, c.props.fill ?? null])];
    assert.deepEqual(shape(byId(p, sid, viaTool.widgetId ?? viaTool.id)), shape(inst2), 'component.instantiate and the library drop place the same thing');

    // undo all, including the save
    await page.locator(VIEWPORT).focus();
    const steps = (await history(a)).recent.length - depth0;
    for (let i = 0; i < steps; i++) await page.keyboard.press('Control+z');
    p = await waitForProject(a, (q) => Object.keys(q.components).length === 0 && widgetsOf(q, sid).length === 2, `undo x${steps}`);
    await page.waitForSelector(item, { state: 'detached' });
    for (let i = 0; i < steps; i++) await page.keyboard.press('Control+Shift+z');
    await waitForProject(a, (q) => Object.keys(q.components).length === 1 && widgetsOf(q, sid).length === 5, 'redo all');
    return { metrics: { componentUndoSteps: steps } };
  }),

  // R6.2: every manual edit has a structured tool; doing the same edits by hand and through screen.* / component.*
  // tools produces the same screen (structure and pixels).
  'tool parity: the same edits by hand and through screen.* / component.* tools give identical screens': scenario('parity', async (a, page) => {
    await openScreens(a, 'Canvas Parity');
    const seedWidgets = [
      { type: 'rect', x: 20, y: 20, w: 40, h: 30, name: 'A', props: { fill: '#FF0000' } },
      { type: 'rect', x: 80, y: 50, w: 40, h: 30, name: 'B', props: { fill: '#00FF00' } },
      { type: 'rect', x: 150, y: 150, w: 40, h: 30, name: 'C', props: { fill: '#0000FF' } },
      { type: 'knob', x: 150, y: 20, w: 40, h: 50, name: 'K' },
    ];
    const ui = await seed(a, seedWidgets, 'By hand');
    const tl = { sid: (await ok(a, 'screen.add', { name: 'By tools' })).screenId, ids: [] };
    for (const w of seedWidgets) tl.ids.push((await ok(a, 'screen.addWidget', { screenId: tl.sid, ...w })).widgetId);
    await page.waitForSelector(`.fmc-screen-tabs [data-screen="${ui.sid}"]`);
    await page.click(`.fmc-screen-tabs [data-screen="${ui.sid}"]`);
    await page.waitForSelector(`${VIEWPORT}[data-screen="${ui.sid}"]`);
    const v = await view(page);
    const [A, B, C, K] = ui.ids, [tA, tB, tC, tK] = tl.ids;
    const insp = '[data-testid="widget-inspector"]';
    const typeInto = async (locator, text) => { await locator.click(); await page.keyboard.press('Control+a'); await page.keyboard.type(text); await page.keyboard.press('Enter'); };
    const ops = [];

    // 1. move A by (+10, +6) with snapping off
    await page.click(toolbar('Snap to grid'));
    await drag(page, at(v, 40, 35), at(v, 50, 41), { steps: 8 });
    await waitForProject(a, (q) => byId(q, ui.sid, A).x === 30 && byId(q, ui.sid, A).y === 26, 'hand: move A');
    await ok(a, 'screen.updateWidget', { screenId: tl.sid, widgetId: tA, x: 30, y: 26 });
    ops.push('move');
    // 2. resize B with the inspector
    await clickAt(page, v, 100, 65);
    await waitSelection(page, [B]);
    await typeInto(page.locator(`${insp}[data-widget="${B}"] input[aria-label="W"]`), '52');
    await waitForProject(a, (q) => byId(q, ui.sid, B).w === 52, 'hand: resize B');
    await ok(a, 'screen.updateWidget', { screenId: tl.sid, widgetId: tB, w: 52 });
    ops.push('resize');
    // 3. recolour B
    await typeInto(page.locator(`${insp}[data-widget="${B}"] input[aria-label="Fill hex"]`), '#FFFF00');
    await waitForProject(a, (q) => byId(q, ui.sid, B).props.fill === '#FFFF00', 'hand: recolour B');
    await ok(a, 'screen.updateWidget', { screenId: tl.sid, widgetId: tB, props: { fill: '#FFFF00' } });
    ops.push('prop');
    // 4. align A and B top (toolbar)
    await page.locator(VIEWPORT).focus();
    await clickAt(page, v, 40, 35);
    await clickAt(page, v, 100, 65, { modifiers: ['Shift'] });
    await waitSelection(page, [A, B]);
    await page.click(toolbar('Align top'));
    await waitForProject(a, (q) => byId(q, ui.sid, B).y === 26, 'hand: align top');
    await ok(a, 'screen.align', { screenId: tl.sid, widgetIds: [tA, tB], mode: 'top' });
    ops.push('align');
    // 5. bring A to front (keyboard)
    await clickAt(page, v, 40, 35);
    await waitSelection(page, [A]);
    await page.keyboard.press('Control+]');
    await waitForProject(a, (q) => widgetsOf(q, ui.sid).at(-1).id === A, 'hand: bring A to front');
    await ok(a, 'screen.reorder', { screenId: tl.sid, widgetIds: [tA], op: 'front' });
    ops.push('z-order');
    // 6. hide C and lock K, rename K (layers panel)
    await showLayers(page);
    const row = (id) => page.locator(`[data-testid="layers-panel"] [data-layer="${id}"]`);
    await row(C).locator('[aria-label="Hide"]').click();
    await row(K).locator('[aria-label="Lock"]').click();
    await row(K).locator('.fmc-ellipsis').dblclick();
    await page.waitForSelector('[data-testid="layers-panel"] input[aria-label="Layer name"]');
    await page.keyboard.press('Control+a');
    await page.keyboard.type('Cutoff');
    await page.keyboard.press('Enter');
    await waitForProject(a, (q) => byId(q, ui.sid, C).visible === false && byId(q, ui.sid, K).locked === true && byId(q, ui.sid, K).name === 'Cutoff', 'hand: hide, lock, rename');
    await ok(a, 'screen.updateWidget', { screenId: tl.sid, widgetId: tC, visible: false });
    await ok(a, 'screen.updateWidget', { screenId: tl.sid, widgetId: tK, locked: true, name: 'Cutoff' });
    ops.push('visibility', 'lock', 'rename');
    // 7. bind the knob value to MIDI CC 74 (binding editor)
    await row(K).locator('.fmc-ellipsis').click();
    await waitSelection(page, [K]);
    const kv = `${insp}[data-widget="${K}"] [data-prop="value"]`;
    await page.locator(`${kv} button`, { hasText: 'Bind' }).click();
    await waitForProject(a, (q) => !!byId(q, ui.sid, K).bindings?.value, 'hand: bind');
    await page.locator(`${kv} select[aria-label="Binding source"]`).selectOption('midi');
    await page.locator(`${kv} select[aria-label="Binding reference"]`).selectOption('cc:74');
    await waitForProject(a, (q) => byId(q, ui.sid, K).bindings.value.ref === 'cc:74', 'hand: bind CC 74');
    await ok(a, 'screen.bindWidget', { screenId: tl.sid, widgetId: tK, prop: 'value', binding: { source: 'midi', ref: 'cc:74' } });
    ops.push('bind');
    // 8. group A + B (Ctrl+G)
    await page.locator(VIEWPORT).focus();
    await clickAt(page, v, 40, 35);
    await clickAt(page, v, 100, 40, { modifiers: ['Shift'] });
    await waitSelection(page, [A, B]);
    await page.keyboard.press('Control+g');
    let p = await waitForProject(a, (q) => widgetsOf(q, ui.sid).some((w) => w.type === 'group'), 'hand: group');
    const G = widgetsOf(p, ui.sid).find((w) => w.type === 'group');
    await ok(a, 'screen.group', { screenId: tl.sid, widgetIds: [tA, tB], name: G.name });
    ops.push('group');
    // 9. save the group as a component, then place an instance with the library (hand) / component.instantiate (tool)
    await waitSelection(page, [G.id]);
    await page.mouse.click(at(v, 40, 35).x, at(v, 40, 35).y, { button: 'right' });
    await page.locator('.fm-menu .fm-menu-item', { hasText: 'Save as component' }).click();
    p = await waitForProject(a, (q) => Object.keys(q.components).length === 1, 'hand: save component');
    const comp = Object.values(p.components)[0];
    const inst = await dropFromLibrary(a, ui.sid, `[data-testid="widget-library"] [data-component="${comp.id}"]`, 120, 200);
    const tGroup = widgetsOf(await projectDoc(a), tl.sid).find((w) => w.type === 'group');
    const saved = await ok(a, 'component.save', { screenId: tl.sid, widgetIds: [tGroup.id], name: comp.name });
    await ok(a, 'component.instantiate', { screenId: tl.sid, componentId: saved.componentId, x: inst.x, y: inst.y });
    ops.push('component.save', 'component.instantiate');
    // 10. clipboard and duplicate (keyboard) ↔ screen.duplicateWidgets (cut: true for Cut + Paste)
    const count = async (sid) => widgetsOf(await projectDoc(a), sid).length;
    await page.locator(VIEWPORT).focus();
    await clickAt(page, v, 40, 35);
    await waitSelection(page, [G.id], 'the group is selected for the clipboard');
    const n0 = await count(ui.sid);
    await page.keyboard.press('Control+c');
    await page.keyboard.press('Control+v');
    p = await waitForProject(a, (q) => widgetsOf(q, ui.sid).length === n0 + 1, 'hand: copy + paste');
    const pasted = widgetsOf(p, ui.sid).at(-1);
    await waitSelection(page, [pasted.id]);
    await page.keyboard.press('Control+d');
    p = await waitForProject(a, (q) => widgetsOf(q, ui.sid).length === n0 + 2, 'hand: duplicate the pasted copy');
    const dup = widgetsOf(p, ui.sid).at(-1);
    await waitSelection(page, [dup.id]);
    await page.keyboard.press('Control+x');
    await waitForProject(a, (q) => widgetsOf(q, ui.sid).length === n0 + 1 && !byId(q, ui.sid, dup.id), 'hand: cut the duplicate');
    await page.keyboard.press('Control+v');
    p = await waitForProject(a, (q) => widgetsOf(q, ui.sid).length === n0 + 2, 'hand: paste after cut');
    const tGroupId = tGroup.id;
    const c1 = await ok(a, 'screen.duplicateWidgets', { screenId: tl.sid, widgetIds: [tGroupId], dx: 8, dy: 8 });
    const d1 = await ok(a, 'screen.duplicateWidgets', { screenId: tl.sid, widgetIds: [c1.widgetIds[0]], dx: 8, dy: 8 });
    await ok(a, 'screen.duplicateWidgets', { screenId: tl.sid, widgetIds: [d1.widgetIds[0]], dx: 8, dy: 8, cut: true });
    ops.push('copy-paste', 'duplicate', 'cut-paste');

    // compare: same structure (ids aside) and identical pixels
    p = await projectDoc(a);
    const norm = (list) => list.map((w) => ({
      type: w.type, name: w.name, x: w.x, y: w.y, w: w.w, h: w.h, visible: w.visible !== false, locked: !!w.locked,
      props: w.props ?? {}, bindings: w.bindings ?? {}, focusIndex: w.focusIndex ?? null, component: w.componentId ? p.components[w.componentId].name : null,
      children: w.children ? norm(w.children) : null,
    }));
    assert.deepEqual(norm(widgetsOf(p, ui.sid)), norm(widgetsOf(p, tl.sid)), 'the screen edited by hand and the screen edited by tools have the same widgets');
    const ru = await ok(a, 'screen.render', { screenId: ui.sid, fileName: 'e2e-parity-hand.png' });
    const rt = await ok(a, 'screen.render', { screenId: tl.sid, fileName: 'e2e-parity-tools.png' });
    assert.equal(ru.sha256, rt.sha256, 'and render to identical pixels');
    await settle(page);
    assert.equal((await diffAgainstRender(a, ui.sid, 'e2e-parity-hand.png')).diff, 0, 'the canvas shows exactly that');
    await a.shot('canvas-11-parity');
    return { metrics: { parityOperations: ops.length, operations: ops } };
  }),

  // R8.10, second half only (a layout spec → editable, bindable widgets; the image → spec half is the next test),
  // R8.5 authoring half (focus order: auto, overlay, inspector; moving through it is the navigation-preview test).
  'layout spec becomes editable, bindable widgets; hardware focus order: auto, overlay, inspector': scenario('layout', async (a, page) => {
    await openScreens(a, 'Canvas Layout');
    const r = await ok(a, 'screen.fromLayoutSpec', { spec: {
      name: 'From reference', reference: { width: 480, height: 480 },
      items: [
        { type: 'text', x: 16, y: 8, w: 300, h: 24, text: 'FM BASS' },
        { type: 'knob', x: 20, y: 80, w: 90, h: 110, label: 'Cut' },
        { type: 'knob', x: 140, y: 80, w: 90, h: 110, label: 'Res' },
        { type: 'fader', x: 300, y: 60, w: 30, h: 200 },
        { type: 'list', x: 20, y: 300, w: 420, h: 150, items: ['Init', 'Bass', 'Lead'] },
      ],
    } });
    assert.equal(r.created, 5);
    await page.click(`.fmc-screen-tabs [data-screen="${r.screenId}"]`);
    await page.waitForSelector(`${VIEWPORT}[data-screen="${r.screenId}"]`);
    await settle(page);
    const sid = r.screenId;
    let p = await projectDoc(a);
    const ws = widgetsOf(p, sid);
    assert.deepEqual(ws.map((w) => w.type), ['text', 'knob', 'knob', 'fader', 'list'], 'real typed widgets, not a flattened image');
    const knob = ws[1];
    assert.ok(Math.abs(knob.x - 10) <= 2 && Math.abs(knob.y - 40) <= 2, `reference pixels are scaled to the screen (knob at ${knob.x},${knob.y})`);
    assert.equal((await diffAgainstRender(a, sid, 'e2e-layout.png')).diff, 0, 'canvas equals screen.render');
    // the generated widgets are editable with the mouse like any other
    await showLayers(page);
    assert.equal(await page.locator('[data-testid="layers-panel"] [data-layer]').count(), 5);
    const v = await view(page);
    await page.click(toolbar('Snap to grid'));
    const cx = knob.x + Math.floor(knob.w / 2), cy = knob.y + Math.floor(knob.h / 2);
    await drag(page, at(v, cx, cy), at(v, cx + 7, cy + 5), { steps: 8 });
    p = await waitForProject(a, (q) => byId(q, sid, knob.id).x === knob.x + 7 && byId(q, sid, knob.id).y === knob.y + 5, 'a generated knob is dragged like any widget');
    await page.keyboard.press('Control+z');
    await waitForProject(a, (q) => byId(q, sid, knob.id).x === knob.x, 'undo');

    // focus order: generated widgets are reachable by hardware navigation
    const focusables = ws.filter((w) => w.focusIndex != null);
    assert.ok(focusables.length >= 4, `knobs, fader and list get a focus index (${focusables.map((w) => `${w.type}:${w.focusIndex}`).join(', ')})`);
    // show the order on the canvas: one numbered badge (warning colour) per focusable widget on the overlay
    await page.keyboard.press('Escape');
    await settle(page);
    const warn = parseColour(await page.evaluate((sel) => getComputedStyle(document.querySelector(sel)).getPropertyValue('--fm-warn').trim() || '#ffb020', VIEWPORT));
    const badgeColour = { rgb: warn, tol: 6 };
    const off = await overlayCount(page, badgeColour);
    await page.click(toolbar('Show hardware focus order'));
    await settle(page);
    const on = await overlayCount(page, badgeColour);
    assert.equal(off, 0, 'no badge-colour pixels before the overlay is switched on');
    assert.ok(on > focusables.length * 40, `focus badges are drawn (${on} overlay pixels in the badge colour rgb(${warn.join(',')}) for ${focusables.length} badges)`);
    for (const f of focusables) {
      const b = edge(v, f.x, f.y);
      const n = await overlayCount(page, badgeColour, { x: b.x - 1, y: b.y - 13, w: 24, h: 13 });
      assert.ok(n > 20, `a badge sits on the top-left corner of ${f.name} (${n} badge pixels)`);
    }
    await a.shot('canvas-12-focus-order');
    // reorder: put the list first in the inspector, then let Auto focus restore reading order
    const list = ws[4];
    await clickAt(page, v, list.x + 5, list.y + 5);
    await waitSelection(page, [list.id]);
    const fi = page.locator(`[data-testid="widget-inspector"][data-widget="${list.id}"] input[aria-label="Focus index"]`);
    await fi.click();
    await page.keyboard.press('Control+a');
    await page.keyboard.type('0');
    await page.keyboard.press('Enter');
    await waitForProject(a, (q) => byId(q, sid, list.id).focusIndex === 0, 'focus index edited in the inspector');
    await page.keyboard.press('Escape');
    await page.locator('.fmc-toolbar button', { hasText: 'Auto focus' }).click();
    p = await waitForProject(a, (q) => byId(q, sid, list.id).focusIndex !== 0, 'Auto focus reassigns the order');
    const order = widgetsOf(p, sid).filter((w) => w.focusIndex != null).sort((x, y) => x.focusIndex - y.focusIndex);
    // rows by centre y within 8 px: Cut and Res (centre y 67.5) form the first row, the fader (centre y 80) the
    // second, the list the third; left to right inside a row
    assert.deepEqual(order.map((w) => w.id), [ws[1].id, ws[2].id, ws[3].id, ws[4].id], `exact reading order Cut, Res, fader, list (got ${order.map((w) => `${w.name}@${w.x},${w.y}`).join(' → ')})`);
    assert.deepEqual(order.map((w) => w.focusIndex), [0, 1, 2, 3]);
    const val = await ok(a, 'screen.validate', { screenId: sid });
    assert.ok(!JSON.stringify(val).includes('overlapping_focusables'), 'no overlapping focusable widgets');

    // the generated value widgets are functional: bind the generated "Cut" knob to MIDI CC 71 in the binding editor
    await page.click(toolbar('Show hardware focus order'));
    await clickAt(page, v, knob.x + Math.floor(knob.w / 2), knob.y + 10);
    await waitSelection(page, [knob.id]);
    const kv = `[data-testid="widget-inspector"][data-widget="${knob.id}"] [data-prop="value"]`;
    await page.locator(`${kv} button`, { hasText: 'Bind' }).click();
    await waitForProject(a, (q) => !!byId(q, sid, knob.id).bindings?.value, 'bind the generated knob');
    await page.locator(`${kv} select[aria-label="Binding source"]`).selectOption('midi');
    await page.locator(`${kv} select[aria-label="Binding reference"]`).selectOption('cc:71');
    p = await waitForProject(a, (q) => byId(q, sid, knob.id).bindings.value?.source === 'midi' && byId(q, sid, knob.id).bindings.value.ref === 'cc:71', 'generated knob bound to CC 71');
    const rLo = await ok(a, 'screen.render', { screenId: sid, values: { midi: { 'cc:71': 0 } }, fileName: 'e2e-layout-cc0.png' });
    const rHi = await ok(a, 'screen.render', { screenId: sid, values: { midi: { 'cc:71': 127 } }, fileName: 'e2e-layout-cc127.png' });
    assert.notEqual(rLo.sha256, rHi.sha256, 'the generated knob follows CC 71 (CC 0 and CC 127 render differently)');
    await settle(page);
    assert.equal((await diffAgainstRender(a, sid, 'e2e-layout.png')).diff, 0, 'canvas equals screen.render with the binding');
    return { metrics: { layoutWidgets: r.created, focusable: order.length, focusOrder: order.map((w) => w.name) } };
  }),

  // R8.5 (moving through the focus order with hardware controls; no touchscreen): the navigation preview's virtual
  // encoder, direction buttons, push and Shift modifier, driven with the real mouse and keyboard.
  'hardware navigation preview: virtual encoder, buttons, push and Shift move focus and edit values (preview only)': scenario('navigate', async (a, page) => {
    await openScreens(a, 'Canvas Navigate');
    const { sid, ids: [K1, K2, F, L, R] } = await seed(a, [
      { type: 'knob', x: 20, y: 20, w: 40, h: 50, name: 'Cut', props: { value: 0.5 } },
      { type: 'knob', x: 100, y: 20, w: 40, h: 50, name: 'Res', props: { value: 0.25 } },
      { type: 'fader', x: 180, y: 20, w: 16, h: 64, name: 'Level', props: { value: 0 } },
      { type: 'list', x: 20, y: 140, w: 200, h: 60, name: 'Presets', props: { items: ['Init', 'Bass', 'Lead'] } },
      { type: 'rect', x: 0, y: 220, w: 40, h: 20, name: 'Deco' },
    ]);
    // the encoder's bound control: Res follows MIDI CC 74, so the preview must render what the device renderer renders for that CC
    await ok(a, 'screen.bindWidget', { screenId: sid, widgetId: K2, prop: 'value', binding: { source: 'midi', ref: 'cc:74' } });
    const v = await view(page);
    await page.locator('.fmc-toolbar button', { hasText: 'Auto focus' }).click();
    let p = await waitForProject(a, (q) => [K1, K2, F, L].every((id) => byId(q, sid, id).focusIndex != null), 'Auto focus gives the controls a focus index');
    assert.deepEqual([K1, K2, F, L].map((id) => byId(p, sid, id).focusIndex), [0, 1, 2, 3], 'reading order Cut, Res, Level, Presets');
    assert.equal(byId(p, sid, R).focusIndex ?? null, null, 'a decoration rectangle is not focusable');
    const projectBefore = JSON.stringify(p.screens[sid]);
    const depth0 = (await history(a)).recent.length;
    await settle(page);
    const staticPx = await canvasPixels(page);

    const navFocus = () => page.getAttribute(VIEWPORT, 'data-nav-focus');
    const navMode = () => page.getAttribute(VIEWPORT, 'data-nav-mode');
    const waitNav = async (id, mode, what) => {
      try { await page.waitForFunction(([sel, id, mode]) => { const h = document.querySelector(sel); return h?.getAttribute('data-nav-focus') === id && h?.getAttribute('data-nav-mode') === mode; }, [VIEWPORT, id, mode], { timeout: 3000 }); }
      catch { assert.deepEqual({ focus: await navFocus(), mode: await navMode() }, { focus: id, mode }, what); }
    };
    // the control strip opens above the canvas and moves it down: the view is re-read when it appears
    let vn = v;
    const ringCount = async (id, colour) => { const w = byId(p, sid, id); const tl = edge(vn, w.x, w.y); return overlayCount(page, { rgb: parseColour(colour), tol: 10 }, { x: tl.x - 6, y: tl.y - 6, w: w.w * vn.zoom + 12, h: w.h * vn.zoom + 12 }); };
    const hw = (label) => page.locator(`[data-testid="nav-preview"] [aria-label="${label}"]`);

    assert.equal(await navMode(), null, 'no navigation preview until it is switched on');
    await page.click(toolbar('Preview hardware navigation'));
    assert.equal(await page.getAttribute(toolbar('Preview hardware navigation'), 'aria-pressed'), 'true');
    await page.waitForSelector('[data-testid="nav-preview"]');
    await waitNav(K1, 'navigate', 'the preview starts on the first widget of the focus order');
    await settle(page);
    vn = await view(page);
    const dprN = await page.evaluate(() => window.devicePixelRatio);
    const ringK1 = await ringCount(K1, '#00e5ff');
    // a 2 px ring around (40 x 50) * zoom + 6 px: about 2 * 2 * (40 + 50) * zoom device-independent pixels
    assert.ok(ringK1 >= 0.9 * 4 * ((40 + 50) * vn.zoom + 12) * dprN * dprN, `a 2 px cyan focus ring is drawn around Cut (${ringK1} overlay pixels at zoom ${vn.zoom})`);
    assert.equal(await ringCount(K2, '#00e5ff'), 0, 'and only around the focused widget');
    assert.match(await page.textContent('[data-testid="nav-status"]'), /Focus: Cut \(knob\) = 0\.5/);
    await a.shot('canvas-14-nav-focus');

    // encoder turns (virtual controls, real mouse) walk the focus order and wrap
    await hw('Encoder turn right').click();
    await waitNav(K2, 'navigate', 'encoder right → Res');
    await hw('Encoder turn right').click();
    await waitNav(F, 'navigate', 'encoder right → Level');
    await hw('Encoder turn right').click();
    await waitNav(L, 'navigate', 'encoder right → Presets');
    await hw('Encoder turn right').click();
    await waitNav(K1, 'navigate', 'encoder right wraps → Cut');
    await hw('Encoder turn left').click();
    await waitNav(L, 'navigate', 'encoder left wraps back → Presets');
    // direction buttons move to the nearest focusable widget in that direction; the keyboard stands in for them
    await hw('Up button').click();
    const up = await navFocus();
    assert.ok([K1, K2].includes(up), `up from Presets reaches the knob row (${up})`);
    await page.locator(VIEWPORT).focus();
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowLeft');
    await waitNav(K1, 'navigate', 'arrow left (left button) reaches Cut and stays at the edge');
    await page.keyboard.press('ArrowRight');
    await waitNav(K2, 'navigate', 'arrow right → Res');
    await page.keyboard.press('Period');
    await waitNav(F, 'navigate', 'period = encoder right → Level');
    await page.keyboard.press('Comma');
    await waitNav(K2, 'navigate', 'comma = encoder left → Res');
    p = await projectDoc(a);
    assert.equal(JSON.stringify(p.screens[sid]), projectBefore, 'arrow keys navigate in the preview; they do not nudge widgets');

    // push: the encoder now edits Res (bound to CC 74); the preview renders the CC value the encoder dialled in
    await hw('Push').click();
    await waitNav(K2, 'edit', 'push enters edit on a value widget');
    await settle(page);
    assert.ok(await ringCount(K2, '#3dff6e') > 100, 'the focus ring turns green while editing');
    for (let i = 0; i < 4; i++) await hw('Encoder turn right').click();
    await page.waitForFunction(() => /Editing: Res \(knob\) = 0\.125/.test(document.querySelector('[data-testid="nav-status"]')?.textContent ?? ''), null, { timeout: 3000 });
    await settle(page);
    let d = await (async () => { const r = await ok(a, 'screen.render', { screenId: sid, values: { midi: { 'cc:74': 0.125 * 127 } }, fileName: 'e2e-nav-cc.png' }); const png = decodePng(r.absolutePath); const px = await canvasPixels(page); let n = 0; for (let i = 0; i < px.length; i += 4) if (px[i] !== png.rgba[i] || px[i + 1] !== png.rgba[i + 1] || px[i + 2] !== png.rgba[i + 2]) n++; return n; })();
    assert.equal(d, 0, 'four detents (4/32 of the range) show exactly what screen.render shows for CC 74 = 15.875');
    // Shift modifier (latched on the strip): one detent is a coarse step (1/4 of the range)
    await hw('Shift modifier').click();
    assert.equal(await hw('Shift modifier').getAttribute('aria-pressed'), 'true');
    await hw('Encoder turn right').click();
    await page.waitForFunction(() => /Editing: Res \(knob\) = 0\.375/.test(document.querySelector('[data-testid="nav-status"]')?.textContent ?? ''), null, { timeout: 3000 });
    await hw('Shift modifier').click();
    // the physical Shift key does the same for the keyboard encoder (Shift+Period)
    await page.locator(VIEWPORT).focus();
    await page.keyboard.press('Shift+Period');
    await page.waitForFunction(() => /Editing: Res \(knob\) = 0\.625/.test(document.querySelector('[data-testid="nav-status"]')?.textContent ?? ''), null, { timeout: 3000 });
    // Enter (push) leaves edit; the encoder navigates again; the unbound Cut knob is edited the same way
    await page.keyboard.press('Enter');
    await waitNav(K2, 'navigate', 'Enter leaves edit');
    await page.keyboard.press('Comma');
    await waitNav(K1, 'navigate', 'comma → Cut');
    await page.keyboard.press('Enter');
    await waitNav(K1, 'edit', 'Enter edits Cut');
    const knobBefore = await canvasPixels(page);
    for (let i = 0; i < 8; i++) await page.keyboard.press('Period');
    await page.waitForFunction(() => /Editing: Cut \(knob\) = 0\.75/.test(document.querySelector('[data-testid="nav-status"]')?.textContent ?? ''), null, { timeout: 3000 });
    await settle(page);
    const previewPx = await canvasPixels(page);
    let changedIn = 0, changedOut = 0;
    for (let y = 0; y < 240; y++) for (let x = 0; x < 240; x++) {
      const i = (y * 240 + x) * 4;
      if (knobBefore[i] !== previewPx[i] || knobBefore[i + 1] !== previewPx[i + 1] || knobBefore[i + 2] !== previewPx[i + 2]) { if (x >= 20 && x < 60 && y >= 20 && y < 70) changedIn++; else changedOut++; }
    }
    assert.ok(changedIn > 10, `eight detents turn the unbound Cut knob on the canvas (${changedIn} pixels changed inside it)`);
    assert.equal(changedOut, 0, 'nothing outside the edited knob changes');
    // the list has no value: push does not enter edit
    await page.keyboard.press('Escape');
    await waitNav(K1, 'navigate', 'Escape (back) leaves edit');
    await hw('Down button').click();
    await waitNav(L, 'navigate', 'down → Presets');
    await hw('Push').click();
    await page.waitForTimeout(100);
    assert.equal(await navMode(), 'navigate', 'push on a widget without a value does not enter edit');
    await hw('Back button').click();
    await waitNav('', 'navigate', 'back with nothing to leave drops the focus');
    assert.match(await page.textContent('[data-testid="nav-status"]'), /No focus: turn the encoder or press a direction button · preview only/);
    await a.shot('canvas-14-nav-edit');

    // preview only: nothing was written to the project and nothing is on the undo stack
    p = await projectDoc(a);
    assert.equal(JSON.stringify(p.screens[sid]), projectBefore, 'the preview did not change the project');
    assert.equal((await history(a)).recent.length, depth0, 'the preview added no undo step');
    // switching it off shows the stored values again, pixel-identical to screen.render
    await page.click(toolbar('Preview hardware navigation'));
    await page.waitForSelector('[data-testid="nav-preview"]', { state: 'detached' });
    assert.equal(await navMode(), null);
    await settle(page);
    d = await diffAgainstRender(a, sid, 'e2e-nav.png');
    assert.equal(d.diff, 0, 'after the preview the canvas equals screen.render');
    let same = 0;
    for (let i = 0; i < staticPx.length; i++) if (staticPx[i] === d.px[i]) same++;
    assert.equal(same, staticPx.length, 'and is exactly what it was before the preview');
    assert.equal(await overlayCount(page, { rgb: parseColour('#00e5ff'), tol: 10 }), 0, 'no focus ring without the preview');
    // with the preview off the arrow keys edit again (nudge the selected widget)
    await clickAt(page, v, 10, 230);
    await waitSelection(page, [R]);
    await page.keyboard.press('ArrowRight');
    await waitForProject(a, (q) => byId(q, sid, R).x === 1, 'arrow keys nudge again once the preview is off');
    return { metrics: { focusables: 4, encoderDetentStep: 1 / 32, shiftDetentStep: 1 / 4 } };
  }),

  // R8.10, first half (reference image → layout → editable screen through agent.imageToLayout, the vision path of the
  // agent package). Needs a vision-capable local model; without one the app must refuse without touching the project.
  'R8.10 image to interface: a reference image becomes an editable screen through the vision model': scenario('vision', async (a, page) => {
    await openScreens(a, 'Canvas Vision');
    // the reference image: a synth page rendered by the app itself (knobs, fader, title) at 1x
    const ref = await seed(a, [
      { type: 'text', x: 8, y: 4, w: 160, h: 12, name: 'Title', props: { text: 'FM BASS' } },
      { type: 'knob', x: 10, y: 40, w: 48, h: 56, name: 'Cut', props: { label: 'CUT', value: 0.6 } },
      { type: 'knob', x: 70, y: 40, w: 48, h: 56, name: 'Res', props: { label: 'RES', value: 0.3 } },
      { type: 'fader', x: 150, y: 30, w: 16, h: 90, name: 'Level', props: { value: 0.7 } },
    ], 'Reference');
    const shot = await ok(a, 'screen.render', { screenId: ref.sid, scale: 2, fileName: 'e2e-vision-reference.png' });
    const base64 = readFileSync(shot.absolutePath).toString('base64');
    const att = await ok(a, 'agent.attachImage', { dataBase64: base64, name: 'reference.png' });
    const attachmentId = att.id ?? att.attachmentId;
    assert.ok(attachmentId, `agent.attachImage returns an id (${JSON.stringify(att).slice(0, 200)})`);
    // which vision-capable models exist? The e2e profile starts without providers: add the local Ollama server (if one
    // answers) the way an operator would, then ask every provider for vision-capable models.
    const local = await a.tool('agent.addProvider', { baseUrl: 'http://127.0.0.1:11434', kind: 'auto', id: 'local-ollama' });
    const providers = await ok(a, 'agent.listProviders', {});
    const allModels = [];
    const vision = [];
    for (const pr of providers) {
      const all = await a.tool('agent.listModels', { providerId: pr.id, limit: 50 });
      if (all.ok) for (const mdl of all.data.models ?? all.data ?? []) allModels.push(mdl.name ?? mdl.id ?? mdl.model);
      const r = await a.tool('agent.listModels', { providerId: pr.id, capability: 'vision', limit: 20 });
      if (r.ok) for (const mdl of r.data.models ?? r.data ?? []) vision.push({ providerId: pr.id, model: mdl.name ?? mdl.id ?? mdl.model });
    }
    const before = await projectDoc(a);
    const status = await ok(a, 'agent.status', {});
    const role = status.roles?.vision ?? null;
    if (!role?.model && vision.length === 0) {
      // the refusal path is part of the requirement: no silent fallback to a flattened screenshot
      const r = await a.tool('agent.imageToLayout', { attachmentId, name: 'From reference' });
      assert.equal(r.ok, false, 'without a vision model the image is not turned into anything');
      assert.equal(r.error.code, 'no_vision_model', `refusal code (${JSON.stringify(r.error)})`);
      assert.match(`${r.error.message} ${r.error.hint ?? ''}`, /vision/i, 'the refusal says what is missing');
      const after = await projectDoc(a);
      assert.deepEqual(after.screenOrder, before.screenOrder, 'no screen was created');
      assert.equal(Object.keys(after.assets).length, Object.keys(before.assets).length, 'and no image asset was embedded');
      return {
        status: 'BLOCKED',
        reason: `no vision-capable model available (providers: ${providers.map((x) => `${x.id} ${x.state ?? ''}`.trim()).join(', ') || (local.ok ? 'none' : `none; local Ollama not added: ${local.error?.code}`)}; models: ${allModels.join(', ') || 'none'}). agent.imageToLayout refused with no_vision_model and changed nothing (checked). To run this test, pull a vision model (for example: ollama pull qwen2.5vl:3b) and re-run.`,
        metrics: { providers: providers.length, models: allModels, visionModels: 0 },
      };
    }
    if (!role?.model) await ok(a, 'agent.setRole', { role: 'vision', providerId: vision[0].providerId, model: vision[0].model });
    const t0 = Date.now();
    const made = await ok(a, 'agent.imageToLayout', { attachmentId, name: 'From reference', hint: 'FM-1 synth page: a title, two knobs (CUT, RES) and a vertical fader' });
    const visionMs = Date.now() - t0;
    assert.equal(made.applied, true);
    const p = await projectDoc(a);
    const sid = p.screenOrder.find((id) => !before.screens[id]);
    assert.ok(sid, 'a new screen was created');
    const ws = widgetsOf(p, sid);
    assert.ok(ws.length >= 2, `several widgets were extracted (${ws.map((w) => w.type).join(', ')})`);
    assert.ok(!ws.some((w) => w.type === 'image'), 'real widgets, not the screenshot embedded as an image');
    const valueWidget = ws.find((w) => ['knob', 'fader', 'meter'].includes(w.type));
    assert.ok(valueWidget, `at least one value widget (knob / fader / meter) was recognised (${ws.map((w) => w.type).join(', ')})`);
    // open it in the editor and bind the value widget with the binding editor (functional, not a picture)
    await page.click(`.fmc-screen-tabs [data-screen="${sid}"]`);
    await page.waitForSelector(`${VIEWPORT}[data-screen="${sid}"]`);
    await showLayers(page);
    await page.locator(`[data-testid="layers-panel"] [data-layer="${valueWidget.id}"] .fmc-ellipsis`).click();
    await waitSelection(page, [valueWidget.id]);
    const kv = `[data-testid="widget-inspector"][data-widget="${valueWidget.id}"] [data-prop="value"]`;
    await page.locator(`${kv} button`, { hasText: 'Bind' }).click();
    await page.locator(`${kv} select[aria-label="Binding source"]`).selectOption('midi');
    await page.locator(`${kv} select[aria-label="Binding reference"]`).selectOption('cc:74');
    await waitForProject(a, (q) => byId(q, sid, valueWidget.id).bindings?.value?.ref === 'cc:74', 'the extracted value widget is bound');
    const r0 = await ok(a, 'screen.render', { screenId: sid, values: { midi: { 'cc:74': 0 } }, fileName: 'e2e-vision-0.png' });
    const r1 = await ok(a, 'screen.render', { screenId: sid, values: { midi: { 'cc:74': 127 } }, fileName: 'e2e-vision-127.png' });
    assert.notEqual(r0.sha256, r1.sha256, 'the extracted widget follows its binding');
    await settle(page);
    assert.equal((await diffAgainstRender(a, sid, 'e2e-vision.png')).diff, 0, 'canvas equals screen.render');
    await a.shot('canvas-15-vision');
    return { metrics: { model: made.model, visionMs, widgets: ws.length, types: made.types, repairs: made.repairs } };
  }),

  // R8.3 (images): a real PNG imported with the library's Import field, shown by an image widget, pixel-exact.
  'image import: a PNG imported in the library is drawn by an image widget, identical to screen.render': scenario('image', async (a, page) => {
    await openScreens(a, 'Canvas Image');
    const sid = await addScreenViaUi(a);
    // 24x16 PNG: four colour quadrants (pure RGB565-representable colours) with a white diagonal
    const W = 24, H = 16, rgba = new Uint8Array(W * H * 4);
    const quad = [[255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 0]];
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const c = x === y ? [255, 255, 255] : quad[(y < H / 2 ? 0 : 2) + (x < W / 2 ? 0 : 1)];
      rgba.set([...c, 255], (y * W + x) * 4);
    }
    const file = join(a.workspace, 'e2e-quadrants.png');
    writeFileSync(file, encodePng(W, H, rgba));
    await showLibrary(page);
    const pathIn = page.locator('[data-testid="widget-library"] input[aria-label="PNG file path"]');
    await pathIn.click();
    await page.keyboard.type(file);
    await page.locator('[data-testid="widget-library"] .fmc-import button', { hasText: 'Import' }).click();
    let p = await waitForProject(a, (q) => Object.values(q.assets).some((x) => x.name === 'e2e-quadrants'), 'the PNG is imported as an asset');
    const asset = Object.values(p.assets).find((x) => x.name === 'e2e-quadrants');
    assert.deepEqual([asset.kind, asset.width, asset.height], ['image', W, H], 'asset kind and size');
    // drop an image widget and pick the asset in the inspector
    const w = await dropFromLibrary(a, sid, tile('image'), 120, 120);
    await waitSelection(page, [w.id]);
    await page.locator(`[data-testid="widget-inspector"][data-widget="${w.id}"] [data-prop="assetId"] select`).selectOption(asset.id);
    p = await waitForProject(a, (q) => byId(q, sid, w.id).props.assetId === asset.id, 'the image widget uses the asset');
    // the canvas fetches the converted asset asynchronously: wait until the quadrant colours are on screen
    await page.waitForFunction(([sel, x, y]) => { const c = document.querySelector(`${sel} canvas.fmc-pixels`); const d = c.getContext('2d').getImageData(x, y, 1, 1).data; return d[0] === 255 && d[1] === 0 && d[2] === 0; }, [VIEWPORT, w.x + 2, w.y + 5], { timeout: 5000 });
    await settle(page);
    const d = await diffAgainstRender(a, sid, 'e2e-image.png');
    assert.equal(d.diff, 0, `canvas equals screen.render with the imported image (first difference: ${JSON.stringify(d.first)})`);
    let exact = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = ((w.y + y) * 240 + w.x + x) * 4, j = (y * W + x) * 4;
      if (d.px[i] === rgba[j] && d.px[i + 1] === rgba[j + 1] && d.px[i + 2] === rgba[j + 2]) exact++;
    }
    assert.equal(exact, W * H, `every pixel of the PNG is on the canvas at the widget's top-left (${exact}/${W * H}); not the missing-image placeholder`);
    await a.shot('canvas-16-image');
    return { metrics: { imagePixelsExact: exact, assetBytes: asset.bytes } };
  }),

  // R8.4 (parameters): a knob bound to an instrument parameter in the binding editor follows the parameter's value.
  'parameter binding: a knob bound to an instrument parameter follows instrument.setParam on the canvas': scenario('param', async (a, page) => {
    await openScreens(a, 'Canvas Param');
    const { sid, ids: [K] } = await seed(a, [{ type: 'knob', x: 60, y: 40, w: 80, h: 90, name: 'Cutoff knob', props: { value: 0 } }]);
    const added = await ok(a, 'instrument.add', { catalogId: 'fm1box.subBass' });
    let p = await projectDoc(a);
    const inst = Object.values(p.instruments)[0];
    assert.ok(inst?.graphId && p.graphs[inst.graphId], `instrument.add created a graph instrument (${JSON.stringify(added).slice(0, 200)})`);
    const graph = p.graphs[inst.graphId];
    const param = graph.params.find((q) => q.max > q.min && (q.type ?? 'float') === 'float') ?? graph.params.find((q) => q.max - q.min >= 2);
    assert.ok(param, 'the instrument exposes a parameter with a range');
    const ref = `${graph.id}.${param.id}`;
    await page.click(`.fmc-screen-tabs [data-screen="${sid}"]`);
    await page.waitForSelector(`${VIEWPORT}[data-screen="${sid}"]`);
    const v = await view(page);
    await clickAt(page, v, 100, 70);
    await waitSelection(page, [K]);
    const kv = `[data-testid="widget-inspector"][data-widget="${K}"] [data-prop="value"]`;
    await page.locator(`${kv} button`, { hasText: 'Bind' }).click();
    p = await waitForProject(a, (q) => !!byId(q, sid, K).bindings?.value, 'Bind');
    assert.equal(byId(p, sid, K).bindings.value.source, 'param', 'with an instrument in the project, Bind starts with a parameter');
    const refSel = page.locator(`${kv} select[aria-label="Binding reference"]`);
    const labels = await refSel.locator('option').allTextContents();
    assert.ok(labels.some((l) => l.includes(inst.name) && l.includes(param.name)), `parameter options are labelled with the instrument (${labels.slice(0, 4).join(' | ')})`);
    await refSel.selectOption(ref);
    await waitForProject(a, (q) => byId(q, sid, K).bindings.value.ref === ref, `bound to ${ref}`);
    const knobHash = async () => { await settle(page); const px = await canvasPixels(page); let h = 0; for (let y = 40; y < 130; y++) for (let x = 60; x < 140; x++) { const i = (y * 240 + x) * 4; h = (h * 31 + px[i] * 7 + px[i + 1] * 3 + px[i + 2]) | 0; } return h; };
    const looks = [];
    const mid = (param.type ?? 'float') === 'float' ? (param.min + param.max) / 2 : Math.round((param.min + param.max) / 2);
    for (const value of [param.min, mid, param.max]) {
      await ok(a, 'instrument.setParam', { instrumentId: inst.id, param: param.id, value });
      await waitForProject(a, (q) => q.graphs[graph.id].params.find((x) => x.id === param.id).default === value, `${param.id} = ${value}`);
      looks.push(await knobHash());
      assert.equal((await diffAgainstRender(a, sid, 'e2e-param.png')).diff, 0, `canvas equals screen.render with ${param.id} = ${value}`);
    }
    assert.equal(new Set(looks).size, 3, `the bound knob shows three different positions for min / mid / max of ${param.name}`);
    await a.shot('canvas-17-param');
    return { metrics: { param: ref, range: [param.min, param.max] } };
  }),

  // R8.4 (live MIDI): a CC arriving at the Twin's MIDI input moves a knob bound to it on the canvas in "Live" mode.
  // The MIDI comes from a synthetic Web MIDI input: navigator.requestMIDIAccess is replaced before the app's scripts
  // run, so the window sees exactly one virtual input and never enumerates, opens or sends to a real port (the
  // physical FM-1 attached to the test machine is never touched). Its messages take the Twin's real input path
  // (Web MIDI onmidimessage -> routing -> MIDI IN -> live-value hub -> batched subscription -> canvas).
  'live MIDI from the Twin drives a bound knob on the canvas': scenario('live', async (a, page) => {
    await waitForShell(page);
    const names = (await page.evaluate(() => window.fm1box.listTools())).map((t) => t.name);
    const live = names.filter((n) => /^twin\.(midiState|liveValues)$/.test(n));
    if (live.length === 0) {
      return { status: 'BLOCKED', reason: `no Twin live-value source: none of twin.midiState / twin.liveValues is registered (twin tools: ${names.filter((n) => n.startsWith('twin.')).join(', ') || 'none'}). Needs CR-canvas-3 (twin package) before the canvas can subscribe.` };
    }
    await a.app.context().addInitScript(() => {
      const listeners = new Set();
      const input = {
        id: 'e2e-virtual-in', name: 'fBox e2e virtual MIDI', manufacturer: 'e2e', type: 'input', state: 'connected', connection: 'open', onmidimessage: null,
        addEventListener: (t, fn) => { if (t === 'midimessage') listeners.add(fn); }, removeEventListener: (t, fn) => { listeners.delete(fn); },
        open: async () => input, close: async () => input,
      };
      const access = { inputs: new Map([[input.id, input]]), outputs: new Map(), sysexEnabled: true, onstatechange: null, addEventListener() {}, removeEventListener() {} };
      Object.defineProperty(navigator, 'requestMIDIAccess', { configurable: true, value: async () => access });
      window.__e2eMidi = {
        send(bytes) {
          const e = { data: Uint8Array.from(bytes), timeStamp: performance.now(), target: input };
          input.onmidimessage?.(e);
          for (const fn of listeners) fn(e);
        },
      };
    });
    await page.reload();
    await page.waitForFunction(() => !!window.fm1box && !!window.__e2eMidi, null, { timeout: 30_000 });
    await openScreens(a, 'Canvas Live');
    const { sid, ids: [K] } = await seed(a, [{ type: 'knob', x: 60, y: 40, w: 80, h: 90, name: 'Live knob', props: { value: 0 } }]);
    await ok(a, 'screen.bindWidget', { screenId: sid, widgetId: K, prop: 'value', binding: { source: 'midi', ref: 'cc:74' } });
    await waitForProject(a, (q) => byId(q, sid, K).bindings?.value?.ref === 'cc:74', 'knob bound to CC 74');
    // the Twin enables Web MIDI (as its MIDI tab does) and routes the input to its MIDI IN by default
    const devices = await ok(a, 'twin.midi.devices', {});
    assert.deepEqual(devices.inputs.map((i) => [i.name, i.toTwin]), [['fBox e2e virtual MIDI', true]], `only the synthetic input is visible (${JSON.stringify(devices.inputs)})`);
    assert.deepEqual(devices.outputs, [], 'no MIDI output exists, so nothing can be sent anywhere');
    const before = await projectDoc(a);
    const depth = (await history(a)).recent.length;

    const liveBtn = page.locator('[data-testid="canvas-live"]');
    assert.match((await liveBtn.getAttribute('title')) ?? '', /live/i, 'the Live toggle has a tooltip');
    await liveBtn.click();
    await page.waitForFunction((sel) => document.querySelector(sel)?.hasAttribute('data-live-seq'), VIEWPORT);
    assert.equal(await liveBtn.getAttribute('aria-pressed'), 'true');

    const renderWith = async (values, fileName) => {
      const r = await ok(a, 'screen.render', { screenId: sid, scale: 1, values, fileName });
      const png = decodePng(r.absolutePath), px = await canvasPixels(page);
      let diff = 0;
      for (let i = 0; i < px.length; i += 4) if (px[i] !== png.rgba[i] || px[i + 1] !== png.rgba[i + 1] || px[i + 2] !== png.rgba[i + 2]) diff++;
      return { diff, px };
    };
    const knobHash = (px) => { let h = 0; for (let y = 40; y < 130; y++) for (let x = 60; x < 140; x++) { const i = (y * 240 + x) * 4; h = (h * 31 + px[i] * 7 + px[i + 1] * 3 + px[i + 2]) | 0; } return h; };
    const looks = [], latencies = [];
    for (const cc of [0, 64, 127]) {
      const t0 = Date.now();
      await page.evaluate((v) => window.__e2eMidi.send([0xb0, 74, v]), cc);
      // the tool reads the same hub the canvas subscribes to
      let lv;
      const deadline = Date.now() + 5000;
      for (;;) {
        lv = await ok(a, 'twin.liveValues', {});
        if (lv.values.midi['cc:74'] === cc || Date.now() > deadline) break;
        await page.waitForTimeout(20);
      }
      assert.equal(lv.values.midi['cc:74'], cc, `twin.liveValues reports CC 74 = ${cc}`);
      assert.equal(lv.channels['1'].cc['74'], cc, 'per-channel state (channel 1)');
      assert.ok(lv.sources['fBox e2e virtual MIDI']?.messages >= 1, `the Web MIDI input is named as the source (${JSON.stringify(lv.sources)})`);
      await page.waitForFunction(([sel, seq]) => Number(document.querySelector(sel)?.getAttribute('data-live-seq')) >= seq, [VIEWPORT, lv.seq], { timeout: 5000 });
      latencies.push(Date.now() - t0);
      await settle(page);
      const d = await renderWith({ midi: { 'cc:74': cc } }, `e2e-live-${cc}.png`);
      assert.equal(d.diff, 0, `canvas in Live mode equals screen.render with CC 74 = ${cc}`);
      looks.push(knobHash(d.px));
    }
    assert.equal(new Set(looks).size, 3, 'the bound knob shows three different positions for CC 74 = 0 / 64 / 127');
    await a.shot('canvas-18-live');

    // live values are a preview: the project and its history are unchanged
    const after = await projectDoc(a);
    assert.deepEqual(after.screens, before.screens, 'live values never modify the project');
    assert.equal((await history(a)).recent.length, depth, 'no undo step was recorded');

    // Live off: the knob is back at its stored value
    await liveBtn.click();
    await page.waitForFunction((sel) => !document.querySelector(sel)?.hasAttribute('data-live-seq'), VIEWPORT);
    await settle(page);
    assert.equal((await diffAgainstRender(a, sid, 'e2e-live-off.png')).diff, 0, 'with Live off the canvas equals screen.render without values');
    return { metrics: { liveValueTool: live.join(', '), midiToCanvasMs: latencies } };
  }),

  // OP-10 (partial): a screen studied in another firmware (the official open FM-1 app source, GPL-3.0-only per its
  // LICENSE.md) is copied with the Anatomy workspace's own "Copy to project" button into the project as a component
  // of real canvas widgets, placed from the library and edited by hand. One open-source firmware only; widgets whose
  // position the original computes are stacked, and the test checks that this is stated to the operator.
  'OP-10: a screen studied in another firmware becomes an editable component on the canvas': scenario('op10', async (a, page) => {
    const src = fileURLToPath(new URL('../../../vendor/upstream/m-vave__fm1_open', import.meta.url));
    if (!existsSync(join(src, 'app'))) return { status: 'BLOCKED', reason: `firmware source tree not present at ${src}` };
    await openScreens(a, 'Canvas OP-10');
    const sid = await addScreenViaUi(a);
    const t0 = Date.now();
    const an = await a.tool('anatomy.analyze', { firmwareId: 'local:fm1_open-e2e', name: 'fm1_open', version: 'e2e', sourceDir: src, license: 'GPL-3.0-only', sourceAvailability: 'open' });
    assert.equal(an.ok, true, `anatomy.analyze: ${JSON.stringify(an.error ?? '').slice(0, 400)}`);
    const analyseMs = Date.now() - t0;
    const list = await ok(a, 'anatomy.widgets', { firmwareId: 'local:fm1_open-e2e', limit: 300 });
    assert.ok(list.totals.screens > 0 && list.totals.convertible > 0, `the widget study found screens (${JSON.stringify(list.totals)})`);
    // the studied screen with the most convertible elements that all have constant geometry
    const pick = [...list.screens].sort((x, y) => y.convertible - x.convertible).find((s) => s.convertible >= 2);
    assert.ok(pick, 'a studied screen with at least two convertible elements');
    const before = await projectDoc(a);
    const depthBeforeCopy = (await history(a)).recent.length;

    // the copy is made the way an operator makes it: Anatomy workspace → Widgets → the routine → "Copy to project"
    await page.click('.fm-workspace-tabs [data-tab="anatomy"]');
    await page.waitForSelector('[data-testid="dock"][data-workspace="anatomy"]');
    await showPanel(page, 'Anatomy', 'anatomy-panel');
    await page.click('[data-testid="anatomy-panel"] [role="tablist"][aria-label="Anatomy views"] [data-tab="widgets"]');
    await page.waitForSelector('[data-testid="anatomy-widget-screens"] tr[data-clickable]', { timeout: 20_000 });
    const sameName = list.screens.filter((s) => s.name === pick.name);
    const row = page.locator('[data-testid="anatomy-widget-screens"] tr[data-clickable]').filter({ has: page.locator('td:first-child', { hasText: new RegExp(`^${pick.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) }) }).nth(sameName.findIndex((s) => s.id === pick.id));
    await row.click();
    const copyBtn = page.locator('[data-testid="anatomy-copy-widgets"]');
    await copyBtn.waitFor({ state: 'visible', timeout: 20_000 });
    const addScreenBox = page.locator('.ana-toolbar label', { hasText: 'Also add a screen' }).locator('input');
    assert.equal(await addScreenBox.isChecked(), true, '"Also add a screen" is on by default');
    await a.shot('canvas-13-op10-anatomy');
    await copyBtn.click();
    let p = await waitForProject(a, (q) => Object.keys(q.components).length === Object.keys(before.components).length + 1, 'the Anatomy copy button added a component');
    const comp = Object.values(p.components).find((c) => !before.components[c.id]);
    const copiedScreenId = p.screenOrder.find((id) => !before.screens[id]);
    assert.ok(copiedScreenId, 'the copy also added a screen holding the copied widgets');
    assert.equal((await history(a)).recent.length, depthBeforeCopy + 1, 'copying is one undo step');
    assert.equal(comp.provenance?.license, 'GPL-3.0-only', 'the original licence travels with the component');
    assert.equal(comp.provenance?.confidence, 'inferred', 'the widget mapping is labelled inferred, not verified');
    assert.match(comp.provenance?.origin ?? '', /^anatomy:local:fm1_open-e2e$/, 'provenance names the studied firmware');
    const kids = comp.root.children ?? [comp.root];
    const kinds = kids.map((c) => c.type);
    assert.ok(!kinds.includes('image'), `real widgets, not a flattened bitmap (${kinds.join(', ')})`);
    // how much of the original layout was recovered is stated, not hidden: "<n> positioned ..., <m> stacked"
    const m = /(\d+) positioned from constant arguments, (\d+) stacked/.exec(comp.provenance?.note ?? '');
    assert.ok(m, `the provenance note states the positioned / stacked counts (${comp.provenance?.note})`);
    const positioned = Number(m[1]), stacked = Number(m[2]);
    assert.equal(positioned + stacked, kids.length, 'positioned + stacked = copied widgets');
    assert.match(p.screens[copiedScreenId].notes ?? '', new RegExp(`${positioned} positioned from constant arguments, ${stacked} stacked`), 'the added screen carries the same statement');
    const toastText = await page.locator('.fm-toasts .fm-toast', { hasText: 'editable widget' }).first().textContent({ timeout: 5000 });
    assert.match(toastText, new RegExp(`Copied ${kids.length} editable widget\\(s\\).*${positioned} positioned, ${stacked} stacked`), `the operator is told how many positions were invented (toast: ${toastText})`);
    assert.equal(widgetsOf(p, copiedScreenId).length, kids.length, 'the added screen holds the copied widgets');

    // back to the screen editor: the library lists the component; drag it onto the screen with the mouse
    await page.click('.fm-workspace-tabs [data-tab="screens"]');
    await page.waitForSelector('[data-testid="dock"][data-workspace="screens"]');
    await page.click(`.fmc-screen-tabs [data-screen="${sid}"]`);
    await page.waitForSelector(`${VIEWPORT}[data-screen="${sid}"]`);
    await showLibrary(page);
    const item = `[data-testid="widget-library"] [data-component="${comp.id}"]`;
    await page.waitForSelector(item);
    const inst = await dropFromLibrary(a, sid, item, 120, 120);
    assert.equal(inst.componentId, comp.id);
    await settle(page);
    let d = await diffAgainstRender(a, sid, 'e2e-op10.png');
    assert.equal(d.diff, 0, `canvas equals screen.render with the copied firmware widgets (first difference: ${JSON.stringify(d.first)})`);
    const lit = nonBackground(d.px, 240, { x: 0, y: 0, w: 240, h: 240 });
    assert.ok(lit > 0, `the copied widgets are painted (${lit} pixels)`);
    await a.shot('canvas-13-op10-component');
    // edit one copied widget by hand: enter the instance with a double-click on one of its children and nudge it.
    // Pick a child whose centre no later sibling covers (that is the one a deep hit-test returns).
    const inside = (c, x, y) => x >= c.x && x < c.x + c.w && y >= c.y && y < c.y + c.h;
    const kidsOf = inst.children ?? [];
    const child = kidsOf.find((c, i) => {
      if (c.w < 3 || c.h < 3 || c.locked || c.visible === false) return false;
      const cx = c.x + Math.floor(c.w / 2), cy = c.y + Math.floor(c.h / 2);
      return !kidsOf.slice(i + 1).some((o) => o.visible !== false && inside(o, cx, cy)) && inst.x + cx < 240 && inst.y + cy < 240;
    });
    assert.ok(child, `an editable copied widget is reachable on the canvas (children: ${kidsOf.map((c) => `${c.type}@${c.x},${c.y} ${c.w}x${c.h}`).join('; ')})`);
    const v = await view(page);
    const cx = inst.x + child.x + Math.floor(child.w / 2), cy = inst.y + child.y + Math.floor(child.h / 2);
    await page.mouse.dblclick(at(v, cx, cy).x, at(v, cx, cy).y);
    await waitSelection(page, [child.id], `double-click selects the copied ${child.type} inside the instance`);
    await page.keyboard.press('ArrowRight');
    p = await waitForProject(a, (q) => byId(q, sid, inst.id).children.find((c) => c.id === child.id).x === child.x + 1, 'the copied widget is nudged like any widget');
    assert.deepEqual(p.components[comp.id], comp, 'the component itself is unchanged by editing an instance');
    await settle(page);
    assert.equal((await diffAgainstRender(a, sid, 'e2e-op10.png')).diff, 0, 'canvas equals screen.render after the edit');
    // undo: the nudge, the placement, then the copy itself (component and added screen go together)
    await page.locator(VIEWPORT).focus();
    await page.keyboard.press('Control+z');
    await waitForProject(a, (q) => byId(q, sid, inst.id)?.children.find((c) => c.id === child.id).x === child.x, 'undo the nudge');
    await page.keyboard.press('Control+z');
    await waitForProject(a, (q) => widgetsOf(q, sid).length === 0, 'undo the placement');
    await page.keyboard.press('Control+z');
    p = await waitForProject(a, (q) => !q.components[comp.id] && !q.screens[copiedScreenId], 'undo the copy: component and added screen are gone');
    return { metrics: { analyseMs, studiedScreens: list.totals.screens, convertibleElements: list.totals.convertible, copiedScreen: pick.name, copiedWidgets: kids.length, positioned, stacked, paintedPixels: lit, firmwaresCopiedFrom: 1 } };
  }),

  // R17.1: editor feedback 16–33 ms. A drag over a busy screen: per-frame work, input-to-canvas latency, frame
  // intervals, and no DOM work outside the canvas while dragging.
  'performance: drag frame time p50 / p95 on a 48-widget screen; edit-to-pixels latency': scenario('perf', async (a, page) => {
    await openScreens(a, 'Canvas Perf');
    const types = ['knob', 'fader', 'meter', 'text', 'rect', 'ellipse', 'waveform', 'scope', 'envelope', 'sequencer', 'list', 'icon'];
    const widgets = [];
    for (let i = 0; i < 48; i++) {
      const type = types[i % types.length];
      widgets.push({ type, x: (i % 8) * 30, y: Math.floor(i / 8) * 40, w: 28, h: 38, name: `${type} ${i}` });
    }
    const { sid, ids } = await seed(a, widgets);
    const v = await view(page);
    await page.click(toolbar('Snap to grid'));
    const target = ids[9]; // fader at (30,40)
    const start = at(v, 44, 58);
    // instrumentation (test side only): frame intervals, per-frame canvas work, input → painted latency, DOM mutations
    await page.evaluate((sel) => {
      const host = document.querySelector(sel);
      const OWN = ['screen-editor', 'widget-inspector', 'layers-panel', 'widget-library', 'screen-inspector'];
      const rec = { intervals: [], work: [], latency: [], mutations: 0, mutatedOutside: new Set(), samples: [], ownBursts: 0, ownLast: -1e9 };
      let last = 0, running = true, firstInput = null, armed = false, t0 = 0;
      const loop = (ts) => { if (last) rec.intervals.push(ts - last); last = ts; if (running) requestAnimationFrame(loop); };
      requestAnimationFrame(loop);
      // capture phase: runs before the editor's own pointermove handler, so this frame callback runs before the editor's
      const before = (e) => { if (e.target !== host && !host.contains(e.target)) return; if (firstInput == null) firstInput = e.timeStamp; if (!armed) { armed = true; requestAnimationFrame(() => { t0 = performance.now(); }); } };
      // bubble phase on window: runs after the editor's handler, so this frame callback runs after the editor painted
      const after = () => { if (!armed || rec._afterArmed) return; rec._afterArmed = true; requestAnimationFrame(() => { const t1 = performance.now(); rec.work.push(t1 - t0); rec.latency.push(t1 - firstInput); firstInput = null; armed = false; rec._afterArmed = false; }); };
      window.addEventListener('pointermove', before, true);
      window.addEventListener('pointermove', after, false);
      const mo = new MutationObserver((list) => { for (const m of list) { if (host.contains(m.target)) continue; rec.mutations++; const el = m.target.nodeType === 1 ? m.target : m.target.parentElement; const owner = el?.closest('[data-testid]')?.getAttribute('data-testid') ?? el?.className ?? '?'; rec.mutatedOutside.add(owner); if (OWN.includes(owner)) { const now = performance.now(); if (now - rec.ownLast > 8) rec.ownBursts++; rec.ownLast = now; } if (rec.samples.length < 12) rec.samples.push(`${owner}: ${m.type} ${m.attributeName ?? ''} on ${el?.tagName}.${String(el?.className ?? '').slice(0, 40)} ${el?.getAttribute?.('aria-label') ?? ''} @${Math.round(performance.now())}`); } });
      mo.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
      window.__perf = { rec, stop: () => { running = false; mo.disconnect(); window.removeEventListener('pointermove', before, true); window.removeEventListener('pointermove', after, false); } };
    }, VIEWPORT);
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(start.x + 4, start.y + 4, { steps: 2 });
    // reset after the first moves (selection change re-renders the inspector once, by design)
    await settle(page);
    await page.evaluate(() => { const r = window.__perf.rec; r.intervals.length = 0; r.work.length = 0; r.latency.length = 0; r.mutations = 0; r.mutatedOutside.clear(); r.samples.length = 0; r.ownBursts = 0; });
    const path = [];
    for (let i = 1; i <= 90; i++) path.push({ x: start.x + 4 + Math.round(Math.sin(i / 14) * 60 * v.zoom / 2), y: start.y + 4 + Math.round(i * 0.9 * v.zoom / 2) });
    for (const pt of path) await page.mouse.move(pt.x, pt.y);
    await settle(page);
    const rec = await page.evaluate(() => { const r = window.__perf.rec; window.__perf.stop(); return { intervals: r.intervals, work: r.work, latency: r.latency, mutations: r.mutations, outside: [...r.mutatedOutside], samples: r.samples, ownBursts: r.ownBursts }; });
    await page.mouse.up();
    const last = path.at(-1);
    const dx = Math.round((last.x - start.x) / v.zoom), dy = Math.round((last.y - start.y) / v.zoom);
    const p = await waitForProject(a, (q) => byId(q, sid, target).x !== 30 || byId(q, sid, target).y !== 40, 'the drag moved the fader');
    assert.ok(Math.abs(byId(p, sid, target).x - (30 + dx)) <= 1 && Math.abs(byId(p, sid, target).y - (40 + dy)) <= 1, `the fader followed the pointer (${byId(p, sid, target).x},${byId(p, sid, target).y} vs ${30 + dx},${40 + dy})`);
    await settle(page);
    assert.equal((await diffAgainstRender(a, sid, 'e2e-perf.png')).diff, 0, 'canvas equals screen.render after the drag');
    const s = (arr) => [...arr].sort((x, y) => x - y);
    const work = s(rec.work), lat = s(rec.latency), iv = s(rec.intervals);
    assert.ok(work.length >= 20, `enough drag frames measured (${work.length})`);
    const m = {
      widgets: ids.length, dragFrames: work.length,
      dragFrameWorkP50Ms: round1(pct(work, 50)), dragFrameWorkP95Ms: round1(pct(work, 95)), dragFrameWorkMaxMs: round1(work.at(-1)),
      inputToCanvasP50Ms: round1(pct(lat, 50)), inputToCanvasP95Ms: round1(pct(lat, 95)),
      frameIntervalP50Ms: round1(pct(iv, 50)), frameIntervalP95Ms: round1(pct(iv, 95)),
      domMutationsOutsideCanvasDuringDrag: rec.mutations, mutatedOutside: rec.outside,
    };
    assert.ok(m.dragFrameWorkP95Ms <= 16, `per-frame editor work during the drag fits a 60 Hz frame (p95 ${m.dragFrameWorkP95Ms} ms)`);
    assert.ok(m.inputToCanvasP95Ms <= 33, `input to canvas p95 within the 16–33 ms target (${m.inputToCanvasP95Ms} ms)`);
    // the screen editor's own panels (toolbar, tabs, layers, library, inspector) do no DOM work per pointer move: at
    // most one update burst during the whole drag (the inspector's debounced cost estimate, 200 ms after the start);
    // other packages' panels that mirror the project (resource bar, flow thumbnails) are reported in the metrics
    m.editorPanelUpdateBurstsDuringDrag = rec.ownBursts;
    m.pointerMovesDuringDrag = path.length;
    assert.ok(rec.ownBursts <= 1, `no React render of the screen editor panels per pointer move (${rec.ownBursts} update bursts over ${path.length} moves; samples: ${rec.samples.join(' | ')})`);

    // edit-to-pixels: a property edit in the inspector on the same busy screen (rect #4 at 120,0 28x38)
    const R = ids[4];
    await clickAt(page, v, 134, 19);
    await waitSelection(page, [R]);
    const fill = page.locator(`[data-testid="widget-inspector"][data-widget="${R}"] input[aria-label="Fill hex"]`);
    const edits = [];
    for (const colour of ['#00FFFF', '#FF00FF', '#FFFF00']) {
      await fill.click();
      await page.keyboard.press('Control+a');
      await page.keyboard.type(colour);
      await armPixelProbe(page, 'Enter', 134, 19);
      await page.keyboard.press('Enter');
      const probe = await readPixelProbe(page);
      assert.ok(!probe.timeout && probe.frames <= 1, `${colour}: on the canvas by the next frame (${JSON.stringify(probe)})`);
      edits.push(probe.ms);
    }
    m.editToPixelsMs = edits.map(round1);
    assert.ok(Math.max(...edits) <= 33, `edit-to-pixels within 33 ms (${m.editToPixelsMs.join(', ')})`);

    // cached resource estimate (R17.1: within 500 ms): from the Enter that commits a new width to the updated
    // "Draw cost" in the inspector's cost section (the estimate is debounced by 200 ms by design)
    await page.locator('[data-testid="widget-inspector"] button.fm-section-toggle', { hasText: 'Resource cost (estimate)' }).click();
    await page.waitForSelector('[data-testid="widget-inspector"] dd[title^="Relative units"]');
    const costMs = [];
    for (const width of [40, 56, 30, 48, 34]) {
      const wIn = page.locator(`[data-testid="widget-inspector"][data-widget="${R}"] input[aria-label="W"]`);
      await wIn.click();
      await page.keyboard.press('Control+a');
      await page.keyboard.type(String(width));
      await page.evaluate(() => {
        const dd = document.querySelector('[data-testid="widget-inspector"] dd[title^="Relative units"]');
        const before = dd.textContent;
        window.__cost = { done: false };
        let t0 = 0;
        const onKey = (e) => { if (e.key === 'Enter') { t0 = e.timeStamp; window.removeEventListener('keydown', onKey, true); } };
        window.addEventListener('keydown', onKey, true);
        const mo = new MutationObserver(() => {
          const cur = document.querySelector('[data-testid="widget-inspector"] dd[title^="Relative units"]');
          if (t0 && cur && cur.textContent !== before) { window.__cost = { done: true, ms: performance.now() - t0, before, after: cur.textContent }; mo.disconnect(); }
        });
        mo.observe(document.querySelector('[data-testid="widget-inspector"]'), { subtree: true, childList: true, characterData: true });
      });
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => window.__cost?.done === true, null, { timeout: 3000 });
      costMs.push((await page.evaluate(() => window.__cost)).ms);
    }
    const cs = [...costMs].sort((x, y) => x - y);
    m.costEstimateMs = costMs.map(round1);
    m.costEstimateP50Ms = round1(pct(cs, 50));
    m.costEstimateP95Ms = round1(pct(cs, 95));
    assert.ok(m.costEstimateP95Ms <= 500, `cached resource estimate updates within 500 ms of the edit (p95 ${m.costEstimateP95Ms} ms)`);

    // preview: screen.render of this 48-widget screen (tool round trip: compile, rasterize, PNG encode, write)
    const renderMs = [];
    for (let i = 0; i < 7; i++) { const t0 = performance.now(); await ok(a, 'screen.render', { screenId: sid, scale: 1, fileName: 'e2e-perf-preview.png' }); renderMs.push(performance.now() - t0); }
    const rs = [...renderMs].sort((x, y) => x - y);
    m.previewRenderMs = renderMs.map(round1);
    m.previewRenderP50Ms = round1(pct(rs, 50));
    m.previewRenderP95Ms = round1(pct(rs, 95));
    assert.ok(m.previewRenderP95Ms <= 100, `screen.render preview within 100 ms (p95 ${m.previewRenderP95Ms} ms)`);

    // what these numbers were measured on (latencies are to the canvas backing store, not to the photons on the panel)
    const gpu = await page.evaluate(() => {
      try {
        const gl = document.createElement('canvas').getContext('webgl');
        const ext = gl && gl.getExtension('WEBGL_debug_renderer_info');
        return ext ? { vendor: gl.getParameter(ext.UNMASKED_VENDOR_WEBGL), renderer: gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) } : { renderer: gl ? gl.getParameter(gl.RENDERER) : 'no webgl' };
      } catch (e) { return { renderer: `unavailable: ${e.message}` }; }
    });
    const win = await page.evaluate(() => ({ innerWidth, innerHeight, devicePixelRatio, refreshEstimate: null }));
    m.hardware = {
      cpu: cpus()[0]?.model?.trim(), logicalCpus: cpus().length, memoryGb: Math.round(totalmem() / 2 ** 30), platform: `${process.platform} ${process.arch}`,
      gpu, window: { width: win.innerWidth, height: win.innerHeight, devicePixelRatio: win.devicePixelRatio }, canvasZoom: v.zoom,
      note: 'Latencies end when the canvas backing store holds the new pixels (getImageData / a frame after putImageData), not at on-screen presentation; frame intervals far below 16.7 ms mean the e2e window is not vsync-limited, so these are lower bounds on perceived feedback.',
    };
    return { metrics: m };
  }),
};

// Development convenience: E2E_ONLY=<substring> runs only the tests whose name contains it.
if (process.env.E2E_ONLY) for (const k of Object.keys(tests)) if (!k.includes(process.env.E2E_ONLY)) delete tests[k];

// Screen-flow editor and motion timeline (§8 second paragraph; R8.5 R8.6 R8.7 R8.8 R17.1) in the real app.
// Everything that claims interaction uses real pointer / keyboard input; tools are used for setup and as the oracle.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync, inflateSync } from 'node:zlib';

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
/** CRC-32 of a PNG chunk (type + data). */
function crc32(buf) { let c = 0xffffffff; for (const b of buf) c = CRC_TABLE[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
/** Write an 8-bit RGBA PNG; `px(x, y)` returns [r, g, b, a]. */
function writePng(path, w, h, px) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.set(px(x, y), y * (w * 4 + 1) + 1 + x * 4);
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td)); return Buffer.concat([len, td, crc]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  writeFileSync(path, Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}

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

/** Minimal PNG decoder (8-bit RGB / RGBA, non-interlaced, all five filters) → {width, height, rgb: Uint8Array}. */
function decodePng(buf) {
  assert.equal(buf.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', 'PNG signature');
  let o = 8, width = 0, height = 0, colorType = 0;
  const idat = [];
  while (o < buf.length) {
    const len = buf.readUInt32BE(o); const type = buf.toString('ascii', o + 4, o + 8); const data = buf.subarray(o + 8, o + 8 + len);
    if (type === 'IHDR') { width = data.readUInt32BE(0); height = data.readUInt32BE(4); assert.equal(data[8], 8, 'bit depth 8'); colorType = data[9]; assert.equal(data[12], 0, 'not interlaced'); }
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    o += 12 + len;
  }
  const bpp = colorType === 6 ? 4 : colorType === 2 ? 3 : assert.fail(`unsupported PNG colour type ${colorType}`);
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * bpp;
  const out = new Uint8Array(width * height * bpp);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)];
    for (let x = 0; x < stride; x++) {
      const v = raw[y * (stride + 1) + 1 + x];
      const a = x >= bpp ? out[y * stride + x - bpp] : 0;
      const b = y > 0 ? out[(y - 1) * stride + x] : 0;
      const c = x >= bpp && y > 0 ? out[(y - 1) * stride + x - bpp] : 0;
      let p;
      if (f === 0) p = 0; else if (f === 1) p = a; else if (f === 2) p = b; else if (f === 3) p = (a + b) >> 1;
      else { const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c); p = pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      out[y * stride + x] = (v + p) & 255;
    }
  }
  const rgb = new Uint8Array(width * height * 3);
  for (let i = 0; i < width * height; i++) { rgb[i * 3] = out[i * bpp]; rgb[i * 3 + 1] = out[i * bpp + 1]; rgb[i * 3 + 2] = out[i * bpp + 2]; }
  return { width, height, rgb };
}

const TL = '[data-panel="motion.timeline"]';
const tlGrid = (page) => page.locator(`${TL} canvas[aria-label="Timeline tracks and keyframes"]`);
/** "t / duration ms" label of the timeline toolbar → {t, d}. */
const tlTime = (page) => page.evaluate((sel) => {
  const s = [...document.querySelectorAll(`${sel} .fm-motion-toolbar span`)].find((x) => /^\d+ \/ \d+ ms$/.test(x.textContent ?? ''));
  const m = /^(\d+) \/ (\d+) ms$/.exec(s?.textContent ?? '');
  return m ? { t: Number(m[1]), d: Number(m[2]) } : null;
}, TL);
/** RGB bytes of the transition preview canvas, as base64 (the canvas holds the display-resolution frame). */
const previewRgb = async (page) => {
  const r = await page.evaluate((sel) => {
    const c = document.querySelector(`${sel} canvas[aria-label="Transition preview"]`);
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    const rgb = new Uint8Array(c.width * c.height * 3);
    for (let i = 0, j = 0; i < d.length; i += 4) { rgb[j++] = d[i]; rgb[j++] = d[i + 1]; rgb[j++] = d[i + 2]; }
    let s = '';
    for (let i = 0; i < rgb.length; i += 0x8000) s += String.fromCharCode.apply(null, rgb.subarray(i, i + 0x8000));
    return { w: c.width, h: c.height, b64: btoa(s) };
  }, TL);
  return { width: r.w, height: r.h, rgb: new Uint8Array(Buffer.from(r.b64, 'base64')) };
};
function diffRgb(a, b) {
  assert.deepEqual([a.width, a.height], [b.width, b.height], 'same frame size');
  let n = 0, first = null;
  for (let i = 0; i < a.rgb.length; i += 3) {
    if (a.rgb[i] !== b.rgb[i] || a.rgb[i + 1] !== b.rgb[i + 1] || a.rgb[i + 2] !== b.rgb[i + 2]) {
      n++;
      if (!first) { const p = i / 3; first = { x: p % a.width, y: Math.floor(p / a.width), got: [...a.rgb.subarray(i, i + 3)], want: [...b.rgb.subarray(i, i + 3)] }; }
    }
  }
  return { mismatched: n, first };
}
/** Layout of the timeline grid canvas in page coordinates (mirrors timeline.ts DEFAULT_TIMELINE_LAYOUT). */
async function tlGeometry(page) {
  const box = await tlGrid(page).boundingBox();
  assert.ok(box && box.width > 300, `timeline grid is laid out (${JSON.stringify(box)})`);
  const labelWidth = 132, padRight = 14, rulerHeight = 22, rowHeight = 24;
  const span = box.width - labelWidth - padRight;
  return {
    box, rulerY: box.y + rulerHeight / 2,
    xOf: (t, d) => box.x + labelWidth + (t / d) * span,
    rowY: (row) => box.y + rulerHeight + row * rowHeight + rowHeight / 2,
  };
}
/** Wait until the timeline label shows time `want` (±tol ms). */
const waitTlTime = (page, want, tol = 1) => page.waitForFunction(([sel, w, tol]) => {
  const s = [...document.querySelectorAll(`${sel} .fm-motion-toolbar span`)].find((x) => /^\d+ \/ \d+ ms$/.test(x.textContent ?? ''));
  const t = Number(/^(\d+)/.exec(s?.textContent ?? '')?.[1] ?? -1);
  return Math.abs(t - w) <= tol;
}, [TL, want, tol]);
/**
 * Oracle check: render the main-process frames of the two screens once (screen.render), then compare the
 * preview canvas at the current playhead with motion.renderFrames for the motion's current state.
 */
async function makeOracle(a, fromId, toId) {
  const f = ok(await a.tool('screen.render', { screenId: fromId, fileName: `or-${fromId}.png` }), 'screen.render from');
  const t = ok(await a.tool('screen.render', { screenId: toId, fileName: `or-${toId}.png` }), 'screen.render to');
  const projectDir = f.absolutePath.slice(0, f.absolutePath.length - f.path.length);
  let n = 0;
  return async (motionId, what) => {
    const time = (await tlTime(a.page)).t;
    const px = await previewRgb(a.page);
    const r = ok(await a.tool('motion.renderFrames', { motionId, from: { path: f.path }, to: { path: t.path }, times: [time], output: 'frames', name: `oracle-${n++}` }), `motion.renderFrames (${what})`);
    const diff = diffRgb(px, decodePng(readFileSync(join(projectDir, r.files[0]))));
    assert.equal(diff.mismatched, 0, `${what} at ${time} ms: preview differs from motion.renderFrames in ${diff.mismatched} px (first ${JSON.stringify(diff.first)})`);
    return { time, hash: r.hashes[0] };
  };
}

/**
 * Controls (button / select / input) inside `rootSelector` that have no tooltip: neither their own title nor
 * one on the NumberInput wrapper. The product generates its documentation from these tooltips.
 * Collapsible section headers come from the shared editor kit (`Section`, packages/editor), which has no
 * tooltip prop: they are outside this package and are excluded here (change request filed for the kit).
 */
const untitledControls = (page, rootSelector) => page.evaluate((sel) => [...document.querySelectorAll(sel)].flatMap((root) => [...root.querySelectorAll('button, select, input, textarea')])
  .filter((el) => el.offsetParent !== null && !el.classList.contains('fm-section-toggle') && !(el.getAttribute('title') || el.closest('.fm-number')?.getAttribute('title')))
  .map((el) => `${el.tagName.toLowerCase()}[${el.getAttribute('aria-label') ?? el.textContent?.trim().slice(0, 30) ?? ''}]`), rootSelector);

/** Click a transition's label in the flow editor (real pointer) so that the timeline shows its motion. */
async function selectEdge(a, edgeId) {
  const label = a.page.locator(`[data-panel="motion.flowEditor"] [data-edge="${edgeId}"]`);
  await label.click();
  await a.page.waitForFunction((id) => document.querySelector(`[data-edge="${id}"]`)?.classList.contains('is-selected'), edgeId);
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
      // R17.1: preview feedback ≤ 100 ms. The clock starts in the page BEFORE the edit is sent (so the tool
      // round trip, the project broadcast and the repaint all count) and stops on the first animation frame
      // whose thumbnail pixels show the new background.
      const before = await thumbInfo(page, ids[1]);
      const repaintMs = [];
      const toolMs = [];
      for (const bg of ['#a00000', '#00a000', '#0000a0', '#a0a000', '#00a0a0', '#a000a0', '#a00000', '#00a000', '#0000a0', '#a0a000', '#00a0a0', '#a00000']) {
        await page.evaluate(([id, want]) => {
          const w = window;
          w.__thumbT0 = performance.now(); w.__thumbMs = null;
          const tick = () => {
            const c = document.querySelector(`[data-panel="motion.flowEditor"] [data-screen="${id}"] canvas.fm-motion-thumb`);
            const d = c?.getContext('2d').getImageData(2, 2, 1, 1).data;
            if (d && d[0] === want[0] && d[1] === want[1] && d[2] === want[2]) w.__thumbMs = performance.now() - w.__thumbT0;
            else if (performance.now() - w.__thumbT0 < 5000) requestAnimationFrame(tick);
          };
          requestAnimationFrame(tick);
        }, [ids[1], expand565(rgb565(bg))]);
        const tc = Date.now();
        ok(await a.tool('screen.rename', { screenId: ids[1], background: bg }), 'screen.rename');
        toolMs.push(Date.now() - tc);
        await page.waitForFunction(() => window.__thumbMs != null, null, { timeout: 5000 });
        repaintMs.push(Math.round(await page.evaluate(() => window.__thumbMs) * 10) / 10);
      }
      const rp = pct(repaintMs);
      assert.ok(rp.p95 <= 100, `thumbnail repaints within 100 ms of a screen edit (R17.1): ${repaintMs.join(', ')} ms (tool round trips ${toolMs.join(', ')} ms)`);
      const after = await thumbInfo(page, ids[1]);
      assert.notEqual(after.hash, before.hash, 'thumbnail repainted');
      // a fourth screen appears as a fourth node; removing it removes the node
      const extra = ok(await a.tool('screen.add', { name: 'Extra', background: '#202020' }), 'screen.add').screenId;
      await flowNode(page, extra).waitFor({ timeout: 5000 });
      ok(await a.tool('screen.remove', { screenId: extra }), 'screen.remove');
      await flowNode(page, extra).waitFor({ state: 'detached', timeout: 5000 });
      await assertClean(a, errors);
      return { metrics: { nodes: ids.length, thumbnailCssPx: after.cssW, thumbRepaintAfterEditMs: repaintMs.join('/'), thumbRepaintP50: rp.p50, thumbRepaintMax: rp.max, screenRenameToolRoundTripMs: toolMs.join('/') } };
    } finally { await a.cleanup(); }
  },

  async 'thumbnails and the timeline preview draw image assets exactly like screen.render'({ launchApp }) {
    const a = await launchApp();
    const errors = watch(a.page);
    const { page } = a;
    try {
      const [home, menu] = await setup(a, 'Flow Images', { workspace: false });
      // a 40x24 opaque gradient PNG, written next to the workspace and imported as an image asset
      const w = 40, h = 24;
      const pngPath = join(a.workspace, 'gradient.png');
      writePng(pngPath, w, h, (x, y) => [x * 6, y * 10, 255 - x * 6, 255]);
      const assetId = ok(await a.tool('screen.importImage', { path: pngPath, name: 'gradient' }), 'screen.importImage').assetId;
      ok(await a.tool('screen.addWidget', { screenId: home, type: 'image', x: 150, y: 90, w, h, props: { assetId } }), 'screen.addWidget image');
      ok(await a.tool('screen.addWidget', { screenId: menu, type: 'image', x: 10, y: 200, w, h, props: { assetId } }), 'screen.addWidget image 2');
      await openMotionWorkspace(a);
      const thumbRgb = (id) => page.evaluate((sid) => {
        const c = document.querySelector(`[data-panel="motion.flowEditor"] [data-screen="${sid}"] canvas.fm-motion-thumb`);
        const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
        const rgb = []; for (let i = 0; i < d.length; i += 4) rgb.push(d[i], d[i + 1], d[i + 2]);
        return { width: c.width, height: c.height, rgb };
      }, id);
      for (const id of [home, menu]) {
        const r = ok(await a.tool('screen.render', { screenId: id, fileName: `img-${id}.png` }), 'screen.render');
        const want = decodePng(readFileSync(r.absolutePath));
        let diff;
        // the asset pixels arrive asynchronously (converted in the main process): allow the thumbnail to repaint
        const deadline = Date.now() + 5000;
        do { const t = await thumbRgb(id); diff = diffRgb({ ...t, rgb: Uint8Array.from(t.rgb) }, want); if (!diff.mismatched) break; await page.waitForTimeout(100); } while (Date.now() < deadline);
        assert.equal(diff.mismatched, 0, `thumbnail of ${id} differs from screen.render in ${diff.mismatched} px (first ${JSON.stringify(diff.first)})`);
        const thumb = `[data-panel="motion.flowEditor"] [data-screen="${id}"] canvas.fm-motion-thumb`;
        assert.equal(await page.getAttribute(thumb, 'data-assets'), null, 'a thumbnail with its images loaded is not flagged');
        assert.equal(await page.getAttribute(thumb, 'title'), null, 'and its tooltip carries no asset warning');
      }
      // the timeline preview of a transition between them
      const edgeId = ok(await a.tool('flow.addTransition', { from: home, to: menu, trigger: { type: 'button', ref: 'button.PLAY', event: 'press' } }), 'flow.addTransition').edgeId;
      const motionId = ok(await a.tool('motion.create', { preset: 'scroll', direction: 'up', durationMs: 300, assignToEdgeId: edgeId }), 'motion.create').motionId;
      await selectEdge(a, edgeId);
      await page.waitForSelector(`${TL}[data-motion="${motionId}"]`);
      const oracle = await makeOracle(a, home, menu);
      const g = await tlGeometry(page);
      await page.mouse.click(g.xOf(110, 300), g.rulerY);
      await waitTlTime(page, 110);
      await oracle(motionId, 'scroll up with image widgets');
      assert.equal(await page.locator(`${TL} [data-assets-issue]`).count(), 0, 'no asset warning in the preview once the images are drawn');
      await a.shot('motion-flow-images');
      await assertClean(a, errors);
    } finally { await a.cleanup(); }
  },

  async 'an image asset that cannot be loaded is called out on the thumbnail and in the preview, never shown as the real screen'({ launchApp }) {
    // session 1: a project with an image widget and a transition, saved
    const a0 = await launchApp({ keep: true });
    let home, menu, imported, edgeId, motionId, projectPath, assetFile;
    try {
      [home, menu] = await setup(a0, 'Flow Broken Image', { workspace: false });
      const pngPath = join(a0.workspace, 'lost.png');
      writePng(pngPath, 32, 32, (x, y) => [x * 8, y * 8, 128, 255]);
      imported = ok(await a0.tool('screen.importImage', { path: pngPath, name: 'lost' }), 'screen.importImage');
      ok(await a0.tool('screen.addWidget', { screenId: home, type: 'image', x: 100, y: 100, w: 32, h: 32, props: { assetId: imported.assetId } }), 'screen.addWidget image');
      edgeId = ok(await a0.tool('flow.addTransition', { from: home, to: menu, trigger: { type: 'button', ref: 'button.PLAY', event: 'press' } }), 'flow.addTransition').edgeId;
      motionId = ok(await a0.tool('motion.create', { preset: 'slide', durationMs: 300, assignToEdgeId: edgeId }), 'motion.create').motionId;
      const r = ok(await a0.tool('screen.render', { screenId: menu, fileName: 'probe.png' }), 'screen.render (project folder)');
      const projectDir = r.absolutePath.slice(0, r.absolutePath.length - r.path.length);
      assetFile = join(projectDir, imported.path);
      assert.ok(existsSync(assetFile), `asset file exists (${assetFile})`);
      projectPath = ok(await a0.tool('project.get', {}), 'project.get').path;
      ok(await a0.tool('project.save', {}), 'project.save');
    } finally { await a0.app.close().catch(() => undefined); }
    // between sessions the imported file disappears from the project folder (e.g. deleted outside the app)
    rmSync(assetFile);
    // session 2: the project is opened again; no renderer has the decoded pixels in memory
    const a = await launchApp({ userData: a0.userData, workspace: a0.workspace });
    const errors = watch(a.page);
    const { page } = a;
    try {
      await waitForShell(page);
      ok(await a.tool('project.open', { path: projectPath }), 'project.open');
      await page.waitForSelector('[data-testid="navigator"]');
      const direct = await a.tool('screen.assetData', { assetId: imported.assetId });
      assert.equal(direct.ok, false, 'the main process cannot load it either');
      await openMotionWorkspace(a);
      const thumb = `[data-panel="motion.flowEditor"] [data-screen="${home}"] canvas.fm-motion-thumb`;
      await page.waitForFunction((sel) => document.querySelector(sel)?.dataset.assets === 'failed', thumb, { timeout: 5000 }).catch(async (err) => {
        const st = await page.evaluate((sel) => { const c = document.querySelector(sel); return c ? { title: c.getAttribute('title'), assets: c.dataset.assets ?? null, placeholder: c.dataset.placeholder ?? null } : null; }, thumb);
        const widgets = (await projectDoc(a)).screens[home].widgets.map((w) => ({ type: w.type, props: w.props }));
        throw new Error(`thumbnail never flagged the failed asset: ${err.message.split('\n')[0]} — thumb ${JSON.stringify(st)} — widgets ${JSON.stringify(widgets)}`);
      });
      assert.match(await page.getAttribute(thumb, 'title'), /failed to load, drawn as magenta boxes/, 'the thumbnail tooltip says the picture is not the real screen');
      assert.match(await page.getAttribute(thumb, 'title'), new RegExp(imported.assetId), 'and names the asset');
      assert.equal(await page.getAttribute(`[data-panel="motion.flowEditor"] [data-screen="${menu}"] canvas.fm-motion-thumb`, 'data-assets'), null, 'a screen without the image is not flagged');
      // the timeline preview of a transition from that screen says so too
      await selectEdge(a, edgeId);
      await page.waitForSelector(`${TL}[data-motion="${motionId}"]`);
      const warn = page.locator(`${TL} .fm-motion-preview-info [data-assets-issue="failed"]`);
      await warn.waitFor({ timeout: 5000 });
      assert.match(await warn.textContent(), /image assets failed to load/);
      assert.match(await warn.getAttribute('title'), /does not exist|cannot be decoded/, `the reason from the main process is shown (${await warn.getAttribute('title')})`);
      await a.shot('motion-asset-failed');
      await assertClean(a, errors);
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
      // R17.1 editor feedback 16–33 ms: the frame interval while dragging stays within the 33 ms ceiling
      assert.ok(frames.n >= 20, `frames were sampled during the drag (${frames.n})`);
      assert.ok(frames.p95 <= 33, `node-drag frame interval p95 ≤ 33 ms (R17.1): p50 ${frames.p50}, p95 ${frames.p95}, max ${frames.max} ms`);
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
      // every control of the transition inspector and the flow toolbar carries a tooltip
      assert.deepEqual(await untitledControls(page, '[data-testid="inspector"] [data-inspector="flowEdge"], [data-panel="motion.flowEditor"] .fm-motion-toolbar'), [], 'controls without a tooltip');
      await assertClean(a, errors);
      return { metrics: { buttonControls: byType('button').length, keyControls: byType('key').length, encoderControls: byType('encoder').length } };
    } finally { await a.cleanup(); }
  },

  async 'flow editor: start screen marker and validation badges (unreachable screen, ambiguous trigger)'({ launchApp }) {
    const a = await launchApp();
    const errors = watch(a.page);
    const { page } = a;
    try {
      const [home, menu, edit] = await setup(a, 'Flow Validate');
      const panel = page.locator('[data-panel="motion.flowEditor"]');
      const nodeBadges = (id) => flowNode(page, id).locator('.fm-motion-node-foot .fm-badge').allTextContents();
      const flag = (id) => flowNode(page, id).locator('[aria-label="Start screen"]').count();
      const summary = () => panel.locator('.fm-motion-toolbar .fm-badge').first().textContent();

      // unreachable screens carry a warning badge whose tooltip says why
      assert.deepEqual(await nodeBadges(home), ['screen']);
      assert.deepEqual(await nodeBadges(menu), ['screen', '1 warning']);
      assert.deepEqual(await nodeBadges(edit), ['screen', '1 warning']);
      assert.match(await flowNode(page, menu).locator('.fm-motion-node').getAttribute('title'), /Screen "Menu" cannot be reached from the start screen/);
      assert.equal(await summary(), '2 warnings');

      // mark another start screen: click the node, then "Set as start"
      const setStart = panel.getByRole('button', { name: 'Set as start' });
      assert.equal(await setStart.isDisabled(), true, 'nothing selected yet');
      const eb = await nodeBox(page, edit);
      await page.mouse.click(eb.x + eb.width / 2, eb.y + 12);
      await page.waitForFunction((id) => document.querySelector(`[data-panel="motion.flowEditor"] [data-screen="${id}"]`)?.classList.contains('is-selected'), edit);
      assert.equal(await setStart.isDisabled(), false);
      const depth = await undoDepth(a);
      await setStart.click();
      await waitForProject(a, (p) => p.flow.initial === edit, 'start screen = Edit');
      assert.equal(await undoDepth(a), depth + 1);
      assert.equal(await lastLabel(a), 'Set start screen');
      assert.deepEqual([await flag(home), await flag(menu), await flag(edit)], [0, 0, 1], 'the flag moved to Edit');
      assert.deepEqual(await nodeBadges(home), ['screen', '1 warning'], 'Home is now the unreachable one');
      assert.deepEqual(await nodeBadges(edit), ['screen']);
      assert.equal(await setStart.isDisabled(), true, 'already the start screen');

      // a control the FM-1 does not have is refused outright (no touchscreen, no invented buttons)
      const bogus = await a.tool('flow.addTransition', { from: edit, to: home, trigger: { type: 'button', ref: 'touch.TAP', event: 'press' } });
      assert.equal(bogus.ok, false);
      assert.equal(bogus.error.code, 'unknown_control');

      // two transitions leaving Edit on the same trigger: the second is flagged as ambiguous
      const e1 = ok(await a.tool('flow.addTransition', { from: edit, to: home, trigger: { type: 'button', ref: 'button.HOME', event: 'press' } }), 'addTransition 1').edgeId;
      const second = ok(await a.tool('flow.addTransition', { from: edit, to: menu, trigger: { type: 'button', ref: 'button.HOME', event: 'press' } }), 'addTransition 2');
      const e2 = second.edgeId;
      assert.equal(second.findings?.[0]?.code, 'ambiguous_trigger', 'the tool reports the ambiguity it just created');
      const label2 = panel.locator(`[data-edge="${e2}"]`);
      await label2.waitFor();
      await page.waitForFunction((id) => document.querySelector(`[data-edge="${id}"]`)?.classList.contains('is-error'), e2);
      assert.match(await label2.getAttribute('title'), /leave "Edit" on the same trigger \(HOME\); only the first can ever fire/);
      assert.equal(await label2.locator('svg').count(), 1, 'warning icon on the ambiguous transition');
      assert.doesNotMatch(await panel.locator(`[data-edge="${e1}"]`).getAttribute('class'), /is-error/, 'the first transition is not flagged');
      assert.match(await summary(), /^1 error, 2 warnings$/, `summary (${await summary()})`);
      await a.shot('motion-flow-validation');

      // the problem list names it; clicking the entry selects the transition and the inspector repeats the message
      await panel.locator('.fm-motion-toolbar button:has(.fm-badge)').click();
      const problems = panel.locator('.fm-motion-problems [role="listitem"]');
      assert.equal(await problems.count(), 3);
      const ambiguous = problems.filter({ hasText: 'same trigger' });
      assert.equal(await ambiguous.count(), 1);
      await ambiguous.click();
      const insp = page.locator('[data-testid="inspector"] [data-inspector="flowEdge"]');
      await insp.locator('.fm-motion-error', { hasText: 'same trigger' }).waitFor();
      assert.match(await label2.getAttribute('class'), /is-selected/);
      // flow.emitC refuses to generate tables from an ambiguous flow instead of emitting something arbitrary
      const refused = await a.tool('flow.emitC', {});
      assert.equal(refused.ok, false, 'emitC fails loudly on an invalid flow');
      assert.equal(refused.error.code, 'flow_invalid');

      // fix it in the inspector: another control → the error disappears
      await insp.locator('select[aria-label="Hardware control"]').selectOption('button.SAVE');
      await waitForProject(a, (p) => p.flow.edges.find((e) => e.id === e2).trigger.ref === 'button.SAVE', 'second transition moved to SAVE');
      await page.waitForFunction((id) => !document.querySelector(`[data-edge="${id}"]`)?.classList.contains('is-error'), e2);
      await insp.locator('.fm-motion-error').waitFor({ state: 'detached' });
      // close the loops: no findings left → "flow valid"
      ok(await a.tool('flow.addTransition', { from: home, to: edit, trigger: { type: 'button', ref: 'button.PLAY', event: 'press' } }), 'addTransition 3');
      ok(await a.tool('flow.addTransition', { from: menu, to: edit, trigger: { type: 'button', ref: 'button.PLAY', event: 'press' } }), 'addTransition 4');
      await page.waitForFunction(() => document.querySelector('[data-panel="motion.flowEditor"] .fm-motion-toolbar .fm-badge')?.textContent === 'flow valid');
      assert.deepEqual([await nodeBadges(home), await nodeBadges(menu), await nodeBadges(edit)], [['screen'], ['screen'], ['screen']]);
      const v = ok(await a.tool('flow.validate', {}), 'flow.validate');
      assert.deepEqual([v.ok, v.errors, v.warnings], [true, 0, 0]);
      await a.shot('motion-flow-valid');
      await assertClean(a, errors);
    } finally { await a.cleanup(); }
  },

  async 'simulate mode: virtual hardware controls walk the state machine and highlight the active screen and transition'({ launchApp }) {
    const a = await launchApp();
    const errors = watch(a.page);
    const { page } = a;
    try {
      const [home, menu, edit] = await setup(a, 'Flow Simulate');
      ok(await a.tool('flow.setVariable', { name: 'mode', initial: 0 }), 'flow.setVariable');
      const add = async (from, to, trigger, extra = {}) => ok(await a.tool('flow.addTransition', { from, to, trigger, ...extra }), 'flow.addTransition').edgeId;
      const ePlay = await add(home, menu, { type: 'button', ref: 'button.PLAY', event: 'press' });
      const eEnc = await add(menu, edit, { type: 'encoder', ref: 'encoder.0', event: 'cw' });
      const eTimer = await add(edit, home, { type: 'timer', ref: '', event: '1500' });
      const eRec = await add(home, edit, { type: 'button', ref: 'button.REC', event: 'press' }, { condition: 'mode == 1' });
      const eMidi = await add(menu, home, { type: 'midi', ref: 'note:60', event: 'on' });
      const eKey = await add(edit, menu, { type: 'button', ref: 'key.03', event: 'press' });
      // R8.6 state trigger (fires when a variable changes) and R8.5 modifier ("while EDIT is held")
      ok(await a.tool('flow.setVariable', { name: 'level', initial: 0 }), 'flow.setVariable level');
      const eState = await add(home, menu, { type: 'state', ref: 'level', event: 'change' });
      const eMod = await add(menu, edit, { type: 'button', ref: 'button.HOME', event: 'press', modifier: 'button.EDIT' });
      const motionId = ok(await a.tool('motion.create', { preset: 'slide', durationMs: 1200, assignToEdgeId: ePlay, name: 'Slow slide' }), 'motion.create').motionId;
      const before = await projectDoc(a);
      const depth = await undoDepth(a);

      const panel = page.locator('[data-panel="motion.flowEditor"]');
      const nodeClass = (id) => flowNode(page, id).locator('.fm-motion-node').getAttribute('class');
      const waitActive = (id, what) => page.waitForFunction((sid) => document.querySelector(`[data-panel="motion.flowEditor"] [data-screen="${sid}"]`)?.classList.contains('is-active'), id, { timeout: 4000 })
        .catch(async (err) => {
          const simText = await page.locator('[data-panel="motion.flowEditor"] .fm-motion-sim').textContent().catch(() => '(no simulator)');
          throw new Error(`${what}: screen never became active — ${err.message.split('\n')[0]} — simulator: ${simText}`);
        });
      const activeScreens = () => page.evaluate(() => [...document.querySelectorAll('[data-panel="motion.flowEditor"] .fm-motion-node.is-active')].map((n) => n.getAttribute('data-screen')));
      const activeEdges = () => page.evaluate(() => [...document.querySelectorAll('[data-panel="motion.flowEditor"] .fm-motion-edge-label.is-active')].map((n) => n.getAttribute('data-edge')));
      const pathActive = (id) => page.evaluate((eid) => document.querySelector(`[data-panel="motion.flowEditor"] .react-flow__edge[data-id="${eid}"]`)?.classList.contains('is-active') ?? false, id);
      const press = async (control) => {
        const btn = panel.locator(`.fm-motion-sim button[data-control="${control}"]`);
        // the simulator panel scrolls (e.g. after focusing a field at its bottom): bring the control into view like a user would
        await btn.scrollIntoViewIfNeeded();
        const b = await btn.boundingBox();
        assert.ok(b, `virtual control ${control} is on screen`);
        const hit = await page.evaluate(([x, y, c]) => document.elementFromPoint(x, y)?.closest('button')?.dataset.control === c, [b.x + b.width / 2, b.y + b.height / 2, control]);
        assert.ok(hit, `virtual control ${control} is the element under the pointer`);
        await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
        await page.mouse.down();
        await page.mouse.up();
      };

      await panel.getByRole('button', { name: 'Simulate' }).click();
      const sim = panel.locator('.fm-motion-sim[data-sim="on"]');
      await sim.waitFor();
      // the virtual panel is built from the hardware profile: 14 buttons, 27 keys, 7 encoders
      const profile = ok(await a.tool('hardware.profile', {}), 'hardware.profile');
      const ids = (t) => profile.controls.filter((c) => c.type === t).map((c) => c.id);
      assert.deepEqual(await sim.locator('button[data-control^="button."]').evaluateAll((bs) => bs.map((b) => b.dataset.control)), ids('button'));
      assert.deepEqual(await sim.locator('button[data-control^="key."]').evaluateAll((bs) => bs.map((b) => b.dataset.control)), ids('key'));
      assert.equal(await sim.locator('button[aria-label$=" clockwise"]').count(), ids('encoder').length);
      await waitActive(home, 'start');
      assert.deepEqual(await untitledControls(page, '[data-panel="motion.flowEditor"] .fm-motion-sim, [data-panel="motion.flowEditor"] .react-flow__controls'), [], 'simulator controls without a tooltip');
      assert.deepEqual(await activeScreens(), [home]);
      assert.deepEqual(await activeEdges(), []);
      const t0 = Date.now();

      // guarded transition: mode is 0, so REC does nothing
      await press('button.REC');
      await page.waitForFunction(() => /button\.REC press/.test(document.querySelector('.fm-motion-sim-log')?.textContent ?? ''));
      assert.deepEqual(await activeScreens(), [home], 'guard "mode == 1" blocks the transition');

      // PLAY: Home → Menu with a 1200 ms motion: the transition is highlighted while it runs
      const tPress = Date.now();
      await press('button.PLAY');
      await waitActive(menu, 'PLAY');
      const pressToHighlightMs = Date.now() - tPress;
      assert.deepEqual(await activeScreens(), [menu]);
      assert.match(await nodeClass(home), /is-leaving/, 'the screen being left is marked while the motion runs');
      assert.deepEqual(await activeEdges(), [ePlay]);
      assert.equal(await pathActive(ePlay), true, 'the edge path is highlighted');
      assert.match(await sim.textContent(), /Home → Menu \(.*1200 ms\)/, 'running transition is named with its motion and duration');
      await a.shot('motion-simulate-transition');
      await page.waitForFunction((id) => !document.querySelector(`[data-panel="motion.flowEditor"] [data-screen="${id}"]`)?.classList.contains('is-leaving'), home, { timeout: 4000 });
      assert.ok(Date.now() - tPress >= 1100, `the motion ran for its duration in real time (${Date.now() - tPress} ms)`);
      assert.match(await sim.textContent(), /no transition running/);
      assert.deepEqual(await activeEdges(), [ePlay], 'the transition taken last stays marked');

      // encoder turn: Menu → Edit (a cut): highlighted although no motion runs
      await sim.locator(`button[aria-label="${profile.controls.find((c) => c.id === 'encoder.0').label} clockwise"]`).click();
      await waitActive(edit, 'encoder cw');
      assert.deepEqual(await activeEdges(), [eEnc]);
      // timer: 1500 ms later the flow returns to Home on its own
      const tTimer = Date.now();
      await waitActive(home, 'timer');
      const timerMs = Date.now() - tTimer;
      assert.ok(timerMs >= 1200 && timerMs <= 2500, `timer fired after about 1500 ms (${timerMs} ms)`);
      assert.deepEqual(await activeEdges(), [eTimer]);

      // state: set mode = 1 in the simulator, now REC is allowed
      const modeInput = sim.locator('input[aria-label="Simulated value of mode"]');
      await modeInput.click();
      await page.keyboard.press('Control+a');
      await page.keyboard.type('1');
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => /mode = 1/.test(document.querySelector('.fm-motion-sim-log')?.textContent ?? ''));
      await press('button.REC');
      await waitActive(edit, 'REC with mode == 1');
      assert.deepEqual(await activeEdges(), [eRec]);
      // a key of the 27-key keyboard: Edit → Menu
      await press('key.03');
      await waitActive(menu, 'key.03');
      assert.deepEqual(await activeEdges(), [eKey]);
      // MIDI note 60 on (simulated input only): Menu → Home; note 61 does nothing
      const note = sim.locator('input[aria-label="Simulated MIDI note"]');
      await note.click();
      await page.keyboard.press('Control+a');
      await page.keyboard.type('61');
      await page.keyboard.press('Enter');
      await sim.locator('button[data-midi="note-on"]').click();
      await page.waitForFunction(() => /midi note 61 on/.test(document.querySelector('.fm-motion-sim-log')?.textContent ?? ''));
      assert.deepEqual(await activeScreens(), [menu], 'another note does not match');
      await note.click();
      await page.keyboard.press('Control+a');
      await page.keyboard.type('60');
      await page.keyboard.press('Enter');
      await sim.locator('button[data-midi="note-on"]').click();
      await waitActive(home, 'MIDI note 60');
      assert.deepEqual(await activeEdges(), [eMidi]);

      // state trigger: typing a new value of "level" into the simulator fires Home → Menu
      const levelInput = sim.locator('input[aria-label="Simulated value of level"]');
      await levelInput.scrollIntoViewIfNeeded();
      await levelInput.click();
      await page.keyboard.press('Control+a');
      await page.keyboard.type('3');
      await page.keyboard.press('Enter');
      await waitActive(menu, 'state trigger on level');
      assert.deepEqual(await activeEdges(), [eState], 'the state-triggered transition is the one taken');

      // modifier: HOME alone does nothing on Menu; Shift+click latches EDIT (held), then HOME takes Menu → Edit
      await press('button.HOME');
      await page.waitForFunction(() => /button\.HOME press/.test(document.querySelector('.fm-motion-sim-log')?.textContent ?? ''));
      assert.deepEqual(await activeScreens(), [menu], 'without the modifier held, HOME does not match');
      const editBtn = sim.locator('button[data-control="button.EDIT"]');
      await editBtn.scrollIntoViewIfNeeded();
      const eb = await editBtn.boundingBox();
      await page.mouse.move(eb.x + eb.width / 2, eb.y + eb.height / 2);
      await page.keyboard.down('Shift');
      await page.mouse.down();
      await page.mouse.up();
      await page.keyboard.up('Shift');
      await page.waitForTimeout(100);
      assert.match(await editBtn.getAttribute('class'), /is-active/, 'Shift+click latches EDIT: it stays held after the pointer is released');
      await press('button.HOME');
      await waitActive(edit, 'HOME while EDIT is latched');
      assert.deepEqual(await activeEdges(), [eMod], 'the modifier transition is the one taken');
      // a plain click on the latched button releases it
      await press('button.EDIT');
      await page.waitForFunction(() => !document.querySelector('.fm-motion-sim button[data-control="button.EDIT"]')?.classList.contains('is-active'));
      // the 1500 ms timer of Edit brings the flow back to Home
      await waitActive(home, 'timer after the modifier transition');
      await a.shot('motion-simulate-walked');

      // a held button shows as held until the pointer is released
      await sim.locator('button[data-control="button.SAVE"]').scrollIntoViewIfNeeded();
      const playBox = await sim.locator('button[data-control="button.SAVE"]').boundingBox();
      await page.mouse.move(playBox.x + playBox.width / 2, playBox.y + playBox.height / 2);
      await page.mouse.down();
      await page.waitForFunction(() => document.querySelector('.fm-motion-sim button[data-control="button.SAVE"]')?.classList.contains('is-active'));
      await page.mouse.up();
      await page.waitForFunction(() => !document.querySelector('.fm-motion-sim button[data-control="button.SAVE"]')?.classList.contains('is-active'));

      // while simulating, the graph cannot be edited by accident
      // (a drag that starts on a node that cannot be dragged pans the view instead: everything moves together,
      // so the check is the node's flow-space position and its offset to the other screens, not its window position)
      const hb = await nodeBox(page, home);
      const hp = await nodePos(page, home);
      const mb = await nodeBox(page, menu);
      await page.mouse.move(hb.x + hb.width / 2, hb.y + 12);
      await page.mouse.down();
      await page.mouse.move(hb.x + hb.width / 2 + 60, hb.y + 60, { steps: 6 });
      await page.mouse.up();
      const hp2 = await nodePos(page, home);
      const hb2 = await nodeBox(page, home);
      const mb2 = await nodeBox(page, menu);
      assert.deepEqual(hp2, hp, 'nodes are not draggable in simulate mode (flow position unchanged)');
      assert.ok(Math.abs((hb2.x - mb2.x) - (hb.x - mb.x)) < 1 && Math.abs((hb2.y - mb2.y) - (hb.y - mb.y)) < 1, 'the screen did not move relative to the others');
      assert.deepEqual((await projectDoc(a)).flow.layout, before.flow.layout, 'no layout stored by the gesture');

      // reset → start screen, nothing highlighted
      await sim.getByRole('button', { name: 'Reset', exact: true }).click();
      await page.waitForFunction(() => document.querySelectorAll('[data-panel="motion.flowEditor"] .fm-motion-edge-label.is-active').length === 0);
      assert.deepEqual(await activeScreens(), [home]);
      // simulation never edits the project
      const after = await projectDoc(a);
      assert.deepEqual(after.flow, before.flow, 'the flow is unchanged by simulation');
      assert.equal(await undoDepth(a), depth, 'no undo steps from simulation');
      // the tool-side simulator agrees with what the UI just walked
      const script = ok(await a.tool('flow.simulate', { events: [
        { type: 'button', control: 'button.REC', action: 'press' }, { type: 'button', control: 'button.REC', action: 'release' },
        { type: 'button', control: 'button.PLAY', action: 'press' }, { type: 'button', control: 'button.PLAY', action: 'release' }, { type: 'tick', ms: 1300 },
        { type: 'encoder', control: 'encoder.0', action: 'cw' }, { type: 'tick', ms: 1600 },
        { type: 'state', name: 'mode', value: 1 },
        { type: 'button', control: 'button.REC', action: 'press' }, { type: 'button', control: 'button.REC', action: 'release' },
        { type: 'button', control: 'key.03', action: 'press' }, { type: 'button', control: 'key.03', action: 'release' },
        { type: 'midi', kind: 'note', note: 61, on: true }, { type: 'midi', kind: 'note', note: 60, on: true },
        { type: 'state', name: 'level', value: 3 },
        { type: 'button', control: 'button.HOME', action: 'press' }, { type: 'button', control: 'button.HOME', action: 'release' },
        { type: 'button', control: 'button.EDIT', action: 'press' },
        { type: 'button', control: 'button.HOME', action: 'press' }, { type: 'button', control: 'button.HOME', action: 'release' },
        { type: 'button', control: 'button.EDIT', action: 'release' }, { type: 'tick', ms: 1600 },
      ] }), 'flow.simulate');
      assert.deepEqual(script.visited, [home, menu, edit, home, edit, menu, home, menu, edit, home], 'flow.simulate visits the same screens');
      assert.equal(script.final.screen, home);

      await panel.getByRole('button', { name: 'Simulate' }).click();
      await sim.waitFor({ state: 'detached' });
      assert.deepEqual(await activeScreens(), []);
      await assertClean(a, errors);
      return { metrics: { pressToHighlightMs, timerFiredAfterMs: timerMs, simulatedWallMs: Date.now() - t0, motionId } };
    } finally { await a.cleanup(); }
  },

  async 'timeline: every motion preset, scrubbed with the pointer, shows exactly the pixels motion.renderFrames produces; scrub frame times'({ launchApp }) {
    const a = await launchApp();
    const errors = watch(a.page);
    const { page } = a;
    try {
      const [home, menu] = await setup(a, 'Timeline Presets');
      const edgeId = ok(await a.tool('flow.addTransition', { from: home, to: menu, trigger: { type: 'button', ref: 'button.PLAY', event: 'press' } }), 'flow.addTransition').edgeId;
      const motionId = ok(await a.tool('motion.create', { preset: 'slide', durationMs: 400, easing: 'easeInOut', assignToEdgeId: edgeId, name: 'Preset probe' }), 'motion.create').motionId;
      await selectEdge(a, edgeId);
      await page.waitForSelector(`${TL}[data-motion="${motionId}"]`);
      assert.match(await page.locator(`${TL} .fm-motion-preview-info`).textContent(), /Home → Menu/, 'the preview runs between the two screens of the transition');
      assert.equal(await page.locator(`${TL} .fm-motion-preview-info .fm-motion-warn`).count(), 0, 'no placeholder: both screens are rendered');
      // the oracle's inputs: both screens rendered by the deterministic rasterizer in the main process
      const homePng = ok(await a.tool('screen.render', { screenId: home, fileName: 'tl-home.png' }), 'screen.render home');
      const menuPng = ok(await a.tool('screen.render', { screenId: menu, fileName: 'tl-menu.png' }), 'screen.render menu');
      const projectDir = homePng.absolutePath.slice(0, homePng.absolutePath.length - homePng.path.length);
      assert.ok(existsSync(join(projectDir, homePng.path)), 'project directory resolved');
      const sel = (label) => page.locator(`${TL} .fm-motion-toolbar select[aria-label="${label}"]`);

      const variants = [
        ...['left', 'right', 'up', 'down'].map((direction) => ({ kind: 'slide', direction })),
        ...['left', 'right', 'up', 'down'].map((direction) => ({ kind: 'scroll', direction })),
        ...['left', 'right', 'up', 'down'].map((direction) => ({ kind: 'wipe', direction })),
        { kind: 'fade' }, { kind: 'none' },
      ];
      const fractions = [0.23, 0.5, 0.81];
      const report = [];
      let frames = 0;
      let firstChange = true;
      for (const v of variants) {
        const cur = (await projectDoc(a)).motions[motionId];
        if (cur.kind !== v.kind) {
          const depth = await undoDepth(a);
          if (firstChange) {
            // real keyboard input on the native select: arrow keys step through the preset list
            await sel('Preset').focus();
            const options = await sel('Preset').locator('option').evaluateAll((os) => os.map((o) => o.value));
            const steps = options.indexOf(v.kind) - options.indexOf(cur.kind);
            for (let i = 0; i < Math.abs(steps); i++) await page.keyboard.press(steps > 0 ? 'ArrowDown' : 'ArrowUp');
            firstChange = false;
          } else {
            await sel('Preset').selectOption(v.kind);
          }
          await waitForProject(a, (p) => p.motions[motionId].kind === v.kind, `preset ${v.kind}`);
          assert.ok(await undoDepth(a) > depth, 'changing the preset is an undoable command');
          assert.equal(await lastLabel(a), 'Change preset');
        }
        if (v.direction && (await projectDoc(a)).motions[motionId].direction !== v.direction) {
          await sel('Direction').selectOption(v.direction);
          await waitForProject(a, (p) => p.motions[motionId].direction === v.direction, `direction ${v.direction}`);
        }
        await page.waitForSelector(`${TL}[data-motion="${motionId}"]`);
        const g = await tlGeometry(page);
        const d = (await tlTime(page)).d;
        const shots = [];
        if (d === 0) {
          shots.push({ t: (await tlTime(page)).t, px: await previewRgb(page) });
        } else {
          // scrub: press on the ruler at 0 and drag; frames are captured while the pointer is still down
          await page.mouse.move(g.xOf(0, d), g.rulerY);
          await page.mouse.down();
          for (const f of fractions) {
            await page.mouse.move(g.xOf(f * d, d), g.rulerY, { steps: 6 });
            await page.waitForFunction(([sel, want]) => {
              const s = [...document.querySelectorAll(`${sel} .fm-motion-toolbar span`)].find((x) => /^\d+ \/ \d+ ms$/.test(x.textContent ?? ''));
              const t = Number(/^(\d+)/.exec(s?.textContent ?? '')?.[1] ?? -1);
              return Math.abs(t - want) <= 2;
            }, [TL, f * d]);
            const t = (await tlTime(page)).t;
            shots.push({ t, px: await previewRgb(page) });
          }
          await page.mouse.up();
          assert.ok(shots.every((s, i) => Math.abs(s.t - fractions[i] * d) <= 2), `playhead follows the pointer (${shots.map((s) => s.t)})`);
        }
        const name = `tl-${v.kind}-${v.direction ?? 'x'}`;
        const r = ok(await a.tool('motion.renderFrames', { motionId, from: { path: homePng.path }, to: { path: menuPng.path }, times: shots.map((s) => s.t), output: 'frames', name }), `motion.renderFrames ${name}`);
        assert.deepEqual(r.times, shots.map((s) => s.t));
        const distinct = new Set();
        shots.forEach((s, i) => {
          const want = decodePng(readFileSync(join(projectDir, r.files[i])));
          const diff = diffRgb(s.px, want);
          assert.equal(diff.mismatched, 0, `${v.kind} ${v.direction ?? ''} at ${s.t} ms: preview differs from motion.renderFrames in ${diff.mismatched} px (first ${JSON.stringify(diff.first)})`);
          distinct.add(r.hashes[i]);
          frames++;
        });
        if (v.kind !== 'none') assert.equal(distinct.size, shots.length, `${v.kind} ${v.direction ?? ''}: the scrubbed frames differ from each other (it really animates)`);
        report.push(`${v.kind}${v.direction ? `-${v.direction}` : ''}@${shots.map((s) => s.t).join('/')}`);
      }
      await a.shot('motion-timeline-scrub');

      // scrub performance: back and forth across the ruler, many pointer moves; rAF intervals and input→frame latency
      await sel('Preset').selectOption('slide');
      await waitForProject(a, (p) => p.motions[motionId].kind === 'slide', 'back to slide');
      const g = await tlGeometry(page);
      const d = (await tlTime(page)).d;
      await page.evaluate((sel) => {
        const c = document.querySelector(`${sel} canvas[aria-label="Timeline tracks and keyframes"]`);
        window.__scrubLat = [];
        c.addEventListener('pointermove', (e) => { const ts = e.timeStamp; requestAnimationFrame(() => window.__scrubLat.push(performance.now() - ts)); }, { capture: true });
      }, TL);
      const ft = await withFrameTimes(page, async () => {
        await page.mouse.move(g.xOf(0, d), g.rulerY);
        await page.mouse.down();
        for (let pass = 0; pass < 3; pass++) {
          await page.mouse.move(g.xOf(d, d), g.rulerY, { steps: 60 });
          await page.mouse.move(g.xOf(0, d), g.rulerY, { steps: 60 });
        }
        await page.mouse.up();
      });
      const lat = pct(await page.evaluate(() => window.__scrubLat));
      assert.ok(lat.n >= 300, `pointer moves were delivered (${lat.n})`);
      // R17.1 editor feedback 16–33 ms: both the frame interval and the pointer-to-frame latency
      assert.ok(ft.p95 <= 33, `scrub frame interval p95 ≤ 33 ms (R17.1): p50 ${ft.p50}, p95 ${ft.p95}, max ${ft.max} ms`);
      assert.ok(lat.p95 <= 33, `scrub pointer-to-frame latency p95 ≤ 33 ms (R17.1): p50 ${lat.p50}, p95 ${lat.p95} ms`);

      // playback: Play runs the playhead in real time (looping), Space on the track canvas pauses it
      const play = page.locator(`${TL} .fm-motion-toolbar button[aria-label="Play"]`);
      await page.locator(`${TL} .fm-motion-toolbar button[aria-label="To start"]`).click();
      await waitTlTime(page, 0, 0);
      // sample the time label until the loop has wrapped once (duration + 350 ms hold per cycle)
      const seq = [];
      let wrapped = false;
      const pb = await withFrameTimes(page, async () => {
        await play.click();
        await page.locator(`${TL} .fm-motion-toolbar button[aria-label="Pause"]`).waitFor();
        const until = Date.now() + 3000;
        while (Date.now() < until && !wrapped) {
          const t = (await tlTime(page)).t;
          if (seq.length && t < Math.max(...seq)) wrapped = true;
          seq.push(t);
          await page.waitForTimeout(40);
        }
      });
      const firstCycle = [...new Set(seq.slice(0, seq.findIndex((t, i) => i > 0 && t < seq[i - 1]) >>> 0))];
      assert.ok(firstCycle.length >= 3 && firstCycle.every((t, i) => i === 0 || t > firstCycle[i - 1]), `the playhead advances while playing (${seq.join(',')})`);
      assert.ok(seq.includes(d), `playback reaches the end (${d} ms) (${seq.join(',')})`);
      assert.ok(wrapped, `looping playback starts again (${seq.join(',')})`);
      assert.ok(pb.p95 <= 33, `playback frame interval p95 ≤ 33 ms (R17.1): p50 ${pb.p50}, p95 ${pb.p95}, max ${pb.max} ms`);
      const seen = (await tlTime(page)).t;
      assert.ok(seen >= 0 && seen <= d, `playhead within the motion (${seen})`);
      await tlGrid(page).focus();
      await page.keyboard.press(' ');
      await play.waitFor();
      const paused = (await tlTime(page)).t;
      await page.waitForTimeout(250);
      assert.equal((await tlTime(page)).t, paused, 'paused: the playhead stands still');
      await assertClean(a, errors);
      return { metrics: { variants: variants.length, framesComparedPixelExact: frames, scrubLongestFrameNote: 'max includes any GC / background pause during the 6 sweeps', scrubFrameMsP50: ft.p50, scrubFrameMsP95: ft.p95, scrubFrameMsMax: ft.max, scrubFrames: ft.n, scrubInputToFrameMsP50: lat.p50, scrubInputToFrameMsP95: lat.p95, scrubPointerMoves: lat.n, playbackFrameMsP50: pb.p50, playbackFrameMsP95: pb.p95, sampled: report.join(' ') } };
    } finally { await a.cleanup(); }
  },

  async 'timeline: sprite preset with an imported sprite sheet previews exactly like motion.renderFrames (colour-keyed frames)'({ launchApp }) {
    const a = await launchApp();
    const errors = watch(a.page);
    const { page } = a;
    try {
      const [home, menu] = await setup(a, 'Timeline Sprite', { workspace: false });
      // 4 frames of 48x40 stacked vertically; a ring per frame (its radius grows), transparent outside the ring
      const fw = 48, fh = 40, frames = 4;
      const sheetPath = join(a.workspace, 'ring.png');
      writePng(sheetPath, fw, fh * frames, (x, y) => {
        const f = Math.floor(y / fh), dx = x - fw / 2, dy = (y % fh) - fh / 2, r = Math.hypot(dx, dy);
        return Math.abs(r - (6 + f * 4)) < 2.5 ? [255, 40 + f * 60, 20, 255] : [0, 0, 0, 0];
      });
      const imported = ok(await a.tool('screen.importImage', { path: sheetPath, name: 'ring', kind: 'sprite', frames }), 'screen.importImage sprite');
      assert.equal(imported.transparent, true, 'the alpha channel becomes a colour key');
      const edgeId = ok(await a.tool('flow.addTransition', { from: home, to: menu, trigger: { type: 'button', ref: 'button.PLAY', event: 'press' } }), 'flow.addTransition').edgeId;
      const created = ok(await a.tool('motion.create', { preset: 'sprite', spriteAssetId: imported.assetId, durationMs: 400, easing: 'linear', assignToEdgeId: edgeId }), 'motion.create sprite');
      assert.notEqual(created.cost.classification, 'unsupported', `a 4-frame 48x40 sprite fits the device (${JSON.stringify(created.cost)})`);
      const cost = ok(await a.tool('motion.cost', { motionId: created.motionId }), 'motion.cost');
      assert.equal(cost.spriteFlashBytes, fw * fh * frames * 2, 'sprite flash = frames x frame size x 2 bytes (the sheet, not frames x sheet)');
      await openMotionWorkspace(a);
      await selectEdge(a, edgeId);
      await page.waitForSelector(`${TL}[data-motion="${created.motionId}"]`);
      // the sheet arrives asynchronously; then the warning about a missing sprite layer is gone
      await page.waitForFunction((sel) => !document.querySelector(`${sel} [data-sprite-missing]`), TL, { timeout: 5000 });
      await page.locator(`${TL} .fm-motion-toolbar .fm-badge`, { hasText: 'est.' }).waitFor();
      assert.equal(await page.locator(`${TL} .fm-motion-toolbar .fm-badge`, { hasText: /problem/ }).count(), 0);
      const oracle = await makeOracle(a, home, menu);
      const g = await tlGeometry(page);
      const hashes = new Set();
      // linear frame ramp 0..3 over 400 ms: frames 0, 1, 2, 3 at these instants
      for (const t of [10, 150, 290, 400]) {
        await page.mouse.click(g.xOf(t, 400), g.rulerY);
        await waitTlTime(page, t);
        hashes.add((await oracle(created.motionId, `sprite at ${t} ms`)).hash);
      }
      assert.equal(hashes.size, 4, 'four different sprite frames');
      await a.shot('motion-timeline-sprite');
      await assertClean(a, errors);
      return { metrics: { spriteFlashBytes: cost.spriteFlashBytes, classification: cost.classification } };
    } finally { await a.cleanup(); }
  },

  async 'timeline: duration and easing, keyframe drag (one undo step, snapping), double-click adds, Delete removes — preview stays pixel-exact'({ launchApp }) {
    const a = await launchApp();
    const errors = watch(a.page);
    const { page } = a;
    try {
      const [home, menu] = await setup(a, 'Timeline Keys');
      const edgeId = ok(await a.tool('flow.addTransition', { from: home, to: menu, trigger: { type: 'button', ref: 'button.PLAY', event: 'press' } }), 'flow.addTransition').edgeId;
      const motionId = ok(await a.tool('motion.create', { preset: 'slide', direction: 'left', durationMs: 400, easing: 'easeInOut', assignToEdgeId: edgeId }), 'motion.create').motionId;
      await selectEdge(a, edgeId);
      await page.waitForSelector(`${TL}[data-motion="${motionId}"]`);
      const oracle = await makeOracle(a, home, menu);
      const motion = async () => (await projectDoc(a)).motions[motionId];
      const waitMotion = async (check, what) => (await waitForProject(a, (p) => check(p.motions[motionId]), what)).motions[motionId];
      const tb = (label) => page.locator(`${TL} .fm-motion-toolbar [aria-label="${label}"]`);
      const kb = (label) => page.locator(`${TL} .fm-motion-keybar [aria-label="${label}"]`);
      const scrub = async (t) => {
        const g = await tlGeometry(page);
        const d = (await tlTime(page)).d;
        await page.mouse.click(g.xOf(t, d), g.rulerY);
        await waitTlTime(page, t);
      };

      // ---- duration: typed into the toolbar field, one undo step, the ruler follows
      let depth = await undoDepth(a);
      await tb('Duration').click();
      await page.keyboard.press('Control+a');
      await page.keyboard.type('600');
      await page.keyboard.press('Enter');
      await waitMotion((m) => m.durationMs === 600, 'duration 600');
      assert.equal(await undoDepth(a), depth + 1, 'typing a duration is one undo step');
      assert.equal(await lastLabel(a), 'Change duration');
      await page.waitForFunction((sel) => [...document.querySelectorAll(`${sel} .fm-motion-toolbar span`)].some((x) => / \/ 600 ms$/.test(x.textContent ?? '')), TL);
      await scrub(150); // a quarter in: easeInOut and linear differ there (they meet at the midpoint)
      const easeInOut = await oracle(motionId, 'slide easeInOut 600 ms');

      // ---- easing: the same instant now shows a different frame
      depth = await undoDepth(a);
      await tb('Easing').selectOption('linear');
      await waitMotion((m) => m.easing === 'linear', 'easing linear');
      assert.equal(await lastLabel(a), 'Change easing');
      assert.equal(await undoDepth(a), depth + 1);
      await scrub(150);
      const linear = await oracle(motionId, 'slide linear 600 ms');
      assert.notEqual(linear.hash, easeInOut.hash, 'easing changes the frame at a quarter of the duration');

      // ---- keyframe drag: the preset's end keyframe of to.x, with Alt (no snapping)
      const g = await tlGeometry(page);
      const d = 600;
      depth = await undoDepth(a);
      const endX = g.xOf(d, d);
      const y0 = g.rowY(0);
      await page.mouse.move(endX, y0);
      await page.keyboard.down('Alt');
      await page.mouse.down();
      await page.mouse.move(g.xOf(453, d), y0, { steps: 15 });
      await waitTlTime(page, 453, 1); // the playhead rides on the dragged keyframe
      assert.equal(await undoDepth(a), depth, 'nothing is committed while the keyframe is being dragged');
      const midDrag = await previewRgb(page);
      await page.mouse.up();
      await page.keyboard.up('Alt');
      const moved = await waitMotion((m) => m.tracks.length > 0, 'keyframe drag committed');
      assert.equal(moved.kind, 'custom', 'editing a preset converts it to keyframes');
      assert.equal(await undoDepth(a), depth + 1, 'the whole drag is ONE undo step');
      assert.equal(await lastLabel(a), 'Move keyframe');
      const tx = moved.tracks.find((t) => t.target === 'to' && t.property === 'x');
      assert.ok(tx, `to.x track (${JSON.stringify(moved.tracks)})`);
      assert.deepEqual(tx.keyframes.map((k) => k.t), [0, 453], 'Alt-drag: the keyframe lands exactly under the pointer');
      await oracle(motionId, 'after keyframe drag');
      // what was shown mid-drag is the frame that was then committed
      assert.equal(diffRgb(midDrag, await previewRgb(page)).mismatched, 0, 'mid-drag preview = committed result');

      // a plain drag snaps (grid of rulerStep/5 ms within 5 px)
      depth = await undoDepth(a);
      await page.mouse.move(g.xOf(453, d), y0);
      await page.mouse.down();
      await page.mouse.move(g.xOf(503, d), y0, { steps: 10 });
      await page.mouse.up();
      const snapped = await waitMotion((m) => m.tracks[0].keyframes[1].t !== 453, 'second drag committed');
      const st = snapped.tracks.find((t) => t.target === 'to' && t.property === 'x').keyframes[1].t;
      assert.equal(st % 10, 0, `snapped to the 10 ms grid (${st})`);
      assert.ok(Math.abs(st - 503) <= 5, `snapped near the pointer (${st})`);
      assert.equal(await undoDepth(a), depth + 1);

      // undo / redo with the keyboard: one drag at a time, then back to the preset
      await page.keyboard.press('Control+z');
      await waitMotion((m) => m.tracks[0]?.keyframes[1]?.t === 453, 'undo → Alt-drag position');
      await page.keyboard.press('Control+z');
      await waitMotion((m) => m.kind === 'slide' && m.tracks.length === 0, 'undo → the preset again');
      await page.keyboard.press('Control+y');
      await page.keyboard.press('Control+y');
      await waitMotion((m) => m.tracks[0]?.keyframes[1]?.t === st, 'redo twice');

      // ---- double-click on the track adds a keyframe with the current value: the picture does not change
      await scrub(200);
      const before = await previewRgb(page);
      const n0 = (await motion()).tracks[0].keyframes.length;
      depth = await undoDepth(a);
      await page.mouse.dblclick(g.xOf(200, d), y0);
      const added = await waitMotion((m) => m.tracks[0].keyframes.length === n0 + 1, 'keyframe added');
      assert.equal(await lastLabel(a), 'Add keyframe');
      assert.ok(await undoDepth(a) === depth + 1, 'adding is one undo step');
      const k = added.tracks[0].keyframes.findIndex((x) => x.t === 200);
      assert.ok(k > 0, `new keyframe at 200 ms (${JSON.stringify(added.tracks[0].keyframes)})`);
      await waitTlTime(page, 200);
      assert.equal(diffRgb(await previewRgb(page), before).mismatched, 0, 'a new keyframe takes the current value: no visual change');
      // the key bar edits the selected keyframe
      assert.equal(await kb('Keyframe time').inputValue(), '200');
      await kb('Keyframe value').click();
      await page.keyboard.press('Control+a');
      await page.keyboard.type('30');
      await page.keyboard.press('Enter');
      await waitMotion((m) => m.tracks[0].keyframes[k].value === 30, 'keyframe value 30');
      assert.equal(await lastLabel(a), 'Edit keyframe');
      await kb('Keyframe easing').selectOption('easeOut');
      await waitMotion((m) => m.tracks[0].keyframes[k].easing === 'easeOut', 'keyframe easing');
      await scrub(120);
      await oracle(motionId, 'edited keyframe value + easing');
      await scrub(200);
      await oracle(motionId, 'at the edited keyframe');
      await a.shot('motion-timeline-keys');

      // ---- Delete removes the selected keyframe (focus is on the track canvas after the click)
      const kfX = g.xOf(200, d);
      await page.mouse.click(kfX, y0); // selects the keyframe (hit radius 7 px)
      assert.equal(await kb('Keyframe time').inputValue(), '200', 'clicking the keyframe selects it');
      depth = await undoDepth(a);
      await page.keyboard.press('Delete');
      await waitMotion((m) => m.tracks[0].keyframes.length === n0, 'keyframe deleted');
      assert.equal(await lastLabel(a), 'Delete keyframe');
      assert.equal(await undoDepth(a), depth + 1);
      assert.equal((await motion()).tracks[0].keyframes.some((x) => x.t === 200), false);
      await scrub(200);
      await oracle(motionId, 'after delete');

      // ---- a new track from the key bar (layer opacity) also previews exactly
      await kb('New track target').selectOption('from');
      await kb('New track property').selectOption('opacity');
      await page.locator(`${TL} .fm-motion-keybar button`, { hasText: 'Track' }).click();
      await waitMotion((m) => m.tracks.some((t) => t.target === 'from' && t.property === 'opacity'), 'opacity track added');
      const row = (await motion()).tracks.findIndex((t) => t.target === 'from' && t.property === 'opacity');
      await kb('Keyframe value').click();
      await page.keyboard.press('Control+a');
      await page.keyboard.type('64');
      await page.keyboard.press('Enter');
      await waitMotion((m) => m.tracks[row].keyframes[0].value === 64, 'opacity start 64');
      await scrub(90);
      await oracle(motionId, 'with an opacity track');
      await assertClean(a, errors);
      return { metrics: { snappedTo: st, keyframesAfter: (await motion()).tracks.map((t) => `${t.target}.${t.property}:${t.keyframes.length}`).join(' ') } };
    } finally { await a.cleanup(); }
  },

  async 'cost badge mirrors motion.cost for every preset and updates within 500 ms of a keyboard preset change; unsupported effects flagged with their reason; frame-time estimate shown; motion inspector applies the cheaper alternative'({ launchApp }) {
    const a = await launchApp();
    const errors = watch(a.page);
    const { page } = a;
    try {
      const [home, menu] = await setup(a, 'Motion Cost');
      const edgeId = ok(await a.tool('flow.addTransition', { from: home, to: menu, trigger: { type: 'button', ref: 'button.PLAY', event: 'press' } }), 'flow.addTransition').edgeId;
      const motionId = ok(await a.tool('motion.create', { preset: 'slide', durationMs: 300, assignToEdgeId: edgeId }), 'motion.create').motionId;
      await selectEdge(a, edgeId);
      await page.waitForSelector(`${TL}[data-motion="${motionId}"]`);
      const tlBadge = page.locator(`${TL} .fm-motion-toolbar .fm-badge`, { hasText: 'est.' });
      const tlProblems = page.locator(`${TL} .fm-motion-toolbar .fm-badge`, { hasText: /problem/ });
      const insp = page.locator('[data-testid="inspector"] [data-inspector="flowEdge"]');
      const inspBadge = insp.locator('.fm-badge', { hasText: 'est.' });
      const waitBadge = (want) => page.waitForFunction(([sel, w]) => [...document.querySelectorAll(`${sel} .fm-motion-toolbar .fm-badge`)].some((b) => b.textContent === `${w} · est.`), [TL, want]);

      // every preset (and direction): the badge says what the cost model says, its tooltip gives the reason
      const classes = {};
      for (const [kind, dirs] of [['none', [null]], ['slide', ['left', 'up']], ['scroll', ['left', 'up']], ['wipe', ['left', 'up']], ['fade', [null]]]) {
        for (const dir of dirs) {
          ok(await a.tool('motion.update', { motionId, kind, ...(dir ? { direction: dir } : {}) }), `motion.update ${kind}`);
          const c = ok(await a.tool('motion.cost', { motionId }), 'motion.cost');
          await waitBadge(c.classification);
          assert.equal(await tlBadge.textContent(), `${c.classification} · est.`);
          assert.equal(await inspBadge.textContent(), `${c.classification} · est.`, 'the transition inspector shows the same estimate');
          const title = await tlBadge.getAttribute('title');
          assert.ok(title.startsWith(c.reason ?? c.reasons?.[0] ?? ''), `tooltip starts with the reason (${title.slice(0, 120)} / ${JSON.stringify(c).slice(0, 200)})`);
          assert.match(title, /Estimate \(inferred, not measured\)/, 'the tooltip says it is an estimate');
          assert.ok(title.includes(`frame time about ${c.frameMs} ms (peak ${c.peakFrameMs} ms, budget ${c.frameBudgetMs} ms)`), `the tooltip carries the estimated frame time of motion.cost (${title})`);
          assert.equal(await tlProblems.count(), 0);
          classes[`${kind}${dir ? `-${dir}` : ''}`] = c.classification;
        }
      }
      // the model classifies these presets as follows (a regression in the model shows up here, not only in unit tests)
      assert.equal(classes.none, 'ok');
      assert.equal(classes['wipe-up'], 'ok');
      assert.equal(classes.fade, 'expensive', 'full-screen blending is expensive');

      // R17.1 cached resource estimates ≤ 500 ms: real keyboard input on the Preset select; the clock starts in
      // the page before the key press and stops on the first frame whose badge tooltip has changed
      const presetSel = page.locator(`${TL} .fm-motion-toolbar select[aria-label="Preset"]`);
      await presetSel.focus();
      const badgeMs = [];
      for (const key of ['ArrowUp', 'ArrowDown', 'ArrowUp', 'ArrowDown']) {
        await page.evaluate((sel) => {
          const w = window;
          const badge = () => [...document.querySelectorAll(`${sel} .fm-motion-toolbar .fm-badge`)].find((b) => / · est\.$/.test(b.textContent ?? ''));
          const old = badge()?.getAttribute('title');
          w.__badgeT0 = performance.now(); w.__badgeMs = null;
          const tick = () => {
            const t = badge()?.getAttribute('title');
            if (t && t !== old) w.__badgeMs = performance.now() - w.__badgeT0;
            else if (performance.now() - w.__badgeT0 < 5000) requestAnimationFrame(tick);
          };
          requestAnimationFrame(tick);
        }, TL);
        await page.keyboard.press(key);
        await page.waitForFunction(() => window.__badgeMs != null, null, { timeout: 5000 });
        badgeMs.push(Math.round(await page.evaluate(() => window.__badgeMs) * 10) / 10);
      }
      assert.ok(Math.max(...badgeMs) <= 500, `cost badge updates within 500 ms of a preset change (R17.1): ${badgeMs.join(', ')} ms`);
      await waitForProject(a, (p) => p.motions[motionId].kind === 'fade', 'back on fade after the key presses');
      const fadeBadge = ok(await a.tool('motion.cost', { motionId }), 'motion.cost fade (keyboard)');
      await waitBadge(fadeBadge.classification);

      // sprite preset without a sprite asset: unsupported, the problem is named, renderFrames refuses
      await page.locator(`${TL} .fm-motion-toolbar select[aria-label="Preset"]`).selectOption('sprite');
      await waitForProject(a, (p) => p.motions[motionId].kind === 'sprite', 'sprite preset');
      await waitBadge('unsupported');
      await tlProblems.waitFor();
      assert.equal(await tlProblems.textContent(), '1 problem');
      assert.match(await tlProblems.getAttribute('title'), /sprite asset/);
      assert.match(await tlBadge.getAttribute('title'), /sprite asset/);
      const spriteCost = ok(await a.tool('motion.cost', { motionId }), 'motion.cost sprite');
      assert.equal(spriteCost.classification, 'unsupported');
      assert.ok(spriteCost.findings.some((f) => f.code === 'sprite_missing'));
      const refusedSprite = await a.tool('motion.renderFrames', { motionId });
      assert.equal(refusedSprite.ok, false);
      assert.equal(refusedSprite.error.code, 'motion_unsupported');
      await a.shot('motion-cost-sprite-unsupported');

      // a whole-layer scale (the device has no scaler) and a widget opacity track: both flagged
      const widgetId = (await projectDoc(a)).screens[menu].widgets[0].id;
      ok(await a.tool('motion.update', { motionId, tracks: [
        { target: 'to', property: 'w', keyframes: [{ t: 0, value: 120 }, { t: 300, value: 240 }] },
        { target: widgetId, property: 'opacity', keyframes: [{ t: 0, value: 0 }, { t: 300, value: 255 }] },
      ] }), 'motion.update unsupported tracks');
      await waitBadge('unsupported');
      await page.waitForFunction((sel) => [...document.querySelectorAll(`${sel} .fm-motion-toolbar .fm-badge`)].some((b) => b.textContent === '2 problems'), TL);
      const probTitle = await tlProblems.getAttribute('title');
      assert.match(probTitle, /no scaler/, `layer scale flagged (${probTitle})`);
      assert.match(probTitle, /widgets can only animate/, `widget opacity flagged (${probTitle})`);
      const layerCost = ok(await a.tool('motion.cost', { motionId }), 'motion.cost layer scale');
      assert.deepEqual(layerCost.findings.filter((f) => f.severity === 'error').map((f) => f.code).sort(), ['layer_scale_unsupported', 'widget_property_unsupported']);
      // the motion inspector repeats the findings and the tooltip-free table of estimates
      await insp.getByRole('button', { name: 'Edit motion' }).click();
      const mi = page.locator('[data-testid="inspector"] [data-inspector="motion"]');
      await mi.waitFor();
      assert.equal(await page.getAttribute('[data-testid="inspector"]', 'data-focus'), 'motion');
      assert.equal(await mi.locator('.fm-badge', { hasText: 'est.' }).first().textContent(), 'unsupported · est.');
      assert.equal(await mi.locator('.fm-motion-error', { hasText: 'no scaler' }).count() >= 1, true);
      assert.equal(await mi.locator('.fm-motion-error', { hasText: 'widgets can only animate' }).count() >= 1, true);
      await a.shot('motion-cost-unsupported-tracks');
      // every control of the timeline and the motion inspector carries a tooltip (documentation is generated from them)
      await page.mouse.click((await tlGeometry(page)).xOf(0, 300), (await tlGeometry(page)).rowY(0)); // select a keyframe: key bar controls appear
      await page.locator(`${TL} .fm-motion-keybar input[aria-label="Keyframe time"]`).waitFor();
      assert.deepEqual(await untitledControls(page, `${TL}, [data-testid="inspector"] [data-inspector="motion"]`), [], 'controls without a tooltip');

      // back to a preset from the motion inspector: fade is expensive (asserted above), so the inspector names a
      // cheaper preset and one click applies it
      await mi.locator('select[aria-label="Motion kind"]').selectOption('fade');
      await waitForProject(a, (p) => p.motions[motionId].kind === 'fade' && p.motions[motionId].tracks.length === 0, 'fade from the inspector');
      const fade = ok(await a.tool('motion.cost', { motionId }), 'motion.cost fade');
      assert.equal(fade.classification, 'expensive', 'fade is expensive, so the alternative path below must run');
      await page.waitForFunction((want) => document.querySelector('[data-inspector="motion"] .fm-badge')?.textContent === `${want} · est.`, fade.classification);
      // the estimated frame time (R8.8 timing) is shown with its basis, labelled as an estimate
      const ftRow = mi.locator('[data-testid="motion-cost-frametime"]');
      await page.waitForFunction(([want]) => (document.querySelector('[data-inspector="motion"] [data-testid="motion-cost-frametime"]')?.textContent ?? '').includes(want), [`≈${fade.frameMs} ms mean, ${fade.peakFrameMs} ms peak (budget ${fade.frameBudgetMs} ms`]);
      assert.match(await ftRow.textContent(), new RegExp(`≤${fade.achievableHz} fps\\) est\\.`));
      assert.match(await ftRow.getAttribute('title'), /^Inferred, not measured: push .* at a 12 MHz display bus \+ compose .* at 360 MHz\. Both clocks and the cycles per pixel are assumptions\.$/);
      const fadeFull = ok(await a.tool('motion.cost', { motionId }), 'motion.cost fade (full)');
      assert.ok(fadeFull.frameTimeMs && fadeFull.frameTimeMs.peak === fade.peakFrameMs, 'motion.cost returns the frame-time breakdown');
      assert.deepEqual(fadeFull.timingBasis, { displayBusHz: 12e6, cpuHz: 360e6 });
      assert.ok(fadeFull.assumptions.some((s) => /12 MHz display bus .*\(not measured\)/.test(s)), 'the assumption behind the frame time is listed');
      assert.ok(fade.alternative, `motion.cost suggests an alternative for ${fade.classification} (${JSON.stringify(fade).slice(0, 300)})`);
      const use = mi.getByRole('button', { name: new RegExp(`^Use ${fade.alternative.kind}`) });
      await use.click();
      await waitForProject(a, (p) => p.motions[motionId].kind === fade.alternative.kind, 'alternative applied');
      await page.waitForFunction(() => document.querySelector('[data-inspector="motion"] .fm-badge')?.textContent === 'ok · est.');
      await waitBadge('ok');
      const alternative = `${fade.alternative.kind}${fade.alternative.direction ? `-${fade.alternative.direction}` : ''}`;
      await assertClean(a, errors);
      return { metrics: { classes: JSON.stringify(classes), fade: fade.classification, alternative, badgeUpdateAfterKeyMs: badgeMs.join('/'), fadeFrameMs: `${fade.frameMs} mean / ${fade.peakFrameMs} peak (est., budget ${fade.frameBudgetMs})` } };
    } finally { await a.cleanup(); }
  },

  async 'flow.emitC generates the tables of the flow drawn in the editor; the flow editor is also docked in the Screens workspace'({ launchApp }) {
    const a = await launchApp();
    const errors = watch(a.page);
    const { page } = a;
    try {
      const [home, menu, edit] = await setup(a, 'Flow EmitC');
      // the flow is drawn with the mouse; triggers / guard / motion set in the inspector
      const e1 = await connectByDrag(a, home, menu);
      const e2 = await connectByDrag(a, menu, edit);
      const e3 = await connectByDrag(a, edit, home);
      const insp = page.locator('[data-testid="inspector"] [data-inspector="flowEdge"]');
      await insp.locator('select[aria-label="Hardware control"]').selectOption('button.HOME');
      await waitForProject(a, (p) => p.flow.edges.find((e) => e.id === e3).trigger.ref === 'button.HOME', 'e3 = HOME');
      ok(await a.tool('flow.setVariable', { name: 'mode', initial: 0 }), 'flow.setVariable');
      const cond = insp.locator('input[aria-label="Condition"]');
      await cond.click();
      await page.keyboard.type('mode != 2');
      await page.keyboard.press('Enter');
      await waitForProject(a, (p) => p.flow.edges.find((e) => e.id === e3).condition === 'mode != 2', 'guard on e3');
      await selectEdge(a, e1);
      await insp.getByRole('button', { name: 'New motion' }).click();
      const p = await waitForProject(a, (x) => !!x.flow.edges.find((e) => e.id === e1).motionId, 'motion on e1');
      await page.waitForFunction(() => document.querySelector('[data-panel="motion.flowEditor"] .fm-motion-toolbar .fm-badge')?.textContent === 'flow valid');

      const out = ok(await a.tool('flow.emitC', {}), 'flow.emitC');
      assert.deepEqual(out.files.map((f) => f.path).sort(), ['fm1box_flow.c', 'fm1box_flow.h', 'fm1box_flow_tables.c', 'fm1box_flow_tables.h']);
      assert.equal(out.stats.states, 3, 'one state per screen');
      assert.equal(out.stats.edges, p.flow.edges.length, 'one table row per transition');
      assert.equal(out.stats.variables, 1);
      assert.equal(out.stats.motions, 1, 'the one motion in use');
      assert.ok(out.stats.guardBytes > 0, 'the guard is compiled to bytecode');
      assert.equal(out.stats.confidence, 'inferred', 'sizes are estimates');
      // read the whole tables file page by page and check that every screen and transition is in it
      const meta = out.files.find((f) => f.path === 'fm1box_flow_tables.c');
      let text = '';
      for (let offset = 0; offset < meta.lines; offset += 400) {
        const part = ok(await a.tool('flow.emitC', { file: 'fm1box_flow_tables.c', offset, limit: 400 }), 'flow.emitC page');
        text += (offset ? '\n' : '') + part.preview.text;
      }
      assert.equal(text.split('\n').length, meta.lines, 'pagination returns every line');
      for (const s of [home, menu, edit]) assert.ok(text.includes(s) || text.includes(p.screens[s].name), `screen ${p.screens[s].name} appears in the tables`);
      assert.match(text, /mode/, 'the variable is named in the tables');
      // an invalid flow is refused instead of emitting something arbitrary (ambiguous trigger)
      const dup = ok(await a.tool('flow.addTransition', { from: home, to: edit, trigger: p.flow.edges.find((e) => e.id === e1).trigger }), 'duplicate trigger');
      assert.equal((await a.tool('flow.emitC', {})).error.code, 'flow_invalid');
      ok(await a.tool('flow.removeTransition', { edgeId: dup.edgeId }), 'flow.removeTransition');
      assert.equal((await a.tool('flow.emitC', {})).ok, true);

      // the same flow editor is docked at the bottom of the Screens workspace
      await page.click('.fm-workspace-tabs [data-tab="screens"]');
      await page.waitForSelector('[data-testid="dock"][data-workspace="screens"]');
      // which panel instances are open is read from the dock itself: the Screens placements, not the Motion ones
      // (both render the same component, so the data-panel attribute alone cannot tell them apart)
      await page.waitForFunction(() => {
        const ids = (document.querySelector('[data-testid="dock"]')?.getAttribute('data-panels') ?? '').split(' ');
        return ids.includes('motion.flowEditor.screens') && ids.includes('motion.timeline.screens') && !ids.includes('motion.flowEditor') && !ids.includes('motion.timeline');
      }, null, { timeout: 10000 });
      const dockPanels = (await page.getAttribute('[data-testid="dock"]', 'data-panels')).split(' ');
      const flowTab = page.locator('[data-testid="dock"] .dv-tab', { hasText: /^Flow$/ });
      assert.equal(await flowTab.count(), 1, 'one Flow tab in the Screens workspace');
      await flowTab.click();
      await page.waitForSelector('[data-panel="motion.flowEditor"] .react-flow__node', { timeout: 10000 });
      assert.equal(await page.locator('[data-panel="motion.flowEditor"]').count(), 1, 'exactly one flow editor instance is mounted');
      assert.equal(await page.locator('[data-panel="motion.flowEditor"] .react-flow__node').count(), 3);
      assert.equal(await page.locator('[data-panel="motion.flowEditor"] .fm-motion-edge-label').count(), 3);
      await a.shot('motion-flow-in-screens-workspace');
      // the Timeline tab of the Screens workspace shows the motion of the selected transition (e1, selected above
      // in the Motion workspace; the selection is shared), and its preview is pixel-exact
      assert.match(await page.locator(`[data-panel="motion.flowEditor"] [data-edge="${e1}"]`).getAttribute('class'), /is-selected/, 'e1 is still the selected transition');
      const tlTab = page.locator('[data-testid="dock"] .dv-tab', { hasText: /^Timeline$/ });
      assert.equal(await tlTab.count(), 1, 'one Timeline tab in the Screens workspace');
      await tlTab.click();
      const e1Motion = (await projectDoc(a)).flow.edges.find((e) => e.id === e1).motionId;
      await page.waitForSelector(`${TL}[data-motion="${e1Motion}"]`, { state: 'visible', timeout: 10000 });
      assert.equal(await page.locator(TL).count(), 1, 'exactly one timeline instance is mounted');
      const g = await tlGeometry(page);
      const dur = (await tlTime(page)).d;
      assert.ok(dur > 0, `the new motion has a duration (${dur} ms)`);
      const half = Math.round(dur / 2);
      await page.mouse.click(g.xOf(half, dur), g.rulerY);
      await waitTlTime(page, half);
      const oracle = await makeOracle(a, home, menu);
      await oracle(e1Motion, 'Screens-workspace timeline preview');
      await a.shot('motion-timeline-in-screens-workspace');
      await assertClean(a, errors);
      return { metrics: { dockPanels: dockPanels.filter((d) => d.startsWith('motion.')).join(' '), stats: JSON.stringify(out.stats).slice(0, 400), tablesLines: meta.lines, files: out.files.map((f) => `${f.path}:${f.bytes}`).join(' ') } };
    } finally { await a.cleanup(); }
  },
};

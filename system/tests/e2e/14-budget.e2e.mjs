// Budget package in the running app (mandate §14; R14.1–R14.5, N3, R17.1): the bottom resource bar in every
// workspace, the budget.breakdown panel / drawer and the budget.* tools. Interaction claims use real pointer and
// keyboard input; tool calls build the designs and record measurements the way the build / emulator pipelines do.
// One test runs the REAL pipeline: build.run (pi32v2 toolchain from FM1BOX_TOOLCHAINS_DIR or system/.cache/toolchains)
// -> linker map -> budget.recordBuild -> bar, checked against build.map; it reports BLOCKED when no toolchain is found.
// The other build figures are FIXTURE input for edge cases a real build cannot produce on demand (over budget, stale,
// missing provenance). Runtime figures are always fixture input: nothing in the app produces runtime measurements yet
// (no emulator / device run calls budget.recordRuntime), so the test 'runtime measurements from a real run' stays
// BLOCKED with that reason until a producer exists.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';

const CATEGORIES = ['appFlash', 'staticRam', 'dynamicRam', 'stack', 'audioBuffers', 'graphics', 'storage', 'dspCpu'];
const WORKSPACES = ['instruments', 'screens', 'dsp', 'motion', 'anatomy', 'testing', 'deployment'];
const BAR = '[data-testid="resource-bar"]';
const seg = (cat) => `${BAR} .fm-budget-seg[data-budget-category="${cat}"]`;

// ---------------------------------------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------------------------------------

function watch(page) {
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console.error: ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  return errors;
}
async function assertClean(a, errors) {
  const diag = await a.page.evaluate(() => window.__fm1boxDiag);
  assert.deepEqual(diag.csp, [], 'no CSP violations');
  assert.deepEqual(diag.errors, [], 'no renderer errors');
  assert.deepEqual(diag.features.filter((f) => !f.ok), [], 'every feature package registered');
  assert.deepEqual(errors, [], 'no console errors / page errors');
}
const waitForShell = (page) => page.waitForSelector('.fm-app[data-ready="true"]');
async function ok(a, name, input = {}) {
  const r = await a.tool(name, input);
  assert.equal(r.ok, true, `${name} ${JSON.stringify(input).slice(0, 200)} → ${JSON.stringify(r).slice(0, 600)}`);
  return r.data;
}
async function openProject(a, name) {
  await waitForShell(a.page);
  const created = await ok(a, 'project.create', { name });
  await a.page.waitForSelector(`${BAR} .fm-budget-seg`);
  return created;
}
/** Everything the bar shows per category, read from the DOM. */
const readBar = (page) => page.locator(`${BAR} .fm-budget-seg`).evaluateAll((els) => Object.fromEntries(els.map((e) => {
  const value = e.querySelector('[data-budget-value]');
  const fill = e.querySelector('.fm-budget-fill');
  const r = e.getBoundingClientRect();
  return [e.dataset.budgetCategory, {
    label: e.querySelector('.fm-budget-seg-label')?.textContent ?? '', src: e.querySelector('[data-budget-src]')?.textContent ?? '', value: value?.textContent ?? '',
    status: e.dataset.budgetStatus, source: e.dataset.budgetSource, stale: e.dataset.budgetStale, partial: e.dataset.budgetPartial ?? null,
    track: e.querySelector('[data-budget-track]')?.getAttribute('data-budget-track'), fill: !!fill, fillWidth: fill ? fill.style.width : null,
    fillColor: fill ? getComputedStyle(fill).backgroundColor : null, valueColor: value ? getComputedStyle(value).color : null, title: e.title,
    box: { x: r.x, y: r.y, w: r.width, h: r.height },
  }];
})));
const verdict = (page) => page.locator(`${BAR} .fm-budget-verdict`).evaluate((e) => ({ text: e.textContent, state: e.dataset.budgetVerdict, deployable: e.dataset.budgetDeployable, unknown: e.dataset.budgetUnknown, title: e.title, color: getComputedStyle(e).color }));
/** Wait until the verdict button shows the given state (data-budget-verdict). */
const waitVerdict = (page, state, what) => page.waitForFunction((st) => document.querySelector('[data-testid="resource-bar"] .fm-budget-verdict')?.getAttribute('data-budget-verdict') === st, state, { timeout: 5000 })
  .catch(async () => { throw new Error(`verdict never became "${state}" (${what}; is ${JSON.stringify(await verdict(page).catch(() => null))})`); });
/** The three lines no runtime test has measured, as the verdict names them. */
const UNKNOWN_WITHOUT_RUNTIME = ['dynamicRam', 'stack', 'dspCpu'];
const MEASURED_WITH_UNKNOWN_TEXT = 'Measured within budget · heap, stack, CPU unknown';
/** Resolve a CSS colour token to the computed rgb() string the browser uses. */
const tokenColor = (page, token) => page.evaluate((t) => {
  const s = document.createElement('span');
  s.style.color = `var(${t})`;
  document.body.appendChild(s);
  const c = getComputedStyle(s).color;
  s.remove();
  return c;
}, token);
/**
 * Wait until a segment matches every field of `want` (source, stale, status, partial: data attributes;
 * src: the visible source label). The page's CSP forbids eval, so the predicate is data, not code.
 */
const waitSeg = (page, cat, want, what) => page.waitForFunction(([sel, w]) => {
  const e = document.querySelector(sel);
  if (!e) return false;
  const got = { source: e.dataset.budgetSource, stale: e.dataset.budgetStale, status: e.dataset.budgetStatus, partial: e.dataset.budgetPartial ?? 'false', src: e.querySelector('[data-budget-src]')?.textContent };
  return Object.entries(w).every(([k, v]) => got[k] === v);
}, [seg(cat), want], { timeout: 5000 }).catch(async (err) => {
  const now = await page.locator(seg(cat)).evaluate((e) => `${e.dataset.budgetSource}/${e.dataset.budgetStatus}/stale=${e.dataset.budgetStale} "${e.textContent}"`).catch(() => 'missing');
  throw new Error(`bar never reached: ${what} ${JSON.stringify(want)} (now ${now}; ${err.message.split('\n')[0]})`);
});

/** Same rounding as @fm1box/budget formatBytes (used to compare the bar with the budget.* tools). */
function formatBytes(n) {
  if (n == null) return 'unknown';
  if (n < 1024) return `${Math.round(n)} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 100 * 1024 ? 1 : 0)} KiB`;
  return `${(n / 1024 / 1024).toFixed(2)} MiB`;
}
const lineOf = (report, cat) => report.lines.find((l) => l.category === cat);
const pct = (arr, p) => { const s = [...arr].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]; };
const round1 = (n) => Math.round(n * 10) / 10;

/**
 * Invoke a tool from the renderer and measure the time until the named bar segment shows a different figure
 * (its data-budget-used; the visible text is rounded). A MutationObserver stamps the DOM change; the next
 * animation frame is when it is painted.
 */
const editLatency = (page, cat, tool, input) => page.evaluate(([sel, name, inp]) => new Promise((resolve) => {
  const el = () => document.querySelector(sel);
  const before = el()?.dataset.budgetUsed;
  const beforeText = el()?.querySelector('[data-budget-value]')?.textContent;
  let changedAt = null;
  const obs = new MutationObserver(() => { if (changedAt == null && el()?.dataset.budgetUsed !== before) changedAt = performance.now(); });
  obs.observe(document.querySelector('[data-testid="resource-bar"]'), { subtree: true, childList: true, attributes: true, attributeFilter: ['data-budget-used'] });
  const t0 = performance.now();
  void window.fm1box.invokeTool(name, inp).then((r) => {
    const toolMs = performance.now() - t0;
    const finish = () => {
      if (changedAt != null) {
        obs.disconnect();
        requestAnimationFrame(() => resolve({ r, toolMs, changeMs: changedAt - t0, paintMs: performance.now() - t0, before: `${beforeText} (${before} B)`, after: `${el()?.querySelector('[data-budget-value]')?.textContent} (${el()?.dataset.budgetUsed} B)` }));
        return;
      }
      if (performance.now() - t0 > 5000) { obs.disconnect(); resolve({ r, toolMs, timeout: true, before: `${beforeText} (${before} B)` }); return; }
      requestAnimationFrame(finish);
    };
    finish();
  });
}), [`[data-testid="resource-bar"] .fm-budget-seg[data-budget-category="${cat}"]`, tool, input]);

function widget(id, type, x, y, w, h, props = {}) {
  return { id, type, name: id, x, y, w, h, visible: true, locked: false, props, bindings: {} };
}

function crc32(buf) {
  let crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    let c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
/** A real RGB PNG file (gradient) for screen.importImage. */
function writePng(file, w, h) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0;
    for (let x = 0; x < w; x++) { const o = y * (w * 3 + 1) + 1 + x * 3; raw[o] = (x * 255) / w; raw[o + 1] = (y * 255) / h; raw[o + 2] = 128; }
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}
/** A real 16-bit mono WAV file (sine); returns its size in bytes. */
function writeWav(file, frames, rate = 44100) {
  const data = Buffer.alloc(frames * 2);
  for (let i = 0; i < frames; i++) data.writeInt16LE(Math.round(Math.sin((i * 2 * Math.PI * 440) / rate) * 12000), i * 2);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + data.length, 4); h.write('WAVE', 8); h.write('fmt ', 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(data.length, 40);
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, Buffer.concat([h, data]));
  return statSync(file).size;
}
/** Add a WAV file that exists in the project as a sample asset (there is no sample import tool yet). */
async function addSample(a, projectDir, id, name, frames) {
  const rel = `assets/${id}.wav`;
  const bytes = frames == null ? 0 : writeWav(join(projectDir, rel), frames);
  if (frames == null) writeWav(join(projectDir, rel), 64); // the file exists, but its size is not recorded in the asset
  await ok(a, 'project.apply', { command: { label: `Add sample ${name}`, ops: [{ op: 'set', path: ['assets', id], value: { id, name, kind: 'sample', path: rel, bytes } }] } });
  return bytes;
}
/** A build measurement in the shape the SDK hands to budget.recordBuild (figures are test input). */
const buildInput = (fp, over = {}) => ({
  target: 'e2e-fixture', designFingerprint: fp, appImageBytes: 201_000, staticRamBytes: 88_000, stackBytes: 8192, heapBytes: 16384,
  flashByCategory: { 'app code': 61_000, platform: 120_000, 'graphics assets': 20_000 }, ramByCategory: { '.bss': 80_000, '.data': 8_000 },
  topSymbols: [{ name: 'render_voice', bytes: 4096, region: 'flash', object: 'dsp.o' }, { name: 'voice_state', bytes: 20_000, region: 'ram', object: 'dsp.o' }],
  topObjects: [{ name: 'dsp.o', flashBytes: 30_000, ramBytes: 22_000 }],
  ...over,
});
async function clickWorkspace(page, ws) {
  await page.click(`.fm-workspace-tabs [data-tab="${ws}"]`);
  await page.waitForSelector(`[data-testid="dock"][data-workspace="${ws}"]`);
}
const inspectorFocus = (page) => page.getAttribute('[data-testid="inspector"]', 'data-focus');
const waitFocus = (page, focus) => page.waitForFunction((f) => document.querySelector('[data-testid="inspector"]')?.getAttribute('data-focus') === f, focus, { timeout: 5000 })
  .catch(async () => { throw new Error(`inspector focus never became "${focus}" (is "${await inspectorFocus(page)}")`); });

// ---------------------------------------------------------------------------------------------------------
// tests
// ---------------------------------------------------------------------------------------------------------

export const tests = {
  async 'bar in every workspace: eight categories labelled estimate/measured/unknown, app-flash limit is usable flash (~443 KiB), unknown never drawn as zero'({ launchApp }) {
    const a = await launchApp();
    const { page } = a;
    const errors = watch(page);
    try {
      await openProject(a, 'Budget Bar');
      // an empty design has no DSP to estimate, but the platform's own load is unknown: not "0%"
      const empty = await readBar(page);
      assert.deepEqual([empty.dspCpu.source, empty.dspCpu.value.trim(), empty.dspCpu.track, empty.dspCpu.fill], ['unknown', 'unknown', 'unknown', false], `empty design CPU: ${JSON.stringify(empty.dspCpu.value)}`);
      // a graph instrument gives the CPU line an operation count, which still cannot become a load figure
      await ok(a, 'instrument.add', { catalogId: 'fm1box.fmBell' });
      await page.waitForFunction(() => /ops\/frame/.test(document.querySelector('[data-testid="resource-bar"] [data-budget-category="dspCpu"]')?.textContent ?? ''));
      const report = await ok(a, 'budget.report');
      const profile = (await ok(a, 'hardware.profile', { id: 'fm1' })).memory;
      const appLimit = profile.flashAppBytes.value;
      assert.equal(lineOf(report, 'appFlash').limit, appLimit, 'budget.report uses the usable app-flash size of the profile');
      assert.ok(appLimit > 400 * 1024 && appLimit < 500 * 1024, `usable app flash is ${appLimit} B`);
      assert.notEqual(appLimit, profile.flashPhysicalBytes.value, 'usable app flash is not the physical flash size');
      assert.equal(profile.flashPhysicalBytes.value, 1024 * 1024, 'the profile does know the 1 MiB physical flash');

      const unknownCats = report.lines.filter((l) => l.used == null).map((l) => l.category);
      assert.ok(['dynamicRam', 'stack', 'dspCpu'].every((c) => unknownCats.includes(c)), `heap, stack and CPU load are unknown before any measurement (unknown: ${unknownCats.join(', ')})`);

      const perWorkspace = {};
      const viewport = page.viewportSize() ?? await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
      for (const ws of WORKSPACES) {
        await clickWorkspace(page, ws);
        const bar = await readBar(page);
        assert.deepEqual(Object.keys(bar).sort(), [...CATEGORIES].sort(), `${ws}: one segment per category`);
        for (const cat of CATEGORIES) {
          const s = bar[cat];
          assert.ok(s.label.trim().length > 0, `${ws}/${cat}: labelled`);
          assert.match(s.src, /^(estimate|measured|unknown)$/, `${ws}/${cat}: source label "${s.src}"`);
          assert.equal(s.src, s.source, `${ws}/${cat}: the visible label is the line's source`);
          assert.ok(s.box.w >= 60 && s.box.h >= 20, `${ws}/${cat}: segment is visible (${JSON.stringify(s.box)})`);
          assert.ok(s.box.y + s.box.h <= viewport.height + 1 && s.box.x + s.box.w <= viewport.width + 1, `${ws}/${cat}: segment inside the window`);
          assert.match(s.title, /estimate|measured|unknown/, `${ws}/${cat}: tooltip states the evidence`);
        }
        // the flash limit is the usable application region, never the 1 MiB chip
        assert.match(bar.appFlash.value, /\/ 443(\.\d)? KiB$/, `${ws}: app flash "${bar.appFlash.value}"`);
        assert.doesNotMatch(bar.appFlash.value, /MiB|1024 KiB/, `${ws}: no physical flash size in the app flash figure`);
        assert.match(bar.appFlash.title, /not the 1048576-byte physical flash/, `${ws}: the tooltip says why`);
        // unknown values: labelled, no fill, never "0"
        for (const cat of unknownCats) {
          const s = bar[cat];
          assert.equal(s.source, 'unknown', `${ws}/${cat}: source`);
          assert.equal(s.status, 'unknown', `${ws}/${cat}: status`);
          assert.match(s.value, /^unknown/, `${ws}/${cat}: value "${s.value}"`);
          assert.doesNotMatch(s.value, /(^|\s)0(\.0)?\s?(B|%|KiB)/, `${ws}/${cat}: unknown is not shown as zero ("${s.value}")`);
          assert.equal(s.track, 'unknown', `${ws}/${cat}: dashed unknown track`);
          assert.equal(s.fill, false, `${ws}/${cat}: no fill bar for an unknown value`);
        }
        perWorkspace[ws] = Object.fromEntries(CATEGORIES.map((c) => [c, `${bar[c].value} [${bar[c].src}]`]));
        if (ws === 'dsp' || ws === 'anatomy') await a.shot(`budget-bar-${ws}`);
      }
      // the bar shows the same figures as the budget.report tool (one engine for UI and tools)
      const bar = await readBar(page);
      for (const l of report.lines.filter((x) => x.unit === 'bytes' && x.used != null)) {
        assert.equal(bar[l.category].value.trim(), `${formatBytes(l.used)} / ${formatBytes(l.limit)}`, `${l.category}: bar equals budget.report`);
      }
      assert.match(bar.dspCpu.value, /^unknown · \d+ ops\/frame$/, `CPU shows the operation count but no invented percentage ("${bar.dspCpu.value}")`);
      const v = await verdict(page);
      assert.equal(v.deployable, 'false', 'estimates alone are never deployable');
      assert.equal(v.state, 'unbuilt');
      await assertClean(a, errors);
      return { metrics: { appFlashLimitBytes: appLimit, physicalFlashBytes: profile.flashPhysicalBytes.value, unknownCategories: unknownCats, workspacesChecked: WORKSPACES.length, bar: perWorkspace.dsp, verdict: v.text } };
    } finally { await a.cleanup(); }
  },

  async 'estimates follow tool and UI edits: change-to-bar latency and cached recompute time (R14.2, R17.1)'({ launchApp }) {
    const a = await launchApp();
    const { page } = a;
    const errors = watch(page);
    try {
      await openProject(a, 'Budget Latency');
      // a realistic design: 12 screens × 30 widgets
      const ops = [];
      for (let s = 0; s < 12; s++) {
        const widgets = [];
        for (let i = 0; i < 30; i++) {
          const t = ['text', 'rect', 'meter', 'knob', 'fader'][i % 5];
          widgets.push(widget(`s${s}w${i}`, t, (i % 6) * 40, Math.floor(i / 6) * 44, t === 'text' ? 80 : 36, t === 'text' ? 12 : 36, t === 'text' ? { text: `Label ${s}.${i}`, font: '6x8', color: '#ffffff' } : { value: 0.5, min: 0, max: 1, fill: '#336699' }));
        }
        ops.push({ op: 'set', path: ['screens', `s${s}`], value: { id: `s${s}`, name: `Screen ${s}`, kind: 'screen', background: '#000000', widgets } }, { op: 'insert', path: ['screenOrder'], index: s, value: `s${s}` });
      }
      const big = await editLatency(page, 'appFlash', 'project.apply', { command: { label: 'Add 12 screens', ops } });
      assert.equal(big.r.ok, true, JSON.stringify(big.r).slice(0, 400));
      assert.ok(!big.timeout, 'app flash followed the 12-screen edit');

      const samples = [];
      const record = async (what, cat, tool, input) => {
        const m = await editLatency(page, cat, tool, input);
        assert.equal(m.r.ok, true, `${what}: ${JSON.stringify(m.r).slice(0, 400)}`);
        assert.ok(!m.timeout, `${what}: the ${cat} segment changed (stayed "${m.before}")`);
        const computeMs = Number.parseFloat(await page.getAttribute(`${BAR} .fm-budget-bar`, 'data-budget-compute-ms'));
        samples.push({ what, cat, changeMs: round1(m.changeMs), paintMs: round1(m.paintMs), toolMs: round1(m.toolMs), computeMs, before: m.before, after: m.after });
        return m;
      };
      for (let i = 0; i < 6; i++) await record(`add text widget ${i}`, 'appFlash', 'screen.addWidget', { screenId: 's3', type: 'text', x: 4, y: 200 + i, w: 120, h: 10, props: { text: `Added label number ${i}`, font: '6x8' } });
      // (a text widget draws only the glyphs that fit, so the widget grows with its text)
      for (let i = 0; i < 4; i++) await record(`edit widget text ${i}`, 'appFlash', 'screen.updateWidget', { screenId: 's5', widgetId: 's5w0', w: 120 + i * 30, props: { text: `A longer replacement label, round ${i} ${'x'.repeat(i * 8)}` } });
      const inst = (await record('add FM Keys instrument', 'appFlash', 'instrument.add', { catalogId: 'fm1box.fmKeys' })).r.data;
      await record('polyphony 8 → 4', 'staticRam', 'dsp.setPolyphony', { graphId: inst.graphId, polyphony: 4 });
      await record('polyphony 4 → 12', 'audioBuffers', 'dsp.setPolyphony', { graphId: inst.graphId, polyphony: 12 });
      await record('undo polyphony', 'staticRam', 'project.undo', {});
      await record('add slide motion', 'graphics', 'motion.create', { preset: 'slide', name: 'Slide in' });

      // the bar still equals the authoritative engine after the burst
      const report = await ok(a, 'budget.report');
      let bar = await readBar(page);
      for (const l of report.lines.filter((x) => x.unit === 'bytes' && x.used != null)) assert.equal(bar[l.category].value.trim(), `${formatBytes(l.used)} / ${formatBytes(l.limit)}`, `${l.category} after edits`);

      // a real UI edit: the navigator's add-screen button (pointer input) moves the bar too
      const before = await page.getAttribute(seg('appFlash'), 'data-budget-used');
      await page.evaluate(() => {
        const sel = '[data-testid="resource-bar"] .fm-budget-seg[data-budget-category="appFlash"]';
        const w = window;
        w.__budgetUi = { before: document.querySelector(sel).dataset.budgetUsed, down: null, changed: null };
        document.addEventListener('pointerdown', () => { w.__budgetUi.down ??= performance.now(); }, { capture: true, once: true });
        new MutationObserver((_, o) => { if (document.querySelector(sel).dataset.budgetUsed !== w.__budgetUi.before) { w.__budgetUi.changed = performance.now(); o.disconnect(); } })
          .observe(document.querySelector('[data-testid="resource-bar"]'), { subtree: true, childList: true, attributes: true, attributeFilter: ['data-budget-used'] });
      });
      await page.click('[data-testid="nav-add-screen"]');
      await page.waitForFunction(() => window.__budgetUi.changed != null, null, { timeout: 5000 });
      const ui = await page.evaluate(() => window.__budgetUi);
      assert.ok(Number(await page.getAttribute(seg('appFlash'), 'data-budget-used')) > Number(before), 'adding a screen from the navigator increased app flash');
      const uiLatency = round1(ui.changed - ui.down);

      const change = samples.map((s) => s.changeMs);
      const compute = samples.map((s) => s.computeMs);
      const p95 = pct(change, 95);
      assert.ok(p95 < 500, `change-to-bar latency p95 ${p95} ms (target: cached estimates within 500 ms)`);
      assert.ok(uiLatency < 500, `pointer-to-bar latency ${uiLatency} ms`);
      assert.ok(pct(compute, 95) < 100, `cached recompute p95 ${pct(compute, 95)} ms`);
      await a.shot('budget-bar-after-edits');
      await assertClean(a, errors);
      return {
        metrics: {
          design: '12 screens × 30 widgets + 1 instrument + 1 motion', edits: samples.length,
          changeToBarMs: { p50: pct(change, 50), p95, max: Math.max(...change) }, recomputeMs: { p50: pct(compute, 50), p95: pct(compute, 95), max: Math.max(...compute) },
          bulkEditChangeMs: round1(big.changeMs), pointerToBarMs: uiLatency, samples: samples.map((s) => `${s.what}: ${s.changeMs} ms (compute ${s.computeMs} ms) ${s.cat} ${s.before} → ${s.after}`),
        },
      };
    } finally { await a.cleanup(); }
  },

  async 'segment click opens the breakdown (drawer or Budget panel); row click selects the entity and the inspector follows (R14.3)'({ launchApp }) {
    const a = await launchApp();
    const { page } = a;
    const errors = watch(page);
    try {
      await openProject(a, 'Budget Breakdown');
      const screen = { id: 's_main', name: 'Main', kind: 'screen', background: '#000000', widgets: [
        widget('w_title', 'text', 8, 8, 200, 16, { text: 'Budget breakdown', font: '8x16', color: '#ffffff' }),
        widget('w_knob', 'knob', 20, 60, 48, 48, { value: 0.5, min: 0, max: 1 }),
        widget('w_meter', 'meter', 180, 50, 16, 100, { value: 0.7 }),
      ] };
      await ok(a, 'project.apply', { command: { label: 'Add screen', ops: [{ op: 'set', path: ['screens', 's_main'], value: screen }, { op: 'insert', path: ['screenOrder'], index: 0, value: 's_main' }] } });
      const inst = await ok(a, 'instrument.add', { catalogId: 'fm1box.fmBell' });
      await page.waitForSelector(`${seg('appFlash')}`);

      // --- anatomy has no Budget dock panel: a segment click opens the drawer above the bar
      await clickWorkspace(page, 'anatomy');
      assert.equal(await page.locator('[data-testid="budget-drawer"]').count(), 0);
      await page.click(seg('appFlash'));
      await page.waitForSelector('[data-testid="budget-drawer"] [data-testid="budget-breakdown"][data-budget-category="appFlash"]');
      assert.equal(await page.getAttribute(seg('appFlash'), 'aria-pressed'), 'true', 'the segment shows it is open');
      const drawerRows = await page.locator('[data-testid="budget-drawer"] .fm-budget-row[data-budget-depth="0"]').count();
      assert.ok(drawerRows >= 4, `top-level rows in the drawer: ${drawerRows}`);
      await a.shot('budget-drawer-appflash');
      // clicking the same segment again closes it; Escape closes it too
      await page.click(seg('appFlash'));
      await page.waitForSelector('[data-testid="budget-drawer"]', { state: 'detached' });
      await page.click(seg('appFlash'));
      await page.waitForSelector('[data-testid="budget-drawer"]');
      await page.locator('[data-testid="budget-drawer"] .fm-budget-row').first().focus();
      await page.keyboard.press('Escape');
      await page.waitForSelector('[data-testid="budget-drawer"]', { state: 'detached' });
      await page.click(seg('appFlash'));
      await page.waitForSelector('[data-testid="budget-drawer"]');

      // --- row click selects the screen; the inspector follows
      const screenRow = page.locator('[data-testid="budget-drawer"] [data-budget-item="screen:s_main"]');
      await screenRow.click();
      await waitFocus(page, 'screen');
      assert.equal(await screenRow.getAttribute('aria-selected'), 'true', 'the selected row is marked');
      assert.equal(await screenRow.getAttribute('aria-expanded'), 'true', 'its widgets are listed under it');
      // a second click keeps it open (rows never collapse under the pointer); the twisty collapses / expands
      await screenRow.click();
      assert.equal(await screenRow.getAttribute('aria-expanded'), 'true', 'clicking a selected row does not collapse it');
      await screenRow.locator('[data-budget-twisty]').click();
      assert.equal(await screenRow.getAttribute('aria-expanded'), 'false', 'the twisty collapses');
      assert.equal(await page.locator('[data-testid="budget-drawer"] [data-budget-item^="widget:s_main:"]').count(), 0);
      await screenRow.locator('[data-budget-twisty]').click();
      assert.equal(await screenRow.getAttribute('aria-expanded'), 'true', 'the twisty expands');
      assert.equal(await page.locator('[data-testid="budget-drawer"] [data-budget-item^="widget:s_main:"]').count(), 3, 'one row per widget');
      // child row (widget) — keyboard: focus and Enter
      const widgetRow = page.locator('[data-testid="budget-drawer"] [data-budget-item="widget:s_main:w_knob"]');
      await widgetRow.focus();
      await page.keyboard.press('Enter');
      await waitFocus(page, 'widget');
      assert.equal(await widgetRow.getAttribute('aria-selected'), 'true', 'the widget row is marked selected');
      // instrument DSP code row → instrument inspector; its kernel child → node inspector
      const instRow = page.locator(`[data-testid="budget-drawer"] [data-budget-item="graph:${inst.graphId}"]`);
      await instRow.click();
      await waitFocus(page, 'instrument');
      assert.equal(await page.getAttribute('[data-testid="inspector"] [data-inspector="instrument"]', 'data-instrument'), inst.instrumentId, 'the inspector shows the clicked instrument');
      assert.equal(await page.inputValue('[data-testid="inspector"] input[aria-label="Instrument name"]'), 'FM Bell');
      const kernelRow = page.locator(`[data-testid="budget-drawer"] [data-budget-item^="kernel:${inst.graphId}:"]`).first();
      assert.equal(await kernelRow.count(), 1, 'FM Bell has a kernel of its own (shared kernels are pooled elsewhere)');
      await kernelRow.click();
      await waitFocus(page, 'node');
      // the category selector switches the breakdown; a CPU row selects the instrument as well
      await page.selectOption('[data-testid="budget-drawer"] select[aria-label="Budget category"]', 'dspCpu');
      await page.waitForSelector('[data-testid="budget-drawer"] [data-testid="budget-breakdown"][data-budget-category="dspCpu"]');
      assert.equal(await page.getAttribute(seg('dspCpu'), 'aria-pressed'), 'true', 'the bar follows the selector');
      const cpuNodes = page.locator(`[data-testid="budget-drawer"] [data-budget-item="graph-cpu:${inst.graphId}"]`);
      await cpuNodes.click();
      await waitFocus(page, 'instrument');
      const nodeCpuRow = page.locator(`[data-testid="budget-drawer"] [data-budget-item^="node-cpu:${inst.graphId}:"]`).first();
      await nodeCpuRow.click();
      await waitFocus(page, 'node');
      // double-click opens the entity's workspace
      await page.selectOption('[data-testid="budget-drawer"] select[aria-label="Budget category"]', 'appFlash');
      await page.locator('[data-testid="budget-drawer"] [data-budget-item="screen:s_main"]').dblclick();
      await page.waitForSelector('[data-testid="dock"][data-workspace="screens"]');

      // --- a workspace with the Budget panel: when the panel is the visible tab the segment drives the panel
      await clickWorkspace(page, 'dsp');
      await page.locator('[data-testid="dock"] .dv-default-tab', { hasText: 'Budget' }).click();
      await page.waitForSelector('[data-testid="dock"] .fm-budget-panel');
      assert.equal(await page.locator('[data-testid="budget-drawer"]').count(), 0, 'no drawer while the dock panel shows the breakdown');
      await page.click(seg('staticRam'));
      await page.waitForSelector('[data-testid="dock"] [data-testid="budget-breakdown"][data-budget-category="staticRam"]');
      assert.equal(await page.locator('[data-testid="budget-drawer"]').count(), 0, 'the click went to the dock panel, not a drawer');
      const stateRow = page.locator(`[data-testid="dock"] [data-budget-item="graph-state:${inst.graphId}"]`);
      await stateRow.click();
      await waitFocus(page, 'instrument');
      assert.match(await page.textContent('[data-testid="dock"] [data-testid="budget-ram-total"]'), /RAM total .* \+ unknown heap \/ stack/, 'RAM total admits the unknown parts');
      await a.shot('budget-panel-staticram');
      await assertClean(a, errors);
      return { metrics: { drawerTopLevelRows: drawerRows, focusesReached: ['screen', 'widget', 'instrument', 'node'] } };
    } finally { await a.cleanup(); }
  },

  async 'budget.recordBuild switches the bar to measured; a later design change shows "rebuild needed" and blocks deployment'({ launchApp }) {
    const a = await launchApp();
    const { page } = a;
    const errors = watch(page);
    try {
      const created = await openProject(a, 'Budget Measured');
      await ok(a, 'screen.add', { name: 'Home' });
      const list = await ok(a, 'screen.list');
      const screenId = list.screens[0].id;
      await ok(a, 'screen.addWidget', { screenId, type: 'text', x: 4, y: 4, w: 120, h: 12, props: { text: 'Home', font: '6x8' } });
      const design = await ok(a, 'budget.designFingerprint');
      assert.match(design.fingerprint, /^fp1-[0-9a-f]{32}$/);

      const recorded = await ok(a, 'budget.recordBuild', buildInput(design.fingerprint));
      assert.equal(recorded.deployable, true, `a current build within limits is deployable (${JSON.stringify(recorded.blockers)})`);
      await waitSeg(page, 'appFlash', { source: 'measured', stale: 'false' }, 'app flash measured');
      let bar = await readBar(page);
      assert.equal(bar.appFlash.src, 'measured');
      assert.equal(bar.appFlash.value.trim(), `${formatBytes(201_000)} / 443 KiB`);
      assert.equal(bar.staticRam.src, 'measured');
      assert.equal(bar.staticRam.value.trim(), `${formatBytes(88_000)} / ${formatBytes((await ok(a, 'budget.report')).lines.find((l) => l.category === 'staticRam').limit)}`);
      let v = await verdict(page);
      assert.deepEqual([v.state, v.deployable], ['ok', 'true']);
      // heap, stack and CPU are not measured by a build: the verdict says so instead of claiming a full pass
      assert.equal(v.text, MEASURED_WITH_UNKNOWN_TEXT);
      assert.equal(v.unknown, UNKNOWN_WITHOUT_RUNTIME.join(' '));
      assert.match(v.title, /Not measured: heap high-water mark, stack high-water mark, CPU load\./, `verdict tooltip: ${v.title}`);
      assert.doesNotMatch(v.title, /No issues/);
      let gate = await ok(a, 'budget.verdict');
      assert.equal(gate.deployable, true);
      assert.equal(gate.reason, null);
      assert.deepEqual(gate.unknown, UNKNOWN_WITHOUT_RUNTIME, 'budget.verdict lists the unknown lines');
      assert.ok(gate.warnings.some((w) => /^Not measured: heap high-water mark, stack high-water mark, CPU load\./.test(w)), gate.warnings.join(' | '));
      // this fixture build does not state its package's app slot: the profile limit is used, and the verdict says which
      assert.ok(gate.warnings.some((w) => /^The measured build does not state its package's app slot: app flash is judged against the hardware profile's usable area, 453921 bytes/.test(w)), gate.warnings.join(' | '));
      // measured rows (linker map) and design estimates are separate sections of the breakdown
      await page.click(seg('appFlash'));
      await page.waitForSelector('[data-testid="budget-breakdown"] [data-budget-group-section="category"]');
      for (const g of ['category', 'object', 'symbol', 'design']) assert.equal(await page.locator(`[data-testid="budget-breakdown"] [data-budget-group-section="${g}"]`).count(), 1, `section ${g}`);
      assert.equal(await page.locator('[data-testid="budget-breakdown"] [data-budget-item="flash-sym:render_voice"]').count(), 1, 'largest measured symbol listed');
      assert.equal(await page.textContent('[data-testid="budget-breakdown"] [data-testid="budget-head-source"]'), 'measured');
      await a.shot('budget-measured');

      // the design changes after the build → stale
      await ok(a, 'screen.addWidget', { screenId, type: 'rect', x: 0, y: 40, w: 100, h: 40, props: { fill: '#204060' } });
      await waitSeg(page, 'appFlash', { stale: 'true' }, 'app flash stale');
      bar = await readBar(page);
      assert.equal(bar.appFlash.src, 'rebuild needed');
      assert.equal(bar.staticRam.src, 'rebuild needed');
      assert.equal(bar.appFlash.value.trim(), `${formatBytes(201_000)} / 443 KiB`, 'the stale value is still the measured one, labelled');
      v = await verdict(page);
      assert.deepEqual([v.state, v.deployable, v.text], ['rebuild', 'false', 'Rebuild needed']);
      gate = await ok(a, 'budget.verdict');
      assert.equal(gate.deployable, false);
      assert.equal(gate.state, 'rebuild');
      assert.match(gate.reason, /does not match the current design: rebuild/);
      assert.equal(gate.buildStale, true);
      assert.equal(await page.textContent('[data-testid="budget-breakdown"] [data-testid="budget-head-source"]'), 'rebuild needed');
      assert.ok(await page.locator('[data-testid="budget-breakdown"] [data-testid="budget-blocker"]', { hasText: 'rebuild' }).count() >= 1, 'the breakdown shows the blocker');
      await a.shot('budget-rebuild-needed');

      // Ctrl+Z (keyboard) restores the built design: the same fingerprint → measured again
      await page.locator('[data-testid="project-title"]').click(); // keyboard focus out of the breakdown rows
      await page.keyboard.press('Control+z');
      await waitSeg(page, 'appFlash', { source: 'measured', stale: 'false' }, 'measured again after undo');
      assert.equal((await ok(a, 'budget.designFingerprint')).fingerprint, design.fingerprint, 'undo restored the built design exactly');
      assert.equal((await ok(a, 'budget.verdict')).deployable, true);

      // measurements belong to the design, not the session: close and reopen the project
      await ok(a, 'project.close');
      await page.waitForFunction(() => /No project open/.test(document.querySelector('[data-testid="resource-bar"]')?.textContent ?? ''));
      const reopened = await a.tool('project.open', { path: created.path });
      assert.equal(reopened.ok, true, JSON.stringify(reopened).slice(0, 300));
      await waitSeg(page, 'appFlash', { source: 'measured', stale: 'false' }, 'measured after reopen');
      assert.equal((await ok(a, 'budget.verdict')).deployable, true, 'the build still matches the reopened design');

      // a build that STARTED before an edit is recorded as stale (the pipeline passes the revision it built)
      const startedAt = await ok(a, 'budget.designFingerprint');
      await ok(a, 'screen.addWidget', { screenId, type: 'text', x: 4, y: 100, w: 120, h: 12, props: { text: 'edited during the build', font: '6x8' } });
      const late = await ok(a, 'budget.recordBuild', buildInput(undefined, { designFingerprint: undefined, projectRevision: startedAt.revision }));
      assert.equal(late.buildStale, true, 'a build of an earlier revision is stale');
      assert.equal(late.deployable, false);
      await waitSeg(page, 'appFlash', { src: 'rebuild needed' }, 'late build shown as stale');
      // a build that names neither its design fingerprint nor its revision is never taken for the open design
      const anonInput = buildInput(undefined);
      assert.ok(!('projectRevision' in anonInput) && anonInput.designFingerprint === undefined);
      await ok(a, 'budget.recordBuild', anonInput);
      const anon = await ok(a, 'budget.verdict');
      assert.deepEqual([anon.deployable, anon.buildStale, anon.state], [false, true, 'rebuild'], `build without provenance: ${JSON.stringify(anon)}`);
      assert.match(anon.reason, /does not say which design it was built from/);
      assert.equal((await ok(a, 'budget.measurements')).build.designFingerprint, undefined, 'recorded unmatched');
      await waitSeg(page, 'appFlash', { src: 'rebuild needed' }, 'build without provenance shown as stale');
      // clearing the measurements returns the bar to estimates
      await ok(a, 'budget.clearMeasurements');
      await waitSeg(page, 'appFlash', { source: 'estimate' }, 'estimate after clear');
      await assertClean(a, errors);
      return { metrics: { fingerprint: design.fingerprint, measuredAppFlash: '201000 B', staleReason: gate.reason } };
    } finally { await a.cleanup(); }
  },

  async 'over budget (N3): red segment, verdict "Over budget", budget.verdict blocks with a reason, suggestions listed without changing the project (R14.5)'({ launchApp }) {
    const a = await launchApp();
    const { page } = a;
    const errors = watch(page);
    try {
      const created = await openProject(a, 'Budget Over');
      const danger = await tokenColor(page, '--fm-danger');
      // (a) estimate over: a long sample played by a sampler is embedded in the app image
      const sampleBytes = await addSample(a, created.path, 'ast_long', 'Long pad', 240_000); // 480 044 B of 16-bit mono
      const sampler = await ok(a, 'instrument.add', { catalogId: 'fm1box.sampler' });
      await waitSeg(page, 'appFlash', { status: 'over' }, 'app flash over (estimate)');
      let bar = await readBar(page);
      assert.equal(bar.appFlash.status, 'over');
      assert.equal(bar.appFlash.src, 'estimate', 'over on an estimate is still labelled an estimate');
      assert.equal(bar.appFlash.valueColor, danger, 'the over-budget figure is drawn in the danger colour');
      assert.equal(bar.appFlash.fillColor, danger, 'the fill is red');
      assert.equal(Number.parseFloat(bar.appFlash.fillWidth), 100, 'the fill is clamped to the track');
      assert.equal(bar.storage.value.trim().startsWith(formatBytes(sampleBytes)), true, `samples line shows the sample (${bar.storage.value})`);
      let v = await verdict(page);
      assert.deepEqual([v.state, v.deployable, v.text], ['over', 'false', 'Over budget']);
      assert.equal(v.color, danger, 'verdict is red');
      let gate = await ok(a, 'budget.verdict');
      assert.equal(gate.deployable, false);
      assert.equal(gate.state, 'over');
      assert.match(gate.reason, /^App flash is over budget: \d+ of 453921 bytes \(estimate\)\.$/);
      const before = await ok(a, 'budget.designFingerprint');
      const sug = await ok(a, 'budget.suggest');
      assert.ok(sug.suggestions.length > 0, 'suggestions offered');
      assert.ok(sug.suggestions.some((s) => s.category === 'appFlash' && /Long pad/.test(s.title)), `the sample is named as the largest flash user (${sug.suggestions.map((s) => s.title).join(' | ')})`);
      assert.match(sug.note, /Nothing has been changed/);
      const after = await ok(a, 'budget.designFingerprint');
      assert.deepEqual(after, before, 'asking for suggestions changed nothing (same revision and design)');

      // the breakdown lists them; clicking one selects the entity but edits nothing
      await page.click(seg('appFlash'));
      await page.waitForSelector('[data-testid="budget-breakdown"] [data-testid="budget-suggestions"]');
      const uiSuggestions = await page.locator('[data-testid="budget-breakdown"] [data-budget-suggestion]').allTextContents();
      assert.ok(uiSuggestions.length >= 1);
      assert.ok(await page.locator('[data-testid="budget-breakdown"] [data-testid="budget-blocker"]', { hasText: 'App flash is over budget' }).count() === 1, 'the blocker is shown');
      const s = page.locator('[data-testid="budget-breakdown"] .fm-budget-suggestion.is-clickable', { hasText: 'Long pad' }).first();
      await s.click();
      await waitFocus(page, 'asset');
      assert.deepEqual(await ok(a, 'budget.designFingerprint'), before, 'clicking a suggestion changed nothing');
      await a.shot('budget-over-estimate');

      // (b) measured over: a build larger than the usable app flash and more static RAM than exists
      const ram = (await ok(a, 'hardware.profile', { id: 'fm1' })).memory.ramBytes.value;
      await ok(a, 'project.undo'); // remove the sampler: the design estimate fits again
      const fp = (await ok(a, 'budget.designFingerprint')).fingerprint;
      await ok(a, 'budget.recordBuild', buildInput(fp, { appImageBytes: 453_921 + 1, staticRamBytes: ram + 64 }));
      const beforeMeasuredSuggest = await ok(a, 'budget.designFingerprint');
      await waitSeg(page, 'appFlash', { source: 'measured', status: 'over' }, 'measured over');
      bar = await readBar(page);
      assert.equal(bar.appFlash.valueColor, danger);
      assert.equal(bar.staticRam.status, 'over');
      gate = await ok(a, 'budget.verdict');
      assert.equal(gate.deployable, false, 'a measured over-budget build is never deployable');
      assert.equal(gate.state, 'over');
      assert.ok(gate.blockers.filter((b) => /over budget/.test(b)).length >= 2, `flash and RAM both block (${gate.blockers.join(' | ')})`);
      assert.match(gate.reason, /App flash is over budget: 453922 of 453921 bytes\./);
      v = await verdict(page);
      assert.deepEqual([v.state, v.text], ['over', 'Over budget']);
      const sug2 = await ok(a, 'budget.suggest');
      assert.ok(sug2.suggestions.some((x) => /Largest measured symbol: render_voice/.test(x.title)), 'the largest measured symbol is suggested');
      assert.deepEqual(await ok(a, 'budget.designFingerprint'), beforeMeasuredSuggest, 'budget.suggest on a measured overrun changed nothing (same revision and design)');
      await a.shot('budget-over-measured');
      // sampler removal left the sample asset in the project, unplayed: it is not counted, and the note says so
      const storage = await ok(a, 'budget.breakdown', { category: 'storage' });
      assert.equal(storage.items.length, 0);
      assert.ok(storage.notes.some((n) => /Not part of the firmware: 1 sample asset \("Long pad"\)/.test(n)), storage.notes.join(' | '));
      await assertClean(a, errors);
      return { metrics: { estimateOverReason: (await ok(a, 'budget.verdict')).reason, sampleBytes, suggestionsEstimate: sug.suggestions.map((x) => x.title), suggestionsMeasured: sug2.suggestions.map((x) => x.title), sampler: sampler.name } };
    } finally { await a.cleanup(); }
  },

  async 'budget.recordRuntime from the emulator: CPU measured with the emulation caveat; stale after a design change'({ launchApp }) {
    const a = await launchApp();
    const { page } = a;
    const errors = watch(page);
    try {
      await openProject(a, 'Budget Runtime');
      await ok(a, 'instrument.add', { catalogId: 'fm1box.fmKeys' });
      await page.waitForFunction(() => /ops\/frame/.test(document.querySelector('[data-testid="resource-bar"] [data-budget-category="dspCpu"]')?.textContent ?? ''));
      let bar = await readBar(page);
      assert.equal(bar.dspCpu.source, 'unknown', 'before a run the CPU load is unknown');
      assert.match(bar.dspCpu.value, /^unknown · \d+ ops\/frame$/, 'only the operation count is known');
      // a run that does not name the design it ran is recorded unmatched ("re-run needed"), never current
      const anon = await ok(a, 'budget.recordRuntime', { source: 'emulator', cpuIdleFraction: 0.62, note: 'e2e fixture: no design fingerprint' });
      assert.equal(anon.runtimeStale, true, 'a runtime measurement without provenance is stale');
      await waitSeg(page, 'dspCpu', { src: 're-run needed' }, 'runtime without provenance shown as stale');
      const runFp = (await ok(a, 'budget.designFingerprint')).fingerprint;
      const r = await ok(a, 'budget.recordRuntime', { source: 'emulator', designFingerprint: runFp, cpuIdleFraction: 0.62, stackHighWaterBytes: 2400, heapHighWaterBytes: 0, audioUnderruns: 0, note: 'e2e fixture: emulator run of the test sequence' });
      assert.equal(r.measuredRuntimeAt != null, true);
      await waitSeg(page, 'dspCpu', { source: 'measured', stale: 'false' }, 'CPU measured on the current design');
      bar = await readBar(page);
      assert.equal(bar.dspCpu.src, 'measured · emulator', 'the caveat is part of the label');
      assert.equal(bar.dspCpu.value.trim(), '38% · 62% headroom');
      assert.equal(bar.dspCpu.track, 'known');
      assert.equal(Number.parseFloat(bar.dspCpu.fillWidth), 38, 'fill = measured busy fraction');
      assert.match(bar.dspCpu.title, /emulated timing is not proof of hardware timing/);
      assert.equal(bar.stack.src, 'measured · emulator');
      assert.match(bar.stack.value, /^2\.3 KiB \/ /);
      assert.equal(bar.dynamicRam.src, 'measured · emulator', 'a measured zero heap is a measurement, not an unknown');
      assert.match(bar.dynamicRam.value, /^0 B/);
      const report = await ok(a, 'budget.report');
      const cpu = lineOf(report, 'dspCpu');
      assert.deepEqual([cpu.source, cpu.caveat, cpu.percent], ['measured', 'emulator', 38]);
      assert.equal(report.deployable, false, 'an emulator run never unlocks deployment without a measured build');
      // breakdown: runtime row first, design estimates below it
      await page.click(seg('dspCpu'));
      await page.waitForSelector('[data-testid="budget-breakdown"][data-budget-category="dspCpu"] [data-budget-group-section="runtime"]');
      assert.equal(await page.textContent('[data-testid="budget-breakdown"] [data-testid="budget-head-source"]'), 'measured · emulator');
      assert.equal((await page.textContent('[data-testid="budget-breakdown"] [data-budget-item="cpu-busy"] .num')).trim(), '38%');
      await a.shot('budget-runtime-emulator');
      // the design changes → the run must be repeated
      await ok(a, 'instrument.add', { catalogId: 'fm1box.fmBell' });
      await waitSeg(page, 'dspCpu', { stale: 'true' }, 'CPU stale');
      bar = await readBar(page);
      assert.equal(bar.dspCpu.src, 're-run needed');
      assert.ok((await ok(a, 'budget.verdict')).warnings.some((w) => /re-run the runtime test/.test(w)));
      await assertClean(a, errors);
      return { metrics: { cpuBar: '38% · 62% headroom', cpuLabel: 'measured · emulator', staleLabel: bar.dspCpu.src } };
    } finally { await a.cleanup(); }
  },

  async 'DSP rows are consistent with dsp.estimate (same compileGraph); shared kernels, fonts and images are counted once; samples (R14.4)'({ launchApp }) {
    const a = await launchApp();
    const { page } = a;
    const errors = watch(page);
    try {
      const created = await openProject(a, 'Budget Shared');
      // --- DSP: two FM instruments share kernel types
      const bell = await ok(a, 'instrument.add', { catalogId: 'fm1box.fmBell' });
      const keys = await ok(a, 'instrument.add', { catalogId: 'fm1box.fmKeys' });
      const metrics = {};
      for (const inst of [bell, keys]) {
        const est = await ok(a, 'dsp.estimate', { graphId: inst.graphId });
        const st = (await ok(a, 'budget.breakdown', { category: 'staticRam' })).items.find((i) => i.id === `graph-state:${inst.graphId}`);
        const au = (await ok(a, 'budget.breakdown', { category: 'audioBuffers' })).items.find((i) => i.id === `graph-buffers:${inst.graphId}`);
        const cpu = (await ok(a, 'budget.breakdown', { category: 'dspCpu' })).items.find((i) => i.id === `graph-cpu:${inst.graphId}`);
        assert.ok(st && au && cpu, `${inst.name}: rows in static RAM, audio buffers and CPU`);
        // consistency, not independent verification: budget.breakdown and dsp.estimate both come from compileGraph
        assert.equal(st.value + au.value, est.ram.bytes, `${inst.name}: voice state + audio buffers are consistent with dsp.estimate RAM (${est.ram.bytes} B)`);
        assert.equal(round1(cpu.value), round1(est.cpu.opsPerSample), `${inst.name}: CPU row is consistent with dsp.estimate ops/frame`);
        assert.equal(st.entity.id, inst.instrumentId, 'the row selects the instrument');
        metrics[inst.name] = { ramBytes: est.ram.bytes, opsPerFrame: est.cpu.opsPerSample, staticRam: st.value, audio: au.value };
      }
      let flash = await ok(a, 'budget.breakdown', { category: 'appFlash', limit: 100 });
      const shared = flash.items.find((i) => i.id === 'dsp-shared-kernels');
      assert.ok(shared, 'kernel types used by both instruments are pooled');
      const sharedKids = (await ok(a, 'budget.breakdown', { category: 'appFlash', parent: 'dsp-shared-kernels', limit: 100 })).items;
      const sharedTypes = sharedKids.map((k) => k.id.replace(/^kernel:/, ''));
      for (const inst of [bell, keys]) {
        const own = (await ok(a, 'budget.breakdown', { category: 'appFlash', parent: `graph:${inst.graphId}`, limit: 100 })).items.map((k) => k.label.replace(/ kernel$/, ''));
        for (const t of sharedTypes) assert.ok(!own.includes(t), `${inst.name}: shared kernel ${t} is not also counted in its own code`);
      }
      const sumTop = (items) => items.reduce((s, i) => s + (i.value ?? 0), 0);
      assert.equal(round1(sumTop(flash.items)), flash.used, 'app flash rows add up to the figure (double counting is checked by the per-row uniqueness checks above)');
      // polyphony scales voice state; the bar follows
      const st8 = (await ok(a, 'budget.breakdown', { category: 'staticRam' })).items.find((i) => i.id === `graph-state:${keys.graphId}`).value;
      await ok(a, 'dsp.setPolyphony', { graphId: keys.graphId, polyphony: 16 });
      const st16 = (await ok(a, 'budget.breakdown', { category: 'staticRam' })).items.find((i) => i.id === `graph-state:${keys.graphId}`).value;
      assert.ok(st16 > st8, `16 voices need more state than 8 (${st8} → ${st16} B)`);
      metrics.polyphonyState = { voices8: st8, voices16: st16 };

      // --- fonts and images used by two screens are stored once
      writePng(join(created.path, 'import', 'logo.png'), 64, 32);
      const img = await ok(a, 'screen.importImage', { path: join(created.path, 'import', 'logo.png'), name: 'Logo', transparency: 'none' });
      const mk = (id, name) => ({ id, name, kind: 'screen', background: '#000000', widgets: [
        widget(`${id}_t`, 'text', 4, 4, 200, 16, { text: `${name} title`, font: '8x16', color: '#ffffff' }),
        widget(`${id}_logo`, 'image', 4, 40, 64, 32, { assetId: img.assetId }),
      ] });
      await ok(a, 'project.apply', { command: { label: 'Two screens sharing a font and an image', ops: [
        { op: 'set', path: ['screens', 'sa'], value: mk('sa', 'Alpha') }, { op: 'insert', path: ['screenOrder'], index: 0, value: 'sa' },
        { op: 'set', path: ['screens', 'sb'], value: mk('sb', 'Beta') }, { op: 'insert', path: ['screenOrder'], index: 1, value: 'sb' },
      ] } });
      flash = await ok(a, 'budget.breakdown', { category: 'appFlash', limit: 100 });
      const fontRows = flash.items.filter((i) => i.id === 'font:8x16');
      assert.equal(fontRows.length, 1, 'one row for the shared font');
      assert.match(fontRows[0].detail, /used by 2 screens: "Alpha", "Beta"/);
      const imgRows = flash.items.filter((i) => i.id === `image:asset:${img.assetId}`);
      assert.equal(imgRows.length, 1, 'one row for the image on two screens');
      assert.equal(imgRows[0].value, img.romBytes + 12, `image row = converted pixel data from screen.importImage (${img.romBytes} B) + 12-byte image descriptor`);
      assert.equal(img.romBytes, 64 * 32 * 2, 'RGB565 pixel data');
      assert.match(imgRows[0].detail, /2 places/);
      assert.equal(imgRows[0].entity.id, img.assetId);
      assert.equal(round1(sumTop(flash.items)), flash.used, 'app flash rows add up to the figure with shared data (uniqueness: the one-row checks above)');
      // the screen rows do not contain the pooled image or font bytes
      const screenA = flash.items.find((i) => i.id === 'screen:sa');
      assert.ok(screenA.value < img.romBytes, `screen row (${screenA.value} B) excludes the ${img.romBytes} B image`);
      metrics.sharedImage = { romBytes: img.romBytes, rows: imgRows.length };
      metrics.sharedFont = { bytes: fontRows[0].value, rows: fontRows.length };

      // --- samples: the played one is embedded; an unplayed one is not; an unknown size stays unknown
      const played = await addSample(a, created.path, 'ast_kick', 'Kick', 11_025);
      await addSample(a, created.path, 'ast_unsized', 'Unsized', null);
      await addSample(a, created.path, 'ast_idle', 'Idle', 4_000);
      const sampler = await ok(a, 'instrument.add', { catalogId: 'fm1box.sampler' });
      const sampler2 = await ok(a, 'instrument.add', { catalogId: 'fm1box.sampler', name: 'Sampler 2' });
      const sp = (await ok(a, 'dsp.getGraph', { graphId: sampler2.graphId })).nodes.find((n) => n.type === 'sample.player');
      await ok(a, 'dsp.setParam', { graphId: sampler2.graphId, nodeId: sp.id, param: 'slot', value: 1 });
      const storage = await ok(a, 'budget.breakdown', { category: 'storage' });
      const kick = storage.items.find((i) => i.id === 'sample:ast_kick');
      const unsized = storage.items.find((i) => i.id === 'sample:ast_unsized');
      assert.ok(kick && unsized, `played samples listed (${storage.items.map((i) => i.id).join(', ')})`);
      assert.equal(kick.value, played, 'sample row = file size');
      assert.equal(unsized.value, null, 'unknown size stays null');
      assert.equal(unsized.source, 'unknown');
      assert.equal(storage.used, played, 'the samples figure is the known part');
      assert.ok(storage.notes.some((n) => /1 contribution of unknown size is not included/.test(n)), storage.notes.join(' | '));
      assert.ok(storage.notes.some((n) => /Not part of the firmware: 1 sample asset \("Idle"\)/.test(n)), storage.notes.join(' | '));
      flash = await ok(a, 'budget.breakdown', { category: 'appFlash', limit: 100 });
      assert.equal(flash.items.filter((i) => i.id === 'flash-sample:ast_kick').length, 1, 'the played sample is part of app flash once');
      // the bar marks a figure that leaves out unknown parts instead of silently treating them as zero
      await waitSeg(page, 'storage', { partial: 'true' }, 'storage marked partial');
      const bar = await readBar(page);
      assert.match(bar.storage.value, /\+ unknown/, `samples segment says part is unknown ("${bar.storage.value}")`);
      assert.match(bar.appFlash.value, /\+ unknown/, `app flash segment says part is unknown ("${bar.appFlash.value}")`);
      // the UI breakdown shows the unknown row as "unknown", not 0
      await page.click(seg('storage'));
      const unknownRow = page.locator('[data-testid="budget-breakdown"] [data-budget-item="sample:ast_unsized"]');
      await unknownRow.waitFor();
      assert.equal((await unknownRow.locator('.num').first().textContent()).trim(), 'unknown');
      assert.equal(await unknownRow.getAttribute('data-budget-bytes'), 'unknown');
      await unknownRow.click();
      await waitFocus(page, 'asset');
      await a.shot('budget-samples-shared');
      metrics.samples = { playedBytes: played, sampler: sampler.name, unknownRow: 'unknown' };
      await assertClean(a, errors);
      return { metrics };
    } finally { await a.cleanup(); }
  },

  async 'measured timing overrun blocks deployment: 100% busy and audio underruns on the current design (R14.1, R14.5, N3)'({ launchApp }) {
    const a = await launchApp();
    const { page } = a;
    const errors = watch(page);
    try {
      await openProject(a, 'Budget Timing');
      await ok(a, 'instrument.add', { catalogId: 'fm1box.fmKeys' });
      const danger = await tokenColor(page, '--fm-danger');
      const fp = (await ok(a, 'budget.designFingerprint')).fingerprint;
      await ok(a, 'budget.recordBuild', buildInput(fp));
      await waitVerdict(page, 'ok', 'current fixture build within limits');

      // a device run of THIS design with no CPU headroom and 500 underruns (fixture figures: no producer exists yet)
      const r = await ok(a, 'budget.recordRuntime', { source: 'device', designFingerprint: fp, cpuIdleFraction: 0, audioUnderruns: 500, note: 'e2e fixture: device run with no headroom' });
      assert.equal(r.deployable, false, `100% busy + 500 underruns is not deployable (${JSON.stringify(r.blockers)})`);
      await waitSeg(page, 'dspCpu', { source: 'measured', status: 'over' }, 'CPU over budget');
      const bar = await readBar(page);
      assert.equal(bar.dspCpu.value.trim(), '100% · 0% headroom');
      assert.equal(bar.dspCpu.src, 'measured', 'a device measurement carries no caveat');
      assert.equal(bar.dspCpu.valueColor, danger, 'the CPU figure is red');
      assert.equal(bar.dspCpu.fillColor, danger, 'the CPU fill is red');
      await waitVerdict(page, 'over', 'timing overrun');
      const v = await verdict(page);
      assert.deepEqual([v.text, v.deployable], ['Over budget', 'false']);
      assert.match(v.title, /Blocks: CPU is over budget: 100% busy measured on the device/);
      const gate = await ok(a, 'budget.verdict');
      assert.deepEqual([gate.deployable, gate.state], [false, 'over']);
      assert.equal(gate.reason, 'CPU is over budget: 100% busy measured on the device, no headroom left for the audio deadline.');
      assert.ok(gate.blockers.includes('500 audio underruns recorded on the device running this design: the audio deadline was missed.'), gate.blockers.join(' | '));
      // pointer: the verdict opens the CPU breakdown, which lists both blockers
      await page.click(`${BAR} .fm-budget-verdict`);
      await page.waitForSelector('[data-testid="budget-breakdown"][data-budget-category="dspCpu"]');
      const shown = await page.locator('[data-testid="budget-breakdown"][data-budget-category="dspCpu"] [data-testid="budget-blocker"]').allTextContents();
      assert.ok(shown.some((t) => /CPU is over budget: 100% busy/.test(t)) && shown.some((t) => /500 audio underruns/.test(t)), `blockers in the breakdown: ${shown.join(' | ')}`);
      await a.shot('budget-timing-overrun');

      // emulator: headroom left but one underrun: still blocked, and the reason says emulator underruns block
      await ok(a, 'budget.recordRuntime', { source: 'emulator', designFingerprint: fp, cpuIdleFraction: 0.5, audioUnderruns: 1, note: 'e2e fixture: emulator run with one underrun' });
      await waitSeg(page, 'dspCpu', { src: 'measured · emulator', status: 'ok' }, 'CPU within limit on the emulator');
      const emu = await ok(a, 'budget.verdict');
      assert.deepEqual([emu.deployable, emu.state], [false, 'over']);
      assert.match(emu.reason, /^1 audio underrun recorded on the emulator running this design: the audio deadline was missed\. Emulator underruns block deployment too/);
      await waitVerdict(page, 'over', 'emulator underrun');
      // a clean device run of the same design replaces it and everything is measured: deployable, plain text
      await ok(a, 'budget.recordRuntime', { source: 'device', designFingerprint: fp, cpuIdleFraction: 0.4, audioUnderruns: 0, stackHighWaterBytes: 3000, heapHighWaterBytes: 0, note: 'e2e fixture: clean device run' });
      await waitVerdict(page, 'ok', 'clean device run');
      const clean = await ok(a, 'budget.verdict');
      assert.equal(clean.deployable, true, clean.blockers.join(' | '));
      assert.deepEqual(clean.unknown, [], 'nothing left unknown');
      assert.equal((await verdict(page)).text, 'Within budget (measured)');
      // the same underruns on an OLDER design only warn (the run must be repeated)
      await ok(a, 'budget.recordRuntime', { source: 'device', designFingerprint: 'fp1-00000000000000000000000000000000', cpuIdleFraction: 0.4, audioUnderruns: 7 });
      await waitSeg(page, 'dspCpu', { src: 're-run needed' }, 'runtime of another design');
      const old = await ok(a, 'budget.verdict');
      assert.equal(old.deployable, true, 'underruns of another design do not block');
      assert.ok(old.warnings.some((w) => /^7 audio underruns recorded in the last runtime test, on an older design or package\.$/.test(w)), old.warnings.join(' | '));
      await assertClean(a, errors);
      return { metrics: { overrunReason: gate.reason, blockers: gate.blockers, emulatorReason: emu.reason, cleanVerdict: 'Within budget (measured)' } };
    } finally { await a.cleanup(); }
  },

  async 'real build: build.run → linker map → budget.recordBuild → bar, checked against build.map (R14.2, R14.4)'({ launchApp, systemDir }) {
    const tcDir = process.env.FM1BOX_TOOLCHAINS_DIR || join(systemDir, '.cache', 'toolchains');
    if (!existsSync(tcDir)) return { status: 'BLOCKED', reason: `no toolchain directory at ${tcDir} (set FM1BOX_TOOLCHAINS_DIR or run toolchain.provision): the real build path cannot run` };
    const a = await launchApp({ env: { FM1BOX_TOOLCHAINS_DIR: tcDir } });
    const { page } = a;
    const errors = watch(page);
    try {
      await openProject(a, 'Budget Real Build');
      const tc = await ok(a, 'toolchain.status');
      // a build needs one found toolchain per role (optional alternatives such as the open LLVM may be missing)
      const roles = ['target-compiler', 'host-compiler', 'pack-resources'];
      const lacking = roles.filter((role) => !tc.toolchains.some((t) => t.role === role && t.state === 'found'));
      if (lacking.length) {
        await assertClean(a, errors);
        return { status: 'BLOCKED', reason: `toolchain.status: no found toolchain for ${lacking.join(', ')} (${tc.toolchains.map((t) => `${t.id} ${t.state}`).join(', ')}; FM1BOX_TOOLCHAINS_DIR=${tcDir})` };
      }
      const usedToolchains = tc.toolchains.filter((t) => t.state === 'found').map((t) => t.id);
      await ok(a, 'screen.add', { name: 'Home' });
      const screenId = (await ok(a, 'screen.list')).screens[0].id;
      await ok(a, 'screen.addWidget', { screenId, type: 'text', x: 4, y: 4, w: 160, h: 12, props: { text: 'Real build', font: '6x8' } });
      const design = await ok(a, 'budget.designFingerprint');
      const t0 = Date.now();
      const run = await ok(a, 'build.run', {});
      const buildMs = Date.now() - t0;
      assert.equal(run.ok, true, `build.run failed: ${JSON.stringify(run.firstErrors ?? run.failedStep).slice(0, 600)}`);
      assert.equal(run.budget?.recorded, true, `build.run recorded the measurement (${JSON.stringify(run.budget)})`);

      // the recorded measurement is the real one: tied to the design at build start, the package's app image and hash
      const m = (await ok(a, 'budget.measurements')).build;
      assert.equal(m.designFingerprint, design.fingerprint, 'measured build is tied to the design it was built from');
      assert.equal(m.appImageBytes, run.package.appBytes, 'app image bytes = the package app image');
      assert.equal(m.packageSha256, run.package.sha256);
      // independent read of the linker map (build.map parses it again): totals, categories and symbols agree
      const cats = await ok(a, 'build.map', { by: 'category' });
      assert.equal(m.staticRamBytes, cats.totals.ram, 'static RAM = linker map RAM total');
      const flashCats = Object.fromEntries(cats.categories.filter((c) => c.category !== 'fill' && c.flash > 0).map((c) => [c.label, c.flash]));
      assert.deepEqual(m.flashByCategory, flashCats, 'flash by category = build.map categories');
      const flashSyms = m.topSymbols.filter((s) => s.region === 'flash').slice(0, 5);
      assert.ok(flashSyms.length >= 1, 'the map attributes flash to symbols');
      for (const s of flashSyms) {
        const hit = (await ok(a, 'build.map', { by: 'symbol', region: 'flash', filter: s.name, limit: 200 })).symbols.find((x) => x.name === s.name);
        assert.ok(hit, `symbol ${s.name} is in the linker map`);
        assert.equal(hit.bytes, s.bytes, `${s.name}: size from the map`);
      }
      const ramSym = m.topSymbols.find((s) => s.region === 'ram');

      // the bar shows the recorded measurement
      await waitSeg(page, 'appFlash', { source: 'measured', stale: 'false' }, 'app flash measured by the real build');
      await waitSeg(page, 'staticRam', { source: 'measured', stale: 'false' }, 'static RAM measured by the real build');
      const report = await ok(a, 'budget.report');
      const flashLine = lineOf(report, 'appFlash');
      assert.equal(flashLine.used, run.package.appBytes);
      let bar = await readBar(page);
      assert.equal(bar.appFlash.value.trim(), `${formatBytes(run.package.appBytes)} / ${formatBytes(flashLine.limit)}`, 'bar = recorded app image / limit');
      assert.equal(bar.staticRam.value.trim(), `${formatBytes(m.staticRamBytes)} / ${formatBytes(lineOf(report, 'staticRam').limit)}`, 'bar = recorded static RAM');
      // breakdown (pointer): measured sections from the real map, the largest flash symbol with its real size
      await page.click(seg('appFlash'));
      await page.waitForSelector('[data-testid="budget-breakdown"][data-budget-category="appFlash"] [data-budget-group-section="symbol"]');
      for (const g of ['category', 'object', 'symbol', 'design']) assert.ok(await page.locator(`[data-testid="budget-breakdown"][data-budget-category="appFlash"] [data-budget-group-section="${g}"]`).count() >= 1, `section ${g}`);
      const symRow = page.locator(`[data-testid="budget-breakdown"][data-budget-category="appFlash"] [data-budget-item="flash-sym:${flashSyms[0].name}"]`).first();
      assert.equal(await symRow.getAttribute('data-budget-bytes'), String(flashSyms[0].bytes), `row ${flashSyms[0].name}`);
      await a.shot('budget-real-build');

      // verdict: deployable, and it names what a build cannot measure
      await waitVerdict(page, 'ok', 'real build within limits');
      const gate = await ok(a, 'budget.verdict');
      assert.equal(gate.deployable, true, gate.blockers.join(' | '));
      assert.deepEqual(gate.unknown, UNKNOWN_WITHOUT_RUNTIME);
      assert.equal((await verdict(page)).text, MEASURED_WITH_UNKNOWN_TEXT);

      // which layout is app flash judged against? (finding: the package slot and the profile limit differ)
      const slot = run.package.appSlotBytes;
      let blocked = null;
      if (m.appSlotBytes == null) {
        // budget side: the verdict says the slot is not stated and which limit is used
        assert.equal(flashLine.limit, 453_921, 'without a stated slot the profile limit is used');
        assert.ok(gate.warnings.some((w) => /^The measured build does not state its package's app slot/.test(w)), gate.warnings.join(' | '));
        blocked = `CR-SDK-1 (packages/sdk, not budget-owned): build.run packs into a ${slot}-byte app slot (its layout id is not reported either), but recordBudget/buildMeasurement do not pass appSlotBytes and layout to budget.recordBuild, so app flash is judged against the profile's 453921 B. The budget accepts and uses both fields (unit-tested); everything else in this test passed.`;
      } else {
        assert.equal(m.appSlotBytes, slot, 'recorded slot = the package slot');
        assert.equal(flashLine.limit, slot, 'app flash is judged against the package slot');
        assert.equal(flashLine.limitConfidence, 'measured');
      }

      // an edit after the build: rebuild needed, deployment blocked
      await ok(a, 'screen.addWidget', { screenId, type: 'rect', x: 0, y: 40, w: 50, h: 20, props: { fill: '#204060' } });
      await waitSeg(page, 'appFlash', { src: 'rebuild needed' }, 'real build stale after an edit');
      assert.equal((await ok(a, 'budget.verdict')).state, 'rebuild');
      bar = await readBar(page);
      await assertClean(a, errors);
      const metrics = {
        toolchains: usedToolchains, buildMs, appImageBytes: run.package.appBytes, appSlotBytes: slot, budgetFlashLimit: flashLine.limit, staticRamBytes: m.staticRamBytes, stackBytes: m.stackBytes ?? null,
        flashByCategory: m.flashByCategory, largestFlashSymbol: flashSyms[0], largestRamSymbol: ramSym ?? null, barAfterBuild: `${formatBytes(run.package.appBytes)} / ${formatBytes(flashLine.limit)}`, barAfterEdit: bar.appFlash.src,
      };
      return blocked ? { status: 'BLOCKED', reason: blocked, metrics } : { metrics };
    } finally { await a.cleanup(); }
  },

  async 'runtime measurements from a real emulator / device run reach the bar (R14.2, R14.4 runtime high-water marks)'({ launchApp, systemDir }) {
    // Who calls budget.recordRuntime outside the budget package? (source scan; tests excluded)
    const producers = [];
    let scanned = 0;
    const walk = (dir) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const p = join(dir, e.name);
        if (e.isDirectory()) { if (e.name !== 'node_modules' && !e.name.startsWith('out')) walk(p); continue; }
        if (!/\.(ts|tsx|mjs|js)$/.test(e.name) || /\.test\./.test(e.name)) continue;
        scanned++;
        if (readFileSync(p, 'utf8').includes('budget.recordRuntime')) producers.push(p.slice(systemDir.length + 1));
      }
    };
    for (const pkg of readdirSync(join(systemDir, 'packages'))) if (pkg !== 'budget' && existsSync(join(systemDir, 'packages', pkg, 'src'))) walk(join(systemDir, 'packages', pkg, 'src'));
    walk(join(systemDir, 'apps', 'desktop', 'src'));
    const a = await launchApp();
    try {
      await a.page.waitForFunction(() => !!window.fm1box.listTools);
      const tools = await a.page.evaluate(() => window.fm1box.listTools());
      const families = [...new Set(tools.map((t) => t.family))].sort();
      assert.ok(tools.some((t) => t.name === 'budget.recordRuntime'), 'the consumer exists');
      if (producers.length === 0) {
        return {
          status: 'BLOCKED',
          reason: `no runtime producer: no code outside packages/budget calls budget.recordRuntime (${scanned} source files scanned); twin family ${families.includes('twin') ? 'registered' : 'not registered'}. CR-TWIN-1 / CR-BRIDGE-1: after an emulator or device test run, call budget.recordRuntime with the designFingerprint taken at run start, packageSha256, cpuIdleFraction, audioUnderruns and stack/heap high-water marks.`,
          metrics: { scanned, families },
        };
      }
      throw new Error(`a runtime producer exists (${producers.join(', ')}): replace this marker with a real emulator / device run that checks the bar and the verdict`);
    } finally { await a.cleanup(); }
  },
};

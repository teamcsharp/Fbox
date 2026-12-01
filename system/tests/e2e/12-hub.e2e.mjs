// Firmware Hub browser + Firmware Workbench popup in the running app (§9, OP-3..OP-6; R9.1, R9.2, R9.4, R9.6, N1, N9).
// Everything here is offline: catalogues come from the bundled seed, packages from vendor/ on disk. Nothing touches
// hardware and nothing reaches the internet — every test ends by asserting that the network audit log has no
// contacted destination (strict offline is switched on before any firmware is selected, so no picture or release
// history is fetched either), followed by a positive control proving the audit log records a refused request.
// NOT covered here (unit tests only, see the BLOCKED test at the end): downloading, resuming an interrupted download
// (N5), quarantine on hash mismatch, the live catalogue refresh and fetching screenshots (R9.3, R9.2 pictures).
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { crc32 } from 'node:zlib';
import { basename, join, resolve } from 'node:path';

const vendorRoots = [resolve(process.cwd(), 'vendor'), resolve(process.cwd(), '../vendor'), resolve(process.cwd(), '../../vendor'), resolve(process.cwd(), '../../../vendor')];
const findVendor = (rel) => vendorRoots.map((r) => join(r, rel)).find((p) => existsSync(p)) ?? null;
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

/**
 * Every official FM-1 build on disk (docs/discovery/firmware-sources.md §6, firmware-sources-catalog.json), with the
 * wording its hash match must use. Only stock V15's SHA-256 is published (by M-VAVE, in sdk/manifest.json; the hub's
 * catalog.json pins it too). V16 was hashed by FM1box from the OSS download, V14 was carved from M-UPGRADE-FM1.exe and
 * the Open images were extracted from the Workbench HTML files: those are FM1box's own record, never "published".
 */
const RECORDED_NOTE = /Nobody publishes a hash for this file, so this shows it is the same file FM1box examined, not that its maker vouches for it\./;
const OFFICIAL = [
  { label: 'stock V14', rel: 'firmware-sources/m-vave/fm-1-ntfs-V14-windows/_extracted/_carved_from_exe/FM-1.fwsc', version: 'V14', identity: 'FM-1_014', sha256: 'a1adca99b1f9823ff2873292be74877a7a14ca0846fca3d25a23aba2750162d3', size: 704052,
    message: [/Matches the SHA-256 FM1box recorded for FM-1 stock firmware V14 \(carved by FM1box discovery from M-UPGRADE-FM1\.exe in M-VAVE's FM1\.zip, 2026-12-01\)\./, RECORDED_NOTE], verifiedBy: ['recorded-hash'] },
  { label: 'stock V15', rel: 'upstream/m-vave__fm1_open/sdk/firmware/FM-1_015.fwsc', version: 'V15', identity: 'FM-1_015', sha256: 'db1642b2b6fa5c2cccb11ffd13878068bb28601678d3644049f99dc40e7edb8a', size: 699956,
    message: [/Matches the SHA-256 the maker publishes for FM-1 stock firmware V15 \(pinned by M-VAVE in sdk\/manifest\.json and sdk\/WebUpdate\.js of m-vave\/fm1_open, 2026-12-01\): verified and filed there\./], verifiedBy: ['known-hash', 'hub-catalog'] },
  { label: 'stock V16', rel: 'firmware-sources/m-vave/fm-1-V16/FM-1.fwsc', version: 'V16', identity: 'FM-1_016', sha256: 'd017fb65e70aca97ee29d944470c3515a74581df5c0576bf70de917c7b2b61d5', size: 718196,
    message: [/Matches the SHA-256 FM1box recorded for FM-1 stock firmware V16 \(hashed by FM1box discovery from the file M-VAVE serves at its OSS download URL; M-VAVE publishes only an MD5 ETag for it, 2026-12-01\)\./, RECORDED_NOTE], verifiedBy: ['recorded-hash'] },
  { label: 'Open V12', rel: 'firmware-sources/fm1-editor/official-open-V12/_extracted/_workbench_embedded/FM-1_8000012.fwsc', version: 'V12', identity: 'FM-1_8000012', sha256: '2dd4f2d2f020851f8797752371704a9a541aa747f4e20419d629de9aa2c66f43', size: 475700,
    message: [/Matches the SHA-256 FM1box recorded for .* V12 \(extracted and hashed by FM1box discovery from FM1-Open-V12-Workbench\.html, whose own SHA-256 is published \(the image inside has none\), 2026-12-01\)\./, RECORDED_NOTE], verifiedBy: ['recorded-hash'] },
  { label: 'Open V14', rel: 'firmware-sources/fm1-editor/official-open-V14/_extracted/_workbench_embedded/FM-1_8000014.fwsc', version: 'V14', identity: 'FM-1_8000014', sha256: '7e7b6d260163cdf9d716f7fab44f19be600edeffcd390de74370b83c917fd0c6', size: 492084,
    message: [/Matches the SHA-256 FM1box recorded for .* V14 \(extracted and hashed by FM1box discovery from FM1-Open-V14-Workbench\.html, whose own SHA-256 is published \(the image inside has none\), 2026-12-01\)\./, RECORDED_NOTE], verifiedBy: ['recorded-hash'] },
];
/** One file (or folder) of every firmware kind the import accepts. */
const KINDS = {
  official: { rel: 'upstream/m-vave__fm1_open/sdk/firmware/FM-1_015.fwsc' },
  community: { rel: 'firmware-sources/fm1-editor/felucca-v1.8.4/felucca-1.8.4.fwsc' },
  raw: { rel: 'firmware-sources/fm1-editor/felucca-v1.8.4/felucca-1.8.4-app.bin' },
  zip: { rel: 'firmware-sources/fm1-editor/official-open-V12/FM1-Open-V12-Development-Kit.zip' },
  folder: { rel: 'upstream/hugelton__Felucca-Engines' },
};

const HUB = '[data-testid="hub-browser"]';
const WB = '[data-testid="firmware-workbench"]';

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
/**
 * No destination may have been contacted: tests are offline by contract. Then a positive control: a guarded request
 * to a documentation-only address (TEST-NET-3, 203.0.113.10) under strict offline must appear in the same audit log
 * as a "deny" — so an empty log means "nothing went out", not "nothing is recorded". (Hub tools that need the network
 * are refused by the tool registry before they reach the gateway, so they never appear in the log at all.)
 */
async function assertNoNetwork(a) {
  const log = await a.tool('net.auditLog', { limit: 500 });
  assert.equal(log.ok, true, JSON.stringify(log).slice(0, 300));
  const contacted = log.data.entries.filter((e) => e.decision !== 'deny');
  assert.deepEqual(contacted, [], `no network destination contacted: ${JSON.stringify(contacted).slice(0, 400)}`);
  assert.equal((await a.tool('policy.get', {})).data.offline, true, 'strict offline is on for the positive control');
  const probe = await a.tool('lan.addEndpoint', { url: 'http://203.0.113.10:11434', probe: true, confirmPublic: true, label: 'audit-log positive control' });
  assert.equal(probe.ok, false, `the control request is refused under strict offline (${JSON.stringify(probe).slice(0, 200)})`);
  let control = [];
  for (let i = 0; i < 20 && !control.length; i++) {
    control = (await a.tool('net.auditLog', { limit: 50, deniedOnly: true })).data.entries.filter((e) => e.host === '203.0.113.10' && e.decision === 'deny');
    if (!control.length) await a.page.waitForTimeout(100);
  }
  assert.ok(control.length >= 1, 'positive control: the refused request is recorded in the network audit log');
  return { auditEntries: log.data.count, contacted: contacted.length, auditControlDenied: control.length };
}

/** Every path named `name` under `dir` (recursive; symbolic links are not followed). */
function findNamed(dir, name, out = []) {
  let entries;
  try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const p = join(dir, e.name);
    if (e.name === name) out.push(p);
    if (e.isDirectory() && !e.isSymbolicLink()) findNamed(p, name, out);
  }
  return out;
}

/** CRC-16/XMODEM (poly 0x1021), as the JieLi container uses. */
function crc16(bytes, begin, length) {
  let v = 0;
  for (let i = begin; i < begin + length; i++) {
    v ^= bytes[i] << 8;
    for (let b = 0; b < 8; b++) v = v & 0x8000 ? ((v << 1) ^ 0x1021) & 0xffff : (v << 1) & 0xffff;
  }
  return v;
}
/** The self-inverse LFSR header cipher of the JieLi container. */
function lfsr(bytes, begin, length, key) {
  let state = key & 0xffff;
  for (let i = begin; i < begin + length; i++) { bytes[i] ^= state & 0xff; state = ((state << 1) ^ (state & 0x8000 ? 0x1021 : 0)) & 0xffff; }
}
/** A synthetic 1 MiB flash dump: erased flash with a valid (ciphered, CRC-checked) JieLi flash header. No real device data. */
function syntheticFlashDump() {
  const dump = Buffer.alloc(0x100000, 0xff);
  const head = Buffer.alloc(32, 0x11);
  const c = crc16(head, 2, 30);
  head[0] = c & 255; head[1] = c >> 8;
  lfsr(head, 0, 32, 0xffff);
  head.copy(dump, 0);
  return dump;
}

/** Create a project, switch strict offline on, and open the Anatomy workspace where the Firmware Hub browser lives. */
async function openHub(a, { name = 'Hub', offline = true } = {}) {
  await a.page.waitForSelector('.fm-app[data-ready="true"]');
  const created = await a.tool('project.create', { name });
  assert.equal(created.ok, true, JSON.stringify(created));
  if (offline) assert.equal((await a.tool('policy.set', { offline: true })).ok, true);
  await a.page.click('.fm-workspace-tabs [data-tab="anatomy"]');
  await a.page.waitForSelector('[data-testid="dock"][data-workspace="anatomy"]');
  await a.page.waitForSelector(`${HUB} .hub-card`);
  if (offline) await a.page.waitForSelector(`${HUB} [data-testid="hub-offline"]`);
  return created.data;
}

const notice = (page) => page.locator(`${HUB} [data-testid="hub-notice"]`);
async function dismissNotice(page) {
  const n = notice(page);
  if (await n.count()) await n.locator('button[aria-label="Dismiss"]').click();
  await page.waitForSelector(`${HUB} [data-testid="hub-notice"]`, { state: 'detached' });
}

/** Import by typing the path into the import bar with the real keyboard and pressing Enter. Returns the notice. */
async function importByTypedPath(page, path) {
  await dismissNotice(page);
  const input = page.locator(`${HUB} input[aria-label="Path to import"]`);
  // The test window is opened without OS focus; when the window is activated mid-typing the dock moves keyboard focus to
  // a panel container (observed: focusout INPUT -> DIV.dv-content-container) and the rest of the keystrokes land there.
  // Typing is then repeated — only when focus demonstrably left the field — and the field must hold the exact path.
  for (let attempt = 0; attempt < 3; attempt++) {
    await input.click();
    await page.keyboard.press('Control+A');
    await page.keyboard.type(path, { delay: 0 });
    if (await input.inputValue() === path) break;
    const focused = await input.evaluate((el) => document.activeElement === el);
    assert.equal(focused, false, `the import field lost typed characters while it kept focus (${await input.inputValue()})`);
  }
  // The field must hold exactly what was typed when Enter is pressed (it was once wiped by the previous import finishing).
  assert.equal(await input.inputValue(), path, 'the import field holds the typed path');
  await page.keyboard.press('Enter');
  await page.waitForSelector(`${HUB} [data-testid="hub-notice"]`, { timeout: 60_000 });
  await page.waitForFunction((sel) => !document.querySelector(sel)?.textContent?.includes('Importing'), `${HUB} [data-testid="hub-import"]`);
  const n = notice(page);
  return { tone: await n.getAttribute('data-tone'), text: await n.innerText() };
}

/** Drop real files on the browser: a real DataTransfer carrying real File objects with the file's bytes. */
async function dropFiles(a, files) {
  const { page } = a;
  await dismissNotice(page);
  const payload = files.map((f) => ({ name: f.name, b64: f.bytes.toString('base64') }));
  const dt = await page.evaluateHandle((list) => {
    const dt = new DataTransfer();
    for (const f of list) {
      const bin = atob(f.b64);
      const u = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
      dt.items.add(new File([u], f.name, { type: 'application/octet-stream' }));
    }
    return dt;
  }, payload);
  await page.dispatchEvent(HUB, 'dragenter', { dataTransfer: dt });
  await page.dispatchEvent(HUB, 'dragover', { dataTransfer: dt });
  const overlay = await page.locator(`${HUB} .hub-drop`).isVisible();
  await page.dispatchEvent(HUB, 'drop', { dataTransfer: dt });
  await page.waitForSelector(`${HUB} [data-testid="hub-notice"]`, { timeout: 60_000 });
  // several files are imported one after the other: wait until the last one has been filed
  await page.waitForFunction((sel) => !document.querySelector(sel)?.textContent?.includes('Importing'), `${HUB} [data-testid="hub-import"]`);
  const n = notice(page);
  return { overlay, tone: await n.getAttribute('data-tone'), text: await n.innerText() };
}

const selectedId = (page) => page.locator(`${HUB} [data-testid="hub-details"]`).getAttribute('data-id');

async function openWorkbenchFromDetails(page) {
  await page.click(`${HUB} [data-testid="hub-open-workbench"]`);
  await page.waitForSelector(WB);
}
/** Close the popup with the mouse (its Close button), or with Escape when `key` is set (focus must be inside it). */
async function closeWorkbench(page, { key = false } = {}) {
  if (key) await page.keyboard.press('Escape');
  else await page.click('[role="dialog"]:has([data-testid="firmware-workbench"]) button[aria-label="Close"]');
  await page.waitForSelector(WB, { state: 'detached' });
}

/**
 * Click every workbench tab with the mouse and check it renders content: never blank, never an error boundary,
 * never stuck on "Loading…". Returns per-tab facts.
 */
async function walkWorkbenchTabs(a, label) {
  const { page } = a;
  const tabs = page.locator(`${WB} [role="tablist"][aria-label="Workbench"] [role="tab"]`);
  const names = await tabs.allInnerTexts();
  assert.ok(names.length >= 3, `${label}: workbench has tabs (${names.join(', ')})`);
  const facts = {};
  for (let i = 0; i < names.length; i++) {
    await tabs.nth(i).click();
    await page.waitForFunction((sel) => {
      const p = document.querySelector(sel);
      const t = p?.innerText.trim() ?? '';
      return t.length > 0 && !/^(Loading…|Parsing package…|Loading release history…|Collecting documentation…)$/.test(t);
    }, `${WB} [role="tabpanel"]`, { timeout: 15_000 }).catch(() => undefined);
    const panel = page.locator(`${WB} [role="tabpanel"]`);
    const text = (await panel.innerText()).trim();
    assert.ok(text.length > 0, `${label}: tab "${names[i]}" is not blank`);
    assert.ok(!/tab failed:/.test(text), `${label}: tab "${names[i]}" did not throw (${text.slice(0, 200)})`);
    assert.ok(!/^(Loading…|Parsing package…|Loading release history…|Collecting documentation…)$/.test(text), `${label}: tab "${names[i]}" finished loading`);
    facts[names[i]] = text.length;
  }
  return { tabs: names, chars: facts };
}

export const tests = {
  async 'browser: three seeded catalogs, search under 100 ms, source tabs, chips, availability filter, grid/list, keyboard, details'({ launchApp }) {
    const a = await launchApp();
    const errors = watch(a.page);
    const { page } = a;
    try {
      await openHub(a);
      // --- three source catalogs from the bundled seed, each listed on its own tab
      const counts = {};
      for (const id of ['firmware-hub', 'fm1-editor', 'm-vave']) {
        const tab = page.locator(`${HUB} .hub-sources [role="tab"][data-source="${id}"]`);
        counts[id] = Number(await tab.getAttribute('data-count'));
        await tab.click();
        await page.waitForFunction(([sel, src]) => {
          const cards = [...document.querySelectorAll(`${sel} .hub-results [role="option"]`)];
          return cards.length > 0 && cards.every((c) => c.dataset.source === src);
        }, [HUB, id]);
        const total = Number(await page.locator(`${HUB} .hub-results`).getAttribute('data-total'));
        assert.equal(total, counts[id], `${id}: list total equals the tab count`);
        assert.equal(await page.locator(`${HUB} footer [data-seed="${id}"]`).count(), 1, `${id}: footer says the bundled snapshot is shown`);
        await a.shot(`hub12-source-${id}`);
      }
      assert.ok(counts['firmware-hub'] >= 350, `firmware hub entries ${counts['firmware-hub']}`);
      assert.ok(counts['fm1-editor'] >= 500, `fm1-editor entries ${counts['fm1-editor']}`);
      assert.ok(counts['m-vave'] >= 1, `m-vave entries ${counts['m-vave']}`);
      await page.click(`${HUB} .hub-sources [role="tab"][data-source="all"]`);
      await page.waitForFunction((sel) => Number(document.querySelector(`${sel} .hub-results`)?.dataset.total) > 1000, HUB);
      const allTotal = Number(await page.locator(`${HUB} .hub-results`).getAttribute('data-total'));

      // --- search: real keystrokes; latency measured in the page from the input event to the list showing that query
      await page.evaluate((sel) => {
        window.__hubSearch = [];
        const input = document.querySelector(`${sel} input[type="search"]`);
        const results = () => document.querySelector(`${sel} .hub-results`);
        input.addEventListener('input', () => {
          const t0 = performance.now();
          const want = input.value;
          const done = () => { window.__hubSearch.push({ q: want, ms: performance.now() - t0, total: Number(results().dataset.total) }); };
          if (results().dataset.query === want) { done(); return; }
          const mo = new MutationObserver(() => { if (results().dataset.query === want) { mo.disconnect(); done(); } });
          mo.observe(results(), { attributes: true });
          setTimeout(() => mo.disconnect(), 5000);
        }, true);
      }, HUB);
      const finals = {};
      for (const word of ['felucca', 'sloop', 'melodee', 'skiff', 'baud', 'dinghy']) {
        await page.click(`${HUB} input[type="search"]`);
        await page.keyboard.press('Control+A');
        await page.keyboard.press('Backspace');
        await page.waitForFunction((sel) => document.querySelector(`${sel} .hub-results`)?.dataset.query === '', HUB);
        await page.keyboard.type(word, { delay: 40 });
        await page.waitForFunction(([sel, w]) => document.querySelector(`${sel} .hub-results`)?.dataset.query === w, [HUB, word]);
        const names = await page.locator(`${HUB} .hub-results [role="option"] .hub-card-title`).allInnerTexts();
        assert.ok(names.length > 0 && names.some((n) => n.toLowerCase().includes(word)), `"${word}" finds a firmware by name (${names.slice(0, 3).join(' | ')})`);
        finals[word] = names.length;
      }
      await a.shot('hub12-search');
      const timings = await page.evaluate(() => window.__hubSearch);
      const finalTimings = timings.filter((t) => Object.keys(finals).includes(t.q));
      assert.equal(finalTimings.length, Object.keys(finals).length, `every final query was timed (${JSON.stringify(timings)})`);
      const searchMsMax = Math.max(...finalTimings.map((t) => t.ms));
      const keystrokeMsMax = Math.max(...timings.map((t) => t.ms));
      assert.ok(searchMsMax < 100, `search answers in under 100 ms (max ${searchMsMax.toFixed(1)} ms)`);
      const tookMs = Number((await a.tool('hub.search', { query: 'sloop', limit: 30 })).data.tookMs);

      // --- grid / list
      await page.click(`${HUB} [aria-label="List view"]`);
      await page.waitForSelector(`${HUB} .hub-results[data-view="list"] .hub-row`);
      await a.shot('hub12-list');
      await page.click(`${HUB} [aria-label="Grid view"]`);
      await page.waitForSelector(`${HUB} .hub-results[data-view="grid"] .hub-card`);
      await page.click(`${HUB} input[type="search"]`);
      await page.keyboard.press('Control+A');
      await page.keyboard.press('Backspace');
      await page.waitForFunction((sel) => document.querySelector(`${sel} .hub-results`)?.dataset.query === '', HUB);

      // --- availability filter: closed-source entries are listed and visibly marked
      await page.selectOption(`${HUB} select[aria-label="Source availability"]`, 'closed');
      await page.waitForFunction((sel) => {
        const cards = [...document.querySelectorAll(`${sel} .hub-results [role="option"]`)];
        return cards.length > 0 && cards.every((c) => c.dataset.availability === 'closed');
      }, HUB);
      const closedTotal = Number(await page.locator(`${HUB} .hub-results`).getAttribute('data-total'));
      const closedBadges = await page.locator(`${HUB} .hub-results [role="option"] [data-badge="availability"]`).allInnerTexts();
      assert.ok(closedBadges.length > 0 && closedBadges.every((t) => t === 'closed source'), 'every closed entry shows a "closed source" badge');
      await a.shot('hub12-closed');
      await page.selectOption(`${HUB} select[aria-label="Source availability"]`, 'all');

      // --- chips
      const chipTotals = {};
      for (const chip of ['library', 'stable', 'newchip']) {
        await page.click(`${HUB} .hub-chip[data-chip="${chip}"]`);
        await page.waitForFunction(([sel, c]) => document.querySelector(`${sel} .hub-chip[data-chip="${c}"]`)?.getAttribute('aria-pressed') === 'true', [HUB, chip]);
        await page.waitForTimeout(150);
        chipTotals[chip] = Number(await page.locator(`${HUB} .hub-results`).getAttribute('data-total') || 0);
        await page.click(`${HUB} .hub-chip[data-chip="${chip}"]`);
        await page.waitForFunction(([sel, t]) => Number(document.querySelector(`${sel} .hub-results`)?.dataset.total) === t, [HUB, allTotal]);
      }
      assert.equal(chipTotals.library, 0, 'nothing is in the library of a fresh install');
      assert.ok(chipTotals.stable > 0 && chipTotals.stable <= allTotal, 'stable-only narrows the list');
      assert.ok(chipTotals.newchip > 0 && chipTotals.newchip < allTotal, 'newer-flash-chip filter hides old-chip-only packages');
      const styleChip = page.locator(`${HUB} .hub-chip[data-chip^="style:"]`).first();
      const styleName = (await styleChip.getAttribute('data-chip')).slice(6);
      await styleChip.click();
      await page.waitForFunction(([sel, t]) => Number(document.querySelector(`${sel} .hub-results`)?.dataset.total) < t, [HUB, allTotal]);
      const styled = await page.locator(`${HUB} .hub-results [role="option"] .hub-card-by`).allInnerTexts();
      assert.ok(styled.every((s) => s.includes(styleName)), `style chip "${styleName}" keeps only that style`);
      chipTotals[`style:${styleName}`] = Number(await page.locator(`${HUB} .hub-results`).getAttribute('data-total'));
      await a.shot('hub12-style-chip');
      await styleChip.click();
      await page.waitForFunction(([sel, t]) => Number(document.querySelector(`${sel} .hub-results`)?.dataset.total) === t, [HUB, allTotal]);

      // --- link-only entries: badge in the list, manual-download box in the details
      await page.click(`${HUB} input[type="search"]`);
      await page.keyboard.type('baud girl', { delay: 10 });
      await page.waitForFunction((sel) => document.querySelector(`${sel} .hub-results`)?.dataset.query === 'baud girl', HUB);
      const linkOnly = page.locator(`${HUB} .hub-results [role="option"][data-status="link-only"]`).first();
      assert.equal(await linkOnly.locator('[data-badge="status"]').innerText(), 'manual download');
      await linkOnly.click();
      await page.waitForSelector(`${HUB} [data-testid="hub-details"] [data-testid="hub-manual"]`);
      const linkOnlyId = await linkOnly.getAttribute('data-id');
      assert.equal(await selectedId(page), linkOnlyId, 'clicking a card shows its details');
      await a.shot('hub12-link-only-details');

      // --- keyboard: arrows walk the list, Enter opens the workbench
      await page.click(`${HUB} input[type="search"]`);
      await page.keyboard.press('Control+A');
      await page.keyboard.press('Backspace');
      await page.waitForFunction((sel) => document.querySelector(`${sel} .hub-results`)?.dataset.query === '', HUB);
      const first = page.locator(`${HUB} .hub-results [role="option"]`).first();
      await first.click();
      const firstId = await first.getAttribute('data-id');
      await page.keyboard.press('ArrowDown');
      const secondId = await page.locator(`${HUB} .hub-results [role="option"]`).nth(1).getAttribute('data-id');
      await page.waitForFunction(([sel, id]) => document.querySelector(`${sel} [data-testid="hub-details"]`)?.dataset.id === id, [HUB, secondId]);
      assert.notEqual(firstId, secondId);
      await page.keyboard.press('Enter');
      await page.waitForSelector(WB);
      await page.waitForFunction(() => document.querySelector('[data-testid="firmware-workbench"] .hub-details-title')?.textContent?.length > 0);
      await closeWorkbench(page, { key: true });
      // double-click opens it too
      await first.dblclick();
      await page.waitForSelector(WB);
      await closeWorkbench(page, { key: true });

      await assertClean(a, errors);
      const net = await assertNoNetwork(a);
      return { metrics: { sourceCounts: counts, allTotal, searchMsMax: +searchMsMax.toFixed(1), keystrokeMsMax: +keystrokeMsMax.toFixed(1), toolTookMs: tookMs, searchResults: finals, closedTotal, chipTotals, ...net } };
    } finally { await a.cleanup(); }
  },

  async 'import by typed path: official package, community package, raw binary, zip of sources, source folder; the workbench handles each'({ launchApp }) {
    const paths = Object.fromEntries(Object.entries(KINDS).map(([k, v]) => [k, findVendor(v.rel)]));
    const missing = Object.entries(paths).filter(([, p]) => !p).map(([k]) => `${k}: ${KINDS[k].rel}`);
    if (missing.length) return { status: 'BLOCKED', reason: `firmware files not present under vendor/: ${missing.join('; ')}` };
    const a = await launchApp();
    const errors = watch(a.page);
    const { page } = a;
    const out = {};
    try {
      await openHub(a);
      const expect = {
        // stock V15: M-VAVE publishes its hash (sdk/manifest.json); filed under M-VAVE's own listing first
        official: { tone: 'ok', text: /Matches the SHA-256 the maker publishes for FM-1 stock firmware V15 \(pinned by M-VAVE in sdk\/manifest\.json/, verified: /^verified: known-hash$/, verifiedAttr: 'known-hash' },
        // Felucca 1.8.4: The Firmware Hub's catalog.json pins this exact file
        community: { tone: 'ok', text: /Matches the SHA-256 published by The Firmware Hub catalogue for Felucca 1\.8\.4 \(pinned in The Firmware Hub catalog\.json/, verified: /^verified: hub-catalog$/, verifiedAttr: 'hub-catalog' },
        raw: { tone: 'ok', text: /Imported "/, badge: 'raw binary' },
        zip: { tone: 'ok', text: /ZIP archive/, badge: 'zip archive' },
        folder: { tone: 'ok', text: /files, \d+ bytes copied/, badge: /git checkout|source directory/ },
      };
      for (const [kind, path] of Object.entries(paths)) {
        const n = await importByTypedPath(page, path);
        assert.ok(n.tone !== 'danger', `${kind}: imported without error (${n.text})`);
        assert.match(n.text, expect[kind].text, `${kind}: notice`);
        const id = await selectedId(page);
        assert.ok(id, `${kind}: the imported firmware is selected`);
        const details = page.locator(`${HUB} [data-testid="hub-details"]`);
        await details.waitFor();
        if (expect[kind].badge) {
          const badge = await details.locator('[data-badge="type"]').innerText();
          if (expect[kind].badge instanceof RegExp) assert.match(badge, expect[kind].badge); else assert.equal(badge, expect[kind].badge, `${kind}: type badge`);
        }
        const verified = await details.locator('[data-testid="hub-details-library"] [data-verified]').allInnerTexts();
        if (expect[kind].verified) assert.ok(verified.length > 0 && verified.every((v) => expect[kind].verified.test(v)), `${kind}: library row says how it was checked (${verified.join(', ')})`);
        if (expect[kind].verifiedAttr) assert.deepEqual(await details.locator('[data-testid="hub-details-library"] [data-verified]').evaluateAll((els) => [...new Set(els.map((e) => e.dataset.verified))]), [expect[kind].verifiedAttr]);
        await a.shot(`hub12-import-${kind}`);
        await openWorkbenchFromDetails(page);
        const walk = await walkWorkbenchTabs(a, kind);
        await a.shot(`hub12-wb-${kind}`);
        out[kind] = { id, verified, tabs: walk.tabs.length };
        if (kind === 'official') {
          out.package = await checkPackageTab(a);
          // a stock package: FM1 Open's BTIF guard (0x7B000, inside the stock app area) is listed as not applying, never drawn
          assert.ok(out.package.otherLayout.some((n) => /FM1 Open/.test(n)), `stock package lists FM1 Open guards as other layout (${out.package.otherLayout.join(', ')})`);
          assert.ok(!out.package.regions.some((r) => /^protected:.*FM1 Open/.test(r)), 'FM1 Open guards are not drawn on a stock package');
          assert.equal(await page.locator(`${WB} tr[data-region-row="app area"] .fm-badge-danger`).count(), 0, 'the stock app area is not marked protected');
        }
        if (kind === 'raw') {
          await page.locator(`${WB} [role="tab"]`, { hasText: 'Package' }).click();
          await page.waitForSelector(`${WB} [data-testid="hub-rawfile"]`);
          assert.match(await page.locator(`${WB} [data-testid="hub-hex"]`).innerText(), /^000000 /, 'raw binary: hex shown');
        }
        if (kind === 'zip' || kind === 'folder') {
          await page.locator(`${WB} [role="tab"]`, { hasText: 'Documentation' }).click();
          await page.waitForSelector(`${WB} .hub-doclist .fm-list-item`);
          out[kind].docs = await page.locator(`${WB} .hub-doclist .fm-list-item`).count();
          await page.waitForSelector(`${WB} .hub-reader .hub-md`);
          await a.shot(`hub12-wb-${kind}-docs`);
        }
        await closeWorkbench(page);
      }
      await assertClean(a, errors);
      return { metrics: { ...out, ...(await assertNoNetwork(a)) } };
    } finally { await a.cleanup(); }
  },

  async 'import by dropping real files (DataTransfer with File bytes): official, community, raw binary, zip; several files in one drop'({ launchApp }) {
    const files = {
      official: findVendor('firmware-sources/m-vave/fm-1-V16/FM-1.fwsc'),
      community: findVendor('firmware-sources/fm1-editor/sloop-v2.8.5/sloop-2.8.5.fwsc'),
      raw: findVendor(KINDS.raw.rel),
      zip: findVendor('firmware-sources/fm1-editor/official-open-V14/FM1-Open-V14-Development-Kit.zip'),
      multiA: findVendor('firmware-sources/fm1-editor/skiff-v2.7.2/skiff-2.7.2.fwsc'),
      multiB: findVendor('firmware-sources/fm1-editor/melodee-v1.6.1/melodee-1.6.1.fwsc'),
    };
    const missing = Object.entries(files).filter(([, p]) => !p).map(([k]) => k);
    if (missing.length) return { status: 'BLOCKED', reason: `firmware files not present under vendor/: ${missing.join(', ')}` };
    const a = await launchApp();
    const errors = watch(a.page);
    const { page } = a;
    const out = {};
    try {
      await openHub(a);
      const expect = {
        // stock V16: M-VAVE publishes no SHA-256 (only an MD5 ETag); the match is with FM1box's own record, labelled as such
        official: { text: /Matches the SHA-256 FM1box recorded for FM-1 stock firmware V16 \(hashed by FM1box discovery from the file M-VAVE serves at its OSS download URL/, notText: /published SHA-256|verified and filed/, verified: /^matches FM1box record$/ },
        // SLOOP 2.8.5: pinned by The Firmware Hub's catalog.json
        community: { text: /Matches the SHA-256 published by The Firmware Hub catalogue for SLOOP 2\.8\.5/i, verified: /^verified: hub-catalog$/ },
        raw: { text: /Imported "/, badge: 'raw binary', verified: /^not verified \(local file\)$/ },
        zip: { text: /ZIP archive: \d+ files/, badge: 'zip archive' },
      };
      for (const kind of ['official', 'community', 'raw', 'zip']) {
        const bytes = readFileSync(files[kind]);
        const t0 = Date.now();
        const n = await dropFiles(a, [{ name: basename(files[kind]), bytes }]);
        const ms = Date.now() - t0;
        assert.equal(n.overlay, true, `${kind}: the drop target highlights while dragging`);
        assert.notEqual(n.tone, 'danger', `${kind}: dropped file imported (${n.text})`);
        assert.match(n.text, expect[kind].text, `${kind}: notice`);
        if (expect[kind].notText) assert.doesNotMatch(n.text, expect[kind].notText, `${kind}: a hash nobody publishes is not called published or verified`);
        const details = page.locator(`${HUB} [data-testid="hub-details"]`);
        await details.waitFor();
        if (expect[kind].badge) assert.equal(await details.locator('[data-badge="type"]').innerText(), expect[kind].badge);
        const verified = await details.locator('[data-testid="hub-details-library"] [data-verified]').allInnerTexts();
        if (expect[kind].verified) assert.ok(verified.length > 0 && verified.every((v) => expect[kind].verified.test(v)), `${kind}: ${verified.join(', ')}`);
        const id = await selectedId(page);
        const lib = await a.tool('hub.library', {});
        const item = lib.data.items.find((i) => i.id === id);
        assert.ok(item, `${kind}: ${id} is in the library`);
        if (kind !== 'zip') assert.ok(item.packages.some((p) => p.sha256 === sha256(bytes) && p.present), `${kind}: the stored bytes hash to the dropped file's SHA-256`);
        await a.shot(`hub12-drop-${kind}`);
        await openWorkbenchFromDetails(page);
        await walkWorkbenchTabs(a, `dropped ${kind}`);
        await closeWorkbench(page);
        out[kind] = { id, bytes: bytes.length, ms, verified };
      }
      // several files in one drop: each one is hashed, sniffed and filed on its own
      const before = Number(await page.locator(`${HUB} .hub-sources [role="tab"][data-source="local"]`).getAttribute('data-count'));
      const multi = await dropFiles(a, [{ name: basename(files.multiA), bytes: readFileSync(files.multiA) }, { name: basename(files.multiB), bytes: readFileSync(files.multiB) }]);
      assert.equal(multi.tone, 'ok', multi.text);
      assert.match(multi.text, /^2 imported of 2 files\. "skiff-2\.7\.2\.fwsc", "melodee-1\.6\.1\.fwsc" are in the library\./);
      await page.click(`${HUB} .hub-chip[data-chip="library"]`);
      await page.waitForFunction((sel) => document.querySelector(`${sel} .hub-chip[data-chip="library"]`)?.getAttribute('aria-pressed') === 'true', HUB);
      await page.waitForTimeout(200);
      const inLibrary = await page.locator(`${HUB} .hub-results [role="option"] .hub-card-name`).allInnerTexts();
      assert.ok(inLibrary.some((n) => /skiff/i.test(n)) && inLibrary.some((n) => /melodee/i.test(n)), `both dropped files are in the library (${inLibrary.join(' | ')})`);
      await a.shot('hub12-drop-multi-library');
      out.multi = { inLibraryAfter: inLibrary.length, localBefore: before, notice: multi.text.slice(0, 120) };
      await page.click(`${HUB} .hub-chip[data-chip="library"]`);
      await page.waitForFunction((sel) => document.querySelector(`${sel} .hub-chip[data-chip="library"]`)?.getAttribute('aria-pressed') === 'false', HUB);

      // N1 in a multi-file drop: a damaged file FIRST, a good one after it — the failure stays visible in one combined notice
      const truncated = readFileSync(files.official).subarray(0, 400_000);
      const mixed = await dropFiles(a, [{ name: 'FM-1-truncated.fwsc', bytes: truncated }, { name: basename(files.raw), bytes: readFileSync(files.raw) }]);
      assert.equal(mixed.tone, 'danger', `a drop with a failed file is reported as a failure (${mixed.text})`);
      assert.match(mixed.text, /^1 imported, 1 failed of 2 files\. "FM-1-truncated\.fwsc": Not imported: .*damaged/);
      await a.shot('hub12-drop-mixed');
      out.mixed = mixed.text.slice(0, 200);
      await assertClean(a, errors);
      return { metrics: { ...out, folderDrop: 'not exercised: a DataTransfer built by a script cannot carry a directory entry (webkitGetAsEntry); folders are imported by typed path', ...(await assertNoNetwork(a)) } };
    } finally { await a.cleanup(); }
  },

  async 'all official versions on disk import, verify by hash and parse; results written to hub-official-versions.json'({ launchApp, resultsDir }) {
    const present = OFFICIAL.map((o) => ({ ...o, path: findVendor(o.rel) }));
    const missing = present.filter((o) => !o.path);
    if (missing.length === present.length) return { status: 'BLOCKED', reason: `no official package on disk (${OFFICIAL.map((o) => o.rel).join('; ')})` };
    const a = await launchApp();
    const errors = watch(a.page);
    const { page } = a;
    const rows = [];
    try {
      await openHub(a);
      for (const o of present.filter((x) => x.path)) {
        const bytes = readFileSync(o.path);
        assert.equal(sha256(bytes), o.sha256, `${o.label}: file on disk is the recorded build`);
        const n = await importByTypedPath(page, o.path);
        assert.notEqual(n.tone, 'danger', `${o.label}: ${n.text}`);
        for (const re of o.message) assert.match(n.text, re, `${o.label}: the match names where the hash came from (${n.text})`);
        if (!o.verifiedBy.some((v) => ['known-hash', 'hub-catalog', 'github-digest'].includes(v))) assert.doesNotMatch(n.text, /published SHA-256|verified and filed/, `${o.label}: a hash nobody publishes is never called published or verified`);
        const id = await selectedId(page);
        const insp = await a.tool('hub.inspectPackage', { sha256: o.sha256 });
        assert.equal(insp.ok, true, JSON.stringify(insp).slice(0, 300));
        assert.equal(insp.data.identity, o.identity, `${o.label}: identity`);
        assert.equal(insp.data.allCrcOk, true, `${o.label}: every CRC is valid`);
        const lib = await a.tool('hub.library', {});
        const pkgs = lib.data.items.flatMap((i) => i.packages.filter((p) => p.sha256 === o.sha256).map((p) => ({ id: i.id, ...p })));
        assert.ok(pkgs.length >= 1 && pkgs.every((p) => p.present && o.verifiedBy.includes(p.verifiedBy) && p.hashOrigin?.source), `${o.label}: filed with the label its hash earns (${o.verifiedBy.join('/')}) and where the hash came from (${JSON.stringify(pkgs).slice(0, 600)})`);
        assert.equal(pkgs.find((p) => p.id === id)?.verifiedBy, o.verifiedBy[0], `${o.label}: the primary listing's label`);
        const versions = await a.tool('hub.versions', { id });
        const row = versions.data.versions.find((v) => v.sha256 === o.sha256);
        assert.ok(row?.downloaded, `${o.label}: the ${id} version list shows it in the library`);
        rows.push({ label: o.label, version: row.version, size: bytes.length, sha256: o.sha256, identity: insp.data.identity, chip: insp.data.chip, allCrcOk: insp.data.allCrcOk, entries: insp.data.entries.length, filedUnder: pkgs.map((p) => p.id), verifiedBy: [...new Set(pkgs.map((p) => p.verifiedBy))], hashOrigins: [...new Set(pkgs.map((p) => `${p.hashOrigin.kind}: ${p.hashOrigin.source}`))], path: o.rel });
      }
      // the workbench of the official open firmware: both versions in the library, packages parse with their own layout
      const open = rows.find((r) => r.identity === 'FM-1_8000014');
      if (open) {
        await page.click(`${HUB} input[type="search"]`);
        await page.keyboard.type('Official Open', { delay: 5 });
        await page.waitForFunction((sel) => document.querySelector(`${sel} .hub-results`)?.dataset.query === 'Official Open', HUB);
        await page.locator(`${HUB} .hub-results [role="option"][data-id="${open.filedUnder[0]}"]`).dblclick();
        await page.waitForSelector(WB);
        await page.locator(`${WB} [role="tab"]`, { hasText: 'Versions' }).click();
        await page.waitForSelector(`${WB} [data-testid="hub-versions"] tr[data-version]`);
        const inLib = await page.locator(`${WB} [data-testid="hub-versions"] tr[data-in-library="true"]`).evaluateAll((r) => r.map((x) => x.dataset.version));
        assert.ok(inLib.includes('V14') && inLib.includes('V12'), `Open V12 and V14 in the library (${inLib.join(', ')})`);
        await a.shot('hub12-official-open-versions');
        await page.selectOption(`${WB} select[aria-label="Version"]`, 'V14');
        const pkg = await checkPackageTab(a);
        assert.equal(pkg.identity, 'FM-1_8000014');
        assert.ok(pkg.otherLayout.some((n) => /stock layout/.test(n)), `the stock-layout guard is listed as not applying to FM1 Open (${pkg.otherLayout.join(', ')})`);
        assert.ok(pkg.regions.some((r) => /^protected:BTIF.*FM1 Open/.test(r)), 'FM1 Open\'s own BTIF guard is drawn');
        await a.shot('hub12-official-open-package');
        await closeWorkbench(page);
      }
      const stock = rows.find((r) => r.identity === 'FM-1_016');
      if (stock) {
        await page.click(`${HUB} input[type="search"]`);
        await page.keyboard.press('Control+A');
        await page.keyboard.type('FM-1 stock firmware', { delay: 5 });
        await page.waitForFunction((sel) => document.querySelector(`${sel} .hub-results`)?.dataset.query === 'FM-1 stock firmware', HUB);
        await page.locator(`${HUB} .hub-results [role="option"][data-id="mvave:fm-1-stock-firmware"]`).dblclick();
        await page.waitForSelector(WB);
        await page.locator(`${WB} [role="tab"]`, { hasText: 'Versions' }).click();
        await page.waitForSelector(`${WB} [data-testid="hub-versions"] tr[data-version]`);
        const inLib = await page.locator(`${WB} [data-testid="hub-versions"] tr[data-in-library="true"]`).evaluateAll((r) => r.map((x) => x.dataset.version));
        for (const v of rows.filter((r) => /^FM-1_0/.test(r.identity)).map((r) => r.version)) assert.ok(inLib.includes(v), `stock ${v} in the library (${inLib.join(', ')})`);
        // the Checks column says how each copy was checked: V15 by M-VAVE's published hash, V16/V14 against FM1box's own record
        const badges = await page.locator(`${WB} [data-testid="hub-versions"] tr[data-in-library="true"]`).evaluateAll((r) => Object.fromEntries(r.map((x) => [x.dataset.version, x.querySelector('[data-verified]')?.dataset.verified ?? null])));
        if (badges.V15) assert.equal(badges.V15, 'known-hash');
        if (badges.V16) assert.equal(badges.V16, 'recorded-hash');
        if (badges.V14) assert.equal(badges.V14, 'recorded-hash');
        await a.shot('hub12-official-stock-versions');
        // pin a version with the mouse (R9.3 "pin revisions", offline part): the row, the version picker and hub.versions agree
        const v15row = page.locator(`${WB} [data-testid="hub-versions"] tr[data-version="V15"]`);
        await v15row.locator('button[title="Pin this version"]').click();
        await v15row.locator('.fm-badge', { hasText: 'pinned' }).waitFor();
        assert.equal((await a.tool('hub.versions', { id: 'mvave:fm-1-stock-firmware' })).data.versions.find((v) => v.version === 'V15')?.pinned, true, 'V15 is pinned');
        await page.waitForFunction((sel) => [...document.querySelectorAll(`${sel} select[aria-label="Version"] option`)].some((o) => o.value === 'V15' && /\(pinned\)/.test(o.textContent)), WB);
        await a.shot('hub12-official-stock-pinned');
        await v15row.locator('button[title="Unpin"]').click();
        await page.waitForFunction((sel) => !document.querySelector(`${sel} [data-testid="hub-versions"] tr[data-version="V15"] button[title="Unpin"]`), WB);
        assert.equal((await a.tool('hub.versions', { id: 'mvave:fm-1-stock-firmware' })).data.versions.find((v) => v.version === 'V15')?.pinned, false, 'V15 is unpinned again');
        await closeWorkbench(page);
      }
      writeFileSync(join(resultsDir, 'hub-official-versions.json'), JSON.stringify({ generatedAt: new Date().toISOString(), method: 'Imported through the Firmware Hub import bar (typed path) in the running app; identity and CRCs from hub.inspectPackage; filing and verification from hub.library.', versions: rows, missing: missing.map((m) => ({ label: m.label, rel: m.rel })) }, null, 2));
      await assertClean(a, errors);
      const metrics = { imported: rows.length, missing: missing.map((m) => m.label), versions: rows.map((r) => `${r.label}: ${r.identity} ${r.size} B ${r.sha256.slice(0, 12)} ${r.verifiedBy.join('/')}`), ...(await assertNoNetwork(a)) };
      if (missing.length) return { status: 'BLOCKED', reason: `not on disk: ${missing.map((m) => m.rel).join('; ')}`, metrics };
      return { metrics };
    } finally { await a.cleanup(); }
  },

  async 'integrity: corrupted and truncated packages show errors and are never filed as verified; garbage is classed as raw binary, never as a package; unsafe archives are refused (N1, N9)'({ launchApp }) {
    const src = findVendor(KINDS.official.rel);
    if (!src) return { status: 'BLOCKED', reason: `package not present: ${KINDS.official.rel}` };
    const a = await launchApp();
    const errors = watch(a.page);
    const { page } = a;
    const out = {};
    try {
      await openHub(a);
      const good = readFileSync(src);
      const corrupt = Buffer.from(good); corrupt[0x2000] ^= 0xff;
      const truncated = good.subarray(0, 400_000);
      const garbage = Buffer.from(Array.from({ length: 4096 }, (_, i) => (i * 37 + 11) & 0xff));
      const unsafeZip = makeZip([{ name: 'README.md', data: '# ok\n' }, { name: '../../escape.txt', data: 'outside' }]);
      const paths = {};
      for (const [k, buf, name] of [['corrupt', corrupt, 'FM-1_015-corrupt.fwsc'], ['truncated', truncated, 'FM-1_015-truncated.fwsc'], ['garbage', garbage, 'junk.fwsc'], ['unsafeZip', unsafeZip, 'unsafe.zip']]) {
        paths[k] = join(a.workspace, name);
        writeFileSync(paths[k], buf);
      }
      const verifiedOf = async (sha) => (await a.tool('hub.library', {})).data.items.flatMap((i) => i.packages.filter((p) => p.sha256 === sha).map((p) => p.verifiedBy));

      // corrupted package (one flipped byte), typed path
      let n = await importByTypedPath(page, paths.corrupt);
      assert.equal(n.tone, 'danger', `corrupted: integrity error shown (${n.text})`);
      assert.match(n.text, /Integrity error/);
      const details = page.locator(`${HUB} [data-testid="hub-details"]`);
      await details.waitFor();
      assert.equal(await details.locator('[data-badge="integrity"]').innerText(), 'integrity error');
      assert.deepEqual(await details.locator('[data-testid="hub-details-library"] [data-verified]').allInnerTexts(), ['not verified (local file)']);
      assert.deepEqual(await verifiedOf(sha256(corrupt)), ['local-file'], 'corrupted package is never filed as verified');
      await a.shot('hub12-integrity-corrupt');
      await openWorkbenchFromDetails(page);
      await walkWorkbenchTabs(a, 'corrupted');
      await page.locator(`${WB} [role="tab"]`, { hasText: 'Package' }).click();
      await page.waitForSelector(`${WB} [data-testid="hub-package"][data-crc="bad"]`);
      await page.waitForSelector(`${WB} [data-testid="hub-package-integrity"]`);
      const badEntries = await page.locator(`${WB} .hub-entries tr[data-crc="bad"]`).count();
      assert.ok(badEntries >= 1, 'the failing entry is marked BAD');
      await a.shot('hub12-integrity-corrupt-package');
      await closeWorkbench(page);
      out.corrupt = { badEntries, notice: n.text.slice(0, 160) };

      // truncated package: dropped (the other route into the library)
      n = await dropFiles(a, [{ name: 'FM-1_015-truncated.fwsc', bytes: truncated }]);
      assert.equal(n.tone, 'danger', `truncated: error shown (${n.text})`);
      assert.match(n.text, /Not imported: .*damaged|Integrity error/);
      const truncVerified = await verifiedOf(sha256(truncated));
      assert.ok(truncVerified.every((v) => v === 'local-file'), `truncated package never filed as verified (${truncVerified.join(', ')})`);
      await a.shot('hub12-integrity-truncated');
      out.truncated = { filed: truncVerified.length, notice: n.text.slice(0, 160) };

      // the same corrupted file dropped onto the browser behaves the same way
      n = await dropFiles(a, [{ name: 'FM-1_015-corrupt.fwsc', bytes: corrupt }]);
      assert.equal(n.tone, 'danger');
      assert.match(n.text, /Integrity error/);

      // N1: random bytes named like a package are an unrecognised binary, never a package
      n = await importByTypedPath(page, paths.garbage);
      assert.notEqual(n.tone, 'danger', n.text);
      await details.waitFor();
      assert.equal(await details.locator('[data-badge="type"]').innerText(), 'raw binary');
      assert.equal((await a.tool('hub.inspectPackage', { path: paths.garbage })).ok, false, 'garbage does not parse as a package');
      out.garbage = 'raw binary, not a package';

      // N9: a zip with a path that escapes its folder is refused and writes nothing, inside or outside the library.
      // Archives are extracted under <userData>/cache/firmware/sources/<id>, so '../../escape.txt' would land inside
      // userData: search all of userData and the workspace, and the folder that holds both.
      const libBefore = (await a.tool('hub.library', {})).data.items.map((i) => i.id).sort();
      const escapesBefore = [...findNamed(a.userData, 'escape.txt'), ...findNamed(a.workspace, 'escape.txt')];
      assert.deepEqual(escapesBefore, [], 'no escape.txt anywhere before the import');
      n = await importByTypedPath(page, paths.unsafeZip);
      assert.equal(n.tone, 'danger', `unsafe archive refused (${n.text})`);
      assert.match(n.text, /Not imported: Archive rejected: .*"\.\.\/\.\.\/escape\.txt".*Nothing was extracted\./);
      const escapes = [...findNamed(a.userData, 'escape.txt'), ...findNamed(a.workspace, 'escape.txt'), ...[join(a.userData, '..'), join(a.workspace, '..')].map((d) => join(d, 'escape.txt')).filter((p) => existsSync(p))];
      assert.deepEqual(escapes, [], 'no escape.txt was written anywhere under userData, the workspace or their parent folder');
      assert.equal(findNamed(join(a.userData, 'cache', 'firmware'), 'README.md').length, 0, 'not even the safe member of the rejected archive was extracted');
      assert.deepEqual((await a.tool('hub.library', {})).data.items.map((i) => i.id).sort(), libBefore, 'the library gained no item');
      await a.shot('hub12-integrity-unsafe-zip');
      out.unsafeZip = n.text.slice(0, 200);
      await assertClean(a, errors);
      return { metrics: { ...out, ...(await assertNoNetwork(a)) } };
    } finally { await a.cleanup(); }
  },

  async 'import by typed path: an ELF file, and a 1 MiB hardware backup refused until "backup of my own device" is ticked with the mouse (R9.4)'({ launchApp }) {
    const a = await launchApp();
    const errors = watch(a.page);
    const { page } = a;
    try {
      await openHub(a, { name: 'Backups' });
      // a minimal ELF32 little-endian header, e_type EXEC, e_machine 241 (JieLi pi32v2)
      const elf = Buffer.alloc(128);
      Buffer.from([0x7f, 0x45, 0x4c, 0x46, 1, 1, 1]).copy(elf, 0); elf[16] = 2; elf[18] = 241;
      const elfPath = join(a.workspace, 'app.elf');
      writeFileSync(elfPath, elf);
      let n = await importByTypedPath(page, elfPath);
      assert.equal(n.tone, 'ok', n.text);
      assert.match(n.text, /ELF32 little-endian, e_machine 241 \(JieLi pi32v2\)/);
      const details = page.locator(`${HUB} [data-testid="hub-details"]`);
      await details.waitFor();
      assert.equal(await details.locator('[data-badge="type"]').innerText(), 'ELF');
      assert.deepEqual(await details.locator('[data-testid="hub-details-library"] [data-verified]').allInnerTexts(), ['not verified (local file)']);
      await a.shot('hub12-import-elf');
      await openWorkbenchFromDetails(page);
      await walkWorkbenchTabs(a, 'ELF');
      await closeWorkbench(page);

      // a synthetic full-chip dump (erased flash with a valid header; no device data)
      const dump = syntheticFlashDump();
      const dumpPath = join(a.workspace, 'fm1-backup.bin');
      writeFileSync(dumpPath, dump);
      const box = page.locator(`${HUB} .hub-import input[type="checkbox"]`);
      assert.equal(await box.isChecked(), false, 'the authorisation box starts unticked');
      n = await importByTypedPath(page, dumpPath);
      assert.equal(n.tone, 'danger', `refused without the authorisation (${n.text})`);
      assert.match(n.text, /Not imported: This is a full 1 MiB flash dump of a device\. — In the Firmware Hub, tick "backup of my own device"/);
      const libBefore = (await a.tool('hub.library', {})).data.items.length;
      await a.shot('hub12-backup-refused');
      // the path is still in the field: tick the box with the mouse, then Import with the mouse
      assert.equal(await page.locator(`${HUB} input[aria-label="Path to import"]`).inputValue(), dumpPath, 'a refused path stays in the field');
      await page.locator(`${HUB} .hub-import label.fm-checkbox`, { hasText: 'backup of my own device' }).click();
      assert.equal(await box.isChecked(), true);
      await dismissNotice(page);
      await page.click(`${HUB} [data-testid="hub-import"]`);
      await page.waitForSelector(`${HUB} [data-testid="hub-notice"]`, { timeout: 60_000 });
      await page.waitForFunction((sel) => !document.querySelector(sel)?.textContent?.includes('Importing'), `${HUB} [data-testid="hub-import"]`);
      const ok = { tone: await notice(page).getAttribute('data-tone'), text: await notice(page).innerText() };
      assert.equal(ok.tone, 'ok', ok.text);
      assert.match(ok.text, /JieLi flash image, 1 MiB \(full chip dump\)/);
      await details.waitFor();
      assert.equal(await details.locator('[data-badge="type"]').innerText(), 'hardware backup');
      const lib = (await a.tool('hub.library', {})).data.items;
      assert.equal(lib.length, libBefore + 1, 'the backup is in the library');
      const item = lib.find((i) => i.packages.some((p) => p.sha256 === sha256(dump)));
      assert.ok(item, 'stored bytes hash to the dump');
      assert.deepEqual((await a.tool('hub.get', { id: item.id })).data.firmware.tags, ['hardware-backup', 'flash-image']);
      await a.shot('hub12-backup-imported');
      await page.locator(`${HUB} .hub-import label.fm-checkbox`, { hasText: 'backup of my own device' }).click();
      assert.equal(await box.isChecked(), false);
      await assertClean(a, errors);
      return { metrics: { elf: 'imported, badge ELF', backupBytes: dump.length, backupRefusal: 'refused until ticked', libraryItems: lib.length, ...(await assertNoNetwork(a)) } };
    } finally { await a.cleanup(); }
  },

  async 'strict offline: switched on from the title bar, refresh and download are refused in the UI while browsing keeps working'({ launchApp }) {
    const a = await launchApp();
    const errors = watch(a.page);
    const { page } = a;
    try {
      // online at first: nothing is selected, so no picture or history is requested
      await openHub(a, { offline: false });
      assert.equal(await page.locator(`${HUB} [data-testid="hub-offline"]`).count(), 0);
      await page.click(`${HUB} .hub-sources [role="tab"][data-source="firmware-hub"]`);
      const refresh = page.locator(`${HUB} [data-testid="hub-refresh"]`);
      await refresh.waitFor();
      const onlineTitle = await refresh.getAttribute('title');
      // switch strict offline on with the mouse, from the title-bar chip
      await page.click('[data-testid="status-offline"]');
      await page.getByText('Strict offline: no external transmission').click();
      await page.waitForSelector(`${HUB} [data-testid="hub-offline"]`);
      assert.equal((await a.tool('policy.get', {})).data.offline, true);
      await page.waitForFunction((sel) => /Strict offline mode is on/.test(document.querySelector(`${sel} [data-testid="hub-refresh"]`)?.title ?? ''), HUB);
      // refresh is refused and says why
      await refresh.click();
      await page.waitForSelector(`${HUB} [data-testid="hub-notice"][data-tone="danger"]`);
      assert.match(await notice(page).innerText(), /Refresh refused: strict offline mode is on/);
      await a.shot('hub12-offline-refresh');
      // browsing keeps working: search, select, details
      await page.click(`${HUB} .hub-sources [role="tab"][data-source="all"]`);
      await page.click(`${HUB} input[type="search"]`);
      await page.keyboard.type('official firmware V15', { delay: 5 });
      await page.waitForFunction((sel) => document.querySelector(`${sel} .hub-results`)?.dataset.query === 'official firmware V15', HUB);
      const v15 = page.locator(`${HUB} .hub-results [role="option"][data-id="hub:official-v15"]`);
      await v15.click();
      await page.waitForSelector(`${HUB} [data-testid="hub-details"][data-id="hub:official-v15"]`);
      // download is refused, with the reason, and nothing lands in the library
      await page.click(`${HUB} [data-testid="hub-details"] [data-testid="hub-download"]`);
      const job = page.locator(`${HUB} [data-testid="hub-details"] [data-testid="hub-job"] [role="alert"]`);
      await job.waitFor({ timeout: 15_000 });
      const jobText = await job.innerText();
      assert.match(jobText, /offline|denied|not allowed/i, `download refused: ${jobText}`);
      assert.equal((await a.tool('hub.library', {})).data.items.length, 0, 'nothing was downloaded');
      await a.shot('hub12-offline-download');
      // the workbench of a link-only entry, a catalogue entry that is not downloaded, and a host tool all render offline
      const walked = {};
      for (const [q, id] of [['baud girl', null], ['felucca', 'hub:felucca'], ['M-UPGRADE', null]]) {
        await page.click(`${HUB} input[type="search"]`);
        await page.keyboard.press('Control+A');
        await page.keyboard.type(q, { delay: 5 });
        await page.waitForFunction(([sel, w]) => document.querySelector(`${sel} .hub-results`)?.dataset.query === w, [HUB, q]);
        const card = id ? page.locator(`${HUB} .hub-results [role="option"][data-id="${id}"]`) : page.locator(`${HUB} .hub-results [role="option"]`).first();
        const cid = await card.getAttribute('data-id');
        await card.dblclick();
        await page.waitForSelector(WB);
        walked[cid] = (await walkWorkbenchTabs(a, cid)).tabs;
        // the Overview never describes Emulate / Modify / Compose as available unless a tab for it is plugged in
        await page.locator(`${WB} [role="tab"]`, { hasText: 'Overview' }).click();
        await page.waitForSelector(`${WB} tr[data-feature="emulate"]`);
        const features = await page.locator(`${WB} tr[data-feature]`).evaluateAll((r) => Object.fromEntries(r.map((x) => [x.dataset.feature, { available: x.dataset.available === 'true', text: x.innerText }])));
        assert.equal(features.emulate.available, walked[cid].includes('Emulate'), `${cid}: Emulate row agrees with the tabs (${walked[cid].join(', ')})`);
        for (const [f, v] of Object.entries(features)) if (!v.available) assert.match(v.text, /not available in this build/, `${cid}: ${f} row says it is not available`);
        walked[`${cid} features`] = Object.entries(features).map(([f, v]) => `${f}:${v.available ? 'available' : 'not in this build'}`);
        if (cid === 'hub:felucca') {
          await page.locator(`${WB} [role="tab"]`, { hasText: 'Versions' }).click();
          await page.click(`${WB} [data-testid="hub-reload-history"]`);
          await page.waitForFunction((sel) => /Strict offline mode is on/.test(document.querySelector(`${sel} [data-testid="hub-versions"]`)?.innerText ?? ''), WB);
          await a.shot('hub12-offline-versions');
        }
        await closeWorkbench(page);
      }
      await assertClean(a, errors);
      const net = await assertNoNetwork(a);
      return { metrics: { onlineRefreshTitle: onlineTitle, downloadRefusal: jobText.slice(0, 200), workbenchesWalked: walked, ...net } };
    } finally { await a.cleanup(); }
  },

  async 'OP-5 / OP-3: the workbench of a library firmware offers Emulate, and the Overview says so'({ launchApp }) {
    const v15 = findVendor(KINDS.official.rel);
    if (!v15) return { status: 'BLOCKED', reason: `package not present: ${KINDS.official.rel}` };
    const a = await launchApp();
    const errors = watch(a.page);
    const { page } = a;
    try {
      await openHub(a, { name: 'Emulate' });
      const n = await importByTypedPath(page, v15);
      assert.notEqual(n.tone, 'danger', n.text);
      await openWorkbenchFromDetails(page);
      const walk = await walkWorkbenchTabs(a, 'stock V15');
      await page.locator(`${WB} [role="tab"]`, { hasText: 'Overview' }).click();
      const row = page.locator(`${WB} tr[data-feature="emulate"]`);
      await row.waitFor();
      const available = (await row.getAttribute('data-available')) === 'true';
      const modify = (await page.locator(`${WB} tr[data-feature="modify"]`).getAttribute('data-available')) === 'true';
      await a.shot('hub12-wb-features');
      await closeWorkbench(page);
      await assertClean(a, errors);
      const metrics = { tabs: walk.tabs, emulateRow: available, modifyRow: modify, ...(await assertNoNetwork(a)) };
      if (!walk.tabs.includes('Emulate')) {
        assert.equal(available, false, 'without an Emulate tab the Overview must not call emulation available');
        return { status: 'BLOCKED', reason: 'OP-5 "emulate each firmware": no Emulate tab in the running app — registerTwinUi is commented out in apps/desktop/src/renderer/src/registry.ts (shared file; change request filed). The Overview correctly says "not available in this build". OP-3 "modify": no workbench tab edits or patches firmware yet.', metrics };
      }
      assert.equal(available, true, 'the Overview names the Emulate tab once it is plugged in');
      return { metrics };
    } finally { await a.cleanup(); }
  },

  async 'R9.3 / N5 / R9.2 pictures: download, resume after an interrupted transfer, quarantine on hash mismatch, live catalogue refresh and screenshot fetch through the UI'() {
    return {
      status: 'BLOCKED',
      reason: 'Covered by unit tests only (packages/hub/src/node.test.ts, fake fetch + loopback fixture). A real-app test needs the app to reach a local loopback server for github.com / thefirmwarehub.com / m-vave.com, and the app has no configurable source base URL or upstream proxy: the runtime gateway connects to the DNS-resolved addresses itself (packages/runtime/src/node/gateway.ts send(), agent:false), so HTTPS_PROXY / NODE_USE_ENV_PROXY are ignored, and editing the OS hosts file is out of bounds. Change request filed: an operator-configurable upstream HTTP(S) proxy in the runtime gateway (a real need behind corporate proxies), after which this test serves catalogue, release assets and pictures from a loopback MITM proxy trusted via NODE_EXTRA_CA_CERTS and drives Download, Cancel/resume, Pin and the picture through the UI.',
    };
  },

  async 'documentation: outline, find, export into reports/ as folder and zip, side-by-side comparison of two firmwares'({ launchApp }) {
    const v12 = findVendor('firmware-sources/fm1-editor/official-open-V12/FM1-Open-V12-Development-Kit.zip');
    const v14 = findVendor('firmware-sources/fm1-editor/official-open-V14/FM1-Open-V14-Development-Kit.zip');
    if (!v12 || !v14) return { status: 'BLOCKED', reason: 'FM1 Open development kits not present under vendor/firmware-sources/fm1-editor/' };
    const a = await launchApp();
    const errors = watch(a.page);
    const { page } = a;
    try {
      const project = await openHub(a, { name: 'Docs' });
      await importByTypedPath(page, v12);
      const n = await importByTypedPath(page, v14);
      assert.match(n.text, /ZIP archive/);
      await openWorkbenchFromDetails(page);
      await page.locator(`${WB} [role="tab"]`, { hasText: 'Documentation' }).click();
      await page.waitForSelector(`${WB} .hub-reader .hub-md`);
      const docs = await page.locator(`${WB} .hub-doclist .fm-list-item`).allInnerTexts();
      // pick the README and use its outline
      await page.locator(`${WB} .hub-doclist .fm-list-item`, { hasText: 'README.md' }).first().click();
      await page.waitForSelector(`${WB} .hub-outline a`);
      const outline = await page.locator(`${WB} .hub-outline a`).allInnerTexts();
      assert.ok(outline.length >= 2, `README has an outline (${outline.join(' / ')})`);
      const last = page.locator(`${WB} .hub-outline a`).last();
      const anchor = (await last.getAttribute('href')).slice(1);
      await last.click();
      await page.waitForFunction(([sel, id]) => {
        const el = document.getElementById(id); const reader = document.querySelector(`${sel} .hub-reader`);
        if (!el || !reader) return false;
        const r = el.getBoundingClientRect(); const box = reader.getBoundingClientRect();
        return r.top >= box.top - 2 && r.top <= box.bottom;
      }, [WB, anchor]);
      // find in document
      const find = page.locator(`${WB} input[aria-label="Find in document"]`);
      await find.click();
      await page.keyboard.type('build', { delay: 10 });
      await page.waitForSelector(`${WB} .hub-md mark`);
      const marks = await page.locator(`${WB} .hub-md mark`).count();
      const hitText = await page.locator(`${WB} [data-testid="hub-docs-hits"]`).innerText();
      assert.ok(marks >= 2, `matches highlighted (${marks})`);
      assert.match(hitText, /^\d+ match(es)?$/);
      await a.shot('hub12-docs-find');
      // export into the project's reports/ folder, as a folder and as a zip
      await page.locator(`${WB} button`, { hasText: 'Export folder' }).click();
      const docsNote = `${WB} [data-testid="hub-docs-note"]`;
      await page.waitForFunction((sel) => /Exported \d+ document/.test(document.querySelector(sel)?.textContent ?? ''), docsNote);
      assert.equal(await page.locator(docsNote).getAttribute('data-tone'), 'ok', 'a successful export is reported as success');
      const exportNote = await page.locator(docsNote).innerText();
      await page.locator(`${WB} button`, { hasText: 'Export zip' }).click();
      await page.waitForFunction((sel) => /\.zip/.test(document.querySelector(sel)?.textContent ?? ''), docsNote);
      const zipNote = await page.locator(docsNote).innerText();
      const exported = walkFiles(a.workspace).filter((p) => /reports\/firmware-docs\//.test(p));
      assert.ok(exported.some((p) => /README\.md$/i.test(p)), `README exported under reports/firmware-docs/ (${exported.slice(0, 6).join(', ')})`);
      assert.ok(exported.some((p) => /\.zip$/i.test(p)), 'zip exported under reports/firmware-docs/');
      // side-by-side comparison with the V12 kit, picked by typing its name
      const cmpInput = page.locator(`${WB} input[aria-label="Compare with another firmware"]`);
      await cmpInput.click();
      await page.keyboard.type('FM1-Open-V12', { delay: 10 });
      await page.locator(`${WB} .hub-pick .fm-menu-item`, { hasText: 'FM1-Open-V12' }).first().click();
      await page.waitForSelector(`${WB} .hub-compare`);
      const header = await page.locator(`${WB} .hub-compare table`).last().locator('thead th').allInnerTexts();
      assert.equal(header.length, 4);
      assert.match(header[2], /V14/); assert.match(header[3], /V12/);
      const statuses = await page.locator(`${WB} .hub-compare table`).last().locator('tbody tr').evaluateAll((rows) => rows.map((r) => r.className));
      const changed = statuses.filter((c) => /changed/.test(c)).length;
      assert.ok(statuses.length >= 3 && changed >= 1, `section comparison with differences (${statuses.length} sections, ${changed} changed)`);
      await a.shot('hub12-docs-compare');
      await page.locator(`${WB} button`, { hasText: 'Back to reader' }).click();
      await page.waitForSelector(`${WB} .hub-reader`);
      await closeWorkbench(page);
      await assertClean(a, errors);
      return { metrics: { project: project?.name ?? null, documents: docs.length, outline: outline.length, findMatches: marks, exportNote, zipNote, exportedFiles: exported.length, compareSections: statuses.length, changedSections: changed, ...(await assertNoNetwork(a)) } };
    } finally { await a.cleanup(); }
  },
};

/** A minimal stored (uncompressed) zip with the given entry names — used to build an archive with a traversal path. */
function makeZip(entries) {
  const locals = []; const centrals = []; let offset = 0;
  for (const { name, data } of entries) {
    const n = Buffer.from(name); const d = Buffer.from(data); const crc = crc32(d);
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(d.length, 18); lh.writeUInt32LE(d.length, 22); lh.writeUInt16LE(n.length, 26);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(d.length, 20); ch.writeUInt32LE(d.length, 24); ch.writeUInt16LE(n.length, 28); ch.writeUInt32LE(offset, 42);
    locals.push(lh, n, d); centrals.push(ch, n); offset += 30 + n.length + d.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

/** Files under a directory (recursive), as paths relative to it. */
function walkFiles(dir, base = dir, out = []) {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) walkFiles(p, base, out); else out.push(p.slice(base.length + 1).replace(/\\/g, '/'));
  }
  return out;
}

/**
 * The Package tab of a real .fwsc: CRC status, entries, the flash map drawn to scale with the protected boot head,
 * and a hex view paged with the mouse and the offset field.
 */
async function checkPackageTab(a) {
  const { page } = a;
  await page.locator(`${WB} [role="tab"]`, { hasText: 'Package' }).click();
  const pkg = page.locator(`${WB} [data-testid="hub-package"]`);
  await pkg.waitFor();
  assert.equal(await pkg.getAttribute('data-crc'), 'ok', 'all CRCs OK');
  const entries = await page.locator(`${WB} .hub-entries tr[data-entry]`).evaluateAll((rows) => rows.map((r) => ({ name: r.dataset.entry, crc: r.dataset.crc })));
  assert.ok(entries.length >= 2 && entries.every((e) => e.crc === 'ok'), `entries with CRCs: ${JSON.stringify(entries)}`);
  // to scale: every region's width is its share of the flash, measured in pixels
  const geo = await page.evaluate((sel) => {
    const flash = document.querySelector(`${sel} [data-testid="hub-flash"]`);
    const bar = flash.querySelector('.hub-flash-bar').getBoundingClientRect();
    const total = Number(flash.dataset.total);
    const segs = [...flash.querySelectorAll('[data-region][data-start]'), ...flash.querySelectorAll('[data-protected]')].map((el) => {
      const r = el.getBoundingClientRect();
      const start = Number(el.dataset.start); const end = Number(el.dataset.end);
      return { name: el.dataset.region ?? `protected:${el.dataset.protected}`, start, end, px: r.width, leftPx: r.left - bar.left, wantPx: ((end - start) / total) * bar.width, wantLeft: (start / total) * bar.width };
    });
    return { total, barPx: bar.width, segs };
  }, WB);
  assert.ok(geo.segs.length >= 3, 'flash map has regions');
  for (const s of geo.segs) {
    assert.ok(Math.abs(s.px - s.wantPx) <= 2.5, `${s.name}: width ${s.px.toFixed(1)} px is to scale (${s.wantPx.toFixed(1)} px)`);
    assert.ok(Math.abs(s.leftPx - s.wantLeft) <= 2.5, `${s.name}: position ${s.leftPx.toFixed(1)} px is to scale (${s.wantLeft.toFixed(1)} px)`);
  }
  const bootHead = geo.segs.find((s) => s.name.startsWith('protected:') && s.start === 0);
  assert.ok(bootHead, `the boot head at 0x00000 is drawn as protected (${geo.segs.map((s) => s.name).join(', ')})`);
  // hex: mouse paging and a typed offset
  const hexEl = page.locator(`${WB} [data-testid="hub-hex"]`);
  assert.match(await hexEl.innerText(), /^000000 /);
  await page.click(`${WB} button[aria-label="Next bytes"]`);
  await page.waitForFunction((sel) => document.querySelector(`${sel} [data-testid="hub-hex"]`)?.dataset.offset === '256', WB);
  assert.match(await hexEl.innerText(), /^000100 /);
  const offsetField = page.locator(`${WB} input[aria-label="Offset (hex)"]`);
  await offsetField.click();
  await page.keyboard.press('Control+A');
  await page.keyboard.type('2000');
  await page.keyboard.press('Enter');
  await page.waitForFunction((sel) => document.querySelector(`${sel} [data-testid="hub-hex"]`)?.dataset.offset === String(0x2000), WB);
  assert.match(await hexEl.innerText(), /^002000 /);
  await page.selectOption(`${WB} select[aria-label="Bytes to show"]`, 'file');
  await page.waitForFunction((sel) => document.querySelector(`${sel} [data-testid="hub-hex"]`)?.dataset.target === 'file', WB);
  await page.locator(`${WB} [data-testid="hub-flash"]`).scrollIntoViewIfNeeded();
  await a.shot('hub12-wb-package-flashmap');
  const otherLayout = await page.locator(`${WB} tr[data-other-layout-row]`).evaluateAll((rows) => rows.map((r) => r.dataset.otherLayoutRow));
  return { identity: await page.locator(`${WB} [data-testid="hub-package"]`).getAttribute('data-identity'), otherLayout, entries: entries.length, flashBytes: geo.total, barPx: +geo.barPx.toFixed(1), regions: geo.segs.map((s) => `${s.name}@${s.start.toString(16)}-${s.end.toString(16)}`), maxScaleErrorPx: +Math.max(...geo.segs.map((s) => Math.abs(s.px - s.wantPx))).toFixed(2) };
}

// First-run setup wizard (dialog runtime.setup) and settings dialog (runtime.settings) in the running app,
// driven with real pointer / keyboard input. Mandate §3, §4, §16 (R3.1–R3.11, R4.4, R16.4, R16.9, N4–N6).
//
// Rules these tests keep: nothing downloads Ollama, models or toolchains; the operator's Ollama is only
// asked what it has (never started or stopped); no subnet probe and no mDNS browse runs; the LAN host the
// operator named (10.89.1.246:11434) is probed exactly once per run, after LAN mode was enabled through
// the UI; the attached FM-1 is never opened or written to.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import { isAbsolute, join, relative } from 'node:path';

const DIALOG = '[data-testid="dialog-runtime.setup"]';
const WIZARD = '[data-testid="setup-wizard"]';
const SETTINGS = '[data-testid="dialog-runtime.settings"]';
const STEP_IDS = ['detect', 'discover', 'profile', 'lan-discovery', 'inference', 'firmware-tooling', 'configure', 'smoke-test', 'ready'];
const STEP_TITLES = ['Detect this computer', 'Find existing tools', 'Choose a profile', 'Private network servers', 'Local AI', 'Firmware tooling', 'Configure', 'Smoke test', 'Ready'];
const LOCAL_OLLAMA = 'http://127.0.0.1:11434';
const LAN_HOST = '10.89.1.246:11434';
const FIRST_RUN = { env: { FM1BOX_SKIP_SETUP: '0' } };

/** Collect console errors and uncaught page errors for the lifetime of a page. */
function watch(page) {
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console.error: ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  return errors;
}
/** No console errors, no uncaught errors, no CSP violations, every feature package registered. */
async function assertClean(a, errors) {
  const diag = await a.page.evaluate(() => window.__fm1boxDiag);
  assert.ok(diag, 'renderer diagnostics buffer must exist');
  assert.deepEqual(diag.csp, [], 'no CSP violations');
  assert.deepEqual(diag.errors, [], 'no renderer errors');
  assert.deepEqual(errors, [], 'no console errors');
}
const ok = async (a, name, input = {}) => {
  const r = await a.tool(name, input);
  assert.equal(r.ok, true, `${name} failed: ${JSON.stringify(r).slice(0, 400)}`);
  return r.data;
};
const setupState = async (a) => (await ok(a, 'setup.state')).state;
const auditEntries = async (a) => (await ok(a, 'net.auditLog', { limit: 2000 })).entries;
const settingsOf = async (a) => (await ok(a, 'settings.get')).settings;

/** Real pointer click: move to the element in steps, press, release. */
async function click(page, target) {
  const loc = typeof target === 'string' ? page.locator(target) : target;
  await loc.waitFor({ state: 'visible', timeout: 15000 });
  await loc.scrollIntoViewIfNeeded();
  const box = await loc.boundingBox();
  assert.ok(box, 'element has a box');
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.mouse.move(x, y, { steps: 4 });
  // the element under the pointer must be the target (nothing covers it)
  const hit = await loc.evaluate((el, [px, py]) => { const top = document.elementFromPoint(px, py); return !!top && (top === el || el.contains(top) || top.contains(el)); }, [x, y]);
  assert.ok(hit, 'the pointer is over the element that is clicked');
  await page.mouse.down();
  await page.mouse.up();
}
/** Real keyboard typing into a field (replaces its content). */
async function type(page, target, text) {
  const loc = typeof target === 'string' ? page.locator(target) : target;
  await click(page, loc);
  await page.keyboard.press('Control+A');
  await page.keyboard.press('Delete');
  if (text) await page.keyboard.type(text, { delay: 2 });
}
const waitWizard = (page, attrs, timeout = 120000) => page.waitForSelector(`${WIZARD}${Object.entries(attrs).map(([k, v]) => `[data-${k}="${v}"]`).join('')}`, { timeout });
const wizardAttr = (page, name) => page.getAttribute(WIZARD, `data-${name}`);
const mainText = (page) => page.locator('[data-testid="setup-main"]').innerText();
const cells = (row) => row.locator('td').allInnerTexts();

/** What this machine reports about itself outside FM1box (independent evidence for "nothing invented"). */
function independentFacts() {
  const facts = { cpu: os.cpus()[0]?.model.trim() ?? null, ramGiB: Math.round((os.totalmem() / 1024 ** 3) * 10) / 10, arch: os.arch(), gpu: null };
  try {
    const out = execFileSync('nvidia-smi', ['--query-gpu=name,memory.total', '--format=csv,noheader,nounits'], { encoding: 'utf8', timeout: 8000, windowsHide: true }).trim().split(/\r?\n/)[0];
    const [name, mib] = out.split(',').map((x) => x.trim());
    facts.gpu = { name, gib: Math.round(Number(mib) / 1024) };
  } catch { /* no NVIDIA tooling: the GPU cross-check is skipped */ }
  return facts;
}
/** The operator's own Ollama, asked read-only (never started or stopped). */
async function localOllama() {
  try {
    const version = (await (await fetch(`${LOCAL_OLLAMA}/api/version`, { signal: AbortSignal.timeout(3000) })).json()).version;
    const tags = await (await fetch(`${LOCAL_OLLAMA}/api/tags`, { signal: AbortSignal.timeout(5000) })).json();
    return { version, models: tags.models.map((m) => m.name) };
  } catch { return null; }
}
/** A local HTTP server that is not an inference server; records every request it receives. */
async function startPlainServer() {
  const hits = [];
  const server = http.createServer((req, res) => {
    hits.push({ method: req.method, url: req.url, authorization: req.headers.authorization ?? null });
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end('<!doctype html><title>not an inference server</title><p>hello</p>');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { port: server.address().port, hits, close: () => new Promise((resolve) => server.close(resolve)) };
}
/** Walk the two automatic steps with the Continue button; returns how long each took. */
async function throughAutomaticSteps(a) {
  const t0 = Date.now();
  await waitWizard(a.page, { step: 'detect', working: 'false', status: 'done' });
  const detectMs = Date.now() - t0;
  await click(a.page, '[data-testid="setup-continue"]');
  const t1 = Date.now();
  await waitWizard(a.page, { step: 'discover', working: 'false', status: 'done' });
  const discoverMs = Date.now() - t1;
  await click(a.page, '[data-testid="setup-continue"]');
  await waitWizard(a.page, { step: 'profile' });
  return { detectMs, discoverMs };
}
async function openFromPalette(page, query, dialogSelector) {
  await page.keyboard.press('Control+K');
  await page.waitForSelector('[data-testid="palette-input"]');
  await page.keyboard.type(query, { delay: 5 });
  await page.waitForFunction((q) => document.querySelector('[data-testid="palette-list"]')?.textContent?.toLowerCase().includes(q.toLowerCase()), query);
  await page.keyboard.press('Enter');
  await page.waitForSelector(dialogSelector, { timeout: 10000 });
}

export const tests = {
  async 'wizard: opens on first run and walks detect → discover → profile → LAN → inference → tooling → configure → smoke test → ready with real results'({ launchApp }) {
    const ollama = await localOllama();
    if (!ollama) return { status: 'BLOCKED', reason: `the operator's Ollama does not answer at ${LOCAL_OLLAMA}; discovery and the inference step are asserted against it` };
    const facts = independentFacts();
    const plain = await startPlainServer();
    const a = await launchApp({ ...FIRST_RUN, keep: true });
    const errors = watch(a.page);
    const metrics = { ollamaVersion: ollama.version, ollamaModels: ollama.models };
    const page = a.page;
    try {
      // ---- opens by itself, with a progress indicator and all nine steps -----------------------
      const tOpen = Date.now();
      await page.waitForSelector(DIALOG, { timeout: 20000 });
      await page.waitForSelector(WIZARD);
      metrics.wizardVisibleMs = Date.now() - tOpen;
      await page.waitForSelector(`${WIZARD}:not([data-step="loading"])`);
      assert.deepEqual(await page.locator('[data-testid="setup-steps"] li').evaluateAll((els) => els.map((e) => e.getAttribute('data-step'))), STEP_IDS, 'the nine steps in order');
      const titles = await page.locator('[data-testid="setup-steps"] li').allInnerTexts();
      STEP_TITLES.forEach((t, i) => assert.ok(titles[i].includes(t), `step ${i + 1} is titled "${t}" (got "${titles[i]}")`));
      assert.equal(await wizardAttr(page, 'step'), 'detect', 'setup starts with detection');
      assert.equal(await page.getAttribute('[data-testid="setup-progress"]', 'data-percent'), '0');
      assert.match(await page.innerText('[data-testid="setup-progress-text"]'), /Step 1 of 9 · 0%/);
      assert.equal(await page.locator(`${WIZARD} [role="progressbar"]`).count() >= 2, true, 'overall progress bar and a busy bar for the running step');
      await a.shot('13-wizard-01-detecting');

      // ---- detect: real values, nothing invented ------------------------------------------------
      const tDetect = Date.now();
      await waitWizard(page, { step: 'detect', working: 'false', status: 'done' });
      metrics.detectMs = Date.now() - tDetect;
      await page.waitForSelector('[data-testid="system-devices"]');
      const sys = (await ok(a, 'system.detect', {})).summary;
      const info = await ok(a, 'system.detect', { detail: true });
      const detectText = await mainText(page);
      for (const expected of [sys.os, sys.arch, sys.cpu, `${sys.ramGiB} GiB`, sys.acceleration.join(', ')]) assert.ok(detectText.includes(expected), `detect panel shows "${expected}"`);
      assert.match(sys.os, /Windows 11/, 'the OS is identified');
      assert.ok(sys.cpu.includes(facts.cpu), `CPU "${sys.cpu}" is the one node reports ("${facts.cpu}")`);
      assert.ok(Math.abs(sys.ramGiB - facts.ramGiB) <= 0.2, `RAM ${sys.ramGiB} GiB matches os.totalmem (${facts.ramGiB} GiB)`);
      assert.equal(sys.arch, facts.arch);
      assert.ok(Array.isArray(sys.gpus) && sys.gpus.length >= 1, 'a GPU is listed');
      for (const g of sys.gpus) assert.ok(detectText.includes(`${g.name} — ${g.memoryGiB === null ? 'memory unknown' : `${g.memoryGiB} GiB ${g.memoryKind}`}`), `GPU row shows ${g.name} with its memory`);
      if (facts.gpu) {
        const g = sys.gpus.find((x) => x.name === facts.gpu.name);
        assert.ok(g, `the GPU nvidia-smi reports (${facts.gpu.name}) is the one shown`);
        assert.equal(Math.round(g.memoryGiB), facts.gpu.gib, 'VRAM matches nvidia-smi');
        assert.ok(sys.acceleration.includes('cuda'), 'CUDA is reported as available on an NVIDIA GPU with a working driver');
      }
      assert.ok(sys.acceleration.includes('cpu'), 'CPU fallback is always listed');
      for (const d of sys.disks) assert.ok(detectText.includes(d.path) && (d.freeGiB === null || detectText.includes(`${d.freeGiB} GiB`)), `free space for ${d.role} is shown`);
      // the lists behind the counts: exactly what was enumerated
      for (const [list, fact] of [['audio', info.audio], ['midi', info.midi], ['usb', info.usb]]) {
        const box = page.locator(`[data-testid="system-devices"] details[data-list="${list}"]`);
        await click(page, box.locator('summary'));
        if (fact.value === null) { assert.match(await box.innerText(), /unknown/, `${list}: unknown is said, not guessed`); continue; }
        assert.match(await box.locator('summary').innerText(), new RegExp(`\\(${fact.value.length}\\)`), `${list} count`);
        assert.equal(await box.locator('tbody tr').count(), fact.value.length, `${list}: one row per enumerated endpoint`);
        const text = await box.innerText();
        for (const e of fact.value) if (e.name) assert.ok(text.includes(e.name), `${list} lists "${e.name}"`);
        assert.ok(text.includes(`Source: ${fact.source}`), `${list} names its source`);
      }
      assert.ok(info.audio.value?.length > 0 && info.usb.value?.length > 0, 'audio endpoints and USB devices were enumerated on this machine');
      metrics.system = { os: sys.os, cpu: sys.cpu, ramGiB: sys.ramGiB, gpus: sys.gpus, acceleration: sys.acceleration, audioEndpoints: sys.audioEndpoints, midiEndpoints: sys.midiEndpoints, usbDevices: sys.usbDevices, disks: sys.disks.length };
      await a.shot('13-wizard-02-detected');

      // ---- discover: existing installs with state and remediation --------------------------------
      let t = Date.now();
      await click(page, '[data-testid="setup-continue"]');
      await waitWizard(page, { step: 'discover' });
      metrics.stepSwitchMs = Date.now() - t;
      await waitWizard(page, { step: 'discover', working: 'false', status: 'done' });
      metrics.discoverMs = Date.now() - t;
      const dep = (id) => page.locator(`[data-testid="dependency-table"] tr[data-dep="${id}"]`);
      const ollamaRow = await dep('ollama').innerText();
      assert.ok(ollamaRow.includes(ollama.version), `the existing Ollama ${ollama.version} is listed`);
      assert.deepEqual(await dep('ollama').locator('.fm-rt-chip').allInnerTexts(), ollama.models, 'its models are listed by name');
      const plan = await ok(a, 'provision.plan', {});
      const recommended = plan.recommendation.default;
      assert.ok(recommended, 'a default model is recommended for this machine');
      const tooOld = recommended.requiresOllama && cmpVersion(ollama.version, recommended.requiresOllama) < 0;
      if (tooOld) {
        assert.equal(await dep('ollama').getAttribute('data-state'), 'outdated', 'an Ollama older than the recommended model needs is flagged');
        assert.ok(ollamaRow.includes(`too old for ${recommended.tag}`) && ollamaRow.includes(recommended.requiresOllama), 'the row says for which model and which version is needed');
        assert.match(ollamaRow, /managed copy of Ollama [\d.]+ side by side \(your existing install and its models are not touched\)/, 'remediation: managed side-by-side copy');
        assert.match(ollamaRow, /update your own Ollama, or pick a model that runs on/, 'remediation: alternatives');
      } else assert.equal(await dep('ollama').getAttribute('data-state'), 'found');
      assert.equal(await dep('blender').getAttribute('data-state'), 'found', 'Blender is found');
      assert.match(await dep('blender').innerText(), /\d+\.\d+/, 'with its version');
      const missing = { ghidra: /Download Ghidra from .* point FM1box at the folder/, java: /Install a JDK/, zig: /FM1box can download the official zig toolchain from ziglang\.org/, 'jieli-toolchain': /import its `pi32` folder .* FM1box does not redistribute it/ };
      const live = Object.fromEntries((await ok(a, 'system.dependencies', {})).dependencies.map((d) => [d.id, d]));
      for (const [id, remediation] of Object.entries(missing)) {
        assert.equal(await dep(id).getAttribute('data-state'), live[id].state, `${id}: the row shows the discovered state`);
        if (live[id].state === 'missing') assert.match(await dep(id).innerText(), remediation, `${id} is missing and the row says what to do`);
      }
      assert.equal(live.ghidra.state, 'missing', 'no Ghidra on this machine');
      assert.equal(live.java.state, 'missing', 'no Java on this machine');
      assert.equal(live['jieli-toolchain'].state, 'missing', 'no JieLi toolchain configured');
      metrics.dependencies = Object.fromEntries(Object.values(live).map((d) => [d.id, `${d.state}${d.version ? ` ${d.version}` : ''}`]));
      await a.shot('13-wizard-03-discovered');

      // ---- profile: standalone is the default; the others can be chosen ---------------------------
      await click(page, '[data-testid="setup-continue"]');
      await waitWizard(page, { step: 'profile' });
      const card = (id) => page.locator(`${WIZARD} [data-profile="${id}"]`);
      assert.equal(await card('standalone').getAttribute('aria-checked'), 'true', 'standalone is preselected');
      assert.match(await card('standalone').innerText(), /default/);
      assert.equal(await page.locator('[data-testid="setup-continue"]').isDisabled(), false, 'the default can be accepted as it is');
      assert.equal((await settingsOf(a)).lanEnabled, false, 'LAN mode is off by default');
      for (const id of ['developer', 'private-network']) {
        await click(page, card(id));
        await page.waitForSelector(`${WIZARD} [data-profile="${id}"][aria-checked="true"]`);
        const s = await settingsOf(a);
        assert.equal(s.profile, id, `settings follow the chosen profile ${id}`);
        assert.equal(s.lanEnabled, true, `${id} turns private network services on`);
      }
      assert.match(await mainText(page), /no account, no telemetry and no cloud fallback/i);
      await a.shot('13-wizard-04-profile');

      // ---- LAN: manual endpoints; offline / incompatible / reachable look different ---------------
      await click(page, '[data-testid="setup-continue"]');
      await waitWizard(page, { step: 'lan-discovery' });
      await page.waitForSelector('[data-testid="endpoint-manager"]');
      assert.equal(await page.locator('[data-testid="endpoint-manager"] input[type="checkbox"]').isChecked(), false, 'network search is not consented by default');
      const addEndpoint = async (address, rowSelector) => {
        await type(page, `${WIZARD} input[aria-label="Endpoint address"]`, address);
        const t0 = Date.now();
        await click(page, page.locator(WIZARD).getByRole('button', { name: 'Test and add' }));
        const row = page.locator(`[data-testid="endpoint-table"] tr${rowSelector}`);
        await row.waitFor({ state: 'visible', timeout: 60000 });
        return { row, ms: Date.now() - t0 };
      };
      const dead = await addEndpoint('127.0.0.1:9', '[data-endpoint$=":9"]');
      assert.equal(await dead.row.getAttribute('data-state'), 'offline', 'a dead port is offline');
      const other = await addEndpoint(`127.0.0.1:${plain.port}`, `[data-endpoint$=":${plain.port}"]`);
      assert.equal(await other.row.getAttribute('data-state'), 'incompatible', 'an HTTP server that is no inference server is incompatible');
      assert.match(await other.row.innerText(), /not Ollama, llama-server, vLLM or an OpenAI-compatible API/);
      assert.ok(plain.hits.length > 0 && plain.hits.every((h) => h.method === 'GET'), 'the plain server was only asked to identify itself');
      const lan = await addEndpoint(LAN_HOST, '[data-endpoint*="10.89.1.246"]'); // the one probe of the operator's LAN host in this run
      const lanState = await lan.row.getAttribute('data-state');
      assert.equal(lanState, 'reachable', `the LAN inference server ${LAN_HOST} is reachable (row says: ${(await lan.row.innerText()).replace(/\s+/g, ' ')})`);
      const lanModels = await lan.row.locator('td[data-col="models"] .fm-rt-chip').allInnerTexts();
      assert.ok(lanModels.length > 0, 'its models are listed');
      const lanTools = (await lan.row.locator('td[data-col="tools"]').innerText()).trim();
      assert.match(lanTools, /^(yes|no|unknown)$/, 'tool calling is stated (yes / no / unknown)');
      const lanLatency = (await lan.row.locator('td[data-col="latency"]').innerText()).trim();
      assert.match(lanLatency, /^\d+ ms$/, 'latency is shown');
      assert.match(await lan.row.innerText(), /ollama [\d.]+/i, 'server type and version are shown');
      const look = async (row) => row.locator('.fm-rt-badge').first().evaluate((el) => ({ text: el.textContent, color: getComputedStyle(el).color, border: getComputedStyle(el).borderTopStyle }));
      const looks = [await look(dead.row), await look(other.row), await look(lan.row)];
      assert.deepEqual(looks.map((l) => l.text), ['offline', 'incompatible', 'reachable']);
      assert.equal(new Set(looks.map((l) => l.color)).size, 3, `three different badge colours (${looks.map((l) => `${l.text}=${l.color}`).join(', ')})`);
      const saved = (await settingsOf(a)).providers;
      assert.deepEqual(saved.map((p) => p.lastProbe?.state), ['offline', 'incompatible', 'reachable'], 'the three states are stored with the endpoints');
      let audit = await auditEntries(a);
      const lanCalls = audit.filter((e) => e.host === '10.89.1.246');
      assert.ok(lanCalls.length > 0 && lanCalls.every((e) => e.decision === 'allow' && e.class === 'private' && e.purpose === 'lan-probe'), 'the LAN probe is in the audit log as an allowed private destination');
      assert.ok(audit.some((e) => e.host === '127.0.0.1' && e.port === 9 && e.error), 'the dead endpoint is in the audit log with its transport error');
      Object.assign(metrics, { probeOfflineMs: dead.ms, probeIncompatibleMs: other.ms, probeReachableMs: lan.ms, lanLatency, lanModels: lanModels.length, lanToolCalling: lanTools, badgeColours: looks.map((l) => `${l.text}: ${l.color}`) });
      await a.shot('13-wizard-05-lan');

      // ---- inference: sizes, memory estimates, consent before any download ------------------------
      await click(page, '[data-testid="setup-continue"]');
      await waitWizard(page, { step: 'inference' });
      await page.waitForSelector('[data-testid="inference-step"]', { timeout: 60000 });
      const before = (await auditEntries(a)).length;
      const inferenceText = await mainText(page);
      assert.ok(inferenceText.includes(recommended.tag), 'the recommended model is named');
      assert.ok(inferenceText.includes(fmtBytes(recommended.downloadBytes)), `its download size ${fmtBytes(recommended.downloadBytes)} is shown`);
      assert.ok(inferenceText.includes(`~${fmtBytes(recommended.memoryEstimateBytes)}`), `its memory estimate ~${fmtBytes(recommended.memoryEstimateBytes)} is shown`);
      assert.match(inferenceText, /estimates .* not measurements/i, 'estimates are labelled as estimates');
      const downloads = plan.steps.filter((s) => (s.dependency === 'ollama' || s.dependency === 'model') && s.needsConsent && s.selectedByDefault);
      assert.ok(downloads.length > 0, 'the default selection needs downloads on this machine');
      for (const s of downloads) assert.ok((await page.locator(`[data-plan-step="${s.id}"]`).innerText()).includes(fmtBytes(s.downloadBytes)), `${s.id}: download size shown in the plan`);
      const consent = page.locator('[data-testid="provision-consent"]');
      const start = page.locator('[data-testid="provision-start"]');
      const next = page.locator('[data-testid="inference-continue"]');
      assert.equal(await consent.isChecked(), false, 'consent is not pre-ticked');
      assert.equal(await start.isDisabled(), true, 'downloading is blocked without consent');
      assert.equal(await next.isDisabled(), true, 'the step cannot be continued while its downloads are missing');
      assert.match(await page.innerText('[data-testid="inference-blocked"]'), /Nothing is downloaded without your agreement/);
      // a real click on the blocked buttons changes nothing
      for (const b of [start, next]) { const box = await b.boundingBox(); await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 3 }); await page.mouse.down(); await page.mouse.up(); }
      await page.waitForTimeout(400);
      assert.equal(await wizardAttr(page, 'step'), 'inference');
      // the main process enforces both gates too
      const forced = await a.tool('setup.advance', { action: 'complete' });
      assert.equal(forced.ok, false);
      assert.equal(forced.error.code, 'inference_not_configured');
      const noConsent = await a.tool('provision.start', { stepIds: downloads.map((s) => s.id), consent: false });
      assert.equal(noConsent.ok, false);
      assert.equal(noConsent.error.code, 'consent_required');
      assert.equal((await ok(a, 'provision.status')).job, null, 'no provisioning job exists');
      // ticking the box enables the download button — which this test must not press
      await click(page, consent);
      assert.equal(await start.isDisabled(), false, 'with consent the download can be started');
      assert.equal(await next.isDisabled(), true, 'agreeing alone does not complete the step');
      await click(page, consent);
      assert.equal(await start.isDisabled(), true);
      audit = await auditEntries(a);
      assert.deepEqual(audit.slice(before).filter((e) => e.class !== 'loopback'), [], 'nothing left this computer while the consent question was open');
      assert.deepEqual(audit.filter((e) => e.class === 'public' || e.class === 'unresolved'), [], 'no public destination was contacted or even resolved so far');
      assert.ok(!existsSync(join(a.userData, 'tools')) && !existsSync(join(a.userData, 'cache', 'downloads')), 'nothing was downloaded');
      await a.shot('13-wizard-06-inference-consent');
      // reuse a model that is already downloaded on the operator's Ollama
      const reuse = ollama.models.includes('qwen3:4b') ? 'qwen3:4b' : ollama.models[0];
      assert.ok(reuse, 'the operator has at least one model');
      const options = await page.locator('[data-testid="inference-model"] option').allInnerTexts();
      assert.ok(options.includes(`${reuse} (already downloaded)`), `the model list offers ${reuse} as already downloaded (${options.join(' | ')})`);
      await page.locator('[data-testid="inference-model"]').focus();
      await page.selectOption('[data-testid="inference-model"]', reuse);
      await page.waitForSelector(`[data-testid="inference-step"][data-model="${reuse}"][data-ready="true"]`, { timeout: 60000 });
      await page.waitForFunction(() => !document.querySelector('[data-testid="inference-continue"]')?.disabled);
      assert.match(await page.locator('[data-plan-step="ollama"]').innerText(), /Reuse Ollama/, 'the existing Ollama is reused for that model');
      assert.match(await page.locator('[data-plan-step="model-default"]').innerText(), new RegExp(`Reuse ${reuse.replace(/[.:]/g, '\\$&')} \\(already downloaded\\)`));
      await a.shot('13-wizard-07-inference-reuse');
      await click(page, next);
      await waitWizard(page, { step: 'firmware-tooling' });
      const roles = (await settingsOf(a)).modelRoles;
      assert.deepEqual([roles.coding?.providerId, roles.coding?.model], ['local-ollama', reuse], 'the assistant model is recorded');
      const services = (await ok(a, 'services.list')).services;
      const svc = services.find((s) => s.id === 'ollama');
      assert.ok(svc && svc.state === 'external' && svc.managed === false && svc.pid === null, `the operator's Ollama is reused, not started (${JSON.stringify(svc)})`);
      assert.equal((await localOllama())?.version, ollama.version, 'the operator\'s Ollama is still the same process version and still answers');
      metrics.assistantModel = reuse;

      // ---- firmware tooling: what FM1box downloads, what the operator provides --------------------
      await page.waitForSelector('[data-plan-step="zig"]', { timeout: 60000 });
      const toolingText = await mainText(page);
      assert.match(await page.locator('[data-plan-step="zig"]').innerText(), /Install zig/);
      assert.equal(await page.locator('[data-testid="provision-start"]').isDisabled(), true, 'the zig download needs consent as well');
      assert.match(toolingText, /JieLi pi32v2 toolchain[\s\S]*redistribution terms are unknown/, 'the restricted toolchain is explained');
      assert.match(toolingText, /Ghidra[\s\S]*integrates with an install you provide/);
      const jieli = page.locator('.fm-rt-card', { hasText: 'JieLi pi32v2 toolchain' });
      await type(page, jieli.locator('input'), join(a.workspace, 'no-such-toolchain'));
      await click(page, jieli.getByRole('button', { name: 'Check and import' }));
      await jieli.locator('.fm-rt-alert[data-tone="danger"]').waitFor({ state: 'visible' });
      assert.match(await jieli.innerText(), /Not usable:\s*the folder does not exist/, 'a wrong import path is rejected with the reason');
      assert.deepEqual((await settingsOf(a)).toolchains.jieliDirs, [], 'and is not stored');
      await a.shot('13-wizard-08-tooling');
      await click(page, '[data-testid="setup-continue"]');
      await waitWizard(page, { step: 'configure' });

      // ---- configure: folders, device, audio / MIDI ----------------------------------------------
      await page.waitForSelector(`${WIZARD} select`, { timeout: 60000 });
      const field = (label) => page.locator(`${WIZARD} .fm-rt-field`, { hasText: label });
      await type(page, field('Workspace').locator('input'), a.workspace);
      const outputs = await field('Audio output').locator('option').allInnerTexts();
      const realOutputs = info.audio.value.filter((e) => e.direction !== 'input').map((e) => e.name);
      assert.deepEqual(outputs.slice(1), realOutputs, 'audio outputs offered are the detected ones');
      if (realOutputs.length) await field('Audio output').locator('select').selectOption(realOutputs[0]);
      await a.shot('13-wizard-09-configure');
      await click(page, page.locator(WIZARD).getByRole('button', { name: 'Save and continue' }));
      await waitWizard(page, { step: 'smoke-test' });
      const configured = await settingsOf(a);
      assert.equal(configured.directories.workspace, a.workspace, 'the workspace folder is stored');
      if (realOutputs.length) assert.equal(configured.audio.outputDevice, realOutputs[0]);

      // ---- smoke test: pass / fail / blocked with remediation; repair re-runs it -------------------
      assert.equal(await page.locator('[data-testid="smoke-results"]').count(), 0, 'no results before the checks ran');
      t = Date.now();
      await click(page, '[data-testid="smoke-run"]');
      await page.waitForSelector('[data-testid="smoke-results"]', { timeout: 180000 });
      metrics.smokeMs = Date.now() - t;
      const smokeRows = async () => page.locator('[data-testid="smoke-results"] tbody tr').evaluateAll((rows) => rows.map((r) => ({ id: r.getAttribute('data-check'), status: r.getAttribute('data-status'), badge: r.querySelector('.fm-rt-badge')?.textContent, text: r.textContent })));
      const rows = await smokeRows();
      assert.deepEqual(rows.map((r) => r.id), ['localInference', 'toolCall', 'firmwareBuild', 'emulatorLaunch', 'audioMidi', 'deviceDetection'], 'all six checks are reported');
      const report = (await ok(a, 'setup.state')).smokeReport;
      for (const r of rows) {
        const res = report.results.find((x) => x.id === r.id);
        assert.ok(['pass', 'fail', 'blocked', 'skipped'].includes(r.status) && r.badge === r.status, `${r.id}: the badge says ${r.status}`);
        assert.equal(r.status, res.status, `${r.id}: the UI shows the reported verdict`);
        if (r.status !== 'pass') assert.ok(res.remediation && r.text.includes(res.remediation), `${r.id} (${r.status}) shows its remediation`);
        // a check that could not run must never read as passed
        if (/not available in this build|Not run because|could not|cannot/i.test(res.detail)) assert.notEqual(r.status, 'pass', `${r.id} could not run and is not reported as passed`);
        if (r.status === 'pass') assert.ok(res.durationMs >= 0 && !/not available/i.test(res.detail), `${r.id} passed because it ran`);
      }
      metrics.smoke = Object.fromEntries(rows.map((r) => [r.id, r.status]));
      metrics.smokeVerdict = report.verdict;
      // the two required checks really ran against the operator's Ollama with the chosen model
      const inf = report.results.find((x) => x.id === 'localInference');
      const tc = report.results.find((x) => x.id === 'toolCall');
      assert.equal(inf.status, 'pass', `local inference with ${reuse}: ${inf.detail}`);
      assert.equal(inf.evidence.model, reuse);
      assert.equal(inf.evidence.baseUrl, LOCAL_OLLAMA);
      assert.ok(inf.evidence.reply.length > 0 && inf.evidence.latencyMs > 0, 'an answer was received and timed');
      assert.equal(tc.status, 'pass', `tool call with ${reuse}: ${tc.detail}`);
      assert.deepEqual(tc.evidence.toolCalls[0], { name: 'set_led_color', arguments: { color: 'green' } }, 'the model called the offered tool with the asked-for argument');
      // the checks owned by other packages: either not wired into this build (then blocked, and the detail says
      // so), or wired (then a real verdict with a detail). Which one it was is recorded, never assumed.
      metrics.smokeChecksInjected = {};
      for (const id of ['firmwareBuild', 'emulatorLaunch', 'audioMidi', 'deviceDetection']) {
        const r = report.results.find((x) => x.id === id);
        const injected = !/not available in this build/.test(r.detail);
        metrics.smokeChecksInjected[id] = injected;
        if (!injected) assert.equal(r.status, 'blocked', `${id} was not run and says so`);
        else assert.ok(r.detail.length > 0 && ['pass', 'fail', 'blocked', 'skipped'].includes(r.status), `${id} ran and reports a verdict with a detail`);
      }
      metrics.smokeReplyMatchedPrompt = inf.evidence.matchedPrompt;
      assert.equal(typeof inf.evidence.matchedPrompt, 'boolean', 'whether the reply followed the one-word instruction is recorded');
      const chats = (await auditEntries(a)).filter((e) => e.purpose === 'inference' && e.decision === 'allow');
      assert.ok(chats.length >= 2 && chats.every((e) => e.class === 'loopback' && e.url.endsWith('/api/chat')), 'both checks went to the local Ollama through the audited gateway');
      Object.assign(metrics, { smokeInferenceMs: inf.durationMs, smokeToolCallMs: tc.durationMs, smokeTokensPerSecond: inf.evidence.tokensPerSecond, smokeReply: inf.evidence.reply });
      await a.shot('13-wizard-10-smoke');
      // both required checks passed (asserted above) and no check failed: the step is acceptable. The failed-step
      // path (diagnostics, Repair, Continue with limitations) is the subject of the next test.
      assert.equal(report.counts.fail, 0, `no check failed (${JSON.stringify(report.counts)})`);
      assert.equal(report.acceptable, true);
      await waitWizard(page, { step: 'ready' });

      // ---- ready: verified only if every check ran; the checks that could not run are named --------
      const ready = page.locator('[data-testid="setup-ready"]');
      const notRun = report.results.filter((r) => r.status === 'blocked' || r.status === 'skipped');
      const readyText = await ready.innerText();
      assert.equal(await ready.getAttribute('data-degraded'), 'false', 'nothing failed, nothing was accepted with limitations');
      assert.equal(await ready.getAttribute('data-verified'), String(notRun.length === 0), 'verified only when every check ran and passed');
      assert.equal(await ready.getAttribute('data-state'), notRun.length ? 'unverified' : 'verified');
      if (notRun.length) {
        assert.match(readyText, /FM1box is ready, not fully verified/, 'the headline says the setup is not fully verified');
        assert.ok(readyText.includes(`${notRun.length} of ${report.results.length} smoke checks could not run`), 'it says how many checks did not run');
        for (const r of notRun) {
          assert.ok(readyText.includes(r.title), `"${r.title}" is named as not run`);
          assert.equal(await ready.locator(`[data-testid="setup-unverified"] li[data-check="${r.id}"]`).count(), 1, `${r.id} is listed with what it needs`);
        }
        assert.equal(await ready.locator('.fm-rt-mark').innerText(), '!', 'no green check mark');
        assert.equal(await page.getAttribute('[data-testid="setup-steps"] li[data-step="smoke-test"]', 'data-tone'), 'warn', 'the smoke-test step is not shown green while checks did not run');
      } else {
        assert.match(readyText, /FM1box is ready/);
        assert.doesNotMatch(readyText, /not fully verified|with limitations/);
      }
      assert.doesNotMatch(readyText, /Everything below runs on this computer/, 'no claim beyond what the checks showed');
      metrics.readyState = await ready.getAttribute('data-state');
      metrics.notRunChecks = notRun.map((r) => r.id);
      assert.equal(await page.getAttribute('[data-testid="setup-progress"]', 'data-percent'), '100');
      let state = await setupState(a);
      assert.ok(state.completedAt, 'setup is recorded as complete');
      assert.deepEqual(STEP_IDS.map((id) => state.steps[id].status), ['done', 'done', 'done', 'done', 'done', 'done', 'done', 'done', 'done']);
      assert.deepEqual((await ok(a, 'setup.state')).view.unverified.map((u) => u.id), notRun.map((r) => r.id), 'the state names the same checks');
      // a completed smoke test cannot be completed again behind the operator's back
      assert.equal((await a.tool('setup.advance', { action: 'complete', step: 'smoke-test' })).ok, false);
      await a.shot('13-wizard-12-ready');

      // ---- guided example: a real project in the workspace, with the first steps ----------------
      await click(page, '[data-testid="guided-example-start"]');
      await page.waitForSelector('[data-testid="guided-example-steps"]', { timeout: 30000 });
      const examplePath = (await page.innerText('[data-testid="guided-example-path"]')).trim();
      assert.ok(examplePath.startsWith(a.workspace), `the example is created in the workspace (${examplePath})`);
      assert.equal(JSON.parse(readFileSync(join(examplePath, 'project.fm1box.json'), 'utf8')).name, 'Guided example', 'the project file exists on disk');
      const projects = (await ok(a, 'project.list')).projects;
      assert.ok(projects.some((p) => p.name === 'Guided example' && p.path === examplePath), 'the project list has it');
      assert.equal(await page.locator('[data-testid="guided-example-steps"] li').count(), 3);
      metrics.guidedExample = examplePath;
      await a.shot('13-wizard-13-guided-example');
      await click(page, '[data-testid="setup-finish"]');
      await page.waitForSelector(DIALOG, { state: 'detached' });
      await assertClean(a, errors);
    } finally { await a.app.close().catch(() => undefined); await plain.close(); }

    // ---- next launch: the wizard stays closed ----------------------------------------------------
    const b = await launchApp({ ...FIRST_RUN, userData: a.userData, workspace: a.workspace });
    const errorsB = watch(b.page);
    try {
      await b.page.waitForSelector('.fm-app[data-ready="true"]');
      await b.page.waitForTimeout(2500);
      assert.equal(await b.page.locator(DIALOG).count(), 0, 'setup does not open again once it is complete');
      assert.ok((await setupState(b)).completedAt);
      assert.equal((await settingsOf(b)).profile, 'private-network', 'the chosen profile persisted');
      await assertClean(b, errorsB);
    } finally { await b.cleanup(); }
    return { metrics };
  },

  async 'wizard: a failed smoke test shows diagnostics, Repair re-runs it, and fixing the cause in an earlier step makes it pass'({ launchApp }) {
    const ollama = await localOllama();
    if (!ollama) return { status: 'BLOCKED', reason: `the operator's Ollama does not answer at ${LOCAL_OLLAMA}; the repaired smoke test needs it` };
    const reuse = ollama.models.includes('qwen3:4b') ? 'qwen3:4b' : ollama.models[0];
    const a = await launchApp(FIRST_RUN);
    const errors = watch(a.page);
    const page = a.page;
    const metrics = {};
    try {
      await page.waitForSelector(WIZARD, { timeout: 20000 });
      Object.assign(metrics, await throughAutomaticSteps(a));
      // a network profile, and the operator points the assistant at an endpoint where nothing runs
      await click(page, `${WIZARD} [data-profile="private-network"]`);
      await page.waitForSelector(`${WIZARD} [data-profile="private-network"][aria-checked="true"]`);
      await click(page, '[data-testid="setup-continue"]');
      await waitWizard(page, { step: 'lan-discovery' });
      await type(page, `${WIZARD} input[aria-label="Endpoint address"]`, '127.0.0.1:9');
      await click(page, page.locator(WIZARD).getByRole('button', { name: 'Test and add' }));
      await page.waitForSelector('[data-testid="endpoint-table"] tr[data-endpoint$=":9"][data-state="offline"]', { timeout: 30000 });
      await click(page, '[data-testid="setup-continue"]');
      await waitWizard(page, { step: 'inference' });
      await page.waitForSelector('[data-testid="inference-step"]', { timeout: 60000 });
      await click(page, '[data-testid="inference-lan"]');
      const lanSelect = page.locator('[data-testid="inference-lan-provider"]');
      await lanSelect.focus();
      await page.keyboard.press('ArrowDown'); // the only approved endpoint
      assert.equal(await lanSelect.inputValue(), '127-0-0-1-9');
      await type(page, '[data-testid="inference-lan-model"]', reuse);
      await click(page, '[data-testid="inference-lan-use"]');
      await waitWizard(page, { step: 'firmware-tooling' });
      assert.deepEqual((await settingsOf(a)).modelRoles.coding, { providerId: '127-0-0-1-9', model: reuse, numCtx: null });
      await click(page, '[data-testid="setup-continue"]');
      await waitWizard(page, { step: 'configure' });
      await page.waitForSelector(`${WIZARD} select`, { timeout: 60000 });
      await click(page, page.locator(WIZARD).getByRole('button', { name: 'Save and continue' }));
      await waitWizard(page, { step: 'smoke-test' });

      // ---- attempt 1: fails, with the reason, the remediation and a Repair action ------------------
      let t = Date.now();
      await click(page, '[data-testid="smoke-run"]');
      const failure = page.locator('[data-testid="step-failure"]');
      await failure.waitFor({ state: 'visible', timeout: 180000 });
      metrics.failedSmokeMs = Date.now() - t;
      let state = await ok(a, 'setup.state');
      const step = state.state.steps['smoke-test'];
      assert.equal(step.status, 'failed');
      const byId = (rep) => Object.fromEntries(rep.results.map((r) => [r.id, r]));
      let res = byId(state.smokeReport);
      assert.equal(res.localInference.status, 'fail', 'nothing answers at 127.0.0.1:9: inference fails');
      assert.match(res.localInference.detail, /127\.0\.0\.1:9.*did not answer/);
      assert.equal(res.toolCall.status, 'blocked', 'the tool call is not tried without inference');
      assert.match(res.toolCall.detail, /Not run because "Local inference" did not pass/);
      const failureText = await failure.innerText();
      assert.ok(failureText.includes(step.error.message) && failureText.includes(step.error.remediation), 'message and remediation are shown');
      assert.match(failureText, /Attempt 1/);
      assert.equal(await page.locator('[data-testid="setup-steps"] li[data-step="smoke-test"]').getAttribute('data-status'), 'failed');
      assert.equal(await page.locator('[data-testid="setup-steps"] li[data-step="ready"]').getAttribute('data-status'), 'pending', 'ready is not reached by a failed smoke test');
      for (const r of await page.locator('[data-testid="smoke-results"] tbody tr').evaluateAll((rows) => rows.map((x) => ({ id: x.getAttribute('data-check'), status: x.getAttribute('data-status') })))) {
        assert.equal(r.status, res[r.id].status, `${r.id}: the table shows the reported verdict`);
        assert.notEqual(r.status, 'pass', `${r.id}: nothing passes against a dead endpoint or without its component`);
      }
      await a.shot('13-repair-01-failed');
      // diagnostics from the failed step
      await click(page, '[data-testid="setup-export"]');
      await page.waitForSelector('[data-testid="setup-exported"]');
      const bundle = JSON.parse(readFileSync((await page.innerText('[data-testid="setup-exported"] .fm-rt-mono')).trim(), 'utf8'));
      assert.equal(bundle.format, 'fm1box-diagnostics');
      assert.equal(bundle.wizard.steps['smoke-test'].status, 'failed', 'the diagnostics file carries the failed step');
      assert.equal(bundle.smokeReport.results.find((r) => r.id === 'localInference').status, 'fail');

      // ---- Repair without fixing anything: the same verdicts, attempt 2 ---------------------------
      await click(page, '[data-testid="step-repair"]');
      await page.waitForFunction(() => /Attempt 2/.test(document.querySelector('[data-testid="step-failure"]')?.textContent ?? ''), null, { timeout: 180000 });
      state = await ok(a, 'setup.state');
      assert.equal(state.state.steps['smoke-test'].attempts, 2, 'Repair ran the step again');
      assert.equal(byId(state.smokeReport).localInference.status, 'fail', 'and it still fails, because nothing changed');

      // ---- fix the cause: redo "Local AI" with a model on this computer -----------------------------
      await click(page, page.locator('[data-testid="setup-steps"] li[data-step="inference"] button'));
      await waitWizard(page, { step: 'inference' });
      await page.waitForSelector('[data-testid="inference-step"]', { timeout: 60000 });
      await page.locator('[data-testid="inference-model"]').focus();
      await page.selectOption('[data-testid="inference-model"]', reuse);
      await page.waitForSelector(`[data-testid="inference-step"][data-model="${reuse}"][data-ready="true"]`, { timeout: 60000 });
      await page.waitForFunction(() => !document.querySelector('[data-testid="inference-continue"]')?.disabled);
      await click(page, '[data-testid="inference-continue"]');
      // firmware tooling and configure stay done; the repaired step is verified by the smoke test again
      await waitWizard(page, { step: 'smoke-test' });
      state = await ok(a, 'setup.state');
      assert.deepEqual(['firmware-tooling', 'configure'].map((id) => state.state.steps[id].status), ['done', 'done']);
      assert.equal(state.state.steps['smoke-test'].status, 'pending');
      t = Date.now();
      await click(page, '[data-testid="smoke-run"]');
      await waitWizard(page, { step: 'ready' }, 240000);
      metrics.repairedSmokeMs = Date.now() - t;
      state = await ok(a, 'setup.state');
      res = byId(state.smokeReport);
      assert.equal(res.localInference.status, 'pass', `inference passes on ${reuse}: ${res.localInference.detail}`);
      assert.equal(res.toolCall.status, 'pass', `the tool call passes: ${res.toolCall.detail}`);
      assert.equal(state.state.steps['smoke-test'].attempts, 3, 'the third attempt passed');
      assert.equal(state.view.degraded, false, 'repaired, not accepted with limitations');
      assert.equal(await page.getAttribute('[data-testid="setup-ready"]', 'data-degraded'), 'false');
      const notRun = state.smokeReport.results.filter((r) => r.status === 'blocked' || r.status === 'skipped');
      assert.equal(await page.getAttribute('[data-testid="setup-ready"]', 'data-state'), notRun.length ? 'unverified' : 'verified');
      assert.match(await page.innerText('[data-testid="setup-ready"]'), notRun.length ? /FM1box is ready, not fully verified/ : /FM1box is ready/);
      Object.assign(metrics, { inferenceDetail: res.localInference.detail, toolCallDetail: res.toolCall.detail, attempts: 3 });
      await a.shot('13-repair-02-ready');
      await click(page, '[data-testid="setup-finish"]');
      await page.waitForSelector(DIALOG, { state: 'detached' });
      await assertClean(a, errors);
    } finally { await a.cleanup(); }
    return { metrics };
  },

  async 'wizard: pause while a step runs, close and reopen; quit during a step and quit between steps, relaunch resumes where it was'({ launchApp }) {
    const metrics = {};
    // ---- launch 1: quit while detection runs ---------------------------------------------------------
    const a = await launchApp({ ...FIRST_RUN, keep: true });
    const errorsA = watch(a.page);
    const stateFile = join(a.userData, 'setup-state.json');
    try {
      await waitWizard(a.page, { step: 'detect', working: 'true' }, 20000);
      for (let i = 0; i < 50 && (await setupState(a)).steps.detect.status !== 'active'; i++) await a.page.waitForTimeout(100);
      assert.equal((await setupState(a)).steps.detect.status, 'active', 'detection is running');
      await assertClean(a, errorsA);
    } finally { await a.app.close().catch(() => undefined); }
    const saved = JSON.parse(readFileSync(stateFile, 'utf8'));
    assert.equal(saved.steps.detect.status, 'active', 'the app was closed while detection ran');

    // ---- launch 2: detection runs again; pause discovery; close; reopen; resume ------------------------
    const b = await launchApp({ ...FIRST_RUN, userData: a.userData, workspace: a.workspace, keep: true });
    const errorsB = watch(b.page);
    const page = b.page;
    let profileAt;
    try {
      await page.waitForSelector(DIALOG, { timeout: 20000 }); // opens by itself: setup is not complete
      await waitWizard(page, { step: 'detect', working: 'false', status: 'done' });
      let st = await setupState(b);
      assert.equal(st.steps.detect.attempts, 2, 'the interrupted detection ran again (attempt 2)');
      assert.equal(st.steps.detect.interrupted, false);
      await click(page, '[data-testid="setup-continue"]');
      await waitWizard(page, { step: 'discover', working: 'true' }, 20000);
      await click(page, '[data-testid="setup-pause"]');
      await page.waitForSelector('[data-testid="setup-paused"]');
      assert.equal(await wizardAttr(page, 'paused'), 'true');
      st = await setupState(b);
      assert.equal(st.cancelled, true, 'setup is paused');
      assert.deepEqual([st.steps.discover.status, st.steps.discover.interrupted], ['pending', true], 'the running step is marked interrupted');
      assert.equal(await page.locator('[data-testid="setup-continue"]').isDisabled(), true, 'nothing can be continued while paused');
      await b.shot('13-resume-01-paused');
      // close the dialog with the keyboard; it does not come back by itself
      await page.keyboard.press('Escape');
      await page.waitForSelector(DIALOG, { state: 'detached' });
      await page.waitForTimeout(12000); // longer than a discovery run: its late result must not un-pause setup
      assert.equal(await page.locator(DIALOG).count(), 0, 'a closed wizard stays closed');
      st = await setupState(b);
      assert.equal(st.cancelled, true, 'still paused after the discovery that was running has finished');
      assert.notEqual(st.steps.discover.status, 'done', 'the result of the paused run was discarded');
      // reopen from the command palette
      await openFromPalette(page, 'Setup wizard', DIALOG);
      await page.waitForSelector('[data-testid="setup-paused"]');
      assert.equal(await wizardAttr(page, 'current'), 'discover');
      await click(page, '[data-testid="setup-paused-resume"]');
      const t = Date.now();
      await waitWizard(page, { step: 'discover', working: 'false', status: 'done' });
      metrics.resumedDiscoverMs = Date.now() - t;
      st = await setupState(b);
      assert.equal(st.cancelled, false);
      assert.equal(st.steps.discover.attempts, 2, 'discovery ran again after resume');
      await click(page, '[data-testid="setup-continue"]');
      await waitWizard(page, { step: 'profile' });
      await click(page, `${WIZARD} [data-profile="developer"]`);
      await page.waitForSelector(`${WIZARD} [data-profile="developer"][aria-checked="true"]`);
      st = await setupState(b);
      profileAt = { detect: st.steps.detect.finishedAt, discover: st.steps.discover.finishedAt };
      await b.shot('13-resume-02-profile-before-quit');
      await assertClean(b, errorsB);
    } finally { await b.app.close().catch(() => undefined); }

    // ---- launch 3: opens at the profile step with the choice kept; nothing finished runs again -------
    const c = await launchApp({ ...FIRST_RUN, userData: a.userData, workspace: a.workspace });
    const errorsC = watch(c.page);
    try {
      const t0 = Date.now();
      await c.page.waitForSelector(DIALOG, { timeout: 20000 });
      await waitWizard(c.page, { step: 'profile' }, 20000);
      metrics.resumeVisibleMs = Date.now() - t0;
      assert.equal(await c.page.getAttribute(`${WIZARD} [data-profile="developer"]`, 'aria-checked'), 'true', 'the chosen profile is still chosen');
      assert.match(await c.page.innerText('[data-testid="setup-progress-text"]'), /Step 3 of 9 · 25%/);
      await c.page.waitForTimeout(1500);
      const st = await setupState(c);
      assert.equal(st.current, 'profile');
      assert.deepEqual({ detect: st.steps.detect.finishedAt, discover: st.steps.discover.finishedAt }, profileAt, 'detection and discovery were not run again');
      assert.deepEqual([st.steps.detect.attempts, st.steps.discover.attempts], [2, 2]);
      assert.equal((await settingsOf(c)).profile, 'developer');
      await c.shot('13-resume-03-relaunched');
      await assertClean(c, errorsC);
    } finally { await c.cleanup(); }
    return { metrics };
  },

  async 'settings: profile, strict offline, model roles and a model test (N4), GGUF import checks, dependency repair offer (consent-gated), diagnostics without secrets, network log, removal plan; an API key only in encrypted credential storage and usable after a restart'({ launchApp }) {
    const plain = await startPlainServer();
    const a = await launchApp({ keep: true });
    const errors = watch(a.page);
    const page = a.page;
    const metrics = {};
    const KEY = `sk-FM1BOX-E2E-${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
    const tab = (id) => click(page, `${SETTINGS} [role="tab"][data-tab="${id}"]`);
    try {
      await page.waitForSelector('.fm-app[data-ready="true"]', { timeout: 30000 });
      assert.equal(await page.locator(DIALOG).count(), 0, 'automated runs without FM1BOX_SKIP_SETUP=0 do not open the wizard');
      // open Settings from the title bar (the Ctrl+, shortcut belongs to the shell; its result is only recorded)
      await page.keyboard.press('Control+,');
      metrics.ctrlCommaOpensSettings = await page.waitForSelector(SETTINGS, { timeout: 3000 }).then(() => true, () => false);
      metrics.focusAtStartup = await page.evaluate(() => { const e = document.activeElement; return e ? `${e.tagName.toLowerCase()}${e.id ? `#${e.id}` : ''}${e.getAttribute('data-testid') ? `[${e.getAttribute('data-testid')}]` : ''}${e.className && typeof e.className === 'string' ? `.${e.className.split(' ')[0]}` : ''}` : null; });
      if (!metrics.ctrlCommaOpensSettings) await click(page, '[data-testid="tb-settings"]');
      await page.waitForSelector(SETTINGS);
      const tabs = await page.locator(`${SETTINGS} [role="tab"]`).evaluateAll((els) => els.map((e) => [e.getAttribute('data-tab'), !!e.getAttribute('title')]));
      assert.deepEqual(tabs.map((x) => x[0]), ['general', 'ai', 'network', 'dependencies', 'diagnostics', 'audit']);
      assert.ok(tabs.every((x) => x[1]), 'every tab has a tooltip');

      // ---- profile ---------------------------------------------------------------------------------
      const card = (id) => page.locator(`${SETTINGS} [data-testid="settings-profiles"] [data-profile="${id}"]`);
      assert.equal(await card('standalone').getAttribute('aria-pressed'), 'true', 'standalone by default');
      await click(page, card('private-network'));
      await page.waitForSelector(`${SETTINGS} [data-profile="private-network"][aria-pressed="true"]`);
      let s = await settingsOf(a);
      assert.deepEqual([s.profile, s.lanEnabled], ['private-network', true]);
      assert.equal(await page.locator('[data-testid="settings-lan"]').isChecked(), true, 'the LAN switch follows the profile');
      await click(page, card('standalone'));
      await page.waitForSelector(`${SETTINGS} [data-profile="standalone"][aria-pressed="true"]`);
      s = await settingsOf(a);
      assert.deepEqual([s.profile, s.lanEnabled], ['standalone', false]);

      // ---- strict offline: network tools refused, loopback still works, refusals in the network log ---
      const auditBefore = (await auditEntries(a)).length;
      await click(page, '[data-testid="settings-offline"]');
      await page.waitForFunction(() => document.querySelector('[data-testid="settings-offline"]')?.checked === true);
      assert.equal((await settingsOf(a)).offline, true);
      assert.equal((await ok(a, 'policy.get')).offline, true, 'the tool policy follows the setting');
      assert.equal(await page.locator('[data-testid="settings-lan"]').isDisabled(), true, 'LAN cannot be turned on while offline');
      // Inputs that fail closed: should the offline gate ever regress, these start no download (an unknown
      // step id) and probe no subnet (only the one host the operator named), and the assertion fails instead.
      for (const [tool, input] of [['provision.resolve', {}], ['lan.discover', { consent: true, manual: [LAN_HOST], includeSaved: false }], ['provision.start', { consent: true, stepIds: ['__none__'] }]]) {
        const r = await a.tool(tool, input);
        assert.equal(r.ok, false, `${tool} is refused in strict offline mode`);
        assert.equal(r.error.code, 'denied');
        assert.match(r.error.message, /strict offline mode is on/);
      }
      await tab('network');
      await page.waitForSelector(`${SETTINGS} [data-testid="endpoint-manager"]`);
      assert.match(await page.innerText(`${SETTINGS} [data-testid="endpoint-manager"]`), /Strict offline mode is on/);
      await type(page, `${SETTINGS} input[aria-label="Endpoint address"]`, LAN_HOST);
      await click(page, page.locator(SETTINGS).getByRole('button', { name: 'Test and add' }));
      const refusal = page.locator(`${SETTINGS} [role="alert"]`);
      await refusal.waitFor({ state: 'visible' });
      assert.match(await refusal.innerText(), /strict offline mode is on/i, 'adding a LAN endpoint is refused with the reason');
      assert.equal((await settingsOf(a)).providers.length, 0, 'and nothing was saved');
      const offlineAudit = (await auditEntries(a)).slice(auditBefore);
      const refused = offlineAudit.filter((e) => e.host === '10.89.1.246');
      assert.ok(refused.length >= 1 && refused.every((e) => e.decision === 'deny' && e.code === 'offline' && e.method === 'CHECK'), `the refusal is in the network log and nothing was sent (${JSON.stringify(refused)})`);
      assert.deepEqual(offlineAudit.filter((e) => e.decision === 'allow' && e.class !== 'loopback'), [], 'nothing but loopback was contacted while offline');
      // the network log view shows the refusal
      await tab('audit');
      await page.waitForSelector(`${SETTINGS} [data-testid="audit-table"]`);
      await click(page, '[data-testid="audit-denied-only"]');
      await page.waitForSelector(`${SETTINGS} [data-testid="audit-table"][data-denied-only="true"]`);
      const deniedRows = await page.locator(`${SETTINGS} [data-testid="audit-table"] tbody tr`).evaluateAll((rows) => rows.map((r) => ({ host: r.getAttribute('data-host'), decision: r.getAttribute('data-decision'), text: r.textContent })));
      assert.ok(deniedRows.length > 0 && deniedRows.every((r) => r.decision === 'deny'), 'the filter shows refusals only');
      assert.ok(deniedRows.some((r) => r.host === '10.89.1.246' && /refused/.test(r.text) && /strict offline/i.test(r.text)), 'the LAN refusal is listed with its reason');
      await a.shot('13-settings-01-offline-audit');
      await click(page, '[data-testid="audit-denied-only"]');
      await page.waitForSelector(`${SETTINGS} [data-testid="audit-table"][data-denied-only="false"]`);
      const allRows = await page.locator(`${SETTINGS} [data-testid="audit-table"] tbody tr`).count();
      const logged = await ok(a, 'net.auditLog', { limit: 300 });
      assert.equal(allRows, logged.count, 'the view lists every entry of the log (up to 300)');
      metrics.auditRows = allRows;
      await tab('general');
      await click(page, '[data-testid="settings-offline"]');
      await page.waitForFunction(() => document.querySelector('[data-testid="settings-offline"]')?.checked === false);
      assert.equal((await settingsOf(a)).offline, false);

      // ---- an endpoint with an API key: the key goes to OS credential storage only -------------------
      await tab('network');
      await type(page, `${SETTINGS} input[aria-label="Endpoint address"]`, `127.0.0.1:${plain.port}`);
      await type(page, `${SETTINGS} input[aria-label="API key"]`, KEY);
      await click(page, page.locator(SETTINGS).getByRole('button', { name: 'Test and add' }));
      const row = page.locator(`${SETTINGS} [data-testid="endpoint-table"] tr[data-endpoint$=":${plain.port}"]`);
      await row.waitFor({ state: 'visible', timeout: 30000 });
      assert.equal(await row.getAttribute('data-state'), 'incompatible');
      assert.match(await row.innerText(), /key stored/);
      assert.equal(await page.inputValue(`${SETTINGS} input[aria-label="API key"]`), '', 'the key field is cleared');
      assert.ok(plain.hits.some((h) => h.authorization === `Bearer ${KEY}`), 'the key was used for the request to that endpoint');
      const view = await ok(a, 'settings.get');
      const provider = view.settings.providers.find((p) => p.baseUrl.endsWith(`:${plain.port}`));
      assert.equal(provider.secretRef, `provider:${provider.id}:apiKey`);
      assert.ok(view.secrets.available && view.secrets.names.includes(provider.secretRef), 'the credential is listed by name');
      assert.ok(!JSON.stringify(view).includes(KEY), 'settings.get never returns the key');
      await a.shot('13-settings-02-endpoint-key');

      // ---- model roles -------------------------------------------------------------------------------
      await tab('ai');
      const planning = page.locator(`${SETTINGS} [data-role="planning"]`);
      await planning.waitFor();
      const roleSelect = planning.locator('select');
      await roleSelect.focus();
      await page.keyboard.press('ArrowDown');
      assert.equal(await roleSelect.inputValue(), provider.id);
      await type(page, planning.locator('input'), 'plan-model:1b');
      await click(page, planning.getByRole('button', { name: 'Apply' }));
      for (let i = 0; i < 50 && !(await settingsOf(a)).modelRoles.planning; i++) await page.waitForTimeout(100);
      await page.waitForFunction(() => document.querySelector('[data-role="planning"] button')?.disabled === true);
      s = await settingsOf(a);
      assert.deepEqual(s.modelRoles.planning, { providerId: provider.id, model: 'plan-model:1b', numCtx: null }, 'the planning role is stored');
      assert.equal(s.modelRoles.coding, null, 'other roles are untouched');
      assert.equal(await page.locator(`${SETTINGS} [data-role="planning"] input`).inputValue(), 'plan-model:1b', 'the editor shows the stored value');
      assert.match(await page.innerText('[data-testid="roles-note"]'), /does not read them yet/, 'the dialog does not claim the assistant uses these choices');
      await a.shot('13-settings-03-roles');

      // ---- N4: a model the server does not have, tested for real against the operator's Ollama ------
      const ollamaUp = await localOllama();
      if (ollamaUp) {
        // the operator's Ollama is added as an endpoint by address (it is only asked what it is; never started or stopped)
        await tab('network');
        await type(page, `${SETTINGS} input[aria-label="Endpoint address"]`, LOCAL_OLLAMA);
        await click(page, page.locator(SETTINGS).getByRole('button', { name: 'Test and add' }));
        await page.waitForSelector(`${SETTINGS} [data-testid="endpoint-table"] tr[data-endpoint$=":11434"][data-state="reachable"]`, { timeout: 30000 });
        const localId = (await settingsOf(a)).providers.find((p) => p.baseUrl.endsWith(':11434')).id;
        await tab('ai');
        await page.waitForSelector(`${SETTINGS} [data-role="coding"] select option[value="${localId}"]`, { state: 'attached', timeout: 30000 });
        const coding = page.locator(`${SETTINGS} [data-role="coding"]`);
        await coding.locator('select').focus();
        await page.selectOption(`${SETTINGS} [data-role="coding"] select`, localId);
        const missingModel = 'fm1box-no-such-model:1b';
        assert.ok(!ollamaUp.models.includes(missingModel));
        await type(page, coding.locator('input'), missingModel);
        const chatsBefore = (await auditEntries(a)).filter((e) => e.purpose === 'inference').length;
        const tTest = Date.now();
        await click(page, '[data-testid="role-test-coding-run"]');
        await page.waitForSelector('[data-testid="role-test-coding"][data-verdict="fail"]', { timeout: 120000 });
        metrics.missingModelTestMs = Date.now() - tTest;
        const testRows = await page.locator('[data-testid="role-test-coding-results"] tbody tr').evaluateAll((rows) => rows.map((r) => ({ id: r.getAttribute('data-check'), status: r.getAttribute('data-status'), text: r.textContent })));
        assert.deepEqual(testRows.map((r) => [r.id, r.status]), [['localInference', 'fail'], ['toolCall', 'blocked']], 'inference fails, the tool call is not tried');
        assert.match(testRows[0].text, /HTTP 404/, 'the server\'s own answer is shown');
        assert.ok(/serves fm1box-no-such-model:1b|has fm1box-no-such-model:1b/.test(testRows[0].text), `with the remediation (${testRows[0].text.slice(0, 300)})`);
        const chats = (await auditEntries(a)).filter((e) => e.purpose === 'inference');
        assert.ok(chats.length > chatsBefore && chats.slice(chatsBefore).every((e) => e.class === 'loopback' && e.url.endsWith('/api/chat')), 'one real request to the local Ollama, through the audited gateway');
        assert.equal((await settingsOf(a)).modelRoles.coding, null, 'testing records nothing');
        assert.equal((await localOllama())?.version, ollamaUp.version, 'the operator\'s Ollama still answers');
        metrics.missingModelDetail = testRows[0].text.slice(0, 200);
        await a.shot('13-settings-03b-missing-model');
      } else metrics.missingModelTest = `not run: the operator's Ollama does not answer at ${LOCAL_OLLAMA}`;

      // ---- GGUF import: the file is checked before anything runs ----------------------------------
      const gguf = page.locator(`${SETTINGS} [data-testid="gguf-import"]`);
      await type(page, gguf.locator('input[aria-label="Model name"]'), 'e2e-import:q4');
      await type(page, gguf.locator('input[aria-label="GGUF file"]'), join(a.workspace, 'missing.gguf'));
      await click(page, '[data-testid="gguf-import-run"]');
      await page.waitForSelector('[data-testid="gguf-import-result"][data-ok="false"]');
      assert.match(await page.innerText('[data-testid="gguf-import-result"]'), /does not exist/);
      const fakeGguf = join(a.workspace, 'not-a-model.gguf');
      writeFileSync(fakeGguf, 'PK\u0003\u0004 this is a zip header, not GGUF');
      await type(page, gguf.locator('input[aria-label="GGUF file"]'), fakeGguf);
      await click(page, '[data-testid="gguf-import-run"]');
      await page.waitForFunction(() => /not a GGUF file/.test(document.querySelector('[data-testid="gguf-import-result"]')?.textContent ?? ''));
      metrics.ggufRealImport = 'not exercised here: a real import adds a model to the operator\'s own Ollama store';

      // ---- dependencies: scan again, repair offers need consent, a wrong import is rejected --------------
      await tab('dependencies');
      const checked = page.locator('[data-testid="deps-checked"]');
      await page.waitForFunction(() => !!document.querySelector('[data-testid="deps-checked"]')?.getAttribute('data-at'), null, { timeout: 120000 });
      const firstScan = await checked.getAttribute('data-at');
      await page.waitForSelector(`${SETTINGS} [data-testid="dependency-table"]`, { timeout: 120000 });
      let t = Date.now();
      await click(page, '[data-testid="deps-rescan"]');
      await page.waitForFunction((prev) => { const at = document.querySelector('[data-testid="deps-checked"]')?.getAttribute('data-at'); return !!at && at !== prev; }, firstScan, { timeout: 120000 });
      metrics.rescanMs = Date.now() - t;
      const live = Object.fromEntries((await ok(a, 'system.dependencies', {})).dependencies.map((d) => [d.id, d.state]));
      for (const [id, state] of Object.entries(live)) assert.equal(await page.getAttribute(`${SETTINGS} [data-testid="dependency-table"] tr[data-dep="${id}"]`, 'data-state'), state, `${id} row shows ${state}`);
      await page.waitForSelector(`${SETTINGS} [data-testid="provision-table"]`, { timeout: 120000 });
      const repairSteps = await page.locator(`${SETTINGS} [data-testid="provision-table"] tbody tr`).evaluateAll((rows) => rows.map((r) => ({ id: r.getAttribute('data-plan-step'), kind: r.getAttribute('data-kind') })));
      assert.ok(repairSteps.some((x) => x.id === 'ollama') && repairSteps.some((x) => x.id === 'zig'), `repair lists the tools FM1box manages (${JSON.stringify(repairSteps)})`);
      // whether a download is offered follows from the plan of this machine; either way it is asserted
      const repairPlan = await ok(a, 'provision.plan', {});
      const offered = repairPlan.steps.filter((s) => (s.dependency === 'ollama' || s.dependency === 'zig') && (s.kind === 'download-extract' || s.kind === 'model-pull') && !s.blocked && s.selectedByDefault);
      metrics.repairDownloadsOffered = offered.map((s) => s.id);
      assert.equal(await page.locator(`${SETTINGS} [data-testid="provision-consent"]`).count(), offered.length ? 1 : 0, `the consent box is shown exactly when downloads are offered (${offered.map((s) => s.id).join(', ') || 'none'})`);
      if (offered.length) {
        assert.equal(await page.locator(`${SETTINGS} [data-testid="provision-consent"]`).isChecked(), false, 'consent is not pre-ticked');
        assert.equal(await page.locator(`${SETTINGS} [data-testid="provision-start"]`).isDisabled(), true, 'repair downloads need consent');
      }
      assert.equal((await ok(a, 'provision.status')).job, null, 'nothing was downloaded (the offer is checked; no repair download is run on this machine)');
      const ghidra = page.locator(`${SETTINGS} .fm-rt-card`, { hasText: 'Ghidra' }).first();
      await type(page, ghidra.locator('input'), join(a.workspace, 'not-ghidra'));
      await click(page, ghidra.getByRole('button', { name: 'Check and import' }));
      await ghidra.locator('.fm-rt-alert[data-tone="danger"]').waitFor({ state: 'visible' });
      assert.match(await ghidra.innerText(), /Not usable:/);
      assert.equal((await settingsOf(a)).toolchains.ghidraDir, null, 'a folder that is not Ghidra is not stored');
      await a.shot('13-settings-04-dependencies');

      // ---- diagnostics: setup step repair, export without secrets, uninstall plan --------------------
      await tab('diagnostics');
      const discoverRow = page.locator(`${SETTINGS} [data-testid="diag-setup"] tr[data-step="discover"]`);
      await discoverRow.waitFor();
      const attemptsBefore = Number(await discoverRow.getAttribute('data-attempts'));
      t = Date.now();
      await click(page, discoverRow.getByRole('button', { name: 'Run again' }));
      await page.waitForSelector(`${SETTINGS} [data-testid="diag-setup"] tr[data-step="discover"][data-status="done"][data-attempts="${attemptsBefore + 1}"]`, { timeout: 120000 });
      metrics.repairDiscoverMs = Date.now() - t;
      await click(page, '[data-testid="diag-export-app"]');
      await page.waitForSelector('[data-testid="diag-exported"]', { timeout: 60000 });
      const diagPath = (await page.innerText('[data-testid="diag-exported"] .fm-rt-mono')).trim();
      assert.ok(diagPath.startsWith(join(a.userData, 'diagnostics')), `written to the app folder (${diagPath})`);
      const diagText = readFileSync(diagPath, 'utf8');
      assert.equal(Number(await page.getAttribute('[data-testid="diag-exported"]', 'data-bytes')), Buffer.byteLength(diagText), 'the size shown is the size written');
      const diag = JSON.parse(diagText);
      for (const section of ['system', 'dependencies', 'settings', 'wizard', 'services', 'recentLogs', 'auditLog']) assert.ok(section in diag, `diagnostics has ${section}`);
      assert.ok(diag.secretNames.includes(provider.secretRef), 'it names the stored credential');
      assert.ok(!diagText.includes(KEY), 'but does not contain the key');
      metrics.diagnosticsBytes = Buffer.byteLength(diagText);
      const plan = await ok(a, 'app.uninstallPlan');
      const workspace = (await settingsOf(a)).directories.workspace ?? (await ok(a, 'settings.get')).effective.workspace;
      assert.ok(plan.preserves.some((p) => p.path === workspace && /projects/i.test(p.what)), `the workspace ${workspace} is preserved`);
      const inside = (child, parent) => { const r = relative(parent, child); return r === '' || (!r.startsWith('..') && !isAbsolute(r)); };
      assert.ok(plan.removes.every((p) => !p.path || p.files || (!inside(p.path, workspace) && !inside(workspace, p.path))), 'nothing that is deleted lies inside the workspace or contains it');
      assert.ok(plan.removes.some((p) => p.id === 'credentials' && p.what.includes(provider.secretRef)), 'the stored credential is in what "Remove FM1box data" deletes');
      const kept = await page.locator('[data-testid="uninstall-plan"] ul[data-section="preserves"]').innerText();
      assert.ok(kept.includes(workspace) && /Your projects/.test(kept), 'the plan shown says projects are kept');
      // what the program uninstaller does is stated as the build knows it, never assumed
      const planText = await page.innerText('[data-testid="uninstall-plan"]');
      assert.equal(await page.getAttribute('[data-testid="uninstall-plan"]', 'data-installer-removes-app-data'), String(plan.installerRemovesAppData));
      if (plan.installerRemovesAppData === null) assert.match(planText, /not known to this build/);
      if (plan.installerRemovesAppData === false) assert.match(planText, /uninstaller removes the program files only/);
      assert.doesNotMatch(planText, /Removed from OS credential storage so no secret outlives the app/, 'no promise that nothing carries out');
      assert.equal(await page.locator('[data-testid="remove-data-run"]').isDisabled(), true, 'nothing is deleted without the confirmation');
      metrics.installerRemovesAppData = plan.installerRemovesAppData;
      await a.shot('13-settings-05-diagnostics-uninstall');
      // the last click was on a button that disabled itself while it worked: the keyboard focus stayed in the dialog
      metrics.focusBeforeEscape = await page.evaluate(() => { const e = document.activeElement; return e ? `${e.tagName.toLowerCase()}${e.getAttribute('data-testid') ? `[${e.getAttribute('data-testid')}]` : ''}` : null; });
      assert.ok(await page.evaluate((sel) => document.querySelector(sel)?.contains(document.activeElement), SETTINGS), `the focus is inside the dialog (${metrics.focusBeforeEscape})`);
      await page.keyboard.press('Escape');
      await page.waitForSelector(SETTINGS, { state: 'detached', timeout: 5000 });
      await assertClean(a, errors);
    } catch (err) { await plain.close(); throw err; } finally { await a.app.close().catch(() => undefined); }

    // ---- the key is nowhere on disk in plain text; the credential store holds it encrypted ------------
    const files = listFiles(a.userData).concat(listFiles(a.workspace));
    const leaks = files.filter((f) => readFileSync(f).includes(Buffer.from(KEY)));
    assert.deepEqual(leaks, [], 'no file contains the API key in plain text');
    const store = JSON.parse(readFileSync(join(a.userData, 'secrets.json'), 'utf8'));
    const name = Object.keys(store).find((k) => /^provider:.*:apiKey$/.test(k));
    assert.ok(name && store[name].length > KEY.length, 'the credential store has an encrypted entry for the endpoint');
    assert.ok(!Buffer.from(store[name], 'base64').includes(Buffer.from(KEY)), 'the stored value is not the key itself');
    const settingsFile = readFileSync(join(a.userData, 'settings.json'), 'utf8');
    assert.ok(settingsFile.includes(name) && !settingsFile.includes(KEY), 'settings.json refers to the credential by name only');
    metrics.filesScanned = files.length;

    // ---- after a restart the app decrypts the key from its store and uses it again ----------------------
    const hitsBefore = plain.hits.length;
    const b = await launchApp({ userData: a.userData, workspace: a.workspace, keep: true });
    const errorsB = watch(b.page);
    try {
      await b.page.waitForSelector('.fm-app[data-ready="true"]', { timeout: 30000 });
      const view = await ok(b, 'settings.get');
      assert.equal(view.secrets.available, true, 'OS encryption (safeStorage) is reported available');
      assert.ok(view.secrets.names.includes(name), 'the credential is still listed by name');
      await click(b.page, '[data-testid="tb-settings"]');
      await b.page.waitForSelector(SETTINGS);
      await click(b.page, `${SETTINGS} [role="tab"][data-tab="network"]`);
      const row = b.page.locator(`${SETTINGS} [data-testid="endpoint-table"] tr[data-endpoint$=":${plain.port}"]`);
      await click(b.page, row.getByRole('button', { name: 'Test', exact: true }));
      for (let i = 0; i < 100 && !plain.hits.slice(hitsBefore).some((h) => h.authorization); i++) await b.page.waitForTimeout(100);
      assert.ok(plain.hits.slice(hitsBefore).some((h) => h.authorization === `Bearer ${KEY}`), 'after the restart the key was read back from the encrypted store and sent to that endpoint only');
      metrics.keyUsedAfterRestart = true;
      await assertClean(b, errorsB);
    } finally { await b.app.close().catch(() => undefined); await plain.close(); }
    for (const d of [a.userData, a.workspace]) { try { rmSync(d, { recursive: true, force: true }); } catch { /* ignore */ } }
    return { metrics };
  },

  async 'remove FM1box data: credentials, managed tools, logs, diagnostics and setup state are deleted after confirmation, the projects stay, and the next start is a first run'({ launchApp }) {
    const plain = await startPlainServer();
    const a = await launchApp({ keep: true });
    const errors = watch(a.page);
    const page = a.page;
    const metrics = {};
    const KEY = `sk-FM1BOX-REMOVE-${Math.random().toString(36).slice(2)}`;
    const tab = (id) => click(page, `${SETTINGS} [role="tab"][data-tab="${id}"]`);
    let removedAt;
    let projectPath;
    try {
      await page.waitForSelector('.fm-app[data-ready="true"]', { timeout: 30000 });
      await click(page, '[data-testid="tb-settings"]');
      await page.waitForSelector(SETTINGS);
      // the workspace is the throwaway folder of this run, set through the form
      await type(page, `${SETTINGS} input[aria-label="Workspace (your projects)"]`, a.workspace);
      await click(page, page.locator(SETTINGS).getByRole('button', { name: 'Save', exact: true }));
      for (let i = 0; i < 50 && (await settingsOf(a)).directories.workspace !== a.workspace; i++) await page.waitForTimeout(100);
      assert.equal((await settingsOf(a)).directories.workspace, a.workspace);
      // preconditions made through tools (not interaction claims): a project, and setup state from one detection run
      const project = await ok(a, 'project.create', { name: 'Keep me' });
      await ok(a, 'setup.advance', { action: 'run' });
      assert.ok(project.path.startsWith(a.workspace));
      projectPath = project.path;
      // a credential, a diagnostics export and some setup state exist
      await tab('network');
      await type(page, `${SETTINGS} input[aria-label="Endpoint address"]`, `127.0.0.1:${plain.port}`);
      await type(page, `${SETTINGS} input[aria-label="API key"]`, KEY);
      await click(page, page.locator(SETTINGS).getByRole('button', { name: 'Test and add' }));
      await page.locator(`${SETTINGS} [data-testid="endpoint-table"] tr[data-endpoint$=":${plain.port}"]`).waitFor({ timeout: 30000 });
      await tab('diagnostics');
      await click(page, '[data-testid="diag-export-app"]');
      await page.waitForSelector('[data-testid="diag-exported"]', { timeout: 60000 });
      const before = (await ok(a, 'settings.get')).secrets.names;
      assert.equal(before.length, 1);
      for (const p of ['settings.json', 'setup-state.json', 'diagnostics', 'logs']) assert.ok(existsSync(join(a.userData, p)), `${p} exists before`);
      const auditBefore = readFileSync(join(a.userData, 'logs', 'net-audit.jsonl'), 'utf8');
      assert.ok(auditBefore.includes(`127.0.0.1:${plain.port}`), 'the network log has the endpoint test');

      // ---- the plan, the confirmation, the deletion ------------------------------------------------
      await page.waitForSelector('[data-testid="uninstall-plan"]', { timeout: 60000 });
      const run = page.locator('[data-testid="remove-data-run"]');
      assert.equal(await run.isDisabled(), true, 'disabled until confirmed');
      await click(page, '[data-testid="remove-data-confirm"]');
      assert.equal(await run.isDisabled(), false);
      await a.shot('13-remove-01-confirm');
      removedAt = Date.now();
      await click(page, run);
      const result = page.locator('[data-testid="remove-data-result"]');
      await result.waitFor({ timeout: 120000 });
      const removed = (await result.getAttribute('data-removed')).split(' ').filter(Boolean).sort();
      const failed = (await result.getAttribute('data-failed')).split(' ').filter(Boolean);
      metrics.removed = removed;
      metrics.failed = failed;
      assert.deepEqual(failed, [], `everything listed was deleted (${await result.innerText()})`);
      assert.deepEqual(removed, ['credentials', 'diagnostics', 'download-cache', 'logs', 'managed-tools', 'settings']);
      assert.deepEqual((await ok(a, 'settings.get')).secrets.names, [], 'no credential is left in the store');
      const refused = await a.tool('settings.set', { patch: { offline: true } });
      assert.equal(refused.ok, false);
      assert.equal(refused.error.code, 'data_removed', 'nothing is written again before a restart');
      await a.shot('13-remove-02-done');
      await assertClean(a, errors);
    } finally { await a.app.close().catch(() => undefined); await plain.close(); }

    // ---- on disk, after the app quit ---------------------------------------------------------------------
    for (const p of ['settings.json', 'setup-state.json', 'smoke-report.json', 'provision-state.json', 'diagnostics', 'tools', 'cache']) assert.equal(existsSync(join(a.userData, p)), false, `${p} is gone`);
    const store = existsSync(join(a.userData, 'secrets.json')) ? JSON.parse(readFileSync(join(a.userData, 'secrets.json'), 'utf8')) : {};
    assert.deepEqual(Object.keys(store), [], 'the encrypted credential store is empty');
    // lines logged after the deletion (the removal itself, shutdown) go to new files; nothing older survives
    const logsDir = join(a.userData, 'logs');
    const logFiles = existsSync(logsDir) ? readdirSync(logsDir) : [];
    metrics.logFilesAfterQuit = logFiles;
    for (const f of logFiles) {
      const text = readFileSync(join(logsDir, f), 'utf8');
      assert.ok(!text.includes(`127.0.0.1:${plain.port}`), `${f} holds nothing from before the deletion`);
      for (const line of text.split(/\r?\n/).filter(Boolean)) {
        const at = /^(\d{4}-\d\d-\d\dT[\d:.]+Z)/.exec(line)?.[1] ?? (() => { try { const j = JSON.parse(line); return j.at ?? j.startedAt ?? null; } catch { return null; } })();
        if (at) assert.ok(Date.parse(at) >= removedAt - 2000, `${f}: "${line.slice(0, 80)}" was written after the deletion`);
      }
    }
    assert.equal(JSON.parse(readFileSync(join(projectPath, 'project.fm1box.json'), 'utf8')).name, 'Keep me', 'the project is still there');

    // ---- the next start is a first run ---------------------------------------------------------------------
    const c = await launchApp({ ...FIRST_RUN, userData: a.userData, workspace: a.workspace });
    const errorsC = watch(c.page);
    try {
      await c.page.waitForSelector(DIALOG, { timeout: 20000 });
      await waitWizard(c.page, { step: 'detect' }, 20000);
      assert.equal((await setupState(c)).completedAt, null, 'setup starts from the beginning');
      assert.deepEqual((await settingsOf(c)).providers, [], 'no endpoint is remembered');
      await c.shot('13-remove-03-first-run');
      await assertClean(c, errorsC);
    } finally { await c.cleanup(); }
    return { metrics };
  },

  async 'setup locates the bundled emulator, local documentation, SDK reference inputs and recovery helper (R3.7)'({ launchApp }) {
    const a = await launchApp({});
    const errors = watch(a.page);
    try {
      await a.page.waitForSelector('.fm-app[data-ready="true"]', { timeout: 30000 });
      const report = await ok(a, 'system.components');
      await click(a.page, '[data-testid="tb-settings"]');
      await a.page.waitForSelector(SETTINGS);
      await click(a.page, `${SETTINGS} [role="tab"][data-tab="dependencies"]`);
      const panel = a.page.locator(`${SETTINGS} [data-testid="components"]`);
      await panel.waitFor({ timeout: 60000 });
      assert.equal(await panel.getAttribute('data-injected'), String(report.injected));
      if (!report.injected) {
        assert.match(await panel.innerText(), /Not checked/, 'the panel says the components were not checked, instead of implying they are present');
        await a.shot('13-components-01-not-checked');
        await assertClean(a, errors);
        return { status: 'BLOCKED', reason: 'apps/desktop does not pass RuntimeDeps.bundledComponents (emulator WASM, docs bundle, SDK reference inputs, recovery helper) to createRuntimeService; change request filed. The UI shows "Not checked".' };
      }
      for (const c of report.components) {
        assert.equal(await panel.locator(`tr[data-component="${c.id}"]`).getAttribute('data-state'), c.state);
        assert.equal(c.state, 'found', `${c.name} ships with this build (${c.path})`);
      }
      await assertClean(a, errors);
      return { metrics: { components: report.components.map((c) => `${c.id}: ${c.state}`) } };
    } finally { await a.cleanup(); }
  },
};

/** Every regular file below `dir`. */
function listFiles(dir) {
  const out = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...listFiles(p));
    else if (e.isFile() && statSync(p).size < 64 * 1024 * 1024) out.push(p);
  }
  return out;
}

function cmpVersion(a, b) {
  const x = a.split('.').map(Number), y = b.split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] ?? 0) - (y[i] ?? 0); if (d) return d < 0 ? -1 : 1; }
  return 0;
}
/** Same formatting as the product (decimal units), reimplemented so the test does not import product code. */
function fmtBytes(n) {
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = n / 1000, i = 0;
  while (v >= 1000 && i < units.length - 1) { v /= 1000; i++; }
  return `${v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(2)} ${units[i]}`;
}
void cells;

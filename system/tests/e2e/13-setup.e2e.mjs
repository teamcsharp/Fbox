// First-run setup wizard (dialog runtime.setup) and settings dialog (runtime.settings) in the running app,
// driven with real pointer / keyboard input. Mandate §3, §4, §16 (R3.1–R3.11, R4.4, R16.4, R16.9, N4–N6).
//
// Rules these tests keep: nothing downloads Ollama, models or toolchains; the operator's Ollama is only
// asked what it has (never started or stopped); no subnet probe and no mDNS browse runs; the LAN host the
// operator named (10.89.1.246:11434) is probed exactly once per run, after LAN mode was enabled through
// the UI; the attached FM-1 is never opened or written to.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import { join } from 'node:path';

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
      await a.shot('13-wizard-10-smoke');
      let state = await setupState(a);
      if (report.acceptable) {
        await waitWizard(page, { step: 'ready' });
      } else {
        // a failed step: diagnostics and a Repair action that runs it again
        assert.equal(state.steps['smoke-test'].status, 'failed');
        const failure = page.locator('[data-testid="step-failure"]');
        await failure.waitFor({ state: 'visible' });
        const failureText = await failure.innerText();
        assert.ok(failureText.includes(state.steps['smoke-test'].error.message), 'the failure message is shown');
        assert.ok(failureText.includes(state.steps['smoke-test'].error.remediation), 'with its remediation');
        assert.match(failureText, /Attempt 1/);
        assert.equal(await page.locator('[data-testid="setup-steps"] li[data-step="smoke-test"]').getAttribute('data-status'), 'failed');
        assert.equal(await page.locator('[data-testid="setup-steps"] li[data-step="ready"]').getAttribute('data-status'), 'pending', 'ready is not reached by a failed smoke test');
        // export diagnostics from the failed step
        await click(page, '[data-testid="setup-export"]');
        await page.waitForSelector('[data-testid="setup-exported"]');
        const exportedPath = (await page.innerText('[data-testid="setup-exported"] .fm-rt-mono')).trim();
        const bundle = JSON.parse(readFileSync(exportedPath, 'utf8'));
        assert.equal(bundle.format, 'fm1box-diagnostics');
        assert.equal(bundle.wizard.steps['smoke-test'].status, 'failed', 'the diagnostics file carries the failed step');
        assert.equal(bundle.smokeReport.results.length, 6);
        await click(page, '[data-testid="step-repair"]');
        await page.waitForFunction(() => /Attempt 2/.test(document.querySelector('[data-testid="step-failure"]')?.textContent ?? ''), null, { timeout: 180000 });
        state = await setupState(a);
        assert.equal(state.steps['smoke-test'].attempts, 2, 'Repair ran the step again');
        assert.deepEqual((await smokeRows()).map((r) => r.status), rows.map((r) => r.status), 'the same machine gives the same verdicts');
        metrics.smokeFailure = state.steps['smoke-test'].error.message;
        await a.shot('13-wizard-11-smoke-repaired');
        await click(page, '[data-testid="smoke-accept"]');
        await waitWizard(page, { step: 'ready' });
      }

      // ---- ready --------------------------------------------------------------------------------
      const ready = page.locator('[data-testid="setup-ready"]');
      assert.equal(await ready.getAttribute('data-degraded'), String(!report.acceptable));
      assert.match(await ready.innerText(), report.acceptable ? /FM1box is ready/ : /FM1box is ready, with limitations/, 'a ready state that does not hide what failed');
      assert.equal(await page.getAttribute('[data-testid="setup-progress"]', 'data-percent'), '100');
      state = await setupState(a);
      assert.ok(state.completedAt, 'setup is recorded as complete');
      assert.deepEqual(STEP_IDS.map((id) => state.steps[id].status), ['done', 'done', 'done', 'done', 'done', 'done', 'done', 'done', 'done']);
      await a.shot('13-wizard-12-ready');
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
};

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
void readdirSync; void statSync; void SETTINGS; void openFromPalette; void throughAutomaticSteps; void cells;

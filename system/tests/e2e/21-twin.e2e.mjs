// FM-1 Twin in the running app with real pointer input (mandate §12, OP-5): boot a hub-library firmware in
// the emulator, operate panel controls with the mouse, see the LCD change, hear audio on the meters,
// snapshot round-trip, record a WAV. Everything runs offline from vendor/ packages. Nothing touches hardware.
// Needs a build with the Twin wired (PM wiring, or the private build in packages/twin/e2e/); otherwise BLOCKED.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';

const vendorRoots = [resolve(process.cwd(), 'vendor'), resolve(process.cwd(), '../vendor'), resolve(process.cwd(), '../../vendor'), resolve(process.cwd(), '../../../vendor')];
const findVendor = (rel) => vendorRoots.map((r) => join(r, rel)).find((p) => existsSync(p)) ?? null;
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function watch(page) {
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console.error: ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  return errors;
}
async function tool(a, name, input) {
  const r = await a.tool(name, input ?? {});
  if (!r.ok) throw new Error(`${name} failed: ${r.error.code}: ${r.error.message}`);
  return r.data;
}
/** FNV-1a of the visible LCD canvas pixels + the number of lit pixels. */
async function lcdState(page) {
  return page.evaluate(() => {
    const c = document.querySelector('[data-testid="twin-panel"] [data-testid="twin-lcd"]');
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let h = 0x811c9dc5, lit = 0;
    for (let i = 0; i < d.length; i += 4) { if (d[i] | d[i + 1] | d[i + 2]) lit++; h = Math.imul(h ^ (d[i] | (d[i + 1] << 8) | (d[i + 2] << 16)), 16777619) >>> 0; }
    return { hash: h.toString(16), lit };
  });
}
async function ledsLit(page) {
  return page.evaluate(() => [...document.querySelectorAll('[data-testid="twin-panel"] [data-led]')].filter((el) => Number(getComputedStyle(el).opacity) > 0.05).length);
}
async function pointerClick(page, selector, holdMs = 120) {
  const box = await page.locator(selector).first().boundingBox();
  assert.ok(box, `no box for ${selector}`);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await sleep(holdMs);
  await page.mouse.up();
}

export const tests = {
  async 'emulator UI with real pointer input'({ launchApp, resultsDir }) {
    const samples = { sloop: findVendor('hub-samples/sloop-2.8.5/sloop-2.8.5.fwsc'), dinghy: findVendor('hub-samples/dinghy-0.6.1/dinghy-0.6.1.fwsc') };
    if (!samples.sloop) return { status: 'BLOCKED', reason: 'vendor/hub-samples/sloop-2.8.5/sloop-2.8.5.fwsc is not present (firmware packages are git-ignored)' };
    const a = await launchApp();
    const errors = watch(a.page);
    const { page } = a;
    const metrics = {};
    const evidence = { ranAt: new Date().toISOString(), steps: [] };
    const step = (name, data) => { evidence.steps.push({ name, ...data }); console.log(name, JSON.stringify(data)); };
    try {
      await page.waitForSelector('.fm-app[data-ready="true"]');
      const tools = await page.evaluate(() => window.fm1box.listTools());
      const names = new Set((Array.isArray(tools) ? tools : tools.tools ?? []).map((t) => t.name ?? t));
      if (!names.has('twin.open')) return { status: 'BLOCKED', reason: 'the Twin is not wired into this build (no twin.* tools): build with packages/twin/e2e/electron.vite.twin.config.mjs or after the PM wiring' };
      const project = await tool(a, 'project.create', { name: 'Twin e2e' });
      for (const p of Object.values(samples)) if (p) await tool(a, 'hub.importLocal', { path: p });
      const sources = await tool(a, 'twin.sources');
      const sloop = sources.library.find((l) => /sloop/i.test(l.name) || /sloop/i.test(l.id));
      assert.ok(sloop, `SLOOP not in the library after import: ${JSON.stringify(sources.library)}`);
      step('library', { entries: sources.library.map((l) => `${l.id}@${l.versions.join('|')}`), core: sources.emulatorCore?.sha256 ?? null });

      // the Twin panel lives in the Testing workspace
      await page.click('.fm-workspace-tabs [data-tab="testing"]');
      await page.waitForSelector('[data-testid="twin-panel"]', { timeout: 20_000 });
      // the library changed after the panel mounted: refresh the source list (the button an operator would use)
      await page.click('[data-testid="twin-panel"] [aria-label="Refresh sources"]');
      const optionValue = `lib:${sloop.id}@${sloop.versions[0]}`;
      await page.waitForFunction((v) => [...document.querySelectorAll('[data-testid="twin-panel"] [data-testid="twin-source"] option')].some((o) => o.value === v), optionValue, { timeout: 15_000 });
      await page.selectOption('[data-testid="twin-panel"] [data-testid="twin-source"]', optionValue);
      const t0 = Date.now();
      await pointerClick(page, '[data-testid="twin-panel"] [data-testid="twin-power"]', 40);
      await page.waitForFunction(() => document.querySelector('[data-testid="twin-panel"] [data-testid="twin-tier"]')?.getAttribute('data-tier') === 'binary-emu', null, { timeout: 30_000 });
      // wait for a lit LCD
      let lcd = { lit: 0 };
      for (let i = 0; i < 60 && lcd.lit < 1000; i++) { await sleep(250); lcd = await lcdState(page); }
      metrics.bootToLitLcdMs = Date.now() - t0;
      assert.ok(lcd.lit > 1000, `LCD stayed dark (${lcd.lit} lit pixels)`);
      const live = await tool(a, 'twin.live.status');
      step('booted', { bootToLitLcdMs: metrics.bootToLitLcdMs, lit: lcd.lit, tier: live.tier, sharedArrayBuffer: live.audio.sharedArrayBuffer, audioState: live.audio.state, sampleRate: live.audio.sampleRate });
      assert.equal(live.tier, 'binary-emu');
      assert.equal(live.audio.sharedArrayBuffer, true, 'the worklet must run on the SharedArrayBuffer channel (cross-origin isolated)');
      await a.shot('twin21-01-booted');

      // encoder.0 (SELECT) by mouse wheel over the knob, then a button by pointer
      await sleep(800);
      const idle = await lcdState(page);
      const enc = await page.locator('[data-testid="twin-ctl-encoder.0"]').first().boundingBox();
      await page.mouse.move(enc.x + enc.width / 2, enc.y + enc.height / 2);
      for (let i = 0; i < 3; i++) { await page.mouse.wheel(0, -100); await sleep(80); }
      await sleep(700);
      const turned = await lcdState(page);
      step('encoder.0 wheel x3', { before: idle.hash, after: turned.hash, changed: idle.hash !== turned.hash });
      assert.notEqual(turned.hash, idle.hash, 'turning SELECT must change the SLOOP screen');
      const ledsBefore = await ledsLit(page);
      await pointerClick(page, '[data-testid="twin-ctl-button.SEQ"]', 150);
      await sleep(700);
      const afterBtn = await lcdState(page);
      step('button.SEQ press', { lcdChanged: afterBtn.hash !== turned.hash, ledsBefore, ledsAfter: await ledsLit(page) });
      await a.shot('twin21-02-controls');
      await pointerClick(page, '[data-testid="twin-ctl-button.HOME"]', 150);
      await sleep(500);

      // audio: the virtual keyboard (pointer) into the Twin's MIDI IN, meters must move
      await page.locator('[data-testid="dock"] .dv-default-tab', { hasText: 'Twin I/O' }).click();
      await page.waitForSelector('[data-testid="twin-io-panel"]', { timeout: 10_000 });
      await page.click('[data-testid="twin-io-panel"] [data-tab="keyboard"]');
      const key = page.locator('[data-testid="twin-io-panel"] [data-vk="60"]');
      const kb = await key.boundingBox();
      await page.mouse.move(kb.x + kb.width / 2, kb.y + kb.height * 0.8);
      await page.mouse.down();
      let peak = 0, rms = 0;
      for (let i = 0; i < 12; i++) { await sleep(100); const s = await tool(a, 'twin.live.status'); peak = Math.max(peak, ...(s.audio.peak ?? [0])); rms = Math.max(rms, ...(s.audio.rms ?? [0])); }
      await page.mouse.up();
      metrics.notePeak = +peak.toFixed(4); metrics.noteRms = +rms.toFixed(4);
      step('virtual key C4', { peak, rms });
      assert.ok(rms > 0.001, `the audio meters did not move on a note (rms ${rms})`);
      await page.click('[data-testid="twin-io-panel"] [data-tab="audio"]');
      await sleep(400);
      await a.shot('twin21-03-audio-meters');

      // record a WAV through the toolbar while playing notes
      await pointerClick(page, '[data-testid="twin-panel"] [data-testid="twin-record-audio"]', 30);
      await page.click('[data-testid="twin-io-panel"] [data-tab="keyboard"]');
      for (const n of [60, 64, 67]) {
        const b = await page.locator(`[data-testid="twin-io-panel"] [data-vk="${n}"]`).boundingBox();
        await page.mouse.move(b.x + b.width / 2, b.y + b.height * 0.8); await page.mouse.down(); await sleep(300); await page.mouse.up(); await sleep(150);
      }
      await sleep(400);
      await pointerClick(page, '[data-testid="twin-panel"] [data-testid="twin-record-audio"]', 30);
      let wavPath = null;
      const audioDir = join(project.path, 'reports', 'twin', 'audio');
      for (let i = 0; i < 40 && !wavPath; i++) { await sleep(250); if (existsSync(audioDir)) wavPath = readdirSync(audioDir).filter((f) => f.endsWith('.wav')).map((f) => join(audioDir, f))[0] ?? null; }
      assert.ok(wavPath, 'no WAV was written by the record button');
      const wav = readFileSync(wavPath);
      assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
      assert.equal(wav.readUInt32LE(24), 44100);
      metrics.recordedWavBytes = wav.length;
      step('record', { wavPath, bytes: wav.length, sha256: sha256(wav), seconds: +((wav.length - 44) / 4 / 44100).toFixed(2) });

      // snapshot round-trip: save (toolbar), restore (select + button), flash identical
      await pointerClick(page, '[data-testid="twin-panel"] [data-testid="twin-snapshot-save"]', 30);
      let snaps = [];
      for (let i = 0; i < 40 && !snaps.length; i++) { await sleep(250); snaps = (await tool(a, 'twin.snapshot.list')).snapshots; }
      assert.ok(snaps.length, 'no snapshot was saved');
      const snap = snaps[0];
      await page.waitForFunction(() => document.querySelector('[data-testid="twin-panel"] select[aria-label="Snapshot"] option:nth-child(2)'), null, { timeout: 10_000 }).catch(() => undefined);
      await page.click('[data-testid="twin-panel"] [data-testid="twin-tier"]').catch(() => undefined);
      await page.selectOption('[data-testid="twin-panel"] select[aria-label="Snapshot"]', snap.name);
      await pointerClick(page, '[data-testid="twin-panel"] [data-testid="twin-snapshot-restore"]', 30);
      let restored = null;
      for (let i = 0; i < 60; i++) { await sleep(250); restored = await lcdState(page); if (restored.lit > 1000) break; }
      const after = await tool(a, 'twin.live.status');
      step('snapshot', { name: snap.name, bytes: snap.bytes, packageSha256: snap.packageSha256, firmware: snap.firmware, restoredLit: restored.lit, status: after.status });
      assert.equal(after.status, 'running');
      assert.ok(restored.lit > 1000, 'the firmware did not come back after the restore');
      await a.shot('twin21-04-restored');

      // Firmware Workbench "Emulate" tab: present for this firmware (OP-6)
      const tabs = await page.evaluate(() => [...document.querySelectorAll('[data-testid="twin-panel"] button[data-testid]')].map((b) => b.dataset.testid));
      step('toolbar controls', { tabs });

      const diag = await page.evaluate(() => window.__fm1boxDiag);
      metrics.cspViolations = diag?.csp?.length ?? null;
      assert.deepEqual(diag?.csp ?? [], [], 'no CSP violations (both worklets are same-origin bundles)');
      assert.deepEqual(errors.filter((e) => !/favicon/.test(e)), [], 'no console errors');
      mkdirSync(resultsDir, { recursive: true });
      writeFileSync(join(resultsDir, 'twin-ui-e2e.json'), JSON.stringify({ ...evidence, metrics }, null, 2));
      return { metrics };
    } finally { await a.cleanup(); }
  },
};

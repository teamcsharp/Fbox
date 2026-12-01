// Hardware tier on a REAL attached FM-1 (OP-8.1/8.2; operator decision 2026-12-01: record its USB audio and
// MIDI, send note on/off and CC, send the documented read-only identity query; NOTHING that changes its
// firmware or settings). Evidence: pairing, identity, a short note sequence captured as WAV + MID + analysis,
// RMS on notes vs between notes, MIDI-to-audio latency, drift, and a hardware-vs-emulator comparison when the
// matching firmware package is available. If no FM-1 is attached the result is BLOCKED, never PASS.
//
// The only SysEx this test ever sends is the 0x11 identity query, in the two documented forms (plain and
// "full", packages/bridge/src/protocol.ts encodeIdentityQuery; RE 11-ota-protocol.md:33, fm1-dev wiki
// MIDI-and-USB.md:130). Both byte strings are asserted against the documented constants before sending.
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { basename, join, resolve } from 'node:path';

const vendorRoots = [resolve(process.cwd(), 'vendor'), resolve(process.cwd(), '../vendor'), resolve(process.cwd(), '../../vendor')];
const findVendor = (rel) => vendorRoots.map((r) => join(r, rel)).find((p) => existsSync(p)) ?? null;
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- the identity query (read-only), built and checked here --------------------------------------------------
function pack7(bytes) {
  const out = []; let bits = 0, value = 0;
  for (const b of bytes) { value |= (b & 0xff) << bits; bits += 8; while (bits >= 7) { out.push(value & 0x7f); value >>>= 7; bits -= 7; } }
  if (bits) out.push(value & 0x7f);
  return out;
}
function unpack7(bytes) {
  const out = []; let bits = 0, value = 0;
  for (const b of bytes) { if (b > 0x7f) return null; value |= b << bits; bits += 7; if (bits >= 8) { out.push(value & 0xff); value >>>= 8; bits -= 8; } }
  return out;
}
function identityQuery(full) {
  const payload = full ? [1] : [];
  const sum = payload.reduce((s, b) => (s + b) & 0xff, 0);
  const raw = [0x00, 0x59, 0x11, payload.length & 0xff, 0, 0, ...payload, ~sum & 0xff];
  return [0xf0, ...pack7(raw), 0xf7];
}
const DOCUMENTED_PLAIN_QUERY = [0xf0, 0x00, 0x32, 0x45, 0x00, 0x00, 0x00, 0x40, 0x7f, 0xf7];
function decodeIdentity(msg) {
  if (msg[0] !== 0xf0 || msg[msg.length - 1] !== 0xf7) return null;
  const raw = unpack7(msg.slice(1, -1));
  if (!raw || raw[0] !== 0x00 || raw[1] !== 0x59 || raw[2] !== 0x11) return null;
  const n = raw[3] | (raw[4] << 8) | (raw[5] << 16);
  const payload = raw.slice(6, 6 + n);
  let text = '';
  for (const b of payload) { if (!b) break; text += String.fromCharCode(b); }
  return { text, payloadBytes: payload.length };
}
/** Identity table excerpt (packages/bridge/src/identity.ts, from the fm1-dev wiki Update-Protocol:181-197). */
function familyOf(text) {
  if (/^FM-1_01[456]$/.test(text) || /^FM-1_0(0[89]|1[0-3])$/.test(text)) return { family: 'stock', name: 'M-VAVE stock' };
  if (/^(FM1_OFFICIAL_OPEN|FM1_COMMUNITY_\d+|FM-1_8\d{6})$/.test(text)) return { family: 'fm1-open', name: 'M-VAVE FM1 Open' };
  if (/^FM-1_900$/.test(text)) return { family: 'felucca-family', name: 'SLOOP / ORBIT' };
  if (/^FM-1_91\d$/.test(text)) return { family: 'felucca-family', name: 'Felucca' };
  if (/^FM-1_9[3789]\d$/.test(text)) return { family: 'felucca-family', name: 'Felucca-family firmware' };
  if (/^FM-1_7\d\d$/.test(text)) return { family: 'unknown', name: 'Optimist / PERF-1 range (wiki identity table)' };
  return { family: 'unknown', name: null };
}

/**
 * Local .fwsc packages whose identity markers equal `text` (the identity a package installs is stored in its
 * first 20 marker bytes: char i = (marker - i - 1) & 0xff, 125 = none; packages/hub/src/fwsc.ts).
 */
function packagesWithIdentity(text) {
  const roots = vendorRoots.filter((r) => existsSync(r));
  const found = [];
  const walk = (d, depth) => {
    let entries = [];
    try { entries = readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const p = join(d, e.name);
      if (e.isDirectory()) { if (depth < 8) walk(p, depth + 1); continue; }
      if (!e.name.toLowerCase().endsWith('.fwsc')) continue;
      const b = readFileSync(p);
      if (b.length < 20 * 48) continue;
      let s = '';
      for (let i = 0; i < 20; i++) { const m = b[i * 48 + 47]; if (m === 125) break; s += String.fromCharCode((m - i - 1) & 0xff); }
      if (s === text) found.push({ path: p, sha256: sha256(b) });
    }
  };
  for (const r of roots) walk(r, 0);
  const seen = new Set();
  return found.filter((f) => (seen.has(f.sha256) ? false : (seen.add(f.sha256), true)));
}

async function tool(a, name, input) {
  const r = await a.tool(name, input ?? {});
  if (!r.ok) throw Object.assign(new Error(`${name} failed: ${r.error.code}: ${r.error.message}`), { code: r.error.code });
  return r.data;
}
const FM1_NAME = /fm-?1|felucca|sloop|dinghy|orbit|m-?vave/i;

export const tests = {
  async 'capture a real FM-1 and compare it with the emulator'({ launchApp, resultsDir }) {
    const a = await launchApp();
    const { page } = a;
    const out = { schema: 'fm1box.twin.hardware-e2e/1', ranAt: new Date().toISOString(), operatorDecision: 'docs/backlog.md "Operator decisions (2026-12-01)": play + capture approved; identity query only; no update-mode/flash/erase', simulated: false, validatedOnHardware: false };
    const outDir = join(resultsDir, 'twin-hardware');
    const finish = (status, extra = {}) => { mkdirSync(resultsDir, { recursive: true }); writeFileSync(join(resultsDir, 'twin-hardware-capture.json'), JSON.stringify({ ...out, status, ...extra }, null, 2)); };
    try {
      await page.waitForSelector('.fm-app[data-ready="true"]');
      const tools = await page.evaluate(() => window.fm1box.listTools());
      const names = new Set((Array.isArray(tools) ? tools : tools.tools ?? []).map((t) => t.name ?? t));
      if (!names.has('twin.capture.start')) { finish('BLOCKED', { reason: 'Twin not wired into this build' }); return { status: 'BLOCKED', reason: 'the Twin is not wired into this build (no twin.capture.* tools): build with packages/twin/e2e/electron.vite.twin.config.mjs or after the PM wiring' }; }
      const project = await tool(a, 'project.create', { name: 'Twin hardware e2e' });

      // ---- 1. devices + pairing ---------------------------------------------------------------------
      let dev = await tool(a, 'twin.capture.devices');
      const findPorts = () => ({ out: dev.devices.find((d) => d.kind === 'midi-out' && FM1_NAME.test(d.label)), in: dev.devices.find((d) => d.kind === 'midi-in' && FM1_NAME.test(d.label)) });
      // ports of a just-started window can still be arriving: look once more before deciding nothing is attached
      if (!findPorts().out) { await sleep(2500); dev = await tool(a, 'twin.capture.devices'); }
      const midiOut = findPorts().out;
      const midiIn = findPorts().in;
      const best = dev.pairing.best;
      out.devices = dev.devices.map((d) => ({ kind: d.kind, label: d.label, isFm1: d.isFm1 }));
      out.pairingBefore = dev.pairing;
      console.log('devices', JSON.stringify(out.devices), dev.pairing.note);
      if (!midiOut || !best) {
        const reason = `no FM-1 is attached (MIDI out matching ${FM1_NAME}: ${midiOut ? midiOut.label : 'none'}; best audio input: ${best ? best.label : 'none'})`;
        finish('BLOCKED', { reason });
        return { status: 'BLOCKED', reason };
      }

      // ---- 2. identity: the documented read-only 0x11 query, plain and full ----------------------------
      const plain = identityQuery(false), full = identityQuery(true);
      assert.deepEqual(plain, DOCUMENTED_PLAIN_QUERY, 'the plain identity query must be byte-identical to the documented one');
      // full form: pack7(00 59 11 01 00 00 01 FE) = 10 bytes inside F0 ... F7
      assert.equal(full.length, 12);
      assert.deepEqual(unpack7(full.slice(1, -1)).slice(0, 8), [0x00, 0x59, 0x11, 0x01, 0x00, 0x00, 0x01, 0xfe]);
      const identity = await page.evaluate(async ({ outName, inName, queries }) => {
        const access = await navigator.requestMIDIAccess({ sysex: true });
        let output = null, input = null;
        access.outputs.forEach((p) => { if (p.name === outName) output = p; });
        access.inputs.forEach((p) => { if (p.name === inName) input = p; });
        if (!output) return { error: `output "${outName}" not found` };
        const replies = [];
        if (input) input.onmidimessage = (e) => { if (e.data && e.data[0] === 0xf0) replies.push(Array.from(e.data)); };
        for (const q of queries) { output.send(q); await new Promise((r) => setTimeout(r, 700)); }
        await new Promise((r) => setTimeout(r, 500));
        if (input) input.onmidimessage = null;
        return { replies, sent: queries.length, inputFound: !!input };
      }, { outName: midiOut.label, inName: midiIn?.label ?? '', queries: [plain, full] });
      const decoded = (identity.replies ?? []).map(decodeIdentity).filter(Boolean);
      const text = decoded.map((d) => d.text).sort((x, y) => y.length - x.length)[0] ?? null;
      out.identity = { queries: { plain: plain.map((b) => b.toString(16).padStart(2, '0')).join(' '), full: full.map((b) => b.toString(16).padStart(2, '0')).join(' ') }, replies: (identity.replies ?? []).length, texts: decoded.map((d) => d.text), identityText: text, ...familyOf(text ?? ''), error: identity.error ?? null };
      console.log('identity', JSON.stringify(out.identity));

      // ---- 3. operator-style probe through the Device tab (real pointer) -----------------------------
      await page.click('.fm-workspace-tabs [data-tab="testing"]');
      await page.locator('[data-testid="dock"] .dv-default-tab', { hasText: 'Twin I/O' }).click();
      await page.click('[data-testid="twin-io-panel"] [data-tab="device"]');
      await page.waitForSelector('[data-testid="twin-pairing"]', { timeout: 15_000 });
      await page.selectOption('[data-testid="twin-device-midi-out"]', midiOut.id);
      const probeBtn = page.locator(`[data-testid="twin-pairing"] tr[data-candidate="${best.audioDeviceId}"] [data-testid="twin-device-probe"]`);
      const pb = await probeBtn.boundingBox();
      await page.mouse.move(pb.x + pb.width / 2, pb.y + pb.height / 2); await page.mouse.down(); await sleep(60); await page.mouse.up();
      await page.waitForFunction((id) => document.querySelector(`[data-testid="twin-pairing"] tr[data-candidate="${id}"]`)?.textContent?.includes('Probing'), best.audioDeviceId, { timeout: 5_000 }).catch(() => undefined);
      await page.waitForFunction((id) => !document.querySelector(`[data-testid="twin-pairing"] tr[data-candidate="${id}"]`)?.textContent?.includes('Probing'), best.audioDeviceId, { timeout: 20_000 });
      await sleep(500);
      const afterProbe = await tool(a, 'twin.capture.devices');
      const cand = afterProbe.pairing.candidates.find((c) => c.audioDeviceId === best.audioDeviceId);
      out.pairingAfterProbe = { confidence: cand?.confidence ?? null, evidence: cand?.evidence ?? [], label: cand?.label ?? null };
      console.log('probe', JSON.stringify(out.pairingAfterProbe));
      await a.shot('twin20-01-device-tab');

      // ---- 4. capture a note sequence (channel 1): 300 ms notes every 2.5 s, so each release tail has
      //         died away before "between notes" is measured (1.2 s after each note-off) ------------------
      const notes = [60, 64, 67, 72];
      const script = notes.flatMap((n, i) => [{ atMs: 800 + i * 2500, midi: [0x90, n, 100] }, { atMs: 1100 + i * 2500, midi: [0x80, n, 0] }]);
      const started = await tool(a, 'twin.capture.start', { audioInputId: best.audioDeviceId, midiInId: midiIn?.id, midiOutId: midiOut.id, script, name: 'hw-e2e-notes', maxMs: 30_000, releaseGuardMs: 1200 });
      out.captureStart = { device: started.device, warnings: started.warnings };
      out.script = { notes, onMs: 300, periodMs: 2500, channel: 1, velocity: 100, releaseGuardMs: 1200 };
      await sleep(11_500);
      const status = await tool(a, 'twin.capture.status');
      const saved = await tool(a, 'twin.capture.stop');
      await a.shot('twin20-02-captured');
      out.capture = saved;
      console.log('capture', JSON.stringify({ seconds: saved.seconds, latencyMs: saved.latencyMs, rmsOn: saved.rmsOnMedianDb, rmsOff: saved.rmsOffMedianDb, floor: saved.floorDb, health: saved.health, drift: saved.drift?.map((d) => [d.kind, d.ppm, d.confidence]), warnings: saved.warnings }));
      out.statusDuringCapture = { state: status.state, counters: status.counters };
      mkdirSync(outDir, { recursive: true });
      for (const f of [saved.files.wav.path, saved.files.mid.path, saved.files.manifest.path]) copyFileSync(f, join(outDir, basename(f)));
      const record = JSON.parse(readFileSync(saved.files.manifest.path, 'utf8'));
      out.capture.perNote = record.activity.notes.map((n) => ({ note: n.note, latencyMs: n.latencyMs, rmsOnDb: n.rmsOnDb }));
      out.capture.gaps = record.activity.gaps.map((g) => g.rmsDb);
      out.capture.timeline = record.timeline;
      out.capture.manifestSha256 = sha256(readFileSync(saved.files.manifest.path));

      // ---- 5. hardware vs emulator: the package whose identity markers equal the device's identity reply ----
      const matches = text ? packagesWithIdentity(text) : [];
      out.firmwareMatch = { identityText: text, packages: matches.map((m) => ({ path: m.path, sha256: m.sha256 })), rule: 'package identity markers == device 0x11 identity reply' };
      if (matches.length) {
        const pkg = matches[0];
        const before = new Set((await tool(a, 'twin.sources')).library.map((l) => `${l.id}@${l.versions.join('|')}`));
        await tool(a, 'hub.importLocal', { path: pkg.path });
        const lib = await tool(a, 'hub.library');
        const item = lib.items.find((i) => (i.packages ?? []).some((p) => p.sha256 === pkg.sha256 && p.present));
        const version = item?.packages.find((p) => p.sha256 === pkg.sha256)?.version;
        if (item) {
          try {
            const cmp = await tool(a, 'twin.capture.compare', { capture: saved.files.manifest.path, firmwareId: item.id, version });
            out.comparison = { firmware: `${item.name} ${version}`, packageSha256: pkg.sha256, identityMatch: matches.length === 1 ? 'unique: exactly one local package carries this identity' : `ambiguous: ${matches.length} packages carry this identity; the first was used`, ...cmp };
            copyFileSync(cmp.reportPath, join(outDir, basename(cmp.reportPath)));
          } catch (err) { out.comparison = { error: String(err.message ?? err) }; }
        } else out.comparison = { skipped: `the imported package was not found in the library (before: ${[...before].join(', ')})` };
      } else out.comparison = { skipped: text ? `no local package carries the identity "${text}"` : 'the device did not answer the identity query' };
      console.log('comparison', JSON.stringify(out.comparison?.measured ?? out.comparison));

      // ---- 6. what this run shows ---------------------------------------------------------------------
      const heard = saved.latencyMs?.detected ?? 0;
      out.findings = {
        notesHeard: `${heard}/${notes.length}`,
        rmsRisesOnNotes: saved.rmsOnMedianDb !== null && (saved.rmsOffMedianDb === null || saved.rmsOnMedianDb - saved.rmsOffMedianDb >= 20),
        nearSilenceBetween: saved.rmsOffMedianDb === null || saved.rmsOffMedianDb <= -45,
        latencyMedianMs: saved.latencyMs?.median ?? null,
        note: 'Latency is MIDI send -> audio onset through the whole USB path (host MIDI out, firmware, USB audio in, OS/browser buffering), mapped through the capture timeline fit.',
      };
      finish('PASS');
      assert.ok(heard >= 3, `the device was heard on ${heard} of ${notes.length} notes`);
      assert.ok(out.findings.rmsRisesOnNotes, `RMS on notes ${saved.rmsOnMedianDb} dB vs between notes ${saved.rmsOffMedianDb} dB`);
      assert.ok(out.findings.nearSilenceBetween, `between notes ${saved.rmsOffMedianDb} dBFS is not near silence`);
      return { metrics: { latencyMedianMs: out.findings.latencyMedianMs, rmsOnDb: saved.rmsOnMedianDb, rmsOffDb: saved.rmsOffMedianDb, floorDb: saved.floorDb, comparisonPass: out.comparison?.pass ?? null } };
    } catch (err) {
      finish('FAIL', { error: String(err?.stack ?? err) });
      throw err;
    } finally { await a.cleanup(); }
  },
};

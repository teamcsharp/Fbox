// Physical FM-1: detection and the documented READ-ONLY identity query (mandate §15, §19; operator decision
// 2026-12-01 (a)). Real hardware evidence, recorded in tests/results/bridge-hardware.json.
//
// What this test may send to the device: SysEx frames with command 0x11 (identity query) ONLY — the plain form and
// the documented one-byte-body form [hugelton__felucca-bsp/chip/ota.c:5-14,160-181]. Every outgoing message is
// decoded and checked before it is sent; anything else aborts the test before a byte leaves. No update-mode, erase,
// write, soft-key or capability command is ever sent from here (operator decision (b)/(c): not authorized).
//
// Status: PASS only when a device answered the identity query. BLOCKED (never PASS) when no device is attached or
// the MIDI port cannot be opened. The bytes are interpreted by the bridge's own pure code (protocol.ts, identity.ts),
// loaded through Vite's SSR loader, so the evidence uses exactly the decoder the app uses.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

/** USB ids from docs/device-io-design.md §2 (rows 1, 2, 4, 5, 7). Used to describe what the OS sees; never to decide. */
const KNOWN_USB = {
  '4C4A:C755': 'M-VAVE stock firmware running (USB-MIDI)',
  '4D4A:4155': 'M-VAVE stock update loader (ota-FM-1_015)',
  '1209:0001': 'Felucca-family firmware running (Felucca, SLOOP, Dinghy, fm1-base, RemoteFM1)',
  '1209:0002': 'Felucca-family update loader (ota-FM-1_900)',
  '4C4A:8057': 'JieLi mask-ROM download mode (mass storage WL82 UBOOT1.00)',
};

/** Read-only OS device list (Windows PnP). No handle to the device is opened. */
function usbDevices() {
  if (process.platform !== 'win32') return { queried: false, reason: `USB enumeration is implemented for Windows only (this host: ${process.platform})`, devices: [] };
  const ps = "Get-PnpDevice -PresentOnly | Where-Object { $_.InstanceId -match '^USB\\\\VID_(4C4A|4D4A|1209)&PID_[0-9A-F]{4}' } | Select-Object Status,Class,FriendlyName,InstanceId | ConvertTo-Json -Compress";
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { encoding: 'utf8', timeout: 30_000, windowsHide: true });
  if (r.status !== 0) return { queried: false, reason: `Get-PnpDevice failed: ${(r.stderr || r.error?.message || '').trim().slice(0, 300)}`, devices: [] };
  const text = r.stdout.trim();
  const raw = text ? JSON.parse(text) : [];
  const list = Array.isArray(raw) ? raw : [raw];
  const devices = list.map((d) => {
    const m = /^USB\\VID_([0-9A-F]{4})&PID_([0-9A-F]{4})(&MI_([0-9A-F]{2}))?/i.exec(d.InstanceId) ?? [];
    const id = m[1] ? `${m[1].toUpperCase()}:${m[2].toUpperCase()}` : null;
    return { usb: id, interface: m[4] ?? null, status: d.Status, class: d.Class, name: d.FriendlyName, instanceId: d.InstanceId, meaning: id ? KNOWN_USB[id] ?? 'not an id documented for the FM-1' : null };
  });
  return { queried: true, reason: null, devices };
}

/** The bridge's pure protocol + identity modules, loaded from TypeScript source with Vite's SSR loader. */
async function loadBridge(systemDir) {
  const req = createRequire(realpathSync(join(systemDir, 'node_modules/vitest/package.json')));
  const { createServer } = await import(pathToFileURL(req.resolve('vite')).href);
  const server = await createServer({ root: systemDir, configFile: false, logLevel: 'error', appType: 'custom', server: { middlewareMode: true, hmr: false, ws: false }, optimizeDeps: { noDiscovery: true, include: [] } });
  try {
    const protocol = await server.ssrLoadModule('/packages/bridge/src/protocol.ts');
    const identity = await server.ssrLoadModule('/packages/bridge/src/identity.ts');
    // pure planning only (no device I/O): the route the app plans for the attached unit (OP-14)
    const pkg = await server.ssrLoadModule('/packages/bridge/src/package.ts');
    const planner = await server.ssrLoadModule('/packages/bridge/src/planner.ts');
    return { ...protocol, ...identity, analyzePackage: pkg.analyzePackage, packageFactsJson: pkg.packageFactsJson, planFlash: planner.planFlash };
  } finally { await server.close(); }
}

/** Renderer side: Web MIDI port list (sends nothing). */
async function listPorts(page) {
  return page.evaluate(async () => {
    const a = await navigator.requestMIDIAccess({ sysex: true });
    const map = (p) => ({ id: p.id, name: p.name ?? '', manufacturer: p.manufacturer ?? '', state: p.state === 'disconnected' ? 'disconnected' : 'connected' });
    return { sysexEnabled: a.sysexEnabled, inputs: [...a.inputs.values()].map(map), outputs: [...a.outputs.values()].map(map) };
  });
}

/** Renderer side: open one pair, send the given (pre-checked) messages, collect everything received. */
async function exchange(page, pair, messages, windowMs) {
  return page.evaluate(async ([inputId, outputId, msgs, ms]) => {
    const a = await navigator.requestMIDIAccess({ sysex: true });
    const input = [...a.inputs.values()].find((p) => p.id === inputId);
    const output = [...a.outputs.values()].find((p) => p.id === outputId);
    if (!input || !output) return { error: 'port not found', wire: [] };
    const t0 = performance.now();
    const wire = [];
    let realtime = 0;
    // System realtime bytes (F8 clock etc.) are counted, not logged: some firmware streams MIDI clock continuously.
    const onMsg = (e) => { if (!e.data) return; if (e.data.length === 1 && e.data[0] >= 0xf8) { realtime++; return; } wire.push({ t: Math.round(performance.now() - t0), dir: 'rx', bytes: [...e.data] }); };
    try {
      await Promise.race([Promise.all([input.open(), output.open()]), new Promise((_, rej) => setTimeout(() => rej(new Error('opening the MIDI port timed out')), 5000))]);
    } catch (err) { return { error: `port could not be opened: ${err?.message ?? err}`, wire }; }
    input.addEventListener('midimessage', onMsg);
    try {
      for (const m of msgs) {
        wire.push({ t: Math.round(performance.now() - t0), dir: 'tx', bytes: m });
        output.send(m);
        await new Promise((r) => setTimeout(r, ms));
      }
    } finally {
      input.removeEventListener('midimessage', onMsg);
      await Promise.allSettled([input.close(), output.close()]);
    }
    return { error: null, wire, realtime };
  }, [pair.inputId, pair.outputId, messages.map((m) => [...m]), windowMs]);
}

export const tests = {
  async 'FM-1 detection and read-only identity (real hardware)'({ launchApp, systemDir, resultsDir }) {
    const evidence = {
      schema: 1, test: 'tests/e2e/22-bridge-hardware.e2e.mjs', ranAt: new Date().toISOString(), host: { platform: process.platform, arch: process.arch, node: process.version },
      authorization: 'Operator decision 2026-12-01 (a): device detection and the documented read-only identity query (cmd 0x11) only. Flashing (b) and extraction (c) are not authorized and were not attempted.',
      operatorStated: { usb: '4C4A:C755', midiPortName: 'FM-1 Midi' },
      status: 'BLOCKED', reason: null, usb: null, midi: null, candidates: [], exchanges: [], identity: null, stability: null, appTools: null,
      commandsSent: [], onlyIdentityQueriesSent: true, discrepancies: [], notes: [],
    };
    const save = () => writeFileSync(join(resultsDir, 'bridge-hardware.json'), JSON.stringify(evidence, null, 2));
    const bridge = await loadBridge(systemDir);
    const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, '0')).join(' ');
    /** Hard guard: only command-0x11 frames may leave. Throws before sending anything else. */
    const guard = (msg) => {
      const f = bridge.decodeFrame(msg);
      if (!f || f.command !== bridge.CMD.IDENTITY || f.payload.length > 1) throw new Error(`refusing to send ${hex(msg)}: not an identity query`);
      return msg;
    };
    const plain = guard(bridge.encodeIdentityQuery());
    const full = guard(bridge.encodeIdentityQuery(true));

    evidence.usb = usbDevices();
    const usbIds = evidence.usb.devices.filter((d) => !d.interface).map((d) => d.usb);
    if (evidence.usb.queried && usbIds.length && !usbIds.includes(evidence.operatorStated.usb)) {
      evidence.discrepancies.push(`The operator stated USB ${evidence.operatorStated.usb}; the OS reports ${usbIds.join(', ')} (${usbIds.map((u) => KNOWN_USB[u] ?? 'unknown').join('; ')}).`);
    }

    const a = await launchApp();
    try {
      await a.page.waitForSelector('.fm-app[data-ready="true"]', { timeout: 60_000 });
      evidence.midi = await listPorts(a.page);
      const pairs = bridge.pairPorts(evidence.midi.inputs, evidence.midi.outputs, { mode: 'any' });
      evidence.candidates = pairs.map((p) => ({ inputId: p.input.id, outputId: p.output.id, name: p.input.name }));
      if (evidence.midi.inputs.length && !evidence.midi.inputs.some((p) => p.name === evidence.operatorStated.midiPortName)) {
        evidence.discrepancies.push(`No MIDI port is named "${evidence.operatorStated.midiPortName}"; inputs: ${evidence.midi.inputs.map((p) => `"${p.name}"`).join(', ') || 'none'}.`);
      }
      if (!pairs.length) {
        evidence.reason = evidence.usb.devices.length
          ? `USB shows ${usbIds.join(', ')} but no MIDI port with a name the official updater matches (inputs: ${evidence.midi.inputs.map((p) => p.name).join(', ') || 'none'}).`
          : 'No FM-1 is attached: no matching MIDI port and no FM-1 USB id.';
        save();
        return { status: 'BLOCKED', reason: evidence.reason };
      }
      if (pairs.length > 1) evidence.notes.push(`${pairs.length} candidate ports; each is asked separately.`);

      const decodeWire = (wire) => wire.map((w) => ({ t: w.t, dir: w.dir, hex: hex(w.bytes), summary: bridge.describeMessage(w.bytes).summary }));
      const replyOf = (wire) => {
        for (const w of wire) if (w.dir === 'rx') { const f = bridge.decodeFrame(w.bytes); if (f?.command === bridge.CMD.IDENTITY) { const r = bridge.decodeIdentityReply(f.payload); if (r) return r; } }
        return null;
      };
      const found = [];
      for (const pair of evidence.candidates) {
        let reply = null;
        let realtime = 0;
        const log = [];
        for (let attempt = 0; attempt < 2 && !reply; attempt++) {
          const x = await exchange(a.page, pair, [plain], 750);
          log.push(...x.wire);
          realtime += x.realtime ?? 0;
          if (x.error) { evidence.exchanges.push({ port: pair.name, error: x.error, wire: decodeWire(log), realtimeBytesIgnored: realtime }); break; }
          reply = replyOf(x.wire);
        }
        // felucca-bsp answers only NAME_ + three digits to the plain query and the whole identity to body 01.
        let fullAnswered = null;
        if (reply && !/^ota-/i.test(reply.text) && /_\d{3}$/.test(reply.text)) {
          const x = await exchange(a.page, pair, [full], 400);
          log.push(...x.wire);
          realtime += x.realtime ?? 0;
          const r2 = replyOf(x.wire);
          fullAnswered = !!r2;
          if (r2 && r2.text.startsWith(reply.text)) reply = r2;
        }
        if (!evidence.exchanges.some((e) => e.port === pair.name)) evidence.exchanges.push({ port: pair.name, error: null, wire: decodeWire(log), realtimeBytesIgnored: realtime, fullIdentityQueryAnswered: fullAnswered });
        if (reply) found.push({ pair, reply });
      }
      evidence.commandsSent = [...new Set(evidence.exchanges.flatMap((e) => e.wire.filter((w) => w.dir === 'tx').map((w) => w.summary)))];
      evidence.onlyIdentityQueriesSent = evidence.exchanges.every((e) => e.wire.filter((w) => w.dir === 'tx').every((w) => { const f = bridge.decodeFrame(w.hex.split(' ').map((h) => parseInt(h, 16))); return f?.command === bridge.CMD.IDENTITY; }));
      assert.equal(evidence.onlyIdentityQueriesSent, true, 'only identity queries may have been sent');

      if (!found.length) {
        const errs = evidence.exchanges.filter((e) => e.error).map((e) => `${e.port}: ${e.error}`);
        evidence.reason = errs.length ? `The MIDI port could not be used (${errs.join('; ')}). Close other MIDI software and run again.` : 'A matching MIDI port is present but nothing answered the identity query.';
        evidence.status = errs.length ? 'BLOCKED' : 'FAIL';
        save();
        if (evidence.status === 'FAIL') throw new Error(evidence.reason);
        return { status: 'BLOCKED', reason: evidence.reason };
      }
      const { pair, reply } = found[0];
      const id = bridge.readDeviceIdentity({ portName: pair.name, reply });
      evidence.identity = {
        port: pair.name, identityText: id.identityText, product: id.product, firmwareFamily: id.firmwareFamily, firmwareName: id.firmwareName, version: id.version,
        loaderState: id.loaderState, confidence: id.confidence, flashJedecId: id.flashJedecId === null ? null : bridge.formatJedec(id.flashJedecId), hardwareRevisionHints: id.hardwareRevisionHints, notes: id.notes,
        deviceKey: bridge.deviceKey(id), rawReplyText: reply.text,
      };
      if (found.length > 1) evidence.notes.push(`${found.length} devices answered; the first is recorded. The bridge refuses to flash while more than one answers.`);

      // Connection stability: three more plain identity queries on the same port.
      const texts = [];
      for (let i = 0; i < 3; i++) {
        const x = await exchange(a.page, pair, [plain], 750);
        const r = replyOf(x.wire);
        if (r) texts.push(r.text);
      }
      evidence.stability = { attempts: 3, replies: texts.length, identical: texts.length === 3 && texts.every((t) => t === texts[0]), texts: [...new Set(texts)] };

      // The product tools, when the desktop has wired the bridge (CR: registerBridgeTools in main/services.ts).
      const list = await a.tool('tools.list', { family: 'device' });
      const names = list.ok ? list.data.map((t) => t.name) : [];
      if (names.includes('device.identify') && id.firmwareFamily !== 'fm1-open') {
        const scan = await a.tool('device.scan', {});
        const ident = await a.tool('device.identify', { midiInputId: pair.inputId, midiOutputId: pair.outputId });
        evidence.appTools = { wired: true, scan: scan.ok ? { candidates: scan.data.candidates } : scan.error, identify: ident.ok ? { identity: ident.data.identity, firmwareFamily: ident.data.firmwareFamily, version: ident.data.version, loaderState: ident.data.loaderState, confidence: ident.data.confidence, state: ident.data.state, wire: ident.data.wire } : ident.error };
        if (ident.ok) {
          assert.equal(ident.data.identity, id.identityText, 'device.identify must report the identity read directly');
          const tx = (ident.data.wire ?? []).filter((w) => w.dir === 'tx');
          assert.ok(tx.every((w) => /identity/.test(w.summary)), `device.identify sent only identity queries: ${tx.map((w) => w.summary).join(', ')}`);
        }
      } else {
        evidence.appTools = { wired: names.includes('device.identify'), note: names.includes('device.identify') ? 'not called: an FM1 Open identity would add the 0x31 capability query, which the operator has not authorized' : 'the desktop app does not register the device.* tools yet (bridge not wired); the identity was read through the app window\'s Web MIDI with the bridge decoder' };
      }

      // OP-14: the plan the app produces for this unit -> M-VAVE stock V16 (computed from the identity just read and the
      // vendored V16 package; nothing more is sent to the device)
      const v16Path = [join(systemDir, '../vendor/firmware-sources/m-vave/fm-1-V16/FM-1.fwsc'), join(systemDir, 'vendor/firmware-sources/m-vave/fm-1-V16/FM-1.fwsc')].find((x) => existsSync(x));
      if (v16Path) {
        const facts = bridge.packageFactsJson(bridge.analyzePackage(new Uint8Array(readFileSync(v16Path))));
        const plan = facts.ok ? bridge.planFlash(id, facts) : null;
        evidence.planToStockV16 = plan ? { package: { path: v16Path, identity: facts.identity, sha256: facts.sha256 }, route: plan.route, feasibility: plan.feasibility, entry: plan.entry, expectedLoaderIdentity: plan.expectedLoaderIdentity, risk: plan.risk, steps: plan.steps.map((x) => `${x.actor}: ${x.title}`), operatorActions: plan.operatorActions, mayRefuse: plan.mayRefuse, dataLoss: plan.dataLoss, recovery: plan.recovery, sentToDevice: 'nothing (planning is pure)' } : { error: facts.message };
      } else evidence.planToStockV16 = { skipped: 'vendor/firmware-sources/m-vave/fm-1-V16/FM-1.fwsc is absent' };
      assert.equal(evidence.exchanges.every((e) => e.wire.filter((w) => w.dir === 'tx').every((w) => bridge.decodeFrame(w.hex.split(' ').map((h) => parseInt(h, 16)))?.command === bridge.CMD.IDENTITY)), true, 'still only identity queries');

      const usbFm1 = evidence.usb.devices.find((d) => !d.interface && KNOWN_USB[d.usb]);
      if (usbFm1) evidence.notes.push(`USB ${usbFm1.usb} = ${usbFm1.meaning}; identity "${id.identityText}" = ${id.firmwareName ?? id.firmwareFamily} (${id.loaderState}).`);
      evidence.status = 'PASS';
      evidence.reason = `"${id.identityText}" answered on "${pair.name}": ${id.firmwareFamily}${id.firmwareName ? ` (${id.firmwareName})` : ''}, ${id.loaderState}, confidence ${id.confidence}.`;
      save();
      return { status: 'PASS', reason: evidence.reason, metrics: { replies: evidence.stability.replies + 1, candidates: pairs.length } };
    } catch (err) {
      evidence.status = 'FAIL';
      evidence.reason = String(err?.message ?? err);
      save();
      throw err;
    } finally {
      await a.cleanup();
    }
  },
};

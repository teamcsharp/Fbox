/**
 * Update engine against REAL firmware code running in the vendored fm1-emu core (WebAssembly).
 *
 * What this is: the bridge's SysEx stream (identity query, upgrade command, block answers, stage-1 "success")
 * is delivered over the emulator's USB host model to unmodified firmware binaries (M-VAVE stock V15, Felucca
 * 1.8.4) executing instruction by instruction. The device side is therefore the real update code, not the
 * bridge's own simulator.
 *
 * What this is NOT: a full flash. The emulator core does not model the boot path that starts the staged update
 * loader after stage 1 ("a reboot into a new image … not read again from the flash as the loader would" —
 * joakimeriksson__fm1-emu/docs/stock-firmware.md, "Not modelled"), so stage 2 (the write stage) cannot run here.
 * The test asserts stage 1 end to end and then expects the engine's own "loader did not appear" timeout.
 *
 * Needs: packages/bridge/assets/fm1_usb_probe.wasm (built from packages/bridge/native/emu-usb-probe — the
 * shipped fm1_web.wasm has no USB exports) and firmware packages under vendor/ (git-ignored). It is slow
 * (tens of seconds), so it runs only with FM1BOX_EMU_LOADER=1; otherwise each case is SKIPPED with the reason.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseFwsc } from '@fm1box/hub';
import {
  UpdateEngine, classifyLoader, decodeFrame, interpretStage1Stop, decodeIdentityReply, describeMessage, encodeIdentityQuery, portNameMatches, readDeviceIdentity, sha256Hex,
  CMD, type FlashPlan, type UpdateResult,
} from './index';
import { engineOptionsFor } from './testkit';

const here = resolve(__dirname);
const systemDir = resolve(here, '../../..');
const wasmPath = resolve(here, '../assets/fm1_usb_probe.wasm');
const vendorRoots = [resolve(systemDir, 'vendor'), resolve(systemDir, '../vendor')];
const find = (rel: string): string | undefined => vendorRoots.map((r) => resolve(r, rel)).find((p) => existsSync(p));
const STOCK = 'upstream/m-vave__fm1_open/sdk/firmware/FM-1_015.fwsc';
const FELUCCA = 'hub-samples/felucca-1.8.4/felucca-1.8.4.fwsc';
const SLOOP = 'hub-samples/sloop-2.8.5/sloop-2.8.5.fwsc';
const SKIFF = 'firmware-sources/fm1-editor/skiff-v2.7.2/skiff-2.7.2.fwsc';
const STOCK_V16 = 'firmware-sources/m-vave/fm-1-V16/FM-1.fwsc';
const enabled = process.env.FM1BOX_EMU_LOADER === '1';

interface Probe {
  memory: WebAssembly.Memory;
  eu_alloc(n: number): number; eu_boot(p: number, n: number, mhz: number): number; eu_run(n: number): number; eu_ms(): number; eu_resets(): number;
  eu_configured(): number; eu_product(buf: number, cap: number): number; eu_midi_send(p: number, n: number): void; eu_midi_pending(): number;
  eu_midi_take(): number; eu_midi_buf(): number; eu_flash(): number; eu_flash_len(): number;
}

class EmulatedDevice {
  private x: Probe;
  private scratch: number;
  constructor(pkg: Uint8Array) {
    const mod = new WebAssembly.Module(readFileSync(wasmPath));
    this.x = new WebAssembly.Instance(mod, { env: { fm1_jit_compile: () => 0 } }).exports as unknown as Probe;
    const p = this.x.eu_alloc(pkg.length);
    new Uint8Array(this.x.memory.buffer, p, pkg.length).set(pkg);
    if (this.x.eu_boot(p, pkg.length, 100) !== 0) throw new Error('the emulator did not accept the package');
    this.scratch = this.x.eu_alloc(1024);
  }
  run(instructions: number): boolean { return this.x.eu_run(instructions) === 0; }
  get ms(): number { return this.x.eu_ms(); }
  get resets(): number { return this.x.eu_resets(); }
  get product(): string | null {
    if (!this.x.eu_configured()) return null;
    const n = this.x.eu_product(this.scratch, 64);
    return String.fromCharCode(...new Uint8Array(this.x.memory.buffer, this.scratch, n));
  }
  send(bytes: Uint8Array): void {
    new Uint8Array(this.x.memory.buffer, this.scratch, bytes.length).set(bytes);
    this.x.eu_midi_send(this.scratch, bytes.length);
  }
  take(): Uint8Array[] {
    const n = this.x.eu_midi_take();
    if (!n) return [];
    const buf = new Uint8Array(this.x.memory.buffer, this.x.eu_midi_buf(), n).slice();
    const out: Uint8Array[] = [];
    for (let i = 0; i + 2 <= buf.length;) { const len = buf[i]! | (buf[i + 1]! << 8); out.push(buf.slice(i + 2, i + 2 + len)); i += 2 + len; }
    return out;
  }
  flash(start: number, end: number): Uint8Array {
    return new Uint8Array(this.x.memory.buffer, this.x.eu_flash() + start, end - start).slice();
  }
}

interface Stage1Evidence {
  device: string; devicePackageSha256: string; sentPackage: string; sentPackageSha256: string;
  usbProduct: string | null; identity: string | null; result: UpdateResult; hostMessages: Record<string, number>; deviceRequests: number;
  flashBefore: string;
  /** SHA-256 of the boot head and app area [0, 0x93000) before and after: a refusal must leave them untouched. */
  firmwareAreaBefore: string; firmwareAreaAfter: string; plan: FlashPlan;
  stagedLoaderFound: { at: number; bytes: number } | null; updateRecordFound: { at: number; name: string } | null;
  emulatedMs: number; wallMs: number; resets: number;
}

/** Find `needle` in `haystack` on a 16-byte grid offset by 0 or 32 (the loader is staged behind a 32-byte head). */
function findBytes(haystack: Uint8Array, needle: Uint8Array): number {
  outer: for (let i = 0; i + needle.length <= haystack.length; i++) {
    for (let j = 0; j < needle.length; j++) if (haystack[i + j] !== needle[j]) continue outer;
    return i;
  }
  return -1;
}

function runStage1(deviceRel: string, sendRel: string): Stage1Evidence {
  const devicePkg = new Uint8Array(readFileSync(find(deviceRel)!));
  const sendPkg = new Uint8Array(readFileSync(find(sendRel)!));
  const parsed = parseFwsc(sendPkg);
  const dev = new EmulatedDevice(devicePkg);
  const wall0 = Date.now();
  // boot until the emulated host has enumerated the device
  while (!dev.product && dev.ms < 20_000) if (!dev.run(200_000)) throw new Error('the emulated machine halted during boot');
  const usbProduct = dev.product;
  if (!usbProduct) throw new Error('the emulated firmware never enumerated on USB');
  expect(portNameMatches(usbProduct, 'any')).toBe(true);
  // identity, exactly as the tools read it
  dev.take();
  dev.send(encodeIdentityQuery());
  let identityText: string | null = null;
  // Some firmware (Skiff) starts its MIDI service a while after USB enumeration: ask again every 40 slices
  for (let i = 0; i < 3000 && !identityText; i++) {
    if (i > 0 && i % 40 === 0) dev.send(encodeIdentityQuery());
    dev.run(50_000);
    for (const m of dev.take()) { const f = decodeFrame(m); if (f?.command === CMD.IDENTITY) identityText = decodeIdentityReply(f.payload)?.text ?? null; }
  }
  if (!identityText) throw new Error('the emulated firmware did not answer the identity query');
  const identity = readDeviceIdentity({ portName: usbProduct, reply: decodeIdentityReply(decodeFrame(encodeIdentityQueryReplyFor(identityText))!.payload) });
  const flashBefore = sha256Hex(dev.flash(0, 0x100000));
  const firmwareAreaBefore = sha256Hex(dev.flash(0, 0x93000));
  const stagingBefore = dev.flash(0x93000, 0xff000);

  const { options, plan } = engineOptionsFor(sendPkg, identity, { timing: { reconnectMs: 4000, settleMs: 300 } });
  const engine = new UpdateEngine(options);
  const hostMessages: Record<string, number> = {};
  let deviceRequests = 0;
  let result: UpdateResult | null = null;
  let attached = true;
  let resets = dev.resets;
  let lastStaging = stagingBefore;
  let acked = false;
  engine.start(dev.ms, { id: 'emu', name: usbProduct });
  while (!result) {
    for (const e of engine.drain()) {
      if (e.type === 'send') {
        const k = describeMessage(e.bytes);
        const key = k.kind === 'frame' ? `${k.commandName}${k.payloadLength === 16 && /done/.test(k.summary) ? ' (stage ack)' : ''}` : k.kind;
        hostMessages[key] = (hostMessages[key] ?? 0) + 1;
        if (/stage1-done/.test(k.summary)) acked = true;
        if (attached) dev.send(e.bytes);
      } else if (e.type === 'release-port') attached = false;
      else if (e.type === 'finished') result = e.result;
    }
    if (result) break;
    if (!dev.run(acked ? 20_000 : 100_000)) { engine.portLost(dev.ms); continue; }
    if (dev.resets !== resets) {
      // The firmware reset the chip (stage 1 committed). The emulator restarts the APP, not the staged loader.
      resets = dev.resets;
      if (attached) { attached = false; engine.portLost(dev.ms); }
    } else if (acked) lastStaging = dev.flash(0x93000, 0xff000);
    if (attached) for (const m of dev.take()) { if (decodeFrame(m)?.command === CMD.BLOCK) deviceRequests++; engine.receive(m, dev.ms); }
    else dev.take();
    engine.tick(dev.ms);
  }
  // Where did the firmware stage the package's loader? (Felucca: 0xE0000; stock V15: ending at 0xE7F00.)
  const body = parsed.ota.subarray(0x20, 0x20 + 512);
  const at = findBytes(lastStaging, body);
  let record: Stage1Evidence['updateRecordFound'] = null;
  for (let s = 0x1000; s <= lastStaging.length; s += 0x1000) {
    const r = lastStaging.subarray(s - 0x100, s - 0x100 + 80);
    if (r[6] === 0x41 && r[7] === 0x54) { record = { at: 0x93000 + s - 0x100, name: String.fromCharCode(...r.subarray(8, 40)).replace(/\0.*$/, '') }; break; }
  }
  return {
    device: deviceRel, devicePackageSha256: sha256Hex(devicePkg), sentPackage: sendRel, sentPackageSha256: sha256Hex(sendPkg), usbProduct, identity: identityText,
    result: result!, hostMessages, deviceRequests, flashBefore, firmwareAreaBefore, firmwareAreaAfter: sha256Hex(dev.flash(0, 0x93000)), plan,
    stagedLoaderFound: at >= 0 ? { at: 0x93000 + at, bytes: 512 } : null, updateRecordFound: record,
    emulatedMs: dev.ms, wallMs: Date.now() - wall0, resets: dev.resets,
  };
}

/** A 27-byte identity frame for `text` (the reply was already decoded once; this rebuilds it for readDeviceIdentity). */
function encodeIdentityQueryReplyFor(text: string): Uint8Array {
  const p = new Uint8Array(27);
  for (let i = 0; i < text.length; i++) p[i] = text.charCodeAt(i);
  let sum = 0; for (const b of p) sum = (sum + b) & 0xff;
  const raw = [0, 0x59, 0x11, 27, 0, 0, ...p, ~sum & 0xff];
  const out: number[] = [0xf0]; let bits = 0, v = 0;
  for (const b of raw) { v |= b << bits; bits += 8; while (bits >= 7) { out.push(v & 0x7f); v >>>= 7; bits -= 7; } }
  if (bits) out.push(v & 0x7f);
  out.push(0xf7);
  return Uint8Array.from(out);
}

/**
 * `accepts`: the firmware completes stage 1 and stages the loader. `refuses-head`: the firmware compares the package's
 * boot head with the unit's own and refuses within those reads, writing nothing (Skiff, skiff ota.c:466-475). In the
 * emulator the unit's boot head is the one of the package it booted from (Skiff's package carries Felucca's head),
 * so real Skiff code refuses both official versions here — the refusal path of the runbook, not its success path.
 */
const CASES: Array<{ id: string; label: string; device: string; send: string; expect?: 'accepts' | 'refuses-head' }> = [
  { id: 'stock-v15-takes-felucca', label: 'real stock V15 firmware pulls the Felucca 1.8.4 package (stage 1)', device: STOCK, send: FELUCCA },
  { id: 'felucca-takes-sloop', label: 'real Felucca 1.8.4 firmware pulls the SLOOP 2.8.5 package (stage 1)', device: FELUCCA, send: SLOOP },
  { id: 'felucca-takes-stock-v15', label: 'real Felucca 1.8.4 firmware pulls the stock V15 package (stage 1)', device: FELUCCA, send: STOCK },
  { id: 'stock-v15-takes-skiff', label: 'real stock V15 firmware pulls the Skiff 2.7.2 package (stage 1)', device: STOCK, send: SKIFF },
  { id: 'skiff-takes-skiff', label: 'real Skiff 2.7.2 firmware pulls its own package (update within the line, stage 1)', device: SKIFF, send: SKIFF },
  { id: 'skiff-refuses-v16-other-head', label: 'real Skiff 2.7.2 refuses stock V16 whose boot head is not the unit’s: stops within the head reads, nothing written', device: SKIFF, send: STOCK_V16, expect: 'refuses-head' },
];

describe('update engine against real firmware in the emulator (stage 1 only; stage 2 is not modelled by the emulator)', () => {
  const evidence: Array<Record<string, unknown>> = [];
  for (const c of CASES) {
    const missing = !existsSync(wasmPath) ? 'assets/fm1_usb_probe.wasm is not built' : !find(c.device) ? `vendor/${c.device} is absent` : !find(c.send) ? `vendor/${c.send} is absent` : !enabled ? 'set FM1BOX_EMU_LOADER=1 to run (slow)' : '';
    it.skipIf(!!missing)(`${c.label}${missing ? ` [SKIPPED: ${missing}]` : ''}`, () => {
      const e = runStage1(c.device, c.send);
      const loader = classifyLoader(parseFwsc(new Uint8Array(readFileSync(find(c.send)!))).ota);
      evidence.push({ id: c.id, ...e, sentLoaderKind: loader.kind, plan: { route: e.plan.route, feasibility: e.plan.feasibility, risk: e.plan.risk.class, entry: e.plan.entry, expectedLoaderIdentity: e.plan.expectedLoaderIdentity }, routeInterpretation: e.result.ok ? null : interpretStage1Stop(e.plan, e.result.stage1.requests), result: { ...e.result, log: e.result.log.slice(0, 40).concat(e.result.log.slice(-25)) } });
      if (c.expect === 'refuses-head') {
        // the real firmware stopped reading inside the boot head's 32 reads, committed nothing, and carries on
        expect(e.plan.feasibility).toBe('direct');
        expect(e.result.stage1.finished).toBe(false);
        expect(e.result.stage1.requests).toBeGreaterThanOrEqual(4);
        expect(e.result.stage1.requests).toBeLessThanOrEqual(35);
        expect(e.stagedLoaderFound).toBeNull();
        expect(e.firmwareAreaAfter).toBe(e.firmwareAreaBefore);
        expect(e.result.failure).toMatchObject({ kind: 'timeout', deviceState: 'app-running-staging-discarded', stage: 1 });
        expect(interpretStage1Stop(e.plan, e.result.stage1.requests)).toMatch(/boot head is not the one on this unit/);
        return;
      }
      // the real firmware accepted every answer: it requested blocks, reached the end of stage 1 and got "success"
      expect(e.deviceRequests).toBeGreaterThan(4);
      expect(e.result.stage1.finished).toBe(true);
      // At most one request came twice in a row: the firmware reads the loader's first block (or the entry
      // table) twice by design. More would mean it rejected an answer (length or checksum).
      expect(e.result.stage1.repeats).toBeLessThanOrEqual(1);
      expect(e.result.corruptFramesReceived).toBe(0);
      expect(e.hostMessages['enter-update']).toBe(1);
      // the firmware staged the package's loader in its flash, byte for byte
      expect(e.stagedLoaderFound).not.toBeNull();
      // then the emulator cannot start that loader: the engine reports its own, correctly classified, timeout
      expect(e.result.ok).toBe(false);
      expect(e.result.failure).toMatchObject({ kind: 'timeout', deviceState: 'loader-pending-app-intact', stage: 1 });
      expect(e.result.destructiveWriteStarted).toBe(false);
    }, 600_000);
  }
  it('writes the evidence file when the cases ran', () => {
    if (!evidence.length) return;
    const dir = resolve(here, '../evidence');
    mkdirSync(dir, { recursive: true });
    writeFileSync(resolve(dir, 'emu-stage1.json'), JSON.stringify({
      what: 'FM1box update engine vs. real firmware code in the vendored fm1-emu core (emulated USB-MIDI). Stage 1 (verification) only: the emulator does not model the boot into the staged update loader, so the write stage cannot run.',
      notHardware: true, ranAt: new Date().toISOString(), probeWasmSha256: sha256Hex(new Uint8Array(readFileSync(wasmPath))),
      emulator: { upstream: 'https://github.com/joakimeriksson/fm1-emu', commit: '364138f70a030d95d2003dbf16f5d191ffaffe01', version: '0.5.1' },
      host: { platform: process.platform, arch: process.arch, node: process.version }, cases: evidence,
    }, null, 2));
  });
});

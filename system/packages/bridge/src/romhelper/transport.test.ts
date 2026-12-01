/**
 * Consent, HelperRomTransport, the bridge's extraction engine over it, raw-dump interpretation
 * (docs/device-io-design.md §9: T-R5, T-R6, T-R10, T-R11, T-R13, T-R14).
 *
 * The helper here is a scripted fake (testkit.ts) or the in-memory SimRomTransport. Passing tests show that the
 * TypeScript side follows the spec; they are NOT evidence that extraction works on an FM-1 (none has been read).
 */
import { existsSync, readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseFwsc } from '@fm1box/hub';
import { getHardwareProfile } from '@fm1box/project-model';
import { ExtractError, KNOWN_RELEASE_HASHES, SimulatedFm1, analyzeImage, buildSyntheticFirmware, buildSyntheticFlash, examineImage, extractViaRom, hardwareFacts, sha256Hex, STOCK_V15_SHA256 } from '../index';
import { HelperClient, type HelperConnection } from './client';
import { ConsentLedger } from './consent';
import { RomHelperError } from './errors';
import { classifyDump, redactForReport, sectorDiffMap, THIRD_PARTY_STOCK_LAYOUT } from './dumpmap';
import { HELPER_COMMANDS, HELPER_ERROR_CODES, HELPER_LIMITS } from './protocol';
import { SimRomTransport } from './sim-transport';
import { FakeHelper, fakeChannel, testImage, type FakeHelperOptions } from './testkit';
import { HelperRomTransport, type RomTransportEvent } from './transport';
import { checkHello, childChannel } from './supervisor';

const LOADER = new Uint8Array(24064).fill(0x5a);
const LOADER_SHA = sha256Hex(LOADER);
const ack = { ramLoader: true, chipFamilyIdentity: true, powerCycle: true } as const;

async function connection(o: FakeHelperOptions): Promise<{ helper: FakeHelper; conn: HelperConnection; disposed: { n: number } }> {
  const helper = new FakeHelper(o);
  const client = new HelperClient(fakeChannel(helper));
  const hello = await client.hello();
  const disposed = { n: 0 };
  return { helper, disposed, conn: { client, hello, elevated: false, dispose: async () => { disposed.n++; await client.request('quit', {}, { timeoutMs: 200 }).catch(() => undefined); client.close(); } } };
}

function rig(o: FakeHelperOptions = {}, t: Partial<ConstructorParameters<typeof HelperRomTransport>[0]> = {}) {
  let clock = 0;
  const ledger = new ConsentLedger(() => clock);
  const connects = { n: 0 };
  const events: RomTransportEvent[] = [];
  let made: Awaited<ReturnType<typeof connection>> | null = null;
  const transport = new HelperRomTransport({
    connect: async () => { connects.n++; made = await connection(o); return made.conn; },
    consent: ledger,
    loader: () => ({ bytes: LOADER, sha256: LOADER_SHA }),
    waitForDeviceMs: 800, sessionIdleMs: 5000, onEvent: (e) => events.push(e),
    ...t,
  });
  return { ledger, transport, connects, events, helper: () => made!.helper, disposed: () => made!.disposed.n, tick: (ms: number) => { clock += ms; } };
}
const arm = (l: ConsentLedger, bound: string | null = null) => l.issue({ boundInstance: bound, loaderSha256: LOADER_SHA, elevated: true, source: 'user', acknowledged: ack, ttlMs: 120_000 });

describe('consent (T-R5)', () => {
  it('is single use, expires, binds to an instance and can be revoked', () => {
    let now = 1000;
    const l = new ConsentLedger(() => now);
    expect(() => l.consume('a')).toThrow(expect.objectContaining({ code: 'rom_consent_required' }));
    arm(l);
    expect(l.consume('USBSTOR\\X').boundInstance).toBe('USBSTOR\\X');
    expect(() => l.consume('USBSTOR\\X')).toThrow(expect.objectContaining({ code: 'rom_consent_required' }));
    arm(l);
    now += 120_001;
    expect(l.peek()).toBeNull();
    arm(l, 'A');
    expect(() => l.consume('B')).toThrow(expect.objectContaining({ code: 'rom_candidate_changed' }));
    arm(l);
    l.revoke('test');
    expect(l.peek()).toBeNull();
    const t = l.issue({ boundInstance: null, loaderSha256: LOADER_SHA, elevated: false, source: 'agent', acknowledged: ack, ttlMs: 5 });
    expect(t.expiresAt - t.issuedAt).toBe(30_000);
    expect(() => l.issue({ boundInstance: null, loaderSha256: LOADER_SHA, elevated: false, source: 'user', acknowledged: { ...ack, powerCycle: false } as never, ttlMs: 60_000 })).toThrow();
  });
});

describe('HelperRomTransport (T-R6)', () => {
  it('without a ticket spawns nothing and sends nothing', async () => {
    const r = rig();
    await expect(r.transport.identify()).rejects.toMatchObject({ code: 'rom_consent_required', hint: 'run device.rom.prepare first' });
    expect(r.connects.n).toBe(0);
    await expect(r.transport.readFlash(0, 512)).rejects.toMatchObject({ code: 'rom_consent_required' });
  });

  it('with a ticket: list, open, read, read, close — then closes itself; no verify, no third pass', async () => {
    const img = testImage(11);
    const r = rig({ image: img, appearAfterLists: 2 });
    arm(r.ledger);
    const rom = await extractViaRom(r.transport);
    expect(rom.rom).toEqual({ vendor: 'WL82', product: 'UBOOT1.00', flashId: 0x856014 });
    expect(rom.sha256).toBe(sha256Hex(img));
    expect(r.helper().commands).toEqual(['list', 'list', 'list', 'open', 'read', 'read', 'close', 'quit']);
    expect(r.helper().requests.find((q) => q.cmd === 'open')).toMatchObject({ expect_instance: 'USBSTOR\\DISK&VEN_WL82&PROD_UBOOT1.00\\0', keepalive: 'fc0a' });
    expect(r.transport.state()).toBe('closed');
    expect(r.disposed()).toBe(1);
    expect(r.ledger.peek()).toBeNull();
    expect(r.events.filter((e) => e.type === 'pass')).toHaveLength(2);
  });

  it('refuses zero or several candidates and a changed loader', async () => {
    const none = rig({ devices: 0 });
    arm(none.ledger);
    await expect(none.transport.identify()).rejects.toMatchObject({ code: 'rom_no_device' });
    expect(none.helper().commands).not.toContain('open');
    const two = rig({ devices: 2 });
    arm(two.ledger);
    await expect(two.transport.identify()).rejects.toMatchObject({ code: 'rom_ambiguous_device' });
    expect(two.helper().commands).not.toContain('open');
    const changed = rig();
    changed.ledger.issue({ boundInstance: null, loaderSha256: 'f'.repeat(64), elevated: true, source: 'user', acknowledged: ack, ttlMs: 60_000 });
    await expect(changed.transport.identify()).rejects.toMatchObject({ code: 'rom_loader_rejected' });
    expect(changed.connects.n).toBe(0);
  });

  it('checks the received bytes against the helper hash and closes on any error, without retry', async () => {
    const bad = rig({ readFault: 'wrong-sha' });
    arm(bad.ledger);
    await bad.transport.identify();
    await expect(bad.transport.readFlash(0, HELPER_LIMITS.flashBytes)).rejects.toMatchObject({ code: 'rom_io' });
    expect(bad.transport.state()).toBe('failed');
    expect(bad.helper().commands.filter((c) => c === 'read')).toHaveLength(1);
    const lost = rig({ readFault: 'device-lost' });
    arm(lost.ledger);
    await lost.transport.identify();
    await expect(lost.transport.readFlash(0, 4096)).rejects.toMatchObject({ code: 'rom_device_lost' });
    expect(lost.transport.state()).toBe('failed');
    const chip = rig({ errors: { open: 'E_CHIP_KEY' } });
    arm(chip.ledger);
    await expect(chip.transport.identify()).rejects.toMatchObject({ code: 'rom_not_fm1_chip' });
    expect(chip.helper().commands).not.toContain('read');
  });

  it('a mismatching second pass leaves it to the bridge: read_mismatch, the bytes are not stored', async () => {
    const r = rig({ image: testImage(5), readFault: 'flip-pass-2' });
    arm(r.ledger);
    const err = await extractViaRom(r.transport).catch((e) => e);
    expect(err).toBeInstanceOf(ExtractError);
    expect((err as ExtractError).code).toBe('read_mismatch');
    expect(r.events.find((e) => e.type === 'pass' && e.pass === 2)).toMatchObject({ matchesPrevious: false, mismatchBlocks: [0x1000] });
    expect(r.transport.state()).toBe('closed');
  });

  it('closes on idle and on the whole-session limit', async () => {
    const idle = rig({}, { sessionIdleMs: 30 });
    arm(idle.ledger);
    await idle.transport.identify();
    await new Promise((res) => setTimeout(res, 80));
    expect(idle.transport.state()).toBe('closed');
    await expect(idle.transport.readFlash(0, 512)).rejects.toMatchObject({ code: 'rom_consent_required' });
    const max = rig({}, { maxSessionMs: 30, sessionIdleMs: 10_000 });
    arm(max.ledger);
    await max.transport.identify();
    await new Promise((res) => setTimeout(res, 80));
    expect(max.transport.state()).toBe('closed');
  });
});

describe('the bridge extraction engine over an in-memory transport (T-R10)', () => {
  const synthetic = buildSyntheticFlash({ identity: 'FM-1_SIM015', seed: 3, flashBytes: 0x100000, layout: 'stock' });
  it('reads twice, compares, analyses; works for synthetic and simulator images', async () => {
    const a = await extractViaRom(new SimRomTransport(synthetic));
    expect(a.sha256).toBe(sha256Hex(synthetic));
    expect(a.readsCompared).toBe(2);
    const sim = new SimulatedFm1({ installed: buildSyntheticFirmware({ identity: 'FM-1_SIM015', seed: 15, flashBytes: 0x10000, layout: 'stock' }).fwsc, variant: 'stock', startMode: 'rom' });
    const img = sim.flashCopy();
    const t = new SimRomTransport(img);
    const b = await extractViaRom(t);
    expect(b.sha256).toBe(sha256Hex(img));
    expect(t.calls).toEqual(['identify', `read 0 ${HELPER_LIMITS.flashBytes}`, `read 0 ${HELPER_LIMITS.flashBytes}`, 'close']);
  });
  it('refuses a flipped byte, a short read, a wrong identity and an unknown flash part', async () => {
    await expect(extractViaRom(new SimRomTransport(synthetic, { flipByteOnPass: { pass: 2, offset: 0x5000 } }))).rejects.toMatchObject({ code: 'read_mismatch' });
    await expect(extractViaRom(new SimRomTransport(synthetic, { shortReadOnPass: 1 }))).rejects.toMatchObject({ code: 'short_read' });
    await expect(extractViaRom(new SimRomTransport(synthetic, { identity: { vendor: 'Generic', product: 'USB Disk' } }))).rejects.toMatchObject({ code: 'not_rom_device' });
    await expect(extractViaRom(new SimRomTransport(synthetic, {}, 0x123456))).rejects.toMatchObject({ code: 'unknown_flash_part' });
    const t = new SimRomTransport(synthetic, { failOnPass: { pass: 1, code: 'rom_device_lost' } });
    await expect(extractViaRom(t)).rejects.toBeInstanceOf(RomHelperError);
    expect(t.calls.at(-1)).toBe('close');
  });
});

describe('raw dump interpretation (T-R13) and release matching', () => {
  const hw = hardwareFacts(getHardwareProfile('fm1'));
  const img = buildSyntheticFlash({ identity: 'FM-1_SIM015', seed: 9, flashBytes: 0x100000, layout: 'stock' });
  it('classifies from the profile first and the third-party table for the rest; redacts per-unit regions', () => {
    const regions = classifyDump(img, hw, analyzeImage(img));
    expect(regions[0]!.start).toBe(0);
    expect(regions.at(-1)!.end).toBe(0x100000);
    for (let i = 1; i < regions.length; i++) expect(regions[i]!.start).toBe(regions[i - 1]!.end);
    expect(regions.some((r) => r.source === 'hardware-profile')).toBe(hw.protectedRegions.length > 0);
    expect(regions.find((r) => r.name === 'key_mac' || (r.perUnit && r.end === 0x100000))).toBeTruthy();
    const red = redactForReport(regions);
    for (const r of red.filter((x) => x.perUnit)) expect(Object.keys(r).sort()).toEqual(['end', 'kind', 'name', 'perUnit', 'sha256', 'start']);
    const bare = classifyDump(img, { ...hw, protectedRegions: [] }, analyzeImage(img));
    expect(bare.every((r) => r.source === 'third-party-layout')).toBe(true);
    expect(bare.map((r) => r.start)).toEqual(expect.arrayContaining(THIRD_PARTY_STOCK_LAYOUT.filter((r) => r.kind !== 'settings-or-user-store').map((r) => r.start)));
  });
  it('maps differing sectors, also of a 1 MiB dump against a 0xFF000 package image', () => {
    const other = img.slice();
    other[0x7123]! ^= 1;
    expect(sectorDiffMap(img, other)).toMatchObject({ sectors: 256, equal: 255, different: [7], comparedBytes: 0x100000 });
    expect(sectorDiffMap(img, other.subarray(0, 0xff000))).toMatchObject({ sectors: 255, different: [7], comparedBytes: 0xff000 });
  });
  it('matches a release by app-area SHA-256, else reports a labelled similarity', () => {
    // A package's flash is at most 0xFF000; a dump is the whole 1 MiB chip with the package's flash at its start.
    const fw = buildSyntheticFirmware({ identity: 'FM-1_SIM015', seed: 9, flashBytes: 0xff000, layout: 'stock' });
    const flashRaw = parseFwsc(fw.fwsc).flashRaw;
    const dump = new Uint8Array(0x100000).fill(0xff);
    dump.set(flashRaw);
    const cand = [{ name: 'pkg', identity: 'FM-1_SIM015', sha256: 'p'.repeat(64), flashRaw }];
    const a = analyzeImage(dump);
    expect(a.firmwareSha256, 'the synthetic layout decodes').not.toBeNull();
    const exact = examineImage(dump, cand);
    expect(exact.best).toMatchObject({ match: 'exact-app-area', similarity: 1, bootHeadEqual: true });
    // Change a few sectors inside the app area: no longer the release, only "similar" (labelled, not an identification).
    const changed = dump.slice();
    for (let s = 0x10000; s < 0x14000; s += 0x1000) changed[s + 7]! ^= 0xff;
    const sim = examineImage(changed, cand);
    expect(sim.best?.match).toBe('similar');
    expect(sim.best!.similarity!).toBeLessThan(1);
  });
});

describe('published release hashes (T-R14)', () => {
  const src = [resolve(__dirname, '../../../../../vendor/upstream/Quixotic7__MvaveFM1Unbricker/fm1_unbrick.py'), resolve(__dirname, '../../../../vendor/upstream/Quixotic7__MvaveFM1Unbricker/fm1_unbrick.py')].find((p) => existsSync(p));
  it.skipIf(!src)(`equal the unbricker's text${src ? '' : ' [SKIPPED: vendor/upstream is not present in this checkout]'}`, () => {
    const text = readFileSync(src!, 'utf8').split(/\r?\n/).slice(115, 128).join('\n');
    for (const k of KNOWN_RELEASE_HASHES) expect(text, `${k.name} ${k.what}`).toContain(k.sha256);
    expect(text).toContain(STOCK_V15_SHA256);
  });
});

// ------------------------------------------------------------------------------------------------
// T-R11: end to end against the helper's SIMULATOR binary (implementer H). A skipped run is not evidence.
// ------------------------------------------------------------------------------------------------
const exe = process.platform === 'win32' ? '.exe' : '';
const simBin = ['release', 'debug'].map((d) => resolve(__dirname, `../../../../.cache/fm1box-usb-target/${d}/fm1box-usb-sim${exe}`)).find((p) => existsSync(p)) ?? '';
const built = !!simBin;
describe('helper simulator binary (T-R11)', () => {
  it('is present when FM1BOX_REQUIRE_HELPER=1', () => {
    if (process.env.FM1BOX_REQUIRE_HELPER === '1') expect(built, 'fm1box-usb-sim is required but absent').toBe(true);
  });
  it.skipIf(!built)(`extracts a synthetic 1 MiB image through fm1box-usb-sim --sim${built ? '' : ' [SKIPPED: system/native/fm1box-usb is being built by another engineer; the sim binary does not exist yet]'}`, async () => {
    const child = spawn(simBin, ['--sim'], { shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    const client = new HelperClient(childChannel(child as never), { watchdogMs: 15_000 });
    try {
      const hello = await client.hello();
      expect(hello.features).toEqual(['sim']);
      expect(hello.write_compiled).toBe(false);
      const img = buildSyntheticFlash({ identity: 'FM-1_SIM015', seed: 21, flashBytes: 0x100000, layout: 'stock' });
      await (client as unknown as { request(c: string, a: unknown): Promise<unknown> }).request('sim.reset' as never, { devices: [{ kind: 'fm1-rom', jedec: '0x856014', chip_key: '0x980F', seed: 1 }] });
      for (let o = 0; o < img.length; o += 32768) await (client as unknown as { request(c: string, a: unknown): Promise<unknown> }).request('sim.load' as never, { device: 0, offset: o, b64: Buffer.from(img.subarray(o, o + 32768)).toString('base64') });
      const loader = await (client as unknown as { request(c: string, a: unknown): Promise<{ b64: string; sha256: string }> }).request('sim.loader' as never, {});
      const l = new ConsentLedger(() => Date.now());
      l.issue({ boundInstance: null, loaderSha256: loader.sha256, elevated: false, source: 'user', acknowledged: ack, ttlMs: 60_000 });
      const t = new HelperRomTransport({ connect: async () => ({ client, hello, elevated: false, dispose: async () => undefined }), consent: l, loader: () => ({ bytes: new Uint8Array(Buffer.from(loader.b64, 'base64')), sha256: loader.sha256 }) });
      const rom = await extractViaRom(t);
      expect(rom.sha256).toBe(sha256Hex(img));
      expect(t.state()).toBe('closed');
      // The simulator's own counters: nothing written or erased, no vendor CDB before the identity checks, exactly
      // two full passes of 2,048 READ_FLASH CDBs (no third pass, no verify).
      const stats = await (client as unknown as { request(c: string, a: unknown): Promise<{ per_device: Array<{ cdbs: Record<string, number>; flash_writes: number; erases: number; vendor_cdbs_before_identity: number }> }> }).request('sim.stats' as never, {});
      const d = stats.per_device[0]!;
      expect(d).toMatchObject({ flash_writes: 0, erases: 0, vendor_cdbs_before_identity: 0 });
      expect(d.cdbs.FD05 ?? d.cdbs.fd05).toBe(4096);
    } finally { client.close(); child.kill(); }
  }, 120_000);

  it('rejects a corrupted second pass from the simulator (bitflip fault) — the bridge refuses, nothing is returned', async () => {
    if (!built) return;
    const child = spawn(simBin, ['--sim'], { shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    const client = new HelperClient(childChannel(child as never), { watchdogMs: 15_000 });
    const raw = client as unknown as { request(c: string, a: unknown): Promise<any> };
    try {
      const hello = await client.hello();
      await raw.request('sim.reset', { devices: [{ kind: 'fm1-rom', jedec: '0x856014', chip_key: '0x980F', seed: 2 }] });
      const loader = await raw.request('sim.loader', {});
      // The sim flips bit 0 of this flash byte in the next READ_FLASH covering it, once (sim/faults.rs:5): pass 1 differs.
      await raw.request('sim.fault', { kind: 'bitflip_once', at: 0x5123 });
      const l = new ConsentLedger(() => Date.now());
      l.issue({ boundInstance: null, loaderSha256: loader.sha256, elevated: false, source: 'user', acknowledged: ack, ttlMs: 60_000 });
      const t = new HelperRomTransport({ connect: async () => ({ client, hello, elevated: false, dispose: async () => undefined }), consent: l, loader: () => ({ bytes: new Uint8Array(Buffer.from(loader.b64, 'base64')), sha256: loader.sha256 }) });
      const err = await extractViaRom(t).catch((e) => e);
      expect(err).toBeInstanceOf(ExtractError);
      expect((err as ExtractError).code).toBe('read_mismatch');
    } finally { client.close(); child.kill(); }
  }, 120_000);
});

// The REAL helper binary is exercised only with hello, selftest and describe (§9): never list, identify or open.
const realBin = resolve(__dirname, `../../../../.cache/fm1box-usb-target/release/fm1box-usb${exe}`);
describe('real helper binary: hello compatibility only', () => {
  it.skipIf(!existsSync(realBin))(`its hello passes the supervisor's acceptance, selftest is ok, describe equals the TypeScript tables${existsSync(realBin) ? '' : ' [SKIPPED: no release build of fm1box-usb yet]'}`, async () => {
    const child = spawn(realBin, [], { shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    const client = new HelperClient(childChannel(child as never), { watchdogMs: 15_000 });
    try {
      const hello = await client.hello();
      expect(() => checkHello(hello, 'direct', null)).not.toThrow();
      expect(hello).toMatchObject({ features: [], write_compiled: false, validated_on_hardware: false });
      expect((await client.request('selftest', {})).ok).toBe(true);
      const d = await client.request('describe', {});
      expect(d.commands).toEqual([...HELPER_COMMANDS]);
      expect(d.error_codes).toEqual([...HELPER_ERROR_CODES]);
      await client.request('quit', {}).catch(() => undefined);
    } finally { client.close(); child.kill(); }
  }, 60_000);
});

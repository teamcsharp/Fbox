/**
 * device.rom.* tools through ToolRegistry + DefaultPolicy, wired into the bridge's device.extract
 * (docs/device-io-design.md §9: T-R9; CR-B2, CR-B3, CR-B6). The helper process is the scripted fake of testkit.ts
 * behind an injected spawn: this proves the wiring, the consent ordering and the refusals — not extraction on a device.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { DEFAULT_POLICY_SETTINGS, DefaultPolicy, ToolRegistry, fail, type HostServices } from '@fm1box/tools';
import { SimulatedFm1, buildSyntheticFirmware, sha256Hex } from '../index';
import { registerBridgeTools } from '../node';
import type { LoaderStore } from './loader-store';
import { registerRomHelperTools } from './node';
import { HelperSupervisor } from './supervisor';
import { FakeHelper, fakePipeServer, fakeSocket, fakeSpawn, goodHello, type FakeHelperOptions } from './testkit';

const roots: string[] = [];
afterAll(() => { for (const r of roots) rmSync(r, { recursive: true, force: true }); });

const LOADER = new Uint8Array(24064).fill(0x3c);
const fakeLoaderStore = (installed = true): LoaderStore => ({
  status: () => ({ installed, record: installed ? { path: 'x', sha256: sha256Hex(LOADER), bytes: LOADER.length, installedAt: 'now', source: 'test' } : null, expected: { sha256: 'd41da6126760c9d66660bcc0cac8d27d221806c5e369a8036921efe68dca5376', bytes: 24064 } }),
  install: () => { throw new Error('not in tests'); },
  read: () => { if (!installed) throw Object.assign(new Error('missing'), { code: 'rom_loader_missing' }); return { bytes: LOADER, sha256: sha256Hex(LOADER) }; },
}) as unknown as LoaderStore;

function rig(o: { packaged?: boolean; helper?: FakeHelperOptions; operator?: boolean; platform?: 'win32' | 'linux'; elevate?: boolean } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'fm1box-romtools-'));
  roots.push(root);
  const key = o.platform === 'linux' ? 'linux-x64' : 'win32-x64';
  if (o.packaged !== false) {
    const dir = join(root, 'resources', 'native', key);
    mkdirSync(dir, { recursive: true });
    const bin = Buffer.from('fake helper binary');
    writeFileSync(join(dir, o.platform === 'linux' ? 'fm1box-usb' : 'fm1box-usb.exe'), bin);
    writeFileSync(join(dir, 'fm1box-usb.json'), JSON.stringify({ sha256: createHash('sha256').update(bin).digest('hex'), features: [], proto: 1, backends: { [key]: 'built' } }));
  }
  const image = new SimulatedFm1({ installed: buildSyntheticFirmware({ identity: 'FM-1_SIM015', seed: 4, flashBytes: 0x10000, layout: 'stock' }).fwsc, variant: 'stock' }).flashCopy();
  const server = fakePipeServer();
  const fs = fakeSpawn(() => new FakeHelper({
    image, ...o.helper,
    onRequest: (req) => {
      if (req.cmd === 'elevate' && o.elevate) queueMicrotask(() => server.connect(fakeSocket(new FakeHelper({ image, hello: goodHello({ role: 'elevated-worker', elevated: true, token: req.token as string }) }))));
    },
  }));
  const supervisor = new HelperSupervisor({ resourcesDir: join(root, 'resources'), platform: o.platform ?? 'win32', arch: 'x64', spawn: fs.spawn, killTree: (c) => { c.kill(); }, createPipeServer: () => server });
  const host = {
    getStore: () => null, requireStore: () => fail('no_project', 'none'), requireProject: () => fail('no_project', 'none'), requireProjectDir: () => fail('no_project', 'none'),
    resolveInProject: () => fail('no_project', 'none'), apply: () => fail('unsupported', 'none'), userDataDir: root,
    cacheDir: (name: string) => { const d = join(root, 'cache', name); mkdirSync(d, { recursive: true }); return d; },
    resourcesDir: join(root, 'resources'), fetch: async () => { throw new Error('offline'); }, isOffline: () => true,
    callRenderer: async () => fail('renderer_unavailable', 'no window'), emit: () => undefined, log: () => undefined,
  } as unknown as HostServices;
  const registry = new ToolRegistry({ policy: new DefaultPolicy(() => DEFAULT_POLICY_SETTINGS), requestApproval: o.operator ? async () => true : undefined });
  const rom = registerRomHelperTools(registry, host, { supervisor, loaderStore: fakeLoaderStore(), platform: o.platform ?? 'win32', transport: { waitForDeviceMs: 500 } });
  registerBridgeTools(registry, host, { romTransport: rom.transport });
  return { registry, rom, fs, image, root, server, call: (name: string, input: unknown = {}, source: 'user' | 'agent' = 'user'): Promise<any> => registry.invoke<any>(name, input, { source }) };
}
const ACK = { acknowledgeRamLoader: true, acknowledgeChipFamilyIdentity: true, acknowledgePowerCycle: true };

describe('device.rom.* tools (T-R9)', () => {
  it('none carries the flash permission; prepare needs device.write and states the chip-family limit', () => {
    const r = rig();
    const tools = r.registry.list({ family: 'device' }).filter((t) => t.name.startsWith('device.rom.'));
    expect(tools.map((t) => t.name).sort()).toEqual(['device.rom.cancel', 'device.rom.loader.install', 'device.rom.prepare', 'device.rom.scan', 'device.rom.status']);
    for (const t of tools) expect(t.permissions).not.toContain('flash');
    expect(r.registry.list().find((t) => t.name === 'device.rom.prepare')!.permissions).toEqual(['device.read', 'device.write']);
    const s = r.registry.get('device.rom.prepare')!.summarize!({ ...ACK, elevation: 'required', armSeconds: 90 });
    expect(s).toMatch(/chip family/);
    expect(s).toContain('d41da612');
    expect(s).toMatch(/power-cycle/i);
    expect(s).toMatch(/90 s/);
  });

  it('from the agent it asks, and without an operator it is not approved and spawns nothing', async () => {
    const r = rig();
    const res = await r.call('device.rom.prepare', ACK, 'agent');
    expect(res).toMatchObject({ ok: false, error: { code: 'not_approved' } });
    expect(r.fs.calls).toHaveLength(0);
    const ex = await r.call('device.extract', { method: 'rom' }, 'agent');
    expect(ex).toMatchObject({ ok: false, error: { code: 'not_approved' } });
    expect(r.fs.calls).toHaveLength(0);
  });

  it('a missing acknowledgement fails validation; nothing is spawned', async () => {
    const r = rig();
    for (const k of Object.keys(ACK)) {
      const res = await r.call('device.rom.prepare', { ...ACK, [k]: undefined });
      expect(res).toMatchObject({ ok: false, error: { code: 'invalid_input' } });
      const f = await r.call('device.rom.prepare', { ...ACK, [k]: false });
      expect(f).toMatchObject({ ok: false, error: { code: 'invalid_input' } });
    }
    expect(r.fs.calls).toHaveLength(0);
  });

  it('device.extract without prepare: rom_consent_required with the code intact (CR-B6), nothing spawned', async () => {
    const r = rig();
    const res = await r.call('device.extract', { method: 'rom' });
    expect(res).toMatchObject({ ok: false, error: { code: 'rom_consent_required' } });
    expect(res.error.hint).toMatch(/device\.rom\.prepare/);
    expect(r.fs.calls).toHaveLength(0);
  });

  it('prepare -> extract: one consent, loader started once, two reads, stored with the backups, helper stopped', async () => {
    const r = rig();
    const p = await r.call('device.rom.prepare', { ...ACK, elevation: 'try-unelevated' });
    expect(p.ok).toBe(true);
    expect(p.data).toMatchObject({ simulated: false, validatedOnHardware: false, armed: true, candidate: { instance: expect.stringContaining('WL82') } });
    expect(p.data.warnings.join(' ')).toMatch(/format/);
    const st = await r.call('device.rom.status');
    expect(st.data).toMatchObject({ simulated: false, validatedOnHardware: false, consent: { armed: true }, helper: { present: true, sha256Ok: true, selftest: 'ok' } });
    const ex = await r.call('device.extract', { method: 'rom', label: 'bench unit' });
    expect(ex.ok, JSON.stringify(ex)).toBe(true);
    expect(ex.data).toMatchObject({ simulated: false, method: 'mask-rom-scsi', sha256: sha256Hex(r.image), readsCompared: 2, size: 0x100000 });
    expect(r.fs.calls).toHaveLength(1);
    expect(r.fs.helpers[0]!.commands).toEqual(['selftest', 'list', 'list', 'open', 'read', 'read', 'close', 'quit']);
    expect(r.fs.calls[0]!.args).toEqual([]);
    const stored = join(r.root, 'cache', 'backups', 'devices', 'unidentified', ex.data.backupId, 'flash.bin');
    expect(existsSync(stored)).toBe(true);
    expect(sha256Hex(new Uint8Array(readFileSync(stored)))).toBe(ex.data.sha256);
    expect(JSON.stringify(ex.data)).not.toMatch(/"image"|b64/);
    // the ticket was single use
    const again = await r.call('device.extract', { method: 'rom' });
    expect(again).toMatchObject({ ok: false, error: { code: 'rom_consent_required' } });
    const ver = await r.call('device.verifyBackup', { id: ex.data.backupId });
    expect(ver.data.ok).toBe(true);
    const exam = await r.call('device.examine', { backupId: ex.data.backupId });
    expect(exam.data.regionMap.length).toBeGreaterThan(3);
    for (const reg of exam.data.regionMap.filter((x: { perUnit: boolean }) => x.perUnit)) expect(reg.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(exam.data.dataWarning).toMatch(/per-unit/);
  });

  it('a mismatching second pass stores nothing and stops the helper', async () => {
    const r = rig({ helper: { readFault: 'flip-pass-2' } });
    await r.call('device.rom.prepare', { ...ACK, elevation: 'try-unelevated' });
    const ex = await r.call('device.extract', { method: 'rom' });
    expect(ex).toMatchObject({ ok: false, error: { code: 'read_mismatch' } });
    expect(existsSync(join(r.root, 'cache', 'backups', 'devices', 'unidentified'))).toBe(false);
    expect(r.fs.helpers[0]!.commands.at(-1)).toBe('quit');
  });

  it('Windows with elevation required: UAC worker over the pipe, the unelevated helper quits', async () => {
    const r = rig({ elevate: true });
    const p = await r.call('device.rom.prepare', ACK);
    expect(p.ok, JSON.stringify(p)).toBe(true);
    expect(p.data.elevated).toBe(true);
    expect(r.fs.helpers[0]!.commands).toEqual(['selftest', 'elevate', 'quit']);
    const c = await r.call('device.rom.cancel');
    expect(c.data).toMatchObject({ cancelled: true });
    expect((await r.call('device.rom.status')).data.consent.armed).toBe(false);
  });

  it('without a packaged helper: transport null, the bridge answers rom_transport_unavailable, status names the external route', async () => {
    const r = rig({ packaged: false });
    expect(r.rom.transport).toBeNull();
    expect(r.rom.available().available).toBe(false);
    const st = await r.call('device.rom.status');
    expect(st.data).toMatchObject({ available: false, helper: { present: false } });
    expect(st.data.nextStep).toMatch(/fm1_unbrick\.py backup/);
    const ex = await r.call('device.extract', { method: 'rom' });
    expect(ex).toMatchObject({ ok: false, error: { code: 'rom_transport_unavailable' } });
    const prep = await r.call('device.rom.prepare', ACK);
    expect(prep).toMatchObject({ ok: false, error: { code: 'rom_helper_missing' } });
    expect(prep.error.hint).toMatch(/fm1_unbrick\.py backup/);
  });
});

/**
 * HelperSupervisor with an injected spawn and pipe server, and the loader store (docs/device-io-design.md §9:
 * T-R3, T-R4, T-R12). No real process is started: the "helper" is the scripted fake in testkit.ts.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { LoaderStore } from './loader-store';
import { REFERENCE_LOADER } from './protocol';
import { HelperSupervisor, type SupervisorOptions } from './supervisor';
import { FakeHelper, fakePipeServer, fakeSocket, fakeSpawn, goodHello, type FakeHelperOptions } from './testkit';

const roots: string[] = [];
afterAll(() => { for (const r of roots) rmSync(r, { recursive: true, force: true }); });

function packaged(o: { binary?: string; provenance?: Record<string, unknown> | null; key?: string } = {}): string {
  const root = mkdtempSync(join(tmpdir(), 'fm1box-romhelper-'));
  roots.push(root);
  const dir = join(root, 'native', o.key ?? 'win32-x64');
  mkdirSync(dir, { recursive: true });
  const bin = Buffer.from(o.binary ?? 'MZ not a real helper');
  writeFileSync(join(dir, 'fm1box-usb.exe'), bin);
  if (o.provenance !== null) {
    writeFileSync(join(dir, 'fm1box-usb.json'), JSON.stringify({
      file: 'fm1box-usb.exe', sha256: createHash('sha256').update(bin).digest('hex'), proto: 1, features: [], backends: { 'win32-x64': 'built', 'linux-x64': 'not-built' }, validatedOnHardware: false, ...o.provenance,
    }));
  }
  return root;
}

function sup(resourcesDir: string, helper: FakeHelperOptions | (() => FakeHelper) = {}, extra: Partial<SupervisorOptions> = {}) {
  const fs = fakeSpawn(typeof helper === 'function' ? helper : () => new FakeHelper(helper));
  const s = new HelperSupervisor({ resourcesDir, platform: 'win32', arch: 'x64', spawn: fs.spawn, killTree: (c) => { c.kill(); }, ...extra });
  return { s, fs };
}

describe('HelperSupervisor (T-R3)', () => {
  it('missing binary or a non-built backend is rom_helper_missing; other platforms are unsupported', async () => {
    const empty = mkdtempSync(join(tmpdir(), 'fm1box-romhelper-none-'));
    roots.push(empty);
    const { s, fs } = sup(empty);
    expect(() => s.locate()).toThrow(expect.objectContaining({ code: 'rom_helper_missing' }));
    await expect(s.start()).rejects.toMatchObject({ code: 'rom_helper_missing' });
    expect(fs.calls).toHaveLength(0);
    expect(() => sup(packaged({ provenance: { backends: { 'win32-x64': 'not-built' } } })).s.locate()).toThrow(expect.objectContaining({ code: 'rom_helper_missing' }));
    expect(() => new HelperSupervisor({ resourcesDir: empty, platform: 'darwin', arch: 'arm64' }).locate()).toThrow(expect.objectContaining({ code: 'rom_unsupported_os' }));
  });

  it('a hash mismatch or a feature in the provenance refuses to spawn', async () => {
    const { s, fs } = sup(packaged({ provenance: { sha256: 'a'.repeat(64) } }));
    await expect(s.start()).rejects.toMatchObject({ code: 'rom_helper_tampered' });
    const f = sup(packaged({ provenance: { features: ['sim'] } }));
    await expect(f.s.start()).rejects.toMatchObject({ code: 'rom_helper_tampered' });
    expect(fs.calls.length + f.fs.calls.length).toBe(0);
  });

  it('spawns with the literal empty argv, no shell, hidden; then hello and selftest', async () => {
    const { s, fs } = sup(packaged());
    const c = await s.start();
    expect(fs.calls).toEqual([{ command: expect.stringMatching(/fm1box-usb\.exe$/), args: [], options: { shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] } }]);
    expect(fs.helpers[0]!.commands).toEqual(['selftest']);
    expect(s.running).toBe(1);
    await expect(s.start()).rejects.toMatchObject({ code: 'rom_busy' });
    await c.dispose();
    expect(fs.helpers[0]!.commands).toEqual(['selftest', 'quit']);
    expect(fs.killed).toBe(1);
    expect(s.running).toBe(0);
  });

  it.each([
    ['write_compiled', { write_compiled: true }],
    ['a feature', { features: ['sim'] }],
    ['an extra opcode', { opcodes: ['00', '12', 'FB06', 'FB08', 'FC09', 'FC0A', 'FD05', 'FB00'] }],
    ['a second loader hash', { loader_allow: [{ ...REFERENCE_LOADER }, { sha256: 'd9de9f1c'.padEnd(64, '0'), bytes: 30720 }] }],
    ['another protocol', { proto: 2 }],
    ['the simulator backend', { backend: 'sim' as const }],
  ])('refuses a hello with %s and kills the process', async (_n, over) => {
    const { s, fs } = sup(packaged(), { hello: goodHello(over) });
    await expect(s.start()).rejects.toMatchObject({ code: 'rom_helper_incompatible' });
    expect(fs.killed).toBe(1);
    expect(fs.helpers[0]!.commands).not.toContain('list');
    expect(s.running).toBe(0);
  });

  it('a failed selftest stops before any device command; a silent helper is killed by the watchdog', async () => {
    const a = sup(packaged(), { selftestOk: false });
    await expect(a.s.start()).rejects.toMatchObject({ code: 'rom_helper_selftest_failed' });
    expect(a.fs.killed).toBe(1);
    const b = sup(packaged(), { stall: 'list' }, { watchdogMs: 40 });
    const c = await b.s.start();
    await expect(c.client.request('list', {})).rejects.toMatchObject({ code: 'rom_helper_timeout' });
    expect(b.fs.killed).toBe(1);
  });

  it('clean close order: cancel the running command, then quit, then kill', async () => {
    const { s, fs } = sup(packaged(), { stall: 'read' });
    const c = await s.start();
    const r = c.client.request('read', { session: 's1', offset: 0, length: 512, chunk: 512, emit: true }).catch((e) => e);
    await new Promise((res) => setTimeout(res, 5));
    await c.dispose();
    await r;
    expect(fs.helpers[0]!.commands).toEqual(['selftest', 'read', 'cancel', 'quit']);
    expect(fs.killed).toBe(1);
  });
});

describe('elevation over a fake pipe (T-R4)', () => {
  const TOKEN = 'ab'.repeat(32);
  const hex = (n: number) => (n === 32 ? TOKEN : 'cd'.repeat(n));
  function elevRig(worker: Partial<Parameters<typeof goodHello>[0]> | null, extra: Partial<SupervisorOptions> = {}, connectTwice = false) {
    const server = fakePipeServer();
    const order: string[] = [];
    let hashed = 0;
    const sockets: Array<ReturnType<typeof fakeSocket>> = [];
    const r = sup(packaged(), () => new FakeHelper({
      onRequest: (req) => {
        order.push(`helper:${req.cmd}`);
        if (req.cmd === 'elevate') {
          order.push(server.path ? 'server-listening' : 'server-missing');
          if (worker) queueMicrotask(() => {
            const w = new FakeHelper({ hello: goodHello({ role: 'elevated-worker', elevated: true, token: req.token as string, ...worker }) });
            const sock = fakeSocket(w);
            sockets.push(sock);
            server.connect(sock);
            if (connectTwice) { const s2 = fakeSocket(new FakeHelper({ hello: goodHello({ role: 'elevated-worker', elevated: true, token: req.token as string }) })); sockets.push(s2); server.connect(s2); }
          });
        }
      },
    }), { createPipeServer: () => server, randomHex: hex, elevationWaitMs: 200, ...extra });
    const verify = r.s.verifyBinary.bind(r.s);
    r.s.verifyBinary = async () => { hashed++; order.push('hash'); return verify(); };
    return { ...r, server, order, sockets, hashed: () => hashed };
  }

  it('creates the pipe before elevate, re-hashes immediately before elevate, accepts the right worker, quits the unelevated helper', async () => {
    const r = elevRig({});
    const conn = await r.s.startElevated();
    expect(conn.elevated).toBe(true);
    expect(conn.hello.role).toBe('elevated-worker');
    const i = r.order.indexOf('helper:elevate');
    expect(r.order[i - 1]).toBe('hash');
    expect(r.order[i + 1]).toBe('server-listening');
    expect(r.server.path).toMatch(/^\\\\\.\\pipe\\fm1box-usb-[0-9a-f]{32}$/);
    expect(r.server.maxConnections).toBe(1);
    expect(r.server.closed).toBe(true);
    expect(r.fs.helpers[0]!.commands).toEqual(['selftest', 'elevate', 'quit']);
    expect(r.hashed()).toBe(2);
    await conn.dispose();
    expect(r.sockets[0]!.destroyed).toBe(true);
  });

  it.each([
    ['a wrong token', { token: 'ef'.repeat(32) }],
    ['a worker that is not elevated', { elevated: false }],
    ['the wrong role', { role: 'direct' as const }],
  ])('refuses %s', async (_n, over) => {
    const r = elevRig(over);
    await expect(r.s.startElevated()).rejects.toMatchObject({ code: 'rom_elevation_timeout' });
    expect(r.fs.helpers[0]!.commands).toContain('quit');
    expect(r.s.running).toBe(0);
  });

  it('refuses a second connection and times out when nobody connects', async () => {
    const two = elevRig({}, {}, true);
    const c = await two.s.startElevated();
    expect(two.sockets[1]!.destroyed).toBe(true);
    await c.dispose();
    const none = elevRig(null);
    await expect(none.s.startElevated()).rejects.toMatchObject({ code: 'rom_elevation_timeout' });
    expect(none.server.closed).toBe(true);
  });

  it('a declined UAC prompt and a non-Windows platform are reported as such', async () => {
    const r = sup(packaged(), { errors: { elevate: 'E_ELEVATION_DECLINED' } }, { createPipeServer: fakePipeServer, randomHex: hex });
    await expect(r.s.startElevated()).rejects.toMatchObject({ code: 'rom_elevation_declined' });
    const linux = new HelperSupervisor({ resourcesDir: packaged({ key: 'linux-x64' }), platform: 'linux', arch: 'x64' });
    await expect(linux.startElevated()).rejects.toMatchObject({ code: 'rom_elevation_unsupported' });
  });
});

describe('LoaderStore (T-R12)', () => {
  const dir = () => { const d = mkdtempSync(join(tmpdir(), 'fm1box-rom-loader-')); roots.push(d); return d; };
  it('refuses wrong size, wrong hash and oversize files; reads nothing that was not installed', () => {
    const src = dir();
    const store = new LoaderStore(dir());
    expect(store.status().installed).toBe(false);
    expect(() => store.read()).toThrow(expect.objectContaining({ code: 'rom_loader_missing' }));
    writeFileSync(join(src, 'big.bin'), Buffer.alloc(70_000));
    expect(() => store.install(join(src, 'big.bin'))).toThrow(expect.objectContaining({ code: 'rom_loader_rejected' }));
    writeFileSync(join(src, 'second-build.bin'), Buffer.alloc(30_720));
    expect(() => store.install(join(src, 'second-build.bin'))).toThrow(expect.objectContaining({ code: 'rom_loader_rejected' }));
    writeFileSync(join(src, 'same-size.bin'), Buffer.alloc(REFERENCE_LOADER.bytes, 1));
    expect(() => store.install(join(src, 'same-size.bin'))).toThrow(/SHA-256/);
    expect(store.status().installed).toBe(false);
  });
  it('re-hashes on read and writes only inside its directory', () => {
    const d = dir();
    const store = new LoaderStore(d);
    // The real loader is the operator's file and is never in the repository; a planted file with the right name
    // but other bytes must be refused on read.
    writeFileSync(join(d, `wl82loader-${REFERENCE_LOADER.sha256.slice(0, 16)}.bin`), Buffer.alloc(REFERENCE_LOADER.bytes, 2));
    expect(() => store.read()).toThrow(expect.objectContaining({ code: 'rom_loader_rejected' }));
    expect(readdirSync(d)).toEqual([`wl82loader-${REFERENCE_LOADER.sha256.slice(0, 16)}.bin`]);
    expect(existsSync(join(d, 'loader.json'))).toBe(false);
  });
});

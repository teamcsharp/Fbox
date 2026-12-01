/**
 * Helper protocol, client and error mapping (docs/device-io-design.md §9: T-R1, T-R2, T-R7, T-R8, T-R15).
 * Everything here runs against a scripted fake helper: it proves the TypeScript side's handling of the protocol,
 * not anything about the native helper or a device.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { RomTransport } from '../extract';
import { HelperClient } from './client';
import { EXTERNAL_DUMP_ROUTE, ROM_HELPER_ERROR_CODES, RomHelperError, fromHelperError, guidanceFor, type GuidanceOs } from './errors';
import { HELPER_COMMANDS, HELPER_ERROR_CODES, HELPER_LIMITS, HELPER_OPCODES, parseHelperLine, toBase64 } from './protocol';
import { FakeHelper, fakeChannel, goodHello, testImage } from './testkit';
import { HelperRomTransport } from './transport';

const here = resolve(__dirname);
const client = (o: ConstructorParameters<typeof FakeHelper>[0] = {}, opts: ConstructorParameters<typeof HelperClient>[1] = {}) => {
  const helper = new FakeHelper(o);
  const ch = fakeChannel(helper);
  return { helper, ch, c: new HelperClient(ch, opts) };
};

describe('protocol tables (T-R2)', () => {
  it('has the 40 error codes, 13 commands and 7 opcodes of the spec', () => {
    expect(HELPER_ERROR_CODES).toHaveLength(40);
    expect(new Set(HELPER_ERROR_CODES).size).toBe(40);
    expect(HELPER_COMMANDS).toEqual(['ping', 'describe', 'selftest', 'list', 'identify', 'open', 'read', 'verify', 'status', 'cancel', 'close', 'quit', 'elevate']);
    expect(HELPER_OPCODES).toEqual(['00', '12', 'FB06', 'FB08', 'FC09', 'FC0A', 'FD05']);
    expect(HELPER_COMMANDS.some((c) => /write|erase/i.test(c))).toBe(false);
  });
  const fixture = resolve(here, '../../../../native/fm1box-usb/protocol-v1.json');
  it.skipIf(!existsSync(fixture))(`equals native/fm1box-usb/protocol-v1.json${existsSync(fixture) ? '' : ' [SKIPPED: the helper crate (implementer H) has not delivered protocol-v1.json yet]'}`, () => {
    const p = JSON.parse(readFileSync(fixture, 'utf8')) as { commands: string[]; error_codes: string[]; opcodes: string[] };
    expect(p.commands).toEqual([...HELPER_COMMANDS]);
    expect(p.error_codes).toEqual([...HELPER_ERROR_CODES]);
    expect(p.opcodes.map((o) => o.toUpperCase())).toEqual([...HELPER_OPCODES]);
  });
});

describe('line validation', () => {
  it('accepts the spec hello and rejects unknown keys, oversize lines and non-objects', () => {
    expect(parseHelperLine(JSON.stringify(goodHello())).kind).toBe('hello');
    expect(() => parseHelperLine(JSON.stringify({ ...goodHello(), allow_write: true }))).toThrow(/invalid hello/);
    expect(() => parseHelperLine(`"${'x'.repeat(HELPER_LIMITS.maxLine)}"`)).toThrow(/longer than/);
    expect(() => parseHelperLine('[1,2]')).toThrow(/not a JSON object/);
    expect(() => parseHelperLine('{"id":1}')).toThrow(/neither/);
    expect(() => parseHelperLine(JSON.stringify({ id: 1, ev: 'data', offset: 0, len: 24577, b64: '' }))).toThrow(/invalid data event/);
  });
});

describe('HelperClient (T-R1)', () => {
  it('correlates replies, sends serially, validates results', async () => {
    const { c, helper } = client();
    await c.hello();
    const [a, b] = await Promise.all([c.request('ping', {}), c.request('list', {})]);
    expect(a).toEqual({});
    expect(b.devices).toHaveLength(1);
    expect(helper.requests.map((r) => [r.id, r.cmd])).toEqual([[1, 'ping'], [2, 'list']]);
  });

  it('assembles read data and enforces contiguity, range and the protocol', async () => {
    const img = testImage(3);
    const { c } = client({ image: img });
    await c.hello();
    await c.request('open', { loader_b64: 'AA==', expect_instance: null });
    let got = 0;
    const r = await c.request('read', { session: 's1', offset: 0, length: 0x10000, chunk: 512, emit: true }, { onData: (_o, b) => { got += b.length; } });
    expect(got).toBe(0x10000);
    expect(r.length).toBe(0x10000);
    for (const fault of ['non-contiguous', 'beyond-range', 'garbage', 'oversize-line'] as const) {
      const x = client({ image: img, readFault: fault });
      await x.c.hello();
      await x.c.request('open', { loader_b64: 'AA==', expect_instance: null });
      const err = await x.c.request('read', { session: 's1', offset: 0, length: 0x10000, chunk: 512, emit: true }).catch((e) => e);
      expect(err).toBeInstanceOf(RomHelperError);
      expect((err as RomHelperError).code, fault).toBe('rom_protocol');
      expect(x.c.closed).toBe(true);
    }
  });

  it('rejects output before the hello, a second hello, replies to unknown ids and schema violations', async () => {
    const x = client({ hello: null });
    const p = x.c.request('ping', {});
    x.helper.emit({ id: 1, ok: true, result: {} });
    await expect(p).rejects.toMatchObject({ code: 'rom_protocol' });
    const y = client();
    await y.c.hello();
    y.helper.emit(goodHello());
    await expect(y.c.request('ping', {})).rejects.toMatchObject({ code: 'rom_protocol' });
    const z = client();
    await z.c.hello();
    const q = z.c.request('list', {});
    z.helper.emit({ id: 99, ok: true, result: {} });
    await expect(q).rejects.toMatchObject({ code: 'rom_protocol' });
    const w = client({ stall: 'list' });
    await w.c.hello();
    const l = w.c.request('list', {});
    w.helper.emit({ id: 1, ok: true, result: { devices: 'many' } });
    await expect(l).rejects.toMatchObject({ code: 'rom_protocol' });
  });

  it('times out, aborts with cancel, and fails everything when the helper exits', async () => {
    const x = client({ stall: 'list' });
    await x.c.hello();
    await expect(x.c.request('list', {}, { timeoutMs: 30 })).rejects.toMatchObject({ code: 'rom_helper_timeout' });
    expect(x.helper.commands).toContain('cancel');
    const y = client({ stall: 'read' });
    await y.c.hello();
    const ctl = new AbortController();
    const r = y.c.request('read', { session: 's1', offset: 0, length: 512, chunk: 512, emit: true }, { signal: ctl.signal, timeoutMs: 500 }).catch((e: unknown) => e);
    await new Promise((res) => setTimeout(res, 5));
    ctl.abort();
    await new Promise((res) => setTimeout(res, 5));
    expect(y.helper.requests.find((q) => q.cmd === 'cancel')).toMatchObject({ target: 1 });
    expect(await r).toMatchObject({ code: 'rom_cancelled' });
    const z = client({ stall: 'open' });
    await z.c.hello();
    const o = z.c.request('open', { loader_b64: 'AA==', expect_instance: null });
    z.ch.closeFromHelper(3);
    await expect(o).rejects.toMatchObject({ code: 'rom_helper_crashed' });
  });

  it('fires the watchdog when a running command is silent', async () => {
    let failed: string | null = null;
    const x = client({ stall: 'read' }, { watchdogMs: 40, onFailure: (e) => { failed = e.code; } });
    await x.c.hello();
    await expect(x.c.request('read', { session: 's1', offset: 0, length: 512, chunk: 512, emit: true }, { timeoutMs: 5000 })).rejects.toMatchObject({ code: 'rom_helper_timeout' });
    expect(failed).toBe('rom_helper_timeout');
  });

  it('maps helper errors and adds the power-cycle hint after the loader started', () => {
    expect(fromHelperError({ code: 'E_CHIP_KEY', message: 'x' })).toMatchObject({ code: 'rom_not_fm1_chip', helperCode: 'E_CHIP_KEY', retryable: false });
    expect(fromHelperError({ code: 'E_CHIP_KEY', message: 'x' }).hint).toMatch(/Power-cycle/);
    expect(fromHelperError({ code: 'E_NO_DEVICE', message: 'x', retryable: true })).toMatchObject({ code: 'rom_no_device', retryable: true });
    expect(fromHelperError({ code: 'E_WRITE_NOT_COMPILED', message: 'x' }).code).toBe('rom_protocol');
    expect(fromHelperError({ code: 'E_MADE_UP', message: 'x' }).code).toBe('rom_protocol');
    for (const code of HELPER_ERROR_CODES) expect(ROM_HELPER_ERROR_CODES).toContain(fromHelperError({ code, message: 'm' }).code);
  });
});

describe('guidance (T-R15)', () => {
  it('covers every (code, OS) pair and names the external route where required', () => {
    const route = ['rom_helper_missing', 'rom_loader_missing', 'rom_privilege', 'rom_unsupported_os', 'rom_elevation_declined', 'rom_elevation_timeout', 'rom_elevation_unsupported', 'rom_elevation_failed'];
    for (const code of ROM_HELPER_ERROR_CODES) for (const os of ['win32', 'linux', 'darwin'] as GuidanceOs[]) {
      const g = guidanceFor(code, os);
      expect(g.length, `${code}/${os}`).toBeGreaterThan(20);
      if (route.includes(code)) expect(g.endsWith(EXTERNAL_DUMP_ROUTE), `${code}/${os}`).toBe(true);
    }
    expect(guidanceFor('rom_privilege', 'linux')).toMatch(/never runs sudo or pkexec/);
  });
});

describe('read-only by construction (T-R7, T-R8)', () => {
  it('HelperRomTransport has no writeFlash and is a RomTransport', () => {
    const t = new HelperRomTransport({ connect: async () => { throw new Error('unused'); }, consent: { peek: () => null } as never, loader: () => ({ bytes: new Uint8Array(), sha256: '' }) });
    expect('writeFlash' in t).toBe(false);
    const asBridge: RomTransport = t;
    expect(typeof asBridge.readFlash).toBe('function');
  });

  it('source tripwire: no write switch, no --sim, no flash permission, pure files import no node: module', () => {
    const files = readdirSync(here).filter((f) => /\.tsx?$/.test(f));
    const isTest = (f: string) => /\.test\.tsx?$/.test(f) || f === 'testkit.ts';
    const pure = ['protocol.ts', 'errors.ts', 'client.ts', 'consent.ts', 'transport.ts', 'dumpmap.ts', 'sim-transport.ts', 'testkit.ts', 'index.ts'];
    for (const f of files) {
      const src = readFileSync(join(here, f), 'utf8');
      if (!isTest(f)) {
        expect(src, f).not.toMatch(/allow-write/);
        expect(src, f).not.toMatch(/['"`]--sim['"`]/);
      }
      for (const m of src.matchAll(/permissions\s*:\s*\[([^\]]*)\]/g)) expect(m[1], `${f}: ${m[0]}`).not.toMatch(/['"]flash['"]/);
      if (pure.includes(f)) {
        expect(src, f).not.toMatch(/from\s+['"]node:/);
        expect(src, f).not.toMatch(/\b(document|window)\./);
      }
    }
    expect(files).toEqual(expect.arrayContaining(['protocol.ts', 'errors.ts', 'client.ts', 'consent.ts', 'transport.ts', 'dumpmap.ts', 'supervisor.ts', 'loader-store.ts', 'node.ts', 'ui.tsx', 'index.ts']));
  });

  it('a data event size never exceeds the protocol limit', () => {
    expect(toBase64(new Uint8Array(HELPER_LIMITS.maxDataEventBytes)).length).toBeLessThanOrEqual(32800);
  });
});

/**
 * Test support for the helper path (tests only; not exported from the package index): a scripted fake helper that
 * speaks the JSON-lines protocol of docs/device-io-design.md §3.3-3.5 over a LineChannel or a fake child process.
 * It models what the TypeScript side must cope with; it is NOT the helper's simulator and NOT a device.
 */
import { sha256Hex } from '../sha256';
import type { LineChannel } from './client';
import type { ChildLike, PipeServerLike, SocketLike, SpawnLike } from './supervisor';
import { HELPER_LIMITS, HELPER_OPCODES, REFERENCE_LOADER, toBase64, type HelperCommand, type HelperHello } from './protocol';

/** A hello the supervisor accepts. */
export function goodHello(over: Partial<HelperHello> = {}): HelperHello {
  return {
    ev: 'hello', proto: 1, helper: 'fm1box-usb', version: '0.1.0', os: 'windows', arch: 'x86_64', backend: 'scsi-passthrough', role: 'direct',
    features: [], elevated: false, can_elevate: true, write_compiled: false, expect: { usb: '4c4a:8057', vendor: 'WL82', product: 'UBOOT1.00' },
    opcodes: [...HELPER_OPCODES], loader_allow: [{ ...REFERENCE_LOADER }], flash_ids: ['0x856014', '0xB36014'], chip_key: '0x980F', max_chunk: 512,
    validated_on_hardware: false, ...over,
  };
}

/** Behaviour of the fake helper. */
export interface FakeHelperOptions {
  /** null = never send a hello. */
  hello?: HelperHello | null;
  /** The 1 MiB image served by `read`. */
  image?: Uint8Array;
  /** Number of candidates `list` reports (default 1); `appearAfterLists` delays the first one. */
  devices?: number;
  appearAfterLists?: number;
  selftestOk?: boolean;
  /** `{cmd: code}`: answer that command with this error. */
  errors?: Partial<Record<HelperCommand, string>>;
  /** Never answer this command. */
  stall?: HelperCommand;
  /** Misbehaviours on `read`. */
  readFault?: 'non-contiguous' | 'wrong-sha' | 'beyond-range' | 'oversize-line' | 'garbage' | 'device-lost' | 'flip-pass-2';
  /** Elevation: what `elevate` answers. */
  elevate?: { launched: boolean; already_elevated?: boolean };
  dataChunk?: number;
  /** Called for every request before it is handled. */
  onRequest?: (req: { id: number; cmd: string } & Record<string, unknown>) => void;
}

/** In-process fake helper. `requests` records every request line it received (parsed). */
export class FakeHelper {
  readonly requests: Array<{ id: number; cmd: string } & Record<string, unknown>> = [];
  private out: ((line: string) => void) | null = null;
  private lists = 0;
  private session: string | null = null;
  private passes = 0;
  private readonly stalled = new Set<number>();
  closed = false;

  constructor(readonly o: FakeHelperOptions = {}) {}

  /** Connect the output side; the hello is sent asynchronously. */
  attach(out: (line: string) => void): void {
    this.out = out;
    const hello = this.o.hello === undefined ? goodHello() : this.o.hello;
    if (hello) queueMicrotask(() => this.emit(hello));
  }
  /** Emit one raw line (tests may inject arbitrary output). */
  emit(obj: unknown): void {
    if (this.closed || !this.out) return;
    this.out(typeof obj === 'string' ? obj : JSON.stringify(obj));
  }
  /** Feed one request line. */
  receive(line: string): void {
    if (this.closed) return;
    const req = JSON.parse(line) as { id: number; cmd: HelperCommand } & Record<string, unknown>;
    this.requests.push(req);
    this.o.onRequest?.(req);
    queueMicrotask(() => this.handle(req));
  }
  /** Commands in the order received. */
  get commands(): string[] { return this.requests.map((r) => r.cmd); }

  private reply(id: number, result: Record<string, unknown>): void { this.emit({ id, ok: true, result }); }
  private error(id: number, code: string, message = code): void { this.emit({ id, ok: false, error: { code, message } }); }

  private handle(req: { id: number; cmd: HelperCommand } & Record<string, unknown>): void {
    const { id, cmd } = req;
    if (this.o.stall === cmd) { this.stalled.add(id); return; }
    const err = this.o.errors?.[cmd];
    if (err) { if (cmd === 'open') this.session = null; return this.error(id, err); }
    switch (cmd) {
      case 'ping': return this.reply(id, {});
      case 'selftest': return this.reply(id, { ok: this.o.selftestOk !== false, checks: [{ name: 'crc16-xmodem', ok: true }, { name: 'sha256', ok: this.o.selftestOk !== false }] });
      case 'list': {
        this.lists++;
        const n = this.lists > (this.o.appearAfterLists ?? 0) ? this.o.devices ?? 1 : 0;
        const devices = Array.from({ length: n }, (_, k) => ({ path: `\\\\?\\usbstor#disk&ven_wl82#${k}`, instance: `USBSTOR\\DISK&VEN_WL82&PROD_UBOOT1.00\\${k}`, usb: { vid: '4c4a', pid: '8057' }, os_vendor: 'WL82', os_product: 'UBOOT1.00', source: 'setupapi' }));
        return this.reply(id, { devices, other_disks_skipped: 3, scsi_commands_sent: 0, handles_opened: 0 });
      }
      case 'open': {
        this.session = 's1';
        return this.reply(id, {
          session: 's1', path: 'p', instance: String(req.expect_instance ?? 'i'), vendor: 'WL82', product: 'UBOOT1.00', revision: '1.00', chip_key: '0x980F',
          flash: { type: 3, jedec: '0x856014', bytes: HELPER_LIMITS.flashBytes }, io_max: 512, loader: { sha256: REFERENCE_LOADER.sha256, bytes: REFERENCE_LOADER.bytes, blocks: 47 }, keepalive: { opcode: 'FC0A', interval_ms: 1000 },
        });
      }
      case 'read': return this.read(req);
      case 'status': return this.reply(id, { session: this.session ? { id: this.session, instance: 'i', passes: this.passes, verified_full_sha256: null } : null, keepalive: { opcode: 'FC0A', sent: 0, failed: 0 }, cdb_counts: {}, role: 'direct' });
      case 'cancel': {
        // As the real helper (§3.5 #10): the target ends with E_CANCELLED.
        const target = Number(req.target);
        if (!this.stalled.delete(target)) return this.reply(id, { cancelled: false });
        this.error(target, 'E_CANCELLED');
        return this.reply(id, { cancelled: true });
      }
      case 'close': this.session = null; return this.reply(id, { closed: true, note: 'power-cycle the FM-1 to leave download mode' });
      case 'quit': this.reply(id, {}); this.closed = true; return;
      case 'elevate': return this.reply(id, this.o.elevate ?? { launched: true, pid: 4242 });
      case 'describe': return this.reply(id, { proto: 1, commands: [], error_codes: [], opcodes: [...HELPER_OPCODES] });
      default: return this.error(id, 'E_UNKNOWN_CMD');
    }
  }

  private read(req: Record<string, unknown> & { id: number }): void {
    const { id } = req;
    const offset = Number(req.offset); const length = Number(req.length);
    if (!this.session || req.session !== this.session) return this.error(id, 'E_NO_SESSION');
    const image = this.o.image ?? new Uint8Array(HELPER_LIMITS.flashBytes).fill(0xa5);
    this.passes++;
    const bytes = image.slice(offset, offset + length);
    if (this.o.readFault === 'flip-pass-2' && this.passes === 2) bytes[0x1234 % bytes.length]! ^= 0x10;
    const chunk = this.o.dataChunk ?? HELPER_LIMITS.maxDataEventBytes;
    if (this.o.readFault === 'garbage') return this.emit('{"id":' + id + ',"ev":"data",');
    if (this.o.readFault === 'oversize-line') return this.emit(`{"ev":"log","level":"info","msg":"${'x'.repeat(HELPER_LIMITS.maxLine + 10)}"}`);
    if (this.o.readFault === 'device-lost') { this.emit({ ev: 'device_lost', session: 's1', reason: 'unplugged' }); return this.error(id, 'E_DEVICE_LOST'); }
    for (let at = 0; at < bytes.length; at += chunk) {
      const part = bytes.subarray(at, Math.min(bytes.length, at + chunk));
      let off = offset + at;
      if (this.o.readFault === 'non-contiguous' && at === chunk) off += 1;
      if (this.o.readFault === 'beyond-range' && at + chunk >= bytes.length) { this.emit({ id, ev: 'data', offset: off, len: part.length, b64: toBase64(part) }); this.emit({ id, ev: 'data', offset: off + part.length, len: 16, b64: toBase64(new Uint8Array(16)) }); break; }
      this.emit({ id, ev: 'data', offset: off, len: part.length, b64: toBase64(part) });
      if (at % (chunk * 8) === 0) this.emit({ id, ev: 'progress', phase: 'read', done: Math.min(bytes.length, at + chunk), total: bytes.length });
    }
    const sha = this.o.readFault === 'wrong-sha' ? '0'.repeat(64) : sha256Hex(bytes);
    this.reply(id, { offset, length, sha256: sha, cdbs: Math.ceil(length / 512), elapsed_ms: 0, pass: this.passes, matches_previous_pass: this.passes > 1 ? this.o.readFault !== 'flip-pass-2' : null, mismatch_blocks: this.o.readFault === 'flip-pass-2' && this.passes === 2 ? [0x1000] : [] });
  }
}

/** A LineChannel connected to a FakeHelper. */
export function fakeChannel(helper: FakeHelper): LineChannel & { closeFromHelper(code: number | null): void } {
  const lines = new Set<(l: string) => void>();
  const closes = new Set<(i: { code: number | null; reason: string }) => void>();
  helper.attach((l) => { for (const f of lines) f(l); });
  return {
    send: (line) => helper.receive(line),
    onLine: (f) => { lines.add(f); return () => lines.delete(f); },
    onClose: (f) => { closes.add(f); return () => closes.delete(f); },
    close: () => { helper.closed = true; },
    closeFromHelper: (code) => { helper.closed = true; for (const c of closes) c({ code, reason: 'exited' }); },
  };
}

/** A spawn() that starts FakeHelpers and records exactly how it was called. */
export function fakeSpawn(make: () => FakeHelper): { spawn: SpawnLike; calls: Array<{ command: string; args: readonly string[]; options: unknown }>; helpers: FakeHelper[]; killed: number } {
  const rec = { calls: [] as Array<{ command: string; args: readonly string[]; options: unknown }>, helpers: [] as FakeHelper[], killed: 0 };
  const spawn: SpawnLike = (command, args, options) => {
    rec.calls.push({ command, args: [...args], options });
    const helper = make();
    rec.helpers.push(helper);
    let onData: ((c: unknown) => void) | null = null;
    const exits: Array<(code: number | null, signal: string | null) => void> = [];
    let buf = '';
    const child: ChildLike = {
      pid: 1000 + rec.calls.length,
      stdin: { write: (chunk: string) => { buf += chunk; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); helper.receive(l); } return true; }, end: () => undefined },
      stdout: { on: (_ev: 'data', fn: (c: unknown) => void) => { onData = fn; } },
      stderr: { on: () => undefined },
      on: ((ev: string, fn: (...a: never[]) => void) => { if (ev === 'exit') exits.push(fn as never); }) as ChildLike['on'],
      kill: () => { rec.killed++; helper.closed = true; for (const e of exits) e(null, 'SIGKILL'); return true; },
    };
    helper.attach((line) => onData?.(`${line}\n`));
    return child;
  };
  return Object.assign(rec, { spawn });
}

/** A deterministic 1 MiB test image (not firmware). */
export function testImage(seed = 7): Uint8Array {
  const out = new Uint8Array(HELPER_LIMITS.flashBytes);
  let x = seed >>> 0 || 1;
  for (let i = 0; i < out.length; i++) { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; out[i] = x & 0xff; }
  return out;
}

/** A fake elevation-pipe socket connected to a FakeHelper (the elevated worker). */
export function fakeSocket(helper: FakeHelper): SocketLike & { destroyed: boolean } {
  let onData: ((c: unknown) => void) | null = null;
  const pending: string[] = [];
  const closes: Array<() => void> = [];
  let buf = '';
  const sock = {
    destroyed: false,
    // Like a real socket, data written before a 'data' listener exists is buffered, not lost.
    on: ((ev: string, fn: (...a: never[]) => void) => { if (ev === 'data') { onData = fn as never; queueMicrotask(() => { for (const l of pending.splice(0)) onData!(l); }); } if (ev === 'close') closes.push(fn as never); }) as SocketLike['on'],
    write: (chunk: string) => { buf += chunk; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); helper.receive(l); } return true; },
    destroy: () => { if (sock.destroyed) return; sock.destroyed = true; helper.closed = true; for (const c of closes) c(); },
  };
  helper.attach((line) => { if (onData) onData(`${line}\n`); else pending.push(`${line}\n`); });
  return sock;
}

/** A fake named-pipe server; `connect(socket)` simulates the elevated worker connecting. */
export function fakePipeServer(): PipeServerLike & { path: string | null; closed: boolean; connect(s: SocketLike): void; failListen?: Error } {
  const conns: Array<(s: SocketLike) => void> = [];
  let onError: ((e: Error) => void) | null = null;
  const srv = {
    maxConnections: 0, path: null as string | null, closed: false, failListen: undefined as Error | undefined,
    listen: (path: string, cb: () => void) => { if (srv.failListen) { queueMicrotask(() => onError?.(srv.failListen!)); return; } srv.path = path; queueMicrotask(cb); },
    once: (_ev: 'error', fn: (e: Error) => void) => { onError = fn; },
    on: (_ev: 'connection', fn: (s: SocketLike) => void) => { conns.push(fn); },
    close: () => { srv.closed = true; },
    connect: (s: SocketLike) => { for (const c of conns) c(s); },
  };
  return srv;
}

export { sha256Hex };

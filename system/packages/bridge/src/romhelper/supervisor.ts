/**
 * Locates, verifies, starts and stops the native helper `fm1box-usb` (docs/device-io-design.md §4.4). Node only.
 *
 *   - The binary is looked for in exactly one place: <resourcesDir>/native/<platformKey>/fm1box-usb[.exe], with its
 *     provenance file beside it. Its SHA-256 must equal the provenance value immediately before EVERY start and again
 *     immediately before `elevate`.
 *   - It is spawned with the literal empty argv (no shell). This file has no code path that passes the simulator switch.
 *   - The hello is checked independently of what the helper claims: no write support, no features, exactly the seven
 *     opcodes and exactly the one pinned loader hash; then `selftest` must pass before any device command.
 *   - One helper process at a time; a 15 s watchdog while a command runs; every stop is cancel -> quit -> kill tree.
 */
import { spawn as nodeSpawn } from 'node:child_process';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { HelperClient, type HelperConnection, type LineChannel, type TimersLike } from './client';
import { RomHelperError } from './errors';
import { HELPER_CHIP_KEY, HELPER_EXPECT, HELPER_LIMITS, HELPER_NAME, HELPER_OPCODES, HELPER_PROTO, REFERENCE_LOADER, type HelperHello } from './protocol';

export type { HelperConnection } from './client';

/** Where the helper and its provenance are. */
export interface HelperLocation { path: string; provenancePath: string; expectedSha256: string; platformKey: string }

/** The parts of a child process the supervisor uses (a real ChildProcess satisfies it; tests inject fakes). */
export interface ChildLike {
  pid?: number;
  stdin: { write(chunk: string): unknown; end?(): unknown } | null;
  stdout: { on(ev: 'data', fn: (chunk: unknown) => void): unknown } | null;
  stderr?: { on(ev: 'data', fn: (chunk: unknown) => void): unknown } | null;
  on(ev: 'exit', fn: (code: number | null, signal: string | null) => void): unknown;
  on(ev: 'error', fn: (err: Error) => void): unknown;
  kill(signal?: string): unknown;
}
/** spawn as the supervisor calls it. */
export type SpawnLike = (command: string, args: readonly string[], options: { shell: false; windowsHide: true; stdio: ['pipe', 'pipe', 'pipe'] }) => ChildLike;
/** The parts of a net socket the elevation pipe uses. */
export interface SocketLike {
  on(ev: 'data', fn: (chunk: unknown) => void): unknown;
  on(ev: 'close', fn: () => void): unknown;
  on(ev: 'error', fn: (err: Error) => void): unknown;
  write(chunk: string): unknown;
  destroy(): unknown;
}
/** The parts of a net server the elevation pipe uses. */
export interface PipeServerLike {
  maxConnections: number;
  listen(path: string, cb: () => void): unknown;
  once(ev: 'error', fn: (err: Error) => void): unknown;
  on(ev: 'connection', fn: (socket: SocketLike) => void): unknown;
  close(): unknown;
}

/** Supervisor options; everything except `resourcesDir` is injectable for tests. */
export interface SupervisorOptions {
  /** host.resourcesDir */
  resourcesDir: string;
  platform?: NodeJS.Platform;
  arch?: string;
  spawn?: SpawnLike;
  timers?: TimersLike;
  now?: () => number;
  createPipeServer?: () => PipeServerLike;
  killTree?: (child: ChildLike) => void;
  randomHex?: (bytes: number) => string;
  /** Default 15,000 ms. */
  watchdogMs?: number;
  /** Default 60,000 ms. */
  elevationWaitMs?: number;
}

const DEFAULT_TIMERS: TimersLike = { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>) };

/** Split a byte/char stream into LF-terminated lines; an over-long partial line is delivered as is (and rejected by the client). */
function lineSplitter(onLine: (line: string) => void): (chunk: unknown) => void {
  let buf = '';
  return (chunk) => {
    buf += typeof chunk === 'string' ? chunk : new TextDecoder().decode(chunk as Uint8Array);
    for (;;) {
      const i = buf.indexOf('\n');
      if (i < 0) break;
      const line = buf.slice(0, i).replace(/\r$/, '');
      buf = buf.slice(i + 1);
      if (line.length) onLine(line);
    }
    if (buf.length > HELPER_LIMITS.maxLine + 1) { const line = buf; buf = ''; onLine(line); }
  };
}

/** A LineChannel over a child's stdio. */
export function childChannel(child: ChildLike): LineChannel {
  const lines = new Set<(l: string) => void>();
  const closes = new Set<(i: { code: number | null; reason: string }) => void>();
  let closed = false;
  const closeAll = (code: number | null, reason: string) => { if (closed) return; closed = true; for (const c of closes) c({ code, reason }); };
  child.stdout?.on('data', lineSplitter((l) => { for (const f of lines) f(l); }));
  child.on('exit', (code, signal) => closeAll(code, signal ? `signal ${signal}` : 'exited'));
  child.on('error', (err) => closeAll(null, err.message));
  return {
    send: (line) => { if (!closed) child.stdin?.write(`${line}\n`); },
    onLine: (f) => { lines.add(f); return () => lines.delete(f); },
    onClose: (f) => { closes.add(f); return () => closes.delete(f); },
    close: () => { try { child.stdin?.end?.(); } catch { /* gone */ } },
  };
}

/** A LineChannel over the elevation pipe. */
export function socketChannel(socket: SocketLike): LineChannel {
  const lines = new Set<(l: string) => void>();
  const closes = new Set<(i: { code: number | null; reason: string }) => void>();
  let closed = false;
  const closeAll = (reason: string) => { if (closed) return; closed = true; for (const c of closes) c({ code: null, reason }); };
  socket.on('data', lineSplitter((l) => { for (const f of lines) f(l); }));
  socket.on('close', () => closeAll('pipe closed'));
  socket.on('error', (err) => closeAll(err.message));
  return {
    send: (line) => { if (!closed) socket.write(`${line}\n`); },
    onLine: (f) => { lines.add(f); return () => lines.delete(f); },
    onClose: (f) => { closes.add(f); return () => closes.delete(f); },
    close: () => { try { socket.destroy(); } catch { /* gone */ } },
  };
}

/** Kill a process and its children (Windows: taskkill /T /F, as the runtime supervisor does). */
function defaultKillTree(child: ChildLike): void {
  try {
    if (process.platform === 'win32' && child.pid) nodeSpawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () => undefined);
    else child.kill('SIGKILL');
  } catch { /* already gone */ }
}

const sameSet = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && [...a].sort().join('|') === [...b].sort().join('|');

/** Starts and stops the helper process. One process (or one elevated worker) at a time. */
export class HelperSupervisor {
  private readonly live = new Set<HelperConnection>();
  private readonly platform: NodeJS.Platform;
  private readonly arch: string;
  private readonly timers: TimersLike;

  constructor(private readonly opts: SupervisorOptions) {
    this.platform = opts.platform ?? process.platform;
    this.arch = opts.arch ?? process.arch;
    this.timers = opts.timers ?? DEFAULT_TIMERS;
  }

  /** Number of helper connections alive. */
  get running(): number { return this.live.size; }

  /** Find the packaged helper. Throws `rom_helper_missing` / `rom_unsupported_os` / `rom_helper_tampered`. */
  locate(): HelperLocation {
    const key = this.platform === 'win32' && this.arch === 'x64' ? 'win32-x64' : this.platform === 'linux' && this.arch === 'x64' ? 'linux-x64' : this.platform === 'linux' && this.arch === 'arm64' ? 'linux-arm64' : null;
    if (!key) throw new RomHelperError('rom_unsupported_os', `No ROM helper exists for ${this.platform}-${this.arch}.`);
    const dir = join(this.opts.resourcesDir, 'native', key);
    const path = join(dir, this.platform === 'win32' ? 'fm1box-usb.exe' : 'fm1box-usb');
    const provenancePath = join(dir, 'fm1box-usb.json');
    if (!existsSync(path) || !existsSync(provenancePath)) throw new RomHelperError('rom_helper_missing', `The ROM helper is not packaged for ${key} in this build (${path}).`);
    let prov: { sha256?: unknown; features?: unknown; backends?: Record<string, unknown>; proto?: unknown };
    try { prov = JSON.parse(readFileSync(provenancePath, 'utf8')); } catch { throw new RomHelperError('rom_helper_missing', 'The ROM helper\'s provenance file is unreadable.'); }
    if (prov.backends?.[key] !== 'built') throw new RomHelperError('rom_helper_missing', `The ROM helper's backend for ${key} is "${String(prov.backends?.[key] ?? 'absent')}", not "built".`);
    if (typeof prov.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(prov.sha256)) throw new RomHelperError('rom_helper_tampered', 'The provenance file has no valid SHA-256.');
    if (!Array.isArray(prov.features) || prov.features.length !== 0) throw new RomHelperError('rom_helper_tampered', 'The provenance file lists build features; the shipped helper has none.');
    if (prov.proto !== undefined && prov.proto !== HELPER_PROTO) throw new RomHelperError('rom_helper_incompatible', `The packaged helper speaks protocol ${String(prov.proto)}.`);
    return { path, provenancePath, expectedSha256: prov.sha256, platformKey: key };
  }

  /** Hash the binary now and compare with the provenance. Throws `rom_helper_tampered`. */
  async verifyBinary(): Promise<{ sha256: string }> {
    const loc = this.locate();
    let sha256: string;
    try { sha256 = createHash('sha256').update(readFileSync(loc.path)).digest('hex'); } catch (err) { throw new RomHelperError('rom_helper_missing', `The ROM helper could not be read: ${(err as Error).message}`); }
    if (sha256 !== loc.expectedSha256) throw new RomHelperError('rom_helper_tampered', `The ROM helper's SHA-256 is ${sha256}, the provenance says ${loc.expectedSha256}. It was not started.`, 'Reinstall FM1box.');
    return { sha256 };
  }

  /** Verify, spawn (argv = []), hello, selftest. */
  async start(): Promise<HelperConnection> {
    if (this.live.size) throw new RomHelperError('rom_busy', 'A ROM helper is already running.', 'Cancel the prepared extraction first (device.rom.cancel).');
    const loc = this.locate();
    await this.verifyBinary();
    const spawn = this.opts.spawn ?? (nodeSpawn as unknown as SpawnLike);
    const child = spawn(loc.path, [], { shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    child.stderr?.on('data', () => undefined);
    const kill = () => (this.opts.killTree ?? defaultKillTree)(child);
    return this.handshake(childChannel(child), kill, 'direct', null);
  }

  /** Windows: start, then ask the helper to relaunch itself elevated through UAC and connect back over a named pipe. */
  async startElevated(): Promise<HelperConnection> {
    if (this.platform !== 'win32') throw new RomHelperError('rom_elevation_unsupported', 'In-app elevation exists on Windows only.');
    const direct = await this.start();
    if (direct.hello.elevated) return direct;
    if (!direct.hello.can_elevate) { await direct.dispose(); throw new RomHelperError('rom_elevation_unsupported', 'This helper cannot elevate itself.'); }
    const hex = this.opts.randomHex ?? ((n: number) => randomBytes(n).toString('hex'));
    const pipe = `\\\\.\\pipe\\fm1box-usb-${hex(16)}`;
    const token = hex(32);
    const server = (this.opts.createPipeServer ?? (() => createServer() as unknown as PipeServerLike))();
    server.maxConnections = 1;
    let accepted: SocketLike | null = null;
    const connection = new Promise<SocketLike>((resolve) => {
      server.on('connection', (socket) => {
        if (accepted) { try { socket.destroy(); } catch { /* ignore */ } return; }
        accepted = socket;
        try { server.close(); } catch { /* ignore */ }
        resolve(socket);
      });
    });
    try {
      await new Promise<void>((resolve, reject) => {
        server.once('error', (err) => reject(new RomHelperError('rom_elevation_failed', `The elevation pipe could not be created: ${err.message}`)));
        server.listen(pipe, () => resolve());
      });
      const { sha256 } = await this.verifyBinary(); // immediately before elevate
      const r = await direct.client.request('elevate', { pipe, token, self_sha256: sha256 });
      if (r.already_elevated) { try { server.close(); } catch { /* ignore */ } return direct; }
      const waitMs = this.opts.elevationWaitMs ?? 60_000;
      let timer: unknown = null;
      const socket = await Promise.race([
        connection,
        new Promise<never>((_, reject) => { timer = this.timers.setTimeout(() => reject(new RomHelperError('rom_elevation_timeout', `The elevated helper did not connect within ${waitMs} ms.`)), waitMs); }),
      ]).finally(() => { if (timer !== null) this.timers.clearTimeout(timer); });
      let worker: HelperConnection;
      try {
        worker = await this.handshake(socketChannel(socket), () => { try { socket.destroy(); } catch { /* ignore */ } }, 'elevated-worker', token, true);
      } catch (err) {
        const e = err as RomHelperError;
        throw e.code === 'rom_helper_incompatible' || e.code === 'rom_protocol' || e.code === 'rom_helper_timeout'
          ? new RomHelperError('rom_elevation_timeout', `The process on the elevation pipe is not the elevated helper: ${e.message}`) : e;
      }
      await direct.dispose();
      return worker;
    } catch (err) {
      try { server.close(); } catch { /* ignore */ }
      await direct.dispose();
      throw err;
    }
  }

  /** Stop every helper. */
  async disposeAll(): Promise<void> {
    await Promise.all([...this.live].map((c) => c.dispose()));
  }

  private async handshake(channel: LineChannel, kill: () => void, role: 'direct' | 'elevated-worker', token: string | null, extra = false): Promise<HelperConnection> {
    let killed = false;
    const killOnce = () => { if (!killed) { killed = true; kill(); } };
    const client = new HelperClient(channel, { timers: this.timers, watchdogMs: this.opts.watchdogMs ?? 15_000, onFailure: killOnce });
    let disposed: Promise<void> | null = null;
    const conn: HelperConnection = {
      client,
      hello: null as unknown as HelperHello,
      elevated: false,
      dispose: () => {
        disposed ??= (async () => {
          try {
            if (!client.closed) {
              const running = client.runningId;
              if (running !== null) await client.request('cancel', { target: running }, { timeoutMs: 2000 }).catch(() => undefined);
              await client.request('quit', {}, { timeoutMs: 1000 }).catch(() => undefined);
            }
          } finally {
            client.close();
            killOnce();
            this.live.delete(conn);
          }
        })();
        return disposed;
      },
    };
    if (!extra || !this.live.size || role === 'elevated-worker') this.live.add(conn);
    try {
      const hello = await client.hello(5000);
      checkHello(hello, role, token);
      const st = await client.request('selftest', {});
      if (!st.ok) throw new RomHelperError('rom_helper_selftest_failed', `The ROM helper's self-test failed: ${st.checks.filter((c) => !c.ok).map((c) => c.name).join(', ') || 'no detail'}.`);
      conn.hello = hello;
      conn.elevated = hello.elevated;
      return conn;
    } catch (err) {
      await conn.dispose();
      throw err instanceof RomHelperError ? err : new RomHelperError('rom_protocol', String(err));
    }
  }
}

/** Independent acceptance of a hello (§4.4): the supervisor does not rely on `write_compiled`, but still refuses it. */
export function checkHello(h: HelperHello, role: 'direct' | 'elevated-worker', token: string | null): void {
  const problems: string[] = [];
  if (h.proto !== HELPER_PROTO) problems.push(`proto ${h.proto}`);
  if (h.helper !== HELPER_NAME) problems.push(`helper "${h.helper}"`);
  if (h.write_compiled !== false) problems.push('write_compiled is true');
  if (h.features.length) problems.push(`features ${JSON.stringify(h.features)}`);
  if (h.backend === 'sim') problems.push('simulator backend');
  if (!sameSet(h.opcodes.map((o) => o.toUpperCase()), HELPER_OPCODES)) problems.push(`opcodes ${h.opcodes.join(',')}`);
  if (h.loader_allow.length !== 1 || h.loader_allow[0]!.sha256 !== REFERENCE_LOADER.sha256 || h.loader_allow[0]!.bytes !== REFERENCE_LOADER.bytes) problems.push(`loader allowlist ${h.loader_allow.map((l) => l.sha256.slice(0, 8)).join(',')}`);
  if (h.expect.usb.toLowerCase() !== HELPER_EXPECT.usb || h.expect.vendor !== HELPER_EXPECT.vendor || h.expect.product !== HELPER_EXPECT.product) problems.push('expected identity');
  if (h.chip_key.toUpperCase() !== HELPER_CHIP_KEY.toUpperCase()) problems.push(`chip key ${h.chip_key}`);
  if (h.max_chunk > HELPER_LIMITS.maxChunk) problems.push(`max_chunk ${h.max_chunk}`);
  if (h.role !== role) problems.push(`role ${h.role}`);
  if (problems.length) throw new RomHelperError('rom_helper_incompatible', `The ROM helper's hello is not acceptable: ${problems.join('; ')}.`, 'Reinstall FM1box; a helper with write support or extra capabilities is never used.');
  if (role === 'elevated-worker') {
    const ok = !!token && !!h.token && h.token.length === token.length && timingSafeEqual(Buffer.from(h.token), Buffer.from(token));
    if (!h.elevated || !ok) throw new RomHelperError('rom_elevation_timeout', 'The process on the elevation pipe did not present the expected token or is not elevated.');
  }
}

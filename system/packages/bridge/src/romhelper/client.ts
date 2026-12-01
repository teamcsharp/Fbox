/**
 * Client for the helper's JSON-lines protocol over any line channel (stdio pipe, named pipe, test script). Pure.
 *
 * Rules (docs/device-io-design.md §4.3): helper output is untrusted — every line is size-checked and
 * schema-validated, and a violation closes the channel with `rom_protocol`. Requests are sent one at a time except
 * `cancel` and `status`. `data` events must be contiguous, ascending and inside the requested range. An aborted
 * signal sends `cancel` for the running id. There are no retries anywhere in this file.
 */
import { RomHelperError, fromHelperError } from './errors';
import {
  HELPER_LIMITS, HELPER_TIMEOUTS, HelperProtocolError, RESULT_SCHEMAS, fromBase64, parseHelperLine, utf8Length,
  type HelperArgs, type HelperCommand, type HelperHello, type HelperProgress, type HelperResults, type HelperUnsolicited,
} from './protocol';

/** A bidirectional line transport. `send` gets one line without the terminating LF. */
export interface LineChannel {
  send(line: string): void;
  onLine(listener: (line: string) => void): () => void;
  onClose(listener: (info: { code: number | null; reason: string }) => void): () => void;
  close(): void;
}
/** Injectable timers (tests use a virtual clock). */
export interface TimersLike { setTimeout(fn: () => void, ms: number): unknown; clearTimeout(h: unknown): void }
/** The part of AbortSignal the client uses. */
export interface AbortLike { readonly aborted: boolean; addEventListener(type: 'abort', listener: () => void): void }
/** Per-request options. */
export interface RequestOptions {
  timeoutMs?: number;
  signal?: AbortLike;
  onProgress?: (p: HelperProgress) => void;
  onData?: (offset: number, bytes: Uint8Array) => void;
}
/** Client construction options. */
export interface HelperClientOptions {
  timers?: TimersLike;
  onLog?: (level: 'info' | 'warn', msg: string) => void;
  onDeviceLost?: (reason: string) => void;
  /** While a command runs, no line for this long fails it with `rom_helper_timeout` (supervisor: 15,000 ms). */
  watchdogMs?: number;
  /** Called once when the watchdog fired or the channel failed; the supervisor kills the process. */
  onFailure?: (err: RomHelperError) => void;
}

/** A started, verified helper (from `HelperSupervisor.start()` / `startElevated()`). */
export interface HelperConnection {
  client: HelperClient;
  hello: HelperHello;
  elevated: boolean;
  /** Clean close: cancel, close, quit, then kill the process (tree). Never throws. */
  dispose(): Promise<void>;
}

const BYPASS = new Set<HelperCommand>(['cancel', 'status']);
const DEFAULT_TIMERS: TimersLike = { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>) };

interface Pending {
  id: number;
  cmd: HelperCommand;
  resolve: (v: unknown) => void;
  reject: (e: RomHelperError) => void;
  timer: unknown;
  opts: RequestOptions;
  /** `read` with emit: the range data events must stay inside, and the next expected offset. */
  range: { start: number; end: number; next: number } | null;
}

/** Correlates requests with replies on one helper channel. One instance per helper process. */
export class HelperClient {
  private seq = 0;
  private readonly pending = new Map<number, Pending>();
  private readonly queue: Array<{ start: () => void; cancel: (e: RomHelperError) => void }> = [];
  private running: Pending | null = null;
  private helloValue: HelperHello | null = null;
  private readonly helloWaiters: Array<{ resolve: (h: HelperHello) => void; reject: (e: RomHelperError) => void }> = [];
  private failure: RomHelperError | null = null;
  private readonly listeners = new Set<(e: HelperUnsolicited) => void>();
  private watchdog: unknown = null;
  private readonly timers: TimersLike;
  private readonly offs: Array<() => void> = [];
  /** Ids of every request sent, in order (for evidence and tests). */
  readonly sent: Array<{ id: number; cmd: HelperCommand }> = [];

  constructor(private readonly channel: LineChannel, private readonly opts: HelperClientOptions = {}) {
    this.timers = opts.timers ?? DEFAULT_TIMERS;
    this.offs.push(channel.onLine((line) => this.onLine(line)));
    this.offs.push(channel.onClose((info) => this.fail(new RomHelperError('rom_helper_crashed', `The ROM helper closed its channel (${info.code === null ? 'no exit code' : `exit code ${info.code}`}: ${info.reason}).`, 'Nothing is written in mask-ROM mode by FM1box. Power-cycle the FM-1 if it was in download mode.'), false)));
  }

  /** True once the channel failed or was closed. */
  get closed(): boolean { return this.failure !== null; }
  /** The id of the serial command that is running, or null. */
  get runningId(): number | null { return this.running?.id ?? null; }

  /** Subscribe to unsolicited events (log, device_lost, fatal). */
  onEvent(listener: (e: HelperUnsolicited) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** The helper's first line. Default timeout 5,000 ms. */
  hello(timeoutMs = 5000): Promise<HelperHello> {
    if (this.helloValue) return Promise.resolve(this.helloValue);
    if (this.failure) return Promise.reject(this.failure);
    return new Promise((resolve, reject) => {
      const timer = this.timers.setTimeout(() => this.fail(new RomHelperError('rom_helper_timeout', `The ROM helper sent no hello within ${timeoutMs} ms.`), true), timeoutMs);
      this.helloWaiters.push({ resolve: (h) => { this.timers.clearTimeout(timer); resolve(h); }, reject: (e) => { this.timers.clearTimeout(timer); reject(e); } });
    });
  }

  /** Send one command and wait for its terminal reply (validated against the command's result schema). */
  request<C extends HelperCommand>(cmd: C, args: HelperArgs[C], opts: RequestOptions = {}): Promise<HelperResults[C]> {
    if (this.failure) return Promise.reject(this.failure);
    return new Promise<HelperResults[C]>((resolve, reject) => {
      const start = (): void => this.start(cmd, args, opts, resolve as (v: unknown) => void, reject);
      if (BYPASS.has(cmd)) { start(); return; }
      if (opts.signal?.aborted) { reject(new RomHelperError('rom_cancelled', `${cmd} was cancelled before it was sent.`)); return; }
      const entry = { start, cancel: reject };
      this.queue.push(entry);
      opts.signal?.addEventListener('abort', () => {
        const i = this.queue.indexOf(entry);
        if (i >= 0) { this.queue.splice(i, 1); reject(new RomHelperError('rom_cancelled', `${cmd} was cancelled before it was sent.`)); }
      });
      this.pump();
    });
  }

  /** Close the channel. Pending requests fail with `rom_cancelled`. */
  close(): void {
    this.fail(new RomHelperError('rom_cancelled', 'The helper channel was closed.'), true);
  }

  // ------------------------------------------------------------------------------------------------

  private pump(): void {
    if (this.running || this.failure) return;
    const next = this.queue.shift();
    next?.start();
  }

  private start(cmd: HelperCommand, args: unknown, opts: RequestOptions, resolve: (v: unknown) => void, reject: (e: RomHelperError) => void): void {
    if (this.failure) { reject(this.failure); return; }
    const id = ++this.seq;
    const line = JSON.stringify({ id, cmd, ...(args as object) });
    if (utf8Length(line) > HELPER_LIMITS.maxLine) { reject(new RomHelperError('rom_protocol', `The ${cmd} request would be longer than ${HELPER_LIMITS.maxLine} bytes.`)); this.pump(); return; }
    const a = args as { offset?: number; length?: number; emit?: boolean };
    const p: Pending = {
      id, cmd, opts, resolve, reject, timer: null,
      range: cmd === 'read' && a.emit && typeof a.offset === 'number' && typeof a.length === 'number' ? { start: a.offset, end: a.offset + a.length, next: a.offset } : null,
    };
    const timeoutMs = opts.timeoutMs ?? HELPER_TIMEOUTS[cmd] ?? 10_000;
    p.timer = this.timers.setTimeout(() => {
      this.settle(p, new RomHelperError('rom_helper_timeout', `No reply to "${cmd}" within ${timeoutMs} ms.`));
      if (!BYPASS.has(cmd)) this.sendCancel(id);
    }, timeoutMs);
    this.pending.set(id, p);
    if (!BYPASS.has(cmd)) { this.running = p; this.armWatchdog(); }
    opts.signal?.addEventListener('abort', () => { if (this.pending.has(id) && !BYPASS.has(cmd)) this.sendCancel(id); });
    this.sent.push({ id, cmd });
    try { this.channel.send(line); } catch (err) { this.fail(new RomHelperError('rom_helper_crashed', `Could not write to the ROM helper: ${err instanceof Error ? err.message : String(err)}`), true); }
  }

  private sendCancel(target: number): void {
    if (this.failure) return;
    this.request('cancel', { target }).catch(() => undefined);
  }

  private settle(p: Pending, outcome: RomHelperError | { value: unknown }): void {
    if (!this.pending.delete(p.id)) return;
    this.timers.clearTimeout(p.timer);
    if (this.running === p) { this.running = null; this.disarmWatchdog(); }
    if (outcome instanceof RomHelperError) p.reject(outcome);
    else p.resolve(outcome.value);
    this.pump();
  }

  private armWatchdog(): void {
    if (!this.opts.watchdogMs) return;
    this.disarmWatchdog();
    this.watchdog = this.timers.setTimeout(() => {
      this.fail(new RomHelperError('rom_helper_timeout', `The ROM helper sent nothing for ${this.opts.watchdogMs} ms while "${this.running?.cmd ?? '?'}" was running.`, 'The helper was stopped. Power-cycle the FM-1 before trying again.'), true);
    }, this.opts.watchdogMs);
  }
  private disarmWatchdog(): void {
    if (this.watchdog !== null) { this.timers.clearTimeout(this.watchdog); this.watchdog = null; }
  }

  /** Fail everything once; optionally close the channel. */
  private fail(err: RomHelperError, closeChannel: boolean): void {
    if (this.failure) return;
    this.failure = err;
    this.disarmWatchdog();
    for (const p of [...this.pending.values()]) { this.timers.clearTimeout(p.timer); p.reject(err); }
    this.pending.clear();
    this.running = null;
    for (const q of this.queue.splice(0)) q.cancel(err);
    for (const w of this.helloWaiters.splice(0)) w.reject(err);
    for (const off of this.offs.splice(0)) off();
    if (closeChannel) { try { this.channel.close(); } catch { /* already gone */ } }
    if (err.code !== 'rom_cancelled') this.opts.onFailure?.(err);
  }

  private protocol(message: string): void {
    this.fail(new RomHelperError('rom_protocol', `ROM helper protocol violation: ${message}`, 'The session was closed. Power-cycle the FM-1 if it was in download mode.'), true);
  }

  private onLine(line: string): void {
    if (this.failure) return;
    if (this.running) this.armWatchdog();
    let parsed;
    try { parsed = parseHelperLine(line); } catch (err) { this.protocol(err instanceof HelperProtocolError ? err.message : String(err)); return; }
    switch (parsed.kind) {
      case 'hello': {
        if (this.helloValue) { this.protocol('a second hello'); return; }
        this.helloValue = parsed.hello;
        for (const w of this.helloWaiters.splice(0)) w.resolve(parsed.hello);
        return;
      }
      case 'unsolicited': {
        const e = parsed.event;
        if (e.ev === 'log') this.opts.onLog?.(e.level, e.msg.slice(0, 2000));
        if (e.ev === 'device_lost') this.opts.onDeviceLost?.(e.reason);
        for (const l of this.listeners) l(e);
        if (e.ev === 'fatal') {
          const mapped = fromHelperError({ code: e.code, message: e.message });
          this.fail(new RomHelperError('rom_helper_crashed', `The ROM helper reported a fatal error: ${mapped.message}`, mapped.hint, false, mapped.helperCode), true);
        }
        return;
      }
      default: break;
    }
    if (!this.helloValue) { this.protocol('output before the hello line'); return; }
    if (parsed.kind === 'progress') {
      const p = this.pending.get(parsed.event.id);
      if (!p || BYPASS.has(p.cmd)) { this.protocol(`progress for an unknown or finished id ${parsed.event.id}`); return; }
      if (parsed.event.done > parsed.event.total) { this.protocol('progress beyond its total'); return; }
      p.opts.onProgress?.(parsed.event);
      return;
    }
    if (parsed.kind === 'data') {
      const ev = parsed.event;
      const p = this.pending.get(ev.id);
      if (!p || !p.range) { this.protocol(`data for id ${ev.id}, which is not a read with data events`); return; }
      if (ev.offset !== p.range.next) { this.protocol(`data at 0x${ev.offset.toString(16)}, expected 0x${p.range.next.toString(16)} (not contiguous)`); return; }
      if (ev.offset + ev.len > p.range.end) { this.protocol('data beyond the requested range'); return; }
      let bytes: Uint8Array;
      try { bytes = fromBase64(ev.b64); } catch { this.protocol('data event with invalid base64'); return; }
      if (bytes.length !== ev.len) { this.protocol(`data event of ${bytes.length} bytes announced as ${ev.len}`); return; }
      p.range.next += ev.len;
      p.opts.onData?.(ev.offset, bytes);
      return;
    }
    const reply = parsed.reply;
    const p = this.pending.get(reply.id);
    if (!p) { this.protocol(`reply for an unknown or finished id ${reply.id}`); return; }
    if (!reply.ok) { this.settle(p, fromHelperError(reply.error)); return; }
    // Commands outside the typed table (only the simulator's sim.* in tests) are passed through unvalidated.
    const schema = RESULT_SCHEMAS[p.cmd] as (typeof RESULT_SCHEMAS)[HelperCommand] | undefined;
    const r = schema ? schema.safeParse(reply.result) : { success: true as const, data: reply.result };
    if (!r.success) { this.protocol(`invalid "${p.cmd}" result: ${r.error.issues.slice(0, 3).map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`); return; }
    if (p.range && p.range.next !== p.range.end) { this.protocol(`"read" finished after ${p.range.next - p.range.start} of ${p.range.end - p.range.start} bytes of data`); return; }
    this.settle(p, { value: r.data });
  }
}

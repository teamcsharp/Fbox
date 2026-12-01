/**
 * `HelperRomTransport`: the bridge's `RomTransport` over the native helper (docs/device-io-design.md §4.7). Pure.
 *
 * Read-only by construction: the class has no `writeFlash` (`declare readonly writeFlash?: never` emits no
 * property, so `'writeFlash' in transport === false`). `identify()` is the whole open — wait for the single
 * download-mode disk, consume the consent ticket, upload and start the RAM loader, check chip key and flash id —
 * because any gap before the reads would let the chip idle out of download mode. Without an armed ticket nothing is
 * spawned and nothing is sent. Every error ends the session; nothing is retried.
 */
import type { RomIdentity, RomTransport } from '../extract';
import { sha256Hex } from '../sha256';
import type { HelperConnection, TimersLike } from './client';
import type { ConsentLedger, RomConsent } from './consent';
import { RomHelperError } from './errors';
import { HELPER_LIMITS, toBase64 } from './protocol';

/** Lifecycle of one transport session. */
export type RomTransportState = 'idle' | 'waiting-for-device' | 'opening' | 'open' | 'reading' | 'closing' | 'closed' | 'failed';
/** Events for the UI and evidence. */
export type RomTransportEvent =
  | { type: 'state'; state: RomTransportState }
  | { type: 'candidate'; path: string; instance: string }
  | { type: 'opened'; chipKey: string; jedec: string; loaderSha256: string }
  | { type: 'pass'; pass: number; sha256: string; matchesPrevious: boolean | null; mismatchBlocks: number[]; elapsedMs: number }
  | { type: 'closed'; reason: string };

/** Construction options (§4.7). */
export interface HelperRomTransportOptions {
  /** Returns the connection prepared by device.rom.prepare. */
  connect(consent: RomConsent): Promise<HelperConnection>;
  consent: ConsentLedger;
  loader(): { bytes: Uint8Array; sha256: string };
  timers?: TimersLike;
  now?: () => number;
  /** Default 15,000; `list` is polled every 250 ms. */
  waitForDeviceMs?: number;
  /** Default 5,000. */
  sessionIdleMs?: number;
  /** Default 900,000 (the bridge tool's timeout is 20 min). */
  maxSessionMs?: number;
  /** Default 2. */
  closeAfterFullReads?: number;
  /** Default 512. */
  chunk?: number;
  /** Default 'fc0a'. */
  keepalive?: 'fc0a' | 'tur';
  onEvent?: (e: RomTransportEvent) => void;
}

const DEFAULT_TIMERS: TimersLike = { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>) };
const asRomError = (e: unknown): RomHelperError => (e instanceof RomHelperError ? e : new RomHelperError('rom_protocol', e instanceof Error ? e.message : String(e)));

/** Mask-ROM read transport over the helper. One session per `identify()`. */
export class HelperRomTransport implements RomTransport {
  declare readonly writeFlash?: never;
  private st: RomTransportState = 'idle';
  private conn: HelperConnection | null = null;
  private session: string | null = null;
  private fullReads = 0;
  private passes = 0;
  private idleTimer: unknown = null;
  private maxTimer: unknown = null;
  private closing: Promise<void> | null = null;
  private failed = false;
  private readonly timers: TimersLike;
  private readonly now: () => number;

  constructor(private readonly o: HelperRomTransportOptions) {
    this.timers = o.timers ?? DEFAULT_TIMERS;
    this.now = o.now ?? (() => Date.now());
  }

  /** Current state. */
  state(): RomTransportState { return this.st; }

  /** Full open: wait for the disk, consume consent, upload + start the loader, verify chip and flash. */
  async identify(): Promise<RomIdentity> {
    if (!['idle', 'closed', 'failed'].includes(this.st)) throw new RomHelperError('rom_busy', `A ROM session is already ${this.st}.`);
    const consent = this.o.consent.peek();
    if (!consent) throw new RomHelperError('rom_consent_required', 'No consent is armed for running the RAM loader.', 'run device.rom.prepare first');
    const loader = this.o.loader();
    if (loader.sha256 !== consent.loaderSha256 || sha256Hex(loader.bytes) !== consent.loaderSha256) {
      throw new RomHelperError('rom_loader_rejected', 'The RAM loader file changed since consent was given.', 'Install the pinned loader again and prepare again.');
    }
    this.failed = false; this.fullReads = 0; this.passes = 0; this.closing = null;
    this.clearIdle();
    this.set('waiting-for-device');
    try {
      this.conn = await this.o.connect(consent);
      const client = this.conn.client;
      client.onEvent((e) => { if (e.ev === 'device_lost') { this.failed = true; void this.close(`device lost: ${e.reason}`); } });
      this.maxTimer = this.timers.setTimeout(() => { void this.close('the whole-session limit was reached'); }, this.o.maxSessionMs ?? 900_000);
      const deadline = this.now() + (this.o.waitForDeviceMs ?? 15_000);
      let cand: { path: string; instance: string } | null = null;
      for (;;) {
        const r = await client.request('list', {});
        if (r.devices.length > 1) throw new RomHelperError('rom_ambiguous_device', `${r.devices.length} download-mode disks are attached.`, 'Attach only your FM-1.');
        if (r.devices.length === 1) { cand = r.devices[0]!; break; }
        if (this.now() >= deadline) throw new RomHelperError('rom_no_device', `No download-mode disk appeared within ${this.o.waitForDeviceMs ?? 15_000} ms.`, 'Put the unit into download mode, then prepare again.');
        await new Promise<void>((res) => { this.timers.setTimeout(res, 250); });
      }
      this.emit({ type: 'candidate', path: cand.path, instance: cand.instance });
      this.o.consent.consume(cand.instance);
      this.set('opening');
      const open = await client.request('open', { loader_b64: toBase64(loader.bytes), expect_instance: cand.instance, keepalive: this.o.keepalive ?? 'fc0a' });
      this.session = open.session;
      this.set('open');
      this.emit({ type: 'opened', chipKey: open.chip_key, jedec: open.flash.jedec, loaderSha256: open.loader.sha256 });
      this.armIdle();
      return { vendor: open.vendor, product: open.product, flashId: Number(open.flash.jedec) };
    } catch (err) {
      this.failed = true;
      await this.close(`identify failed: ${asRomError(err).code}`);
      throw asRomError(err);
    }
  }

  /** One `read` with data events; the received bytes are hashed and must equal the helper's hash. */
  async readFlash(offset: number, length: number, onProgress?: (done: number, total: number) => void): Promise<Uint8Array> {
    if (!this.session || !this.conn || this.st !== 'open') {
      throw new RomHelperError('rom_consent_required', 'No ROM session is open; a session is never reopened implicitly.', 'run device.rom.prepare first');
    }
    this.clearIdle();
    this.set('reading');
    const buf = new Uint8Array(length);
    let received = 0;
    try {
      const r = await this.conn.client.request('read', { session: this.session, offset, length, chunk: this.o.chunk ?? HELPER_LIMITS.maxChunk, emit: true }, {
        onData: (off, bytes) => { buf.set(bytes, off - offset); received += bytes.length; },
        onProgress: (p) => { if (p.phase === 'read') onProgress?.(p.done, p.total); },
      });
      if (received !== length || r.length !== length || r.offset !== offset) throw new RomHelperError('rom_io', `The helper delivered ${received} of ${length} bytes.`);
      const hash = sha256Hex(buf);
      if (hash !== r.sha256) throw new RomHelperError('rom_io', 'The SHA-256 of the received bytes differs from the helper\'s.', undefined, false, undefined, { received: hash, helper: r.sha256 });
      this.passes++;
      this.emit({ type: 'pass', pass: this.passes, sha256: hash, matchesPrevious: r.matches_previous_pass, mismatchBlocks: r.mismatch_blocks, elapsedMs: r.elapsed_ms });
      this.set('open');
      if (offset === 0 && length === HELPER_LIMITS.flashBytes) this.fullReads++;
      if (this.fullReads >= (this.o.closeAfterFullReads ?? 2)) await this.close(`${this.fullReads} full-range reads completed`);
      else this.armIdle();
      return buf;
    } catch (err) {
      this.failed = true;
      await this.close(`read failed: ${asRomError(err).code}`);
      throw asRomError(err);
    }
  }

  /** End the session: cancel, close, quit, kill (via the connection). Idempotent; never throws. */
  close(reason = 'closed'): Promise<void> {
    if (this.closing) return this.closing;
    if (this.st === 'idle' || this.st === 'closed' || this.st === 'failed') return Promise.resolve();
    this.closing = (async () => {
      this.clearIdle();
      if (this.maxTimer !== null) { this.timers.clearTimeout(this.maxTimer); this.maxTimer = null; }
      this.set('closing');
      const conn = this.conn;
      const session = this.session;
      this.conn = null;
      this.session = null;
      try {
        if (conn && !conn.client.closed) {
          const running = conn.client.runningId;
          if (running !== null) await conn.client.request('cancel', { target: running }, { timeoutMs: 2000 }).catch(() => undefined);
          if (session) await conn.client.request('close', { session }, { timeoutMs: 2000 }).catch(() => undefined);
        }
      } finally {
        await conn?.dispose().catch(() => undefined);
      }
      this.set(this.failed ? 'failed' : 'closed');
      this.emit({ type: 'closed', reason });
    })();
    return this.closing;
  }

  private set(s: RomTransportState): void {
    this.st = s;
    this.emit({ type: 'state', state: s });
  }
  private emit(e: RomTransportEvent): void {
    try { this.o.onEvent?.(e); } catch { /* a listener never breaks the session */ }
  }
  private armIdle(): void {
    this.clearIdle();
    this.idleTimer = this.timers.setTimeout(() => { void this.close('idle: no transport call'); }, this.o.sessionIdleMs ?? 5000);
  }
  private clearIdle(): void {
    if (this.idleTimer !== null) { this.timers.clearTimeout(this.idleTimer); this.idleTimer = null; }
  }
}

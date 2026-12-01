/**
 * Outgoing MIDI allowlist of the capture path. The capture path may only make the device PLAY: exactly one
 * complete channel-voice message per call (status 0x80-0xEF with its exact data length, every data byte
 * < 0x80), and — only when enabled — the single-byte realtime messages F8 / FA / FB / FC.
 *
 * Everything else is refused and counted: SysEx (F0 … / F7), system-common (F1-F6), other realtime bytes,
 * running status, several messages in one array, anything longer than 3 bytes. Consequently the update
 * trigger `F0 22 24 35 7F F7`, the soft key `F0 22 24 35 7D F7` and every `00 59` protocol frame (including
 * stock command 0x21, sector erase) cannot be represented on this path. This guard — not the second Web MIDI
 * request without SysEx — is the control that counts.
 */
import { midiDataLength } from '../midi.ts';

/** Options of the allowlist. */
export interface MidiFilterOptions {
  /** Allow F8 (clock), FA (start), FB (continue), FC (stop). Default false. */
  realtime?: boolean;
}
/** Verdict for one outgoing message. */
export type MidiVerdict = { ok: true } | { ok: false; reason: 'empty' | 'sysex' | 'system-common' | 'realtime' | 'too-long' | 'bad-status' | 'bad-data' };

const REALTIME_ALLOWED = new Set([0xf8, 0xfa, 0xfb, 0xfc]);

/** Classify one outgoing message against the allowlist. */
export function checkOutgoingMidi(bytes: ArrayLike<number>, opts: MidiFilterOptions = {}): MidiVerdict {
  const n = bytes?.length ?? 0;
  if (n === 0) return { ok: false, reason: 'empty' };
  const status = bytes[0]!;
  if (!Number.isInteger(status) || status < 0 || status > 0xff) return { ok: false, reason: 'bad-status' };
  if (status === 0xf0 || status === 0xf7) return { ok: false, reason: 'sysex' };
  if (status >= 0xf1 && status <= 0xf6) return { ok: false, reason: 'system-common' };
  if (status >= 0xf8) {
    if (!opts.realtime || !REALTIME_ALLOWED.has(status)) return { ok: false, reason: 'realtime' };
    return n === 1 ? { ok: true } : { ok: false, reason: 'too-long' };
  }
  if (status < 0x80) return { ok: false, reason: 'bad-status' }; // running status: refused
  if (n > 3) return { ok: false, reason: 'too-long' };
  const need = 1 + midiDataLength(status);
  if (n !== need) return { ok: false, reason: n > need ? 'too-long' : 'bad-data' };
  for (let i = 1; i < n; i++) {
    const b = bytes[i]!;
    if (!Number.isInteger(b) || b < 0 || b > 0x7f) return { ok: false, reason: 'bad-data' };
  }
  return { ok: true };
}

/** Stateful guard: decides, counts, and remembers the first refusals (for reports). */
export class OutgoingMidiGuard {
  private readonly opts: MidiFilterOptions;
  private sentCount = 0;
  private refusedCount = 0;
  private readonly first: { reason: string; firstBytes: number[] }[] = [];
  constructor(opts: MidiFilterOptions = {}) { this.opts = { ...opts }; }
  /** True when `bytes` may be sent; a refusal is counted and recorded (first 8 only). */
  allow(bytes: ArrayLike<number>): boolean {
    const v = checkOutgoingMidi(bytes, this.opts);
    if (v.ok) { this.sentCount++; return true; }
    this.refusedCount++;
    if (this.first.length < 8) this.first.push({ reason: v.reason, firstBytes: Array.from({ length: Math.min(8, bytes?.length ?? 0) }, (_, i) => Number(bytes[i]) & 0xff) });
    return false;
  }
  /** Messages allowed so far. */
  get sent(): number { return this.sentCount; }
  /** Messages refused so far. */
  get refused(): number { return this.refusedCount; }
  /** The first eight refusals with their reason and first bytes. */
  get refusals(): ReadonlyArray<{ reason: string; firstBytes: number[] }> { return this.first; }
}

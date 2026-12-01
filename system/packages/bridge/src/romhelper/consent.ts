/**
 * Single-use consent ticket for running JieLi's RAM loader on a chip in download mode (docs/device-io-design.md
 * §1.4, §4.6). Pure. Without an armed ticket the transport spawns nothing and sends nothing.
 */
import { RomHelperError } from './errors';
import { REFERENCE_LOADER } from './protocol';

/** One armed consent. */
export interface RomConsent {
  id: string;
  issuedAt: number;
  expiresAt: number;
  /** Candidate instance when one was already present at prepare time; otherwise null (bound on first use). */
  boundInstance: string | null;
  loaderSha256: string;
  elevated: boolean;
  source: 'user' | 'agent' | 'extension' | 'system';
  acknowledged: { ramLoader: true; chipFamilyIdentity: true; powerCycle: true };
}

/** Ticket lifetime bounds in ms (§4.6). */
export const CONSENT_TTL = { min: 30_000, max: 300_000, default: 120_000 } as const;

/** The fixed consent texts (§4.6). Shown verbatim in the dialog, each with its own unchecked box. */
export const ROM_CONSENT_TEXT = {
  summary: 'Arm a one-time, read-only extraction of the whole 1 MiB flash in mask-ROM download mode. FM1box never writes in this mode.',
  ramLoader: `FM1box will upload a JieLi program (wl82loader.bin, SHA-256 ${REFERENCE_LOADER.sha256.slice(0, 8)}...) into the device's RAM and run it. Flash is not written. This has not been validated on hardware by FM1box.`,
  chipFamilyIdentity: "The check 'USB 4C4A:8057, WL82 UBOOT1.00' identifies the JieLi chip family, not the FM-1. The loader runs before the FM-1 chip key can be checked. I confirm the only such device attached is my FM-1.",
  powerCycle: 'Afterwards the unit stays in download mode until I power-cycle it.',
} as const;

/** Holds at most one ticket. Issuing replaces the previous one; consuming makes it unusable. */
export class ConsentLedger {
  private ticket: RomConsent | null = null;
  private seq = 0;
  private readonly listeners = new Set<(c: RomConsent | null) => void>();

  constructor(private readonly now: () => number) {}

  /** Arm a new ticket (replaces any earlier one). `ttlMs` is clamped to 30-300 s. */
  issue(input: Omit<RomConsent, 'id' | 'issuedAt' | 'expiresAt'> & { ttlMs: number }): RomConsent {
    const { ttlMs, ...rest } = input;
    if (!rest.acknowledged || rest.acknowledged.ramLoader !== true || rest.acknowledged.chipFamilyIdentity !== true || rest.acknowledged.powerCycle !== true) {
      throw new RomHelperError('rom_consent_required', 'All three statements must be acknowledged.');
    }
    const ttl = Math.min(CONSENT_TTL.max, Math.max(CONSENT_TTL.min, Math.round(ttlMs)));
    const t = this.now();
    this.ticket = { ...rest, id: `rc${++this.seq}_${t.toString(36)}`, issuedAt: t, expiresAt: t + ttl };
    this.emit();
    return { ...this.ticket };
  }

  /** The armed ticket, or null when none is armed or it expired. */
  peek(): RomConsent | null {
    if (this.ticket && this.now() >= this.ticket.expiresAt) { this.ticket = null; this.emit(); }
    return this.ticket ? { ...this.ticket } : null;
  }

  /** Use the ticket for `candidateInstance`. Single use: afterwards nothing is armed. */
  consume(candidateInstance: string): RomConsent {
    const t = this.ticket;
    if (!t) throw new RomHelperError('rom_consent_required', 'No consent is armed.', 'Run device.rom.prepare first.');
    if (this.now() >= t.expiresAt) { this.ticket = null; this.emit(); throw new RomHelperError('rom_consent_expired', 'The consent expired before the unit appeared in download mode.', 'Run device.rom.prepare again.'); }
    if (t.boundInstance !== null && t.boundInstance !== candidateInstance) {
      this.ticket = null; this.emit();
      throw new RomHelperError('rom_candidate_changed', 'The download-mode disk is not the one present when consent was given.', 'Attach only your FM-1 and prepare again.', false, undefined, { bound: t.boundInstance, found: candidateInstance });
    }
    this.ticket = null;
    this.emit();
    return { ...t, boundInstance: candidateInstance };
  }

  /** Drop the ticket. */
  revoke(_reason: string): void {
    if (!this.ticket) return;
    this.ticket = null;
    this.emit();
  }

  /** Subscribe to changes (issue, consume, revoke, expiry noticed). */
  onChange(listener: (c: RomConsent | null) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    const v = this.ticket ? { ...this.ticket } : null;
    for (const l of this.listeners) l(v);
  }
}

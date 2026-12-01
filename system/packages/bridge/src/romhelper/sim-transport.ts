/**
 * `SimRomTransport`: an in-memory `RomTransport` over a flash image, with fault injection (tests only; not exported
 * from the package index). Read-only like the real one: it has no `writeFlash`.
 */
import type { RomIdentity, RomTransport } from '../extract';
import { RomHelperError, type RomHelperErrorCode } from './errors';

/** Faults for the next reads (pass numbers count from 1). */
export interface SimRomFaults {
  /** XOR 0x01 into the byte at `offset` on read pass `pass`. */
  flipByteOnPass?: { pass: number; offset: number };
  /** Return 512 bytes fewer on this pass. */
  shortReadOnPass?: number;
  /** Fail this pass with this code. */
  failOnPass?: { pass: number; code: RomHelperErrorCode };
  /** Answer identify with this instead of WL82 / UBOOT1.00. */
  identity?: RomIdentity;
}

/** In-memory mask-ROM reader. */
export class SimRomTransport implements RomTransport {
  declare readonly writeFlash?: never;
  /** Every call, in order. */
  readonly calls: string[] = [];
  private pass = 0;

  constructor(private readonly image: Uint8Array, private readonly faults: SimRomFaults = {}, private readonly flashId = 0x856014) {}

  async identify(): Promise<RomIdentity> {
    this.calls.push('identify');
    return this.faults.identity ?? { vendor: 'WL82', product: 'UBOOT1.00', flashId: this.flashId };
  }

  async readFlash(offset: number, length: number, onProgress?: (done: number, total: number) => void): Promise<Uint8Array> {
    this.pass++;
    this.calls.push(`read ${offset} ${length}`);
    if (this.faults.failOnPass?.pass === this.pass) throw new RomHelperError(this.faults.failOnPass.code, `simulated ${this.faults.failOnPass.code} on pass ${this.pass}`);
    const n = this.faults.shortReadOnPass === this.pass ? Math.max(0, length - 512) : length;
    const out = new Uint8Array(n).fill(0xff);
    out.set(this.image.subarray(offset, Math.min(this.image.length, offset + n)));
    const f = this.faults.flipByteOnPass;
    if (f && f.pass === this.pass && f.offset >= offset && f.offset < offset + n) out[f.offset - offset]! ^= 0x01;
    for (let done = 0; done < n; done += 0x40000) onProgress?.(Math.min(n, done + 0x40000), n);
    return out;
  }

  async close(): Promise<void> {
    this.calls.push('close');
  }
}

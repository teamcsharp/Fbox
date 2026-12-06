import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { ConvertedSession, isConvertedWasm } from './converted-session';

const fixture = 'tests/results/emu-research/felucca-converted.wasm';

describe('explicit converted firmware host', () => {
  /** A Wasm-looking file must still implement the supported conversion ABI. */
  it('rejects binary packages and unrelated WebAssembly instead of silently changing tiers', () => {
    expect(isConvertedWasm(new Uint8Array([1, 2, 3]))).toBe(false);
    expect(() => new ConvertedSession(new Uint8Array(8))).toThrow(/compatible/);
    const empty = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]);
    expect(isConvertedWasm(empty)).toBe(true);
    expect(() => new ConvertedSession(empty)).toThrow(/Unsupported WebAssembly ABI/);
  });

  /** Optional integration fixture is downloaded for research, not redistributed with the product. */
  it.skipIf(!existsSync(fixture))('runs converted Felucca pixels, audio and every mapped panel control with truthful capabilities', () => {
    const session = new ConvertedSession(new Uint8Array(readFileSync(fixture)));
    expect(session.tier).toBe('source-wasm');
    expect(session.capabilities.snapshots).toBe(false);
    let peak = 0;
    for (let i = 0; i < 1000; i++) session.render(128);
    session.input('key.00', 'press');
    for (let i = 0; i < 1000; i++) { const b = session.render(128); for (let j = 0; j < 128; j++) { expect(Number.isFinite(b.l[j])).toBe(true); peak = Math.max(peak, Math.abs(b.l[j]!)); } }
    session.input('key.00', 'release');
    expect(peak).toBeGreaterThan(0.0001);
    expect(session.lcd().some(value => value !== 0)).toBe(true);
    for (const control of session.controls) {
      if (control.kind === 'encoder') session.input(control.id, 'turn', 1);
      else if (control.kind === 'pot') session.input(control.id, 'set', 512);
      else { session.input(control.id, 'press'); session.input(control.id, 'release'); }
    }
    expect(() => session.snapshot()).toThrow(/temporary/);
    expect(() => session.midi([0xf0, 1, 0xf7])).toThrow(/short MIDI/);
    expect(session.status().notes.join(' ')).toMatch(/not the original/);
    session.dispose(); expect(() => session.render(128)).toThrow(/Invalid/);
  });
});

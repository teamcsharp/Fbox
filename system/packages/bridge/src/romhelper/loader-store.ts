/**
 * Store for the operator-supplied JieLi RAM loader `wl82loader.bin` (docs/device-io-design.md §4.5). Node only.
 *
 * FM1box never downloads, bundles, commits, logs or returns the loader bytes. Exactly one build is accepted
 * (24,064 bytes, SHA-256 d41da612…), identified by its hash, and it is re-hashed on every use.
 */
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { RomHelperError } from './errors';
import { REFERENCE_LOADER } from './protocol';

/** What is recorded about the installed loader (never its bytes). */
export interface LoaderRecord { path: string; sha256: string; bytes: number; installedAt: string; source: string }

const FILE = `wl82loader-${REFERENCE_LOADER.sha256.slice(0, 16)}.bin`;
const MAX_INPUT = 65536;
const sha = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex');

/** The loader store in `host.cacheDir('rom-loader')`. */
export class LoaderStore {
  constructor(private readonly dir: string, private readonly now: () => Date = () => new Date()) {}

  /** Whether the pinned loader is installed, and what is expected. */
  status(): { installed: boolean; record: LoaderRecord | null; expected: typeof REFERENCE_LOADER } {
    let record: LoaderRecord | null = null;
    try { record = JSON.parse(readFileSync(join(this.dir, 'loader.json'), 'utf8')) as LoaderRecord; } catch { record = null; }
    const installed = !!record && existsSync(join(this.dir, FILE));
    return { installed, record: installed ? record : null, expected: REFERENCE_LOADER };
  }

  /** Copy the operator's file into the store after checking size and hash. Throws `rom_loader_rejected`. */
  install(sourcePath: string): LoaderRecord {
    const src = resolve(sourcePath);
    let size: number;
    try { size = statSync(src).size; } catch (err) { throw new RomHelperError('rom_loader_missing', `The loader file could not be read: ${(err as Error).message}`); }
    if (size > MAX_INPUT) throw new RomHelperError('rom_loader_rejected', `The file is ${size} bytes; the loader is ${REFERENCE_LOADER.bytes}.`);
    const bytes = new Uint8Array(readFileSync(src));
    if (bytes.length !== REFERENCE_LOADER.bytes) throw new RomHelperError('rom_loader_rejected', `The file is ${bytes.length} bytes; the pinned loader is ${REFERENCE_LOADER.bytes} bytes.`, 'Only the wl82loader.bin build both reference tools pin is accepted (the 30,720-byte build is not).');
    const h = sha(bytes);
    if (h !== REFERENCE_LOADER.sha256) throw new RomHelperError('rom_loader_rejected', `The file's SHA-256 is ${h}; the pinned loader is ${REFERENCE_LOADER.sha256}.`);
    const target = join(this.dir, FILE);
    const tmp = `${target}.tmp`;
    copyFileSync(src, tmp);
    if (sha(new Uint8Array(readFileSync(tmp))) !== h) throw new RomHelperError('rom_loader_rejected', 'The copy does not hash like the source.');
    renameSync(tmp, target);
    const record: LoaderRecord = { path: target, sha256: h, bytes: bytes.length, installedAt: this.now().toISOString(), source: src };
    writeFileSync(join(this.dir, 'loader.json'), JSON.stringify(record, null, 2));
    return record;
  }

  /** The loader bytes, re-hashed now. Throws `rom_loader_missing` / `rom_loader_rejected`. */
  read(): { bytes: Uint8Array; sha256: string } {
    const p = join(this.dir, FILE);
    if (!existsSync(p)) throw new RomHelperError('rom_loader_missing', 'The RAM loader is not installed.', 'Install your own wl82loader.bin with device.rom.loader.install.');
    const bytes = new Uint8Array(readFileSync(p));
    const h = sha(bytes);
    if (bytes.length !== REFERENCE_LOADER.bytes || h !== REFERENCE_LOADER.sha256) throw new RomHelperError('rom_loader_rejected', 'The installed loader no longer has the pinned hash.', 'Install it again.');
    return { bytes, sha256: h };
  }
}

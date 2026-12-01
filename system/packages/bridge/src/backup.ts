/**
 * Backups (pure part): record format and verification.
 *
 * What a backup is, honestly: the update protocol cannot read the flash (extract.ts), so over MIDI there is no
 * device read-back. A "known-good backup" is therefore one of
 *   reference-package  a verified `.fwsc` of the firmware that is on the device (official release or the package
 *                      FM1box flashed last) — it can be re-installed through the update loader;
 *   full-flash-dump    a 1 MiB image read in mask-ROM mode (ROM transport or external tool) — the only true
 *                      copy of the unit, restorable only in mask-ROM mode.
 * Neither a reference package nor any MIDI path preserves user patches, projects, samples or settings.
 */
import { analyzeImage } from './extract';
import type { FirmwareFamily } from './identity';
import { classifyIdentityText } from './identity';
import type { BackupFacts } from './gates';
import { analyzePackage } from './package';
import { sha256Hex } from './sha256';

export const BACKUP_SCHEMA = 1;
export const FULL_DUMP_BYTES = 1048576;

export interface BackupRecord {
  schema: 1;
  id: string;
  kind: 'reference-package' | 'full-flash-dump';
  /** Key of the device identity the backup belongs to (identity.deviceKey). Not a per-unit serial. */
  deviceKey: string;
  device: { identityText: string | null; product: string | null; family: FirmwareFamily; portName: string | null };
  /** File name of the payload beside the record. */
  file: string;
  sha256: string;
  size: number;
  /** Identity of the firmware in the backup (package markers), when known. */
  identity: string | null;
  createdAt: string;
  source: 'operator-file' | 'flashed-package' | 'rom-extract' | 'simulation';
  simulated: boolean;
  /** Operator's own label; units of the same model cannot be told apart over MIDI. */
  label: string;
  preserves: string[];
  doesNotPreserve: string[];
}

export const PRESERVES: Record<BackupRecord['kind'], { preserves: string[]; doesNotPreserve: string[] }> = {
  'reference-package': {
    preserves: ['the firmware (flash image from offset 0 to the end of the app area) exactly as released', 'the update loader that installs it'],
    doesNotPreserve: [
      'user patches, projects, samples and settings (storage partition / VM / USR areas) — they cannot be read over MIDI',
      'per-unit data (Bluetooth address and pairing, key_mac)',
      'anything the unit itself changed after installation',
    ],
  },
  'full-flash-dump': {
    preserves: ['the whole 1 MiB flash of this unit at the time of the read: bootloader, firmware, settings, user data, per-unit data'],
    doesNotPreserve: ['nothing is omitted, but it can be restored only in mask-ROM mode, and only to the SAME unit (areas above the firmware hold per-unit data)'],
  },
};

export type BackupPayloadCheck =
  | { ok: true; kind: BackupRecord['kind']; sha256: string; identity: string | null; product: string | null; family: FirmwareFamily; detail: string }
  | { ok: false; code: string; message: string; sha256: string };

/** Decide what a file is and whether it is usable as a backup. Strict: a package must pass every CRC. */
export function inspectBackupPayload(bytes: Uint8Array): BackupPayloadCheck {
  const sha256 = sha256Hex(bytes);
  if (bytes.length === FULL_DUMP_BYTES) {
    const a = analyzeImage(bytes);
    if (!a.layoutRecognized) return { ok: false, code: 'not_a_flash_image', message: 'The file is 1 MiB but does not start with a valid flash header; it is not a readable FM-1 flash image.', sha256 };
    return { ok: true, kind: 'full-flash-dump', sha256, identity: null, product: null, family: 'unknown', detail: `1 MiB flash image; boot head ${a.bootHeadValid ? 'valid' : 'INVALID'}, firmware ${a.appValid ? 'valid' : 'INVALID'}, chip key ${a.chipKey ?? 'unknown'}` };
  }
  const p = analyzePackage(bytes);
  if (!p.ok) return { ok: false, code: p.code, message: p.message, sha256 };
  if (!p.allCrcOk) return { ok: false, code: 'bad_crc', message: 'A checksum inside the package does not match.', sha256 };
  const info = classifyIdentityText(p.identity);
  return { ok: true, kind: 'reference-package', sha256, identity: p.identity, product: info.product, family: info.family, detail: `${p.identity}, ${p.size} bytes, all CRCs valid` };
}

/** Re-verify a stored backup: the bytes must still hash to the recorded value and still parse. */
export function verifyBackup(record: BackupRecord, bytes: Uint8Array | null): BackupFacts {
  const base: BackupFacts = {
    id: record.id, kind: record.kind, exists: true, readable: bytes !== null, parseOk: false, hashOk: false, createdAt: record.createdAt,
    identity: record.identity, product: record.device.product, family: record.device.family, sha256: record.sha256, simulated: record.simulated,
  };
  if (!bytes) return { ...base, problem: 'the backup file is missing or unreadable' };
  const check = inspectBackupPayload(bytes);
  const hashOk = check.sha256 === record.sha256 && bytes.length === record.size;
  if (!hashOk) return { ...base, hashOk: false, parseOk: check.ok, problem: `SHA-256 of the file (${check.sha256.slice(0, 16)}…) does not match the recorded one (${record.sha256.slice(0, 16)}…)` };
  if (!check.ok) return { ...base, hashOk, parseOk: false, problem: `it no longer parses (${check.code}): ${check.message}` };
  if (check.kind !== record.kind) return { ...base, hashOk, parseOk: false, problem: 'the file is not the kind of backup the record says' };
  return { ...base, hashOk: true, parseOk: true, product: check.product ?? record.device.product, family: check.kind === 'reference-package' ? check.family : record.device.family };
}

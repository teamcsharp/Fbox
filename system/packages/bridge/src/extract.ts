/**
 * Firmware extraction (device read-back) — operator directive OP-8 (pure; transports are injected).
 *
 * READBACK_PATHS is the complete list of ways a flash image can be read from an FM-1 according to the vendored
 * references, with what FM1box does about each. Summary:
 *
 *   - The SysEx update protocol that stock firmware, FM1 Open and the Felucca family speak has NO flash read:
 *     the device pulls the package from the host; the host never reads the device.
 *   - m-bootloader's MIDI mode / RAM stage adds read commands (0x12 probe, 0x23 read, 0x24 CRC) in the same frame,
 *     but their payload layouts are specified only in m-bootloader's SPEC §11.6, which is not vendored, and
 *     0x23 is one bit away from stock firmware's unchecked sector erase 0x21. Not implemented.
 *   - The chip's mask-ROM download mode reads (and writes) the whole flash through a RAM loader started with
 *     vendor SCSI commands over USB mass storage. This is what the MIT unbricker does. It needs native code, so
 *     it is reached through an injected `RomTransport`.
 */
import { decodeFlashImage } from '@fm1box/hub';
import { KNOWN_FLASH_PARTS, formatJedec } from './identity';
import { sha256Hex } from './sha256';
import { STOCK_V15_SHA256, type PackageFacts } from './package';

export interface ReadbackPath {
  id: 'sysex-update' | 'fm1-open-library' | 'mbootloader-midi' | 'mask-rom-scsi' | 'external-dump-import';
  deviceState: string;
  transport: string;
  reads: string;
  status: 'impossible' | 'user-data-only' | 'documented-not-implemented' | 'via-injected-transport' | 'implemented';
  fm1box: string;
  evidence: string[];
}

export const READBACK_PATHS: readonly ReadbackPath[] = [
  {
    id: 'sysex-update',
    deviceState: 'stock firmware, FM1 Open, Felucca-family firmware, and their update loaders',
    transport: 'USB-MIDI SysEx (00 59 frame)',
    reads: 'nothing: identity (0x11) and, on FM1 Open, a build hash (0x31) only',
    status: 'impossible',
    fm1box: 'No read-back is attempted. Stock firmware\'s dispatcher has read-shaped commands (21, 35) with no known target object; the reference warns that guessed requests must not be sent to a recoverable device.',
    evidence: [
      'm-vave__fm1_open/sdk/WebUpdate.js:339-375 (the host only answers block requests) and :437-438 ("do not claim a hash read-back it cannot do")',
      'AL-255__FM-1-RE/docs/io/11-ota-protocol.md:106-141 (stock command map 17-48; "Guessed requests … must not be sent")',
      'hugelton__felucca-bsp/chip/ota.c:1-30 and loader/ldr_core.c:1-52 (open device side: no read command)',
    ],
  },
  {
    id: 'fm1-open-library',
    deviceState: 'FM1 Open running',
    transport: 'USB-MIDI SysEx (F0 7D 46 4D 02 … file protocol)',
    reads: 'user data only: the project workspace, DX7 voice banks, the sample library — not the firmware',
    status: 'user-data-only',
    fm1box: 'Not a firmware read-back and not implemented in the bridge. It is the only way to save FM1 Open user data before a flash; the operator should use the FM1 Open workbench for that today.',
    evidence: ['m-vave__fm1_open/sdk/WebUpdate.js:461-474,590-725 (demoFrame, Library.download, samplesRead, readBank)'],
  },
  {
    id: 'mbootloader-midi',
    deviceState: 'a unit with m-bootloader in MIDI mode, or m-bootloader\'s RAM stage started through the firmware\'s update route',
    transport: 'USB-MIDI SysEx (00 59 frame, commands 0x12 / 0x23 / 0x24)',
    reads: 'the whole flash in 512-byte reads, boot area and key area included (reported on hardware by its author)',
    status: 'documented-not-implemented',
    fm1box: 'Not implemented: the payload layouts are in m-bootloader SPEC §11.6, which is not in vendor/. Sending 0x23 without first proving with 0x12 that m-bootloader is answering risks stock firmware\'s 0x21 sector erase. Resolved by vendoring m-bootloader (MIT) and adding its probe + read with tests.',
    evidence: ['fm1-dev__wiki/docs/Update-Protocol-and-Installers.md:232-241', 'fm1-dev__wiki/docs/Recovery.md:363-367', 'fm1-dev__wiki/docs/Boot-Chain-and-Bootloaders.md:82-84'],
  },
  {
    id: 'mask-rom-scsi',
    deviceState: 'mask-ROM download mode (USB 4C4A:8057, disk "WL82 UBOOT1.00"); a running stock or Felucca firmware enters it on the soft key F0 22 24 35 7D F7',
    transport: 'USB mass storage, vendor SCSI commands, JieLi RAM loader (wl82loader.bin)',
    reads: 'the whole 1 MiB flash, any range; the reference tool reads it twice and compares',
    status: 'via-injected-transport',
    fm1box: 'Implemented against the RomTransport interface (extractViaRom): identify, double read, compare, hash, layout analysis. No transport ships in the pure package; without one device.extract answers rom_transport_unavailable.',
    evidence: [
      'Quixotic7__MvaveFM1Unbricker/README.md:78-101 (restore procedure: loader upload, key/flash-id check, double read)',
      'Quixotic7__MvaveFM1Unbricker/fm1_unbrick.py:96-98,110-112,603,1251-1262',
      'fm1-dev__wiki/docs/Recovery.md:358-361,444-458',
    ],
  },
  {
    id: 'external-dump-import',
    deviceState: 'any — the dump was made by an external tool (unbricker `backup`, M-Flasher)',
    transport: 'file',
    reads: 'a 1,048,576-byte flash image file',
    status: 'implemented',
    fm1box: 'device.backup accepts a 1 MiB dump, verifies size, hash and flash header, stores it with the backups; device.examine analyses it.',
    evidence: ['Quixotic7__MvaveFM1Unbricker/README.md:90-94,117'],
  },
];

// ---------------------------------------------------------------------------------------------
// ROM transport (injected; implemented by a native helper outside this package)
// ---------------------------------------------------------------------------------------------

export interface RomIdentity {
  /** SCSI INQUIRY vendor, expected "WL82". */
  vendor: string;
  /** SCSI INQUIRY product, expected "UBOOT1.00". */
  product: string;
  /** JEDEC id of the flash, when the loader reports it. */
  flashId?: number;
}

export interface RomTransport {
  identify(): Promise<RomIdentity>;
  readFlash(offset: number, length: number, onProgress?: (done: number, total: number) => void): Promise<Uint8Array>;
  writeFlash?(offset: number, data: Uint8Array, onProgress?: (done: number, total: number) => void): Promise<void>;
  /** End the session (CR-B3). extractViaRom calls it in `finally`; a transport without sessions may omit it. */
  close?(): Promise<void>;
}

export const ROM_EXPECTED = { vendor: 'WL82', product: 'UBOOT1.00' } as const;

export class ExtractError extends Error {
  constructor(readonly code: 'rom_transport_unavailable' | 'not_rom_device' | 'unknown_flash_part' | 'read_mismatch' | 'short_read', message: string, readonly hint?: string) {
    super(message);
    this.name = 'ExtractError';
  }
}

export interface ImageRegionSummary {
  name: string;
  start: number;
  end: number;
  sha256: string;
  /** Fraction of bytes that are 0xFF (1 = erased). */
  erased: number;
}

export interface ImageAnalysis {
  size: number;
  sha256: string;
  layoutRecognized: boolean;
  bootHeadValid: boolean;
  appValid: boolean;
  chipKey: string | null;
  appAreaEnd: number | null;
  bootHeadSha256: string;
  /** SHA-256 of [bootHeadEnd, appAreaEnd) — the firmware region. */
  firmwareSha256: string | null;
  regions: ImageRegionSummary[];
  warnings: string[];
}

export interface ExtractedImage {
  method: 'mask-rom-scsi';
  image: Uint8Array;
  sha256: string;
  rom: RomIdentity;
  /** Ranges read from the device. */
  regionsRead: Array<{ start: number; end: number }>;
  /** Number of complete reads that were compared (2). */
  readsCompared: number;
  analysis: ImageAnalysis;
}

const erasedFraction = (b: Uint8Array): number => {
  if (!b.length) return 0;
  let n = 0;
  for (let i = 0; i < b.length; i++) if (b[i] === 0xff) n++;
  return n / b.length;
};

/** Structure and hashes of a raw flash image (a dump or a package's flash.bin). Never throws. */
export function analyzeImage(image: Uint8Array, bootHeadEnd = 0x4000): ImageAnalysis {
  const warnings: string[] = [];
  let layoutRecognized = false;
  let bootHeadValid = false;
  let appValid = false;
  let chipKey: string | null = null;
  let appAreaEnd: number | null = null;
  const regions: ImageRegionSummary[] = [];
  const add = (name: string, start: number, end: number): void => {
    if (start < 0 || end > image.length || end <= start) return;
    const part = image.subarray(start, end);
    regions.push({ name, start, end, sha256: sha256Hex(part), erased: Math.round(erasedFraction(part) * 1000) / 1000 });
  };
  try {
    const t = decodeFlashImage(image);
    const l = t.layout;
    warnings.push(...t.warnings.slice(0, 8));
    layoutRecognized = l.recognized;
    bootHeadValid = !!l.header?.crcOk && !!l.uboot && l.uboot.stored !== 'unrecognized' && l.uboot.banks.every((b) => b.crcOk);
    appValid = !!l.appArea?.decoded && l.appArea.crcOk && l.appImage?.crcOk === true;
    chipKey = l.chipKey === null ? null : `0x${l.chipKey.toString(16).toUpperCase().padStart(4, '0')}`;
    appAreaEnd = l.appArea?.decoded ? l.appArea.end : null;
    add('boot head', 0, Math.min(bootHeadEnd, image.length));
    if (appAreaEnd) add('firmware (app area)', bootHeadEnd, appAreaEnd);
    for (const r of l.regions) if (r.kind === 'region' && r.source === 'app-directory') add(r.name, r.start, r.end);
    for (const r of l.regions) if (r.kind === 'region' && r.source === 'boot-directory') add(r.name, r.start, r.end);
  } catch (err) {
    warnings.push(`layout analysis failed: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (!regions.length) add('boot head', 0, Math.min(bootHeadEnd, image.length));
  return {
    size: image.length,
    sha256: sha256Hex(image),
    layoutRecognized, bootHeadValid, appValid, chipKey, appAreaEnd,
    bootHeadSha256: sha256Hex(image.subarray(0, Math.min(bootHeadEnd, image.length))),
    firmwareSha256: appAreaEnd && appAreaEnd <= image.length ? sha256Hex(image.subarray(bootHeadEnd, appAreaEnd)) : null,
    regions,
    warnings,
  };
}

/**
 * Read the whole flash through a mask-ROM transport, the way the reference tool does: check the INQUIRY strings
 * and the flash id, read everything twice, refuse on any difference [fm1_unbrick.py:1251-1262]. Read-only.
 */
export async function extractViaRom(transport: RomTransport | null | undefined, opts: { flashBytes?: number; allowUnknownFlashPart?: boolean; onProgress?: (fraction: number, message: string) => void } = {}): Promise<ExtractedImage> {
  if (!transport) {
    throw new ExtractError('rom_transport_unavailable', 'No mask-ROM transport is available in this build, so FM1box cannot read the flash itself.',
      'Read the flash with the external unbricker (`python fm1_unbrick.py backup <dir>`) and import the resulting 1 MiB file with device.backup, or install the optional native ROM helper.');
  }
  const size = opts.flashBytes ?? 0x100000;
  try {
    return await extractOnce(transport, size, opts);
  } finally {
    await transport.close?.().catch(() => undefined);
  }
}

async function extractOnce(transport: RomTransport, size: number, opts: { allowUnknownFlashPart?: boolean; onProgress?: (fraction: number, message: string) => void }): Promise<ExtractedImage> {
  const rom = await transport.identify();
  if (rom.vendor.trim() !== ROM_EXPECTED.vendor || rom.product.trim() !== ROM_EXPECTED.product) {
    throw new ExtractError('not_rom_device', `The device answers as "${rom.vendor} ${rom.product}", not "${ROM_EXPECTED.vendor} ${ROM_EXPECTED.product}". It is not an FM-1 in mask-ROM download mode.`);
  }
  if (rom.flashId !== undefined && !(rom.flashId in KNOWN_FLASH_PARTS) && !opts.allowUnknownFlashPart) {
    throw new ExtractError('unknown_flash_part', `Flash id ${formatJedec(rom.flashId)} is not one of the parts known on FM-1 units (${Object.keys(KNOWN_FLASH_PARTS).map((k) => formatJedec(Number(k))).join(', ')}).`,
      'Reading is harmless, but the size and layout of an unknown part are not established. Pass allowUnknownFlashPart to read it anyway.');
  }
  const a = await transport.readFlash(0, size, (done, total) => opts.onProgress?.((done / total) * 0.5, 'read 1 of 2'));
  if (a.length !== size) throw new ExtractError('short_read', `The first read returned ${a.length} bytes instead of ${size}.`);
  const b = await transport.readFlash(0, size, (done, total) => opts.onProgress?.(0.5 + (done / total) * 0.5, 'read 2 of 2'));
  if (b.length !== size) throw new ExtractError('short_read', `The second read returned ${b.length} bytes instead of ${size}.`);
  let diffs = 0;
  let first = -1;
  for (let i = 0; i < size; i++) if (a[i] !== b[i]) { diffs++; if (first < 0) first = i; }
  if (diffs) throw new ExtractError('read_mismatch', `The two reads differ in ${diffs} bytes (first at 0x${first.toString(16)}): the USB connection is not reliable. Nothing was saved.`, 'Use a direct port and another cable, then read again.');
  const analysis = analyzeImage(a);
  return { method: 'mask-rom-scsi', image: a, sha256: analysis.sha256, rom, regionsRead: [{ start: 0, end: size }], readsCompared: 2, analysis };
}

// ---------------------------------------------------------------------------------------------
// Examination: which known release is this?
// ---------------------------------------------------------------------------------------------

/** Region hashes published by the reference recovery tool [fm1_unbrick.py:116-131]. */
export const KNOWN_RELEASE_HASHES: ReadonlyArray<{ name: string; identity: string; what: 'boot-head' | 'firmware-0x4000-0x92FFF' | 'firmware-0x4000-0xA8FFF' | 'package'; sha256: string }> = [
  { name: 'M-VAVE stock V15', identity: 'FM-1_015', what: 'package', sha256: STOCK_V15_SHA256 },
  { name: 'M-VAVE stock V15', identity: 'FM-1_015', what: 'boot-head', sha256: 'd9f43191777656de01c7bed4f9e9ba2e34e94832c5d2ed02c3fc7ab7a6d9bd67' },
  { name: 'M-VAVE stock V15', identity: 'FM-1_015', what: 'firmware-0x4000-0x92FFF', sha256: '6edf3c37fb5bbbc33607c89375ee024d5477c17914d72221c8c68e58a8255686' },
  { name: 'M-VAVE stock V16', identity: 'FM-1_016', what: 'package', sha256: 'd017fb65e70aca97ee29d944470c3515a74581df5c0576bf70de917c7b2b61d5' },
  { name: 'M-VAVE stock V16', identity: 'FM-1_016', what: 'boot-head', sha256: '8f5228c2d6ea2068838ef4916f946bea877d14b07e6cfca49e41957f4c7b234f' },
  { name: 'M-VAVE stock V16', identity: 'FM-1_016', what: 'firmware-0x4000-0xA8FFF', sha256: 'c47d8895963c070f9334efd6a617d7aae5daf8480ffcf3438ffb634c03de8ef7' },
  { name: 'M-VAVE stock V16', identity: 'FM-1_016', what: 'firmware-0x4000-0x92FFF', sha256: '980ff51ae2d90004cf3887602ebd11cd31796977410eb77cc7faabad4023003c' },
];

export interface ReleaseCandidate {
  name: string;
  identity: string;
  sha256: string;
  /** flash.bin of the release as stored (parseFwsc().flashRaw). */
  flashRaw: Uint8Array;
}

export interface ReleaseMatch {
  name: string;
  identity: string;
  packageSha256: string | null;
  /**
   * 'exact-app-area' = the SHA-256 of the decoded app area equals the candidate's (authoritative release match);
   * 'exact-firmware' = every firmware sector equal; 'exact-boot-head' = the boot head equals; 'similar' = by sector ratio
   * (a LABELLED similarity, not an identification); 'hash-table' = a region hash equals a value published by a third party.
   */
  match: 'exact-app-area' | 'exact-firmware' | 'exact-boot-head' | 'similar' | 'hash-table';
  /** Share of 4 KiB firmware sectors that are byte-identical (0..1); null for hash-table matches. */
  similarity: number | null;
  bootHeadEqual: boolean | null;
  detail: string;
}

/** Compare an image with known releases: published region hashes first, then sector-by-sector against candidates. */
export function examineImage(image: Uint8Array, candidates: readonly ReleaseCandidate[] = [], bootHeadEnd = 0x4000): { analysis: ImageAnalysis; matches: ReleaseMatch[]; best: ReleaseMatch | null } {
  const analysis = analyzeImage(image, bootHeadEnd);
  const matches: ReleaseMatch[] = [];
  const regionHash = (start: number, end: number): string | null => (end <= image.length ? sha256Hex(image.subarray(start, end)) : null);
  const probes: Record<string, string | null> = {
    'boot-head': analysis.bootHeadSha256,
    'firmware-0x4000-0x92FFF': regionHash(0x4000, 0x93000),
    'firmware-0x4000-0xA8FFF': regionHash(0x4000, 0xa9000),
    package: null,
  };
  for (const k of KNOWN_RELEASE_HASHES) {
    if (k.what !== 'package' && probes[k.what] === k.sha256) {
      matches.push({ name: k.name, identity: k.identity, packageSha256: null, match: 'hash-table', similarity: null, bootHeadEqual: k.what === 'boot-head' ? true : null, detail: `${k.what} hash equals the published ${k.name} value` });
    }
  }
  for (const c of candidates) {
    // 1. Release match by app-area SHA-256 (both decoded with the same layout decoder).
    if (analysis.firmwareSha256) {
      const ca = analyzeImage(c.flashRaw, bootHeadEnd);
      if (ca.firmwareSha256 && ca.firmwareSha256 === analysis.firmwareSha256 && ca.appAreaEnd === analysis.appAreaEnd) {
        let headEq = true;
        for (let i = 0; i < bootHeadEnd; i++) if (image[i] !== c.flashRaw[i]) { headEq = false; break; }
        matches.push({ name: c.name, identity: c.identity, packageSha256: c.sha256, match: 'exact-app-area', similarity: 1, bootHeadEqual: headEq, detail: `the app area 0x${bootHeadEnd.toString(16)}-0x${(analysis.appAreaEnd ?? 0).toString(16)} has the same SHA-256 (${analysis.firmwareSha256.slice(0, 16)}…) as ${c.name}${headEq ? ', boot head equal too' : '; the boot head differs'}` });
        continue;
      }
    }
    // 2. Otherwise a labelled sector similarity.
    const n = Math.min(c.flashRaw.length, image.length);
    if (n <= bootHeadEnd) continue;
    let same = 0;
    let total = 0;
    for (let s = bootHeadEnd; s + 4096 <= n; s += 4096) {
      total++;
      let eq = true;
      for (let i = 0; i < 4096; i++) if (image[s + i] !== c.flashRaw[s + i]) { eq = false; break; }
      if (eq) same++;
    }
    let headEq = true;
    for (let i = 0; i < bootHeadEnd; i++) if (image[i] !== c.flashRaw[i]) { headEq = false; break; }
    const similarity = total ? same / total : 0;
    if (similarity === 1) matches.push({ name: c.name, identity: c.identity, packageSha256: c.sha256, match: 'exact-firmware', similarity, bootHeadEqual: headEq, detail: `all ${total} firmware sectors equal ${c.name}${headEq ? ', boot head equal too' : '; the boot head differs'}` });
    else if (similarity >= 0.5) matches.push({ name: c.name, identity: c.identity, packageSha256: c.sha256, match: 'similar', similarity: Math.round(similarity * 1000) / 1000, bootHeadEqual: headEq, detail: `${same} of ${total} firmware sectors equal ${c.name}` });
    else if (headEq) matches.push({ name: c.name, identity: c.identity, packageSha256: c.sha256, match: 'exact-boot-head', similarity: Math.round(similarity * 1000) / 1000, bootHeadEqual: true, detail: `the boot head equals ${c.name}'s; the firmware does not` });
  }
  const rank = (m: ReleaseMatch): number => (m.match === 'exact-app-area' ? 5 : m.match === 'exact-firmware' ? 4 : m.match === 'hash-table' ? 3 : m.match === 'similar' ? 1 + (m.similarity ?? 0) : 0.5);
  matches.sort((x, y) => rank(y) - rank(x));
  return { analysis, matches, best: matches[0] ?? null };
}

/** Candidate from parsed package facts + its raw flash image. */
export function releaseCandidate(name: string, pkg: Pick<PackageFacts, 'identity' | 'sha256'>, flashRaw: Uint8Array): ReleaseCandidate {
  return { name, identity: pkg.identity, sha256: pkg.sha256, flashRaw };
}

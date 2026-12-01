/**
 * `.fwsc` firmware package codec for the M-VAVE FM-1 (pure TypeScript, no node:/DOM).
 *
 * Format facts are ported from two MIT-licensed references (no GPL code was used):
 *   - m-vave/fm1_open `sdk/Package.cs` (SPDX MIT, (c) 2023 Andrey Grigoryev (kagaimiq), 2026 M-VAVE) —
 *     the official packer: CRC-16/XMODEM, LFSR cipher, UFW header/entry layout, flash directory writer,
 *     identity markers;
 *   - joakimeriksson/fm1-emu `web/fwsc.js` (MIT, (c) 2026 Joakim Eriksson) — chip-key derivation from
 *     `isd_config.ini` and app-area unscrambling;
 *   and cross-checked against m-vave/fm1_open `sdk/WebUpdate.js` (the official reader: size limits,
 *   "stored"/"encrypted" entry lengths, ciphered auxiliary entries).
 *
 * Layers (see docs/discovery/hardware-and-toolchain.md §3.2):
 *   file  = inner image with one identity marker byte inserted after each of the first 20 blocks of 47 bytes
 *   inner = JieLi UFW container: 64-byte header, N x 80-byte entries (both LFSR-ciphered, key 0xFFFF),
 *           payloads from offset 1024
 *   flash.bin = flash image from offset 0: 32-byte flash header + 32-byte directory records (key 0xFFFF),
 *           uboot.boot (banked, key 0xFFFF), plain isd_config.ini (carries the chip key), then the app area,
 *           ciphered per 32-byte block with `chipKey ^ (areaOffset >> 2)`.
 *
 * Fields whose meaning is not established by those sources are named `unknown_0xNN` (NN = byte offset
 * inside their structure) and are carried verbatim through parse -> build.
 */

// ---------------------------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------------------------

export const FWSC = {
  /** Number of identity marker bytes (and of 47-byte blocks they follow). */
  MARKER_BLOCKS: 20,
  BLOCK: 47,
  /** Marker value meaning "no character". */
  MARKER_NONE: 125,
  HEADER_SIZE: 64,
  ENTRY_SIZE: 80,
  /** Inner-image offset of the first payload in packages written by the official packer. */
  DATA_OFFSET: 1024,
  CHIP: 'AC791N',
  /** Limits enforced by the official reader (WebUpdate.js:61,91-92). */
  MIN_PACKAGE: 1024,
  MAX_PACKAGE: 2097152,
  MAX_ENTRIES: 12,
  FLASH_MIN: 16384,
  FLASH_MAX: 1044480,
  OTA_MAX: 32767,
  TYPE_FLASH: 0,
  TYPE_OTA: 100,
  /** Cipher key for UFW header, entries, flash header, boot directory and uboot.boot. */
  KEY_HEADER: 0xffff,
  /** The public FM-1 chip key (Package.cs `PublicCode`); used only as a fallback when isd_config.ini has none. */
  CHIP_KEY_FM1: 0x980f,
} as const;

const MARKED = FWSC.MARKER_BLOCKS * FWSC.BLOCK; // 940 inner bytes carry markers
const MARKED_FILE = FWSC.MARKER_BLOCKS * (FWSC.BLOCK + 1); // 960 file bytes

export type FwscErrorCode =
  | 'invalid_input'
  | 'too_small'
  | 'too_large'
  | 'bad_identity'
  | 'bad_header_crc'
  | 'wrong_chip'
  | 'bad_length'
  | 'bad_entry_count'
  | 'bad_list_crc'
  | 'entry_out_of_bounds'
  | 'entry_overlap'
  | 'bad_entry_crc'
  | 'missing_flash'
  | 'missing_ota'
  | 'invalid_flash'
  | 'invalid_ota';

/** Every failure of this codec is one of these (never a raw RangeError/TypeError). */
export class FwscError extends Error {
  readonly code: FwscErrorCode;
  readonly offset?: number;
  constructor(code: FwscErrorCode, message: string, offset?: number) {
    super(message);
    this.name = 'FwscError';
    this.code = code;
    this.offset = offset;
  }
}

// ---------------------------------------------------------------------------------------------
// Primitives
// ---------------------------------------------------------------------------------------------

const CRC_TABLE: Uint16Array = (() => {
  const t = new Uint16Array(256);
  for (let i = 0; i < 256; i++) {
    let v = i << 8;
    for (let b = 0; b < 8; b++) v = ((v << 1) ^ (v & 0x8000 ? 0x1021 : 0)) & 0xffff;
    t[i] = v;
  }
  return t;
})();

/** CRC-16/XMODEM (poly 0x1021, init 0, no reflection) — Package.cs:16-29. */
export function crc16Xmodem(bytes: Uint8Array, begin = 0, length = bytes.length - begin): number {
  let v = 0;
  const end = Math.min(bytes.length, begin + length);
  for (let i = Math.max(0, begin); i < end; i++) v = ((v << 8) ^ CRC_TABLE[(v >> 8) ^ bytes[i]]) & 0xffff;
  return v;
}

/** Self-inverse LFSR stream cipher, in place — Package.cs:30-35. */
export function lfsrCipher(bytes: Uint8Array, begin: number, length: number, key: number): void {
  let state = key & 0xffff;
  const end = Math.min(bytes.length, begin + length);
  for (let i = Math.max(0, begin); i < end; i++) {
    bytes[i] ^= state & 0xff;
    state = ((state << 1) ^ (state & 0x8000 ? 0x1021 : 0)) & 0xffff;
  }
}

/**
 * The 32-byte-block cipher used for the app area and for ciphered auxiliary entries: block k of the
 * region starts a fresh keystream with `key ^ ((base + 32k) >> 2)`. Applies to [from, to) given in
 * region-relative offsets; `origin` is where region offset 0 sits in `bytes`; `keyBase` is added to the
 * region offset before the shift (0 for the app area, the entry offset for UFW entries).
 */
function blockCipher(bytes: Uint8Array, origin: number, from: number, to: number, key: number, keyBase = 0): void {
  let p = from;
  while (p < to) {
    const block = p - (p % 32);
    let state = (key ^ ((keyBase + block) >>> 2)) & 0xffff;
    for (let i = block; i < p; i++) state = ((state << 1) ^ (state & 0x8000 ? 0x1021 : 0)) & 0xffff;
    const stop = Math.min(to, block + 32);
    for (; p < stop; p++) {
      const at = origin + p;
      if (at >= 0 && at < bytes.length) bytes[at] ^= state & 0xff;
      state = ((state << 1) ^ (state & 0x8000 ? 0x1021 : 0)) & 0xffff;
    }
  }
}

const u16 = (b: Uint8Array, o: number): number => (b[o] ?? 0) | ((b[o + 1] ?? 0) << 8);
const u32 = (b: Uint8Array, o: number): number =>
  ((b[o] ?? 0) | ((b[o + 1] ?? 0) << 8) | ((b[o + 2] ?? 0) << 16) | ((b[o + 3] ?? 0) << 24)) >>> 0;
function putU16(b: Uint8Array, o: number, v: number): void {
  b[o] = v & 0xff;
  b[o + 1] = (v >>> 8) & 0xff;
}
function putU32(b: Uint8Array, o: number, v: number): void {
  b[o] = v & 0xff;
  b[o + 1] = (v >>> 8) & 0xff;
  b[o + 2] = (v >>> 16) & 0xff;
  b[o + 3] = (v >>> 24) & 0xff;
}
function cstr(b: Uint8Array, o: number, n: number): string {
  let s = '';
  for (let i = 0; i < n && o + i < b.length; i++) {
    const c = b[o + i];
    if (c === 0) break;
    s += c >= 32 && c <= 126 ? String.fromCharCode(c) : '?';
  }
  return s;
}
const HEX = '0123456789abcdef';
export function toHex(b: Uint8Array, begin = 0, length = b.length - begin): string {
  let s = '';
  const end = Math.min(b.length, begin + length);
  for (let i = Math.max(0, begin); i < end; i++) s += HEX[b[i] >> 4] + HEX[b[i] & 15];
  return s;
}
function fromHex(s: string, expect: number): Uint8Array {
  const out = new Uint8Array(expect);
  for (let i = 0; i < expect && i * 2 + 1 < s.length; i++) out[i] = parseInt(s.slice(i * 2, i * 2 + 2), 16) || 0;
  return out;
}
const roundUp = (n: number, a: number): number => Math.ceil(n / a) * a;
const hx = (n: number): string => '0x' + n.toString(16).toUpperCase();
function allEqual(b: Uint8Array, v: number): boolean {
  for (let i = 0; i < b.length; i++) if (b[i] !== v) return false;
  return true;
}

// ---------------------------------------------------------------------------------------------
// Identity markers
// ---------------------------------------------------------------------------------------------

/** The 20 raw marker bytes of a package file. */
export function readFwscMarkers(file: Uint8Array): number[] {
  if (!(file instanceof Uint8Array)) throw new FwscError('invalid_input', 'Package bytes must be a Uint8Array.');
  if (file.length < MARKED_FILE) throw new FwscError('too_small', `A .fwsc package has at least ${MARKED_FILE} bytes; got ${file.length}.`);
  const out: number[] = [];
  for (let i = 0; i < FWSC.MARKER_BLOCKS; i++) out.push(file[i * (FWSC.BLOCK + 1) + FWSC.BLOCK]);
  return out;
}

/** Decode identity markers: character i = (marker - i - 1) & 0xFF, 125 = none. Returns null when invalid. */
export function decodeFwscIdentity(markers: readonly number[]): string | null {
  let s = '';
  let ended = false;
  for (let i = 0; i < markers.length; i++) {
    const m = markers[i];
    if (m === FWSC.MARKER_NONE) { ended = true; continue; }
    const c = (m - i - 1) & 0xff;
    if (ended || c < 32 || c > 126) return null;
    s += String.fromCharCode(c);
  }
  return s;
}

export function encodeFwscIdentity(identity: string): number[] {
  if (typeof identity !== 'string' || identity.length < 1 || identity.length > FWSC.MARKER_BLOCKS) {
    throw new FwscError('bad_identity', `Identity must be 1..${FWSC.MARKER_BLOCKS} characters.`);
  }
  const out: number[] = [];
  for (let i = 0; i < FWSC.MARKER_BLOCKS; i++) {
    if (i < identity.length) {
      const c = identity.charCodeAt(i);
      if (c < 32 || c > 126) throw new FwscError('bad_identity', 'Identity must be printable ASCII.');
      const m = (c + i + 1) & 0xff;
      // A character that would encode to the "none" marker cannot be represented.
      if (m === FWSC.MARKER_NONE) throw new FwscError('bad_identity', `Character "${identity[i]}" at position ${i} collides with the empty marker.`);
      out.push(m);
    } else out.push(FWSC.MARKER_NONE);
  }
  return out;
}

/** Cheap identity read without parsing the container (returns null when the markers are not a valid identity). */
export function readFwscIdentity(file: Uint8Array): string | null {
  if (!(file instanceof Uint8Array) || file.length < MARKED_FILE) return null;
  return decodeFwscIdentity(readFwscMarkers(file));
}

/** Remove the 20 marker bytes: the logical image the device reads during an update. */
export function fwscInnerImage(file: Uint8Array): Uint8Array {
  if (!(file instanceof Uint8Array)) throw new FwscError('invalid_input', 'Package bytes must be a Uint8Array.');
  if (file.length < FWSC.MIN_PACKAGE) throw new FwscError('too_small', `Package is ${file.length} bytes; the minimum is ${FWSC.MIN_PACKAGE}.`);
  const image = new Uint8Array(file.length - FWSC.MARKER_BLOCKS);
  for (let i = 0; i < FWSC.MARKER_BLOCKS; i++) image.set(file.subarray(i * (FWSC.BLOCK + 1), i * (FWSC.BLOCK + 1) + FWSC.BLOCK), i * FWSC.BLOCK);
  image.set(file.subarray(MARKED_FILE), MARKED);
  return image;
}

function wrapInnerImage(image: Uint8Array, markers: readonly number[]): Uint8Array {
  const out = new Uint8Array(image.length + FWSC.MARKER_BLOCKS);
  for (let i = 0; i < FWSC.MARKER_BLOCKS; i++) {
    out.set(image.subarray(i * FWSC.BLOCK, (i + 1) * FWSC.BLOCK), i * (FWSC.BLOCK + 1));
    out[i * (FWSC.BLOCK + 1) + FWSC.BLOCK] = markers[i] & 0xff;
  }
  out.set(image.subarray(MARKED), MARKED_FILE);
  return out;
}

/** Inner-image offset -> file offset. */
export function fwscFileOffset(innerOffset: number): number {
  return innerOffset >= MARKED ? innerOffset + FWSC.MARKER_BLOCKS : innerOffset + Math.floor(innerOffset / FWSC.BLOCK);
}

// ---------------------------------------------------------------------------------------------
// Flash image (JLFS directory) decode / encode
// ---------------------------------------------------------------------------------------------

/** One 32-byte directory record (Package.cs `Record`). */
export interface FlashRecord {
  /** Flash offset of the record itself. */
  at: number;
  name: string;
  /** CRC of bytes 2..31 of the record. */
  headCrc: number;
  headCrcOk: boolean;
  /** CRC of the record's data as stated (0xFFFF when the record covers a region instead of a file). */
  dataCrc: number;
  /** null = not checked (region record, or data outside flash.bin). */
  dataCrcOk: boolean | null;
  /** As stored. Files in the boot head: flash offset. Files in the app area (attributes & 0xFF == 0x82): offset inside the app area. Regions: flash offset. `app_area_head`: CPU entry address. */
  address: number;
  size: number;
  /** Attribute word as stored; individual bits are not documented by the references. */
  attributes: number;
  /** Non-zero on the last record of a directory. */
  last: number;
  /** Bytes 28..31 of the record when they are not name/0xFF padding (Package.cs `extra`; meaning undocumented). */
  extra_0x1C: number | null;
  /** Absolute flash range this record describes, or null when it has none inside the address space (`app_dir_head` size 0xFFFFFFFF etc.). */
  range: { start: number; end: number } | null;
  kind: 'file' | 'region' | 'head';
}

export interface FlashRegion {
  name: string;
  start: number;
  end: number;
  kind: 'boot-head' | 'app-area' | 'file' | 'region';
  /** Where the range comes from. Every region here is read from the image's own directory. */
  source: 'boot-directory' | 'app-directory' | 'container';
  /** True when the range lies beyond flash.bin (declared by the directory but not carried in the package). */
  outsideImage: boolean;
}

/**
 * How uboot.boot sits in the stored image: `ciphered` (official packer, stock packages), `plain` (same bank
 * structure, not ciphered — observed in Felucca-loader packages) or `unrecognized` (left untouched).
 * The decoded image is identical in the first two cases, so re-encoding needs this flag.
 */
export type UbootStorage = 'ciphered' | 'plain' | 'unrecognized';

export interface FlashEncodeOptions {
  /** Default `ciphered` (what Package.cs writes). Pass `layout.uboot.stored` of the decoded image to reproduce it. */
  ubootStored?: UbootStorage;
}

export interface FlashArea {
  start: number;
  /** Area length from its head record, including the 32-byte head. */
  length: number;
  end: number;
  /** Head record name (`app_area_head`, `cfg`, `EXT_RESERVED`, ...). */
  name: string;
  /** Head record `address`: the CPU entry point for the app area (0x02000120 in every image seen); 32 for the others (meaning not documented). */
  entry: number;
  crcOk: boolean;
  records: FlashRecord[];
  decoded: boolean;
}

export interface FlashLayout {
  /** flash.bin length = flash offset where the packaged image ends. */
  imageSize: number;
  /** False when the flash header CRC did not match: nothing below is populated and the image is left as stored. */
  recognized: boolean;
  header: { crc: number; crcOk: boolean; /** bytes 2..31 of the flash header, hex, verbatim (meaning undocumented). */ unknown_0x02: string } | null;
  bootHead: { start: 0; end: number; records: FlashRecord[] } | null;
  uboot: { start: number; end: number; banks: Array<{ start: number; length: number; crcOk: boolean }>; stored: UbootStorage } | null;
  isdConfig: { start: number; end: number; crcOk: boolean | null } | null;
  /** 16-bit app-area key derived from isd_config.ini (fm1-emu `chipKey`), or null when it has no valid key blob. */
  chipKey: number | null;
  /** The area `app_dir_head` points at (head record `app_area_head`): directory + app.bin + cfg_tool.bin. */
  appArea: FlashArea | null;
  /** Areas chained directly after the app area in the same cipher cadence (`cfg` in stock/Felucca-family images, `EXT_RESERVED` in FM1 Open images). */
  extraAreas: FlashArea[];
  /** Range of `app.bin` (the code the CPU runs from the entry point), when present. */
  appImage: { start: number; end: number; crcOk: boolean | null } | null;
  regions: FlashRegion[];
}

export interface FlashTransform {
  bytes: Uint8Array;
  layout: FlashLayout;
  warnings: string[];
}

/** The 16-bit key the app area is scrambled with, from isd_config.ini's 32-byte blob (port of fm1-emu `chipKey`). */
export function deriveChipKey(blob: Uint8Array): number {
  let sum = 0;
  for (let i = 0; i < 16; i++) sum += blob[i] ?? 0;
  sum &= 0xff;
  if (sum >= 0xe0) sum = 0xaa;
  else if (sum <= 0x10) sum = 0x55;
  let key = 0;
  for (let i = 0; i < 16; i++) if (((blob[16 + i] ?? 0) ^ (blob[15 - i] ?? 0)) < sum) key |= 1 << i;
  return key;
}

function readRecord(plain: Uint8Array, at: number): Omit<FlashRecord, 'range' | 'kind' | 'dataCrcOk'> {
  const tail = plain.subarray(at + 28, at + 32);
  // The name field is 16 bytes, 0-terminated and 0xFF-padded; Package.cs overlays an optional u32 at +28.
  let nameEnd = 16;
  for (let i = 0; i < 16; i++) if (plain[at + 16 + i] === 0) { nameEnd = i; break; }
  const extra = nameEnd < 12 && !allEqual(tail, 0xff) ? u32(plain, at + 28) : null;
  return {
    at,
    name: cstr(plain, at + 16, 16),
    headCrc: u16(plain, at),
    headCrcOk: crc16Xmodem(plain, at + 2, 30) === u16(plain, at),
    dataCrc: u16(plain, at + 2),
    address: u32(plain, at + 4),
    size: u32(plain, at + 8),
    attributes: u16(plain, at + 12),
    last: u16(plain, at + 14),
    extra_0x1C: extra,
  };
}

function bankHeaderValid(plain: Uint8Array, h: number, size: number, previousEnd: number): { length: number; start: number } | null {
  const length = u16(plain, h + 2);
  const start = u32(plain, h + 8);
  if (length === 0 || start < previousEnd || start > size - length) return null;
  if (crc16Xmodem(plain, h, 14) !== u16(plain, h + 14)) return null;
  return { length, start };
}

function transformFlash(src: Uint8Array, decrypt: boolean, opts: FlashEncodeOptions = {}): FlashTransform {
  const warnings: string[] = [];
  // Reads always go to the plaintext view; the cipher is applied to `out`. When deciphering they are the
  // same buffer (apply first, then read); when ciphering the plaintext is the untouched input.
  const out = src.slice();
  const plain = decrypt ? out : src;
  const n = src.length;
  const layout: FlashLayout = {
    imageSize: n, recognized: false, header: null, bootHead: null, uboot: null, isdConfig: null, chipKey: null,
    appArea: null, extraAreas: [], appImage: null, regions: [],
  };
  const apply = (o: number, len: number, key: number): void => lfsrCipher(out, o, len, key);

  if (n < 64) { warnings.push('Flash image is shorter than a header and one record; left as stored.'); return { bytes: out, layout, warnings }; }

  // -- flash header -------------------------------------------------------------------------
  apply(0, 32, FWSC.KEY_HEADER);
  if (crc16Xmodem(plain, 2, 30) !== u16(plain, 0)) {
    apply(0, 32, FWSC.KEY_HEADER); // revert
    warnings.push('Flash header CRC does not match; the flash image is not a recognised JieLi layout and is left as stored.');
    return { bytes: out, layout, warnings };
  }
  layout.recognized = true;
  layout.header = { crc: u16(plain, 0), crcOk: true, unknown_0x02: toHex(plain, 2, 30) };

  // -- boot directory -------------------------------------------------------------------------
  const bootRecords: FlashRecord[] = [];
  let limit = n;
  for (let at = 32; at + 32 <= limit && bootRecords.length < 64; at += 32) {
    apply(at, 32, FWSC.KEY_HEADER);
    const r = readRecord(plain, at);
    if (!r.headCrcOk) {
      apply(at, 32, FWSC.KEY_HEADER); // revert
      warnings.push(`Boot directory record at ${hx(at)} has a bad CRC; directory reading stopped there.`);
      break;
    }
    const isHead = (r.attributes & 0xff) === 0x81;
    const range = r.size !== 0xffffffff ? { start: r.address, end: r.address + r.size } : null;
    bootRecords.push({ ...r, dataCrcOk: null, range, kind: isHead ? 'head' : r.dataCrc === 0xffff ? 'region' : 'file' });
    if (r.address >= at + 32 && r.address < limit) limit = r.address;
    if (r.last) break;
  }
  const areaRec = bootRecords.find((r) => r.kind === 'head' && r.name === 'app_dir_head') ?? bootRecords.find((r) => r.kind === 'head');
  const bootEnd = areaRec ? Math.min(areaRec.address, n) : n;
  layout.bootHead = { start: 0, end: bootEnd, records: bootRecords };
  layout.regions.push({ name: 'boot head', start: 0, end: bootEnd, kind: 'boot-head', source: 'boot-directory', outsideImage: false });

  // -- uboot.boot: a bank directory (16-byte headers) + bank bodies. The official packer ciphers each header
  //    and body with 0xFFFF (Package.cs EncodeBoot); some community images store the same structure plain.
  const ubootRec = bootRecords.find((r) => r.name === 'uboot.boot');
  if (ubootRec && ubootRec.range && ubootRec.range.end <= n && ubootRec.size >= 32) {
    const base = ubootRec.address;
    const size = ubootRec.size;
    let stored: UbootStorage;
    if (decrypt) {
      apply(base, 16, FWSC.KEY_HEADER);
      const banks = u16(plain, base);
      if (banks >= 1 && banks <= Math.floor(size / 16) && bankHeaderValid(plain, base, size, banks * 16)) stored = 'ciphered';
      else stored = 'plain';
      apply(base, 16, FWSC.KEY_HEADER); // back to the stored bytes; the loop below applies the cipher again
      if (stored === 'plain') {
        const rawBanks = u16(plain, base);
        if (!(rawBanks >= 1 && rawBanks <= Math.floor(size / 16) && bankHeaderValid(plain, base, size, rawBanks * 16))) stored = 'unrecognized';
      }
    } else stored = opts.ubootStored ?? 'ciphered';

    const banksOut: Array<{ start: number; length: number; crcOk: boolean }> = [];
    if (stored !== 'unrecognized') {
      const cipher = stored === 'ciphered';
      const applied: Array<[number, number]> = [];
      const ap = (o: number, len: number): void => { if (cipher) { apply(o, len, FWSC.KEY_HEADER); applied.push([o, len]); } };
      let ok = true;
      ap(base, 16);
      const banks = u16(plain, base);
      if (banks < 1 || banks > Math.floor(size / 16)) ok = false;
      let previousEnd = banks * 16;
      for (let i = 0; ok && i < banks; i++) {
        const h = base + i * 16;
        if (i > 0) ap(h, 16);
        const bank = bankHeaderValid(plain, h, size, previousEnd);
        if (!bank) { ok = false; break; }
        ap(base + bank.start, bank.length);
        banksOut.push({ start: base + bank.start, length: bank.length, crcOk: crc16Xmodem(plain, base + bank.start, bank.length) === u16(plain, h + 12) });
        previousEnd = bank.start + bank.length;
      }
      if (!ok) {
        for (const [o, len] of applied.reverse()) apply(o, len, FWSC.KEY_HEADER);
        banksOut.length = 0;
        stored = 'unrecognized';
      }
    }
    if (stored === 'unrecognized') warnings.push('uboot.boot does not have a valid bank directory; it is left as stored.');
    else {
      if (banksOut.some((b) => !b.crcOk)) warnings.push('uboot.boot: a bank body CRC does not match.');
      ubootRec.dataCrcOk = crc16Xmodem(plain, base, size) === ubootRec.dataCrc;
      if (!ubootRec.dataCrcOk) warnings.push('uboot.boot CRC does not match its directory record.');
    }
    layout.uboot = { start: base, end: base + size, banks: banksOut, stored };
    layout.regions.push({ name: 'uboot.boot', start: base, end: base + size, kind: 'file', source: 'boot-directory', outsideImage: false });
  }

  // -- isd_config.ini: plain; its first 34 bytes are the chip-key blob + CRC ------------------------
  const isdRec = bootRecords.find((r) => r.name === 'isd_config.ini');
  if (isdRec && isdRec.range && isdRec.range.end <= n) {
    isdRec.dataCrcOk = crc16Xmodem(plain, isdRec.address, isdRec.size) === isdRec.dataCrc;
    layout.isdConfig = { start: isdRec.address, end: isdRec.address + isdRec.size, crcOk: isdRec.dataCrcOk };
    if (!isdRec.dataCrcOk) warnings.push('isd_config.ini CRC does not match its directory record.');
    if (isdRec.size >= 34 && crc16Xmodem(plain, isdRec.address, 32) === u16(plain, isdRec.address + 32)) {
      layout.chipKey = deriveChipKey(plain.subarray(isdRec.address, isdRec.address + 32));
    } else warnings.push('isd_config.ini carries no valid chip-key blob; the app area cannot be deciphered.');
    layout.regions.push({ name: 'isd_config.ini', start: isdRec.address, end: isdRec.address + isdRec.size, kind: 'file', source: 'boot-directory', outsideImage: false });
  }
  for (const r of bootRecords) {
    if (r.kind === 'region' && r.range) {
      layout.regions.push({ name: r.name, start: r.range.start, end: r.range.end, kind: 'region', source: 'boot-directory', outsideImage: r.range.end > n });
    }
  }

  // -- app area + the areas chained after it -------------------------------------------------------
  // Every area starts with a head record whose `size` is the area length including the head and whose
  // data CRC covers [head+32, head+size). The whole chain is ciphered in 32-byte blocks counted from the
  // start of the first area (Package.cs:107-108). File records (attributes & 0xFF == 0x82) are relative
  // to their own area head.
  if (areaRec && layout.chipKey !== null && areaRec.address + 64 <= n) {
    const area = areaRec.address;
    const key = layout.chipKey;
    const ac = (from: number, to: number): void => blockCipher(out, area, from, to, key, 0);
    let q = 0; // offset of the next area head, relative to `area`
    for (let index = 0; index < 16 && area + q + 32 <= n; index++) {
      ac(q, q + 32);
      const head = readRecord(plain, area + q);
      const size = head.size;
      const plausible = head.headCrcOk && size >= 32 && size <= n - area - q && head.name.length > 0 && !head.name.includes('?');
      if (!plausible) {
        ac(q, q + 32); // revert
        if (index === 0) {
          warnings.push(`App area head at ${hx(area)} is not valid after deciphering with chip key ${hx(key)}; the app area is left as stored.`);
          layout.appArea = { start: area, length: 0, end: area, name: '', entry: 0, crcOk: false, records: [], decoded: false };
        }
        break;
      }
      ac(q + 32, q + size);
      const start = area + q;
      const crcOk = crc16Xmodem(plain, start + 32, size - 32) === head.dataCrc;
      if (!crcOk) warnings.push(`${head.name}: area CRC does not match its head record.`);
      const records: FlashRecord[] = [];
      let dirLimit = size;
      for (let p = 32; p + 32 <= dirLimit && records.length < 64; p += 32) {
        const r = readRecord(plain, start + p);
        if (!r.headCrcOk) { warnings.push(`Directory record at ${hx(start + p)} has a bad CRC; directory reading stopped there.`); break; }
        const isFile = (r.attributes & 0xff) === 0x82;
        const range = isFile ? { start: start + r.address, end: start + r.address + r.size } : r.size !== 0xffffffff ? { start: r.address, end: r.address + r.size } : null;
        let dataCrcOk: boolean | null = null;
        if (isFile && range && range.end <= start + size) dataCrcOk = crc16Xmodem(plain, range.start, r.size) === r.dataCrc;
        if (dataCrcOk === false) warnings.push(`${r.name}: CRC does not match its directory record.`);
        records.push({ ...r, dataCrcOk, range, kind: isFile ? 'file' : 'region' });
        if (isFile && r.address >= p + 32 && r.address < dirLimit) dirLimit = r.address;
        if (r.last) break;
      }
      const info: FlashArea = { start, length: size, end: start + size, name: head.name, entry: head.address, crcOk, records, decoded: true };
      if (index === 0) {
        layout.appArea = info;
        layout.regions.push({ name: 'app area', start: area, end: n, kind: 'app-area', source: 'boot-directory', outsideImage: false });
        const app = records.find((r) => r.name === 'app.bin' && r.kind === 'file');
        if (app?.range) layout.appImage = { start: app.range.start, end: app.range.end, crcOk: app.dataCrcOk };
      } else layout.extraAreas.push(info);
      for (const r of records) {
        if (!r.range) continue;
        layout.regions.push({ name: r.name, start: r.range.start, end: r.range.end, kind: r.kind === 'file' ? 'file' : 'region', source: 'app-directory', outsideImage: r.range.end > n });
      }
      q += size;
    }
  } else if (areaRec && layout.chipKey === null) {
    layout.appArea = { start: areaRec.address, length: 0, end: areaRec.address, name: '', entry: 0, crcOk: false, records: [], decoded: false };
  }
  return { bytes: out, layout, warnings };
}

/** Decipher a flash.bin as stored in a package (or read from a chip) into plaintext + layout. */
export function decodeFlashImage(raw: Uint8Array): FlashTransform {
  if (!(raw instanceof Uint8Array)) throw new FwscError('invalid_input', 'Flash image must be a Uint8Array.');
  return transformFlash(raw, true);
}

/** Inverse of decodeFlashImage: cipher a plaintext flash image the way the device stores it. */
export function encodeFlashImage(plain: Uint8Array, opts: FlashEncodeOptions = {}): FlashTransform {
  if (!(plain instanceof Uint8Array)) throw new FwscError('invalid_input', 'Flash image must be a Uint8Array.');
  return transformFlash(plain, false, opts);
}

// ---------------------------------------------------------------------------------------------
// Container parse
// ---------------------------------------------------------------------------------------------

export interface FwscHeader {
  crc: number;
  crcOk: boolean;
  /** CRC of the (ciphered) entry table. */
  listCrc: number;
  listCrcOk: boolean;
  /** Inner image length (file length - 20). */
  totalLength: number;
  entryCount: number;
  /** u16 at 0x0A: 4 in every package seen and in Package.cs; meaning undocumented. */
  unknown_0x0A: number;
  /** u32 at 0x0C: 512 in every package seen and in Package.cs; meaning undocumented. */
  unknown_0x0C: number;
  chip: string;
  /** Bytes 0x10..0x3F (chip name field + reserved), hex, verbatim. */
  raw_0x10: string;
}

export interface FwscEntry {
  /** Position in the entry table. */
  slot: number;
  name: string;
  /** 0 = flash image, 100 = update loader; other values occur in stock packages and are undocumented. */
  type: number;
  /** u16 at 0x02 (entry index as written by the packer). */
  index: number;
  /** Offset in the inner image (marker bytes removed). */
  offset: number;
  /** Offset of the payload in the `.fwsc` file. */
  fileOffset: number;
  length: number;
  /** Length as stored (padded); WebUpdate.js `stored`. */
  storedLength: number;
  /** Non-zero when the payload is stored ciphered with the chip key (WebUpdate.js `encrypted`); equals storedLength. */
  encryptedLength: number;
  encrypted: boolean;
  /** CRC-16/XMODEM of the plaintext payload as stated in the entry. */
  crc: number;
  crcComputed: number;
  crcOk: boolean;
  unknown_0x06: number;
  unknown_0x14: number;
  /** u32 at 0x1C. Observed: 0xEA000 on the stock `USR` entry (the USR region's flash offset); otherwise 0. Meaning not documented. */
  unknown_0x1C: number;
  /** Bytes 0x20..0x3F, hex, verbatim. Observed: `00200100 "USR"` on the stock `USR` entry; otherwise zero. */
  unknown_0x20: string;
}

export interface FwscPackage {
  /** File size in bytes. */
  size: number;
  identity: string;
  markers: number[];
  header: FwscHeader;
  entries: FwscEntry[];
  /** Deciphered flash.bin (flash header, boot directory, uboot.boot and app area in plaintext). */
  flash: Uint8Array;
  /** flash.bin exactly as stored in the package and written to the chip. */
  flashRaw: Uint8Array;
  /** The update loader (ota.bin), stored plain. */
  ota: Uint8Array;
  flashLayout: FlashLayout;
  warnings: string[];
  /** False when re-ciphering `flash` does not reproduce `flashRaw` (never observed; rebuild then needs `flashRaw`). */
  flashReversible: boolean;
  /** The inner image, verbatim — carries every padding byte and auxiliary payload for an exact rebuild. */
  inner: Uint8Array;
}

export interface ParseFwscOptions {
  /**
   * strict (default): any CRC mismatch, a missing flash/ota entry or an invalid identity throws.
   * lenient: only structural errors throw (size, header CRC, chip, bounds); mismatches become warnings + crcOk=false.
   */
  strict?: boolean;
}

/** Parse and verify a `.fwsc` package. Throws FwscError; never a raw RangeError. */
export function parseFwsc(bytes: Uint8Array, opts: ParseFwscOptions = {}): FwscPackage {
  const strict = opts.strict !== false;
  if (!(bytes instanceof Uint8Array)) throw new FwscError('invalid_input', 'Package bytes must be a Uint8Array.');
  if (bytes.length < FWSC.MIN_PACKAGE) throw new FwscError('too_small', `Package is ${bytes.length} bytes; the minimum is ${FWSC.MIN_PACKAGE}.`);
  if (bytes.length > FWSC.MAX_PACKAGE) throw new FwscError('too_large', `Package is ${bytes.length} bytes; the maximum is ${FWSC.MAX_PACKAGE}.`);
  const warnings: string[] = [];

  const inner = fwscInnerImage(bytes);
  const head = inner.slice(0, FWSC.HEADER_SIZE);
  lfsrCipher(head, 0, FWSC.HEADER_SIZE, FWSC.KEY_HEADER);
  const headerCrc = u16(head, 0);
  if (crc16Xmodem(head, 2, FWSC.HEADER_SIZE - 2) !== headerCrc) {
    throw new FwscError('bad_header_crc', 'Header CRC does not match: not an FM-1 .fwsc package, or the first bytes are damaged.', 0);
  }
  const markers = readFwscMarkers(bytes);
  let identity = decodeFwscIdentity(markers);
  if (identity === null || identity.length === 0) {
    if (strict) throw new FwscError('bad_identity', 'The identity marker bytes do not spell a printable identity.');
    warnings.push('Identity marker bytes are not a valid identity.');
    identity = '';
  }

  const chip = cstr(head, 16, 16);
  if (chip !== FWSC.CHIP) throw new FwscError('wrong_chip', `Package is for chip "${chip}", expected "${FWSC.CHIP}".`, 16);
  const totalLength = u32(head, 4);
  if (totalLength !== inner.length) {
    throw new FwscError('bad_length', totalLength > inner.length
      ? `Package is truncated: header declares ${totalLength} bytes, ${inner.length} present.`
      : `Package has ${inner.length - totalLength} trailing bytes beyond the declared length ${totalLength}.`, 4);
  }
  const entryCount = u16(head, 8);
  if (entryCount < 1 || entryCount > FWSC.MAX_ENTRIES) throw new FwscError('bad_entry_count', `Entry count ${entryCount} is outside 1..${FWSC.MAX_ENTRIES}.`, 8);
  const tableEnd = FWSC.HEADER_SIZE + entryCount * FWSC.ENTRY_SIZE;
  if (tableEnd > inner.length) throw new FwscError('entry_out_of_bounds', 'Entry table runs past the end of the package.', FWSC.HEADER_SIZE);
  const listCrc = u16(head, 2);
  const listCrcOk = crc16Xmodem(inner, FWSC.HEADER_SIZE, entryCount * FWSC.ENTRY_SIZE) === listCrc;
  if (!listCrcOk) {
    if (strict) throw new FwscError('bad_list_crc', 'Entry table CRC does not match.', 2);
    warnings.push('Entry table CRC does not match.');
  }
  const header: FwscHeader = {
    crc: headerCrc, crcOk: true, listCrc, listCrcOk, totalLength, entryCount,
    unknown_0x0A: u16(head, 10), unknown_0x0C: u32(head, 12), chip, raw_0x10: toHex(head, 16, 48),
  };

  // -- entries (structure first; CRCs after the flash image gave us the chip key) -------------
  const entries: FwscEntry[] = [];
  for (let i = 0; i < entryCount; i++) {
    const at = FWSC.HEADER_SIZE + i * FWSC.ENTRY_SIZE;
    const e = inner.slice(at, at + FWSC.ENTRY_SIZE);
    lfsrCipher(e, 0, FWSC.ENTRY_SIZE, FWSC.KEY_HEADER);
    const offset = u32(e, 8);
    const length = u32(e, 12);
    const storedLength = u32(e, 16);
    const encryptedLength = u32(e, 24);
    const name = cstr(e, 64, 16);
    if (offset < tableEnd || offset > inner.length || length > inner.length - offset) {
      throw new FwscError('entry_out_of_bounds', `Entry "${name}" (${hx(offset)} + ${length}) lies outside the package.`, at);
    }
    // The official reader requires stored >= size and stored within the image. Community packers leave the
    // last payload unpadded, so the stored length may run past the end by less than one 32-byte block.
    if (storedLength < length || (encryptedLength !== 0 && encryptedLength !== storedLength)) {
      throw new FwscError('entry_out_of_bounds', `Entry "${name}" has inconsistent stored/encrypted lengths.`, at);
    }
    if (storedLength > inner.length - offset) {
      if (encryptedLength !== 0 || storedLength - length >= 32) throw new FwscError('entry_out_of_bounds', `Entry "${name}" stored length runs past the end of the package.`, at);
    }
    for (const p of entries) {
      if (length && p.length && offset < p.offset + p.length && p.offset < offset + length) {
        throw new FwscError('entry_overlap', `Entries "${p.name}" and "${name}" overlap.`, at);
      }
    }
    entries.push({
      slot: i, name, type: u16(e, 0), index: u16(e, 2), offset, fileOffset: fwscFileOffset(offset), length, storedLength, encryptedLength,
      encrypted: encryptedLength !== 0, crc: u16(e, 4), crcComputed: 0, crcOk: false,
      unknown_0x06: u16(e, 6), unknown_0x14: u32(e, 20), unknown_0x1C: u32(e, 28), unknown_0x20: toHex(e, 32, 32),
    });
  }

  const flashEntries = entries.filter((e) => e.type === FWSC.TYPE_FLASH);
  const otaEntries = entries.filter((e) => e.type === FWSC.TYPE_OTA);
  if (flashEntries.length !== 1) throw new FwscError('missing_flash', flashEntries.length ? 'Package has more than one flash image entry.' : 'Package has no flash image entry (type 0).');
  const fe = flashEntries[0];
  if (fe.encrypted) throw new FwscError('invalid_flash', 'The flash image entry is marked as ciphered; this layout is not supported by any known updater.');
  if (fe.length < FWSC.FLASH_MIN || fe.length > FWSC.FLASH_MAX || fe.length % 4096 !== 0) {
    throw new FwscError('invalid_flash', `flash.bin is ${fe.length} bytes; it must be a multiple of 4096 between ${FWSC.FLASH_MIN} and ${FWSC.FLASH_MAX}.`);
  }
  const flashRaw = inner.slice(fe.offset, fe.offset + fe.length);
  const decoded = decodeFlashImage(flashRaw);
  for (const w of decoded.warnings) warnings.push(`flash.bin: ${w}`);
  const reencoded = encodeFlashImage(decoded.bytes, { ubootStored: decoded.layout.uboot?.stored }).bytes;
  let flashReversible = reencoded.length === flashRaw.length;
  for (let i = 0; flashReversible && i < flashRaw.length; i++) if (reencoded[i] !== flashRaw[i]) flashReversible = false;
  if (!flashReversible) warnings.push('flash.bin: re-ciphering the decoded image does not reproduce the stored bytes; use flashRaw for rebuilds.');

  let ota: Uint8Array = new Uint8Array(0);
  if (otaEntries.length !== 1) {
    if (strict) throw new FwscError('missing_ota', otaEntries.length ? 'Package has more than one update loader entry.' : 'Package has no update loader entry (type 100).');
    warnings.push('Package has no single update loader entry (type 100).');
  } else {
    const oe = otaEntries[0];
    if (oe.encrypted || oe.length < 1 || oe.length > FWSC.OTA_MAX) {
      if (strict) throw new FwscError('invalid_ota', `ota.bin is ${oe.length} bytes${oe.encrypted ? ' and marked ciphered' : ''}; it must be plain and 1..${FWSC.OTA_MAX} bytes.`);
      warnings.push('ota.bin has an invalid size or is marked ciphered.');
    }
    ota = inner.slice(oe.offset, oe.offset + oe.length);
  }

  const key = decoded.layout.chipKey ?? FWSC.CHIP_KEY_FM1;
  const hasCiphered = entries.some((e) => e.encrypted);
  if (hasCiphered && decoded.layout.chipKey === null) warnings.push(`Ciphered entries were checked with the public FM-1 chip key ${hx(FWSC.CHIP_KEY_FM1)} (no key in isd_config.ini).`);
  for (const e of entries) {
    let data: Uint8Array;
    if (e.encrypted) {
      data = inner.slice(e.offset, e.offset + e.storedLength);
      blockCipher(data, 0, 0, data.length, key, e.offset);
      data = data.subarray(0, e.length);
    } else data = inner.subarray(e.offset, e.offset + e.length);
    e.crcComputed = crc16Xmodem(data);
    e.crcOk = e.crcComputed === e.crc;
    if (!e.crcOk) {
      if (strict) throw new FwscError('bad_entry_crc', `Entry "${e.name}" CRC mismatch: stated ${hx(e.crc)}, computed ${hx(e.crcComputed)}.`, e.fileOffset);
      warnings.push(`Entry "${e.name}" CRC mismatch: stated ${hx(e.crc)}, computed ${hx(e.crcComputed)}.`);
    }
  }

  return { size: bytes.length, identity, markers, header, entries, flash: decoded.bytes, flashRaw, ota, flashLayout: decoded.layout, warnings, flashReversible, inner };
}

/** Plaintext payload of an entry (deciphers auxiliary entries stored with the chip key). */
export function fwscEntryData(pkg: FwscPackage, nameOrSlot: string | number): Uint8Array {
  const e = typeof nameOrSlot === 'number' ? pkg.entries[nameOrSlot] : pkg.entries.find((x) => x.name === nameOrSlot);
  if (!e) throw new FwscError('invalid_input', `No entry "${nameOrSlot}" in this package.`);
  if (!e.encrypted) return pkg.inner.slice(e.offset, e.offset + e.length);
  const data = pkg.inner.slice(e.offset, e.offset + e.storedLength);
  blockCipher(data, 0, 0, data.length, pkg.flashLayout.chipKey ?? FWSC.CHIP_KEY_FM1, e.offset);
  return data.slice(0, e.length);
}

// ---------------------------------------------------------------------------------------------
// Container build
// ---------------------------------------------------------------------------------------------

export interface BuildFwscInput {
  /** Flash image. Plaintext (as returned by parseFwsc().flash) unless `flashIsRaw` is set. */
  flash: Uint8Array;
  ota: Uint8Array;
  identity: string;
  /** The flash image is already ciphered as stored on the chip (parseFwsc().flashRaw). */
  flashIsRaw?: boolean;
  /**
   * A parsed package to rebuild from: its header fields, auxiliary entries, undocumented entry fields and
   * padding are carried verbatim. Without it the layout of the official packer (Package.cs `Wrap`) is written:
   * two entries, flash.bin at 1024, ota.bin after it, both padded to 32 bytes with 0xFF.
   */
  base?: FwscPackage;
  /**
   * How uboot.boot is stored when `flash` is plaintext. Defaults to the base package's storage, else
   * `ciphered` (official packer). IMPORTANT: a plaintext image decoded from a package that stores uboot.boot
   * plain must be rebuilt with `base` or with `ubootStored: 'plain'`, otherwise the boot loader bytes change.
   */
  ubootStored?: UbootStorage;
  /**
   * Without `base` only: pad the last payload to a 32-byte boundary with 0xFF (default true, as Package.cs does).
   * Felucca-family packers leave the update loader unpadded; pass false to reproduce their files.
   */
  padTail?: boolean;
}

function validateBuildInput(input: BuildFwscInput): void {
  if (!input || !(input.flash instanceof Uint8Array) || !(input.ota instanceof Uint8Array)) throw new FwscError('invalid_input', 'flash and ota must be Uint8Arrays.');
  const f = input.flash.length;
  if (f < FWSC.FLASH_MIN || f > FWSC.FLASH_MAX || f % 4096 !== 0) throw new FwscError('invalid_flash', `flash is ${f} bytes; it must be a multiple of 4096 between ${FWSC.FLASH_MIN} and ${FWSC.FLASH_MAX}.`);
  if (input.ota.length < 1 || input.ota.length > FWSC.OTA_MAX) throw new FwscError('invalid_ota', `ota is ${input.ota.length} bytes; it must be 1..${FWSC.OTA_MAX}.`);
}

function writeEntry(image: Uint8Array, at: number, e: { type: number; index: number; crc: number; unknown_0x06: number; offset: number; length: number; storedLength: number; unknown_0x14: number; encryptedLength: number; unknown_0x1C: number; unknown_0x20: string; name: string }): void {
  image.fill(0, at, at + FWSC.ENTRY_SIZE);
  putU16(image, at, e.type);
  putU16(image, at + 2, e.index);
  putU16(image, at + 4, e.crc);
  putU16(image, at + 6, e.unknown_0x06);
  putU32(image, at + 8, e.offset);
  putU32(image, at + 12, e.length);
  putU32(image, at + 16, e.storedLength);
  putU32(image, at + 20, e.unknown_0x14);
  putU32(image, at + 24, e.encryptedLength);
  putU32(image, at + 28, e.unknown_0x1C);
  image.set(fromHex(e.unknown_0x20, 32), at + 32);
  for (let i = 0; i < Math.min(15, e.name.length); i++) image[at + 64 + i] = e.name.charCodeAt(i) & 0x7f;
  lfsrCipher(image, at, FWSC.ENTRY_SIZE, FWSC.KEY_HEADER);
}

function finishHeader(image: Uint8Array, count: number, unknown0A: number, unknown0C: number, raw10: Uint8Array | null): void {
  image.fill(0, 0, FWSC.HEADER_SIZE);
  putU32(image, 4, image.length);
  putU16(image, 8, count);
  putU16(image, 10, unknown0A);
  putU32(image, 12, unknown0C);
  if (raw10) image.set(raw10.subarray(0, 48), 16);
  else for (let i = 0; i < FWSC.CHIP.length; i++) image[16 + i] = FWSC.CHIP.charCodeAt(i);
  putU16(image, 2, crc16Xmodem(image, FWSC.HEADER_SIZE, count * FWSC.ENTRY_SIZE));
  putU16(image, 0, crc16Xmodem(image, 2, FWSC.HEADER_SIZE - 2));
  lfsrCipher(image, 0, FWSC.HEADER_SIZE, FWSC.KEY_HEADER);
}

/**
 * Build a `.fwsc` package. With `base`, parse -> build is byte-identical for unchanged inputs; changed
 * flash/ota sizes re-lay the payloads (auxiliary ciphered entries are re-keyed for their new offset).
 */
export function buildFwsc(input: BuildFwscInput): Uint8Array {
  validateBuildInput(input);
  const base = input.base;
  const markers = base && input.identity === base.identity ? base.markers : encodeFwscIdentity(input.identity);
  const flashRaw = input.flashIsRaw
    ? input.flash
    : encodeFlashImage(input.flash, { ubootStored: input.ubootStored ?? base?.flashLayout.uboot?.stored ?? 'ciphered' }).bytes;
  const ota = input.ota;

  if (!base) {
    // Port of Package.cs `Wrap`.
    const loaderAt = FWSC.DATA_OFFSET + roundUp(flashRaw.length, 32);
    const total = loaderAt + (input.padTail === false ? ota.length : roundUp(ota.length, 32));
    const image = new Uint8Array(total).fill(0xff);
    const files = [flashRaw, ota];
    const names = ['flash.bin', 'ota.bin'];
    for (let i = 0; i < 2; i++) {
      writeEntry(image, FWSC.HEADER_SIZE + i * FWSC.ENTRY_SIZE, {
        type: i === 0 ? FWSC.TYPE_FLASH : FWSC.TYPE_OTA, index: i, crc: crc16Xmodem(files[i]), unknown_0x06: 0,
        offset: i === 0 ? FWSC.DATA_OFFSET : loaderAt, length: files[i].length, storedLength: roundUp(files[i].length, 32),
        unknown_0x14: 0, encryptedLength: 0, unknown_0x1C: 0, unknown_0x20: '', name: names[i],
      });
    }
    finishHeader(image, 2, 4, 512, null);
    image.set(flashRaw, FWSC.DATA_OFFSET);
    image.set(ota, loaderAt);
    return wrapInnerImage(image, markers);
  }

  const fe = base.entries.find((e) => e.type === FWSC.TYPE_FLASH);
  const oe = base.entries.find((e) => e.type === FWSC.TYPE_OTA);
  if (!fe) throw new FwscError('missing_flash', 'The base package has no flash image entry.');
  if (!oe) throw new FwscError('missing_ota', 'The base package has no update loader entry.');
  const raw10 = fromHex(base.header.raw_0x10, 48);
  const tableEnd = FWSC.HEADER_SIZE + base.entries.length * FWSC.ENTRY_SIZE;
  const sameShape = flashRaw.length === fe.length && ota.length === oe.length;
  let image: Uint8Array;
  const placed: Array<FwscEntry & { newOffset: number; newCrc: number }> = [];

  if (sameShape) {
    // Same payload sizes: keep every byte of the base image and replace only the two payloads.
    image = base.inner.slice();
    image.set(flashRaw, fe.offset);
    image.set(ota, oe.offset);
    for (const e of base.entries) placed.push({ ...e, newOffset: e.offset, newCrc: e === fe ? crc16Xmodem(flashRaw) : e === oe ? crc16Xmodem(ota) : e.crc });
  } else {
    // Different sizes: lay the payloads out again in their original order, each stored length padded to 32.
    const key = base.flashLayout.chipKey ?? FWSC.CHIP_KEY_FM1;
    const order = [...base.entries].sort((a, b) => a.offset - b.offset || a.slot - b.slot);
    const firstOffset = order.length ? order[0].offset : FWSC.DATA_OFFSET;
    let cursor = Math.max(tableEnd, firstOffset);
    const chunks: Array<{ at: number; data: Uint8Array }> = [];
    const byslot = new Map<number, { newOffset: number; newCrc: number; length: number; storedLength: number }>();
    for (const e of order) {
      let data: Uint8Array;
      let length = e.length;
      let stored = e.storedLength;
      let crc = e.crc;
      if (e === fe) { data = flashRaw; length = data.length; stored = roundUp(length, 32); crc = crc16Xmodem(data); }
      else if (e === oe) { data = ota; length = data.length; stored = roundUp(length, 32); crc = crc16Xmodem(data); }
      else {
        const avail = Math.min(e.storedLength, base.inner.length - e.offset);
        data = base.inner.slice(e.offset, e.offset + avail);
        if (e.encrypted) { blockCipher(data, 0, 0, data.length, key, e.offset); blockCipher(data, 0, 0, data.length, key, cursor); }
      }
      byslot.set(e.slot, { newOffset: cursor, newCrc: crc, length, storedLength: stored });
      chunks.push({ at: cursor, data });
      cursor += Math.max(stored, data.length);
    }
    image = new Uint8Array(cursor).fill(0xff);
    for (const c of chunks) image.set(c.data, c.at);
    for (const e of base.entries) {
      const p = byslot.get(e.slot)!;
      placed.push({ ...e, length: p.length, storedLength: p.storedLength, encryptedLength: e.encrypted ? p.storedLength : 0, newOffset: p.newOffset, newCrc: p.newCrc });
    }
  }
  for (const e of placed) {
    writeEntry(image, FWSC.HEADER_SIZE + e.slot * FWSC.ENTRY_SIZE, { ...e, offset: e.newOffset, crc: e.newCrc });
  }
  finishHeader(image, placed.length, base.header.unknown_0x0A, base.header.unknown_0x0C, raw10);
  return wrapInnerImage(image, markers);
}

// ---------------------------------------------------------------------------------------------
// Summaries
// ---------------------------------------------------------------------------------------------

export interface FwscSummary {
  identity: string;
  size: number;
  chip: string;
  allCrcOk: boolean;
  entries: Array<{ name: string; type: number; length: number; crcOk: boolean; encrypted: boolean }>;
  flash: {
    size: number;
    recognized: boolean;
    chipKey: string | null;
    ubootStored: UbootStorage | null;
    entry: string | null;
    appArea: { start: number; end: number; crcOk: boolean } | null;
    appImage: { start: number; length: number; crcOk: boolean | null } | null;
    files: Array<{ name: string; start: number; length: number; crcOk: boolean | null }>;
    regions: Array<{ name: string; start: number; end: number; outsideImage: boolean }>;
  };
  otaSize: number;
  warnings: string[];
}

/** Compact, JSON-safe summary of a parsed package (small enough for a small model to read). */
export function describeFwsc(pkg: FwscPackage): FwscSummary {
  const l = pkg.flashLayout;
  const files: FwscSummary['flash']['files'] = [];
  const areas = [...(l.appArea ? [l.appArea] : []), ...l.extraAreas];
  const all = [...(l.bootHead?.records ?? []), ...areas.flatMap((a) => a.records)];
  for (const r of all) {
    if (r.kind === 'file' && r.range) files.push({ name: r.name, start: r.range.start, length: r.size, crcOk: r.dataCrcOk });
  }
  const dirOk = all.every((r) => r.dataCrcOk !== false) && areas.every((a) => a.crcOk);
  return {
    identity: pkg.identity,
    size: pkg.size,
    chip: pkg.header.chip,
    allCrcOk: pkg.header.crcOk && pkg.header.listCrcOk && pkg.entries.every((e) => e.crcOk) && dirOk,
    entries: pkg.entries.map((e) => ({ name: e.name, type: e.type, length: e.length, crcOk: e.crcOk, encrypted: e.encrypted })),
    flash: {
      size: l.imageSize,
      recognized: l.recognized,
      chipKey: l.chipKey === null ? null : hx(l.chipKey),
      ubootStored: l.uboot?.stored ?? null,
      entry: l.appArea?.decoded ? hx(l.appArea.entry) : null,
      appArea: l.appArea?.decoded ? { start: l.appArea.start, end: l.appArea.end, crcOk: l.appArea.crcOk } : null,
      appImage: l.appImage ? { start: l.appImage.start, length: l.appImage.end - l.appImage.start, crcOk: l.appImage.crcOk } : null,
      files,
      regions: l.regions.filter((r) => r.kind !== 'file').map((r) => ({ name: r.name, start: r.start, end: r.end, outsideImage: r.outsideImage })),
    },
    otaSize: pkg.ota.length,
    warnings: pkg.warnings.slice(0, 12),
  };
}

/** One-paragraph text form of describeFwsc(). */
export function formatFwscSummary(s: FwscSummary): string {
  const lines = [
    `${s.identity || '(no identity)'} · ${s.size} bytes · chip ${s.chip} · CRCs ${s.allCrcOk ? 'all OK' : 'MISMATCH'}`,
    `entries: ${s.entries.map((e) => `${e.name}[type ${e.type}, ${e.length} B, ${e.crcOk ? 'ok' : 'BAD'}${e.encrypted ? ', ciphered' : ''}]`).join(' ')}`,
  ];
  if (s.flash.recognized) {
    lines.push(`flash.bin ${s.flash.size} B · chip key ${s.flash.chipKey ?? 'unknown'} · entry ${s.flash.entry ?? 'unknown'}`
      + (s.flash.appImage ? ` · app.bin @${hx(s.flash.appImage.start)} ${s.flash.appImage.length} B` : ''));
    lines.push(`regions: ${s.flash.regions.map((r) => `${r.name} ${hx(r.start)}-${hx(r.end)}${r.outsideImage ? '*' : ''}`).join(', ')}`);
  } else lines.push(`flash.bin ${s.flash.size} B · layout not recognised`);
  if (s.warnings.length) lines.push(`warnings: ${s.warnings.join(' | ')}`);
  return lines.join('\n');
}

/**
 * Whether a protected region of the hardware profile applies to one package's flash layout.
 *
 * Regions the profile gives for one firmware family only (their name says "… layout", e.g. the per-unit BTIF
 * sector of the stock layout at 0xE9000 versus FM1 Open V14 at 0x7B000) apply when the package's own flash
 * directory declares a region starting at the same address; when the package declares none at that address, they
 * do not apply. Regions without a layout qualifier (boot head, key_mac) always apply. Returns null when the flash
 * layout was not recognised, so nothing can be said.
 *
 * @param name  Profile region name, e.g. "BTIF (per-unit Bluetooth data), stock layout".
 * @param start Profile region start address in flash.
 * @param flash The package's flash summary (describeFwsc(pkg).flash).
 */
export function protectionApplies(name: string, start: number, flash: Pick<FwscSummary['flash'], 'recognized' | 'regions'>): boolean | null {
  if (!/\blayout\b/i.test(name)) return true;
  if (!flash.recognized) return null;
  return flash.regions.some((r) => r.start === start);
}

/** Hex dump rows for a byte range (UI hex preview). */
export function hexDump(bytes: Uint8Array, start = 0, length = 256, base = 0): Array<{ offset: number; hex: string; ascii: string }> {
  const rows: Array<{ offset: number; hex: string; ascii: string }> = [];
  const from = Math.max(0, Math.min(bytes.length, start));
  const end = Math.max(from, Math.min(bytes.length, from + Math.max(0, length)));
  for (let o = from; o < end; o += 16) {
    let hex = '';
    let ascii = '';
    for (let i = o; i < Math.min(end, o + 16); i++) {
      hex += (i > o ? ' ' : '') + HEX[bytes[i] >> 4] + HEX[bytes[i] & 15];
      ascii += bytes[i] >= 32 && bytes[i] <= 126 ? String.fromCharCode(bytes[i]) : '.';
    }
    rows.push({ offset: base + o, hex, ascii });
  }
  return rows;
}

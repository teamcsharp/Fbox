/**
 * Firmware image construction (pure TypeScript): everything between a linked ELF and a `.fwsc` package.
 *
 *   assembleXipImage        ELF -> app.bin for the community platform (text, then .ram_text and .data at their
 *                           load addresses)                — port of hugelton/felucca-bsp examples/hwtest/build.sh
 *   concatSections          ELF -> app image for the official SDK (.text .data .ram0_data .cache_ram_data)
 *                                                           — m-vave/fm1_open sdk/Build.ps1:239-243
 *   lz4BlockCompress        the loader's block packer      — port of charlesvestal/fm1-base tools/lz4blk.py (MPL-2.0)
 *   wrapLoader              loader image -> ota.bin        — port of fm1-base tools/build.py:908-925 `ldr_wrap` (MPL-2.0)
 *   buildCommunityFlash     flash.bin of the Felucca-family layout — port of felucca-bsp tools/fm1pkg.py (MPL-2.0)
 *   buildOfficialFlash      flash.bin of the FM1 Open layout       — port of fm1_open sdk/Package.cs (MIT)
 *
 * The UFW container and identity markers are written by `buildFwsc` from `@fm1box/hub` (the shared codec).
 * No GPL source was used: the Dinghy / Felucca copies of these tools are GPL-3.0, the files named above
 * carry the same logic under MPL-2.0 / MIT.
 */
import { crc16Xmodem, lfsrCipher } from '@fm1box/hub';
import { elfSection, elfSectionData, elfSymbol, type ElfFile } from './elf';

/**
 * Thrown when an image cannot be built. `code` is a stable machine-readable reason (e.g. `bad_entry`,
 * `app_too_large`, `bad_lz4`, `bad_resource`); `hint`, when present, suggests a fix.
 */
export class PackError extends Error {
  constructor(readonly code: string, message: string, readonly hint?: string) {
    super(message);
    this.name = 'PackError';
  }
}

/** FM-1 flash and memory constants shared by both layouts. Addresses and offsets in bytes. */
export const FM1 = {
  /** CPU address of app.bin offset 0; the boot loader jumps here. (felucca-bsp chip/crt0.S; fm1_open sdk/Package.cs:12) */
  APP_XIP: 0x02000120,
  /** Flash offset of the app area. */
  AREA: 0x4000,
  /** Offset of app.bin inside the app area. */
  APP_DATA: 0x120,
  CHIP_KEY: 0x980f,
  LOADER_LOAD: 0x01c0a800,
  LOADER_NAME: 'usb_hid_ota.bin',
  FLASH_BYTES: 0x100000,
  KEY_MAC: 0xff000,
} as const;

// ---------------------------------------------------------------------------------------------
// little helpers
// ---------------------------------------------------------------------------------------------

function putU16(b: Uint8Array, o: number, v: number): void { b[o] = v & 0xff; b[o + 1] = (v >>> 8) & 0xff; }
function putU32(b: Uint8Array, o: number, v: number): void { b[o] = v & 0xff; b[o + 1] = (v >>> 8) & 0xff; b[o + 2] = (v >>> 16) & 0xff; b[o + 3] = (v >>> 24) & 0xff; }
function ascii(s: string): Uint8Array { const b = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i) & 0xff; return b; }
function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
function hexBytes(s: string): Uint8Array { const b = new Uint8Array(s.length / 2); for (let i = 0; i < b.length; i++) b[i] = parseInt(s.slice(i * 2, i * 2 + 2), 16); return b; }
const roundUp = (n: number, a: number): number => Math.ceil(n / a) * a;

/**
 * One 32-byte JLFS directory record: crc16(body) | dataCrc u16 | address u32 | size u32 | attributes u16 | index u16 | name[16].
 * `name` as a string is 0-terminated and padded with 0xFF; as bytes it is the 16 raw bytes (name + packer fields).
 */
export function jlfsRecord(dataCrc: number, address: number, size: number, attributes: number, index: number, name: string | Uint8Array, pad = 0xff): Uint8Array {
  const r = new Uint8Array(32);
  putU16(r, 2, dataCrc); putU32(r, 4, address >>> 0); putU32(r, 8, size >>> 0); putU16(r, 12, attributes); putU16(r, 14, index);
  if (typeof name === 'string') {
    if (name.length > 15) throw new PackError('bad_record', `Directory name "${name}" is longer than 15 characters.`);
    r.fill(pad, 16, 32);
    r.set(ascii(name), 16);
    r[16 + name.length] = 0;
  } else {
    if (name.length !== 16) throw new PackError('bad_record', 'Raw directory name must be 16 bytes.');
    r.set(name, 16);
  }
  putU16(r, 0, crc16Xmodem(r, 2, 30));
  return r;
}

/** The 32-byte isd_config blob (+ CRC) that decodes to `key` (fm1pkg.py `key_blob`; Package.cs:79-83). */
export function chipKeyBlob(key: number): Uint8Array {
  const d = new Uint8Array(34);
  d.fill(0x10, 0, 16);
  for (let i = 0; i < 16; i++) d[16 + i] = d[15 - i] ^ ((key >> i) & 1 ? 0x00 : 0xff);
  putU16(d, 32, crc16Xmodem(d, 0, 32));
  return d;
}

/** SFC cipher: the LFSR cipher restarted every 32 bytes with `key ^ (regionOffset >> 2)`. */
function sfc(buf: Uint8Array, off: number, size: number, key: number): void {
  for (let i = 0; i < size; i += 32) lfsrCipher(buf, off + i, Math.min(32, size - i), (key ^ (i >> 2)) & 0xffff);
}

/** JieLi flash header defaults without the CRC (fm1pkg.py FLASH_HDR; identical to Package.cs:85-86). */
const FLASH_HDR = hexBytes('20022f104cc900f00f001010a4ff4e5d0b41e0cd781dc856417fb367cf9f');

// ---------------------------------------------------------------------------------------------
// ELF -> app image
// ---------------------------------------------------------------------------------------------

/** An app image built from an ELF, plus where each contributing section was placed in it. */
export interface XipImage {
  image: Uint8Array;
  /** Where each part sits in app.bin. */
  parts: Array<{ section: string; offset: number; size: number; loadAddress: number }>;
}

/**
 * app.bin of a community-platform firmware: `.text` first, then `.ram_text` at `_rt_load` and `.data` at
 * `_data_load` (crt0 copies both to RAM), gaps and the tail padded with 0xFF to a word boundary.
 * Same checks as the upstream scripts: `_start` at the XIP entry, word-aligned load addresses, no overlap.
 */
export function assembleXipImage(elf: ElfFile, xipBase: number = FM1.APP_XIP): XipImage {
  const start = elfSymbol(elf, '_start');
  if (!start || start.value !== xipBase) throw new PackError('bad_entry', `_start is at ${start ? '0x' + start.value.toString(16) : '(absent)'}, expected 0x${xipBase.toString(16)}.`, 'The first object on the link line must be crt0 and the linker script must place .text.crt0 first in XIP.');
  if (elf.entry !== xipBase) throw new PackError('bad_entry', `ELF entry point is 0x${elf.entry.toString(16)}, expected 0x${xipBase.toString(16)}.`);
  const text = elfSectionData(elf, '.text');
  if (text.length === 0) throw new PackError('no_text', 'The ELF has no .text section.');
  const chunks: Uint8Array[] = [text];
  let length = text.length;
  const parts: XipImage['parts'] = [{ section: '.text', offset: 0, size: text.length, loadAddress: xipBase }];
  const extra: Array<{ section: string; sym: string }> = [{ section: '.ram_text', sym: '_rt_load' }, { section: '.data', sym: '_data_load' }];
  const placed = extra.map((e) => ({ ...e, data: elfSectionData(elf, e.section), load: elfSymbol(elf, e.sym)?.value }))
    .filter((e) => e.data.length > 0);
  for (const e of placed) if (e.load === undefined) throw new PackError('no_load_symbol', `${e.section} has content but the linker script does not define ${e.sym}.`);
  placed.sort((a, b) => a.load! - b.load!);
  for (const e of placed) {
    const load = e.load!;
    if (load % 4) throw new PackError('unaligned_load', `${e.sym} 0x${load.toString(16)} is not word aligned.`);
    const at = load - xipBase;
    if (at < length) throw new PackError('overlap', `${e.sym} overlaps the image (offset ${at}, image already ${length} bytes).`);
    if (at > length) chunks.push(new Uint8Array(at - length).fill(0xff));
    chunks.push(e.data);
    parts.push({ section: e.section, offset: at, size: e.data.length, loadAddress: load });
    length = at + e.data.length;
  }
  if (length % 4) chunks.push(new Uint8Array(4 - (length % 4)).fill(0xff));
  return { image: concat(chunks), parts };
}

/** Sections concatenated in the given order (official SDK packaging). Missing sections contribute nothing. */
export function concatSections(elf: ElfFile, names: readonly string[]): XipImage {
  const chunks: Uint8Array[] = [];
  const parts: XipImage['parts'] = [];
  let o = 0;
  for (const n of names) {
    const d = elfSectionData(elf, n);
    const s = elfSection(elf, n);
    if (d.length === 0 || !s) continue;
    chunks.push(d);
    parts.push({ section: n, offset: o, size: d.length, loadAddress: s.addr });
    o += d.length;
  }
  return { image: concat(chunks), parts };
}

// ---------------------------------------------------------------------------------------------
// LZ4 block + loader wrapper
// ---------------------------------------------------------------------------------------------

function lenBytes(out: number[], n: number): void {
  while (n >= 255) { out.push(255); n -= 255; }
  out.push(n);
}

/**
 * Minimal LZ4 block compressor, bit-compatible with fm1-base `tools/lz4blk.py` (greedy, one candidate per
 * 4-byte key, min match 4, last 5 bytes literal, last match starts >= 12 bytes before the end), so a loader
 * packed here is byte-identical to one packed by the upstream build.
 */
export function lz4BlockCompress(src: Uint8Array): Uint8Array {
  const n = src.length;
  const out: number[] = [];
  const table = new Map<number, number>();
  let anchor = 0, i = 0;
  const limit = n - 12;
  const emitLiterals = (from: number, to: number): void => { for (let k = from; k < to; k++) out.push(src[k]); };
  while (i < limit) {
    const key = (src[i] | (src[i + 1] << 8) | (src[i + 2] << 16) | (src[i + 3] << 24)) >>> 0;
    const cand = table.get(key);
    table.set(key, i);
    if (cand === undefined || i - cand > 65535) { i++; continue; }
    let mlen = 4;
    while (i + mlen < n - 5 && src[cand + mlen] === src[i + mlen]) mlen++;
    const lit = i - anchor;
    out.push((Math.min(lit, 15) << 4) | Math.min(mlen - 4, 15));
    if (lit >= 15) lenBytes(out, lit - 15);
    emitLiterals(anchor, i);
    const off = i - cand;
    out.push(off & 0xff, off >> 8);
    if (mlen - 4 >= 15) lenBytes(out, mlen - 4 - 15);
    i += mlen;
    anchor = i;
  }
  const lit = n - anchor;
  out.push(Math.min(lit, 15) << 4);
  if (lit >= 15) lenBytes(out, lit - 15);
  emitLiterals(anchor, n);
  return Uint8Array.from(out);
}

/**
 * Decodes one raw LZ4 block (no frame header). Used to verify `lz4BlockCompress` output round-trips.
 * Throws `PackError` `bad_lz4` on a zero or out-of-range match offset.
 */
export function lz4BlockDecompress(blk: Uint8Array): Uint8Array {
  const out: number[] = [];
  let i = 0;
  while (i < blk.length) {
    const tok = blk[i++];
    let ll = tok >> 4;
    if (ll === 15) for (;;) { const b = blk[i++]; ll += b; if (b !== 255) break; }
    for (let k = 0; k < ll; k++) out.push(blk[i++]);
    if (i >= blk.length) break;
    const off = blk[i] | (blk[i + 1] << 8);
    i += 2;
    let ml = tok & 15;
    if (ml === 15) for (;;) { const b = blk[i++]; ml += b; if (b !== 255) break; }
    ml += 4;
    if (off === 0 || off > out.length) throw new PackError('bad_lz4', 'LZ4 block has an invalid match offset.');
    for (let k = 0; k < ml; k++) out.push(out[out.length - off]);
  }
  return Uint8Array.from(out);
}

function loaderHead(dataCrc: number, a: number, b: number, attr: number, name: string): Uint8Array {
  const r = new Uint8Array(32);
  putU16(r, 2, dataCrc); putU32(r, 4, a >>> 0); putU32(r, 8, b >>> 0); r[12] = attr;
  r.set(ascii(name), 16); // zero padded
  putU16(r, 0, crc16Xmodem(r, 2, 30));
  return r;
}

/**
 * ota.bin = outer JLFS head + inner head (load address) + blocks `[clen u32][dlen u32][LZ4 block]`,
 * 4096 input bytes per block. The boot loader looks for the name `usb_hid_ota.bin`.
 */
export function wrapLoader(image: Uint8Array, loadAddress: number = FM1.LOADER_LOAD, name: string = FM1.LOADER_NAME): Uint8Array {
  if (image.length === 0 || image.length > 0x14000) throw new PackError('bad_loader', `Loader image is ${image.length} bytes; it must be 1..81920.`);
  const blocks: Uint8Array[] = [];
  for (let i = 0; i < image.length; i += 4096) {
    const raw = image.subarray(i, i + 4096);
    const c = lz4BlockCompress(raw);
    const back = lz4BlockDecompress(c);
    if (c.length > 4096 || back.length !== raw.length || back.some((v, k) => v !== raw[k])) {
      throw new PackError('bad_loader', `Loader block ${i / 4096} does not compress below 4096 bytes.`);
    }
    const h = new Uint8Array(8);
    putU32(h, 0, c.length); putU32(h, 4, raw.length);
    blocks.push(h, c);
  }
  const inner = loaderHead(crc16Xmodem(image), image.length, loadAddress, 0, name);
  const body = concat([inner, ...blocks]);
  return concat([loaderHead(crc16Xmodem(body), 0x20, body.length, 0x41, name), body]);
}

// ---------------------------------------------------------------------------------------------
// Flash image: community (Felucca-family) layout
// ---------------------------------------------------------------------------------------------

/** Vendor binaries stored verbatim in a community-layout flash image (`buildCommunityFlash`). */
export interface PackResources {
  /** JieLi SPL as shipped in the AC79 SDK (stored verbatim). */
  uboot: Uint8Array;
  cfgTool: Uint8Array;
  eqCfg: Uint8Array;
}

/** Sizes and keys that parameterise the community (Felucca-family) flash layout. Sizes in bytes. */
export interface CommunityLayout {
  /** Bytes reserved for app.bin (padded with 0xFF). */
  appSlot: number;
  /** flash.bin length = end of what the update loader writes. */
  flashSize: number;
  key: number;
  /** Text after the key blob in isd_config.ini. */
  isdTag: string;
}
/** FM-1 layout of felucca-bsp tools/fm1pkg.py:30-32 (identical to the stock V15 app slot). */
export const COMMUNITY_FM1: CommunityLayout = { appSlot: 0x8dfbc, flashSize: 0x93000, key: FM1.CHIP_KEY, isdTag: '[FELUCCA]\r\n' };

/** A built flash.bin plus the region map it declares and how much of the app slot is used. */
export interface FlashBuild {
  /** flash.bin exactly as stored in the package / on the chip. */
  flashRaw: Uint8Array;
  /** What the image declares, for manifests and the flash map (all values come from the code above, none are guesses). */
  regions: Array<{ name: string; start: number; end: number; kind: 'boot-head' | 'app' | 'storage' | 'reserved'; inImage: boolean }>;
  appBytes: number;
  appSlot: number;
}

/**
 * Builds flash.bin in the Felucca-family layout (port of felucca-bsp tools/fm1pkg.py): encrypted boot head with
 * uboot.boot and isd_config.ini, then the SFC-encrypted app area (app.bin padded to `appSlot`, cfg_tool.bin, cfg).
 * Throws `PackError` (`empty_app`, `app_too_large`, `head_overflow`, `area_overflow`).
 */
export function buildCommunityFlash(app: Uint8Array, res: PackResources, layout: CommunityLayout = COMMUNITY_FM1): FlashBuild {
  if (app.length === 0) throw new PackError('empty_app', 'The app image is empty.');
  if (app.length > layout.appSlot) throw new PackError('app_too_large', `The app image is ${app.length} bytes; the slot is ${layout.appSlot} bytes.`, `Remove ${app.length - layout.appSlot} bytes of code or data (build.map shows the largest contributors).`);
  const f = new Uint8Array(layout.flashSize).fill(0xff);
  // ---- head
  const splOff = 0xa0;
  const isd = concat([chipKeyBlob(layout.key), ascii(layout.isdTag)]);
  const isdOff = splOff + res.uboot.length;
  if (isdOff + isd.length > FM1.AREA) throw new PackError('head_overflow', 'uboot.boot and isd_config.ini do not fit below the app area.');
  f.set(res.uboot, splOff);
  f.set(isd, isdOff);
  const hdr = new Uint8Array(32);
  hdr.set(FLASH_HDR, 2);
  putU16(hdr, 0, crc16Xmodem(FLASH_HDR));
  const head = concat([
    hdr,
    jlfsRecord(crc16Xmodem(res.uboot), splOff, res.uboot.length, 0x0000, 0, 'uboot.boot'),
    jlfsRecord(crc16Xmodem(isd), isdOff, isd.length, 0x8002, 0, 'isd_config.ini'),
    jlfsRecord(0xffff, FM1.AREA, 0xffffffff, 0xff81, 0, 'app_dir_head'),
    jlfsRecord(0xffff, FM1.KEY_MAC, 0x1000, 0x0112, 0xffff, 'key_mac'),
  ]);
  for (let o = 0; o < head.length; o += 32) lfsrCipher(head, o, 32, 0xffff);
  f.set(head, 0);
  // ---- app area (plain first, then SFC)
  const blk = FM1.APP_DATA + layout.appSlot + res.cfgTool.length;
  const area = new Uint8Array(blk).fill(0xff);
  const padded = new Uint8Array(layout.appSlot).fill(0xff);
  padded.set(app);
  area.set(padded, FM1.APP_DATA);
  area.set(res.cfgTool, FM1.APP_DATA + layout.appSlot);
  const ents = concat([
    jlfsRecord(crc16Xmodem(padded), FM1.APP_DATA, layout.appSlot, 0xff82, 0, 'app.bin'),
    jlfsRecord(crc16Xmodem(res.cfgTool), FM1.APP_DATA + layout.appSlot, res.cfgTool.length, 0xff82, 0, 'cfg_tool.bin'),
    // region descriptors; the bytes after the names are SDK packer fields (VM size, "CODE", "AUTO")
    jlfsRecord(0xffff, 0x93000, 352256, 0x8012, 0, hexBytes('564d00ffffffffffffffffff00800000')),
    jlfsRecord(0xffff, 0, layout.flashSize, 0x8292, 0, hexBytes('5052435400ffffffffffffff434f4445')),
    jlfsRecord(0xffff, 0xe9000, 0x1000, 0x8092, 0, hexBytes('4254494600ffffffffffffff4155544f')),
    jlfsRecord(0xffff, 0xea000, 0x12000, 0x8192, 1, 'USR'),
  ]);
  area.set(ents, 32);
  area.set(jlfsRecord(crc16Xmodem(area, 32, blk - 32), FM1.APP_XIP, blk, 0xff83, 0, 'app_area_head'), 0);
  // nested cfg directory right after the block: SDK default EQ table
  const eqE = jlfsRecord(crc16Xmodem(res.eqCfg), 0x40, res.eqCfg.length, 0xff82, 1, 'eq_cfg_hw.bin');
  const cfgBody = concat([eqE, res.eqCfg]);
  const cfg = concat([jlfsRecord(crc16Xmodem(cfgBody), 0x20, 0x20 + cfgBody.length, 0xff83, 1, 'cfg'), cfgBody]);
  const region = concat([area, cfg]);
  sfc(region, 0, region.length, layout.key);
  if (FM1.AREA + region.length > layout.flashSize) throw new PackError('area_overflow', `The app area ends at 0x${(FM1.AREA + region.length).toString(16)}, past 0x${layout.flashSize.toString(16)}.`);
  f.set(region, FM1.AREA);
  return {
    flashRaw: f, appBytes: app.length, appSlot: layout.appSlot,
    regions: [
      { name: 'boot head (flash header, directory, uboot.boot, isd_config.ini)', start: 0, end: FM1.AREA, kind: 'boot-head', inImage: true },
      { name: 'app area (directory, app.bin, cfg_tool.bin, cfg)', start: FM1.AREA, end: layout.flashSize, kind: 'app', inImage: true },
      { name: 'VM', start: 0x93000, end: 0x93000 + 352256, kind: 'storage', inImage: false },
      { name: 'BTIF', start: 0xe9000, end: 0xea000, kind: 'reserved', inImage: false },
      { name: 'USR', start: 0xea000, end: 0xfc000, kind: 'storage', inImage: false },
      { name: 'key_mac', start: FM1.KEY_MAC, end: FM1.FLASH_BYTES, kind: 'reserved', inImage: false },
    ],
  };
}

// ---------------------------------------------------------------------------------------------
// Flash image: official FM1 Open layout (Package.cs)
// ---------------------------------------------------------------------------------------------

/**
 * Constants of the official FM1 Open layout (m-vave/fm1_open sdk/Package.cs): flash limit, USER/BTIF sizes,
 * minimum VM size and the exact byte lengths required of the vendor resources.
 */
export const OFFICIAL = { FLASH_LIMIT: 0xff000, USER_SIZE: 536576, BT_SIZE: 4096, MIN_VM: 32768, UBOOT_BYTES: 14488, BOOT_CONFIG_BYTES: 721, CFG_TOOL_BYTES: 383 } as const;
/** Largest app image Package.cs accepts (line 141). */
export const OFFICIAL_MAX_APP = OFFICIAL.FLASH_LIMIT - OFFICIAL.USER_SIZE - OFFICIAL.BT_SIZE - OFFICIAL.MIN_VM - FM1.AREA - FM1.APP_DATA - 383 - 64;

/** Vendor binaries for the official layout; their sizes must match `OFFICIAL.*_BYTES`. */
export interface OfficialResources { uboot: Uint8Array; bootConfig: Uint8Array; cfgTool: Uint8Array }
/** `FlashBuild` of the official layout, with the report values Package.cs prints. */
export interface OfficialFlashBuild extends FlashBuild {
  /** The values Package.cs returns as its report (Package.cs:147-153). */
  report: Record<string, number | boolean | string>;
}

function encodeBoot(plain: Uint8Array): Uint8Array {
  const result = plain.slice();
  const banks = plain[0] | (plain[1] << 8);
  if (banks < 1 || banks > plain.length / 16) throw new PackError('bad_boot', 'Invalid boot directory.');
  let previousEnd = banks * 16;
  for (let i = 0; i < banks; i++) {
    const h = i * 16;
    const length = plain[h + 2] | (plain[h + 3] << 8);
    const start = (plain[h + 8] | (plain[h + 9] << 8) | (plain[h + 10] << 16) | (plain[h + 11] << 24)) | 0;
    if (length === 0 || start < previousEnd || start > plain.length - length
      || crc16Xmodem(plain, h, 14) !== (plain[h + 14] | (plain[h + 15] << 8))
      || crc16Xmodem(plain, start, length) !== (plain[h + 12] | (plain[h + 13] << 8))) throw new PackError('bad_boot', 'Invalid boot bank.');
    lfsrCipher(result, h, 16, 0xffff);
    lfsrCipher(result, start, length, 0xffff);
    previousEnd = start + length;
  }
  return result;
}

function officialRecord(name: string, crc: number, address: number, size: number, attributes: number, last: number, extra: number | null): Uint8Array {
  const r = jlfsRecord(crc, address, size, attributes, last, name);
  if (extra !== null) { putU32(r, 28, extra >>> 0); putU16(r, 0, crc16Xmodem(r, 2, 30)); }
  return r;
}

/**
 * Builds flash.bin in the FM1 Open layout (port of m-vave/fm1_open sdk/Package.cs): boot head, encoded
 * uboot.boot, isd_config.ini, then the SFC-encrypted app area, rounded up to 4096 bytes. VM space is whatever
 * remains below BTIF/USER. Throws `PackError` (`bad_resource`, `app_too_large`, `no_vm_space`, `bad_boot`).
 */
export function buildOfficialFlash(app: Uint8Array, res: OfficialResources): OfficialFlashBuild {
  if (res.uboot.length !== OFFICIAL.UBOOT_BYTES || res.bootConfig.length !== OFFICIAL.BOOT_CONFIG_BYTES || res.cfgTool.length !== OFFICIAL.CFG_TOOL_BYTES) {
    throw new PackError('bad_resource', 'Unexpected FM1 resource size (uboot.boot 14488, boot-config.bin 721, cfg_tool.bin 383 bytes are required).');
  }
  if (app.length === 0 || app.length > OFFICIAL_MAX_APP) throw new PackError('app_too_large', `Application is ${app.length} bytes; the FM1 Open layout takes at most ${OFFICIAL_MAX_APP}.`);
  const { FLASH_LIMIT, USER_SIZE, BT_SIZE, MIN_VM } = OFFICIAL;
  const end = roundUp(FM1.AREA + FM1.APP_DATA + app.length + 383 + 64, 4096);
  const userAt = FLASH_LIMIT - USER_SIZE, vmEnd = userAt - BT_SIZE;
  if (end > vmEnd - MIN_VM) throw new PackError('no_vm_space', 'Insufficient FM1 settings space.');
  const image = new Uint8Array(end).fill(0xff);
  const settings = new Uint8Array(34 + res.bootConfig.length);
  settings.set(chipKeyBlob(FM1.CHIP_KEY));
  settings.set(res.bootConfig, 34);
  image.fill(0, 0, 2);
  image.set(FLASH_HDR, 2);
  putU16(image, 0, crc16Xmodem(image, 2, 30));
  const configAt = 160 + res.uboot.length;
  image.set(officialRecord('uboot.boot', crc16Xmodem(res.uboot), 160, res.uboot.length, 0, 0, null), 32);
  image.set(officialRecord('isd_config.ini', crc16Xmodem(settings), configAt, settings.length, 0x8002, 0, null), 64);
  image.set(officialRecord('app_dir_head', 0xffff, FM1.AREA, 0xffffffff, 0xff81, 0, null), 96);
  image.set(officialRecord('key_mac', 0xffff, FLASH_LIMIT, 4096, 0x0112, 0xffff, null), 128);
  for (let p = 0; p < 160; p += 32) lfsrCipher(image, p, 32, 0xffff);
  image.set(encodeBoot(res.uboot), 160);
  image.set(settings, configAt);
  const payloadSize = FM1.APP_DATA + app.length + res.cfgTool.length;
  const A = FM1.AREA;
  image.set(app, A + FM1.APP_DATA);
  image.set(res.cfgTool, A + FM1.APP_DATA + app.length);
  image.set(officialRecord('app.bin', crc16Xmodem(app), FM1.APP_DATA, app.length, 0xff82, 0, null), A + 32);
  image.set(officialRecord('cfg_tool.bin', crc16Xmodem(res.cfgTool), FM1.APP_DATA + app.length, res.cfgTool.length, 0xff82, 0, null), A + 64);
  image.set(officialRecord('VM', 0xffff, end, vmEnd - end, 0x8112, 0, MIN_VM), A + 96);
  image.set(officialRecord('PRCT', 0xffff, 0, end, 0x8292, 0, 0x45444f43), A + 128);
  image.set(officialRecord('BTIF', 0xffff, vmEnd, BT_SIZE, 0x8192, 1, 0x4f545541), A + 160);
  image.set(officialRecord('app_area_head', crc16Xmodem(image, A + 32, payloadSize - 32), FM1.APP_XIP, payloadSize, 0xff83, 0, null), A);
  const reserved = A + payloadSize;
  image.set(officialRecord('USER', 0xffff, FLASH_LIMIT - USER_SIZE, USER_SIZE, 0x8192, 1, 0x4f545541), reserved + 32);
  image.set(officialRecord('EXT_RESERVED', crc16Xmodem(image, reserved + 32, 32), 32, 64, 0xff93, 1, null), reserved);
  sfc(image.subarray(A), 0, payloadSize + 64, FM1.CHIP_KEY);
  return {
    flashRaw: image, appBytes: app.length, appSlot: OFFICIAL_MAX_APP,
    regions: [
      { name: 'boot head (flash header, directory, uboot.boot, isd_config.ini)', start: 0, end: A, kind: 'boot-head', inImage: true },
      { name: 'app area (directory, app.bin, cfg_tool.bin)', start: A, end, kind: 'app', inImage: true },
      { name: 'VM', start: end, end: vmEnd, kind: 'storage', inImage: false },
      { name: 'BTIF', start: vmEnd, end: userAt, kind: 'reserved', inImage: false },
      { name: 'USER', start: userAt, end: FLASH_LIMIT, kind: 'storage', inImage: false },
      { name: 'key_mac', start: FLASH_LIMIT, end: FM1.FLASH_BYTES, kind: 'reserved', inImage: false },
    ],
    report: {
      flash_bytes: 1048576, board_access: false, fits: true, packager: 'source', FLASH_BIN_SIZE: end, FLASH_NEED_SIZE: FLASH_LIMIT,
      VM_START_ADDR: end, VM_END_ADDR: vmEnd, VM_REAL_SIZE: vmEnd - end, BTIF_RESERVED_START: vmEnd, BTIF_RESERVED_END: userAt,
      USER_RESERVED_START: userAt, USER_RESERVED_END: FLASH_LIMIT, vm_minimum_bytes: MIN_VM, vm_extra_gap_bytes: vmEnd - end - MIN_VM,
      btif_bytes: BT_SIZE, user_bytes: USER_SIZE,
    },
  };
}

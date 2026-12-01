/**
 * Synthetic firmware packages for the simulated device, tests and in-app rehearsal (pure).
 *
 * They are structurally valid `.fwsc` packages (flash header, boot directory, uboot.boot bank, isd_config.ini with
 * a chip-key blob, app area with directory — every CRC correct, so the hub codec recognises the layout), but the
 * "code" inside is pseudo-random filler. They contain NO vendor bytes and must never be sent to hardware: the
 * identity carries the marker `SIM` and `isSyntheticIdentity()` is checked by the hardware flash path.
 */
import { buildFwsc, crc16Xmodem } from '@fm1box/hub';
import { FELUCCA_LOADER_MARK, SIM_VENDOR_LIKE_MARK } from './package';

export type SyntheticLayout = 'stock' | 'open';
export type SyntheticLoader = 'vendor-like' | 'felucca-family' | 'unknown';

export interface SyntheticFirmwareOptions {
  /** Package identity, e.g. "FM-1_SIM015". Must contain "SIM". */
  identity: string;
  /** Changes the filler bytes (two seeds = two different firmware images). */
  seed?: number;
  /** flash.bin size; a multiple of 4096, at least 0x8000. Small images keep tests fast. */
  flashBytes?: number;
  layout?: SyntheticLayout;
  loader?: SyntheticLoader;
  /** 16-bit chip key encoded into isd_config.ini (the public FM-1 key by default). */
  chipKey?: number;
  /** Different seed for the boot head only: a package whose bootloader differs from another one's. */
  bootSeed?: number;
}

export const SYNTHETIC_MARK = 'SIM';
export function isSyntheticIdentity(identity: string | null | undefined): boolean {
  return !!identity && identity.includes(SYNTHETIC_MARK);
}

function prng(seed: number): () => number {
  let s = (seed >>> 0) || 0x9e3779b9;
  return () => {
    s ^= s << 13; s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5; s >>>= 0;
    return s & 0xff;
  };
}
const putU16 = (b: Uint8Array, o: number, v: number): void => { b[o] = v & 0xff; b[o + 1] = (v >>> 8) & 0xff; };
const putU32 = (b: Uint8Array, o: number, v: number): void => { putU16(b, o, v & 0xffff); putU16(b, o + 2, (v >>> 16) & 0xffff); };
function putName(b: Uint8Array, o: number, name: string): void {
  b.fill(0xff, o, o + 16);
  for (let i = 0; i < Math.min(15, name.length); i++) b[o + i] = name.charCodeAt(i);
  b[o + Math.min(15, name.length)] = 0;
}
/** One 32-byte directory record: head CRC, data CRC, address, size, attributes, last flag, name. */
function putRecord(b: Uint8Array, at: number, r: { name: string; dataCrc: number; address: number; size: number; attributes: number; last: boolean }): void {
  putU16(b, at + 2, r.dataCrc);
  putU32(b, at + 4, r.address);
  putU32(b, at + 8, r.size);
  putU16(b, at + 12, r.attributes);
  putU16(b, at + 14, r.last ? 1 : 0);
  putName(b, at + 16, r.name);
  putU16(b, at, crc16Xmodem(b, at + 2, 30));
}

/** A 32-byte isd_config blob that `deriveChipKey` (hub codec) turns into `key`. */
export function chipKeyBlob(key: number): Uint8Array {
  const blob = new Uint8Array(32).fill(8); // bytes 0..15 sum to 0x80
  for (let i = 0; i < 16; i++) blob[16 + i] = (key >> i) & 1 ? 8 : 0xf7; // (blob[16+i] ^ blob[15-i]) < 0x80 <=> bit i set
  return blob;
}

const BOOT_HEAD = 0x4000;
const APP_ENTRY = 0x02000120;

/** The plaintext flash image (boot head + app area) of a synthetic firmware. */
export function buildSyntheticFlash(o: SyntheticFirmwareOptions): Uint8Array {
  const n = o.flashBytes ?? 0x10000;
  if (n % 4096 !== 0 || n < 0x8000) throw new Error('Synthetic flash size must be a multiple of 4096 and at least 0x8000.');
  const seed = o.seed ?? 1;
  const layout = o.layout ?? 'stock';
  const flash = new Uint8Array(n).fill(0xff);
  const bootRand = prng((o.bootSeed ?? 0x51) * 2654435761);

  // flash header (32 bytes): "0.01" at +4 and the board name at +16, as the stock firmware checks them
  // (fm1-dev wiki Update-Protocol-and-Installers.md:79-82)
  flash.fill(0, 0, 32);
  flash.set([0x30, 0x2e, 0x30, 0x31], 4);
  for (let i = 0; i < 12; i++) flash[16 + i] = 'AC791N_STORY'.charCodeAt(i);
  flash[2] = 0x10;
  putU16(flash, 0, crc16Xmodem(flash, 2, 30));

  // uboot.boot at 0xA0: one bank, loaded at 0x01C02000 (felucca-bsp/chip/ota.c:281-300 describes the container)
  const ubootAt = 0xa0;
  const body = 0x400;
  const ubootSize = 16 + body;
  for (let i = 0; i < body; i++) flash[ubootAt + 16 + i] = bootRand();
  putU16(flash, ubootAt, 1);
  putU16(flash, ubootAt + 2, body);
  putU32(flash, ubootAt + 4, 0x01c02000);
  putU32(flash, ubootAt + 8, 16);
  putU16(flash, ubootAt + 12, crc16Xmodem(flash, ubootAt + 16, body));
  putU16(flash, ubootAt + 14, crc16Xmodem(flash, ubootAt, 14));

  // isd_config.ini: chip-key blob + CRC, then filler
  const isdAt = ubootAt + ubootSize;
  const isdSize = 64;
  flash.fill(0, isdAt, isdAt + isdSize);
  flash.set(chipKeyBlob(o.chipKey ?? 0x980f), isdAt);
  putU16(flash, isdAt + 32, crc16Xmodem(flash, isdAt, 32));

  // boot directory: four records, so the first file starts right behind it at 0xA0
  putRecord(flash, 32, { name: 'uboot.boot', dataCrc: crc16Xmodem(flash, ubootAt, ubootSize), address: ubootAt, size: ubootSize, attributes: 0x02, last: false });
  putRecord(flash, 64, { name: 'isd_config.ini', dataCrc: crc16Xmodem(flash, isdAt, isdSize), address: isdAt, size: isdSize, attributes: 0x02, last: false });
  putRecord(flash, 96, { name: 'app_dir_head', dataCrc: 0xffff, address: BOOT_HEAD, size: 0xffffffff, attributes: 0x81, last: false });
  putRecord(flash, 128, { name: 'key_mac', dataCrc: 0xffff, address: 0xff000, size: 0x1000, attributes: 0x12, last: true });

  // app area: head + directory (app.bin, then the regions of the chosen layout) + filler "code"
  const area = BOOT_HEAD;
  const areaSize = n - area;
  const rand = prng(seed * 2246822519 + 7);
  const appRel = 0x120;
  const appSize = areaSize - appRel - 64;
  for (let i = 0; i < appSize; i++) flash[area + appRel + i] = rand();
  // the identity string is in the app, as in real firmware (informational; the device answers it over MIDI)
  for (let i = 0; i < o.identity.length; i++) flash[area + appRel + 64 + i] = o.identity.charCodeAt(i);
  const regions = layout === 'stock'
    ? [{ name: 'VM', address: 0x93000, size: 0x56000 }, { name: 'BTIF', address: 0xe9000, size: 0x1000 }, { name: 'USR', address: 0xea000, size: 0x12000 }]
    : [{ name: 'VM', address: 0x73000, size: 0x8000 }, { name: 'BTIF', address: 0x7b000, size: 0x1000 }, { name: 'USER', address: 0x7c000, size: 0x83000 }];
  putRecord(flash, area + 32, { name: 'app.bin', dataCrc: crc16Xmodem(flash, area + appRel, appSize), address: appRel, size: appSize, attributes: 0x82, last: false });
  regions.forEach((r, i) => putRecord(flash, area + 64 + i * 32, { name: r.name, dataCrc: 0xffff, address: r.address, size: r.size, attributes: 0x12, last: i === regions.length - 1 }));
  flash.fill(0xff, area + 64 + regions.length * 32, area + appRel);
  putU16(flash, area + 2, crc16Xmodem(flash, area + 32, areaSize - 32));
  putU32(flash, area + 4, APP_ENTRY);
  putU32(flash, area + 8, areaSize);
  putU16(flash, area + 12, 0x81);
  putU16(flash, area + 14, 0);
  putName(flash, area + 16, 'app_area_head');
  putU16(flash, area, crc16Xmodem(flash, area + 2, 30));
  return flash;
}

/** A stand-in update loader: filler bytes, with the Felucca loader mark when asked for. */
export function buildSyntheticLoader(kind: SyntheticLoader, seed = 3): Uint8Array {
  const size = kind === 'felucca-family' ? 6001 : 4001; // not a multiple of 512: the last block is a partial one, like the stock loader's 481-byte tail
  const ota = new Uint8Array(size);
  const rand = prng(seed * 40503 + (kind === 'vendor-like' ? 1 : 2));
  for (let i = 0; i < size; i++) ota[i] = rand();
  const tag = kind === 'felucca-family' ? FELUCCA_LOADER_MARK : kind === 'vendor-like' ? SIM_VENDOR_LIKE_MARK : 'SIM-UNKNOWN-LOADER';
  for (let i = 0; i < tag.length; i++) ota[0x48 + i] = tag.charCodeAt(i);
  return ota;
}

export interface SyntheticFirmware {
  identity: string;
  fwsc: Uint8Array;
  flashPlain: Uint8Array;
  ota: Uint8Array;
  layout: SyntheticLayout;
  loader: SyntheticLoader;
}

/** Build a complete synthetic `.fwsc`. */
export function buildSyntheticFirmware(o: SyntheticFirmwareOptions): SyntheticFirmware {
  if (!isSyntheticIdentity(o.identity)) throw new Error(`Synthetic identities must contain "${SYNTHETIC_MARK}" so they can never be mistaken for real firmware.`);
  const flashPlain = buildSyntheticFlash(o);
  const loader = o.loader ?? 'vendor-like';
  const ota = buildSyntheticLoader(loader, o.seed ?? 1);
  const fwsc = buildFwsc({ flash: flashPlain, ota, identity: o.identity });
  return { identity: o.identity, fwsc, flashPlain, ota, layout: o.layout ?? 'stock', loader };
}

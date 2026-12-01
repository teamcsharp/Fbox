/**
 * What a `.fwsc` package will do to a device, as far as that can be known on the host (pure).
 *
 * The host never chooses what gets written: the package's own update loader (`ota.bin`) does
 * ("The bundled vendor loader controls the Flash layout" — WebUpdate.js:4). So the write span is derived from
 * which loader the package carries, with the evidence level stated.
 */
import { FwscError, describeFwsc, parseFwsc, type FwscPackage } from '@fm1box/hub';
import type { HardwareProfile } from '@fm1box/project-model';
import { sha256Hex } from './sha256';
import { KNOWN_FLASH_PARTS, PRODUCT_FM1, ROM_MODE_USB, classifyIdentityText, type FirmwareFamily } from './identity';

// ---------------------------------------------------------------------------------------------
// Hardware facts the gates need
// ---------------------------------------------------------------------------------------------

export interface ProtectedRegion {
  name: string;
  start: number;
  end: number;
  /** 'boot-head' may be rewritten only in full-restore mode; 'per-unit' data is never written. */
  kind: 'boot-head' | 'per-unit';
  evidence: string;
}

export interface BridgeHardwareFacts {
  profileId: string;
  product: string;
  chip: string;
  flashBytes: number | null;
  sectorBytes: number;
  /** End of the boot head (start of the app area). */
  bootHeadEnd: number | null;
  protectedRegions: ProtectedRegion[];
  /** Raw user storage partition of the FM1 Open layout (projects, samples, DX7 banks). */
  userStorage: { start: number; end: number } | null;
  knownFlashParts: Readonly<Record<number, string>>;
  usb: { normal: { vid: number; pid: number } | null; update: { vid: number; pid: number } | null; rom: { vid: number; pid: number } };
  /** Facts taken from bridge-local constants because the profile schema has no field for them. */
  localFacts: string[];
}

/**
 * Read the gate-relevant facts from a HardwareProfile. Unknown values stay null — a null flash size makes the
 * layout gate `unknown`, which blocks flashing.
 */
export function hardwareFacts(profile: HardwareProfile): BridgeHardwareFacts {
  const flashBytes = profile.memory.flashPhysicalBytes.value;
  const protectedRegions: ProtectedRegion[] = [];
  let bootHeadEnd: number | null = null;
  let userStorage: BridgeHardwareFacts['userStorage'] = null;
  for (const r of profile.memory.regions) {
    if (r.start == null || r.size == null) continue;
    if (r.kind === 'storage') userStorage = { start: r.start, end: r.start + r.size };
    if (!r.protected || r.kind === 'ram') continue;
    const bootHead = r.start === 0;
    if (bootHead) bootHeadEnd = r.size;
    protectedRegions.push({ name: r.name, start: r.start, end: r.start + r.size, kind: bootHead ? 'boot-head' : 'per-unit', evidence: r.evidence ?? '' });
  }
  return {
    profileId: profile.id,
    product: PRODUCT_FM1,
    chip: 'AC791N',
    flashBytes,
    sectorBytes: 4096,
    bootHeadEnd,
    protectedRegions,
    userStorage,
    knownFlashParts: KNOWN_FLASH_PARTS,
    usb: { normal: profile.usb.normal.value, update: profile.usb.update.value, rom: { ...ROM_MODE_USB } },
    localFacts: [
      'product name "FM-1" and chip name "AC791N": package format constants (hub codec), not profile fields',
      'flash JEDEC ids 0x856014 / 0xB36014: Quixotic7__MvaveFM1Unbricker/fm1_unbrick.py:96-98 (the profile has no structured field)',
      'mask-ROM USB id 4C4A:8057: fm1_unbrick.py:110-112 (the profile carries it only as a note)',
    ],
  };
}

// ---------------------------------------------------------------------------------------------
// Package facts
// ---------------------------------------------------------------------------------------------

/** SHA-256 of M-VAVE's update loader, byte-identical in every official package [WebUpdate.js:148]. */
export const VENDOR_LOADER_SHA256 = 'ef1f2db89b011fa53e71df363f0122de0ea896618c53fb53e8da676322004541';
/** Felucca-family loaders carry this mark among their first literals [felucca-bsp/chip/ota.c:404] [fm1_install.py:35]. */
export const FELUCCA_LOADER_MARK = 'FELUCCA-LOADER-1';
/**
 * Mark of the synthetic stand-in for M-VAVE's loader (synthetic.ts). A synthetic package (identity with "SIM", never
 * flashable to hardware) carrying it plays the role of M-VAVE's loader on the simulated device.
 */
export const SIM_VENDOR_LIKE_MARK = 'SIM-VENDOR-LIKE-LOADER';
/** Stock V15 package, hash-pinned by the official SDK [WebUpdate.js:140] [m-vave__fm1_open/sdk/Build.ps1:438]. */
export const STOCK_V15_SHA256 = 'db1642b2b6fa5c2cccb11ffd13878068bb28601678d3644049f99dc40e7edb8a';

export type LoaderKind = 'vendor' | 'felucca-family' | 'unknown';

export interface WriteSpan {
  start: number;
  end: number;
  /** How well the span is known. */
  basis: 'observed' | 'source' | 'assumed';
  detail: string;
}

export interface PackageRegion {
  name: string;
  start: number;
  end: number;
}

export interface PackageFacts {
  ok: true;
  sha256: string;
  size: number;
  identity: string;
  product: string | null;
  version: string | null;
  family: FirmwareFamily;
  chip: string;
  allCrcOk: boolean;
  warnings: string[];
  flashBytes: number;
  loaderBytes: number;
  loaderSha256: string;
  loaderKind: LoaderKind;
  /**
   * The role the loader plays for route planning when it differs from `loaderKind`: a synthetic simulation package
   * whose loader stands in for M-VAVE's (`vendor`). Absent for every real package.
   */
  loaderRole?: LoaderKind;
  /** An "ota-…" identity string found verbatim inside the loader binary (Felucca-family loaders carry one), else null. */
  loaderIdentityHint: string | null;
  /** SHA-256 of flash.bin[0, bootHeadEnd) as stored. */
  bootHeadSha256: string;
  /** Flash layout recognised by the codec: header, boot directory and app area CRCs valid. */
  layoutRecognized: boolean;
  appAreaEnd: number | null;
  /** Regions the package's own directories declare (VM, BTIF, USR, key_mac …), where known. */
  declaredRegions: PackageRegion[];
  /** Auxiliary entries a Felucca-family loader also writes (res.bin type 101, extra regions type 102) [ldr_core.c:65-72]. */
  extraWrites: Array<{ name: string; type: number; length: number }>;
  writeSpan: WriteSpan;
  entries: Array<{ name: string; type: number; length: number; crcOk: boolean }>;
}
export interface PackageFailure {
  ok: false;
  sha256: string;
  size: number;
  /** FwscError code, or "not_bytes". */
  code: string;
  message: string;
}
export type PackageAnalysis = PackageFacts | PackageFailure;

function containsAscii(haystack: Uint8Array, needle: string): boolean {
  const n = needle.length;
  outer: for (let i = 0; i + n <= haystack.length; i++) {
    for (let j = 0; j < n; j++) if (haystack[i + j] !== needle.charCodeAt(j)) continue outer;
    return true;
  }
  return false;
}

export function classifyLoader(ota: Uint8Array): { kind: LoaderKind; sha256: string } {
  const sha256 = sha256Hex(ota);
  if (sha256 === VENDOR_LOADER_SHA256) return { kind: 'vendor', sha256 };
  // The mark sits in the first LZ4 literals of the loader stream [ota.c:402-404].
  if (containsAscii(ota.subarray(0, Math.min(ota.length, 0x400)), FELUCCA_LOADER_MARK)) return { kind: 'felucca-family', sha256 };
  return { kind: 'unknown', sha256 };
}

/** The identity an update loader will answer with, when it is readable in the binary: exactly one distinct "ota-…" string. */
export function loaderIdentityFromBinary(ota: Uint8Array): string | null {
  const found = new Set<string>();
  for (let i = 0; i + 6 <= ota.length; i++) {
    if (ota[i] !== 0x6f || ota[i + 1] !== 0x74 || ota[i + 2] !== 0x61 || ota[i + 3] !== 0x2d) continue; // "ota-"
    let end = i + 4;
    while (end < ota.length && end - i < 27 && ota[end]! >= 0x20 && ota[end]! <= 0x7e) end++;
    const text = String.fromCharCode(...ota.subarray(i, end));
    if (/^ota-[A-Za-z0-9 .-]{2,16}_[0-9A-Za-z]{1,8}$/.test(text)) found.add(text);
  }
  return found.size === 1 ? [...found][0]! : null;
}

/** Parse (strict: every CRC must hold) and describe a package. Never throws. */
export function analyzePackage(bytes: Uint8Array, bootHeadEnd = 0x4000): PackageAnalysis & { parsed?: FwscPackage } {
  if (!(bytes instanceof Uint8Array)) return { ok: false, sha256: '', size: 0, code: 'not_bytes', message: 'The package is not readable as bytes.' };
  const sha256 = sha256Hex(bytes);
  let pkg: FwscPackage;
  try {
    pkg = parseFwsc(bytes, { strict: true });
  } catch (err) {
    const e = err as FwscError;
    return { ok: false, sha256, size: bytes.length, code: e instanceof FwscError ? e.code : 'parse_error', message: e instanceof Error ? e.message : String(err) };
  }
  const summary = describeFwsc(pkg);
  const info = classifyIdentityText(pkg.identity);
  const loader = classifyLoader(pkg.ota);
  // FM-1_7XY is Skiff X.Y (skiff BUILDING.md:46) and Optimist's range (wiki Update-Protocol-and-Installers.md:188).
  // A package of that range with a Felucca-family loader is Skiff's (a Felucca fork); the collision stays a warning.
  const skiffLike = info.family === 'unknown' && /^FM-1_7\d\d$/.test(pkg.identity.replace('SIM', '')) && loader.kind === 'felucca-family';
  const family: FirmwareFamily = skiffLike ? 'felucca-family' : info.family;
  const synthVendor = loader.kind === 'unknown' && pkg.identity.includes('SIM') && containsAscii(pkg.ota.subarray(0, Math.min(pkg.ota.length, 0x400)), SIM_VENDOR_LIKE_MARK);
  const layout = pkg.flashLayout;
  const flashBytes = pkg.flashRaw.length;
  const declaredRegions: PackageRegion[] = layout.regions.filter((r) => r.kind === 'region').map((r) => ({ name: r.name, start: r.start, end: r.end }));
  const extraWrites = pkg.entries.filter((e) => e.type === 101 || e.type === 102).map((e) => ({ name: e.name, type: e.type, length: e.length }));

  let writeSpan: WriteSpan;
  if (loader.kind === 'vendor') {
    writeSpan = {
      start: 0, end: flashBytes, basis: 'observed',
      detail: 'M-VAVE vendor loader: reported on hardware to rewrite the boot head as well as the app area (m-bootloader v3.0 release notes via fm1-dev wiki Boot-Chain-and-Bootloaders.md:56-62). Not verified by FM1box.',
    };
  } else if (loader.kind === 'felucca-family') {
    writeSpan = {
      start: bootHeadEnd, end: Math.max(flashBytes, 0x93000), basis: 'source',
      detail: 'Felucca-family loader: writes only the app area from 0x4000 and never the boot head (felucca-bsp/loader/ldr_core.c:20-23). The end of its app slot is the loader\'s own constant (0x93000 unless the firmware asks for more).',
    };
  } else {
    writeSpan = { start: 0, end: flashBytes, basis: 'assumed', detail: 'Unknown update loader: what it writes cannot be determined on the host, so the whole image including the boot head is assumed.' };
  }

  return {
    ok: true,
    sha256,
    size: bytes.length,
    identity: pkg.identity,
    product: info.product,
    version: info.version,
    family,
    chip: pkg.header.chip,
    allCrcOk: summary.allCrcOk,
    warnings: [...(skiffLike ? ['Identity FM-1_7XY with a Felucca-family loader: read as Skiff X.Y (skiff BUILDING.md:46); Optimist uses the same range (wiki Update-Protocol-and-Installers.md:188).'] : []), ...pkg.warnings].slice(0, 12),
    flashBytes,
    loaderBytes: pkg.ota.length,
    loaderSha256: loader.sha256,
    loaderKind: loader.kind,
    ...(synthVendor ? { loaderRole: 'vendor' as const } : {}),
    loaderIdentityHint: loaderIdentityFromBinary(pkg.ota),
    bootHeadSha256: sha256Hex(pkg.flashRaw.subarray(0, Math.min(bootHeadEnd, flashBytes))),
    layoutRecognized: layout.recognized && !!layout.header?.crcOk && !!layout.appArea?.crcOk,
    appAreaEnd: layout.appArea ? layout.appArea.end : null,
    declaredRegions,
    extraWrites,
    writeSpan,
    entries: pkg.entries.map((e) => ({ name: e.name, type: e.type, length: e.length, crcOk: e.crcOk })),
    parsed: pkg,
  };
}

/** Drop the parsed package so the facts are plain JSON. */
export function packageFactsJson(a: PackageAnalysis & { parsed?: FwscPackage }): PackageAnalysis {
  const { parsed: _parsed, ...rest } = a as PackageFacts & { parsed?: FwscPackage };
  return rest as PackageAnalysis;
}

/** Human summary of what a flash of this package overwrites and does not preserve. */
export function describeOverwrite(pkg: PackageFacts, hw: BridgeHardwareFacts): { overwrites: string[]; notPreserved: string[] } {
  const hex = (n: number) => `0x${n.toString(16).toUpperCase().padStart(5, '0')}`;
  const overwrites = [`flash ${hex(pkg.writeSpan.start)}–${hex(pkg.writeSpan.end - 1)} (${pkg.writeSpan.basis}: ${pkg.loaderKind} update loader)`];
  if (pkg.writeSpan.start < (hw.bootHeadEnd ?? 0x4000)) overwrites.push(`the BOOT HEAD ${hex(0)}–${hex((hw.bootHeadEnd ?? 0x4000) - 1)} (bootloader and its configuration)`);
  for (const x of pkg.extraWrites) overwrites.push(`package entry "${x.name}" (type ${x.type}, ${x.length} bytes) — written by the loader to a region it chooses`);
  const notPreserved: string[] = [];
  if (hw.userStorage && pkg.writeSpan.end > hw.userStorage.start) {
    notPreserved.push(`user storage of an FM1 Open layout (${hex(hw.userStorage.start)}–${hex(hw.userStorage.end - 1)}: projects, samples, DX7 banks) overlaps the written range`);
  }
  notPreserved.push('user patches, projects, samples and settings stored on the device: they are NOT part of any backup FM1box can make over MIDI, and a firmware of another family reformats or misreads them');
  return { overwrites, notPreserved };
}

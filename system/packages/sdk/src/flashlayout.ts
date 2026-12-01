/**
 * Physical flash map and image comparison (pure TypeScript).
 *
 * Everything shown comes from one of two places and says which:
 *   - the image's own directory (boot head records, app-area records), read with the shared `.fwsc` codec;
 *   - the verified hardware profile (physical size, protected regions).
 * Ranges that neither source describes are reported as `unknown` — never filled in with a guess.
 */
import { decodeFlashImage, parseFwsc, type FlashLayout, type FwscPackage } from '@fm1box/hub';
import type { HardwareProfile } from '@fm1box/project-model';

/** Classification of a flash map region; `unknown` marks ranges no source describes. */
export type FlashRegionKind = 'boot-head' | 'app-area' | 'storage' | 'reserved' | 'unknown';

/** A file the image directory places in a region: flash offsets `[start, end)` and its CRC result (null when not checked). */
export interface FlashMapFile { name: string; start: number; end: number; crcOk: boolean | null }

/** One contiguous range of the flash map, flash offsets `[start, end)` in bytes. */
export interface FlashMapRegion {
  name: string;
  start: number;
  end: number;
  kind: FlashRegionKind;
  /** True when the hardware profile marks (part of) this range as protected. */
  protected: boolean;
  protectedWhy: string | null;
  /** Where the range comes from. */
  source: 'image-directory' | 'hardware-profile' | 'not-declared';
  /** Whether the image / package carries bytes for this range. */
  inImage: boolean;
  /** Files the directory places inside this region. */
  files: FlashMapFile[];
  /** Non-0xFF bytes present in the image for this range (null when the range is outside the image). */
  usedBytes: number | null;
}

/**
 * Physical flash map of one image, as built by `buildFlashMap`: every range from offset 0 to the flash size
 * (or the image end), gaps reported as `unknown`, plus the app slot and any warnings found on the way.
 */
export interface FlashMap {
  label: string;
  /** Physical flash size from the hardware profile; null when the profile does not establish it. */
  flashBytes: number | null;
  flashBytesConfidence: string;
  /** Length of the image (flash offset where the packaged data ends). */
  imageBytes: number;
  recognized: boolean;
  identity: string | null;
  entryPoint: number | null;
  chipKey: number | null;
  regions: FlashMapRegion[];
  app: { start: number; end: number; slotBytes: number; usedBytes: number; crcOk: boolean | null } | null;
  /** A protect record in the app directory (`PRCT`): its range is reported, its effect on the loader is not established. */
  protectRecord: { start: number; end: number } | null;
  warnings: string[];
}

/** A deciphered flash image and its decoded layout, ready for `buildFlashMap` or `diffImages`. */
export interface FlashSource {
  label: string;
  identity: string | null;
  /** Deciphered image from flash offset 0. */
  plain: Uint8Array;
  layout: FlashLayout;
  warnings: string[];
}

/** Wraps a parsed `.fwsc` package as a `FlashSource`; `label` defaults to the package identity. */
export function flashSourceFromPackage(pkg: FwscPackage, label = pkg.identity): FlashSource {
  return { label, identity: pkg.identity, plain: pkg.flash, layout: pkg.flashLayout, warnings: pkg.warnings };
}

/** Accepts a `.fwsc` package or a raw flash dump (a device backup read from offset 0). */
export function flashSourceFromBytes(bytes: Uint8Array, label: string): FlashSource {
  try {
    return flashSourceFromPackage(parseFwsc(bytes, { strict: false }), label);
  } catch {
    const d = decodeFlashImage(bytes);
    return { label, identity: null, plain: d.bytes, layout: d.layout, warnings: d.warnings };
  }
}

function usedIn(plain: Uint8Array, start: number, end: number): number | null {
  if (start >= plain.length) return null;
  let n = 0;
  const stop = Math.min(end, plain.length);
  for (let i = start; i < stop; i++) if (plain[i] !== 0xff) n++;
  return n;
}

function trimmedLength(plain: Uint8Array, start: number, end: number): number {
  let e = Math.min(end, plain.length);
  while (e > start && plain[e - 1] === 0xff) e--;
  return Math.max(0, e - start);
}

const STORAGE = /^(VM|USR|USER|USRTRIM|USRFLASH)$/i;

/**
 * Builds the flash map of an image from its own directory (boot head, app area, declared regions), fills gaps
 * with `unknown` ranges up to the profile's physical flash size, and marks ranges the hardware profile protects.
 * Never throws for odd images: overlaps, overruns and unrecognised headers become `warnings`.
 */
export function buildFlashMap(src: FlashSource, profile?: HardwareProfile): FlashMap {
  const L = src.layout;
  const flashFact = profile?.memory.flashPhysicalBytes;
  const flashBytes = flashFact?.value ?? null;
  const map: FlashMap = {
    label: src.label, flashBytes, flashBytesConfidence: flashFact?.confidence ?? 'unknown', imageBytes: L.imageSize, recognized: L.recognized,
    identity: src.identity, entryPoint: L.appArea?.entry || null, chipKey: L.chipKey, regions: [], app: null, protectRecord: null,
    warnings: [...src.warnings],
  };
  if (!L.recognized) {
    map.warnings.push('The image has no recognised JieLi flash header; no layout can be read from it.');
    map.regions.push({ name: 'unknown (unrecognised image)', start: 0, end: flashBytes ?? L.imageSize, kind: 'unknown', protected: false, protectedWhy: null, source: 'not-declared', inImage: true, files: [], usedBytes: usedIn(src.plain, 0, L.imageSize) });
    return map;
  }
  const top: FlashMapRegion[] = [];
  const add = (name: string, start: number, end: number, kind: FlashRegionKind, files: FlashMapFile[] = []): void => {
    if (end <= start) return;
    top.push({ name, start, end, kind, protected: false, protectedWhy: null, source: 'image-directory', inImage: start < L.imageSize, files, usedBytes: usedIn(src.plain, start, end) });
  };
  // boot head
  if (L.bootHead) {
    const files: FlashMapFile[] = [];
    if (L.uboot) files.push({ name: 'uboot.boot', start: L.uboot.start, end: L.uboot.end, crcOk: L.bootHead.records.find((r) => r.name === 'uboot.boot')?.dataCrcOk ?? null });
    if (L.isdConfig) files.push({ name: 'isd_config.ini', start: L.isdConfig.start, end: L.isdConfig.end, crcOk: L.isdConfig.crcOk });
    add('boot head', 0, L.bootHead.end, 'boot-head', files);
    for (const r of L.bootHead.records) if (r.kind === 'region' && r.range) add(r.name, r.range.start, r.range.end, 'reserved');
  }
  // app area: from its start to the first region the directory declares after it (or the image end)
  const records = [...(L.appArea?.records ?? []), ...L.extraAreas.flatMap((a) => a.records)];
  const regionRecs = records.filter((r) => r.kind === 'region' && r.range);
  if (L.appArea) {
    const files: FlashMapFile[] = [];
    for (const area of [L.appArea, ...L.extraAreas]) {
      for (const r of area.records) if (r.kind === 'file' && r.range) files.push({ name: r.name, start: r.range.start, end: r.range.end, crcOk: r.dataCrcOk });
    }
    const areaStart = L.appArea.start;
    const after = regionRecs.filter((r) => r.name !== 'PRCT' && r.range!.start > areaStart).map((r) => r.range!.start);
    const end = Math.max(L.appArea.start, Math.min(L.imageSize, ...after));
    add('app area', L.appArea.start, end, 'app-area', files);
    if (L.appImage) map.app = { start: L.appImage.start, end: L.appImage.end, slotBytes: L.appImage.end - L.appImage.start, usedBytes: trimmedLength(src.plain, L.appImage.start, L.appImage.end), crcOk: L.appImage.crcOk };
  }
  for (const r of regionRecs) {
    if (r.name === 'PRCT') { map.protectRecord = { start: r.range!.start, end: r.range!.end }; continue; }
    add(r.name, r.range!.start, r.range!.end, STORAGE.test(r.name) ? 'storage' : 'reserved');
  }
  top.sort((a, b) => a.start - b.start || a.end - b.end);
  // gaps
  const out: FlashMapRegion[] = [];
  let cursor = 0;
  const limit = flashBytes ?? Math.max(L.imageSize, ...top.map((t) => t.end));
  const gap = (from: number, to: number): void => {
    if (to > from) out.push({ name: 'not declared by the image directory', start: from, end: to, kind: 'unknown', protected: false, protectedWhy: null, source: 'not-declared', inImage: from < L.imageSize, files: [], usedBytes: usedIn(src.plain, from, to) });
  };
  for (const t of top) {
    if (t.start > cursor) gap(cursor, t.start);
    if (t.start < cursor) map.warnings.push(`Directory regions overlap at 0x${t.start.toString(16)} (${t.name}).`);
    out.push(t);
    cursor = Math.max(cursor, t.end);
  }
  gap(cursor, limit);
  if (flashBytes !== null && cursor > flashBytes) map.warnings.push(`The directory declares data up to 0x${cursor.toString(16)}, past the physical flash size 0x${flashBytes.toString(16)}.`);
  // protected ranges from the hardware profile
  for (const p of profile?.memory.regions ?? []) {
    if (!p.protected || p.start === null || p.size === null) continue;
    for (const r of out) {
      if (r.start < p.start + p.size && p.start < r.end && r.kind !== 'unknown' && (r.start === p.start || r.kind === 'boot-head')) {
        r.protected = true;
        r.protectedWhy = p.evidence ?? p.name;
      }
    }
  }
  map.regions = out;
  return map;
}

// ---------------------------------------------------------------------------------------------
// diff
// ---------------------------------------------------------------------------------------------

/** Comparison of one named region (or `region / file`) between image A and image B. */
export interface RegionDiff {
  name: string;
  /** Range in image B (the new image); for regions only in A, A's range. */
  start: number;
  end: number;
  status: 'identical' | 'changed' | 'added' | 'removed' | 'moved' | 'not-in-images';
  /** Bytes that differ inside the range (0xFF is assumed past the end of an image). */
  changedBytes: number;
  firstDifference: number | null;
  /** 4 KiB sectors touched by the differences: what a flasher has to rewrite. */
  changedSectors: number;
  protected: boolean;
  note: string | null;
}

/** Result of `diffImages`: whole-image totals, per-region rows, protected-range changes and a one-line summary. */
export interface ImageDiff {
  a: { label: string; identity: string | null; imageBytes: number; appUsedBytes: number | null };
  b: { label: string; identity: string | null; imageBytes: number; appUsedBytes: number | null };
  identical: boolean;
  totalChangedBytes: number;
  totalChangedSectors: number;
  regions: RegionDiff[];
  /** Differences that touch protected ranges (boot head, per-unit data): deployment must not write these blindly. */
  protectedChanges: string[];
  summary: string;
}

function diffRange(a: Uint8Array, b: Uint8Array, start: number, end: number): { changed: number; first: number | null; sectors: number } {
  let changed = 0, first: number | null = null, lastSector = -1, sectors = 0;
  for (let i = start; i < end; i++) {
    const x = i < a.length ? a[i] : 0xff, y = i < b.length ? b[i] : 0xff;
    if (x !== y) {
      changed++;
      first ??= i;
      const s = i >> 12;
      if (s !== lastSector) { sectors++; lastSector = s; }
    }
  }
  return { changed, first, sectors };
}

/**
 * What changes between two images, by region. `a` is the reference (installed firmware or a device backup),
 * `b` the candidate (a build output). Both are compared deciphered, from flash offset 0.
 */
export function diffImages(a: FlashSource, b: FlashSource, profile?: HardwareProfile): ImageDiff {
  const ma = buildFlashMap(a, profile), mb = buildFlashMap(b, profile);
  const rows: RegionDiff[] = [];
  const named = (m: FlashMap): Array<{ name: string; start: number; end: number; protected: boolean; inImage: boolean }> => {
    const list: Array<{ name: string; start: number; end: number; protected: boolean; inImage: boolean }> = [];
    for (const r of m.regions) {
      if (r.kind === 'unknown') continue;
      list.push({ name: r.name, start: r.start, end: r.end, protected: r.protected, inImage: r.inImage });
      for (const f of r.files) list.push({ name: `${r.name} / ${f.name}`, start: f.start, end: f.end, protected: r.protected, inImage: f.start < m.imageBytes });
    }
    return list;
  };
  const la = named(ma), lb = named(mb);
  const seen = new Set<string>();
  for (const rb of lb) {
    seen.add(rb.name);
    const ra = la.find((x) => x.name === rb.name);
    if (!ra) { rows.push({ name: rb.name, start: rb.start, end: rb.end, status: 'added', ...sectorsOf(a.plain, b.plain, rb.start, rb.end), protected: rb.protected, note: `Only ${b.label} declares this.` }); continue; }
    const moved = ra.start !== rb.start || ra.end !== rb.end;
    if (!ra.inImage && !rb.inImage) { rows.push({ name: rb.name, start: rb.start, end: rb.end, status: moved ? 'moved' : 'not-in-images', changedBytes: 0, firstDifference: null, changedSectors: 0, protected: rb.protected || ra.protected, note: moved ? `Declared at 0x${ra.start.toString(16)}-0x${ra.end.toString(16)} in ${a.label}; neither image carries its contents.` : 'Declared by both directories; neither image carries its contents (device data).' }); continue; }
    const d = diffRange(a.plain, b.plain, Math.min(ra.start, rb.start), Math.max(ra.end, rb.end));
    rows.push({
      name: rb.name, start: rb.start, end: rb.end, status: moved ? 'moved' : d.changed ? 'changed' : 'identical', changedBytes: d.changed, firstDifference: d.first, changedSectors: d.sectors,
      protected: rb.protected || ra.protected, note: moved ? `Was 0x${ra.start.toString(16)}-0x${ra.end.toString(16)} in ${a.label}.` : null,
    });
  }
  for (const ra of la) {
    if (seen.has(ra.name)) continue;
    rows.push({ name: ra.name, start: ra.start, end: ra.end, status: 'removed', ...sectorsOf(a.plain, b.plain, ra.start, ra.end), protected: ra.protected, note: `Only ${a.label} declares this.` });
  }
  rows.sort((x, y) => x.start - y.start || y.end - x.end);
  const whole = diffRange(a.plain, b.plain, 0, Math.max(a.plain.length, b.plain.length));
  const protectedChanges = rows.filter((r) => r.protected && r.changedBytes > 0 && !r.name.includes(' / ')).map((r) => `${r.name} (0x${r.start.toString(16)}-0x${r.end.toString(16)}): ${r.changedBytes} byte(s) differ`);
  const changedTop = rows.filter((r) => !r.name.includes(' / ') && r.status !== 'identical' && r.status !== 'not-in-images');
  return {
    a: { label: a.label, identity: a.identity, imageBytes: a.plain.length, appUsedBytes: ma.app?.usedBytes ?? null },
    b: { label: b.label, identity: b.identity, imageBytes: b.plain.length, appUsedBytes: mb.app?.usedBytes ?? null },
    identical: whole.changed === 0, totalChangedBytes: whole.changed, totalChangedSectors: whole.sectors, regions: rows, protectedChanges,
    summary: whole.changed === 0 ? 'The images are identical.'
      : `${whole.changed} byte(s) in ${whole.sectors} sector(s) differ; regions affected: ${changedTop.map((r) => `${r.name} (${r.status})`).join(', ') || 'none declared'}.${protectedChanges.length ? ` PROTECTED ranges differ: ${protectedChanges.join('; ')}.` : ''}`,
  };
}

function sectorsOf(a: Uint8Array, b: Uint8Array, start: number, end: number): { changedBytes: number; firstDifference: number | null; changedSectors: number } {
  const d = diffRange(a, b, start, end);
  return { changedBytes: d.changed, firstDifference: d.first, changedSectors: d.sectors };
}

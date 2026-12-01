/**
 * Raw 1 MiB flash dump: region classification, sector difference map, report redaction
 * (docs/device-io-design.md §5). Pure. No function here returns image bytes.
 */
import type { ImageAnalysis } from '../extract';
import type { BridgeHardwareFacts } from '../package';
import { sha256Hex } from '../sha256';

/** One region of a dump and where its description comes from. */
export interface DumpRegion {
  name: string;
  start: number;
  end: number;
  kind: 'boot-head' | 'firmware' | 'settings-or-user-store' | 'staged-loader' | 'per-unit' | 'factory-resources' | 'globals' | 'unknown';
  /** Data specific to this one unit (Bluetooth pairing, key_mac): never shared. */
  perUnit: boolean;
  /** May be compared with or shown to others (the same on every unit of a release). */
  shareable: boolean;
  source: 'hardware-profile' | 'third-party-layout';
  evidence: string;
}

const TP = 'Quixotic7__MvaveFM1Unbricker/fm1_unbrick.py:63-94 (third party, read 2026-12-01)';
/** Factory-fresh stock dump as the unbricker describes it (§5 table). A description, not a guarantee. */
export const THIRD_PARTY_STOCK_LAYOUT: readonly DumpRegion[] = [
  { name: 'boot head', start: 0x00000, end: 0x04000, kind: 'boot-head', perUnit: false, shareable: true, source: 'third-party-layout', evidence: TP },
  { name: 'firmware region (V15; V16 runs to 0xA8FFF)', start: 0x04000, end: 0x93000, kind: 'firmware', perUnit: false, shareable: true, source: 'third-party-layout', evidence: TP },
  { name: 'settings / user store (Felucca family: main store 0x97000-0xDFFFF, staged update loader 0xE0000-0xE4FFF)', start: 0x93000, end: 0xe9000, kind: 'settings-or-user-store', perUnit: false, shareable: false, source: 'third-party-layout', evidence: TP },
  { name: 'Bluetooth data', start: 0xe9000, end: 0xea000, kind: 'per-unit', perUnit: true, shareable: false, source: 'third-party-layout', evidence: TP },
  { name: 'factory voices and preset resources', start: 0xea000, end: 0xfc000, kind: 'factory-resources', perUnit: false, shareable: true, source: 'third-party-layout', evidence: TP },
  { name: 'globals (Felucca family)', start: 0xfc000, end: 0xff000, kind: 'globals', perUnit: false, shareable: false, source: 'third-party-layout', evidence: TP },
  { name: 'key_mac', start: 0xff000, end: 0x100000, kind: 'per-unit', perUnit: true, shareable: false, source: 'third-party-layout', evidence: TP },
];

const erasedFraction = (b: Uint8Array): number => {
  if (!b.length) return 0;
  let n = 0;
  for (let i = 0; i < b.length; i++) if (b[i] === 0xff) n++;
  return Math.round((n / b.length) * 1000) / 1000;
};

/** Subtract the covered ranges from [start, end). */
function uncovered(start: number, end: number, covered: ReadonlyArray<{ start: number; end: number }>): Array<{ start: number; end: number }> {
  let parts = [{ start, end }];
  for (const c of covered) {
    const next: Array<{ start: number; end: number }> = [];
    for (const p of parts) {
      if (c.end <= p.start || c.start >= p.end) { next.push(p); continue; }
      if (c.start > p.start) next.push({ start: p.start, end: c.start });
      if (c.end < p.end) next.push({ start: c.end, end: p.end });
    }
    parts = next;
  }
  return parts;
}

/**
 * Regions of a dump with their hashes. Protected regions come from the hardware profile first; the third-party
 * table fills the ranges the profile does not cover. The firmware end follows the decoded app area when the layout
 * was recognised.
 */
export function classifyDump(image: Uint8Array, hw: BridgeHardwareFacts, analysis: ImageAnalysis): Array<DumpRegion & { sha256: string; erased: number }> {
  const profile: DumpRegion[] = hw.protectedRegions.map((r) => ({
    name: r.name, start: r.start, end: r.end, kind: r.kind === 'boot-head' ? 'boot-head' : 'per-unit', perUnit: r.kind === 'per-unit', shareable: r.kind === 'boot-head',
    source: 'hardware-profile' as const, evidence: r.evidence || `hardware profile ${hw.profileId}`,
  }));
  const table = THIRD_PARTY_STOCK_LAYOUT.map((r) => ({ ...r }));
  const appEnd = analysis.layoutRecognized && analysis.appAreaEnd !== null && analysis.appAreaEnd > 0x4000 && analysis.appAreaEnd < 0xe9000 ? analysis.appAreaEnd : null;
  if (appEnd !== null) {
    const fw = table.find((r) => r.kind === 'firmware')!;
    const store = table.find((r) => r.kind === 'settings-or-user-store')!;
    fw.end = appEnd;
    fw.name = 'firmware (decoded app area)';
    store.start = appEnd;
  }
  const out: Array<DumpRegion & { sha256: string; erased: number }> = [];
  const add = (r: DumpRegion): void => {
    const end = Math.min(r.end, image.length);
    if (end <= r.start) return;
    const part = image.subarray(r.start, end);
    out.push({ ...r, end, sha256: sha256Hex(part), erased: erasedFraction(part) });
  };
  for (const r of profile) add(r);
  for (const r of table) for (const p of uncovered(r.start, r.end, profile)) add({ ...r, start: p.start, end: p.end });
  if (image.length > 0x100000) add({ name: 'beyond 1 MiB', start: 0x100000, end: image.length, kind: 'unknown', perUnit: false, shareable: false, source: 'third-party-layout', evidence: 'not described by any source' });
  return out.sort((a, b) => a.start - b.start);
}

/** Sector-by-sector comparison over the common length. */
export interface SectorDiff {
  sectors: number;
  equal: number;
  /** Indices of differing sectors, at most 256. */
  different: number[];
  comparedBytes: number;
}

/** Compare a dump with a package's flash image over their common length (a 0x100000 dump vs a 0xFF000 flashRaw compares 0xFF000). */
export function sectorDiffMap(image: Uint8Array, flashRaw: Uint8Array, sectorBytes = 4096): SectorDiff {
  const n = Math.floor(Math.min(image.length, flashRaw.length) / sectorBytes) * sectorBytes;
  const different: number[] = [];
  let equal = 0;
  let diffCount = 0;
  for (let s = 0; s < n; s += sectorBytes) {
    let eq = true;
    for (let i = s; i < s + sectorBytes; i++) if (image[i] !== flashRaw[i]) { eq = false; break; }
    if (eq) equal++;
    else { diffCount++; if (different.length < 256) different.push(s / sectorBytes); }
  }
  return { sectors: equal + diffCount, equal, different, comparedBytes: n };
}

/** For reports: per-unit regions keep only name, range and hash. */
export function redactForReport<T extends { perUnit: boolean; sha256: string }>(regions: T[]): T[] {
  return regions.map((r) => {
    if (!r.perUnit) return r;
    const x = r as unknown as { name?: string; start?: number; end?: number; kind?: string };
    return { name: x.name, start: x.start, end: x.end, kind: x.kind, perUnit: true, sha256: r.sha256 } as unknown as T;
  });
}

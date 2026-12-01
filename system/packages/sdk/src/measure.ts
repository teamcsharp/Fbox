/**
 * Measured resource figures of a finished build, in the shape `budget.recordBuild` takes (pure).
 * Sizes come from the linker map attributed with the ELF (sizeBreakdown), the app image size from the package.
 */
import { CATEGORY_LABEL, type SizeBreakdown } from './linkmap';

/** Input of the `budget.recordBuild` tool (@fm1box/budget node.ts BuildMeasurementSchema). */
export interface BuildMeasurement {
  at?: string;
  projectRevision?: number | null;
  designFingerprint?: string;
  target: string;
  packageSha256?: string;
  appImageBytes: number;
  staticRamBytes: number;
  stackBytes?: number;
  heapBytes?: number;
  flashByCategory?: Record<string, number>;
  ramByCategory?: Record<string, number>;
  topSymbols?: Array<{ name: string; bytes: number; region: 'flash' | 'ram'; object?: string }>;
  topObjects?: Array<{ name: string; flashBytes: number; ramBytes: number }>;
}

/**
 * Build the measurement record of one build.
 * - appImageBytes: bytes of app.bin in the package (what occupies the app slot)
 * - staticRamBytes: every statically allocated RAM byte (.data, .bss, pool, noinit, RAM-resident code)
 * - stackBytes: sum of the stack ranges the linker script assigns (`*_lo` .. `*_top`)
 * Categories are keyed by their label (e.g. "DSP tables") so the budget bar can show them as they are.
 */
export function buildMeasurement(o: {
  target: string; appImageBytes: number; packageSha256?: string; breakdown: SizeBreakdown; at?: string;
  designFingerprint?: string; projectRevision?: number | null; topN?: number;
}): BuildMeasurement {
  const b = o.breakdown;
  const n = o.topN ?? 40;
  const flashByCategory: Record<string, number> = {};
  const ramByCategory: Record<string, number> = {};
  for (const c of b.byCategory) {
    if (c.category === 'fill') continue;
    if (c.flash > 0) flashByCategory[CATEGORY_LABEL[c.category]] = c.flash;
    if (c.ram > 0) ramByCategory[CATEGORY_LABEL[c.category]] = c.ram;
  }
  const stack = b.stackHeap.filter((s) => /stack/i.test(s.name) && s.bytes !== null).reduce((sum, s) => sum + (s.bytes ?? 0), 0);
  const heap = b.stackHeap.filter((s) => /heap|malloc/i.test(s.name) && s.bytes !== null).reduce((sum, s) => sum + (s.bytes ?? 0), 0);
  return {
    ...(o.at ? { at: o.at } : {}),
    ...(o.designFingerprint ? { designFingerprint: o.designFingerprint } : {}),
    ...(o.projectRevision !== undefined ? { projectRevision: o.projectRevision } : {}),
    target: o.target.slice(0, 80),
    ...(o.packageSha256 ? { packageSha256: o.packageSha256 } : {}),
    appImageBytes: o.appImageBytes,
    staticRamBytes: b.totals.ram,
    ...(stack ? { stackBytes: stack } : {}),
    ...(heap ? { heapBytes: heap } : {}),
    flashByCategory,
    ramByCategory,
    topSymbols: b.bySymbol.slice(0, n).map((s) => ({ name: s.name.slice(0, 200), bytes: s.size, region: s.region, object: s.object.slice(0, 200) })),
    topObjects: b.byObject.filter((x) => x.key !== '*fill*').slice(0, n).map((x) => ({ name: x.key.slice(0, 200), flashBytes: x.flash, ramBytes: x.ram })),
  };
}

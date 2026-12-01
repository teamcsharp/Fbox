/**
 * Per-release capability matrix (pure): one row per firmware version, machine-readable, plus the Markdown
 * rendering used for docs/firmware-compatibility.md. A catalogue entry that was not downloaded is a row that
 * says so — it is never counted as covered.
 */
import { CAPABILITY_IDS, CAPABILITY_LABEL } from './model.ts';
import type { AnalysisSummary, ApiWorld, CapabilityId, CapabilityStatus } from './model.ts';

/** Schema version of firmware-matrix.json. */
export const MATRIX_SCHEMA = 1;

/** Status of one matrix row; only `analysed` counts as covered. */
export type RowStatus = 'analysed' | 'analysis-failed' | 'not-analysed-not-downloaded' | 'not-analysed-link-only' | 'not-analysed-no-package';

/** One firmware release in the capability matrix. */
export interface MatrixRow {
  id: string;
  firmwareId: string;
  name: string;
  version: string;
  family: string;
  author: string | null;
  /** Catalogue ids / listings this release appears in. */
  listedBy: string[];
  status: RowStatus;
  statusNote: string;
  analysisKey: string | null;
  sourceAvailability: 'open' | 'partial' | 'closed' | 'unknown';
  sourceAnalysed: boolean;
  licence: string | null;
  world: ApiWorld | null;
  package: { present: boolean; path: string | null; bytes: number | null; identity: string | null; parsed: boolean | null; crcOk: boolean | null };
  disassembly: { reachedPct: number | null; linearPct: number | null; functions: number | null; instructions: number | null; unsupportedOnPath: number | null; undecodableRanges: number | null; strings: number | null; assets: number | null } | null;
  source: { files: number; sourceFiles: number; functions: number; callEdges: number; approximateFunctions: number } | null;
  entities: { total: number; byConfidence: Record<string, number>; byKind: Record<string, number> } | null;
  capabilities: Record<CapabilityId, CapabilityStatus> | null;
  /** Widget study (OP-10): drawing routines / name tables, UI elements, elements with constant geometry, elements that map to canvas widgets. */
  ui: { screens: number; elements: number; withGeometry: number; convertible: number; from: 'source' | 'binary' } | null;
  emulation: { probed: boolean; result: string };
  blockers: string[];
  nextSteps: string[];
  durationMs: number | null;
}

/** The per-release capability matrix (system/tests/results/firmware-matrix.json). */
export interface FirmwareMatrix {
  schema: number;
  generatedAt: string;
  generator: string;
  /** What the run looked at. */
  corpus: { sourceTrees: number; packages: number; catalogEntries: number; catalogs: Array<{ id: string; entries: number; fetchedAt: string | null }> };
  totals: { rows: number; analysed: number; failed: number; notDownloaded: number; linkOnly: number; withSource: number; withBinary: number; emulationProbed: number; uiElements: number; uiConvertible: number };
  rows: MatrixRow[];
  /** Explicit gap list (what is not covered and why). */
  gaps: string[];
  notes: string[];
}

/** A catalogue entry (Hub, fm1-editor.com, m-vave.com) for the matrix. */
export interface CatalogRowInput {
  firmwareId: string;
  name: string;
  version: string;
  family?: string;
  author?: string | null;
  listedBy: string;
  sourceAvailability: 'open' | 'closed' | 'unknown';
  licence: string | null;
  linkOnly?: boolean;
  /** Why nothing local exists (e.g. "link-only: the maker's page installs it"). */
  note?: string;
}

/** Matrix row of an analysis; a release with nothing analysable becomes `analysis-failed`. */
export function rowFromSummary(s: AnalysisSummary, extra: { family: string; author?: string | null; listedBy?: string[]; packagePath?: string | null; sourceAvailability?: MatrixRow['sourceAvailability'] }): MatrixRow {
  const b = s.binary;
  const caps = Object.fromEntries(CAPABILITY_IDS.map((id) => [id, s.capabilities.find((c) => c.id === id)?.status ?? 'unavailable'])) as Record<CapabilityId, CapabilityStatus>;
  const emu = s.capabilities.find((c) => c.id === 'binary-emulation');
  const unsupported = s.findings.find((f) => f.id === 'unsupported-on-path');
  // nothing analysable (an unparsed package, or a package without an application image): a failure, never "analysed"
  const nothing = !s.hasSource && !s.hasBinary;
  const why = s.findings.find((f) => f.severity === 'blocker' && f.area === 'package')?.message ?? s.findings.find((f) => f.id === 'no-app-image')?.message ?? s.blockers[0] ?? 'nothing analysable in the package';
  return {
    id: `${s.firmwareId}@${s.version}`, firmwareId: s.firmwareId, name: s.name, version: s.version, family: extra.family, author: extra.author ?? null, listedBy: extra.listedBy ?? [],
    status: nothing ? 'analysis-failed' : 'analysed', statusNote: nothing ? `analysis failed: ${why}` : `analysed ${s.analyzedAt.slice(0, 10)}${s.hasSource && s.hasBinary ? ' (source + package)' : s.hasSource ? ' (source only: no package of this version is local)' : ' (package only)'}`,
    analysisKey: s.key,
    sourceAvailability: extra.sourceAvailability ?? (s.hasSource ? (s.world === 'official-sdk' ? 'partial' : 'open') : 'unknown'), sourceAnalysed: s.hasSource, licence: s.license, world: s.world,
    package: { present: s.hasBinary, path: extra.packagePath ?? null, bytes: b?.packageBytes ?? null, identity: b?.identity ?? null, parsed: b ? b.parsed : null, crcOk: b ? b.crcOk : null },
    disassembly: b ? { reachedPct: b.disassembler === 'wasm' ? b.reachedPct : null, linearPct: b.disassembler === 'wasm' ? b.decodedPct : null, functions: b.functions, instructions: b.instructions, unsupportedOnPath: (unsupported?.data?.count as number | undefined) ?? 0, undecodableRanges: b.undecodableRanges, strings: b.strings, assets: b.assets } : null,
    source: s.source ? { files: s.source.files, sourceFiles: s.source.sourceFiles, functions: s.source.functions, callEdges: s.source.callEdges, approximateFunctions: s.source.approximateFunctions } : null,
    entities: { total: s.entities.total, byConfidence: s.entities.byConfidence, byKind: s.entities.byKind },
    capabilities: caps,
    ui: s.ui ? { screens: s.ui.screens, elements: s.ui.elements, withGeometry: s.ui.withGeometry, convertible: s.ui.convertible, from: s.ui.source } : null,
    emulation: { probed: !!emu && emu.status !== 'not-probed' && emu.status !== 'unavailable', result: emu ? `${emu.status}${emu.status === 'not-probed' ? ' (no twin.compat result supplied)' : ''}` : 'unavailable' },
    blockers: s.blockers, nextSteps: s.nextSteps, durationMs: s.durationMs,
  };
}

/** Matrix row of a catalogue entry with nothing local: "not analysed (not downloaded)" or link-only. */
export function rowNotAnalysed(c: CatalogRowInput): MatrixRow {
  const status: RowStatus = c.linkOnly ? 'not-analysed-link-only' : 'not-analysed-not-downloaded';
  return {
    id: `${c.firmwareId}@${c.version}`, firmwareId: c.firmwareId, name: c.name, version: c.version, family: c.family ?? c.name, author: c.author ?? null, listedBy: [c.listedBy],
    status, statusNote: c.note ?? (c.linkOnly ? 'not analysed (no automated download: the maker\'s own page installs it)' : 'not analysed (not downloaded)'),
    analysisKey: null, sourceAvailability: c.sourceAvailability, sourceAnalysed: false, licence: c.licence, world: null,
    package: { present: false, path: null, bytes: null, identity: null, parsed: null, crcOk: null }, disassembly: null, source: null, entities: null, capabilities: null, ui: null,
    emulation: { probed: false, result: 'not run' }, blockers: [], nextSteps: [c.linkOnly ? 'Import the package by hand (hub.import) and analyse it.' : 'Download the package in the Firmware Hub, then run anatomy.analyze.'], durationMs: null,
  };
}

/** Matrix row of a release whose analysis threw. */
export function rowFailed(t: { firmwareId: string; name: string; version: string; family: string; packagePath?: string | null; listedBy?: string[] }, error: string): MatrixRow {
  return {
    id: `${t.firmwareId}@${t.version}`, firmwareId: t.firmwareId, name: t.name, version: t.version, family: t.family, author: null, listedBy: t.listedBy ?? [], status: 'analysis-failed', statusNote: `analysis failed: ${error}`,
    analysisKey: null, sourceAvailability: 'unknown', sourceAnalysed: false, licence: null, world: null, package: { present: !!t.packagePath, path: t.packagePath ?? null, bytes: null, identity: null, parsed: false, crcOk: null },
    disassembly: null, source: null, entities: null, capabilities: null, ui: null, emulation: { probed: false, result: 'not run' }, blockers: [error], nextSteps: ['Inspect the package with hub.inspectPackage; extend the codec if the container variant is new.'], durationMs: null,
  };
}

/** Sort rows, compute totals and the explicit gap list. */
export function finishMatrix(rows: MatrixRow[], corpus: FirmwareMatrix['corpus'], generator: string, extraGaps: string[] = [], notes: string[] = []): FirmwareMatrix {
  const order: Record<RowStatus, number> = { analysed: 0, 'analysis-failed': 1, 'not-analysed-no-package': 2, 'not-analysed-not-downloaded': 3, 'not-analysed-link-only': 4 };
  rows.sort((a, b) => order[a.status] - order[b.status] || a.family.localeCompare(b.family) || a.name.localeCompare(b.name) || a.version.localeCompare(b.version, undefined, { numeric: true }));
  const analysed = rows.filter((r) => r.status === 'analysed');
  const totals = {
    rows: rows.length, analysed: analysed.length, failed: rows.filter((r) => r.status === 'analysis-failed').length,
    notDownloaded: rows.filter((r) => r.status === 'not-analysed-not-downloaded' || r.status === 'not-analysed-no-package').length, linkOnly: rows.filter((r) => r.status === 'not-analysed-link-only').length,
    withSource: analysed.filter((r) => r.sourceAnalysed).length, withBinary: analysed.filter((r) => r.package.present).length, emulationProbed: analysed.filter((r) => r.emulation.probed).length,
    uiElements: analysed.reduce((s, r) => s + (r.ui?.elements ?? 0), 0), uiConvertible: analysed.reduce((s, r) => s + (r.ui?.convertible ?? 0), 0),
  };
  const gaps: string[] = [...extraGaps];
  if (totals.notDownloaded) gaps.push(`${totals.notDownloaded} catalogue release(s) are listed but not downloaded: no analysis exists for them.`);
  if (totals.linkOnly) gaps.push(`${totals.linkOnly} release(s) have no automated download route (link-only / closed distribution): they need a manual import before anything can be analysed.`);
  if (totals.failed) gaps.push(`${totals.failed} local package(s) could not be analysed (see their rows).`);
  const noProbe = analysed.filter((r) => r.package.present && !r.emulation.probed).length;
  if (noProbe) gaps.push(`${noProbe} analysed package(s) have no emulator probe result in this matrix: binary emulation is "not-probed" for them (the Twin's twin.compat tool supplies it).`);
  const unsup = analysed.filter((r) => (r.disassembly?.unsupportedOnPath ?? 0) > 0);
  if (unsup.length) gaps.push(`${unsup.length} package(s) contain words on reached code paths that did not decode (${unsup.reduce((s, r) => s + (r.disassembly!.unsupportedOnPath ?? 0), 0)} in total): candidates for unsupported instructions.`);
  const srcOnly = analysed.filter((r) => r.sourceAnalysed && !r.package.present).length;
  if (srcOnly) gaps.push(`${srcOnly} source tree(s) were analysed without a matching package: source and binary of the same build could not be compared.`);
  const noLic = analysed.filter((r) => !r.licence).length;
  if (noLic) gaps.push(`${noLic} analysed release(s) state no licence: treated as all rights reserved (inspect and emulate only).`);
  gaps.push('No release was decompiled: Ghidra and a JDK are not installed (blocker B-3).');
  gaps.push('No firmware was built from source by this run; "full-source import" means the tree was analysed and mapped to entities, not that it compiles.');
  return { schema: MATRIX_SCHEMA, generatedAt: new Date().toISOString(), generator, corpus, totals, rows, gaps, notes };
}

// ---------------------------------------------------------------------------------------------
// Markdown
// ---------------------------------------------------------------------------------------------

const esc = (s: string | null | undefined): string => (s ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
const yn = (v: boolean | null): string => (v === null ? '–' : v ? 'yes' : 'NO');
const CAP_SHORT: Record<CapabilityId, string> = { 'full-source-import': 'Src import', 'partial-source-sdk': 'SDK partial', 'binary-inspection': 'Bin inspect', 'binary-emulation': 'Bin emulate', 'behavioural-reimplementation': 'Reimpl.' };

/** Render the matrix as docs/firmware-compatibility.md. */
export function renderMatrixMarkdown(m: FirmwareMatrix): string {
  const out: string[] = [];
  const analysed = m.rows.filter((r) => r.status === 'analysed');
  out.push('# Firmware compatibility and coverage matrix', '');
  out.push(`Generated ${m.generatedAt} by ${m.generator} from \`system/tests/results/firmware-matrix.json\` (do not edit by hand: regenerate with the \`anatomy.matrix\` tool).`, '');
  out.push('This table lists every FM-1 firmware release FM1box knows about and what was actually done with it. The five capabilities are separate: a release can be inspectable as a binary without being importable as source, and neither says it runs in the emulator. A release that was not downloaded is listed as not analysed.', '');
  out.push('## Totals', '');
  out.push(`- Rows: **${m.totals.rows}** — analysed: **${m.totals.analysed}** (${m.totals.withSource} with a source tree, ${m.totals.withBinary} with a package), failed: ${m.totals.failed}, not downloaded: **${m.totals.notDownloaded}**, link-only: ${m.totals.linkOnly}.`);
  out.push(`- Corpus of this run: ${m.corpus.sourceTrees} source trees, ${m.corpus.packages} distinct packages, ${m.corpus.catalogEntries} catalogue entries (${m.corpus.catalogs.map((c) => `${c.id}: ${c.entries}${c.fetchedAt ? ` as of ${c.fetchedAt.slice(0, 10)}` : ''}`).join('; ')}).`);
  out.push(`- Emulator probe results in this matrix: ${m.totals.emulationProbed} of ${m.totals.withBinary} analysed packages.`);
  out.push(`- Widget study: ${m.totals.uiElements ?? 0} UI elements extracted, ${m.totals.uiConvertible ?? 0} of them map to editable canvas widgets (anatomy.widgetToComponent).`, '');
  for (const n of m.notes) out.push(`> ${n}`, '');

  out.push('## Legend', '');
  out.push('- **Capability status** — `available`: established by this run · `partial`: works with stated gaps · `candidate`: possible in principle, nothing built · `not-probed`: needs the Twin\'s probe result · `unavailable`: the inputs do not exist · `blocked`: an external blocker stands in the way.');
  out.push(`- Capabilities: ${CAPABILITY_IDS.map((id) => `${CAP_SHORT[id]} = ${CAPABILITY_LABEL[id]}`).join('; ')}.`);
  out.push('- **Reached %** — share of the application image (without padding) that control-flow traversal from the entry point reaches. **Linear %** — upper bound when the rest is decoded linearly (data can decode by accident).');
  out.push('- **Entities** — items of the semantic model by confidence: vs = verified-source, de = decompiled, me = measured, ob = observed, in = inferred, un = unknown (open question with a next step).');
  out.push('- **UI elements** — widget study (OP-10): calls of the firmware\'s own drawing primitives found in its drawing routines (source), or entries of menu / page name tables ("labels", binary only). geo = with geometry from compile-time constants; conv = mapped to an editable canvas widget (the mapping is always inferred).', '');

  out.push('## Analysed releases', '');
  out.push('| Firmware | Version | Source | Licence | API world | Package | CRC | Reached % | Linear % | Functions | Undecoded on path | Entities (vs/de/me/ob/in/un) | UI elements (geo/conv) | ' + CAPABILITY_IDS.map((id) => CAP_SHORT[id]).join(' | ') + ' |');
  out.push('|---|---|---|---|---|---|---|---|---|---|---|---|---|' + CAPABILITY_IDS.map(() => '---').join('|') + '|');
  for (const r of analysed) {
    const e = r.entities?.byConfidence ?? {};
    const ent = r.entities ? `${r.entities.total} (${e['verified-source'] ?? 0}/${e.decompiled ?? 0}/${e.measured ?? 0}/${e.observed ?? 0}/${e.inferred ?? 0}/${e.unknown ?? 0})` : '–';
    const d = r.disassembly;
    out.push(`| ${esc(r.name)} | ${esc(r.version)} | ${r.sourceAnalysed ? `analysed (${r.source!.sourceFiles} files, ${r.source!.functions} fn)` : r.sourceAvailability === 'closed' ? 'closed' : 'not analysed'} | ${esc(r.licence) || 'not stated'} | ${r.world ?? '–'} | ${r.package.present ? `${esc(r.package.identity) || 'no identity'}, ${r.package.bytes} B` : 'none local'} | ${r.package.present ? yn(r.package.crcOk) : '–'} | ${d?.reachedPct ?? '–'} | ${d?.linearPct ?? '–'} | ${d?.functions ?? '–'} | ${d ? d.unsupportedOnPath : '–'} | ${ent} | ${r.ui ? `${r.ui.elements} (${r.ui.withGeometry}/${r.ui.convertible})${r.ui.from === 'binary' ? ' labels' : ''}` : '–'} | ${CAPABILITY_IDS.map((id) => r.capabilities?.[id] ?? '–').join(' | ')} |`);
  }
  out.push('');

  out.push('## Per-family notes', '');
  const families = new Map<string, MatrixRow[]>();
  for (const r of analysed) (families.get(r.family) ?? families.set(r.family, []).get(r.family)!).push(r);
  for (const [family, rows] of [...families.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    out.push(`### ${family}`, '');
    for (const r of rows) {
      out.push(`- **${esc(r.name)} ${esc(r.version)}** — ${esc(r.statusNote)}. ${r.sourceAnalysed ? `Source: ${r.source!.functions} functions, ${r.source!.callEdges} call edges${r.source!.approximateFunctions ? `, ${r.source!.approximateFunctions} recognised approximately` : ''}. ` : ''}${r.disassembly ? `Binary: ${r.disassembly.functions} functions, ${r.disassembly.strings} strings, ${r.disassembly.assets} carved asset candidates, ${r.disassembly.undecodableRanges} undecodable runs off the reached paths. ` : ''}Emulation: ${r.emulation.result}.`);
      for (const b of r.blockers.slice(0, 3)) out.push(`  - Blocker: ${esc(b)}`);
      for (const n of r.nextSteps.slice(0, 3)) out.push(`  - Next: ${esc(n)}`);
    }
    out.push('');
  }

  const failed = m.rows.filter((r) => r.status === 'analysis-failed');
  if (failed.length) {
    out.push('## Local packages that could not be analysed', '');
    out.push('| Firmware | Version | File | Reason |', '|---|---|---|---|');
    for (const r of failed) out.push(`| ${esc(r.name)} | ${esc(r.version)} | ${esc(r.package.path)} | ${esc(r.statusNote)} |`);
    out.push('');
  }

  out.push('## Gap list', '');
  for (const g of m.gaps) out.push(`- ${g}`);
  out.push('');

  const rest = m.rows.filter((r) => r.status !== 'analysed' && r.status !== 'analysis-failed');
  out.push(`## Catalogue releases not analysed (${rest.length})`, '');
  out.push('Listed by the catalogues, nothing local to analyse. None of these counts as covered.', '');
  out.push('| Firmware | Latest listed version | Author | Listed by | Source | Licence | Status |', '|---|---|---|---|---|---|---|');
  for (const r of rest) out.push(`| ${esc(r.name)} | ${esc(r.version)} | ${esc(r.author)} | ${esc(r.listedBy.join(', '))} | ${r.sourceAvailability} | ${esc(r.licence) || 'not stated'} | ${esc(r.statusNote)} |`);
  out.push('');
  return out.join('\n');
}

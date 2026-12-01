/**
 * Capability classification. The mandate keeps five capabilities apart — full-source import, partial-source SDK
 * integration, binary inspection, binary emulation, behavioural reimplementation — and each gets its own finding
 * with evidence and what is missing. None of them is implied by another.
 */
import type { ApiWorld, AnalysisTarget, BinaryStats, CapabilityFinding, Finding, SourceStats, TwinCompatProbe } from './model.ts';

/** Facts the five capability findings are computed from. */
export interface CapabilityInput {
  target: Pick<AnalysisTarget, 'sourceAvailability' | 'license'>;
  world: ApiWorld;
  source: SourceStats | null;
  /** Device entry points found in the source tree (names with locations). */
  entryPoints: string[];
  /** Platform functions declared for the device build without a definition in the tree. */
  closedSymbols: string[];
  /** Quoted includes that did not resolve (absent submodules, generated files). */
  missingIncludes: string[];
  /** Binary libraries shipped in the tree (paths). */
  binaryLibraries: string[];
  binary: BinaryStats | null;
  packageProblem: string | null;
  probe: TwinCompatProbe | null | undefined;
  /** Entity counts that describe behaviour (instruments, screens, …) by confidence. */
  knownBehaviour: { verified: number; inferred: number; observed: number };
  licence: string | null;
}

/** The five separate capability findings (full-source import, partial-source SDK, binary inspection, binary emulation, reimplementation candidate). */
export function computeCapabilities(i: CapabilityInput): CapabilityFinding[] {
  const out: CapabilityFinding[] = [];
  const s = i.source;
  const hasApp = !!s && s.functions > 0 && i.entryPoints.length > 0;

  // ---- full-source import ---------------------------------------------------------------------
  if (!s || s.sourceFiles === 0) {
    out.push({ id: 'full-source-import', status: 'unavailable', confidence: 'measured', evidence: ['no source tree was analysed for this version'], missing: [i.target.sourceAvailability === 'closed' ? 'the maker publishes no source (closed)' : 'a source checkout pinned to this version'] });
  } else if (i.world === 'official-sdk' && (i.closedSymbols.length || i.binaryLibraries.length)) {
    out.push({
      id: 'full-source-import', status: 'unavailable', confidence: 'verified-source',
      evidence: [`${s.sourceFiles} source files, ${s.functions} functions analysed`, ...(i.binaryLibraries.length ? [`binary libraries in the tree: ${i.binaryLibraries.slice(0, 4).join(', ')}`] : []), ...(i.closedSymbols.length ? [`${i.closedSymbols.length} platform functions are declared without device-side source: ${i.closedSymbols.slice(0, 6).join(', ')}`] : [])],
      missing: ['source of the device engine and platform (shipped only as a binary library)'],
    });
  } else if (!hasApp) {
    out.push({ id: 'full-source-import', status: i.world === 'docs-only' ? 'unavailable' : 'partial', confidence: 'measured', evidence: [`${s.sourceFiles} source files, ${s.functions} functions`, 'no device entry point recognised'], missing: [i.world === 'docs-only' ? 'this tree holds notes / tools, not firmware source' : 'a recognised application entry point (extend the API-world rules for this platform)'] });
  } else {
    const gaps = i.missingIncludes.length > 0;
    out.push({
      id: 'full-source-import', status: gaps ? 'partial' : 'available', confidence: 'verified-source',
      evidence: [`${s.sourceFiles} source files, ${s.functions} functions, ${s.callEdges} call edges`, `entry points: ${i.entryPoints.slice(0, 4).join(', ')}`],
      missing: [...(gaps ? [`${i.missingIncludes.length} local include(s) do not resolve (absent submodule or generated file): ${i.missingIncludes.slice(0, 5).join(', ')}`] : []), 'not built by FM1box: no claim that this tree compiles or that the result matches the published package'],
    });
  }

  // ---- partial-source SDK integration ----------------------------------------------------------
  if (i.world === 'official-sdk' && s) {
    out.push({
      id: 'partial-source-sdk', status: 'available', confidence: 'verified-source',
      evidence: ['application sources and SDK headers are open; the engine is a binary library', ...(i.closedSymbols.length ? [`closed interface: ${i.closedSymbols.slice(0, 8).join(', ')}`] : [])],
      missing: ['the official build runs only on Windows x64 with the JieLi toolchain; no build was run here', 'whether a custom application may replace the sealed audio engine on the device is unknown'],
    });
  } else {
    out.push({ id: 'partial-source-sdk', status: 'unavailable', confidence: s ? 'verified-source' : 'measured', evidence: [s ? `API world is ${i.world}: it does not link the official SDK library` : 'no source tree: the SDK interface in use cannot be read'], missing: s ? [] : ['source, or symbol names recovered from the binary'] });
  }

  // ---- binary inspection ---------------------------------------------------------------------
  const b = i.binary;
  if (!b) {
    out.push({ id: 'binary-inspection', status: i.packageProblem ? 'blocked' : 'unavailable', confidence: 'measured', evidence: [i.packageProblem ?? 'no package was analysed for this version'], missing: [i.packageProblem ? 'a package this codec can parse (see the finding)' : 'the .fwsc package (download or import it)'] });
  } else if (b.disassembler !== 'wasm' || b.functions === 0) {
    out.push({ id: 'binary-inspection', status: 'partial', confidence: 'measured', evidence: [`package parsed (${b.packageBytes} bytes, identity ${b.identity ?? 'none'}, CRC ${b.crcOk === null ? 'not checked' : b.crcOk ? 'ok' : 'mismatch'})`, 'regions and strings only'], missing: [b.disassembler !== 'wasm' ? 'the disassembler module (run scripts/build-anatomy.mjs)' : 'a recognisable application area with an entry point'] });
  } else {
    out.push({
      id: 'binary-inspection', status: 'available', confidence: 'measured',
      evidence: [`package parsed, CRC ${b.crcOk ? 'ok' : b.crcOk === false ? 'MISMATCH' : 'not checked'}`, `${b.functions} functions; control flow reaches ${b.reachedPct} % of the ${b.appBytes - b.paddingBytes} non-padding bytes of the application image (at most ${b.decodedPct} % decodes in a linear walk)`, `${b.strings} strings, ${b.assets} carved asset candidates`],
      missing: ['decompiled C (Ghidra is not installed; its pi32v2 module is early-stage)', `${(100 - b.reachedPct).toFixed(1)} % of the non-padding image is not reached by control flow (data, or code only reached through pointers)`, 'symbol names (no map file for this build)'],
    });
  }

  // ---- binary emulation (probe result comes from the Twin) ---------------------------------------
  if (!b) out.push({ id: 'binary-emulation', status: 'unavailable', confidence: 'measured', evidence: ['no package to run'], missing: ['the .fwsc package'] });
  else if (!i.probe) out.push({ id: 'binary-emulation', status: 'not-probed', confidence: 'unknown', evidence: ['no emulator probe result was supplied to this analysis'], missing: ['run the Twin compatibility probe (twin.compat) on this package and pass its result'] });
  else {
    const p = i.probe;
    const un = p.unsupported ?? [];
    out.push({
      id: 'binary-emulation', status: !p.booted || p.halted ? 'blocked' : un.length ? 'partial' : 'available', confidence: 'observed',
      evidence: [`probe ${p.probeId ?? '(no id)'} in ${p.emulator ?? 'the emulator'}: ${p.booted ? 'booted' : 'did not boot'}${p.halted ? ', halted' : ''}${p.audioFrames !== undefined ? `, ${p.audioFrames} audio frames` : ''}${p.litPixels !== undefined ? `, ${p.litPixels} lit LCD pixels` : ''}`, ...(p.notes ?? []).slice(0, 3)],
      missing: [...un.slice(0, 6).map((u) => `unsupported: ${u.what}${u.address !== undefined ? ` at 0x${u.address.toString(16)}` : ''}${u.count ? ` (${u.count}x)` : ''}`), 'a probe shows that this package started in this emulator build; it is not a statement of fidelity to the hardware'],
    });
  }

  // ---- behavioural reimplementation candidate ----------------------------------------------------
  const k = i.knownBehaviour;
  if (!s && !b) out.push({ id: 'behavioural-reimplementation', status: 'unavailable', confidence: 'measured', evidence: ['nothing analysed'], missing: ['a package or a source tree'] });
  else {
    const licenceNote = i.licence ? `licence of the original: ${i.licence}` : 'no licence stated for the original: treat as all rights reserved';
    out.push({
      id: 'behavioural-reimplementation', status: 'candidate', confidence: 'inferred',
      evidence: [`behaviour-level entities known: ${k.verified} from source, ${k.observed} observed at run time, ${k.inferred} inferred`, licenceNote],
      missing: [...(k.verified === 0 ? ['a behavioural reference: parameter lists, screens and control map are not established from source'] : []), ...(k.observed === 0 ? ['recorded reference behaviour (audio and LCD per input event) from the Twin to test a reimplementation against'] : []), 'nothing has been reimplemented: this marks what a reimplementation could start from'],
    });
  }
  return out;
}

/** Coarse capability class for the project model's FirmwareRef. */
export function capabilityClassOf(caps: readonly CapabilityFinding[], world: ApiWorld): 'full-source' | 'partial-source' | 'binary-only' | 'docs-only' {
  const st = (id: string): string => caps.find((c) => c.id === id)?.status ?? 'unavailable';
  if (st('full-source-import') === 'available' || (st('full-source-import') === 'partial' && world !== 'docs-only')) return 'full-source';
  if (st('partial-source-sdk') === 'available') return 'partial-source';
  if (st('binary-inspection') === 'available' || st('binary-inspection') === 'partial') return 'binary-only';
  return 'docs-only';
}

/** Blockers and concrete next steps derived from the capability findings and analysis findings. */
export function blockersOf(caps: readonly CapabilityFinding[], findings: readonly Finding[]): { blockers: string[]; nextSteps: string[] } {
  const blockers = findings.filter((f) => f.severity === 'blocker').map((f) => f.message);
  const nextSteps: string[] = [];
  for (const c of caps) if (c.status === 'not-probed' || c.status === 'blocked' || c.status === 'partial') for (const m of c.missing.slice(0, 2)) if (!nextSteps.includes(m)) nextSteps.push(m);
  for (const f of findings) if (f.nextStep && f.severity !== 'info' && !nextSteps.includes(f.nextStep)) nextSteps.push(f.nextStep);
  return { blockers, nextSteps: nextSteps.slice(0, 8) };
}

/**
 * Firmware Anatomy — shared model (pure types + small helpers; no node:, no DOM, no React).
 *
 * Every finding carries evidence and a confidence. The five capability classes the mandate separates are kept
 * as five separate findings per firmware; nothing here claims lossless source recovery or universal execution.
 */
import type { Confidence } from '@fm1box/project-model';

/** Version of the persisted analysis layout; a change invalidates cached analyses. */
export const ANATOMY_SCHEMA = 4;

// ---------------------------------------------------------------------------------------------
// Capabilities
// ---------------------------------------------------------------------------------------------

/** The five capabilities the mandate keeps separate. */
export type CapabilityId = 'full-source-import' | 'partial-source-sdk' | 'binary-inspection' | 'binary-emulation' | 'behavioural-reimplementation';
/**
 * available: established by this analysis · partial: works with stated gaps · candidate: possible in principle, nothing built ·
 * not-probed: needs a result this package does not produce (e.g. the Twin's emulator probe) · unavailable: the inputs do not exist ·
 * blocked: an external blocker (licence, missing tool) stands in the way.
 */
export type CapabilityStatus = 'available' | 'partial' | 'candidate' | 'not-probed' | 'unavailable' | 'blocked';

/** One capability finding: status, confidence, evidence and what is missing. */
export interface CapabilityFinding {
  id: CapabilityId;
  status: CapabilityStatus;
  confidence: Confidence;
  /** What the status rests on (file names, counts, probe output). */
  evidence: string[];
  /** What is missing for the next status up, as concrete items. */
  missing: string[];
}

/** Human labels of the capabilities. */
export const CAPABILITY_LABEL: Record<CapabilityId, string> = {
  'full-source-import': 'Full-source import',
  'partial-source-sdk': 'Partial-source SDK integration',
  'binary-inspection': 'Binary inspection',
  'binary-emulation': 'Binary emulation',
  'behavioural-reimplementation': 'Behavioural reimplementation candidate',
};
/** The capabilities in display order. */
export const CAPABILITY_IDS: readonly CapabilityId[] = ['full-source-import', 'partial-source-sdk', 'binary-inspection', 'binary-emulation', 'behavioural-reimplementation'];

/** Result of the Twin's `twin.compat` probe, accepted as input (never produced here). */
export interface TwinCompatProbe {
  /** Free-form probe id / tool call id, kept as the trace id of the evidence. */
  probeId?: string;
  booted: boolean;
  halted?: boolean;
  audioFrames?: number;
  litPixels?: number;
  /** Instructions or peripherals the emulator reported as unsupported. */
  unsupported?: Array<{ what: string; address?: number; count?: number }>;
  notes?: string[];
  emulator?: string;
  ranAt?: string;
}

// ---------------------------------------------------------------------------------------------
// API worlds
// ---------------------------------------------------------------------------------------------

/**
 * Which programming interface a firmware is written against. The worlds do not share tables
 * (button bit order differs between `official-sdk` and `fm1-base`, for instance).
 */
export type ApiWorld = 'official-sdk' | 'fm1-base' | 'felucca-platform' | 'felucca-bsp' | 'remote-fm1' | 'stock-binary' | 'binary-only' | 'docs-only' | 'unknown';

/** Human labels of the API worlds. */
export const API_WORLD_LABEL: Record<ApiWorld, string> = {
  'official-sdk': 'Official SDK (m-vave/fm1_open: fm1_* API, closed engine library)',
  'fm1-base': 'fm1-base platform (plat.h, app_init / app_render / app_frame)',
  'felucca-platform': 'Felucca-lineage platform (fm1_cstart, engine_t tables, platform.c)',
  'felucca-bsp': 'felucca-bsp board support package',
  'remote-fm1': 'RemoteFM1 remote-panel protocol',
  'stock-binary': 'M-VAVE stock firmware (binary only)',
  'binary-only': 'Binary package without matching source',
  'docs-only': 'Documentation / reverse-engineering notes',
  'unknown': 'Not established',
};

// ---------------------------------------------------------------------------------------------
// Evidence and entities
// ---------------------------------------------------------------------------------------------

/** Where a finding comes from: source lines, a binary address range, a runtime trace or a package item. */
export type EvidenceRef =
  | { type: 'source'; file: string; line: number; endLine: number; note?: string }
  | { type: 'binary'; address: number; endAddress: number; note?: string }
  | { type: 'trace'; traceId: string; note?: string }
  | { type: 'package'; item: string; note?: string };

/** Kinds of entities of the semantic model. */
export type EntityKind =
  | 'instrument' | 'dsp' | 'voice' | 'sequencer' | 'timing' | 'effect' | 'routing' | 'midi' | 'screen' | 'transition'
  | 'input' | 'storage' | 'driver' | 'init' | 'asset' | 'resource';

/** Entity kinds with labels and what each covers, in display order. */
export const ENTITY_KINDS: ReadonlyArray<{ id: EntityKind; label: string; covers: string }> = [
  { id: 'instrument', label: 'Instruments / engines', covers: 'sound sources and their parameter lists' },
  { id: 'dsp', label: 'DSP blocks', covers: 'oscillators, filters, envelopes, render kernels' },
  { id: 'voice', label: 'Voice allocation', covers: 'polyphony, stealing, voice state' },
  { id: 'sequencer', label: 'Sequencers / patterns', covers: 'steps, patterns, arpeggiators, song chains' },
  { id: 'timing', label: 'Timing / clock', covers: 'tempo, clock sources, tick handlers, sample rate, block size' },
  { id: 'effect', label: 'Effects', covers: 'reverb, delay, distortion, master processing' },
  { id: 'routing', label: 'Audio routing', covers: 'render entry points, mixers, buses, output path' },
  { id: 'midi', label: 'MIDI + SysEx', covers: 'MIDI in/out, callbacks, CC maps, SysEx frames' },
  { id: 'screen', label: 'Screens / pages', covers: 'pages, draw functions, page tables' },
  { id: 'transition', label: 'Transitions', covers: 'page changes and what triggers them' },
  { id: 'input', label: 'Input handlers', covers: 'which control does what' },
  { id: 'storage', label: 'Storage / presets', covers: 'flash layout, slots, preset formats and offsets' },
  { id: 'driver', label: 'Drivers / peripherals', covers: 'LCD, key scan, audio, USB, flash, timers, MMIO' },
  { id: 'init', label: 'Initialization order', covers: 'entry point and start-up call sequence' },
  { id: 'asset', label: 'Assets', covers: 'fonts, images, wavetables, samples, factory data' },
  { id: 'resource', label: 'Resource usage', covers: 'code and data size, RAM tables, largest functions' },
];

/** A parameter of an instrument / engine with its range and default as written. */
export interface EntityParam {
  name: string;
  min: number;
  max: number;
  default: number;
  /** enum value names, when the source names them */
  options?: string[];
  unit?: string;
  line?: number;
}

/** An item of the semantic model, with evidence, confidence and the extractor that produced it. */
export interface Entity {
  /** Stable within one analysis: `<kind>:<slug>`. */
  id: string;
  kind: EntityKind;
  name: string;
  /** One or two sentences: what it is / does. */
  summary: string;
  /** How well the *classification* in `kind` + `summary` is established (the cited lines themselves are always real). */
  confidence: Confidence;
  world: ApiWorld;
  /** Which extractor produced it, e.g. `official.sources`, `felucca.engine-table`, `heuristic.name`, `binary.entry`. */
  extractor: string;
  evidence: EvidenceRef[];
  /** `unknown` entities: the open question and the concrete next step. */
  question?: string;
  nextStep?: string;
  params?: EntityParam[];
  /** Related symbols (function names, table names). */
  symbols?: string[];
  /** Ids of related entities. */
  links?: string[];
  attrs?: Record<string, string | number | boolean | null>;
  /** Set when a runtime observation touched this entity. */
  observed?: { traceId: string; hits: number; note?: string };
}

/** Lower-case ASCII slug for ids and cache keys. */
export function slugify(text: string, max = 48): string {
  const s = text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return (s || 'x').slice(0, max);
}

/** Short human label of an evidence reference (file:line-range, address range, trace, package item). */
export function evidenceLabel(e: EvidenceRef): string {
  if (e.type === 'source') return e.endLine > e.line ? `${e.file}:${e.line}-${e.endLine}` : `${e.file}:${e.line}`;
  if (e.type === 'binary') return `0x${hex8(e.address)}-0x${hex8(e.endAddress)}`;
  if (e.type === 'trace') return `trace ${e.traceId}`;
  return `package ${e.item}`;
}

/** Eight-digit lower-case hexadecimal. */
export const hex8 = (n: number): string => (n >>> 0).toString(16).padStart(8, '0');
/** Hexadecimal with 0x prefix. */
export const hex = (n: number): string => '0x' + (n >>> 0).toString(16);

// ---------------------------------------------------------------------------------------------
// Analysis target, findings, summary
// ---------------------------------------------------------------------------------------------

/** What to analyse: a source tree and/or a package, with catalogue identity and licence. */
export interface AnalysisTarget {
  /** Catalogue id (hub:…, editor:…, mvave:…, github:owner/repo, local:…) or a caller-chosen id. */
  firmwareId: string;
  name: string;
  version: string;
  /** Source checkout (directory). */
  sourceDir?: string | null;
  /** `.fwsc` package, raw flash image or raw application image. */
  packagePath?: string | null;
  license?: string | null;
  origin?: string | null;
  url?: string | null;
  revision?: string | null;
  /** Family label for the matrix (e.g. "Felucca", "M-VAVE stock"). */
  family?: string | null;
  /** Declared by the catalogue, used only as a hint for the capability evidence. */
  sourceAvailability?: 'open' | 'closed' | 'unknown';
  emuProbe?: TwinCompatProbe | null;
  /** Map file from a real build of exactly this image (enables `verified-source` symbol names by address). */
  mapPath?: string | null;
}

/** A finding of an analysis (info, gap or blocker) with an optional next step. */
export interface Finding {
  id: string;
  severity: 'info' | 'gap' | 'blocker';
  area: 'package' | 'disassembly' | 'source' | 'semantic' | 'emulation' | 'licence' | 'tooling';
  message: string;
  /** Counts / addresses, kept small. */
  data?: Record<string, unknown>;
  nextStep?: string;
}

/** Counts of the source analysis. */
export interface SourceStats {
  files: number;
  sourceFiles: number;
  bytes: number;
  lines: number;
  functions: number;
  prototypes: number;
  types: number;
  macros: number;
  globals: number;
  includeEdges: number;
  callEdges: number;
  unresolvedCalls: number;
  approximateFunctions: number;
  scanned: number;
  reused: number;
  byRole: Record<string, number>;
  byLanguage: Record<string, number>;
  spdx: Record<string, number>;
  filesWithoutLicenceHeader: number;
}

/** Counts and coverage of the binary analysis. */
export interface BinaryStats {
  packageBytes: number;
  identity: string | null;
  parsed: boolean;
  crcOk: boolean | null;
  flashBytes: number;
  appBytes: number;
  appBase: number;
  entry: number | null;
  disassembler: 'wasm' | 'unavailable';
  /** Bytes of the app image covered by instructions reached by recursive traversal. */
  reachedBytes: number;
  /** Bytes covered by reached code plus linear decoding of the gaps. */
  decodedBytes: number;
  undecodableBytes: number;
  /** Share of the application image without padding (runs of 0xFF / 0x00) that control flow reaches. */
  reachedPct: number;
  /** Upper bound: reached code plus whatever else decodes in a linear walk (data can decode by accident). */
  decodedPct: number;
  paddingBytes: number;
  instructions: number;
  /** Instructions whose operands were filled from solved slots (text listing quality). */
  functions: number;
  functionsFromCalls: number;
  functionsFromPrologue: number;
  namedFunctions: number;
  strings: number;
  assets: number;
  undecodableRanges: number;
  fpuInstructions: number;
  indirectCalls: number;
  sweepMs: number;
}

/** Compact summary of one analysis (persisted as summary.json). */
export interface AnalysisSummary {
  schema: number;
  /** Cache key: `<firmware slug>@<version slug>-<content hash 12>`. */
  key: string;
  firmwareId: string;
  name: string;
  version: string;
  family: string | null;
  analyzedAt: string;
  contentHash: string;
  durationMs: number;
  world: ApiWorld;
  worldEvidence: string[];
  license: string | null;
  licenseEvidence: string[];
  origin: string | null;
  revision: string | null;
  hasSource: boolean;
  hasBinary: boolean;
  capabilities: CapabilityFinding[];
  /** Coarse capability class for the project model's FirmwareRef. */
  capabilityClass: 'full-source' | 'partial-source' | 'binary-only' | 'docs-only';
  source: SourceStats | null;
  binary: BinaryStats | null;
  entities: { total: number; byKind: Record<string, number>; byConfidence: Record<string, number> };
  /** Widget study (OP-10): drawing routines, UI elements, how many have constant geometry and map to a canvas widget. */
  ui: { primitives: number; screens: number; elements: number; withGeometry: number; convertible: number; source: 'source' | 'binary' } | null;
  cards: number;
  findings: Finding[];
  blockers: string[];
  nextSteps: string[];
}

/** A compact, self-contained retrieval card (≤ ~120 words) — also the record the agent's `docs.index` ingests. */
export interface KnowledgeCard {
  id: string;
  title: string;
  text: string;
  /** `anatomy:<analysis key>` plus the first evidence location. */
  source: string;
  lineRange: [number, number] | null;
  confidence: Confidence;
  kind: string;
  entityId: string | null;
  firmwareId: string;
  version: string;
}

/** Confidence levels from strongest to weakest. */
export const CONFIDENCE_ORDER: readonly Confidence[] = ['verified-source', 'measured', 'observed', 'decompiled', 'inferred', 'unknown'];

/** Count items by a key. */
export function countBy<T>(items: readonly T[], key: (t: T) => string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const it of items) { const k = key(it); out[k] = (out[k] ?? 0) + 1; }
  return out;
}

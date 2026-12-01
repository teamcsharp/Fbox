/**
 * Firmware Composer — shared model (pure: no node:, no DOM, no React).
 *
 * An EXTRACTION PLAN says what it takes to lift one element (an anatomy entity, a studied widget set) out of a
 * firmware: the transitive closure of what it uses, what it needs from its host, what it provides, the exact
 * files and line ranges to copy, every licence it pulls in, and a portability verdict with reasons.
 * A COMPOSITION (stored in `project.settings['composer']`) lists the elements picked from several firmwares and
 * the conflict resolutions the user chose. Nothing here claims an element works: verdicts are derived from the
 * source facts, and "works" is only ever claimed by a verification record (see `VerificationRecord`).
 */
import { z } from 'zod';
import type { Confidence } from '@fm1box/project-model';

export type { Confidence } from '@fm1box/project-model';

/** A parameter an element exposes (from the anatomy entity: name, range, default as written). */
export interface EntityParamLike { name: string; min: number; max: number; default: number; options?: string[]; unit?: string; line?: number }

/** Version of the persisted composition layout (`project.settings['composer']`). */
export const COMPOSER_SCHEMA = 1;
/** Settings key of the composition in the project document. */
export const COMPOSER_SETTINGS_KEY = 'composer';
/** Directory (project-relative) of the generated adapters and the composer host: compiled by the SDK. */
export const COMPOSER_SRC_DIR = 'src/composer';
/** Directory (project-relative) of the byte-identical upstream copies: NOT compiled directly (outside src/). */
export const COMPOSER_COPY_DIR = 'composer';

/**
 * Portability verdict of an element.
 *  portable     everything it uses is inside the copied closure or available on the FM1box target as is
 *  adaptable    it can be reused, but adapters are needed (listed in the plan)
 *  reimplement  it cannot be reused legitimately or technically (no source, licence, closed library):
 *               an FM1box-native reimplementation is proposed
 *  blocked      neither reuse nor reimplementation is possible here; `reasons` says exactly why
 */
export type Verdict = 'portable' | 'adaptable' | 'reimplement' | 'blocked';
/** The verdicts from best to worst. */
export const VERDICT_ORDER: readonly Verdict[] = ['portable', 'adaptable', 'reimplement', 'blocked'];

/** What an element is for the composer (from the anatomy entity kind or the widget study). */
export type ElementRole = 'instrument' | 'dsp' | 'effect' | 'sequencer' | 'midi' | 'screen' | 'widget' | 'control-map' | 'animation' | 'storage' | 'driver' | 'other';

/** How a selected element enters the project: copied source behind an adapter, an editable canvas component, or an FM1box-native reimplementation. */
export type ElementMode = 'source' | 'canvas' | 'reimplement';

/** One definition of the copied closure. */
export interface PlanMember {
  name: string;
  kind: 'function' | 'global' | 'type' | 'macro' | 'enum';
  file: string;
  line: number;
  endLine: number;
  isStatic: boolean;
  /** Why it is in the closure: a seed of the element, used by another member, or the rest of a whole-file copy. */
  reason: 'seed' | 'uses' | 'file';
  /** Member that pulled it in (first one found). */
  via?: string;
}

/** Category of a host requirement (what kind of adapter satisfies it). */
export type RequirementCategory = 'lcd' | 'audio' | 'input' | 'midi' | 'storage' | 'timer' | 'libc' | 'generated' | 'host-contract' | 'state' | 'build-define' | 'platform' | 'unknown';

/** Something the element uses that it does not bring with it. */
export interface HostRequirement {
  symbol: string;
  kind: 'function' | 'global' | 'macro' | 'type' | 'include' | 'unknown';
  category: RequirementCategory;
  /** Where the original defines it (boundary files), when it is in the tree. */
  definedAt: string | null;
  /** Members that use it (first few). */
  usedBy: string[];
  /** Adapter that satisfies it, or null when nothing in the adapter library does (manual work). */
  adapter: string | null;
  note: string;
}

/** A file the plan copies (or only reads facts from). */
export interface PlanFile {
  path: string;
  role: string;
  /** SPDX / licence text of this file and where that comes from. */
  licence: string | null;
  licenceEvidence: string;
  lines: number;
  /** `whole`: byte-identical copy; `ranges`: only the listed line ranges, assembled; `none`: facts only. */
  copy: 'whole' | 'ranges' | 'none';
  ranges: Array<[number, number]>;
  /** A `.c` file the tree #includes from another file (a unity-build unit): never compiled on its own. */
  includeUnit: boolean;
  bytes: number;
}

/** An adapter the element needs before it can run on the FM1box target. */
export interface AdapterNeed {
  id: string;
  kind: 'contract' | 'lcd' | 'audio' | 'midi' | 'input' | 'storage' | 'timer' | 'tables' | 'state' | 'defines' | 'namespace' | 'include-shim' | 'manual';
  description: string;
  /** The composer generates it (otherwise it is manual work, listed with what it must provide). */
  generated: boolean;
  evidence?: string;
}

/** Licence consequences of copying the element. */
export interface PlanLicences {
  /** Licence of the element's own files. */
  component: string | null;
  /** Every licence the copied files carry, with the files. */
  pulledIn: Array<{ licence: string; files: string[]; family: LicenceFamily }>;
  /** Licence the firmware becomes when this element is in it (with the FM1box platform). */
  resultIfAdded: string;
  /** May it be copied at all (stated, reusable terms)? */
  reusable: boolean;
  notes: string[];
}

/** Static resource estimate of the element (inferred from source facts; replaced by measurements after a build). */
export interface PlanBudget {
  /** Code estimate from function lines (inferred). */
  codeBytes: number;
  /** Initialised and zeroed RAM (non-const globals with a computable size). */
  ramBytes: number;
  /** Const tables (flash). */
  flashDataBytes: number;
  /** Buffers placed in a named section (e.g. `.pool`). */
  sectionBytes: Record<string, number>;
  /** Globals whose size could not be computed. */
  unknownSizes: string[];
  confidence: 'inferred';
}

/** A proposed FM1box-native replacement (no code of the original copied). */
export interface ReimplementationProposal {
  kind: 'dsp-graph' | 'canvas-component' | 'control-map' | 'motion' | 'none';
  /** Built-in instrument template id (`fm1box.*`) for a DSP graph. */
  template?: string;
  /** Anatomy widget-study screen id for a canvas component. */
  widgetScreenId?: string;
  why: string;
}

/** The result of `composer.plan`: everything it takes to lift one element out of a firmware. */
export interface ExtractionPlan {
  schema: 1;
  /** `<analysis key>#<entity id>` */
  id: string;
  firmware: { id: string; name: string; version: string; key: string; licence: string | null; world: string; revision: string | null };
  entity: { id: string; kind: string; name: string; confidence: Confidence; summary: string };
  role: ElementRole;
  members: PlanMember[];
  files: PlanFile[];
  requires: {
    host: HostRequirement[];
    missingIncludes: Array<{ include: string; from: string; generator: string | null }>;
    /** Interrupt / timing context the element assumes (attributes, ISR names, block sizes). */
    context: string[];
    buffers: Array<{ name: string; bytes: number | null; section: string | null; where: string }>;
    state: { reads: string[]; writes: string[] };
    init: string[];
    controls: Array<{ control: string; mappedTo: string | null; via: string; action: string; where: string }>;
    storage: Array<{ symbol: string; detail: string; where: string }>;
    buildDefines: Array<{ name: string; default: string | null; where: string }>;
    /** How the original's own host code calls the seeds: order, argument texts, before / inside its main loop. */
    hostCalls: Array<{ fn: string; caller: string; where: string; line: number; args: string[]; beforeLoop: boolean; inLoop: boolean }>;
  };
  provides: { functions: string[]; tables: string[]; params: EntityParamLike[]; entry: string[] };
  licences: PlanLicences;
  budget: PlanBudget;
  verdict: Verdict;
  reasons: string[];
  adapters: AdapterNeed[];
  reimplementation: ReimplementationProposal | null;
  /** Upstream tests in the tree that exercise these files (candidates for the independent component test). */
  upstreamTests: Array<{ file: string; golden: string | null }>;
  caveats: string[];
  /** How well the closure is established (name-based call graph, macros not expanded, …). */
  confidence: Confidence;
}

// ---------------------------------------------------------------------------------------------
// Licences
// ---------------------------------------------------------------------------------------------

/** Licence families the compatibility rules work on. */
export type LicenceFamily = 'permissive' | 'font' | 'weak-copyleft' | 'gpl2-only' | 'gpl3' | 'agpl3' | 'proprietary' | 'none' | 'unknown';

// ---------------------------------------------------------------------------------------------
// Composition (persisted in project.settings['composer'])
// ---------------------------------------------------------------------------------------------

/** One element picked for the composition. */
export const CompositionElement = z.object({
  id: z.string().regex(/^[a-z][a-z0-9_]{1,30}$/),
  firmwareId: z.string(),
  firmwareName: z.string(),
  version: z.string(),
  analysisKey: z.string(),
  entityId: z.string(),
  /** Widget-study screen id when the element is a studied widget set. */
  widgetScreenId: z.string().optional(),
  name: z.string(),
  role: z.enum(['instrument', 'dsp', 'effect', 'sequencer', 'midi', 'screen', 'widget', 'control-map', 'animation', 'storage', 'driver', 'other']),
  mode: z.enum(['source', 'canvas', 'reimplement']),
  /** C identifier prefix for namespacing (`<prefix>_…`). */
  prefix: z.string().regex(/^[a-z][a-z0-9_]{0,20}$/),
  licence: z.string().nullable(),
  verdict: z.enum(['portable', 'adaptable', 'reimplement', 'blocked']),
  /** Element-specific options (preset, gain, build-time defines, extra entity ids, …). */
  options: z.record(z.string(), z.unknown()).default(() => ({})),
  addedAt: z.string(),
});
export type CompositionElement = z.infer<typeof CompositionElement>;

/** A resolution the user picked for a conflict. */
export const ConflictResolution = z.object({
  conflictId: z.string(),
  action: z.enum(['rename', 'reassign', 'mixer', 'relocate', 'drop', 'scope', 'pages', 'accept']),
  /** e.g. the control id to reassign to, the new prefix, the storage offset. */
  value: z.union([z.string(), z.number()]).optional(),
  at: z.string(),
});
export type ConflictResolution = z.infer<typeof ConflictResolution>;

/** The persisted composition. */
export const ComposerSettings = z.object({
  version: z.literal(COMPOSER_SCHEMA).default(COMPOSER_SCHEMA),
  /** Firmware ids on the favourites shelf. */
  favourites: z.array(z.string()).default(() => []),
  elements: z.array(CompositionElement).default(() => []),
  resolutions: z.array(ConflictResolution).default(() => []),
  /** Result of the last adapter generation (paths are project-relative). */
  generated: z.object({ at: z.string(), mode: z.enum(['app', 'ext']), files: z.array(z.string()), digest: z.string() }).nullable().default(null),
  /** Summary of the last verification. */
  lastVerification: z.object({ at: z.string(), pass: z.number(), fail: z.number(), blocked: z.number(), recordPath: z.string().nullable() }).nullable().default(null),
});
export type ComposerSettings = z.infer<typeof ComposerSettings>;

/** The composition of a project (defaults when none was saved; invalid data is reported, not silently dropped). */
export function readComposition(settings: Record<string, unknown> | undefined): { composition: ComposerSettings; problem: string | null } {
  const raw = settings?.[COMPOSER_SETTINGS_KEY];
  if (raw === undefined) return { composition: ComposerSettings.parse({}), problem: null };
  const r = ComposerSettings.safeParse(raw);
  if (r.success) return { composition: r.data, problem: null };
  return { composition: ComposerSettings.parse({}), problem: `project.settings.composer is invalid: ${r.error.issues.slice(0, 3).map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}` };
}

// ---------------------------------------------------------------------------------------------
// Conflicts
// ---------------------------------------------------------------------------------------------

/** One finding of `composer.analyze`. */
export interface Conflict {
  id: string;
  kind: 'symbol' | 'audio-owner' | 'lcd-owner' | 'control' | 'storage' | 'budget' | 'licence' | 'app-entry' | 'verdict' | 'missing-plan';
  severity: 'blocking' | 'warning' | 'info';
  message: string;
  elements: string[];
  /** One-click resolutions, the first is the default the generator applies when none was picked. */
  resolutions: Array<{ action: ConflictResolution['action']; label: string; value?: string | number }>;
  /** The resolution in effect (picked by the user, or the automatic default). */
  resolved: { action: ConflictResolution['action']; value?: string | number; by: 'user' | 'default' } | null;
}

/** One row of the control-assignment table (FM-1 control → what it does in the composition). */
export interface ControlAssignment {
  controlId: string;
  event: string;
  scope: string;
  element: string;
  action: string;
  source: 'element' | 'controlMap' | 'host';
}

/** Budget totals of a composition against the hardware profile (unknown profile facts stay null). */
export interface CompositionBudget {
  codeBytes: number;
  ramBytes: number;
  flashDataBytes: number;
  sectionBytes: Record<string, number>;
  /** FM1box platform + host overhead measured on the template build (evidence path). */
  platform: { appBytes: number; ramBytes: number; evidence: string };
  limits: { appFlashBytes: number | null; ramBytes: number | null };
  appFlashUsePct: number | null;
  ramUsePct: number | null;
  confidence: 'inferred';
}

/** Result of `composer.analyze`. */
export interface CompositionAnalysis {
  elements: number;
  conflicts: Conflict[];
  blocking: number;
  controls: ControlAssignment[];
  freeControls: string[];
  licences: { result: string; families: Record<string, string[]>; conflicts: string[] };
  budget: CompositionBudget;
  mode: 'app' | 'ext';
  notes: string[];
}

// ---------------------------------------------------------------------------------------------
// Verification
// ---------------------------------------------------------------------------------------------

/** One check of `composer.verify` (component or integration level), with the numbers it rests on. */
export interface VerificationCheck {
  id: string;
  level: 'component' | 'integration' | 'regression';
  element: string | null;
  what: string;
  status: 'PASS' | 'FAIL' | 'BLOCKED';
  /** Measured values and the tolerances they were held to. */
  measured: Record<string, unknown>;
  tolerances: Record<string, unknown>;
  evidence: string[];
  reason?: string;
}

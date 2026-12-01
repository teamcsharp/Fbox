/**
 * Component manifests: the typed catalogue entry for every node type, built-in instrument and inventoried
 * firmware engine (mandate §7). Built-in node manifests are derived from the kernel definitions, so ports,
 * parameter ranges and costs can never drift from the code that runs.
 */
import { z } from 'zod';
import { Confidence, ParamDef, PortKind, Preset, Provenance } from '@fm1box/project-model';
import { kernelCost } from './compiler';
import type { CheckedKernel } from './lang';
import { builtinKernels } from './library';

/** Schema of a component port as shown in the catalogue (hidden kernel ports are omitted). */
export const ComponentPort = z.object({
  id: z.string(),
  name: z.string(),
  kind: PortKind,
  direction: z.enum(['in', 'out']),
  required: z.boolean().default(false),
  /** Value of an unconnected control/event input. */
  default: z.number().optional(),
  description: z.string().optional(),
});
export type ComponentPort = z.infer<typeof ComponentPort>;

/** Schema of a component parameter: a project-model ParamDef plus static / modulatable flags. */
export const ComponentParam = ParamDef.extend({
  /** Compile-time parameter: not modulatable; changing it needs a recompile. */
  static: z.boolean().default(false),
  /** A control edge may target this parameter. */
  modulatable: z.boolean().default(true),
});
export type ComponentParam = z.infer<typeof ComponentParam>;

/** Resource cost of one instance. Labelled `inferred` until measured on a device. */
export const ResourceCost = z.object({
  /** RAM of the state struct per instance (per voice for per-voice nodes), bytes. */
  stateBytes: z.number().int(),
  /** Delay-line / table RAM per instance at default settings, bytes. */
  bufferBytes: z.number().int(),
  /** Estimated code size of the kernel on the target, bytes. */
  codeBytes: z.number().int(),
  /** Weighted operation count per output frame. */
  opsPerSample: z.number(),
  confidence: Confidence,
  basis: z.string(),
});
export type ResourceCost = z.infer<typeof ResourceCost>;

/** Schema of a per-target support claim. `unverified` means code exists but has not been built / run there. */
export const TargetSupport = z.object({
  /** `host-ts`: generated TypeScript; `host-interp`: IR interpreter; `target-c`: generated C99; `fm1-device`: runs on the instrument. */
  target: z.enum(['host-ts', 'host-interp', 'target-c', 'fm1-device', 'web-simulator']),
  status: z.enum(['supported', 'unverified', 'unsupported']),
  note: z.string().optional(),
});
export type TargetSupport = z.infer<typeof TargetSupport>;

/** Schema of a suggested hardware-control mapping for a parameter (knob slot and optional MIDI CC 0..127). */
export const ControlHint = z.object({
  param: z.string(),
  /** Suggested encoder/knob position (0-based) on an instrument page; a hint only. */
  slot: z.number().int(),
  label: z.string(),
  cc: z.number().int().min(0).max(127).optional(),
});
export type ControlHint = z.infer<typeof ControlHint>;

/** Schema of one sourced claim about an engine: the claim, where it is established (`cite`), and how firmly. */
export const EvidenceItem = z.object({ claim: z.string(), cite: z.string(), confidence: Confidence });
export type EvidenceItem = z.infer<typeof EvidenceItem>;

/** Extra facts for engines inventoried from firmware/SDK sources (never FM1box originals). */
export const EngineInfo = z.object({
  /** Always `source`: usable in a project only as a reference to firmware/SDK code, not as an FM1box graph. */
  kind: z.literal('source'),
  /** The symbol / enum value that selects the engine upstream. */
  symbol: z.string(),
  /** How the engine exists on the FM-1 itself. */
  device: z.enum(['proprietary-on-device', 'open-source', 'not-on-official-firmware']),
  /** How the engine exists in source form. */
  source: z.enum(['open-source-simulator', 'open-source', 'none']),
  sourceLicense: z.string(),
  upstreamOrigin: z.string().optional(),
  files: z.array(z.string()),
  entryPoints: z.array(z.string()).default([]),
  voices: z.number().int().nullable(),
  parts: z.array(z.object({ id: z.string(), name: z.string(), params: z.array(ComponentParam) })).default([]),
  evidence: z.array(EvidenceItem),
  unknowns: z.array(z.string()).default([]),
});
export type EngineInfo = z.infer<typeof EngineInfo>;

/**
 * Schema of a catalogue entry: a node type, an FM1box instrument template or an inventoried firmware engine,
 * with its ports, parameters, presets, estimated cost, per-target support and provenance.
 */
export const ComponentManifest = z.object({
  id: z.string(),
  name: z.string(),
  category: z.string(),
  /** `node`: a DSP graph node type; `instrument`: an FM1box graph template; `engine`: an inventoried firmware engine. */
  kind: z.enum(['node', 'instrument', 'engine']),
  /** Who made it. Only `official` entries are capabilities of the official firmware. */
  tier: z.enum(['fm1box-builtin', 'official', 'community', 'custom']),
  description: z.string().default(''),
  ports: z.array(ComponentPort).default([]),
  params: z.array(ComponentParam).default([]),
  presets: z.array(Preset).default([]),
  /** Other components, library functions and tables this one needs. */
  dependencies: z.array(z.string()).default([]),
  controlHints: z.array(ControlHint).default([]),
  cost: ResourceCost.optional(),
  targets: z.array(TargetSupport).default([]),
  provenance: Provenance,
  license: z.string(),
  tags: z.array(z.string()).default([]),
  engine: EngineInfo.optional(),
});
export type ComponentManifest = z.infer<typeof ComponentManifest>;

/** Provenance stamped on every FM1box built-in kernel / instrument (origin `fm1box-builtin`, no upstream code). */
export const BUILTIN_PROVENANCE: Provenance = {
  origin: 'fm1box-builtin',
  license: 'FM1box',
  confidence: 'verified-source',
  note: 'FM1box original kernel, written for this project in the FM1box kernel language; no upstream code.',
};
const COST_BASIS = 'Counted from the kernel IR (4-byte fields; ~6 code bytes per IR node assumed; weighted operation count). Not measured on hardware.';

/** Manifest of a kernel (built-in or custom). */
export function manifestFromKernel(k: CheckedKernel, tier: 'fm1box-builtin' | 'custom' = 'fm1box-builtin'): ComponentManifest {
  const { def } = k;
  const cost = kernelCost(k);
  const params: ComponentParam[] = def.params.map((p) => ({
    id: p.id, name: p.name, type: p.type ?? 'float', min: p.min, max: p.max, default: p.default, curve: p.curve ?? 'linear',
    ...(p.step !== undefined ? { step: p.step } : {}), ...(p.unit ? { unit: p.unit } : {}), ...(p.options ? { options: p.options } : {}),
    static: !!p.static, modulatable: !p.static,
  }));
  const knobs = params.filter((p) => !p.static && (p.type === 'float' || p.type === 'int')).slice(0, 4);
  const defaults: Record<string, number> = {};
  for (const p of def.params) defaults[p.id] = p.default;
  return {
    id: def.id, name: def.name, category: def.category, kind: 'node', tier, description: def.description,
    ports: [
      ...def.inputs.filter((p) => !p.hidden).map((p) => ({ id: p.id, name: p.name ?? p.id, kind: p.kind, direction: 'in' as const, required: !!p.required, ...(p.kind !== 'audio' ? { default: p.default ?? 0 } : {}) })),
      ...def.outputs.filter((p) => !p.hidden).map((p) => ({ id: p.id, name: p.name ?? p.id, kind: p.kind, direction: 'out' as const, required: false })),
    ],
    params,
    presets: def.params.length ? [{ id: 'default', name: 'Default', values: defaults }] : [],
    dependencies: [...k.uses.fns.map((f) => `fn:${f}`), ...k.uses.tables.map((t) => `table:${t}`), ...(def.resources ?? []).map((r) => `asset:${r.kind}`)],
    controlHints: knobs.map((p, slot) => ({ param: p.id, slot, label: p.name })),
    cost: { stateBytes: cost.stateBytes, bufferBytes: cost.bufferBytes, codeBytes: cost.codeBytes, opsPerSample: cost.opsPerSample, confidence: 'inferred', basis: COST_BASIS },
    targets: tier === 'custom'
      ? [
        { target: 'host-interp', status: 'supported', note: 'Runs through the IR interpreter on the host (slower than built-in nodes).' },
        { target: 'target-c', status: 'unverified', note: 'C is generated from the same IR; not yet compiled for or run on an FM-1.' },
      ]
      : [
        { target: 'host-ts', status: 'supported', note: 'Generated TypeScript kernel (float32 arithmetic).' },
        { target: 'host-interp', status: 'supported', note: 'Bit-identical to the generated kernel (tested).' },
        { target: 'target-c', status: 'unverified', note: 'C99 from the same IR; host/target equivalence unverified until built with the vendor toolchain and compared.' },
        { target: 'fm1-device', status: 'unverified', note: 'Never run on hardware.' },
      ],
    provenance: tier === 'custom' ? { origin: 'user', confidence: 'verified-source', note: 'Custom kernel defined in this project.' } : BUILTIN_PROVENANCE,
    license: tier === 'custom' ? 'project' : 'FM1box',
    tags: [def.category, ...(def.scope === 'global' ? ['global'] : []), ...(def.breaksCycle ? ['feedback'] : [])],
  };
}

let nodeManifests: ComponentManifest[] | null = null;
/** Manifests of all built-in node types. */
export function builtinNodeManifests(): ComponentManifest[] {
  nodeManifests ??= builtinKernels().map((k) => manifestFromKernel(k));
  return nodeManifests;
}
/** Manifest of a built-in node type by kernel id (e.g. `osc.sine`); undefined for custom kernels. */
export function getNodeManifest(id: string): ComponentManifest | undefined {
  return builtinNodeManifests().find((m) => m.id === id);
}

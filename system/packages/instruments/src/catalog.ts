/**
 * The instrument / component catalogue: FM1box built-in instruments (graph templates), built-in node
 * types, the engines of the official firmware and community engines — each a ComponentManifest with a
 * clear `tier`, so a proposed or FM1box-made engine is never shown as an official capability.
 */
import { newId, type DspGraph, type FirmwareRef, type Instrument, type Project } from '@fm1box/project-model';
import { compileGraph } from './compiler';
import { BUILTIN_PROVENANCE, builtinNodeManifests, type ComponentManifest } from './manifest';
import { COMMUNITY_ENGINES, OFFICIAL_ENGINES } from './official';
import { INSTRUMENT_TEMPLATES, getInstrumentTemplate, type InstrumentTemplate } from './patches';

function templateManifest(t: InstrumentTemplate): ComponentManifest {
  const graph = t.build('catalog');
  const compiled = compileGraph(graph);
  const r = compiled.resources;
  return {
    id: t.id, name: t.name, category: t.category, kind: 'instrument', tier: 'fm1box-builtin', description: t.description,
    ports: [
      { id: 'midi', name: 'MIDI in', kind: 'event', direction: 'in', required: false },
      { id: 'l', name: 'Left', kind: 'audio', direction: 'out', required: false },
      { id: 'r', name: 'Right', kind: 'audio', direction: 'out', required: false },
    ],
    params: graph.params.map(({ targets: _targets, ...p }) => ({ ...p, static: false, modulatable: false })),
    presets: t.presets,
    dependencies: [...new Set(graph.nodes.map((n) => `node:${n.type}`))],
    controlHints: graph.params.slice(0, 4).map((p, slot) => ({ param: p.id, slot, label: p.name, ...(p.cc !== undefined ? { cc: p.cc } : {}) })),
    ...(r ? {
      cost: {
        stateBytes: r.ramBytes, bufferBytes: r.nodes.reduce((s, n) => s + n.bufferBytes, 0), codeBytes: r.flashBytes, opsPerSample: r.opsPerSample,
        confidence: 'inferred' as const, basis: `Whole graph, ${r.voices || 1} voice(s), all active. ${r.basis}`,
      },
    } : {}),
    targets: [
      { target: 'host-ts', status: 'supported', note: 'Plays in the Twin through GraphProcessor.' },
      { target: 'target-c', status: 'unverified', note: 'C is generated; not built for or run on an FM-1.' },
      { target: 'fm1-device', status: 'unverified', note: 'Never run on hardware.' },
    ],
    provenance: { ...BUILTIN_PROVENANCE, note: 'FM1box original instrument built from FM1box kernels. Not an engine of the official firmware.' },
    license: 'FM1box',
    tags: t.tags,
  };
}

let cache: ComponentManifest[] | null = null;
/** Every catalogue entry: instruments first, then engines, then node types. */
export function allComponents(): ComponentManifest[] {
  cache ??= [...INSTRUMENT_TEMPLATES.map(templateManifest), ...OFFICIAL_ENGINES, ...COMMUNITY_ENGINES, ...builtinNodeManifests()];
  return cache;
}
/** Full manifest of one catalogue entry by id (an instrument such as `fm1box.fmBell`, an engine, or a node type such as `osc.sine`), or undefined. */
export function getComponent(id: string): ComponentManifest | undefined {
  return allComponents().find((c) => c.id === id);
}

/** Filters for `searchCatalog()`; all given filters must match. */
export interface CatalogQuery {
  /** Space-separated words, all of which must occur (case-insensitive). */
  query?: string;
  kind?: ComponentManifest['kind'];
  tier?: ComponentManifest['tier'];
  category?: string;
  /** Maximum entries returned (default 40); `total` still counts every hit. */
  limit?: number;
}

/** Compact search result row (the full manifest is available through `getComponent`). */
export interface CatalogEntry {
  id: string;
  name: string;
  kind: ComponentManifest['kind'];
  tier: ComponentManifest['tier'];
  category: string;
  license: string;
  /** First sentence of the description, cut to 140 characters. */
  summary: string;
  /** Engines only: how it exists on the device. */
  device?: string;
}

/** Reduce a manifest to its search-result row. */
export function toEntry(c: ComponentManifest): CatalogEntry {
  const first = c.description.split(/(?<=[.:])\s/)[0] ?? '';
  return {
    id: c.id, name: c.name, kind: c.kind, tier: c.tier, category: c.category, license: c.license,
    summary: first.length > 140 ? `${first.slice(0, 137)}...` : first,
    ...(c.engine ? { device: c.engine.device } : {}),
  };
}

/**
 * Search the catalogue: all words of `query` must occur in the id, name, category, tier, tags or
 * description. For instruments and engines the namespace of the id ("fm1box.", "official.") is not
 * searched, so "fm" finds FM instruments rather than everything FM1box made.
 */
export function searchCatalog(q: CatalogQuery = {}, source: ComponentManifest[] = allComponents()): { total: number; entries: CatalogEntry[] } {
  const words = (q.query ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  const key = (c: ComponentManifest): string => `${c.kind === 'node' ? c.id : c.id.slice(c.id.indexOf('.') + 1)} ${c.name}`.toLowerCase();
  const hits = source.filter((c) => {
    if (q.kind && c.kind !== q.kind) return false;
    if (q.tier && c.tier !== q.tier) return false;
    if (q.category && c.category !== q.category) return false;
    if (!words.length) return true;
    const hay = `${key(c)} ${c.category} ${c.tier === 'fm1box-builtin' ? 'builtin' : c.tier} ${c.tags.join(' ')} ${c.description}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
  // rank: name/id matches before description-only matches
  const score = (c: ComponentManifest): number => (words.some((w) => key(c).includes(w)) ? 0 : 1);
  hits.sort((a, b) => score(a) - score(b));
  return { total: hits.length, entries: hits.slice(0, q.limit ?? 40).map(toEntry) };
}

/** Project objects created by `instantiateInstrument()`; the caller adds them to the project (nothing is written here). */
export interface Instantiated {
  instrument: Instrument;
  /** Built-in instruments only: the instrument's DSP graph. */
  graph?: DspGraph;
  /** Firmware reference to add when the project does not have it yet (source engines). */
  firmware?: FirmwareRef;
}

/** Project firmware-reference id of the official M-VAVE FM1 Open SDK / firmware (source of `official` engines). */
export const OFFICIAL_FIRMWARE_ID = 'upstream-m-vave-fm1_open';
/** Project firmware-reference id of the community Felucca firmware (source of `community` engines). */
export const FELUCCA_FIRMWARE_ID = 'upstream-hugelton-felucca';

/**
 * Create the project objects for a catalogue entry.
 *  - built-in instrument  -> Instrument (kind `graph`) + its DspGraph
 *  - official / community engine -> Instrument (kind `source`) pointing at the upstream firmware; no graph
 * Node types cannot be instantiated as instruments (add them to a graph instead).
 * The name is made unique among the project's instruments by appending " 2", " 3", …
 * Pure: returns new objects and never mutates `project`. Throws for an unknown id or a node type.
 */
export function instantiateInstrument(catalogId: string, project: Project | null, opts: { name?: string; instrumentId?: string; graphId?: string } = {}): Instantiated {
  const entry = getComponent(catalogId);
  if (!entry) throw new Error(`No catalogue entry "${catalogId}"`);
  const instrumentId = opts.instrumentId ?? newId('ins');
  const taken = new Set(Object.values(project?.instruments ?? {}).map((i) => i.name));
  let name = opts.name ?? entry.name;
  for (let n = 2; taken.has(name); n++) name = `${opts.name ?? entry.name} ${n}`;
  if (entry.kind === 'instrument') {
    const template = getInstrumentTemplate(catalogId)!;
    const graphId = opts.graphId ?? newId('gr');
    const graph = { ...template.build(graphId), name };
    return {
      graph,
      instrument: {
        id: instrumentId, name, category: entry.category, kind: 'graph', graphId, presets: template.presets.map((p) => ({ ...p, values: { ...p.values } })),
        screenIds: [], provenance: { ...entry.provenance, path: catalogId },
      },
    };
  }
  if (entry.kind === 'engine' && entry.engine) {
    const official = entry.tier === 'official';
    const firmwareId = official ? OFFICIAL_FIRMWARE_ID : FELUCCA_FIRMWARE_ID;
    const firmware: FirmwareRef | undefined = project?.firmware.some((f) => f.id === firmwareId) ? undefined : {
      id: firmwareId,
      name: official ? 'FM1 Open (official SDK and firmware)' : 'Felucca (community firmware)',
      role: 'donor',
      capability: official ? 'partial-source' : 'full-source',
      provenance: { ...entry.provenance, path: undefined, note: official ? 'Open APP + proprietary engine binary (sdk/lib/libfm1_engine.a).' : 'Community firmware; engines in hugelton/Felucca-Engines (MIT).' },
    };
    return {
      firmware,
      instrument: {
        id: instrumentId, name, category: entry.category, kind: 'source',
        sourceRef: { firmwareId, symbol: entry.engine.symbol, files: entry.engine.files },
        presets: entry.presets.map((p) => ({ ...p, values: { ...p.values } })), screenIds: [], provenance: { ...entry.provenance },
      },
    };
  }
  throw new Error(`"${catalogId}" is a ${entry.kind}; only instruments and engines can be added to a project (add node types to a graph)`);
}

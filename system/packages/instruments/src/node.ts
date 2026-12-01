/**
 * @fm1box/instruments/node — main-process tools for instruments and DSP graphs. Every manual editor
 * operation is also a structured, schema-validated tool with compact results (small models read them).
 * Edits go through host.apply(command, ctx) so they are attributed (user / agent) and undoable.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, posix } from 'node:path';
import { z } from 'zod';
import { cmd, getHardwareProfile, newId, type Command, type DspEdge, type DspGraph, type HardwareProfile, type Instrument, type Project } from '@fm1box/project-model';
import { defineTool, fail, type HostServices, type ToolContext, type ToolDef, type ToolRegistry } from '@fm1box/tools';
import { analyzeAudio, compareAudio, type StereoBuffer } from './analysis';
import { getComponent, instantiateInstrument, searchCatalog, toEntry } from './catalog';
import { currentValues, customKernelsOf, dspCmd, nodeParamDef, resolveValues, sampleSlots, type GraphParam } from './commands';
import { compileGraph, type CompileOptions, type Finding } from './compiler';
import { emitGraphC } from './emit-c';
import { KernelError, type CheckedKernel } from './lang';
import { manifestFromKernel, type ComponentManifest, type ComponentParam } from './manifest';
import { getInstrumentTemplate } from './patches';
import { checkCustomKernel, KernelSet } from './registry';
import { decodeWav, encodeWav, MAX_RENDER_SECONDS, renderPlan, type MidiScript } from './render';

const sha256 = (data: Uint8Array | string): string => createHash('sha256').update(data).digest('hex');
const slug = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'render';
const round = (x: number, digits = 4): number => { const m = 10 ** digits; return Math.round(x * m) / m; };

const MidiEventSchema = z.discriminatedUnion('type', [
  z.object({ t: z.number().min(0), type: z.literal('noteOn'), note: z.number().int().min(0).max(127), velocity: z.number().int().min(1).max(127).optional() }),
  z.object({ t: z.number().min(0), type: z.literal('noteOff'), note: z.number().int().min(0).max(127) }),
  z.object({ t: z.number().min(0), type: z.literal('cc'), controller: z.number().int().min(0).max(127), value: z.number().int().min(0).max(127) }),
  z.object({ t: z.number().min(0), type: z.literal('bend'), value: z.number().min(-1).max(1) }),
  z.object({ t: z.number().min(0), type: z.literal('param'), id: z.string(), value: z.number() }),
  z.object({ t: z.number().min(0), type: z.literal('preset'), values: z.record(z.string(), z.number()) }),
  z.object({ t: z.number().min(0), type: z.literal('allNotesOff') }),
]);
/** MIDI event script: times in seconds; `notes` is shorthand for note-on/off pairs. */
export const MidiScriptSchema = z.object({
  duration: z.number().positive().max(120).describe('Length of the render in seconds'),
  events: z.array(MidiEventSchema).max(5000).default([]),
  notes: z.array(z.object({ t: z.number().min(0), note: z.number().int().min(0).max(127), dur: z.number().positive(), vel: z.number().int().min(1).max(127).default(100) })).max(2000).default([])
    .describe('Shorthand: each entry becomes a noteOn at t and a noteOff at t + dur'),
});

function toScript(input: z.infer<typeof MidiScriptSchema>): MidiScript {
  const events = [...input.events];
  for (const n of input.notes) events.push({ t: n.t, type: 'noteOn', note: n.note, velocity: n.vel }, { t: n.t + n.dur, type: 'noteOff', note: n.note });
  return { duration: input.duration, events };
}

function graphOf(project: Project, graphId: string): DspGraph {
  const g = project.graphs[graphId];
  if (!g) {
    const known = Object.values(project.graphs).map((x) => `${x.id} ("${x.name}")`).slice(0, 12).join(', ');
    fail('not_found', `No DSP graph with id "${graphId}".`, { hint: known ? `Existing graphs: ${known}.` : 'The project has no graphs yet; add an instrument with instrument.add.' });
  }
  return g;
}
function instrumentOf(project: Project, id: string): Instrument {
  const i = project.instruments[id];
  if (!i) {
    const known = Object.values(project.instruments).map((x) => `${x.id} ("${x.name}")`).slice(0, 12).join(', ');
    fail('not_found', `No instrument with id "${id}".`, { hint: known ? `Existing instruments: ${known}.` : 'The project has no instruments yet; add one with instrument.add.' });
  }
  return i;
}
/** Resolve `graphId` or `instrumentId` to a graph. */
function targetGraph(project: Project, i: { graphId?: string; instrumentId?: string }): DspGraph {
  if (i.graphId) return graphOf(project, i.graphId);
  if (!i.instrumentId) fail('invalid_input', 'Give graphId or instrumentId.');
  const inst = instrumentOf(project, i.instrumentId);
  if (inst.kind !== 'graph' || !inst.graphId) {
    fail('unsupported', `Instrument "${inst.name}" is a firmware/SDK engine reference (kind "source"); FM1box has no DSP graph for it and cannot render it.`, { hint: 'Only FM1box graph instruments can be rendered here. Engines from firmware play in the Twin from their own code.' });
  }
  return graphOf(project, inst.graphId);
}
function splitRef(ref: string, what: string): [string, string] {
  const i = ref.lastIndexOf('.');
  if (i <= 0 || i === ref.length - 1) fail('invalid_input', `${what} "${ref}" must look like "nodeId.portOrParam".`);
  return [ref.slice(0, i), ref.slice(i + 1)];
}
function profileOf(project: Project): HardwareProfile | undefined {
  try { return getHardwareProfile(project.hardwareProfileId); } catch { return undefined; }
}
const compact = (f: Finding): string => `${f.code}: ${f.message}${f.hint ? ` — ${f.hint}` : ''}`;
function findingsSummary(findings: Finding[]) {
  const pick = (s: string) => findings.filter((f) => f.severity === s).map(compact);
  return { errors: pick('error'), warnings: pick('warning'), info: pick('info') };
}
const paramLine = (p: ComponentParam | GraphParam) => ({
  id: p.id, name: p.name, min: p.min, max: p.max, default: p.default,
  ...(p.unit ? { unit: p.unit } : {}), ...(p.type && p.type !== 'float' ? { type: p.type } : {}), ...(p.options ? { options: p.options } : {}),
  ...('static' in p && p.static ? { static: true } : {}), ...(p.cc !== undefined ? { cc: p.cc } : {}),
});

/**
 * The `instrument.*` and `dsp.*` tools: catalogue search/describe, add/remove instruments, parameters and
 * presets; list/describe node types; read and edit graphs (add/remove nodes, connect/disconnect, set/expose
 * parameters, polyphony, custom FKL nodes); validate / estimate; render to WAV, golden-compare and emit C.
 * Read tools need `project.read` (catalogue/node listings need none); edits need `project.write` and go
 * through `host.apply` as one undoable, attributed command each. `dsp.render` writes WAVs under
 * reports/audio/, `dsp.emitC` writes C under build/dsp/<graph>/ (both inside the project only).
 * Failures use tool error codes `not_found`, `invalid_input`, `out_of_range`, `conflict`, `in_use`,
 * `graph_invalid`, `kernel_invalid`, `preset_mismatch`, `nothing_to_save`, `invalid_file`, `unsupported`.
 */
export function createInstrumentsTools(host: HostServices): ToolDef[] {
  const apply = (command: Command, ctx: ToolContext): number => host.apply(command, ctx).revision;
  const READ = ['project.read'] as const, WRITE = ['project.read', 'project.write'] as const;

  const compileOpts = (project: Project): CompileOptions => ({ profile: profileOf(project), customKernels: customKernelsOf(project) });
  const kernels = (project: Project): KernelSet => new KernelSet(customKernelsOf(project));
  const kernelOf = (project: Project, type: string): CheckedKernel => {
    const k = kernels(project).get(type);
    if (!k) {
      const family = type.split('.')[0];
      const near = kernels(project).all().map((x) => x.def.id).filter((id) => id.split('.')[0] === family).slice(0, 12);
      fail('not_found', `No node type "${type}".`, { hint: near.length ? `Types in "${family}": ${near.join(', ')}.` : 'Call dsp.listNodes to see all node types.' });
    }
    return k;
  };

  /** Decode the project's sample assets for the slots a graph may use. Problems are returned, not thrown. */
  const loadSamples = (project: Project): { data: Record<number, { data: Float32Array; rate: number }>; problems: string[] } => {
    const data: Record<number, { data: Float32Array; rate: number }> = {}, problems: string[] = [];
    sampleSlots(project).forEach((assetId, slot) => {
      const asset = project.assets[assetId];
      if (!asset) { problems.push(`sample slot ${slot}: asset "${assetId}" does not exist`); return; }
      try {
        const file = host.resolveInProject(asset.path);
        if (!existsSync(file)) { problems.push(`sample slot ${slot}: file "${asset.path}" is missing`); return; }
        const wav = decodeWav(new Uint8Array(readFileSync(file)));
        const mono = new Float32Array(wav.left.length);
        for (let i = 0; i < mono.length; i++) mono[i] = (wav.left[i]! + wav.right[i]!) * 0.5;
        data[slot] = { data: mono, rate: wav.sampleRate };
      } catch (e) { problems.push(`sample slot ${slot} ("${asset.name}"): ${e instanceof Error ? e.message : String(e)}`); }
    });
    return { data, problems };
  };

  const render = (project: Project, graph: DspGraph, script: MidiScript, preset?: Record<string, number>) => {
    const samples = loadSamples(project);
    const compiled = compileGraph(graph, { ...compileOpts(project), samples: Object.fromEntries(Object.entries(samples.data).map(([s, d]) => [s, { frames: d.data.length, rate: d.rate }])) });
    if (!compiled.plan) {
      const errors = compiled.findings.filter((f) => f.severity === 'error');
      fail('graph_invalid', `Graph "${graph.name}" does not compile: ${errors.slice(0, 4).map(compact).join(' | ')}`, { hint: 'Fix the errors (dsp.validate lists all of them), then render again.', retryable: true, details: { errors: errors.length } });
    }
    const audio = renderPlan(compiled.plan, script, { sampleData: samples.data, preset });
    return { audio, compiled, sampleProblems: samples.problems };
  };
  const analysisOf = (audio: StereoBuffer) => {
    const a = analyzeAudio(audio);
    return {
      seconds: round(a.seconds, 3), peakDb: a.peakDb, rmsDb: a.rmsDb, peak: round(a.peak), rms: round(a.rms), dcOffset: round(a.dcOffset, 5), clipping: a.clipping,
      spectralPeakHz: a.spectralPeakHz, fundamentalHz: a.fundamentalHz, onsets: a.onsets.slice(0, 24).map((t) => round(t, 3)), onsetCount: a.onsets.length, silent: a.silent,
    };
  };
  const readWav = (rel: string): StereoBuffer => {
    const file = host.resolveInProject(rel);
    if (!existsSync(file)) fail('not_found', `No file "${rel}" in the project.`, { hint: 'Paths are relative to the project folder; dsp.render reports the path it wrote.' });
    try { return decodeWav(new Uint8Array(readFileSync(file))); } catch (e) { return fail('invalid_file', `"${rel}" is not a readable WAV: ${e instanceof Error ? e.message : String(e)}`); }
  };

  return [
    // ------------------------------------------------------------------------------------------ catalogue
    defineTool({
      name: 'instrument.catalog', family: 'instrument', version: '1.0.0', readOnly: true, permissions: [],
      description: 'Search the instrument and component catalogue. tier tells who made an entry: "fm1box-builtin" (FM1box originals), "official" (engines of the official firmware: proprietary on the device, catalogue + parameters only), "community" (other firmware). kind: instrument | engine | node.',
      input: z.object({
        query: z.string().max(80).optional(), kind: z.enum(['instrument', 'engine', 'node']).optional(),
        tier: z.enum(['fm1box-builtin', 'official', 'community', 'custom']).optional(), category: z.string().optional(), limit: z.number().int().min(1).max(100).default(30),
      }),
      handler: (i) => {
        const r = searchCatalog(i);
        return { total: r.total, shown: r.entries.length, entries: r.entries, ...(r.total > r.entries.length ? { note: 'More entries match; narrow the query or raise limit.' } : {}) };
      },
    }),
    defineTool({
      name: 'instrument.describe', family: 'instrument', version: '1.0.0', readOnly: true, permissions: [...READ],
      description: 'Details of a catalogue entry (id from instrument.catalog) or of an instrument in the open project (its id): parameters with ranges, presets, cost estimate, targets, provenance and licence. Engines also list their evidence and unknowns.',
      input: z.object({ id: z.string() }),
      handler: (i) => {
        const project = host.getStore()?.project;
        const inst = project?.instruments[i.id];
        if (inst && project) {
          const graph = inst.graphId ? project.graphs[inst.graphId] : undefined;
          return {
            scope: 'project', id: inst.id, name: inst.name, kind: inst.kind, category: inst.category, graphId: inst.graphId ?? null,
            params: graph ? graph.params.map((p) => ({ ...paramLine(p), value: p.default, targets: p.targets.map((t) => `${t.node}.${t.param}`) })) : [],
            presets: inst.presets.map((p) => ({ id: p.id, name: p.name, values: Object.keys(p.values).length })),
            ...(inst.sourceRef ? { source: inst.sourceRef, note: 'Firmware/SDK engine reference: FM1box has no DSP graph for it.' } : {}),
            ...(graph ? { polyphony: graph.polyphony, nodes: graph.nodes.length } : {}),
            provenance: inst.provenance ?? null,
          };
        }
        const c = getComponent(i.id);
        if (!c) fail('not_found', `No catalogue entry or project instrument "${i.id}".`, { hint: 'Use instrument.catalog to search; project instruments are listed by project.get.' });
        return describeComponent(c);
      },
    }),
    defineTool({
      name: 'instrument.add', family: 'instrument', version: '1.0.0', permissions: [...WRITE],
      description: 'Add a catalogue entry to the project. FM1box instruments create an Instrument plus its editable DSP graph. Official/community engines create a "source" Instrument that references the firmware code (no graph: FM1box cannot render or edit their DSP).',
      input: z.object({ catalogId: z.string(), name: z.string().min(1).max(64).optional() }),
      summarize: (i) => `Add instrument ${i.catalogId}`,
      handler: (i, ctx) => {
        const p = host.requireProject();
        const entry = getComponent(i.catalogId);
        if (!entry) fail('not_found', `No catalogue entry "${i.catalogId}".`, { hint: 'Use instrument.catalog to find ids such as "fm1box.fmBell" or "official.bass303".' });
        if (entry.kind === 'node') fail('invalid_input', `"${i.catalogId}" is a node type, not an instrument.`, { hint: 'Add node types to a graph with dsp.addNode.' });
        const made = instantiateInstrument(i.catalogId, p, { name: i.name });
        const ops = [...(made.firmware ? cmd.addFirmwareRef(p, made.firmware).ops : []), ...cmd.addInstrument(made.instrument, made.graph).ops];
        apply({ label: `Add instrument "${made.instrument.name}"`, ops }, ctx);
        return {
          instrumentId: made.instrument.id, name: made.instrument.name, kind: made.instrument.kind, tier: entry.tier,
          graphId: made.graph?.id ?? null, presets: made.instrument.presets.length,
          ...(made.graph ? { nodes: made.graph.nodes.length, polyphony: made.graph.polyphony, params: made.graph.params.map((x) => x.id) } : {}),
          ...(made.firmware ? { firmwareRefAdded: made.firmware.id } : {}),
          ...(made.instrument.kind === 'source' ? { note: 'Source engine: catalogue entry and parameter schema only. On the device it is rendered by firmware code, not by an FM1box graph.' } : {}),
        };
      },
    }),
    defineTool({
      name: 'instrument.remove', family: 'instrument', version: '1.0.0', permissions: [...WRITE],
      description: 'Delete an instrument from the project and, unless keepGraph is true or another instrument shares it, its DSP graph (undoable).',
      input: z.object({ instrumentId: z.string(), keepGraph: z.boolean().default(false) }),
      summarize: (i) => `Delete instrument ${i.instrumentId}`,
      handler: (i, ctx) => {
        const p = host.requireProject();
        const inst = instrumentOf(p, i.instrumentId);
        const command = dspCmd.removeInstrument(p, i.instrumentId, !i.keepGraph);
        apply(command, ctx);
        return { removed: inst.id, name: inst.name, graphRemoved: command.ops.some((o) => o.path[0] === 'graphs') ? inst.graphId : null };
      },
    }),
    defineTool({
      name: 'instrument.setParam', family: 'instrument', version: '1.0.0', permissions: [...WRITE],
      description: 'Set an exposed parameter of a graph instrument (ids from instrument.describe). The value is clamped to the parameter range and written to every node parameter it targets.',
      input: z.object({ instrumentId: z.string(), param: z.string(), value: z.number() }),
      handler: (i, ctx) => {
        const p = host.requireProject();
        const inst = instrumentOf(p, i.instrumentId);
        const graph = targetGraph(p, { instrumentId: inst.id });
        const gp = graph.params.find((x) => x.id === i.param);
        if (!gp) fail('not_found', `Instrument "${inst.name}" has no parameter "${i.param}".`, { hint: `Parameters: ${graph.params.map((x) => x.id).join(', ') || 'none — expose one with dsp.exposeParam'}.` });
        if (!Number.isFinite(i.value)) fail('invalid_input', 'value must be a finite number.');
        const value = Math.min(gp.max, Math.max(gp.min, i.value));
        apply(dspCmd.setGraphParam(p, graph.id, gp.id, value, `instrument-param:${inst.id}:${gp.id}`), ctx);
        return { param: gp.id, value, ...(value !== i.value ? { clamped: true, range: [gp.min, gp.max] } : {}), targets: gp.targets.length };
      },
    }),
    defineTool({
      name: 'instrument.savePreset', family: 'instrument', version: '1.0.0', permissions: [...WRITE],
      description: 'Save a preset. By default it captures the current values of the instrument\'s exposed parameters; pass values to store explicit ones. Passing an existing presetId overwrites that preset.',
      input: z.object({ instrumentId: z.string(), name: z.string().min(1).max(48), presetId: z.string().optional(), values: z.record(z.string(), z.number()).optional() }),
      handler: (i, ctx) => {
        const p = host.requireProject();
        const inst = instrumentOf(p, i.instrumentId);
        let values = i.values;
        if (!values) {
          if (inst.kind !== 'graph' || !inst.graphId) fail('invalid_input', `"${inst.name}" is a source engine: there are no live parameter values to capture.`, { hint: 'Pass values explicitly (parameter ids from instrument.describe on its catalogue id).' });
          values = currentValues(graphOf(p, inst.graphId));
          if (!Object.keys(values).length) fail('nothing_to_save', `"${inst.name}" has no exposed parameters.`, { hint: 'Expose parameters with dsp.exposeParam first, or pass values with "node.param" keys.' });
        }
        const id = i.presetId ?? `${slug(i.name)}-${newId('ps').slice(-4)}`;
        const replaced = inst.presets.some((x) => x.id === id);
        apply(dspCmd.savePreset(p, inst.id, { id, name: i.name, values }), ctx);
        return { presetId: id, name: i.name, values: Object.keys(values).length, replaced };
      },
    }),
    defineTool({
      name: 'instrument.loadPreset', family: 'instrument', version: '1.0.0', permissions: [...WRITE],
      description: 'Apply a preset of a graph instrument to its graph (one undo step). Returns which values were applied and which keys the graph does not know.',
      input: z.object({ instrumentId: z.string(), presetId: z.string() }),
      handler: (i, ctx) => {
        const p = host.requireProject();
        const inst = instrumentOf(p, i.instrumentId);
        const preset = inst.presets.find((x) => x.id === i.presetId) ?? inst.presets.find((x) => x.name.toLowerCase() === i.presetId.toLowerCase());
        if (!preset) fail('not_found', `Instrument "${inst.name}" has no preset "${i.presetId}".`, { hint: `Presets: ${inst.presets.map((x) => `${x.id} ("${x.name}")`).join(', ') || 'none'}.` });
        const graph = targetGraph(p, { instrumentId: inst.id });
        const { known, skipped } = resolveValues(p, graph, preset.values);
        if (!known.length) fail('preset_mismatch', `None of the ${skipped.length} values of preset "${preset.name}" match a parameter of the graph.`, { hint: `Graph parameters: ${graph.params.map((x) => x.id).join(', ') || 'none'}.` });
        apply(dspCmd.applyValues(p, graph.id, preset.values, `Load preset "${preset.name}"`), ctx);
        return { presetId: preset.id, name: preset.name, applied: known.length, ...(skipped.length ? { skipped } : {}) };
      },
    }),

    // ------------------------------------------------------------------------------------------ node types
    defineTool({
      name: 'dsp.listNodes', family: 'dsp', version: '1.0.0', readOnly: true, permissions: [],
      description: 'List DSP node types (compact): type id, name, category, input and output ports as "id:kind", parameter ids. Filter by category or query. Includes the project\'s custom nodes.',
      input: z.object({ category: z.string().optional(), query: z.string().max(60).optional() }),
      handler: (i) => {
        const project = host.getStore()?.project;
        const set = new KernelSet(project ? customKernelsOf(project) : {});
        const words = (i.query ?? '').toLowerCase().split(/\s+/).filter(Boolean);
        const list = set.all().filter((k) => {
          if (i.category && k.def.category !== i.category) return false;
          const hay = `${k.def.id} ${k.def.name} ${k.def.category} ${k.def.description}`.toLowerCase();
          return words.every((w) => hay.includes(w));
        });
        return {
          count: list.length,
          categories: [...new Set(set.all().map((k) => k.def.category))],
          nodes: list.map((k) => ({
            type: k.def.id, name: k.def.name, category: k.def.category,
            in: k.def.inputs.filter((p) => !p.hidden).map((p) => `${p.id}:${p.kind}`),
            out: k.def.outputs.filter((p) => !p.hidden).map((p) => `${p.id}:${p.kind}`),
            params: k.def.params.map((p) => p.id),
          })),
          ...(set.errors.length ? { customErrors: set.errors } : {}),
        };
      },
    }),
    defineTool({
      name: 'dsp.describeNode', family: 'dsp', version: '1.0.0', readOnly: true, permissions: [],
      description: 'Full description of one node type: what it does, ports (kind, required, default), parameters (range, default, unit, options, static), estimated cost per instance and supported targets.',
      input: z.object({ type: z.string() }),
      handler: (i) => {
        const project = host.getStore()?.project;
        const set = new KernelSet(project ? customKernelsOf(project) : {});
        const k = set.get(i.type);
        if (!k) {
          const family = i.type.split('.')[0];
          const near = set.all().map((x) => x.def.id).filter((id) => id.split('.')[0] === family).slice(0, 12);
          fail('not_found', `No node type "${i.type}".`, { hint: near.length ? `Types in "${family}": ${near.join(', ')}.` : 'Call dsp.listNodes to see all node types.' });
        }
        const m = manifestFromKernel(k, set.isCustom(i.type) ? 'custom' : 'fm1box-builtin');
        return {
          type: m.id, name: m.name, category: m.category, tier: m.tier, description: m.description,
          scope: k.def.scope ?? 'auto', feedbackDelay: !!k.def.breaksCycle,
          inputs: m.ports.filter((p) => p.direction === 'in').map((p) => ({ id: p.id, kind: p.kind, name: p.name, ...(p.required ? { required: true } : {}), ...(p.default !== undefined ? { default: p.default } : {}) })),
          outputs: m.ports.filter((p) => p.direction === 'out').map((p) => ({ id: p.id, kind: p.kind, name: p.name })),
          params: m.params.map(paramLine),
          modulation: 'Connect a control output to a parameter id (dsp.connect to "node.param"): the parameter becomes base + amount * source, clamped to its range.',
          cost: m.cost, targets: m.targets, license: m.license, provenance: m.provenance.origin,
        };
      },
    }),

    // ------------------------------------------------------------------------------------------ graph editing
    defineTool({
      name: 'dsp.getGraph', family: 'dsp', version: '1.0.0', readOnly: true, permissions: [...READ],
      description: 'Compact view of a DSP graph: nodes (id, type, non-default params), edges as "from -> to" with kind and amount, exposed parameters, polyphony. Without graphId it lists the graphs of the project.',
      input: z.object({ graphId: z.string().optional() }),
      handler: (i) => {
        const p = host.requireProject();
        if (!i.graphId) {
          return {
            graphs: Object.values(p.graphs).map((g) => ({
              id: g.id, name: g.name, polyphony: g.polyphony, nodes: g.nodes.length, edges: g.edges.length, params: g.params.length,
              instruments: Object.values(p.instruments).filter((x) => x.graphId === g.id).map((x) => x.id),
            })),
          };
        }
        const g = graphOf(p, i.graphId);
        const set = kernels(p);
        return {
          id: g.id, name: g.name, polyphony: g.polyphony,
          nodes: g.nodes.map((n) => {
            const k = set.get(n.type);
            const changed = Object.fromEntries(Object.entries(n.params).filter(([key, v]) => k?.def.params.find((d) => d.id === key)?.default !== v));
            return { id: n.id, type: n.type, ...(n.name ? { name: n.name } : {}), ...(Object.keys(changed).length ? { params: changed } : {}), ...(k ? {} : { unknownType: true }) };
          }),
          edges: g.edges.map((e) => ({ id: e.id, link: `${e.from.node}.${e.from.port} -> ${e.to.node}.${e.to.port}`, kind: e.kind, ...(e.amount !== 1 ? { amount: e.amount } : {}) })),
          params: g.params.map((x) => ({ id: x.id, name: x.name, value: x.default, range: [x.min, x.max], ...(x.cc !== undefined ? { cc: x.cc } : {}), targets: x.targets.map((t) => `${t.node}.${t.param}`) })),
        };
      },
    }),
    defineTool({
      name: 'dsp.addNode', family: 'dsp', version: '1.0.0', permissions: [...WRITE],
      description: 'Add a node to a graph. type from dsp.listNodes; params are checked against the node\'s ranges. Returns the node id (use it in dsp.connect as "nodeId.port").',
      input: z.object({
        graphId: z.string(), type: z.string(), id: z.string().regex(/^[A-Za-z][A-Za-z0-9_]*$/, 'letters, digits and _ only (no dots)').max(32).optional(),
        name: z.string().max(48).optional(), params: z.record(z.string(), z.number()).default({}), x: z.number().optional(), y: z.number().optional(),
      }),
      summarize: (i) => `Add ${i.type} node`,
      handler: (i, ctx) => {
        const p = host.requireProject();
        const g = graphOf(p, i.graphId);
        const k = kernelOf(p, i.type);
        if (i.id && g.nodes.some((n) => n.id === i.id)) fail('conflict', `Graph "${g.name}" already has a node "${i.id}".`, { hint: 'Choose another id or omit it.' });
        if (i.type === 'out.stereo' && g.nodes.some((n) => n.type === 'out.stereo')) fail('conflict', 'The graph already has an out.stereo node; exactly one is allowed.', { hint: 'Connect to the existing output node.' });
        for (const [key, value] of Object.entries(i.params)) {
          const def = k.def.params.find((d) => d.id === key);
          if (!def) fail('invalid_input', `${i.type} has no parameter "${key}".`, { hint: `Parameters: ${k.def.params.map((d) => `${d.id} (${d.min}..${d.max})`).join(', ') || 'none'}.` });
          if (!Number.isFinite(value) || value < def.min || value > def.max) fail('out_of_range', `${key} = ${value} is outside ${def.min}..${def.max}${def.unit ? ' ' + def.unit : ''}.`, { hint: `Use a value between ${def.min} and ${def.max}.`, retryable: true });
        }
        let id = i.id;
        if (!id) {
          const base = i.type.split('.')[1]!.replace(/[^A-Za-z0-9]/g, '');
          for (let n = 1; !id; n++) { const candidate = n === 1 ? base : `${base}${n}`; if (!g.nodes.some((x) => x.id === candidate)) id = candidate; }
        }
        const pos = { x: i.x ?? 40 + (g.nodes.length % 5) * 230, y: i.y ?? 40 + Math.floor(g.nodes.length / 5) * 150 };
        apply(cmd.addNode(p, g.id, { id, type: i.type, params: i.params, pos, ...(i.name ? { name: i.name } : {}) }), ctx);
        return {
          nodeId: id, type: i.type,
          inputs: k.def.inputs.filter((x) => !x.hidden).map((x) => `${id}.${x.id}:${x.kind}`),
          outputs: k.def.outputs.filter((x) => !x.hidden).map((x) => `${id}.${x.id}:${x.kind}`),
        };
      },
    }),
    defineTool({
      name: 'dsp.removeNode', family: 'dsp', version: '1.0.0', permissions: [...WRITE],
      description: 'Remove a node and every edge connected to it (undoable). Graph parameters that targeted it lose that target.',
      input: z.object({ graphId: z.string(), nodeId: z.string() }),
      summarize: (i) => `Remove node ${i.nodeId}`,
      handler: (i, ctx) => {
        const p = host.requireProject();
        const g = graphOf(p, i.graphId);
        if (!g.nodes.some((n) => n.id === i.nodeId)) fail('not_found', `Graph "${g.name}" has no node "${i.nodeId}".`, { hint: `Nodes: ${g.nodes.map((n) => n.id).join(', ') || 'none'}.` });
        const removal = cmd.removeNode(p, g.id, i.nodeId);
        const ops = [...removal.ops];
        g.params.forEach((gp, index) => {
          if (gp.targets.some((t) => t.node === i.nodeId)) ops.push({ op: 'set', path: ['graphs', g.id, 'params', index, 'targets'], value: gp.targets.filter((t) => t.node !== i.nodeId) });
        });
        apply({ label: removal.label, ops }, ctx);
        return { removed: i.nodeId, removedEdges: g.edges.filter((e) => e.from.node === i.nodeId || e.to.node === i.nodeId).map((e) => e.id) };
      },
    }),
    defineTool({
      name: 'dsp.connect', family: 'dsp', version: '1.0.0', permissions: [...WRITE],
      description: 'Connect an output to an input or to a parameter: from "node.output", to "node.input" or "node.param". Kinds must match (audio / control / event). amount scales the signal (for a parameter: modulation depth in the parameter\'s units). Rejected with a hint when the types differ or it would create a feedback loop without fb.delay / fb.hold.',
      input: z.object({ graphId: z.string(), from: z.string(), to: z.string(), amount: z.number().min(-1000).max(1000).default(1) }),
      summarize: (i) => `Connect ${i.from} -> ${i.to}`,
      handler: (i, ctx) => {
        const p = host.requireProject();
        const g = graphOf(p, i.graphId);
        const [fromNode, fromPort] = splitRef(i.from, 'from');
        const [toNode, toPort] = splitRef(i.to, 'to');
        const src = g.nodes.find((n) => n.id === fromNode), dst = g.nodes.find((n) => n.id === toNode);
        if (!src || !dst) fail('not_found', `Graph "${g.name}" has no node "${!src ? fromNode : toNode}".`, { hint: `Nodes: ${g.nodes.map((n) => n.id).join(', ') || 'none'}.` });
        const out = kernelOf(p, src.type).def.outputs.find((x) => x.id === fromPort && !x.hidden);
        if (!out) fail('not_found', `${src.id} (${src.type}) has no output "${fromPort}".`, { hint: `Outputs: ${kernelOf(p, src.type).def.outputs.filter((x) => !x.hidden).map((x) => `${x.id}:${x.kind}`).join(', ') || 'none'}.` });
        if (g.edges.some((e) => e.from.node === fromNode && e.from.port === fromPort && e.to.node === toNode && e.to.port === toPort)) {
          fail('conflict', `${i.from} is already connected to ${i.to}.`, { hint: 'Use dsp.disconnect first, or change the amount by reconnecting.' });
        }
        const edge: DspEdge = { id: newId('e'), from: { node: fromNode, port: fromPort }, to: { node: toNode, port: toPort }, kind: out.kind, amount: i.amount };
        const before = new Set(compileGraph(g, compileOpts(p)).findings.filter((f) => f.severity === 'error').map((f) => `${f.code}|${f.message}`));
        const after = compileGraph({ ...g, edges: [...g.edges, edge] }, compileOpts(p));
        const caused = after.findings.filter((f) => f.severity === 'error' && (f.edge === edge.id || (f.code === 'illegal_cycle' && !before.has(`${f.code}|${f.message}`))));
        if (caused.length) fail(caused[0]!.code, caused[0]!.message, { hint: caused[0]!.hint, retryable: true });
        apply(cmd.connect(p, g.id, edge), ctx);
        return { edgeId: edge.id, kind: edge.kind, link: `${i.from} -> ${i.to}`, ...(edge.amount !== 1 ? { amount: edge.amount } : {}) };
      },
    }),
    defineTool({
      name: 'dsp.disconnect', family: 'dsp', version: '1.0.0', permissions: [...WRITE],
      description: 'Remove an edge, by edgeId or by its from/to ends ("node.port").',
      input: z.object({ graphId: z.string(), edgeId: z.string().optional(), from: z.string().optional(), to: z.string().optional() }),
      handler: (i, ctx) => {
        const p = host.requireProject();
        const g = graphOf(p, i.graphId);
        const ref = (e: DspEdge) => [`${e.from.node}.${e.from.port}`, `${e.to.node}.${e.to.port}`] as const;
        const matches = g.edges.filter((e) => (i.edgeId ? e.id === i.edgeId : (!i.from || ref(e)[0] === i.from) && (!i.to || ref(e)[1] === i.to)));
        if (!i.edgeId && !i.from && !i.to) fail('invalid_input', 'Give edgeId, or from and/or to.');
        if (!matches.length) fail('not_found', 'No such edge.', { hint: `Edges: ${g.edges.slice(0, 20).map((e) => `${e.id} (${ref(e).join(' -> ')})`).join(', ') || 'none'}.` });
        // remove highest index first so earlier removals do not shift later ones
        const ops = matches.map((e) => g.edges.indexOf(e)).sort((a, b) => b - a).map((index) => ({ op: 'remove' as const, path: ['graphs', g.id, 'edges'], index }));
        apply({ label: matches.length === 1 ? 'Disconnect' : `Disconnect ${matches.length} edges`, ops }, ctx);
        return { removed: matches.map((e) => ({ id: e.id, link: ref(e).join(' -> ') })) };
      },
    }),
    defineTool({
      name: 'dsp.setParam', family: 'dsp', version: '1.0.0', permissions: [...WRITE],
      description: 'Set a node parameter (see dsp.describeNode for ranges). Out-of-range values are rejected with the valid range.',
      input: z.object({ graphId: z.string(), nodeId: z.string(), param: z.string(), value: z.number() }),
      handler: (i, ctx) => {
        const p = host.requireProject();
        const g = graphOf(p, i.graphId);
        const node = g.nodes.find((n) => n.id === i.nodeId);
        if (!node) fail('not_found', `Graph "${g.name}" has no node "${i.nodeId}".`, { hint: `Nodes: ${g.nodes.map((n) => n.id).join(', ') || 'none'}.` });
        const k = kernelOf(p, node.type);
        const def = k.def.params.find((d) => d.id === i.param);
        if (!def) fail('not_found', `${node.type} has no parameter "${i.param}".`, { hint: `Parameters: ${k.def.params.map((d) => d.id).join(', ') || 'none'}.` });
        if (!Number.isFinite(i.value) || i.value < def.min || i.value > def.max) {
          fail('out_of_range', `${i.param} = ${i.value} is outside ${def.min}..${def.max}${def.unit ? ' ' + def.unit : ''}.`, { hint: def.options ? `Options: ${def.options.map((o, n) => `${n}=${o}`).join(', ')}.` : `Use a value between ${def.min} and ${def.max}.`, retryable: true });
        }
        const integer = def.type === 'int' || def.type === 'enum' || def.type === 'bool';
        if (integer && !Number.isInteger(i.value)) fail('invalid_input', `${i.param} must be a whole number.`, { hint: def.options ? `Options: ${def.options.map((o, n) => `${n}=${o}`).join(', ')}.` : undefined, retryable: true });
        apply(cmd.setNodeParam(p, g.id, node.id, def.id, i.value, `node-param:${node.id}:${def.id}`), ctx);
        return { node: node.id, param: def.id, value: i.value, ...(def.unit ? { unit: def.unit } : {}), ...(def.options ? { option: def.options[i.value] } : {}), ...(def.static ? { note: 'Compile-time parameter: takes effect when the graph is recompiled.' } : {}) };
      },
    }),
    defineTool({
      name: 'dsp.exposeParam', family: 'dsp', version: '1.0.0', permissions: [...WRITE],
      description: 'Expose a graph-level parameter that drives one or more node parameters (targets "node.param"). Range, unit and curve default to the first target. Optionally assign a MIDI CC. Re-using an id replaces that parameter; remove: true deletes it.',
      input: z.object({
        graphId: z.string(), id: z.string().regex(/^[A-Za-z][A-Za-z0-9_]*$/).max(32), name: z.string().max(48).optional(), targets: z.array(z.string()).max(16).default([]),
        min: z.number().optional(), max: z.number().optional(), value: z.number().optional(), cc: z.number().int().min(0).max(127).nullable().optional(), remove: z.boolean().default(false),
      }),
      handler: (i, ctx) => {
        const p = host.requireProject();
        const g = graphOf(p, i.graphId);
        if (i.remove) {
          if (!g.params.some((x) => x.id === i.id)) fail('not_found', `Graph "${g.name}" has no parameter "${i.id}".`);
          apply(dspCmd.removeGraphParam(p, g.id, i.id), ctx);
          return { removed: i.id };
        }
        const existing = g.params.find((x) => x.id === i.id);
        const targetRefs = i.targets.length ? i.targets : existing?.targets.map((t) => `${t.node}.${t.param}`) ?? [];
        if (!targetRefs.length) fail('invalid_input', 'Give at least one target ("node.param").');
        if (g.nodes.some((n) => n.id === i.id)) fail('conflict', `"${i.id}" is already a node id; pick another parameter id.`);
        const targets = targetRefs.map((ref) => {
          const [node, param] = splitRef(ref, 'target');
          const def = nodeParamDef(p, g, node, param);
          if (!def) fail('not_found', `No node parameter "${ref}".`, { hint: 'Use dsp.getGraph for node ids and dsp.describeNode for parameter ids.' });
          if (def.static) fail('invalid_input', `${ref} is a compile-time parameter and cannot be driven while the graph runs.`);
          return { node, param, def };
        });
        const first = targets[0]!.def as ComponentParam | { min: number; max: number; default: number; name?: string; unit?: string; curve?: 'linear' | 'log' | 'exp'; type?: 'float' | 'int' | 'bool' | 'enum'; options?: string[]; step?: number };
        const node0 = g.nodes.find((n) => n.id === targets[0]!.node)!;
        const min = i.min ?? existing?.min ?? first.min, max = i.max ?? existing?.max ?? first.max;
        if (!(min < max)) fail('invalid_input', `min (${min}) must be below max (${max}).`);
        const current = i.value ?? existing?.default ?? node0.params[targets[0]!.param] ?? first.default;
        const value = Math.min(max, Math.max(min, current));
        const cc = i.cc === null ? undefined : i.cc ?? existing?.cc;
        const param: GraphParam = {
          id: i.id, name: i.name ?? existing?.name ?? first.name ?? i.id, type: first.type ?? 'float', min, max, default: value, curve: first.curve ?? 'linear',
          ...(first.unit ? { unit: first.unit } : {}), ...(first.step !== undefined ? { step: first.step } : {}), ...(first.options ? { options: first.options } : {}),
          ...(cc !== undefined ? { cc } : {}), targets: targets.map((t) => ({ node: t.node, param: t.param })),
        };
        const ccClash = cc !== undefined ? g.params.find((x) => x.id !== i.id && x.cc === cc) : undefined;
        apply(dspCmd.exposeParam(p, g.id, param), ctx);
        return { id: param.id, name: param.name, range: [min, max], value, targets: targetRefs, ...(cc !== undefined ? { cc } : {}), replaced: !!existing, ...(ccClash ? { warning: `CC ${cc} is also assigned to "${ccClash.id}"; both will move.` } : {}) };
      },
    }),
    defineTool({
      name: 'dsp.setPolyphony', family: 'dsp', version: '1.0.0', permissions: [...WRITE],
      description: 'Set the number of voices of a graph (1..32). Voice mode (poly / mono / legato) and stealing are parameters of its midi.note node.',
      input: z.object({ graphId: z.string(), polyphony: z.number().int().min(1).max(32) }),
      handler: (i, ctx) => {
        const p = host.requireProject();
        const g = graphOf(p, i.graphId);
        apply(dspCmd.setPolyphony(g.id, i.polyphony), ctx);
        const after = compileGraph({ ...g, polyphony: i.polyphony }, compileOpts(p));
        return { polyphony: i.polyphony, voices: after.voicePlan?.voices ?? null, mode: after.voicePlan?.mode ?? null, ...(after.resources ? { ramBytes: after.resources.ramBytes, opsPerSample: after.resources.opsPerSample } : {}) };
      },
    }),
    defineTool({
      name: 'dsp.defineCustomNode', family: 'dsp', version: '1.0.0', permissions: [...WRITE],
      description: 'Define (or with remove: true, delete) a custom DSP node type "custom.<name>" in the FM1box kernel language. The definition is type-checked before it is stored. On the host custom nodes run through an interpreter (slower than built-in nodes); for the target the same code is emitted as C. Body syntax: `let x = expr;`, assignments to state/outputs, `if (...) { } else { }`, and `loop { }` over the frames of a block (audio ports are read/written inside it). Types f32 and i32; functions: abs sqrt min max clamp float int floor fract sin1 sinq exp2 mtof db2lin tanh tanpi polyblep t60 lcg rnd lerp; names sr, n, nf, i.',
      input: z.object({ definition: z.record(z.string(), z.unknown()).optional(), id: z.string().optional(), remove: z.boolean().default(false) }),
      handler: (i, ctx) => {
        const p = host.requireProject();
        if (i.remove) {
          const id = i.id ?? (i.definition?.id as string | undefined);
          if (!id || !(id in customKernelsOf(p))) fail('not_found', `No custom node "${id ?? ''}".`, { hint: `Custom nodes: ${Object.keys(customKernelsOf(p)).join(', ') || 'none'}.` });
          const users = Object.values(p.graphs).flatMap((g) => g.nodes.filter((n) => n.type === id).map((n) => `${g.id}/${n.id}`));
          if (users.length) fail('in_use', `Custom node "${id}" is used by ${users.slice(0, 6).join(', ')}.`, { hint: 'Remove those nodes first.' });
          apply(dspCmd.setCustomKernel(p, id, undefined), ctx);
          return { removed: id };
        }
        if (!i.definition) fail('invalid_input', 'Give a definition: { id: "custom.name", name, inputs, outputs, params, state, code }.');
        let k: CheckedKernel;
        try { k = checkCustomKernel(i.definition); } catch (e) {
          if (e instanceof KernelError) fail('kernel_invalid', e.message, { hint: e.pos !== undefined ? `Position ${e.pos} in the code: "${String(i.definition.code ?? '').slice(Math.max(0, e.pos - 20), e.pos + 20).replace(/\s+/g, ' ')}".` : 'Check the port, parameter and state lists.', retryable: true });
          throw e;
        }
        const replaced = k.def.id in customKernelsOf(p);
        apply(dspCmd.setCustomKernel(p, k.def.id, i.definition), ctx);
        const m = manifestFromKernel(k, 'custom');
        return { type: k.def.id, replaced, inputs: k.def.inputs.map((x) => `${x.id}:${x.kind}`), outputs: k.def.outputs.map((x) => `${x.id}:${x.kind}`), params: k.def.params.map((x) => x.id), cost: m.cost, note: 'Runs through the IR interpreter on the host (slower); emitted as C for the target.' };
      },
    }),

    // ------------------------------------------------------------------------------------------ analysis
    defineTool({
      name: 'dsp.validate', family: 'dsp', version: '1.0.0', readOnly: true, permissions: [...READ],
      description: 'Validate a graph: unknown types/ports, audio/control/event mismatches, feedback loops without a delay node, unconnected required inputs, output count, parameter ranges, polyphony and resource limits of the hardware profile. Each finding says what to do.',
      input: z.object({ graphId: z.string() }),
      handler: (i) => {
        const p = host.requireProject();
        const g = graphOf(p, i.graphId);
        const r = compileGraph(g, compileOpts(p));
        return {
          ok: r.ok, compiles: !!r.plan, ...findingsSummary(r.findings),
          ...(r.voicePlan ? { voices: r.voicePlan.voices, mode: r.voicePlan.mode, perVoiceNodes: r.voicePlan.voiceNodes.length, globalNodes: r.voicePlan.globalNodes.length } : {}),
          ...(r.order.length ? { order: r.order } : {}),
        };
      },
    }),
    defineTool({
      name: 'dsp.estimate', family: 'dsp', version: '1.0.0', readOnly: true, permissions: [...READ],
      description: 'Estimated target resources of a graph with a per-node breakdown: RAM, flash (code + tables + samples) and CPU operations per frame, against the limits of the hardware profile. All numbers are inferred from the kernel IR, not measured on a device; unknown limits are reported as unknown.',
      input: z.object({ graphId: z.string(), top: z.number().int().min(1).max(64).default(12) }),
      handler: (i) => {
        const p = host.requireProject();
        const g = graphOf(p, i.graphId);
        const r = compileGraph(g, compileOpts(p));
        if (!r.resources) fail('graph_invalid', `Graph "${g.name}" does not compile, so there is nothing to estimate: ${r.findings.filter((f) => f.severity === 'error').slice(0, 3).map(compact).join(' | ')}`, { hint: 'Fix the errors reported by dsp.validate.', retryable: true });
        const res = r.resources;
        const pct = (x: number | null) => (x === null ? 'unknown' : `${round(x * 100, 1)} %`);
        return {
          confidence: res.confidence, voices: res.voices,
          ram: { bytes: res.ramBytes, limit: res.limits.ramBytes, used: pct(res.usage.ram), limitConfidence: res.limits.ramConfidence },
          flash: { bytes: res.flashBytes, limit: res.limits.flashAppBytes, used: pct(res.usage.flash), limitConfidence: res.limits.flashConfidence, tables: res.overhead.tableBytes, samples: res.overhead.sampleBytes },
          cpu: { opsPerSample: res.opsPerSample, routingOps: res.overhead.routingOpsPerSample, clockMhz: res.limits.cpuMhz, used: pct(res.usage.cpu), limitConfidence: res.limits.cpuConfidence },
          nodes: [...res.nodes].sort((a, b) => b.ramBytes + b.opsPerSample * 50 - (a.ramBytes + a.opsPerSample * 50)).slice(0, i.top)
            .map((n) => ({ node: n.node, type: n.type, scope: n.scope, instances: n.instances, ramBytes: n.ramBytes, opsPerSample: n.opsPerSample, ...(n.codeBytes ? { codeBytes: n.codeBytes } : {}) })),
          nodesTotal: res.nodes.length,
          limitFindings: r.findings.filter((f) => /_limit|_high/.test(f.code)).map(compact),
          basis: res.basis,
        };
      },
    }),
    defineTool({
      name: 'dsp.render', family: 'dsp', version: '1.0.0', permissions: [...WRITE], timeoutMs: 180_000,
      description: `Render a graph (graphId) or graph instrument (instrumentId) offline from a MIDI script to a WAV in the project's reports/audio/ folder. Returns the path, sha256 and analysis numbers (peak, RMS, DC offset, clipping, spectral peak, fundamental, onset times). script: { duration (s, max ${MAX_RENDER_SECONDS > 120 ? 120 : MAX_RENDER_SECONDS}), notes: [{ t, note, dur, vel }], events: [...] }; omit it to play the built-in demo phrase. Reproducible: same input gives identical bytes.`,
      input: z.object({
        graphId: z.string().optional(), instrumentId: z.string().optional(), script: MidiScriptSchema.optional(), presetId: z.string().optional(),
        bits: z.union([z.literal(16), z.literal(24)]).default(16), name: z.string().max(48).optional(),
      }),
      summarize: (i) => `Render ${i.instrumentId ?? i.graphId} to WAV`,
      handler: (i, ctx) => {
        const p = host.requireProject();
        const graph = targetGraph(p, i);
        const inst = i.instrumentId ? p.instruments[i.instrumentId] : Object.values(p.instruments).find((x) => x.graphId === graph.id);
        let script: MidiScript;
        if (i.script) script = toScript(i.script);
        else {
          const template = inst?.provenance?.path ? getInstrumentTemplate(inst.provenance.path) : undefined;
          script = template?.demo ?? { duration: 2, events: [{ t: 0, type: 'noteOn', note: 60, velocity: 100 }, { t: 0.5, type: 'noteOff', note: 60 }, { t: 0.5, type: 'noteOn', note: 67, velocity: 100 }, { t: 1, type: 'noteOff', note: 67 }] };
        }
        let preset: Record<string, number> | undefined;
        if (i.presetId) {
          const found = inst?.presets.find((x) => x.id === i.presetId);
          if (!found) fail('not_found', `No preset "${i.presetId}" on ${inst ? `instrument "${inst.name}"` : 'this graph (it has no instrument)'}.`, { hint: inst ? `Presets: ${inst.presets.map((x) => x.id).join(', ') || 'none'}.` : undefined });
          preset = found.values;
        }
        ctx.progress(0.1, 'compiling');
        const { audio, compiled, sampleProblems } = render(p, graph, script, preset);
        ctx.progress(0.8, 'encoding');
        const wav = encodeWav(audio, i.bits);
        const hash = sha256(wav);
        const rel = posix.join('reports', 'audio', `${slug(i.name ?? graph.name)}-${hash.slice(0, 8)}.wav`);
        const file = host.resolveInProject(rel);
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, wav);
        const warnings = [...compiled.findings.filter((f) => f.severity === 'warning').map(compact), ...sampleProblems];
        return {
          path: rel, sha256: hash, bytes: wav.length, bits: i.bits, sampleRate: audio.sampleRate, frames: audio.left.length,
          graphId: graph.id, voices: compiled.plan!.voices, events: script.events.length,
          analysis: analysisOf(audio),
          ...(warnings.length ? { warnings } : {}),
          fidelity: 'Host simulation from the shared DSP kernels (not a device recording).',
        };
      },
    }),
    defineTool({
      name: 'dsp.compare', family: 'dsp', version: '1.0.0', readOnly: true, permissions: [...READ], timeoutMs: 180_000,
      description: 'Golden comparison of two audio results within tolerances. golden is a project-relative WAV. The candidate is either another WAV (candidate) or a fresh render of graphId/instrumentId with script. Returns equal/identical, the largest difference and where it is.',
      input: z.object({
        golden: z.string(), candidate: z.string().optional(), graphId: z.string().optional(), instrumentId: z.string().optional(), script: MidiScriptSchema.optional(),
        maxAbs: z.number().min(0).max(2).default(1e-4), rms: z.number().min(0).max(2).default(1e-5), lengthFrames: z.number().int().min(0).default(0),
      }),
      handler: (i) => {
        const p = host.requireProject();
        const golden = readWav(i.golden);
        let candidate: StereoBuffer, source: string;
        if (i.candidate) { candidate = readWav(i.candidate); source = i.candidate; }
        else {
          if (!i.script) fail('invalid_input', 'Give candidate (a WAV path), or graphId/instrumentId together with script.');
          const graph = targetGraph(p, i);
          const fresh = render(p, graph, toScript(i.script)).audio;
          // compare what a WAV of the same word length would contain
          const dv = new DataView(readFileSync(host.resolveInProject(i.golden)).buffer);
          const bits = dv.byteLength > 36 && dv.getUint16(34, true) === 24 ? 24 : 16;
          candidate = decodeWav(encodeWav(fresh, bits));
          source = `render of ${graph.id}`;
        }
        const r = compareAudio(golden, candidate, { maxAbs: i.maxAbs, rms: i.rms, lengthFrames: i.lengthFrames });
        return {
          equal: r.equal, identical: r.identical, ...(r.failed.length ? { failed: r.failed } : {}),
          maxAbsDiff: Number(r.maxAbsDiff.toExponential(3)), rmsDiff: Number(r.rmsDiff.toExponential(3)), rmsDiffDb: Number.isFinite(r.rmsDiffDb) ? r.rmsDiffDb : null, lengthDiff: r.lengthDiff,
          ...(r.maxAbsAt && r.maxAbsDiff > 0 ? { worstAt: { seconds: round(r.maxAbsAt.seconds, 4), channel: r.maxAbsAt.channel } } : {}),
          golden: { path: i.golden, frames: golden.left.length, sampleRate: golden.sampleRate }, candidate: { source, frames: candidate.left.length, sampleRate: candidate.sampleRate },
          tolerances: r.tolerances,
        };
      },
    }),
    defineTool({
      name: 'dsp.emitC', family: 'dsp', version: '1.0.0', permissions: [...WRITE],
      description: 'Generate C99 for a graph into the project (default build/dsp/<graph>/): the kernels it uses plus static memory, routing, voice allocation, MIDI handlers and a render entry shaped like the SDK audio callback (128 frames, interleaved stereo, signed Q23). The C comes from the same kernel source as the host engine but is UNVERIFIED on the device until built with the vendor toolchain and compared.',
      input: z.object({ graphId: z.string().optional(), instrumentId: z.string().optional(), outDir: z.string().max(120).optional(), library: z.enum(['used', 'full']).default('used'), embedSamples: z.boolean().default(false) }),
      summarize: (i) => `Generate C for ${i.instrumentId ?? i.graphId}`,
      handler: (i) => {
        const p = host.requireProject();
        const graph = targetGraph(p, i);
        const samples = i.embedSamples ? loadSamples(p) : { data: {}, problems: [] };
        const r = emitGraphC(graph, { ...compileOpts(p), library: i.library, sampleData: samples.data });
        if (!r.stats) fail('graph_invalid', `Graph "${graph.name}" does not compile: ${r.findings.filter((f) => f.severity === 'error').slice(0, 4).map(compact).join(' | ')}`, { hint: 'Fix the errors reported by dsp.validate.', retryable: true });
        const dir = (i.outDir ?? posix.join('build', 'dsp', slug(graph.name))).replace(/\\/g, '/').replace(/\/+$/, '');
        const files = Object.entries(r.files).map(([name, text]) => {
          const rel = posix.join(dir, name);
          const file = host.resolveInProject(rel);
          mkdirSync(dirname(file), { recursive: true });
          writeFileSync(file, text);
          return { path: rel, bytes: Buffer.byteLength(text), sha256: sha256(text) };
        });
        const limitErrors = r.findings.filter((f) => f.severity === 'error').map(compact);
        return {
          dir, files, entry: 'int fm1box_engine_render(int32_t *output, unsigned frames)',
          voices: r.stats.voices, nodes: r.stats.nodes, kernelTypes: r.stats.kernelTypes.length, customKernels: r.stats.customKernels, lines: r.stats.lines,
          estimate: r.stats.resources ? { ramBytes: r.stats.resources.ramBytes, flashBytes: r.stats.resources.flashBytes, opsPerSample: r.stats.resources.opsPerSample, confidence: r.stats.resources.confidence } : null,
          ...(limitErrors.length ? { limitErrors } : {}), ...(samples.problems.length ? { sampleProblems: samples.problems } : {}),
          verification: r.stats.verification,
        };
      },
    }),
  ];
}

/** Compact, model-readable view of a catalogue entry. */
function describeComponent(c: ComponentManifest) {
  return {
    scope: 'catalog', ...toEntry(c), description: c.description,
    params: c.params.map(paramLine),
    ...(c.engine?.parts.length ? { parts: c.engine.parts.map((part) => ({ id: part.id, name: part.name, params: part.params.map((x) => `${x.name} 0..${x.max}${x.options ? ` (${x.options.join('/')})` : ''} =${x.default}`) })) } : {}),
    presets: c.presets.map((x) => ({ id: x.id, name: x.name })),
    ...(c.ports.length ? { ports: c.ports.map((x) => `${x.direction} ${x.id}:${x.kind}`) } : {}),
    ...(c.cost ? { cost: c.cost } : {}),
    targets: c.targets.map((t) => `${t.target}: ${t.status}${t.note ? ` — ${t.note}` : ''}`),
    dependencies: c.dependencies,
    provenance: { origin: c.provenance.origin, ...(c.provenance.url ? { url: c.provenance.url } : {}), ...(c.provenance.revision ? { revision: c.provenance.revision.slice(0, 12) } : {}), confidence: c.provenance.confidence },
    ...(c.engine ? {
      engine: {
        kind: c.engine.kind, symbol: c.engine.symbol, onDevice: c.engine.device, sourceForm: c.engine.source, sourceLicense: c.engine.sourceLicense,
        ...(c.engine.upstreamOrigin ? { derivedFrom: c.engine.upstreamOrigin } : {}), voices: c.engine.voices, files: c.engine.files, entryPoints: c.engine.entryPoints,
        evidence: c.engine.evidence.map((e) => `${e.claim} [${e.cite}] (${e.confidence})`), unknowns: c.engine.unknowns,
      },
    } : {}),
  };
}

/** Register all instrument / DSP tools (see `createInstrumentsTools`) under the source `@fm1box/instruments`. */
export function registerInstrumentsTools(registry: ToolRegistry, host: HostServices): void {
  registry.registerAll(createInstrumentsTools(host), '@fm1box/instruments');
}

/**
 * Component manifests and the engine inventory. The official / community entries are re-checked against
 * the pinned upstream clones when those are present (they are untrusted, read-only data: only parsed as
 * text, never built or run); without the clones those checks skip with an explicit reason.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { allComponents, getComponent, instantiateInstrument, searchCatalog } from './catalog';
import { compileGraph } from './compiler';
import { KERNEL_CATEGORIES } from './kernels';
import { builtinKernels } from './library';
import { ComponentManifest, builtinNodeManifests, getNodeManifest, manifestFromKernel } from './manifest';
import { COMMUNITY_ENGINES, OFFICIAL_ENGINES } from './official';
import { INSTRUMENT_TEMPLATES } from './patches';
import { checkCustomKernel } from './registry';

const UPSTREAM = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', 'vendor', 'upstream');
const OPEN = join(UPSTREAM, 'm-vave__fm1_open'), FELUCCA = join(UPSTREAM, 'hugelton__Felucca-Engines');
const lines = (root: string, file: string, from: number, to: number): string => readFileSync(join(root, file), 'utf8').split(/\r?\n/).slice(from - 1, to).join('\n');
/** Parse `{"Name",max,default,names}` entries of an fm1_param_t table. */
const paramTable = (text: string): [string, number, number][] => [...text.matchAll(/\{\s*"([^"]+)"\s*,\s*(\d+)\s*,\s*(\d+)\s*,/g)].map((m) => [m[1]!, Number(m[2]), Number(m[3])]);

describe('component manifests', () => {
  it('every catalogue entry is a valid manifest with a unique id', () => {
    const all = allComponents();
    expect(new Set(all.map((c) => c.id)).size).toBe(all.length);
    for (const c of all) {
      const parsed = ComponentManifest.safeParse(c);
      expect(parsed.success, `${c.id}: ${parsed.success ? '' : JSON.stringify(parsed.error.issues.slice(0, 2))}`).toBe(true);
      expect(c.license.length, c.id).toBeGreaterThan(0);
      expect(c.provenance.origin.length, c.id).toBeGreaterThan(0);
      expect(c.targets.length, c.id).toBeGreaterThan(0);
    }
    expect(all.filter((c) => c.kind === 'instrument')).toHaveLength(INSTRUMENT_TEMPLATES.length);
  });

  it('covers every category the mandate lists with working node types', () => {
    const byCategory: Record<string, string[]> = {};
    for (const m of builtinNodeManifests()) (byCategory[m.category] ??= []).push(m.id);
    expect(Object.fromEntries(Object.entries(byCategory).map(([k, v]) => [k, v.length]))).toEqual({
      fm: 1, oscillator: 5, wavetable: 1, filter: 3, envelope: 3, lfo: 1, modulation: 7, sampling: 1, drums: 3, granular: 1, physical: 1, mixer: 6, effect: 5, utility: 8, output: 1,
    });
    for (const category of Object.keys(byCategory)) expect(KERNEL_CATEGORIES as readonly string[]).toContain(category);
    expect(builtinNodeManifests()).toHaveLength(47);
  });

  it('derives ports, parameters, cost and provenance of a node from its kernel', () => {
    const svf = getNodeManifest('filter.svf')!;
    expect(svf).toMatchObject({ kind: 'node', tier: 'fm1box-builtin', category: 'filter', license: 'FM1box' });
    expect(svf.provenance).toMatchObject({ origin: 'fm1box-builtin', confidence: 'verified-source' });
    expect(svf.ports.map((p) => `${p.direction}:${p.id}:${p.kind}`)).toEqual(['in:in:audio', 'in:mod:control', 'in:pitch:control', 'out:lp:audio', 'out:bp:audio', 'out:hp:audio']);
    expect(svf.ports[0]).toMatchObject({ required: true });
    expect(svf.ports[2]).toMatchObject({ default: 60 });
    expect(svf.params.find((p) => p.id === 'cutoff')).toMatchObject({ min: 20, max: 20000, default: 1000, unit: 'Hz', curve: 'log', modulatable: true, static: false });
    expect(svf.cost).toMatchObject({ stateBytes: 8, bufferBytes: 0, confidence: 'inferred' });
    expect(svf.cost!.opsPerSample).toBeGreaterThan(10);
    expect(svf.dependencies).toEqual(expect.arrayContaining(['fn:tanpi', 'fn:exp2', 'table:sine', 'table:pow2']));
    expect(svf.controlHints.map((h) => h.param)).toEqual(['cutoff', 'res', 'keytrack']);
    expect(svf.targets.find((t) => t.target === 'target-c')).toMatchObject({ status: 'unverified' });
    expect(svf.targets.find((t) => t.target === 'fm1-device')).toMatchObject({ status: 'unverified' });
    expect(svf.presets[0]!.values).toMatchObject({ cutoff: 1000, res: 0.2 });
    const delay = getNodeManifest('fx.delay')!;
    expect(delay.params.find((p) => p.id === 'maxMs')).toMatchObject({ static: true, modulatable: false });
    expect(delay.cost!.bufferBytes).toBe((Math.ceil(0.4 * 44100) + 4) * 4);
    expect(getNodeManifest('sample.player')!.dependencies).toContain('asset:sample');
    expect(getNodeManifest('out.stereo')!.ports.map((p) => p.id)).toEqual(['in', 'l', 'r']); // hidden master buffers are not ports
    // every kernel cost is positive and labelled inferred
    for (const k of builtinKernels()) {
      const m = manifestFromKernel(k);
      expect(m.cost!.confidence, k.def.id).toBe('inferred');
      expect(m.cost!.codeBytes, k.def.id).toBeGreaterThan(0);
    }
  });

  it('built-in instruments compile, expose parameters, and their presets only use those parameters', () => {
    for (const t of INSTRUMENT_TEMPLATES) {
      const g = t.build('g');
      const m = getComponent(t.id)!;
      expect(m).toMatchObject({ kind: 'instrument', tier: 'fm1box-builtin' });
      expect(m.engine, t.id).toBeUndefined();
      expect(m.provenance.note).toContain('Not an engine of the official firmware');
      expect(compileGraph(g).ok, t.id).toBe(true);
      expect(m.params.map((p) => p.id)).toEqual(g.params.map((p) => p.id));
      expect(m.cost!.confidence).toBe('inferred');
      expect(m.dependencies).toContain('node:out.stereo');
      const ids = new Set(g.params.map((p) => p.id));
      for (const preset of t.presets) {
        for (const [key, value] of Object.entries(preset.values)) {
          expect(ids.has(key), `${t.id} preset ${preset.id} key ${key}`).toBe(true);
          const p = g.params.find((x) => x.id === key)!;
          expect(value >= p.min && value <= p.max, `${t.id} preset ${preset.id}: ${key}=${value}`).toBe(true);
        }
      }
      const ccs = g.params.map((p) => p.cc).filter((c) => c !== undefined);
      expect(new Set(ccs).size, `${t.id}: duplicate CC`).toBe(ccs.length);
    }
  });

  it('instantiates graph instruments and source engines differently', () => {
    const bell = instantiateInstrument('fm1box.fmBell', null, { instrumentId: 'i1', graphId: 'g1' });
    expect(bell.instrument).toMatchObject({ id: 'i1', kind: 'graph', graphId: 'g1' });
    expect(bell.graph!.id).toBe('g1');
    expect(bell.firmware).toBeUndefined();
    const pluck = instantiateInstrument('official.pluck', null, { instrumentId: 'i2' });
    expect(pluck.graph).toBeUndefined();
    expect(pluck.instrument).toMatchObject({ kind: 'source', sourceRef: { firmwareId: 'upstream-m-vave-fm1_open', symbol: 'GROOVE_PLUCK' } });
    expect(pluck.instrument.provenance).toMatchObject({ origin: 'upstream:m-vave/fm1_open', license: 'MIT' });
    expect(pluck.firmware).toMatchObject({ role: 'donor', capability: 'partial-source' });
    expect(() => instantiateInstrument('filter.svf', null)).toThrow(/node/);
    expect(() => instantiateInstrument('nope', null)).toThrow(/No catalogue entry/);
  });

  it('search ranks name matches first and filters by kind, tier and category', () => {
    expect(searchCatalog({ query: 'bass' }).entries.slice(0, 2).map((e) => e.id).sort()).toEqual(['fm1box.subBass', 'official.bass303']);
    expect(searchCatalog({ kind: 'node', category: 'drums' }).entries.map((e) => e.id)).toEqual(['drum.kick', 'drum.snare', 'drum.hat']);
    expect(searchCatalog({ query: 'official' }).total).toBe(6);
    expect(searchCatalog({ query: 'pluck' }).entries.map((e) => e.id)).toEqual(expect.arrayContaining(['fm1box.pluck', 'official.pluck', 'phys.pluck']));
    expect(searchCatalog({ limit: 3 }).entries).toHaveLength(3);
  });

  it('validates custom kernel definitions', () => {
    const k = checkCustomKernel({ id: 'custom.x', name: 'X', outputs: [{ id: 'out', kind: 'control' }], params: [{ id: 'v', name: 'V', min: 0, max: 1, default: 0.5 }], code: 'out = v * 2;' });
    expect(manifestFromKernel(k, 'custom')).toMatchObject({ tier: 'custom', category: 'custom', license: 'project' });
    expect(manifestFromKernel(k, 'custom').targets.map((t) => t.target)).toEqual(['host-interp', 'target-c']);
    expect(() => checkCustomKernel({ id: 'osc.mine', name: 'X', code: '' })).toThrow(/custom\.myNode/);
    expect(() => checkCustomKernel({ id: 'custom.y', name: 'Y', params: [{ id: 'p', name: 'P', min: 1, max: 0, default: 0 }], code: '' })).toThrow(/range/);
    expect(() => checkCustomKernel({ id: 'custom.z', name: 'Z', outputs: [{ id: 'sr', kind: 'audio' }], code: '' })).toThrow(/reserved/);
  });
});

describe('official engine inventory', () => {
  it('lists exactly the six track sources of the official firmware as proprietary-on-device source engines', () => {
    expect(OFFICIAL_ENGINES.map((e) => [e.id, e.name, e.engine!.symbol])).toEqual([
      ['official.dx7', 'DX7 FM', 'GROOVE_DX7'], ['official.bass303', 'BASS 303', 'GROOVE_303'], ['official.drum808', 'DRUM 808', 'GROOVE_808'],
      ['official.psg', 'PSG', 'GROOVE_PSG'], ['official.pluck', 'PLUCK', 'GROOVE_PLUCK'], ['official.sampler', 'SAMPLER', 'GROOVE_SAMPLE'],
    ]);
    for (const e of OFFICIAL_ENGINES) {
      expect(e).toMatchObject({ kind: 'engine', tier: 'official' });
      expect(e.engine).toMatchObject({ kind: 'source', device: 'proprietary-on-device', source: 'open-source-simulator' });
      expect(e.provenance).toMatchObject({ origin: 'upstream:m-vave/fm1_open', confidence: 'verified-source' });
      expect(e.targets.find((t) => t.target === 'host-ts')!.status).toBe('unsupported'); // FM1box does not claim to render them
      expect(e.engine!.evidence.length).toBeGreaterThanOrEqual(8);
      for (const ev of e.engine!.evidence) expect(ev.cite, e.id).toMatch(/^m-vave__fm1_open\/[\w./-]+:\d+(-\d+)?$/);
      expect(e.engine!.unknowns.join(' ')).toContain('sealed_audio_api');
      expect(e.dependencies).toContain('binary:sdk/lib/libfm1_engine.a');
    }
    expect(COMMUNITY_ENGINES.map((e) => e.id)).toEqual(['felucca.analog', 'felucca.lofi', 'felucca.trio', 'felucca.wheel', 'felucca.noise', 'felucca.phase']);
    for (const e of COMMUNITY_ENGINES) {
      expect(e).toMatchObject({ tier: 'community', license: 'MIT' });
      expect(e.engine).toMatchObject({ kind: 'source', device: 'not-on-official-firmware', source: 'open-source' });
      expect(e.params).toHaveLength(8);
      for (const preset of e.presets) for (const p of e.params) expect(preset.values[p.id]! >= p.min && preset.values[p.id]! <= p.max, `${e.id} ${preset.name} ${p.id}`).toBe(true);
    }
    // nothing FM1box made is labelled official, and nothing official claims an FM1box graph
    for (const c of allComponents()) {
      if (c.tier === 'official') expect(c.provenance.origin).toBe('upstream:m-vave/fm1_open');
      if (c.provenance.origin === 'fm1box-builtin') expect(c.tier).toBe('fm1box-builtin');
    }
  });

  const haveOpen = existsSync(join(OPEN, 'sdk', 'synth.json'));
  it.skipIf(!haveOpen)(`matches the pinned m-vave/fm1_open sources${haveOpen ? '' : ' — SKIPPED: vendor/upstream/m-vave__fm1_open is not present on this machine'}`, () => {
    const synth = JSON.parse(readFileSync(join(OPEN, 'sdk', 'synth.json'), 'utf8'));
    expect(synth).toMatchObject({ sealed_audio_api: true, block_frames: 128, sample_rate: 44100 });
    expect(lines(OPEN, 'app/instrument.h', 19, 27).replace(/\s+/g, ' ')).toContain('GROOVE_DX7, GROOVE_303, GROOVE_808, GROOVE_PSG, GROOVE_PLUCK, GROOVE_SAMPLE');
    expect(lines(OPEN, 'app/screen.c', 149, 149)).toContain('{"DX7 FM", "BASS 303", "DRUM 808", "PSG", "PLUCK", "SAMPLER"}');
    expect(lines(OPEN, 'sdk/include/fm1_engine_control.h', 10, 10)).toContain('int fm1_engine_render(int32_t *output, unsigned frames);');
    expect(lines(OPEN, 'app/board/audio.c', 42, 42)).toContain('The library renders the instrument');
    expect(lines(OPEN, 'sdk/Build.ps1', 346, 346)).toContain("frozen='sdk/lib/libfm1_engine.a'");

    const table = (id: string) => getComponent(id)!.params.map((p) => [p.name, p.max, p.default]);
    expect(table('official.bass303')).toEqual(paramTable(lines(OPEN, 'third_party/synth/bass303.c', 15, 18)));
    expect(table('official.pluck')).toEqual(paramTable(lines(OPEN, 'third_party/synth/pluck.c', 19, 20)));
    expect(table('official.psg')).toEqual(paramTable(lines(OPEN, 'web/synth/psg.c', 14, 15)));
    const pad = getComponent('official.sampler')!.engine!.parts[0]!.params.map((p) => [p.name, p.max, p.default]);
    expect(pad).toEqual(paramTable(lines(OPEN, 'web/synth/sampledrum.c', 48, 50)));
    // drum parts: parameter counts per part as published in counts[]
    expect(lines(OPEN, 'third_party/synth/drum808.c', 36, 36)).toContain('{8,10,9,9,9,9,10,8,8,8,8,3}');
    expect(getComponent('official.drum808')!.engine!.parts.map((p) => p.params.length)).toEqual([8, 10, 9, 9, 9, 9, 10, 8, 8, 8, 8, 3]);
    const bd = lines(OPEN, 'third_party/synth/drum808.c', 23, 23);
    for (const [name, def] of [['Level', 64], ['Tone', 42], ['Decay', 87], ['Tune', 64], ['Attack', 24]] as const) expect(bd).toContain(`P("${name}",${def})`);
    // DX7 limits: op_max[21] and global_max[19]
    const limits = lines(OPEN, 'web/engine/sound.c', 1440, 1450);
    const nums = (name: string) => limits.slice(limits.indexOf(name)).match(/\{([\d,\s]+)\}/)![1]!.split(',').map((x) => Number(x.trim()));
    const dx = getComponent('official.dx7')!.engine!.parts;
    expect(dx[0]!.params.map((p) => p.max)).toEqual(nums('op_max'));
    expect(dx[1]!.params.map((p) => p.max)).toEqual(nums('global_max'));
    expect(dx[1]!.params.map((p) => Number(p.id.slice(1)))).toEqual(Array.from({ length: 19 }, (_, i) => 126 + i));
    expect(lines(OPEN, 'app/fm_patch.h', 5, 5)).toContain('FM1_FM_PROGRAMS = 128, FM1_FM_FACTORY_PROGRAMS = 16');
    expect(lines(OPEN, 'third_party/synth/bass303.h', 18, 18)).toContain('BASS303_VOICES = 4');
    expect(lines(OPEN, 'app/synth/sampledrum.h', 7, 7)).toContain('SAMPLE_DRUM_PADS = 8, SAMPLE_DRUM_VOICES = 24');
  });

  const haveFelucca = existsSync(join(FELUCCA, 'src', 'eng_analog.c'));
  it.skipIf(!haveFelucca)(`matches the pinned hugelton/Felucca-Engines sources${haveFelucca ? '' : ' — SKIPPED: vendor/upstream/hugelton__Felucca-Engines is not present on this machine'}`, () => {
    expect(readFileSync(join(FELUCCA, 'LICENSE'), 'utf8')).toMatch(/^MIT License/);
    for (const e of COMMUNITY_ENGINES) {
      const file = e.engine!.files[0]!;
      const [from, to] = e.engine!.evidence[0]!.cite.split(':')[1]!.split('-').map(Number);
      const rows = [...lines(FELUCCA, file, from!, to!).matchAll(/\{"([A-Z0-9]+)",\s*F_\w+,\s*(-?\d+),\s*(-?\d+),\s*(-?\d+),/g)].map((m) => [m[1], Number(m[2]), Number(m[3]), Number(m[4])]);
      expect(rows, e.id).toHaveLength(8);
      expect(e.params.map((p) => [p.name, p.min, p.max, p.default]), e.id).toEqual(rows);
      const src = readFileSync(join(FELUCCA, file), 'utf8');
      for (const preset of e.presets) expect(src, `${e.id} preset ${preset.name}`).toContain(`{"${preset.name}", {`);
    }
  });
});

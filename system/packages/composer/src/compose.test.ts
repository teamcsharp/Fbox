/**
 * Composition analysis, licence rules, adapter generation and the Felucca table port (pure).
 */
import { describe, expect, it } from 'vitest';
import { getHardwareProfile, type ControlMapping } from '@fm1box/project-model';
import { analyzeComposition, uniquePrefix } from './compose.ts';
import { combineLicences, licenceFamily, licenceFromDocs, spdxOf } from './licence.ts';
import { generateComposition, controlIndex } from './adapters.ts';
import { feTables, feTablesHeader, pyRound } from './fetables.ts';
import { planExtraction } from './extract.ts';
import { mapControlName, classifyExternal } from './world.ts';
import { ComposerSettings, readComposition, type CompositionElement, type ExtractionPlan } from './model.ts';
import { SYNTH, entity, memoryTree } from './test-helpers.ts';

const profile = getHardwareProfile('fm1');
const el = (id: string, role: CompositionElement['role'], over: Partial<CompositionElement> = {}): CompositionElement => ({ id, firmwareId: `fw:${id}`, firmwareName: id, version: '1', analysisKey: `k_${id}`, entityId: `e_${id}`, name: id, role, mode: 'source', prefix: id.slice(0, 4), licence: 'MIT', verdict: 'adaptable', options: {}, addedAt: '2026-12-01T00:00:00Z', ...over });
const synthPlan = (licence: string | null, name = 'synth_render'): ExtractionPlan => planExtraction({ key: 'k', firmware: { id: 'fw', name: 'Synth', version: '1', licence, world: 'felucca-platform', revision: null }, ctx: memoryTree(SYNTH), entity: entity({ id: 'instrument:s', kind: 'instrument', name: 'S', symbols: [name] }), controls: profile.controls });

describe('licences', () => {
  it('families', () => {
    expect(licenceFamily('MIT')).toBe('permissive');
    expect(licenceFamily('GPL-3.0-only WITH FM1 SDK linking exception (app)')).toBe('gpl3');
    expect(licenceFamily('MPL-2.0')).toBe('weak-copyleft');
    expect(licenceFamily('OFL-1.1')).toBe('font');
    expect(licenceFamily('all rights reserved (text)')).toBe('proprietary');
    expect(licenceFamily(null)).toBe('none');
    expect(licenceFamily('GPL-2.0-only')).toBe('gpl2-only');
  });
  it('GPL-3.0 + MIT + OFL font = GPL-3.0-only whole firmware, no conflict', () => {
    const c = combineLicences([{ element: 'a', licence: 'MIT' }, { element: 'b', licence: 'GPL-3.0-only' }, { element: 'f', licence: 'OFL-1.1' }]);
    expect(c.conflicts).toEqual([]);
    expect(c.result).toBe('GPL-3.0-only (whole firmware)');
    expect(c.notes.join(' ')).toMatch(/MPL-2\.0 §3\.3/);
  });
  it('proprietary or unlicensed parts are blocking conflicts with alternatives', () => {
    const c = combineLicences([{ element: 'a', licence: 'GPL-3.0-only' }, { element: 'b', licence: 'all rights reserved' }, { element: 'c', licence: null }]);
    expect(c.conflicts).toHaveLength(2);
    expect(c.conflicts[0]).toMatch(/reimplement/);
    expect(c.result).toMatch(/^undetermined/);
    expect(combineLicences([{ element: 'a', licence: 'GPL-2.0-only' }, { element: 'b', licence: 'GPL-3.0-only' }]).conflicts[0]).toMatch(/GPL-2\.0-only/);
  });
  it('licence of a file named in LICENSING.md; spdx ids', () => {
    expect(licenceFromDocs('firmware/gen/felucca_font.h', [{ path: 'LICENSING.md', text: 'x\n| Terminus font, rendered into `firmware/gen/felucca_font.h` | SIL OFL 1.1 | y |\n' }])).toEqual({ licence: 'OFL-1.1', evidence: 'LICENSING.md:2' });
    expect(spdxOf('GPL-3.0-only WITH exception')).toBe('GPL-3.0-only');
    expect(spdxOf(null)).toBe('NOASSERTION');
  });
});

describe('world knowledge', () => {
  it('maps control constants to FM-1 controls by name', () => {
    expect(mapControlName('BTN_OCT_UP', profile.controls)).toBe('button.OCT_UP');
    expect(mapControlName('BTN_GLO', profile.controls)).toBe('button.GLO');
    expect(mapControlName('ENC_KNOB3', profile.controls)).toBe('encoder.4');
    expect(mapControlName('ENC_PRESETS', profile.controls)).toBe('encoder.6');
    expect(mapControlName('FOO', profile.controls)).toBeNull();
  });
  it('classifies external names', () => {
    expect(classifyExternal('memset', 'x', null).adapter).toBe('libc.platform');
    expect(classifyExternal('printf', 'x', null).adapter).toBeNull();
    expect(classifyExternal('fm1_engine_render', 'official-sdk', null).closed).toBe(true);
    expect(classifyExternal('settings_save', 'x', null).category).toBe('storage');
  });
  it('controlIndex follows the adapter numbering', () => {
    expect(controlIndex(profile.controls, 'button.HOME')).toEqual({ kind: 'button', index: 8 });
    expect(controlIndex(profile.controls, 'encoder.2')).toEqual({ kind: 'encoder', index: 2 });
    expect(controlIndex(profile.controls, 'key.07')).toEqual({ kind: 'key', index: 7 });
  });
});

describe('analyzeComposition', () => {
  const base = { resolutions: [], controlMap: [] as ControlMapping[], profile, mode: 'app' as const };
  it('two audio elements want the audio interrupt: mixer by default', () => {
    const a = analyzeComposition({ ...base, elements: [el('aa', 'instrument'), el('bb', 'instrument')], plans: { aa: synthPlan('MIT'), bb: synthPlan('MIT') } });
    const c = a.conflicts.find((x) => x.kind === 'audio-owner')!;
    expect(c.resolved).toEqual({ action: 'mixer', value: undefined, by: 'default' });
    expect(a.licences.result).toMatch(/permissive|MPL/);
  });
  it('shared prefixes and control double assignments are blocking until resolved', () => {
    const cm: ControlMapping[] = [
      { id: 'c1', controlId: 'button.GLO', event: 'press', scope: '*', action: { type: 'navigate', ref: 'page:1' } },
      { id: 'c2', controlId: 'button.GLO', event: 'press', scope: '*', action: { type: 'param.inc', ref: 'composer.octave', value: 1 } },
    ];
    const a = analyzeComposition({ ...base, controlMap: cm, elements: [el('aa', 'screen', { prefix: 'same' }), el('bb', 'instrument', { prefix: 'same' })], plans: { aa: synthPlan('MIT'), bb: synthPlan('MIT') } });
    expect(a.conflicts.find((c) => c.id === 'prefix:same')!.severity).toBe('blocking');
    const ctl = a.conflicts.find((c) => c.kind === 'control')!;
    expect(ctl.severity).toBe('blocking');
    expect(ctl.resolutions[0]!.action).toBe('reassign');
    expect(a.blocking).toBeGreaterThanOrEqual(2);
    const resolved = analyzeComposition({ ...base, controlMap: cm, resolutions: [{ conflictId: 'prefix:same', action: 'rename', value: 'x2', at: '' }, { conflictId: ctl.id, action: 'reassign', value: 'button.FX', at: '' }], elements: [el('aa', 'screen', { prefix: 'same' }), el('bb', 'instrument', { prefix: 'same' })], plans: { aa: synthPlan('MIT'), bb: synthPlan('MIT') } });
    expect(resolved.blocking).toBe(a.blocking - 2);
  });
  it('licence conflict, missing plan, app entry and ext without the SDK hooks are blocking', () => {
    const a = analyzeComposition({ ...base, mode: 'ext', sdkHasExtHooks: false, elements: [el('aa', 'instrument', { licence: 'GPL-3.0-only' }), el('bb', 'instrument'), el('cc', 'screen')], plans: { aa: synthPlan('GPL-3.0-only'), bb: { ...synthPlan('MIT'), licences: { ...synthPlan('MIT').licences, pulledIn: [{ licence: 'all rights reserved', files: ['x.c'], family: 'proprietary' }] } } } });
    expect(a.conflicts.map((c) => c.kind)).toEqual(expect.arrayContaining(['licence', 'missing-plan', 'app-entry']));
    const app = analyzeComposition({ ...base, appEntryFiles: ['src/app.c'], elements: [el('aa', 'instrument')], plans: { aa: synthPlan('MIT') } });
    expect(app.conflicts.find((c) => c.kind === 'app-entry')!.message).toMatch(/src\/app\.c/);
  });
  it('budget against the profile', () => {
    const a = analyzeComposition({ ...base, elements: [el('aa', 'instrument')], plans: { aa: synthPlan('MIT') }, platform: { appBytes: 30000, ramBytes: 20000, evidence: 'test' } });
    expect(a.budget.appFlashUsePct).toBeGreaterThan(0);
    expect(a.budget.limits.ramBytes).toBe(profile.memory.ramBytes.value);
  });
  it('uniquePrefix', () => {
    expect(uniquePrefix('Felucca ANALOG', ['felucca_anal'])).toBe('felucca_anal2');
  });
});

describe('generateComposition', () => {
  const planUi = planExtraction({ key: 'k', firmware: { id: 'fw', name: 'Synth', version: '1', licence: 'GPL-3.0-only', world: 'felucca-platform', revision: null }, ctx: memoryTree(SYNTH), entity: entity({ id: 'screen:title', kind: 'screen', name: 'draw_title', symbols: ['draw_title'] }), docs: [{ path: 'LICENSING.md', text: SYNTH['LICENSING.md']! }], controls: profile.controls });
  const sources = new Map(Object.entries(SYNTH).map(([p, t]) => [`k|${p}`, t]));
  it('writes composer.h, byte-identical copies, an assembled range file, the LCD adapter and the host (app mode)', () => {
    const r = generateComposition({ elements: [el('ui', 'screen')], plans: { ui: planUi }, controlMap: [{ id: 'c', controlId: 'button.OCT_UP', event: 'press', scope: '*', action: { type: 'param.inc', ref: 'composer.octave', value: 1 } }], controls: profile.controls, mode: 'app', sources });
    const paths = r.files.map((f) => f.path);
    expect(paths).toEqual(expect.arrayContaining(['src/composer/composer.h', 'composer/ui/font.h', 'composer/ui/extracted.inc', 'src/composer/ui/ui_adapter.c', 'composer/ui/PROVENANCE.json', 'src/composer/composer_app.c']));
    expect(r.files.find((f) => f.path === 'composer/ui/font.h')!.copy).toEqual({ analysisKey: 'k', treePath: 'firmware/gen/font.h' });
    const asm = r.files.find((f) => f.path === 'composer/ui/extracted.inc')!.content!;
    expect(asm).toMatch(/#line 4 "firmware\/src\/ui\.c"/);
    const adapter = r.files.find((f) => f.path === 'src/composer/ui/ui_adapter.c')!.content!;
    expect(adapter).toMatch(/static void lcd_fill\(/);
    expect(adapter).toMatch(/const fm1box_component_t cmp_ui = /);
    const host = r.files.find((f) => f.path === 'src/composer/composer_app.c')!.content!;
    expect(host).toMatch(/void fm1box_app_render\(/);
    expect(host).toMatch(/\{ 0, 1, 0, 1, 0, 0, 1, -2, 2 \}/);   // OCT+ -> composer.octave +1, clamped -2..2
    expect(r.controls[0]!.supported).toBe(true);
    const prov = JSON.parse(r.files.find((f) => f.path === 'composer/ui/PROVENANCE.json')!.content!);
    expect(prov.files.find((f: { path: string }) => f.path === 'firmware/gen/font.h').licence).toBe('OFL-1.1');
  });
  it('ext mode implements the fm1box_ext_* hooks; two audio elements get a mixer; namespacing of external names', () => {
    const p0 = synthPlan('MIT');
    const p = { ...p0, adapters: [...p0.adapters, { id: 'contract.felucca-engine', kind: 'contract' as const, description: 'engine contract', generated: true }] };
    const r = generateComposition({ elements: [el('aa', 'instrument'), el('bb', 'instrument')], plans: { aa: p, bb: p }, controlMap: [], controls: profile.controls, mode: 'ext', sources });
    const host = r.files.find((f) => f.path === 'src/composer/composer_app.c')!.content!;
    expect(host).toMatch(/void fm1box_ext_render\(/);
    expect(host).not.toMatch(/fm1box_app_render/);
    expect(host).toMatch(/mixer: one scratch buffer per element/);
    expect(r.notes.join(' ')).toMatch(/CR-SDK-COMPOSER-1/);
    const ad = r.files.find((f) => f.path === 'src/composer/aa/aa_adapter.c')!.content!;
    expect(ad).toMatch(/#define synth_render aa_synth_render/);
    expect(r.problems.join(' ')).toMatch(/no engine_t record/);
  });
  it('blocked / reimplement elements are not generated', () => {
    const p = { ...synthPlan(null), verdict: 'reimplement' as const };
    const r = generateComposition({ elements: [el('aa', 'instrument')], plans: { aa: p }, controlMap: [], controls: profile.controls, mode: 'app', sources });
    expect(r.problems[0]).toMatch(/verdict reimplement/);
  });
});

describe('composition settings', () => {
  it('defaults, validation and invalid data reported', () => {
    expect(readComposition({}).composition).toEqual(ComposerSettings.parse({}));
    expect(readComposition({ composer: { elements: [{ id: 'X' }] } }).problem).toMatch(/invalid/);
  });
});

describe('Felucca-Engines table port', () => {
  it('Python rounding and the generator\'s own invariants', () => {
    expect(pyRound(2.5)).toBe(2);
    expect(pyRound(3.5)).toBe(4);
    expect(pyRound(-0.5) === 0).toBe(true);
    expect(pyRound(-1.5)).toBe(-2);
    const t = feTables();
    expect(t.sine).toHaveLength(1025);
    expect(t.sine[256]).toBe(32767);
    expect(t.pitchOct).toHaveLength(192);
    expect(t.svfG).toHaveLength(128);
    expect(t.tanhQ15[256]).toBe(Math.trunc(32767 * Math.tanh(2)));
    const h = feTablesHeader();
    expect(h.startsWith('/* generated by tools/gen_engine_tables.py (Felucca-Engines) */\n#pragma once\n#include <stdint.h>\n#define FS 44100\n#define CTL 32\n')).toBe(true);
    expect(() => feTablesHeader(48000)).toThrow(/Only 44100/);
  });
});

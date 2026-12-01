/**
 * Extraction planning: closure, host boundary, copy modes, licences, verdicts — on synthetic trees (always) and on
 * the real upstream trees in vendor/ (skipped with the reason when absent).
 */
import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { getHardwareProfile } from '@fm1box/project-model';
import { mergeRanges, planExtraction, proposeReimplementation, referencedNames, reimplementationTemplate, roleOfKind } from './extract.ts';
import { SYNTH, TREES, diskTree, entity, memoryTree } from './test-helpers.ts';

const FW = { id: 'test:synth', name: 'Synth', version: '1.0', licence: 'GPL-3.0-only', world: 'felucca-platform', revision: null };
const controls = getHardwareProfile('fm1').controls;

describe('referencedNames', () => {
  it('drops fields, locals, parameters, keywords and function-pointer declarators', () => {
    const { refs, locals } = referencedNames('static int f(int a, voice_t *v) { int k = a + G; v->level = k; s.x = H(k); void (*cb)(int); return T; }', new Set(['voice_t']));
    const names = refs.map((r) => r.name);
    expect(names).toEqual(expect.arrayContaining(['f', 'voice_t', 'G', 'H', 'T']));
    expect(names).not.toContain('level');
    expect(names).not.toContain('x');
    expect(names).not.toContain('k');
    expect(names).not.toContain('cb');
    expect(locals.has('a')).toBe(true);
    expect(refs.find((r) => r.name === 'H')!.called).toBe(true);
  });
  it('treats macro parameters as locals', () => {
    expect(referencedNames('((r) << 11 | (g) << 5 | (b))', new Set(), ['r', 'g', 'b']).refs).toEqual([]);
  });
});

describe('planExtraction on a synthetic tree', () => {
  const ctx = memoryTree(SYNTH);
  const docs = [{ path: 'LICENSING.md', text: SYNTH['LICENSING.md']! }];
  it('engine: closure inside the tree, host contract shown by the test host, ranges copy, MIT', () => {
    const p = planExtraction({ key: 'k1', firmware: { ...FW, licence: 'MIT' }, ctx, entity: entity({ id: 'instrument:synth', kind: 'instrument', name: 'SYNTH', symbols: ['synth_render'], evidence: [{ type: 'source', file: 'firmware/src/synth.c', line: 7, endLine: 11 }] }), docs, controls });
    expect(p.role).toBe('instrument');
    expect(p.members.map((m) => m.name)).toEqual(expect.arrayContaining(['synth_render', 'shape', 'table', 'voices', 'voice_t', 'GAIN']));
    const host = p.requires.host.find((r) => r.symbol === 'HOST_SCALE')!;
    expect(host.category).toBe('host-contract');
    expect(host.note).toMatch(/tests\/host\.c:1/);
    expect(p.files).toHaveLength(1);
    expect(p.files[0]).toMatchObject({ path: 'firmware/src/synth.c', copy: 'whole', includeUnit: true, licence: 'MIT' });
    expect(p.upstreamTests[0]!.file).toBe('tests/host.c');
    expect(p.verdict).toBe('adaptable');
    expect(p.reasons.join(' ')).toMatch(/Manual adapter work remains/);
    expect(p.budget.ramBytes).toBeGreaterThan(0);
    expect(p.budget.flashDataBytes).toBe(0);
  });
  it('screen: driver calls become requirements with the generated LCD adapter; header licence from LICENSING.md', () => {
    const p = planExtraction({ key: 'k1', firmware: FW, ctx, entity: entity({ id: 'screen:title', kind: 'screen', name: 'draw_title', symbols: ['draw_title'], evidence: [{ type: 'source', file: 'firmware/src/ui.c', line: 4, endLine: 4 }] }), docs, controls });
    const lcd = p.requires.host.find((r) => r.symbol === 'lcd_fill')!;
    expect(lcd).toMatchObject({ category: 'lcd', adapter: 'lcd.felucca-platform', definedAt: 'firmware/hal/lcd.c:2' });
    expect(p.members.some((m) => m.file === 'firmware/hal/lcd.c')).toBe(false);
    const font = p.files.find((f) => f.path === 'firmware/gen/font.h')!;
    expect(font.licence).toBe('OFL-1.1');
    expect(font.licenceEvidence).toMatch(/LICENSING\.md:2/);
    expect(p.files.find((f) => f.path === 'firmware/src/ui.c')!.copy).toBe('ranges');
    expect(p.licences.resultIfAdded).toMatch(/GPL-3\.0-only/);
    expect(p.verdict).toBe('adaptable');
    expect(p.adapters.map((a) => a.id)).toContain('lcd.felucca-platform');
  });
  it('control handler: data only, mapped to the FM-1 control by name', () => {
    const p = planExtraction({ key: 'k1', firmware: FW, ctx, entity: entity({ id: 'input:oct-up', kind: 'input', name: 'OCT+', symbols: ['BTN_OCT_UP'], evidence: [{ type: 'source', file: 'firmware/src/main.c', line: 6, endLine: 6 }] }), docs, controls });
    expect(p.role).toBe('control-map');
    expect(p.members).toEqual([]);
    expect(p.requires.controls[0]).toMatchObject({ control: 'BTN_OCT_UP', mappedTo: 'button.OCT_UP' });
    expect(p.verdict).toBe('adaptable');
  });
  it('no licence: reimplement, never copied', () => {
    const p = planExtraction({ key: 'k1', firmware: { ...FW, licence: null }, ctx: memoryTree({ 'a.c': 'static int t[2] = {1,2};\nint render(void) { return t[0]; }\n' }), entity: entity({ id: 'instrument:a', kind: 'instrument', name: 'A', symbols: ['render'] }), controls });
    expect(p.verdict).toBe('reimplement');
    expect(p.reimplementation?.kind).toBe('dsp-graph');
    expect(p.licences.reusable).toBe(false);
  });
  it('binary-only firmware: reimplement with an FM1box-native proposal', () => {
    const p = planExtraction({ key: 'k2', firmware: { ...FW, licence: null, world: 'stock-binary' }, ctx: null, entity: entity({ id: 'screen:x', kind: 'screen', name: 'Main page' }), widgetScreenId: 'ui:x', controls });
    expect(p.verdict).toBe('reimplement');
    expect(p.reimplementation).toMatchObject({ kind: 'canvas-component', widgetScreenId: 'ui:x' });
  });
  it('closed library calls: reimplement', () => {
    const c = memoryTree({ 'app/eng.c': '/* SPDX-License-Identifier: GPL-3.0-only */\nint play(int n) { return fm1_engine_note(n); }\n' });
    const p = planExtraction({ key: 'k3', firmware: { ...FW, world: 'official-sdk' }, ctx: c, entity: entity({ id: 'instrument:p', kind: 'instrument', name: 'P', symbols: ['play'] }), controls });
    expect(p.verdict).toBe('reimplement');
    expect(p.reasons[0]).toMatch(/closed library: fm1_engine_note/);
  });
  it('missing source (absent submodule): blocked with the alternative', () => {
    const c = memoryTree({ 'src/engines.c': '/* SPDX-License-Identifier: GPL-3.0-only */\n#include "../engines/src/eng_x.c"\nconst void *const ENGINES[] = { &ENG_X };\n' });
    const p = planExtraction({ key: 'k4', firmware: FW, ctx: c, entity: entity({ id: 'instrument:x', kind: 'instrument', name: 'X', symbols: ['ENG_X'], evidence: [{ type: 'source', file: 'src/engines.c', line: 3, endLine: 3 }] }), controls });
    expect(p.verdict).toBe('blocked');
    expect(p.reasons.join(' ')).toMatch(/missing from the tree: \.\.\/engines\/src\/eng_x\.c/);
    expect(p.reasons.join(' ')).toMatch(/Alternative: an FM1box DSP graph/);
  });
});

describe('helpers', () => {
  it('mergeRanges merges overlaps and neighbours', () => {
    expect(mergeRanges([[10, 12], [1, 3], [4, 5], [11, 20]])).toEqual([[1, 5], [10, 20]]);
  });
  it('roles and reimplementation templates', () => {
    expect(roleOfKind('transition')).toBe('animation');
    expect(roleOfKind('input')).toBe('control-map');
    expect(reimplementationTemplate('ANALOG two saws into an SVF')).toBe('fm1box.subBass');
    expect(reimplementationTemplate('FM6 six operators')).toBe('fm1box.fmKeys');
    expect(reimplementationTemplate('drum kit')).toBe('fm1box.drumKit');
    expect(proposeReimplementation('driver', { name: 'x', summary: '' }, null).kind).toBe('none');
  });
});

describe.skipIf(!existsSync(TREES.engines))('Felucca-Engines ANALOG (vendor/upstream/hugelton__Felucca-Engines)', () => {
  const ctx = diskTree(TREES.engines);
  const p = planExtraction({ key: 'fe', firmware: { id: 'github:hugelton/Felucca-Engines', name: 'Felucca-Engines', version: 'checkout', licence: 'MIT', world: 'felucca-platform', revision: null }, ctx, entity: entity({ id: 'instrument:eng-analog-eng-analog', kind: 'instrument', name: 'ANALOG', symbols: ['ENG_ANALOG', 'analog_note_on', 'render', 'analog_render'], evidence: [{ type: 'source', file: 'src/eng_analog.c', line: 217, endLine: 237 }] }), controls });
  it('copies three MIT files whole, needs only generated tables and the engine contract', () => {
    expect(p.files.map((f) => `${f.path}:${f.copy}`).sort()).toEqual(['src/dsp.c:whole', 'src/eng_analog.c:whole', 'src/felucca_engine.h:whole']);
    expect(new Set(p.requires.host.map((r) => r.category))).toEqual(new Set(['generated', 'host-contract']));
    expect(p.requires.host.every((r) => r.adapter === 'tables.felucca-engines' || r.adapter === 'contract.felucca-engine')).toBe(true);
    expect(p.adapters.filter((a) => !a.generated)).toEqual([]);
    expect(p.verdict).toBe('adaptable');
    expect(p.licences.pulledIn).toEqual([{ licence: 'MIT', files: ['src/dsp.c', 'src/eng_analog.c', 'src/felucca_engine.h'], family: 'permissive' }]);
    expect(p.upstreamTests.find((t) => t.file === 'tests/fe_host.c')?.golden).toBe('tests/golden.txt');
    expect(p.provides.params.length).toBe(0); // params come from the anatomy entity, not given here
  });
});

describe.skipIf(!existsSync(TREES.dinghy))('Dinghy main page (vendor/upstream/zvenson__dinghy)', () => {
  const ctx = diskTree(TREES.dinghy);
  const docs = ['LICENSING.md'].map((p) => ({ path: p, text: ctx.readText(ctx.fileIndex.get(p)!) }));
  const p = planExtraction({ key: 'di', firmware: { id: 'github:zvenson/dinghy', name: 'Dinghy', version: '0.6.1', licence: 'GPL-3.0-only', world: 'felucca-platform', revision: null }, ctx, entity: entity({ id: 'screen:dinghy-draw-head', kind: 'screen', name: 'draw_head', symbols: ['draw_head'], evidence: [{ type: 'source', file: 'firmware/src/dinghy.c', line: 210, endLine: 215 }] }), extraSeeds: ['draw_note', 'draw_keys', 'draw_status', 'draw_midi'], docs, controls });
  it('stops at the LCD driver, binds last_note as state, keeps APP_VER as a build define, the font is OFL', () => {
    expect(p.requires.host.filter((r) => r.category === 'lcd').map((r) => r.symbol).sort()).toEqual(['lcd_blit', 'lcd_fill', 'lcd_sync']);
    expect(p.requires.host.find((r) => r.symbol === 'last_note')).toMatchObject({ category: 'state', adapter: 'state.composer' });
    expect(p.requires.buildDefines.map((d) => d.name)).toEqual(['APP_VER']);
    expect(p.files.find((f) => f.path === 'firmware/gen/felucca_font.h')).toMatchObject({ copy: 'whole', licence: 'OFL-1.1' });
    expect(p.files.find((f) => f.path === 'firmware/src/dinghy.c')!.copy).toBe('ranges');
    expect(p.files.some((f) => /lcd\.c|platform\.c$/.test(f.path) && f.copy === 'whole')).toBe(false);
    expect(p.requires.hostCalls.find((c) => c.fn === 'draw_head' && c.beforeLoop)).toBeTruthy();
    expect(p.requires.hostCalls.find((c) => c.fn === 'draw_status')!.args).toEqual(['oct', 'set.ch']);
    expect(p.budget.sectionBytes['.pool']).toBe(240 * 124 * 2);
    expect(p.verdict).toBe('adaptable');
  });
});

import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { MemoryFactStore, analyzeSourceTree, buildFacts, callGraphCaveats, callersOf, hashText, languageOf, licenceHeader, roleOf } from './source.ts';
import type { SourceFileInput } from './source.ts';
import { detectWorld, extractSourceEntities } from './semantic.ts';
import type { UnitCache } from './semantic.ts';
import type { Entity } from './model.ts';
import { DINGHY_SRC, MINI_TREE, skipNote, vendorPath } from './test-helpers.ts';

const inputsOf = (files: Record<string, string>): SourceFileInput[] => Object.entries(files).map(([path, text]) => ({ path, bytes: text.length, hash: hashText(text), read: () => text }));
const unitCache = (): UnitCache & { map: Map<string, Entity[]> } => { const map = new Map<string, Entity[]>(); return { map, get: (k) => map.get(k), set: (k, e) => { map.set(k, e); } }; };

describe('inventory', () => {
  it('classifies language and role from the path', () => {
    expect(languageOf('firmware/src/main.c')).toBe('c');
    expect(languageOf('sdk/config/linker.ld.in')).toBe('linker-script');
    expect(languageOf('Makefile')).toBe('make');
    expect(languageOf('x/FM-1.fwsc')).toBe('firmware-package');
    expect(roleOf('firmware/hal/lcd.c', 'c')).toBe('driver');
    expect(roleOf('tests/host.c', 'c')).toBe('test');
    expect(roleOf('third_party/synth/bass303.c', 'c')).toBe('third-party');
    expect(roleOf('firmware/src/eng_analog.c', 'c')).toBe('engine');
    expect(roleOf('firmware/src/ui_draw.c', 'c')).toBe('ui');
    expect(roleOf('LICENSE', 'text')).toBe('licence');
    expect(roleOf('web/engine/Simulator.c', 'c')).toBe('web');
  });
  it('reads SPDX tags and falls back to licence text hints', () => {
    expect(licenceHeader('/* SPDX-License-Identifier: GPL-3.0-only WITH GPL-3.0-linking-exception */\nint x;').spdx).toBe('GPL-3.0-only WITH GPL-3.0-linking-exception');
    expect(licenceHeader('// SPDX-License-Identifier: MIT\n// Copyright (c) 2026 Someone\n')).toMatchObject({ spdx: 'MIT', copyright: '2026 Someone' });
    expect(licenceHeader('/* Permission is hereby granted, free of charge, to any person */').licenseHint).toBe('MIT (text)');
    expect(licenceHeader('int main(void) { return 0; }')).toEqual({ spdx: null, licenseHint: null, copyright: null });
  });
  it('extracts build facts from a Makefile and a linker script', () => {
    const mk = buildFacts('Makefile', MINI_TREE.Makefile!, 'make')!;
    expect(mk.flags).toEqual(expect.arrayContaining(['-target pi32v2', '-mcpu=r3', '-Os', '-ffunction-sections']));
    expect(mk.defines.some((d) => d.startsWith('APP_VER'))).toBe(true);
    expect(mk.toolchains).toContain('pi32v2-clang');
    expect(mk.linkerScripts).toContain('firmware/app.ld');
    expect(mk.sources).toEqual(expect.arrayContaining(['firmware/src/main.c', 'firmware/src/synth.c']));
    expect(mk.outputs).toContain('mini.fwsc');
    const ld = buildFacts('firmware/app.ld', MINI_TREE['firmware/app.ld']!, 'linker-script')!;
    expect(ld.entry).toBe('_start');
    expect(ld.memory.map((m) => [m.name, m.originValue, m.lengthValue])).toEqual([['flash', 0x02000120, 568 * 1024], ['ram', 0x01c00000, 96 * 1024]]);
    expect(ld.sections).toEqual(expect.arrayContaining(['.text', '.pool']));
  });
});

describe('source tree analysis on a synthetic firmware tree', () => {
  const ctx = analyzeSourceTree(inputsOf(MINI_TREE));
  const m = ctx.model;
  const file = (p: string) => m.files.findIndex((f) => f.path === p);
  const fn = (name: string) => m.functions.find((f) => f.name === name)!;

  it('builds the include graph, including a relative parent path and unresolved system headers', () => {
    const main = m.files[file('firmware/src/main.c')]!;
    expect(main.includes.map((i) => m.files[i]!.path).sort()).toEqual(['firmware/hal/fm1_hw.h', 'firmware/src/synth.h']);
    expect(m.files[file('firmware/src/synth.h')]!.externalIncludes).toEqual(['stdint.h']);
    expect(m.files[file('firmware/src/synth.h')]!.missingLocalIncludes).toEqual([]);
    expect(ctx.closure(file('firmware/src/main.c')).map((i) => m.files[i]!.path).sort()).toEqual(['firmware/hal/fm1_hw.h', 'firmware/src/synth.h']);
    expect(m.stats.includeEdges).toBe(4);
  });
  it('builds a name-based call graph and says where it is approximate', () => {
    const calleeNames = (name: string) => fn(name).callees.map((c) => m.functions[c]!.name);
    expect(calleeNames('app_main')).toEqual(['settings_load', 'draw_home', 'clock_toggle', 'draw_edit']);
    expect(fn('app_main').external).toEqual(['fm1_input_edges']);
    expect(calleeNames('draw_home')).toEqual(['lcd_fill']);
    expect(callersOf(m, fn('lcd_fill').id).map((c) => m.functions[c]!.name).sort()).toEqual(['draw_edit', 'draw_home']);
    // synth_render calls through a table: ENGINES[0]->render(...)
    expect(fn('synth_render').indirectCalls).toBe(1);
    expect(callGraphCaveats(fn('synth_render'))[0]).toMatch(/through pointers or struct members/);
    // analog_render is only reachable through the engine table: flagged as address-taken
    expect(fn('analog_render').addressTaken).toBe(true);
    expect(callGraphCaveats(fn('analog_render')).join(' ')).toMatch(/address is taken/);
  });
  it('indexes symbols, computes global sizes and collects licences and build facts', () => {
    expect(m.symbols.find((s) => s.name === 'NVOICE')).toMatchObject({ kind: 'macro' });
    expect(m.symbols.find((s) => s.name === 'PG_EDIT')).toMatchObject({ kind: 'enum-const', detail: expect.stringContaining('= 1') });
    expect(m.globals.find((g) => g.name === 'phase')!.sizeBytes).toBe(24); // int32_t[NVOICE], NVOICE = 6
    expect(m.globals.find((g) => g.name === 'SINE_LUT')).toMatchObject({ sizeBytes: 128, numericTable: true, isConst: true });
    expect(m.globals.find((g) => g.name === 'ENG_ANALOG')!.sizeBytes).toBe(4 + 4 * 20 + 4 + 4);
    expect(m.stats.spdx).toEqual({ 'GPL-3.0-only': 3, 'MPL-2.0': 2 });
    expect(m.dominantLicence).toBe('GPL-3.0-only');
    expect(m.licenceFiles).toEqual(['LICENSE']);
    expect(m.build.memory.map((r) => r.name)).toEqual(['flash', 'ram']);
    expect(m.build.files.map((f) => f.path).sort()).toEqual(['Makefile', 'firmware/app.ld']);
    expect(m.stats.byRole.test).toBe(1);
  });
  it('detects the API world and extracts specific entities with source lines', () => {
    expect(detectWorld(ctx).world).toBe('felucca-platform');
    const sem = extractSourceEntities(ctx);
    const by = (pred: (e: Entity) => boolean) => sem.entities.find(pred)!;
    const engine = by((e) => e.extractor === 'felucca.engine-table');
    expect(engine).toMatchObject({ kind: 'instrument', name: 'ANALOG', confidence: 'verified-source' });
    expect(engine.params!.map((p) => [p.name, p.min, p.max, p.default])).toEqual([['WAVE', 0, 4, 0], ['CUT', 0, 127, 90], ['RES', 0, 127, 30]]);
    expect(engine.evidence[0]).toMatchObject({ type: 'source', file: 'firmware/src/synth.c' });
    expect(engine.symbols).toEqual(expect.arrayContaining(['ENG_ANALOG', 'analog_note_on', 'analog_render']));
    const audio = by((e) => e.name === 'app_audio' && e.kind === 'routing');
    expect(audio.confidence).toBe('verified-source');
    const lineOf = (needle: string) => MINI_TREE['firmware/src/main.c']!.split('\n').findIndex((l) => l.includes(needle)) + 1;
    expect(audio.evidence[0]).toMatchObject({ file: 'firmware/src/main.c', line: lineOf('static void app_audio') });
    const play = by((e) => e.kind === 'input' && e.attrs?.control === 'BTN_PLAY');
    expect(play.summary).toContain('clock_toggle()');
    expect(play.evidence[0]).toMatchObject({ line: lineOf('BTN_PLAY)) clock_toggle') });
    const tr = by((e) => e.kind === 'transition');
    expect(tr.summary).toMatch(/page = PG_HOME .*near a test of BTN_HOME/);
    expect(sem.entities.filter((e) => e.kind === 'screen' && /page-enum/.test(e.extractor)).map((e) => e.name)).toEqual(['PG_HOME', 'PG_EDIT', 'PG_GLOBAL']);
    expect(by((e) => e.kind === 'voice' && e.extractor === 'generic.named-constants').summary).toContain('NVOICE = 6');
    expect(by((e) => e.kind === 'timing' && e.extractor === 'generic.named-constants').summary).toContain('FS = 44100');
    expect(by((e) => e.kind === 'init' && e.name === 'Start-up sequence in app_main').summary).toContain('settings_load → draw_home');
    expect(by((e) => e.kind === 'driver' && e.extractor === 'generic.mmio-constants').summary).toContain('SPI1_BASE = 0x11d00');
    expect(by((e) => e.kind === 'asset').name).toContain('SINE_LUT');
    expect(by((e) => e.kind === 'resource' && e.extractor === 'build.linker-script').summary).toContain('flash origin 0x2000120');
    // every kind is either populated or carries an explicit open question
    const unknowns = sem.entities.filter((e) => e.confidence === 'unknown');
    expect(unknowns.length).toBeGreaterThan(0);
    for (const u of unknowns) { expect(u.question).toBeTruthy(); expect(u.nextStep).toBeTruthy(); }
    expect(unknowns.some((u) => u.kind === 'sequencer')).toBe(true);
  });
});

describe('incremental invalidation', () => {
  it('re-scans only the changed file and re-extracts only units that depend on it', () => {
    const store = new MemoryFactStore();
    const cache = unitCache();
    const first = analyzeSourceTree(inputsOf(MINI_TREE), { store });
    const sem1 = extractSourceEntities(first, { cache });
    expect(first.model.stats.scanned).toBe(Object.keys(MINI_TREE).length);
    expect(first.model.stats.reused).toBe(0);
    expect(sem1.reusedUnits).toBe(0);

    // unchanged tree: nothing is scanned, nothing re-extracted
    const again = analyzeSourceTree(inputsOf(MINI_TREE), { store });
    const sem2 = extractSourceEntities(again, { cache });
    expect(again.model.stats.scanned).toBe(0);
    expect(again.model.scannedPaths).toEqual([]);
    expect(sem2.reextracted).toEqual([]);
    expect(sem2.entities.map((e) => e.id)).toEqual(sem1.entities.map((e) => e.id));

    // change one leaf .c file: one scan, one unit
    const edited = { ...MINI_TREE, 'firmware/hal/lcd.c': MINI_TREE['firmware/hal/lcd.c']!.replace('*spi = c;', '*spi = c;\n    lcd_wait();') + 'void lcd_wait(void) {}\n' };
    const third = analyzeSourceTree(inputsOf(edited), { store });
    const sem3 = extractSourceEntities(third, { cache });
    expect(third.model.scannedPaths).toEqual(['firmware/hal/lcd.c']);
    expect(third.model.stats.reused).toBe(Object.keys(MINI_TREE).length - 1);
    expect(sem3.reextracted).toEqual(['firmware/hal/lcd.c']);
    expect(third.model.functions.some((f) => f.name === 'lcd_wait')).toBe(true);

    // change a header: it is the only file scanned, but every unit that includes it is re-extracted
    const hdr = { ...MINI_TREE, 'firmware/src/synth.h': MINI_TREE['firmware/src/synth.h']!.replace('#define NVOICE 6u', '#define NVOICE 8u') };
    const fourth = analyzeSourceTree(inputsOf(hdr), { store });
    const sem4 = extractSourceEntities(fourth, { cache });
    expect(fourth.model.scannedPaths).toEqual(['firmware/src/synth.h']);
    expect(sem4.reextracted.sort()).toEqual(['firmware/src/main.c', 'firmware/src/synth.c', 'firmware/src/synth.h']);
    expect(sem4.entities.find((e) => e.kind === 'voice' && e.extractor === 'generic.named-constants')!.summary).toContain('NVOICE = 8');
    expect(fourth.model.globals.find((g) => g.name === 'phase')!.sizeBytes).toBe(32);
  });
});

describe('real tree: Dinghy', () => {
  const root = vendorPath(DINGHY_SRC);
  it.skipIf(!root)(`scans the whole checkout quickly and resolves its unity-build includes${skipNote(DINGHY_SRC, root)}`, () => {
    const inputs: SourceFileInput[] = [];
    const walk = (rel: string): void => {
      for (const n of readdirSync(join(root!, rel))) {
        if (n === '.git') continue;
        const r = rel ? `${rel}/${n}` : n, full = join(root!, r);
        const st = statSync(full);
        if (st.isDirectory()) walk(r);
        else inputs.push({ path: r, bytes: st.size, hash: createHash('sha1').update(readFileSync(full)).digest('hex'), read: () => readFileSync(full, 'utf8') });
      }
    };
    walk('');
    const t0 = performance.now();
    const ctx = analyzeSourceTree(inputs);
    const ms = performance.now() - t0;
    const m = ctx.model;
    expect(existsSync(join(root!, 'firmware/src/dinghy.c'))).toBe(true);
    const dinghy = m.files.find((f) => f.path === 'firmware/src/dinghy.c')!;
    // dinghy.c includes platform.c and the kit headers (a unity build)
    expect(dinghy.includes.map((i) => m.files[i]!.path)).toEqual(expect.arrayContaining(['firmware/src/platform.c', 'firmware/src/kit_clock.h', 'firmware/src/kit_midi.h']));
    expect(m.functions.find((f) => f.name === 'app_audio')).toMatchObject({ line: 76, isStatic: true });
    const appMain = m.functions.find((f) => f.name === 'app_main' && m.files[f.file]!.path === 'firmware/src/dinghy.c')!;
    expect(appMain.callees.map((c) => m.functions[c]!.name)).toEqual(expect.arrayContaining(['set_load', 'draw_head', 'platform_poll', 'draw_global']));
    expect(m.stats.functions).toBeGreaterThan(300);
    expect(m.dominantLicence).toBe('GPL-3.0-only');
    expect(ms).toBeLessThan(20000);
  });
});

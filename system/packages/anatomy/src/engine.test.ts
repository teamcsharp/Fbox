import { afterAll, describe, expect, it } from 'vitest';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AnatomyEngine } from './engine.ts';
import { CARD_WORD_LIMIT, wordCount } from './cards.ts';
import { CAPABILITY_IDS } from './model.ts';
import type { Entity } from './model.ts';
import { parseProfileReport } from './semantic.ts';
import { DINGHY_PKG, DINGHY_SRC, MINI_TREE, OPEN_SRC, STOCK_V15, WASM_PATH, skipNote, vendorPath, writeTree } from './test-helpers.ts';

const cache = mkdtempSync(join(tmpdir(), 'fm1box-anatomy-engine-'));
const engine = new AnatomyEngine({ cacheDir: cache, wasmPath: existsSync(WASM_PATH) ? WASM_PATH : null });
afterAll(() => rmSync(cache, { recursive: true, force: true, maxRetries: 3 }));
const hasWasm = existsSync(WASM_PATH);

const all = (key: string): Entity[] => engine.allEntities(key);
const find = (key: string, pred: (e: Entity) => boolean): Entity => { const e = all(key).find(pred); if (!e) throw new Error('entity not found'); return e; };
const src = (e: Entity, i = 0) => e.evidence.filter((x) => x.type === 'source')[i] as { file: string; line: number; endLine: number };

describe('engine on a synthetic tree: cache key, incremental re-analysis, queries', () => {
  const root = writeTree(join(cache, 'mini-tree'), MINI_TREE);
  const target = { firmwareId: 'local:mini', name: 'Mini', version: '1.0', sourceDir: root, license: 'GPL-3.0-only' };
  let key = '';

  it('analyses, caches by content hash and re-analyses only what changed', () => {
    const first = engine.analyze(target);
    key = first.summary.key;
    expect(first.cached).toBe(false);
    expect(key).toMatch(/^local-mini@1-0-[0-9a-f]{12}$/);
    expect(first.incremental).toMatchObject({ scanned: Object.keys(MINI_TREE).length, reused: 0 });
    expect(engine.analyze(target).cached).toBe(true);

    writeTree(root, { 'firmware/hal/lcd.c': MINI_TREE['firmware/hal/lcd.c']! + 'void lcd_sleep(void) {}\n' });
    const second = engine.analyze(target);
    expect(second.cached).toBe(false);
    expect(second.summary.key).not.toBe(key);
    expect(second.incremental).toMatchObject({ scanned: 1, reused: Object.keys(MINI_TREE).length - 1, reextractedUnits: 1, scannedPaths: ['firmware/hal/lcd.c'] });
    expect(engine.list().map((e) => e.key).sort()).toEqual([key, second.summary.key].sort());
    expect(engine.resolveKey({ firmwareId: 'local:mini' })).toBe(second.summary.key);
    const cmp = engine.compare(key, second.summary.key);
    expect(cmp.source).toMatchObject({ added: ['lcd_sleep'], removedCount: 0, filesChanged: 1, filesAdded: 0 });
    expect(cmp.binary).toBeNull();
    expect(cmp.notes.join(' ')).toMatch(/Binary comparison needs a package on both sides/);
  });

  it('classifies the five capabilities separately, with evidence and what is missing', () => {
    const s = engine.summary(key);
    expect(s.capabilities.map((c) => c.id)).toEqual([...CAPABILITY_IDS]);
    const cap = (id: string) => s.capabilities.find((c) => c.id === id)!;
    expect(cap('full-source-import')).toMatchObject({ status: 'available', confidence: 'verified-source' });
    expect(cap('full-source-import').missing.join(' ')).toMatch(/not built by fBox/);
    expect(cap('partial-source-sdk').status).toBe('unavailable');
    expect(cap('binary-inspection')).toMatchObject({ status: 'unavailable' });
    expect(cap('binary-emulation').status).toBe('unavailable');
    expect(cap('behavioural-reimplementation').status).toBe('candidate');
    expect(s.capabilityClass).toBe('full-source');
    expect(s.world).toBe('felucca-platform');
    expect(s.license).toBe('GPL-3.0-only');
    for (const c of s.capabilities) expect(c.evidence.length).toBeGreaterThan(0);
    // no wording anywhere that claims lossless recovery or universal execution
    const text = JSON.stringify({ s, e: all(key) }).toLowerCase();
    for (const banned of ['lossless', 'universal', '100 % accurate', 'fully recovered', 'guaranteed']) expect(text).not.toContain(banned);
  });

  it('connects source functions and entities without hiding unresolved call boundaries', () => {
    const graph=engine.systemGraph(key);
    const ids=new Set(graph.nodes.map(n=>n.id));
    expect(ids.size).toBe(graph.nodes.length);
    expect(graph.nodes.filter(n=>n.kind==='function')).toHaveLength(graph.functions);
    expect(graph.entities).toBe(all(key).length);
    for(const edge of graph.edges){expect(ids.has(edge.from)).toBe(true);expect(ids.has(edge.to)).toBe(true);}
    const draw=graph.nodes.find(n=>n.kind==='function'&&n.name==='draw_home')!;
    const lcd=graph.nodes.find(n=>n.kind==='function'&&n.name==='lcd_fill')!;
    expect(graph.edges).toContainEqual({from:draw.id,to:lcd.id,kind:'calls',approximate:false});
    expect(graph.nodes.some(n=>n.kind==='external'&&n.name==='fm1_input_edges')).toBe(true);
    expect(graph.nodes.some(n=>n.kind==='unresolved')).toBe(true);
  });

  it('answers queries: entities, entity, source.read, callers / callees, search, chunks', () => {
    const page = engine.entities(key, { kind: 'input', limit: 2 });
    expect(page.total).toBeGreaterThan(2);
    expect(page.items.length).toBe(2);
    expect(engine.entities(key, { confidence: 'unknown' }).items.every((e) => e.confidence === 'unknown')).toBe(true);
    const e = engine.entity(key, page.items[0]!.id);
    expect(e.evidence.length).toBeGreaterThan(0);
    const read = engine.sourceRead(key, 'firmware/src/main.c', 10, 13);
    expect(read).toMatchObject({ line: 10, endLine: 13, truncated: false, spdx: 'GPL-3.0-only' });
    expect(read.text).toContain('static void app_audio');
    expect(() => engine.sourceRead(key, '../../etc/passwd')).toThrowError(/not a file of the analysed tree/);
    expect(engine.callGraph(key, 'lcd_fill', 'callers').items.map((i) => i.name).sort()).toEqual(['draw_edit', 'draw_home']);
    const callees = engine.callGraph(key, 'synth_render', 'callees');
    expect(callees.approximate).toBe(true);
    expect(callees.caveats.join(' ')).toMatch(/through pointers or struct members/);
    expect(() => engine.callGraph(key, 'nope', 'callees')).toThrowError(/No function named/);
    const hit = engine.search(key, 'audio callback');
    expect(hit.cards[0]!.title).toContain('app_audio');
    expect(engine.search(key, 'lcd_fill').symbols.some((s) => s.name === 'lcd_fill' && s.kind === 'function')).toBe(true);
    const chunks = engine.chunks(key, 0, 1000);
    expect(chunks.total).toBe(engine.summary(key).cards);
    for (const c of chunks.chunks) {
      expect(Object.keys(c).sort()).toEqual(['confidence', 'id', 'lineRange', 'source', 'text', 'title']);
      expect(wordCount(c.text)).toBeLessThanOrEqual(CARD_WORD_LIMIT);
      expect(c.text).toMatch(/Firmware: Mini 1\.0\./);
    }
    expect(() => engine.functions(key)).toThrowError(/without a firmware package/);
  });
});

describe('semantic extraction on Dinghy (full source)', () => {
  const root = vendorPath(DINGHY_SRC), pkg = vendorPath(DINGHY_PKG);
  let key = '';
  it.skipIf(!root)(`extracts specific entities with source lines${skipNote(DINGHY_SRC, root)}`, () => {
    const r = engine.analyze({ firmwareId: 'github:zvenson/dinghy', name: 'Dinghy', version: '0.6.1', sourceDir: root!, packagePath: hasWasm ? pkg : null, license: 'GPL-3.0-only' });
    key = r.summary.key;
    const s = r.summary;
    expect(s.world).toBe('felucca-platform');
    expect(s.worldEvidence.join(' ')).toMatch(/defines app_main at firmware\/src\/dinghy\.c:293/);

    const audio = find(key, (e) => e.kind === 'routing' && e.name === 'app_audio');
    expect(audio.confidence).toBe('verified-source');
    expect(src(audio)).toMatchObject({ file: 'firmware/src/dinghy.c', line: 76 });
    expect(src(audio).endLine).toBeGreaterThan(100);

    const init = find(key, (e) => e.kind === 'init' && e.name === 'Start-up sequence in app_main');
    expect(init.summary).toContain('set_load → clock_set_sync → link_set → draw_head');
    expect(init.summary).toContain('endless loop at line 313');
    expect(src(init)).toMatchObject({ file: 'firmware/src/dinghy.c', line: 293 });

    const voices = find(key, (e) => e.kind === 'voice' && e.extractor === 'generic.named-constants' && src(e).file === 'firmware/src/dinghy.c');
    expect(voices.summary).toContain('NV = 4');
    expect(src(voices).line).toBe(35);

    const play = find(key, (e) => e.kind === 'input' && e.attrs?.control === 'BTN_PLAY' && src(e).file === 'firmware/src/dinghy.c');
    expect(play.confidence).toBe('verified-source');
    expect(play.summary).toContain('`clock_toggle();`');
    expect(src(play).line).toBe(369);
    const knob3 = find(key, (e) => e.kind === 'input' && e.attrs?.control === 'ENC_KNOB3');
    expect(knob3.summary).toContain('set.tempo');

    const page = find(key, (e) => e.kind === 'transition' && e.name === 'page changes in app_main');
    expect(page.summary).toMatch(/page \^= 1u \(line 370, near a test of BTN_GLO\)/);

    const global = find(key, (e) => e.kind === 'screen' && e.name === 'draw_global');
    expect(global.confidence).toBe('inferred');
    expect(global.extractor).toBe('heuristic.draw-function');
    expect(global.summary).toContain('"GLOBAL"');
    expect(src(global)).toMatchObject({ file: 'firmware/src/dinghy.c', line: 265 });

    expect(find(key, (e) => e.kind === 'storage' && e.name === 'settings_load').confidence).toBe('verified-source');
    expect(find(key, (e) => e.kind === 'timing' && e.extractor === 'generic.named-constants' && /FS = 44100/.test(e.summary)).evidence.length).toBeGreaterThan(0);
    expect(s.capabilities.find((c) => c.id === 'full-source-import')!.status).toBe('available');
    expect(s.source!.spdx['GPL-3.0-only']).toBeGreaterThan(40);
  });

  it.skipIf(!root || !pkg || !hasWasm)(`joins the package of the same version: binary inspection is a separate capability${skipNote(DINGHY_PKG, pkg)}`, () => {
    const s = engine.summary(key);
    expect(s.hasBinary).toBe(true);
    expect(s.binary).toMatchObject({ identity: 'FM-1_996', crcOk: true, entry: 0x02000120, disassembler: 'wasm' });
    expect(s.capabilities.find((c) => c.id === 'binary-inspection')!.status).toBe('available');
    expect(s.capabilities.find((c) => c.id === 'binary-emulation')).toMatchObject({ status: 'not-probed', confidence: 'unknown' });
    expect(find(key, (e) => e.extractor === 'binary.entry').evidence[0]).toMatchObject({ type: 'binary', address: 0x02000120 });
    const dis = engine.disassemble(key, { count: 8 });
    expect(dis.address).toBe(0x02000120);
    expect(dis.lines.length).toBe(8);
    expect(dis.lines[0]).toMatch(/^entry:\n02000120 /);
    expect(dis.notes.join(' ')).toMatch(/Disassembly only/);
    expect(engine.regions(key).regions.some((r) => r.name === 'app.bin')).toBe(true);
    expect(engine.functions(key, { sort: 'size', limit: 5 }).items.length).toBe(5);
    expect(engine.strings(key, { query: 'FM-1' }).total).toBeGreaterThan(0);
    const assets = engine.assets(key);
    expect(assets.note).toMatch(/heuristic/);
    for (const a of assets.items) { expect(a.confidence).toBe('inferred'); if (a.previewPath) expect(existsSync(a.previewPath)).toBe(true); }
  });

  it.skipIf(!root || !pkg || !hasWasm)('marks entities observed from runtime input and adds observed entities', () => {
    const fn = engine.functions(key, { sort: 'size', limit: 1 }).items[0]!;
    const before = engine.summary(key).entities.byConfidence.observed ?? 0;
    const s = engine.observe(key, [{ traceId: 'trace-1', emulator: 'fm1-emu (test input)', hot: [{ addr: fn.address + 2, count: 90 }, { addr: 0x02000120, count: 10 }], profile: parseProfileReport('[{"entries":3,"instructions":1200,"insns":4000,"helpers":{"Ld":7,"Call":2},"mem":{"ld_ram":9}},null]'), events: [{ event: 'button.PLAY press', lcdChangedPixels: 512, audioRmsBefore: 0, audioRmsAfter: 0.021 }] }]);
    expect((s.entities.byConfidence.observed ?? 0) - before).toBe(3);
    const hot = find(key, (e) => e.extractor === 'runtime.pc-samples');
    expect(hot.evidence[0]).toEqual({ type: 'trace', traceId: 'trace-1' });
    expect(hot.summary).toContain('90 %');
    expect(find(key, (e) => e.extractor === 'runtime.input-event').summary).toMatch(/LCD changed in 512 pixel\(s\) and the audio level went from 0\.0000 to 0\.0210/);
    expect(find(key, (e) => e.extractor === 'binary.entry').observed).toMatchObject({ traceId: 'trace-1' });
    expect(engine.search(key, 'hot functions trace').cards.some((c) => c.confidence === 'observed')).toBe(true);
  });
});

describe('semantic extraction on the official app (partial source)', () => {
  const root = vendorPath(OPEN_SRC);
  it.skipIf(!root)(`instruments from the source enum, parameter tables and sdk/synth.json, with citations${skipNote(OPEN_SRC, root)}`, () => {
    const r = engine.analyze({ firmwareId: 'github:m-vave/fm1_open', name: 'FM1 Open', version: 'V14', sourceDir: root! });
    const key = r.summary.key;
    expect(r.summary.world).toBe('official-sdk');
    const instruments = all(key).filter((e) => e.extractor === 'official.sources');
    expect(instruments.map((e) => e.name)).toEqual(['DX7 FM', 'BASS 303', 'DRUM 808', 'PSG', 'PLUCK', 'SAMPLER']);
    const bass = instruments[1]!;
    expect(bass.confidence).toBe('verified-source');
    expect(bass.params!.map((p) => [p.name, p.max, p.default])).toEqual([['Cutoff', 127, 64], ['Reso', 127, 64], ['EnvMod', 127, 64], ['Decay', 127, 64], ['Accent', 127, 64], ['Wave', 1, 0], ['Tune', 127, 64], ['Volume', 127, 96], ['Drive', 127, 0], ['DrvTyp', 2, 1], ['Slide', 127, 21], ['AccDec', 127, 7]]);
    const ev = bass.evidence.filter((x) => x.type === 'source') as Array<{ file: string; line: number; endLine: number; note?: string }>;
    expect(ev.find((x) => x.file === 'app/instrument.h')).toMatchObject({ line: 21 });
    expect(ev.find((x) => x.file === 'app/screen.c')!.note).toBe('source_names[1]');
    expect(ev.find((x) => x.file === 'third_party/synth/bass303.c')).toMatchObject({ line: 15, endLine: 18 });
    const synth = ev.filter((x) => x.file === 'sdk/synth.json');
    expect(synth.length).toBeGreaterThan(0);
    expect(synth[0]!.note).toBe('sdk/synth.json lists bass303_render');
    expect(synth[0]!.line).toBe(9);
    expect(bass.summary).toMatch(/closed library libfm1_engine\.a/);
    // parameter rows written through the P() / DR / SEND macros are expanded
    const bd = find(key, (e) => e.name === 'drum808.bd_params');
    expect(bd.params!.map((p) => p.name)).toEqual(['Level', 'Tone', 'Decay', 'Tune', 'Attack', 'Drive', 'Dist', 'Pan']);
    expect(bd.summary).toMatch(/macros were expanded/);
    // the page ids of app/screen.c
    const pages = all(key).filter((e) => e.extractor === 'official.page-enum').map((e) => e.name);
    expect(pages.slice(0, 4)).toEqual(['OVERVIEW', 'STEPS', 'FM_EDIT', 'FM_ENV']);
    expect(pages.length).toBe(19);
    // the closed engine: declared, not defined on the device side
    const render = find(key, (e) => e.name === 'fm1_engine_render');
    expect(render.attrs?.deviceImplementationInTree).toBe(false);
    expect(render.summary).toMatch(/host \/ web implementation exists at web\/engine\/sound\.c/);
    expect(find(key, (e) => e.name === 'Audio block format (sdk/synth.json)').attrs).toMatchObject({ blockFrames: 128, sampleRate: 44100 });
    expect(find(key, (e) => e.name === 'Sealed audio API (sdk/synth.json)').summary).toContain('"sealed_audio_api": true');
    // capabilities: SDK integration yes, full-source import no
    const cap = (id: string) => r.summary.capabilities.find((c) => c.id === id)!;
    expect(cap('partial-source-sdk').status).toBe('available');
    expect(cap('full-source-import').status).toBe('unavailable');
    expect(cap('full-source-import').evidence.join(' ')).toMatch(/libfm1_engine\.a/);
    expect(r.summary.capabilityClass).toBe('partial-source');
    // open questions are entities, not omissions
    const unknown = all(key).filter((e) => e.confidence === 'unknown');
    expect(unknown.some((e) => /Encoder index to knob mapping/.test(e.name) && e.nextStep)).toBe(true);
  });
});

describe('retrieval latency on a large firmware', () => {
  const pkg = vendorPath(STOCK_V15), fel = vendorPath('upstream/hugelton__Felucca');
  it.skipIf(!fel)(`search stays under 100 ms on Felucca (159 C files)${skipNote('upstream/hugelton__Felucca', fel)}`, () => {
    const r = engine.analyze({ firmwareId: 'github:hugelton/Felucca', name: 'Felucca', version: '1.8.4', sourceDir: fel!, packagePath: hasWasm ? pkg : null });
    const key = r.summary.key;
    expect(r.summary.cards).toBeGreaterThan(500);
    engine.search(key, 'warm up'); // builds the in-memory index once
    const times: number[] = [];
    for (const q of ['reverb', 'engine FM6 parameters', 'midi clock', 'page transitions', 'storage project slot', 'voice allocation', 'ENG_ANALOG', 'audio callback', 'lcd driver', 'sequencer step']) {
      const t0 = performance.now();
      const res = engine.search(key, q, { limit: 8 });
      times.push(performance.now() - t0);
      expect(res.cards.length).toBeGreaterThan(0);
    }
    const worst = Math.max(...times);
    console.log(`[anatomy] search over ${r.summary.cards} cards: worst ${worst.toFixed(1)} ms, median ${times.sort((a, b) => a - b)[5]!.toFixed(1)} ms`);
    expect(worst).toBeLessThan(100);
    const fm6 = engine.search(key, 'FM6 engine', { kind: 'instrument' });
    expect(fm6.cards.every((c) => c.kind === 'instrument')).toBe(true);
  });
});

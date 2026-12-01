import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { ToolRegistry } from '@fm1box/tools';
import { Project } from '@fm1box/project-model';
import { GHIDRA_EXPORT_SCRIPT_SOURCE, GHIDRA_LANGUAGE, GhidraOutputError, parseGhidraExport, planGhidraRun } from './ghidra.ts';
import { AnatomyService, createAnatomyService, discoverLocalCorpus, registerAnatomyTools } from './node.ts';
import { renderMatrixMarkdown } from './matrix.ts';
import type { FirmwareMatrix } from './matrix.ts';
import { mapControlConstant } from './reconstruct.ts';
import { DISCOVERY_DIR, MINI_TREE, STOCK_V15, STOCK_V16, SYSTEM_ROOT, UI_TREE, WASM_PATH, createFakeHost, skipNote, vendorPath, vendorRoot, writeTree } from './test-helpers.ts';
import type { FakeHost } from './test-helpers.ts';

const hasWasm = existsSync(WASM_PATH);
let host: FakeHost;
let service: AnatomyService;
let registry: ToolRegistry;
let treeRoot = '';
const run = <T = any>(name: string, input: unknown, source: 'user' | 'agent' = 'user') => registry.invoke<T>(name, input, { source });
const ok = async <T = any>(name: string, input: unknown, source: 'user' | 'agent' = 'user'): Promise<T> => { const r = await run<T>(name, input, source); if (!r.ok) throw new Error(`${name}: ${r.error.code} ${r.error.message}`); return r.data; };

beforeAll(() => {
  host = createFakeHost();
  service = createAnatomyService(host);
  registry = new ToolRegistry();
  registerAnatomyTools(registry, service);
  treeRoot = writeTree(join(host.root, 'trees', 'mini'), MINI_TREE);
});
afterAll(async () => { await service.dispose(); host.cleanup(); });

describe('anatomy tools through a real ToolRegistry and the worker thread', () => {
  it('registers the tool family with schemas and permissions', () => {
    const names = registry.list({ family: 'anatomy' }).map((t) => t.name);
    expect(names).toEqual(expect.arrayContaining(['anatomy.analyze', 'anatomy.status', 'anatomy.summary', 'anatomy.entities', 'anatomy.entity', 'anatomy.search', 'anatomy.source.read', 'anatomy.callers', 'anatomy.callees', 'anatomy.disassemble', 'anatomy.functions', 'anatomy.strings', 'anatomy.assets', 'anatomy.compare', 'anatomy.matrix', 'anatomy.importToProject', 'anatomy.ghidra.status', 'anatomy.ghidra.run', 'anatomy.chunks', 'anatomy.widgets', 'anatomy.widgetToComponent']));
    const perms = (n: string) => registry.get(n)!.permissions;
    expect(perms('anatomy.widgetToComponent')).toEqual(['project.write']);
    for (const t of registry.list({ family: 'anatomy' })) expect(t.description.length, t.name).toBeGreaterThan(40);
    expect(perms('anatomy.analyze')).toContain('exec');
    expect(perms('anatomy.importToProject')).toEqual(['project.write']);
    expect(perms('anatomy.ghidra.run')).toContain('exec');
    expect(registry.get('anatomy.search')!.readOnly).toBe(true);
  });

  it('analyses in the worker with progress, then answers compact queries', async () => {
    const progress: number[] = [];
    const r = await registry.invoke<any>('anatomy.analyze', { firmwareId: 'local:mini', name: 'Mini', version: '1.0', sourceDir: treeRoot, license: 'GPL-3.0-only' }, { source: 'user', onProgress: (f) => progress.push(f) });
    expect(r.ok, r.ok ? '' : r.error.message).toBe(true);
    if (!r.ok) return;
    expect(r.data.cached).toBe(false);
    expect(r.data.incremental).toMatchObject({ filesScanned: Object.keys(MINI_TREE).length, filesReused: 0 });
    expect(r.data.summary.capabilities.map((c: any) => c.id)).toEqual(['full-source-import', 'partial-source-sdk', 'binary-inspection', 'binary-emulation', 'behavioural-reimplementation']);
    expect(progress.length).toBeGreaterThan(0);
    expect(progress[progress.length - 1]).toBe(1);

    const st = await ok('anatomy.status', {});
    expect(st.analyses).toHaveLength(1);
    expect(st.analyses[0]).toMatchObject({ firmwareId: 'local:mini', hasSource: true, hasBinary: false, capabilityClass: 'full-source' });
    expect(st.disassembler.available).toBe(hasWasm);

    const sum = await ok('anatomy.summary', { firmwareId: 'local:mini' });
    expect(sum.world).toBe('felucca-platform');
    expect(JSON.stringify(sum).length).toBeLessThan(6000);

    const ents = await ok('anatomy.entities', { firmwareId: 'local:mini', kind: 'instrument' });
    expect(ents.items.some((e: any) => e.name === 'ANALOG' && e.confidence === 'verified-source')).toBe(true);
    const ent = await ok('anatomy.entity', { firmwareId: 'local:mini', id: ents.items.find((e: any) => e.name === 'ANALOG').id });
    expect(ent.params.map((p: any) => p.name)).toEqual(['WAVE', 'CUT', 'RES']);
    expect(ent.evidence[0]).toMatchObject({ type: 'source', file: 'firmware/src/synth.c' });

    expect((await ok('anatomy.search', { firmwareId: 'local:mini', query: 'audio callback' })).cards[0].title).toContain('app_audio');
    expect((await ok('anatomy.source.read', { firmwareId: 'local:mini', file: 'firmware/src/synth.h', line: 5, endLine: 6 })).text).toBe('#define NVOICE 6u\n#define FS 44100u');
    expect((await ok('anatomy.callers', { firmwareId: 'local:mini', function: 'lcd_fill' })).items.map((i: any) => i.name).sort()).toEqual(['draw_edit', 'draw_home']);
    expect((await ok('anatomy.callees', { firmwareId: 'local:mini', function: 'app_main' })).items.map((i: any) => i.name)).toEqual(['settings_load', 'draw_home', 'clock_toggle', 'draw_edit']);
    expect((await ok('anatomy.files', { firmwareId: 'local:mini', role: 'driver' })).items.map((f: any) => f.path).sort()).toEqual(['firmware/hal/fm1_hw.h', 'firmware/hal/lcd.c']);
    const chunks = await ok('anatomy.chunks', { firmwareId: 'local:mini', limit: 5 });
    expect(chunks.chunks).toHaveLength(5);
    expect(chunks.total).toBeGreaterThan(20);
  });

  it('returns actionable errors', async () => {
    const missing = await run('anatomy.summary', { firmwareId: 'hub:not-there' });
    expect(missing).toMatchObject({ ok: false, error: { code: 'not_analysed' } });
    expect((missing as any).error.hint).toMatch(/anatomy\.analyze/);
    expect(await run('anatomy.entity', { firmwareId: 'local:mini', id: 'nope' })).toMatchObject({ ok: false, error: { code: 'not_found' } });
    expect(await run('anatomy.summary', {})).toMatchObject({ ok: false, error: { code: 'invalid_input' } });
    // source views do not apply to nothing-analysed binaries, and the reverse
    const noBin = await run('anatomy.functions', { firmwareId: 'local:mini' });
    expect(noBin).toMatchObject({ ok: false, error: { code: 'no_binary' } });
    expect(await run('anatomy.analyze', { firmwareId: 'hub:unknown-thing' })).toMatchObject({ ok: false, error: { code: 'nothing_to_analyse' } });
    // the agent may not point the analysis at arbitrary paths
    const outside = await run('anatomy.analyze', { firmwareId: 'local:x', sourceDir: resolve(SYSTEM_ROOT, 'packages') }, 'agent');
    expect(outside).toMatchObject({ ok: false, error: { code: 'path_not_allowed' } });
    // …but paths inside the app data directory are fine
    expect((await run('anatomy.analyze', { firmwareId: 'local:mini', name: 'Mini', version: '1.0', sourceDir: treeRoot, license: 'GPL-3.0-only' }, 'agent')).ok).toBe(true);
  });

  it('cancels a running analysis', async () => {
    const ctl = new AbortController();
    const p = registry.invoke('anatomy.analyze', { firmwareId: 'local:mini-cancel', version: '2', sourceDir: treeRoot, force: true }, { source: 'user', signal: ctl.signal });
    ctl.abort();
    const r = await p;
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('cancelled');
    // the service still works afterwards
    expect((await ok('anatomy.status', {})).analyses.length).toBeGreaterThan(0);
  });

  it('imports recognised entities into the project with provenance and licence', async () => {
    const dry = await ok('anatomy.importToProject', { firmwareId: 'local:mini', dryRun: true });
    expect(dry.applied).toBe(false);
    expect(host.store!.project.instruments).toEqual({});
    const r = await ok('anatomy.importToProject', { firmwareId: 'local:mini' });
    expect(r).toMatchObject({ allowed: true, applied: true, firmwareRefAdded: true, licence: 'GPL-3.0-only' });
    expect(r.licenceNote).toMatch(/GPL-3\.0-only/);
    const p = host.store!.project;
    expect(() => Project.parse(p)).not.toThrow();
    const ins = Object.values(p.instruments);
    expect(ins).toHaveLength(1);
    expect(ins[0]).toMatchObject({ name: 'ANALOG', kind: 'source', category: 'imported', sourceRef: { firmwareId: 'local:mini', symbol: 'ENG_ANALOG', files: ['firmware/src/synth.c'] } });
    expect(ins[0]!.presets[0]).toMatchObject({ name: 'Source defaults', values: { wave: 0, cut: 90, res: 30 } });
    expect(ins[0]!.provenance).toMatchObject({ origin: 'anatomy:local:mini', license: 'GPL-3.0-only', confidence: 'verified-source' });
    expect((p.settings['anatomy.params.local-mini'] as any)[ins[0]!.id].map((x: any) => [x.name, x.min, x.max, x.default])).toEqual([['WAVE', 0, 4, 0], ['CUT', 0, 127, 90], ['RES', 0, 127, 30]]);
    const screens = Object.values(p.screens);
    expect(screens.map((s) => s.name)).toEqual(expect.arrayContaining(['PG_HOME', 'PG_EDIT', 'PG_GLOBAL', 'draw_home', 'draw_edit']));
    expect(screens[0]!.notes).toMatch(/Stub imported from Mini 1\.0 .*Evidence: firmware\/src\/main\.c:\d+.*Licence of the original: GPL-3\.0-only.*No layout was recovered/s);
    expect(p.screenOrder).toHaveLength(screens.length);
    expect(p.controlMap.map((m) => [m.controlId, m.action.type, m.event])).toEqual(expect.arrayContaining([['button.PLAY', 'transport', 'press'], ['button.HOME', 'navigate', 'press'], ['encoder.2', 'navigate', 'turn']]));
    expect(p.controlMap.find((m) => m.controlId === 'button.HOME')!.action.ref).toBe('PG_HOME');
    expect(p.firmware[0]).toMatchObject({ id: 'local:mini', version: '1.0', role: 'donor', capability: 'full-source' });
    expect(p.licenses).toEqual([{ spdx: 'GPL-3.0-only', scope: 'components imported from local:mini 1.0' }]);
    expect(p.provenance[0]!.note).toMatch(/1 instruments, 5 screen stubs, 3 control mappings/);
    expect(r.unmappedTotal).toBe(r.unmapped.length);
    // undo restores the project
    host.store!.undo();
    expect(host.store!.project.instruments).toEqual({});
    expect(mapControlConstant('B_OCTDN', [{ id: 'button.OCT_DOWN', type: 'button', label: 'OCT-' }])).toEqual({ id: 'button.OCT_DOWN', via: 'alias OCTDN = OCT_DOWN' });
    expect(mapControlConstant('EN_K4', [{ id: 'encoder.5', type: 'encoder', label: 'KNOB4' }])?.id).toBe('encoder.5');
    expect(mapControlConstant('SOMETHING', [])).toBeNull();
  });
});

describe('binary-only firmware through the tools', () => {
  const v15 = vendorPath(STOCK_V15), v16 = vendorPath(STOCK_V16);
  const skip = !hasWasm || !v15;
  it.skipIf(skip)(`stock V15: inspection tools work, source tools say why they do not${skipNote(STOCK_V15, v15)}`, async () => {
    const a = await ok('anatomy.analyze', { firmwareId: 'mvave:fm-1-stock-firmware', name: 'FM-1 stock firmware', version: 'V15', packagePath: v15, sourceAvailability: 'closed' });
    expect(a.summary).toMatchObject({ world: 'stock-binary', capabilityClass: 'binary-only', licence: null });
    expect(a.summary.binary).toMatchObject({ identity: 'FM-1_015', crcOk: true, entry: 0x02000120, disassembler: 'wasm' });
    const cap = (id: string) => a.summary.capabilities.find((c: any) => c.id === id);
    expect(cap('full-source-import').status).toBe('unavailable');
    expect(cap('full-source-import').missing[0]).toMatch(/closed/);
    expect(cap('binary-inspection').status).toBe('available');
    expect(cap('binary-emulation').status).toBe('not-probed');
    expect(a.summary.findings.some((f: any) => f.id === 'no-decompiler' && f.severity === 'blocker')).toBe(true);
    expect(a.summary.findings.some((f: any) => f.id === 'no-licence')).toBe(true);
    const ref = { firmwareId: 'mvave:fm-1-stock-firmware', version: 'V15' };

    const dis = await ok('anatomy.disassemble', { ...ref, address: '0x02000120', count: 6 });
    expect(dis.function).toBe('entry');
    expect(dis.lines[0]).toContain('goto 0x02000124');
    expect(dis.next).toBeGreaterThan(0x02000120);
    const fns = await ok('anatomy.functions', { ...ref, sort: 'callers', limit: 3 });
    expect(fns.total).toBeGreaterThan(2000);
    const callee = await ok('anatomy.disassemble', { ...ref, function: fns.items[0].label, count: 4 });
    expect(callee.xrefs.callers.length).toBeGreaterThan(5);
    expect((await ok('anatomy.strings', { ...ref, query: 'Reverb' })).total).toBeGreaterThan(0);
    expect((await ok('anatomy.regions', ref)).regions.find((r: any) => r.name === 'app.bin').cpuStart).toBe(0x02000120);
    const assets = await ok('anatomy.assets', ref);
    expect(assets.items.every((x: any) => x.confidence === 'inferred' && x.heuristic)).toBe(true);
    expect(assets.items.some((x: any) => x.previewPath && existsSync(x.previewPath))).toBe(true);
    // every category is present: as a hint, a measurement, or an explicit unknown with a next step
    const unknown = await ok('anatomy.entities', { ...ref, confidence: 'unknown', limit: 100 });
    expect(unknown.total).toBeGreaterThan(5);
    const one = await ok('anatomy.entity', { ...ref, id: unknown.items[0].id });
    expect(one.question && one.nextStep).toBeTruthy();
    const names = await ok('anatomy.entities', { ...ref, extractor: 'binary.string-pointer-table', limit: 100 });
    expect(names.items.some((e: any) => /Reverb/.test(e.name) && e.confidence === 'inferred')).toBe(true);

    // widget study of a binary: name tables as labels, no geometry
    const wl = await ok('anatomy.widgets', ref);
    expect(wl.totals.elements).toBeGreaterThan(10);
    expect(wl.notes.join(' ')).toMatch(/Binary only/);
    // source views and editable import do not apply — and say why
    expect(await run('anatomy.source.read', { ...ref, file: 'x.c' })).toMatchObject({ ok: false, error: { code: 'no_source' } });
    const imp = await ok('anatomy.importToProject', ref);
    expect(imp).toMatchObject({ allowed: false, applied: false });
    expect(imp.refusal).toMatch(/analysed as a binary only.*inspection.*emulation/s);
    // an emulator probe supplied later changes only the emulation capability
    const probed = await ok('anatomy.analyze', { firmwareId: 'mvave:fm-1-stock-firmware', name: 'FM-1 stock firmware', version: 'V15', packagePath: v15, sourceAvailability: 'closed', emuProbe: { probeId: 'twin.compat#1', booted: true, halted: false, audioFrames: 132300, litPixels: 9000, emulator: 'fm1-emu 0.5.1 (WASM)', unsupported: [{ what: 'Bluetooth controller', count: 3 }] } });
    const emu = probed.summary.capabilities.find((c: any) => c.id === 'binary-emulation');
    expect(emu).toMatchObject({ status: 'partial', confidence: 'observed' });
    expect(emu.missing.join(' ')).toMatch(/Bluetooth controller.*not a statement of fidelity/s);
    expect(probed.summary.capabilities.find((c: any) => c.id === 'binary-inspection').status).toBe('available');
  }, 120_000);

  it.skipIf(skip || !v16)(`anatomy.compare: stock V15 vs V16 at function level${skipNote(STOCK_V16, v16)}`, async () => {
    await ok('anatomy.analyze', { firmwareId: 'mvave:fm-1-stock-firmware', name: 'FM-1 stock firmware', version: 'V16', packagePath: v16, sourceAvailability: 'closed' });
    const c = await ok('anatomy.compare', { a: { firmwareId: 'mvave:fm-1-stock-firmware', version: 'V15' }, b: { firmwareId: 'mvave:fm-1-stock-firmware', version: 'V16' } });
    expect(c.binary.functions.identical).toBeGreaterThan(500);
    expect(c.binary.functions.added).toBeGreaterThan(c.binary.functions.removed);
    expect(c.binary.strings.added.length).toBeGreaterThan(0);
    expect(c.source).toBeNull();
    expect(c.entities.byKind.asset.b).toBeGreaterThanOrEqual(c.entities.byKind.asset.a);
    expect(c.notes.join(' ')).toMatch(/Source-level comparison needs a source tree on both sides/);
  }, 120_000);
});

describe('Ghidra integration (optional; real runs are BLOCKED: B-3)', () => {
  it('reports unavailable with remediation when nothing is installed', async () => {
    const st = await ok('anatomy.ghidra.status', {});
    if (!process.env.GHIDRA_INSTALL_DIR && !process.env.GHIDRA_HOME) {
      expect(st.available).toBe(false);
      expect(st.problems.join(' ')).toMatch(/No Ghidra installation is configured/);
      expect(st.remediation).toMatch(/kagaimiq\/ghidra-jieli/);
      expect(st.blocker).toMatch(/^B-3/);
      const r = await run('anatomy.ghidra.run', { firmwareId: 'local:mini' });
      expect(r).toMatchObject({ ok: false, error: { code: 'unavailable', retryable: false } });
      expect((r as any).error.hint).toMatch(/Install Ghidra/);
    }
  });

  it('builds the analyzeHeadless command line', () => {
    const plan = planGhidraRun({ home: '/opt/ghidra', analyzeHeadless: '/opt/ghidra/support/analyzeHeadless', javaHome: '/opt/jdk', version: '11.3', hasPi32v2: true }, { imagePath: '/cache/image.bin', baseAddress: 0x02000120, workDir: '/cache/ghidra/key', scriptDir: '/cache/ghidra/key/scripts', maxFunctions: 100 });
    expect(plan.command).toBe('/opt/ghidra/support/analyzeHeadless');
    expect(plan.args).toEqual(['/cache/ghidra/key', 'fm1box_anatomy', '-import', '/cache/image.bin', '-loader', 'BinaryLoader', '-loader-baseAddr', '0x2000120', '-processor', GHIDRA_LANGUAGE, '-scriptPath', '/cache/ghidra/key/scripts', '-postScript', 'Fm1boxExport.java', '/cache/ghidra/key/ghidra-export.json', '100', '-analysisTimeoutPerFile', '900', '-deleteProject', '-overwrite']);
    expect(plan.env).toEqual({ JAVA_HOME: '/opt/jdk' });
    expect(GHIDRA_EXPORT_SCRIPT_SOURCE).toContain('public class Fm1boxExport extends GhidraScript');
    expect(GHIDRA_EXPORT_SCRIPT_SOURCE).toContain('"schema\\":1');
  });

  const fixture = JSON.stringify({ schema: 1, program: 'image.bin', language: 'pi32v2:LE:32:default', imageBase: '02000120', warnings: [], functions: [
    { address: '02000130', name: 'FUN_02000130', size: 40, callers: ['02000120'], callees: [], c: 'void FUN_02000130(void)\n{\n  return;\n}\n' },
    { address: '02000120', name: 'entry', size: 16, callers: [], callees: ['02000130'], error: 'Decompiler timed out' },
    { address: 'zz', name: 'bad', size: 1 },
  ] });

  it('parses the exporter output and rejects malformed files', () => {
    const exp = parseGhidraExport(fixture);
    expect(exp.functions.map((f) => [f.address, f.name, !!f.decompiled, f.decompileError])).toEqual([[0x02000120, 'entry', false, 'Decompiler timed out'], [0x02000130, 'FUN_02000130', true, null]]);
    expect(exp.functions[0]!.callees).toEqual([0x02000130]);
    expect(exp.imageBase).toBe(0x02000120);
    expect(exp.warnings[0]).toMatch(/bad address/);
    expect(() => parseGhidraExport('{')).toThrow(GhidraOutputError);
    expect(() => parseGhidraExport('{"schema":2,"functions":[]}')).toThrow(/schema 2/);
    expect(() => parseGhidraExport('{"schema":1}')).toThrow(/no "functions" array/);
  });

  it.skipIf(!hasWasm || !vendorPath(STOCK_V15))('runs the headless pipeline end to end against a stand-in process (command line + parser only)', async () => {
    // a fake Ghidra home with the files the detector looks for, and a launcher that writes the fixture instead of running Ghidra
    const home = join(host.root, 'ghidra'), jdk = join(host.root, 'jdk');
    mkdirSync(join(home, 'support'), { recursive: true });
    mkdirSync(join(home, 'Ghidra', 'Processors', 'JieLi', 'data', 'languages'), { recursive: true });
    mkdirSync(join(jdk, 'bin'), { recursive: true });
    writeFileSync(join(home, 'support', process.platform === 'win32' ? 'analyzeHeadless.bat' : 'analyzeHeadless'), '');
    writeFileSync(join(home, 'Ghidra', 'application.properties'), 'application.version=11.3\n');
    writeFileSync(join(home, 'Ghidra', 'Processors', 'JieLi', 'data', 'languages', 'pi32v2.ldefs'), '<language id="pi32v2:LE:32:default"/>');
    writeFileSync(join(jdk, 'bin', process.platform === 'win32' ? 'java.exe' : 'java'), '');
    const calls: Array<{ command: string; args: string[]; env: Record<string, string | undefined> }> = [];
    const fakeSpawn = ((command: string, args: string[], options: { env: Record<string, string | undefined> }) => {
      calls.push({ command, args, env: options.env });
      const child = new EventEmitter() as any;
      child.stdout = new EventEmitter(); child.stderr = new EventEmitter(); child.kill = () => true;
      setTimeout(() => { writeFileSync(args[args.indexOf('-postScript') + 2]!, fixture); child.emit('exit', 0); }, 5);
      return child;
    }) as any;
    const svc = new AnatomyService(host, { ghidraHome: home, javaHome: jdk, spawnProcess: fakeSpawn });
    try {
      expect(svc.ghidraStatus()).toMatchObject({ available: true, install: { version: '11.3', hasPi32v2: true } });
      const key = await svc.resolveKey({ firmwareId: 'mvave:fm-1-stock-firmware', version: 'V15' });
      const r = await svc.ghidraRun({ key }, { maxFunctions: 10 });
      expect(r).toMatchObject({ functions: 2, decompiled: 1, failed: 1, language: 'pi32v2:LE:32:default' });
      expect(r.note).toMatch(/approximation/);
      expect(calls).toHaveLength(1);
      expect(calls[0]!.args).toEqual(expect.arrayContaining(['-loader-baseAddr', '0x2000120', '-processor', 'pi32v2:LE:32:default', '-postScript', 'Fm1boxExport.java']));
      expect(calls[0]!.args[calls[0]!.args.indexOf('-import') + 1]).toMatch(/image\.bin$/);
      expect(calls[0]!.env.JAVA_HOME).toBe(jdk);
      expect(readFileSync(join(calls[0]!.args[calls[0]!.args.indexOf('-scriptPath') + 1]!, 'Fm1boxExport.java'), 'utf8')).toBe(GHIDRA_EXPORT_SCRIPT_SOURCE);
    } finally { await svc.dispose(); }
  });
});

describe('capability matrix', () => {
  it('runs over a small corpus and never counts a catalogue entry that is not downloaded as covered', async () => {
    const jsonPath = join(host.root, 'matrix', 'm.json'), markdownPath = join(host.root, 'matrix', 'm.md');
    const m = await service.runMatrix({
      targets: [{ target: { firmwareId: 'local:mini', name: 'Mini', version: '1.0', sourceDir: treeRoot, license: 'GPL-3.0-only' }, family: 'Mini', author: 'tester', listedBy: [] }, { target: { firmwareId: 'local:broken', name: 'Broken', version: '0', packagePath: join(host.root, 'missing.fwsc') }, family: 'Broken' }],
      catalogRows: [
        { firmwareId: 'hub:mini', name: 'Mini', version: 'v1.0', listedBy: 'The Firmware Hub', sourceAvailability: 'open', licence: 'GPL-3.0-only' },
        { firmwareId: 'hub:mini', name: 'Mini', version: '0.9', listedBy: 'The Firmware Hub', sourceAvailability: 'open', licence: 'GPL-3.0-only' },
        { firmwareId: 'hub:other', name: 'Other Synth', version: '2.0', listedBy: 'The Firmware Hub', sourceAvailability: 'open', licence: null },
        { firmwareId: 'editor:other', name: 'Other  Synth', version: 'v2.0', listedBy: 'fm1-editor.com', sourceAvailability: 'open', licence: 'MIT' },
        { firmwareId: 'editor:closed', name: 'Groove Thing', version: '3', listedBy: 'fm1-editor.com', sourceAvailability: 'closed', licence: null, linkOnly: true },
      ],
      corpus: { sourceTrees: 1, packages: 1, catalogEntries: 4, catalogs: [{ id: 'test', entries: 4, fetchedAt: null }] }, gaps: [], notes: [],
    }, { jsonPath, markdownPath });
    expect(m.totals).toMatchObject({ rows: 5, analysed: 1, failed: 1, notDownloaded: 2, linkOnly: 1, withSource: 1, withBinary: 0 });
    const row = (id: string) => m.rows.find((r) => r.id === id)!;
    expect(row('local:mini@1.0')).toMatchObject({ status: 'analysed', sourceAnalysed: true, world: 'felucca-platform', listedBy: ['The Firmware Hub'] });
    expect(row('local:mini@1.0').capabilities).toMatchObject({ 'full-source-import': 'available', 'binary-inspection': 'unavailable', 'binary-emulation': 'unavailable' });
    expect(row('local:broken@0')).toMatchObject({ status: 'analysis-failed' });
    expect(row('hub:mini@0.9')).toMatchObject({ status: 'not-analysed-not-downloaded', entities: null, capabilities: null });
    expect(row('hub:mini@0.9').statusNote).toMatch(/another version is analysed/);
    expect(row('hub:other@2.0')).toMatchObject({ status: 'not-analysed-not-downloaded', listedBy: ['The Firmware Hub', 'fm1-editor.com'], licence: 'MIT' });
    expect(row('editor:closed@3').status).toBe('not-analysed-link-only');
    expect(m.gaps.join('\n')).toMatch(/2 catalogue release\(s\) are listed but not downloaded/);
    expect(m.gaps.join('\n')).toMatch(/No release was decompiled/);
    const md = readFileSync(markdownPath, 'utf8');
    expect(md).toBe(renderMatrixMarkdown(JSON.parse(readFileSync(jsonPath, 'utf8')) as FirmwareMatrix));
    expect(md).toMatch(/\| Mini \| 1\.0 \| analysed \(/);
    expect(md).toMatch(/\| Other Synth \| 2\.0 \| .* \| not analysed \(not downloaded\) \|/);
    expect(md).toMatch(/None of these counts as covered/);
    // the read side of the tool
    const svc2 = new AnatomyService(host, { matrixJsonPath: jsonPath, matrixMarkdownPath: markdownPath });
    const reg2 = new ToolRegistry();
    registerAnatomyTools(reg2, svc2);
    const read = await reg2.invoke<any>('anatomy.matrix', { status: 'not-analysed' }, { source: 'agent' });
    expect(read.ok && read.data.total).toBe(3);
    expect(await reg2.invoke('anatomy.matrix', { regenerate: true }, { source: 'user' })).toMatchObject({ ok: false, error: { code: 'invalid_input' } });
    await svc2.dispose();
  });

  it('marks a package it could not open as failed, keeping the analysis that says why', async () => {
    const junk = join(host.root, 'junk', 'junk-1.0.fwsc');
    mkdirSync(join(host.root, 'junk'), { recursive: true });
    writeFileSync(junk, 'not a firmware package');
    const m = await service.runMatrix({ targets: [{ target: { firmwareId: 'local:junk', name: 'Junk', version: '1.0', packagePath: junk }, family: 'Junk' }], catalogRows: [], corpus: { sourceTrees: 0, packages: 1, catalogEntries: 0, catalogs: [] }, gaps: [], notes: [] }, { jsonPath: join(host.root, 'matrix', 'j.json'), markdownPath: join(host.root, 'matrix', 'j.md') });
    expect(m.rows[0]).toMatchObject({ status: 'analysis-failed', sourceAnalysed: false, package: { present: false } });
    expect(m.rows[0]!.analysisKey).toBeTruthy();
    expect(m.rows[0]!.statusNote).toMatch(/^analysis failed: The package could not be parsed/);
    expect(m.totals).toMatchObject({ analysed: 0, failed: 1 });
  });

  // The full-corpus regeneration is an opt-in evidence run (see scripts/firmware-matrix.mjs); here only the discovery
  // over the local corpus is checked, which needs no analysis.
  const vendor = vendorRoot();
  it.skipIf(!vendor)(`discovers the local corpus: source trees, distinct packages, every catalogue entry${skipNote('vendor/', vendor)}`, () => {
    const t0 = performance.now();
    const corpus = discoverLocalCorpus(vendor!, DISCOVERY_DIR);
    expect(corpus.targets.length).toBeGreaterThan(20);
    expect(corpus.catalogRows.length).toBeGreaterThan(500);
    expect(new Set(corpus.targets.map((t) => `${t.target.firmwareId}@${t.target.version}`)).size).toBe(corpus.targets.length);
    // a bootloader update package is not a stock firmware release, whatever its identity says
    expect(corpus.targets.some((t) => t.target.firmwareId === 'mvave:fm-1-stock-firmware' && /uboot/i.test(t.target.packagePath ?? ''))).toBe(false);
    expect(performance.now() - t0).toBeLessThan(20_000);
  });
});

describe('widget study → editable component (OP-10) through the tools', () => {
  let uiRoot = '';
  beforeAll(() => { uiRoot = writeTree(join(host.root, 'trees', 'ui'), UI_TREE); });

  it('lists studied screens and copies one into the project as canvas widgets with provenance', async () => {
    await ok('anatomy.analyze', { firmwareId: 'local:ui', name: 'UI fixture', version: '1', sourceDir: uiRoot, license: 'GPL-3.0-only' });
    const list = await ok('anatomy.widgets', { firmwareId: 'local:ui' });
    expect(list.totals).toMatchObject({ screens: 2, elements: 8, convertible: 8 });
    const one = await ok('anatomy.widgets', { firmwareId: 'local:ui', screenId: 'ui:firmware-src-ui-ui-header' });
    expect(one.items.map((i: any) => [i.kind, i.line, i.widget])).toEqual([['rect', 24, 'rect'], ['text', 25, 'text'], ['text', 26, 'text'], ['line', 27, 'line']]);
    expect(JSON.stringify(one).length).toBeLessThan(6000);

    const dry = await ok('anatomy.widgetToComponent', { firmwareId: 'local:ui', screenId: 'ui:firmware-src-ui-ui-header', dryRun: true });
    expect(dry).toMatchObject({ applied: false, widgets: 4, positioned: 4, stacked: 0, licence: 'GPL-3.0-only', mappingConfidence: 'inferred' });
    expect(host.store!.project.components).toEqual({});

    const r = await ok('anatomy.widgetToComponent', { firmwareId: 'local:ui', screenId: 'ui:firmware-src-ui-ui-steps', addScreen: true });
    expect(r).toMatchObject({ applied: true, widgets: 4, positioned: 3, stacked: 1, unmappedTotal: 0 });
    const p = host.store!.project;
    expect(() => Project.parse(p)).not.toThrow();
    const comp = p.components[r.componentId]!;
    expect(comp.root.type).toBe('group');
    expect(comp.root.children!.map((c) => c.type)).toEqual(['rect', 'icon', 'rect', 'rect']);
    expect(comp.root.children!.every((c) => c.type !== 'image')).toBe(true);
    expect(comp.provenance).toMatchObject({ origin: 'anatomy:local:ui', path: 'firmware/src/ui.c:30-38', license: 'GPL-3.0-only', confidence: 'inferred' });
    expect(comp.provenance!.note).toMatch(/4 widget\(s\) from 4 element\(s\) drawn by ui_steps.*3 positioned from constant arguments, 1 stacked.*verified-source.*inferred/s);
    const lcd = comp.root.children![3]!;
    expect([lcd.x + comp.root.x, lcd.y + comp.root.y, lcd.w, lcd.h, lcd.props.fill]).toEqual([0, 200, 240, 40, '#0000FF']);
    const bar = comp.root.children![2]!;
    expect(bar.props.fill).toBe('#00FF00');
    expect(p.screens[r.screenId].widgets).toHaveLength(4);
    expect(p.screens[r.screenId].notes).toMatch(/Licence of the original: GPL-3\.0-only/);
    host.store!.undo();
    expect(host.store!.project.components).toEqual({});
  });

  it('refuses an unlicensed firmware unless told to accept it, and validates input', async () => {
    await ok('anatomy.analyze', { firmwareId: 'local:ui-nolic', name: 'UI no licence', version: '1', sourceDir: uiRoot, license: null });
    const s = await ok('anatomy.summary', { firmwareId: 'local:ui-nolic' });
    if (!s.licence) {
      expect(await run('anatomy.widgetToComponent', { firmwareId: 'local:ui-nolic', screenId: 'ui:firmware-src-ui-ui-header' })).toMatchObject({ ok: false, error: { code: 'licence_unknown' } });
    }
    const forced = await ok('anatomy.widgetToComponent', { firmwareId: 'local:ui-nolic', screenId: 'ui:firmware-src-ui-ui-header', acceptUnlicensed: true, dryRun: true });
    expect(forced.licence).toMatch(s.licence ? /GPL/ : /NOASSERTION/);
    expect(await run('anatomy.widgetToComponent', { firmwareId: 'local:ui' })).toMatchObject({ ok: false, error: { code: 'invalid_input' } });
    expect(await run('anatomy.widgets', { firmwareId: 'local:ui', screenId: 'ui:nope' })).toMatchObject({ ok: false, error: { code: 'not_found' } });
  });
});

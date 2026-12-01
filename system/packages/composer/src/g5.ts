/**
 * Gate G5 evidence (mandate §18): extract an independently tested component, combine two compatible firmware
 * sources, rebuild and regression test. Drives the SAME tools the app and the agent use (anatomy.*, composer.*,
 * build.run, twin.*, tests.*) against the real upstream trees and packages in vendor/, and writes
 * system/tests/results/composer-g5.json plus screenshots in system/tests/results/screenshots/composer-g5-*.png.
 *
 *   pnpm exec jiti packages/composer/src/g5.ts
 *
 * Nothing touches the physical FM-1: "boots" means the instruction-level emulator (packages/twin/assets/fm1_web.wasm).
 */
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { createEmptyProject } from '@fm1box/project-model';
import { ToolRegistry } from '@fm1box/tools';
import { AnatomyEngine } from '../../anatomy/src/engine.ts';
import { createAnatomyService, registerAnatomyTools } from '@fm1box/anatomy/node';
import { registerSdkTools } from '@fm1box/sdk/node';
import { registerTwinTools } from '@fm1box/twin/node';
import { registerTestingTools } from '../../../apps/desktop/src/main/testing.ts';
import { compareImages, decodePng, registerComposerTools } from './node.ts';
import { createLocalHost } from './local-host.ts';

const here = dirname(fileURLToPath(import.meta.url));
const SYSTEM = resolve(here, '../../..');
const REPO = resolve(SYSTEM, '..');
const VENDOR = join(REPO, 'vendor');
const WORK = join(SYSTEM, '.cache', 'build', 'composer-g5');
const RESULTS = join(SYSTEM, 'tests', 'results');
const SHOTS = join(RESULTS, 'screenshots');
const sha256 = (b: Uint8Array | string): string => createHash('sha256').update(b).digest('hex');
const log = (k: string, v?: unknown): void => console.log(`[g5] ${k}${v === undefined ? '' : `: ${typeof v === 'string' ? v : JSON.stringify(v)}`}`);
const portable = (v: unknown): unknown => JSON.parse(JSON.stringify(v, (_k, x) => (typeof x === 'string' ? x.split(REPO).join('<repo>').split(REPO.replace(/\\/g, '/')).join('<repo>') : x)));
const gitHead = (dir: string): string | null => { try { return execFileSync('git', ['-C', dir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(); } catch { return null; } };

const SOURCES = {
  engines: { firmwareId: 'github:hugelton/Felucca-Engines', dir: join(VENDOR, 'upstream', 'hugelton__Felucca-Engines'), licence: 'MIT' },
  dinghy: { firmwareId: 'github:zvenson/dinghy', dir: join(VENDOR, 'upstream', 'zvenson__dinghy'), licence: 'GPL-3.0-only', pkg: join(VENDOR, 'hub-samples', 'dinghy-0.6.1', 'dinghy-0.6.1.fwsc') },
  felucca: { firmwareId: 'github:hugelton/Felucca', dir: join(VENDOR, 'upstream', 'hugelton__Felucca'), licence: 'GPL-3.0-only', pkg: join(VENDOR, 'hub-samples', 'felucca-1.8.4', 'felucca-1.8.4.fwsc') },
};

async function main(): Promise<number> {
  for (const [k, v] of Object.entries(SOURCES)) if (!existsSync(v.dir)) { log('BLOCKED', `${k}: ${v.dir} is not present`); return 2; }
  rmSync(WORK, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
  const projectDir = join(WORK, 'project');
  const project = createEmptyProject('G5: ANALOG (Felucca-Engines) + Dinghy page', 'prj_composer_g5', new Date('2026-12-01T00:00:00Z'));
  const host = createLocalHost(projectDir, project, { cacheRoot: join(WORK, 'cache'), log: (l, s, m) => { if (l !== 'debug') console.log(`  [${l}] ${s}: ${m}`); } });
  // the anatomy analyses of the firmware-matrix run (system/.cache/anatomy-matrix) are reused: content-addressed, re-analysed when a file changed
  const anatomyCache = join(SYSTEM, '.cache', 'anatomy-matrix', 'anatomy');
  const baseCacheDir = host.cacheDir.bind(host);
  host.cacheDir = (name: string) => (name === 'anatomy' ? anatomyCache : baseCacheDir(name));
  const registry = new ToolRegistry();
  const engine = new AnatomyEngine({ cacheDir: anatomyCache, wasmPath: join(SYSTEM, 'packages', 'anatomy', 'assets', 'fm1box_anatomy.wasm') } as never);
  const anatomy = createAnatomyService(host);
  // same engine, in-process (the app runs it in a worker thread): every anatomy.* tool and the composer read it
  (anatomy as unknown as { call: (m: string, a: unknown[]) => Promise<unknown> }).call = async (m, a) => (engine as unknown as Record<string, (...x: unknown[]) => unknown>)[m]!(...a);
  registerAnatomyTools(registry, anatomy);
  registerSdkTools(registry, host);
  registerTwinTools(registry, host, { wasmPath: join(SYSTEM, 'packages', 'twin', 'assets', 'fm1_web.wasm') });
  registerTestingTools(registry, host, { appVersion: 'g5-script' });
  registerComposerTools(registry, host, { anatomy: { list: async () => engine.list(), call: async <T,>(m: string, a: unknown[]) => (engine as unknown as Record<string, (...x: unknown[]) => T>)[m]!(...a) } });
  const t = async <T = any>(name: string, input: unknown = {}): Promise<T> => {
    const t0 = Date.now();
    const r = await registry.invoke<T>(name, input, { source: 'user', onProgress: () => undefined });
    if (!r.ok) throw new Error(`${name} failed: ${r.error.code}: ${r.error.message}${r.error.hint ? ` (${r.error.hint})` : ''}`);
    log(`${name} (${Date.now() - t0} ms)`);
    return r.data;
  };
  const evidence: Record<string, unknown> = { generatedAt: new Date().toISOString(), generator: 'pnpm exec jiti packages/composer/src/g5.ts', host: { platform: process.platform, arch: process.arch, node: process.version } };

  // ---- 1. the analyses (anatomy) --------------------------------------------------------------------------
  const analyses: Record<string, { key: string; cached: boolean }> = {};
  for (const [k, v] of Object.entries(SOURCES)) {
    const r = await t<{ cached: boolean; summary: { key: string; licence: string } }>('anatomy.analyze', { firmwareId: v.firmwareId, version: k === 'engines' ? 'checkout' : k === 'dinghy' ? '0.6.1' : '1.8.4', name: k === 'engines' ? 'Felucca-Engines' : k === 'dinghy' ? 'Dinghy' : 'Felucca', sourceDir: v.dir, packagePath: 'pkg' in v ? v.pkg : undefined, license: v.licence, family: k === 'dinghy' ? 'Dinghy' : 'Felucca' });
    analyses[k] = { key: r.summary.key, cached: r.cached };
  }
  log('analyses', analyses);
  evidence.sources = Object.fromEntries(Object.entries(SOURCES).map(([k, v]) => [k, { firmwareId: v.firmwareId, checkout: v.dir, commit: gitHead(v.dir), licence: v.licence, package: 'pkg' in v ? { path: v.pkg, sha256: sha256(readFileSync(v.pkg)), bytes: statSync(v.pkg).size } : null, analysisKey: analyses[k]!.key }]));

  // ---- 2. extraction plans (the two picked elements + examples of the other verdicts) ---------------------------
  const planA = await t('composer.plan', { key: analyses.engines!.key, entityId: 'instrument:eng-analog-eng-analog' });
  const pageSeeds = ['draw_note', 'draw_keys', 'draw_status', 'draw_midi'];
  const planB = await t('composer.plan', { key: analyses.dinghy!.key, entityId: 'screen:dinghy-draw-head', extraSeeds: pageSeeds });
  const planC = await t('composer.plan', { key: analyses.dinghy!.key, entityId: 'input:dinghy-btn-oct-up', extraSeeds: ['BTN_OCT_DOWN'] });
  const examples: Record<string, unknown> = {};
  const felEntities = await t<{ items: Array<{ id: string; name: string; kind: string }> }>('anatomy.entities', { key: analyses.felucca!.key, kind: 'instrument', limit: 60 });
  examples.feluccaAnalogNote = 'Felucca\'s own tree has no ANALOG entity to extract: firmware/engines/ (Felucca-Engines) is a git submodule that is not checked out, so the engine is taken from Felucca-Engines itself.';
  const felFm6 = felEntities.items.find((e) => /fm6/i.test(e.id));
  if (felFm6) examples.feluccaFm6 = await t('composer.plan', { key: analyses.felucca!.key, entityId: felFm6.id });
  const felScreens = await t<{ items: Array<{ id: string; name: string; kind: string }> }>('anatomy.entities', { key: analyses.felucca!.key, kind: 'midi', limit: 60 });
  if (felScreens.items[0]) examples.feluccaMidi = await t('composer.plan', { key: analyses.felucca!.key, entityId: felScreens.items[0].id });
  const stock = engine.list().filter((e) => e.firmwareId === 'mvave:fm-1-stock-firmware').pop();
  if (stock) {
    const ents = await t<{ items: Array<{ id: string; kind: string }> }>('anatomy.entities', { key: stock.key, limit: 200 });
    const pick = ents.items.find((e) => e.kind === 'instrument') ?? ents.items.find((e) => e.kind === 'screen');
    if (pick) examples.stockBinary = await t('composer.plan', { key: stock.key, entityId: pick.id });
  }
  const verdictOf = (p: any): string => `${p.verdict}: ${p.reasons?.[0] ?? ''}`;
  log('plan A', verdictOf(planA)); log('plan B', verdictOf(planB)); log('plan C', verdictOf(planC));
  for (const [k, p] of Object.entries(examples)) log(`example ${k}`, verdictOf(p));

  // ---- 3. composition ---------------------------------------------------------------------------------------
  await t('composer.add', { key: analyses.engines!.key, entityId: 'instrument:eng-analog-eng-analog', id: 'fe_analog', name: 'ANALOG engine', options: { preset: 4, originalPackage: SOURCES.felucca.pkg, originalNote: 'The original behaviour of this engine is Felucca 1.8.4 (the firmware it comes from): at power-on track 1 plays ANALOG preset 4 "ACID" (firmware/src/engines.c:203 TRK_DEF, main.c:52-78).' } });
  await t('composer.add', { key: analyses.dinghy!.key, entityId: 'screen:dinghy-draw-head', id: 'dinghy_page', name: 'Dinghy main page', extraSeeds: pageSeeds, options: { defines: { APP_VER: '"0.6.1"' }, originalPackage: SOURCES.dinghy.pkg } });
  await t('composer.add', { key: analyses.dinghy!.key, entityId: 'input:dinghy-btn-oct-up', id: 'dinghy_octave', name: 'Dinghy OCT-/OCT+', extraSeeds: ['BTN_OCT_DOWN'] });
  const analysis1 = await t('composer.analyze');
  log('analyze', { blocking: analysis1.blocking, conflicts: analysis1.conflicts.map((c: any) => `${c.severity} ${c.id}`), licence: analysis1.licences.result });

  // ---- 4. copy into the project, generate, build ---------------------------------------------------------------
  const copied = await t('composer.copyToProject', {});
  const analysis2 = await t('composer.analyze');
  const gen = await t('composer.generateAdapters', {});
  log('generated', { files: gen.files.length, problems: gen.problems });
  const generatedFiles = gen.files.map((f: string) => { const p = f.replace(/^\w+: /, ''); const abs = join(projectDir, p); return { path: p, kind: f.split(':')[0], bytes: statSync(abs).size, sha256: sha256(readFileSync(abs)) }; });

  // ---- 5. verify: component, integration, regression; recorded as project tests -----------------------------------
  const verify = await t('composer.verify', { record: true });
  log('verify', verify.summary);
  for (const c of verify.checks) log(`  ${c.status} ${c.id}`, c.reason ?? (c.measured?.ratio ?? c.measured?.fundamentalHz ?? c.measured?.pitchRatio ?? ''));
  const rerun = await t('tests.run', {});
  log('tests.run', { total: rerun.total, pass: rerun.pass, fail: rerun.fail, blocked: rerun.blocked });
  const manifest = JSON.parse(readFileSync(join(projectDir, 'build', 'build-manifest.json'), 'utf8'));
  const status = await t('composer.status');

  // ---- known difference, measured live: where a MIDI message came from is not part of fm1box_app.h ----------------
  const midiDiff = await (async () => {
    const shotOf = async (pkg: string, name: string): Promise<{ img: ReturnType<typeof decodePng>; path: string }> => {
      const o = await t<{ sessionId: string }>('twin.open', { path: pkg, bootMs: 3000 });
      try {
        await t('twin.input', { sessionId: o.sessionId, script: [{ atMs: 0, midi: [0x90, 60, 100] }], settleMs: 400 });
        const s = await t<{ path: string }>('twin.screenshot', { sessionId: o.sessionId, scale: 1, path: `reports/composer/screens/${name}.png` });
        return { img: decodePng(new Uint8Array(readFileSync(s.path))), path: s.path };
      } finally { await t('twin.close', { sessionId: o.sessionId }); }
    };
    const a = await shotOf(SOURCES.dinghy.pkg, 'known-diff-original-midi-note');
    const b = await shotOf(join(projectDir, manifest.package.path), 'known-diff-composed-midi-note');
    return { ...compareImages(a.img, b.img), explanation: 'A note from MIDI IN: the original Dinghy shows "TRS IN" (platform.c knows the jack the bytes came from); the composed page shows "USB IN" because fm1box_app.h delivers fm1box_app_midi() without its source, so the composer host cannot tell TRS from USB. Change request CR-SDK-COMPOSER-2. Not gated: the screen regression uses panel input.', screenshots: [a.path, b.path] };
  })();
  log('known difference (MIDI source)', { ratio: midiDiff.ratio, diffBox: midiDiff.diffBox });

  // ---- 6. evidence files -------------------------------------------------------------------------------------------
  mkdirSync(SHOTS, { recursive: true });
  const shots: Record<string, string> = {};
  const shotDir = join(projectDir, 'reports', 'composer', 'screens');
  if (existsSync(shotDir)) for (const f of readdirSync(shotDir)) { const to = join(SHOTS, `composer-g5-${f}`); copyFileSync(join(shotDir, f), to); shots[f] = `system/tests/results/screenshots/composer-g5-${f}`; }
  const project2 = host.requireProject();
  const ok = verify.summary.fail === 0 && verify.summary.blocked === 0 && rerun.fail === 0 && rerun.blocked === 0 && manifest.ok;
  Object.assign(evidence, {
    verdict: ok ? 'PASS: an independently tested component (Felucca-Engines ANALOG, MIT) and a UI page + control mapping (Dinghy 0.6.1, GPL-3.0-only) were extracted from two firmware sources, composed into one FM1box firmware, built with the SDK, booted in the emulator and regression-tested against both originals.' : 'FAIL / BLOCKED: see checks.',
    gate: 'G5 Composition: extract independently tested component, combine two compatible firmware sources, rebuild and regression test.',
    combined: {
      fromA: { firmware: 'Felucca-Engines (hugelton, MIT)', element: 'instrument:eng-analog-eng-analog — the ANALOG engine (engine_t ENG_ANALOG, src/eng_analog.c + src/dsp.c + src/felucca_engine.h)', regressionOriginal: 'Felucca 1.8.4 package (the firmware the engine comes from)' },
      fromB: { firmware: 'Dinghy 0.6.1 (zvenson, GPL-3.0-only)', element: 'screen:dinghy-draw-head + draw_note / draw_keys / draw_status / draw_midi — the main page (firmware/src/dinghy.c ranges, gfx.c, gen/felucca_font.h)', controlMapping: 'input:dinghy-btn-oct-up + BTN_OCT_DOWN — OCT-/OCT+ (dinghy.c:367-368)', regressionOriginal: 'Dinghy 0.6.1 package' },
      licences: { compatible: true, result: analysis2.licences.result, perElement: status.elements.map((e: any) => `${e.id}: ${e.licence}`), projectLicences: project2.licenses },
    },
    plans: { analog: planA, dinghyPage: planB, dinghyControls: planC },
    otherPlans: examples,
    composition: { status, analysisBeforeCopy: analysis1, analysisAfterCopy: analysis2, copied },
    project: { instruments: Object.values(project2.instruments).map((i) => ({ id: i.id, name: i.name, kind: i.kind, sourceRef: i.sourceRef, provenance: i.provenance })), components: Object.values(project2.components).map((c) => ({ id: c.id, name: c.name, widgets: c.root.children?.length ?? 0, provenance: c.provenance })), controlMap: project2.controlMap, firmware: project2.firmware.map((f) => ({ id: f.id, name: f.name, version: f.version, role: f.role, capability: f.capability, licence: f.provenance.license })), tests: project2.tests.map((x) => ({ id: x.id, name: x.name, kind: x.kind })) },
    adapters: { mode: gen.mode, elements: gen.elements, controls: gen.controls, notes: gen.notes, problems: gen.problems, files: generatedFiles },
    build: { ok: manifest.ok, packageSha256: manifest.package?.sha256 ?? null, packageBytes: manifest.package?.bytes ?? null, appBytes: manifest.package?.appBytes ?? null, appSlot: manifest.package?.appSlot ?? null, toolchain: manifest.toolchain, platform: manifest.meta?.platform, durationMs: manifest.durationMs, compileSteps: manifest.steps.filter((s: any) => s.kind === 'compile').map((s: any) => s.label.replace(/^compile /, '')) },
    verification: { summary: verify.summary, tolerances: verify.tolerances, recordPath: verify.recordPath, checks: verify.checks },
    knownDifferences: { midiSource: midiDiff },
    testsRun: { total: rerun.total, pass: rerun.pass, fail: rerun.fail, blocked: rerun.blocked, results: rerun.results },
    screenshots: shots,
    notes: [
      'Emulator = fm1-emu instruction-level emulator (packages/twin/assets/fm1_web.wasm) through the twin.* tools; nothing ran on the physical FM-1.',
      'Third-party C ran only for the target (emulator) or as wasm32-wasi in Node\'s WASI sandbox (the upstream golden test); never natively on the host.',
      'The audio regression compares pitch and level only: the original plays the engine through Felucca\'s own voice host (ADSR, filter envelope, effects), the composed firmware through the composer\'s reference voice host (felucca_engine.h contract, tests/fe_host.c), so sample values are not expected to match; the engine itself is checked bit-exactly by the upstream golden test.',
    ],
  });
  mkdirSync(RESULTS, { recursive: true });
  writeFileSync(join(RESULTS, 'composer-g5.json'), JSON.stringify(portable(evidence), null, 2));
  log('wrote', 'system/tests/results/composer-g5.json');
  log('result', ok ? 'PASS' : 'NOT PASS');
  return ok ? 0 : 1;
}

main().then((c) => process.exit(c), (e) => { console.error(e); process.exit(1); });

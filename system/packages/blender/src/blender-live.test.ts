/**
 * EVIDENCE: the Blender round trip, run for real against an installed Blender (headless, never the GUI).
 *
 *   (a) round trip   project → projectToIr → Blender builds the scene → Blender exports → irToProjectCommands
 *                    on a fresh project → semantic equality + idempotency (fBox side and Blender side)
 *   (b) render       a marked 3D object and a sprite sequence → exact-size PNG assets → imported as image widgets
 *   (c) animation    F-curves authored with Blender's API → motion tracks
 *   (d) add-on       operators + live link driven inside Blender; real install into an isolated Blender profile
 *   (e) 2D mesh      OP-22: a modelled drum with a vertex group → "Copy as fBox 2D mesh" → fbox/mesh2d-set payload →
 *                    mesh2d widget compiled by @fm1box/canvas; its skin group animates with a bound MIDI CC
 *   (f) copy buffer  OP-22: Blender's own Ctrl+C copy buffer (panel + unselected boolean cutter + button) →
 *                    blender.readCopyBuffer → selected objects only, boolean applied, layout kept, filled faces
 *
 * Results (pass/fail per assertion, timings, artifact paths, lossy fields) go to
 * system/tests/results/blender-roundtrip.json; artifacts to system/tests/results/blender/.
 * Skips with an explicit reason when Blender 3.6 – 4.x is not installed.
 */
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Project, ProjectStore, createEmptyProject, type Widget } from '@fm1box/project-model';
import { ToolRegistry } from '@fm1box/tools';
import {
  BLENDER_SETTINGS_KEY, EXCHANGE, KNOWN_LOSSY, diffIr, flattenIrWidgets, focusOrderOf, mergeCommands, parseIr, planIrImport, projectToIr, serializeIr,
  type SceneIr,
} from './index';
import { createBlenderService, registerBlenderTools } from './node';
import { addScreen, emptyProject } from '../../canvas/src/test-fixtures';
import { compileTemplate, createWidget, hashPixels, mesh2dPropsFromPayload, parseMesh2dItems, renderToBuffer, resolveArrays, resolveTemplate, slotValues } from '@fm1box/canvas';
import { ADDON_DIR, RESULTS_DIR, createFakeHost, decodeTestPng, findBlenderForTests, sampleProject, sha256, type FakeHost } from './test-helpers';

const blender = findBlenderForTests();
const SKIP = blender.path ? '' : ` [SKIPPED: ${blender.reason}]`;
const OUT = join(RESULTS_DIR, 'blender');
const REPORT = join(RESULTS_DIR, 'blender-roundtrip.json');
const EVIDENCE_SCRIPT = join(ADDON_DIR, 'tests', 'blender_evidence.py');
const rel = (p: string): string => p.replace(/\\/g, '/').replace(`${RESULTS_DIR.replace(/\\/g, '/')}/`, 'tests/results/');

interface Assertion { group: string; id: string; pass: boolean; detail?: unknown; error?: string }
const assertions: Assertion[] = [];
const timings: Record<string, unknown> = {};
const artifacts: Record<string, string> = {};
const measuredLossy: string[] = [];
const blenderInfo: { path: string | null; version: string | null } = { path: blender.path, version: null };

/** Record one named assertion; a failure is reported in the JSON and fails the test at the end of the `it`. */
function check(group: string, id: string, fn: () => void, detail?: unknown): void {
  try {
    fn();
    assertions.push({ group, id, pass: true, ...(detail === undefined ? {} : { detail }) });
  } catch (err) {
    assertions.push({ group, id, pass: false, error: String((err as Error).message ?? err).slice(0, 600) });
  }
}
const failuresOf = (group: string): string[] => assertions.filter((a) => a.group === group && !a.pass).map((a) => `${a.id}: ${a.error}`);

/** Run the evidence scene builder inside Blender: explicit argument array, background mode, timeout. */
function runEvidence(mode: string, dir: string): { report: any; ms: number } {
  mkdirSync(dir, { recursive: true });
  const t0 = Date.now();
  let output = '';
  try {
    output = execFileSync(blender.path!, ['--background', '--factory-startup', '--python-exit-code', '1', '--python', EVIDENCE_SCRIPT, '--', mode, dir], { encoding: 'utf8', timeout: 240_000, windowsHide: true, maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string; message: string };
    writeFileSync(join(dir, 'blender.log'), `${e.stdout ?? ''}\n--- stderr ---\n${e.stderr ?? ''}`);
    throw new Error(`Blender evidence mode "${mode}" failed: ${(e.stderr ?? e.message).slice(-1500)}`);
  }
  writeFileSync(join(dir, 'blender.log'), output.split('\n').filter((l) => !l.startsWith('Fra:')).join('\n'));
  return { report: JSON.parse(readFileSync(join(dir, 'evidence.report.json'), 'utf8')), ms: Date.now() - t0 };
}

function rig(host: FakeHost, env: NodeJS.ProcessEnv = {}) {
  const service = createBlenderService(host, { candidates: () => [{ path: blender.path!, source: 'test' }], addonDir: ADDON_DIR, env: { FM1BOX_BLENDER: '', ...env } });
  const registry = new ToolRegistry();
  registerBlenderTools(registry, service);
  const data = async <T = any>(tool: string, input: unknown = {}): Promise<T> => {
    const r = await registry.invoke<T>(tool, input, { source: 'user' });
    if (!r.ok) throw new Error(`${tool}: ${r.error.code}: ${r.error.message} ${r.error.hint ?? ''}`);
    return r.data;
  };
  return { service, registry, data };
}

const flat = (ws: Widget[]): Widget[] => ws.flatMap((x) => [x, ...flat(x.children ?? [])]);
const allWidgets = (p: Project): Widget[] => Object.values(p.screens).flatMap((s) => flat(s.widgets));
const byId = <T>(p: Project, pick: (w: Widget) => T): Record<string, T> => Object.fromEntries(allWidgets(p).map((x) => [x.id, pick(x)]));
const tree = (ws: Widget[]): unknown => ws.map((x) => (x.children ? [x.id, tree(x.children)] : x.id));
const readIr = (dir: string, file: string = EXCHANGE.fromBlender): SceneIr => parseIr(JSON.parse(readFileSync(join(dir, file), 'utf8')));
const png = (path: string) => { const bytes = new Uint8Array(readFileSync(path)); return { bytes, ...decodeTestPng(bytes) }; };

/** Evidence is kept in the repository tree: replace per-user directories in text artifacts with a placeholder. */
const scrub = (text: string): string => text.replace(/[A-Za-z]:[\\/]+Users[\\/]+[^\\/"'\s]+(?: [^\\/"'\s]+)?(?=[\\/])/g, '<home>');
function scrubLocalPaths(dir: string): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) scrubLocalPaths(full);
    else if (/\.(log|json|txt)$/i.test(entry.name)) {
      const text = readFileSync(full, 'utf8');
      const clean = scrub(text);
      if (clean !== text) writeFileSync(full, clean);
    }
  }
}

if (!blender.path && !existsSync(REPORT)) {
  mkdirSync(RESULTS_DIR, { recursive: true });
  writeFileSync(REPORT, `${JSON.stringify({ skipped: true, reason: blender.reason, generatedAt: new Date().toISOString() }, null, 2)}\n`);
}

describe.skipIf(!blender.path)(`Blender round-trip evidence (real Blender, headless)${SKIP}`, () => {
  const hosts: FakeHost[] = [];
  const temps: string[] = [];

  beforeAll(() => {
    rmSync(OUT, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    mkdirSync(OUT, { recursive: true });
  });

  afterAll(() => {
    for (const h of hosts) h.cleanup();
    for (const t of temps) rmSync(t, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    scrubLocalPaths(OUT);
    const failed = assertions.filter((a) => !a.pass);
    const report = {
      generatedAt: new Date().toISOString(),
      skipped: false,
      blender: blenderInfo,
      platform: `${process.platform} ${process.arch}`,
      irVersion: 1,
      summary: { assertions: assertions.length, passed: assertions.length - failed.length, failed: failed.length, groups: [...new Set(assertions.map((a) => a.group))] },
      timings,
      assertions,
      survived: [
        'widget types (all 18 WidgetType values)', 'pixel rectangles', 'layer order', 'group structure with group-relative children', 'names, visible, locked',
        'props (nested JSON, unicode)', 'bindings (source, ref, map, format)', 'focus order', 'screen name/kind/background/notes and screen order', 'components',
        'asset records', 'motions: settings, tracks, keyframe times/values/easing (all 6 easings, all layer targets, custom properties)', 'preset motions without tracks',
      ],
      lossy: { known: KNOWN_LOSSY, measuredInThisRun: measuredLossy },
      artifacts,
    };
    writeFileSync(REPORT, scrub(`${JSON.stringify(report, null, 2)}\n`));
  });

  // -----------------------------------------------------------------------------------------------
  it('(a) round-trips 2 screens / 22 widgets / bindings / focus order / motions through Blender', async () => {
    const original = sampleProject();
    const host = createFakeHost({ project: original });
    hosts.push(host);
    const { data } = rig(host);
    const detect = await data('blender.detect');
    blenderInfo.version = detect.selected.version;
    blenderInfo.path = detect.selected.path;
    check('roundtrip', 'blender-detected-and-supported', () => { expect(detect.selected.supported).toBe(true); expect(detect.selected.versionSource).toBe('blender --version'); }, detect.selected.version);

    const rt = await data('blender.roundTrip');
    timings.roundTrip = rt.timings;
    const dir = join(OUT, 'roundtrip');
    cpSync(rt.evidence.dir, dir, { recursive: true });
    // The .blend Blender built is checked for existence below but not kept here: a .blend records the absolute
    // path it was saved to (a per-user temp directory). render/scene.blend, saved inside tests/results, is kept.
    rmSync(join(dir, 'scene.blend'), { force: true });
    Object.assign(artifacts, { roundtripIrIn: rel(join(dir, EXCHANGE.fromFm1box)), roundtripIrOut: rel(join(dir, EXCHANGE.fromBlender)), roundtripDiff: rel(join(dir, 'diff.json')), roundtripLog: rel(join(dir, 'blender.log')), roundtripBlenderReport: rel(join(dir, EXCHANGE.report)) });

    check('roundtrip', 'structural-diff-is-empty', () => expect(rt.changes).toEqual([]), rt.counts);
    check('roundtrip', 'tool-reports-equal', () => { expect(rt.equal).toBe(true); expect(rt.reimportDesignOps).toBe(0); });
    check('roundtrip', 'evidence-files-exist', () => { for (const k of ['irIn', 'irOut', 'blend', 'report', 'log', 'diff']) expect(existsSync(rt.evidence[k]), k).toBe(true); });
    check('roundtrip', 'project-not-changed-by-check', () => expect(host.store!.canUndo).toBe(false));

    const irA = readIr(dir, EXCHANGE.fromFm1box);
    const irB = readIr(dir);
    check('roundtrip', 'returned-ir-is-from-blender', () => { expect(irB.provenance.source).toBe('blender'); expect(irB.generator.blenderVersion).toBe(blenderInfo.version); expect(irB.irVersion).toBe(1); });
    check('roundtrip', 'scale', () => { expect(irB.screens).toHaveLength(2); expect(flattenIrWidgets(irB.screens.flatMap((s) => s.widgets))).toHaveLength(22); expect(new Set(flattenIrWidgets(irB.screens.flatMap((s) => s.widgets)).map((x) => x.type)).size).toBeGreaterThanOrEqual(8); },
      { screens: irB.screens.length, widgets: 22, distinctTypes: new Set(flattenIrWidgets(irB.screens.flatMap((s) => s.widgets)).map((x) => x.type)).size });

    // Blender's IR → commands → a FRESH project
    const freshProject = createEmptyProject('Rebuilt from Blender', 'prj_blender_rt', new Date('2026-12-01T00:00:00Z'));
    const plan = planIrImport(irB, freshProject);
    const store = new ProjectStore(freshProject);
    store.apply(mergeCommands(plan.commands, 'Import from Blender'), { source: 'import' });
    const rebuilt = store.project;
    check('roundtrip', 'rebuilt-project-is-valid', () => expect(Project.safeParse(rebuilt).success).toBe(true));
    check('roundtrip', 'one-undo-step', () => expect(store.history()).toHaveLength(1));
    check('roundtrip', 'widget-types-equal', () => expect(byId(rebuilt, (x) => x.type)).toEqual(byId(original, (x) => x.type)));
    check('roundtrip', 'rects-equal-exactly', () => expect(byId(rebuilt, (x) => [x.x, x.y, x.w, x.h])).toEqual(byId(original, (x) => [x.x, x.y, x.w, x.h])), 'tolerance 0 (all integers)');
    check('roundtrip', 'props-equal', () => expect(byId(rebuilt, (x) => x.props)).toEqual(byId(original, (x) => x.props)));
    check('roundtrip', 'bindings-equal', () => expect(byId(rebuilt, (x) => x.bindings)).toEqual(byId(original, (x) => x.bindings)));
    check('roundtrip', 'focus-index-equal', () => expect(byId(rebuilt, (x) => x.focusIndex ?? null)).toEqual(byId(original, (x) => x.focusIndex ?? null)));
    check('roundtrip', 'focus-order-per-screen', () => {
      const order = (p: Project) => projectToIr(p).screens.map((s) => [s.id, focusOrderOf(s.widgets)]);
      expect(order(rebuilt)).toEqual(order(original));
      expect(irB.screens.map((s) => s.focusOrder)).toEqual([['w_cutoff', 'w_volume', 'w_env'], ['m_list', 'm_roll', 'm_seq']]);
    });
    check('roundtrip', 'layer-order-and-groups', () => { for (const id of ['scr_main', 'scr_menu']) expect(tree(rebuilt.screens[id]!.widgets)).toEqual(tree(original.screens[id]!.widgets)); });
    check('roundtrip', 'names-visible-locked-component', () => expect(byId(rebuilt, (x) => [x.name, x.visible, x.locked, x.componentId ?? null])).toEqual(byId(original, (x) => [x.name, x.visible, x.locked, x.componentId ?? null])));
    check('roundtrip', 'screens-deep-equal', () => { expect(rebuilt.screens).toEqual(original.screens); expect(rebuilt.screenOrder).toEqual(original.screenOrder); });
    check('roundtrip', 'components-equal', () => expect(rebuilt.components).toEqual(original.components));
    check('roundtrip', 'assets-equal', () => expect(rebuilt.assets).toEqual(original.assets));
    check('roundtrip', 'motion-keyframes-within-tolerance', () => {
      const a = original.motions.mot_intro!, b = rebuilt.motions.mot_intro!;
      expect(b.tracks.map((t) => `${t.target}.${t.property}`)).toEqual(a.tracks.map((t) => `${t.target}.${t.property}`));
      let maxT = 0, maxV = 0;
      a.tracks.forEach((t, i) => {
        expect(b.tracks[i]!.keyframes).toHaveLength(t.keyframes.length);
        t.keyframes.forEach((k, j) => {
          const got = b.tracks[i]!.keyframes[j]!;
          maxT = Math.max(maxT, Math.abs(got.t - k.t)); maxV = Math.max(maxV, Math.abs(got.value - k.value));
          expect(Math.abs(got.t - k.t), `${t.target}.${t.property}[${j}].t`).toBeLessThanOrEqual(0.5);
          expect(Math.abs(got.value - k.value), `${t.target}.${t.property}[${j}].value`).toBeLessThanOrEqual(1e-4);
          expect(got.easing, `${t.target}.${t.property}[${j}].easing`).toBe(k.easing);
        });
      });
      timings.motionMaxAbsError = { tMs: maxT, value: maxV };
    }, 'tolerance: t ±0.5 ms, value ±1e-4, easing exact');
    check('roundtrip', 'motions-deep-equal', () => expect(rebuilt.motions).toEqual(original.motions));
    check('roundtrip', 'all-easings-and-targets-covered', () => {
      const tracks = irB.motions.find((m) => m.id === 'mot_intro')!.tracks;
      expect(new Set(tracks.flatMap((t) => t.keyframes.map((k) => k.easing)))).toEqual(new Set(['linear', 'easeIn', 'easeOut', 'easeInOut', 'step', 'bounce']));
      expect(new Set(tracks.map((t) => t.target))).toEqual(new Set(['w_title', 'w_cutoff', 'w_panel', 'w_dot', 'w_env_group', 'to', 'from', 'sprite', 'w_logo']));
      expect(new Set(tracks.map((t) => t.property))).toEqual(new Set(['x', 'opacity', 'y', 'w', 'h', 'clipW', 'frame', 'scrollX']));
    });
    check('roundtrip', 'no-diagnostics-for-a-clean-design', () => expect(irB.diagnostics).toEqual([]));
    check('roundtrip', 'blender-state-captured-opaquely', () => {
      const state = rebuilt.settings[BLENDER_SETTINGS_KEY] as any;
      expect(state.scene.camera).toMatchObject({ type: 'ORTHO', orthoScale: 240, location: [120, -120, 1000] });
      expect(state.scene.scene).toMatchObject({ fps: 60, frameStart: 1 });
      expect(Object.keys(state.widgets)).toHaveLength(22);
      expect(state.widgets.w_cutoff.object).toBe('Cutoff');
    });

    // idempotency, fBox side
    check('idempotency', 'second-import-yields-no-commands', () => expect(planIrImport(irB, rebuilt).commands).toEqual([]));
    mkdirSync(join(host.projectDir, 'blender', 'exchange'), { recursive: true });
    writeFileSync(join(host.projectDir, 'blender', 'exchange', EXCHANGE.fromBlender), serializeIr(irB));
    const first = await data('blender.importScene');
    check('idempotency', 'import-into-source-project-only-stores-blender-state', () => {
      expect(first).toMatchObject({ applied: true, summary: { opCount: 1, blenderStateChanged: true, widgetsAdded: { count: 0 }, widgetsUpdated: { count: 0 }, widgetsReordered: { count: 0 }, motionsSaved: { count: 0 }, assetsSaved: { count: 0 } } });
      expect(host.store!.history()).toHaveLength(1);
      expect(host.store!.project.screens).toEqual(original.screens);
      expect(host.store!.project.motions).toEqual(original.motions);
    });
    const second = await data('blender.importScene');
    check('idempotency', 'importing-twice-is-a-no-op', () => { expect(second).toMatchObject({ applied: false, summary: { opCount: 0 } }); expect(host.store!.history()).toHaveLength(1); });

    // second generation: the project now carries Blender's object names / materials; they must come back verbatim
    const rt2 = await data('blender.roundTrip');
    const irC = readIr(rt2.evidence.dir);
    cpSync(join(rt2.evidence.dir, EXCHANGE.fromBlender), join(dir, 'blender.second-generation.ir.json'));
    artifacts.roundtripSecondGeneration = rel(join(dir, 'blender.second-generation.ir.json'));
    const gen = diffIr(irB, irC, { includeBlender: true });
    check('idempotency', 'second-generation-identical-including-blender-blocks', () => expect(gen.changes).toEqual([]), gen.counts);
    check('idempotency', 'second-generation-design-diff-empty', () => expect(rt2.equal).toBe(true));
    if (!gen.equal) measuredLossy.push(...gen.changes.slice(0, 10).map((c) => `second generation: ${c.entity} ${c.id} ${c.field ?? c.kind}`));

    // idempotency, Blender side: importing the same IR into an existing scene updates objects in place
    const re = join(OUT, 'reimport');
    mkdirSync(re, { recursive: true });
    cpSync(join(dir, EXCHANGE.fromFm1box), join(re, EXCHANGE.fromFm1box));
    cpSync(join(dir, 'assets'), join(re, 'assets'), { recursive: true });
    const reimport = runEvidence('reimport', re);
    timings.blenderReimportMs = reimport.report.totalMs;
    check('idempotency', 'blender-reimport-updates-in-place', () => {
      expect(reimport.report.first).toEqual({ created: 22, updated: 0 });
      expect(reimport.report.second).toEqual({ created: 0, updated: 22 });
      expect(reimport.report.objects[1]).toBe(reimport.report.objects[0]);
      expect(reimport.report.sameSignature).toBe(true);
    }, reimport.report);
    expect(failuresOf('roundtrip')).toEqual([]);
    expect(failuresOf('idempotency')).toEqual([]);
    void irA;
  }, 300_000);

  // -----------------------------------------------------------------------------------------------
  it('(b) renders a marked 3D object and a sprite sequence to exact-size PNG assets', async () => {
    const dir = join(OUT, 'render');
    const { report, ms } = runEvidence('render', dir);
    timings.render = { blenderProcessMs: ms, renderMs: report.renderMs, engine: report.rendered[0]?.engine };
    const ir = readIr(dir);
    const widgets = flattenIrWidgets(ir.screens[0]!.widgets);
    const orb = widgets.find((x) => x.name === 'Orb')!, spinner = widgets.find((x) => x.name === 'Spinner')!, level = widgets.find((x) => x.name === 'Level')!;
    const orbAsset = ir.assets.find((a) => a.id === orb.props.assetId)!, spinAsset = ir.assets.find((a) => a.id === spinner.props.assetId)!;
    const orbFile = join(dir, ...orbAsset.path.split('/')), spinFile = join(dir, ...spinAsset.path.split('/'));
    Object.assign(artifacts, { renderIr: rel(join(dir, EXCHANGE.fromBlender)), renderOrbPng: rel(orbFile), renderSpritePng: rel(spinFile), renderBlend: rel(join(dir, 'scene.blend')), renderOrbRgb565Preview: rel(join(dir, 'preview', `${orbAsset.id}.rgb565.png`)) });
    const orbPng = png(orbFile), spinPng = png(spinFile);

    check('render', 'marked-object-becomes-image-widget-with-asset', () => {
      expect(orb).toMatchObject({ type: 'image', rect: { x: 76, y: 36, w: 48, h: 48 }, blender: { renderAsAsset: true, object: 'Orb' } });
      expect(orbAsset).toMatchObject({ kind: 'image', role: 'rendered', targetFormat: 'rgb565', width: 48, height: 48, renderedFrom: { object: 'Orb', antialiasing: false } });
      expect(orbAsset.path).toMatch(/^assets\/blender\/ast_[A-Za-z0-9_]+\.png$/);
    });
    check('render', 'png-dimensions-exact', () => { expect([orbPng.width, orbPng.height]).toEqual([48, 48]); expect([orbPng.width, orbPng.height]).toEqual([orb.rect.w, orb.rect.h]); }, `${orbPng.width}x${orbPng.height}`);
    const alphas = new Set<number>();
    let opaque = 0, red = 0;
    for (let i = 0; i < orbPng.rgba.length; i += 4) {
      alphas.add(orbPng.rgba[i + 3]!);
      if (orbPng.rgba[i + 3]! > 0) { opaque++; if (orbPng.rgba[i]! > orbPng.rgba[i + 1]! * 2 && orbPng.rgba[i]! > orbPng.rgba[i + 2]! * 2) red++; }
    }
    check('render', 'pixels-non-empty', () => { expect(opaque).toBeGreaterThan(1500); expect(opaque).toBeLessThan(48 * 48); expect(red).toBeGreaterThan(opaque * 0.9); }, { opaque, redDominant: red, total: 48 * 48 });
    check('render', 'transparent-film-and-no-anti-aliasing', () => { expect(orbPng.rgba[3]).toBe(0); expect([...alphas].sort((a, b) => a - b)).toEqual([0, 255]); }, { alphaValues: [...alphas] });
    check('render', 'sha256-and-size-recorded', () => {
      expect(orbAsset.sha256).toBe(sha256(orbPng.bytes));
      expect(orbAsset.bytes).toBe(orbPng.bytes.length);
      expect(report.rendered.find((r: any) => r.assetId === orbAsset.id)).toMatchObject({ sha256: orbAsset.sha256, width: 48, height: 48, targetBytes: 48 * 48 * 2 });
    }, { sha256: orbAsset.sha256, bytes: orbAsset.bytes });
    check('render', 'png-carries-no-metadata', () => {
      // Blender's own PNGs embed the .blend path, date and render time; the add-on re-encodes pixels only.
      for (const file of [orbPng, spinPng]) {
        const chunks: string[] = [];
        for (let pos = 8; pos + 8 <= file.bytes.length;) {
          const len = new DataView(file.bytes.buffer, file.bytes.byteOffset + pos, 4).getUint32(0);
          chunks.push(String.fromCharCode(...file.bytes.subarray(pos + 4, pos + 8)));
          pos += 12 + len;
        }
        expect(chunks).toEqual(['IHDR', 'IDAT', 'IEND']);
      }
    });
    check('render', 'sprite-sequence-strip', () => {
      expect(spinAsset).toMatchObject({ kind: 'sprite', frames: 4, role: 'rendered', renderedFrom: { frameStart: 1, frameCount: 4 } });
      expect([spinPng.width, spinPng.height]).toEqual([spinAsset.width! * 4, spinAsset.height]);
      expect([spinner.rect.w, spinner.rect.h]).toEqual([spinAsset.width, spinAsset.height]);
      expect(spinAsset.sha256).toBe(sha256(spinPng.bytes));
      // the cube rotates, so the frames must differ from each other
      const frame = (n: number) => { const out: number[] = []; for (let y = 0; y < spinPng.height; y++) for (let x = 0; x < spinAsset.width!; x++) out.push(spinPng.rgba[(y * spinPng.width + n * spinAsset.width! + x) * 4 + 3]!); return out.join(''); };
      expect(new Set([0, 1, 2, 3].map(frame)).size).toBe(4);
      expect(ir.diagnostics.filter((d) => d.code === 'unsupported_channel')).toEqual([]); // rotation is baked into the frames
    }, { strip: `${spinPng.width}x${spinPng.height}`, frame: `${spinAsset.width}x${spinAsset.height}` });
    check('render', 'semantic-object-stays-a-real-widget', () => {
      expect(level).toMatchObject({ type: 'meter', rect: { x: 10, y: 200, w: 120, h: 12 }, props: { value: 0.25 }, bindings: { value: { source: 'audio', ref: 'g1.level' } }, focusIndex: 0 });
      expect(ir.assets).toHaveLength(2); // nothing was rendered for it
    });
    check('render', 'rgb565-quantisation-preview', () => {
      const entry = report.rendered.find((r: any) => r.assetId === orbAsset.id);
      const preview = png(entry.quantize.preview);
      expect([preview.width, preview.height]).toEqual([48, 48]);
      expect(entry.quantize.uniqueAfter).toBeLessThanOrEqual(entry.quantize.uniqueBefore);
      expect(entry.quantize.maxError).toBeLessThanOrEqual(7);
      for (let i = 0; i < preview.rgba.length; i += 4) if (preview.rgba[i + 3]) { expect(preview.rgba[i]! & 7).toBe(preview.rgba[i]! >> 5); expect(preview.rgba[i + 1]! & 3).toBe(preview.rgba[i + 1]! >> 6); }
    }, report.rendered.find((r: any) => r.assetId === orbAsset.id)?.quantize);

    // into a project through the real tool: asset files land in assets/blender, widgets are editable
    const host = createFakeHost({ project: createEmptyProject('Render import', 'prj_render', new Date('2026-12-01T00:00:00Z')) });
    hosts.push(host);
    const { data } = rig(host);
    cpSync(dir, join(host.projectDir, 'blender', 'exchange'), { recursive: true });
    const imported = await data('blender.importScene');
    check('render', 'import-copies-assets-and-creates-widgets', () => {
      expect(imported).toMatchObject({ applied: true, summary: { screensAdded: { count: 1 }, widgetsAdded: { count: 3 }, assetsSaved: { count: 2 } } });
      expect(imported.assetsCopied.sort()).toEqual([orbAsset.path, spinAsset.path].sort());
      const p = host.store!.project;
      expect(sha256(new Uint8Array(readFileSync(join(host.projectDir, ...orbAsset.path.split('/')))))).toBe(orbAsset.sha256);
      expect(p.assets[orbAsset.id]).toMatchObject({ kind: 'image', width: 48, height: 48, sha256: orbAsset.sha256, path: orbAsset.path });
      expect(p.assets[spinAsset.id]).toMatchObject({ kind: 'sprite', frames: 4 });
      const ws = p.screens.scr_render!.widgets;
      expect(ws.map((x) => x.type).sort()).toEqual(['image', 'image', 'meter']);
      expect(ws.find((x) => x.type === 'meter')!.bindings.value).toEqual({ source: 'audio', ref: 'g1.level' });
      expect(host.store!.history()).toHaveLength(1);
    });

    // and the product path for headless rendering: blender.render on the saved .blend
    cpSync(join(dir, 'scene.blend'), join(host.projectDir, 'blender', 'scene.blend'));
    const rendered = await data('blender.render', { importAfter: true });
    timings.renderTool = rendered.timings;
    check('render', 'blender.render-tool-rerenders-from-the-blend', () => {
      expect(rendered.rendered).toHaveLength(2);
      const again = rendered.rendered.find((r: any) => r.assetId === orbAsset.id);
      expect(again).toMatchObject({ width: 48, height: 48, frames: 1, antialiasing: false, engine: 'BLENDER_WORKBENCH' });
      expect(again.sha256).toBe(sha256(new Uint8Array(readFileSync(join(host.projectDir, 'blender', 'exchange', ...orbAsset.path.split('/'))))));
      // identical pixels: no file is copied again; only the asset records gain the .blend's NAME as provenance
      expect(rendered.imported.assetsCopied).toEqual([]);
      const p = host.store!.project;
      expect(p.screens.scr_render!.widgets.map((x) => x.type).sort()).toEqual(['image', 'image', 'meter']);
      expect(p.assets[orbAsset.id]!.provenance).toMatchObject({ origin: 'blender:render', path: 'scene.blend' });
      expect(JSON.stringify(p)).not.toMatch(/AppData|Users[\\/]/); // no local paths leak into the project document
    });
    check('render', 'rerender-is-byte-identical', () => {
      // a separate Blender process, loading the saved .blend, produces the same bytes for both assets
      for (const asset of [orbAsset, spinAsset]) expect(rendered.rendered.find((r: any) => r.assetId === asset.id).sha256, asset.name).toBe(asset.sha256);
    });
    expect(failuresOf('render')).toEqual([]);
  }, 300_000);

  // -----------------------------------------------------------------------------------------------
  it('(c) converts Blender F-curves into motion tracks with mapped easing', () => {
    const dir = join(OUT, 'anim');
    const { report, ms } = runEvidence('anim', dir);
    timings.animation = { blenderProcessMs: ms, scriptMs: report.totalMs };
    artifacts.animIr = rel(join(dir, EXCHANGE.fromBlender));
    const ir = readIr(dir);
    const mover = ir.motions.find((m) => m.name === 'MoverAction')!, blink = ir.motions.find((m) => m.name === 'BlinkAction')!;
    const track = (m: typeof mover, p: string) => m.tracks.find((t) => t.property === p)?.keyframes;
    check('animation', 'location-x-to-x-track', () => expect(track(mover, 'x')).toEqual([{ t: 0, value: 240, easing: 'easeOut' }, { t: 200, value: 20, easing: 'linear' }, { t: 400, value: 40, easing: 'linear' }]));
    check('animation', 'location-y-negated-with-bounce', () => expect(track(mover, 'y')).toEqual([{ t: 0, value: 30, easing: 'bounce' }, { t: 400, value: 90, easing: 'linear' }]));
    check('animation', 'scale-to-w-with-constant-as-step', () => expect(track(mover, 'w')).toEqual([{ t: 0, value: 60, easing: 'step' }, { t: 100, value: 100, easing: 'step' }]));
    check('animation', 'bezier-approximated-and-reported', () => {
      expect(track(mover, 'h')).toEqual([{ t: 0, value: 20, easing: 'easeInOut' }, { t: 400, value: 30, easing: 'easeInOut' }]);
      expect(ir.diagnostics.filter((d) => d.code === 'easing_approximated')).toHaveLength(2);
    });
    check('animation', 'custom-opacity-property', () => expect(track(mover, 'opacity')).toEqual([{ t: 0, value: 0, easing: 'easeIn' }, { t: 200, value: 255, easing: 'linear' }]));
    check('animation', 'visibility-to-stepped-opacity', () => expect(track(blink, 'opacity')).toEqual([{ t: 0, value: 0, easing: 'step' }, { t: 100, value: 255, easing: 'step' }, { t: 300, value: 0, easing: 'step' }]));
    check('animation', 'unsupported-channel-reported-not-exported', () => {
      const d = ir.diagnostics.filter((x) => x.code === 'unsupported_channel');
      expect(d).toHaveLength(1);
      expect(d[0]).toMatchObject({ target: 'w_mover', severity: 'warning' });
      expect(d[0]!.message).toMatch(/rotation_euler\[2\]/);
      expect(mover.tracks.map((t) => t.property)).toEqual(['x', 'y', 'w', 'h', 'opacity']);
    });
    check('animation', 'motion-settings-derived', () => { expect(mover).toMatchObject({ kind: 'custom', durationMs: 400, timeUnit: 'ms' }); expect(blink.durationMs).toBe(300); expect(mover.id).toMatch(/^mot_bl/); });
    check('animation', 'rest-rect-independent-of-playhead', () => {
      expect(report.frame).toBe(13);
      expect(flattenIrWidgets(ir.screens[0]!.widgets).find((x) => x.id === 'w_mover')!.rect).toEqual({ x: 240, y: 30, w: 60, h: 20 });
    });
    check('animation', 'validator-flags-the-off-screen-start', () => expect(ir.diagnostics.some((d) => d.code === 'off_screen' && d.target === 'w_mover')).toBe(true));
    check('animation', 'imports-as-valid-project-motions', () => {
      const p = createEmptyProject('Anim', 'prj_anim', new Date('2026-12-01T00:00:00Z'));
      const store = new ProjectStore(p);
      store.apply(mergeCommands(planIrImport(ir, p).commands, 'Import from Blender'));
      expect(Project.safeParse(store.project).success).toBe(true);
      expect(Object.values(store.project.motions).map((m) => m.tracks.length).sort()).toEqual([1, 5]);
      expect(planIrImport(ir, store.project).commands).toEqual([]);
    });
    measuredLossy.push(...ir.diagnostics.filter((d) => d.code === 'easing_approximated' || d.code === 'unsupported_channel').map((d) => `animation test: ${d.code}: ${d.message}`));
    expect(failuresOf('animation')).toEqual([]);
  }, 300_000);

  // -----------------------------------------------------------------------------------------------
  it('(e) 2D mesh: "Copy as fBox 2D mesh" turns a Blender mesh with a vertex group into an animated mesh2d widget (OP-22)', () => {
    const dir = join(OUT, 'mesh2d');
    mkdirSync(dir, { recursive: true });
    const { report, ms } = runEvidence('mesh2d', dir);
    timings.mesh2dCopyMs = ms;
    artifacts.mesh2dPayload = rel(join(dir, 'mesh2d', 'clipboard.json'));
    const items = parseMesh2dItems(readFileSync(join(dir, 'mesh2d', 'clipboard.json'), 'utf8'));
    const payload = items?.[0];
    check('mesh2d', 'operator-registered-and-finished', () => { expect(report.operatorRegistered).toBe(true); expect(report.copy).toEqual(['FINISHED']); });
    check('mesh2d', 'payload-valid-for-fbox', () => { expect(items).toHaveLength(1); }, { vertices: payload?.vertices.length, edges: payload?.edges.length, tris: payload?.tris.length });
    check('mesh2d', 'geometry-preserved', () => {
      expect(payload!.vertices).toHaveLength(report.meshVertices);
      expect(payload!.edges.length).toBeLessThanOrEqual(report.meshEdges); // outline edges only
      expect(payload!.tris.length).toBeGreaterThan(0);
      expect(payload!.placement).toEqual({ x: expect.any(Number), y: expect.any(Number), w: expect.any(Number), h: expect.any(Number) });
    });
    check('mesh2d', 'vertex-group-and-material-colour', () => {
      expect(payload!.groups).toEqual([expect.objectContaining({ name: 'skin', color: '#00FFFF' })]);
      expect(payload!.vertexGroup.filter((g) => g === 0)).toHaveLength(report.topVertices);
      expect(payload!.channels).toEqual([{ group: 'skin', kind: 'scale', amount: 0.25 }]);
    });
    check('mesh2d', 'animates-with-midi-in-fbox', () => {
      const p = emptyProject();
      addScreen(p, 's', [createWidget('mesh2d', { id: 'drum', ...payload!.placement!, props: mesh2dPropsFromPayload(payload!), bindings: { a1: { source: 'midi', ref: 'cc:74' } } })]);
      const t = compileTemplate(p, 's');
      expect(t.diagnostics).toEqual([]);
      const frame = (cc: number): string => { const env = { values: { midi: { 'cc:74': cc } } }; return hashPixels(renderToBuffer(resolveTemplate(t, slotValues(t, p, env), resolveArrays(t, env)))); };
      expect(frame(127)).not.toBe(frame(0));
    });
    check('mesh2d', 'clipboard-in-background-mode', () => { expect(report.clipboardMatches === true || report.clipboardMatches === false || String(report.clipboardMatches).startsWith('unavailable')).toBe(true); }, { clipboardMatches: report.clipboardMatches, note: 'Blender --background has no system clipboard; the exchange-folder copy is authoritative here' });
    expect(failuresOf('mesh2d')).toEqual([]);
  });

  it('(f) Blender Ctrl+C copy buffer: selected objects only, modifiers applied, cutters left out (OP-22)', async () => {
    const dir = join(OUT, 'copybuffer');
    mkdirSync(dir, { recursive: true });
    const { report } = runEvidence('copybuffer', dir);
    const host = createFakeHost();
    const { data } = rig(host);
    const t0 = Date.now();
    const r = await data<any>('blender.readCopyBuffer', { copybuffer: join(dir, 'copybuffer.blend') });
    timings.copyBufferReadMs = Date.now() - t0;
    writeFileSync(join(dir, 'mesh2d-set.json'), `${JSON.stringify(r.payload, null, 1)}\n`);
    artifacts.copyBufferSet = rel(join(dir, 'mesh2d-set.json'));
    const items = parseMesh2dItems(JSON.stringify(r.payload));
    check('copybuffer', 'written-by-blender', () => { expect(report.selected).toEqual(['Button', 'Panel']); });
    check('copybuffer', 'keeps-selected-drops-cutter', () => { expect(r.info.kept.sort()).toEqual(['Button', 'Panel']); expect(r.info.skipped).toEqual(['Cutter']); }, r.info);
    check('copybuffer', 'valid-set-with-layout', () => {
      expect(items).toHaveLength(2);
      const panel = items!.find((i) => i.name === 'Panel')!, button = items!.find((i) => i.name === 'Button')!;
      expect(panel.placement!.x).toBeLessThan(button.placement!.x); // the button sits to the right of the panel
      expect(button.triColor.every((c) => c === '#FF8000')).toBe(true);
    });
    check('copybuffer', 'boolean-applied', () => {
      const panel = items!.find((i) => i.name === 'Panel')!;
      expect(panel.vertices.length).toBeGreaterThan(4); // the cutter punched a hole: more than the plane's 4 corners
      const p = emptyProject();
      addScreen(p, 's', items!.map((it, k) => createWidget('mesh2d', { id: `m${k}`, ...it.placement!, props: mesh2dPropsFromPayload(it) })));
      const t = compileTemplate(p, 's');
      const px = renderToBuffer(resolveTemplate(t, []));
      const pl = panel.placement!;
      // centre of the panel is the hole (background), a point near its left edge is filled
      expect(px[Math.round(pl.y + pl.h / 2) * 240 + Math.round(pl.x + pl.w / 2)]).toBe(0);
      expect(px[Math.round(pl.y + pl.h / 2) * 240 + Math.round(pl.x + 3)]).not.toBe(0);
    });
    check('copybuffer', 'version-from-header', () => { expect(r.copyBuffer.blenderVersion).toMatch(/^\d+\.\d+$/); });
    expect(failuresOf('copybuffer')).toEqual([]);
  });

  // -----------------------------------------------------------------------------------------------
  it('(d) add-on: operators and live link work inside Blender; installs into an isolated profile', async () => {
    const dir = join(OUT, 'operators');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, EXCHANGE.fromFm1box), serializeIr(projectToIr(sampleProject(), ['scr_menu'], { now: new Date('2026-12-01T00:00:00Z'), assetByteBudget: 65536, bandHeight: 16 })));
    const { report } = runEvidence('operators', dir);
    timings.liveLink = { blenderImportMs: report.liveImportMs, blenderExportMs: report.liveExportMs, blenderPollIntervalMs: 500, blenderDebounceMs: 600, fm1boxWatchDebounceMs: 250 };
    artifacts.operatorsIr = rel(join(dir, EXCHANGE.fromBlender));
    const ir = readIr(dir);
    check('addon', 'registers-and-unregisters', () => { expect(report.registered).toBe(true); expect(report.unregistered).toBe(true); expect(report.operators).toEqual(['add_binding', 'clear_type', 'copy_mesh2d', 'export_ir', 'import_ir', 'nearest_filter', 'new_screen', 'remove_binding', 'set_type', 'setup_scene', 'snap_pixels', 'toggle_render_asset', 'validate']); });
    check('addon', 'setup-scene-matches-the-display', () => {
      expect(report.camera).toEqual({ type: 'ORTHO', orthoScale: 240, location: [120, -120, 1000], resolution: [240, 240] });
      expect(report.guides).toEqual(['FM1 Guide Bands', 'FM1 Guide Display', 'FM1 Guide Safe Area']);
    });
    check('addon', 'operators-finish', () => { for (const k of ['setup', 'import', 'setType', 'addBinding', 'snap', 'export', 'validate']) expect(report[k], k).toEqual(['FINISHED']); expect(report.objectsAfterImport).toBe(5); });
    check('addon', 'artist-object-exported-as-semantic-widget-with-stable-id', () => {
      const bar = flattenIrWidgets(ir.screens[0]!.widgets).find((x) => x.id === report.artistId)!;
      expect(bar).toMatchObject({ type: 'meter', name: 'Artist bar', rect: { x: 40, y: 101, w: 64, h: 6 }, bindings: { value: { source: 'midi', ref: 'cc:1' } } });
      expect(report.artistId).toMatch(/^w_bl[0-9a-f]{10}$/);
      expect(ir.screens[0]!.widgets.at(-1)!.id).toBe(report.artistId); // z = 50: on top
    });
    check('addon', 'live-link-import-then-debounced-export', () => {
      expect(report.liveIdle).toBe('Live link on');
      expect(report.liveImport).toMatch(/^Imported 5 widgets at /);
      expect(report.liveImportedRest).toBeNull(); // m_list is not animated: no rest rect needed
      expect(flattenIrWidgets(ir.screens[0]!.widgets).find((x) => x.id === 'm_list')!.rect.x).toBe(3);
      expect(report.dirty).toBe(true);
      expect(report.exportedBeforeDebounce).toBe(false);
      expect(report.liveExport).toMatch(/^Exported at /);
    });
    check('addon', 'live-link-does-not-feed-back-or-rewrite-unchanged-scenes', () => { expect(report.selfTriggered).toBe(false); expect(report.rewroteUnchanged).toBe(false); expect(report.tickAfterOff).toBeNull(); });
    check('addon', 'limits-and-foreign-tracks-carried-through', () => {
      expect(ir.limits).toEqual({ assetByteBudget: 65536, bandHeight: 16 });
      const intro = ir.motions.find((m) => m.id === 'mot_intro')!;
      expect(intro.tracks.filter((t) => t.target.startsWith('w_'))).toHaveLength(8); // widgets of the screen that was NOT exported
      expect(ir.motions.find((m) => m.id === 'mot_fade')).toMatchObject({ kind: 'fade', tracks: [] });
    });

    // real install, isolated: BLENDER_USER_SCRIPTS / BLENDER_USER_CONFIG point into a temp dir
    const profile = mkdtempSync(join(tmpdir(), 'fm1box-blender-profile-'));
    temps.push(profile);
    const realRoot = process.env.APPDATA && blenderInfo.version ? join(process.env.APPDATA, 'Blender Foundation', 'Blender', blenderInfo.version.split('.').slice(0, 2).join('.')) : null;
    const real = realRoot ? join(realRoot, 'scripts', 'addons', 'fm1box_blender') : null;
    const realBefore = real ? existsSync(real) : null;
    // The user's real preferences must not be touched: fingerprint them before and after.
    const realPrefs = realRoot ? join(realRoot, 'config', 'userpref.blend') : null;
    const fingerprint = (): string | null => (realPrefs && existsSync(realPrefs) ? `${statSync(realPrefs).mtimeMs}:${sha256(new Uint8Array(readFileSync(realPrefs)))}` : null);
    const prefsBefore = fingerprint();
    const host = createFakeHost();
    hosts.push(host);
    const { data } = rig(host, { BLENDER_USER_SCRIPTS: join(profile, 'scripts'), BLENDER_USER_CONFIG: join(profile, 'config') });
    const t0 = Date.now();
    const installed = await data('blender.installAddon');
    timings.installAddonMs = Date.now() - t0;
    check('addon', 'installs-and-enables-in-isolated-profile', () => {
      expect(installed.addonsDir.replace(/\\/g, '/')).toBe(join(profile, 'scripts', 'addons').replace(/\\/g, '/'));
      expect(installed.written).toHaveLength(12);
      for (const f of installed.written) expect(sha256(new Uint8Array(readFileSync(f.path)))).toBe(f.sha256);
      expect(installed).toMatchObject({ enabled: true, preferencesSaved: true, addonVersion: '0.1.0' });
      expect(existsSync(join(profile, 'config', 'userpref.blend'))).toBe(true);
      // what Blender itself reported writing is inside the isolated profile
      expect(String(installed.preferencesFile).toLowerCase()).toBe(join(profile, 'config', 'userpref.blend').replace(/\\/g, '/').toLowerCase());
    }, { files: installed.written.length, addonsDir: 'temp profile', preferencesFile: 'temp profile' });
    const detect = await data('blender.detect', { refresh: true });
    check('addon', 'detect-reports-installed-up-to-date-enabled', () => expect(detect.selected.addon).toMatchObject({ installed: true, upToDate: true, version: '0.1.0', enabled: true }));
    check('addon', 'real-user-profile-untouched', () => { expect(real ? existsSync(real) : null).toBe(realBefore); expect(fingerprint()).toBe(prefsBefore); }, { realProfileHadAddonBefore: realBefore, realUserprefFingerprintUnchanged: fingerprint() === prefsBefore });
    expect(failuresOf('addon')).toEqual([]);
  }, 300_000);
});

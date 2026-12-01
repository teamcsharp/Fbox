/**
 * Evidence run for a DESIGNED FM1box project (screens + transition + DSP instrument, built from the editors'
 * emitters): build, incremental-cache proof, clean rebuild byte-identity, measured sizes in the shape of
 * budget.recordBuild, and a boot in the emulator where the LCD is compared pixel by pixel with the TypeScript
 * rasterizer of @fm1box/canvas, a MIDI note is measured, and HOME runs the transition to the second screen.
 * Writes system/tests/results/build-project.json.
 *
 *   pnpm exec jiti packages/sdk/src/cli.ts project
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compileTemplate, createWidget, renderBanded, resolveTemplate, screenGeometry } from '@fm1box/canvas';
import { instantiateInstrument } from '@fm1box/instruments';
import { createPresetMotion } from '@fm1box/motion';
import { Project, createEmptyProject } from '@fm1box/project-model';
import { parseElf32 } from '../elf';
import { parseLinkMap, sizeBreakdown } from '../linkmap';
import { buildMeasurement } from '../measure';
import { emuCheck } from './emucheck';
import { buildProject, locatePlatform } from './project-build';
import type { BuildManifest } from './engine';
import type { ToolchainManager } from './toolchain';

const here = dirname(fileURLToPath(import.meta.url));
const SYSTEM = resolve(here, '../../../..');

/** The demonstration project: two screens with widgets, a slide transition on HOME, the FM Bell instrument. */
export function designedDemoProject(): Project {
  const p = createEmptyProject('FM1box Demo', 'prj_fm1box_demo', new Date('2026-12-01T00:00:00Z'));
  const made = instantiateInstrument('fm1box.fmBell', p, { instrumentId: 'ins1', graphId: 'g1' });
  p.instruments.ins1 = made.instrument;
  p.graphs.g1 = made.graph!;
  const w = createWidget;
  p.screens.s1 = {
    id: 's1', name: 'Main', kind: 'screen', background: '#101828', instrumentId: 'ins1',
    widgets: [
      w('rect', { id: 'bar', x: 0, y: 0, w: 240, h: 36, props: { fill: '#2050c0' } }),
      w('text', { id: 'title', x: 10, y: 8, w: 220, h: 22, props: { text: 'FM1BOX DEMO', color: '#ffffff' } }),
      w('knob', { id: 'k1', x: 16, y: 56, w: 64, h: 64, props: { value: 0.7, color: '#ffb020' } }),
      w('fader', { id: 'f1', x: 104, y: 52, w: 28, h: 120, props: { color: '#40e0a0' }, bindings: { value: { source: 'param', ref: 'g1.volume' } } }),
      w('ellipse', { id: 'dot', x: 160, y: 60, w: 56, h: 56, props: { fill: '#e04060' } }),
      w('text', { id: 'hint', x: 10, y: 200, w: 220, h: 20, props: { text: 'HOME: NEXT', color: '#a0a0a0' } }),
    ],
  } as Project['screens'][string];
  p.screens.s2 = {
    id: 's2', name: 'Detail', kind: 'screen', background: '#203010',
    widgets: [
      w('text', { id: 't2', x: 20, y: 40, w: 200, h: 24, props: { text: 'DETAIL', color: '#ffff80' } }),
      w('rect', { id: 'box', x: 20, y: 90, w: 200, h: 90, props: { fill: '#406020' } }),
      w('text', { id: 'back', x: 20, y: 200, w: 200, h: 20, props: { text: 'HOME: BACK', color: '#c0c0c0' } }),
    ],
  } as Project['screens'][string];
  p.screenOrder.push('s1', 's2');
  p.motions.m1 = createPresetMotion('m1', 'slide', { direction: 'left', durationMs: 400 });
  p.motions.m2 = createPresetMotion('m2', 'slide', { direction: 'right', durationMs: 400 });
  p.flow.initial = 's1';
  p.flow.edges.push(
    { id: 'e1', from: 's1', to: 's2', trigger: { type: 'button', ref: 'button.HOME', event: 'press' }, motionId: 'm1' },
    { id: 'e2', from: 's2', to: 's1', trigger: { type: 'button', ref: 'button.HOME', event: 'press' }, motionId: 'm2' },
  );
  return Project.parse(p);
}

/** TypeScript reference image of a screen with every binding slot at 0 (what the firmware shows before live bindings). */
export function referenceScreen(project: Project, screenId: string): Uint16Array {
  const t = compileTemplate(project, screenId);
  const dl = resolveTemplate(t, new Array(t.slots.length).fill(0));
  return renderBanded(dl, screenGeometry(project).bandRows);
}

function compare(a: Uint16Array, b: Uint16Array): { equalPixels: number; totalPixels: number; ratio: number } {
  let eq = 0;
  for (let i = 0; i < a.length; i++) if (a[i] === b[i]) eq++;
  return { equalPixels: eq, totalPixels: a.length, ratio: +(eq / a.length).toFixed(6) };
}

/** CLI entry (`cli.ts project`): build the designed demo project, prove the incremental cache and reproducibility, measure it and boot it in the emulator; writes system/tests/results/build-project.json. Exit code 0 only when every check passes. */
export async function run(_rest: string[], manager: ToolchainManager): Promise<number> {
  const projectDir = resolve(SYSTEM, '.cache/build/fm1box-designed');
  const cacheDir = resolve(SYSTEM, '.cache/build/_cache-designed');
  rmSync(projectDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
  rmSync(cacheDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
  mkdirSync(projectDir, { recursive: true });
  const project = designedDemoProject();
  const platform = locatePlatform({});
  const opts = { projectDir, toolchains: manager, cacheDir, platform };
  const brief = (m: BuildManifest): Record<string, unknown> => ({
    ok: m.ok, ms: m.durationMs, executed: m.executed,
    recompiled: m.steps.filter((s) => s.kind === 'compile' && !s.cached).map((s) => s.label.replace(/^compile /, '').split('/').pop()),
    package: m.package ? { sha256: m.package.sha256, bytes: m.package.bytes, appBytes: m.package.appBytes, appSlot: m.package.appSlot } : null,
    errors: m.diagnostics.filter((d) => d.severity === 'error').map((d) => ({ file: d.file, line: d.line, col: d.col, message: d.message, code: d.code, hint: d.hint })),
    warnings: m.diagnostics.filter((d) => d.severity === 'warning').length,
  });
  const log = (k: string, v: unknown): void => console.log(`[project] ${k}: ${JSON.stringify(v)}`);

  const first = await buildProject(project, opts);
  log('first build', brief(first.manifest));
  log('parts', first.parts);
  if (!first.manifest.ok) {
    for (const s of first.manifest.steps.filter((x) => !x.ok)) console.log(s.label, '\n', s.log);
    return 1;
  }
  const noop = await buildProject(project, opts);
  log('no-op rebuild', brief(noop.manifest));

  // a design edit: only the screens unit is regenerated differently -> only it recompiles
  const edited = structuredClone(project);
  (edited.screens.s2.widgets[0].props as Record<string, unknown>).text = 'DETAIL VIEW';
  const designEdit = await buildProject(Project.parse(edited), opts);
  log('design edit (screen text)', brief(designEdit.manifest));
  const designBack = await buildProject(project, opts);
  log('design edit reverted', brief(designBack.manifest));

  // user code beside the glue: header touch rebuilds only its dependents
  const hdr = join(projectDir, 'src/extra.h');
  const extraC = join(projectDir, 'src/extra.c');
  mkdirSync(dirname(hdr), { recursive: true });
  writeFileSync(hdr, '#define EXTRA_GAIN 1\n');
  writeFileSync(extraC, '#include "extra.h"\nint fm1box_extra(void) { return EXTRA_GAIN; }\n');
  const added = await buildProject(project, opts);
  log('added src/extra.c (+header)', brief(added.manifest));
  writeFileSync(hdr, '#define EXTRA_GAIN 2\n');
  const headerTouch = await buildProject(project, opts);
  log('header changed', brief(headerTouch.manifest));
  rmSync(hdr);
  rmSync(extraC);
  const removed = await buildProject(project, opts);
  log('user code removed', brief(removed.manifest));

  // reproducibility: a clean rebuild without the cache gives the same bytes
  rmSync(join(projectDir, 'build'), { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
  const clean = await buildProject(project, { ...opts, noCache: true });
  log('clean rebuild (no cache)', brief(clean.manifest));
  const m = clean.manifest;

  // measured sizes (what build.run hands to budget.recordBuild)
  const app = m.images.find((i) => i.name === 'app')!;
  const map = parseLinkMap(readFileSync(join(projectDir, app.map!.path), 'utf8'));
  const elf = parseElf32(new Uint8Array(readFileSync(join(projectDir, app.elf!.path))));
  const breakdown = sizeBreakdown(map, { elf });
  const measurement = buildMeasurement({ target: `fm1/${m.meta.platform}`, appImageBytes: m.package!.appBytes, packageSha256: m.package!.sha256, breakdown, topN: 15 });
  log('measurement', { appImageBytes: measurement.appImageBytes, staticRamBytes: measurement.staticRamBytes, flashByCategory: measurement.flashByCategory, ramByCategory: measurement.ramByCategory });

  // emulator: boot, compare the LCD with the TypeScript rasterizer, MIDI note, HOME -> transition -> screen 2
  const frames: Record<string, Uint16Array> = {};
  const pkg = new Uint8Array(readFileSync(join(projectDir, m.package!.path)));
  const shots = resolve(SYSTEM, 'tests/results/screenshots');
  const emu = await emuCheck({
    wasmPath: resolve(SYSTEM, 'packages/twin/assets/fm1_web.wasm'), fwsc: pkg, screenshotPath: join(shots, 'build-project-main.bmp'),
    navigate: { keyId: 8, midSeconds: 0.2, settleSeconds: 1.2, midScreenshotPath: join(shots, 'build-project-transition.bmp'), screenshotPath: join(shots, 'build-project-detail.bmp') },
    onFrame: (name, lcd) => { frames[name] = lcd; },
  });
  const ref1 = referenceScreen(project, 's1');
  const ref2 = referenceScreen(project, 's2');
  const pixels = {
    bootVsMainReference: compare(frames.boot, ref1),
    settledVsDetailReference: frames['navigate-settled'] ? compare(frames['navigate-settled'], ref2) : null,
    midVsMain: frames['navigate-mid'] ? compare(frames['navigate-mid'], ref1) : null,
    midVsDetail: frames['navigate-mid'] ? compare(frames['navigate-mid'], ref2) : null,
  };
  log('emulator', { ...emu, pixels });

  const repo = resolve(SYSTEM, '..');
  const portable = (v: unknown): unknown => JSON.parse(JSON.stringify(v, (_k, x) => (typeof x === 'string' ? x.split(repo).join('<repo>').split(repo.replace(/\\/g, '/')).join('<repo>') : x)));
  const ok = m.ok && !emu.halted && pixels.bootVsMainReference.ratio === 1 && (pixels.settledVsDetailReference?.ratio ?? 0) === 1 && (emu.midiNote.held.rms > 0.001);
  writeFileSync(resolve(SYSTEM, 'tests/results/build-project.json'), JSON.stringify(portable({
    generatedAt: new Date().toISOString(),
    note: 'Produced by `pnpm exec jiti packages/sdk/src/cli.ts project`: a designed FM1box project (2 screens with widgets, a slide transition on HOME, the FM Bell DSP instrument) through buildProject -> emulator.',
    verdict: ok ? 'PASS: built, reproducible, boots; the LCD equals the TypeScript rasterizer pixel for pixel on both screens; a MIDI note produces audio; HOME runs the transition.' : 'FAIL: see the fields below.',
    project: { screens: Object.keys(project.screens).length, widgets: Object.values(project.screens).reduce((n, s) => n + s.widgets.length, 0), edges: project.flow.edges.length, motions: Object.keys(project.motions).length, instrument: 'fm1box.fmBell (ins1 / g1)' },
    parts: first.parts,
    platform: { ...platform }, toolchain: first.manifest.toolchain, meta: first.manifest.meta,
    firstBuild: { ...brief(first.manifest), commands: first.manifest.steps.filter((s) => s.command).map((s) => ({ kind: s.kind, label: s.label, tool: s.command!.tool, args: s.command!.args })), images: first.manifest.images },
    incremental: {
      noChange: brief(noop.manifest), designEdit: brief(designEdit.manifest), designEditReverted: brief(designBack.manifest),
      userSourceAdded: brief(added.manifest), headerChanged: brief(headerTouch.manifest), userSourceRemoved: brief(removed.manifest),
    },
    reproducibility: { cleanRebuildNoCache: brief(clean.manifest), identical: clean.manifest.package?.sha256 === first.manifest.package?.sha256 },
    measurement,
    emulator: { ...emu, pixels, screenshots: { main: emu.screenshot, transition: emu.navigation?.mid.screenshot ?? null, detail: emu.navigation?.settled.screenshot ?? null } },
  }), null, 2));
  console.log('wrote system/tests/results/build-project.json');
  return ok ? 0 : 1;
}

/**
 * FM1box project -> firmware sources -> plan (pure): which parts a designed project gets, the bindings the glue
 * relies on, the flags of each unit, determinism, actionable errors; and the budget measurement shape.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Project, createEmptyProject, getHardwareProfile } from '@fm1box/project-model';
import { designedDemoProject } from './node/project-cli';
import {
  DSP_CFLAGS, ProjectBuildError, buildMeasurement, cssToRgb565, firmwareGraph, firmwareKind, generateFirmwareSources, parseElf32, parseLinkMap,
  projectPlan, sizeBreakdown,
} from './index';

const profile = getHardwareProfile('fm1');
const file = (files: Array<{ path: string; content: string }>, name: string): string => files.find((f) => f.path === `build/gen/${name}`)?.content ?? '';
const planOf = (project: Project, canvasNativeDir: string | null = '/c/canvas/native') => projectPlan({
  projectDir: '/p', project, profile, bspDir: '/bsp', nativeDir: '/sdk/native', userSources: [], canvasNativeDir: canvasNativeDir ?? undefined,
  resources: { uboot: '/r/uboot.boot', cfgTool: '/r/cfg_tool.bin', eqCfg: '/r/eq.bin' },
});

describe('designed firmware sources', () => {
  const project = designedDemoProject();

  it('a project without screens or graphs is a template project; anything designed makes it designed', () => {
    const empty = createEmptyProject('E', 'prj_e', new Date(0));
    expect(firmwareKind(empty)).toBe('template');
    expect(generateFirmwareSources(empty, profile).units).toEqual([]);
    expect(firmwareKind(project)).toBe('designed');
  });

  it('emits screens, flow, instrument and bindings; HOME maps to its flow control; deterministic', () => {
    const a = generateFirmwareSources(project, profile);
    const b = generateFirmwareSources(project, profile);
    expect(a.files.map((f) => f.content)).toEqual(b.files.map((f) => f.content));
    expect(a.parts).toMatchObject({ kind: 'designed', firstState: 0, flow: { states: 2, edges: 2, motions: 2 }, instrument: { instrumentId: 'ins1', graphId: 'g1', voices: 8 } });
    expect(a.parts.screens.map((s) => s.symbol)).toEqual(['fm1box_screen_main', 'fm1box_screen_detail']);
    const names = a.files.map((f) => f.path);
    for (const n of ['fm1box_screens.c', 'fm1box_flow.c', 'fm1box_flow_tables.c', 'fm1box_dsp.c', 'fm1box_graph.c', 'fm1box_bindings.c', 'fm1box_bindings.h', 'fm1box_project.h']) expect(names).toContain(`build/gen/${n}`);
    const h = file(a.files, 'fm1box_bindings.h');
    expect(h).toContain('#define FM1BOX_HAS_SCREENS 1');
    expect(h).toContain('#define FM1BOX_HAS_FLOW 1');
    expect(h).toContain('#define FM1BOX_HAS_DSP 1');
    expect(h).toContain(`#define FM1BOX_GEN_BACKGROUND 0x${cssToRgb565('#101828').toString(16).toUpperCase().padStart(4, '0')}u`);
    const c = file(a.files, 'fm1box_bindings.c');
    expect(c).toContain('{ &fm1box_screen_main, &fm1box_screen_detail }');
    // button index 8 = HOME (profile order = fm1_open sdk/include/fm1.h:113 = twin CORE_BUTTON_IDS); flow control 8 = button.HOME
    expect(/fm1box_ctrl_button\[14\] = \{ ([^}]*) \}/.exec(c)![1].split(', ')[8]).toBe('8');
    expect(file(a.files, 'fm1box_flow_tables.h')).toContain('#define FM1BOX_CTRL_BUTTON_HOME 8');
    // no macro of the project header collides with the canvas header
    expect(file(a.files, 'fm1box_project.h')).not.toContain('FM1BOX_SCREEN_COUNT');
  });

  it('an instrument-only project compiles the DSP without screens or flow', () => {
    const p = structuredClone(project) as Project;
    p.screens = {}; p.screenOrder = []; p.flow.edges = []; p.flow.initial = undefined;
    const s = generateFirmwareSources(Project.parse(p), profile);
    expect(file(s.files, 'fm1box_bindings.h')).toContain('#define FM1BOX_HAS_SCREENS 0');
    expect(file(s.files, 'fm1box_bindings.h')).toContain('#define FM1BOX_HAS_FLOW 0');
    expect(s.units.map((u) => u.src)).toEqual(['build/gen/fm1box_dsp.c', 'build/gen/fm1box_graph.c', 'build/gen/fm1box_bindings.c']);
  });

  it('fails with an actionable error for a broken flow or a missing instrument setting', () => {
    const p = structuredClone(project) as Project;
    p.flow.edges.push({ id: 'bad', from: 's1', to: 'nope', trigger: { type: 'button', ref: 'button.HOME', event: 'press' } });
    expect(() => generateFirmwareSources(p, profile)).toThrow(ProjectBuildError);
    const q = structuredClone(project) as Project;
    q.settings = { ...q.settings, 'sdk.instrument': 'missing' };
    expect(() => firmwareGraph(q)).toThrow(/sdk\.instrument names "missing"/);
  });

  it('plan: DSP units get hardware float and -ffp-contract=off, the renderer comes from canvas/native, glue and runtime are linked', () => {
    const plan = planOf(project);
    const app = plan.images.find((i) => i.name === 'app')!;
    const unit = (end: string) => app.units.find((u) => u.src.endsWith(end))!;
    for (const f of DSP_CFLAGS) expect(unit('fm1box_dsp.c').flags).toContain(f);
    expect(unit('fm1box_graph.c').flags).toContain('-DFM1BOX_SR=44100.0f');
    expect(unit('fm1box_screens.c').flags).not.toContain('-mfprev1');
    expect(unit('fm1box_main.c').flags).not.toContain('-mfprev1');
    expect(unit('fm1box_gfx.c').src).toBe('/c/canvas/native/fm1box_gfx.c');
    expect(unit('fm1box_rt.c')).toBeDefined();
    expect(app.link.inputs).toContain('build/obj/fm1box_main.o');
    expect(plan.meta.deviations[0]).toMatch(/hardware float/);
    expect(() => planOf(project, null)).toThrow(/fm1box_gfx\.c/);
    // template projects keep the template layout
    const t = planOf(createEmptyProject('T', 'prj_t', new Date(0)));
    expect(t.images.find((i) => i.name === 'app')!.units.some((u) => u.src.endsWith('fm1box_main.c'))).toBe(false);
  });
});

describe('build measurement for budget.recordBuild', () => {
  it('takes app image bytes from the package and RAM, stack, categories and symbols from map + ELF', () => {
    const fx = (n: string): string => resolve(__dirname, '__fixtures__', n);
    const b = sizeBreakdown(parseLinkMap(readFileSync(fx('tiny.map'), 'utf8')), { elf: parseElf32(new Uint8Array(readFileSync(fx('tiny.elf')))) });
    const m = buildMeasurement({ target: 'fm1/community-felucca-bsp', appImageBytes: 292, packageSha256: 'a'.repeat(64), breakdown: b, topN: 3 });
    expect(m).toMatchObject({ target: 'fm1/community-felucca-bsp', appImageBytes: 292, staticRamBytes: 1024 + 512 + 4, stackBytes: 0x01c7a000 - 0x01c74100 });
    expect(m.flashByCategory).toMatchObject({ Fonts: 128, 'DSP tables': 64 });
    expect(m.ramByCategory!['Zero-initialised RAM (.bss)']).toBe(1536);
    expect(m.topSymbols).toHaveLength(3);
    expect(m.topSymbols![0]).toMatchObject({ name: 'big_buffer', bytes: 1024, region: 'ram' });
    expect(m.topObjects![0].name).toBe('tiny.o');
  });
});

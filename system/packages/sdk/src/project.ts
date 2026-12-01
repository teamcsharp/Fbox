/**
 * FM1box project -> firmware sources -> build plan (pure).
 *
 * Target platform: the community platform felucca-bsp (hugelton/felucca-bsp, MPL-2.0) on the M-VAVE FM-1.
 * Chosen because it is what was proven to build, package, reproduce and boot (system/tests/results/
 * build-reference.json), every linked file is source under a file-level copyleft that leaves the application's
 * licence free, and its app slot has room: the official FM1 Open app + closed engine fills its 453,921-byte
 * limit to within 345 bytes. See docs/discovery/build-feasibility.md.
 *
 * Layers of a generated firmware
 *   chip/, boards/fm1/        felucca-bsp, unchanged (MPL-2.0)
 *   fm1box_hal_fm1.c          platform adapter (MPL-2.0) — the only unit that includes the BSP
 *   fm1box_app.h              the application interface (MIT)
 *   build/gen/*               generated from the project document (this file)
 *   src/*.c                   the application: user / agent code, and (TODO) code emitted by the editors
 */
import type { HardwareProfile, Project } from '@fm1box/project-model';
import { FM1 } from './fwpack';
import { COMMUNITY_CFLAGS, bspLoaderImage, type BuildPlan, type CompileUnit } from './plan';

/** felucca-bsp revision the adapter is written against (the commit proven in the reference build). */
export const FELUCCA_BSP_COMMIT = '1469240242ff4bd7a5d8b0fe4ea910cb3c894daa';

export interface ProjectBuildSettings {
  /** Package identity = what the installer sees (FELUCCA_ID). */
  identity: string;
  usbProduct: string;
  titleColor: number;
  accentColor: number;
}

export class ProjectBuildError extends Error {
  constructor(readonly code: string, message: string, readonly hint?: string) {
    super(message);
    this.name = 'ProjectBuildError';
  }
}

const num = (v: unknown, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) ? v & 0xffff : fallback);

/** Build settings live in `project.settings` under `sdk.*`; absent values get defaults. */
export function projectBuildSettings(project: Project): ProjectBuildSettings {
  const s = project.settings ?? {};
  const identity = typeof s['sdk.identity'] === 'string' ? (s['sdk.identity'] as string) : 'FM-1_7300';
  if (!/^[\x20-\x7e]{1,20}$/.test(identity) || /["\\]/.test(identity)) {
    throw new ProjectBuildError('bad_identity', `Package identity "${identity}" is not valid.`, 'Use 1-20 printable ASCII characters without quotes or backslashes, e.g. "FM-1_7300" (settings key sdk.identity).');
  }
  const usb = (typeof s['sdk.usbProduct'] === 'string' ? (s['sdk.usbProduct'] as string) : project.name).replace(/[^\x20-\x7e]/g, '?').replace(/["\\]/g, '').slice(0, 30) || 'FM1box';
  return { identity, usbProduct: usb, titleColor: num(s['sdk.titleColor'], 0x39c7), accentColor: num(s['sdk.accentColor'], 0x07ff) };
}

// ---------------------------------------------------------------------------------------------
// Generated sources
// ---------------------------------------------------------------------------------------------

/** 5x7 glyphs, rows top to bottom; emitted column-major (bit n = row n) for the template's text drawing. */
const FONT: Record<string, string[]> = {
  ' ': ['.....', '.....', '.....', '.....', '.....', '.....', '.....'],
  '0': ['.###.', '#...#', '#..##', '#.#.#', '##..#', '#...#', '.###.'], '1': ['..#..', '.##..', '..#..', '..#..', '..#..', '..#..', '.###.'],
  '2': ['.###.', '#...#', '....#', '...#.', '..#..', '.#...', '#####'], '3': ['#####', '...#.', '..#..', '...#.', '....#', '#...#', '.###.'],
  '4': ['...#.', '..##.', '.#.#.', '#..#.', '#####', '...#.', '...#.'], '5': ['#####', '#....', '####.', '....#', '....#', '#...#', '.###.'],
  '6': ['..##.', '.#...', '#....', '####.', '#...#', '#...#', '.###.'], '7': ['#####', '....#', '...#.', '..#..', '.#...', '.#...', '.#...'],
  '8': ['.###.', '#...#', '#...#', '.###.', '#...#', '#...#', '.###.'], '9': ['.###.', '#...#', '#...#', '.####', '....#', '...#.', '.##..'],
  A: ['.###.', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'], B: ['####.', '#...#', '#...#', '####.', '#...#', '#...#', '####.'],
  C: ['.###.', '#...#', '#....', '#....', '#....', '#...#', '.###.'], D: ['###..', '#..#.', '#...#', '#...#', '#...#', '#..#.', '###..'],
  E: ['#####', '#....', '#....', '####.', '#....', '#....', '#####'], F: ['#####', '#....', '#....', '####.', '#....', '#....', '#....'],
  G: ['.###.', '#...#', '#....', '#.###', '#...#', '#...#', '.####'], H: ['#...#', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
  I: ['.###.', '..#..', '..#..', '..#..', '..#..', '..#..', '.###.'], J: ['..###', '...#.', '...#.', '...#.', '...#.', '#..#.', '.##..'],
  K: ['#...#', '#..#.', '#.#..', '##...', '#.#..', '#..#.', '#...#'], L: ['#....', '#....', '#....', '#....', '#....', '#....', '#####'],
  M: ['#...#', '##.##', '#.#.#', '#.#.#', '#...#', '#...#', '#...#'], N: ['#...#', '#...#', '##..#', '#.#.#', '#..##', '#...#', '#...#'],
  O: ['.###.', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'], P: ['####.', '#...#', '#...#', '####.', '#....', '#....', '#....'],
  Q: ['.###.', '#...#', '#...#', '#...#', '#.#.#', '#..#.', '.##.#'], R: ['####.', '#...#', '#...#', '####.', '#.#..', '#..#.', '#...#'],
  S: ['.####', '#....', '#....', '.###.', '....#', '....#', '####.'], T: ['#####', '..#..', '..#..', '..#..', '..#..', '..#..', '..#..'],
  U: ['#...#', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'], V: ['#...#', '#...#', '#...#', '#...#', '#...#', '.#.#.', '..#..'],
  W: ['#...#', '#...#', '#...#', '#.#.#', '#.#.#', '#.#.#', '.#.#.'], X: ['#...#', '#...#', '.#.#.', '..#..', '.#.#.', '#...#', '#...#'],
  Y: ['#...#', '#...#', '#...#', '.#.#.', '..#..', '..#..', '..#..'], Z: ['#####', '....#', '...#.', '..#..', '.#...', '#....', '#####'],
  '-': ['.....', '.....', '.....', '#####', '.....', '.....', '.....'], '+': ['.....', '..#..', '..#..', '#####', '..#..', '..#..', '.....'],
  '.': ['.....', '.....', '.....', '.....', '.....', '.##..', '.##..'], ':': ['.....', '.##..', '.##..', '.....', '.##..', '.##..', '.....'],
  '/': ['.....', '....#', '...#.', '..#..', '.#...', '#....', '.....'], _: ['.....', '.....', '.....', '.....', '.....', '.....', '#####'],
  '!': ['..#..', '..#..', '..#..', '..#..', '..#..', '.....', '..#..'], '?': ['.###.', '#...#', '....#', '...#.', '..#..', '.....', '..#..'],
  '#': ['.#.#.', '.#.#.', '#####', '.#.#.', '#####', '.#.#.', '.#.#.'],
};

function glyphColumns(rows: string[]): number[] {
  const cols: number[] = [];
  for (let c = 0; c < 5; c++) {
    let v = 0;
    for (let r = 0; r < 7; r++) if (rows[r][c] === '#') v |= 1 << r;
    cols.push(v);
  }
  return cols;
}

const cString = (s: string): string => s.replace(/[^\x20-\x7e]/g, '?').replace(/["\\]/g, '');
const hex4 = (n: number): string => '0x' + (n & 0xffff).toString(16).toUpperCase().padStart(4, '0');

export interface GeneratedFile { path: string; content: string }

/**
 * Sources generated from the project document. Deterministic: the same project and hardware profile give
 * byte-identical files (they are inputs of a reproducible build).
 */
export function generateProjectSources(project: Project, profile: HardwareProfile): GeneratedFile[] {
  const st = projectBuildSettings(project);
  const rate = profile.audio.sampleRate.value;
  if (rate === null) throw new ProjectBuildError('unknown_sample_rate', `The hardware profile "${profile.name}" does not establish the audio sample rate.`, 'The phase-increment table cannot be generated without it.');
  const name = cString(project.name).toUpperCase().slice(0, 18) || 'UNTITLED';
  const head = '/* Generated by FM1box from the project document. Do not edit: changes are overwritten by the next build. */\n';
  const projectH = `${head}#ifndef FM1BOX_PROJECT_H
#define FM1BOX_PROJECT_H
#define FM1BOX_PROJECT_ID "${cString(project.id)}"
#define FM1BOX_PROJECT_NAME "${name}"
#define FM1BOX_IDENTITY "${st.identity}"
#define FM1BOX_USB_PRODUCT "${st.usbProduct}"
#define FM1BOX_SAMPLE_RATE ${rate}u
#define FM1BOX_COLOR_TITLE ${hex4(st.titleColor)}u
#define FM1BOX_COLOR_ACCENT ${hex4(st.accentColor)}u
#define FM1BOX_SCREEN_COUNT ${Object.keys(project.screens).length}u
#define FM1BOX_INSTRUMENT_COUNT ${Object.keys(project.instruments).length}u
#endif
`;
  // ---- tables ----
  const sine: number[] = [];
  for (let i = 0; i < 256; i++) sine.push(Math.round(Math.sin((2 * Math.PI * i) / 256) * 32767));
  const inc: number[] = [];
  for (let n = 0; n < 128; n++) inc.push(Math.round(((440 * 2 ** ((n - 69) / 12)) / rate) * 4294967296) >>> 0);
  const glyphs: number[][] = [];
  for (let c = 32; c < 96; c++) glyphs.push(glyphColumns(FONT[String.fromCharCode(c)] ?? FONT[' ']));
  const rows = (v: number[], per: number, fmt: (n: number) => string): string => {
    const out: string[] = [];
    for (let i = 0; i < v.length; i += per) out.push('    ' + v.slice(i, i + per).map(fmt).join(', '));
    return out.join(',\n');
  };
  const tablesH = `${head}#ifndef FM1BOX_TABLES_H
#define FM1BOX_TABLES_H
#include <stdint.h>
/* One sine period, 256 steps, Q15. */
extern const int16_t fm1box_sine[256];
/* Phase increment per sample (2^32 = one period) for MIDI notes 0..127 at FM1BOX_SAMPLE_RATE. */
extern const uint32_t fm1box_phase_inc[128];
/* 5x7 font, ASCII 32..95, five column bytes per glyph (bit n = row n from the top). */
extern const uint8_t fm1box_font5x7[64][5];
static inline const uint8_t *fm1box_glyph(char c)
{
    uint32_t u = (uint8_t)c;
    if (u >= 'a' && u <= 'z') u -= 32u;
    if (u < 32u || u > 95u) u = 32u;
    return fm1box_font5x7[u - 32u];
}
#endif
`;
  const tablesC = `${head}#include "fm1box_tables.h"
const int16_t fm1box_sine[256] = {
${rows(sine, 12, (n) => String(n))}
};
const uint32_t fm1box_phase_inc[128] = {
${rows(inc, 6, (n) => '0x' + n.toString(16).toUpperCase().padStart(8, '0') + 'u')}
};
const uint8_t fm1box_font5x7[64][5] = {
${glyphs.map((g) => '    {' + g.map((n) => '0x' + n.toString(16).toUpperCase().padStart(2, '0')).join(', ') + '}').join(',\n')}
};
`;
  // TODO(integration pass, scheduled by the PM): append the editors' emitted sources here once their emitters are final:
  //   @fm1box/canvas       emitScreenC(project, screenId) -> { files: GeneratedFile[] }   + native/fm1box_gfx.[ch]
  //                        expected entry points: void fm1box_gfx_render_band(uint32_t screen, uint32_t y0, uint32_t rows, uint16_t *band);
  //   @fm1box/motion       emitFlowC(project)            -> { files: GeneratedFile[] }   + native/fm1box_flow.[ch]
  //                        expected entry points: void fm1box_flow_event(uint32_t event, int32_t value); uint32_t fm1box_flow_screen(void);
  //   @fm1box/instruments  emitGraphC(project, graphId)  -> { files: GeneratedFile[] }   + native/fm1box_dsp.[ch]
  //                        expected entry points: void fm1box_dsp_render(int32_t *out, uint32_t frames); void fm1box_dsp_note(uint8_t note, uint8_t velocity);
  // Each returns files placed under build/gen/ and compiled as their own units; a generated src-less project
  // then gets an app.c that forwards fm1box_app_* to those entry points instead of the template instrument.
  return [
    { path: 'build/gen/fm1box_project.h', content: projectH },
    { path: 'build/gen/fm1box_tables.h', content: tablesH },
    { path: 'build/gen/fm1box_tables.c', content: tablesC },
  ];
}

// ---------------------------------------------------------------------------------------------
// Plan
// ---------------------------------------------------------------------------------------------

export interface ProjectPlanOptions {
  /** Absolute project directory (the plan's working directory). */
  projectDir: string;
  project: Project;
  profile: HardwareProfile;
  /** Absolute path of the felucca-bsp tree (chip/, boards/fm1/, loader/). */
  bspDir: string;
  /** Absolute path of packages/sdk/native (adapter, interface header, linker script). */
  nativeDir: string;
  /** Application sources relative to the project directory (`src/**.c`, `src/**.S`), sorted. */
  userSources: string[];
  resources: { uboot: string; cfgTool: string; eqCfg: string };
  toolchainId?: string;
}

const fwd = (p: string): string => p.replace(/\\/g, '/');

export function objectNameFor(source: string): string {
  return 'build/obj/' + fwd(source).replace(/^src\//, '').replace(/[^A-Za-z0-9._-]/g, '_') + '.o';
}

export function projectPlan(o: ProjectPlanOptions): BuildPlan {
  const st = projectBuildSettings(o.project);
  const bsp = fwd(o.bspDir), native = fwd(o.nativeDir);
  const CC = ['-target', 'pi32v2'];
  const inc = [`-I${native}`, '-Ibuild/gen', '-Isrc'];
  const bspInc = [`-I${bsp}/chip`, `-I${bsp}/boards/fm1`];
  const out = 'build';
  const units: CompileUnit[] = [
    { src: `${bsp}/chip/crt0.S`, obj: `${out}/obj/platform_crt0.o`, flags: [...CC], role: 'platform: app entry' },
    { src: `${bsp}/chip/fm1_vec.S`, obj: `${out}/obj/platform_fm1_vec.o`, flags: [...CC], role: 'platform: vector table' },
    { src: `${bsp}/chip/fm1_isr.S`, obj: `${out}/obj/platform_fm1_isr.o`, flags: [...CC], role: 'platform: interrupt stubs' },
    { src: `${native}/fm1box_hal_fm1.c`, obj: `${out}/obj/platform_fm1box_hal_fm1.o`, flags: [...CC, ...COMMUNITY_CFLAGS, ...bspInc, ...inc], role: 'platform: FM1box adapter + felucca-bsp drivers' },
    { src: 'build/gen/fm1box_tables.c', obj: `${out}/obj/gen_fm1box_tables.o`, flags: [...CC, ...COMMUNITY_CFLAGS, ...inc], role: 'generated: tables' },
    ...o.userSources.map((s): CompileUnit => ({
      src: fwd(s), obj: objectNameFor(s), flags: /\.S$/.test(s) ? [...CC] : [...CC, ...COMMUNITY_CFLAGS, ...inc], role: 'application',
    })),
  ];
  const seen = new Set<string>();
  for (const u of units) {
    if (seen.has(u.obj)) throw new ProjectBuildError('duplicate_object', `Two sources map to the same object file ${u.obj}.`, 'Rename one of the source files.');
    seen.add(u.obj);
  }
  const objs = units.map((u) => u.obj);
  const script = `${native}/fm1box_fm1.ld`;
  const loader = bspLoaderImage(bsp, out);
  return {
    id: `project:${o.project.id}`,
    title: o.project.name,
    root: o.projectDir, outDir: out, toolchainId: o.toolchainId ?? 'jieli-pi32v2-2.5.3',
    generated: generateProjectSources(o.project, o.profile),
    images: [
      loader,
      {
        name: 'app', entry: FM1.APP_XIP, units,
        link: {
          args: ['--gc-sections', '-e', '_start', '-T', script, ...objs, '-o', `${out}/firmware.elf`, `-Map=${out}/firmware.map`],
          inputs: [script, ...objs], elf: `${out}/firmware.elf`, map: `${out}/firmware.map`,
        },
        image: { kind: 'xip', out: `${out}/firmware.bin`, maxBytes: 0x8dfbc },
      },
    ],
    package: { layout: 'community-fm1', identity: st.identity, out: `${out}/firmware.fwsc`, ota: { from: 'loader-image' }, resources: o.resources },
    meta: {
      platform: 'community-felucca-bsp',
      licence: 'MPL-2.0 (platform files) + the project\'s own licence (application) + Apache-2.0 (three JieLi SDK files in the package)',
      licenceNote: 'felucca-bsp and the FM1box adapter are MPL-2.0 (file-level copyleft: publish changes to those files). Application and generated code are separate files and may carry any licence. No GPL source and no closed library is linked.',
      source: [{ repo: 'hugelton/felucca-bsp', commit: FELUCCA_BSP_COMMIT, path: bsp }],
      evidence: [
        'compile and link flags: felucca-bsp examples/hwtest/build.sh:14-22 and fm1-base tools/build.py:445,1551 (--gc-sections -e _start)',
        'loader: fm1-base tools/build.py:928-945; package: felucca-bsp tools/fm1pkg.py',
        'platform proven by the reference build "hwtest" in system/tests/results/build-reference.json',
      ],
      deviations: [],
    },
  };
}

/** What a new project's src/ starts with: destination (relative to the project) <- file in packages/sdk/native. */
export const PROJECT_SCAFFOLD: ReadonlyArray<{ to: string; from: string }> = [{ to: 'src/app.c', from: 'fm1box_template_app.c' }];

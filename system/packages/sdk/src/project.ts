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
 *   build/gen/*               generated from the project document: tables, and for a designed project the
 *                             editors' emitted screens / flow / instrument + bindings (generateFirmwareSources)
 *   fm1box_main.c             designed projects: the application glue over the generated code (MIT)
 *   src/*.c                   template projects: the application (user / agent code); designed projects:
 *                             extra user code linked beside the glue (it must not define fm1box_app_*)
 */
import type { HardwareProfile, Project } from '@fm1box/project-model';
import { emitScreenC } from '@fm1box/canvas';
import { FlowEmitError, emitFlowC } from '@fm1box/motion';
import { emitProjectGraphC } from '@fm1box/instruments';
import { FM1 } from './fwpack';
import { COMMUNITY_CFLAGS, bspLoaderImage, type BuildPlan, type CompileUnit } from './plan';

/** felucca-bsp revision the adapter is written against (the commit proven in the reference build). */
export const FELUCCA_BSP_COMMIT = '1469240242ff4bd7a5d8b0fe4ea910cb3c894daa';

/** Build settings of a project (from `project.settings` keys `sdk.*`): package identity, USB product name, template colours. */
export interface ProjectBuildSettings {
  /** Package identity = what the installer sees (FELUCCA_ID). */
  identity: string;
  usbProduct: string;
  titleColor: number;
  accentColor: number;
}

/** A project cannot be turned into firmware sources or a plan; `code` is stable, `hint` says how to fix it. The node layer turns it into a tool failure. */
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

/** A file written before compiling: `path` relative to the project directory (always under build/gen/), `content` its exact text. */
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
#define FM1BOX_PROJECT_SCREENS ${Object.keys(project.screens).length}u
#define FM1BOX_PROJECT_INSTRUMENTS ${Object.keys(project.instruments).length}u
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
  // The editors' emitted sources (screens, flow, instrument) are added by generateFirmwareSources().
  return [
    { path: 'build/gen/fm1box_project.h', content: projectH },
    { path: 'build/gen/fm1box_tables.h', content: tablesH },
    { path: 'build/gen/fm1box_tables.c', content: tablesC },
  ];
}

// ---------------------------------------------------------------------------------------------
// Designed firmware: the editors' emitters + FM1box application glue
// ---------------------------------------------------------------------------------------------

/** How a project becomes firmware: `designed` (screens / instrument from the editors) or `template` (src/app.c). */
export type FirmwareKind = 'designed' | 'template';

/** What a designed firmware contains, for manifests, the deployment explorer and the budget. */
export interface FirmwareParts {
  kind: FirmwareKind;
  /** Screens compiled into the firmware, in flow-state order: index = flow state = position in fm1box_state_screen[]. */
  screens: Array<{ id: string; name: string; symbol: string; romBytes: number }>;
  /** Index of the screen shown at boot. */
  firstState: number;
  /** The screen flow (state machine + transitions) is compiled in. */
  flow: { states: number; edges: number; motions: number; warnings: string[] } | null;
  /** The DSP instrument compiled in (one graph per firmware: the emitted symbols are global). */
  instrument: { instrumentId: string | null; graphId: string; voices: number; nodes: number; kernels: string[] } | null;
  /** Non-fatal findings of the emitters. */
  warnings: string[];
}

/** A generated or runtime C file the plan compiles, with what it is. */
export interface FirmwareUnit {
  src: string;
  /** `dsp`: compiled with hardware float (see DSP_CFLAGS). */
  flavour: 'plain' | 'dsp';
  role: string;
  /** The file lives in another package's native/ directory (resolved by the node layer). */
  external?: 'canvas';
}

/** Everything generateFirmwareSources() produced. */
export interface FirmwareSources {
  files: GeneratedFile[];
  units: FirmwareUnit[];
  parts: FirmwareParts;
}

/**
 * Flags for the generated DSP units (float32 kernels). Hardware single-precision float, no FMA contraction,
 * wrapping integer overflow and strict float semantics, as the official FM1 Open build compiles its engine
 * (m-vave/fm1_open sdk/Build.ps1:358 `-mcpu=r3 -mfprev1`, :380 `-fwrapv -fno-fast-math -ffp-contract=off`);
 * `-ffp-contract=off` is also what @fm1box/instruments requires for host/target equivalence.
 */
export const DSP_CFLAGS = ['-mcpu=r3', '-mfprev1', '-ffp-contract=off', '-fwrapv', '-fno-fast-math'];

/** Firmware kind of a project: any screen or DSP graph makes it `designed`. */
export function firmwareKind(project: Project): FirmwareKind {
  return Object.keys(project.screens).length > 0 || Object.keys(project.graphs).length > 0 ? 'designed' : 'template';
}

/** '#rrggbb' / '#rgb' -> RGB565 (other forms: black). */
export function cssToRgb565(css: string | undefined): number {
  let m = /^#([0-9a-f]{6})$/i.exec(css ?? '');
  let r = 0, g = 0, b = 0;
  if (m) { const v = parseInt(m[1], 16); r = v >> 16; g = (v >> 8) & 0xff; b = v & 0xff; } else if ((m = /^#([0-9a-f]{3})$/i.exec(css ?? ''))) {
    r = parseInt(m[1][0], 16) * 17; g = parseInt(m[1][1], 16) * 17; b = parseInt(m[1][2], 16) * 17;
  }
  return ((r >> 3) << 11) | ((g >> 2) << 5) | (b >> 3);
}

/** The graph a firmware plays: settings `sdk.instrument`, else the first graph instrument, else the first graph. */
export function firmwareGraph(project: Project): { instrumentId: string | null; graphId: string } | null {
  const want = project.settings?.['sdk.instrument'];
  if (typeof want === 'string') {
    const ins = project.instruments[want];
    if (!ins || !ins.graphId || !project.graphs[ins.graphId]) {
      throw new ProjectBuildError('instrument_missing', `Setting sdk.instrument names "${want}", which is not an instrument with a DSP graph.`, `Instruments with a graph: ${Object.values(project.instruments).filter((i) => i.graphId && project.graphs[i.graphId]).map((i) => i.id).join(', ') || 'none'}.`);
    }
    return { instrumentId: ins.id, graphId: ins.graphId };
  }
  const ins = Object.values(project.instruments).find((i) => i.kind === 'graph' && i.graphId && project.graphs[i.graphId]);
  if (ins) return { instrumentId: ins.id, graphId: ins.graphId! };
  const g = Object.keys(project.graphs)[0];
  return g ? { instrumentId: null, graphId: g } : null;
}

/**
 * Sources of a project's firmware: the base files (generateProjectSources) plus, for a designed project, the
 * emitters' output (@fm1box/canvas emitScreenC, @fm1box/motion emitFlowC, @fm1box/instruments emitProjectGraphC)
 * and the SDK's bindings (flow state -> screen, panel controls -> flow control numbers). Deterministic.
 * Throws ProjectBuildError with the emitter's findings when a part cannot be generated.
 */
export function generateFirmwareSources(project: Project, profile: HardwareProfile): FirmwareSources {
  const files = generateProjectSources(project, profile);
  const kind = firmwareKind(project);
  const parts: FirmwareParts = { kind, screens: [], firstState: 0, flow: null, instrument: null, warnings: [] };
  if (kind === 'template') return { files, units: [], parts };
  const units: FirmwareUnit[] = [];
  const gen = (name: string, content: string): void => { files.push({ path: `build/gen/${name}`, content }); };
  const head = '/* Generated by FM1box (@fm1box/sdk) from the project document. Do not edit. */\n';

  // ---- flow first: its states fix the screen order --------------------------------------------------
  let flow: ReturnType<typeof emitFlowC> | null = null;
  if (project.flow.edges.length > 0) {
    try {
      flow = emitFlowC(project, { profile });
    } catch (e) {
      if (e instanceof FlowEmitError) {
        const errs = e.findings.filter((f) => f.severity === 'error').map((f) => f.message);
        throw new ProjectBuildError('flow_invalid', `The screen flow cannot be compiled: ${errs.join(' ') || e.message}`, 'Fix the flow in the Flow editor (every edge needs existing screens and a valid trigger), then build again.');
      }
      throw e;
    }
  }
  const order = [...project.screenOrder.filter((id) => project.screens[id]), ...Object.keys(project.screens).filter((id) => !project.screenOrder.includes(id))];
  const screenIds = flow ? flow.tables.states.map((s) => s.id) : order;
  if (flow) {
    for (const f of flow.files) gen(f.path, f.content);
    units.push({ src: 'build/gen/fm1box_flow.c', flavour: 'plain', role: 'runtime: screen flow and transitions (@fm1box/motion)' });
    units.push({ src: 'build/gen/fm1box_flow_tables.c', flavour: 'plain', role: 'generated: screen flow tables' });
    parts.flow = { states: flow.stats.states, edges: flow.stats.edges, motions: flow.stats.motions, warnings: flow.stats.warnings };
    parts.warnings.push(...flow.stats.warnings.map((w) => `flow: ${w}`));
  }

  // ---- screens --------------------------------------------------------------------------------------
  let bandRows = 16, maxSlots = 1;
  if (screenIds.length) {
    let emitted;
    try {
      emitted = emitScreenC(project, screenIds);
    } catch (e) {
      throw new ProjectBuildError('screen_invalid', `The screens cannot be compiled: ${(e as Error).message}`, 'Open the screen in the Screen editor and fix the widget named in the message.');
    }
    for (const f of emitted.files) gen(f.path, f.content);
    units.push({ src: 'fm1box_gfx.c', flavour: 'plain', role: 'runtime: band renderer (@fm1box/canvas)', external: 'canvas' });
    units.push({ src: 'build/gen/fm1box_screens.c', flavour: 'plain', role: 'generated: screens (display lists, fonts, images)' });
    parts.screens = emitted.stats.screens.map((s) => ({ id: s.id, name: s.name, symbol: s.symbol, romBytes: s.romBytes }));
    for (const s of emitted.stats.screens) parts.warnings.push(...s.diagnostics.map((d) => `screen ${s.name}: ${d}`));
    bandRows = emitted.stats.bandRows;
    maxSlots = Math.max(1, ...emitted.stats.screens.map((s) => s.slots));
    const initial = project.flow.initial ? screenIds.indexOf(project.flow.initial) : -1;
    parts.firstState = flow && flow.tables.initial !== 0xff ? flow.tables.initial : Math.max(0, initial);
  }

  // ---- instrument -----------------------------------------------------------------------------------
  const pick = firmwareGraph(project);
  if (pick) {
    const r = emitProjectGraphC(project, pick.graphId, { dir: 'build/gen', profile });
    if (!r.ok || !r.stats) {
      const errs = r.findings.filter((f) => f.severity === 'error').map((f) => f.message);
      throw new ProjectBuildError('instrument_invalid', `The instrument graph "${pick.graphId}" cannot be compiled: ${errs.join(' ') || 'unknown error'}`, r.findings.find((f) => f.severity === 'error')?.hint ?? 'Open the instrument in the graph editor and fix the reported node.');
    }
    files.push(...r.files);
    units.push({ src: 'build/gen/fm1box_dsp.c', flavour: 'dsp', role: 'generated: DSP kernels (@fm1box/instruments)' });
    units.push({ src: 'build/gen/fm1box_graph.c', flavour: 'dsp', role: 'generated: instrument graph, voices, MIDI (@fm1box/instruments)' });
    parts.instrument = { instrumentId: pick.instrumentId, graphId: pick.graphId, voices: r.stats.voices, nodes: r.stats.nodes, kernels: r.stats.kernelTypes };
    parts.warnings.push(...r.findings.filter((f) => f.severity === 'warning').map((f) => `instrument: ${f.message}`));
  }

  // ---- bindings ---------------------------------------------------------------------------------------
  const byType = (t: string): string[] => profile.controls.filter((c) => c.type === t).map((c) => c.id);
  const buttons = byType('button'), keys = byType('key'), encoders = byType('encoder');
  if (buttons.length !== 14 || keys.length !== 27 || encoders.length !== 7) {
    throw new ProjectBuildError('profile_mismatch', `Hardware profile "${profile.name}" has ${buttons.length} buttons, ${keys.length} keys and ${encoders.length} encoders; the FM-1 adapter (fm1box_app.h) has 14, 27 and 7.`, 'Build for the FM-1 hardware profile.');
  }
  const controls = flow?.tables.controls ?? [];
  const map = (ids: string[]): string => ids.map((id) => { const i = controls.indexOf(id); return i >= 0 && i < 255 ? String(i) : '0xFF'; }).join(', ');
  const symbols = screenIds.map((id) => parts.screens.find((s) => s.id === id)!.symbol);
  const bg = cssToRgb565(project.screens[screenIds[parts.firstState]]?.background);
  gen('fm1box_bindings.h', `${head}#ifndef FM1BOX_BINDINGS_H
#define FM1BOX_BINDINGS_H
#include <stdint.h>
#define FM1BOX_HAS_SCREENS ${screenIds.length ? 1 : 0}
#define FM1BOX_HAS_FLOW ${flow ? 1 : 0}
#define FM1BOX_HAS_DSP ${pick ? 1 : 0}
#define FM1BOX_GEN_STATE_COUNT ${Math.max(1, screenIds.length)}u
#define FM1BOX_GEN_FIRST_STATE ${parts.firstState}u
#define FM1BOX_GEN_BACKGROUND ${hex4(bg)}u
#define FM1BOX_GEN_BAND_ROWS ${bandRows}u
#define FM1BOX_GEN_MAX_SLOTS ${maxSlots}
/* Shortest interval between two transition frames (each frame redraws the whole panel). */
#define FM1BOX_GEN_FRAME_MS 20u
#if FM1BOX_HAS_SCREENS
#include "fm1box_gfx.h"
/* Screen of each flow state (index = state number). */
extern const fm1box_screen_t *const fm1box_state_screen[FM1BOX_GEN_STATE_COUNT];
#endif
/* Flow control number of each panel button / note key / encoder (adapter numbering), 0xFF = not used. */
extern const uint8_t fm1box_ctrl_button[14];
extern const uint8_t fm1box_ctrl_key[27];
extern const uint8_t fm1box_ctrl_encoder[7];
#endif
`);
  gen('fm1box_bindings.c', `${head}#include "fm1box_bindings.h"
#if FM1BOX_HAS_SCREENS
#include "fm1box_screens.h"
const fm1box_screen_t *const fm1box_state_screen[FM1BOX_GEN_STATE_COUNT] = { ${symbols.map((s) => '&' + s).join(', ')} };
#endif
/* ${buttons.join(' ')} */
const uint8_t fm1box_ctrl_button[14] = { ${map(buttons)} };
const uint8_t fm1box_ctrl_key[27] = { ${map(keys)} };
const uint8_t fm1box_ctrl_encoder[7] = { ${map(encoders)} };
`);
  units.push({ src: 'build/gen/fm1box_bindings.c', flavour: 'plain', role: 'generated: bindings (flow state -> screen, panel -> flow controls)' });
  return { files, units, parts };
}

// ---------------------------------------------------------------------------------------------
// Plan
// ---------------------------------------------------------------------------------------------

/** Inputs of projectPlan(): where the project, platform tree and native sources are, which user sources exist, and the packaging resources. */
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
  /** Absolute path of packages/canvas/native (band renderer); required when the project has screens. */
  canvasNativeDir?: string;
  /** Precomputed generateFirmwareSources(project, profile) (computed here when absent). */
  sources?: FirmwareSources;
}

const fwd = (p: string): string => p.replace(/\\/g, '/');

/** Object file of a user source: `src/dsp/osc.c` -> `build/obj/dsp_osc.c.o` (unsafe characters replaced; unique per source path). */
export function objectNameFor(source: string): string {
  return 'build/obj/' + fwd(source).replace(/^src\//, '').replace(/[^A-Za-z0-9._-]/g, '_') + '.o';
}

/**
 * The complete build plan of an FM1box project on the felucca-bsp platform: platform units, generated units,
 * the application (FM1box glue for a designed project, src/ for a template project), loader, link, package.
 */
export function projectPlan(o: ProjectPlanOptions): BuildPlan {
  const st = projectBuildSettings(o.project);
  const fw = o.sources ?? generateFirmwareSources(o.project, o.profile);
  const bsp = fwd(o.bspDir), native = fwd(o.nativeDir);
  const CC = ['-target', 'pi32v2'];
  const inc = [`-I${native}`, '-Ibuild/gen', '-Isrc'];
  const bspInc = [`-I${bsp}/chip`, `-I${bsp}/boards/fm1`];
  const out = 'build';
  const rate = o.profile.audio.sampleRate.value;
  const designed: CompileUnit[] = [];
  if (fw.parts.kind === 'designed') {
    const canvas = fw.units.some((u) => u.external === 'canvas') ? fwd(o.canvasNativeDir ?? '') : '';
    if (fw.units.some((u) => u.external === 'canvas') && !o.canvasNativeDir) throw new ProjectBuildError('sdk_resources_missing', 'The screen renderer (fm1box_gfx.c of @fm1box/canvas) was not given to the build.', 'Reinstall FM1box; the canvas native sources are part of the application resources.');
    const ginc = [`-I${native}/include`, ...inc, ...(canvas ? [`-I${canvas}`] : [])];
    for (const u of fw.units) {
      const src = u.external === 'canvas' ? `${canvas}/${u.src}` : u.src;
      const flags = u.flavour === 'dsp'
        ? [...CC, ...COMMUNITY_CFLAGS, ...DSP_CFLAGS, `-DFM1BOX_SR=${rate ?? 44100}.0f`, ...ginc]
        : [...CC, ...COMMUNITY_CFLAGS, ...ginc];
      designed.push({ src, obj: `${out}/obj/${u.external ? 'rt' : 'gen'}_${src.split('/').pop()!.replace(/\.c$/, '')}.o`, flags, role: u.role });
    }
    designed.push({ src: `${native}/fm1box_main.c`, obj: `${out}/obj/fm1box_main.o`, flags: [...CC, ...COMMUNITY_CFLAGS, ...ginc], role: 'application glue: fm1box_app.h on the generated screens, flow and instrument (MIT)' });
    designed.push({ src: `${native}/fm1box_rt.c`, obj: `${out}/obj/fm1box_rt.o`, flags: [...CC, ...COMMUNITY_CFLAGS], role: 'compiler runtime: 64-bit division helpers (MIT)' });
  }
  const units: CompileUnit[] = [
    { src: `${bsp}/chip/crt0.S`, obj: `${out}/obj/platform_crt0.o`, flags: [...CC], role: 'platform: app entry' },
    { src: `${bsp}/chip/fm1_vec.S`, obj: `${out}/obj/platform_fm1_vec.o`, flags: [...CC], role: 'platform: vector table' },
    { src: `${bsp}/chip/fm1_isr.S`, obj: `${out}/obj/platform_fm1_isr.o`, flags: [...CC], role: 'platform: interrupt stubs' },
    { src: `${native}/fm1box_hal_fm1.c`, obj: `${out}/obj/platform_fm1box_hal_fm1.o`, flags: [...CC, ...COMMUNITY_CFLAGS, ...bspInc, ...inc], role: 'platform: FM1box adapter + felucca-bsp drivers' },
    { src: 'build/gen/fm1box_tables.c', obj: `${out}/obj/gen_fm1box_tables.o`, flags: [...CC, ...COMMUNITY_CFLAGS, ...inc], role: 'generated: tables' },
    ...designed,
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
    generated: fw.files,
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
        ...(fw.parts.instrument ? ['DSP units: -mcpu=r3 -mfprev1 as m-vave/fm1_open sdk/Build.ps1:358; -fwrapv -fno-fast-math -ffp-contract=off as :380'] : []),
      ],
      deviations: fw.parts.instrument ? ['DSP units use hardware float (-mcpu=r3 -mfprev1), which the felucca-bsp examples do not use; only the audio interrupt runs float code.'] : [],
    },
  };
}

/**
 * What a new template project's src/ starts with: destination (relative to the project) <- file in
 * packages/sdk/native. Designed projects get no scaffold: fm1box_main.c is their application.
 */
export const PROJECT_SCAFFOLD: ReadonlyArray<{ to: string; from: string }> = [{ to: 'src/app.c', from: 'fm1box_template_app.c' }];

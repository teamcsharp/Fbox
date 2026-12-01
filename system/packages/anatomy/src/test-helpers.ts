/** Test support (not part of the public API): fake host, vendor lookup, fixtures. */
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ProjectStore, createEmptyProject } from '@fm1box/project-model';
import type { ChangeEvent, Command } from '@fm1box/project-model';
import { fail } from '@fm1box/tools';
import type { HostServices } from '@fm1box/tools';

const hereDir = dirname(fileURLToPath(import.meta.url));
export const SYSTEM_ROOT = resolve(hereDir, '../../..');
export const REPO_ROOT = resolve(SYSTEM_ROOT, '..');
export const VENDOR_ROOTS = [resolve(REPO_ROOT, 'vendor'), resolve(SYSTEM_ROOT, 'vendor')];
export const DISCOVERY_DIR = resolve(REPO_ROOT, 'docs/discovery');
export const WASM_PATH = resolve(hereDir, '../assets/fm1box_anatomy.wasm');

export function vendorRoot(): string | null { return VENDOR_ROOTS.find((r) => existsSync(r)) ?? null; }
export function vendorPath(rel: string): string | null {
  for (const r of VENDOR_ROOTS) { const p = resolve(r, rel); if (existsSync(p)) return p; }
  return null;
}
export const skipNote = (what: string, present: unknown): string => (present ? '' : ` [SKIPPED: ${what} is absent — vendor/ is git-ignored]`);

export const STOCK_V15 = 'upstream/m-vave__fm1_open/sdk/firmware/FM-1_015.fwsc';
export const STOCK_V16 = 'firmware-sources/m-vave/fm-1-V16/FM-1.fwsc';
export const DINGHY_SRC = 'upstream/zvenson__dinghy';
export const DINGHY_PKG = 'hub-samples/dinghy-0.6.1/dinghy-0.6.1.fwsc';
export const OPEN_SRC = 'upstream/m-vave__fm1_open';

export interface FakeHost extends HostServices { root: string; store: ProjectStore | null; projectDir: string; events: Array<{ channel: string; payload: unknown }>; cleanup(): void }

export function createFakeHost(opts: { project?: boolean } = {}): FakeHost {
  const root = mkdtempSync(join(tmpdir(), 'fm1box-anatomy-'));
  const projectDir = join(root, 'project');
  mkdirSync(projectDir, { recursive: true });
  const noProject = (): never => fail('no_project', 'No project is open.');
  const host: FakeHost = {
    root, projectDir, events: [],
    store: opts.project === false ? null : new ProjectStore(createEmptyProject('Test project', 'prj_test', new Date('2026-12-01T00:00:00Z'))),
    cleanup: () => { try { rmSync(root, { recursive: true, force: true, maxRetries: 5 }); } catch { /* a worker may still hold a file on Windows */ } },
    getStore: () => host.store,
    requireStore: () => host.store ?? noProject(),
    requireProject: () => (host.store ?? noProject()).project,
    requireProjectDir: () => (host.store ? projectDir : noProject()),
    resolveInProject: (rel: string) => { if (!host.store) noProject(); return resolve(projectDir, rel); },
    apply: (command: Command): ChangeEvent => (host.store ?? noProject()).apply(command),
    userDataDir: root,
    cacheDir: (name: string) => { const d = join(root, 'cache', name); mkdirSync(d, { recursive: true }); return d; },
    resourcesDir: join(root, 'resources'),
    fetch: async () => { throw Object.assign(new Error('offline'), { code: 'offline' }); },
    isOffline: () => true,
    callRenderer: async () => fail('renderer_unavailable', 'no renderer in tests'),
    emit: (channel: string, payload: unknown) => { host.events.push({ channel, payload }); },
    log: () => undefined,
  };
  return host;
}

/** Write a small synthetic firmware tree (Felucca-lineage conventions) and return its root. */
export function writeTree(root: string, files: Record<string, string>): string {
  for (const [rel, text] of Object.entries(files)) {
    const p = join(root, rel);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, text);
  }
  return root;
}

export const MINI_TREE: Record<string, string> = {
  'LICENSE': 'GNU GENERAL PUBLIC LICENSE Version 3\n',
  'Makefile': 'CC = pi32v2-clang\nCFLAGS = -target pi32v2 -mcpu=r3 -Os -DAPP_VER=\\"1.0\\" -ffunction-sections\nSRCS = firmware/src/main.c firmware/src/synth.c\nLDFLAGS = -T firmware/app.ld\nall: mini.fwsc\n',
  'firmware/app.ld': 'ENTRY(_start)\nMEMORY\n{\n  flash (rx) : ORIGIN = 0x02000120, LENGTH = 568K\n  ram (rwx) : ORIGIN = 0x01C00000, LENGTH = 96K\n}\nSECTIONS\n{\n  .text : { *(.text*) } > flash\n  .pool (NOLOAD) : { *(.pool) } > ram\n}\n',
  'firmware/hal/fm1_hw.h': '/* SPDX-License-Identifier: MPL-2.0 */\n#ifndef FM1_HW_H\n#define FM1_HW_H\n#include <stdint.h>\n#define SPI1_BASE 0x11D00\n#define TIMER4_BASE 0x10800\n#define BTN_PLAY 12\n#define BTN_HOME 8\n#define ENC_KNOB1 2\nuint32_t fm1_input_edges(uint32_t *released);\nvoid lcd_fill(int x, int y, int w, int h, uint16_t c);\n#endif\n',
  'firmware/hal/lcd.c': '/* SPDX-License-Identifier: MPL-2.0 */\n#include "fm1_hw.h"\nvoid lcd_fill(int x, int y, int w, int h, uint16_t c)\n{\n    volatile uint32_t *spi = (uint32_t *)SPI1_BASE;\n    (void)x; (void)y; (void)w; (void)h;\n    *spi = c;\n}\n',
  'firmware/src/synth.h': '/* SPDX-License-Identifier: GPL-3.0-only */\n#ifndef SYNTH_H\n#define SYNTH_H\n#include <stdint.h>\n#define NVOICE 6u\n#define FS 44100u\nenum { F_ENUM = 1, F_PCT = 2 };\ntypedef struct { const char *label; int kind; int min, max, def; } param_desc_t;\ntypedef struct engine {\n    const char *name;\n    param_desc_t edit[4];\n    void (*note_on)(int note, int vel);\n    void (*render)(int32_t *out, uint32_t n);\n} engine_t;\nvoid synth_render(int32_t *out, uint32_t n);\nvoid voice_alloc(int note, int vel);\n#endif\n',
  'firmware/src/synth.c': '/* SPDX-License-Identifier: GPL-3.0-only */\n#include "synth.h"\nstatic int32_t phase[NVOICE];\nstatic const int16_t SINE_LUT[64] = {0, 804, 1608, 2410, 3212, 4011, 4808, 5602, 6393, 7179, 7962, 8739, 9512, 10278, 11039, 11793, 12539, 13279, 14010, 14732, 15446, 16151, 16846, 17530, 18204, 18868, 19519, 20159, 20787, 21403, 22005, 22594, 23170, 23731, 24279, 24811, 25329, 25832, 26319, 26790, 27245, 27683, 28105, 28510, 28898, 29268, 29621, 29956, 30273, 30571, 30852, 31113, 31356, 31580, 31785, 31971, 32137, 32285, 32412, 32521, 32609, 32678, 32728, 32757};\nstatic void analog_note_on(int note, int vel) { voice_alloc(note, vel); }\nstatic void analog_render(int32_t *out, uint32_t n) { for (uint32_t i = 0; i < n; i++) out[i] += SINE_LUT[phase[0]++ & 63]; }\nstatic const engine_t ENG_ANALOG = {\n    "ANALOG",\n    {\n        {"WAVE", F_ENUM, 0, 4, 0},\n        {"CUT", F_PCT, 0, 127, 90},\n        {"RES", F_PCT, 0, 127, 30},\n    },\n    analog_note_on, analog_render,\n};\nstatic const engine_t *const ENGINES[1] = { &ENG_ANALOG };\nvoid voice_alloc(int note, int vel) { phase[note % NVOICE] = vel; }\nvoid synth_render(int32_t *out, uint32_t n) { ENGINES[0]->render(out, n); }\n',
  'firmware/src/main.c': '/* SPDX-License-Identifier: GPL-3.0-only */\n#include "synth.h"\n#include "../hal/fm1_hw.h"\nenum { PG_HOME, PG_EDIT, PG_GLOBAL, PG_COUNT };\nstatic unsigned page;\nstatic void clock_toggle(void) {}\nstatic void settings_load(void *p, unsigned n) { (void)p; (void)n; }\nstatic void draw_home(void) { lcd_fill(0, 0, 240, 240, 0); }\nstatic void draw_edit(void) { lcd_fill(0, 0, 240, 120, 0x1F); }\nstatic void app_audio(int32_t *out, uint32_t n)\n{\n    synth_render(out, n);\n}\nstatic void app_main(void)\n{\n    uint32_t rel, b;\n    settings_load(&page, sizeof page);\n    draw_home();\n    for (;;) {\n        b = fm1_input_edges(&rel);\n        if (b & (1u << BTN_PLAY)) clock_toggle();\n        if (b & (1u << BTN_HOME)) { page = PG_HOME; draw_home(); }\n        if (b & (1u << ENC_KNOB1)) { page = PG_EDIT; draw_edit(); }\n    }\n}\nvoid fm1_cstart(void)\n{\n    app_main();\n    (void)app_audio;\n}\n',
  'tests/host.c': '#include <stdio.h>\nint main(void) { printf("host test\\n"); return 0; }\n',
};

/** A small Felucca-style UI (strip canvas + direct LCD fills) for the widget study. Line numbers are asserted. */
export const UI_TREE: Record<string, string> = {
  'LICENSE': 'GNU GENERAL PUBLIC LICENSE Version 3\n',
  'firmware/src/ui.c': [
    '/* SPDX-License-Identifier: GPL-3.0-only */', //  1
    '#include <stdint.h>', //  2
    'typedef struct { int h; } aafont_t;', //  3
    '#define COL_BG 0x0000', //  4
    '#define COL_ACCENT 0xF800', //  5
    '#define BTN_PLAY 12', //  6
    'const aafont_t F14 = { 14 };', //  7
    'static uint16_t cv_px[240 * 40];', //  8
    'static uint32_t cv_w, cv_h;', //  9
    'static int bpm = 120;', // 10
    'static const char *mode_name = "SEQ";', // 11
    'static void lcd_fill(uint32_t x, uint32_t y, uint32_t w, uint32_t h, uint16_t c) { (void)x; (void)y; (void)w; (void)h; (void)c; }', // 12
    'static void lcd_blit(uint32_t x, uint32_t y, uint32_t w, uint32_t h, const uint16_t *px) { (void)x; (void)y; (void)w; (void)h; (void)px; }', // 13
    'static void cv_begin(uint32_t w, uint32_t h, uint16_t bg) { cv_w = w; cv_h = h; cv_px[0] = bg; }', // 14
    'static void cv_blit(uint32_t x, uint32_t y) { lcd_blit(x, y, cv_w, cv_h, cv_px); }', // 15
    'static void cv_rect(int32_t x, int32_t y, int32_t w, int32_t h, uint16_t c) { cv_px[x + y + w + h] = c; }', // 16
    'static void cv_rrect(int32_t x, int32_t y, int32_t w, int32_t h, int32_t r, uint16_t c, uint16_t under) { cv_px[x + y + w + h + r] = c | under; }', // 17
    'static int32_t cv_text(int32_t x, int32_t y, const aafont_t *f, const char *s, uint16_t fg) { (void)f; (void)s; return x + y + fg; }', // 18
    'static void cv_line(int32_t x0, int32_t y0, int32_t x1, int32_t y1, uint16_t c) { cv_px[x0 + y0 + x1 + y1] = c; }', // 19
    'static int32_t cv_icon_on(int32_t x, int32_t y, uint32_t size, uint32_t id, uint16_t fg, uint16_t bg) { return x + y + size + id + fg + bg; }', // 20
    'static void ui_header(void)', // 21
    '{', // 22
    '    cv_begin(240, 24, COL_BG);', // 23
    '    cv_rect(0, 0, 240, 24, COL_BG);', // 24
    '    cv_text(4, 5, &F14, "TEMPO", 0xFFFF);', // 25
    '    cv_text(80, 5, &F14, mode_name, COL_ACCENT);', // 26
    '    cv_line(0, 23, 239, 23, 0x7BEF);', // 27
    '    cv_blit(0, 0);', // 28
    '}', // 29
    'static void ui_steps(int playing)', // 30
    '{', // 31
    '    cv_begin(240, 40, COL_BG);', // 32
    '    for (int i = 0; i < 8; i++) cv_rrect(i * 30, 4, 26, 32, 4, COL_ACCENT, COL_BG);', // 33
    '    cv_icon_on(100, 10, 16, 3, 0xFFFF, COL_BG);', // 34
    '    cv_rect(0, 38, bpm, 2, 0x07E0);', // 35
    '    cv_blit(0, 100);', // 36
    '    if (playing & (1 << BTN_PLAY)) lcd_fill(0, 200, 240, 40, 0x001F);', // 37
    '}', // 38
    'void app_frame(int playing) { ui_header(); ui_steps(playing); }', // 39
    '',
  ].join('\n'),
};

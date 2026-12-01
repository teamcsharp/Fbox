/**
 * Test fixtures of the composer: small synthetic firmware trees (in memory) and the locations of the real upstream
 * trees and packages (git-ignored vendor/). Tests that need vendor files SKIP with the reason when they are absent.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzeSourceTree, type Entity, type SourceContext, type SourceFileInput } from '@fm1box/anatomy';

const here = dirname(fileURLToPath(import.meta.url));
/** The monorepo's system/ directory. */
export const SYSTEM_DIR = resolve(here, '../../..');
/** The git-ignored vendor/ folder with the upstream trees and packages. */
export const VENDOR = resolve(SYSTEM_DIR, '..', 'vendor');
/** Upstream source trees the real-firmware tests use. */
export const TREES = {
  engines: join(VENDOR, 'upstream', 'hugelton__Felucca-Engines'),
  dinghy: join(VENDOR, 'upstream', 'zvenson__dinghy'),
};
/** The managed zig toolchain of the development cache, or null. */
export const ZIG = [join(SYSTEM_DIR, '.cache', 'toolchains', 'zig-0.17.1', process.platform === 'win32' ? 'zig.exe' : 'zig')].find((p) => existsSync(p)) ?? null;

/** anatomy's source model of an in-memory tree. */
export function memoryTree(files: Record<string, string>): SourceContext {
  const inputs: SourceFileInput[] = Object.entries(files).map(([path, text]) => ({ path, bytes: text.length, hash: `${path}:${text.length}:${text.slice(0, 40)}`, read: () => text }));
  return analyzeSourceTree(inputs);
}

/** anatomy's source model of a directory (lazy reads). */
export function diskTree(root: string): SourceContext {
  const inputs: SourceFileInput[] = [];
  const walk = (rel: string): void => {
    for (const n of readdirSync(join(root, rel))) {
      if (n === '.git' || n === 'node_modules') continue;
      const r = rel ? `${rel}/${n}` : n;
      const st = statSync(join(root, r));
      if (st.isDirectory()) walk(r);
      else inputs.push({ path: r, bytes: st.size, hash: `${r}:${st.size}:${Math.floor(st.mtimeMs)}`, read: () => readFileSync(join(root, r), 'latin1') });
    }
  };
  walk('');
  return analyzeSourceTree(inputs);
}

/** A minimal entity. */
export function entity(over: Partial<Entity> & Pick<Entity, 'id' | 'kind' | 'name'>): Entity {
  return { summary: over.name, confidence: 'verified-source', world: 'felucca-platform', extractor: 'test', evidence: [], ...over } as Entity;
}

/** A synthetic Felucca-lineage firmware: an engine file, a UI file, a driver, an app main loop and a test host. */
export const SYNTH: Record<string, string> = {
  'LICENSE': 'MIT License\n\nPermission is hereby granted, free of charge, …\n',
  'LICENSING.md': '| What | Licence |\n| `firmware/gen/font.h`, the bitmap font | SIL OFL 1.1 |\n',
  'firmware/src/synth.c': `/* SPDX-License-Identifier: MIT */
#define GAIN 3
typedef struct { int level; } voice_t;
static voice_t voices[4];
static int table[8] = {1, 2, 3, 4, 5, 6, 7, 8};
static int shape(int x) { return x * GAIN + table[x & 7]; }
int synth_render(int *out, int n) {
    int i;
    for (i = 0; i < n; i++) out[i] += shape(i) * voices[0].level * HOST_SCALE;
    return n;
}
`,
  'firmware/src/ui.c': `/* SPDX-License-Identifier: GPL-3.0-only */
#include "../gen/font.h"
static int shown;
static void draw_title(void) { lcd_fill(0, 0, 240, 20, 0); shown = FONT_W; }
`,
  'firmware/gen/font.h': 'static const unsigned char FONT_W = 6;\n',
  'firmware/hal/lcd.c': `/* SPDX-License-Identifier: GPL-3.0-only */
void lcd_fill(int x, int y, int w, int h, int c) { (void)x; (void)y; (void)w; (void)h; (void)c; }
`,
  'firmware/src/main.c': `/* SPDX-License-Identifier: GPL-3.0-only */
#define BTN_OCT_UP 1
static int oct;
static void app_main(void) {
    for (;;) {
        if (keys & (1u << BTN_OCT_UP)) { oct = oct + 1; }
    }
}
`,
  'tests/host.c': '#define HOST_SCALE 2\n#include "../firmware/src/synth.c"\nint main(void) { return 0; }\n',
};

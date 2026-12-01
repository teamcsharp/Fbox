/**
 * PRIVATE verification build of the desktop app with the Twin wired in, WITHOUT editing shared files.
 *
 * It mirrors apps/desktop/electron.vite.config.ts and adds one pre-transform plugin that applies, in memory,
 * exactly the wiring the PM is asked to add (see WIRING below):
 *   main      apps/desktop/src/main/services.ts      + registerTwinTools(registry, host, { workerPath, wasmPath })
 *   renderer  apps/desktop/src/renderer/src/registry.ts  the commented twin import / FEATURE_UI entry enabled
 *
 * Usage (from system/):
 *   FM1BOX_OUT=out-twin pnpm --filter @fm1box/desktop exec electron-vite build --config ../../packages/twin/e2e/electron.vite.twin.config.mjs
 *   FM1BOX_OUT=out-twin node scripts/e2e.mjs 2      (then delete apps/desktop/out-twin)
 * Never used for shipping builds.
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const DESKTOP = resolve(HERE, '../../../apps/desktop');
// the build tools are dependencies of the desktop app, not of this package: resolve them from there
const desktopRequire = createRequire(resolve(DESKTOP, 'package.json'));
const react = (await import(pathToFileURL(desktopRequire.resolve('@vitejs/plugin-react')).href)).default;
const defineConfig = (c) => c;
const OUT = process.env.FM1BOX_OUT || 'out-twin';
if (OUT === 'out') throw new Error('The private Twin build must not write the shared out/ folder: set FM1BOX_OUT (e.g. out-twin).');
const VERSION = JSON.parse(readFileSync(resolve(DESKTOP, 'package.json'), 'utf8')).version;
const define = { __FM1BOX_VERSION__: JSON.stringify(VERSION) };

/** The exact lines the PM adds to the shared files (applied here in memory only). */
export const WIRING = {
  // electron-vite 6 `?modulePath` fails with this repo's `lib` main build (bundles.output is undefined), so the
  // worker is a second main entry instead (MAIN_ENTRIES below) and is found next to index.js.
  servicesImports: [
    "import { registerTwinTools } from '@fm1box/twin/node';",
    "import twinWasmPath from '@fm1box/twin/assets/fm1_web.wasm?asset';",
  ],
  servicesWire: "  await wire(ctx, 'twin', () => { const twin = registerTwinTools(registry, host, { workerPath: join(__dirname, 'twin-worker.js'), wasmPath: twinWasmPath }); ctx.onBeforeQuit(() => twin.dispose()); });",
  mainEntries: { index: 'src/main/index.ts', 'twin-worker': '../../packages/twin/src/twin.worker.ts' },
  registryImport: "import { registerTwinUi, twinCss } from '@fm1box/twin/ui';",
  registryEntry: "  ['twin', registerTwinUi, twinCss],",
};

const norm = (p) => p.replace(/\\/g, '/');
function twinWiring() {
  return {
    name: 'fm1box-private-twin-wiring',
    enforce: 'pre',
    transform(code, id) {
      const file = norm(id.split('?')[0]);
      if (file.endsWith('/apps/desktop/src/main/services.ts')) {
        if (code.includes('registerTwinTools')) return null; // the PM has wired it: build as is
        const at = code.lastIndexOf('\n  return host;\n}');
        if (at < 0) throw new Error('private twin wiring: "return host;" not found in services.ts');
        const firstImport = code.indexOf('\nimport ');
        return code.slice(0, firstImport + 1) + WIRING.servicesImports.join('\n') + '\n' + code.slice(firstImport + 1, at) + '\n' + WIRING.servicesWire + code.slice(at);
      }
      if (file.endsWith('/apps/desktop/src/renderer/src/registry.ts')) {
        if (/^import \{ registerTwinUi/m.test(code)) return null;
        const out = code.replace("// import { registerTwinUi, twinCss } from '@fm1box/twin/ui';", WIRING.registryImport).replace("// ['twin', registerTwinUi, twinCss],", WIRING.registryEntry.trim());
        if (out === code) throw new Error('private twin wiring: the commented twin lines were not found in registry.ts');
        return out;
      }
      return null;
    },
  };
}

export default defineConfig({
  main: {
    root: DESKTOP,
    define,
    plugins: [twinWiring()],
    build: { outDir: resolve(DESKTOP, `${OUT}/main`), lib: { entry: Object.fromEntries(Object.entries(WIRING.mainEntries).map(([k, v]) => [k, resolve(DESKTOP, v)])), formats: ['cjs'] } },
  },
  preload: {
    root: DESKTOP,
    define,
    build: { outDir: resolve(DESKTOP, `${OUT}/preload`), lib: { entry: resolve(DESKTOP, 'src/preload/index.ts'), formats: ['cjs'] } },
  },
  renderer: {
    root: resolve(DESKTOP, 'src/renderer'),
    plugins: [twinWiring(), react()],
    build: { outDir: resolve(DESKTOP, `${OUT}/renderer`), minify: true, rollupOptions: { input: resolve(DESKTOP, 'src/renderer/index.html') } },
  },
});

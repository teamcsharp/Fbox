/**
 * PRIVATE verification build of the desktop app with the Composer wired in, WITHOUT editing shared files.
 *
 * Mirrors apps/desktop/electron.vite.config.ts and adds one pre-transform plugin that applies, in memory, exactly
 * the wiring the PM is asked to add (WIRING below; also in the composer's report):
 *   main      apps/desktop/src/main/services.ts          registerComposerTools(registry, host, { anatomy })
 *             (+ the Twin's tools, as packages/twin/e2e does, so "Build & test" can reach the emulator)
 *   renderer  apps/desktop/src/renderer/src/registry.ts  the commented composer import / FEATURE_UI entry enabled
 *
 * Usage (from system/):
 *   FM1BOX_OUT=out-composer pnpm --filter @fm1box/desktop exec electron-vite build --config ../../packages/composer/e2e/electron.vite.composer.config.mjs
 *   FM1BOX_OUT=out-composer node scripts/e2e.mjs 40-
 * Never used for shipping builds.
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const DESKTOP = resolve(HERE, '../../../apps/desktop');
const desktopRequire = createRequire(resolve(DESKTOP, 'package.json'));
const react = (await import(pathToFileURL(desktopRequire.resolve('@vitejs/plugin-react')).href)).default;
const OUT = process.env.FM1BOX_OUT || 'out-composer';
if (OUT === 'out') throw new Error('The private composer build must not write the shared out/ folder: set FM1BOX_OUT (e.g. out-composer).');
const VERSION = JSON.parse(readFileSync(resolve(DESKTOP, 'package.json'), 'utf8')).version;
const define = { __FM1BOX_VERSION__: JSON.stringify(VERSION) };

/** The exact lines the PM adds to the shared files (applied here in memory only). */
export const WIRING = {
  servicesImports: [
    "import { registerComposerTools } from '@fm1box/composer/node';",
    "import { registerTwinTools } from '@fm1box/twin/node';",
    "import twinWasmPath from '@fm1box/twin/assets/fm1_web.wasm?asset';",
  ],
  /** Before the anatomy wire: a handle on the anatomy service. */
  anatomyHandleDecl: '  let anatomyService: ReturnType<typeof createAnatomyService> | null = null;',
  /** Inside the anatomy wire, right after registerAnatomyTools(registry, a): */
  anatomyHandleSet: ' anatomyService = a;',
  servicesWire: [
    "  await wire(ctx, 'composer', () => { registerComposerTools(registry, host, { anatomy: anatomyService }); });",
    "  await wire(ctx, 'twin', () => { const twin = registerTwinTools(registry, host, { workerPath: join(__dirname, 'twin-worker.js'), wasmPath: twinWasmPath }); ctx.onBeforeQuit(() => twin.dispose()); });",
  ],
  registryImport: "import { registerComposerUi, composerCss } from '@fm1box/composer/ui';",
  registryEntry: "['composer', registerComposerUi, composerCss],",
};

const norm = (p) => p.replace(/\\/g, '/');
function composerWiring() {
  return {
    name: 'fm1box-private-composer-wiring',
    enforce: 'pre',
    transform(code, id) {
      const file = norm(id.split('?')[0]);
      if (file.endsWith('/apps/desktop/src/main/services.ts')) {
        if (code.includes('registerComposerTools')) return null; // the PM has wired it: build as is
        let out = code;
        const firstImport = out.indexOf('\nimport ');
        const imports = WIRING.servicesImports.filter((l) => !(l.includes('registerTwinTools') && out.includes('registerTwinTools')) && !(l.includes('twinWasmPath') && out.includes('twinWasmPath')));
        out = out.slice(0, firstImport + 1) + imports.join('\n') + '\n' + out.slice(firstImport + 1);
        const anat = out.indexOf("  await wire(ctx, 'anatomy'");
        if (anat < 0) throw new Error('private composer wiring: the anatomy wire was not found in services.ts');
        out = out.slice(0, anat) + WIRING.anatomyHandleDecl + '\n' + out.slice(anat);
        const reg = out.indexOf('registerAnatomyTools(registry, a);');
        if (reg < 0) throw new Error('private composer wiring: registerAnatomyTools(registry, a) not found');
        out = out.slice(0, reg + 'registerAnatomyTools(registry, a);'.length) + WIRING.anatomyHandleSet + out.slice(reg + 'registerAnatomyTools(registry, a);'.length);
        const at = out.lastIndexOf('\n  return host;\n}');
        if (at < 0) throw new Error('private composer wiring: "return host;" not found in services.ts');
        const wires = WIRING.servicesWire.filter((l) => !(l.includes("'twin'") && code.includes('registerTwinTools')));
        return out.slice(0, at) + '\n' + wires.join('\n') + out.slice(at);
      }
      if (file.endsWith('/apps/desktop/src/renderer/src/registry.ts')) {
        if (/^import \{ registerComposerUi/m.test(code)) return null;
        const out = code.replace("// import { registerComposerUi } from '@fm1box/composer/ui';", WIRING.registryImport).replace("// ['composer', registerComposerUi],", WIRING.registryEntry);
        if (out === code) throw new Error('private composer wiring: the commented composer lines were not found in registry.ts');
        return out;
      }
      return null;
    },
  };
}

export default {
  main: {
    root: DESKTOP,
    define,
    plugins: [composerWiring()],
    build: { outDir: resolve(DESKTOP, `${OUT}/main`), lib: { entry: { index: resolve(DESKTOP, 'src/main/index.ts'), 'anatomy-worker': resolve(DESKTOP, '../../packages/anatomy/src/worker.ts'), 'twin-worker': resolve(DESKTOP, '../../packages/twin/src/twin.worker.ts') }, formats: ['cjs'] } },
  },
  preload: {
    root: DESKTOP,
    define,
    build: { outDir: resolve(DESKTOP, `${OUT}/preload`), lib: { entry: resolve(DESKTOP, 'src/preload/index.ts'), formats: ['cjs'] } },
  },
  renderer: {
    root: resolve(DESKTOP, 'src/renderer'),
    plugins: [composerWiring(), react()],
    build: { outDir: resolve(DESKTOP, `${OUT}/renderer`), minify: true, rollupOptions: { input: resolve(DESKTOP, 'src/renderer/index.html') } },
  },
};

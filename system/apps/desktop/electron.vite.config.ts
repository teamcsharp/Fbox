import { defineConfig } from 'electron-vite';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// FM1BOX_OUT selects a private build output directory (default "out") so parallel builds do not collide.
const OUT = process.env.FM1BOX_OUT || 'out';
// The product version comes from this package; outside a packaged build Electron would report its own version.
const VERSION = JSON.parse(readFileSync(resolve(__dirname, 'package.json'), 'utf8')).version as string;
const define = { __FM1BOX_VERSION__: JSON.stringify(VERSION) };

export default defineConfig({
  main: {
    define,
    build: { outDir: `${OUT}/main`, lib: {
        // Extra entries are worker_threads scripts that main-process services start by file path.
        entry: { index: resolve(__dirname, 'src/main/index.ts'), 'anatomy-worker': resolve(__dirname, '../../packages/anatomy/src/worker.ts'), 'twin-worker': resolve(__dirname, '../../packages/twin/src/twin.worker.ts') },
        formats: ['cjs'],
      } },
  },
  preload: {
    define,
    build: { outDir: `${OUT}/preload`, lib: { entry: resolve(__dirname, 'src/preload/index.ts'), formats: ['cjs'] } },
  },
  renderer: {
    root: resolve(__dirname, 'src/renderer'),
    plugins: [react()],
    build: { outDir: resolve(__dirname, `${OUT}/renderer`), minify: true, rollupOptions: { input: resolve(__dirname, 'src/renderer/index.html') } },
  },
});

import { defineConfig } from 'electron-vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';

// FM1BOX_OUT selects a private build output directory (default "out") so parallel builds do not collide.
const OUT = process.env.FM1BOX_OUT || 'out';

export default defineConfig({
  main: {
    build: { outDir: `${OUT}/main`, lib: { entry: resolve(__dirname, 'src/main/index.ts'), formats: ['cjs'] } },
  },
  preload: {
    build: { outDir: `${OUT}/preload`, lib: { entry: resolve(__dirname, 'src/preload/index.ts'), formats: ['cjs'] } },
  },
  renderer: {
    root: resolve(__dirname, 'src/renderer'),
    plugins: [react()],
    build: { outDir: resolve(__dirname, `${OUT}/renderer`), minify: true, rollupOptions: { input: resolve(__dirname, 'src/renderer/index.html') } },
  },
});

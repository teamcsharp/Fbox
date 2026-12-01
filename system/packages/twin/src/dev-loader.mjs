/**
 * Development/test-only module hooks for running the Twin worker straight from the TypeScript sources
 * (vitest, `node` without a bundler). The packaged app never loads this file: there the worker is a
 * bundle produced by electron-vite (`@fm1box/twin/worker?modulePath`).
 *
 * It makes plain Node able to import workspace sources: extensionless relative imports, `.json` imports
 * and TypeScript syntax (via node:module stripTypeScriptTypes in transform mode).
 */
import { registerHooks, stripTypeScriptTypes } from 'node:module';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

const EXTENSIONS = ['.ts', '.tsx', '/index.ts'];

process.removeAllListeners('warning');
process.on('warning', (w) => { if (w.name !== 'ExperimentalWarning') console.warn(w); });

registerHooks({
  resolve(specifier, context, next) {
    if ((specifier.startsWith('.') || specifier.startsWith('file:')) && context.parentURL?.startsWith('file:')) {
      const base = fileURLToPath(new URL(specifier, context.parentURL));
      if (!existsSync(base) || statSync(base).isDirectory()) {
        for (const ext of EXTENSIONS) {
          if (existsSync(base + ext)) return { url: pathToFileURL(base + ext).href, shortCircuit: true };
        }
      }
    }
    return next(specifier, context);
  },
  load(url, context, next) {
    if (url.startsWith('file:') && !url.includes('/node_modules/')) {
      if (/\.tsx?$/.test(url)) {
        const source = readFileSync(fileURLToPath(url), 'utf8');
        return { format: 'module', source: stripTypeScriptTypes(source, { mode: 'transform' }), shortCircuit: true };
      }
      if (url.endsWith('.json')) {
        return { format: 'module', source: `export default ${readFileSync(fileURLToPath(url), 'utf8')}`, shortCircuit: true };
      }
    }
    return next(url, context);
  },
});

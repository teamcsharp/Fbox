#!/usr/bin/env node
/**
 * Opt-in evidence run of @fm1box/anatomy: analyse every firmware in the local corpus (vendor/) on a pool of worker
 * threads and regenerate system/tests/results/firmware-matrix.json and docs/firmware-compatibility.md.
 *
 *   node system/packages/anatomy/scripts/firmware-matrix.mjs [--workers N] [--cold]
 *
 * --cold empties the persistent analysis cache (system/.cache/anatomy-matrix) first, to measure a full run.
 * The run goes through vitest (packages/anatomy/src/corpus.evidence.test.ts) so the workspace's TypeScript
 * resolution is the same as the unit suite's; the shared unit-results.json is not touched.
 */
import { spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const systemRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const args = process.argv.slice(2);
const env = { ...process.env, FM1BOX_ANATOMY_MATRIX: '1' };
const w = args.indexOf('--workers');
if (w >= 0 && args[w + 1]) env.FM1BOX_ANATOMY_WORKERS = args[w + 1];
if (args.includes('--cold')) rmSync(join(systemRoot, '.cache', 'anatomy-matrix'), { recursive: true, force: true });
const t0 = Date.now();
const r = spawnSync('pnpm', ['exec', 'vitest', 'run', 'packages/anatomy/src/corpus.evidence.test.ts', '--reporter=default'], { cwd: systemRoot, env, stdio: 'inherit', shell: process.platform === 'win32' });
console.log(`[firmware-matrix] finished in ${((Date.now() - t0) / 1000).toFixed(1)} s with exit code ${r.status}`);
process.exit(r.status ?? 1);

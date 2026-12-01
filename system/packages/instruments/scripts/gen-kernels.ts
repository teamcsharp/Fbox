/**
 * Regenerate the host kernels (src/generated/kernels.ts) and the C kernel library (native/fm1box_dsp.*)
 * from the FKL definitions in src/kernels.ts.
 *
 *   cd system && pnpm exec jiti packages/instruments/scripts/gen-kernels.ts
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateKernelFiles } from '../src/gen-files';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
for (const [rel, content] of Object.entries(generateKernelFiles())) {
  const path = join(root, rel);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content.replace(/\r\n/g, '\n'), 'utf8');
  console.log(`wrote ${rel} (${content.length} bytes)`);
}

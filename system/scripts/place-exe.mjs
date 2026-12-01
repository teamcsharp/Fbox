// Copies the portable single-file build to the repository root as fbox.exe (user requirement).
import { copyFileSync, statSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const systemDir = resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
const src = resolve(systemDir, 'distribution/artifacts/fbox.exe');
const dest = resolve(systemDir, '..', 'fbox.exe');
if (!existsSync(src)) {
  console.error(`place-exe: ${src} not found`);
  process.exit(1);
}
copyFileSync(src, dest);
const sha256 = createHash('sha256').update(readFileSync(dest)).digest('hex');
const info = { file: 'fbox.exe', bytes: statSync(dest).size, sha256, builtAt: new Date().toISOString() };
writeFileSync(resolve(systemDir, 'distribution/artifacts/fbox.exe.json'), JSON.stringify(info, null, 2));
console.log(`place-exe: ${dest} (${(info.bytes / 1e6).toFixed(1)} MB) sha256=${sha256}`);

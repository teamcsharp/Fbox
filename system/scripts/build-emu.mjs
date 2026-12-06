// Builds the vendored fm1-emu core (system/native/fm1-emu, MIT) to WebAssembly and records provenance.
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const systemDir = resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
const src = resolve(systemDir, 'native/fm1-emu');
const targetDir = resolve(systemDir, '.cache/fm1-emu-target');
const outDir = resolve(systemDir, 'packages/twin/assets');
// Same flags as upstream web/build.sh: exported growable function table for the block JIT.
const env = { ...process.env, RUSTFLAGS: '-Cllvm-args=-inline-threshold=2000 -Clink-arg=--export-table -Clink-arg=--growable-table' };
execFileSync('cargo', ['build', '--release', '--offline', '-p', 'fm1-web', '--target', 'wasm32-unknown-unknown', '--manifest-path', resolve(src, 'Cargo.toml'), '--target-dir', targetDir], { stdio: 'inherit', env });
mkdirSync(outDir, { recursive: true });
const built = resolve(targetDir, 'wasm32-unknown-unknown/release/fm1_web.wasm');
const out = resolve(outDir, 'fm1_web.wasm');
copyFileSync(built, out);
const rustc = execFileSync('rustc', ['--version']).toString().trim();
const info = {
  file: 'fm1_web.wasm', bytes: statSync(out).size, sha256: createHash('sha256').update(readFileSync(out)).digest('hex'),
  upstream: 'https://github.com/joakimeriksson/fm1-emu', commit: '364138f70a030d95d2003dbf16f5d191ffaffe01', version: '0.5.1', license: 'MIT',
  localPatches: ['wasm-wide-arithmetic: inline route 21 multiply/accumulate and non-saturating immediate shifts with exact flags and interpreter differential self-tests'],
  rustc, target: 'wasm32-unknown-unknown', builtAt: new Date().toISOString(),
};
writeFileSync(resolve(outDir, 'fm1_web.wasm.json'), JSON.stringify(info, null, 2) + '\n');
console.log(`fm1_web.wasm ${(info.bytes / 1e6).toFixed(2)} MB sha256=${info.sha256}`);

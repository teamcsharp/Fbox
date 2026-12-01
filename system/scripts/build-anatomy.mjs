// Builds FM1box's own pi32v2 disassembler crate (system/native/fm1box-anatomy) to WebAssembly and records provenance.
// It path-depends on the vendored, unmodified fm1-emu crates (fm1-isa, fm1-core; MIT) and has no third-party crates.
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const systemDir = resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
const src = resolve(systemDir, 'native/fm1box-anatomy');
const targetDir = resolve(systemDir, '.cache/fm1box-anatomy-target');
const outDir = resolve(systemDir, 'packages/anatomy/assets');
execFileSync('cargo', ['build', '--release', '--offline', '--target', 'wasm32-unknown-unknown', '--manifest-path', resolve(src, 'Cargo.toml'), '--target-dir', targetDir], { stdio: 'inherit' });
mkdirSync(outDir, { recursive: true });
const built = resolve(targetDir, 'wasm32-unknown-unknown/release/fm1box_anatomy.wasm');
const out = resolve(outDir, 'fm1box_anatomy.wasm');
copyFileSync(built, out);
const rustc = execFileSync('rustc', ['--version']).toString().trim();
const sha = (p) => createHash('sha256').update(readFileSync(p)).digest('hex');
const emu = { upstream: 'https://github.com/joakimeriksson/fm1-emu', commit: '364138f70a030d95d2003dbf16f5d191ffaffe01', version: '0.5.1', license: 'MIT' };
const info = {
  file: 'fm1box_anatomy.wasm', bytes: statSync(out).size, sha256: sha(out), abi: 1,
  crate: 'system/native/fm1box-anatomy', crateVersion: '0.1.0', sourceSha256: sha(resolve(src, 'src/lib.rs')),
  dependsOn: [
    { crate: 'fm1-isa', path: 'system/native/fm1-emu/crates/fm1-isa', ...emu },
    { crate: 'fm1-core', path: 'system/native/fm1-emu/crates/fm1-core', ...emu },
  ],
  thirdPartyCrates: 0, rustc, target: 'wasm32-unknown-unknown', builtAt: new Date().toISOString(),
};
writeFileSync(resolve(outDir, 'fm1box_anatomy.wasm.json'), JSON.stringify(info, null, 2) + '\n');
console.log(`fm1box_anatomy.wasm ${(info.bytes / 1e6).toFixed(2)} MB sha256=${info.sha256}`);

// Builds FM1box's native ROM-mode helper (system/native/fm1box-usb, std + OS FFI, no third-party crates) for the
// HOST platform, checks the built binary offline (hello + selftest: nothing is sent to any device), copies it to
// packages/bridge/assets/bin/<platform>-<arch>/fm1box-usb[.exe] and writes fm1box-usb.json (provenance) beside it.
// The test-only simulator binary (fm1box-usb-sim, feature "sim") is never built or copied here.
// Spec: docs/device-io-design.md section 3.1. The helper has NOT been validated against a physical FM-1.
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const systemDir = resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
const src = resolve(systemDir, 'native/fm1box-usb');
const targetDir = resolve(systemDir, '.cache/fm1box-usb-target');

const platformKey = { 'win32:x64': 'win32-x64', 'linux:x64': 'linux-x64', 'linux:arm64': 'linux-arm64' }[`${process.platform}:${process.arch}`];
if (!platformKey) {
  console.error(`fm1box-usb: no backend for ${process.platform}-${process.arch} (macOS is unsupported in v1; see the crate README)`);
  process.exit(1);
}
const exeName = process.platform === 'win32' ? 'fm1box-usb.exe' : 'fm1box-usb';
const outDir = resolve(systemDir, 'packages/bridge/assets/bin', platformKey);

// Shipped build: real backend only, no features.
execFileSync('cargo', ['build', '--release', '--offline', '--bin', 'fm1box-usb', '--manifest-path', resolve(src, 'Cargo.toml'), '--target-dir', targetDir], { stdio: 'inherit' });
const built = resolve(targetDir, 'release', exeName);

// Offline check of the built binary: hello must be the read-only real helper and selftest must pass.
const run = spawnSync(built, [], { input: '{"id":1,"cmd":"selftest"}\n{"id":2,"cmd":"quit"}\n', encoding: 'utf8', timeout: 20000, windowsHide: true });
const lines = (run.stdout ?? '').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const hello = lines[0] ?? {};
const selftest = lines.find((l) => l.id === 1);
const problems = [];
if (run.status !== 0) problems.push(`exit ${run.status}`);
if (hello.ev !== 'hello' || hello.proto !== 1 || hello.helper !== 'fm1box-usb') problems.push('bad hello');
if (hello.write_compiled !== false || (hello.features ?? ['?']).length !== 0) problems.push('hello is not the read-only, feature-free build');
if (hello.backend !== 'scsi-passthrough') problems.push(`backend ${hello.backend}`);
if (!selftest?.ok || selftest.result?.ok !== true) problems.push('selftest failed');
if (problems.length) {
  console.error(`fm1box-usb: built binary rejected: ${problems.join('; ')}`);
  process.exit(1);
}

mkdirSync(outDir, { recursive: true });
const out = resolve(outDir, exeName);
copyFileSync(built, out);

const sha = (buf) => createHash('sha256').update(buf).digest('hex');
// Source hash: every file of the crate that goes into the build, in sorted relative-path order, as
// "<path>\0<bytes>\0" (tests and README excluded).
const sourceFiles = [];
const walk = (dir) => {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith('.rs')) sourceFiles.push(p);
  }
};
walk(resolve(src, 'src'));
sourceFiles.push(resolve(src, 'Cargo.toml'), resolve(src, 'protocol-v1.json'));
const rel = (p) => relative(src, p).split('\\').join('/');
sourceFiles.sort((a, b) => (rel(a) < rel(b) ? -1 : rel(a) > rel(b) ? 1 : 0));
const srcHash = createHash('sha256');
for (const f of sourceFiles) {
  srcHash.update(rel(f)).update('\0').update(readFileSync(f)).update('\0');
}

const rustc = execFileSync('rustc', ['--version']).toString().trim();
const host = /host: (\S+)/.exec(execFileSync('rustc', ['-vV']).toString())?.[1] ?? 'unknown';
const backends = { 'win32-x64': 'not-built', 'linux-x64': 'not-built', 'linux-arm64': 'not-built', darwin: 'unsupported' };
backends[platformKey] = 'built';
const info = {
  file: exeName, bytes: statSync(out).size, sha256: sha(readFileSync(out)),
  crate: 'system/native/fm1box-usb', crateVersion: '0.1.0', proto: 1, features: [], thirdPartyCrates: 0,
  sourceSha256: srcHash.digest('hex'), sourceFiles: sourceFiles.length,
  rustc, target: host, builtAt: new Date().toISOString(), platformKey,
  backends,
  selftest: { ok: true, checks: selftest.result.checks.length },
  validatedOnHardware: false,
  note: 'Read-only helper. Not validated against a physical FM-1. Simulator tests show conformance to third-party mocks only.',
};
writeFileSync(resolve(outDir, 'fm1box-usb.json'), JSON.stringify(info, null, 2) + '\n');
console.log(`${exeName} ${(info.bytes / 1024).toFixed(0)} KiB sha256=${info.sha256} -> ${relative(systemDir, out)}`);

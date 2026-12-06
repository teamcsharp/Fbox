// Generates apps/desktop/resources (read-only data shipped with the app, served as host.resourcesDir).
import './build-docs-kit.mjs';
//   hub/  first-run seed of the firmware catalogs, from the discovery snapshots. Local dev-machine paths
//         are stripped; nothing here is firmware, only catalog metadata (the thefirmwarehub.com catalog is
//         CC BY 4.0; attribution is shown in the Hub browser).
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const systemDir = resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
const discovery = resolve(systemDir, '../docs/discovery');
const out = resolve(systemDir, 'apps/desktop/resources/hub');
mkdirSync(out, { recursive: true });

const isLocalPath = (v) => typeof v === 'string' && (/^[a-zA-Z]:[\\/]/.test(v) || v.startsWith('/c/') || v.includes('_tools'));
const strip = (v) => {
  if (Array.isArray(v)) return v.map(strip).filter((x) => x !== undefined);
  if (v && typeof v === 'object') {
    const o = {};
    for (const [k, x] of Object.entries(v)) {
      if (k === 'localPath' || k === 'extractedPath') continue;
      const y = strip(x);
      if (y !== undefined) o[k] = y;
    }
    return o;
  }
  return isLocalPath(v) ? undefined : v;
};

for (const name of ['firmware-hub-catalog.json', 'firmware-sources-catalog.json']) {
  const data = strip(JSON.parse(readFileSync(resolve(discovery, name), 'utf8')));
  const text = JSON.stringify(data);
  const markers = [userInfo().username, homedir(), homedir().split('\\').join('/')].filter((m) => m && m.length >= 3);
  if (/[a-zA-Z]:\\\\_tools/i.test(text) || markers.some((m) => text.toLowerCase().includes(m.toLowerCase()))) throw new Error(`${name}: a local path or user name survived stripping`);
  writeFileSync(resolve(out, name), text);
  console.log(`resources/hub/${name} (${(text.length / 1024).toFixed(0)} KiB)`);
}

// docs/  customer-facing documentation and licence notices (never the internal backlog, discovery notes,
//        risk register or traceability matrix). Used in-app and by File > Export customer copy.
const docsOut = resolve(systemDir, 'apps/desktop/resources/docs');
rmSync(docsOut, { recursive: true, force: true });
mkdirSync(resolve(docsOut, 'third-party'), { recursive: true });
const CUSTOMER_DOCS = ['changelog.md', 'first-firmware.md', 'setup.md', 'recovery.md', 'licenses.md', 'hardware-profiles.md', 'firmware-compatibility.md', 'user-guide.md', 'emulation-analysis.md', 'mcp-reference.md', 'release.md'];
for (const name of CUSTOMER_DOCS) {
  const src = resolve(systemDir, '../docs', name);
  if (!existsSync(src)) { console.log(`resources/docs/${name} — not written yet, skipped`); continue; }
  const text = readFileSync(src, 'utf8');
  if (/[a-zA-Z]:\\_tools|\\Users\\/i.test(text)) throw new Error(`${name}: contains a local path and cannot ship`);
  writeFileSync(resolve(docsOut, name), text);
  console.log(`resources/docs/${name}`);
}
copyFileSync(resolve(systemDir, 'native/fm1-emu/LICENSE'), resolve(docsOut, 'third-party/fm1-emu-LICENSE.txt'));
copyFileSync(resolve(systemDir, 'native/fm1-emu/UPSTREAM.md'), resolve(docsOut, 'third-party/fm1-emu-UPSTREAM.md'));

// docs/reference/  generated API reference (docstrings of every package) + coverage counts (OP-13).
// Regenerated here because the docs/ folder above was just rebuilt from scratch.
execFileSync(process.execPath, [resolve(systemDir, 'scripts/gen-api-docs.mjs')], { stdio: 'inherit' });
for (const name of readdirSync(resolve(docsOut, 'reference'))) {
  const text = readFileSync(resolve(docsOut, 'reference', name), 'utf8');
  if (/[a-zA-Z]:\\{1,2}_tools|\\{1,2}Users\\{1,2}|\/home\/[^/]+\//.test(text)) throw new Error(`reference/${name}: contains a local path and cannot ship`);
}
console.log('resources/docs/reference/ (API reference and coverage)');

// Build inputs that the packaged app needs to compile firmware (dev checkouts read them in place):
//   sdk/native, canvas/native, motion/native, instruments/native   fBox's own C sources
//   platforms/felucca-bsp   the pinned MPL-2.0 target platform (only when the pinned tree is present)
//   native/<platform>-<arch>   the fm1box-usb helper with its provenance
import { cpSync } from 'node:fs';
const resRoot = resolve(systemDir, 'apps/desktop/resources');
mkdirSync(resolve(resRoot, 'media'), {recursive:true});
copyFileSync(resolve(systemDir, 'scripts/media-analyze.py'), resolve(resRoot, 'media/media-analyze.py'));
copyFileSync(resolve(systemDir, 'scripts/mcp-launcher.mjs'), resolve(resRoot, 'mcp-launcher.mjs'));
for (const pkg of ['sdk', 'canvas', 'motion', 'instruments']) {
  const src = resolve(systemDir, 'packages', pkg, 'native');
  if (!existsSync(src)) continue;
  rmSync(resolve(resRoot, pkg), { recursive: true, force: true });
  cpSync(src, resolve(resRoot, pkg, 'native'), { recursive: true, filter: (p) => !/[\\/](build|target|\.cache)([\\/]|$)/.test(p) });
  console.log(`resources/${pkg}/native`);
}
{
  const cacheDir = resolve(systemDir, '.cache/build');
  const bsp = existsSync(cacheDir) ? readdirSync(cacheDir).filter((d) => d.startsWith('felucca-bsp@')).sort().pop() : undefined;
  rmSync(resolve(resRoot, 'platforms'), { recursive: true, force: true });
  if (bsp) {
    cpSync(resolve(cacheDir, bsp), resolve(resRoot, 'platforms', 'felucca-bsp'), { recursive: true, filter: (p) => !/[\\/](\.git|build|out)([\\/]|$)/.test(p) });
    console.log(`resources/platforms/felucca-bsp (from ${bsp}; MPL-2.0, licence file included in the tree)`);
  } else {
    console.log('resources/platforms/felucca-bsp — pinned tree not present in .cache/build; packaged builds will report platform_missing');
  }
}
{
  const binRoot = resolve(systemDir, 'packages/bridge/assets/bin');
  rmSync(resolve(resRoot, 'native'), { recursive: true, force: true });
  if (existsSync(binRoot)) {
    for (const key of readdirSync(binRoot)) {
      cpSync(resolve(binRoot, key), resolve(resRoot, 'native', key), { recursive: true });
      console.log(`resources/native/${key}`);
    }
  }
}
{
  const wasm = resolve(systemDir, 'packages/anatomy/assets');
  rmSync(resolve(resRoot, 'anatomy'), { recursive: true, force: true });
  if (existsSync(wasm)) { cpSync(wasm, resolve(resRoot, 'anatomy'), { recursive: true }); console.log('resources/anatomy (disassembler wasm)'); }
}
{
  rmSync(resolve(resRoot, 'twin'), { recursive: true, force: true });
  cpSync(resolve(systemDir, 'packages/twin/assets'), resolve(resRoot, 'twin'), { recursive: true });
  console.log('resources/twin (emulator wasm)');
}

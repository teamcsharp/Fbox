// Generates apps/desktop/resources (read-only data shipped with the app, served as host.resourcesDir).
//   hub/  first-run seed of the firmware catalogs, from the discovery snapshots. Local dev-machine paths
//         are stripped; nothing here is firmware, only catalog metadata (the thefirmwarehub.com catalog is
//         CC BY 4.0; attribution is shown in the Hub browser).
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
const CUSTOMER_DOCS = ['changelog.md', 'setup.md', 'recovery.md', 'licenses.md', 'hardware-profiles.md', 'firmware-compatibility.md', 'user-guide.md', 'release.md'];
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

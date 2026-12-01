// Generates apps/desktop/resources (read-only data shipped with the app, served as host.resourcesDir).
//   hub/  first-run seed of the firmware catalogs, from the discovery snapshots. Local dev-machine paths
//         are stripped; nothing here is firmware, only catalog metadata (the thefirmwarehub.com catalog is
//         CC BY 4.0; attribution is shown in the Hub browser).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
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
  if (/[a-zA-Z]:\\\\_tools|Ehm Ecks/i.test(text)) throw new Error(`${name}: a local path survived stripping`);
  writeFileSync(resolve(out, name), text);
  console.log(`resources/hub/${name} (${(text.length / 1024).toFixed(0)} KiB)`);
}

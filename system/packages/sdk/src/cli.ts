/**
 * Developer CLI for the SDK services (not shipped in the app; the app uses the same code through tools).
 *
 *   pnpm exec jiti packages/sdk/src/cli.ts status
 *   pnpm exec jiti packages/sdk/src/cli.ts provision <toolchain-id> [--force]
 *   pnpm exec jiti packages/sdk/src/cli.ts harvest <package.fwsc>
 *   pnpm exec jiti packages/sdk/src/cli.ts reference <dinghy|hwtest|fm1-open|all>
 *   pnpm exec jiti packages/sdk/src/cli.ts template
 *   pnpm exec jiti packages/sdk/src/cli.ts project     (designed project: screens + transition + instrument)
 *
 * Toolchains live in system/.cache/toolchains (git-ignored); evidence goes to system/tests/results/.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ToolFailure } from '@fm1box/tools';
import { TOOLCHAINS } from './toolchains';
import { ToolchainManager } from './node/toolchain';

const here = dirname(fileURLToPath(import.meta.url));
/** Absolute path of the monorepo's `system` directory (three levels above this file). */
export const SYSTEM_DIR = resolve(here, '../../..');
/** Managed toolchain root for development: `system/.cache/toolchains` (git-ignored). */
export const DEV_TOOLCHAINS = resolve(SYSTEM_DIR, '.cache/toolchains');
/** Where evidence files are written: `system/tests/results`. */
export const RESULTS_DIR = resolve(SYSTEM_DIR, 'tests/results');

/**
 * A `ToolchainManager` for the developer CLI: managed root and settings.json under `DEV_TOOLCHAINS`,
 * the global `fetch`, and log lines printed to the console.
 */
export function devManager(): ToolchainManager {
  return new ToolchainManager({
    managedRoots: [DEV_TOOLCHAINS],
    settingsFile: resolve(DEV_TOOLCHAINS, 'settings.json'),
    fetch: (url, init) => fetch(url, init),
    log: (level, message) => console.log(`[${level}] ${message}`),
  });
}

async function writeToolchainEvidence(manager: ToolchainManager, extra: Record<string, unknown> = {}): Promise<void> {
  const statuses = await manager.statusAll();
  mkdirSync(RESULTS_DIR, { recursive: true });
  let previous: Record<string, unknown> = {};
  try { previous = JSON.parse((await import('node:fs')).readFileSync(resolve(RESULTS_DIR, 'build-toolchains.json'), 'utf8')); } catch { /* first run */ }
  const provisioning = { ...((previous.provisioning as object) ?? {}), ...extra };
  writeFileSync(resolve(RESULTS_DIR, 'build-toolchains.json'), JSON.stringify({
    generatedAt: new Date().toISOString(),
    host: { platform: process.platform, arch: process.arch, node: process.version },
    managedRoot: 'system/.cache/toolchains (git-ignored; never committed or redistributed)',
    toolchains: statuses.map((s) => {
      const def = TOOLCHAINS.find((t) => t.id === s.id)!;
      return {
        id: s.id, name: s.name, version: s.version, role: s.role, state: s.state, origin: s.origin,
        root: s.root ? s.root.replace(SYSTEM_DIR, 'system').replace(/\\/g, '/') : null,
        filesChecked: s.checked, filesMatched: s.matched, mismatches: s.mismatches, identity: s.identity,
        contractFrom: def.contractFrom, contractEvidence: def.contractEvidence, contract: s.state === 'found' && def.contractFrom !== 'install-lock' ? def.contract : undefined,
        archive: def.archives.find((a) => a.host === manager.hostKey) ?? null,
        redistributable: def.redistributable, licence: def.licence, remediation: s.remediation,
      };
    }),
    provisioning,
  }, null, 2));
}

async function main(argv: string[]): Promise<number> {
  const [cmd, ...rest] = argv;
  const manager = devManager();
  if (cmd === 'status') {
    for (const s of await manager.statusAll()) console.log(`${s.id.padEnd(24)} ${s.state.padEnd(16)} ${s.root ?? ''} ${s.state === 'found' ? `${s.matched}/${s.checked} files` : s.remediation ?? ''}`);
    await writeToolchainEvidence(manager);
    return 0;
  }
  if (cmd === 'provision') {
    const id = rest[0];
    let last = '';
    const r = await manager.provision(id, { force: rest.includes('--force'), onProgress: (f, m) => { if (m !== last && (last = m)) console.log(`  ${(f * 100).toFixed(0).padStart(3)}% ${m}`); } });
    console.log(JSON.stringify({ root: r.root, state: r.status.state, steps: r.steps }, null, 2));
    await writeToolchainEvidence(manager, { [id]: { at: new Date().toISOString(), steps: r.steps, download: r.download ?? null } });
    return 0;
  }
  if (cmd === 'harvest') {
    const r = await manager.harvestPackResources(resolve(rest[0]));
    console.log(JSON.stringify({ root: r.root, state: r.status.state, steps: r.steps }, null, 2));
    await writeToolchainEvidence(manager, { [r.id]: { at: new Date().toISOString(), steps: r.steps } });
    return 0;
  }
  if (cmd === 'reference' || cmd === 'template') {
    const mod = await import('./node/reference-cli');
    return mod.run(cmd, rest, manager);
  }
  if (cmd === 'project') {
    const mod = await import('./node/project-cli');
    return mod.run(rest, manager);
  }
  console.error('usage: cli.ts status | provision <id> [--force] | harvest <fwsc> | reference <name> | template | project');
  return 2;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((c) => process.exit(c), (e) => {
    if (e instanceof ToolFailure) console.error(`ERROR ${e.error.code}: ${e.error.message}\n  hint: ${e.error.hint ?? '-'}\n  details: ${JSON.stringify(e.error.details ?? null)}`);
    else console.error(e);
    process.exit(1);
  });
}

// Changelog maintenance (docs/changelog.md is the single markdown source; see packages/editor/src/changelog.ts).
//
//   node scripts/changelog.mjs add "area: what changed" [--section Fixes] [--version 0.2.0]
//       Adds one entry under the current app version (creating the release when the version is new).
//   node scripts/changelog.mjs check [--strict]
//       Verifies the file parses cleanly, its newest release equals the app version, and reports product
//       commits made after the changelog was last updated. --strict exits 1 when such commits exist
//       (used by the release packaging step so a build can never ship with a stale changelog).
//   node scripts/changelog.mjs list
//       Prints the releases and entry counts.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const systemDir = resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
const repo = resolve(systemDir, '..');
const file = resolve(repo, 'docs/changelog.md');
const appVersion = JSON.parse(readFileSync(resolve(systemDir, 'apps/desktop/package.json'), 'utf8')).version;

// The parser is TypeScript shared with the app; Node 24 strips its (erasable) type syntax natively.
const loadModel = () => import(pathToFileURL(resolve(systemDir, 'packages/editor/src/changelog.ts')).href);
const { parseChangelog, addChangelogEntry } = await loadModel();
const args = process.argv.slice(2);
const cmd = args[0];
const flag = (name) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };
const today = () => { const d = new Date(); return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`; };
const git = (a) => { try { return execFileSync('git', a, { cwd: repo, encoding: 'utf8' }).trim(); } catch { return null; } };

if (cmd === 'add') {
  const text = args.slice(1).filter((a, i, all) => !a.startsWith('--') && !(all[i - 1] ?? '').startsWith('--')).join(' ').trim();
  if (!text) { console.error('usage: changelog.mjs add "area: what changed" [--section S] [--version V]'); process.exit(2); }
  const before = readFileSync(file, 'utf8');
  const after = addChangelogEntry(before, { version: flag('version') ?? appVersion, date: today(), text, section: flag('section') });
  if (after === before) { console.log('already listed; nothing changed'); process.exit(0); }
  const parsed = parseChangelog(after);
  if (parsed.warnings.length) { console.error(parsed.warnings.map((w) => `line ${w.line}: ${w.message}`).join('\n')); process.exit(1); }
  writeFileSync(file, after);
  console.log(`added to ${flag('version') ?? appVersion}: ${text}`);
} else if (cmd === 'check') {
  const log = parseChangelog(readFileSync(file, 'utf8'));
  const problems = log.warnings.map((w) => `line ${w.line}: ${w.message}`);
  if (!log.releases.length) problems.push('no releases');
  else if (log.releases[0].version !== appVersion) problems.push(`newest release is ${log.releases[0].version} but the app version is ${appVersion}`);
  for (const r of log.releases) { if (!r.date) problems.push(`release ${r.version} has no date`); if (!r.items.length) problems.push(`release ${r.version} has no entries`); }
  const last = git(['log', '-1', '--format=%H', '--', 'docs/changelog.md']);
  let stale = [];
  if (last) {
    const out = git(['log', '--format=%h %s', `${last}..HEAD`, '--', 'system/apps', 'system/packages', 'system/native', 'fbox.sh']);
    stale = out ? out.split('\n').filter(Boolean) : [];
  }
  console.log(`changelog: ${log.releases.length} release(s), ${log.releases.reduce((n, r) => n + r.items.length, 0)} entries, newest ${log.releases[0]?.version ?? '-'}`);
  if (stale.length) console.log(`${stale.length} product commit(s) since the changelog was last updated:\n${stale.map((s) => `  ${s}`).join('\n')}`);
  if (problems.length) { console.error(problems.map((p) => `  x ${p}`).join('\n')); process.exit(1); }
  // Release builds may include an uncommitted fix. Count real new entries, not whitespace or deletions.
  const committed = git(['show', 'HEAD:docs/changelog.md']);
  const previousEntries = new Set(committed ? parseChangelog(committed).releases.flatMap((r) => r.items.map((i) => i.text)) : []);
  const pendingEntries = committed ? log.releases.flatMap((r) => r.items).filter((i) => !previousEntries.has(i.text)) : [];
  if (pendingEntries.length) console.log(`changelog: ${pendingEntries.length} new working-tree entries cover the pending release`);
  if (stale.length && !pendingEntries.length && args.includes('--strict')) { console.error('  x the changelog is stale (run "changelog.mjs add …" for each change)'); process.exit(1); }
} else if (cmd === 'list') {
  for (const r of parseChangelog(readFileSync(file, 'utf8')).releases) console.log(`${r.version}  ${r.date ?? '(no date)'}  ${r.items.length} entries`);
} else {
  console.error('usage: changelog.mjs add|check|list'); process.exit(2);
}

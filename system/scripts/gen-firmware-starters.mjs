// Package original readable source, never execute upstream build scripts.
import { readFileSync, readdirSync, mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { resolve, join, extname } from 'node:path';
import { execFileSync } from 'node:child_process';
import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
const system = resolve(fileURLToPath(new URL('..', import.meta.url)));
const templates = JSON.parse(readFileSync(join(system, 'packages/composer/src/firmware-templates.json'), 'utf8'));
const output = join(system, 'apps/desktop/resources/starters');
mkdirSync(output, { recursive: true });
const extensions = new Set(['.c','.h','.cpp','.hpp','.cc','.s','.ld','.py','.sh','.bat','.ps1','.js','.mjs','.ts','.tsx','.json','.md','.txt','.toml','.yaml','.yml','.cmake','.mk','.inc','.in','.cfg','.ini','.css','.html']);
for (const template of templates) {
  const root = resolve(system, '../vendor/upstream', template.repo.replace('/', '__'));
  if (!existsSync(root)) throw new Error(`Missing source checkout: ${template.repo}`);
  const revision = execFileSync('git', ['-c', `safe.directory=${root.replaceAll('\\','/')}`, '-C', root, 'rev-parse', 'HEAD'], {encoding:'utf8'}).trim();
  const files = {}; const omitted = []; const submodules = [];
  function walk(dir, prefix = '') {
    for (const entry of readdirSync(dir, {withFileTypes:true})) {
      if (entry.name === '.git' || ['node_modules','.venv','__pycache__'].includes(entry.name)) continue;
      const rel = prefix + entry.name; const full = join(dir, entry.name);
      if (entry.isSymbolicLink()) { omitted.push(rel); continue; }
      if (entry.isDirectory()) { walk(full, rel + '/'); continue; }
      if (!extensions.has(extname(entry.name).toLowerCase()) && !/^(LICENSE|LICENCE|COPYING|NOTICE|AUTHORS|Makefile|CMakeLists|\.gitmodules)/i.test(entry.name)) { omitted.push(rel); continue; }
      const bytes = readFileSync(full);
      if (bytes.length > 4 * 1024 * 1024 || bytes.includes(0)) { omitted.push(rel); continue; }
      files[rel] = bytes.toString('utf8');
    }
  }
  walk(root);
  if (files['.gitmodules']) submodules.push(files['.gitmodules']);
  const tree = execFileSync('git', ['-c', `safe.directory=${root.replaceAll('\\','/')}`, '-C', root, 'ls-tree', '-r', 'HEAD'], {encoding:'utf8'});
  for (const row of tree.split('\n')) if (row.startsWith('160000 ')) {
    const [, revision, path] = /^160000 commit (\w+)\t(.+)$/.exec(row) ?? [];
    submodules.push(`${path}: pinned ${revision}; ${Object.keys(files).some(f=>f.startsWith(path+'/'))?'readable files included':'dependency not included'}`);
  }
  const manifest = {...template, revision, url:`https://github.com/${template.repo}/tree/${revision}`, files, omitted, submodules,
    note:'Original readable source snapshot. Binary/media assets and oversized files are omitted (see omitted). External/submodule dependencies may need fetching at their upstream revisions. Inspect and edit freely; a complete upstream rebuild and hardware behaviour are not verified by this template.'};
  const bytes = gzipSync(Buffer.from(JSON.stringify(manifest)));
  writeFileSync(join(output, `${template.id}.json.gz`), bytes);
  console.log(`${template.name}: ${Object.keys(files).length} text files, ${omitted.length} omitted, ${revision.slice(0,12)}, ${bytes.length} bytes, sha256 ${createHash('sha256').update(bytes).digest('hex')}`);
}

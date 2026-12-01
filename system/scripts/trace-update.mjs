// PM helper: apply status/evidence updates to docs/requirements-traceability.md from a JSON list.
//   node scripts/trace-update.mjs updates.json
// Each update: { id, status, implementation?, test?, evidence?, note? } — fields replace the cell when given.
// Notes for BLOCKED rows are appended to the "Notes on blocked items" section as **ID**: text (required by
// check-traceability.mjs). Run check-traceability.mjs afterwards.
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('.', import.meta.url)), '../..');
const file = resolve(root, 'docs/requirements-traceability.md');
const updates = JSON.parse(readFileSync(process.argv[2], 'utf8'));
let md = readFileSync(file, 'utf8');
const lines = md.split(/\r?\n/);
const notes = [];
for (const u of updates) {
  const i = lines.findIndex((l) => l.startsWith(`| ${u.id} |`));
  if (i < 0) { console.error(`no row ${u.id}`); process.exitCode = 1; continue; }
  const cells = lines[i].split('|').slice(1, -1).map((c) => c.trim());
  if (u.implementation !== undefined) cells[2] = u.implementation;
  if (u.test !== undefined) cells[3] = u.test;
  if (u.evidence !== undefined) cells[4] = u.evidence;
  if (u.status !== undefined) cells[5] = u.status;
  lines[i] = `| ${cells.join(' | ')} |`;
  if (u.note) notes.push(`- **${u.id}**: ${u.note}`);
}
md = lines.join('\n');
if (notes.length) {
  const header = '## Notes on blocked and partial items';
  if (!md.includes(header)) md = md.trimEnd() + `\n\n${header}\n`;
  for (const n of notes) {
    const id = n.match(/\*\*(.+?)\*\*/)[1];
    const re = new RegExp(`^- \\*\\*${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\*\\*:.*$`, 'm');
    md = re.test(md) ? md.replace(re, n) : md.trimEnd() + `\n${n}\n`;
  }
}
writeFileSync(file, md.endsWith('\n') ? md : md + '\n');
console.log(`updated ${updates.length} rows`);

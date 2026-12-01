// Validates docs/requirements-traceability.md and emits tests/results/traceability.json.
// Fails (exit 1) on: illegal status, a referenced path that does not exist, PASS without evidence,
// duplicate ids. This keeps the matrix honest: nothing can be marked PASS without files to back it.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('.', import.meta.url)), '../..');
const md = readFileSync(resolve(root, 'docs/requirements-traceability.md'), 'utf8');
const LEGAL = new Set(['NOT STARTED', 'IN PROGRESS', 'PASS', 'FAIL', 'BLOCKED']);

const rows = [];
const problems = [];
let section = '';
for (const line of md.split(/\r?\n/)) {
  if (line.startsWith('## ')) { section = line.slice(3).trim(); continue; }
  if (!line.startsWith('|') || /^\|\s*-+/.test(line) || /^\|\s*ID\s*\|/.test(line)) continue;
  const cells = line.split('|').slice(1, -1).map((c) => c.trim());
  if (cells.length !== 6) { problems.push(`malformed row (expected 6 cells): ${line.slice(0, 80)}`); continue; }
  const [id, requirement, impl, test, evidence, status] = cells;
  const split = (s) => s.split(';').map((x) => x.trim()).filter(Boolean);
  rows.push({ id, section, requirement, implementation: split(impl), tests: split(test), evidence: split(evidence), status });
}

const seen = new Set();
for (const r of rows) {
  if (seen.has(r.id)) problems.push(`${r.id}: duplicate id`);
  seen.add(r.id);
  if (!LEGAL.has(r.status)) problems.push(`${r.id}: illegal status "${r.status}"`);
  for (const p of [...r.implementation, ...r.tests, ...r.evidence]) {
    if (/^https?:/.test(p)) continue;
    if (!existsSync(resolve(root, p))) problems.push(`${r.id}: path does not exist: ${p}`);
  }
  if (r.status === 'PASS' && r.evidence.length === 0) problems.push(`${r.id}: PASS without evidence`);
  if (r.status === 'BLOCKED' && !/blocked|BLOCKED/i.test(md.split(r.id)[1]?.slice(0, 4000) ?? '') ) {
    // BLOCKED rows must be explained in the "Blocked items" section of the document.
    if (!new RegExp(`\\*\\*${r.id.replace('.', '\\.')}\\*\\*`).test(md)) problems.push(`${r.id}: BLOCKED without an explanation entry (**${r.id}**: …)`);
  }
}

const counts = {};
for (const r of rows) counts[r.status] = (counts[r.status] ?? 0) + 1;
const out = { generatedAt: new Date().toISOString(), total: rows.length, counts, problems, requirements: rows };
mkdirSync(resolve(root, 'system/tests/results'), { recursive: true });
writeFileSync(resolve(root, 'system/tests/results/traceability.json'), JSON.stringify(out, null, 2));
console.log(`traceability: ${rows.length} requirements — ${Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(', ')}`);
if (problems.length) { console.error(problems.map((p) => `  ✗ ${p}`).join('\n')); process.exit(1); }

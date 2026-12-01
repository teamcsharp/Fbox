// API reference + documentation coverage (OP-13).
//
//   node scripts/gen-api-docs.mjs              writes apps/desktop/resources/docs/reference/{api.md, index.json, coverage.json, <pkg>.json}
//                                              and tests/results/doc-coverage.json
//   node scripts/gen-api-docs.mjs --coverage   the same, and prints the coverage table
//   node scripts/gen-api-docs.mjs --check      exits 1 when a package's coverage drops below the floor in --min (default 0)
//
// TypeScript 7 ships a native compiler without the classic JavaScript compiler API, so the extractor is the
// TS-aware tokenizer in packages/docs/src/coverage.ts (comments, strings, template literals, regexes, JSX),
// loaded here through Node's type stripping. Paths in the output are relative to system/ (nothing local).
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const systemDir = resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
const outDir = resolve(systemDir, 'apps/desktop/resources/docs/reference');
const resultsFile = resolve(systemDir, 'tests/results/doc-coverage.json');
const { extractApi, extractTools, extractControls, apiDocsToMarkdown } = await import(pathToFileURL(resolve(systemDir, 'packages/docs/src/coverage.ts')).href);
const args = process.argv.slice(2);
const appVersion = JSON.parse(readFileSync(resolve(systemDir, 'apps/desktop/package.json'), 'utf8')).version;

const SKIP_DIR = new Set(['node_modules', 'generated', 'out', 'dist', '__snapshots__']);
const isSource = (f) => /\.(ts|tsx)$/.test(f) && !/\.d\.ts$/.test(f) && !/\.test\.tsx?$/.test(f) && !/(^|[-.])(test-fixtures|test-helpers|fixtures)\.tsx?$/.test(f);
function walk(dir, out = []) {
  let entries = [];
  try { entries = readdirSync(dir).sort(); } catch { return out; }
  for (const name of entries) {
    if (SKIP_DIR.has(name) || name.startsWith('out-') || name.startsWith('.')) continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (isSource(name)) out.push(p);
  }
  return out;
}
const rel = (p) => relative(systemDir, p).split('\\').join('/');

const units = [
  ...readdirSync(resolve(systemDir, 'packages')).sort().filter((d) => statSync(resolve(systemDir, 'packages', d)).isDirectory()).map((d) => ({ name: `@fm1box/${d}`, slug: d, dir: resolve(systemDir, 'packages', d, 'src') })),
  { name: '@fm1box/desktop', slug: 'desktop', dir: resolve(systemDir, 'apps/desktop/src') },
];

const report = { generatedAt: new Date().toISOString(), appVersion, extractor: 'packages/docs/src/coverage.ts (TS-aware tokenizer; TypeScript 7 has no JS compiler API)', packages: {}, totals: {} };
const apiParts = [];
const index = [];
const totals = { exports: 0, documented: 0, tools: 0, toolsDescribed: 0, controls: 0, controlsWithTooltip: 0 };

for (const u of units) {
  const files = walk(u.dir);
  if (!files.length) continue;
  const modules = [];
  const tools = [];
  const controls = [];
  for (const f of files) {
    const src = readFileSync(f, 'utf8');
    let symbols = [];
    try { symbols = extractApi(src); } catch (e) { console.warn(`${rel(f)}: ${e.message}`); }
    modules.push({ file: rel(f), symbols: symbols.map((s) => ({ name: s.name, kind: s.kind, line: s.line, documented: s.documented, summary: s.summary, signature: s.signature, tags: s.doc?.tags ?? [] })) });
    for (const t of extractTools(src)) tools.push({ ...t, file: rel(f), ok: t.description.trim().length >= 20 });
    if (f.endsWith('.tsx')) for (const c of extractControls(src)) controls.push({ ...c, file: rel(f) });
  }
  const all = modules.flatMap((m) => m.symbols.map((s) => ({ ...s, file: m.file })));
  const pkg = {
    exports: { total: all.length, documented: all.filter((s) => s.documented).length, missing: all.filter((s) => !s.documented).map((s) => `${s.file}:${s.line} ${s.name}`) },
    tools: { total: tools.length, described: tools.filter((t) => t.ok).length, missing: tools.filter((t) => !t.ok).map((t) => `${t.file}:${t.line} ${t.name}${t.description ? ` (“${t.description.slice(0, 40)}”)` : ''}`) },
    controls: { total: controls.length, withTooltip: controls.filter((c) => c.hasTooltip).length, missing: controls.filter((c) => !c.hasTooltip).map((c) => `${c.file}:${c.line} <${c.tag}>`) },
  };
  report.packages[u.name] = pkg;
  totals.exports += pkg.exports.total; totals.documented += pkg.exports.documented;
  totals.tools += pkg.tools.total; totals.toolsDescribed += pkg.tools.described;
  totals.controls += pkg.controls.total; totals.controlsWithTooltip += pkg.controls.withTooltip;
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, `${u.slug}.json`), JSON.stringify({ package: u.name, modules: modules.filter((m) => m.symbols.length) }, null, 1));
  index.push({ package: u.name, file: `${u.slug}.json`, exports: pkg.exports.total, documented: pkg.exports.documented });
  apiParts.push(apiDocsToMarkdown(u.name, modules.filter((m) => m.symbols.length).map((m) => ({ file: m.file, symbols: m.symbols }))));
}
report.totals = totals;

const pct = (a, b) => (b ? `${Math.round((a / b) * 1000) / 10}%` : '—');
const api = [
  '---', 'title: FM1box API reference', 'kind: reference', `version: ${appVersion}`, '---', '',
  '# FM1box API reference', '',
  `Exported functions, types and constants of every package, with their docstrings (extracted from the source). ${totals.documented} of ${totals.exports} exports are documented (${pct(totals.documented, totals.exports)}).`, '',
  apiParts.join('\n\n'), '',
].join('\n');
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'api.md'), api);
writeFileSync(join(outDir, 'index.json'), JSON.stringify({ appVersion, packages: index }, null, 1));
// coverage.json (bundled) carries counts only; the full lists of missing items go to tests/results/
writeFileSync(join(outDir, 'coverage.json'), JSON.stringify({ appVersion, totals, packages: Object.fromEntries(Object.entries(report.packages).map(([k, v]) => [k, { exports: { total: v.exports.total, documented: v.exports.documented }, tools: { total: v.tools.total, described: v.tools.described }, controls: { total: v.controls.total, withTooltip: v.controls.withTooltip } }])) }, null, 1));
mkdirSync(resolve(systemDir, 'tests/results'), { recursive: true });
writeFileSync(resultsFile, JSON.stringify(report, null, 2));

if (args.includes('--coverage') || args.includes('--check')) {
  const rows = Object.entries(report.packages).map(([name, p]) => [name, `${p.exports.documented}/${p.exports.total}`, pct(p.exports.documented, p.exports.total), `${p.tools.described}/${p.tools.total}`, `${p.controls.withTooltip}/${p.controls.total}`, pct(p.controls.withTooltip, p.controls.total)]);
  rows.push(['TOTAL', `${totals.documented}/${totals.exports}`, pct(totals.documented, totals.exports), `${totals.toolsDescribed}/${totals.tools}`, `${totals.controlsWithTooltip}/${totals.controls}`, pct(totals.controlsWithTooltip, totals.controls)]);
  const head = ['package', 'docstrings', '%', 'tools ≥20ch', 'tooltips', '%'];
  const w = head.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i].length)));
  console.log(head.map((h, i) => h.padEnd(w[i])).join('  '));
  for (const r of rows) console.log(r.map((c, i) => (i ? c.padStart(w[i]) : c.padEnd(w[i]))).join('  '));
  console.log(`\n→ ${rel(resultsFile)} (lists every missing docstring, tool description and tooltip)`);
}
if (args.includes('--check')) {
  const min = Number(args[args.indexOf('--min') + 1] ?? 0) || 0;
  const low = Object.entries(report.packages).filter(([, p]) => p.exports.total && (p.exports.documented / p.exports.total) * 100 < min);
  if (low.length) { console.error(`below ${min}% docstring coverage: ${low.map(([n]) => n).join(', ')}`); process.exit(1); }
}
console.log(`API reference: ${rel(join(outDir, 'api.md'))} (${totals.exports} exports in ${index.length} packages)`);

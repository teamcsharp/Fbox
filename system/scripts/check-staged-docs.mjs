#!/usr/bin/env node
// OP-19 pre-commit gate: every commit that changes the product also updates the changelog, and a commit
// that changes registered tools also carries the regenerated MCP reference.
//
//   node system/scripts/check-staged-docs.mjs            check the staged files (the pre-commit hook runs this)
//   node system/scripts/check-staged-docs.mjs --files a b check an explicit file list (tests / dry runs)
//
// Rules (see docs/conventions.md, "Documentation with every commit"):
//   1. Product files staged (anything outside docs/, its generated copy system/apps/desktop/resources/docs/,
//      system/tests/results/, .vscode/ and lock/ignore files)
//      => docs/changelog.md must be staged with at least one ADDED non-blank line.
//   2. A tool-defining source staged (packages/*/src/*.ts, apps/desktop/src/main/*.ts using defineTool) whose
//      staged diff touches tool-definition lines (defineTool, a tool name, description, permissions, readOnly,
//      input/output schemas, version, .describe) => docs/mcp-reference.md must be staged too
//      (regenerate: node system/scripts/gen-tool-reference.mjs). Edits elsewhere in such a file do not count.
// Bypass for an emergency only with `git commit --no-verify`, and record why in docs/HANDOFF.md.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const repo = resolve(new URL('../..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));

/**
 * Run git in the repository and return stdout.
 * @param {string[]} args git arguments.
 * @returns {string} trimmed stdout.
 */
function git(args) {
  return execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim();
}

/**
 * Whether a repository-relative path is a product change that needs a changelog entry.
 * @param {string} f forward-slash path.
 * @returns {boolean}
 */
export function isProductFile(f) {
  if (f.startsWith('docs/') || f.startsWith('system/tests/results/') || f.startsWith('.vscode/')) return false;
  if (f.startsWith('system/apps/desktop/resources/docs/')) return false; // generated copy of docs/ (gen-resources, gen-api-docs)
  if (/(^|\/)(\.gitignore|pnpm-lock\.yaml|package-lock\.json)$/.test(f)) return false;
  return true;
}

/** Changed lines that can alter what the MCP reference documents about a tool: defineTool / .describe( anywhere, or a
 * tool property key (name with a dotted tool name, description, permissions, readOnly, input, output, timeoutMs, version)
 * at the start of the line, so prose such as "console output:" in comments does not count. */
export const TOOL_LINE = /defineTool\(|\.describe\(|^\s*(?:\{\s*)?(?:name:\s*['"][a-z][\w-]*\.[\w.]+['"]|(?:description|permissions|readOnly|input|output|timeoutMs):|version:\s*['"]\d)/;

/**
 * Whether a staged file changes registered tool definitions (and so the MCP reference).
 * @param {string} f forward-slash path.
 * @param {(f: string) => string} read reads the staged content.
 * @param {(f: string) => string[]} [changed] the staged diff's added/removed lines of `f`; when given, only a
 *   file whose changed lines match TOOL_LINE counts. Without it every tool-defining file counts.
 * @returns {boolean}
 */
export function definesTools(f, read, changed) {
  if (!/^system\/(packages\/[^/]+\/src|apps\/desktop\/src\/main)\/[^/]+\.ts$/.test(f) || /\.test\.ts$/.test(f)) return false;
  try {
    if (!/defineTool\(/.test(read(f))) return false;
    return changed ? changed(f).some((l) => TOOL_LINE.test(l)) : true;
  } catch { return false; }
}

/**
 * Evaluate the rules for a set of staged files.
 * @param {string[]} files staged paths.
 * @param {{ changelogAdded: number, read: (f: string) => string, changed?: (f: string) => string[] }} ctx added changelog
 *   lines, a staged-file reader and (optional) the staged diff lines of a file.
 * @returns {string[]} problems (empty = commit may proceed).
 */
export function checkStaged(files, ctx) {
  const problems = [];
  const product = files.filter(isProductFile);
  if (product.length && ctx.changelogAdded === 0) {
    problems.push(`${product.length} product file(s) staged without a docs/changelog.md entry (e.g. ${product.slice(0, 3).join(', ')}). Add one: node system/scripts/changelog.mjs add "area: what changed"`);
  }
  const tools = files.filter((f) => definesTools(f, ctx.read, ctx.changed));
  if (tools.length && !files.includes('docs/mcp-reference.md')) {
    problems.push(`tool definitions changed (${tools.slice(0, 3).join(', ')}) but docs/mcp-reference.md is not staged. Regenerate: node system/scripts/gen-tool-reference.mjs`);
  }
  return problems;
}

const isMain = process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
if (isMain) {
  const i = process.argv.indexOf('--files');
  const files = i >= 0 ? process.argv.slice(i + 1) : git(['diff', '--cached', '--name-only', '--diff-filter=ACMRD']).split('\n').filter(Boolean);
  let changelogAdded = 0;
  if (files.includes('docs/changelog.md')) {
    const diff = i >= 0 ? '' : git(['diff', '--cached', '-U0', '--', 'docs/changelog.md']);
    changelogAdded = i >= 0 ? 1 : diff.split('\n').filter((l) => l.startsWith('+') && !l.startsWith('+++') && l.slice(1).trim()).length;
  }
  const read = (f) => (i >= 0 ? (existsSync(resolve(repo, f)) ? readFileSync(resolve(repo, f), 'utf8') : '') : git(['show', `:${f}`]));
  const changed = i >= 0 ? undefined : (f) => git(['diff', '--cached', '-U0', '--', f]).split('\n').filter((l) => /^[+-]/.test(l) && !/^(\+\+\+|---)/.test(l)).map((l) => l.slice(1));
  const problems = checkStaged(files, { changelogAdded, read, changed });
  if (problems.length) {
    console.error('docs gate (OP-19):');
    for (const p of problems) console.error(`  x ${p}`);
    console.error('  See docs/conventions.md. Emergency bypass: git commit --no-verify (record the reason in docs/HANDOFF.md).');
    process.exit(1);
  }
  console.log(`docs gate (OP-19): ok (${files.length} staged file(s))`);
}

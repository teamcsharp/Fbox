#!/usr/bin/env node
// OP-19 pre-commit gate: every commit that changes the product also updates the changelog, and a commit
// that changes registered tools also carries the regenerated MCP reference.
//
//   node system/scripts/check-staged-docs.mjs            check the staged files (the pre-commit hook runs this)
//   node system/scripts/check-staged-docs.mjs --files a b check an explicit file list (tests / dry runs)
//
// Rules (see docs/conventions.md, "Documentation with every commit"):
//   1. Product files staged (anything outside docs/, system/tests/results/, .vscode/ and lock/ignore files)
//      => docs/changelog.md must be staged with at least one ADDED non-blank line.
//   2. A tool-defining source staged (packages/*/src/node.ts, apps/desktop/src/main/*.ts using defineTool)
//      => docs/mcp-reference.md must be staged too (regenerate: node system/scripts/gen-tool-reference.mjs).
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
  if (/(^|\/)(\.gitignore|pnpm-lock\.yaml|package-lock\.json)$/.test(f)) return false;
  return true;
}

/**
 * Whether a staged file can change the registered tool set (and so the MCP reference).
 * @param {string} f forward-slash path.
 * @param {(f: string) => string} read reads the staged content.
 * @returns {boolean}
 */
export function definesTools(f, read) {
  if (!/^system\/(packages\/[^/]+\/src|apps\/desktop\/src\/main)\/[^/]+\.ts$/.test(f) || /\.test\.ts$/.test(f)) return false;
  try { return /defineTool\(/.test(read(f)); } catch { return false; }
}

/**
 * Evaluate the rules for a set of staged files.
 * @param {string[]} files staged paths.
 * @param {{ changelogAdded: number, read: (f: string) => string }} ctx added changelog lines and a staged-file reader.
 * @returns {string[]} problems (empty = commit may proceed).
 */
export function checkStaged(files, ctx) {
  const problems = [];
  const product = files.filter(isProductFile);
  if (product.length && ctx.changelogAdded === 0) {
    problems.push(`${product.length} product file(s) staged without a docs/changelog.md entry (e.g. ${product.slice(0, 3).join(', ')}). Add one: node system/scripts/changelog.mjs add "area: what changed"`);
  }
  const tools = files.filter((f) => definesTools(f, ctx.read));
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
  const problems = checkStaged(files, { changelogAdded, read });
  if (problems.length) {
    console.error('docs gate (OP-19):');
    for (const p of problems) console.error(`  x ${p}`);
    console.error('  See docs/conventions.md. Emergency bypass: git commit --no-verify (record the reason in docs/HANDOFF.md).');
    process.exit(1);
  }
  console.log(`docs gate (OP-19): ok (${files.length} staged file(s))`);
}

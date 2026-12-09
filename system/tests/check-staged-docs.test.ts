import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs script without type declarations
import { checkStaged, definesTools, isProductFile } from '../scripts/check-staged-docs.mjs';

/** OP-19 pre-commit docs gate (system/githooks/pre-commit → scripts/check-staged-docs.mjs). */
describe('docs gate (OP-19)', () => {
  const read = (f: string): string => (f.endsWith('node.ts') ? "defineTool({ name: 'x' })" : 'export const a = 1;');
  it('classifies product, docs-only and evidence files', () => {
    expect(isProductFile('system/packages/canvas/src/widgets.ts')).toBe(true);
    expect(isProductFile('docs/HANDOFF.md')).toBe(false);
    expect(isProductFile('system/tests/results/unit-results.json')).toBe(false);
    expect(isProductFile('system/pnpm-lock.yaml')).toBe(false);
    expect(isProductFile('system/apps/desktop/resources/docs/changelog.md')).toBe(false);
  });
  it('requires a changelog entry for product changes', () => {
    expect(checkStaged(['system/packages/canvas/src/widgets.ts'], { changelogAdded: 0, read })).toHaveLength(1);
    expect(checkStaged(['system/packages/canvas/src/widgets.ts', 'docs/changelog.md'], { changelogAdded: 2, read })).toEqual([]);
    expect(checkStaged(['docs/user-guide.md'], { changelogAdded: 0, read })).toEqual([]);
  });
  it('requires the regenerated MCP reference when tool definitions change', () => {
    expect(definesTools('system/packages/canvas/src/node.ts', read)).toBe(true);
    expect(definesTools('system/packages/canvas/src/node.test.ts', read)).toBe(false);
    const p = checkStaged(['system/packages/canvas/src/node.ts', 'docs/changelog.md'], { changelogAdded: 1, read });
    expect(p.join('\n')).toMatch(/mcp-reference\.md/);
    expect(checkStaged(['system/packages/canvas/src/node.ts', 'docs/changelog.md', 'docs/mcp-reference.md'], { changelogAdded: 1, read })).toEqual([]);
  });
  it('ignores edits to a tool-defining file that do not touch tool definitions', () => {
    const files = ['system/packages/canvas/src/node.ts', 'docs/changelog.md'];
    const helperOnly = () => ['export const SUPPORTED = { maxMajor: 5 };', '  const rx = /Writing (?:a|b)/;'];
    expect(checkStaged(files, { changelogAdded: 1, read, changed: helperOnly })).toEqual([]);
    const toolEdit = () => ["      description: 'Read the copy buffer.',"];
    expect(checkStaged(files, { changelogAdded: 1, read, changed: toolEdit }).join('\n')).toMatch(/mcp-reference\.md/);
  });
});

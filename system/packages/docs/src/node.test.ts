import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { defineTool, ToolRegistry, type HostServices } from '@fm1box/tools';
import { registerDocsTools } from './node';
import { fixtureProject } from './test-fixtures';

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

function setup() {
  const root = mkdtempSync(join(tmpdir(), 'fm1box-docs-test-'));
  dirs.push(root);
  const projectDir = join(root, 'ws', 'Fixture');
  const project = fixtureProject();
  const host = {
    getStore: () => ({ project }), requireStore: () => ({ project }), requireProject: () => project, requireProjectDir: () => projectDir,
    resolveInProject: (p: string) => join(projectDir, p), resourcesDir: join(root, 'resources'), userDataDir: root, cacheDir: () => root,
    emit: () => undefined, log: () => undefined, isOffline: () => true,
  } as unknown as HostServices;
  const registry = new ToolRegistry();
  registry.register(defineTool({ name: 'app.docs.read', family: 'app', version: '1', permissions: [], description: 'test double of the product doc reader', input: z.object({ id: z.string() }), handler: (i) => ({ id: i.id, title: 'Changelog', markdown: '# Log\n\n## 0.1.0 — 2026.12.01\n\n- docs: first entry\n- app: second <script>x</script>\n' }) }));
  registry.register(defineTool({ name: 'app.docs.exportTargets', family: 'app', version: '1', permissions: [], description: 'test double of the export folders', input: z.object({}), handler: () => ({ workspaceDir: join(root, 'ws'), projectDir }) }));
  registerDocsTools(registry, host);
  return { registry, root, projectDir };
}
const run = async (r: ToolRegistry, name: string, input: unknown, source: 'user' | 'agent' = 'user') => r.invoke<any>(name, input, { source });

describe('docs tools', () => {
  it('lists styles and renders any source to self-contained HTML', async () => {
    const { registry } = setup();
    const styles = await run(registry, 'docs.styles', {});
    expect(styles.ok && styles.data.styles.length).toBe(6);
    const r = await run(registry, 'docs.render', { source: { type: 'product', id: 'changelog.md' } });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.style).toBe('ledger');
    expect(r.data.html).toContain('new update features:');
    expect(r.data.html).not.toContain('<script>x');
    const bad = await run(registry, 'docs.render', { source: { type: 'markdown', markdown: '# x' }, style: 'nope' });
    expect(!bad.ok && bad.error.code).toBe('invalid_input');
  });

  it('generates project documents deterministically and exports html / md into the project', async () => {
    const { registry, projectDir } = setup();
    const a = await run(registry, 'docs.generateProject', { kind: 'manual', screenshots: false });
    const b = await run(registry, 'docs.generateProject', { kind: 'manual', screenshots: false });
    expect(a.ok && b.ok && a.data.sha256 === b.data.sha256).toBe(true);
    const html = await run(registry, 'docs.export', { source: { type: 'project', id: 'pitch' }, style: 'firmware-card', format: 'html', destination: 'project' });
    expect(html.ok).toBe(true);
    if (!html.ok) return;
    expect(html.data.path.startsWith(join(projectDir, 'reports', 'docs'))).toBe(true);
    expect(readFileSync(html.data.path, 'utf8').startsWith('<!doctype html>')).toBe(true);
    const md = await run(registry, 'docs.export', { source: { type: 'project', id: 'howto' }, format: 'md', destination: 'workspace', fileName: '../../escape' });
    expect(md.ok).toBe(true);
    if (md.ok) { expect(md.data.path).toMatch(/docs-exports[\\/]escape\.md$/); expect(existsSync(md.data.path)).toBe(true); }
  });

  it('refuses a save dialog for the agent and PDFs without the desktop exporter', async () => {
    const { registry } = setup();
    const dlg = await run(registry, 'docs.export', { source: { type: 'project', id: 'manual' }, format: 'html', destination: 'dialog' }, 'user');
    expect(!dlg.ok && dlg.error.code).toBe('unavailable');
    const pdf = await run(registry, 'docs.export', { source: { type: 'project', id: 'manual' }, format: 'pdf', destination: 'project' });
    expect(!pdf.ok && pdf.error.code).toBe('unavailable');
    const reg2 = setup().registry;
    const agent = await reg2.invoke<any>('docs.export', { source: { type: 'project', id: 'manual' }, format: 'html', destination: 'dialog' }, { source: 'system' });
    expect(!agent.ok && agent.error.code).toBe('denied');
  });

  it('reports tool description coverage from the live registry', async () => {
    const { registry } = setup();
    const c = await run(registry, 'docs.coverage', { listMissing: true });
    expect(c.ok).toBe(true);
    if (c.ok) { expect(c.data.tools.total).toBeGreaterThanOrEqual(8); expect(c.data.tools.missing).toBe(0); }
  });
});

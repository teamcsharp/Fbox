/**
 * Product documentation and changelog access (operator directives OP-11 / OP-12).
 * Content is markdown only; every visual style is a renderer in the app. In a source checkout the files
 * are read live from docs/ (so the changelog updates as the product is updated); a packaged app reads
 * the copies bundled under resources/docs.
 */
import { app, shell } from 'electron';
import { existsSync } from 'node:fs';
import { readFile, readdir, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { z } from 'zod';
import { defineTool, fail, type ToolRegistry } from '@fm1box/tools';

/** Customer-facing documents, in reading order. Internal PM documents are never exposed here. */
const DOC_ORDER = ['changelog.md', 'user-guide.md', 'setup.md', 'recovery.md', 'firmware-compatibility.md', 'hardware-profiles.md', 'licenses.md', 'release.md'];
const TITLES: Record<string, string> = {
  'changelog.md': 'Changelog', 'user-guide.md': 'User guide', 'setup.md': 'Setup', 'recovery.md': 'Device recovery',
  'firmware-compatibility.md': 'Firmware compatibility', 'hardware-profiles.md': 'Hardware profiles', 'licenses.md': 'Licences', 'release.md': 'Release notes',
};

export function registerDocsTools(registry: ToolRegistry, deps: { resourcesDir: string }): void {
  // system/apps/desktop/<out>/main → repository docs/
  const checkoutDocs = app.isPackaged ? null : resolve(__dirname, '../../../../../docs');
  const bundled = join(deps.resourcesDir, 'docs');
  const locate = (name: string): { path: string; live: boolean } | null => {
    if (!/^[a-z0-9][a-z0-9-]*\.md$/.test(name) || !DOC_ORDER.includes(name)) return null;
    if (checkoutDocs && existsSync(join(checkoutDocs, name))) return { path: join(checkoutDocs, name), live: true };
    if (existsSync(join(bundled, name))) return { path: join(bundled, name), live: false };
    return null;
  };
  const read = async (name: string) => {
    const loc = locate(name);
    if (!loc) return fail('not_found', `No document "${name}"`, { hint: `Available: ${DOC_ORDER.filter((d) => locate(d)).join(', ')}` });
    const st = await stat(loc.path);
    return { id: name, title: TITLES[name] ?? name, markdown: await readFile(loc.path, 'utf8'), updatedAt: st.mtime.toISOString(), live: loc.live, bytes: st.size };
  };

  registry.registerAll([
    defineTool({
      name: 'app.changelog', family: 'app', version: '1.0.0', readOnly: true, permissions: [],
      description: 'The product changelog as markdown (one source for every visual style), with the app version it should describe.',
      input: z.object({}),
      handler: async () => ({ ...(await read('changelog.md')), appVersion: app.getVersion() }),
    }),
    defineTool({
      name: 'app.docs.list', family: 'app', version: '1.0.0', readOnly: true, permissions: [],
      description: 'List the product documents available in the app (markdown sources).',
      input: z.object({}),
      handler: async () => {
        const out: { id: string; title: string; updatedAt: string; bytes: number; live: boolean }[] = [];
        for (const name of DOC_ORDER) {
          const loc = locate(name);
          if (!loc) continue;
          const st = await stat(loc.path);
          out.push({ id: name, title: TITLES[name] ?? name, updatedAt: st.mtime.toISOString(), bytes: st.size, live: loc.live });
        }
        let thirdParty: string[] = [];
        try { thirdParty = (await readdir(join(bundled, 'third-party'))).sort(); } catch { /* none bundled */ }
        return { documents: out, thirdPartyNotices: thirdParty };
      },
    }),
    defineTool({
      name: 'app.docs.read', family: 'app', version: '1.0.0', readOnly: true, permissions: [],
      description: 'Read one product document as markdown.',
      input: z.object({ id: z.string().max(60) }),
      handler: (input) => read(input.id),
    }),
    defineTool({
      name: 'app.openExternal', family: 'app', version: '1.0.0', permissions: ['network'],
      description: 'Open an https link in the system browser. Operator only; refused in strict offline mode.',
      input: z.object({ url: z.string().max(2000) }),
      summarize: (i) => `Open ${i.url} in the system browser`,
      handler: async (input, ctx) => {
        if (ctx.source !== 'user') fail('denied', 'Only the operator can open links in the browser.');
        let u: URL;
        try { u = new URL(input.url); } catch { return fail('invalid_input', 'Not a valid URL.'); }
        if (u.protocol !== 'https:') fail('invalid_input', 'Only https links can be opened.');
        await shell.openExternal(u.toString());
        return { opened: u.toString() };
      },
    }),
  ]);
}

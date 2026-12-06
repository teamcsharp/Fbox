/**
 * Product documentation and changelog access (operator directives OP-11 / OP-12 / OP-13).
 * Content is markdown only; every visual style is a renderer in the app. In a source checkout the files
 * are read live from docs/ (so the changelog updates as the product is updated) and a debounced file
 * watch tells open viewers to refresh; a packaged app reads the copies bundled under resources/docs.
 *
 * Also here, because they need Electron: PDF export (an offscreen, sandboxed window with JavaScript
 * disabled prints the generated, self-contained HTML), the export folders and the "Save as" dialog.
 */
import { app, BrowserWindow, dialog, session, shell } from 'electron';
import { createHash } from 'node:crypto';
import { existsSync, watch, type FSWatcher } from 'node:fs';
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { z } from 'zod';
import { defineTool, fail, type ToolRegistry } from '@fm1box/tools';
import { safeExportName, validateExportPath } from '@fm1box/docs';
import { isAppUrl } from './security';

/** Customer-facing documents, in reading order. Internal PM documents are never exposed here. */
const DOC_ORDER = ['changelog.md', 'first-firmware.md', 'user-guide.md', 'setup.md', 'recovery.md', 'firmware-compatibility.md', 'hardware-profiles.md', 'licenses.md', 'release.md', 'mcp-reference.md', 'api-reference.md'];
const TITLES: Record<string, string> = {
  'changelog.md': 'Changelog', 'first-firmware.md': 'Make your first firmware', 'user-guide.md': 'User guide', 'setup.md': 'Setup', 'recovery.md': 'Device recovery',
  'firmware-compatibility.md': 'Firmware compatibility', 'hardware-profiles.md': 'Hardware profiles', 'licenses.md': 'Licences', 'release.md': 'Release notes',
  'api-reference.md': 'API reference',
  'mcp-reference.md': 'MCP interface and tool reference',
};
/** Documents generated at build time (scripts/gen-api-docs.mjs) rather than written in docs/. */
const GENERATED: Record<string, string> = { 'api-reference.md': join('reference', 'api.md') };

const PDF_PARTITION = 'fm1box-docs-pdf';
const sha256 = (b: Uint8Array | string) => createHash('sha256').update(b).digest('hex');

/** Windows that print PDFs: never sent app events. */
const pdfWindows = new WeakSet<BrowserWindow>();

/** Push an event to the application window(s) on an existing bridge channel. */
function emitToApp(channel: 'service:status', payload: unknown): void {
  for (const w of BrowserWindow.getAllWindows()) {
    if (w.isDestroyed() || pdfWindows.has(w)) continue;
    const url = w.webContents.getURL();
    if (!isAppUrl(url)) continue;
    w.webContents.send('fm1box:event', channel, payload);
  }
}

/** Debounced watch of docs/ in a source checkout: emits service:status { service: 'docs', event } per change. */
function watchDocs(dir: string): FSWatcher | null {
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  try {
    const w = watch(dir, { persistent: false }, (_event, filename) => {
      const name = typeof filename === 'string' ? filename.replace(/\\/g, '/').split('/').pop()! : null;
      if (!name || !DOC_ORDER.includes(name)) return;
      clearTimeout(timers.get(name));
      timers.set(name, setTimeout(() => {
        timers.delete(name);
        const payload = { service: 'docs', event: name === 'changelog.md' ? 'changelog-changed' : 'docs-changed', id: name, at: new Date().toISOString() };
        emitToApp('service:status', payload);
        if (name === 'changelog.md') emitToApp('service:status', { ...payload, event: 'docs-changed' });
      }, 250));
    });
    w.on('error', () => undefined);
    app.once('will-quit', () => w.close());
    return w;
  } catch {
    return null;
  }
}

let pdfSessionReady = false;
/** A private, in-memory session for PDF printing that refuses every request except inline data. */
function pdfSession(): Electron.Session {
  const ses = session.fromPartition(PDF_PARTITION, { cache: false });
  if (!pdfSessionReady) {
    pdfSessionReady = true;
    ses.webRequest.onBeforeRequest((details, cb) => cb({ cancel: !details.url.startsWith('data:') }));
    ses.setPermissionRequestHandler((_wc, _p, cb) => cb(false));
    ses.setPermissionCheckHandler(() => false);
  }
  return ses;
}

/** Print self-contained HTML to PDF in an offscreen, sandboxed window with JavaScript disabled. */
export async function htmlToPdf(html: string, opts: { landscape?: boolean } = {}): Promise<Buffer> {
  const win = new BrowserWindow({
    show: false, width: 1000, height: 1400, paintWhenInitiallyHidden: true,
    webPreferences: {
      sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false, webSecurity: true,
      session: pdfSession(), webviewTag: false, spellcheck: false, images: true, backgroundThrottling: false,
    },
  });
  pdfWindows.add(win);
  try {
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (e) => e.preventDefault());
    await win.loadURL(`data:text/html;charset=utf-8;base64,${Buffer.from(html, 'utf8').toString('base64')}`);
    const pdf = await win.webContents.printToPDF({ printBackground: true, preferCSSPageSize: true, landscape: !!opts.landscape, pageSize: 'A4' });
    return Buffer.from(pdf);
  } finally {
    if (!win.isDestroyed()) win.destroy();
  }
}

/** Register the app.* documentation tools. `registry` is also used to read the open project and settings. */
export function registerDocsTools(registry: ToolRegistry, deps: { resourcesDir: string }): void {
  // system/apps/desktop/<out>/main → repository docs/
  const checkoutDocs = app.isPackaged ? null : resolve(__dirname, '../../../../../docs');
  const bundled = join(deps.resourcesDir, 'docs');
  const locate = (name: string): { path: string; live: boolean } | null => {
    if (!/^[a-z0-9][a-z0-9-]*\.md$/.test(name) || !DOC_ORDER.includes(name)) return null;
    if (GENERATED[name]) { const p = join(bundled, GENERATED[name]!); return existsSync(p) ? { path: p, live: false } : null; }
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
  if (checkoutDocs && existsSync(checkoutDocs)) watchDocs(checkoutDocs);

  /** Export roots: the workspace (as the main process resolves it) and the open project. */
  const exportTargets = async (): Promise<{ workspaceDir: string | null; projectDir: string | null }> => {
    let workspaceDir: string | null = process.env.FM1BOX_WORKSPACE ?? null;
    if (!workspaceDir && registry.has('settings.get')) {
      const s = await registry.invoke<{ settings?: { directories?: { workspace?: string | null } }; directories?: { workspace?: string | null } }>('settings.get', {}, { source: 'system' });
      if (s.ok) workspaceDir = s.data.directories?.workspace ?? s.data.settings?.directories?.workspace ?? null;
    }
    workspaceDir ??= join(app.getPath('documents'), 'fBox');
    const p = await registry.invoke<{ path: string | null }>('project.get', {}, { source: 'system' });
    return { workspaceDir, projectDir: p.ok ? p.data.path : null };
  };

  const saveDialog = async (defaultName: string, ext: 'html' | 'md' | 'pdf'): Promise<string | null> => {
    const win = BrowserWindow.getAllWindows().find((w) => !pdfWindows.has(w) && !w.isDestroyed()) ?? null;
    const opts: Electron.SaveDialogOptions = {
      title: 'Export document', defaultPath: join(app.getPath('documents'), defaultName),
      filters: [{ name: ext === 'pdf' ? 'PDF document' : ext === 'html' ? 'Web page' : 'Markdown', extensions: [ext] }],
    };
    const r = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts);
    if (r.canceled || !r.filePath) return null;
    return r.filePath.toLowerCase().endsWith(`.${ext}`) ? r.filePath : `${r.filePath}.${ext}`;
  };

  registry.registerAll([
    defineTool({
      name: 'app.changelog', family: 'app', version: '1.1.0', readOnly: true, permissions: [],
      description: 'The product changelog as markdown (one source for every visual style), with the app version it should describe. Live from docs/changelog.md in a source checkout.',
      input: z.object({}),
      handler: async () => ({ ...(await read('changelog.md')), appVersion: app.getVersion() }),
    }),
    defineTool({
      name: 'app.docs.list', family: 'app', version: '1.0.0', readOnly: true, permissions: [],
      description: 'List the product documents available in the app (markdown sources), including the generated API reference when present.',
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
      description: 'Read one product document as markdown (ids from app.docs.list).',
      input: z.object({ id: z.string().max(60) }),
      handler: (input) => read(input.id),
    }),
    defineTool({
      name: 'app.docs.exportTargets', family: 'app', version: '1.0.0', readOnly: true, permissions: [],
      description: 'Folders documentation exports may be written to: the workspace folder and the open project folder (null when none is open).',
      input: z.object({}),
      handler: () => exportTargets(),
    }),
    defineTool({
      name: 'app.docs.exportPdf', family: 'app', version: '1.0.0', permissions: ['fs.write'], timeoutMs: 120_000,
      description: 'Print self-contained HTML (from docs.render) to a PDF file inside the workspace or the open project, or to a file the operator picks (dialog: true). Printing uses an offscreen sandboxed window with JavaScript disabled that can load nothing but the given HTML.',
      input: z.object({
        html: z.string().min(20).max(30_000_000),
        path: z.string().max(1000).optional().describe('absolute .pdf path inside the workspace or the open project'),
        dialog: z.boolean().default(false),
        defaultName: z.string().max(120).optional(),
        landscape: z.boolean().default(false),
      }),
      summarize: (i) => (i.dialog ? 'Save a PDF document where you choose' : `Write the PDF ${i.path}`),
      handler: async (input, ctx) => {
        if (!/^\s*<!doctype html>/i.test(input.html)) fail('invalid_input', 'Expected a complete HTML document (from docs.render).');
        let target: string;
        if (input.dialog) {
          if (ctx.source !== 'user') fail('denied', 'Only the operator can pick where a file is saved.');
          const picked = await saveDialog(safeExportName(input.defaultName ?? 'document', 'pdf'), 'pdf');
          if (!picked) return { canceled: true };
          target = picked;
        } else {
          if (!input.path) fail('invalid_input', 'Give path (inside the workspace or the open project) or dialog: true.');
          const roots = await exportTargets();
          const checked = validateExportPath(input.path!, [roots.workspaceDir, roots.projectDir].filter((r): r is string => !!r), 'pdf');
          if (!checked.ok) return fail('path_not_allowed', checked.error, { hint: 'Use docs.export with destination "project" or "workspace".' });
          target = checked.path;
        }
        const pdf = await htmlToPdf(input.html, { landscape: input.landscape });
        if (pdf.subarray(0, 5).toString('latin1') !== '%PDF-') fail('pdf_failed', 'The printer did not produce a PDF.');
        await mkdir(dirname(target), { recursive: true });
        await writeFile(target, pdf);
        return { path: target, bytes: pdf.length, sha256: sha256(pdf) };
      },
    }),
    defineTool({
      name: 'app.docs.saveFile', family: 'app', version: '1.0.0', permissions: ['fs.write'],
      description: 'Save an exported HTML or markdown document to a file the operator picks in a save dialog. Operator only.',
      input: z.object({ content: z.string().max(30_000_000), ext: z.enum(['html', 'md']), defaultName: z.string().max(120).optional() }),
      summarize: (i) => `Save a ${i.ext.toUpperCase()} document where you choose`,
      handler: async (input, ctx) => {
        if (ctx.source !== 'user') fail('denied', 'Only the operator can pick where a file is saved.');
        const picked = await saveDialog(safeExportName(input.defaultName ?? 'document', input.ext), input.ext);
        if (!picked) return { canceled: true };
        await writeFile(picked, input.content, 'utf8');
        return { path: picked, bytes: Buffer.byteLength(input.content), sha256: sha256(input.content) };
      },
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

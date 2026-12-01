/**
 * @fm1box/docs/node — documentation tools for the main process (OP-11 / OP-12 / OP-13).
 *
 *   docs.styles           list the visual styles
 *   docs.render           any document (product doc, changelog, markdown, generated app / project doc) + style → HTML
 *   docs.generateApp      application reference / hotkeys / API reference markdown
 *   docs.generateProject  manual | hotkeys | pitch | firmware-page | howto | changelog of the open project
 *   docs.export           html | md | pdf into the project's reports/docs/, the workspace, or a file the operator picks
 *   docs.coverage         docstring / tool-description / tooltip coverage
 *
 * Product documents are read through `app.docs.read`, PDFs are printed by `app.docs.exportPdf` (both in
 * the desktop main process, apps/desktop/src/main/docs.ts).
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import { getHardwareProfile, type HardwareProfile } from '@fm1box/project-model';
import { defineTool, fail, type HostServices, type ToolContext, type ToolRegistry } from '@fm1box/tools';
import { generateAppHotkeys, generateAppReference, type AppUiInfo } from './app-docs';
import { renderDocHtml } from './export';
import { fileSlug } from './mdutil';
import { buildDocModel, DOC_KINDS, filterDoc, type DocKind } from './model';
import { safeExportName, validateExportPath } from './paths';
import { generateProjectDoc, PROJECT_DOC_KINDS, type BudgetSummaryLike, type HistoryEntry, type ProjectDocKind } from './project';
import { defaultStyleFor, getDocStyle, listDocStyles } from './styles';

const sha256 = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex');

const UiInfo = z.object({
  panels: z.array(z.object({ id: z.string().max(120), title: z.string().max(200), location: z.string().max(20).optional(), workspaces: z.union([z.literal('*'), z.array(z.string().max(40)).max(20)]).optional() })).max(500).optional(),
  dialogs: z.array(z.object({ id: z.string().max(120), title: z.string().max(200) })).max(500).optional(),
  commands: z.array(z.object({ id: z.string().max(120), title: z.string().max(200), group: z.string().max(60).optional(), keys: z.union([z.string().max(40), z.array(z.string().max(40)).max(6)]).optional() })).max(1000).optional(),
}).describe('Renderer registrations (panels, dialogs, commands); only the app window knows them');

const Source = z.object({
  type: z.enum(['product', 'markdown', 'project', 'app']).describe('product: a bundled product document (id from app.docs.list); markdown: inline markdown; project: a generated document of the open project; app: generated application reference'),
  id: z.string().max(80).optional().describe('product document id, e.g. "changelog.md"; app: reference | hotkeys | api; project: manual | hotkeys | pitch | firmware-page | howto | changelog'),
  markdown: z.string().max(2_000_000).optional(),
  kind: z.enum(DOC_KINDS as unknown as [DocKind, ...DocKind[]]).optional(),
  title: z.string().max(200).optional(),
  screenshots: z.boolean().default(false).describe('project: render screen images with screen.render (writes PNGs into reports/)'),
  ui: UiInfo.optional(),
  query: z.string().max(200).optional().describe('only entries matching this search'),
  version: z.string().max(40).optional().describe('changelog: only this release'),
});
type SourceInput = z.infer<typeof Source>;

interface Resolved { markdown: string; kind: DocKind; title: string; id: string; images: Record<string, string>; query?: string; version?: string }

/** Options for registerDocsTools (tests inject fakes). */
export interface DocsToolOptions {
  /** Workspace directory fallback when the main process does not provide `app.docs.exportTargets`. */
  workspaceDir?: () => string | null;
}

/** Register the documentation tools. */
export function registerDocsTools(registry: ToolRegistry, host: HostServices, opts: DocsToolOptions = {}): void {
  const call = async <T>(name: string, input: unknown, ctx?: Pick<ToolContext, 'signal'>): Promise<T> => {
    const r = await registry.invoke<T>(name, input, { source: 'system', signal: ctx?.signal });
    if (!r.ok) fail(r.error.code, `${name}: ${r.error.message}`, { hint: r.error.hint });
    return (r as { ok: true; data: T }).data;
  };

  const profileOf = (id: string): HardwareProfile | null => { try { return getHardwareProfile(id); } catch { return null; } };

  const readHistory = (dir: string): HistoryEntry[] => {
    const file = join(dir, '.fm1box', 'history.jsonl');
    if (!existsSync(file)) return [];
    const st = statSync(file);
    let text = readFileSync(file, 'utf8');
    if (st.size > 4_000_000) text = text.slice(-4_000_000);
    const out: HistoryEntry[] = [];
    for (const line of text.split('\n').slice(-20_000)) {
      if (!line.trim()) continue;
      try { const j = JSON.parse(line) as HistoryEntry; if (typeof j.at === 'string') out.push({ at: j.at, revision: j.revision, kind: j.kind, source: j.source, label: typeof j.label === 'string' ? j.label.slice(0, 200) : undefined, ops: j.ops }); } catch { /* skip a torn line */ }
    }
    return out;
  };

  /** Generate a project document (optionally rendering screenshots through screen.render). */
  const projectDoc = async (kind: ProjectDocKind, screenshots: boolean, ctx?: Pick<ToolContext, 'signal' | 'progress'>) => {
    const project = host.requireProject();
    const dir = host.requireProjectDir();
    const shots: Record<string, string> = {};
    const images: Record<string, string> = {};
    const warnings: string[] = [];
    if (screenshots && ['manual', 'pitch', 'firmware-page'].includes(kind)) {
      if (!registry.has('screen.render')) warnings.push('screen.render is not available: screenshots were left out');
      else {
        const ids = project.screenOrder.filter((id) => project.screens[id]);
        for (const [n, id] of ids.entries()) {
          ctx?.progress?.(n / Math.max(1, ids.length), `Rendering ${project.screens[id]!.name}`);
          const r = await registry.invoke<{ path: string; absolutePath: string }>('screen.render', { screenId: id, scale: 2, fileName: `docs-${fileSlug(project.screens[id]!.name)}-${fileSlug(id)}`.slice(0, 80) }, { source: 'system', signal: ctx?.signal });
          if (!r.ok) { warnings.push(`${project.screens[id]!.name}: ${r.error.message}`); continue; }
          shots[id] = r.data.path;
          try { images[r.data.path] = `data:image/png;base64,${readFileSync(r.data.absolutePath).toString('base64')}`; } catch (e) { warnings.push(`${r.data.path}: ${(e as Error).message}`); }
        }
      }
    }
    let budget: BudgetSummaryLike | null = null;
    if (registry.has('budget.report')) {
      const r = await registry.invoke<BudgetSummaryLike>('budget.report', {}, { source: 'system', signal: ctx?.signal });
      if (r.ok) budget = r.data; else warnings.push(`budget: ${r.error.message}`);
    }
    const doc = generateProjectDoc(kind, { project, profile: profileOf(project.hardwareProfileId), screenshots: shots, budget, history: readHistory(dir), appVersion: undefined });
    return { ...doc, images, warnings };
  };

  const resolve = async (src: SourceInput, ctx?: Pick<ToolContext, 'signal' | 'progress'>): Promise<Resolved> => {
    switch (src.type) {
      case 'markdown':
        if (typeof src.markdown !== 'string') fail('invalid_input', 'source.markdown is required for type "markdown"');
        return { markdown: src.markdown!, kind: src.kind ?? buildDocModel(src.markdown!).kind, title: src.title ?? '', id: src.id ?? 'document', images: {}, query: src.query, version: src.version };
      case 'product': {
        if (!src.id) fail('invalid_input', 'source.id is required for type "product"', { hint: 'Call app.docs.list for ids.' });
        const d = await call<{ id: string; title: string; markdown: string }>('app.docs.read', { id: src.id }, ctx);
        return { markdown: d.markdown, kind: src.kind ?? (d.id === 'changelog.md' ? 'changelog' : d.id === 'api-reference.md' ? 'reference' : 'manual'), title: d.title, id: d.id.replace(/\.md$/, ''), images: {}, query: src.query, version: src.version };
      }
      case 'project': {
        const kind = (src.id ?? 'manual') as ProjectDocKind;
        if (!PROJECT_DOC_KINDS.includes(kind)) fail('invalid_input', `Unknown project document "${src.id}"`, { hint: `One of ${PROJECT_DOC_KINDS.join(', ')}` });
        const g = await projectDoc(kind, src.screenshots, ctx);
        return { markdown: g.markdown, kind: g.docKind, title: g.title, id: `${fileSlug(host.requireProject().name)}-${kind}`, images: g.images, query: src.query, version: src.version };
      }
      case 'app': {
        const id = src.id ?? 'reference';
        if (id === 'reference') return { markdown: generateAppReference({ tools: registry.list(), ui: src.ui }), kind: 'reference', title: 'Application reference', id: 'app-reference', images: {}, query: src.query };
        if (id === 'hotkeys') {
          if (!src.ui?.commands) fail('invalid_input', 'The hotkeys reference needs the registered commands (source.ui.commands).', { hint: 'Generate it from the app window (Documentation → App hotkeys).' });
          return { markdown: generateAppHotkeys({ commands: src.ui!.commands }), kind: 'hotkeys', title: 'Keyboard shortcuts', id: 'app-hotkeys', images: {}, query: src.query };
        }
        if (id === 'api') {
          const file = join(host.resourcesDir, 'docs', 'reference', 'api.md');
          if (!existsSync(file)) fail('not_found', 'The API reference has not been generated.', { hint: 'Run node scripts/gen-api-docs.mjs (part of gen-resources).' });
          return { markdown: readFileSync(file, 'utf8'), kind: 'reference', title: 'API reference', id: 'api-reference', images: {}, query: src.query };
        }
        return fail('invalid_input', `Unknown app document "${id}"`, { hint: 'One of reference, hotkeys, api' });
      }
    }
  };

  const renderHtml = (r: Resolved, styleId: string | undefined) => {
    const style = styleId ?? defaultStyleFor(r.kind);
    if (!getDocStyle(style)) fail('invalid_input', `Unknown style "${style}"`, { hint: `One of ${listDocStyles().map((s) => s.id).join(', ')}` });
    const model = filterDoc(buildDocModel(r.markdown, { id: r.id, kind: r.kind, title: r.title }), { query: r.query, version: r.version ?? null });
    return { style, model, html: renderDocHtml(model, style, { resolveImage: (src) => r.images[src] ?? null, generator: 'FM1box docs' }) };
  };

  const exportTargets = async (): Promise<{ workspaceDir: string | null; projectDir: string | null }> => {
    if (registry.has('app.docs.exportTargets')) {
      const r = await registry.invoke<{ workspaceDir: string | null; projectDir: string | null }>('app.docs.exportTargets', {}, { source: 'system' });
      if (r.ok) return r.data;
    }
    let projectDir: string | null = null;
    try { projectDir = host.getStore() ? host.requireProjectDir() : null; } catch { projectDir = null; }
    return { workspaceDir: opts.workspaceDir?.() ?? process.env.FM1BOX_WORKSPACE ?? join(homedir(), 'Documents', 'FM1box'), projectDir };
  };

  registry.registerAll([
    defineTool({
      name: 'docs.styles', family: 'docs', version: '1.0.0', readOnly: true, permissions: [],
      description: 'List the documentation styles (id, display name naming the layout it emulates, description, document kinds it is designed for). Every style renders every document.',
      input: z.object({}),
      handler: () => ({ styles: listDocStyles().map((s) => ({ id: s.id, name: s.name, description: s.description, kinds: s.kinds })), defaults: Object.fromEntries(DOC_KINDS.map((k) => [k, defaultStyleFor(k)])) }),
    }),
    defineTool({
      name: 'docs.render', family: 'docs', version: '1.0.0', readOnly: true, permissions: ['project.read'], timeoutMs: 120_000,
      permissionsFor: (i) => (i.source.type === 'project' && i.source.screenshots ? ['project.write'] : []),
      description: 'Render a document (product doc, changelog, inline markdown, or a generated app / project doc) in a style to self-contained HTML (inline CSS, no scripts, no external references). Returns the HTML, or with summaryOnly just its size and hash.',
      input: z.object({ source: Source, style: z.string().max(40).optional().describe('style id from docs.styles; default depends on the document kind'), summaryOnly: z.boolean().default(false) }),
      handler: async (i, ctx) => {
        const r = await resolve(i.source, ctx);
        const out = renderHtml(r, i.style);
        return { title: out.model.title, kind: out.model.kind, style: out.style, bytes: out.html.length, sha256: sha256(out.html), ...(i.summaryOnly ? {} : { html: out.html }) };
      },
    }),
    defineTool({
      name: 'docs.generateApp', family: 'docs', version: '1.0.0', readOnly: true, permissions: [],
      description: 'Generate FM1box application documentation as markdown: reference (every tool by family with inputs and permissions, plus panels / dialogs / commands when given), hotkeys (needs ui.commands) or api (extracted docstrings).',
      input: z.object({ kind: z.enum(['reference', 'hotkeys', 'api']).default('reference'), ui: UiInfo.optional() }),
      handler: async (i) => {
        const r = await resolve({ type: 'app', id: i.kind, ui: i.ui, screenshots: false });
        return { title: r.title, kind: r.kind, markdown: r.markdown, sha256: sha256(r.markdown) };
      },
    }),
    defineTool({
      name: 'docs.generateProject', family: 'docs', version: '1.0.0', permissions: ['project.read'], timeoutMs: 180_000,
      permissionsFor: (i) => (i.screenshots ? ['project.write'] : []),
      description: 'Generate documentation of the open project as markdown: manual, hotkeys (controls card), pitch (one-page overview), firmware-page, howto (task guides derived from the screen flow and control map) or changelog (from the project history). Deterministic; screenshots via screen.render.',
      input: z.object({ kind: z.enum(PROJECT_DOC_KINDS as unknown as [ProjectDocKind, ...ProjectDocKind[]]).default('manual'), screenshots: z.boolean().default(true), includeImages: z.boolean().default(false).describe('return the screenshots as data URIs (for previews)') }),
      handler: async (i, ctx) => {
        const g = await projectDoc(i.kind, i.screenshots, ctx);
        return { kind: g.kind, docKind: g.docKind, title: g.title, markdown: g.markdown, sha256: sha256(g.markdown), screenshots: Object.keys(g.images), ...(i.includeImages ? { images: g.images } : {}), ...(g.warnings.length ? { warnings: g.warnings } : {}) };
      },
    }),
    defineTool({
      name: 'docs.export', family: 'docs', version: '1.0.0', permissions: ['fs.write'], timeoutMs: 180_000,
      permissionsFor: (i) => (i.destination === 'project' ? ['project.write'] : []),
      summarize: (i) => `Export ${i.source.type} document ${i.source.id ?? ''} as ${i.format.toUpperCase()} to the ${i.destination}`.replace(/\s+/g, ' '),
      description: 'Export a document as self-contained HTML, markdown or PDF into the project reports/docs/ folder, the workspace docs-exports/ folder, or a file the operator picks (destination "dialog", operator only). Returns the path, size and SHA-256.',
      input: z.object({ source: Source, style: z.string().max(40).optional(), format: z.enum(['html', 'md', 'pdf']), destination: z.enum(['project', 'workspace', 'dialog']).default('project'), fileName: z.string().max(80).optional() }),
      handler: async (i, ctx) => {
        if (i.destination === 'dialog' && ctx.source !== 'user') fail('denied', 'Only the operator can pick an export file.');
        const r = await resolve(i.source, ctx);
        const base = safeExportName(i.fileName ?? `${r.id}${i.format === 'md' ? '' : `-${i.style ?? defaultStyleFor(r.kind)}`}`, i.format);
        let content: string;
        let style: string | null = null;
        if (i.format === 'md') content = r.markdown;
        else { const out = renderHtml(r, i.style); content = out.html; style = out.style; }
        if (i.format === 'pdf') {
          const targets = await exportTargets();
          const dir = i.destination === 'project' ? (targets.projectDir ? join(targets.projectDir, 'reports', 'docs') : null) : i.destination === 'workspace' ? (targets.workspaceDir ? join(targets.workspaceDir, 'docs-exports') : null) : null;
          if (i.destination !== 'dialog' && !dir) fail('no_project', i.destination === 'project' ? 'No project is open.' : 'The workspace folder is unknown.');
          if (!registry.has('app.docs.exportPdf')) fail('unavailable', 'PDF export needs the desktop app (app.docs.exportPdf is not registered).');
          const res = await call<{ path: string; bytes: number; sha256: string } | { canceled: true }>('app.docs.exportPdf', i.destination === 'dialog' ? { html: content, dialog: true, defaultName: base } : { html: content, path: join(dir!, base) }, ctx);
          return { format: 'pdf', style, ...res };
        }
        if (i.destination === 'dialog') {
          if (!registry.has('app.docs.saveFile')) fail('unavailable', 'Save dialogs need the desktop app.');
          const res = await call<{ path: string; bytes: number; sha256: string } | { canceled: true }>('app.docs.saveFile', { content, ext: i.format, defaultName: base }, ctx);
          return { format: i.format, style, ...res };
        }
        const targets = await exportTargets();
        const root = i.destination === 'project' ? targets.projectDir : targets.workspaceDir;
        if (!root) fail('no_project', i.destination === 'project' ? 'No project is open; export to the workspace instead.' : 'The workspace folder is unknown.');
        const dir = i.destination === 'project' ? join(root!, 'reports', 'docs') : join(root!, 'docs-exports');
        const checked = validateExportPath(join(dir, base), [root!], i.format);
        if (!checked.ok) fail('path_not_allowed', checked.error);
        const path = (checked as { ok: true; path: string }).path;
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, content, 'utf8');
        return { format: i.format, style, path, bytes: Buffer.byteLength(content), sha256: sha256(content) };
      },
    }),
    defineTool({
      name: 'docs.coverage', family: 'docs', version: '1.0.0', readOnly: true, permissions: [],
      description: 'Documentation coverage: tools with and without a description of at least 20 characters (live registry), plus exported symbols with docstrings and UI controls with tooltips per package from the last gen-api-docs run.',
      input: z.object({ listMissing: z.boolean().default(false).describe('include the names of undocumented tools') }),
      handler: (i) => {
        const tools = registry.list();
        const weak = tools.filter((t) => (t.description ?? '').trim().length < 20);
        let packages: unknown = null;
        const file = join(host.resourcesDir, 'docs', 'reference', 'coverage.json');
        if (existsSync(file)) { try { packages = (JSON.parse(readFileSync(file, 'utf8')) as { packages?: unknown }).packages ?? null; } catch { packages = null; } }
        return {
          tools: { total: tools.length, described: tools.length - weak.length, missing: weak.length, ...(i.listMissing ? { missingNames: weak.map((t) => t.name) } : {}) },
          packages, packagesNote: packages ? undefined : 'Run node scripts/gen-api-docs.mjs --coverage to produce per-package docstring and tooltip coverage.',
        };
      },
    }),
  ]);
}

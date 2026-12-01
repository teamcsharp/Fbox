/**
 * Project and element archive tools (.fm1box, .fm1instrument, .fm1screen, .fm1motion, .fm1component).
 * Export walks the project directory and leaves out secrets, device backups, conversations and caches;
 * import validates every path and hash before a single byte is written.
 */
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { z } from 'zod';
import {
  ARCHIVE_EXTENSION, ArchiveError, DATA_FILE, cmd, exclusionReason, exportComponent, exportInstrument, exportMotion, exportScreen,
  importElement, packArchive, readProjectFromArchive, unpackArchive, type Asset,
} from '@fm1box/project-model';
import { defineTool, fail, type ToolContext, type ToolRegistry } from '@fm1box/tools';
import { PROJECT_FILE, type ProjectService } from './projects';

const MAX_EXPORT_BYTES = 512 * 1024 * 1024;

async function walk(root: string, dir: string, out: string[]): Promise<void> {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const abs = join(dir, entry.name);
    if (entry.isSymbolicLink()) continue; // never follow links out of the project
    if (entry.isDirectory()) await walk(root, abs, out);
    else if (entry.isFile()) out.push(relative(root, abs).split(sep).join('/'));
  }
}

function archiveFail(err: unknown): never {
  if (err instanceof ArchiveError) {
    fail(err.code, err.message, { hint: err.code === 'unsafe_path' ? 'The archive was rejected and nothing was written.' : undefined });
  }
  throw err;
}

/**
 * Register `project.export`, `project.import`, `project.duplicate`, `element.export` and `element.import`.
 * Exports go to `<workspace>/exports` by default and must stay inside the workspace (`path_not_allowed`);
 * a project export is capped at 512 MiB (`too_large`) and can be cancelled (`cancelled`). Imports create a
 * new uniquely named project directory (or one undo step for elements); archive problems surface as the
 * ArchiveError code (e.g. `unsafe_path`, in which case nothing was written). Unreadable input: `not_found`.
 */
export function registerArchiveTools(registry: ToolRegistry, service: ProjectService, deps: { getWorkspaceDir: () => string; appVersion: string }): void {
  const exportsDir = () => join(deps.getWorkspaceDir(), 'exports');
  /** Output must stay inside the workspace (default: <workspace>/exports). */
  const resolveOut = (outPath: string | undefined, fileName: string): string => {
    const ws = resolve(deps.getWorkspaceDir());
    const target = resolve(outPath ?? join(exportsDir(), fileName));
    if (target !== ws && !target.startsWith(ws + sep)) fail('path_not_allowed', `Exports must be written inside the workspace (${ws}).`, { hint: 'Omit outPath to use <workspace>/exports.' });
    return target;
  };
  const safeName = (name: string) => name.replace(/[^a-zA-Z0-9 _-]+/g, '').trim().replace(/\s+/g, '-').slice(0, 60) || 'export';
  const loadBytes = async (input: { path?: string; base64?: string }): Promise<Uint8Array> => {
    if (input.base64) return new Uint8Array(Buffer.from(input.base64, 'base64'));
    if (!input.path) fail('invalid_input', 'Provide either path or base64.');
    try { return new Uint8Array(await readFile(input.path!)); } catch { return fail('not_found', `Cannot read ${input.path}`); }
  };

  registry.registerAll([
    defineTool({
      name: 'project.export', family: 'project', version: '1.0.0', permissions: ['project.read', 'fs.write'], timeoutMs: 300_000,
      description: 'Export the open project as a .fm1box archive (source, designs, assets, presets, tests, reports, provenance, licences, build artifacts). Secrets, device backups and conversations are excluded.',
      input: z.object({ outPath: z.string().optional(), includeBuildArtifacts: z.boolean().default(true), dependencyLocks: z.record(z.string(), z.string()).default({}) }),
      summarize: () => 'Write a .fm1box archive of the open project into the workspace',
      handler: async (input, ctx: ToolContext) => {
        await service.flush();
        const dir = service.requireDir();
        const project = service.requireStore().project;
        const all: string[] = [];
        await walk(dir, dir, all);
        const files: Record<string, Uint8Array> = {};
        const excluded: string[] = [];
        let total = 0;
        for (const rel of all.sort()) {
          const reason = exclusionReason(rel, input.includeBuildArtifacts ? [] : [{ pattern: /^build\//, reason: 'build artifacts (not requested)' }]);
          if (reason) { excluded.push(`${rel} — ${reason}`); continue; }
          const st = await stat(join(dir, rel));
          total += st.size;
          if (total > MAX_EXPORT_BYTES) fail('too_large', `Project exceeds ${MAX_EXPORT_BYTES} bytes; exclude build artifacts or large reports.`);
          files[rel] = new Uint8Array(await readFile(join(dir, rel)));
          if (ctx.signal.aborted) fail('cancelled', 'Export cancelled');
        }
        files[DATA_FILE.fm1box] = new Uint8Array(Buffer.from(JSON.stringify(project, null, 2)));
        const { bytes, manifest } = packArchive({
          kind: 'fm1box', name: project.name, files, provenance: project.provenance, licenses: project.licenses,
          dependencyLocks: input.dependencyLocks, excluded, createdWith: `FM1box ${deps.appVersion}`,
        });
        const out = resolveOut(input.outPath, `${safeName(project.name)}${ARCHIVE_EXTENSION.fm1box}`);
        await mkdir(dirname(out), { recursive: true });
        await writeFile(out, bytes);
        return { path: out, bytes: bytes.length, files: manifest.contents.length, excluded: excluded.length, excludedSample: excluded.slice(0, 10) };
      },
    }),
    defineTool({
      name: 'project.import', family: 'project', version: '1.0.0', permissions: ['project.write', 'fs.read'], timeoutMs: 300_000,
      description: 'Import a .fm1box archive as a new project in the workspace (validated paths + hashes) and open it.',
      input: z.object({ path: z.string().optional(), base64: z.string().optional(), name: z.string().max(80).optional() }),
      handler: async (input) => {
        const bytes = await loadBytes(input);
        let unpacked, project;
        try {
          unpacked = unpackArchive(bytes, { expectKind: 'fm1box' });
          project = readProjectFromArchive(unpacked);
        } catch (err) { return archiveFail(err); }
        if (input.name) project = { ...project, name: input.name };
        const ws = deps.getWorkspaceDir();
        await mkdir(ws, { recursive: true });
        const base = safeName(project.name);
        let slug = base;
        for (let i = 2; existsSync(join(ws, slug)); i++) slug = `${base}-${i}`;
        const dir = resolve(ws, slug);
        for (const [rel, data] of Object.entries(unpacked.files)) {
          if (rel === DATA_FILE.fm1box) continue;
          const abs = resolve(dir, rel);
          if (!abs.startsWith(dir + sep)) fail('unsafe_path', `Refusing to write outside the project: ${rel}`);
          await mkdir(dirname(abs), { recursive: true });
          await writeFile(abs, data);
        }
        await mkdir(join(dir, '.fm1box'), { recursive: true });
        await writeFile(join(dir, PROJECT_FILE), JSON.stringify(project, null, 2), 'utf8');
        await service.flush();
        const snap = await service.open(dir);
        return { path: snap.path, id: project.id, name: project.name, files: unpacked.manifest.contents.length, dependencyLocks: unpacked.manifest.dependencyLocks, sourceCreatedWith: unpacked.manifest.createdWith };
      },
    }),
    defineTool({
      name: 'project.duplicate', family: 'project', version: '1.0.0', permissions: ['project.write'], timeoutMs: 300_000,
      description: 'Fork the open project into a new project directory with a new identity and open it.',
      input: z.object({ name: z.string().min(1).max(80) }),
      handler: async (input, ctx) => {
        const exp = await registry.invoke<{ path: string }>('project.export', { includeBuildArtifacts: false }, { source: ctx.source, signal: ctx.signal });
        if (!exp.ok) fail(exp.error.code, exp.error.message);
        const imp = await registry.invoke<{ path: string; id: string }>('project.import', { path: (exp as { data: { path: string } }).data.path, name: input.name }, { source: ctx.source, signal: ctx.signal });
        if (!imp.ok) fail(imp.error.code, imp.error.message);
        return (imp as { data: unknown }).data;
      },
    }),
    defineTool({
      name: 'element.export', family: 'project', version: '1.0.0', permissions: ['project.read', 'fs.write'],
      description: 'Export one instrument (.fm1instrument), screen (.fm1screen), motion (.fm1motion) or component (.fm1component) with its assets.',
      input: z.object({ kind: z.enum(['instrument', 'screen', 'motion', 'component']), id: z.string(), outPath: z.string().optional() }),
      handler: async (input) => {
        const project = service.requireStore().project;
        const dir = service.requireDir();
        const read = (a: Asset) => { try { return new Uint8Array(readFileSync(service.resolveInProject(a.path))); } catch { return null; } };
        void dir;
        let bytes: Uint8Array, name: string, ext: string;
        try {
          if (input.kind === 'instrument') { bytes = exportInstrument(project, input.id); name = project.instruments[input.id]!.name; ext = ARCHIVE_EXTENSION.fm1instrument; }
          else if (input.kind === 'screen') { bytes = exportScreen(project, input.id, read); name = project.screens[input.id]!.name; ext = ARCHIVE_EXTENSION.fm1screen; }
          else if (input.kind === 'motion') { bytes = exportMotion(project, input.id, read); name = project.motions[input.id]!.name; ext = ARCHIVE_EXTENSION.fm1motion; }
          else { bytes = exportComponent(project, input.id, read); name = project.components[input.id]!.name; ext = ARCHIVE_EXTENSION.fm1component; }
        } catch (err) { return archiveFail(err); }
        const out = resolveOut(input.outPath, `${safeName(name)}${ext}`);
        await mkdir(dirname(out), { recursive: true });
        await writeFile(out, bytes);
        return { path: out, bytes: bytes.length };
      },
    }),
    defineTool({
      name: 'element.import', family: 'project', version: '1.0.0', permissions: ['project.write', 'fs.read'],
      description: 'Import a .fm1instrument / .fm1screen / .fm1motion / .fm1component archive into the open project (one undo step).',
      input: z.object({ path: z.string().optional(), base64: z.string().optional() }),
      handler: async (input, ctx) => {
        const bytes = await loadBytes(input);
        let imp;
        try { imp = importElement(bytes); } catch (err) { return archiveFail(err); }
        const project = service.requireStore().project;
        for (const [rel, data] of Object.entries(imp.assetFiles)) {
          const abs = service.resolveInProject(rel);
          await mkdir(dirname(abs), { recursive: true });
          await writeFile(abs, data);
        }
        const ops = [
          ...imp.assets.flatMap((a) => cmd.putAsset(a).ops),
          ...imp.components.flatMap((c) => cmd.saveComponent(c).ops),
          ...(imp.instrument ? cmd.addInstrument(imp.instrument, imp.graph).ops : []),
          ...(imp.screen ? cmd.addScreen(project, imp.screen).ops : []),
          ...(imp.motion ? cmd.putMotion(imp.motion).ops : []),
        ];
        const label = `Import ${imp.kind.replace('fm1', '')} "${imp.manifest.name}"`;
        service.apply({ label, ops }, ctx.source === 'agent' ? 'agent' : 'import');
        return {
          kind: imp.kind, name: imp.manifest.name,
          ids: { instrument: imp.instrument?.id, graph: imp.graph?.id, screen: imp.screen?.id, motion: imp.motion?.id, components: imp.components.map((c) => c.id), assets: imp.assets.map((a) => a.id) },
        };
      },
    }),
  ]);
}

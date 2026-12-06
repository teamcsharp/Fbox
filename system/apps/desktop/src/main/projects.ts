/**
 * ProjectService — owns the authoritative ProjectStore for the open project, persistence (atomic
 * autosave), change history log and the core `project.*` tools.
 */
import { mkdir, mkdtemp, cp, lstat, realpath, readFile, readdir, rename, stat, writeFile, appendFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { existsSync } from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { z } from 'zod';
import { createStarterProject, STARTER_TEMPLATES } from '@fm1box/composer';
import { listFirmwareTemplates, installFirmwareStarter } from './firmware-starters';
import { createEmptyProject, Project, ProjectStore, ProjectValidationError, type ChangeEvent, type Command } from '@fm1box/project-model';
import { defineTool, fail, type ToolRegistry } from '@fm1box/tools';
import type { BridgeEvents, ProjectSnapshot } from '@fm1box/editor';

/** File name of the project document inside a project directory (JSON of the `Project` schema). */
export const PROJECT_FILE = 'project.fm1box.json';

const OpSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('set'), path: z.array(z.union([z.string(), z.number()])), value: z.unknown() }),
  z.object({ op: z.literal('insert'), path: z.array(z.union([z.string(), z.number()])), index: z.number().int(), value: z.unknown() }),
  z.object({ op: z.literal('remove'), path: z.array(z.union([z.string(), z.number()])), index: z.number().int() }),
  z.object({ op: z.literal('move'), path: z.array(z.union([z.string(), z.number()])), from: z.number().int(), to: z.number().int() }),
]);
/** Zod schema for a project edit command arriving over a tool call: a label (≤ 200 chars), up to 5000 set/insert/remove/move ops, optional coalesce key. */
export const CommandSchema = z.object({ label: z.string().max(200), ops: z.array(OpSchema).max(5000), coalesceKey: z.string().optional() });

/** What the ProjectService needs from the host: the workspace directory, the bridge event emitter (`project:opened` / `project:changed`) and the log. */
export interface ProjectServiceDeps {
  resourcesDir?: string;
  userTemplatesDir?: string;
  /** Scratch storage outside the workspace; never included in project.list. */
  draftsDir?: string;
  /** Host recycle-bin operation; a rejection leaves the project listed for retry. */
  trashItem?: (path: string) => Promise<void>;
  getWorkspaceDir: () => string;
  emit: <C extends keyof BridgeEvents>(channel: C, payload: BridgeEvents[C]) => void;
  log: (level: 'info' | 'warn' | 'error', message: string) => void;
}

/**
 * Holds the one open project. Every change goes through `apply` (validated by the store; failures become
 * `invalid_change` and leave the project untouched), is broadcast as `project:changed`, autosaved 400 ms
 * after the last change (atomic temp-file + rename) and appended to `.fm1box/history.jsonl`.
 * `requireStore` / `requireDir` throw `no_project` when nothing is open; `resolveInProject` throws
 * `path_outside_project` for paths escaping the project; `open` throws `not_found` / `invalid_project`.
 */
export class ProjectService {
  private store: ProjectStore | null = null;
  private dir: string | null = null;
  private unsubscribe: (() => void) | null = null;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private saving: Promise<void> = Promise.resolve();
  private currentOrigin: string | undefined;
  private temporary = false;
  private promotion: Promise<void> | null = null;
  private deleting = false;
  private openListeners = new Set<(store: ProjectStore | null, dir: string | null) => void>();

  constructor(private deps: ProjectServiceDeps) {}

  /** Other main-process services read and change the project through the store. */
  getStore(): ProjectStore | null { return this.store; }
  /** Return the editable store; reject missing projects and edits during an active recycle operation. */
  requireStore(): ProjectStore {
    if (this.deleting) fail('busy', 'This project is being moved to the Recycle Bin.');
    if (!this.store) fail('no_project', 'No project is open.', { hint: 'Call project.create or project.open first.' });
    return this.store!;
  }
  getDir(): string | null { return this.dir; }
  requireDir(): string {
    if (!this.dir) fail('no_project', 'No project is open.', { hint: 'Call project.create or project.open first.' });
    return this.dir!;
  }
  onOpen(listener: (store: ProjectStore | null, dir: string | null) => void): () => void {
    this.openListeners.add(listener);
    return () => this.openListeners.delete(listener);
  }

  snapshot(): ProjectSnapshot {
    return {
      project: this.store?.project ?? null,
      revision: this.store?.revision ?? 0,
      path: this.dir,
      temporary: this.temporary,
      canUndo: this.store?.canUndo ?? false,
      canRedo: this.store?.canRedo ?? false,
    };
  }

  /** Resolve a path inside the open project directory; rejects traversal outside it. */
  resolveInProject(relPath: string): string {
    const root = this.requireDir();
    const abs = resolve(root, relPath);
    if (abs !== root && !abs.startsWith(root + sep)) fail('path_outside_project', `Path "${relPath}" escapes the project directory.`);
    return abs;
  }

  /** Create an editable scratch project, including template files; only saveExplicit commits it to the workspace. */
  async create(name: string, parentDir?: string, templateId?: string): Promise<ProjectSnapshot> {
    const sourceTemplate = !!templateId?.startsWith('source-');
    if (templateId && templateId!=='studio-demo' && !sourceTemplate && !STARTER_TEMPLATES.some((t) => t.id === templateId)) fail('invalid_input', `Unknown starter template: ${templateId}`);
    const project = templateId && !sourceTemplate ? createStarterProject(templateId, name.trim() || 'Untitled') : createEmptyProject(name.trim() || 'Untitled');
    const dir = await this.createScratchDirectory(parentDir);
    if (sourceTemplate) await installFirmwareStarter(project, dir, this.deps.resourcesDir!, templateId!, this.deps.userTemplatesDir);
    await this.writeAtomic(join(dir, PROJECT_FILE), JSON.stringify(project, null, 2));
    await this.flush();
    return this.adopt(project, dir, true);
  }

  /** Allocate a private temporary working tree for new projects and archive imports, without listing it in the workspace. */
  async createScratchDirectory(parentDir?: string): Promise<string> {
    const workspace = parentDir ?? this.deps.draftsDir ?? join(tmpdir(), 'fbox-drafts');
    await mkdir(workspace, { recursive: true });
    const dir = await mkdtemp(join(workspace, 'draft-'));
    for (const sub of ['assets', 'src', 'build', 'tests', 'reports', '.fm1box']) await mkdir(join(dir, sub), { recursive: true });
    await writeFile(join(dir, '.fm1box', 'temporary'), 'Save explicitly to keep this project.');
    return dir;
  }

  /** Explicit Save promotes a scratch project once, preserving files, undo history and concurrent edits.
   * Copy failures retain the draft and surface to the caller. Scratch copies remain in temporary storage.
   */
  async saveExplicit(): Promise<void> {
    this.requireStore();
    if (this.promotion) return this.promotion;
    this.promotion = this.persistDraft();
    try { await this.promotion; } finally { this.promotion = null; }
  }

  /** Reserve a unique destination, copy scratch files, then atomically publish the current document. */
  private async persistDraft(): Promise<void> {
    await this.flush();
    if (!this.temporary) return;
    const store = this.requireStore(), scratch = this.requireDir();
    const workspace = resolve(this.deps.getWorkspaceDir());
    await mkdir(workspace, { recursive: true });
    const base = store.project.name.replace(/[^a-zA-Z0-9 _-]+/g, '').trim().replace(/\s+/g, '-').slice(0, 60) || 'project';
    let destination = join(workspace, base);
    for (let i = 2;; i++) {
      try { await mkdir(destination); break; }
      catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e; destination = join(workspace, `${base}-${i}`); }
    }
    await cp(scratch, destination, { recursive: true, filter: file => file !== join(scratch, '.fm1box', 'temporary') && basename(file) !== PROJECT_FILE && !basename(file).startsWith(`${PROJECT_FILE}.tmp-`) });
    if (this.store !== store || this.dir !== scratch) fail('project_changed', 'The project changed while saving; retry Save on the current project.');
    await this.flush();
    const revision = store.revision;
    await this.writeAtomic(join(destination, PROJECT_FILE), JSON.stringify(store.project, null, 2));
    this.dir = destination;
    this.temporary = false;
    if (store.revision === revision) store.markSaved();
    await this.flush();
    this.deps.emit('project:opened', { project: store.project, revision: store.revision, path: destination });
  }

  /** Move a validated direct workspace project to the OS Recycle Bin. Rejects links, roots and external paths. */
  async deleteProject(path: string): Promise<void> {
    const workspace = await realpath(this.deps.getWorkspaceDir());
    const target = resolve(path);
    const canonical = await realpath(target);
    if ((await realpath(dirname(target))).toLowerCase() !== workspace.toLowerCase() || (await lstat(target)).isSymbolicLink() || dirname(canonical).toLowerCase() !== workspace.toLowerCase()) fail('path_not_allowed', 'Only ordinary project folders directly inside the workspace can be deleted here.');
    Project.parse(JSON.parse(await readFile(join(target, PROJECT_FILE), 'utf8')));
    if (!this.deps.trashItem) fail('unavailable', 'Recycle Bin is not available.');
    const active = this.dir ? (await realpath(this.dir)).toLowerCase() === canonical.toLowerCase() : false;
    if (active) await this.flush();
    if (active) this.deleting = true;
    try { await this.deps.trashItem!(canonical); if (active) this.clear(); }
    finally { this.deleting = false; }
  }

  firmwareTemplates() { return listFirmwareTemplates(this.deps.userTemplatesDir); }

  /** Validate and open a saved project; flush the previous project's working files first. */
  async open(path: string): Promise<ProjectSnapshot> {
    const file = path.endsWith('.json') ? path : join(path, PROJECT_FILE);
    let raw: string;
    try { raw = await readFile(file, 'utf8'); } catch { return fail('not_found', `No fBox project at ${path}`, { hint: 'Use project.list to see available projects.' }); }
    let json: unknown;
    try { json = JSON.parse(raw); } catch (e) { return fail('invalid_project', `Project file is not valid JSON: ${(e as Error).message}`); }
    const parsed = Project.safeParse(json);
    if (!parsed.success) {
      return fail('invalid_project', `Project file failed validation: ${parsed.error.issues.slice(0, 5).map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`, { details: parsed.error.issues });
    }
    await this.flush();
    return this.adopt(parsed.data, dirname(file), existsSync(join(dirname(file), '.fm1box', 'temporary')));
  }

  /** Close the current project; temporary working files never become a workspace project implicitly. */
  async close(): Promise<void> {
    await this.flush();
    this.clear();
  }

  /** Detach the current project without writing again, including after a successful recycle-bin operation. */
  private clear(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = null;
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.store = null;
    this.dir = null;
    this.temporary = false;
    for (const l of this.openListeners) l(null, null);
    this.deps.emit('project:opened', { project: null, revision: 0, path: null });
  }

  async list(): Promise<{ name: string; path: string; modifiedAt: string; id: string }[]> {
    const workspace = this.deps.getWorkspaceDir();
    const out: { name: string; path: string; modifiedAt: string; id: string }[] = [];
    let entries: string[] = [];
    try { entries = await readdir(workspace); } catch { return out; }
    for (const entry of entries) {
      const file = join(workspace, entry, PROJECT_FILE);
      try {
        const json = JSON.parse(await readFile(file, 'utf8'));
        const st = await stat(file);
        out.push({ name: String(json.name ?? entry), path: join(workspace, entry), modifiedAt: st.mtime.toISOString(), id: String(json.id ?? '') });
      } catch { /* not a project */ }
    }
    return out.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
  }

  /** Apply a command with the given source; `origin` tags the change event for the renderer that sent it. */
  apply(command: Command, source: 'user' | 'agent' | 'import' | 'system', origin?: string): ChangeEvent {
    const store = this.requireStore();
    this.currentOrigin = origin;
    try {
      return store.apply(command, { source });
    } catch (err) {
      if (err instanceof ProjectValidationError) fail('invalid_change', err.message, { hint: 'The edit was rejected and nothing changed.', details: err.issues });
      fail('invalid_change', (err as Error).message, { hint: 'The edit was rejected and nothing changed. Re-read the project and retry.' });
    } finally {
      this.currentOrigin = undefined;
    }
  }

  /** Write pending edits only to the current working directory; never promotes a temporary project. */
  async flush(): Promise<void> {
    if (this.saveTimer) { clearTimeout(this.saveTimer); this.saveTimer = null; }
    await this.save();
  }

  /** Serialize atomic working-file writes and report failures without poisoning future retries. */
  private async save(): Promise<void> {
    const store = this.store, dir = this.dir;
    if (!store || !dir || !store.dirty) { await this.saving; return; }
    const snapshot = store.project;
    const rev = store.revision;
    const pending = this.saving.then(async () => {
      try {
        await this.writeAtomic(join(dir, PROJECT_FILE), JSON.stringify(snapshot, null, 2));
        if (this.store === store && store.revision === rev) store.markSaved();
      } catch (e) {
        this.deps.log('error', `Autosave failed: ${(e as Error).message}`);
        throw e;
      }
    });
    this.saving = pending.catch(() => undefined);
    await pending;
  }

  /** Replace a UTF-8 document through a same-directory temporary file and rename. */
  private async writeAtomic(file: string, content: string): Promise<void> {
    const tmp = `${file}.tmp-${process.pid}`;
    await writeFile(tmp, content, 'utf8');
    await rename(tmp, file);
  }

  /** Install a store, publish its lifecycle event and checkpoint edits to its current working directory. */
  private adopt(project: Project, dir: string, temporary = false): ProjectSnapshot {
    this.unsubscribe?.();
    const store = new ProjectStore(project);
    this.store = store;
    this.dir = dir;
    this.temporary = temporary;
    this.unsubscribe = store.subscribe((event) => {
      this.deps.emit('project:changed', { event, origin: this.currentOrigin });
      if (this.saveTimer) clearTimeout(this.saveTimer);
      this.saveTimer = setTimeout(() => { this.saveTimer = null; void this.save().catch(() => undefined); }, 400);
      const line = JSON.stringify({ at: new Date().toISOString(), revision: event.revision, kind: event.kind, source: event.source, label: event.label, ops: event.ops.length });
      void appendFile(join(this.dir!, '.fm1box', 'history.jsonl'), line + '\n').catch(() => undefined);
    });
    void mkdir(join(dir, '.fm1box'), { recursive: true }).catch(() => undefined);
    for (const l of this.openListeners) l(store, dir);
    this.deps.emit('project:opened', { project: store.project, revision: store.revision, path: dir });
    this.deps.log('info', `Opened project "${project.name}" at ${dir}`);
    return this.snapshot();
  }
}

/**
 * Register the core project tools: `project.get`, `project.summary`, `project.apply` (returns `resync: true`
 * when `baseRevision` no longer matches, so the caller re-reads), `project.undo` / `project.redo`,
 * `project.historyState`, `project.create`, `project.open`, `project.save`, `project.close` and `project.list`.
 * Changes made by the assistant are recorded with source `agent`, everything else as `user`.
 */
export function registerProjectTools(registry: ToolRegistry, service: ProjectService): void {
  registry.registerAll([
    defineTool({
      name: 'project.get', family: 'project', version: '1.0.0', readOnly: true, permissions: ['project.read'],
      description: 'Return the open project document, its revision and directory.',
      input: z.object({}),
      handler: () => service.snapshot(),
    }),
    defineTool({
      name: 'project.summary', family: 'project', version: '1.0.0', readOnly: true, permissions: ['project.read'],
      description: 'Compact overview of the open project: ids and names of screens, instruments, graphs, motions, assets and firmware references.',
      input: z.object({}),
      handler: () => {
        const p = service.requireStore().project;
        const names = (rec: Record<string, { id: string; name: string }>) => Object.values(rec).map((x) => ({ id: x.id, name: x.name }));
        return {
          id: p.id, name: p.name, revision: service.requireStore().revision, hardwareProfileId: p.hardwareProfileId,
          screens: p.screenOrder.map((id) => ({ id, name: p.screens[id]?.name, kind: p.screens[id]?.kind, widgets: p.screens[id]?.widgets.length ?? 0 })),
          initialScreen: p.flow.initial ?? null, transitions: p.flow.edges.length,
          instruments: names(p.instruments), graphs: Object.values(p.graphs).map((g) => ({ id: g.id, name: g.name, nodes: g.nodes.length })),
          motions: names(p.motions), assets: names(p.assets), firmware: p.firmware.map((f) => ({ id: f.id, name: f.name, role: f.role, capability: f.capability })),
        };
      },
    }),
    defineTool({
      name: 'project.apply', family: 'project', version: '1.0.0', permissions: ['project.write'],
      description: 'Apply a structural edit command (label + ops) to the open project. Prefer the higher-level screen.*, dsp.*, flow.* tools.',
      input: z.object({ command: CommandSchema, baseRevision: z.number().int().optional(), origin: z.string().max(64).optional() }),
      handler: (input, ctx) => {
        const store = service.requireStore();
        const diverged = input.baseRevision !== undefined && input.baseRevision !== store.revision;
        const event = service.apply(input.command as Command, ctx.source === 'agent' ? 'agent' : 'user', diverged ? undefined : input.origin);
        return { revision: event.revision, resync: diverged };
      },
    }),
    defineTool({
      name: 'project.undo', family: 'project', version: '1.0.0', permissions: ['project.write'],
      description: 'Undo the most recent change (manual or agent).',
      input: z.object({}),
      handler: () => { const e = service.requireStore().undo(); return { undone: !!e, label: e?.label ?? null, revision: service.requireStore().revision }; },
    }),
    defineTool({
      name: 'project.redo', family: 'project', version: '1.0.0', permissions: ['project.write'],
      description: 'Redo the most recently undone change.',
      input: z.object({}),
      handler: () => { const e = service.requireStore().redo(); return { redone: !!e, label: e?.label ?? null, revision: service.requireStore().revision }; },
    }),
    defineTool({
      name: 'project.historyState', family: 'project', version: '1.0.0', readOnly: true, permissions: ['project.read'],
      description: 'Undo/redo availability and the recent change history.',
      input: z.object({ limit: z.number().int().min(0).max(200).default(0) }),
      handler: (input) => {
        const s = service.getStore();
        return {
          canUndo: s?.canUndo ?? false, canRedo: s?.canRedo ?? false, revision: s?.revision ?? 0, dirty: s?.dirty ?? false,
          recent: s ? s.history().slice(-input.limit || s.history().length).slice(-input.limit).map((h) => ({ label: h.label, source: h.source, at: h.at })) : [],
        };
      },
    }),
    defineTool({
      name: 'project.create', family: 'project', version: '1.0.0', permissions: ['project.write'],
      description: 'Create a temporary editable project, firmware source workspace or native example. It stays outside Recent and the workspace until project.save is explicitly called.',
      input: z.object({ name: z.string().trim().max(80).default('Untitled'), templateId: z.string().optional().describe('Optional id from project.templates') }),
      handler: async (input) => { await service.flush(); const s = await service.create(input.name, undefined, input.templateId); return { path: s.path, id: s.project!.id, name: s.project!.name, temporary: s.temporary }; },
    }),
    defineTool({
      name: 'project.templates', family: 'project', version: '1.0.0', readOnly: true, permissions: ['project.read'],
      description: 'List offline editable starter templates, their upstream inspiration and included capabilities.',
      input: z.object({}), handler: async () => ({ templates: [{id:'studio-demo',name:'Studio demo',kind:'native',description:'Playable DSP, two screens, live controls, screen-flow graph and animated transitions.'},...(await service.firmwareTemplates()).map(t=>({...t,kind:'source'})), ...STARTER_TEMPLATES.map(t=>({...t,kind:'native'}))] }),
    }),
    defineTool({
      name: 'project.open', family: 'project', version: '1.0.0', permissions: ['project.read'],
      description: 'Open an existing project directory.',
      input: z.object({ path: z.string().min(1) }),
      handler: async (input) => { await service.flush(); const s = await service.open(input.path); return { path: s.path, id: s.project!.id, name: s.project!.name, temporary: s.temporary }; },
    }),
    defineTool({
      name: 'project.save', family: 'project', version: '1.0.0', permissions: ['project.write'],
      description: 'Explicitly save: promote a temporary project and all its files into a unique workspace folder, or flush an existing saved project.',
      input: z.object({}),
      handler: async () => { await service.saveExplicit(); return { saved: true, path: service.getDir() }; },
    }),
    defineTool({
      name: 'project.close', family: 'project', version: '1.0.0', permissions: ['project.write'],
      description: 'Close the open project. Saved projects flush edits; temporary projects remain scratch data and do not appear in the workspace.',
      input: z.object({}),
      handler: async () => { await service.close(); return { closed: true }; },
    }),
    defineTool({
      name: 'project.delete', family: 'project', version: '1.0.0', permissions: ['project.write', 'fs.write'],
      description: 'Move a saved workspace project folder to the OS Recycle Bin. Requires confirmation from the project-row delete control; external folders and symbolic links are rejected.',
      input: z.object({ path: z.string().min(1), confirm: z.literal(true) }),
      handler: async input => { await service.deleteProject(input.path); return { deleted: true, path: input.path }; },
    }),
    defineTool({
      name: 'project.list', family: 'project', version: '1.0.0', readOnly: true, permissions: ['project.read'],
      description: 'List projects in the workspace, most recently modified first.',
      input: z.object({}),
      handler: async () => ({ workspace: basename(service['deps'].getWorkspaceDir()), projects: await service.list() }),
    }),
  ]);
}

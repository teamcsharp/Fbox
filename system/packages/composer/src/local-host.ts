/**
 * A HostServices over a project directory on disk, for the composer's tests and the G5 evidence script
 * (`pnpm exec jiti packages/composer/src/g5.ts`). The desktop app never uses it: there the main process provides the host.
 * Network is always refused.
 */
import { mkdirSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { ProjectStore, type ChangeEvent, type Command, type Project } from '@fm1box/project-model';
import { fail, type HostServices } from '@fm1box/tools';

/** A host for one project directory; `cacheRoot` holds cacheDir(name) folders, `resourcesDir` may be empty. */
export function createLocalHost(projectDir: string, project: Project, opts: { cacheRoot: string; userDataDir?: string; resourcesDir?: string; log?: (level: string, scope: string, message: string) => void }): HostServices & { store: ProjectStore; projectDir: string } {
  const dir = resolve(projectDir);
  mkdirSync(dir, { recursive: true });
  const store = new ProjectStore(project);
  return {
    store, projectDir: dir,
    getStore: () => store,
    requireStore: () => store,
    requireProject: () => store.project,
    requireProjectDir: () => dir,
    resolveInProject: (rel: string) => {
      const full = resolve(dir, rel);
      if (full !== dir && !full.startsWith(dir + sep)) fail('path_outside_project', `"${rel}" is outside the project.`);
      return full;
    },
    apply: (command: Command): ChangeEvent => store.apply(command, { source: 'user' }),
    userDataDir: opts.userDataDir ?? join(opts.cacheRoot, 'userdata'),
    cacheDir: (name: string) => { const d = join(opts.cacheRoot, name); mkdirSync(d, { recursive: true }); return d; },
    resourcesDir: opts.resourcesDir ?? join(opts.cacheRoot, 'resources'),
    fetch: async () => { throw Object.assign(new Error('network is not available here'), { code: 'offline' }); },
    isOffline: () => true,
    callRenderer: async () => fail('renderer_unavailable', 'No application window in this host.'),
    emit: () => undefined,
    log: (level, scope, message) => opts.log?.(level, scope, message),
  };
}

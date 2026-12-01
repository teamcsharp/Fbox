/**
 * Registration point for package services. Each package contributes tools through
 * `register<Pkg>Tools(registry, deps)` from its `/node` entry; wire them here.
 */
import { app, type BrowserWindow } from 'electron';
import { z } from 'zod';
import { defineTool, type PolicySettings, type ToolRegistry } from '@fm1box/tools';
import type { BridgeEvents } from '@fm1box/editor';
import type { ProjectService } from './projects';

export interface ServiceContext {
  registry: ToolRegistry;
  projects: ProjectService;
  emit: <C extends keyof BridgeEvents>(channel: C, payload: BridgeEvents[C]) => void;
  log: (level: 'debug' | 'info' | 'warn' | 'error', scope: string, message: string) => void;
  policySettings: PolicySettings;
  userData: string;
  getWindow: () => BrowserWindow | null;
}

export async function registerServices(ctx: ServiceContext): Promise<void> {
  const { registry } = ctx;

  registry.registerAll([
    defineTool({
      name: 'app.info', family: 'app', version: '1.0.0', readOnly: true, permissions: [],
      description: 'Application version, platform and runtime versions.',
      input: z.object({}),
      handler: () => ({
        name: 'FM1box', version: app.getVersion(), platform: process.platform, arch: process.arch,
        electron: process.versions.electron, chrome: process.versions.chrome, node: process.versions.node,
        packaged: app.isPackaged, userData: ctx.userData,
      }),
    }),
    defineTool({
      name: 'tools.list', family: 'tools', version: '1.0.0', readOnly: true, permissions: [],
      description: 'List registered tools (name, family, description, permissions).',
      input: z.object({ family: z.string().optional() }),
      handler: (input) => registry.list(input.family ? { family: input.family } : undefined).map((t) => ({ name: t.name, family: t.family, description: t.description, permissions: t.permissions })),
    }),
  ]);
}

/**
 * Registration point for package services. Each package contributes tools through
 * `register<Pkg>Tools(registry, host)` from its `/node` entry; wire them here.
 */
import { app, type BrowserWindow } from 'electron';
import { appendFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { getHardwareProfile, listHardwareProfiles } from '@fm1box/project-model';
import { defineTool, fail, type HostServices, type PolicySettings, type ToolRegistry } from '@fm1box/tools';
import type { BridgeEvents } from '@fm1box/editor';
import type { ProjectService } from './projects';
import { createBuiltinGateway, createHostServices, type NetGateway } from './host';

export interface ServiceContext {
  registry: ToolRegistry;
  projects: ProjectService;
  emit: <C extends keyof BridgeEvents>(channel: C, payload: BridgeEvents[C]) => void;
  log: (level: 'debug' | 'info' | 'warn' | 'error', scope: string, message: string) => void;
  policySettings: PolicySettings;
  userData: string;
  getWindow: () => BrowserWindow | null;
}

/** A package registration that must never take the whole app down if it fails to load. */
async function wire(ctx: ServiceContext, name: string, fn: () => void | Promise<void>): Promise<void> {
  try {
    await fn();
    ctx.log('info', 'services', `${name} ready`);
  } catch (err) {
    ctx.log('error', 'services', `${name} failed to start: ${(err as Error).stack ?? err}`);
  }
}

export async function registerServices(ctx: ServiceContext): Promise<HostServices> {
  const { registry } = ctx;

  let gateway: NetGateway = createBuiltinGateway(
    () => ctx.policySettings,
    (line) => { void appendFile(join(ctx.userData, 'logs', 'net-audit.jsonl'), JSON.stringify(line) + '\n').catch(() => undefined); },
  );
  const host = createHostServices({
    projects: ctx.projects,
    policySettings: ctx.policySettings,
    emit: (channel, payload) => ctx.emit(channel as keyof BridgeEvents, payload as never),
    log: ctx.log,
    gateway: () => gateway,
  });
  void gateway; // replaced by the runtime package's gateway once wired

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
    defineTool({
      name: 'hardware.profile', family: 'hardware', version: '1.0.0', readOnly: true, permissions: [],
      description: 'Evidence-labelled hardware profile (display, controls, memory map, audio, USB). Unknown facts are null with confidence "unknown".',
      input: z.object({ id: z.string().default('fm1') }),
      handler: (input) => {
        try { return getHardwareProfile(input.id); } catch { return fail('not_found', `No hardware profile "${input.id}"`, { hint: `Available: ${listHardwareProfiles().map((p) => p.id).join(', ')}` }); }
      },
    }),
    defineTool({
      name: 'policy.get', family: 'policy', version: '1.0.0', readOnly: true, permissions: [],
      description: 'Current safety policy: strict offline, LAN mode and permissions granted to the agent.',
      input: z.object({}),
      handler: () => ({ ...ctx.policySettings }),
    }),
    defineTool({
      name: 'policy.set', family: 'policy', version: '1.0.0', permissions: ['secrets'],
      description: 'Change strict-offline / LAN mode. Operator only: the agent can never call this.',
      input: z.object({ offline: z.boolean().optional(), lanEnabled: z.boolean().optional() }),
      handler: (input) => {
        if (input.offline !== undefined) ctx.policySettings.offline = input.offline;
        if (input.lanEnabled !== undefined) ctx.policySettings.lanEnabled = input.lanEnabled;
        ctx.log('info', 'policy', `offline=${ctx.policySettings.offline} lan=${ctx.policySettings.lanEnabled}`);
        return { ...ctx.policySettings };
      },
    }),
  ]);

  // ---- package services (added as each package lands) -------------------------------------------
  void wire; void host;

  return host;
}

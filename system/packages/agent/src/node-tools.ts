/**
 * Tool registration for the agent service: agent.* (providers, models, roles, tasks, images), docs.* and
 * recipe.*. Permissions that depend on the destination host are declared per call with `permissionsFor`:
 * none for loopback, `lan` for private ranges, `network` for anything else, `secrets` when an API key is
 * stored — so the PolicyEngine decides (deny / ask / allow) with the caller's source, before the handler runs.
 */
import { resolve } from 'node:path';
import { z } from 'zod';
import { defineTool, fail, type Permission, type ToolRegistry } from '@fm1box/tools';
import { recipeTools, type RecipeBindings } from './domain';
import { permissionForUrl } from './http';
import type { AgentService } from './node';
import { SAFE_ID, isInside, toFailure } from './node-shared';
import type { TaskRecord } from './session';
import type { ModelInfo, Role } from './types';

const roleSchema = z.enum(['coding', 'vision', 'planning', 'embedding']);
const optionsSchema = z.object({
  num_ctx: z.number().int().min(256).max(1_048_576).optional(),
  num_gpu: z.number().int().min(0).max(999).optional(),
  temperature: z.number().min(0).max(2).optional(),
}).strict();

function compactModel(m: ModelInfo): Record<string, unknown> {
  const caps = Object.entries(m.capabilities).filter(([, v]) => v === true).map(([k]) => k);
  const unknown = Object.entries(m.capabilities).filter(([, v]) => v === null).map(([k]) => k);
  return { id: m.id, params: m.params, contextLength: m.contextLength, capabilities: caps, ...(unknown.length ? { unknown } : {}), ...(m.remote ? { remote: true } : {}), ...(m.sizeBytes ? { sizeBytes: m.sizeBytes } : {}) };
}

function compactTask(t: TaskRecord, detail: boolean): Record<string, unknown> {
  const clipText = (s: string | undefined | null, n: number) => (s && s.length > n ? `${s.slice(0, n - 1)}…` : s ?? null);
  return {
    id: t.id, goal: clipText(t.goal, 300), status: t.status, role: t.role, mode: t.mode, modeReason: t.modeReason, model: t.model,
    plan: t.plan.map((s) => ({ id: s.id, title: s.title, status: s.status, attempts: s.attempts, result: clipText(s.result, detail ? 600 : 160) })),
    planSource: t.planSource, blocker: t.blocker, final: clipText(t.final, detail ? 4000 : 600), error: t.error,
    metrics: t.metrics, checkpoints: t.checkpoints.slice(detail ? -40 : -5), evidenceCount: t.evidence.length, attachments: t.attachments ?? [], turns: t.turns ?? [],
    toolCalls: t.toolCalls.slice(detail ? -60 : -8).map((c) => ({ id: c.id, stepId: c.stepId, tool: c.tool, ok: c.ok, errorCode: c.errorCode, preview: clipText(c.preview, detail ? 240 : 120), evidenceRef: c.evidenceRef, durationMs: c.durationMs, ...(detail ? { input: c.input, at: c.at } : {}) })),
    ...(detail ? { summary: t.summary, messages: t.messages.slice(-30).map((m) => ({ role: m.role, content: clipText(m.content, 800), toolCalls: m.toolCalls?.map((c) => c.name) })) } : {}),
    createdAt: t.createdAt, updatedAt: t.updatedAt,
  };
}

/** Options of registerAgentTools. */
export interface AgentToolOptions {
  /** Override which registered tools the recipes use (see DEFAULT_RECIPE_BINDINGS). */
  recipeBindings?: Partial<RecipeBindings>;
}

/**
 * Register the assistant's tools on `registry`: agent.* (status, providers, models — pull, GGUF import, unload,
 * benchmark, verify — roles, image attach / image-to-layout, task start / message / pause / resume / cancel /
 * get / list), docs.search / docs.index, and the recipe.* tools. Calls that reach a model server declare
 * `lan` / `network` (and `secrets` with a stored key) per destination host, so policy and approvals apply
 * before the handler runs. ProviderError / RouterError are rethrown as ToolFailure with the same code and hint
 * (`offline` marked retryable), so callers see stable tool error codes.
 */
export function registerAgentTools(registry: ToolRegistry, service: AgentService, options: AgentToolOptions = {}): void {
  const run = async <T>(fn: () => Promise<T>): Promise<T> => {
    try {
      return await fn();
    } catch (err) {
      return toFailure(err);
    }
  };

  // ---- host-scoped permissions -----------------------------------------------------------------------
  const hostPerms = (url: string | null | undefined): Permission[] => {
    if (!url) return [];
    const p = permissionForUrl(url);
    return p ? [p] : [];
  };
  const providerPerms = (id: string | undefined): Permission[] => hostPerms(id ? service.providerUrl(id) : null);
  /** A task talks to the hosts of every role it uses (its own role and the planner). */
  const rolePerms = (roles: Role[]): Permission[] => [...new Set(roles.flatMap((r) => hostPerms(service.roleUrl(r))))];
  const taskPerms = (taskId: string, when: (status: TaskRecord['status']) => boolean): Permission[] => {
    const t = service.peekTask(taskId);
    return t && when(t.status) ? rolePerms([t.role, 'planning']) : [];
  };
  const hostOf = (url: string | null | undefined): string => {
    try { return url ? new URL(url).host : 'the model server'; } catch { return 'the model server'; }
  };
  const slotFor = (i: { role?: Role; providerId?: string; model?: string }) => {
    const slot = i.role ? service.router.getRole(i.role) : undefined;
    return { providerId: i.providerId ?? slot?.providerId, model: i.model ?? slot?.model, slot };
  };

  registry.registerAll([
    defineTool({
      name: 'agent.status', family: 'agent', version: '1.0.0', readOnly: true, permissions: [],
      description: 'Active coding model, provider state, role assignments and the last measured first-token / tokens-per-second.',
      input: z.object({}),
      handler: () => service.status(),
    }),
    defineTool({
      name: 'agent.listProviders', family: 'agent', version: '1.0.0', readOnly: true, permissions: [],
      description: 'List configured model providers with their last known state.',
      input: z.object({}),
      handler: () => service.listProviders(),
    }),
    defineTool({
      name: 'agent.addProvider', family: 'agent', version: '1.0.0', permissions: [], timeoutMs: 120_000,
      description: 'Add a model provider (Ollama, llama-server, vLLM or OpenAI-compatible) and probe it.',
      input: z.object({
        baseUrl: z.string().min(8).max(500),
        kind: z.enum(['auto', 'ollama', 'openai-compat']).default('auto'),
        id: z.string().regex(SAFE_ID).optional(),
        label: z.string().max(80).optional(),
        apiKey: z.string().min(1).max(500).optional(),
      }),
      permissionsFor: (i) => [...hostPerms(i.baseUrl), ...(i.apiKey ? ['secrets' as const] : [])],
      summarize: (i) => `Add model provider ${hostOf(i.baseUrl)}${i.apiKey ? ' and store its API key' : ''}`,
      handler: (i, ctx) => run(() => service.addProvider(i, ctx.signal)),
    }),
    defineTool({
      name: 'agent.removeProvider', family: 'agent', version: '1.0.0', permissions: [],
      description: 'Remove a model provider; roles that used it are cleared.',
      input: z.object({ id: z.string() }),
      summarize: (i) => `Remove model provider ${i.id}`,
      handler: (i) => run(() => service.removeProvider(i.id)),
    }),
    defineTool({
      name: 'agent.probeProvider', family: 'agent', version: '1.0.0', readOnly: true, permissions: [], timeoutMs: 60_000,
      description: 'Probe a provider: reachable / incompatible / offline / unauthorized, version, latency, model count.',
      input: z.object({ id: z.string() }),
      permissionsFor: (i) => providerPerms(i.id),
      summarize: (i) => `Contact model server ${hostOf(service.providerUrl(i.id))} (probe)`,
      handler: (i, ctx) => run(async () => {
        const info = await service.probeProvider(i.id, ctx.signal);
        return { kind: info.kind, baseUrl: info.baseUrl, version: info.version, state: info.state, reachable: info.reachable, compatible: info.compatible, reason: info.reason, latencyMs: info.latencyMs, models: info.models.length };
      }),
    }),
    defineTool({
      name: 'agent.listModels', family: 'agent', version: '1.0.0', readOnly: true, permissions: [], timeoutMs: 60_000,
      description: 'List models on a provider with parameters, context length and capabilities.',
      input: z.object({
        providerId: z.string(),
        capability: z.enum(['tools', 'vision', 'thinking', 'embedding', 'jsonSchema']).optional(),
        search: z.string().max(80).optional(),
        refresh: z.boolean().default(false),
        limit: z.number().int().min(1).max(200).default(40),
      }),
      permissionsFor: (i) => providerPerms(i.providerId),
      summarize: (i) => `Contact model server ${hostOf(service.providerUrl(i.providerId))} (list models)`,
      handler: (i, ctx) => run(async () => {
        let models = await service.listModels(i.providerId, { refresh: i.refresh, signal: ctx.signal });
        if (i.capability) models = models.filter((m) => m.capabilities[i.capability!] === true);
        if (i.search) models = models.filter((m) => m.id.toLowerCase().includes(i.search!.toLowerCase()));
        return { total: models.length, models: models.slice(0, i.limit).map(compactModel) };
      }),
    }),
    defineTool({
      // A pull always downloads from the internet, whatever host runs Ollama.
      name: 'agent.pullModel', family: 'agent', version: '1.0.0', permissions: ['network'], timeoutMs: 12 * 3600_000,
      description: 'Download a model on an Ollama provider. Reports progress; cancelling keeps partial data and a new call resumes.',
      input: z.object({ providerId: z.string(), model: z.string().min(1).max(200) }),
      permissionsFor: (i) => providerPerms(i.providerId),
      summarize: (i) => `Download model ${i.model} from the internet onto ${hostOf(service.providerUrl(i.providerId))}`,
      handler: (i, ctx) => run(() => service.pullModel(i.providerId, i.model, {
        signal: ctx.signal,
        onProgress: (p) => { if (p.fraction !== null) ctx.progress(p.fraction, `${p.status} ${p.completedBytes}/${p.totalBytes}`); else ctx.progress(0, p.status); },
      })),
    }),
    defineTool({
      name: 'agent.importGguf', family: 'agent', version: '1.0.0', permissions: ['fs.read'], timeoutMs: 2 * 3600_000,
      description: 'Import a local .gguf file into an Ollama provider as a named model (hash, upload blob, create).',
      input: z.object({ providerId: z.string(), path: z.string().min(1).max(1000), model: z.string().min(1).max(200) }),
      permissionsFor: (i) => providerPerms(i.providerId),
      summarize: (i) => `Import ${i.path} into ${hostOf(service.providerUrl(i.providerId))} as ${i.model}`,
      handler: (i, ctx) => run(() => service.importGguf(i.providerId, i.path, i.model, { signal: ctx.signal, onProgress: (f, m) => ctx.progress(f, m) })),
    }),
    defineTool({
      name: 'agent.setRole', family: 'agent', version: '1.0.0', permissions: [], timeoutMs: 60_000,
      description: 'Assign a model to a role (coding, vision, planning, embedding), or clear the role.',
      input: z.object({
        role: roleSchema,
        providerId: z.string().optional(),
        model: z.string().max(200).optional(),
        contextLimit: z.number().int().min(512).max(1_048_576).optional(),
        options: optionsSchema.optional(),
        think: z.boolean().optional(),
        clear: z.boolean().default(false),
      }),
      permissionsFor: (i) => (i.clear ? [] : providerPerms(i.providerId)),
      summarize: (i) => (i.clear ? `Clear the ${i.role} model role` : `Use ${i.model} on ${hostOf(service.providerUrl(i.providerId ?? ''))} for ${i.role}`),
      handler: (i, ctx) => run(async () => {
        if (i.clear) return service.setRole(i.role, null);
        if (!i.providerId || !i.model) fail('invalid_input', 'providerId and model are required unless clear is true.');
        return service.setRole(i.role, { providerId: i.providerId, model: i.model, contextLimit: i.contextLimit, options: i.options, think: i.think }, ctx.signal);
      }),
    }),
    defineTool({
      name: 'agent.unloadModel', family: 'agent', version: '1.0.0', permissions: [], timeoutMs: 60_000,
      description: 'Unload a model from memory now (by role, or by provider and model).',
      input: z.object({ role: roleSchema.optional(), providerId: z.string().optional(), model: z.string().optional() }),
      permissionsFor: (i) => providerPerms(slotFor(i).providerId),
      handler: (i) => run(async () => {
        const { providerId, model } = slotFor(i);
        if (!providerId || !model) fail('invalid_input', 'Give a role that has a model assigned, or providerId and model.');
        await service.unloadModel(providerId, model);
        return { unloaded: true, providerId, model };
      }),
    }),
    defineTool({
      name: 'agent.benchmark', family: 'agent', version: '1.0.0', permissions: [], timeoutMs: 30 * 60_000,
      description: 'Benchmark a model: cold load ms, first-token ms and tokens/s (p50/p95 over N runs).',
      input: z.object({ role: roleSchema.optional(), providerId: z.string().optional(), model: z.string().optional(), runs: z.number().int().min(1).max(20).default(5) }),
      permissionsFor: (i) => providerPerms(slotFor(i).providerId),
      handler: (i, ctx) => run(async () => {
        const { providerId, model, slot } = slotFor(i);
        if (!providerId || !model) fail('invalid_input', 'Give a role that has a model assigned, or providerId and model.');
        const r = await service.benchmark({ providerId, model, options: slot && slot.model === model ? { num_ctx: slot.contextLimit, ...slot.options } : undefined }, { runs: i.runs, signal: ctx.signal });
        return { providerId: r.providerId, model: r.model, runs: r.runs, coldLoadMs: r.coldLoadMs, coldLoadNote: r.coldLoadNote, firstTokenMs: r.firstTokenMs, tokensPerSecond: r.tokensPerSecond, totalMs: r.totalMs, at: r.at };
      }),
    }),
    defineTool({
      name: 'agent.verifyModel', family: 'agent', version: '1.0.0', permissions: [], timeoutMs: 10 * 60_000,
      description: 'Live capability test: actually exercise tool calling and/or vision on a model.',
      input: z.object({ providerId: z.string(), model: z.string(), checks: z.array(z.enum(['tools', 'vision'])).min(1).default(['tools']) }),
      permissionsFor: (i) => providerPerms(i.providerId),
      handler: (i, ctx) => run(async () => {
        const results = await service.verifyModel(i.providerId, i.model, i.checks, ctx.signal);
        return results.map((r) => ({ capability: r.capability, ok: r.ok, detail: r.detail, firstTokenMs: r.metrics?.firstTokenMs ?? null, totalMs: r.metrics?.totalMs ?? null, tokensPerSecond: r.metrics?.tokensPerSecond ?? null }));
      }),
    }),
    defineTool({
      name: 'agent.attachImage', family: 'agent', version: '1.0.0', permissions: [],
      description: 'Store a reference image or screenshot (PNG/JPEG, base64) so a task can use it. Returns its attachment id.',
      input: z.object({ dataBase64: z.string().min(16).max(9_000_000), name: z.string().max(80).optional() }),
      summarize: (i) => `Attach image ${i.name ?? ''}`.trim(),
      handler: (i) => run(() => service.attachImage(i)),
    }),
    defineTool({
      name: 'agent.imageToLayout', family: 'agent', version: '1.0.0', permissions: ['project.write'], timeoutMs: 10 * 60_000,
      description: 'Turn an attached reference image into an editable screen: real widgets (knobs, text, meters …), never a pasted picture.',
      input: z.object({
        attachmentId: z.string().regex(SAFE_ID).optional().describe('Id from ATTACHED IMAGES'),
        imageBase64: z.string().max(9_000_000).optional(),
        name: z.string().max(64).optional().describe('Name for the new screen'),
        screenId: z.string().max(80).optional().describe('Existing screen to rebuild instead'),
        hint: z.string().max(300).optional().describe('What the image shows'),
        apply: z.boolean().default(true).describe('false = return the layout only'),
      }),
      permissionsFor: () => rolePerms(['vision']),
      summarize: (i) => `Create ${i.screenId ? `screen ${i.screenId}` : 'a screen'} from a reference image using the vision model on ${hostOf(service.roleUrl('vision'))}`,
      handler: (i, ctx) => run(async () => {
        const r = await service.imageToLayout(i, { source: ctx.source, signal: ctx.signal, taskId: ctx.taskId });
        // Compact for small models: the full spec is returned only when it was not applied.
        return { applied: r.applied, model: r.model, widgets: r.widgets, types: r.types, repairs: r.repairs, bindings: r.bindings.slice(0, 16), ms: r.ms, ...(r.applied ? { screen: r.screen } : { spec: r.spec }) };
      }),
    }),
    defineTool({
      name: 'agent.startTask', family: 'agent', version: '1.0.0', permissions: [],
      description: 'Start an agent task for a goal. Returns immediately; progress arrives as agent events.',
      input: z.object({
        goal: z.string().min(1).max(4000),
        plan: z.array(z.string().min(1).max(300)).max(12).optional(),
        role: z.enum(['coding', 'vision', 'planning']).optional(),
        attachments: z.array(z.string().regex(SAFE_ID)).max(8).optional(),
      }),
      permissionsFor: (i) => rolePerms([i.role ?? 'coding', 'planning']),
      summarize: (i) => `Run an agent task on the model at ${hostOf(service.roleUrl(i.role ?? 'coding'))}`,
      handler: (i) => run(async () => {
        const t = await service.startTask(i);
        return { taskId: t.id, status: t.status };
      }),
    }),
    defineTool({
      name: 'agent.sendMessage', family: 'agent', version: '1.0.0', permissions: [],
      description: 'Send an operator message to a task (guidance, answer to a blocker, or a follow-up), optionally with attached images.',
      input: z.object({ taskId: z.string(), text: z.string().max(4000).default(''), attachments: z.array(z.string().regex(SAFE_ID)).max(8).optional() }),
      // A message to a blocked or finished task makes it run again, i.e. contact its model hosts.
      permissionsFor: (i) => taskPerms(i.taskId, (s) => s === 'blocked' || s === 'done'),
      summarize: (i) => `Send a message to agent task ${i.taskId}`,
      handler: (i) => run(async () => {
        if (!i.text.trim() && !i.attachments?.length) fail('invalid_input', 'Give text, attachments, or both.');
        const t = await service.sendMessage(i.taskId, i.text, i.attachments);
        return { taskId: t.id, status: t.status, queued: t.inbox.length };
      }),
    }),
    defineTool({
      name: 'agent.pauseTask', family: 'agent', version: '1.0.0', permissions: [], timeoutMs: 120_000,
      description: 'Pause a running task at the next safe point.',
      input: z.object({ taskId: z.string() }),
      handler: (i) => run(async () => { const t = await service.pauseTask(i.taskId); return { taskId: t.id, status: t.status }; }),
    }),
    defineTool({
      name: 'agent.resumeTask', family: 'agent', version: '1.0.0', permissions: [],
      description: 'Resume a paused, blocked or interrupted task from its last completed step.',
      input: z.object({ taskId: z.string() }),
      permissionsFor: (i) => taskPerms(i.taskId, () => true),
      summarize: (i) => `Resume agent task ${i.taskId}`,
      handler: (i) => run(async () => {
        const t = await service.resumeTask(i.taskId);
        return { taskId: t.id, status: t.status };
      }),
    }),
    defineTool({
      name: 'agent.cancelTask', family: 'agent', version: '1.0.0', permissions: [], timeoutMs: 120_000,
      description: 'Cancel a task (aborts the model call and any running tool call).',
      input: z.object({ taskId: z.string() }),
      handler: (i) => run(async () => { const t = await service.cancelTask(i.taskId); return { taskId: t.id, status: t.status }; }),
    }),
    defineTool({
      name: 'agent.getTask', family: 'agent', version: '1.0.0', readOnly: true, permissions: [],
      description: 'Task state: status, plan, blocker, result, metrics, recent tool calls. detail adds messages; evidenceId fetches one stored tool result.',
      input: z.object({ taskId: z.string(), detail: z.boolean().default(false), evidenceId: z.string().regex(SAFE_ID).optional() }),
      handler: (i) => run(async () => {
        const t = await service.getTask(i.taskId);
        if (!t) fail('not_found', `No task with id "${i.taskId}".`, { hint: 'Call agent.listTasks to see task ids.' });
        if (i.evidenceId) {
          const ev = await service.getEvidence(i.taskId, i.evidenceId);
          if (ev === null) fail('not_found', `Task ${i.taskId} has no evidence "${i.evidenceId}".`);
          const raw = JSON.stringify(ev);
          return raw.length > 8000 ? { evidenceId: i.evidenceId, truncated: true, bytes: raw.length, preview: raw.slice(0, 8000) } : { evidenceId: i.evidenceId, evidence: ev };
        }
        return compactTask(t, i.detail);
      }),
    }),
    defineTool({
      name: 'agent.listTasks', family: 'agent', version: '1.0.0', readOnly: true, permissions: [],
      description: 'List agent tasks, newest first.',
      input: z.object({ status: z.enum(['running', 'paused', 'waiting_approval', 'blocked', 'done', 'failed']).optional(), limit: z.number().int().min(1).max(200).default(30) }),
      handler: (i) => run(async () => {
        let tasks = await service.listTasks();
        if (i.status) tasks = tasks.filter((t) => t.status === i.status);
        return { total: tasks.length, tasks: tasks.slice(0, i.limit) };
      }),
    }),
    defineTool({
      name: 'docs.search', family: 'docs', version: '1.0.0', readOnly: true, permissions: ['fs.read'], timeoutMs: 60_000,
      description: 'Search indexed local documentation and source. Returns matching passages with file path and line range.',
      input: z.object({
        query: z.string().min(1).max(400).describe('What to look for'),
        k: z.number().int().min(1).max(20).default(5).describe('Number of passages'),
        scope: z.union([z.string(), z.array(z.string())]).optional().describe('Scope name or path prefix'),
        rerank: z.boolean().default(false).describe('Rerank with the embedding model'),
      }),
      permissionsFor: (i) => (i.rerank ? rolePerms(['embedding']) : []),
      handler: (i) => run(async () => {
        const r = await service.searchDocs(i.query, { k: i.k, scope: i.scope, rerank: i.rerank });
        return {
          reranked: r.reranked, ...(r.rerankError ? { rerankError: r.rerankError } : {}), ms: r.ms,
          hits: r.hits.map((h) => ({ path: h.path, lines: `${h.startLine}-${h.endLine}`, title: h.title, score: h.score, text: h.text.length > 700 ? `${h.text.slice(0, 699)}…` : h.text })),
        };
      }),
    }),
    defineTool({
      name: 'docs.index', family: 'docs', version: '1.0.0', permissions: ['fs.read'], timeoutMs: 30 * 60_000,
      description: 'Index (or re-index) local docs and source under the given roots. Unchanged files are skipped by content hash.',
      input: z.object({
        roots: z.array(z.string().min(1).max(1000)).min(1).max(20).optional(),
        scope: z.string().regex(/^[a-z0-9_-]{1,40}$/).default('docs'),
        extensions: z.array(z.string().max(12)).max(60).optional(),
      }),
      summarize: (i) => `Index documents under ${(i.roots ?? ['the approved document roots']).join(', ')}`,
      handler: (i, ctx) => run(async () => {
        const approved = service.docRoots().map((r) => resolve(r));
        const roots = (i.roots ?? approved).map((r) => resolve(r));
        if (!roots.length) fail('invalid_input', 'No roots given and no approved document roots are configured.', { hint: 'Pass roots, or configure document roots in Settings.' });
        if (ctx.source !== 'user' && ctx.source !== 'system') {
          const outside = roots.filter((r) => !approved.some((a) => isInside(a, r)));
          if (outside.length) fail('denied', `Not inside an approved document root: ${outside.join(', ')}`, { hint: 'Ask the operator to index this path or add it to the approved roots.' });
        }
        return service.indexDocs({ roots, scope: i.scope, extensions: i.extensions }, ctx.signal);
      }),
    }),
  ]);

  // Recipes: one-call macros over whatever tools are registered. The model patch proposer talks to the
  // coding model, so the fix recipe needs that host's permission too.
  const recipes = recipeTools(registry, { proposePatch: (req, signal) => service.proposePatch(req, signal), bindings: options.recipeBindings });
  registry.registerAll(recipes.map((def) => (def.name === 'recipe.fixBuildError' ? { ...def, permissionsFor: () => rolePerms(['coding']) } : def)));
}

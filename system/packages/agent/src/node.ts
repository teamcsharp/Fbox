/**
 * @fm1box/agent/node — main-process agent service and tool registration.
 *
 * Persistence is plain JSON / JSONL under the caller's `dataDir`:
 *   providers.json · roles.json · pulls.json · benchmarks.jsonl
 *   tasks/<id>/task.json · tasks/<id>/events.jsonl · tasks/<id>/evidence/<ev>.json
 *   index/docs.json
 * All HTTP goes through the injected `fetch` gateway. Tool permissions that depend on the destination host
 * (none for loopback, `lan` for private ranges, `network` otherwise) are enforced through gate tools that run
 * through the ToolRegistry policy, because a ToolDef's permission list is static.
 */
import { createHash } from 'node:crypto';
import { createReadStream, mkdirSync, openAsBlob, readFileSync } from 'node:fs';
import { appendFile, mkdir, open, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { z } from 'zod';
import {
  DEFAULT_POLICY_SETTINGS, DefaultPolicy, ToolFailure, defineTool, fail,
  type Permission, type PolicySettings, type ToolContext, type ToolDef, type ToolRegistry,
} from '@fm1box/tools';
import { classifyHost, normalizeBaseUrl, permissionForUrl } from './http';
import { OllamaProvider } from './providers/ollama';
import { OpenAICompatProvider, detectServer } from './providers/openai-compat';
import { DocIndex, hashText, type IndexSnapshot, type SearchHit } from './retrieval';
import { ModelRouter, RouterError, type BenchmarkResult, type RouterEvent } from './routing';
import { AgentSession, type AgentEvent, type SessionOptions, type TaskRecord, type TaskStore } from './session';
import type { ToolMode } from './strategy';
import {
  ProviderError, ROLES,
  type CapabilityCheck, type FetchLike, type ModelInfo, type Provider, type ProviderInfo, type PullProgress, type Role, type RoleSlot,
} from './types';

// ---------------------------------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------------------------------

export interface AgentServiceSettings extends Partial<PolicySettings> {
  /** Constrained system: keep only one chat model loaded at a time. Default true. */
  sequentialLoading?: boolean;
  /** Unload a model after this much idle time. Default 5 minutes; 0 disables. */
  idleUnloadMs?: number;
  /** Approved roots for docs.index. When unset, only the operator (source "user") may index a path. */
  docRoots?: string[];
}

export type AgentServiceEvent =
  | { kind: 'task'; event: AgentEvent }
  | { kind: 'pull'; providerId: string; model: string; status: 'running' | 'done' | 'failed' | 'cancelled'; progress?: PullProgress; error?: string }
  | { kind: 'router'; event: RouterEvent }
  | { kind: 'providers'; providers: ProviderSummary[] }
  | { kind: 'roles'; roles: Partial<Record<Role, RoleSlot>> }
  | { kind: 'index'; docs: number; chunks: number };

export interface SecretStore {
  get(key: string): Promise<string | undefined>;
  set(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
}

export interface AgentServiceOptions {
  registry: ToolRegistry;
  /** Directory owned by this service (created if missing). */
  dataDir: string;
  /** Network gateway: every request of every provider goes through it. */
  fetch: FetchLike;
  getSettings: () => AgentServiceSettings;
  emit: (channel: 'agent:event', payload: AgentServiceEvent) => void;
  getProjectRevision?: () => number | null;
  /** OS credential storage for provider API keys. Without it, keys live in memory for this run only. */
  secrets?: SecretStore;
  sessionOptions?: Partial<SessionOptions>;
}

export interface ProviderConfig {
  id: string;
  kind: 'ollama' | 'openai-compat';
  baseUrl: string;
  label?: string;
  /** Name of the secret holding the API key (never the key itself). */
  apiKeyRef?: string;
  /** Results of live capability tests, per model. */
  verified?: Record<string, { tools?: { ok: boolean; detail: string; at: string }; vision?: { ok: boolean; detail: string; at: string } }>;
}

export interface ProviderSummary {
  id: string;
  kind: string;
  baseUrl: string;
  label: string | null;
  scope: 'loopback' | 'lan' | 'public';
  hasApiKey: boolean;
  state: ProviderInfo['state'] | 'unknown';
  version: string | null;
  reason: string | null;
  models: number | null;
  probedAt: string | null;
}

export interface PullRecord {
  providerId: string;
  model: string;
  status: 'running' | 'done' | 'failed' | 'cancelled';
  completedBytes: number;
  totalBytes: number;
  error?: string;
  startedAt: string;
  updatedAt: string;
}

export interface TaskSummary {
  id: string;
  goal: string;
  status: TaskRecord['status'];
  /** The record says running but no loop owns it (app restarted): resume it with agent.resumeTask. */
  interrupted: boolean;
  steps: { done: number; total: number };
  updatedAt: string;
  blocker: string | null;
}

export interface AgentService {
  /** Resolves when persisted providers (and their secrets) are loaded. */
  readonly ready: Promise<void>;
  readonly router: ModelRouter;
  listProviders(): ProviderSummary[];
  addProvider(input: { id?: string; kind: 'auto' | 'ollama' | 'openai-compat'; baseUrl: string; label?: string; apiKey?: string }, signal?: AbortSignal): Promise<ProviderSummary & { apiKeyPersisted: boolean | null }>;
  removeProvider(id: string): Promise<{ removed: boolean; clearedRoles: Role[] }>;
  probeProvider(id: string, signal?: AbortSignal): Promise<ProviderInfo>;
  listModels(id: string, opts?: { refresh?: boolean; signal?: AbortSignal }): Promise<ModelInfo[]>;
  pullModel(id: string, model: string, opts?: { signal?: AbortSignal; onProgress?: (p: PullProgress) => void }): Promise<{ model: string; totalBytes: number; resumedFromBytes: number }>;
  importGguf(id: string, path: string, model: string, opts?: { signal?: AbortSignal; onProgress?: (fraction: number, message: string) => void }): Promise<{ model: string; digest: string; bytes: number; uploaded: boolean }>;
  setRole(role: Role, slot: { providerId: string; model: string; contextLimit?: number; options?: RoleSlot['options']; think?: boolean } | null, signal?: AbortSignal): Promise<{ role: Role; slot: RoleSlot | null; warnings: string[] }>;
  unloadModel(providerId: string, model: string): Promise<void>;
  benchmark(target: { providerId: string; model: string; options?: RoleSlot['options'] }, opts?: { runs?: number; signal?: AbortSignal }): Promise<BenchmarkResult>;
  verifyModel(providerId: string, model: string, checks: Array<'tools' | 'vision'>, signal?: AbortSignal): Promise<CapabilityCheck[]>;
  startTask(input: { goal: string; plan?: string[]; role?: Role }): Promise<TaskRecord>;
  sendMessage(taskId: string, text: string): Promise<TaskRecord>;
  pauseTask(taskId: string): Promise<TaskRecord>;
  resumeTask(taskId: string): Promise<TaskRecord>;
  cancelTask(taskId: string): Promise<TaskRecord>;
  getTask(taskId: string): Promise<TaskRecord | null>;
  getEvidence(taskId: string, evidenceId: string): Promise<unknown>;
  listTasks(): Promise<TaskSummary[]>;
  /** Resolves when the task's loop stops (done / paused / blocked / failed). For tests and scripted use. */
  waitForTask(taskId: string): Promise<TaskRecord | null>;
  searchDocs(query: string, opts?: { k?: number; scope?: string | string[]; rerank?: boolean }): Promise<{ hits: SearchHit[]; reranked: boolean; rerankError: string | null; ms: number }>;
  indexDocs(input: { roots: string[]; scope?: string; extensions?: string[]; maxFileBytes?: number }, signal?: AbortSignal): Promise<{ files: number; changed: number; removed: number; skipped: number; chunks: number; ms: number }>;
  /** URL the role's provider lives at (for permission gating), or null when the role is unset. */
  roleUrl(role: Role): string | null;
  providerUrl(id: string): string | null;
  /** Approved roots for docs.index (from settings). */
  docRoots(): string[];
  dispose(): Promise<void>;
}

// ---------------------------------------------------------------------------------------------------
// JSON persistence helpers
// ---------------------------------------------------------------------------------------------------

let tmpSeq = 0;

/** Atomic JSON write: temp file + rename, retried briefly on Windows sharing violations. */
async function writeJsonAtomic(file: string, value: unknown): Promise<number> {
  const data = JSON.stringify(value);
  const tmp = `${file}.${process.pid}.${++tmpSeq}.tmp`;
  await writeFile(tmp, data, 'utf8');
  for (let attempt = 0; ; attempt++) {
    try {
      await rename(tmp, file);
      return Buffer.byteLength(data);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (attempt >= 5 || (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES')) {
        await rm(tmp, { force: true }).catch(() => undefined);
        throw err;
      }
      await new Promise((r) => setTimeout(r, 20 * (attempt + 1)));
    }
  }
}

function readJsonSync<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as T;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return fallback;
    throw new Error(`Cannot read ${file}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

async function readJson<T>(file: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(file, 'utf8')) as T;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw err;
  }
}

/** One writer at a time per key, so a slow write can never be overtaken by an older snapshot. */
class WriteQueue {
  private chains = new Map<string, Promise<unknown>>();
  run<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.chains.get(key) ?? Promise.resolve();
    const next = prev.then(fn, fn);
    const settled = next.catch(() => undefined);
    this.chains.set(key, settled);
    void settled.then(() => { if (this.chains.get(key) === settled) this.chains.delete(key); });
    return next;
  }
  async idle(): Promise<void> {
    await Promise.all([...this.chains.values()]);
  }
}

const SAFE_ID = /^[A-Za-z0-9_-]{1,80}$/;

class FileTaskStore implements TaskStore {
  private queue = new WriteQueue();
  constructor(private readonly dir: string) {}

  private taskDir(id: string): string {
    if (!SAFE_ID.test(id)) throw new Error(`Invalid task id "${id}"`);
    return join(this.dir, id);
  }
  save(task: TaskRecord): Promise<void> {
    const dir = this.taskDir(task.id);
    const snapshot = JSON.parse(JSON.stringify(task)) as TaskRecord;
    return this.queue.run(task.id, async () => {
      await mkdir(dir, { recursive: true });
      await writeJsonAtomic(join(dir, 'task.json'), snapshot);
    });
  }
  load(id: string): Promise<TaskRecord | null> {
    return readJson<TaskRecord>(join(this.taskDir(id), 'task.json'));
  }
  async saveEvidence(taskId: string, evidenceId: string, data: unknown): Promise<number> {
    if (!SAFE_ID.test(evidenceId)) throw new Error(`Invalid evidence id "${evidenceId}"`);
    const dir = join(this.taskDir(taskId), 'evidence');
    await mkdir(dir, { recursive: true });
    let payload = data;
    const raw = JSON.stringify(data);
    if (raw.length > 2_000_000) payload = { truncated: true, bytes: raw.length, preview: raw.slice(0, 200_000) };
    return writeJsonAtomic(join(dir, `${evidenceId}.json`), payload);
  }
  loadEvidence(taskId: string, evidenceId: string): Promise<unknown> {
    if (!SAFE_ID.test(evidenceId)) throw new Error(`Invalid evidence id "${evidenceId}"`);
    return readJson<unknown>(join(this.taskDir(taskId), 'evidence', `${evidenceId}.json`));
  }
  appendEvent(taskId: string, event: unknown): Promise<void> {
    const dir = this.taskDir(taskId);
    return this.queue.run(`${taskId}:events`, async () => {
      await mkdir(dir, { recursive: true });
      await appendFile(join(dir, 'events.jsonl'), `${JSON.stringify(event)}\n`, 'utf8');
    });
  }
  async list(): Promise<TaskRecord[]> {
    let names: string[];
    try {
      names = await readdir(this.dir);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw err;
    }
    const out: TaskRecord[] = [];
    for (const name of names) {
      if (!SAFE_ID.test(name)) continue;
      const task = await readJson<TaskRecord>(join(this.dir, name, 'task.json')).catch(() => null);
      if (task) out.push(task);
    }
    return out;
  }
  idle(): Promise<void> {
    return this.queue.idle();
  }
}

// ---------------------------------------------------------------------------------------------------
// Service
// ---------------------------------------------------------------------------------------------------

const DEFAULT_IDLE_UNLOAD_MS = 5 * 60_000;
const DEFAULT_DOC_EXTENSIONS = ['.md', '.mdx', '.txt', '.rst', '.ts', '.tsx', '.js', '.mjs', '.c', '.h', '.cpp', '.hpp', '.cc', '.py', '.rs', '.zig', '.s', '.asm', '.ld', '.json', '.yaml', '.yml', '.toml', '.cmake', '.mk'];
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'out', 'build', '.cache', 'target', '.pnpm']);

function toFailure(err: unknown): never {
  if (err instanceof ToolFailure) throw err;
  if (err instanceof ProviderError) fail(err.code, err.message, { hint: err.hint, retryable: err.code === 'offline' });
  if (err instanceof RouterError) fail(err.code, err.message, { hint: err.hint });
  throw err;
}

/** True when `path` is `root` or lies beneath it. */
function isInside(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

function slug(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'provider';
}

export function createAgentService(options: AgentServiceOptions): AgentService {
  const { registry, dataDir, getSettings } = options;
  mkdirSync(dataDir, { recursive: true });
  const files = {
    providers: join(dataDir, 'providers.json'),
    roles: join(dataDir, 'roles.json'),
    pulls: join(dataDir, 'pulls.json'),
    benchmarks: join(dataDir, 'benchmarks.jsonl'),
    index: join(dataDir, 'index', 'docs.json'),
  };
  const queue = new WriteQueue();
  const store = new FileTaskStore(join(dataDir, 'tasks'));
  const emit = (payload: AgentServiceEvent) => {
    try { options.emit('agent:event', payload); } catch { /* a broken listener must not break the harness */ }
  };

  const configs = new Map<string, ProviderConfig>();
  const providers = new Map<string, Provider>();
  const memoryKeys = new Map<string, string>();
  const probes = new Map<string, { info: ProviderInfo; at: string }>();
  const sessions = new Map<string, AgentSession>();
  const pulls = new Map<string, PullRecord>();
  let disposed = false;

  for (const c of readJsonSync<{ providers?: ProviderConfig[] }>(files.providers, {}).providers ?? []) configs.set(c.id, c);
  for (const p of readJsonSync<{ pulls?: PullRecord[] }>(files.pulls, {}).pulls ?? []) {
    // A pull recorded as running belongs to a previous run; the server keeps the partial download for resume.
    pulls.set(`${p.providerId}\u0000${p.model}`, p.status === 'running' ? { ...p, status: 'cancelled', error: 'interrupted by application restart; run agent.pullModel again to resume' } : p);
  }

  const router = new ModelRouter({
    getProvider: (id) => providers.get(id),
    sequential: () => getSettings().sequentialLoading ?? true,
    idleUnloadMs: () => getSettings().idleUnloadMs ?? DEFAULT_IDLE_UNLOAD_MS,
    onEvent: (event) => emit({ kind: 'router', event }),
  });
  router.loadRoles(readJsonSync<{ roles?: Partial<Record<Role, RoleSlot>> }>(files.roles, {}).roles ?? {});

  const buildProvider = (c: ProviderConfig, apiKey: string | undefined): Provider =>
    c.kind === 'ollama'
      ? new OllamaProvider({ id: c.id, baseUrl: c.baseUrl, fetch: options.fetch, apiKey })
      : new OpenAICompatProvider({ id: c.id, baseUrl: c.baseUrl, fetch: options.fetch, apiKey });

  const ready = (async () => {
    for (const c of configs.values()) {
      let key: string | undefined;
      if (c.apiKeyRef && options.secrets) key = await options.secrets.get(c.apiKeyRef).catch(() => undefined);
      providers.set(c.id, buildProvider(c, key));
    }
  })();

  const saveProviders = () => queue.run('providers', () => writeJsonAtomic(files.providers, { version: 1, providers: [...configs.values()] }));
  const saveRoles = () => queue.run('roles', () => writeJsonAtomic(files.roles, { version: 1, roles: router.roles() }));
  const savePulls = () => queue.run('pulls', () => writeJsonAtomic(files.pulls, { version: 1, pulls: [...pulls.values()] }));

  const summary = (c: ProviderConfig): ProviderSummary => {
    const probe = probes.get(c.id);
    return {
      id: c.id, kind: providers.get(c.id)?.kind ?? c.kind, baseUrl: c.baseUrl, label: c.label ?? null, scope: classifyHost(c.baseUrl),
      hasApiKey: !!c.apiKeyRef || memoryKeys.has(c.id),
      state: probe?.info.state ?? 'unknown', version: probe?.info.version ?? null, reason: probe?.info.reason ?? null,
      models: probe ? probe.info.models.length : null, probedAt: probe?.at ?? null,
    };
  };

  const need = (id: string): { config: ProviderConfig; provider: Provider } => {
    const config = configs.get(id);
    const provider = providers.get(id);
    if (!config || !provider) fail('not_found', `No provider with id "${id}".`, { hint: `Known providers: ${[...configs.keys()].join(', ') || '(none)'}. Add one with agent.addProvider.` });
    return { config, provider };
  };

  const probe = async (id: string, signal?: AbortSignal): Promise<ProviderInfo> => {
    const { provider } = need(id);
    const info = await provider.probe({ signal });
    probes.set(id, { info, at: new Date().toISOString() });
    return info;
  };

  const modelInfo = async (id: string, model: string, signal?: AbortSignal): Promise<ModelInfo | undefined> => {
    let cached = probes.get(id)?.info;
    if (!cached || cached.state !== 'reachable') cached = await probe(id, signal);
    return cached.models.find((m) => m.id === model);
  };

  /** Strategy negotiation: verified result > server-reported capability > one live probe when unknown. */
  const toolModeFor = async (provider: Provider, slot: RoleSlot): Promise<ToolMode> => {
    const config = configs.get(slot.providerId);
    const verified = config?.verified?.[slot.model]?.tools;
    if (verified) return verified.ok ? 'native' : 'structured';
    const info = await modelInfo(slot.providerId, slot.model).catch(() => undefined);
    if (info?.capabilities.tools === true) return 'native';
    if (info?.capabilities.tools === false) return 'structured';
    const check = await provider.verifyToolCalling(slot.model, { options: { num_ctx: slot.contextLimit, ...slot.options } });
    if (config) {
      config.verified = { ...config.verified, [slot.model]: { ...config.verified?.[slot.model], tools: { ok: check.ok, detail: check.detail, at: new Date().toISOString() } } };
      await saveProviders();
    }
    return check.ok ? 'native' : 'structured';
  };

  const policySettings = (): PolicySettings => {
    const s = getSettings();
    return {
      offline: s.offline ?? DEFAULT_POLICY_SETTINGS.offline,
      lanEnabled: s.lanEnabled ?? DEFAULT_POLICY_SETTINGS.lanEnabled,
      agentGrants: s.agentGrants ?? DEFAULT_POLICY_SETTINGS.agentGrants,
      extensionGrants: s.extensionGrants ?? DEFAULT_POLICY_SETTINGS.extensionGrants,
    };
  };
  const predictor = new DefaultPolicy(policySettings);

  const sessionDeps = () => ({
    tools: registry,
    store,
    acquireModel: (role: Role, signal: AbortSignal) => router.acquire(role, { signal }),
    toolModeFor,
    emit: (event: AgentEvent) => {
      emit({ kind: 'task', event });
      if (event.type !== 'token') void store.appendEvent(event.taskId, { at: new Date().toISOString(), ...event }).catch(() => undefined);
    },
    getProjectRevision: options.getProjectRevision,
    predictApproval: (tool: string, input: unknown) => {
      const def = registry.get(tool);
      return def ? predictor.evaluate(def, input, 'agent').action : 'allow';
    },
  });

  const session = async (taskId: string): Promise<AgentSession> => {
    if (!SAFE_ID.test(taskId)) fail('invalid_input', `Invalid task id "${taskId}".`);
    let s = sessions.get(taskId);
    if (!s) {
      const loaded = await AgentSession.load(sessionDeps(), taskId, options.sessionOptions);
      if (!loaded) fail('not_found', `No task with id "${taskId}".`, { hint: 'Call agent.listTasks to see task ids.' });
      s = loaded;
      sessions.set(taskId, s);
    }
    return s;
  };

  // ---- retrieval -----------------------------------------------------------------------------------

  let index: DocIndex | null = null;
  const getIndex = async (): Promise<DocIndex> => {
    if (index) return index;
    const snapshot = await readJson<IndexSnapshot>(files.index).catch(() => null);
    try {
      index = snapshot ? DocIndex.restore(snapshot) : new DocIndex();
    } catch {
      index = new DocIndex(); // unreadable snapshot: rebuilt by the next docs.index
    }
    return index;
  };
  const saveIndex = async (): Promise<void> => {
    if (!index || !index.dirty) return;
    const snapshot = index.snapshot();
    await queue.run('index', async () => {
      await mkdir(join(dataDir, 'index'), { recursive: true });
      await writeJsonAtomic(files.index, snapshot);
    });
  };

  async function* walk(dir: string, exts: Set<string>, signal?: AbortSignal): AsyncGenerator<string> {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const e of entries) {
      if (signal?.aborted) return;
      const full = join(dir, e.name);
      if (e.isSymbolicLink()) continue; // never follow links out of an approved root
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name) && !e.name.startsWith('.')) yield* walk(full, exts, signal);
      } else if (e.isFile() && exts.has(extname(e.name).toLowerCase())) {
        yield full;
      }
    }
  }

  // ---- service object ------------------------------------------------------------------------------

  const service: AgentService = {
    ready,
    router,

    listProviders: () => [...configs.values()].map(summary),

    async addProvider(input, signal) {
      await ready;
      let baseUrl: string;
      try {
        baseUrl = normalizeBaseUrl(input.baseUrl);
      } catch (err) {
        fail('invalid_input', `Invalid provider URL "${input.baseUrl}": ${err instanceof Error ? err.message : String(err)}`, { hint: 'Use a full URL such as http://127.0.0.1:11434' });
      }
      let kind: 'ollama' | 'openai-compat';
      if (input.kind === 'auto') {
        const d = await detectServer(baseUrl, options.fetch, { apiKey: input.apiKey, signal }).catch(toFailure);
        if (!d.reachable) fail('offline', `Cannot detect the server type: ${d.reason}`, { hint: 'Start the server, or add the provider with an explicit kind ("ollama" or "openai-compat").', retryable: true });
        if (!d.kind && !d.unauthorized) fail('incompatible', d.reason ?? `${baseUrl} is not a supported model server.`, { hint: 'Supported: Ollama, llama.cpp llama-server, vLLM, or any OpenAI-compatible /v1 API.' });
        kind = d.kind === 'ollama' ? 'ollama' : 'openai-compat';
      } else kind = input.kind;

      let id = input.id ?? slug(`${kind === 'ollama' ? 'ollama' : 'openai'}-${new URL(baseUrl).host}`);
      if (!SAFE_ID.test(id)) fail('invalid_input', `Invalid provider id "${id}" (letters, digits, "-" and "_" only).`);
      if (!input.id) { for (let n = 2; configs.has(id); n++) id = `${slug(`${kind === 'ollama' ? 'ollama' : 'openai'}-${new URL(baseUrl).host}`)}-${n}`; }
      else if (configs.has(id)) fail('conflict', `A provider with id "${id}" already exists.`, { hint: 'Remove it first or choose another id.' });

      const config: ProviderConfig = { id, kind, baseUrl, label: input.label };
      let apiKeyPersisted: boolean | null = null;
      if (input.apiKey) {
        if (options.secrets) {
          config.apiKeyRef = `agent.provider.${id}.apiKey`;
          await options.secrets.set(config.apiKeyRef, input.apiKey);
          apiKeyPersisted = true;
        } else {
          memoryKeys.set(id, input.apiKey);
          apiKeyPersisted = false; // reported to the caller: the key is lost when the app exits
        }
      }
      configs.set(id, config);
      providers.set(id, buildProvider(config, input.apiKey));
      await saveProviders();
      await probe(id, signal).catch((err) => { if (err instanceof ProviderError && err.code === 'cancelled') throw err; });
      emit({ kind: 'providers', providers: service.listProviders() });
      return { ...summary(config), apiKeyPersisted };
    },

    async removeProvider(id) {
      await ready;
      const config = configs.get(id);
      if (!config) return { removed: false, clearedRoles: [] };
      const using = [...sessions.values()].filter((s) => s.running && s.task.model?.providerId === id);
      if (using.length) fail('in_use', `Provider "${id}" is used by ${using.length} running task(s).`, { hint: 'Pause or cancel those tasks first (agent.listTasks).' });
      const clearedRoles: Role[] = [];
      for (const role of ROLES) if (router.getRole(role)?.providerId === id) { router.setRole(role, null); clearedRoles.push(role); }
      if (config.apiKeyRef && options.secrets) await options.secrets.delete(config.apiKeyRef).catch(() => undefined);
      memoryKeys.delete(id);
      configs.delete(id);
      providers.delete(id);
      probes.delete(id);
      await saveProviders();
      if (clearedRoles.length) await saveRoles();
      emit({ kind: 'providers', providers: service.listProviders() });
      return { removed: true, clearedRoles };
    },

    async probeProvider(id, signal) {
      await ready;
      const info = await probe(id, signal);
      emit({ kind: 'providers', providers: service.listProviders() });
      return info;
    },

    async listModels(id, opts = {}) {
      await ready;
      need(id);
      let cached = probes.get(id)?.info;
      if (!cached || opts.refresh || cached.state !== 'reachable') cached = await probe(id, opts.signal);
      if (cached.state !== 'reachable') throw new ProviderError(cached.state === 'unauthorized' ? 'unauthorized' : cached.state === 'offline' ? 'offline' : 'incompatible', cached.reason ?? `Provider "${id}" is ${cached.state}.`, { hint: 'Run agent.probeProvider for details.' });
      return cached.models;
    },

    async pullModel(id, model, opts = {}) {
      await ready;
      const { provider } = need(id);
      if (!(provider instanceof OllamaProvider)) fail('unsupported', `Provider "${id}" (${provider.kind}) cannot download models; only Ollama has a pull API.`, { hint: 'Download the model with that server\'s own tooling.' });
      const key = `${id}\u0000${model}`;
      if (pulls.get(key)?.status === 'running') fail('in_progress', `"${model}" is already being pulled on "${id}".`, { hint: 'Wait for it to finish or cancel that call.' });
      const now = new Date().toISOString();
      const record: PullRecord = { providerId: id, model, status: 'running', completedBytes: 0, totalBytes: 0, startedAt: now, updatedAt: now };
      pulls.set(key, record);
      await savePulls();
      let resumedFromBytes = -1;
      let lastSave = 0;
      try {
        const result = await provider.pull(model, {
          signal: opts.signal,
          onProgress: (p) => {
            if (resumedFromBytes < 0 && p.totalBytes > 0) resumedFromBytes = p.completedBytes;
            record.completedBytes = p.completedBytes;
            record.totalBytes = p.totalBytes;
            record.updatedAt = new Date().toISOString();
            opts.onProgress?.(p);
            emit({ kind: 'pull', providerId: id, model, status: 'running', progress: p });
            if (Date.now() - lastSave > 5000) { lastSave = Date.now(); void savePulls().catch(() => undefined); }
          },
        });
        record.status = 'done';
        record.completedBytes = record.totalBytes = result.totalBytes;
        emit({ kind: 'pull', providerId: id, model, status: 'done' });
        probes.delete(id); // the model list changed
        return { model, totalBytes: result.totalBytes, resumedFromBytes: Math.max(0, resumedFromBytes) };
      } catch (err) {
        const cancelled = err instanceof ProviderError && err.code === 'cancelled';
        record.status = cancelled ? 'cancelled' : 'failed';
        record.error = err instanceof Error ? err.message : String(err);
        emit({ kind: 'pull', providerId: id, model, status: record.status, error: record.error });
        throw err;
      } finally {
        record.updatedAt = new Date().toISOString();
        await savePulls().catch(() => undefined);
      }
    },

    async importGguf(id, path, model, opts = {}) {
      await ready;
      const { provider } = need(id);
      if (!(provider instanceof OllamaProvider)) fail('unsupported', `Provider "${id}" (${provider.kind}) has no model import API; only Ollama supports GGUF import.`, { hint: 'Start llama-server / vLLM with the model file directly.' });
      const file = resolve(path);
      const info = await stat(file).catch(() => null);
      if (!info?.isFile()) fail('not_found', `No file at ${file}.`, { hint: 'Pick an existing .gguf file.' });
      const fh = await open(file, 'r');
      try {
        const magic = Buffer.alloc(4);
        await fh.read(magic, 0, 4, 0);
        if (magic.toString('latin1') !== 'GGUF') fail('invalid_input', `${basename(file)} is not a GGUF file (bad magic).`, { hint: 'Ollama does not quantize or convert on import; provide a .gguf model file.' });
      } finally {
        await fh.close();
      }
      const hash = createHash('sha256');
      let read = 0;
      await new Promise<void>((resolvePromise, reject) => {
        const stream = createReadStream(file, { highWaterMark: 4 * 1024 * 1024 });
        const onAbort = () => stream.destroy(new ProviderError('cancelled', 'The import was cancelled.'));
        opts.signal?.addEventListener('abort', onAbort, { once: true });
        stream.on('data', (chunk) => {
          hash.update(chunk);
          read += chunk.length;
          opts.onProgress?.(0.4 * (read / info.size), 'hashing');
        });
        stream.on('error', (err) => { opts.signal?.removeEventListener('abort', onAbort); reject(err); });
        stream.on('end', () => { opts.signal?.removeEventListener('abort', onAbort); resolvePromise(); });
      });
      const digest = `sha256:${hash.digest('hex')}`;
      let uploaded = false;
      if (!(await provider.hasBlob(digest, { signal: opts.signal }))) {
        opts.onProgress?.(0.4, 'uploading');
        await provider.uploadBlob(digest, await openAsBlob(file), { signal: opts.signal });
        uploaded = true;
      }
      opts.onProgress?.(0.9, 'creating model');
      await provider.createFromBlobs(model, { [basename(file)]: digest }, { signal: opts.signal, onStatus: (s) => opts.onProgress?.(0.95, s) });
      probes.delete(id);
      opts.onProgress?.(1, 'done');
      return { model, digest, bytes: info.size, uploaded };
    },

    async setRole(role, slot, signal) {
      await ready;
      const warnings: string[] = [];
      if (!slot) {
        router.setRole(role, null);
        await saveRoles();
        emit({ kind: 'roles', roles: router.roles() });
        return { role, slot: null, warnings };
      }
      need(slot.providerId);
      const info = await modelInfo(slot.providerId, slot.model, signal).catch((err) => {
        if (err instanceof ProviderError && err.code === 'cancelled') throw err;
        warnings.push(`The provider could not be probed (${err instanceof Error ? err.message : String(err)}); the model was not validated.`);
        return undefined;
      });
      const state = probes.get(slot.providerId)?.info;
      if (state && state.state !== 'reachable') warnings.push(`Provider "${slot.providerId}" is ${state.state}: ${state.reason ?? 'no detail'}. The model was not validated.`);
      else if (!info && !warnings.length) fail('model_not_found', `Model "${slot.model}" is not present on provider "${slot.providerId}".`, { hint: 'Pull it first (agent.pullModel) or pick one from agent.listModels.' });
      if (info) {
        const caps = info.capabilities;
        if (role === 'embedding' && caps.embedding === false) fail('capability_mismatch', `"${slot.model}" is not an embedding model.`, { hint: 'Choose a model with the "embedding" capability (e.g. nomic-embed-text).' });
        if (role !== 'embedding' && caps.embedding === true) fail('capability_mismatch', `"${slot.model}" is an embedding model and cannot serve the ${role} role.`, { hint: 'Choose a chat model.' });
        if (role === 'vision' && caps.vision === false) fail('capability_mismatch', `"${slot.model}" does not report the "vision" capability.`, { hint: 'Choose a vision model, or run agent.verifyModel to test it.' });
        if (role === 'vision' && caps.vision === null) warnings.push('Vision support is unknown for this model; run agent.verifyModel (checks: ["vision"]) to test it.');
        if ((role === 'coding' || role === 'planning') && caps.tools === false) warnings.push('This model has no native tool calling; the harness will use validated structured output instead.');
        if ((role === 'coding' || role === 'planning') && caps.tools === null) warnings.push('Tool-calling support is unknown; it will be tested live on first use (or run agent.verifyModel).');
        if (info.remote) warnings.push('This is a cloud-hosted model: prompts leave this machine and it does not work offline.');
      }
      const max = info?.contextLength ?? null;
      let contextLimit = slot.contextLimit ?? Math.min(max ?? 8192, 8192);
      if (max && contextLimit > max) { warnings.push(`contextLimit ${contextLimit} exceeds the model maximum ${max}; using ${max}.`); contextLimit = max; }
      const full: RoleSlot = { providerId: slot.providerId, model: slot.model, contextLimit, options: { ...slot.options }, ...(slot.think !== undefined ? { think: slot.think } : {}) };
      router.setRole(role, full);
      await saveRoles();
      emit({ kind: 'roles', roles: router.roles() });
      return { role, slot: full, warnings };
    },

    async unloadModel(providerId, model) {
      await ready;
      need(providerId);
      await router.unload(providerId, model);
    },

    async benchmark(target, opts = {}) {
      await ready;
      need(target.providerId);
      const result = await router.benchmark(target, { runs: opts.runs, signal: opts.signal });
      await appendFile(files.benchmarks, `${JSON.stringify(result)}\n`, 'utf8').catch(() => undefined);
      return result;
    },

    async verifyModel(providerId, model, checks, signal) {
      await ready;
      const { config, provider } = need(providerId);
      const out: CapabilityCheck[] = [];
      for (const check of checks) {
        const r = check === 'tools' ? await provider.verifyToolCalling(model, { signal }) : await provider.verifyVision(model, { signal });
        out.push(r);
        config.verified = { ...config.verified, [model]: { ...config.verified?.[model], [check]: { ok: r.ok, detail: r.detail, at: new Date().toISOString() } } };
      }
      await saveProviders();
      return out;
    },

    async startTask(input) {
      await ready;
      const role = input.role ?? 'coding';
      try {
        router.resolve(role);
      } catch (err) {
        toFailure(err);
      }
      const s = AgentSession.create(sessionDeps(), { goal: input.goal, plan: input.plan, role }, options.sessionOptions);
      sessions.set(s.task.id, s);
      await store.save(s.task);
      void s.start();
      return s.task;
    },

    async sendMessage(taskId, text) {
      const s = await session(taskId);
      try {
        return await s.send(text);
      } catch (err) {
        fail('task_closed', err instanceof Error ? err.message : String(err), { hint: 'Start a new task with agent.startTask.' });
      }
    },

    async pauseTask(taskId) {
      const s = await session(taskId);
      await s.pause();
      return s.task;
    },

    async resumeTask(taskId) {
      const s = await session(taskId);
      if (s.task.status === 'done' || s.task.status === 'failed') fail('task_closed', `Task ${taskId} has already ended (${s.task.status}).`, { hint: 'Send a follow-up with agent.sendMessage (done tasks) or start a new task.' });
      void s.resume();
      return s.task;
    },

    async cancelTask(taskId) {
      const s = await session(taskId);
      await s.cancel();
      return s.task;
    },

    async getTask(taskId) {
      if (!SAFE_ID.test(taskId)) return null;
      return sessions.get(taskId)?.task ?? (await store.load(taskId));
    },

    getEvidence: (taskId, evidenceId) => store.loadEvidence(taskId, evidenceId),

    async listTasks() {
      const disk = await store.list();
      const byId = new Map(disk.map((t) => [t.id, t] as const));
      for (const s of sessions.values()) byId.set(s.task.id, s.task);
      return [...byId.values()]
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .map((t): TaskSummary => ({
          id: t.id, goal: t.goal.length > 120 ? `${t.goal.slice(0, 119)}…` : t.goal, status: t.status,
          interrupted: (t.status === 'running' || t.status === 'waiting_approval') && !sessions.get(t.id)?.running,
          steps: { done: t.plan.filter((p) => p.status === 'done').length, total: t.plan.length },
          updatedAt: t.updatedAt, blocker: t.blocker?.reason ?? null,
        }));
    },

    async waitForTask(taskId) {
      const s = sessions.get(taskId);
      if (!s) return store.load(taskId);
      while (s.running) await s.start();
      return s.task;
    },

    async searchDocs(query, opts = {}) {
      const idx = await getIndex();
      const t0 = performance.now();
      const embedSlot = router.getRole('embedding');
      const wantRerank = opts.rerank ?? false;
      if (wantRerank && !embedSlot) fail('role_unset', 'Reranking needs an embedding model, and none is assigned.', { hint: 'Assign one with agent.setRole (role: "embedding"), or search with rerank: false.' });
      if (wantRerank && embedSlot) {
        try {
          const hits = await idx.searchReranked(query, {
            k: opts.k, scope: opts.scope, model: `${embedSlot.providerId}/${embedSlot.model}`,
            embed: async (texts) => {
              const lease = await router.acquire('embedding');
              try { return await lease.provider.embed(lease.slot.model, texts); } finally { lease.release(); }
            },
          });
          void saveIndex().catch(() => undefined);
          return { hits, reranked: true, rerankError: null, ms: Math.round((performance.now() - t0) * 10) / 10 };
        } catch (err) {
          // The lexical result is still correct; the failed rerank is reported, not hidden.
          const hits = idx.search(query, { k: opts.k, scope: opts.scope });
          return { hits, reranked: false, rerankError: err instanceof Error ? err.message : String(err), ms: Math.round((performance.now() - t0) * 10) / 10 };
        }
      }
      const hits = idx.search(query, { k: opts.k, scope: opts.scope });
      return { hits, reranked: false, rerankError: null, ms: Math.round((performance.now() - t0) * 10) / 10 };
    },

    async indexDocs(input, signal) {
      const idx = await getIndex();
      const t0 = performance.now();
      const exts = new Set((input.extensions ?? DEFAULT_DOC_EXTENSIONS).map((e) => (e.startsWith('.') ? e : `.${e}`).toLowerCase()));
      const maxBytes = input.maxFileBytes ?? 512 * 1024;
      const scope = input.scope ?? 'docs';
      let filesSeen = 0;
      let changed = 0;
      let skipped = 0;
      let removed = 0;
      for (const rootRaw of input.roots) {
        const root = resolve(rootRaw);
        const info = await stat(root).catch(() => null);
        if (!info) fail('not_found', `No such path: ${root}`, { hint: 'Pass an existing file or directory.' });
        const seen = new Set<string>();
        const paths = info.isDirectory() ? walk(root, exts, signal) : (async function* () { yield root; })();
        for await (const file of paths) {
          if (signal?.aborted) throw new ProviderError('cancelled', 'Indexing was cancelled.');
          const st = await stat(file).catch(() => null);
          if (!st || st.size > maxBytes) { skipped++; continue; }
          const text = await readFile(file, 'utf8').catch(() => null);
          if (text === null || text.includes('\u0000')) { skipped++; continue; } // unreadable or binary
          filesSeen++;
          seen.add(file);
          if (idx.upsert({ path: file, text, scope, hash: hashText(text) }).changed) changed++;
        }
        // Incremental invalidation: files that disappeared from this root leave the index.
        const prefix = info.isDirectory() ? root + sep : root;
        for (const p of idx.paths(scope)) {
          if ((p === root || p.startsWith(prefix)) && !seen.has(p)) { idx.remove(p); removed++; }
        }
      }
      await saveIndex();
      const stats = idx.stats();
      emit({ kind: 'index', docs: stats.docs, chunks: stats.chunks });
      return { files: filesSeen, changed, removed, skipped, chunks: stats.chunks, ms: Math.round(performance.now() - t0) };
    },

    roleUrl(role) {
      // Read from the persisted configuration, not from provider instances: the answer drives permission
      // gating and must be correct even before `ready` has built the providers.
      const slot = router.getRole(role) ?? (role === 'planning' ? router.getRole('coding') : undefined);
      return slot ? configs.get(slot.providerId)?.baseUrl ?? null : null;
    },
    providerUrl: (id) => configs.get(id)?.baseUrl ?? null,
    docRoots: () => getSettings().docRoots ?? [],

    async dispose() {
      if (disposed) return;
      disposed = true;
      await Promise.all([...sessions.values()].filter((s) => s.running).map((s) => s.pause().catch(() => undefined)));
      router.dispose();
      await saveIndex().catch(() => undefined);
      await queue.idle();
      await store.idle();
    },
  };
  return service;
}

// ---------------------------------------------------------------------------------------------------
// Tools
// ---------------------------------------------------------------------------------------------------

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
    id: t.id, goal: clipText(t.goal, 300), status: t.status, role: t.role, mode: t.mode, model: t.model,
    plan: t.plan.map((s) => ({ id: s.id, title: s.title, status: s.status, attempts: s.attempts, result: clipText(s.result, detail ? 600 : 160) })),
    planSource: t.planSource, blocker: t.blocker, final: clipText(t.final, detail ? 4000 : 600), error: t.error,
    metrics: t.metrics, checkpoints: t.checkpoints.slice(-5), evidenceCount: t.evidence.length,
    toolCalls: t.toolCalls.slice(detail ? -30 : -8).map((c) => ({ id: c.id, tool: c.tool, ok: c.ok, errorCode: c.errorCode, preview: clipText(c.preview, 120), evidenceRef: c.evidenceRef })),
    ...(detail ? { summary: t.summary, messages: t.messages.slice(-20).map((m) => ({ role: m.role, content: clipText(m.content, 500), toolCalls: m.toolCalls?.map((c) => c.name) })) } : {}),
    createdAt: t.createdAt, updatedAt: t.updatedAt,
  };
}

/**
 * Register the agent and docs tools. Host-dependent permissions are enforced by three gate tools
 * (`agent.accessLan` → "lan", `agent.accessNetwork` → "network", `agent.accessSecrets` → "secrets") that each
 * host-touching tool invokes through the registry — so the PolicyEngine decides, with the caller's source.
 */
export function registerAgentTools(registry: ToolRegistry, service: AgentService): void {
  const gateInput = z.object({ host: z.string().max(300), purpose: z.string().max(200) });
  const gates: ToolDef[] = [
    defineTool({
      name: 'agent.accessLan', family: 'agent', version: '1.0.0', readOnly: true, permissions: ['lan'],
      description: 'Permission gate: contact a model server on the local network.',
      input: gateInput, summarize: (i) => `Contact LAN model server ${i.host} (${i.purpose})`,
      handler: (i) => ({ allowed: true, host: i.host }),
    }),
    defineTool({
      name: 'agent.accessNetwork', family: 'agent', version: '1.0.0', readOnly: true, permissions: ['network'],
      description: 'Permission gate: contact a model server outside this machine and the local network.',
      input: gateInput, summarize: (i) => `Contact remote model server ${i.host} (${i.purpose})`,
      handler: (i) => ({ allowed: true, host: i.host }),
    }),
    defineTool({
      name: 'agent.accessSecrets', family: 'agent', version: '1.0.0', readOnly: true, permissions: ['secrets'],
      description: 'Permission gate: store a provider API key in credential storage.',
      input: gateInput, summarize: (i) => `Store an API key for ${i.host}`,
      handler: (i) => ({ allowed: true, host: i.host }),
    }),
  ];
  registry.registerAll(gates);

  const gate = async (url: string | null, ctx: ToolContext, purpose: string, extra?: Permission): Promise<void> => {
    const needs: Array<[string, string]> = [];
    if (url) {
      const perm = permissionForUrl(url);
      if (perm) needs.push([perm === 'lan' ? 'agent.accessLan' : 'agent.accessNetwork', new URL(url).host]);
    }
    if (extra === 'secrets') needs.push(['agent.accessSecrets', url ? new URL(url).host : 'provider']);
    for (const [tool, host] of needs) {
      const r = await registry.invoke(tool, { host, purpose }, { source: ctx.source, signal: ctx.signal, taskId: ctx.taskId });
      if (!r.ok) throw new ToolFailure(r.error);
    }
  };
  const gateProvider = (id: string, ctx: ToolContext, purpose: string) => gate(service.providerUrl(id), ctx, purpose);
  /** A task talks to the hosts of every role it uses (its own role and the planner). */
  const gateRoles = async (roles: Role[], ctx: ToolContext, purpose: string): Promise<void> => {
    const urls = new Set(roles.map((r) => service.roleUrl(r)).filter((u): u is string => !!u));
    for (const url of urls) await gate(url, ctx, purpose);
  };
  const run = async <T>(fn: () => Promise<T>): Promise<T> => {
    try {
      return await fn();
    } catch (err) {
      return toFailure(err);
    }
  };
  const normalize = (url: string): string => {
    try { return normalizeBaseUrl(url); } catch { return fail('invalid_input', `Invalid provider URL "${url}".`, { hint: 'Use a full URL such as http://127.0.0.1:11434' }); }
  };

  registry.registerAll([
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
      summarize: (i) => `Add model provider ${i.baseUrl}`,
      handler: (i, ctx) => run(async () => {
        await gate(normalize(i.baseUrl), ctx, 'add provider', i.apiKey ? 'secrets' : undefined);
        return service.addProvider(i, ctx.signal);
      }),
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
      handler: (i, ctx) => run(async () => {
        await gateProvider(i.id, ctx, 'probe provider');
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
      handler: (i, ctx) => run(async () => {
        await gateProvider(i.providerId, ctx, 'list models');
        let models = await service.listModels(i.providerId, { refresh: i.refresh, signal: ctx.signal });
        if (i.capability) models = models.filter((m) => m.capabilities[i.capability!] === true);
        if (i.search) models = models.filter((m) => m.id.toLowerCase().includes(i.search!.toLowerCase()));
        return { total: models.length, models: models.slice(0, i.limit).map(compactModel) };
      }),
    }),
    defineTool({
      name: 'agent.pullModel', family: 'agent', version: '1.0.0', permissions: ['network'], timeoutMs: 12 * 3600_000,
      description: 'Download a model on an Ollama provider. Reports progress; cancelling keeps partial data and a new call resumes.',
      input: z.object({ providerId: z.string(), model: z.string().min(1).max(200) }),
      summarize: (i) => `Download model ${i.model} from the internet onto provider ${i.providerId}`,
      handler: (i, ctx) => run(async () => {
        await gateProvider(i.providerId, ctx, 'pull model');
        return service.pullModel(i.providerId, i.model, {
          signal: ctx.signal,
          onProgress: (p) => { if (p.fraction !== null) ctx.progress(p.fraction, `${p.status} ${p.completedBytes}/${p.totalBytes}`); else ctx.progress(0, p.status); },
        });
      }),
    }),
    defineTool({
      name: 'agent.importGguf', family: 'agent', version: '1.0.0', permissions: ['fs.read'], timeoutMs: 2 * 3600_000,
      description: 'Import a local .gguf file into an Ollama provider as a named model (hash, upload blob, create).',
      input: z.object({ providerId: z.string(), path: z.string().min(1).max(1000), model: z.string().min(1).max(200) }),
      summarize: (i) => `Import ${i.path} into provider ${i.providerId} as ${i.model}`,
      handler: (i, ctx) => run(async () => {
        await gateProvider(i.providerId, ctx, 'import GGUF');
        return service.importGguf(i.providerId, i.path, i.model, { signal: ctx.signal, onProgress: (f, m) => ctx.progress(f, m) });
      }),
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
      summarize: (i) => (i.clear ? `Clear the ${i.role} model role` : `Use ${i.model} on ${i.providerId} for ${i.role}`),
      handler: (i, ctx) => run(async () => {
        if (i.clear) return service.setRole(i.role, null);
        if (!i.providerId || !i.model) fail('invalid_input', 'providerId and model are required unless clear is true.');
        await gateProvider(i.providerId, ctx, 'validate model for role');
        return service.setRole(i.role, { providerId: i.providerId, model: i.model, contextLimit: i.contextLimit, options: i.options, think: i.think }, ctx.signal);
      }),
    }),
    defineTool({
      name: 'agent.unloadModel', family: 'agent', version: '1.0.0', permissions: [], timeoutMs: 60_000,
      description: 'Unload a model from memory now (by role, or by provider and model).',
      input: z.object({ role: roleSchema.optional(), providerId: z.string().optional(), model: z.string().optional() }),
      handler: (i, ctx) => run(async () => {
        const slot = i.role ? service.router.getRole(i.role) : undefined;
        const providerId = i.providerId ?? slot?.providerId;
        const model = i.model ?? slot?.model;
        if (!providerId || !model) fail('invalid_input', 'Give a role that has a model assigned, or providerId and model.');
        await gateProvider(providerId, ctx, 'unload model');
        await service.unloadModel(providerId, model);
        return { unloaded: true, providerId, model };
      }),
    }),
    defineTool({
      name: 'agent.benchmark', family: 'agent', version: '1.0.0', permissions: [], timeoutMs: 30 * 60_000,
      description: 'Benchmark a model: cold load ms, first-token ms and tokens/s (p50/p95 over N runs).',
      input: z.object({ role: roleSchema.optional(), providerId: z.string().optional(), model: z.string().optional(), runs: z.number().int().min(1).max(20).default(5) }),
      handler: (i, ctx) => run(async () => {
        const slot = i.role ? service.router.getRole(i.role) : undefined;
        const providerId = i.providerId ?? slot?.providerId;
        const model = i.model ?? slot?.model;
        if (!providerId || !model) fail('invalid_input', 'Give a role that has a model assigned, or providerId and model.');
        await gateProvider(providerId, ctx, 'benchmark model');
        const r = await service.benchmark({ providerId, model, options: slot && slot.model === model ? { num_ctx: slot.contextLimit, ...slot.options } : undefined }, { runs: i.runs, signal: ctx.signal });
        return { providerId: r.providerId, model: r.model, runs: r.runs, coldLoadMs: r.coldLoadMs, coldLoadNote: r.coldLoadNote, firstTokenMs: r.firstTokenMs, tokensPerSecond: r.tokensPerSecond, totalMs: r.totalMs, at: r.at };
      }),
    }),
    defineTool({
      name: 'agent.verifyModel', family: 'agent', version: '1.0.0', permissions: [], timeoutMs: 10 * 60_000,
      description: 'Live capability test: actually exercise tool calling and/or vision on a model.',
      input: z.object({ providerId: z.string(), model: z.string(), checks: z.array(z.enum(['tools', 'vision'])).min(1).default(['tools']) }),
      handler: (i, ctx) => run(async () => {
        await gateProvider(i.providerId, ctx, 'verify model');
        const results = await service.verifyModel(i.providerId, i.model, i.checks, ctx.signal);
        return results.map((r) => ({ capability: r.capability, ok: r.ok, detail: r.detail, firstTokenMs: r.metrics?.firstTokenMs ?? null, totalMs: r.metrics?.totalMs ?? null, tokensPerSecond: r.metrics?.tokensPerSecond ?? null }));
      }),
    }),
    defineTool({
      name: 'agent.startTask', family: 'agent', version: '1.0.0', permissions: [],
      description: 'Start an agent task for a goal. Returns immediately; progress arrives as agent events.',
      input: z.object({ goal: z.string().min(1).max(4000), plan: z.array(z.string().min(1).max(300)).max(12).optional(), role: z.enum(['coding', 'vision', 'planning']).optional() }),
      handler: (i, ctx) => run(async () => {
        await gateRoles([i.role ?? 'coding', 'planning'], ctx, 'run agent task');
        const t = await service.startTask(i);
        return { taskId: t.id, status: t.status };
      }),
    }),
    defineTool({
      name: 'agent.sendMessage', family: 'agent', version: '1.0.0', permissions: [],
      description: 'Send an operator message to a task (guidance, answer to a blocker, or a follow-up).',
      input: z.object({ taskId: z.string(), text: z.string().min(1).max(4000) }),
      handler: (i) => run(async () => {
        const t = await service.sendMessage(i.taskId, i.text);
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
      handler: (i, ctx) => run(async () => {
        const existing = await service.getTask(i.taskId);
        if (existing) await gateRoles([existing.role, 'planning'], ctx, 'resume agent task');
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
      handler: (i, ctx) => run(async () => {
        if (i.rerank) await gate(service.roleUrl('embedding'), ctx, 'embed search query');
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
}

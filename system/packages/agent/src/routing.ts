/**
 * Role routing: separate model slots for coding / vision / planning / embedding, sequential loading on
 * constrained systems (unload the other chat model before loading the next), idle unload, and benchmarks.
 */
import { percentile } from './http';
import { ProviderError, ROLES, type ChatMetrics, type ModelOptions, type Provider, type Role, type RoleSlot } from './types';

/**
 * Router lifecycle notifications (forwarded to the UI / log): a model was marked loaded for a role, was
 * unloaded (and why), or an unload attempt failed (e.g. provider without an unload API) — non-fatal.
 */
export type RouterEvent =
  | { type: 'load'; providerId: string; model: string; role: Role }
  | { type: 'unload'; providerId: string; model: string; reason: 'sequential' | 'idle' | 'manual' | 'benchmark' }
  | { type: 'unload_failed'; providerId: string; model: string; message: string };

/** Construction options of ModelRouter. Settings are functions so changes apply without rebuilding the router. */
export interface RouterOptions {
  /** Look up a configured provider by id. */
  getProvider: (id: string) => Provider | undefined;
  /** True on constrained systems: only one chat model is kept loaded at a time. */
  sequential?: () => boolean;
  /** Unload a model this long after its last use. 0 disables the timer. */
  idleUnloadMs?: () => number;
  onEvent?: (e: RouterEvent) => void;
  /** Clock in ms (tests); default Date.now. */
  now?: () => number;
}

/**
 * Role resolution failure: `role_unset` (no model assigned to the role) or `provider_missing` (the slot's
 * provider is not configured). `hint` names the tool call that fixes it.
 */
export class RouterError extends Error {
  constructor(readonly code: 'role_unset' | 'provider_missing', message: string, readonly hint: string) {
    super(message);
    this.name = 'RouterError';
  }
}

/**
 * A reservation of a role's model returned by `ModelRouter.acquire`. While held, sequential mode will not
 * unload the model. Call `release()` exactly once when done (extra calls are ignored); it arms the idle timer.
 */
export interface Lease {
  provider: Provider;
  slot: RoleSlot;
  /** The role whose slot is used (planning falls back to coding when unset). */
  role: Role;
  /** Seconds the server should keep the model after a request (mirrors the idle timer). */
  keepAliveSec: number | undefined;
  release: () => void;
}

/** Outcome of `ModelRouter.benchmark`. Times in ms; percentiles rounded to 0.1. */
export interface BenchmarkResult {
  providerId: string;
  model: string;
  /** Number of timed generations (1..50). */
  runs: number;
  /** Wall time to load the model from unloaded; null when the provider has no load API. */
  coldLoadMs: number | null;
  /** Why the cold load was not measured (no load API, or the model was in use). */
  coldLoadNote: string | null;
  firstTokenMs: { p50: number | null; p95: number | null };
  tokensPerSecond: { p50: number | null; p95: number | null };
  totalMs: { p50: number | null; p95: number | null };
  /** Raw metrics of every run. */
  samples: ChatMetrics[];
  /** ISO timestamp of completion. */
  at: string;
}

interface ActiveModel {
  key: string;
  providerId: string;
  model: string;
  role: Role;
  inUse: number;
  lastUsed: number;
  timer: ReturnType<typeof setTimeout> | null;
}

const keyOf = (providerId: string, model: string) => `${providerId}\u0000${model}`;

/**
 * Maps roles to models and governs model residency: leases (`acquire`), sequential loading on constrained
 * systems (one chat model resident at a time; embedding models are exempt), idle unload after
 * `idleUnloadMs`, manual unload and benchmarking. Load/unload decisions are serialised on one promise chain.
 */
export class ModelRouter {
  private slots: Partial<Record<Role, RoleSlot>> = {};
  private active = new Map<string, ActiveModel>();
  private chain: Promise<unknown> = Promise.resolve();
  private waiters: Array<() => void> = [];
  private readonly now: () => number;

  constructor(private readonly opts: RouterOptions) {
    this.now = opts.now ?? (() => Date.now());
  }

  /** Assign (a copy of) `slot` to a role, or clear it with null. Throws on an unknown role. */
  setRole(role: Role, slot: RoleSlot | null): void {
    if (!ROLES.includes(role)) throw new Error(`Unknown role "${role}"`);
    if (slot) this.slots[role] = { ...slot, options: { ...slot.options } };
    else delete this.slots[role];
  }
  getRole(role: Role): RoleSlot | undefined {
    return this.slots[role];
  }
  /** Deep copy of all role assignments (for persisting settings). */
  roles(): Partial<Record<Role, RoleSlot>> {
    return JSON.parse(JSON.stringify(this.slots));
  }
  /** Replace all role assignments (settings restore); unknown roles in the input are ignored. */
  loadRoles(slots: Partial<Record<Role, RoleSlot>>): void {
    this.slots = {};
    for (const role of ROLES) if (slots[role]) this.setRole(role, slots[role]!);
  }

  /** Resolve a role to its slot and provider. `planning` falls back to `coding` when it has no slot of its own. */
  resolve(role: Role): { provider: Provider; slot: RoleSlot; role: Role } {
    let used = role;
    let slot = this.slots[role];
    if (!slot && role === 'planning') { used = 'coding'; slot = this.slots.coding; }
    if (!slot) throw new RouterError('role_unset', `No model is assigned to the "${role}" role.`, `Assign one with agent.setRole (role: "${role}").`);
    const provider = this.opts.getProvider(slot.providerId);
    if (!provider) throw new RouterError('provider_missing', `The "${used}" role points at provider "${slot.providerId}", which is not configured.`, 'Add the provider again (agent.addProvider) or assign the role to another provider.');
    return { provider, slot, role: used };
  }

  /** Effective model options for a slot: num_ctx defaults to the slot's context limit. */
  static optionsFor(slot: RoleSlot): ModelOptions {
    return { num_ctx: slot.contextLimit, ...slot.options };
  }

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.chain.then(fn, fn);
    this.chain = next.catch(() => undefined);
    return next;
  }

  /**
   * Reserve the role's model for use. On constrained systems every other idle chat model this router loaded
   * is unloaded first, and the call waits while another chat model is still in use.
   */
  async acquire(role: Role, opts: { signal?: AbortSignal } = {}): Promise<Lease> {
    const { provider, slot, role: used } = this.resolve(role);
    const key = keyOf(slot.providerId, slot.model);
    const sequential = !!this.opts.sequential?.() && used !== 'embedding';
    for (;;) {
      if (opts.signal?.aborted) throw new ProviderError('cancelled', 'Cancelled while waiting for a model slot.');
      const ready = await this.serial(async () => {
        if (sequential) {
          const others = [...this.active.values()].filter((a) => a.key !== key && a.role !== 'embedding');
          if (others.some((a) => a.inUse > 0)) return false;
          for (const other of others) await this.unloadEntry(other, 'sequential');
        }
        let entry = this.active.get(key);
        if (!entry) {
          entry = { key, providerId: slot.providerId, model: slot.model, role: used, inUse: 0, lastUsed: this.now(), timer: null };
          this.active.set(key, entry);
          this.opts.onEvent?.({ type: 'load', providerId: slot.providerId, model: slot.model, role: used });
        }
        if (entry.timer) { clearTimeout(entry.timer); entry.timer = null; }
        entry.inUse++;
        return true;
      });
      if (ready) break;
      await new Promise<void>((resolve) => {
        const done = () => { opts.signal?.removeEventListener('abort', done); resolve(); };
        this.waiters.push(done);
        opts.signal?.addEventListener('abort', done, { once: true });
      });
    }
    const idle = this.opts.idleUnloadMs?.() ?? 0;
    let released = false;
    return {
      provider, slot, role: used,
      keepAliveSec: idle > 0 ? Math.ceil(idle / 1000) : undefined,
      release: () => {
        if (released) return;
        released = true;
        const entry = this.active.get(key);
        if (entry) {
          entry.inUse = Math.max(0, entry.inUse - 1);
          entry.lastUsed = this.now();
          if (entry.inUse === 0) this.armIdle(entry);
        }
        const waiters = this.waiters;
        this.waiters = [];
        for (const w of waiters) w();
      },
    };
  }

  private armIdle(entry: ActiveModel): void {
    const idle = this.opts.idleUnloadMs?.() ?? 0;
    if (entry.timer) clearTimeout(entry.timer);
    entry.timer = null;
    if (idle <= 0) return;
    entry.timer = setTimeout(() => {
      entry.timer = null;
      void this.serial(async () => {
        if (entry.inUse === 0 && this.active.get(entry.key) === entry) await this.unloadEntry(entry, 'idle');
      });
    }, idle);
    (entry.timer as { unref?: () => void }).unref?.();
  }

  private async unloadEntry(entry: ActiveModel, reason: 'sequential' | 'idle' | 'manual' | 'benchmark'): Promise<void> {
    if (entry.timer) { clearTimeout(entry.timer); entry.timer = null; }
    this.active.delete(entry.key);
    const provider = this.opts.getProvider(entry.providerId);
    if (!provider) return;
    try {
      await provider.unload(entry.model);
      this.opts.onEvent?.({ type: 'unload', providerId: entry.providerId, model: entry.model, reason });
    } catch (err) {
      // A provider without an unload API (llama-server, vLLM) or an offline one: report, do not block the next load.
      this.opts.onEvent?.({ type: 'unload_failed', providerId: entry.providerId, model: entry.model, message: err instanceof Error ? err.message : String(err) });
    }
  }

  /** Models this router currently considers loaded. */
  tracked(): Array<{ providerId: string; model: string; role: Role; inUse: boolean; idleMs: number }> {
    return [...this.active.values()].map((a) => ({ providerId: a.providerId, model: a.model, role: a.role, inUse: a.inUse > 0, idleMs: a.inUse > 0 ? 0 : Math.max(0, this.now() - a.lastUsed) }));
  }

  /** Unload a model now (keep_alive: 0). Throws the provider's error (e.g. `unsupported`) so the caller can show it. */
  async unload(providerId: string, model: string): Promise<void> {
    const provider = this.opts.getProvider(providerId);
    if (!provider) throw new RouterError('provider_missing', `Provider "${providerId}" is not configured.`, 'Check agent.listProviders.');
    await this.serial(async () => {
      const entry = this.active.get(keyOf(providerId, model));
      if (entry?.inUse) throw new ProviderError('unsupported', `Model "${model}" is in use by a running task.`, { hint: 'Pause or cancel the task first.' });
      if (entry) { if (entry.timer) clearTimeout(entry.timer); this.active.delete(entry.key); }
      await provider.unload(model);
      this.opts.onEvent?.({ type: 'unload', providerId, model, reason: 'manual' });
    });
  }

  /** Stop all idle timers (app shutdown). Models stay governed by the server-side keep_alive. */
  dispose(): void {
    for (const a of this.active.values()) if (a.timer) clearTimeout(a.timer);
    this.active.clear();
  }

  /**
   * Measure a model: cold load time (when the provider can unload/load), then N generations reporting
   * first-token latency and tokens/s as p50/p95.
   */
  async benchmark(target: { providerId: string; model: string; options?: ModelOptions; think?: boolean }, opts: { runs?: number; maxTokens?: number; prompt?: string; signal?: AbortSignal; onRun?: (i: number, m: ChatMetrics) => void } = {}): Promise<BenchmarkResult> {
    const provider = this.opts.getProvider(target.providerId);
    if (!provider) throw new RouterError('provider_missing', `Provider "${target.providerId}" is not configured.`, 'Check agent.listProviders.');
    const runs = Math.max(1, Math.min(opts.runs ?? 5, 50));
    const options: ModelOptions = { temperature: 0, num_predict: opts.maxTokens ?? 64, ...target.options };
    const prompt = opts.prompt ?? 'Count from 1 to 40, separated by single spaces. Output only the numbers.';
    const key = keyOf(target.providerId, target.model);

    let coldLoadMs: number | null = null;
    let coldLoadNote: string | null = null;
    await this.serial(async () => {
      if (this.opts.sequential?.()) {
        for (const other of [...this.active.values()]) if (other.key !== key && other.inUse === 0 && other.role !== 'embedding') await this.unloadEntry(other, 'benchmark');
      }
      const mine = this.active.get(key);
      if (mine?.inUse) { coldLoadNote = 'The model is in use by a running task; cold load was not measured.'; return; }
      if (mine?.timer) { clearTimeout(mine.timer); mine.timer = null; }
      try {
        await provider.unload(target.model, { signal: opts.signal });
        const loadOptions: ModelOptions = { ...target.options };
        delete loadOptions.num_predict;
        coldLoadMs = (await provider.load(target.model, { options: loadOptions, signal: opts.signal })).loadMs;
      } catch (err) {
        if (err instanceof ProviderError && err.code === 'unsupported') coldLoadNote = err.message;
        else throw err;
      }
    });

    const samples: ChatMetrics[] = [];
    for (let i = 0; i < runs; i++) {
      const r = await provider.chat({ model: target.model, messages: [{ role: 'user', content: prompt }], options, think: target.think }, { signal: opts.signal });
      samples.push(r.metrics);
      opts.onRun?.(i, r.metrics);
    }
    // The model is now loaded; track it so idle unload and sequential loading apply to it.
    if (!this.active.has(key)) {
      const entry: ActiveModel = { key, providerId: target.providerId, model: target.model, role: 'coding', inUse: 0, lastUsed: this.now(), timer: null };
      this.active.set(key, entry);
      this.armIdle(entry);
    } else {
      const entry = this.active.get(key)!;
      entry.lastUsed = this.now();
      if (entry.inUse === 0) this.armIdle(entry);
    }
    const pick = (f: (m: ChatMetrics) => number | null) => samples.map(f).filter((x): x is number => x !== null);
    const stat = (vals: number[]) => ({ p50: round1(percentile(vals, 50)), p95: round1(percentile(vals, 95)) });
    return {
      providerId: target.providerId, model: target.model, runs, coldLoadMs, coldLoadNote,
      firstTokenMs: stat(pick((m) => m.firstTokenMs)),
      tokensPerSecond: stat(pick((m) => m.tokensPerSecond)),
      totalMs: stat(pick((m) => m.totalMs)),
      samples, at: new Date().toISOString(),
    };
  }
}

function round1(n: number | null): number | null {
  return n === null ? null : Math.round(n * 10) / 10;
}

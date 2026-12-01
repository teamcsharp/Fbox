import { describe, expect, it } from 'vitest';
import { ModelRouter, RouterError, type RouterEvent } from './routing';
import { ScriptedProvider } from './testing';
import type { RoleSlot } from './types';

const slot = (providerId: string, model: string, extra: Partial<RoleSlot> = {}): RoleSlot => ({ providerId, model, contextLimit: 4096, options: {}, ...extra });

function setup(opts: { sequential?: boolean; idleUnloadMs?: number } = {}) {
  const a = new ScriptedProvider('a', []);
  const b = new ScriptedProvider('b', []);
  const events: RouterEvent[] = [];
  const router = new ModelRouter({
    getProvider: (id) => (id === 'a' ? a : id === 'b' ? b : undefined),
    sequential: () => opts.sequential ?? true,
    idleUnloadMs: () => opts.idleUnloadMs ?? 0,
    onEvent: (e) => events.push(e),
  });
  return { a, b, router, events };
}

describe('ModelRouter', () => {
  it('keeps separate role slots; planning falls back to coding; unset roles fail with an action', () => {
    const { router } = setup();
    router.setRole('coding', slot('a', 'coder:7b', { options: { temperature: 0.2, num_gpu: 20 } }));
    router.setRole('embedding', slot('a', 'nomic-embed-text', { contextLimit: 2048 }));
    expect(router.resolve('coding').slot.model).toBe('coder:7b');
    expect(router.resolve('planning')).toMatchObject({ role: 'coding', slot: { model: 'coder:7b' } });
    router.setRole('planning', slot('b', 'planner:4b'));
    expect(router.resolve('planning')).toMatchObject({ role: 'planning', slot: { model: 'planner:4b' } });
    expect(ModelRouter.optionsFor(router.getRole('coding')!)).toEqual({ num_ctx: 4096, temperature: 0.2, num_gpu: 20 });
    expect(() => router.resolve('vision')).toThrow(RouterError);
    try { router.resolve('vision'); } catch (e) { expect((e as RouterError).hint).toContain('agent.setRole'); }
    router.setRole('coding', slot('zzz', 'x'));
    expect(() => router.resolve('coding')).toThrow(/not configured/);
    expect(Object.keys(router.roles()).sort()).toEqual(['coding', 'embedding', 'planning']);
  });

  it('sequential loading: unloads the other chat model before using the next, but leaves the embedder', async () => {
    const { a, b, router, events } = setup({ sequential: true });
    router.setRole('coding', slot('a', 'coder:7b'));
    router.setRole('vision', slot('b', 'vision:4b'));
    router.setRole('embedding', slot('a', 'embed'));
    (await router.acquire('embedding')).release();
    (await router.acquire('coding')).release();
    expect(a.unloaded).toEqual([]);
    const vision = await router.acquire('vision');
    expect(a.unloaded).toEqual(['coder:7b']);
    vision.release();
    (await router.acquire('coding')).release();
    expect(b.unloaded).toEqual(['vision:4b']);
    expect(events.filter((e) => e.type === 'unload').map((e) => `${e.model}:${(e as { reason: string }).reason}`)).toEqual(['coder:7b:sequential', 'vision:4b:sequential']);
    expect(router.tracked().map((t) => t.model).sort()).toEqual(['coder:7b', 'embed']);
  });

  it('sequential loading waits for the model in use instead of unloading it mid-request', async () => {
    const { a, router } = setup({ sequential: true });
    router.setRole('coding', slot('a', 'coder:7b'));
    router.setRole('vision', slot('b', 'vision:4b'));
    const coding = await router.acquire('coding');
    let got = false;
    const pending = router.acquire('vision').then((l) => { got = true; return l; });
    await new Promise((r) => setTimeout(r, 20));
    expect(got).toBe(false);
    expect(a.unloaded).toEqual([]);
    coding.release();
    (await pending).release();
    expect(a.unloaded).toEqual(['coder:7b']);
  });

  it('without the constraint both models stay loaded', async () => {
    const { a, router } = setup({ sequential: false });
    router.setRole('coding', slot('a', 'coder:7b'));
    router.setRole('vision', slot('b', 'vision:4b'));
    (await router.acquire('coding')).release();
    (await router.acquire('vision')).release();
    expect(a.unloaded).toEqual([]);
  });

  it('idle timer unloads an unused model and is reset by use', async () => {
    const { a, router, events } = setup({ idleUnloadMs: 40 });
    router.setRole('coding', slot('a', 'coder:7b'));
    const lease = await router.acquire('coding');
    expect(lease.keepAliveSec).toBe(1);
    await new Promise((r) => setTimeout(r, 70));
    expect(a.unloaded).toEqual([]); // still leased: never unloaded while in use
    lease.release();
    await new Promise((r) => setTimeout(r, 20));
    (await router.acquire('coding')).release(); // use resets the timer
    await new Promise((r) => setTimeout(r, 25));
    expect(a.unloaded).toEqual([]);
    await new Promise((r) => setTimeout(r, 60));
    expect(a.unloaded).toEqual(['coder:7b']);
    expect(events.at(-1)).toMatchObject({ type: 'unload', reason: 'idle' });
    expect(router.tracked()).toEqual([]);
    router.dispose();
  });

  it('manual unload refuses a model that is in use', async () => {
    const { a, router } = setup();
    router.setRole('coding', slot('a', 'coder:7b'));
    const lease = await router.acquire('coding');
    await expect(router.unload('a', 'coder:7b')).rejects.toThrow(/in use/);
    lease.release();
    await router.unload('a', 'coder:7b');
    expect(a.unloaded).toEqual(['coder:7b']);
  });

  it('benchmark reports cold load, first-token and tokens/s percentiles over N runs', async () => {
    const { a, router } = setup();
    const speeds = [40, 50, 60, 70, 80];
    const provider = a;
    const chat = provider.chat.bind(provider);
    let i = 0;
    provider.chat = async (req, o) => {
      provider.push({ content: '1 2 3' });
      const r = await chat(req, o);
      const n = i++;
      r.metrics = { ...r.metrics, firstTokenMs: 100 + n * 10, tokensPerSecond: speeds[n]!, totalMs: 1000 + n };
      return r;
    };
    const result = await router.benchmark({ providerId: 'a', model: 'coder:7b', options: { num_ctx: 2048 } }, { runs: 5 });
    expect(a.unloaded).toEqual(['coder:7b']); // unloaded first so the load is cold
    expect(result).toMatchObject({
      providerId: 'a', model: 'coder:7b', runs: 5, coldLoadMs: 1234, coldLoadNote: null,
      firstTokenMs: { p50: 120, p95: 138 }, tokensPerSecond: { p50: 60, p95: 78 },
    });
    expect(result.samples).toHaveLength(5);
    expect(provider.requests[0]!.options).toMatchObject({ temperature: 0, num_predict: 64, num_ctx: 2048 });
    router.dispose();
  });
});

import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { DEFAULT_POLICY_SETTINGS, DefaultPolicy, defineTool, fail, ToolRegistry, type ToolCallRecord } from './index';

const echo = defineTool({
  name: 'test.echo', family: 'test', version: '1.0.0', description: 'Echo', permissions: ['project.read'], readOnly: true,
  input: z.object({ text: z.string() }),
  handler: (i) => ({ text: i.text }),
});
const flash = defineTool({
  name: 'device.flash', family: 'device', version: '1.0.0', description: 'Flash firmware', permissions: ['flash', 'device.write'],
  input: z.object({ image: z.string() }),
  handler: () => ({ flashed: true }),
});
const net = defineTool({
  name: 'hub.fetch', family: 'hub', version: '1.0.0', description: 'Fetch', permissions: ['network'],
  input: z.object({}), handler: () => 'ok',
});
const slow = defineTool({
  name: 'test.slow', family: 'test', version: '1.0.0', description: 'Slow', permissions: [], timeoutMs: 30,
  input: z.object({}),
  handler: (_i, ctx) => new Promise((res, rej) => {
    const t = setTimeout(res, 2000);
    ctx.signal.addEventListener('abort', () => { clearTimeout(t); rej(new Error('aborted')); });
  }),
});

describe('ToolRegistry', () => {
  it('validates input and returns actionable machine-readable errors', async () => {
    const calls: ToolCallRecord[] = [];
    const r = new ToolRegistry({ onCall: (c) => calls.push(c) });
    r.register(echo);
    expect(await r.invoke('test.echo', { text: 'hi' }, { source: 'agent' })).toEqual({ ok: true, data: { text: 'hi' } });
    const bad = await r.invoke('test.echo', { text: 5 }, { source: 'agent' });
    expect(bad.ok).toBe(false);
    if (!bad.ok) { expect(bad.error.code).toBe('invalid_input'); expect(bad.error.retryable).toBe(true); }
    const unknown = await r.invoke('test.nope', {}, { source: 'agent' });
    expect(unknown.ok).toBe(false);
    if (!unknown.ok) { expect(unknown.error.code).toBe('unknown_tool'); expect(unknown.error.hint).toContain('test.echo'); }
    expect(calls).toHaveLength(3);
    expect(r.list()[0]!.inputSchema).toMatchObject({ type: 'object', properties: { text: { type: 'string' } } });
  });

  it('flashing always needs explicit approval, even for the user, and is refused without an operator', async () => {
    let asked = 0;
    const settings = { ...DEFAULT_POLICY_SETTINGS };
    const r = new ToolRegistry({ policy: new DefaultPolicy(() => settings) });
    r.register(flash);
    for (const source of ['user', 'agent'] as const) {
      const res = await r.invoke('device.flash', { image: 'a' }, { source });
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.error.code).toBe('not_approved');
    }
    r.configure({ requestApproval: async () => { asked++; return true; } });
    expect((await r.invoke('device.flash', { image: 'a' }, { source: 'user' })).ok).toBe(true);
    expect((await r.invoke('device.flash', { image: 'a' }, { source: 'user' })).ok).toBe(true);
    expect(asked).toBe(2); // approval is per flash, never cached
  });

  it('strict offline mode denies network tools for every caller', async () => {
    const settings = { ...DEFAULT_POLICY_SETTINGS, offline: true };
    const r = new ToolRegistry({ policy: new DefaultPolicy(() => settings), requestApproval: async () => true });
    r.register(net);
    for (const source of ['user', 'agent', 'extension'] as const) {
      const res = await r.invoke('hub.fetch', {}, { source });
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.error.code).toBe('denied');
    }
    settings.offline = false;
    expect((await r.invoke('hub.fetch', {}, { source: 'user' })).ok).toBe(true);
  });

  it('enforces timeouts and cancellation', async () => {
    const r = new ToolRegistry();
    r.register(slow);
    const t = await r.invoke('test.slow', {}, { source: 'system' });
    expect(t.ok).toBe(false);
    if (!t.ok) expect(t.error.code).toBe('timeout');
    const ac = new AbortController();
    r.register({ ...slow, name: 'test.slowTwo', timeoutMs: 5000 });
    const p = r.invoke('test.slowTwo', {}, { source: 'system', signal: ac.signal });
    ac.abort();
    const c = await p;
    expect(c.ok).toBe(false);
    if (!c.ok) expect(c.error.code).toBe('cancelled');
  });

  it('handler failures surface code + hint', async () => {
    const r = new ToolRegistry();
    r.register(defineTool({
      name: 'test.fail', family: 'test', version: '1.0.0', description: 'x', permissions: [], input: z.object({}),
      handler: () => fail('not_found', 'No such screen', { hint: 'Call screen.list' }),
    }));
    const res = await r.invoke('test.fail', {}, { source: 'agent' });
    expect(res).toEqual({ ok: false, error: { code: 'not_found', message: 'No such screen', hint: 'Call screen.list' } });
  });

  it('input-dependent permissions are enforced (loopback allowed, public host blocked offline)', async () => {
    const settings = { ...DEFAULT_POLICY_SETTINGS, offline: true };
    const r = new ToolRegistry({ policy: new DefaultPolicy(() => settings) });
    r.register(defineTool({
      name: 'agent.probe', family: 'agent', version: '1.0.0', description: 'Probe an endpoint', permissions: [],
      input: z.object({ url: z.string() }),
      permissionsFor: (i) => (/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(i.url) ? [] : ['network']),
      handler: (i) => ({ probed: i.url }),
    }));
    expect((await r.invoke('agent.probe', { url: 'http://127.0.0.1:11434' }, { source: 'agent' })).ok).toBe(true);
    const blocked = await r.invoke('agent.probe', { url: 'https://api.example.com' }, { source: 'agent' });
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.error.code).toBe('denied');
  });
});

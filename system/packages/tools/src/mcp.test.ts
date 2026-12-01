import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  DEFAULT_POLICY_SETTINGS, DefaultPolicy, defineTool, McpClient, McpServer, registerMcpTools, ToolRegistry, toMcpName, type McpTransport,
} from './index';

function makeRegistry(approve = false) {
  const settings = { ...DEFAULT_POLICY_SETTINGS };
  const r = new ToolRegistry({ policy: new DefaultPolicy(() => settings), requestApproval: async () => approve });
  r.registerAll([
    defineTool({ name: 'screen.list', family: 'screen', version: '1.0.0', description: 'List screens', readOnly: true, permissions: ['project.read'], input: z.object({ filter: z.string().optional() }), handler: (i) => ({ screens: ['main'], filter: i.filter ?? null }) }),
    defineTool({ name: 'screen.remove', family: 'screen', version: '1.0.0', description: 'Remove', permissions: ['project.write', 'destructive'], input: z.object({ id: z.string() }), handler: () => ({ removed: true }) }),
    defineTool({ name: 'device.flash', family: 'device', version: '1.0.0', description: 'Flash', permissions: ['flash'], input: z.object({}), handler: () => ({ flashed: true }) }),
    defineTool({ name: 'settings.setSecret', family: 'settings', version: '1.0.0', description: 'Secret', permissions: ['secrets'], input: z.object({}), handler: () => ({}) }),
  ]);
  return r;
}

/** Connects an McpClient directly to an McpServer in memory. */
function loopback(server: McpServer): McpTransport {
  let handler: (m: unknown) => void = () => undefined;
  return {
    send: async (m) => { const res = await server.handle(JSON.parse(JSON.stringify(m))); if (res) queueMicrotask(() => handler(res)); },
    onMessage: (h) => { handler = h; },
    close: () => undefined,
  };
}

describe('MCP server (FM1box tools exposed to an external client)', () => {
  it('speaks initialize / tools/list / tools/call and never exposes flash or secrets', async () => {
    const server = new McpServer(makeRegistry());
    const uninit = await server.handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
    expect(uninit!.error!.code).toBe(-32002);
    const init = await server.handle({ jsonrpc: '2.0', id: 2, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } });
    expect((init!.result as any).capabilities.tools).toBeDefined();
    expect(await server.handle({ jsonrpc: '2.0', method: 'notifications/initialized' })).toBeNull();
    const list = await server.handle({ jsonrpc: '2.0', id: 3, method: 'tools/list' });
    const names = (list!.result as any).tools.map((t: any) => t.name);
    expect(names).toContain('screen__list');
    expect(names).not.toContain(toMcpName('device.flash'));
    expect(names).not.toContain(toMcpName('settings.setSecret'));
    const call = await server.handle({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'screen__list', arguments: { filter: 'x' } } });
    expect((call!.result as any).isError).toBe(false);
    expect(JSON.parse((call!.result as any).content[0].text)).toEqual({ screens: ['main'], filter: 'x' });
    const hidden = await server.handle({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'device__flash', arguments: {} } });
    expect(hidden!.error!.code).toBe(-32602);
  });

  it('runs calls as "extension": destructive tools need operator approval and are refused without it', async () => {
    const denied = new McpServer(makeRegistry(false));
    await denied.handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
    const r1 = await denied.handle({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'screen__remove', arguments: { id: 'a' } } });
    expect((r1!.result as any).isError).toBe(true);
    expect((r1!.result as any).structuredContent.error.code).toBe('not_approved');
    const approved = new McpServer(makeRegistry(true));
    await approved.handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
    const r2 = await approved.handle({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'screen__remove', arguments: { id: 'a' } } });
    expect((r2!.result as any).isError).toBe(false);
  });

  it('rejects malformed JSON-RPC and bad params without throwing', async () => {
    const server = new McpServer(makeRegistry());
    expect((await server.handle('garbage'))!.error!.code).toBe(-32600);
    expect((await server.handle({ jsonrpc: '1.0', id: 1, method: 'x' }))!.error!.code).toBe(-32600);
    await server.handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
    expect((await server.handle({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { nope: 1 } }))!.error!.code).toBe(-32602);
    expect((await server.handle({ jsonrpc: '2.0', id: 3, method: 'does/notExist' }))!.error!.code).toBe(-32601);
    const badArgs = await server.handle({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'screen__list', arguments: { filter: 5 } } });
    expect((badArgs!.result as any).structuredContent.error.code).toBe('invalid_input');
  });
});

describe('MCP client (external extension tools loaded into the registry)', () => {
  it('registers remote tools under the extension origin with declared permissions, and results are marked untrusted', async () => {
    // The "extension" here is another FM1box registry behind an MCP server.
    const remote = new ToolRegistry();
    remote.register(defineTool({ name: 'wave.generate', family: 'wave', version: '1.0.0', description: 'Generate a wavetable', permissions: [], input: z.object({ size: z.number() }), handler: (i) => ({ samples: i.size }) }));
    remote.register(defineTool({ name: 'wave.fail', family: 'wave', version: '1.0.0', description: 'Always fails', permissions: [], input: z.object({}), handler: () => { throw new Error('boom'); } }));
    const client = new McpClient(loopback(new McpServer(remote)), 2000);
    await client.initialize();

    const settings = { ...DEFAULT_POLICY_SETTINGS, extensionGrants: ['project.read'] as any };
    let asked = 0;
    const local = new ToolRegistry({ policy: new DefaultPolicy(() => settings), requestApproval: async () => { asked++; return true; } });
    const names = await registerMcpTools(local, client, { id: 'wave-tools', version: '0.1.0', permissions: ['exec'], timeoutMs: 2000 });
    expect(names.sort()).toEqual(['waveTools.waveFail', 'waveTools.waveGenerate']);
    const manifest = local.list().find((t) => t.name === 'waveTools.waveGenerate')!;
    expect(manifest.origin).toBe('mcp:wave-tools');
    expect(manifest.permissions).toContain('exec');

    // The agent may not run an extension tool silently: "exec" is granted to the agent by default, so
    // this passes policy, and the result is tagged untrusted.
    const ok = await local.invoke<any>('waveTools.waveGenerate', { size: 64 }, { source: 'agent' });
    expect(ok.ok).toBe(true);
    if (ok.ok) { expect(ok.data.untrusted).toBe(true); expect(ok.data.structured).toEqual({ samples: 64 }); }

    const failed = await local.invoke('waveTools.waveFail', {}, { source: 'agent' });
    expect(failed.ok).toBe(false);
    if (!failed.ok) expect(failed.error.code).toBe('extension_tool_error');

    // Re-registering replaces the origin's tools instead of duplicating; unregister removes them.
    await registerMcpTools(local, client, { id: 'wave-tools', version: '0.1.1', permissions: ['exec', 'network'], timeoutMs: 2000 });
    expect(local.list().filter((t) => t.origin === 'mcp:wave-tools')).toHaveLength(2);
    settings.offline = true; // an extension that declared network access is blocked in strict offline mode
    const offline = await local.invoke('waveTools.waveGenerate', { size: 1 }, { source: 'agent' });
    expect(offline.ok).toBe(false);
    if (!offline.ok) expect(offline.error.code).toBe('denied');
    local.unregisterOrigin('mcp:wave-tools');
    expect(local.has('waveTools.waveGenerate')).toBe(false);
    expect(asked).toBe(0);
    client.close();
  });

  it('times out unresponsive servers and ignores invalid tool entries', async () => {
    let handler: (m: unknown) => void = () => undefined;
    const silent: McpTransport = {
      send: (m) => {
        if (m.method === 'initialize') queueMicrotask(() => handler({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: '2025-06-18', serverInfo: { name: 's' } } }));
        if (m.method === 'tools/list') queueMicrotask(() => handler({ jsonrpc: '2.0', id: m.id, result: { tools: [{ name: 'ok_tool' }, { name: 'bad name with spaces' }, 42, { name: '../../etc' }] } }));
        // tools/call: never answers
      },
      onMessage: (h) => { handler = h; },
      close: () => undefined,
    };
    const client = new McpClient(silent, 50);
    await client.initialize();
    expect((await client.listTools()).map((t) => t.name)).toEqual(['ok_tool']);
    await expect(client.callTool('ok_tool', {})).rejects.toMatchObject({ code: 'timeout' });
    const incompatible = new McpClient({ send: (m) => { if (m.method === 'initialize') queueMicrotask(() => handler2({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: '1999-01-01' } })); }, onMessage: (h) => { handler2 = h; }, close: () => undefined }, 50);
    await expect(incompatible.initialize()).rejects.toMatchObject({ code: 'incompatible' });
  });
});
let handler2: (m: unknown) => void = () => undefined;

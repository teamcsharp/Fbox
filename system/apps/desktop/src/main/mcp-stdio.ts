/**
 * `fbox --mcp`: serve fBox's tools to an external MCP client (Claude Code, other agents) over stdio
 * (JSON-RPC 2.0, one message per line). Calls run with source "extension", so the policy applies:
 * flash and secrets are never exposed, destructive / network / device-write tools need the operator's
 * approval in the app window, and strict offline is honoured. Logs go to stderr; stdout carries only MCP.
 */
import { app } from 'electron';
import { McpServer, type ToolRegistry } from '@fm1box/tools';

/** True when fBox was started as an MCP server. */
export function mcpStdioRequested(argv: string[] = process.argv): boolean {
  return argv.includes('--mcp');
}

/** Attach the MCP server to stdin/stdout. The app keeps running until stdin closes. */
export function startMcpStdio(registry: ToolRegistry): void {
  const server = new McpServer(registry, {
    name: 'fbox',
    version: app.getVersion(),
    instructions: 'fBox: local AI firmware studio for the M-VAVE FM-1. Tool names are family__verb (e.g. screen__addWidget). Calls run as an extension: destructive, network and device-write tools ask the operator in the fBox window; flashing and secrets are not available over MCP. See docs/mcp-reference.md.',
  });
  let buffer = '';
  const pending = new Set<Promise<void>>();
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk: string) => {
    buffer += chunk;
    let nl: number;
    while ((nl = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (!line) continue;
      let msg: unknown;
      try { msg = JSON.parse(line); } catch { process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }) + '\n'); continue; }
      void server.handle(msg).then((res) => { if (res) process.stdout.write(JSON.stringify(res) + '\n'); });
    }
  });
  // Answer everything that was asked before quitting when the client closes stdin.
  process.stdin.on('end', () => { void Promise.allSettled([...pending]).then(() => app.quit()); });
  process.stderr.write(`fbox MCP server ready (${registry.list().length} tools registered)\n`);
}

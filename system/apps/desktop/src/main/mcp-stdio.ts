/**
 * `fbox --mcp`: serve fBox's tools to an external MCP client (Claude Code, other agents) over stdio
 * (JSON-RPC 2.0, one message per line). Calls run with source "extension", so the policy applies:
 * flash and secrets are never exposed, destructive / network / device-write tools need the operator's
 * approval in the app window, and strict offline is honoured. Logs go to stderr; stdout carries only MCP.
 */
import { app } from 'electron';
import { McpServer, type ToolRegistry } from '@fm1box/tools';
import { serveMcpStream } from './mcp-stream';
import { createConnection } from 'node:net';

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
  const failed = (error: Error) => { process.stderr.write(`fbox MCP transport failed: ${error.message}\n`); app.exit(1); };
  if (process.env.FM1BOX_MCP_PIPE && process.env.FM1BOX_MCP_TOKEN) {
    const socket = createConnection({ path: process.env.FM1BOX_MCP_PIPE, allowHalfOpen: true });
    socket.once('error', failed);
    socket.once('connect', () => {
      socket.write(process.env.FM1BOX_MCP_TOKEN + '\n');
      void serveMcpStream((message) => server.handle(message), socket, socket, `fbox-eof:${process.env.FM1BOX_MCP_TOKEN}`).then(
        () => socket.end(() => app.quit()), failed,
      );
    });
  } else {
    void serveMcpStream((message) => server.handle(message), process.stdin, process.stdout).then(() => app.quit(), failed);
  }
  process.stderr.write(`fbox MCP server ready (${registry.list().length} tools registered)\n`);
}

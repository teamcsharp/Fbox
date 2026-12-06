// Node stdio entry for MCP clients. Electron on Windows cannot reliably receive redirected stdin.
// Usage: node mcp-launcher.mjs <path-to-fbox.exe>
// Source checkout: node system/scripts/mcp-launcher.mjs (build the desktop app first).
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const token = randomBytes(32).toString('hex');
const directory = process.platform === 'win32' ? null : mkdtempSync(join(tmpdir(), 'fbox-mcp-'));
const endpoint = directory ? join(directory, 'rpc.sock') : `\\\\.\\pipe\\fbox-mcp-${process.pid}-${token}`;
const desktop = resolve(import.meta.dirname, '../apps/desktop');
const executable = process.argv[2] || createRequire(join(desktop, 'package.json'))('electron');
const args = process.argv[2] ? ['--mcp'] : [join(desktop, process.env.FM1BOX_OUT || 'out', 'main/index.js'), '--mcp'];
const env = { ...process.env, FM1BOX_MCP_PIPE: endpoint, FM1BOX_MCP_TOKEN: token, ELECTRON_NO_ATTACH_CONSOLE: '1' };
delete env.ELECTRON_RUN_AS_NODE;
let child;
let connection;
let finished = false;
const finish = (code, error) => {
  if (finished) return;
  finished = true;
  clearTimeout(timer);
  if (error) process.stderr.write(`fBox MCP: ${error.message}\n`);
  process.stdin.unpipe();
  process.stdin.pause();
  connection?.destroy();
  server.close();
  if (child && child.exitCode === null) child.kill();
  if (directory) rmSync(directory, { recursive: true, force: true });
  process.exitCode = code;
};
const server = createServer({ allowHalfOpen: true }, (socket) => {
  let greeting = '';
  const authenticate = (chunk) => {
    greeting += chunk.toString('utf8');
    if (greeting.length > 256 || (greeting.includes('\n') && greeting !== token + '\n')) { socket.destroy(); return; }
    if (!greeting.includes('\n')) return;
    socket.off('data', authenticate);
    if (connection) { socket.destroy(); return; }
    connection = socket;
    clearTimeout(timer);
    server.close();
    socket.pipe(process.stdout, { end: false });
    socket.on('end', () => { /* Wait for the app's normal exit, after all replies have been relayed. */ });
    process.stdin.once('end', () => socket.write(`\nfbox-eof:${token}\n`));
    process.stdin.pipe(socket, { end: false });
  };
  socket.on('data', authenticate);
  socket.on('error', (error) => { if (socket === connection) finish(1, error); });
});
const timer = setTimeout(() => finish(1, new Error('Application did not connect within 60 seconds.')), 60_000);
server.on('error', (error) => finish(1, error));
process.stdin.on('error', (error) => finish(1, error));
process.stdout.on('error', (error) => finish(1, error));
process.on('SIGTERM', () => finish(0));
process.on('SIGINT', () => finish(0));
server.listen(endpoint, () => {
  child = spawn(executable, args, { env, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
  child.stderr.pipe(process.stderr, { end: false });
  child.on('error', (error) => finish(1, error));
  child.on('close', (code) => {
    // A write callback ensures the relay's last response reaches the MCP client before exit.
    process.stdout.write('', () => finish(code ?? 1));
  });
});

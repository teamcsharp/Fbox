// Read-only process test: real Electron stdin/stdout, initialize/list/ping, then immediate EOF.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';

const system = resolve(import.meta.dirname, '..');
const temporary = mkdtempSync(join(tmpdir(), 'fbox-mcp-test-'));
const env = { ...process.env, FM1BOX_USER_DATA: join(temporary, 'data'), FM1BOX_WORKSPACE: join(temporary, 'workspace'), FM1BOX_E2E: '1', FM1BOX_ALLOW_MULTI: '1', FM1BOX_SKIP_SETUP: '1' };
env.ELECTRON_NO_ATTACH_CONSOLE = '1';
delete env.ELECTRON_RUN_AS_NODE;
const binary = process.execPath;
const args = [join(system, 'scripts/mcp-launcher.mjs'), ...(process.argv[2] ? [process.argv[2]] : [])];
const child = spawn(binary, args, { env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
let stdout = '', stderr = '';
child.stdout.setEncoding('utf8').on('data', (chunk) => { stdout += chunk; });
child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk; });
const timer = setTimeout(() => { child.kill(); }, 60_000);
try {
  const result = new Promise((resolveDone, reject) => {
    child.on('error', reject);
    child.on('close', (code) => resolveDone(code));
    child.stdin.on('error', reject);
  });
  child.stdin.end([
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'fbox-smoke', version: '1' } } },
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    { jsonrpc: '2.0', id: 2, method: 'tools/list' },
    { jsonrpc: '2.0', id: 3, method: 'ping' },
  ].map((message) => JSON.stringify(message)).join('\n')); // final request deliberately has no newline
  const code = await result;
  assert.equal(code, 0, stderr);
  assert.ok(stdout.trim(), `MCP produced no stdout. stderr: ${stderr}`);
  const responses = stdout.trim().split('\n').map((line) => JSON.parse(line));
  assert.deepEqual(responses.map((r) => r.id).sort(), [1, 2, 3]);
  const list = responses.find((r) => r.id === 2).result.tools;
  assert.ok(list.length > 100);
  assert.ok(!list.some((t) => t.name === 'device__flash'));
  const evidence = { at: new Date().toISOString(), status: 'PASS', platform: process.platform, transport: 'node-stdio-to-private-pipe', packaged: !!process.argv[2], responses: responses.map((r) => r.id), tools: list.length, trailingNewline: false };
  writeFileSync(join(system, 'tests/results', process.argv[2] ? 'mcp-stdio-packaged.json' : 'mcp-stdio.json'), JSON.stringify(evidence, null, 2));
  console.log(JSON.stringify(evidence));
} finally {
  clearTimeout(timer);
  if (child.exitCode === null) child.kill();
  rmSync(temporary, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}

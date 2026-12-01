// Developer aid: launch the built app headlessly and print registered tools (optionally filtered by family prefix).
// Usage: node scripts/dump-tools.mjs [familyPrefix ...]
import { _electron as electron } from 'playwright';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const systemDir = resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
const desktopDir = join(systemDir, 'apps/desktop');
const userData = mkdtempSync(join(tmpdir(), 'fm1box-dump-'));
const app = await electron.launch({
  args: [join(desktopDir, process.env.FM1BOX_OUT || 'out', 'main/index.js')], cwd: desktopDir,
  env: { ...process.env, FM1BOX_USER_DATA: userData, FM1BOX_WORKSPACE: join(userData, 'ws'), FM1BOX_ALLOW_MULTI: '1', FM1BOX_E2E: '1', FM1BOX_SKIP_SETUP: '1' },
});
const page = await app.firstWindow();
await page.waitForFunction(() => !!window.fm1box);
const tools = await page.evaluate(() => window.fm1box.listTools());
const filters = process.argv.slice(2);
const families = {};
for (const t of tools) (families[t.family] ??= []).push(t);
console.log(`${tools.length} tools in ${Object.keys(families).length} families: ${Object.entries(families).map(([f, ts]) => `${f}(${ts.length})`).join(' ')}`);
for (const t of tools) {
  if (!filters.some((f) => t.name.startsWith(f))) continue;
  const props = t.inputSchema?.properties ?? {};
  const req = new Set(t.inputSchema?.required ?? []);
  const sig = Object.entries(props).map(([k, v]) => `${k}${req.has(k) ? '' : '?'}:${v.type ?? (v.enum ? v.enum.join('|') : v.anyOf ? 'any' : '?')}`).join(', ');
  console.log(`${t.name}(${sig}) [${t.permissions.join(',')}] — ${t.description.slice(0, 90)}`);
}
await app.close();
try { rmSync(userData, { recursive: true, force: true }); } catch { /* ignore */ }

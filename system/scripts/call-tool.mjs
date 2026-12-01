// Developer aid: launch the built app headlessly and invoke tools as the operator, printing compact results.
// Usage: node scripts/call-tool.mjs <tool> '<json input>' [<tool> '<json>' ...]      (env MAXLEN=chars per result)
import { _electron as electron } from 'playwright';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const systemDir = resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
const desktopDir = join(systemDir, 'apps/desktop');
const userData = process.env.FM1BOX_USER_DATA ?? mkdtempSync(join(tmpdir(), 'fm1box-call-'));
const max = Number(process.env.MAXLEN ?? 1500);
const app = await electron.launch({
  args: [join(desktopDir, process.env.FM1BOX_OUT || 'out', 'main/index.js')], cwd: desktopDir,
  env: { ...process.env, FM1BOX_USER_DATA: userData, FM1BOX_WORKSPACE: join(userData, 'ws'), FM1BOX_ALLOW_MULTI: '1', FM1BOX_E2E: '1', FM1BOX_SKIP_SETUP: '1' },
});
const page = await app.firstWindow();
await page.waitForFunction(() => !!window.fm1box);
const args = process.argv.slice(2);
for (let i = 0; i < args.length; i += 2) {
  const name = args[i];
  const input = args[i + 1] ? JSON.parse(args[i + 1]) : {};
  const t0 = Date.now();
  const r = await page.evaluate(([n, inp]) => window.fm1box.invokeTool(n, inp), [name, input]);
  const text = JSON.stringify(r);
  console.log(`\n### ${name} ${JSON.stringify(input)} (${Date.now() - t0} ms, ${text.length} chars)\n${text.length > max ? text.slice(0, max) + ' …' : text}`);
}
await app.close();
if (!process.env.FM1BOX_USER_DATA) { try { rmSync(userData, { recursive: true, force: true }); } catch { /* ignore */ } }

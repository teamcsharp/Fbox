// End-to-end test runner: launches the built Electron app with Playwright and runs tests/e2e/*.e2e.mjs.
// Usage: node scripts/e2e.mjs [filter]     (run `pnpm build` first)
// Results: tests/results/e2e-results.json (machine-readable), screenshots in tests/results/screenshots/.
import { _electron as electron } from 'playwright';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const systemDir = resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
const desktopDir = join(systemDir, 'apps/desktop');
const resultsDir = join(systemDir, 'tests/results');
const shotsDir = join(resultsDir, 'screenshots');
mkdirSync(shotsDir, { recursive: true });

const filter = process.argv[2];
const files = readdirSync(join(systemDir, 'tests/e2e')).filter((f) => f.endsWith('.e2e.mjs') && (!filter || f.includes(filter))).sort();
const results = [];
let failed = 0;

/** Launch an isolated app instance (fresh user data + workspace unless dirs are passed in to test restart/resume). */
export async function launchApp(opts = {}) {
  const userData = opts.userData ?? mkdtempSync(join(tmpdir(), 'fm1box-e2e-data-'));
  const workspace = opts.workspace ?? mkdtempSync(join(tmpdir(), 'fm1box-e2e-ws-'));
  const app = await electron.launch({
    executablePath: process.env.FM1BOX_TEST_EXE || undefined,
    args: process.env.FM1BOX_TEST_EXE ? [] : [join(desktopDir, process.env.FM1BOX_OUT || 'out', 'main/index.js')],
    cwd: desktopDir,
    env: { ...process.env, FM1BOX_USER_DATA: userData, FM1BOX_WORKSPACE: workspace, FM1BOX_ALLOW_MULTI: '1', FM1BOX_E2E: '1', FM1BOX_SKIP_SETUP: '1', ...(opts.env ?? {}) },
    timeout: 60_000,
  });
  const page = await app.firstWindow();
  await page.waitForFunction(() => !!window.fm1box, null, { timeout: 30_000 });
  const tool = (name, input) => page.evaluate(([n, i]) => window.fm1box.invokeTool(n, i), [name, input]);
  const cleanup = async () => {
    await app.close().catch(() => undefined);
    if (!opts.keep) for (const d of [userData, workspace]) { try { rmSync(d, { recursive: true, force: true }); } catch { /* ignore */ } }
  };
  return { app, page, tool, userData, workspace, cleanup, shot: (name) => page.screenshot({ path: join(shotsDir, `${name}.png`) }) };
}

for (const file of files) {
  const mod = await import(pathToFileURL(join(systemDir, 'tests/e2e', file)).href);
  for (const [name, fn] of Object.entries(mod.tests ?? {})) {
    const started = Date.now();
    const record = { file, name, status: 'PASS', durationMs: 0, metrics: {}, error: null };
    try {
      const out = await fn({ launchApp, systemDir, resultsDir });
      if (out && typeof out === 'object') {
        if (out.status) record.status = out.status; // tests may report BLOCKED / SKIPPED with a reason
        if (out.reason) record.reason = out.reason;
        if (out.metrics) record.metrics = out.metrics;
      }
    } catch (err) {
      record.status = 'FAIL';
      record.error = String(err?.stack ?? err);
      failed++;
    }
    record.durationMs = Date.now() - started;
    results.push(record);
    console.log(`${record.status.padEnd(7)} ${file} › ${name} (${record.durationMs} ms)${record.error ? `\n${record.error}` : ''}${record.reason ? ` — ${record.reason}` : ''}`);
  }
}

// A filtered run writes its own results file so it never overwrites the record of the full suite.
const resultsName = filter ? `e2e-results-${filter.replace(/[^a-zA-Z0-9_-]+/g, '') || 'filtered'}.json` : 'e2e-results.json';
writeFileSync(join(resultsDir, resultsName), JSON.stringify({ ranAt: new Date().toISOString(), platform: process.platform, arch: process.arch, results }, null, 2));
console.log(`\n${results.length - failed}/${results.length} passed → tests/results/${resultsName}`);
process.exit(failed ? 1 : 0);

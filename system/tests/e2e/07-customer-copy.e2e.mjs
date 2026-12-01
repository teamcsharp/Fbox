// OP-9: File > Export customer copy… — a clean, deployable zip with no private data.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { join, resolve } from 'node:path';
import { strFromU8, unzipSync } from 'fflate';

const sha = (buf) => createHash('sha256').update(buf).digest('hex');
const artifact = resolve(process.cwd(), 'distribution/artifacts/fbox.exe');

export const tests = {
  async 'customer copy: plan is honest about platforms; the zip holds app + docs + manifest and nothing private'({ launchApp }) {
    if (!existsSync(artifact)) return { status: 'BLOCKED', reason: 'no Windows portable build at system/distribution/artifacts/fbox.exe (run the packaging step first)' };
    const a = await launchApp();
    try {
      // a project with private-looking content that must not leak unless selected, and never its private parts
      const created = await a.tool('project.create', { name: 'Demo Synth' });
      assert.equal(created.ok, true);
      const plan = await a.tool('app.customerCopy.plan', {});
      assert.equal(plan.ok, true, JSON.stringify(plan).slice(0, 300));
      assert.ok(plan.data.platforms.included.some((p) => p.platform === 'win-x64'), 'the Windows build is offered');
      for (const p of plan.data.platforms.unavailable) assert.ok(p.reason.length > 10, `${p.platform}: a reason is given for being unavailable`);
      const included = new Set(plan.data.platforms.included.map((p) => p.platform));
      for (const p of plan.data.platforms.unavailable) assert.ok(!included.has(p.platform));
      assert.ok(plan.data.excluded.length >= 6, 'the exclusions are listed');
      assert.ok(plan.data.docs >= 2, 'documentation is bundled');

      const outside = await a.tool('app.customerCopy.export', { outPath: join(a.userData, 'elsewhere.zip') });
      assert.equal(outside.ok, false);
      assert.equal(outside.error.code, 'path_not_allowed');

      const t0 = Date.now();
      const exp = await a.tool('app.customerCopy.export', { projects: [created.data.path] });
      const exportMs = Date.now() - t0;
      assert.equal(exp.ok, true, JSON.stringify(exp).slice(0, 400));
      assert.ok(existsSync(exp.data.path) && exp.data.path.endsWith('.zip'));
      assert.ok(!existsSync(`${exp.data.path}.part`), 'no partial file is left behind');
      const zipBytes = readFileSync(exp.data.path);
      assert.equal(sha(zipBytes), exp.data.sha256, 'reported SHA-256 matches the file');

      // read everything except the large application payload
      const small = unzipSync(new Uint8Array(zipBytes), { filter: (f) => !/fbox\.exe$|\.tar\.gz$/.test(f.name) });
      const names = Object.keys(small).sort();
      for (const required of ['README.txt', 'manifest.json', 'docs/setup.md', 'docs/licenses.md', 'docs/third-party/fm1-emu-LICENSE.txt']) assert.ok(names.includes(required), `${required} is in the zip (${names.join(', ')})`);
      assert.ok(names.some((n) => n.startsWith('projects/') && n.endsWith('.fm1box')), 'the selected project travels as a .fm1box archive');
      const manifest = JSON.parse(strFromU8(small['manifest.json']));
      assert.equal(manifest.kind, 'customer-copy');
      const exeEntry = manifest.files.find((f) => f.path === 'fbox.exe');
      assert.ok(exeEntry, 'the application is listed in the manifest');
      assert.equal(exeEntry.bytes, statSync(artifact).size);
      assert.equal(exeEntry.sha256, sha(readFileSync(artifact)), 'the packed application is byte-identical to the build');
      for (const f of manifest.files) if (small[f.path]) assert.equal(sha(small[f.path]), f.sha256, `${f.path} matches its manifest hash`);

      // nothing private: user name, home directory, machine name, private addresses, settings, secrets, logs
      const markers = [userInfo().username, homedir(), homedir().replaceAll('\\', '/'), process.env.COMPUTERNAME].filter((m) => m && m.length >= 3);
      for (const [name, data] of Object.entries(small)) {
        if (!/\.(txt|json|md)$/.test(name)) continue;
        const text = strFromU8(data).toLowerCase();
        for (const m of markers) assert.ok(!text.includes(m.toLowerCase()), `${name} must not contain "${m}"`);
        assert.ok(!/\b(10\.\d+|192\.168|172\.(1[6-9]|2\d|3[01]))\.\d+\.\d+\b/.test(text), `${name} must not contain a private network address`);
      }
      for (const n of names) assert.ok(!/settings\.json|secrets|\.log$|net-audit|backups\//i.test(n), `${n} must not be in a customer copy`);
      const verify = await a.tool('app.customerCopy.verify', { path: exp.data.path });
      assert.equal(verify.data.sha256, exp.data.sha256);
      return { metrics: { zipBytes: zipBytes.length, files: manifest.files.length, exportMs, platforms: exp.data.platforms, notIncluded: exp.data.platformsNotIncluded } };
    } finally { await a.cleanup(); }
  },

  async 'customer copy: File menu opens the dialog, shows inclusions and exclusions, exports with progress'({ launchApp }) {
    if (!existsSync(artifact)) return { status: 'BLOCKED', reason: 'no Windows portable build at system/distribution/artifacts/fbox.exe' };
    const a = await launchApp();
    const errors = [];
    a.page.on('pageerror', (e) => errors.push(String(e)));
    try {
      await a.tool('project.create', { name: 'Menu Path' });
      await a.page.getByRole('button', { name: 'File', exact: true }).or(a.page.locator('.fm-menubar >> text=File')).first().click();
      await a.page.getByText('Export customer copy…', { exact: true }).click();
      await a.page.waitForSelector('[data-testid="customer-copy"]');
      await a.page.waitForSelector('[data-platform-included="win-x64"]');
      const text = await a.page.textContent('[data-testid="customer-copy"]');
      assert.match(text, /Never included/);
      assert.match(text, /credentials/i);
      assert.match(text, /Device backups/i);
      assert.ok((await a.page.locator('[data-platform-unavailable]').count()) >= 1, 'platforms without a build are shown as not available');
      await a.shot('customer-copy-dialog');
      await a.page.getByRole('button', { name: 'Export to workspace' }).click();
      await a.page.waitForSelector('[data-testid="customer-copy-result"]', { timeout: 120000 });
      const result = await a.page.textContent('[data-testid="customer-copy-result"]');
      assert.match(result, /SHA-256 [a-f0-9]{64}/);
      await a.shot('customer-copy-exported');
      assert.deepEqual(errors, []);
    } finally { await a.cleanup(); }
  },
};

// G1 foundation: launch, secure IPC, renderer sandbox, project persistence across restart.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const tests = {
  async 'app launches and exposes only the narrow bridge'({ launchApp }) {
    const t0 = Date.now();
    const a = await launchApp();
    const launchMs = Date.now() - t0;
    try {
      const probe = await a.page.evaluate(() => ({
        bridgeKeys: Object.keys(window.fm1box).sort(),
        hasRequire: typeof window.require !== 'undefined',
        hasProcess: typeof window.process !== 'undefined',
        hasIpc: typeof window.ipcRenderer !== 'undefined',
        origin: location.origin,
        isolated: window.crossOriginIsolated,
      }));
      assert.deepEqual(probe.bridgeKeys, ['appVersion', 'arch', 'cancelTool', 'invokeTool', 'listTools', 'on', 'platform', 'respondApproval']);
      assert.equal(probe.hasRequire, false, 'renderer must not have require');
      assert.equal(probe.hasProcess, false, 'renderer must not have process');
      assert.equal(probe.hasIpc, false);
      assert.equal(probe.origin, 'fm1box://app');
      const info = await a.tool('app.info', {});
      assert.equal(info.ok, true);
      const prefs = await a.app.evaluate(({ BrowserWindow }) => {
        const wc = BrowserWindow.getAllWindows()[0].webContents;
        const p = wc.getLastWebPreferences();
        return { contextIsolation: p.contextIsolation, sandbox: p.sandbox, nodeIntegration: p.nodeIntegration, webSecurity: p.webSecurity };
      });
      assert.deepEqual(prefs, { contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true });
      return { metrics: { launchToBridgeMs: launchMs, electron: info.data.electron, crossOriginIsolated: probe.isolated } };
    } finally { await a.cleanup(); }
  },

  async 'renderer cannot reach the network, navigate away or open windows'({ launchApp }) {
    const a = await launchApp();
    try {
      const r = await a.page.evaluate(async () => {
        const out = {};
        try { await fetch('https://example.com/'); out.fetch = 'allowed'; } catch (e) { out.fetch = 'blocked'; }
        try { await fetch('http://127.0.0.1:11434/api/version'); out.loopback = 'allowed'; } catch (e) { out.loopback = 'blocked'; }
        out.opened = window.open('https://example.com/') === null ? 'blocked' : 'allowed';
        // String-eval scheduled from page context (the test driver's own evaluate call is CSP-exempt).
        setTimeout('window.__evalRan = true', 0);
        const s = document.createElement('script'); s.textContent = 'window.__inlineRan = true'; document.head.appendChild(s);
        await new Promise((res) => setTimeout(res, 150));
        out.eval = window.__evalRan ? 'allowed' : 'blocked';
        out.inlineScript = window.__inlineRan ? 'allowed' : 'blocked';
        out.csp = (await fetch('/index.html')).headers.get('content-security-policy') ?? '';
        return out;
      });
      assert.match(r.csp, /default-src 'self'/);
      assert.ok(!/unsafe-eval'/.test(r.csp.replace("'wasm-unsafe-eval'", '')), 'CSP must not allow unsafe-eval');
      delete r.csp;
      assert.deepEqual(r, { fetch: 'blocked', loopback: 'blocked', opened: 'blocked', eval: 'blocked', inlineScript: 'blocked' });
      await a.page.evaluate(() => { location.href = 'https://example.com/'; }).catch(() => undefined);
      await a.page.waitForTimeout(500);
      assert.ok(a.page.url().startsWith('fm1box://app/'), `navigation away must be blocked (now at ${a.page.url()})`);
      assert.equal(await a.page.evaluate(() => typeof window.fm1box), 'object');
    } finally { await a.cleanup(); }
  },

  async 'malformed and unknown tool calls return structured errors'({ launchApp }) {
    const a = await launchApp();
    try {
      const unknown = await a.tool('nope.nothing', {});
      assert.equal(unknown.ok, false); assert.equal(unknown.error.code, 'unknown_tool');
      const bad = await a.tool('project.create', { name: 42 });
      assert.equal(bad.error.code, 'invalid_input');
      const noProject = await a.tool('project.undo', {});
      assert.equal(noProject.error.code, 'no_project');
      const invalid = await a.page.evaluate(() => window.fm1box.invokeTool({ evil: true }, {}));
      assert.equal(invalid.ok, false);
    } finally { await a.cleanup(); }
  },

  async 'project is created, edited, undone, autosaved and restored after restart'({ launchApp }) {
    const a = await launchApp({ keep: true });
    let dir;
    try {
      const created = await a.tool('project.create', { name: 'E2E Synth' });
      assert.equal(created.ok, true, JSON.stringify(created));
      dir = created.data.path;
      const screen = { id: 's_main', name: 'Main', kind: 'screen', background: '#000000', widgets: [] };
      const add = await a.tool('project.apply', { command: { label: 'Add screen', ops: [
        { op: 'set', path: ['screens', 's_main'], value: screen },
        { op: 'insert', path: ['screenOrder'], index: 0, value: 's_main' },
      ] } });
      assert.equal(add.ok, true, JSON.stringify(add));
      const rename = await a.tool('project.apply', { command: { label: 'Rename', ops: [{ op: 'set', path: ['name'], value: 'Renamed' }] } });
      assert.equal(rename.ok, true);
      const rejected = await a.tool('project.apply', { command: { label: 'Bad', ops: [{ op: 'set', path: ['name'], value: 5 }] } });
      assert.equal(rejected.error.code, 'invalid_change');
      const undo = await a.tool('project.undo', {});
      assert.equal(undo.data.undone, true);
      const got = await a.tool('project.get', {});
      assert.equal(got.data.project.name, 'E2E Synth');
      assert.equal(got.data.project.screens.s_main.name, 'Main');
      await a.tool('project.save', {});
      assert.ok(existsSync(join(dir, 'project.fm1box.json')));
      assert.equal(JSON.parse(readFileSync(join(dir, 'project.fm1box.json'), 'utf8')).screens.s_main.name, 'Main');
    } finally { await a.app.close(); }
    // restart with the same data + workspace: the project must be listed and reopen intact
    const b = await launchApp({ userData: a.userData, workspace: a.workspace });
    try {
      const list = await b.tool('project.list', {});
      assert.equal(list.data.projects.length, 1);
      const opened = await b.tool('project.open', { path: list.data.projects[0].path });
      assert.equal(opened.ok, true);
      const got = await b.tool('project.get', {});
      assert.equal(got.data.project.screens.s_main.name, 'Main');
      assert.ok(existsSync(join(dir, '.fm1box', 'history.jsonl')));
    } finally { await b.cleanup(); }
  },
};

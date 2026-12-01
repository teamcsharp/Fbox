// Security negatives: frames other than the app's own top frame get no bridge and cannot invoke tools,
// the renderer-service reply channel cannot be spoofed, and strict offline denies network-permission tools.
import assert from 'node:assert/strict';

const waitForShell = (page) => page.waitForSelector('.fm-app[data-ready="true"]');

export const tests = {
  async 'frames other than the app top frame have no bridge; IPC from a sub-frame is rejected; data: navigation is blocked'({ launchApp }) {
    const a = await launchApp();
    const { page } = a;
    try {
      await waitForShell(page);
      const probe = await page.evaluate(async () => {
        const out = {};
        const wait = (ms) => new Promise((res) => setTimeout(res, ms));
        // 1) about:blank child frame: same origin as the app, but the preload never runs in sub-frames
        const blank = document.createElement('iframe');
        blank.id = 'neg-blank';
        blank.src = 'about:blank';
        document.body.appendChild(blank);
        await wait(150);
        out.blankBridge = typeof blank.contentWindow?.fm1box;
        out.blankRequire = typeof blank.contentWindow?.require;
        // 2) data: frame that tries to report a bridge to its parent — the CSP refuses to load it at all
        const message = new Promise((res) => {
          window.addEventListener('message', (e) => res(e.data), { once: true });
          setTimeout(() => res('no message'), 700);
        });
        const data = document.createElement('iframe');
        data.id = 'neg-data';
        data.src = 'data:text/html,<script>parent.postMessage({ bridge: typeof window.fm1box }, "*")</script>';
        document.body.appendChild(data);
        out.dataFrameMessage = await message;
        // 3) sandboxed srcdoc frame (opaque origin) with an inline script
        const sandboxed = document.createElement('iframe');
        sandboxed.id = 'neg-sandbox';
        sandboxed.setAttribute('sandbox', 'allow-scripts');
        sandboxed.srcdoc = '<script>parent.postMessage({ bridge: typeof window.fm1box, ran: true }, "*")</script>';
        const message2 = new Promise((res) => {
          window.addEventListener('message', (e) => res(e.data), { once: true });
          setTimeout(() => res('no message'), 700);
        });
        document.body.appendChild(sandboxed);
        out.sandboxMessage = await message2;
        out.csp = window.__fm1boxDiag.csp.slice();
        return out;
      });
      assert.equal(probe.blankBridge, 'undefined', 'an about:blank sub-frame must not see the bridge');
      assert.equal(probe.blankRequire, 'undefined');
      assert.equal(probe.dataFrameMessage, 'no message', 'a data: frame must not load or run');
      assert.ok(probe.sandboxMessage === 'no message' || probe.sandboxMessage?.bridge === 'undefined', `a sandboxed frame must not reach the bridge (${JSON.stringify(probe.sandboxMessage)})`);
      assert.ok(probe.csp.some((v) => /frame-src/.test(v)), `the CSP refused the frame (${probe.csp.join(' | ')})`);

      // every child frame, inspected from outside (not subject to the page's CSP): no bridge anywhere
      const children = page.frames().filter((f) => f !== page.mainFrame());
      assert.ok(children.length >= 1, 'the about:blank frame exists');
      for (const frame of children) {
        const seen = await frame.evaluate(() => ({ bridge: typeof window.fm1box, ipc: typeof window.ipcRenderer, require: typeof window.require })).catch((e) => ({ error: String(e) }));
        if (!seen.error) assert.deepEqual(seen, { bridge: 'undefined', ipc: 'undefined', require: 'undefined' }, `frame ${frame.url()}`);
      }

      // The main-process guard itself: call the real `fm1box:tool:invoke` handler with the sub-frame as sender.
      const guard = await a.app.evaluate(async ({ ipcMain, BrowserWindow }) => {
        const handlers = ipcMain._invokeHandlers;
        const handler = handlers && typeof handlers.get === 'function' ? handlers.get('fm1box:tool:invoke') : null;
        if (!handler) return { exercised: false };
        const wc = BrowserWindow.getAllWindows()[0].webContents;
        const sub = wc.mainFrame.frames[0];
        const attempt = async (senderFrame) => {
          try { const r = await handler({ sender: wc, senderFrame }, 'app.info', {}, undefined); return { rejected: false, ok: r?.ok }; }
          catch (e) { return { rejected: true, message: String(e?.message ?? e) }; }
        };
        return { exercised: true, subFrameUrl: sub?.url ?? null, fromSubFrame: sub ? await attempt(sub) : null, fromNoFrame: await attempt(null), fromTopFrame: await attempt(wc.mainFrame) };
      });
      if (guard.exercised) {
        assert.ok(guard.fromSubFrame, 'a sub-frame exists in the main process view');
        assert.equal(guard.fromSubFrame.rejected, true, `tool call from sub-frame ${guard.subFrameUrl} must be rejected`);
        assert.match(guard.fromSubFrame.message, /untrusted sender/);
        assert.equal(guard.fromNoFrame.rejected, true, 'a call without a sender frame must be rejected');
        assert.deepEqual(guard.fromTopFrame, { rejected: false, ok: true }, 'the app top frame is still accepted');
      }

      // top-level navigation to a data: document is refused; the app and its bridge stay
      await page.evaluate(() => { try { location.href = 'data:text/html,<h1>not the app</h1>'; } catch { /* blocked */ } }).catch(() => undefined);
      await page.waitForTimeout(400);
      assert.ok(page.url().startsWith('fm1box://app/'), `navigation to data: must be blocked (now at ${page.url()})`);
      assert.equal(await page.evaluate(() => typeof window.fm1box.invokeTool), 'function');
      assert.equal((await a.tool('app.info', {})).ok, true);
      return { metrics: { childFramesChecked: children.length, mainGuardExercised: guard.exercised } };
    } finally { await a.cleanup(); }
  },

  async 'renderer.reply cannot be spoofed: an unknown call id is not delivered'({ launchApp }) {
    const a = await launchApp();
    try {
      await waitForShell(a.page);
      const tools = await a.page.evaluate(() => window.fm1box.listTools());
      if (!tools.some((t) => t.name === 'renderer.reply')) return { status: 'SKIPPED', reason: 'renderer.reply is not registered' };
      const random = `rc_${Math.random().toString(36).slice(2)}_999`;
      const ok = await a.tool('renderer.reply', { id: random, ok: true, data: { injected: true } });
      assert.equal(ok.ok, true, JSON.stringify(ok));
      assert.deepEqual(ok.data, { delivered: false });
      const err = await a.tool('renderer.reply', { id: random, ok: false, error: { code: 'x', message: 'y' } });
      assert.deepEqual(err.data, { delivered: false });
      const malformed = await a.tool('renderer.reply', { id: 42 });
      assert.equal(malformed.error?.code, 'invalid_input');
      // an unregistered renderer service answers with a structured error instead of hanging (real channel, real id)
      const viaMain = await a.app.evaluate(({ BrowserWindow }) => {
        BrowserWindow.getAllWindows()[0].webContents.send('fm1box:event', 'renderer:call', { id: 'rc_not_pending_1', service: 'e2e.noSuchService', payload: {} });
        return true;
      });
      assert.equal(viaMain, true);
      await a.page.waitForTimeout(300);
      assert.deepEqual(await a.page.evaluate(() => window.__fm1boxDiag.errors), [], 'an unknown renderer service call does not throw in the renderer');
    } finally { await a.cleanup(); }
  },

  async 'strict offline (toggled in the UI) denies network-permission tools'({ launchApp }) {
    const a = await launchApp();
    const { page } = a;
    try {
      await waitForShell(page);
      const tools = (await page.evaluate(() => window.fm1box.listTools())).map((t) => t.name);
      for (const required of ['policy.get', 'policy.set']) assert.ok(tools.includes(required), `${required} is registered`);
      const before = await a.tool('policy.get', {});
      assert.equal(before.data.offline, false, 'default policy is not strict offline');

      // turn strict offline on with the title-bar indicator
      await page.click('[data-testid="status-offline"]');
      await page.click('[data-menu-id="offline-on"]');
      await page.waitForFunction(() => /Strict offline/.test(document.querySelector('[data-testid="status-offline"]')?.textContent ?? ''));
      assert.equal((await a.tool('policy.get', {})).data.offline, true);
      await a.shot('shell-strict-offline');

      const results = {};
      if (tools.includes('agent.accessNetwork')) {
        const gate = await a.tool('agent.accessNetwork', { host: 'example.com', purpose: 'e2e negative test' });
        assert.equal(gate.ok, false);
        assert.equal(gate.error.code, 'denied');
        assert.match(gate.error.message, /strict offline/);
        results.gate = gate.error.code;
      }
      if (tools.includes('agent.pullModel')) {
        const pull = await a.tool('agent.pullModel', { providerId: 'e2e-none', model: 'e2e-none' });
        assert.equal(pull.error?.code, 'denied', JSON.stringify(pull));
        results.pullModel = pull.error.code;
      }
      if (tools.includes('agent.addProvider') && tools.includes('agent.listProviders')) {
        // The provider tools reach the network through the gate: adding a public host while offline must be denied
        // before any request is made, and must not leave a provider behind.
        const add = await a.tool('agent.addProvider', { baseUrl: 'https://example.com', id: 'e2e-example' });
        assert.equal(add.ok, false, JSON.stringify(add));
        assert.equal(add.error.code, 'denied');
        const providers = await a.tool('agent.listProviders', {});
        assert.ok(!providers.data.some((p) => p.id === 'e2e-example' || /example\.com/.test(p.baseUrl ?? '')), 'no provider was added while offline');
        results.addProvider = add.error.code;
      }
      if (Object.keys(results).length === 0) {
        return { status: 'SKIPPED', reason: 'no network-permission tool is registered (expected agent.accessNetwork / agent.pullModel / agent.addProvider); the UI toggle and policy.get were verified' };
      }

      // turning it off again re-enables the gate (no request is made by the gate tool itself)
      await page.click('[data-testid="status-offline"]');
      await page.click('[data-menu-id="offline-off"]');
      await page.waitForFunction(() => /Network/.test(document.querySelector('[data-testid="status-offline"]')?.textContent ?? ''));
      assert.equal((await a.tool('policy.get', {})).data.offline, false);
      if (tools.includes('agent.accessNetwork')) {
        const gate = await a.tool('agent.accessNetwork', { host: 'example.com', purpose: 'e2e negative test' });
        assert.equal(gate.ok, true, JSON.stringify(gate));
      }
      return { metrics: results };
    } finally { await a.cleanup(); }
  },
};

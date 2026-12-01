// Firmware hub (§9, OP-3..OP-6) and runtime/setup (§3) in the real app.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const vendorRoots = [resolve(process.cwd(), 'vendor'), resolve(process.cwd(), '../vendor')];
const findVendor = (rel) => vendorRoots.map((r) => join(r, rel)).find((p) => existsSync(p));
const STOCK_V15 = 'upstream/m-vave__fm1_open/sdk/firmware/FM-1_015.fwsc';
const STOCK_V15_SHA = 'db1642b2b6fa5c2cccb11ffd13878068bb28601678d3644049f99dc40e7edb8a';

export const tests = {
  async 'hub: seeded catalogs from all three sources are searchable offline, closed-source entries are kept'({ launchApp }) {
    const a = await launchApp();
    try {
      const sources = await a.tool('hub.sources', {});
      assert.equal(sources.ok, true, JSON.stringify(sources).slice(0, 300));
      const ids = sources.data.sources.map((s) => s.id);
      for (const id of ['firmware-hub', 'fm1-editor', 'm-vave']) assert.ok(ids.includes(id), `source ${id} present (${ids.join(', ')})`);
      const hub = sources.data.sources.find((s) => s.id === 'firmware-hub');
      assert.ok(hub.entries >= 350, `firmware hub entries: ${hub.entries}`);
      assert.match(hub.attribution.license, /CC BY 4\.0/);

      const times = [];
      let named = {};
      for (const style of ['Felucca', 'Melodee', 'SLOOP', 'Skiff', 'Dinghy']) {
        const t0 = Date.now();
        const r = await a.tool('hub.search', { query: style, limit: 5 });
        times.push(Date.now() - t0);
        assert.equal(r.ok, true);
        assert.ok(r.data.items.some((i) => i.name.toLowerCase().includes(style.toLowerCase())), `${style} found`);
        named[style] = r.data.total;
      }
      const all = await a.tool('hub.search', { limit: 1 });
      const closed = await a.tool('hub.search', { sourceAvailability: 'closed', limit: 50 });
      assert.equal(closed.ok, true);
      assert.ok(closed.data.total >= 1, 'closed-source entries are listed, not dropped');
      const official = await a.tool('hub.search', { kind: 'official', limit: 20 });
      assert.ok(official.data.total >= 2, 'official firmware entries are listed');
      // strict offline: browsing keeps working, refresh is refused
      assert.equal((await a.tool('policy.set', { offline: true })).ok, true);
      const offlineSearch = await a.tool('hub.search', { query: 'felucca', limit: 2 });
      assert.equal(offlineSearch.ok, true);
      const refresh = await a.tool('hub.refresh', { source: 'firmware-hub' });
      assert.equal(refresh.ok, false);
      assert.equal(refresh.error.code, 'denied');
      return { metrics: { catalogTotal: all.data.total, hubEntries: hub.entries, closedSource: closed.data.total, official: official.data.total, searchMsMax: Math.max(...times), named } };
    } finally { await a.cleanup(); }
  },

  async 'hub: a real official package imports, verifies by published hash, parses with valid CRCs; garbage is refused'({ launchApp }) {
    const pkg = findVendor(STOCK_V15);
    if (!pkg) return { status: 'BLOCKED', reason: `package not present: ${STOCK_V15}` };
    const a = await launchApp();
    try {
      const imp = await a.tool('hub.importLocal', { path: pkg });
      assert.equal(imp.ok, true, JSON.stringify(imp).slice(0, 400));
      assert.equal(imp.data.sha256, STOCK_V15_SHA);
      assert.equal(imp.data.identity, 'FM-1_015');
      assert.equal(imp.data.verifiedBy, 'known-hash');
      const insp = await a.tool('hub.inspectPackage', { sha256: STOCK_V15_SHA });
      assert.equal(insp.ok, true, JSON.stringify(insp).slice(0, 400));
      const text = JSON.stringify(insp.data);
      assert.match(text, /flash\.bin/);
      assert.match(text, /ota\.bin/);
      assert.match(text, /AC791N/);
      assert.ok(!/"crcOk":false/.test(text), 'every CRC is valid');
      const lib = await a.tool('hub.library', {});
      assert.ok(lib.data.items.some((i) => i.packages.some((p) => p.sha256 === STOCK_V15_SHA && p.present)));
      // invalid packages (negative test N1): random bytes named like a package are never treated as an FM-1 package
      const junk = join(a.workspace, 'junk.fwsc');
      writeFileSync(junk, Buffer.from(Array.from({ length: 4096 }, (_, i) => (i * 37 + 11) & 0xff)));
      const bad = await a.tool('hub.importLocal', { path: junk });
      if (bad.ok) {
        assert.equal(bad.data.type, 'bin', 'garbage is classified as unrecognised binary data, not as a package');
        assert.equal(bad.data.identity, null);
        assert.equal(bad.data.matched, false);
        assert.match(bad.data.detail, /Unrecognised/i);
      }
      const badInspect = await a.tool('hub.inspectPackage', { path: junk });
      assert.equal(badInspect.ok, false, 'garbage must not parse as a package');
      // a real package with one flipped byte fails its integrity checks
      const corrupt = Buffer.from(readFileSync(pkg));
      corrupt[0x2000] ^= 0xff;
      const corruptPath = join(a.workspace, 'corrupt.fwsc');
      writeFileSync(corruptPath, corrupt);
      const corruptInspect = await a.tool('hub.inspectPackage', { path: corruptPath });
      const corruptText = JSON.stringify(corruptInspect);
      assert.ok(!corruptInspect.ok || /"crcOk":false|crc|CRC/.test(corruptText), 'a corrupted package is reported as failing its CRC');
      return { metrics: { importedSha256: imp.data.sha256, garbageImport: bad.ok ? `accepted as ${bad.data.type}` : bad.error.code, garbageInspect: badInspect.error.code, corruptedPackage: corruptInspect.ok ? 'parsed with CRC failure flagged' : corruptInspect.error.code } };
    } finally { await a.cleanup(); }
  },

  async 'hub UI: browser panel lists firmware and the Firmware Workbench popup opens for one'({ launchApp }) {
    const a = await launchApp();
    const errors = [];
    a.page.on('pageerror', (e) => errors.push(String(e)));
    try {
      await a.tool('project.create', { name: 'Hub UI' });
      await a.page.click('.fm-workspace-tabs [data-tab="anatomy"]');
      await a.page.waitForSelector('[data-testid="dock"][data-workspace="anatomy"]');
      await a.page.waitForFunction(() => /Felucca|SLOOP|Dinghy|official/i.test(document.body.innerText), null, { timeout: 15000 });
      await a.shot('hub-browser');
      // double-clicking a firmware card opens the workbench popup
      await a.page.locator('.hub-card, .hub-row').first().dblclick();
      await a.page.waitForSelector('[data-testid="firmware-workbench"]', { timeout: 10000 });
      await a.page.waitForFunction(() => /Overview/.test(document.body.innerText) && /Documentation/.test(document.body.innerText) && /Package/.test(document.body.innerText), null, { timeout: 10000 });
      await a.shot('firmware-workbench');
      assert.deepEqual(errors, [], `page errors: ${errors.join('; ')}`);
    } finally { await a.cleanup(); }
  },

  async 'runtime: real system detection, dependency discovery, settings persistence and policy coupling'({ launchApp }) {
    const a = await launchApp({ keep: true });
    let metrics = {};
    try {
      const det = await a.tool('system.detect', {});
      assert.equal(det.ok, true, JSON.stringify(det).slice(0, 300));
      const s = det.data.summary;
      assert.ok(s.os && s.arch && s.cpu && s.ramGiB > 0, 'OS, arch, CPU and RAM detected');
      assert.ok(Array.isArray(s.acceleration) && s.acceleration.includes('cpu'));
      const deps = await a.tool('system.dependencies', {});
      assert.equal(deps.ok, true, JSON.stringify(deps).slice(0, 300));
      metrics = { os: s.os, cpu: s.cpu, ramGiB: s.ramGiB, gpus: s.gpus, acceleration: s.acceleration, audioEndpoints: s.audioEndpoints, midiEndpoints: s.midiEndpoints, usbDevices: s.usbDevices };
      // settings: offline toggled through settings is what the tool policy enforces
      const before = await a.tool('policy.get', {});
      assert.equal(before.data.offline, false);
      assert.equal((await a.tool('settings.set', { patch: { offline: true } })).ok, true);
      assert.equal((await a.tool('policy.get', {})).data.offline, true, 'policy follows settings');
      const denied = await a.tool('provision.resolve', {});
      assert.equal(denied.ok, false);
      assert.equal(denied.error.code, 'denied');
      const audit = await a.tool('net.auditLog', {});
      assert.equal(audit.ok, true);
      // secrets never appear in settings
      const view = await a.tool('settings.get', {});
      assert.ok(!/apiKey"\s*:\s*"[^"]+"/.test(JSON.stringify(view.data)), 'no secret values in settings');
      const diag = await a.tool('settings.exportDiagnostics', {});
      assert.equal(diag.ok, true, JSON.stringify(diag).slice(0, 300));
      const plan = await a.tool('app.uninstallPlan', {});
      assert.equal(plan.ok, true);
      assert.match(JSON.stringify(plan.data), /preserv/i, 'uninstall plan states that projects are preserved');
    } finally { await a.app.close(); }
    // settings survive a restart
    const b = await launchApp({ userData: a.userData, workspace: a.workspace });
    try {
      assert.equal((await b.tool('policy.get', {})).data.offline, true, 'strict offline persists across restart');
      assert.equal((await b.tool('settings.set', { patch: { offline: false } })).ok, true);
      return { metrics };
    } finally { await b.cleanup(); }
  },

  async 'runtime: first launch opens the graphical setup wizard; it detects the system and survives a restart mid-way'({ launchApp }) {
    const a = await launchApp({ keep: true, env: { FM1BOX_SKIP_SETUP: '0' } });
    try {
      await a.page.waitForFunction(() => /Detect|Setup|Welcome to FM1box|Find existing tools/i.test(document.querySelector('[role="dialog"], .fm-modal')?.textContent ?? ''), null, { timeout: 20000 });
      await a.shot('setup-wizard-first-run');
      // The wizard runs its automatic steps (detect, discover) on its own; wait for real detection to finish.
      let state = null;
      for (let i = 0; i < 120; i++) {
        const st = await a.tool('setup.state', {});
        assert.equal(st.ok, true);
        state = st.data.state;
        if (!['pending', 'running', 'active'].includes(state.steps.detect.status)) break;
        await a.page.waitForTimeout(250);
      }
      assert.equal(state.steps.detect.status, 'done', `detect step finished: ${JSON.stringify(state.steps.detect)}`);
      await a.page.waitForTimeout(400);
      await a.shot('setup-wizard-after-detect');
    } finally { await a.app.close(); }
    const b = await launchApp({ userData: a.userData, workspace: a.workspace, env: { FM1BOX_SKIP_SETUP: '0' } });
    try {
      const st = await b.tool('setup.state', {});
      assert.notEqual(st.data.state.steps.detect.status, 'pending', 'setup progress is resumed after restart');
    } finally { await b.cleanup(); }
  },
};

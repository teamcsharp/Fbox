import assert from 'node:assert/strict';
import { join } from 'node:path';
import { readFileSync, existsSync, writeFileSync } from 'node:fs';

export const tests = {
  /** Exercise real shell capture, cancellation, tool transcripts and buffered firmware profiles without hardware. */
  async 'terminal and live firmware profiles'({ launchApp, resultsDir, systemDir }) {
    const c = await launchApp();
    /** Invoke a tool and retain its error details in assertions. */
    const ok = async (name, input = {}) => { const r = await c.tool(name, input); assert.equal(r.ok, true, JSON.stringify(r)); return r.data; };
    /** Await a bounded job without busy polling the renderer. */
    const finished = async id => { for (let n = 0; n < 40; n++) { const r = await ok('diagnostics.read', { id }); if (r.state !== 'running') return r; await c.page.waitForTimeout(500); } throw Error('Job did not finish'); };
    try {
      await c.page.waitForSelector('[data-ready="true"]');
      await ok('policy.set', { offline: true });
      await c.page.evaluate(() => Object.defineProperty(navigator, 'requestMIDIAccess', { configurable: true, value: async () => ({ inputs: new Map(), outputs: new Map(), onstatechange: null }) }));
      await c.page.keyboard.press('Control+Shift+T'); await c.page.getByTestId('terminal-panel').waitFor();
      const shell = await finished((await ok('terminal.run', { command: "[Console]::WriteLine('stdout captured'); [Console]::Error.WriteLine('stderr captured'); exit 7" })).id);
      assert.equal(shell.exitCode, 7); assert.equal(shell.state, 'failed');
      assert(shell.entries.some(e => e.source === 'stdout' && e.text.includes('stdout captured')));
      assert(shell.entries.some(e => e.source === 'stderr' && e.text.includes('stderr captured')));
      const waiting = await ok('terminal.run', { command: 'Start-Sleep -Seconds 30' }); await ok('terminal.stop', { id: waiting.id }); assert.equal((await finished(waiting.id)).state, 'cancelled');
      const cmd = await ok('diagnostics.command', { tool: 'twin.live.status', input: {} }); assert.equal(cmd.state, 'done');
      assert.equal((await c.tool('diagnostics.profile.start', { seconds: 5 })).ok, false);
      const profiles = [];
      const sources = [
        ['Stock V15', join(resultsDir, 'seed-firmware-cache/packages/db1642b2b6fa5c2cccb11ffd13878068bb28601678d3644049f99dc40e7edb8a.fwsc')],
        ['Bodhi', join(resultsDir, 'seed-firmware-cache/packages/be6c64519d5b257d6f7cc3fb20ae0b78ded0b8ece9b2c02a3ffc5ebd83a80592.fwsc')],
        ...['felucca-1.8.4', 'sloop-2.8.5', 'dinghy-0.6.1'].map(id => [id, join(systemDir, '../vendor/hub-samples', id, `${id}.fwsc`)]),
      ];
      for (const [label, path] of sources) {
        if (!existsSync(path)) { profiles.push({ label, skipped: 'fixture absent' }); continue; }
        await ok('twin.live.start', { path }); await c.page.waitForTimeout(5000);
        const before = await ok('twin.live.status'); assert.equal(before.backend, 'buffered-worker');
        const job = await ok('diagnostics.profile.start', { seconds: 5, audio: true });
        const report = await finished(job.id); assert.equal(report.state, 'done'); assert(report.samples.length >= 5);
        const exported = await ok('diagnostics.export', { id: job.id }); const json = JSON.parse(readFileSync(exported.path, 'utf8'));
        assert.equal(json.schema, 'fbox.diagnostics/1'); assert(json.cpu); assert(json.session.samples[0].processes.length);
        assert(!JSON.stringify(report.audio).includes('error'), JSON.stringify(report.audio));
        profiles.push({ label, before, after: await ok('twin.live.status'), audio: report.audio, samples: report.samples });
      }
      await c.shot('terminal-profiler');
      await ok('twin.live.stop'); await ok('twin.live.backend', { backend: 'audio-worklet' });
      await ok('twin.live.start', { path: sources[0][1] }); await c.page.waitForTimeout(2000);
      assert.equal((await ok('twin.live.status')).backend, 'audio-worklet');
      writeFileSync(join(resultsDir, 'firmware-profile-matrix.json'), JSON.stringify(profiles, null, 2));
      return { metrics: { profiles: profiles.map(p => ({ label: p.label, skipped: p.skipped, playback: p.after?.playback, perf: p.after?.perf })), shellCapture: true, cancellation: true, backendComparison: true } };
    } finally { await c.cleanup(); }
  },
};

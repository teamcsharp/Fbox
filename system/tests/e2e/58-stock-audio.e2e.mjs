import assert from 'node:assert/strict';
import { join } from 'node:path';
import { writeFileSync } from 'node:fs';

export const tests = {
  /** Measure real stock playback at idle, one note and four notes without physical MIDI access. */
  async 'stock playback preserves its audio budget'({ launchApp, resultsDir }) {
    const c = await launchApp();
    /** Invoke a tool and retain failure details in the assertion output. */
    const ok = async (name, input = {}) => {
      const result = await c.tool(name, input);
      assert.equal(result.ok, true, JSON.stringify(result));
      return result.data;
    };
    try {
      await c.page.waitForSelector('[data-ready="true"]');
      await ok('policy.set', { offline: true });
      await c.page.evaluate(() => Object.defineProperty(navigator, 'requestMIDIAccess', {
        configurable: true, value: async () => ({ inputs: new Map(), outputs: new Map(), onstatechange: null }),
      }));
      await ok('app.pip', { enabled: true });
      await c.page.mouse.click(200, 200);
      await ok('twin.live.start', { path: join(resultsDir, 'seed-firmware-cache/packages/db1642b2b6fa5c2cccb11ffd13878068bb28601678d3644049f99dc40e7edb8a.fwsc') });
      await c.page.waitForTimeout(6000);
      const baseline = await ok('twin.live.status'), samples = [];
      assert.equal(baseline.perf.audioStarted, true);
      for (const keys of [[], ['KeyZ'], ['KeyZ', 'KeyC', 'KeyB', 'KeyM']]) {
        await c.page.getByTestId('twin-stage').focus();
        for (const key of keys) await c.page.keyboard.down(key);
        for (let i = 0; i < 4; i++) {
          await c.page.waitForTimeout(1500);
          samples.push({ keys, ...await ok('twin.live.status') });
        }
        for (const key of keys) await c.page.keyboard.up(key);
      }
      writeFileSync(join(resultsDir, 'stock-audio-after.json'), JSON.stringify({ baseline, samples }, null, 2));
      for (const sample of samples) {
        assert.equal(sample.status, 'running');
        assert.equal(sample.perf.throttled, 0);
        assert.equal(sample.perf.underruns, baseline.perf.underruns);
        assert.equal(sample.perf.clipped, 0);
      }
      assert(samples.some(s => s.keys.length && s.audio.peak.some(p => p > 0)));
      return { metrics: { baseline: baseline.perf, samples: samples.map(s => ({ keys: s.keys, ...s.perf })) } };
    } finally { await c.cleanup(); }
  },
};

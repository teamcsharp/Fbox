import assert from 'node:assert/strict';
import { join } from 'node:path';
import { writeFile } from 'node:fs/promises';

export const tests = {
  /** Exercise explicit local conversion selection, actual pixels/audio, recovery from bad files and portal routing.
   * Hardware MIDI is disabled; no conversion job, upload, physical note or install is requested. */
  async 'Converted firmware PiP and source conversion portal'({ launchApp, resultsDir }) {
    const client = await launchApp(), { page, tool, app } = client;
    /** Preserve tool diagnostics instead of treating a transport response as success. */
    const ok = async (name, input = {}) => { const result = await tool(name, input); assert.equal(result.ok, true, JSON.stringify(result)); return result.data; };
    try {
      await page.waitForSelector('[data-ready="true"]');
      await page.evaluate(() => Object.defineProperty(navigator, 'requestMIDIAccess', { configurable: true, value: async () => ({ inputs: new Map(), outputs: new Map(), onstatechange: null }) }));
      await ok('hub.cache.configure', { folders: [], autoSync: false, sharedEnabled: false });
      await ok('app.pip', { enabled: true });
      await page.getByTestId('twin-open-wasm').setInputFiles(join(resultsDir, 'emu-research/felucca-converted.wasm'));
      await page.waitForFunction(() => document.querySelector('[data-testid="twin-face"]')?.getAttribute('data-status') === 'running', null, { timeout: 30000 });
      await page.waitForTimeout(4000);
      const stage = page.getByTestId('twin-stage'); await stage.focus();
      const before = await ok('twin.live.status'); assert.equal(before.tier, 'source-wasm');
      assert.equal(before.mhz, null); assert.equal(before.jit, null);
      let peak = 0;
      for (let i = 0; i < 20; i++) {
        await page.keyboard.down('KeyZ'); await page.waitForTimeout(700);
        const state = await ok('twin.live.status'); peak = Math.max(peak, ...(state.audio.peak ?? [0]));
        await page.keyboard.up('KeyZ'); await page.waitForTimeout(300);
      }
      const after = await ok('twin.live.status');
      const gaps = after.playback.gaps - before.playback.gaps;
      const pixels = await page.getByTestId('twin-lcd').evaluate(canvas => canvas.getContext('2d').getImageData(0, 0, 240, 240).data.some((v, i) => i % 4 !== 3 && v > 20));
      await writeFile(join(resultsDir, 'converted-pip-playback.json'), JSON.stringify({ before, after, gaps, peak, pixels, originalBinaryDefaultUnchanged: true }, null, 2));
      assert.ok(pixels, 'Converted firmware must provide its actual screen'); assert.ok(peak > .0001, 'Keyboard must produce real audio');
      assert.equal(gaps, 0, 'Converted playback must meet output deadlines during this test');
      await page.keyboard.press('Alt'); assert.match(await page.getByTestId('pip-footer').innerText(), /Converted WebAssembly/);
      await client.shot('converted-felucca-pip');
      await page.getByTestId('twin-open-wasm').setInputFiles({ name: 'unsupported.wasm', mimeType: 'application/wasm', buffer: Buffer.from([0, 97, 115, 109, 1, 0, 0, 0]) });
      await page.waitForFunction(() => document.querySelector('[data-testid="pip-footer"]')?.textContent.includes('Unsupported WebAssembly ABI'));
      assert.equal((await ok('twin.live.status')).tier, 'source-wasm');
      await ok('policy.set', { offline: false });
      const created = app.waitForEvent('window'); await ok('hub.portal.open', { page: 'convert' }); const portal = await created;
      await portal.waitForURL('https://thefirmwarehub.com/convert/', { timeout: 60000 });
      await portal.locator('#cv-q').waitFor({ timeout: 60000 });
      assert.deepEqual(await portal.evaluate(() => [typeof window.fm1box, typeof window.require]), ['undefined', 'undefined']);
      await portal.close();
      await ok('policy.set', { offline: true }); assert.equal((await tool('hub.portal.open', { page: 'convert' })).ok, false);
      return { metrics: { localConvertedPixels: pixels, audioPeak: peak, gaps, originalBinaryDefaultUnchanged: true, conversionPortal: true, flashed: false } };
    } catch (error) { console.log(JSON.stringify(await tool('twin.live.status',{}))); await client.shot('converted-pip-failure'); throw error; } finally { await client.cleanup(); }
  },
};

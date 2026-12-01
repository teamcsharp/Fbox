// temporary debug, deleted after use
const HUB = '[data-testid="hub-browser"]';
export const tests = {
  async 'debug import race'({ launchApp }) {
    const a = await launchApp();
    const { page } = a;
    try {
      await page.waitForSelector('.fm-app[data-ready="true"]');
      await a.tool('project.create', { name: 'Docs' });
      await a.tool('policy.set', { offline: true });
      await page.click('.fm-workspace-tabs [data-tab="anatomy"]');
      await page.waitForSelector(`${HUB} .hub-card`);
      // simulate a slow machine: the list refresh after an import takes 3 s
      const patched = await page.evaluate(() => {
        const b = window.fm1box; const orig = b.invokeTool.bind(b);
        try { b.invokeTool = async (n, i, ...r) => { if (n === 'hub.search') await new Promise((res) => setTimeout(res, 3000)); return orig(n, i, ...r); }; } catch (e) { return String(e); }
        return b.invokeTool !== orig;
      });
      console.log('patched', patched);
      const p1 = 'c:\\_tools\\Fbox\\vendor\\firmware-sources\\fm1-editor\\official-open-V12\\FM1-Open-V12-Development-Kit.zip';
      const p2 = p1.replaceAll('V12', 'V14');
      const input = page.locator(`${HUB} input[aria-label="Path to import"]`);
      await input.click();
      await page.keyboard.type(p1, { delay: 0 });
      await page.keyboard.press('Enter');
      await page.waitForSelector(`${HUB} [data-testid="hub-notice"]`);
      await page.keyboard.press('Control+A');
      await page.keyboard.type(p2, { delay: 0 });
      const values = [];
      for (let i = 0; i < 40; i++) { values.push((await input.inputValue()).length); await page.waitForTimeout(100); }
      console.log('typed length', p2.length, 'field length over 4 s:', values.join(','));
    } finally { await a.cleanup(); }
  },
};

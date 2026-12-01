import assert from 'node:assert/strict';
const WIZARD = '[data-testid="dialog-runtime.setup"]';
function watch(page) {
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console.error: ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  return errors;
}
const current = (page) => page.evaluate(() => document.querySelector('.fm-rt-nav li[data-current="true"]')?.textContent ?? null);
const waitStep = (page, title, timeout = 120000) => page.waitForFunction((t) => document.querySelector('.fm-rt-nav li[data-current="true"]')?.textContent?.includes(t), title, { timeout });
export const tests = {
  async 'explore'({ launchApp }) {
    const a = await launchApp({ env: { FM1BOX_SKIP_SETUP: '0' } });
    const errors = watch(a.page);
    const w = a.page.locator(WIZARD);
    try {
      await a.page.waitForSelector(WIZARD, { timeout: 20000 });
      await waitStep(a.page, 'Choose a profile');
      await w.getByRole('button', { name: /Private network/ }).click();
      await a.page.waitForTimeout(500);
      await a.shot('13-x-profile2');
      await w.getByRole('button', { name: 'Continue' }).click();
      await waitStep(a.page, 'Private network servers');
      await a.page.waitForTimeout(800);
      await a.shot('13-x-lan');
      console.log('LAN:', await w.locator('.fm-rt-main').innerText());
      await w.getByPlaceholder(/host, host:port/).fill('127.0.0.1:9');
      await w.getByRole('button', { name: 'Test and add' }).click();
      await a.page.waitForTimeout(8000);
      await a.shot('13-x-lan-dead');
      console.log('LAN2:', await w.locator('.fm-rt-main').innerText());
      await w.getByRole('button', { name: 'Continue' }).click();
      await waitStep(a.page, 'Local AI');
      await a.page.waitForTimeout(4000);
      await a.shot('13-x-inference');
      console.log('INF:', await w.locator('.fm-rt-main').innerText());
      console.log(JSON.stringify((await a.tool('provision.plan', {})).data, null, 1).slice(0, 5000));
      console.log(JSON.stringify((await a.tool('net.auditLog', {})).data.entries.map((e) => `${e.decision} ${e.method} ${e.url} ${e.class} ${e.purpose}`), null, 1));
      console.log(errors);
    } finally { await a.cleanup(); }
  },
};

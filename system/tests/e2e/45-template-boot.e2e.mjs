import assert from 'node:assert/strict';
export const tests = {
  async 'Bodhi upstream release boots in the visible Twin and survives power cycle'({launchApp}) {
    const a = await launchApp();
    try {
      const ok = async (name,input={}) => {const r=await a.tool(name,input);assert.equal(r.ok,true,JSON.stringify(r));return r.data;};
      await a.page.fill('[data-testid="new-project-name"]','Bodhi binary boot');
      await a.page.selectOption('[data-testid="new-project-template"]','source-bodhi');
      await a.page.click('[data-testid="new-project-create"]');
      const waitTier=async tier=>a.page.waitForFunction(async expected=>{const r=await window.fm1box.invokeTool('twin.live.status',{});return r.ok&&r.data.status==='running'&&r.data.tier===expected;},tier,{timeout:120000});
      await waitTier('binary-emu');
      await a.page.waitForSelector('[data-testid="twin-panel"]');
      const boot = await ok('twin.live.status');
      assert.equal(boot.status,'running');assert.equal(boot.tier,'binary-emu');
      await a.page.waitForTimeout(2000);
      const lcd = await ok('twin.live.screenshot');assert.ok(lcd.litPixels>0);
      await a.page.selectOption('[data-testid="twin-panel"] [data-testid="twin-source"]','sim');
      await waitTier('project-sim');
      await a.page.selectOption('[data-testid="twin-panel"] [data-testid="twin-source"]','original');
      await waitTier('binary-emu');
      await a.page.waitForFunction(()=>document.querySelector('[data-testid="twin-panel"] [data-testid="twin-source"]')?.value.startsWith('file:'));
      await a.page.click('[data-testid="twin-panel"] [data-testid="twin-power"]');
      assert.equal((await ok('twin.live.status')).status,'off');
      await a.page.click('[data-testid="twin-panel"] [data-testid="twin-power"]');
      await waitTier('binary-emu');
      await ok('project.save');await ok('project.close');
      await a.page.locator('[data-testid="recent-projects"] [data-project-name="Bodhi binary boot"]').click();
      await waitTier('binary-emu');
      await a.shot('bodhi-binary-boot');
      return {metrics:{tier:boot.tier,litPixels:lcd.litPixels,powerCycle:true,starter:(await ok('project.get')).project.settings.starter}};
    } finally {await a.cleanup();}
  }
};

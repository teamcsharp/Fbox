import assert from 'node:assert/strict';
export const tests={
  /** Verify original playback, concurrent source assembly, split and bottom-dock layouts, observed controls and pinning without claiming executed calls. */
  async 'play original firmware while its reactive source map assembles'({launchApp}){
    const a=await launchApp();
    try{
      /** Invoke a tool and report its structured failure verbatim. */
      const ok=async(name,input={})=>{const r=await a.tool(name,input);assert.equal(r.ok,true,JSON.stringify(r));return r.data;};
      await a.page.fill('[data-testid="new-project-name"]','Bodhi play and inspect');
      await a.page.selectOption('[data-testid="new-project-template"]','source-bodhi');
      await a.page.click('[data-testid="new-project-create"]');
      await a.page.waitForSelector('[data-testid="twin-panel"]');
      await a.page.waitForSelector('[data-testid="firmware-system-map"]');
      const initial=await ok('project.get');
      const twinBox=await a.page.getByTestId('twin-panel').boundingBox(),mapBox=await a.page.getByTestId('firmware-system-map').boundingBox();
      assert.ok(mapBox.x>=twinBox.x+twinBox.width-5,'Twin and map must be beside each other');
      await a.page.waitForFunction(async()=>{const r=await window.fm1box.invokeTool('twin.live.status',{});return r.ok&&r.data.status==='running'&&r.data.tier==='binary-emu';},null,{timeout:120000});
      await a.page.waitForFunction(async()=>{const r=await window.fm1box.invokeTool('project.get',{});return !!r.data?.project?.settings.starter?.prepared;},null,{timeout:120000});
      await a.page.waitForFunction(()=>Number(document.querySelector('[data-testid="system-map-counts"]')?.textContent?.split(' ')[0])>500);
      const face=await a.page.getByTestId('twin-face').boundingBox(),stage=await a.page.getByTestId('twin-stage').boundingBox();
      assert.ok(face.x>=stage.x&&face.x+face.width<=stage.x+stage.width+1,'Every control must fit inside the split device view');
      await ok('twin.live.input',{script:[{atMs:0,control:'encoder.0',action:'turn',value:1}]});
      await a.page.waitForFunction(()=>document.querySelector('[data-testid="firmware-observed-control"]')?.textContent.includes('SELECT: turn'));
      const map=a.page.getByTestId('firmware-system-map');
      await map.getByRole('button',{name:'Pin map',exact:true}).click();
      const pinned=await map.locator('h3').first().textContent();
      await ok('twin.live.input',{script:[{atMs:0,control:'key.00',action:'press'}]});
      await a.page.waitForTimeout(150);assert.equal(await map.locator('h3').first().textContent(),pinned);
      await ok('twin.live.input',{script:[{atMs:0,control:'key.00',action:'release'}]});
      await map.getByRole('button',{name:'Unpin map',exact:true}).click();
      assert.ok(await map.getByLabel('Inspect recovered screen').locator('option').count()>1);
      const project=await ok('project.get');assert.ok(project.project.settings.starter.binaryPath,'background preparation must preserve boot metadata');
      assert.equal(project.temporary,true);assert.equal((await ok('project.list')).projects.length,0);
      await a.shot('bodhi-live-split-inspection');
      await a.page.locator('.dv-tab').filter({hasText:'Firmware map'}).dragTo(a.page.locator('.dv-tab').filter({hasText:'Build Log'}));
      await a.page.waitForFunction(()=>document.querySelector('[data-testid="firmware-system-map"]')?.dataset.layout==='horizontal');
      await ok('twin.live.input',{script:[{atMs:0,control:'encoder.0',action:'turn',value:1}]});
      await map.getByTestId('horizontal-handler').first().waitFor();
      await map.getByRole('button',{name:'Pin map',exact:true}).click();
      const horizontalPinned=await map.getByTestId('horizontal-selected-function').textContent();
      await ok('twin.live.input',{script:[{atMs:0,control:'key.00',action:'press'}]});
      await a.page.waitForTimeout(150);
      assert.equal(await map.getByTestId('horizontal-selected-function').textContent(),horizontalPinned);
      await ok('twin.live.input',{script:[{atMs:0,control:'key.00',action:'release'}]});
      await map.getByRole('button',{name:'Unpin map',exact:true}).click();
      assert.ok(await map.getByTestId('horizontal-connections').isVisible());
      await a.shot('bodhi-horizontal-live-map');
      await map.getByRole('button',{name:'Inspect source / all nodes'}).click();
      await map.getByLabel('Find firmware node').waitFor();
      await map.getByLabel('Firmware map layout').selectOption('auto');
      await map.getByTestId('firmware-horizontal-map').waitFor();
      return {metrics:{splitVisibleBeforeAssembly:!initial.project.settings.starter.prepared,originalFirmware:true,observedControls:true,pinPreservesSelection:true,screens:project.project.screenOrder.length}};
    }finally{await a.cleanup();}
  }
};

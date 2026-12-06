import assert from 'node:assert/strict';
export const tests={
  async 'loaded app is visible and reopening restores a hidden window'({launchApp}){
    const a=await launchApp();try{
      await a.page.waitForLoadState('load');
      await a.app.evaluate(async({BrowserWindow})=>{for(let i=0;i<50&&!BrowserWindow.getAllWindows()[0].isVisible();i++)await new Promise(r=>setTimeout(r,100));});
      const initial=await a.app.evaluate(({BrowserWindow})=>{const w=BrowserWindow.getAllWindows()[0];return {visible:w.isVisible(),title:w.getTitle()};});
      assert.equal(initial.visible,true);
      await a.app.evaluate(({app,BrowserWindow})=>{const w=BrowserWindow.getAllWindows()[0];w.hide();app.emit('second-instance',{},[],process.cwd());});
      assert.equal(await a.app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].isVisible()),true);
      return {metrics:{visibleOnLoad:true,hiddenWindowRecovered:true}};
    }finally{await a.cleanup();}
  },
  async 'Bodhi has a connected searchable source map with editable code'({launchApp}){
    const a=await launchApp();try{
      const ok=async(n,i={})=>{const r=await a.tool(n,i);assert.equal(r.ok,true,JSON.stringify(r));return r.data;};
      await ok('project.create',{name:'Bodhi system map',templateId:'source-bodhi'});
      await ok('project.source.prepare');
      const graph=await ok('project.source.graph');
      assert.ok(graph.nodes.length>500);assert.ok(graph.edges.length>500);
      const ids=new Set(graph.nodes.map(n=>n.id));for(const e of graph.edges){assert.ok(ids.has(e.from));assert.ok(ids.has(e.to));}
      const fn=graph.nodes.find(n=>n.kind==='function'&&n.file?.startsWith('app/')&&graph.edges.some(e=>e.from===n.id&&e.kind==='calls'));
      assert.ok(fn);
      await a.page.click('[data-testid="open-firmware-map"]');
      await a.page.waitForSelector('[data-testid="firmware-system-map"]');
      await a.page.getByLabel('Find firmware node').fill(fn.name);
      await a.page.getByRole('button',{name:`function: ${fn.name}`,exact:true}).first().click();
      await a.page.waitForSelector('[data-testid="system-map-edges"]');
      await a.page.getByRole('button',{name:'Read / edit source',exact:true}).click();
      await a.page.waitForFunction(name=>document.querySelector('[aria-label="System source code"]')?.value.includes(name),fn.name);
      await a.shot('bodhi-connected-system-map');
      return {metrics:{nodes:graph.nodes.length,edges:graph.edges.length,functions:graph.functions,entities:graph.entities}};
    }finally{await a.cleanup();}
  }
};

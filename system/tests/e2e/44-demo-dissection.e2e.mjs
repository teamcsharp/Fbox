import assert from 'node:assert/strict';
export const tests={
  async 'studio demo previews live and saves contextual requests'({launchApp}){
    const a=await launchApp();try{
      const ok=async(n,i={})=>{const r=await a.tool(n,i);assert.equal(r.ok,true,JSON.stringify(r));return r.data;};
      await a.page.click('[data-testid="start-studio-demo"]');
      await a.page.waitForFunction(()=>document.querySelector('.fm-app')?.getAttribute('data-project')!=='none');
      await a.page.waitForTimeout(1500);
      const p=(await ok('project.get')).project;
      assert.equal(p.screenOrder.length,2);assert.equal(p.flow.edges.length,2);assert.ok(Object.keys(p.graphs).length);assert.ok(Object.keys(p.motions).length);assert.ok(p.controlMap.length);
      await ok('twin.live.start',{source:'project-sim'});
      const before=await ok('twin.live.screenshot');
      const screen=p.screens[p.flow.initial];
      await ok('project.apply',{command:{label:'Edit demo background',ops:[{op:'set',path:['screens',screen.id,'background'],value:'#FF0000'}]}});
      await a.page.waitForTimeout(500);
      const after=await ok('twin.live.screenshot');assert.ok(before.sha256);assert.notEqual(after.sha256,before.sha256);
      await a.page.click('[data-testid="request-picker"]');
      await a.page.click('[data-testid="project-title"]');
      await a.page.waitForSelector('[data-testid="request-dialog"]');
      await a.page.getByLabel('Your request').fill('Explain this demo and add a filter control.');
      await a.page.getByRole('button',{name:'Save request',exact:true}).click();
      await a.page.getByRole('status').filter({hasText:'locally'}).waitFor();
      await a.shot('demo-contextual-request');return {metrics:{screens:2,flowEdges:2,liveEdits:true,requestSaved:true}};
    }finally{await a.cleanup();}
  },
  async 'seven source templates populate editors and preserve recovered edits'({launchApp}){
    const a=await launchApp();try{
      const ok=async(n,i={})=>{const r=await a.tool(n,i);assert.equal(r.ok,true,JSON.stringify(r));return r.data;};
      const templates=(await ok('project.templates')).templates.filter(t=>t.kind==='source'),metrics=[];
      for(const t of templates){
        await ok('project.create',{name:t.name,templateId:t.id});
        const report=await ok('project.source.prepare');
        const p=(await ok('project.get')).project;
        assert.ok(p.firmware.length);assert.ok(report.entities>0);
        assert.equal(report.discoveredRoutines,report.converted.length+report.unconverted.length);
        assert.equal((await ok('project.source.prepare')).alreadyPrepared,true);
        assert.equal(Object.keys((await ok('project.get')).project.screens).length,Object.keys(p.screens).length);
        metrics.push({name:t.name,screens:Object.keys(p.screens).length,instruments:Object.keys(p.instruments).length,entities:report.entities,unconverted:report.unconverted.length});
      }
      await a.shot('template-populated-sidebar');return {metrics:{templates:metrics}};
    }finally{await a.cleanup();}
  }
};

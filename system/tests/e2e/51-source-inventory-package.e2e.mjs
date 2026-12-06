import assert from 'node:assert/strict';
import {existsSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
export const tests={
  /** Exercise named pages, nested elements, instrument evidence, archive reuse and dependency planning across two projects. */
  async 'source inventory and portable voice package'({launchApp}){
    const a=await launchApp();try{
      /** Preserve structured errors from real registered tools. */
      const ok=async(name,input={})=>{const r=await a.tool(name,input);assert.equal(r.ok,true,JSON.stringify(r));return r.data;};
      await ok('project.create',{name:'Bodhi inventory',templateId:'source-bodhi'});
      await ok('project.source.prepare');
      let p=(await ok('project.get')).project;
      const pages=p.screenOrder.map(id=>p.screens[id]).filter(screen=>screen.notes?.startsWith('Source page'));
      assert.equal(pages.length,8);assert.ok(Object.values(p.instruments).some(i=>i.name.startsWith('MonkSynth')));
      const page=pages.find(page=>page.name==='VOICE'),nav=a.page.getByTestId('navigator');
      const row=nav.locator(`[data-node-id="screen:${page.id}"]`);
      await row.click();await nav.getByRole('tree').press('ArrowRight');
      const knob=page.widgets.find(widget=>widget.name.startsWith('Knob'));
      const knobRow=nav.locator(`[data-node-id="widget:${page.id}:${knob.id}"]`);await knobRow.waitFor();await knobRow.click();await nav.getByRole('tree').press('ArrowRight');
      await nav.locator(`[data-node-id="widget:${page.id}:${knob.children[0].id}"]`).click();
      await a.shot('bodhi-nested-screen-elements');
      const tabs=a.page.getByRole('tablist',{name:'Screens',exact:true});
      const selected=await tabs.locator('[aria-selected="true"]').getAttribute('data-screen');assert.ok(selected);
      await tabs.evaluate(element=>{element.scrollLeft=0;});await tabs.hover();
      await a.page.mouse.wheel(0,320);
      await a.page.waitForFunction(()=>document.querySelector('.fmc-screen-tabs').scrollLeft>0);
      assert.equal(await tabs.locator('[aria-selected="true"]').getAttribute('data-screen'),selected);
      await a.page.mouse.wheel(0,-320);
      await a.page.waitForFunction(()=>document.querySelector('.fmc-screen-tabs').scrollLeft===0);
      // Real dock strip with a constrained viewport exercises the same delegated wheel behavior.
      const dock=a.page.locator('.dv-tabs-container').filter({has:a.page.locator('.dv-tab')}).first();
      await dock.evaluate(element=>{element.style.maxWidth='90px';element.scrollLeft=0;});
      await dock.hover();await a.page.mouse.wheel(0,200);
      await a.page.waitForFunction(()=>document.querySelector('.dv-tabs-container').scrollLeft>0);
      await dock.evaluate(element=>{element.style.maxWidth='';});
      const instrument=Object.values(p.instruments).find(i=>i.name==='MonkSynth chanting voice');
      const exported=await ok('element.export',{kind:'instrument',id:instrument.id});assert.ok(existsSync(exported.path));
      await ok('project.create',{name:'Different product'});
      const imported=await ok('element.import',{path:exported.path});
      const current=await ok('project.get');p=current.project;
      const copy=p.instruments[imported.ids.instrument];assert.notEqual(copy.id,instrument.id);
      assert.ok(copy.sourceRef.files.every(file=>existsSync(join(current.path,file))));
      assert.ok(readFileSync(join(current.path,copy.sourceRef.files[0]),'utf8').includes('MonkSynthEngine'));
      const prepared=await ok('instrument.prepareIntegration',{instrumentId:copy.id});
      assert.ok(prepared.elementId);assert.ok(Array.isArray(prepared.requires.host));
      assert.ok((await ok('project.get')).project.settings.composer.elements.length>0);
      await ok('composer.copyToProject',{elementIds:[prepared.elementId]});
      await ok('composer.generateAdapters',{});
      return {metrics:{namedPages:8,nestedElements:true,instruments:Object.keys(current.project.instruments).length,portableDependencies:true,integrationVerdict:prepared.verdict}};
    }finally{await a.cleanup();}
  }
};

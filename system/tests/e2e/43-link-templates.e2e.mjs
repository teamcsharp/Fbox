import assert from 'node:assert/strict';
export const tests={
  async 'Bodhi links become persistent source and documentation templates'({launchApp}){
    const a=await launchApp();
    try{
      const ok=async(n,i={})=>{const r=await a.tool(n,i);assert.equal(r.ok,true,JSON.stringify(r));return r.data;};
      await a.page.waitForSelector('[data-testid="template-link-import"]');
      await a.page.click('[data-testid="template-link-import"] summary');
      await a.page.getByLabel('Firmware links',{exact:true}).fill('https://github.com/aastaneh/bodhi\nhttps://thefirmwarehub.com/#fw-bodhifm1');
      await a.page.getByRole('button',{name:'Import links',exact:true}).click();
      await a.page.waitForFunction(()=>document.querySelector('[data-testid="template-link-import"] [role="status"]')?.textContent.includes('saved.'));
      const list=(await ok('project.templates')).templates;
      assert.ok(list.some(t=>t.id==='source-bodhi'));
      const imported=list.filter(t=>t.id.startsWith('source-user-'));assert.equal(imported.length,1);
      await a.page.click('[data-testid="new-project-create"]');
      await a.page.waitForSelector('[data-testid="twin-panel"]',{timeout:120000});
      await a.page.click('.fm-workspace-tabs [data-tab="deployment"]');
      await a.page.waitForSelector('[data-testid="source-workspace"]');
      const snapshot=await ok('project.get');
      assert.equal(snapshot.project.settings.starter.id,imported[0].id);
      const source=await ok('project.source.list');assert.ok(source.files.includes('app/docs/MANUAL.md'));
      const doc=await ok('docs.generateProject',{kind:'manual',screenshots:false});
      assert.match(doc.markdown,/monk|Monk/);assert.match(doc.markdown,/app\/docs\/MANUAL/);
      const profile=snapshot.project.settings.docTemplate;
      assert.ok((await ok('docs.styles')).profiles.some(p=>p.id===profile.id));
      const rendered=await ok('docs.render',{source:{type:'project',id:'manual'},style:profile.id});
      assert.ok(rendered.html.includes(profile.id));assert.ok(!rendered.html.includes('<script'));
      await ok('docs.export',{source:{type:'project',id:'manual'},style:profile.id,format:'html',destination:'project'});
      assert.equal((await a.tool('templates.importLink',{url:'https://example.com/not-firmware'})).ok,false);
      await a.shot('bodhi-imported-source');
      return {metrics:{bodhiFiles:source.files.length,imported:imported[0].id,style:profile.id,generatedDocs:true,htmlExport:true}};
    }finally{await a.cleanup();}
  }
};

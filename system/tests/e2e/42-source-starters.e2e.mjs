import assert from 'node:assert/strict';
export const tests = {
  async 'seven offline originals: create, edit, conflict protection, reopen and dissect'({launchApp}) {
    const a=await launchApp();
    try {
      const {page,tool}=a;
      const ok=async(n,i={})=>{const r=await tool(n,i);assert.equal(r.ok,true,JSON.stringify(r));return r.data;};
      await page.waitForSelector('[data-testid="firmware-starter-cards"] button');
      assert.equal(await page.locator('[data-testid="firmware-starter-cards"] button').count(),7);
      const templates=(await ok('project.templates')).templates.filter(t=>t.kind==='source');
      const metrics=[];
      for(const t of templates) {
        const p=await ok('project.create',{name:`Test ${t.name}`,templateId:t.id});
        const listing=await ok('project.source.list');
        assert.ok(listing.files.some(f=>/\.(c|cpp)$/.test(f)));
        assert.ok(listing.files.some(f=>/LICENSE/i.test(f)));
        assert.ok(listing.revision.length===40);
        const file=listing.files.find(f=>/\.(c|cpp)$/.test(f));
        const original=await ok('project.source.read',{file});
        assert.equal(original.modified,false);
        const text=original.text+'\n/* fBox source edit test */\n';
        await ok('project.source.write',{file,text,expectedHash:original.hash});
        assert.equal((await tool('project.source.write',{file,text:'bad',expectedHash:original.hash})).ok,false);
        assert.equal((await tool('project.source.read',{file:'../project.fm1box.json'})).ok,false);
        await ok('project.save');await ok('project.close');await ok('project.open',{path:p.path});
        assert.equal((await ok('project.source.read',{file})).text,text);
        const analysis=await ok('project.source.analyze');
        const snap=await ok('project.get');
        assert.equal(snap.project.settings.starter.analysisKey,analysis.summary.key);
        assert.equal(snap.project.settings.starter.analysisStale,false);
        const elements=await ok('anatomy.entities',{key:analysis.summary.key,limit:5});
        assert.ok(elements.total>0);
        metrics.push({name:t.name,files:listing.files.length,entities:elements.total});
      }
      await ok('project.close');
      await page.waitForSelector('[data-testid="firmware-starter-cards"] button');
      await page.getByRole('button',{name:/^h1 Animated/}).click();
      await page.click('[data-testid="new-project-create"]');
      await page.waitForSelector('[data-testid="twin-panel"]',{timeout:120000});
      await page.click('.fm-workspace-tabs [data-tab="deployment"]');
      await page.waitForSelector('[data-testid="source-workspace"]');
      await page.getByRole('button',{name:'LICENSE',exact:true}).click();
      await page.waitForFunction(()=>document.querySelector('[data-testid="source-code"]')?.value.includes('MIT'));
      const initial=await page.inputValue('[data-testid="source-code"]');
      await page.fill('[data-testid="source-code"]',initial+'\nEdited copy for test\n');
      await page.click('[data-testid="source-save"]');
      await page.getByRole('status').filter({hasText:'Saved.'}).waitFor();
      await a.shot('source-starter-editor');
      await page.click('[data-testid="source-analyze"]');
      await page.waitForSelector('[data-testid="composer-board"]',{timeout:120000});
      const dissected=await ok('project.get');
      const analysisKey=dissected.project.settings.starter.analysisKey;
      await page.waitForSelector(`[data-testid="composer-fw"][data-key="${analysisKey}"].is-active`);
      await page.waitForSelector('[data-testid="composer-element"]',{timeout:120000});
      await page.waitForFunction(()=>document.querySelectorAll('.cmp-head')[1]?.textContent.includes('h1'));
      await a.shot('source-starter-dissection');
      return {metrics:{templates:metrics,sourceEditorSaved:true}};
    } finally {await a.cleanup();}
  }
};

import assert from 'node:assert/strict';
import {existsSync,readFileSync,writeFileSync} from 'node:fs';
import {join,relative} from 'node:path';

export const tests={
  /** Verify draft-only creation, explicit Save, delete/cancel, source-file preservation and Welcome chrome. */
  async 'temporary projects, saved-project deletion and uncluttered welcome'({launchApp}){
    const a=await launchApp();
    try{
      /** Invoke a tool and surface structured failures in the assertion. */
      const ok=async(name,input={})=>{const r=await a.tool(name,input);assert.equal(r.ok,true,JSON.stringify(r));return r.data;};
      await a.page.waitForSelector('[data-testid="welcome"]');
      for(const id of ['tb-new','tb-save','project-title','tb-palette'])assert.equal(await a.page.locator(`[data-testid="${id}"]`).count(),0);
      assert.equal(await a.page.locator('.fm-workspace-tabs').count(),0);
      await a.page.click('[data-testid="new-project-create"]');
      await a.page.waitForSelector('[data-save-state="temporary"]');
      assert.equal((await ok('project.get')).project.name,'Untitled');
      assert.equal((await ok('project.list')).projects.length,0);
      assert.equal(await a.page.locator('[data-testid="tb-palette"]').count(),1);
      assert.equal(await a.page.locator('.fm-workspace-tabs').count(),1);
      await ok('project.apply',{command:{label:'Draft edit',ops:[{op:'set',path:['settings','draftExample'],value:42}]}});
      await a.page.waitForTimeout(600);
      assert.equal((await ok('project.list')).projects.length,0);
      await a.page.keyboard.press('Control+s');
      await a.page.waitForSelector('[data-save-state="saved"]');
      const saved=await ok('project.get');assert.equal(saved.temporary,false);assert.ok(!relative(a.workspace,saved.path).startsWith('..'));
      await ok('project.close');await a.page.waitForSelector('[data-testid="recent-projects"]');
      const rows=a.page.getByTestId('workspace-projects');
      await rows.getByRole('button',{name:'Delete Untitled',exact:true}).click();
      await rows.getByRole('button',{name:'Cancel',exact:true}).click();assert.equal((await ok('project.list')).projects.length,1);
      await rows.getByRole('button',{name:'Delete Untitled',exact:true}).click();
      await rows.getByRole('button',{name:'Delete project',exact:true}).click();
      await a.page.waitForSelector('[data-testid="no-projects"]');assert.equal(existsSync(saved.path),false);
      assert.equal(await a.page.locator('[data-testid="recent-projects"]').count(),0);
      await a.shot('welcome-project-controls-hidden');
      const source=await ok('project.create',{name:'Bodhi temporary',templateId:'source-bodhi'});
      assert.equal(source.temporary,true);assert.equal((await ok('project.list')).projects.length,0);
      const files=await ok('project.source.list');const file=files.files.find(f=>f.endsWith('.c'));assert.ok(file);
      const original=readFileSync(join(source.path,'upstream',file),'utf8');
      writeFileSync(join(source.path,'upstream',file),original+'\n/* temporary edit */\n');
      await ok('project.save');const kept=await ok('project.get');
      assert.match(readFileSync(join(kept.path,'upstream',file),'utf8'),/temporary edit/);
      await ok('project.close');await ok('project.open',{path:kept.path});assert.equal((await ok('project.get')).temporary,false);
      await ok('project.close');await a.page.waitForSelector('[data-testid="workspace-projects"]');await a.shot('project-delete-controls');
      return {metrics:{emptyWithoutName:true,draftHiddenUntilSave:true,deleteCancel:true,recycled:true,sourceEditsPreserved:true,welcomeChromeHidden:true}};
    }finally{await a.cleanup();}
  },
  /** A second portable wrapper must not remove resources used by the first launch. */
  async 'parallel portable launches retain bundled templates'({launchApp}){
    if(!process.env.FM1BOX_TEST_EXE)return {metrics:{skipped:'packaged-only regression'}};
    const first=await launchApp();let second;
    try{
      const resource=await first.app.evaluate(({app})=>({packaged:app.isPackaged,path:process.resourcesPath}));assert.equal(resource.packaged,true);
      second=await launchApp();const other=await second.app.evaluate(()=>process.resourcesPath);
      if(!process.env.FM1BOX_TEST_EXE.includes('win-unpacked'))assert.notEqual(resource.path,other);
      await second.cleanup();second=null;
      assert.ok(existsSync(join(resource.path,'fm1box/starters/source-bodhi.json.gz')));
      const result=await first.tool('project.create',{name:'After second exit',templateId:'source-bodhi'});assert.equal(result.ok,true,JSON.stringify(result));
      return {metrics:{resourcesSurviveSecondExit:true,templateCreated:true}};
    }finally{await second?.cleanup();await first.cleanup();}
  }
};

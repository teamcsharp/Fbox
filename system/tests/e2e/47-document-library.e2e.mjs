import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {unzipSync} from 'fflate';
import {chromium} from 'playwright';

export const tests={
  /** Verify the actual maker manual, reusable style round-trip, and standalone viewer with unrelated content. */
  async 'public manual tree, style library and independent viewer package'({launchApp}){
    const a=await launchApp();let browser,server;
    try{
      /** Invoke an application tool and retain structured failures in the test output. */
      const ok=async(n,i={})=>{const r=await a.tool(n,i);assert.equal(r.ok,true,JSON.stringify(r));return r.data;};
      const collected=await ok('hub.docs.collect',{id:'hub:groove-os',maxPages:256});
      assert.ok(collected.stored.length>=18,JSON.stringify(collected));
      const manual=collected.collection.nodes.find(n=>n.status==='stored'&&n.url.endsWith('/manual'));
      assert.ok(manual);assert.ok(collected.collection.nodes.some(n=>n.parentId===manual.id));
      const search=await ok('hub.docs.search',{id:'hub:groove-os',query:'knob'});assert.ok(search.matches.length>1);
      await ok('project.create',{name:'Document library test'});
      const profile=await ok('docs.style.capture',{firmwareId:'hub:groove-os',docId:manual.id,name:'Groove study'});
      assert.ok(profile.sourceUrl.includes('groove-os'));assert.ok(profile.sections.length>0);
      await ok('docs.style.apply',{id:profile.id});
      assert.equal((await ok('project.get')).project.settings.docTemplate.id,profile.id);
      const library=await ok('docs.style.export',{});assert.ok(library.library.profiles.some(p=>p.id===profile.id));
      const imported=await ok('docs.style.import',{library:library.library});assert.notEqual(imported.profiles[0].id,profile.id);
      const exported=await ok('docs.package.export');const files=unzipSync(readFileSync(exported.path));
      for(const name of ['index.js','example.html','README.md','styles.json','package.json','THIRD-PARTY-NOTICES.txt'])assert.ok(files[name],name);
      await a.page.getByRole('button',{name:'Help',exact:true}).click();
      await a.page.getByText('Documentation styles',{exact:true}).click();
      await a.page.waitForSelector('[data-testid="doc-style-library"]');
      await a.page.getByLabel('Saved documentation style',{exact:true}).selectOption(profile.id);
      await a.page.getByLabel('Style layout',{exact:true}).selectOption('feature-index');
      await a.page.getByLabel('Style preview content',{exact:true}).fill('# Calendar product\n\n## Appointments\n\nCreate and reschedule appointments.');
      await a.shot('documentation-style-library');
      server=createServer((req,res)=>{const name=new URL(req.url,'http://localhost').pathname.slice(1)||'example.html';const bytes=files[name];if(!bytes){res.writeHead(404);res.end();return;}res.setHeader('content-type',name.endsWith('.js')?'text/javascript':name.endsWith('.json')?'application/json':'text/html');res.end(Buffer.from(bytes));});
      await new Promise(r=>server.listen(0,'127.0.0.1',r));
      browser=await chromium.launch({channel:'msedge',headless:true});const page=await browser.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
      await page.goto(`http://127.0.0.1:${server.address().port}/example.html`);
      await page.getByLabel('Documentation style',{exact:true}).waitFor();
      await page.getByLabel('Documentation style',{exact:true}).selectOption('feature-index');
      await page.locator('#content').fill('# Unrelated scheduling app\n\n## Meetings\n\nInvite your team and reserve a room.');
      await page.waitForFunction(()=>document.querySelector('.documentation-body')?.textContent.includes('reserve a room'));
      assert.match(await page.evaluate(()=>window.documentationViewer.exportHtml()),/reserve a room/);
      assert.deepEqual(errors,[]);
      return {metrics:{documents:collected.stored.length,discovered:collected.collection.nodes.length,complete:collected.collection.complete,notes:collected.collection.notes,failures:collected.skipped,style:profile.id,packageFiles:Object.keys(files),standaloneViewer:true}};
    }finally{await browser?.close();if(server)await new Promise(r=>server.close(r));await a.cleanup();}
  }
};

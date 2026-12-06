import assert from 'node:assert/strict';
import {join} from 'node:path';
import {cp,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
export const tests={
  /** Exercise two independent clients against a share, selecting mirrored binaries and opening retained source starters. No device writes. */
  async 'shared versions and offline starter reuse'({launchApp,resultsDir}){
    const scratch=await mkdtemp(join(tmpdir(),'fbox-cache-share-')),shared=process.env.FM1BOX_TEST_SHARED_CACHE??scratch;
    const a=await launchApp(),b=await launchApp();try{
      /** Invoke registered cache tools with the same checks as interactive actions. */
      const ok=async(client,name,input={})=>{const result=await client.tool(name,input);assert.equal(result.ok,true,JSON.stringify(result));return result.data;};
      if(process.env.FM1BOX_TEST_CACHE_PACKAGE)await ok(a,'hub.importLocal',{path:process.env.FM1BOX_TEST_CACHE_PACKAGE,fileName:'bodhi.fwsc',name:'Bodhi',version:'0.4'});
      for(const client of [a,b]){await ok(client,'hub.cache.configure',{sharedRoot:shared,folders:[],sharedEnabled:true});}
      const first=await ok(a,'hub.cache.sync');assert.ok(first.items.some(item=>item.kind==='starter'));
      assert.equal((await ok(a,'policy.get')).lanEnabled,false,'cache access must not enable unrelated LAN services');
      const second=await ok(b,'hub.cache.sync');assert.ok(second.items.length>=first.items.length);
      const binary=second.items.find(item=>item.kind==='firmware');
      if(binary){const read=await ok(b,'twin.package.read',{path:binary.path});assert.equal(read.sha256,binary.sha256);}
      const source=second.items.find(item=>item.kind==='starter'&&/bodhi/i.test(item.name));assert.ok(source);
      const installed=await ok(b,'hub.cache.installStarter',{sha256:source.sha256});
      await ok(b,'project.create',{name:'Shared Bodhi source',templateId:installed.templateId});assert.equal((await ok(b,'project.get')).temporary,true);
      await b.page.getByRole('button',{name:'Screens',exact:true}).click().catch(()=>{});
      // Open Twin using the registered workspace tab, then the source picker's cache entry.
      const twin=b.page.locator('.dv-tab').filter({hasText:'FM-1 Twin'});if(await twin.count())await twin.first().click();
      await b.page.getByTestId('twin-source').selectOption('cache');
      await b.page.getByTestId('firmware-cache-browser').waitFor();
      await b.shot('shared-firmware-cache-browser');
      await b.page.getByRole('textbox',{name:'Filter cached firmware'}).fill('Bodhi');
      await b.page.getByRole('button',{name:'Use starter',exact:true}).first().click();
      await b.page.getByTestId('firmware-cache-browser').waitFor({state:'hidden'});
      // Poll completed tool results rather than passing an async predicate to waitForFunction.
      const deadline=Date.now()+90000;let prepared;
      while(Date.now()<deadline){prepared=await ok(b,'project.get');if(Object.values(prepared.project.screens).some(screen=>screen.name==='VOICE')&&Object.keys(prepared.project.instruments).length>=5)break;await new Promise(resolve=>setTimeout(resolve,250));}
      assert.ok(Object.values(prepared.project.screens).some(screen=>screen.name==='VOICE'),'Use starter must prepare named pages');
      assert.ok(Object.keys(prepared.project.instruments).length>=5,'Use starter must prepare instruments');
      assert.equal(prepared.temporary,true);
      await b.page.getByTestId('twin-source').waitFor();
      await b.shot('shared-starter-prepared');
      await ok(b,'policy.set',{offline:true});assert.ok((await ok(b,'hub.cache.list')).items.length);const denied=await b.tool('hub.cache.sync',{});assert.equal(denied.ok,false);
      if(process.env.FM1BOX_TEST_SHARED_CACHE)await cp(join(a.userData,'cache','firmware-exchange'),join(resultsDir,'seed-firmware-cache'),{recursive:true});
      return {metrics:{clients:2,entries:second.items.length,binaryReadable:!!binary,sourceStarter:true,offlineMirror:true,shared}};
    }finally{await a.cleanup();await b.cleanup();await rm(scratch,{recursive:true,force:true});}
  }
};

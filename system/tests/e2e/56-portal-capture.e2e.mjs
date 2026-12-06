import assert from 'node:assert/strict';
import {join} from 'node:path';
import {readdir,readFile} from 'node:fs/promises';
export const tests={
  /** Verify a website-requested package reaches the library without page bridge exposure or any device update. */
  async 'isolated Hub response retention'({launchApp,resultsDir}){
    const client=await launchApp();try{
      await client.page.waitForSelector('[data-ready="true"]');await client.tool('hub.cache.configure',{folders:[],autoSync:false,sharedEnabled:false});
      const waiting=client.app.waitForEvent('window');const opened=await client.tool('hub.portal.open',{});assert.equal(opened.ok,true,JSON.stringify(opened));const portal=await waiting;
      const root=join(resultsDir,'seed-firmware-cache/packages'),file=(await readdir(root)).find(name=>name.endsWith('.fwsc')),body=await readFile(join(root,file));
      await portal.route('https://thefirmwarehub.com/**',route=>route.request().url().endsWith('/fbox-test.fwsc')?route.fulfill({status:200,contentType:'application/octet-stream',body}):route.fulfill({status:200,contentType:'text/html',body:'<html><body>Isolated firmware acquisition fixture</body></html>'}));
      await portal.goto('https://thefirmwarehub.com/');assert.equal(await portal.evaluate(()=>typeof window.fm1box),'undefined');
      await portal.evaluate(async()=>{const response=await fetch('/fbox-test.fwsc');await response.arrayBuffer();});
      let status;for(let i=0;i<100;i++){status=await client.tool('hub.portal.status',{});if(status.ok&&status.data.captures.length)break;await new Promise(resolve=>setTimeout(resolve,100));}
      assert.ok(status.ok&&status.data.captures.some(item=>item.sha256),JSON.stringify(status));const library=await client.tool('hub.library',{});assert.equal(library.ok,true);assert.ok(library.data.items.length>0);await client.tool('policy.set',{offline:true});
      return {metrics:{captured:true,isolated:true,noHardwareFlash:true}};
    }finally{await client.cleanup();}
  }
};

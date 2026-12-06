import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {gzipSync} from 'node:zlib';
import {describe,it,expect} from 'vitest';
import {buildFwsc} from '@fm1box/hub';
import type {HostServices} from '@fm1box/tools';
import type {HubService} from '@fm1box/hub/node';
import {FirmwareCache} from '../apps/desktop/src/main/firmware-cache';

describe('shared firmware cache',()=>{
  it('merges builds across clients, keeps source starters, rejects corruption, and retains offline copies',async()=>{
    const root=await mkdtemp(join(tmpdir(),'fbox-cache-test-'));try{
      let offline=false;
      /** Construct independent client mirrors with no real network or operator data. */
      const client=async(name:string)=>{const local=join(root,name);await mkdir(local);const host={cacheDir:()=>local,resourcesDir:join(local,'resources'),userDataDir:local,isOffline:()=>offline} as unknown as HostServices;const cache=new FirmwareCache(host,{library:()=>[]} as unknown as HubService,[]);await cache.init();await cache.configure({sharedRoot:join(root,'share'),folders:[],sharedEnabled:true});return cache;};
      const a=await client('a'),b=await client('b');
      const one=buildFwsc({flash:new Uint8Array(16384).fill(1),ota:new Uint8Array(900).fill(2),identity:'test-1',flashIsRaw:true});
      const two=buildFwsc({flash:new Uint8Array(16384).fill(3),ota:new Uint8Array(900).fill(2),identity:'test-2',flashIsRaw:true});
      const p1=join(root,'one.fwsc'),p2=join(root,'two.fwsc');await writeFile(p1,one);await writeFile(p2,two);
      await a.ingest(p1,{name:'Voice',version:'same label'});await b.ingest(p2,{name:'Voice',version:'same label'});
      const snapshot=join(root,'source.json.gz');await writeFile(snapshot,gzipSync(JSON.stringify({name:'Source',repo:'owner/repo',files:{'app.c':'void draw() {}'},license:'MIT',revision:'abc'})));await a.ingest(snapshot,{kind:'starter',name:'Source',version:'abc',license:'MIT'});
      await Promise.all([a.refresh(true),b.refresh(true)]);await a.refresh(true);await b.refresh(true);
      expect((await a.list()).items.filter(item=>item.kind==='firmware')).toHaveLength(2);expect((await b.list()).items).toHaveLength(3);
      const source=(await b.list()).items.find(item=>item.kind==='starter')!;const installed=await b.installStarter(source.sha256);expect(installed.templateId).toMatch(/^source-cache-/);
      expect((await readFile(join(b.root,'templates','catalog.json'),'utf8'))).toContain('MIT');
      const fw=(await a.entries()).find(item=>item.kind==='firmware')!;await expect(a.put(a.root,fw,new Uint8Array(10))).rejects.toThrow(/integrity/i);
      offline=true;await expect(a.refresh(true)).rejects.toThrow(/offline/i);expect((await a.list()).items).toHaveLength(3);
    }finally{await rm(root,{recursive:true,force:true});}
  });
});

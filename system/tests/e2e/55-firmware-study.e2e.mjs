import assert from 'node:assert/strict';
import {join} from 'node:path';
import {readdir,readFile} from 'node:fs/promises';
export const tests={
  /** Retain an exact binary as a reusable offline starter with honest missing-source evidence. */
  async 'automatic version study and connected display probe'({launchApp,systemDir,resultsDir}){
    const client=await launchApp();
    /** Unwrap validated tools while retaining diagnostic failures. */
    const ok=async(name,input={})=>{const result=await client.tool(name,input);assert.equal(result.ok,true,JSON.stringify(result));return result.data;};
    try{await client.page.waitForSelector('[data-ready="true"]');await ok('policy.set',{offline:true});await ok('hub.cache.configure',{folders:[],autoSync:false,sharedEnabled:false});
      const dir=join(resultsDir,'seed-firmware-cache/packages'),name=(await readdir(dir)).find(file=>file.endsWith('.fwsc'));assert.ok(name);
      const imported=await ok('hub.importLocal',{path:join(dir,name),fileName:'study.fwsc',name:'Versioned study test',version:'test-version'});
      await ok('hub.studies.refresh');let study;const deadline=Date.now()+120000;
      while(Date.now()<deadline){study=(await ok('hub.studies.list')).items.find(item=>item.firmwareId===imported.id&&item.templateId);if(study)break;await new Promise(resolve=>setTimeout(resolve,300));}
      assert.ok(study,JSON.stringify(await ok('hub.studies.list')));assert.equal(study.state,'partial');await ok('project.create',{name:'Offline binary study',templateId:study.templateId});const project=await ok('project.get');assert.equal(project.temporary,true);assert.ok(project.project.settings.starter.binaryPath);await ok('project.source.boot');assert.equal((await ok('twin.live.status')).status,'running');
      let hardware={tested:false};if(process.env.FM1BOX_TEST_REAL_MIDI==='1'){const probe=await client.tool('bigscreen.start',{});if(probe.ok){await new Promise(resolve=>setTimeout(resolve,6500));hardware={tested:true,...await ok('bigscreen.status')};await ok('bigscreen.stop');}else hardware={tested:true,error:probe.error,ports:await ok('twin.midi.devices'),scan:await ok('device.scan')};}
      await client.shot('firmware-study-offline');return {metrics:{starter:study.templateId,offlineBoot:true,partialEvidence:true,hardware,noHardwareFlash:true}};
    }finally{await client.cleanup();}
  }
};

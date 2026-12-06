import assert from 'node:assert/strict';
import {join} from 'node:path';
import {existsSync,readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
export const tests={
  /** Exercise the persisted checkpoint across real app processes, without rebuilding or contacting physical MIDI. */
  async 'PiP scene survives application restart'({launchApp,resultsDir}){
    let c=await launchApp({keep:true});
    const dirs={userData:c.userData,workspace:c.workspace};
    /** Invoke trusted application tools and surface failures immediately. */
    const ok=async(name,input={})=>{const result=await c.tool(name,input);assert(result.ok,JSON.stringify(result));return result.data;};
    try{
      await c.page.waitForSelector('[data-ready="true"]');
      await c.page.evaluate(()=>Object.defineProperty(navigator,'requestMIDIAccess',{configurable:true,value:async()=>({inputs:new Map(),outputs:new Map(),onstatechange:null})}));
      await ok('policy.set',{offline:true});
      const project=await ok('project.create',{name:'Restart scene'});
      await ok('app.pip',{enabled:true});
      await ok('app.pip.geometry',{edge:'se',dx:71,dy:29});
      await c.page.mouse.click(200,200);
      const path=join(resultsDir,'seed-firmware-cache/packages/db1642b2b6fa5c2cccb11ffd13878068bb28601678d3644049f99dc40e7edb8a.fwsc');
      await ok('twin.live.start',{path,mhz:100});await c.page.waitForTimeout(6000);
      await c.page.getByTestId('pip-volume-area').hover();
      await c.page.getByTestId('global-volume').fill('7');
      await c.page.getByTestId('twin-stage').hover({position:{x:100,y:150}});await c.page.getByTestId('twin-stage').focus();await c.page.keyboard.press('KeyQ');
      await c.page.keyboard.down('Digit1');await c.page.mouse.wheel(0,-120);await c.page.keyboard.up('Digit1');
      await c.page.waitForTimeout(1000);
      const before=await ok('twin.live.inspect');
      const bounds=await c.app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].getBounds());
      await ok('app.restart.prepare');assert(existsSync(join(c.userData,'restart-scene.bin')));
      const saved=JSON.parse(gunzipSync(readFileSync(join(c.userData,'restart-scene.bin'))).toString('utf8'));
      assert.equal(saved.pip.enabled,true);assert.equal(saved.scene.twin.state.globalVolume,.07);
      await c.cleanup();
      c=await launchApp(dirs);
      await c.page.waitForSelector('[data-ready="true"]');
      await c.page.waitForTimeout(3000);
      await c.page.waitForSelector('[data-testid="pip-controls"]',{state:'attached',timeout:20000});
      await c.page.waitForFunction(async()=>{const r=await window.fm1box.invokeTool('twin.live.status',{});return r.ok&&r.data.status==='running';},null,{timeout:120000});
      await c.page.waitForTimeout(1500);
      const after=await ok('twin.live.inspect');
      assert(after.emulatedMs>=before.emulatedMs,'Machine restarted from boot instead of restoring its clock');
      assert.deepEqual(await c.app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].getBounds()),bounds);
      const reopened=await ok('project.get');assert.equal(reopened.path,project.path);assert.equal(reopened.temporary,true);
      assert.equal((await ok('twin.live.status')).source.path,path);
      await c.page.getByTestId('twin-stage').hover({position:{x:100,y:150}});await c.page.getByTestId('twin-stage').focus();await c.page.keyboard.down('Digit1');await c.page.mouse.wheel(0,-120);await c.page.keyboard.up('Digit1');
      assert.equal((await ok('twin.live.status')).lastControl.value,Math.min(1,saved.scene.twin.state.masterPot+.025));
      await c.page.getByTestId('pip-volume-area').hover();assert.equal(await c.page.getByTestId('global-volume').inputValue(),'7');
      assert(!existsSync(join(c.userData,'restart-scene.bin')),'Checkpoint was not consumed');
      assert.equal((await ok('app.restart.resume')).restored,false,'Checkpoint replayed twice');
      await c.shot('pip-restored-scene');
      return{metrics:{before:before.emulatedMs,after:after.emulatedMs,bounds}};
    }catch(error){console.log('Failure diagnostics',JSON.stringify(await c.page.evaluate(()=>window.__fm1boxDiag)));console.log(readFileSync(join(c.userData,'logs/tool-calls.jsonl'),'utf8').split('\n').slice(-12).join('\n'));throw error;}finally{await c.cleanup();}
  },
};

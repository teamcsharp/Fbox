import assert from 'node:assert/strict';
import {join} from 'node:path';
import {writeFileSync} from 'node:fs';
export const tests={
  /** Measure actual playback starvation during stock idle and one held note; never send hardware MIDI. */
  async 'stock generic playback'({launchApp,resultsDir}){
    const c=await launchApp(), rows=[];
    /** Invoke a live diagnostic tool, failing if the requested operation did not run. */
    const ok=async(name,input={})=>{const r=await c.tool(name,input);assert(r.ok,JSON.stringify(r));return r.data;};
    try{
      await c.page.waitForSelector('[data-ready="true"]');await ok('policy.set',{offline:true});
      await c.page.evaluate(()=>Object.defineProperty(navigator,'requestMIDIAccess',{configurable:true,value:async()=>({inputs:new Map(),outputs:new Map(),onstatechange:null})}));
      await ok('app.pip',{enabled:true});await c.page.mouse.click(200,200);
      await ok('twin.live.start',{path:join(resultsDir,'seed-firmware-cache/packages/db1642b2b6fa5c2cccb11ffd13878068bb28601678d3644049f99dc40e7edb8a.fwsc'),mhz:100});
      await c.page.waitForTimeout(10000);
      for(const mode of ['idle','single-note','held-note-steady']){
        if(mode==='single-note'){await c.page.getByTestId('twin-stage').focus();await c.page.keyboard.down('KeyZ');await c.page.waitForTimeout(3000);}
        const before=await ok('twin.live.status');
        await c.page.waitForTimeout(10000);
        const after=await ok('twin.live.status');
        rows.push({mode,before,after,gaps:after.playback.gaps-before.playback.gaps,missing:after.playback.missingFrames-before.playback.missingFrames});
        if(mode==='held-note-steady')await c.page.keyboard.up('KeyZ');
      }
      writeFileSync(join(resultsDir,process.env.FBOX_PLAYBACK_REPORT||'stock-generic-playback.json'),JSON.stringify(rows,null,2));
      for(const r of rows){assert.equal(r.after.backend,'buffered-worker');assert.equal(r.after.perf.underruns-r.before.perf.underruns,0);}
      if(process.env.FBOX_REQUIRE_GAPLESS==='1')for(const r of rows)assert.equal(r.gaps,0,`${r.mode} starved ${r.gaps} quanta`);
      return{metrics:{acceptance:'diagnostic unless FBOX_REQUIRE_GAPLESS=1',rows:rows.map(({mode,gaps,missing})=>({mode,gaps,missing}))}};
    }finally{await c.cleanup();}
  }
};

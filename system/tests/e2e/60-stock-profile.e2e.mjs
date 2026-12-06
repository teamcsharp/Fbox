import assert from 'node:assert/strict';
import {join} from 'node:path';
import {writeFileSync} from 'node:fs';
export const tests={
  /** Compare clock settings under held stock notes, recording JIT failures and real playback starvation. */
  async 'stock clock and compilation profile'({launchApp,resultsDir}){
    const c=await launchApp(), rows=[];
    /** Preserve tool errors in the report instead of silently treating a failed boot as audio success. */
    const ok=async(name,input={})=>{const r=await c.tool(name,input);assert(r.ok,JSON.stringify(r));return r.data;};
    try{
      await c.page.waitForSelector('[data-ready="true"]');await ok('policy.set',{offline:true});
      await c.page.evaluate(()=>Object.defineProperty(navigator,'requestMIDIAccess',{configurable:true,value:async()=>({inputs:new Map(),outputs:new Map(),onstatechange:null})}));
      await ok('app.pip',{enabled:true});await c.page.mouse.click(200,200);
      for(const mhz of [100,50,25]){
        await ok('twin.live.start',{path:join(resultsDir,'seed-firmware-cache/packages/db1642b2b6fa5c2cccb11ffd13878068bb28601678d3644049f99dc40e7edb8a.fwsc'),mhz});
        await c.page.waitForTimeout(5000);
        const before=await ok('twin.live.status');await c.page.getByTestId('twin-stage').focus();
        for(const key of ['KeyZ','KeyC','KeyB','KeyM'])await c.page.keyboard.down(key);
        await c.page.waitForTimeout(6000);
        const after=await ok('twin.live.status'),core=await ok('twin.live.inspect');
        for(const key of ['KeyZ','KeyC','KeyB','KeyM'])await c.page.keyboard.up(key);
        rows.push({mhz,before,after,core});
      }
      writeFileSync(join(resultsDir,'stock-clock-profile.json'),JSON.stringify(rows,null,2));
      return{metrics:{clocks:rows.map(r=>({mhz:r.mhz,gaps:r.after.playback.gaps-r.before.playback.gaps,jit:r.core.jit,short:r.after.perf.underruns-r.before.perf.underruns}))}};
    }finally{await c.cleanup();}
  }
};

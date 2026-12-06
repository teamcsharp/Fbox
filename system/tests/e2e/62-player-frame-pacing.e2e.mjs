import assert from 'node:assert/strict';
import {join} from 'node:path';
import {writeFileSync} from 'node:fs';
export const tests={
  /** Measure real LCD uploads, renderer frame intervals, long tasks and audio gaps under held-note playback. No hardware MIDI. */
  async 'player display and audio pacing'({launchApp,resultsDir}){
    const c=await launchApp();
    /** Run a live tool and retain diagnostic errors as test failures. */
    const ok=async(name,input={})=>{const r=await c.tool(name,input);assert(r.ok,JSON.stringify(r));return r.data;};
    try{
      await c.page.waitForSelector('[data-ready="true"]');await ok('policy.set',{offline:true});
      await c.page.evaluate(()=>Object.defineProperty(navigator,'requestMIDIAccess',{configurable:true,value:async()=>({inputs:new Map(),outputs:new Map(),onstatechange:null})}));
      await ok('app.pip',{enabled:true});await c.page.mouse.click(200,200);
      await ok('twin.live.start',{path:process.env.FBOX_FRAME_FIXTURE||join(resultsDir,'seed-firmware-cache/packages/db1642b2b6fa5c2cccb11ffd13878068bb28601678d3644049f99dc40e7edb8a.fwsc'),mhz:100});
      await c.page.waitForTimeout(10000);
      await c.page.getByTestId('twin-stage').focus();await c.page.keyboard.down('KeyZ');
      await c.page.waitForTimeout(3000);
      await c.page.evaluate(()=>{
        const original=CanvasRenderingContext2D.prototype.putImageData;
        const data={started:performance.now(),raf:[],draw:[],long:[],active:true};window.__pacing=data;
        CanvasRenderingContext2D.prototype.putImageData=function(...args){if(this.canvas.dataset.testid==='twin-lcd')data.draw.push(performance.now());return original.apply(this,args);};
        new PerformanceObserver(list=>data.long.push(...list.getEntries().map(e=>({start:e.startTime,ms:e.duration})))).observe({type:'longtask',buffered:false});
        const frame=now=>{if(data.active){data.raf.push(now);requestAnimationFrame(frame);}};requestAnimationFrame(frame);
      });
      const before=await ok('twin.live.status');
      // Retrigger so a decayed stock voice cannot turn a static LCD into a misleading low-FPS result.
      const seconds=Math.max(1,Math.min(120,Number(process.env.FBOX_FRAME_SECONDS)||15));
      for(let n=0;n<seconds;n++){
        await c.page.keyboard.up('KeyZ');await c.page.waitForTimeout(100);
        await c.page.keyboard.down('KeyZ');await c.page.waitForTimeout(900);
      }
      const after=await ok('twin.live.status'),core=await ok('twin.live.inspect');
      const timing=await c.page.evaluate(()=>{window.__pacing.active=false;return {...window.__pacing,ended:performance.now()};});
      await c.page.keyboard.up('KeyZ');
      /** Summarize inter-frame timing without treating a static LCD as a missed animation frame. */
      const summary=times=>{const deltas=times.slice(1).map((v,i)=>v-times[i]).sort((a,b)=>a-b);return{count:times.length,hz:times.length*1000/(timing.ended-timing.started),p95Ms:deltas[Math.floor(deltas.length*.95)],maxMs:deltas.at(-1)};};
      const report={before,after,core,timing,raf:summary(timing.raf),lcd:summary(timing.draw),gaps:after.playback.gaps-before.playback.gaps};
      writeFileSync(join(resultsDir,process.env.FBOX_FRAME_REPORT||'player-frame-pacing.json'),JSON.stringify(report,null,2));
      assert.ok(timing.draw.length>0,'No firmware LCD updates reached the canvas');
      if(process.env.FBOX_REQUIRE_GAPLESS==='1')assert.equal(report.gaps,0,'Actual audio playback has gaps');
      if(!process.env.FBOX_FRAME_BASELINE){
        assert.equal(after.display.targetHz,60);
        assert.ok(after.display.canvasUpdatesHz>0,'Live diagnostics did not observe the animated canvas');
        assert.ok(after.display.publishedFrames>before.display.publishedFrames,'No new shared LCD publications');
        await c.page.keyboard.press('Alt');
        assert.match(await c.page.getByTestId('pip-footer').innerText(),/LCD \d+\/s/);
      }
      if(process.env.FBOX_REQUIRE_SMOOTH==='1'){
        assert.equal(report.gaps,0,'Actual audio playback has gaps');
        assert.ok(report.lcd.hz>=50,`Animated LCD delivery ${report.lcd.hz.toFixed(1)} Hz is below 50 Hz`);
        assert.ok(report.lcd.p95Ms<=40,`LCD p95 interval ${report.lcd.p95Ms} ms exceeds 40 ms`);
      }
      return{metrics:{raf:report.raf,lcd:report.lcd,gaps:report.gaps,longTasks:timing.long.length}};
    }finally{await c.cleanup();}
  }
};

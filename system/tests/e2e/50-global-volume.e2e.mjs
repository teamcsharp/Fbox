import assert from 'node:assert/strict';
export const tests={
  /** Verify the initial 5% output bus, live adjustments/mute and shared routing of firmware and audition voices in a real AudioContext. */
  async 'application volume covers playback and auditions'({launchApp}){
    const a=await launchApp();
    try{
      /** Invoke a registered tool and fail with its complete structured error. */
      const ok=async(name,input={})=>{const result=await a.tool(name,input);assert.equal(result.ok,true,JSON.stringify(result));return result.data;};
      /** Poll asynchronous IPC outside the browser predicate so boot/config completion is actually awaited. */
      const until=async(predicate)=>{for(let i=0;i<150;i++){const state=await ok('twin.live.status');if(predicate(state))return state;await a.page.waitForTimeout(100);}throw new Error('Timed out waiting for audio state');};
      await a.page.getByTestId('global-volume').waitFor();
      assert.equal(await a.page.getByTestId('global-volume').inputValue(),'5');
      await a.page.getByTestId('start-studio-demo').click();
      const initial=await until(state=>state.status==='running');assert.equal(initial.globalVolume,0.05);
      assert.equal(initial.outputVolume,Math.fround(0.05),JSON.stringify(initial));
      await a.page.getByTestId('global-volume').fill('12');
      await until(state=>Math.abs(state.outputVolume-0.12)<0.001);
      assert.equal((await ok('twin.audition',{})).played,true);
      assert.ok(Math.abs((await ok('twin.live.status')).outputVolume-0.12)<0.001);
      await a.page.getByTestId('global-volume').fill('0');
      await until(state=>state.outputVolume!==null&&state.outputVolume<0.0001);
      await ok('twin.live.stop');await ok('twin.live.start',{source:'project-sim'});
      assert.equal((await ok('twin.live.status')).globalVolume,0);
      await a.shot('global-application-volume');
      return {metrics:{defaultPercent:5,sharedAuditionBus:true,muteSurvivesFirmwareRestart:true}};
    }finally{await a.cleanup();}
  }
};

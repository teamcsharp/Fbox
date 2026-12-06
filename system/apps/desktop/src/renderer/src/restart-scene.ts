/** Renderer half of the local F5 scene checkpoint. Shell layouts already persist in localStorage. */
import {registerRendererService,callTool,useSelection} from '@fm1box/editor/ui';
import {getTwinEngine,type TwinRestartScene} from '@fm1box/twin/ui';

/** Register capture/cancel/restore before startup consumes the one-shot checkpoint. CPU restoration never sends hardware MIDI. */
export function registerRestartUi():void{
  registerRendererService('app.restart.capture',async()=>({
    twin:await getTwinEngine().captureRestart(),
    selection:Object.fromEntries(Object.entries(useSelection.getState()).filter(([,value])=>typeof value!=='function')),
  }));
  registerRendererService('app.restart.cancel',()=>{getTwinEngine().cancelRestart();return{resumed:true};});
  registerRendererService('app.restart.restore',async payload=>{
    const saved=payload as {twin:TwinRestartScene;selection:Partial<ReturnType<typeof useSelection.getState>>};
    const result=await getTwinEngine().restoreRestart(saved.twin);
    // Let the project-open selection reset finish before restoring its selected entities.
    await new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())));
    useSelection.setState(saved.selection);
    return result;
  });
}

/** Resume only a deliberately prepared rebuild scene; ordinary launches continue to use the welcome page. */
export async function resumeRestartUi():Promise<void>{await callTool('app.restart.resume',{});}

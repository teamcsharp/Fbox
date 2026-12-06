/** Cancellable channel-MIDI performance scheduler. No SysEx or firmware-writing messages are accepted. */
import {getBridge,registerRendererService} from '@fm1box/editor/ui';
import {getTwinEngine,useTwin} from './engine';
import {liveValues} from './live';

interface Event {atMs:number;midi:number[]}
/** Register a single owned performance, defaulting to an explicitly identified FM-1 MIDI port. */
export function registerMusicPerformance():void {
  let timer:ReturnType<typeof setTimeout>|null=null,output:MIDIOutput|null=null,access:MIDIAccess|null=null;
  let send:((bytes:number[])=>void)|null=null,channels=new Set<number>(),flashing=false,generation=0;
  /** Release notes and cancel only this scheduler; preserve other applications and MIDI routes. */
  const stop=()=>{window.dispatchEvent(new Event('fbox-stop-music'));generation++;if(timer)clearTimeout(timer);timer=null;for(const channel of channels)try{send?.([0xb0|channel,64,0]);send?.([0xb0|channel,123,0]);}catch{/* disconnected */}channels.clear();send=null;output=null;if(access)access.onstatechange=null;access=null;return {stopped:true};};
  registerRendererService('music.stop',stop);
  getBridge().on('device:event',payload=>{const event=payload as {simulated?:boolean;type:string};if(event.simulated)return;if(event.type==='flash-starting'){flashing=true;stop();}if(event.type==='flash-finished')flashing=false;});
  window.addEventListener('beforeunload',stop);
  registerRendererService('music.perform',async payload=>{
    const p=payload as {target:'hardware'|'twin';outputId?:string;script:Event[]};
    if(flashing)throw Error('Wait until the firmware update finishes before playing music.');
    if(!Array.isArray(p.script)||!p.script.length||p.script.length>200000)throw Error('Performance requires 1–200000 events.');
    for(const event of p.script){const bytes=event.midi,status=bytes?.[0]??0,kind=status&0xf0;if(!Number.isFinite(event.atMs)||event.atMs<0||event.atMs>1200000||![0x80,0x90,0xb0,0xc0].includes(kind)||bytes.length!==(kind===0xc0?2:3)||bytes.slice(1).some(b=>!Number.isInteger(b)||b<0||b>127))throw Error('Invalid channel MIDI event.');}
    stop();const current=generation;
    if(p.target==='twin'){
      if(useTwin.getState().status!=='running')throw Error('Start firmware on the Twin before playing.');
      if(useTwin.getState().device.mirror)throw Error('Disable Twin hardware mirroring for virtual-only playback.');
      send=bytes=>getTwinEngine().midiToSession(bytes,'music-workbench');
    }else{
      access=await navigator.requestMIDIAccess({sysex:false});if(current!==generation)throw Error('Playback cancelled.');
      const outputs=[...access.outputs.values()].filter(port=>port.state==='connected');
      const candidates=p.outputId?outputs.filter(port=>port.id===p.outputId):outputs.filter(port=>/FM[ -]?1/i.test(port.name??''));
      if(candidates.length!==1)throw Error(candidates.length?'Multiple FM-1 ports found; specify an output ID.':'No connected FM-1 MIDI output found.');
      output=candidates[0]!;await output.open();if(current!==generation)throw Error('Playback cancelled.');
      send=bytes=>{output?.send(bytes);liveValues().feed(bytes,'music-hardware');};
      access.onstatechange=()=>{if(output?.state==='disconnected')stop();};
    }
    const script=[...p.script].sort((a,b)=>a.atMs-b.atMs),started=performance.now();let index=0;
    for(const event of script)channels.add(event.midi[0]!&15);
    /** Dispatch due events in small batches so Stop cancels future notes and long tracks avoid thousands of timers. */
    const tick=()=>{if(current!==generation)return;try{const elapsed=performance.now()-started;while(index<script.length&&script[index]!.atMs<=elapsed+2)send?.(script[index++]!.midi);if(index<script.length)timer=setTimeout(tick,Math.max(1,Math.min(15,script[index]!.atMs-elapsed)));else stop();}catch{stop();}};
    tick();return {target:p.target,output:output?.name??'FM-1 Twin',events:script.length,durationMs:script.at(-1)!.atMs};
  });
}

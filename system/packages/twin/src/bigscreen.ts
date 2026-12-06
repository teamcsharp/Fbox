/** Live, opt-in Big Screen transport. Screen capability is evidenced by received pixels, never MIDI presence alone. */
import {create} from 'zustand';
import {getBridge,registerRendererService} from '@fm1box/editor/ui';
import {BigScreenFrame} from './bigscreen-codec';
import {getTwinEngine} from './engine';
export const useBigScreen=create<{connected:boolean;receiving:boolean;version:number;port:string;error:string;sound:string;revision:number;linked:boolean}>(()=>({connected:false,receiving:false,version:0,port:'',error:'',sound:'',revision:0,linked:false}));
export let bigScreenFrame=new BigScreenFrame();
let access:MIDIAccess|null=null,input:MIDIInput|null=null,output:MIDIOutput|null=null,timer:ReturnType<typeof setInterval>|null=null,listener:((event:MIDIMessageEvent)=>void)|null=null,generation=0,flashing=false;
const held=new Set<number>();
/** Release only PiP's keys and turn off watching; firmware stops streaming when its heartbeat expires. */
export function stopBigScreen(){generation++;if(timer)clearInterval(timer);timer=null;for(const note of held)try{output?.send([128,note,0]);}catch{/* disconnected */}held.clear();if(input&&listener)input.removeEventListener('midimessage',listener);if(access)access.onstatechange=null;input=null;output=null;access=null;listener=null;useBigScreen.setState({connected:false,receiving:false,linked:false});}
/** Forward supported MIDI key messages, without SysEx or an implied firmware installation. */
export function bigScreenKey(note:number,down:boolean){if(flashing||!output||!Number.isInteger(note)||note<0||note>127)return;output.send([down?144:128,note,down?40:0]);if(down)held.add(note);else held.delete(note);}
/** Open an unambiguous FM-1 pair, probe v2, fall back to v1, and retain exact live display pixels. */
export async function startBigScreen(options:{inputId?:string;outputId?:string}={}){
  if(flashing)throw Error('Screen streaming is paused during firmware updates.');stopBigScreen();const current=generation;bigScreenFrame=new BigScreenFrame();
  access=await navigator.requestMIDIAccess({sysex:true});if(current!==generation)return;
  const candidate=(name:string|null)=>/fm[ -]?1|felucca|skiff|jiant|bodhi/i.test(name??'');
  const ins=[...access.inputs.values()].filter(p=>p.state==='connected'&&(options.inputId?p.id===options.inputId:candidate(p.name))),outs=[...access.outputs.values()].filter(p=>p.state==='connected'&&(options.outputId?p.id===options.outputId:candidate(p.name)));
  if(ins.length!==1||outs.length!==1){stopBigScreen();throw Error('Choose one connected FM-1 input/output pair; none or multiple candidates were found.');}
  input=ins[0]!;output=outs[0]!;await Promise.all([input.open(),output.open()]);if(current!==generation)return;
  let beats=0,lastReceived=0;
  listener=event=>{const data=event.data;if(!data)return;if(data[0]===240){if(bigScreenFrame.apply(data)){lastReceived=Date.now();}}else if(useBigScreen.getState().linked&&data[0]!>=128&&data[0]!<240)getTwinEngine().midiToSession(data,'bigscreen-input');};
  input.addEventListener('midimessage',listener);
  useBigScreen.setState({connected:true,receiving:false,version:0,port:input.name??'FM-1',error:'Waiting for Big Screen-compatible firmware…',sound:'',revision:0});
  /** Heartbeat requests display only; no firmware/update commands are emitted. */
  const hello=()=>{const v2=bigScreenFrame.version===2||beats<3||beats%10===0;output?.send(v2?[240,125,66,83,0,2,beats===0||!bigScreenFrame.revision?1:0,247]:[240,125,70,83,beats===3?1:0,247]);beats++;};
  hello();let tick=0;
  timer=setInterval(()=>{try{if(input?.state!=='connected'||output?.state!=='connected'){stopBigScreen();useBigScreen.setState({error:'FM-1 disconnected'});return;}bigScreenFrame.publish(Date.now(),false);const receiving=bigScreenFrame.revision>0;useBigScreen.setState({receiving,version:bigScreenFrame.version,revision:bigScreenFrame.revision,sound:bigScreenFrame.sound,error:receiving?(Date.now()-lastReceived>5000?'No recent screen messages; image may be unchanged or stale.':''):beats>4?'No display received. This firmware may need a Big Screen build.':'Waiting for display…'});if(++tick%20===0)hello();}catch(error){stopBigScreen();useBigScreen.setState({error:String(error)});}},50);
  access.onstatechange=()=>{if(input?.state==='disconnected'||output?.state==='disconnected')stopBigScreen();};
  return {connected:true,port:input.name};
}
/** Expose display-only transport to UI/MCP and suspend it around native or portal firmware updates. */
export function registerBigScreen(){registerRendererService('bigscreen.start',p=>startBigScreen((p??{}) as {inputId?:string;outputId?:string}));registerRendererService('bigscreen.stop',()=>{stopBigScreen();return {stopped:true};});registerRendererService('bigscreen.status',()=>useBigScreen.getState());getBridge().on('device:event',payload=>{const event=payload as {type:string;simulated?:boolean};if(event.simulated)return;if(event.type==='flash-starting'){flashing=true;stopBigScreen();}if(event.type==='flash-finished')flashing=false;});window.addEventListener('beforeunload',stopBigScreen);}

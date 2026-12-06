import {describe,it,expect} from 'vitest';
import {createHash} from 'node:crypto';
import {TwinProcessorCore,type WorkletReply} from './processor';
import {loadSample,loadWasm,skipReason} from './test-helpers';
import {captureData,restoreData} from './checkpoint-data';

/** Hash complete audio/LCD evidence rather than depending on telemetry timing. */
function hash(bytes:ArrayBufferView):string{return createHash('sha256').update(new Uint8Array(bytes.buffer,bytes.byteOffset,bytes.byteLength)).digest('hex');}

describe('same-core restart scene',()=>{
  it('rejects unknown fields and preserves typed-array classes',()=>{
    const target={a:new Float64Array([1,2]),frame:20},saved=captureData(target);
    target.a[0]=8;restoreData(target,saved);expect(target.a[0]).toBe(1);
    expect(()=>restoreData(target,{absent:4})).toThrow('Unknown checkpoint');
  });
  it.skipIf(!!skipReason('stock-v15'))('continues stock CPU, LCD, JIT, sequencer and queued notes with identical output',async()=>{
    const replies:WorkletReply[]=[];
    const make=()=>new TwinProcessorCore({sampleRate:44100,currentFrame:()=>0,now:()=>0,post:m=>replies.push(m)});
    const original=make(),restored=make();
    for(const core of [original,restored]){
      await core.handleMessage({type:'init',wasm:loadWasm()});
      await core.handleMessage({type:'boot',seq:1,tier:'binary-emu',package:loadSample('stock-v15'),mhz:100,jit:true,ahead:1024});
    }
    const left=new Float32Array(128),right=new Float32Array(128);
    for(let n=0;n<1100;n++)original.process(left,right,128);
    await original.handleMessage({type:'midi',bytes:[0x90,60,90]});
    for(let n=0;n<40;n++)original.process(left,right,128);
    await original.handleMessage({type:'midi',bytes:[0x80,60,0],delayFrames:2048});
    await original.handleMessage({type:'config',seqEnabled:true,bpm:127});
    await original.handleMessage({type:'sequence',notes:[64],velocities:[80],on:[1]});
    await original.handleMessage({type:'transport',command:'start'});
    await original.handleMessage({type:'checkpoint',request:42});
    const message=replies.find(m=>m.type==='checkpoint');expect(message?.type).toBe('checkpoint');
    if(message?.type!=='checkpoint')throw Error(JSON.stringify(replies));
    expect(message.checkpoint.emulator.jit.length).toBeGreaterThan(0);
    await restored.handleMessage({type:'resume-checkpoint',request:43,checkpoint:structuredClone(message.checkpoint)});
    expect(replies.filter(m=>m.type==='error')).toEqual([]);
    const output=(core:TwinProcessorCore)=>{
      const audio=new Float32Array(128*2*150);
      for(let n=0;n<150;n++){core.process(left,right,128);audio.set(left,n*256);audio.set(right,n*256+128);}
      return {audio:hash(audio),lcd:hash(core.sharedState.lcd)};
    };
    expect(output(restored)).toEqual(output(original));
  },120000);
});

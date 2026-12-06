/** One-shot local rebuild checkpoint. This is not an interchange format or a hardware backup. */
import {readFile,writeFile,rename,unlink} from 'node:fs/promises';
import {encodeRestart,decodeRestart} from './restart-codec';
import {gzip,gunzip} from 'node:zlib';
import {promisify} from 'node:util';
import {join} from 'node:path';
import {z} from 'zod';
import {defineTool,type HostServices,type ToolRegistry} from '@fm1box/tools';
import type {ProjectService} from './projects';
import type {registerPipTools,PipRestartState} from './pip';

let prepare:()=>Promise<void>=async()=>{throw Error('Restart service is not ready.');};
let cancel:()=>Promise<void>=async()=>{};
/** Flush and checkpoint the current scene before starting the build; failures leave the app open. */
export function prepareRestart():Promise<void>{return prepare();}
/** Remove a pending restart and unpause the existing scene after a build failure. */
export function cancelRestart():Promise<void>{return cancel();}

/** Register local checkpoint capture/resume. Data stays in app userData, compressed and consumed once.
 * Only the trusted renderer supplies CPU memory. No hardware connection or remote operation is replayed. */
export function registerRestartTools(registry:ToolRegistry,host:HostServices,projects:ProjectService,userData:string,pip:ReturnType<typeof registerPipTools>):void{
  const file=join(userData,'restart-scene.bin');
  const compress=promisify(gzip),decompress=promisify(gunzip);
  /** Host renderer success is raw data; its service-error wrapper must be unwrapped before saving. */
  const renderer=async(service:string,payload:unknown):Promise<unknown>=>{
    const result=await host.callRenderer(service,payload,{timeoutMs:120000});
    if(result&&typeof result==='object'&&'ok' in result&&result.ok===false&&'error' in result)throw Error((result.error as {message:string}).message);
    return result;
  };
  prepare=async()=>{
    await projects.flush();
    const scene=await renderer('app.restart.capture',{});
    try{
      const data=encodeRestart({version:1,project:projects.getDir(),pip:pip.capture(),scene});
      if(data.byteLength>384*1024*1024)throw Error('Restart scene exceeds 384 MiB.');
      await writeFile(file+'.tmp',await compress(data));await rename(file+'.tmp',file);
    }catch(error){await host.callRenderer('app.restart.cancel',{});throw error;}
  };
  cancel=async()=>{await unlink(file).catch(()=>undefined);await host.callRenderer('app.restart.cancel',{});};
  registry.register(defineTool({name:'app.restart.prepare',family:'app',version:'1.0.0',permissions:['fs.write'],description:'Checkpoint the local scene and pause emulation for a rebuild. Does not launch a build or touch hardware.',input:z.object({}),handler:async()=>{await prepare();return{prepared:true};}}));
  registry.register(defineTool({name:'app.restart.cancel',family:'app',version:'1.0.0',permissions:['fs.write'],description:'Discard a pending rebuild checkpoint and resume local emulation.',input:z.object({}),handler:async()=>{await cancel();return{cancelled:true};}}));
  registry.register(defineTool({name:'app.restart.resume',family:'app',version:'1.0.0',permissions:['fs.read','fs.write','project.write'],description:'Consume the pending local rebuild scene, reopen its project and restore PiP and emulator state. Never connects or flashes hardware.',input:z.object({}),handler:async()=>{
    let bytes:Buffer;
    try{bytes=await readFile(file);}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return{restored:false};throw error;}
    await rename(file,join(userData,'restart-scene-last.bin'));
    const saved=decodeRestart(await decompress(bytes,{maxOutputLength:384*1024*1024})) as {version:number;project:string|null;pip:PipRestartState;scene:unknown};
    if(saved.version!==1)throw Error('Unsupported restart scene.');
    if(saved.project)await projects.open(saved.project);
    await pip.restore(saved.pip);
    const result=await renderer('app.restart.restore',saved.scene);
    return{restored:true,...result as object};
  }}));
}

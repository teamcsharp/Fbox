import {useRef,useState} from 'react';
import {Button,Section,invokeTool,useSelection} from '@fm1box/editor/ui';
import type {Instrument} from '@fm1box/project-model';

/** Import a validated instrument/dependency archive into the open project; file selection never runs embedded code. */
export function ImportInstrumentPackage(){
  const input=useRef<HTMLInputElement>(null),[message,setMessage]=useState(''),[busy,setBusy]=useState(false);
  /** Encode the selected archive in bounded chunks for IPC, import with fresh IDs and select the result. */
  const load=async(file:File)=>{setBusy(true);try{if(file.size>128*1024*1024)throw Error('Use element.import with a local path for packages larger than 128 MiB.');const bytes=new Uint8Array(await file.arrayBuffer());let binary='';for(let i=0;i<bytes.length;i+=32768)binary+=String.fromCharCode(...bytes.subarray(i,i+32768));const result=await invokeTool<{ids:{instrument?:string}}>('element.import',{base64:btoa(binary)});if(!result.ok)throw Error(result.error.message);if(result.data.ids.instrument)useSelection.getState().selectInstrument(result.data.ids.instrument);setMessage('Imported with fresh IDs. Select the instrument to review its source and prepare integration.');}catch(error){setMessage((error as Error).message);}finally{setBusy(false);if(input.current)input.current.value='';}};
  return <div><input ref={input} type="file" accept=".fm1instrument" aria-label="Instrument package file" style={{display:'none'}} onChange={event=>{const file=event.target.files?.[0];if(file)void load(file);}}/><Button disabled={busy} title="Import an instrument with presets, DSP graph or retained source dependencies from another project/session" onClick={()=>input.current?.click()}>Import instrument package…</Button><small role="status">{message}</small></div>;
}

/** Export a reusable instrument bundle and inspect/adapt its dependency closure using Composer. Unresolved target requirements remain visible and no source voice is advertised as independently playable. */
export function InstrumentPackageActions({instrument}:{instrument:Instrument}){
  const [busy,setBusy]=useState(false),[message,setMessage]=useState(''),[plan,setPlan]=useState<{elementId:string;verdict:string;reasons:string[];requires:unknown;adapters:unknown}|null>(null);
  /** Run an explicitly requested package action and retain structured errors in the inspector. */
  const run=async(tool:string,input:unknown)=>{setBusy(true);try{const result=await invokeTool<any>(tool,input);if(!result.ok)throw Error(result.error.message);if(tool==='instrument.prepareIntegration')setPlan(result.data);setMessage(result.data.path??result.data.note??`${tool} completed. Review Composer before building.`);}catch(error){setMessage((error as Error).message);}finally{setBusy(false);}};
  return <Section title="Extract / reuse">
    <Button disabled={busy} title="Export a .fm1instrument archive to the workspace exports folder; source voices include a conservative source/dependency snapshot and available licence notices" onClick={()=>void run('element.export',{kind:'instrument',id:instrument.id})}>Export instrument package</Button>
    {instrument.kind==='source'&&<>
      <p>{instrument.provenance?.note??'Source-backed instrument candidate. Independent DSP playback has not been recovered.'}</p>
      <small>{instrument.provenance?.path}</small>
      <details><summary title="Files and entry point retained for dependency analysis">Source references</summary><div>{instrument.sourceRef?.symbol}</div>{instrument.sourceRef?.files.map(file=><div key={file}>{file}</div>)}</details>
      <Button disabled={busy} title="Analyse this module, follow its dependencies and add its source entry point to Composer. Inspect compatibility and host/control requirements before copying or generating adapters." onClick={()=>void run('instrument.prepareIntegration',{instrumentId:instrument.id})}>Prepare integration</Button>
      {plan&&<><strong>{plan.verdict}</strong><p>{plan.reasons.join(' ')}</p><details><summary title="Source dependencies, control mappings, initialisation, storage and platform requirements">Dependencies and mappings</summary><pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{JSON.stringify({requires:plan.requires,adapters:plan.adapters},null,2)}</pre></details><Button disabled={busy} title="Copy this element's supported source and recovered control mappings into the current composition; unresolved boundaries are reported" onClick={()=>void run('composer.copyToProject',{elementIds:[plan.elementId]})}>Copy module into project</Button><Button disabled={busy} title="Generate adapters for the current composition. Review unresolved requirements, then build and verify in Composer; this does not flash hardware." onClick={()=>void run('composer.generateAdapters',{})}>Generate composition adapters</Button></>}
    </>}
    <div role="status" style={{overflowWrap:'anywhere'}}>{busy?'Working…':message}</div>
  </Section>;
}

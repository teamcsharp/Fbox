import {useState} from 'react';
import {Button, callTool, useTool, useProject} from '@fm1box/editor/ui';

/** Original source editor. Saves keep previous versions; analysis never executes upstream scripts. */
export function SourceWorkspace({onDissect}:{onDissect:()=>void}) {
  const project=useProject();
  const inventory=useTool<{report:{note:string;converted:unknown[];unconverted:unknown[];entities:number};entities:Array<{id:string;name:string;kind:string;evidence:Array<{file?:string;line?:number}>}>}>('project.source.inventory',{},[project?.settings.starter]);
  const [systemQuery,setSystemQuery]=useState('');
  const [systemLimit,setSystemLimit]=useState(100);
  const listing=useTool<{name:string;revision:string;license:string;note:string;files:string[]}>('project.source.list',{});
  const [query,setQuery]=useState('');
  const [file,setFile]=useState('');
  const [text,setText]=useState('');
  const [saved,setSaved]=useState('');
  const [hash,setHash]=useState('');
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('Choose a source file.');
  const dirty=text!==saved;
  async function run(fn:()=>Promise<void>) {setBusy(true);try{await fn();}catch(e){setMessage((e as Error).message);}finally{setBusy(false);}}
  const open=(path:string)=>run(async()=>{const r=await callTool<{text:string;hash:string}>('project.source.read',{file:path});setFile(path);setText(r.text);setSaved(r.text);setHash(r.hash);setMessage(path);});
  return <div className="fm-col" style={{height:'100%',padding:12,gap:8,minHeight:0}} data-testid="source-workspace">
    <strong>{listing.data?.name} — original source workspace</strong>
    <span className="fm-muted">{listing.data?.revision.slice(0,12)} · {listing.data?.license} · {listing.data?.files.length} files</span>
    <div className="fm-row" style={{flexWrap:'wrap'}}>
      <Button disabled={busy||dirty} onClick={()=>void run(async()=>{setMessage('Preparing editable sidebar elements…');await callTool('project.source.prepare',{});inventory.reload();setMessage('Sidebar populated. Review recovery coverage below.');})}>Populate editors</Button>
      <Button disabled={busy||dirty} onClick={()=>void run(async()=>{await callTool('twin.live.start',{source:'project-sim'});setMessage('Live project preview: layout changes update the Twin. Source instruments may require adapters.');})}>Preview edits</Button>
      <Button disabled={busy||dirty} onClick={()=>void run(async()=>{setMessage('Loading original firmware release…');await callTool('project.source.boot',{});setMessage('Original release loaded in binary emulator. Editor/source changes require a rebuild; use Preview edits for native layouts.');})}>Boot original firmware</Button>
      <Button disabled={busy} onClick={()=>void run(async()=>{await callTool('twin.live.stop',{});setMessage('Twin powered off.');})}>Power off</Button>
      <Button disabled={busy||dirty} onClick={()=>void run(async()=>{setMessage('Analysing source…');await callTool('project.source.analyze',{});onDissect();})} data-testid="source-analyze">{busy?'Working…':'Analyse & dissect'}</Button>
      <Button disabled={busy||dirty} onClick={onDissect}>Composer</Button>
      <Button disabled={busy||!dirty} onClick={()=>void run(async()=>{const r=await callTool<{hash:string}>('project.source.write',{file,text,expectedHash:hash});setHash(r.hash);setSaved(text);setMessage('Saved. Previous version retained in .fm1box/source-history. Analyse again to refresh symbols.');})} data-testid="source-save">Save source</Button>
      <Button disabled={busy||!dirty} onClick={()=>{setText(saved);setMessage('Unsaved edits discarded.');}}>Discard edits</Button>
    </div>
    {inventory.data?.report?<details data-testid="source-coverage"><summary>Dissection coverage: {inventory.data.report.converted.length} editable drawing routines · {inventory.data.report.unconverted.length} source-only · {inventory.data.report.entities} entities</summary><p>{inventory.data.report.note}</p><input className="fm-input" aria-label="Find source system" placeholder="Find any source system, routine or connection…" value={systemQuery} onChange={e=>{setSystemQuery(e.target.value);setSystemLimit(100);}}/><div style={{maxHeight:180,overflow:'auto'}}>{inventory.data.entities.filter(e=>`${e.kind} ${e.name}`.toLowerCase().includes(systemQuery.toLowerCase())).slice(0,systemLimit).map(e=>{const file=e.evidence.find(x=>x.file)?.file;return <div key={e.id}><button type="button" className="fm-btn" disabled={busy||dirty||!file} onClick={()=>file&&void open(file)}>{e.kind}: {e.name}</button></div>;})}<Button onClick={()=>setSystemLimit(n=>n+100)}>Show more</Button></div><p className="fm-muted">Open Anatomy for entity relationships and callers/callees. Full inventory: reports/source-dissection.json.</p></details>:null}
    <small className="fm-muted">Source saves keep backups and do not use project Undo. Media/dependencies may be required for upstream builds. fBox Build builds your composition.</small>
    <div style={{display:'flex',flex:1,minHeight:0,gap:10}}>
      <div style={{width:250,display:'flex',flexDirection:'column',gap:6,minHeight:0}}>
        <input className="fm-input" aria-label="Find source file" placeholder="Find source file…" value={query} onChange={e=>setQuery(e.target.value)}/>
        <div style={{overflow:'auto'}}>{(listing.data?.files??[]).filter(p=>p.toLowerCase().includes(query.toLowerCase())).map(p=><button key={p} type="button" className="fm-btn" disabled={busy||dirty} style={{display:'block',width:'100%',textAlign:'left',fontSize:12,overflow:'hidden',textOverflow:'ellipsis'}} title={p} onClick={()=>void open(p)}>{p}</button>)}</div>
      </div>
      <textarea aria-label="Source code" data-testid="source-code" spellCheck={false} disabled={!file||busy} value={text} onChange={e=>setText(e.target.value)} style={{flex:1,minWidth:0,resize:'none',whiteSpace:'pre',fontFamily:'var(--fm-mono, monospace)',fontSize:13,background:'var(--fm-bg)',color:'var(--fm-text)',padding:10,border:'1px solid var(--fm-border)'}}/>
    </div>
    <div role="status">{listing.error?.message??message}{dirty?' • Unsaved edits':''}</div>
  </div>;
}

import {useEffect,useMemo,useRef,useState,useSyncExternalStore} from 'react';
import {Button,EmptyState,callTool,useProject,useSelection,useTool,useBridgeEvent} from '@fm1box/editor/ui';
import {getTwinControlObservation,subscribeTwinControls} from '@fm1box/twin/live';
import {controlCandidates} from './control-follow';

interface Node {id:string;name:string;kind:string;file?:string;line?:number;summary:string;confidence:string}
interface Edge {from:string;to:string;kind:string;approximate:boolean}
interface Graph {nodes:Node[];edges:Edge[];functions:number;entities:number;stale:boolean;note:string;missingIncludes:Array<{file:string;include:string}>}

/** Inspect the current firmware source graph alongside playback; runtime input and inferred handlers remain distinct. */
export function FirmwareSystemMap(){
  const project=useProject();
  const starter=project?.settings.starter as {kind?:string;analysisKey?:string}|undefined;
  return starter?.kind==='source'?<ConnectedMap key={project!.id} analysisKey={starter.analysisKey}/>:<EmptyState title="Open a firmware source template">The firmware map traces source functions, screens, instruments and their connections.</EmptyState>;
}
/** Follow observed input in an adaptive horizontal strip or full inspector. Resize observation follows dock moves; pinning and unsaved edits protect selection, and no source link is presented as an executed call. */
function ConnectedMap({analysisKey}:{analysisKey?:string}){
  const root=useRef<HTMLDivElement>(null);
  const [compact,setCompact]=useState(false),[layout,setLayout]=useState('auto');
  useEffect(()=>{
    const element=root.current;if(!element)return;
    const observer=new ResizeObserver(([entry])=>{if(entry)setCompact(entry.contentRect.width>=650&&entry.contentRect.height<420);});
    observer.observe(element);return()=>observer.disconnect();
  },[]);
  const horizontal=layout==='horizontal'||(layout==='auto'&&compact);
  const project=useProject()!;
  const graph=useTool<Graph>(analysisKey?'project.source.graph':null,{},[analysisKey]);
  const observation=useSyncExternalStore(subscribeTwinControls,getTwinControlObservation,getTwinControlObservation);
  const [pinned,setPinned]=useState(false),[progress,setProgress]=useState('Assembling source connections in the background. You can play the Twin while this completes.');
  useBridgeEvent('tool:progress',event=>{if(event.tool==='project.source.prepare')setProgress(event.message??'Assembling source connections...');});
  const [selected,setSelected]=useState(''),[query,setQuery]=useState(''),[kind,setKind]=useState(''),[limit,setLimit]=useState(100),[edgeLimit,setEdgeLimit]=useState(30);
  const [file,setFile]=useState(''),[text,setText]=useState(''),[saved,setSaved]=useState(''),[hash,setHash]=useState(''),[message,setMessage]=useState(''),[busy,setBusy]=useState(false);
  const dirty=text!==saved;
  const data=graph.data;
  const candidates=useMemo(()=>observation?controlCandidates(data?.nodes??[],observation,project.controlMap.filter(m=>m.controlId===observation.controlId).map(m=>m.action.ref)):[],[data,observation,project.controlMap]);
  useEffect(()=>{if(!pinned&&!dirty&&candidates[0]){setSelected(candidates[0].id);setEdgeLimit(30);}},[observation?.sequence,candidates,pinned,dirty]);
  const byId=useMemo(()=>new Map(data?.nodes.map(n=>[n.id,n])),[data]);
  const node=byId.get(selected)||data?.nodes.find(n=>n.kind==='routing')||data?.nodes[0];
  const [documentation,setDocumentation]=useState('');
  const firmwareId=(project.settings.starter as {firmwareId?:string}|undefined)?.firmwareId;
  useEffect(()=>{let alive=true;setDocumentation('');if(!firmwareId||!node)return;const timer=setTimeout(()=>{void callTool<{documentation:{matches:Array<{title:string;snippet:string}>}}>('hub.studies.explain',{id:firmwareId,query:node.name}).then(result=>{if(alive)setDocumentation(result.documentation.matches.slice(0,2).map(item=>item.title+': '+item.snippet).join(' ? '));},()=>{});},250);return()=>{alive=false;clearTimeout(timer);};},[firmwareId,node?.id]);
  const related=useMemo(()=>data?.edges.filter(e=>e.from===node?.id||e.to===node?.id)??[],[data,node]);
  const filtered=data?.nodes.filter(n=>(!kind||n.kind===kind)&&`${n.name} ${n.file??''}`.toLowerCase().includes(query.toLowerCase()))??[];
  /** Select a graph neighborhood without changing the running original firmware. */
  const choose=(id:string)=>{setSelected(id);setEdgeLimit(30);};
  /** Run a source action with visible errors and restore the controls after completion. */
  const run=async(fn:()=>Promise<void>)=>{setBusy(true);try{await fn();}catch(e){setMessage((e as Error).message);}finally{setBusy(false);}};
  /** Load source and its conflict hash for the selected node; unsaved editor text is protected by the caller. */
  const open=()=>run(async()=>{if(!node?.file)return;const r=await callTool<{text:string;hash:string}>('project.source.read',{file:node.file});setFile(node.file);setText(r.text);setSaved(r.text);setHash(r.hash);setMessage(`${node.file}:${node.line??1}`);});
  const links=related.slice(0,edgeLimit);
  const height=Math.max(180,links.length*48+30);
  return <div ref={root} className="fm-col" style={{height:'100%',padding:8,gap:6,minHeight:0,boxSizing:'border-box',overflow:'auto'}} data-testid="firmware-system-map" data-layout={horizontal?'horizontal':'inspector'}>
    {documentation&&<div title="Cached manual evidence follows the selected function; not a live execution trace" style={{fontSize:11}}>{documentation}</div>}
    <div className="fm-row" style={{flexShrink:0,justifyContent:'space-between'}}>
      <strong>Firmware map</strong>
      <select className="fm-input" style={{width:155}} aria-label="Firmware map layout" title="Auto uses a horizontal map in a wide, shallow dock. Inspector includes all source search and editing tools." value={layout} onChange={event=>setLayout(event.target.value)}><option value="auto">Auto layout</option><option value="horizontal">Horizontal map</option><option value="inspector">Full inspector</option></select>
    </div>
    {horizontal?<HorizontalMap observation={observation} candidates={candidates} data={data} node={node} related={related} byId={byId} choose={choose} pinned={pinned} togglePin={()=>setPinned(v=>!v)} dirty={dirty} progress={!analysisKey?progress:graph.error?.message??(data?.stale?'Source changed: refresh in the full inspector.':'')} inspect={()=>setLayout('inspector')}/>:<>
    <strong>Firmware system map — {project.name}</strong>
    <div className="fm-row" style={{flexWrap:'wrap'}}><span data-testid="system-map-counts">{data?.nodes.length??0} nodes · {data?.edges.length??0} connections · {data?.functions??0} source functions</span><Button title="Build or refresh the connection map from source; save source-editor changes first" disabled={busy||dirty} onClick={()=>void run(async()=>{await callTool(analysisKey?'project.source.analyze':'project.source.prepare');graph.reload();setMessage('Connections refreshed from source.');})}>{analysisKey?'Refresh from source':'Retry background setup'}</Button><Button title="Boot the original upstream firmware in the FM-1 Twin" disabled={busy} onClick={()=>void run(async()=>{await callTool('project.source.boot');setMessage('Original firmware running in the Twin.');})}>Run firmware</Button></div>
    <div style={{padding:8,border:'1px solid var(--fm-border)',borderRadius:4}} data-testid="firmware-live-follow">
      <div className="fm-row"><strong>Live input</strong><Button aria-pressed={pinned} title="Pin this map selection; unpin to follow your Twin controls" onClick={()=>setPinned(v=>!v)}>{pinned?'Unpin map':'Pin map'}</Button></div>
      <div data-testid="firmware-observed-control">{observation?`${observation.label}: ${observation.action}${observation.value===undefined?'':` ${observation.value}`}`:'Press a Twin control to inspect likely source handlers.'}</div>
      <small>{pinned?'Map pinned. ':dirty?'Following paused while source edits are unsaved. ':''}{observation?(candidates.length?'Suggested handlers below are source evidence, not a runtime execution trace.':'No matching source handler is known for this input.'):'Original firmware screens remain live on the Twin display.'}</small>
      <div className="fm-row" style={{flexWrap:'wrap'}}>{candidates.slice(0,4).map(c=><Button key={c.id} title={c.reason} onClick={()=>choose(c.id)}>{byId.get(c.id)?.name}</Button>)}</div>
    </div>
    {!analysisKey&&<p role="status" data-testid="firmware-assembly-status">{progress}</p>}
    <select className="fm-input" aria-label="Inspect recovered screen" title="Inspect a recovered screen's source connections. This does not force navigation in the original binary." defaultValue="" onChange={e=>{const screen=project.screens[e.target.value];if(!screen)return;useSelection.getState().selectScreen(screen.id);const match=data?.nodes.find(n=>n.name===screen.name);if(match)choose(match.id);else setMessage('No source node matched this recovered screen.');}}>
      <option value="">Inspect recovered screens ({project.screenOrder.length})</option>{project.screenOrder.map(id=><option key={id} value={id}>{project.screens[id]?.name}</option>)}
    </select>
    <small className="fm-muted">{data?.note??graph.error?.message??'Loading source connections…'} {data?.stale?'Source changed: refresh this map.':''}</small>
    <div style={{display:'flex',gap:12,flex:1,minHeight:0}}>
      <div className="fm-col" style={{width:235,minWidth:180,gap:6}}><input className="fm-input" aria-label="Find firmware node" placeholder="Search every function or system" value={query} onChange={e=>{setQuery(e.target.value);setLimit(100);}}/><select className="fm-input" aria-label="Firmware node kind" value={kind} onChange={e=>{setKind(e.target.value);setLimit(100);}}><option value="">All systems</option>{[...new Set(data?.nodes.map(n=>n.kind))].sort().map(k=><option key={k}>{k}</option>)}</select><small>{filtered.length} matches</small><div style={{overflow:'auto',flex:1}}>{filtered.slice(0,limit).map(n=><button className="fm-btn" style={{display:'block',width:'100%',textAlign:'left',overflow:'hidden',textOverflow:'ellipsis'}} key={n.id} title={`${n.kind}: ${n.name}\n${n.file??'Unresolved source'}`} onClick={()=>choose(n.id)} data-testid="system-map-node">{n.kind}: {n.name}</button>)}{filtered.length>limit&&<Button onClick={()=>setLimit(n=>n+100)}>Show more nodes</Button>}</div></div>
      <div style={{flex:1,minWidth:0,overflow:'auto'}}>
        {node&&<><h3>{node.name}</h3><p>{node.summary}</p><small>{node.kind} · {node.confidence} · {node.file??'Source unavailable'}{node.line?`:${node.line}`:''}</small><div className="fm-row"><Button disabled={busy||dirty||!node.file} onClick={()=>void open()}>Read / edit source</Button>{Object.values(project.screens).filter(s=>s.name===node.name).map(s=><Button key={s.id} onClick={()=>{useSelection.getState().selectScreen(s.id);setMessage(`Selected recovered layout ${s.name} in the screen editor.`);}}>Select recovered layout</Button>)}</div>
          <p>{related.length} connections. Arrows show direction; dashed lines mark approximate or unresolved links. Click a connected node to follow it.</p>
          {!related.length?<p className="fm-muted">No connection was resolved for this node. Its source remains available above.</p>:<svg viewBox={`0 0 850 ${height}`} style={{width:'100%',minWidth:500}} role="img" aria-label="Firmware connections" data-testid="system-map-edges"><defs><marker id="fw-arrow" markerWidth="8" markerHeight="8" refX="7" refY="3" orient="auto"><path d="M0,0 L7,3 L0,6" fill="currentColor"/></marker></defs>{links.map((e,i)=>{const incoming=e.to===node.id;const other=byId.get(incoming?e.from:e.to);const y=30+i*48;return <g key={`${e.from}-${e.to}-${e.kind}`}><path d={incoming?`M280 ${y} L300 ${height/2}`:`M550 ${height/2} L570 ${y}`} stroke="currentColor" opacity=".45" fill="none" strokeDasharray={e.approximate?'5 4':undefined} markerEnd="url(#fw-arrow)"/><title>{e.kind}{e.approximate?' (approximate)':''}</title><g role="button" tabIndex={0} aria-label={`Follow ${other?.name??'node'}`} onClick={()=>choose(other!.id)} onKeyDown={ev=>{if(ev.key==='Enter')choose(other!.id);}} style={{cursor:'pointer'}}><rect x={incoming?0:570} y={y-17} width="280" height="34" rx="4" fill="var(--fm-panel)" stroke="var(--fm-border)"/><text x={incoming?8:578} y={y+4} fill="currentColor" fontSize="12">{other?.name.slice(0,35)}</text></g></g>;})}<rect x="300" y={height/2-22} width="250" height="44" rx="5" fill="var(--fm-panel)" stroke="var(--fm-accent)"/><text x="310" y={height/2+4} fill="currentColor" fontSize="13">{node.name.slice(0,30)}</text></svg>}
          {related.length>edgeLimit&&<Button onClick={()=>setEdgeLimit(n=>n+30)}>Show more connections ({related.length-edgeLimit} remaining)</Button>}
          <details><summary>Connection details ({related.length})</summary>{related.map((e,i)=><div key={i}><button className="fm-btn" onClick={()=>choose(e.from===node.id?e.to:e.from)}>{byId.get(e.from)?.name} → {byId.get(e.to)?.name}</button> — {e.kind}{e.approximate?' (approximate)':''}</div>)}</details>
        </>}
        {!!data?.missingIncludes.length&&<details><summary>Missing source includes ({data.missingIncludes.length})</summary>{data.missingIncludes.map((x,i)=><div key={i}>{x.file}: {x.include}</div>)}</details>}
      </div>
    </div>
    {file&&<div className="fm-col" style={{height:240,minHeight:180,gap:4}}><div className="fm-row"><strong>{file}</strong><Button disabled={busy||!dirty} onClick={()=>void run(async()=>{const r=await callTool<{hash:string}>('project.source.write',{file,text,expectedHash:hash});setHash(r.hash);setSaved(text);setMessage('Source saved with backup. Refresh the map to update connections. Rebuild upstream firmware to change its binary.');})}>Save source</Button><Button disabled={busy} onClick={()=>{setText(saved);setMessage('Unsaved source edits discarded.');}}>Discard edits</Button></div><textarea className="fm-input" aria-label="System source code" style={{flex:1,fontFamily:'monospace',whiteSpace:'pre'}} value={text} onChange={e=>setText(e.target.value)} spellCheck={false}/></div>}
    <div role="status">{message}{dirty?' · Unsaved source edits':''}</div>
    </>}
  </div>;
}

/** Compact source-evidence view for a bottom dock. Observed inputs are factual; highlighted candidates and connected callees are static evidence, never a claim of live execution. Each column scrolls independently. */
function HorizontalMap({observation,candidates,data,node,related,byId,choose,pinned,togglePin,dirty,progress,inspect}:{
  observation:ReturnType<typeof getTwinControlObservation>;candidates:ReturnType<typeof controlCandidates>;data?:Graph;node?:Node;related:Edge[];byId:Map<string,Node>;choose:(id:string)=>void;pinned:boolean;togglePin:()=>void;dirty:boolean;progress:string;inspect:()=>void;
}){
  const [limit,setLimit]=useState(12);
  useEffect(()=>setLimit(12),[node?.id]);
  const suggested=new Set(candidates.map(candidate=>candidate.id));
  return <div style={{display:'flex',gap:10,flex:1,minHeight:100,overflowX:'auto'}} data-testid="firmware-horizontal-map">
    <section style={{flex:'0 0 210px',overflowY:'auto'}} data-testid="firmware-live-follow">
      <div className="fm-row"><strong>Observed input</strong><Button aria-pressed={pinned} title="Hold the selected function while inputs continue; unpin to follow handler suggestions" onClick={togglePin}>{pinned?'Unpin map':'Pin map'}</Button></div>
      <p style={{margin:'6px 0',color:'var(--fm-accent)'}} data-testid="firmware-observed-control">{observation?`${observation.label}: ${observation.action}${observation.value===undefined?'':` ${observation.value}`}`:'Press a key or turn a Twin knob.'}</p>
      <small>{pinned?'Selection pinned. ':dirty?'Following paused: unsaved source edits. ':''}Source suggestions, not an execution trace.</small>
      <div role="status" style={{marginTop:6}}>{progress||(!data?'Loading connections…':!observation?'Waiting for input.':!candidates.length?'No known source match for this control.':'Related functions are highlighted as candidates.')}</div>
    </section>
    <section style={{flex:'0 0 220px',overflowY:'auto',borderLeft:'1px solid var(--fm-border)',paddingLeft:10}}>
      <strong>Input → likely handlers</strong>
      {candidates.map(candidate=><button key={candidate.id} className="fm-btn" data-testid="horizontal-handler" aria-pressed={candidate.id===node?.id} title={`${candidate.reason}\n${byId.get(candidate.id)?.summary??''}`} onClick={()=>choose(candidate.id)} style={{display:'block',width:'100%',textAlign:'left',marginTop:4,borderColor:candidate.id===node?.id?'var(--fm-accent)':undefined,background:candidate.id===node?.id?'var(--fm-selection)':undefined}}>{byId.get(candidate.id)?.name}</button>)}
      <small data-testid="system-map-counts">{data?.nodes.length??0} nodes · {data?.edges.length??0} connections</small>
    </section>
    <section style={{flex:'1 0 230px',overflowY:'auto',borderLeft:'1px solid var(--fm-border)',paddingLeft:10}}>
      <h3 style={{margin:'0 0 4px',color:suggested.has(node?.id??'')?'var(--fm-accent)':undefined}} data-testid="horizontal-selected-function">{node?.name??'Preparing functions…'}</h3>
      <div>{node?.summary??'Firmware continues to run while source connections are assembled.'}</div>
      <small>{node?.kind} {node?.confidence} {node?.file}{node?.line?`:${node.line}`:''}</small>
      <div><Button title="Open the full inspector to search all nodes, read or edit source, inspect recovered screens and refresh connections" onClick={inspect}>Inspect source / all nodes</Button></div>
    </section>
    <section style={{flex:'1 0 250px',overflowY:'auto',borderLeft:'1px solid var(--fm-border)',paddingLeft:10}} data-testid="horizontal-connections">
      <strong>Connected functions / systems ({related.length})</strong>
      {related.slice(0,limit).map((edge,index)=>{const incoming=edge.to===node?.id;const other=byId.get(incoming?edge.from:edge.to);return <button key={`${edge.from}-${edge.to}-${index}`} className="fm-btn" disabled={!other} title={`${edge.kind}${edge.approximate?' (approximate)':''}\n${other?.summary??'Unresolved source'}\nStatic source connection; runtime execution is not traced.`} onClick={()=>other&&choose(other.id)} style={{display:'block',width:'100%',textAlign:'left',marginTop:4,borderStyle:edge.approximate?'dashed':'solid'}}><span>{incoming?'← From':'→ To'} {other?.name??'Unresolved'}</span><small style={{display:'block'}}>{edge.kind}{edge.approximate?' · approximate':''}</small></button>;})}
      {!related.length&&<p>No resolved connections for this selection.</p>}
      {related.length>limit&&<Button title="Reveal twelve more source connections" onClick={()=>setLimit(n=>n+12)}>More connections ({related.length-limit})</Button>}
    </section>
  </div>;
}

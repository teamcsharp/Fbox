import {useEffect,useMemo,useState} from 'react';
import {callTool} from '@fm1box/editor/ui';
import {buildDocModel} from './model';
import {registerDocProfile,getDocStyle,BASE_CSS} from './styles';
import type {DocProfile} from './profiles';

const EXAMPLE='# Your product\n\nDocumentation that grows with your product.\n\n## Getting started\n\n- Create a workspace\n- Configure your tools\n\n## Controls\n\n| Control | Action |\n| --- | --- |\n| Search | Find a topic |\n\n## Updates\n\nDescribe what changed and how to use it.';

/** Manage portable documentation styles with live previews, project application and data/package exports.
 * Style changes affect presentation only. Preview content can be replaced with any unrelated product's Markdown.
 */
export function DocumentationStyleLibrary(){
  const [profiles,setProfiles]=useState<DocProfile[]>([]),[edit,setEdit]=useState<DocProfile|null>(null),[markdown,setMarkdown]=useState(EXAMPLE),[message,setMessage]=useState(''),[busy,setBusy]=useState(false);
  /** Reload saved profiles, preserving an explicitly selected profile when supplied. */
  const load=async(id?:string)=>{const r=await callTool<{profiles:DocProfile[]}>('docs.styles',{});setProfiles(r.profiles);if(id)setEdit(r.profiles.find(p=>p.id===id)??null);};
  useEffect(()=>{void load().catch(e=>setMessage(e.message));},[]);
  /** Run one library action and surface errors without discarding edits. */
  const run=async(action:()=>Promise<void>)=>{setBusy(true);try{await action();}catch(e){setMessage((e as Error).message);}finally{setBusy(false);}};
  const model=useMemo(()=>buildDocModel(markdown,{id:'style-preview',kind:'manual',title:'Documentation preview'}),[markdown]);
  const preview=useMemo(()=>{if(!edit)return null;registerDocProfile({...edit,id:'import-preview'});return getDocStyle('import-preview')!;},[edit]);
  /** Update an editable design token in the preview; persistence requires Save style. */
  const change=(key:keyof DocProfile,value:unknown)=>setEdit(p=>p?{...p,[key]:value}:p);
  return <div style={{display:'flex',height:'100%',minHeight:500,gap:12}} data-testid="doc-style-library">
    <div style={{width:300,overflow:'auto',padding:12,display:'flex',flexDirection:'column',gap:8}}>
      <strong>Documentation styles</strong>
      <select className="fm-input" aria-label="Saved documentation style" title="Choose a saved style to edit or preview; content stays independent of the selected design" value={edit?.id??''} onChange={e=>setEdit(profiles.find(p=>p.id===e.target.value)??null)}><option value="">Choose a saved style</option>{profiles.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select>
      <button className="fm-btn" title="Create a new editable, product-independent style without copying a firmware manual" onClick={()=>setEdit({id:`import-${Date.now().toString(36)}`,name:'My documentation style',base:'readable',accent:'#6d9cff',background:'#161b22',foreground:'#e6edf3',font:'sans',fontSize:16,sections:[],sourceUrl:'',evidence:['User-created documentation style.']})}>New style</button>
      {edit&&<>
        <label>Name<input className="fm-input" aria-label="Style name" title="Name shown in the reusable style library" value={edit.name} onChange={e=>change('name',e.target.value)}/></label>
        <label>Layout<select className="fm-input" aria-label="Style layout" title="Switch the underlying visual layout while keeping the current content" value={edit.base} onChange={e=>change('base',e.target.value)}>{['readable','pdf-manual','feature-index','hotkeys','firmware-card','ledger'].map(v=><option key={v}>{v}</option>)}</select></label>
        {(['accent','background','foreground'] as const).map(k=><label key={k}>{k} <input type="color" aria-label={`Style ${k}`} title={`Change the ${k} colour for this reusable style`} value={edit[k]} onChange={e=>change(k,e.target.value)}/></label>)}
        <label>Typeface<select className="fm-input" aria-label="Style font" title="System font family; no external fonts are loaded" value={edit.font} onChange={e=>change('font',e.target.value)}>{['sans','serif','mono'].map(v=><option key={v}>{v}</option>)}</select></label>
        <label>Text size<input aria-label="Style font size" title="Adjust the documentation text size from 12 to 22 pixels" type="range" min={12} max={22} value={edit.fontSize} onChange={e=>change('fontSize',Number(e.target.value))}/>{edit.fontSize}px</label>
        <button className="fm-btn" disabled={busy} title="Save the edited profile in your persistent library for use in any project" onClick={()=>void run(async()=>{await callTool('docs.style.save',edit);await load(edit.id);setMessage('Style saved.');})}>Save style</button>
        <button className="fm-btn" disabled={busy} title="Save and embed this style in the current project; requires an open project" onClick={()=>void run(async()=>{await callTool('docs.style.save',edit);await callTool('docs.style.apply',{id:edit.id});await load(edit.id);setMessage('Applied to project. Its generated documentation keeps using current project content.');})}>Use in project</button>
        <details><summary title="Review the source and inference evidence behind this style">Style provenance</summary><p>{edit.sourceUrl}</p>{edit.evidence.map((s,i)=><p key={i}>{s}</p>)}{edit.selection&&<p>{edit.selection}</p>}</details>
      </>}
      <button className="fm-btn" disabled={busy} title="Export all saved profiles as a versioned JSON library. Save preview edits first." onClick={()=>void run(async()=>{const r=await callTool<{path:string}>('docs.style.export',{});setMessage(`Exported ${r.path}`);})}>Export style library</button>
      <label title="Import a previously exported JSON library; conflicting ids are copied under new ids">Import style library<input type="file" accept=".json,application/json" aria-label="Import style library" disabled={busy} onChange={e=>{const f=e.target.files?.[0];if(f)void run(async()=>{await callTool('docs.style.import',{library:JSON.parse(await f.text())});await load();setMessage('Style library imported.');});}}/></label>
      <button className="fm-btn" disabled={busy} title="Export a standalone browser viewer package with styles, an embedding API and example; no fBox installation or firmware content is required" onClick={()=>void run(async()=>{const r=await callTool<{path:string}>('docs.package.export',{});setMessage(`Exported ${r.path}`);})}>Export reusable viewer package</button>
      <button className="fm-btn" disabled={busy} title="Regenerate preview content from the current project's latest state" onClick={()=>void run(async()=>{const r=await callTool<{markdown:string}>('docs.generateProject',{kind:'manual',screenshots:false});setMarkdown(r.markdown);setMessage('Preview regenerated from the current project.');})}>Preview current project</button>
      <textarea className="fm-input" aria-label="Style preview content" title="Paste any product's Markdown to test the same design with different content" style={{minHeight:130}} value={markdown} onChange={e=>setMarkdown(e.target.value)}/>
      <p role="status">{message}</p>
    </div>
    <div style={{flex:1,minWidth:0,overflow:'auto'}}><style>{BASE_CSS}</style>{preview?<preview.Component doc={model} mode="app"/>:<p>Select or create a style. From a firmware's Documentation tab, use Save this style to capture a manual or selected section.</p>}</div>
  </div>;
}

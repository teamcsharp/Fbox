import {useState} from 'react';
import {Button,callTool,getProject,useDialog,toast,useSelection} from '@fm1box/editor/ui';
let target='Application';
/** Capture one clicked UI target without activating it. Escape cancels picking. */
export function pickRequestTarget(){
  const stop=()=>{document.removeEventListener('click',click,true);document.removeEventListener('keydown',key,true);};
  const key=(e:KeyboardEvent)=>{if(e.key==='Escape'){e.preventDefault();stop();}};
  const click=(e:MouseEvent)=>{e.preventDefault();e.stopPropagation();stop();const el=e.target as HTMLElement;const node=el.closest('[data-testid],[aria-label],[title]')??el;target=JSON.stringify({element:node.getAttribute('data-testid')??node.tagName,label:node.getAttribute('aria-label')??node.getAttribute('title')??node.textContent?.slice(0,180),selection:useSelection.getState(),project:getProject()?.name});useDialog.getState().show('shell.request');};
  toast('Choose a request target',{detail:'Click any part of the app. Escape cancels.'});
  setTimeout(()=>{document.addEventListener('click',click,true);document.addEventListener('keydown',key,true);},0);
}
export function RequestDialog(){
  const [text,setText]=useState(''),[status,setStatus]=useState(''),[busy,setBusy]=useState(false);
  const submit=async(run:boolean)=>{setBusy(true);try{const saved=await callTool<{id:string}>('app.request.save',{text,context:target});setStatus(`Saved ${saved.id} locally.`);if(run){const task=await callTool<{taskId:string}>('agent.startTask',{goal:`User request: ${text}\nUI context: ${target}`.slice(0,4000)});setStatus(`Saved and started assistant task ${task.taskId}. Follow it in Assistant.`);}}catch(e){setStatus((e as Error).message);}finally{setBusy(false);}};
  return <div className="fm-col" style={{gap:10}} data-testid="request-dialog"><p className="fm-muted">Request an edit, explanation, feature or fix for the selected part of the app.</p><details><summary>Selected context</summary><pre style={{whiteSpace:'pre-wrap'}}>{target}</pre></details><textarea className="fm-input" aria-label="Your request" rows={6} maxLength={4000} value={text} onChange={e=>setText(e.target.value)}/><div className="fm-row"><Button disabled={busy||!text.trim()} onClick={()=>void submit(false)}>Save request</Button><Button disabled={busy||!text.trim()} onClick={()=>void submit(true)}>Save &amp; ask assistant</Button></div><p role="status">{status}</p><p className="fm-muted">Saving works offline. Asking the assistant requires a configured model.</p></div>;
}

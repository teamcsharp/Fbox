/** Standalone browser entry point. No Electron, fBox bridge, network or project APIs are imported. */
import {useState} from 'react';
import {createRoot} from 'react-dom/client';
import {buildDocModel,filterDoc,type DocKind} from './model';
import {BASE_CSS,getDocStyle,listDocStyles,registerDocProfile} from './styles';
import {renderDocHtml} from './export';
import type {DocProfile} from './profiles';
export interface DocumentationOptions {markdown:string;title?:string;kind?:DocKind;style?:string;profiles?:DocProfile[]}
/** Render dynamic presentation controls over supplied, product-independent documentation content. */
function Viewer({options,onStyle}:{options:DocumentationOptions;onStyle:(id:string)=>void}){
  const [style,setStyle]=useState(options.style??'readable'),[query,setQuery]=useState(''),[size,setSize]=useState(16);
  const model=buildDocModel(options.markdown,{title:options.title,kind:options.kind??'manual'});
  const design=getDocStyle(style)??getDocStyle('readable')!,Content=design.Component;
  return <section className="documentation-viewer"><style>{BASE_CSS+design.exportCss+`.documentation-viewer{font-family:system-ui}.documentation-toolbar{display:flex;flex-wrap:wrap;gap:12px;padding:12px;background:#20252e;color:#fff}.documentation-toolbar input,.documentation-toolbar select{font:inherit}.documentation-body .fmd-root{font-size:${size}px}`}</style>
    <div className="documentation-toolbar"><label>Style <select aria-label="Documentation style" title="Change presentation without changing content" value={design.id} onChange={e=>{setStyle(e.target.value);onStyle(e.target.value);}}>{listDocStyles().filter(s=>s.id!=='import-preview').map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label><input aria-label="Search documentation" title="Filter document content" placeholder="Search documentation" value={query} onChange={e=>setQuery(e.target.value)}/><label>Text size <input aria-label="Documentation text size" title="Adjust text size live" type="range" min={12} max={24} value={size} onChange={e=>setSize(Number(e.target.value))}/></label></div>
    <div className="documentation-body"><Content doc={filterDoc(model,{query})} mode="app"/></div>
  </section>;
}
/** Mount documentation for any product; returns update, exportHtml and destroy lifecycle methods.
 * @param element Host DOM element; the embedding product controls size and lifetime.
 * @param initial Markdown, title, kind, starting style and optional data-only profiles.
 * @throws Invalid profile data or an invalid mount target. Performs no network requests or telemetry.
 * @example const v=createDocumentationViewer(node,{markdown:'# Product'}); v.update({markdown:'# Updated'});
 */
export function createDocumentationViewer(element:HTMLElement,initial:DocumentationOptions){
  let options={...initial};let revision=0;const root=createRoot(element);
  /** Validate styles and render; a requested style change resets presentation controls only. */
  const render=()=>{options.profiles?.forEach(registerDocProfile);root.render(<Viewer key={revision} options={options} onStyle={id=>{options.style=id;}}/>);};
  render();
  return {
    /** Replace supplied fields, preserving omitted content and controls. */
    update(next:Partial<DocumentationOptions>){if(next.style&&next.style!==options.style)revision++;options={...options,...next};render();},
    /** Return static self-contained HTML; the exported module supplies the dynamic viewer separately. */
    exportHtml(){return renderDocHtml(buildDocModel(options.markdown,{title:options.title,kind:options.kind??'manual'}),options.style??'readable');},
    /** Release mounted elements and event handlers when the host removes the viewer. */
    destroy(){root.unmount();},
  };
}
export {buildDocModel,registerDocProfile,listDocStyles};
export type {DocProfile};

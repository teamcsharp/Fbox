/** Screen-only firmware emulator with optional Big Screen hardware display. */
import {useEffect,useRef,useState} from 'react';
import {callTool,openContextMenu,useDialog} from '@fm1box/editor/ui';
import {TwinDeviceView,SourcePicker,twinCss,encodeSource,GlobalVolume,useSources} from './ui';
import {usePipWindowDrag,type PipEdge} from './pip-window';
import {getTwinEngine,useTwin} from './engine';
import {computerKeyToControl} from './controls';
import {bigScreenFrame,bigScreenKey,startBigScreen,stopBigScreen,useBigScreen} from './bigscreen';

/** Reuse the active firmware/audio session; physical display capability never gates emulation.
 * Alt chrome reports actual changed-canvas updates; it does not count physical Big Screen frames.
 * Volume appears only while the pointer is over its top-right hit area. F5 checkpoints the binary scene before rebuilding. */
export function MiniPlayer(){
  const [view,setView]=useState<'emulator'|'device'>('emulator'),[message,setMessage]=useState(''),[source,setSource]=useState(''),[controls,setControls]=useState(false);
  const [hovered,setHovered]=useState(false),drag=usePipWindowDrag(setMessage);
  const live=useBigScreen(),status=useTwin(s=>s.status),error=useTwin(s=>s.error),label=useTwin(s=>s.sourceLabel);
  const activeSource=useTwin(s=>s.source);
  const displayHz=useTwin(s=>s.perf.displayHz);
  const available=useSources(),latestSources=useRef(available);latestSources.current=available;
  useEffect(()=>{if(status==='off'||status==='error')setSource('');else if(status==='running')setSource(encodeSource(activeSource));},[activeSource,status]);
  const root=useRef<HTMLDivElement>(null),canvas=useRef<HTMLCanvasElement>(null),held=useRef(new Set<number>()),timer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
  /** Return keyboard focus to playable pixels after selection or hiding chrome. */
  const focusDisplay=()=>root.current?.querySelector<HTMLElement>('[data-testid="twin-stage"], [data-testid="bigscreen-canvas"]')?.focus();
  /** Show chrome for five seconds, then fade it without changing the LCD geometry. */
  const reveal=()=>{clearTimeout(timer.current);setControls(true);timer.current=setTimeout(()=>{focusDisplay();setControls(false);},5000);};
  useEffect(()=>{
    /** Alt reveals chrome instead of activating native menus or firmware keys. */
    const alt=(event:KeyboardEvent)=>{if(event.key==='Alt'){event.preventDefault();event.stopImmediatePropagation();if(event.type==='keydown'&&!event.repeat)reveal();}};
    window.addEventListener('keydown',alt,true);window.addEventListener('keyup',alt,true);focusDisplay();
    return()=>{clearTimeout(timer.current);window.removeEventListener('keydown',alt,true);window.removeEventListener('keyup',alt,true);};
  },[]);
  /** Keep action errors visible in revealed chrome without stopping valid firmware. */
  const run=async(action:()=>Promise<unknown>)=>{setMessage('');try{await action();}catch(error){setMessage(String(error));}};
  /** Release physical notes on blur, mode changes and exit. */
  const release=()=>{for(const note of held.current)bigScreenKey(note,false);held.current.clear();};
  useEffect(()=>{void startBigScreen().catch(()=>undefined);return()=>{release();stopBigScreen();};},[]);
  useEffect(()=>{const ctx=canvas.current?.getContext('2d');if(!ctx)return;const frame=ctx.createImageData(240,240);for(let i=0;i<57600;i++){const c=bigScreenFrame.pixels[i]!,r=(c>>11)&31,g=(c>>5)&63,b=c&31;frame.data.set([(r<<3)|(r>>2),(g<<2)|(g>>4),(b<<3)|(b>>2),255],i*4);}ctx.putImageData(frame,0,0);},[live.revision,view]);
  /** Pasted links queue bounded conversion for the active firmware; playback waits for track review. */
  const media=(url='')=>useDialog.getState().show('music.workbench',{source:url,autoImport:!!url,firmwareId:activeSource?.kind==='library'?activeSource.firmwareId:undefined,firmwareLabel:label??undefined,target:view==='device'?'hardware':'twin'});
  /** Quiet the physical port before opening the website updater. */
  const hub=()=>{release();stopBigScreen();void run(()=>callTool('hub.portal.open'));};
  /** Cached firmware selection always boots the virtual player, never flashes hardware. */
  const cached=(path:string)=>{release();setSource(`file:${path}`);setView('emulator');void run(async()=>{await getTwinEngine().start({kind:'file',path});focusDisplay();});};
  /** Open a scrollable firmware submenu inside even a small PiP, retaining versions and cached hashes. Picks only boot the local emulator. */
  const downloaded=(point:{x:number;y:number})=>{
    const {sources,error,reload}=latestSources.current;
    const entries=[];
    for(const fw of sources?.library??[])for(const version of fw.versions)entries.push({id:`pip-fw-${fw.id}-${version}`,label:`${fw.name} ${version}`,title:`Emulate downloaded ${fw.name} ${version} locally in PiP`,checked:activeSource?.kind==='library'&&activeSource.firmwareId===fw.id&&activeSource.version===version,onSelect:()=>{release();setView('emulator');void run(async()=>{await getTwinEngine().start({kind:'library',firmwareId:fw.id,version});focusDisplay();});}});
    const seen=new Set<string>();
    for(const fw of sources?.cached??[]){if(fw.kind!=='firmware'||seen.has(fw.path))continue;seen.add(fw.path);entries.push({id:`pip-cache-${fw.sha256}`,label:`${fw.name} ${fw.version} (${fw.sha256.slice(0,8)})`,title:`Emulate cached firmware: ${fw.path}`,checked:activeSource?.kind==='file'&&activeSource.path===fw.path,onSelect:()=>cached(fw.path)});}
    openContextMenu(point,[{label:'Back to PiP menu',onSelect:()=>showMenu(point)},{separator:true},...entries,...(!entries.length?[{label:error||(!sources?'Loading firmware list...':'No downloaded firmware yet'),disabled:true}]:[]),{separator:true},{label:'Refresh firmware list',title:'Refresh locally downloaded and mirrored cache versions, then reopen this submenu',onSelect:()=>{reload();reveal();}},{label:'Browse / sync firmware cache...',onSelect:()=>useDialog.getState().show('twin.firmwareCache',{onPick:cached,onRefresh:reload})}]);
  };
  /** Keep source selection, updating and restoration reachable while chrome is hidden. */
  const showMenu=(point:{x:number;y:number})=>openContextMenu(point,[
    {id:'pip-downloaded-firmware',label:'Downloaded firmware >',title:'Select any downloaded library or cached firmware version to emulate in PiP',onSelect:()=>downloaded(point)},
    {id:'pip-convert-source',label:'Convert firmware source to WebAssembly...',title:'Open the Hub converter: supported source and Hub sign-in required; original binary stays selected',onSelect:()=>void run(()=>callTool('hub.portal.open',{page:'convert'}))},
    {id:'pip-play-wasm',label:'Play converted FM-1 .wasm...',title:'Opt-in converted playback in PiP; choose the .wasm extracted from a compatible conversion package',onSelect:()=>root.current?.querySelector<HTMLInputElement>('[data-testid="twin-open-wasm"]')?.click()},
    {label:'Show controls (Alt)',onSelect:reveal},
    {label:'Terminal & Profiler (Ctrl+Shift+T)',onSelect:()=>useDialog.getState().show('shell.terminal')},
    {label:'Emulated firmware display',onSelect:()=>{release();setView('emulator');}},
    {label:live.receiving?'Connected FM-1 — live Big Screen':'Connected display — waiting for compatible firmware',disabled:!live.receiving,onSelect:()=>{release();setView('device');}},
    {label:'Reconnect / probe Big Screen',onSelect:()=>void run(()=>startBigScreen())},
    {label:live.linked?'Stop MIDI-linked emulator':'Link device MIDI to emulator (not screen cloning)',onSelect:()=>useBigScreen.setState({linked:!live.linked})},
    {label:'Firmware cache / versions…',onSelect:()=>useDialog.getState().show('twin.firmwareCache',{onPick:cached})},
    {label:'Firmware Hub / update FM-1…',onSelect:hub},
    {label:'Flash downloaded firmware…',onSelect:()=>{release();stopBigScreen();useDialog.getState().show('bridge.flash');}},
    {label:'Media link → tracks…',onSelect:()=>media()},
    {label:'Stop music',onSelect:()=>{release();void run(()=>callTool('music.stop'));}},
    {label:'Return to full studio',onSelect:()=>void run(()=>callTool('app.pip',{enabled:false}))}
  ]);
  /** Refresh the local catalogue whenever the context menu opens; no network scan or hardware write occurs. */
  const menu=(event:React.MouseEvent)=>{event.preventDefault();available.reload();showMenu({x:event.clientX,y:event.clientY});};
  const feedback=message||error||(status==='starting'?'Loading firmware…':view==='device'?live.error||live.sound:status==='running'?`${label??'Firmware'} · ${useTwin.getState().tier==='source-wasm'?'Converted WebAssembly':useTwin.getState().tier==='binary-emu'?'Original binary emulation':'Project simulation'}`:'Alt: choose firmware · right-click for options');
  const needsFirmware=view==='emulator'&&status!=='running';
  return <div ref={root} data-testid="mini-player" onContextMenu={menu} onPaste={e=>{if((e.target as HTMLElement).closest('input,textarea'))return;const text=e.clipboardData.getData('text').trim();if(/^https:\/\//i.test(text)){e.preventDefault();media(text);}}} style={{position:'relative',width:'100%',height:'100%',minHeight:0,overflow:'hidden',borderRadius:5,background:'#000'}}>
    <style>{twinCss+`
      .twin-compact .twin-face > :not(canvas){display:none}
      .twin-compact .twin-face{padding:0;background:#000;border-radius:0;box-shadow:none}
      .twin-compact{background:#000}
      .twin-compact:focus-visible{box-shadow:none}
      .pip-chrome{position:absolute;left:0;right:0;z-index:3;padding:7px;background:rgba(20,23,28,.93);opacity:0;visibility:hidden;pointer-events:none;transition:opacity .4s ease,visibility 0s .4s}
      .pip-chrome[data-visible="true"]{opacity:1;visibility:visible;pointer-events:auto;transition:opacity .15s ease}
      .pip-row{display:flex;align-items:center;gap:5px;min-width:0}
      .pip-row .fm-select{flex:1;min-width:0;width:0}
      .pip-drag{height:18px;-webkit-app-region:drag;user-select:none;flex:1}
      .pip-volume-area{position:absolute;top:7px;right:82px;width:calc(100% - 140px);max-width:175px;height:26px;z-index:5;-webkit-app-region:no-drag}
      .pip-volume{padding:2px 4px;border-radius:4px;background:rgba(20,23,28,.93)}
      .pip-volume label{width:100%}.pip-volume input{flex:1;min-width:20px;width:40px!important}
      .pip-resize{position:absolute;z-index:6;touch-action:none}
      .pip-resize-n,.pip-resize-s{left:16px;right:16px;height:12px;cursor:ns-resize}
      .pip-resize-n{top:0}.pip-resize-s{bottom:0}
      .pip-resize-e,.pip-resize-w{top:16px;bottom:16px;width:12px;cursor:ew-resize}
      .pip-resize-e{right:0}.pip-resize-w{left:0}
      .pip-resize-ne,.pip-resize-nw,.pip-resize-se,.pip-resize-sw{width:16px;height:16px}
      .pip-resize-ne{top:0;right:0;cursor:nesw-resize}.pip-resize-nw{top:0;left:0;cursor:nwse-resize}
      .pip-resize-se{bottom:0;right:0;cursor:nwse-resize}.pip-resize-sw{bottom:0;left:0;cursor:nesw-resize}
    `}</style>
    <div style={{position:'absolute',inset:0}} onPointerDown={e=>drag.begin(e,'move')} onPointerMove={drag.move} onPointerUp={drag.end} onPointerCancel={drag.cancel} tabIndex={view==='device'?0:undefined} aria-label="PiP FM-1 display" title="Drag the display to move PiP; drag any edge or corner to resize. Click to play with the keyboard." onBlur={release} onKeyDown={e=>{if(view!=='device'||e.ctrlKey||e.altKey||e.metaKey)return;const control=computerKeyToControl(e.code);if(control){e.preventDefault();const note=53+Number(control.slice(4));if(!e.repeat){bigScreenKey(note,true);held.current.add(note);}}}} onKeyUp={e=>{if(view!=='device')return;const control=computerKeyToControl(e.code);if(control){const note=53+Number(control.slice(4));bigScreenKey(note,false);held.current.delete(note);}}}>
      {view==='device'?<canvas ref={canvas} tabIndex={0} width={240} height={240} data-testid="bigscreen-canvas" style={{width:'100%',height:'100%',objectFit:'contain',imageRendering:'pixelated'}}/>:<TwinDeviceView compact/>}
    </div>
    <div className="pip-chrome" data-testid="pip-controls" data-visible={controls||needsFirmware} inert={!controls&&!needsFirmware} style={{top:0}}>
      <div className="pip-row"><span className="pip-drag" title="Drag to move PiP. Resize from its edges. Alt reveals controls for five seconds. F5 rebuilds and restores this firmware scene.">fBox</span><button className="fm-btn" title="Restore the full studio without stopping firmware" onClick={()=>void run(()=>callTool('app.pip',{enabled:false}))}>↗</button><button className="fm-btn" title="Close fBox normally" onClick={()=>void run(()=>callTool('app.window',{action:'close'}))}>×</button></div>
      <div className="pip-row" onChangeCapture={()=>{release();setView('emulator');}}><SourcePicker value={source} onChange={(value,ref)=>{release();setSource(value);setView('emulator');void run(async()=>{await getTwinEngine().start(ref);focusDisplay();});}}/></div>
      {needsFirmware&&<small role="status">{status==='off'&&!message?'Choose firmware to start playing':feedback}</small>}
      <div className="pip-row"><button className="fm-btn" aria-label="Connected FM-1 display" title={live.receiving?'Switch between live FM-1 pixels and local emulation.':`Local emulation remains available. ${live.error||'Click to probe Big Screen support.'}`} onClick={()=>{release();if(live.receiving)setView(view==='device'?'emulator':'device');else void run(()=>startBigScreen());}}>▣ {live.connected?'FM-1':'Connect'}</button><button className="fm-btn" title="Open the actual Firmware Hub to browse and install firmware" onClick={hub}>FH</button></div>
    </div>
    <div className="pip-chrome" data-testid="pip-footer" data-visible={controls} inert={!controls} style={{bottom:0}}>
      <div className="pip-row"><button className="fm-btn" title="Paste a media link and arrange sample/MIDI tracks" onClick={()=>media()}>Link → tracks</button><button className="fm-btn" title="Play a quiet four-bar pattern on the displayed target" onClick={()=>void run(()=>callTool('music.autoplay',{target:view==='device'?'hardware':'twin'}))}>Play</button><button className="fm-btn" title="Release held keys and stop music" onClick={()=>{release();void run(()=>callTool('music.stop'));}}>Stop</button><button className="fm-btn" title="Power off emulated firmware" onClick={()=>void run(()=>getTwinEngine().stop())}>⏻</button></div>
      <small role="status">{feedback}</small>{view==='emulator'&&status==='running'&&<small title="Changed firmware images submitted to the display per second. Static screens can read zero; this is not monitor refresh rate."> · LCD {Math.round(displayHz)}/s</small>}<div><small>Z to /: white keys; A to ': black keys; Q/W: octave +/-; 1-8 + wheel: knobs; Alt: controls</small></div>
    </div>
    <div className="pip-volume-area" data-testid="pip-volume-area" title="Hover here to adjust application volume" onMouseEnter={()=>setHovered(true)} onMouseLeave={()=>setHovered(false)}>
      <div className="pip-volume" data-testid="pip-volume" hidden={!hovered} inert={!hovered}><GlobalVolume/></div>
    </div>
    {(['n','s','e','w','ne','nw','se','sw'] as PipEdge[]).map(edge=><div key={edge} className={`pip-resize pip-resize-${edge}`} data-testid={`pip-resize-${edge}`} title="Drag to resize PiP" onPointerDown={e=>drag.begin(e,edge)} onPointerMove={drag.move} onPointerUp={drag.end} onPointerCancel={drag.cancel}/>)}
  </div>;
}

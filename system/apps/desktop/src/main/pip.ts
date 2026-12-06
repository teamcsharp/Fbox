/** Compact window lifecycle keeps the same renderer and audio session alive. */
import type {BrowserWindow,Rectangle} from 'electron';
import {z} from 'zod';
import {defineTool,type HostServices,type ToolRegistry} from '@fm1box/tools';
export interface PipRestartState { enabled:boolean; bounds:Rectangle; studio:{bounds:Rectangle;maximized:boolean;minimum:number[];top:boolean}|null }
/** Toggle a resizable always-on-top player and restore original bounds, minimum size and maximization. */
export function registerPipTools(registry:ToolRegistry,host:HostServices,getWindow:()=>BrowserWindow|null){
  registry.register(defineTool({name:'app.window',family:'app',version:'1.0.0',permissions:[],description:'Minimize, toggle maximize or normally close the app window; closing follows the normal save lifecycle.',input:z.object({action:z.enum(['minimize','maximize','close'])}),handler:i=>{const win=getWindow();if(!win)throw Error('Application window is unavailable.');if(i.action==='close')setTimeout(()=>win.close(),50);else if(i.action==='minimize')win.minimize();else if(win.isMaximized())win.unmaximize();else win.maximize();return {ok:true};}}));
  for(const action of ['start','stop','status'] as const)registry.register(defineTool({name:`bigscreen.${action}`,family:'bigscreen',version:'1.0.0',readOnly:action==='status',permissions:action==='start'?['device.read']:[],description:`${action} the live Big Screen v1/v2 display stream. Requires compatible firmware; never installs firmware.`,input:z.object({inputId:z.string().optional(),outputId:z.string().optional()}),handler:i=>host.callRenderer(`bigscreen.${action}`,i)}));
  let saved:{bounds:Rectangle;maximized:boolean;minimum:number[];top:boolean}|null=null;
  registry.register(defineTool({name:'app.pip.geometry',family:'app',version:'1.0.0',permissions:[],description:'Move or resize the active PiP by pointer deltas in desktop coordinates; retains minimum size, firmware and audio.',input:z.object({edge:z.enum(['move','n','s','e','w','ne','nw','se','sw']),dx:z.number().min(-10000).max(10000),dy:z.number().min(-10000).max(10000)}),handler:i=>{
    const win=getWindow();if(!win||!saved)throw Error('PiP must be open before moving or resizing it.');
    const b=win.getBounds(),[minWidth,minHeight]=win.getMinimumSize(),dx=Math.round(i.dx),dy=Math.round(i.dy);
    if(i.edge==='move'){b.x+=dx;b.y+=dy;}else{
      if(i.edge.includes('e'))b.width=Math.max(minWidth!,b.width+dx);
      if(i.edge.includes('s'))b.height=Math.max(minHeight!,b.height+dy);
      if(i.edge.includes('w')){const width=Math.max(minWidth!,b.width-dx);b.x+=b.width-width;b.width=width;}
      if(i.edge.includes('n')){const height=Math.max(minHeight!,b.height-dy);b.y+=b.height-height;b.height=height;}
    }
    win.setBounds(b);return win.getBounds();
  }}));
  let shapedWindow:BrowserWindow|null=null;
  /** Apply a five-pixel rounded native region on Windows; reapply on resize and clear on studio restore. */
  const shape=()=>{const win=getWindow();if(!win||win.isDestroyed()||process.platform!=='win32')return;if(!saved){win.setShape([]);return;}const [width,height]=win.getSize();const rects:Rectangle[]=[{x:0,y:5,width,height:Math.max(1,height-10)}];for(let y=0;y<5;y++){const inset=Math.ceil(5-Math.sqrt(25-(4.5-y)**2));rects.push({x:inset,y,width:width-2*inset,height:1},{x:inset,y:height-1-y,width:width-2*inset,height:1});}win.setShape(rects);};
  registry.register(defineTool({name:'app.pip',family:'app',version:'1.0.0',permissions:[],description:'Toggle the compact always-on-top FM-1 player without restarting firmware. Restore the previous window on exit.',input:z.object({enabled:z.boolean()}),handler:async i=>{
    const win=getWindow();if(!win)throw Error('Application window is unavailable.');
    if(shapedWindow!==win){shapedWindow=win;win.on('resize',shape);}
    if(i.enabled&&!saved){saved={bounds:win.getNormalBounds(),maximized:win.isMaximized(),minimum:win.getMinimumSize(),top:win.isAlwaysOnTop()};win.unmaximize();win.setMinimumSize(240,240);win.setBounds({...saved.bounds,width:440,height:440});win.setAlwaysOnTop(true);}
    if(!i.enabled&&saved){win.setAlwaysOnTop(saved.top);win.setMinimumSize(saved.minimum[0]!,saved.minimum[1]!);win.setBounds(saved.bounds);if(saved.maximized)win.maximize();saved=null;}
    shape();await host.callRenderer('app.pip',{enabled:i.enabled});return {enabled:i.enabled};
  }}));
  return {
    /** Capture both compact bounds and the studio rectangle hidden behind PiP. */
    capture:():PipRestartState=>({enabled:!!saved,bounds:getWindow()!.getBounds(),studio:saved}),
    /** Restore native PiP geometry and renderer mode without touching a firmware or physical device. */
    restore:async(state:PipRestartState)=>{
      const win=getWindow();if(!win||!state.enabled||!state.studio)return;
      saved=state.studio;win.unmaximize();win.setMinimumSize(240,240);win.setBounds(state.bounds);win.setAlwaysOnTop(true);
      if(shapedWindow!==win){shapedWindow=win;win.on('resize',shape);}shape();
      await host.callRenderer('app.pip',{enabled:true});
    },
  };
}

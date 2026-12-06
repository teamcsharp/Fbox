import {app,BrowserWindow,Menu,dialog,session,type WebContents} from 'electron';
import {randomUUID,createHash} from 'node:crypto';
import {mkdir,readFile,writeFile,stat} from 'node:fs/promises';
import {join} from 'node:path';
import {parseFwsc} from '@fm1box/hub';
import {z} from 'zod';
import {defineTool,fail,type ToolRegistry} from '@fm1box/tools';
import {registerIsolatedSession,SECURE_WEB_PREFERENCES} from './security';

export const HUB_HOME='https://thefirmwarehub.com/';
/** True only for HTTPS Hub origins permitted to request MIDI; arbitrary maker sites never inherit device access. */
export function isHubOrigin(url:string):boolean {
  try{const u=new URL(url);return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&['thefirmwarehub.com','www.thefirmwarehub.com','play.thefirmwarehub.com'].includes(u.hostname);}catch{return false;}
}
/** Permit public HTTPS browser navigation; local files, app schemes, custom protocols and embedded credentials are rejected. */
export function isPortalUrl(url:string):boolean {
  try{const u=new URL(url);return u.protocol==='https:'&&!u.username&&!u.password&&!/^(localhost|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|\[)/i.test(u.hostname);}catch{return false;}
}

/**
 * Register the actual Hub website browser. Remote pages have a fresh memory-only session, no preload,
 * no fBox IPC and no Node. MIDI/SysEx is granted only after a native user decision for the top-level Hub
 * origin. The site's own Install actions control updates; this tool never selects or flashes firmware.
 * Network is blocked and the window closes when strict offline becomes active. Returns no page content.
 */
export function registerHubPortalTools(registry:ToolRegistry,opts:{getWindow:()=>BrowserWindow|null;offline:()=>boolean}):void {
  let portal:BrowserWindow|null=null;
  const captures:Array<{url:string;sha256?:string;error?:string}>=[];
  /** Validate captured firmware bytes before library ingestion. Never record unrelated response bodies or change hardware. */
  const retain=async(bytes:Buffer,url:string)=>{try{if(bytes.length>16*1024*1024)throw Error('Firmware response exceeds 16 MiB.');parseFwsc(bytes,{strict:false});const sha256=createHash('sha256').update(bytes).digest('hex');if(captures.some(item=>item.sha256===sha256))return;const dir=join(app.getPath('userData'),'cache','portal-firmware');await mkdir(dir,{recursive:true});const path=join(dir,sha256+'.fwsc');await writeFile(path,bytes);const result=await registry.invoke('hub.importLocal',{path,fileName:new URL(url).pathname.split('/').pop()||'portal.fwsc'},{source:'system'});if(!result.ok)throw Error(result.error.message);captures.push({url,sha256});}catch(error){captures.push({url,error:String(error)});}if(captures.length>100)captures.shift();};
  registry.register(defineTool({name:'hub.portal.status',family:'hub',version:'1.0.0',permissions:[],readOnly:true,description:'Report firmware responses retained from the isolated Hub portal and explicit capture failures. Acquisition is not proof that a hardware installation completed.',input:z.object({}),handler:()=>({open:!!portal&&!portal.isDestroyed(),captures})}));
  registry.register(defineTool({name:'hub.portal.open',family:'hub',version:'1.0.0',permissions:['network'],
    description:'Open/focus the isolated Firmware Hub browser, optionally at its source converter or Web Player. Conversion needs supported source and a Hub account; no conversion job, upload or device write starts automatically.',input:z.object({page:z.enum(['home','convert','player']).optional().describe('Explicit destination; omitted focuses the existing page.')}),
    handler:async({page})=>{
      const destination=page==='convert'?'https://thefirmwarehub.com/convert/':page==='player'?'https://play.thefirmwarehub.com/':HUB_HOME;
      if(opts.offline())fail('offline','Turn off strict offline mode to open The Firmware Hub.');
      if(portal&&!portal.isDestroyed()){if(page)await portal.loadURL(destination);portal.show();portal.focus();return {opened:true,url:portal.webContents.getURL()};}
      const ses=session.fromPartition(`fbox-hub-${randomUUID()}`),grants=new Set<string>();
      /** Harden the remote browser without weakening the default app session. Popups navigate this same isolated window. */
      const harden=(wc:WebContents)=>{
        wc.on('will-navigate',(event,url)=>{if(!isPortalUrl(url))event.preventDefault();});
        wc.on('will-redirect',(event,url)=>{if(!isPortalUrl(url))event.preventDefault();});
        wc.on('will-attach-webview',event=>event.preventDefault());
        wc.setWindowOpenHandler(({url})=>{if(isPortalUrl(url))void wc.loadURL(url).catch(()=>{});return {action:'deny'};});
      };
      registerIsolatedSession(ses,harden);
      const win=new BrowserWindow({parent:opts.getWindow()??undefined,width:1240,height:850,minWidth:720,minHeight:480,show:false,title:'The Firmware Hub | fBox',backgroundColor:'#171a1f',webPreferences:{...SECURE_WEB_PREFERENCES,session:ses}});
      portal=win;
      const pending=new Map<string,string>();
      // Native DevTools networking observes bytes already requested by the page; there is no page script or app bridge.
      try{win.webContents.debugger.attach('1.3');
      win.webContents.debugger.on('message',(_event,method,params)=>{
        if(method==='Network.responseReceived'&&params.response.status===200&&/\.fwsc(?:[?#]|$)/i.test(params.response.url)&&pending.size<32)pending.set(params.requestId,params.response.url);
        if(method==='Network.loadingFailed')pending.delete(params.requestId);
        if(method==='Network.loadingFinished'&&pending.has(params.requestId)){const url=pending.get(params.requestId)!;pending.delete(params.requestId);if(params.encodedDataLength>16*1024*1024){captures.push({url,error:'Response exceeds capture limit'});return;}void win.webContents.debugger.sendCommand('Network.getResponseBody',{requestId:params.requestId}).then(body=>retain(Buffer.from(body.body,body.base64Encoded?'base64':'utf8'),url),error=>captures.push({url,error:String(error)}));}
      });
      void win.webContents.debugger.sendCommand('Network.enable',{maxTotalBufferSize:64*1024*1024,maxResourceBufferSize:20*1024*1024}).catch(error=>captures.push({url:HUB_HOME,error:String(error)}));
      }catch(error){captures.push({url:HUB_HOME,error:`Firmware capture unavailable: ${error}`});}
      win.webContents.setAudioMuted(true);
      /** Check both requesting and top-level origins, so cross-origin frames cannot borrow a MIDI grant. */
      const eligible=(wc:WebContents|null,url:string)=>!!wc&&wc===win.webContents&&isHubOrigin(url)&&new URL(url).origin===new URL(wc.getURL()).origin&&!opts.offline();
      ses.setPermissionCheckHandler((wc,permission,origin,details)=>eligible(wc,origin)&&details.isMainFrame!==false&&['midi','midiSysex'].includes(permission)&&grants.has(new URL(origin).origin));
      ses.setPermissionRequestHandler((wc,permission,callback,details)=>{
        const url=details.requestingUrl??wc.getURL();
        if(!eligible(wc,url)||details.isMainFrame===false||!['midi','midiSysex'].includes(permission)){callback(false);return;}
        const origin=new URL(url).origin;
        if(grants.has(origin)){callback(true);return;}
        void dialog.showMessageBox(win,{type:'question',title:'Connect Firmware Hub to MIDI',message:`Allow ${origin} to access MIDI devices and SysEx?`,detail:'This lets the website connect to your FM-1 and install firmware when you use its Install controls. Only grant access while you intend to use the Hub. Closing this window clears the grant.',buttons:['Allow MIDI','Cancel'],defaultId:1,cancelId:1}).then(result=>{const allow=result.response===0&&!win.isDestroyed()&&eligible(wc,url);if(allow)grants.add(origin);callback(allow);},()=>callback(false));
      });
      ses.setDevicePermissionHandler(()=>false);
      ses.webRequest.onBeforeRequest((details,callback)=>callback({cancel:opts.offline()||!(isPortalUrl(details.url)||/^(blob:|data:)/.test(details.url))}));
      ses.on('will-download',(_event,item)=>{item.setSaveDialogOptions({title:'Save Firmware Hub download',defaultPath:item.getFilename()});item.once('done',(_done,state)=>{if(state==='completed'&&/\.fwsc$/i.test(item.getFilename()))void stat(item.getSavePath()).then(info=>{if(info.size>16*1024*1024)throw Error('Download exceeds capture limit');return readFile(item.getSavePath());}).then(bytes=>retain(bytes,item.getURL())).catch(error=>captures.push({url:item.getURL(),error:String(error)}));});});
      /** Navigate through the native menu and display recoverable load failures without injecting scripts into the site. */
      const navigate=(url:string)=>void win.loadURL(url).catch(error=>{if(!win.isDestroyed())void dialog.showMessageBox(win,{type:'error',message:'The Firmware Hub could not load',detail:String(error),buttons:['OK']});});
      win.setMenu(Menu.buildFromTemplate([{label:'Firmware Hub',submenu:[
        {label:'All FM-1 firmware',click:()=>navigate(HUB_HOME)},
        {label:'Convert source to WebAssembly (Hub account required)',click:()=>navigate('https://thefirmwarehub.com/convert/')},
        {label:'Groove OS browser demo',click:()=>navigate('https://www.groove-os.com/emu')},
        {label:'Interactive Web Player',click:()=>navigate('https://play.thefirmwarehub.com/')},
        {type:'separator'},{label:'Back',accelerator:'Alt+Left',click:()=>{if(win.webContents.navigationHistory.canGoBack())win.webContents.navigationHistory.goBack();}},
        {label:'Forward',accelerator:'Alt+Right',click:()=>{if(win.webContents.navigationHistory.canGoForward())win.webContents.navigationHistory.goForward();}},
        {label:'Reload',accelerator:'Ctrl+R',click:()=>win.webContents.reload()},
        {label:'Website audio (separate from Twin volume)',type:'checkbox',checked:false,click:item=>win.webContents.setAudioMuted(!item.checked)},
        {label:'Disconnect MIDI / clear permission',click:()=>{grants.clear();win.webContents.reload();}},
        {type:'separator'},{label:'Close Hub window',accelerator:'Ctrl+W',click:()=>win.close()}
      ]}]));
      win.webContents.on('page-title-updated',event=>event.preventDefault());
      win.webContents.on('did-navigate',(_event,url)=>win.setTitle(`Firmware Hub browser | ${new URL(url).origin} | fBox`));
      const timer=setInterval(()=>{if(opts.offline()&&!win.isDestroyed())win.destroy();},500);
      win.on('closed',()=>{clearInterval(timer);grants.clear();if(portal===win)portal=null;void ses.clearStorageData();});
      if(process.env.FM1BOX_E2E==='1')win.showInactive();else win.show();
      navigate(destination);
      return {opened:true,url:destination,note:page==='convert'?'Choose supported source/version and sign in to the Hub to convert. Download its package, extract the .wasm, then select Play converted FM-1 .wasm in PiP. No job was submitted.':'Use the website controls explicitly. Website audio starts muted; no firmware was installed.'};
    }
  }));
}

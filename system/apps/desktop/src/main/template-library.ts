/** Link assimilation: use the Hub's guarded downloader, then retain a data-only source snapshot. */
import {readFile,readdir,mkdir,writeFile,rename,stat,appendFile,copyFile} from 'node:fs/promises';
import {join,extname} from 'node:path';
import {gzipSync,gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {z} from 'zod';
import {defineTool,fail,type HostServices,type ToolRegistry} from '@fm1box/tools';
import {cmd} from '@fm1box/project-model';
import type {HubService} from '@fm1box/hub/node';
import {assimilateDocProfile} from '@fm1box/docs';
import {saveDocProfile} from '@fm1box/docs/node';
import {FIRMWARE_TEMPLATES,listFirmwareTemplates,type SourceManifest} from './firmware-starters';

/** Normalize only supported source/catalogue links; reject credentials and unrelated domains. */
export function parseFirmwareLink(link:string):{repo?:string;ref?:string;hubId?:string} {
  let url:URL; try {url=new URL(link.trim());}catch{return fail('invalid_input','Enter a GitHub repository or Firmware Hub firmware link.');}
  if(url.protocol!=='https:'||url.username||url.password||url.port) fail('invalid_input','Use a public HTTPS link without credentials or a custom port.');
  if(url.hostname.toLowerCase()==='github.com') {
    const parts=url.pathname.replace(/\/+$/,'').split('/').filter(Boolean);
    if(parts.length<2||!parts.slice(0,2).every(p=>/^[\w.-]+$/.test(p))) fail('invalid_input','Invalid GitHub repository link.');
    const repo=parts.slice(0,2).join('/').replace(/\.git$/,'');
    if(parts.length===2) return {repo};
    if(parts[2]==='tree'&&parts.length>3) return {repo,ref:decodeURIComponent(parts.slice(3).join('/'))};
    if(parts[2]==='releases'&&parts[3]==='tag'&&parts.length>4) return {repo,ref:decodeURIComponent(parts.slice(4).join('/'))};
    return fail('invalid_input','Use the repository root, a tree/ref link, or a release-tag link.');
  }
  if(['thefirmwarehub.com','www.thefirmwarehub.com'].includes(url.hostname.toLowerCase())) {
    const slug=/^#fw-([\w-]+)$/.exec(url.hash)?.[1]??/^\/firmware\/([\w-]+)\/?$/.exec(url.pathname)?.[1];
    if(slug) return {hubId:`hub:${slug}`};
  }
  return fail('unsupported','This link is not a supported source link. Use GitHub or a Firmware Hub firmware card; binary-only firmware cannot become editable source.');
}
const TEXT_EXT=new Set(['.c','.h','.cpp','.hpp','.cc','.s','.ld','.py','.sh','.bat','.ps1','.js','.mjs','.ts','.tsx','.json','.md','.txt','.toml','.yaml','.yml','.cmake','.mk','.inc','.in','.cfg','.ini','.css','.html']);
/** Copy bounded text data only, without following links or running project tools. */
export async function collectTemplateSource(root:string) {
  const files:Record<string,string>={};const omitted:string[]=[];let count=0,bytes=0;
  async function walk(dir:string,prefix='') {
    for(const e of await readdir(dir,{withFileTypes:true})) {
      if(['.git','node_modules','.venv','__pycache__','.toolchain'].includes(e.name))continue;
      if(++count>30000) fail('too_large','Source snapshot exceeds 30,000 entries.');
      const path=prefix+e.name,full=join(dir,e.name);
      if(e.isSymbolicLink()){omitted.push(path);continue;}
      if(e.isDirectory()){await walk(full,path+'/');continue;}
      if(!TEXT_EXT.has(extname(e.name).toLowerCase())&&!/^(LICENSE|LICENCE|COPYING|NOTICE|AUTHORS|Makefile|CMakeLists|\.gitmodules)/i.test(e.name)){omitted.push(path);continue;}
      if((await stat(full)).size>4*1024*1024){omitted.push(path);continue;}
      const data=await readFile(full);
      if(data.includes(0)){omitted.push(path);continue;}
      bytes+=data.length;if(bytes>100*1024*1024)fail('too_large','Readable source exceeds 100 MiB.');
      files[path]=data.toString('utf8');
    }
  }
  await walk(root);return {files,omitted,submodules:Object.entries(files).filter(([p])=>p.endsWith('.gitmodules')).map(([p,t])=>`${p}\n${t}\nSubmodules are not included by GitHub source archives.`)};
}
export function registerTemplateLibrary(registry:ToolRegistry,host:HostServices,hub:HubService|null) {
  let importing=false;
  registry.register(defineTool({name:'app.request.save',family:'app',version:'1.0.0',permissions:['fs.write'],description:'Save a contextual user request locally without sending it to a model or external service.',input:z.object({text:z.string().trim().min(1).max(4000),context:z.string().max(8000).default('')}),handler:async i=>{const dir=join(host.userDataDir,'requests');await mkdir(dir,{recursive:true});const item={id:`request-${Date.now()}`,at:new Date().toISOString(),project:host.getStore()?.project.name??null,...i};await appendFile(join(dir,'requests.jsonl'),JSON.stringify(item)+'\n');return item;}}),'template-library');
  registry.register(defineTool({name:'project.source.boot',family:'project',version:'1.0.0',permissions:['fs.read','fs.write','project.write'],permissionsFor:()=>((host.getStore()?.project.settings.starter as {binaryPath?:string}|undefined)?.binaryPath?[]:['network']),timeoutMs:20*60_000,description:'Acquire an upstream release package and boot it in the on-screen binary FM-1 emulator. Source/layout edits are not applied to this release; use project preview or rebuild for changes. Never flashes hardware.',input:z.object({}),handler:async(_,ctx)=>{
    const project=host.requireProject(),dir=host.requireProjectDir();
    const starter=project.settings.starter as {repo?:string;name?:string;binaryPath?:string};
    if(!starter?.repo&&!starter?.binaryPath)fail('not_source_template','Open an original firmware or binary study template first.');
    let path=starter.binaryPath?host.resolveInProject(starter.binaryPath):null;
    if(path && !(await stat(path).catch(()=>null))?.isFile())path=null;
    if(!path){
      if(!hub)fail('unavailable','Firmware Hub is unavailable.');
      const repo=await hub!.importGithub({repo:starter.repo,source:false},{signal:ctx.signal,progress:ctx.progress});
      const downloaded=await hub!.download(String(repo.id),null,{signal:ctx.signal,progress:ctx.progress});
      const relative='upstream-package/original.fwsc';path=join(dir,relative);await mkdir(join(dir,'upstream-package'),{recursive:true});await copyFile(String(downloaded.path),path);
      if(host.requireProject().id!==project.id)fail('project_changed','Project changed during download; reopen the template.');
      host.apply(cmd.setSetting('starter',{...host.requireProject().settings.starter as object,binaryPath:relative,binaryVersion:downloaded.version,binarySha256:downloaded.sha256}),ctx);
    }
    if(host.requireProject().id!==project.id)fail('project_changed','Project changed before boot; reopen the template.');
    return host.callRenderer('twin.live.start',{path,label:`${starter.name ?? 'Template'} original firmware`},{timeoutMs:45_000,signal:ctx.signal});
  }}),'template-library');
  registry.register(defineTool({
    name:'templates.importLink',family:'templates',version:'1.0.0',permissions:['network','fs.read','fs.write'],timeoutMs:20*60_000,
    description:'Assimilate a GitHub or Firmware Hub link into a reusable local source template and documentation style. Pins a revision; copies text/licences only; never executes upstream code. Optional documentation URL contributes inline HTML/CSS structure.',
    input:z.object({url:z.string().url().max(2000),documentationUrl:z.string().url().max(2000).optional()}),
    handler:async(input,ctx)=>{
      if(importing)fail('busy','Another firmware import is running. Retry when it finishes.');
      importing=true;
      try {
        const parsed=parseFirmwareLink(input.url);
        let repo=parsed.repo;
        // The bundled Bodhi predates the seeded Hub catalogue; this is its maker-declared card alias.
        if(parsed.hubId==='hub:bodhifm1') repo='aastaneh/bodhi';
        if(!repo&&parsed.hubId){
          if(!hub)fail('unavailable','Firmware Hub is unavailable.');
          let record;try{record=hub!.get(parsed.hubId);}catch{await hub!.refresh('firmware-hub');record=hub!.get(parsed.hubId);}
          if(!record.repo)fail('no_source','This firmware has no GitHub source repository; use its source link if one is available.');
          repo=record.repo.replace(/^https:\/\/github.com\//,'').replace(/\.git$/,'');
        }
        const bundled=FIRMWARE_TEMPLATES.find(t=>t.repo.toLowerCase()===repo?.toLowerCase());
        let snapshot:SourceManifest;
        const id=`source-user-${createHash('sha256').update(repo!.toLowerCase()+'@'+(parsed.ref??'default')).digest('hex').slice(0,12)}`;
        if(bundled&&!parsed.ref){
          snapshot=JSON.parse(gunzipSync(await readFile(join(host.resourcesDir,'starters',`${bundled.id}.json.gz`))).toString('utf8'));
        }else{
          if(!hub)fail('unavailable','Firmware Hub is unavailable.');
          const r=await hub!.importGithub({repo,ref:parsed.ref},{signal:ctx.signal,progress:ctx.progress});
          const source=await collectTemplateSource(String(r.sourcePath));
          if(!Object.keys(source.files).some(p=>/\.(c|cpp|h|rs|py|js|ts)$/i.test(p)))fail('no_source','No editable source files were found in this repository.');
          snapshot={id,name:String(r.name),repo:repo!,license:String(r.license??'unknown'),revision:String(r.commit),url:`https://github.com/${repo}/tree/${r.commit}`,note:'Imported readable source snapshot. Binary/media assets and submodules may be omitted; see SOURCE-TEMPLATE.md. Complete upstream builds and hardware behaviour are unverified.',...source};
        }
        const docs=Object.entries(snapshot.files).filter(([p])=>/readme\.md$|manual\.md$|\.(css|html)$/i.test(p)).sort(([a],[b])=>a.split('/').length-b.split('/').length).slice(0,25);
        let styleText=docs.map(([,t])=>t).join('\n').slice(0,1_000_000);
        if(input.documentationUrl){
          const u=new URL(input.documentationUrl);
          if(u.protocol!=='https:'||u.username||u.password||u.port)fail('invalid_input','Documentation must use public HTTPS.');
          const response=await host.fetch(u.href,{signal:ctx.signal},{purpose:'download'});
          if(!response.ok)fail('download_failed',`Documentation returned HTTP ${response.status}.`);
          if(!/text\/(html|plain|markdown|css)/i.test(response.headers.get('content-type')??''))fail('unsupported','Use an HTML, CSS or Markdown documentation page.');
          const reader=response.body?.getReader();let total=0;const chunks:Uint8Array[]=[];
          if(reader)try{for(;;){const {value,done}=await reader.read();if(done)break;total+=value.length;if(total>2_000_000)fail('too_large','Documentation exceeds 2 MB.');chunks.push(value);}}finally{await reader.cancel();}
          styleText=Buffer.concat(chunks).toString('utf8');
        }
        const profile=assimilateDocProfile(`import-${id.slice(-12)}`,snapshot.name,input.documentationUrl??snapshot.url,styleText);
        snapshot={...snapshot,id,docProfile:profile};
        const root=join(host.userDataDir,'templates');await mkdir(join(root,'starters'),{recursive:true});
        const file=join(root,'starters',`${id}.json.gz`);
        await writeFile(file+'.tmp',gzipSync(Buffer.from(JSON.stringify(snapshot))));await rename(file+'.tmp',file);
        const entry={id,name:snapshot.name,repo:snapshot.repo,license:snapshot.license,description:`Imported source at ${snapshot.revision.slice(0,12)}; ${Object.keys(snapshot.files).length} readable files.`,revision:snapshot.revision};
        const previous=(await listFirmwareTemplates(root)).filter(t=>!FIRMWARE_TEMPLATES.some(b=>b.id===t.id)&&t.id!==id);
        await writeFile(join(root,'catalog.json.tmp'),JSON.stringify([...previous,entry],null,2));await rename(join(root,'catalog.json.tmp'),join(root,'catalog.json'));
        saveDocProfile(host,profile);
        return {template:entry,style:profile,files:Object.keys(snapshot.files).length,omitted:snapshot.omitted.length,submodules:snapshot.submodules,note:snapshot.note};
      }finally{importing=false;}
    }
  }),'template-library');
}

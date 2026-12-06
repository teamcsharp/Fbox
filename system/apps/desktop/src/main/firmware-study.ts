/** Automatic, versioned firmware studies. Acquisition never changes the active project or flashes hardware. */
import {mkdir,readFile,writeFile,rename} from 'node:fs/promises';
import {join} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {z} from 'zod';
import {defineTool,fail,type HostServices,type ToolRegistry} from '@fm1box/tools';
import {targetFromHubRecord,type AnatomyService} from '@fm1box/anatomy/node';
import type {HubService} from '@fm1box/hub/node';
import type {FirmwareCache} from './firmware-cache';
import {collectTemplateSource} from './template-library';
import type {SourceManifest} from './firmware-starters';

interface Study {key:string;firmwareId:string;name:string;version:string;category:string;state:'queued'|'working'|'ready'|'partial'|'failed';templateId?:string;analysisKey?:string;documents:number;notes:string[];updatedAt:string}
/** Stable digest for immutable version studies and generated source snapshots. */
const digest=(value:string|Uint8Array)=>createHash('sha256').update(value).digest('hex');
/** Atomically publish a local study file; readers never see half-written JSON or gzip. */
async function publish(path:string,data:string|Uint8Array){const tmp=path+'.'+randomUUID()+'.tmp';await writeFile(tmp,data);await rename(tmp,path);}

/** Own a serial, resumable study queue; downloaded packages remain usable when analysis/docs fail. */
export class FirmwareStudies {
  private jobs=new Map<string,Study>();private pending=false;private running=false;private timer:ReturnType<typeof setTimeout>|null=null;private stopped=false;
  private controller=new AbortController();private off:()=>void=()=>{};
  readonly root:string;
  constructor(private host:HostServices,private hub:HubService,private cache:FirmwareCache,private anatomy:AnatomyService|null){this.root=host.cacheDir('firmware-studies');}
  /** Restore persisted work and subscribe to acquisitions, including downloads made internally by source boot. */
  async init(){await mkdir(this.root,{recursive:true});try{for(const row of JSON.parse(await readFile(join(this.root,'index.json'),'utf8')) as Study[])this.jobs.set(row.key,row);}catch{/* first launch */}
    this.off=this.hub.onLibraryChange(()=>this.schedule());this.cache.onIngest=entry=>{if(entry.kind==='firmware')this.schedule();};this.schedule();}
  /** Debounce bursts of release/document saves; no network or project mutation occurs in the callback. */
  schedule(){if(this.stopped||this.timer)return;if(this.running){this.pending=true;return;}this.timer=setTimeout(()=>{this.timer=null;void this.refresh().catch(error=>this.host.log('warn','firmware-study',String(error)));},1500);}
  /** Persist progress and errors for offline browsing and restart recovery. */
  private async save(){await publish(join(this.root,'index.json'),JSON.stringify(this.list(),null,2));}
  /** Return bounded metadata only; source, docs and binaries are opened through their own tools. */
  list(){return [...this.jobs.values()].sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt));}
  /** Index cached binaries not yet known to the Hub, then prepare each acquired version once. Force retries partial/failed studies. */
  async refresh(force=false){if(this.running)return {busy:true,items:this.list()};this.running=true;
    try{
      await this.cache.refresh(false);
      const known=new Set(this.hub.library().flatMap(row=>(row.packages as Array<{sha256:string}>).map(pkg=>pkg.sha256)));
      for(const entry of (await this.cache.list()).items){if(this.stopped)break;if(entry.kind==='firmware'&&!known.has(entry.sha256)){await this.hub.importLocal({path:entry.path,name:entry.name,version:entry.version});known.add(entry.sha256);}}
      for(const row of this.hub.library()){
        const record=this.hub.get(String(row.id));
        for(const version of record.versions.filter(v=>v.package||v.sourcePath)){
          if(this.stopped)break;
          const key=digest(`${record.id}:${version.version}:${version.package?.sha256??version.sourceRev??version.sourcePath}`),previous=this.jobs.get(key);
          if(previous&&!force&&['ready','partial','failed'].includes(previous.state))continue;
          const job:Study={key,firmwareId:record.id,name:record.name,version:version.version,category:record.tags.join(', ')||'Uncategorized firmware',state:'working',documents:0,notes:[],updatedAt:new Date().toISOString()};this.jobs.set(key,job);await this.save();
          try{await this.prepare(job);}catch(error){job.state='failed';job.notes.push(String(error));}
          job.updatedAt=new Date().toISOString();await this.save();
        }
      }
      if(this.cache.config.autoSync&&this.cache.config.sharedEnabled&&!this.host.isOffline())await this.cache.refresh(true).catch(error=>this.host.log('warn','firmware-study',String(error)));
      return {busy:false,items:this.list()};
    }finally{this.running=false;if(this.pending){this.pending=false;this.schedule();}}
  }
  /** Retain raw docs, source evidence and exact binary in an immutable starter. Missing source is explicit, never fabricated. */
  private async prepare(job:Study){
    let record=this.hub.get(job.firmwareId);
    if(!this.host.isOffline()){
      try{await this.hub.collectAfterDownload(record.id,{signal:this.controller.signal});}catch(error){job.notes.push(`Documentation: ${error}`);}
      if(record.repo&&!record.versions.some(v=>v.version===job.version&&v.sourcePath)){
        const release=record.versions.find(v=>v.version===job.version);
        if(release?.tag)try{await this.hub.importGithub({id:record.id,ref:release.tag},{signal:this.controller.signal});}catch(error){job.notes.push(`Matching source unavailable: ${error}`);}
        else job.notes.push('No exact source tag is known for this binary; source from a different revision was not substituted.');
      }
    }else job.notes.push('Offline: only previously stored source and documentation are available.');
    record=this.hub.get(job.firmwareId);const target=targetFromHubRecord(record,this.hub.lib.root,job.version);if(!target)throw Error('Acquired version no longer exists.');
    const files:Record<string,string>={},attachments:Record<string,string>={};let omitted:string[]=[],submodules:string[]=[];
    if(target.sourceDir){const source=await collectTemplateSource(target.sourceDir);Object.assign(files,source.files);omitted=source.omitted;submodules=source.submodules;}
    const tree=this.hub.docsList(record.id);files['fbox-study/document-tree.json']=JSON.stringify(tree,null,2);
    let docBytes=0;
    for(const [index,doc] of record.docs.entries()){if(!doc.path)continue;try{const raw=await readFile(this.hub.lib.abs(doc.path));docBytes+=raw.length;if(raw.length>16*1024*1024||docBytes>24*1024*1024){omitted.push(`Documentation: ${doc.title} (size limit)`);continue;}
      const path=`fbox-study/documents/${index}-${doc.format}.original`;attachments[path]=raw.toString('base64');
      if(['text','markdown','html'].includes(doc.format)){let text='',offset=0;for(;;){const page=this.hub.docsRead(record.id,doc.id,{offset,maxChars:200000});text+=String(page.text??'');if(!page.truncated)break;offset+=200000;}files[`fbox-study/documents/${index}.txt`]=text;}
      job.documents++;
    }catch(error){job.notes.push(`Document ${doc.title}: ${error}`);}}
    if(this.anatomy)try{const analysis=await this.anatomy.analyze(target,{signal:this.controller.signal});job.analysisKey=analysis.summary.key;files['fbox-study/analysis.json']=JSON.stringify(analysis.summary,null,2);files['fbox-study/entities.json']=JSON.stringify(await this.anatomy.call('allEntities',[job.analysisKey]),null,2);}catch(error){job.notes.push(`Dissection: ${error}`);}
    else job.notes.push('Anatomy service is unavailable.');
    const binary=target.packagePath?await readFile(target.packagePath):null;if(binary&&binary.length>16*1024*1024)throw Error('Firmware exceeds the study package size limit.');
    const note=target.sourceDir?'Source-backed study. Recovered relationships are static evidence; runtime behavior and compatibility require validation.':'Binary-backed playable study. Original source, full screen hierarchy and instrument implementation cannot be recovered reliably from every binary.';
    files['fbox-study/README.md']=`# ${record.name} ${job.version}\n\n${note}\n\nCategory: ${job.category}\n\n${job.notes.join('\n\n')}`;
    const snapshot:SourceManifest={id:`source-study-${job.key.slice(0,20)}`,name:record.name,repo:record.repo??'',license:record.license??'Unknown',revision:target.revision??job.key,url:record.links.source??record.links.site??'',note,files,omitted,submodules,attachments,binaryOnly:!target.sourceDir,firmwareId:record.id,...(binary?{packageBase64:binary.toString('base64'),packageSha256:digest(binary)}:{})};
    const packed=gzipSync(Buffer.from(JSON.stringify(snapshot))),sha=digest(packed);
    await this.cache.put(this.cache.root,{kind:'starter',sha256:sha,name:record.name,version:job.version,license:record.license??'Unknown',origin:record.id,size:packed.length},packed);
    job.templateId=(await this.cache.installStarter(sha)).templateId;job.state=job.notes.length||!target.sourceDir?'partial':'ready';
    await publish(join(this.root,job.key+'.json'),JSON.stringify({job,documents:tree,analysisKey:job.analysisKey,omitted},null,2));
  }
  /** Combine source evidence and cached manual snippets for a live control/function query; results never claim a runtime trace. */
  async explain(id:string,query:string){const job=this.list().find(row=>row.firmwareId===id&&row.analysisKey);let entities:unknown[]=[];if(job?.analysisKey&&this.anatomy){const all=await this.anatomy.call<Array<{name:string;summary:string;symbols?:string[]}>>('allEntities',[job.analysisKey]);const terms=query.toLowerCase().split(/\W+/).filter(term=>term.length>1);entities=all.filter(entity=>terms.some(term=>`${entity.name} ${entity.summary} ${entity.symbols?.join(' ')}`.toLowerCase().includes(term))).slice(0,12);}return {firmwareId:id,query,entities,documentation:this.hub.docsSearch(id,query),basis:'Cached documentation and static source/binary evidence; not a live execution trace.'};}
  /** Stop enqueueing and cancel in-flight network/analysis work at application exit. */
  dispose(){this.stopped=true;this.off();if(this.timer)clearTimeout(this.timer);this.controller.abort();this.cache.onIngest=undefined;}
}

/** Register offline study browsing, explicit retry and evidence-based explanation tools for UI and MCP. */
export async function registerFirmwareStudies(registry:ToolRegistry,host:HostServices,hub:HubService,cache:FirmwareCache,anatomy:AnatomyService|null,onQuit:(fn:()=>Promise<void>)=>void){const service=new FirmwareStudies(host,hub,cache,anatomy);await service.init();onQuit(async()=>service.dispose());registry.registerAll([
  defineTool({name:'hub.studies.list',family:'hub',version:'1.0.0',readOnly:true,permissions:['fs.read'],description:'List automatic firmware studies, categories, exact versions, starter IDs, document counts and explicit recovery gaps.',input:z.object({}),handler:()=>({items:service.list()})}),
  defineTool({name:'hub.studies.refresh',family:'hub',version:'1.0.0',permissions:['fs.read','fs.write','exec'],permissionsFor:()=>host.isOffline()?[]:['network'],timeoutMs:30*60_000,description:'Retry firmware dissection and cached documentation/source starter generation. Never switches the current project or flashes hardware.',input:z.object({retry:z.boolean().default(false)}),handler:i=>service.refresh(i.retry)}),
  defineTool({name:'hub.studies.explain',family:'hub',version:'1.0.0',readOnly:true,permissions:['fs.read'],description:'Explain a control or function using cached manual snippets and source/binary entities with evidence and confidence. Does not invent runtime function tracing.',input:z.object({id:z.string(),query:z.string().trim().min(1).max(200)}),handler:i=>service.explain(i.id,i.query)})
]);return service;}

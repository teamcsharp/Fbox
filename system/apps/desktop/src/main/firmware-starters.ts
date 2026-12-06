/** Offline originals: independent editable source copies, with retained licence/provenance. */
import { readFile, writeFile, mkdir, realpath, rename, lstat } from 'node:fs/promises';
import { join, dirname, resolve, sep } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { assimilateDocProfile, type DocProfile } from '@fm1box/docs';
import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { cmd, type Project } from '@fm1box/project-model';
import { defineTool, fail, type ToolRegistry } from '@fm1box/tools';
import type { AnatomyService } from '@fm1box/anatomy/node';
import type { ProjectService } from './projects';
import catalogue from '../../../../packages/composer/src/firmware-templates.json';
import {sourcePresentation,SOURCE_PRESENTATION_VERSION} from './source-presentation';
import {parseFwsc} from '@fm1box/hub';

export const FIRMWARE_TEMPLATES = catalogue;
const hash = (text: string) => createHash('sha256').update(text).digest('hex');
export interface SourceManifest { id: string; name: string; repo: string; license: string; revision: string; url: string; note: string; files: Record<string, string>; omitted: string[]; submodules: string[]; docProfile?: DocProfile; packageBase64?:string; packageSha256?:string; binaryOnly?:boolean; attachments?:Record<string,string>; firmwareId?:string }
export interface FirmwareTemplate {id:string;name:string;repo:string;license:string;description:string}
/** Read personal templates without letting malformed optional catalogue data block bundled or blank projects. */
export async function listFirmwareTemplates(userResources?:string):Promise<FirmwareTemplate[]> {
  let imported:FirmwareTemplate[]=[];
  if(userResources) try { const data:unknown=JSON.parse(await readFile(join(userResources,'catalog.json'),'utf8')); if(Array.isArray(data)) imported=data.filter(t=>t&&typeof t.id==='string'&&typeof t.name==='string'); } catch { /* optional personal catalogue must not block bundled templates */ }
  return [...catalogue,...imported];
}
function inside(root: string, path: string): string {
  const abs = resolve(root, path);
  if (abs === root || !abs.startsWith(root + sep)) fail('invalid_path', 'Source path must stay inside the template.');
  return abs;
}
/** Copy the shipped text snapshot, preserving paths, licences and an explicit omissions manifest. */
export async function installFirmwareStarter(project: Project, dir: string, resources: string, id: string, userResources?:string): Promise<void> {
  if (!(await listFirmwareTemplates(userResources)).some(t => t.id === id) || !/^source-[a-z0-9-]+$/.test(id)) fail('invalid_input', 'Unknown firmware template.');
  const location=catalogue.some(t=>t.id===id)?resources:userResources!;
  let snapshot: SourceManifest;
  try { snapshot = JSON.parse(gunzipSync(await readFile(join(location, 'starters', `${id}.json.gz`))).toString('utf8')); }
  catch { return fail('template_unavailable', 'This template snapshot is missing or damaged.', {hint:'Restart fBox to restore bundled resources, or choose Empty project to start immediately. Reimport a personal template if needed.'}); }
  const root = join(dir, 'upstream');
  const hashes: Record<string, string> = {};
  for (const [file, text] of Object.entries(snapshot.files)) {
    const path = inside(root, file);
    await mkdir(dirname(path), {recursive:true});
    await writeFile(path, text, 'utf8');
    hashes[file] = hash(text);
  }
  let binaryPath:string|undefined;
  if(snapshot.packageBase64){const bytes=Buffer.from(snapshot.packageBase64,'base64');if(bytes.length>16*1024*1024||createHash('sha256').update(bytes).digest('hex')!==snapshot.packageSha256)fail('integrity','Starter firmware integrity check failed.');parseFwsc(bytes,{strict:false});binaryPath='upstream-package/original.fwsc';await mkdir(join(dir,'upstream-package'),{recursive:true});await writeFile(join(dir,binaryPath),bytes);}
  for(const [file,base64] of Object.entries(snapshot.attachments??{})){const path=inside(root,file),bytes=Buffer.from(base64,'base64');if(bytes.length>16*1024*1024)fail('too_large','Documentation attachment exceeds 16 MiB.');await mkdir(dirname(path),{recursive:true});await writeFile(path,bytes);}
  const {files: _,packageBase64:_binary,attachments:_attachments, ...meta} = snapshot;
  await writeFile(join(dir, '.fm1box', 'source-template.json'), JSON.stringify({...meta, hashes}, null, 2));
  await writeFile(join(dir, 'SOURCE-TEMPLATE.md'), `# ${snapshot.name} source workspace\n\n${snapshot.note}\n\nUpstream: ${snapshot.url}\n\nLicence: ${snapshot.license}; per-file notices and LICENSES take precedence.\n\nOpen Composer to browse/edit upstream files and run Analyse source. Anatomy provides symbols, callers, screens and dependencies. Composer can extract selected elements and generate adapters. Source edits are saved separately from the project document, with previous versions in .fm1box/source-history. They do not use project Undo.\n\nThe Build action builds the fBox composition, not this entire upstream firmware. Follow upstream build instructions in a separately configured toolchain when rebuilding the original.\n\n## Omitted files\n${snapshot.omitted.map(p=>`- ${p}`).join('\n')}\n\n## Submodule declarations\n\`\`\`\n${snapshot.submodules.join('\n')}\n\`\`\`\n`);
  project.description = `${snapshot.name} original source workspace. ${snapshot.note}`;
  project.settings.starter = {...meta, binaryPath, kind:'source', sourceDir:'upstream', analysisKey:null, analysisStale:true};
  project.settings.docTemplate = snapshot.docProfile ?? assimilateDocProfile(`import-${id.replace(/^source-/,'').slice(0,30)}`,snapshot.name,snapshot.url,Object.entries(snapshot.files).filter(([p])=>/readme\.md$|manual\.md$|\.(css|html)$/i.test(p)).slice(0,20).map(([,t])=>t).join('\n').slice(0,1_000_000));
  project.provenance = [{origin:snapshot.repo?`github:${snapshot.repo}`:'firmware-study', url:snapshot.url, license:snapshot.license, confidence:snapshot.binaryOnly?'inferred':'verified-source', note:`Retained snapshot at ${snapshot.revision}. ${snapshot.note}`}];
}

/** Tools operate only on manifest-listed files in the currently open source workspace. */
export function registerFirmwareStarterTools(registry: ToolRegistry, projects: ProjectService, anatomy: AnatomyService | null): void {
  let updating = false;
  async function exclusive<T>(fn: () => Promise<T>): Promise<T> {
    if (updating) fail('source_busy', 'A source save or analysis is already running. Retry when it finishes.');
    updating = true;
    try { return await fn(); } finally { updating = false; }
  }
  async function manifest() {
    const dir = projects.requireDir();
    const projectId = projects.requireStore().project.id;
    const starter = projects.requireStore().project.settings.starter as Record<string, unknown> | undefined;
    if (starter?.kind !== 'source') fail('not_source_template', 'Open an original firmware template first.');
    const data = JSON.parse(await readFile(join(dir, '.fm1box/source-template.json'), 'utf8')) as Omit<SourceManifest,'files'> & {hashes:Record<string,string>};
    return {dir, projectId, starter: starter!, data};
  }
  async function source(file: string) {
    const m = await manifest();
    if (!Object.hasOwn(m.data.hashes, file)) fail('invalid_path', 'This file is not in the source template.');
    const root = join(await realpath(m.dir),'upstream');
    if ((await lstat(root)).isSymbolicLink()) fail('invalid_path', 'Linked source roots are not editable.');
    const path = await realpath(inside(root,file));
    inside(root,path);
    return {...m, path, text:await readFile(path,'utf8')};
  }
  registry.registerAll([
    defineTool({name:'project.source.prepare',family:'project',version:'1.0.0',permissions:['project.write','fs.read','fs.write','exec'],timeoutMs:15*60_000,description:'Analyse a source template and populate its sidebar with recoverable widgets, screens, instruments and controls. Preserve existing edits and report unconverted findings. Does not claim exhaustive runtime recovery.',input:z.object({}),handler:async(_,ctx)=>exclusive(async()=>{
      if(!anatomy)fail('unavailable','Anatomy is unavailable.');
      const m=await manifest();
      if(m.starter.prepared&&m.starter.presentationVersion===SOURCE_PRESENTATION_VERSION)return {alreadyPrepared:true,report:m.starter.prepared};
      const analyzed=await anatomy!.analyze({firmwareId:`local:starter:${m.projectId}`,name:m.data.name,version:m.data.revision.slice(0,12),sourceDir:m.data.binaryOnly?null:join(m.dir,'upstream'),packagePath:m.starter.binaryPath?inside(m.dir,String(m.starter.binaryPath)):null,license:m.data.license,url:m.data.url,revision:m.data.revision,sourceAvailability:m.data.binaryOnly?'closed':'open'},{signal:ctx.signal,onProgress:ctx.progress});
      if(projects.requireStore().project.id!==m.projectId)fail('project_changed','The project changed during analysis; reopen it and retry.');
      const key=analyzed.summary.key;
      const files:Record<string,string>={};
      for(const path of Object.keys(m.data.hashes).filter(path=>/\.(c|h|cc|cpp|hpp)$/.test(path))){if(ctx.signal.aborted)fail('cancelled','Source preparation cancelled.');const entry=await source(path);files[path]=entry.text;}
      if(projects.requireStore().project.id!==m.projectId)fail('project_changed','The project changed during source recovery.');
      const presentation=sourcePresentation(projects.requireStore().project,files,`local:starter:${m.projectId}`);
      if(presentation.command)projects.apply(presentation.command,ctx.source==='agent'?'agent':'user');
      const imported=await anatomy!.importToProject(key,{instruments:true,screens:false,controls:true,role:'base'},ctx);
      const prior=m.starter.prepared as {converted?:Array<{name:string;screenId:string|null;widgets:number;unmapped:number}>;unconverted?:Array<{name:string;reason:string}>;discoveredRoutines?:number}|undefined;
      const converted:Array<{name:string;screenId:string|null;widgets:number;unmapped:number}>=[...prior?.converted??[]],unconverted:Array<{name:string;reason:string}>=[...prior?.unconverted??[]];
      let total=prior?.discoveredRoutines??0;
      for(let offset=0;;offset+=300){
        if(m.starter.prepared)break; // upgrade named pages/instruments without duplicating edited routine studies
        const study=await anatomy!.call<{total:number;screens:Array<{id:string;name:string;convertible:number}>}>('widgets',[key,{offset,limit:300}]);total=study.total;
        for(const screen of study.screens){
          if(ctx.signal.aborted)fail('cancelled','Source preparation cancelled.');
          if(projects.requireStore().project.id!==m.projectId)fail('project_changed','The project changed during import.');
          if(!screen.convertible){unconverted.push({name:screen.name,reason:'No editable primitive mapping recovered; inspect the source routine.'});continue;}
          try{const r=await anatomy!.widgetToComponent(key,{screenId:screen.id},{name:screen.name.slice(0,80),addScreen:true},ctx);converted.push({name:screen.name,screenId:r.screenId,widgets:r.widgets,unmapped:r.unmappedTotal});}catch(e){unconverted.push({name:screen.name,reason:(e as Error).message});}
        }
        if(offset+300>=study.total)break;
      }
      const entities=await anatomy!.call<Array<{id:string;kind:string;name:string;evidence:unknown[]}>>('allEntities',[key]);
      const report={analysisKey:key,discoveredRoutines:total,converted,unconverted,instruments:Object.values(projects.requireStore().project.instruments).filter(instrument=>instrument.sourceRef?.firmwareId===`local:starter:${m.projectId}`).length,controlMappings:imported.controlMappings.length,unmapped:imported.unmapped,entities:entities.length,note:'Static source reconstruction. Dynamic pages, computed geometry and custom DSP may remain source-only. No claim of complete firmware equivalence.'};
      if(projects.requireStore().project.id!==m.projectId)fail('project_changed','The project changed during analysis.');
      await writeFile(join(projects.requireDir(),'reports','source-dissection.json'),JSON.stringify({report,entities},null,2));
      projects.apply(cmd.setSetting('starter',{...projects.requireStore().project.settings.starter as object,analysisKey:key,analysisStale:false,prepared:report,presentationVersion:SOURCE_PRESENTATION_VERSION,presentation:{pages:presentation.pages,instruments:presentation.instruments,note:presentation.note}}),ctx.source==='agent'?'agent':'user');
      await projects.flush();return report;
    })}),
    defineTool({name:'project.source.inventory',family:'project',version:'1.0.0',permissions:['project.read','fs.read'],readOnly:true,description:'All discovered source entities plus conversion coverage, including source-only systems.',input:z.object({}),handler:async()=>{const m=await manifest();try{return JSON.parse(await readFile(join(m.dir,'reports/source-dissection.json'),'utf8'));}catch{return {report:null,entities:[]};}}}),
    defineTool({name:'project.source.list', family:'project', version:'1.0.0', readOnly:true, permissions:['project.read','fs.read'], description:'List the original firmware source files and provenance of this template.', input:z.object({}), handler:async()=>{const m=await manifest(); return {...m.data, hashes:undefined, files:Object.keys(m.data.hashes).sort(), analysisKey:m.starter.analysisKey, analysisStale:m.starter.analysisStale};}}),
    defineTool({name:'project.source.read', family:'project', version:'1.0.0', readOnly:true, permissions:['project.read','fs.read'], description:'Read an editable source file, with its hash for conflict-safe saving.', input:z.object({file:z.string()}), handler:async({file})=>{const s=await source(file); return {file,text:s.text,hash:hash(s.text),modified:hash(s.text)!==s.data.hashes[file]};}}),
    defineTool({name:'project.source.write', family:'project', version:'1.0.0', permissions:['project.write','fs.read','fs.write'], description:'Save a source edit with optimistic conflict detection and a recoverable prior copy. Does not run source code.', input:z.object({file:z.string(),text:z.string().max(4*1024*1024),expectedHash:z.string()}), handler:async({file,text,expectedHash},ctx)=>exclusive(async()=>{
      const s=await source(file);
      if(hash(s.text)!==expectedHash) fail('source_conflict','The file changed since you opened it. Reload before saving.');
      const backup=join(s.dir,'.fm1box/source-history',`${Date.now()}-${randomUUID()}.json`);
      await mkdir(dirname(backup),{recursive:true});
      await writeFile(backup,JSON.stringify({file,text:s.text,hash:expectedHash}));
      const temp=s.path+`.${randomUUID()}.tmp`;
      await writeFile(temp,text,'utf8');
      await rename(temp,s.path);
      if(projects.getDir()===s.dir) projects.apply(cmd.setSetting('starter',{...s.starter,analysisStale:true}),ctx.source==='agent'?'agent':'user');
      return {file,hash:hash(text),backup,modified:hash(text)!==s.data.hashes[file]};
    })}),
    defineTool({name:'project.source.graph',family:'project',version:'1.0.0',permissions:['project.read','fs.read'],readOnly:true,description:'Connected source map: every scanned function and semantic entity, direct calls, evidence links and explicit unresolved boundaries. Not executable DSP wiring.',input:z.object({}),handler:async()=>{
      if(!anatomy)fail('unavailable','Anatomy is unavailable.');
      const m=await manifest();
      if(!m.starter.analysisKey)fail('not_analyzed','Populate editors or analyse this source template first.');
      return {...await anatomy!.call<object>('systemGraph',[m.starter.analysisKey]),analysisKey:m.starter.analysisKey,stale:!!m.starter.analysisStale};
    }}),
    defineTool({name:'project.source.analyze',family:'project',version:'1.0.0',permissions:['project.write','fs.read','exec'],timeoutMs:15*60_000,description:'Statically dissect the current editable original source in Anatomy and Composer; never run its scripts.',input:z.object({}),handler:async(_,ctx)=>exclusive(async()=>{
      if(!anatomy) fail('unavailable','Anatomy is unavailable.');
      const m=await manifest();
      const projectId=m.projectId;
      const result=await anatomy!.analyze({firmwareId:`local:starter:${projectId}`,name:m.data.name,version:m.data.revision.slice(0,12),sourceDir:m.data.binaryOnly?null:join(m.dir,'upstream'),packagePath:m.starter.binaryPath?inside(m.dir,String(m.starter.binaryPath)):null,license:m.data.license,url:m.data.url,revision:m.data.revision,sourceAvailability:m.data.binaryOnly?'closed':'open'},{force:true,signal:ctx.signal,onProgress:ctx.progress});
      if(projects.getDir()===m.dir) projects.apply(cmd.setSetting('starter',{...m.starter,analysisKey:result.summary.key,analysisStale:false}),ctx.source==='agent'?'agent':'user');
      return result;
    })}),
  ],'firmware-starters');
}

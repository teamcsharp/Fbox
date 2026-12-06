import {mkdir,readdir,readFile,writeFile,rename,lstat,realpath} from 'node:fs/promises';
import {join,dirname,basename,resolve,isAbsolute,relative} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {gunzipSync} from 'node:zlib';
import {z} from 'zod';
import {parseFwsc} from '@fm1box/hub';
import type {HubService} from '@fm1box/hub/node';
import {defineTool,fail,type HostServices,type ToolRegistry} from '@fm1box/tools';

export const DEFAULT_FIRMWARE_SHARE='\\\\10.89.1.125\\QuickSwap\\fBox\\cache';
const Entry=z.object({kind:z.enum(['firmware','starter']),sha256:z.string().regex(/^[a-f0-9]{64}$/),name:z.string().max(200),version:z.string().max(100),license:z.string().max(1000).default('Unknown'),origin:z.string().max(2000).default(''),size:z.number().int().min(1).max(128*1024*1024)});
type Entry=z.infer<typeof Entry>;
type Config={sharedRoot:string;folders:string[];autoSync:boolean;sharedEnabled:boolean};
/** SHA-256 is the immutable identity for cached bytes; identical version labels may retain multiple builds. */
const digest=(bytes:Uint8Array|string):string=>createHash('sha256').update(bytes).digest('hex');
/** Derive paths solely from validated kind/digest; shared metadata cannot introduce arbitrary filesystem paths. */
const entryPath=(root:string,entry:Entry):string=>join(root,entry.kind==='firmware'?'packages':'starters',entry.sha256+(entry.kind==='firmware'?'.fwsc':'.json.gz'));
/** Write via a unique sibling temporary file and rename so readers never see a partial entry. */
async function atomic(file:string,bytes:Uint8Array|string):Promise<void>{await mkdir(dirname(file),{recursive:true});const temp=`${file}.${randomUUID()}.tmp`;await writeFile(temp,bytes,{flag:'wx'});await rename(temp,file);}
/** Bound regular-file reads and reject symbolic links before consuming untrusted cache data. */
async function bounded(file:string,max=128*1024*1024):Promise<Buffer>{const stat=await lstat(file);if(!stat.isFile()||stat.isSymbolicLink()||stat.size>max)throw Error(`Invalid/oversized cache file: ${file}`);return readFile(file);}
/** Refuse linked cache directories before writing, including pre-existing directories created by another client. */
async function cacheDirectory(root:string,name:string):Promise<void>{await mkdir(root,{recursive:true});const dir=join(root,name);await mkdir(dir,{recursive:true});if((await lstat(dir)).isSymbolicLink()||relative(await realpath(root),await realpath(dir))!==name)throw Error('Linked cache directories are not supported');}

/**
 * Versioned firmware/source cache with a local offline mirror and an optional shared filesystem root.
 * Local discovery scans only configured folders (bounded depth/count), skips links and never deletes
 * originals. Share sync merges immutable per-entry manifests, avoiding a shared mutable global index.
 * Hashes validate transfer integrity, not author authenticity; source/binary portability remains unknown.
 */
export class FirmwareCache {
  /** Optional host notification after local ingestion; observers enqueue analysis without delaying scans. */
  onIngest?:(entry:Entry)=>void;
  readonly root:string;
  config:Config;
  warnings:string[]=[];
  private busy:Promise<unknown>|null=null;
  constructor(private host:HostServices,private hub:HubService,private defaults:string[]){this.root=host.cacheDir('firmware-exchange');this.config={sharedRoot:DEFAULT_FIRMWARE_SHARE,folders:defaults,autoSync:false,sharedEnabled:false};}
  /** Load optional client settings; malformed settings leave local defaults available. */
  async init():Promise<void>{try{const value=JSON.parse(await readFile(join(this.root,'settings.json'),'utf8'));this.config=z.object({sharedRoot:z.string(),folders:z.array(z.string()),autoSync:z.boolean(),sharedEnabled:z.boolean().default(false)}).parse(value);}catch{/* first run */}}
  /** Persist client-selected roots. Network folders belong in sharedRoot so offline discovery cannot touch SMB. */
  async configure(value:Partial<Config>):Promise<Config>{const next={...this.config,...value};if(!isAbsolute(next.sharedRoot)||next.folders.some(folder=>!isAbsolute(folder)||/^\\\\/.test(folder)))fail('invalid_path','Use absolute local scan folders and an absolute shared cache path.');this.config=next;await atomic(join(this.root,'settings.json'),JSON.stringify(next,null,2));return next;}
  /** Read bounded immutable manifests; corrupted entries are reported and do not block valid cached versions. */
  async entries(root=this.root):Promise<Entry[]>{const result=new Map<string,Entry>();let names;try{names=await readdir(join(root,'entries'));}catch{return [];}
    for(const name of names.filter(name=>/^[a-f0-9]{64}\.json$/.test(name)).slice(0,20000)){try{const entry=Entry.parse(JSON.parse((await bounded(join(root,'entries',name),16384)).toString()));result.set(`${entry.kind}:${entry.sha256}:${entry.name}:${entry.version}`,entry);}catch(error){this.warnings.push(String(error));}}
    return [...result.values()];}
  /** Validate bytes, retain package/source metadata, and atomically publish data before its manifest. */
  async put(root:string,entry:Entry,bytes:Uint8Array):Promise<void>{Entry.parse(entry);if(bytes.length!==entry.size||digest(bytes)!==entry.sha256)throw Error(`Cache integrity check failed: ${entry.name}`);if(entry.kind==='firmware')parseFwsc(bytes,{strict:false});
    else {const data=JSON.parse(gunzipSync(bytes,{maxOutputLength:100*1024*1024}).toString());if(!data.files||typeof data.files!=='object'||Object.values(data.files).some(text=>typeof text!=='string'))throw Error('Invalid source snapshot');}
    await cacheDirectory(root,entry.kind==='firmware'?'packages':'starters');await cacheDirectory(root,'entries');
    const path=entryPath(root,entry);let valid=false;try{valid=digest(await bounded(path))===entry.sha256;}catch{/* absent */}if(!valid)await atomic(path,bytes);
    const metadata=JSON.stringify(entry);await atomic(join(root,'entries',digest(metadata)+'.json'),metadata);}
  /** Add one local binary/source snapshot; parse failures become visible scan warnings. */
  async ingest(path:string,meta:Partial<Entry>={}):Promise<void>{const bytes=await bounded(path),entry:Entry={kind:'firmware',name:basename(path),version:'unlisted',license:'Unknown',origin:'Local file',...meta,sha256:digest(bytes),size:bytes.length};const known=await lstat(join(this.root,'entries',digest(JSON.stringify(entry))+'.json')).then(()=>true,()=>false);await this.put(this.root,entry,bytes);if(!known)this.onIngest?.(entry);}
  /** Collect Hub versions, bundled/personal source templates, and local .fwsc files without blocking on the share. */
  async scan():Promise<void>{this.warnings=[];
    for(const item of this.hub.library() as Array<{name:string;license?:string;id:string;packages:Array<{present:boolean;sha256:string;version:string}>}>){for(const pkg of item.packages.filter(pkg=>pkg.present)){try{await this.ingest(this.hub.lib.blobPath(pkg.sha256),{name:item.name,version:pkg.version,license:typeof item.license==='string'?item.license:'See original notices',origin:item.id});}catch(error){this.warnings.push(String(error));}}}
    for(const base of [this.host.resourcesDir,join(this.host.userDataDir,'templates')]){for(const name of await readdir(join(base,'starters')).catch(()=>[])){if(!/^source-[a-z0-9-]+\.json\.gz$/.test(name))continue;try{const path=join(base,'starters',name),bytes=await bounded(path),snapshot=JSON.parse(gunzipSync(bytes,{maxOutputLength:100*1024*1024}).toString());await this.ingest(path,{kind:'starter',name:snapshot.name??name,version:String(snapshot.revision??'snapshot').slice(0,100),license:snapshot.license??'Unknown',origin:snapshot.url??''});}catch(error){this.warnings.push(String(error));}}}
    let visited=0;
    /** Descend configured local roots only, skipping dependency/VCS folders and linked directories. */
    const walk=async(dir:string,depth:number):Promise<void>=>{if(depth>10||visited>=20000)return;let items;try{items=await readdir(dir,{withFileTypes:true});}catch(error){this.warnings.push(`Cannot scan ${dir}: ${String(error)}`);return;}for(const item of items){if(++visited>20000)return;if(item.isSymbolicLink()||['node_modules','.git','quarantine'].includes(item.name))continue;const path=join(dir,item.name);if(item.isDirectory())await walk(path,depth+1);else if(item.isFile()&&/\.fwsc$/i.test(item.name)){try{await this.ingest(path);}catch(error){this.warnings.push(String(error));}}}};
    for(const folder of this.config.folders){if(/^\\\\/.test(folder))continue;try{if((await lstat(folder)).isSymbolicLink()){this.warnings.push(`Skipped linked folder ${folder}`);continue;}}catch{/* walker reports unavailable roots */}await walk(folder,0);}if(visited>=20000)this.warnings.push('Scan limited to 20,000 entries; add narrower folders to discover remaining files.');
  }
  /** List local mirrors only, so an absent SMB server never prevents selecting firmware. */
  async list(){return {config:this.config,items:(await this.entries()).map(entry=>({...entry,path:entryPath(this.root,entry)})),warnings:this.warnings.slice(0,100),busy:!!this.busy};}
  /** Serialize discovery and sync, preserving versions from every client; network/strict-offline policy is checked between operations. */
  async refresh(shared=false):Promise<unknown>{if(this.busy){await this.busy;if(!shared)return this.list();}this.busy=(async()=>{await this.scan();if(shared){
      /** Abort additional SMB operations if the operator changes network policy mid-sync. */
      const allowed=()=>{if(this.host.isOffline()||!this.config.sharedEnabled)throw Error('Enable this cache share and turn strict offline off to synchronize.');};allowed();
      const root=this.config.sharedRoot;await mkdir(root,{recursive:true});const canonical=await realpath(root);if((await lstat(root)).isSymbolicLink())throw Error('Shared cache root cannot be a symbolic link.');
      const local=await this.entries(),remote=await this.entries(root);
      for(const entry of remote){allowed();try{const path=entryPath(root,entry),actual=await realpath(path);if(relative(canonical,actual).startsWith('..')||isAbsolute(relative(canonical,actual)))throw Error('Linked cache entry leaves shared root');await this.put(this.root,entry,await bounded(path));}catch(error){this.warnings.push(`Skipped shared entry: ${String(error)}`);}}
      for(const entry of local){allowed();await this.put(root,entry,await bounded(entryPath(this.root,entry)));}
      await this.configure({autoSync:true});
    }return this.list();})().finally(()=>{this.busy=null;});return this.busy;}
  /** Install an already mirrored source snapshot as a version-specific personal starter, preserving its notices. */
  async installStarter(sha256:string):Promise<{templateId:string}>{const entry=(await this.entries()).find(item=>item.kind==='starter'&&item.sha256===sha256);if(!entry)fail('not_found','Cached source snapshot not found.');const bytes=await bounded(entryPath(this.root,entry!));if(digest(bytes)!==sha256)fail('integrity','Cached source hash mismatch.');const snapshot=JSON.parse(gunzipSync(bytes,{maxOutputLength:100*1024*1024}).toString()),id=`source-cache-${sha256.slice(0,20)}`,root=join(this.host.userDataDir,'templates');
    await atomic(join(root,'starters',id+'.json.gz'),bytes);let catalogue:unknown=[];try{catalogue=JSON.parse(await readFile(join(root,'catalog.json'),'utf8'));}catch{/* new */}const rows=Array.isArray(catalogue)?catalogue.filter(row=>row?.id!==id):[];await atomic(join(root,'catalog.json'),JSON.stringify([...rows,{id,name:`${entry!.name} ${entry!.version.slice(0,12)}`,repo:snapshot.repo??'',license:entry!.license,description:'Shared cached source snapshot; retained original notices and omissions.'}],null,2));return {templateId:id};}
}

/** Register local cache browsing/configuration and explicitly network-authorized sync; run periodic refresh only after the first successful sync. */
export async function registerFirmwareCacheTools(registry:ToolRegistry,host:HostServices,hub:HubService,opts:{folders:string[];onQuit:(handler:()=>Promise<void>)=>void}):Promise<FirmwareCache>{const cache=new FirmwareCache(host,hub,opts.folders);await cache.init();
  registry.registerAll([
    defineTool({name:'hub.cache.list',family:'hub',version:'1.0.0',permissions:['fs.read'],readOnly:true,description:'List every indexed local firmware/source version and its hash, scan folders, shared root and remaining warnings. Never contacts the share.',input:z.object({}),handler:()=>cache.list()}),
    defineTool({name:'hub.cache.configure',family:'hub',version:'1.0.0',permissions:['fs.write'],description:'Set the shared firmware cache path and local discovery folders. Changes no firmware and deletes no cache data.',input:z.object({sharedRoot:z.string().optional(),folders:z.array(z.string()).max(30).optional(),autoSync:z.boolean().optional(),sharedEnabled:z.boolean().optional()}),handler:input=>cache.configure(input)}),
    defineTool({name:'hub.cache.scan',family:'hub',version:'1.0.0',permissions:['fs.read','fs.write'],timeoutMs:120000,description:'Index Hub versions, source starters, Downloads and configured local folders into an offline mirror. Bounded to depth 10 and 20,000 local entries; skips links and malformed packages.',input:z.object({}),handler:()=>cache.refresh()}),
    defineTool({name:'hub.cache.sync',family:'hub',version:'1.0.0',permissions:['fs.read','fs.write','network'],timeoutMs:120000,description:'Merge local firmware/source snapshots with the shared version cache using SHA-256 and atomic per-entry manifests. Retains both builds with the same version label. First successful sync enables periodic synchronization.',input:z.object({}),handler:()=>cache.refresh(true)}),
    defineTool({name:'hub.cache.installStarter',family:'hub',version:'1.0.0',permissions:['fs.read','fs.write'],description:'Make a mirrored source snapshot available as a personal project starter. Binaries alone do not become editable source.',input:z.object({sha256:z.string().regex(/^[a-f0-9]{64}$/)}),handler:input=>cache.installStarter(input.sha256)})
  ]);
  const timer=setInterval(()=>{if(cache.config.autoSync&&!host.isOffline()&&cache.config.sharedEnabled)void cache.refresh(true).catch(error=>host.log('warn','firmware-cache',String(error)));},60000);
  opts.onQuit(async()=>{clearInterval(timer);});
  return cache;
}

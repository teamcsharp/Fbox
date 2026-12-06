/** Public documentation discovery. Downloaded pages are data only: scripts and embedded apps never run. */
import { createHash } from 'node:crypto';
import { forbiddenUrlReason, isPrivateVendorFile } from './catalog';
import { robotsAllows, robotsFromResponse, type Robots } from './media';
import { guardedFetch, type SourceContext } from './sources';
import type { FirmwareRecord } from './model';

export interface DocumentNode { id:string; title:string; url:string; parentId:string|null; depth:number; status:'stored'|'failed'|'limited'; reason?:string; format?:string }
export interface DocumentTree { nodes:DocumentNode[]; notes:string[]; complete:boolean; at:string; maxPages:number }
export interface DocumentPage { node:DocumentNode; bytes:Uint8Array; format:'markdown'|'pdf'|'docx'|'text'; originalBytes:Uint8Array; originalFormat:string }
const DOC = /(?:^|\/)(?:docs?|documentation|manuals?|guides?|learn|tutorials?|help|reference|wiki)(?:[\/._-]|$)|\.(?:md|markdown|rst|txt|pdf|docx|html?)$/i;
const ASSET = /\.(?:png|jpe?g|gif|svg|webp|ico|css|js|mjs|wasm|zip|fwsc|bin|mp[34]|wav|woff2?)(?:$|\?)/i;

/** Decode common HTML entities and numeric references into text; malformed references remain harmless text. */
export function documentText(text:string):string {
  return text.replace(/&#(x[\da-f]+|\d+);/gi,(s,n)=>{const c=n[0].toLowerCase()==='x'?parseInt(n.slice(1),16):Number(n);return c>0&&c<=0x10ffff?String.fromCodePoint(c):s;})
    .replace(/&(amp|lt|gt|quot|apos|nbsp);/gi,(_,n:string)=>({amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' '} as Record<string,string>)[n.toLowerCase()]);
}

/** Convert a public HTML document to inert Markdown, preserving headings, lists, tables and code for study.
 * @param html Untrusted response body. No DOM, scripts, resources or embedded widgets are executed.
 * @returns Reader/index text; the original response is stored separately for provenance.
 */
export function htmlDocument(html:string):string {
  let s=html.replace(/<!--[\s\S]*?-->/g,'').replace(/<(script|style|noscript|iframe|svg)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,'');
  s=/<main\b[^>]*>([\s\S]*?)<\/main\s*>/i.exec(s)?.[1]??/<article\b[^>]*>([\s\S]*?)<\/article\s*>/i.exec(s)?.[1]??s;
  s=s.replace(/<(nav|header|footer)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,'');
  s=s.replace(/<h([1-6])\b[^>]*>/gi,(_,n)=>'\n\n'+'#'.repeat(Number(n))+' ').replace(/<\/h[1-6]>/gi,'\n\n')
    .replace(/<pre\b[^>]*>/gi,'\n```\n').replace(/<\/pre>/gi,'\n```\n').replace(/<li\b[^>]*>/gi,'\n- ')
    .replace(/<tr\b[^>]*>/gi,'\n| ').replace(/<\/(?:td|th)>/gi,' | ').replace(/<\/(?:p|div|section|ul|ol|table)>|<br\s*\/?\s*>/gi,'\n\n')
    .replace(/<[^>]*>/g,'');
  return documentText(s).replace(/[ \t]+/g,' ').replace(/\n[ \t]+/g,'\n').replace(/\n{3,}/g,'\n\n').trim();
}

/** Resolve a documentation link, remove fragment/tracking duplicates, and reject credentials/non-HTTP URLs.
 * Network DNS/address restrictions remain enforced by the application's gateway for every request.
 */
export function documentUrl(value:string,base?:string):string|null {
  try {const u=new URL(documentText(value),base);if(!['http:','https:'].includes(u.protocol)||u.username||u.password)return null;
    u.hash='';for(const k of [...u.searchParams.keys()])if(/^utm_|^(fbclid|gclid)$/i.test(k))u.searchParams.delete(k);
    if(u.hostname==='github.com'&&u.pathname.includes('/blob/')){u.hostname='raw.githubusercontent.com';u.pathname=u.pathname.replace('/blob/','/');}
    return u.href;
  } catch {return null;}
}

/** Extract HTML anchors and Markdown inline/reference links without fetching them; ignores image links. */
export function documentLinks(text:string,base:string):Array<{url:string;title:string}> {
  const out:Array<{url:string;title:string}>=[];
  for(const m of text.matchAll(/<a\b[^>]*\bhref\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))[^>]*>([\s\S]*?)<\/a\s*>/gi)){
    const url=documentUrl(m[1]??m[2]??m[3],base);if(url)out.push({url,title:documentText(m[4].replace(/<[^>]*>/g,'')).trim()});
  }
  for(const m of text.matchAll(/(?<!!)\[([^\]]+)\]\(<?([^\s)>]+)>?(?:\s+"[^"]*")?\)|^\s*\[([^\]]+)\]:\s*<?([^\s>]+)>?/gm)){
    const url=documentUrl(m[2]??m[4],base);if(url)out.push({url,title:m[1]??m[3]});
  }
  return out;
}

/** Read a bounded response stream; cancels early when a page exceeds the byte allowance. */
async function boundedBody(response:Response,max:number):Promise<Uint8Array> {
  if(Number(response.headers.get('content-length')??0)>max){await response.body?.cancel();throw new Error('Document exceeds byte limit');}
  const reader=response.body?.getReader();if(!reader)return new Uint8Array();const chunks:Uint8Array[]=[];let length=0;
  try{for(;;){const r=await reader.read();if(r.done)break;length+=r.value.length;if(length>max)throw new Error('Document exceeds byte limit');chunks.push(r.value);}}
  catch(e){await reader.cancel().catch(()=>undefined);throw e;}finally{reader.releaseLock();}
  const all=new Uint8Array(length);let pos=0;for(const c of chunks){all.set(c,pos);pos+=c.length;}return all;
}

/** Collect reachable public documentation from catalogue links, maker sites and a recursive repository tree.
 * @param ctx Policy-enforcing HTTP/GitHub services; strict offline and denied sources remain respected.
 * @param rec Firmware catalogue record, including existing document URLs and maker/repository links.
 * @param options Additional manual URLs, page limit, cancellation, and a callback persisting each page.
 * @returns A persisted-ready discovery tree with explicit failures/limits. `complete` describes the discovered
 * public tree only; it cannot certify undisclosed, authenticated or JavaScript-only documentation exists.
 */
export async function collectDocumentTree(ctx:SourceContext,rec:FirmwareRecord,options:{urls?:string[];maxPages?:number;signal?:AbortSignal;previous?:DocumentTree;store:(page:DocumentPage)=>void;progress?:(fraction:number,message:string)=>void}):Promise<DocumentTree>{
  const maxPages=options.maxPages??256;
  const tree:DocumentTree={nodes:[],notes:[],complete:false,at:new Date().toISOString(),maxPages};
  const queue:Array<{node:DocumentNode;scope:string;optional?:boolean}>=[];const seen=new Set<string>();const robots=new Map<string,Robots|'unreachable'>();let totalBytes=0;
  /** Queue a unique documentation URL with its discovery parent, preserving existing document ids. */
  const add=(value:string,title:string,parentId:string|null=null,depth=0,scope='',id?:string,optional=false)=>{
    const url=documentUrl(value);if(!url||seen.has(url)||ASSET.test(url))return;
    seen.add(url);const node:DocumentNode={id:id??`web-${createHash('sha256').update(url).digest('hex').slice(0,20)}`,title:title||new URL(url).pathname,url,parentId,depth,status:'limited',reason:'Not fetched yet'};
    const prior=options.previous?.nodes.find(n=>n.url===url);if(prior){node.parentId=prior.parentId;node.depth=prior.depth;}
    tree.nodes.push(node);queue.push({node,scope,optional});
  };
  for(const d of rec.docs)if(d.url)add(d.url,d.title,null,0,'',d.id);
  for(const url of options.urls??[])add(url,'Manual');
  for(const key of ['site','install','cheatSheet'] as const){const url=rec.links[key];if(url&&!/github\.com|thefirmwarehub\.com|fm1-editor\.com/i.test(new URL(url).hostname))add(url,`${rec.name} — maker documentation`);}
  if(rec.repo&&!rec.versions.some(v=>v.sourcePath)){
    const rev=rec.versions.find(v=>v.sourceRev)?.sourceRev??rec.versions[0]?.tag??'HEAD';
    const base=`https://raw.githubusercontent.com/${rec.repo}/${encodeURIComponent(rev)}/`;
    try{
      const result=await ctx.github.api<{tree:Array<{path:string;type:string}>;truncated?:boolean}>(`/repos/${rec.repo}/git/trees/${encodeURIComponent(rev)}?recursive=1`);
      if(result.data.truncated)tree.notes.push('GitHub truncated its repository tree; some paths were not disclosed.');
      for(const f of result.data.tree??[])if(f.type==='blob'&&!isPrivateVendorFile(f.path)&&(/\.(md|markdown|rst|txt|pdf|docx|html?)$/i.test(f.path)||/(^|\/)(README|LICENSE|COPYING|NOTICE)$/i.test(f.path)))add(base+f.path.split('/').map(encodeURIComponent).join('/'),f.path,null,0,base);
    }catch(e){tree.notes.push(`Repository enumeration unavailable: ${(e as Error).message}`);}
    for(const path of ['README.md','CHANGELOG.md','docs/README.md','MANUAL.md'])add(base+path,path,null,0,base,`repo-${path.toLowerCase().replace(/[^a-z0-9]+/g,'-')}`,true);
  }
  /** Fetch a bounded public page, checking denied sources and robots before each redirect hop. */
  const fetchPage=async(value:string):Promise<{response:Response;url:string;bytes:Uint8Array}>=>{
    let url=value;
    for(let redirect=0;redirect<6;redirect++){
      const u=new URL(url);const forbidden=forbiddenUrlReason(url);if(forbidden)throw new Error(forbidden);
      const signal=options.signal?AbortSignal.any([options.signal,AbortSignal.timeout(20000)]):AbortSignal.timeout(20000);
      if(!robots.has(u.origin)){
        try{const r=await guardedFetch(ctx,`${u.origin}/robots.txt`,{signal,redirect:'manual'},'catalog','Reading documentation robots rules');robots.set(u.origin,robotsFromResponse(r.status,await boundedBody(r,256*1024)));}
        catch{robots.set(u.origin,'unreachable');}
      }
      const rules=robots.get(u.origin)!;if(rules==='unreachable')throw new Error('Robots rules unavailable; retry later');
      const access=robotsAllows(rules,'fBox',u.pathname+u.search);if(!access.allowed)throw new Error(`Blocked by robots.txt (${access.rule})`);
      if((access.crawlDelay??0)>20)throw new Error('Robots crawl delay exceeds this collector session; fetch manually');
      if(access.crawlDelay)await new Promise(r=>setTimeout(r,access.crawlDelay!*1000));
      const response=await guardedFetch(ctx,url,{signal,redirect:'manual',headers:{Accept:'text/html,text/plain,text/markdown,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document'}},'download','Fetching documentation');
      if(response.status>=300&&response.status<400){const next=documentUrl(response.headers.get('location')??'',url);await response.body?.cancel();if(!next)throw new Error('Invalid document redirect');url=next;continue;}
      const bytes=await boundedBody(response,Math.min(16*1024*1024,64*1024*1024-totalBytes));return {response,url,bytes};
    }throw new Error('Too many documentation redirects');
  };
  for(let i=0;i<queue.length;i++){
    const item=queue[i],n=item.node;
    if(options.signal?.aborted){tree.notes.push('Collection cancelled; remaining pages were not fetched.');break;}
    if(i>=maxPages||totalBytes>=64*1024*1024){tree.notes.push('Collection limit reached; increase maxPages or collect a narrower manual URL.');break;}
    options.progress?.(Math.min(.95,i/Math.max(queue.length,1)),`Documentation: ${n.title}`);
    try{
      const {response,url,bytes}=await fetchPage(n.url);totalBytes+=bytes.length;
      if(!response.ok){if(item.optional&&response.status===404){tree.nodes=tree.nodes.filter(x=>x!==n);continue;}throw new Error(`HTTP ${response.status}`);}
      if(!bytes.length)throw new Error('Empty document');
      const raw=new TextDecoder().decode(bytes),mime=response.headers.get('content-type')??'';
      const html=/text\/html/i.test(mime)||/^\s*(?:<!doctype html|<html)/i.test(raw);
      const format=raw.startsWith('%PDF-')?'pdf':/\.docx(?:$|\?)/i.test(url)&&bytes[0]===80&&bytes[1]===75?'docx':html||/\.(md|markdown)(?:$|\?)/i.test(url)?'markdown':'text';
      if(format==='text'&&(bytes.includes(0)||/application\/(?:octet-stream|zip)/i.test(mime)))throw new Error('Unsupported binary document');
      const text=html?htmlDocument(raw):raw;
      if(html){n.title=documentText(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(raw)?.[1]?.replace(/<[^>]*>/g,'')??/<title[^>]*>([\s\S]*?)<\/title>/i.exec(raw)?.[1]??n.title).trim();
        if(!text)throw new Error('No readable server-rendered content; JavaScript-only page');}
      n.status='stored';delete n.reason;n.format=format;
      options.store({node:n,bytes:html?new TextEncoder().encode(text):bytes,format,originalBytes:bytes,originalFormat:html?'html':format});
      if(format==='pdf'||format==='docx')continue;
      const current=new URL(url);
      const rootMatch=/^(.*?\/(?:docs?|documentation|manuals?|guides?|learn|tutorials?|help|reference|wiki))(?:\/|$)/i.exec(current.pathname);
      const scope=item.scope||(rootMatch?current.origin+rootMatch[1]+'/':'');
      for(const link of documentLinks(raw,url)){
        const u=new URL(link.url);const inScope=scope&&(link.url.startsWith(scope)||link.url===scope.slice(0,-1));
        const docLike=DOC.test(u.pathname)||/\b(manual|documentation|user guide|tutorial|reference)\b/i.test(link.title);
        // A generic external HTML page is not a manual: avoid recursively crawling shops and articles.
        const externalManual=/\b(manual|documentation|user guide)\b/i.test(link.title)||/\/(?:docs?|documentation|manuals?)(?:\/|$)|\.(?:pdf|docx|md|markdown)$/i.test(u.pathname);
        if((inScope||docLike)&&(u.origin===current.origin||externalManual)&&(!u.hostname.includes('githubusercontent.com')||docLike)&&!/(?:login|logout|account|checkout|cart|privacy|terms)(?:\/|$)/i.test(u.pathname)&&!isPrivateVendorFile(u.pathname))
          add(link.url,link.title,n.id,n.depth+1,inScope?scope:'');
      }
    }catch(e){n.status='failed';n.reason=(e as Error).message;}
  }
  if(!tree.nodes.length)tree.notes.push('No public documentation URLs or repository were supplied. Add a manual URL or import documents locally.');
  tree.complete=tree.nodes.some(n=>n.status==='stored')&&tree.nodes.every(n=>n.status==='stored')&&!tree.notes.length;
  for(const n of tree.nodes)if(n.parentId&&!tree.nodes.some(p=>p.id===n.parentId))n.parentId=null;
  return tree;
}

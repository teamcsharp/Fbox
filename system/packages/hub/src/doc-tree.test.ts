import {describe,expect,it} from 'vitest';
import {collectDocumentTree,documentLinks,documentUrl,htmlDocument,type DocumentPage} from './doc-tree';
import {emptyLinks,type FirmwareRecord} from './model';
import type {SourceContext} from './sources';

/** Build an in-memory HTTP fixture with explicit robots rules and no external network access. */
function fixture(pages:Record<string,string|Response>,repo=false){
  const requests:string[]=[],stored:DocumentPage[]=[];
  const ctx={userAgent:'fBox/test',host:{fetch:async(url:string)=>{requests.push(url);if(url.endsWith('/robots.txt'))return new Response('User-agent: *\nDisallow: /manual/private');const p=pages[url];return typeof p==='string'?new Response(p,{headers:{'content-type':p.startsWith('<')?'text/html':'text/plain'}}):p?.clone()??new Response('',{status:404});}},github:{api:async()=>({data:{tree:[{type:'blob',path:'docs/nested/guide.md'},{type:'blob',path:'src/main.c'},{type:'blob',path:'README.md'}]}})}} as unknown as SourceContext;
  const rec={id:'test',name:'Example',docs:[],versions:[],repo:repo?'owner/repo':null,links:{...emptyLinks(),site:repo?null:'https://maker.example/'}} as unknown as FirmwareRecord;
  return {ctx,rec,requests,stored,store:(page:DocumentPage)=>stored.push(page)};
}
describe('documentation trees',()=>{
  it('follows explicitly linked external manuals without crawling external shops',async()=>{
    const f=fixture({'https://maker.example/':'<html><a href="https://shop.example/product.htm">Stereo Reverb</a><a href="https://docs.example/manual">User guide</a></html>','https://docs.example/manual':'<main><h1>Manual</h1><a href="/manual/keys">Keys</a></main>','https://docs.example/manual/keys':'<main><h1>Keys</h1></main>'});
    const tree=await collectDocumentTree(f.ctx,f.rec,{store:f.store});expect(tree.complete).toBe(true);expect(tree.nodes).toHaveLength(3);expect(f.requests.some(u=>u.includes('shop.example'))).toBe(false);
    f.rec.docs=tree.nodes.map(n=>({id:n.id,title:n.title,url:n.url})) as FirmwareRecord['docs'];
    const refreshed=await collectDocumentTree(f.ctx,f.rec,{store:f.store,previous:tree});expect(refreshed.nodes.map(n=>n.parentId)).toEqual(tree.nodes.map(n=>n.parentId));
  });
  it('discovers chapters and links recursively, preserves parents, deduplicates fragments, and strips executable content',async()=>{
    const f=fixture({'https://maker.example/':'<html><a href="/manual">Manual</a></html>','https://maker.example/manual':'<main><h1>Manual</h1><a href="/manual/controls#knobs">Controls</a><a href="/manual/controls#keys">Keys</a><script>steal()</script></main>','https://maker.example/manual/controls':'<main><h1>Controls</h1><p>Turn the knob.</p><a href="/manual">Back</a></main>'});
    const tree=await collectDocumentTree(f.ctx,f.rec,{store:f.store});expect(tree.complete).toBe(true);expect(tree.nodes).toHaveLength(3);
    const child=tree.nodes.find(n=>n.title==='Controls')!;expect(child.parentId).toBe(tree.nodes.find(n=>n.title==='Manual')!.id);
    expect(new TextDecoder().decode(f.stored[1].bytes)).toContain('# Manual');expect(new TextDecoder().decode(f.stored[1].bytes)).not.toContain('steal');
    expect(f.requests.filter(u=>u.includes('/controls'))).toHaveLength(1);
  });
  it('keeps blocked, failed and page-limited nodes explicit and never claims completeness',async()=>{
    const f=fixture({'https://maker.example/':'<html><a href="/manual/private">Manual</a><a href="/manual/missing">Guide</a><a href="/manual/later">Guide</a></html>'});
    const tree=await collectDocumentTree(f.ctx,f.rec,{store:f.store,maxPages:3});expect(tree.complete).toBe(false);
    expect(tree.nodes.map(n=>n.status)).toEqual(['stored','failed','failed','limited']);expect(f.requests).not.toContain('https://maker.example/manual/private');
    expect(tree.nodes[2].reason).toBe('HTTP 404');expect(tree.notes.join(' ')).toContain('limit');
  });
  it('enumerates nested repository documentation beyond the README and follows relative Markdown links',async()=>{
    const base='https://raw.githubusercontent.com/owner/repo/HEAD/';const f=fixture({[base+'README.md']:'# Project\n[Guide](docs/nested/guide.md)',[base+'docs/nested/guide.md']:'# Guide\n[Extra](extra.md)',[base+'docs/nested/extra.md']:'# Extra'},true);
    const tree=await collectDocumentTree(f.ctx,f.rec,{store:f.store});expect(tree.complete).toBe(true);expect(tree.nodes).toHaveLength(3);expect(tree.nodes.some(n=>n.url.endsWith('extra.md'))).toBe(true);expect(f.requests.some(u=>u.endsWith('main.c'))).toBe(false);
  });
  it('checks redirect targets, rejects non-document bytes, and keeps independent pages after failures',async()=>{
    const f=fixture({'https://maker.example/':'<html><a href="/manual/redir">Manual</a><a href="/manual/bad">Manual</a></html>','https://maker.example/manual/redir':new Response(null,{status:302,headers:{location:'/manual/private'}}),'https://maker.example/manual/bad':new Response(new Uint8Array([0,1,2]))});
    const tree=await collectDocumentTree(f.ctx,f.rec,{store:f.store});expect(tree.nodes.filter(n=>n.status==='failed')).toHaveLength(2);expect(f.requests).not.toContain('https://maker.example/manual/private');
  });
  it('normalizes URLs and preserves readable sections without executing markup',()=>{
    expect(documentUrl('javascript:alert(1)')).toBeNull();expect(documentUrl('https://u:p@example.com/doc')).toBeNull();expect(documentUrl('/manual?a=1&utm_source=x#part','https://a.test/')).toBe('https://a.test/manual?a=1');
    expect(documentLinks('[A](chapter.md)\n[b]: next.md','https://a.test/docs/readme.md').map(x=>x.url)).toEqual(['https://a.test/docs/chapter.md','https://a.test/docs/next.md']);
    expect(htmlDocument('<main><h2>MIDI &amp; sync</h2><p>Use USB.</p><style>hidden</style></main>')).toBe('## MIDI & sync\n\nUse USB.');
  });
});

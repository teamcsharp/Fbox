/** Build the product-independent browser module, API guide and example inside desktop resources. */
import {createRequire} from 'node:module';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {resolve,join,dirname} from 'node:path';
import {writeFileSync,readFileSync,existsSync} from 'node:fs';
const systemDir=resolve(fileURLToPath(new URL('..',import.meta.url)));
const require=createRequire(join(systemDir,'apps/desktop/package.json'));
const {build}=await import(pathToFileURL(require.resolve('vite')).href);
const out=join(systemDir,'apps/desktop/resources/docs-kit');
await build({configFile:false,logLevel:'warn',resolve:{dedupe:['react','react-dom']},define:{'process.env.NODE_ENV':'"production"'},build:{outDir:out,emptyOutDir:true,minify:true,lib:{entry:join(systemDir,'packages/docs/src/portable.tsx'),formats:['es'],fileName:()=> 'index.js'}}});
writeFileSync(join(out,'package.json'),JSON.stringify({name:'@fbox/documentation-viewer',version:'1.0.0',type:'module',private:true,main:'index.js',exports:'./index.js',description:'Product-independent browser documentation viewer with dynamic styles.'},null,2));
writeFileSync(join(out,'styles.json'),JSON.stringify({format:'fbox-doc-styles',version:1,profiles:[]},null,2));
writeFileSync(join(out,'example.html'),`<!doctype html><html><meta charset="utf-8"><title>Documentation viewer example</title><body><label>Product content <textarea id="content" rows="5" style="width:95%"># Acme Calendar\n\n## Getting started\n\nCreate an event and invite your team.\n\n## Keyboard shortcuts\n\n- N: new event\n- S: search</textarea></label><div id="docs"></div><script type="module">
import {createDocumentationViewer} from './index.js';
const library=await fetch('./styles.json').then(r=>r.json());
const content=document.getElementById('content');
const viewer=createDocumentationViewer(document.getElementById('docs'),{markdown:content.value,title:'Acme Calendar',profiles:library.profiles});
content.addEventListener('input',()=>viewer.update({markdown:content.value}));
window.documentationViewer=viewer;
</script></body></html>`);
writeFileSync(join(out,'README.md'),[
 '# Portable documentation viewer','',
 'Browser ES module for any product. No Electron, fBox services or firmware is required. React, rendering and CSS are bundled. No telemetry or remote assets are loaded.','',
 '## Try it','Serve this folder over HTTP (for example, python -m http.server) and open example.html. Edit the calendar-product content, switch styles, search and adjust text size. ES modules require HTTP or a bundler rather than file://.','',
 '## API','Import createDocumentationViewer from index.js. Call createDocumentationViewer(element, options). Options: markdown (required), title, kind (manual/reference/hotkeys/changelog/pitch/firmware-page), style (registered id), profiles (validated profiles from styles.json).','',
 'The returned viewer.update({markdown: nextMarkdown}) replaces evolving content. viewer.update({style: nextStyle}) changes the design. viewer.exportHtml() returns an inert self-contained HTML snapshot. viewer.destroy() releases the DOM and event handlers.','',
 'styles.json uses format fbox-doc-styles and version 1. Profile provenance is retained but never fetched. Invalid profiles throw. Each viewer has its own controls; style registration is shared within a module instance.','',
 'Feed current Markdown from your product documentation generator, API or build pipeline. The package generates its document model and presentation from this content; it does not inspect unrelated source code automatically.','',
 '## Distribution','Third-party notices are included. The package is private by default; select your package name and distribution terms before publishing.',''
].join('\n'));
const notices=[];
for(const name of ['react','react-dom','scheduler','zod']){
  try{let path;try{path=require.resolve(name);}catch{path=createRequire(require.resolve('react-dom/package.json')).resolve(name);}let dir=dirname(path);for(let i=0;i<5;i++,dir=dirname(dir)){const file=join(dir,'LICENSE');if(existsSync(file)){notices.push(`## ${name}\n\n${readFileSync(file,'utf8')}`);break;}}}catch{}
}
writeFileSync(join(out,'THIRD-PARTY-NOTICES.txt'),notices.join('\n\n'));
console.log('resources/docs-kit (standalone documentation viewer)');

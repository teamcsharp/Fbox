import {cmd,type Project,type Command,type Widget,type Instrument} from '@fm1box/project-model';
import {createWidget} from '@fm1box/canvas';

/** Presentation adapter version; old temporary/saved templates can be enriched without replacing edits. */
export const SOURCE_PRESENTATION_VERSION=1;
/** Evidence-backed additions; reconstructed widgets are study layouts, not native execution adapters. */
export interface SourcePresentation {command:Command|null;pages:string[];instruments:string[];note:string}

/** Build study pages from explicit page tables and named sound modules from Bodhi's documented implementation.
 * Existing IDs are preserved, so repeating enrichment never overwrites user edits. Generic page tables retain
 * their literal names and parameter references; geometry is explicitly a study layout. Bodhi's four-control
 * page geometry is supported only when its source contract matches. Missing/dynamic tables are not invented.
 */
export function sourcePresentation(project:Project,files:Record<string,string>,firmwareId:string):SourcePresentation {
  const ops:Command['ops']=[],pages:string[]=[],instruments:string[]=[];
  const namespace=firmwareId.replace(/[^a-z0-9]/gi,'_');
  let order=project.screenOrder.length;
  for(const [file,source]of Object.entries(files)){
    if(!/\.(c|cc|cpp|h|hpp)$/.test(file)||/(^|\/)(tests?|host|web|examples?)\//i.test(file))continue;
    const labels=new Map([...source.matchAll(/\[(P_[A-Z0-9_]+)\]\s*=\s*\{\s*"([^"]+)"/g)].map(match=>[match[1]!,match[2]!]));
    const rows=[...source.matchAll(/\[((?:PG|PAGE|SCREEN|SCR)_[A-Z0-9_]+)\]\s*=\s*\{\s*"([^"]+)"\s*,\s*([A-Z][A-Z0-9_]*)\s*,\s*\{([^{}]+)\}\s*\}/g)];
    for(const row of rows){
      const refs=row[4]!.split(',').map(ref=>ref.trim()).filter(ref=>/^[A-Z][A-Z0-9_]*$/.test(ref));
      if(!refs.length)continue;
      const id=`scr_pages_${namespace}_${file.replace(/[^a-z0-9]/gi,'_')}_${row[1]}`;
      pages.push(id);if(project.screens[id])continue;
      const line=source.slice(0,row.index).split('\n').length;
      const bodhi=/PAGE\[set\.page\]\.k\[i\]/.test(source)&&source.includes('cv_blit(0, 160)')&&refs.length===4;
      const widgets:Widget[]=[];
      /** Create a stable nested widget with explicit source-oriented names; IDs stay unique across pages. */
      const widget=(type:Widget['type'],name:string,x:number,y:number,w:number,h:number,props:Record<string,unknown>={},children?:Widget[]):Widget=>({...createWidget(type,{id:`${id}_w${widgetsCreated++}`,name,x,y,w,h,props}),...(children?{children}:{})});
      let widgetsCreated=0;
      widgets.push(widget('group','Header / status module',0,0,240,32,{},[
        widget('text','Firmware title',8,4,130,12,{text:project.name,color:'#FFFFFF'}),
        widget('text','Preset / note status',8,18,220,10,{text:'Preset / note: dynamic firmware state',color:'#999999'}),
      ]));
      if(bodhi)widgets.push(widget('group','Animated scene / draw_scene (source module)',0,32,240,128,{},[
        widget('text','Source-only animation',8,44,224,30,{text:'Animated scene: inspect scene.c\nLive rendering runs in the Twin',color:'#999999'}),
      ]));
      widgets.push(widget('text',`${row[2]} page title`,4,bodhi?162:36,232,12,{text:row[2],color:'#FFBB44'}));
      refs.forEach((ref,index)=>{
        const x=bodhi?4+index*59:4+(index%4)*59,y=bodhi?182:58+Math.floor(index/4)*60;
        widgets.push(widget('group',`Knob ${index+1}: ${labels.get(ref)??ref}`,x,y,55,46,{},[
          widget('text',`${ref} label`,0,0,55,10,{text:labels.get(ref)??ref,color:'#AAAAAA'}),
          widget('text',`${ref} dynamic value`,0,16,55,14,{text:'--',color:'#FFBB44'}),
          widget('rect',`${ref} value bar`,0,38,55,4,{fill:'#5B5B65'}),
        ]));
      });
      ops.push(...cmd.addScreen(project,{id,name:row[2]!,kind:'screen',background:'#000000',widgets,notes:`Source page ${row[1]} declared at ${file}:${line}; button ${row[3]}, controls ${refs.join(', ')}. Page identity verified from the literal table. Editable study layout${bodhi?' using the source four-knob geometry':''}; values and animation remain dynamic/source-only, not a pixel-exact native renderer.`}).ops.filter(op=>op.path[0]!=='screenOrder'&&op.path[0]!=='flow'));
      ops.push({op:'insert',path:['screenOrder'],index:order++,value:id});
    }
  }
  const app=files['app/app.c']??'',ritual=files['app/ritual.c']??'';
  if(app.includes('MonkSynthEngine')&&app.includes('monk_synth_process')){
    const modules=[{key:'monk',name:'MonkSynth chanting voice',file:'app/app.c',symbol:'monk_synth_process',description:'Chanting synthesis engine; keys and MIDI notes play the lead voice.'},
      ...(app.includes('monk_synth_set_drone')?[{key:'drone',name:'MonkSynth drone',file:'app/app.c',symbol:'monk_synth_set_drone',description:'Drone sound module within MonkSynth; not a separate DSP engine.'}]:[]),
      ...[{key:'nga',name:'NGA — frame drum',symbol:'rt_nga'},{key:'sil',name:'SILNYEN — cymbals',symbol:'rt_sil'},{key:'bell',name:'DRILBU — bell',symbol:'rt_bell'}].filter(module=>ritual.includes(`${module.symbol}(`)).map(module=>({...module,file:'app/ritual.c',description:'Percussion voice named in the source documentation; synthesized by the ritual module.'}))];
    for(const module of modules){
      const id=`ins_${namespace}_${module.key}`;instruments.push(id);if(project.instruments[id])continue;
      const text=files[module.file]!,line=text.slice(0,text.indexOf(module.symbol)).split('\n').length;
      const instrument:Instrument={id,name:module.name,category:'imported',kind:'source',sourceRef:{firmwareId,symbol:module.symbol,files:[module.file]},presets:[],screenIds:pages,provenance:{origin:`anatomy:${firmwareId}`,license:project.provenance?.[0]?.license,confidence:'verified-source',path:`${module.file}:${line}`,note:`${module.description} Source-backed review entry; playback uses the original firmware, no independent fBox DSP graph was recovered.`}};
      ops.push({op:'set',path:['instruments',id],value:instrument});
    }
  }
  return {command:ops.length?{label:'Recover named firmware pages and sound modules',ops}:null,pages,instruments,note:'Explicit page tables and supported source modules recovered. Other dynamic pages/voices can remain undiscovered; routine studies and inferred candidates are retained separately.'};
}

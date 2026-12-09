/** Editable, original fBox starter projects inspired by community firmware workflows (OP-20). */
import { createEmptyProject, getHardwareProfile, newId, Project, type Provenance, type Widget } from '@fm1box/project-model';
import { createWidget, mesh2dPropsFromPayload, sampleInstrumentMesh } from '@fm1box/canvas';
import { instantiateInstrument } from '@fm1box/instruments';

/** Offline starter catalogue. These are native designs, not copied engines or recovered firmware. */
export const STARTER_TEMPLATES = [
  { id: 'dinghy-keys', name: 'Dinghy-style keys', upstream: 'Dinghy', url: 'https://github.com/zvenson/dinghy', instrument: 'fm1box.fmKeys', color: '#FFCB70', layout: 'keys', description: 'Playable FM keys, four bound controls and a MIDI note display.' },
  { id: 'felucca-synth', name: 'Felucca-style synth', upstream: 'Felucca-Engines', url: 'https://github.com/hugelton/Felucca-Engines', instrument: 'fm1box.subBass', color: '#76DDB5', layout: 'synth', description: 'Subtractive bass with an editable oscillator, filter and envelope graph.' },
  { id: 'sloop-pads', name: 'SLOOP-style pads', upstream: 'SLOOP', url: 'https://github.com/isod89/sloop-fm1', instrument: 'fm1box.drumKit', color: '#EE92CD', layout: 'pads', description: 'Drum graph and editable pad-grid layout; sequencing and sample recording are not included.' },
  { id: 'h1-instrument-pictures', name: 'Instrument pictures (h1 style)', upstream: 'h1', url: 'https://github.com/jakehandy/h1', instrument: 'fm1box.drumKit', color: '#FFA200', layout: 'pictures', description: 'An animated 2D instrument picture (mesh2d) that reacts to note velocity, a DSP parameter and CC 1, plus two mapped knobs. Paste your own Blender meshes with Ctrl+V.' },
  { id: 'fm1-base-minimal', name: 'fm1-base minimal', upstream: 'fm1-base', url: 'https://github.com/charlesvestal/fm1-base', instrument: 'fm1box.pluck', color: '#91BDFF', layout: 'minimal', description: 'One plucked instrument and a compact control screen to extend.' },
] as const;

/** Create a complete independent project; all graphs, widgets and control bindings remain editable. */
export function createStarterProject(templateId: string, name: string): Project {
  if(templateId==='studio-demo') return createStudioDemo(name);
  const template = STARTER_TEMPLATES.find((t) => t.id === templateId);
  if (!template) throw new Error(`Unknown starter template: ${templateId}`);
  const project = createEmptyProject(name);
  const note = 'Independent fBox-native interpretation. No upstream code or assets copied; sound and behaviour are not equivalent to the original firmware. Hardware validation is pending.';
  const provenance: Provenance = { origin: `fm1box-starter:${template.id}`, url: template.url, license: 'MIT', confidence: 'inferred', note };
  const made = instantiateInstrument(template.instrument, project);
  const graph = made.graph!;
  const screenId = newId('scr');
  const widgets: Widget[] = [];
  const text = (name: string, value: string, x: number, y: number, w = 220) => widgets.push(createWidget('text', { id: newId('w'), name, x, y, w, h: 14, props: { text: value, color: template.color } }));
  text('Title', template.name, 10, 10);
  text('Instrument', made.instrument.name, 10, 29);
  const controls = getHardwareProfile(project.hardwareProfileId).controls.filter((c) => c.type === 'encoder').slice(2, 6);
  const pictures = template.layout === 'pictures';
  graph.params.slice(0, template.layout === 'minimal' || pictures ? 2 : 4).forEach((param, i) => {
    const ref = `${graph.id}.${param.id}`;
    widgets.push(createWidget('knob', {
      id: newId('w'), name: param.name, x: 10 + (i % 2) * 116, y: pictures ? 160 : 52 + Math.floor(i / 2) * 60, w: 104, h: pictures ? 50 : 54,
      props: { label: param.name, value: param.default, min: param.min, max: param.max, color: template.color, showValue: true },
      bindings: { value: { source: 'param', ref } }, focusIndex: i,
    }));
    if (controls[i]) for (const [event, direction] of [['cw', 1], ['ccw', -1]] as const) {
      project.controlMap.push({ id: newId('map'), controlId: controls[i]!.id, event, scope: screenId, action: { type: 'param.inc', ref, value: direction * (param.step ?? (param.max - param.min) / 100) } });
    }
  });
  if (pictures) {
    // OP-22: h1-style animated instrument picture; channel 1 = beater (velocity), 2 = skin (first parameter), 3 = cone (CC 1)
    const first = graph.params[0];
    widgets.push(createWidget('mesh2d', {
      id: newId('w'), name: 'Drum picture', x: 70, y: 50, w: 100, h: 100, props: mesh2dPropsFromPayload(sampleInstrumentMesh()),
      bindings: {
        a1: { source: 'midi', ref: 'velocity' },
        ...(first ? { a2: { source: 'param', ref: `${graph.id}.${first.id}` } } : {}),
        a3: { source: 'midi', ref: 'cc:1' },
      },
    }));
  } else if (template.layout === 'pads') {
    for (let i = 0; i < 8; i++) {
      widgets.push(createWidget('rect', { id: newId('w'), name: `Pad ${i + 1} layout`, x: 10 + (i % 4) * 56, y: 177 + Math.floor(i / 4) * 22, w: 50, h: 18, props: { fill: template.color } }));
    }
  } else {
    text('MIDI label', 'MIDI NOTE', 10, 184, 90);
    widgets.push(createWidget('text', { id: newId('w'), name: 'Live MIDI note', x: 116, y: 184, w: 110, h: 14, bindings: { text: { source: 'midi', ref: 'note', format: '%d' } } }));
  }
  text('Hint', 'Edit: Screens / DSP / Composer', 10, 223);
  made.instrument.screenIds = [screenId];
  made.instrument.provenance = provenance;
  project.instruments[made.instrument.id] = made.instrument;
  project.graphs[graph.id] = graph;
  project.screens[screenId] = { id: screenId, name: template.name, kind: 'screen', background: '#11151D', widgets, instrumentId: made.instrument.id, notes: `${template.description} ${note}` };
  project.screenOrder = [screenId];
  project.flow.initial = screenId;
  project.description = `${template.description}\n${note}`;
  project.provenance = [provenance];
  project.settings.starter = { id: template.id, version: 1, upstream: template.upstream, url: template.url, note };
  return Project.parse(project);
}

/** Complete native demo: playable DSP, parameter mappings, screen flow and animated transitions. */
export function createStudioDemo(name='fBox studio demo'):Project {
  const p=createStarterProject('dinghy-keys',name);
  const first=p.screens[p.screenOrder[0]!]!;
  first.name='Play FM keys';
  const secondId=newId('scr');
  p.screens[secondId]={...structuredClone(first),id:secondId,name:'Shape the sound',widgets:first.widgets.map(w=>({...structuredClone(w),id:newId('w')})),notes:'Editable demo screen. Both screens bind to the same live DSP parameters.'};
  p.screenOrder.push(secondId);
  const motionId=newId('mot');
  p.motions[motionId]={id:motionId,name:'Slide between pages',kind:'slide',direction:'left',durationMs:250,easing:'easeInOut',tracks:[]};
  const button=getHardwareProfile(p.hardwareProfileId).controls.find(c=>c.type==='button'&&/PLAY/i.test(c.label))??getHardwareProfile(p.hardwareProfileId).controls.find(c=>c.type==='button')!;
  p.flow.edges=[{id:newId('edge'),from:first.id,to:secondId,trigger:{type:'button',ref:button.id,event:'press'},motionId},{id:newId('edge'),from:secondId,to:first.id,trigger:{type:'button',ref:button.id,event:'press'},motionId}];
  p.flow.layout={[first.id]:{x:40,y:60},[secondId]:{x:340,y:60}};
  p.flow.variables=[{name:'demoMode',initial:1}];
  p.controlMap.push(...p.controlMap.map(m=>({...m,id:newId('map'),scope:secondId})));
  p.description=`Interactive studio demo. Play keys, turn mapped knobs and press ${button.label} to change screens. Edit DSP, controls, flow and motion; preview changes in the project Twin.`;
  p.settings.demo={version:1,navigationControl:button.id};
  p.settings.starter={id:'studio-demo',kind:'native',note:'Native fBox demo, not an emulation of an upstream firmware.'};
  return Project.parse(p);
}

/** Dissect the current editable design, including any edits made since template creation. */
export function inspectStarterProject(project: Project) {
  return {
    starter: project.settings.starter ?? null,
    screens: Object.values(project.screens).map((s) => ({ id: s.id, name: s.name, widgets: s.widgets.map((w) => ({ id: w.id, name: w.name, type: w.type, bindings: w.bindings })) })),
    instruments: Object.values(project.instruments).map((i) => ({ id: i.id, name: i.name, graphId: i.graphId, provenance: i.provenance })),
    graphs: Object.values(project.graphs).map((g) => ({ id: g.id, name: g.name, nodes: g.nodes, edges: g.edges, params: g.params })),
    controls: project.controlMap,
    guide: (project.settings.starter as {kind?:string}|undefined)?.kind === 'source'
      ? 'Edit original files in Composer > Edit original source. Analyse & dissect refreshes Anatomy symbols and Composer elements. SOURCE-TEMPLATE.md records provenance, dependencies and omitted assets. fBox Build builds the composition, not the whole original firmware.'
      : 'Edit widgets in Screens and nodes in DSP. Analyse an acquired original in Anatomy, then select it in Composer to examine or reuse its elements. This starter contains independent fBox code only.',
  };
}

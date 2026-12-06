import {describe,it,expect} from 'vitest';
import {createEmptyProject,exportInstrument,importElement,unpackArchive} from '@fm1box/project-model';
describe('portable instrument dependencies',()=>{
  it('round-trips source and licences into fresh isolated roots and refuses missing/traversing dependencies',()=>{
    const project=createEmptyProject('Source');project.instruments.voice={id:'voice',name:'Voice',category:'imported',kind:'source',presets:[],screenIds:[],sourceRef:{firmwareId:'local:source',symbol:'voice_render',files:['dsp/voice.c']},provenance:{origin:'source',confidence:'inferred',license:'MIT'}};
    const files={'dsp/voice.c':new TextEncoder().encode('#include "voice.h"'),'dsp/voice.h':new TextEncoder().encode('void voice_render(void);'),'LICENSE':new TextEncoder().encode('MIT')};
    const bytes=exportInstrument(project,'voice',files),first=importElement(bytes),second=importElement(bytes);
    expect(first.sourceRoot).not.toEqual(second.sourceRoot);
    expect(first.sourceFiles![`${first.sourceRoot}/dsp/voice.h`]).toEqual(files['dsp/voice.h']);
    expect(first.instrument!.sourceRef!.files).toEqual([`${first.sourceRoot}/dsp/voice.c`]);
    expect(unpackArchive(bytes).files['source/LICENSE']).toEqual(files.LICENSE);
    expect(()=>importElement(exportInstrument(project,'voice',{'LICENSE':files.LICENSE}))).toThrow(/missing/i);
    expect(()=>exportInstrument(project,'voice',{'../escape':files.LICENSE})).toThrow();
  });
});

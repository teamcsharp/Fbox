import {describe,it,expect} from 'vitest';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {createEmptyProject,ProjectStore} from '@fm1box/project-model';
import {validateProps} from '@fm1box/canvas';
import {sourcePresentation} from '../apps/desktop/src/main/source-presentation';
describe('source presentation',()=>{
  it('recovers the eight declared Bodhi pages and five sound modules, preserves nesting and never overwrites edits',()=>{
    const files=JSON.parse(gunzipSync(readFileSync('apps/desktop/resources/starters/source-bodhi.json.gz')).toString()).files;
    const project=createEmptyProject('Bodhi'),result=sourcePresentation(project,files,'test:bodhi');
    const store=new ProjectStore(project);store.apply(result.command!);
    expect(result.pages).toHaveLength(8);expect(result.instruments).toHaveLength(5);
    const page=store.project.screens[result.pages[0]!]!;
    expect(page.name).toBe('VOICE');expect(page.widgets.filter(widget=>widget.name.startsWith('Knob'))).toHaveLength(4);
    expect(page.widgets.find(widget=>widget.name.startsWith('Knob'))!.children).toHaveLength(3);
    /** Validate nested properties against the actual canvas widget library. */
    const validate=(widgets:typeof page.widgets)=>{for(const widget of widgets){expect(validateProps(widget.type,widget.props),widget.name).toEqual([]);validate(widget.children??[]);}};validate(page.widgets);
    expect(sourcePresentation(store.project,files,'test:bodhi').command).toBeNull();
  });
});

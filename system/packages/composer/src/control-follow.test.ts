import {describe,it,expect} from 'vitest';
import {controlCandidates} from './control-follow';
describe('observed controls and source candidates',()=>{
  it('prefers mapped targets and labels name-only matches as inferred',()=>{
    const nodes=[{id:'1',name:'app_knob',kind:'function'},{id:'2',name:'draw',kind:'function'}];
    const result=controlCandidates(nodes,{controlId:'encoder.0',label:'SELECT'},['draw']);
    expect(result[0]).toEqual({id:'2',reason:'Project control mapping'});expect(result[1].reason).toContain('execution not traced');
  });
  it('does not invent a connection when no source evidence matches',()=>{expect(controlCandidates([{id:'1',name:'draw',kind:'screen'}],{controlId:'button.SHIFT',label:'SHIFT'})).toEqual([]);});
});

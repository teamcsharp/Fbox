/** Source node subset used to suggest input handlers without claiming a runtime call trace. */
export interface ControlNode {id:string;name:string;kind:string}
/** Rank explicit mapping targets first, then source-handler naming evidence. Empty means no known match.
 * @param nodes Scanned source nodes. @param input Observed device control id and label.
 * @param references Explicit project control-map targets, which may still represent recovered approximations.
 */
export function controlCandidates(nodes:ControlNode[],input:{controlId:string;label:string},references:string[]=[]):Array<{id:string;reason:string}> {
  const type=input.controlId.split('.')[0];
  const pattern=type==='encoder'?/knob|encoder|rotary|dial/i:type==='key'||type==='midi'?/note|midi|keyboard|key_on|key_off/i:type==='pot'?/pot|volume|master|adc/i:/button|key_event|key_handler/i;
  const label=input.label.replace(/[^a-z0-9]+/gi,'_').toLowerCase();
  return nodes.map(n=>({id:n.id,score:references.some(r=>r===n.id||r.toLowerCase()===n.name.toLowerCase())?3:label.length>2&&n.name.toLowerCase().split('_').includes(label)?2:pattern.test(n.name)?1:0}))
    .filter(n=>n.score>0).sort((a,b)=>b.score-a.score).slice(0,12).map(n=>({id:n.id,reason:n.score===3?'Project control mapping':'Inferred from handler name; execution not traced'}));
}

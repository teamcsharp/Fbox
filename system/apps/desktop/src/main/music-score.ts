/** Portable MusicXML export of reviewed notes, quantized to 1/16 notes at 120 BPM. */
interface ScoreTrack {name:string;channel:number;program:number|null;mode:string;notes:Array<{atMs:number;durationMs:number;note:number}>}
/** Escape user/firmware labels before placing them in XML text. */
function xml(value:string){return value.replace(/[<>&"']/g,c=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&apos;'}[c]!));}
/** Write parts, rests, polyphonic voices, barline ties and channel/program mappings without requiring a notation application. */
export function musicXml(title:string,tracks:ScoreTrack[]):string {
  const parts=tracks.filter(track=>track.mode!=='sample'),bar=1920;
  const body=parts.map((track,index)=>{
    const notes=track.notes.map(note=>({pitch:note.note,start:Math.round(note.atMs*.96/120)*120,end:Math.max(Math.round(note.atMs*.96/120)*120+120,Math.round((note.atMs+note.durationMs)*.96/120)*120)})).sort((a,b)=>a.start-b.start);
    const voices:Array<typeof notes>=[];
    for(const note of notes){let voice=voices.find(items=>items.at(-1)!.end<=note.start);if(!voice){voice=[];voices.push(voice);}voice.push(note);}
    if(!voices.length)voices.push([]);
    const count=Math.max(1,Math.ceil(Math.max(0,...notes.map(n=>n.end))/bar));
    let measures='';
    for(let m=0;m<count;m++){
      let content=m===0?'<attributes><divisions>480</divisions><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes><direction><sound tempo="120"/></direction>':'';
      for(let v=0;v<voices.length;v++){
        if(v)content+=`<backup><duration>${bar}</duration></backup>`;let cursor=m*bar;
        for(const note of voices[v]!.filter(n=>n.start<(m+1)*bar&&n.end>m*bar)){
          const start=Math.max(m*bar,note.start),end=Math.min((m+1)*bar,note.end);
          if(start>cursor)content+=`<note><rest/><duration>${start-cursor}</duration><voice>${v+1}</voice></note>`;
          const steps=['C','C','D','D','E','F','F','G','G','A','A','B'],sharp=[1,3,6,8,10].includes(note.pitch%12);
          const ties=(note.start<start?'<tie type="stop"/>':'')+(note.end>end?'<tie type="start"/>':'');
          const notation=ties?`<notations>${ties.replace(/<tie /g,'<tied ')}</notations>`:'';
          content+=`<note><pitch><step>${steps[note.pitch%12]}</step>${sharp?'<alter>1</alter>':''}<octave>${Math.floor(note.pitch/12)-1}</octave></pitch><duration>${end-start}</duration>${ties}<voice>${v+1}</voice>${notation}</note>`;cursor=end;
        }
        if(cursor<(m+1)*bar)content+=`<note><rest/><duration>${(m+1)*bar-cursor}</duration><voice>${v+1}</voice></note>`;
      }
      measures+=`<measure number="${m+1}">${content}</measure>`;
    }
    return `<part id="P${index+1}">${measures}</part>`;
  }).join('');
  const list=parts.map((track,index)=>`<score-part id="P${index+1}"><part-name>${xml(track.name)}</part-name><score-instrument id="I${index+1}"><instrument-name>${xml(track.name)}</instrument-name></score-instrument><midi-instrument id="I${index+1}"><midi-channel>${track.channel}</midi-channel>${track.program===null?'':`<midi-program>${track.program+1}</midi-program>`}</midi-instrument></score-part>`).join('');
  return `<?xml version="1.0" encoding="UTF-8"?><score-partwise version="4.0"><work><work-title>${xml(title)}</work-title></work><identification><encoding><software>fBox</software><encoding-description>Estimated transcription; 120 BPM, 4/4, quantized to sixteenth notes. Review harmony, rhythm and percussion.</encoding-description></encoding></identification><part-list>${list}</part-list>${body}</score-partwise>`;
}

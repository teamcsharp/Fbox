import {describe,it,expect} from 'vitest';
import {musicXml} from './music-score';
import {performanceEvents} from './music-workbench';
import {writeSmf,readSmf} from '@fm1box/twin';
describe('editable music exports',()=>{
  const track={id:'bass',name:'Bass & voice',mode:'hybrid' as const,channel:3,program:12,notes:[{atMs:0,durationMs:2500,note:60,velocity:40},{atMs:2500,durationMs:250,note:62,velocity:55}]};
  it('retains MIDI channel/program and orders release before retrigger',()=>{const events=performanceEvents([track,{...track,id:'sample',mode:'sample'}]);expect(events).toHaveLength(5);expect(events[0]!.midi).toEqual([194,12]);expect(events[2]!.midi).toEqual([130,60,0]);const decoded=readSmf(writeSmf({format:0,ppq:480,tracks:[events.map(e=>({tick:Math.round(e.atMs*.96),bytes:Uint8Array.from(e.midi)}))]}));expect(decoded.tracks[0]![2]!.bytes[0]).toBe(130);});
  it('escapes labels, ties long notes and uses one-based MusicXML programs',()=>{const xml=musicXml('Song <test>',[track]);expect(xml).toContain('Song &lt;test&gt;');expect(xml).toContain('Bass &amp; voice');expect(xml).toContain('<midi-channel>3</midi-channel>');expect(xml).toContain('<midi-program>13</midi-program>');expect(xml).toContain('<tie type="start"/>');expect(xml).toContain('<tie type="stop"/>');expect(xml).toContain('<measure number="2">');});
});

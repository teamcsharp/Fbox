import assert from 'node:assert/strict';
import {join} from 'node:path';
import {readFile,stat,writeFile} from 'node:fs/promises';
export const tests={
  /** Exercise real local separation, editable routing/exports, compact restoration and live protocol pixels without flashing hardware. */
  async 'media tracks, scores and Big Screen PiP'({launchApp,systemDir}){
    const client=await launchApp();const {page,app,tool}=client;
    /** Preserve registered-tool validation and report complete failures in test evidence. */
    const ok=async(name,input={})=>{const result=await tool(name,input);assert.equal(result.ok,true,JSON.stringify(result));return result.data;};
    try{
      await page.waitForSelector('[data-ready="true"]');await ok('policy.set',{offline:true});await ok('hub.cache.configure',{folders:[],autoSync:false,sharedEnabled:false});
      const status=await ok('music.status');assert.ok(status.dependencies.every(item=>item.present),JSON.stringify(status));
      const imported=await ok('music.import',{source:join(systemDir,'tests/results/media-smoke/input.wav'),start:0,end:2,name:'Media smoke'});
      const deadline=Date.now()+180000;let arrangement;
      while(Date.now()<deadline){arrangement=await ok('music.arrangement',{id:imported.id});if(['ready','failed','cancelled'].includes(arrangement.state))break;await new Promise(resolve=>setTimeout(resolve,500));}
      assert.equal(arrangement.state,'ready',JSON.stringify(arrangement));assert.equal(arrangement.tracks.length,4);const preview=await ok('music.previewStem',{id:imported.id,trackId:arrangement.tracks[0].id});assert.equal(Buffer.from(preview.dataBase64,'base64').subarray(0,4).toString(),'RIFF');
      arrangement.tracks[0].mode='sample';arrangement.tracks[1].channel=3;arrangement.tracks[1].program=12;
      await ok('music.edit',{id:imported.id,tracks:arrangement.tracks});const exported=await ok('music.export',{id:imported.id});
      assert.ok((await stat(join(exported.path,'arrangement.mid'))).size>22);assert.match(await readFile(join(exported.path,'score.musicxml'),'utf8'),/<midi-channel>3<\/midi-channel>/);assert.ok((await stat(join(exported.path,'bass.wav'))).size>44);
      await page.getByRole('button',{name:'File',exact:true}).click();await page.getByText('Media → FM-1 tracks',{exact:true}).click();await page.getByTestId('music-workbench').waitFor();await client.shot('music-workbench');await page.keyboard.press('Escape');
      // Mock only the Web MIDI endpoint for a deterministic protocol display. No hardware install messages.
      await page.evaluate(()=>{const input=new EventTarget();Object.assign(input,{id:'test-in',name:'FM-1 test',state:'connected',open:async()=>input});const output={id:'test-out',name:'FM-1 test',state:'connected',open:async()=>output,send:bytes=>{window.__pipSent??=[];window.__pipSent.push(bytes);if(bytes[0]===240){const e=new Event('midimessage');Object.defineProperty(e,'data',{value:Uint8Array.from([240,125,70,83,1,0,0,0,0,127,127,127,3,113,127,127,3,247])});input.dispatchEvent(e);}}};Object.defineProperty(navigator,'requestMIDIAccess',{configurable:true,value:async()=>({inputs:new Map([['test-in',input]]),outputs:new Map([['test-out',output]]),onstatechange:null})});});
      const original=await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].getBounds());await ok('app.pip',{enabled:true});await page.getByTestId('mini-player').waitFor();
      let live;for(let n=0;n<40;n++){live=await ok('bigscreen.status');if(live.receiving)break;await new Promise(resolve=>setTimeout(resolve,100));}assert.equal(live.receiving,true);
      await page.keyboard.press('Alt');await page.getByRole('button',{name:'Connected FM-1 display'}).click();await page.getByTestId('bigscreen-canvas').waitFor();const pixel=await page.getByTestId('bigscreen-canvas').evaluate(c=>Array.from(c.getContext('2d').getImageData(0,0,1,1).data));assert.deepEqual(pixel,[255,255,255,255]);await client.shot('pip-bigscreen');
      const display=page.getByLabel('PiP FM-1 display');await display.focus();await page.keyboard.press('KeyZ');assert.ok(await page.evaluate(()=>window.__pipSent.some(bytes=>bytes[0]===144)));
      await display.click({button:'right'});await page.getByText('Return to full studio',{exact:true}).click();await page.getByTestId('mini-player').waitFor({state:'hidden'});const restored=await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].getBounds());assert.equal(restored.width,original.width);assert.equal(restored.height,original.height);
      return {metrics:{stems:4,stemPreview:true,score:true,midi:true,pip:true,livePixels:true,keyboard:true,noHardwareFlash:true}};
    }finally{await client.cleanup();}
  }
};

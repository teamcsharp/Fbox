import assert from 'node:assert/strict';
import {join} from 'node:path';
export const tests={
  /** Verify real stock/custom pixels, Alt timing, keyboard/wheel controls and resize without hardware streaming. */
  async 'PiP emulator pixels and device controls'({launchApp,resultsDir}){
    const client=await launchApp();const {page,tool,app}=client;
    /** Preserve complete registered-tool diagnostics. */
    const ok=async(name,input={})=>{const result=await tool(name,input);assert.equal(result.ok,true,JSON.stringify(result));return result.data;};
    /** Allow coalesced native geometry updates to settle before checking dependent drag coordinates. */
    const boundsAfter=async(predicate)=>{let bounds;for(let n=0;n<50;n++){bounds=await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].getBounds());if(predicate(bounds))return bounds;await page.waitForTimeout(100);}return bounds;};
    try{
      await page.waitForSelector('[data-ready="true"]');await ok('policy.set',{offline:true});await ok('hub.cache.configure',{folders:[],autoSync:false,sharedEnabled:false});
      await page.evaluate(()=>Object.defineProperty(navigator,'requestMIDIAccess',{configurable:true,value:async()=>({inputs:new Map(),outputs:new Map(),onstatechange:null})}));
      const original=await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].getBounds());
      const binaries=[['Bodhi','be6c64519d5b257d6f7cc3fb20ae0b78ded0b8ece9b2c02a3ffc5ebd83a80592'],['Stock V15','db1642b2b6fa5c2cccb11ffd13878068bb28601678d3644049f99dc40e7edb8a']];
      const entries=[];for(const [name,hash] of binaries)entries.push(await ok('hub.importLocal',{path:join(resultsDir,'seed-firmware-cache/packages',`${hash}.fwsc`),name,version:'pip-test',fileName:`${name}.fwsc`}));
      await ok('app.pip',{enabled:true});const controls=page.getByTestId('pip-controls');assert.equal(await controls.getAttribute('data-visible'),'true');await page.getByTestId('twin-source').waitFor({state:'visible'});
      for(const entry of entries){
        await page.waitForFunction(id=>Array.from(document.querySelector('[data-testid="twin-source"]').options).some(option=>option.value.startsWith(`lib:${id}@`)),entry.id);
        const value=await page.getByTestId('twin-source').evaluate((select,id)=>Array.from(select.options).find(option=>option.value.startsWith(`lib:${id}@`)).value,entry.id);
        if(entry!==entries[0])await page.keyboard.press('Alt');await page.getByTestId('twin-source').selectOption(value);
        await page.waitForFunction(()=>document.querySelector('[data-testid="twin-face"]')?.getAttribute('data-status')==='running');
        await page.waitForFunction(()=>{const c=document.querySelector('[data-testid="twin-lcd"]');const r=c.getBoundingClientRect();return r.width>200&&r.height>200&&c.getContext('2d').getImageData(0,0,240,240).data.some((v,i)=>i%4!==3&&v>20);},null,{timeout:30000});
        assert.equal((await ok('twin.live.status')).tier,'binary-emu');
        if(entry===entries[0]){await page.waitForTimeout(5600);await client.shot('pip-bodhi-screen-only');}
      }
      // Downloaded-firmware submenu must replace the active emulation without flashing hardware.
      await page.getByTestId('mini-player').click({button:'right',position:{x:180,y:180}});
      await page.locator('[data-menu-id="pip-downloaded-firmware"]').click();
      await page.locator(`[data-menu-id^="pip-fw-${entries[0].id}-"]`).first().click();
      await page.waitForFunction(id=>document.querySelector('[data-testid="twin-source"]')?.value.startsWith(`lib:${id}@`),entries[0].id);
      assert.equal((await ok('twin.live.status')).source.firmwareId,entries[0].id);
      await client.shot('pip-downloaded-firmware-switched');
      const stage=page.getByTestId('twin-stage');await stage.focus();
      const musicKeys=[['KeyZ',0],['KeyX',2],['KeyC',4],['KeyV',6],['KeyB',7],['KeyN',9],['KeyM',11],['Comma',12],['Period',14],['Slash',16],['KeyA',1],['KeyS',3],['KeyD',5],['KeyF',8],['KeyG',10],['KeyH',13],['KeyJ',15],['KeyK',17],['KeyL',20],['Semicolon',22],['Quote',25]];
      for(const [code,note] of musicKeys){await page.keyboard.down(code);const input=(await ok('twin.live.status')).lastControl;assert.equal(input.controlId,`key.${String(note).padStart(2,'0')}`);assert.equal(input.action,'press');await page.keyboard.up(code);assert.equal((await ok('twin.live.status')).lastControl.action,'release');}
      const mapping=['pot.MASTER','encoder.0','encoder.6','encoder.1','encoder.2','encoder.3','encoder.4','encoder.5'];
      for(let index=0;index<8;index++){
        await page.keyboard.down(`Digit${index+1}`);await stage.dispatchEvent('wheel',{deltaY:-120,bubbles:true});await page.keyboard.up(`Digit${index+1}`);
        const observation=(await ok('twin.live.status')).lastControl;assert.equal(observation.controlId,mapping[index]);assert.equal(observation.action,index===0?'set':'turn');
      }
      for(const [key,id] of [['KeyQ','button.OCT_UP'],['KeyW','button.OCT_DOWN']]){await page.keyboard.down(key);assert.equal((await ok('twin.live.status')).lastControl.controlId,id);await page.keyboard.up(key);assert.equal((await ok('twin.live.status')).lastControl.action,'release');}
      await page.keyboard.down('Digit5');await page.evaluate(()=>window.dispatchEvent(new Event('blur')));await page.keyboard.up('Digit5');const before=(await ok('twin.live.status')).lastControl.sequence;await stage.dispatchEvent('wheel',{deltaY:120,bubbles:true});assert.equal((await ok('twin.live.status')).lastControl.sequence,before);
      await page.keyboard.press('Alt');assert.equal(await controls.getAttribute('data-visible'),'true');await page.waitForTimeout(3000);assert.equal(await controls.getAttribute('data-visible'),'true');await page.waitForTimeout(2600);assert.equal(await controls.getAttribute('data-visible'),'false');assert.equal(await controls.evaluate(el=>getComputedStyle(el).opacity),'0');
      await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(320,270));await page.waitForTimeout(400);const bounds=await page.getByTestId('twin-lcd').boundingBox();assert.ok(bounds.width>=260&&bounds.height>=260,JSON.stringify(bounds));
      await client.shot('pip-emulator-screen-only');await page.keyboard.press('Alt');await page.waitForTimeout(250);assert.doesNotMatch(await page.getByTestId('pip-footer').innerText(),/No display received|Big Screen build/);await client.shot('pip-emulator-alt-controls');
      await page.waitForTimeout(5400);await page.mouse.move(-20,-20);await page.getByTestId('pip-volume').waitFor({state:'hidden'});
      await stage.hover();assert.equal(await page.getByTestId('pip-volume').isVisible(),false,'Display hover must not reveal volume');
      await page.getByTestId('pip-volume-area').hover();await page.getByTestId('pip-volume').waitFor({state:'visible'});
      const volume=page.getByTestId('pip-volume').getByRole('slider');assert.equal(await volume.inputValue(),'5');await client.shot('pip-hover-volume');await volume.focus();await page.keyboard.press('ArrowRight');assert.ok((await ok('twin.live.status')).globalVolume>.05);await page.keyboard.press('ArrowLeft');
      await stage.hover();await page.getByTestId('pip-volume').waitFor({state:'hidden'});
      const beforeMove=await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].getBounds());await page.mouse.move(130,150);await page.mouse.down();await page.mouse.move(170,175);await page.waitForTimeout(200);await page.mouse.up();await page.waitForTimeout(200);
      const moved=await boundsAfter(b=>b.x!==beforeMove.x||b.y!==beforeMove.y);assert.ok(moved.x!==beforeMove.x||moved.y!==beforeMove.y,'Dragging LCD must move the window');assert.equal(moved.width,beforeMove.width);
      const corner=await page.getByTestId('pip-resize-se').boundingBox();await page.mouse.move(corner.x+4,corner.y+4);await page.mouse.down();await page.mouse.move(corner.x+34,corner.y+29);await page.waitForTimeout(200);await page.mouse.up();await page.waitForTimeout(200);
      const resized=await boundsAfter(b=>b.width>moved.width&&b.height>moved.height);assert.ok(resized.width>moved.width&&resized.height>moved.height,JSON.stringify({reason:'Dragging corner must resize both dimensions',moved,resized,corner,feedback:await page.getByTestId('pip-footer').innerText()}));assert.equal((await ok('twin.live.status')).status,'running');
      const mediaUrl='https://www.reddit.com/r/zelda/s/f6qwRoXvGC';await page.getByTestId('mini-player').evaluate((element,url)=>{const data=new DataTransfer();data.setData('text/plain',url);element.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,clipboardData:data}));},mediaUrl);
      await page.getByTestId('music-workbench').waitFor();assert.equal(await page.getByLabel('Media URL or file').inputValue(),mediaUrl);assert.equal(await page.getByLabel('Music playback target').inputValue(),'twin');assert.equal(await page.getByLabel('End seconds').inputValue(),'600');assert.match(await page.getByTestId('music-active-firmware').innerText(),/active emulator/);await page.keyboard.press('Escape');
      await ok('app.pip',{enabled:false});const restored=await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].getBounds());assert.equal(restored.width,original.width);assert.equal(restored.height,original.height);assert.equal((await ok('twin.live.status')).status,'running');
      await ok('app.pip',{enabled:true});await ok('twin.live.stop');await page.getByTestId('twin-source').waitFor({state:'visible'});assert.equal(await controls.getAttribute('data-visible'),'true');assert.equal(await page.getByTestId('twin-source').inputValue(),'');await client.shot('pip-empty-source-picker');
      return {metrics:{customAndStockPixels:true,hardwareRequired:false,altFade:true,musicKeys:21,wheelControls:8,octaveButtons:2,resize:true,dragMove:true,hoverVolume:true,emptySelector:true,sessionRetained:true}};
    }finally{await client.cleanup();}
  }
};

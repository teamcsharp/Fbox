import assert from 'node:assert/strict';
import {join} from 'node:path';
export const tests={
  /** Load the real website, verify isolation, and optionally perform only the Hub's identity connection on authorized hardware. Never click Install. */
  async 'Firmware Hub browser isolation and connection'({launchApp,resultsDir}){
    const a=await launchApp();try{
      if(process.env.FM1BOX_TEST_HUB_CONNECT==='1'){
        await a.page.waitForFunction(()=>document.querySelector('[data-testid="status-device"]')?.textContent.includes('FM-1:'),null,{timeout:45000});
        await a.page.getByTestId('status-device').click();
        await a.page.getByRole('menuitem').filter({hasText:'Flash downloaded / local firmware'}).click();
      }else
      await a.page.getByTestId('welcome-flash').click();
      const icon=a.page.getByTestId('firmware-hub-portal');await icon.waitFor();
      const window=a.app.waitForEvent('window');await icon.click();const portal=await window;
      await portal.waitForURL('https://thefirmwarehub.com/**',{timeout:60000});
      await portal.locator('#connect').waitFor({timeout:60000});
      assert.deepEqual(await portal.evaluate(()=>[typeof window.fm1box,typeof window.require,typeof window.process]),['undefined','undefined','undefined']);
      assert.equal(await portal.evaluate(()=>typeof navigator.requestMIDIAccess),'function');
      let connection='not requested';
      if(process.env.FM1BOX_TEST_HUB_CONNECT==='1'){
        // This opt-in answers only the MIDI grant dialog; it never approves any install/flash dialog.
        await a.app.evaluate(({dialog})=>{const original=dialog.showMessageBox.bind(dialog);dialog.showMessageBox=(...args)=>args[1]?.title==='Connect Firmware Hub to MIDI'?Promise.resolve({response:0,checkboxChecked:false}):original(...args);});
        await portal.locator('#connect').click();
        await portal.waitForFunction(()=>document.querySelector('#now').textContent.includes('On your FM-1')||document.querySelector('#now').textContent==='No FM-1 found'||document.querySelector('#nowx').textContent.includes('not allowed'),null,{timeout:45000});
        connection=await portal.locator('#now').innerText();
        assert.ok(connection.includes('On your FM-1'),`${connection}: ${await portal.locator('#nowx').innerText()}`);
      }
      await portal.screenshot({path:join(resultsDir,'screenshots','firmware-hub-portal.png')});
      const changed=await a.tool('policy.set',{offline:true});assert.equal(changed.ok,true);
      await portal.waitForEvent('close',{timeout:10000});
      const denied=await a.tool('hub.portal.open',{});assert.equal(denied.ok,false);
      return {metrics:{actualWebsite:true,noAppBridge:true,webMidiAvailable:true,connection,offlineBlocked:true,flashed:false}};
    }finally{await a.cleanup();}
  }
};

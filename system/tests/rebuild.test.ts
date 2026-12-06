import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import type { BrowserWindow } from 'electron';

const mocks = vi.hoisted(() => ({spawn:vi.fn(),exists:vi.fn(),message:vi.fn()}));
vi.mock('../apps/desktop/node_modules/electron/index.js',()=>({app:{isPackaged:true},dialog:{showMessageBox:mocks.message}}));
vi.mock('node:fs',()=>({existsSync:mocks.exists}));
vi.mock('node:child_process',()=>({spawn:mocks.spawn}));
vi.mock('../apps/desktop/src/main/restart-scene',()=>({prepareRestart:async()=>{},cancelRestart:async()=>{}}));
import { installRebuildShortcut } from '../apps/desktop/src/main/rebuild';

/** Create an isolated native-key fixture; no real window or build process is launched. */
function fixture() {
  let key: (event: any, input: any) => void = () => {};
  const win = {webContents:{on:(_name:string,fn:typeof key)=>{key=fn;}},setTitle:vi.fn(),isDestroyed:()=>false};
  const child = Object.assign(new EventEmitter(),{unref:vi.fn()});
  mocks.spawn.mockReturnValue(child);
  installRebuildShortcut(win as unknown as BrowserWindow);
  return {win,child,press:async(extra={})=>{const event={preventDefault:vi.fn()};await key(event,{type:'keyDown',key:'F5',...extra});return event;}};
}

describe.skipIf(process.platform!=='win32')('repository F5 rebuild',()=>{
  beforeEach(()=>{vi.clearAllMocks();vi.stubEnv('PORTABLE_EXECUTABLE_DIR','C:\\source checkout');mocks.exists.mockReturnValue(true);});
  it('plain F5 starts the helper with separate arguments and ignores duplicate presses',async()=>{
    const f=fixture();expect((await f.press()).preventDefault).toHaveBeenCalled();await f.press();
    expect(mocks.spawn).toHaveBeenCalledTimes(1);
    expect(mocks.spawn.mock.calls[0][1]).toContain('C:\\source checkout\\system\\scripts\\rebuild-relaunch.ps1');
    expect(mocks.spawn.mock.calls[0][1]).toContain(String(process.pid));
    expect(mocks.spawn.mock.calls[0][2]).toMatchObject({detached:true,windowsHide:true,stdio:'ignore'});
  });
  it('does not intercept modified F5 or key-repeat',async()=>{
    const f=fixture();expect((await f.press({control:true})).preventDefault).not.toHaveBeenCalled();await f.press({isAutoRepeat:true});
    expect(mocks.spawn).not.toHaveBeenCalled();
  });
  it('explains a missing source checkout without spawning',async()=>{
    mocks.exists.mockReturnValue(false);await fixture().press();
    expect(mocks.spawn).not.toHaveBeenCalled();expect(mocks.message).toHaveBeenCalled();
  });
  it('reports build failure and allows retry',async()=>{
    const f=fixture();await f.press();f.child.emit('exit',1);
    expect(mocks.message.mock.calls[0][1].detail).toContain('rebuild-relaunch.log');
    await f.press();expect(mocks.spawn).toHaveBeenCalledTimes(2);
  });
});

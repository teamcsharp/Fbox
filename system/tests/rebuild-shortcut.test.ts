import {beforeEach,describe,it,expect,vi} from 'vitest';
const mocks=vi.hoisted(()=>({prepare:vi.fn(),cancel:vi.fn(),spawn:vi.fn(),dialog:vi.fn()}));
vi.mock('../apps/desktop/node_modules/electron/index.js',()=>({app:{isPackaged:true},dialog:{showMessageBox:mocks.dialog}}));
vi.mock('node:fs',()=>({existsSync:()=>true}));
vi.mock('node:child_process',()=>({spawn:mocks.spawn}));
vi.mock('../apps/desktop/src/main/restart-scene',()=>({prepareRestart:mocks.prepare,cancelRestart:mocks.cancel}));
import {installRebuildShortcut} from '../apps/desktop/src/main/rebuild';

describe('F5 scene ordering',()=>{
  beforeEach(()=>{vi.clearAllMocks();vi.stubEnv('PORTABLE_EXECUTABLE_DIR','C:\\_tools\\Fbox');mocks.prepare.mockResolvedValue(undefined);});
  /** A held F5 must checkpoint once, then spawn the existing hidden rebuild helper once. */
  it('checkpoints before spawning and ignores repeat presses',async()=>{
    let listener:Function=()=>{};
    const child={on:vi.fn(),unref:vi.fn()};mocks.spawn.mockReturnValue(child);
    const win={webContents:{on:(_name:string,fn:Function)=>{listener=fn;}},setTitle:vi.fn(),isDestroyed:()=>false};
    installRebuildShortcut(win as never);
    const event={preventDefault:vi.fn()},input={type:'keyDown',key:'F5'};
    await listener(event,input);await listener(event,input);
    expect(event.preventDefault).toHaveBeenCalledTimes(2);
    expect(mocks.prepare).toHaveBeenCalledTimes(1);expect(mocks.spawn).toHaveBeenCalledTimes(1);
    expect(mocks.prepare.mock.invocationCallOrder[0]).toBeLessThan(mocks.spawn.mock.invocationCallOrder[0]!);
    expect(mocks.spawn.mock.calls[0]![1]).toContain('-AppProcessId');
    expect(mocks.spawn.mock.calls[0]![2]).toMatchObject({windowsHide:true,detached:true});
  });
  /** Failed capture must preserve the current app instead of starting a build with no scene. */
  it('does not build when checkpoint capture fails',async()=>{
    mocks.prepare.mockRejectedValueOnce(Error('disk full'));
    let listener:Function=()=>{};
    installRebuildShortcut({webContents:{on:(_name:string,fn:Function)=>{listener=fn;}},setTitle:vi.fn()} as never);
    await listener({preventDefault:vi.fn()},{type:'keyDown',key:'F5'});
    expect(mocks.spawn).not.toHaveBeenCalled();expect(mocks.dialog).toHaveBeenCalled();
  });
});

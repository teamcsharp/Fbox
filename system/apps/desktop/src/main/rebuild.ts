import { app, dialog, type BrowserWindow } from 'electron';
import { existsSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { spawn } from 'node:child_process';
import {prepareRestart,cancelRestart} from './restart-scene';

/** Bind plain F5 to the local Windows repository rebuild script.
 * @param win Application window receiving the key; repeated requests are ignored while rebuilding.
 * @returns Nothing. The detached helper builds, closes this app normally and launches its replacement.
 * Captures and pauses the local scene before spawning; capture failure aborts rebuilding, and build failure resumes it.
 * Shows failures in a dialog and writes build output to system/tests/results/rebuild-relaunch.log.
 * Distributed copies without the source checkout cannot rebuild and display an actionable explanation.
 */
export function installRebuildShortcut(win: BrowserWindow): void {
  let busy = false;
  win.webContents.on('before-input-event', async (event, input) => {
    if (input.type !== 'keyDown' || input.key !== 'F5' || input.control || input.alt || input.meta || input.shift) return;
    event.preventDefault();
    if (busy || input.isAutoRepeat) return;
    const repo = app.isPackaged ? process.env.PORTABLE_EXECUTABLE_DIR : resolve(__dirname, '../../../../..');
    const script = repo && join(repo, 'system/scripts/rebuild-relaunch.ps1');
    if (process.platform !== 'win32' || !script || !existsSync(script)) {
      void dialog.showMessageBox(win, {type:'info',message:'F5 rebuild needs the Windows source checkout.',detail:'Open the fBox repository in VS Code and press F5, or run its root fbox.exe with system/scripts/rebuild-relaunch.ps1 present.'});
      return;
    }
    busy = true;
    try { await prepareRestart(); }
    catch(error) { busy=false;void dialog.showMessageBox(win,{type:'error',message:'Could not save the restart scene',detail:String(error)});return; }
    win.setTitle('fBox — rebuilding; will restart when ready');
    const child = spawn('powershell.exe', ['-NoProfile','-ExecutionPolicy','Bypass','-File',script,'-AppProcessId',String(process.pid)], {cwd:repo,detached:true,windowsHide:true,stdio:'ignore'});
    /** Restore the current window after a failed rebuild, pointing to the complete build log. */
    const failed = (detail: string) => {
      busy = false;
      void cancelRestart();
      if (win.isDestroyed()) return;
      win.setTitle('fBox');
      void dialog.showMessageBox(win,{type:'error',message:'fBox rebuild failed',detail:`${detail}\nSee ${join(repo!, 'system/tests/results/rebuild-relaunch.log')}`});
    };
    child.on('error', error => failed(error.message));
    child.on('exit', code => { if (code) failed(`Build exited with code ${code}.`); });
    child.unref();
  });
}

/**
 * Built-in shell commands and keyboard shortcuts. Feature packages add their own with
 * registerCommand / registerShortcut from @fm1box/editor/ui; everything registered shows up in the
 * command palette, the menus (groups File / Edit / View / Help) and the shortcut cheat sheet.
 */
import { getDialog, getProject, registerCommand, useDialog } from '@fm1box/editor/ui';

/** Dialog id of the one-click flash dialog (registered by @fm1box/bridge/ui as `FLASH_DIALOG`). */
export const FLASH_DIALOG_ID = 'bridge.flash';
import { navigatorApi } from '../panels/Navigator';
import { dock } from './dock';
import { closeProject, redoEdit, saveProject, showNewProjectDialog, showOpenProjectDialog, undoEdit } from './projectActions';
import { WORKSPACES, useShell } from './state';
import { registerCustomerCopy } from './CustomerCopy';

const hasProject = () => !!getProject();
const navEntity = () => navigatorApi.active();

/**
 * Register the shell commands with their shortcuts (Mod = Ctrl, or Cmd on macOS): File (new Mod+N, open Mod+O,
 * save Mod+S, close, flash firmware Mod+Shift+F, settings Mod+,, customer copy), Edit (undo Mod+Z, redo Mod+Shift+Z / Mod+Y, rename F2,
 * duplicate Mod+D, delete Delete, move screen Alt+Up/Down), View (palette Mod+K / Mod+Shift+P, workspaces
 * Mod+1..7, reset layout) and Help (shortcuts Mod+/ or ?, setup wizard). Call once at startup.
 */
export function registerShellCommands(): void {
  registerCommand({ id: 'shell.terminal', title: 'Terminal & Profiler', group: 'View', keys: 'Mod+Shift+T', allowInInputs: true, run: () => useDialog.getState().show('shell.terminal') });
  // -- File ---------------------------------------------------------------------------------------
  registerCommand({ id: 'shell.newProject', title: 'New project…', group: 'File', keys: 'Mod+N', run: showNewProjectDialog });
  registerCommand({ id: 'shell.openProject', title: 'Open project…', group: 'File', keys: 'Mod+O', run: showOpenProjectDialog });
  registerCommand({ id: 'shell.save', title: 'Save project', group: 'File', keys: 'Mod+S', allowInInputs: true, when: hasProject, run: async () => { await saveProject(); } });
  registerCommand({ id: 'shell.closeProject', title: 'Close project', group: 'File', when: hasProject, run: closeProject });
  // OP-18: one-click flashing from anywhere, with or without an open project (the dialog does not use the project).
  registerCommand({
    id: 'shell.flashFirmware', title: 'Flash firmware…', group: 'File', keys: 'Mod+Shift+F', separator: true,
    when: () => !!getDialog(FLASH_DIALOG_ID), run: () => useDialog.getState().show(FLASH_DIALOG_ID, {}),
  });
  registerCommand({
    id: 'shell.settings', title: 'Settings…', group: 'File', keys: 'Mod+,', separator: true,
    when: () => !!getDialog('runtime.settings'), run: () => useDialog.getState().show('runtime.settings'),
  });

  registerCustomerCopy();

  // -- Edit ---------------------------------------------------------------------------------------
  registerCommand({ id: 'shell.undo', title: 'Undo', group: 'Edit', keys: 'Mod+Z', when: hasProject, run: undoEdit });
  registerCommand({ id: 'shell.redo', title: 'Redo', group: 'Edit', keys: ['Mod+Shift+Z', 'Mod+Y'], when: hasProject, run: redoEdit });
  registerCommand({ id: 'shell.rename', title: 'Rename selected item', group: 'Edit', keys: 'F2', separator: true, when: navEntity, run: () => navigatorApi.rename() });
  registerCommand({ id: 'shell.duplicate', title: 'Duplicate selected item', group: 'Edit', keys: 'Mod+D', when: navEntity, run: () => navigatorApi.duplicate() });
  registerCommand({ id: 'shell.delete', title: 'Delete selected item', group: 'Edit', keys: 'Delete', when: navEntity, run: () => navigatorApi.remove() });
  registerCommand({ id: 'shell.moveUp', title: 'Move screen up', group: 'Edit', keys: 'Alt+ArrowUp', when: () => navEntity() && navigatorApi.current()?.kind === 'screen', run: () => navigatorApi.move(-1) });
  registerCommand({ id: 'shell.moveDown', title: 'Move screen down', group: 'Edit', keys: 'Alt+ArrowDown', when: () => navEntity() && navigatorApi.current()?.kind === 'screen', run: () => navigatorApi.move(1) });

  // -- View ---------------------------------------------------------------------------------------
  registerCommand({
    id: 'shell.commandPalette', title: 'Command palette…', group: 'View', keys: ['Mod+K', 'Mod+Shift+P'], allowInInputs: true,
    run: () => { const s = useShell.getState(); s.setPaletteOpen(!s.paletteOpen); },
  });
  WORKSPACES.forEach((ws, i) => {
    registerCommand({
      id: `shell.workspace.${ws.id}`, title: `Workspace: ${ws.label}`, group: 'View', keys: `Mod+${i + 1}`, separator: i === 0,
      run: () => useShell.getState().setWorkspace(ws.id),
    });
  });
  registerCommand({ id: 'shell.resetLayout', title: 'Reset layout of this workspace', group: 'View', separator: true, when: hasProject, run: () => dock.resetLayout() });

  // -- Help ---------------------------------------------------------------------------------------
  registerCommand({ id: 'shell.shortcuts', title: 'Keyboard shortcuts', group: 'Help', keys: ['Mod+/', '?'], run: () => useDialog.getState().show('shell.shortcuts') });
  registerCommand({
    id: 'shell.setup', title: 'Setup wizard…', group: 'Help',
    when: () => !!getDialog('runtime.setup'), run: () => useDialog.getState().show('runtime.setup'),
  });
}

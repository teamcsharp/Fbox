/**
 * The shell's own contributions, registered through the same kit registries feature packages use:
 * four panels (navigator, inspector, history, log) and three dialogs (new / open project, shortcuts).
 */
import { registerDialog, registerPanels } from '@fm1box/editor/ui';
import { HistoryPanel } from '../panels/HistoryPanel';
import { InspectorPanel } from '../panels/Inspector';
import { LogPanel } from '../panels/LogPanel';
import { NavigatorPanel } from '../panels/Navigator';
import { ShortcutsDialog } from './Dialogs';
import { NewProjectDialog, OpenProjectDialog } from './Welcome';
import {RequestDialog} from './RequestDialog';
import { TerminalPanel } from '../panels/TerminalPanel';

/** Register the shell's panels (Project navigator, Inspector, History, Log — shown in every workspace) and its dialogs (new / open project, keyboard shortcuts). Call once at startup. */
export function registerShellUi(): void {
  registerPanels([
    { id: 'shell.terminal', title: 'Terminal & Profiler', component: TerminalPanel, location: 'bottom', workspaces: '*', order: 890 },
    // left: project navigation first; feature libraries (components, instruments) follow with order > 0
    { id: 'shell.navigator', title: 'Project', component: NavigatorPanel, location: 'left', workspaces: '*', order: 0 },
    // right: the inspector group sits under the feature panels of the right column (deployment explorer)
    { id: 'shell.inspector', title: 'Inspector', component: InspectorPanel, location: 'right', workspaces: '*', order: 500 },
    { id: 'shell.history', title: 'History', component: HistoryPanel, location: 'right', workspaces: '*', order: 510 },
    // lower: flow / timeline panels come first; the log is the last tab
    { id: 'shell.log', title: 'Log', component: LogPanel, location: 'bottom', workspaces: '*', order: 900 },
  ]);
  registerDialog('shell.newProject', { title: 'New project', component: NewProjectDialog, width: 460 });
  registerDialog('shell.request',{title:'Request anything',component:RequestDialog,width:620});
  registerDialog('shell.terminal', { title: 'Terminal & Profiler', component: TerminalPanel, width: 960, height: 680 });
  registerDialog('shell.openProject', { title: 'Open project', component: OpenProjectDialog, width: 640 });
  registerDialog('shell.shortcuts', { title: 'Keyboard shortcuts', component: ShortcutsDialog, width: 560, height: 620 });
}

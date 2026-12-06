/**
 * Application chrome: brand, menus, quick actions, project name + save state, workspace switcher,
 * status area, strict-offline indicator, palette / shortcuts / settings buttons.
 *
 * Each cluster is its own component with a narrow subscription, so a project edit re-renders only the
 * undo/redo buttons and the save indicator — never the whole bar.
 */
import { memo, useSyncExternalStore, type MouseEvent as ReactMouseEvent } from 'react';
import { GlobalVolume } from '@fm1box/twin/ui';
import { Check, CircleDot, FilePlus2, FolderOpen, Keyboard, Redo2, Save, Search, Settings, Undo2 } from 'lucide-react';
import { 
  IconButton, Tabs, cx, formatKeys, getCommandsVersion, getDialog, isCommandEnabled, listCommands, listPanels, openContextMenu, runCommand,
  subscribeCommands, useDialog, useProjectMeta, useProjectSelector, type CommandDef, type MenuItem, type WorkspaceId,
} from '@fm1box/editor/ui';
import { AppMenu } from './AppMenu';
import { dock, panelsForWorkspace } from './dock';
import { StatusArea } from './StatusArea';
import { WORKSPACES, useShell } from './state';
import {pickRequestTarget} from './RequestDialog';

const MENUS = ['File', 'Edit', 'View', 'Help'] as const;

function firstKeys(def: CommandDef): string | undefined {
  const k = Array.isArray(def.keys) ? def.keys[0] : def.keys;
  return k ? formatKeys(k) : undefined;
}

function menuItems(group: string): MenuItem[] {
  const items: MenuItem[] = [];
  for (const def of listCommands()) {
    if (def.group !== group || def.hidden) continue;
    if (def.separator && items.length) items.push({ separator: true });
    const workspace = def.id.startsWith('shell.workspace.') ? def.id.slice('shell.workspace.'.length) : null;
    items.push({
      id: def.id, label: def.title, shortcut: firstKeys(def), disabled: !isCommandEnabled(def),
      checked: workspace ? useShell.getState().workspace === workspace : undefined,
      onSelect: () => { runCommand(def.id); },
    });
  }
  if (group === 'View') {
    // Panels: every registered panel can be shown in the current workspace, wherever it lives by default.
    const ws = useShell.getState().workspace;
    const here = new Set(panelsForWorkspace(ws).map((p) => p.id));
    const panels = [...listPanels()].sort((a, b) => Number(here.has(b.id)) - Number(here.has(a.id)) || a.title.localeCompare(b.title));
    if (panels.length) items.push({ separator: true });
    for (const p of panels) {
      const open = dock.isOpen(p.id);
      items.push({
        id: `panel:${p.id}`, label: `Panel: ${p.title}`, checked: open, disabled: !dock.isOpen(p.id) && !document.querySelector('.fm-dock'),
        onSelect: () => { if (open) dock.closePanel(p.id); else dock.openPanel(p.id); },
      });
    }
  }
  return items;
}

const MenuBar = memo(function MenuBar() {
  // Re-render when commands are registered so late registrations appear.
  useSyncExternalStore(subscribeCommands, getCommandsVersion, getCommandsVersion);
  const open = (e: ReactMouseEvent<HTMLButtonElement>, group: string) => {
    const r = e.currentTarget.getBoundingClientRect();
    openContextMenu({ x: r.left, y: r.bottom + 2 }, menuItems(group), { minWidth: 240 });
  };
  return (
    <nav className="fm-menubar" aria-label="Application menu">
      {MENUS.map((m) => (
        <button key={m} type="button" className="fm-menubar-item" data-testid={`menu-${m.toLowerCase()}`} aria-haspopup="menu" title={`Open the ${m} menu`} onClick={(e) => open(e, m)}>{m}</button>
      ))}
    </nav>
  );
});

/** Undo / redo follow the authoritative history, so this is the one cluster that re-renders on every edit. */
function HistoryButtons() {
  const { canUndo, canRedo, open } = useProjectMeta();
  return (
    <>
      <IconButton label={`Undo (${formatKeys('Mod+Z')})`} data-testid="tb-undo" disabled={!open || !canUndo} onClick={() => runCommand('shell.undo')}><Undo2 size={15} /></IconButton>
      <IconButton label={`Redo (${formatKeys('Mod+Shift+Z')})`} data-testid="tb-redo" disabled={!open || !canRedo} onClick={() => runCommand('shell.redo')}><Redo2 size={15} /></IconButton>
    </>
  );
}

const QuickActions = memo(function QuickActions() {
  const open = useProjectSelector(() => true, false);
  return (
    <div className="fm-titlebar-group">
      <IconButton label={`New project (${formatKeys('Mod+N')})`} data-testid="tb-new" onClick={() => runCommand('shell.newProject')}><FilePlus2 size={15} /></IconButton>
      <IconButton label={`Open project (${formatKeys('Mod+O')})`} data-testid="tb-open" onClick={() => runCommand('shell.openProject')}><FolderOpen size={15} /></IconButton>
      <IconButton label={`Save (${formatKeys('Mod+S')})`} data-testid="tb-save" disabled={!open} onClick={() => runCommand('shell.save')}><Save size={15} /></IconButton>
      <span className="fm-toolbar-sep" />
      <HistoryButtons />
      <IconButton label="Request anything: click here, then click a target" data-testid="request-picker" onClick={pickRequestTarget}><CircleDot size={15}/></IconButton>
    </div>
  );
});

/** Show saved/checkpoint status while distinguishing an unsaved temporary project from a workspace project. */
function ProjectTitle() {
  const { temporary } = useProjectMeta();
  const name = useProjectSelector((p) => p.name, null as string | null);
  const dirty = useShell((s) => s.dirty);
  const saveError = useShell((s) => s.saveError);
  if (name === null) return <div className="fm-titlebar-project fm-muted" data-testid="project-title">No project open</div>;
  const state = saveError ? 'error' : temporary ? 'temporary' : dirty ? 'dirty' : 'saved';
  const title = saveError ? `Not saved: ${saveError}` : dirty ? 'Unsaved changes — autosave is pending' : 'All changes are saved to disk';
  return (
    <div className="fm-titlebar-project" data-testid="project-title" data-save-state={state} title={temporary ? 'Temporary working copy. Press Ctrl+S to keep it in the workspace and Recent before closing.' : title}>
      <span className="fm-ellipsis fm-titlebar-name" data-testid="project-name">{name}</span>
      <span className={cx('fm-save-state', `is-${state}`)} data-testid="save-state">
        {state === 'saved' ? <Check size={12} /> : <CircleDot size={12} />}
        <span>{state === 'temporary' ? 'Temporary' : state === 'saved' ? 'Saved' : state === 'dirty' ? 'Unsaved' : 'Save failed'}</span>
      </span>
    </div>
  );
}

const WorkspaceSwitcher = memo(function WorkspaceSwitcher() {
  const workspace = useShell((s) => s.workspace);
  const setWorkspace = useShell((s) => s.setWorkspace);
  return (
    <Tabs<WorkspaceId>
      className="fm-workspace-tabs"
      aria-label="Workspace"
      active={workspace}
      onChange={setWorkspace}
      tabs={WORKSPACES.map((w, i) => ({ id: w.id, label: w.label, title: `${w.description} (${formatKeys(`Mod+${i + 1}`)})` }))}
    />
  );
});

/** Keep settings/help accessible on Welcome; show the command launcher only with an open project. */
const RightButtons = memo(function RightButtons() {
  const open = useProjectSelector(() => true, false);
  const dialogOpen = useDialog((s) => s.open?.id ?? null);
  const hasSettings = !!getDialog('runtime.settings');
  return (
    <div className="fm-titlebar-group">
      {open && <button type="button" className="fm-btn fm-btn-ghost fm-palette-button" data-testid="tb-palette" title={`Search commands, panels and dialogs (${formatKeys('Mod+K')})`} onClick={() => runCommand('shell.commandPalette')}>
        <Search size={13} />
        <span>Commands</span>
        <kbd className="fm-kbd">{formatKeys('Mod+K')}</kbd>
      </button>}
      <button className="fm-btn fm-btn-ghost" title="Media links, stems, MIDI tracks and sheet music" onClick={()=>runCommand('music.open')}>Music</button>
      <button className="fm-btn fm-btn-ghost" title="Compact always-on-top FM-1 player and Big Screen display" onClick={()=>runCommand('app.pip')}>PiP</button>
      <IconButton label="Keyboard shortcuts" title={`Keyboard shortcuts (${formatKeys('Mod+/')})`} data-testid="tb-shortcuts" active={dialogOpen === 'shell.shortcuts'} onClick={() => runCommand('shell.shortcuts')}><Keyboard size={15} /></IconButton>
      <IconButton
        label={hasSettings ? `Settings (${formatKeys('Mod+,')})` : 'Settings (the runtime package that provides the settings dialog is not loaded)'}
        data-testid="tb-settings"
        disabled={!hasSettings}
        onClick={() => runCommand('shell.settings')}
      >
        <Settings size={15} />
      </IconButton>
    </div>
  );
});

/** Show project-only controls conditionally; keep application volume, menus, status and settings available on Welcome and across workspaces. */
export const TitleBar = memo(function TitleBar() {
  const open = useProjectSelector(() => true, false);
  return (
    <header className="fm-titlebar" data-testid="titlebar">
      <AppMenu />
      <MenuBar />
      {open && <><span className="fm-toolbar-sep" />
      <QuickActions />
      <span className="fm-toolbar-sep" />
      <ProjectTitle /></>}
      <div className="fm-titlebar-center">{open && <WorkspaceSwitcher />}</div>
      <StatusArea />
      <RightButtons />
      <GlobalVolume />
    </header>
  );
});

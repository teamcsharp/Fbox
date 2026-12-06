/**
 * Application shell. App itself subscribes to two booleans (mirror ready, project open); everything that
 * changes while the operator works lives in leaf components with their own narrow subscriptions.
 */
import { useEffect, useLayoutEffect, useRef } from 'react';
import { ContextMenuHost, ToastHost, getProject, installShortcutListener, invokeTool, useProjectMeta, useProjectSelector, useSelection } from '@fm1box/editor/ui';
import { ApprovalHost } from './shell/ApprovalHost';
import { CommandPalette } from './shell/CommandPalette';
import { DialogHost, openSetupIfNeeded } from './shell/Dialogs';
import { Dock } from './shell/dock';
import { ResourceBar } from './shell/ResourceBar';
import { useShell } from './shell/state';
import { TitleBar } from './shell/TitleBar';
import {MiniPlayer} from '@fm1box/twin/ui';
import {usePip} from './pip-state';
import { BootScreen, Welcome } from './shell/Welcome';

/** Frameless studio title strip preserves dragging and normal window actions; PiP supplies transient chrome. */
function WindowBar(){return <div className="fm-window-bar"><span className="fm-window-drag" title="Drag to move fBox; double-click to maximize or restore" onDoubleClick={()=>void invokeTool('app.window',{action:'maximize'})}>fBox</span>{(['minimize','maximize','close'] as const).map((action,index)=><button key={action} title={`${action[0]!.toUpperCase()+action.slice(1)} window`} aria-label={`${action} window`} onClick={()=>void invokeTool('app.window',{action})}>{['−','□','×'][index]}</button>)}</div>;}

/**
 * Save indicator. The main process autosaves 400 ms after a change and reports the authoritative state as
 * `dirty` in `project.historyState`; after every edit the shell reads that flag (a cheap read-only call)
 * until the store reports the revision as written. Nothing is saved from here. Renders nothing.
 */
const DIRTY_FIRST_CHECK_MS = 550;
const DIRTY_RECHECK_MS = 400;
const DIRTY_MAX_CHECKS = 20;

/** Track working-file checkpoints; keep temporary projects out of Recent until explicit Save. */
function SaveStateTracker() {
  const { revision, path, open, temporary } = useProjectMeta();
  const setDirty = useShell((s) => s.setDirty);
  const addRecent = useShell((s) => s.addRecent);
  const seen = useRef<{ path: string | null; revision: number }>({ path: null, revision: 0 });

  useEffect(() => {
    if (!open) { seen.current = { path: null, revision: 0 }; setDirty(false); return; }
    const switched = seen.current.path !== path;
    const changed = !switched && seen.current.revision !== revision;
    seen.current = { path, revision };
    if (switched) {
      // a different project was opened: ids selected in the previous one mean nothing here
      useSelection.setState({ screenId: null, widgetIds: [], graphId: null, nodeIds: [], instrumentId: null, flowEdgeId: null, motionId: null, assetId: null, focus: null, fileRef: null });
      const name = getProject()?.name;
      if (path && name && !temporary) addRecent({ name, path });
    } else if (!changed) {
      return;
    }
    if (changed) setDirty(true);
    let alive = true;
    let checks = 0;
    let timer: ReturnType<typeof setTimeout>;
    const check = () => {
      void invokeTool<{ dirty: boolean; revision: number }>('project.historyState', { limit: 0 }).then((r) => {
        if (!alive) return;
        if (!r.ok) { setDirty(true, r.error.message); return; }
        if (!r.data.dirty) { setDirty(false); return; }
        setDirty(true, ++checks >= DIRTY_MAX_CHECKS ? 'Autosave has not completed — see the Log panel' : null);
        if (checks < DIRTY_MAX_CHECKS) timer = setTimeout(check, DIRTY_RECHECK_MS);
      });
    };
    timer = setTimeout(check, switched ? 0 : DIRTY_FIRST_CHECK_MS);
    return () => { alive = false; clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revision, path, open, temporary]);

  return null;
}

function GlobalKeys() {
  useEffect(() => installShortcutListener(window), []);
  // The app is not a document: the browser's own context menu is only useful inside text fields.
  useEffect(() => {
    const onContextMenu = (e: MouseEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable || t.closest('.fm-selectable, .fm-code'))) return;
      e.preventDefault();
    };
    window.addEventListener('contextmenu', onContextMenu);
    return () => window.removeEventListener('contextmenu', onContextMenu);
  }, []);
  return null;
}

/**
 * Root component: title bar, then the boot screen (until the project mirror connects), the dock (project
 * open) or the welcome screen, the resource bar, and the global hosts (dialogs, palette, approvals,
 * context menu, toasts, save-state tracking, global shortcuts). Opens the setup wizard on first run and
 * records first-render timings in `window.__fm1boxPerf` for the e2e report.
 */
export function App() {
  const pip=usePip(s=>s.enabled);
  const ready = useShell((s) => s.ready);
  const bootError = useShell((s) => s.bootError);
  const projectOpen = useProjectSelector(() => true, false);

  // first run: open the setup wizard when the runtime package reports setup incomplete
  useEffect(() => { if (ready) void openSetupIfNeeded(); }, [ready]);

  // First-render metrics for the e2e report: `firstCommitMs` is script start → first React commit of the
  // shell (DOM built); `firstRenderMs` is script start → first animation frame after it (pixels on screen;
  // this waits for the window to be shown, which the main process does on ready-to-show).
  useLayoutEffect(() => {
    const perf = (window as unknown as { __fm1boxPerf?: Record<string, number> }).__fm1boxPerf;
    if (!perf || perf.firstCommitMs !== undefined) return;
    perf.firstCommitMs = Math.round((performance.now() - perf.bootAt!) * 10) / 10;
    requestAnimationFrame(() => {
      perf.firstRenderMs = Math.round((performance.now() - perf.bootAt!) * 10) / 10;
      perf.firstRenderSinceNavigationMs = Math.round(performance.now() * 10) / 10;
    });
  }, []);

  return (
    <div className="fm-app" data-ready={ready ? 'true' : 'false'} data-project={projectOpen ? 'open' : 'none'}>
      {!pip&&<><WindowBar/><TitleBar /></>}
      <div className="fm-app-main">
        {pip?<MiniPlayer/>:!ready ? <BootScreen error={bootError} /> : projectOpen ? <Dock /> : <Welcome />}
      </div>
      {!pip&&<ResourceBar />}
      <DialogHost />
      <CommandPalette />
      <ApprovalHost />
      <ContextMenuHost />
      <ToastHost />
      <SaveStateTracker />
      <GlobalKeys />
    </div>
  );
}

/**
 * Application shell. App itself subscribes to two booleans (mirror ready, project open); everything that
 * changes while the operator works lives in leaf components with their own narrow subscriptions.
 */
import { useEffect, useRef } from 'react';
import { ContextMenuHost, ToastHost, getProject, installShortcutListener, useBridgeEvent, useProjectMeta, useProjectSelector } from '@fm1box/editor/ui';
import { ApprovalHost } from './shell/ApprovalHost';
import { CommandPalette } from './shell/CommandPalette';
import { DialogHost, openSetupIfNeeded } from './shell/Dialogs';
import { Dock } from './shell/dock';
import { appendLog } from './shell/logStore';
import { saveProject } from './shell/projectActions';
import { ResourceBar } from './shell/ResourceBar';
import { useShell } from './shell/state';
import { TitleBar } from './shell/TitleBar';
import { BootScreen, Welcome } from './shell/Welcome';

/** Feeds the Log panel. Renders nothing. */
function LogBridge() {
  useBridgeEvent('log', (line) => appendLog({ at: line.at, level: line.level, scope: line.scope, message: line.message }));
  useBridgeEvent('tool:log', (line) => appendLog({ at: new Date().toISOString(), level: 'info', scope: `tool:${line.tool}`, message: line.message, data: line.data }));
  useEffect(() => {
    const onError = (e: ErrorEvent) => appendLog({ at: new Date().toISOString(), level: 'error', scope: 'renderer', message: e.message || 'Uncaught error' });
    const onRejection = (e: PromiseRejectionEvent) => appendLog({ at: new Date().toISOString(), level: 'error', scope: 'renderer', message: `Unhandled rejection: ${String((e.reason as Error)?.message ?? e.reason)}` });
    window.addEventListener('error', onError);
    window.addEventListener('unhandledrejection', onRejection);
    return () => { window.removeEventListener('error', onError); window.removeEventListener('unhandledrejection', onRejection); };
  }, []);
  return null;
}

/**
 * Tracks whether the mirror has changes that are not confirmed on disk. The main process autosaves
 * 400 ms after a change but does not announce it, so after edits settle the shell asks for `project.save`
 * (a no-op when the autosave already ran) and marks the project clean when that call succeeds for the
 * revision it was issued for. Renders nothing.
 */
function SaveStateTracker() {
  const { revision, path, open } = useProjectMeta();
  const setDirty = useShell((s) => s.setDirty);
  const addRecent = useShell((s) => s.addRecent);
  const baseline = useRef<{ path: string | null; revision: number }>({ path: null, revision: 0 });

  useEffect(() => {
    if (!open) { baseline.current = { path: null, revision: 0 }; setDirty(false); return; }
    if (baseline.current.path !== path) {
      // a different project was opened: it is clean by definition
      baseline.current = { path, revision };
      setDirty(false);
      const name = getProject()?.name;
      if (path && name) addRecent({ name, path });
      return;
    }
    if (revision === baseline.current.revision) return;
    setDirty(true);
    const issuedFor = revision;
    const timer = setTimeout(() => {
      void saveProject({ silent: true }).then((ok) => {
        if (!ok) return;
        baseline.current = { path, revision: issuedFor };
        if (useShell.getState().dirty && latestRevision.current === issuedFor) setDirty(false);
      });
    }, 700);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revision, path, open]);

  const latestRevision = useRef(revision);
  latestRevision.current = revision;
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

export function App() {
  const ready = useShell((s) => s.ready);
  const bootError = useShell((s) => s.bootError);
  const projectOpen = useProjectSelector(() => true, false);

  // first run: open the setup wizard when the runtime package reports setup incomplete
  useEffect(() => { if (ready) void openSetupIfNeeded(); }, [ready]);

  // first-render metric for the e2e report
  useEffect(() => {
    requestAnimationFrame(() => {
      const perf = (window as unknown as { __fm1boxPerf?: Record<string, number> }).__fm1boxPerf;
      if (perf && perf.firstRenderMs === undefined) {
        perf.firstRenderMs = Math.round((performance.now() - perf.bootAt!) * 10) / 10;
        perf.firstRenderSinceNavigationMs = Math.round(performance.now() * 10) / 10;
      }
    });
  }, []);

  return (
    <div className="fm-app" data-ready={ready ? 'true' : 'false'} data-project={projectOpen ? 'open' : 'none'}>
      <TitleBar />
      <div className="fm-app-main">
        {!ready ? <BootScreen error={bootError} /> : projectOpen ? <Dock /> : <Welcome />}
      </div>
      <ResourceBar />
      <DialogHost />
      <CommandPalette />
      <ApprovalHost />
      <ContextMenuHost />
      <ToastHost />
      <LogBridge />
      <SaveStateTracker />
      <GlobalKeys />
    </div>
  );
}

/**
 * Dialog host for useDialog (any package opens a registered dialog with useDialog.getState().show(id, props)),
 * the keyboard-shortcut cheat sheet, and the first-run hook that opens the setup wizard.
 */
import { Component, useEffect, useMemo, useSyncExternalStore, type ReactNode } from 'react';
import {
  EmptyState, Kbd, Modal, formatKeys, getBridge, getCommandsVersion, getDialog, invokeTool, listShortcuts, subscribeCommands, toast, useDialog,
} from '@fm1box/editor/ui';

class DialogBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(error: Error) { console.error('Dialog crashed', error); }
  render() {
    return this.state.error ? <EmptyState title="This dialog failed to render"><span className="fm-selectable">{this.state.error.message}</span></EmptyState> : this.props.children;
  }
}

/**
 * Renders the dialog currently opened through `useDialog` in a modal (Esc / close button closes it); a
 * dialog that throws shows an error message instead of blanking the app. Opening an unregistered id shows
 * an error toast and closes. Registered header actions appear beside Close. Mounted once at the app root.
 */
export function DialogHost() {
  const open = useDialog((s) => s.open);
  const close = useDialog((s) => s.close);
  const def = open ? getDialog(open.id) : undefined;
  useEffect(() => {
    if (open && !def) {
      toast.error(`Dialog “${open.id}” is not available`, 'The package that provides it is not loaded.');
      close();
    }
  }, [open, def, close]);
  if (!open || !def) return null;
  const Body = def.component;
  return (
    <Modal key={open.id} title={def.title} headerActions={def.headerActions} width={def.width} height={def.height} onClose={close} testId={`dialog-${open.id}`}>
      <DialogBoundary><Body props={open.props} /></DialogBoundary>
    </Modal>
  );
}

/** Render the keyboard reference, including native F5 rebuild and every registered renderer shortcut.
 * @returns Grouped shortcut help; subscribes to command registration changes without executing commands.
 */
export function ShortcutsDialog() {
  const version = useSyncExternalStore(subscribeCommands, getCommandsVersion, getCommandsVersion);
  const groups = useMemo(() => {
    const map = new Map<string, { id: string; title: string; keys: string[] }[]>();
    for (const s of listShortcuts()) {
      const keys = (Array.isArray(s.keys) ? s.keys : [s.keys]).map(formatKeys);
      const group = s.group ?? 'Other';
      if (!map.has(group)) map.set(group, []);
      map.get(group)!.push({ id: s.id, title: s.title.replace(/…$/, ''), keys });
    }
    return [...map.entries()];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version]);
  return (
    <div className="fm-shortcuts" data-testid="shortcuts-dialog">
      {groups.map(([group, items]) => (
        <section key={group} className="fm-shortcuts-group">
          <h3 className="fm-section-title">{group}</h3>
          <table className="fm-table">
            <tbody>
              {items.map((s) => (
                <tr key={s.id} data-shortcut={s.id}>
                  <td>{s.title}</td>
                  <td className="fm-shortcuts-keys">{s.keys.map((k, i) => <span key={k}>{i ? <span className="fm-muted"> or </span> : null}<Kbd>{k}</Kbd></span>)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ))}
      <p title="F5 checks and rebuilds the Windows source checkout, refreshes documentation, replaces fbox.exe and restarts. Save source-editor text first. Build failures are recorded in system/tests/results/rebuild-relaunch.log."><Kbd>F5</Kbd> Rebuild and relaunch fBox (Windows source checkout required).</p>
      <p className="fm-muted fm-shortcuts-note">Shortcuts do not fire while you type in a text field (except F5, the command palette and save). Save source-editor text before rebuilding.</p>
    </div>
  );
}

/** Reads the answer of `setup.state` without assuming more than the documented wizard shapes. */
export function isSetupIncomplete(data: unknown): boolean | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as Record<string, any>;
  for (const candidate of [d, d.view, d.state, d.wizard]) {
    if (!candidate || typeof candidate !== 'object') continue;
    if (typeof candidate.ready === 'boolean') return !candidate.ready;
    if (typeof candidate.complete === 'boolean') return !candidate.complete;
    if (typeof candidate.completed === 'boolean') return !candidate.completed;
    if (typeof candidate.incomplete === 'boolean') return candidate.incomplete;
    if ('completedAt' in candidate) return !candidate.completedAt;
  }
  return null;
}

/** First run: if the setup wizard dialog is registered and `setup.state` reports setup incomplete, open it. */
export async function openSetupIfNeeded(): Promise<void> {
  if (!getDialog('runtime.setup')) return;
  let tools: string[] = [];
  try { tools = (await getBridge().listTools()).map((t) => t.name); } catch { return; }
  if (!tools.includes('setup.state')) return;
  const info = await invokeTool<{ skipFirstRunSetup?: boolean }>('app.info', {});
  if (info.ok && info.data.skipFirstRunSetup) return; // automated runs only
  const r = await invokeTool('setup.state', {});
  if (!r.ok) { console.warn('setup.state failed:', r.error.message); return; }
  const incomplete = isSetupIncomplete(r.data);
  if (incomplete === null) { console.warn('setup.state returned a shape the shell does not understand; not opening the setup wizard automatically.'); return; }
  if (incomplete && !useDialog.getState().open) useDialog.getState().show('runtime.setup');
}

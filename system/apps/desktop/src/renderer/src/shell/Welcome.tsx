/**
 * Welcome screen (no project open) and the New / Open project dialogs. Projects come from the
 * `project.list` tool (the workspace folder) and from the locally remembered recent list.
 */
import { useMemo, useState, type FormEvent } from 'react';
import { FilePlus2, FolderOpen, Zap } from 'lucide-react';
import { Button, TextInput, cx, getDialog, useDialog, useTool } from '@fm1box/editor/ui';
import { createProject, openProject } from './projectActions';
import { SplashScreen } from './Splash';
import { useShell, type RecentProject } from './state';

interface ListedProject { name: string; path: string; modifiedAt: string; id: string }
interface ProjectList { workspace: string; projects: ListedProject[] }

function when(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const mins = Math.round((Date.now() - d.getTime()) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  if (mins < 60 * 24) return `${Math.round(mins / 60)} h ago`;
  return d.toLocaleDateString();
}

function CreateForm({ onDone, autoFocus }: { onDone?: () => void; autoFocus?: boolean }) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const valid = name.trim().length > 0 && name.trim().length <= 80;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!valid || busy) return;
    setBusy(true);
    const ok = await createProject(name);
    setBusy(false);
    if (ok) onDone?.();
  };
  return (
    <form className="fm-row fm-create-form" onSubmit={submit}>
      <input
        className="fm-input"
        data-testid="new-project-name"
        data-autofocus={autoFocus ? '' : undefined}
        autoFocus={autoFocus}
        maxLength={80}
        placeholder="Project name"
        title="Name of the new project"
        aria-label="New project name"
        spellCheck={false}
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      <Button type="submit" variant="primary" data-testid="new-project-create" disabled={!valid || busy} title="Create the project in the workspace folder and open it" icon={<FilePlus2 size={14} />}>Create</Button>
    </form>
  );
}

function ProjectRows({ items, onOpened, testId }: { items: { name: string; path: string; when: string }[]; onOpened?: () => void; testId: string }) {
  const [opening, setOpening] = useState<string | null>(null);
  const open = async (path: string) => {
    if (opening) return;
    setOpening(path);
    const ok = await openProject(path);
    setOpening(null);
    if (ok) onOpened?.();
  };
  return (
    <div className="fm-list fm-project-list" data-testid={testId}>
      {items.map((p) => (
        <button key={p.path} type="button" className={cx('fm-list-item', 'fm-project-row')} data-project-name={p.name} disabled={opening !== null} title={p.path} onClick={() => void open(p.path)}>
          <FolderOpen size={14} />
          <span className="fm-project-name fm-ellipsis">{p.name}</span>
          <span className="fm-project-path fm-ellipsis">{p.path}</span>
          <span className="fm-project-when">{p.when}</span>
        </button>
      ))}
    </div>
  );
}

function ProjectPicker({ onOpened }: { onOpened?: () => void }) {
  const list = useTool<ProjectList>('project.list', {});
  const recent = useShell((s) => s.recent);
  const projects = list.data?.projects ?? [];
  // Recent entries are only offered while the workspace still lists them (or before the list has loaded).
  const recentRows = useMemo(() => {
    const known = new Set(projects.map((p) => p.path));
    return recent.filter((r: RecentProject) => !list.data || known.has(r.path)).slice(0, 5).map((r) => ({ name: projects.find((p) => p.path === r.path)?.name ?? r.name, path: r.path, when: `opened ${when(r.openedAt)}` }));
  }, [recent, projects, list.data]);
  return (
    <>
      {recentRows.length ? (
        <section className="fm-welcome-section">
          <h3 className="fm-section-title">Recent</h3>
          <ProjectRows items={recentRows} onOpened={onOpened} testId="recent-projects" />
        </section>
      ) : null}
      <section className="fm-welcome-section">
        <h3 className="fm-section-title">
          <span>Projects in workspace{list.data ? ` “${list.data.workspace}”` : ''}</span>
          <span className="fm-spacer" />
          <button type="button" className="fm-btn fm-btn-ghost fm-btn-sm" title="List the projects in the workspace folder again" onClick={list.reload}>Refresh</button>
        </h3>
        {list.error ? <div className="fm-welcome-note is-error">Could not list projects: {list.error.message}</div>
          : list.loading && !list.data ? <div className="fm-welcome-note">Loading…</div>
          : projects.length === 0 ? <div className="fm-welcome-note" data-testid="no-projects">No projects in the workspace folder yet.</div>
          : <ProjectRows items={projects.map((p) => ({ name: p.name, path: p.path, when: `modified ${when(p.modifiedAt)}` }))} onOpened={onOpened} testId="workspace-projects" />}
      </section>
      <OpenByPath onOpened={onOpened} />
    </>
  );
}

function OpenByPath({ onOpened }: { onOpened?: () => void }) {
  const [path, setPath] = useState('');
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (path.trim() && await openProject(path.trim())) onOpened?.();
  };
  return (
    <form className="fm-row fm-welcome-path" onSubmit={submit}>
      <TextInput value={path} onChange={setPath} placeholder="Or paste the path of a project folder" aria-label="Project folder path" title="Path of an existing project folder" />
      <Button type="submit" disabled={!path.trim()} title="Open the project folder at this path">Open</Button>
    </form>
  );
}

/**
 * Welcome screen: shown when no project is open, and on demand from the app-icon menu (`overlay`, inside a
 * dialog, also while a project is open; `onDone` closes it after a project was created or opened).
 */
export function Welcome({ overlay, onDone }: { overlay?: boolean; onDone?: () => void } = {}) {
  const appVersion = (globalThis as { fm1box?: { appVersion?: string } }).fm1box?.appVersion;
  return (
    <main className={cx('fm-welcome', !overlay && 'fm-scroll')} data-testid={overlay ? 'welcome-overlay' : 'welcome'} style={overlay ? { padding: '8px 0' } : undefined}>
      <div className="fm-welcome-card">
        <header className="fm-welcome-head">
          <h1 className="fm-welcome-logo">f<span>Box</span></h1>
          <p className="fm-muted">Firmware creation studio for the M-VAVE FM-1{appVersion ? ` · ${appVersion}` : ''}</p>
        </header>
        {getDialog('bridge.flash') ? (
          <section className="fm-welcome-section">
            <h3 className="fm-section-title">FM-1</h3>
            <div className="fm-row">
              <Button variant="primary" icon={<Zap size={14} />} data-testid="welcome-flash" title="Flash any firmware to the connected FM-1 — no project needed: pick it, check, one click on Flash" onClick={() => { onDone?.(); useDialog.getState().show('bridge.flash', {}); }}>Flash firmware to FM-1…</Button>
              <span className="fm-muted">No project needed.</span>
            </div>
          </section>
        ) : null}
        <section className="fm-welcome-section">
          <h3 className="fm-section-title">New project</h3>
          <CreateForm autoFocus onDone={onDone} />
        </section>
        <ProjectPicker onOpened={onDone} />
      </div>
    </main>
  );
}

/** Dialog "shell.newProject". */
export function NewProjectDialog() {
  const close = useDialog((s) => s.close);
  return (
    <div className="fm-col" data-testid="new-project-dialog">
      <p className="fm-muted">The project is created as a folder in the workspace and opened. The current project is saved first.</p>
      <CreateForm autoFocus onDone={close} />
    </div>
  );
}

/** Dialog "shell.openProject". */
export function OpenProjectDialog() {
  const close = useDialog((s) => s.close);
  return <div className="fm-col" data-testid="open-project-dialog"><ProjectPicker onOpened={close} /></div>;
}

/** Start-up screen: the splash screen until the shell is ready (or the connection error). */
export function BootScreen({ error }: { error: string | null }) {
  return <SplashScreen mode="boot" error={error} />;
}

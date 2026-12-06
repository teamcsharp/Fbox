/**
 * Welcome screen (no project open) and the New / Open project dialogs. Projects come from the
 * `project.list` tool (the workspace folder) and from the locally remembered recent list.
 */
import { useMemo, useState, type FormEvent } from 'react';
import { FilePlus2, FolderOpen, Zap, X } from 'lucide-react';
import { Button, TextInput, cx, getDialog, useDialog, useTool, callTool, toast } from '@fm1box/editor/ui';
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

/** Start temporary projects without requiring a name; always release busy state after a failed template action. */
function CreateForm({ onDone, autoFocus }: { onDone?: () => void; autoFocus?: boolean }) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [templateId, setTemplateId] = useState('');
  const [links,setLinks]=useState('');
  const [documentationUrl,setDocumentationUrl]=useState('');
  const [importStatus,setImportStatus]=useState('');
  const templates = useTool<{ templates: Array<{ id: string; name: string; description: string; kind: string }> }>('project.templates', {});
  const valid = name.trim().length <= 80;
  /** Create the chosen draft, defaulting to Untitled; failures leave the form usable for a blank-project retry. */
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!valid || busy) return;
    setBusy(true);
    try { if (await createProject(name.trim() || 'Untitled', templateId || undefined)) onDone?.(); }
    finally { setBusy(false); }
  };
  return (
    <form className="fm-row fm-create-form" onSubmit={submit} style={{ flexWrap: 'wrap' }}>
      <details style={{flexBasis:'100%'}} data-testid="template-link-import">
        <summary>Import firmware links &amp; documentation styles</summary>
        <p className="fm-muted">Paste GitHub or Firmware Hub links, one per line. Each becomes a reusable local source template and documentation style. Source archives may omit submodules and media.</p>
        <textarea className="fm-input" aria-label="Firmware links" value={links} onChange={e=>setLinks(e.target.value)} placeholder="https://github.com/owner/firmware" rows={3} style={{width:'100%'}} disabled={busy}/>
        <input className="fm-input" aria-label="Documentation style URL" placeholder="Optional documentation page URL (HTML / Markdown / CSS)" value={documentationUrl} onChange={e=>setDocumentationUrl(e.target.value)} style={{width:'100%'}} disabled={busy}/>
        <Button type="button" disabled={busy||!links.trim()} onClick={()=>void(async()=>{setBusy(true);const results:string[]=[];for(const url of links.split(/\r?\n/).map(s=>s.trim()).filter(Boolean).slice(0,20)){setImportStatus(`Importing ${url}…`);try{const r=await callTool<{template:{id:string;name:string};files:number;style:{name:string}}>('templates.importLink',{url,documentationUrl:documentationUrl.trim()||undefined});results.push(`${r.template.name}: ${r.files} files; ${r.style.name} saved.`);setTemplateId(r.template.id);if(!name)setName(`${r.template.name} custom`);}catch(e){results.push(`${url}: ${(e as Error).message}`);}}templates.reload();setImportStatus(results.join('\n'));setBusy(false);})()}>Import links</Button>
        <p role="status" style={{whiteSpace:'pre-wrap'}}>{importStatus}</p>
        <p className="fm-muted">Create the imported template, then use Project docs to generate its system reference and choose the saved visual style. CSS analysis uses inline/repository styles; defaults are used where none are found.</p>
      </details>
      <div style={{flexBasis:'100%',display:'grid',gridTemplateColumns:'repeat(3, minmax(0, 1fr))',gap:8}} data-testid="firmware-starter-cards">
        {(templates.data?.templates ?? []).filter(t=>t.kind==='source').map(t=><button type="button" key={t.id} className="fm-btn" aria-pressed={templateId===t.id} disabled={busy} style={{height:'auto',padding:10,textAlign:'left',whiteSpace:'normal',display:'block',borderColor:templateId===t.id?'var(--fm-accent)':undefined}} onClick={()=>{setTemplateId(t.id);if(!name)setName(`${t.name} custom`);}}><strong>{t.name}</strong><div className="fm-muted" style={{fontSize:12,marginTop:4}}>{t.description}</div></button>)}
      </div>
      <Button type="button" data-testid="start-studio-demo" disabled={busy} onClick={()=>void(async()=>{setBusy(true);const ok=await createProject('fBox studio demo','studio-demo');setBusy(false);if(ok)onDone?.();})()}>Explore studio demo</Button>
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
      <select className="fm-input" aria-label="Starter template" data-testid="new-project-template" value={templateId} onChange={(e) => setTemplateId(e.target.value)} disabled={busy} title="Original firmware source workspaces or native examples">
        <option value="">Empty project</option>
        {(templates.data?.templates ?? []).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
      </select>
      <Button type="submit" variant="primary" data-testid="new-project-create" disabled={!valid || busy} title="Open a temporary working copy. Save with Ctrl+S to keep it in your workspace." icon={<FilePlus2 size={14} />}>Create</Button>
      <Button type="button" data-testid="new-empty-project" disabled={busy} title="Start an empty temporary project without loading firmware or templates" onClick={()=>void(async()=>{setBusy(true);try{if(await createProject(name.trim()||'Untitled'))onDone?.();}finally{setBusy(false);}})()}>Start empty project</Button>
      <p className="fm-muted" style={{flexBasis:'100%',margin:0}}>Temporary until you Save (Ctrl+S). Quick firmware projects stay out of Recent and the workspace.</p>
      {templateId ? <p className="fm-muted" style={{ flexBasis: '100%', margin: 0 }}>{templateId.startsWith('source-') ? 'Original source, available offline. Create your copy, then browse, edit and analyse it in Composer. Media assets and external dependencies may be needed for a full upstream rebuild.' : 'Independent fBox design; inspect it in Composer and edit it in Screens or DSP.'}</p> : null}
    </form>
  );
}

/** Render open and delete as separate accessible buttons; confirm before recycling the complete project folder. */
function ProjectRows({ items, onOpened, onDeleted, testId }: { items: { name: string; path: string; when: string }[]; onOpened?: () => void; onDeleted: () => void; testId: string }) {
  const [opening, setOpening] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  /** Recycle the selected project, remove its recent entry and refresh both displayed lists; failures remain retryable. */
  const remove = async (path: string) => {
    setOpening(path);
    try { await callTool('project.delete', {path, confirm:true}); useShell.getState().removeRecent(path); setDeleting(null); onDeleted(); }
    catch (e) { toast.error('Delete project failed', (e as Error).message); }
    finally { setOpening(null); }
  };
  /** Open the selected saved project while preventing duplicate clicks. */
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
        <div key={p.path} style={{display:'flex',alignItems:'center',gap:4,flexWrap:'wrap'}}>
        <button type="button" style={{flex:1,minWidth:0}} className={cx('fm-list-item', 'fm-project-row')} data-project-name={p.name} disabled={opening !== null} title={p.path} onClick={() => void open(p.path)}>
          <FolderOpen size={14} />
          <span className="fm-project-name fm-ellipsis">{p.name}</span>
          <span className="fm-project-path fm-ellipsis">{p.path}</span>
          <span className="fm-project-when">{p.when}</span>
        </button>
        <button type="button" className="fm-btn fm-btn-ghost fm-btn-sm" aria-label={`Delete ${p.name}`} title={`Move ${p.name} and its files to the Recycle Bin`} disabled={opening !== null} onClick={()=>setDeleting(p.path)}><X size={14}/></button>
        {deleting===p.path && <div role="group" aria-label={`Confirm deletion of ${p.name}`} style={{flexBasis:'100%',padding:8}}>
          <span>Move {p.name} and all its files to the Recycle Bin? </span>
          <Button disabled={opening!==null} title="Confirm moving this entire project folder to the Recycle Bin" onClick={()=>void remove(p.path)}>Delete project</Button>
          <Button disabled={opening!==null} title="Keep this project" onClick={()=>setDeleting(null)}>Cancel</Button>
        </div>}
        </div>
      ))}
    </div>
  );
}

/** Show saved workspace/recent projects; refresh both groups after a successful delete. */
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
          <ProjectRows items={recentRows} onOpened={onOpened} onDeleted={list.reload} testId="recent-projects" />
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
          : <ProjectRows items={projects.map((p) => ({ name: p.name, path: p.path, when: `modified ${when(p.modifiedAt)}` }))} onOpened={onOpened} onDeleted={list.reload} testId="workspace-projects" />}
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
      <p className="fm-muted">New projects are temporary until Save (Ctrl+S). Save your current temporary project first if you want to keep it in the workspace.</p>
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

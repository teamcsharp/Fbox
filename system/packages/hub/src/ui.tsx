/**
 * @fm1box/hub/ui — the Firmware Hub browser panel and the Firmware Workbench popup.
 *
 * Every card, list row, the details pane and the workbench header carry "Flash to FM-1", which opens the one-click
 * flash dialog of @fm1box/bridge/ui (by dialog id) for that firmware and version.
 *
 * The renderer is sandboxed and cannot reach the network: every list, picture, download and document comes
 * from a hub.* tool. Documentation and catalogue text are untrusted and are rendered as text nodes only.
 */
import { Component, memo, useEffect, useMemo, useRef, useState, useSyncExternalStore, type DragEvent, type KeyboardEvent, type ReactNode } from 'react';
import { BookOpen, Check, ChevronDown, ChevronUp, CircleAlert, Download, FileText, FolderDown, GitCompare, LayoutGrid, List, PackageOpen, Pin, RefreshCw, Search, Upload, WifiOff, Wrench, X, Zap } from 'lucide-react';
import { create } from 'zustand';
import { callTool, getBridge, getDialog, invokeTool, listWorkbenchTabs, registerDialog, registerPanels, registerWorkbenchTab, useBridgeEvent, useDialog, type WorkbenchTab } from '@fm1box/editor/ui';
import { HUB_ATTRIBUTION } from './catalog';
import { parseMarkdown, type DocsComparison, type MdBlock, type OutlineItem } from './docs';
import type { DocumentTree } from './doc-tree';
import type { FwscSummary } from './fwsc';
import { CAPABILITY_INFO, SOURCE_LABEL, type CapabilityInfo, type FirmwareRecord, type FirmwareSummary, type SourceId } from './model';
import { installDocsMediaLookup, loadMediaList, mediaCss, MediaRefreshButton, MediaThumb, ProductPage, refreshMedia, useHubMedia } from './media-ui';

/** Maker imagery for other packages' views (the one-click flash dialog shows the firmware's picture / logo). */
export { MediaThumb, loadMediaList };

/**
 * Dialog id of the one-click flash dialog registered by @fm1box/bridge/ui (`FLASH_DIALOG` there). Referenced by id, not
 * imported, because the bridge UI depends on this package.
 */
export const FLASH_DIALOG_ID = 'bridge.flash';

/**
 * Open the one-click flash dialog for one firmware (and version; null = newest). It finds the FM-1, downloads the
 * package when it is not in the library, plans the route and runs every safety gate; one more click flashes.
 */
export function openFlash(fw: { id: string; name: string; version?: string | null }): void {
  useDialog.getState().show(FLASH_DIALOG_ID, { target: { firmwareId: fw.id, name: fw.name, version: fw.version ?? null } });
}
/** The one-click flash dialog is available (the bridge UI is loaded). */
export const canFlash = (): boolean => !!getDialog(FLASH_DIALOG_ID);

// ---------------------------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------------------------

export interface HubFilters {
  source: SourceId | 'all';
  sourceAvailability: 'all' | 'open' | 'closed' | 'unknown';
  style: string | null;
  downloadedOnly: boolean;
  stableOnly: boolean;
  /** Hide packages marked for the old flash chip only. */
  newChipOnly: boolean;
}

interface SearchData {
  total: number;
  items: FirmwareSummary[];
  /** The search text these rows answer (set by runSearch; lets the list say which query it shows). */
  query?: string;
  facets: { source: Record<string, number>; style: Record<string, number>; sourceAvailability: Record<string, number>; license: Record<string, number>; importStatus: Record<string, number> };
  tookMs: number;
}
interface Job {
  callId: string;
  fraction: number;
  message: string;
  error: string | null;
  done: boolean;
}
export interface HubUiState {
  query: string;
  filters: HubFilters;
  view: 'grid' | 'list';
  results: SearchData | null;
  loading: boolean;
  error: string | null;
  selectedId: string | null;
  records: Record<string, { firmware: FirmwareRecord; capabilityInfo: CapabilityInfo }>;
  /** id -> data URL, or "none" when there is no picture / it could not be loaded. */
  shots: Record<string, string>;
  jobs: Record<string, Job>;
  sources: Array<{ id: SourceId; label: string; entries: number; rules: string; downloads: string; refreshable: boolean; nextRefreshAllowedAt: string | null; catalog: { origin: string; fetchedAt: string | null } | null }>;
  notice: { tone: 'ok' | 'warn' | 'danger'; text: string } | null;
  offline: boolean;
  /** How many rows the list asks for; grows with "Show more". */
  shown: number;
  /** Number of local imports in flight (the import bar shows a busy state). */
  importing: number;
  /** Text of the import field. */
  importPath: string;
}

/** Rows rendered at first; a catalogue of a thousand entries is paged, never rendered whole on every keystroke. */
export const HUB_PAGE = 120;

const DEFAULT_FILTERS: HubFilters = { source: 'all', sourceAvailability: 'all', style: null, downloadedOnly: false, stableOnly: false, newChipOnly: false };

export const useHubUi = create<HubUiState>(() => ({
  query: '', filters: DEFAULT_FILTERS, view: 'grid', results: null, loading: false, error: null, selectedId: null, records: {}, shots: {}, jobs: {}, sources: [], notice: null, offline: false, shown: HUB_PAGE, importing: 0, importPath: '',
}));

/** Shared by every Firmware Workbench tab (including those other packages register): which firmware and version are open. */
export const useWorkbench = create<{ firmwareId: string | null; version: string | null; setVersion: (v: string | null) => void }>((set) => ({
  firmwareId: null, version: null, setVersion: (version) => set({ version }),
}));

/**
 * Store hooks whose server snapshot is the current state (zustand's own hook renders the creation-time state
 * during server rendering, which would make renderToString output ignore loaded data).
 */
function useHub<T>(select: (s: HubUiState) => T): T {
  return useSyncExternalStore(useHubUi.subscribe, () => select(useHubUi.getState()), () => select(useHubUi.getState()));
}
function useWb<T>(select: (s: { firmwareId: string | null; version: string | null }) => T): T {
  return useSyncExternalStore(useWorkbench.subscribe, () => select(useWorkbench.getState()), () => select(useWorkbench.getState()));
}

const message = (err: unknown): string => {
  const e = err as { message?: string; hint?: string };
  return `${e?.message ?? String(err)}${e?.hint ? ` — ${e.hint}` : ''}`;
};

let searchSeq = 0;
export async function runSearch(): Promise<void> {
  const { query, filters, shown } = useHubUi.getState();
  const seq = ++searchSeq;
  useHubUi.setState({ loading: true });
  const r = await invokeTool<SearchData>('hub.search', {
    query: query || undefined, limit: Math.max(1, Math.min(1000, shown || HUB_PAGE)),
    source: filters.source === 'all' ? undefined : filters.source,
    sourceAvailability: filters.sourceAvailability === 'all' ? undefined : filters.sourceAvailability,
    style: filters.style ?? undefined, downloaded: filters.downloadedOnly ? true : undefined, stableOnly: filters.stableOnly || undefined, flashChip: filters.newChipOnly ? 'new' : undefined,
    sort: query ? 'relevance' : filters.source === 'firmware-hub' ? 'installs' : 'name',
  });
  if (seq !== searchSeq) return;
  useHubUi.setState(r.ok ? { results: { ...r.data, query }, loading: false, error: null } : { loading: false, error: r.error.message });
}

export async function loadSources(): Promise<void> {
  const [s, st] = await Promise.all([invokeTool<{ sources: HubUiState['sources'] }>('hub.sources'), invokeTool<{ offline: boolean }>('hub.status')]);
  useHubUi.setState({ ...(s.ok ? { sources: s.data.sources } : {}), ...(st.ok ? { offline: st.data.offline } : {}) });
}

export async function loadRecord(id: string, force = false): Promise<void> {
  if (!force && useHubUi.getState().records[id]) return;
  const r = await invokeTool<{ firmware: FirmwareRecord; capabilityInfo: CapabilityInfo }>('hub.get', { id });
  if (r.ok) useHubUi.setState((s) => ({ records: { ...s.records, [id]: r.data } }));
  else useHubUi.setState({ notice: { tone: 'danger', text: r.error.message } });
}

/**
 * The catalogue picture from the older picture cache (cache only, works offline). New pictures are fetched by
 * hub.media.refresh, which also reads the maker's README, logo and website; browsing a grid never sends a request per card.
 */
export async function loadShot(id: string): Promise<void> {
  const s = useHubUi.getState();
  if (s.shots[id] || !s.records[id]?.firmware.screenshots.length) return;
  const cached = await invokeTool<{ dataUrl: string | null }>('hub.screenshot', { id, index: 0 });
  const url = cached.ok ? cached.data.dataUrl : null;
  useHubUi.setState((st) => ({ shots: { ...st.shots, [id]: url ?? 'none' } }));
}

function setJob(key: string, patch: Partial<Job> | null): void {
  useHubUi.setState((s) => {
    const jobs = { ...s.jobs };
    if (patch === null) delete jobs[key];
    else jobs[key] = { ...(jobs[key] ?? { callId: '', fraction: 0, message: '', error: null, done: false }), ...patch };
    return { jobs };
  });
}

/** Run a long tool call with progress + cancel. `key` identifies the job in the UI (usually the firmware id). */
export async function runJob<T>(key: string, tool: string, input: unknown, label: string): Promise<T | null> {
  const callId = `hub_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  setJob(key, { callId, fraction: 0, message: label, error: null, done: false });
  const r = await invokeTool<T>(tool, input, { callId });
  if (r.ok) {
    setJob(key, { fraction: 1, done: true, message: 'Done' });
    return r.data;
  }
  setJob(key, { error: `${r.error.message}${r.error.hint ? ` — ${r.error.hint}` : ''}`, done: true });
  return null;
}
export function cancelJob(key: string): void {
  const job = useHubUi.getState().jobs[key];
  if (job && !job.done) void getBridge().cancelTool(job.callId);
}

export async function downloadFirmware(id: string, version?: string | null): Promise<void> {
  const r = await runJob<{ version: string; verifiedBy: string; warnings: string[]; alreadyDownloaded: boolean }>(id, 'hub.download', { id, version: version ?? undefined }, 'Resolving the maker\'s release…');
  if (r) {
    useHubUi.setState({ notice: { tone: r.warnings.length ? 'warn' : 'ok', text: `${r.alreadyDownloaded ? 'Already in the library' : r.verifiedBy === 'recorded-hash' ? 'Downloaded; matches the SHA-256 fBox recorded (nobody publishes one)' : r.verifiedBy === 'unverified' ? 'Downloaded; its source publishes no hash, so it is not verified' : 'Downloaded and verified'} (${r.verifiedBy}): version ${r.version}.${r.warnings.length ? ` ${r.warnings.join(' ')}` : ''}` } });
    setJob(id, null);
  }
  await Promise.all([loadRecord(id, true), runSearch()]);
}

function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** A typed or pasted path: trimmed, and without the quotes Windows' "Copy as path" puts around it. */
export function cleanPath(text: string | undefined): string {
  const t = (text ?? '').trim();
  return t.length >= 2 && ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith('\'') && t.endsWith('\''))) ? t.slice(1, -1).trim() : t;
}

interface ImportReply { id: string; name: string; type?: string; detail: string; message?: string; warnings?: string[]; integrity?: 'failed' | 'ok' | null; verifiedBy?: string }

/** What one import did: the notice it would show, and the library id when it landed there. */
export interface ImportOutcome {
  /** The file or folder name the user gave. */
  what: string;
  /** True when it landed in the library (an integrity-failed package lands there too, flagged). */
  ok: boolean;
  /** ok = imported cleanly; warn = imported with warnings; danger = refused, or kept only for inspection. */
  tone: 'ok' | 'warn' | 'danger';
  text: string;
  id: string | null;
}

/** Import one file or folder and report the outcome without touching the notice bar. */
async function importOne(input: { path?: string; file?: File; attachTo?: string; authorizedBackup?: boolean }): Promise<ImportOutcome | null> {
  let payload: Record<string, unknown>;
  const path = cleanPath(input.path);
  const what = input.file ? input.file.name : path;
  if (input.file) {
    if (input.file.size > 64 * 1024 * 1024) return { what, ok: false, tone: 'danger', id: null, text: `"${input.file.name}" is larger than 64 MiB. Import it by path instead.` };
    let bytes: Uint8Array;
    try {
      bytes = new Uint8Array(await input.file.arrayBuffer());
    } catch (err) {
      return { what, ok: false, tone: 'danger', id: null, text: `"${input.file.name}" could not be read from the drop (${message(err)}). Type or paste its path into the import field instead.` };
    }
    payload = { bytesBase64: toBase64(bytes), fileName: input.file.name };
  } else if (path) payload = { path };
  else return null;
  useHubUi.setState((s) => ({ importing: s.importing + 1 }));
  try {
    const r = await invokeTool<ImportReply>('hub.importLocal', { ...payload, attachTo: input.attachTo, authorizedBackup: input.authorizedBackup || undefined });
    if (!r.ok) return { what, ok: false, tone: 'danger', id: null, text: `Not imported: ${r.error.message}${r.error.hint ? ` — ${r.error.hint}` : ''}` };
    const d = r.data;
    const failed = d.integrity === 'failed';
    const text = failed
      ? `Integrity error in "${what}": ${(d.warnings ?? []).join(' ')} It is kept as an unverified local item for inspection only — it is not a verified package and a device updater would refuse it.`
      : `Imported "${d.name}" — ${d.detail}. ${d.message ?? ''} ${(d.warnings ?? []).join(' ')}`.trim();
    return { what, ok: true, tone: failed ? 'danger' : d.warnings?.length ? 'warn' : 'ok', text, id: d.id };
  } finally {
    useHubUi.setState((s) => ({ importing: Math.max(0, s.importing - 1) }));
  }
}

/** Select what was imported last and refresh the record, the list and the source counts. */
async function afterImport(id: string | null): Promise<void> {
  if (id) useHubUi.setState({ selectedId: id });
  await Promise.all([id ? loadRecord(id, true) : Promise.resolve(), runSearch(), loadSources()]);
}

/** Import one local file (dropped bytes or a path) or folder (path) and show the result. Returns true when it landed in the library. */
export async function importLocal(input: { path?: string; file?: File; attachTo?: string; authorizedBackup?: boolean }): Promise<boolean> {
  const o = await importOne(input);
  if (!o) return false;
  useHubUi.setState({ notice: { tone: o.tone, text: o.text } });
  if (o.ok) await afterImport(o.id);
  return o.ok;
}

/**
 * One notice for several imports: counts first, then every file that failed or was flagged, so an early failure is
 * never hidden by a later success. Danger when any file was refused or failed its integrity checks.
 */
export function combineImportOutcomes(outcomes: readonly ImportOutcome[]): { tone: 'ok' | 'warn' | 'danger'; text: string } {
  if (outcomes.length === 1) return { tone: outcomes[0].tone, text: outcomes[0].text };
  const imported = outcomes.filter((o) => o.ok && o.tone !== 'danger').length;
  const flagged = outcomes.filter((o) => o.ok && o.tone === 'danger').length;
  const failed = outcomes.filter((o) => !o.ok).length;
  const head = [`${imported} imported`, flagged ? `${flagged} kept for inspection only (integrity error)` : '', failed ? `${failed} failed` : ''].filter(Boolean).join(', ');
  const problems = outcomes.filter((o) => o.tone !== 'ok').map((o) => `"${o.what}": ${o.text}`);
  const tone = failed || flagged ? 'danger' : problems.length ? 'warn' : 'ok';
  return { tone, text: `${head} of ${outcomes.length} files.${problems.length ? ` ${problems.join(' · ')}` : ` ${outcomes.map((o) => `"${o.what}"`).join(', ')} are in the library.`}` };
}

/** Import everything in a drop, one after the other (each file is hashed, sniffed and filed on its own), then show one combined notice. */
export async function importDropped(dt: DataTransfer | null, authorizedBackup: boolean): Promise<void> {
  if (!dt) return;
  // A dropped folder arrives as an entry the sandboxed window cannot read by path: say so instead of importing nothing.
  const folders: string[] = [];
  for (const item of Array.from(dt.items ?? [])) {
    const entry = item.kind === 'file' && typeof item.webkitGetAsEntry === 'function' ? item.webkitGetAsEntry() : null;
    if (entry?.isDirectory) folders.push(entry.name);
  }
  const files = Array.from(dt.files ?? []).filter((f) => !folders.includes(f.name));
  const outcomes: ImportOutcome[] = [];
  for (const file of files) {
    const o = await importOne({ file, authorizedBackup });
    if (o) outcomes.push(o);
  }
  const folderNote = folders.length ? `Folder${folders.length === 1 ? '' : 's'} ${folders.map((f) => `"${f}"`).join(', ')} not imported: a dropped folder cannot be read by this window. Type or paste the folder's path into the import field and press Import.` : '';
  if (outcomes.length) {
    const c = combineImportOutcomes(outcomes);
    useHubUi.setState({ notice: { tone: c.tone === 'ok' && folderNote ? 'warn' : c.tone, text: folderNote ? `${c.text} ${folderNote}` : c.text } });
    const last = [...outcomes].reverse().find((o) => o.ok);
    await afterImport(last?.id ?? null);
  } else if (folderNote) {
    useHubUi.setState({ notice: { tone: 'warn', text: folderNote } });
  } else {
    useHubUi.setState({ notice: { tone: 'warn', text: 'Nothing importable was dropped: drop firmware files (.fwsc, .bin, .zip, ELF) from a file manager.' } });
  }
}

export function openWorkbench(firmwareId: string, tab?: string): void {
  useWorkbench.setState({ firmwareId, version: null });
  useDialog.getState().show('firmware.workbench', { firmwareId, tab });
}

// ---------------------------------------------------------------------------------------------
// Small pieces
// ---------------------------------------------------------------------------------------------

const cx = (...p: Array<string | false | null | undefined>): string => p.filter(Boolean).join(' ');
const fmtBytes = (n: number | null | undefined): string => (n == null ? '—' : n >= 1048576 ? `${(n / 1048576).toFixed(2)} MiB` : n >= 1024 ? `${(n / 1024).toFixed(1)} KiB` : `${n} B`);
const hex = (n: number): string => '0x' + n.toString(16).toUpperCase().padStart(5, '0');

const AVAILABILITY: Record<string, { label: string; cls: string; title: string }> = {
  open: { label: 'open source', cls: 'fm-badge-ok', title: 'The listing links a public source repository.' },
  closed: { label: 'closed source', cls: 'fm-badge-danger', title: 'No source is published.' },
  unknown: { label: 'source unknown', cls: 'fm-badge-muted', title: 'The listing does not say whether source is available.' },
};
const STATUS: Record<string, { label: string; cls: string }> = {
  'not-downloaded': { label: 'not downloaded', cls: 'fm-badge-muted' },
  downloaded: { label: 'in library', cls: 'fm-badge-ok' },
  imported: { label: 'imported', cls: 'fm-badge-ok' },
  'link-only': { label: 'manual download', cls: 'fm-badge-warn' },
  unavailable: { label: 'no package known', cls: 'fm-badge-muted' },
  withdrawn: { label: 'withdrawn', cls: 'fm-badge-danger' },
};

/** What a local import is, from its tags (set by the importer from the file's content, not from its name). */
const LOCAL_TYPE: Array<[tag: string, label: string, title: string]> = [
  ['hardware-backup', 'hardware backup', 'A full flash dump of a device, imported as an authorised backup'],
  ['flash-image', 'flash image', 'A raw JieLi flash image'],
  ['package', 'package', 'An FM-1 update package (.fwsc)'],
  ['elf', 'ELF', 'An ELF executable'],
  ['raw-binary', 'raw binary', 'Binary data fBox does not recognise: stored and hashed, layout unknown'],
  ['archive', 'zip archive', 'An extracted zip archive'],
  ['git-checkout', 'git checkout', 'A source tree copied from a local git checkout'],
  ['source', 'source directory', 'A source tree copied from a local folder'],
];
export function localTypeOf(tags: readonly string[] | undefined): { label: string; title: string } | null {
  const hit = LOCAL_TYPE.find(([tag]) => tags?.includes(tag));
  return hit ? { label: hit[1], title: hit[2] } : null;
}

type BadgeFields = Pick<FirmwareSummary, 'kind' | 'sourceAvailability' | 'capability' | 'importStatus' | 'license' | 'flashChip' | 'beta'> & { source?: SourceId; tags?: readonly string[] };

export function FirmwareBadges({ fw }: { fw: BadgeFields }) {
  const av = AVAILABILITY[fw.sourceAvailability];
  const st = STATUS[fw.importStatus];
  const local = fw.source === 'local' ? localTypeOf(fw.tags) : null;
  return (
    <span className="hub-badges">
      {fw.kind === 'official' && <span className="fm-badge fm-badge-accent" data-badge="official">official</span>}
      {local && <span className="fm-badge fm-badge-accent" data-badge="type" title={local.title}>{local.label}</span>}
      {fw.tags?.includes('integrity-failed') && <span className="fm-badge fm-badge-danger" data-badge="integrity" title="The package fails its own CRC checks. It is kept for inspection only and is not a verified package.">integrity error</span>}
      <span className={cx('fm-badge', av.cls)} data-badge="availability" title={av.title}>{av.label}</span>
      <span className="fm-badge" data-badge="capability" title={CAPABILITY_INFO[fw.capability].summary}>{CAPABILITY_INFO[fw.capability].label}</span>
      <span className={cx('fm-badge hub-badge-clip', fw.license ? '' : 'fm-badge-warn')} data-badge="licence" title={fw.license ? `Licence as stated by the source: ${fw.license}` : 'The source states no licence'}><span className="fm-ellipsis">{fw.license ?? 'no licence stated'}</span></span>
      <span className={cx('fm-badge', st.cls)} data-badge="status">{st.label}</span>
      {fw.flashChip === 'old' && <span className="fm-badge fm-badge-danger" title="Never install on an FM-1 with the newer flash chip (JEDEC 0xB36014)">old flash chip only</span>}
      {fw.flashChip === 'any' && <span className="fm-badge fm-badge-muted">any flash chip</span>}
      {fw.beta && <span className="fm-badge fm-badge-warn">beta</span>}
    </span>
  );
}

function JobBar({ id }: { id: string }) {
  const job = useHub((s) => s.jobs[id]);
  useBridgeEvent('tool:progress', (p) => {
    const j = useHubUi.getState().jobs[id];
    if (j && p.callId === j.callId) setJob(id, { fraction: p.fraction, message: p.message ?? j.message });
  });
  if (!job) return null;
  return (
    <div className="hub-job" data-testid="hub-job">
      {job.error ? (
        <div className="fm-row hub-error" role="alert"><CircleAlert size={14} /><span className="fm-grow fm-selectable">{job.error}</span><button type="button" className="fm-btn fm-btn-sm" title="Hide this error" onClick={() => setJob(id, null)}>Dismiss</button></div>
      ) : (
        <div className="fm-row">
          <div className={cx('fm-progress fm-grow', job.done && 'fm-progress-ok')}><div className="fm-progress-bar" style={{ width: `${Math.round(job.fraction * 100)}%` }} /></div>
          <span className="fm-muted hub-job-text">{job.message}</span>
          {!job.done && <button type="button" className="fm-btn fm-btn-sm" title="Stop this download or fetch; a partial download is kept so it can resume" onClick={() => cancelJob(id)}>Cancel</button>}
        </div>
      )}
    </div>
  );
}

/** The firmware's picture: the maker's cached hero and logo when there are any, else the catalogue picture, else initials. */
function Shot({ id, name, small }: { id: string; name: string; small?: boolean }) {
  const shot = useHub((s) => s.shots[id]);
  const credit = useHub((s) => s.records[id]?.firmware.screenshots[0]?.credit);
  const fallback = shot && shot !== 'none'
    ? <img className={cx('hub-shot', small && 'hub-shot-small')} src={shot} alt={`${name} (picture by ${credit ?? 'its maker'})`} title={credit ? `Picture © ${credit}` : undefined} />
    : <div className={cx('hub-shot hub-shot-empty', small && 'hub-shot-small')} aria-hidden="true">{name.slice(0, 2).toUpperCase()}</div>;
  return <MediaThumb id={id} name={name} small={small} fallback={fallback} />;
}

// ---------------------------------------------------------------------------------------------
// Firmware Hub panel
// ---------------------------------------------------------------------------------------------

export function selectFirmware(id: string): void {
  if (useHubUi.getState().selectedId !== id) useHubUi.setState({ selectedId: id });
  void loadRecord(id).then(() => loadShot(id));
  // One selection fetches that firmware's maker imagery once (cached for a day; never under strict offline).
  if (!useHubMedia.getState().media[id] && !useHubMedia.getState().busy[id] && !useHubUi.getState().offline) void refreshMedia(id);
}

const sameList = (a: readonly string[] | undefined, b: readonly string[] | undefined): boolean => (a ?? []).join('\n') === (b ?? []).join('\n');

/**
 * "Flash to FM-1" (OP-18): opens the one-click flash dialog for this firmware (and version). Shown on every grid card,
 * list row, the details pane and the workbench header; not for documentation-only or withdrawn entries. It never
 * selects the card or opens the workbench (clicks and keys stop here).
 */
export function FlashButton({ fw, version, primary }: { fw: Pick<FirmwareSummary, 'id' | 'name' | 'capability' | 'importStatus'>; version?: string | null; primary?: boolean }) {
  if (fw.capability === 'docs-only' || fw.importStatus === 'withdrawn') return null;
  const available = canFlash();
  return (
    <button
      type="button" className={cx('fm-btn hub-flash-btn', primary ? 'fm-btn-primary' : 'fm-btn-sm')} data-testid="hub-flash" data-id={fw.id} disabled={!available}
      title={available ? `Flash ${fw.name}${version ? ` ${version}` : ''} to the connected FM-1: finds the device, downloads the package if needed and runs every safety check — then one click on Flash` : 'The device tools are not loaded in this build'}
      onClick={(e) => { e.stopPropagation(); openFlash({ id: fw.id, name: fw.name, version: version ?? null }); }}
      onDoubleClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}
    >
      <Zap size={12} /> Flash to FM-1
    </button>
  );
}

/** One catalogue row. Memoised on what it shows, so typing in the search box only touches rows that changed. */
const Card = memo(function Card({ fw, selected, view }: { fw: FirmwareSummary; selected: boolean; view: 'grid' | 'list' }) {
  return (
    <div
      role="option" aria-selected={selected} tabIndex={0} title={`${fw.name}: click to see details, double-click or Enter to open the Firmware Workbench`} data-id={fw.id} data-source={fw.source} data-availability={fw.sourceAvailability} data-status={fw.importStatus}
      className={cx(view === 'grid' ? 'hub-card' : 'fm-list-item hub-row', selected && 'is-selected')}
      onClick={() => selectFirmware(fw.id)} onDoubleClick={() => openWorkbench(fw.id)}
    >
      <Shot id={fw.id} name={fw.name} small={view === 'list'} />
      <div className="hub-card-body">
        <div className="hub-card-title"><span className="fm-ellipsis hub-card-name" title={fw.name}>{fw.name}</span><span className="fm-muted hub-version" title={fw.version ? `Version ${fw.version}` : 'The listing names no version'}>{fw.version ?? 'no version'}</span></div>
        <div className="fm-muted fm-ellipsis hub-card-by">{fw.author} · {SOURCE_LABEL[fw.source]}{fw.style.length ? ` · ${fw.style.join(', ')}` : ''}</div>
        {view === 'grid' && <div className="hub-card-desc">{fw.description}</div>}
        <FirmwareBadges fw={fw} />
        <div className="hub-card-actions"><FlashButton fw={fw} version={fw.version} /></div>
      </div>
    </div>
  );
}, (a, b) => a.selected === b.selected && a.view === b.view && (a.fw === b.fw || (
  a.fw.id === b.fw.id && a.fw.name === b.fw.name && a.fw.version === b.fw.version && a.fw.importStatus === b.fw.importStatus && a.fw.license === b.fw.license
  && a.fw.sourceAvailability === b.fw.sourceAvailability && a.fw.capability === b.fw.capability && a.fw.description === b.fw.description && a.fw.beta === b.fw.beta
  && a.fw.kind === b.fw.kind && a.fw.flashChip === b.fw.flashChip && a.fw.author === b.fw.author && sameList(a.fw.tags, b.fw.tags) && sameList(a.fw.style, b.fw.style)
)));

const VERIFIED_BY: Record<string, string> = {
  'hub-catalog': 'SHA-256 matches the one pinned by The Firmware Hub catalogue',
  'github-digest': 'SHA-256 matches the digest GitHub publishes for the release asset',
  'known-hash': 'SHA-256 matches the one the maker itself publishes for this build',
  'recorded-hash': 'SHA-256 matches the one fBox recorded when it examined this build during discovery. Nobody publishes a hash for it: this shows it is the same file, not that its maker vouches for it',
  'etag-md5': 'MD5 matches the storage ETag (weak) and the package passes its own CRCs',
  'local-file': 'User-provided file: its hash is recorded, there is nothing published to compare it against',
  unverified: 'Its source publishes no hash: recorded on first use only',
};

/**
 * How a package in the library was checked — never "verified" for a file nothing vouches for. A match with a hash
 * fBox recorded itself is shown as such, not as a verification. `origin` (where the hash came from) goes in the tooltip.
 */
export function VerifiedBadge({ by, origin }: { by: string; origin?: { source: string; at: string | null } | null }) {
  const weak = by === 'local-file' || by === 'unverified';
  const label = by === 'local-file' ? 'not verified (local file)' : by === 'unverified' ? 'not verified' : by === 'recorded-hash' ? 'matches fBox record' : `verified: ${by}`;
  const title = `${VERIFIED_BY[by] ?? by}${origin?.source ? ` — ${origin.source}${origin.at ? `, ${origin.at}` : ''}` : ''}`;
  return <span className={cx('fm-badge', weak ? 'fm-badge-warn' : by === 'recorded-hash' ? 'fm-badge-muted' : 'fm-badge-ok')} data-verified={by} title={title}>{label}</span>;
}

function Details({ id }: { id: string }) {
  const rec = useHub((s) => s.records[id]);
  const job = useHub((s) => s.jobs[id]);
  useEffect(() => { void loadRecord(id).then(() => loadShot(id)); }, [id]);
  if (!rec) return <div className="fm-empty">Loading…</div>;
  const fw = rec.firmware;
  const v = fw.versions[0];
  const inLibrary = fw.versions.filter((x) => x.package);
  const tree = fw.versions.find((x) => x.sourcePath);
  const busy = !!job && !job.done;
  const canDownload = !!v && v.route.kind !== 'none' && fw.importStatus !== 'withdrawn';
  const manual = v?.route.kind === 'none' && fw.source !== 'local' && !v.package
    ? v.route
    : !v && fw.linkOnly ? { reason: 'This firmware is not downloaded by fBox: get it from its maker\'s page, then import the file.', openUrl: fw.links.install ?? fw.links.site } : null;
  return (
    <div className="hub-details fm-col" data-testid="hub-details" data-id={id}>
      <div className="fm-row hub-details-head">
        <Shot id={id} name={fw.name} />
        <div className="fm-col fm-grow hub-details-id">
          <div className="hub-details-title">{fw.name}</div>
          <div className="fm-muted">{fw.author} · {SOURCE_LABEL[fw.source]} · {fw.listing}</div>
          <FirmwareBadges fw={{ ...fw, flashChip: fw.compatibility.flashChip, beta: !!v?.beta }} />
        </div>
      </div>
      <p className="hub-text">{fw.description || 'The listing gives no description.'}</p>
      {fw.notice && <p className="hub-text hub-warn" role="note">{fw.notice}</p>}
      <div className="fm-row hub-actions">
        <FlashButton fw={fw} version={v?.version ?? null} primary />
        <button type="button" className="fm-btn" data-testid="hub-open-workbench" title="Open the Firmware Workbench for this firmware: versions, package, documentation and the tabs other tools add" onClick={() => openWorkbench(id)}><Wrench size={14} /> Open workbench</button>
        {canDownload && <button type="button" className="fm-btn" data-testid="hub-download" disabled={busy} title={v.package ? 'Check the copy in the library against its hash again' : `Download ${v.version} from the maker's release and verify its hash before it is filed`} onClick={() => void downloadFirmware(id)}><Download size={14} /> {v.package ? 'Verify / re-use' : `Download ${v.version}`}</button>}
        <button type="button" className="fm-btn" title="Open the workbench on the Documentation tab" onClick={() => openWorkbench(id, 'hub.docs')}><BookOpen size={14} /> Documentation</button>
      </div>
      <JobBar id={id} />
      {manual && (
        <div className="hub-manual" data-testid="hub-manual">
          <strong>Manual download.</strong> {manual.reason}
          {manual.openUrl && <div className="fm-code hub-url">{manual.openUrl}</div>}
          {v?.expected.sha256 && <div className="fm-muted" title={v.expected.origin?.source ?? 'Where this hash came from is not recorded'}>{v.expected.origin && v.expected.origin.kind !== 'recorded' ? 'Published SHA-256' : 'SHA-256 fBox recorded (nobody publishes one)'}: <span className="fm-code hub-url">{v.expected.sha256}</span> — an imported file is checked against it.</div>}
        </div>
      )}
      <table className="fm-table hub-facts"><tbody>
        <tr><th>Version</th><td>{v ? `${v.version}${v.date ? ` · ${v.date}` : ''}${v.hubChecked ? ' · checked by the hub' : ''}` : 'none listed'}</td></tr>
        <tr><th>Package</th><td>{v?.package ? `${fmtBytes(v.package.size)} · ${v.package.identity ?? 'no identity'} · checked by ${v.package.verifiedBy}` : v?.expected.size ? `${fmtBytes(v.expected.size)} (not downloaded)` : 'not known'}</td></tr>
        <tr><th>In library</th><td data-testid="hub-details-library">{inLibrary.length
          ? inLibrary.map((x) => <div key={x.version} data-version={x.version}>{x.version} · {fmtBytes(x.package!.size)} · {x.package!.identity ?? 'no identity'} <VerifiedBadge by={x.package!.verifiedBy} origin={x.package!.hashOrigin} /></div>)
          : tree ? 'source tree only (no package)' : 'nothing yet'}</td></tr>
        <tr><th>Compatibility</th><td>{fw.compatibility.devices.join(', ') || 'device not stated'}{fw.compatibility.flashChip ? ` · flash chip: ${fw.compatibility.flashChip}` : ' · flash chip support not stated'}{fw.compatibility.loader ? ` · loader: ${fw.compatibility.loader}` : ''}</td></tr>
        <tr><th>Capability</th><td title={fw.capabilityNote}>{rec.capabilityInfo.label} — {rec.capabilityInfo.summary}</td></tr>
        <tr><th>Licence</th><td>{fw.license ?? 'not stated'}</td></tr>
        <tr><th>Source</th><td className="fm-code hub-url">{fw.links.source ?? (tree ? `in the library: ${tree.sourcePath}` : 'none published')}</td></tr>
      </tbody></table>
    </div>
  );
}

/** Change search text or filters: the list is re-queried at once and starts again at the first page. */
function applyQuery(patch: Partial<Pick<HubUiState, 'query' | 'filters'>>): void {
  useHubUi.setState({ ...patch, shown: HUB_PAGE });
  void runSearch();
}
const setFilter = (patch: Partial<HubFilters>): void => applyQuery({ filters: { ...useHubUi.getState().filters, ...patch } });

async function refreshSource(source: SourceId): Promise<void> {
  const r = await invokeTool<{ status: string; message: string }>('hub.refresh', { source });
  await loadSources();
  const offline = useHubUi.getState().offline;
  useHubUi.setState({
    notice: r.ok
      ? { tone: r.data.status === 'fetched' ? 'ok' : 'warn', text: r.data.message }
      : { tone: 'danger', text: offline ? `Refresh refused: strict offline mode is on, so fBox does not contact ${SOURCE_LABEL[source]}. The cached catalogue stays available. (${r.error.message})` : `${r.error.message}${r.error.hint ? ` — ${r.error.hint}` : ''}` },
  });
  await runSearch();
}

function SourceTabs() {
  const sources = useHub((s) => s.sources);
  const source = useHub((s) => s.filters.source);
  return (
    <div className="fm-tabs hub-sources" role="tablist" aria-label="Firmware sources">
      <button type="button" role="tab" data-source="all" aria-selected={source === 'all'} className={cx('fm-tab', source === 'all' && 'is-active')} title="Show firmware from every source and local imports" onClick={() => setFilter({ source: 'all' })}>All sources</button>
      {sources.map((src) => (
        <button type="button" role="tab" key={src.id} data-source={src.id} data-count={src.entries} aria-selected={source === src.id} className={cx('fm-tab', source === src.id && 'is-active')} title={src.rules} onClick={() => setFilter({ source: src.id })}>
          {src.label} <span className="fm-muted">{src.entries}</span>
        </button>
      ))}
    </div>
  );
}

function Toolbar() {
  const query = useHub((s) => s.query);
  const availability = useHub((s) => s.filters.sourceAvailability);
  const view = useHub((s) => s.view);
  const offline = useHub((s) => s.offline);
  const sources = useHub((s) => s.sources);
  const source = useHub((s) => s.filters.source);
  const current = sources.find((x) => x.id === source);
  return (
    <div className="fm-toolbar hub-toolbar">
      <div className="hub-search fm-grow"><Search size={14} /><input className="fm-input" type="search" placeholder="Search name, author, description, tags…" aria-label="Search firmware" title="Search by name, author, description or tag; results update as you type" value={query} onChange={(e) => applyQuery({ query: e.target.value })} /></div>
      <select className="fm-select" aria-label="Source availability" title="Show only firmware whose source is open, closed or not stated" value={availability} onChange={(e) => setFilter({ sourceAvailability: e.target.value as HubFilters['sourceAvailability'] })}>
        <option value="all">Any source availability</option><option value="open">Open source</option><option value="closed">Closed source</option><option value="unknown">Unknown</option>
      </select>
      <button type="button" className={cx('fm-btn fm-btn-icon', view === 'grid' && 'is-active')} title="Grid" aria-label="Grid view" aria-pressed={view === 'grid'} onClick={() => useHubUi.setState({ view: 'grid' })}><LayoutGrid size={14} /></button>
      <button type="button" className={cx('fm-btn fm-btn-icon', view === 'list' && 'is-active')} title="List" aria-label="List view" aria-pressed={view === 'list'} onClick={() => useHubUi.setState({ view: 'list' })}><List size={14} /></button>
      {current?.refreshable && (
        <button type="button" className="fm-btn" data-testid="hub-refresh" title={offline ? 'Strict offline mode is on: a refresh will be refused' : current.nextRefreshAllowedAt ? `Next read allowed ${new Date(current.nextRefreshAllowedAt).toLocaleString()} — the cached listing is shown until then` : current.rules} onClick={() => void refreshSource(current.id)}>
          <RefreshCw size={14} /> Refresh
        </button>
      )}
      <VisibleMediaButton offline={offline} />
    </div>
  );
}

function VisibleMediaButton({ offline }: { offline: boolean }) {
  const items = useHub((s) => s.results?.items);
  const ids = useMemo(() => (items ?? []).map((x) => x.id), [items]);
  return <MediaRefreshButton ids={ids} offline={offline} />;
}

function Chips() {
  const filters = useHub((s) => s.filters);
  const results = useHub((s) => s.results);
  const offline = useHub((s) => s.offline);
  const styles = useMemo(() => Object.entries(results?.facets.style ?? {}).sort((a, b) => b[1] - a[1]).slice(0, 10), [results]);
  return (
    <div className="fm-row hub-chips" aria-label="Filters">
      <button type="button" className={cx('hub-chip', filters.downloadedOnly && 'is-on')} data-chip="library" aria-pressed={filters.downloadedOnly} title="Show only firmware with a package or source tree in the local library" onClick={() => setFilter({ downloadedOnly: !filters.downloadedOnly })}>In library</button>
      <button type="button" className={cx('hub-chip', filters.stableOnly && 'is-on')} data-chip="stable" aria-pressed={filters.stableOnly} title="Hide versions marked beta or pre-release" onClick={() => setFilter({ stableOnly: !filters.stableOnly })}>Stable only</button>
      <button type="button" className={cx('hub-chip', filters.newChipOnly && 'is-on')} data-chip="newchip" aria-pressed={filters.newChipOnly} title="Hide packages marked for the old flash chip only" onClick={() => setFilter({ newChipOnly: !filters.newChipOnly })}>Safe for newer flash chip</button>
      {styles.map(([name, n]) => (
        <button type="button" key={name} className={cx('hub-chip', filters.style === name && 'is-on')} data-chip={`style:${name}`} aria-pressed={filters.style === name} title={`Show only firmware of the style "${name}" (${n} in the current list)`} onClick={() => setFilter({ style: filters.style === name ? null : name })}>{name} <span className="fm-muted">{n}</span></button>
      ))}
      <span className="fm-spacer" />
      {offline && <span className="fm-badge fm-badge-warn" data-testid="hub-offline" title="Strict offline mode is on: refresh, downloads and fetching documents are refused. Everything already cached stays usable."><WifiOff size={11} /> strict offline · cached data</span>}
      <span className="fm-muted" data-testid="hub-count">{results ? `${results.total} firmware${results.total === 1 ? '' : 's'}` : ''}{offline ? ' · offline: cached data' : ''}</span>
    </div>
  );
}

function NoticeBar() {
  const notice = useHub((s) => s.notice);
  if (!notice) return null;
  return (
    <div className={cx('hub-notice', `hub-notice-${notice.tone}`)} role={notice.tone === 'danger' ? 'alert' : 'status'} data-testid="hub-notice" data-tone={notice.tone}>
      <span className="fm-grow fm-selectable">{notice.text}</span>
      <button type="button" className="fm-btn fm-btn-ghost fm-btn-icon" aria-label="Dismiss" title="Hide this message" onClick={() => useHubUi.setState({ notice: null })}><X size={14} /></button>
    </div>
  );
}

function Results() {
  const results = useHub((s) => s.results);
  const view = useHub((s) => s.view);
  const selectedId = useHub((s) => s.selectedId);
  const error = useHub((s) => s.error);
  const noCatalogue = useHub((s) => s.sources.every((x) => !x.entries));
  const items = results?.items ?? [];
  // Arrow keys walk the list like a file browser; Enter opens the workbench, Space selects.
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    const option = (e.target as HTMLElement).closest<HTMLElement>('[role="option"]');
    const id = option?.dataset.id;
    if (!option || !id) return;
    if (e.key === 'Enter') { e.preventDefault(); openWorkbench(id); return; }
    if (e.key === ' ') { e.preventDefault(); selectFirmware(id); return; }
    const step = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = (step > 0 ? option.nextElementSibling : option.previousElementSibling) as HTMLElement | null;
    if (next?.getAttribute('role') !== 'option' || !next.dataset.id) return;
    selectFirmware(next.dataset.id);
    next.focus();
    next.scrollIntoView({ block: 'nearest' });
  };
  return (
    <div className={cx('hub-results', view === 'grid' ? 'hub-grid' : 'fm-list')} role="listbox" aria-label="Firmware" data-view={view} data-query={results?.query ?? ''} data-total={results?.total ?? ''} data-shown={items.length} onKeyDown={onKeyDown}>
      {error && <div className="fm-empty hub-error">{error}</div>}
      {!error && results?.items.length === 0 && (
        <div className="fm-empty">
          <div className="fm-empty-title">No firmware matches</div>
          <div className="fm-empty-text">{noCatalogue ? 'No catalogue has been loaded yet. Pick a source and press Refresh, or import a file.' : 'Clear a filter or change the search.'}</div>
        </div>
      )}
      {items.map((fw) => <Card key={fw.id} fw={fw} selected={fw.id === selectedId} view={view} />)}
      {results && items.length < results.total && (
        <div className="hub-more">
          <span className="fm-muted">Showing {items.length} of {results.total}.</span>
          <button type="button" className="fm-btn fm-btn-sm" data-testid="hub-more" title="Load the next rows of this list" onClick={() => { useHubUi.setState((s) => ({ shown: s.shown + 2 * HUB_PAGE })); void runSearch(); }}>Show more</button>
        </div>
      )}
    </div>
  );
}

/**
 * Import the path typed into the import field. The field is cleared after a successful import only if it still holds
 * that path: the notice appears before the list refresh that follows an import finishes, and a path typed meanwhile
 * for the next import must not be wiped (it was, which made a second typed import silently do nothing).
 */
export async function importTypedPath(authorizedBackup = false): Promise<boolean> {
  const sent = useHubUi.getState().importPath;
  if (!cleanPath(sent)) return false;
  const ok = await importLocal({ path: sent, authorizedBackup });
  if (ok && useHubUi.getState().importPath === sent) useHubUi.setState({ importPath: '' });
  return ok;
}

function ImportBar({ authorized, onAuthorized }: { authorized: boolean; onAuthorized: (v: boolean) => void }) {
  // The typed path lives in the shared store so a panel remount (dock layout restore, workspace switch) keeps it.
  const path = useHub((s) => s.importPath);
  const setPath = (v: string): void => useHubUi.setState({ importPath: v });
  const busy = useHub((s) => s.importing > 0);
  const go = (): void => { void importTypedPath(authorized); };
  return (
    <div className="fm-row hub-import">
      <Upload size={14} />
      <input className="fm-input fm-grow" placeholder="Import a local file or folder: .fwsc, zip, .bin, ELF, source directory, hardware backup — or drop a file here" aria-label="Path to import" title="Type or paste the path of a file or folder, then press Enter or Import; the type is detected from the content" value={path} onChange={(e) => setPath(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') go(); }} />
      <label className="fm-checkbox" title="Required for a full 1 MiB flash dump: it contains per-unit data"><input type="checkbox" checked={authorized} onChange={(e) => onAuthorized(e.target.checked)} /> backup of my own device</label>
      <button type="button" className="fm-btn" data-testid="hub-import" disabled={!cleanPath(path) || busy} title="Hash, identify and file the given path in the firmware library" onClick={go}>{busy ? 'Importing…' : 'Import'}</button>
    </div>
  );
}

function Footer() {
  const sources = useHub((s) => s.sources);
  const source = useHub((s) => s.filters.source);
  const current = sources.find((x) => x.id === source);
  const showHubCredit = source === 'all' || source === 'firmware-hub';
  return (
    <footer className="hub-footer fm-muted">
      {showHubCredit && <span>{HUB_ATTRIBUTION.text} · catalogue licensed {HUB_ATTRIBUTION.license} · {HUB_ATTRIBUTION.changes}</span>}
      {current && !showHubCredit && <span>{current.rules} {current.downloads}</span>}
      {(current ? [current] : sources).filter((x) => x.catalog?.origin === 'seed').map((x) => (
        <span key={x.id} className="hub-warn" data-seed={x.id}>{` ${x.label}: showing the snapshot bundled with fBox (${x.catalog?.fetchedAt?.slice(0, 10) ?? 'undated'}); refresh to read the live listing.`}</span>
      ))}
    </footer>
  );
}

export function FirmwareHubPanel() {
  const selectedId = useHub((s) => s.selectedId);
  const [authorized, setAuthorized] = useState(false);
  const [dragging, setDragging] = useState(false);
  const depth = useRef(0);
  const dialogOpen = useDialog((s) => !!s.open);

  useEffect(() => { void runSearch(); void loadMediaList(); }, []);
  // Strict offline can be switched in the title bar or in Settings: re-read it when a dialog closes and when the policy logs a change.
  useEffect(() => { if (!dialogOpen) void loadSources(); }, [dialogOpen]);
  useBridgeEvent('log', (line) => { if (line.scope === 'policy') void loadSources(); });

  const hasFiles = (e: DragEvent): boolean => Array.from(e.dataTransfer?.types ?? []).includes('Files');
  const onDrop = (e: DragEvent): void => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    depth.current = 0;
    setDragging(false);
    void importDropped(e.dataTransfer, authorized);
  };
  return (
    <div
      className={cx('hub-panel fm-col', dragging && 'is-dragging')} data-testid="hub-browser"
      onDragEnter={(e) => { if (hasFiles(e)) { e.preventDefault(); depth.current++; setDragging(true); } }}
      onDragOver={(e) => { if (hasFiles(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } }}
      onDragLeave={(e) => { if (hasFiles(e) && --depth.current <= 0) { depth.current = 0; setDragging(false); } }}
      onDrop={onDrop}
    >
      <SourceTabs />
      <Toolbar />
      <Chips />
      <NoticeBar />
      <div className="hub-main fm-grow">
        <Results />
        <aside className="hub-side" aria-label="Details">
          {selectedId ? <Details id={selectedId} /> : <div className="fm-empty"><div className="fm-empty-text">Select a firmware to see its details. Double-click opens the workbench.</div></div>}
        </aside>
      </div>
      <ImportBar authorized={authorized} onAuthorized={setAuthorized} />
      <Footer />
      {dragging && <div className="hub-drop" aria-hidden="true"><Upload size={20} /> Drop firmware files to import them into the library</div>}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Workbench tabs contributed by this package
// ---------------------------------------------------------------------------------------------

function useRecord(firmwareId: string): { firmware: FirmwareRecord; capabilityInfo: CapabilityInfo } | undefined {
  const rec = useHub((s) => s.records[firmwareId]);
  useEffect(() => { void loadRecord(firmwareId); }, [firmwareId]);
  return rec;
}

/**
 * Workbench tabs that deliver each capability in the running app. A package plugs a feature into the workbench by
 * registering a tab whose id matches: `twin.emulate` for Emulate; an id ending in `.modify`, `.patch` or `.source`
 * for Modify; an id starting with `composer.` or ending in `.compose` for Compose.
 */
export const FEATURE_TAB_MATCH: Record<'emulate' | 'modify' | 'compose', (tabId: string) => boolean> = {
  emulate: (id) => id === 'twin.emulate',
  modify: (id) => /\.(modify|patch|source)$/.test(id),
  compose: (id) => id.startsWith('composer.') || id.endsWith('.compose'),
};

/**
 * The workbench tab that delivers `feature`, or null when none is plugged in. With `fw`, only tabs that apply to that
 * firmware count (a tab's `appliesTo` may hide it, e.g. Emulate for a host tool), so the Overview never calls a feature
 * available that the workbench of this firmware does not show.
 */
export function featureTab(feature: keyof typeof FEATURE_TAB_MATCH, fw?: { capability?: string; kind?: string }): WorkbenchTab | null {
  return (fw ? workbenchTabsFor(fw) : listWorkbenchTabs()).find((t) => FEATURE_TAB_MATCH[feature](t.id)) ?? null;
}

const FEATURE_LABEL = { emulate: 'Emulate', modify: 'Modify', compose: 'Compose' } as const;

/**
 * One capability row of the Overview. It says what this kind of firmware allows and whether this build of fBox
 * actually offers it — a feature whose UI is not plugged in is never described as available.
 */
function FeatureRow({ feature, text, fw }: { feature: keyof typeof FEATURE_TAB_MATCH; text: string; fw: { capability?: string; kind?: string } }) {
  const tab = featureTab(feature, fw);
  const elsewhere = tab ? null : featureTab(feature);
  const missing = elsewhere
    ? `The "${elsewhere.title}" tab does not apply to this firmware, so this workbench does not show it.`
    : feature === 'emulate' ? 'The Twin emulator is not plugged into the app yet.' : feature === 'modify' ? 'No workbench tab edits, patches or rebuilds firmware yet.' : 'The composer is not plugged into the app yet.';
  return (
    <tr data-feature={feature} data-available={tab ? 'true' : 'false'}>
      <th>{FEATURE_LABEL[feature]}</th>
      <td>
        {tab
          ? <><span className="fm-badge fm-badge-ok" title={`Offered by the "${tab.title}" tab of this workbench`}>available: {tab.title} tab</span> {text}</>
          : <><span className="fm-badge fm-badge-warn" title={elsewhere ? `This build has a "${elsewhere.title}" tab, but it does not apply to this firmware` : 'No workbench tab for this is plugged into this build of fBox'}>not available in this build</span> <span className="fm-muted">{missing} What this kind of firmware would allow: {text}</span></>}
      </td>
    </tr>
  );
}

function OverviewTab({ firmwareId }: { firmwareId: string }) {
  const rec = useRecord(firmwareId);
  const offline = useHub((s) => s.offline);
  const [note, setNote] = useState<string | null>(null);
  if (!rec) return <div className="fm-empty">Loading…</div>;
  const fw = rec.firmware;
  const info = rec.capabilityInfo;
  const add = async (role: 'base' | 'donor'): Promise<void> => {
    try {
      await callTool('hub.addToProject', { id: firmwareId, role, version: useWorkbench.getState().version ?? undefined });
      setNote(`Referenced as ${role} in the open project.`);
    } catch (err) { setNote(message(err)); }
  };
  const links = Object.entries(fw.links).filter(([, u]) => !!u) as Array<[string, string]>;
  return (
    <div className="hub-tab fm-col">
      <ProductPage fw={fw} offline={offline} badges={<FirmwareBadges fw={{ ...fw, flashChip: fw.compatibility.flashChip, beta: !!fw.versions[0]?.beta }} />} />
      <div className="hub-facts-title" title="What fBox itself knows and checked about this firmware">fBox facts</div>
      <section className="fm-section"><div className="fm-section-title">About</div>
        <p className="hub-text">{fw.description || 'The listing gives no description.'}</p>
        <table className="fm-table hub-facts"><tbody>
          <tr><th>Author</th><td>{fw.author}</td></tr>
          <tr><th>Listed by</th><td>{SOURCE_LABEL[fw.source]} — {fw.listing}</td></tr>
          <tr><th>Style</th><td>{[...fw.style, ...fw.tags].join(', ') || 'not stated'}</td></tr>
          <tr><th>Built on</th><td>{fw.basedOn.join(', ') || 'not stated'}</td></tr>
          <tr><th>Compatibility</th><td>{fw.compatibility.devices.join(', ') || 'device not stated'} · flash chip: {fw.compatibility.flashChip ?? 'not stated'} · loader: {fw.compatibility.loader ?? 'not flagged'}{fw.compatibility.usbHid ? ` · USB HID: ${fw.compatibility.usbHid.keyboard || fw.compatibility.usbHid.mouse ? 'yes' : 'no'}` : ''}</td></tr>
          <tr><th>Last verified</th><td>{fw.lastVerifiedAt ?? 'never — nothing of this firmware is in the library'}</td></tr>
        </tbody></table>
      </section>
      <section className="fm-section"><div className="fm-section-title">Licence</div>
        <p className="hub-text"><strong>{fw.license ?? 'Not stated.'}</strong> {fw.licenseNote}</p>
        {fw.notice && <p className="hub-text hub-warn">{fw.notice}</p>}
      </section>
      <section className="fm-section"><div className="fm-section-title">Capability: {info.label}</div>
        <p className="hub-text">{info.summary}</p>
        <p className="hub-text fm-muted">{fw.capabilityNote}</p>
        <table className="fm-table hub-facts"><tbody>
          {(['emulate', 'modify', 'compose'] as const).map((f) => <FeatureRow key={f} feature={f} text={info[f]} fw={fw} />)}
        </tbody></table>
        <div className="fm-row hub-actions">
          <button type="button" className="fm-btn" title="Reference this firmware (the selected version) as the base of the open project" onClick={() => void add('base')}>Use as project base</button>
          <button type="button" className="fm-btn" title="Reference this firmware in the open project as a donor of components" onClick={() => void add('donor')}>Add as component donor</button>
          {note && <span className="fm-muted" role="status">{note}</span>}
        </div>
      </section>
      <section className="fm-section"><div className="fm-section-title">Provenance</div>
        <table className="fm-table hub-facts"><tbody>
          <tr><th>Origin</th><td className="fm-code">{fw.provenance.origin}</td></tr>
          <tr><th>Read from</th><td className="fm-code">{fw.provenance.url ?? '—'}</td></tr>
          <tr><th>As of</th><td>{fw.provenance.revision ?? '—'}</td></tr>
          <tr><th>Confidence</th><td><span className="fm-badge fm-badge-muted">{fw.provenance.confidence}</span> {fw.provenance.note}</td></tr>
          {links.map(([k, u]) => <tr key={k}><th>{k}</th><td className="fm-code hub-url">{u}</td></tr>)}
        </tbody></table>
        {fw.source === 'firmware-hub' && <p className="fm-muted hub-text">{HUB_ATTRIBUTION.text} ({HUB_ATTRIBUTION.license}). Texts and pictures belong to {fw.author}.</p>}
      </section>
    </div>
  );
}

interface VersionRow { version: string; date: string | null; tag: string | null; beta: boolean; hubChecked: boolean; pinned: boolean; downloadable: boolean; downloaded: boolean; sourcePinned: string | null; sourceImported: boolean; sha256: string | null; size: number | null; note: string | null; openUrl: string | null; changelog: string | null; identity?: string | null; verifiedBy?: string | null }

function VersionsTab({ firmwareId }: { firmwareId: string }) {
  const rec = useRecord(firmwareId);
  const selected = useWb((s) => s.version);
  const offline = useHub((s) => s.offline);
  const [data, setData] = useState<{ versions: VersionRow[]; stale: boolean; note: string | null; canLoadHistory?: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = async (refresh: boolean): Promise<void> => {
    type Reply = { versions: VersionRow[]; stale: boolean; note: string | null; historyLoadedAt: string | null; canLoadHistory: boolean };
    const r = await invokeTool<Reply>('hub.versions', { id: firmwareId });
    if (!r.ok) { setError(`${r.error.message}${r.error.hint ? ` — ${r.error.hint}` : ''}`); return; }
    let shown = r.data;
    const isOffline = useHubUi.getState().offline;
    // Opening the history is the one moment the maker's releases are read (one GitHub API request, then cached).
    if (shown.canLoadHistory && (refresh || shown.historyLoadedAt === null) && !isOffline) {
      const h = await invokeTool<Reply>('hub.loadHistory', { id: firmwareId });
      shown = h.ok ? h.data : { ...shown, stale: true, note: `${h.error.message}${h.error.hint ? ` — ${h.error.hint}` : ''}` };
    } else if (refresh && isOffline) {
      shown = { ...shown, stale: true, note: shown.canLoadHistory ? 'Strict offline mode is on: the release history was not read from the network. Showing what is known offline.' : 'Showing what is known offline; this firmware has no release history fBox can read.' };
    } else if (refresh && !shown.canLoadHistory) {
      shown = { ...shown, note: 'This firmware has no repository on record, so there is no release history to read; the list is what its source catalogue states.' };
    }
    setData(shown);
    setError(null);
  };
  useEffect(() => { void load(false); }, [firmwareId, rec?.firmware.lastVerifiedAt]); // eslint-disable-line react-hooks/exhaustive-deps
  const act = async (fn: () => Promise<unknown>): Promise<void> => { await fn(); await loadRecord(firmwareId, true); await load(false); };
  if (error) return <div className="fm-empty hub-error">{error}</div>;
  if (!data) return <div className="fm-empty">Loading release history…</div>;
  return (
    <div className="hub-tab fm-col" data-testid="hub-versions">
      <div className="fm-row hub-actions">
        <button type="button" className="fm-btn" data-testid="hub-reload-history" title={offline ? 'Strict offline mode is on: only versions known offline are shown' : undefined} onClick={() => void load(true)}><RefreshCw size={14} /> Reload history</button>
        {rec?.firmware.repo && <button type="button" className="fm-btn" title="Download the source of the selected version from its GitHub repository, pinned to the commit of its tag" onClick={() => void act(async () => { await runJob(firmwareId, 'hub.importGithub', { id: firmwareId, ref: data.versions.find((v) => v.version === selected)?.tag ?? undefined }, 'Fetching source…'); })}><FolderDown size={14} /> Import source at {selected ?? 'the listed version'}</button>}
        <span className={cx('fm-muted', data.stale && 'hub-warn')}>{data.note ?? ''}</span>
      </div>
      <JobBar id={firmwareId} />
      {data.versions.length === 0 ? <div className="fm-empty">The listing names no version.</div> : (
        <table className="fm-table hub-versions"><thead><tr><th>Version</th><th>Date</th><th>Identity</th><th>Checks</th><th>Package</th><th>Source</th><th /></tr></thead><tbody>
          {data.versions.map((v) => (
            <tr key={`${v.version}-${v.tag ?? ''}`} data-version={v.version} data-in-library={v.downloaded ? 'true' : 'false'} className={cx(selected === v.version && 'is-selected')}>
              <td><button type="button" className="fm-btn fm-btn-ghost fm-btn-sm" title="Work with this version" onClick={() => useWorkbench.getState().setVersion(v.version)}>{v.version}</button>{v.beta && <span className="fm-badge fm-badge-warn">beta</span>}{v.pinned && <span className="fm-badge fm-badge-accent">pinned</span>}</td>
              <td>{v.date ?? '—'}</td>
              <td className="fm-code">{v.identity ?? '—'}</td>
              <td>{v.hubChecked ? <span className="fm-badge fm-badge-ok">hub-checked</span> : <span className="fm-badge fm-badge-muted" title="Only the newest listed release is checked by the hub">not hub-checked</span>}</td>
              <td title={v.sha256 ?? undefined}>{v.downloaded ? <><span className="fm-badge fm-badge-ok"><Check size={11} /> in library</span> {v.verifiedBy && <VerifiedBadge by={v.verifiedBy} />} <span className="fm-muted">{fmtBytes(v.size)}</span></> : v.downloadable ? fmtBytes(v.size) : <span className="fm-muted hub-url" title={v.note ?? undefined}>manual: {v.openUrl ?? 'no location known'}</span>}</td>
              <td>{v.sourceImported ? <span className="fm-badge fm-badge-ok">imported</span> : null} <span className="fm-code">{v.sourcePinned ? v.sourcePinned.slice(0, 12) : 'not pinned'}</span></td>
              <td className="hub-cell-actions">
                {v.downloadable && !v.downloaded && <button type="button" className="fm-btn fm-btn-sm" title={`Download ${v.version} and verify its hash`} onClick={() => void act(() => downloadFirmware(firmwareId, v.version))}><Download size={12} /> Download</button>}
                <button type="button" className="fm-btn fm-btn-sm" title={v.pinned ? 'Unpin' : 'Pin this version'} onClick={() => void act(() => invokeTool('hub.pin', { id: firmwareId, version: v.version, pinned: !v.pinned }))}><Pin size={12} /></button>
              </td>
            </tr>
          ))}
        </tbody></table>
      )}
    </div>
  );
}

interface Inspect extends FwscSummary {
  sha256: string;
  header: { crcOk: boolean; listCrcOk: boolean; entryCount: number; unknown_0x0A: number; unknown_0x0C: number };
  entries: Array<{ name: string; type: number; offset: number; fileOffset: number; length: number; storedLength: number; crc: number; crcOk: boolean; encrypted: boolean }>;
  flashPhysicalBytes: { value: number | null; confidence: string };
  /** appliesToPackage: false for a guard of another firmware family's layout, null when the layout is unknown. */
  protectedRegions: Array<{ name: string; start: number; end: number; confidence: string; appliesToPackage?: boolean | null }>;
  unknownFields: string[];
  hex?: { target: string; size: number; rows: Array<{ offset: number; hex: string; ascii: string }> };
}

const REGION_TONE: Record<string, string> = { 'boot head': 'boot', 'app area': 'app', VM: 'vm', BTIF: 'bt', USR: 'user', USER: 'user', key_mac: 'key', PRCT: 'skip' };

/** The 1 MiB flash drawn to scale: what the package writes, what its directory declares, and what must not be touched. */
export function FlashMap({ data }: { data: Inspect }) {
  const total = data.flashPhysicalBytes.value ?? Math.max(data.flash.size, ...data.flash.regions.map((r) => r.end));
  const pct = (n: number): string => `${Math.max(0, Math.min(100, (n / total) * 100)).toFixed(3)}%`;
  const regions = data.flash.regions.filter((r) => REGION_TONE[r.name] !== 'skip' && r.end > r.start && r.end <= total);
  // Guards of another firmware family's layout (e.g. FM1 Open's BTIF on a stock package) protect nothing here.
  const prot = data.protectedRegions.filter((p) => p.end <= total && p.appliesToPackage !== false);
  const otherLayout = data.protectedRegions.filter((p) => p.end <= total && p.appliesToPackage === false);
  const guards = (start: number, end: number): string[] => prot.filter((p) => p.start < end && p.end > start).map((p) => p.name);
  return (
    <div className="hub-flash" role="img" data-testid="hub-flash" data-total={total} aria-label={`Flash layout, ${fmtBytes(total)} total, package image ${fmtBytes(data.flash.size)}`}>
      <div className="hub-flash-bar">
        {regions.map((r) => <div key={`${r.name}-${r.start}`} data-region={r.name} data-start={r.start} data-end={r.end} className={cx('hub-flash-seg', `hub-seg-${REGION_TONE[r.name] ?? 'other'}`, r.outsideImage && 'is-outside')} style={{ left: pct(r.start), width: pct(r.end - r.start) }} title={`${r.name}: ${hex(r.start)}–${hex(r.end)} (${fmtBytes(r.end - r.start)})${r.outsideImage ? ' — declared, not carried in the package' : ''}`}><span>{r.name}</span></div>)}
        {data.flash.appImage && <div className="hub-flash-seg hub-seg-code" data-region="app.bin" style={{ left: pct(data.flash.appImage.start), width: pct(data.flash.appImage.length) }} title={`app.bin: ${hex(data.flash.appImage.start)}, ${fmtBytes(data.flash.appImage.length)}`}><span>app.bin</span></div>}
        {prot.map((p) => <div key={`p-${p.name}-${p.start}`} data-protected={p.name} data-start={p.start} data-end={p.end} className="hub-flash-protected" style={{ left: pct(p.start), width: pct(p.end - p.start) }} title={`Protected: ${p.name} (${hex(p.start)}–${hex(p.end)}, ${p.confidence})`} />)}
        <div className="hub-flash-end" style={{ left: pct(data.flash.size) }} title={`End of the packaged image: ${hex(data.flash.size)}`} />
      </div>
      <div className="hub-flash-scale fm-muted"><span>0x00000</span><span>image end {hex(data.flash.size)}</span><span>{hex(total)}{data.flashPhysicalBytes.value === null ? ' (flash size unknown)' : ''}</span></div>
      <div className="fm-muted hub-text">Hatched = protected regions from the hardware profile that apply to this package's layout{prot.some((p) => p.appliesToPackage === null) ? ' (layout not recognised: every layout\'s guards are shown)' : ''}. Faded = declared by the image's directory but not carried in the package.</div>
      <table className="fm-table hub-regions"><thead><tr><th>Region</th><th>Start</th><th>End</th><th>Size</th><th>Carried in package</th><th>Protection</th></tr></thead><tbody>
        {regions.map((r) => {
          const g = guards(r.start, r.end);
          return (
            <tr key={`${r.name}-${r.start}`} data-region-row={r.name}>
              <td><span className={cx('hub-swatch', `hub-seg-${REGION_TONE[r.name] ?? 'other'}`)} />{r.name}</td><td className="fm-code">{hex(r.start)}</td><td className="fm-code">{hex(r.end)}</td><td>{fmtBytes(r.end - r.start)}</td>
              <td>{r.outsideImage ? <span className="fm-muted">no — declared only</span> : 'yes'}</td>
              <td>{g.length ? <span className="fm-badge fm-badge-danger" title="The hardware profile marks this range as protected: a writer must leave it alone">protected: {g.join(', ')}</span> : <span className="fm-muted">—</span>}</td>
            </tr>
          );
        })}
        {prot.filter((p) => !regions.some((r) => r.start === p.start && r.end === p.end)).map((p) => (
          <tr key={`pr-${p.name}-${p.start}`} data-protected-row={p.name}>
            <td><span className="hub-swatch hub-swatch-protected" />{p.name} <span className="fm-muted">(hardware profile)</span></td><td className="fm-code">{hex(p.start)}</td><td className="fm-code">{hex(p.end)}</td><td>{fmtBytes(p.end - p.start)}</td>
            <td>{p.end <= data.flash.size ? 'yes' : p.start >= data.flash.size ? <span className="fm-muted">no</span> : 'partly'}</td>
            <td><span className="fm-badge fm-badge-danger">protected</span> <span className="fm-badge fm-badge-muted">{p.confidence}</span></td>
          </tr>
        ))}
        {otherLayout.map((p) => (
          <tr key={`ol-${p.name}-${p.start}`} data-other-layout-row={p.name} className="hub-row-muted">
            <td>{p.name} <span className="fm-muted">(hardware profile)</span></td><td className="fm-code">{hex(p.start)}</td><td className="fm-code">{hex(p.end)}</td><td>{fmtBytes(p.end - p.start)}</td>
            <td><span className="fm-muted">—</span></td>
            <td><span className="fm-badge fm-badge-muted" title="This guard belongs to another firmware family's flash layout: this package's directory declares no region at this address, so it does not apply here">other layout — does not apply</span></td>
          </tr>
        ))}
      </tbody></table>
    </div>
  );
}

interface HexData { target: string; size: number; rows: Array<{ offset: number; hex: string; ascii: string }> }
interface RawFile { label: string; sha256: string; size: number; type: string; detail: string; hex: HexData }

/** One page of bytes with paging and a hex offset field. The page is fetched by a tool; nothing is held in the window. */
export function HexPager({ hexData, offset, onOffset, children }: { hexData: HexData | undefined; offset: number; onOffset: (o: number) => void; children?: ReactNode }) {
  const size = hexData?.size ?? 0;
  return (
    <>
      <div className="fm-row hub-actions">
        {children}
        <button type="button" className="fm-btn fm-btn-sm" aria-label="Previous bytes" title="Show the previous 256 bytes" disabled={offset === 0} onClick={() => onOffset(Math.max(0, offset - 256))}>◀</button>
        <input className="fm-input hub-offset" aria-label="Offset (hex)" title="Type a hexadecimal offset and press Enter to jump there" key={offset} defaultValue={offset.toString(16)} onKeyDown={(e) => { if (e.key === 'Enter') { const v = parseInt((e.target as HTMLInputElement).value, 16); if (Number.isFinite(v) && v >= 0) onOffset(Math.min(v - (v % 16), Math.max(0, size - 1 - ((size - 1) % 16)))); } }} />
        <button type="button" className="fm-btn fm-btn-sm" aria-label="Next bytes" title="Show the next 256 bytes" disabled={!hexData || offset + 256 >= size} onClick={() => onOffset(offset + 256)}>▶</button>
        <span className="fm-muted">{hexData ? `${fmtBytes(size)} total` : ''}</span>
      </div>
      <pre className="fm-code hub-hex" data-testid="hub-hex" data-offset={offset} data-target={hexData?.target ?? ''}>{(hexData?.rows ?? []).map((r) => `${r.offset.toString(16).padStart(6, '0')}  ${r.hex.padEnd(47)}  ${r.ascii}`).join('\n') || 'No bytes at this offset.'}</pre>
    </>
  );
}

function PackageTab({ firmwareId }: { firmwareId: string }) {
  const version = useWb((s) => s.version);
  const rec = useRecord(firmwareId);
  const [data, setData] = useState<Inspect | null>(null);
  const [raw, setRaw] = useState<RawFile | null>(null);
  const [error, setError] = useState<{ code: string; text: string; downloadable: boolean } | null>(null);
  const [target, setTarget] = useState('flash');
  const [offset, setOffset] = useState(0);
  const [extracted, setExtracted] = useState<string | null>(null);
  const downloadedKey = rec?.firmware.versions.map((v) => v.package?.sha256 ?? '').join(',');
  useEffect(() => {
    let alive = true;
    void (async () => {
      const r = await invokeTool<Inspect>('hub.inspectPackage', { id: firmwareId, version: version ?? undefined, hex: { target, offset, length: 256 } });
      if (!alive) return;
      if (r.ok) { setData(r.data); setRaw(null); setError(null); return; }
      const text = `${r.error.message}${r.error.hint ? ` — ${r.error.hint}` : ''}`;
      if (r.error.code === 'invalid_package') {
        // In the library, but not a package (raw binary, flash image, ELF): show what it is and its bytes, interpret nothing.
        const h = await invokeTool<RawFile>('hub.hexPreview', { id: firmwareId, version: version ?? undefined, offset, length: 256 });
        if (!alive) return;
        if (h.ok) { setRaw(h.data); setData(null); setError(null); return; }
      }
      setData(null); setRaw(null);
      setError({ code: r.error.code, text, downloadable: (r.error.details as { downloadable?: boolean } | undefined)?.downloadable === true });
    })();
    return () => { alive = false; };
  }, [firmwareId, version, target, offset, downloadedKey]);
  if (error) {
    return (
      <div className="fm-empty" data-testid="hub-package-empty" data-code={error.code}>
        <div className="fm-empty-title">{error.code === 'not_downloaded' ? 'No package in the library' : 'Package cannot be shown'}</div>
        <div className="fm-empty-text">{error.text}</div>
        {error.code === 'not_downloaded' && error.downloadable && <div className="fm-empty-actions"><button type="button" className="fm-btn fm-btn-primary" title="Download this version and verify its hash" onClick={() => void downloadFirmware(firmwareId, version)}><Download size={14} /> Download</button></div>}
        <JobBar id={firmwareId} />
      </div>
    );
  }
  if (raw) {
    return (
      <div className="hub-tab fm-col" data-testid="hub-rawfile" data-type={raw.type}>
        <div className="fm-row hub-actions">
          <span className="hub-details-title">{raw.label}</span>
          <span className="fm-badge fm-badge-warn">not a .fwsc package</span>
          <span className="fm-muted">{raw.detail} · {fmtBytes(raw.size)} · sha256 <span className="fm-code">{raw.sha256.slice(0, 16)}…</span></span>
        </div>
        <p className="hub-text fm-muted">fBox recognises no container in this file, so it shows the bytes as stored and assumes nothing about entries, layout or protected regions.</p>
        <section className="fm-section"><div className="fm-section-title">Hex preview</div>
          <HexPager hexData={raw.hex} offset={offset} onOffset={setOffset} />
        </section>
      </div>
    );
  }
  if (!data) return <div className="fm-empty">Parsing package…</div>;
  return <PackageView data={data} target={target} offset={offset} extracted={extracted} onTarget={(t) => { setTarget(t); setOffset(0); }} onOffset={setOffset}
    onExtract={() => void invokeTool<{ directory: string }>('hub.extractPackage', { id: firmwareId, version: version ?? undefined }).then((r) => setExtracted(r.ok ? r.data.directory : r.error.message))} />;
}

export function PackageView({ data, target, offset, extracted, onTarget, onOffset, onExtract }: { data: Inspect; target: string; offset: number; extracted: string | null; onTarget: (t: string) => void; onOffset: (o: number) => void; onExtract: () => void }) {
  return (
    <div className="hub-tab fm-col" data-testid="hub-package" data-identity={data.identity} data-crc={data.allCrcOk ? 'ok' : 'bad'}>
      <div className="fm-row hub-actions">
        <span className="hub-details-title" data-testid="hub-package-identity">{data.identity || '(no identity)'}</span>
        <span className={cx('fm-badge', data.allCrcOk ? 'fm-badge-ok' : 'fm-badge-danger')}>{data.allCrcOk ? 'all CRCs OK' : 'CRC mismatch'}</span>
        <span className="fm-badge">chip {data.chip}</span>
        <span className="fm-muted">{fmtBytes(data.size)} · sha256 <span className="fm-code" title={data.sha256}>{data.sha256.slice(0, 16)}…</span></span>
        <span className="fm-spacer" />
        <button type="button" className="fm-btn" title="Write the deciphered flash.bin and ota.bin of this package into the library's extraction folder" onClick={onExtract}><PackageOpen size={14} /> Extract flash.bin / ota.bin</button>
      </div>
      {extracted && <div className="fm-code hub-url" role="status">{extracted}</div>}
      {!data.allCrcOk && <div className="hub-notice hub-notice-danger" role="alert" data-testid="hub-package-integrity">Integrity error: this package fails its own checks. A device updater would refuse it; it is shown for inspection only and is not a verified package.</div>}
      {data.warnings.length > 0 && <ul className="hub-warnlist">{data.warnings.map((w) => <li key={w}>{w}</li>)}</ul>}
      <section className="fm-section"><div className="fm-section-title">Entries</div>
        <table className="fm-table hub-entries"><thead><tr><th>Name</th><th>Type</th><th>Offset in file</th><th>Size</th><th>Stored</th><th>CRC-16</th></tr></thead><tbody>
          {data.entries.map((e) => (
            <tr key={`${e.name}-${e.offset}`} data-entry={e.name} data-crc={e.crcOk ? 'ok' : 'bad'}><td>{e.name}{e.encrypted && <span className="fm-badge fm-badge-muted" title="Stored ciphered with the chip key; the CRC covers the plaintext">ciphered</span>}</td><td>{e.type}{e.type === 0 ? ' (flash image)' : e.type === 100 ? ' (update loader)' : ''}</td><td className="fm-code">{hex(e.fileOffset)}</td><td>{fmtBytes(e.length)}</td><td>{fmtBytes(e.storedLength)}</td>
              <td><span className={cx('fm-badge', e.crcOk ? 'fm-badge-ok' : 'fm-badge-danger')}>{e.crcOk ? 'ok' : 'BAD'}</span> <span className="fm-code">{e.crc.toString(16).padStart(4, '0')}</span></td></tr>
          ))}
        </tbody></table>
      </section>
      <section className="fm-section"><div className="fm-section-title">Flash layout</div>
        {data.flash.recognized ? (
          <>
            <FlashMap data={data} />
            <table className="fm-table hub-facts"><tbody>
              <tr><th>Entry point</th><td className="fm-code">{data.flash.entry ?? 'unknown'}</td></tr>
              <tr><th>App-area key</th><td><span className="fm-code">{data.flash.chipKey ?? 'not found'}</span> (public obfuscation key read from isd_config.ini, not a secret)</td></tr>
              <tr><th>uboot.boot</th><td>{data.flash.ubootStored ?? 'not present'}</td></tr>
              <tr><th>Files</th><td>{data.flash.files.map((f) => `${f.name} @${hex(f.start)} ${fmtBytes(f.length)} ${f.crcOk === false ? '(CRC BAD)' : f.crcOk ? '(ok)' : ''}`).join(' · ')}</td></tr>
            </tbody></table>
          </>
        ) : <div className="fm-empty-text">The flash image does not start with a valid JieLi flash header, so its layout is not known. Nothing is assumed.</div>}
      </section>
      <section className="fm-section"><div className="fm-section-title">Hex preview</div>
        <HexPager hexData={data.hex} offset={offset} onOffset={onOffset}>
          <select className="fm-select" aria-label="Bytes to show" title="Which bytes the hex view shows: the flash image (deciphered or as stored), the update loader, or the package file" value={target} onChange={(e) => onTarget(e.target.value)}>
            <option value="flash">flash.bin (deciphered)</option><option value="flashRaw">flash.bin (as stored)</option><option value="ota">ota.bin</option><option value="file">package file</option>
          </select>
          {data.flash.appImage && target.startsWith('flash') && <button type="button" className="fm-btn fm-btn-sm" title="Jump to the start of the application image" onClick={() => onOffset(data.flash.appImage!.start - (data.flash.appImage!.start % 16))}>app.bin</button>}
        </HexPager>
      </section>
      <div className="fm-muted hub-text">Not documented by the format references, carried verbatim: {data.unknownFields.join(', ')}.</div>
    </div>
  );
}

/** Render parsed Markdown blocks as React text nodes (never HTML). */
export function MarkdownView({ blocks, highlight }: { blocks: readonly MdBlock[]; highlight?: string }) {
  const needle = highlight?.trim().toLowerCase() ?? '';
  const mark = (text: string): ReactNode => {
    if (!needle) return text;
    const out: ReactNode[] = [];
    let i = 0;
    const low = text.toLowerCase();
    for (let at = low.indexOf(needle); at >= 0; at = low.indexOf(needle, i)) {
      out.push(text.slice(i, at), <mark key={at}>{text.slice(at, at + needle.length)}</mark>);
      i = at + needle.length;
    }
    out.push(text.slice(i));
    return out;
  };
  return (
    <div className="hub-md">
      {blocks.map((b, i) => {
        switch (b.type) {
          case 'heading': { const H = `h${Math.min(6, b.level + 1)}` as 'h2'; return <H key={i} id={`hub-doc-${b.anchor}`}>{mark(b.text)}</H>; }
          case 'para': return <p key={i}>{mark(b.text)}</p>;
          case 'quote': return <blockquote key={i}>{mark(b.text)}</blockquote>;
          case 'code': return <pre key={i} className="fm-code">{b.text}</pre>;
          case 'rule': return <hr key={i} />;
          case 'list': { const L = b.ordered ? 'ol' : 'ul'; return <L key={i}>{b.items.map((it, k) => <li key={k}>{mark(it)}</li>)}</L>; }
          case 'table': return <table key={i} className="fm-table"><thead><tr>{b.header.map((h, k) => <th key={k}>{mark(h)}</th>)}</tr></thead><tbody>{b.rows.map((r, k) => <tr key={k}>{r.map((c, j) => <td key={j}>{mark(c)}</td>)}</tr>)}</tbody></table>;
        }
      })}
    </div>
  );
}

interface DocRow { id: string; title: string; kind: string; format: string; size: number | null; stored: boolean; url: string | null; origin: string; revision: string | null }
interface DocRead { title: string; format: string; text: string | null; url?: string; path?: string; note?: string; truncated?: boolean; totalChars?: number; outline?: OutlineItem[]; provenance: { origin: string; url?: string; revision?: string; license?: string } }
type Compare = DocsComparison & { a: { id: string; name: string; documents: string[] }; b: { id: string; name: string; documents: string[] }; note: string };

export function CompareView({ cmp }: { cmp: Compare }) {
  return (
    <div className="hub-compare fm-col">
      <div className="fm-muted hub-text">{cmp.a.name} ({cmp.a.documents.length} documents) vs {cmp.b.name} ({cmp.b.documents.length} documents): {cmp.summary.same} sections identical, {cmp.summary.changed} changed, {cmp.summary.onlyA} only in {cmp.a.name}, {cmp.summary.onlyB} only in {cmp.b.name}. {cmp.note}</div>
      {cmp.tables.map((t) => (
        <table key={t.key} className="fm-table hub-compare-table"><caption>{t.heading}</caption><thead><tr><th>Item</th><th>{cmp.a.name}</th><th>{cmp.b.name}</th></tr></thead><tbody>
          {t.rows.map((r) => <tr key={r.item} className={`hub-diff-${r.status}`}><th>{r.item}</th><td>{r.a ?? '—'}</td><td>{r.b ?? '—'}</td></tr>)}
        </tbody></table>
      ))}
      <table className="fm-table"><thead><tr><th>Section</th><th>Status</th><th>{cmp.a.name}</th><th>{cmp.b.name}</th></tr></thead><tbody>
        {cmp.sections.map((s) => (
          <tr key={s.key} className={`hub-diff-${s.status}`}><td>{s.title}{s.diff.length > 0 && <details><summary>{s.removed} removed, {s.added} added</summary><pre className="fm-code hub-difflines">{s.diff.map((l) => `${l.op} ${l.text}`).join('\n')}{s.truncated ? '\n…' : ''}</pre></details>}</td>
            <td><span className={cx('fm-badge', s.status === 'same' ? 'fm-badge-ok' : s.status === 'changed' ? 'fm-badge-warn' : 'fm-badge-muted')}>{s.status}</span></td><td>{s.a ? `${s.a.doc} · ${s.a.lines} lines` : '—'}</td><td>{s.b ? `${s.b.doc} · ${s.b.lines} lines` : '—'}</td></tr>
        ))}
      </tbody></table>
    </div>
  );
}

/** Load a firmware's stored document tree, fetch public chapters and expose failures and paginated study text. */
function DocsTab({ firmwareId }: { firmwareId: string }) {
  const [docs, setDocs] = useState<DocRow[] | null>(null);
  const [docId, setDocId] = useState<string | null>(null);
  const [doc, setDoc] = useState<DocRead | null>(null);
  const [find, setFind] = useState('');
  const [note, setNote] = useState<DocsNote | null>(null);
  const [other, setOther] = useState('');
  const [matches, setMatches] = useState<FirmwareSummary[]>([]);
  const [cmp, setCmp] = useState<Compare | null>(null);
  const [collection,setCollection]=useState<DocumentTree|null>(null);
  const [manualUrl,setManualUrl]=useState(''),[busy,setBusy]=useState(false),[revision,setRevision]=useState(0);
  const [treeQuery,setTreeQuery]=useState(''),[treeMatches,setTreeMatches]=useState<Array<{id:string;title:string;snippet:string}>>([]);
  /** Refresh cached documents and their discovery report after collection or export. */
  const list = async (): Promise<void> => {
    const r = await invokeTool<{ docs: DocRow[];collection:DocumentTree|null }>('hub.docs.list', { id: firmwareId });
    if (r.ok) { setDocs(r.data.docs);setCollection(r.data.collection);setRevision(n=>n+1); setDocId((cur) => cur ?? r.data.docs.find((d) => d.kind === 'readme' && d.stored)?.id ?? r.data.docs[0]?.id ?? null); } else setNote({ tone: 'danger', text: r.error.message });
  };
  useEffect(() => { setDocs(null); setDocId(null); setCmp(null); void list(); }, [firmwareId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!docId) { setDoc(null); return; }
    let alive = true;
    void invokeTool<DocRead>('hub.docs.read', { id: firmwareId, docId, maxChars: 200000 }).then((r) => { if (alive) { if (r.ok) setDoc(r.data); else { setDoc(null); setNote({ tone: 'danger', text: r.error.message }); } } });
    return () => { alive = false; };
  }, [firmwareId, docId, revision]);
  useEffect(()=>{let alive=true;const timer=setTimeout(()=>{if(!treeQuery.trim()){setTreeMatches([]);return;}void invokeTool<{matches:Array<{id:string;title:string;snippet:string}>}>('hub.docs.search',{id:firmwareId,query:treeQuery}).then(r=>{if(alive&&r.ok)setTreeMatches(r.data.matches);});},250);return()=>{alive=false;clearTimeout(timer);};},[firmwareId,treeQuery,revision]);
  useEffect(() => {
    if (other.trim().length < 2) { setMatches([]); return; }
    let alive = true;
    void invokeTool<{ items: FirmwareSummary[] }>('hub.search', { query: other, limit: 8 }).then((r) => { if (alive && r.ok) setMatches(r.data.items.filter((i) => i.id !== firmwareId)); });
    return () => { alive = false; };
  }, [other, firmwareId]);
  const blocks = useMemo(() => (doc?.text ? parseMarkdown(doc.text) : []), [doc]);
  const hits = useMemo(() => (find.trim() && doc?.text ? doc.text.toLowerCase().split(find.trim().toLowerCase()).length - 1 : 0), [find, doc]);
  const run = async (tool: string, input: unknown, ok: (d: any) => string): Promise<void> => {
    const r = await invokeTool<any>(tool, input);
    setNote(r.ok ? { tone: 'ok', text: ok(r.data) } : { tone: 'danger', text: `${r.error.message}${r.error.hint ? ` — ${r.error.hint}` : ''}` });
    if (r.ok) await list();
  };
  return <><div className="fm-toolbar"><input className="fm-input" aria-label="Additional manual URL" title="Supply a public manual URL when the catalogue has no documentation link. Its reachable chapters will be collected." placeholder="Additional manual URL (optional)" value={manualUrl} onChange={e=>setManualUrl(e.target.value)}/><input className="fm-input" aria-label="Search document tree" title="Search the full stored text of every readable document, including chapters not currently open. PDF/DOCX attachments are listed for external reading." placeholder="Search all documents" value={treeQuery} onChange={e=>setTreeQuery(e.target.value)}/><button className="fm-btn" disabled={!doc?.text||busy} title="Save a reusable visual style from this cached document. Select a passage first to capture that section's structure. Open Documentation styles to preview, edit, apply or export it." onClick={()=>void run('docs.style.capture',{firmwareId,docId,selection:window.getSelection()?.toString().trim()||undefined},d=>`Saved ${d.name}. Open Help → Documentation styles to preview and reuse it.`)}>Save this style</button></div>
    {!!treeQuery&&<div role="status">{treeMatches.length} matching documents{treeMatches.map(m=><button className="fm-btn" key={m.id} title={m.snippet} onClick={()=>{setDocId(m.id);setFind(treeQuery);}}>{m.title}</button>)}</div>}
    <DocsView docs={docs} docId={docId} doc={doc} blocks={blocks} find={find} hits={hits} note={note} other={other} matches={matches} cmp={cmp} collection={collection} busy={busy}
    onDoc={(id) => { setDocId(id); setCmp(null); }} onFind={setFind} onOther={setOther}
    onCollect={()=>void(async()=>{setBusy(true);setNote({tone:'warn',text:'Discovering and fetching the public document tree…'});try{const r=await invokeTool<any>('hub.docs.collect',{id:firmwareId,urls:manualUrl.trim()?[manualUrl.trim()]:undefined});if(r.ok){setNote({tone:r.data.collection.complete?'ok':'warn',text:`Stored ${r.data.stored.length} documents. ${r.data.collection.complete?'Discovered public tree collected.':'Collection incomplete; see the tree for unavailable pages and limits.'}`});await list();}else setNote({tone:'danger',text:r.error.message});}finally{setBusy(false);}})()}
    onLoadMore={()=>void(async()=>{if(!docId||!doc?.text)return;const r=await invokeTool<DocRead>('hub.docs.read',{id:firmwareId,docId,offset:doc.text.length,maxChars:200000});if(r.ok)setDoc({...r.data,text:doc.text+r.data.text});})()}
    onExport={(format) => void run('hub.docs.export', { id: firmwareId, format }, (d) => `Exported ${d.documents} document(s) to ${d.path} in the project.`)}
    onCompare={(id) => void invokeTool<Compare>('hub.docs.compare', { a: firmwareId, b: id }).then((r) => { if (r.ok) { setCmp(r.data); setMatches([]); } else setNote({ tone: 'danger', text: r.error.message }); })}
    onCloseCompare={() => setCmp(null)} /></>;
}

/** A message under the Documentation toolbar; a plain string is shown as a warning. */
export type DocsNote = { tone: 'ok' | 'warn' | 'danger'; text: string };

/**
 * The Documentation tab's view: document list with outline, reader with find highlighting, export into the
 * project's reports/ folder, and the side-by-side comparison with another firmware's documentation.
 */
export function DocsView(p: {
  docs: DocRow[] | null; docId: string | null; doc: DocRead | null; blocks: readonly MdBlock[]; find: string; hits: number; note: DocsNote | string | null; other: string; matches: FirmwareSummary[]; cmp: Compare | null; collection?:DocumentTree|null;busy?:boolean;onLoadMore?:()=>void;
  onDoc: (id: string) => void; onFind: (s: string) => void; onOther: (s: string) => void; onCollect: () => void; onExport: (f: 'folder' | 'zip') => void; onCompare: (id: string) => void; onCloseCompare: () => void;
}) {
  if (!p.docs) return <div className="fm-empty">Collecting documentation…</div>;
  const outline = p.doc?.outline ?? [];
  const note = typeof p.note === 'string' ? { tone: 'warn' as const, text: p.note } : p.note;
  return (
    <div className="hub-tab hub-docs">
      <div className="fm-toolbar hub-actions">
        <button type="button" className="fm-btn" disabled={p.busy} onClick={p.onCollect} title="Discover public manual chapters and repository documentation recursively. Store the tree for offline study and report missing or blocked pages. Wait while an active collection finishes."><Download size={14} /> {p.busy?'Fetching tree…':'Fetch documents'}</button>
        <button type="button" className="fm-btn" title="Copy this firmware's stored documents, with an index of origins, revisions and licences, into the project's reports/firmware-docs/ folder" onClick={() => p.onExport('folder')}><FolderDown size={14} /> Export folder</button>
        <button type="button" className="fm-btn" title="Write the same export as one zip file under the project's reports/firmware-docs/" onClick={() => p.onExport('zip')}>Export zip</button>
        <div className="hub-search"><Search size={14} /><input className="fm-input" type="search" placeholder="Find in document" aria-label="Find in document" title="Highlight every occurrence of this text in the open document" value={p.find} onChange={(e) => p.onFind(e.target.value)} /></div>
        {p.find.trim() && <span className="fm-muted" data-testid="hub-docs-hits">{p.hits} match{p.hits === 1 ? '' : 'es'}</span>}
        <span className="fm-spacer" />
        <div className="hub-search hub-compare-pick"><GitCompare size={14} /><input className="fm-input" placeholder="Compare with another firmware…" aria-label="Compare with another firmware" title="Type a firmware name, then pick it to compare both documentation sets section by section" value={p.other} onChange={(e) => p.onOther(e.target.value)} />
          {p.matches.length > 0 && <div className="fm-menu hub-pick">{p.matches.map((m) => <button type="button" key={m.id} className="fm-menu-item" title={`Compare with ${m.name}`} onClick={() => p.onCompare(m.id)}>{m.name} <span className="fm-muted">{m.author} · {SOURCE_LABEL[m.source]}</span></button>)}</div>}
        </div>
      </div>
      {note && <div className={cx('hub-notice', `hub-notice-${note.tone}`)} role={note.tone === 'danger' ? 'alert' : 'status'} data-testid="hub-docs-note" data-tone={note.tone}>{note.text}</div>}
      {p.cmp ? (
        <div className="fm-col hub-docs-body"><div className="fm-row"><strong>Documentation comparison</strong><span className="fm-spacer" /><button type="button" className="fm-btn fm-btn-sm" title="Close the comparison and return to the document reader" onClick={p.onCloseCompare}>Back to reader</button></div><CompareView cmp={p.cmp} /></div>
      ) : (
        <div className="hub-docs-body hub-docs-cols">
          <nav className="hub-doclist" aria-label="Documents">
            {p.collection&&<><div className="fm-section-title" title="Coverage describes discovered public pages, not private or undisclosed manuals.">Document tree — {p.collection.complete?'collected':'incomplete'}</div>{p.collection.notes.map((n,i)=><p className="fm-muted" key={i}>{n}</p>)}<DocumentTreeView collection={p.collection} selected={p.docId} onDoc={p.onDoc}/></>}
            <div className="fm-list">
              {p.docs.filter(d=>!p.collection?.nodes.some(n=>n.id===d.id)).map((d) => (
                <button type="button" key={d.id} className={cx('fm-list-item', d.id === p.docId && 'is-selected')} onClick={() => p.onDoc(d.id)} title={`${d.origin}${d.revision ? ` @ ${d.revision}` : ''}`}>
                  <FileText size={13} /> <span className="fm-ellipsis fm-grow">{d.title}</span> <span className={cx('fm-badge', d.stored ? 'fm-badge-muted' : 'fm-badge-warn')}>{d.stored ? d.kind : 'link'}</span>
                </button>
              ))}
            </div>
            {outline.length > 0 && <div className="hub-outline"><div className="fm-section-title">Outline</div>{outline.map((o) => <a key={o.anchor} title={`Scroll to "${o.title}"`} href={`#hub-doc-${o.anchor}`} style={{ paddingLeft: (o.level - 1) * 10 }} className="fm-ellipsis">{o.title}</a>)}</div>}
          </nav>
          <article className="hub-reader">
            {!p.doc && <div className="fm-empty">{p.docs.length ? 'Loading…' : 'No documentation has been collected for this firmware.'}</div>}
            {p.doc && <div className="fm-muted hub-text">{p.doc.title} · from <span className="fm-code">{p.doc.provenance.origin}</span>{p.doc.provenance.revision ? ` @ ${p.doc.provenance.revision.slice(0, 12)}` : ''}{p.doc.provenance.license ? ` · ${p.doc.provenance.license}` : ''}</div>}
            {p.doc && p.doc.text === null && <div className="fm-empty"><div className="fm-empty-text">{p.doc.note}</div><div className="fm-code hub-url">{p.doc.path ?? p.doc.url}</div></div>}
            {p.doc?.text != null && <MarkdownView blocks={p.blocks} highlight={p.find} />}
            {p.doc?.truncated && <div className="fm-muted">Showing {p.doc.text?.length} of {p.doc.totalChars} characters. <button className="fm-btn" title="Append the next part of this stored document without discarding the text already loaded" onClick={p.onLoadMore}>Load more text</button></div>}
          </article>
        </div>
      )}
    </div>
  );
}

/** Render discovery parent/child relationships with accessible expandable branches and explicit failure reasons.
 * Documents are selected by stable cache id; unresolved nodes remain visible and cannot open nonexistent files.
 */
function DocumentTreeView({collection,selected,onDoc}:{collection:DocumentTree;selected:string|null;onDoc:(id:string)=>void}){
  /** Render one branch with a cycle guard for older or externally modified cache manifests. */
  const branch=(parent:string|null,seen:Set<string>):ReactNode=>collection.nodes.filter(n=>n.parentId===parent).map(n=>{
    if(seen.has(n.id))return null;const next=new Set(seen).add(n.id);const children=collection.nodes.some(c=>c.parentId===n.id);
    const item=<><button className={cx('fm-list-item',selected===n.id&&'is-selected')} disabled={n.status!=='stored'} title={`${n.url}\n${n.reason??'Open cached document'}`} onClick={()=>onDoc(n.id)}><FileText size={12}/>{n.title} <small>{n.status}</small></button>{n.reason&&<small className="fm-muted">{n.reason}</small>}</>;
    return children?<details key={n.id} open title="Expand or collapse this document's discovered chapters"><summary>{item}</summary><div style={{paddingLeft:12}}>{branch(n.id,next)}</div></details>:<div key={n.id}>{item}</div>;
  });
  return <div aria-label="Document tree">{branch(null,new Set())}</div>;
}

// ---------------------------------------------------------------------------------------------
// Workbench frame
// ---------------------------------------------------------------------------------------------

class TabBoundary extends Component<{ name: string; children: ReactNode }, { error: string | null }> {
  state = { error: null as string | null };
  static getDerivedStateFromError(err: unknown): { error: string } {
    return { error: err instanceof Error ? err.message : String(err) };
  }
  render(): ReactNode {
    return this.state.error ? <div className="fm-empty hub-error">The "{this.props.name}" tab failed: {this.state.error}</div> : this.props.children;
  }
}

/** Tabs that apply to a firmware, in order. Exported for tests and for shells that render the frame themselves. */
export function workbenchTabsFor(fw: { capability?: string; kind?: string } | undefined): WorkbenchTab[] {
  return listWorkbenchTabs().filter((t) => {
    if (!t.appliesTo) return true;
    try { return fw ? t.appliesTo(fw) : false; } catch { return false; }
  });
}

/** The popup for working with ONE firmware of any type: header, version picker, and tabs contributed by every package. */
export function FirmwareWorkbench({ props }: { props?: { firmwareId?: string; tab?: string; version?: string } }) {
  const firmwareId = props?.firmwareId ?? useWorkbench.getState().firmwareId ?? '';
  const rec = useHub((s) => s.records[firmwareId]);
  const version = useWb((s) => s.version);
  const [active, setActive] = useState<string | null>(props?.tab ?? null);
  const [, setTick] = useState(0);
  const seen = useRef('');
  useEffect(() => {
    useWorkbench.setState({ firmwareId, version: props?.version ?? null });
    if (firmwareId) void loadRecord(firmwareId, true).then(() => loadShot(firmwareId));
  }, [firmwareId, props?.version]);
  // Other packages register their tabs when their UI loads, possibly after this dialog opened: pick them up.
  useEffect(() => {
    const t = setInterval(() => {
      const ids = listWorkbenchTabs().map((x) => x.id).join('|');
      if (ids !== seen.current) { seen.current = ids; setTick((n) => n + 1); }
    }, 500);
    return () => clearInterval(t);
  }, []);
  if (!firmwareId) return <div className="fm-empty">No firmware selected.</div>;
  const fw = rec?.firmware;
  const tabs = workbenchTabsFor(fw);
  const current = tabs.find((t) => t.id === active) ?? tabs[0];
  const Tab = current?.component;
  const versions = fw?.versions ?? [];
  return (
    <div className="hub-workbench fm-col" data-testid="firmware-workbench">
      <header className="hub-wb-head fm-row">
        <Shot id={firmwareId} name={fw?.name ?? firmwareId} small />
        <div className="fm-col fm-grow hub-wb-id">
          <div className="hub-details-title">{fw?.name ?? firmwareId}</div>
          <div className="fm-muted">{fw ? `${fw.author} · ${SOURCE_LABEL[fw.source]}` : 'Loading…'}</div>
        </div>
        {fw && <FirmwareBadges fw={{ ...fw, flashChip: fw.compatibility.flashChip, beta: !!versions.find((v) => v.version === (version ?? versions[0]?.version))?.beta }} />}
        <label className="fm-field hub-version-pick">Version
          <select className="fm-select" aria-label="Version" title="The version every workbench tab works with (✓ = in the library)" value={version ?? versions[0]?.version ?? ''} disabled={versions.length === 0} onChange={(e) => useWorkbench.getState().setVersion(e.target.value)}>
            {versions.length === 0 && <option value="">none listed</option>}
            {versions.map((v) => <option key={`${v.version}-${v.tag ?? ''}`} value={v.version}>{v.version}{v.package ? ' ✓' : ''}{v.pinned ? ' (pinned)' : ''}</option>)}
          </select>
        </label>
        {fw && <FlashButton fw={fw} version={version ?? versions[0]?.version ?? null} primary />}
      </header>
      <div className="fm-tabs" role="tablist" aria-label="Workbench">
        {tabs.map((t) => <button type="button" role="tab" key={t.id} aria-selected={t.id === current?.id} className={cx('fm-tab', t.id === current?.id && 'is-active')} title={`Show the ${t.title} tab`} onClick={() => setActive(t.id)}>{t.title}</button>)}
      </div>
      <div className="hub-wb-body fm-grow" role="tabpanel">
        {Tab && current ? <TabBoundary key={`${current.id}:${firmwareId}`} name={current.title}><Tab firmwareId={firmwareId} /></TabBoundary> : <div className="fm-empty">No workbench tab applies to this firmware.</div>}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Registration + styles
// ---------------------------------------------------------------------------------------------

export const HUB_WORKBENCH_TABS: WorkbenchTab[] = [
  { id: 'hub.overview', title: 'Overview', order: 10, component: OverviewTab },
  { id: 'hub.versions', title: 'Versions', order: 20, component: VersionsTab },
  { id: 'hub.package', title: 'Package', order: 30, component: PackageTab, appliesTo: (fw) => fw.capability !== 'docs-only' },
  { id: 'hub.docs', title: 'Documentation', order: 40, component: DocsTab },
];

export function registerHubUi(): void {
  registerPanels([
    { id: 'hub.browser', title: 'Firmware Hub', component: FirmwareHubPanel, location: 'center', workspaces: ['anatomy'], order: 10 },
    { id: 'hub.browserSide', title: 'Firmware Hub', component: FirmwareHubPanel, location: 'left', workspaces: ['deployment'], order: 20 },
  ]);
  registerDialog('firmware.workbench', { title: 'Firmware Workbench', component: FirmwareWorkbench, width: 1180, height: 780 });
  for (const t of HUB_WORKBENCH_TABS) registerWorkbenchTab(t);
  installDocsMediaLookup();
}

export const hubCss = mediaCss + `
.hub-panel { height: 100%; min-height: 0; gap: var(--fm-space-2); padding: var(--fm-space-2); container-type: inline-size; }
.hub-panel.is-dragging { outline: 2px dashed var(--fm-accent); outline-offset: -4px; }
.hub-card-actions { display: flex; justify-content: flex-end; margin-top: 4px; }
.hub-row .hub-card-actions { margin-top: 0; }
.hub-flash-btn { white-space: nowrap; }
.hub-sources { flex-wrap: wrap; }
.hub-toolbar, .hub-chips, .hub-actions, .hub-import { flex-wrap: wrap; gap: var(--fm-space-2); align-items: center; }
.hub-search { display: flex; align-items: center; gap: var(--fm-space-1); min-width: 160px; position: relative; }
.hub-search .fm-input { flex: 1; min-width: 0; }
.hub-chip { border: 1px solid var(--fm-border); background: var(--fm-panel-2); color: var(--fm-text); border-radius: 999px; padding: 2px 10px; font-size: var(--fm-font-size-sm); cursor: pointer; }
.hub-chip:hover { border-color: var(--fm-border-strong); }
.hub-chip.is-on { background: var(--fm-accent-soft); border-color: var(--fm-accent); color: var(--fm-text-strong); }
.hub-chip:focus-visible, .hub-card:focus-visible, .hub-row:focus-visible { outline: 2px solid var(--fm-focus); outline-offset: 1px; }
.hub-main { display: grid; grid-template-columns: minmax(0, 1fr) minmax(280px, 34%); gap: var(--fm-space-3); min-height: 0; }
@container (max-width: 720px) { .hub-main { grid-template-columns: minmax(0, 1fr); grid-template-rows: minmax(0, 1fr) minmax(0, 1fr); } }
.hub-results, .hub-side { overflow: auto; min-height: 0; }
.hub-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: var(--fm-space-2); align-content: start; }
.hub-card { display: flex; flex-direction: column; gap: var(--fm-space-2); padding: var(--fm-space-2); border: 1px solid var(--fm-border); border-radius: var(--fm-radius); background: var(--fm-panel-2); cursor: pointer; min-width: 0; }
.hub-card:hover { border-color: var(--fm-border-strong); }
.hub-card.is-selected, .hub-row.is-selected { border-color: var(--fm-accent); background: var(--fm-accent-soft); }
.hub-row { display: flex; gap: var(--fm-space-2); align-items: center; cursor: pointer; }
.hub-card-body { display: flex; flex-direction: column; gap: 3px; min-width: 0; flex: 1; }
.hub-card-title { display: flex; gap: var(--fm-space-2); align-items: baseline; font-weight: 600; color: var(--fm-text-strong); }
.hub-card-name { flex: 1 1 auto; min-width: 8ch; }
.hub-version { font-weight: 400; font-variant-numeric: tabular-nums; white-space: nowrap; flex: 0 1 auto; min-width: 0; max-width: 50%; overflow: hidden; text-overflow: ellipsis; }
.hub-badge-clip { max-width: 100%; min-width: 0; overflow: hidden; }
.hub-badge-clip > .fm-ellipsis { display: block; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.hub-row-muted > td { color: var(--fm-faint); }
.hub-card-desc { font-size: var(--fm-font-size-sm); color: var(--fm-muted); display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
.hub-badges { display: flex; flex-wrap: wrap; gap: 3px; }
.hub-shot { width: 100%; aspect-ratio: 16 / 9; object-fit: cover; border-radius: var(--fm-radius-sm); background: var(--fm-panel-3); flex: none; }
.hub-shot-small { width: 44px; height: 44px; aspect-ratio: auto; }
.hub-details-head .hub-thumb { width: 160px; }
.hub-shot-empty { display: flex; align-items: center; justify-content: center; color: var(--fm-faint); font-weight: 700; letter-spacing: 0.06em; }
.hub-details, .hub-tab { gap: var(--fm-space-3); padding: var(--fm-space-2); }
.hub-details-title { font-size: var(--fm-font-size-lg); font-weight: 600; color: var(--fm-text-strong); }
.hub-text { margin: 0; line-height: var(--fm-line); max-width: 78ch; }
.hub-warn, .hub-error { color: var(--fm-warn); }
.hub-error { color: var(--fm-danger); }
.hub-url { word-break: break-all; user-select: all; }
.hub-facts th { text-align: left; white-space: nowrap; width: 1%; color: var(--fm-muted); font-weight: 500; vertical-align: top; }
.hub-manual { border: 1px solid var(--fm-warn); background: var(--fm-warn-soft); border-radius: var(--fm-radius); padding: var(--fm-space-2); display: flex; flex-direction: column; gap: var(--fm-space-1); }
.hub-notice { display: flex; align-items: center; gap: var(--fm-space-2); padding: var(--fm-space-1) var(--fm-space-2); border-radius: var(--fm-radius-sm); border: 1px solid var(--fm-border); }
.hub-notice-ok { border-color: var(--fm-ok); background: var(--fm-ok-soft); }
.hub-notice-warn { border-color: var(--fm-warn); background: var(--fm-warn-soft); }
.hub-notice-danger { border-color: var(--fm-danger); background: var(--fm-danger-soft); }
.hub-job { display: flex; flex-direction: column; gap: var(--fm-space-1); }
.hub-job-text { font-variant-numeric: tabular-nums; white-space: nowrap; }
.hub-footer { font-size: var(--fm-font-size-sm); border-top: 1px solid var(--fm-border); padding-top: var(--fm-space-1); }
.hub-workbench { height: 100%; min-height: 0; gap: var(--fm-space-2); }
.hub-wb-head { gap: var(--fm-space-3); align-items: center; flex-wrap: wrap; padding: 0 var(--fm-space-2); }
.hub-wb-id { flex: 1 1 220px; min-width: 220px; }
.hub-wb-head > .hub-badges { flex: 0 1 auto; min-width: 0; max-width: 60%; }
.hub-wb-body { overflow: auto; min-height: 0; }
.hub-version-pick { display: flex; gap: var(--fm-space-2); align-items: center; }
.hub-cell-actions { white-space: nowrap; text-align: right; }
.fm-table tr.is-selected > td { background: var(--fm-accent-soft); }
.hub-flash { display: flex; flex-direction: column; gap: var(--fm-space-1); }
.hub-flash-bar { position: relative; height: 44px; border: 1px solid var(--fm-border-strong); border-radius: var(--fm-radius-sm); background: repeating-linear-gradient(90deg, var(--fm-panel-3) 0 1px, transparent 1px 6.25%); overflow: hidden; }
.hub-flash-seg { position: absolute; top: 0; height: 60%; display: flex; align-items: center; overflow: hidden; border-right: 1px solid var(--fm-bg); font-size: 10px; color: #0b0d10; white-space: nowrap; }
.hub-flash-seg span { padding: 0 3px; }
.hub-flash-seg.is-outside { opacity: 0.45; }
.hub-seg-boot { background: #e0a458; } .hub-seg-app { background: #5b8def; } .hub-seg-vm { background: #7fb069; } .hub-seg-bt { background: #c779d0; }
.hub-seg-user { background: #4fc1c9; } .hub-seg-key { background: #e06c75; } .hub-seg-other { background: #9aa4b2; }
.hub-seg-code { top: 60%; height: 40%; background: #2f5fc4; color: #fff; }
.hub-flash-protected { position: absolute; top: 0; bottom: 0; background: repeating-linear-gradient(45deg, rgba(0,0,0,0.55) 0 3px, transparent 3px 6px); border: 1px solid var(--fm-danger); pointer-events: auto; }
.hub-flash-end { position: absolute; top: 0; bottom: 0; width: 2px; background: var(--fm-text-strong); }
.hub-flash-scale { display: flex; justify-content: space-between; font-size: var(--fm-font-size-sm); font-family: var(--fm-mono); }
.hub-hex { margin: 0; overflow: auto; white-space: pre; line-height: 1.45; }
.hub-offset { width: 9ch; font-family: var(--fm-mono); }
.hub-warnlist { margin: 0; padding-left: 1.2em; color: var(--fm-warn); }
.hub-docs { display: flex; flex-direction: column; height: 100%; min-height: 0; }
.hub-docs-body { min-height: 0; flex: 1; overflow: auto; }
.hub-docs-cols { display: grid; grid-template-columns: minmax(180px, 260px) minmax(0, 1fr); gap: var(--fm-space-3); overflow: hidden; }
.hub-doclist, .hub-reader { overflow: auto; min-height: 0; }
.hub-doclist .fm-list-item { width: 100%; text-align: left; display: flex; gap: var(--fm-space-1); align-items: center; }
.hub-outline { display: flex; flex-direction: column; gap: 2px; margin-top: var(--fm-space-3); }
.hub-outline a { color: var(--fm-text); text-decoration: none; font-size: var(--fm-font-size-sm); }
.hub-outline a:hover { color: var(--fm-accent-text); }
.hub-md { max-width: 82ch; line-height: var(--fm-line); }
.hub-md h2, .hub-md h3, .hub-md h4 { color: var(--fm-text-strong); margin: 1.2em 0 0.4em; }
.hub-md mark { background: var(--fm-warn-soft); color: inherit; outline: 1px solid var(--fm-warn); }
.hub-md pre { overflow: auto; }
.hub-compare-pick { min-width: 240px; }
.hub-pick { position: absolute; top: 100%; right: 0; z-index: var(--fm-z-menu); min-width: 260px; }
.hub-compare-table caption { text-align: left; font-weight: 600; padding: var(--fm-space-2) 0 var(--fm-space-1); color: var(--fm-text-strong); }
.hub-diff-different > td, .hub-diff-changed > td { background: var(--fm-warn-soft); }
.hub-diff-only-a > td:last-child, .hub-diff-only-b > td:nth-child(2) { color: var(--fm-faint); }
.hub-difflines { margin: var(--fm-space-1) 0 0; max-height: 220px; overflow: auto; white-space: pre-wrap; }
`;

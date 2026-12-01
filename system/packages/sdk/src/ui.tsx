/**
 * @fm1box/sdk/ui — Deployment Explorer (right sidebar) and Build Log (bottom).
 *
 * The explorer keeps three things apart that are easy to confuse:
 *   Source layout     real files and project items that become the firmware
 *   Build artifacts   what the last build produced: objects, ELF, map, images, package (sizes, hashes, status)
 *   Flash map         the physical flash, to scale, with addresses read from the image's own directory,
 *                     protected ranges from the hardware profile and a diff against an installed / backup image
 * Nothing is invented: ranges no source describes are drawn hatched and labelled unknown.
 */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { AlertTriangle, Box, Cpu, FileCode2, Hammer, HardDriveDownload, HardDriveUpload, Package, Play, RotateCcw, Search, ShieldCheck } from 'lucide-react';
import {
  Badge, Button, EmptyState, ProgressBar, Tabs, TextInput, Tree, cx, getBridge, invokeTool, registerPanel, useBridgeEvent, useProject, useSelection, useTool,
  type TreeNode,
} from '@fm1box/editor/ui';

// ---------------------------------------------------------------------------------------------
// Pure helpers (exported for tests)
// ---------------------------------------------------------------------------------------------

/** Bytes as "123 B" / "4.5 KiB" / "1.00 MiB"; "unknown" for null. */
export function formatBytes(n: number | null | undefined): string {
  if (n === null || n === undefined) return 'unknown';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10 * 1024 ? 2 : 1)} KiB`;
  return `${(n / 1048576).toFixed(2)} MiB`;
}
/** Flash address as upper-case hex padded to 5 digits (`0x04120`). */
export const hexAddr = (n: number): string => '0x' + n.toString(16).toUpperCase().padStart(5, '0');

/** A flash region as the flash.layout tool returns it (what the flash map draws). */
export interface FlashRegionView { name: string; start: number; end: number; kind: string; protected: boolean; source: string; inImage: boolean; usedBytes: number | null; protectedWhy?: string; files?: Array<{ name: string; start: number; end: number; crcOk: boolean | null }> }
/** A region placed on the to-scale flash bar: left offset and width in percent of the flash size. */
export interface FlashSegment { region: FlashRegionView; leftPct: number; widthPct: number; className: string; label: string }

/** Bar segments to scale over the physical flash. Returns [] when the physical size is not established. */
export function flashBarSegments(regions: readonly FlashRegionView[], flashBytes: number | null): FlashSegment[] {
  if (!flashBytes || flashBytes <= 0) return [];
  return regions.filter((r) => r.end > r.start).map((r) => ({
    region: r,
    leftPct: (r.start / flashBytes) * 100,
    widthPct: ((Math.min(r.end, flashBytes) - r.start) / flashBytes) * 100,
    className: `is-${r.kind}${r.protected ? ' is-protected' : ''}${r.inImage ? '' : ' is-outside'}`,
    label: r.kind === 'unknown' ? 'unknown' : r.name,
  }));
}

/** Whether a Deployment action can run now, and why not. */
export interface ActionState { enabled: boolean; reason: string | null }
/** Which explorer actions can run, given the registered tool names and the build state. */
export function actionAvailability(tools: ReadonlySet<string>, s: { projectOpen: boolean; hasPackage: boolean; building: boolean }): Record<'build' | 'inspect' | 'emulate' | 'validate' | 'backup' | 'deploy' | 'restore', ActionState> {
  const need = (tool: string, what: string, needsPackage: boolean): ActionState => {
    if (!s.projectOpen) return { enabled: false, reason: 'Open a project first.' };
    if (!tools.has(tool)) return { enabled: false, reason: `${what} is not available in this installation (tool ${tool} is not registered).` };
    if (s.building) return { enabled: false, reason: 'A build is running.' };
    if (needsPackage && !s.hasPackage) return { enabled: false, reason: 'Build the project first: there is no package yet.' };
    return { enabled: true, reason: null };
  };
  return {
    build: need('build.run', 'Building', false),
    inspect: need('package.inspect', 'Package inspection', true),
    emulate: need('twin.open', 'The Twin emulator', true),
    validate: need('package.inspect', 'Validation', true),
    backup: need('device.backup', 'Device backup', false),
    deploy: need('device.preflight', 'Deployment to a device', true),
    restore: need('device.restore', 'Restoring a device', false),
  };
}

/** A build diagnostic as build.diagnostics returns it. */
export interface DiagnosticView { severity: 'error' | 'warning' | 'note'; file: string | null; line: number | null; col: number | null; message: string; code: string | null; hint: string | null }
/** `src/app.c:12:5` — the selection reference the editor opens. */
export function diagnosticRef(d: Pick<DiagnosticView, 'file' | 'line' | 'col'>): string | null {
  return d.file ? `${d.file}${d.line ? `:${d.line}${d.col ? `:${d.col}` : ''}` : ''}` : null;
}

// ---------------------------------------------------------------------------------------------
// Shared state
// ---------------------------------------------------------------------------------------------

interface BuildSummary { ok: boolean; durationMs: number; errors: number; warnings: number; failedStep: string | null; executed: { compiled: number; compileCached: number; linked: number; linkCached: number }; package: { path: string; bytes: number; sha256: string; identity: string; appBytes: number; appSlotBytes: number; appFreeBytes: number } | null; firstErrors: DiagnosticView[]; startedAt: string; toolchain: string | null }
interface BuildStatus { running: boolean; progress?: { step: string | null; done: number; total: number }; last: BuildSummary | null }

function useRegisteredTools(): Set<string> {
  const [names, setNames] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    let alive = true;
    void getBridge().listTools().then((l) => { if (alive) setNames(new Set(l.map((t) => t.name))); }).catch(() => undefined);
    return () => { alive = false; };
  }, []);
  return names;
}

function Row({ k, children, title }: { k: string; children: ReactNode; title?: string }) {
  return <div className="fm-sdk-row" title={title}><span className="fm-sdk-k">{k}</span><span className="fm-sdk-v">{children}</span></div>;
}
function Hash({ value }: { value: string }) {
  return <code className="fm-sdk-hash" title={value}>{value.slice(0, 12)}…</code>;
}

// ---------------------------------------------------------------------------------------------
// Source layout
// ---------------------------------------------------------------------------------------------

interface SourceTree { user: Array<{ path: string; bytes: number }>; generated: Array<{ path: string; bytes: number }>; platform: Array<{ file: string; role: string; image: string }>; note?: string }

function SourceView({ reloadKey }: { reloadKey: number }) {
  const project = useProject();
  const tree = useTool<SourceTree>(project ? 'source.tree' : null, {}, [reloadKey, project?.id]);
  const select = useSelection((s) => s.selectFile);
  const selected = useSelection((s) => s.fileRef);
  const nodes = useMemo<TreeNode[]>(() => {
    if (!project) return [];
    const files = (list: Array<{ path: string; bytes: number }> | undefined, muted = false): TreeNode[] =>
      (list ?? []).map((f) => ({ id: f.path, label: f.path.split('/').pop()!, title: f.path, badge: formatBytes(f.bytes), muted }));
    const items = (prefix: string, rec: Record<string, { name?: string }>): TreeNode[] =>
      Object.entries(rec).map(([id, v]) => ({ id: `${prefix}:${id}`, label: v.name ?? id, selectable: false }));
    const group = (id: string, label: string, children: TreeNode[], badge?: string): TreeNode => ({ id, label, children, selectable: false, badge: badge ?? String(children.length) });
    return [
      group('g:src', 'Project sources (src/)', files(tree.data?.user)),
      group('g:gen', 'Generated sources (build/gen/, read-only)', files(tree.data?.generated, true)),
      group('g:instruments', 'Instruments', items('instrument', project.instruments)),
      group('g:screens', 'Screens', items('screen', project.screens)),
      group('g:assets', 'Assets', items('asset', project.assets)),
      group('g:transitions', 'Transitions', [
        ...project.flow.edges.map((e, i) => ({ id: `flow:${i}`, label: `${(e as { from?: string }).from ?? '?'} -> ${(e as { to?: string }).to ?? '?'}`, selectable: false })),
        ...items('motion', project.motions),
      ]),
      group('g:config', 'Configuration', [
        { id: 'cfg:profile', label: `Hardware profile: ${project.hardwareProfileId}`, selectable: false },
        { id: 'cfg:identity', label: `Package identity: ${String(project.settings['sdk.identity'] ?? 'FM-1_7300 (default)')}`, selectable: false },
      ], ''),
      group('g:libs', 'Libraries (platform, compiled in)', (tree.data?.platform ?? []).map((p, i) => ({ id: `lib:${i}`, label: p.file, title: `${p.role} (${p.image} image)`, badge: p.image, selectable: false, muted: true }))),
    ];
  }, [project, tree.data]);
  if (!project) return <EmptyState icon={<FileCode2 size={20} />} title="No project open">Open or create a project to see what the firmware is built from.</EmptyState>;
  return (
    <div className="fm-sdk-scroll">
      {tree.error && <div className="fm-sdk-msg is-error">{tree.error.message}</div>}
      {tree.data?.note && <div className="fm-sdk-msg">{tree.data.note}</div>}
      <Tree nodes={nodes} selectedId={selected} onSelect={(id) => { if (id.includes('/')) select(id); }} aria-label="Source layout" />
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Build artifacts
// ---------------------------------------------------------------------------------------------

interface Artifacts {
  ok: boolean; builtAt: string;
  images: Array<{ name: string; objects: Array<{ path: string; bytes: number; sha256: string; from: string; role?: string; dependsOn: string; cached: boolean }> | number; elf: { path: string; bytes: number; sha256: string; entry: string; sections: string[] } | null; map: { path: string; bytes: number; sha256: string } | null; image: { path: string; bytes: number; sha256: string; limit: number } | null; loaderPackage: { path: string; bytes: number; sha256: string } | null }>;
  package: { path: string; bytes: number; sha256: string; identity: string; dependsOn: string[] } | null;
}

function ArtifactsView({ status, reloadKey }: { status: BuildStatus | undefined; reloadKey: number }) {
  const hasBuild = !!status?.last;
  const art = useTool<Artifacts>(hasBuild ? 'build.artifacts' : null, {}, [reloadKey, status?.last?.startedAt]);
  if (!hasBuild) return <EmptyState icon={<Box size={20} />} title="Not built yet">Build the project to see its objects, ELF, linker map and package.</EmptyState>;
  const last = status!.last!;
  return (
    <div className="fm-sdk-scroll">
      <div className="fm-sdk-card">
        <Row k="Status">{last.ok ? <Badge tone="ok">built</Badge> : <Badge tone="danger">failed</Badge>} <span className="fm-sdk-dim">{new Date(last.startedAt).toLocaleString()} · {last.durationMs} ms</span></Row>
        <Row k="Steps">{last.executed.compiled} compiled, {last.executed.compileCached} from cache · {last.executed.linked} linked, {last.executed.linkCached} from cache</Row>
        <Row k="Toolchain">{last.toolchain ?? 'unknown'}</Row>
        {last.failedStep && <Row k="Failed at">{last.failedStep}</Row>}
      </div>
      {art.error && <div className="fm-sdk-msg is-error">{art.error.message}</div>}
      {art.data?.package && (
        <div className="fm-sdk-card">
          <div className="fm-sdk-card-title"><Package size={13} /> Final package</div>
          <Row k="File">{art.data.package.path}</Row>
          <Row k="Size">{formatBytes(art.data.package.bytes)} <span className="fm-sdk-dim">({art.data.package.bytes} bytes)</span></Row>
          <Row k="sha256"><Hash value={art.data.package.sha256} /></Row>
          <Row k="Identity">{art.data.package.identity}</Row>
          <Row k="Built from">{art.data.package.dependsOn.join(', ')}</Row>
          {last.package && <Row k="App slot" title="Measured from the build output">{formatBytes(last.package.appBytes)} of {formatBytes(last.package.appSlotBytes)} <Badge tone="ok">measured</Badge></Row>}
        </div>
      )}
      {art.data?.images.map((im) => (
        <div className="fm-sdk-card" key={im.name}>
          <div className="fm-sdk-card-title"><Cpu size={13} /> {im.name === 'app' ? 'Application image' : 'Update loader image'}</div>
          {im.image && <Row k="Binary">{im.image.path} · {formatBytes(im.image.bytes)} of {formatBytes(im.image.limit)} · <Hash value={im.image.sha256} /></Row>}
          {im.loaderPackage && <Row k="ota.bin">{im.loaderPackage.path} · {formatBytes(im.loaderPackage.bytes)} · <Hash value={im.loaderPackage.sha256} /></Row>}
          {im.elf && <Row k="ELF">{im.elf.path} · {formatBytes(im.elf.bytes)} · entry {im.elf.entry} · <Hash value={im.elf.sha256} /></Row>}
          {im.elf && <Row k="Sections">{im.elf.sections.join(' · ')}</Row>}
          {im.map && <Row k="Linker map">{im.map.path} · {formatBytes(im.map.bytes)}</Row>}
          {Array.isArray(im.objects) && (
            <table className="fm-sdk-table">
              <thead><tr><th>Object</th><th>From</th><th className="num">Size</th><th>sha256</th><th>Deps</th><th /></tr></thead>
              <tbody>
                {im.objects.map((o) => (
                  <tr key={o.path} title={o.role}>
                    <td>{o.path.split('/').pop()}</td><td className="fm-sdk-dim">{o.from}</td><td className="num">{formatBytes(o.bytes)}</td><td><Hash value={o.sha256} /></td><td className="fm-sdk-dim">{o.dependsOn}</td>
                    <td>{o.cached ? <Badge tone="muted">cached</Badge> : <Badge tone="accent">built</Badge>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Flash map
// ---------------------------------------------------------------------------------------------

interface FlashLayoutResult { image: string; identity: string | null; flashBytes: number | null; flashBytesConfidence: string; imageBytes: number; recognized: boolean; entryPoint: string | null; app: { range: string; slotBytes: number; usedBytes: number; freeBytes: number; crcOk: boolean | null } | null; regions: Array<FlashRegionView & { range: string; bytes: number }>; protectRecord: { range: string; meaning: string } | null; warnings: string[] }
interface DiffResult { summary: string; identical: boolean; changedBytes: number; changedSectors: number; protectedChanges: string[]; regions: Array<{ name: string; range: string; status: string; changedBytes: number; sectors: number; protected?: boolean; note?: string }> }

/** To-scale bar of the whole flash: one segment per region, protected and unknown regions marked, address range in the tooltip. */
export function FlashBar({ regions, flashBytes }: { regions: readonly FlashRegionView[]; flashBytes: number | null }) {
  const segs = flashBarSegments(regions, flashBytes);
  if (!segs.length) return <div className="fm-sdk-msg">The physical flash size is unknown for this hardware profile, so the map cannot be drawn to scale.</div>;
  return (
    <div className="fm-sdk-flashbar" role="img" aria-label="Physical flash map, to scale">
      {segs.map((s) => (
        <div key={`${s.region.start}-${s.region.name}`} className={cx('fm-sdk-seg', s.className)} style={{ left: `${s.leftPct}%`, width: `${s.widthPct}%` }}
          title={`${s.label}\n${hexAddr(s.region.start)}–${hexAddr(s.region.end)} (${formatBytes(s.region.end - s.region.start)})\nsource: ${s.region.source}${s.region.protected ? '\nPROTECTED' : ''}${s.region.inImage ? '' : '\nnot carried by this image'}`}>
          {s.widthPct > 9 ? <span>{s.label}</span> : null}
        </div>
      ))}
    </div>
  );
}

function FlashView({ hasPackage, reloadKey }: { hasPackage: boolean; reloadKey: number }) {
  const layout = useTool<FlashLayoutResult>(hasPackage ? 'flash.layout' : null, {}, [reloadKey]);
  const [reference, setReference] = useState('');
  const [diff, setDiff] = useState<{ data?: DiffResult; error?: string; loading: boolean }>({ loading: false });
  const runDiff = useCallback(async () => {
    if (!reference.trim()) return;
    setDiff({ loading: true });
    const r = await invokeTool<DiffResult>('package.diff', { a: reference.trim() });
    setDiff(r.ok ? { data: r.data, loading: false } : { error: `${r.error.message}${r.error.hint ? ` — ${r.error.hint}` : ''}`, loading: false });
  }, [reference]);
  if (!hasPackage) return <EmptyState icon={<HardDriveDownload size={20} />} title="No package yet">Build the project: the flash map is read from the package's own directory.</EmptyState>;
  const d = layout.data;
  return (
    <div className="fm-sdk-scroll">
      {layout.error && <div className="fm-sdk-msg is-error">{layout.error.message}</div>}
      {d && (
        <>
          <div className="fm-sdk-card">
            <Row k="Physical flash">{formatBytes(d.flashBytes)} <Badge tone={d.flashBytes ? 'ok' : 'warn'}>{d.flashBytesConfidence}</Badge></Row>
            <Row k="Image">{d.image} · covers {hexAddr(0)}–{hexAddr(d.imageBytes)} ({formatBytes(d.imageBytes)})</Row>
            {d.app && <Row k="Application">{d.app.range} · {formatBytes(d.app.usedBytes)} used of {formatBytes(d.app.slotBytes)} · {formatBytes(d.app.freeBytes)} free</Row>}
            {d.entryPoint && <Row k="Entry point">{d.entryPoint}</Row>}
          </div>
          <FlashBar regions={d.regions} flashBytes={d.flashBytes} />
          <div className="fm-sdk-legend">
            <span className="fm-sdk-key is-boot-head" /> boot head <span className="fm-sdk-key is-app-area" /> application <span className="fm-sdk-key is-storage" /> storage
            <span className="fm-sdk-key is-reserved" /> reserved / per-unit <span className="fm-sdk-key is-unknown" /> unknown <span className="fm-sdk-key is-protected" /> protected
          </div>
          <table className="fm-sdk-table">
            <thead><tr><th>Region</th><th>Range</th><th className="num">Size</th><th>From</th><th /></tr></thead>
            <tbody>
              {d.regions.map((r) => (
                <tr key={`${r.start}-${r.name}`} className={r.kind === 'unknown' ? 'is-unknown' : undefined} title={r.protectedWhy}>
                  <td>{r.kind === 'unknown' ? <em>unknown — {r.name}</em> : r.name}{r.files?.length ? <div className="fm-sdk-dim">{r.files.map((f) => `${f.name} @${hexAddr(f.start)}`).join(' · ')}</div> : null}</td>
                  <td><code>{r.range}</code></td><td className="num">{formatBytes(r.bytes)}</td>
                  <td className="fm-sdk-dim">{r.source === 'image-directory' ? 'image directory' : r.source === 'hardware-profile' ? 'hardware profile' : 'not declared'}</td>
                  <td>{r.protected && <Badge tone="danger" title={r.protectedWhy}>protected</Badge>} {!r.inImage && r.kind !== 'unknown' && <Badge tone="muted" title="Declared by the directory; the package carries no bytes for it (device data)">device data</Badge>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {d.protectRecord && <div className="fm-sdk-msg">Protect record (PRCT) {d.protectRecord.range}: {d.protectRecord.meaning}.</div>}
          {d.warnings.map((w) => <div key={w} className="fm-sdk-msg is-warn">{w}</div>)}
          <div className="fm-sdk-card">
            <div className="fm-sdk-card-title">Compare with an installed or backup image</div>
            <div className="fm-sdk-inline">
              <TextInput value={reference} onChange={setReference} placeholder="Project-relative path, e.g. backups/device.bin or firmware/stock.fwsc" aria-label="Reference image path" title="Installed firmware package or device backup dump to compare the build against (path inside the project)" />
              <Button onClick={() => void runDiff()} disabled={!reference.trim() || diff.loading} title="Compare the reference image with the build output, region by region (changes in protected regions are flagged)">Diff</Button>
            </div>
            {diff.error && <div className="fm-sdk-msg is-error">{diff.error}</div>}
            {diff.data && (
              <>
                <div className={cx('fm-sdk-msg', diff.data.protectedChanges.length ? 'is-error' : undefined)}>{diff.data.summary}</div>
                <table className="fm-sdk-table">
                  <thead><tr><th>Region</th><th>Range</th><th>Status</th><th className="num">Bytes</th><th className="num">Sectors</th></tr></thead>
                  <tbody>
                    {diff.data.regions.map((r) => (
                      <tr key={`${r.name}-${r.range}`} title={r.note}>
                        <td>{r.name} {r.protected && <Badge tone="danger">protected</Badge>}</td><td><code>{r.range}</code></td>
                        <td><Badge tone={r.status === 'identical' ? 'ok' : r.status === 'not-in-images' ? 'muted' : 'warn'}>{r.status}</Badge></td>
                        <td className="num">{r.changedBytes}</td><td className="num">{r.sectors}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Deployment Explorer
// ---------------------------------------------------------------------------------------------

type ViewId = 'source' | 'artifacts' | 'flash';

/** Right-sidebar panel `sdk.deployment`: Source layout, Build artifacts and Flash map views with the Build / Inspect / Emulate / Validate / Backup / Deploy / Restore actions (disabled with the reason when the tool behind them is not available). */
export function DeploymentExplorer() {
  const project = useProject();
  const tools = useRegisteredTools();
  const [view, setView] = useState<ViewId>('source');
  const [reloadKey, setReloadKey] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: 'ok' | 'error' | 'info'; text: string } | null>(null);
  const status = useTool<BuildStatus>(project ? 'build.status' : null, {}, [reloadKey, project?.id]);
  const hasPackage = !!status.data?.last?.package;
  const building = busy === 'build' || !!status.data?.running;
  const can = actionAvailability(tools, { projectOpen: !!project, hasPackage, building });

  const run = useCallback(async (id: string, tool: string, input: unknown, done: (data: any) => string) => {
    setBusy(id);
    setMessage(null);
    const r = await invokeTool<any>(tool, input);
    setBusy(null);
    setReloadKey((k) => k + 1);
    setMessage(r.ok ? { tone: 'ok', text: done(r.data) } : { tone: 'error', text: `${r.error.message}${r.error.hint ? ` — ${r.error.hint}` : ''}` });
    return r;
  }, []);

  const actions: Array<{ id: keyof typeof can; label: string; icon: ReactNode; onClick: () => void }> = [
    { id: 'build', label: 'Build', icon: <Hammer size={13} />, onClick: () => void run('build', 'build.run', {}, (d: BuildSummary) => { setView('artifacts'); return d.ok ? `Built ${d.package?.path} (${formatBytes(d.package?.bytes)}, ${d.executed.compiled} compiled, ${d.executed.compileCached} cached).` : `Build failed: ${d.errors} error(s). See the Build Log.`; }) },
    { id: 'inspect', label: 'Inspect', icon: <Search size={13} />, onClick: () => { setView('flash'); void run('inspect', 'package.inspect', {}, (d) => `${d.path}: identity ${d.identity}, ${d.entries.length} entries, ${formatBytes(d.bytes)}, sha256 ${String(d.sha256).slice(0, 12)}…`); } },
    { id: 'emulate', label: 'Emulate', icon: <Play size={13} />, onClick: () => void run('emulate', 'twin.open', { source: 'project-build' }, () => 'Opened the build output in the Twin (instruction-level emulation).') },
    { id: 'validate', label: 'Validate', icon: <ShieldCheck size={13} />, onClick: () => void run('validate', 'package.inspect', {}, (d) => (d.valid ? `Package verified: every CRC matches, app image ${d.flashImage.appImage ? 'present' : 'missing'}, ${d.warnings.length} warning(s).` : `Package is NOT valid: ${d.warnings[0] ?? 'a CRC does not match'}`)) },
    { id: 'backup', label: 'Backup', icon: <HardDriveDownload size={13} />, onClick: () => void run('backup', 'device.backup', {}, () => 'Device backup finished. See the Device panel for the file.') },
    { id: 'deploy', label: 'Deploy', icon: <HardDriveUpload size={13} />, onClick: () => void run('deploy', 'device.preflight', { path: status.data?.last?.package?.path }, () => 'Preflight passed. Confirm the flash in the Device panel: writing to hardware always needs your approval.') },
    { id: 'restore', label: 'Restore', icon: <RotateCcw size={13} />, onClick: () => void run('restore', 'device.restore', {}, () => 'Restore finished.') },
  ];

  return (
    <div className="fm-sdk-panel" data-panel="sdk.deployment">
      <div className="fm-sdk-actions">
        {actions.map((a) => (
          <Button key={a.id} icon={a.icon} disabled={!can[a.id].enabled || busy !== null} title={can[a.id].reason ?? a.label} onClick={a.onClick} variant={a.id === 'build' ? 'primary' as never : undefined} data-action={a.id}>
            {a.label}
          </Button>
        ))}
      </div>
      {building && <ProgressBar value={status.data?.progress && status.data.progress.total ? status.data.progress.done / status.data.progress.total : null} label={status.data?.progress?.step ?? 'Building…'} />}
      {message && <div className={cx('fm-sdk-msg', message.tone === 'error' ? 'is-error' : message.tone === 'ok' ? 'is-ok' : undefined)}>{message.text}</div>}
      <Tabs<ViewId> active={view} onChange={setView} tabs={[
        { id: 'source', label: 'Source layout', title: 'Real files and project items that become the firmware' },
        { id: 'artifacts', label: 'Build artifacts', badge: status.data?.last ? (status.data.last.ok ? undefined : '!') : undefined, title: 'Objects, ELF, linker map, binary and the final package' },
        { id: 'flash', label: 'Flash map', title: 'The physical flash, to scale' },
      ]} />
      {view === 'source' && <SourceView reloadKey={reloadKey} />}
      {view === 'artifacts' && <ArtifactsView status={status.data} reloadKey={reloadKey} />}
      {view === 'flash' && <FlashView hasPackage={hasPackage} reloadKey={reloadKey} />}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Build log
// ---------------------------------------------------------------------------------------------

interface DiagnosticsResult { ok: boolean; errors: number; warnings: number; total: number; diagnostics: DiagnosticView[] }

/** List of build diagnostics as file:line:col, severity, message and hint; picking one reports its location. */
export function DiagnosticList({ items, onPick }: { items: readonly DiagnosticView[]; onPick?: (ref: string, d: DiagnosticView) => void }) {
  if (!items.length) return <div className="fm-sdk-msg is-ok">No errors or warnings.</div>;
  return (
    <ul className="fm-sdk-diags">
      {items.map((d, i) => {
        const ref = diagnosticRef(d);
        return (
          <li key={i} className={cx('fm-sdk-diag', `is-${d.severity}`)} role={ref ? 'button' : undefined} tabIndex={ref ? 0 : undefined}
            onClick={() => ref && onPick?.(ref, d)} onKeyDown={(e) => { if (ref && (e.key === 'Enter' || e.key === ' ')) onPick?.(ref, d); }}>
            <span className="fm-sdk-diag-sev">{d.severity === 'error' ? <AlertTriangle size={12} /> : null} {d.severity}</span>
            <span className="fm-sdk-diag-loc">{ref ?? 'linker / packager'}</span>
            <span className="fm-sdk-diag-msg">{d.message}</span>
            {d.hint && <span className="fm-sdk-diag-hint">{d.hint}</span>}
          </li>
        );
      })}
    </ul>
  );
}

/** Bottom panel `sdk.buildLog`: status of the running / last build and its diagnostics. */
export function BuildLogPanel() {
  const project = useProject();
  const [reloadKey, setReloadKey] = useState(0);
  const [lines, setLines] = useState<string[]>([]);
  const [progress, setProgress] = useState<{ fraction: number; message?: string } | null>(null);
  const status = useTool<BuildStatus>(project ? 'build.status' : null, {}, [reloadKey, project?.id]);
  const diags = useTool<DiagnosticsResult>(status.data?.last ? 'build.diagnostics' : null, { limit: 200 }, [reloadKey, status.data?.last?.startedAt]);
  const select = useSelection((s) => s.selectFile);
  useBridgeEvent('tool:progress', (p) => {
    if (p.tool !== 'build.run') return;
    setProgress({ fraction: p.fraction, message: p.message });
    if (p.fraction >= 1) { setProgress(null); setReloadKey((k) => k + 1); }
    if (p.fraction === 0) setLines([]);
  });
  useBridgeEvent('tool:log', (p) => {
    if (p.tool !== 'build.run') return;
    setLines((l) => [...l.slice(-400), p.message]);
  });
  if (!project) return <EmptyState icon={<Hammer size={20} />} title="No project open">The build log appears here.</EmptyState>;
  const last = status.data?.last;
  return (
    <div className="fm-sdk-panel" data-panel="sdk.buildLog">
      <div className="fm-sdk-loghead">
        {last ? (last.ok ? <Badge tone="ok">build ok</Badge> : <Badge tone="danger">build failed</Badge>) : <Badge tone="muted">not built</Badge>}
        {last && <span className="fm-sdk-dim">{last.errors} error(s), {last.warnings} warning(s) · {last.durationMs} ms · {last.executed.compiled} compiled / {last.executed.compileCached} cached</span>}
        <span className="fm-sdk-spacer" />
        <Button onClick={() => setReloadKey((k) => k + 1)} title="Reload the build status and diagnostics">Refresh</Button>
      </div>
      {progress && <ProgressBar value={progress.fraction} label={progress.message} />}
      <div className="fm-sdk-logbody">
        <div className="fm-sdk-scroll">
          <DiagnosticList items={diags.data?.diagnostics ?? last?.firstErrors ?? []} onPick={(ref) => select(ref)} />
        </div>
        <pre className="fm-sdk-steps fm-sdk-scroll" aria-label="Build steps">{lines.length ? lines.join('\n') : 'Steps of the running build are listed here.'}</pre>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Registration + styles
// ---------------------------------------------------------------------------------------------

/** Register the SDK panels (Deployment explorer on the right, Build Log at the bottom) in every workspace. */
export function registerSdkUi(): void {
  registerPanel({ id: 'sdk.deployment', title: 'Deployment', component: DeploymentExplorer, location: 'right', workspaces: '*', order: 10 });
  registerPanel({ id: 'sdk.buildLog', title: 'Build Log', component: BuildLogPanel, location: 'bottom', workspaces: '*', order: 20 });
}

/** Styles of the SDK panels (scoped by `fm-sdk-` class names); injected once by the app shell. */
export const sdkCss = `
.fm-sdk-panel { display: flex; flex-direction: column; height: 100%; min-height: 0; font: 12px/1.4 var(--fm-font, system-ui, sans-serif); color: inherit; }
.fm-sdk-actions { display: flex; flex-wrap: wrap; gap: 4px; padding: 6px; border-bottom: 1px solid var(--fm-border); }
.fm-sdk-scroll { overflow: auto; flex: 1; min-height: 0; }
.fm-sdk-card { margin: 6px; padding: 6px 8px; border: 1px solid var(--fm-border); border-radius: 4px; background: var(--fm-panel-2, rgba(127,127,127,.06)); }
.fm-sdk-card-title { display: flex; align-items: center; gap: 6px; font-weight: 600; margin-bottom: 4px; }
.fm-sdk-row { display: grid; grid-template-columns: 96px 1fr; gap: 8px; padding: 1px 0; }
.fm-sdk-k { color: var(--fm-muted); }
.fm-sdk-v { min-width: 0; overflow-wrap: anywhere; }
.fm-sdk-dim { color: var(--fm-muted); }
.fm-sdk-hash { font-family: var(--fm-mono, ui-monospace, monospace); font-size: 11px; }
.fm-sdk-msg { margin: 6px; padding: 4px 8px; border-left: 3px solid var(--fm-border); color: var(--fm-muted); }
.fm-sdk-msg.is-error { border-color: var(--fm-danger); color: var(--fm-danger); }
.fm-sdk-msg.is-warn { border-color: var(--fm-warn); color: var(--fm-warn); }
.fm-sdk-msg.is-ok { border-color: var(--fm-ok); color: inherit; }
.fm-sdk-inline { display: flex; gap: 6px; align-items: center; }
.fm-sdk-inline > :first-child { flex: 1; }
.fm-sdk-table { width: calc(100% - 12px); margin: 4px 6px; border-collapse: collapse; font-size: 11px; }
.fm-sdk-table th { text-align: left; font-weight: 500; color: var(--fm-muted); border-bottom: 1px solid var(--fm-border); padding: 2px 6px 2px 0; }
.fm-sdk-table td { padding: 2px 6px 2px 0; border-bottom: 1px solid var(--fm-border); vertical-align: top; }
.fm-sdk-table .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.fm-sdk-table tr.is-unknown td { color: var(--fm-muted); }
.fm-sdk-flashbar { position: relative; height: 34px; margin: 6px; border: 1px solid var(--fm-border); border-radius: 3px; overflow: hidden; background: rgba(127,127,127,.1); }
.fm-sdk-seg { position: absolute; top: 0; bottom: 0; box-sizing: border-box; border-right: 1px solid rgba(0,0,0,.35); overflow: hidden; display: flex; align-items: center; justify-content: center; font-size: 10px; white-space: nowrap; color: #fff; }
.fm-sdk-seg.is-boot-head, .fm-sdk-key.is-boot-head { background: #8a5cf6; }
.fm-sdk-seg.is-app-area, .fm-sdk-key.is-app-area { background: var(--fm-accent, #2f81f7); }
.fm-sdk-seg.is-storage, .fm-sdk-key.is-storage { background: #2da44e; }
.fm-sdk-seg.is-reserved, .fm-sdk-key.is-reserved { background: #b08800; }
.fm-sdk-seg.is-unknown, .fm-sdk-key.is-unknown { background: repeating-linear-gradient(45deg, rgba(127,127,127,.55) 0 4px, rgba(127,127,127,.15) 4px 8px); color: inherit; }
.fm-sdk-seg.is-outside { opacity: .6; }
.fm-sdk-seg.is-protected, .fm-sdk-key.is-protected { box-shadow: inset 0 0 0 2px var(--fm-danger, #f85149); }
.fm-sdk-legend { display: flex; flex-wrap: wrap; gap: 4px 10px; align-items: center; margin: 0 6px 4px; color: var(--fm-muted); font-size: 11px; }
.fm-sdk-key { display: inline-block; width: 10px; height: 10px; border-radius: 2px; margin-right: 3px; vertical-align: -1px; }
.fm-sdk-loghead { display: flex; align-items: center; gap: 8px; padding: 4px 8px; border-bottom: 1px solid var(--fm-border); }
.fm-sdk-spacer { flex: 1; }
.fm-sdk-logbody { display: grid; grid-template-columns: minmax(0, 3fr) minmax(0, 2fr); flex: 1; min-height: 0; }
.fm-sdk-steps { margin: 0; padding: 6px 8px; border-left: 1px solid var(--fm-border); font: 11px/1.45 var(--fm-mono, ui-monospace, monospace); white-space: pre-wrap; color: var(--fm-muted); }
.fm-sdk-diags { list-style: none; margin: 0; padding: 0; }
.fm-sdk-diag { display: grid; grid-template-columns: 70px minmax(120px, 220px) 1fr; gap: 2px 8px; padding: 3px 8px; border-bottom: 1px solid var(--fm-border); }
.fm-sdk-diag[role="button"] { cursor: pointer; }
.fm-sdk-diag[role="button"]:hover, .fm-sdk-diag:focus-visible { background: var(--fm-panel-2, rgba(127,127,127,.08)); outline: none; }
.fm-sdk-diag-sev { text-transform: uppercase; font-size: 10px; letter-spacing: .04em; display: flex; align-items: center; gap: 4px; }
.fm-sdk-diag.is-error .fm-sdk-diag-sev { color: var(--fm-danger); }
.fm-sdk-diag.is-warning .fm-sdk-diag-sev { color: var(--fm-warn); }
.fm-sdk-diag.is-note .fm-sdk-diag-sev { color: var(--fm-muted); }
.fm-sdk-diag-loc { font-family: var(--fm-mono, ui-monospace, monospace); font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.fm-sdk-diag-hint { grid-column: 3; color: var(--fm-muted); }
`;

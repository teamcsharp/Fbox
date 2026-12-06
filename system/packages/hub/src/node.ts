/**
 * @fm1box/hub/node — main-process firmware acquisition service and its tools.
 *
 * All HTTP goes through host.fetch (strict-offline / LAN policy, audited). Everything fetched or imported
 * is untrusted data: it is hashed, sniffed, parsed and stored — never executed.
 */
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, extname, join, relative, sep } from 'node:path';
import { strToU8, zipSync } from 'fflate';
import { z } from 'zod';
import { cmd, getHardwareProfile, type FirmwareRef } from '@fm1box/project-model';
import { defineTool, fail, ToolFailure, type HostServices, type ToolContext, type ToolDef, type ToolRegistry } from '@fm1box/tools';
import {
  DENIED_HOSTS, HUB_ATTRIBUTION, KNOWN_OFFICIAL_PACKAGES, forbiddenUrlReason, isAutomatedDownloadHost, isPrivateVendorFile, normalizeHubCatalog, normalizeSourcesSnapshot,
} from './catalog';
import { compareDocs, outlineOf, parseMarkdown, type DocInput } from './docs';
import { collectDocumentTree, htmlDocument, type DocumentTree } from './doc-tree';
import { describeFwsc, FwscError, fwscEntryData, hexDump, parseFwsc, protectionApplies, type FwscPackage } from './fwsc';
import { atomicWrite, FileKv, hashFile, Library, readJson, resolveInside, resumableDownload, sha256Hex, type CatalogFile } from './library';
import {
  CAPABILITY_INFO, emptyLinks, emptyVersion, hashMatchMessage, importStatusOf, isValidRepo, provenance, recordFileKey, recordId, slugify, SOURCE_IDS, SOURCE_LABEL, strongerVerification, summarize, verificationFor,
  type DocRef, type FirmwareRecord, type FirmwareSummary, type FirmwareVersion, type HashOrigin, type PackageRef, type PackageVerification, type SourceId,
} from './model';
import { ArchiveError, commonTopDirectory, DEFAULT_ARCHIVE_LIMITS, listZip, readZipEntry, sniffContent, unsafePathReason, validateArchive, type ArchiveLimits, type Sniffed } from './safety';
import { CatalogIndex, type SearchQuery } from './search';
import { fixtureRewrite, MediaService, type MediaServiceOptions } from './media-node';
import { MAKER_OWNERSHIP_NOTE, setFirmwareMediaLookup, type FirmwareMedia } from './media';
import {
  describeRepo, FIRMWARE_SOURCES, formatWhen, GithubClient, githubRecord, githubVersions, guardedFetch, HubError, limiterState, mergeVersions, resolveCommit, sourceArchiveUrl, userAgentFor,
  type SourceContext,
} from './sources';

const CATALOG_SOURCES: SourceId[] = ['firmware-hub', 'fm1-editor', 'm-vave'];
const MIB = 1024 * 1024;

export interface HubServiceOptions {
  appVersion?: string;
  now?: () => number;
  /** Extra directories searched for the bundled discovery snapshots (first-run seed). `<resourcesDir>/hub` is always searched. */
  seedDirs?: string[];
  maxPackageBytes?: number;
  maxArchiveBytes?: number;
  maxImportBytes?: number;
  archiveLimits?: ArchiveLimits;
  downloadAttempts?: number;
  /** Options of the maker imagery cache (tests shorten the per-host interval). */
  media?: Partial<MediaServiceOptions>;
}

interface Progress {
  signal?: AbortSignal;
  progress?: (fraction: number, message?: string) => void;
}

const normVersion = (s: string | null | undefined): string => (s ?? '').replace(/^v(?=\d)/i, '').toLowerCase();
const sameVersion = (a: FirmwareVersion, b: FirmwareVersion): boolean => (!!a.tag && !!b.tag && a.tag === b.tag) || normVersion(a.version) === normVersion(b.version);

function overlay(cat: FirmwareRecord, loc: FirmwareRecord | undefined): FirmwareRecord {
  if (!loc) return cat;
  const used = new Set<FirmwareVersion>();
  const versions = cat.versions.map((v) => {
    const l = loc.versions.find((x) => sameVersion(x, v));
    if (!l) return v;
    used.add(l);
    return { ...v, package: l.package, sourcePath: l.sourcePath, sourceRev: l.sourceRev ?? v.sourceRev, pinned: l.pinned, identity: l.identity ?? v.identity };
  });
  for (const l of loc.versions) if (!used.has(l) && (l.package || l.sourcePath || l.pinned)) versions.push(l);
  const docs = [...loc.docs, ...cat.docs.filter((d) => !loc.docs.some((x) => x.id === d.id))];
  const out: FirmwareRecord = {
    ...cat, versions, docs, lastVerifiedAt: loc.lastVerifiedAt,
    screenshots: cat.screenshots.map((s) => ({ ...s, cached: loc.screenshots.find((x) => x.url === s.url)?.cached ?? null })),
  };
  out.importStatus = importStatusOf(out);
  return out;
}

function decodeText(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    // M-VAVE's release notes are GB18030.
    try { return new TextDecoder('gb18030').decode(bytes); } catch { return new TextDecoder('latin1').decode(bytes); }
  }
}

const DOC_NAME = /^(readme|changelog|changes|history|release[-_ ]?notes?|license|licence|copying|notice|third[-_]party|manual|guide|cheat[-_ ]?sheet|faq|install|usage)([-_. ].*)?$/i;
const DOC_EXT = /\.(md|markdown|txt|rst|pdf|docx|html?)$/i;
function docKind(name: string): DocRef['kind'] {
  const n = name.toLowerCase();
  if (/^readme/.test(n)) return 'readme';
  if (/^(changelog|changes|history|release)/.test(n)) return 'changelog';
  if (/^(license|licence|copying|notice|third)/.test(n)) return 'license';
  if (/manual|guide|cheat/.test(n)) return 'manual';
  return 'doc';
}
function docFormat(name: string, sniffed: Sniffed['type']): DocRef['format'] {
  if (sniffed === 'pdf') return 'pdf';
  if (/\.docx$/i.test(name) && sniffed === 'zip') return 'docx';
  if (sniffed === 'html') return 'html';
  if (sniffed === 'text') return /\.(md|markdown)$/i.test(name) || /^readme$/i.test(name) ? 'markdown' : 'text';
  return 'binary';
}

export class HubService {
  private libraryObservers=new Set<(id:string)=>void>();
  /** Observe persisted library changes. Callbacks must enqueue work; failures never invalidate acquisition. Returns an unsubscribe function. */
  onLibraryChange(listener:(id:string)=>void):()=>void {this.libraryObservers.add(listener);return ()=>this.libraryObservers.delete(listener);}
  readonly lib: Library;
  readonly ctx: SourceContext;
  /** Maker imagery cache (pictures, logos, taglines, README text) under host.cacheDir('hub-media'). */
  readonly media: MediaService;
  private catalogs = new Map<SourceId, CatalogFile>();
  private local = new Map<string, FirmwareRecord>();
  private index = new CatalogIndex();
  private now: () => number;
  private opts: Required<Pick<HubServiceOptions, 'maxPackageBytes' | 'maxArchiveBytes' | 'maxImportBytes' | 'archiveLimits' | 'downloadAttempts'>>;
  private seedDirs: string[];

  constructor(readonly host: HostServices, options: HubServiceOptions = {}) {
    this.now = options.now ?? Date.now;
    this.opts = {
      maxPackageBytes: options.maxPackageBytes ?? 4 * MIB,
      maxArchiveBytes: options.maxArchiveBytes ?? 256 * MIB,
      maxImportBytes: options.maxImportBytes ?? 256 * MIB,
      archiveLimits: options.archiveLimits ?? DEFAULT_ARCHIVE_LIMITS,
      downloadAttempts: options.downloadAttempts ?? 4,
    };
    this.lib = new Library(host.cacheDir('firmware'));
    const kv = new FileKv(this.lib.root);
    const userAgent = userAgentFor(options.appVersion ?? '0.1.0');
    const github = new GithubClient({ host, kv, now: this.now, userAgent });
    this.ctx = { host, kv, now: this.now, userAgent, github };
    // e2e only: serve maker imagery from a loopback fixture server; policy decisions still use the real URLs.
    const fx = process.env.FM1BOX_E2E === '1' && process.env.FM1BOX_HUB_MEDIA_BASE ? fixtureRewrite(process.env.FM1BOX_HUB_MEDIA_BASE) : null;
    this.media = new MediaService(host, { userAgent, now: this.now, github, rewrite: fx?.rewrite ?? null, unrewrite: fx?.unrewrite ?? null, ...options.media });
    // The docs firmware-card style asks for credits of firmwares a document names (text only: exports never embed imagery).
    setFirmwareMediaLookup((n) => this.media.cardFacts(n));
    this.seedDirs = [...(options.seedDirs ?? []), join(host.resourcesDir, 'hub')];
    this.load();
  }

  // -- catalogue state ---------------------------------------------------------------------------

  private load(): void {
    for (const r of this.lib.listEntries()) this.local.set(r.id, r);
    for (const s of CATALOG_SOURCES) {
      const c = this.lib.readCatalog(s);
      if (c) this.catalogs.set(s, c);
    }
    this.loadSeeds();
    this.rebuild();
  }

  /** First run: the bundled discovery snapshots stand in until a source has been read from the network. */
  private loadSeeds(): void {
    const find = (name: string): string | null => this.seedDirs.map((d) => join(d, name)).find((p) => existsSync(p)) ?? null;
    if (!this.catalogs.has('firmware-hub')) {
      const p = find('firmware-hub-catalog.json');
      const j = p ? readJson<Record<string, unknown>>(p) : null;
      if (j) {
        try {
          const cat = normalizeHubCatalog(j);
          this.catalogs.set('firmware-hub', { source: 'firmware-hub', fetchedAt: typeof j.fetchedAt === 'string' ? j.fetchedAt : null, origin: 'seed', entries: cat.records });
        } catch (err) { this.host.log('warn', 'hub', `Bundled hub snapshot is unusable: ${err instanceof Error ? err.message : String(err)}`); }
      }
    }
    if (!this.catalogs.has('fm1-editor') || !this.catalogs.has('m-vave')) {
      const p = find('firmware-sources-catalog.json');
      const j = p ? readJson<unknown>(p) : null;
      if (j) {
        const s = normalizeSourcesSnapshot(j);
        if (!this.catalogs.has('fm1-editor') && s.fm1Editor.length) this.catalogs.set('fm1-editor', { source: 'fm1-editor', fetchedAt: s.fetchedAt || null, origin: 'seed', entries: s.fm1Editor });
        if (!this.catalogs.has('m-vave') && s.mvave.length) this.catalogs.set('m-vave', { source: 'm-vave', fetchedAt: s.fetchedAt || null, origin: 'seed', entries: s.mvave });
      }
    }
  }

  private rebuild(): void {
    const merged = new Map<string, FirmwareRecord>();
    for (const s of CATALOG_SOURCES) {
      for (const e of this.catalogs.get(s)?.entries ?? []) merged.set(e.id, overlay(e, this.local.get(e.id)));
    }
    for (const [id, loc] of this.local) {
      if (merged.has(id)) continue;
      // Was listed by a catalogue source and is no longer: keep the cached copy usable, stop offering it.
      const withdrawn = CATALOG_SOURCES.includes(loc.source) && this.catalogs.has(loc.source);
      merged.set(id, withdrawn ? { ...loc, importStatus: 'withdrawn', tags: loc.tags.includes('withdrawn') ? loc.tags : [...loc.tags, 'withdrawn'] } : { ...loc, importStatus: importStatusOf(loc) });
    }
    this.index.replaceAll([...merged.values()]);
  }

  /** Persist a firmware record, refresh its catalog entry and notify acquisition observers without allowing their failures to break imports. */
  private save(rec: FirmwareRecord): FirmwareRecord {
    const out = { ...rec, importStatus: importStatusOf(rec, rec.importStatus === 'withdrawn') };
    this.lib.writeEntry(out);
    this.local.set(out.id, out);
    this.index.upsert(out);
    for(const listener of this.libraryObservers)try{listener(out.id);}catch{/* acquisition remains successful */}
    return out;
  }

  get(id: string): FirmwareRecord {
    const r = this.index.get(id);
    if (!r) throw new HubError('not_found', `No firmware with id "${id}".`, { hint: 'Use hub.search to find ids (they look like hub:felucca, editor:skiff, mvave:fm-1-stock-firmware, github:owner/repo, local:…).' });
    return r;
  }

  private findVersion(rec: FirmwareRecord, version?: string | null): FirmwareVersion {
    if (!version) {
      const v = rec.versions.find((x) => x.pinned) ?? rec.versions[0];
      if (!v) throw new HubError('not_found', `${rec.name} lists no version.`, { hint: rec.links.install ?? rec.links.site ? `Its maker's page is ${rec.links.install ?? rec.links.site}.` : undefined });
      return v;
    }
    const want = normVersion(version);
    const all = [...rec.versions, ...(this.ctx.kv.get<{ versions: FirmwareVersion[] }>(`versions:${rec.id}`)?.versions ?? [])];
    const v = all.find((x) => normVersion(x.version) === want || x.tag === version || x.identity === version);
    if (!v) throw new HubError('not_found', `${rec.name} has no version "${version}" in the catalogue or cached release history.`, { hint: 'Call hub.versions to load the release history first.' });
    return v;
  }

  // -- sources / status ----------------------------------------------------------------------------

  sources(): Array<Record<string, unknown>> {
    const now = this.now();
    return SOURCE_IDS.map((id) => {
      const src = FIRMWARE_SOURCES[id];
      const cat = this.catalogs.get(id);
      const lim = src.rules.minRefreshIntervalMs > 0 ? limiterState(this.ctx.kv, id, src.rules.minRefreshIntervalMs, now) : null;
      return {
        id, label: src.label, rules: src.rules.summary, downloads: src.rules.downloads, attribution: src.rules.attribution,
        entries: this.index.search({ source: id, limit: 1 }).total,
        catalog: cat ? { origin: cat.origin, fetchedAt: cat.fetchedAt } : null,
        refreshable: src.rules.minRefreshIntervalMs > 0,
        lastRefreshAt: lim?.lastAttemptAt ? new Date(lim.lastAttemptAt).toISOString() : null,
        nextRefreshAllowedAt: lim && !lim.allowed && lim.nextAllowedAt ? new Date(lim.nextAllowedAt).toISOString() : null,
      };
    });
  }

  status(): Record<string, unknown> {
    const now = this.now();
    const gh = this.ctx.github.status();
    const size = this.lib.size();
    return {
      offline: this.host.isOffline(),
      userAgent: this.ctx.userAgent,
      sources: this.sources().map((s) => ({ id: s.id, entries: s.entries, catalog: s.catalog, lastRefreshAt: s.lastRefreshAt, nextRefreshAllowedAt: s.nextRefreshAllowedAt, refreshAllowedNow: s.refreshable ? s.nextRefreshAllowedAt === null : null })),
      github: {
        limit: gh.limit, remaining: gh.remaining,
        resetAt: gh.resetAt ? new Date(gh.resetAt).toISOString() : null,
        rateLimitedUntil: gh.limitedUntil ? new Date(gh.limitedUntil).toISOString() : null,
        message: gh.limitedUntil ? `rate limited until ${formatWhen(gh.limitedUntil, now)}` : null,
      },
      cache: { bytes: size.bytes, files: size.files, root: this.lib.root, downloaded: [...this.local.values()].filter((r) => r.versions.some((v) => v.package || v.sourcePath)).length },
      deniedHosts: Object.keys(DENIED_HOSTS),
      attribution: HUB_ATTRIBUTION,
    };
  }

  // -- refresh ----------------------------------------------------------------------------------------

  /**
   * Read a source's listing. The per-source minimum interval is enforced here from persisted state; no input
   * can shorten it. Inside the window the cached catalogue is served and the reply says when the next read is allowed.
   */
  async refresh(source: SourceId): Promise<Record<string, unknown>> {
    const src = FIRMWARE_SOURCES[source];
    if (src.rules.minRefreshIntervalMs === 0) {
      return { source, status: 'cached', entries: this.index.search({ source, limit: 1 }).total, message: (await src.refreshCatalog(this.ctx)).message, nextRefreshAllowedAt: null };
    }
    const have = this.catalogs.get(source);
    const r = await src.refreshCatalog(this.ctx, { haveCache: !!have && have.origin === 'network' });
    if (r.entries) {
      this.catalogs.set(source, { source, fetchedAt: new Date(r.fetchedAt ?? this.now()).toISOString(), origin: 'network', entries: r.entries });
      this.lib.writeCatalog(this.catalogs.get(source)!);
      this.rebuild();
    }
    return {
      source, status: r.status, entries: this.index.search({ source, limit: 1 }).total, message: r.message,
      fetchedAt: have || r.entries ? this.catalogs.get(source)?.fetchedAt ?? null : null,
      catalogOrigin: this.catalogs.get(source)?.origin ?? null,
      nextRefreshAllowedAt: r.nextAllowedAt ? new Date(r.nextAllowedAt).toISOString() : null,
    };
  }

  // -- search -----------------------------------------------------------------------------------------

  search(q: SearchQuery): { total: number; items: FirmwareSummary[]; facets: unknown; tookMs: number } {
    const r = this.index.search(q);
    return { total: r.total, items: r.ids.map((id) => summarize(this.index.get(id)!)), facets: r.facets, tookMs: r.tookMs };
  }

  /** Versions known without the network: the catalogue's plus the cached release history. */
  versions(id: string): { id: string; versions: FirmwareVersion[]; stale: boolean; source: 'catalogue' | 'release-history'; historyLoadedAt: string | null; canLoadHistory: boolean; note: string | null } {
    const rec = this.get(id);
    const cached = this.ctx.kv.get<{ at: number; versions: FirmwareVersion[] }>(`versions:${id}`);
    if (!rec.repo || !cached) {
      return { id, versions: rec.versions, stale: false, source: 'catalogue', historyLoadedAt: null, canLoadHistory: !!rec.repo, note: rec.repo ? 'Only the listed version is shown; the release history has not been loaded yet.' : null };
    }
    const at = new Date(cached.at).toISOString();
    return { id, versions: mergeVersions(rec.versions, cached.versions), stale: false, source: 'release-history', historyLoadedAt: at, canLoadHistory: true, note: `Release history loaded ${at.slice(0, 16).replace('T', ' ')} UTC.` };
  }

  /** Read the maker's release history (one GitHub API request when the cached copy is older than an hour). */
  async loadHistory(id: string): Promise<ReturnType<HubService['versions']>> {
    const rec = this.get(id);
    if (!rec.repo) return this.versions(id);
    const r = await FIRMWARE_SOURCES[rec.source].listVersions(this.ctx, rec);
    this.ctx.kv.set(`versions:${id}`, { at: this.now(), versions: r.versions });
    const out = this.versions(id);
    return r.stale ? { ...out, stale: true, note: 'GitHub could not be asked (rate limit); showing the last cached history.' } : out;
  }

  // -- download -----------------------------------------------------------------------------------------

  private packageRef(sha256: string, size: number, fileName: string | null, verifiedBy: PackageVerification, sniffed: Sniffed, identity: string | null, hashOrigin: HashOrigin | null = null): PackageRef {
    return { sha256, size, path: `blobs/${sha256}`, fileName, identity, format: sniffed.type, verifiedBy, verifiedAt: new Date(this.now()).toISOString(), hashOrigin };
  }

  private attach(rec: FirmwareRecord, version: FirmwareVersion, ref: PackageRef): FirmwareRecord {
    const versions = rec.versions.some((v) => sameVersion(v, version))
      ? rec.versions.map((v) => (sameVersion(v, version) ? { ...v, package: ref, identity: ref.identity ?? v.identity } : v))
      : [...rec.versions, { ...version, package: ref, identity: ref.identity ?? version.identity }];
    return this.save({ ...rec, versions, lastVerifiedAt: ref.verifiedAt });
  }

  async download(id: string, version: string | null, p: Progress = {}): Promise<Record<string, unknown>> {
    const rec = this.get(id);
    if (rec.importStatus === 'withdrawn') throw new HubError('withdrawn', `${rec.name} is no longer listed by ${SOURCE_LABEL[rec.source]}; fBox does not offer it for download any more.`, { hint: 'Copies already in the library stay available.', retryable: false });
    const v = this.findVersion(rec, version);
    const what = `Downloading ${rec.name} ${v.version}`;
    const warnings: string[] = [];
    if (rec.compatibility.flashChip === 'old') warnings.push('Marked "chip: old" by the hub: never install it on an FM-1 with the newer flash chip (JEDEC 0xB36014).');
    if (v.beta) warnings.push('This version is marked beta / pre-release.');
    if (!v.hubChecked && rec.source === 'firmware-hub') warnings.push('This version was not checked by the Firmware Hub (only its newest listed release is).');
    if (v.package && this.lib.hasBlob(v.package.sha256)) {
      return { id, version: v.version, alreadyDownloaded: true, sha256: v.package.sha256, size: v.package.size, identity: v.package.identity, verifiedBy: v.package.verifiedBy, path: this.lib.abs(v.package.path), warnings };
    }
    let sha256: string;
    let size: number;
    let verifiedBy: PackageVerification;
    let note: string | null = null;
    let resumedFrom = 0;
    let fileName = v.expected.fileName;
    if (v.expected.sha256 && this.lib.hasBlob(v.expected.sha256)) {
      // Already in the content-addressed store (another entry lists the same file): re-verify, no network.
      const d = await hashFile(this.lib.blobPath(v.expected.sha256));
      if (d.sha256 !== v.expected.sha256) throw new HubError('hash_mismatch', `${what}: the cached blob no longer matches its name; remove it and download again.`);
      sha256 = d.sha256;
      size = statSync(this.lib.blobPath(sha256)).size;
      verifiedBy = verificationFor(rec.source, v);
    } else {
      const plan = await FIRMWARE_SOURCES[rec.source].resolveDownload(this.ctx, rec, v);
      p.progress?.(0.03, `Resolved ${plan.fileName}`);
      const res = await resumableDownload(this.lib, {
        url: plan.url, key: `${rec.id}@${v.version}|${plan.url}`, expectedSha256: plan.sha256, expectedMd5: plan.md5, expectedSize: plan.size,
        maxBytes: this.opts.maxPackageBytes, signal: p.signal, attempts: this.opts.downloadAttempts, what,
        fetch: (url, init) => guardedFetch(this.ctx, url, init, 'download', what),
        onProgress: (got, total) => p.progress?.(total ? 0.03 + 0.92 * Math.min(1, got / total) : 0.5, total ? `${got} / ${total} bytes` : `${got} bytes`),
      });
      sha256 = res.sha256; size = res.size; verifiedBy = plan.verifiedBy; note = plan.note; resumedFrom = res.resumedFrom; fileName = plan.fileName;
    }
    // The file is a firmware package: it must parse, and its identity must be consistent with what was promised.
    const bytes = this.lib.readBlob(sha256);
    const sniffed = sniffContent(bytes);
    let identity: string | null = null;
    const reject = async (code: 'invalid_package' | 'hash_mismatch', message: string): Promise<never> => {
      const tmp = this.lib.path('partial', `${sha256}.rejected`);
      writeFileSync(tmp, bytes);
      const referenced = [...this.local.values()].some((r) => r.versions.some((x) => x.package?.sha256 === sha256));
      if (!referenced) rmSync(this.lib.blobPath(sha256), { force: true });
      const where = await this.lib.quarantine(tmp, { actualSha256: sha256, reason: message, id, version: v.version });
      throw new HubError(code, `${what}: ${message} The file was quarantined and not imported.`, { retryable: false, details: { quarantined: where } });
    };
    if (sniffed.type !== 'fwsc') await reject('invalid_package', `the downloaded file is not a .fwsc package (${sniffed.detail}).`);
    try {
      identity = parseFwsc(bytes).identity;
    } catch (err) {
      await reject('invalid_package', `the package does not pass its own checks (${err instanceof Error ? err.message : String(err)}).`);
    }
    const known = identity ? KNOWN_OFFICIAL_PACKAGES[identity] : undefined;
    let hashOrigin: HashOrigin | null = v.expected.sha256 === sha256 ? v.expected.origin ?? null : null;
    if (known && rec.kind === 'official') {
      if (known.sha256 !== sha256) await reject('hash_mismatch', `it identifies as ${identity} but its SHA-256 is not the one recorded for that official build.`);
      // A hash M-VAVE publishes verifies the file; one fBox recorded itself only shows it is the file fBox examined.
      const byKnown: PackageVerification = known.hashOrigin.kind === 'maker-published' ? 'known-hash' : 'recorded-hash';
      const next = strongerVerification(verifiedBy, byKnown);
      if (next !== verifiedBy || (next === byKnown && !hashOrigin)) hashOrigin = known.hashOrigin;
      verifiedBy = next;
    }
    if (v.identity && identity && v.identity !== identity) {
      if (verifiedBy === 'unverified' || verifiedBy === 'etag-md5') await reject('invalid_package', `it identifies as ${identity}, expected ${v.identity}.`);
      warnings.push(`The package identifies as ${identity}; the listing says ${v.identity}.`);
    }
    // An unversioned URL (m-vave) may serve a newer build than the listing names: file it under what it is.
    let target = v;
    if (known && rec.source === 'm-vave' && known.version !== v.version) {
      target = rec.versions.find((x) => x.version === known.version) ?? { ...emptyVersion(known.version), date: known.date, identity };
      warnings.push(`The download is ${known.version} (${identity}), filed under that version.`);
    }
    const ref = this.packageRef(sha256, size, fileName, verifiedBy, sniffed, identity, hashOrigin);
    this.attach(rec, target, ref);
    p.progress?.(1, 'Verified and stored');
    this.host.log('info', 'hub', `downloaded ${id} ${target.version} sha256=${sha256} verifiedBy=${verifiedBy}`);
    return { id, version: target.version, alreadyDownloaded: false, sha256, size, identity, verifiedBy, resumedFromBytes: resumedFrom, path: this.lib.abs(ref.path), note, warnings };
  }

  // -- local import ------------------------------------------------------------------------------------

  private localRecord(slug: string, name: string, opts: Partial<FirmwareRecord>): FirmwareRecord {
    const id = recordId('local', slug);
    const base: Omit<FirmwareRecord, 'importStatus'> = {
      id, name, author: 'unknown', source: 'local', kind: 'community', style: [], tags: [], description: '', device: 'm-vave-fm-1', versions: [],
      sourceAvailability: 'unknown', capability: 'binary-only', capabilityNote: 'Imported file: only what is in the file is known.', license: null, licenseNote: 'Not stated: the licence of an imported file is whatever its origin says.',
      repo: null, basedOn: [], links: emptyLinks(), compatibility: { devices: [], flashChip: null, loader: null, usbHid: null, identityPattern: null }, screenshots: [], docs: [],
      lastVerifiedAt: null, listing: 'local import', linkOnly: false, notice: null, stats: null,
      provenance: provenance('user', { note: 'Imported from a local file or folder.' }, 'observed'),
      ...opts,
    };
    return { ...base, importStatus: importStatusOf(base) };
  }

  /** A catalogue version that pins exactly this hash (the manual-download route for link-only firmware). */
  private findByHash(sha256: string): Array<{ rec: FirmwareRecord; version: FirmwareVersion }> {
    const out: Array<{ rec: FirmwareRecord; version: FirmwareVersion }> = [];
    for (const rec of this.index.all()) {
      const version = rec.versions.find((v) => v.expected.sha256 === sha256);
      if (version) out.push({ rec, version });
    }
    const stockId = recordId('m-vave', 'fm-1-stock-firmware');
    for (const [identity, k] of Object.entries(KNOWN_OFFICIAL_PACKAGES)) {
      if (k.sha256 !== sha256 || out.some((m) => m.rec.id === stockId)) continue;
      const rec = this.index.get(stockId);
      if (rec) out.push({ rec, version: rec.versions.find((v) => v.version === k.version && v.expected.sha256 === k.sha256) ?? { ...emptyVersion(k.version), date: k.date, identity, expected: { sha256: k.sha256, size: k.size, md5: null, fileName: `${identity}.fwsc`, origin: k.hashOrigin } } });
    }
    // The same file may be listed by several sources: the maker's own listing first, then the hub, then the index site.
    const rank = (r: FirmwareRecord): number => (r.source === 'm-vave' ? 0 : r.source === 'firmware-hub' ? 1 : r.source === 'fm1-editor' ? 2 : 3);
    return out.sort((a, b) => rank(a.rec) - rank(b.rec));
  }

  async importLocal(input: { path?: string; bytesBase64?: string; fileName?: string; name?: string; attachTo?: string; version?: string; authorizedBackup?: boolean }): Promise<Record<string, unknown>> {
    let bytes: Uint8Array;
    let fileName = input.fileName ? basename(input.fileName) : null;
    let origin: string | null = null;
    if (input.path) {
      const st = statSync(input.path, { throwIfNoEntry: false });
      if (!st) throw new HubError('not_found', `"${input.path}" does not exist.`);
      if (st.isDirectory()) return this.importDirectory(input.path, input);
      if (!st.isFile()) throw new HubError('invalid_input', `"${input.path}" is not a regular file or directory.`);
      if (st.size > this.opts.maxImportBytes) throw new HubError('too_large', `"${basename(input.path)}" is ${st.size} bytes; the import limit is ${this.opts.maxImportBytes}.`);
      bytes = new Uint8Array(readFileSync(input.path));
      fileName = fileName ?? basename(input.path);
      origin = input.path;
    } else if (input.bytesBase64 !== undefined) {
      if (input.bytesBase64.length > Math.ceil(this.opts.maxImportBytes / 3) * 4 + 4) throw new HubError('too_large', `The dropped file is larger than the import limit of ${this.opts.maxImportBytes} bytes.`);
      bytes = new Uint8Array(Buffer.from(input.bytesBase64, 'base64'));
      if (bytes.length === 0) throw new HubError('invalid_input', 'The dropped file is empty or not valid base64.');
    } else throw new HubError('invalid_input', 'Give either a path or the file bytes.');

    const sniffed = sniffContent(bytes);
    const sha256 = sha256Hex(bytes);
    const short = sha256.slice(0, 12);
    const prov = provenance('user', { path: origin ?? undefined, sha256, note: `Imported ${fileName ?? 'file'} (${sniffed.detail}).` }, 'observed');
    const result = (rec: FirmwareRecord, extra: Record<string, unknown>): Record<string, unknown> => ({ id: rec.id, name: rec.name, type: sniffed.type, detail: sniffed.detail, sha256, size: bytes.length, importStatus: rec.importStatus, ...extra });

    if (sniffed.type === 'zip') return this.importArchive(bytes, fileName ?? `${short}.zip`, input, prov);

    if (sniffed.type === 'pdf' || sniffed.type === 'text' || sniffed.type === 'html') {
      if (!input.attachTo) throw new HubError('unsupported', `"${fileName ?? 'file'}" is ${sniffed.detail}, not firmware.`, { hint: 'To add it as documentation, pass attachTo with the firmware id.' });
      const rec = this.get(input.attachTo);
      if (fileName && isPrivateVendorFile(fileName)) throw new HubError('unsupported', 'Vendor log / configuration files are not imported as documentation.');
      const blob = this.lib.putBlob(bytes);
      const doc: DocRef = { id: `user-${short}`, title: fileName ?? `Document ${short}`, kind: docKind(fileName ?? 'doc'), format: docFormat(fileName ?? '', sniffed.type), path: blob.path, url: null, size: bytes.length, sha256, provenance: prov };
      const saved = this.save({ ...rec, docs: [...rec.docs.filter((d) => d.id !== doc.id), doc] });
      return result(saved, { attachedAs: 'documentation', docId: doc.id });
    }

    let pkg: FwscPackage | null = null;
    let identity: string | null = null;
    const warnings: string[] = [];
    if (sniffed.type === 'fwsc') {
      try {
        pkg = parseFwsc(bytes);
      } catch (err) {
        if (!(err instanceof FwscError)) throw err;
        // Still importable for inspection, but flagged: it would be refused by the device updater.
        try { pkg = parseFwsc(bytes, { strict: false }); } catch (e2) { throw new HubError('invalid_package', `"${fileName ?? 'file'}" looks like a .fwsc package but is damaged: ${e2 instanceof Error ? e2.message : String(e2)}`, { details: { fwsc: e2 instanceof FwscError ? e2.code : undefined } }); }
        warnings.push(`Package fails strict verification: ${err.message}`);
      }
      identity = pkg.identity || null;
    }
    if (sniffed.type === 'flash-image' && bytes.length === 0x100000 && input.authorizedBackup !== true) {
      throw new HubError('invalid_input', 'This is a full 1 MiB flash dump of a device.', { hint: 'In the Firmware Hub, tick "backup of my own device" next to Import (tool callers pass authorizedBackup: true) to confirm it is a backup of a device you own or are authorised to service. It contains per-unit data (Bluetooth address, key_mac) and is never uploaded.' });
    }

    // 1. The hash is one a catalogue pins: this is that firmware, verified.
    const matches = pkg && !warnings.length ? this.findByHash(sha256) : [];
    const match = input.attachTo ? matches.find((m) => m.rec.id === input.attachTo) : matches[0];
    if (match) {
      this.lib.putBlob(bytes);
      // The label follows who stands behind the hash of each listing: published (hub, GitHub, maker) or recorded by fBox.
      const verifiedBy = (m: { rec: FirmwareRecord; version: FirmwareVersion }): PackageVerification => verificationFor(m.rec.source, m.version);
      // Every listing that pins this exact file shows it as present; the reply names the primary one.
      for (const m of matches) if (m !== match) this.attach(m.rec, m.version, this.packageRef(sha256, bytes.length, fileName, verifiedBy(m), sniffed, identity, m.version.expected.origin ?? null));
      const by = verifiedBy(match);
      const origin = match.version.expected.origin ?? null;
      const saved = this.attach(match.rec, match.version, this.packageRef(sha256, bytes.length, fileName, by, sniffed, identity, origin));
      return result(saved, {
        matched: true, integrity: 'ok', version: match.version.version, verifiedBy: by, hashOrigin: origin, identity, alsoListedAs: matches.filter((m) => m !== match).map((m) => m.rec.id),
        message: hashMatchMessage(`${match.rec.name} ${match.version.version}`, by, origin), warnings,
      });
    }
    // 2. Attach to a chosen entry: refused when that entry pins a different hash for the chosen version.
    if (input.attachTo) {
      const rec = this.get(input.attachTo);
      if (!pkg) throw new HubError('unsupported', `Only .fwsc packages can be attached to a catalogue entry; this file is ${sniffed.detail}.`);
      const version = input.version ? this.findVersion(rec, input.version) : rec.versions.find((v) => v.identity && v.identity === identity) ?? { ...emptyVersion(input.version ?? identity ?? `import-${short}`), identity };
      if (version.expected.sha256 && version.expected.sha256 !== sha256) {
        throw new HubError('hash_mismatch', `This file's SHA-256 (${short}…) is not the one published for ${rec.name} ${version.version} (${version.expected.sha256.slice(0, 12)}…). It was not imported.`, { hint: 'Download it again from the maker\'s page, or import it as a separate local item without attachTo.', retryable: false });
      }
      // A package that fails its own checks is never filed under a catalogue entry (it would show there as "in library").
      if (warnings.length) throw new HubError('invalid_package', `"${fileName ?? 'file'}" fails its integrity checks and was not attached to ${rec.name}: ${warnings.join(' ')}`, { hint: 'Import it without attachTo to keep it as an unverified local item for inspection.', retryable: false });
      this.lib.putBlob(bytes);
      const saved = this.attach(rec, version, this.packageRef(sha256, bytes.length, fileName, 'local-file', sniffed, identity));
      return result(saved, { matched: false, version: version.version, verifiedBy: 'local-file', identity, integrity: 'ok', message: 'Attached as a user-provided file; no published hash exists to check it against.', warnings });
    }
    // 3. A stand-alone local item.
    this.lib.putBlob(bytes);
    const versionName = identity ?? fileName ?? short;
    const version: FirmwareVersion = { ...emptyVersion(versionName), identity, package: this.packageRef(sha256, bytes.length, fileName, 'local-file', sniffed, identity), note: sniffed.detail };
    // The identity string is whatever the file says. Only a hash fBox has on record makes a file "official"
    // (that case was filed above), so a stand-alone import never carries the official mark.
    const claimsOfficial = !!identity && /^FM-1_0\d\d$/.test(identity);
    const damaged = warnings.length > 0;
    const tags = sniffed.type === 'fwsc' ? ['package'] : sniffed.type === 'flash-image' ? (bytes.length === 0x100000 ? ['hardware-backup', 'flash-image'] : ['flash-image']) : sniffed.type === 'elf' ? ['elf'] : ['raw-binary'];
    if (damaged) tags.push('integrity-failed');
    const rec = this.localRecord(short, input.name ?? fileName ?? identity ?? `Import ${short}`, {
      kind: 'community', tags, versions: [version], provenance: prov,
      description: `${sniffed.detail}${identity ? `, identity ${identity}` : ''}.${claimsOfficial ? ' The identity is in the official stock range, but the hash is not one fBox has on record, so it is not treated as an official build.' : ''}`,
      capabilityNote: sniffed.type === 'fwsc' || sniffed.type === 'flash-image' ? 'Imported binary: it can be inspected and (once the Twin supports it) run; no source is attached.' : `Imported ${sniffed.detail}: stored and hashed; fBox does not know its layout.`,
      notice: damaged ? `Integrity error: ${warnings.join(' ')} Kept for inspection only; a device updater would refuse this file.` : null,
      lastVerifiedAt: null,
    });
    const saved = this.save(rec);
    return result(saved, {
      matched: false, version: versionName, verifiedBy: 'local-file', identity, integrity: pkg ? (damaged ? 'failed' : 'ok') : null,
      message: damaged ? 'Kept as an unverified local item for inspection only.' : 'Imported as a local item. Its hash is recorded; there is nothing published to verify it against.', warnings,
    });
  }

  private writeTree(destRel: string, files: Array<{ path: string; data: () => Uint8Array }>): { files: number; bytes: number; skippedPrivate: number } {
    const dest = this.lib.abs(destRel);
    rmSync(dest, { recursive: true, force: true });
    mkdirSync(dest, { recursive: true });
    let n = 0;
    let bytes = 0;
    let skippedPrivate = 0;
    for (const f of files) {
      if (isPrivateVendorFile(f.path)) { skippedPrivate++; continue; }
      const reason = unsafePathReason(f.path);
      if (reason) throw new HubError('unsafe_archive', `Refusing to write "${f.path}": ${reason}.`);
      const target = resolveInside(dest, f.path);
      mkdirSync(join(target, '..'), { recursive: true });
      const data = f.data();
      writeFileSync(target, data);
      n++;
      bytes += data.length;
    }
    return { files: n, bytes, skippedPrivate };
  }

  private extractZip(bytes: Uint8Array, destRel: string): { files: number; bytes: number; skippedPrivate: number; paths: string[] } {
    let files;
    try {
      files = validateArchive(listZip(bytes), this.opts.archiveLimits);
    } catch (err) {
      if (err instanceof ArchiveError) throw new HubError(err.code === 'unsafe_archive' ? 'unsafe_archive' : err.code === 'archive_too_large' || err.code === 'too_many_files' ? 'too_large' : 'unsupported', err.message, { details: { archive: err.code, entries: err.entries }, retryable: false });
      throw err;
    }
    const top = commonTopDirectory(files.map((f) => f.path));
    const rel = (p: string): string => (top ? p.slice(top.length + 1) : p);
    const kept = files.filter((f) => rel(f.path));
    try {
      const r = this.writeTree(destRel, kept.map((f) => ({ path: rel(f.path), data: () => readZipEntry(bytes, f) })));
      return { ...r, paths: kept.map((f) => rel(f.path)).filter((p) => !isPrivateVendorFile(p)) };
    } catch (err) {
      rmSync(this.lib.abs(destRel), { recursive: true, force: true });
      if (err instanceof ArchiveError) throw new HubError('unsupported', err.message, { details: { archive: err.code }, retryable: false });
      throw err;
    }
  }

  /** Documentation files of an extracted / copied source tree (paths relative to the tree). */
  private docsInTree(treeRel: string, prov: (path: string) => DocRef['provenance']): DocRef[] {
    const root = this.lib.abs(treeRel);
    const out: DocRef[] = [];
    const walk = (dir: string, depth: number): void => {
      if (out.length >= 200 || depth > 4) return;
      let names: string[];
      try { names = readdirSync(dir).sort(); } catch { return; }
      for (const n of names) {
        if (out.length >= 200) return;
        const full = join(dir, n);
        const st = lstatSync(full, { throwIfNoEntry: false });
        if (!st || st.isSymbolicLink()) continue;
        const rel = relative(root, full).split(sep).join('/');
        if (isPrivateVendorFile(rel)) continue;
        if (st.isDirectory()) {
          if (/^(\.git|node_modules|build|dist|out|target|vendor|third_party|\.github)$/i.test(n)) continue;
          walk(full, depth + 1);
          continue;
        }
        if (!st.isFile() || !DOC_EXT.test(n) && !DOC_NAME.test(n)) continue;
        const inDocs = /(^|\/)(docs?|manual|documentation)\//i.test(rel);
        const stem = n.replace(/\.[^.]+$/, '');
        if (!(inDocs || DOC_NAME.test(stem) || (depth === 0 && /\.(md|markdown|pdf)$/i.test(n)))) continue;
        if (st.size > 40 * MIB || st.size === 0) continue;
        const head = new Uint8Array(readFileSync(full).subarray(0, 8192));
        const format = docFormat(n, sniffContent(head).type);
        if (format === 'binary') continue;
        out.push({ id: `src-${slugify(rel)}`, title: rel, kind: docKind(n), format, path: `${treeRel}/${rel}`, url: null, size: st.size, sha256: null, provenance: prov(rel) });
      }
    };
    walk(root, 0);
    return out;
  }

  private async importArchive(bytes: Uint8Array, fileName: string, input: { name?: string; attachTo?: string; version?: string }, prov: DocRef['provenance']): Promise<Record<string, unknown>> {
    const sha256 = sha256Hex(bytes);
    const short = sha256.slice(0, 12);
    const rec0 = input.attachTo ? this.get(input.attachTo) : this.localRecord(short, input.name ?? fileName.replace(/\.zip$/i, ''), { tags: ['archive'], provenance: prov });
    const treeRel = `sources/${recordFileKey(rec0.id)}@zip-${short}`;
    const ex = this.extractZip(bytes, treeRel);
    this.lib.putBlob(bytes);
    const packagesFound = ex.paths.filter((p) => /\.fwsc$/i.test(p)).slice(0, 20);
    const hasSource = ex.paths.some((p) => /\.(c|h|cc|cpp|hpp|rs|s|ld|zig|py)$/i.test(p) || /(^|\/)(makefile|cmakelists\.txt|cargo\.toml|build\.zig)$/i.test(p));
    const docs = this.docsInTree(treeRel, (path) => ({ ...prov, path, note: `From imported archive ${fileName}.` }));
    const v0 = input.version ? this.findVersion(rec0, input.version) : input.attachTo ? rec0.versions[0] ?? emptyVersion(`zip-${short}`) : emptyVersion(`zip-${short}`);
    const version: FirmwareVersion = { ...v0, sourcePath: treeRel, sourceRev: v0.sourceRev ?? `zip-${short}` };
    const versions = rec0.versions.some((v) => sameVersion(v, version)) ? rec0.versions.map((v) => (sameVersion(v, version) ? version : v)) : [...rec0.versions, version];
    const saved = this.save({
      ...rec0, versions, docs: [...rec0.docs.filter((d) => !d.id.startsWith('src-')), ...docs],
      ...(input.attachTo ? {} : { capability: hasSource ? 'partial-source' as const : 'docs-only' as const, sourceAvailability: hasSource ? 'open' as const : 'unknown' as const, capabilityNote: hasSource ? 'Imported archive containing source files. Whether it is complete is not established until it is built.' : 'Imported archive without recognisable source files.' }),
      lastVerifiedAt: new Date(this.now()).toISOString(),
    });
    return {
      id: saved.id, name: saved.name, type: 'zip', detail: `ZIP archive: ${ex.files} files, ${ex.bytes} bytes extracted`, sha256, size: bytes.length, importStatus: saved.importStatus,
      sourcePath: this.lib.abs(treeRel), files: ex.files, docs: docs.length, hiddenVendorFiles: ex.skippedPrivate, packagesFound,
      message: packagesFound.length ? `Extracted. ${packagesFound.length} .fwsc package(s) inside can be imported by path.` : 'Extracted.',
    };
  }

  private gitHead(dir: string): string | null {
    try {
      const head = readFileSync(join(dir, '.git', 'HEAD'), 'utf8').trim();
      if (/^[0-9a-f]{40}$/.test(head)) return head;
      const m = /^ref:\s*(refs\/[A-Za-z0-9._\-/]+)$/.exec(head);
      if (!m || m[1].includes('..')) return null;
      const refFile = join(dir, '.git', ...m[1].split('/'));
      if (existsSync(refFile)) { const s = readFileSync(refFile, 'utf8').trim(); return /^[0-9a-f]{40}$/.test(s) ? s : null; }
      const packed = readFileSync(join(dir, '.git', 'packed-refs'), 'utf8');
      const line = packed.split('\n').find((l) => l.endsWith(' ' + m[1]));
      return line && /^[0-9a-f]{40} /.test(line) ? line.slice(0, 40) : null;
    } catch {
      return null;
    }
  }

  private async importDirectory(dir: string, input: { name?: string; attachTo?: string; version?: string }): Promise<Record<string, unknown>> {
    const lim = this.opts.archiveLimits;
    const files: Array<{ path: string; full: string; size: number }> = [];
    let total = 0;
    let skippedLinks = 0;
    const walk = (d: string, depth: number): void => {
      if (depth > 40) throw new HubError('too_large', 'The folder is nested too deeply to import.');
      for (const n of readdirSync(d).sort()) {
        const full = join(d, n);
        const st = lstatSync(full, { throwIfNoEntry: false });
        if (!st) continue;
        if (st.isSymbolicLink()) { skippedLinks++; continue; }
        if (st.isDirectory()) { if (n === '.git' || n === 'node_modules') continue; walk(full, depth + 1); continue; }
        if (!st.isFile()) continue;
        const rel = relative(dir, full).split(sep).join('/');
        if (unsafePathReason(rel)) { skippedLinks++; continue; }
        if (st.size > lim.maxFileBytes) throw new HubError('too_large', `"${rel}" is ${st.size} bytes; the limit per file is ${lim.maxFileBytes}.`);
        total += st.size;
        if (total > lim.maxTotalBytes) throw new HubError('too_large', `The folder is larger than the ${lim.maxTotalBytes} byte import limit.`);
        files.push({ path: rel, full, size: st.size });
        if (files.length > lim.maxFiles) throw new HubError('too_large', `The folder has more than ${lim.maxFiles} files.`);
      }
    };
    walk(dir, 0);
    if (!files.length) throw new HubError('invalid_input', 'The folder contains no importable files.');
    const git = this.gitHead(dir);
    const fingerprint = sha256Hex(new TextEncoder().encode(files.map((f) => `${f.path}:${f.size}`).join('\n'))).slice(0, 12);
    const rev = git ?? `dir-${fingerprint}`;
    const name = input.name ?? basename(dir);
    const rec0 = input.attachTo ? this.get(input.attachTo) : this.localRecord(`${slugify(name)}-${fingerprint}`, name, { tags: git ? ['git-checkout', 'source'] : ['source'] });
    const treeRel = `sources/${recordFileKey(rec0.id)}@${rev.slice(0, 40)}`;
    const w = this.writeTree(treeRel, files.map((f) => ({ path: f.path, data: () => new Uint8Array(readFileSync(f.full)) })));
    const prov = provenance('user', { path: dir, revision: rev, note: git ? 'Copied from a local git checkout (HEAD read from .git; git was not run).' : 'Copied from a local folder.' }, 'observed');
    const docs = this.docsInTree(treeRel, (path) => ({ ...prov, path }));
    const v0 = input.version ? this.findVersion(rec0, input.version) : emptyVersion(git ? git.slice(0, 10) : rev);
    const version: FirmwareVersion = { ...v0, sourcePath: treeRel, sourceRev: rev };
    const versions = rec0.versions.some((v) => sameVersion(v, version)) ? rec0.versions.map((v) => (sameVersion(v, version) ? version : v)) : [...rec0.versions, version];
    const saved = this.save({
      ...rec0, versions, docs: [...rec0.docs.filter((d) => !d.id.startsWith('src-')), ...docs],
      ...(input.attachTo ? {} : { sourceAvailability: 'open' as const, capability: 'full-source' as const, capabilityNote: 'User-provided source tree. Completeness and buildability are not established until it is built.', provenance: prov }),
      lastVerifiedAt: new Date(this.now()).toISOString(),
    });
    return { id: saved.id, name: saved.name, type: git ? 'git-checkout' : 'source-directory', detail: `${w.files} files, ${w.bytes} bytes copied`, revision: rev, sourcePath: this.lib.abs(treeRel), files: w.files, docs: docs.length, skipped: skippedLinks, hiddenVendorFiles: w.skippedPrivate, importStatus: saved.importStatus };
  }

  // -- GitHub import -------------------------------------------------------------------------------------

  async importGithub(input: { repo?: string; id?: string; ref?: string; source?: boolean }, p: Progress = {}): Promise<Record<string, unknown>> {
    let rec: FirmwareRecord;
    let repo: string;
    const at = new Date(this.now()).toISOString();
    if (input.id) {
      rec = this.get(input.id);
      if (!rec.repo) throw new HubError('unsupported', `${rec.name} has no GitHub repository on record, so there is no source to import.`, { hint: rec.sourceAvailability === 'closed' ? 'It is closed source.' : undefined });
      repo = rec.repo;
    } else {
      repo = (input.repo ?? '').trim().replace(/^https?:\/\/github\.com\//i, '').replace(/\.git$/, '').replace(/\/+$/, '');
      if (!isValidRepo(repo)) throw new HubError('invalid_input', `"${input.repo ?? ''}" is not an owner/name repository.`);
      const info = await describeRepo(this.ctx, repo);
      repo = info.repo;
      let versions: FirmwareVersion[] = [];
      try { versions = (await githubVersions(this.ctx, repo)).versions; } catch (err) { if (!(err instanceof HubError) || err.code !== 'rate_limited') throw err; }
      const fresh = githubRecord(info, versions, at);
      rec = overlay(fresh, this.local.get(fresh.id));
      rec = this.save(rec);
    }
    p.progress?.(0.1, `Repository ${repo}`);
    if (input.source === false) return { id: rec.id, name: rec.name, repo, license: rec.license, versions: rec.versions.length, sourceImported: false };

    const v0 = input.ref ? rec.versions.find((v) => v.tag === input.ref || normVersion(v.version) === normVersion(input.ref)) : input.id ? rec.versions[0] : undefined;
    const ref = input.ref ?? v0?.sourceRev ?? v0?.tag ?? (await describeRepo(this.ctx, repo)).defaultBranch;
    const commit = await resolveCommit(this.ctx, repo, ref);
    const what = `Downloading source of ${repo}@${commit.sha.slice(0, 10)}`;
    const dl = await resumableDownload(this.lib, {
      url: sourceArchiveUrl(repo, commit.sha), key: `src|${repo}|${commit.sha}`, expectedSha256: null, expectedMd5: null, expectedSize: null,
      maxBytes: this.opts.maxArchiveBytes, signal: p.signal, attempts: this.opts.downloadAttempts, what,
      fetch: (url, init) => guardedFetch(this.ctx, url, init, 'download', what),
      onProgress: (got, total) => p.progress?.(total ? 0.15 + 0.6 * Math.min(1, got / total) : 0.4, `${got} bytes`),
    });
    const treeRel = `sources/${recordFileKey(rec.id)}@${commit.sha}`;
    const ex = this.extractZip(this.lib.readBlob(dl.sha256), treeRel);
    p.progress?.(0.9, `Extracted ${ex.files} files`);
    const prov = (path: string): DocRef['provenance'] => provenance(`github:${repo}`, { url: `https://github.com/${repo}/blob/${commit.sha}/${path}`, revision: commit.sha, path, license: rec.license ?? undefined }, 'verified-source');
    const docs = this.docsInTree(treeRel, prov);
    const version: FirmwareVersion = v0
      ? { ...v0, sourcePath: treeRel, sourceRev: commit.sha }
      : { ...emptyVersion(`@${commit.sha.slice(0, 10)}`), date: commit.date, sourcePath: treeRel, sourceRev: commit.sha, note: `Source at ${ref} (${commit.sha}).` };
    const versions = rec.versions.some((v) => sameVersion(v, version)) ? rec.versions.map((v) => (sameVersion(v, version) ? version : v)) : [...rec.versions, version];
    const saved = this.save({ ...rec, versions, docs: [...rec.docs.filter((d) => !d.id.startsWith('src-')), ...docs], lastVerifiedAt: at });
    p.progress?.(1, 'Source pinned');
    return {
      id: saved.id, name: saved.name, repo, license: saved.license, ref, commit: commit.sha, sourceImported: true, sourcePath: this.lib.abs(treeRel), files: ex.files, bytes: ex.bytes, docs: docs.length,
      archiveSha256: dl.sha256, note: 'GitHub publishes no hash for source archives: the tree is pinned by commit and its archive hash was recorded on this first download.',
    };
  }

  // -- library ---------------------------------------------------------------------------------------------

  library(): Array<Record<string, unknown>> {
    return [...this.local.values()].filter((r) => r.versions.some((v) => v.package || v.sourcePath) || r.docs.some((d) => d.path)).map((r) => {
      const m = this.index.get(r.id) ?? r;
      return {
        id: m.id, name: m.name, source: m.source, importStatus: m.importStatus, license: m.license, lastVerifiedAt: m.lastVerifiedAt,
        packages: m.versions.filter((v) => v.package).map((v) => ({ version: v.version, sha256: v.package!.sha256, size: v.package!.size, identity: v.package!.identity, verifiedBy: v.package!.verifiedBy, hashOrigin: v.package!.hashOrigin ?? null, present: this.lib.hasBlob(v.package!.sha256) })),
        sources: m.versions.filter((v) => v.sourcePath).map((v) => ({ version: v.version, rev: v.sourceRev, path: v.sourcePath })),
        docs: m.docs.filter((d) => d.path).length,
      };
    });
  }

  remove(id: string, version?: string): Record<string, unknown> {
    const rec = this.local.get(id);
    if (!rec) throw new HubError('not_found', `"${id}" has nothing in the library.`);
    const want = version ? normVersion(version) : null;
    const drop = rec.versions.filter((v) => (want === null || normVersion(v.version) === want) && (v.package || v.sourcePath));
    if (want !== null && !drop.length) throw new HubError('not_found', `${rec.name} has no cached version "${version}".`);
    const others = [...this.local.values()].filter((r) => r.id !== id);
    let blobs = 0;
    let trees = 0;
    for (const v of drop) {
      if (v.package && !others.some((r) => r.versions.some((x) => x.package?.sha256 === v.package!.sha256)) && !rec.versions.some((x) => x !== v && !drop.includes(x) && x.package?.sha256 === v.package!.sha256)) {
        rmSync(this.lib.blobPath(v.package.sha256), { force: true });
        rmSync(this.lib.blobPath(v.package.sha256) + '.extracted', { recursive: true, force: true });
        blobs++;
      }
      if (v.sourcePath) { rmSync(this.lib.abs(v.sourcePath), { recursive: true, force: true }); trees++; }
    }
    const keep = rec.versions.filter((v) => !drop.includes(v));
    const removedTrees = new Set(drop.map((v) => v.sourcePath).filter(Boolean) as string[]);
    const docs = rec.docs.filter((d) => !d.path || ![...removedTrees].some((t) => d.path!.startsWith(t + '/')));
    if (want === null || !keep.some((v) => v.package || v.sourcePath || v.pinned)) {
      if (want === null) rmSync(this.lib.path('docs', recordFileKey(id)), { recursive: true, force: true });
      this.lib.deleteEntry(id);
      this.local.delete(id);
      this.ctx.kv.delete(`versions:${id}`);
    } else {
      this.lib.writeEntry({ ...rec, versions: keep, docs });
      this.local.set(id, { ...rec, versions: keep, docs });
    }
    this.rebuild();
    return { id, removedVersions: drop.map((v) => v.version), blobsDeleted: blobs, sourceTreesDeleted: trees, stillListed: !!this.index.get(id) };
  }

  setPinned(id: string, version: string, pinned: boolean): Record<string, unknown> {
    const rec = this.get(id);
    const v = this.findVersion(rec, version);
    const versions = rec.versions.some((x) => sameVersion(x, v)) ? rec.versions.map((x) => (sameVersion(x, v) ? { ...x, pinned } : x)) : [...rec.versions, { ...v, pinned }];
    this.save({ ...rec, versions });
    return { id, version: v.version, pinned };
  }

  // -- packages ---------------------------------------------------------------------------------------------

  private packageBytes(sel: { id?: string; version?: string; sha256?: string; path?: string }): { bytes: Uint8Array; sha256: string; label: string } {
    if (sel.sha256) return { bytes: this.lib.readBlob(sel.sha256), sha256: sel.sha256, label: sel.sha256.slice(0, 12) };
    if (sel.path) {
      const st = statSync(sel.path, { throwIfNoEntry: false });
      if (!st?.isFile()) throw new HubError('not_found', `"${sel.path}" is not a file.`);
      if (st.size > this.opts.maxPackageBytes) throw new HubError('too_large', `"${basename(sel.path)}" is ${st.size} bytes; packages are at most ${this.opts.maxPackageBytes}.`);
      const bytes = new Uint8Array(readFileSync(sel.path));
      return { bytes, sha256: sha256Hex(bytes), label: basename(sel.path) };
    }
    if (!sel.id) throw new HubError('invalid_input', 'Give an id, a sha256 or a path.');
    const rec = this.get(sel.id);
    const v = sel.version ? this.findVersion(rec, sel.version) : rec.versions.find((x) => x.package) ?? rec.versions[0];
    const mine = rec.versions.find((x) => v && sameVersion(x, v))?.package ?? v?.package;
    if (!mine || !this.lib.hasBlob(mine.sha256)) {
      const sourceOnly = rec.versions.some((x) => x.sourcePath) && !rec.versions.some((x) => x.package);
      const downloadable = !!v && v.route.kind !== 'none';
      throw new HubError('not_downloaded', sourceOnly ? `${rec.name} is a source tree: there is no package file to inspect.` : `${rec.name}${v ? ` ${v.version}` : ''} is not in the library.`, {
        hint: sourceOnly ? 'A package appears here once one is built from this source or imported.' : downloadable ? 'Download it first (hub.download).' : 'There is no automated download for it: get the file from its maker\'s page and import it.',
        details: { sourceOnly, downloadable }, retryable: false,
      });
    }
    return { bytes: this.lib.readBlob(mine.sha256), sha256: mine.sha256, label: `${rec.name} ${v?.version ?? ''}`.trim() };
  }

  private parsePackage(bytes: Uint8Array, label: string): FwscPackage {
    const s = sniffContent(bytes);
    if (s.type !== 'fwsc') throw new HubError('invalid_package', `${label} is not a .fwsc package (${s.detail}).`, { retryable: false });
    try {
      return parseFwsc(bytes, { strict: false });
    } catch (err) {
      throw new HubError('invalid_package', `${label}: ${err instanceof Error ? err.message : String(err)}`, { details: { fwsc: err instanceof FwscError ? err.code : undefined }, retryable: false });
    }
  }

  inspectPackage(sel: { id?: string; version?: string; sha256?: string; path?: string; hex?: { target: string; offset: number; length: number } }): Record<string, unknown> {
    const { bytes, sha256, label } = this.packageBytes(sel);
    const pkg = this.parsePackage(bytes, label);
    const summary = describeFwsc(pkg);
    const profile = getHardwareProfile('fm1');
    const out: Record<string, unknown> = {
      label, sha256, ...summary,
      header: { crcOk: pkg.header.crcOk, listCrcOk: pkg.header.listCrcOk, entryCount: pkg.header.entryCount, unknown_0x0A: pkg.header.unknown_0x0A, unknown_0x0C: pkg.header.unknown_0x0C },
      entries: pkg.entries.map((e) => ({ name: e.name, type: e.type, offset: e.offset, fileOffset: e.fileOffset, length: e.length, storedLength: e.storedLength, crc: e.crc, crcOk: e.crcOk, encrypted: e.encrypted })),
      flashPhysicalBytes: profile.memory.flashPhysicalBytes,
      protectedRegions: profile.memory.regions.filter((r) => r.protected && r.start !== null && r.size !== null).map((r) => ({
        name: r.name, start: r.start, end: (r.start as number) + (r.size as number), confidence: r.confidence, appliesToPackage: protectionApplies(r.name, r.start as number, summary.flash),
      })),
      unknownFields: ['header.unknown_0x0A', 'header.unknown_0x0C', 'entry.unknown_0x06', 'entry.unknown_0x14', 'entry.unknown_0x1C', 'entry.unknown_0x20', 'flash header bytes 0x02..0x1F', 'directory record attribute bits', 'record extra_0x1C'],
    };
    if (sel.hex) {
      const t = sel.hex.target;
      const buf = t === 'file' ? bytes : t === 'flash' ? pkg.flash : t === 'flashRaw' ? pkg.flashRaw : t === 'ota' ? pkg.ota : pkg.entries.some((e) => e.name === t) ? fwscEntryData(pkg, t) : null;
      if (!buf) throw new HubError('invalid_input', `Unknown hex target "${t}". Use file, flash, flashRaw, ota or an entry name.`);
      out.hex = { target: t, size: buf.length, rows: hexDump(buf, sel.hex.offset, Math.min(4096, sel.hex.length)) };
    }
    return out;
  }

  /** Bytes of any file in the library (raw binary, flash image, ELF, package): what it is by content, and a hex window. Nothing is interpreted. */
  hexPreview(sel: { id?: string; version?: string; sha256?: string; offset?: number; length?: number }): Record<string, unknown> {
    const { bytes, sha256, label } = this.packageBytes(sel);
    const sniffed = sniffContent(bytes);
    const offset = Math.max(0, Math.min(sel.offset ?? 0, Math.max(0, bytes.length - 1)));
    return { label, sha256, size: bytes.length, type: sniffed.type, detail: sniffed.detail, hex: { target: 'file', size: bytes.length, rows: hexDump(bytes, offset - (offset % 16), Math.min(4096, sel.length ?? 256)) } };
  }

  extractPackage(sel: { id?: string; version?: string; sha256?: string }): Record<string, unknown> {
    const { bytes, sha256, label } = this.packageBytes(sel);
    const pkg = this.parsePackage(bytes, label);
    if (!this.lib.hasBlob(sha256)) this.lib.putBlob(bytes);
    const dir = this.lib.blobPath(sha256) + '.extracted';
    mkdirSync(dir, { recursive: true });
    const files: Array<{ name: string; size: number; what: string }> = [];
    const put = (name: string, data: Uint8Array, what: string): void => { atomicWrite(join(dir, name), data); files.push({ name, size: data.length, what }); };
    put('flash.bin', pkg.flash, 'flash image, deciphered (plaintext directory, uboot.boot and app area)');
    put('flash.raw.bin', pkg.flashRaw, 'flash image exactly as stored in the package and written to the chip');
    put('ota.bin', pkg.ota, 'update loader');
    const app = pkg.flashLayout.appImage;
    if (app) put('app.bin', pkg.flash.slice(app.start, app.end), 'application image (the app.bin record, including its slot padding)');
    for (const e of pkg.entries) {
      if (e.type === 0 || e.type === 100 || e.length === 0) continue;
      const safe = e.name.replace(/[^A-Za-z0-9._-]/g, '_');
      if (!safe || unsafePathReason(safe)) continue;
      put(`entry-${e.slot}-${safe}`, fwscEntryData(pkg, e.slot), `auxiliary entry "${e.name}" (type ${e.type})${e.encrypted ? ', deciphered' : ''}`);
    }
    atomicWrite(join(dir, 'manifest.json'), JSON.stringify({ sha256, summary: describeFwsc(pkg), layout: pkg.flashLayout, entries: pkg.entries, files }, null, 1));
    return { sha256, directory: dir, files, identity: pkg.identity };
  }

  // -- screenshots ----------------------------------------------------------------------------------------------

  private shotReply(rec: FirmwareRecord, index: number, bytes: Uint8Array, cached: boolean): Record<string, unknown> {
    const mime: Record<string, string> = { png: 'image/png', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' };
    const type = sniffContent(bytes).type;
    if (!mime[type]) throw new HubError('unsupported', `The picture of ${rec.name} is not a PNG, JPEG, GIF or WebP image.`, { retryable: false });
    const shot = rec.screenshots[index];
    return { id: rec.id, index, credit: shot.credit, sourceUrl: shot.url, cached, dataUrl: `data:${mime[type]};base64,${Buffer.from(bytes).toString('base64')}` };
  }

  /** A picture from the cache only (never touches the network): dataUrl is null until hub.fetchScreenshot stored it. */
  screenshot(id: string, index = 0): Record<string, unknown> {
    const rec = this.get(id);
    const shot = rec.screenshots[index];
    if (!shot) throw new HubError('not_found', `${rec.name} has no picture ${index}.`, { retryable: false });
    const file = shot.cached ? this.lib.path('screenshots', shot.cached) : null;
    if (file && existsSync(file)) return this.shotReply(rec, index, new Uint8Array(readFileSync(file)), true);
    return { id, index, credit: shot.credit, sourceUrl: shot.url, cached: false, dataUrl: null };
  }

  /** Download a maker's picture into the cache (from the maker's repository, never from the hub). */
  async fetchScreenshot(id: string, index = 0): Promise<Record<string, unknown>> {
    const have = this.screenshot(id, index);
    if (have.dataUrl) return have;
    const rec = this.get(id);
    const shot = rec.screenshots[index];
    const reason = forbiddenUrlReason(shot.url);
    if (reason || !isAutomatedDownloadHost(shot.url)) throw new HubError('forbidden_source', `The picture of ${rec.name} is on a host fBox does not fetch from automatically.`, { retryable: false });
    const res = await guardedFetch(this.ctx, shot.url, { headers: { Accept: 'image/*' } }, 'catalog', `Fetching the picture of ${rec.name}`);
    if (!res.ok) throw new HubError(res.status === 404 ? 'not_found' : 'http_error', `The picture of ${rec.name} answered HTTP ${res.status}.`, { retryable: res.status >= 500 });
    if (Number(res.headers.get('content-length') ?? 0) > 3 * MIB) throw new HubError('too_large', 'The picture is larger than 3 MiB.');
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.length > 3 * MIB) throw new HubError('too_large', 'The picture is larger than 3 MiB.');
    const out = this.shotReply(rec, index, bytes, false);
    const sha = sha256Hex(bytes);
    atomicWrite(this.lib.path('screenshots', sha), bytes);
    this.save({ ...rec, screenshots: rec.screenshots.map((s, i) => (i === index ? { ...s, cached: sha } : s)) });
    return out;
  }

  // -- documentation (OP-5) ---------------------------------------------------------------------------------------

  private docDir(id: string): string {
    return `docs/${recordFileKey(id)}`;
  }

  /** Documents generated from what the catalogue and cached release history already say (no network). */
  private generatedDocs(rec: FirmwareRecord): DocRef[] {
    const dir = this.docDir(rec.id);
    const out: DocRef[] = [];
    const put = (name: string, title: string, kind: DocRef['kind'], text: string, prov: DocRef['provenance']): void => {
      const rel = `${dir}/${name}`;
      const bytes = strToU8(text);
      const prev = existsSync(this.lib.abs(rel)) ? readFileSync(this.lib.abs(rel)) : null;
      if (!prev || !Buffer.from(bytes).equals(prev)) atomicWrite(this.lib.abs(rel), bytes);
      out.push({ id: `gen-${name.replace(/\.md$/, '')}`, title, kind, format: 'markdown', path: rel, url: null, size: bytes.length, sha256: null, provenance: prov });
    };
    const v = rec.versions[0];
    const links = Object.entries(rec.links).filter(([, u]) => !!u).map(([k, u]) => `- ${k}: ${u}`);
    const lines = [
      `# ${rec.name}`, '',
      rec.description || '_No description in the listing._', '',
      '## Listing', '',
      `- Author: ${rec.author}`, `- Source of this entry: ${SOURCE_LABEL[rec.source]} (${rec.listing})`,
      `- Version: ${v ? `${v.version}${v.date ? ` (${v.date})` : ''}${v.beta ? ', beta' : ''}` : 'none listed'}`,
      `- Licence: ${rec.license ?? 'not stated'}${rec.licenseNote ? ` — ${rec.licenseNote}` : ''}`,
      `- Source availability: ${rec.sourceAvailability}`, `- Capability: ${CAPABILITY_INFO[rec.capability].label} — ${rec.capabilityNote}`,
      ...(rec.style.length ? [`- Style: ${rec.style.join(', ')}`] : []), ...(rec.basedOn.length ? [`- Built on: ${rec.basedOn.join(', ')}`] : []),
      ...(rec.compatibility.flashChip ? [`- Flash chip support: ${rec.compatibility.flashChip}`] : []), ...(v?.identity ? [`- Package identity: ${v.identity}`] : []),
      ...(rec.notice ? [`- Notice: ${rec.notice}`] : []), '',
      ...(links.length ? ['## Links', '', ...links, ''] : []),
    ];
    put('listing.md', `${rec.name} — listing`, 'description', lines.join('\n'), { ...rec.provenance, note: `Generated by fBox from the ${SOURCE_LABEL[rec.source]} listing. ${rec.provenance.note ?? ''}`.trim() });
    const history = this.ctx.kv.get<{ at: number; versions: FirmwareVersion[] }>(`versions:${rec.id}`)?.versions ?? [];
    const notes = mergeVersions(rec.versions, history).filter((x) => x.changelog);
    if (notes.length) {
      const text = [`# ${rec.name} — release notes`, '', ...notes.flatMap((x) => [`## ${x.version}${x.date ? ` (${x.date})` : ''}`, '', x.changelog!.trim(), ''])].join('\n');
      put('release-notes.md', `${rec.name} — release notes`, 'release-notes', text, provenance(rec.repo ? `github:${rec.repo}` : rec.provenance.origin, { url: rec.repo ? `https://github.com/${rec.repo}/releases` : rec.provenance.url, note: 'Release texts as published by the maker; collected by fBox.' }, 'observed'));
    }
    return out;
  }

  private allDocs(rec: FirmwareRecord): DocRef[] {
    const gen = this.generatedDocs(rec);
    return [...gen, ...rec.docs.filter((d) => !gen.some((g) => g.id === d.id) && !(d.path && isPrivateVendorFile(d.path)))];
  }

  /** List cached documents and the last discovery tree, including unresolved pages and collection limits. */
  docsList(id: string): Record<string, unknown> {
    const rec = this.get(id);
    return {
      id, name: rec.name, collection: this.ctx.kv.get<DocumentTree>(`docs-tree:${id}`) ?? null,
      docs: this.allDocs(rec).map((d) => ({ id: d.id, title: d.title, kind: d.kind, format: d.format, size: d.size, stored: !!d.path, url: d.url, origin: d.provenance.origin, revision: d.provenance.revision ?? null })),
      hint: rec.repo && !rec.versions.some((v) => v.sourcePath) ? 'hub.docs.collect fetches the README and linked documents; hub.importGithub pins the whole source tree with its docs.' : null,
    };
  }

  private docBytes(d: DocRef): Uint8Array {
    if (!d.path) throw new HubError('no_docs', `"${d.title}" is a link (${d.url}); it has not been stored.`, { hint: 'hub.docs.collect stores linked documents that fBox is allowed to fetch.', retryable: false });
    const full = this.lib.abs(d.path);
    if (!existsSync(full)) throw new HubError('not_found', `"${d.title}" is no longer in the library.`);
    return new Uint8Array(readFileSync(full));
  }

  /** Search full cached text across every readable document, returning bounded context and binary coverage gaps.
   * No network is used. Matching is case-insensitive; the first hit per document supplies a study snippet.
   */
  docsSearch(id:string,query:string):Record<string,unknown>{
    const matches:Array<{id:string;title:string;snippet:string}>=[],unreadable:Array<{id:string;title:string;reason:string}>=[];
    for(const d of this.allDocs(this.get(id))){if(!d.path)continue;if(!['markdown','text','html'].includes(d.format)){unreadable.push({id:d.id,title:d.title,reason:'Attachment requires an external document viewer'});continue;}
      try{const raw=decodeText(this.docBytes(d)),text=d.format==='html'?htmlDocument(raw):raw;const at=text.toLowerCase().indexOf(query.toLowerCase());if(at>=0)matches.push({id:d.id,title:d.title,snippet:text.slice(Math.max(0,at-100),at+query.length+220)});}catch(e){unreadable.push({id:d.id,title:d.title,reason:(e as Error).message});}}
    return {matches,unreadable};
  }

  /** Return cached original markup for constrained style inference; callers must never execute this text. */
  docsStyleSource(id:string,docId:string):Record<string,unknown>{
    const d=this.allDocs(this.get(id)).find(x=>x.id===docId);if(!d)throw new HubError('not_found','Document not found');
    const raw=this.lib.abs(`${this.docDir(id)}/originals/${slugify(docId)}.html`);
    const text=existsSync(raw)?readFileSync(raw,'utf8'):decodeText(this.docBytes(d));
    return {title:d.title,text:text.slice(0,2_000_000),url:d.url??d.provenance.url??'',truncated:text.length>2_000_000};
  }

  /** Read a stored document as inert text with provenance and a paginated outline; binaries remain downloadable. */
  docsRead(id: string, docId: string, opts: { offset?: number; maxChars?: number } = {}): Record<string, unknown> {
    const rec = this.get(id);
    const d = this.allDocs(rec).find((x) => x.id === docId);
    if (!d) throw new HubError('not_found', `${rec.name} has no document "${docId}".`, { hint: 'Call hub.docs.list for the ids.' });
    const base = { id, docId, title: d.title, kind: d.kind, format: d.format, provenance: d.provenance };
    if (d.format === 'link') return { ...base, url: d.url, text: null, note: 'Link only: open it in a browser, or call hub.docs.collect to store it when its host is allowed.' };
    if (d.format === 'pdf' || d.format === 'docx' || d.format === 'binary') {
      this.docBytes(d);
      return { ...base, text: null, path: this.lib.abs(d.path!), openExternally: true, note: `${d.format.toUpperCase()} documents are stored and opened with the system viewer.` };
    }
    let text = decodeText(this.docBytes(d));
    if (d.format === 'html') text = htmlDocument(text);
    const offset = Math.max(0, opts.offset ?? 0);
    const max = Math.max(200, Math.min(200_000, opts.maxChars ?? 60_000));
    const outline = d.format === 'markdown' || d.format === 'html' ? outlineOf(parseMarkdown(text)) : [];
    return { ...base, text: text.slice(offset, offset + max), totalChars: text.length, offset, truncated: offset + max < text.length, outline };
  }

  /** Discover and cache a public document tree, preserving raw HTML and recording failures instead of a false success.
   * Optional URLs seed missing maker manuals; maxPages controls bounded crawling. Cancellation preserves completed pages.
   * Returns stored documents, unresolved nodes, and coverage of the discovered public tree, never a claim about private docs.
   */
  async docsCollect(id: string, p: Progress & {urls?:string[];maxPages?:number} = {}): Promise<Record<string, unknown>> {
    if(this.ctx.host.isOffline())throw new HubError('offline','Strict offline mode: collecting documentation needs the network. Cached documents remain available.');
    const rec = this.get(id);
    const dir = this.docDir(id);
    const added: DocRef[] = [];
    const collection=await collectDocumentTree(this.ctx,rec,{...p,previous:this.ctx.kv.get<DocumentTree>(`docs-tree:${id}`),store:page=>{
      const {node,bytes,format}=page;
      const rel=`${dir}/${slugify(node.id)}.${format==='markdown'?'md':format==='text'?'txt':format}`;
      atomicWrite(this.lib.abs(rel),bytes);
      if(page.originalFormat==='html')atomicWrite(this.lib.abs(`${dir}/originals/${slugify(node.id)}.html`),page.originalBytes);
      const repoDoc=rec.repo&&new URL(node.url).hostname==='raw.githubusercontent.com';
      added.push({id:node.id,title:node.title,kind:docKind(basename(new URL(node.url).pathname)),format,path:rel,url:node.url,size:bytes.length,sha256:sha256Hex(bytes),provenance:provenance(repoDoc?`github:${rec.repo}`:node.url,{url:node.url,sha256:sha256Hex(bytes),revision:repoDoc?(rec.versions.find(v=>v.sourceRev)?.sourceRev??rec.versions[0]?.tag??'HEAD'):undefined,license:rec.license??undefined,note:'Public documentation collected by fBox; HTML converted to inert study text, original retained.'},'observed')});
    }});
    const latest=this.get(id);
    for(const d of latest.docs)if(d.path&&!collection.nodes.some(n=>n.id===d.id))collection.nodes.push({id:d.id,title:d.title,url:d.url??`library:${d.path}`,parentId:null,depth:0,status:'stored',format:d.format});
    if(collection.nodes.length)collection.notes=collection.notes.filter(n=>!n.startsWith('No public documentation'));
    collection.complete=collection.nodes.length>0&&collection.nodes.every(n=>n.status==='stored')&&!collection.notes.length;
    if(added.length)this.save({...latest,docs:[...latest.docs.filter(d=>!added.some(a=>a.id===d.id)),...added]});
    this.ctx.kv.set(`docs-tree:${id}`,collection);
    this.ctx.kv.set(`docs-tree-version:${id}`,this.get(id).versions.map(v=>v.sourceRev??v.tag??v.version).join('|'));
    atomicWrite(this.lib.abs(`${dir}/tree.json`),JSON.stringify(collection,null,2));
    p.progress?.(1);
    return {id,stored:added.map(d=>({id:d.id,title:d.title,format:d.format,size:d.size})),skipped:collection.nodes.filter(n=>n.status!=='stored').map(n=>({title:n.title,url:n.url,reason:n.reason})),collection};
  }

  /** Collect documents after acquisition without turning a successfully verified firmware into a failed download. */
  async collectAfterDownload(id:string,p:Progress={}):Promise<Record<string,unknown>> {
    const cached=this.ctx.kv.get<DocumentTree>(`docs-tree:${id}`);
    if(cached&&this.ctx.kv.get<string>(`docs-tree-version:${id}`)===this.get(id).versions.map(v=>v.sourceRev??v.tag??v.version).join('|'))return {collection:cached,cached:true};
    try{return await this.docsCollect(id,p);}catch(e){const collection={complete:false,notes:[(e as Error).message],nodes:[],at:new Date().toISOString(),maxPages:256};this.ctx.kv.set(`docs-tree:${id}`,collection);return {collection};}
  }

  /** Prepare cached readable text for deterministic comparisons; HTML is inert, binary attachments are excluded. */
  private textDocs(rec: FirmwareRecord): DocInput[] {
    const out: DocInput[] = [];
    for (const d of this.allDocs(rec)) {
      if (!d.path || (d.format !== 'markdown' && d.format !== 'text' && d.format !== 'html')) continue;
      if (d.kind === 'license') continue;
      try { const text=decodeText(this.docBytes(d));out.push({ title: d.title, text: (d.format==='html'?htmlDocument(text):text).slice(0, 400_000) }); } catch { /* a missing file is simply not compared */ }
    }
    return out;
  }

  docsCompare(a: string, b: string, opts: { maxSections?: number } = {}): Record<string, unknown> {
    const ra = this.get(a);
    const rb = this.get(b);
    const da = this.textDocs(ra);
    const db = this.textDocs(rb);
    const cmp = compareDocs(da, db, { maxDiffLines: 60 });
    const max = Math.max(1, Math.min(400, opts.maxSections ?? 120));
    return {
      a: { id: a, name: ra.name, documents: da.map((d) => d.title) }, b: { id: b, name: rb.name, documents: db.map((d) => d.title) },
      summary: cmp.summary, sections: cmp.sections.slice(0, max), sectionsTruncated: cmp.sections.length > max,
      tables: cmp.tables.slice(0, 40).map((t) => ({ ...t, rows: t.rows.slice(0, 80) })),
      note: 'Deterministic comparison: sections are matched by heading text; tables come from Markdown tables and list items under headings both firmwares have.',
    };
  }

  /** Export cached documents and the discovery manifest, preserving coverage gaps and provenance in the project. */
  docsExport(id: string, format: 'folder' | 'zip'): Record<string, unknown> {
    const rec = this.get(id);
    const docs = this.allDocs(rec);
    const files: Record<string, Uint8Array> = {};
    const collection=this.ctx.kv.get<DocumentTree>(`docs-tree:${id}`);
    if(collection)files['document-tree.json']=strToU8(JSON.stringify(collection,null,2));
    const index = [`# ${rec.name} — documentation export`, '', `Exported by fBox on ${new Date(this.now()).toISOString()}.`, '', '| File | Title | Kind | Origin | Revision | Licence |', '| --- | --- | --- | --- | --- | --- |'];
    const linksOnly: string[] = [];
    for (const d of docs) {
      if (!d.path) { linksOnly.push(`- ${d.title}: ${d.url}`); continue; }
      if (isPrivateVendorFile(d.path)) continue;
      let bytes: Uint8Array;
      try { bytes = this.docBytes(d); } catch { continue; }
      let name = `${slugify(d.title.replace(/\.[^.]+$/, ''))}${extname(d.path) || '.txt'}`;
      for (let i = 2; files[name]; i++) name = `${slugify(d.title.replace(/\.[^.]+$/, ''))}-${i}${extname(d.path) || '.txt'}`;
      files[name] = bytes;
      index.push(`| ${name} | ${d.title.replace(/\|/g, '/')} | ${d.kind} | ${d.provenance.origin} | ${d.provenance.revision ?? ''} | ${d.provenance.license ?? rec.license ?? 'not stated'} |`);
    }
    if (linksOnly.length) index.push('', '## Linked documents (not stored)', '', ...linksOnly);
    files['INDEX.md'] = strToU8(index.join('\n') + '\n');
    const slug = slugify(rec.id.replace(':', '-'));
    const count = Object.keys(files).length - 1 - (collection?1:0);
    if (format === 'zip') {
      const rel = `reports/firmware-docs/${slug}.zip`;
      const target = this.host.resolveInProject(rel);
      atomicWrite(target, zipSync(files, { level: 6 }));
      return { id, format, path: rel, absolutePath: target, documents: count, linkedOnly: linksOnly.length };
    }
    const rel = `reports/firmware-docs/${slug}`;
    const dir = this.host.resolveInProject(rel);
    mkdirSync(dir, { recursive: true });
    for (const [name, bytes] of Object.entries(files)) atomicWrite(resolveInside(dir, name), bytes);
    return { id, format, path: rel, absolutePath: dir, documents: count, linkedOnly: linksOnly.length };
  }

  // -- project ---------------------------------------------------------------------------------------------------------

  addToProject(id: string, role: 'base' | 'donor', version: string | undefined, ctx: Pick<ToolContext, 'source'>): Record<string, unknown> {
    const rec = this.get(id);
    const project = this.host.requireProject();
    const v = version ? this.findVersion(rec, version) : rec.versions.find((x) => x.package || x.sourcePath) ?? rec.versions[0];
    if (project.firmware.some((f) => f.id === id && f.role === role && (f.version ?? null) === (v?.version ?? null))) {
      throw new HubError('invalid_input', `${rec.name}${v ? ` ${v.version}` : ''} is already referenced as ${role} in this project.`, { retryable: false });
    }
    const ref: FirmwareRef = {
      id, name: rec.name, version: v?.version, role, capability: rec.capability,
      provenance: {
        origin: rec.provenance.origin, url: rec.links.source ?? rec.links.site ?? rec.provenance.url, revision: v?.sourceRev ?? v?.tag ?? undefined,
        sha256: v?.package?.sha256, license: rec.license ?? undefined, confidence: v?.package ? 'observed' : 'unknown',
        note: [v?.package ? `Package verified by ${v.package.verifiedBy}.` : 'No package in the library yet.', rec.capabilityNote].join(' '),
      },
    };
    const event = this.host.apply(cmd.addFirmwareRef(project, ref), ctx);
    return { id, role, version: v?.version ?? null, capability: rec.capability, revision: (event as { revision?: number }).revision ?? null, inLibrary: !!v?.package || !!v?.sourcePath };
  }
}

export function createHubService(host: HostServices, options: HubServiceOptions = {}): HubService {
  return new HubService(host, options);
}

// ---------------------------------------------------------------------------------------------
// Tools
// ---------------------------------------------------------------------------------------------

/** Run a service call and turn typed errors into actionable tool failures. */
async function run<T>(fn: () => Promise<T> | T): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof ToolFailure) throw err;
    if (err instanceof HubError) fail(err.code, err.message, { hint: err.hint, retryable: err.retryable, details: err.details });
    if (err instanceof FwscError) fail('invalid_package', err.message, { details: { fwsc: err.code, offset: err.offset }, retryable: false });
    if (err instanceof ArchiveError) fail(err.code, err.message, { details: err.entries, retryable: false });
    const code = (err as { code?: string } | null)?.code;
    if (code === 'ENOENT') fail('not_found', err instanceof Error ? err.message : String(err), { retryable: false });
    if (code === 'EACCES' || code === 'EPERM') fail('access_denied', err instanceof Error ? err.message : String(err), { retryable: false });
    throw err;
  }
}

const Id = z.string().min(1).max(200).describe('Firmware id from hub.search, e.g. "hub:felucca".');
const SourceEnum = z.enum(['firmware-hub', 'fm1-editor', 'm-vave', 'github-repo', 'local']);
const oneOrMany = <T extends z.ZodType>(t: T) => z.union([t, z.array(t)]);

const versionRow = (v: FirmwareVersion) => ({ version: v.version, date: v.date, tag: v.tag, beta: v.beta, hubChecked: v.hubChecked, pinned: v.pinned, downloadable: v.route.kind !== 'none', downloaded: !!v.package, sourcePinned: v.sourceRev, sourceImported: !!v.sourcePath, sha256: v.package?.sha256 ?? v.expected.sha256, size: v.package?.size ?? v.expected.size, identity: v.package?.identity ?? v.identity, verifiedBy: v.package?.verifiedBy ?? null, note: v.route.kind === 'none' ? v.route.reason : v.note, openUrl: v.route.kind === 'none' ? v.route.openUrl : v.releaseUrl, changelog: v.changelog ? v.changelog.slice(0, 600) : null });

export function hubTools(service: HubService): ToolDef[] {
  const s = service;
  return [
    defineTool({
      name: 'hub.sources', family: 'hub', version: '1.0.0', readOnly: true, permissions: [],
      description: 'List firmware sources with their access rules, entry counts, last refresh and when the next refresh is allowed.',
      input: z.object({}),
      handler: () => run(() => ({ sources: s.sources() })),
    }),
    defineTool({
      name: 'hub.status', family: 'hub', version: '1.0.0', readOnly: true, permissions: [],
      description: 'Hub state: offline flag, per-source last/next refresh, GitHub rate-limit state, cache size, attribution.',
      input: z.object({}),
      handler: () => run(() => s.status()),
    }),
    defineTool({
      name: 'hub.refresh', family: 'hub', version: '1.0.0', permissions: ['network'], timeoutMs: 120_000,
      description: 'Read a source\'s firmware listing from the network. Each source has a minimum interval (The Firmware Hub: once per 24 h) that cannot be overridden; inside it the cached catalogue is served and the reply says when the next refresh is allowed.',
      input: z.object({ source: SourceEnum.default('firmware-hub') }),
      summarize: (i) => `Refresh the ${i.source} firmware listing`,
      handler: (i) => run(() => s.refresh(i.source)),
    }),
    defineTool({
      name: 'hub.search', family: 'hub', version: '1.0.0', readOnly: true, permissions: [],
      description: 'Search the cached firmware catalogues (works offline). Returns compact rows; use hub.get for one firmware.',
      input: z.object({
        query: z.string().max(200).optional(), source: oneOrMany(SourceEnum).optional(), kind: z.enum(['official', 'community']).optional(),
        style: oneOrMany(z.string().max(40)).optional(), sourceAvailability: oneOrMany(z.enum(['open', 'closed', 'unknown'])).optional(),
        capability: oneOrMany(z.enum(['full-source', 'partial-source', 'binary-only', 'docs-only'])).optional(), license: z.string().max(60).optional(),
        downloaded: z.boolean().optional(), importStatus: oneOrMany(z.enum(['not-downloaded', 'downloaded', 'imported', 'link-only', 'unavailable', 'withdrawn'])).optional(),
        device: z.string().max(60).optional(), flashChip: z.enum(['new', 'old']).optional(), stableOnly: z.boolean().optional(), tag: z.string().max(60).optional(),
        sort: z.enum(['relevance', 'name', 'date', 'installs', 'stars']).optional(), offset: z.number().int().min(0).optional(), limit: z.number().int().min(1).max(1000).default(30),
      }),
      handler: (i) => run(() => s.search(i)),
    }),
    defineTool({
      name: 'hub.get', family: 'hub', version: '1.0.0', readOnly: true, permissions: [],
      description: 'Full record of one firmware: versions, licence, source availability, capability (and what it allows), compatibility, links, provenance, library state.',
      input: z.object({ id: Id }),
      handler: (i) => run(() => { const r = s.get(i.id); return { firmware: r, capabilityInfo: CAPABILITY_INFO[r.capability], attribution: r.source === 'firmware-hub' ? HUB_ATTRIBUTION : null }; }),
    }),
    defineTool({
      name: 'hub.versions', family: 'hub', version: '1.0.0', readOnly: true, permissions: [],
      description: 'Versions of a firmware known without the network: the catalogue version plus the cached release history (works offline). Call hub.loadHistory to read the releases published by its maker.',
      input: z.object({ id: Id }),
      handler: (i) => run(() => { const r = s.versions(i.id); return { ...r, versions: r.versions.map(versionRow) }; }),
    }),
    defineTool({
      name: 'hub.loadHistory', family: 'hub', version: '1.0.0', permissions: ['network'], timeoutMs: 60_000,
      description: 'Read the release history of a firmware from its GitHub releases (cached for an hour; one API request, 60 per hour unauthenticated). Older versions are verified by GitHub digest and are not checked by the hub.',
      input: z.object({ id: Id }),
      summarize: (i) => `Load the release history of ${i.id}`,
      handler: (i) => run(async () => { const r = await s.loadHistory(i.id); return { ...r, versions: r.versions.map(versionRow) }; }),
    }),
    defineTool({
      name: 'hub.download', family: 'hub', version: '1.0.0', permissions: ['network', 'fs.write'], timeoutMs: 15 * 60_000,
      description: 'Download one firmware package from its maker\'s release into the offline library. Resumes partial downloads, verifies SHA-256 against the catalogue (a mismatch quarantines the file and fails), then checks the package. Reports progress; can be cancelled.',
      input: z.object({ id: Id, version: z.string().max(80).optional() }),
      summarize: (i) => `Download firmware ${i.id}${i.version ? ` ${i.version}` : ''}`,
      handler: (i, ctx) => run(async() => {let last=0;const progress=(f:number,m?:string)=>{last=Math.max(last,f);ctx.progress?.(last,m);};const result=await s.download(i.id,i.version??null,{signal:ctx.signal,progress:(f,m)=>progress(f*.7,m)});return {...result,documentation:await s.collectAfterDownload(i.id,{signal:ctx.signal,progress:(f,m)=>progress(.7+f*.3,m)})};}),
    }),
    defineTool({
      name: 'hub.pin', family: 'hub', version: '1.0.0', permissions: ['fs.write'],
      description: 'Pin or unpin a firmware version (pinned versions are the default for inspection and project references).',
      input: z.object({ id: Id, version: z.string().max(80), pinned: z.boolean().default(true) }),
      handler: (i) => run(() => s.setPinned(i.id, i.version, i.pinned)),
    }),
    defineTool({
      name: 'hub.importLocal', family: 'hub', version: '1.0.0', permissions: ['fs.read', 'fs.write'], timeoutMs: 10 * 60_000,
      description: 'Import a local file or folder: .fwsc package, zip, raw .bin, ELF, source directory, git checkout or an authorised hardware backup. The type is detected from content. A file whose SHA-256 a catalogue pins is verified and filed under that firmware (the route for link-only and manual-download firmware).',
      input: z.object({
        path: z.string().max(1024).optional(), bytesBase64: z.string().max(360_000_000).optional(), fileName: z.string().max(255).optional(), name: z.string().max(120).optional(),
        attachTo: Id.optional().describe('Attach the file to this catalogue entry instead of creating a local item.'), version: z.string().max(80).optional(),
        authorizedBackup: z.boolean().optional().describe('Required to import a full 1 MiB flash dump: confirms it is from a device you may service.'),
      }).refine((v) => (v.path === undefined) !== (v.bytesBase64 === undefined), { message: 'Give exactly one of path or bytesBase64.' }),
      summarize: (i) => `Import ${i.path ?? i.fileName ?? 'a dropped file'} into the firmware library`,
      handler: (i) => run(() => s.importLocal(i)),
    }),
    defineTool({
      name: 'hub.importGithub', family: 'hub', version: '1.0.0', permissions: ['network', 'fs.write'], timeoutMs: 20 * 60_000,
      description: 'Add any GitHub owner/repo (releases, licence from the API) and import its source archive pinned to a commit; or pin the source of an existing catalogue entry by id. Archives are extracted with traversal, symlink, size and file-count checks.',
      input: z.object({ repo: z.string().max(220).optional(), id: Id.optional(), ref: z.string().max(200).optional().describe('Branch, tag or commit; default: the entry\'s release tag, else the default branch.'), source: z.boolean().default(true) })
        .refine((v) => (v.repo === undefined) !== (v.id === undefined), { message: 'Give exactly one of repo or id.' }),
      summarize: (i) => `Import ${i.repo ?? i.id} from GitHub${i.source ? ' with its source' : ''}`,
      handler: (i, ctx) => run(async() => {const result=await s.importGithub(i,{signal:ctx.signal,progress:ctx.progress});return {...result,documentation:await s.collectAfterDownload(String(result.id),{signal:ctx.signal,progress:ctx.progress})};}),
    }),
    defineTool({
      name: 'hub.library', family: 'hub', version: '1.0.0', readOnly: true, permissions: [],
      description: 'What is in the offline firmware library: packages (hash, size, how verified), pinned source trees, stored documents.',
      input: z.object({}),
      handler: () => run(() => ({ items: s.library(), root: s.lib.root })),
    }),
    defineTool({
      name: 'hub.remove', family: 'hub', version: '1.0.0', permissions: ['destructive', 'fs.write'],
      description: 'Delete a firmware\'s cached packages, source trees and stored documents from the library (one version, or everything). The catalogue entry stays.',
      input: z.object({ id: Id, version: z.string().max(80).optional() }),
      summarize: (i) => `Delete ${i.version ? `version ${i.version} of ` : 'all cached files of '}${i.id} from the firmware library`,
      handler: (i) => run(() => s.remove(i.id, i.version)),
    }),
    defineTool({
      name: 'hub.inspectPackage', family: 'hub', version: '1.0.0', readOnly: true, permissions: ['fs.read'],
      description: 'Parse a .fwsc package: identity, entries with sizes and CRC status, flash layout (boot head, app area, regions), protected regions from the hardware profile. Optional hex preview of a byte range.',
      input: z.object({
        id: Id.optional(), version: z.string().max(80).optional(), sha256: z.string().regex(/^[0-9a-f]{64}$/).optional(), path: z.string().max(1024).optional(),
        hex: z.object({ target: z.string().max(32).default('flash'), offset: z.number().int().min(0).default(0), length: z.number().int().min(1).max(4096).default(256) }).optional(),
      }),
      handler: (i) => run(() => s.inspectPackage(i)),
    }),
    defineTool({
      name: 'hub.hexPreview', family: 'hub', version: '1.0.0', readOnly: true, permissions: [],
      description: 'Hex preview of any file in the firmware library by id or sha256 (raw binary, flash image, ELF, package): type detected from content, size, hash and a byte range. Nothing is interpreted; use hub.inspectPackage for the structure of a .fwsc package.',
      input: z.object({ id: Id.optional(), version: z.string().max(80).optional(), sha256: z.string().regex(/^[0-9a-f]{64}$/).optional(), offset: z.number().int().min(0).default(0), length: z.number().int().min(1).max(4096).default(256) })
        .refine((v) => v.id !== undefined || v.sha256 !== undefined, { message: 'Give an id or a sha256.' }),
      handler: (i) => run(() => s.hexPreview(i)),
    }),
    defineTool({
      name: 'hub.extractPackage', family: 'hub', version: '1.0.0', permissions: ['fs.write'],
      description: 'Write a package\'s parts beside its blob in the library: flash.bin (deciphered), flash.raw.bin (as stored), ota.bin, app.bin, auxiliary entries and a manifest.',
      input: z.object({ id: Id.optional(), version: z.string().max(80).optional(), sha256: z.string().regex(/^[0-9a-f]{64}$/).optional() }),
      handler: (i) => run(() => s.extractPackage(i)),
    }),
    defineTool({
      name: 'hub.screenshot', family: 'hub', version: '1.0.0', readOnly: true, permissions: [],
      description: 'The picture of a firmware as a data URL from the cache (works offline). dataUrl is null when it has not been fetched yet: call hub.fetchScreenshot. The picture belongs to its maker; the credit is returned with it.',
      input: z.object({ id: Id, index: z.number().int().min(0).max(20).default(0) }),
      handler: (i) => run(() => s.screenshot(i.id, i.index)),
    }),
    defineTool({
      name: 'hub.fetchScreenshot', family: 'hub', version: '1.0.0', permissions: ['network'], timeoutMs: 60_000,
      description: 'Download the picture of a firmware from its maker\'s repository into the cache (never from the hub) and return it as a data URL.',
      input: z.object({ id: Id, index: z.number().int().min(0).max(20).default(0) }),
      summarize: (i) => `Fetch the picture of ${i.id}`,
      handler: (i) => run(() => s.fetchScreenshot(i.id, i.index)),
    }),
    defineTool({
      name: 'hub.media.list', family: 'hub', version: '1.0.0', readOnly: true, permissions: [],
      description: 'Maker imagery in the cache (works offline): per firmware its pictures (role hero / logo / gallery / social, source URL, fetch date, maker, ownership note), tagline, brand colour, what was refused and why; plus the background refresh job. No picture data: use hub.media.get.',
      input: z.object({ ids: z.array(Id).max(1000).optional().describe('Only these firmwares; default every cached one.') }),
      handler: (i) => run(() => ({ ...s.media.list(i.ids), note: MAKER_OWNERSHIP_NOTE })),
    }),
    defineTool({
      name: 'hub.media.get', family: 'hub', version: '1.0.0', readOnly: true, permissions: [],
      description: 'One firmware\'s cached maker imagery as data URLs (optionally only some roles) with its README text prepared for the safe markdown renderer. Works offline; never touches the network.',
      input: z.object({ id: Id, roles: z.array(z.enum(['hero', 'logo', 'gallery', 'social'])).max(4).optional(), max: z.number().int().min(1).max(20).optional() }),
      handler: (i) => run(() => ({ ...s.media.get(i.id, { roles: i.roles, max: i.max }), note: MAKER_OWNERSHIP_NOTE })),
    }),
    defineTool({
      name: 'hub.media.refresh', family: 'hub', version: '1.0.0', permissions: ['network'], timeoutMs: 5 * 60_000,
      description: 'Fetch maker imagery (catalogue picture, README pictures and text, custom social preview, image release assets, the maker\'s website og:image / logo / theme colour) for one firmware (waits) or for several in the background (concurrency-capped; progress in hub.media.list). Only the maker\'s own sources; never The Firmware Hub\'s mirrors or denied hosts; robots.txt, per-host rate limits, 2 MiB per picture, content sniffing and SVG sanitising apply. Re-reads a firmware at most once a day unless force.',
      input: z.object({ id: Id.optional(), ids: z.array(Id).min(1).max(500).optional(), force: z.boolean().default(false) })
        .refine((v) => (v.id === undefined) !== (v.ids === undefined), { message: 'Give exactly one of id or ids.' }),
      summarize: (i) => (i.id ? `Fetch the maker imagery of ${i.id}` : `Fetch the maker imagery of ${i.ids!.length} firmwares in the background`),
      handler: (i, ctx) => run(async () => {
        if (i.id) {
          const m: FirmwareMedia & { fromCache: boolean } = await s.media.refresh(s.get(i.id), { force: i.force, signal: ctx.signal });
          return { id: m.id, fromCache: m.fromCache, pictures: m.items.map((x) => ({ role: x.role, source: x.source, url: x.url, type: x.type, bytes: x.bytes })), tagline: m.tagline, themeColor: m.themeColor, readme: !!m.readme, refused: m.refused, notes: m.notes, viewOnMakerSite: m.viewOnMakerSite };
        }
        const recs = i.ids!.map((id) => s.get(id));
        return { job: s.media.startJob(recs, { force: i.force }) };
      }),
    }),
    defineTool({
      name: 'hub.docs.list', family: 'hub', version: '1.0.0', readOnly: true, permissions: [],
      description: 'List a firmware\'s documentation set (listing text, README, docs, changelogs, manuals, links) with origin and revision.',
      input: z.object({ id: Id }),
      handler: (i) => run(() => s.docsList(i.id)),
    }),
    defineTool({name:'hub.docs.search',family:'hub',version:'1.0.0',readOnly:true,permissions:[],description:'Search full cached documentation text across the firmware tree. Returns matching documents with snippets and any unreadable attachments explicitly.',input:z.object({id:Id,query:z.string().trim().min(1).max(300)}),handler:i=>run(()=>s.docsSearch(i.id,i.query))}),
    defineTool({name:'hub.docs.styleSource',family:'hub',version:'1.0.0',readOnly:true,permissions:[],description:'Read cached document markup for data-only style inference. This is untrusted text, never executable HTML.',input:z.object({id:Id,docId:z.string().max(200)}),handler:i=>run(()=>s.docsStyleSource(i.id,i.docId))}),
    defineTool({
      name: 'hub.docs.read', family: 'hub', version: '1.0.0', readOnly: true, permissions: [],
      description: 'Read one document as text with its heading outline. PDF/DOCX documents return the stored file path to open externally.',
      input: z.object({ id: Id, docId: z.string().max(200), offset: z.number().int().min(0).optional(), maxChars: z.number().int().min(200).max(200_000).optional() }),
      handler: (i) => run(() => s.docsRead(i.id, i.docId, i)),
    }),
    defineTool({
      name: 'hub.docs.collect', family: 'hub', version: '1.0.0', permissions: ['network', 'fs.write'], timeoutMs: 5 * 60_000,
      description: 'Discover public manual chapters and repository documents, cache a browsable tree with provenance, and report missing, blocked or limited pages. Optional URLs supply missing manuals; complete means the discovered public tree, not private or undisclosed documents.',
      input: z.object({ id: Id, urls:z.array(z.string().url()).max(20).optional(),maxPages:z.number().int().min(1).max(2000).optional() }),
      summarize: (i) => `Fetch the documentation of ${i.id}`,
      handler: (i, ctx) => run(() => s.docsCollect(i.id, { urls:i.urls,maxPages:i.maxPages,signal: ctx.signal, progress: ctx.progress })),
    }),
    defineTool({
      name: 'hub.docs.export', family: 'hub', version: '1.0.0', permissions: ['project.write'],
      description: 'Export a firmware\'s stored documentation into the open project under reports/firmware-docs/ as a folder or zip, with an index of origins, revisions and licences.',
      input: z.object({ id: Id, format: z.enum(['folder', 'zip']).default('folder') }),
      summarize: (i) => `Export the documentation of ${i.id} into the project reports folder`,
      handler: (i) => run(() => s.docsExport(i.id, i.format)),
    }),
    defineTool({
      name: 'hub.docs.compare', family: 'hub', version: '1.0.0', readOnly: true, permissions: [],
      description: 'Compare two firmwares\' documentation deterministically: section-level diff by heading and side-by-side feature/controls tables where headings match.',
      input: z.object({ a: Id, b: Id, maxSections: z.number().int().min(1).max(400).optional() }),
      handler: (i) => run(() => s.docsCompare(i.a, i.b, i)),
    }),
    defineTool({
      name: 'hub.addToProject', family: 'hub', version: '1.0.0', permissions: ['project.write'],
      description: 'Reference a firmware in the open project as its base or as a donor of components (records version, hash, licence and provenance).',
      input: z.object({ id: Id, role: z.enum(['base', 'donor']), version: z.string().max(80).optional() }),
      summarize: (i) => `Reference firmware ${i.id} as ${i.role} in the project`,
      handler: (i, ctx) => run(() => s.addToProject(i.id, i.role, i.version, ctx)),
    }),
  ] as ToolDef[];
}

export function registerHubTools(registry: ToolRegistry, service: HubService): void {
  registry.registerAll(hubTools(service), '@fm1box/hub');
}

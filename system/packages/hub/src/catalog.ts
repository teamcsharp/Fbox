/**
 * Catalogue normalisation: every source's listing -> FirmwareRecord[] (pure).
 *
 * Inputs handled:
 *   - The Firmware Hub: the live `catalog.json` shape AND the FM1box discovery snapshot
 *     (docs/discovery/firmware-hub-catalog.json), which is shipped as the first-run seed.
 *   - fm1-editor.com/firmware/: the pre-rendered HTML listing (parse rules from
 *     docs/discovery/firmware-sources.md §2.2) and the discovery snapshot
 *     (docs/discovery/firmware-sources-catalog.json, sources[id=fm1-editor]).
 *   - m-vave.com/download: the generated `downloads-data.*.js` script and the discovery snapshot.
 *
 * Closed-source and link-only items are kept as records (importStatus link-only / unavailable); nothing
 * is dropped because it cannot be downloaded.
 */
import {
  emptyLinks, emptyVersion, githubRepoOf, httpUrl, importStatusOf, provenance, publishedHash, recordedHash, recordId, slugify,
  type Capability, type CatalogEntry, type Compatibility, type DocRef, type DownloadRoute, type FirmwareRecord,
  type FirmwareVersion, type HashOrigin, type Screenshot, type SourceAvailability,
} from './model';

export const HUB_URL = 'https://thefirmwarehub.com';
export const HUB_CATALOG_URL = 'https://thefirmwarehub.com/catalog.json';
/** Shown wherever hub data is listed (CC BY 4.0 requires the name, a working link, the licence and a change notice). */
export const HUB_ATTRIBUTION = {
  text: 'Firmware list: The Firmware Hub – https://thefirmwarehub.com',
  url: HUB_URL,
  license: 'CC BY 4.0',
  licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
  changes: 'FM1box normalises field names, adds its own capability classification and link-only cards; maker texts and pictures belong to their makers.',
} as const;

export const FM1_EDITOR_URL = 'https://fm1-editor.com/firmware/';
export const MVAVE_DOWNLOAD_URL = 'https://www.m-vave.com/download';
export const FM1_DEVICE = 'm-vave-fm-1';

/**
 * SHA-256 of official stock packages on record (docs/discovery/firmware-sources.md §6.1), each with where the hash
 * came from. Only V15's is published by M-VAVE; V16 and V14 are hashes FM1box recorded from files it obtained.
 */
export const KNOWN_OFFICIAL_PACKAGES: Record<string, { version: string; date: string; size: number; sha256: string; license: string | null; hashOrigin: HashOrigin }> = {
  'FM-1_016': {
    version: 'V16', date: '2026-10-21', size: 718196, sha256: 'd017fb65e70aca97ee29d944470c3515a74581df5c0576bf70de917c7b2b61d5', license: null,
    hashOrigin: recordedHash('hashed by FM1box discovery from the file M-VAVE serves at its OSS download URL; M-VAVE publishes only an MD5 ETag for it', '2026-12-01'),
  },
  'FM-1_015': {
    version: 'V15', date: '2026-07-30', size: 699956, sha256: 'db1642b2b6fa5c2cccb11ffd13878068bb28601678d3644049f99dc40e7edb8a', license: 'Apache-2.0 (as distributed by M-VAVE in m-vave/fm1_open)',
    hashOrigin: publishedHash('maker-published', 'pinned by M-VAVE in sdk/manifest.json and sdk/WebUpdate.js of m-vave/fm1_open', '2026-12-01'),
  },
  'FM-1_014': {
    version: 'V14', date: '2026-07-06', size: 704052, sha256: 'a1adca99b1f9823ff2873292be74877a7a14ca0846fca3d25a23aba2750162d3', license: null,
    hashOrigin: recordedHash('carved by FM1box discovery from M-UPGRADE-FM1.exe in M-VAVE\'s FM1.zip', '2026-12-01'),
  },
};
const HUB_PUBLISHED = (at: string | null): HashOrigin => publishedHash('catalogue-published', 'pinned in The Firmware Hub catalog.json', at);
/** The commit the hub cites for the stock V15 file inside M-VAVE's repository. */
const FM1_OPEN_STOCK_COMMIT = 'b178ac43c25f010c60a878056fb5331fe693fd62';

const HOSTS_AUTOMATED = /^(github\.com|raw\.githubusercontent\.com|objects\.githubusercontent\.com|release-assets\.githubusercontent\.com|codeload\.github\.com|yms-file-store\.oss-cn-hongkong\.aliyuncs\.com|manualf\.oss-cn-hongkong\.aliyuncs\.com)$/i;

/** True for hosts FM1box downloads from without a person in the loop (maker release hosts verified by discovery). */
export function isAutomatedDownloadHost(url: string): boolean {
  try {
    return HOSTS_AUTOMATED.test(new URL(url).hostname);
  } catch {
    return false;
  }
}

/**
 * Hosts FM1box never fetches from automatically, with the reason shown to the user. Seeded from discovery:
 * baudgirl.com's robots.txt disallows automated / AI agents (docs/discovery/firmware-sources.md §2.6), so its
 * firmware is listed with the maker's published URLs and hashes as a manual download + import.
 */
export const DENIED_HOSTS: Readonly<Record<string, string>> = {
  'baudgirl.com': 'baudgirl.com does not allow automated downloads (robots.txt). Open the page in your browser, download the file yourself, then import it — FM1box checks it against the maker\'s published SHA-256.',
};

/**
 * Files that must never be listed, shown or re-exported: M-VAVE's FM1.zip ships vendor debug logs and an
 * AppConfig.ini whose paths contain a private account identifier (docs/discovery/firmware-sources.md §5).
 * Applied to every documentation / asset listing built from an archive or folder.
 */
export function isPrivateVendorFile(path: string): boolean {
  const p = path.replace(/\\/g, '/').toLowerCase();
  const name = p.split('/').pop() ?? '';
  if (/\.log(\.\d+)?$/.test(name) || /^log[-_.]?\d/.test(name)) return true;
  if (name === 'appconfig.ini' || /\.(dmp|pdb|bak|tmp)$/.test(name)) return true;
  return /(^|\/)(logs?|crash(es|dumps?)?|debug[-_ ]?logs?)(\/)/.test(p);
}

/**
 * The hub's written rule: read catalog.json only; packages, pictures and source mirrors under /fw/ and /src/
 * (and its pages) are off limits. Returns the reason when a URL must not be requested.
 */
export function forbiddenUrlReason(url: string, denyHosts: Readonly<Record<string, string>> = DENIED_HOSTS): string | null {
  let u: URL;
  try { u = new URL(url); } catch { return 'not a valid URL'; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return `scheme ${u.protocol} is not allowed`;
  const host = u.hostname.toLowerCase();
  for (const [denied, why] of Object.entries(denyHosts)) {
    if (host === denied || host.endsWith('.' + denied)) return why;
  }
  if (host === 'thefirmwarehub.com' || host.endsWith('.thefirmwarehub.com')) {
    if (u.pathname !== '/catalog.json') return 'The Firmware Hub allows apps to read catalog.json only; packages must come from the makers\' releases.';
  }
  return null;
}

function asArray(v: unknown): string[] {
  if (Array.isArray(v)) return v.filter((x): x is string => typeof x === 'string');
  return typeof v === 'string' && v ? [v] : [];
}
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const sha = (v: unknown): string | null => (typeof v === 'string' && /^[0-9a-f]{64}$/i.test(v) ? v.toLowerCase() : null);
const baseName = (p: string | null): string | null => (p ? p.split(/[\\/]/).pop()!.split(/[?#]/)[0] || null : null);
function chip(v: unknown): Compatibility['flashChip'] {
  return v === 'new' || v === 'old' || v === 'any' ? v : null;
}
function hid(v: unknown): Compatibility['usbHid'] {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  return { keyboard: o.keyboard === true, mouse: o.mouse === true };
}
/** github.com/<o>/<r>/blob/<ref>/<path> -> raw.githubusercontent.com/<o>/<r>/<ref>/<path>. */
export function githubBlobToRaw(url: string | null): string | null {
  if (!url) return null;
  const m = /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/blob\/([^/]+)\/(.+)$/.exec(url);
  return m ? `https://raw.githubusercontent.com/${m[1]}/${m[2]}/${m[3]}/${m[4]}` : null;
}

function finish(rec: Omit<FirmwareRecord, 'importStatus'>): FirmwareRecord {
  return { ...rec, importStatus: importStatusOf(rec) };
}

function capabilityFor(av: SourceAvailability, opts: { license: string | null; hasPackageInfo: boolean; partial?: boolean }): { capability: Capability; note: string } {
  if (opts.partial) return { capability: 'partial-source', note: 'Part of this firmware is published only as a binary (stated by its source listing).' };
  if (av === 'open') {
    if (opts.license && /sdk exception/i.test(opts.license)) {
      return { capability: 'partial-source', note: 'Licence carries an SDK exception, which indicates linking against a binary SDK (inferred from the licence string; not verified in the repository).' };
    }
    return { capability: 'full-source', note: 'The listing links a public source repository. Completeness and buildability are not verified until the source is imported and built.' };
  }
  if (opts.hasPackageInfo) return { capability: 'binary-only', note: av === 'closed' ? 'Closed source; only the installable package exists.' : 'No source link was found; only the installable package is known.' };
  return { capability: 'docs-only', note: 'No source and no package location are known to FM1box; only public descriptions and links.' };
}

// ---------------------------------------------------------------------------------------------
// The Firmware Hub
// ---------------------------------------------------------------------------------------------

export interface HubCatalog {
  records: CatalogEntry[];
  /** `updated` string of the catalogue. */
  updated: string | null;
  /** Number of entries that came from catalog.json `firmwares` (excludes FM1box-maintained cards). */
  catalogCount: number;
  shape: 'live' | 'snapshot';
  attribution: typeof HUB_ATTRIBUTION;
}

function hubRoute(repo: string | null, assetId: string | null, tag: string | null, assetPattern: string | null, open: string | null, linkOnly: boolean): DownloadRoute {
  if (linkOnly) return { kind: 'none', reason: 'Installed from its maker\'s own page (link-only entry).', openUrl: open };
  if (repo && assetId && /^\d+$/.test(assetId)) return { kind: 'github-asset', repo, assetId };
  if (repo && tag) return { kind: 'github-tag', repo, tag, assetPattern };
  return { kind: 'none', reason: 'The catalogue names no maker release asset for this package; open the maker\'s page and import the file.', openUrl: open };
}

function hubRecordFromLive(e: Record<string, any>, at: string): FirmwareRecord | null {
  const id = str(e.id);
  if (!id) return null;
  const repo = str(e.repo) && /^[^/\s]+\/[^/\s]+$/.test(e.repo) ? (e.repo as string) : githubRepoOf(str(e.site));
  const tag = str(e.tag);
  const assetId = typeof e.asset === 'string' ? e.asset.trim().split(/\s+/)[0] : null;
  const linkOnly = e.linkOnly === true;
  const installUrl = httpUrl(typeof e.install === 'string' ? e.install : e.install?.url) ?? httpUrl(typeof e.externalInstall === 'string' ? e.externalInstall : e.externalInstall?.url);
  const release = httpUrl(e.release);
  const site = httpUrl(e.site);
  const version = emptyVersion(String(e.version ?? ''));
  version.date = str(e.date);
  version.tag = tag;
  version.beta = e.beta === true;
  version.expected = { sha256: sha(e.sha256), size: num(e.size), md5: null, fileName: baseName(str(e.pkg)), origin: sha(e.sha256) ? HUB_PUBLISHED(at) : null };
  version.route = hubRoute(repo, assetId, tag, str(e.assetPkg), installUrl ?? release ?? site, linkOnly);
  version.releaseUrl = release;
  version.identity = str(e.product);
  version.hubChecked = !!version.expected.sha256;
  version.sourceRev = str(e.provenance?.commit) ?? tag;
  const license = str(e.lic);
  const image = str(e.fmhub?.data?.image);
  const author = str(e.author) ?? 'unknown';
  const screenshots: Screenshot[] = repo && image && !image.includes('..')
    ? [{ url: `https://raw.githubusercontent.com/${repo}/HEAD/${image.replace(/^\/+/, '')}`, credit: author, cached: null }]
    : [];
  const tags = ['vintage', 'ambient', 'generative'].filter((t) => e[t] === true);
  if (e.dinghy === true) tags.push('built-with-dinghy');
  const cap = capabilityFor('open', { license, hasPackageInfo: true });
  return finish({
    id: recordId('firmware-hub', id), name: str(e.name) ?? id, author, source: 'firmware-hub', kind: 'community',
    style: asArray(e.kind), tags, description: str(e.what) ?? '', device: asArray(e.devices)[0] ?? FM1_DEVICE,
    versions: [version], sourceAvailability: 'open', capability: cap.capability, capabilityNote: cap.note,
    license, licenseNote: license ? null : 'Not stated in the catalogue (the hub page prints GPL-3.0 as default text; not verified).',
    repo, basedOn: asArray(e.base),
    links: { ...emptyLinks(), site, source: httpUrl(e.source), release, install: installUrl, editor: httpUrl(e.editor), play: httpUrl(e.play), cheatSheet: httpUrl(e.cheat), video: httpUrl(e.video), discussion: httpUrl(e.talk), listing: `${HUB_URL}/firmware/${encodeURIComponent(id)}/` },
    compatibility: { devices: asArray(e.devices), flashChip: chip(e.chip), loader: str(e.loader), usbHid: hid(e.hid), identityPattern: str(e.ident) },
    screenshots, docs: [], lastVerifiedAt: null, listing: 'catalog', linkOnly, notice: str(e.notice),
    stats: { stars: num(e.stars), installs: num(e.installs) },
    provenance: provenance(`hub:${id}`, { url: HUB_CATALOG_URL, revision: at, license: 'CC-BY-4.0 (catalogue compilation)', note: 'Maker texts and pictures belong to the maker.' }, 'observed'),
  });
}

function hubRecordFromSnapshot(e: Record<string, any>, at: string): FirmwareRecord | null {
  const id = str(e.id);
  if (!id) return null;
  const inCatalog = e.listing === 'catalog';
  const repo = githubRepoOf(str(e.repoUrl)) ?? githubRepoOf(str(e.sourceUrl));
  const linkOnly = e.linkOnly === true;
  const av: SourceAvailability = e.sourceAvailability === 'open' || e.sourceAvailability === 'closed' ? e.sourceAvailability : 'unknown';
  const author = str(e.author) && e.author !== 'UNKNOWN' ? (e.author as string) : 'unknown';
  const open = httpUrl(e.externalInstallUrl) ?? httpUrl(e.siteUrl) ?? httpUrl(e.sourceUrl);
  const versions: FirmwareVersion[] = (Array.isArray(e.versions) ? e.versions : []).map((v: Record<string, any>) => {
    const out = emptyVersion(String(v.version ?? ''));
    out.date = str(v.date);
    out.tag = str(v.tag);
    out.beta = v.beta === true;
    out.expected = {
      sha256: sha(v.publishedChecksum) ?? sha(v.sha256), size: num(v.size), md5: null, fileName: str(v.fileName),
      // publishedChecksum is the hash catalog.json (or its "stock" object) publishes; a bare sha256 is FM1box's own hash of a sample it downloaded.
      origin: sha(v.publishedChecksum) ? HUB_PUBLISHED(at) : sha(v.sha256) ? recordedHash('hashed by FM1box discovery from a sample downloaded from the maker\'s release', at) : null,
    };
    const raw = githubBlobToRaw(str(v.makerSourcePage));
    if (raw && out.expected.sha256) out.route = { kind: 'url', url: raw };
    else if (!out.expected.sha256) out.route = { kind: 'none', reason: str(v.downloadUrlStatus) ?? 'No package is published for this version.', openUrl: open };
    else out.route = hubRoute(repo, str(v.githubAssetId), out.tag, str(v.assetNamePattern), httpUrl(v.releaseUrl) ?? open, linkOnly);
    out.releaseUrl = httpUrl(v.releaseUrl);
    out.identity = str(v.identity);
    out.hubChecked = inCatalog && !!out.expected.sha256;
    out.sourceRev = str(v.builtFromSourceAttestation?.commit) ?? out.tag;
    return out;
  });
  const v0 = (Array.isArray(e.versions) ? e.versions[0] : null) as Record<string, any> | null;
  const license = str(e.license);
  const partial = /binary/i.test(String(e.sourceAvailabilityNote ?? '')) && /open/i.test(String(e.sourceAvailabilityNote ?? ''));
  const isStock = /^official-stock/.test(String(e.listing));
  const cap = isStock
    ? { capability: 'binary-only' as Capability, note: 'Official stock image: binary published by M-VAVE; no source for this firmware was found.' }
    : capabilityFor(av, { license, hasPackageInfo: versions.some((v) => !!v.expected.sha256), partial });
  return finish({
    id: recordId('firmware-hub', id), name: str(e.name) ?? id, author, source: 'firmware-hub',
    kind: /m-vave/i.test(author) ? 'official' : 'community',
    style: asArray(e.kind), tags: [...asArray(e.tags), ...(e.builtWithDinghy === true ? ['built-with-dinghy'] : [])],
    description: str(e.description) ?? '', device: str(e.device) ?? FM1_DEVICE, versions,
    sourceAvailability: partial ? 'open' : av, capability: cap.capability, capabilityNote: str(e.sourceAvailabilityNote) ? `${cap.note} Source note: ${e.sourceAvailabilityNote}` : cap.note,
    license, licenseNote: license ? null : inCatalog ? 'Not stated in the catalogue (the hub page prints GPL-3.0 as default text; not verified).' : 'Not stated.',
    repo, basedOn: asArray(e.basedOn),
    links: { ...emptyLinks(), site: httpUrl(e.siteUrl), source: httpUrl(e.sourceUrl), release: versions[0]?.releaseUrl ?? null, install: httpUrl(e.externalInstallUrl), editor: httpUrl(e.editorUrl), play: httpUrl(e.playUrl), cheatSheet: httpUrl(e.cheatSheetUrl), video: httpUrl(e.videoUrl), discussion: httpUrl(e.discussionUrl), listing: httpUrl(e.hubPage) },
    compatibility: { devices: asArray(e.devices), flashChip: chip(v0?.flashChip), loader: str(v0?.loader), usbHid: hid(v0?.usbHid), identityPattern: str(v0?.identityPattern) },
    screenshots: asArray(e.screenshots).map((u) => httpUrl(u)).filter((u): u is string => !!u).map((url) => ({ url, credit: author, cached: null })),
    docs: [], lastVerifiedAt: null, listing: String(e.listing ?? 'catalog'), linkOnly: linkOnly || (!inCatalog && versions.every((v) => v.route.kind === 'none')), notice: str(e.notice),
    stats: e.stats ? { stars: num(e.stats.stars), installs: num(e.stats.installs) } : null,
    provenance: provenance(`hub:${id}`, { url: inCatalog ? HUB_CATALOG_URL : httpUrl(e.hubPage) ?? HUB_URL, revision: at, license: inCatalog ? 'CC-BY-4.0 (catalogue compilation)' : undefined, note: inCatalog ? 'Maker texts and pictures belong to the maker.' : 'Not in catalog.json: card maintained by FM1box from the hub home page (docs/discovery/firmware-hub.md §5).' }, 'observed'),
  });
}

/**
 * Cards the hub shows (or mentions) outside catalog.json. They are appended to a live catalogue so that closed
 * and link-only firmware never disappears from the browser. Facts and wording: docs/discovery/firmware-hub.md §5,
 * observed 2026-12-01.
 */
export function hubLinkOnlyCards(at: string): FirmwareRecord[] {
  const card = (id: string, name: string, author: string, description: string, opts: { av: SourceAvailability; style: string[]; install: string; source?: string; listing: string; license?: string | null; partial?: boolean; page?: string }): FirmwareRecord => {
    const cap = capabilityFor(opts.av, { license: opts.license ?? null, hasPackageInfo: false, partial: opts.partial });
    return finish({
      id: recordId('firmware-hub', id), name, author, source: 'firmware-hub', kind: /m-vave/i.test(author) ? 'official' : 'community',
      style: opts.style, tags: ['link-only'], description, device: FM1_DEVICE, versions: [],
      sourceAvailability: opts.av, capability: cap.capability, capabilityNote: cap.note, license: opts.license ?? null,
      licenseNote: opts.license ? 'As stated on the hub card.' : 'Not stated.', repo: githubRepoOf(opts.source ?? null), basedOn: [],
      links: { ...emptyLinks(), site: opts.install, source: opts.source ?? null, install: opts.install, listing: opts.page ?? HUB_URL },
      compatibility: { devices: [FM1_DEVICE], flashChip: null, loader: null, usbHid: null, identityPattern: null },
      screenshots: [], docs: [], lastVerifiedAt: null, listing: opts.listing, linkOnly: true, notice: null, stats: null,
      provenance: provenance(`hub:${id}`, { url: opts.page ?? HUB_URL, revision: at, note: 'Not in catalog.json: card maintained by FM1box from the hub home page (docs/discovery/firmware-hub.md §5, observed 2026-12-01).' }, 'observed'),
    });
  };
  return [
    card('baudgirl', 'Baud Girl (FM-1+VA)', 'Madeline (Baud Girl)',
      'Virtual analog engine, 8-bit engine, FM engine, sequencer of up to 64 steps. Hub card: "Not open source, so not mirrored here: it installs on Madeline\'s own page".',
      { av: 'closed', style: ['groove'], install: 'https://baudgirl.com/work/FM-1+VA/install', listing: 'link-only-card (hub home page, not in catalog.json)', page: `${HUB_URL}/#baudgirl` }),
    card('groove-os', 'Groove OS', 'unknown',
      'Hub home page: "Looking for Groove OS? It is not open source, so it cannot be mirrored here: get it from its maker, groove-os.com." The hub gives no version or download data.',
      { av: 'closed', style: [], install: 'https://www.groove-os.com/', listing: 'mentioned-not-listed (one sentence on the hub home page)' }),
    card('fm1open', 'FM1 Open', 'M-VAVE (official)',
      'M-VAVE\'s own open firmware (V14 per the hub card). Hub card: "app GPL-3.0, sound engine closed source (binary SDK)"; "Not hosted here: there is no ready package to mirror, so it installs from M-VAVE\'s Workbench".',
      { av: 'open', partial: true, style: ['groove', 'dev'], install: 'https://open.m-vave.com/fm1-workbench', source: 'https://github.com/m-vave/fm1_open', listing: 'link-only-card (hub home page, not in catalog.json)', license: 'app GPL-3.0; sound engine closed-source binary SDK (as stated on the hub card)', page: `${HUB_URL}/#fm1open` }),
  ];
}

function hubStockRecord(stock: Record<string, any> | null | undefined, at: string): FirmwareRecord | null {
  const digest = sha(stock?.sha256);
  if (!stock || !digest) return null;
  const v = emptyVersion('V15');
  v.expected = { sha256: digest, size: num(stock.size), md5: null, fileName: baseName(str(stock.pkg)), origin: HUB_PUBLISHED(at) };
  const raw = githubBlobToRaw(str(stock.source));
  v.route = raw ? { kind: 'url', url: raw } : { kind: 'none', reason: 'The catalogue gives no maker URL for the stock image.', openUrl: MVAVE_DOWNLOAD_URL };
  v.identity = str(stock.product);
  v.hubChecked = true;
  v.releaseUrl = 'https://github.com/m-vave/fm1_open';
  const license = str(stock.license);
  return finish({
    id: recordId('firmware-hub', 'official-v15'), name: 'M-VAVE FM-1 official firmware V15', author: 'M-VAVE', source: 'firmware-hub', kind: 'official',
    style: [], tags: ['stock', 'recovery'], description: 'Official/recovery image. The hub serves it unchanged and accepts only this exact file (size + SHA-256 + identity).',
    device: FM1_DEVICE, versions: [v], sourceAvailability: 'closed', capability: 'binary-only',
    capabilityNote: 'Official stock image: binary published by M-VAVE; no source for this firmware was found.',
    license, licenseNote: license ? 'As stated by the hub for this file.' : 'Not stated.', repo: 'm-vave/fm1_open', basedOn: [],
    links: { ...emptyLinks(), site: MVAVE_DOWNLOAD_URL, source: null, release: 'https://github.com/m-vave/fm1_open', listing: `${HUB_URL}/#official` },
    compatibility: { devices: [FM1_DEVICE], flashChip: null, loader: 'mvave', usbHid: null, identityPattern: null },
    screenshots: [], docs: [], lastVerifiedAt: null, listing: 'official-stock (catalog.json "stock" object)', linkOnly: false, notice: str(stock.notice), stats: null,
    provenance: provenance('hub:official-v15', { url: HUB_CATALOG_URL, revision: at, license: license ?? undefined }, 'observed'),
  });
}

/** Normalise the hub catalogue (live `catalog.json` or the discovery snapshot). Unknown fields are ignored, never fatal. */
export function normalizeHubCatalog(input: unknown, fetchedAt?: string): HubCatalog {
  const j = (input && typeof input === 'object' ? input : {}) as Record<string, any>;
  const records: FirmwareRecord[] = [];
  const seen = new Set<string>();
  const push = (r: FirmwareRecord | null): void => {
    if (r && !seen.has(r.id)) { seen.add(r.id); records.push(r); }
  };
  if (Array.isArray(j.firmwares)) {
    const at = fetchedAt ?? str(j.updated) ?? '';
    let n = 0;
    for (const e of j.firmwares) {
      if (!e || typeof e !== 'object') continue;
      const before = records.length;
      push(hubRecordFromLive(e, at));
      if (records.length > before) n++;
    }
    push(hubStockRecord(j.stock, at));
    for (const c of hubLinkOnlyCards(at)) push(c);
    return { records, updated: str(j.updated), catalogCount: n, shape: 'live', attribution: HUB_ATTRIBUTION };
  }
  if (Array.isArray(j.firmware)) {
    const at = fetchedAt ?? str(j.fetchedAt) ?? '';
    let n = 0;
    for (const e of j.firmware) {
      if (!e || typeof e !== 'object') continue;
      const r = hubRecordFromSnapshot(e, at);
      if (r && e.listing === 'catalog' && !seen.has(r.id)) n++;
      push(r);
    }
    for (const c of hubLinkOnlyCards(at)) push(c);
    return { records, updated: str(j.catalogUpdated), catalogCount: n, shape: 'snapshot', attribution: HUB_ATTRIBUTION };
  }
  throw Object.assign(new Error('Not a Firmware Hub catalogue: neither "firmwares" (catalog.json) nor "firmware" (snapshot) is an array.'), { code: 'bad_catalog' });
}

// ---------------------------------------------------------------------------------------------
// fm1-editor.com/firmware/
// ---------------------------------------------------------------------------------------------

/** Intermediate shape shared by the HTML parser and the discovery snapshot. */
export interface Fm1EditorItem {
  id: string;
  name: string;
  author: string;
  description: string;
  categories: string[];
  version: string | null;
  stage: string | null;
  updated: string | null;
  stars: number | null;
  pinned: boolean;
  editorTags: string[];
  links: Array<{ label: string; url: string; role: string | null }>;
  /** Pictures the listing shows for the entry when they are the maker's own (absolute URLs off fm1-editor.com). */
  images?: string[];
}

const ENTITY: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', middot: '·', ndash: '–', mdash: '—', hellip: '…', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”' };
function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m;
    }
    return ENTITY[e.toLowerCase()] ?? m;
  });
}
const textOf = (html: string): string => decodeEntities(html.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
function attr(tag: string, name: string): string | null {
  const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(tag);
  return m ? decodeEntities(m[1] ?? m[2] ?? '') : null;
}
const ICON_ROLE: Record<string, string> = { 'icon-tag': 'release', 'icon-github': 'source', 'icon-download': 'install', 'icon-play': 'play', 'icon-book': 'manual', 'icon-sliders': 'editor', 'icon-globe': 'site' };

/**
 * Parse the pre-rendered listing page. Rules from docs/discovery/firmware-sources.md §2.2: one
 * `<article class="firmware-entry" id=...>` per firmware; closing tags may be wrapped (`</a\n>`); HTML comments
 * contain example markup and are stripped first. The watch list (`li.firmware-watch-item`) is returned separately.
 */
export function parseFm1EditorHtml(html: string): { items: Fm1EditorItem[]; watchList: Array<{ name: string; author: string; url: string | null; description: string }> } {
  const clean = String(html).replace(/<!--[\s\S]*?-->/g, '');
  const items: Fm1EditorItem[] = [];
  const articleRe = /<article\b([^>]*\bclass\s*=\s*"[^"]*\bfirmware-entry\b[^"]*"[^>]*)>([\s\S]*?)<\/article\s*>/gi;
  for (let m = articleRe.exec(clean); m; m = articleRe.exec(clean)) {
    const open = ' ' + m[1];
    const body = m[2];
    const id = attr(open, 'id');
    if (!id) continue;
    const kicker = /<p\b[^>]*\bsynthwave-kicker\b[^>]*>([\s\S]*?)<\/p\s*>/i.exec(body);
    const title = /<a\b[^>]*\bfirmware-title-link\b[^>]*>([\s\S]*?)<\/a\s*>/i.exec(body);
    const status = /<p\b[^>]*\bfirmware-status\b[^>]*>([\s\S]*?)<\/p\s*>/i.exec(body);
    let version: string | null = null;
    let stage: string | null = null;
    const editorTags: string[] = [];
    if (status) {
      const spanRe = /<span\b([^>]*)>([\s\S]*?)<\/span\s*>/gi;
      for (let s = spanRe.exec(status[1]); s; s = spanRe.exec(status[1])) {
        const cls = attr(' ' + s[1], 'class') ?? '';
        const t = textOf(s[2]);
        if (/\bfirmware-tag\b/.test(cls)) { if (t) editorTags.push(t); continue; }
        if (/\bfirmware-updated\b/.test(cls) || version !== null || stage !== null) continue;
        const lm = /^(?:(.+?)\s*·\s*)?Latest\s+(.+)$/i.exec(t);
        if (lm) { stage = lm[1]?.trim() || null; version = lm[2].trim(); }
      }
    }
    const time = /<time\b([^>]*)>/i.exec(body);
    const blurbs: string[] = [];
    const blurbRe = /<p\b[^>]*\bfirmware-blurb\b[^>]*>([\s\S]*?)<\/p\s*>/gi;
    for (let b = blurbRe.exec(body); b; b = blurbRe.exec(body)) { const t = textOf(b[1]); if (t) blurbs.push(t); }
    const links: Fm1EditorItem['links'] = [];
    const linkRe = /<a\b([^>]*\bfirmware-(?:link-main|menu-link|title-link)\b[^>]*)>([\s\S]*?)<\/a\s*>/gi;
    for (let l = linkRe.exec(body); l; l = linkRe.exec(body)) {
      const url = httpUrl(attr(' ' + l[1], 'href'));
      if (!url) continue;
      const icon = /<use\b[^>]*href\s*=\s*"#([^"]+)"/i.exec(l[2]);
      const role = icon ? ICON_ROLE[icon[1]] ?? null : null;
      if (!links.some((x) => x.url === url && x.role === role)) links.push({ label: textOf(l[2]), url, role });
    }
    const stars = attr(open, 'data-stars');
    // Listing pictures that link the maker's own assets (absolute URLs on another host); fm1-editor.com's own artwork is not used.
    const images: string[] = [];
    for (const im of body.matchAll(/<img\b([^>]*)>/gi)) {
      const src = httpUrl(attr(' ' + im[1], 'src'));
      if (src && !/(^|\.)fm1-editor\.com$/i.test(new URL(src).hostname) && !images.includes(src)) images.push(src);
    }
    items.push({ images,
      id, name: title ? textOf(title[1]) : id, author: kicker ? textOf(kicker[1]) : 'unknown', description: blurbs.join(' '),
      categories: (attr(open, 'data-categories') ?? '').split(/\s+/).filter(Boolean), version, stage,
      updated: (time && attr(' ' + time[1], 'datetime')) || attr(open, 'data-updated'),
      stars: stars !== null && /^\d+$/.test(stars) ? Number(stars) : null, pinned: /\sdata-pinned\b/i.test(open), editorTags, links,
    });
  }
  const watchList: Array<{ name: string; author: string; url: string | null; description: string }> = [];
  const watchRe = /<li\b[^>]*\bfirmware-watch-item\b[^>]*>([\s\S]*?)<\/li\s*>/gi;
  for (let w = watchRe.exec(clean); w; w = watchRe.exec(clean)) {
    const a = /<a\b([^>]*)>([\s\S]*?)<\/a\s*>/i.exec(w[1]);
    const name = a ? textOf(a[2]) : textOf(w[1]).slice(0, 80);
    if (!name) continue;
    watchList.push({ name, author: 'unknown', url: a ? httpUrl(attr(' ' + a[1], 'href')) : null, description: textOf(w[1]) });
  }
  return { items, watchList };
}

const NOT_FM1_ASSET = /smk-?37|mke|starry/i;
/** Pick the FM-1 `.fwsc` among release asset names (other devices' builds are filtered by name, §2.5). */
export function pickFwscAsset<T extends { name: string }>(assets: readonly T[], pattern?: string | null): T | null {
  const fwsc = assets.filter((a) => /\.fwsc$/i.test(a.name) && !NOT_FM1_ASSET.test(a.name));
  if (pattern) {
    try {
      const re = new RegExp(`^(?:${pattern})$`);
      const hit = fwsc.filter((a) => re.test(a.name));
      if (hit.length === 1) return hit[0];
      if (hit.length > 1) return null;
    } catch { /* an invalid pattern from a catalogue is ignored */ }
  }
  return fwsc.length === 1 ? fwsc[0] : null;
}

const STAGE_BETA = /beta|alpha|experimental|pre-|pre\b|test|candidate|development|progress|preview|early/i;

/**
 * Who stands behind an fm1-editor version's hash. An image embedded in another file (FM1 Open's Workbench HTML) has no
 * published hash of its own — FM1box extracted and hashed it; the HTML's own digest is published, the image's is not.
 */
function editorHashOrigin(digest: string | null, embedded: Record<string, any> | undefined, v: Record<string, any>, fileName: string | null, url: string | null, at: string): HashOrigin | null {
  if (!digest) return null;
  if (embedded) return recordedHash(`extracted and hashed by FM1box discovery from ${fileName ?? 'the file that carries it'}${sha(v.publishedSha256) ? ', whose own SHA-256 is published (the image inside has none)' : ''}`, at);
  if (sha(v.publishedSha256) === digest) {
    let host = '';
    try { host = url ? new URL(url).hostname : ''; } catch { host = ''; }
    return host === 'github.com' ? publishedHash('github-digest', 'GitHub release-asset digest', at) : publishedHash('maker-published', `published by the maker${host ? ` on ${host}` : ''}`, at);
  }
  return recordedHash(`hashed by FM1box discovery from the file it downloaded${url ? ` from ${url}` : ''}`, at);
}

function editorRecord(it: Record<string, any>, at: string, snapshot: boolean): FirmwareRecord {
  const id = String(it.id);
  const links: Array<{ label: string; url: string; role?: string | null }> = Array.isArray(it.links) ? it.links : [];
  const byRole = (role: string, label: RegExp): string | null => {
    const l = links.find((x) => x.role === role) ?? links.find((x) => !x.role && label.test(String(x.label)));
    return l ? httpUrl(l.url) : null;
  };
  const sourceUrl = httpUrl(it.sourceUrl) ?? byRole('source', /^source$/i);
  const repo = githubRepoOf(sourceUrl);
  const official = it.official === true || /^(official-open|stock-firmware|stock)$/.test(id);
  const av: SourceAvailability = it.sourceAvailability === 'open' || it.sourceAvailability === 'closed' ? it.sourceAvailability : sourceUrl ? 'open' : 'unknown';
  const stage = str(it.stage);
  const mainUrl = httpUrl(it.mainUrl) ?? (links[0] ? httpUrl(links[0].url) : null);
  const releaseUrl = httpUrl(it.releasePageUrl) ?? byRole('release', /^release$/i);
  // Snapshot versions list one row per downloaded file; keep one FirmwareVersion per version, preferring the .fwsc row.
  const rawVersions: Array<Record<string, any>> = Array.isArray(it.versions) ? it.versions : it.version ? [{ version: it.version, date: it.updated }] : [];
  const byVersion = new Map<string, Record<string, any>>();
  for (const v of rawVersions) {
    const key = String(v.version ?? '');
    const prev = byVersion.get(key);
    const isFwsc = /\.fwsc$/i.test(String(v.fileName ?? ''));
    if (!prev || (isFwsc && !/\.fwsc$/i.test(String(prev.fileName ?? '')))) byVersion.set(key, v);
  }
  let first = true;
  const versions: FirmwareVersion[] = [...byVersion.values()].map((v) => {
    const out = emptyVersion(String(v.version ?? ''));
    out.date = str(v.date) ?? (first ? str(it.updated) : null);
    out.beta = v.beta === true || (first && !!stage && STAGE_BETA.test(stage));
    const fileName = str(v.fileName);
    const embedded = v.embeddedFirmware as Record<string, any> | undefined;
    const digest = sha(embedded?.sha256) ?? (fileName && /\.fwsc$/i.test(fileName) ? sha(v.publishedSha256) ?? sha(v.sha256) : null);
    const url = httpUrl(v.downloadUrl);
    out.expected = {
      sha256: digest, size: embedded ? num(embedded.size) : fileName && /\.fwsc$/i.test(fileName) ? num(v.size) : null, md5: null, fileName: embedded ? str(embedded.fileName) : fileName,
      origin: editorHashOrigin(digest, embedded, v, fileName, url, at),
    };
    if (embedded) out.route = { kind: 'none', reason: 'The package is embedded in M-VAVE\'s Workbench HTML; open the Workbench or import the extracted .fwsc.', openUrl: url ?? mainUrl };
    else if (url && fileName && /\.fwsc$/i.test(fileName) && isAutomatedDownloadHost(url) && digest) out.route = { kind: 'url', url };
    else if (url && fileName && /\.fwsc$/i.test(fileName) && !isAutomatedDownloadHost(url)) out.route = { kind: 'none', reason: 'Hosted on the maker\'s own site: download it in your browser and import the file; FM1box checks it against the maker\'s published SHA-256 when one is listed.', openUrl: mainUrl ?? url };
    else if (first && repo && av !== 'closed') out.route = { kind: 'github-latest', repo, assetPattern: null };
    else out.route = { kind: 'none', reason: repo ? 'Older version: open the project\'s releases.' : 'No release location is listed; open the project page.', openUrl: releaseUrl ?? mainUrl };
    out.releaseUrl = first ? releaseUrl : null;
    out.identity = str(v.facts?.identity) ?? str(embedded?.facts?.identity);
    out.changelog = str(v.changelog);
    out.note = str(v.note);
    first = false;
    return out;
  });
  const license = str(it.license);
  const partial = /binary-only|closed-source binary|binary SDK/i.test(String(it.sourceAvailabilityEvidence ?? '')) && av === 'open';
  const cap = capabilityFor(av, { license, hasPackageInfo: versions.some((v) => !!v.expected.sha256 || v.route.kind !== 'none'), partial });
  const kindTag = typeof it.kind === 'string' && !/firmware$/.test(it.kind) ? [it.kind as string] : [];
  const docs: DocRef[] = (Array.isArray(it.docs) ? it.docs : links.filter((l) => l.role === 'manual').map((l) => ({ title: l.label || 'Manual', url: l.url })))
    .map((d: Record<string, any>, i: number): DocRef | null => {
      const url = httpUrl(d.url);
      if (!url) return null;
      return { id: `link-${i + 1}`, title: str(d.title) ?? 'Document', kind: /manual/i.test(String(d.title)) ? 'manual' : 'link', format: 'link', path: null, url, size: null, sha256: null, provenance: provenance(`editor:${id}`, { url: FM1_EDITOR_URL, revision: at }, 'observed') };
    }).filter((d: DocRef | null): d is DocRef => !!d);
  const linkOnly = versions.length === 0 || versions.every((v) => v.route.kind === 'none');
  return finish({
    id: recordId('fm1-editor', id), name: str(it.name) ?? id, author: str(it.author) ?? 'unknown', source: 'fm1-editor', kind: official ? 'official' : 'community',
    style: asArray(it.categories), tags: [...kindTag, ...(stage ? [stage] : []), ...(it.pinned === true ? ['pinned'] : []), ...asArray(it.editorSupportTags ?? it.editorTags)],
    description: str(it.description) ?? '', device: FM1_DEVICE, versions, sourceAvailability: av, capability: cap.capability,
    capabilityNote: str(it.sourceAvailabilityEvidence) ? `${cap.note} Evidence: ${it.sourceAvailabilityEvidence}.` : cap.note,
    license, licenseNote: license ? (snapshot ? 'As recorded by FM1box discovery.' : null) : 'Not stated on the listing; check the project.', repo, basedOn: [],
    links: { ...emptyLinks(), site: mainUrl, source: sourceUrl, release: releaseUrl, install: httpUrl(it.installUrl) ?? byRole('install', /^install$/i), editor: byRole('editor', /editor/i), play: httpUrl(it.browserEmulatorUrl) ?? byRole('play', /try it in a browser/i), cheatSheet: byRole('manual', /cheat sheet/i), listing: `${FM1_EDITOR_URL}#${encodeURIComponent(id)}` },
    compatibility: { devices: [FM1_DEVICE], flashChip: null, loader: null, usbHid: null, identityPattern: null },
    screenshots: (Array.isArray(it.images) ? it.images : []).map((u: unknown) => httpUrl(u)).filter((u: string | null): u is string => !!u).slice(0, 3).map((url: string) => ({ url, credit: str(it.author) ?? 'its maker', cached: null })),
    docs, lastVerifiedAt: null, listing: it.pinned === true ? 'pinned entry' : 'entry', linkOnly, notice: null,
    stats: { stars: num(it.githubStars ?? it.stars), installs: null },
    provenance: provenance(`editor:${id}`, { url: FM1_EDITOR_URL, revision: at, note: 'fm1-editor.com hosts no firmware; it links to each project.' }, 'observed'),
  });
}

function watchRecord(w: Record<string, any>, at: string): FirmwareRecord {
  const name = str(w.name) ?? 'unnamed';
  const url = httpUrl(w.url);
  const repo = githubRepoOf(url);
  return finish({
    id: recordId('fm1-editor', `watch-${slugify(`${name}-${str(w.author) ?? ''}`)}`), name, author: str(w.author) ?? 'unknown', source: 'fm1-editor', kind: 'community',
    style: [], tags: ['watch-list'], description: str(w.description) ?? '', device: FM1_DEVICE, versions: [], sourceAvailability: 'unknown', capability: 'docs-only',
    capabilityNote: 'On the fm1-editor.com watch list ("cannot be installed on an FM1 yet"): no release is listed.',
    license: null, licenseNote: 'Not stated on the listing.', repo, basedOn: [],
    links: { ...emptyLinks(), site: url, source: repo ? url : null, listing: FM1_EDITOR_URL },
    compatibility: { devices: [FM1_DEVICE], flashChip: null, loader: null, usbHid: null, identityPattern: null },
    screenshots: [], docs: [], lastVerifiedAt: null, listing: 'watch-list', linkOnly: true, notice: null, stats: null,
    provenance: provenance(`editor:watch:${slugify(name)}`, { url: FM1_EDITOR_URL, revision: at }, 'observed'),
  });
}

export function normalizeFm1Editor(input: { items: readonly unknown[]; watchList?: readonly unknown[] }, fetchedAt: string, snapshot = false): CatalogEntry[] {
  const out: FirmwareRecord[] = [];
  const seen = new Set<string>();
  for (const it of input.items) {
    if (!it || typeof it !== 'object' || !(it as any).id) continue;
    const r = editorRecord(it as Record<string, any>, fetchedAt, snapshot);
    if (!seen.has(r.id)) { seen.add(r.id); out.push(r); }
  }
  for (const w of input.watchList ?? []) {
    if (!w || typeof w !== 'object') continue;
    const r = watchRecord(w as Record<string, any>, fetchedAt);
    if (!seen.has(r.id)) { seen.add(r.id); out.push(r); }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// m-vave.com/download
// ---------------------------------------------------------------------------------------------

/** Find the generated data script in /download (its file name carries a content hash). */
export function findMvaveDataScript(html: string, base = MVAVE_DOWNLOAD_URL): string | null {
  const m = /<script\b[^>]*\bsrc\s*=\s*["']([^"']*downloads-data\.[A-Za-z0-9]+\.js)["']/i.exec(String(html));
  if (!m) return null;
  try {
    const u = new URL(m[1], base);
    return /(^|\.)m-vave\.com$/i.test(u.hostname) && u.protocol === 'https:' ? u.href : null;
  } catch {
    return null;
  }
}

function sliceJsonArray(js: string, name: string): unknown[] {
  const at = js.search(new RegExp(`\\b${name}\\s*=\\s*\\[`));
  if (at < 0) return [];
  const start = js.indexOf('[', at);
  let depth = 0;
  let inStr = false;
  for (let i = start; i < js.length; i++) {
    const c = js[i];
    if (inStr) { if (c === '\\') i++; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true;
    else if (c === '[') depth++;
    else if (c === ']' && --depth === 0) {
      try {
        const v = JSON.parse(js.slice(start, i + 1));
        return Array.isArray(v) ? v : [];
      } catch {
        return [];
      }
    }
  }
  return [];
}

/** The script defines `const SOFTWARE_DOWNLOADS = [...]` and `const FIRMWARE_DOWNLOADS = [...]`, both valid JSON arrays. Never evaluated. */
export function parseMvaveDownloadsScript(js: string): { firmware: Array<Record<string, any>>; software: Array<Record<string, any>> } {
  const obj = (a: unknown[]): Array<Record<string, any>> => a.filter((x): x is Record<string, any> => !!x && typeof x === 'object');
  return { firmware: obj(sliceJsonArray(String(js), 'FIRMWARE_DOWNLOADS')), software: obj(sliceJsonArray(String(js), 'SOFTWARE_DOWNLOADS')) };
}

const mvaveProv = (id: string, at: string, url = MVAVE_DOWNLOAD_URL) => provenance(`mvave:${id}`, { url, revision: at, note: 'No licence is stated for downloads on m-vave.com: cache locally, do not redistribute.' }, 'observed');

/** Stock versions known from discovery (docs/discovery/firmware-sources.md §6.1) that the live page no longer lists. */
function mvaveHistory(at: string, current: string | null): FirmwareVersion[] {
  const out: FirmwareVersion[] = [];
  const add = (identity: string | null, version: string, date: string, route: DownloadRoute, note: string): void => {
    if (version === current) return;
    const v = emptyVersion(version);
    v.date = date;
    const known = identity ? KNOWN_OFFICIAL_PACKAGES[identity] : undefined;
    if (known) v.expected = { sha256: known.sha256, size: known.size, md5: null, fileName: `${identity}.fwsc`, origin: known.hashOrigin };
    v.identity = identity;
    v.route = route;
    v.note = note;
    out.push(v);
  };
  add('FM-1_016', 'V16', '2026-10-21', { kind: 'none', reason: 'm-vave.com serves only the current build at an unversioned URL; import your own copy of V16.', openUrl: MVAVE_DOWNLOAD_URL }, 'SHA-256 recorded by FM1box discovery on 2026-12-01.');
  add('FM-1_015', 'V15', '2026-07-30', { kind: 'url', url: `https://raw.githubusercontent.com/m-vave/fm1_open/${FM1_OPEN_STOCK_COMMIT}/sdk/firmware/FM-1_015.fwsc` }, 'Published by M-VAVE inside m-vave/fm1_open (Apache-2.0); pinned to the commit the hub cites.');
  add('FM-1_014', 'V14', '2026-07-06', { kind: 'none', reason: 'Only distributed inside M-VAVE\'s FM-1-NTFS updater executable; import a user-provided FM-1_014 .fwsc.', openUrl: MVAVE_DOWNLOAD_URL }, 'SHA-256 of the image carved from the official updater, recorded by FM1box discovery.');
  add(null, 'V13', '2026-07-03', { kind: 'none', reason: 'No download location was found (release note only).', openUrl: null }, 'Known from the official release note; file not found.');
  add(null, 'V09', '2026-06-24', { kind: 'none', reason: 'No download location was found (release note only).', openUrl: null }, 'Known from the official release note; file not found.');
  return out;
}

function mvaveStock(current: FirmwareVersion | null, docs: DocRef[], at: string): FirmwareRecord {
  const versions = [...(current ? [current] : []), ...mvaveHistory(at, current?.version ?? null)];
  return finish({
    id: recordId('m-vave', 'fm-1-stock-firmware'), name: 'FM-1 stock firmware', author: 'M-VAVE', source: 'm-vave', kind: 'official',
    style: [], tags: ['stock'], description: 'M-VAVE\'s official FM-1 firmware. The site lists one file at an unversioned URL that always serves the current build; installation is with M-VAVE\'s M-UPGRADE tool.',
    device: FM1_DEVICE, versions, sourceAvailability: 'closed', capability: 'binary-only', capabilityNote: 'Closed source: only the installable package is published.',
    license: null, licenseNote: 'None stated on m-vave.com. FM-1_015.fwsc is distributed by M-VAVE under Apache-2.0 inside the fm1_open kit; no licence statement was found for V14/V16.',
    repo: null, basedOn: [], links: { ...emptyLinks(), site: MVAVE_DOWNLOAD_URL, install: MVAVE_DOWNLOAD_URL, listing: MVAVE_DOWNLOAD_URL },
    compatibility: { devices: [FM1_DEVICE], flashChip: null, loader: 'mvave', usbHid: null, identityPattern: 'FM-1_0\\d\\d' },
    screenshots: [], docs, lastVerifiedAt: null, listing: 'PC Firmware card', linkOnly: false, notice: null, stats: null, provenance: mvaveProv('fm-1-stock-firmware', at),
  });
}

function mvaveTool(id: string, name: string, description: string, version: string | null, date: string | null, url: string | null, at: string): FirmwareRecord {
  const v = emptyVersion(version ?? 'unknown');
  v.date = date;
  v.route = { kind: 'none', reason: 'Host tool (executable), not firmware: FM1box does not download or run it.', openUrl: url ?? MVAVE_DOWNLOAD_URL };
  return finish({
    id: recordId('m-vave', id), name, author: 'M-VAVE', source: 'm-vave', kind: 'official', style: [], tags: ['tool'], description, device: FM1_DEVICE,
    versions: [v], sourceAvailability: 'closed', capability: 'docs-only', capabilityNote: 'A closed-source host tool; listed for completeness, never executed by FM1box.',
    license: null, licenseNote: 'None stated.', repo: null, basedOn: [], links: { ...emptyLinks(), site: MVAVE_DOWNLOAD_URL, install: url, listing: MVAVE_DOWNLOAD_URL },
    compatibility: { devices: [FM1_DEVICE], flashChip: null, loader: null, usbHid: null, identityPattern: null },
    screenshots: [], docs: [], lastVerifiedAt: null, listing: 'tool', linkOnly: true, notice: null, stats: null, provenance: mvaveProv(id, at),
  });
}

const mvDate = (d: unknown): string | null => (typeof d === 'string' && /^\d{4}[_-]\d{2}[_-]\d{2}$/.test(d) ? d.replace(/_/g, '-') : str(d));

/** Records for the FM-1 items of the live data script (`supports` contains "fm-1"). */
export function normalizeMvaveDownloads(data: { firmware: Array<Record<string, any>>; software: Array<Record<string, any>> }, fetchedAt: string): CatalogEntry[] {
  const supports = (x: Record<string, any>): boolean => Array.isArray(x.supports) && x.supports.some((s: unknown) => typeof s === 'string' && s.toLowerCase() === 'fm-1');
  const fw = data.firmware.find((x) => supports(x) && /firmware/.test(String(x.type)) && /\.fwsc(\?|$)/i.test(String(x.url)));
  let current: FirmwareVersion | null = null;
  const docs: DocRef[] = [];
  if (fw) {
    const url = httpUrl(fw.url);
    current = emptyVersion(String(fw.version ?? 'current'));
    current.date = mvDate(fw.date);
    const known = Object.entries(KNOWN_OFFICIAL_PACKAGES).find(([, k]) => k.version === current!.version && k.date === current!.date);
    current.expected = { sha256: known ? known[1].sha256 : null, size: known ? known[1].size : null, md5: null, fileName: baseName(url), origin: known ? known[1].hashOrigin : null };
    current.identity = known ? known[0] : null;
    current.route = url && isAutomatedDownloadHost(url) ? { kind: 'url', url } : { kind: 'none', reason: 'The download URL is on a host FM1box does not fetch from automatically; download it in your browser and import the file.', openUrl: url ?? MVAVE_DOWNLOAD_URL };
    current.note = 'Unversioned URL: it always serves the current build. FM1box archives each file under the identity decoded from the package.';
    const push = (title: string, u: unknown, kind: DocRef['kind']): void => {
      const link = httpUrl(u);
      if (link) docs.push({ id: `mvave-${slugify(title)}`, title, kind, format: 'link', path: null, url: link, size: null, sha256: null, provenance: mvaveProv('fm-1-stock-firmware', fetchedAt) });
    };
    push('Release note', fw.releaseNote, 'changelog');
    for (const d of Array.isArray(fw.docs) ? fw.docs : []) push(str(d?.label) ?? 'Document', d?.url, 'manual');
  }
  const out = [mvaveStock(current, docs, fetchedAt)];
  for (const s of data.software.filter(supports)) {
    const primary = (Array.isArray(s.links) ? s.links : []).find((l: any) => l?.primary) ?? (Array.isArray(s.links) ? s.links[0] : null);
    out.push(mvaveTool(slugify(String(s.id ?? s.name ?? 'tool')), String(s.name ?? s.id ?? 'M-VAVE tool'), `Official host tool (${String(s.type ?? 'software')}).`, str(s.version), mvDate(s.date), httpUrl(primary?.url), fetchedAt));
  }
  return out;
}

/** Records from the discovery snapshot (firmware-sources-catalog.json, sources[id=m-vave].items). */
export function normalizeMvaveSnapshot(items: readonly unknown[], fetchedAt: string): CatalogEntry[] {
  const out: FirmwareRecord[] = [];
  for (const raw of items) {
    if (!raw || typeof raw !== 'object') continue;
    const it = raw as Record<string, any>;
    const versionsIn: Array<Record<string, any>> = Array.isArray(it.versions) ? it.versions : [];
    if (it.kind === 'official-firmware') {
      const cur = versionsIn[0];
      let current: FirmwareVersion | null = null;
      if (cur) {
        const url = httpUrl(cur.downloadUrl);
        current = emptyVersion(String(cur.version));
        current.date = str(cur.date);
        const digest = sha(cur.sha256);
        current.identity = str(cur.facts?.identity);
        const known = current.identity ? KNOWN_OFFICIAL_PACKAGES[current.identity] : undefined;
        current.expected = {
          sha256: digest, size: num(cur.size), md5: typeof cur.publishedChecksum?.md5 === 'string' ? cur.publishedChecksum.md5.toLowerCase() : null, fileName: str(cur.fileName),
          origin: !digest ? null : known?.sha256 === digest ? known.hashOrigin : sha(cur.publishedSha256) === digest ? publishedHash('maker-published', 'published by M-VAVE', fetchedAt) : recordedHash('hashed by FM1box discovery from the file it downloaded from m-vave.com', fetchedAt),
        };
        current.route = url && isAutomatedDownloadHost(url) ? { kind: 'url', url } : { kind: 'none', reason: 'No automated download route.', openUrl: url ?? MVAVE_DOWNLOAD_URL };
        current.changelog = str(cur.changelog);
        current.note = str(cur.note);
      }
      const docs: DocRef[] = (Array.isArray(it.docs) ? it.docs : []).map((d: Record<string, any>, i: number): DocRef | null => {
        const url = httpUrl(d.url);
        if (!url) return null;
        const title = str(d.title) ?? `Document ${i + 1}`;
        return { id: `mvave-${slugify(title)}`, title, kind: /release note/i.test(title) ? 'changelog' : 'manual', format: 'link', path: null, url, size: null, sha256: null, provenance: mvaveProv('fm-1-stock-firmware', fetchedAt) };
      }).filter((d: DocRef | null): d is DocRef => !!d);
      const rec = mvaveStock(current, docs, fetchedAt);
      // Changelogs recorded by discovery for the older versions.
      for (const v of rec.versions) {
        const src = versionsIn.find((x) => String(x.version) === v.version);
        if (src && !v.changelog) v.changelog = str(src.changelog);
      }
      out.push(rec);
    } else {
      const v = versionsIn[0];
      out.push(mvaveTool(String(it.id), str(it.name) ?? String(it.id), str(it.description) ?? 'Official M-VAVE host tool.', v ? String(v.version) : null, v ? str(v.date) : null, v ? httpUrl(v.downloadUrl) : null, fetchedAt));
    }
  }
  return out;
}

/** Split the discovery `firmware-sources-catalog.json` into per-source catalogues. */
export function normalizeSourcesSnapshot(input: unknown): { fm1Editor: CatalogEntry[]; mvave: CatalogEntry[]; fetchedAt: string } {
  const j = (input && typeof input === 'object' ? input : {}) as Record<string, any>;
  const at = str(j.fetchedAt) ?? '';
  const sources: Array<Record<string, any>> = Array.isArray(j.sources) ? j.sources : [];
  const ed = sources.find((s) => s?.id === 'fm1-editor');
  const mv = sources.find((s) => s?.id === 'm-vave');
  return {
    fm1Editor: ed && Array.isArray(ed.items) ? normalizeFm1Editor({ items: ed.items, watchList: Array.isArray(ed.watchList) ? ed.watchList : [] }, at, true) : [],
    mvave: mv && Array.isArray(mv.items) ? normalizeMvaveSnapshot(mv.items, at) : [],
    fetchedAt: at,
  };
}

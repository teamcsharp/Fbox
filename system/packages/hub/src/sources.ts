/**
 * Firmware source adapters behind one interface (pure: all I/O goes through the SourceContext, whose
 * `host.fetch` is the app's policy-enforcing network gateway).
 *
 *   firmware-hub  thefirmwarehub.com — catalog.json only, at most once per 24 h, identifying User-Agent,
 *                 packages from the makers' GitHub releases (never the hub's /fw/ mirror)
 *   fm1-editor    fm1-editor.com/firmware/ — static HTML index; releases resolved per project on GitHub
 *   m-vave        m-vave.com/download — generated data script; one unversioned stock firmware URL
 *   github-repo   any owner/repo: releases + source archive pinned to a commit, licence from the API
 *   local         user-provided files and folders (import logic lives in the node service)
 */
import type { HostServices } from '@fm1box/tools';
import {
  FM1_EDITOR_URL, HUB_ATTRIBUTION, HUB_CATALOG_URL, KNOWN_OFFICIAL_PACKAGES, MVAVE_DOWNLOAD_URL, findMvaveDataScript, forbiddenUrlReason,
  normalizeFm1Editor, normalizeHubCatalog, normalizeMvaveDownloads, parseFm1EditorHtml, parseMvaveDownloadsScript, pickFwscAsset, FM1_DEVICE,
} from './catalog';
import {
  emptyLinks, emptyVersion, importStatusOf, isValidRepo, provenance, recordId,
  type CatalogEntry, type FirmwareRecord, type FirmwareVersion, type PackageVerification, type SourceId,
} from './model';

// ---------------------------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------------------------

export type HubErrorCode =
  | 'offline' | 'network_error' | 'http_error' | 'rate_limited' | 'bad_catalog' | 'catalog_mismatch' | 'link_only' | 'forbidden_source'
  | 'not_found' | 'invalid_input' | 'hash_mismatch' | 'size_mismatch' | 'too_large' | 'download_interrupted' | 'cancelled' | 'unsafe_archive'
  | 'unsupported' | 'invalid_package' | 'not_downloaded' | 'no_docs' | 'withdrawn';

export class HubError extends Error {
  readonly code: HubErrorCode;
  readonly hint?: string;
  readonly retryable?: boolean;
  readonly details?: unknown;
  constructor(code: HubErrorCode, message: string, extra: { hint?: string; retryable?: boolean; details?: unknown } = {}) {
    super(message);
    this.name = 'HubError';
    this.code = code;
    this.hint = extra.hint;
    this.retryable = extra.retryable;
    this.details = extra.details;
  }
}

const BLOCK_CODES = new Set(['offline', 'lan_disabled', 'destination_not_allowed']);

/** Map a rejected host.fetch to a HubError. `sent` is false when policy blocked the request before it left. */
export function fetchFailure(err: unknown, what: string): { error: HubError; sent: boolean } {
  const code = (err as { code?: string } | null)?.code;
  const name = (err as { name?: string } | null)?.name;
  if (code === 'offline') {
    return { sent: false, error: new HubError('offline', `Strict offline mode: ${what} needs the network.`, { hint: 'Everything already in the library keeps working. Turn off strict offline mode to refresh or download.', retryable: false }) };
  }
  if (code && BLOCK_CODES.has(code)) return { sent: false, error: new HubError('forbidden_source', `${what} was blocked by the network policy (${code}).`, { retryable: false }) };
  if (name === 'AbortError' || code === 'ABORT_ERR') return { sent: true, error: new HubError('cancelled', `${what} was cancelled.`, { retryable: false }) };
  return { sent: true, error: new HubError('network_error', `${what} failed: ${err instanceof Error ? err.message : String(err)}`, { retryable: true }) };
}

// ---------------------------------------------------------------------------------------------
// Context
// ---------------------------------------------------------------------------------------------

/** Small persisted JSON key/value store (limiter state, ETags, rate-limit state, cached API responses). */
export interface KvStore {
  get<T = unknown>(key: string): T | undefined;
  set(key: string, value: unknown): void;
  delete(key: string): void;
}

export interface SourceContext {
  host: Pick<HostServices, 'fetch' | 'isOffline' | 'log'>;
  kv: KvStore;
  now(): number;
  /** `FM1box/<version> (firmware browser)` — identifies the app, carries no personal data. */
  userAgent: string;
  github: GithubClient;
}

export function userAgentFor(version: string): string {
  return `FM1box/${String(version).replace(/[^0-9A-Za-z.+-]/g, '') || '0'} (firmware browser)`;
}

/** Guarded fetch used by every adapter: refuses forbidden URLs (hub mirrors, denied hosts) before any I/O. */
export async function guardedFetch(ctx: Pick<SourceContext, 'host' | 'userAgent'>, url: string, init: RequestInit, purpose: 'catalog' | 'download', what: string): Promise<Response> {
  const reason = forbiddenUrlReason(url);
  if (reason) throw new HubError('forbidden_source', `${what}: ${reason}`, { retryable: false, details: { url } });
  const headers = new Headers(init.headers ?? {});
  headers.set('User-Agent', ctx.userAgent);
  try {
    return await ctx.host.fetch(url, { ...init, headers }, { purpose });
  } catch (err) {
    throw fetchFailure(err, what).error;
  }
}

const hhmm = (ms: number): string => {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};
export function formatWhen(ms: number, now: number): string {
  const d = new Date(ms);
  const sameDay = new Date(now).toDateString() === d.toDateString();
  return sameDay ? hhmm(ms) : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${hhmm(ms)}`;
}

// ---------------------------------------------------------------------------------------------
// Fetch limiter (persisted; the only inputs are the stored timestamp and the clock)
// ---------------------------------------------------------------------------------------------

export interface LimiterState {
  allowed: boolean;
  lastAttemptAt: number | null;
  nextAllowedAt: number | null;
}

export function limiterState(kv: KvStore, key: string, minIntervalMs: number, now: number): LimiterState {
  const last = kv.get<{ lastAttemptAt?: number }>(`limiter:${key}`)?.lastAttemptAt;
  if (typeof last !== 'number' || !Number.isFinite(last)) return { allowed: true, lastAttemptAt: null, nextAllowedAt: null };
  // A clock set backwards never shortens the wait: the stored attempt stays the reference.
  const next = last + minIntervalMs;
  return { allowed: now >= next, lastAttemptAt: last, nextAllowedAt: next };
}

export function limiterRecord(kv: KvStore, key: string, now: number): void {
  kv.set(`limiter:${key}`, { lastAttemptAt: now });
}

// ---------------------------------------------------------------------------------------------
// GitHub client (unauthenticated: 60 requests / hour / IP)
// ---------------------------------------------------------------------------------------------

export interface GithubLimitState {
  limit: number | null;
  remaining: number | null;
  resetAt: number | null;
  /** No API request is sent before this time. */
  limitedUntil: number | null;
  message: string | null;
}

interface CachedResponse {
  etag: string | null;
  at: number;
  data: unknown;
}

export interface GithubResult<T = any> {
  data: T;
  fromCache: boolean;
  /** Served from cache past its TTL because the API could not be asked (rate limit / offline). */
  stale: boolean;
}

const cacheKey = (path: string): string => `gh:${path.replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 180)}`;

export class GithubClient {
  static readonly API = 'https://api.github.com';
  constructor(private deps: { host: Pick<HostServices, 'fetch'>; kv: KvStore; now: () => number; userAgent: string }) {}

  status(): GithubLimitState {
    const s = this.deps.kv.get<GithubLimitState>('github:limit') ?? { limit: null, remaining: null, resetAt: null, limitedUntil: null, message: null };
    const now = this.deps.now();
    if (s.limitedUntil !== null && s.limitedUntil <= now) return { ...s, limitedUntil: null, message: null, remaining: s.resetAt !== null && s.resetAt <= now ? null : s.remaining };
    return s;
  }

  private limited(until: number): HubError {
    return new HubError('rate_limited', `GitHub rate limited until ${formatWhen(until, this.deps.now())}.`, {
      hint: 'Unauthenticated GitHub API access allows 60 requests per hour. Cached data stays available; try again after that time.',
      retryable: true, details: { retryAt: new Date(until).toISOString() },
    });
  }

  /** GET an API path (`/repos/...`). Responses are cached with their ETag; a fresh cache entry costs no request. */
  async api<T = any>(path: string, opts: { ttlMs?: number; what?: string } = {}): Promise<GithubResult<T>> {
    const { kv, now } = this.deps;
    const ttl = opts.ttlMs ?? 60 * 60 * 1000;
    const key = cacheKey(path);
    const cached = kv.get<CachedResponse>(key);
    const t = now();
    if (cached && t - cached.at < ttl && t >= cached.at) return { data: cached.data as T, fromCache: true, stale: false };
    const state = this.status();
    if (state.limitedUntil !== null) {
      if (cached) return { data: cached.data as T, fromCache: true, stale: true };
      throw this.limited(state.limitedUntil);
    }
    const what = opts.what ?? 'GitHub request';
    let res: Response;
    try {
      res = await guardedFetch({ host: this.deps.host as SourceContext['host'], userAgent: this.deps.userAgent }, GithubClient.API + path, {
        headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', ...(cached?.etag ? { 'If-None-Match': cached.etag } : {}) },
      }, 'catalog', what);
    } catch (err) {
      if (cached && err instanceof HubError && (err.code === 'offline' || err.code === 'network_error')) return { data: cached.data as T, fromCache: true, stale: true };
      throw err;
    }
    const num = (h: string): number | null => {
      const v = res.headers.get(h);
      return v !== null && /^\d+$/.test(v) ? Number(v) : null;
    };
    const remaining = num('x-ratelimit-remaining');
    const reset = num('x-ratelimit-reset');
    const next: GithubLimitState = { limit: num('x-ratelimit-limit'), remaining, resetAt: reset !== null ? reset * 1000 : null, limitedUntil: null, message: null };
    const retryAfter = num('retry-after');
    if (res.status === 429 || (res.status === 403 && (remaining === 0 || retryAfter !== null))) {
      // Primary limit: wait for the reset. Secondary limit: honour Retry-After, at least one minute.
      const until = remaining === 0 && next.resetAt !== null ? next.resetAt : t + Math.max(60, retryAfter ?? 60) * 1000;
      next.limitedUntil = Math.max(until, t + 60_000);
      next.message = `GitHub rate limited until ${formatWhen(next.limitedUntil, t)}`;
      kv.set('github:limit', next);
      try { await res.arrayBuffer(); } catch { /* body not needed */ }
      if (cached) return { data: cached.data as T, fromCache: true, stale: true };
      throw this.limited(next.limitedUntil);
    }
    if (remaining === 0 && next.resetAt !== null) {
      next.limitedUntil = next.resetAt;
      next.message = `GitHub rate limited until ${formatWhen(next.resetAt, t)}`;
    }
    kv.set('github:limit', next);
    if (res.status === 304 && cached) {
      kv.set(key, { ...cached, at: t });
      return { data: cached.data as T, fromCache: true, stale: false };
    }
    if (res.status === 404) throw new HubError('not_found', `${what}: not found on GitHub (${path}).`, { retryable: false });
    if (!res.ok) {
      if (res.status >= 500) {
        // Back off for a minute instead of hammering a failing API.
        kv.set('github:limit', { ...next, limitedUntil: t + 60_000, message: `GitHub API error ${res.status}; retrying after ${formatWhen(t + 60_000, t)}` });
      }
      if (cached) return { data: cached.data as T, fromCache: true, stale: true };
      throw new HubError('http_error', `${what}: GitHub answered HTTP ${res.status}.`, { retryable: res.status >= 500 });
    }
    let data: unknown;
    try { data = await res.json(); } catch { throw new HubError('http_error', `${what}: GitHub sent a response that is not JSON.`, { retryable: true }); }
    kv.set(key, { etag: res.headers.get('etag'), at: t, data } satisfies CachedResponse);
    return { data: data as T, fromCache: false, stale: false };
  }
}

// ---------------------------------------------------------------------------------------------
// GitHub release helpers
// ---------------------------------------------------------------------------------------------

export interface ReleaseAsset {
  name: string;
  url: string;
  sha256: string | null;
  size: number | null;
}

const digestOf = (d: unknown): string | null => (typeof d === 'string' && /^sha256:[0-9a-f]{64}$/i.test(d) ? d.slice(7).toLowerCase() : null);

function apiAssets(release: any): ReleaseAsset[] {
  const out: ReleaseAsset[] = [];
  for (const a of Array.isArray(release?.assets) ? release.assets : []) {
    if (typeof a?.name !== 'string' || typeof a?.browser_download_url !== 'string') continue;
    out.push({ name: a.name, url: a.browser_download_url, sha256: digestOf(a.digest), size: typeof a.size === 'number' ? a.size : null });
  }
  return out;
}

/**
 * Assets from GitHub's `releases/expanded_assets/<tag>` HTML fragment (no API quota): every
 * `/<owner>/<repo>/releases/download/<tag>/<name>` link, with the `sha256:` digest printed next to it.
 * Written against the description in docs/discovery/firmware-sources.md §2.5; tolerant of markup changes.
 */
export function parseExpandedAssets(html: string, repo: string): ReleaseAsset[] {
  const out: ReleaseAsset[] = [];
  const esc = repo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`href="(/${esc}/releases/download/[^"/]+/([^"/]+))"`, 'gi');
  const hits: Array<{ at: number; path: string; name: string }> = [];
  for (let m = re.exec(html); m; m = re.exec(html)) {
    let name: string;
    try { name = decodeURIComponent(m[2]); } catch { name = m[2]; }
    if (!hits.some((h) => h.path === m![1])) hits.push({ at: m.index, path: m[1], name });
  }
  // A digest belongs to an asset only when it appears before the next download link of any repository.
  const bounds: number[] = [];
  const any = /href="\/[^"/]+\/[^"/]+\/releases\/download\//gi;
  for (let m = any.exec(html); m; m = any.exec(html)) bounds.push(m.index);
  for (let i = 0; i < hits.length; i++) {
    const next = bounds.find((b) => b > hits[i].at) ?? html.length;
    const chunk = html.slice(hits[i].at, Math.min(next, hits[i].at + 4000));
    const d = /sha256:([0-9a-f]{64})/i.exec(chunk);
    out.push({ name: hits[i].name, url: `https://github.com${hits[i].path}`, sha256: d ? d[1].toLowerCase() : null, size: null });
  }
  return out;
}

async function htmlAssets(ctx: SourceContext, repo: string, tag: string): Promise<ReleaseAsset[]> {
  const res = await guardedFetch(ctx, `https://github.com/${repo}/releases/expanded_assets/${encodeURIComponent(tag)}`, { headers: { Accept: 'text/html' } }, 'catalog', `Release assets of ${repo} ${tag}`);
  if (!res.ok) throw new HubError(res.status === 404 ? 'not_found' : 'http_error', `Release assets of ${repo} ${tag}: HTTP ${res.status}.`, { retryable: res.status >= 500 });
  return parseExpandedAssets(await res.text(), repo);
}

/** Tag of the latest release via the github.com redirect (`/releases/latest` -> `/releases/tag/<tag>`); no API quota. */
async function latestTag(ctx: SourceContext, repo: string): Promise<string | null> {
  const res = await guardedFetch(ctx, `https://github.com/${repo}/releases/latest`, { headers: { Accept: 'text/html' } }, 'catalog', `Latest release of ${repo}`);
  try { await res.arrayBuffer(); } catch { /* body not needed */ }
  const m = /\/releases\/tag\/([^/?#]+)/.exec(res.url ?? '');
  if (!m) return null;
  try { return decodeURIComponent(m[1]); } catch { return m[1]; }
}

async function assetsForTag(ctx: SourceContext, repo: string, tag: string): Promise<ReleaseAsset[]> {
  try {
    const viaHtml = await htmlAssets(ctx, repo, tag);
    if (viaHtml.some((a) => /\.fwsc$/i.test(a.name))) return viaHtml;
  } catch (err) {
    if (err instanceof HubError && (err.code === 'offline' || err.code === 'cancelled' || err.code === 'forbidden_source')) throw err;
  }
  const r = await ctx.github.api(`/repos/${repo}/releases/tags/${encodeURIComponent(tag)}`, { ttlMs: 24 * 3600_000, what: `Release ${tag} of ${repo}` });
  return apiAssets(r.data);
}

// ---------------------------------------------------------------------------------------------
// Download plans
// ---------------------------------------------------------------------------------------------

export interface DownloadPlan {
  url: string;
  fileName: string;
  /** Expected SHA-256; a mismatch is a hard failure. null = the source publishes none. */
  sha256: string | null;
  /** Expected MD5 (storage ETag) when that is all the source publishes. */
  md5: string | null;
  size: number | null;
  verifiedBy: PackageVerification;
  note: string | null;
}

function planFromAsset(a: ReleaseAsset, v: FirmwareVersion, hub: boolean, what: string): DownloadPlan {
  const want = v.expected.sha256;
  if (want && a.sha256 && a.sha256 !== want) {
    throw new HubError('catalog_mismatch', `${what}: the maker's release asset "${a.name}" has SHA-256 ${a.sha256.slice(0, 12)}…, the catalogue pins ${want.slice(0, 12)}…. Not downloading.`, {
      hint: 'The maker replaced the file after the catalogue checked it, or the catalogue is out of date. Refresh the catalogue (allowed once a day) and try again.', retryable: false,
    });
  }
  if (v.expected.size !== null && a.size !== null && a.size !== v.expected.size) {
    throw new HubError('catalog_mismatch', `${what}: the maker's release asset is ${a.size} bytes, the catalogue says ${v.expected.size}. Not downloading.`, { retryable: false });
  }
  if (!/^https:\/\/github\.com\//.test(a.url)) throw new HubError('forbidden_source', `${what}: unexpected download host for a GitHub release asset.`, { retryable: false });
  const sha256 = want ?? a.sha256;
  return {
    url: a.url, fileName: a.name, sha256, md5: null, size: v.expected.size ?? a.size,
    verifiedBy: want && hub && v.hubChecked ? 'hub-catalog' : sha256 ? 'github-digest' : 'unverified',
    note: want && hub && v.hubChecked ? null : sha256 ? 'Verified against the digest GitHub publishes for the release asset; not checked by the Firmware Hub.' : 'The release publishes no digest: the hash is recorded on first download only.',
  };
}

/** Resolve where to download one version from, following the route recorded in the catalogue. */
export async function resolveRoute(ctx: SourceContext, entry: CatalogEntry, version: FirmwareVersion): Promise<DownloadPlan> {
  const what = `${entry.name} ${version.version}`;
  const route = version.route;
  const hub = entry.source === 'firmware-hub';
  const pick = (assets: ReleaseAsset[], pattern: string | null): ReleaseAsset => {
    const want = version.expected.sha256;
    const byHash = want ? assets.find((a) => a.sha256 === want) : undefined;
    const byName = version.expected.fileName ? assets.find((a) => a.name === version.expected.fileName && /\.fwsc$/i.test(a.name)) : undefined;
    const hit = byHash ?? byName ?? pickFwscAsset(assets, pattern);
    if (!hit) {
      throw new HubError('link_only', `${what}: the release has no single FM-1 .fwsc asset FM1box can identify.`, {
        hint: 'Open the release page, download the package yourself and import the file.', retryable: false, details: { openUrl: version.releaseUrl ?? entry.links.release ?? entry.links.site },
      });
    }
    return hit;
  };
  switch (route.kind) {
    case 'none':
      throw new HubError('link_only', `${what}: ${route.reason}`, { hint: route.openUrl ? `Open ${route.openUrl}, then import the downloaded file.` : 'Import a file you already have.', retryable: false, details: { openUrl: route.openUrl } });
    case 'url': {
      const reason = forbiddenUrlReason(route.url);
      if (reason) throw new HubError('forbidden_source', `${what}: ${reason}`, { retryable: false, details: { openUrl: route.url } });
      const known = version.expected.sha256;
      return {
        url: route.url, fileName: version.expected.fileName ?? route.url.split('/').pop()!.split(/[?#]/)[0] ?? 'package.fwsc', sha256: known, md5: version.expected.md5, size: version.expected.size,
        verifiedBy: known ? (hub && version.hubChecked ? 'hub-catalog' : version.identity && KNOWN_OFFICIAL_PACKAGES[version.identity]?.sha256 === known ? 'known-hash' : 'github-digest') : version.expected.md5 ? 'etag-md5' : 'unverified',
        note: known ? null : 'The source publishes no SHA-256 for this file.',
      };
    }
    case 'github-asset': {
      if (!isValidRepo(route.repo)) throw new HubError('invalid_input', `${what}: invalid repository "${route.repo}".`);
      try {
        const r = await ctx.github.api(`/repos/${route.repo}/releases/assets/${route.assetId}`, { ttlMs: 24 * 3600_000, what: `Release asset of ${what}` });
        const a = r.data as any;
        if (typeof a?.browser_download_url !== 'string' || typeof a?.name !== 'string') throw new HubError('http_error', `${what}: GitHub returned no download URL for the release asset.`, { retryable: true });
        return planFromAsset({ name: a.name, url: a.browser_download_url, sha256: digestOf(a.digest), size: typeof a.size === 'number' ? a.size : null }, version, hub, what);
      } catch (err) {
        // API quota exhausted: the same asset is listed, with its digest, on the release's HTML fragment.
        if (err instanceof HubError && err.code === 'rate_limited' && version.tag) {
          const assets = await htmlAssets(ctx, route.repo, version.tag).catch(() => [] as ReleaseAsset[]);
          const want = version.expected.sha256;
          const hit = want ? assets.find((x) => x.sha256 === want) : undefined;
          if (hit) return planFromAsset(hit, version, hub, what);
        }
        throw err;
      }
    }
    case 'github-tag': {
      if (!isValidRepo(route.repo)) throw new HubError('invalid_input', `${what}: invalid repository "${route.repo}".`);
      return planFromAsset(pick(await assetsForTag(ctx, route.repo, route.tag), route.assetPattern), version, hub, what);
    }
    case 'github-latest': {
      if (!isValidRepo(route.repo)) throw new HubError('invalid_input', `${what}: invalid repository "${route.repo}".`);
      let tag = await latestTag(ctx, route.repo).catch((err) => {
        if (err instanceof HubError && (err.code === 'offline' || err.code === 'cancelled')) throw err;
        return null;
      });
      let assets: ReleaseAsset[];
      if (tag) assets = await assetsForTag(ctx, route.repo, tag);
      else {
        const r = await ctx.github.api(`/repos/${route.repo}/releases/latest`, { what: `Latest release of ${route.repo}` });
        tag = typeof (r.data as any)?.tag_name === 'string' ? (r.data as any).tag_name : null;
        assets = apiAssets(r.data);
      }
      const plan = planFromAsset(pick(assets, route.assetPattern), version, hub, what);
      return { ...plan, note: `${plan.note ?? ''} Resolved from the project's latest release${tag ? ` (${tag})` : ''}; the listing's version label is "${version.version}".`.trim() };
    }
  }
}

/** Versions from a repository's GitHub releases (first page, newest first). Cached; costs one API request when stale. */
export async function githubVersions(ctx: SourceContext, repo: string, perPage = 30): Promise<{ versions: FirmwareVersion[]; stale: boolean }> {
  if (!isValidRepo(repo)) throw new HubError('invalid_input', `Invalid repository "${repo}".`);
  const r = await ctx.github.api<any[]>(`/repos/${repo}/releases?per_page=${perPage}`, { ttlMs: 60 * 60 * 1000, what: `Release history of ${repo}` });
  const versions: FirmwareVersion[] = [];
  for (const rel of Array.isArray(r.data) ? r.data : []) {
    if (!rel || typeof rel.tag_name !== 'string' || rel.draft === true) continue;
    const v = emptyVersion(rel.tag_name.replace(/^v(?=\d)/i, ''));
    v.tag = rel.tag_name;
    v.date = typeof rel.published_at === 'string' ? rel.published_at.slice(0, 10) : null;
    v.beta = rel.prerelease === true;
    v.releaseUrl = typeof rel.html_url === 'string' ? rel.html_url : null;
    v.changelog = typeof rel.body === 'string' && rel.body.trim() ? rel.body.slice(0, 6000) : null;
    v.sourceRev = rel.tag_name;
    const asset = pickFwscAsset(apiAssets(rel));
    if (asset) {
      v.expected = { sha256: asset.sha256, size: asset.size, md5: null, fileName: asset.name };
      v.route = { kind: 'url', url: asset.url };
    } else {
      v.route = { kind: 'none', reason: 'This release has no single FM-1 .fwsc asset.', openUrl: v.releaseUrl };
    }
    v.note = 'From the maker\'s GitHub releases; not checked by the Firmware Hub.';
    versions.push(v);
  }
  return { versions, stale: r.stale };
}

/** Catalogue versions first (they carry the hub's checks), then release history that is not already listed. */
export function mergeVersions(catalog: readonly FirmwareVersion[], history: readonly FirmwareVersion[]): FirmwareVersion[] {
  const norm = (s: string | null): string => (s ?? '').replace(/^v(?=\d)/i, '').toLowerCase();
  const out = catalog.map((v) => ({ ...v }));
  for (const h of history) {
    const same = out.find((v) => (v.tag && h.tag && v.tag === h.tag) || norm(v.version) === norm(h.version));
    if (same) {
      same.changelog = same.changelog ?? h.changelog;
      same.releaseUrl = same.releaseUrl ?? h.releaseUrl;
      same.date = same.date ?? h.date;
      same.tag = same.tag ?? h.tag;
      continue;
    }
    out.push({ ...h });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// The interface
// ---------------------------------------------------------------------------------------------

export interface SourceRules {
  /** One paragraph shown in the UI. */
  summary: string;
  /** Minimum time between catalogue reads, enforced in the service (not a UI convention). 0 = no listing to read. */
  minRefreshIntervalMs: number;
  downloads: string;
  attribution: { text: string; url: string; license: string; licenseUrl: string; changes: string } | null;
}

export interface CatalogRefresh {
  /** `fetched`: new listing read · `not-modified`: server answered 304 · `cached`: inside the refresh window, nothing was requested. */
  status: 'fetched' | 'not-modified' | 'cached';
  /** New entries when fetched; null means "keep what you have". */
  entries: CatalogEntry[] | null;
  fetchedAt: number | null;
  nextAllowedAt: number | null;
  message: string;
}

export interface FirmwareSource {
  id: SourceId;
  label: string;
  rules: SourceRules;
  /** Read the source's listing. `haveCache` tells the adapter whether a conditional request is useful. */
  refreshCatalog(ctx: SourceContext, opts?: { haveCache?: boolean }): Promise<CatalogRefresh>;
  listVersions(ctx: SourceContext, entry: CatalogEntry): Promise<{ versions: FirmwareVersion[]; stale: boolean }>;
  resolveDownload(ctx: SourceContext, entry: CatalogEntry, version: FirmwareVersion): Promise<DownloadPlan>;
}

const DAY = 24 * 60 * 60 * 1000;

async function listing(ctx: SourceContext, key: string, url: string, minIntervalMs: number, haveCache: boolean, accept: string, what: string, maxBytes: number): Promise<{ status: 'cached' | 'not-modified'; nextAllowedAt: number | null; fetchedAt: number | null } | { status: 'fetched'; text: string; nextAllowedAt: number; fetchedAt: number }> {
  const now = ctx.now();
  const lim = limiterState(ctx.kv, key, minIntervalMs, now);
  const meta = ctx.kv.get<{ etag?: string | null; fetchedAt?: number }>(`listing:${key}`);
  if (!lim.allowed) return { status: 'cached', nextAllowedAt: lim.nextAllowedAt, fetchedAt: meta?.fetchedAt ?? null };
  let res: Response;
  try {
    const reason = forbiddenUrlReason(url);
    if (reason) throw new HubError('forbidden_source', `${what}: ${reason}`);
    const headers = new Headers({ 'User-Agent': ctx.userAgent, Accept: accept });
    if (haveCache && meta?.etag) headers.set('If-None-Match', meta.etag);
    res = await ctx.host.fetch(url, { headers }, { purpose: 'catalog' });
  } catch (err) {
    if (err instanceof HubError) throw err;
    const f = fetchFailure(err, what);
    // A request that may have reached the server counts against the limit; one blocked locally does not.
    if (f.sent) limiterRecord(ctx.kv, key, now);
    throw f.error;
  }
  limiterRecord(ctx.kv, key, now);
  const nextAllowedAt = now + minIntervalMs;
  if (res.status === 304) {
    ctx.kv.set(`listing:${key}`, { ...meta, checkedAt: now });
    return { status: 'not-modified', nextAllowedAt, fetchedAt: meta?.fetchedAt ?? null };
  }
  if (!res.ok) throw new HubError('http_error', `${what}: HTTP ${res.status}.`, { retryable: res.status >= 500, hint: `The next read is allowed at ${formatWhen(nextAllowedAt, now)}.` });
  const len = Number(res.headers.get('content-length') ?? 0);
  if (len > maxBytes) throw new HubError('too_large', `${what}: the listing is ${len} bytes, more than the ${maxBytes} byte limit.`);
  const text = await res.text();
  if (text.length > maxBytes) throw new HubError('too_large', `${what}: the listing is larger than the ${maxBytes} byte limit.`);
  ctx.kv.set(`listing:${key}:pending`, { etag: res.headers.get('etag'), lastModified: res.headers.get('last-modified'), fetchedAt: now });
  return { status: 'fetched', text, nextAllowedAt, fetchedAt: now };
}
/** Commit the HTTP metadata only once the body proved usable, so a bad body never suppresses the next full read. */
function commitListing(ctx: SourceContext, key: string): void {
  const p = ctx.kv.get(`listing:${key}:pending`);
  if (p) { ctx.kv.set(`listing:${key}`, p); ctx.kv.delete(`listing:${key}:pending`); }
}

// -- (a) The Firmware Hub ------------------------------------------------------------------------

export const firmwareHubSource: FirmwareSource = {
  id: 'firmware-hub',
  label: 'The Firmware Hub',
  rules: {
    summary: 'FM1box reads only catalog.json, at most once every 24 hours, with an identifying User-Agent. Pages, pictures and the hub\'s package and source mirrors are never requested.',
    minRefreshIntervalMs: DAY,
    downloads: 'Packages are downloaded from each maker\'s GitHub release and must match the SHA-256 pinned in the catalogue. Older versions come from GitHub and are not checked by the hub.',
    attribution: { ...HUB_ATTRIBUTION },
  },
  async refreshCatalog(ctx, opts = {}) {
    const what = 'Reading the Firmware Hub catalogue';
    const r = await listing(ctx, 'firmware-hub', HUB_CATALOG_URL, DAY, opts.haveCache === true, 'application/json', what, 32 * 1024 * 1024);
    const now = ctx.now();
    if (r.status !== 'fetched') {
      return {
        status: r.status, entries: null, fetchedAt: r.fetchedAt, nextAllowedAt: r.nextAllowedAt,
        message: r.status === 'cached'
          ? `The hub allows one catalogue read per day. Showing the cached catalogue; the next refresh is allowed at ${formatWhen(r.nextAllowedAt ?? now, now)}.`
          : `The catalogue has not changed. Next refresh allowed at ${formatWhen(r.nextAllowedAt ?? now, now)}.`,
      };
    }
    let parsed: unknown;
    try { parsed = JSON.parse(r.text); } catch { throw new HubError('bad_catalog', `${what}: the response is not JSON. The cached catalogue is kept.`, { retryable: false }); }
    let cat;
    try { cat = normalizeHubCatalog(parsed, new Date(now).toISOString()); } catch (err) { throw new HubError('bad_catalog', `${what}: ${err instanceof Error ? err.message : String(err)} The cached catalogue is kept.`); }
    if (cat.catalogCount === 0) throw new HubError('bad_catalog', `${what}: the catalogue lists no firmware. The cached catalogue is kept.`);
    commitListing(ctx, 'firmware-hub');
    return { status: 'fetched', entries: cat.records, fetchedAt: now, nextAllowedAt: r.nextAllowedAt, message: `Catalogue updated: ${cat.catalogCount} firmwares. Next refresh allowed at ${formatWhen(r.nextAllowedAt, now)}.` };
  },
  async listVersions(ctx, entry) {
    if (!entry.repo) return { versions: entry.versions, stale: false };
    const h = await githubVersions(ctx, entry.repo);
    return { versions: mergeVersions(entry.versions, h.versions), stale: h.stale };
  },
  resolveDownload: resolveRoute,
};

// -- (b) fm1-editor.com ---------------------------------------------------------------------------

const SIX_HOURS = 6 * 60 * 60 * 1000;

export const fm1EditorSource: FirmwareSource = {
  id: 'fm1-editor',
  label: 'fm1-editor.com',
  rules: {
    summary: 'A static index page (robots.txt allows all; no terms page). It hosts no firmware: every entry links to its project. FM1box reads the page at most once every 6 hours.',
    minRefreshIntervalMs: SIX_HOURS,
    downloads: 'Packages are resolved from each project\'s latest GitHub release and verified against the SHA-256 digest GitHub publishes. Entries hosted elsewhere are manual downloads.',
    attribution: null,
  },
  async refreshCatalog(ctx, opts = {}) {
    const what = 'Reading the fm1-editor.com firmware index';
    const r = await listing(ctx, 'fm1-editor', FM1_EDITOR_URL, SIX_HOURS, opts.haveCache === true, 'text/html', what, 16 * 1024 * 1024);
    const now = ctx.now();
    if (r.status !== 'fetched') {
      return { status: r.status, entries: null, fetchedAt: r.fetchedAt, nextAllowedAt: r.nextAllowedAt, message: r.status === 'cached' ? `Showing the cached index; the next refresh is allowed at ${formatWhen(r.nextAllowedAt ?? now, now)}.` : 'The index has not changed.' };
    }
    const parsed = parseFm1EditorHtml(r.text);
    if (parsed.items.length === 0) throw new HubError('bad_catalog', `${what}: no firmware entries were found in the page (its markup may have changed). The cached index is kept.`);
    commitListing(ctx, 'fm1-editor');
    const entries = normalizeFm1Editor({ items: parsed.items.map((i) => ({ ...i, githubStars: i.stars })), watchList: parsed.watchList }, new Date(now).toISOString());
    return { status: 'fetched', entries, fetchedAt: now, nextAllowedAt: r.nextAllowedAt, message: `Index updated: ${parsed.items.length} entries, ${parsed.watchList.length} on the watch list.` };
  },
  async listVersions(ctx, entry) {
    if (!entry.repo) return { versions: entry.versions, stale: false };
    const h = await githubVersions(ctx, entry.repo);
    return { versions: mergeVersions(entry.versions, h.versions), stale: h.stale };
  },
  resolveDownload: resolveRoute,
};

// -- (c) m-vave.com ---------------------------------------------------------------------------------

export const mvaveSource: FirmwareSource = {
  id: 'm-vave',
  label: 'M-VAVE official',
  rules: {
    summary: 'm-vave.com/download is generated from a data script (no robots.txt, no terms on automated access). It lists one FM-1 firmware at an unversioned URL that always serves the current build. FM1box reads it at most once every 6 hours.',
    minRefreshIntervalMs: SIX_HOURS,
    downloads: 'No licence is stated for the downloads: files are cached locally and never redistributed. The site publishes no SHA-256; known official builds are checked against hashes recorded by FM1box, new ones against the storage MD5 plus the package\'s own CRCs. Older versions must be provided by the user.',
    attribution: null,
  },
  async refreshCatalog(ctx, opts = {}) {
    const what = 'Reading the M-VAVE download page';
    const r = await listing(ctx, 'm-vave', MVAVE_DOWNLOAD_URL, SIX_HOURS, false, 'text/html', what, 4 * 1024 * 1024);
    const now = ctx.now();
    if (r.status !== 'fetched') {
      return { status: r.status, entries: null, fetchedAt: r.fetchedAt, nextAllowedAt: r.nextAllowedAt, message: `Showing the cached listing; the next refresh is allowed at ${formatWhen(r.nextAllowedAt ?? now, now)}.` };
    }
    void opts;
    const script = findMvaveDataScript(r.text);
    if (!script) throw new HubError('bad_catalog', `${what}: the downloads data script was not found in the page. The cached listing is kept.`);
    const res = await guardedFetch(ctx, script, { headers: { Accept: '*/*' } }, 'catalog', what);
    if (!res.ok) throw new HubError('http_error', `${what}: the data script answered HTTP ${res.status}.`, { retryable: res.status >= 500 });
    const data = parseMvaveDownloadsScript(await res.text());
    const entries = normalizeMvaveDownloads(data, new Date(now).toISOString());
    const stock = entries[0];
    if (!data.firmware.length || !stock.versions.some((v) => v.route.kind === 'url' && /aliyuncs\.com/.test(v.route.url))) {
      throw new HubError('bad_catalog', `${what}: no FM-1 firmware entry was found in the data script. The cached listing is kept.`);
    }
    commitListing(ctx, 'm-vave');
    // Change detection without downloading: the storage ETag is the file's MD5.
    const cur = stock.versions[0];
    if (cur.route.kind === 'url') {
      try {
        const head = await guardedFetch(ctx, cur.route.url, { method: 'HEAD' }, 'catalog', 'Checking the current stock firmware');
        const etag = (head.headers.get('etag') ?? '').replace(/"/g, '').toLowerCase();
        if (/^[0-9a-f]{32}$/.test(etag)) cur.expected.md5 = etag;
        const len = Number(head.headers.get('content-length'));
        if (cur.expected.size === null && Number.isFinite(len) && len > 0) cur.expected.size = len;
      } catch (err) {
        ctx.host.log('warn', 'hub', `m-vave HEAD failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    return { status: 'fetched', entries, fetchedAt: now, nextAllowedAt: r.nextAllowedAt, message: `Listing updated: current stock firmware ${cur.version}${cur.date ? ` (${cur.date})` : ''}.` };
  },
  async listVersions(_ctx, entry) {
    return { versions: entry.versions, stale: false };
  },
  resolveDownload: resolveRoute,
};

// -- (d) any GitHub repository ------------------------------------------------------------------------

export interface RepoInfo {
  repo: string;
  description: string;
  license: string | null;
  defaultBranch: string;
  owner: string;
  stars: number | null;
  url: string;
}

export async function describeRepo(ctx: SourceContext, repo: string): Promise<RepoInfo> {
  if (!isValidRepo(repo)) throw new HubError('invalid_input', `"${repo}" is not an owner/name repository.`);
  const r = await ctx.github.api<any>(`/repos/${repo}`, { ttlMs: DAY, what: `Repository ${repo}` });
  const d = r.data ?? {};
  const spdx = typeof d.license?.spdx_id === 'string' && d.license.spdx_id !== 'NOASSERTION' ? d.license.spdx_id : null;
  return {
    repo: typeof d.full_name === 'string' && isValidRepo(d.full_name) ? d.full_name : repo,
    description: typeof d.description === 'string' ? d.description : '',
    license: spdx, defaultBranch: typeof d.default_branch === 'string' ? d.default_branch : 'main',
    owner: typeof d.owner?.login === 'string' ? d.owner.login : repo.split('/')[0],
    stars: typeof d.stargazers_count === 'number' ? d.stargazers_count : null,
    url: `https://github.com/${repo}`,
  };
}

/** Resolve a branch / tag / abbreviated sha to the full commit sha (the pin). */
export async function resolveCommit(ctx: SourceContext, repo: string, ref: string): Promise<{ sha: string; date: string | null }> {
  if (!/^[A-Za-z0-9._\-/]{1,200}$/.test(ref) || ref.includes('..')) throw new HubError('invalid_input', `Invalid git ref "${ref}".`);
  const r = await ctx.github.api<any>(`/repos/${repo}/commits/${encodeURIComponent(ref)}`, { ttlMs: /^[0-9a-f]{40}$/.test(ref) ? 365 * DAY : 10 * 60_000, what: `Commit ${ref} of ${repo}` });
  const shaVal = r.data?.sha;
  if (typeof shaVal !== 'string' || !/^[0-9a-f]{40}$/.test(shaVal)) throw new HubError('http_error', `GitHub did not return a commit for ${repo}@${ref}.`);
  return { sha: shaVal, date: typeof r.data?.commit?.committer?.date === 'string' ? r.data.commit.committer.date.slice(0, 10) : null };
}

/** Source archive of one commit (zip). GitHub publishes no hash for it: the commit sha is the pin. */
export function sourceArchiveUrl(repo: string, sha: string): string {
  return `https://github.com/${repo}/archive/${sha}.zip`;
}

export function githubRecord(info: RepoInfo, versions: FirmwareVersion[], at: string): FirmwareRecord {
  const rec: Omit<FirmwareRecord, 'importStatus'> = {
    id: recordId('github-repo', info.repo), name: info.repo.split('/')[1], author: info.owner, source: 'github-repo', kind: 'community', style: [], tags: [],
    description: info.description, device: FM1_DEVICE, versions, sourceAvailability: 'open', capability: 'full-source',
    capabilityNote: 'Public repository added by you. Whether it is FM-1 firmware, complete and buildable is not established until it is imported and built.',
    license: info.license, licenseNote: info.license ? 'SPDX id reported by the GitHub API.' : 'GitHub reports no recognised licence for this repository.',
    repo: info.repo, basedOn: [], links: { ...emptyLinks(), site: info.url, source: info.url, release: `${info.url}/releases` },
    compatibility: { devices: [], flashChip: null, loader: null, usbHid: null, identityPattern: null }, screenshots: [], docs: [], lastVerifiedAt: null,
    listing: 'added by owner/repo', linkOnly: false, notice: null, stats: { stars: info.stars, installs: null },
    provenance: provenance(`github:${info.repo}`, { url: info.url, revision: at, license: info.license ?? undefined }, 'observed'),
  };
  return { ...rec, importStatus: importStatusOf(rec) };
}

export const githubRepoSource: FirmwareSource = {
  id: 'github-repo',
  label: 'GitHub',
  rules: {
    summary: 'Any public owner/repo you add: releases and a source archive pinned to a commit. Unauthenticated API access is limited to 60 requests per hour; responses are cached.',
    minRefreshIntervalMs: 0,
    downloads: 'Release packages are verified against GitHub\'s published digest when there is one. Source archives have no published hash: they are pinned by commit and their SHA-256 is recorded on first download.',
    attribution: null,
  },
  async refreshCatalog(ctx) {
    return { status: 'cached', entries: null, fetchedAt: null, nextAllowedAt: null, message: 'Repositories are added one at a time with hub.importGithub.' };
  },
  async listVersions(ctx, entry) {
    if (!entry.repo) return { versions: entry.versions, stale: false };
    const h = await githubVersions(ctx, entry.repo);
    return { versions: mergeVersions(entry.versions, h.versions), stale: h.stale };
  },
  resolveDownload: resolveRoute,
};

// -- (e) local ----------------------------------------------------------------------------------------

export const localSource: FirmwareSource = {
  id: 'local',
  label: 'Local imports',
  rules: {
    summary: 'Files and folders you import: .fwsc packages, zip archives, raw binaries, ELF files, source directories, git checkouts and authorised hardware backups. Types are detected from content, not from the file name.',
    minRefreshIntervalMs: 0,
    downloads: 'Nothing is downloaded. The SHA-256 of every imported file is recorded; a file matching a hash FM1box already knows is marked verified.',
    attribution: null,
  },
  async refreshCatalog() {
    return { status: 'cached', entries: null, fetchedAt: null, nextAllowedAt: null, message: 'Local imports live in the library.' };
  },
  async listVersions(_ctx, entry) {
    return { versions: entry.versions, stale: false };
  },
  async resolveDownload(_ctx, entry) {
    throw new HubError('link_only', `${entry.name} is a local import; there is nothing to download.`, { retryable: false });
  },
};

export const FIRMWARE_SOURCES: Record<SourceId, FirmwareSource> = {
  'firmware-hub': firmwareHubSource,
  'fm1-editor': fm1EditorSource,
  'm-vave': mvaveSource,
  'github-repo': githubRepoSource,
  local: localSource,
};

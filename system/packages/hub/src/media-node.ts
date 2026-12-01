/**
 * Maker imagery cache (main process). Pictures, logos, taglines and README text are fetched from the maker's own
 * sources through host.fetch (strict offline and LAN policy apply), checked against the deny list, the hub's written
 * rule and each host's robots.txt, rate limited per host, size capped, sniffed by content (SVG reduced to static
 * shapes) and stored under host.cacheDir('hub-media') keyed by the SHA-256 of the source URL, with the source URL,
 * fetch date, the maker's name and an ownership note. Cached imagery keeps working offline; fetching is refused there.
 *
 * Layout of the cache:
 *   index.json                 key -> MediaItem (every cached picture)
 *   firmware/<fileKey>.json    FirmwareMedia per firmware
 *   blobs/<key>.<ext>          the pictures (SVG already sanitised)
 *   text/<key>.md              README text prepared for the safe markdown renderer
 *   robots.json                robots.txt per origin with its fetch time
 *
 * None of this is ever copied into a project, an export, an installer or a customer copy.
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { HostServices } from '@fm1box/tools';
import { atomicWrite, readJson } from './library';
import {
  extractPageMeta, headerColors, IMAGE_MIME, imageSize, isDeniedHost, isMakerHosted, MEDIA_LIMITS, mediaCredit, mediaUrlRefusal, readmeForDisplay, readmeImages,
  readmeTagline, robotsAllows, robotsFromResponse, sanitizeSvg, sniffImage, type FirmwareCardMedia, type FirmwareMedia, type ImageType, type MediaItem, type MediaRefusal,
  type MediaRole, type MediaSource, type Robots,
} from './media';
import { recordFileKey, type FirmwareRecord } from './model';
import { fetchFailure, HubError, type GithubClient } from './sources';

const sha = (s: string | Uint8Array): string => createHash('sha256').update(s).digest('hex');
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const EXT: Record<ImageType, string> = { png: 'png', jpeg: 'jpg', gif: 'gif', webp: 'webp', svg: 'svg' };

/** Options of the media cache. */
export interface MediaServiceOptions {
  userAgent: string;
  now?: () => number;
  /** Used for release assets (cached, rate-limit aware). */
  github?: GithubClient | null;
  /** Minimum time between two requests to the same host (robots.txt Crawl-delay raises it, up to 10 s). */
  hostIntervalMs?: number;
  /** Firmwares refreshed at the same time by a background job. */
  concurrency?: number;
  /** Re-read a firmware's sources at most this often unless forced. */
  refreshTtlMs?: number;
  /**
   * Test hook: map every outgoing URL to another one (the e2e fixture server). Policy decisions — deny list, hub
   * rule, robots.txt — are always made on the original URL.
   */
  rewrite?: ((url: string) => string) | null;
  unrewrite?: ((url: string) => string) | null;
}

interface Candidate { url: string; role: MediaRole; source: MediaSource; sourcePage: string; ref: string | null; alt: string }
interface RobotsEntry { at: number; robots: Robots | 'unreachable' }
/** State of the background refresh job. */
export interface MediaJob { id: string; total: number; done: number; failed: number; running: boolean; startedAt: string; finishedAt: string | null; current: string[]; errors: Array<{ id: string; message: string }> }

/** Build the test rewrite pair for a fixture base URL (`FM1BOX_HUB_MEDIA_BASE`, honoured only when FM1BOX_E2E=1). */
export function fixtureRewrite(base: string): { rewrite: (url: string) => string; unrewrite: (url: string) => string } {
  const b = base.replace(/\/+$/, '');
  return {
    rewrite: (url) => { const u = new URL(url); return `${b}/${u.host}${u.pathname}${u.search}`; },
    unrewrite: (url) => (url.startsWith(`${b}/`) ? `https://${url.slice(b.length + 1)}` : url),
  };
}

/** The maker imagery cache and fetcher. */
export class MediaService {
  readonly root: string;
  private now: () => number;
  private opts: Required<Pick<MediaServiceOptions, 'hostIntervalMs' | 'concurrency' | 'refreshTtlMs'>> & MediaServiceOptions;
  private index: Record<string, MediaItem>;
  private robots: Record<string, RobotsEntry>;
  private chains = new Map<string, Promise<void>>();
  private lastAt = new Map<string, number>();
  private robotsInFlight = new Map<string, Promise<Robots | 'unreachable'>>();
  private job: MediaJob | null = null;
  private storing = new Map<string, Promise<MediaItem>>();

  constructor(private host: Pick<HostServices, 'fetch' | 'isOffline' | 'log' | 'cacheDir'>, options: MediaServiceOptions) {
    this.root = host.cacheDir('hub-media');
    this.now = options.now ?? Date.now;
    this.opts = { hostIntervalMs: 1000, concurrency: 3, refreshTtlMs: 24 * 3600_000, ...options };
    this.index = readJson<Record<string, MediaItem>>(join(this.root, 'index.json')) ?? {};
    this.robots = readJson<Record<string, RobotsEntry>>(join(this.root, 'robots.json')) ?? {};
  }

  // -- cache reads (work offline) ----------------------------------------------------------------

  private metaPath(id: string): string { return join(this.root, 'firmware', `${recordFileKey(id)}.json`); }
  private blobPath(item: Pick<MediaItem, 'key' | 'type'>): string { return join(this.root, 'blobs', `${item.key}.${EXT[item.type]}`); }

  /** Cached media of one firmware, or null. */
  meta(id: string): FirmwareMedia | null {
    return readJson<FirmwareMedia>(this.metaPath(id));
  }

  /** Cached media of several firmwares (all cached ones when `ids` is omitted), plus the background job. */
  list(ids?: readonly string[]): { root: string; firmware: FirmwareMedia[]; job: MediaJob | null; pictures: number; bytes: number } {
    let metas: FirmwareMedia[];
    if (ids) metas = ids.map((id) => this.meta(id)).filter((m): m is FirmwareMedia => !!m);
    else {
      const dir = join(this.root, 'firmware');
      metas = [];
      try {
        for (const f of existsSync(dir) ? readdirSync(dir) : []) if (f.endsWith('.json')) { const m = readJson<FirmwareMedia>(join(dir, f)); if (m) metas.push(m); }
      } catch { /* empty cache */ }
    }
    const items = Object.values(this.index);
    return { root: this.root, firmware: metas, job: this.job, pictures: items.length, bytes: items.reduce((a, i) => a + i.bytes, 0) };
  }

  /** One firmware's media with the pictures as data URLs (only `roles` when given) and its README text. */
  get(id: string, opts: { roles?: readonly MediaRole[]; max?: number } = {}): { media: FirmwareMedia | null; images: Array<MediaItem & { dataUrl: string }>; readme: { markdown: string; sourceUrl: string } | null } {
    const media = this.meta(id);
    if (!media) return { media: null, images: [], readme: null };
    const images: Array<MediaItem & { dataUrl: string }> = [];
    for (const it of media.items) {
      if (opts.roles && !opts.roles.includes(it.role)) continue;
      if (images.length >= (opts.max ?? MEDIA_LIMITS.maxImagesPerFirmware)) break;
      const file = this.blobPath(it);
      if (!existsSync(file)) continue;
      images.push({ ...it, dataUrl: `data:${it.mime};base64,${readFileSync(file).toString('base64')}` });
    }
    let readme: { markdown: string; sourceUrl: string } | null = null;
    if (media.readme && !opts.roles) {
      const p = join(this.root, 'text', `${media.readme.key}.md`);
      if (existsSync(p)) readme = { markdown: readFileSync(p, 'utf8'), sourceUrl: media.readme.sourceUrl };
    }
    return { media, images, readme };
  }

  /** Text-only facts for the docs `firmware-card` style in the main process (exports never embed maker imagery). */
  cardFacts(nameOrId: string): FirmwareCardMedia | null {
    const want = nameOrId.trim().toLowerCase();
    for (const m of this.list().firmware) {
      if (m.id.toLowerCase() !== want && m.name.toLowerCase() !== want) continue;
      const hero = m.items.find((i) => i.role === 'hero') ?? m.items[0];
      return { id: m.id, name: m.name, maker: m.maker, hero: null, logo: null, accent: m.themeColor ? headerColors(m.themeColor).background : null, sourceUrl: hero?.sourcePage ?? null, credit: mediaCredit(m.maker, hero?.sourcePage ?? null) };
    }
    return null;
  }

  // -- network --------------------------------------------------------------------------------------

  private refuseOffline(what: string): void {
    if (this.host.isOffline()) throw new HubError('offline', `Strict offline mode: ${what} needs the network.`, { hint: 'Cached maker imagery keeps working. Turn off strict offline mode to fetch it.', retryable: false });
  }

  private async throttle(host: string, minMs: number): Promise<void> {
    const prev = this.chains.get(host) ?? Promise.resolve();
    const run = prev.then(async () => {
      const wait = (this.lastAt.get(host) ?? 0) + minMs - Date.now();
      if (wait > 0) await sleep(wait);
      this.lastAt.set(host, Date.now());
    });
    this.chains.set(host, run.catch(() => undefined));
    await run;
  }

  private async send(url: string, accept: string, maxBytes: number, what: string, truncate = false): Promise<{ status: number; bytes: Uint8Array; finalUrl: string; type: string | null }> {
    const target = this.opts.rewrite ? this.opts.rewrite(url) : url;
    let res: Response;
    try {
      // The refusal rule also runs on every redirect hop inside the gateway, so a denied host is never contacted.
      const allowRedirect = (next: string) => mediaUrlRefusal(this.opts.unrewrite ? this.opts.unrewrite(next) : next);
      res = await this.host.fetch(target, { headers: { 'User-Agent': this.opts.userAgent, Accept: accept }, allowRedirect } as RequestInit, { purpose: 'catalog' });
    } catch (err) { throw fetchFailure(err, what).error; }
    const rawFinal = res.url || target;
    const finalUrl = this.opts.unrewrite ? this.opts.unrewrite(rawFinal) : rawFinal;
    if (finalUrl !== url) {
      const r = mediaUrlRefusal(finalUrl);
      if (r) { try { await res.body?.cancel(); } catch { /* ignore */ } throw new HubError('forbidden_source', `${what} redirected to a host FM1box does not fetch from: ${r}`, { retryable: false }); }
    }
    const len = Number(res.headers.get('content-length') ?? 0);
    if (len > maxBytes && !truncate) { try { await res.body?.cancel(); } catch { /* ignore */ } throw new HubError('too_large', `${what} is ${len} bytes, more than the ${maxBytes}-byte cap.`, { retryable: false }); }
    const chunks: Uint8Array[] = [];
    let total = 0;
    const reader = res.body?.getReader();
    if (reader) {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.length;
        if (total > maxBytes) {
          try { await reader.cancel(); } catch { /* ignore */ }
          // Pages are read only up to the cap: what FM1box needs (og:image, logo, theme colour) is in the head.
          if (truncate) { chunks.push(value.subarray(0, value.length - (total - maxBytes))); total = maxBytes; break; }
          throw new HubError('too_large', `${what} is larger than the ${maxBytes}-byte cap.`, { retryable: false });
        }
        chunks.push(value);
      }
    }
    const bytes = new Uint8Array(total);
    let o = 0;
    for (const c of chunks) { bytes.set(c, o); o += c.length; }
    return { status: res.status, bytes, finalUrl, type: res.headers.get('content-type') };
  }

  /** robots.txt of an origin (cached 24 h; an unreachable host is retried after an hour). */
  private async robotsFor(origin: string): Promise<Robots | 'unreachable'> {
    const cached = this.robots[origin];
    const t = this.now();
    if (cached && t - cached.at < (cached.robots === 'unreachable' ? 3600_000 : 24 * 3600_000) && t >= cached.at) return cached.robots;
    const inflight = this.robotsInFlight.get(origin);
    if (inflight) return inflight;
    const p = (async () => {
      let robots: Robots | 'unreachable';
      try {
        await this.throttle(new URL(origin).host, this.opts.hostIntervalMs);
        const r = await this.send(`${origin}/robots.txt`, 'text/plain', MEDIA_LIMITS.maxRobotsBytes, `Reading ${origin}/robots.txt`);
        robots = robotsFromResponse(r.status, r.bytes);
      } catch (err) {
        if (err instanceof HubError && (err.code === 'offline' || err.code === 'forbidden_source')) throw err;
        robots = err instanceof HubError && err.code === 'too_large' ? { groups: [], contentSignal: null } : 'unreachable';
      }
      this.robots[origin] = { at: this.now(), robots };
      atomicWrite(join(this.root, 'robots.json'), JSON.stringify(this.robots));
      return robots;
    })();
    this.robotsInFlight.set(origin, p);
    try { return await p; } finally { this.robotsInFlight.delete(origin); }
  }

  /**
   * Fetch one URL for imagery under every rule: not offline, not refused (hub mirrors / deny list), allowed by the
   * host's robots.txt, one request per host per interval (or its Crawl-delay), capped in size.
   */
  async fetchAllowed(url: string, accept: string, maxBytes: number, what: string, truncate = false): Promise<{ status: number; bytes: Uint8Array; finalUrl: string; type: string | null }> {
    this.refuseOffline(what);
    const refusal = mediaUrlRefusal(url);
    if (refusal) throw new HubError('forbidden_source', `${what}: ${refusal}`, { retryable: false, details: { url } });
    const u = new URL(url);
    let delay = this.opts.hostIntervalMs;
    if (u.hostname !== 'api.github.com') {
      const robots = await this.robotsFor(u.origin);
      if (robots === 'unreachable') throw new HubError('forbidden_source', `${what}: ${u.host}/robots.txt could not be read (server error or no answer), so nothing is fetched from that host for now (RFC 9309).`, { retryable: true });
      const product = this.opts.userAgent.split('/')[0] ?? 'FM1box';
      const verdict = robotsAllows(robots, product, `${u.pathname}${u.search}`);
      if (!verdict.allowed) throw new HubError('forbidden_source', `${what}: ${u.host}/robots.txt does not allow it (${verdict.rule}).`, { retryable: false, details: { url } });
      if (verdict.crawlDelay) delay = Math.max(delay, Math.min(10_000, verdict.crawlDelay * 1000));
    }
    await this.throttle(u.host, delay);
    this.refuseOffline(what);
    return this.send(url, accept, maxBytes, what, truncate);
  }

  private async fetchText(url: string, maxBytes: number, what: string): Promise<string | null> {
    const r = await this.fetchAllowed(url, 'text/html, text/plain, text/markdown, */*;q=0.5', maxBytes, what, true);
    if (r.status === 404 || r.status === 410) return null;
    if (r.status < 200 || r.status >= 300) throw new HubError('http_error', `${what}: HTTP ${r.status}.`, { retryable: r.status >= 500 });
    return new TextDecoder('utf-8', { fatal: false }).decode(r.bytes);
  }

  private async latestReleaseAssets(repo: string): Promise<{ page: string; assets: Array<{ name: string; url: string }> } | null> {
    const path = `/repos/${repo}/releases/latest`;
    let data: { html_url?: string; assets?: Array<{ name?: string; browser_download_url?: string }> } | null = null;
    if (this.opts.github && !this.opts.rewrite) {
      try { data = (await this.opts.github.api(path, { ttlMs: 6 * 3600_000, what: `Reading the latest release of ${repo}` })).data; } catch (err) { if (err instanceof HubError && err.code === 'not_found') return null; throw err; }
    } else {
      const r = await this.fetchAllowed(`https://api.github.com${path}`, 'application/vnd.github+json', 1_000_000, `Reading the latest release of ${repo}`);
      if (r.status === 404) return null;
      if (r.status !== 200) throw new HubError('http_error', `GitHub answered HTTP ${r.status} for the latest release of ${repo}.`, { retryable: true });
      data = JSON.parse(new TextDecoder().decode(r.bytes));
    }
    const assets = (data?.assets ?? []).filter((a) => typeof a.name === 'string' && typeof a.browser_download_url === 'string' && /\.(png|jpe?g|gif|webp|svg)$/i.test(a.name!)).map((a) => ({ name: a.name!, url: a.browser_download_url! }));
    return { page: data?.html_url ?? `https://github.com/${repo}/releases/latest`, assets };
  }

  // -- refresh -------------------------------------------------------------------------------------------

  /**
   * Fetch a firmware's imagery and maker texts from its maker's own sources. Inside `refreshTtlMs` the cached result
   * is returned unless `force`. Refused or failed URLs are recorded with the reason; nothing refused is ever requested.
   */
  async refresh(rec: FirmwareRecord, opts: { force?: boolean; signal?: AbortSignal } = {}): Promise<FirmwareMedia & { fromCache: boolean }> {
    const prev = this.meta(rec.id);
    if (prev && !opts.force && this.now() - Date.parse(prev.fetchedAt) < this.opts.refreshTtlMs) return { ...prev, fromCache: true };
    this.refuseOffline(`Fetching the maker imagery of ${rec.name}`);
    const maker = rec.author && rec.author !== 'unknown' ? rec.author : (rec.repo?.split('/')[0] ?? 'its maker');
    const repo = rec.repo && /^[^/\s]+\/[^/\s]+$/.test(rec.repo) ? rec.repo : null;
    const owner = repo ? repo.split('/')[0] : null;
    const cands: Candidate[] = [];
    const refused: MediaRefusal[] = [];
    const notes: string[] = [];
    let tagline: { text: string; source: string } | null = null;
    let themeColor: string | null = null;
    let readme: FirmwareMedia['readme'] = null;
    let viewOnMakerSite: string | null = null;
    const site = rec.links.site;
    const siteHost = (() => { try { return site ? new URL(site).hostname.toLowerCase() : null; } catch { return null; } })();
    const makerHosts = { owner, repo, siteHosts: siteHost && siteHost !== 'github.com' ? [siteHost] : [] };
    const add = (c: Candidate): void => {
      if (cands.some((x) => x.url === c.url) || refused.some((x) => x.url === c.url)) return;
      const r = mediaUrlRefusal(c.url);
      if (r) { refused.push({ url: c.url, reason: r }); return; }
      cands.push(c);
    };
    const soft = async <T>(what: string, fn: () => Promise<T>): Promise<T | null> => {
      if (opts.signal?.aborted) throw new HubError('cancelled', 'Cancelled.', { retryable: false });
      try { return await fn(); } catch (err) {
        if (err instanceof HubError && (err.code === 'offline' || err.code === 'cancelled')) throw err;
        const msg = err instanceof Error ? err.message : String(err);
        if (err instanceof HubError && err.code === 'forbidden_source') refused.push({ url: (err.details as { url?: string } | undefined)?.url ?? what, reason: msg });
        else notes.push(`${what}: ${msg}`);
        return null;
      }
    };

    // Links to a host FM1box does not fetch from: show the maker's page instead of pictures.
    for (const l of [rec.links.site, rec.links.install, rec.links.release, rec.links.editor, rec.links.source]) {
      if (l && isDeniedHost(l)) { viewOnMakerSite ??= l; refused.push({ url: l, reason: mediaUrlRefusal(l) ?? 'denied host' }); }
    }

    // 1. the catalogue's picture (fmhub.json image in the maker's repository, or an fm1-editor listing picture)
    for (const s of rec.screenshots) {
      add({ url: s.url, role: 'hero', source: rec.source === 'fm1-editor' ? 'fm1-editor-listing' : 'catalog-picture', sourcePage: repo ? `https://github.com/${repo}` : rec.links.listing ?? s.url, ref: null, alt: `${rec.name} picture` });
    }

    // 2. the repository: README (text + pictures), custom social preview, image release assets
    if (repo) {
      const rawBase = `https://raw.githubusercontent.com/${repo}/HEAD/`;
      let text: string | null = null;
      let readmeUrl = '';
      for (const name of ['README.md', 'readme.md', 'Readme.md']) {
        readmeUrl = rawBase + name;
        text = await soft(`README of ${repo}`, () => this.fetchText(readmeUrl, MEDIA_LIMITS.maxReadmeBytes, `Reading the README of ${repo}`));
        if (text !== null) break;
      }
      if (text) {
        const display = readmeForDisplay(text);
        const key = sha(readmeUrl);
        atomicWrite(join(this.root, 'text', `${key}.md`), display);
        readme = { key, sourceUrl: `https://github.com/${repo}#readme`, bytes: display.length };
        const t = readmeTagline(text);
        if (t) tagline = { text: t, source: `https://github.com/${repo}#readme` };
        let badges = 0;
        for (const img of readmeImages(text, rawBase)) {
          if (img.badge) { badges++; continue; }
          if (!isMakerHosted(img.url, makerHosts)) { refused.push({ url: img.url, reason: `not hosted by the maker (${new URL(img.url).hostname}); only the maker's own pictures are fetched` }); continue; }
          add({ url: img.url, role: img.logo ? 'logo' : 'gallery', source: 'readme', sourcePage: `https://github.com/${repo}#readme`, ref: img.ref, alt: img.alt });
        }
        if (badges) notes.push(`${badges} status badge(s) in the README were skipped (not maker artwork).`);
      } else notes.push(`No README found in ${repo}.`);

      const page = await soft(`Repository page of ${repo}`, () => this.fetchText(`https://github.com/${repo}`, MEDIA_LIMITS.maxPageBytes, `Reading the repository page of ${repo}`));
      if (page) {
        const pm = extractPageMeta(page, `https://github.com/${repo}`);
        if (pm.ogImage && /^https:\/\/repository-images\.githubusercontent\.com\//.test(pm.ogImage)) add({ url: pm.ogImage, role: 'social', source: 'social-preview', sourcePage: `https://github.com/${repo}`, ref: null, alt: `${rec.name} social preview` });
        else notes.push('The repository has no custom social preview (GitHub\'s generated card is not the maker\'s artwork and is not used).');
        if (!tagline && pm.description && !/^contribute to /i.test(pm.description)) tagline = { text: pm.description.replace(/ - [^ ]+\/[^ ]+$/, ''), source: `https://github.com/${repo}` };
      }

      const rel = await soft(`Latest release of ${repo}`, () => this.latestReleaseAssets(repo));
      for (const a of rel?.assets.slice(0, 3) ?? []) add({ url: a.url, role: 'gallery', source: 'release-asset', sourcePage: rel!.page, ref: null, alt: a.name });
    }

    // 3. the maker's own website: og:image, logo, brand colour, description
    if (site && siteHost && siteHost !== 'github.com' && !isDeniedHost(site)) {
      const html = await soft(`Website ${site}`, () => this.fetchText(site, MEDIA_LIMITS.maxPageBytes, `Reading the maker's website ${site}`));
      if (html) {
        const pm = extractPageMeta(html, site);
        if (pm.ogImage) add({ url: pm.ogImage, role: 'social', source: 'maker-site', sourcePage: site, ref: null, alt: `${rec.name} (${pm.siteName ?? siteHost})` });
        for (const l of pm.logos.slice(0, 2)) add({ url: l, role: 'logo', source: 'maker-site', sourcePage: site, ref: null, alt: `${pm.siteName ?? rec.name} logo` });
        themeColor = pm.themeColor;
        if (pm.description) tagline = { text: pm.description, source: site };
      }
    }

    // 4. download (at most MEDIA_LIMITS.maxImagesPerFirmware), owner avatar as the logo of last resort
    const items: MediaItem[] = [];
    const take = async (c: Candidate): Promise<void> => {
      const item = await soft(`Picture ${c.url}`, () => this.store(c, maker, rec, opts.force === true));
      if (item) items.push(item);
    };
    for (const c of cands.slice(0, MEDIA_LIMITS.maxImagesPerFirmware)) await take(c);
    if (cands.length > MEDIA_LIMITS.maxImagesPerFirmware) notes.push(`${cands.length - MEDIA_LIMITS.maxImagesPerFirmware} more picture(s) were not fetched (cap of ${MEDIA_LIMITS.maxImagesPerFirmware} per firmware).`);
    if (owner && !items.some((i) => i.role === 'logo')) await take({ url: `https://avatars.githubusercontent.com/${owner}?s=256&v=4`, role: 'logo', source: 'github-avatar', sourcePage: `https://github.com/${owner}`, ref: null, alt: `${owner} (GitHub profile picture)` });
    if (!items.some((i) => i.role === 'hero')) {
      const promote = items.find((i) => i.role === 'social') ?? items.find((i) => i.role === 'gallery' && (i.width ?? 0) >= (i.height ?? 0)) ?? items.find((i) => i.role === 'gallery');
      if (promote) promote.role = 'hero';
    }
    items.sort((a, b) => ['hero', 'logo', 'social', 'gallery'].indexOf(a.role) - ['hero', 'logo', 'social', 'gallery'].indexOf(b.role));

    const media: FirmwareMedia = {
      id: rec.id, name: rec.name, maker, fetchedAt: new Date(this.now()).toISOString(), items,
      tagline: tagline?.text ?? null, taglineSource: tagline?.source ?? null, themeColor, readme, refused, notes, viewOnMakerSite,
    };
    atomicWrite(this.metaPath(rec.id), JSON.stringify(media, null, 1));
    atomicWrite(join(this.root, 'index.json'), JSON.stringify(this.index));
    this.host.log('info', 'hub', `Maker imagery of ${rec.name}: ${items.length} picture(s), ${refused.length} refused.`);
    return { ...media, fromCache: false };
  }

  /** Fetch, check and store one picture (or reuse the cached copy of the same URL). */
  private async store(c: Candidate, maker: string, rec: FirmwareRecord, force: boolean): Promise<MediaItem> {
    const key = sha(c.url);
    const note = `© ${maker}. Shown to identify ${rec.name}; not covered by FM1box's licence${rec.license ? ` (the repository's ${rec.license} licence may not cover artwork)` : ''}. Source: ${c.sourcePage}`;
    const own = (it: MediaItem): MediaItem => ({ ...it, role: c.role, source: c.source, sourcePage: c.sourcePage, ref: c.ref, alt: c.alt, maker, note });
    const have = this.index[key];
    if (have && !force && existsSync(this.blobPath(have))) return own(have);
    // Several firmwares refreshed at once often share a picture (a maker's logo): fetch it once.
    const pending = this.storing.get(key);
    if (pending) return own(await pending);
    const p = this.download(c, key, maker, note, rec);
    this.storing.set(key, p);
    try { return await p; } finally { this.storing.delete(key); }
  }

  private async download(c: Candidate, key: string, maker: string, note: string, rec: FirmwareRecord): Promise<MediaItem> {
    const r = await this.fetchAllowed(c.url, 'image/png, image/jpeg, image/gif, image/webp, image/svg+xml;q=0.9', MEDIA_LIMITS.maxImageBytes, `Picture of ${rec.name}`);
    if (r.status < 200 || r.status >= 300) throw new HubError(r.status === 404 ? 'not_found' : 'http_error', `HTTP ${r.status}`, { retryable: r.status >= 500 });
    const type = sniffImage(r.bytes);
    if (!type) throw new HubError('unsupported', `not a PNG, JPEG, GIF, WebP or SVG image (content sniffed; server said ${r.type ?? 'nothing'})`, { retryable: false });
    let bytes = r.bytes;
    let size: { width: number; height: number } | null = null;
    if (type === 'svg') {
      const clean = sanitizeSvg(new TextDecoder('utf-8', { fatal: false }).decode(r.bytes));
      if (!clean) throw new HubError('unsupported', 'the SVG could not be reduced to static shapes', { retryable: false });
      bytes = new TextEncoder().encode(clean);
    } else {
      size = imageSize(bytes, type);
      if (size && size.width * size.height > MEDIA_LIMITS.maxPixels) throw new HubError('too_large', `${size.width}×${size.height} pixels is more than the ${MEDIA_LIMITS.maxPixels}-pixel cap`, { retryable: false });
    }
    const item: MediaItem = {
      key, url: c.url, role: c.role, source: c.source, sourcePage: c.sourcePage, ref: c.ref, alt: c.alt, type, mime: IMAGE_MIME[type], bytes: bytes.length,
      width: size?.width ?? null, height: size?.height ?? null, sha256: sha(bytes), fetchedAt: new Date(this.now()).toISOString(), maker, note,
    };
    atomicWrite(this.blobPath(item), bytes);
    this.index[key] = item;
    return item;
  }

  /**
   * Refresh several firmwares in the background (`concurrency` at a time). Returns the job at once; its progress is
   * reported by list(). Only one job runs at a time: a second call while one runs returns the running job.
   */
  startJob(recs: readonly FirmwareRecord[], opts: { force?: boolean } = {}): MediaJob {
    if (this.job?.running) return this.job;
    this.refuseOffline('Fetching maker imagery');
    const job: MediaJob = { id: `media-${this.now().toString(36)}`, total: recs.length, done: 0, failed: 0, running: true, startedAt: new Date(this.now()).toISOString(), finishedAt: null, current: [], errors: [] };
    this.job = job;
    const queue = [...recs];
    const worker = async (): Promise<void> => {
      for (let rec = queue.shift(); rec; rec = queue.shift()) {
        job.current.push(rec.id);
        try { await this.refresh(rec, opts); } catch (err) {
          job.failed++;
          job.errors.push({ id: rec.id, message: err instanceof Error ? err.message : String(err) });
          if (err instanceof HubError && err.code === 'offline') queue.length = 0;
        } finally {
          job.done++;
          job.current = job.current.filter((x) => x !== rec!.id);
        }
      }
    };
    void Promise.all(Array.from({ length: Math.max(1, Math.min(this.opts.concurrency, recs.length)) }, worker)).finally(() => {
      job.running = false;
      job.finishedAt = new Date(this.now()).toISOString();
    });
    return job;
  }

  /** Wait for the running background job (tests and scripted runs). */
  async waitForJob(timeoutMs = 600_000): Promise<MediaJob | null> {
    const t0 = Date.now();
    while (this.job?.running && Date.now() - t0 < timeoutMs) await sleep(50);
    return this.job;
  }
}

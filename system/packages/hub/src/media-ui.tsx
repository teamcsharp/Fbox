/**
 * Maker imagery in the renderer: card thumbnails and logos, the Workbench "product page" (hero / gallery, logo,
 * tagline, the maker's own description rendered through the safe markdown engine of @fm1box/docs, header in the
 * maker's accent colour), credits on every picture and text block, and the lookup the docs `firmware-card` style uses.
 *
 * The renderer never reaches the network: pictures come from hub.media.get as data URLs out of the main process's
 * cache; thumbnails are downscaled here on a canvas so a long list stays light. SVG is already sanitised in the main
 * process and is shown through <img> (which never runs scripts) or rasterised to PNG.
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type MouseEvent, type ReactNode } from 'react';
import { ExternalLink, ImageDown, RefreshCw } from 'lucide-react';
import { create } from 'zustand';
import { invokeTool } from '@fm1box/editor/ui';
import { buildDocModel } from '@fm1box/docs';
import { getDocStyle, openDocLink } from '@fm1box/docs/ui';
import { accentFromPixels, chooseAccent, headerColors, MAKER_OWNERSHIP_NOTE, mediaCredit, setFirmwareMediaLookup, type FirmwareMedia, type MediaItem } from './media';
import type { FirmwareRecord } from './model';

/** Background refresh progress as reported by hub.media.list. */
export interface MediaJobState { id: string; total: number; done: number; failed: number; running: boolean; current: string[]; errors: Array<{ id: string; message: string }> }
/** Downscaled pictures and the accent of one firmware. */
export interface MediaThumbs { hero: string | null; logo: string | null; accent: string | null; heroItem: MediaItem | null; logoItem: MediaItem | null }
type Img = MediaItem & { dataUrl: string };

/** Renderer state of the maker imagery. */
export interface HubMediaState {
  /** Cached media per firmware id (metadata only). */
  media: Record<string, FirmwareMedia>;
  thumbs: Record<string, MediaThumbs>;
  job: MediaJobState | null;
  /** Firmware ids being fetched in the foreground. */
  busy: Record<string, boolean>;
  error: string | null;
}

/** Store of the maker imagery shown in the renderer (shared by the browser, the workbench and the docs lookup). */
export const useHubMedia = create<HubMediaState>(() => ({ media: {}, thumbs: {}, job: null, busy: {}, error: null }));
function useMedia<T>(select: (s: HubMediaState) => T): T {
  return useSyncExternalStore(useHubMedia.subscribe, () => select(useHubMedia.getState()), () => select(useHubMedia.getState()));
}

const hasDom = (): boolean => typeof document !== 'undefined' && typeof Image !== 'undefined';

async function loadImage(src: string): Promise<HTMLImageElement | null> {
  if (!hasDom()) return null;
  const img = new Image();
  img.decoding = 'async';
  img.src = src;
  try { await img.decode(); return img; } catch { return null; }
}

/**
 * Downscale a picture to at most `max` pixels on its long side (PNG keeps a logo's transparency, WebP otherwise) and,
 * when asked, read its dominant accent colour. SVG always comes back as PNG, so documents get a raster image.
 */
export async function shrinkImage(dataUrl: string, max: number, opts: { keepAlpha?: boolean; accent?: boolean } = {}): Promise<{ url: string; accent: string | null }> {
  const img = await loadImage(dataUrl);
  if (!img || !img.naturalWidth || !img.naturalHeight) return { url: dataUrl.startsWith('data:image/svg') ? '' : dataUrl, accent: null };
  const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.max(1, Math.round(img.naturalWidth * scale));
  const h = Math.max(1, Math.round(img.naturalHeight * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: !!opts.accent });
  if (!ctx) return { url: dataUrl, accent: null };
  ctx.drawImage(img, 0, 0, w, h);
  let accent: string | null = null;
  if (opts.accent) { try { accent = accentFromPixels(ctx.getImageData(0, 0, w, h).data); } catch { accent = null; } }
  const svg = dataUrl.startsWith('data:image/svg');
  const url = !svg && scale === 1 && dataUrl.length < 120_000 ? dataUrl : canvas.toDataURL(opts.keepAlpha || svg ? 'image/png' : 'image/webp', 0.85);
  return { url, accent };
}

/** Read the cached media of every firmware (or some) and the background job. */
export async function loadMediaList(ids?: string[]): Promise<void> {
  const r = await invokeTool<{ firmware: FirmwareMedia[]; job: MediaJobState | null }>('hub.media.list', ids ? { ids } : {});
  if (!r.ok) return;
  useHubMedia.setState((s) => {
    const media = { ...s.media };
    const thumbs = { ...s.thumbs };
    for (const m of r.data.firmware) {
      if (s.media[m.id]?.fetchedAt !== m.fetchedAt) delete thumbs[m.id];
      media[m.id] = m;
    }
    return { media, thumbs, job: r.data.job };
  });
}

const thumbsInFlight = new Set<string>();
/** Load and downscale the hero and logo of one firmware from the cache, and work out its accent colour. */
export async function loadMediaThumbs(id: string): Promise<void> {
  const s = useHubMedia.getState();
  const m = s.media[id];
  if (!m || s.thumbs[id] || thumbsInFlight.has(id) || !m.items.length) return;
  thumbsInFlight.add(id);
  try {
    const r = await invokeTool<{ images: Img[] }>('hub.media.get', { id, roles: ['hero', 'logo', 'social'], max: 4 });
    if (!r.ok) return;
    const heroItem = r.data.images.find((i) => i.role === 'hero') ?? r.data.images.find((i) => i.role === 'social') ?? null;
    const logoItem = r.data.images.find((i) => i.role === 'logo') ?? null;
    const [hero, logo] = await Promise.all([
      heroItem ? shrinkImage(heroItem.dataUrl, 480, { accent: !logoItem }) : Promise.resolve(null),
      logoItem ? shrinkImage(logoItem.dataUrl, 128, { keepAlpha: true, accent: true }) : Promise.resolve(null),
    ]);
    const accent = chooseAccent(m.themeColor, logo?.accent ?? hero?.accent ?? null);
    useHubMedia.setState((st) => ({ thumbs: { ...st.thumbs, [id]: { hero: hero?.url || null, logo: logo?.url || null, accent, heroItem, logoItem } } }));
  } finally { thumbsInFlight.delete(id); }
}

/** Fetch the maker imagery of one firmware now (network; refused under strict offline). Returns an error message or null. */
export async function refreshMedia(id: string, force = false): Promise<string | null> {
  useHubMedia.setState((s) => ({ busy: { ...s.busy, [id]: true }, error: null }));
  try {
    const r = await invokeTool('hub.media.refresh', { id, force });
    if (!r.ok) { useHubMedia.setState({ error: r.error.message }); return r.error.message; }
    useHubMedia.setState((s) => { const thumbs = { ...s.thumbs }; delete thumbs[id]; return { thumbs }; });
    await loadMediaList([id]);
    await loadMediaThumbs(id);
    return null;
  } finally {
    useHubMedia.setState((s) => { const busy = { ...s.busy }; delete busy[id]; return { busy }; });
  }
}

let poll: ReturnType<typeof setTimeout> | null = null;
/** Fetch the maker imagery of many firmwares in the background (the main process caps concurrency); progress is polled. */
export async function refreshMediaInBackground(ids: string[], force = false): Promise<string | null> {
  if (!ids.length) return null;
  const r = await invokeTool<{ job: MediaJobState }>('hub.media.refresh', { ids: ids.slice(0, 500), force });
  if (!r.ok) { useHubMedia.setState({ error: r.error.message }); return r.error.message; }
  useHubMedia.setState({ job: r.data.job, error: null });
  const tick = async (): Promise<void> => {
    await loadMediaList();
    if (useHubMedia.getState().job?.running) poll = setTimeout(() => void tick(), 1500);
    else poll = null;
  };
  if (!poll) poll = setTimeout(() => void tick(), 800);
  return null;
}

// ---------------------------------------------------------------------------------------------
// Components
// ---------------------------------------------------------------------------------------------

const hostOf = (u: string | null | undefined): string => { try { return u ? new URL(u).hostname : ''; } catch { return ''; } };

/** "© maker · source" credit; the source opens in the system browser. */
export function Credit({ maker, href, what }: { maker: string; href: string | null; what?: string }) {
  const open = (e: MouseEvent): void => { e.preventDefault(); e.stopPropagation(); if (href) openDocLink(href); };
  return (
    <span className="hub-credit" data-credit={maker}>
      © {maker}{href ? <> · <a href={href} onClick={open} title={`${what ? `${what}: ` : ''}open the source (${href}) in the system browser`}>{hostOf(href)}</a></> : null}
    </span>
  );
}

/** Thumbnail (hero) with the maker's logo on a card / list row / header; falls back to the given element. */
export function MediaThumb({ id, name, small, fallback }: { id: string; name: string; small?: boolean; fallback: ReactNode }) {
  const m = useMedia((s) => s.media[id]);
  const t = useMedia((s) => s.thumbs[id]);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!m || t || !m.items.length) return;
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') { void loadMediaThumbs(id); return; }
    // Only cards that are on screen load their pictures.
    const io = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) { io.disconnect(); void loadMediaThumbs(id); } }, { rootMargin: '200px' });
    io.observe(el);
    return () => io.disconnect();
  }, [id, m, t]);
  const credit = t?.heroItem ?? t?.logoItem;
  return (
    <div ref={ref} className={`hub-thumb${small ? ' hub-thumb-small' : ''}`} data-has-media={t?.hero || t?.logo ? 'true' : 'false'} style={t?.accent ? ({ '--hub-accent': t.accent } as CSSProperties) : undefined}>
      {t?.hero ? <img className="hub-thumb-hero" src={t.hero} alt={`${name} (picture © ${t.heroItem?.maker ?? 'its maker'})`} title={`${name} — picture © ${t.heroItem?.maker ?? 'its maker'} (${t.heroItem?.sourcePage ?? ''})`} />
        : t?.logo ? <img className="hub-thumb-hero hub-thumb-logo-only" src={t.logo} alt={`${name} logo © ${t.logoItem?.maker ?? 'its maker'}`} title={`${name} — logo © ${t.logoItem?.maker ?? 'its maker'} (${t.logoItem?.sourcePage ?? ''})`} />
        : fallback}
      {t?.hero && t.logo ? <img className="hub-thumb-logo" src={t.logo} alt="" aria-hidden="true" /> : null}
      {credit && !small ? <span className="hub-thumb-credit" title={`Names, logos and pictures belong to their makers: © ${credit.maker}, ${credit.sourcePage}`}>© {credit.maker}</span> : null}
    </div>
  );
}

/** Button that fetches maker imagery for the visible firmwares in the background. */
export function MediaRefreshButton({ ids, offline }: { ids: string[]; offline: boolean }) {
  const job = useMedia((s) => s.job);
  const running = !!job?.running;
  return (
    <button
      type="button" className="fm-btn" data-testid="hub-media-refresh" disabled={running || !ids.length}
      title={offline ? 'Strict offline mode is on: fetching maker imagery will be refused; cached pictures stay visible' : `Fetch the thumbnails, logos and descriptions of the ${ids.length} firmware shown from their makers' own sources (repository, README, website) in the background — robots.txt and rate limits apply`}
      onClick={() => void refreshMediaInBackground(ids)}
    >
      <ImageDown size={14} /> {running ? `Imagery ${job!.done}/${job!.total}` : 'Maker imagery'}
    </button>
  );
}

function ReadmeView({ markdown, images, maker, sourceUrl }: { markdown: string; images: Record<string, string>; maker: string; sourceUrl: string }) {
  const Readable = getDocStyle('readable')?.Component;
  const doc = useMemo(() => buildDocModel(markdown, { id: 'maker-readme', kind: 'reference', title: '' }), [markdown]);
  const resolve = useMemo(() => (src: string) => images[src] ?? images[src.replace(/^\.\//, '')] ?? null, [images]);
  if (!Readable) return null;
  return (
    <div className="hub-pp-readme" data-testid="hub-pp-readme">
      <Readable doc={doc} mode="app" resolveImage={resolve} onLink={openDocLink} />
      <Credit maker={maker} href={sourceUrl} what="The maker's README" />
    </div>
  );
}

/**
 * The maker-style product page at the top of the Workbench Overview: header in the maker's accent colour with logo,
 * name and tagline, hero picture with a gallery, the maker's own description and README; every picture and text
 * block credited. FM1box's own facts follow it in the Overview.
 */
export function ProductPage({ fw, offline, badges }: { fw: FirmwareRecord; offline: boolean; badges?: ReactNode }) {
  const m = useMedia((s) => s.media[fw.id]);
  const t = useMedia((s) => s.thumbs[fw.id]);
  const busy = useMedia((s) => !!s.busy[fw.id]);
  const error = useMedia((s) => s.error);
  const [full, setFull] = useState<{ images: Img[]; readme: { markdown: string; sourceUrl: string } | null } | null>(null);
  const [raster, setRaster] = useState<Record<string, string>>({});
  const [pick, setPick] = useState(0);
  const tried = useRef(false);
  useEffect(() => { if (!m) void loadMediaList([fw.id]); }, [fw.id, m]);
  // Opening the product page of a firmware without cached imagery fetches it once (never under strict offline).
  useEffect(() => {
    if (m || tried.current || offline || busy) return;
    tried.current = true;
    const t0 = setTimeout(() => { if (!useHubMedia.getState().media[fw.id]) void refreshMedia(fw.id); }, 300);
    return () => clearTimeout(t0);
  }, [fw.id, m, offline, busy]);
  useEffect(() => {
    if (!m) return;
    void loadMediaThumbs(fw.id);
    let live = true;
    void invokeTool<{ images: Img[]; readme: { markdown: string; sourceUrl: string } | null }>('hub.media.get', { id: fw.id }).then((r) => { if (live && r.ok) setFull({ images: r.data.images, readme: r.data.readme }); });
    return () => { live = false; };
  }, [fw.id, m?.fetchedAt]);
  // README pictures for the markdown renderer: raster data URIs only (SVG rasterised on a canvas).
  useEffect(() => {
    if (!full) return;
    let live = true;
    void (async () => {
      const out: Record<string, string> = {};
      for (const i of full.images) {
        if (!i.ref) continue;
        out[i.ref] = i.type === 'svg' ? (await shrinkImage(i.dataUrl, 640, { keepAlpha: true })).url : i.dataUrl;
      }
      if (live) setRaster(out);
    })();
    return () => { live = false; };
  }, [full]);

  const pictures = (full?.images ?? []).filter((i) => i.role !== 'logo');
  const hero = pictures[Math.min(pick, Math.max(0, pictures.length - 1))] ?? null;
  const logo = (full?.images ?? []).find((i) => i.role === 'logo') ?? null;
  const accent = t?.accent ?? chooseAccent(m?.themeColor ?? null, null);
  const head = accent ? headerColors(accent) : null;
  const tagline = m?.tagline ?? null;
  return (
    <section className="hub-pp" data-testid="hub-product-page" data-accent={head?.background ?? ''} data-has-media={m?.items.length ? 'true' : 'false'}>
      <header className="hub-pp-head" style={head ? ({ '--pp-bg': head.background, '--pp-fg': head.text } as CSSProperties) : undefined} title={head ? `Header in ${m?.maker ?? 'the maker'}'s colour ${head.background} (contrast ${head.ratio}:1${head.adjusted ? ', darkened for readability' : ''})` : undefined}>
        {logo ? <img className="hub-pp-logo" src={logo.dataUrl} alt={`${fw.name} logo © ${logo.maker}`} title={`Logo © ${logo.maker} — ${logo.sourcePage}`} /> : null}
        <div className="hub-pp-title fm-grow">
          <h2>{fw.name}</h2>
          {tagline ? <p className="hub-pp-tagline">{tagline}</p> : null}
          <div className="hub-pp-by">by {fw.author}{logo ? <> · <Credit maker={logo.maker} href={logo.sourcePage} what="Logo" /></> : null}{tagline && m?.taglineSource ? <> · <Credit maker={m.maker} href={m.taglineSource} what="Tagline" /></> : null}</div>
        </div>
        {badges}
      </header>
      {hero ? (
        <figure className="hub-pp-hero" data-testid="hub-pp-hero">
          <img src={hero.dataUrl} alt={hero.alt || `${fw.name} picture`} />
          <figcaption><Credit maker={hero.maker} href={hero.sourcePage} what="Picture" /> <span className="fm-muted">{hero.source.replace(/-/g, ' ')}</span></figcaption>
        </figure>
      ) : null}
      {pictures.length > 1 ? (
        <div className="hub-pp-gallery" role="list" aria-label="Pictures">
          {pictures.map((p, i) => (
            <button type="button" role="listitem" key={p.key} className={`hub-pp-shot${p === hero ? ' is-active' : ''}`} title={`Show this picture (© ${p.maker}, ${p.sourcePage})`} onClick={() => setPick(i)}>
              <img src={p.dataUrl} alt={p.alt || `${fw.name} picture ${i + 1}`} />
            </button>
          ))}
        </div>
      ) : null}
      {m?.viewOnMakerSite ? (
        <div className="hub-pp-maker-link fm-row" data-testid="hub-view-on-maker-site">
          <span className="fm-muted">FM1box does not fetch anything from this maker's site automatically (its robots.txt does not allow it).</span>
          <button type="button" className="fm-btn fm-btn-sm" title={`Open ${m.viewOnMakerSite} in the system browser to see the maker's own pictures`} onClick={() => openDocLink(m.viewOnMakerSite!)}><ExternalLink size={13} /> View on the maker's site</button>
        </div>
      ) : null}
      {!m?.items.length ? (
        <div className="hub-pp-empty fm-row">
          <span className="fm-muted">{busy ? 'Fetching the maker\'s pictures and description…' : m ? 'The maker publishes no picture FM1box may fetch.' : offline ? 'No maker imagery is cached yet, and strict offline mode is on.' : 'No maker imagery is cached yet.'}</span>
          {!m?.viewOnMakerSite ? <button type="button" className="fm-btn fm-btn-sm" data-testid="hub-pp-fetch" disabled={busy} title={offline ? 'Strict offline mode is on: fetching will be refused' : 'Fetch the pictures, logo and description from the maker\'s own sources (repository, README, website)'} onClick={() => void refreshMedia(fw.id, true)}><RefreshCw size={13} /> Fetch from the maker</button> : null}
          {error && !busy ? <span className="hub-warn" role="status">{error}</span> : null}
        </div>
      ) : null}
      {fw.description ? (
        <div className="hub-pp-desc">
          <p className="hub-text">{fw.description}</p>
          <Credit maker={fw.author} href={fw.links.listing ?? fw.links.source ?? fw.links.site} what="Description written by the maker for the listing" />
        </div>
      ) : null}
      {full?.readme ? <ReadmeView markdown={full.readme.markdown} images={raster} maker={m?.maker ?? fw.author} sourceUrl={full.readme.sourceUrl} /> : null}
      <p className="hub-pp-note" data-testid="hub-pp-note">{MAKER_OWNERSHIP_NOTE}</p>
    </section>
  );
}

// ---------------------------------------------------------------------------------------------
// Docs firmware-card lookup
// ---------------------------------------------------------------------------------------------

let listRequested = false;
/** Let the docs `firmware-card` style show a firmware's (or donor's) cached hero, logo and accent in the app. */
export function installDocsMediaLookup(): void {
  setFirmwareMediaLookup((nameOrId) => {
    const s = useHubMedia.getState();
    if (!listRequested) { listRequested = true; void loadMediaList(); }
    const want = nameOrId.trim().toLowerCase();
    const m = Object.values(s.media).find((x) => x.id.toLowerCase() === want || x.name.toLowerCase() === want);
    if (!m) return null;
    const t = s.thumbs[m.id];
    if (!t) void loadMediaThumbs(m.id);
    const src = t?.heroItem ?? t?.logoItem ?? m.items[0] ?? null;
    const raster = (u: string | null | undefined) => (u && /^data:image\/(png|jpeg|gif|webp);base64,/.test(u) ? u : null);
    return { id: m.id, name: m.name, maker: m.maker, hero: raster(t?.hero), logo: raster(t?.logo), accent: t?.accent ? headerColors(t.accent).background : null, sourceUrl: src?.sourcePage ?? null, credit: mediaCredit(m.maker, src?.sourcePage ?? null) };
  });
}

/** Styles of the maker imagery (no remote resources: pictures are data URLs). */
export const mediaCss = `
.hub-thumb { position: relative; width: 100%; aspect-ratio: 16 / 9; border-radius: var(--fm-radius-sm); overflow: hidden; background: var(--hub-accent, var(--fm-panel-3)); flex: none; }
.hub-thumb > .hub-shot { width: 100%; height: 100%; border-radius: 0; }
.hub-thumb-small { width: 44px; height: 44px; aspect-ratio: auto; }
.hub-thumb-hero { width: 100%; height: 100%; object-fit: cover; display: block; }
.hub-thumb-logo-only { object-fit: contain; padding: 12%; box-sizing: border-box; background: var(--fm-panel-2); }
.hub-thumb-logo { position: absolute; left: 6px; bottom: 6px; width: 28%; max-width: 44px; aspect-ratio: 1; object-fit: contain; border-radius: 6px; background: rgba(255,255,255,.88); padding: 3px; box-shadow: 0 1px 3px rgba(0,0,0,.35); }
.hub-thumb-small .hub-thumb-logo { width: 48%; left: 1px; bottom: 1px; padding: 1px; border-radius: 3px; }
.hub-thumb-credit { position: absolute; right: 4px; bottom: 4px; font-size: 9.5px; line-height: 1.2; padding: 1px 5px; border-radius: 3px; background: rgba(0,0,0,.55); color: #fff; max-width: 70%; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.hub-credit { font-size: 11px; color: var(--fm-muted); }
.hub-credit a { color: inherit; text-decoration: underline; text-decoration-style: dotted; cursor: pointer; }
.hub-pp { display: flex; flex-direction: column; gap: 12px; margin-bottom: 18px; }
.hub-pp-head { display: flex; align-items: center; gap: 16px; padding: 18px 20px; border-radius: var(--fm-radius); background: var(--pp-bg, var(--fm-panel-2)); color: var(--pp-fg, var(--fm-text)); }
.hub-pp-head .hub-credit { color: inherit; opacity: .85; }
.hub-pp-head .hub-badges { background: rgba(255,255,255,.94); padding: 4px 6px; border-radius: 8px; flex: 0 1 auto; max-width: 45%; }
.hub-pp-logo { width: 72px; height: 72px; object-fit: contain; border-radius: 12px; background: rgba(255,255,255,.92); padding: 6px; flex: none; }
.hub-pp-title h2 { margin: 0; font-size: 26px; line-height: 1.15; letter-spacing: -.01em; }
.hub-pp-tagline { margin: 4px 0 6px; font-size: 15px; opacity: .95; }
.hub-pp-by { font-size: 12px; opacity: .9; }
.hub-pp-hero { margin: 0; border-radius: var(--fm-radius); overflow: hidden; background: var(--fm-panel-3); }
.hub-pp-hero img { display: block; width: 100%; max-height: 360px; object-fit: contain; background: #000; }
.hub-pp-hero figcaption { padding: 4px 8px; }
.hub-pp-gallery { display: flex; gap: 8px; overflow-x: auto; padding-bottom: 2px; }
.hub-pp-shot { flex: none; width: 112px; height: 64px; padding: 0; border: 2px solid transparent; border-radius: 6px; overflow: hidden; background: var(--fm-panel-3); cursor: pointer; }
.hub-pp-shot.is-active { border-color: var(--pp-bg, var(--fm-accent)); }
.hub-pp-shot img { width: 100%; height: 100%; object-fit: cover; }
.hub-pp-empty, .hub-pp-maker-link { gap: 10px; align-items: center; flex-wrap: wrap; }
.hub-pp-desc .hub-text { margin: 0 0 2px; }
.hub-pp-readme { border: 1px solid var(--fm-border); border-radius: var(--fm-radius); overflow: hidden; max-height: 520px; overflow-y: auto; }
.hub-pp-readme .fmd-readable { padding: 18px 22px 12px; min-height: 0; font-size: 15px; }
.hub-pp-readme > .hub-credit { display: block; padding: 4px 10px 8px; }
.hub-pp-note { font-size: 11px; color: var(--fm-muted); margin: 0; }
.hub-facts-title { font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: .08em; color: var(--fm-muted); margin: 6px 0 2px; }
`;

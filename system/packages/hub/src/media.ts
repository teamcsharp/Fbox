/**
 * Maker imagery (pure: no node:, no DOM). The rules FM1box follows when it shows a maker's pictures, logo, tagline
 * and description to identify a firmware, and the parsers it needs for that:
 *
 *   - where a picture may come from: the maker's own sources only (catalogue picture in the maker's repository, README
 *     images hosted by the maker, the repository's custom social preview, release assets, the maker's own website);
 *     never The Firmware Hub's /fw/ or /src/ mirrors, never a host in DENIED_HOSTS (a "view on the maker's site" link
 *     is shown instead), and only where the host's robots.txt allows it (RFC 9309);
 *   - what a picture may be: PNG, JPEG, GIF, WebP or SVG recognised by its bytes, within the size and pixel caps; SVG
 *     is reduced to static shapes (no script, no event handler, no external reference, no foreignObject);
 *   - the maker's accent colour: the dominant saturated colour of the logo or hero, contrast-checked for the header.
 *
 * Names, logos and pictures belong to their makers; FM1box shows them only to identify the firmware and never ships
 * them (customer copies, installers and project exports contain none of it — every installation fetches its own).
 */
import { DENIED_HOSTS, forbiddenUrlReason } from './catalog';

// ---------------------------------------------------------------------------------------------
// Model
// ---------------------------------------------------------------------------------------------

/** What a picture is used for on the product page. */
export type MediaRole = 'hero' | 'logo' | 'gallery' | 'social';
/** Where FM1box found a picture (all of them are the maker's own sources). */
export type MediaSource = 'catalog-picture' | 'fm1-editor-listing' | 'readme' | 'social-preview' | 'release-asset' | 'maker-site' | 'github-avatar';
/** Image formats FM1box shows (recognised by content, never by extension). */
export type ImageType = 'png' | 'jpeg' | 'gif' | 'webp' | 'svg';

/** MIME type served for each recognised image format. */
export const IMAGE_MIME: Readonly<Record<ImageType, string>> = { png: 'image/png', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml' };

/** One cached picture. */
export interface MediaItem {
  /** SHA-256 of the source URL: the cache key. */
  key: string;
  /** The URL the picture was requested from (the maker's). */
  url: string;
  role: MediaRole;
  source: MediaSource;
  /** Page to link the credit to (the README, repository, release or site the picture was found on). */
  sourcePage: string;
  /** Original reference in the README (relative path) when it came from there; lets the README render its own pictures. */
  ref: string | null;
  alt: string;
  type: ImageType;
  mime: string;
  bytes: number;
  width: number | null;
  height: number | null;
  sha256: string;
  fetchedAt: string;
  /** Who owns the picture. */
  maker: string;
  /** Ownership / licence note shown with the picture. */
  note: string;
}

/** A URL FM1box decided not to fetch, with the reason. */
export interface MediaRefusal { url: string; reason: string }

/** Everything cached for one firmware. */
export interface FirmwareMedia {
  id: string;
  name: string;
  maker: string;
  fetchedAt: string;
  items: MediaItem[];
  /** One line from the maker (site description or the README's first paragraph). */
  tagline: string | null;
  taglineSource: string | null;
  /** `<meta name="theme-color">` of the maker's site: their own brand colour. */
  themeColor: string | null;
  /** The maker's README (markdown, cleaned for the safe renderer), stored in the media cache. */
  readme: { key: string; sourceUrl: string; bytes: number } | null;
  refused: MediaRefusal[];
  /** Notes on what was looked at and skipped (e.g. GitHub's generated card is not maker artwork). */
  notes: string[];
  /** When the maker's site is on a host FM1box does not fetch from: link to show instead of pictures. */
  viewOnMakerSite: string | null;
}

/** Caps for everything fetched for imagery. */
export const MEDIA_LIMITS = {
  /** Per picture. */
  maxImageBytes: 2 * 1024 * 1024,
  /** Decoded size cap (decompression bombs). */
  maxPixels: 40_000_000,
  maxPageBytes: 1_500_000,
  maxReadmeBytes: 512 * 1024,
  maxRobotsBytes: 128 * 1024,
  maxSvgBytes: 512 * 1024,
  maxImagesPerFirmware: 10,
} as const;

/** Credit line shown with a picture or text block. */
export function mediaCredit(maker: string, sourcePage: string | null): string {
  let host = '';
  try { host = sourcePage ? new URL(sourcePage).hostname : ''; } catch { host = ''; }
  return `© ${maker || 'its maker'}${host ? ` · ${host}` : ''}`;
}

/** The ownership note FM1box shows next to maker imagery and text. */
export const MAKER_OWNERSHIP_NOTE = 'Names, logos, pictures and descriptions belong to their makers. FM1box shows them only to identify the firmware; they are fetched by each installation from the maker\'s own sources and are never included in customer copies, installers or project exports.';

// ---------------------------------------------------------------------------------------------
// Host rules
// ---------------------------------------------------------------------------------------------

/** True when the URL is on a host in DENIED_HOSTS (or a subdomain). */
export function isDeniedHost(url: string, deny: Readonly<Record<string, string>> = DENIED_HOSTS): boolean {
  try {
    const h = new URL(url).hostname.toLowerCase();
    return Object.keys(deny).some((d) => h === d || h.endsWith('.' + d));
  } catch { return false; }
}

/**
 * Why a picture / page URL must not be requested for imagery, or null. Adds to forbiddenUrlReason (hub mirrors,
 * denied hosts, non-http schemes): credentials in the URL, and any page of The Firmware Hub (its catalogue is not a picture).
 */
export function mediaUrlRefusal(url: string, deny: Readonly<Record<string, string>> = DENIED_HOSTS): string | null {
  const base = forbiddenUrlReason(url, deny);
  if (base) return base;
  const u = new URL(url);
  if (u.username || u.password) return 'URLs with credentials are not fetched';
  const h = u.hostname.toLowerCase();
  if (h === 'thefirmwarehub.com' || h.endsWith('.thefirmwarehub.com')) return 'The Firmware Hub\'s pictures are not fetched: only its catalog.json is read; pictures come from the makers.';
  return null;
}

/** github.com/<o>/<r>/(blob|raw)/<ref>/<path> (and `?raw=true`) -> the same file on raw.githubusercontent.com. */
export function githubFileToRaw(url: string): string {
  const m = /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/(?:blob|raw)\/([^?#]+?)(?:\?[^#]*)?(?:#.*)?$/.exec(url);
  return m ? `https://raw.githubusercontent.com/${m[1]}/${m[2]}/${m[3]}` : url;
}

const BADGE_HOST = /(^|\.)(shields\.io|badgen\.net|badge\.fury\.io|travis-ci\.(org|com)|circleci\.com|codecov\.io|coveralls\.io|ko-fi\.com|buymeacoffee\.com|paypal(objects)?\.com|liberapay\.com|patreon\.com|githubusercontent\.com\/[^/]+\/[^/]+\/workflows)$/i;
/** True for status badges, donation buttons and similar (not maker artwork). */
export function isBadge(url: string, alt = ''): boolean {
  try {
    const u = new URL(url);
    if (BADGE_HOST.test(u.hostname)) return true;
    if (/\/actions\/workflows\/|\/workflows\/[^/]+\/badge\.svg|\/badge(\.svg)?$|badges?\//i.test(u.pathname)) return true;
  } catch { /* relative */ }
  return /\bbadge\b|^(build|ci|license|licence|stars?|downloads?|version|release|donate)\b/i.test(alt.trim());
}

/** The hosts that count as the maker's own for pictures referenced from a README or site. */
export interface MakerHosts { owner: string | null; repo: string | null; siteHosts: string[] }

/** True when a picture URL is hosted by the maker (their repository, their GitHub uploads, their Pages site or website). */
export function isMakerHosted(url: string, m: MakerHosts): boolean {
  let u: URL;
  try { u = new URL(url); } catch { return false; }
  const h = u.hostname.toLowerCase();
  const owner = m.owner?.toLowerCase() ?? null;
  if (h === 'raw.githubusercontent.com') return !!owner && u.pathname.toLowerCase().startsWith(`/${owner}/`);
  if (h === 'user-images.githubusercontent.com' || h === 'private-user-images.githubusercontent.com' || h === 'repository-images.githubusercontent.com') return !!owner;
  if (h === 'github.com') return /^\/user-attachments\/assets\//.test(u.pathname) || (!!owner && u.pathname.toLowerCase().startsWith(`/${owner}/`) && /\/releases\/download\//.test(u.pathname));
  if (owner && h === `${owner}.github.io`) return true;
  return m.siteHosts.some((s) => h === s || h.endsWith('.' + s));
}

// ---------------------------------------------------------------------------------------------
// robots.txt (RFC 9309)
// ---------------------------------------------------------------------------------------------

/** One Allow / Disallow line of a robots.txt group. */
export interface RobotsRule { allow: boolean; path: string }
/** User-agent lines sharing one set of rules. */
export interface RobotsGroup { agents: string[]; rules: RobotsRule[]; crawlDelay: number | null }
/** A parsed robots.txt (and its Content-Signal line, recorded for the notes). */
export interface Robots { groups: RobotsGroup[]; contentSignal: string | null }

/** Parse robots.txt text into groups (consecutive user-agent lines share one group). */
export function parseRobots(text: string): Robots {
  const groups: RobotsGroup[] = [];
  let cur: RobotsGroup | null = null;
  let lastWasAgent = false;
  let contentSignal: string | null = null;
  for (const raw of String(text).split(/\r\n|\r|\n/)) {
    const line = raw.replace(/#.*$/, '').trim();
    if (!line) continue;
    const m = /^([A-Za-z-]+)\s*:\s*(.*)$/.exec(line);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const value = m[2].trim();
    if (key === 'user-agent') {
      if (!cur || !lastWasAgent) { cur = { agents: [], rules: [], crawlDelay: null }; groups.push(cur); }
      cur.agents.push(value.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (key === 'content-signal') { contentSignal = contentSignal ? `${contentSignal}; ${value}` : value; continue; }
    if (!cur) continue;
    if (key === 'allow' || key === 'disallow') {
      // An empty Disallow allows everything; an empty Allow means nothing.
      if (value) cur.rules.push({ allow: key === 'allow', path: value });
    } else if (key === 'crawl-delay') {
      const n = Number(value);
      if (Number.isFinite(n) && n >= 0) cur.crawlDelay = n;
    }
  }
  return { groups, contentSignal };
}

function ruleMatches(pattern: string, path: string): boolean {
  const anchored = pattern.endsWith('$');
  const body = anchored ? pattern.slice(0, -1) : pattern;
  const re = body.split('*').map((p) => p.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*');
  return new RegExp(`^${re}${anchored ? '$' : ''}`).test(path);
}

/**
 * Whether `pathAndQuery` may be fetched by `agent` (its product token, e.g. "FM1box"). The most specific group wins
 * (a group naming the token, else `*`); within it the longest matching rule wins and Allow wins a tie.
 */
export function robotsAllows(robots: Robots, agent: string, pathAndQuery: string): { allowed: boolean; rule: string | null; crawlDelay: number | null } {
  const token = agent.toLowerCase();
  const named = robots.groups.filter((g) => g.agents.some((a) => a !== '*' && token.includes(a)));
  const groups = named.length ? named : robots.groups.filter((g) => g.agents.includes('*'));
  if (!groups.length) return { allowed: true, rule: null, crawlDelay: null };
  const rules = groups.flatMap((g) => g.rules);
  const crawlDelay = groups.map((g) => g.crawlDelay).find((d) => d !== null) ?? null;
  let path = pathAndQuery || '/';
  try { path = decodeURI(path); } catch { /* keep as is */ }
  let best: RobotsRule | null = null;
  for (const r of rules) {
    if (!ruleMatches(r.path, path)) continue;
    if (!best || r.path.length > best.path.length || (r.path.length === best.path.length && r.allow && !best.allow)) best = r;
  }
  return { allowed: best ? best.allow : true, rule: best ? `${best.allow ? 'Allow' : 'Disallow'}: ${best.path}` : null, crawlDelay };
}

/**
 * What a robots.txt answer means (RFC 9309 §2.3.1): 2xx with text = its rules; 2xx with something that is not text,
 * or any 4xx = no restrictions; 5xx or a network failure = the host is unreachable, so nothing may be fetched.
 */
export function robotsFromResponse(status: number | null, body: Uint8Array | null): Robots | 'unreachable' {
  if (status === null || status >= 500) return 'unreachable';
  if (status >= 400) return { groups: [], contentSignal: null };
  if (status >= 200 && status < 300 && body) {
    const n = Math.min(body.length, 4096);
    let odd = 0;
    for (let i = 0; i < n; i++) { const c = body[i]; if (c === 0 || (c < 9) || (c > 13 && c < 32)) odd++; }
    if (n && odd / n > 0.02) return { groups: [], contentSignal: null };
    const text = new TextDecoder('utf-8', { fatal: false }).decode(body);
    if (/^\s*<(!doctype|html)/i.test(text)) return { groups: [], contentSignal: null };
    return parseRobots(text);
  }
  return { groups: [], contentSignal: null };
}

// ---------------------------------------------------------------------------------------------
// Content sniffing and image sizes
// ---------------------------------------------------------------------------------------------

const starts = (b: Uint8Array, sig: number[], at = 0): boolean => sig.every((v, i) => b[at + i] === v);

/** Recognise a supported image by its bytes (never by extension or Content-Type). SVG must be text whose root element is <svg>. */
export function sniffImage(bytes: Uint8Array): ImageType | null {
  if (starts(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'png';
  if (starts(bytes, [0xff, 0xd8, 0xff])) return 'jpeg';
  if (starts(bytes, [0x47, 0x49, 0x46, 0x38]) && (bytes[4] === 0x37 || bytes[4] === 0x39) && bytes[5] === 0x61) return 'gif';
  if (starts(bytes, [0x52, 0x49, 0x46, 0x46]) && starts(bytes, [0x57, 0x45, 0x42, 0x50], 8)) return 'webp';
  if (bytes.length > 0 && bytes.length <= MEDIA_LIMITS.maxSvgBytes) {
    const head = new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(0, Math.min(bytes.length, 4096)));
    if (head.includes('\u0000')) return null;
    const rest = head.replace(/^﻿/, '').replace(/^(\s|<\?xml[\s\S]*?\?>|<!--[\s\S]*?-->|<!DOCTYPE[^>[]*(\[[\s\S]*?\])?\s*>)*/i, '');
    if (/^<svg[\s>]/i.test(rest)) return 'svg';
  }
  return null;
}

/** Pixel size from the header of a PNG / GIF / JPEG / WebP, or null when it cannot be read. */
export function imageSize(bytes: Uint8Array, type: ImageType): { width: number; height: number } | null {
  const be16 = (o: number) => (bytes[o] << 8) | bytes[o + 1];
  const le16 = (o: number) => bytes[o] | (bytes[o + 1] << 8);
  const be32 = (o: number) => ((bytes[o] << 24) >>> 0) + (bytes[o + 1] << 16) + (bytes[o + 2] << 8) + bytes[o + 3];
  try {
    if (type === 'png' && bytes.length >= 24) return { width: be32(16), height: be32(20) };
    if (type === 'gif' && bytes.length >= 10) return { width: le16(6), height: le16(8) };
    if (type === 'webp' && bytes.length >= 30) {
      const fourcc = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]);
      if (fourcc === 'VP8 ') return { width: le16(26) & 0x3fff, height: le16(28) & 0x3fff };
      if (fourcc === 'VP8L') { const b = bytes.subarray(21, 25); return { width: 1 + (((b[1] & 0x3f) << 8) | b[0]), height: 1 + (((b[3] & 0xf) << 10) | (b[2] << 2) | ((b[1] & 0xc0) >> 6)) }; }
      if (fourcc === 'VP8X') return { width: 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16)), height: 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16)) };
      return null;
    }
    if (type === 'jpeg') {
      let o = 2;
      while (o + 9 < bytes.length) {
        if (bytes[o] !== 0xff) { o++; continue; }
        const marker = bytes[o + 1];
        if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { o += 2; continue; }
        const len = be16(o + 2);
        if ((marker >= 0xc0 && marker <= 0xcf) && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return { width: be16(o + 7), height: be16(o + 5) };
        o += 2 + len;
      }
      return null;
    }
  } catch { return null; }
  return null;
}

// ---------------------------------------------------------------------------------------------
// SVG sanitizing: static shapes only
// ---------------------------------------------------------------------------------------------

const SVG_ELEMENTS = new Set([
  'svg', 'g', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'defs', 'lineargradient', 'radialgradient', 'stop',
  'clippath', 'mask', 'pattern', 'symbol', 'use', 'title', 'desc', 'text', 'tspan', 'filter', 'fegaussianblur', 'feoffset', 'feblend',
  'fecolormatrix', 'feflood', 'fecomposite', 'femerge', 'femergenode', 'femorphology', 'fedropshadow',
]);
const SVG_ATTRS = new Set([
  'id', 'class', 'viewbox', 'width', 'height', 'x', 'y', 'x1', 'x2', 'y1', 'y2', 'cx', 'cy', 'r', 'rx', 'ry', 'd', 'points', 'transform',
  'fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit',
  'stroke-dasharray', 'stroke-dashoffset', 'opacity', 'clip-path', 'clip-rule', 'mask', 'offset', 'stop-color', 'stop-opacity',
  'gradientunits', 'gradienttransform', 'spreadmethod', 'fx', 'fy', 'fr', 'patternunits', 'patterncontentunits', 'patterntransform',
  'preserveaspectratio', 'xmlns', 'xmlns:xlink', 'version', 'href', 'xlink:href', 'font-family', 'font-size', 'font-weight', 'font-style',
  'text-anchor', 'dominant-baseline', 'letter-spacing', 'dx', 'dy', 'style', 'display', 'visibility', 'color', 'vector-effect',
  'shape-rendering', 'paint-order', 'filter', 'stddeviation', 'in', 'in2', 'result', 'mode', 'values', 'type', 'operator', 'flood-color',
  'flood-opacity', 'k1', 'k2', 'k3', 'k4', 'radius', 'clippathunits', 'maskunits', 'maskcontentunits', 'filterunits', 'primitiveunits',
  'xml:space', 'role', 'aria-label', 'aria-hidden', 'focusable',
]);
/** Elements dropped together with everything inside them. */
const SVG_DROP_SUBTREE = new Set(['script', 'style', 'foreignobject', 'iframe', 'object', 'embed', 'image', 'a', 'animate', 'animatemotion', 'animatetransform', 'set', 'audio', 'video', 'canvas', 'handler', 'listener', 'feimage', 'cursor', 'font', 'font-face', 'metadata']);

const escAttr = (s: string): string => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escText = (s: string): string => s.replace(/&(?!(amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);)/gi, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function safeSvgValue(name: string, value: string): string | null {
  const v = value.replace(/[\u0000-\u001f]/g, '').trim();
  if (/javascript:|vbscript:|data:|expression\s*\(|@import|behavior\s*:|-moz-binding/i.test(v)) return null;
  if (name === 'href' || name === 'xlink:href') return /^#[A-Za-z_][\w.-]*$/.test(v) ? v : null;
  // url(...) may only point inside the document (gradients, clip paths, masks, filters).
  for (const m of v.matchAll(/url\(\s*(['"]?)(.*?)\1\s*\)/gi)) if (!/^#[A-Za-z_][\w.-]*$/.test(m[2])) return null;
  return v;
}

/**
 * Reduce an SVG to static shapes: only shape / gradient / text elements and presentation attributes survive; scripts,
 * styles sheets, event handlers, links, embedded images, animation, foreignObject, external references, DOCTYPE and
 * entity declarations are removed. Returns null when no `<svg>` root survives or the input is too large.
 */
export function sanitizeSvg(input: string): string | null {
  if (typeof input !== 'string' || input.length > MEDIA_LIMITS.maxSvgBytes) return null;
  const src = input.replace(/^﻿/, '').replace(/<!--[\s\S]*?-->/g, '').replace(/<\?[\s\S]*?\?>/g, '').replace(/<!DOCTYPE[^>[]*(\[[\s\S]*?\])?\s*>/gi, '').replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '');
  const out: string[] = [];
  const stack: Array<{ name: string; kept: boolean }> = [];
  let dropDepth = 0;
  let sawRoot = false;
  const tagRe = /<\s*(\/)?\s*([A-Za-z][\w:.-]*)((?:\s+[^\s=/>]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?)*)\s*(\/)?\s*>|([^<]+)|(<)/g;
  for (let m = tagRe.exec(src); m; m = tagRe.exec(src)) {
    if (m[5] !== undefined || m[6] !== undefined) {
      if (dropDepth === 0 && stack.length && stack[stack.length - 1].kept && m[5]) out.push(escText(m[5]));
      continue;
    }
    const closing = !!m[1];
    const raw = m[2];
    const name = raw.toLowerCase().replace(/^svg:/, '');
    const selfClose = !!m[4];
    if (closing) {
      const top = stack.pop();
      if (!top) continue;
      if (dropDepth > 0) { dropDepth--; continue; }
      if (top.kept) out.push(`</${top.name}>`);
      continue;
    }
    const keep = dropDepth === 0 && SVG_ELEMENTS.has(name) && !SVG_DROP_SUBTREE.has(name) && (name === 'svg' || sawRoot);
    if (!keep) {
      if (!selfClose) { stack.push({ name, kept: false }); dropDepth++; }
      continue;
    }
    if (name === 'svg') sawRoot = true;
    const attrs: string[] = [];
    const attrRe = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
    for (let a = attrRe.exec(m[3] ?? ''); a; a = attrRe.exec(m[3] ?? '')) {
      const an = a[1].toLowerCase();
      if (an.startsWith('on') || !SVG_ATTRS.has(an)) continue;
      const value = safeSvgValue(an, (a[2] ?? a[3] ?? a[4] ?? '').replace(/&#(x[0-9a-f]+|\d+);/gi, (_, n: string) => String.fromCharCode(n[0] === 'x' || n[0] === 'X' ? parseInt(n.slice(1), 16) : Number(n))));
      if (value === null) continue;
      attrs.push(` ${a[1]}="${escAttr(value)}"`);
    }
    const tag = { lineargradient: 'linearGradient', radialgradient: 'radialGradient', clippath: 'clipPath', fegaussianblur: 'feGaussianBlur', feoffset: 'feOffset', feblend: 'feBlend', fecolormatrix: 'feColorMatrix', feflood: 'feFlood', fecomposite: 'feComposite', femerge: 'feMerge', femergenode: 'feMergeNode', femorphology: 'feMorphology', fedropshadow: 'feDropShadow' }[name] ?? name;
    if (name === 'svg' && !attrs.some((x) => x.startsWith(' xmlns='))) attrs.unshift(' xmlns="http://www.w3.org/2000/svg"');
    out.push(`<${tag}${attrs.join('')}${selfClose ? '/' : ''}>`);
    if (!selfClose) stack.push({ name: tag, kept: true });
  }
  while (stack.length) { const t = stack.pop()!; if (t.kept && dropDepth === 0) out.push(`</${t.name}>`); else if (dropDepth > 0) dropDepth--; }
  const svg = out.join('');
  return sawRoot && /^<svg[\s>]/.test(svg) ? svg : null;
}

// ---------------------------------------------------------------------------------------------
// Pages and READMEs
// ---------------------------------------------------------------------------------------------

function attrOf(tag: string, name: string): string | null {
  const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i').exec(tag);
  if (!m) return null;
  return decodeHtml(m[1] ?? m[2] ?? m[3] ?? '');
}
function decodeHtml(s: string): string {
  return s.replace(/&(amp|lt|gt|quot|#39|apos|#(\d+)|#x([0-9a-f]+));/gi, (all, n: string, d?: string, h?: string) => {
    if (d) return String.fromCharCode(Number(d));
    if (h) return String.fromCharCode(parseInt(h, 16));
    return ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", apos: "'" } as Record<string, string>)[n.toLowerCase()] ?? all;
  });
}
function absUrl(href: string | null, base: string): string | null {
  if (!href) return null;
  try {
    const u = new URL(href.trim(), base);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null;
  } catch { return null; }
}

/** What a maker's web page says about itself: its social picture, logos / icons, brand colour and one-line description. */
export interface PageMeta {
  ogImage: string | null;
  logos: string[];
  themeColor: string | null;
  description: string | null;
  siteName: string | null;
}

/** Read og:image / twitter:image, logos (apple-touch-icon, SVG / PNG icons, `<img>` named logo), theme-color and description. */
export function extractPageMeta(html: string, baseUrl: string): PageMeta {
  const head = String(html).slice(0, MEDIA_LIMITS.maxPageBytes).replace(/<!--[\s\S]*?-->/g, '').replace(/<script\b[\s\S]*?<\/script\s*>/gi, '');
  let base = baseUrl;
  const b = /<base\b[^>]*>/i.exec(head);
  if (b) base = absUrl(attrOf(b[0], 'href'), baseUrl) ?? baseUrl;
  const metas = [...head.matchAll(/<meta\b[^>]*>/gi)].map((m) => m[0]);
  const meta = (key: string): string | null => {
    for (const t of metas) {
      const k = (attrOf(t, 'property') ?? attrOf(t, 'name') ?? '').toLowerCase();
      if (k === key) { const c = attrOf(t, 'content'); if (c && c.trim()) return c.trim(); }
    }
    return null;
  };
  const ogImage = absUrl(meta('og:image:secure_url') ?? meta('og:image') ?? meta('og:image:url') ?? meta('twitter:image') ?? meta('twitter:image:src'), base);
  const logos: Array<{ url: string; score: number }> = [];
  for (const m of head.matchAll(/<link\b[^>]*>/gi)) {
    const rel = (attrOf(m[0], 'rel') ?? '').toLowerCase();
    if (!/\b(icon|apple-touch-icon|logo|mask-icon)\b/.test(rel)) continue;
    const url = absUrl(attrOf(m[0], 'href'), base);
    if (!url || /\.ico(\?|$)/i.test(url)) continue;
    const size = Number(/(\d+)x\d+/.exec(attrOf(m[0], 'sizes') ?? '')?.[1] ?? 0);
    const svg = /\.svg(\?|$)/i.test(url) || /svg/.test(attrOf(m[0], 'type') ?? '');
    logos.push({ url, score: (rel.includes('apple-touch-icon') ? 180 : 0) + size + (svg ? 400 : 0) + (rel.includes('logo') ? 500 : 0) });
  }
  for (const m of head.matchAll(/<img\b[^>]*>/gi)) {
    const t = m[0];
    const hint = `${attrOf(t, 'class') ?? ''} ${attrOf(t, 'id') ?? ''} ${attrOf(t, 'alt') ?? ''} ${attrOf(t, 'src') ?? ''}`;
    if (!/logo/i.test(hint)) continue;
    const url = absUrl(attrOf(t, 'src'), base);
    if (url && !url.startsWith('data:')) logos.push({ url, score: 600 });
  }
  logos.sort((a, b2) => b2.score - a.score);
  const theme = meta('theme-color') ?? meta('msapplication-tilecolor');
  const description = meta('og:description') ?? meta('description') ?? meta('twitter:description');
  return {
    ogImage,
    logos: [...new Set(logos.map((l) => l.url))].slice(0, 3),
    themeColor: theme && parseCssColor(theme) ? theme.trim() : null,
    description: description ? description.replace(/\s+/g, ' ').slice(0, 300) : null,
    siteName: meta('og:site_name'),
  };
}

/** A picture referenced from a README. */
export interface ReadmeImage { url: string; ref: string; alt: string; logo: boolean; badge: boolean }

/** Pictures referenced from a README (markdown and inline HTML), resolved against the file's raw location. */
export function readmeImages(markdown: string, rawBase: string): ReadmeImage[] {
  const text = String(markdown).replace(/```[\s\S]*?```/g, '').replace(/<!--[\s\S]*?-->/g, '');
  const out: ReadmeImage[] = [];
  const push = (ref: string, alt: string): void => {
    const r = ref.trim().replace(/^<|>$/g, '');
    if (!r || r.startsWith('data:') || r.startsWith('#')) return;
    const abs = absUrl(r, rawBase);
    if (!abs) return;
    const url = githubFileToRaw(abs);
    if (out.some((x) => x.url === url)) return;
    const badge = isBadge(url, alt);
    out.push({ url, ref: r, alt, logo: !badge && /logo|icon|wordmark|brand/i.test(`${alt} ${r}`), badge });
  };
  for (const m of text.matchAll(/!\[([^\]]*)\]\(\s*(<[^>]+>|[^)\s]+)(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/g)) push(m[2], m[1]);
  for (const m of text.matchAll(/<img\b[^>]*>/gi)) { const src = attrOf(m[0], 'src'); if (src) push(src, attrOf(m[0], 'alt') ?? ''); }
  const refs = new Map<string, string>();
  for (const m of text.matchAll(/^\s*\[([^\]]+)\]:\s*(\S+)/gm)) refs.set(m[1].toLowerCase(), m[2]);
  for (const m of text.matchAll(/!\[([^\]]*)\]\[([^\]]*)\]/g)) { const r = refs.get((m[2] || m[1]).toLowerCase()); if (r) push(r, m[1]); }
  return out;
}

/**
 * A README made fit for the safe markdown renderer of @fm1box/docs: `<img>` becomes a markdown image, badges and
 * other HTML tags are removed (their text stays), so the maker's text reads as text and never as markup.
 */
export function readmeForDisplay(markdown: string): string {
  let s = String(markdown).replace(/\r\n?/g, '\n').replace(/<!--[\s\S]*?-->/g, '');
  const fences: string[] = [];
  s = s.replace(/```[\s\S]*?```/g, (f) => { fences.push(f); return `\u0000F${fences.length - 1}\u0000`; });
  s = s.replace(/<img\b[^>]*>/gi, (t) => {
    const src = attrOf(t, 'src');
    const alt = (attrOf(t, 'alt') ?? '').replace(/[[\]]/g, '');
    return src && !isBadge(src, alt) ? `\n\n![${alt}](${src.replace(/[()\s]/g, encodeURIComponent)})\n\n` : '';
  });
  s = s.replace(/<a\b[^>]*>\s*<\/a>/gi, '').replace(/<\/?(?:p|div|span|a|center|picture|source|br|sup|sub|details|summary|table|tr|td|th|tbody|thead|h[1-6]|b|i|em|strong|kbd|code)\b[^>]*>/gi, (t) => (/^<\/?(p|div|br|h[1-6]|details|summary|table|tr)\b/i.test(t) ? '\n' : ''));
  // linked badges: [![alt](badge)](link) and bare badges
  s = s.replace(/\[!\[([^\]]*)\]\(([^)\s]+)[^)]*\)\]\([^)]*\)/g, (all, alt: string, src: string) => (isBadge(src, alt) ? '' : all));
  s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)[^)]*\)/g, (all, alt: string, src: string) => (isBadge(src, alt) ? '' : all));
  s = s.replace(/\u0000F(\d+)\u0000/g, (_, i: string) => fences[Number(i)]);
  return s.replace(/\n{3,}/g, '\n\n').trim().slice(0, MEDIA_LIMITS.maxReadmeBytes);
}

/** The README's first real paragraph as one plain line (the maker's own tagline), or null. */
export function readmeTagline(markdown: string): string | null {
  const body = readmeForDisplay(markdown).replace(/```[\s\S]*?```/g, '');
  for (const para of body.split(/\n\s*\n/)) {
    const p = para.trim();
    if (p.startsWith('>')) {
      if (/^>\s*\[!/.test(p)) continue; // GitHub alert boxes ("> [!NOTE]") are not taglines
      const q = plainLine(p.replace(/^>\s?/gm, ''));
      if (q.length >= 20) return q;
      continue;
    }
    if (!p || /^(#|!\[|\||-{3,}|\*{3,}|<)/.test(p) || /^[-*+]\s/.test(p) || /^\d+\.\s/.test(p)) continue;
    // Install hints and admonitions are not taglines.
    if (/^\W*(tl;?dr|note|warning|important|caution|tip)\b/i.test(p)) continue;
    const line = plainLine(p);
    if (line.length >= 20) return line;
  }
  return null;
}
function plainLine(s: string): string {
  const t = s.replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*_`~]+/g, '').replace(/\s+/g, ' ').trim();
  return t.length > 220 ? `${t.slice(0, 217).replace(/\s+\S*$/, '')}…` : t;
}

// ---------------------------------------------------------------------------------------------
// Colour: dominant accent, contrast
// ---------------------------------------------------------------------------------------------

/** An sRGB colour, 0..255 per channel. */
export type Rgb = [number, number, number];

/** Parse #rgb, #rrggbb, rgb()/rgba() and a few colour names; null otherwise. */
export function parseCssColor(input: string): Rgb | null {
  const s = String(input).trim().toLowerCase();
  let m = /^#([0-9a-f]{3})$/.exec(s);
  if (m) return [0, 1, 2].map((i) => parseInt(m![1][i] + m![1][i], 16)) as Rgb;
  m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/.exec(s);
  if (m) return [0, 2, 4].map((i) => parseInt(m![1].slice(i, i + 2), 16)) as Rgb;
  m = /^rgba?\(\s*(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})/.exec(s);
  if (m) return [Number(m[1]), Number(m[2]), Number(m[3])].map((v) => Math.min(255, v)) as Rgb;
  const named: Record<string, Rgb> = { black: [0, 0, 0], white: [255, 255, 255], red: [255, 0, 0], blue: [0, 0, 255], green: [0, 128, 0], orange: [255, 165, 0], purple: [128, 0, 128] };
  return named[s] ?? null;
}
/** #rrggbb of a colour (channels clamped and rounded). */
export const colorHex = (c: Rgb): string => `#${c.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('')}`;

/** WCAG relative luminance. */
export function relativeLuminance(c: Rgb): number {
  const ch = c.map((v) => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}
/** WCAG contrast ratio of two colours (1..21). */
export function contrastRatio(a: Rgb, b: Rgb): number {
  const [x, y] = [relativeLuminance(a), relativeLuminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

function rgbToHsl([r, g, b]: Rgb): [number, number, number] {
  const R = r / 255, G = g / 255, B = b / 255;
  const max = Math.max(R, G, B), min = Math.min(R, G, B);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === R ? (G - B) / d + (G < B ? 6 : 0) : max === G ? (B - R) / d + 2 : (R - G) / d + 4;
  return [h / 6, s, l];
}

/**
 * The dominant accent colour of an RGBA pixel buffer (e.g. a canvas of the maker's logo): opaque pixels are binned
 * (4 bits per channel); near-white, near-black and grey pixels count little, so a logo's brand colour wins over its
 * background. Returns null when the picture has no colour to speak of (all transparent / grey).
 */
export function accentFromPixels(rgba: ArrayLike<number>, opts: { minSaturation?: number } = {}): string | null {
  const bins = new Map<number, { w: number; r: number; g: number; b: number }>();
  const step = Math.max(1, Math.floor(rgba.length / 4 / 60_000)) * 4;
  let total = 0;
  for (let i = 0; i + 3 < rgba.length; i += step) {
    if (rgba[i + 3] < 128) continue;
    const c: Rgb = [rgba[i], rgba[i + 1], rgba[i + 2]];
    const [, s, l] = rgbToHsl(c);
    total++;
    if (l > 0.94 || l < 0.06) continue;
    const w = s < (opts.minSaturation ?? 0.18) ? 0.05 : s * (1 - Math.abs(l - 0.5));
    const key = ((c[0] >> 4) << 8) | ((c[1] >> 4) << 4) | (c[2] >> 4);
    const bin = bins.get(key) ?? { w: 0, r: 0, g: 0, b: 0 };
    bin.w += w; bin.r += c[0] * w; bin.g += c[1] * w; bin.b += c[2] * w;
    bins.set(key, bin);
  }
  if (!total || !bins.size) return null;
  // merge each bin with its neighbours so a gradient's colour is not split across bins
  let best: { w: number; r: number; g: number; b: number } | null = null;
  for (const [key, bin] of bins) {
    const r = key >> 8, g = (key >> 4) & 15, b = key & 15;
    const acc = { w: 0, r: 0, g: 0, b: 0 };
    for (let dr = -1; dr <= 1; dr++) for (let dg = -1; dg <= 1; dg++) for (let db = -1; db <= 1; db++) {
      const n = bins.get(((r + dr) << 8) | ((g + dg) << 4) | (b + db));
      if (n && r + dr >= 0 && g + dg >= 0 && b + db >= 0 && r + dr < 16 && g + dg < 16 && b + db < 16) { acc.w += n.w; acc.r += n.r; acc.g += n.g; acc.b += n.b; }
    }
    if (!best || acc.w > best.w) best = { ...acc, w: acc.w + bin.w * 1e-9 };
  }
  if (!best || best.w <= 0) return null;
  const c: Rgb = [best.r / best.w, best.g / best.w, best.b / best.w];
  return rgbToHsl(c)[1] < (opts.minSaturation ?? 0.18) ? null : colorHex(c);
}

/** Colours named in an SVG's fill / stroke / stop-color (a static logo's palette), most used first. */
export function svgPalette(svg: string): string[] {
  const counts = new Map<string, number>();
  for (const m of String(svg).matchAll(/(?:fill|stroke|stop-color|color)\s*[:=]\s*["']?\s*(#[0-9a-f]{3,8}|rgba?\([^)]*\))/gi)) {
    const c = parseCssColor(m[1]);
    if (!c) continue;
    const hex = colorHex(c);
    counts.set(hex, (counts.get(hex) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([c]) => c);
}

/**
 * Colours for a header painted in the maker's accent: the background is the accent, darkened or lightened just enough
 * that the text colour (white or near-black, whichever reads better) reaches `minRatio` (WCAG AA: 4.5).
 */
export function headerColors(accent: string, minRatio = 4.5): { background: string; text: string; ratio: number; adjusted: boolean } {
  let c = parseCssColor(accent) ?? [80, 80, 96];
  const white: Rgb = [255, 255, 255];
  const ink: Rgb = [20, 20, 24];
  const useWhite = contrastRatio(c, white) >= contrastRatio(c, ink);
  const text = useWhite ? white : ink;
  let adjusted = false;
  for (let i = 0; i < 40 && contrastRatio(c, text) < minRatio; i++) {
    c = c.map((v) => (useWhite ? v * 0.92 : v + (255 - v) * 0.12)) as Rgb;
    adjusted = true;
  }
  return { background: colorHex(c), text: colorHex(text), ratio: Math.round(contrastRatio(c, text) * 100) / 100, adjusted };
}

/** The accent to use: the maker's declared theme colour when it has colour, else the extracted one. */
export function chooseAccent(themeColor: string | null, extracted: string | null): string | null {
  const t = themeColor ? parseCssColor(themeColor) : null;
  if (t && rgbToHsl(t)[1] >= 0.18 && rgbToHsl(t)[2] > 0.08 && rgbToHsl(t)[2] < 0.92) return colorHex(t);
  return extracted;
}

// ---------------------------------------------------------------------------------------------
// Lookup shared with the docs `firmware-card` style
// ---------------------------------------------------------------------------------------------

/** What the `firmware-card` doc style can show for a firmware it names (see @fm1box/docs styles). */
export interface FirmwareCardMedia {
  id: string;
  name: string;
  maker: string;
  /** Raster data URIs (app view only; exports never embed maker imagery). */
  hero: string | null;
  logo: string | null;
  accent: string | null;
  sourceUrl: string | null;
  credit: string;
}

/** Global key the hub uses to hand firmware imagery to the docs `firmware-card` style without a package dependency. */
export const FIRMWARE_MEDIA_LOOKUP_KEY = Symbol.for('fm1box.firmwareMedia');

/** Install (or clear) the lookup the docs `firmware-card` style consults for a firmware name or id. */
export function setFirmwareMediaLookup(fn: ((nameOrId: string) => FirmwareCardMedia | null) | null): void {
  (globalThis as Record<symbol, unknown>)[FIRMWARE_MEDIA_LOOKUP_KEY] = fn ?? undefined;
}

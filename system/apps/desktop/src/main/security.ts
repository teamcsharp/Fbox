/**
 * Renderer hardening: privileged app scheme, CSP, navigation/window/permission lockdown and a network
 * block for the privileged renderer session. The app loads bundled files; service requests use the net
 * gateway. A separately registered, bridge-free Hub browser session has its own remote-page policy.
 */
import { app, protocol, session, type BrowserWindow as ElectronBrowserWindow, type WebContents, type Session } from 'electron';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';

/** Privileged custom URL scheme the bundled renderer is served from (standard, secure, fetch- and stream-capable). */
export const APP_SCHEME = 'fm1box';
/** The only origin the renderer may load or navigate to in a packaged build (`fm1box://app`). */
export const APP_ORIGIN = `${APP_SCHEME}://app`;
/**
 * Vite dev-server URL from `ELECTRON_RENDERER_URL`, or null. Honoured only while `app.isPackaged` is false:
 * a packaged build never trusts it, even if the variable is set.
 */
export const DEV_URL = process.env.ELECTRON_RENDERER_URL ?? null;

/**
 * Content-Security-Policy sent with every `fm1box://app` response: same-origin scripts only (plus
 * `wasm-unsafe-eval` for the DSP/emulator WebAssembly), no remote connections (`connect-src 'self'`),
 * no plugins, forms, framing or `<base>` rewriting. Inline styles are allowed for React style props.
 */
export const CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf',
  '.wav': 'audio/wav', '.mid': 'audio/midi', '.map': 'application/json', '.txt': 'text/plain; charset=utf-8',
};

/** Must run before app `ready`. */
export function registerAppScheme(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, codeCache: true } },
  ]);
}

/**
 * True when `url` belongs to the app itself: `fm1box://app` or a path under it, or (unpackaged dev builds
 * only) the dev server's origin. Used to gate navigation, redirects and permission requests; null,
 * empty and unparsable URLs are rejected.
 */
export function isAppUrl(url: string | undefined | null): boolean {
  if (!url) return false;
  if (url === APP_ORIGIN || url.startsWith(`${APP_ORIGIN}/`)) return true;
  if (DEV_URL && !app.isPackaged) {
    try { return new URL(url).origin === new URL(DEV_URL).origin; } catch { return false; }
  }
  return false;
}

/** Serve the bundled renderer from fm1box://app/ with security headers. */
export function installAppProtocol(rendererDir: string): void {
  const root = normalize(rendererDir);
  protocol.handle(APP_SCHEME, async (request) => {
    const url = new URL(request.url);
    if (url.host !== 'app') return new Response('Not found', { status: 404 });
    let rel = decodeURIComponent(url.pathname);
    if (rel === '/' || rel === '') rel = '/index.html';
    const file = normalize(join(root, rel));
    if (file !== root && !file.startsWith(root + sep)) return new Response('Forbidden', { status: 403 });
    try {
      const body = await readFile(file);
      return new Response(new Uint8Array(body), {
        status: 200,
        headers: {
          'Content-Type': MIME[extname(file).toLowerCase()] ?? 'application/octet-stream',
          'Content-Security-Policy': CSP,
          'X-Content-Type-Options': 'nosniff',
          'Cross-Origin-Opener-Policy': 'same-origin',
          'Cross-Origin-Embedder-Policy': 'require-corp',
          'Cross-Origin-Resource-Policy': 'same-origin',
          'Cache-Control': 'no-cache',
        },
      });
    } catch {
      return new Response('Not found', { status: 404 });
    }
  });
}

const ALLOWED_PERMISSIONS = new Set(['midi', 'midiSysex', 'media', 'clipboard-sanitized-write', 'clipboard-read', 'speaker-selection']);

/** Lock down the default session: permissions and renderer-initiated network access. */
export function hardenSession(): void {
  const ses = session.defaultSession;
  ses.setPermissionRequestHandler((wc, permission, callback, details) => {
    const url = (details as { requestingUrl?: string }).requestingUrl ?? wc?.getURL();
    callback(isAppUrl(url) && ALLOWED_PERMISSIONS.has(permission));
  });
  ses.setPermissionCheckHandler((_wc, permission, requestingOrigin) => isAppUrl(requestingOrigin) && ALLOWED_PERMISSIONS.has(permission));
  ses.setDevicePermissionHandler(() => false);
  ses.webRequest.onBeforeRequest((details, callback) => {
    const u = details.url;
    const ok =
      u.startsWith(`${APP_ORIGIN}/`) || u.startsWith('devtools://') || u.startsWith('blob:') || u.startsWith('data:') ||
      u.startsWith('chrome-extension://') || isAppUrl(u) ||
      (!!DEV_URL && !app.isPackaged && u.startsWith(DEV_URL.replace(/^http/, 'ws')));
    callback({ cancel: !ok });
  });
}

/** Deny navigation away from the app, new windows, and webviews. */
export function hardenWebContents(wc: WebContents): void {
  wc.on('will-navigate', (event, url) => { if (!isAppUrl(url)) event.preventDefault(); });
  wc.on('will-redirect', (event, url) => { if (!isAppUrl(url)) event.preventDefault(); });
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  wc.on('will-attach-webview', (event) => event.preventDefault());
}

const isolatedSessions = new WeakMap<Session, (wc: WebContents) => void>();
/** Register main-owned hardening for a dedicated remote session before creating its window. Never use the privileged default session. */
export function registerIsolatedSession(ses: Session, harden: (wc: WebContents) => void): void {
  if(ses === session.defaultSession) throw new Error('The app session cannot host remote pages');
  isolatedSessions.set(ses,harden);
}

/** Harden every WebContents at creation; explicitly registered isolated browser sessions use their own remote-page policy. All others retain app-only navigation. */
export function hardenApp(): void {
  app.on('web-contents-created', (_e, wc) => (isolatedSessions.get(wc.session) ?? hardenWebContents)(wc));
}

/**
 * `webPreferences` for every BrowserWindow: context isolation and the Chromium sandbox on, no Node.js in
 * the renderer, workers or subframes, web security on, no insecure content, no `<webview>`. The renderer
 * reaches privileged code only through the preload bridge.
 */
export const SECURE_WEB_PREFERENCES = {
  contextIsolation: true,
  sandbox: true,
  nodeIntegration: false,
  nodeIntegrationInWorker: false,
  nodeIntegrationInSubFrames: false,
  webSecurity: true,
  allowRunningInsecureContent: false,
  webviewTag: false,
  spellcheck: false,
} as const;

/** Electron's BrowserWindow type, re-exported so main-process modules can type windows without importing electron directly. */
export type BrowserWindow = ElectronBrowserWindow;

/**
 * Renderer hardening: privileged app scheme, CSP, navigation/window/permission lockdown and a network
 * block for the renderer session. The renderer can only load its own bundled files; every external
 * request is made by main-process services through the policy-enforcing net gateway.
 */
import { app, protocol, session, type BrowserWindow, type WebContents } from 'electron';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';

export const APP_SCHEME = 'fm1box';
export const APP_ORIGIN = `${APP_SCHEME}://app`;
export const DEV_URL = process.env.ELECTRON_RENDERER_URL ?? null;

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

export function hardenApp(): void {
  app.on('web-contents-created', (_e, wc) => hardenWebContents(wc));
}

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

export type { BrowserWindow };

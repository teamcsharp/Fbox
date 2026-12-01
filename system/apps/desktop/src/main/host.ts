/**
 * HostServices implementation handed to every package's register<Pkg>Tools().
 * Network access is delegated to a NetGateway (set by @fm1box/runtime once it is wired); until then a
 * conservative built-in gateway enforces strict-offline and LAN rules by destination class.
 */
import { app } from 'electron';
import { mkdirSync } from 'node:fs';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { join } from 'node:path';
import type { ChangeSource, Command } from '@fm1box/project-model';
import { fail, type HostServices, type NetPurpose, type PolicySettings, type ToolContext } from '@fm1box/tools';
import type { ProjectService } from './projects';

/**
 * Where a network request goes, for the offline / LAN policy: `loopback` (this machine; always allowed),
 * `lan` (RFC 1918, link-local, IPv6 ULA/link-local; needs LAN enabled and not offline), `public` (anything
 * else; blocked in strict-offline mode).
 */
export type DestinationClass = 'loopback' | 'lan' | 'public';

/**
 * Classify a literal IPv4/IPv6 address. IPv4-mapped IPv6 (`::ffff:a.b.c.d`) is classified by its IPv4 part;
 * the unspecified addresses `0.0.0.0` / `::` count as loopback. Anything unrecognised is `public` (fail closed).
 */
export function classifyAddress(ip: string): DestinationClass {
  const v = ip.toLowerCase();
  if (v === '::1' || v.startsWith('127.') || v === '0.0.0.0' || v === '::') return 'loopback';
  if (v.startsWith('::ffff:')) return classifyAddress(v.slice(7));
  if (isIP(v) === 4) {
    const [a, b] = v.split('.').map(Number) as [number, number];
    if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254)) return 'lan';
    return 'public';
  }
  if (v.startsWith('fe80:') || v.startsWith('fc') || v.startsWith('fd')) return 'lan';
  return 'public';
}

/**
 * Classify an http(s) URL by its host. Hostnames are resolved via DNS and take the class of their least
 * private address (any public address makes the host public); a failed lookup is treated as `public`.
 * @throws Error with `code: 'destination_not_allowed'` for any scheme other than http/https; `new URL` errors on malformed input.
 */
export async function classifyUrl(url: string): Promise<{ cls: DestinationClass; host: string }> {
  const u = new URL(url);
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw Object.assign(new Error(`Unsupported URL scheme ${u.protocol}`), { code: 'destination_not_allowed' });
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (host === 'localhost') return { cls: 'loopback', host };
  if (isIP(host)) return { cls: classifyAddress(host), host };
  try {
    const addrs = await lookup(host, { all: true });
    // A hostname is only as trusted as its least-private address.
    const classes = addrs.map((a) => classifyAddress(a.address));
    const cls: DestinationClass = classes.includes('public') ? 'public' : classes.includes('lan') ? 'lan' : 'loopback';
    return { cls, host };
  } catch {
    return { cls: 'public', host };
  }
}

/**
 * The single exit for main-process network traffic. Implementations enforce the network policy (offline,
 * LAN) before each request and each redirect hop; `purpose` is recorded in the audit log.
 */
export interface NetGateway {
  fetch(url: string, init?: RequestInit, opts?: { purpose?: NetPurpose }): Promise<Response>;
}

/**
 * Conservative fallback gateway used until @fm1box/runtime installs its own. Blocks public and LAN
 * destinations in strict-offline mode and LAN destinations when LAN services are disabled; loopback is
 * always allowed. Redirects are followed manually (max 6 hops) and every hop is re-checked.
 * Every check is passed to `audit` (time, host, class, purpose, allowed, reason) whether allowed or not.
 * Blocked requests reject with an Error carrying `code: 'offline' | 'lan_disabled'`; too many redirects or a
 * non-http(s) URL reject with `code: 'destination_not_allowed'`.
 * @param getPolicy read on every request, so policy changes apply immediately.
 */
export function createBuiltinGateway(getPolicy: () => PolicySettings, audit: (line: object) => void): NetGateway {
  const check = async (url: string, purpose: NetPurpose | undefined) => {
    const { cls, host } = await classifyUrl(url);
    const p = getPolicy();
    let blocked: string | null = null;
    if (cls === 'public' && p.offline) blocked = 'offline';
    else if (cls === 'lan' && p.offline) blocked = 'offline';
    else if (cls === 'lan' && !p.lanEnabled) blocked = 'lan_disabled';
    audit({ at: new Date().toISOString(), host, class: cls, purpose: purpose ?? 'other', allowed: !blocked, reason: blocked ?? undefined });
    if (blocked) {
      throw Object.assign(new Error(blocked === 'offline' ? `Strict offline mode: request to ${host} blocked` : `LAN services are disabled: request to ${host} blocked`), { code: blocked });
    }
  };
  return {
    async fetch(url, init, opts) {
      await check(url, opts?.purpose);
      // Follow redirects manually so every hop is re-classified.
      let current = url;
      for (let hop = 0; hop < 6; hop++) {
        const res = await fetch(current, { ...init, redirect: 'manual' });
        if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
          current = new URL(res.headers.get('location')!, current).toString();
          await check(current, opts?.purpose);
          continue;
        }
        return res;
      }
      throw Object.assign(new Error('Too many redirects'), { code: 'destination_not_allowed' });
    },
  };
}

/**
 * Build the HostServices object every package's `register<Pkg>Tools()` receives: project access through
 * the ProjectService (`apply` normalises the change source to user/agent/import/system), `userDataDir`,
 * `cacheDir(name)` (creates `<userData>/cache/<name>`; names must match `[a-z0-9][a-z0-9._-]{0,40}`, else
 * `invalid_input`), the bundled `resourcesDir`, policy-enforced `fetch` through the current gateway,
 * `isOffline`, renderer calls, event emission and logging.
 */
export function createHostServices(deps: {
  projects: ProjectService;
  policySettings: PolicySettings;
  emit: (channel: string, payload: unknown) => void;
  log: HostServices['log'];
  gateway: () => NetGateway;
  callRenderer: HostServices['callRenderer'];
}): HostServices {
  const userDataDir = app.getPath('userData');
  const resourcesDir = app.isPackaged ? join(process.resourcesPath, 'fm1box') : join(__dirname, '../../resources');
  return {
    getStore: () => deps.projects.getStore(),
    requireStore: () => deps.projects.requireStore(),
    requireProject: () => deps.projects.requireStore().project,
    requireProjectDir: () => deps.projects.requireDir(),
    resolveInProject: (rel) => deps.projects.resolveInProject(rel),
    apply: (command: Command, ctx?: Pick<ToolContext, 'source'> | ChangeSource) => {
      const raw = typeof ctx === 'string' ? ctx : ctx?.source ?? 'system';
      const source: ChangeSource = raw === 'agent' ? 'agent' : raw === 'user' ? 'user' : raw === 'import' ? 'import' : 'system';
      return deps.projects.apply(command, source);
    },
    userDataDir,
    cacheDir: (name: string) => {
      if (!/^[a-z0-9][a-z0-9._-]{0,40}$/i.test(name)) fail('invalid_input', `Invalid cache name "${name}"`);
      const dir = join(userDataDir, 'cache', name);
      mkdirSync(dir, { recursive: true });
      return dir;
    },
    resourcesDir,
    fetch: (url, init, opts) => deps.gateway().fetch(url, init, opts),
    isOffline: () => deps.policySettings.offline,
    callRenderer: deps.callRenderer,
    emit: deps.emit,
    log: deps.log,
  };
}

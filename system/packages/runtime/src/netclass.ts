/**
 * Network destination classification and LAN discovery planning (pure — no node:, no DOM).
 *
 * Everything the net gateway and LAN discovery decide is decided here so it can be unit-tested without
 * sockets: IP parsing, loopback / private / link-local / public classification, the allow/deny rule for
 * strict-offline and LAN mode, the bounded subnet probe plan and a tiny mDNS (DNS-SD) codec.
 */

// ---------------------------------------------------------------------------------------------
// IP parsing
// ---------------------------------------------------------------------------------------------

export type NetClass = 'loopback' | 'private' | 'link-local' | 'public' | 'invalid';

/** Strict dotted-decimal IPv4 ("010.1.1.1", "1.2.3", hex and octal forms are rejected). */
export function parseIpv4(text: string): number[] | null {
  const parts = text.split('.');
  if (parts.length !== 4) return null;
  const out: number[] = [];
  for (const p of parts) {
    if (!/^(0|[1-9]\d{0,2})$/.test(p)) return null;
    const n = Number(p);
    if (n > 255) return null;
    out.push(n);
  }
  return out;
}

/** IPv6 text → 16 bytes. Accepts brackets, a zone id (fe80::1%eth0) and an embedded IPv4 tail. */
export function parseIpv6(input: string): number[] | null {
  let text = input.trim();
  if (text.startsWith('[') && text.endsWith(']')) text = text.slice(1, -1);
  const zone = text.indexOf('%');
  if (zone >= 0) text = text.slice(0, zone);
  if (!text.includes(':') || !/^[0-9a-fA-F:.]+$/.test(text)) return null;

  let tail: number[] = [];
  const lastColon = text.lastIndexOf(':');
  const maybeV4 = text.slice(lastColon + 1);
  if (maybeV4.includes('.')) {
    const v4 = parseIpv4(maybeV4);
    if (!v4) return null;
    tail = v4;
    text = text.slice(0, lastColon + 1) + '0:0'; // placeholder groups replaced below
  }
  const dbl = text.indexOf('::');
  if (dbl !== text.lastIndexOf('::')) return null;
  const toGroups = (s: string): number[] | null => {
    if (s === '') return [];
    const groups: number[] = [];
    for (const g of s.split(':')) {
      if (!/^[0-9a-fA-F]{1,4}$/.test(g)) return null;
      groups.push(parseInt(g, 16));
    }
    return groups;
  };
  let groups: number[];
  if (dbl >= 0) {
    const head = toGroups(text.slice(0, dbl));
    const rest = toGroups(text.slice(dbl + 2));
    if (!head || !rest) return null;
    const fill = 8 - head.length - rest.length;
    if (fill < 1) return null;
    groups = [...head, ...new Array<number>(fill).fill(0), ...rest];
  } else {
    const all = toGroups(text);
    if (!all || all.length !== 8) return null;
    groups = all;
  }
  const bytes: number[] = [];
  for (const g of groups) bytes.push((g >> 8) & 0xff, g & 0xff);
  if (tail.length === 4) bytes.splice(12, 4, ...tail);
  return bytes;
}

export interface ParsedIp { family: 4 | 6; bytes: number[] }

export function parseIp(text: string): ParsedIp | null {
  const t = text.trim();
  const v4 = parseIpv4(t);
  if (v4) return { family: 4, bytes: v4 };
  const v6 = parseIpv6(t);
  if (v6) return { family: 6, bytes: v6 };
  return null;
}

export function isIpLiteral(host: string): boolean {
  return parseIp(host) !== null;
}

export function formatIpv4(bytes: number[]): string {
  return bytes.slice(0, 4).join('.');
}

function classifyV4(b: number[]): NetClass {
  const [a, c] = [b[0]!, b[1]!];
  if (a === 127) return 'loopback';
  if (a === 0) return 'invalid'; // "this network" / unspecified
  if (a >= 224) return 'invalid'; // multicast, reserved, broadcast
  if (a === 10) return 'private';
  if (a === 172 && c >= 16 && c <= 31) return 'private';
  if (a === 192 && c === 168) return 'private';
  if (a === 169 && c === 254) return 'link-local';
  // 100.64.0.0/10 (carrier-grade NAT / overlay networks such as Tailscale) is not the public internet,
  // but it is not this machine either: it gets the LAN rules (LAN mode + approved endpoint).
  if (a === 100 && c >= 64 && c <= 127) return 'private';
  return 'public';
}

/** Classify an IP literal. Anything that is not an IP literal is 'invalid' (resolve hostnames first). */
export function classifyIp(ip: string): NetClass {
  const parsed = parseIp(ip);
  if (!parsed) return 'invalid';
  if (parsed.family === 4) return classifyV4(parsed.bytes);
  const b = parsed.bytes;
  const allZeroTo = (n: number) => b.slice(0, n).every((x) => x === 0);
  if (allZeroTo(15) && b[15] === 1) return 'loopback';
  if (allZeroTo(16)) return 'invalid';
  // IPv4-mapped ::ffff:a.b.c.d and the deprecated IPv4-compatible ::a.b.c.d
  if (allZeroTo(10) && b[10] === 0xff && b[11] === 0xff) return classifyV4(b.slice(12));
  if (allZeroTo(12)) return classifyV4(b.slice(12));
  if (b[0] === 0xff) return 'invalid'; // multicast
  if ((b[0]! & 0xfe) === 0xfc) return 'private'; // fc00::/7 unique local
  if (b[0] === 0xfe && (b[1]! & 0xc0) === 0x80) return 'link-local'; // fe80::/10
  return 'public';
}

/** RFC 1918 only (the ranges a subnet probe may ever touch). */
export function isRfc1918(ip: string): boolean {
  const b = parseIpv4(ip);
  if (!b) return false;
  return b[0] === 10 || (b[0] === 172 && b[1]! >= 16 && b[1]! <= 31) || (b[0] === 192 && b[1] === 168);
}

/** Names that are loopback by definition (RFC 6761); they are never sent to DNS. */
export function isLocalhostName(host: string): boolean {
  const h = host.toLowerCase().replace(/\.$/, '');
  return h === 'localhost' || h.endsWith('.localhost');
}

const CLASS_RANK: Record<NetClass, number> = { loopback: 0, 'link-local': 1, private: 2, public: 3, invalid: 4 };

/** The least trusted class among a host's addresses (a name with one public address is public). */
export function worstClass(classes: NetClass[]): NetClass {
  if (classes.length === 0) return 'invalid';
  return classes.reduce((worst, c) => (CLASS_RANK[c] > CLASS_RANK[worst] ? c : worst), 'loopback' as NetClass);
}

// ---------------------------------------------------------------------------------------------
// URL helpers
// ---------------------------------------------------------------------------------------------

export interface HostPort { host: string; port: number }

export function defaultPort(protocol: string): number {
  return protocol === 'https:' ? 443 : 80;
}

/** Hostname without IPv6 brackets, lower-cased, without a trailing dot. */
export function normalizeHost(host: string): string {
  let h = host.trim().toLowerCase();
  if (h.startsWith('[') && h.endsWith(']')) h = h.slice(1, -1);
  return h.replace(/\.$/, '');
}

export function hostPortOfUrl(url: string): HostPort | null {
  try {
    const u = new URL(url);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    return { host: normalizeHost(u.hostname), port: u.port ? Number(u.port) : defaultPort(u.protocol) };
  } catch {
    return null;
  }
}

/** URL as it may be written to logs: no credentials, no query string, no fragment. */
export function redactUrl(url: string): string {
  try {
    const u = new URL(url);
    return `${u.protocol}//${u.host}${u.pathname}${u.search ? '?…' : ''}`;
  } catch {
    return '(unparseable url)';
  }
}

/** Accepts "host", "host:port", "http://host:port/path"; returns a normalized base URL or null. */
export function normalizeEndpointInput(input: string, fallbackPort = 11434): string | null {
  let text = input.trim();
  if (!text) return null;
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(text)) {
    // bare IPv6 literal without brackets
    if (parseIpv6(text) && !text.startsWith('[')) text = `[${text}]`;
    text = `http://${text}`;
  }
  let u: URL;
  try {
    u = new URL(text);
  } catch {
    return null;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  if (!u.hostname || u.username || u.password) return null;
  if (!u.port && u.protocol === 'http:' && !/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(input.trim())) u.port = String(fallbackPort);
  const path = u.pathname.replace(/\/+$/, '');
  return `${u.protocol}//${u.host}${path}`;
}

// ---------------------------------------------------------------------------------------------
// Gate decision
// ---------------------------------------------------------------------------------------------

export type NetPurpose =
  | 'inference' | 'lan-probe' | 'provision' | 'catalog' | 'firmware' | 'docs' | 'service-health' | 'update-check' | 'other';

export interface NetPolicyInput {
  /** Strict offline: nothing leaves this machine. */
  offline: boolean;
  lanEnabled: boolean;
  /** Endpoints the operator explicitly configured or approved (settings.providers with approved=true). */
  approvedEndpoints: HostPort[];
  /** Hosts of every configured provider (approved or not) — used for the "no cloud fallback" rule. */
  configuredInferenceHosts?: HostPort[];
}

export type NetDenyCode =
  | 'offline' | 'lan-disabled' | 'lan-not-approved' | 'invalid-destination' | 'unsupported-scheme'
  | 'cloud-inference-not-configured' | 'resolve-failed' | 'too-many-redirects';

export interface NetDecision {
  allow: boolean;
  code: 'ok' | NetDenyCode;
  reason: string;
}

export interface NetDestination {
  host: string;
  port: number;
  cls: NetClass;
  /** Resolved addresses (the literal itself for IP hosts). */
  addresses: string[];
}

function matchesEndpoint(dest: NetDestination, list: HostPort[]): boolean {
  const host = normalizeHost(dest.host);
  return list.some((e) => {
    if (e.port !== dest.port) return false;
    const eh = normalizeHost(e.host);
    return eh === host || dest.addresses.some((a) => normalizeHost(a) === eh);
  });
}

/**
 * The single rule for outbound HTTP:
 *  - loopback is always allowed;
 *  - strict offline allows nothing else (LAN mode does not override it — same rule as the tool policy);
 *  - private / link-local needs LAN mode AND an explicitly configured or operator-approved endpoint;
 *  - public is allowed when not offline, except inference, which must target a provider the operator
 *    configured: the gateway never reaches a cloud model on its own.
 */
export function decideNet(dest: NetDestination, policy: NetPolicyInput, purpose: NetPurpose): NetDecision {
  if (dest.cls === 'invalid') {
    return { allow: false, code: 'invalid-destination', reason: `${dest.host} is not a routable unicast destination` };
  }
  if (dest.cls === 'loopback') return { allow: true, code: 'ok', reason: 'loopback' };
  if (policy.offline) {
    return { allow: false, code: 'offline', reason: `strict offline mode is on: ${dest.cls} destination ${dest.host} is blocked` };
  }
  if (dest.cls === 'private' || dest.cls === 'link-local') {
    if (!policy.lanEnabled) {
      return { allow: false, code: 'lan-disabled', reason: `LAN services are not enabled in Settings (${dest.host} is a ${dest.cls} address)` };
    }
    if (!matchesEndpoint(dest, policy.approvedEndpoints)) {
      return { allow: false, code: 'lan-not-approved', reason: `${dest.host}:${dest.port} is not a configured or approved LAN endpoint` };
    }
    return { allow: true, code: 'ok', reason: 'approved LAN endpoint' };
  }
  // public
  if (purpose === 'inference' || purpose === 'lan-probe') {
    const configured = [...policy.approvedEndpoints, ...(policy.configuredInferenceHosts ?? [])];
    if (!matchesEndpoint(dest, configured)) {
      return {
        allow: false,
        code: 'cloud-inference-not-configured',
        reason: `${dest.host} is a public address and not a provider endpoint the operator configured; there is no cloud fallback`,
      };
    }
  }
  return { allow: true, code: 'ok', reason: 'public destination (not offline)' };
}

// ---------------------------------------------------------------------------------------------
// Bounded subnet probe plan
// ---------------------------------------------------------------------------------------------

export const LAN_PROBE_LIMITS = {
  /** The only ports a subnet probe may touch: Ollama, vLLM, llama-server (8080 and 9931), LM Studio. */
  ports: [11434, 8000, 8080, 9931, 1234] as readonly number[],
  maxHosts: 512,
  perHostTimeoutMs: 400,
  concurrency: 64,
} as const;

export interface NetInterfaceInfo {
  name: string;
  address: string;
  netmask: string;
  family: 'IPv4' | 'IPv6' | 4 | 6 | string;
  internal: boolean;
}

export interface SubnetPlanEntry {
  iface: string;
  /** The range that will be probed, e.g. "192.168.1.0/24". */
  cidr: string;
  /** The interface's real subnet when it is larger than the probed range. */
  attachedCidr: string;
  narrowed: boolean;
  hostCount: number;
}

export interface SubnetProbePlan {
  subnets: SubnetPlanEntry[];
  hosts: string[];
  ports: number[];
  truncated: boolean;
  /** Interfaces and ports that were left out, with the reason. */
  refused: { subject: string; reason: string }[];
}

function maskToPrefix(mask: string): number | null {
  const b = parseIpv4(mask);
  if (!b) return null;
  const n = ((b[0]! << 24) | (b[1]! << 16) | (b[2]! << 8) | b[3]!) >>> 0;
  let prefix = 0;
  let seenZero = false;
  for (let i = 31; i >= 0; i--) {
    const bit = (n >>> i) & 1;
    if (bit) {
      if (seenZero) return null;
      prefix++;
    } else seenZero = true;
  }
  return prefix;
}
const toInt = (b: number[]) => ((b[0]! << 24) | (b[1]! << 16) | (b[2]! << 8) | b[3]!) >>> 0;
const fromInt = (n: number) => `${(n >>> 24) & 255}.${(n >>> 16) & 255}.${(n >>> 8) & 255}.${n & 255}`;

/**
 * Hosts a consented probe may contact: only RFC 1918 IPv4 subnets this machine is directly attached to,
 * narrowed to the /24 around the machine's own address when the subnet is larger, never more than
 * LAN_PROBE_LIMITS.maxHosts in total and only the fixed port list.
 */
export function planSubnetProbe(interfaces: NetInterfaceInfo[], opts: { ports?: number[]; maxHosts?: number } = {}): SubnetProbePlan {
  const refused: SubnetProbePlan['refused'] = [];
  const allowedPorts = LAN_PROBE_LIMITS.ports;
  const ports: number[] = [];
  for (const p of opts.ports ?? allowedPorts) {
    if (allowedPorts.includes(p)) {
      if (!ports.includes(p)) ports.push(p);
    } else refused.push({ subject: `port ${p}`, reason: 'not in the fixed discovery port list' });
  }
  const maxHosts = Math.max(0, Math.min(opts.maxHosts ?? LAN_PROBE_LIMITS.maxHosts, LAN_PROBE_LIMITS.maxHosts));

  const subnets: SubnetPlanEntry[] = [];
  const hosts: string[] = [];
  const seen = new Set<string>();
  const own = new Set<string>();
  let truncated = false;

  for (const i of interfaces) if (parseIpv4(i.address)) own.add(i.address);

  for (const i of interfaces) {
    const isV4 = i.family === 'IPv4' || i.family === 4;
    if (i.internal) continue;
    if (!isV4) {
      refused.push({ subject: `${i.name} ${i.address}`, reason: 'IPv6 subnets are never swept' });
      continue;
    }
    const addr = parseIpv4(i.address);
    const prefix = maskToPrefix(i.netmask);
    if (!addr || prefix === null) {
      refused.push({ subject: `${i.name} ${i.address}`, reason: 'unparseable address or netmask' });
      continue;
    }
    if (!isRfc1918(i.address)) {
      refused.push({ subject: `${i.name} ${i.address}`, reason: `${classifyIp(i.address)} address: only directly attached RFC 1918 subnets are probed` });
      continue;
    }
    const usePrefix = Math.max(prefix, 24);
    const ip = toInt(addr);
    const mask = usePrefix === 0 ? 0 : (0xffffffff << (32 - usePrefix)) >>> 0;
    const network = (ip & mask) >>> 0;
    const size = 2 ** (32 - usePrefix);
    const cidr = `${fromInt(network)}/${usePrefix}`;
    if (seen.has(cidr)) continue;
    seen.add(cidr);
    const realMask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
    const attachedCidr = `${fromInt((ip & realMask) >>> 0)}/${prefix}`;
    let count = 0;
    const first = size > 2 ? network + 1 : network;
    const last = size > 2 ? network + size - 2 : network + size - 1;
    for (let h = first; h <= last; h++) {
      const text = fromInt(h >>> 0);
      if (own.has(text)) continue;
      if (!isRfc1918(text)) continue; // defence in depth: never leave private space
      if (hosts.length >= maxHosts) {
        truncated = true;
        break;
      }
      hosts.push(text);
      count++;
    }
    subnets.push({ iface: i.name, cidr, attachedCidr, narrowed: usePrefix !== prefix, hostCount: count });
  }
  return { subnets, hosts, ports, truncated, refused };
}

// ---------------------------------------------------------------------------------------------
// Minimal mDNS / DNS-SD codec (query + response parsing only)
// ---------------------------------------------------------------------------------------------

export const MDNS_ADDRESS = '224.0.0.251';
export const MDNS_PORT = 5353;
/**
 * Service types FM1box browses. Discovery found that Ollama, llama.cpp and vLLM advertise nothing
 * (docs/discovery/models-and-providers.md §5), so these only match third-party advertisers; `_http._tcp`
 * answers are kept only when the instance name or port identifies an inference server.
 */
export const MDNS_SERVICE_TYPES = ['_ollama._tcp.local', '_http._tcp.local'] as const;

export type MdnsRecord =
  | { type: 'PTR'; name: string; ttl: number; target: string }
  | { type: 'SRV'; name: string; ttl: number; target: string; port: number }
  | { type: 'TXT'; name: string; ttl: number; entries: string[] }
  | { type: 'A' | 'AAAA'; name: string; ttl: number; address: string };

function encodeName(name: string): number[] {
  const out: number[] = [];
  const enc = new TextEncoder();
  for (const label of name.replace(/\.$/, '').split('.')) {
    const bytes = enc.encode(label);
    if (bytes.length === 0 || bytes.length > 63) throw new Error(`invalid DNS label in "${name}"`);
    out.push(bytes.length, ...bytes);
  }
  out.push(0);
  return out;
}

/** A standard multicast PTR query for each service type. */
export function encodeMdnsQuery(serviceTypes: readonly string[]): Uint8Array {
  const out: number[] = [0, 0, 0, 0, (serviceTypes.length >> 8) & 255, serviceTypes.length & 255, 0, 0, 0, 0, 0, 0];
  for (const s of serviceTypes) out.push(...encodeName(s), 0, 12 /* PTR */, 0, 1 /* IN */);
  return Uint8Array.from(out);
}

function readName(buf: Uint8Array, start: number): { name: string; next: number } | null {
  const labels: string[] = [];
  const dec = new TextDecoder();
  let pos = start;
  let next = -1;
  let hops = 0;
  for (;;) {
    if (pos >= buf.length) return null;
    const len = buf[pos]!;
    if (len === 0) {
      pos++;
      break;
    }
    if ((len & 0xc0) === 0xc0) {
      if (pos + 1 >= buf.length || ++hops > 32) return null;
      if (next < 0) next = pos + 2;
      pos = ((len & 0x3f) << 8) | buf[pos + 1]!;
      continue;
    }
    if (len > 63 || pos + 1 + len > buf.length) return null;
    labels.push(dec.decode(buf.subarray(pos + 1, pos + 1 + len)));
    pos += 1 + len;
    if (labels.length > 128) return null;
  }
  return { name: labels.join('.'), next: next >= 0 ? next : pos };
}

/** Parse the answer / authority / additional sections of a DNS message. Malformed input yields []. */
export function decodeMdnsResponse(buf: Uint8Array): MdnsRecord[] {
  const records: MdnsRecord[] = [];
  if (buf.length < 12) return records;
  const u16 = (o: number) => (buf[o]! << 8) | buf[o + 1]!;
  const qd = u16(4);
  const total = u16(6) + u16(8) + u16(10);
  let pos = 12;
  for (let i = 0; i < qd; i++) {
    const n = readName(buf, pos);
    if (!n) return records;
    pos = n.next + 4;
  }
  for (let i = 0; i < total && i < 256; i++) {
    const n = readName(buf, pos);
    if (!n || n.next + 10 > buf.length) return records;
    pos = n.next;
    const type = u16(pos);
    const ttl = ((buf[pos + 4]! << 24) | (buf[pos + 5]! << 16) | (buf[pos + 6]! << 8) | buf[pos + 7]!) >>> 0;
    const rdlen = u16(pos + 8);
    const rd = pos + 10;
    if (rd + rdlen > buf.length) return records;
    if (type === 12) {
      const t = readName(buf, rd);
      if (t) records.push({ type: 'PTR', name: n.name, ttl, target: t.name });
    } else if (type === 33 && rdlen >= 7) {
      const t = readName(buf, rd + 6);
      if (t) records.push({ type: 'SRV', name: n.name, ttl, target: t.name, port: u16(rd + 4) });
    } else if (type === 16) {
      const entries: string[] = [];
      const dec = new TextDecoder();
      let p = rd;
      while (p < rd + rdlen) {
        const l = buf[p]!;
        if (p + 1 + l > rd + rdlen) break;
        if (l > 0) entries.push(dec.decode(buf.subarray(p + 1, p + 1 + l)));
        p += 1 + l;
      }
      records.push({ type: 'TXT', name: n.name, ttl, entries });
    } else if (type === 1 && rdlen === 4) {
      records.push({ type: 'A', name: n.name, ttl, address: formatIpv4([...buf.subarray(rd, rd + 4)]) });
    } else if (type === 28 && rdlen === 16) {
      const groups: string[] = [];
      for (let g = 0; g < 16; g += 2) groups.push(((buf[rd + g]! << 8) | buf[rd + g + 1]!).toString(16));
      records.push({ type: 'AAAA', name: n.name, ttl, address: groups.join(':') });
    }
    pos = rd + rdlen;
  }
  return records;
}

export interface MdnsService {
  instance: string;
  serviceType: string;
  host: string | null;
  port: number | null;
  addresses: string[];
  txt: string[];
}

/** Join PTR → SRV → A/AAAA/TXT records into services of the requested types. */
export function mdnsServicesFromRecords(records: MdnsRecord[], serviceTypes: readonly string[] = MDNS_SERVICE_TYPES): MdnsService[] {
  const lc = (s: string) => s.toLowerCase().replace(/\.$/, '');
  const wanted = new Set(serviceTypes.map(lc));
  const out = new Map<string, MdnsService>();
  for (const r of records) {
    if (r.type !== 'PTR' || !wanted.has(lc(r.name))) continue;
    const key = lc(r.target);
    if (!out.has(key)) out.set(key, { instance: r.target, serviceType: lc(r.name), host: null, port: null, addresses: [], txt: [] });
  }
  for (const r of records) {
    if (r.type === 'SRV') {
      const s = out.get(lc(r.name));
      if (s) {
        s.host = r.target;
        s.port = r.port;
      }
    } else if (r.type === 'TXT') {
      const s = out.get(lc(r.name));
      if (s) s.txt.push(...r.entries);
    }
  }
  for (const s of out.values()) {
    if (!s.host) continue;
    for (const r of records) {
      if ((r.type === 'A' || r.type === 'AAAA') && lc(r.name) === lc(s.host) && !s.addresses.includes(r.address)) s.addresses.push(r.address);
    }
  }
  return [...out.values()];
}

/** Whether an advertised service plausibly is an inference server worth probing. */
export function isInferenceAdvertisement(s: MdnsService): boolean {
  if (s.serviceType.startsWith('_ollama.')) return true;
  if (s.port !== null && LAN_PROBE_LIMITS.ports.includes(s.port)) return true;
  return /ollama|llama|vllm|lm[ -]?studio|openai/i.test(`${s.instance} ${s.txt.join(' ')}`);
}

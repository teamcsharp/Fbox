import { describe, expect, it } from 'vitest';
import {
  LAN_PROBE_LIMITS, classifyIp, decideNet, decodeMdnsResponse, encodeMdnsQuery, isInferenceAdvertisement, isLocalhostName, isRfc1918,
  mdnsServicesFromRecords, normalizeEndpointInput, parseIpv4, parseIpv6, planSubnetProbe, redactUrl, worstClass,
  type NetDestination, type NetPolicyInput,
} from './netclass';

describe('IP classification', () => {
  it('classifies IPv4 ranges', () => {
    const cases: [string, string][] = [
      ['127.0.0.1', 'loopback'], ['127.255.255.254', 'loopback'], ['127.1.2.3', 'loopback'],
      ['10.0.0.1', 'private'], ['10.255.255.255', 'private'],
      ['172.16.0.1', 'private'], ['172.31.255.255', 'private'], ['172.15.255.255', 'public'], ['172.32.0.1', 'public'],
      ['192.168.0.1', 'private'], ['192.168.255.255', 'private'], ['192.167.1.1', 'public'], ['192.169.1.1', 'public'],
      ['169.254.1.1', 'link-local'], ['169.253.1.1', 'public'],
      ['100.64.0.1', 'private'], ['100.127.255.255', 'private'], ['100.63.255.255', 'public'], ['100.128.0.1', 'public'],
      ['8.8.8.8', 'public'], ['1.1.1.1', 'public'], ['93.184.216.34', 'public'], ['11.0.0.1', 'public'],
      ['0.0.0.0', 'invalid'], ['0.1.2.3', 'invalid'], ['224.0.0.251', 'invalid'], ['239.255.255.250', 'invalid'], ['255.255.255.255', 'invalid'], ['240.0.0.1', 'invalid'],
    ];
    for (const [ip, cls] of cases) expect(classifyIp(ip), ip).toBe(cls);
  });

  it('classifies IPv6, including mapped and bracketed forms', () => {
    const cases: [string, string][] = [
      ['::1', 'loopback'], ['[::1]', 'loopback'], ['0:0:0:0:0:0:0:1', 'loopback'],
      ['::', 'invalid'],
      ['fe80::1', 'link-local'], ['fe80::1%eth0', 'link-local'], ['febf::1', 'link-local'], ['fec0::1', 'public'],
      ['fc00::1', 'private'], ['fd12:3456:789a::1', 'private'], ['fe00::1', 'public'],
      ['ff02::fb', 'invalid'],
      ['2001:4860:4860::8888', 'public'], ['2606:4700:4700::1111', 'public'],
      ['::ffff:127.0.0.1', 'loopback'], ['::ffff:10.1.2.3', 'private'], ['::ffff:192.168.1.1', 'private'], ['::ffff:8.8.8.8', 'public'], ['::ffff:169.254.0.1', 'link-local'],
      ['::ffff:7f00:1', 'loopback'], ['::ffff:a00:1', 'private'], ['::ffff:808:808', 'public'],
    ];
    for (const [ip, cls] of cases) expect(classifyIp(ip), ip).toBe(cls);
  });

  it('rejects things that are not strict IP literals', () => {
    for (const bad of ['', 'localhost', '1.2.3', '1.2.3.4.5', '256.1.1.1', '010.0.0.1', '0x7f.0.0.1', '1.2.3.-4', 'example.com', ':::', '1::2::3', 'gggg::1', '12345::1']) {
      expect(classifyIp(bad), bad).toBe('invalid');
    }
    expect(parseIpv4('192.168.1.1')).toEqual([192, 168, 1, 1]);
    expect(parseIpv6('::ffff:1.2.3.4')!.slice(10)).toEqual([0xff, 0xff, 1, 2, 3, 4]);
    expect(parseIpv6('2001:db8::1')!.length).toBe(16);
  });

  it('judges a multi-address host by its least trusted address', () => {
    expect(worstClass(['loopback', 'private'])).toBe('private');
    expect(worstClass(['private', 'public', 'loopback'])).toBe('public');
    expect(worstClass(['public', 'invalid'])).toBe('invalid');
    expect(worstClass(['link-local', 'loopback'])).toBe('link-local');
    expect(worstClass([])).toBe('invalid');
  });

  it('knows loopback names and RFC 1918', () => {
    expect(isLocalhostName('localhost')).toBe(true);
    expect(isLocalhostName('API.Localhost.')).toBe(true);
    expect(isLocalhostName('localhost.example.com')).toBe(false);
    expect(isRfc1918('10.1.1.1')).toBe(true);
    expect(isRfc1918('100.64.0.1')).toBe(false); // CGNAT gets LAN rules but is never swept
    expect(isRfc1918('169.254.1.1')).toBe(false);
    expect(isRfc1918('8.8.8.8')).toBe(false);
  });
});

describe('decideNet', () => {
  const dest = (host: string, port = 80, addresses = [host]): NetDestination => ({ host, port, cls: worstClass(addresses.map(classifyIp)), addresses });
  const policy = (p: Partial<NetPolicyInput> = {}): NetPolicyInput => ({ offline: false, lanEnabled: false, approvedEndpoints: [], ...p });

  it('always allows loopback, even in strict offline', () => {
    expect(decideNet(dest('127.0.0.1', 11434), policy({ offline: true }), 'inference').allow).toBe(true);
    expect(decideNet(dest('::1', 11434), policy({ offline: true }), 'other').allow).toBe(true);
  });

  it('strict offline denies public and LAN, even an approved LAN endpoint with LAN mode on', () => {
    const p = policy({ offline: true, lanEnabled: true, approvedEndpoints: [{ host: '192.168.1.20', port: 11434 }] });
    expect(decideNet(dest('8.8.8.8', 443), p, 'provision')).toMatchObject({ allow: false, code: 'offline' });
    expect(decideNet(dest('192.168.1.20', 11434), p, 'inference')).toMatchObject({ allow: false, code: 'offline' });
    expect(decideNet(dest('fe80::1', 80), p, 'other')).toMatchObject({ allow: false, code: 'offline' });
  });

  it('LAN needs LAN mode and an approved endpoint (host and port)', () => {
    const d = dest('192.168.1.20', 11434);
    expect(decideNet(d, policy(), 'inference')).toMatchObject({ allow: false, code: 'lan-disabled' });
    expect(decideNet(d, policy({ lanEnabled: true }), 'inference')).toMatchObject({ allow: false, code: 'lan-not-approved' });
    expect(decideNet(d, policy({ lanEnabled: true, approvedEndpoints: [{ host: '192.168.1.20', port: 8000 }] }), 'inference')).toMatchObject({ allow: false, code: 'lan-not-approved' });
    expect(decideNet(d, policy({ lanEnabled: true, approvedEndpoints: [{ host: '192.168.1.20', port: 11434 }] }), 'inference').allow).toBe(true);
    // approval by hostname matches a destination reached through that name
    const named: NetDestination = { host: 'lilspark', port: 11434, cls: 'private', addresses: ['10.89.1.246'] };
    expect(decideNet(named, policy({ lanEnabled: true, approvedEndpoints: [{ host: 'LilSpark', port: 11434 }] }), 'inference').allow).toBe(true);
    expect(decideNet(named, policy({ lanEnabled: true, approvedEndpoints: [{ host: '10.89.1.246', port: 11434 }] }), 'inference').allow).toBe(true);
    expect(decideNet(dest('169.254.10.10', 11434), policy({ lanEnabled: true }), 'inference')).toMatchObject({ allow: false, code: 'lan-not-approved' });
  });

  it('public is allowed when not offline, but never as an inference fallback', () => {
    expect(decideNet(dest('140.82.112.3', 443), policy(), 'provision').allow).toBe(true);
    expect(decideNet(dest('140.82.112.3', 443), policy(), 'inference')).toMatchObject({ allow: false, code: 'cloud-inference-not-configured' });
    expect(decideNet(dest('140.82.112.3', 443), policy(), 'lan-probe')).toMatchObject({ allow: false, code: 'cloud-inference-not-configured' });
    expect(decideNet(dest('140.82.112.3', 443), policy({ configuredInferenceHosts: [{ host: '140.82.112.3', port: 443 }] }), 'inference').allow).toBe(true);
  });

  it('denies unroutable destinations in every mode', () => {
    for (const ip of ['0.0.0.0', '224.0.0.251', '::']) expect(decideNet(dest(ip), policy({ lanEnabled: true }), 'other')).toMatchObject({ allow: false, code: 'invalid-destination' });
  });
});

describe('planSubnetProbe', () => {
  const iface = (address: string, netmask: string, extra: Partial<{ name: string; internal: boolean; family: string }> = {}) => ({ name: 'eth0', family: 'IPv4', internal: false, address, netmask, ...extra });

  it('covers only the machine\'s own /24, excluding network, broadcast and itself', () => {
    const plan = planSubnetProbe([iface('192.168.1.50', '255.255.255.0')]);
    expect(plan.hosts).toHaveLength(253);
    expect(plan.hosts).not.toContain('192.168.1.50');
    expect(plan.hosts).not.toContain('192.168.1.0');
    expect(plan.hosts).not.toContain('192.168.1.255');
    expect(plan.hosts[0]).toBe('192.168.1.1');
    expect(plan.ports).toEqual([...LAN_PROBE_LIMITS.ports]);
    expect(plan.subnets[0]).toMatchObject({ cidr: '192.168.1.0/24', narrowed: false });
    expect(plan.truncated).toBe(false);
  });

  it('narrows larger subnets to the /24 around the machine and never exceeds 512 hosts', () => {
    const big = planSubnetProbe([iface('10.20.30.40', '255.0.0.0')]);
    expect(big.subnets[0]).toMatchObject({ cidr: '10.20.30.0/24', attachedCidr: '10.0.0.0/8', narrowed: true });
    expect(big.hosts).toHaveLength(253);
    expect(big.hosts.every((h) => h.startsWith('10.20.30.'))).toBe(true);

    const many = planSubnetProbe([iface('192.168.1.2', '255.255.255.0'), iface('192.168.2.2', '255.255.255.0', { name: 'eth1' }), iface('10.0.0.2', '255.255.255.0', { name: 'eth2' })]);
    expect(many.hosts.length).toBe(LAN_PROBE_LIMITS.maxHosts);
    expect(many.truncated).toBe(true);
    expect(planSubnetProbe([iface('192.168.1.2', '255.255.255.0')], { maxHosts: 100_000 }).hosts.length).toBeLessThanOrEqual(512);
    expect(planSubnetProbe([iface('192.168.1.2', '255.255.255.0')], { maxHosts: 10 }).hosts).toHaveLength(10);
  });

  it('refuses public, CGNAT, link-local, loopback and IPv6 interfaces', () => {
    const plan = planSubnetProbe([
      iface('8.8.4.4', '255.255.255.0'), iface('100.100.1.1', '255.192.0.0', { name: 'tailscale0' }), iface('169.254.3.4', '255.255.0.0'),
      iface('127.0.0.1', '255.0.0.0', { internal: true, name: 'lo' }), { name: 'eth0', family: 'IPv6', internal: false, address: 'fd00::5', netmask: 'ffff:ffff:ffff:ffff::' },
    ]);
    expect(plan.hosts).toEqual([]);
    expect(plan.subnets).toEqual([]);
    expect(plan.refused.map((r) => r.subject).join(' ')).toContain('8.8.4.4');
    expect(plan.refused.length).toBe(4); // loopback is skipped silently
  });

  it('only ever yields RFC 1918 hosts and the fixed port list', () => {
    const plan = planSubnetProbe([iface('172.31.255.200', '255.255.255.128'), iface('192.168.0.9', '255.255.255.252')], { ports: [11434, 22, 443, 8000, 3389] });
    expect(plan.hosts.every(isRfc1918)).toBe(true);
    expect(plan.ports).toEqual([11434, 8000]);
    expect(plan.refused.map((r) => r.subject)).toEqual(['port 22', 'port 443', 'port 3389']);
    expect(plan.subnets.map((s) => s.cidr)).toEqual(['172.31.255.128/25', '192.168.0.8/30']);
    expect(plan.hosts.filter((h) => h.startsWith('192.168.0.'))).toEqual(['192.168.0.10']);
  });
});

describe('mDNS codec', () => {
  it('encodes PTR questions', () => {
    const q = encodeMdnsQuery(['_ollama._tcp.local']);
    expect(q[5]).toBe(1); // QDCOUNT
    expect([...q.slice(12, 20)]).toEqual([7, ...new TextEncoder().encode('_ollama')]);
    expect([...q.slice(-4)]).toEqual([0, 12, 0, 1]);
  });

  it('decodes PTR/SRV/TXT/A answers with name compression and joins them into services', () => {
    const enc = new TextEncoder();
    const name = (s: string) => s.split('.').flatMap((l) => [l.length, ...enc.encode(l)]).concat(0);
    const svc = name('_ollama._tcp.local'); // at offset 12
    const header = [0, 0, 0x84, 0, 0, 0, 0, 4, 0, 0, 0, 0];
    const ptrTo = (off: number) => [0xc0, off];
    const rr = (n: number[], type: number, rdata: number[]) => [...n, 0, type, 0, 1, 0, 0, 0, 120, (rdata.length >> 8) & 255, rdata.length & 255, ...rdata];
    const instance = [4, ...enc.encode('gpu1'), ...ptrTo(12)];
    const body: number[] = [];
    body.push(...rr(svc, 12, instance));
    const instOffset = 12 + svc.length + 10; // rdata of the first record
    const host = name('gpu1.local');
    body.push(...rr(ptrTo(instOffset), 33, [0, 0, 0, 0, 0x2c, 0xaa, ...host]));
    body.push(...rr(ptrTo(instOffset), 16, [9, ...enc.encode('api=ollam')]));
    body.push(...rr(host, 1, [192, 168, 1, 77]));
    const records = decodeMdnsResponse(Uint8Array.from([...header, ...body]));
    expect(records.map((r) => r.type)).toEqual(['PTR', 'SRV', 'TXT', 'A']);
    const services = mdnsServicesFromRecords(records);
    expect(services).toEqual([{ instance: 'gpu1._ollama._tcp.local', serviceType: '_ollama._tcp.local', host: 'gpu1.local', port: 11434, addresses: ['192.168.1.77'], txt: ['api=ollam'] }]);
    expect(isInferenceAdvertisement(services[0]!)).toBe(true);
    expect(isInferenceAdvertisement({ instance: 'Printer._http._tcp.local', serviceType: '_http._tcp.local', host: 'p.local', port: 631, addresses: [], txt: [] })).toBe(false);
  });

  it('survives malformed packets', () => {
    expect(decodeMdnsResponse(new Uint8Array(3))).toEqual([]);
    expect(decodeMdnsResponse(Uint8Array.from([0, 0, 0, 0, 0, 0, 0, 5, 0, 0, 0, 0, 0xc0, 0x0c]))).toEqual([]); // pointer loop
    expect(decodeMdnsResponse(Uint8Array.from([0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 3, 97, 98]))).toEqual([]); // truncated name
  });
});

describe('endpoint input', () => {
  it('normalizes host, host:port and URLs', () => {
    expect(normalizeEndpointInput('lilspark')).toBe('http://lilspark:11434');
    expect(normalizeEndpointInput('192.168.1.20:8000')).toBe('http://192.168.1.20:8000');
    expect(normalizeEndpointInput('http://box.lan/v1/')).toBe('http://box.lan/v1');
    expect(normalizeEndpointInput('https://box.lan')).toBe('https://box.lan');
    expect(normalizeEndpointInput('fd00::5')).toBe('http://[fd00::5]:11434');
    expect(normalizeEndpointInput('  ')).toBeNull();
    expect(normalizeEndpointInput('ftp://x')).toBeNull();
    expect(normalizeEndpointInput('http://user:pw@host:1')).toBeNull();
  });
  it('redacts credentials and query strings for logs', () => {
    expect(redactUrl('https://u:p@example.com/a/b?token=abc#x')).toBe('https://example.com/a/b?…');
    expect(redactUrl('not a url')).toBe('(unparseable url)');
  });
});

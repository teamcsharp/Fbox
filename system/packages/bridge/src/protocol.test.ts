/**
 * Framing / packing / identity vectors. Every vector is taken from a reference under vendor/upstream (cited);
 * the references themselves are not needed to run the tests.
 */
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  CMD, ENTER_UPDATE, FORBIDDEN_HOST_COMMANDS, PROTOCOL, SOFT_KEY_ROM, classifyIdentityText, commandName, decodeArmAck, decodeBlockRequest,
  decodeBlockResponse, decodeCapability, decodeFrame, decodeFrameDetailed, decodeIdentityReply, describeMessage, deviceKey, encodeArm,
  encodeBlockRequest, encodeBlockResponse, encodeCapabilityReply, encodeFrame, encodeIdentityQuery, encodeIdentityReply, encodeStageAck,
  expectedLoaderIdentity, frameChecksum, pack7, pairPorts, portNameMatches, readDeviceIdentity, sha256Hex, unpack7, type MidiPortInfo,
} from './index';

const bytes = (hex: string): Uint8Array => Uint8Array.from(hex.trim().split(/\s+/).map((x) => parseInt(x, 16)));

describe('7-bit packing', () => {
  it('packs LSB first exactly like the official updater (WebUpdate.js:154-158)', () => {
    // 00 59 11 … packs to 00 32 45 … — the first bytes of the documented handshake (11-ota-protocol.md:33)
    expect([...pack7([0x00, 0x59, 0x11])]).toEqual([0x00, 0x32, 0x45, 0x00]);
    expect([...pack7([0xff])]).toEqual([0x7f, 0x01]);
    expect([...pack7([])]).toEqual([]);
  });
  it('round-trips every length up to a full block and rejects bad input', () => {
    for (const n of [1, 2, 6, 7, 8, 13, 27, 488, 489, 520, 527]) {
      const src = Uint8Array.from({ length: n }, (_, i) => (i * 37 + n) & 0xff);
      const packed = pack7(src);
      expect(packed.every((b) => b < 0x80)).toBe(true);
      expect(packed.length).toBe(Math.ceil((n * 8) / 7));
      expect([...unpack7(packed)!.subarray(0, n)]).toEqual([...src]);
    }
    expect(unpack7([0x80])).toBeNull(); // bit 7 set
    expect(unpack7([0x7f, 0x7f])).toBeNull(); // non-zero padding bits (WebUpdate.js:172)
  });
});

describe('frames', () => {
  it('identity query is F0 00 32 45 00 00 00 40 7F F7 (11-ota-protocol.md:33; wiki MIDI-and-USB.md:130)', () => {
    expect([...encodeIdentityQuery()]).toEqual([...bytes('F0 00 32 45 00 00 00 40 7F F7')]);
  });
  it('decodes the captured identity reply of a stock unit (11-ota-protocol.md:35)', () => {
    const wire = bytes(`F0 00 32 45 58 01 00 00 23 4D 5A 44 79 05 06 4C 1C ${Array(21).fill('00').join(' ')} 40 05 F7`);
    expect(wire.length).toBe(41); // "34-byte decoded (41-byte packed)"
    const frame = decodeFrame(wire)!;
    expect(frame.command).toBe(CMD.IDENTITY);
    expect(frame.payload.length).toBe(PROTOCOL.IDENTITY_LENGTH);
    expect(decodeIdentityReply(frame.payload)).toMatchObject({ text: 'FM-1_009', flashJedecId: null });
    // and the device-side encoder reproduces the capture byte for byte
    expect([...encodeIdentityReply('FM-1_009')]).toEqual([...wire]);
  });
  it('block requests start F0 00 32 41 41 on the wire (wiki Update-Protocol-and-Installers.md:24)', () => {
    const req = encodeBlockRequest(0x000a6f20, 512); // the address in the vendor log (firmware-sources.md §4)
    expect([...req.subarray(0, 5)]).toEqual([0xf0, 0x00, 0x32, 0x41, 0x41]);
    const frame = decodeFrame(req)!;
    expect(decodeBlockRequest(frame.payload)).toEqual({ tag: 0, address: 0xa6f20, length: 512, kind: 'data' });
  });
  it('the upgrade command and the soft key are the raw documented bytes', () => {
    expect([...ENTER_UPDATE]).toEqual([0xf0, 0x22, 0x24, 0x35, 0x7f, 0xf7]); // WebUpdate.js:427
    expect([...SOFT_KEY_ROM]).toEqual([0xf0, 0x22, 0x24, 0x35, 0x7d, 0xf7]); // fm1_unbrick.py:2043
    expect(describeMessage(ENTER_UPDATE).kind).toBe('enter-update');
    expect(describeMessage(SOFT_KEY_ROM).kind).toBe('soft-key-rom');
  });
  it('a 481-byte answer declares body length 489, not 488 (11-ota-protocol.md:65-69)', () => {
    const data = new Uint8Array(481).fill(0xa5);
    const wire = encodeBlockResponse({ tag: 0, address: 0xab000, length: 481 }, data);
    const raw = unpack7(wire.subarray(1, wire.length - 1))!;
    expect(raw[3]! | (raw[4]! << 8) | (raw[5]! << 16)).toBe(489);
    expect(raw.length).toBe(489 + 7); // "body_length + 7 == decoded_packet_length"
    // the open device implementation accepts exactly this shape (ota.c:254-256): d == len + 15
    expect(raw.length).toBe(481 + 15);
    const back = decodeBlockResponse(decodeFrame(wire)!.payload)!;
    expect(back).toMatchObject({ address: 0xab000, length: 481 });
    expect([...back.data]).toEqual([...data]);
  });
  it('checksum is the inverted byte sum of the payload and does not cover the command (WebUpdate.js:161-173)', () => {
    expect(frameChecksum([])).toBe(0xff);
    expect(frameChecksum([1, 2, 3])).toBe(0xf9);
    const good = encodeFrame(0x30, [1, 2, 3, 4, 5, 6, 7, 8]);
    expect(decodeFrameDetailed(good).ok).toBe(true);
    const bad = good.slice();
    bad[9]! ^= 0x01;
    expect(decodeFrameDetailed(bad)).toEqual({ ok: false, reason: 'bad_checksum' });
    expect(decodeFrameDetailed([0x90, 60, 100])).toEqual({ ok: false, reason: 'not_sysex' });
    expect(decodeFrameDetailed(bytes('F0 7D 46 4D 02 00 00 00 00 00 00 F7'))).toEqual({ ok: false, reason: 'not_this_protocol' });
    // wrong declared length: the device drops it (wiki Update-Protocol-and-Installers.md:34-39); so do we
    const raw = [0, 0x59, 0x30, 9, 0, 0, 1, 2, 3, 4, 5, 6, 7, 8, frameChecksum([1, 2, 3, 4, 5, 6, 7, 8])];
    expect(decodeFrameDetailed([0xf0, ...pack7(raw), 0xf7])).toEqual({ ok: false, reason: 'bad_length' });
  });
  it('refuses payloads longer than the protocol maximum and never builds forbidden commands', () => {
    expect(() => encodeFrame(0x30, new Uint8Array(521))).toThrow(/maximum/);
    expect(encodeFrame(0x30, new Uint8Array(520)).length).toBeLessThanOrEqual(PROTOCOL.MAX_WIRE);
    // Documented but dangerous commands have names and reasons, and no encoder exists for them.
    expect(Object.keys(FORBIDDEN_HOST_COMMANDS).map(Number).sort()).toEqual([0x12, 0x21, 0x22, 0x23, 0x24, 0x25]);
    expect(commandName(0x21)).toBe('stock-bank-begin');
    expect(commandName(0x77)).toBe('unknown(0x77)'); // unknown commands stay unknown
  });
  it('stage-finished requests and their "success" answer (WebUpdate.js:350-352)', () => {
    const q1 = decodeBlockRequest(decodeFrame(encodeBlockRequest(0xe0000000, 8))!.payload)!;
    const q2 = decodeBlockRequest(decodeFrame(encodeBlockRequest(0xf0000000, 8))!.payload)!;
    expect([q1.kind, q2.kind]).toEqual(['stage1-done', 'stage2-done']);
    const ack = decodeBlockResponse(decodeFrame(encodeStageAck(q2))!.payload)!;
    expect(String.fromCharCode(...ack.data)).toBe('success\0');
    expect(ack.address).toBe(0xf0000000);
  });
  it('FM1 Open capability and arm (WebUpdate.js:219-223, 423-425)', () => {
    const build = 'ab'.repeat(32);
    const cap = decodeCapability(decodeFrame(encodeCapabilityReply({ family: 7, state: 0, build }))!.payload)!;
    expect(cap).toEqual({ family: 7, state: 0, loaderKnown: true, blockSize: 512, flashSize: 1048576, build, error: 0 });
    expect(decodeCapability(new Uint8Array(47))).toBeNull();
    const arm = decodeFrame(encodeArm({ family: 7, imageLength: 0x78234, buildId: build }))!;
    expect(arm.command).toBe(CMD.ARM);
    expect([...arm.payload.subarray(0, 6)]).toEqual([1, 7, 0x34, 0x82, 0x07, 0x00]);
    expect(arm.payload.length).toBe(38);
    expect(() => encodeArm({ family: 7, imageLength: 1, buildId: 'abcd' })).toThrow(/32 bytes/);
    expect(decodeArmAck([0])).toEqual({ accepted: true, code: 0 });
    expect(decodeArmAck([3])).toEqual({ accepted: false, code: 3 });
  });
});

describe('identity', () => {
  const reply = (text: string, jedec: number | null = null) => decodeIdentityReply(decodeFrame(encodeIdentityReply(text, jedec))!.payload)!;

  it('classifies documented identities (wiki Update-Protocol-and-Installers.md:181-197; WebUpdate.js:58,149)', () => {
    const table: Array<[string, string, boolean]> = [
      ['FM-1_015', 'stock', false], ['FM-1_016', 'stock', false], ['FM-1_8000014', 'fm1-open', false], ['FM1_OFFICIAL_OPEN', 'fm1-open', false],
      ['FM-1_918', 'felucca-family', false], ['FM-1_900', 'felucca-family', false], ['FM-1_996', 'felucca-family', false],
      ['ota-FM-1_015', 'stock', true], ['ota-FM-1_900', 'felucca-family', true], ['ota-FM1C_0123456789abcdef', 'fm1-open', true],
      ['FM-1_601', 'unknown', false], ['FM-1_700', 'unknown', false], ['SMK-37 Pro_016', 'unknown', false],
    ];
    for (const [text, family, loader] of table) {
      const c = classifyIdentityText(text);
      expect([text, c.family, c.loader]).toEqual([text, family, loader]);
    }
    expect(classifyIdentityText('FM-1_8000014')).toMatchObject({ product: 'FM-1', version: '8000014', recognized: true });
    expect(classifyIdentityText('SMK-37 Pro_016')).toMatchObject({ product: 'SMK-37 Pro', version: '016', recognized: false });
  });

  it('reads a DeviceIdentity from port name + reply, not from USB ids', () => {
    const stock = readDeviceIdentity({ portName: 'FM-1 Midi', reply: reply('FM-1_015') });
    expect(stock).toMatchObject({ product: 'FM-1', firmwareFamily: 'stock', version: '015', loaderState: 'app', confidence: 'high', identityText: 'FM-1_015' });
    expect(stock.hardwareRevisionHints.join(' ')).toMatch(/not reported over MIDI/);

    const loader = readDeviceIdentity({ portName: 'ota-FM-1', reply: reply('ota-FM-1_015') });
    expect(loader).toMatchObject({ loaderState: 'update-loader', confidence: 'high' });

    const felucca = readDeviceIdentity({ portName: 'Felucca', reply: reply('FM-1_918', 0xb36014) });
    expect(felucca.flashJedecId).toBe(0xb36014);
    expect(felucca.hardwareRevisionHints.join(' ')).toMatch(/0xB36014 — UC25HQ80/);

    const other = readDeviceIdentity({ portName: 'USB-Midi', reply: reply('SMK-37 Pro_016') });
    expect(other).toMatchObject({ product: 'SMK-37 Pro', firmwareFamily: 'unknown' });
    expect(other.confidence).not.toBe('high');

    // nothing answered: a port name alone is low confidence; no port is none
    expect(readDeviceIdentity({ portName: 'FM-1 Midi', reply: null })).toMatchObject({ loaderState: 'unknown', confidence: 'low', identityText: null });
    expect(readDeviceIdentity({})).toMatchObject({ confidence: 'none', product: null });
    // ROM mode is recognisable only from a USB id somebody reports: it has no MIDI port
    expect(readDeviceIdentity({ usb: { vid: 0x4c4a, pid: 0x8057 } })).toMatchObject({ loaderState: 'rom', product: null });
    // a USB id never upgrades an unanswered port to "app"
    expect(readDeviceIdentity({ portName: 'FM-1 Midi', usb: { vid: 0x4c4a, pid: 0xc755 } }).loaderState).toBe('unknown');
  });

  it('FM1 Open needs the capability block; an Open-looking identity without it is flagged', () => {
    const cap = decodeCapability(decodeFrame(encodeCapabilityReply({ family: 7, state: 0, build: '11'.repeat(32) }))!.payload)!;
    const open = readDeviceIdentity({ portName: 'FM-1', reply: reply('FM-1_8000014'), capability: cap });
    expect(open).toMatchObject({ firmwareFamily: 'fm1-open', confidence: 'high' });
    expect(open.hardwareRevisionHints.join(' ')).toMatch(/flash size 1048576/);
    expect(readDeviceIdentity({ portName: 'FM-1', reply: reply('FM-1_8000014') }).notes.join(' ')).toMatch(/no capability block/);
  });

  it('rejects malformed identity payloads', () => {
    expect(decodeIdentityReply(new Uint8Array(26))).toBeNull();
    expect(decodeIdentityReply(new Uint8Array(27))).toBeNull(); // empty text
    const p = new Uint8Array(27); p.set([0x46, 0x4d, 0x01]);
    expect(decodeIdentityReply(p)).toBeNull(); // non-printable
  });

  it('port matching and pairing follow the official updater (WebUpdate.js:224-239)', () => {
    for (const n of ['FM-1 Midi', 'FM-1 MIDI 1', 'USB-Midi', 'USB MIDI 2']) expect(portNameMatches(n, 'app')).toBe(true);
    for (const n of ['Sinco-Midi', 'ota-FM-1', 'Felucca Update', 'USB Composite Device MIDI 1']) expect(portNameMatches(n, 'loader')).toBe(true);
    expect(portNameMatches('Launchkey Mini', 'any')).toBe(false);
    const p = (id: string, name: string): MidiPortInfo => ({ id, name, state: 'connected' });
    expect(pairPorts([p('i1', 'FM-1 Midi'), p('i2', 'Launchkey')], [p('o1', 'FM-1 Midi'), p('o2', 'Launchkey')])).toEqual([{ input: p('i1', 'FM-1 Midi'), output: p('o1', 'FM-1 Midi') }]);
    // two outputs with the same name and manufacturer are ambiguous: no pair
    expect(pairPorts([p('i1', 'FM-1 Midi')], [p('o1', 'FM-1 Midi'), p('o2', 'FM-1 Midi')])).toEqual([]);
  });

  it('device keys are filesystem-safe and loader identities are predicted from the package', () => {
    expect(deviceKey({ product: 'FM-1', firmwareFamily: 'stock', identityText: 'FM-1_015' })).toBe('FM-1__stock__FM-1_015');
    expect(deviceKey({ product: '../x', firmwareFamily: 'unknown', identityText: 'a/b\\c' })).toBe('x__unknown__a-b-c');
    expect(expectedLoaderIdentity({ loaderKind: 'vendor', identity: 'FM-1_8000014' })).toBe('ota-FM-1_015');
    expect(expectedLoaderIdentity({ loaderKind: 'felucca-family', identity: 'FM-1_918' })).toBe('ota-FM-1_900');
    expect(expectedLoaderIdentity({ loaderKind: 'unknown', identity: 'FM-1_8000014', buildId: 'cd'.repeat(32) })).toBe(`ota-FM1C_${'cd'.repeat(8)}`);
    expect(expectedLoaderIdentity({ loaderKind: 'unknown', identity: 'FM-1_601' })).toBeNull();
  });
});

describe('sha256', () => {
  it('matches node:crypto on awkward lengths', () => {
    for (const n of [0, 1, 55, 56, 63, 64, 65, 119, 120, 1000, 70000]) {
      const b = Uint8Array.from({ length: n }, (_, i) => (i * 131 + 7) & 0xff);
      expect(sha256Hex(b)).toBe(createHash('sha256').update(b).digest('hex'));
    }
  });
});

/**
 * FM-1 firmware update protocol — wire format (pure TypeScript, no node:/DOM).
 *
 * Everything here is transcribed from documented behaviour; the citation for each fact is next to it.
 * Paths are relative to `vendor/upstream/` (third-party, read-only, never executed or imported):
 *
 *   [WU]   m-vave__fm1_open/sdk/WebUpdate.js            official browser updater (host side)
 *   [RE]   AL-255__FM-1-RE/docs/io/11-ota-protocol.md   reverse-engineered M-UPGRADE protocol (+ hardware notes)
 *   [WIKI] fm1-dev__wiki/docs/Update-Protocol-and-Installers.md, MIDI-and-USB.md, Recovery.md
 *   [OTA]  hugelton__felucca-bsp/chip/ota.c             open device-side implementation of step 1
 *   [LDR]  hugelton__felucca-bsp/loader/ldr_core.c      open device-side implementation of step 2
 *
 * Rule: a command that is not documented in those sources has no encoder here. Several documented commands
 * are deliberately NOT encodable either (see `FORBIDDEN_HOST_COMMANDS`): the frame checksum does not cover
 * the command byte and stock firmware's 0x21 erases a flash sector without any check [WIKI Update-Protocol:239-241].
 */

// ---------------------------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------------------------

export const SYSEX_START = 0xf0;
export const SYSEX_END = 0xf7;

/** "Fixed device protocol: 00 59, 7-bit SysEx packing, USB MIDI only." [WU:3] */
export const FRAME_PREFIX = [0x00, 0x59] as const;

export const PROTOCOL = {
  /** Largest payload the official host builds: 8-byte block header + 512 data bytes [WU:160]. */
  MAX_PAYLOAD: 520,
  /** Largest wire message the official host accepts from the device [WU:165]. */
  MAX_WIRE: 608,
  /** The device pulls at most 512 bytes per request [WU:349]. */
  BLOCK_MAX: 512,
  /** Identity replies are exactly 27 bytes of zero-padded ASCII [WU:255] [OTA:164-180]. */
  IDENTITY_LENGTH: 27,
  /** FM1 Open capability block [WU:219-223]. */
  CAPABILITY_LENGTH: 47,
  /** "Stage finished" pseudo addresses, always requested with length 8 [WU:350-352] [RE:92-99]. */
  STAGE1_DONE: 0xe0000000,
  STAGE2_DONE: 0xf0000000,
  /** FM-1 update family in FM1 Open's capability block [WU:141] (SMK-37 Pro 8, Elite 9 [WIKI Update-Protocol:267]). */
  FAMILY_FM1: 7,
  FLASH_SIZE: 1048576,
} as const;

/** Commands with a documented meaning. Anything else decodes as `unknown`. */
export const CMD = {
  /** Device -> host acknowledgement used by the stock V15 voice-bank restore [WU:389]. */
  ACK: 0x00,
  /** Identity query / reply [WU:252-256] [OTA:5-14]. */
  IDENTITY: 0x11,
  /** Block request (device -> host) and block response (host -> device) [WU:347-367] [RE:52-68]. */
  BLOCK: 0x30,
  /** FM1 Open capability query / reply [WU:303]. NOTE: in a Felucca-family LOADER 0x31 is the fast-install hello [LDR:565]. */
  CAPABILITY: 0x31,
  /** FM1 Open "arm" [WU:424]. NOTE: Felucca-family loaders send 0x32 as a progress note [LDR:566]. */
  ARM: 0x32,
} as const;

/**
 * Documented commands this package refuses to build, with the reason. They exist so that a decoder can
 * name them; there is intentionally no encoder.
 */
export const FORBIDDEN_HOST_COMMANDS: Readonly<Record<number, string>> = {
  0x12: 'm-bootloader "who is answering" probe [WIKI Update-Protocol:234-237]; reply layout is in m-bootloader SPEC §11.6, which is not vendored — not implemented.',
  0x21: 'Stock V15 voice-bank restore "begin" [WU:395]; on some stock versions 0x21 erases a flash sector with no check [WIKI Update-Protocol:239-241]. Never sent.',
  0x22: 'Stock V15 voice-bank restore "write block" [WU:397]. Writes user data; out of scope and never sent.',
  0x23: 'm-bootloader raw flash read [WIKI Update-Protocol:236]; one bit away from stock 0x21 (sector erase). Never sent.',
  0x24: 'm-bootloader CRC-32 of a flash range [WIKI Update-Protocol:236]. Not implemented (layout not vendored).',
  0x25: 'm-bootloader "load and run a RAM app" [WIKI Update-Protocol:237]. Executes code on the device; never sent.',
};

const COMMAND_NAMES: Readonly<Record<number, string>> = {
  [CMD.ACK]: 'ack',
  [CMD.IDENTITY]: 'identity',
  [CMD.BLOCK]: 'block',
  [CMD.CAPABILITY]: 'capability',
  [CMD.ARM]: 'arm',
  0x12: 'mboot-probe',
  0x21: 'stock-bank-begin',
  0x22: 'stock-bank-write',
  0x23: 'mboot-read',
  0x24: 'mboot-crc',
  0x25: 'mboot-run',
};
/** Name of a command byte; `unknown(0xNN)` for anything not documented. */
export function commandName(command: number): string {
  return COMMAND_NAMES[command] ?? `unknown(0x${command.toString(16).padStart(2, '0')})`;
}

/**
 * Raw (unframed) messages.
 *   ENTER_UPDATE  "Upgrade command (host->device, same bytes for step 1 and step 2)" [RE:38-39] [WU:427,432]
 *   SOFT_KEY_ROM  running stock/Felucca firmware enters the mask-ROM download mode [WIKI MIDI-and-USB:128]
 *                 [Quixotic7__MvaveFM1Unbricker/fm1_unbrick.py:2043]. FM1box never sends it automatically:
 *                 it takes the device off MIDI and into a mode only an external tool can use.
 */
export const ENTER_UPDATE: Uint8Array = Uint8Array.from([0xf0, 0x22, 0x24, 0x35, 0x7f, 0xf7]);
export const SOFT_KEY_ROM: Uint8Array = Uint8Array.from([0xf0, 0x22, 0x24, 0x35, 0x7d, 0xf7]);

/** ASCII "success\0" — the host's answer to a stage-finished request [WU:352]. */
export const SUCCESS_PAYLOAD: Uint8Array = Uint8Array.from([115, 117, 99, 99, 101, 115, 115, 0]);

// ---------------------------------------------------------------------------------------------
// 7-bit packing
// ---------------------------------------------------------------------------------------------

/** 8-to-7 bit packing, least significant bit first [WU:154-158] [OTA:93-108]. */
export function pack7(bytes: ArrayLike<number>): Uint8Array {
  const out = new Uint8Array(Math.ceil((bytes.length * 8) / 7));
  let bits = 0;
  let value = 0;
  let o = 0;
  for (let i = 0; i < bytes.length; i++) {
    value |= (bytes[i]! & 0xff) << bits;
    bits += 8;
    while (bits >= 7) {
      out[o++] = value & 0x7f;
      value >>>= 7;
      bits -= 7;
    }
  }
  if (bits) out[o++] = value & 0x7f;
  return out.subarray(0, o);
}

/**
 * Inverse of pack7. Returns null when a byte has bit 7 set or the padding bits are not zero — the same
 * strictness as the official parser [WU:166-172].
 */
export function unpack7(bytes: ArrayLike<number>): Uint8Array | null {
  const out = new Uint8Array(Math.floor((bytes.length * 7) / 8));
  let bits = 0;
  let value = 0;
  let o = 0;
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i]!;
    if (b > 0x7f) return null;
    value |= b << bits;
    bits += 7;
    if (bits >= 8) {
      out[o++] = value & 0xff;
      value >>>= 8;
      bits -= 8;
    }
  }
  if (bits >= 7 || value !== 0) return null;
  return out.subarray(0, o);
}

/** 8-bit inverted sum over the payload [WU:161-162] [OTA:142-146]. The command byte is NOT covered. */
export function frameChecksum(payload: ArrayLike<number>): number {
  let sum = 0;
  for (let i = 0; i < payload.length; i++) sum = (sum + payload[i]!) & 0xff;
  return ~sum & 0xff;
}

// ---------------------------------------------------------------------------------------------
// Frames
// ---------------------------------------------------------------------------------------------

export class ProtocolError extends Error {
  constructor(readonly code: 'payload_too_long' | 'forbidden_command' | 'bad_argument', message: string) {
    super(message);
    this.name = 'ProtocolError';
  }
}

/**
 * `F0 pack7(00 59 cmd len24 payload ~sum) F7` [WU:159-163] [RE:52-60].
 * The 24-bit length is the exact payload length: "The device requires body_length + 7 == decoded_packet_length"
 * [RE:62-63]; a 481-byte block therefore declares 489, not 488 [RE:65-69].
 */
export function encodeFrame(command: number, payload: ArrayLike<number> = []): Uint8Array {
  if (!Number.isInteger(command) || command < 0 || command > 0xff) throw new ProtocolError('bad_argument', `Invalid command byte ${command}.`);
  if (payload.length > PROTOCOL.MAX_PAYLOAD) throw new ProtocolError('payload_too_long', `Payload is ${payload.length} bytes; the protocol maximum is ${PROTOCOL.MAX_PAYLOAD}.`);
  const n = payload.length;
  const raw = new Uint8Array(7 + n);
  raw[0] = FRAME_PREFIX[0];
  raw[1] = FRAME_PREFIX[1];
  raw[2] = command;
  raw[3] = n & 0xff;
  raw[4] = (n >> 8) & 0xff;
  raw[5] = (n >> 16) & 0xff;
  for (let i = 0; i < n; i++) raw[6 + i] = payload[i]! & 0xff;
  raw[6 + n] = frameChecksum(payload);
  const packed = pack7(raw);
  const out = new Uint8Array(packed.length + 2);
  out[0] = SYSEX_START;
  out.set(packed, 1);
  out[out.length - 1] = SYSEX_END;
  return out;
}

export type FrameRejection = 'not_sysex' | 'too_short' | 'too_long' | 'bad_7bit' | 'not_this_protocol' | 'bad_length' | 'bad_checksum';

export interface Frame {
  command: number;
  payload: Uint8Array;
}
export type FrameDecode = { ok: true; frame: Frame } | { ok: false; reason: FrameRejection };

/** Decode one complete SysEx message. Mirrors the official parser [WU:164-175], but says why a frame was rejected. */
export function decodeFrameDetailed(bytes: ArrayLike<number> | null | undefined, opts: { maxWire?: number } = {}): FrameDecode {
  if (!bytes || bytes.length < 2 || bytes[0] !== SYSEX_START || bytes[bytes.length - 1] !== SYSEX_END) return { ok: false, reason: 'not_sysex' };
  if (bytes.length < 10) return { ok: false, reason: 'too_short' };
  if (bytes.length > (opts.maxWire ?? PROTOCOL.MAX_WIRE)) return { ok: false, reason: 'too_long' };
  const raw = unpack7(Array.prototype.slice.call(bytes, 1, bytes.length - 1));
  if (!raw) return { ok: false, reason: 'bad_7bit' };
  if (raw.length < 7 || raw[0] !== FRAME_PREFIX[0] || raw[1] !== FRAME_PREFIX[1]) return { ok: false, reason: 'not_this_protocol' };
  const declared = raw[3]! | (raw[4]! << 8) | (raw[5]! << 16);
  if (declared !== raw.length - 7) return { ok: false, reason: 'bad_length' };
  const payload = raw.slice(6, raw.length - 1);
  if (frameChecksum(payload) !== raw[raw.length - 1]) return { ok: false, reason: 'bad_checksum' };
  return { ok: true, frame: { command: raw[2]!, payload } };
}
export function decodeFrame(bytes: ArrayLike<number> | null | undefined, opts?: { maxWire?: number }): Frame | null {
  const r = decodeFrameDetailed(bytes, opts);
  return r.ok ? r.frame : null;
}

// ---------------------------------------------------------------------------------------------
// Little-endian helpers
// ---------------------------------------------------------------------------------------------

export function le(bytes: ArrayLike<number>, at: number, n: number): number {
  let v = 0;
  for (let i = 0; i < n; i++) v += bytes[at + i]! * 2 ** (i * 8);
  return v;
}
function putLe(out: Uint8Array, at: number, n: number, value: number): void {
  let v = value;
  for (let i = 0; i < n; i++) {
    out[at + i] = v % 256;
    v = Math.floor(v / 256);
  }
}
export function bytesToHex(bytes: ArrayLike<number>): string {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += bytes[i]!.toString(16).padStart(2, '0');
  return s;
}
export function hexToBytes(hex: string): Uint8Array {
  if (!/^(?:[0-9a-fA-F]{2})*$/.test(hex)) throw new ProtocolError('bad_argument', 'Not a hex string.');
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}
function asciiZ(bytes: ArrayLike<number>): string {
  let s = '';
  for (let i = 0; i < bytes.length && bytes[i] !== 0; i++) s += String.fromCharCode(bytes[i]!);
  return s;
}

// ---------------------------------------------------------------------------------------------
// 0x11 identity
// ---------------------------------------------------------------------------------------------

/**
 * Identity query. The plain query is `F0 00 32 45 00 00 00 40 7F F7` on the wire [RE:33] [WIKI MIDI-and-USB:130].
 * `full`: one-byte body 01 — felucca-bsp firmwares answer their whole identity only to this form; stock
 * firmware and update loaders do not answer it [OTA:5-14] [WIKI Update-Protocol:204-211].
 */
export function encodeIdentityQuery(full = false): Uint8Array {
  return encodeFrame(CMD.IDENTITY, full ? [1] : []);
}

export interface IdentityReply {
  /** ASCII up to the first zero, e.g. "FM-1_015", "FM-1_8000014", "ota-FM-1_015" [WU:57,255]. */
  text: string;
  /**
   * Bytes 24..26: the flash's JEDEC id, big-endian, on felucca-bsp based firmware (0 = not read) [OTA:176-179]
   * [WIKI Update-Protocol:213-217]. null when zero or when the text runs into those bytes.
   */
  flashJedecId: number | null;
  raw: Uint8Array;
}

/** Decode a 0x11 reply payload: exactly 27 bytes, printable ASCII then zeros [WU:255]. */
export function decodeIdentityReply(payload: ArrayLike<number>): IdentityReply | null {
  if (payload.length !== PROTOCOL.IDENTITY_LENGTH) return null;
  const text = asciiZ(payload);
  if (text.length < 1 || !/^[\x20-\x7e]+$/.test(text)) return null;
  // Text must be followed only by zeros up to byte 24 (bytes 24..26 may carry the JEDEC id).
  for (let i = text.length; i < Math.min(24, payload.length); i++) if (payload[i] !== 0) return null;
  let flashJedecId: number | null = null;
  if (text.length < 24) {
    const id = (payload[24]! << 16) | (payload[25]! << 8) | payload[26]!;
    flashJedecId = id === 0 ? null : id;
  }
  return { text, flashJedecId, raw: Uint8Array.from(payload as ArrayLike<number>) };
}

/** Device side (simulator): build a 27-byte identity payload. */
export function encodeIdentityReply(text: string, flashJedecId: number | null = null): Uint8Array {
  if (!/^[\x20-\x7e]{1,27}$/.test(text)) throw new ProtocolError('bad_argument', 'Identity must be 1..27 printable ASCII characters.');
  const p = new Uint8Array(PROTOCOL.IDENTITY_LENGTH);
  for (let i = 0; i < text.length; i++) p[i] = text.charCodeAt(i);
  if (flashJedecId && text.length < 24) {
    p[24] = (flashJedecId >> 16) & 0xff;
    p[25] = (flashJedecId >> 8) & 0xff;
    p[26] = flashJedecId & 0xff;
  }
  return encodeFrame(CMD.IDENTITY, p);
}

// ---------------------------------------------------------------------------------------------
// 0x31 capability / 0x32 arm (FM1 Open only)
// ---------------------------------------------------------------------------------------------

export function encodeCapabilityQuery(): Uint8Array {
  return encodeFrame(CMD.CAPABILITY, []);
}

export interface Capability {
  /** Update family: 7 = FM-1 [WU:141]. */
  family: number;
  /** 0 = idle; anything else = "device is processing another update" [WU:315]. */
  state: number;
  /** data[7] === 1; the official host refuses anything else ("unknown update program") [WU:221]. */
  loaderKnown: boolean;
  blockSize: number;
  flashSize: number;
  /** 32-byte build hash of the installed firmware, hex [WU:222]. */
  build: string;
  /** Last update error code; meaning of the values is not documented. */
  error: number;
}

/** 47 bytes: "FMC1", version 1, family, state, loader flag, block size, flash size, build hash, error [WU:219-223]. */
export function decodeCapability(payload: ArrayLike<number>): Capability | null {
  if (payload.length !== PROTOCOL.CAPABILITY_LENGTH) return null;
  if (asciiZ(Array.prototype.slice.call(payload, 0, 4)) !== 'FMC1' || payload[4] !== 1) return null;
  return {
    family: payload[5]!,
    state: payload[6]!,
    loaderKnown: payload[7] === 1,
    blockSize: le(payload, 8, 2),
    flashSize: le(payload, 10, 4),
    build: bytesToHex(Array.prototype.slice.call(payload, 14, 46)),
    error: payload[46]!,
  };
}
/** Device side (simulator). */
export function encodeCapabilityReply(c: { family: number; state: number; build: string; error?: number; loaderKnown?: boolean; blockSize?: number; flashSize?: number }): Uint8Array {
  const p = new Uint8Array(PROTOCOL.CAPABILITY_LENGTH);
  p.set([0x46, 0x4d, 0x43, 0x31, 1, c.family, c.state, c.loaderKnown === false ? 0 : 1]);
  putLe(p, 8, 2, c.blockSize ?? PROTOCOL.BLOCK_MAX);
  putLe(p, 10, 4, c.flashSize ?? PROTOCOL.FLASH_SIZE);
  p.set(hexToBytes(c.build).subarray(0, 32), 14);
  p[46] = c.error ?? 0;
  return encodeFrame(CMD.CAPABILITY, p);
}

/** Arm an FM1 Open device for one specific package: `[1, family, imageLength LE32, 32-byte build id]` [WU:423-424]. */
export function encodeArm(a: { family: number; imageLength: number; buildId: string }): Uint8Array {
  const tag = hexToBytes(a.buildId);
  if (tag.length !== 32) throw new ProtocolError('bad_argument', 'The build id must be 32 bytes (64 hex characters).');
  const p = new Uint8Array(6 + 32);
  p[0] = 1;
  p[1] = a.family;
  putLe(p, 2, 4, a.imageLength);
  p.set(tag, 6);
  return encodeFrame(CMD.ARM, p);
}
/** Arm acknowledgement: one byte, 0 = accepted; anything else = "device refuses this package" [WU:425]. */
export function decodeArmAck(payload: ArrayLike<number>): { accepted: boolean; code: number } | null {
  if (payload.length !== 1) return null;
  return { accepted: payload[0] === 0, code: payload[0]! };
}

// ---------------------------------------------------------------------------------------------
// 0x30 block pull
// ---------------------------------------------------------------------------------------------

export interface BlockRequest {
  /** First payload byte; "flash_type" in [RE:57]. The host echoes it [WU:367]. */
  tag: number;
  /** Byte offset into the de-slotted package image, or a stage-finished pseudo address. */
  address: number;
  length: number;
  kind: 'data' | 'stage1-done' | 'stage2-done';
}

/** 8 bytes: `[tag, address LE32, length LE24]` [WU:347-348] [RE:56-58]. */
export function decodeBlockRequest(payload: ArrayLike<number>): BlockRequest | null {
  if (payload.length !== 8) return null;
  const address = le(payload, 1, 4);
  const length = le(payload, 5, 3);
  const kind = address === PROTOCOL.STAGE1_DONE ? 'stage1-done' : address === PROTOCOL.STAGE2_DONE ? 'stage2-done' : 'data';
  return { tag: payload[0]!, address, length, kind };
}
/** Device side (simulator). */
export function encodeBlockRequest(address: number, length: number, tag = 0): Uint8Array {
  const p = new Uint8Array(8);
  p[0] = tag;
  putLe(p, 1, 4, address);
  putLe(p, 5, 3, length);
  return encodeFrame(CMD.BLOCK, p);
}

/**
 * Host answer: the 8 request bytes echoed, then exactly `length` data bytes [WU:367] [OTA:254-259].
 * The device drops an answer whose declared length is wrong and the install stalls [WIKI Update-Protocol:34-39].
 */
export function encodeBlockResponse(req: Pick<BlockRequest, 'tag' | 'address' | 'length'>, data: ArrayLike<number>): Uint8Array {
  if (data.length !== req.length) throw new ProtocolError('bad_argument', `Block answer carries ${data.length} bytes but ${req.length} were requested.`);
  if (req.length < 1 || req.length > PROTOCOL.BLOCK_MAX) throw new ProtocolError('bad_argument', `Block length ${req.length} is outside 1..${PROTOCOL.BLOCK_MAX}.`);
  const p = new Uint8Array(8 + data.length);
  p[0] = req.tag;
  putLe(p, 1, 4, req.address);
  putLe(p, 5, 3, req.length);
  for (let i = 0; i < data.length; i++) p[8 + i] = data[i]!;
  return encodeFrame(CMD.BLOCK, p);
}
/** Host answer to a stage-finished request: the request echoed + "success\0" [WU:352]. */
export function encodeStageAck(req: Pick<BlockRequest, 'tag' | 'address' | 'length'>): Uint8Array {
  return encodeBlockResponse({ tag: req.tag, address: req.address, length: 8 }, SUCCESS_PAYLOAD);
}
/** Device side (simulator): decode a host answer. */
export function decodeBlockResponse(payload: ArrayLike<number>): { tag: number; address: number; length: number; data: Uint8Array } | null {
  if (payload.length < 9) return null;
  const length = le(payload, 5, 3);
  if (payload.length !== 8 + length) return null;
  return { tag: payload[0]!, address: le(payload, 1, 4), length, data: Uint8Array.from(Array.prototype.slice.call(payload, 8)) };
}

// ---------------------------------------------------------------------------------------------
// Generic description (logs / evidence)
// ---------------------------------------------------------------------------------------------

export interface MessageDescription {
  kind: 'frame' | 'enter-update' | 'soft-key-rom' | 'other-sysex' | 'non-sysex' | 'rejected';
  command?: number;
  commandName?: string;
  payloadLength?: number;
  reason?: FrameRejection;
  summary: string;
}

const sameBytes = (a: ArrayLike<number>, b: ArrayLike<number>): boolean => {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
};

/** One-line, JSON-safe description of any MIDI message for evidence logs. Never throws. */
export function describeMessage(bytes: ArrayLike<number>): MessageDescription {
  if (sameBytes(bytes, ENTER_UPDATE)) return { kind: 'enter-update', summary: 'enter update mode (F0 22 24 35 7F F7)' };
  if (sameBytes(bytes, SOFT_KEY_ROM)) return { kind: 'soft-key-rom', summary: 'soft key: enter mask-ROM download mode (F0 22 24 35 7D F7)' };
  const r = decodeFrameDetailed(bytes);
  if (!r.ok) {
    if (r.reason === 'not_sysex') return { kind: 'non-sysex', summary: `non-SysEx message (${bytes.length} bytes)` };
    if (r.reason === 'not_this_protocol' || r.reason === 'too_short') return { kind: 'other-sysex', summary: `other SysEx (${bytes.length} bytes)` };
    return { kind: 'rejected', reason: r.reason, summary: `rejected frame: ${r.reason} (${bytes.length} bytes)` };
  }
  const { command, payload } = r.frame;
  let summary = `${commandName(command)} len=${payload.length}`;
  if (command === CMD.BLOCK) {
    const q = decodeBlockRequest(payload.subarray(0, 8));
    if (q) summary = `block ${payload.length === 8 ? 'request' : 'answer'} addr=0x${q.address.toString(16).padStart(8, '0')} len=${q.length}${q.kind !== 'data' ? ` (${q.kind})` : ''}`;
  } else if (command === CMD.IDENTITY && payload.length === PROTOCOL.IDENTITY_LENGTH) {
    summary = `identity "${asciiZ(payload)}"`;
  }
  return { kind: 'frame', command, commandName: commandName(command), payloadLength: payload.length, summary };
}

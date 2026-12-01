/**
 * JSON-lines protocol of the native mask-ROM helper `fm1box-usb` (docs/device-io-design.md §3.3-3.5, §3.10).
 * Pure: no `node:` module, no DOM. Every line the helper writes is UNTRUSTED and is validated here.
 *
 * The helper is READ-ONLY by construction: its CDB gate has no erase or write constructor (§3.6) and any command
 * named `write.*` / `erase.*` answers `E_WRITE_NOT_COMPILED`. This file therefore has no write command either.
 */
import { z } from 'zod';

/** Protocol version this client speaks (§3.4 `proto`). */
export const HELPER_PROTO = 1;
/** The helper's name in its hello (§3.4). */
export const HELPER_NAME = 'fm1box-usb';
/** Size limits of the protocol and the device (§3.3, §3.5, §3.6). */
export const HELPER_LIMITS = {
  maxLine: 65536, maxDataEventBytes: 24576, minChunk: 16, maxChunk: 512,
  flashBytes: 0x100000, blockBytes: 4096, loaderAddr: 0x01c02000,
} as const;
/**
 * The only RAM loader accepted: JieLi's wl82loader.bin as pinned by both reference tools
 * (`fm1_rescue.py:48-50`, `fm1_unbrick.py:141-145`). The operator supplies the file; FM1box never ships it.
 */
export const REFERENCE_LOADER = {
  sha256: 'd41da6126760c9d66660bcc0cac8d27d221806c5e369a8036921efe68dca5376', bytes: 24064,
} as const;
/** The seven opcodes the helper can construct (§3.6). Anything else has no constructor. */
export const HELPER_OPCODES = ['00', '12', 'FB06', 'FB08', 'FC09', 'FC0A', 'FD05'] as const;
/** USB id and INQUIRY strings of the JieLi chip family in download mode (§2.1: the family, not the FM-1). */
export const HELPER_EXPECT = { usb: '4c4a:8057', vendor: 'WL82', product: 'UBOOT1.00' } as const;
/** Flash JEDEC ids known on FM-1 units and the FM-1 chip key (§3.4). */
export const HELPER_FLASH_IDS = ['0x856014', '0xB36014'] as const;
export const HELPER_CHIP_KEY = '0x980F';

/** The 40 error codes of §3.10, in the same order. */
export const HELPER_ERROR_CODES = [
  'E_BAD_REQUEST', 'E_UNKNOWN_CMD', 'E_LINE_TOO_LONG', 'E_BUSY', 'E_NO_SESSION', 'E_CANCELLED', 'E_INTERNAL',
  'E_UNSUPPORTED_OS', 'E_NO_SG_DRIVER', 'E_PRIVILEGE', 'E_PRIVILEGE_RAWIO', 'E_ELEVATION_DECLINED', 'E_ELEVATION_UNSUPPORTED', 'E_ELEVATION_FAILED', 'E_SELF_HASH',
  'E_NO_DEVICE', 'E_AMBIGUOUS_DEVICE', 'E_PATH_REJECTED', 'E_NOT_USB_FM1', 'E_OPEN_FAILED', 'E_DEVICE_BUSY', 'E_IDENTITY_MISMATCH', 'E_IDENTITY_CHANGED',
  'E_LOADER_REJECTED', 'E_LOADER_START', 'E_ECHO_MISMATCH', 'E_CHIP_KEY', 'E_FLASH_ID',
  'E_RANGE', 'E_CHUNK', 'E_SHORT_READ', 'E_IO', 'E_SCSI_STATUS', 'E_TIMEOUT', 'E_DEVICE_LOST', 'E_VERIFY_MISMATCH', 'E_OPCODE_FORBIDDEN',
  'E_SIM_ONLY', 'E_SIM_BUILD', 'E_WRITE_NOT_COMPILED',
] as const;
/** One of the helper's error codes. */
export type HelperErrorCode = (typeof HELPER_ERROR_CODES)[number];
/** Error codes the helper marks retryable (§3.10). */
export const HELPER_RETRYABLE: readonly HelperErrorCode[] = ['E_BUSY', 'E_NO_DEVICE', 'E_DEVICE_BUSY', 'E_TIMEOUT'];

/** The 13 commands of §3.5. There is no write or erase command. */
export const HELPER_COMMANDS = ['ping', 'describe', 'selftest', 'list', 'identify', 'open', 'read', 'verify', 'status', 'cancel', 'close', 'quit', 'elevate'] as const;
/** One of the helper's commands. */
export type HelperCommand = (typeof HELPER_COMMANDS)[number];

const u32 = z.number().int().min(0).max(0xffffffff);
const hex64 = z.string().regex(/^[0-9a-f]{64}$/);

/** The helper's first line (§3.4). Strict: unknown keys are rejected. */
export interface HelperHello {
  ev: 'hello'; proto: number; helper: string; version: string; os: 'windows' | 'linux' | 'macos';
  arch: 'x86_64' | 'aarch64'; backend: 'scsi-passthrough' | 'sim' | 'unsupported'; role: 'direct' | 'elevated-worker';
  features: string[]; elevated: boolean; can_elevate: boolean; write_compiled: boolean;
  expect: { usb: string; vendor: string; product: string }; opcodes: string[];
  loader_allow: Array<{ sha256: string; bytes: number }>; flash_ids: string[]; chip_key: string;
  max_chunk: number; validated_on_hardware: boolean; token?: string;
}
/** Schema of {@link HelperHello}. */
export const HelloSchema: z.ZodType<HelperHello> = z.strictObject({
  ev: z.literal('hello'), proto: z.number().int(), helper: z.string().max(64), version: z.string().max(32),
  os: z.enum(['windows', 'linux', 'macos']), arch: z.enum(['x86_64', 'aarch64']), backend: z.enum(['scsi-passthrough', 'sim', 'unsupported']),
  role: z.enum(['direct', 'elevated-worker']), features: z.array(z.string().max(32)).max(16), elevated: z.boolean(), can_elevate: z.boolean(),
  write_compiled: z.boolean(), expect: z.strictObject({ usb: z.string().max(16), vendor: z.string().max(16), product: z.string().max(32) }),
  opcodes: z.array(z.string().max(8)).max(64), loader_allow: z.array(z.strictObject({ sha256: hex64, bytes: u32 })).max(8),
  flash_ids: z.array(z.string().max(16)).max(16), chip_key: z.string().max(16), max_chunk: u32, validated_on_hardware: z.boolean(),
  token: hex64.optional(),
});

/** Error object of a failed reply (§3.3). */
export interface HelperErrorBody {
  code: string; message: string; hint?: string; retryable?: boolean; os_error?: number; scsi_status?: number; sense?: string; details?: Record<string, unknown>;
}
const ErrorBodySchema: z.ZodType<HelperErrorBody> = z.object({
  code: z.string().max(64), message: z.string().max(4000), hint: z.string().max(4000).optional(), retryable: z.boolean().optional(),
  os_error: z.number().int().optional(), scsi_status: z.number().int().optional(), sense: z.string().max(256).optional(), details: z.record(z.string(), z.unknown()).optional(),
});
/** A terminal reply: `{id, ok:true, result}` or `{id, ok:false, error}` (§3.3). */
export type HelperReply = { id: number; ok: true; result: Record<string, unknown> } | { id: number; ok: false; error: HelperErrorBody };
/** Schema of {@link HelperReply}. */
export const ReplySchema: z.ZodType<HelperReply> = z.union([
  z.strictObject({ id: u32, ok: z.literal(true), result: z.record(z.string(), z.unknown()) }),
  z.strictObject({ id: u32, ok: z.literal(false), error: ErrorBodySchema }),
]);
/** Progress event of a running command (§3.3). */
export interface HelperProgress { id: number; ev: 'progress'; phase: 'loader-upload' | 'read' | 'verify'; done: number; total: number }
/** Schema of {@link HelperProgress}. */
export const ProgressEventSchema: z.ZodType<HelperProgress> = z.strictObject({ id: u32, ev: z.literal('progress'), phase: z.enum(['loader-upload', 'read', 'verify']), done: u32, total: u32 });
/** Data event of a running `read` (§3.3): contiguous, ascending, at most 24,576 bytes. */
export interface HelperDataEvent { id: number; ev: 'data'; offset: number; len: number; b64: string }
/** Schema of {@link HelperDataEvent}. */
export const DataEventSchema: z.ZodType<HelperDataEvent> = z.strictObject({ id: u32, ev: z.literal('data'), offset: u32, len: z.number().int().min(1).max(HELPER_LIMITS.maxDataEventBytes), b64: z.string().max(32800) });
/** Unsolicited events (§3.3). */
export type HelperUnsolicited =
  | { ev: 'log'; level: 'info' | 'warn'; msg: string }
  | { ev: 'device_lost'; session: string; reason: string }
  | { ev: 'fatal'; code: string; message: string };
const UnsolicitedSchema: z.ZodType<HelperUnsolicited> = z.union([
  z.strictObject({ ev: z.literal('log'), level: z.enum(['info', 'warn']), msg: z.string().max(4000) }),
  z.strictObject({ ev: z.literal('device_lost'), session: z.string().max(32), reason: z.string().max(4000) }),
  z.strictObject({ ev: z.literal('fatal'), code: z.string().max(64), message: z.string().max(4000) }),
]);

/** A discovered download-mode disk (§3.5 `list`). Metadata only. */
export interface HelperCandidate { path: string; instance: string; usb: { vid: string; pid: string }; os_vendor: string; os_product: string; source: 'setupapi' | 'sysfs' | 'sim' }
const CandidateSchema: z.ZodType<HelperCandidate> = z.object({
  path: z.string().max(1024), instance: z.string().max(1024), usb: z.object({ vid: z.string().max(8), pid: z.string().max(8) }),
  os_vendor: z.string().max(64), os_product: z.string().max(64), source: z.enum(['setupapi', 'sysfs', 'sim']),
});

/** Result schemas per command (§3.5). Unknown extra fields are dropped. */
/** `list`: download-mode disks from OS metadata only. */
export const ListResultSchema = z.object({ devices: z.array(CandidateSchema).max(64), other_disks_skipped: u32, scsi_commands_sent: u32, handles_opened: u32 });
/** `identify`: one standard INQUIRY to the single candidate. */
export const IdentifyResultSchema = z.object({ path: z.string().max(1024), instance: z.string().max(1024), vendor: z.string().max(16), product: z.string().max(32), revision: z.string().max(16), match: z.boolean() });
/** `open`: session after INQUIRY, loader upload and start, chip key and flash id checks. */
export const OpenResultSchema = z.object({
  session: z.string().max(32), path: z.string().max(1024), instance: z.string().max(1024), vendor: z.string().max(16), product: z.string().max(32), revision: z.string().max(16),
  chip_key: z.string().max(16), flash: z.object({ type: u32, jedec: z.string().max(16), bytes: u32 }), io_max: u32,
  loader: z.object({ sha256: hex64, bytes: u32, blocks: u32 }), keepalive: z.object({ opcode: z.string().max(8), interval_ms: u32 }),
});
/** `read`: one pass over a range, with the helper's SHA-256 and the comparison with the previous pass. */
export const ReadResultSchema = z.object({
  offset: u32, length: u32, sha256: hex64, cdbs: u32, elapsed_ms: u32, pass: u32, matches_previous_pass: z.boolean().nullable(), mismatch_blocks: z.array(u32).max(256),
});
/** `verify`: re-read and compare (not used by the default extraction flow). */
export const VerifyResultSchema = z.object({ match: z.boolean(), sha256: hex64, diff_bytes: u32, first_diff: u32.nullable(), mismatch_blocks: z.array(u32).max(256) });
/** `status`: session, keepalive and CDB counters. */
export const StatusResultSchema = z.object({
  session: z.object({ id: z.string().max(32), instance: z.string().max(1024), passes: u32, verified_full_sha256: hex64.nullable() }).nullable(),
  keepalive: z.object({ opcode: z.string().max(8), sent: u32, failed: u32 }), cdb_counts: z.record(z.string(), u32), role: z.enum(['direct', 'elevated-worker']),
});
/** `elevate`: UAC relaunch of the helper (Windows). */
export const ElevateResultSchema = z.object({ launched: z.boolean(), pid: u32.optional(), already_elevated: z.boolean().optional() });
/** `selftest`: the helper's own vectors (CRC, SHA-256, base64, cipher, CDBs, layouts). */
export const SelftestResultSchema = z.object({ ok: z.boolean(), checks: z.array(z.object({ name: z.string().max(64), ok: z.boolean() })).max(64) });
/** `describe`: the helper's command, error-code and opcode tables. */
export const DescribeResultSchema = z.object({ proto: z.number().int(), commands: z.array(z.string().max(32)).max(64), error_codes: z.array(z.string().max(64)).max(128), opcodes: z.array(z.string().max(8)).max(64) });
const EmptySchema = z.object({});
const CancelResultSchema = z.object({ cancelled: z.boolean() });
const CloseResultSchema = z.object({ closed: z.boolean(), note: z.string().max(400).optional() });

/** Request fields per command, exactly as §3.5. */
export interface HelperArgs {
  ping: Record<string, never>;
  describe: Record<string, never>;
  selftest: Record<string, never>;
  list: Record<string, never>;
  identify: Record<string, never>;
  open: { loader_b64: string; expect_instance: string | null; keepalive?: 'fc0a' | 'tur' };
  read: { session: string; offset: number; length: number; chunk: number; emit: boolean };
  verify: { session: string; offset: number; length: number; chunk: number; sha256: string };
  status: Record<string, never>;
  cancel: { target: number };
  close: { session: string };
  quit: Record<string, never>;
  elevate: { pipe: string; token: string; self_sha256: string };
}
/** Result type per command, exactly as §3.5. */
export interface HelperResults {
  ping: Record<string, never>;
  describe: z.infer<typeof DescribeResultSchema>;
  selftest: z.infer<typeof SelftestResultSchema>;
  list: z.infer<typeof ListResultSchema>;
  identify: z.infer<typeof IdentifyResultSchema>;
  open: z.infer<typeof OpenResultSchema>;
  read: z.infer<typeof ReadResultSchema>;
  verify: z.infer<typeof VerifyResultSchema>;
  status: z.infer<typeof StatusResultSchema>;
  cancel: { cancelled: boolean };
  close: { closed: boolean; note?: string };
  quit: Record<string, never>;
  elevate: z.infer<typeof ElevateResultSchema>;
}
/** Result schema for each command. */
export const RESULT_SCHEMAS: { [C in HelperCommand]: z.ZodType<unknown> } = {
  ping: EmptySchema, describe: DescribeResultSchema, selftest: SelftestResultSchema, list: ListResultSchema, identify: IdentifyResultSchema,
  open: OpenResultSchema, read: ReadResultSchema, verify: VerifyResultSchema, status: StatusResultSchema, cancel: CancelResultSchema,
  close: CloseResultSchema, quit: EmptySchema, elevate: ElevateResultSchema,
};

/** Default client timeouts per command in ms (§4.3). */
export const HELPER_TIMEOUTS: { [C in HelperCommand]: number } = {
  ping: 2000, describe: 2000, selftest: 10_000, list: 5000, identify: 10_000, open: 30_000, read: 300_000, verify: 300_000,
  status: 2000, cancel: 2000, close: 5000, quit: 1000, elevate: 90_000,
};

/** One parsed helper line. */
export type HelperLine =
  | { kind: 'hello'; hello: HelperHello }
  | { kind: 'reply'; reply: HelperReply }
  | { kind: 'progress'; event: HelperProgress }
  | { kind: 'data'; event: HelperDataEvent }
  | { kind: 'unsolicited'; event: HelperUnsolicited };

/** Thrown by {@link parseHelperLine}: the line violates the protocol. */
export class HelperProtocolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'HelperProtocolError';
  }
}

/** Byte length of a string as UTF-8, without TextEncoder allocation for ASCII. */
export function utf8Length(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff) { n += 4; i++; } else n += 3;
  }
  return n;
}

/** Validate one line of helper output. Throws {@link HelperProtocolError} for anything that is not exactly §3.3. */
export function parseHelperLine(line: string): HelperLine {
  if (utf8Length(line) > HELPER_LIMITS.maxLine) throw new HelperProtocolError(`helper line longer than ${HELPER_LIMITS.maxLine} bytes`);
  let v: unknown;
  try { v = JSON.parse(line); } catch { throw new HelperProtocolError('helper line is not JSON'); }
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new HelperProtocolError('helper line is not a JSON object');
  const o = v as Record<string, unknown>;
  const pick = <T>(schema: z.ZodType<T>, what: string): T => {
    const r = schema.safeParse(o);
    if (!r.success) throw new HelperProtocolError(`invalid ${what}: ${r.error.issues.slice(0, 3).map((i) => `${i.path.join('.') || '(root)'} ${i.message}`).join('; ')}`);
    return r.data;
  };
  if (o.ev === 'hello') return { kind: 'hello', hello: pick(HelloSchema, 'hello') };
  if (o.ev === 'progress') return { kind: 'progress', event: pick(ProgressEventSchema, 'progress event') };
  if (o.ev === 'data') return { kind: 'data', event: pick(DataEventSchema, 'data event') };
  if (typeof o.ev === 'string') return { kind: 'unsolicited', event: pick(UnsolicitedSchema, `"${String(o.ev).slice(0, 20)}" event`) };
  if ('ok' in o) return { kind: 'reply', reply: pick(ReplySchema, 'reply') };
  throw new HelperProtocolError('helper line is neither a reply nor an event');
}

/** Base64 to bytes (pure; uses the global `atob` present in browsers and Node >= 16). */
export function fromBase64(b64: string): Uint8Array {
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(b64) || b64.length % 4 !== 0) throw new HelperProtocolError('invalid base64');
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
/** Bytes to base64 (pure). */
export function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

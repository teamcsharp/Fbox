/**
 * Errors of the mask-ROM helper path and the operator guidance for each (docs/device-io-design.md §4.3). Pure.
 */
import { HELPER_ERROR_CODES, HELPER_RETRYABLE, type HelperErrorCode } from './protocol';

/** Stable error codes of the TypeScript side; they leave tools unchanged as `ToolFailure` codes. */
export type RomHelperErrorCode =
  | 'rom_helper_missing' | 'rom_helper_tampered' | 'rom_helper_incompatible' | 'rom_helper_selftest_failed'
  | 'rom_helper_crashed' | 'rom_helper_timeout' | 'rom_protocol'
  | 'rom_loader_missing' | 'rom_loader_rejected'
  | 'rom_consent_required' | 'rom_consent_expired' | 'rom_candidate_changed'
  | 'rom_elevation_declined' | 'rom_elevation_timeout' | 'rom_elevation_unsupported' | 'rom_elevation_failed'
  | 'rom_privilege' | 'rom_unsupported_os'
  | 'rom_no_device' | 'rom_ambiguous_device' | 'rom_identity_mismatch' | 'rom_identity_changed'
  | 'rom_not_fm1_chip' | 'rom_unknown_flash_part' | 'rom_loader_start'
  | 'rom_device_lost' | 'rom_io' | 'rom_busy' | 'rom_cancelled';

/** Every {@link RomHelperErrorCode}, for exhaustive tests. */
export const ROM_HELPER_ERROR_CODES: readonly RomHelperErrorCode[] = [
  'rom_helper_missing', 'rom_helper_tampered', 'rom_helper_incompatible', 'rom_helper_selftest_failed', 'rom_helper_crashed', 'rom_helper_timeout', 'rom_protocol',
  'rom_loader_missing', 'rom_loader_rejected', 'rom_consent_required', 'rom_consent_expired', 'rom_candidate_changed',
  'rom_elevation_declined', 'rom_elevation_timeout', 'rom_elevation_unsupported', 'rom_elevation_failed', 'rom_privilege', 'rom_unsupported_os',
  'rom_no_device', 'rom_ambiguous_device', 'rom_identity_mismatch', 'rom_identity_changed', 'rom_not_fm1_chip', 'rom_unknown_flash_part', 'rom_loader_start',
  'rom_device_lost', 'rom_io', 'rom_busy', 'rom_cancelled',
];

/** Error raised anywhere on the helper path. `node.ts` turns it into a `ToolFailure` with the same fields. */
export class RomHelperError extends Error {
  constructor(
    readonly code: RomHelperErrorCode,
    message: string,
    readonly hint?: string,
    readonly retryable = false,
    readonly helperCode?: HelperErrorCode,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'RomHelperError';
  }
}

/** The route that works whenever the helper, the loader, a privilege or the OS is unavailable (§2 row 11). */
export const EXTERNAL_DUMP_ROUTE = 'Read the flash with the external MIT unbricker (`python fm1_unbrick.py backup <dir>`, administrator shell on Windows, root on Linux) and register the resulting 1,048,576-byte file with device.backup; device.examine then analyses it.';
/** Appended to every error after a successful loader start (§3.10). */
export const POWER_CYCLE_HINT = 'Power-cycle the FM-1 before trying again: it stays in download mode until then.';

const MAP: Partial<Record<HelperErrorCode, RomHelperErrorCode>> = {
  E_NO_DEVICE: 'rom_no_device', E_AMBIGUOUS_DEVICE: 'rom_ambiguous_device', E_PATH_REJECTED: 'rom_candidate_changed',
  E_NOT_USB_FM1: 'rom_identity_mismatch', E_IDENTITY_MISMATCH: 'rom_identity_mismatch', E_IDENTITY_CHANGED: 'rom_identity_changed',
  E_CHIP_KEY: 'rom_not_fm1_chip', E_FLASH_ID: 'rom_unknown_flash_part', E_LOADER_REJECTED: 'rom_loader_rejected',
  E_LOADER_START: 'rom_loader_start', E_ECHO_MISMATCH: 'rom_loader_start', E_PRIVILEGE: 'rom_privilege', E_PRIVILEGE_RAWIO: 'rom_privilege',
  E_UNSUPPORTED_OS: 'rom_unsupported_os', E_NO_SG_DRIVER: 'rom_unsupported_os', E_ELEVATION_DECLINED: 'rom_elevation_declined',
  E_ELEVATION_UNSUPPORTED: 'rom_elevation_unsupported', E_ELEVATION_FAILED: 'rom_elevation_failed', E_SELF_HASH: 'rom_elevation_failed',
  E_DEVICE_LOST: 'rom_device_lost', E_BUSY: 'rom_busy', E_DEVICE_BUSY: 'rom_busy', E_CANCELLED: 'rom_cancelled',
  E_OPEN_FAILED: 'rom_io', E_SHORT_READ: 'rom_io', E_IO: 'rom_io', E_SCSI_STATUS: 'rom_io', E_TIMEOUT: 'rom_io', E_RANGE: 'rom_io', E_CHUNK: 'rom_io', E_VERIFY_MISMATCH: 'rom_io',
};
/** Codes that can only happen after the loader was started on the chip. */
const AFTER_LOADER = new Set<HelperErrorCode>(['E_CHIP_KEY', 'E_FLASH_ID', 'E_ECHO_MISMATCH', 'E_LOADER_START', 'E_SHORT_READ', 'E_IO', 'E_SCSI_STATUS', 'E_TIMEOUT', 'E_DEVICE_LOST', 'E_VERIFY_MISMATCH', 'E_OPCODE_FORBIDDEN', 'E_IDENTITY_CHANGED']);

/** Map a helper error object (untrusted) to a {@link RomHelperError}. Unknown codes become `rom_protocol`. */
export function fromHelperError(e: { code: string; message: string; hint?: string; retryable?: boolean; details?: unknown }): RomHelperError {
  const known = (HELPER_ERROR_CODES as readonly string[]).includes(e.code) ? (e.code as HelperErrorCode) : undefined;
  const code: RomHelperErrorCode = known ? MAP[known] ?? 'rom_protocol' : 'rom_protocol';
  const retryable = !!known && HELPER_RETRYABLE.includes(known) && e.retryable !== false;
  const hints = [e.hint, known && AFTER_LOADER.has(known) ? POWER_CYCLE_HINT : undefined].filter((h): h is string => !!h && h.length > 0);
  const details = e.details && typeof e.details === 'object' && !Array.isArray(e.details) ? (e.details as Record<string, unknown>) : undefined;
  return new RomHelperError(code, `${known ?? `unknown helper error "${String(e.code).slice(0, 40)}"`}: ${String(e.message).slice(0, 600)}`, hints.join(' ') || undefined, retryable, known, details);
}

/** The OS families guidance is written for. */
export type GuidanceOs = 'win32' | 'linux' | 'darwin';

const WITH_ROUTE = new Set<RomHelperErrorCode>(['rom_helper_missing', 'rom_loader_missing', 'rom_privilege', 'rom_unsupported_os', 'rom_elevation_declined', 'rom_elevation_timeout', 'rom_elevation_unsupported', 'rom_elevation_failed']);

const TEXT: Record<RomHelperErrorCode, string> = {
  rom_helper_missing: 'The read-only ROM helper (fm1box-usb) is not packaged for this platform in this build.',
  rom_helper_tampered: 'The ROM helper on disk does not have the SHA-256 recorded in its provenance file, so it was not started. Reinstall FM1box.',
  rom_helper_incompatible: 'The ROM helper announced capabilities this version does not accept (write support, extra opcodes, another loader or protocol). It was stopped.',
  rom_helper_selftest_failed: 'The ROM helper failed its own self-test and was stopped before any device command.',
  rom_helper_crashed: 'The ROM helper exited unexpectedly. Nothing is written in mask-ROM mode by FM1box, so the flash is unchanged.',
  rom_helper_timeout: 'The ROM helper stopped answering and was terminated.',
  rom_protocol: 'The ROM helper sent something outside its protocol; the session was closed.',
  rom_loader_missing: 'The JieLi RAM loader (wl82loader.bin) has not been installed. FM1box does not ship it: install your own copy with device.rom.loader.install.',
  rom_loader_rejected: 'The RAM loader file is not the pinned build (24,064 bytes, SHA-256 d41da612…). Only that file is accepted.',
  rom_consent_required: 'Run device.rom.prepare first: the RAM loader is never started without a fresh one-time consent.',
  rom_consent_expired: 'The one-time consent expired before the unit appeared in download mode. Prepare again.',
  rom_candidate_changed: 'The download-mode disk is not the one present when you prepared. Prepare again with only your FM-1 attached.',
  rom_elevation_declined: 'Administrator approval (UAC) was declined, so the helper cannot open the download-mode disk.',
  rom_elevation_timeout: 'The elevated helper did not connect back correctly within 60 s.',
  rom_elevation_unsupported: 'Elevation is only available on Windows; on Linux the operator must privilege the helper by hand.',
  rom_elevation_failed: 'The elevated helper could not be started.',
  rom_privilege: 'The helper is not allowed to open the download-mode disk with this privilege.',
  rom_unsupported_os: 'FM1box has no mask-ROM backend for this operating system (or the Linux sg driver is not loaded).',
  rom_no_device: 'No download-mode disk (USB 4C4A:8057, "WL82 UBOOT1.00") appeared.',
  rom_ambiguous_device: 'More than one download-mode disk is attached. Attach only your FM-1.',
  rom_identity_mismatch: 'The disk did not answer as "WL82 UBOOT1.00"; it is not a JieLi chip in download mode.',
  rom_identity_changed: 'The disk answers WL82 with another product string. Power-cycle the unit and enter download mode again.',
  rom_not_fm1_chip: 'The chip key is not the FM-1\'s (0x980F): this is another JieLi product. Nothing was read.',
  rom_unknown_flash_part: 'The flash JEDEC id is not one of the two parts known on FM-1 units. Nothing was read.',
  rom_loader_start: 'The RAM loader did not start correctly.',
  rom_device_lost: 'The unit left download mode or the USB connection was lost.',
  rom_io: 'A USB read failed. No retry is made.',
  rom_busy: 'The helper or the disk is busy.',
  rom_cancelled: 'The operation was cancelled before it finished; FM1box never writes in mask-ROM mode, so the flash is unchanged.',
};

const OS_TEXT: Record<GuidanceOs, Partial<Record<RomHelperErrorCode, string>>> = {
  win32: {
    rom_privilege: 'Prepare again with elevation "required": Windows asks for administrator approval (UAC) before the unit is put into download mode.',
    rom_elevation_declined: 'Prepare again and approve the UAC prompt, or use the external route.',
    rom_unsupported_os: 'Unexpected on Windows x64; check that FM1box is the x64 build.',
    rom_no_device: 'Put the unit into download mode now (stock V15 / Felucca: the unbricker\'s `softkey`; Felucca family: OCT− + OCT+ for 5 s). If Windows offers to format the disk, CANCEL.',
  },
  linux: {
    rom_privilege: 'Linux extraction requires a helper that the operator has privileged by hand (root, or CAP_SYS_RAWIO plus read/write access to the sg node). FM1box never runs sudo or pkexec.',
    rom_elevation_declined: 'There is no in-app elevation on Linux.',
    rom_unsupported_os: 'Load the sg driver (`sudo modprobe sg`) — and note that the Linux backend is not built in this release.',
    rom_no_device: 'Put the unit into download mode now; check `lsusb` for 4c4a:8057.',
  },
  darwin: {
    rom_privilege: 'macOS has no ROM backend in FM1box.',
    rom_elevation_declined: 'macOS has no ROM backend in FM1box.',
    rom_unsupported_os: 'macOS has no ROM backend in FM1box (the reference tool detaches the kernel driver as root).',
    rom_no_device: 'macOS has no ROM backend in FM1box.',
  },
};

/** Operator guidance for an error on an OS. Ends with {@link EXTERNAL_DUMP_ROUTE} wherever the external route is the way on. */
export function guidanceFor(code: RomHelperErrorCode, os: GuidanceOs): string {
  const parts = [TEXT[code], OS_TEXT[os][code]].filter((x): x is string => !!x);
  if (WITH_ROUTE.has(code) || os === 'darwin') parts.push(`Alternative: ${EXTERNAL_DUMP_ROUTE}`);
  return parts.join(' ');
}

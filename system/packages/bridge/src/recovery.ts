/**
 * Recovery decision tree (pure): observed device state -> what FM1box does itself, what the operator must do,
 * and what needs a tool outside the app. Operator-facing prose is in docs/recovery.md; this is the same tree as
 * data so the Device panel and `device.recoveryGuide` show the step for the state that was actually observed.
 *
 * Nothing here was validated on hardware by FM1box (no device attached). Sources are cited per step.
 */
import type { UpdateFailure } from './engine';
import type { DeviceIdentity } from './identity';
import { PRODUCT_FM1 } from './identity';

export type ObservedState =
  /** Normal firmware answers, as expected. */
  | 'app-running'
  /** A firmware answers, but not the one that was expected (wrong family, unexpected identity). */
  | 'app-unexpected-firmware'
  /** An `ota-…` identity answers: the update loader is running, the app is not. */
  | 'update-loader'
  /** USB shows 4C4A:8057 / disk "WL82 UBOOT1.00": mask-ROM download mode. */
  | 'mask-rom'
  /** A matching MIDI port exists but nothing answers the identity query. */
  | 'port-silent'
  /** No MIDI port and no ROM-mode disk: nothing on USB. */
  | 'nothing-on-usb'
  /** Another product answers. */
  | 'wrong-product'
  /** The firmware reports a flash part FM1box does not know. */
  | 'unknown-flash-part';

export interface RecoveryStep {
  state: ObservedState;
  title: string;
  /** What this state means, with the evidence it rests on. */
  meaning: string;
  /** Actions FM1box performs itself (each one a tool the operator starts). */
  fm1box: string[];
  /** Actions only the operator can take. */
  operator: string[];
  /** Needed tool outside the app, if any. */
  external: string | null;
  doNot: string[];
  /** Where to go depending on what happens next. */
  next: Array<{ when: string; state: ObservedState | 'done' }>;
  sources: string[];
  /** Section of docs/recovery.md. */
  doc: string;
}

export const VALIDATION_STATEMENT =
  'NOT validated on hardware by FM1box as of 2026-12-01: no FM-1 was attached. Validated only against the simulated device (packages/bridge tests).';

export interface ObservationInput {
  identity: DeviceIdentity | null;
  /** Number of MIDI ports whose name matches an FM-1 / update loader. */
  matchingPorts: number;
  /** The operator sees a USB disk "WL82 UBOOT1.00" (or a helper reports 4C4A:8057). */
  romDiskSeen?: boolean;
  /** Identity the operator expected (e.g. the package just flashed). */
  expectedIdentity?: string | null;
  knownFlashParts?: Readonly<Record<number, string>>;
}

export function observeState(o: ObservationInput): ObservedState {
  const id = o.identity;
  if (o.romDiskSeen || id?.loaderState === 'rom') return 'mask-rom';
  if (!id || !id.identityText) return o.matchingPorts > 0 ? 'port-silent' : 'nothing-on-usb';
  if (id.product !== PRODUCT_FM1) return 'wrong-product';
  if (id.loaderState === 'update-loader') return 'update-loader';
  if (id.flashJedecId !== null && o.knownFlashParts && !(id.flashJedecId in o.knownFlashParts)) return 'unknown-flash-part';
  if (o.expectedIdentity && id.identityText !== o.expectedIdentity) return 'app-unexpected-firmware';
  if (id.firmwareFamily === 'unknown') return 'app-unexpected-firmware';
  return 'app-running';
}

const UNBRICKER = 'MvaveFM1Unbricker 1.4.0 (MIT, github.com/Quixotic7/MvaveFM1Unbricker): Python 3.9+, administrator/root shell, direct USB data cable, internet once for its `setup`, and M-VAVE\'s stock V15 package (SHA-256 db1642b2…7edb8a). It is run by the operator outside FM1box.';

export const RECOVERY_TREE: Readonly<Record<ObservedState, RecoveryStep>> = {
  'app-running': {
    state: 'app-running',
    title: 'The firmware runs and answers',
    meaning: 'The device answers the identity query with a firmware identity. Nothing needs recovering.',
    fm1box: ['device.verifyBoot — re-identify and compare with the expected version', 'device.backup — register a verified backup before the next flash'],
    operator: ['Check sound, keys and display on the device itself: FM1box cannot hear or see the unit.'],
    external: null,
    doNot: [],
    next: [{ when: 'sound or controls are wrong', state: 'app-unexpected-firmware' }],
    sources: ['WebUpdate.js:435-443'],
    doc: 'A. The firmware runs',
  },
  'app-unexpected-firmware': {
    state: 'app-unexpected-firmware',
    title: 'A firmware answers, but not the expected one',
    meaning: 'The unit starts and talks USB-MIDI, so its updater probably works. Either the wrong firmware family is installed, the identity is not in the reference table, or an update did not take.',
    fm1box: ['device.preflight with M-VAVE\'s stock package for this device — the gate table says whether this firmware can be replaced directly', 'device.flash / device.restore — only when every gate passes, with a new approval'],
    operator: [
      'If the firmware is FM1 Open: it only accepts a package it was armed for. Return to stock V15 first (the package is verified by SHA-256).',
      'If it is a community firmware: use that firmware\'s own installer to return to M-VAVE stock, then continue from stock. Installing one custom firmware straight over another has bricked units.',
      'After returning to stock, garbled presets are expected; use the stock menu System > Reset Patches.',
    ],
    external: 'The installed firmware\'s own installer, when FM1box\'s gates refuse the direct path.',
    doNot: ['Do not force a package onto a firmware whose family is unknown.'],
    next: [{ when: 'stock firmware answers', state: 'app-running' }, { when: 'the update loader answers after an attempt', state: 'update-loader' }, { when: 'nothing answers any more', state: 'port-silent' }],
    sources: ['fm1-dev wiki Update-Protocol-and-Installers.md:262-290', 'fm1-dev wiki Recovery.md:527-530'],
    doc: 'B. A firmware answers, but not the expected one',
  },
  'update-loader': {
    state: 'update-loader',
    title: 'The app does not boot, but the update loader answers (ota-…)',
    meaning: 'An update was started and not finished. The update record is still on the device, so the bootloader starts the loader instead of the app. The app area may be partly written. This is the recoverable case: the loader takes the package again and skips or rewrites sectors.',
    fm1box: [
      'device.identify — confirm the `ota-…` identity',
      'device.preflight with the SAME package that was being installed — the target gate passes when the loader identity belongs to that package',
      'device.flash (new approval) — the engine starts at the write stage ("loader" entry)',
      'device.verifyBoot afterwards',
    ],
    operator: ['Keep the device powered and connected.', 'If the original package is not available, use the verified backup package of the same loader family (device.restore).'],
    external: null,
    doNot: [
      'Do NOT power-cycle the unit twice in a row while it is in update mode: a second arrival without a normal boot in between drops into the ROM\'s USB boot (TransitFM1 README, community code).',
      'Do not flash a different package into this loader unless the gates say it is that package\'s loader.',
    ],
    next: [{ when: 'the device answers with the new firmware identity', state: 'app-running' }, { when: 'the loader stops answering', state: 'port-silent' }, { when: 'a USB disk "WL82 UBOOT1.00" appears', state: 'mask-rom' }],
    sources: ['WebUpdate.js:290-292,417', 'felucca-bsp/loader/ldr_core.c:33-35', 'fm1-dev wiki Update-Protocol-and-Installers.md:117-142,276-283'],
    doc: 'C. The app does not boot, but the update loader answers',
  },
  'port-silent': {
    state: 'port-silent',
    title: 'A MIDI port is there, but nothing answers',
    meaning: 'A port with a matching name exists but the identity query gets no reply. Usual causes: another program holds the port, the port belongs to a different device, the firmware crashed after enumerating, or the firmware has no update service.',
    fm1box: ['device.scan — list every port and what answered', 'device.identify with an explicit port id'],
    operator: [
      'Close other MIDI software and browser tabs that use MIDI, unplug other MIDI devices, use a direct USB port and a data cable.',
      'Power-cycle the device ONCE and scan again.',
      'Felucca-family firmware: after two failed starts it enters a safe mode with USB on — scan again after it restarted.',
      'If it still does not answer: Felucca-family — hold OCT− and OCT+ for 5 s; fm1-base firmware — hold REC at power-on. Both enter mask-ROM download mode.',
    ],
    external: null,
    doNot: ['Do not send SysEx to a port you cannot identify.'],
    next: [{ when: 'a firmware identity answers', state: 'app-running' }, { when: 'an ota-… identity answers', state: 'update-loader' }, { when: 'a USB disk "WL82 UBOOT1.00" appears', state: 'mask-rom' }, { when: 'the port disappears', state: 'nothing-on-usb' }],
    sources: ['fm1-dev wiki Recovery.md:376-385', 'WebUpdate.js:284-286'],
    doc: 'D. A MIDI port is there, but nothing answers',
  },
  'mask-rom': {
    state: 'mask-rom',
    title: 'Mask-ROM download mode (USB 4C4A:8057, disk "WL82 UBOOT1.00")',
    meaning: 'The chip\'s built-in USB mass-storage download mode. An update cannot erase it. The flash can be read and written here with vendor SCSI commands through a RAM loader — which a sandboxed renderer cannot issue (WebUSB blocks the mass-storage class), so FM1box needs a native ROM transport or the external tool.',
    fm1box: [
      'device.rom.prepare, then device.extract (method "rom") — reads the whole flash twice and verifies it, WHEN the read-only ROM helper is installed in this build (it runs JieLi\'s RAM loader, with the operator\'s consent each time); otherwise it answers `rom_transport_unavailable`',
      'device.backup — register the resulting dump (or the one the external tool saved) as a full-flash backup',
      'device.examine — compare the dump with known releases',
    ],
    operator: [
      'To WRITE (restore) run the external unbricker — FM1box never writes in this mode, with or without its read-only ROM helper. `restore` first makes a double-read backup of the whole flash, asks you to type WRITE, then rewrites only 0x4000–0x92FFF from the verified stock V15 package and reads it back.',
      'Keep the `backups/` folder it writes: it is the only copy of this unit\'s own data.',
      'Use `full-restore` (rewrites the boot head, head last) only when `restore` reports a boot head that matches no known bootloader.',
      'A download-mode session lasts about one tool run: start the tool right after the disk appears.',
    ],
    external: UNBRICKER,
    doNot: ['Do not let the OS format or "repair" the disk.', 'Do not write another unit\'s flash dump: areas above 0x93000 hold per-unit data.', 'Do not write 0x0000–0x3FFF except with a tool made for it.'],
    next: [{ when: 'stock firmware answers after the restore', state: 'app-running' }, { when: 'the disk never appears again', state: 'nothing-on-usb' }],
    sources: ['Quixotic7__MvaveFM1Unbricker/README.md:50-60,78-101', 'fm1_unbrick.py:63-83,96-98,625-637', 'fm1-dev wiki Recovery.md:383,400-418,444-463'],
    doc: 'E. Mask-ROM download mode (USB 4C4A:8057)',
  },
  'nothing-on-usb': {
    state: 'nothing-on-usb',
    title: 'Nothing answers and nothing appears on USB',
    meaning: 'No MIDI port and no ROM-mode disk. Either the cable is charge-only, the unit is off or flat, the firmware hangs before USB, or the unit is in mask-ROM mode and the OS did not show the disk.',
    fm1box: ['device.scan — confirms that no port is visible', 'device.recoveryGuide with romDiskSeen once the disk shows'],
    operator: [
      'Try another cable (data, not charge-only) and a direct port. Charge the unit for 30 minutes.',
      'Look in the OS device list for USB 4C4A:8057 / a disk named "WL82 UBOOT1.00" — if present, continue with the mask-ROM step.',
      'Without hardware tools (unbricker README): leave it on for two minutes (Felucca-family watchdog and boot-loop guard enter ROM boot after two failed boots); or hold OCT− and OCT+ at power-on for 10 s; or do three quick restarts (on 10 s, off).',
      'If nothing ever appears: the mask ROM can be forced into download mode with a USB_KEY dongle (FM-1 Transporter on a Seeed XIAO RP2040, three wires D+ / D− / GND, no VBUS), or with a second working unit and M-Unbricker. This is hardware work outside FM1box.',
    ],
    external: 'USB_KEY dongle (FM-1 Transporter) or M-Unbricker with a second unit; then the mask-ROM step.',
    doNot: ['Do not connect VBUS from a dongle to the FM-1.', 'Do not open the unit or attach a flash programmer on the strength of this guide.'],
    next: [{ when: 'a USB disk "WL82 UBOOT1.00" appears', state: 'mask-rom' }, { when: 'a MIDI port appears', state: 'port-silent' }],
    sources: ['fm1-dev wiki Recovery.md:384-385,480-492', 'fm1-dev wiki Update-Protocol-and-Installers.md:146-148'],
    doc: 'F. Nothing answers and nothing appears on USB',
  },
  'wrong-product': {
    state: 'wrong-product',
    title: 'Another product answers',
    meaning: 'The device identifies as something other than an FM-1 (for example an SMK-37, which uses the same chip and protocol). FM1box refuses to flash it: the flash layout and per-unit calibration areas differ.',
    fm1box: ['device.scan — find the FM-1 among the ports'],
    operator: ['Unplug the other device; connect only the FM-1.'],
    external: null,
    doNot: ['Do not flash an FM-1 package onto another product.'],
    next: [{ when: 'an FM-1 answers', state: 'app-running' }],
    sources: ['fm1-dev wiki Recovery.md:532-556'],
    doc: 'G. Another product answers',
  },
  'unknown-flash-part': {
    state: 'unknown-flash-part',
    title: 'The unit reports a flash part FM1box does not know',
    meaning: 'Two 1 MiB parts are known on FM-1 units (0x856014 Puya, 0xB36014 UC25HQ80). A different id means a hardware revision nobody has documented. Firmware that does not know a part keeps saves in RAM and starts no update at all.',
    fm1box: ['device.identify — record the reported id in the evidence'],
    operator: ['Do not flash. Report the id; check whether current recovery tools list it.', 'If the installed firmware is the one that does not know the part (units with 0xB36014 on old community firmware): enter download mode with the firmware\'s key combination and restore stock with a current external tool.'],
    external: UNBRICKER,
    doNot: ['Do not assume the flash size or layout of an undocumented part.'],
    next: [{ when: 'the part is confirmed as supported', state: 'app-running' }],
    sources: ['fm1_unbrick.py:96-98', 'fm1-dev wiki Recovery.md:465-478'],
    doc: 'H. A different flash part',
  },
};

export function recoveryGuide(state: ObservedState): RecoveryStep & { validation: string } {
  return { ...RECOVERY_TREE[state], validation: VALIDATION_STATEMENT };
}

/** The recovery step a failed update leads to, from what the engine knows. */
export function recoveryAfterFailure(failure: UpdateFailure): { firstCheck: ObservedState; advice: string } {
  switch (failure.deviceState) {
    case 'unchanged':
    case 'app-running-staging-discarded':
      return { firstCheck: 'app-running', advice: failure.nextStep };
    case 'loader-pending-app-intact':
    case 'app-area-partially-written':
      return { firstCheck: 'update-loader', advice: failure.nextStep };
    case 'written-not-verified':
      return { firstCheck: 'port-silent', advice: failure.nextStep };
    default:
      return { firstCheck: 'app-running', advice: failure.nextStep };
  }
}

/**
 * Honest feasibility statement for mask-ROM recovery inside the app.
 */
export const ROM_RECOVERY_FEASIBILITY = {
  inRenderer: false,
  reason: 'Mask-ROM mode is a USB mass-storage device driven with vendor SCSI commands. Chromium\'s WebUSB refuses to claim mass-storage interfaces, Web MIDI does not see the device, and the app may not load native Node modules. A sandboxed renderer therefore cannot issue the commands.',
  inMainWithoutNative: false,
  mainReason: 'Node has no built-in SCSI pass-through. On Windows it needs DeviceIoControl(IOCTL_SCSI_PASS_THROUGH_DIRECT) from an elevated process, on Linux the sg driver as root, on macOS libusb as root — all native code.',
  supportedDesign: 'An optional, READ-ONLY native helper process (fm1box-usb, docs/device-io-design.md §3-4), injected as a RomTransport (identify / readFlash; it has no write command by construction). device.extract uses it when present (after device.rom.prepare) and answers `rom_transport_unavailable` otherwise. Writing in mask-ROM mode (restore) is never done by FM1box: the operator runs the MIT unbricker tool outside the app.',
} as const;

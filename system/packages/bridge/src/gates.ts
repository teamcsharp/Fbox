/**
 * Pre-flight safety gates (pure). `preflightChecks(ctx)` returns one Check per gate; flashing is allowed only when
 * EVERY blocking check is `pass`. `unknown` on a blocking check is a refusal: what cannot be verified is not assumed.
 *
 * Mandate §15: verify device identity, package target, checksum, memory layout, protected regions, stable
 * connection and known-good backup; verify backup readability and recovery path; never overwrite
 * bootloader/protected regions by default.
 */
import type { DeviceIdentity, FirmwareFamily } from './identity';
import { PRODUCT_FM1, expectedLoaderIdentity, formatJedec } from './identity';
import { STOCK_V15_SHA256, type BridgeHardwareFacts, type PackageAnalysis, type PackageFacts } from './package';
import { isSyntheticIdentity } from './synthetic';

export type CheckStatus = 'pass' | 'fail' | 'unknown';

export interface Check {
  id: string;
  title: string;
  status: CheckStatus;
  detail: string;
  blocking: boolean;
}

export type FlashMode = 'app-only' | 'full-restore';

/** The phrase the operator must type for a full restore; it names the device so it cannot be reused blindly. */
export function fullRestorePhrase(deviceIdentity: string | null): string {
  return `OVERWRITE BOOT HEAD ON ${deviceIdentity ?? 'UNKNOWN DEVICE'}`;
}

export interface BackupFacts {
  id: string;
  kind: 'reference-package' | 'full-flash-dump';
  exists: boolean;
  readable: boolean;
  /** Re-parsed just now (package: strict parse; dump: size + flash header). */
  parseOk: boolean;
  /** SHA-256 recomputed just now equals the recorded one. */
  hashOk: boolean;
  createdAt: string;
  identity: string | null;
  product: string | null;
  family: FirmwareFamily;
  sha256: string;
  simulated: boolean;
  problem?: string;
}

export interface StabilityFacts {
  attempts: number;
  replies: number;
  identical: boolean;
}

export interface PreflightContext {
  mode: FlashMode;
  /** Typed by the operator for full-restore; must equal fullRestorePhrase(device identity). */
  fullRestoreConfirmation?: string | null;
  /** Who asked: a full restore can only be started by the operator in person. */
  requestedBy: 'user' | 'agent' | 'extension' | 'system';
  /** True when the target is the simulated device. */
  simulated: boolean;
  hardware: BridgeHardwareFacts;
  device: DeviceIdentity | null;
  stability: StabilityFacts | null;
  /** Minimum identity round trips for the connection gate. */
  stabilityRequired?: number;
  pkg: PackageAnalysis | null;
  /** The hash the package is expected to have (hub library record, build output). null = nobody stated one. */
  expectedSha256: string | null;
  /** FM1 Open build id of the package (64 hex), needed to arm an FM1 Open device. */
  buildId?: string | null;
  /**
   * Budget engine verdict for a package built from the open project. `not-applicable` for a package that was not
   * built by FM1box (official / community release): its size is covered by the layout gate.
   */
  budget: { verdict: 'ok' | 'over' | 'unknown' | 'not-applicable'; detail: string } | null;
  /** The best backup for this device identity, freshly re-verified; null when none exists. */
  backup: BackupFacts | null;
  /** When the last successful flash of this device identity finished; null = none recorded. */
  lastSuccessfulFlashAt: string | null;
  /** The operator confirmed the mask-ROM fallback is prepared (external tool + stock package + data cable). */
  romFallbackAcknowledged: boolean;
  /** A native mask-ROM transport is available in this build. It can READ (full dump) only; it never satisfies the recovery-path gate. */
  romTransportAvailable: boolean;
  /** The operator confirmed the battery is charged and the device is on a direct, stable USB port. */
  powerAcknowledged: boolean;
  /** Regions the firmware that is on the device now declares (from the backup package of the same identity). */
  installedRegions?: Array<{ name: string; start: number; end: number }> | null;
}

const hex = (n: number): string => `0x${n.toString(16).toUpperCase().padStart(5, '0')}`;
const check = (id: string, title: string, status: CheckStatus, detail: string, blocking = true): Check => ({ id, title, status, detail, blocking });

/** Firmware-family transition rules. Sources: fm1-dev wiki Update-Protocol-and-Installers.md ("Known problems"), WebUpdate.js:290-317. */
function targetRule(device: DeviceIdentity, pkg: PackageFacts, buildId: string | null | undefined): { status: CheckStatus; detail: string } {
  if (device.loaderState === 'update-loader') {
    const want = expectedLoaderIdentity({ loaderKind: pkg.loaderKind, identity: pkg.identity, buildId, loaderIdentityHint: pkg.loaderIdentityHint });
    if (want && device.identityText === want) return { status: 'pass', detail: `The device is in this package's update loader (${want}): the flash resumes at the write stage.` };
    if (!want && device.product === pkg.product) return { status: 'unknown', detail: `The device is in an update loader (${device.identityText}) but it cannot be determined whether it is the loader of this package. Use the package whose installation was interrupted.` };
    return { status: 'fail', detail: `The device is in the update loader "${device.identityText}", which is not this package's loader (${want ?? 'unknown'}). Flash the package whose installation was interrupted.` };
  }
  if (device.loaderState !== 'app') return { status: 'unknown', detail: 'The device state is not known, so the update path cannot be chosen.' };
  if (device.identityText === pkg.identity && device.firmwareFamily !== 'felucca-family') {
    return {
      status: 'fail',
      detail: `The device already reports ${pkg.identity}. M-VAVE firmware refuses a package it considers a repeat of the installed one (AL-255 11-ota-protocol.md, "Known open items"), and FM1 Open refuses its own build. There is nothing to install.`,
    };
  }
  switch (device.firmwareFamily) {
    case 'stock':
      return { status: 'pass', detail: `Stock firmware (${device.identityText}) accepts any well-formed FM-1 package through its request-driven updater; target ${pkg.identity} (${pkg.family}).` };
    case 'fm1-open': {
      if (!device.capability) return { status: 'unknown', detail: 'The device looks like FM1 Open but did not answer the capability query, so it cannot be armed.' };
      if (device.capability.family !== 7) return { status: 'fail', detail: `The device reports update family ${device.capability.family}; FM-1 packages are family 7.` };
      if (device.capability.state !== 0) return { status: 'fail', detail: 'The device says it is already processing an update. Power-cycle it first.' };
      if (pkg.family === 'fm1-open') {
        if (!buildId) return { status: 'unknown', detail: 'FM1 Open only installs a package it was armed for with that package\'s build id (WebUpdate.js:419-426). No build id was supplied with this package (it comes from the SDK build: build-identity.json).' };
        if (buildId === device.capability.build) return { status: 'fail', detail: 'The device already runs exactly this build.' };
        return { status: 'pass', detail: `FM1 Open device, FM1 Open package: armed update with build ${buildId.slice(0, 16)}….` };
      }
      if (pkg.sha256 === STOCK_V15_SHA256) return { status: 'pass', detail: 'Return to stock: FM1 Open accepts M-VAVE\'s V15 package (verified by its SHA-256), armed with that hash as build id (WebUpdate.js:140).' };
      return { status: 'fail', detail: `FM1 Open only accepts a package it was armed for; ${pkg.identity} is neither an FM1 Open build nor the hash-pinned stock V15 package. Return to stock V15 first, then install ${pkg.identity} from stock.` };
    }
    case 'felucca-family': {
      // Same firmware line: identities that differ only in their last digit (Felucca FM-1_91N, Dinghy FM-1_99N …).
      const mine = device.identityText ?? '';
      const samePrefix = mine.length === pkg.identity.length && mine.slice(0, -1) === pkg.identity.slice(0, -1);
      if (pkg.family === 'stock') return { status: 'pass', detail: 'Felucca-family firmware (1.7.0 and later) accepts a well-formed stock package; its loader check requires a bootable boot head.' };
      if (pkg.family === 'felucca-family' && samePrefix) return { status: 'pass', detail: `Update of the same firmware line (${device.identityText} -> ${pkg.identity}).` };
      return { status: 'fail', detail: `Installing one custom firmware straight over another has bricked units (fm1-dev wiki Update-Protocol-and-Installers.md:285-290). Go through M-VAVE's stock firmware first, then install ${pkg.identity}.` };
    }
    default:
      return { status: 'unknown', detail: `The firmware on the device ("${device.identityText}") is not in the reference table, so how its updater treats this package is not known. Return to stock firmware with its own installer first.` };
  }
}

interface Overlap { name: string; start: number; end: number; kind: 'boot-head' | 'per-unit' }

/** Protected regions the package's loader would write: the boot head always counts; per-unit regions count when a layout in play declares them there. */
function protectedOverlaps(pkg: PackageFacts, hw: BridgeHardwareFacts): Overlap[] {
  const out: Overlap[] = [];
  const span = pkg.writeSpan;
  for (const r of hw.protectedRegions) {
    if (r.end <= span.start || r.start >= span.end) continue;
    if (r.kind === 'per-unit') {
      // A per-unit region applies when the target layout places it at that address.
      const declared = pkg.declaredRegions.some((d) => d.start === r.start);
      if (!declared) continue;
    }
    out.push({ name: r.name, start: Math.max(r.start, span.start), end: Math.min(r.end, span.end), kind: r.kind });
  }
  return out;
}

/**
 * The gate table. Order is the order shown to the operator. Every check is blocking unless noted.
 */
export function preflightChecks(ctx: PreflightContext): Check[] {
  const checks: Check[] = [];
  const hw = ctx.hardware;
  const d = ctx.device;
  const p = ctx.pkg && ctx.pkg.ok ? ctx.pkg : null;
  const sim = ctx.simulated ? ' [SIMULATION]' : '';

  // 1 — device identity
  if (!d || !d.identityText) {
    checks.push(check('device.identity', 'Device identified', d?.loaderState === 'rom' ? 'fail' : 'unknown',
      d?.loaderState === 'rom'
        ? 'The device is in mask-ROM download mode (4C4A:8057). It has no MIDI port; firmware cannot be installed over SysEx in this state. See the recovery guide.'
        : 'No device answered the identity query. Connect one FM-1 directly by USB, close other MIDI programs and scan again.'));
  } else if (d.confidence !== 'high') {
    checks.push(check('device.identity', 'Device identified', 'unknown', `The device answers "${d.identityText}" on port "${d.portName ?? '?'}", but the identification is only ${d.confidence}: ${d.notes.join(' ') || 'identity or port name not recognised.'}`));
  } else {
    checks.push(check('device.identity', 'Device identified', 'pass', `"${d.identityText}" on port "${d.portName}" — ${d.firmwareName ?? d.firmwareFamily}, ${d.loaderState === 'app' ? 'firmware running' : 'update loader'}${sim}.`));
  }

  // 2 — right hardware
  if (!d || !d.product) checks.push(check('device.hardware', 'Hardware is an FM-1', 'unknown', 'The product could not be read from the device.'));
  else if (d.product !== hw.product) checks.push(check('device.hardware', 'Hardware is an FM-1', 'fail', `Wrong hardware: the device identifies as "${d.product}" (${d.identityText}), not "${hw.product}". FM1box only flashes the ${hw.product}; this package would be written to a different product.`));
  else if (d.flashJedecId !== null && !(d.flashJedecId in hw.knownFlashParts)) checks.push(check('device.hardware', 'Hardware is an FM-1', 'fail', `Wrong hardware revision: the firmware reports flash part ${formatJedec(d.flashJedecId)}, which is not one of the parts observed on FM-1 units (${Object.keys(hw.knownFlashParts).map((k) => formatJedec(Number(k))).join(', ')}).`));
  else checks.push(check('device.hardware', 'Hardware is an FM-1', 'pass', `Product "${d.product}". ${d.flashJedecId !== null ? `Flash part ${formatJedec(d.flashJedecId)} (${hw.knownFlashParts[d.flashJedecId]}).` : 'Flash part not reported over MIDI by this firmware (two parts are in the field; both are 1 MiB).'}`));

  // 3 — package parses, all CRCs valid
  if (!ctx.pkg) checks.push(check('package.valid', 'Package is valid', 'unknown', 'No package was given.'));
  else if (!ctx.pkg.ok) checks.push(check('package.valid', 'Package is valid', 'fail', `Invalid package (${ctx.pkg.code}): ${ctx.pkg.message}`));
  else if (!ctx.pkg.allCrcOk) checks.push(check('package.valid', 'Package is valid', 'fail', `Invalid package: a checksum inside the flash image does not match (${ctx.pkg.warnings.join(' ') || 'directory or file CRC'}).`));
  else if (!ctx.simulated && isSyntheticIdentity(ctx.pkg.identity)) checks.push(check('package.valid', 'Package is valid', 'fail', 'This is a synthetic simulation package (identity contains "SIM"). It contains no firmware and must never be written to hardware.'));
  else checks.push(check('package.valid', 'Package is valid', 'pass', `${ctx.pkg.identity}, ${ctx.pkg.size} bytes, ${ctx.pkg.entries.length} entries, header / entry / flash-directory CRCs all valid.`));

  // 4 — expected SHA-256
  if (!ctx.pkg || !ctx.pkg.sha256) checks.push(check('package.sha256', 'Package hash is the expected one', 'unknown', 'No package to hash.'));
  else if (!ctx.expectedSha256) checks.push(check('package.sha256', 'Package hash is the expected one', 'unknown', `The package's SHA-256 is ${ctx.pkg.sha256}, but nothing states which hash it should have (firmware library record or build output). Supply the expected hash.`));
  else if (ctx.expectedSha256.toLowerCase() !== ctx.pkg.sha256) checks.push(check('package.sha256', 'Package hash is the expected one', 'fail', `SHA-256 mismatch: expected ${ctx.expectedSha256}, file is ${ctx.pkg.sha256}. The file is not the package that was reviewed.`));
  else checks.push(check('package.sha256', 'Package hash is the expected one', 'pass', `SHA-256 ${ctx.pkg.sha256} matches.`));

  // 5 — chip
  if (!p) checks.push(check('package.chip', `Package is for chip ${hw.chip}`, ctx.pkg && !ctx.pkg.ok && ctx.pkg.code === 'wrong_chip' ? 'fail' : 'unknown', ctx.pkg && !ctx.pkg.ok ? ctx.pkg.message : 'No valid package.'));
  else if (p.chip !== hw.chip) checks.push(check('package.chip', `Package is for chip ${hw.chip}`, 'fail', `The package is for chip "${p.chip}".`));
  else checks.push(check('package.chip', `Package is for chip ${hw.chip}`, 'pass', `Chip name ${p.chip}.`));

  // 6 — target / family rules
  if (!p || !d || !d.identityText) checks.push(check('package.target', 'Package matches this device and firmware', 'unknown', 'Needs an identified device and a valid package.'));
  else if (p.product !== d.product) checks.push(check('package.target', 'Package matches this device and firmware', 'fail', `The package is for product "${p.product}" (${p.identity}) but the device is "${d.product}".`));
  else {
    const r = targetRule(d, p, ctx.buildId);
    checks.push(check('package.target', 'Package matches this device and firmware', r.status, r.detail));
  }

  // 7 — memory layout
  if (!p) checks.push(check('layout.fits', 'Image fits the flash layout', 'unknown', 'No valid package.'));
  else if (hw.flashBytes === null || hw.bootHeadEnd === null) checks.push(check('layout.fits', 'Image fits the flash layout', 'unknown', 'The hardware profile does not establish the flash size or the boot head boundary.'));
  else {
    const keyMac = hw.protectedRegions.filter((r) => r.kind === 'per-unit').reduce((m, r) => (r.end === hw.flashBytes ? Math.min(m, r.start) : m), hw.flashBytes);
    const problems: string[] = [];
    if (p.flashBytes % hw.sectorBytes !== 0) problems.push(`flash.bin (${p.flashBytes} bytes) is not a whole number of ${hw.sectorBytes}-byte sectors`);
    if (p.flashBytes > keyMac) problems.push(`flash.bin ends at ${hex(p.flashBytes)}, beyond the last writable address ${hex(keyMac)} of the ${hw.flashBytes}-byte flash`);
    if (p.flashBytes <= hw.bootHeadEnd) problems.push('flash.bin does not reach the app area');
    if (!p.layoutRecognized) problems.push('the flash image has no valid JieLi layout (flash header, boot directory or app area CRC)');
    else if (p.appAreaEnd !== null && p.appAreaEnd > p.flashBytes) problems.push('the app area directory runs past the end of flash.bin');
    if (p.loaderBytes < 1 || p.loaderBytes >= 32768) problems.push(`the update loader is ${p.loaderBytes} bytes (must be under 32768)`);
    checks.push(problems.length
      ? check('layout.fits', 'Image fits the flash layout', 'fail', `Memory layout does not fit: ${problems.join('; ')}.`)
      : check('layout.fits', 'Image fits the flash layout', 'pass', `flash.bin ${p.flashBytes} bytes (${hex(0)}–${hex(p.flashBytes - 1)}) in a ${hw.flashBytes}-byte flash; app area ends at ${hex(p.appAreaEnd ?? p.flashBytes)}; loader ${p.loaderBytes} bytes.`));
  }

  // 8 — protected regions
  if (!p) checks.push(check('layout.protected', 'Protected regions are not written', 'unknown', 'No valid package.'));
  else if (hw.bootHeadEnd === null) checks.push(check('layout.protected', 'Protected regions are not written', 'unknown', 'The hardware profile does not establish the protected regions.'));
  else {
    const overlaps = protectedOverlaps(p, hw);
    const list = overlaps.map((o) => `${o.name} ${hex(o.start)}–${hex(o.end - 1)}`).join('; ');
    const perUnit = overlaps.filter((o) => o.kind === 'per-unit');
    if (!overlaps.length) {
      checks.push(check('layout.protected', 'Protected regions are not written', 'pass', `This package's update loader writes ${hex(p.writeSpan.start)}–${hex(p.writeSpan.end - 1)} and leaves the boot head and per-unit data alone (${p.writeSpan.basis}). ${p.writeSpan.detail}`));
    } else if (perUnit.length) {
      checks.push(check('layout.protected', 'Protected regions are not written', 'fail', `Protected-region write refused: the image would overwrite per-unit data that no package can restore — ${perUnit.map((o) => `${o.name} ${hex(o.start)}–${hex(o.end - 1)}`).join('; ')}. This is refused in every mode.`));
    } else if (ctx.mode !== 'full-restore') {
      checks.push(check('layout.protected', 'Protected regions are not written', 'fail', `Protected-region write refused: this package's update loader rewrites ${list}. ${p.writeSpan.detail} FM1box does not write the boot head by default. If you intend to replace the bootloader, use the separate full-restore mode (operator only, typed confirmation).`));
    } else if (ctx.requestedBy !== 'user') {
      checks.push(check('layout.protected', 'Protected regions are not written', 'fail', 'Full restore rewrites the boot head and can only be started by the operator in the Device panel, never by the agent or an extension.'));
    } else if ((ctx.fullRestoreConfirmation ?? '') !== fullRestorePhrase(d?.identityText ?? null)) {
      checks.push(check('layout.protected', 'Protected regions are not written', 'fail', `Full restore needs the typed confirmation "${fullRestorePhrase(d?.identityText ?? null)}". It was not given or does not match.`));
    } else {
      const same = ctx.backup && ctx.backup.kind === 'reference-package' ? ' Compare the boot head hash with your backup\'s before continuing.' : '';
      checks.push(check('layout.protected', 'Protected regions are not written', 'pass', `FULL RESTORE confirmed by the operator: ${list} WILL be rewritten (boot head SHA-256 of the package ${p.bootHeadSha256.slice(0, 16)}…). A power loss while the boot head is written leaves only mask-ROM recovery.${same}`));
    }
  }

  // 8b — data of the installed firmware that the write covers (information; not blocking)
  if (p) {
    const span = p.writeSpan;
    const hit: string[] = [];
    for (const r of ctx.installedRegions ?? []) if (r.start < span.end && r.end > span.start && r.end <= (hw.flashBytes ?? Infinity)) hit.push(`${r.name} ${hex(Math.max(r.start, span.start))}–${hex(Math.min(r.end, span.end) - 1)}`);
    if (hw.userStorage && hw.userStorage.start < span.end && !(ctx.installedRegions ?? []).length) hit.push(`user storage of an FM1 Open layout from ${hex(hw.userStorage.start)} (if the installed firmware uses that layout)`);
    checks.push(check('layout.user-data', 'User data on the device', hit.length ? 'unknown' : 'pass',
      `${hit.length ? `The write covers areas the installed firmware uses for data: ${hit.join('; ')}. ` : ''}User patches, projects, samples and settings are NOT in any backup FM1box can make over MIDI; a different firmware may erase or misread them. Save what you need with the firmware's own tools first.`, false));
  }

  // 9 — budget
  if (!ctx.budget) checks.push(check('budget', 'Resource budget', 'unknown', 'The budget engine gave no verdict for this package.'));
  else if (ctx.budget.verdict === 'over') checks.push(check('budget', 'Resource budget', 'fail', `Over budget: ${ctx.budget.detail}`));
  else if (ctx.budget.verdict === 'unknown') checks.push(check('budget', 'Resource budget', 'unknown', `No budget verdict: ${ctx.budget.detail}`));
  else if (ctx.budget.verdict === 'not-applicable') checks.push(check('budget', 'Resource budget', 'pass', `Not a project build (${ctx.budget.detail}); its size is checked by the layout gate.`));
  else checks.push(check('budget', 'Resource budget', 'pass', ctx.budget.detail || 'Within budget.'));

  // 10 — stable connection
  const need = ctx.stabilityRequired ?? 5;
  if (!ctx.stability) checks.push(check('connection.stable', 'Connection is stable', 'unknown', `The connection was not tested (${need} identity round trips are required).`));
  else if (ctx.stability.attempts < need) checks.push(check('connection.stable', 'Connection is stable', 'unknown', `Only ${ctx.stability.attempts} of the required ${need} identity round trips were made.`));
  else if (ctx.stability.replies < ctx.stability.attempts || !ctx.stability.identical) checks.push(check('connection.stable', 'Connection is stable', 'fail', `Unstable connection: ${ctx.stability.replies} of ${ctx.stability.attempts} identity queries were answered${ctx.stability.identical ? '' : ' and the answers differed'}. Use a direct USB port and a data cable, close other MIDI software.`));
  else checks.push(check('connection.stable', 'Connection is stable', 'pass', `${ctx.stability.replies} of ${ctx.stability.attempts} identity round trips answered identically.`));

  // 11 — known-good backup
  const b = ctx.backup;
  if (!b || !b.exists) checks.push(check('backup.known-good', 'Known-good backup', 'fail', 'No backup exists for this device identity. Create one first (Backups tab): a verified package of the firmware that is on the device now, or a full flash image read in mask-ROM mode.'));
  else if (!b.readable || !b.parseOk || !b.hashOk) checks.push(check('backup.known-good', 'Known-good backup', 'fail', `The backup ${b.id} is corrupt or unreadable: ${b.problem ?? (!b.readable ? 'file missing or unreadable' : !b.hashOk ? 'SHA-256 does not match the recorded one' : 'it no longer parses')}. Create a new one.`));
  else if (b.simulated !== ctx.simulated) checks.push(check('backup.known-good', 'Known-good backup', 'fail', b.simulated ? 'The only backup is a simulation backup; it does not cover real hardware.' : 'A hardware backup cannot be used for the simulated device.'));
  else if (d && b.product !== null && d.product !== null && b.product !== d.product) checks.push(check('backup.known-good', 'Known-good backup', 'fail', `The backup is for product "${b.product}", the device is "${d.product}".`));
  else if (ctx.lastSuccessfulFlashAt && !(Date.parse(b.createdAt) > Date.parse(ctx.lastSuccessfulFlashAt))) checks.push(check('backup.known-good', 'Known-good backup', 'fail', `The backup is stale: it was made ${b.createdAt}, before the last successful flash of this device (${ctx.lastSuccessfulFlashAt}). It no longer describes what is on the device. Create a new backup.`));
  else {
    const exact = d && b.identity === d.identityText;
    checks.push(check('backup.known-good', 'Known-good backup', 'pass', `${b.kind === 'full-flash-dump' ? 'Full flash image' : 'Reference package'} ${b.identity ?? ''} (${b.sha256.slice(0, 16)}…, ${b.createdAt}) re-read, re-parsed and hash-verified just now.${b.kind === 'reference-package' ? ` ${exact ? 'Same identity as the device.' : 'Not the same identity as the device: it restores a known-good firmware, not this exact one.'} It does NOT contain user patches, projects or settings.` : ''}`));
  }

  // 12 — recovery path for THIS device state
  {
    const backupOk = checks[checks.length - 1]!.status === 'pass';
    const paths: string[] = [];
    if (d?.loaderState === 'app' || d?.loaderState === 'update-loader') paths.push('(A) while the update loader answers: flash the same package or the backup package again over SysEx');
    // FM1box's mask-ROM helper is READ-ONLY by construction (docs/device-io-design.md §1.2, §3.6): it can make a
    // full dump but never restore one. So it never satisfies this gate on its own; the external restore tool must
    // be confirmed by the operator in every case.
    paths.push(`(B) mask-ROM download mode (USB disk "WL82 UBOOT1.00"): the external MvaveFM1Unbricker tool with M-VAVE's stock package writes the flash — FM1box cannot do this step itself${ctx.romTransportAvailable ? ' (its read-only ROM helper can make a full dump first)' : ''}`);
    if (!d || d.loaderState === 'unknown') checks.push(check('recovery.path', 'Recovery path is available', 'unknown', 'The device state is unknown, so no recovery path can be named.'));
    else if (d.loaderState === 'rom') checks.push(check('recovery.path', 'Recovery path is available', 'fail', 'The device is already in mask-ROM mode: recover it first (recovery guide); do not flash.'));
    else if (!backupOk) checks.push(check('recovery.path', 'Recovery path is available', 'fail', 'There is no verified backup to recover to.'));
    else if (!ctx.romFallbackAcknowledged) checks.push(check('recovery.path', 'Recovery path is available', 'unknown', `Path ${paths.join('; ')}. Path B needs preparation that FM1box cannot verify: the operator must confirm that the unbricker tool, the stock package and a direct data cable are at hand (docs/recovery.md, "Prerequisites").`));
    else checks.push(check('recovery.path', 'Recovery path is available', 'pass', `For a device in state "${d.loaderState}": ${paths.join('; ')}.${d.flashJedecId === 0xb36014 ? ' Note: older recovery tools only know flash part 0x856014; use a current version.' : ''} A unit with no USB at all needs a USB_KEY dongle (hardware).`));
  }

  // 13 — power
  checks.push(ctx.powerAcknowledged
    ? check('power', 'Battery and power', 'pass', 'Operator confirmed: battery charged, direct USB port, device will not be moved. Battery level cannot be read over MIDI.')
    : check('power', 'Battery and power', 'unknown', 'Battery level cannot be read over MIDI. An update cut off by a flat battery can leave a unit with no USB at all. Confirm that the battery is charged and the device is on a direct USB port.'));

  return checks;
}

export type RefusalCode =
  | 'wrong_hardware' | 'invalid_package' | 'over_budget' | 'backup_missing' | 'backup_stale' | 'backup_corrupt' | 'protected_region'
  | 'layout_does_not_fit' | 'wrong_target' | 'hash_mismatch' | 'unstable_connection' | 'no_recovery_path' | 'device_not_identified' | 'not_verified';

export interface PreflightVerdict {
  allowed: boolean;
  /** Blocking checks that are not `pass`. */
  blockers: Check[];
  refusal: { code: RefusalCode; message: string } | null;
}

/** Flashing is allowed only when every blocking check passed. The refusal names the most specific cause. */
export function preflightVerdict(checks: Check[]): PreflightVerdict {
  const blockers = checks.filter((c) => c.blocking && c.status !== 'pass');
  if (!blockers.length) return { allowed: true, blockers, refusal: null };
  const order: Array<[string, (c: Check) => RefusalCode]> = [
    ['device.hardware', (c) => (c.status === 'fail' ? 'wrong_hardware' : 'device_not_identified')],
    ['package.valid', () => 'invalid_package'],
    ['package.chip', () => 'invalid_package'],
    ['package.sha256', (c) => (c.status === 'fail' ? 'hash_mismatch' : 'not_verified')],
    ['budget', (c) => (c.status === 'fail' ? 'over_budget' : 'not_verified')],
    ['layout.fits', () => 'layout_does_not_fit'],
    ['layout.protected', () => 'protected_region'],
    ['backup.known-good', (c) => (/stale/.test(c.detail) ? 'backup_stale' : /corrupt|unreadable/.test(c.detail) ? 'backup_corrupt' : 'backup_missing')],
    ['device.identity', () => 'device_not_identified'],
    ['package.target', (c) => (c.status === 'fail' ? 'wrong_target' : 'not_verified')],
    ['connection.stable', (c) => (c.status === 'fail' ? 'unstable_connection' : 'not_verified')],
    ['recovery.path', () => 'no_recovery_path'],
    ['power', () => 'not_verified'],
  ];
  // Prefer a definite failure over an "unknown".
  for (const wantFail of [true, false]) {
    for (const [id, code] of order) {
      const c = blockers.find((x) => x.id === id && (x.status === 'fail') === wantFail);
      if (c) return { allowed: false, blockers, refusal: { code: code(c), message: `${c.title}: ${c.detail}` } };
    }
  }
  const c = blockers[0]!;
  return { allowed: false, blockers, refusal: { code: 'not_verified', message: `${c.title}: ${c.detail}` } };
}

/** Which engine entry a device/package pair needs; only meaningful when the target gate passed. */
export function engineEntry(device: DeviceIdentity, pkg: PackageFacts): 'legacy' | 'tagged' | 'loader' {
  if (device.loaderState === 'update-loader') return 'loader';
  return device.firmwareFamily === 'fm1-open' && device.capability ? 'tagged' : 'legacy';
}

export { PRODUCT_FM1 };

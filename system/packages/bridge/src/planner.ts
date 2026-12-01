/**
 * Cross-firmware flash planner (pure): `planFlash(device, package)` -> the route the community tools use to get
 * from the firmware that runs on the unit now to the package's firmware, as ordered steps, a risk class, the
 * operator's actions and the recovery path of that route — or a precise refusal when no path is documented.
 *
 * The host never chooses what the device accepts. Every FM-1 firmware that installs over USB-MIDI runs "step 1"
 * itself: the running firmware pulls parts of the package, decides whether it accepts it, stages the package's
 * own update loader and restarts into it (fm1-dev wiki Update-Protocol-and-Installers.md:41-55). So a route is
 * decided by (a) the UPDATER of the running firmware and (b) the LOADER the package carries, not by the
 * package's firmware family. The rules below are the ones written down in the vendored sources:
 *
 *   stock V8–V16      accepts any well-formed FM-1 package [wiki :78-82]; refuses a repeat of the installed
 *                     version [AL-255 11-ota-protocol.md "Known open items", wiki :105-107]; downgrades work
 *                     [wiki :108-110]
 *   FM1 Open          accepts only a package it was armed for (0x31/0x32 with the build id), or the hash-pinned
 *                     stock V15 file [WebUpdate.js:290-317,419-426, wiki :262-271]
 *   Felucca ≥ 1.7     accepts its own loader (mark FELUCCA-LOADER-1, app area only), and any other writer whose
 *                     boot area the FM-1 can boot [felucca-bsp/chip/ota.c:394-411, wiki :86-90]
 *   Felucca < 1.7     another writer's boot area must equal the unit's own [wiki :86-88]
 *   Skiff (FM-1_7XY)  official loader only with flash.bin 0x93000 (V15) or 0xA9000 (V16) and a boot head equal
 *                     to the unit's own (so: the stock version the unit ran before), its own loader with 0x93000,
 *                     nothing else [skiff firmware/src/ota.c:446-475, README.md:114-122]
 *   other firmware    the community convention: answer 0x11, take the upgrade command and run step 1
 *                     [wiki :222-230]; the hub's installer sends the upgrade to any FM-1 and lets the running
 *                     firmware decide (Felucca's fm1ota.js install(), inlined on thefirmwarehub.com —
 *                     docs/discovery/firmware-hub.md §2)
 *   update loader     finishes the package whose loader it is [WebUpdate.js:290-292]
 *
 * Nothing is committed before the host confirms stage 1 ("success"), so a refusal in step 1 writes nothing
 * [felucca-bsp/chip/ota.c:19-20, skiff ota.c:12-21]. One documented exception: Skiff ≥ 2.7.1 writes V15's USR
 * image over its own pattern pool during the way back to V15, before "success" [skiff ota.c:13-17].
 */
import type { DeviceIdentity, FirmwareFamily } from './identity';
import { PRODUCT_FM1, expectedLoaderIdentity } from './identity';
import { STOCK_V15_SHA256, type LoaderKind, type PackageFacts } from './package';
import type { FlashMode } from './gates';

/** SHA-256 of M-VAVE's stock V16 package as published by M-Flasher / fm1_unbrick.py:125 (fm1-dev wiki Recovery.md:165-177). */
export const STOCK_V16_SHA256 = 'd017fb65e70aca97ee29d944470c3515a74581df5c0576bf70de917c7b2b61d5';
/** flash.bin sizes of the official packages: V15 ends at 0x93000, V16 at 0xA9000 [skiff ota.c:51-55, wiki Recovery.md:180]. */
export const STOCK_FLASH_BIN = { v15: 0x93000, v16: 0xa9000 } as const;

/** A firmware line: packages of one line update each other ("update current firmware"). */
export interface FirmwareLine {
  /** Stable id, e.g. `stock`, `fm1-open`, `felucca`, `skiff`, `fm1-99x`, `other:FM-1_72`. */
  id: string;
  name: string;
  family: FirmwareFamily;
}

/** How the firmware that runs on the unit treats a package in step 1. */
export type UpdaterKind =
  | 'stock'
  | 'fm1-open'
  /** Felucca-family updater that checks another writer's boot area for bootability (felucca-bsp ota.c). */
  | 'felucca-bootable-head'
  /** Felucca-family updater that requires another writer's boot area to equal the unit's own (Skiff, Felucca < 1.7). */
  | 'felucca-equal-head'
  /** Felucca-family firmware whose head rule is not in the vendored sources. */
  | 'felucca-head-unknown'
  /** A running firmware whose updater is not documented in the vendored sources. */
  | 'other-app'
  | 'update-loader'
  /** Mask-ROM download mode, no MIDI port, or nothing identified. */
  | 'no-midi';

/** What a flash along a route can overwrite. */
export type RiskClass =
  /** The package's Felucca-family loader writes the app area from 0x4000 only; the boot head is never written. */
  | 'app-area'
  /** M-VAVE's loader writes flash.bin from 0, boot head included: a FULL RESTORE. */
  | 'boot-head-rewrite'
  /** A loader FM1box cannot classify: the whole image including the boot head is assumed. */
  | 'unknown-loader';

/** One step of a plan, in order. */
export interface PlanStep {
  id: string;
  /** Who acts: FM1box over MIDI, the firmware on the device by itself, or the operator by hand. */
  actor: 'fm1box' | 'device' | 'operator';
  title: string;
  detail: string;
}

/** An intermediate firmware a route has to pass through, one flash (and one approval) per hop. */
export interface PlanHop {
  /** 1-based position. */
  n: number;
  title: string;
  /** Which package this hop needs. `this-package` is the package that was asked for. */
  needs: { kind: 'stock-v15' | 'stock-other-version' | 'felucca-loader-firmware' | 'this-package'; sha256?: string; identityPattern?: string };
  why: string;
}

/** The plan for one (device state, package) pair. */
export interface FlashPlan {
  /** Route id, e.g. `felucca-equal-head->stock`. */
  route: string;
  /**
   * direct            one flash with this package, from the state the device is in now
   * via-intermediate  another firmware has to be installed first (see `hops`; each hop is its own flash)
   * nothing-to-do     the device already runs exactly this firmware
   * none              no documented path from this state (see `refusal`)
   */
  feasibility: 'direct' | 'via-intermediate' | 'nothing-to-do' | 'none';
  from: { identity: string | null; line: FirmwareLine; updater: UpdaterKind; updaterNote: string };
  to: { identity: string; line: FirmwareLine; loader: LoaderKind; flashBytes: number };
  /** Engine entry for a direct route. */
  entry: 'legacy' | 'tagged' | 'loader' | null;
  /** The identity the package's update loader will answer, when predictable. */
  expectedLoaderIdentity: string | null;
  risk: { class: RiskClass; mode: FlashMode; detail: string };
  /** The route is documented but not the community's recommended one, or its updater is undocumented: the operator must acknowledge it. */
  requiresRouteAcknowledgement: boolean;
  /** Why the acknowledgement is asked for. */
  routeWarning: string | null;
  steps: PlanStep[];
  /** Things only the operator can do, in order. */
  operatorActions: string[];
  /** Refusals the running firmware may answer in step 1; each one writes nothing. */
  mayRefuse: string[];
  hops: PlanHop[];
  /** What is lost or changed on the device. */
  dataLoss: string[];
  recovery: { summary: string; steps: string[] };
  /** When feasibility is `none` or `nothing-to-do`: a precise reason and the action that resolves it. */
  refusal: { status: 'fail' | 'unknown'; reason: string; action: string } | null;
  sources: string[];
}

/** Options of `planFlash`. */
export interface PlanOptions {
  /** FM1 Open build id of the package (64 hex), needed to arm an FM1 Open device. */
  buildId?: string | null;
  /** Package hashes FM1 Open accepts as "return to stock" (armed with the hash as build id). Default: stock V15. */
  openReturnPins?: readonly string[];
  /** Tells the plan it is for the simulated device (wording only). */
  simulated?: boolean;
}

const hex = (n: number): string => `0x${n.toString(16).toUpperCase().padStart(5, '0')}`;
const base = (identity: string): string => identity.replace('SIM', '');

/**
 * The firmware line of an identity. A Skiff identity (FM-1_7XY) collides with Optimist's range
 * [wiki Update-Protocol-and-Installers.md:188, skiff BUILDING.md:46]; it counts as Skiff only with a port named
 * "Felucca" (Skiff keeps Felucca's USB name, skiff README.md:137) or a Felucca-family loader in the package.
 */
export function firmwareLineOf(identity: string | null, hints: { portName?: string | null; loaderKind?: LoaderKind } = {}): FirmwareLine {
  if (!identity) return { id: 'none', name: 'nothing identified', family: 'unknown' };
  const t = base(identity.replace(/^ota-/i, ''));
  let m: RegExpExecArray | null;
  if ((m = /^FM-1_0(0[89]|1[0-6])$/.exec(t))) return { id: 'stock', name: `M-VAVE stock V${Number(m[1])}`, family: 'stock' };
  if (/^(FM1_OFFICIAL_OPEN|FM1_COMMUNITY_\d+|FM-1_8\d{6})$/.test(t)) return { id: 'fm1-open', name: 'M-VAVE FM1 Open', family: 'fm1-open' };
  if (/^FM-1_91\d$/.test(t)) return { id: 'felucca', name: `Felucca 1.${t.slice(-1)}`, family: 'felucca-family' };
  if (t === 'FM-1_900') return { id: 'sloop', name: 'SLOOP / ORBIT', family: 'felucca-family' };
  if ((m = /^FM-1_9([2-9])\d$/.exec(t))) {
    const names: Record<string, string> = { '2': 'FM-1_92x (Sloop 2.0, ChoralRoot, fm1-dock …)', '3': 'sloopDX', '7': 'zp12', '8': 'Doom / OpenIFW', '9': 'Dinghy' };
    return { id: `fm1-9${m[1]}x`, name: names[m[1]!] ?? `Felucca-family FM-1_9${m[1]}x`, family: 'felucca-family' };
  }
  if ((m = /^FM-1_7(\d)(\d)$/.exec(t)) && (/felucca/i.test(hints.portName ?? '') || hints.loaderKind === 'felucca-family')) {
    return { id: 'skiff', name: `Skiff ${m[1]}.${m[2]}`, family: 'felucca-family' };
  }
  const us = t.lastIndexOf('_');
  return { id: `other:${us > 0 ? t.slice(0, Math.max(us + 1, t.length - 1)) : t}`, name: `firmware ${t}`, family: 'unknown' };
}

/** The updater the running firmware uses, with the rule it applies. */
export function updaterOf(device: DeviceIdentity): { kind: UpdaterKind; line: FirmwareLine; note: string } {
  const line = firmwareLineOf(device.identityText, { portName: device.portName });
  if (device.loaderState === 'update-loader') return { kind: 'update-loader', line, note: `The update loader "${device.identityText}" answers: it finishes the package whose loader it is [WebUpdate.js:290-292].` };
  if (device.loaderState !== 'app' || !device.identityText) return { kind: 'no-midi', line, note: device.loaderState === 'rom' ? 'Mask-ROM download mode: no MIDI port.' : 'Nothing identified.' };
  const fam = device.firmwareFamily === 'unknown' && line.family !== 'unknown' ? line.family : device.firmwareFamily;
  if (fam === 'stock') return { kind: 'stock', line, note: 'M-VAVE stock updater: accepts any well-formed FM-1 package and refuses a repeat of the installed version [wiki Update-Protocol-and-Installers.md:78-82,105-107].' };
  if (fam === 'fm1-open') return { kind: 'fm1-open', line, note: 'FM1 Open: installs only a package it was armed for (build id), or the hash-pinned stock V15 [WebUpdate.js:290-317,419-426].' };
  if (fam === 'felucca-family') {
    const t = base(device.identityText);
    if (line.id === 'skiff') return { kind: 'felucca-equal-head', line, note: 'Skiff: takes its own loader (flash.bin 0x93000) and M-VAVE\'s loader (V15 0x93000 or V16 0xA9000) only when the package\'s 16 KiB boot head equals the unit\'s own [skiff firmware/src/ota.c:446-475].' };
    if (/^FM-1_91[0-6]$/.test(t)) return { kind: 'felucca-equal-head', line, note: 'Felucca before 1.7.0: another writer\'s boot head must equal the unit\'s own [wiki Update-Protocol-and-Installers.md:86-88].' };
    if (/^FM-1_91[7-9]$/.test(t)) return { kind: 'felucca-bootable-head', line, note: 'Felucca 1.7.0 and later: its own loader, or any writer whose boot area the FM-1 can boot [felucca-bsp/chip/ota.c:394-411; Felucca#296].' };
    return { kind: 'felucca-head-unknown', line, note: `${line.name}: a Felucca-family updater; whether it checks another writer's boot head for bootability or for equality is not in the vendored sources.` };
  }
  return { kind: 'other-app', line, note: `${device.firmwareName ?? line.name}: its updater is not documented in the vendored sources. Community firmware is expected to answer the identity query and the upgrade command and to run step 1 itself [wiki Update-Protocol-and-Installers.md:222-230]; the running firmware decides, and a refusal in step 1 writes nothing.` };
}

/** How a unit in a given firmware state is put into mask-ROM download mode by hand (for the recovery path). */
export function downloadModeEntry(u: UpdaterKind, line: FirmwareLine): string {
  if (line.id === 'skiff') return 'Skiff: hold OCT− and OCT+ for 5 s (USB disk "WL82 UBOOT1.00") [skiff README.md:146-147]';
  if (u === 'stock') return 'stock V15: the soft key F0 22 24 35 7D F7 (the unbricker\'s `softkey`); V16: not documented [wiki :302]; no button combination on stock';
  if (u.startsWith('felucca')) return 'Felucca family: hold OCT− and OCT+ for 5 s [wiki Recovery.md:42]';
  if (u === 'fm1-open') return 'FM1 Open: no documented key; a unit that does not start is reached with a USB_KEY dongle [wiki Recovery.md:426-442]';
  return 'not documented for this firmware: fm1-base firmwares hold REC at power-on [wiki Recovery.md:42]; otherwise a USB_KEY dongle';
}

function riskOf(loader: LoaderKind): FlashPlan['risk'] {
  if (loader === 'felucca-family') return { class: 'app-area', mode: 'app-only', detail: 'The package\'s Felucca-family loader writes the app area from 0x4000 only and never the boot head [felucca-bsp/loader/ldr_core.c:20-23].' };
  if (loader === 'vendor') return { class: 'boot-head-rewrite', mode: 'full-restore', detail: 'M-VAVE\'s loader writes flash.bin from 0x00000, the boot head included [wiki Update-Protocol-and-Installers.md:60-62]: a FULL RESTORE (typed phrase, operator only). A power loss while 0x0000–0x3FFF is written leaves only mask-ROM recovery.' };
  return { class: 'unknown-loader', mode: 'full-restore', detail: 'The package carries a loader FM1box cannot classify: the whole image including the boot head is assumed to be written. FULL RESTORE (typed phrase, operator only).' };
}

/** The loader role of a package; synthetic simulation packages may play M-VAVE's loader (see package.ts). */
function loaderOf(pkg: PackageFacts): LoaderKind {
  return pkg.loaderRole ?? pkg.loaderKind;
}

/**
 * Plan a flash of `pkg` onto the device as identified now. Pure; never throws. The plan is what the target gate,
 * the Device panel and the evidence file show.
 */
export function planFlash(device: DeviceIdentity, pkg: PackageFacts, options: PlanOptions = {}): FlashPlan {
  const loader = loaderOf(pkg);
  const up = updaterOf(device);
  const to = { identity: pkg.identity, line: firmwareLineOf(pkg.identity, { loaderKind: loader }), loader, flashBytes: pkg.flashBytes };
  const pins = options.openReturnPins ?? [STOCK_V15_SHA256];
  const risk = riskOf(loader);
  const loaderId = expectedLoaderIdentity({ loaderKind: loader, identity: pkg.identity, buildId: options.buildId, loaderIdentityHint: pkg.loaderIdentityHint });
  const plan: FlashPlan = {
    route: `${up.kind}->${to.line.id}`,
    feasibility: 'direct',
    from: { identity: device.identityText, line: up.line, updater: up.kind, updaterNote: up.note },
    to,
    entry: 'legacy',
    expectedLoaderIdentity: loaderId,
    risk,
    requiresRouteAcknowledgement: false,
    routeWarning: null,
    steps: [],
    operatorActions: [],
    mayRefuse: [],
    hops: [],
    dataLoss: [],
    recovery: { summary: '', steps: [] },
    refusal: null,
    sources: ['fm1-dev wiki Update-Protocol-and-Installers.md', 'docs/recovery.md'],
  };
  const none = (status: 'fail' | 'unknown', reason: string, action: string): FlashPlan => {
    plan.feasibility = 'none';
    plan.entry = null;
    plan.refusal = { status, reason, action };
    finish(plan, device, pkg, up.kind);
    return plan;
  };
  const via = (hops: PlanHop[], reason: string, action: string): FlashPlan => {
    plan.feasibility = 'via-intermediate';
    plan.entry = null;
    plan.hops = hops;
    plan.refusal = { status: 'fail', reason, action };
    finish(plan, device, pkg, up.kind);
    return plan;
  };
  const viaStockV15 = (why: string): FlashPlan => via([
    { n: 1, title: 'Install M-VAVE stock V15 (FM-1_015.fwsc)', needs: { kind: 'stock-v15', sha256: STOCK_V15_SHA256, identityPattern: '^FM-1_015$' }, why },
    { n: 2, title: `Then install ${pkg.identity} from stock V15`, needs: { kind: 'this-package' }, why: 'Stock V15 accepts any well-formed FM-1 package [wiki Update-Protocol-and-Installers.md:78-82].' },
  ], `There is no direct path from ${up.line.name} (${device.identityText}) to ${pkg.identity}: ${why}`, `Go through stock V15 first: flash FM-1_015.fwsc (SHA-256 ${STOCK_V15_SHA256.slice(0, 12)}…) — FM1box plans that step for you — then flash ${pkg.identity}.`);

  if (pkg.product !== null && pkg.product !== PRODUCT_FM1) return none('fail', `The package is for "${pkg.product}", not the FM-1.`, 'Use an FM-1 package.');
  if (device.product !== null && device.product !== PRODUCT_FM1) return none('fail', `The device is "${device.product}", not an FM-1.`, 'Connect only the FM-1.');

  switch (up.kind) {
    case 'no-midi':
      return device.loaderState === 'rom'
        ? none('fail', 'The device is in mask-ROM download mode (USB 4C4A:8057): it has no MIDI port and FM1box cannot write in this mode.', 'Restore stock with the external MvaveFM1Unbricker `restore` (it picks V15 or V16 by the boot head on the unit, as felucca-bsp fm1_rescue.py does [wiki Recovery.md:123-126]); then scan again and plan from stock.')
        : none('unknown', 'No firmware or loader answered the identity query, so the state the route starts from is unknown.', 'Connect the FM-1 directly by USB, close other MIDI programs and scan again (recovery guide: "port silent" / "nothing on USB").');

    case 'update-loader': {
      plan.entry = 'loader';
      plan.route = `update-loader(${device.identityText})->${to.line.id}`;
      if (loaderId && device.identityText === loaderId) {
        plan.steps.push({ id: 'resume', actor: 'fm1box', title: 'Resume at the write stage', detail: `The device is in this package's update loader (${loaderId}): FM1box answers its reads from the start of stage 2. Felucca-family loaders skip sectors that are already correct [wiki :150-163].` });
        finish(plan, device, pkg, up.kind);
        return plan;
      }
      if (!loaderId) {
        return none('unknown', `The device is in an update loader (${device.identityText}) but whose loader ${pkg.identity} carries cannot be predicted.`, 'Flash the package whose installation was interrupted (the one whose loader answers), or finish with that firmware\'s own installer.');
      }
      return none('fail', `The device is in the update loader "${device.identityText}", which is not ${pkg.identity}'s loader (${loaderId}). A loader writes whatever it is served; FM1box serves it only its own package.`, 'Flash the package whose installation was interrupted (section C of docs/recovery.md); when that firmware runs, plan this package from there.');
    }

    case 'stock': {
      plan.sources.push('AL-255 FM-1-RE docs/io/11-ota-protocol.md, 12-v15-reflash-proof.md');
      if (base(device.identityText!) === base(pkg.identity)) {
        return via([
          { n: 1, title: 'Install any firmware with a Felucca-family loader (e.g. Felucca 1.8.4 from the library)', needs: { kind: 'felucca-loader-firmware', identityPattern: '^FM-1_9\\d\\d$' }, why: 'Stock firmware accepts it (app area only) [wiki :78-90].' },
          { n: 2, title: `Then install ${pkg.identity} from there`, needs: { kind: 'this-package' }, why: 'A Felucca-family updater accepts M-VAVE\'s package whose boot head matches the unit — the one it came from (Felucca 1.8.2 → V16 → Felucca → V16 on a unit, Felucca#329) [wiki :296-300].' },
        ], `The device already runs ${pkg.identity}. M-VAVE's firmware refuses a package it considers a repeat of the installed version (V13 refused an equal cfg header; a second check stopped modified packages) [AL-255 11-ota-protocol.md "Known open items", wiki :105-107]; M-UPGRADE refuses it too [wiki :247].`,
        `To re-install the same stock version, go through another firmware (two flashes, below), or restore it in mask-ROM mode with the external unbricker (\`restore ${pkg.identity === 'FM-1_015' ? 'FM-1_015.fwsc' : 'FM-1.fwsc'}\`, docs/recovery.md section E).`);
      }
      if (loader === 'unknown') {
        plan.requiresRouteAcknowledgement = true;
        plan.routeWarning = 'Stock firmware checks the package\'s flash header and app-area records, not its loader [wiki :79-82], so it stages this unclassified loader; what that loader writes is not known.';
      }
      if (to.line.id === 'stock') {
        const fromV = Number(base(device.identityText!).slice(-2));
        const toV = Number(base(pkg.identity).slice(-2));
        if (toV < fromV) plan.dataLoss.push(`Going from V${fromV} back to V${toV} leaves garbage presets and wrong pitch unless your own flash image is restored [wiki Recovery.md:182-188].`);
      }
      if (to.line.id === 'fm1-open') plan.dataLoss.push('FM1 Open uses 0x7C000–0xFEFFF as user storage: the stock settings and voices there are overwritten.');
      plan.mayRefuse.push('A package stock considers a repeat of the installed version: stage 1 ends without the "success" request; nothing is written.');
      finish(plan, device, pkg, up.kind);
      return plan;
    }

    case 'fm1-open': {
      plan.sources.push('m-vave__fm1_open/sdk/WebUpdate.js');
      plan.entry = 'tagged';
      const cap = device.capability;
      if (!cap) return none('unknown', 'The device looks like FM1 Open but did not answer the capability query (0x31), so it cannot be armed [WebUpdate.js:305-311].', 'Power-cycle the unit once and scan again. If it still does not answer, its firmware is not FM1 Open: use that firmware\'s own installer to return to stock.');
      if (cap.family !== 7) return none('fail', `The device reports update family ${cap.family}; FM-1 packages are family 7.`, 'Connect only the FM-1.');
      if (cap.state !== 0) return none('fail', 'The device says it is already processing an update.', 'Power-cycle it once, scan again and re-run the checks.');
      if (to.line.id === 'fm1-open' || pkg.family === 'fm1-open') {
        if (!options.buildId) return none('unknown', 'FM1 Open only installs a package it was armed for with that package\'s build id [WebUpdate.js:419-426]; none was supplied.', 'Supply the build id from the SDK build (build-identity.json) in the FM1 Open build id field.');
        if (options.buildId === cap.build) {
          plan.feasibility = 'nothing-to-do';
          plan.entry = null;
          plan.refusal = { status: 'fail', reason: 'The device already runs exactly this build (its capability block reports the same build id).', action: 'Nothing to install. Pick another build, or another firmware.' };
          finish(plan, device, pkg, up.kind);
          return plan;
        }
        finish(plan, device, pkg, up.kind);
        return plan;
      }
      if (pins.includes(pkg.sha256)) {
        plan.route = 'fm1-open->stock-v15 (armed by hash)';
        plan.dataLoss.push('FM1 Open\'s user storage (0x7C000–0xFEFFF: projects, samples, DX7 banks) is overwritten; FM1 Open\'s own workbench can also restore V15\'s factory voices afterwards [WebUpdate.js:378-400].');
        finish(plan, device, pkg, up.kind);
        return plan;
      }
      return viaStockV15(`FM1 Open accepts only a package it was armed for (its own builds) or the hash-pinned stock V15 file, armed with that hash as build id [WebUpdate.js:140,290-317; wiki :262-271]. ${pkg.identity} is neither.`);
    }

    case 'felucca-bootable-head': case 'felucca-equal-head': case 'felucca-head-unknown': {
      plan.sources.push(up.kind === 'felucca-equal-head' && up.line.id === 'skiff' ? 'illuminus5__skiff firmware/src/ota.c, web/fm1ota.js, README.md' : 'hugelton__felucca-bsp chip/ota.c');
      const skiff = up.line.id === 'skiff';
      // Skiff's flash.bin size rule is about real packages; synthetic simulation images are small (simdevice.ts SIM_MODEL_ASSUMPTIONS)
      const sizeRule = skiff && !pkg.identity.includes('SIM');
      if (loader === 'felucca-family') {
        if (sizeRule && pkg.flashBytes !== STOCK_FLASH_BIN.v15) {
          return viaStockV15(`Skiff takes a Felucca-family loader package only when its flash.bin is exactly ${hex(STOCK_FLASH_BIN.v15)} bytes (this one: ${hex(pkg.flashBytes)}); anything else is refused with -15 before anything is erased [skiff ota.c:446,463-464].`);
        }
        const sameLine = to.line.id === up.line.id;
        if (sameLine) {
          plan.route = `${up.kind}->${to.line.id} (update within the line)`;
        } else {
          plan.requiresRouteAcknowledgement = true;
          plan.routeWarning = `Custom firmware straight over another custom firmware (${up.line.name} → ${to.line.name}). The running updater accepts it (FELUCCA-LOADER-1 mark${skiff ? `, flash.bin ${hex(STOCK_FLASH_BIN.v15)}` : ''}) and the package's loader writes the app area only, but installs of one custom firmware over another have bricked units and the common advice is to go through stock V15 first [wiki Update-Protocol-and-Installers.md:285-290] — itself a risky step out of V15 (address-order write) — or through TransitFM1. The alternative route: flash stock V15, then ${pkg.identity}.`;
          plan.hops = [
            { n: 1, title: 'Alternative, recommended by the community: install stock V15 first', needs: { kind: 'stock-v15', sha256: STOCK_V15_SHA256, identityPattern: '^FM-1_015$' }, why: 'Custom over custom has bricked units [wiki :285-290].' },
            { n: 2, title: `Then ${pkg.identity}`, needs: { kind: 'this-package' }, why: 'Stock accepts any well-formed FM-1 package.' },
          ];
        }
        plan.dataLoss.push(`${up.line.name}'s projects and sounds are kept only if ${to.line.name} reads the same storage format; save them with ${up.line.name}'s own editor first.`);
        finish(plan, device, pkg, up.kind);
        return plan;
      }
      if (loader === 'vendor') {
        if (sizeRule && pkg.flashBytes !== STOCK_FLASH_BIN.v15 && pkg.flashBytes !== STOCK_FLASH_BIN.v16) {
          return viaStockV15(`Skiff takes M-VAVE's loader only with flash.bin ${hex(STOCK_FLASH_BIN.v15)} (V15) or ${hex(STOCK_FLASH_BIN.v16)} (V16); ${pkg.identity}'s is ${hex(pkg.flashBytes)} and is refused with -15, nothing written [skiff ota.c:446-448].`);
        }
        if (up.kind === 'felucca-equal-head' || up.kind === 'felucca-head-unknown') {
          const other = base(pkg.identity) === 'FM-1_016' ? 'FM-1_015 (V15)' : 'FM-1_016 (V16)';
          plan.mayRefuse.push(`${up.line.name} compares the package's 16 KiB boot head with the unit's own and refuses with -5 when they differ [${skiff ? 'skiff ota.c:466-475' : 'wiki :86-88'}]. Only the stock version the unit ran before ${up.line.name} matches ("An FM-1 that ran V16 before Skiff goes back to V16, one that only ever ran V15 to V15", skiff README.md:114-117). FM1box cannot read the boot head over MIDI. A refusal writes nothing: stage 1 stops within the head's reads (after 4–35 requests, skiff web/fm1ota.js:34-40); then flash ${other} instead.`);
          if (skiff) plan.mayRefuse.push('Skiff before 2.0.2 refuses V16 by its size (stops after 2 requests) [skiff ota.c:446-448, web/fm1ota.js:37]: update Skiff or use V15.');
          plan.mayRefuse.push('If M-Flasher put m-bootloader on the unit, the head is neither V15\'s nor V16\'s and every official file is refused (FAILED -5 on the screen): put the stock bootloader back with M-Flasher first [skiff README.md:119-122].');
        } else {
          plan.mayRefuse.push('Felucca 1.7+ checks that the package\'s boot area is one the FM-1 boots (header, boot record, chip key); a refusal writes nothing [felucca-bsp/chip/ota.c:273-314].');
        }
        if (skiff && base(pkg.identity) === 'FM-1_015') plan.dataLoss.push('Skiff ≥ 2.7.1, on the way back to V15, writes V15\'s USR image over Skiff\'s pattern pool once it has been read and checked — before the host confirms; a stop after that leaves the pool V15\'s [skiff ota.c:13-17]. Back up Skiff\'s music first (Skiff Editor).');
        if (to.line.id === 'stock') plan.dataLoss.push('Back on stock, presets look garbled after Felucca-family firmware: stock menu System > Reset Patches [wiki Recovery.md:190-191]. Stock writes its Bluetooth settings anew on first start: pair again [skiff README.md:118-119].');
        if (base(pkg.identity) === 'FM-1_016') plan.dataLoss.push('Switching between V16 and Felucca-family firmware erases the Felucca-family firmware\'s saved projects and samples (V16 uses the flash differently) [wiki Recovery.md:180-182].');
        finish(plan, device, pkg, up.kind);
        return plan;
      }
      // an unclassified loader
      if (skiff || up.kind === 'felucca-equal-head') {
        return viaStockV15(`${up.line.name} stages only M-VAVE's loader or its own (Felucca-family) loader; ${pkg.identity}'s loader is neither and is refused with -7 before anything is erased [skiff ota.c:458-462].`);
      }
      plan.requiresRouteAcknowledgement = true;
      plan.routeWarning = `${up.line.name} stages any well-formed writer whose boot area the FM-1 can boot [felucca-bsp ota.c:394-411], but what this package's loader writes cannot be determined on the host.`;
      plan.mayRefuse.push('The running updater refuses a malformed loader (-7) or an unbootable boot area (-4/-5); nothing is written.');
      finish(plan, device, pkg, up.kind);
      return plan;
    }

    case 'other-app':
    default: {
      plan.requiresRouteAcknowledgement = true;
      plan.routeWarning = `${up.note} FM1box sends the same upgrade command every community installer sends (thefirmwarehub.com's installer does this for any FM-1) and serves the package; whether ${device.identityText} accepts ${pkg.identity} is decided by its updater. The documented way back from it is its own installer.`;
      plan.mayRefuse.push(`${device.identityText}'s updater may refuse the package in step 1 (installers then report "stopped after N requests"); by the community convention nothing is committed before the host's "success" [wiki :47-50].`);
      if (/^FM-1_7(00|[2-6]\d)$/.test(base(device.identityText ?? ''))) plan.mayRefuse.push('FM-1_7XY is Optimist\'s range [wiki :188] and Skiff\'s (FM-1_7XY = Skiff X.Y, skiff BUILDING.md:46); the port name did not say "Felucca", so FM1box cannot tell which.');
      finish(plan, device, pkg, up.kind);
      return plan;
    }
  }
}

/** Fill steps, operator actions and the recovery path of a plan. */
function finish(plan: FlashPlan, device: DeviceIdentity, pkg: PackageFacts, u: UpdaterKind): void {
  const key = downloadModeEntry(u, plan.from.line);
  const full = plan.risk.mode === 'full-restore';
  const steps: PlanStep[] = [];
  const ops: string[] = [];
  ops.push('Save what you need from the unit with the running firmware\'s own tools (projects, patterns, samples, settings): FM1box cannot read them over MIDI.');
  ops.push('Charge the battery; connect the unit with a USB data cable directly to the computer; close every other MIDI program.');
  ops.push(`Prepare the mask-ROM fallback: MvaveFM1Unbricker set up and tested with \`info\`, stock V15 (and V16) packages at hand; know how to enter download mode — ${key}.`);
  if (plan.requiresRouteAcknowledgement) ops.push('Acknowledge the route warning (this route is not the community\'s recommended one, or its updater is undocumented).');
  if (full) ops.push(`Select FULL RESTORE and type "OVERWRITE BOOT HEAD ON ${device.identityText ?? '<identity>'}" — the boot head will be written.`);
  ops.push('Approve the flash by typing FLASH in the approval dialog (one attempt; no automatic retry).');
  ops.push('Do not unplug or switch off the unit while it writes; never power-cycle it twice in a row in update mode.');
  ops.push('Afterwards: check sound, keys, encoders and display on the unit yourself.');
  if (plan.feasibility === 'direct') {
    if (plan.entry === 'loader') {
      steps.push({ id: 'identify', actor: 'fm1box', title: 'Identify the update loader', detail: `Identity query (0x11) must answer ${device.identityText}.` });
    } else {
      steps.push({ id: 'identify', actor: 'fm1box', title: 'Identify', detail: `Identity query 0x11 (and its one-byte full form for a 3-digit answer) must answer ${device.identityText}; 5 identical round trips for the connection gate.` });
      if (plan.entry === 'tagged') {
        steps.push({ id: 'arm', actor: 'fm1box', title: 'Arm FM1 Open', detail: 'Capability query 0x31 (family 7, state 0, build id), then 0x32 with family, image size and the build id' + (pkg.family === 'fm1-open' ? '' : ' (for the pinned stock V15: its SHA-256)') + ' [WebUpdate.js:419-426].' });
      }
      steps.push({ id: 'enter-loader', actor: 'fm1box', title: 'Upgrade command → stage 1 in the running firmware', detail: `F0 22 24 35 7F F7. ${plan.from.line.name} pulls the package header, the loader${plan.mayRefuse.length ? ' and what it checks' : ''}, stages ${plan.to.loader === 'vendor' ? 'M-VAVE\'s' : plan.to.loader === 'felucca-family' ? 'the package\'s Felucca-family' : 'the package\'s'} loader, asks "success" (0xE0000000), writes the update record and restarts. Nothing is committed before that answer.` });
      steps.push({ id: 'await-loader', actor: 'device', title: 'Restart into the update loader', detail: `Expected identity ${plan.expectedLoaderIdentity ?? 'ota-FM-1_…'} (FM1box refuses to write to any other loader).` });
    }
    steps.push({ id: 'transfer', actor: 'fm1box', title: 'Stage 2: the loader pulls and writes', detail: `Upgrade command again; FM1box answers every read from the package (512-byte blocks, checksummed). The loader writes ${full ? `flash.bin from 0x00000 to ${hex(pkg.flashBytes - 1)} — BOOT HEAD INCLUDED` : `the app area from 0x04000 (never the boot head)`}, asks "success" (0xF0000000) and clears the record.` });
    steps.push({ id: 'verify', actor: 'device', title: 'Loader verifies', detail: plan.to.loader === 'felucca-family' ? 'Felucca-family loaders read flash.bin once against its CRC before erasing, skip equal sectors and verify each written sector [ldr_core.c].' : 'M-VAVE\'s loader checks the package CRCs; how it verifies its write is not documented.' });
    steps.push({ id: 'reboot', actor: 'device', title: 'Reboot', detail: 'The unit restarts into the new firmware.' });
    steps.push({ id: 'verify-identity', actor: 'fm1box', title: 'Verify identity', detail: `The device must answer ${pkg.identity}${pkg.family === 'fm1-open' ? ' and report the package\'s build id' : ''}; anything else is "verification_failed". Then Verify boot (3 identical round trips).` });
  } else if (plan.feasibility === 'via-intermediate') {
    for (const h of plan.hops) steps.push({ id: `hop-${h.n}`, actor: 'operator', title: `Flash ${h.n}: ${h.title}`, detail: `${h.why} Each flash is planned, checked and approved on its own.` });
  }
  plan.steps = steps;
  plan.operatorActions = plan.feasibility === 'direct' || plan.feasibility === 'via-intermediate' ? ops : [];
  const rec: string[] = [];
  if (full) rec.push('Cut while the boot head (0x0000–0x3FFF) is written: no USB device / mask-ROM only → external MvaveFM1Unbricker `restore` with stock V15 or V16 (docs/recovery.md section E).');
  rec.push(`Cut in stage 1: the running firmware discards the staging and carries on; scan again.`);
  rec.push(`Cut in stage 2 after the head: the update record keeps the unit in its loader (${plan.expectedLoaderIdentity ?? 'ota-…'}) — flash the SAME package again with a new approval (section C).`);
  rec.push(`The loader does not come back either: enter mask-ROM download mode (${key}) and restore stock with the external unbricker (section E); nothing on USB at all: USB_KEY dongle (section F).`);
  plan.recovery = {
    summary: full
      ? 'Full-restore route: a power loss during the boot-head write leaves only mask-ROM recovery with the external tool; later cuts are resumed from the update loader.'
      : 'App-area route: the boot head is never written, so the update loader (or mask-ROM mode) stays reachable after a cut.',
    steps: rec,
  };
}

/**
 * After a stopped flash: what a stage-1 stop most likely means on this route (Skiff's refusals are told apart by
 * where its reads stop, skiff web/fm1ota.js:34-40). null when nothing specific is known.
 */
export function interpretStage1Stop(plan: FlashPlan, stage1Requests: number): string | null {
  if (plan.from.line.id === 'skiff' && plan.to.loader === 'vendor') {
    if (stage1Requests === 2) return 'Skiff stopped after the package header (2 reads): this Skiff refuses that flash.bin size (a Skiff before 2.0.2 and V16). Nothing was written. Update Skiff first, or use stock V15.';
    if (stage1Requests >= 4 && stage1Requests <= 35) {
      const other = base(plan.to.identity) === 'FM-1_016' ? 'FM-1_015.fwsc (V15)' : 'FM-1.fwsc V16 (FM-1_016)';
      return `Skiff stopped within the boot head's reads (${stage1Requests} requests): the package's boot head is not the one on this unit (-5). Nothing was written. This unit's bootloader is the other stock version's: plan ${other} instead. If both are refused, m-bootloader is on the unit — restore the stock bootloader with M-Flasher first.`;
    }
  }
  if (plan.from.updater === 'stock' && stage1Requests > 0 && stage1Requests < 8) return 'Stock firmware stopped early in stage 1: it refuses a package it considers a repeat of the installed version. Nothing was written.';
  if (plan.from.updater === 'other-app' && stage1Requests >= 0) return `${plan.from.identity}'s updater did not take the package (${stage1Requests} requests). Nothing should have been committed; return to stock with that firmware's own installer, then plan again from stock.`;
  return null;
}

/**
 * Simulated FM-1: the DEVICE side of the SysEx update protocol with an in-memory 1 MiB flash (pure).
 *
 * Purpose: exercise the update engine, the safety gates and the recovery decision tree without hardware,
 * in tests and in the app's rehearsal mode. It is a model, not an emulation:
 *
 *   - Stage 1 (running firmware) follows the open implementation in felucca-bsp/chip/ota.c:386-456
 *     (read header + entry list, check, stage the package's loader, ask 0xE0000000, commit the update record).
 *   - Stage 2 (update loader) follows felucca-bsp/loader/ldr_core.c:512-557 (read header, check the chip key,
 *     read the whole flash.bin once against its CRC before erasing anything, write sector by sector skipping
 *     equal ones, ask 0xF0000000, clear the record, reset). Each read is tried 3 times, 5 s apart (ota.c:228-262).
 *   - M-VAVE's closed loader is modelled with the same flow but writing from offset 0, boot head included, in
 *     address order — the worst case consistent with the hardware reports (see `modelAssumptions`).
 *
 * Everything the model assumes rather than takes from source is listed in `SIM_MODEL_ASSUMPTIONS`.
 */
import { crc16Xmodem, decodeFlashImage, lfsrCipher, parseFwsc } from '@fm1box/hub';
import {
  CMD, ENTER_UPDATE, PROTOCOL, SOFT_KEY_ROM, decodeBlockResponse, decodeFrameDetailed, encodeBlockRequest, encodeCapabilityReply,
  encodeFrame, encodeIdentityReply, le,
} from './protocol';
import { ROM_MODE_USB, classifyIdentityText, type FirmwareFamily, type MidiPortInfo } from './identity';
import { SIM_VENDOR_LIKE_MARK, classifyLoader, type LoaderKind } from './package';
import { sha256Hex } from './sha256';

export const SIM_MODEL_ASSUMPTIONS: readonly string[] = [
  'M-VAVE vendor loader: writes [0, flash.bin length) in address order including the boot head. Hardware reports say it rewrites the head; the order and exact span are assumed.',
  'An update record that is still present makes the boot code start the staged loader (fm1-dev wiki Boot-Chain-and-Bootloaders.md:20-22). The model keeps the record across a power loss unless the fault says otherwise.',
  'A second power-on into the loader without a normal boot in between ends in mask-ROM mode (TransitFM1 README via fm1-dev wiki Update-Protocol-and-Installers.md:140-142); modelled for every loader.',
  'An invalid app without an update record leaves a unit with no USB at all (wiki Update-Protocol-and-Installers.md:146-148).',
  'Stock firmware refuses a package identical to the installed image by silently not finishing stage 1 (AL-255 11-ota-protocol.md "Known open items"); modelled as a byte comparison of the app area head.',
  'Re-enumeration takes 1.5 s; reads are answered instantly. Real timings are unknown.',
  'Felucca-family step 1 follows two documented rules: "bootable head" (felucca-bsp/chip/ota.c:394-411: any writer, its boot area must be valid) and "equal head" (Skiff ota.c:446-475 and Felucca < 1.7: M-VAVE’s or its own loader only, the boot head compared with the unit’s in 32 reads of 512 bytes). Skiff’s flash.bin size rule is checked by the planner on real packages, not by the simulator (synthetic images are small).',
  'An "other firmware" (variant other-firmware) stands for a community firmware whose updater is undocumented: it is modelled as following the community convention (step 1 like felucca-bsp).',
];

export type SimMode = 'app' | 'update-loader' | 'rom' | 'dead' | 'off' | 'rebooting';
/** Firmware behaviour the simulated device models; `other-firmware` = an FM-1 firmware with an undocumented updater. */
export type SimVariant = 'stock' | 'fm1-open' | 'felucca-family' | 'other-firmware' | 'other-product';
/** How a Felucca-family updater checks another writer's boot area (see SIM_MODEL_ASSUMPTIONS). */
export type SimHeadRule = 'bootable' | 'equal';

export interface SimFaults {
  /** The USB cable is pulled once the device has received this many data bytes in the stage. */
  unplugAtByte?: { stage: 1 | 2; bytes: number };
  /**
   * The answer to the Nth data request of the stage is damaged once:
   *   'frame'   in transit, so its checksum fails and the device asks again;
   *   'payload' before framing, so the frame is valid but the bytes are wrong (caught by the package CRCs).
   */
  corruptBlock?: { stage: 1 | 2; index: number; how: 'frame' | 'payload' };
  /** The device stops requesting after this many requests of the stage (hang). */
  stallAfterRequests?: { stage: 1 | 2; requests: number };
  /** The device rejects every answer to the Nth data request of the stage (it asks 3 times, then gives up). */
  rejectChecksum?: { stage: 1 | 2; index: number };
  /** Power fails right after the Nth sector that needs writing was erased (nothing of it programmed yet). */
  powerLossAtSector?: { index: number; recordSurvives?: boolean };
  /** After stage 1 the device resets but never shows up as a loader. */
  loaderNeverAppears?: boolean;
  /** After stage 2 the new firmware hangs before USB comes up. */
  appNeverReturns?: boolean;
  /** After stage 2 the device answers this identity instead of the package's. */
  identityAfterFlash?: string;
}

/** A firmware the simulator knows how to "run": identity markers never reach the device, so it needs this table. */
export interface SimFirmwareInfo {
  identity: string;
  variant: SimVariant;
  /** FM1 Open build id (64 hex) reported in the capability block. */
  buildId?: string;
  /** Felucca-family only: the updater's boot-head rule (Skiff and Felucca < 1.7: `equal`). */
  headRule?: SimHeadRule;
}

export interface SimulatedFm1Options {
  /** The installed firmware package. */
  installed: Uint8Array;
  variant?: SimVariant;
  /** Other packages this device can boot after an update. */
  knownFirmware?: Array<{ fwsc: Uint8Array; variant?: SimVariant; buildId?: string }>;
  buildId?: string;
  /** Override the identity text (e.g. another M-VAVE product). */
  identity?: string;
  portName?: string;
  flashJedecId?: number;
  /** Put the JEDEC id into bytes 24..26 of the identity reply (felucca-bsp firmware does; stock does not). */
  reportFlashId?: boolean;
  /** The firmware does not know this flash part and starts no update at all (wiki Recovery.md:465-468). */
  updateBrokenOnThisFlash?: boolean;
  startMode?: 'app' | 'update-loader' | 'rom' | 'dead';
  faults?: SimFaults;
  rebootMs?: number;
  readTryMs?: number;
  /** Simulator name shown in results. */
  label?: string;
  /** Felucca-family only: boot-head rule of the installed firmware's updater (default from its identity). */
  headRule?: SimHeadRule;
}

export interface SimState {
  mode: SimMode;
  cable: boolean;
  identity: string | null;
  variant: SimVariant;
  portName: string | null;
  usb: { vid: number; pid: number } | null;
  bootHeadValid: boolean;
  appValid: boolean;
  updateRecord: boolean;
  loaderBootsWithoutApp: number;
  flashSha256: string;
  bootHeadSha256: string;
  sectorsErased: number;
  sectorsWritten: number;
  flashJedecId: number;
  lastRefusal: string | null;
  events: string[];
}

const FLASH_SIZE = PROTOCOL.FLASH_SIZE;
const SECTOR = 4096;
const BOOT_HEAD = 0x4000;

class SimRefusal extends Error {}
class SimPowerLoss extends Error {}

type Read = { address: number; length: number };
type Session = Generator<Read, void, Uint8Array>;

interface ActiveSession {
  stage: 1 | 2;
  gen: Session;
  pending: Read;
  tries: number;
  sentAt: number;
  /** 0-based index of the pending data request within the stage. */
  index: number;
  bytes: number;
  corrupted: boolean;
}

const u16 = (b: Uint8Array, o: number): number => b[o]! | (b[o + 1]! << 8);

export class SimulatedFm1 {
  readonly label: string;
  private flash = new Uint8Array(FLASH_SIZE).fill(0xff);
  private mode: SimMode = 'off';
  private cable = true;
  private variant: SimVariant;
  private identityOverride: string | null;
  private readonly known = new Map<string, SimFirmwareInfo>();
  private runningIdentity: string | null = null;
  private runningBuildId: string | null = null;
  private headRule: SimHeadRule = 'bootable';
  private loaderIdentity: string | null = null;
  private staged: { ota: Uint8Array; kind: LoaderKind } | null = null;
  private updateRecord = false;
  private loaderBootsWithoutApp = 0;
  private armed: { imageLength: number; buildId: string } | null = null;
  private session: ActiveSession | null = null;
  private outbox: Uint8Array[] = [];
  private enumeration = 0;
  private rebootAt: number | null = null;
  private rebootInto: 'boot' | 'hang' = 'boot';
  private faults: SimFaults;
  private readonly o: SimulatedFm1Options;
  private sectorsErased = 0;
  private sectorsWritten = 0;
  private writesNeeded = 0;
  private lastRefusal: string | null = null;
  private events: string[] = [];
  private requestsInStage = 0;
  private clock = 0;

  constructor(options: SimulatedFm1Options) {
    this.o = options;
    this.label = options.label ?? 'simulated FM-1';
    this.variant = options.variant ?? 'stock';
    this.identityOverride = options.identity ?? null;
    this.faults = { ...(options.faults ?? {}) };
    const pkg = parseFwsc(options.installed);
    this.flash.set(pkg.flashRaw, 0);
    this.register(options.installed, this.variant, options.buildId);
    if (options.headRule) {
      const k = this.imageKey(pkg.flashRaw, pkg.flashLayout.appArea?.end || pkg.flashRaw.length);
      const i = this.known.get(k);
      if (i) this.known.set(k, { ...i, headRule: options.headRule });
    }
    for (const k of options.knownFirmware ?? []) this.register(k.fwsc, k.variant, k.buildId);
    const start = options.startMode ?? 'app';
    if (start === 'rom') { this.flash.fill(0xff, 0, SECTOR); }
    if (start === 'dead') { this.flash.fill(0xff, BOOT_HEAD, BOOT_HEAD + SECTOR); }
    if (start === 'update-loader') {
      this.staged = { ota: pkg.ota, kind: classifyLoader(pkg.ota).kind };
      this.updateRecord = true;
    }
    this.boot(0);
  }

  // ----------------------------------------------------------------------------- public surface

  /** Tell the simulator which identity (and behaviour) a package's flash image has when it runs. */
  register(fwsc: Uint8Array, variant?: SimVariant, buildId?: string): void {
    const pkg = parseFwsc(fwsc);
    const info = classifyIdentityText(pkg.identity);
    const appEnd = pkg.flashLayout.appArea?.end || pkg.flashRaw.length;
    const feluccaLoader = classifyLoader(pkg.ota).kind === 'felucca-family';
    const plain = pkg.identity.replace('SIM', '');
    // FM-1_7XY with a Felucca-family loader is Skiff (skiff BUILDING.md:46); other unknown identities with that loader run a Felucca-family updater too
    const family = info.family === 'unknown' && feluccaLoader ? 'felucca-family' : info.family;
    const v: SimVariant = variant ?? (family === 'fm1-open' ? 'fm1-open' : family === 'felucca-family' ? 'felucca-family' : info.family === 'unknown' && !/^FM-1_0\d\d$/.test(plain) ? 'other-firmware' : 'stock');
    const headRule: SimHeadRule = /^FM-1_7\d\d$/.test(plain) || /^FM-1_91[0-6]$/.test(plain) ? 'equal' : 'bootable';
    this.known.set(this.imageKey(pkg.flashRaw, appEnd), { identity: pkg.identity, variant: v, buildId, headRule });
  }

  setFaults(faults: SimFaults): void { this.faults = { ...faults }; }

  /** MIDI ports the host can currently see (0 or 1). A new id after every re-enumeration, as with real USB. */
  ports(): MidiPortInfo[] {
    if (!this.cable || (this.mode !== 'app' && this.mode !== 'update-loader')) return [];
    return [{ id: `sim:${this.label}:${this.enumeration}`, name: this.portName()!, manufacturer: 'FM1box simulator', state: 'connected' }];
  }
  /** USB ids, as an operator would read them in the OS device list. */
  usb(): { vid: number; pid: number } | null {
    if (!this.cable) return null;
    if (this.mode === 'rom') return { ...ROM_MODE_USB };
    if (this.mode === 'update-loader') return { vid: 0x4d4a, pid: 0x4155 };
    if (this.mode === 'app') return { vid: 0x4c4a, pid: 0xc755 };
    return null;
  }

  /** A complete MIDI message from the host. */
  receive(bytes: Uint8Array, now: number): void {
    this.clock = now;
    if (!this.cable || (this.mode !== 'app' && this.mode !== 'update-loader')) return;
    if (sameBytes(bytes, ENTER_UPDATE)) return this.onUpgradeCommand(now);
    if (sameBytes(bytes, SOFT_KEY_ROM)) {
      // Stock and Felucca firmware enter the mask-ROM download mode (wiki MIDI-and-USB.md:128).
      if (this.mode === 'app' && (this.variant === 'stock' || this.variant === 'felucca-family' || this.variant === 'other-firmware')) {
        this.event('soft key received: entering mask-ROM download mode');
        this.session = null;
        this.mode = 'rom';
        this.enumeration++;
      }
      return;
    }
    const d = decodeFrameDetailed(bytes, { maxWire: 700 });
    if (!d.ok) return;
    const { command, payload } = d.frame;
    if (command === CMD.IDENTITY) {
      // The plain query, or the one-byte "full" form which only felucca-bsp apps answer (ota.c:197-208).
      if (payload.length === 0 || (payload.length === 1 && payload[0] === 1 && this.variant === 'felucca-family' && this.mode === 'app')) {
        this.outbox.push(encodeIdentityReply(this.identityText(payload.length === 1), this.o.reportFlashId ? (this.o.flashJedecId ?? 0x856014) : null));
      }
      return;
    }
    if (this.mode === 'app' && this.variant === 'fm1-open' && !this.session) {
      if (command === CMD.CAPABILITY && payload.length === 0) {
        this.outbox.push(encodeCapabilityReply({ family: PROTOCOL.FAMILY_FM1, state: 0, build: this.runningBuildId ?? '00'.repeat(32) }));
        return;
      }
      if (command === CMD.ARM && payload.length === 38) {
        const ok = payload[0] === 1 && payload[1] === PROTOCOL.FAMILY_FM1;
        this.armed = ok ? { imageLength: le(payload, 2, 4), buildId: hex(payload.subarray(6, 38)) } : null;
        this.outbox.push(encodeFrame(CMD.ARM, [ok ? 0 : 1]));
        return;
      }
    }
    if (command === CMD.BLOCK && this.session) this.onBlockAnswer(payload, now, bytes);
  }

  /** Messages for the host since the last call. */
  drain(): Uint8Array[] {
    const out = this.outbox;
    this.outbox = [];
    return this.cable ? out : [];
  }

  tick(now: number): void {
    this.clock = now;
    if (this.rebootAt !== null && now >= this.rebootAt) {
      this.rebootAt = null;
      if (this.rebootInto === 'hang') { this.mode = 'dead'; this.event('the device did not come back on USB'); }
      else this.boot(now);
    }
    const s = this.session;
    if (!s) return;
    if (now - s.sentAt < (this.o.readTryMs ?? 5000)) return;
    if (s.tries < 3) {
      s.tries++;
      s.sentAt = now;
      this.outbox.push(encodeBlockRequest(s.pending.address, s.pending.length));
      return;
    }
    // The loader asks "success?" and goes on even if no answer matches (ldr_core.c:490-492; wiki :101-102).
    if (s.stage === 2 && s.pending.address === PROTOCOL.STAGE2_DONE) return this.advance(new Uint8Array(8), now);
    this.endSession(`no valid answer to the read at 0x${s.pending.address.toString(16)} after 3 tries`, now);
  }

  unplugCable(): void {
    if (!this.cable) return;
    this.cable = false;
    this.outbox = [];
    this.event('USB cable unplugged');
  }
  plugCable(): void {
    if (this.cable) return;
    this.cable = true;
    this.enumeration++;
    this.event('USB cable plugged in');
  }
  /** Operator switches the device off and on again. */
  powerCycle(now: number): void {
    this.clock = now;
    this.event('power cycled');
    this.session = null;
    this.outbox = [];
    this.armed = null;
    this.rebootAt = null;
    this.boot(now);
  }

  /**
   * A mask-ROM transport backed by this simulator's flash, for rehearsing device.extract. It answers as
   * "WL82 UBOOT1.00" only while the simulated unit is in mask-ROM mode with the cable in; read-only.
   */
  romTransport(): { identify(): Promise<{ vendor: string; product: string; flashId?: number }>; readFlash(offset: number, length: number, onProgress?: (done: number, total: number) => void): Promise<Uint8Array> } {
    const inRom = (): boolean => this.cable && this.mode === 'rom';
    return {
      identify: async () => (inRom() ? { vendor: 'WL82', product: 'UBOOT1.00', flashId: this.o.flashJedecId ?? 0x856014 } : { vendor: 'none', product: 'not in mask-ROM mode' }),
      readFlash: async (offset, length, onProgress) => {
        if (!inRom()) throw new Error('the simulated device is not in mask-ROM mode');
        onProgress?.(length, length);
        return this.flash.slice(offset, offset + length);
      },
    };
  }

  flashCopy(): Uint8Array { return this.flash.slice(); }
  flashRange(start: number, end: number): Uint8Array { return this.flash.slice(start, end); }

  state(): SimState {
    const check = this.bootCheck();
    return {
      mode: this.mode,
      cable: this.cable,
      identity: this.mode === 'app' || this.mode === 'update-loader' ? this.identityText(false) : null,
      variant: this.variant,
      portName: this.portName(),
      usb: this.usb(),
      bootHeadValid: check.head,
      appValid: check.app,
      updateRecord: this.updateRecord,
      loaderBootsWithoutApp: this.loaderBootsWithoutApp,
      flashSha256: sha256Hex(this.flash),
      bootHeadSha256: sha256Hex(this.flash.subarray(0, BOOT_HEAD)),
      sectorsErased: this.sectorsErased,
      sectorsWritten: this.sectorsWritten,
      flashJedecId: this.o.flashJedecId ?? 0x856014,
      lastRefusal: this.lastRefusal,
      events: this.events.slice(-40),
    };
  }

  // ----------------------------------------------------------------------------- boot

  private imageKey(image: Uint8Array, length: number): string {
    return sha256Hex(image.subarray(BOOT_HEAD, length));
  }

  private bootCheck(): { head: boolean; app: boolean; appEnd: number } {
    let head = false;
    let app = false;
    let appEnd = 0;
    try {
      const l = decodeFlashImage(this.flash).layout;
      head = !!l.header?.crcOk && !!l.uboot && l.uboot.stored !== 'unrecognized' && l.uboot.banks.length > 0 && l.uboot.banks.every((b) => b.crcOk) && l.chipKey !== null;
      app = head && !!l.appArea?.decoded && l.appArea.crcOk && l.appImage?.crcOk === true;
      appEnd = l.appArea?.end || 0;
    } catch { /* unreadable flash = nothing valid */ }
    return { head, app, appEnd };
  }

  private boot(now: number): void {
    void now;
    this.session = null;
    this.armed = null;
    this.enumeration++;
    const check = this.bootCheck();
    if (!check.head) {
      this.mode = 'rom';
      this.runningIdentity = null;
      this.event('boot: boot head invalid -> mask-ROM download mode (4C4A:8057, no MIDI)');
      return;
    }
    if (this.updateRecord && this.staged) {
      this.loaderBootsWithoutApp++;
      if (this.loaderBootsWithoutApp > 2) {
        this.mode = 'rom';
        this.event('boot: third arrival in the update loader without a normal boot -> mask-ROM download mode');
        return;
      }
      this.mode = 'update-loader';
      const product = (this.identityOverride ?? this.runningIdentity ?? 'FM-1_000').split('_')[0];
      this.loaderIdentity = this.staged.kind === 'felucca-family' ? 'ota-FM-1_900' : this.staged.kind === 'vendor' || product === 'FM-1' ? 'ota-FM-1_015' : `ota-${product}_015`;
      this.event(`boot: update record pending -> update loader (${this.loaderIdentity})`);
      return;
    }
    if (!check.app) {
      this.mode = 'dead';
      this.runningIdentity = null;
      this.event('boot: app area invalid and no update record -> no USB device at all');
      return;
    }
    const info = this.known.get(this.imageKey(this.flash, check.appEnd));
    this.loaderBootsWithoutApp = 0;
    this.mode = 'app';
    if (this.faults.identityAfterFlash && this.sectorsWritten > 0) {
      this.runningIdentity = this.faults.identityAfterFlash;
    } else {
      this.runningIdentity = info?.identity ?? 'FM-1_UNKNOWN';
    }
    if (info) { this.variant = info.variant; this.runningBuildId = info.buildId ?? null; this.headRule = info.headRule ?? 'bootable'; }
    this.event(`boot: app running as ${this.identityText(false)}`);
  }

  private identityText(full: boolean): string {
    if (this.mode === 'update-loader') return this.loaderIdentity ?? 'ota-FM-1_015';
    const id = this.identityOverride ?? this.runningIdentity ?? 'FM-1_UNKNOWN';
    // felucca-bsp firmware shortens "<name>_<digits…>" to three digits for the plain query (ota.c:166-172).
    if (!full && this.variant === 'felucca-family') {
      const us = id.indexOf('_');
      if (us > 0 && /^\d{4,}$/.test(id.slice(us + 1))) return id.slice(0, us + 4);
    }
    return id;
  }

  private portName(): string | null {
    if (this.mode === 'update-loader') return this.staged?.kind === 'felucca-family' ? 'Felucca Update' : 'ota-FM-1';
    if (this.mode !== 'app') return null;
    // a configured port name belongs to the firmware family the device started with (Skiff: "Felucca"); another family after a flash enumerates under its own
    if (this.o.portName && this.variant === (this.o.variant ?? 'stock')) return this.o.portName;
    return this.variant === 'other-product' ? 'USB-Midi' : 'FM-1 Midi';
  }

  private event(text: string): void {
    this.events.push(text);
    if (this.events.length > 200) this.events.shift();
  }

  private scheduleReboot(into: 'boot' | 'hang' = 'boot'): void {
    const now = this.clock;
    this.session = null;
    this.mode = 'rebooting';
    this.enumeration++;
    this.rebootInto = into;
    this.rebootAt = now + (this.o.rebootMs ?? 1500);
  }

  // ----------------------------------------------------------------------------- sessions

  private onUpgradeCommand(now: number): void {
    if (this.session) return;
    if (this.o.updateBrokenOnThisFlash) { this.event('upgrade command ignored: this firmware does not know the flash part'); return; }
    if (this.mode === 'app') {
      if (this.variant === 'other-product') { this.event('upgrade command received by another product'); }
      if (this.variant === 'fm1-open' && !this.armed) { this.event('upgrade command ignored: FM1 Open was not armed for a package'); return; }
      this.begin(1, this.stage1(), now);
    } else if (this.mode === 'update-loader') {
      this.begin(2, this.stage2(), now);
    }
  }

  private begin(stage: 1 | 2, gen: Session, now: number): void {
    this.requestsInStage = 0;
    this.event(`stage ${stage} session started`);
    this.session = { stage, gen, pending: { address: 0, length: 0 }, tries: 0, sentAt: now, index: -1, bytes: 0, corrupted: false };
    this.advance(undefined, now);
  }

  private advance(data: Uint8Array | undefined, now: number): void {
    const s = this.session;
    if (!s) return;
    try {
      const r = data === undefined ? s.gen.next() : s.gen.next(data);
      if (r.done) { if (this.session === s) this.session = null; return; }
      const stall = this.faults.stallAfterRequests;
      if (stall && stall.stage === s.stage && this.requestsInStage >= stall.requests) {
        this.event(`fault: device hangs after ${this.requestsInStage} requests in stage ${s.stage}`);
        this.session = null;
        return;
      }
      s.pending = r.value;
      s.tries = 1;
      s.sentAt = now;
      s.index++;
      s.corrupted = false;
      this.requestsInStage++;
      this.outbox.push(encodeBlockRequest(r.value.address, r.value.length));
    } catch (err) {
      if (err instanceof SimPowerLoss) {
        this.session = null;
        this.mode = 'off';
        this.enumeration++;
        this.outbox = [];
        this.event(`fault: ${err.message}`);
        return;
      }
      if (err instanceof SimRefusal) return this.endSession(err.message, now);
      throw err;
    }
  }

  private endSession(reason: string, now: number): void {
    void now;
    const s = this.session;
    this.session = null;
    this.lastRefusal = reason;
    if (!s) return;
    if (s.stage === 1) {
      // "any failure erases the staging area and Felucca carries on" (ota.c:19-20)
      this.staged = null;
      this.updateRecord = false;
      this.armed = null;
      this.event(`stage 1 refused/aborted: ${reason} — staging discarded, firmware carries on`);
    } else {
      this.event(`stage 2 aborted: ${reason} — the loader stays up and waits for a new upgrade command`);
    }
  }

  private onBlockAnswer(payload: Uint8Array, now: number, wire: Uint8Array): void {
    const s = this.session!;
    const a = decodeBlockResponse(payload);
    // The device takes only the answer to the request it is waiting on, with the exact length (ota.c:254-259).
    if (!a || a.address !== s.pending.address || a.length !== s.pending.length) return;
    void wire;
    const f = this.faults;
    const isData = s.pending.address < PROTOCOL.STAGE1_DONE;
    if (isData && f.rejectChecksum && f.rejectChecksum.stage === s.stage && f.rejectChecksum.index === s.index) return;
    let data = a.data;
    if (isData && f.corruptBlock && f.corruptBlock.stage === s.stage && f.corruptBlock.index === s.index && !s.corrupted) {
      s.corrupted = true;
      if (f.corruptBlock.how === 'frame') return; // checksum failed in transit: dropped, asked again after the try timeout
      data = data.slice();
      data[data.length >> 1]! ^= 0x5a;
    }
    if (isData) {
      s.bytes += a.length;
      if (f.unplugAtByte && f.unplugAtByte.stage === s.stage && s.bytes >= f.unplugAtByte.bytes) {
        this.faults = { ...f, unplugAtByte: undefined };
        this.event(`fault: cable pulled after ${s.bytes} bytes of stage ${s.stage}`);
        this.unplugCable();
        return; // the device keeps waiting for this block; its tries time out
      }
    }
    this.advance(data, now);
  }

  // The package as the device sees it: header + entry list (ota.c:356-384).
  private *readHead(): Generator<Read, { flash: { off: number; len: number; crc: number } | null; ota: { off: number; len: number; crc: number } | null }, Uint8Array> {
    const hdr = new Uint8Array(1024);
    hdr.set(yield { address: 0, length: 512 }, 0);
    hdr.set(yield { address: 512, length: 512 }, 512);
    lfsrCipher(hdr, 0, 64, 0xffff);
    const count = u16(hdr, 8);
    if (crc16Xmodem(hdr, 2, 62) !== u16(hdr, 0) || count === 0 || count > 11 || crc16Xmodem(hdr, 64, count * 80) !== u16(hdr, 2)) throw new SimRefusal('package header or entry list CRC is wrong');
    let flash: { off: number; len: number; crc: number } | null = null;
    let ota: { off: number; len: number; crc: number } | null = null;
    for (let i = 0; i < count; i++) {
      const at = 64 + i * 80;
      lfsrCipher(hdr, at, 80, 0xffff);
      const entry = { off: le(hdr, at + 8, 4), len: le(hdr, at + 12, 4), crc: u16(hdr, at + 4) };
      if (u16(hdr, at) === 0) flash = entry;
      if (u16(hdr, at) === 100) ota = entry;
    }
    return { flash, ota };
  }

  private *readRange(off: number, len: number): Generator<Read, Uint8Array, Uint8Array> {
    const out = new Uint8Array(len);
    for (let i = 0; i < len; i += 512) {
      const n = Math.min(512, len - i);
      out.set(yield { address: off + i, length: n }, i);
    }
    return out;
  }

  private *finish(address: number): Generator<Read, boolean, Uint8Array> {
    const answer = yield { address, length: 8 };
    return sameBytes(answer, [115, 117, 99, 99, 101, 115, 115, 0]);
  }

  private *stage1(): Session {
    if (this.variant === 'other-product') throw new SimRefusal('this is not an FM-1: its updater does not accept the package');
    const head = yield* this.readHead();
    if (!head.ota) throw new SimRefusal('the package has no update loader');
    // The first block of the package's loader, to see whose it is (ota.c:398-404). The loader is read again from
    // its start when it is staged, so with nothing in between the host sees the same request twice in a row —
    // as real firmware does (evidence/emu-stage1.json).
    const first = yield { address: head.ota.off, length: Math.min(512, head.ota.len) };
    const own = classifyLoader(first).kind === 'felucca-family';
    const official = containsMark(first, SIM_VENDOR_LIKE_MARK);
    if (this.variant === 'felucca-family' && this.headRule === 'equal' && !own) {
      // Skiff / Felucca < 1.7: M-VAVE's loader or its own only (-7); M-VAVE's must bring the unit's own boot head (-5),
      // compared in 32 reads of 512 bytes right after the 3 reads before them (skiff ota.c:458-475, web/fm1ota.js:30-40)
      if (!official) throw new SimRefusal('-7: the package loader is neither M-VAVE’s nor this firmware’s own; nothing staged');
      if (!head.flash) throw new SimRefusal('-3: the package has no flash image');
      for (let i = 0; i < BOOT_HEAD; i += 512) {
        const b = yield { address: head.flash.off + i, length: 512 };
        if (!sameBytes(b, this.flash.subarray(i, i + 512))) throw new SimRefusal(`-5: the package's boot head differs from the unit's at 0x${i.toString(16)}; nothing staged`);
      }
    } else if (head.flash && (!own || this.variant === 'stock')) {
      // What M-VAVE's firmware checks before it stages anything: a flash header with a correct CRC (wiki :79-82).
      const fh = (yield { address: head.flash.off, length: 64 }).slice();
      lfsrCipher(fh, 0, 32, 0xffff);
      if (crc16Xmodem(fh, 2, 30) !== u16(fh, 0)) throw new SimRefusal('flash.bin does not start with a valid flash header');
      if (this.variant === 'stock') {
        const incoming = yield { address: head.flash.off + BOOT_HEAD, length: 64 };
        if (sameBytes(incoming, this.flash.subarray(BOOT_HEAD, BOOT_HEAD + 64))) throw new SimRefusal('the package is the firmware that is already installed (stock firmware refuses repeats)');
      }
    }
    const ota = yield* this.readRange(head.ota.off, head.ota.len);
    if (crc16Xmodem(ota) !== head.ota.crc) throw new SimRefusal('the update loader in the package fails its CRC');
    this.staged = { ota, kind: classifyLoader(ota).kind };
    // The loader is staged in a spare flash area: 0xE0000 on Felucca-family firmware, ending at 0xE7F00 on stock V15 (wiki :65-74).
    const stageAt = this.variant === 'felucca-family' || this.variant === 'other-firmware' ? 0xe0000 : 0xe7f00 - 0x5000;
    this.flash.fill(0xff, stageAt, stageAt + 0x5000);
    this.flash.set(ota.subarray(0, Math.min(ota.length, 0x4f00)), stageAt + 32);
    const ok = yield* this.finish(PROTOCOL.STAGE1_DONE);
    if (!ok) throw new SimRefusal('the host did not confirm stage 1');
    this.updateRecord = true; // nothing is committed before the host's "success" (ota.c:19)
    this.event('stage 1 complete: update record written, restarting into the loader');
    this.scheduleReboot(this.faults.loaderNeverAppears ? 'hang' : 'boot');
  }

  private *stage2(): Session {
    const head = yield* this.readHead();
    if (!head.flash) throw new SimRefusal('the package has no flash image');
    const kind = this.staged?.kind ?? 'unknown';
    // 2b: the whole flash.bin once, against its CRC, before anything is erased (ldr_core.c:130-147)
    const image = yield* this.readRange(head.flash.off, head.flash.len);
    if (crc16Xmodem(image) !== head.flash.crc) throw new SimRefusal('flash.bin fails its CRC; nothing was erased');
    // the package's app area must decrypt with THIS chip's key (ldr_core.c:265-273)
    const mine = decodeFlashImage(this.flash).layout.chipKey;
    const theirs = decodeFlashImage(image).layout;
    if (mine !== null && theirs.chipKey !== mine && kind === 'felucca-family') throw new SimRefusal('the package is for another chip key; nothing was erased');
    if (kind === 'felucca-family' && !(theirs.appArea?.decoded && theirs.appArea.crcOk)) throw new SimRefusal('the app area of the package is not valid; nothing was erased');
    const start = kind === 'felucca-family' ? BOOT_HEAD : 0;
    let needing = 0;
    for (let s = start; s < image.length; s += SECTOR) {
      // 3: the sector again from the host, as checked in 2b (ldr_core.c:530-541)
      const sector = yield* this.readRange(head.flash.off + s, Math.min(SECTOR, image.length - s));
      if (!sameBytes(sector, image.subarray(s, s + sector.length))) throw new SimRefusal(`sector 0x${s.toString(16)} came in different from the checked pass`);
      if (sameBytes(sector, this.flash.subarray(s, s + sector.length))) continue; // equal sectors are skipped
      const loss = this.faults.powerLossAtSector;
      this.flash.fill(0xff, s, s + SECTOR);
      this.sectorsErased++;
      if (loss && loss.index === needing) {
        this.faults = { ...this.faults, powerLossAtSector: undefined };
        if (loss.recordSurvives === false) { this.updateRecord = false; this.staged = null; }
        throw new SimPowerLoss(`power lost after erasing sector 0x${s.toString(16)} (${needing + 1}th written sector)`);
      }
      this.flash.set(sector, s);
      this.sectorsWritten++;
      needing++;
    }
    this.writesNeeded = needing;
    // 4: ask "success", then clear the record and reset (ldr_core.c:487-507). The loader goes on even without an answer.
    yield* this.finish(PROTOCOL.STAGE2_DONE);
    this.updateRecord = false;
    this.staged = null;
    this.event(`stage 2 complete: ${needing} sectors written, update record cleared, restarting`);
    this.scheduleReboot(this.faults.appNeverReturns ? 'hang' : 'boot');
  }
}

function containsMark(b: Uint8Array, mark: string): boolean {
  outer: for (let i = 0; i + mark.length <= b.length; i++) {
    for (let j = 0; j < mark.length; j++) if (b[i + j] !== mark.charCodeAt(j)) continue outer;
    return true;
  }
  return false;
}
function sameBytes(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}
function hex(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i++) s += b[i]!.toString(16).padStart(2, '0');
  return s;
}

export type { FirmwareFamily };

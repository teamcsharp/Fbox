/**
 * Update engine: the host side of the FM-1 SysEx update as a pure, clock-injected state machine.
 *
 * The device drives the transfer (it pulls blocks); the host only answers [WebUpdate.js:339-375]. The engine
 * therefore never "writes" anything itself and — by construction — never retries: it is single-use. After any
 * failure it stops, classifies the failure, states which device state that most likely leaves behind and what
 * the operator should do next. A new attempt needs a new engine, i.e. a new tool call and a new approval.
 *
 * Driver contract (Web MIDI driver in webmidi.ts, simulation harness in simulate.ts):
 *   start(now, port)                the port preflight identified is open
 *   receive(bytes, now)             every complete MIDI message from the current port
 *   portLost(now)                   the current port disconnected
 *   portAttached(port, now)         answering a `scan` effect: a candidate port was opened
 *   tick(now)                       regularly (timeouts)
 *   drain()                         effects to carry out, in order
 *
 * Sequence and timeouts follow the official updater [WebUpdate.js:243, 403-452]; M-UPGRADE's timings are in
 * [AL-255 11-ota-protocol.md:88-104].
 */
import {
  CMD, ENTER_UPDATE, PROTOCOL, decodeArmAck, decodeBlockRequest, decodeCapability, decodeFrameDetailed, decodeIdentityReply,
  describeMessage, encodeArm, encodeBlockResponse, encodeCapabilityQuery, encodeIdentityQuery, encodeStageAck, type BlockRequest,
} from './protocol';

export type FailureKind =
  | 'device_disconnected'
  | 'timeout'
  | 'checksum_rejected'
  | 'wrong_target'
  | 'protocol_error'
  /** The transfer finished but the device did not come back as the expected firmware. */
  | 'verification_failed'
  /** The operator cancelled. */
  | 'cancelled';

export type EnginePhase =
  | 'idle' | 'identify' | 'capability' | 'arm'
  | 'stage1' | 'stage1-settle' | 'await-loader' | 'loader-identify'
  | 'stage2' | 'stage2-settle' | 'await-app' | 'app-identify' | 'app-identify-full' | 'verify-capability'
  | 'done' | 'failed';

/** What the device most likely looks like after the engine stopped. Derived from how far the protocol got. */
export type LikelyDeviceState =
  /** Nothing that changes the device was sent. */
  | 'unchanged'
  /** Stage 1 was interrupted: the running firmware discards its staging and carries on [ota.c:19-20]. */
  | 'app-running-staging-discarded'
  /** Stage 1 was confirmed: the update record is committed, the loader should start; the app area is untouched. */
  | 'loader-pending-app-intact'
  /** Stage 2 was interrupted: the app area may be partly rewritten. The loader normally comes back after power-on. */
  | 'app-area-partially-written'
  /** The loader reported the end of its write, but the new firmware was not confirmed. */
  | 'written-not-verified'
  /** The device answered with the expected identity after the update. */
  | 'updated';

export interface UpdateTiming {
  /** Identity query timeout and attempts [WebUpdate.js:251-254]. */
  identifyMs: number;
  identifyAttempts: number;
  /** Other query timeout [WebUpdate.js:208]. */
  queryMs: number;
  /** "10 s idle in stage 1, 180 s in the write stage, 40 s to reconnect" [WebUpdate.js:243]. */
  stage1IdleMs: number;
  stage2IdleMs: number;
  reconnectMs: number;
  /** Keep the port open after a stage ack: M-UPGRADE holds it 3000 ms [11-ota-protocol.md:95-96]. */
  settleMs: number;
  /**
   * The same request repeated this many times in a row means the device keeps rejecting our answer.
   * One repeat is normal: real firmware reads some blocks twice by design (measured against stock V15 and
   * Felucca 1.8.4 in the emulator, evidence/emu-stage1.json; ota.c:398,417), and a device tries each read three
   * times (ota.c:238). The limit is therefore above 2 x 3 - 1 so the engine never cuts the device's own retries short.
   */
  maxRepeats: number;
}
export const DEFAULT_TIMING: UpdateTiming = {
  identifyMs: 750, identifyAttempts: 2, queryMs: 1500, stage1IdleMs: 10_000, stage2IdleMs: 180_000, reconnectMs: 40_000, settleMs: 3000, maxRepeats: 6,
};

export interface EnginePort {
  id: string;
  name: string;
}

export interface UpdateEngineOptions {
  /** The de-slotted package image the device addresses (parseFwsc().inner). */
  image: Uint8Array;
  /** Identity markers of the package: what the device must answer after the update. */
  packageIdentity: string;
  /**
   * The identity preflight read from the device. The engine re-reads it and refuses on any difference
   * ("a stale Connect result is insufficient" [WebUpdate.js:418]).
   */
  expectedDeviceIdentity: string;
  /**
   * 'legacy'  identity + request-driven update, no arming (stock firmware, community firmware) [WebUpdate.js:296-301]
   * 'tagged'  FM1 Open: capability query + arm with the package build id before the upgrade command [WebUpdate.js:419-426]
   * 'loader'  the device is already in the package's update loader: start at stage 2 [WebUpdate.js:290-292,417]
   */
  entry: 'legacy' | 'tagged' | 'loader';
  /** Identity the update loader must answer with; null = any `ota-` identity of the same product. */
  expectedLoaderIdentity: string | null;
  /** FM1 Open only: update family and 32-byte build id (hex) from the package's build metadata. */
  family?: number;
  buildId?: string | null;
  /**
   * After the update, confirm the installed build through the capability block (FM1 Open packages only; stock
   * firmware has no build hash, so its identity is the only check [WebUpdate.js:436-443]).
   */
  confirmBuild?: boolean;
  timing?: Partial<UpdateTiming>;
  /** Marks every log entry and the result; set by the simulation harness only. */
  simulated?: boolean;
}

export interface StageStats {
  requests: number;
  /** Requests for the same block as the one before. */
  repeats: number;
  /** Distinct package bytes the device pulled. */
  bytesCovered: number;
  /** All data bytes sent, repeats included. */
  bytesServed: number;
  finished: boolean;
  startedAt: number | null;
  finishedAt: number | null;
}

export interface UpdateProgress {
  phase: EnginePhase;
  stage: 0 | 1 | 2 | 3;
  /** 0..1 within the stage, by distinct bytes pulled (the device reads the image more than once). */
  fraction: number;
  requests: number;
  bytesCovered: number;
  imageBytes: number;
  message: string;
}

export interface EngineLogEntry {
  t: number;
  dir: 'tx' | 'rx' | 'info' | 'error';
  text: string;
}

export interface UpdateFailure {
  kind: FailureKind;
  message: string;
  phase: EnginePhase;
  /** 0 before the upgrade command, 1 verification stage, 2 write stage, 3 after the write. */
  stage: 0 | 1 | 2 | 3;
  deviceState: LikelyDeviceState;
  /** What the operator should do next. Never "try again automatically". */
  nextStep: string;
}

export interface UpdateResult {
  ok: boolean;
  simulated: boolean;
  failure: UpdateFailure | null;
  deviceState: LikelyDeviceState;
  identityBefore: string | null;
  loaderIdentity: string | null;
  identityAfter: string | null;
  /** True once the upgrade command of the write stage was sent: from then on the flash may have changed. */
  destructiveWriteStarted: boolean;
  stage1: StageStats;
  stage2: StageStats;
  corruptFramesReceived: number;
  ignoredMessages: number;
  /** Always 0: the engine has no retry path. Present so that evidence states it explicitly. */
  automaticRetries: 0;
  startedAt: number | null;
  finishedAt: number | null;
  log: EngineLogEntry[];
  logTruncated: boolean;
}

export type EngineEffect =
  | { type: 'send'; bytes: Uint8Array; note: string }
  | { type: 'release-port'; reason: string }
  | { type: 'scan'; mode: 'loader' | 'app' }
  | { type: 'progress'; progress: UpdateProgress }
  | { type: 'finished'; result: UpdateResult };

const NEXT_STEP: Record<LikelyDeviceState, string> = {
  unchanged: 'Nothing was written. Check the cable and that no other MIDI program has the port open, scan again and re-run the pre-flight checks before a new attempt.',
  'app-running-staging-discarded': 'The running firmware should carry on unchanged. Leave the device on, scan again; when it answers with its normal identity re-run the pre-flight checks. A new attempt needs a new approval.',
  'loader-pending-app-intact': 'The device should now be in its update loader with the old firmware still intact. Do NOT power-cycle it repeatedly. Scan again: if an "ota-…" identity answers, start the flash again with the SAME package (new approval) — it resumes at the write stage. If its normal identity answers, it did not accept the package; nothing was written.',
  'app-area-partially-written': 'The firmware area is probably incomplete, so the device may not start. Keep it powered and connected; do NOT power-cycle it twice in a row. Scan again: if an "ota-…" identity answers, flash the SAME package again (new approval). If nothing answers, follow the recovery guide (device.recoveryGuide).',
  'written-not-verified': 'The loader reported that it finished, but the new firmware was not confirmed. Wait 30 seconds, power-cycle the device once, scan and run device.verifyBoot. If it does not answer, follow the recovery guide.',
  updated: 'Run device.verifyBoot and check sound, keys and display on the device.',
};

const newStats = (): StageStats => ({ requests: 0, repeats: 0, bytesCovered: 0, bytesServed: 0, finished: false, startedAt: null, finishedAt: null });
const MAX_LOG = 12_000;

export class UpdateEngine {
  readonly timing: UpdateTiming;
  private readonly o: UpdateEngineOptions;
  private phaseValue: EnginePhase = 'idle';
  private effects: EngineEffect[] = [];
  private log: EngineLogEntry[] = [];
  private logTruncated = false;
  private port: EnginePort | null = null;
  private deadline = 0;
  private attempts = 0;
  private reconnectDeadline = 0;
  private lastActivity = 0;
  private lastRequest: BlockRequest | null = null;
  private consecutiveRepeats = 0;
  private covered: Uint8Array;
  private stage1 = newStats();
  private stage2 = newStats();
  private corruptFrames = 0;
  private ignored = 0;
  private identityBefore: string | null = null;
  private loaderIdentity: string | null = null;
  private identityAfter: string | null = null;
  private lastSeenWhileWaiting: string | null = null;
  private destructive = false;
  private startedAt: number | null = null;
  private finishedAt: number | null = null;
  private resultValue: UpdateResult | null = null;
  private lastProgressAt = -1;
  private identifyFull = false;

  constructor(options: UpdateEngineOptions) {
    if (!(options.image instanceof Uint8Array) || options.image.length < 1024) throw new Error('UpdateEngine: image must be the parsed package image.');
    if (options.entry === 'tagged' && (!options.buildId || !/^[0-9a-f]{64}$/.test(options.buildId))) throw new Error('UpdateEngine: FM1 Open (tagged) updates need the package build id (64 hex characters).');
    this.o = options;
    this.timing = { ...DEFAULT_TIMING, ...options.timing };
    this.covered = new Uint8Array(Math.ceil(options.image.length / 8));
  }

  get phase(): EnginePhase { return this.phaseValue; }
  get finished(): boolean { return this.phaseValue === 'done' || this.phaseValue === 'failed'; }
  get result(): UpdateResult | null { return this.resultValue; }
  /** Effects produced since the last call, in order. */
  drain(): EngineEffect[] {
    const e = this.effects;
    this.effects = [];
    return e;
  }

  // ------------------------------------------------------------------------------- driver events

  start(now: number, port: EnginePort): void {
    if (this.phaseValue !== 'idle') throw new Error('UpdateEngine is single-use: create a new engine (and obtain a new approval) for another attempt.');
    this.startedAt = now;
    this.port = port;
    this.note(now, 'info', `${this.o.simulated ? '[SIMULATION] ' : ''}update started on port "${port.name}" — package ${this.o.packageIdentity}, image ${this.o.image.length} bytes, entry ${this.o.entry}`);
    this.phaseValue = 'identify';
    this.attempts = 0;
    this.sendIdentityQuery(now, false);
  }

  receive(bytes: Uint8Array, now: number): void {
    if (this.finished || this.phaseValue === 'idle') return;
    const decoded = decodeFrameDetailed(bytes);
    if (!decoded.ok) {
      if (decoded.reason === 'bad_checksum' || decoded.reason === 'bad_length' || decoded.reason === 'bad_7bit') {
        this.corruptFrames++;
        this.note(now, 'error', `rx ${describeMessage(bytes).summary} — ignored; the device repeats a request it got no answer for`);
      } else this.ignored++;
      return;
    }
    const { command, payload } = decoded.frame;
    switch (this.phaseValue) {
      case 'identify': return this.onIdentify(command, payload, now);
      case 'capability': return this.onCapability(command, payload, now);
      case 'arm': return this.onArm(command, payload, now);
      case 'stage1': case 'stage2': return this.onBlock(command, payload, now);
      case 'stage1-settle': case 'stage2-settle': return this.onSettle(command, payload, now);
      case 'loader-identify': return this.onLoaderIdentity(command, payload, now);
      case 'app-identify': case 'app-identify-full': return this.onAppIdentity(command, payload, now);
      case 'verify-capability': return this.onVerifyCapability(command, payload, now);
      default: this.ignored++;
    }
  }

  portLost(now: number): void {
    if (this.finished || this.phaseValue === 'idle') return;
    this.port = null;
    switch (this.phaseValue) {
      case 'stage1-settle':
        this.note(now, 'info', 'port disappeared after the stage 1 acknowledgement (expected: the device restarts into its update loader)');
        return this.beginAwait('loader', now);
      case 'stage2-settle':
        this.note(now, 'info', 'port disappeared after the stage 2 acknowledgement (expected: the device restarts)');
        return this.beginAwait('app', now);
      case 'await-loader': case 'await-app':
        return;
      case 'loader-identify':
        this.phaseValue = 'await-loader';
        this.push({ type: 'scan', mode: 'loader' });
        return;
      case 'app-identify': case 'app-identify-full': case 'verify-capability':
        this.phaseValue = 'await-app';
        this.push({ type: 'scan', mode: 'app' });
        return;
      default:
        return this.fail(now, 'device_disconnected', 'The MIDI port disconnected.');
    }
  }

  portAttached(port: EnginePort, now: number): void {
    if (this.phaseValue !== 'await-loader' && this.phaseValue !== 'await-app') return;
    this.port = port;
    this.note(now, 'info', `candidate port "${port.name}" opened`);
    this.phaseValue = this.phaseValue === 'await-loader' ? 'loader-identify' : 'app-identify';
    this.attempts = 0;
    this.sendIdentityQuery(now, false);
  }

  tick(now: number): void {
    if (this.finished || this.phaseValue === 'idle') return;
    switch (this.phaseValue) {
      case 'identify':
        if (now < this.deadline) return;
        if (this.attempts < this.timing.identifyAttempts) return this.sendIdentityQuery(now, this.identifyFull);
        return this.fail(now, 'timeout', 'The device did not answer the identity query.');
      case 'capability':
        if (now >= this.deadline) this.fail(now, 'wrong_target', 'The device did not answer the FM1 Open capability query although it was identified as FM1 Open. It is not the firmware this update was prepared for.');
        return;
      case 'arm':
        if (now >= this.deadline) this.fail(now, 'timeout', 'The device did not acknowledge the arm command.');
        return;
      case 'stage1': case 'stage2': {
        const idle = this.phaseValue === 'stage1' ? this.timing.stage1IdleMs : this.timing.stage2IdleMs;
        const stats = this.phaseValue === 'stage1' ? this.stage1 : this.stage2;
        // "Upgrade exceeded the maximum waiting time": a stage may not run longer than max(3 x idle, 120 s) [WebUpdate.js:343].
        if (stats.startedAt !== null && now - stats.startedAt >= Math.max(idle * 3, 120_000)) {
          return this.fail(now, 'timeout', `The stage did not finish within ${Math.max(idle * 3, 120_000)} ms although the device kept requesting data (${stats.requests} requests).`);
        }
        if (now - this.lastActivity < idle) return;
        if (this.consecutiveRepeats >= 2 || this.corruptFrames > 0) {
          return this.fail(now, 'checksum_rejected', this.consecutiveRepeats >= 2
            ? `The device asked ${this.consecutiveRepeats + 1} times for the block at 0x${(this.lastRequest?.address ?? 0).toString(16)} and then stopped: it kept rejecting the answer (length or checksum).`
            : `${this.corruptFrames} message(s) from the device failed their checksum and the device then stopped requesting data.`);
        }
        return this.fail(now, 'timeout', stats.requests === 0
          ? `The device never requested data after the upgrade command (waited ${idle} ms). Stock firmware refuses a package it considers a repeat of the installed one, and firmware that does not know the flash part starts no update at all.`
          : `The device stopped requesting data (${stats.requests} requests answered, idle for ${idle} ms).`);
      }
      case 'stage1-settle':
        if (now >= this.deadline) this.beginAwait('loader', now);
        return;
      case 'stage2-settle':
        if (now >= this.deadline) this.beginAwait('app', now);
        return;
      case 'await-loader': case 'await-app':
        if (now >= this.reconnectDeadline) this.failReconnect(now);
        return;
      case 'loader-identify': case 'app-identify': case 'app-identify-full': {
        if (now >= this.reconnectDeadline) return this.failReconnect(now);
        if (now < this.deadline) return;
        if (this.attempts < this.timing.identifyAttempts) return this.sendIdentityQuery(now, this.phaseValue === 'app-identify-full');
        this.note(now, 'info', `port "${this.port?.name ?? '?'}" did not answer the identity query; looking further`);
        this.rejectPort(this.phaseValue === 'loader-identify' ? 'loader' : 'app', 'no identity answer');
        return;
      }
      case 'verify-capability':
        if (now >= this.deadline) this.fail(now, 'verification_failed', 'The device came back with the expected identity but did not answer the capability query, so the installed build could not be confirmed.');
        return;
      default:
    }
  }

  /** Operator abort. Stopping in the write stage has the same effect on the device as pulling the cable. */
  cancel(now: number): void {
    if (this.finished || this.phaseValue === 'idle') return;
    this.fail(now, 'cancelled', 'Cancelled by the operator.');
  }

  // ------------------------------------------------------------------------------- phases

  private sendIdentityQuery(now: number, full: boolean): void {
    this.attempts++;
    this.deadline = now + this.timing.identifyMs;
    this.send(now, encodeIdentityQuery(full), full ? 'identity query (full form)' : 'identity query');
  }

  private onIdentify(command: number, payload: Uint8Array, now: number): void {
    if (command !== CMD.IDENTITY) { this.ignored++; return; }
    const reply = decodeIdentityReply(payload);
    if (!reply) return this.fail(now, 'protocol_error', 'The identity answer is malformed (expected 27 bytes of printable ASCII).');
    this.identityBefore = reply.text;
    this.note(now, 'rx', `identity "${reply.text}"`);
    // felucca-bsp firmware answers "<name>_<first three digits>" to the plain query and its whole identity only
    // to the one-byte form [ota.c:5-14]; pre-flight read the whole one, so ask for it before comparing.
    if (reply.text !== this.o.expectedDeviceIdentity && !this.identifyFull && /_\d{3}$/.test(reply.text) && this.o.expectedDeviceIdentity.startsWith(reply.text)) {
      this.identifyFull = true;
      this.attempts = 0;
      return this.sendIdentityQuery(now, true);
    }
    if (reply.text !== this.o.expectedDeviceIdentity) {
      return this.fail(now, 'wrong_target', `The device now answers "${reply.text}", but the pre-flight checks were made for "${this.o.expectedDeviceIdentity}". The device changed or another device is on this port.`);
    }
    if (this.o.entry === 'loader') {
      if (!this.loaderMatches(reply.text)) return this.fail(now, 'wrong_target', `"${reply.text}" is not the update loader of this package.`);
      this.loaderIdentity = reply.text;
      return this.beginStage(2, now);
    }
    if (/^ota-/i.test(reply.text)) return this.fail(now, 'wrong_target', 'The device is in an update loader, but this attempt was prepared for a running firmware. Re-run the pre-flight checks.');
    if (this.o.entry === 'tagged') {
      this.phaseValue = 'capability';
      this.deadline = now + this.timing.queryMs;
      return this.send(now, encodeCapabilityQuery(), 'capability query (FM1 Open)');
    }
    this.beginStage(1, now);
  }

  private onCapability(command: number, payload: Uint8Array, now: number): void {
    if (command !== CMD.CAPABILITY) { this.ignored++; return; }
    const cap = decodeCapability(payload);
    if (!cap || cap.blockSize !== PROTOCOL.BLOCK_MAX || cap.flashSize !== PROTOCOL.FLASH_SIZE) return this.fail(now, 'protocol_error', 'The capability answer does not match the update protocol (block size 512, flash size 1 MiB).');
    if (!cap.loaderKnown) return this.fail(now, 'wrong_target', 'The device reports an unknown update program.');
    const family = this.o.family ?? PROTOCOL.FAMILY_FM1;
    if (cap.family !== family) return this.fail(now, 'wrong_target', `The device is update family ${cap.family}; this package is for family ${family}.`);
    if (cap.state !== 0) return this.fail(now, 'protocol_error', 'The device is already processing another update. Power-cycle it and start over.');
    if (cap.build === this.o.buildId) return this.fail(now, 'wrong_target', 'The device already runs exactly this build; there is nothing to install.');
    this.phaseValue = 'arm';
    this.deadline = now + this.timing.queryMs;
    this.send(now, encodeArm({ family: cap.family, imageLength: this.o.image.length, buildId: this.o.buildId! }), `arm: family ${cap.family}, image ${this.o.image.length} bytes, build ${this.o.buildId!.slice(0, 16)}…`);
  }

  private onArm(command: number, payload: Uint8Array, now: number): void {
    if (command !== CMD.ARM) { this.ignored++; return; }
    const ack = decodeArmAck(payload);
    if (!ack) return this.fail(now, 'protocol_error', 'Malformed arm acknowledgement.');
    if (!ack.accepted) return this.fail(now, 'wrong_target', `The device refused this package (arm code ${ack.code}).`);
    this.beginStage(1, now);
  }

  private beginStage(stage: 1 | 2, now: number): void {
    this.phaseValue = stage === 1 ? 'stage1' : 'stage2';
    const stats = stage === 1 ? this.stage1 : this.stage2;
    stats.startedAt = now;
    this.lastActivity = now;
    this.lastRequest = null;
    this.consecutiveRepeats = 0;
    this.covered.fill(0);
    if (stage === 2) this.destructive = true;
    this.send(now, ENTER_UPDATE, stage === 1 ? 'upgrade command — stage 1 (verification; the running firmware pulls the package)' : 'upgrade command — stage 2 (WRITE; the update loader pulls the package and writes the flash)');
    this.progress(now, true);
  }

  private onBlock(command: number, payload: Uint8Array, now: number): void {
    if (command !== CMD.BLOCK || payload.length !== 8) { this.ignored++; return; }
    const req = decodeBlockRequest(payload)!;
    const stage = this.phaseValue === 'stage1' ? 1 : 2;
    const stats = stage === 1 ? this.stage1 : this.stage2;
    if (req.length < 1 || req.length > PROTOCOL.BLOCK_MAX) return this.fail(now, 'protocol_error', `The device requested an invalid length (${req.length}).`);
    if (req.kind !== 'data') {
      const expected = stage === 1 ? 'stage1-done' : 'stage2-done';
      if (req.kind !== expected || req.length !== 8) return this.fail(now, 'protocol_error', `The device signalled the end of the wrong stage (0x${req.address.toString(16)}, length ${req.length}) during stage ${stage}.`);
      this.send(now, encodeStageAck(req), `stage ${stage} finished — answered "success"`);
      stats.finished = true;
      stats.finishedAt = now;
      this.lastRequest = req;
      this.phaseValue = stage === 1 ? 'stage1-settle' : 'stage2-settle';
      this.deadline = now + this.timing.settleMs;
      this.progress(now, true);
      return;
    }
    const image = this.o.image;
    if (req.address > image.length || req.length > image.length - req.address) {
      return this.fail(now, 'protocol_error', `The device requested 0x${req.address.toString(16)}+${req.length}, which is outside the package (${image.length} bytes).`);
    }
    const repeat = !!this.lastRequest && this.lastRequest.address === req.address && this.lastRequest.length === req.length && this.lastRequest.tag === req.tag;
    if (repeat) {
      stats.repeats++;
      this.consecutiveRepeats++;
      if (this.consecutiveRepeats >= this.timing.maxRepeats) {
        return this.fail(now, 'checksum_rejected', `The device requested the block at 0x${req.address.toString(16)} ${this.consecutiveRepeats + 1} times in a row: it keeps rejecting the answer (length or checksum).`);
      }
      this.note(now, 'info', `repeat request for 0x${req.address.toString(16)} (#${this.consecutiveRepeats}) — firmware reads some blocks twice by design; several in a row mean it does not accept the answer`);
    } else this.consecutiveRepeats = 0;
    this.lastRequest = req;
    this.lastActivity = now;
    stats.requests++;
    stats.bytesServed += req.length;
    this.send(now, encodeBlockResponse(req, image.subarray(req.address, req.address + req.length)), `block 0x${req.address.toString(16).padStart(6, '0')}+${req.length}`, true);
    for (let i = req.address; i < req.address + req.length; i++) {
      const index = i >>> 3;
      const bit = 1 << (i & 7);
      if (!(this.covered[index]! & bit)) { this.covered[index]! |= bit; stats.bytesCovered++; }
    }
    this.progress(now, false);
  }

  /** After a stage ack: answer bounded duplicate finish requests, as the official host does [WebUpdate.js:353-360]. */
  private onSettle(command: number, payload: Uint8Array, now: number): void {
    if (command !== CMD.BLOCK || payload.length !== 8) { this.ignored++; return; }
    const req = decodeBlockRequest(payload)!;
    const expected = this.phaseValue === 'stage1-settle' ? 'stage1-done' : 'stage2-done';
    if (req.kind === expected && req.length === 8) this.send(now, encodeStageAck(req), 'duplicate finish request — answered "success" again');
    else this.ignored++;
  }

  private beginAwait(what: 'loader' | 'app', now: number): void {
    if (this.port) this.push({ type: 'release-port', reason: what === 'loader' ? 'device restarts into its update loader' : 'device restarts into the new firmware' });
    this.port = null;
    this.phaseValue = what === 'loader' ? 'await-loader' : 'await-app';
    this.reconnectDeadline = now + this.timing.reconnectMs;
    this.lastSeenWhileWaiting = null;
    this.note(now, 'info', what === 'loader' ? 'waiting for the update loader to appear (ota-…)' : `waiting for the device to come back as "${this.o.packageIdentity}"`);
    this.push({ type: 'scan', mode: what });
    this.progress(now, true);
  }

  private rejectPort(mode: 'loader' | 'app', reason: string): void {
    this.push({ type: 'release-port', reason });
    this.port = null;
    this.phaseValue = mode === 'loader' ? 'await-loader' : 'await-app';
    this.push({ type: 'scan', mode });
  }

  private loaderMatches(text: string): boolean {
    if (this.o.expectedLoaderIdentity) return text === this.o.expectedLoaderIdentity;
    const product = this.o.packageIdentity.split('_')[0] ?? '';
    return /^ota-/i.test(text) && text.slice(4).startsWith(`${product}_`);
  }

  private onLoaderIdentity(command: number, payload: Uint8Array, now: number): void {
    if (command !== CMD.IDENTITY) { this.ignored++; return; }
    const reply = decodeIdentityReply(payload);
    if (!reply) { this.ignored++; return; }
    this.note(now, 'rx', `identity "${reply.text}"`);
    this.lastSeenWhileWaiting = reply.text;
    if (this.loaderMatches(reply.text)) {
      this.loaderIdentity = reply.text;
      return this.beginStage(2, now);
    }
    if (/^ota-/i.test(reply.text)) {
      return this.fail(now, 'wrong_target', `An update loader answered as "${reply.text}", but this package's loader should answer "${this.o.expectedLoaderIdentity ?? 'ota-<product>_…'}". Not writing to it.`);
    }
    this.rejectPort('loader', `answers "${reply.text}", not an update loader`);
  }

  private onAppIdentity(command: number, payload: Uint8Array, now: number): void {
    if (command !== CMD.IDENTITY) { this.ignored++; return; }
    const reply = decodeIdentityReply(payload);
    if (!reply) { this.ignored++; return; }
    this.note(now, 'rx', `identity "${reply.text}"`);
    this.lastSeenWhileWaiting = reply.text;
    const want = this.o.packageIdentity;
    if (reply.text === want) {
      this.identityAfter = reply.text;
      // A build id is known (FM1 Open package): the identity alone is not proof, confirm the build hash [WebUpdate.js:442-443].
      if (this.o.buildId && this.o.confirmBuild) {
        this.phaseValue = 'verify-capability';
        this.deadline = now + this.timing.queryMs;
        return this.send(now, encodeCapabilityQuery(), 'capability query (confirm the installed build)');
      }
      return this.succeed(now);
    }
    // felucca-bsp firmware answers "<name>_<first three digits>" to the plain query; ask for the whole identity [ota.c:5-14].
    if (this.phaseValue === 'app-identify' && /_\d{3}$/.test(reply.text) && want.startsWith(reply.text) && want.length > reply.text.length) {
      this.phaseValue = 'app-identify-full';
      this.attempts = 0;
      return this.sendIdentityQuery(now, true);
    }
    if (/^ota-/i.test(reply.text)) {
      // Still (or again) in the loader: keep looking until the reconnect deadline.
      return this.rejectPort('app', `still in the update loader ("${reply.text}")`);
    }
    this.identityAfter = reply.text;
    this.fail(now, 'verification_failed', `After the update the device answers "${reply.text}", not "${want}".`);
  }

  private onVerifyCapability(command: number, payload: Uint8Array, now: number): void {
    if (command !== CMD.CAPABILITY) { this.ignored++; return; }
    const cap = decodeCapability(payload);
    if (!cap) return this.fail(now, 'verification_failed', 'Malformed capability answer after the update.');
    if (cap.build !== this.o.buildId || cap.state !== 0 || cap.family !== (this.o.family ?? PROTOCOL.FAMILY_FM1)) {
      return this.fail(now, 'verification_failed', `The device restarted, but its build (${cap.build.slice(0, 16)}…) is not the one that was sent (${(this.o.buildId ?? '').slice(0, 16)}…).`);
    }
    this.note(now, 'rx', `capability: build ${cap.build.slice(0, 16)}… matches`);
    this.succeed(now);
  }

  private failReconnect(now: number): void {
    const seen = this.lastSeenWhileWaiting;
    if (this.phaseValue === 'await-loader' || this.phaseValue === 'loader-identify') {
      this.fail(now, 'timeout', seen
        ? `The update loader did not appear within ${this.timing.reconnectMs} ms; the device answers "${seen}" instead. It did not restart into its loader.`
        : `The update loader did not appear within ${this.timing.reconnectMs} ms and nothing else answered.`);
    } else {
      this.fail(now, 'verification_failed', seen
        ? `The device did not come back as "${this.o.packageIdentity}" within ${this.timing.reconnectMs} ms; the last answer was "${seen}".`
        : `The device did not come back within ${this.timing.reconnectMs} ms after the write stage. Nothing answers.`);
    }
  }

  // ------------------------------------------------------------------------------- outcome

  private stageNumber(): 0 | 1 | 2 | 3 {
    switch (this.phaseValue) {
      case 'stage1': case 'stage1-settle': case 'await-loader': case 'loader-identify': return 1;
      case 'stage2': return 2;
      case 'stage2-settle': case 'await-app': case 'app-identify': case 'app-identify-full': case 'verify-capability': case 'done': return 3;
      default: return 0;
    }
  }

  private likelyState(): LikelyDeviceState {
    switch (this.phaseValue) {
      case 'stage1': return 'app-running-staging-discarded';
      case 'stage1-settle': case 'await-loader': case 'loader-identify': return 'loader-pending-app-intact';
      case 'stage2': return this.stage2.requests === 0 ? 'loader-pending-app-intact' : 'app-area-partially-written';
      case 'stage2-settle': case 'await-app': case 'app-identify': case 'app-identify-full': case 'verify-capability': return 'written-not-verified';
      case 'done': return 'updated';
      default: return 'unchanged';
    }
  }

  private succeed(now: number): void {
    this.phaseValue = 'done';
    this.note(now, 'info', `device answers "${this.identityAfter}" — update confirmed by identity${this.o.buildId && this.o.confirmBuild ? ' and build hash' : ''}`);
    this.finish(now, null);
  }

  private fail(now: number, kind: FailureKind, message: string): void {
    const phase = this.phaseValue;
    const stage = this.stageNumber();
    const deviceState = this.likelyState();
    this.note(now, 'error', `STOPPED: ${kind} — ${message}`);
    this.note(now, 'info', 'no automatic retry: a new attempt needs a new operator approval');
    if (this.port) this.push({ type: 'release-port', reason: 'update stopped' });
    this.port = null;
    this.phaseValue = 'failed';
    this.finish(now, { kind, message, phase, stage, deviceState, nextStep: NEXT_STEP[deviceState] });
  }

  private finish(now: number, failure: UpdateFailure | null): void {
    this.finishedAt = now;
    this.resultValue = {
      ok: !failure,
      simulated: !!this.o.simulated,
      failure,
      deviceState: failure ? failure.deviceState : 'updated',
      identityBefore: this.identityBefore,
      loaderIdentity: this.loaderIdentity,
      identityAfter: this.identityAfter,
      destructiveWriteStarted: this.destructive,
      stage1: { ...this.stage1 },
      stage2: { ...this.stage2 },
      corruptFramesReceived: this.corruptFrames,
      ignoredMessages: this.ignored,
      automaticRetries: 0,
      startedAt: this.startedAt,
      finishedAt: this.finishedAt,
      log: this.log,
      logTruncated: this.logTruncated,
    };
    this.progress(now, true);
    this.push({ type: 'finished', result: this.resultValue });
  }

  // ------------------------------------------------------------------------------- plumbing

  private push(e: EngineEffect): void { this.effects.push(e); }

  private send(now: number, bytes: Uint8Array, note: string, quiet = false): void {
    this.push({ type: 'send', bytes, note });
    this.note(now, 'tx', note, quiet);
  }

  private note(t: number, dir: EngineLogEntry['dir'], text: string, quiet = false): void {
    // Block answers are logged too (evidence), but the log is bounded.
    if (this.log.length >= MAX_LOG) {
      if (quiet) { this.logTruncated = true; return; }
      if (!this.logTruncated) this.logTruncated = true;
    }
    this.log.push({ t, dir, text });
  }

  progressSnapshot(): UpdateProgress {
    const stage = this.stageNumber();
    const stats = stage === 2 ? this.stage2 : this.stage1;
    const fraction = stage === 0 ? 0 : stage === 3 ? 1 : stats.finished ? 1 : Math.min(0.99, stats.bytesCovered / this.o.image.length);
    const message: Record<EnginePhase, string> = {
      idle: 'not started', identify: 'identifying the device', capability: 'reading the capability block', arm: 'arming the device for this package',
      stage1: 'stage 1 of 2 — the device verifies the package', 'stage1-settle': 'stage 1 finished', 'await-loader': 'waiting for the update loader',
      'loader-identify': 'identifying the update loader', stage2: 'stage 2 of 2 — WRITING FLASH, do not unplug', 'stage2-settle': 'write finished',
      'await-app': 'waiting for the device to restart', 'app-identify': 'identifying the restarted device', 'app-identify-full': 'identifying the restarted device',
      'verify-capability': 'confirming the installed build', done: 'update confirmed', failed: 'stopped',
    };
    return { phase: this.phaseValue, stage, fraction, requests: stats.requests, bytesCovered: stats.bytesCovered, imageBytes: this.o.image.length, message: message[this.phaseValue] };
  }

  private progress(now: number, force: boolean): void {
    if (!force && now - this.lastProgressAt < 100) return;
    this.lastProgressAt = now;
    this.push({ type: 'progress', progress: this.progressSnapshot() });
  }
}

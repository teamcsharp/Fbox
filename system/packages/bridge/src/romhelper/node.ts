/**
 * @fm1box/bridge/romhelper/node — wiring of the read-only mask-ROM helper into the bridge, and its tools
 * (docs/device-io-design.md §4.8, §4.9). Node only.
 *
 * `createRomHelper(host).transport` is passed to `registerBridgeTools(registry, host, { romTransport })`; the bridge's
 * `device.extract` then reads through it. The transport is null when no helper binary is packaged for this platform,
 * so the bridge keeps answering `rom_transport_unavailable` with the external-dump route.
 *
 * None of these tools carries the `flash` permission and none can write the device: the helper has no write
 * command. Running JieLi's RAM loader needs a single-use consent ticket that only `device.rom.prepare` issues, after
 * three explicit acknowledgements, the helper hash check, the loader hash check and (Windows) the UAC prompt — all
 * BEFORE the operator puts the unit into download mode, because the chip leaves that mode after a few idle seconds.
 */
import { z } from 'zod';
import { defineTool, fail, type HostServices, type ToolContext, type ToolDef, type ToolRegistry } from '@fm1box/tools';
import type { RomIdentity, RomTransport } from '../extract';
import type { HelperConnection, TimersLike } from './client';
import { CONSENT_TTL, ConsentLedger, ROM_CONSENT_TEXT } from './consent';
import { EXTERNAL_DUMP_ROUTE, RomHelperError, guidanceFor, type GuidanceOs, type RomHelperErrorCode } from './errors';
import { LoaderStore } from './loader-store';
import { REFERENCE_LOADER } from './protocol';
import { HelperSupervisor } from './supervisor';
import { HelperRomTransport, type HelperRomTransportOptions, type RomTransportEvent, type RomTransportState } from './transport';

/** Injection points (tests, and the desktop if it wants its own supervisor). */
export interface RomHelperOptions {
  supervisor?: HelperSupervisor;
  loaderStore?: LoaderStore;
  now?: () => number;
  timers?: TimersLike;
  platform?: NodeJS.Platform;
  /** Overrides of the transport's budgets (tests). */
  transport?: Partial<Pick<HelperRomTransportOptions, 'waitForDeviceMs' | 'sessionIdleMs' | 'maxSessionMs' | 'chunk' | 'keepalive'>>;
}

/** What `createRomHelper` returns. */
export interface RomHelper {
  /** Pass as BridgeDeps.romTransport. null when no helper binary is packaged for this platform. */
  transport: RomTransport | null;
  available(): { available: boolean; reason: string | null };
  tools: ToolDef[];
  dispose(): Promise<void>;
}

const STAMP = { simulated: false as const, validatedOnHardware: false as const };
const SUMMARY = (seconds: number) => `Arm a one-time mask-ROM read: upload and RUN JieLi's RAM loader (sha256 ${REFERENCE_LOADER.sha256.slice(0, 8)}...) on the single USB 4C4A:8057 device that appears within ${seconds} s. That identity is the chip family, not the FM-1. Flash is not written. Power-cycle the unit afterwards. Not validated on hardware.`;

/** Build the helper wiring for one app instance. Never starts the helper by itself. */
export function createRomHelper(host: HostServices, options: RomHelperOptions = {}): RomHelper {
  const now = options.now ?? (() => Date.now());
  const timers: TimersLike = options.timers ?? { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>) };
  const platform = options.platform ?? process.platform;
  const os: GuidanceOs = platform === 'win32' ? 'win32' : platform === 'darwin' ? 'darwin' : 'linux';
  const supervisor = options.supervisor ?? new HelperSupervisor({ resourcesDir: host.resourcesDir, timers });
  let loaderStore: LoaderStore | null = options.loaderStore ?? null;
  const loaders = (): LoaderStore => (loaderStore ??= new LoaderStore(host.cacheDir('rom-loader')));
  const ledger = new ConsentLedger(now);
  let prepared: HelperConnection | null = null;
  let expiry: unknown = null;
  const events: RomTransportEvent[] = [];

  let locateError: RomHelperError | null = null;
  try { supervisor.locate(); } catch (err) { locateError = err instanceof RomHelperError ? err : new RomHelperError('rom_helper_missing', String(err)); }

  const failWith = (err: unknown): never => {
    if (err instanceof RomHelperError) {
      return fail(err.code, err.message, { hint: [err.hint, guidanceFor(err.code, os)].filter(Boolean).join(' '), retryable: err.retryable, details: { ...STAMP, helperCode: err.helperCode ?? null, ...(err.details ?? {}) } });
    }
    throw err;
  };
  const alive = (): HelperConnection | null => (prepared && !prepared.client.closed ? prepared : null);
  const dropPrepared = async (): Promise<void> => {
    if (expiry !== null) { timers.clearTimeout(expiry); expiry = null; }
    const p = prepared;
    prepared = null;
    await p?.dispose();
  };

  const impl = new HelperRomTransport({
    connect: async () => {
      const c = alive();
      if (!c) throw new RomHelperError('rom_consent_required', 'The helper prepared by device.rom.prepare is no longer running.', 'run device.rom.prepare first');
      if (expiry !== null) { timers.clearTimeout(expiry); expiry = null; }
      prepared = null; // the transport owns it from here and disposes it when the session ends
      return c;
    },
    consent: ledger,
    loader: () => loaders().read(),
    timers, now,
    ...options.transport,
    onEvent: (e) => { events.push(e); if (events.length > 50) events.shift(); },
  });
  /** The bridge sees ToolFailures with the helper's code, message, hint and retryable (CR-B6). */
  const transport: (RomTransport & { close(): Promise<void>; state(): RomTransportState }) | null = locateError ? null : {
    identify: async (): Promise<RomIdentity> => { try { return await impl.identify(); } catch (err) { return failWith(err); } },
    readFlash: async (offset, length, onProgress) => { try { return await impl.readFlash(offset, length, onProgress); } catch (err) { return failWith(err); } },
    close: () => impl.close('closed by the bridge'),
    state: () => impl.state(),
  };

  const consentView = () => {
    const c = ledger.peek();
    return c ? { armed: true, expiresInMs: Math.max(0, c.expiresAt - now()), boundInstance: c.boundInstance, elevated: c.elevated } : { armed: false, expiresInMs: 0, boundInstance: null, elevated: false };
  };
  const loaderView = () => {
    try { const s = loaders().status(); return { installed: s.installed, sha256: s.record?.sha256 ?? null, bytes: s.record?.bytes ?? null, expectedSha256: REFERENCE_LOADER.sha256, expectedBytes: REFERENCE_LOADER.bytes }; }
    catch { return { installed: false, sha256: null, bytes: null, expectedSha256: REFERENCE_LOADER.sha256, expectedBytes: REFERENCE_LOADER.bytes }; }
  };
  const cancelAll = async (reason: string): Promise<void> => {
    ledger.revoke(reason);
    await impl.close(reason);
    await dropPrepared();
  };

  const tools: ToolDef[] = [
    defineTool({
      name: 'device.rom.status', family: 'device', version: '1.0.0', readOnly: true, permissions: ['device.read'], timeoutMs: 30_000,
      description: 'Mask-ROM extraction readiness: the read-only ROM helper (present, hash verified, version, backend, elevation, self-test), the operator-supplied RAM loader, the one-time consent, the session state, per-OS guidance and the next step. Starts the helper only for its hello and self-test; sends nothing to any device.',
      input: z.object({}),
      handler: async () => {
        const helper: Record<string, unknown> = { present: false, path: null, sha256Ok: false, version: null, proto: null, os: null, arch: null, backend: null, features: null, elevated: null, canElevate: null, selftest: null, problem: null };
        let problem: RomHelperErrorCode | null = null;
        try {
          const loc = supervisor.locate();
          helper.present = true; helper.path = loc.path;
          await supervisor.verifyBinary();
          helper.sha256Ok = true;
          const running = alive();
          const conn = running ?? (await supervisor.start());
          try {
            const h = conn.hello;
            Object.assign(helper, { version: h.version, proto: h.proto, os: h.os, arch: h.arch, backend: h.backend, features: h.features, elevated: h.elevated, canElevate: h.can_elevate, selftest: 'ok' });
          } finally { if (!running) await conn.dispose(); }
        } catch (err) {
          const e = err instanceof RomHelperError ? err : new RomHelperError('rom_protocol', String(err));
          problem = e.code; helper.problem = `${e.code}: ${e.message}`;
        }
        const loader = loaderView();
        const consent = consentView();
        if (!problem && !loader.installed) problem = 'rom_loader_missing';
        const next = problem
          ? guidanceFor(problem, os)
          : consent.armed ? 'Armed: put the FM-1 into download mode now (if Windows offers to format the disk, cancel), then run device.extract.' : 'Run device.rom.prepare (three acknowledgements; on Windows a UAC prompt) BEFORE putting the unit into download mode.';
        return { ...STAMP, available: !problem, helper, loader, consent, session: impl.state(), recentEvents: events.slice(-10), nextStep: next, externalRoute: EXTERNAL_DUMP_ROUTE };
      },
    }),
    defineTool({
      name: 'device.rom.scan', family: 'device', version: '1.0.0', readOnly: true, permissions: ['device.read'], timeoutMs: 30_000,
      description: 'List download-mode disks (USB 4C4A:8057) from OS metadata only: candidate count and paths, how many other disks were skipped. No device is opened and no SCSI command is sent.',
      input: z.object({}),
      handler: async () => {
        try {
          const running = alive();
          const conn = running ?? (await supervisor.start());
          try {
            const r = await conn.client.request('list', {});
            return { ...STAMP, candidates: r.devices.length, devices: r.devices.map((d) => ({ path: d.path, instance: d.instance, vendor: d.os_vendor, product: d.os_product, source: d.source })), otherDisksSkipped: r.other_disks_skipped, scsiCommandsSent: 0, note: 'USB 4C4A:8057 / "WL82 UBOOT1.00" identifies the JieLi chip family in download mode, not the FM-1.' };
          } finally { if (!running) await conn.dispose(); }
        } catch (err) { return failWith(err); }
      },
    }),
    defineTool({
      name: 'device.rom.loader.install', family: 'device', version: '1.0.0', permissions: ['fs.read', 'fs.write'], timeoutMs: 30_000,
      description: `Install your own copy of JieLi's RAM loader wl82loader.bin (exactly ${REFERENCE_LOADER.bytes} bytes, SHA-256 ${REFERENCE_LOADER.sha256}). FM1box never downloads or ships it. The file is copied into the app cache; its bytes are never returned or logged.`,
      input: z.object({ path: z.string().min(1).max(1024).describe('Absolute path of wl82loader.bin.') }),
      summarize: (i) => `Install the RAM loader from ${i.path} into the app cache (hash-checked)`,
      handler: (i) => {
        try { const r = loaders().install(i.path); return { ...STAMP, installed: true, sha256: r.sha256, bytes: r.bytes, installedAt: r.installedAt }; } catch (err) { return failWith(err); }
      },
    }),
    defineTool({
      name: 'device.rom.prepare', family: 'device', version: '1.0.0', permissions: ['device.read', 'device.write'], timeoutMs: 150_000,
      description: 'Arm ONE read-only mask-ROM extraction: verify the helper and the RAM loader, start the helper (Windows: elevated through UAC, now), look for a download-mode disk, and issue a single-use consent ticket. Then put the unit into download mode and run device.extract. Nothing is sent to a device by this tool. The RAM loader runs on the chip only when device.extract consumes the ticket.',
      input: z.object({
        acknowledgeRamLoader: z.literal(true).describe(ROM_CONSENT_TEXT.ramLoader),
        acknowledgeChipFamilyIdentity: z.literal(true).describe(ROM_CONSENT_TEXT.chipFamilyIdentity),
        acknowledgePowerCycle: z.literal(true).describe(ROM_CONSENT_TEXT.powerCycle),
        elevation: z.enum(['required', 'try-unelevated']).default('required'),
        armSeconds: z.number().int().min(CONSENT_TTL.min / 1000).max(CONSENT_TTL.max / 1000).default(CONSENT_TTL.default / 1000),
      }),
      summarize: (i) => SUMMARY(i.armSeconds),
      handler: async (i, ctx: ToolContext) => {
        try {
          if (locateError) throw locateError;
          await cancelAll('prepared again');
          const loader = loaders().read();
          const conn = platform === 'win32' && i.elevation === 'required' ? await supervisor.startElevated() : await supervisor.start();
          prepared = conn;
          const list = await conn.client.request('list', {});
          if (list.devices.length > 1) { await dropPrepared(); throw new RomHelperError('rom_ambiguous_device', `${list.devices.length} download-mode disks are attached.`, 'Attach only your FM-1.'); }
          const bound = list.devices[0] ?? null;
          const ticket = ledger.issue({
            boundInstance: bound?.instance ?? null, loaderSha256: loader.sha256, elevated: conn.elevated, source: ctx.source,
            acknowledged: { ramLoader: true, chipFamilyIdentity: true, powerCycle: true }, ttlMs: i.armSeconds * 1000,
          });
          expiry = timers.setTimeout(() => { expiry = null; if (!ledger.peek()) void dropPrepared(); }, ticket.expiresAt - now() + 50);
          return {
            ...STAMP, armed: true, consentId: ticket.id, expiresInMs: ticket.expiresAt - now(), elevated: conn.elevated,
            helper: { version: conn.hello.version, backend: conn.hello.backend, role: conn.hello.role },
            candidate: bound ? { path: bound.path, instance: bound.instance } : null,
            nextStep: `${bound ? 'A download-mode disk is already present and is now bound to this consent.' : `Put the FM-1 into download mode NOW (within ${i.armSeconds} s): stock V15 / Felucca answer the external unbricker's softkey; Felucca-family firmware: OCT− + OCT+ held 5 s.`} Then run device.extract (method "rom") straight away — the chip leaves download mode after a few idle seconds.`,
            warnings: ['If Windows offers to format or repair the disk, CANCEL it.', ROM_CONSENT_TEXT.chipFamilyIdentity, ROM_CONSENT_TEXT.powerCycle],
          };
        } catch (err) { return failWith(err); }
      },
    }),
    defineTool({
      name: 'device.rom.cancel', family: 'device', version: '1.0.0', permissions: ['device.read'], timeoutMs: 15_000,
      description: 'Revoke the armed consent, close any ROM session and stop the helper (including the elevated worker).',
      input: z.object({}),
      handler: async () => {
        await cancelAll('cancelled by the operator');
        return { ...STAMP, cancelled: true, session: impl.state(), note: 'If the unit is in download mode, power-cycle it to leave.' };
      },
    }),
  ];

  return {
    transport,
    available: () => ({ available: !!transport && !locateError, reason: locateError ? `${locateError.code}: ${locateError.message}` : null }),
    tools,
    dispose: () => cancelAll('application closing').then(() => supervisor.disposeAll()),
  };
}

/** Register the `device.rom.*` tools (origin 'bridge.romhelper') and return the helper for `BridgeDeps.romTransport`. */
export function registerRomHelperTools(registry: ToolRegistry, host: HostServices, options: RomHelperOptions = {}): RomHelper {
  const helper = createRomHelper(host, options);
  registry.registerAll(helper.tools, 'bridge.romhelper');
  return helper;
}

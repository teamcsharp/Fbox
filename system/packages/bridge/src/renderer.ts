/**
 * Renderer services: the handlers main-process tools reach through host.callRenderer (services.ts). They run
 * the pure engines over Web MIDI. No React and no direct DOM access: the platform objects are injected, so the
 * same handlers are tested against a fake MIDIAccess backed by the simulated device.
 */
import { parseFwsc } from '@fm1box/hub';
import type { UpdateProgress, UpdateResult, UpdateTiming } from './engine';
import { pairPorts } from './identity';
import { sha256Hex } from './sha256';
import {
  BRIDGE_SERVICES, type FlashServiceRequest, type IdentifyServiceRequest, type IdentifyServiceResult, type ProbeServiceRequest,
  type ScanServiceResult, type StabilityServiceRequest, type StabilityServiceResult,
} from './services';
import { MidiError, identifyOverMidi, listMidi, matchAudioInput, probeNoteEcho, runUpdateOverMidi, stabilityOverMidi, type MidiTimeouts, type ProbeResult, type WebMidiAccessLike } from './webmidi';

export interface RendererDeps {
  /** navigator.requestMIDIAccess({ sysex: true }) */
  midiAccess: () => Promise<WebMidiAccessLike>;
  /** navigator.mediaDevices.enumerateDevices(), when available. */
  enumerateMedia?: () => Promise<ReadonlyArray<{ kind: string; label: string; deviceId: string }>>;
  onProgress?: (progress: UpdateProgress) => void;
  onFlashState?: (state: { running: boolean; result: UpdateResult | null }) => void;
  tickMs?: number;
  scanMs?: number;
  /** Test hooks: shorter query timeouts and engine timing. Production uses the protocol defaults. */
  timeouts?: MidiTimeouts;
  engineTiming?: Partial<UpdateTiming>;
}

export type RendererHandlers = Record<(typeof BRIDGE_SERVICES)[keyof typeof BRIDGE_SERVICES], (payload: unknown) => Promise<unknown>>;

function decodeBase64(text: string): Uint8Array {
  const bin = atob(text);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function createBridgeRendererServices(deps: RendererDeps): RendererHandlers {
  let flashing = false;
  let abort: { aborted: boolean; listeners: Array<() => void> } | null = null;

  const access = async (): Promise<WebMidiAccessLike> => {
    let a: WebMidiAccessLike;
    try { a = await deps.midiAccess(); } catch (err) {
      throw new MidiError('midi_unavailable', `Web MIDI is not available: ${err instanceof Error ? err.message : String(err)}`, 'MIDI with SysEx must be allowed for the app.');
    }
    if (a.sysexEnabled === false) throw new MidiError('no_sysex', 'MIDI access was granted without SysEx; the update protocol needs SysEx.');
    return a;
  };
  const media = async () => { try { return (await deps.enumerateMedia?.()) ?? []; } catch { return []; } };
  const busy = (): void => { if (flashing) throw Object.assign(new Error('A flash is in progress; the MIDI port is in use.'), { code: 'flash_in_progress', hint: 'Wait for it to finish.' }); };

  return {
    [BRIDGE_SERVICES.scan]: async (): Promise<ScanServiceResult> => {
      const a = await access();
      const { inputs, outputs } = listMidi(a);
      const candidates = pairPorts(inputs, outputs, { mode: 'any' }).map((p) => ({ inputId: p.input.id, outputId: p.output.id, name: p.input.name }));
      const audioInputs = (await media()).filter((d) => d.kind === 'audioinput').map((d) => ({ deviceId: d.deviceId, label: d.label }));
      return { sysex: a.sysexEnabled !== false, inputs, outputs, candidates, audioInputs };
    },
    [BRIDGE_SERVICES.identify]: async (payload): Promise<IdentifyServiceResult> => {
      busy();
      const req = (payload ?? {}) as IdentifyServiceRequest;
      const a = await access();
      const outcome = await identifyOverMidi(a, { ...req, timeouts: deps.timeouts });
      const devices = await media();
      return {
        devices: outcome.devices.map((d) => ({ identity: d.identity, port: d.port, audioInput: matchAudioInput(d.port.name, devices), wire: d.wire })),
        silent: outcome.silent,
        candidates: outcome.devices.length + outcome.silent.length,
      };
    },
    [BRIDGE_SERVICES.stability]: async (payload): Promise<StabilityServiceResult> => {
      busy();
      const req = payload as StabilityServiceRequest;
      return stabilityOverMidi(await access(), req.port, Math.max(1, Math.min(20, req.attempts)), deps.timeouts);
    },
    [BRIDGE_SERVICES.flash]: async (payload): Promise<UpdateResult> => {
      busy();
      const req = payload as FlashServiceRequest;
      const bytes = decodeBase64(req.packageBase64);
      // Independent re-check in the process that actually sends: the bytes are the approved package.
      const sha = sha256Hex(bytes);
      if (sha !== req.sha256) throw Object.assign(new Error(`The package that reached the flashing service has SHA-256 ${sha}, not the approved ${req.sha256}. Nothing was sent.`), { code: 'hash_mismatch' });
      const pkg = parseFwsc(bytes, { strict: true });
      if (pkg.identity !== req.engine.packageIdentity) throw Object.assign(new Error('The package identity does not match the request. Nothing was sent.'), { code: 'invalid_package' });
      const a = await access();
      flashing = true;
      const signal = { aborted: false, listeners: [] as Array<() => void> };
      abort = signal;
      deps.onFlashState?.({ running: true, result: null });
      let result: UpdateResult | null = null;
      try {
        result = await runUpdateOverMidi(a, { ...req.engine, image: pkg.inner, timing: { ...req.engine.timing, ...deps.engineTiming } }, {
          port: req.port,
          onProgress: deps.onProgress,
          signal: { get aborted() { return signal.aborted; }, addEventListener: (_t, l) => { signal.listeners.push(l); } },
          tickMs: deps.tickMs,
          scanMs: deps.scanMs,
        });
        return result;
      } finally {
        flashing = false;
        abort = null;
        deps.onFlashState?.({ running: false, result });
      }
    },
    [BRIDGE_SERVICES.cancel]: async (): Promise<{ cancelled: boolean }> => {
      if (!abort) return { cancelled: false };
      abort.aborted = true;
      for (const l of abort.listeners) l();
      return { cancelled: true };
    },
    [BRIDGE_SERVICES.probe]: async (payload): Promise<ProbeResult> => {
      busy();
      return probeNoteEcho(await access(), (payload as ProbeServiceRequest).port);
    },
  };
}

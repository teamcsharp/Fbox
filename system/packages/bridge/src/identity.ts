/**
 * Device identity: MIDI port name + 0x11 identity reply -> DeviceIdentity (pure).
 *
 * Detection is by port name plus the identity query, never by USB VID:PID alone: the stock id is known
 * only from community captures and FM1 Open's normal-mode id is unknown
 * (docs/discovery/hardware-and-toolchain.md §3.1, blocker 10). Citations use the keys from protocol.ts.
 */
import { type Capability, type IdentityReply } from './protocol';

export type FirmwareFamily = 'stock' | 'fm1-open' | 'felucca-family' | 'unknown';
export type LoaderState = 'app' | 'update-loader' | 'rom' | 'unknown';
export type IdentityConfidence = 'high' | 'medium' | 'low' | 'none';

export interface DeviceIdentity {
  /** Product name before the underscore, e.g. "FM-1"; null when nothing identified the device. */
  product: string | null;
  firmwareFamily: FirmwareFamily;
  /** Version digits after the underscore, verbatim ("015", "8000014"); null when absent. */
  version: string | null;
  loaderState: LoaderState;
  /** Evidence-labelled observations about the unit (flash part, flash size); never guessed. */
  hardwareRevisionHints: string[];
  confidence: IdentityConfidence;
  /** The identity string exactly as the device answered, or null when it did not answer. */
  identityText: string | null;
  portName: string | null;
  /** JEDEC id when the firmware reports it (felucca-bsp based firmware only), else null = not readable over MIDI. */
  flashJedecId: number | null;
  /** FM1 Open capability block when the device answered 0x31. */
  capability: Capability | null;
  /** Human-readable name of the firmware when the identity is in the community table; null otherwise. */
  firmwareName: string | null;
  notes: string[];
}

export const PRODUCT_FM1 = 'FM-1';

/** Port-name filters of the official updater [WU:227-228]. */
export const PORT_NAME_APP = /fm.?1|^usb.?midi(?:\s+\d+)?$/i;
export const PORT_NAME_LOADER = /fm.?1|felucca|sloop|clipper|ota|sinco|usb.?midi|composite/i;

export function portNameMatches(name: string | null | undefined, mode: 'app' | 'loader' | 'any' = 'any'): boolean {
  const n = name ?? '';
  if (mode === 'app') return PORT_NAME_APP.test(n);
  return PORT_NAME_LOADER.test(n) || PORT_NAME_APP.test(n);
}

export interface MidiPortInfo {
  id: string;
  name: string;
  manufacturer?: string;
  state: 'connected' | 'disconnected';
}
export interface PortPair {
  input: MidiPortInfo;
  output: MidiPortInfo;
}

/**
 * Pair inputs with outputs the way the official updater does [WU:229-238]: same name (and manufacturer when
 * that disambiguates); a lone input/output pair is accepted when names differ. Ambiguous inputs are dropped.
 */
export function pairPorts(inputs: readonly MidiPortInfo[], outputs: readonly MidiPortInfo[], opts: { mode?: 'app' | 'loader' | 'any'; all?: boolean } = {}): PortPair[] {
  const connectedInputs = inputs.filter((p) => p.state === 'connected');
  const connectedOutputs = outputs.filter((p) => p.state === 'connected');
  const candidates = connectedInputs.filter((p) => opts.all || portNameMatches(p.name, opts.mode ?? 'any'));
  const pairs: PortPair[] = [];
  for (const input of candidates) {
    const named = connectedOutputs.filter((o) => o.name === input.name);
    const exact = named.filter((o) => (o.manufacturer ?? '') === (input.manufacturer ?? ''));
    const found = exact.length === 1 ? exact : named.length === 1 ? named : !named.length && connectedInputs.length === 1 && connectedOutputs.length === 1 ? connectedOutputs : [];
    if (found.length === 1) pairs.push({ input, output: found[0]! });
  }
  return pairs;
}

// ---------------------------------------------------------------------------------------------
// Identity text classification
// ---------------------------------------------------------------------------------------------

/** FM1 Open application identities accepted by the official updater [WU:58]. */
const OPEN_IDENTITY = /^(FM1_OFFICIAL_OPEN|FM1_COMMUNITY_\d+|FM-1_8\d{6})$/;
/** FM1 Open's own loader: "ota-FM1C_" + 16 hex digits of the build hash [WU:149]. */
const OPEN_LOADER_IDENTITY = /^ota-FM1C_[0-9a-f]{16}$/;

interface KnownIdentity {
  test: RegExp;
  family: FirmwareFamily;
  name: string;
}
/**
 * Identity table from [WIKI Update-Protocol:181-197]. Only entries whose family the sources state are given a
 * family; everything else stays `unknown` (the firmware may still be perfectly fine — FM1box just cannot say
 * how its updater behaves).
 */
const KNOWN_APP_IDENTITIES: KnownIdentity[] = [
  { test: /^FM-1_01[456]$/, family: 'stock', name: 'M-VAVE stock' },
  { test: /^FM-1_0(0[89]|1[0-3])$/, family: 'stock', name: 'M-VAVE stock (older version seen in vendor logs)' },
  { test: OPEN_IDENTITY, family: 'fm1-open', name: 'M-VAVE FM1 Open' },
  { test: /^FM-1_900$/, family: 'felucca-family', name: 'SLOOP / ORBIT' },
  { test: /^FM-1_91\d$/, family: 'felucca-family', name: 'Felucca' },
  { test: /^FM-1_9[3789]\d$/, family: 'felucca-family', name: 'Felucca-family firmware (sloopDX / zp12 / Doom / Dinghy range)' },
  { test: /^FM-1_000$/, family: 'unknown', name: 'rescue / development build (ORBIT rescue, Optimist USB rescue, fm1-base dev)' },
  { test: /^FM-1_099$/, family: 'unknown', name: 'm-bootloader M-UPGRADE installer package' },
  { test: /^FM-1_0[2-9]\d$/, family: 'unknown', name: 'Baud Girl range' },
  { test: /^FM-1_5\d\d$/, family: 'unknown', name: 'Lunar range' },
  // [WIKI Update-Protocol:188] "FM-1_700, FM-1_720 … 769: Optimist's own firmware". Skiff X.Y answers FM-1_7XY too
  // [skiff BUILDING.md:46]; readDeviceIdentity reads it as Skiff when the port is named "Felucca" (observed on the
  // attached unit: FM-1_727 on "Felucca" = Skiff 2.7). Without that hint the family stays unknown.
  { test: /^FM-1_7(00|[2-6]\d)$/, family: 'unknown', name: 'Optimist (own firmware)' },
  { test: /^FM-1_7\d\d$/, family: 'unknown', name: 'Optimist / PERF-1 range' },
];

export interface IdentityTextInfo {
  product: string | null;
  version: string | null;
  loader: boolean;
  family: FirmwareFamily;
  firmwareName: string | null;
  /** True when the text matched a documented pattern. */
  recognized: boolean;
  notes: string[];
}

/** Split "ota-<product>_<version>" and classify the firmware family. Pure string logic; never throws. */
export function classifyIdentityText(text: string): IdentityTextInfo {
  // Synthetic (simulation-only) identities carry the marker "SIM"; they are classified like the identity they
  // imitate so that rehearsals exercise the same rules, and keep their own text.
  if (text.includes('SIM')) {
    const base = classifyIdentityText(text.replace('SIM', ''));
    const us = text.lastIndexOf('_');
    return { ...base, version: us > 0 ? text.slice(us + 1) : base.version, firmwareName: `SIMULATED ${base.firmwareName ?? 'firmware'}`, notes: [...base.notes, 'Synthetic identity used by the simulated device.'] };
  }
  const notes: string[] = [];
  const loader = /^ota-/i.test(text);
  const body = loader ? text.slice(4) : text;
  const us = body.lastIndexOf('_');
  const product = us > 0 ? body.slice(0, us) : body || null;
  const version = us > 0 && us < body.length - 1 ? body.slice(us + 1) : null;

  if (loader) {
    if (text === 'ota-FM-1_015') {
      notes.push('M-VAVE vendor update loader. It reports this fixed identity whichever firmware launched it (stock or FM1 Open) [WebUpdate.js:145-149].');
      return { product, version, loader, family: 'stock', firmwareName: 'M-VAVE vendor update loader', recognized: true, notes };
    }
    if (OPEN_LOADER_IDENTITY.test(text)) {
      return { product: PRODUCT_FM1, version: text.slice('ota-FM1C_'.length), loader, family: 'fm1-open', firmwareName: 'FM1 Open update loader', recognized: true, notes };
    }
    if (text === 'ota-FM-1_900') {
      notes.push('Felucca-family update loader, or m-bootloader MIDI mode — both answer ota-FM-1_900 [Update-Protocol-and-Installers.md:196].');
      return { product, version, loader, family: 'felucca-family', firmwareName: 'Felucca-family update loader / m-bootloader MIDI mode', recognized: true, notes };
    }
    notes.push('Update loader with an identity that is not in the reference table.');
    return { product, version, loader, family: 'unknown', firmwareName: null, recognized: false, notes };
  }

  if (/^FM1_(OFFICIAL_OPEN|COMMUNITY_\d+)$/.test(text)) {
    return { product: PRODUCT_FM1, version: null, loader, family: 'fm1-open', firmwareName: 'M-VAVE FM1 Open', recognized: true, notes };
  }
  for (const k of KNOWN_APP_IDENTITIES) {
    if (k.test.test(text)) return { product, version, loader, family: k.family, firmwareName: k.name, recognized: true, notes };
  }
  if (product === PRODUCT_FM1 && version && /^\d{3}$/.test(version)) {
    notes.push('A three-digit answer may be a shortened identity: felucca-bsp firmware answers only the first three digits to the plain query [ota.c:5-14]. Short answers can collide between firmwares.');
  }
  return { product, version, loader, family: 'unknown', firmwareName: null, recognized: false, notes };
}

// ---------------------------------------------------------------------------------------------
// Reader
// ---------------------------------------------------------------------------------------------

/** Flash parts observed on FM-1 units [Quixotic7__MvaveFM1Unbricker/fm1_unbrick.py:96-98]. */
export const KNOWN_FLASH_PARTS: Readonly<Record<number, string>> = {
  0x856014: 'Puya P25Q80 (1 MiB) — units up to 2026',
  0xb36014: 'UC25HQ80 (1 MiB) — units since about autumn 2026',
};
export const formatJedec = (id: number): string => `0x${id.toString(16).toUpperCase().padStart(6, '0')}`;

/** Mask-ROM download mode USB id; a mass-storage device with no MIDI port [fm1_unbrick.py:110-112]. */
export const ROM_MODE_USB = { vid: 0x4c4a, pid: 0x8057 } as const;

export interface IdentityObservation {
  portName?: string | null;
  /** Decoded 0x11 reply, or null/undefined when the device did not answer. */
  reply?: IdentityReply | null;
  /** FM1 Open capability block if the device answered 0x31. */
  capability?: Capability | null;
  /**
   * USB ids when something reports them (operator observation, a future native helper). Web MIDI does not
   * expose them, so this is normally absent. Used only as a hint, never as the sole basis for `app`/`update-loader`.
   */
  usb?: { vid: number; pid: number } | null;
}

/** Build a DeviceIdentity from what was observed. No observation -> everything unknown, confidence none. */
export function readDeviceIdentity(obs: IdentityObservation): DeviceIdentity {
  const portName = obs.portName ?? null;
  const notes: string[] = [];
  const hints: string[] = [];
  const reply = obs.reply ?? null;

  if (!reply) {
    const rom = !!obs.usb && obs.usb.vid === ROM_MODE_USB.vid && obs.usb.pid === ROM_MODE_USB.pid;
    if (rom) notes.push('USB id 4C4A:8057 is the chip\'s mask-ROM download mode (mass storage "WL82 UBOOT1.00"). It has no MIDI port; FM1box cannot talk to it.');
    else if (portName) notes.push('A MIDI port with a matching name is present but the device did not answer the identity query.');
    else notes.push('No device answered.');
    return {
      product: null, firmwareFamily: 'unknown', version: null, loaderState: rom ? 'rom' : 'unknown', hardwareRevisionHints: hints,
      confidence: rom ? 'medium' : portName && portNameMatches(portName) ? 'low' : 'none',
      identityText: null, portName, flashJedecId: null, capability: null, firmwareName: null, notes,
    };
  }

  const info = classifyIdentityText(reply.text);
  notes.push(...info.notes);
  let family = info.family;
  // FM-1_7XY is Skiff X.Y [skiff BUILDING.md:46] and also Optimist's range [WIKI Update-Protocol:188]. Skiff keeps
  // Felucca's USB product name "Felucca" [skiff README.md:137]; with that port name the answer is read as Skiff, a
  // Felucca fork whose updater is in the vendored sources (skiff firmware/src/ota.c).
  const skiff = !info.loader ? /^FM-1_7(\d)(\d)$/.exec(reply.text.replace('SIM', '')) : null;
  if (skiff && /felucca/i.test(portName ?? '')) {
    family = 'felucca-family';
    info.firmwareName = `${reply.text.includes('SIM') ? 'SIMULATED ' : ''}Skiff ${skiff[1]}.${skiff[2]} (Felucca fork)`;
    info.recognized = true;
    notes.push(`FM-1_7XY on a port named "Felucca" is read as Skiff ${skiff[1]}.${skiff[2]} (skiff BUILDING.md:46, README.md:137); Optimist uses the same identity range (fm1-dev wiki Update-Protocol-and-Installers.md:188).`);
  }
  const capability = obs.capability ?? null;
  if (capability) {
    if (family !== 'fm1-open') notes.push('The device answered the FM1 Open capability query (0x31) although its identity is not an FM1 Open identity.');
    if (!info.loader) family = 'fm1-open';
    hints.push(`flash size ${capability.flashSize} bytes, block size ${capability.blockSize} (reported by the firmware's capability block)`);
  } else if (family === 'fm1-open' && !info.loader) {
    notes.push('Identity looks like FM1 Open but no capability block was read; some third-party identities share the numeric prefix [WebUpdate.js:305-307].');
  }
  if (reply.flashJedecId !== null) {
    const part = KNOWN_FLASH_PARTS[reply.flashJedecId];
    hints.push(`flash JEDEC id ${formatJedec(reply.flashJedecId)}${part ? ` — ${part}` : ' — NOT one of the two parts observed on FM-1 units'} (reported by the firmware)`);
  } else {
    hints.push('flash part: not reported over MIDI by this firmware (readable only in mask-ROM mode with an external tool)');
  }

  const nameOk = portNameMatches(portName, info.loader ? 'loader' : 'any');
  if (portName && !nameOk) notes.push(`MIDI port name "${portName}" is not one the official updater would match.`);
  let confidence: IdentityConfidence = 'medium';
  if (info.recognized && info.product === PRODUCT_FM1 && nameOk) confidence = 'high';
  if (!info.recognized || !info.product) confidence = nameOk ? 'medium' : 'low';

  return {
    product: info.product,
    firmwareFamily: family,
    version: info.version,
    loaderState: info.loader ? 'update-loader' : 'app',
    hardwareRevisionHints: hints,
    confidence,
    identityText: reply.text,
    portName,
    flashJedecId: reply.flashJedecId,
    capability,
    firmwareName: info.firmwareName,
    notes,
  };
}

/** Stable, filesystem-safe key for a device identity. NOT a per-unit serial: none is readable over MIDI. */
export function deviceKey(id: Pick<DeviceIdentity, 'product' | 'firmwareFamily' | 'identityText'>): string {
  const clean = (s: string | null) => (s ?? 'unknown').replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[.-]+|[.-]+$/g, '').slice(0, 48) || 'unknown';
  return `${clean(id.product)}__${id.firmwareFamily}__${clean(id.identityText)}`;
}

/**
 * The identity an update loader launched from `pkg` will answer with [WU:148-149]:
 * the M-VAVE vendor loader always says ota-FM-1_015; FM1 Open's own loader says ota-FM1C_<build id prefix>.
 * Returns null when it cannot be predicted (any `ota-…` answer must then be judged by the caller).
 */
export function expectedLoaderIdentity(pkg: { loaderKind: 'vendor' | 'felucca-family' | 'unknown'; identity: string; buildId?: string | null; loaderIdentityHint?: string | null }): string | null {
  if (pkg.loaderKind === 'vendor') return 'ota-FM-1_015';
  // Felucca-family loaders carry their identity as a plain string (ota-FM-1_900 in Felucca 1.8.4, SLOOP 2.8.5 and Dinghy 0.6.1).
  if (pkg.loaderIdentityHint) return pkg.loaderIdentityHint;
  if (pkg.loaderKind === 'felucca-family') return 'ota-FM-1_900';
  if (OPEN_IDENTITY.test(pkg.identity) && pkg.buildId && /^[0-9a-f]{64}$/.test(pkg.buildId)) return `ota-FM1C_${pkg.buildId.slice(0, 16)}`;
  return null;
}

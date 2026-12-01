/**
 * System detection model and the parsers for OS command output (pure — no node:, no DOM).
 *
 * Every detected value is a Fact {value, source}. `value: null` means UNKNOWN: the UI shows it as
 * unknown and nothing downstream may substitute a guess. Parsers are defensive: malformed input
 * produces fewer facts, never invented ones.
 */

export interface Fact<T> {
  /** null = unknown (not detected); never a guess. */
  value: T | null;
  /** How the value was obtained (command, file, API), or why it is unknown. */
  source: string;
  note?: string;
}

export function fact<T>(value: T, source: string, note?: string): Fact<T> {
  return note ? { value, source, note } : { value, source };
}
export function unknownFact<T = never>(why: string): Fact<T> {
  return { value: null, source: `unknown: ${why}` };
}
export function isKnown<T>(f: Fact<T> | undefined | null): f is Fact<T> & { value: T } {
  return !!f && f.value !== null && f.value !== undefined;
}

export type GpuVendor = 'nvidia' | 'amd' | 'intel' | 'apple' | 'qualcomm' | 'other';
/** dedicated = VRAM on the card; unified = shares system RAM by design (Apple silicon, DGX Spark, Jetson); shared = integrated GPU borrowing system RAM. */
export type GpuMemoryKind = 'dedicated' | 'unified' | 'shared';

export interface GpuInfo {
  name: Fact<string>;
  vendor: Fact<GpuVendor>;
  memoryBytes: Fact<number>;
  memoryKind: Fact<GpuMemoryKind>;
  driverVersion: Fact<string>;
}

export type AccelBackendId = 'cuda' | 'rocm' | 'vulkan' | 'metal' | 'cpu';
export interface AccelBackend {
  id: AccelBackendId;
  /** true / false, or null when it could not be determined either way. */
  available: boolean | null;
  evidence: string;
}

export interface DiskInfo {
  role: string;
  path: string;
  /** Existing directory that was actually measured (nearest existing ancestor of `path`). */
  measuredAt: Fact<string>;
  volume: Fact<string>;
  freeBytes: Fact<number>;
  totalBytes: Fact<number>;
}

export interface AudioEndpoint { name: string; direction: 'output' | 'input' | 'unknown'; id?: string }
export interface MidiEndpoint { name: string; direction: 'input' | 'output' | 'unknown'; id?: string }
export interface UsbDevice {
  /** 4 hex digits, upper case. */
  vid: string;
  pid: string;
  name: string | null;
  manufacturer: string | null;
  serial: string | null;
  /** Label from a caller-supplied table of known devices (e.g. the FM-1 hardware profile); never hardcoded here. */
  match?: string;
}
export interface KnownUsbDevice { vid: string; pid: string; label: string }

export interface SystemInfo {
  detectedAt: string;
  durationMs: number;
  os: { platform: Fact<string>; name: Fact<string>; version: Fact<string>; build: Fact<string>; arch: Fact<string> };
  cpu: { model: Fact<string>; physicalCores: Fact<number>; logicalCores: Fact<number> };
  memory: { totalBytes: Fact<number> };
  gpus: Fact<GpuInfo[]>;
  acceleration: AccelBackend[];
  disks: DiskInfo[];
  audio: Fact<AudioEndpoint[]>;
  midi: Fact<MidiEndpoint[]>;
  usb: Fact<UsbDevice[]>;
  /** Things that went wrong while detecting (timeouts, missing commands). */
  warnings: string[];
}

// ---------------------------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------------------------

const MIB = 1024 * 1024;

export function safeJson(text: string): unknown {
  try {
    const start = text.search(/[[{]/);
    return start < 0 ? null : JSON.parse(text.slice(start));
  } catch {
    return null;
  }
}
const asArray = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === null || v === undefined ? [] : [v]);
const rec = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {});
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && /^\d+(\.\d+)?$/.test(v.trim()) ? Number(v) : null);

export function vendorFromText(text: string): GpuVendor | null {
  const t = text.toLowerCase();
  if (/ven_10de|\b10de\b|nvidia|geforce|quadro|\brtx\b|\bgtx\b/.test(t)) return 'nvidia';
  if (/ven_1002|ven_1022|\b1002\b|advanced micro devices|\bamd\b|radeon|\bati\b/.test(t)) return 'amd';
  if (/ven_8086|\b8086\b|intel/.test(t)) return 'intel';
  if (/apple/.test(t)) return 'apple';
  if (/qualcomm|adreno|qcom/.test(t)) return 'qualcomm';
  return null;
}

/** Windows 11 reports itself as 10.0.x; build >= 22000 is Windows 11. */
export function windowsNameFromBuild(build: number): string | null {
  if (!Number.isFinite(build) || build <= 0) return null;
  return build >= 22000 ? 'Windows 11' : build >= 10240 ? 'Windows 10' : null;
}

// ---------------------------------------------------------------------------------------------
// nvidia-smi
// ---------------------------------------------------------------------------------------------

export interface NvidiaSmiGpu { name: string; memoryTotalBytes: number | null; driverVersion: string | null }

/** Output of `nvidia-smi --query-gpu=name,memory.total,driver_version --format=csv,noheader,nounits`. */
export function parseNvidiaSmiCsv(text: string): NvidiaSmiGpu[] {
  const out: NvidiaSmiGpu[] = [];
  for (const line of text.split(/\r?\n/)) {
    const cols = line.split(',').map((c) => c.trim());
    if (cols.length < 3 || !cols[0] || /failed|error|not found|couldn't/i.test(line)) continue;
    const mib = /^\d+(\.\d+)?$/.test(cols[1]!) ? Number(cols[1]) : null; // "[N/A]" on unified-memory systems
    const driver = /^[\d.]+$/.test(cols[2]!) ? cols[2]! : null;
    out.push({ name: cols[0], memoryTotalBytes: mib === null ? null : Math.round(mib * MIB), driverVersion: driver });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Windows (PowerShell / CIM JSON)
// ---------------------------------------------------------------------------------------------

export interface WindowsHardware {
  os: { caption: string | null; version: string | null; build: string | null; arch: string | null };
  cpu: { name: string | null; cores: number | null; logical: number | null };
  gpus: GpuInfo[];
  gpuSource: string;
  skippedAdapters: string[];
}

const VIRTUAL_ADAPTER = /basic (display|render)|remote display|virtual|mirror|parsec|citrix|idd |indirect display|meta ?quest|displaylink/i;

/**
 * Parses the JSON printed by the hardware PowerShell script:
 *   { os: Win32_OperatingSystem, cpu: Win32_Processor[], video: Win32_VideoController[], reg: display class registry keys[] }
 * VRAM priority: nvidia-smi → registry HardwareInformation.qwMemorySize (64-bit) → Win32_VideoController.AdapterRAM
 * (a uint32 that saturates near 4 GiB, so values at the cap are reported as unknown).
 */
export function parseWindowsHardware(jsonText: string, nvidia: NvidiaSmiGpu[] = []): WindowsHardware | null {
  const root = safeJson(jsonText);
  if (!root || typeof root !== 'object') return null;
  const r = rec(root);
  const os = rec(r.os);
  const cpus = asArray(r.cpu).map(rec);
  const cores = cpus.reduce<number | null>((sum, c) => (num(c.NumberOfCores) === null ? sum : (sum ?? 0) + num(c.NumberOfCores)!), null);
  const logical = cpus.reduce<number | null>((sum, c) => (num(c.NumberOfLogicalProcessors) === null ? sum : (sum ?? 0) + num(c.NumberOfLogicalProcessors)!), null);
  const reg = asArray(r.reg).map(rec);
  const gpus: GpuInfo[] = [];
  const skipped: string[] = [];
  const usedNvidia = new Set<number>();

  for (const v of asArray(r.video).map(rec)) {
    const name = str(v.Name);
    const pnp = str(v.PNPDeviceID) ?? '';
    if (!name) continue;
    if (/^ROOT\\/i.test(pnp) || /^SWD\\/i.test(pnp) || VIRTUAL_ADAPTER.test(name)) {
      skipped.push(name);
      continue;
    }
    const vendor = vendorFromText(`${pnp} ${str(v.AdapterCompatibility) ?? ''} ${name}`);
    const regEntry = reg.find((e) => {
      const match = (str(e.MatchingDeviceId) ?? '').toLowerCase();
      return (match && pnp.toLowerCase().startsWith(match)) || str(e.DriverDesc) === name;
    });
    const smiIdx = vendor === 'nvidia' ? nvidia.findIndex((g, i) => !usedNvidia.has(i) && (g.name === name || name.includes(g.name) || g.name.includes(name))) : -1;
    const smi = smiIdx >= 0 ? nvidia[smiIdx]! : null;
    if (smiIdx >= 0) usedNvidia.add(smiIdx);

    let memoryBytes: Fact<number>;
    const qw = regEntry ? num(regEntry['HardwareInformation.qwMemorySize']) : null;
    const adapterRam = num(v.AdapterRAM);
    if (smi && smi.memoryTotalBytes !== null) memoryBytes = fact(smi.memoryTotalBytes, 'nvidia-smi memory.total');
    else if (qw !== null && qw > 0) memoryBytes = fact(qw, 'registry HardwareInformation.qwMemorySize');
    else if (adapterRam !== null && adapterRam > 0 && adapterRam < 4000 * MIB) memoryBytes = fact(adapterRam, 'Win32_VideoController.AdapterRAM');
    else if (adapterRam !== null && adapterRam >= 4000 * MIB) memoryBytes = unknownFact('Win32_VideoController.AdapterRAM is a 32-bit field saturated at 4 GiB and no 64-bit source was available');
    else memoryBytes = unknownFact('no adapter memory reported');

    const kind: Fact<GpuMemoryKind> = vendor === 'nvidia' || (vendor === 'amd' && isKnown(memoryBytes) && memoryBytes.value >= 2048 * MIB)
      ? fact('dedicated', vendor === 'nvidia' ? 'discrete NVIDIA adapter' : 'AMD adapter with >= 2 GiB dedicated memory')
      : vendor === 'intel' && !/\barc\b/i.test(name)
        ? fact('shared', 'integrated Intel adapter')
        : unknownFact('adapter type not determined');

    const cimDriver = str(v.DriverVersion);
    gpus.push({
      name: fact(name, 'Win32_VideoController.Name'),
      vendor: vendor ? fact(vendor, pnp ? 'PCI vendor id' : 'adapter name') : unknownFact('vendor not recognised'),
      memoryBytes,
      memoryKind: kind,
      driverVersion: smi?.driverVersion
        ? fact(smi.driverVersion, 'nvidia-smi driver_version', cimDriver ? `Windows driver package ${cimDriver}` : undefined)
        : cimDriver ? fact(cimDriver, 'Win32_VideoController.DriverVersion') : unknownFact('no driver version reported'),
    });
  }
  // NVIDIA GPUs nvidia-smi sees but CIM did not list (should not happen; keep the evidence rather than drop it).
  nvidia.forEach((g, i) => {
    if (usedNvidia.has(i) || gpus.some((x) => x.name.value === g.name)) return;
    gpus.push({
      name: fact(g.name, 'nvidia-smi'),
      vendor: fact('nvidia', 'nvidia-smi'),
      memoryBytes: g.memoryTotalBytes !== null ? fact(g.memoryTotalBytes, 'nvidia-smi memory.total') : unknownFact('nvidia-smi reported no memory.total'),
      memoryKind: g.memoryTotalBytes !== null ? fact('dedicated', 'nvidia-smi') : unknownFact('not determined'),
      driverVersion: g.driverVersion ? fact(g.driverVersion, 'nvidia-smi driver_version') : unknownFact('not reported'),
    });
  });
  return {
    os: { caption: str(os.Caption), version: str(os.Version), build: str(os.BuildNumber) ?? (num(os.BuildNumber) !== null ? String(os.BuildNumber) : null), arch: str(os.OSArchitecture) },
    cpu: { name: str(cpus[0]?.Name), cores, logical },
    gpus,
    gpuSource: 'Get-CimInstance Win32_VideoController',
    skippedAdapters: skipped,
  };
}

export interface UsbInstanceId { vid: string; pid: string; serial: string | null; interfaceIndex: string | null }

/** "USB\VID_2708&PID_0008&MI_03\7&281814CB&0&3" → vid/pid; serials containing '&' are Windows-generated, not device serials. */
export function parseUsbInstanceId(id: string): UsbInstanceId | null {
  const m = /^USB\\VID_([0-9A-Fa-f]{4})&PID_([0-9A-Fa-f]{4})([^\\]*)\\(.*)$/.exec(id);
  if (!m) return null;
  const mi = /&MI_([0-9A-Fa-f]{2})/.exec(m[3]!);
  const tail = m[4]!;
  return { vid: m[1]!.toUpperCase(), pid: m[2]!.toUpperCase(), serial: tail.includes('&') || !tail ? null : tail, interfaceIndex: mi ? mi[1]! : null };
}

const GENERIC_USB_NAME = /^(usb (composite|input|mass storage) device|generic (superspeed )?usb hub|usb (root )?hub.*|usb audio( device)?|unknown usb device.*|usb attached scsi.*|hid-compliant.*)$/i;

export interface WindowsPnp {
  audio: Fact<AudioEndpoint[]>;
  midi: Fact<MidiEndpoint[]>;
  usb: Fact<UsbDevice[]>;
}

/**
 * Parses the JSON printed by the PnP PowerShell script:
 *   { audio: [{FriendlyName, InstanceId}], usb: [{FriendlyName, InstanceId, Manufacturer, BusName}], midi: {ins: [], outs: []} | null, errors: [] }
 */
export function parseWindowsPnp(jsonText: string, known: KnownUsbDevice[] = []): WindowsPnp {
  const root = safeJson(jsonText);
  if (!root || typeof root !== 'object') {
    const why = 'PowerShell PnP query returned no JSON';
    return { audio: unknownFact(why), midi: unknownFact(why), usb: unknownFact(why) };
  }
  const r = rec(root);

  let audio: Fact<AudioEndpoint[]>;
  if (r.audio === undefined || r.audio === false) audio = unknownFact('Get-PnpDevice -Class AudioEndpoint failed');
  else {
    const list: AudioEndpoint[] = [];
    for (const e of asArray(r.audio).map(rec)) {
      const name = str(e.FriendlyName);
      const id = str(e.InstanceId) ?? '';
      if (!name) continue;
      // MMDEVAPI endpoint ids start with {0.0.0.00000000} for render and {0.0.1.00000000} for capture.
      const dir = /\{0\.0\.0\.0+\}/.test(id) ? 'output' : /\{0\.0\.1\.0+\}/.test(id) ? 'input' : 'unknown';
      list.push({ name, direction: dir, id: id || undefined });
    }
    audio = fact(list, 'Get-PnpDevice -Class AudioEndpoint -PresentOnly');
  }

  let midi: Fact<MidiEndpoint[]>;
  const m = r.midi;
  if (m && typeof m === 'object') {
    const list: MidiEndpoint[] = [];
    for (const n of asArray(rec(m).ins)) if (str(n)) list.push({ name: str(n)!, direction: 'input' });
    for (const n of asArray(rec(m).outs)) if (str(n)) list.push({ name: str(n)!, direction: 'output' });
    midi = fact(list, 'winmm midiInGetDevCaps / midiOutGetDevCaps');
  } else midi = unknownFact('winmm MIDI enumeration failed (PowerShell Add-Type unavailable?)');

  let usb: Fact<UsbDevice[]>;
  if (r.usb === undefined || r.usb === false) usb = unknownFact('Get-PnpDevice USB query failed');
  else {
    // One entry per physical device node (USB\VID&PID\serial). Interface nodes (…&MI_xx) only lend a
    // better name: USB product string first, then a specific driver name, then the generic class name.
    const realMfr = (m: string | null) => (m && !/^\(.*\)$/.test(m) && !/^winusb device$/i.test(m) ? m : null);
    const devices: { d: UsbDevice; generic: string | null }[] = [];
    const ifaceName = new Map<string, string>();
    const ifaceMfr = new Map<string, string>();
    for (const e of asArray(r.usb).map(rec)) {
      const parsed = parseUsbInstanceId(str(e.InstanceId) ?? '');
      if (!parsed) continue;
      const friendly = str(e.FriendlyName);
      const specific = friendly && !GENERIC_USB_NAME.test(friendly) ? friendly : null;
      const manufacturer = realMfr(str(e.Manufacturer));
      const key = `${parsed.vid}:${parsed.pid}`;
      if (parsed.interfaceIndex !== null) {
        if (specific && !ifaceName.has(key)) ifaceName.set(key, specific);
        if (manufacturer && !ifaceMfr.has(key)) ifaceMfr.set(key, manufacturer);
        continue;
      }
      devices.push({
        d: { vid: parsed.vid, pid: parsed.pid, name: str(e.BusName) ?? specific, manufacturer, serial: parsed.serial },
        generic: friendly,
      });
    }
    const list = devices.map(({ d, generic }) => {
      const key = `${d.vid}:${d.pid}`;
      return labelUsb({ ...d, name: d.name ?? ifaceName.get(key) ?? generic, manufacturer: d.manufacturer ?? ifaceMfr.get(key) ?? null }, known);
    });
    usb = fact(list, 'Get-PnpDevice -PresentOnly (USB\\VID_*), names from the USB product string where readable');
  }
  return { audio, midi, usb };
}

export function labelUsb(d: UsbDevice, known: KnownUsbDevice[]): UsbDevice {
  const k = known.find((x) => x.vid.toUpperCase() === d.vid && x.pid.toUpperCase() === d.pid);
  return k ? { ...d, match: k.label } : d;
}

// ---------------------------------------------------------------------------------------------
// Linux
// ---------------------------------------------------------------------------------------------

export function parseOsRelease(text: string): { name: string | null; version: string | null; id: string | null } {
  const kv: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const m = /^([A-Z_][A-Z0-9_]*)=(.*)$/.exec(line.trim());
    if (m) kv[m[1]!] = m[2]!.replace(/^["']|["']$/g, '');
  }
  return { name: kv.PRETTY_NAME || kv.NAME || null, version: kv.VERSION_ID || kv.VERSION || null, id: kv.ID || null };
}

export interface ProcCpuInfo { model: string | null; logical: number | null; physical: number | null }

export function parseProcCpuinfo(text: string): ProcCpuInfo {
  let model: string | null = null;
  let logical = 0;
  const cores = new Set<string>();
  let physId = '';
  let sawCoreId = false;
  for (const line of text.split(/\r?\n/)) {
    const m = /^([^:]+?)\s*:\s*(.*)$/.exec(line);
    if (!m) continue;
    const key = m[1]!.trim().toLowerCase();
    const val = m[2]!.trim();
    if (key === 'processor' && /^\d+$/.test(val)) logical++;
    else if ((key === 'model name' || key === 'hardware' || key === 'cpu model') && !model && val) model = val;
    else if (key === 'physical id') physId = val;
    else if (key === 'core id') {
      sawCoreId = true;
      cores.add(`${physId}/${val}`);
    }
  }
  return { model, logical: logical || null, physical: sawCoreId && cores.size > 0 ? cores.size : null };
}

/** `lscpu` text output — used on ARM where /proc/cpuinfo has no "model name". */
export function parseLscpu(text: string): ProcCpuInfo {
  const kv: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*([^:]+?)\s*:\s*(.*)$/.exec(line);
    if (m && !(m[1]!.toLowerCase() in kv)) kv[m[1]!.toLowerCase()] = m[2]!.trim();
  }
  const n = (k: string) => (kv[k] && /^\d+$/.test(kv[k]!) ? Number(kv[k]) : null);
  const perSocket = n('core(s) per socket') ?? n('core(s) per cluster');
  const sockets = n('socket(s)') ?? n('cluster(s)');
  const vendor = kv['vendor id'];
  const model = kv['model name'] ? (vendor && !kv['model name']!.toLowerCase().includes(vendor.toLowerCase()) && vendor !== 'GenuineIntel' && vendor !== 'AuthenticAMD' ? `${vendor} ${kv['model name']}` : kv['model name']!) : null;
  return { model, logical: n('cpu(s)'), physical: perSocket !== null && sockets !== null ? perSocket * sockets : null };
}

export function parseProcMeminfo(text: string): { totalBytes: number | null } {
  const m = /^MemTotal:\s+(\d+)\s*kB/m.exec(text);
  return { totalBytes: m ? Number(m[1]) * 1024 : null };
}

export interface LspciGpu { name: string; vendor: GpuVendor | null; slot: string }

/** `lspci -mm` lines: 01:00.0 "VGA compatible controller" "NVIDIA Corporation" "GA104 [GeForce RTX 3070]" ... */
export function parseLspci(text: string): LspciGpu[] {
  const out: LspciGpu[] = [];
  for (const line of text.split(/\r?\n/)) {
    const slot = /^(\S+)\s/.exec(line)?.[1];
    const fields = [...line.matchAll(/"([^"]*)"/g)].map((m) => m[1]!);
    if (!slot || fields.length < 3) continue;
    if (!/vga compatible|3d controller|display controller/i.test(fields[0]!)) continue;
    const clean = (s: string) => s.replace(/\s*\[[0-9a-f]{4}\]\s*$/i, '').trim();
    const vendorName = clean(fields[1]!);
    const device = clean(fields[2]!);
    out.push({ name: `${vendorName} ${device}`.trim(), vendor: vendorFromText(`${vendorName} ${device}`), slot });
  }
  return out;
}

/** `lsusb` lines: Bus 001 Device 004: ID 4c4a:c755 Jieli Technology FM-1 */
export function parseLsusb(text: string, known: KnownUsbDevice[] = []): UsbDevice[] {
  const out: UsbDevice[] = [];
  for (const line of text.split(/\r?\n/)) {
    const m = /ID\s+([0-9a-fA-F]{4}):([0-9a-fA-F]{4})\s*(.*)$/.exec(line);
    if (!m) continue;
    out.push(labelUsb({ vid: m[1]!.toUpperCase(), pid: m[2]!.toUpperCase(), name: m[3]!.trim() || null, manufacturer: null, serial: null }, known));
  }
  return out;
}

/** `aplay -l` / `arecord -l`: card 0: PCH [HDA Intel PCH], device 0: ALC892 Analog [ALC892 Analog] */
export function parseAlsaPcmList(text: string, direction: 'output' | 'input'): AudioEndpoint[] {
  const out: AudioEndpoint[] = [];
  for (const line of text.split(/\r?\n/)) {
    const m = /^card\s+(\d+):\s*(\S+)\s*\[([^\]]*)\],\s*device\s+(\d+):\s*(.*?)(?:\s*\[([^\]]*)\])?\s*$/.exec(line);
    if (!m) continue;
    const dev = (m[6] ?? m[5] ?? '').trim();
    out.push({ name: dev && dev !== m[3] ? `${m[3]} — ${dev}` : m[3]!, direction, id: `hw:${m[1]},${m[4]}` });
  }
  return out;
}

/** `amidi -l`: "IO  hw:1,0,0  FM-1 MIDI 1" (Dir column: I = input to the host, O = output). */
export function parseAmidiList(text: string): MidiEndpoint[] {
  const out: MidiEndpoint[] = [];
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*([IO]{1,2})\s+(hw:\S+)\s+(.+?)\s*$/.exec(line);
    if (!m) continue;
    if (m[1]!.includes('I')) out.push({ name: m[3]!, direction: 'input', id: m[2]! });
    if (m[1]!.includes('O')) out.push({ name: m[3]!, direction: 'output', id: m[2]! });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// macOS (system_profiler -json)
// ---------------------------------------------------------------------------------------------

export interface MacProfile {
  gpus: GpuInfo[];
  audio: AudioEndpoint[] | null;
  usb: UsbDevice[] | null;
  chip: string | null;
  physicalCores: number | null;
}

function parseMacMemory(text: string | null): number | null {
  const m = text ? /([\d.]+)\s*(MB|GB)/i.exec(text) : null;
  return m ? Math.round(Number(m[1]) * (m[2]!.toUpperCase() === 'GB' ? 1024 * MIB : MIB)) : null;
}

/** `system_profiler -json SPHardwareDataType SPDisplaysDataType SPAudioDataType SPUSBDataType`. */
export function parseSystemProfiler(jsonText: string, totalMemBytes: number | null, known: KnownUsbDevice[] = []): MacProfile | null {
  const root = safeJson(jsonText);
  if (!root || typeof root !== 'object') return null;
  const r = rec(root);
  const hw = rec(asArray(r.SPHardwareDataType)[0]);
  const chip = str(hw.chip_type) ?? str(hw.cpu_type);
  const procText = str(hw.number_processors);
  const physicalCores = procText ? num(/(\d+)/.exec(procText.replace(/^proc\s*/, ''))?.[1]) : num(hw.number_processors);
  const appleSilicon = !!str(hw.chip_type) && /apple/i.test(str(hw.chip_type)!);

  const gpus: GpuInfo[] = [];
  for (const g of asArray(r.SPDisplaysDataType).map(rec)) {
    const name = str(g.sppci_model) ?? str(g._name);
    if (!name) continue;
    const vendor = vendorFromText(`${str(g.spdisplays_vendor) ?? ''} ${name}`);
    const vram = parseMacMemory(str(g.spdisplays_vram) ?? str(g._spdisplays_vram) ?? str(g.spdisplays_vram_shared));
    const unified = appleSilicon || vendor === 'apple';
    gpus.push({
      name: fact(name, 'system_profiler SPDisplaysDataType'),
      vendor: vendor ? fact(vendor, 'system_profiler') : unknownFact('vendor not recognised'),
      memoryBytes: unified
        ? totalMemBytes !== null ? fact(totalMemBytes, 'unified memory = total system memory') : unknownFact('total memory not available')
        : vram !== null ? fact(vram, 'system_profiler spdisplays_vram') : unknownFact('no VRAM reported'),
      memoryKind: unified ? fact('unified', 'Apple silicon') : vram !== null ? fact(str(g.spdisplays_vram_shared) ? 'shared' : 'dedicated', 'system_profiler') : unknownFact('not determined'),
      driverVersion: str(g.spdisplays_metalfamily) || str(g.spdisplays_mtlgpufamilysupport)
        ? fact((str(g.spdisplays_mtlgpufamilysupport) ?? str(g.spdisplays_metalfamily))!.replace(/^spdisplays_/, ''), 'system_profiler Metal support')
        : unknownFact('macOS does not expose a GPU driver version'),
    });
  }

  let audio: AudioEndpoint[] | null = null;
  if (r.SPAudioDataType !== undefined) {
    audio = [];
    for (const group of asArray(r.SPAudioDataType).map(rec)) {
      for (const d of asArray(group._items).map(rec)) {
        const name = str(d._name);
        if (!name) continue;
        const ins = num(d.coreaudio_device_input) ?? 0;
        const outs = num(d.coreaudio_device_output) ?? 0;
        if (outs > 0) audio.push({ name, direction: 'output' });
        if (ins > 0) audio.push({ name, direction: 'input' });
        if (ins === 0 && outs === 0) audio.push({ name, direction: 'unknown' });
      }
    }
  }

  let usb: UsbDevice[] | null = null;
  if (r.SPUSBDataType !== undefined) {
    usb = [];
    const walk = (node: Record<string, unknown>): void => {
      const hex = (v: unknown) => /0x([0-9a-fA-F]{4})/.exec(str(v) ?? '')?.[1]?.toUpperCase() ?? null;
      const vid = hex(node.vendor_id);
      const pid = hex(node.product_id);
      if (vid && pid) usb!.push(labelUsb({ vid, pid, name: str(node._name), manufacturer: str(node.manufacturer), serial: str(node.serial_num) }, known));
      for (const c of asArray(node._items).map(rec)) walk(c);
    };
    for (const bus of asArray(r.SPUSBDataType).map(rec)) walk(bus);
  }
  return { gpus, audio, usb, chip, physicalCores };
}

// ---------------------------------------------------------------------------------------------
// Acceleration backends
// ---------------------------------------------------------------------------------------------

export interface AccelEvidence {
  platform: string;
  arch: string;
  gpus: GpuInfo[] | null;
  /** nvidia-smi ran and listed at least one GPU. */
  nvidiaSmi: { ok: boolean; detail: string };
  /** ROCm / HIP runtime found (path or command), or null when none. */
  rocm: string | null;
  /** vulkaninfo succeeded (true), loader library present but untested (string path), or nothing (null). */
  vulkan: { verified: boolean; evidence: string } | null;
}

export function deriveAcceleration(e: AccelEvidence): AccelBackend[] {
  const vendors = new Set((e.gpus ?? []).map((g) => g.vendor.value).filter(Boolean));
  const out: AccelBackend[] = [];

  if (e.platform === 'darwin') out.push({ id: 'cuda', available: false, evidence: 'CUDA is not available on macOS' });
  else if (e.nvidiaSmi.ok) out.push({ id: 'cuda', available: true, evidence: `NVIDIA driver responds: ${e.nvidiaSmi.detail}` });
  else if (vendors.has('nvidia')) out.push({ id: 'cuda', available: null, evidence: `NVIDIA adapter present but nvidia-smi did not respond (${e.nvidiaSmi.detail}); driver state unknown` });
  else out.push({ id: 'cuda', available: e.gpus === null ? null : false, evidence: e.gpus === null ? 'GPU list unknown' : `no NVIDIA adapter detected (${e.nvidiaSmi.detail})` });

  if (e.platform === 'darwin') out.push({ id: 'rocm', available: false, evidence: 'ROCm is not available on macOS' });
  else if (vendors.has('amd') && e.rocm) out.push({ id: 'rocm', available: true, evidence: `AMD adapter and ROCm runtime found: ${e.rocm}` });
  else if (vendors.has('amd')) out.push({ id: 'rocm', available: null, evidence: 'AMD adapter present; no ROCm/HIP runtime found on this system (the Ollama ROCm add-on bundles its own — card support is not verified here)' });
  else out.push({ id: 'rocm', available: e.gpus === null ? null : false, evidence: e.gpus === null ? 'GPU list unknown' : 'no AMD adapter detected' });

  if (e.vulkan?.verified) out.push({ id: 'vulkan', available: true, evidence: e.vulkan.evidence });
  else if (e.vulkan) out.push({ id: 'vulkan', available: null, evidence: `${e.vulkan.evidence}; a working Vulkan device was not verified` });
  else out.push({ id: 'vulkan', available: null, evidence: 'no Vulkan loader or vulkaninfo found; not verified' });

  if (e.platform === 'darwin') {
    out.push({ id: 'metal', available: e.arch === 'arm64' ? true : null, evidence: e.arch === 'arm64' ? 'Apple silicon: Metal is part of macOS' : 'Intel Mac: Metal support depends on the GPU; not verified' });
  } else out.push({ id: 'metal', available: false, evidence: 'Metal exists only on macOS' });

  out.push({ id: 'cpu', available: true, evidence: 'always available' });
  return out;
}

// ---------------------------------------------------------------------------------------------
// Compact summary (tool results are read by small models)
// ---------------------------------------------------------------------------------------------

const GIB = 1024 * MIB;
export const fmtGiB = (bytes: number | null | undefined): string => (bytes === null || bytes === undefined ? 'unknown' : `${(bytes / GIB).toFixed(1)} GiB`);

export interface SystemSummary {
  os: string;
  arch: string;
  cpu: string;
  ramGiB: number | null;
  gpus: { name: string; memoryGiB: number | null; memoryKind: string; driver: string }[] | 'unknown';
  acceleration: string[];
  disks: { role: string; path: string; freeGiB: number | null }[];
  audioEndpoints: number | 'unknown';
  midiEndpoints: number | 'unknown';
  usbDevices: number | 'unknown';
  warnings: number;
}

const gib = (b: number | null): number | null => (b === null ? null : Math.round((b / GIB) * 10) / 10);

export function summarizeSystem(info: SystemInfo): SystemSummary {
  const u = <T,>(f: Fact<T>, fallback = 'unknown'): string => (f.value === null ? fallback : String(f.value));
  return {
    os: `${u(info.os.name)} (${u(info.os.version)})`,
    arch: u(info.os.arch),
    cpu: `${u(info.cpu.model)}, ${u(info.cpu.physicalCores)} cores / ${u(info.cpu.logicalCores)} threads`,
    ramGiB: gib(info.memory.totalBytes.value),
    gpus: info.gpus.value === null ? 'unknown' : info.gpus.value.map((g) => ({
      name: u(g.name), memoryGiB: gib(g.memoryBytes.value), memoryKind: u(g.memoryKind), driver: u(g.driverVersion),
    })),
    acceleration: info.acceleration.filter((a) => a.available === true).map((a) => a.id),
    disks: info.disks.map((d) => ({ role: d.role, path: d.path, freeGiB: gib(d.freeBytes.value) })),
    audioEndpoints: info.audio.value === null ? 'unknown' : info.audio.value.length,
    midiEndpoints: info.midi.value === null ? 'unknown' : info.midi.value.length,
    usbDevices: info.usb.value === null ? 'unknown' : info.usb.value.length,
    warnings: info.warnings.length,
  };
}

/** Largest GPU memory usable for inference, and whether it is dedicated VRAM or unified memory. */
export function inferenceMemory(info: SystemInfo): { gpuBytes: number | null; kind: GpuMemoryKind | null; gpuName: string | null; ramBytes: number | null } {
  let best: { gpuBytes: number; kind: GpuMemoryKind; gpuName: string | null } | null = null;
  for (const g of info.gpus.value ?? []) {
    const kind = g.memoryKind.value;
    if (g.memoryBytes.value === null || kind === null || kind === 'shared') continue;
    if (!best || g.memoryBytes.value > best.gpuBytes) best = { gpuBytes: g.memoryBytes.value, kind, gpuName: g.name.value };
  }
  return { gpuBytes: best?.gpuBytes ?? null, kind: best?.kind ?? null, gpuName: best?.gpuName ?? null, ramBytes: info.memory.totalBytes.value };
}

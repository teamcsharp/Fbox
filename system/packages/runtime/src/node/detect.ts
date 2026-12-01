/**
 * detectSystem(): OS, CPU, memory, GPUs, acceleration backends, disks, audio / MIDI endpoints and USB
 * devices, gathered with OS commands only (no native modules):
 *   Windows — PowerShell CIM + PnP cmdlets, winmm / cfgmgr32 through Add-Type, nvidia-smi, vulkaninfo
 *   Linux   — /proc, /sys, /etc/os-release, lscpu, lspci, nvidia-smi, lsusb, aplay / arecord / amidi
 *   macOS   — system_profiler, sw_vers
 * Every value is a Fact {value, source}; whatever cannot be read stays unknown.
 */
import { promises as fsp } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  deriveAcceleration, fact, labelUsb, parseAlsaPcmList, parseAmidiList, parseLscpu, parseLspci, parseLsusb,
  parseNvidiaSmiCsv, parseOsRelease, parseProcCpuinfo, parseProcMeminfo, parseSystemProfiler, parseWindowsHardware,
  parseWindowsPnp, unknownFact, vendorFromText, windowsNameFromBuild,
  type AccelEvidence, type AudioEndpoint, type DiskInfo, type Fact, type GpuInfo, type KnownUsbDevice, type MidiEndpoint,
  type NvidiaSmiGpu, type SystemInfo, type UsbDevice,
} from '../system';
import { findOnPath, listDirs, nearestExisting, pathExists, readText, run, runPowerShell, type Runner } from './exec';

export interface DetectOptions {
  /** Directories whose volume free space is reported, by role (workspace, models, cache, appData …). */
  paths?: Record<string, string | null | undefined>;
  /** Devices to label in the USB list (e.g. FM-1 identities from the hardware profile). */
  knownUsbDevices?: KnownUsbDevice[];
  onPhase?: (phase: string) => void;
  runner?: Runner;
  platform?: NodeJS.Platform;
  arch?: string;
  env?: NodeJS.ProcessEnv;
}

const WIN_HARDWARE_SCRIPT = `
$o=@{}
$o.os=Get-CimInstance Win32_OperatingSystem|Select-Object Caption,Version,BuildNumber,OSArchitecture
$o.cpu=@(Get-CimInstance Win32_Processor|Select-Object Name,NumberOfCores,NumberOfLogicalProcessors)
$o.video=@(Get-CimInstance Win32_VideoController|Select-Object Name,AdapterRAM,DriverVersion,PNPDeviceID,AdapterCompatibility)
$o.reg=@(Get-ItemProperty 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}\\0*'|ForEach-Object{
  $m=$_.'HardwareInformation.qwMemorySize'
  if($m -is [byte[]] -and $m.Length -ge 8){$m=[BitConverter]::ToUInt64($m,0)}
  [pscustomobject]@{DriverDesc=$_.DriverDesc;'HardwareInformation.qwMemorySize'=$m;MatchingDeviceId=$_.MatchingDeviceId}
})
$o|ConvertTo-Json -Depth 4 -Compress
`;

/** winmm lists MIDI ports; cfgmgr32 reads the USB product string (DEVPKEY_Device_BusReportedDeviceDesc). */
const WIN_PNP_SCRIPT = `
$o=@{errors=@()}
$native=$false
try{
Add-Type -ErrorAction Stop -TypeDefinition @'
using System; using System.Runtime.InteropServices; using System.Collections.Generic;
public static class Fm1Native {
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] public struct MIDIINCAPS { public ushort wMid; public ushort wPid; public uint vDriverVersion; [MarshalAs(UnmanagedType.ByValTStr, SizeConst=32)] public string szPname; public uint dwSupport; }
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] public struct MIDIOUTCAPS { public ushort wMid; public ushort wPid; public uint vDriverVersion; [MarshalAs(UnmanagedType.ByValTStr, SizeConst=32)] public string szPname; public ushort wTechnology; public ushort wVoices; public ushort wNotes; public ushort wChannelMask; public uint dwSupport; }
  [StructLayout(LayoutKind.Sequential)] public struct DEVPROPKEY { public Guid fmtid; public uint pid; }
  [DllImport("winmm.dll")] static extern uint midiInGetNumDevs();
  [DllImport("winmm.dll")] static extern uint midiOutGetNumDevs();
  [DllImport("winmm.dll", CharSet=CharSet.Unicode, EntryPoint="midiInGetDevCapsW")] static extern uint midiInGetDevCaps(UIntPtr id, out MIDIINCAPS caps, uint size);
  [DllImport("winmm.dll", CharSet=CharSet.Unicode, EntryPoint="midiOutGetDevCapsW")] static extern uint midiOutGetDevCaps(UIntPtr id, out MIDIOUTCAPS caps, uint size);
  [DllImport("cfgmgr32.dll", CharSet=CharSet.Unicode)] static extern int CM_Locate_DevNodeW(out uint devInst, string deviceId, int flags);
  [DllImport("cfgmgr32.dll", CharSet=CharSet.Unicode)] static extern int CM_Get_DevNode_PropertyW(uint devInst, ref DEVPROPKEY key, out uint propType, byte[] buffer, ref uint size, uint flags);
  public static string[] Ins() { var l = new List<string>(); uint n = midiInGetNumDevs(); for (uint i = 0; i < n; i++) { MIDIINCAPS c; if (midiInGetDevCaps((UIntPtr)i, out c, (uint)Marshal.SizeOf(typeof(MIDIINCAPS))) == 0) l.Add(c.szPname); } return l.ToArray(); }
  public static string[] Outs() { var l = new List<string>(); uint n = midiOutGetNumDevs(); for (uint i = 0; i < n; i++) { MIDIOUTCAPS c; if (midiOutGetDevCaps((UIntPtr)i, out c, (uint)Marshal.SizeOf(typeof(MIDIOUTCAPS))) == 0) l.Add(c.szPname); } return l.ToArray(); }
  public static string BusDesc(string id) {
    uint inst; if (CM_Locate_DevNodeW(out inst, id, 0) != 0) return null;
    var key = new DEVPROPKEY(); key.fmtid = new Guid("540b947e-8b40-45bc-a8a2-6a0b894cbda2"); key.pid = 4;
    uint type; uint size = 1024; var buf = new byte[1024];
    if (CM_Get_DevNode_PropertyW(inst, ref key, out type, buf, ref size, 0) != 0 || size < 2) return null;
    return System.Text.Encoding.Unicode.GetString(buf, 0, (int)size).TrimEnd((char)0);
  }
}
'@
$native=$true
}catch{$o.errors+="Add-Type: $($_.Exception.Message)"}
try{$o.audio=@(Get-PnpDevice -Class AudioEndpoint -PresentOnly -ErrorAction Stop|Select-Object FriendlyName,InstanceId)}catch{$o.audio=$false;$o.errors+="audio: $($_.Exception.Message)"}
try{$o.usb=@(Get-PnpDevice -PresentOnly -ErrorAction Stop|Where-Object{$_.InstanceId -like 'USB\\VID_*'}|ForEach-Object{
  $b=$null; if($native){try{$b=[Fm1Native]::BusDesc($_.InstanceId)}catch{}}
  [pscustomobject]@{FriendlyName=$_.FriendlyName;InstanceId=$_.InstanceId;Manufacturer=$_.Manufacturer;BusName=$b}
})}catch{$o.usb=$false;$o.errors+="usb: $($_.Exception.Message)"}
if($native){try{$o.midi=@{ins=@([Fm1Native]::Ins());outs=@([Fm1Native]::Outs())}}catch{$o.midi=$null;$o.errors+="midi: $($_.Exception.Message)"}}else{$o.midi=$null}
$o|ConvertTo-Json -Depth 4 -Compress
`;

interface Partial_ {
  osName: Fact<string>;
  osVersion: Fact<string>;
  osBuild: Fact<string>;
  cpuModel: Fact<string>;
  physicalCores: Fact<number>;
  gpus: Fact<GpuInfo[]>;
  audio: Fact<AudioEndpoint[]>;
  midi: Fact<MidiEndpoint[]>;
  usb: Fact<UsbDevice[]>;
  rocm: string | null;
  vulkan: AccelEvidence['vulkan'];
}

async function queryNvidiaSmi(runner: Runner): Promise<{ gpus: NvidiaSmiGpu[]; ok: boolean; detail: string }> {
  const r = await runner('nvidia-smi', ['--query-gpu=name,memory.total,driver_version', '--format=csv,noheader,nounits'], { timeoutMs: 8000 });
  if (r.error === 'ENOENT') return { gpus: [], ok: false, detail: 'nvidia-smi not found' };
  if (r.timedOut) return { gpus: [], ok: false, detail: 'nvidia-smi timed out' };
  const gpus = r.ok ? parseNvidiaSmiCsv(r.stdout) : [];
  if (!r.ok || gpus.length === 0) return { gpus: [], ok: false, detail: `nvidia-smi exited with ${r.code ?? r.error}: ${(r.stdout || r.stderr).trim().split(/\r?\n/)[0] ?? ''}`.trim() };
  return { gpus, ok: true, detail: `nvidia-smi lists ${gpus.map((g) => `${g.name}${g.driverVersion ? ` (driver ${g.driverVersion})` : ''}`).join(', ')}` };
}

async function queryVulkan(runner: Runner, platform: NodeJS.Platform, env: NodeJS.ProcessEnv): Promise<AccelEvidence['vulkan']> {
  const r = await runner('vulkaninfo', ['--summary'], { timeoutMs: 8000 });
  if (r.ok) {
    const devices: string[] = [];
    let lastType = '';
    for (const line of r.stdout.split(/\r?\n/)) {
      const t = /deviceType\s*=\s*(\S+)/.exec(line);
      if (t) lastType = t[1]!;
      const n = /deviceName\s*=\s*(.+?)\s*$/.exec(line);
      if (n && !/TYPE_CPU/.test(lastType)) devices.push(n[1]!);
    }
    if (devices.length) return { verified: true, evidence: `vulkaninfo lists ${[...new Set(devices)].join(', ')}` };
    return { verified: false, evidence: 'vulkaninfo ran but listed no GPU device (software rasteriser only)' };
  }
  const candidates = platform === 'win32'
    ? [path.join(env.SystemRoot ?? 'C:\\Windows', 'System32', 'vulkan-1.dll')]
    : platform === 'darwin'
      ? ['/usr/local/lib/libvulkan.1.dylib', '/opt/homebrew/lib/libvulkan.1.dylib']
      : ['/usr/lib/x86_64-linux-gnu/libvulkan.so.1', '/usr/lib/aarch64-linux-gnu/libvulkan.so.1', '/usr/lib64/libvulkan.so.1', '/usr/lib/libvulkan.so.1'];
  for (const c of candidates) if (await pathExists(c)) return { verified: false, evidence: `Vulkan loader present at ${c} (vulkaninfo ${r.error === 'ENOENT' ? 'not installed' : 'failed'})` };
  return null;
}

// ---------------------------------------------------------------------------------------------
// Windows
// ---------------------------------------------------------------------------------------------

async function detectWindows(runner: Runner, nvidia: NvidiaSmiGpu[], known: KnownUsbDevice[], warnings: string[]): Promise<Partial<Partial_>> {
  const [hwRun, pnpRun] = await Promise.all([
    runPowerShell(WIN_HARDWARE_SCRIPT, { timeoutMs: 20_000 }, runner),
    runPowerShell(WIN_PNP_SCRIPT, { timeoutMs: 30_000 }, runner),
  ]);
  const out: Partial<Partial_> = {};
  const hw = hwRun.stdout ? parseWindowsHardware(hwRun.stdout, nvidia) : null;
  if (!hw) {
    warnings.push(`PowerShell hardware query failed (${hwRun.timedOut ? 'timeout' : hwRun.error ?? `exit ${hwRun.code}`})`);
  } else {
    const build = hw.os.build ? Number(hw.os.build) : NaN;
    // The caption is authoritative; the build number cross-checks it (Windows 11 still reports version 10.0).
    const name = hw.os.caption?.replace(/^Microsoft\s+/, '') ?? windowsNameFromBuild(build);
    if (name) out.osName = fact(name, hw.os.caption ? 'Win32_OperatingSystem.Caption' : 'build number');
    if (hw.os.version) out.osVersion = fact(hw.os.version, 'Win32_OperatingSystem.Version');
    if (hw.os.build) out.osBuild = fact(hw.os.build, 'Win32_OperatingSystem.BuildNumber');
    if (hw.cpu.name) out.cpuModel = fact(hw.cpu.name, 'Win32_Processor.Name');
    if (hw.cpu.cores !== null) out.physicalCores = fact(hw.cpu.cores, 'Win32_Processor.NumberOfCores');
    out.gpus = fact(hw.gpus, hw.gpuSource, hw.skippedAdapters.length ? `ignored virtual adapters: ${hw.skippedAdapters.join(', ')}` : undefined);
  }
  if (!pnpRun.stdout.trim()) {
    warnings.push(`PowerShell PnP query failed (${pnpRun.timedOut ? 'timeout' : pnpRun.error ?? `exit ${pnpRun.code}`})`);
    const why = 'PowerShell PnP query produced no output';
    out.audio = unknownFact(why);
    out.midi = unknownFact(why);
    out.usb = unknownFact(why);
  } else {
    const pnp = parseWindowsPnp(pnpRun.stdout, known);
    out.audio = pnp.audio;
    out.midi = pnp.midi;
    out.usb = pnp.usb;
    const errors = /"errors":\[([^\]]*)\]/.exec(pnpRun.stdout)?.[1];
    if (errors) warnings.push(`PnP query reported: ${errors.slice(0, 300)}`);
  }
  out.rocm = null; // The Windows ROCm (HIP) runtime ships inside the Ollama add-on; nothing system-wide to detect.
  return out;
}

// ---------------------------------------------------------------------------------------------
// Linux
// ---------------------------------------------------------------------------------------------

async function linuxUsbFromSysfs(known: KnownUsbDevice[]): Promise<UsbDevice[] | null> {
  const root = '/sys/bus/usb/devices';
  let names: string[];
  try {
    names = await fsp.readdir(root);
  } catch {
    return null;
  }
  const out: UsbDevice[] = [];
  for (const n of names) {
    if (n.includes(':')) continue; // interface nodes
    const rd = async (f: string) => (await readText(path.join(root, n, f), 512))?.trim() || null;
    const vid = await rd('idVendor');
    const pid = await rd('idProduct');
    if (!vid || !pid || !/^[0-9a-f]{4}$/i.test(vid) || !/^[0-9a-f]{4}$/i.test(pid)) continue;
    out.push(labelUsb({ vid: vid.toUpperCase(), pid: pid.toUpperCase(), name: await rd('product'), manufacturer: await rd('manufacturer'), serial: await rd('serial') }, known));
  }
  return out;
}

async function linuxGpuFromSysfs(): Promise<{ vendor: string | null; vramBytes: number | null; driver: string | null }[]> {
  const out: { vendor: string | null; vramBytes: number | null; driver: string | null }[] = [];
  for (const card of await listDirs('/sys/class/drm', /^card\d+$/)) {
    const dev = path.join(card, 'device');
    const vendor = (await readText(path.join(dev, 'vendor'), 64))?.trim() ?? null;
    const vram = (await readText(path.join(dev, 'mem_info_vram_total'), 64))?.trim();
    let driver: string | null = null;
    try {
      driver = path.basename(await fsp.readlink(path.join(dev, 'driver')));
    } catch {
      /* no driver bound */
    }
    out.push({ vendor, vramBytes: vram && /^\d+$/.test(vram) ? Number(vram) : null, driver });
  }
  return out;
}

async function detectLinux(runner: Runner, nvidia: NvidiaSmiGpu[], known: KnownUsbDevice[], warnings: string[], totalMem: number | null, arch: string): Promise<Partial<Partial_>> {
  const out: Partial<Partial_> = {};
  const osRel = await readText('/etc/os-release');
  if (osRel) {
    const r = parseOsRelease(osRel);
    if (r.name) out.osName = fact(r.name, '/etc/os-release PRETTY_NAME');
    if (r.version) out.osVersion = fact(r.version, '/etc/os-release VERSION_ID');
  }
  out.osBuild = fact(os.release(), 'uname -r (kernel)');

  const cpuinfo = await readText('/proc/cpuinfo');
  const pc = cpuinfo ? parseProcCpuinfo(cpuinfo) : null;
  let model = pc?.model ?? null;
  let physical = pc?.physical ?? null;
  let modelSource = '/proc/cpuinfo';
  if (!model || physical === null) {
    const ls = await runner('lscpu', [], { timeoutMs: 5000 });
    if (ls.ok) {
      const l = parseLscpu(ls.stdout);
      if (!model && l.model) {
        model = l.model;
        modelSource = 'lscpu';
      }
      if (physical === null) physical = l.physical;
    }
  }
  if (model) out.cpuModel = fact(model, modelSource);
  if (physical !== null) out.physicalCores = fact(physical, pc?.physical != null ? '/proc/cpuinfo core ids' : 'lscpu');

  // GPUs: nvidia-smi first (authoritative for NVIDIA incl. DGX Spark / Jetson), then lspci + sysfs.
  const gpus: GpuInfo[] = [];
  const dtModel = (await readText('/proc/device-tree/model', 256))?.replace(/\0/g, '').trim() || null;
  for (const g of nvidia) {
    const unified = g.memoryTotalBytes === null;
    gpus.push({
      name: fact(g.name, 'nvidia-smi'),
      vendor: fact('nvidia', 'nvidia-smi'),
      memoryBytes: !unified
        ? fact(g.memoryTotalBytes!, 'nvidia-smi memory.total')
        : totalMem !== null
          ? fact(totalMem, '/proc/meminfo MemTotal', 'nvidia-smi reports no dedicated memory: the GPU uses unified system memory')
          : unknownFact('nvidia-smi reports no dedicated memory and MemTotal is unavailable'),
      memoryKind: unified ? fact('unified', `nvidia-smi memory.total is N/A${dtModel ? ` (${dtModel})` : ''}`) : fact('dedicated', 'nvidia-smi memory.total'),
      driverVersion: g.driverVersion ? fact(g.driverVersion, 'nvidia-smi driver_version') : unknownFact('nvidia-smi did not report a driver version'),
    });
  }
  const lspci = await runner('lspci', ['-mm'], { timeoutMs: 5000 });
  const sysfs = await linuxGpuFromSysfs();
  if (lspci.ok) {
    for (const g of parseLspci(lspci.stdout)) {
      if (g.vendor === 'nvidia' && nvidia.length > 0) continue; // already listed with better data
      const sys = sysfs.find((s) => vendorFromText(s.vendor ?? '') === g.vendor || (g.vendor === 'amd' && s.vendor === '0x1002') || (g.vendor === 'intel' && s.vendor === '0x8086') || (g.vendor === 'nvidia' && s.vendor === '0x10de'));
      gpus.push({
        name: fact(g.name, 'lspci -mm'),
        vendor: g.vendor ? fact(g.vendor, 'lspci vendor') : unknownFact('vendor not recognised'),
        memoryBytes: sys?.vramBytes ? fact(sys.vramBytes, '/sys/class/drm/*/device/mem_info_vram_total') : unknownFact('the kernel driver exposes no VRAM size'),
        memoryKind: sys?.vramBytes && g.vendor === 'amd' && sys.vramBytes >= 2 * 1024 ** 3 ? fact('dedicated', 'amdgpu mem_info_vram_total >= 2 GiB') : g.vendor === 'intel' ? fact('shared', 'integrated Intel adapter') : unknownFact('not determined'),
        driverVersion: sys?.driver ? fact(sys.driver, '/sys/class/drm/*/device/driver (kernel module)') : unknownFact('no kernel driver bound or not readable'),
      });
    }
  } else if (gpus.length === 0 && lspci.error === 'ENOENT') {
    warnings.push('lspci not installed: non-NVIDIA GPUs cannot be listed');
  }
  if (gpus.length > 0 || lspci.ok) out.gpus = fact(gpus, nvidia.length ? 'nvidia-smi + lspci' : 'lspci -mm');
  else if (arch === 'arm64' && dtModel) out.gpus = unknownFact(`no nvidia-smi or lspci answer on ${dtModel}`);

  // Audio
  const [aplay, arecord] = await Promise.all([runner('aplay', ['-l'], { timeoutMs: 5000 }), runner('arecord', ['-l'], { timeoutMs: 5000 })]);
  if (aplay.ok || arecord.ok) {
    out.audio = fact([...(aplay.ok ? parseAlsaPcmList(aplay.stdout, 'output') : []), ...(arecord.ok ? parseAlsaPcmList(arecord.stdout, 'input') : [])], 'aplay -l / arecord -l');
  } else {
    const cards = await readText('/proc/asound/cards');
    if (cards !== null) {
      const list: AudioEndpoint[] = [];
      for (const line of cards.split('\n')) {
        const m = /^\s*(\d+)\s+\[[^\]]*\]:\s*(.+?)\s*$/.exec(line);
        if (m) list.push({ name: m[2]!, direction: 'unknown', id: `card${m[1]}` });
      }
      out.audio = fact(list, '/proc/asound/cards', 'aplay/arecord not available: direction unknown');
    } else out.audio = unknownFact('no ALSA tools and no /proc/asound');
  }

  // MIDI
  const amidi = await runner('amidi', ['-l'], { timeoutMs: 5000 });
  out.midi = amidi.ok ? fact(parseAmidiList(amidi.stdout), 'amidi -l') : unknownFact(amidi.error === 'ENOENT' ? 'amidi (alsa-utils) is not installed' : 'amidi -l failed');

  // USB
  const sysUsb = await linuxUsbFromSysfs(known);
  if (sysUsb) out.usb = fact(sysUsb, '/sys/bus/usb/devices');
  else {
    const lsusb = await runner('lsusb', [], { timeoutMs: 5000 });
    out.usb = lsusb.ok ? fact(parseLsusb(lsusb.stdout, known), 'lsusb') : unknownFact('neither /sys/bus/usb nor lsusb is available');
  }

  out.rocm = (await pathExists('/opt/rocm')) ? '/opt/rocm' : (await findOnPath('rocminfo'))[0] ?? null;
  return out;
}

// ---------------------------------------------------------------------------------------------
// macOS
// ---------------------------------------------------------------------------------------------

async function detectMac(runner: Runner, known: KnownUsbDevice[], warnings: string[], totalMem: number | null): Promise<Partial<Partial_>> {
  const out: Partial<Partial_> = {};
  const [sw, build, sp] = await Promise.all([
    runner('sw_vers', ['-productVersion'], { timeoutMs: 5000 }),
    runner('sw_vers', ['-buildVersion'], { timeoutMs: 5000 }),
    runner('system_profiler', ['-json', 'SPHardwareDataType', 'SPDisplaysDataType', 'SPAudioDataType', 'SPUSBDataType'], { timeoutMs: 25_000, maxBuffer: 32 * 1024 * 1024 }),
  ]);
  out.osName = fact('macOS', 'process.platform');
  if (sw.ok && sw.stdout.trim()) out.osVersion = fact(sw.stdout.trim(), 'sw_vers -productVersion');
  if (build.ok && build.stdout.trim()) out.osBuild = fact(build.stdout.trim(), 'sw_vers -buildVersion');
  const prof = sp.ok ? parseSystemProfiler(sp.stdout, totalMem, known) : null;
  if (!prof) {
    warnings.push(`system_profiler failed (${sp.timedOut ? 'timeout' : sp.error ?? `exit ${sp.code}`})`);
    return out;
  }
  if (prof.chip) out.cpuModel = fact(prof.chip, 'system_profiler SPHardwareDataType');
  if (prof.physicalCores !== null) out.physicalCores = fact(prof.physicalCores, 'system_profiler number_processors');
  out.gpus = fact(prof.gpus, 'system_profiler SPDisplaysDataType');
  out.audio = prof.audio ? fact(prof.audio, 'system_profiler SPAudioDataType') : unknownFact('system_profiler returned no audio section');
  out.usb = prof.usb ? fact(prof.usb, 'system_profiler SPUSBDataType') : unknownFact('system_profiler returned no USB section');
  out.midi = unknownFact('macOS has no command-line listing of CoreMIDI endpoints; the app lists them through Web MIDI');
  out.rocm = null;
  return out;
}

// ---------------------------------------------------------------------------------------------
// Disks
// ---------------------------------------------------------------------------------------------

export async function measureDisk(role: string, target: string, platform: NodeJS.Platform = process.platform): Promise<DiskInfo> {
  const existing = await nearestExisting(target);
  const base: DiskInfo = { role, path: target, measuredAt: unknownFact('no existing ancestor directory'), volume: unknownFact('not measured'), freeBytes: unknownFact('not measured'), totalBytes: unknownFact('not measured') };
  if (!existing) return base;
  base.measuredAt = fact(existing, 'nearest existing directory');
  const root = path.parse(existing).root;
  base.volume = platform === 'win32' && root ? fact(root, 'path root') : unknownFact('mount point not resolved');
  try {
    const st = await fsp.statfs(existing);
    base.freeBytes = fact(Number(st.bavail) * Number(st.bsize), 'statfs (space available to this user)');
    base.totalBytes = fact(Number(st.blocks) * Number(st.bsize), 'statfs');
  } catch (err) {
    const why = `statfs failed: ${err instanceof Error ? err.message : String(err)}`;
    base.freeBytes = unknownFact(why);
    base.totalBytes = unknownFact(why);
  }
  return base;
}

/** Where Ollama keeps models when nothing else is configured. */
export function defaultOllamaModelsDir(env: NodeJS.ProcessEnv = process.env): { path: string; source: string } {
  const fromEnv = env.OLLAMA_MODELS?.trim();
  if (fromEnv) return { path: fromEnv, source: 'OLLAMA_MODELS environment variable' };
  return { path: path.join(os.homedir(), '.ollama', 'models'), source: 'Ollama default (~/.ollama/models)' };
}

// ---------------------------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------------------------

export async function detectSystem(opts: DetectOptions = {}): Promise<SystemInfo> {
  const t0 = Date.now();
  const runner = opts.runner ?? run;
  const platform = opts.platform ?? process.platform;
  const arch = opts.arch ?? process.arch;
  const env = opts.env ?? process.env;
  const known = opts.knownUsbDevices ?? [];
  const warnings: string[] = [];

  opts.onPhase?.('hardware');
  const totalMemRaw = os.totalmem();
  let totalMem: Fact<number> = totalMemRaw > 0 ? fact(totalMemRaw, 'os.totalmem()') : unknownFact('os.totalmem() returned 0');
  if (platform === 'linux') {
    const mi = await readText('/proc/meminfo');
    const parsed = mi ? parseProcMeminfo(mi).totalBytes : null;
    if (parsed) totalMem = fact(parsed, '/proc/meminfo MemTotal');
  }

  const [smi, vulkan] = await Promise.all([queryNvidiaSmi(runner), queryVulkan(runner, platform, env)]);
  let part: Partial<Partial_> = {};
  try {
    if (platform === 'win32') part = await detectWindows(runner, smi.gpus, known, warnings);
    else if (platform === 'linux') part = await detectLinux(runner, smi.gpus, known, warnings, totalMem.value, arch);
    else if (platform === 'darwin') part = await detectMac(runner, known, warnings, totalMem.value);
    else warnings.push(`no detection routine for platform "${platform}"`);
  } catch (err) {
    warnings.push(`platform detection failed: ${err instanceof Error ? err.message : String(err)}`);
  }

  const cpus = os.cpus();
  const logical = typeof os.availableParallelism === 'function' ? os.availableParallelism() : cpus.length;
  const nodeModel = cpus[0]?.model?.trim() || null;

  const gpus = part.gpus ?? unknownFact<GpuInfo[]>('GPU enumeration did not succeed');
  const acceleration = deriveAcceleration({ platform, arch, gpus: gpus.value, nvidiaSmi: { ok: smi.ok, detail: smi.detail }, rocm: part.rocm ?? null, vulkan });

  opts.onPhase?.('disks');
  const disks: DiskInfo[] = [];
  for (const [role, p] of Object.entries(opts.paths ?? {})) if (p) disks.push(await measureDisk(role, p, platform));

  return {
    detectedAt: new Date().toISOString(),
    durationMs: Date.now() - t0,
    os: {
      platform: fact(platform, 'process.platform'),
      name: part.osName ?? unknownFact('OS name query failed'),
      version: part.osVersion ?? (os.release() ? fact(os.release(), 'os.release()') : unknownFact('not available')),
      build: part.osBuild ?? unknownFact('not available'),
      arch: fact(arch, 'process.arch'),
    },
    cpu: {
      model: part.cpuModel ?? (nodeModel && nodeModel !== 'unknown' ? fact(nodeModel, 'os.cpus()') : unknownFact('the OS reports no CPU model')),
      physicalCores: part.physicalCores ?? unknownFact('physical core count not reported'),
      logicalCores: logical > 0 ? fact(logical, 'os.availableParallelism()') : unknownFact('not reported'),
    },
    memory: { totalBytes: totalMem },
    gpus,
    acceleration,
    disks,
    audio: part.audio ?? unknownFact('audio enumeration did not run'),
    midi: part.midi ?? unknownFact('MIDI enumeration did not run'),
    usb: part.usb ?? unknownFact('USB enumeration did not run'),
    warnings,
  };
}

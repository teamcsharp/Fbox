import { describe, expect, it } from 'vitest';
import {
  deriveAcceleration, fact, inferenceMemory, parseAlsaPcmList, parseAmidiList, parseLscpu, parseLspci, parseLsusb, parseNvidiaSmiCsv, parseOsRelease,
  parseProcCpuinfo, parseProcMeminfo, parseSystemProfiler, parseUsbInstanceId, parseWindowsHardware, parseWindowsPnp, summarizeSystem, unknownFact,
  windowsNameFromBuild,
  type GpuInfo, type SystemInfo,
} from './system';

const GIB = 1024 ** 3;

describe('nvidia-smi', () => {
  it('parses dedicated VRAM and unified-memory rows', () => {
    expect(parseNvidiaSmiCsv('NVIDIA GeForce RTX 3070, 8192, 617.14\r\n')).toEqual([{ name: 'NVIDIA GeForce RTX 3070', memoryTotalBytes: 8192 * 1024 * 1024, driverVersion: '617.14' }]);
    // DGX Spark / Jetson: memory.total is not reported for unified memory
    expect(parseNvidiaSmiCsv('NVIDIA GB10, [N/A], 580.95.05\n')).toEqual([{ name: 'NVIDIA GB10', memoryTotalBytes: null, driverVersion: '580.95.05' }]);
    expect(parseNvidiaSmiCsv("NVIDIA-SMI has failed because it couldn't communicate with the NVIDIA driver.\n")).toEqual([]);
    expect(parseNvidiaSmiCsv('')).toEqual([]);
  });
});

describe('Windows parsers', () => {
  const hardware = JSON.stringify({
    os: { Caption: 'Microsoft Windows 11 Pro', Version: '10.0.22621', BuildNumber: '22621', OSArchitecture: '64-bit' },
    cpu: [{ Name: 'Intel(R) Core(TM) i9-10900X CPU @ 3.70GHz', NumberOfCores: 10, NumberOfLogicalProcessors: 20 }],
    video: [
      { Name: 'Virtual Desktop Monitor', AdapterRAM: null, DriverVersion: '10.54.50.446', PNPDeviceID: 'ROOT\\DISPLAY\\0000', AdapterCompatibility: 'Virtual Desktop, Inc.' },
      { Name: 'NVIDIA GeForce RTX 3070', AdapterRAM: 4293918720, DriverVersion: '32.0.16.1714', PNPDeviceID: 'PCI\\VEN_10DE&DEV_2484&SUBSYS_261719DA&REV_A1\\4&18416DC3&0&0000', AdapterCompatibility: 'NVIDIA' },
    ],
    reg: [
      { DriverDesc: 'Virtual Desktop Monitor', 'HardwareInformation.qwMemorySize': null, MatchingDeviceId: 'Root\\vdvmd' },
      { DriverDesc: 'NVIDIA GeForce RTX 3070', 'HardwareInformation.qwMemorySize': 8589934592, MatchingDeviceId: 'pci\\ven_10de&dev_2484' },
    ],
  });

  it('reads OS, CPU and the real GPU; ignores virtual adapters; prefers 64-bit VRAM sources', () => {
    const smi = parseNvidiaSmiCsv('NVIDIA GeForce RTX 3070, 8192, 617.14');
    const hw = parseWindowsHardware(hardware, smi)!;
    expect(hw.os).toEqual({ caption: 'Microsoft Windows 11 Pro', version: '10.0.22621', build: '22621', arch: '64-bit' });
    expect(hw.cpu).toEqual({ name: 'Intel(R) Core(TM) i9-10900X CPU @ 3.70GHz', cores: 10, logical: 20 });
    expect(hw.skippedAdapters).toEqual(['Virtual Desktop Monitor']);
    expect(hw.gpus).toHaveLength(1);
    expect(hw.gpus[0]).toMatchObject({
      name: { value: 'NVIDIA GeForce RTX 3070' }, vendor: { value: 'nvidia' },
      memoryBytes: { value: 8 * GIB, source: 'nvidia-smi memory.total' }, memoryKind: { value: 'dedicated' },
      driverVersion: { value: '617.14', source: 'nvidia-smi driver_version' },
    });
    // without nvidia-smi the registry QWORD is used, never the saturated 32-bit AdapterRAM
    const noSmi = parseWindowsHardware(hardware)!.gpus[0]!;
    expect(noSmi.memoryBytes).toEqual({ value: 8 * GIB, source: 'registry HardwareInformation.qwMemorySize' });
    expect(noSmi.driverVersion).toMatchObject({ value: '32.0.16.1714', source: 'Win32_VideoController.DriverVersion' });
  });

  it('reports VRAM as unknown when only the saturated AdapterRAM exists', () => {
    const doc = JSON.parse(hardware);
    doc.reg = [];
    const gpu = parseWindowsHardware(JSON.stringify(doc))!.gpus[0]!;
    expect(gpu.memoryBytes.value).toBeNull();
    expect(gpu.memoryBytes.source).toMatch(/^unknown: .*saturated at 4 GiB/);
  });

  it('handles single objects, integrated GPUs and garbage', () => {
    const doc = { os: {}, cpu: { Name: 'AMD Ryzen 5', NumberOfCores: 6, NumberOfLogicalProcessors: 12 }, video: { Name: 'Intel(R) UHD Graphics 630', AdapterRAM: 1073741824, DriverVersion: '31.0.101.2125', PNPDeviceID: 'PCI\\VEN_8086&DEV_3E92' }, reg: [] };
    const hw = parseWindowsHardware(JSON.stringify(doc))!;
    expect(hw.cpu.cores).toBe(6);
    expect(hw.gpus[0]).toMatchObject({ vendor: { value: 'intel' }, memoryBytes: { value: 1073741824 }, memoryKind: { value: 'shared' } });
    expect(parseWindowsHardware('not json')).toBeNull();
    expect(parseWindowsHardware('')).toBeNull();
    expect(windowsNameFromBuild(22621)).toBe('Windows 11');
    expect(windowsNameFromBuild(19045)).toBe('Windows 10');
    expect(windowsNameFromBuild(NaN)).toBeNull();
  });

  it('parses USB instance ids', () => {
    expect(parseUsbInstanceId('USB\\VID_2708&PID_0008\\6&368F39F7&0&3')).toEqual({ vid: '2708', pid: '0008', serial: null, interfaceIndex: null });
    expect(parseUsbInstanceId('USB\\VID_1b1c&PID_0c32\\207235A73334')).toEqual({ vid: '1B1C', pid: '0C32', serial: '207235A73334', interfaceIndex: null });
    expect(parseUsbInstanceId('USB\\VID_2367&PID_9420&MI_03\\7&197D707D&0&0003')).toMatchObject({ vid: '2367', pid: '9420', interfaceIndex: '03' });
    expect(parseUsbInstanceId('HID\\VID_1532&PID_0228')).toBeNull();
  });

  it('builds audio / MIDI / USB lists, one USB entry per device, and labels known devices', () => {
    const pnp = JSON.stringify({
      errors: [],
      audio: [
        { FriendlyName: 'Speakers (Realtek(R) Audio)', InstanceId: 'SWD\\MMDEVAPI\\{0.0.0.00000000}.{C8D19A58-B571-4676-BA35-D6976F578D3E}' },
        { FriendlyName: 'Microphone (FM-1)', InstanceId: 'SWD\\MMDEVAPI\\{0.0.1.00000000}.{DCAC7FF8-D295-4A6F-9497-397108916160}' },
      ],
      midi: { ins: ['FM-1 MIDI 1'], outs: ['Microsoft GS Wavetable Synth', 'FM-1 MIDI 1'] },
      usb: [
        { FriendlyName: 'USB Composite Device', InstanceId: 'USB\\VID_4C4A&PID_C755\\ABC123', Manufacturer: '(Standard USB Host Controller)', BusName: 'FM-1' },
        { FriendlyName: 'USB Audio Device', InstanceId: 'USB\\VID_4C4A&PID_C755&MI_00\\7&1&0&0000', Manufacturer: '(Generic USB Audio)', BusName: null },
        { FriendlyName: 'USB Composite Device', InstanceId: 'USB\\VID_2708&PID_0008\\6&368F39F7&0&3', Manufacturer: '(Standard USB Host Controller)', BusName: null },
        { FriendlyName: 'Audient iD14', InstanceId: 'USB\\VID_2708&PID_0008&MI_00\\7&2&0&0000', Manufacturer: 'Audient', BusName: null },
        { FriendlyName: 'Generic USB Hub', InstanceId: 'USB\\VID_05E3&PID_0610\\5&2A753FF6&0&7', Manufacturer: '(Standard USB HUBs)', BusName: null },
      ],
    });
    const r = parseWindowsPnp(pnp, [{ vid: '4c4a', pid: 'c755', label: 'M-VAVE FM-1 (stock firmware)' }]);
    expect(r.audio.value).toEqual([
      { name: 'Speakers (Realtek(R) Audio)', direction: 'output', id: 'SWD\\MMDEVAPI\\{0.0.0.00000000}.{C8D19A58-B571-4676-BA35-D6976F578D3E}' },
      { name: 'Microphone (FM-1)', direction: 'input', id: 'SWD\\MMDEVAPI\\{0.0.1.00000000}.{DCAC7FF8-D295-4A6F-9497-397108916160}' },
    ]);
    expect(r.midi.value).toEqual([{ name: 'FM-1 MIDI 1', direction: 'input' }, { name: 'Microsoft GS Wavetable Synth', direction: 'output' }, { name: 'FM-1 MIDI 1', direction: 'output' }]);
    expect(r.usb.value).toEqual([
      { vid: '4C4A', pid: 'C755', name: 'FM-1', manufacturer: null, serial: 'ABC123', match: 'M-VAVE FM-1 (stock firmware)' },
      { vid: '2708', pid: '0008', name: 'Audient iD14', manufacturer: 'Audient', serial: null },
      { vid: '05E3', pid: '0610', name: 'Generic USB Hub', manufacturer: null, serial: null },
    ]);
  });

  it('keeps enumeration failures as unknown, not as empty lists', () => {
    const r = parseWindowsPnp(JSON.stringify({ errors: ['Add-Type: blocked'], audio: false, usb: false, midi: null }));
    expect(r.audio.value).toBeNull();
    expect(r.midi.value).toBeNull();
    expect(r.usb.value).toBeNull();
    expect(r.midi.source).toMatch(/^unknown: /);
    expect(parseWindowsPnp('').usb.value).toBeNull();
    // an empty-but-successful enumeration is a known empty list
    expect(parseWindowsPnp(JSON.stringify({ audio: [], usb: [], midi: { ins: [], outs: [] } })).midi.value).toEqual([]);
  });
});

describe('Linux parsers', () => {
  it('parses /etc/os-release, /proc/meminfo and x86 /proc/cpuinfo', () => {
    expect(parseOsRelease('NAME="Ubuntu"\nVERSION_ID="24.04"\nPRETTY_NAME="Ubuntu 24.04.1 LTS"\nID=ubuntu\n')).toEqual({ name: 'Ubuntu 24.04.1 LTS', version: '24.04', id: 'ubuntu' });
    expect(parseProcMeminfo('MemTotal:       125497736 kB\nMemFree:  1 kB\n')).toEqual({ totalBytes: 125497736 * 1024 });
    expect(parseProcMeminfo('garbage')).toEqual({ totalBytes: null });
    const x86 = ['0/0', '0/1', '0/0', '0/1'].map((pc, i) => `processor\t: ${i}\nmodel name\t: AMD Ryzen 7 5800X 8-Core Processor\nphysical id\t: ${pc.split('/')[0]}\ncore id\t\t: ${pc.split('/')[1]}\n`).join('\n');
    expect(parseProcCpuinfo(x86)).toEqual({ model: 'AMD Ryzen 7 5800X 8-Core Processor', logical: 4, physical: 2 });
  });

  it('handles ARM64 (DGX Spark style): no model name in /proc/cpuinfo, lscpu supplies it', () => {
    const arm = Array.from({ length: 20 }, (_, i) => `processor\t: ${i}\nBogoMIPS\t: 2000.00\nCPU implementer\t: 0x41\nCPU part\t: 0xd85\n`).join('\n');
    expect(parseProcCpuinfo(arm)).toEqual({ model: null, logical: 20, physical: null });
    const lscpu = 'Architecture:            aarch64\nCPU(s):                  20\nVendor ID:               ARM\n  Model name:            Cortex-X925\n    Thread(s) per core:  1\n    Core(s) per socket:  10\n    Socket(s):           1\n  Model name:            Cortex-A725\n    Core(s) per socket:  10\n    Socket(s):           1\n';
    expect(parseLscpu(lscpu)).toMatchObject({ model: 'ARM Cortex-X925', logical: 20, physical: 10 });
  });

  it('parses lspci, lsusb, aplay and amidi output', () => {
    const lspci = '00:02.0 "VGA compatible controller" "Intel Corporation" "CoffeeLake-S GT2 [UHD Graphics 630]" -r02 "ASUSTeK" "Device 8694"\n01:00.0 "VGA compatible controller" "NVIDIA Corporation" "GA104 [GeForce RTX 3070]" -ra1 "x" "y"\n03:00.0 "Ethernet controller" "Intel Corporation" "I211" "a" "b"\n06:00.0 "Display controller" "Advanced Micro Devices, Inc. [AMD/ATI]" "Navi 23" "a" "b"\n';
    expect(parseLspci(lspci)).toEqual([
      { name: 'Intel Corporation CoffeeLake-S GT2 [UHD Graphics 630]', vendor: 'intel', slot: '00:02.0' },
      { name: 'NVIDIA Corporation GA104 [GeForce RTX 3070]', vendor: 'nvidia', slot: '01:00.0' },
      { name: 'Advanced Micro Devices, Inc. [AMD/ATI] Navi 23', vendor: 'amd', slot: '06:00.0' },
    ]);
    expect(parseLsusb('Bus 001 Device 004: ID 4c4a:c755 Jieli Technology FM-1\nBus 001 Device 001: ID 1d6b:0002 Linux Foundation 2.0 root hub\nnoise\n', [{ vid: '4C4A', pid: 'C755', label: 'FM-1' }])).toEqual([
      { vid: '4C4A', pid: 'C755', name: 'Jieli Technology FM-1', manufacturer: null, serial: null, match: 'FM-1' },
      { vid: '1D6B', pid: '0002', name: 'Linux Foundation 2.0 root hub', manufacturer: null, serial: null },
    ]);
    const aplay = '**** List of PLAYBACK Hardware Devices ****\ncard 0: PCH [HDA Intel PCH], device 0: ALC892 Analog [ALC892 Analog]\n  Subdevices: 1/1\ncard 1: FM1 [FM-1], device 0: USB Audio [USB Audio]\n';
    expect(parseAlsaPcmList(aplay, 'output')).toEqual([
      { name: 'HDA Intel PCH — ALC892 Analog', direction: 'output', id: 'hw:0,0' },
      { name: 'FM-1 — USB Audio', direction: 'output', id: 'hw:1,0' },
    ]);
    expect(parseAmidiList('Dir Device    Name\nIO  hw:1,0,0  FM-1 MIDI 1\nI   hw:2,0,0  Minilab3 MIDI\n')).toEqual([
      { name: 'FM-1 MIDI 1', direction: 'input', id: 'hw:1,0,0' }, { name: 'FM-1 MIDI 1', direction: 'output', id: 'hw:1,0,0' }, { name: 'Minilab3 MIDI', direction: 'input', id: 'hw:2,0,0' },
    ]);
    expect(parseAmidiList('')).toEqual([]);
  });
});

describe('macOS parser', () => {
  it('treats Apple silicon GPU memory as unified system memory', () => {
    const sp = JSON.stringify({
      SPHardwareDataType: [{ chip_type: 'Apple M3 Pro', number_processors: 'proc 12:6:6', physical_memory: '36 GB' }],
      SPDisplaysDataType: [{ _name: 'Apple M3 Pro', sppci_model: 'Apple M3 Pro', spdisplays_vendor: 'sppci_vendor_Apple', spdisplays_mtlgpufamilysupport: 'spdisplays_metal4' }],
      SPAudioDataType: [{ _items: [{ _name: 'MacBook Pro Speakers', coreaudio_device_output: 2 }, { _name: 'MacBook Pro Microphone', coreaudio_device_input: 1 }] }],
      SPUSBDataType: [{ _name: 'USB31Bus', _items: [{ _name: 'FM-1', vendor_id: '0x4c4a', product_id: '0xc755', manufacturer: 'Jieli', serial_num: 'X1' }] }],
    });
    const r = parseSystemProfiler(sp, 36 * GIB)!;
    expect(r.chip).toBe('Apple M3 Pro');
    expect(r.physicalCores).toBe(12);
    expect(r.gpus[0]).toMatchObject({ vendor: { value: 'apple' }, memoryBytes: { value: 36 * GIB }, memoryKind: { value: 'unified' }, driverVersion: { value: 'metal4' } });
    expect(r.audio).toEqual([{ name: 'MacBook Pro Speakers', direction: 'output' }, { name: 'MacBook Pro Microphone', direction: 'input' }]);
    expect(r.usb).toEqual([{ vid: '4C4A', pid: 'C755', name: 'FM-1', manufacturer: 'Jieli', serial: 'X1' }]);
    expect(parseSystemProfiler('oops', null)).toBeNull();
  });
});

describe('acceleration backends', () => {
  const gpu = (vendor: GpuInfo['vendor']['value']): GpuInfo => ({ name: fact('gpu', 't'), vendor: vendor ? fact(vendor, 't') : unknownFact('?'), memoryBytes: fact(8 * GIB, 't'), memoryKind: fact('dedicated', 't'), driverVersion: unknownFact('?') });
  const byId = (list: ReturnType<typeof deriveAcceleration>) => Object.fromEntries(list.map((a) => [a.id, a.available]));

  it('requires evidence for each backend and always lists the CPU', () => {
    expect(byId(deriveAcceleration({ platform: 'win32', arch: 'x64', gpus: [gpu('nvidia')], nvidiaSmi: { ok: true, detail: 'lists RTX 3070' }, rocm: null, vulkan: { verified: true, evidence: 'vulkaninfo lists RTX 3070' } })))
      .toEqual({ cuda: true, rocm: false, vulkan: true, metal: false, cpu: true });
    // NVIDIA card but the driver does not answer: unknown, not "available"
    expect(byId(deriveAcceleration({ platform: 'linux', arch: 'x64', gpus: [gpu('nvidia')], nvidiaSmi: { ok: false, detail: 'nvidia-smi not found' }, rocm: null, vulkan: null })))
      .toEqual({ cuda: null, rocm: false, vulkan: null, metal: false, cpu: true });
    expect(byId(deriveAcceleration({ platform: 'linux', arch: 'x64', gpus: [gpu('amd')], nvidiaSmi: { ok: false, detail: 'nvidia-smi not found' }, rocm: '/opt/rocm', vulkan: { verified: false, evidence: 'loader present' } })))
      .toEqual({ cuda: false, rocm: true, vulkan: null, metal: false, cpu: true });
    expect(byId(deriveAcceleration({ platform: 'darwin', arch: 'arm64', gpus: [gpu('apple')], nvidiaSmi: { ok: false, detail: 'n/a' }, rocm: null, vulkan: null })))
      .toEqual({ cuda: false, rocm: false, vulkan: null, metal: true, cpu: true });
    // GPU list unknown: nothing GPU-related is asserted either way
    expect(byId(deriveAcceleration({ platform: 'linux', arch: 'arm64', gpus: null, nvidiaSmi: { ok: false, detail: 'timeout' }, rocm: null, vulkan: null })))
      .toEqual({ cuda: null, rocm: null, vulkan: null, metal: false, cpu: true });
  });
});

describe('summaries', () => {
  it('summarizes compactly and keeps unknowns visible', () => {
    const info: SystemInfo = {
      detectedAt: 't', durationMs: 1,
      os: { platform: fact('linux', 't'), name: unknownFact('x'), version: fact('6.8', 't'), build: unknownFact('x'), arch: fact('arm64', 't') },
      cpu: { model: unknownFact('x'), physicalCores: unknownFact('x'), logicalCores: fact(20, 't') },
      memory: { totalBytes: fact(128 * GIB, 't') },
      gpus: fact([{ name: fact('NVIDIA GB10', 't'), vendor: fact('nvidia', 't'), memoryBytes: fact(128 * GIB, 't'), memoryKind: fact('unified', 't'), driverVersion: fact('580.95', 't') }], 't'),
      acceleration: [{ id: 'cuda', available: true, evidence: 'e' }, { id: 'cpu', available: true, evidence: 'e' }, { id: 'vulkan', available: null, evidence: 'e' }],
      disks: [], audio: unknownFact('x'), midi: fact([], 't'), usb: fact([], 't'), warnings: ['w'],
    };
    const s = summarizeSystem(info);
    expect(s).toMatchObject({ os: 'unknown (6.8)', arch: 'arm64', cpu: 'unknown, unknown cores / 20 threads', ramGiB: 128, acceleration: ['cuda', 'cpu'], audioEndpoints: 'unknown', midiEndpoints: 0, warnings: 1 });
    expect(inferenceMemory(info)).toEqual({ gpuBytes: 128 * GIB, kind: 'unified', gpuName: 'NVIDIA GB10', ramBytes: 128 * GIB });
  });
});

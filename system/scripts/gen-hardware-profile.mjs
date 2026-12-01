// Generates packages/project-model/src/profiles/fm1.json from the evidence-backed discovery profile
// (docs/discovery/hardware-profile.json). Re-run when discovery is updated. Unknown stays unknown.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const systemDir = resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
const src = JSON.parse(readFileSync(resolve(systemDir, '../docs/discovery/hardware-profile.json'), 'utf8'));

const ev = (o) => (Array.isArray(o?.evidence) ? o.evidence.slice(0, 3).join('; ') : typeof o?.evidence === 'string' ? o.evidence : undefined);
const mapConf = (c) => (['verified-source', 'measured', 'observed', 'decompiled', 'inferred', 'unknown'].includes(c) ? c : c ? 'inferred' : 'unknown');
const fact = (value, confidence, evidence) => ({ value: value ?? null, confidence: value == null ? 'unknown' : mapConf(confidence), ...(evidence ? { evidence } : {}) });
const hex = (v) => (typeof v === 'string' ? parseInt(v, 16) : v);

const d = src.display, a = src.audio, f = src.flash, r = src.ramBytes, u = src.usb;
const open = f.appRegion, stock = f.appRegionStockV15;

const noteNames = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const noteNumber = (label) => {
  const m = /^([A-G]#?)(-?\d)$/.exec(label ?? '');
  return m ? noteNames.indexOf(m[1]) + (Number(m[2]) + 1) * 12 : undefined;
};

const profile = {
  id: 'fm1',
  name: 'M-VAVE FM-1',
  mcu: fact(src.mcu.value, src.mcu.confidence, ev(src.mcu)),
  arch: fact(src.arch.value, src.arch.confidence, ev(src.arch)),
  display: {
    width: fact(d.width, d.confidence, ev(d)),
    height: fact(d.height, d.confidence, ev(d)),
    colorFormat: fact(String(d.colorFormat).toLowerCase(), d.confidence, ev(d)),
    controller: fact(d.controller, d.confidence, ev(d)),
    refreshHz: fact(d.panelRefreshHz?.value, d.panelRefreshHz?.confidence, ev(d.panelRefreshHz)),
    touch: fact(d.touchscreen?.value ?? d.touchscreen ?? null, d.touchscreen?.confidence ?? d.confidence, ev(d.touchscreen)),
  },
  audio: {
    sampleRate: fact(a.sampleRate, a.confidence, ev(a)),
    blockSize: fact(a.blockSize, a.confidence, ev(a)),
    channels: fact(a.channels, a.confidence, ev(a)),
    bitDepth: fact(a.bitDepth, a.confidence, ev(a)),
  },
  memory: {
    flashPhysicalBytes: fact(f.physicalBytes, f.confidence, ev(f)),
    // Largest application image the official FM1 Open packer accepts — not the physical flash size.
    flashAppBytes: fact(open?.maxAppImageBytes ?? null, 'verified-source', `FM1 Open V14 layout: app area ${open?.startHex}..${open?.maxEndHex}; ${ev(f) ?? ''}`),
    ramBytes: fact(r.linkableBytes ?? r.value, r.confidence, ev(r)),
    stackBytes: fact(null, 'unknown'),
    heapBytes: fact(null, 'unknown'),
    storageBytes: fact(src.storage?.userPartitionBytes ?? null, src.storage?.confidence, ev(src.storage)),
    regions: [
      ...(f.protected ?? []).map((p) => ({ name: p.name, start: hex(p.start) ?? null, size: hex(p.size) ?? null, kind: 'bootloader', protected: true, confidence: mapConf(p.confidence ?? 'verified-source'), evidence: p.reason })),
      { name: 'app area (FM1 Open V14 layout)', start: open?.start ?? null, size: open?.size ?? null, kind: 'app', protected: false, confidence: 'verified-source', evidence: open?.note },
      { name: 'app area (stock V15 layout)', start: stock?.start ?? null, size: stock?.size ?? null, kind: 'app', protected: false, confidence: 'observed', evidence: 'parsed from FM-1_015.fwsc' },
      { name: 'user storage partition', start: hex(src.storage?.userPartitionFlashOffset) ?? null, size: src.storage?.userPartitionBytes ?? null, kind: 'storage', protected: false, confidence: mapConf(src.storage?.confidence), evidence: src.storage?.model },
      { name: 'internal SRAM', start: hex(r.base) ?? null, size: r.value ?? null, kind: 'ram', protected: false, confidence: mapConf(r.confidence), evidence: r.note },
    ],
  },
  cpu: {
    mhz: fact(src.mcu.systemClockHz?.value ? src.mcu.systemClockHz.value / 1e6 : null, src.mcu.systemClockHz?.confidence, ev(src.mcu.systemClockHz)),
    fpu: fact(src.arch.fpu?.value ? true : null, src.arch.fpu?.confidence ?? 'inferred', typeof src.arch.fpu?.value === 'string' ? src.arch.fpu.value : undefined),
  },
  controls: [
    ...src.controls.map((c) => ({
      id: c.id,
      type: c.type,
      label: c.label,
      ...(c.type === 'key' && noteNumber(c.label) !== undefined ? { note: noteNumber(c.label) } : {}),
      evidence: ev(c),
    })),
  ],
  usb: {
    normal: fact(u.normal?.vid ? { vid: hex(u.normal.vid), pid: hex(u.normal.pid) } : null, u.normal?.confidence ?? 'observed', `stock firmware; ${u.detectionAdvice ?? ''}`),
    update: fact(u.update?.vid ? { vid: hex(u.update.vid), pid: hex(u.update.pid) } : null, u.update?.confidence ?? 'verified-source', u.update?.mode),
  },
  midi: {
    usb: fact(!!src.midi.usb?.in, src.midi.confidence, ev(src.midi)),
    din: fact(!!src.midi.din?.in, src.midi.confidence, src.midi.din?.note),
    ble: fact(!!src.midi.ble?.in, src.midi.confidence, ev(src.midi)),
  },
  firmwarePackage: {
    extension: fact(src.firmwarePackage.extension, src.firmwarePackage.confidence, ev(src.firmwarePackage)),
    format: fact(src.firmwarePackage.format, src.firmwarePackage.confidence, ev(src.firmwarePackage)),
  },
  notes: [
    `Display framebuffer: ${d.framebuffer}`,
    `Audio: hardware runs at about ${a.hardwareSampleRate} Hz; sample format ${a.sampleFormat}.`,
    `Flash: ${f.type}; XIP base ${f.xipBase}; sector ${f.sectorBytes} bytes; app entry ${f.appEntry}.`,
    `USB mask-ROM recovery mode: VID ${u.romDownload?.vid} PID ${u.romDownload?.pid} (${u.romDownload?.mode}).`,
    `Controls: ${src.controlSummary.scan}. Velocity: ${src.controlSummary.velocity?.note ?? 'unknown'}`,
    'Values are for the layouts named in each region; other firmwares choose their own layout. See docs/discovery/hardware-and-toolchain.md.',
  ],
};

const outDir = resolve(systemDir, 'packages/project-model/src/profiles');
mkdirSync(outDir, { recursive: true });
writeFileSync(resolve(outDir, 'fm1.json'), JSON.stringify(profile, null, 2) + '\n');
console.log(`wrote profiles/fm1.json: ${profile.controls.length} controls, display ${profile.display.width.value}x${profile.display.height.value} ${profile.display.colorFormat.value}`);

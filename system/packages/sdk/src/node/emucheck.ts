/**
 * Boot a `.fwsc` in the instruction-level FM-1 emulator (packages/twin/assets/fm1_web.wasm, fm1-emu, MIT) and
 * measure what it does: LCD content, audio before and after a MIDI note. Used to prove that a build output
 * actually runs; target code is never executed on the host CPU.
 *
 * Host glue follows system/tests/emu-smoke.test.ts (which ports the JIT host half of upstream web/jit.js, MIT).
 */
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { sha256Hex } from './exec';

interface Emu {
  memory: WebAssembly.Memory; __indirect_function_table: WebAssembly.Table;
  fm1_alloc(n: number): number; fm1_boot_fwsc(p: number, n: number, syx: number, syxLen: number, mhz: number): number;
  fm1_render(frames: number, maxInsns: number): number; fm1_lcd(): number; fm1_out_l(): number; fm1_out_r(): number;
  fm1_midi(b: number): void; fm1_halted(): number; fm1_jit(on: number, perRender: number): void; fm1_ahead(frames: number): void;
  fm1_key(id: number, down: number): void;
}

export interface EmuCheckOptions {
  wasmPath: string;
  fwsc: Uint8Array;
  bootSeconds?: number;
  /** MIDI note sent after boot (default 60). */
  midiNote?: number;
  /** Panel key id pressed after the MIDI test (fm1_key), when given. */
  keyId?: number;
  /** Where to write a 24-bit BMP of the LCD after boot. */
  screenshotPath?: string;
  jit?: boolean;
}

export interface AudioMeasure { rms: number; peak: number; /** Fundamental estimated from positive-going zero crossings; null when silent. */ hz: number | null }

export interface EmuCheckResult {
  booted: boolean;
  halted: boolean;
  audioFramesDuringBoot: number;
  /** False when the firmware never clocked the audio interface (no frames were produced). */
  audioRunning: boolean;
  lcd: { litPixels: number; distinctColours: number; sha256: string };
  quiet: AudioMeasure;
  midiNote: { note: number; expectedHz: number; held: AudioMeasure; afterRelease: AudioMeasure };
  key: { id: number; held: AudioMeasure } | null;
  wallMs: number;
  screenshot: string | null;
}

async function boot(o: EmuCheckOptions): Promise<Emu> {
  const jit = o.jit !== false;
  let x!: Emu;
  let next: number | undefined;
  const env = {
    fm1_jit_compile(ptr: number, len: number, hRead: number, hWrite: number, hOp: number): number {
      if (!jit) return 0;
      try {
        const code = new Uint8Array(x.memory.buffer, ptr, len).slice();
        const table = x.__indirect_function_table;
        const imports = { env: { memory: x.memory, h_read: table.get(hRead), h_write: table.get(hWrite), h_op: table.get(hOp) } };
        const run = new WebAssembly.Instance(new WebAssembly.Module(code), imports).exports.run;
        if (next === undefined || next >= table.length) { next = table.length; table.grow(256); }
        const slot = next++;
        table.set(slot, run);
        return slot;
      } catch { return 0; }
    },
  };
  const { instance } = await WebAssembly.instantiate(readFileSync(o.wasmPath), { env });
  x = instance.exports as unknown as Emu;
  if (jit) { x.fm1_jit(1, 16); x.fm1_ahead(1024); }
  const p = x.fm1_alloc(o.fwsc.length);
  new Uint8Array(x.memory.buffer, p, o.fwsc.length).set(o.fwsc);
  const rc = x.fm1_boot_fwsc(p, o.fwsc.length, 0, 0, 100);
  if (rc !== 0) throw new Error(`fm1_boot_fwsc returned ${rc}: the emulator does not accept this package`);
  return x;
}

/**
 * Render `seconds` of audio. A firmware that never starts the audio interface produces no frames; each call
 * then burns its whole instruction budget, so the budget drops and the phase ends at `deadline` (wall clock).
 */
function render(x: Emu, seconds: number, deadline: number): { frames: number; samples: Float32Array; starved: boolean } {
  const n = Math.ceil((seconds * 44100) / 128) * 128;
  const samples = new Float32Array(n);
  let frames = 0, empty = 0;
  for (let i = 0; i < n; i += 128) {
    const got = x.fm1_render(128, empty >= 4 ? 2_000_000 : 50_000_000);
    frames += got;
    if (got === 0) empty++; else empty = 0;
    samples.set(new Float32Array(x.memory.buffer, x.fm1_out_l(), 128), i);
    if (empty >= 4 && performance.now() > deadline) return { frames, samples, starved: true };
  }
  return { frames, samples, starved: frames === 0 };
}

export function measureAudio(samples: Float32Array, sampleRate = 44100): AudioMeasure {
  let sum = 0, peak = 0, mean = 0;
  for (let i = 0; i < samples.length; i++) mean += samples[i];
  mean /= samples.length || 1;
  for (let i = 0; i < samples.length; i++) { const v = samples[i] - mean; sum += v * v; if (Math.abs(v) > peak) peak = Math.abs(v); }
  const rms = Math.sqrt(sum / (samples.length || 1));
  let hz: number | null = null;
  if (rms > 1e-4) {
    // Positive-going zero crossings with hysteresis; frequency from the first to the last crossing.
    const th = rms * 0.2;
    let armed = false, first = -1, last = -1, count = 0;
    for (let i = 0; i < samples.length; i++) {
      const v = samples[i] - mean;
      if (v < -th) armed = true;
      else if (v > th && armed) { armed = false; if (first < 0) first = i; else count++; last = i; }
    }
    if (count >= 2) hz = (count * sampleRate) / (last - first);
  }
  return { rms: +rms.toFixed(6), peak: +peak.toFixed(6), hz: hz === null ? null : +hz.toFixed(2) };
}

/** 24-bit BMP of the 240x240 RGB565 LCD. */
export function lcdToBmp(lcd: Uint16Array, w = 240, h = 240): Buffer {
  const row = w * 3, size = 54 + row * h, b = Buffer.alloc(size);
  b.write('BM', 0); b.writeUInt32LE(size, 2); b.writeUInt32LE(54, 10); b.writeUInt32LE(40, 14);
  b.writeInt32LE(w, 18); b.writeInt32LE(-h, 22); b.writeUInt16LE(1, 26); b.writeUInt16LE(24, 28); b.writeUInt32LE(row * h, 34);
  for (let i = 0; i < w * h; i++) {
    const v = lcd[i];
    const o = 54 + i * 3;
    b[o] = ((v & 0x1f) * 527 + 23) >> 6; b[o + 1] = (((v >> 5) & 0x3f) * 259 + 33) >> 6; b[o + 2] = (((v >> 11) & 0x1f) * 527 + 23) >> 6;
  }
  return b;
}

export async function emuCheck(o: EmuCheckOptions): Promise<EmuCheckResult> {
  const t0 = performance.now();
  const x = await boot(o);
  const budget = (ms: number): number => performance.now() + ms;
  const bootRun = render(x, o.bootSeconds ?? 3, budget(20_000));
  const lcd = new Uint16Array(x.memory.buffer, x.fm1_lcd(), 240 * 240).slice();
  let lit = 0;
  const colours = new Set<number>();
  for (let i = 0; i < lcd.length; i++) { if (lcd[i]) lit++; colours.add(lcd[i]); }
  const quiet = measureAudio(render(x, 0.5, budget(3000)).samples);
  const note = o.midiNote ?? 60;
  for (const b of [0x90, note, 100]) x.fm1_midi(b);
  render(x, 0.1, budget(1000)); // attack
  const held = measureAudio(render(x, 0.5, budget(3000)).samples);
  for (const b of [0x80, note, 0]) x.fm1_midi(b);
  render(x, 0.5, budget(2000)); // release tail
  const afterRelease = measureAudio(render(x, 0.3, budget(2000)).samples);
  let key: EmuCheckResult['key'] = null;
  if (o.keyId !== undefined) {
    x.fm1_key(o.keyId, 1);
    render(x, 0.15, budget(1000));
    key = { id: o.keyId, held: measureAudio(render(x, 0.5, budget(3000)).samples) };
    x.fm1_key(o.keyId, 0);
    render(x, 0.2, budget(1000));
  }
  let screenshot: string | null = null;
  if (o.screenshotPath) {
    mkdirSync(dirname(o.screenshotPath), { recursive: true });
    writeFileSync(o.screenshotPath, lcdToBmp(lcd));
    screenshot = o.screenshotPath;
  }
  return {
    booted: true, halted: x.fm1_halted() !== 0, audioFramesDuringBoot: bootRun.frames, audioRunning: !bootRun.starved,
    lcd: { litPixels: lit, distinctColours: colours.size, sha256: sha256Hex(new Uint8Array(lcd.buffer)) },
    quiet, midiNote: { note, expectedHz: +(440 * 2 ** ((note - 69) / 12)).toFixed(2), held, afterRelease }, key,
    wallMs: Math.round(performance.now() - t0), screenshot,
  };
}

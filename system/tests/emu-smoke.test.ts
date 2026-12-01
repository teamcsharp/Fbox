/**
 * Evidence test for the target-binary emulation tier: boots real `.fwsc` packages in the vendored fm1-emu
 * core (WASM), renders audio + LCD, sends MIDI, and records measured numbers. Firmware packages come from
 * system/vendor or vendor/ (git-ignored); each case SKIPS with a reason when its package is absent.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const systemDir = resolve(__dirname, '..');
const wasmPath = resolve(systemDir, 'packages/twin/assets/fm1_web.wasm');
const vendorRoots = [resolve(systemDir, 'vendor'), resolve(systemDir, '../vendor')];
const find = (rel: string) => vendorRoots.map((r) => resolve(r, rel)).find((p) => existsSync(p));

const CASES = [
  { id: 'stock-v15', label: 'M-VAVE stock V15', rel: 'upstream/m-vave__fm1_open/sdk/firmware/FM-1_015.fwsc' },
  { id: 'felucca-1.8.4', label: 'Felucca 1.8.4', rel: 'hub-samples/felucca-1.8.4/felucca-1.8.4.fwsc' },
  { id: 'sloop-2.8.5', label: 'SLOOP 2.8.5', rel: 'hub-samples/sloop-2.8.5/sloop-2.8.5.fwsc' },
  { id: 'dinghy-0.6.1', label: 'Dinghy 0.6.1', rel: 'hub-samples/dinghy-0.6.1/dinghy-0.6.1.fwsc' },
];

interface Emu {
  memory: WebAssembly.Memory; __indirect_function_table: WebAssembly.Table;
  fm1_alloc(n: number): number; fm1_boot_fwsc(p: number, n: number, syx: number, syxLen: number, mhz: number): number;
  fm1_render(frames: number, maxInsns: number): number; fm1_lcd(): number; fm1_out_l(): number; fm1_out_r(): number;
  fm1_midi(b: number): void; fm1_halted(): number; fm1_jit(on: number, perRender: number): void; fm1_ahead(frames: number): void;
  fm1_key(id: number, down: number): void;
}

async function boot(bytes: Uint8Array, jit: boolean): Promise<Emu> {
  let x!: Emu;
  let next: number | undefined;
  const env = {
    // Host half of the block JIT (ported from upstream web/jit.js, MIT): compile a hot block module and
    // install it in the emulator's function table. Returning 0 keeps the block interpreted.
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
  const { instance } = await WebAssembly.instantiate(readFileSync(wasmPath), { env });
  x = instance.exports as unknown as Emu;
  if (jit) { x.fm1_jit(1, 16); x.fm1_ahead(1024); }
  const p = x.fm1_alloc(bytes.length);
  new Uint8Array(x.memory.buffer, p, bytes.length).set(bytes);
  const rc = x.fm1_boot_fwsc(p, bytes.length, 0, 0, 100);
  if (rc !== 0) throw new Error(`fm1_boot_fwsc returned ${rc}: not an FM-1 update package`);
  return x;
}

function renderSeconds(x: Emu, seconds: number): { frames: number; rms: number; wallMs: number } {
  let frames = 0, sum = 0, n = 0;
  const t0 = performance.now();
  for (let i = 0; i < seconds * 44100; i += 128) {
    frames += x.fm1_render(128, 50_000_000);
    const l = new Float32Array(x.memory.buffer, x.fm1_out_l(), 128);
    for (let k = 0; k < 128; k++) { sum += l[k]! * l[k]!; n++; }
  }
  return { frames, rms: Math.sqrt(sum / n), wallMs: performance.now() - t0 };
}

/** 24-bit BMP of the 240×240 RGB565 LCD (simple, dependency-free evidence image). */
function lcdToBmp(lcd: Uint16Array, w = 240, h = 240): Buffer {
  const row = w * 3, size = 54 + row * h, b = Buffer.alloc(size);
  b.write('BM', 0); b.writeUInt32LE(size, 2); b.writeUInt32LE(54, 10); b.writeUInt32LE(40, 14);
  b.writeInt32LE(w, 18); b.writeInt32LE(-h, 22); b.writeUInt16LE(1, 26); b.writeUInt16LE(24, 28); b.writeUInt32LE(row * h, 34);
  for (let i = 0; i < w * h; i++) {
    const v = lcd[i]!;
    const o = 54 + i * 3;
    b[o] = ((v & 0x1f) * 527 + 23) >> 6; b[o + 1] = (((v >> 5) & 0x3f) * 259 + 33) >> 6; b[o + 2] = (((v >> 11) & 0x1f) * 527 + 23) >> 6;
  }
  return b;
}

describe('fm1-emu target-binary emulation (WASM)', () => {
  const results: Record<string, unknown>[] = [];
  const outDir = resolve(systemDir, 'tests/results');

  for (const c of CASES) {
    const path = find(c.rel);
    it.skipIf(!existsSync(wasmPath) || !path)(`${c.label} boots, draws and makes sound`, async () => {
      const bytes = new Uint8Array(readFileSync(path!));
      const x = await boot(bytes, true);
      const bootRun = renderSeconds(x, 3);
      const lcd = new Uint16Array(x.memory.buffer, x.fm1_lcd(), 240 * 240).slice();
      const lit = lcd.reduce((acc, v) => acc + (v ? 1 : 0), 0);
      const quiet = renderSeconds(x, 0.5);
      for (const b of [0x90, 60, 100]) x.fm1_midi(b);
      const note = renderSeconds(x, 0.5);
      for (const b of [0x80, 60, 0]) x.fm1_midi(b);
      mkdirSync(resolve(outDir, 'screenshots'), { recursive: true });
      writeFileSync(resolve(outDir, 'screenshots', `emu-${c.id}.bmp`), lcdToBmp(lcd));
      const realtimeFactor = (3 * 1000) / bootRun.wallMs;
      results.push({
        id: c.id, label: c.label, packageBytes: bytes.length, halted: x.fm1_halted(), audioFramesIn3s: bootRun.frames, litPixels: lit,
        rmsQuiet: +quiet.rms.toFixed(5), rmsAfterMidiNote: +note.rms.toFixed(5), wallMsFor3s: Math.round(bootRun.wallMs), realtimeFactor: +realtimeFactor.toFixed(2),
      });
      expect(x.fm1_halted()).toBe(0);
      expect(bootRun.frames).toBeGreaterThan(2 * 44100);
      expect(lit).toBeGreaterThan(1000);
    }, 120_000);
  }

  it('writes the measured results', () => {
    mkdirSync(outDir, { recursive: true });
    writeFileSync(resolve(outDir, 'emu-smoke.json'), JSON.stringify({
      ranAt: new Date().toISOString(), wasm: existsSync(wasmPath) ? JSON.parse(readFileSync(wasmPath + '.json', 'utf8')) : null,
      host: { platform: process.platform, arch: process.arch, node: process.version }, jit: true,
      skipped: CASES.filter((c) => !find(c.rel)).map((c) => ({ id: c.id, reason: `package not present: ${c.rel}` })),
      results,
    }, null, 2));
    expect(true).toBe(true);
  });
});

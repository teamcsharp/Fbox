/**
 * Verification helpers of the composer (node): host-side component tests compiled to WebAssembly with the managed
 * zig toolchain and run in Node's WASI sandbox (target / third-party code never runs natively on the host), and
 * decoders for the evidence the Twin writes (PNG screenshots, WAV renders).
 */
import { execFile } from 'node:child_process';
import { closeSync, existsSync, openSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';

/** Locate zig: an explicit path, FM1BOX_ZIG, the managed toolchain roots, or the development cache. */
export function findZig(candidates: Array<string | null | undefined>): string | null {
  const exe = process.platform === 'win32' ? 'zig.exe' : 'zig';
  for (const c of candidates) {
    if (!c) continue;
    const p = c.endsWith(exe) ? c : join(c, exe);
    if (existsSync(p)) return p;
  }
  return null;
}

/** Compile C sources to a wasm32-wasi module (freestanding host test: nothing runs natively). */
export function compileWasi(zig: string, sources: string[], includeDirs: string[], out: string, opts: { timeoutMs?: number; defines?: string[]; signal?: AbortSignal } = {}): Promise<{ ok: boolean; log: string; ms: number }> {
  const args = ['cc', '-target', 'wasm32-wasi', '-O2', '-std=c99', '-Wno-unused-function', '-Wno-unused-parameter', ...includeDirs.flatMap((d) => ['-I', d]), ...(opts.defines ?? []).map((d) => `-D${d}`), '-o', out, ...sources];
  const t0 = Date.now();
  return new Promise((res) => {
    execFile(zig, args, { timeout: opts.timeoutMs ?? 600_000, windowsHide: true, signal: opts.signal, maxBuffer: 8 << 20 }, (err, stdout, stderr) => {
      res({ ok: !err && existsSync(out), log: `${stdout}${stderr}`.slice(-6000) + (err && !stderr ? String(err.message) : ''), ms: Date.now() - t0 });
    });
  });
}

/** Run a WASI module with no filesystem access; returns stdout. */
export async function runWasi(wasmPath: string, stdoutPath: string, args: string[] = ['test']): Promise<{ exitCode: number; stdout: string; ms: number }> {
  const { WASI } = await import('node:wasi');
  const fd = openSync(stdoutPath, 'w');
  const t0 = Date.now();
  let exitCode = -1;
  try {
    const wasi = new WASI({ version: 'preview1', args, env: {}, stdout: fd, stderr: fd, returnOnExit: true });
    const mod = await WebAssembly.compile(readFileSync(wasmPath));
    const inst = await WebAssembly.instantiate(mod, wasi.getImportObject() as WebAssembly.Imports);
    exitCode = wasi.start(inst);
  } finally {
    closeSync(fd);
  }
  return { exitCode, stdout: readFileSync(stdoutPath, 'utf8'), ms: Date.now() - t0 };
}

/** Decoded 8-bit RGB(A) PNG (non-interlaced), as RGB bytes. */
export function decodePng(buf: Uint8Array): { width: number; height: number; rgb: Uint8Array } {
  const b = Buffer.from(buf);
  if (b.readUInt32BE(0) !== 0x89504e47) throw new Error('not a PNG');
  let off = 8, width = 0, height = 0, ctype = 0, depth = 0;
  const idat: Buffer[] = [];
  while (off < b.length) {
    const len = b.readUInt32BE(off), type = b.toString('ascii', off + 4, off + 8);
    const data = b.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR') { width = data.readUInt32BE(0); height = data.readUInt32BE(4); depth = data[8]!; ctype = data[9]!; if (data[12]) throw new Error('interlaced PNG'); }
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    off += 12 + len;
  }
  if (depth !== 8 || (ctype !== 2 && ctype !== 6)) throw new Error(`unsupported PNG (depth ${depth}, colour type ${ctype})`);
  const bpp = ctype === 6 ? 4 : 3, stride = width * bpp;
  const raw = inflateSync(Buffer.concat(idat));
  const px = new Uint8Array(height * stride);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)]!, src = y * (stride + 1) + 1, dst = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? px[dst + x - bpp]! : 0, up = y ? px[dst - stride + x]! : 0, c = y && x >= bpp ? px[dst - stride + x - bpp]! : 0;
      let v = raw[src + x]!;
      if (f === 1) v += a; else if (f === 2) v += up; else if (f === 3) v += (a + up) >> 1;
      else if (f === 4) { const p = a + up - c, pa = Math.abs(p - a), pb = Math.abs(p - up), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? up : c; }
      px[dst + x] = v & 0xff;
    }
  }
  if (bpp === 3) return { width, height, rgb: px };
  const rgb = new Uint8Array(width * height * 3);
  for (let i = 0, j = 0; i < px.length; i += 4, j += 3) { rgb[j] = px[i]!; rgb[j + 1] = px[i + 1]!; rgb[j + 2] = px[i + 2]!; }
  return { width, height, rgb };
}

/** Pixel comparison of two same-size RGB images: equal pixels, ratio, the bounding box of the differences. */
export function compareImages(a: { width: number; height: number; rgb: Uint8Array }, b: { width: number; height: number; rgb: Uint8Array }, region?: { x: number; y: number; w: number; h: number }): { equalPixels: number; totalPixels: number; ratio: number; diffBox: { x0: number; y0: number; x1: number; y1: number } | null } {
  if (a.width !== b.width || a.height !== b.height) return { equalPixels: 0, totalPixels: a.width * a.height, ratio: 0, diffBox: { x0: 0, y0: 0, x1: a.width - 1, y1: a.height - 1 } };
  const r = region ?? { x: 0, y: 0, w: a.width, h: a.height };
  let eq = 0, x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
  for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) {
    const i = (y * a.width + x) * 3;
    if (a.rgb[i] === b.rgb[i] && a.rgb[i + 1] === b.rgb[i + 1] && a.rgb[i + 2] === b.rgb[i + 2]) eq++;
    else { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  }
  const total = r.w * r.h;
  return { equalPixels: eq, totalPixels: total, ratio: +(eq / total).toFixed(6), diffBox: x1 < 0 ? null : { x0, y0, x1, y1 } };
}

/** Number of non-black pixels of an RGB image. */
export function litPixels(img: { rgb: Uint8Array }): number {
  let n = 0;
  for (let i = 0; i < img.rgb.length; i += 3) if (img.rgb[i] || img.rgb[i + 1] || img.rgb[i + 2]) n++;
  return n;
}

/** Decode a PCM16 / float32 WAV into per-channel float arrays. */
export function decodeWav(buf: Uint8Array): { sampleRate: number; channels: Float32Array[] } {
  const b = Buffer.from(buf);
  if (b.toString('ascii', 0, 4) !== 'RIFF' || b.toString('ascii', 8, 12) !== 'WAVE') throw new Error('not a WAV file');
  let off = 12, fmt = 0, ch = 0, rate = 0, bits = 0;
  let data: Buffer | null = null;
  while (off + 8 <= b.length) {
    const id = b.toString('ascii', off, off + 4), len = b.readUInt32LE(off + 4);
    if (id === 'fmt ') { fmt = b.readUInt16LE(off + 8); ch = b.readUInt16LE(off + 10); rate = b.readUInt32LE(off + 12); bits = b.readUInt16LE(off + 22); if (fmt === 0xfffe) fmt = b.readUInt16LE(off + 32); }
    else if (id === 'data') data = b.subarray(off + 8, off + 8 + len);
    off += 8 + len + (len & 1);
  }
  if (!data || !ch) throw new Error('WAV without fmt / data');
  const bytes = bits / 8, frames = Math.floor(data.length / (bytes * ch));
  const out = Array.from({ length: ch }, () => new Float32Array(frames));
  for (let i = 0; i < frames; i++) for (let c = 0; c < ch; c++) {
    const o = (i * ch + c) * bytes;
    out[c]![i] = fmt === 3 && bits === 32 ? data.readFloatLE(o) : bits === 16 ? data.readInt16LE(o) / 32768 : bits === 24 ? (data.readIntLE(o, 3) / 8388608) : data.readInt32LE(o) / 2147483648;
  }
  return { sampleRate: rate, channels: out };
}

/** The `system` directory of a development checkout (packages/composer/src → ../../..); only a fallback for locating tools. */
export const DEV_SYSTEM_DIR = (() => { try { return resolve(dirname(fileURLToPath(import.meta.url)), '../../..'); } catch { return process.cwd(); } })();

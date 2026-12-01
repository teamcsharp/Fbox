import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { generateKernelFiles } from './gen-files';
import { GENERATED_KERNELS } from './generated/kernels';
import { KernelHarness } from './instance';
import { interpretKernel } from './interp';
import { builtinKernels, getLibrary } from './library';
import { quantizeSample } from './runtime';

const pkg = join(dirname(fileURLToPath(import.meta.url)), '..');

/** Small deterministic PRNG for test stimulus. */
function rng(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) | 0;
    return (s >>> 8) / 16777216;
  };
}

function same(a: ArrayLike<number>, b: ArrayLike<number>): number {
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return i;
  return -1;
}

describe('single-source kernels', () => {
  it('checked-in generated files match the FKL definitions', () => {
    const files = generateKernelFiles();
    for (const [rel, content] of Object.entries(files)) {
      const disk = readFileSync(join(pkg, rel), 'utf8').replace(/\r\n/g, '\n');
      expect(disk === content, `${rel} is stale: run "pnpm exec jiti packages/instruments/scripts/gen-kernels.ts"`).toBe(true);
    }
  });

  it('has a generated host kernel for every definition', () => {
    for (const k of builtinKernels()) expect(typeof GENERATED_KERNELS[k.def.id], k.def.id).toBe('function');
    expect(Object.keys(GENERATED_KERNELS)).toHaveLength(builtinKernels().length);
  });

  describe('generated TypeScript and the IR interpreter agree bit for bit', () => {
    const lib = getLibrary();
    for (const k of builtinKernels()) {
      it(k.def.id, () => {
        const sample = quantizeSample(Array.from({ length: 3000 }, (_, i) => Math.sin(i * 0.05) * Math.exp(-i / 1500)), 32000);
        for (let trial = 0; trial < 4; trial++) {
          const rand = rng(1000 + trial * 77);
          const params: Record<string, number> = {};
          for (const p of k.def.params) {
            // trial 0 = defaults; others = random values across the range (static params stay at defaults)
            let v = trial === 0 || p.static ? p.default : p.min + (p.max - p.min) * rand();
            if (p.type === 'int' || p.type === 'enum' || p.type === 'bool') v = Math.round(v);
            params[p.id] = Math.fround(v);
          }
          const a = new KernelHarness(k, GENERATED_KERNELS[k.def.id]!, { params });
          const b = new KernelHarness(k, interpretKernel(k, lib), { params });
          a.R[0] = sample; b.R[0] = sample;
          const blocks = 400;
          for (let blk = 0; blk < blocks; blk++) {
            const n = blk % 7 === 3 ? 17 : 32; // also exercise short blocks
            for (const c of k.layout.control) {
              if (c.role !== 'in') continue;
              const port = k.def.inputs.find((p) => p.id === c.id)!;
              let v = port.default ?? 0;
              if (c.kind === 'event') v = rand() < 0.04 ? Math.fround(0.2 + 0.8 * rand()) : 0;
              else if (c.id === 'gate') v = blk % 120 < 70 ? 1 : 0;
              else if (c.id === 'pitch') v = Math.fround(36 + Math.floor(rand() * 4) * 12 + (blk % 50 === 0 ? rand() : 0));
              else if (rand() < 0.1) v = Math.fround((rand() - 0.5) * 2);
              a.set(c.id, v); b.set(c.id, v);
            }
            for (const p of k.layout.audio) {
              if (p.role !== 'in') continue;
              const ba = a.audio(p.id), bb = b.audio(p.id);
              for (let i = 0; i < n; i++) ba[i] = bb[i] = Math.fround((rand() - 0.5) * 1.6);
            }
            for (const st of k.def.state ?? []) {
              if (!st.host || blk % 40 !== 5) continue;
              const v = st.id === 'note' ? 48 + Math.floor(rand() * 24) : Math.fround(rand());
              a.poke(st.id, v); b.poke(st.id, v);
            }
            a.run(n); b.run(n);
            const where = `trial ${trial} block ${blk}`;
            expect(same(a.A, b.A), `audio differs, ${where}`).toBe(-1);
            expect(same(a.C, b.C), `control differs, ${where}`).toBe(-1);
            expect(same(a.F, b.F), `float state differs, ${where}`).toBe(-1);
            expect(same(a.I, b.I), `int state differs, ${where}`).toBe(-1);
            for (let i = 0; i < a.A.length; i++) if (!Number.isFinite(a.A[i])) throw new Error(`non-finite audio, ${where}`);
            for (let i = 0; i < a.C.length; i++) if (!Number.isFinite(a.C[i])) throw new Error(`non-finite control, ${where}`);
          }
        }
      });
    }
  });
});

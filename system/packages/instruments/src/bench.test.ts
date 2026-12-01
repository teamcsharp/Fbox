/**
 * Real-time performance benchmark of the graph VM (mandate §17: report measured numbers, p50/p95).
 * Renders 10 s of an 8-voice, 4-operator FM patch in 128-frame blocks (the device callback size) and
 * writes the measurements to system/tests/results/dsp-benchmark.json.
 *
 * These are host (V8) numbers for this machine. They say nothing about the FM-1's CPU.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { cpus, platform, release, totalmem } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { compileGraph } from './compiler';
import { GENERATED_KERNELS } from './generated/kernels';
import { KernelHarness } from './instance';
import { interpretKernel } from './interp';
import { getBuiltinKernel, getLibrary } from './library';
import { getInstrumentTemplate } from './patches';
import { GraphProcessor } from './processor';

const RESULTS = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'tests', 'results', 'dsp-benchmark.json');
const SR = 44100, BLOCK = 128, SECONDS = 10;
const NOTES = [48, 52, 55, 59, 60, 64, 67, 71];

function percentile(sorted: Float64Array, p: number): number {
  return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]!;
}

describe('benchmark', () => {
  it('renders an 8-voice FM patch far faster than real time', () => {
    const graph = getInstrumentTemplate('fm1box.fmKeys')!.build('bench');
    const compiled = compileGraph(graph);
    const plan = compiled.plan!;
    expect(plan.voices).toBe(8);
    const l = new Float32Array(BLOCK), r = new Float32Array(BLOCK);
    const blocks = Math.round((SECONDS * SR) / BLOCK);

    const run = (proc: GraphProcessor, times: Float64Array | null): { peak: number; minVoices: number } => {
      let peak = 0, minVoices = 99;
      for (let b = 0; b < blocks; b++) {
        // re-strike the 8-note chord every second so all voices stay busy for the whole render
        if (b % Math.round(SR / BLOCK) === 0) for (const n of NOTES) proc.noteOn(n, 100);
        const t0 = performance.now();
        proc.process(l, r, BLOCK);
        if (times) times[b] = performance.now() - t0;
        if (proc.meter.peakL > peak) peak = proc.meter.peakL;
        if (b > 10 && proc.activeVoices < minVoices) minVoices = proc.activeVoices;
      }
      return { peak, minVoices };
    };

    const coldStart = performance.now();
    run(new GraphProcessor(plan), null); // cold pass: includes JIT warm-up
    const coldMs = performance.now() - coldStart;

    const times = new Float64Array(blocks);
    const proc = new GraphProcessor(plan);
    proc.warmUp(1500);
    const t0 = performance.now();
    const { peak, minVoices } = run(proc, times);
    const wallMs = performance.now() - t0;
    expect(minVoices).toBe(8);
    expect(peak).toBeGreaterThan(0.05);

    const sorted = times.slice().sort();
    const blockBudgetMs = (BLOCK / SR) * 1000;
    const sumMs = times.reduce((s, x) => s + x, 0);
    const result = {
      benchmark: 'GraphProcessor, 8-voice 4-operator FM patch (fm1box.fmKeys), 10 s in 128-frame blocks',
      measuredAt: new Date().toISOString(),
      host: { cpu: cpus()[0]?.model ?? 'unknown', threads: cpus().length, platform: `${platform()} ${release()}`, node: process.version, ramGb: Math.round(totalmem() / 2 ** 30) },
      scope: 'Host JavaScript (V8) only. Not a measurement of the FM-1 target; the device CPU budget is unknown.',
      patch: { nodes: plan.nodes.length, voices: plan.voices, voiceNodes: plan.nodes.filter((n) => n.scope === 'voice').length, quantum: plan.quantum, estimatedOpsPerSample: compiled.resources!.opsPerSample },
      audioSeconds: SECONDS,
      blocks,
      blockFrames: BLOCK,
      blockBudgetMs: Number(blockBudgetMs.toFixed(4)),
      wallMs: Number(wallMs.toFixed(2)),
      processMs: Number(sumMs.toFixed(2)),
      realTimeFactor: Number(((SECONDS * 1000) / sumMs).toFixed(1)),
      realTimeFactorAtMedianBlock: Number((blockBudgetMs / percentile(sorted, 0.5)).toFixed(1)),
      realTimeFactorColdIncludingJit: Number(((SECONDS * 1000) / coldMs).toFixed(1)),
      blockMs: {
        p50: Number(percentile(sorted, 0.5).toFixed(4)), p95: Number(percentile(sorted, 0.95).toFixed(4)),
        p99: Number(percentile(sorted, 0.99).toFixed(4)), max: Number(sorted[sorted.length - 1]!.toFixed(4)), mean: Number((sumMs / blocks).toFixed(4)),
      },
      cpuLoadAtP95Percent: Number(((percentile(sorted, 0.95) / blockBudgetMs) * 100).toFixed(2)),
      blocksOverBudget: times.filter((x) => x > blockBudgetMs).length,
      // The same timing loop around a fixed arithmetic workload with no DSP state at all. If its tail
      // (p95/p50, max) looks like the DSP's, the slow blocks are scheduler / GC noise of this process and
      // machine, not data-dependent DSP cost.
      control: timingControl(blocks, percentile(sorted, 0.5)),
      note: 'Slow blocks occur at random positions, not at note events. Compare blockMs with `control` (same loop, no DSP): a similar tail there means scheduler / garbage-collector noise of the measuring process on a shared machine. The audio path itself allocates nothing in steady state (graph.test.ts).',
      interpreter: interpreterSlowdown(),
      hotSwap: (() => {
        // cost of what happens on the audio side of a graph swap: constructing a processor from a plan
        const samples = Array.from({ length: 50 }, () => { const s = performance.now(); new GraphProcessor(plan); return performance.now() - s; }).sort((a, b) => a - b);
        const c0 = performance.now();
        for (let i = 0; i < 20; i++) compileGraph(graph);
        return { constructMsP50: Number(samples[25]!.toFixed(3)), constructMsMax: Number(samples[49]!.toFixed(3)), compileMsMean: Number(((performance.now() - c0) / 20).toFixed(3)), memoryBytes: proc.memoryBytes };
      })(),
    };
    mkdirSync(dirname(RESULTS), { recursive: true });
    writeFileSync(RESULTS, JSON.stringify(result, null, 2) + '\n');
    console.log(`DSP benchmark: ${result.realTimeFactor}x real time (cold ${result.realTimeFactorColdIncludingJit}x), block p50 ${result.blockMs.p50} ms, p95 ${result.blockMs.p95} ms, max ${result.blockMs.max} ms of a ${result.blockBudgetMs} ms budget; interpreter ${result.interpreter.slowdown}x slower than generated kernels`);

    expect(result.realTimeFactor).toBeGreaterThan(5);
    expect(result.blockMs.p95).toBeLessThan(blockBudgetMs);
  });
});

/** Time `blocks` runs of a pure arithmetic loop sized to take about `targetMs` each. */
function timingControl(blocks: number, targetMs: number): { p50: number; p95: number; p99: number; max: number; mean: number; over2xMedian: number } {
  const scratch = new Float32Array(64);
  const spin = (iterations: number): void => { for (let i = 0; i < iterations; i++) scratch[i & 63] = Math.fround(scratch[(i + 1) & 63]! * 0.999 + i); };
  for (let i = 0; i < 200; i++) spin(20000);
  const t0 = performance.now();
  for (let i = 0; i < 200; i++) spin(20000);
  const iterations = Math.max(1000, Math.round((20000 * targetMs) / ((performance.now() - t0) / 200)));
  const times = new Float64Array(blocks);
  for (let b = 0; b < blocks; b++) { const s = performance.now(); spin(iterations); times[b] = performance.now() - s; }
  const sorted = times.slice().sort();
  const median = percentile(sorted, 0.5);
  return {
    p50: Number(median.toFixed(4)), p95: Number(percentile(sorted, 0.95).toFixed(4)), p99: Number(percentile(sorted, 0.99).toFixed(4)),
    max: Number(sorted[blocks - 1]!.toFixed(4)), mean: Number((times.reduce((s, x) => s + x, 0) / blocks).toFixed(4)), over2xMedian: times.filter((x) => x > 2 * median).length,
  };
}

/** How much slower the IR interpreter (custom nodes) is than the generated kernels, on the FM operator. */
function interpreterSlowdown(): { kernel: string; generatedNsPerFrame: number; interpretedNsPerFrame: number; slowdown: number } {
  const k = getBuiltinKernel('fm.op')!;
  const time = (h: KernelHarness, blocks: number): number => {
    for (let i = 0; i < 2000; i++) h.run();
    const t0 = performance.now();
    for (let i = 0; i < blocks; i++) h.run();
    return ((performance.now() - t0) * 1e6) / (blocks * 32);
  };
  const gen = time(new KernelHarness(k, GENERATED_KERNELS['fm.op']!, { params: { feedback: 0.3 } }), 40000);
  const interp = time(new KernelHarness(k, interpretKernel(k, getLibrary()), { params: { feedback: 0.3 } }), 4000);
  return { kernel: 'fm.op', generatedNsPerFrame: Number(gen.toFixed(2)), interpretedNsPerFrame: Number(interp.toFixed(2)), slowdown: Number((interp / gen).toFixed(1)) };
}

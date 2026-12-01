/**
 * GraphProcessor — the real-time graph VM over the generated host kernels.
 *
 * It executes a compiled `Plan` block by block. Everything is allocated in `prepare()` (called by the
 * constructor); `process()` and the event methods allocate nothing, do not block and take bounded time,
 * so the class can run inside an AudioWorklet (no DOM, no node:) as well as in Node for offline renders.
 *
 * Audio is produced in quanta of `plan.quantum` frames (32 by default); note / CC / parameter events take
 * effect at the next quantum boundary.
 *
 * Custom kernels in the plan run through the IR interpreter (slower; the only code path here that is not
 * static generated code).
 */
import type { Plan, PlanGraphParam, PlanNode, PlanRef } from './compiler';
import { GENERATED_KERNELS } from './generated/kernels';
import { instanceSeed } from './instance';
import { interpretKernel } from './interp';
import { compileKernel } from './lang';
import { getLibrary } from './library';
import { EMPTY_SAMPLE, quantizeSample, SAMPLE_SLOTS, type KernelFn, type SampleRes } from './runtime';

const OP_CTL = 1, OP_MIX = 2, OP_RUN = 3;
/** A released voice is freed after this many seconds below SILENCE. */
const RELEASE_SILENCE_SECONDS = 0.02;
const SILENCE = 3e-5;
const NOTE_STACK = 16;
/** Routing arithmetic is rounded to float32 at every step, exactly like the emitted C. */
const fr = Math.fround;

/** A scope tap: the recent history of one audio buffer of the running graph (for oscilloscopes / meters). */
export interface Tap {
  /** Tap id: the util.tap node's name (or id), or the id given in `CompileOptions.taps`. */
  id: string;
  /** Ring buffer of the most recent samples. */
  buffer: Float32Array;
  /** Next write position in `buffer`. */
  writeIndex: number;
  /** Peak of the most recent process() call. */
  peak: number;
}

/** Output level meter of a GraphProcessor (linear full-scale values; updated by process()). */
export interface Meter {
  peakL: number; peakR: number; rmsL: number; rmsR: number;
  /** Samples beyond full scale (|x| > 1) since the last resetMeter(). */
  clipped: number;
}

interface ParamRef { node: number; param: number }

/**
 * Executes a compiled `Plan` in real time: built-in nodes through the generated host kernels, custom
 * kernels through the interpreter. Handles voice allocation (poly / mono / legato, stealing), note / CC /
 * pitch-bend / sustain events, parameter changes, sample slots, taps and output metering.
 * Throws on construction for an unsupported plan version, a built-in type without a generated kernel, or
 * a custom kernel missing from `plan.customKernels`. `opts.tapSize` sets the tap ring-buffer length.
 */
export class GraphProcessor {
  readonly sampleRate: number;
  readonly quantum: number;
  readonly voices: number;
  readonly meter: Meter = { peakL: 0, peakR: 0, rmsL: 0, rmsR: 0, clipped: 0 };
  /** True when at least one node runs through the IR interpreter. */
  readonly interpreted: boolean;

  private F!: Float32Array;
  private I!: Int32Array;
  private C!: Float32Array;
  private A!: Float32Array;
  private P!: Int32Array;
  private R: SampleRes[] = new Array(SAMPLE_SLOTS).fill(EMPTY_SAMPLE);
  private base!: Float32Array;
  private consts!: Float32Array;
  private fns: KernelFn[];
  private nodeVoice!: Uint8Array;
  private nodeF!: Int32Array; private nodeI!: Int32Array; private nodeC!: Int32Array; private nodeP!: Int32Array;
  private initF!: Float32Array[]; private initI!: Int32Array[]; private seedMask!: Uint8Array[];
  /** Per segment: program, accumulator clears and voice sums. */
  private segScope!: Uint8Array;
  private segProg!: Int32Array[];
  private segClearBufs!: Int32Array[]; private segClearSlots!: Int32Array[];
  private segSumAudio!: Int32Array[]; private segSumCtl!: Int32Array[];
  // voice state
  private vActive!: Uint8Array; private vGate!: Uint8Array; private vHeld!: Uint8Array;
  private vNote!: Int16Array; private vAge!: Float64Array; private vSilent!: Int32Array;
  private vPeak!: Float32Array; private vLevel!: Float32Array;
  private age = 0;
  private sustain = false;
  private stack = new Int16Array(NOTE_STACK);
  private stackVel = new Float32Array(NOTE_STACK);
  private stackLen = 0;
  private releaseQuanta = 1;
  private hasVoiceAudio = false;
  // host-fed fields
  private noteNodes: { fo: number; note: number; gate: number; vel: number; trig: number; bend: number }[] = [];
  private trigNodes: { fo: number; note: number; trig: number; gate: number; vel: number }[] = [];
  private ccNodes: { fo: number; cc: number; value: number }[] = [];
  private paramIndex = new Map<string, ParamRef | PlanGraphParam>();
  private graphParamValues = new Map<string, number>();
  private ccParams: PlanGraphParam[][] = [];
  private tapList: { tap: Tap; ref: PlanRef }[] = [];
  private tapMap = new Map<string, Tap>();
  private outL = 0; private outR = 0;
  private gF = 0; private gI = 0; private gC = 0; private gA = 0; private gP = 0;
  private vF = 0; private vI = 0; private vC = 0; private vA = 0; private vP = 0;
  private srF: number;

  constructor(readonly plan: Plan, private opts: { tapSize?: number } = {}) {
    if (plan.version !== 1) throw new Error(`Unsupported plan version ${plan.version}`);
    this.sampleRate = plan.sampleRate;
    this.srF = Math.fround(plan.sampleRate);
    this.quantum = plan.quantum;
    this.voices = plan.voices;
    // Built-in nodes need nothing but their generated function: the plan carries state layout, parameter
    // ranges and host-field indices. Only custom kernels are parsed here (and then interpreted).
    const interp = new Map<string, KernelFn>();
    this.fns = plan.nodes.map((n) => {
      if (!n.custom) {
        const fn = GENERATED_KERNELS[n.type];
        if (!fn) throw new Error(`No generated kernel for "${n.type}"; regenerate src/generated/kernels.ts`);
        return fn;
      }
      let fn = interp.get(n.type);
      if (!fn) {
        const def = plan.customKernels[n.type];
        if (!def) throw new Error(`Plan is missing the definition of custom kernel "${n.type}"`);
        const lib = getLibrary();
        fn = interpretKernel(compileKernel(def, lib), lib);
        interp.set(n.type, fn);
      }
      return fn;
    });
    this.interpreted = interp.size > 0;
    this.prepare();
  }

  /** Allocate and initialise all memory. After this, process() never allocates. */
  prepare(): void {
    const plan = this.plan, Q = this.quantum, V = this.voices;
    const g = plan.global, v = plan.voice;
    this.gF = g.f; this.gI = g.i; this.gC = g.c; this.gA = g.a * Q; this.gP = g.p;
    this.vF = v.f; this.vI = v.i; this.vC = v.c; this.vA = v.a * Q; this.vP = v.p;
    this.F = new Float32Array(Math.max(1, g.f + V * v.f));
    this.I = new Int32Array(Math.max(1, g.i + V * v.i));
    this.C = new Float32Array(Math.max(1, g.c + V * v.c));
    this.A = new Float32Array(Math.max(1, (g.a + V * v.a) * Q));
    this.P = new Int32Array(Math.max(1, g.p + V * v.p));
    this.base = new Float32Array(Math.max(1, plan.paramCount));
    const N = plan.nodes.length;
    this.nodeVoice = new Uint8Array(N);
    this.nodeF = new Int32Array(N); this.nodeI = new Int32Array(N); this.nodeC = new Int32Array(N); this.nodeP = new Int32Array(N);
    this.initF = []; this.initI = []; this.seedMask = [];
    this.noteNodes = []; this.trigNodes = []; this.ccNodes = [];
    this.paramIndex.clear();
    plan.nodes.forEach((n, i) => {
      this.nodeVoice[i] = n.scope === 'voice' ? 1 : 0;
      this.nodeF[i] = n.fOff; this.nodeI[i] = n.iOff; this.nodeC[i] = n.cOff; this.nodeP[i] = n.pOff;
      this.initF.push(Float32Array.from(n.init.f));
      this.initI.push(Int32Array.from(n.init.i));
      this.seedMask.push(Uint8Array.from(n.init.seed));
      n.params.forEach((value, p) => {
        this.base[n.paramBase + p] = value;
        this.paramIndex.set(`${n.id}.${n.paramMeta[p]!.id}`, { node: i, param: p });
      });
      // port tables
      for (let inst = 0; inst < (n.scope === 'voice' ? V : 1); inst++) {
        const po = n.pOff + (n.scope === 'voice' ? this.gP + inst * this.vP : 0);
        n.ports.forEach((ref, port) => { this.P[po + port] = ref.off * Q + (ref.voice ? this.gA + inst * this.vA : 0); });
      }
      const field = (id: string): number => n.host[id] ?? -1;
      const pv = (id: string): number => n.params[n.paramMeta.findIndex((p) => p.id === id)]!;
      if (n.type === 'midi.note') this.noteNodes.push({ fo: n.fOff, note: field('note'), gate: field('gateS'), vel: field('velS'), trig: field('trigS'), bend: field('bend') });
      else if (n.type === 'midi.trig') this.trigNodes.push({ fo: n.fOff, note: pv('note'), trig: field('trigS'), gate: field('gateS'), vel: field('velS') });
      else if (n.type === 'midi.cc') this.ccNodes.push({ fo: n.fOff, cc: pv('cc'), value: field('value') });
    });

    // programs
    const consts: number[] = [];
    const K = (x: number): number => { consts.push(x); return consts.length - 1; };
    this.segScope = Uint8Array.from(plan.segments, (s) => (s.scope === 'voice' ? 1 : 0));
    this.segProg = []; this.segClearBufs = []; this.segClearSlots = []; this.segSumAudio = []; this.segSumCtl = [];
    this.hasVoiceAudio = false;
    for (const seg of plan.segments) {
      const prog: number[] = [];
      for (const op of seg.ops) {
        if (op.op === 'run') prog.push(OP_RUN, op.node);
        else if (op.op === 'ctl') {
          const k = K(op.min); K(op.max);
          prog.push(OP_CTL, op.dst.off, op.dst.voice ? 1 : 0, op.base, op.clamp ? 1 : 0, k, op.terms.length);
          for (const t of op.terms) prog.push(t.src.off, t.src.voice ? 1 : 0, K(t.amount));
        } else {
          prog.push(OP_MIX, op.dst.off * Q, op.dst.voice ? 1 : 0, op.accumulate ? 1 : 0, op.terms.length);
          for (const t of op.terms) prog.push(t.src.off * Q, t.src.voice ? 1 : 0, K(t.gain));
        }
      }
      this.segProg.push(Int32Array.from(prog));
      this.segClearBufs.push(Int32Array.from(seg.clearBufs, (b) => b * Q));
      this.segClearSlots.push(Int32Array.from(seg.clearSlots));
      this.segSumAudio.push(Int32Array.from(seg.sumAudio.flatMap((s) => [s.dst * Q, s.src * Q, K(s.gain)])));
      this.segSumCtl.push(Int32Array.from(seg.sumCtl.flatMap((s) => [s.dst, s.src, K(s.amount)])));
      if (seg.sumAudio.length) this.hasVoiceAudio = true;
    }
    this.consts = Float32Array.from(consts);
    this.outL = plan.out.l * Q; this.outR = plan.out.r * Q;

    // voices
    this.vActive = new Uint8Array(Math.max(1, V)); this.vGate = new Uint8Array(Math.max(1, V)); this.vHeld = new Uint8Array(Math.max(1, V));
    this.vNote = new Int16Array(Math.max(1, V)).fill(-1); this.vAge = new Float64Array(Math.max(1, V)); this.vSilent = new Int32Array(Math.max(1, V));
    this.vPeak = new Float32Array(Math.max(1, V)); this.vLevel = new Float32Array(Math.max(1, V));
    this.releaseQuanta = Math.max(2, Math.ceil((RELEASE_SILENCE_SECONDS * this.sampleRate) / Q));

    // graph parameters and CC map
    this.ccParams = Array.from({ length: 128 }, () => []);
    this.graphParamValues.clear();
    for (const gp of plan.graphParams) {
      this.paramIndex.set(gp.id, gp);
      this.graphParamValues.set(gp.id, gp.default);
      if (gp.cc !== undefined) this.ccParams[gp.cc]!.push(gp);
    }
    // taps
    this.tapList = []; this.tapMap.clear();
    const size = this.opts.tapSize ?? 2048;
    for (const t of plan.taps) {
      const tap: Tap = { id: t.id, buffer: new Float32Array(size), writeIndex: 0, peak: 0 };
      this.tapList.push({ tap, ref: t.buf });
      this.tapMap.set(t.id, tap);
    }
    this.reset();
  }

  /** Silence everything and return all state to its initial values (parameters keep their current values). */
  reset(): void {
    this.F.fill(0); this.I.fill(0); this.C.fill(0); this.A.fill(0);
    const plan = this.plan;
    for (let i = 0; i < plan.nodes.length; i++) {
      const n = plan.nodes[i]!;
      const count = n.scope === 'voice' ? this.voices : 1;
      for (let inst = 0; inst < count; inst++) {
        this.initNode(i, inst);
        const co = n.cOff + (n.scope === 'voice' ? this.gC + inst * this.vC : 0);
        for (const c of n.constants) this.C[co + c.slot] = c.value;
        for (let p = 0; p < n.params.length; p++) this.C[co + p] = this.base[n.paramBase + p]!;
      }
    }
    this.vActive.fill(0); this.vGate.fill(0); this.vHeld.fill(0); this.vNote.fill(-1); this.vSilent.fill(0); this.vPeak.fill(0); this.vLevel.fill(0);
    this.stackLen = 0; this.sustain = false; this.age = 0;
    this.resetMeter();
    for (const t of this.tapList) { t.tap.buffer.fill(0); t.tap.writeIndex = 0; t.tap.peak = 0; }
  }

  /** Zero the output meter (peaks, RMS and the clip count). */
  resetMeter(): void {
    const m = this.meter;
    m.peakL = 0; m.peakR = 0; m.rmsL = 0; m.rmsR = 0; m.clipped = 0;
  }

  private initNode(i: number, inst: number): void {
    const n = this.plan.nodes[i]!, voice = this.nodeVoice[i] === 1;
    const fBase = voice ? this.gF + inst * this.vF : 0;
    const fo = n.fOff + fBase, io = n.iOff + (voice ? this.gI + inst * this.vI : 0);
    const initF = this.initF[i]!, initI = this.initI[i]!, mask = this.seedMask[i]!;
    for (let k = 0; k < initF.length; k++) this.F[fo + k] = initF[k]!;
    for (let k = 0; k < initI.length; k++) this.I[io + k] = mask[k] ? instanceSeed(i, inst) : initI[k]!;
    let at = io + initI.length;
    for (let b = 0; b < n.bufs.length; b++) {
      const buf = n.bufs[b]!, off = buf.off + fBase;
      this.I[at++] = off;
      this.I[at++] = buf.frames;
      this.F.fill(0, off, off + buf.frames);
    }
  }

  private resetVoice(v: number): void {
    const nodes = this.plan.nodes;
    for (let i = 0; i < nodes.length; i++) if (this.nodeVoice[i] === 1) this.initNode(i, v);
    const a = this.gA + v * this.vA;
    this.A.fill(0, a, a + this.vA);
  }

  /**
   * Run the graph muted with every voice playing, then reset. V8 compiles a function to fast, allocation-
   * free machine code only after it has run for a while; until then its baseline tiers box floating-point
   * temporaries. Warming up before real-time use moves that phase off the audible path. Call it where a
   * pause is acceptable (offline, at load time); in a worklet use ProcessorHost.swap(next, { warmQuanta }),
   * which spreads the work over several blocks.
   */
  warmUp(quanta = 384): void {
    this.beginWarmUp();
    this.warmStep(quanta);
    this.reset();
  }
  /** Start a muted warm-up: reset, then hold a note on every voice and trigger every drum note (finish with warmStep + reset). */
  beginWarmUp(): void {
    this.reset();
    for (let v = 0; v < this.voices; v++) this.noteOn(36 + ((v * 5) % 60), 100);
    for (let k = 0; k < this.trigNodes.length; k++) this.noteOn(this.trigNodes[k]!.note, 100);
  }
  /** Render `quanta` control blocks without producing output (see warmUp). */
  warmStep(quanta: number): void {
    for (let q = 0; q < quanta; q++) this.runQuantum(this.quantum);
  }

  // ---- audio ------------------------------------------------------------------------------------

  /** Render `frames` frames into outL/outR (replacing their contents). No allocation. */
  process(outL: Float32Array, outR: Float32Array, frames: number): void {
    const Q = this.quantum, A = this.A, l = this.outL, r = this.outR, m = this.meter;
    let done = 0, peakL = 0, peakR = 0, sumL = 0, sumR = 0, clipped = 0;
    while (done < frames) {
      const n = frames - done < Q ? frames - done : Q;
      this.runQuantum(n);
      for (let i = 0; i < n; i++) {
        const x = A[l + i]!, y = A[r + i]!;
        outL[done + i] = x; outR[done + i] = y;
        const ax = x < 0 ? -x : x, ay = y < 0 ? -y : y;
        if (ax > peakL) peakL = ax;
        if (ay > peakR) peakR = ay;
        if (ax > 1) clipped++;
        if (ay > 1) clipped++;
        sumL += x * x; sumR += y * y;
      }
      const taps = this.tapList;
      for (let t = 0; t < taps.length; t++) {
        const tap = taps[t]!.tap, ref = taps[t]!.ref, buf = tap.buffer, len = buf.length;
        const src = ref.off * Q + (ref.voice ? this.gA : 0);
        let w = tap.writeIndex, pk = 0;
        for (let i = 0; i < n; i++) {
          const x = A[src + i]!;
          buf[w] = x;
          if (++w >= len) w = 0;
          const ax = x < 0 ? -x : x;
          if (ax > pk) pk = ax;
        }
        tap.writeIndex = w;
        if (done === 0 || pk > tap.peak) tap.peak = pk;
      }
      done += n;
    }
    m.peakL = peakL; m.peakR = peakR; m.clipped += clipped;
    if (frames > 0) { m.rmsL = Math.sqrt(sumL / frames); m.rmsR = Math.sqrt(sumR / frames); }
  }

  private runQuantum(n: number): void {
    const V = this.voices, active = this.vActive, A = this.A, C = this.C, consts = this.consts;
    const peak = this.vPeak;
    for (let v = 0; v < V; v++) peak[v] = 0;
    const segs = this.segProg.length;
    for (let s = 0; s < segs; s++) {
      const prog = this.segProg[s]!;
      if (this.segScope[s] === 0) { this.runOps(prog, 0, n); continue; }
      const clearBufs = this.segClearBufs[s]!, clearSlots = this.segClearSlots[s]!;
      for (let k = 0; k < clearBufs.length; k++) { const at = clearBufs[k]!; for (let i = 0; i < n; i++) A[at + i] = 0; }
      for (let k = 0; k < clearSlots.length; k++) C[clearSlots[k]!] = 0;
      const sumAudio = this.segSumAudio[s]!, sumCtl = this.segSumCtl[s]!;
      for (let v = 0; v < V; v++) {
        if (active[v] === 0) continue;
        this.runOps(prog, v, n);
        const aBase = this.gA + v * this.vA, cBase = this.gC + v * this.vC;
        let pk = peak[v]!;
        for (let k = 0; k < sumAudio.length; k += 3) {
          const dst = sumAudio[k]!, src = sumAudio[k + 1]! + aBase, gain = consts[sumAudio[k + 2]!]!;
          for (let i = 0; i < n; i++) {
            const x = A[src + i]!;
            A[dst + i] = A[dst + i]! + fr(x * gain);
            const ax = x < 0 ? -x : x;
            if (ax > pk) pk = ax;
          }
        }
        peak[v] = pk;
        for (let k = 0; k < sumCtl.length; k += 3) C[sumCtl[k]!] = C[sumCtl[k]!]! + fr(C[sumCtl[k + 1]! + cBase]! * consts[sumCtl[k + 2]!]!);
      }
    }
    // free released voices once they have been silent for a while
    const gate = this.vGate, silent = this.vSilent, limit = this.releaseQuanta, hasAudio = this.hasVoiceAudio;
    for (let v = 0; v < V; v++) {
      if (active[v] === 0) continue;
      this.vLevel[v] = peak[v]!;
      if (gate[v] === 1) { silent[v] = 0; continue; }
      if (hasAudio && peak[v]! > SILENCE) silent[v] = 0;
      else if (++silent[v]! >= limit) { active[v] = 0; this.vNote[v] = -1; }
    }
  }

  private runOps(prog: Int32Array, v: number, n: number): void {
    const C = this.C, A = this.A, consts = this.consts, base = this.base;
    const cBase = this.gC + v * this.vC, aBase = this.gA + v * this.vA;
    const len = prog.length;
    let pc = 0;
    while (pc < len) {
      const op = prog[pc]!;
      if (op === OP_RUN) {
        const i = prog[pc + 1]!;
        pc += 2;
        if (this.nodeVoice[i] === 1) {
          this.fns[i]!(this.F, this.I, this.nodeF[i]! + this.gF + v * this.vF, this.nodeI[i]! + this.gI + v * this.vI, C, this.nodeC[i]! + cBase,
            A, this.P, this.nodeP[i]! + this.gP + v * this.vP, n, this.srF, this.R);
        } else {
          this.fns[i]!(this.F, this.I, this.nodeF[i]!, this.nodeI[i]!, C, this.nodeC[i]!, A, this.P, this.nodeP[i]!, n, this.srF, this.R);
        }
      } else if (op === OP_CTL) {
        const dst = prog[pc + 1]! + (prog[pc + 2] === 1 ? cBase : 0), bi = prog[pc + 3]!, clamp = prog[pc + 4]!, k = prog[pc + 5]!, terms = prog[pc + 6]!;
        pc += 7;
        let x = bi >= 0 ? base[bi]! : 0;
        for (let t = 0; t < terms; t++, pc += 3) x = fr(x + fr(C[prog[pc]! + (prog[pc + 1] === 1 ? cBase : 0)]! * consts[prog[pc + 2]!]!));
        if (clamp === 1) {
          const lo = consts[k]!, hi = consts[k + 1]!;
          x = x > lo ? x : lo; // also maps NaN to the minimum
          if (x > hi) x = hi;
        }
        C[dst] = x;
      } else {
        const dst = prog[pc + 1]! + (prog[pc + 2] === 1 ? aBase : 0), acc = prog[pc + 3]!, terms = prog[pc + 4]!;
        pc += 5;
        for (let t = 0; t < terms; t++, pc += 3) {
          const src = prog[pc]! + (prog[pc + 1] === 1 ? aBase : 0), gain = consts[prog[pc + 2]!]!;
          if (t === 0 && acc === 0) for (let i = 0; i < n; i++) A[dst + i] = A[src + i]! * gain;
          else for (let i = 0; i < n; i++) A[dst + i] = A[dst + i]! + fr(A[src + i]! * gain);
        }
      }
    }
  }

  // ---- events -----------------------------------------------------------------------------------

  /** MIDI note on (velocity 1..127; 0 is a note off). */
  noteOn(note: number, velocity = 100): void {
    if (velocity <= 0) { this.noteOff(note); return; }
    const vel = Math.fround((velocity > 127 ? 127 : velocity) / 127);
    for (let k = 0; k < this.trigNodes.length; k++) {
      const t = this.trigNodes[k]!;
      if (t.note !== note) continue;
      this.F[t.fo + t.trig] = vel; this.F[t.fo + t.gate] = 1; this.F[t.fo + t.vel] = vel;
    }
    const V = this.voices;
    if (V === 0) return;
    if (this.plan.mode !== 'poly') {
      const had = this.stackLen > 0;
      this.stackRemove(note);
      if (this.stackLen === NOTE_STACK) this.stackShift();
      this.stack[this.stackLen] = note; this.stackVel[this.stackLen] = vel; this.stackLen++;
      if (this.vActive[0] === 0) this.resetVoice(0);
      this.startVoice(0, note, vel, !(this.plan.mode === 'legato' && had && this.vGate[0] === 1));
      return;
    }
    let v = -1;
    for (let i = 0; i < V; i++) if (this.vActive[i] === 1 && this.vNote[i] === note && this.vGate[i] === 1) { v = i; break; }
    if (v < 0) {
      for (let i = 0; i < V; i++) if (this.vActive[i] === 0) { v = i; break; }
      if (v >= 0) this.resetVoice(v);
    }
    if (v < 0) {
      if (this.plan.steal === 'none') return;
      v = this.pickVictim();
    }
    this.startVoice(v, note, vel, true);
  }

  /** Voice to steal: released voices first; among candidates the oldest, or the quietest. */
  private pickVictim(): number {
    const V = this.voices, quiet = this.plan.steal === 'quietest';
    let best = -1, bestKey = Infinity, bestReleased = false;
    for (let i = 0; i < V; i++) {
      const released = this.vGate[i] === 0;
      const key = quiet ? this.vLevel[i]! : this.vAge[i]!;
      if (best < 0 || (released && !bestReleased) || (released === bestReleased && key < bestKey)) { best = i; bestKey = key; bestReleased = released; }
    }
    return best;
  }

  private startVoice(v: number, note: number, vel: number, trigger: boolean): void {
    this.vActive[v] = 1; this.vGate[v] = 1; this.vHeld[v] = 0; this.vNote[v] = note; this.vSilent[v] = 0;
    this.vAge[v] = ++this.age;
    const fBase = this.gF + v * this.vF;
    for (let k = 0; k < this.noteNodes.length; k++) {
      const nn = this.noteNodes[k]!, fo = nn.fo + fBase;
      this.F[fo + nn.note] = note; this.F[fo + nn.gate] = 1; this.F[fo + nn.vel] = vel;
      if (trigger) this.F[fo + nn.trig] = vel;
    }
  }

  private releaseVoice(v: number): void {
    this.vGate[v] = 0; this.vHeld[v] = 0;
    const fBase = this.gF + v * this.vF;
    for (let k = 0; k < this.noteNodes.length; k++) { const nn = this.noteNodes[k]!; this.F[nn.fo + fBase + nn.gate] = 0; }
  }

  private stackRemove(note: number): void {
    for (let i = 0; i < this.stackLen; i++) {
      if (this.stack[i] !== note) continue;
      for (let j = i; j < this.stackLen - 1; j++) { this.stack[j] = this.stack[j + 1]!; this.stackVel[j] = this.stackVel[j + 1]!; }
      this.stackLen--;
      return;
    }
  }
  private stackShift(): void {
    for (let j = 0; j < this.stackLen - 1; j++) { this.stack[j] = this.stack[j + 1]!; this.stackVel[j] = this.stackVel[j + 1]!; }
    this.stackLen--;
  }

  noteOff(note: number): void {
    for (let k = 0; k < this.trigNodes.length; k++) { const t = this.trigNodes[k]!; if (t.note === note) this.F[t.fo + t.gate] = 0; }
    const V = this.voices;
    if (V === 0) return;
    if (this.plan.mode !== 'poly') {
      const wasTop = this.stackLen > 0 && this.stack[this.stackLen - 1] === note;
      this.stackRemove(note);
      if (this.stackLen === 0) {
        if (this.vGate[0] === 1) { if (this.sustain) this.vHeld[0] = 1; else this.releaseVoice(0); }
      } else if (wasTop && this.vActive[0] === 1) {
        // fall back to the previously held note; mono re-triggers, legato glides
        this.startVoice(0, this.stack[this.stackLen - 1]!, this.stackVel[this.stackLen - 1]!, this.plan.mode === 'mono');
      }
      return;
    }
    for (let v = 0; v < V; v++) {
      if (this.vActive[v] === 0 || this.vNote[v] !== note || this.vGate[v] === 0) continue;
      if (this.sustain) this.vHeld[v] = 1; else this.releaseVoice(v);
    }
  }

  /** MIDI control change (value 0..127). CC 64 = sustain, 120/123 = all notes off; others drive midi.cc nodes and mapped graph parameters. */
  cc(controller: number, value: number): void {
    const x = (value < 0 ? 0 : value > 127 ? 127 : value) | 0;
    if (controller === 64) {
      this.sustain = x >= 64;
      if (!this.sustain) for (let v = 0; v < this.voices; v++) if (this.vHeld[v] === 1) this.releaseVoice(v);
    } else if (controller === 120 || controller === 123) {
      this.allNotesOff();
    }
    const norm = Math.fround(x / 127);
    for (let k = 0; k < this.ccNodes.length; k++) { const c = this.ccNodes[k]!; if (c.cc === controller) this.F[c.fo + c.value] = norm; }
    const mapped = this.ccParams[controller & 127]!;
    for (let k = 0; k < mapped.length; k++) {
      const gp = mapped[k]!;
      if (gp.ccTable) this.setGraphParam(gp, gp.ccTable[x]!);
    }
  }

  /** Pitch bend, -1..1 (scaled by each midi.note node's bend range). */
  pitchBend(value: number): void {
    const x = Math.fround(value < -1 ? -1 : value > 1 ? 1 : value);
    for (let v = 0; v < this.voices; v++) {
      const fBase = this.gF + v * this.vF;
      for (let k = 0; k < this.noteNodes.length; k++) { const nn = this.noteNodes[k]!; this.F[nn.fo + fBase + nn.bend] = x; }
    }
  }

  /** Release every sounding note (envelopes run their release). */
  allNotesOff(): void {
    this.stackLen = 0; this.sustain = false;
    for (let v = 0; v < this.voices; v++) if (this.vActive[v] === 1 && this.vGate[v] === 1) this.releaseVoice(v);
    for (let k = 0; k < this.trigNodes.length; k++) { const t = this.trigNodes[k]!; this.F[t.fo + t.gate] = 0; }
  }

  // ---- parameters ---------------------------------------------------------------------------------

  /** Set a graph parameter ("cutoff") or a node parameter ("filter1.cutoff"). Returns false when unknown or static. */
  setParam(id: string, value: number): boolean {
    const ref = this.paramIndex.get(id);
    if (ref === undefined || !Number.isFinite(value)) return false;
    if ('targets' in ref) { this.setGraphParam(ref, value); return true; }
    return this.setNodeParam(ref.node, ref.param, value);
  }

  /** Current value of a graph parameter ("cutoff") or node parameter ("filter1.cutoff"); undefined when unknown. */
  getParam(id: string): number | undefined {
    const ref = this.paramIndex.get(id);
    if (ref === undefined) return undefined;
    if ('targets' in ref) return this.graphParamValues.get(ref.id);
    return this.base[this.plan.nodes[ref.node]!.paramBase + ref.param];
  }

  private setGraphParam(gp: PlanGraphParam, value: number): void {
    const x = value < gp.min ? gp.min : value > gp.max ? gp.max : value;
    this.graphParamValues.set(gp.id, x);
    for (let t = 0; t < gp.targets.length; t++) this.setNodeParam(gp.targets[t]!.node, gp.targets[t]!.param, x);
  }

  private setNodeParam(i: number, p: number, value: number): boolean {
    const n: PlanNode = this.plan.nodes[i]!, def = n.paramMeta[p]!;
    if (def.fixed) return false;
    let x = value < def.min ? def.min : value > def.max ? def.max : value;
    if (def.integer) x = Math.round(x);
    this.base[n.paramBase + p] = x;
    if (!n.modulated[p]) {
      if (n.scope === 'voice') for (let v = 0; v < this.voices; v++) this.C[n.cOff + p + this.gC + v * this.vC] = x;
      else this.C[n.cOff + p] = x;
    }
    return true;
  }

  /** Apply preset values (graph parameter ids and/or "node.param" keys). Returns how many were applied. */
  loadPreset(values: Record<string, number>): number {
    let applied = 0;
    for (const id in values) if (this.setParam(id, values[id]!)) applied++;
    return applied;
  }

  /** Bind sample data to a slot (quantised to 16 bits, as on the target). Pass null to clear. Allocates: call outside process(). */
  setSample(slot: number, data: ArrayLike<number> | null, rate = 44100): void {
    if (slot < 0 || slot >= SAMPLE_SLOTS) throw new Error(`Sample slot ${slot} is outside 0..${SAMPLE_SLOTS - 1}`);
    this.R[slot] = data ? quantizeSample(data, rate) : EMPTY_SAMPLE;
  }

  // ---- introspection ------------------------------------------------------------------------------

  /** The tap with this id (live object, updated in place by process()). */
  getTap(id: string): Tap | undefined { return this.tapMap.get(id); }
  /** Ids of all taps. */
  get taps(): string[] { return this.tapList.map((t) => t.tap.id); }
  /** Number of voices currently sounding (including released voices still decaying). */
  get activeVoices(): number {
    let n = 0;
    for (let v = 0; v < this.voices; v++) n += this.vActive[v]!;
    return n;
  }
  /** Note played by each voice (-1 = free), for tests and voice displays. */
  voiceNotes(): number[] {
    return Array.from({ length: this.voices }, (_, v) => (this.vActive[v] ? this.vNote[v]! : -1));
  }
  /** Total bytes of typed-array memory held (host side). */
  get memoryBytes(): number {
    return this.F.byteLength + this.I.byteLength + this.C.byteLength + this.A.byteLength + this.P.byteLength + this.base.byteLength;
  }
}

/**
 * Glitch-free hot swap. Build the next GraphProcessor off the audio thread (compile + construct), hand it
 * to `swap()`, and the host switches at the next block boundary with a one-block crossfade. Held notes are
 * replayed into the new processor so sustained notes survive an edit.
 */
export class ProcessorHost {
  /** The processor currently producing audio (null = silence). */
  current: GraphProcessor | null = null;
  private pending: GraphProcessor | null = null;
  private scratchL: Float32Array;
  private scratchR: Float32Array;
  private held = new Uint8Array(128);
  private warmLeft = 0;
  /** Number of completed swaps. */
  swaps = 0;

  constructor(readonly maxBlock = 1024) {
    this.scratchL = new Float32Array(maxBlock);
    this.scratchR = new Float32Array(maxBlock);
  }

  /**
   * Queue `next` (control thread). Replaces an earlier queued processor that has not been picked up yet.
   * With `warmQuanta`, the new processor is first run muted for that many control blocks, a few per
   * process() call, so its kernels are optimised before it becomes audible (see GraphProcessor.warmUp).
   */
  swap(next: GraphProcessor | null, opts: { warmQuanta?: number } = {}): void {
    if (next === null) { this.current = null; this.pending = null; this.warmLeft = 0; return; }
    this.warmLeft = Math.max(0, Math.floor(opts.warmQuanta ?? 0));
    if (this.warmLeft > 0) next.beginWarmUp();
    else this.replayHeld(next);
    this.pending = next;
  }
  private replayHeld(next: GraphProcessor): void {
    for (let n = 0; n < 128; n++) if (this.held[n]! > 0) next.noteOn(n, this.held[n]!);
  }
  /** True while a queued processor is still warming up or waiting for the next block. */
  get swapping(): boolean { return this.pending !== null; }

  /**
   * Render `frames` into outL/outR from the current processor (silence when none). While a queued processor
   * warms up (≤ 4 quanta per call) the current one keeps playing; then the queued one takes over with a
   * linear crossfade over the first min(frames, maxBlock) frames. `frames` must not exceed `maxBlock`.
   */
  process(outL: Float32Array, outR: Float32Array, frames: number): void {
    if (this.pending !== null && this.warmLeft > 0) {
      // warm the queued processor a little per block; keep playing the current one meanwhile
      const step = this.warmLeft < 4 ? this.warmLeft : 4;
      this.pending.warmStep(step);
      this.warmLeft -= step;
      if (this.warmLeft === 0) { this.pending.reset(); this.replayHeld(this.pending); }
      else {
        if (this.current) this.current.process(outL, outR, frames);
        else { outL.fill(0, 0, frames); outR.fill(0, 0, frames); }
        return;
      }
    }
    const next = this.pending;
    if (next === null) {
      if (this.current) this.current.process(outL, outR, frames);
      else { outL.fill(0, 0, frames); outR.fill(0, 0, frames); }
      return;
    }
    this.pending = null;
    const prev = this.current;
    this.current = next;
    this.swaps++;
    if (!prev) { next.process(outL, outR, frames); return; }
    // crossfade over the first chunk (at most maxBlock frames); the rest comes from the new processor only
    const fade = frames < this.maxBlock ? frames : this.maxBlock;
    prev.process(this.scratchL, this.scratchR, fade);
    next.process(outL, outR, frames);
    for (let i = 0; i < fade; i++) {
      const t = (i + 1) / fade;
      outL[i] = this.scratchL[i]! * (1 - t) + outL[i]! * t;
      outR[i] = this.scratchR[i]! * (1 - t) + outR[i]! * t;
    }
  }

  /** The queued processor, unless it is still warming up (then it must not receive performance events). */
  private get live(): GraphProcessor | null { return this.warmLeft > 0 ? null : this.pending; }

  /** Note events go to the current and the (warmed) queued processor; held notes are remembered for replay after a swap. */
  noteOn(note: number, velocity = 100): void {
    if (note >= 0 && note < 128) this.held[note] = velocity > 0 ? (velocity > 127 ? 127 : velocity) : 0;
    this.current?.noteOn(note, velocity);
    this.live?.noteOn(note, velocity);
  }
  noteOff(note: number): void {
    if (note >= 0 && note < 128) this.held[note] = 0;
    this.current?.noteOff(note);
    this.live?.noteOff(note);
  }
  cc(controller: number, value: number): void { this.current?.cc(controller, value); this.live?.cc(controller, value); }
  pitchBend(value: number): void { this.current?.pitchBend(value); this.live?.pitchBend(value); }
  setParam(id: string, value: number): boolean {
    const a = this.current?.setParam(id, value) ?? false;
    const b = this.pending?.setParam(id, value) ?? false;
    return a || b;
  }
  loadPreset(values: Record<string, number>): void { this.current?.loadPreset(values); this.pending?.loadPreset(values); }
  allNotesOff(): void {
    this.held.fill(0);
    this.current?.allNotesOff();
    this.live?.allNotesOff();
  }
}

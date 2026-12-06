// engine.js – (9.11.2026) the firmware in a Worker of its own: events, sound and drawing in one flow (the order a firmware
// expects – Protokoll 3), the sound computed a little ahead into a ring that the audio thread only plays (worklet.js
// VibeRing). Before, everything ran in the audio thread, and a draw longer than a block (VIBE DJ: 3-4 ms, a block is
// 2.7 ms) cost a block: the sound stuttered (Sven 7.11. / 9.11.). Now a draw only eats into the ring.
//
// worklet.js runs here unchanged: this file gives it what the audio thread would (sampleRate, currentFrame, currentTime,
// AudioWorkletProcessor with a port, registerProcessor) and calls its process() block by block.
// How far ahead: as little as the firmware allows – the longest thing it did lately (a draw, a stage, an event) plus a
// margin, rounded up to whole blocks, at least 2 blocks (5.3 ms at 48 kHz), at most 4096 frames. It shrinks again slowly.
// host.js tells the firmware the ring's length as part of its output latency (Protokoll 5), so "heard" stays right.

const BLOCK = 128;
let H, N, L, R, I1, I2, port, proc = null, sr = 48000, produced = 0, ctx0 = null, inR = null, target = 2 * BLOCK, longest = 0, longestAt = 0, latencyIn = 0;
const waitAsync = typeof Atomics.waitAsync === 'function';
let bigAt = 0;                                      // (retarget: when a pause near the longest last came)

Object.defineProperty(globalThis, 'sampleRate', { get: () => sr });
Object.defineProperty(globalThis, 'currentFrame', { get: () => (ctx0 === null ? 0 : ctx0 + produced) });
Object.defineProperty(globalThis, 'currentTime', { get: () => (ctx0 === null ? 0 : ctx0 + produced) / sr });
globalThis.AudioWorkletProcessor = class { constructor() { this.port = port; } };
const classes = {};
globalThis.registerProcessor = (name, cls) => { classes[name] = cls; };

const outs = [[new Float32Array(BLOCK), new Float32Array(BLOCK)]];
const in1 = new Float32Array(BLOCK), in2 = new Float32Array(BLOCK);

function retarget() {                               // the ring's length from the longest pause lately
  const now = performance.now();
  // (15.11.2026, Sven: "es knistert") a firmware whose draw takes 20–60 ms again and again (ECHOFIELD, AISLING's landscape)
  // had the ring halve every 5 s and run short at its next long draw – a crackle every few seconds. Now the ring keeps
  // its length as long as pauses of that size keep coming (bigAt: the last one of at least 60 % of the longest) and gives
  // a quarter back only after two minutes without one; and a long pause gets more room than a short one (a draw of
  // 30 ms is followed by one of 45 sooner or later)
  if (now - bigAt > 120000) { longest *= 0.75; bigAt = now; }
  const ms = longest > 8 ? longest * 1.6 + 8 : longest * 1.25 + 3;
  const want = Math.ceil((ms / 1000) * sr / BLOCK) * BLOCK;
  const t = Math.max((waitAsync ? 2 : 4) * BLOCK, Math.min(8192, want));
  if (t !== target) { target = t; tellLatency(); }
}
function tellLatency() { if (handler && latencyIn) handler({ data: { t: 'latency', frames: latencyIn + target } }); }   // (the ring's length changed)

let topped = 0;                                    // (when the ring was last filled to `target`)
function produce() {                                // blocks into the ring until it holds `target` frames
  if (!proc) return;
  const now = performance.now();
  if (topped) { const gap = now - topped; if (gap > longest * 0.6) bigAt = now; if (gap > longest) { longest = gap; longestAt = now; retarget(); } }   // (the longest time the ring went unfilled: a draw, the scheduler, the garbage collector – that is what it must cover)
  try { fill(); } finally { topped = performance.now(); Atomics.store(H, 6, Math.round(longest * 10)); Atomics.store(H, 7, target); }
}
function fill() {
  for (;;) {
    const w = Atomics.load(H, 0), r = Atomics.load(H, 1);
    if (((w - r) | 0) >= target) return;
    if (ctx0 === null) ctx0 = Atomics.load(H, 2) + target;   // (frame 0 of the firmware plays about `target` from now)
    const iw = Atomics.load(H, 4), ch = Atomics.load(H, 5);
    if (inR === null) inR = (iw - target - BLOCK) | 0;   // (the input: one block per block, `target` + a block behind what came in)
    if (((iw - inR) | 0) >= BLOCK) { const ia = inR & (N - 1); for (let i = 0; i < BLOCK; i++) { const j = (ia + i) & (N - 1); in1[i] = I1[j]; in2[i] = I2[j]; } }
    else { in1.fill(0); in2.fill(0); }                // (the ring grew past it: a block of silence in, once)
    inR = (inR + BLOCK) | 0;
    const inputs = [ch >= 2 ? [in1, in2] : ch === 1 ? [in1] : []];
    proc.process(inputs, outs);
    const a = w & (N - 1);
    if (a + BLOCK <= N) { L.set(outs[0][0], a); R.set(outs[0][1], a); }
    else for (let i = 0; i < BLOCK; i++) { const j = (a + i) & (N - 1); L[j] = outs[0][0][i]; R[j] = outs[0][1][i]; }
    produced += BLOCK;
    Atomics.store(H, 0, (w + BLOCK) | 0);
  }
}

const slow = {}; self.engineSlow = slow;
let handler = null;                                 // the processor's own port handler (worklet.js sets it)
function deliver(d) {                               // one message to the processor, timed: its length sets the ring
  produce();                                        // (the ring full before it: a draw eats into a full ring)
  const t0 = performance.now();
  handler({ data: d });
  const dt = performance.now() - t0;
  if (dt > 8) slow[d && d.t] = Math.max(slow[d && d.t] || 0, Math.round(dt));   // (for ?engine debugging: what took long)
  produce();
}

async function pump() {
  let rep = performance.now();
  for (;;) {
    if (performance.now() - rep > 3000) { rep = performance.now(); if (Object.keys(slow).length) { port.postMessage({ t: 'log', text: 'engine slow: ' + JSON.stringify(slow) }); for (const k in slow) delete slow[k]; } }
    produce();
    retarget();
    const r = Atomics.load(H, 1);
    if (waitAsync) { const w = Atomics.waitAsync(H, 1, r, 50); if (w.async) await w.value; else await null; }
    else await new Promise((res) => setTimeout(res, 1));
  }
}

self.onmessage = async (m) => {
  const d = m.data; if (d.t !== 'start') return;
  sr = d.sampleRate; N = d.n; port = d.port;
  if (d.pause0 > 0) { longest = Math.min(100, d.pause0); bigAt = performance.now(); retarget(); }   // (what this firmware needed last time: no crackle while the ring learns it again)
  H = new Int32Array(d.sab, 0, 16);
  L = new Float32Array(d.sab, 64, N); R = new Float32Array(d.sab, 64 + N * 4, N);
  I1 = new Float32Array(d.sab, 64 + N * 8, N); I2 = new Float32Array(d.sab, 64 + N * 12, N);
  await import('./worklet.js' + new URL(import.meta.url).search);   // (the same build as the page's: its stamp)
  proc = new classes['vibe-host']({ processorOptions: d.options });
  // the processor set its handler on the port – every message now goes through deliver (timed, the ring filled around it);
  // 'latency' gets the ring's length added (Protokoll 5: the frame heard is the context's, the sound is `target` later)
  handler = port.onmessage;
  port.onmessage = (e) => {
    const x = e.data;
    if (x && x.t === 'latency') { latencyIn = x.frames; deliver({ t: 'latency', frames: x.frames + target }); return; }
    deliver(x);
  };
  pump();
};

# FM-1 playback investigation

## PiP restart and continued stock instability (2026-12-03)

Exact restart continuity is now separately tested from playback speed. The original binary's full
linear memory, compiled JIT table, host event queue and musical scheduler survive a same-core restart;
subsequent audio and LCD hashes match uninterrupted execution. Public flash-only snapshots retain
their existing limitations. Scene persistence uses compressed JSON with explicit typed-array tags,
avoiding runtime-specific V8 serialization. A cross-process PiP test restores source, machine time,
volume and bounds. Hardware connections are not replayed.

The buffer's old scheduling-gap measurement excluded time spent inside `core.process`, so a slow
JIT/render call did not directly increase runway. It now includes that measured duration while keeping
the existing 8192-frame/186 ms cap. Compilation bursts are limited to four regions per render.

Thirty-second repeated-note stock runs (`stock-restart-before.json`, `stock-restart-after.json`):

| Metric | Before | After |
| --- | ---: | ---: |
| Interrupted output quanta | 6,430 | 3,964 |
| Changed LCD uploads/sec | 12.51 | 17.45 |
| p95 display interval | 190.13 ms | 99.68 ms |
| Worst core call | 450.66 ms | 607.59 ms |

These measurements vary with host load. Both fail gapless/smooth playback acceptance, and the worst
stall still exceeds buffered runway. The changes reduce observed interruptions in this comparison;
they do not solve sustained insufficient original-binary emulation throughput. No converted build is
automatically substituted and no connected hardware was played or flashed.

Investigation date: 2026-12-02. Measurements are local tests, not guarantees for all firmware or hosts.

## Hub and Groove OS comparison (2026-12-03)

The operator chose original FM-1 binary emulation as the default, with optional source conversion
for PiP. These are separate fidelity tiers, never an automatic replacement for a difficult binary.

- The [Hub conversion documentation](https://thefirmwarehub.com/convert/) explicitly distinguishes
  CPU emulation from compiling firmware source against its compatibility SDK. The
  [SDK porting guide](https://github.com/Vibe-FM-SDK/vibe-fm-sdk/blob/main/FROM-FM1.md)
  describes converted 44.1 kHz engines and original 240x240 screens separately from native VIBE ports.
- The current [player catalog](https://play.thefirmwarehub.com/firmware/index.json) contained 130 entries.
  h1, Skiff, Felucca, CHOPPAH, LOAF BREAKER and JIANT FM had converted entries. Bodhi did not appear;
  that does not establish that its source can never convert. No stock V15 source conversion was found.
- [Groove OS's demo](https://www.groove-os.com/emu) loads Emscripten interface and audio modules separately.
  Observed interface exports include emu_tick, emu_framebuffer and emu_aev; the audio path uses a
  dedicated AudioWorklet and a separate groove-audio.wasm. The [credits](https://www.groove-os.com/credits)
  identify the demo's msfa/Dexed sound engine and implemented effects. This supports a firmware-specific
  host implementation; it is not evidence of generic instruction-level execution of arbitrary FWSC.
  Groove OS is proprietary. Its scripts/assets were inspected locally, not copied into the product.
- Hub conversion requests use an account-gated service. The new fBox action opens that official
  workflow, without uploading or submitting source automatically. Compatible downloaded converted
  modules can then run locally in the optional source-wasm host. A closed binary alone is insufficient.

Raw evidence is under system/tests/results/emu-research, including captured pages/scripts, the catalog,
SDK header/guide and a converted Felucca research fixture. The independent local host supports a
bounded subset of the VIBE ABI. It requires the converted original-screen export and rejects native
VIBE modules without it. It does not claim full feature parity with the entire Hub player, nor musical
identity with the original binary. Groove OS's proprietary module format is not loaded by this host.

### Local converted playback validation

Felucca v1.8.4 (Hub source-converted artifact, ABI 7) passed E2E 63: original 240x240 pixels,
keyboard-triggered audio, correct fidelity label, invalid-module rejection preserving the prior
session, isolated conversion portal and offline denial. Over the 20-second repeated-note window,
actual output gaps were **0**, sampled audio peak 0.0848, longest processing call 2.79 ms, changed
LCD submissions 31.43/s, and queue target 69.66 ms. These are local measurements for one converted
firmware, not proof of every firmware or an A/B equivalence test with the original. Evidence:
converted-pip-playback.json and screenshots/converted-felucca-pip.png under system/tests/results.

## Bodhi output recovery follow-up (2026-12-03)

The worker now batches normal consumer notifications at 512 consumed frames instead of waking
for every 128-frame quantum. A consumer-local 64-sample ramp smooths the transition into silence
and back to valid output after an underrun. Recovery waits for the existing bounded queue target;
healthy output is unchanged after the initial ramp. Every interrupted block, including refill
silence, remains counted. Recovery does not repair missing samples or speed up the emulator.

Local repeated-note measurements (hardware MIDI disabled):

| Run | Measured window | New interrupted output quanta | Additional recovery episodes | Changed LCD images/s |
| --- | --- | --- | --- | --- |
| Previous packaged build | 15 seconds | 210 | Not instrumented | 24.41 |
| Changed development build | 15 seconds | 0 | 0 (2 during startup/warmup) | 25.18 |
| Changed development build, sustained | 60 seconds | 175 | 2 (plus 2 before window) | 24.63 |

Evidence: system/tests/results/bodhi-audio-before.json, bodhi-audio-after.json and
bodhi-audio-sustained.json. The sustained strict gapless test **failed**. Its longest measured
core processing call took 275.44 ms; maximum queue runway is 185.76 ms. Such a call can exhaust
the queue even when average processing has spare capacity. This establishes remaining latency
spikes, not their precise cause. Increasing buffering further would add control latency and is
not presented as a flawless-player solution. Short-run gains do not establish a reliable speedup
because host scheduling varies. No physical MIDI was played or hardware flashed.

## What the websites actually run

| System | Execution path | Consequence |
| --- | --- | --- |
| [fm1-emu](https://github.com/joakimeriksson/fm1-emu) | AC6925 instruction emulation, hot blocks compiled to WebAssembly; raw FWSC package and emulated flash | Broad binary compatibility, substantial CPU cost, incomplete peripherals |
| [Upstream browser worklet](https://raw.githubusercontent.com/joakimeriksson/fm1-emu/master/web/worklet.js) | Emulation inside each 128-frame audio callback, 1,024-frame internal run-ahead, bounded instruction budget | A slow emulation/JIT call can miss an output deadline even when it returns every requested sample |
| [Firmware Hub player](https://play.thefirmwarehub.com/js/host.js) | With shared memory, a dedicated [engine worker](https://play.thefirmwarehub.com/js/engine.js) renders into a queue consumed by a light audio worklet | Drawing and event-processing spikes consume queue headroom rather than blocking the audio callback |
| [Hub worklet/runtime](https://play.thefirmwarehub.com/js/worklet.js) | Loads native/converted WebAssembly with `vibe_wasm_*` exports and SDK-specific host interfaces | This is not evidence that every arbitrary raw FWSC runs at the same cost or fidelity |
| [FM1 Editor](https://fm1-editor.com/) | Public editor bundle includes WebMIDI device/patch editing and audition controls | Hardware-mediated audition is not proof of universal browser binary emulation |

The observed upstream page referenced `main.js?v=364138f`; fBox vendors fm1-emu 0.5.1 at that
revision. The observed Hub host URL was `host.js?v=20261128135809`. The retrieved scripts are retained
under `system/tests/results/emu-research/` for comparison. No Hub application code was copied into fBox.

The Hub worker uses 128-frame blocks, a 16,384-frame shared queue, a bounded adaptive target up to
8,192 frames and asynchronous atomic wakeups. Its target decays slowly after long stable periods.
The inference supported by this architecture is that buffering helps intermittent stalls; buffering
cannot make a continuously slower-than-real-time emulator catch up. Native firmware compilation is
a separate optimization path requiring compatible source, build tooling, ABI adapters and validation.

## Faults separated by the measurements

1. The previous automatic load guard cut the emulated instruction budget in response to sampled
   wall-clock spikes. A recorded stock run had 3,734 core short renders and 7,920 throttled quanta.
   Disabling that guard removed those short renders; it did not prove continuous host output.
2. A core can return all samples too late. The new playback queue counts missing output frames
   separately from core short renders. A timer-driven worker initially starved; consumer-driven
   `Atomics.waitAsync` wakeups avoid the nested timer clamp. fBox also disables background timer
   throttling for its own main player window so PiP/background playback remains scheduled.
3. Stock V15's blank USR area is seeded by the vendored core with EMU demo patches. `EMU E.PNO`
   is not the physical unit's factory electric-piano patch. Scheduling fixes cannot supply that bank.

## Implementation and measurement

The default backend now renders the existing core in a dedicated worker. A single producer/single
consumer stereo queue decouples it from the audio callback. Source changes use a reset acknowledgement
before new samples are published. The consumer does no emulation, allocation, file access or blocking.
The initial target is 2,048 frames (46 ms); observed stalls increase it up to 8,192 (186 ms). The target
resets on boot and currently does not decay during a session. This latency is reported separately
from core run-ahead and host-device latency. The direct worklet remains selectable for A/B comparison.

View > Terminal & Profiler (`Ctrl+Shift+T`) records core counters, actual queue gaps, JIT compilation
statistics, per-process CPU/memory, application output and optional WAV. Reports include CPU/app/core
provenance. WAV is recorded before the playback queue and global volume: listen to it to diagnose
the synthesizer, and examine queue counters to diagnose output scheduling. It is not system loopback
capture or an instruction-by-instruction CPU trace. PowerShell provides additional local tooling.

The five-firmware smoke profile (`firmware-profile-matrix.json`) covers stock V15, Bodhi, Felucca 1.8.4,
SLOOP 2.8.5 and Dinghy 0.6.1 after a five-second warm-up. All custom samples had zero additional queue
gaps in their roughly five-second capture windows; stock still had gaps in that initial run. Those
idle smoke windows do not establish musical correctness, worst-case polyphony, missing samples or
long-duration stability. Stock chord/clock comparisons are recorded in `stock-clock-profile.json`.

In that stock chord comparison, 100/50/25 MHz produced respectively 1,649/1,624/1,707 additional
starved output quanta over six-second windows. The JIT compiled 1,400/1,763/1,765 regions with **zero
compilation failures**. This points to sustained execution cost and host scheduling, rather than a
disabled/broken JIT. Lowering the clock did not resolve it, so no silent automatic underclocking was
introduced. Stock emulation is still not reliably real-time on this tested host. Profiles expose this
remaining work instead of using zero core short renders as a false pass criterion.

## Remaining compatibility boundary

Frame-pacing follow-up (2026-12-02): E2E 62 records actual canvas uploads independently of RAF and
observes renderer long tasks. It retriggers a key once per second so stock envelope decay does not
turn a static LCD into a misleading animation-rate result. `FBOX_FRAME_FIXTURE` selects a cached
package; `FBOX_FRAME_REPORT` names the JSON result. `FBOX_REQUIRE_SMOOTH=1` requires zero output
gaps, at least 50 changed LCD submissions/s and p95 intervals <=40 ms. That target is suitable for
firmware expected to animate at that rate, not a universal property of static or internally capped
screens. Default runs are diagnostic, not smooth-playback acceptance passes.

The renderer ran near the test display's 200 Hz refresh with no long tasks, while the former LCD
publisher was capped near 30 Hz of emulated audio time. Shared LCD publication now has its own
60 Hz cadence; telemetry remains separate. Bodhi repeated-note measurements changed from 23.85
to 25.23 updates/s, with p95 spacing 70.15 to 59.89 ms. These short runs recorded respectively
0 and 17 output gaps, so they do not establish an audio improvement. Stock after the display change
recorded 25.24 updates/s, p95 59.90 ms and 6 new output gaps. Evidence:
`bodhi-frame-before.json`, `bodhi-frame-after.json`, `stock-frame-after.json` in tests/results.

Final packaged diagnostic (`stock-frame-packaged.json`) verified the displayed/live-tool counters:
24.70 changed images/s, p95 60.01 ms, no renderer long tasks, and 35 output gaps over approximately
15 seconds. Seventeen source/queue tests passed. This remains below smooth-playback acceptance;
the short-run variation is another reason not to describe the player as flawless.

Two execution experiments were not shipped: a lower V8 Wasm tiering budget increased startup
cost, and allowing regions to duplicate already compiled neighbors increased measured boot/idle/note
cost (stock-region-overlap.json), despite identical output hashes. The prior core was restored.
`cargo run --offline --release -p fm1-web --example profile -- <package.fwsc>` is an offline native
backend throughput probe using the same run-ahead and audio budgets as the wrapper. It does not
play audio, access hardware, or establish native/Wasm equivalence. Native integration remains
separate work; the desktop player still uses the verified Wasm core.

The corrected native probe (same 1,024-frame run-ahead, pot 900, 2M boot/435,375 steady
instruction budgets) measured 2,754/2,369/2,474 ms for 5,805 ms of boot/idle/held-note audio,
with zero post-audio-start short renders (`stock-native-probe.txt`). This suggests useful backend
headroom, but does not test live audio deadlines, output equivalence, snapshots or other firmwares.

Unknown peripherals, unsupported instructions, missing sample/patch data and firmware-specific timing
can prevent correct execution. The app must report failures and evidence, never substitute a fake
screen or claim every firmware has been validated. No connected-device firmware was flashed or changed
for these tests. Further work should prioritize sustained stock polyphony, original bank provenance,
firmware-specific stress scripts and source-native ports where their licence and SDK permit them.

## Ordinary stock playback follow-up (2026-12-02)

The operator correctly reported that this affects ordinary playback, not only chords. A packaged
V15 baseline lost 2,255 output quanta while idle and 2,288 during a single held keyboard note, each
in a ten-second window after warm-up (`stock-generic-before.json`). Core short-render counters
remained zero: samples were generated too late for the output device.

The worker waited for another consumer wakeup even after its 12 ms batch ended below the buffer
target. It now yields through MessageChannel and continues filling immediately when behind. It
waits on the consumer only when sufficiently buffered, with the read-index snapshot taken before
the fullness check to avoid a missed wakeup. Buffer limits, emulated clock and audio sample rate
are unchanged. Scheduling alone reduced the recorded idle/single-note gaps to 150/1,867.

A local Wasm JIT patch directly lowers wide multiply, accumulate, subtract and non-saturating
immediate pair shifts. Carry/no-borrow and encoded-64 shifts retain interpreter semantics;
saturating and register-count shifts still use the original fallback. The extended differential
self-test checks signedness, register-pair aliases, edge values and flags. Vendored/build metadata
now identifies the local patch instead of describing the core as unmodified.

`node scripts/profile-stock-core.mjs tests/results/fm1_web-baseline.wasm` runs the interpreter
self-test and isolated alternating core comparisons. It checks full stereo sample streams plus
LCD and flash hashes for boot, idle and one note. `--quick` uses one pair; `--skip-selftest` is only
for a self-test already run separately. Timings vary with host load and include hashing; they
are diagnostic measurements, not guaranteed real-time deadlines. Each core case runs in a fresh
process to avoid prior self-test/JIT garbage collection distorting the next case. No physical
MIDI or audio output is used by this offline benchmark.

E2E 61 measures actual playback gaps in idle, single-note and continued held-note windows. Its
default is a diagnostic run, not a gapless-audio acceptance pass. Set `FBOX_REQUIRE_GAPLESS=1`
to require zero output gaps. The initial multiply-only prototype produced 0 idle gaps and 208
single-note gaps (`stock-generic-optimized.json`); final release measurements follow below.

Final development validation: interpreter self-test returned zero mismatches; exact stereo, LCD
and flash hashes matched the original core in all three stages (`stock-core-final.json`). The
isolated before/after milliseconds for 5,805 ms audio were boot 7,195/5,256, idle 5,096/4,206 and
one note 5,226/5,688. Earlier repeated timings also varied; there is no consistent measured
single-note core throughput gain to claim. The local patch reduces helper dispatch, not CPU
requirements to zero.

The strict live acceptance run **failed**: final development windows had 642 idle gaps, 1,289
single-note gaps and 909 continued held-note gaps (`stock-generic-final.json`). This improves
on the 2,255/2,288 baseline but remains audibly discontinuous and host-load-sensitive. Sixteen
processor/queue checks and TypeScript passed. No hardware was played or flashed. More buffering
or a zero core-short-render count must not be presented as a fix for sustained execution cost.

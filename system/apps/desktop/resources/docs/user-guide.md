# fBox user guide

## Rebuild from PiP

Press **F5** inside the repository-backed Windows app, including PiP, to save the current scene,
rebuild and reopen it. Playback pauses during the build. Your original-binary firmware, screen,
parameters, queued musical events, sequencer/timeline position, application volume, project selection
and PiP position/size return. Leaving PiP restores the previous studio window dimensions.

Exact CPU-state restoration requires the same emulator core. If the core changed, or you were using
converted WebAssembly or project simulation, firmware restarts and its status notes explain the
limitation. Hardware MIDI/Big Screen connections and unfinished audio/MIDI recordings do not resume.
This restart checkpoint is distinct from the older flash-only snapshots. A failed build leaves the
old application available and resumes its emulator. Ordinary launches without a prepared rebuild
continue to open normally.

## Media links, tracks and sheet music

Choose **Music** in the title bar or **File ? Media ? FM-1 tracks**. Paste a supported public HTTPS URL or absolute local media path, select start/end seconds (maximum ten minutes), and choose **Create tracks**. Jobs continue while you work. Review the four stems' estimated notes before playback: pitched tracks use monophonic pYIN estimates; percussion uses onset estimates with an unverified drum classification. This does not recover every chord or reproduce a recording exactly.

**Preview** auditions the first 20 seconds of a stem locally at the global volume. **Stop music** or closing the dialog stops the preview.

Choose a firmware study, search its cached mapping documentation, then set each track's MIDI channel (1?16), optional zero-based program (0?127), instrument reference and MIDI/Sample/Both mode. A name alone does not change routing; verify assignments against the installed firmware. One physical FM-1 or Twin runs one firmware at a time, not different firmwares per channel. Sample-only tracks export their WAV audio and require that firmware's own loader to run on hardware.

**Play arrangement** saves edits first. Connected FM-1 is the default target; choose Twin for a running virtual firmware. **Stop music** cancels scheduled events and releases notes. Autoplay provides a quiet four-bar example. The app's volume controls local audio, not the physical synth's volume.

**Export MIDI + sheet music** writes arrangement.mid, score.musicxml, stem WAVs and arrangement.json under assets/music in an open project, or the arrangement's standalone cache export directory. The resulting path is displayed. Open MusicXML in notation software to edit/print; it uses estimated 120 BPM, 4/4, sixteenth-note quantization, with barline ties and separate voices. Review rhythm, harmony and percussion notation.

## Optional WebAssembly conversion for PiP

Original **.fwsc** files still run through binary emulation by default. For a source-converted alternative,
right-click PiP and choose **Convert firmware source to WebAssembly...**, or use that entry in the
firmware dropdown. The isolated Hub browser opens its converter: select a supported GitHub repository
and version, sign in to the Hub when requested, then start the job yourself. Existing converted releases
may already be in its library. Conversion requires compatible source/dependencies; a closed binary alone
cannot be converted by this workflow. A failed or unavailable conversion leaves original playback available.

Keep the downloaded archive (including its source and licence). Extract its **.wasm**, then choose
**Play converted FM-1 .wasm...** from PiP's right-click menu or firmware dropdown. In the full Twin,
select the file and power on if stopped. It runs locally through the same volume, keyboard and audio
queue, labelled **Converted firmware (WebAssembly)**. Network is not required to play an already
obtained compatible module. Nothing in this workflow flashes the physical FM-1.

This first host supports VIBE-compatible FM-1 conversions that export their original 240x240 screen,
not arbitrary WebAssembly or native VIBE instruments. MASTER controls host gain; the highest black key
uses MIDI because the converted VIBE keyboard has only ten black keys. LEDs, flash snapshots, external
media folders/sample packs, audio input, MIDI/SysEx output and native VIBE editor/stage features are not
implemented. Saved state is temporary in-memory storage and is lost on restart/source change; keep
using original firmware when those features matter. The converted file is retained only for the current
session; reopen your saved file next time. Exact sound/behavior equivalence requires separate testing.

The Hub browser menu also opens the real **Groove OS browser demo**, which uses its own implementation
and controls. Website audio is separate and initially muted. This does not import Groove OS's proprietary
code or make its demo a local FM-1 binary.

## PiP and live Big Screen

The Twin performance readout's **LCD /s** (also visible in PiP's Alt footer) measures changed firmware images submitted to the display
per second. A static screen can correctly read zero. Shared-memory display delivery supports up to
60 updates per second; the firmware's own drawing speed and emulation performance determine the
actual rate. **Capacity** estimates processing headroom from sampled load; it is not playback speed.
Terminal `twin.live.status` includes display measurements alongside actual audio queue gaps.

Stock firmware update files leave the device's separate preset bank untouched. When that bank is absent in emulation, the emulator supplies its own demonstration voices: **EMU E.PNO**, EMU BASS and similar names are not factory presets. Matching the physical device's sounds requires its matching patch data or a compatible DX7 bank; loading the update alone cannot reproduce them. The core supports bank loading, but fBox does not yet expose a live bank-import control.

Playback preserves the emulator's bounded audio-processing budget instead of cutting it after timing spikes. This prevents the former automatic-throttling dropouts; it does not guarantee every firmware or chord runs without host audio overloads. The full Twin performance display reports underruns, overloads and clipping separately. Lowering the volume cannot repair missing audio buffers. Output recovery briefly fades into silence and waits for the queue to refill before fading back in, reducing clicks without reconstructing missing music. Terminal `twin.live.status.playback` reports recovery episodes (`recoveries`), current refill state (`rebuffering`) and every interrupted output block (`gaps`), including refill silence.

When PiP has no running firmware, the top firmware dropdown stays visible so you can choose what to play without pressing Alt. It also stays visible during loading or a failed boot. Once firmware runs, the usual Alt-to-show controls apply; powering off brings the selector back.

**Drag the firmware display** to reposition PiP without revealing controls. Drag an edge or corner to resize it; the screen fits dynamically and firmware/audio keep running. A simple click still focuses the music keyboard. **Hover over the volume area near the top-right** to show the global volume slider; it disappears when the pointer leaves that area. Hovering elsewhere over the display leaves it hidden. This is the same application output volume as the studio, starts at 5% per launch, and does not change the physical FM-1's volume.

Music keys use two physical keyboard rows: **Z X C V B N M , . /** plays ascending white notes **F3 G3 A3 B3 C4 D4 E4 F4 G4 A4**. **A S D F G H J K L ; '** plays ascending black notes **F#3 G#3 A#3 C#4 D#4 F#4 G#4 A#4 C#5 D#5 F#5**. Because every home-row key plays a distinct black note, that row spans more octaves. Q/W still operate firmware octave +/−, and numbers 1–8 remain wheel modifiers. Firmware octave settings can shift these base pitches. Physical Big Screen MIDI mode uses the same music rows on channel 1.

PiP is primarily the **firmware emulator viewer**. Its selected downloaded/custom firmware runs locally and displays its own LCD even without hardware or Big Screen support. The window starts at 440 × 440, has a five-pixel rounded outline on Windows, stays on top and can be resized from its edges. Unsupported or invalid firmware reports its actual boot error in the controls; emulation is not universal for arbitrary binary formats.

While firmware is running, PiP chrome stays hidden. Hover over the volume slider's top-right area to reveal volume; hovering elsewhere over the display leaves it hidden. Tap **Alt** to reveal the other controls for five seconds, followed by a short fade. Choose a firmware version in the source menu; it boots immediately. Drag the revealed top strip to move the window; use ↗ or right-click **Return to full studio** to restore the studio without stopping playback. Right-click options and media-link paste also work while chrome is hidden. Physical Big Screen pixels are an optional explicitly selected view, not a prerequisite for emulation.

With the virtual display focused, hold **1 / 2 / 3 / 4** and roll the mouse wheel over the display to adjust **Master / Select / Presets / Algorithm**. Hold **5 / 6 / 7 / 8** for **Knob 1 / 2 / 3 / 4**. Wheel up increases; wheel down decreases. If several numbers are held, the latest one wins. **Q = Octave +**, **W = Octave −**, with press/release behavior like the device. These keys replace their old note mappings; remaining musical letter keys, arrows, brackets and function-key shortcuts still work. Changing focus releases keys and wheel modifiers. These controls address the emulator; physical display mode does not assume hardware knob commands exist over MIDI.

Choose **PiP** in the title bar or **View ? Mini player / PiP**. Paste an HTTPS media link on the player to start downloading, extracting audio, separating stems and estimating MIDI notes (up to the first ten minutes). The track dialog targets the active emulator and automatically opens the completed arrangement for review. Choose **Play arrangement** to hear it on the running firmware. Channel and instrument assignments depend on firmware support; sample-only tracks need its sample loader. You can cancel or choose a smaller timestamp range and create tracks again. A site requiring authentication reports its error; use an authorized locally downloaded clip through the same dialog.
# Terminal, profiling and PiP firmware switching

Open **View > Terminal & Profiler** with **Ctrl+Shift+T**, including without an open project.
PiP's right-click menu also opens it. Select **PowerShell** for explicit local commands, or **fBox
command** for `tool.name { JSON }` (for example `twin.live.inspect {}`). Ctrl+Enter runs; Up/Down recalls
commands. Each PowerShell command starts a fresh noninteractive shell. Choose its working directory
when needed; scripts have your Windows permissions and are outside fBox's network gateway.

Output retains separate stdout/stderr and exit status. Stop cancels the selected shell process and its
children. Sessions survive closing the panel; exports are local JSON files under the user-data
`diagnostics` folder. The display shows recent output; the retained transcript is bounded to 8 MiB per
job. At most four jobs run together. Shell commands time out after two minutes by default.

Start firmware, choose 5–120 seconds and **Record profile**, then play it normally. Optional WAV captures
core output before global volume and playback buffering. Reports include queue gaps, short renders,
JIT statistics and process CPU/memory. These measure different failures: zero core short renders alone
does not prove uninterrupted playback. Stock V15 still has measured idle and single-note output gaps
on the tested host; see the bundled emulation analysis. **Export** shows the report path. Power off first to switch
between buffered worker playback and the direct worklet comparison backend.

In PiP, right-click **Downloaded firmware >** and choose a library version or cached package to replace
the current emulation. The submenu scrolls in small windows and marks the selected source. It includes
locally mirrored shared-cache versions; Browse / sync retrieves other shared entries. This switches
the local emulator and never flashes the connected FM-1.

See [the playback investigation](emulation-analysis.md) for website comparisons, measurements and
remaining stock-patch/performance limitations.

## 2D meshes from Blender

Model panels, borders, button shapes, knob faces or instrument pictures as flat meshes in Blender. Modifiers
are fine: fBox uses the result after booleans, mirrors, arrays and geometry nodes.

1. In Blender, select the objects you want (Object mode) and press **Ctrl+C**.
2. In fBox, open the screen editor and press **Ctrl+V**. fBox reads Blender's copy buffer when it is newer
   than your last fBox copy. **Ctrl+Shift+V** (or right-click → Paste from Blender) always takes the
   Blender copy.
3. Only the selected objects arrive. Unselected helpers, such as boolean cutters, are left out. Several
   objects keep their layout and are fitted into the screen; faces become filled shapes in their material
   colour and boundary edges become outlines.

fBox starts Blender in the background to read the copy, which takes a few seconds. It picks a running or
installed Blender that is at least as new as the one that made the copy. With the fBox add-on, **Copy as
fBox 2D mesh** in the sidebar puts the mesh on the system clipboard instead.

To animate a mesh, put parts in vertex groups named after their motion (`beater`, `needle` or `pointer`
rotate; `skin` or `cone` scale; `slide` moves sideways; `press` moves down). In fBox, bind the mesh's channel
values **a1–a4** to a MIDI note, a parameter or state. The "Instrument pictures (h1 style)" starter shows
a drum picture that reacts to velocity, a parameter and the mod wheel.

On the device, bindings to MIDI (note, velocity, gate, a controller such as cc:1, pitch bend, aftertouch,
program) are live: the picture follows the latest message on any channel. Bindings to parameters, audio, device
values and state show their bottom value on the device for now; the preview and the simulator show them live.

Limits: up to 1024 vertices, 512 edges and 512 triangles per mesh. Rotation moves points in a straight line
between its two ends, so keep a rotation at or under 60 degrees. Keyframed loops cannot drive meshes yet. The
add-on works with Blender 3.6 to 5.x.

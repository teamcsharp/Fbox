# FM1box user guide

FM1box is a desktop studio for making, studying and playing firmware for the M-VAVE FM-1. Everything runs on
your computer. This guide walks through the main jobs; [setup.md](setup.md) covers installation and the first-run
wizard, and [recovery.md](recovery.md) covers device safety and recovery.

## The window

- **Top left: the FM1box icon.** Opens the splash screen, the welcome screen, the changelog, the documentation
  and the About box.
- **Menus:** File (new, open, save, close, settings, export customer copy), Edit (undo, redo, rename, duplicate,
  delete), View (command palette, workspaces, reset layout), Help (shortcuts, setup wizard).
- **Workspaces** across the top: Instruments, Screens, DSP, Motion, Anatomy, Testing and Deployment
  (`Ctrl+1` … `Ctrl+7`). Each has its own arrangement of panels; drag tabs to rearrange, View → Reset layout to
  restore.
- **Panels:** project navigator and libraries on the left, the main editor in the centre, the deployment
  explorer and inspector on the right, flow / timeline / assistant / log at the bottom.
- **Bottom bar:** the hardware budget — application flash, RAM, heap, stack, audio buffers, graphics, storage
  and CPU. Each value says whether it is an *estimate*, *measured* from a build or run, or *unknown*. Click a
  segment for the breakdown.
- **Command palette:** `Ctrl+K` finds any command, panel or dialog. `?` shows all keyboard shortcuts.

Every change — by you or by the assistant — can be undone with `Ctrl+Z`, and projects save automatically.

## Start a project

File → New project (`Ctrl+N`), or ask the assistant ("make a two-screen FM synth with a filter page"). A project
holds screens, instruments, DSP graphs, transitions, assets, tests and reports. It lives in your workspace
folder and can be exported as a single `.fm1box` file (File → Export) and imported on another computer.

## Design screens (Screens workspace)

The centre editor shows the FM-1's 240×240 display pixel for pixel, including the 16-row bands the device draws
in.

- Drag a widget from the **Widgets** library onto the screen: text, shapes, images, icons, knobs, faders,
  meters, waveform, scope, envelope, tracker, piano roll, sequencer, lists, groups or custom drawings.
- Move, resize, align, distribute, group and order widgets; snapping guides help line things up. Arrow keys
  nudge by one pixel (`Shift` for ten).
- The **inspector** edits a widget's properties. **Bindings** connect a value (a knob position, a meter level)
  to a sound parameter, a MIDI controller, device state, storage or a state variable. *Simulate values* previews
  them moving.
- Save a selection as a **component** to reuse it on other screens or in other projects.
- The FM-1 has no touchscreen: set the **focus order** so the encoders and buttons can move between controls.

## Navigation and transitions (Motion workspace)

The **flow** graph has one node per screen. Drag from one node to another to create a transition, then choose
what triggers it — a button, an encoder turn, a MIDI message, a timer or a state condition — and an optional
guard such as `mode == 1 && shift`. *Simulate* lets you click the virtual controls and watch the active screen
change.

The **timeline** edits the animation of a transition: slide, fade, wipe, scroll, sprite or custom keyframes,
with easing and duration. A cost badge warns when an effect is expensive or not supported by the hardware (the
FM-1 draws in bands and cannot hold two full frames in memory).

## Instruments and sound (Instruments and DSP workspaces)

The **instrument library** lists FM1box's own instruments and components (FM operators, oscillators, filters,
envelopes, LFOs, modulation, sampler, drums, wavetable, granular, physical modelling, mixers, effects) and the
engines found in official and community firmware, each with its licence. Drag one into the project.

The **DSP graph** editor connects nodes with typed audio, control and event cables. Set polyphony, expose
parameters, assign MIDI CCs and save presets. Validation reports type mismatches, illegal feedback loops and
resource use. Press audition to hear it.

## The Twin: play the virtual FM-1

The Twin is a virtual FM-1 with its screen, every button, key, encoder and the MASTER knob. It runs in three
clearly labelled ways:

- **project simulation** — your project, from FM1box's own engine and screens;
- **binary emulation** — a real firmware package, executed instruction by instruction (official and community
  firmware boot here);
- **hardware** — your connected FM-1.

Play it with the mouse, the computer keyboard or a MIDI keyboard; record audio and MIDI; take screenshots and
snapshots. Emulation is very close to the device but is not proof of hardware behaviour — the fidelity label
and the list of unmodelled parts say exactly what is and is not covered.

## Find and study firmware (Anatomy workspace)

The **firmware browser** combines The Firmware Hub, fm1-editor.com and M-VAVE's downloads (over a thousand
entries). Search, filter by style, licence or source availability, and download packages from their makers —
each download is checked against its published hash and kept for offline use. Closed-source firmware is listed
too, marked as such. You can also import your own files: packages, binaries, zip archives, source folders.

Double-click a firmware to open the **Firmware Workbench**: overview and licence, versions, the package layout
(with the protected boot area marked), documentation (read, search, export, compare two firmwares side by side),
the anatomy, emulation and compose tabs.

**Anatomy** dissects a firmware: for source firmware its functions, call graph, instruments, screens, controls,
MIDI handling and storage, each linked to the source line; for binary packages the memory layout, strings,
assets and a disassembly. Every finding carries its confidence (verified source, observed, inferred, unknown).
Compare two versions to see what changed.

## Reuse parts of other firmware (Composer)

Pick favourite firmwares, then drag their elements — an instrument, an effect, a UI page or widget, a control
mapping, an animation — into your project. For each element FM1box works out what it depends on, whether it can
be reused as is, needs an adapter, or must be re-created, and what licence it brings with it. Conflicts (two
engines, the same button used twice, overlapping storage) are listed with one-click fixes. Widgets you study in
another firmware become editable FM1box components, never flattened pictures.

## Build and test (Deployment and Testing workspaces)

**Build** compiles your project into an FM-1 update package with the verified compiler, shows the source tree,
objects, linker map and final package with sizes and hashes, and replaces the budget's estimates with measured
values. Builds are reproducible and incremental. Compiler errors appear as a clickable list; the assistant can
fix simple ones.

**Emulate** boots the build in the Twin. **Tests** (Testing workspace) re-run scripted checks — screens, MIDI,
DSP, audio, timing, resources — and write reports with expected and actual values.

## Put firmware on your FM-1

The **Device** panel detects the connected FM-1 and identifies its firmware. Before any flash, FM1box checks the
device identity, the package, the memory layout, the protected regions, the budget, the connection and your
backup, and it asks you to approve that specific flash by typing `FLASH`. It never retries a failed write on its
own. Read [recovery.md](recovery.md) first.

## The assistant

The assistant panel takes requests in plain language, reference images and screenshots. It works through the
same tools as the editors, shows each step, lists the changes it made and can undo a whole turn. It uses a small
local model (about 4 B parameters) through Ollama by default; larger local or network models can be added in
Settings. Nothing is sent to a cloud service.

## Documentation and changelog

The FM1box icon → Documentation shows these documents, the generated reference and the keyboard shortcuts in
several visual styles. For your own project, the **Project docs** panel generates a manual, a quick-start pitch
page, a controls card and how-to guides from your screens, instruments and navigation, and exports them as HTML,
Markdown or PDF.

## Sharing FM1box

File → Export customer copy writes a zip with the application, launcher, documentation and licence notices for
someone else to install. It never contains your settings, credentials, servers, projects (unless you select
them), backups, firmware library or models.

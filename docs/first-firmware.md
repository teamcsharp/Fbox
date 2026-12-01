# Make your first FM-1 firmware with fBox

A step-by-step path using what fBox has today. (One-click starter templates based on popular firmwares are
planned — see HANDOFF.md §8, OP-20.) Every step can be undone with `Ctrl+Z`; nothing touches your FM-1 until the
last step.

## Fastest: let the assistant start it

1. **File → New project** (`Ctrl+N`), name it e.g. "My Synth".
2. Open the **Assistant** panel (right side) and type:
   `make a new synth project with an FM bell instrument and a main screen with a volume knob`
   It runs the `recipe.newSynthProject` steps (instrument, DSP graph, screen, bindings) and lists every change.
3. Continue below at **4. Hear it**.

## By hand

### 1. Add a sound (Instruments workspace, `Ctrl+1`)
- In the **instrument library** (left), drag **FM Bell** (or Sub Bass, FM Keys …) into the project.
- Its DSP graph opens in the centre. Leave it as is for now, or tweak knobs on the nodes.

### 2. Design the screen (Screens workspace, `Ctrl+2`)
- Click **+** next to *Screens* in the project tree to add a screen.
- Drag a **Knob** and a **Text** widget from the *Widgets* library onto the 240×240 screen.
- Select the knob → **Inspector** (right) → *Bindings* → *value* → choose your instrument's parameter
  (e.g. volume or brightness) or a MIDI CC. Turn on **Live** in the editor toolbar to watch it move when you play.

### 3. Add more screens and navigation (Motion workspace, `Ctrl+4`) — optional
- Add a second screen, then in the **Flow** panel drag from screen 1 to screen 2 and pick a trigger
  (e.g. button **EDIT** press) and a transition (slide).

### 4. Hear it
- Open the **Twin** (virtual FM-1) and play the on-screen keys or your computer keyboard, or press audition on
  the instrument.

### 5. Build the firmware (Deployment workspace, `Ctrl+7`)
- First time only: fBox asks to download the FM-1 compiler (vendor toolchain) — accept.
- Click **Build** in the Deployment panel. You get a real `.fwsc` FM-1 update package; the bottom bar switches
  from *estimates* to *measured* flash and RAM.
- If the build reports an error, click it in **Build Log**, or ask the Assistant "fix the build error".

### 6. Try it in the emulator
- Click **Emulate**: your firmware boots in the virtual FM-1 — check the screen and play notes.

### 7. Put it on your FM-1
- Use **Flash** on your build (one-click flashing is being finished; see `docs/recovery.md` and
  HANDOFF.md §8). Keep a known-good firmware handy (e.g. stock V16 from the Firmware Hub) to go back.

## Start from an existing firmware instead

- **Anatomy workspace → Firmware Hub:** pick an open-source firmware such as **Dinghy** (a minimal synth made to
  build on), download it, and open it in the **Firmware Workbench** → *Anatomy* to see its screens, controls and
  sound engine with links to the source.
- **Composer** (Deployment workspace): drag elements (an engine, a screen, button mappings) from one or more
  firmwares onto the board; fBox works out dependencies and licences, generates the glue code and builds the
  combination. fBox's own test combined the Felucca-Engines analog synth with Dinghy's screens this way
  (`system/tests/results/composer-g5.json`).

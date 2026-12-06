/**
 * Fidelity tiers of the fBox Twin. Every session, tool result and UI surface carries one of these labels
 * (mandate §12: native simulation is not proof of binary compatibility; label fidelity and missing
 * peripherals). The lists below cite where each statement comes from — nothing here is inferred.
 */

export type FidelityTier = 'project-sim' | 'binary-emu' | 'source-wasm' | 'hardware';

export interface UnmodelledItem {
  /** Short stable key. */
  id: string;
  peripheral: string;
  /** What a firmware observes instead. */
  effect: string;
  /** File/line or document of the vendored upstream that states it. */
  source: string;
}

export interface TierInfo {
  tier: FidelityTier;
  label: string;
  summary: string;
  /** What a result obtained at this tier is evidence of. */
  proves: string[];
  /** What it is NOT evidence of. */
  doesNotProve: string[];
  unmodelled: UnmodelledItem[];
}

const EMU = 'fm1-emu 0.5.1 @364138f (vendored, MIT)';

/** Gaps of the `binary-emu` tier as stated by the vendored fm1-emu sources/docs for the fm1-web build we ship. */
export const BINARY_EMU_UNMODELLED: readonly UnmodelledItem[] = [
  {
    id: 'bluetooth', peripheral: 'Bluetooth radio (BLE MIDI, BT audio)',
    effect: 'Baseband registers read 0 and writes are dropped: no radio, nothing pairs, no BLE MIDI in/out.',
    source: `${EMU} crates/fm1-soc/src/lib.rs "the Bluetooth baseband (bsfr 0x20000; no radio here)"`,
  },
  {
    id: 'usb', peripheral: 'USB device port (USB-MIDI, USB audio, USB update/rescue, CDC)',
    effect: 'The controller is modelled but this WASM build never plugs a cable (`usb_plug` is not exported by fm1-web): the firmware sees a unit with no USB host.',
    source: `${EMU} README.md "fm1-live --usb plugs in a USB cable … without it, it stays silent, as on a unit with no cable"; crates/fm1-web/src/lib.rs exports`,
  },
  {
    id: 'midi-out', peripheral: 'MIDI OUT',
    effect: 'No MIDI leaves the emulated device: the TRS jack is input only ("no TX pin on the board") and USB/BLE MIDI are not connected. The session reports MIDI out as unsupported.',
    source: `${EMU} crates/fm1-soc/src/periph.rs UART1 notes; crates/fm1-web/src/lib.rs (no MIDI-out export)`,
  },
  {
    id: 'audio-in', peripheral: 'Audio input (USB audio in, sampling)',
    effect: 'There is no audio input path: sampler/vocoder/USB-interface firmwares get silence.',
    source: `${EMU} crates/fm1-web/src/lib.rs (render produces I2S output only)`,
  },
  {
    id: 'key-velocity', peripheral: 'FM-1 key pressure / velocity sensing',
    effect: 'Panel keys are pressed at the core\'s default force: `fm1_velocity` is the SMK-37 contact timing and the FM-1 `KeyVel` action is not exported. Use MIDI IN for velocity.',
    source: `${EMU} crates/fm1-web/src/lib.rs fm1_velocity/fm1_key; crates/fm1-soc/src/periph.rs Action::KeyVel`,
  },
  {
    id: 'timing', peripheral: 'Cycle-exact timing (instruction costs, flash cache misses, misaligned-access faults)',
    effect: 'Default ("generous") mode: one instruction per cycle at the chosen clock. Upstream\'s FM1_STRICT mode is not available in the WASM build, so CPU headroom measured here is not the device\'s.',
    source: `${EMU} README.md "Realistic mode: by default the emulator is generous where an FM-1 is not"`,
  },
  {
    id: 'lcd-timing', peripheral: 'LCD SPI transfer time',
    effect: 'Frames arrive instantly unless the session is opened with `lcdTimed` (a 240x240 frame takes ~77 ms at 12 MHz on the device).',
    source: `${EMU} crates/fm1-web/src/lib.rs fm1_lcd_timed; README.md`,
  },
  {
    id: 'reset-update', peripheral: 'Watchdog exception mode, power-on reset source, core reset via PWR_CON, reboot into a newly written image',
    effect: 'Self-update / reboot-into-new-image paths do not behave as on hardware: the boot parameters and entry stay those of the first boot.',
    source: `${EMU} docs/stock-firmware.md "Not modelled"`,
  },
  {
    id: 'battery', peripheral: 'Battery gauge and charging',
    effect: 'SARADC channel 3 (battery) is not driven by the Twin; power management is not simulated.',
    source: `${EMU} crates/fm1-soc/src/periph.rs "MASTER pot on ch 4, battery on ch 3"`,
  },
  {
    id: 'cpu-state', peripheral: 'RAM / CPU state export',
    effect: 'The core exposes flash only: snapshots are flash images, not machine states (see SNAPSHOT_LIMITS).',
    source: `${EMU} crates/fm1-web/src/lib.rs (fm1_flash*, no RAM/CPU accessors)`,
  },
];

export const PROJECT_SIM_UNMODELLED: readonly UnmodelledItem[] = [
  { id: 'target-cpu', peripheral: 'Target CPU, RTOS, drivers', effect: 'Nothing of the device firmware runs: the project is evaluated by host code sharing the DSP kernels, rasterizer and flow runtime.', source: 'fBox design (docs/architecture.md, mandate §12)' },
  { id: 'timing', peripheral: 'Real-time behaviour and resource limits', effect: 'No CPU load, RAM, stack or flash limits apply; audio never underruns because of DSP cost.', source: 'fBox design' },
  { id: 'storage', peripheral: 'Flash / preset storage', effect: 'No flash: snapshots are not available at this tier.', source: 'fBox design' },
  { id: 'peripherals', peripheral: 'USB, Bluetooth, battery, LEDs driven by firmware code', effect: 'Not simulated. LEDs show only what the project flow declares.', source: 'fBox design' },
];

/** What the hardware tier cannot drive or observe (the FM-1 has no remote-control protocol for these). */
export const HARDWARE_UNOBSERVABLE: readonly UnmodelledItem[] = [
  { id: 'panel-controls', peripheral: 'Buttons, keys, encoders, MASTER pot', effect: 'Cannot be actuated remotely: control events of a script are reported as undeliverable. Only MIDI reaches the device.', source: 'fBox Twin HardwareIo contract (packages/twin/src/device.ts)' },
  { id: 'lcd-leds', peripheral: 'LCD and LEDs', effect: 'Not readable over USB: no screenshots, no LED state at this tier.', source: 'fBox Twin HardwareIo contract' },
  { id: 'flash', peripheral: 'Flash contents', effect: 'No snapshots at this tier; device backup/flash belongs to the bridge package and needs operator approval.', source: 'docs/architecture.md §3.2 (flash policy)' },
  { id: 'timing', peripheral: 'Sample-accurate event timing', effect: 'MIDI is sent on host timers and USB frames: timing jitter of the host and the USB stack is part of every capture.', source: 'fBox Twin HardwareIo contract' },
];

export const TIER_INFO: Readonly<Record<FidelityTier, TierInfo>> = {
  'source-wasm': {
    tier: 'source-wasm', label: 'Converted firmware (WebAssembly)',
    summary: 'Explicitly selected source-converted FM-1 firmware, hosted through the VIBE ABI.',
    proves: ['The converted module produces this audio and its exported original screen.'],
    doesNotProve: ['Original binary compatibility, hardware timing or exact musical equivalence.'],
    unmodelled: [
      { id: 'converted-host', peripheral: 'Device CPU/peripherals, snapshots, audio input, MIDI/SysEx output, media folders, LEDs and native VIBE editor/stage', effect: 'Unavailable. Converted storage is bounded session memory only; MASTER is host gain and the highest black key uses MIDI.', source: 'fBox converted-session.ts host contract; VIBE FM SDK and tools/fm1 ABI' },
    ],
  },
  'project-sim': {
    tier: 'project-sim', label: 'Project simulation',
    summary: 'Host simulation of an fBox project from shared DSP / screen / flow code. Fast and editable, but no target binary runs.',
    proves: ['The project model renders these pixels and this audio with the shared host kernels.'],
    doesNotProve: ['That the built firmware boots or fits the device', 'Binary compatibility', 'Timing, CPU load or memory use on the FM-1'],
    unmodelled: [...PROJECT_SIM_UNMODELLED],
  },
  'binary-emu': {
    tier: 'binary-emu', label: 'Binary emulation (fm1-emu)',
    summary: 'Instruction-level emulation of the FM-1 (both pi32v2 cores, LCD, key matrix, encoders, pot, SPI flash, MIDI IN, I2S audio) running an actual .fwsc package.',
    proves: ['This package boots/draws/sounds in the fm1-emu model as measured by the probe that ran'],
    doesNotProve: ['Behaviour on a physical FM-1 (no hardware trace was compared)', 'Anything that needs the unmodelled peripherals listed', 'Real-time headroom on the device'],
    unmodelled: [...BINARY_EMU_UNMODELLED],
  },
  hardware: {
    tier: 'hardware', label: 'Hardware in the loop',
    summary: 'A physical FM-1 reached through an installed HardwareIo: its USB audio is captured and MIDI is exchanged over USB-MIDI. The same MIDI script an emulator session gets can be sent to the device.',
    proves: ['What the attached unit and its installed firmware played for the MIDI it was sent (as captured over USB audio)'],
    doesNotProve: ['Behaviour of other hardware revisions / flash parts', 'Anything about the panel, LCD or LEDs (they cannot be driven or read over the cable)'],
    unmodelled: [...HARDWARE_UNOBSERVABLE],
  },
};

/** What a `binary-emu` snapshot is and is not (the core exports flash only). */
export const SNAPSHOT_LIMITS = {
  captures: ['The full 1 MiB SPI flash image as the firmware left it (saved presets, settings, samples, the installed app)'],
  doesNotCapture: [
    'RAM contents and CPU registers of either core (edits not yet saved by the firmware are lost)',
    'Peripheral state: timers, interrupt controller, I2S/DMA position, UART queue, key matrix, pot/encoder positions',
    'The LCD framebuffer and LED state (redrawn by the firmware after the reboot)',
    'Emulated time, audio in flight and the JIT cache',
  ],
  restore: 'Restoring reboots the same .fwsc package and lays the saved flash sectors over the fresh flash before the first instruction runs — equivalent to a power cycle with that flash chip.',
} as const;

export class TwinUnavailableError extends Error {
  readonly code: string;
  readonly tier: FidelityTier;
  constructor(tier: FidelityTier, message: string, code = 'tier_unavailable') {
    super(message);
    this.name = 'TwinUnavailableError';
    this.tier = tier;
    this.code = code;
  }
}

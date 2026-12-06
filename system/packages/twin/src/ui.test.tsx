/**
 * Smoke tests of the panels through react-dom/server (node environment: no DOM, no audio, no MIDI).
 * They check structure and labelling; pointer / audio / canvas behaviour is covered by the e2e pass.
 */
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { listPanels, listRendererServices, listWorkbenchTabs } from '@fm1box/editor/ui';
import { FM1_CONTROL_BINDINGS } from './controls.ts';
import { bytesToBase64, getTwinEngine, useTwin } from './engine.ts';
import { liveValues } from './live.ts';
import { TIER_INFO } from './tiers.ts';
import { TierBadge, TwinDeviceView, TwinEmulateTab, TwinIoPanel, TwinPanel, __testing, registerTwinUi, twinCss } from './ui.tsx';

// react-dom/server reads a zustand store through getInitialState(), so the tests stage their state there.
const initial = { ...useTwin.getInitialState() };
const stage = (patch: Partial<typeof initial>): void => { Object.assign(useTwin.getInitialState(), patch); };
afterEach(() => { Object.assign(useTwin.getInitialState(), initial); vi.unstubAllGlobals(); });
/** Rendered markup without React's text-node separators. */
const html = (el: Parameters<typeof renderToString>[0]): string => renderToString(el).replace(/<!-- -->/g, '');

describe('TwinPanel', () => {
  it('renders the faceplate with all 49 controls, the LCD and an "off" state', () => {
    const out = html(createElement(TwinPanel));
    expect(out).toContain('data-testid="twin-panel"');
    expect(out).toContain('data-testid="twin-lcd"');
    expect(out).toMatch(/<canvas[^>]*width="240"[^>]*height="240"/);
    for (const b of FM1_CONTROL_BINDINGS) expect(out, b.id).toContain(`data-control-id="${b.id}"`);
    expect(out.match(/data-control-id="/g)).toHaveLength(49);
    expect(out.match(/data-led="/g)).toHaveLength(41);                    // every button and key has its LED slot
    expect(out.match(/data-knob="encoder"/g)).toHaveLength(7);
    expect(out.match(/data-knob="pot"/g)).toHaveLength(1);
    expect(out).toContain('aria-label="HOME button"');
    expect(out).toContain('aria-label="SELECT encoder"');
    expect(out).toContain('aria-label="MASTER pot"');
    expect(out).toContain('The virtual FM-1 is off');
    expect(out).toContain('no session');
    expect(out).toContain('data-testid="twin-power"');
    expect(out).toContain('not running');
  });

  it('always shows the fidelity tier, with what it does not model, when a session runs', () => {
    stage({ status: 'running', tier: 'binary-emu', tierInfo: TIER_INFO['binary-emu'], sourceLabel: 'Felucca 1.8.4', source: { kind: 'library', firmwareId: 'hub:felucca', version: '1.8.4' }, notes: ['a session note'], perf: { ...initial.perf, load: 0.5, underruns: 3, roundTripMs: 31.4, overloaded: true } });
    const out = html(createElement(TwinPanel));
    expect(out).toContain('data-tier="binary-emu"');
    expect(out).toContain('Binary emulation (fm1-emu)');
    expect(out).toContain('Bluetooth radio');
    expect(out).toContain('USB device port');
    expect(out).toContain('RAM contents and CPU registers');
    expect(out).toContain('a session note');
    expect(out).not.toContain('The virtual FM-1 is off');
    expect(out).toMatch(/load <b class="is-bad">50%<\/b>/);
    expect(out).toContain('2.0');
    expect(out).toMatch(/underruns <b class="is-bad">3<\/b>/);
    expect(out).toContain('31 ms');
    expect(out).toContain('100 MHz');
  });

  it('labels project simulation as such and disables snapshots', () => {
    stage({ status: 'running', tier: 'project-sim', tierInfo: TIER_INFO['project-sim'], source: { kind: 'project-sim' }, sourceLabel: 'Demo (simulation)' });
    const out = html(createElement(TwinPanel));
    expect(out).toContain('data-tier="project-sim"');
    expect(out).toContain('Binary compatibility');
    expect(out).toMatch(/data-testid="twin-snapshot-save"[^>]*disabled|disabled[^>]*data-testid="twin-snapshot-save"/);
    expect(out).not.toContain('MHz');
  });

  it('shows boot errors and the suspended-audio prompt', () => {
    stage({ status: 'error', error: 'fm1_boot_fwsc rejected the file' });
    expect(html(createElement(TwinPanel))).toContain('fm1_boot_fwsc rejected the file');
    stage({ status: 'running', tier: 'binary-emu', tierInfo: TIER_INFO['binary-emu'], audioState: 'suspended', error: null });
    expect(html(createElement(TwinPanel))).toContain('Enable audio');
  });

  it('TierBadge and the bare device view render on their own', () => {
    expect(html(createElement(TierBadge, { info: TIER_INFO.hardware }))).toContain('Not reachable over the cable');
    expect(html(createElement(TwinDeviceView))).toContain('data-testid="twin-stage"');
  });
});

describe('TwinIoPanel', () => {
  it('renders the MIDI tab with the DAW / loopback explanation and the request for access', () => {
    const out = html(createElement(TwinIoPanel));
    expect(out).toContain('data-testid="twin-io-panel"');
    for (const tab of ['MIDI', 'Audio', 'Sequencer', 'Keyboard', 'Device']) expect(out).toContain(tab);
    expect(out).toContain('loopMIDI');
    expect(out).toContain('Network MIDI is not implemented');
    expect(out).toContain('Enable MIDI');
    expect(out).toContain('data-testid="twin-midi-monitor"');
  });

  it('lists MIDI ports with routing controls, the monitor and the learned source', () => {
    stage({
      midi: { supported: true, access: 'granted', error: null, inputs: [{ id: 'i1', name: 'MiniLab 3', manufacturer: 'Arturia', connected: true, route: { enabled: true, channel: 0, remapTo: 0, realtime: true, sysex: false }, followClock: false }], outputs: [{ id: 'o1', name: 'loopMIDI Port', manufacturer: '', connected: true, sendNotes: true, sendClock: false }] },
      monitor: [{ n: 1, timeMs: 1234, direction: 'in', port: 'MiniLab 3', text: 'Note On C4 vel 100', channel: 1, hex: '90 3c 64' }, { n: 2, timeMs: 1300, direction: 'out', port: 'sequencer', text: 'Note On E4 vel 90', channel: 2, hex: '91 40 5a' }],
      learn: { active: false, last: { kind: 'cc', channel: 3, number: 74 } },
    });
    const out = html(createElement(__testing.MidiTab));
    expect(out).toContain('MiniLab 3');
    expect(out).toContain('loopMIDI Port');
    expect(out).toContain('Note On C4 vel 100');
    expect(out).toContain('class="is-out"');
    expect(out).toContain('learned: cc 74 on channel 3');
    expect(out).toContain('omni');
  });

  it('renders the audio, sequencer, keyboard and device tabs', () => {
    stage({ perf: { ...initial.perf, clipped: 12, outputLatencyMs: 12.5, inputLatencyMs: 26.1, roundTripMs: 38.6, overloaded: true } });
    const audio = html(createElement(__testing.AudioTab));
    for (const id of ['twin-meter', 'twin-scope', 'twin-spectrum', 'twin-diagnostics', 'twin-audio-output', 'twin-gain', 'twin-mute']) expect(audio).toContain(`data-testid="${id}"`);
    expect(audio).toContain('12.5 ms');
    expect(audio).toContain('38.6 ms');
    expect(audio).toMatch(/clipped samples: .*12/);
    expect(audio).toContain('lower the clock');
    const seq = html(createElement(__testing.SequencerTab));
    expect(seq.match(/class="twin-step[ "]/g)).toHaveLength(16);
    expect(seq).toContain('Metronome');
    expect(seq).toContain('Send MIDI clock');
    const kb = html(createElement(__testing.KeyboardTab));
    expect(kb.match(/data-vk="/g)).toHaveLength(36);
    expect(kb).toContain('All notes off');
    const dev = html(createElement(__testing.DeviceTab));
    expect(dev).toContain('data-testid="twin-device-unavailable"');
    expect(dev).toContain('unavailable: no device bridge');
  });

  it('offers device capture when a HardwareIo is available', () => {
    stage({ device: { available: true, reason: null, open: true, label: 'FM-1 (USB)', inputs: [{ id: 'a', kind: 'audio-input', label: 'FM-1 Audio', isFm1: true }], capturing: false, mirror: false, error: null } });
    const dev = html(createElement(__testing.DeviceTab));
    expect(dev).toContain('Capture from device');
    expect(dev).toContain('data-testid="twin-device-meter"');
    expect(dev).toContain('data-testid="twin-device-scope"');
    expect(dev).toContain('FM-1 Audio (FM-1)');
    expect(dev).toContain('Mirror the Twin');
    expect(dev).toContain('data-tier="hardware"');
  });
});

describe('workbench tab and registration', () => {
  it('TwinEmulateTab renders the device view with a boot button', () => {
    const out = html(createElement(TwinEmulateTab, { firmwareId: 'hub:felucca' }));
    expect(out).toContain('data-testid="twin-emulate"');
    expect(out).toContain('Boot in emulator');
    expect(out.match(/data-control-id="/g)).toHaveLength(49);
  });

  it('registerTwinUi registers the panels, the workbench tab and the renderer services', () => {
    vi.stubGlobal('fm1box', { on: () => () => undefined });
    vi.stubGlobal('window', { addEventListener: () => undefined });
    registerTwinUi();
    registerTwinUi();                                   // idempotent
    const panels = listPanels().filter((p) => p.id.startsWith('twin.'));
    expect(panels.map((p) => [p.id, p.location])).toEqual([['twin.device', 'center'], ['twin.io', 'bottom']]);
    expect(panels[0]!.workspaces).toEqual(['instruments', 'screens', 'testing']);
    const tab = listWorkbenchTabs().find((t) => t.id === 'twin.emulate')!;
    expect(tab.title).toBe('Emulate');
    expect(tab.appliesTo!({ capability: 'binary-only' })).toBe(true);
    expect(tab.appliesTo!({ capability: 'docs-only' })).toBe(false);
    expect(listRendererServices().filter((s) => s.startsWith('twin.'))).toEqual([
      'twin.audition', 'twin.hardware.capture', 'twin.hardware.devices', 'twin.hw.list', 'twin.hw.start', 'twin.hw.status', 'twin.hw.stop',
      'twin.live.backend', 'twin.live.input', 'twin.live.inspect', 'twin.live.screenshot', 'twin.live.start', 'twin.live.status', 'twin.live.stop', 'twin.liveValues', 'twin.midi.devices', 'twin.profile.audio',
    ]);
  });

  it('feeds the live-value hub from the keyboard / script path of the engine, even while the Twin is off', () => {
    const hub = liveValues();
    hub.reset();
    getTwinEngine().midiToSession([0xb1, 74, 90], 'keyboard');       // CC 74 on channel 2
    getTwinEngine().midiToSession([0x90, 60, 110], 'script');        // note on channel 1
    const r = hub.snapshot(2);
    expect(r.values.midi).toMatchObject({ 'cc:74': 90, note: 60, velocity: 110, gate: 1 });
    expect(Object.keys(r.channels)).toEqual(['2']);
    expect(r.channels['2']!.cc).toEqual({ 74: 90 });
    expect(Object.keys(r.sources).sort()).toEqual(['keyboard', 'script']);
    hub.reset();
  });

  it('gives every control a title tooltip', () => {
    stage({ status: 'running', tier: 'binary-emu', tierInfo: TIER_INFO['binary-emu'], device: { available: true, reason: null, open: true, label: 'FM-1', inputs: [{ id: 'a', kind: 'audio-input', label: 'FM-1 Audio', isFm1: true }, { id: 'o', kind: 'midi-out', label: 'FM-1 Midi', isFm1: true }], capturing: false, mirror: false, error: null }, midi: { supported: true, access: 'granted', error: null, inputs: [{ id: 'i1', name: 'MiniLab 3', manufacturer: 'Arturia', connected: true, route: { enabled: true, channel: 0, remapTo: 0, realtime: true, sysex: false }, followClock: false }], outputs: [{ id: 'o1', name: 'loopMIDI Port', manufacturer: '', connected: true, sendNotes: true, sendClock: false }] } });
    const views = [TwinPanel, __testing.MidiTab, __testing.AudioTab, __testing.SequencerTab, __testing.KeyboardTab, __testing.DeviceTab, TwinIoPanel].map((c) => html(createElement(c)));
    views.push(html(createElement(TwinEmulateTab, { firmwareId: 'hub:felucca' })));
    const missing: string[] = [];
    for (const v of views) {
      // NumberInput puts its title on the wrapping span (the tooltip covers the field)
      const numberInputs = (v.match(/fm-number-input/g) ?? []).length;
      const titledWrappers = (v.match(/<span class="fm-number[^"]*"[^>]*title="[^"]+"/g) ?? []).length;
      if (titledWrappers < numberInputs) missing.push(`${numberInputs - titledWrappers} number input(s) without a titled wrapper`);
      for (const tag of v.match(/<(button|select|input|textarea)\b[^>]*>/g) ?? []) {
        if (/\bhidden=""|type="file"|fm-number-input/.test(tag)) continue;
        if (!/\btitle="[^"]+"/.test(tag)) missing.push(tag.slice(0, 160));
      }
      for (const tag of v.match(/<[a-z]+\b[^>]*role="(slider|button|checkbox|tab)"[^>]*>/g) ?? []) if (!/\btitle="[^"]+"/.test(tag)) missing.push(tag.slice(0, 160));
    }
    expect(missing).toEqual([]);
  });

  it('exports its stylesheet and stable source encodings', () => {
    for (const cls of ['.twin-face', '.twin-lcd', '.twin-led', '.twin-knob', '.twin-tier-pop', '.twin-monitor', '.twin-step']) expect(twinCss).toContain(cls);
    expect(twinCss).toContain('image-rendering: pixelated');
    expect(twinCss).toContain('var(--fm-');
    const { encodeSource, decodeSource } = __testing;
    for (const ref of [{ kind: 'project-sim' }, { kind: 'project-build' }, { kind: 'library', firmwareId: 'github:a/b@c', version: '1.2' }, { kind: 'file', path: 'C:/x/y.fwsc' }] as const) {
      expect(decodeSource(encodeSource(ref))).toEqual(ref);
    }
    expect(decodeSource('')).toBeNull();
    expect(Array.from(__testing.base64ToBytes(bytesToBase64(Uint8Array.of(0, 1, 254, 255))))).toEqual([0, 1, 254, 255]);
  });
});

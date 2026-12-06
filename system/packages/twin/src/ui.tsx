/**
 * @fm1box/twin/ui — the Twin's panels.
 *
 *   TwinPanel      (twin.device)  the virtual FM-1: LCD, all 49 controls with LEDs, source picker, fidelity
 *                                 badge, power / reset, transport, snapshots, screenshot, recording, perf
 *   TwinIoPanel    (twin.io)      MIDI devices + routing + monitor, audio output + meters + scope + spectrum,
 *                                 sequencer / metronome, virtual keyboard, hardware-device capture
 *   TwinEmulateTab (twin.emulate) Firmware Workbench tab: boot a library firmware in the same device view
 *
 * Nothing here renders per frame through React: the LCD, LEDs, meters, scope, spectrum and the sequencer
 * cursor are drawn imperatively from a requestAnimationFrame loop that reads the shared state block.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from 'react';
import { Activity, Camera, Circle, Cpu, FolderOpen, History, Keyboard, Music, Pause, Play, Power, RefreshCw, RotateCcw, Save, Square, Timer, Trash2, Usb, Volume2, VolumeX } from 'lucide-react';
import {
  Badge, Button, Checkbox, EmptyState, IconButton, NumberInput, Select, Slider, Tabs, TextInput, callTool, cx, registerPanels, registerRendererService, registerWorkbenchTab,
  toast, usePanelVisible, useProjectMeta, useProjectSelector, registerDialog, useDialog,
} from '@fm1box/editor/ui';
import { getCaptureController, registerHardwareCapture, useCapture } from './hardware/services.ts';
import { magnitudeSpectrumDb } from './audio.ts';
import { COMPUTER_KEY_CONTROLS, CORE_POT_MAX, FM1_CONTROL_BINDINGS, PANEL, computerKeyToControl, ledBrightness, panelLayout, type PanelShape } from './controls.ts';
import { onHardwareIoChange, HARDWARE_UNAVAILABLE } from './device.ts';
import { LCD_HEIGHT, LCD_WIDTH } from './emulator.ts';
import { base64ToBytes, bytesToBase64, getTwinEngine, useTwin, type TwinSourceRef } from './engine.ts';
import {registerBigScreen} from './bigscreen';
import {registerMusicPerformance} from './music-performance';
import { liveValues } from './live.ts';
import { midiMsg, midiNoteName } from './midi.ts';
import { lcdToPng, litPixels, rgb565ToRgba } from './png.ts';
import { SEQ_STEPS, type ScriptEvent } from './scheduler.ts';
import { M } from './shared.ts';
import { SNAPSHOT_LIMITS, TIER_INFO, type TierInfo } from './tiers.ts';
import {FirmwareCacheDialog,type CacheView} from './FirmwareCache';

/** Live values the Twin sees (MIDI + exposed parameters), batched ≤ 60 Hz; also importable alone as `@fm1box/twin/live`. */
export { LiveValueHub, liveValues, subscribeLiveValues, type LiveSourceValues, type LiveUpdate, type LiveValuesSnapshot } from './live.ts';

// ---------------------------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------------------------

/** Application-wide output control, available before opening a project; all host playback and auditions share this bus. Session-only level starts at 5%; firmware parameters and recordings are unaffected. */
export function GlobalVolume() {
  const volume = useTwin(s => s.globalVolume);
  return <label className="fm-row" style={{gap:5,flexShrink:0}} title="Application output volume: all firmware playback and auditions. Starts at 5% each app launch; does not change recordings or hardware volume.">
    <Volume2 size={14} aria-hidden="true"/>
    <input type="range" min={0} max={100} step={1} value={Math.round(volume*100)} aria-label="Application volume" data-testid="global-volume" style={{width:80,accentColor:'var(--fm-accent)'}} onChange={event=>getTwinEngine().config({globalVolume:Number(event.target.value)/100})}/>
    <output style={{minWidth:29,fontVariantNumeric:'tabular-nums'}} data-testid="global-volume-value">{Math.round(volume*100)}%</output>
  </label>;
}

export const twinCss = `
.twin-root { display: flex; flex-direction: column; height: 100%; min-height: 0; background: var(--fm-panel); }
.twin-toolbar { flex-wrap: wrap; row-gap: 3px; }
.twin-toolbar .fm-select { max-width: 220px; }
.twin-perf { font-family: var(--fm-mono); font-size: var(--fm-font-size-sm); color: var(--fm-muted); white-space: nowrap; }
.twin-perf b { color: var(--fm-text); font-weight: 500; }
.twin-perf .is-bad { color: var(--fm-danger); }
.twin-stage { position: relative; flex: 1 1 0; min-height: 0; overflow: auto; display: flex; align-items: center; justify-content: center; background: var(--fm-bg); outline: none; }
.twin-stage:focus-visible { box-shadow: inset var(--fm-focus); }
.twin-face { position: relative; flex: none; border-radius: 2.4% / 3.7%; background: linear-gradient(#34373d, #26282d); box-shadow: 0 6px 24px rgba(0,0,0,.5), inset 0 1px 0 rgba(255,255,255,.07); touch-action: none; }
.twin-bezel { position: absolute; background: #0c0c0e; border-radius: 4%; }
.twin-lcd { position: absolute; image-rendering: pixelated; background: #000; }
.twin-tray { position: absolute; background: rgba(0,0,0,.22); border-radius: 12px; }
.twin-ctl { position: absolute; margin: 0; padding: 0; border: 0; font: 600 10px/1 var(--fm-font); color: #c9ccd3; cursor: pointer; user-select: none; touch-action: none; }
.twin-btn { background: linear-gradient(#55585f, #3f4248); border-radius: 12%; box-shadow: 0 2px 0 #1b1c1f, inset 0 1px 0 rgba(255,255,255,.12); display: flex; align-items: flex-end; justify-content: center; padding-bottom: 8%; letter-spacing: .02em; overflow: hidden; }
.twin-btn.is-down, .twin-key.is-down { transform: translateY(2px); box-shadow: 0 0 0 #1b1c1f; filter: brightness(.82); }
.twin-btn.is-latched { outline: 1px solid var(--fm-accent); }
.twin-key { border-radius: 0 0 8% 8%; background: linear-gradient(#f3f1ea, #d9d6cc); color: #55585f; box-shadow: 0 3px 0 #8e8b82; display: flex; align-items: flex-end; justify-content: center; padding-bottom: 6%; font-weight: 500; }
.twin-key.is-black { background: linear-gradient(#34363b, #17181b); color: #8a8d94; box-shadow: 0 3px 0 #050506; z-index: 1; }
.twin-led { position: absolute; left: 50%; top: 12%; width: 22%; aspect-ratio: 1; max-width: 9px; transform: translateX(-50%); border-radius: 50%; background: #ffb347; box-shadow: 0 0 6px 1px #ffa01e; opacity: 0; pointer-events: none; }
.twin-key .twin-led { top: auto; bottom: 22%; }
.twin-knob { border-radius: 50%; background: radial-gradient(circle at 35% 30%, #6a6e77, #2b2d32 70%); box-shadow: 0 3px 6px rgba(0,0,0,.6), inset 0 1px 0 rgba(255,255,255,.15); cursor: ns-resize; }
.twin-knob:focus-visible { outline: 1px solid var(--fm-accent); outline-offset: 2px; }
.twin-knob-mark { position: absolute; left: 50%; top: 8%; width: 6%; height: 34%; margin-left: -3%; border-radius: 2px; background: #f2a33a; transform-origin: 50% 123.5%; pointer-events: none; }
.twin-knob.is-pot .twin-knob-mark { background: #e8eaee; }
.twin-knob-label { position: absolute; font: 600 9px/1 var(--fm-font); color: #9a9da5; text-align: center; letter-spacing: .06em; pointer-events: none; white-space: nowrap; transform: translateX(-50%); }
.twin-overlay { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: var(--fm-space-4); background: rgba(10,11,14,.66); color: var(--fm-text); text-align: center; padding: var(--fm-space-6); z-index: 5; }
.twin-overlay-error { color: var(--fm-danger); max-width: 520px; }
.twin-tier { position: relative; display: inline-flex; }
.twin-tier-pop { display: none; position: absolute; top: 100%; left: 0; z-index: 50; width: 440px; max-height: 60vh; overflow: auto; margin-top: 4px; padding: var(--fm-space-5); background: var(--fm-panel-2); border: 1px solid var(--fm-border-strong); border-radius: var(--fm-radius); box-shadow: var(--fm-shadow); font-size: var(--fm-font-size-sm); white-space: normal; cursor: default; }
.twin-tier:hover .twin-tier-pop, .twin-tier:focus-within .twin-tier-pop { display: block; }
.twin-tier-pop h4 { margin: var(--fm-space-4) 0 var(--fm-space-2); font-size: var(--fm-font-size-sm); color: var(--fm-text-strong); }
.twin-tier-pop h4:first-child { margin-top: 0; }
.twin-tier-pop ul { margin: 0; padding-left: 16px; }
.twin-tier-pop li { margin-bottom: 3px; }
.twin-tier-pop .twin-src { color: var(--fm-faint); }
.twin-notes { padding: 2px var(--fm-space-4); font-size: var(--fm-font-size-sm); color: var(--fm-warn); border-bottom: 1px solid var(--fm-border); }
.twin-notes-float { position: absolute; top: 0; left: 0; right: 0; z-index: 4; background: var(--fm-panel); color: var(--fm-danger); }
.twin-io { display: flex; flex-direction: column; height: 100%; min-height: 0; background: var(--fm-panel); }
.twin-io-body { flex: 1 1 0; min-height: 0; overflow: auto; padding: var(--fm-space-4); }
.twin-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: var(--fm-space-5); align-items: start; }
.twin-table { width: 100%; border-collapse: collapse; font-size: var(--fm-font-size-sm); }
.twin-table th { text-align: left; font-weight: 500; color: var(--fm-muted); padding: 2px 6px 2px 0; }
.twin-table td { padding: 2px 6px 2px 0; vertical-align: middle; }
.twin-monitor { height: 150px; overflow: auto; font-family: var(--fm-mono); font-size: var(--fm-font-size-sm); background: var(--fm-bg); border: 1px solid var(--fm-border); border-radius: var(--fm-radius-sm); padding: 2px 6px; user-select: text; }
.twin-monitor div { white-space: nowrap; }
.twin-monitor .is-out { color: var(--fm-accent); }
.twin-canvas { display: block; width: 100%; background: var(--fm-bg); border: 1px solid var(--fm-border); border-radius: var(--fm-radius-sm); }
.twin-steps { display: grid; grid-template-columns: repeat(16, minmax(0, 1fr)); gap: 3px; }
.twin-step { height: 30px; border: 1px solid var(--fm-border-strong); border-radius: var(--fm-radius-sm); background: var(--fm-panel-2); color: var(--fm-muted); font-size: 10px; cursor: pointer; padding: 0; }
.twin-step.is-on { background: var(--fm-accent-soft); border-color: var(--fm-accent); color: var(--fm-text-strong); }
.twin-step.is-now { box-shadow: 0 0 0 2px var(--fm-warn); }
.twin-vkeys { position: relative; height: 84px; user-select: none; touch-action: none; }
.twin-vkey { position: absolute; top: 0; height: 100%; border: 1px solid #777; border-radius: 0 0 3px 3px; background: #ecebe6; padding: 0; cursor: pointer; }
.twin-vkey.is-black { height: 58%; background: #1c1d20; border-color: #000; z-index: 1; }
.twin-vkey.is-down { background: var(--fm-accent); }
.twin-kv { font-family: var(--fm-mono); font-size: var(--fm-font-size-sm); }
.twin-help { color: var(--fm-muted); font-size: var(--fm-font-size-sm); line-height: 1.5; }
`;

const engine = getTwinEngine;
const CLOCKS = [40, 60, 80, 100, 120, 160, 240];
const errorText = (err: unknown): string => { const e = err as { message?: string; hint?: string }; return `${e?.message ?? String(err)}${e?.hint ? ` — ${e.hint}` : ''}`; };
const run = (p: Promise<unknown>, okMessage?: (v: unknown) => string | null): void => {
  p.then((v) => { const m = okMessage?.(v); if (m) toast(m, { kind: 'ok' }); }, (err) => toast(errorText(err), { kind: 'error' }));
};

/** requestAnimationFrame loop while mounted (and while the dock tab is visible). */
function useFrame(callback: () => void, active = true): void {
  const ref = useRef(callback);
  ref.current = callback;
  const visible = usePanelVisible();
  useEffect(() => {
    if (!active || !visible || typeof requestAnimationFrame === 'undefined') return;
    let id = 0;
    const loop = () => { ref.current(); id = requestAnimationFrame(loop); };
    id = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(id);
  }, [active, visible]);
}

function cssColor(name: string, fallback: string): string {
  if (typeof document === 'undefined') return fallback;
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
}

// ---------------------------------------------------------------------------------------------
// Device view: faceplate, LCD, controls, LEDs
// ---------------------------------------------------------------------------------------------

const pct = (v: number, of: number): string => `${(v / of) * 100}%`;
const place = (s: { x: number; y: number; w: number; h: number }): CSSProperties => ({ left: pct(s.x, PANEL.width), top: pct(s.y, PANEL.height), width: pct(s.w, PANEL.width), height: pct(s.h, PANEL.height) });
const SHAPES: PanelShape[] = panelLayout();
const SHORTCUT_OF: Record<string, string> = (() => {
  const m: Record<string, string> = {};
  for (const [code, a] of Object.entries(COMPUTER_KEY_CONTROLS)) if (a.action === 'hold') m[a.control] = code;
  return m;
})();

/**
 * The virtual FM-1. The LCD is scaled by an integer number of device pixels per LCD pixel (crisp,
 * nearest-neighbour); the faceplate follows that scale. Compact mode fills its bounded stage
 * with LCD pixels; changed canvas submissions feed the performance readout. Hold 1–8 and wheel to turn controls; Q/W hold octave +/- buttons.
 */
export function TwinDeviceView({ className,compact=false }: { className?: string;compact?:boolean }) {
  const status = useTwin((s) => s.status);
  const tier = useTwin((s) => s.tier);
  const stageRef = useRef<HTMLDivElement>(null);
  const faceRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [scale, setScale] = useState(0.5);
  const draw = useRef<{ ctx: CanvasRenderingContext2D | null; image: ImageData | null; frame: Uint16Array; revision: number; leds: HTMLElement[]; ledLast: Float32Array; marks: Map<string, HTMLElement>; angles: Map<string, number>; blank: boolean }>({
    ctx: null, image: null, frame: new Uint16Array(LCD_WIDTH * LCD_HEIGHT), revision: -1, leds: [], ledLast: new Float32Array(64), marks: new Map(), angles: new Map(), blank: true,
  });
  const held = useRef(new Set<string>());
  const latched = useRef(new Set<string>());
  const masterPot = useTwin(s=>s.masterPot);
  const potValue = useRef(masterPot);
  const wheelKeys = useRef(new Set<string>());
  const wheelControls: Record<string,string> = {Digit1:'pot.MASTER',Digit2:'encoder.0',Digit3:'encoder.6',Digit4:'encoder.1',Digit5:'encoder.2',Digit6:'encoder.3',Digit7:'encoder.4',Digit8:'encoder.5'};

  // Prefer integer LCD pixels; allow fractional downscaling in a narrow split so every control stays reachable.
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || typeof ResizeObserver === 'undefined') return;
    /** Fit the panel in studio mode or the complete LCD in PiP; never size the stage from its scaled child. */
    const fit = () => {
      const dpr = window.devicePixelRatio || 1;
      if (compact) { setScale(Math.max(0,Math.min(stage.clientWidth,stage.clientHeight)/LCD_WIDTH)); return; }
      const maxScale = Math.min((stage.clientWidth - 16) / (compact?240:PANEL.width), (stage.clientHeight - 16) / (compact?240:PANEL.height));
      const k = Math.max(1, Math.floor((maxScale * PANEL.lcd.w * dpr) / LCD_WIDTH));
      setScale(Math.max(0, Math.min(maxScale, (k * LCD_WIDTH) / dpr / PANEL.lcd.w)));
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(stage);
    return () => ro.disconnect();
  }, [compact]);

  useEffect(() => {
    const d = draw.current, face = faceRef.current, canvas = canvasRef.current;
    if (!face || !canvas) return;
    d.ctx = canvas.getContext('2d');
    d.image = d.ctx ? d.ctx.createImageData(LCD_WIDTH, LCD_HEIGHT) : null;
    d.leds = Array.from(face.querySelectorAll<HTMLElement>('[data-led]'));
    d.marks = new Map(Array.from(face.querySelectorAll<HTMLElement>('[data-mark]')).map((el) => [el.dataset.mark!, el]));
    // wheel must be a non-passive native listener to keep the page from scrolling while a knob is turned
    /** Route a wheel detent to the most recently held number or the hovered panel knob. */
    const onWheel = (e: WheelEvent) => {
      const selected = Array.from(wheelKeys.current).at(-1);
      if (selected && e.deltaY) { e.preventDefault(); turnKnob(wheelControls[selected]!, e.deltaY < 0 ? 1 : -1); return; }
      const knob = (e.target as HTMLElement).closest<HTMLElement>('[data-knob]');
      if (!knob) return;
      e.preventDefault();
      turnKnob(knob.dataset.controlId!, e.deltaY < 0 ? 1 : -1);
    };
    const stage=stageRef.current!;
    stage.addEventListener('wheel', onWheel, { passive: false });
    return () => stage.removeEventListener('wheel', onWheel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // the frame loop: LCD on revision change, LED opacities — no React state involved
  useFrame(() => {
    const d = draw.current, e = engine();
    if (!d.ctx || !d.image) return;
    if (useTwin.getState().status !== 'running') {
      if (!d.blank) { d.image.data.fill(0); d.ctx.putImageData(d.image, 0, 0); d.blank = true; d.revision = -1; for (const el of d.leds) el.style.opacity = '0'; d.ledLast.fill(0); }
      return;
    }
    const revision = e.readLcd(d.frame, d.revision);
    if (revision >= 0) { d.revision = revision; rgb565ToRgba(d.frame, d.image.data); d.ctx.putImageData(d.image, 0, 0); e.displayPresented(); d.blank = false; }
    const leds = e.leds();
    for (let i = 0; i < d.leds.length; i++) {
      const el = d.leds[i]!;
      const v = leds ? ledBrightness(leds[Number(el.dataset.led)] ?? 0) : 0;
      if (Math.abs(v - d.ledLast[i]!) > 0.02) { d.ledLast[i] = v; el.style.opacity = v.toFixed(2); }
    }
  });

  const setDown = (id: string, down: boolean) => {
    const el = faceRef.current?.querySelector<HTMLElement>(`[data-control-id="${id}"]`);
    el?.classList.toggle('is-down', down);
  };
  const press = useCallback((id: string, down: boolean) => {
    if (down === held.current.has(id)) return;
    if (down) held.current.add(id); else held.current.delete(id);
    setDown(id, down);
    engine().control(id, down ? 'press' : 'release');
  }, []);
  const rotateMark = (id: string, degrees: number) => {
    draw.current.angles.set(id, degrees);
    const mark = draw.current.marks.get(id);
    if (mark) mark.style.transform = `rotate(${degrees}deg)`;
  };
  const turnKnob = useCallback((id: string, clicks: number) => {
    if (clicks === 0) return;
    if (id.startsWith('pot.')) {
      const cur = useTwin.getState().masterPot + clicks / 40;
      potValue.current = Math.min(1, Math.max(0, cur));
      rotateMark(id, -135 + 270 * potValue.current);
      engine().control(id, 'set', potValue.current);
    } else {
      rotateMark(id, (draw.current.angles.get(id) ?? 0) + clicks * 18);   // panel.rs: 18 degrees a click
      engine().control(id, 'turn', clicks);
    }
  }, []);
  useEffect(() => { potValue.current=masterPot;rotateMark('pot.MASTER', -135 + 270 * masterPot); }, [masterPot]);

  const drag = useRef<{ id: string; y: number; acc: number } | null>(null);
  const onKnobDown = (e: ReactPointerEvent<HTMLElement>, id: string) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { id, y: e.clientY, acc: 0 };
  };
  const onKnobMove = (e: ReactPointerEvent<HTMLElement>) => {
    const g = drag.current;
    if (!g) return;
    g.acc += g.y - e.clientY;
    g.y = e.clientY;
    const step = g.id.startsWith('pot.') ? 3 : 12;                           // pixels per click
    const clicks = Math.trunc(g.acc / step);
    if (clicks !== 0) { g.acc -= clicks * step; turnKnob(g.id, clicks); }
  };
  const onKnobKey = (e: ReactKeyboardEvent<HTMLElement>, id: string) => {
    const d = e.key === 'ArrowUp' || e.key === 'ArrowRight' ? 1 : e.key === 'ArrowDown' || e.key === 'ArrowLeft' ? -1 : 0;
    if (d) { e.preventDefault(); e.stopPropagation(); turnKnob(id, d); }
  };

  const onButtonDown = (e: ReactPointerEvent<HTMLElement>, id: string) => {
    if (e.button === 2) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    if (latched.current.delete(id)) e.currentTarget.classList.remove('is-latched');
    press(id, true);
  };
  const onButtonUp = (id: string) => { if (!latched.current.has(id)) press(id, false); };
  /** Right-click latches a button / key down (hold it for a chord or a shift combination); click it again to release. */
  const onLatch = (e: { preventDefault(): void; currentTarget: HTMLElement }, id: string) => {
    e.preventDefault();
    if (latched.current.has(id)) { latched.current.delete(id); e.currentTarget.classList.remove('is-latched'); press(id, false); }
    else { latched.current.add(id); e.currentTarget.classList.add('is-latched'); press(id, true); }
  };

  // computer keyboard: note keys and control shortcuts while the stage has focus
  const codesDown = useRef(new Map<string, string>());
  /** Reserve number keys for wheel controls and Q/W for octave buttons before translating note shortcuts. */
  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if(wheelControls[e.code]) { e.preventDefault(); wheelKeys.current.add(e.code); return; }
    if(e.code==='KeyQ'||e.code==='KeyW') { e.preventDefault(); if(!e.repeat){const id=e.code==='KeyQ'?'button.OCT_UP':'button.OCT_DOWN';codesDown.current.set(e.code,id);press(id,true);}return; }
    const note = computerKeyToControl(e.code), action = COMPUTER_KEY_CONTROLS[e.code];
    if (!note && !action) return;
    e.preventDefault();
    if (note) { if (!e.repeat) { codesDown.current.set(e.code, note); press(note, true); } }
    else if (action!.action === 'hold') { if (!e.repeat) { codesDown.current.set(e.code, action!.control); press(action!.control, true); } }
    else turnKnob(action!.control, action!.control.startsWith('pot.') ? Math.sign(action!.value ?? 1) : action!.value ?? 1);
  };
  /** Release both wheel modifiers and pressed firmware buttons, including octave controls. */
  const onKeyUp = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    wheelKeys.current.delete(e.code);
    const id = codesDown.current.get(e.code);
    if (id) { codesDown.current.delete(e.code); press(id, false); }
  };
  /** Clear modifiers and release keys when focus leaves or the device view unmounts. */
  const releaseAll = () => { wheelKeys.current.clear(); for (const id of codesDown.current.values()) press(id, false); codesDown.current.clear(); };
  useEffect(()=>{window.addEventListener('blur',releaseAll);return()=>{window.removeEventListener('blur',releaseAll);releaseAll();};},[]);

  const faceStyle: CSSProperties = { width: (compact?240:PANEL.width) * scale, height: (compact?240:PANEL.height) * scale, fontSize: Math.max(7, 20 * scale) };
  const panelControls = tier !== 'hardware';
  return (
    <div ref={stageRef} className={cx('twin-stage',compact&&'twin-compact', className)} style={compact?{position:'absolute',inset:0,width:'100%',height:'100%',overflow:'hidden'}:undefined} tabIndex={0} onPointerDown={compact?()=>stageRef.current?.focus():undefined} onKeyDown={onKeyDown} onKeyUp={onKeyUp} onBlur={releaseAll} data-testid="twin-stage" aria-label="Virtual FM-1" title="Z to /: white piano keys. A to ': black piano keys. Q: octave +; W: octave −. Hold 1–4 and wheel: Master, Select, Presets, Algorithm. Hold 5–8 and wheel: Knobs 1–4. Alt: PiP controls.">
      <div ref={faceRef} className="twin-face" style={faceStyle} data-testid="twin-face" data-status={status} data-controls={panelControls ? 'on' : 'off'}>
        <div className="twin-tray" style={place({ x: 50, y: 388, w: 260, h: 64 })} />
        <div className="twin-tray" style={place({ x: 896, y: 222, w: 360, h: 160 })} />
        <div className="twin-tray" style={place({ x: 34, y: 562, w: 1212, h: 236 })} />
        <div className="twin-bezel" style={place(PANEL.bezel)} />
        <canvas ref={canvasRef} className="twin-lcd" width={LCD_WIDTH} height={LCD_HEIGHT} style={compact?{left:0,top:0,width:'100%',height:'100%'}:place(PANEL.lcd)} data-testid="twin-lcd" />
        {SHAPES.map((s) => {
          const binding = FM1_CONTROL_BINDINGS.find((b) => b.id === s.id)!;
          if (s.kind === 'encoder' || s.kind === 'pot') {
            return (
              <div key={s.id}>
                <span className="twin-knob-label" style={{ left: pct(s.x + s.w / 2, PANEL.width), top: pct(s.y - 22, PANEL.height) }}>{s.label}</span>
                <div
                  className={cx('twin-ctl', 'twin-knob', s.kind === 'pot' && 'is-pot')} style={place(s)} role="slider" tabIndex={0}
                  aria-label={s.kind === 'pot' ? `${s.label} pot` : `${s.label} encoder`} aria-valuenow={0} title={`${s.label} — drag up/down, mouse wheel or arrow keys`}
                  data-control-id={s.id} data-knob={s.kind} data-testid={`twin-ctl-${s.id}`}
                  onPointerDown={(e) => onKnobDown(e, s.id)} onPointerMove={onKnobMove} onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }}
                  onKeyDown={(e) => onKnobKey(e, s.id)}
                >
                  <span className="twin-knob-mark" data-mark={s.id} />
                </div>
              </div>
            );
          }
          const shortcut = SHORTCUT_OF[s.id];
          return (
            <button
              key={s.id} type="button" className={cx('twin-ctl', s.kind === 'key' ? 'twin-key' : 'twin-btn', s.black && 'is-black')} style={place(s)}
              aria-label={s.kind === 'key' ? `Key ${s.label}` : `${s.label} button`} title={`${s.label}${shortcut ? ` (${shortcut})` : ''} — right-click to hold`}
              data-control-id={s.id} data-testid={`twin-ctl-${s.id}`}
              onPointerDown={(e) => onButtonDown(e, s.id)} onPointerUp={() => onButtonUp(s.id)} onPointerCancel={() => onButtonUp(s.id)} onContextMenu={(e) => onLatch(e, s.id)}
              onKeyDown={(e) => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) { e.preventDefault(); e.stopPropagation(); press(s.id, true); } }}
              onKeyUp={(e) => { if (e.key === ' ' || e.key === 'Enter') { e.stopPropagation(); press(s.id, false); } }}
            >
              {binding.led !== undefined ? <i className="twin-led" data-led={binding.led} /> : null}
              {s.kind === 'button' ? s.label : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Tier badge, source picker
// ---------------------------------------------------------------------------------------------

/** The fidelity tier, always visible, with what it does not model / prove on hover or focus. */
export function TierBadge({ info, notes }: { info: TierInfo | null; notes?: string[] }) {
  if (!info) return <Badge tone="muted" title="No session is running">no session</Badge>;
  const tone = info.tier === 'binary-emu' ? 'accent' : info.tier === 'hardware' ? 'ok' : 'warn';
  return (
    <span className="twin-tier" tabIndex={0} data-testid="twin-tier" data-tier={info.tier}>
      <Badge tone={tone}>{info.tier} · {info.label}</Badge>
      <div className="twin-tier-pop" role="tooltip">
        <h4>{info.label}</h4>
        <div>{info.summary}</div>
        <h4>This is not evidence of</h4>
        <ul>{info.doesNotProve.map((t) => <li key={t}>{t}</li>)}</ul>
        {info.unmodelled.length ? <h4>{info.tier === 'hardware' ? 'Not reachable over the cable' : 'Not modelled'} ({info.unmodelled.length})</h4> : null}
        <ul>{info.unmodelled.map((u) => <li key={u.id}><b>{u.peripheral}</b> — {u.effect} <span className="twin-src">[{u.source}]</span></li>)}</ul>
        {info.tier === 'binary-emu' ? (<><h4>Snapshots</h4><div>{SNAPSHOT_LIMITS.captures[0]}. Not captured: {SNAPSHOT_LIMITS.doesNotCapture.join('; ')}.</div></>) : null}
        {notes?.length ? (<><h4>This session</h4><ul>{notes.map((n) => <li key={n}>{n}</li>)}</ul></>) : null}
      </div>
    </span>
  );
}

interface Sources {
  cached?: CacheView['items'];
  project: { name: string; buildPackages: { path: string }[]; graphs: number; screens: number } | null;
  library: { id: string; name: string; versions: string[] }[];
  tiers: { tier: string; label: string; available: boolean; reason: string | null }[];
}
/** Encode an active engine source for the source picker; byte imports keep their local-file option. */
export const encodeSource = (s: TwinSourceRef | null): string => (!s ? '' : s.kind === 'project-sim' ? 'sim' : s.kind === 'project-build' ? 'build' : s.kind === 'library' ? `lib:${s.firmwareId}@${s.version ?? ''}` : s.kind === 'file' ? `file:${s.path}` : 'bytes');
function decodeSource(value: string): TwinSourceRef | null {
  if (value === 'sim') return { kind: 'project-sim' };
  if (value === 'build') return { kind: 'project-build' };
  if (value.startsWith('lib:')) { const at = value.lastIndexOf('@'); return { kind: 'library', firmwareId: value.slice(4, at), version: value.slice(at + 1) || undefined }; }
  if (value.startsWith('file:')) return { kind: 'file', path: value.slice(5) };
  return null;
}

/** Load current Twin sources and local mirrored versions; never wait on an SMB server to show the picker. */
export function useSources(): { sources: Sources | null; error: string | null; reload: () => void } {
  const [sources, setSources] = useState<Sources | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const meta = useProjectMeta();
  useEffect(() => {
    let alive = true;
    Promise.all([callTool<Sources>('twin.sources'),callTool<CacheView>('hub.cache.list').catch(()=>null)]).then(([s,cache]) => { if (alive) { setSources({...s,cached:cache?.items}); setError(null); } }, (err) => { if (alive) setError(errorText(err)); });
    return () => { alive = false; };
  }, [tick, meta.path, meta.open]);
  return { sources, error, reload: () => setTick((t) => t + 1) };
}

/** Source picker: project previews/builds, grouped library and mirrored cache versions, file opening and shared-cache management. Original binaries remain the default. Converted Wasm requires its own explicit picker and is labeled separately; the Hub conversion portal needs source and may require sign-in. No selection flashes hardware. */
export function SourcePicker({ value, onChange }: { value: string; onChange: (value: string, ref: TwinSourceRef) => void }) {
  const { sources, error, reload } = useSources();
  const sourceLabel = useTwin(state => state.sourceLabel);
  const starter = useProjectSelector(p => p.settings.starter as {kind?:string; name?:string} | undefined, undefined);
  const original = starter?.kind === 'source';
  const [booting, setBooting] = useState(false);
  const bootOriginal = async () => {
    setBooting(true);
    try { await callTool('twin.live.stop'); await callTool('project.source.boot'); reload(); }
    catch (err) { toast.error('Firmware could not start', errorText(err)); }
    finally { setBooting(false); }
  };
  const fileRef = useRef<HTMLInputElement>(null), wasmRef = useRef<HTMLInputElement>(null);
  const options = useMemo(() => {
    const out: { value: string; label: string; disabled?: boolean;group?:string }[] = [{ value: '', label: 'Choose what to run…', disabled: true }];
    const sim = sources?.tiers.find((t) => t.tier === 'project-sim');
    if (original) out.push({value:'original', label:`Original firmware — ${starter?.name ?? 'template'}`});
    out.push({ value: 'sim', label: `${original ? 'Recovered layouts (partial preview)' : 'Project simulation'}${sources?.project ? ` — ${sources.project.name}` : ''}${sim && !sim.available ? ` (${sim.reason})` : ''}`, disabled: !sources?.project });
    out.push({ value: 'build', label: `Project build output${sources?.project?.buildPackages.length ? '' : ' (no .fwsc under build/)'}`, disabled: !sources?.project?.buildPackages.length });
    for (const fw of sources?.library ?? []) for (const v of fw.versions) out.push({ value: `lib:${fw.id}@${v}`, label: `${fw.name} ${v}`,group:`Downloaded firmware / ${fw.name}` });
    const seen=new Set<string>();for(const entry of sources?.cached??[]){if(entry.kind!=='firmware'||seen.has(entry.path))continue;seen.add(entry.path);out.push({value:`file:${entry.path}`,label:`${entry.name} ${entry.version} (${entry.sha256.slice(0,8)})`,group:'Local / shared cached firmware'});}
    if ((value === 'bytes' || value.startsWith('file:'))&&!out.some(option=>option.value===value)) out.push({ value, label: sourceLabel ?? 'local file' });
    out.push({value:'cache',label:'Browse / sync firmware cache…'});
    out.push({ value: 'open', label: 'Open a .fwsc file…' });
    out.push({ value: 'wasm', label: 'Play converted FM-1 .wasm...' });
    out.push({ value: 'convert', label: 'Convert firmware source (Hub)...' });
    return out;
  }, [sources, value, original, starter?.name, sourceLabel]);
  return (
    <>
      <Select
        value={value} options={options} disabled={booting} aria-label="Twin source" data-testid="twin-source" title={error ?? 'What the Twin runs'}
        onChange={(v) => { if(v==='wasm')wasmRef.current?.click();else if(v==='convert')void callTool('hub.portal.open',{page:'convert'}).catch(err=>toast.error('Conversion portal',errorText(err)));else if(v==='cache')useDialog.getState().show('twin.firmwareCache',{onPick:(path:string)=>onChange(`file:${path}`,{kind:'file',path}),onRefresh:reload});else if (v === 'original') void bootOriginal(); else if (v === 'open') fileRef.current?.click(); else { const ref = decodeSource(v); if (ref) onChange(v, ref); } }}
      />
      {original && <Button disabled={booting} data-testid="twin-run-original" onClick={()=>void bootOriginal()}>{booting ? 'Loading firmware…' : 'Run firmware'}</Button>}
      <input
        ref={fileRef} type="file" accept=".fwsc" hidden data-testid="twin-open-file"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void file.arrayBuffer().then((buf) => onChange('bytes', { kind: 'bytes', label: file.name, data: new Uint8Array(buf) }));
        }}
      />
      <input ref={wasmRef} type="file" accept=".wasm" hidden data-testid="twin-open-wasm" aria-label="Open compatible converted FM-1 WebAssembly"
        onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(file){if(file.size>32*1024*1024){toast.error('Converted firmware','Maximum file size is 32 MiB.');return;}void file.arrayBuffer().then(buf=>onChange('bytes',{kind:'bytes',label:file.name,data:new Uint8Array(buf),format:'vibe-wasm'})).catch(err=>toast.error('Read converted firmware',errorText(err)));}}}/>
      <IconButton label="Refresh sources" onClick={reload}><RefreshCw size={14} /></IconButton>
    </>
  );
}

// ---------------------------------------------------------------------------------------------
// TwinPanel
// ---------------------------------------------------------------------------------------------

/** Show processing load, changed LCD submissions and latency; a static screen legitimately has zero updates. */
function PerfReadout() {
  const perf = useTwin((s) => s.perf);
  const status = useTwin((s) => s.status);
  const tier = useTwin((s) => s.tier);
  const shared = useTwin((s) => s.shared);
  if (status !== 'running') return <span className="twin-perf" data-testid="twin-perf">not running</span>;
  const headroom = perf.load > 0.001 ? 1 / perf.load : null;
  return (
    <span className="twin-perf" data-testid="twin-perf" title={`Processing load (wall time used per quantum); capacity = 1 / load estimates processing headroom, not measured playback speed.\nUnderruns: renders that came back short of firmware audio. Overloads: quanta that took longer than their own duration.\nThrottled: quanta whose emulation budget the load guard cut.\nShared memory channel: ${shared ? 'SharedArrayBuffer' : 'postMessage fallback'}.`}>
      load <b className={cx(perf.overloaded && 'is-bad')}>{Math.round(perf.load * 100)}%</b>
      {' · '}<span title="Changed firmware images submitted to the canvas per second, measured over at least one second. Static screens can read zero. This is not your monitor refresh rate.">LCD <b>{Math.round(perf.displayHz)}</b>/s</span>
      {headroom ? <> · <b>{headroom >= 10 ? Math.round(headroom) : headroom.toFixed(1)}×</b> capacity</> : null}
      {' · '}underruns <b className={cx(perf.underruns > 0 && 'is-bad')}>{perf.underruns}</b>
      {perf.overloads ? <> · overloads <b className="is-bad">{perf.overloads}</b></> : null}
      {perf.throttled ? <> · throttled <b className="is-bad">{perf.throttled}</b></> : null}
      {tier === 'binary-emu' && perf.starved ? <> · fw starved <b className="is-bad">{perf.starved}</b></> : null}
      {' · '}latency <b>{perf.roundTripMs === null ? 'unknown' : `${Math.round(perf.roundTripMs)} ms`}</b>
      {perf.halted ? <> · <b className="is-bad">HALTED</b></> : null}
    </span>
  );
}

function SnapshotControls() {
  const tier = useTwin((s) => s.tier);
  const [list, setList] = useState<{ name: string; firmware: string | null }[]>([]);
  const [selected, setSelected] = useState('');
  const refresh = useCallback(() => { callTool<{ snapshots: { name: string; firmware: string | null }[] }>('twin.snapshot.list').then((r) => setList(r.snapshots.filter((s) => s.name)), () => undefined); }, []);
  useEffect(refresh, [refresh, tier]);
  const disabled = tier !== 'binary-emu';
  const title = disabled ? 'Snapshots are flash images: only the binary-emu tier has flash.' : `Save the flash image. ${SNAPSHOT_LIMITS.doesNotCapture[0]}.`;
  return (
    <>
      <IconButton label="Save snapshot (flash image)" title={title} disabled={disabled} data-testid="twin-snapshot-save"
        onClick={() => run(engine().snapshotSave(`snap-${Date.now().toString(36)}`).then((r) => { refresh(); return r; }), (r) => `Snapshot saved: ${(r as { path: string }).path}`)}><Save size={14} /></IconButton>
      <Select value={selected} options={[{ value: '', label: 'snapshots…' }, ...list.map((s) => ({ value: s.name, label: `${s.name}${s.firmware ? ` · ${s.firmware}` : ''}` }))]} onChange={setSelected} disabled={disabled || !list.length} aria-label="Snapshot" title="Saved snapshots (flash images) of this firmware" style={{ maxWidth: 130 }} />
      <IconButton label="Restore snapshot (reboots with the saved flash)" disabled={disabled || !selected} data-testid="twin-snapshot-restore"
        onClick={() => run(engine().snapshotRestore(selected), () => `Restored "${selected}": the firmware was rebooted with the saved flash`)}><History size={14} /></IconButton>
    </>
  );
}

function TransportControls() {
  const t = useTwin((s) => s.transport);
  const running = useTwin((s) => s.status === 'running');
  return (
    <>
      <IconButton label={t.playing ? 'Stop transport' : 'Start transport (sequencer, metronome, clock)'} active={t.playing} disabled={!running} data-testid="twin-transport"
        onClick={() => engine().transport(t.playing ? 'stop' : 'start')}>{t.playing ? <Square size={13} /> : <Play size={13} />}</IconButton>
      <NumberInput value={t.bpm} min={20} max={400} step={1} unit="bpm" aria-label="Tempo" title={t.followedBpm ? `Following external clock (${t.followedBpm} bpm)` : 'Tempo'} onChange={(v) => engine().setTransport({ bpm: v })} className="twin-bpm" />
      <IconButton label="Metronome" active={t.metronome} onClick={() => engine().setTransport({ metronome: !t.metronome })}><Timer size={14} /></IconButton>
    </>
  );
}

/** The power / source / tier row shared by the panel and the workbench tab. */
function DeviceToolbar({ fixedSource }: { fixedSource?: ReactNode }) {
  const status = useTwin((s) => s.status);
  const tier = useTwin((s) => s.tier);
  const tierInfo = useTwin((s) => s.tierInfo);
  const notes = useTwin((s) => s.notes);
  const source = useTwin((s) => s.source);
  const mhz = useTwin((s) => s.mhz);
  const jit = useTwin((s) => s.jit);
  const recA = useTwin((s) => s.recordingAudio);
  const recM = useTwin((s) => s.recordingMidi);
  const recSeconds = useTwin((s) => s.recordedSeconds);
  const [choice, setChoice] = useState<{ value: string; ref: TwinSourceRef } | null>(null);
  useEffect(() => { setChoice(null); }, [source]);
  const running = status === 'running', starting = status === 'starting';
  const selected = choice?.value ?? encodeSource(source);
  const start = (ref: TwinSourceRef | null, opts: { mhz?: number; jit?: boolean } = {}) => { if (ref) run(engine().start(ref, opts)); };
  return (
    <div className="fm-toolbar twin-toolbar" data-testid="twin-toolbar">
      {fixedSource ?? <SourcePicker value={selected} onChange={(value, ref) => { setChoice({ value, ref }); if (running) start(ref); }} />}
      <IconButton label={running ? 'Power off' : 'Power on'} variant={running ? 'default' : 'primary'} active={running} disabled={starting || (!running && !choice && !source)} data-testid="twin-power"
        onClick={() => { if (running) void engine().stop(); else start(choice?.ref ?? source); }}><Power size={14} /></IconButton>
      <IconButton label="Reset (power cycle; Shift-click: factory reset, forgets the flash)" disabled={!running} data-testid="twin-reset" onClick={(e) => run(engine().reset(e.shiftKey))}><RotateCcw size={14} /></IconButton>
      <TierBadge info={tierInfo} notes={notes} />
      {tier === 'binary-emu' || (!tier && selected !== 'sim') ? (
        <>
          <Select value={String(mhz)} options={CLOCKS.map((c) => ({ value: String(c), label: `${c} MHz` }))} aria-label="Emulated CPU clock" title="Emulated CPU clock. The chip's nominal clock is 240 MHz; lower clocks cost less host CPU, and a firmware that needs more starves." style={{ width: 86 }}
            onChange={(v) => { useTwin.setState({ mhz: Number(v) }); if (running && source) start(source, { mhz: Number(v) }); }} />
          <Checkbox checked={jit} label="JIT" title="Block JIT: same results, less CPU. Off: the audio thread never allocates." onChange={(v) => { useTwin.setState({ jit: v }); if (running && source) start(source, { jit: v }); }} />
        </>
      ) : null}
      <span className="fm-toolbar-sep" />
      <TransportControls />
      <span className="fm-toolbar-sep" />
      <SnapshotControls />
      <IconButton label="Screenshot (PNG into reports/twin/screenshots)" disabled={!running} data-testid="twin-screenshot" onClick={() => run(engine().screenshot(2), (r) => `Screenshot saved: ${(r as { path: string }).path}`)}><Camera size={14} /></IconButton>
      <IconButton label={recA ? `Stop recording audio (${recSeconds.toFixed(1)} s)` : 'Record audio (WAV into reports/twin/audio)'} variant={recA ? 'danger' : 'ghost'} active={recA} disabled={!running} data-testid="twin-record-audio"
        onClick={() => { if (recA) run(engine().stopAudioRecording(), (r) => (r ? `Audio saved: ${(r as { path: string }).path}` : 'Nothing was recorded')); else engine().startAudioRecording(); }}><Circle size={13} /></IconButton>
      <IconButton label={recM ? 'Stop recording MIDI' : 'Record MIDI (.mid into reports/twin/midi)'} variant={recM ? 'danger' : 'ghost'} active={recM} data-testid="twin-record-midi"
        onClick={() => { if (recM) run(engine().stopMidiRecording(), (r) => (r ? `MIDI saved: ${(r as { path: string }).path}` : 'No MIDI was recorded')); else engine().startMidiRecording(); }}><Music size={14} /></IconButton>
      <span className="fm-spacer" />
      <PerfReadout />
    </div>
  );
}

function StatusOverlay() {
  const status = useTwin((s) => s.status);
  const error = useTwin((s) => s.error);
  const label = useTwin((s) => s.sourceLabel);
  const audioState = useTwin((s) => s.audioState);
  if (status === 'running') {
    if (audioState === 'suspended') return <div className="twin-overlay" data-testid="twin-overlay"><div>Audio is suspended by the browser's autoplay policy.</div><Button variant="primary" onClick={() => void engine().ensureAudio()}>Enable audio</Button></div>;
    return error ? <div className="twin-notes twin-notes-float" data-testid="twin-error">{error}</div> : null;
  }
  return (
    <div className="twin-overlay" data-testid="twin-overlay">
      {status === 'starting' ? <div>Booting{label ? ` ${label}` : ''}…</div> : <div className="fm-muted">The virtual FM-1 is off. Choose a source and power it on.</div>}
      {error ? <div className="twin-overlay-error" data-testid="twin-error">{error}</div> : null}
    </div>
  );
}

/** Center panel: the virtual FM-1. */
export function TwinPanel() {
  const notes = useTwin((s) => s.notes);
  const running = useTwin((s) => s.status === 'running');
  return (
    <div className="twin-root" data-testid="twin-panel">
      <DeviceToolbar />
      {running && notes.length ? <div className="twin-notes" data-testid="twin-notes">{notes.join(' · ')}</div> : null}
      <div style={{ position: 'relative', flex: '1 1 0', minHeight: 0, display: 'flex' }}>
        <TwinDeviceView />
        <StatusOverlay />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// TwinIoPanel: MIDI
// ---------------------------------------------------------------------------------------------

const CHANNELS = [{ value: '0', label: 'omni' }, ...Array.from({ length: 16 }, (_, i) => ({ value: String(i + 1), label: `ch ${i + 1}` }))];

function MidiTab() {
  const midi = useTwin((s) => s.midi);
  const monitor = useTwin((s) => s.monitor);
  const paused = useTwin((s) => s.monitorPaused);
  const learn = useTwin((s) => s.learn);
  const timeline = useTwin((s) => s.timeline);
  const running = useTwin((s) => s.status === 'running');
  const fileRef = useRef<HTMLInputElement>(null);
  const monitorRef = useRef<HTMLDivElement>(null);
  useEffect(() => { void engine().initMidi(); }, []);
  useEffect(() => { const el = monitorRef.current; if (el && !paused) el.scrollTop = el.scrollHeight; }, [monitor, paused]);
  return (
    <div className="twin-grid">
      <div className="fm-col">
        <div className="fm-section-title">MIDI inputs → Twin</div>
        {midi.access !== 'granted' ? (
          <div className="twin-help" data-testid="twin-midi-access">
            {midi.access === 'pending' ? 'Asking for MIDI access…' : midi.error ?? 'MIDI access has not been requested yet.'}{' '}
            <Button onClick={() => void engine().initMidi()} title="Ask for Web MIDI access (ports appear and disappear without a restart)">Enable MIDI</Button>
          </div>
        ) : midi.inputs.length === 0 ? <div className="twin-help">No MIDI input is connected. Plug in a keyboard / controller: it appears here without a restart.</div> : (
          <table className="twin-table" data-testid="twin-midi-inputs">
            <thead><tr><th>Port</th><th>To Twin</th><th>Channel</th><th title="Follow this port's MIDI clock and start / stop / continue">Clock</th></tr></thead>
            <tbody>
              {midi.inputs.map((i) => (
                <tr key={i.id} className={cx(!i.connected && 'fm-muted')}>
                  <td title={`${i.manufacturer} ${i.id}`}>{i.name}{i.connected ? '' : ' (disconnected)'}</td>
                  <td><Checkbox checked={i.route.enabled} onChange={(v) => engine().setInputRoute(i.id, { enabled: v })} aria-label={`Route ${i.name} to the Twin`} title={`Play the Twin from ${i.name}`} /></td>
                  <td><Select value={String(i.route.channel)} options={CHANNELS} onChange={(v) => engine().setInputRoute(i.id, { channel: Number(v) })} aria-label={`Channel filter of ${i.name}`} title={`Only pass this MIDI channel from ${i.name} (omni = all)`} /></td>
                  <td><Checkbox checked={i.followClock} onChange={(v) => engine().setInputRoute(i.id, { followClock: v })} aria-label={`Follow clock from ${i.name}`} title={`Follow MIDI clock and start / stop from ${i.name}`} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <div className="fm-section-title">MIDI outputs ← Twin</div>
        {midi.outputs.length === 0 ? <div className="twin-help">No MIDI output is available.</div> : (
          <table className="twin-table" data-testid="twin-midi-outputs">
            <thead><tr><th>Port</th><th title="Sequencer, MIDI-file and on-screen keyboard notes">Notes</th><th title="MIDI clock and start / stop / continue from the Twin's transport">Clock</th></tr></thead>
            <tbody>
              {midi.outputs.map((o) => (
                <tr key={o.id} className={cx(!o.connected && 'fm-muted')}>
                  <td title={`${o.manufacturer} ${o.id}`}>{o.name}</td>
                  <td><Checkbox checked={o.sendNotes} onChange={(v) => engine().setOutputRoute(o.id, { sendNotes: v })} aria-label={`Send notes to ${o.name}`} title={`Send sequencer, MIDI-file and keyboard notes to ${o.name}`} /></td>
                  <td><Checkbox checked={o.sendClock} onChange={(v) => { engine().setOutputRoute(o.id, { sendClock: v }); if (v) engine().setTransport({ sendClock: true }); }} aria-label={`Send clock to ${o.name}`} title={`Send the Twin's MIDI clock and transport to ${o.name}`} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <div className="twin-help">
          <b>DAWs (Bitwig, Ableton, …):</b> fBox cannot create OS MIDI ports. Install a loopback port — loopMIDI (Windows), the IAC Driver (macOS), an ALSA virtual port (Linux) — and enable it above: as an input to play the Twin from the DAW, as an output to send the Twin's sequencer, keyboard and clock to it. For audio, select an audio loopback device as the output on the Audio tab. Network MIDI is not implemented; a network-MIDI driver of the OS shows up here as a normal port.
        </div>
      </div>
      <div className="fm-col">
        <div className="fm-row">
          <span className="fm-section-title fm-grow">Monitor</span>
          <Button onClick={() => (learn.active ? engine().cancelLearn() : engine().startLearn())} active={learn.active} data-testid="twin-midi-learn" title="MIDI learn: the next CC / note / program / bend from an enabled input is reported to the panel that asked">{learn.active ? 'Move a control…' : 'MIDI learn'}</Button>
          <IconButton label={paused ? 'Resume monitor' : 'Pause monitor'} active={paused} onClick={() => engine().pauseMonitor(!paused)}>{paused ? <Play size={13} /> : <Pause size={13} />}</IconButton>
          <IconButton label="Clear monitor" onClick={() => engine().clearMonitor()}><Trash2 size={13} /></IconButton>
        </div>
        {learn.last ? <div className="twin-kv" data-testid="twin-learned">learned: {learn.last.kind} {learn.last.kind === 'pitchBend' ? '' : learn.last.number} on channel {learn.last.channel}</div> : null}
        <div className="twin-monitor" ref={monitorRef} data-testid="twin-midi-monitor">
          {monitor.length === 0 ? <div className="fm-muted">No MIDI yet.</div> : monitor.map((m) => (
            <div key={m.n} className={cx(m.direction === 'out' && 'is-out')}>{(m.timeMs / 1000).toFixed(3).padStart(9)} {m.direction === 'in' ? '→' : '←'} {m.port.slice(0, 14).padEnd(14)} {m.channel ? `ch${String(m.channel).padStart(2)}` : '    '} {m.text} <span className="fm-muted">[{m.hex}]</span></div>
          ))}
        </div>
        <div className="fm-section-title">Standard MIDI File</div>
        <div className="fm-row">
          <Button icon={<FolderOpen size={13} />} onClick={() => fileRef.current?.click()} title="Load a Standard MIDI File for playback">Load .mid…</Button>
          <input ref={fileRef} type="file" accept=".mid,.midi" hidden data-testid="twin-midi-file" onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) void file.arrayBuffer().then((buf) => { try { const r = engine().loadMidiFile(new Uint8Array(buf), file.name); toast(`${file.name}: ${r.events} events, ${r.seconds.toFixed(1)} s`, { kind: 'ok' }); } catch (err) { toast(errorText(err), { kind: 'error' }); } });
          }} />
          <Button icon={timeline?.playing ? <Square size={13} /> : <Play size={13} />} disabled={!timeline || !running} onClick={() => engine().playMidiFile(!timeline?.playing)} data-testid="twin-midi-play" title="Play / stop the loaded MIDI file (scheduled sample-accurately in the worklet)">{timeline?.playing ? 'Stop' : 'Play'}</Button>
          <span className="fm-muted fm-ellipsis">{timeline ? `${timeline.name} · ${timeline.seconds.toFixed(1)} s` : 'no file loaded'}</span>
        </div>
        <div className="twin-help">Playback is scheduled sample-accurately inside the audio worklet. Recording (the ♪ button on the device toolbar) captures everything sent to the Twin and writes a .mid into reports/twin/midi.</div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// TwinIoPanel: audio
// ---------------------------------------------------------------------------------------------

function useCanvas(height: number): { ref: RefObject<HTMLCanvasElement | null>; get: () => { ctx: CanvasRenderingContext2D; w: number; h: number } | null } {
  const ref = useRef<HTMLCanvasElement>(null);
  const cache = useRef<{ ctx: CanvasRenderingContext2D; w: number; h: number } | null>(null);
  const get = () => {
    const c = ref.current;
    if (!c) return null;
    const w = Math.max(50, c.clientWidth | 0);
    if (!cache.current || cache.current.w !== w) {
      c.width = w; c.height = height;
      const ctx = c.getContext('2d');
      cache.current = ctx ? { ctx, w, h: height } : null;
    }
    return cache.current;
  };
  return { ref, get };
}

const dbToX = (db: number, w: number): number => Math.max(0, Math.min(1, (db + 60) / 60)) * w;
const lin2db = (v: number): number => (v > 1e-6 ? 20 * Math.log10(v) : -120);

/** Peak / RMS / hold bars for a stereo pair, read from a Float32Array of meter slots. */
function drawMeters(g: { ctx: CanvasRenderingContext2D; w: number; h: number }, peakL: number, peakR: number, rmsL: number, rmsR: number, holdL: number, holdR: number, colors: { ok: string; warn: string; danger: string; grid: string }): void {
  const { ctx, w, h } = g;
  ctx.clearRect(0, 0, w, h);
  const bar = (y: number, peak: number, rms: number, hold: number) => {
    const bh = h / 2 - 3;
    ctx.fillStyle = colors.grid; ctx.fillRect(0, y, w, bh);
    ctx.fillStyle = colors.ok; ctx.globalAlpha = 0.45; ctx.fillRect(0, y, dbToX(lin2db(peak), w), bh);
    ctx.globalAlpha = 1; ctx.fillRect(0, y, dbToX(lin2db(rms), w), bh);
    const hx = dbToX(lin2db(hold), w);
    ctx.fillStyle = hold >= 0.999 ? colors.danger : hold > 0.5 ? colors.warn : colors.ok;
    ctx.fillRect(Math.max(0, hx - 2), y, 2, bh);
  };
  bar(1, peakL, rmsL, holdL);
  bar(h / 2 + 2, peakR, rmsR, holdR);
  ctx.fillStyle = colors.danger; ctx.fillRect(dbToX(-0.01, w) - 1, 0, 1, h);
}

function AudioTab() {
  const gain = useTwin((s) => s.gain);
  const muted = useTwin((s) => s.muted);
  const sinkId = useTwin((s) => s.sinkId);
  const perf = useTwin((s) => s.perf);
  const audioState = useTwin((s) => s.audioState);
  const shared = useTwin((s) => s.shared);
  const running = useTwin((s) => s.status === 'running');
  const [outputs, setOutputs] = useState<{ id: string; label: string }[]>([]);
  const meter = useCanvas(26), scope = useCanvas(90), spectrum = useCanvas(90);
  const buf = useRef({ scope: new Float32Array(1024), fft: new Float32Array(2048), db: new Float32Array(1024), re: new Float32Array(2048), im: new Float32Array(2048), smooth: new Float32Array(1024).fill(-120), colors: null as null | { ok: string; warn: string; danger: string; grid: string; accent: string; muted: string } });
  useEffect(() => { void engine().listAudioOutputs().then(setOutputs, () => undefined); }, [audioState]);
  useFrame(() => {
    const b = buf.current, e = engine();
    b.colors ??= { ok: cssColor('--fm-ok', '#3fb97a'), warn: cssColor('--fm-warn', '#e0a33a'), danger: cssColor('--fm-danger', '#e5534b'), grid: cssColor('--fm-panel-3', '#2a2f38'), accent: cssColor('--fm-accent', '#4c9bf5'), muted: cssColor('--fm-faint', '#5d6471') };
    const m = e.meters();
    const gm = meter.get();
    if (gm) drawMeters(gm, m ? m[M.PEAK_L]! : 0, m ? m[M.PEAK_R]! : 0, m ? m[M.RMS_L]! : 0, m ? m[M.RMS_R]! : 0, m ? m[M.HOLD_L]! : 0, m ? m[M.HOLD_R]! : 0, b.colors);
    const gs = scope.get();
    if (gs) {
      e.readScope(b.scope);
      const { ctx, w, h } = gs;
      ctx.clearRect(0, 0, w, h);
      ctx.strokeStyle = b.colors.grid; ctx.beginPath(); ctx.moveTo(0, h / 2); ctx.lineTo(w, h / 2); ctx.stroke();
      // start at a rising zero crossing so a steady tone stands still
      let start = 0;
      for (let i = 1; i < 512; i++) if (b.scope[i - 1]! <= 0 && b.scope[i]! > 0) { start = i; break; }
      ctx.strokeStyle = b.colors.accent; ctx.beginPath();
      for (let x = 0; x < w; x++) { const v = b.scope[start + Math.floor((x * 512) / w)] ?? 0; const y = h / 2 - v * (h / 2 - 2); if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y); }
      ctx.stroke();
    }
    const gp = spectrum.get();
    if (gp) {
      e.readScope(b.fft);
      magnitudeSpectrumDb(b.fft, 0, 2048, b.db, b.re, b.im);
      const { ctx, w, h } = gp;
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = b.colors.accent;
      // log frequency axis 30 Hz .. 20 kHz, -90 .. 0 dB
      for (let x = 0; x < w; x++) {
        const f0 = 30 * Math.pow(20000 / 30, x / w), f1 = 30 * Math.pow(20000 / 30, (x + 1) / w);
        const k0 = Math.max(1, Math.floor((f0 * 2048) / 44100)), k1 = Math.min(1023, Math.max(k0, Math.ceil((f1 * 2048) / 44100)));
        let peak = -120;
        for (let k = k0; k <= k1; k++) if (b.db[k]! > peak) peak = b.db[k]!;
        const xi = Math.min(1023, x);
        b.smooth[xi] = Math.max(peak, b.smooth[xi]! - 1.5);
        const bh = Math.max(0, Math.min(1, (b.smooth[xi]! + 90) / 90)) * h;
        ctx.fillRect(x, h - bh, 1, bh);
      }
    }
  });
  return (
    <div className="twin-grid">
      <div className="fm-col">
        <div className="fm-section-title">Output</div>
        <div className="fm-field"><span className="fm-label">Device</span>
          <Select value={sinkId} options={[{ value: '', label: 'System default' }, ...outputs.filter((o) => o.id && o.id !== 'default').map((o) => ({ value: o.id, label: o.label }))]} aria-label="Audio output device" title="Where the Twin plays (an audio loopback device routes it into a DAW)" data-testid="twin-audio-output"
            onChange={(v) => run(engine().setAudioOutput(v))} />
        </div>
        <div className="fm-field"><span className="fm-label">Master volume</span>
          <Slider value={Math.round(gain * 100)} min={0} max={200} aria-label="Master volume" title="Output volume of the Twin (0–200%)" onChange={(v) => engine().config({ gain: v / 100 })} data-testid="twin-gain" />
        </div>
        <div className="fm-row">
          <Button icon={muted ? <VolumeX size={13} /> : <Volume2 size={13} />} active={muted} onClick={() => engine().config({ muted: !muted })} data-testid="twin-mute" title="Mute the Twin output">{muted ? 'Muted' : 'Mute'}</Button>
          <span className="twin-kv">{Math.round(gain * 100)}% · context {audioState} · 44.1 kHz</span>
        </div>
        <div className="fm-section-title">Level (peak / RMS, −60…0 dBFS)</div>
        <canvas ref={meter.ref} className="twin-canvas" height={26} data-testid="twin-meter" />
        <div className="twin-kv" data-testid="twin-clip">clipped samples: <b className={cx(perf.clipped > 0 && 'twin-clip-bad')} style={perf.clipped > 0 ? { color: 'var(--fm-danger)' } : undefined}>{perf.clipped}</b></div>
      </div>
      <div className="fm-col">
        <div className="fm-section-title">Scope</div>
        <canvas ref={scope.ref} className="twin-canvas" height={90} data-testid="twin-scope" />
        <div className="fm-section-title">Spectrum (30 Hz – 20 kHz, log)</div>
        <canvas ref={spectrum.ref} className="twin-canvas" height={90} data-testid="twin-spectrum" />
      </div>
      <div className="fm-col">
        <div className="fm-section-title">Latency and real-time diagnostics</div>
        <table className="twin-table twin-kv" data-testid="twin-diagnostics">
          <tbody>
            <tr><td>Output latency (AudioContext base + device)</td><td>{perf.outputLatencyMs === null ? 'unknown' : `${perf.outputLatencyMs.toFixed(1)} ms`}</td></tr>
            <tr><td>Control → session (one quantum{running && perf.inputLatencyMs > 5 ? ' + emulator run-ahead' : ''})</td><td>{perf.inputLatencyMs.toFixed(1)} ms</td></tr>
            <tr><td>Round trip (estimate, excludes the firmware's own buffer)</td><td>{perf.roundTripMs === null ? 'unknown' : `${perf.roundTripMs.toFixed(1)} ms`}</td></tr>
            <tr><td>Audio-thread load (smoothed / worst quantum)</td><td>{Math.round(perf.load * 100)}% / {Math.round(perf.loadWorst * 100)}%</td></tr>
            <tr><td>Underruns (short renders)</td><td>{perf.underruns}</td></tr>
            <tr><td>Firmware-side starved buffers</td><td>{perf.starved}</td></tr>
            <tr><td>Overloaded / throttled quanta</td><td>{perf.overloads} / {perf.throttled}</td></tr>
            <tr><td>Late / dropped events · recording frames dropped</td><td>{perf.lateEvents} / {perf.droppedEvents} · {perf.recDropped}</td></tr>
            <tr><td>Audio ↔ UI channel</td><td>{shared ? 'SharedArrayBuffer' : 'postMessage (fallback)'}</td></tr>
          </tbody>
        </table>
        {perf.overloaded ? <div className="twin-help" style={{ color: 'var(--fm-danger)' }}>This machine cannot emulate this firmware in real time at the chosen clock: lower the clock on the device toolbar.</div> : null}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// TwinIoPanel: sequencer, keyboard, hardware device
// ---------------------------------------------------------------------------------------------

function SequencerTab() {
  const seq = useTwin((s) => s.seq);
  const t = useTwin((s) => s.transport);
  const running = useTwin((s) => s.status === 'running');
  const stepsRef = useRef<HTMLDivElement>(null);
  const last = useRef(-2);
  useFrame(() => {
    const now = engine().seqStep();
    if (now === last.current || !stepsRef.current) return;
    const kids = stepsRef.current.children;
    if (last.current >= 0) kids[last.current]?.classList.remove('is-now');
    if (now >= 0) kids[now]?.classList.add('is-now');
    last.current = now;
  });
  const setStep = (i: number, patch: { on?: number; note?: number }) => {
    const on = seq.on.slice(), notes = seq.notes.slice();
    if (patch.on !== undefined) on[i] = patch.on;
    if (patch.note !== undefined) notes[i] = patch.note;
    engine().setSequence({ on, notes });
  };
  return (
    <div className="fm-col">
      <div className="fm-row">
        <Button icon={t.playing ? <Square size={13} /> : <Play size={13} />} variant={t.playing ? 'default' : 'primary'} disabled={!running} onClick={() => engine().transport(t.playing ? 'stop' : 'start')} data-testid="twin-seq-play" title="Start / stop the transport (sequencer, metronome, clock)">{t.playing ? 'Stop' : 'Play'}</Button>
        <Checkbox checked={seq.enabled} label="Sequencer" onChange={(v) => engine().setSequence({ enabled: v })} data-testid="twin-seq-enable" title="Run the step sequencer while the transport plays" />
        <Checkbox checked={t.metronome} label="Metronome" title="Click on every beat while the transport plays" onChange={(v) => engine().setTransport({ metronome: v })} />
        <Checkbox checked={t.sendClock} label="Send MIDI clock" title="24 PPQN clock and start / stop / continue to the Twin and to the outputs with Clock enabled" onChange={(v) => engine().setTransport({ sendClock: v })} />
        <NumberInput value={t.bpm} min={20} max={400} step={1} unit="bpm" aria-label="Tempo" title="Tempo of the sequencer, metronome and MIDI clock" onChange={(v) => engine().setTransport({ bpm: v })} />
        <NumberInput value={seq.length} min={1} max={SEQ_STEPS} step={1} unit="steps" aria-label="Sequence length" title="Number of active steps" onChange={(v) => engine().setSequence({ length: v })} />
        <NumberInput value={seq.channel} min={1} max={16} step={1} unit="ch" aria-label="MIDI channel" title="MIDI channel of the sequencer notes" onChange={(v) => engine().setSequence({ channel: v })} />
        <NumberInput value={Math.round(seq.gate * 100)} min={5} max={100} step={5} unit="% gate" aria-label="Gate length" title="Note length as a fraction of a step" onChange={(v) => engine().setSequence({ gate: v / 100 })} />
      </div>
      <div className="twin-steps" ref={stepsRef} data-testid="twin-steps">
        {seq.on.map((on, i) => (
          <button key={i} type="button" className={cx('twin-step', on ? 'is-on' : null, i >= seq.length && 'fm-muted')} aria-pressed={!!on} aria-label={`Step ${i + 1} ${midiNoteName(seq.notes[i]!)}`} title={`Step ${i + 1}: ${midiNoteName(seq.notes[i]!)} — click to toggle, scroll to change the note`} onClick={() => setStep(i, { on: on ? 0 : 1 })}
            onWheel={(e) => setStep(i, { note: Math.max(0, Math.min(127, seq.notes[i]! + (e.deltaY < 0 ? 1 : -1))) })}>{midiNoteName(seq.notes[i]!)}</button>
        ))}
      </div>
      <div className="twin-help">Click a step to toggle it; scroll over it to change its note. Steps are sixteenth notes, scheduled sample-accurately in the audio worklet and sent to the Twin's MIDI IN (and to outputs with Notes enabled).</div>
    </div>
  );
}

const VK_WHITE = [0, 2, 4, 5, 7, 9, 11];
function KeyboardTab() {
  const [octave, setOctave] = useState(3);
  const [velocity, setVelocity] = useState(100);
  const [channel, setChannel] = useState(1);
  const [cc, setCc] = useState(1);
  const [ccValue, setCcValue] = useState(0);
  const [bend, setBend] = useState(0);
  const [program, setProgram] = useState(0);
  const down = useRef(new Map<number, number>());
  const octaves = 3;
  const keys = useMemo(() => {
    const out: { note: number; black: boolean; left: number; width: number }[] = [];
    const ww = 100 / (octaves * 7);
    for (let o = 0; o < octaves; o++) {
      VK_WHITE.forEach((semi, i) => out.push({ note: (octave + 1 + o) * 12 + semi, black: false, left: (o * 7 + i) * ww, width: ww }));
      [[1, 0], [3, 1], [6, 3], [8, 4], [10, 5]].forEach(([semi, after]) => out.push({ note: (octave + 1 + o) * 12 + semi!, black: true, left: (o * 7 + after! + 1) * ww - ww * 0.3, width: ww * 0.6 }));
    }
    return out;
  }, [octave]);
  const noteOn = (pointer: number, note: number, el: HTMLElement) => {
    noteOff(pointer);
    down.current.set(pointer, note);
    el.classList.add('is-down');
    engine().midiToSession(midiMsg.noteOn(note, velocity, channel), 'keyboard');
  };
  const noteOff = (pointer: number) => {
    const note = down.current.get(pointer);
    if (note === undefined) return;
    down.current.delete(pointer);
    document.querySelector(`[data-vk="${note}"]`)?.classList.remove('is-down');
    engine().midiToSession(midiMsg.noteOff(note, 0, channel), 'keyboard');
  };
  return (
    <div className="fm-col">
      <div className="fm-row">
        <NumberInput value={octave} min={0} max={6} step={1} unit="octave" aria-label="Octave" title="Lowest octave shown" onChange={setOctave} />
        <NumberInput value={velocity} min={1} max={127} step={1} unit="vel" aria-label="Velocity" title="Note-on velocity" onChange={setVelocity} />
        <NumberInput value={channel} min={1} max={16} step={1} unit="ch" aria-label="MIDI channel" title="MIDI channel of the keyboard" onChange={setChannel} />
        <Button onClick={() => { for (let ch = 1; ch <= 16; ch++) engine().midiToSession(midiMsg.allNotesOff(ch), 'keyboard'); }} title="Send All Notes Off on all 16 channels">All notes off</Button>
      </div>
      <div className="fm-row" data-testid="twin-vk-controllers">
        <span className="fm-label">Pitch bend</span>
        <Slider value={bend} min={-8192} max={8191} aria-label="Pitch bend" title="Pitch bend (springs back to centre on release)" style={{ maxWidth: 140 }}
          onChange={(v) => { setBend(v); engine().midiToSession(midiMsg.pitchBend(v, channel), 'keyboard'); }}
          onPointerUp={() => { setBend(0); engine().midiToSession(midiMsg.pitchBend(0, channel), 'keyboard'); }} />
        <NumberInput value={cc} min={0} max={127} step={1} unit="CC" aria-label="Controller number" title="Controller (CC) number" onChange={setCc} />
        <Slider value={ccValue} min={0} max={127} aria-label="Controller value" title="Controller value (sent while dragging)" style={{ maxWidth: 140 }} onChange={(v) => { setCcValue(v); engine().midiToSession(midiMsg.cc(cc, v, channel), 'keyboard'); }} />
        <NumberInput value={program} min={0} max={127} step={1} unit="program" aria-label="Program number" title="Program change sent when you finish editing" onChange={(v, info) => { setProgram(v); if (info.final) engine().midiToSession(midiMsg.program(v, channel), 'keyboard'); }} />
      </div>
      <div className="twin-vkeys" data-testid="twin-vkeys" onPointerLeave={(e) => noteOff(e.pointerId)}>
        {keys.map((k) => (
          <button key={k.note} type="button" className={cx('twin-vkey', k.black && 'is-black')} style={{ left: `${k.left}%`, width: `${k.width}%` }} data-vk={k.note} aria-label={midiNoteName(k.note)} title={midiNoteName(k.note)}
            onPointerDown={(e) => { e.currentTarget.releasePointerCapture?.(e.pointerId); noteOn(e.pointerId, k.note, e.currentTarget); }}
            onPointerEnter={(e) => { if (e.buttons & 1) noteOn(e.pointerId, k.note, e.currentTarget); }}
            onPointerUp={(e) => noteOff(e.pointerId)} />
        ))}
      </div>
      <div className="twin-help">
        This keyboard sends MIDI to the Twin's MIDI IN (velocity sensitive). The keys on the faceplate are the FM-1's own 27 keys; with the device view focused the computer keyboard plays them (Z to / plays white keys F3 to A4; A to ' plays black keys F#3 to F#5; Q/W change octave), F1–F12 hold the buttons, PageUp / PageDown are OCT±, arrow keys turn SELECT / ALGORITHM, [ ] turn PRESETS, − = move MASTER.
      </div>
    </div>
  );
}

const TEST_NOTES: ScriptEvent[] = [60, 64, 67, 72].flatMap((n, i) => [{ atMs: 500 + i * 1000, midi: [0x90, n, 100] }, { atMs: 900 + i * 1000, midi: [0x80, n, 0] }]);
const fmt = (v: number | null | undefined, unit = '', digits = 1): string => (v === null || v === undefined || !Number.isFinite(v) ? '—' : `${v.toFixed(digits)}${unit}`);
const CONFIDENCE_TONE: Record<string, 'ok' | 'accent' | 'warn' | 'muted'> = { probed: 'ok', 'co-arrived': 'accent', named: 'warn', unknown: 'muted' };

/** Device tab: pair, probe and capture an attached FM-1 (USB audio + MIDI), and compare a capture with the emulator. */
function DeviceTab() {
  const cap = useCapture();
  const dev = useTwin((s) => s.device);
  const mirror = dev.mirror;
  const { sources } = useSources();
  const [audioIn, setAudioIn] = useState('');
  const [midiIn, setMidiIn] = useState('');
  const [midiOut, setMidiOut] = useState('');
  const [playNotes, setPlayNotes] = useState(true);
  const [name, setName] = useState('');
  const [fw, setFw] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [compare, setCompare] = useState<Record<string, unknown> | null>(null);
  const [saved, setSaved] = useState<Record<string, unknown> | null>(null);
  const meter = useCanvas(26), scope = useCanvas(70);
  const buf = useRef({ scope: new Float32Array(512), colors: null as null | { ok: string; warn: string; danger: string; grid: string; accent: string } });
  const available = cap.available || dev.available;
  useEffect(() => {
    const refresh = () => { const c = getCaptureController(); if (c) void c.list().catch((err) => useCapture.setState({ error: errorText(err) })); else void engine().refreshDevice(); };
    refresh();
    return onHardwareIoChange(refresh);
  }, []);
  // preselect the best-ranked input and the FM-1-looking MIDI ports
  useEffect(() => {
    if (!audioIn && cap.pairing?.best) setAudioIn(cap.pairing.best.audioDeviceId);
    if (!midiOut) { const o = cap.devices.find((d) => d.kind === 'midi-out' && d.isFm1); if (o) setMidiOut(o.id); }
    if (!midiIn) { const i = cap.devices.find((d) => d.kind === 'midi-in' && d.isFm1); if (i) setMidiIn(i.id); }
  }, [cap.pairing, cap.devices, audioIn, midiIn, midiOut]);
  const capturing = !!cap.active;
  useFrame(() => {
    const s = getCaptureController()?.activeSession() ?? engine().deviceSession();
    const b = buf.current;
    b.colors ??= { ok: cssColor('--fm-ok', '#3fb97a'), warn: cssColor('--fm-warn', '#e0a33a'), danger: cssColor('--fm-danger', '#e5534b'), grid: cssColor('--fm-panel-3', '#2a2f38'), accent: cssColor('--fm-ok', '#3fb97a') };
    const gm = meter.get();
    if (gm) drawMeters(gm, s ? s.meterL.peak : 0, s ? s.meterR.peak : 0, s ? s.meterL.rms : 0, s ? s.meterR.rms : 0, s ? s.meterL.peakHold : 0, s ? s.meterR.peakHold : 0, b.colors);
    const gs = scope.get();
    if (gs) {
      if (s) s.readScope(b.scope); else b.scope.fill(0);
      const { ctx, w, h } = gs;
      ctx.clearRect(0, 0, w, h);
      ctx.strokeStyle = b.colors.accent; ctx.beginPath();
      for (let x = 0; x < w; x++) { const y = h / 2 - (b.scope[Math.floor((x * 512) / w)] ?? 0) * (h / 2 - 2); if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y); }
      ctx.stroke();
    }
  }, capturing);
  if (!available) {
    return (
      <EmptyState icon={<Usb size={22} />} title="Hardware tier unavailable">
        <span data-testid="twin-device-unavailable">{dev.reason ?? HARDWARE_UNAVAILABLE}</span>
        <div className="twin-help">With device I/O installed, this tab captures an attached FM-1: its USB audio (meter, scope, recording) and USB-MIDI, plays notes to it, and compares a capture with the emulator.</div>
      </EmptyState>
    );
  }
  const devices = cap.devices.length ? cap.devices : dev.inputs;
  const options = (kind: string) => [{ value: '', label: kind === 'audio-input' ? '— best match —' : '— none —' }, ...devices.filter((d) => d.kind === kind).map((d) => ({ value: d.id, label: `${d.label}${d.isFm1 ? ' (FM-1)' : ''}` }))];
  const snap = cap.snapshot;
  const last = cap.last;
  const firmwareOptions = [{ value: '', label: 'Compare with firmware…' }, ...(sources?.library ?? []).flatMap((f) => f.versions.map((v) => ({ value: `${f.id}@${v}`, label: `${f.name} ${v}` })))];
  const startCapture = () => {
    setBusy('start'); setCompare(null); setSaved(null);
    run(callTool('twin.capture.start', { audioInputId: audioIn || undefined, midiInId: midiIn || undefined, midiOutId: midiOut || undefined, name: name || undefined, script: playNotes ? TEST_NOTES : [], maxMs: 120_000 }).finally(() => setBusy(null)));
  };
  const stopCapture = () => {
    setBusy('stop');
    run(callTool<Record<string, unknown>>('twin.capture.stop', {}).then((r) => { setSaved(r); return r; }).finally(() => setBusy(null)), (r) => `Capture saved: ${String((r as { files?: { wav?: { path?: string } } }).files?.wav?.path ?? '')}`);
  };
  const runCompare = () => {
    const at = fw.lastIndexOf('@');
    const capture = String((saved as { files?: { manifest?: { path?: string } } } | null)?.files?.manifest?.path ?? last?.name ?? '');
    setBusy('compare');
    run(callTool<Record<string, unknown>>('twin.capture.compare', { capture, firmwareId: fw.slice(0, at), version: fw.slice(at + 1) || undefined }).then((r) => { setCompare(r); return r; }).finally(() => setBusy(null)), (r) => `Comparison written: ${String((r as { reportPath?: string }).reportPath ?? '')}`);
  };
  return (
    <div className="twin-grid" data-testid="twin-device">
      <div className="fm-col">
        <div className="fm-section-title">Attached FM-1 <TierBadge info={TIER_INFO.hardware} /></div>
        <div className="fm-row">
          <IconButton label="Refresh the device list and the pairing ranking" data-testid="twin-device-refresh" onClick={() => { const c = getCaptureController(); if (c) run(c.list()); else void engine().refreshDevice(); }}><RefreshCw size={14} /></IconButton>
          <span className="twin-help fm-grow" data-testid="twin-pairing-note" title="Web MIDI ports and audio inputs share no identifier: pairing is heuristic.">{cap.pairing?.note ?? 'Not enumerated yet.'}</span>
        </div>
        {cap.pairing?.candidates.length ? (
          <table className="twin-table" data-testid="twin-pairing">
            <thead><tr><th>Audio input</th><th title="unknown < named < co-arrived < probed">Pairing</th><th /></tr></thead>
            <tbody>
              {cap.pairing.candidates.map((c) => (
                <tr key={c.audioDeviceId} data-candidate={c.audioDeviceId} data-confidence={c.confidence}>
                  <td title={c.evidence.join('\n')}>{c.label || c.audioDeviceId.slice(0, 10)}{c.isFm1 ? ' (FM-1)' : ''}</td>
                  <td><Badge tone={CONFIDENCE_TONE[c.confidence] ?? 'muted'} title={c.evidence.join('\n')}>{c.confidence}</Badge></td>
                  <td>
                    <Button disabled={!midiOut || capturing || !!cap.probing} title={midiOut ? 'Probe: send ONE note to the device and listen for it on this input (operator action)' : 'Choose "MIDI to device" first'} data-testid="twin-device-probe"
                      onClick={() => { const c2 = getCaptureController(); if (c2) run(c2.probe(c.audioDeviceId, midiOut), () => 'Probe finished'); }}>{cap.probing === c.audioDeviceId ? 'Probing…' : 'Probe'}</Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
        <div className="fm-field"><span className="fm-label">Device audio (input)</span><Select value={audioIn} options={options('audio-input')} onChange={setAudioIn} aria-label="Device audio input" title="Audio input to record (every real input is listed)" data-testid="twin-device-audio" /></div>
        <div className="fm-field"><span className="fm-label">MIDI from device</span><Select value={midiIn} options={options('midi-in')} onChange={setMidiIn} aria-label="Device MIDI input" title="MIDI the device sends (recorded; SysEx is dropped)" data-testid="twin-device-midi-in" /></div>
        <div className="fm-field"><span className="fm-label">MIDI to device</span><Select value={midiOut} options={options('midi-out')} onChange={setMidiOut} aria-label="Device MIDI output" title="Where notes are sent (channel-voice messages only; no SysEx can be sent on this path)" data-testid="twin-device-midi-out" /></div>
        {cap.error || dev.error ? <div className="twin-help" style={{ color: 'var(--fm-danger)' }} data-testid="twin-device-error">{cap.error ?? dev.error}</div> : null}
        {snap?.warnings.length ? <ul className="twin-help" data-testid="twin-device-warnings">{snap.warnings.map((w, i) => <li key={i} title={w.code}>{w.message}</li>)}</ul> : null}
        <Checkbox checked={mirror} disabled={!capturing} label="Mirror the Twin's MIDI to the device while capturing (A/B the emulator against the hardware)" title="Notes played on the Twin are also sent to the device (allowlisted channel-voice messages only)" onChange={(v) => engine().setDeviceMirror(v)} />
      </div>
      <div className="fm-col">
        <div className="fm-section-title">Device audio <span className="fm-muted" data-testid="twin-capture-state">{snap?.state ?? 'idle'}</span></div>
        <canvas ref={meter.ref} className="twin-canvas" height={26} data-testid="twin-device-meter" title="Device input level (peak / RMS, −60…0 dBFS)" />
        <canvas ref={scope.ref} className="twin-canvas" height={70} data-testid="twin-device-scope" title="Device input waveform" />
        <div className="fm-row">
          <TextInput value={name} placeholder="capture name" onChange={setName} disabled={capturing} title="File name stem under reports/captures/" aria-label="Capture name" style={{ maxWidth: 160 }} data-testid="twin-capture-name" />
          <Checkbox checked={playNotes} disabled={capturing} label="Play test notes" title="Send C4 E4 G4 C5 (400 ms each, 1 s apart) to the device while recording" onChange={setPlayNotes} />
        </div>
        <div className="fm-row">
          <Button icon={<Circle size={13} />} variant={capturing ? 'danger' : 'primary'} disabled={!!busy && busy !== 'stop'} data-testid="twin-device-capture"
            title={capturing ? 'Stop and save WAV + .mid + analysis into reports/captures/' : 'Record the device audio and MIDI (no monitoring while capturing)'}
            onClick={() => (capturing ? stopCapture() : startCapture())}>
            {capturing ? 'Stop capture' : 'Capture from device'}
          </Button>
          <span className="twin-help">{capturing ? `recording ${cap.active?.name}` : 'WAV + .mid + analysis into reports/captures/.'}</span>
        </div>
        <div className="twin-help">Panel controls, the LCD and LEDs of a physical FM-1 cannot be driven or read over USB: only MIDI and audio cross the cable.</div>
      </div>
      <div className="fm-col">
        <div className="fm-section-title">Last capture</div>
        {last ? (
          <table className="twin-table twin-kv" data-testid="twin-capture-summary">
            <tbody>
              <tr><td>File</td><td title={String((saved as { files?: { wav?: { path?: string } } } | null)?.files?.wav?.path ?? '')}>{last.name} · {last.seconds.toFixed(2)} s</td></tr>
              <tr><td>Level (RMS / peak)</td><td>{fmt(last.analysis.rmsDb as number | null, ' dBFS')} / {fmt(last.analysis.peakDb as number | null, ' dBFS')}</td></tr>
              <tr><td>Notes heard</td><td>{last.activity.latencyMs.detected} / {last.activity.latencyMs.of}</td></tr>
              <tr><td title="MIDI send to audio onset, through the whole USB path">Latency (min / median / max)</td><td data-testid="twin-capture-latency">{fmt(last.activity.latencyMs.min, ' ms')} / {fmt(last.activity.latencyMs.median, ' ms')} / {fmt(last.activity.latencyMs.max, ' ms')}</td></tr>
              <tr><td>RMS on notes / between notes</td><td>{fmt(last.activity.rmsOnMedianDb, ' dB')} / {fmt(last.activity.rmsOffMedianDb, ' dB')}</td></tr>
              <tr><td title={last.drift.map((d) => `${d.kind}: ${d.meaning}`).join('\n')}>Drift</td><td>{last.drift.map((d) => `${d.kind} ${d.ppm === null ? '—' : `${d.ppm} ppm`} (${d.confidence})`).join(' · ')}</td></tr>
              <tr><td>Health</td><td>{last.health.digitalSilence ? 'digital silence' : `${last.health.clipRuns} clip run(s), ${last.health.dropouts.length} dropout(s)`}{last.health.sixteenBitGrid ? ' · 16-bit grid' : ''}</td></tr>
              <tr><td>MIDI</td><td>sent {last.sent} · refused {last.refused} · received {last.received}</td></tr>
            </tbody>
          </table>
        ) : <div className="twin-help">No capture yet.</div>}
        <div className="fm-row">
          <Select value={fw} options={firmwareOptions} onChange={setFw} aria-label="Firmware to compare with" title="Render the same MIDI with this firmware in the emulator and compare it with the capture" data-testid="twin-compare-firmware" style={{ maxWidth: 200 }} />
          <Button disabled={!last || !fw || capturing || !!busy} onClick={runCompare} data-testid="twin-compare" title="Hardware-in-the-loop comparison of this capture with an emulator render (provisional tolerances; this capture only)">Compare</Button>
        </div>
        {compare ? (
          <div className="twin-help" data-testid="twin-compare-result">
            <b>{(compare as { pass?: boolean }).pass ? 'within the provisional tolerances' : 'outside the provisional tolerances'}</b> — {((compare as { reasons?: string[] }).reasons ?? []).join('; ') || 'no deviation above tolerance'}. {(compare as { scope?: string }).scope}
          </div>
        ) : null}
      </div>
    </div>
  );
}

type IoTab = 'midi' | 'audio' | 'sequencer' | 'keyboard' | 'device';
/** Bottom / right panel: MIDI, audio diagnostics, sequencer, keyboard, hardware device. */
export function TwinIoPanel() {
  const [tab, setTab] = useState<IoTab>('midi');
  return (
    <div className="twin-io" data-testid="twin-io-panel">
      <Tabs<IoTab> aria-label="Twin I/O" active={tab} onChange={setTab} tabs={[
        { id: 'midi', label: 'MIDI', icon: <Music size={13} />, title: 'MIDI devices, routing, monitor, MIDI files' }, { id: 'audio', label: 'Audio', icon: <Activity size={13} />, title: 'Audio output, meters, scope, spectrum, latency' }, { id: 'sequencer', label: 'Sequencer', icon: <Timer size={13} />, title: 'Step sequencer and metronome' },
        { id: 'keyboard', label: 'Keyboard', icon: <Keyboard size={13} />, title: 'Virtual MIDI keyboard and controllers' }, { id: 'device', label: 'Device', icon: <Usb size={13} />, title: 'Attached FM-1: pairing, capture, comparison with the emulator' },
      ]} />
      <div className="twin-io-body">
        {tab === 'midi' ? <MidiTab /> : tab === 'audio' ? <AudioTab /> : tab === 'sequencer' ? <SequencerTab /> : tab === 'keyboard' ? <KeyboardTab /> : <DeviceTab />}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Firmware Workbench tab
// ---------------------------------------------------------------------------------------------

/** "Emulate" tab of the Firmware Workbench: boots a downloaded version of this firmware in the same device view. */
export function TwinEmulateTab({ firmwareId }: { firmwareId: string }) {
  const { sources, error, reload } = useSources();
  const entry = sources?.library.find((l) => l.id === firmwareId) ?? null;
  const [version, setVersion] = useState('');
  const source = useTwin((s) => s.source);
  const status = useTwin((s) => s.status);
  const v = version || entry?.versions[0] || '';
  const isThis = source?.kind === 'library' && source.firmwareId === firmwareId && status === 'running';
  if (sources && !entry) {
    return (
      <EmptyState icon={<Cpu size={22} />} title="No package to emulate" actions={<Button onClick={reload} icon={<RefreshCw size={13} />}>Check again</Button>}>
        <span data-testid="twin-emulate-missing">This firmware has no downloaded .fwsc package in the library. Download a version (Versions tab), then boot it here.</span>
      </EmptyState>
    );
  }
  return (
    <div className="twin-root" data-testid="twin-emulate">
      <DeviceToolbar fixedSource={(
        <>
          <Select value={v} options={(entry?.versions ?? []).map((x) => ({ value: x, label: `version ${x}` }))} onChange={setVersion} aria-label="Firmware version" title="Downloaded version of this firmware to boot" data-testid="twin-emulate-version" disabled={!entry} />
          <Button variant="primary" icon={<Play size={13} />} disabled={!entry || status === 'starting'} data-testid="twin-emulate-boot" title="Boot this firmware version in the emulator (binary-emu tier)"
            onClick={() => run(engine().start({ kind: 'library', firmwareId, version: v || undefined }))}>{isThis ? 'Reboot' : 'Boot in emulator'}</Button>
        </>
      )} />
      {error ? <div className="twin-notes">{error}</div> : null}
      <div style={{ position: 'relative', flex: '1 1 0', minHeight: 0, display: 'flex' }}>
        <TwinDeviceView />
        <StatusOverlay />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Registration
// ---------------------------------------------------------------------------------------------

/** Renderer services: what main-process tools (and so the agent) can ask the live Twin to do. */
function registerTwinServices(): void {
  registerMusicPerformance();
  registerBigScreen();
  const e = engine;
  registerRendererService('twin.live.status', () => e().liveStatus());
  registerRendererService('twin.live.inspect', () => e().sessionStatus());
  registerRendererService('twin.profile.audio', async payload => {
    const p = payload as { action: 'start' | 'stop'; name?: string };
    if (p.action === 'start') { if (useTwin.getState().recordingAudio) throw new Error('An audio recording is already active.'); e().startAudioRecording(); return { recording: true }; }
    return e().stopAudioRecording({ name: p.name });
  });
  registerRendererService('twin.live.backend', async payload => e().setAudioBackend((payload as { backend: 'buffered-worker' | 'audio-worklet' }).backend));
  registerRendererService('twin.midi.devices', async () => { await e().initMidi(); return e().midiDevices(); });
  registerRendererService('twin.live.start', async (payload) => {
    const p = (payload ?? {}) as { firmwareId?: string; version?: string; path?: string; source?: string; label?: string; mhz?: number; jit?: boolean };
    const ref: TwinSourceRef | null = p.firmwareId ? { kind: 'library', firmwareId: p.firmwareId, version: p.version } : p.path ? { kind: 'file', path: p.path, label:p.label } : p.source === 'project-sim' ? { kind: 'project-sim' } : p.source === 'project-build' ? { kind: 'project-build' } : useTwin.getState().source;
    if (!ref) throw Object.assign(new Error('Name what to start: firmwareId, path or source'), { code: 'invalid_input' });
    await e().start(ref, { mhz: p.mhz, jit: p.jit });
    return e().liveStatus();
  });
  registerRendererService('twin.live.stop', async () => { await e().stop(); return { stopped: true }; });
  registerRendererService('twin.live.input', (payload) => {
    if (useTwin.getState().status !== 'running') throw Object.assign(new Error('The on-screen Twin is not running'), { code: 'no_session', hint: 'Start it with twin.live.start.' });
    return e().runScript(((payload ?? {}) as { script?: ScriptEvent[] }).script ?? []);
  });
  registerRendererService('twin.live.screenshot', (payload) => {
    const s = useTwin.getState();
    if (s.status !== 'running') throw Object.assign(new Error('The on-screen Twin is not running'), { code: 'no_session', hint: 'Start it with twin.live.start.' });
    const frame = new Uint16Array(LCD_WIDTH * LCD_HEIGHT);
    const lcdRevision = e().currentLcd(frame);
    const scale = Math.min(8, Math.max(1, Math.floor(((payload ?? {}) as { scale?: number }).scale ?? 2)));
    return { pngBase64: bytesToBase64(lcdToPng(frame, scale)), litPixels: litPixels(frame), tier: s.tier, source: s.sourceLabel, lcdRevision };
  });
  registerRendererService('twin.liveValues', (payload) => {
    const ch = ((payload ?? {}) as { channel?: number }).channel;
    return liveValues().snapshot(typeof ch === 'number' ? ch : undefined);
  });
  registerRendererService('twin.audition',(payload) => e().audition((payload ?? {}) as { instrumentId?: string; graphId?: string; note?: number; velocity?: number; ms?: number }));
  // hardware capture: twin.hardware.devices / twin.hardware.capture / twin.hw.* (hardware/services.ts)
  registerHardwareCapture();
}

let registered = false;
/**
 * Plug the Twin into the shell: panels, the workbench tab, the renderer services and the hardware capture
 * path (a WebHardwareIo installed with setHardwareIo). The shell injects `twinCss` and its
 * source-project lifecycle so cached starters receive the same background preparation and boot as Welcome.
 */
export function registerTwinUi(options:{createSourceProject?:(name:string,templateId:string)=>Promise<boolean>}={}): void {
  registerDialog('twin.firmwareCache',{title:'Firmware cache and versions',width:850,component:({props})=><FirmwareCacheDialog props={props} createSourceProject={options.createSourceProject}/>});
  registerPanels([
    { id: 'twin.device', title: 'FM-1 Twin', component: TwinPanel, location: 'center', workspaces: ['instruments', 'screens', 'testing'], order: 40 },
    { id: 'twin.io', title: 'Twin I/O', component: TwinIoPanel, location: 'bottom', workspaces: ['instruments', 'testing'], order: 40 },
  ]);
  registerWorkbenchTab({ id: 'twin.emulate', title: 'Emulate', order: 50, component: TwinEmulateTab, appliesTo: (fw) => fw.capability !== 'docs-only' });
  if (!registered) { registered = true; registerTwinServices(); }
}

/** Pieces exposed for tests. */
export const __testing = { MidiTab, AudioTab, SequencerTab, KeyboardTab, DeviceTab, DeviceToolbar, PerfReadout, decodeSource, encodeSource, base64ToBytes };

export {MiniPlayer} from './mini-player';

export {useTwin,getTwinEngine,type TwinRestartScene} from './engine';

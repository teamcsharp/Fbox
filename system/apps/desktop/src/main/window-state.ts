/**
 * Remembers where the main window was (position, size, monitor, maximized / full screen) and restores it on
 * the next launch, so FM1box reopens on the monitor the operator left it on. If that monitor is no longer
 * connected, or the saved rectangle would be mostly off-screen, the window opens centred on the primary display.
 */
import { screen, type BrowserWindow, type Rectangle } from 'electron';
import { readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export interface WindowState {
  bounds: Rectangle;
  maximized: boolean;
  fullScreen: boolean;
  /** Electron display id the window was on (informational; placement is decided by the bounds). */
  displayId?: number;
}

const MIN_VISIBLE = 0.5;

/** Fraction of `r` that lies inside `area`. */
function visibleFraction(r: Rectangle, area: Rectangle): number {
  const w = Math.max(0, Math.min(r.x + r.width, area.x + area.width) - Math.max(r.x, area.x));
  const h = Math.max(0, Math.min(r.y + r.height, area.y + area.height) - Math.max(r.y, area.y));
  return (w * h) / Math.max(1, r.width * r.height);
}

/** Load the saved state, or null when there is none or it no longer fits any connected display. */
export function loadWindowState(file: string, min: { width: number; height: number }): WindowState | null {
  let s: WindowState;
  try { s = JSON.parse(readFileSync(file, 'utf8')) as WindowState; } catch { return null; }
  const b = s?.bounds;
  if (!b || ![b.x, b.y, b.width, b.height].every(Number.isFinite)) return null;
  const display = screen.getDisplayMatching(b);
  if (visibleFraction(b, display.workArea) < MIN_VISIBLE) return null; // monitor gone or arrangement changed
  return { ...s, bounds: { ...b, width: Math.max(min.width, b.width), height: Math.max(min.height, b.height) } };
}

/** Save the window's state on move / resize / maximize (debounced) and right before it closes. */
export function trackWindowState(win: BrowserWindow, file: string): void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const save = () => {
    if (win.isDestroyed()) return;
    const bounds = win.isMaximized() || win.isFullScreen() || win.isMinimized() ? win.getNormalBounds() : win.getBounds();
    const state: WindowState = { bounds, maximized: win.isMaximized(), fullScreen: win.isFullScreen(), displayId: screen.getDisplayMatching(bounds).id };
    try {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(`${file}.tmp`, JSON.stringify(state, null, 2));
      renameSync(`${file}.tmp`, file);
    } catch { /* best effort: never block the UI on this */ }
  };
  const later = () => { if (timer) clearTimeout(timer); timer = setTimeout(save, 400); };
  for (const ev of ['move', 'resize', 'maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen'] as const) win.on(ev as 'move', later);
  win.on('close', () => { if (timer) clearTimeout(timer); save(); });
}

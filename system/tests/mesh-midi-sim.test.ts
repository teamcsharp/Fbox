/**
 * OP-22 evidence: a 2D mesh instrument picture reacts to MIDI in the device simulator.
 *
 * Boots the "Instrument pictures (h1 style)" starter in the project-sim tier (ProjectSimSession with the real
 * instruments, canvas and motion packages), sends MIDI note-on messages with different velocities and a
 * mod-wheel CC, and compares the LCD pixels inside the drum picture's rectangle. Writes the measured region
 * hashes to tests/results/mesh-midi-sim.json.
 *
 * Scope: this is the project simulator (fBox's own runtime model of the project), not the original-binary
 * emulator and not the physical device; it shows the bindings and the renderer react to MIDI as designed.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createStarterProject } from '../packages/composer/src/starters';
import { ProjectSimSession, type SimProject } from '../packages/twin/src/session.ts';
import { projectSimDeps } from '../packages/twin/src/sim-deps.ts';

type Rect = { x: number; y: number; w: number; h: number };

/**
 * FNV-1a hash of the LCD pixels inside a rectangle (row-major RGB565 words).
 * @param lcd The 240x240 frame from `session.lcd()`.
 * @param r Region to hash, clipped to the screen.
 * @returns 8-digit hex hash.
 */
function regionHash(lcd: Uint16Array, r: Rect, width = 240): string {
  let h = 0x811c9dc5;
  for (let y = Math.max(0, r.y); y < Math.min(240, r.y + r.h); y++)
    for (let x = Math.max(0, r.x); x < Math.min(width, r.x + r.w); x++) { h ^= lcd[y * width + x]!; h = Math.imul(h, 16777619) >>> 0; }
  return h.toString(16).padStart(8, '0');
}

/**
 * Count of pixels that differ between two frames inside a rectangle.
 * @param a First frame.
 * @param b Second frame.
 * @param r Region to compare.
 * @returns Number of differing pixels.
 */
function changedPixels(a: Uint16Array, b: Uint16Array, r: Rect, width = 240): number {
  let n = 0;
  for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) if (a[y * width + x] !== b[y * width + x]) n++;
  return n;
}

describe('h1-style mesh instrument picture in the device simulator (project-sim)', () => {
  const deps = projectSimDeps();

  /**
   * Boot the starter, show its screen and return the session plus the drum picture's rectangle.
   * @returns Session, screen id and the mesh widget's rectangle.
   */
  function boot() {
    const project = createStarterProject('h1-instrument-pictures', 'Mesh MIDI evidence');
    const screenId = Object.keys(project.screens)[0]!;
    const mesh = project.screens[screenId]!.widgets.find((w) => w.type === 'mesh2d')!;
    const session = new ProjectSimSession(project as unknown as SimProject, deps);
    session.previewScreen(screenId);
    return { session, screenId, rect: { x: mesh.x, y: mesh.y, w: mesh.w, h: mesh.h }, bindings: mesh.bindings };
  }

  it('the drum picture changes with note velocity and the mod wheel, and the result is deterministic', () => {
    expect(deps.missing).toEqual([]);
    const run = () => {
      const { session, rect, bindings } = boot();
      const frames: Record<string, Uint16Array> = {};
      // the simulator redraws at most 30 times per second of session time: advance ~50 ms before each snapshot
      const grab = (label: string) => { for (let k = 0; k < 5; k++) session.render(512); frames[label] = session.lcd().slice(); };
      grab('rest');
      session.midi([0x90, 60, 40]); grab('note60 v40');
      session.midi([0x80, 60, 0]);
      session.midi([0x90, 62, 127]); grab('note62 v127');
      session.midi([0xb0, 1, 127]); grab('cc1 127');
      session.midi([0xb0, 1, 0]); grab('cc1 0');
      session.dispose();
      return { rect, bindings, frames };
    };
    const a = run(), b = run();
    const labels = Object.keys(a.frames);
    const hashes = Object.fromEntries(labels.map((l) => [l, regionHash(a.frames[l]!, a.rect)]));
    for (const l of labels) expect(regionHash(b.frames[l]!, b.rect), `deterministic: ${l}`).toBe(hashes[l]);

    const changed = {
      velocity40VsRest: changedPixels(a.frames['rest']!, a.frames['note60 v40']!, a.rect),
      velocity127Vs40: changedPixels(a.frames['note60 v40']!, a.frames['note62 v127']!, a.rect),
      modWheelUp: changedPixels(a.frames['note62 v127']!, a.frames['cc1 127']!, a.rect),
      modWheelBack: changedPixels(a.frames['cc1 127']!, a.frames['cc1 0']!, a.rect),
    };
    mkdirSync(resolve(__dirname, 'results'), { recursive: true });
    writeFileSync(resolve(__dirname, 'results', 'mesh-midi-sim.json'), JSON.stringify({
      tier: 'project-sim', starter: 'h1-instrument-pictures', meshRect: a.rect, bindings: a.bindings, regionHashes: hashes, changedPixels: changed,
      scope: 'fBox project simulator; not the original-binary emulator and not the physical device',
    }, null, 2) + '\n');

    expect(a.bindings).toMatchObject({ a1: { source: 'midi', ref: 'velocity' }, a3: { source: 'midi', ref: 'cc:1' } });
    expect(changed.velocity40VsRest).toBeGreaterThan(20);
    expect(changed.velocity127Vs40).toBeGreaterThan(20);
    expect(changed.modWheelUp).toBeGreaterThan(20);
    expect(changed.modWheelBack).toBeGreaterThan(20);
    // the mod wheel moved back to 0 at the same velocity: the picture returns to the pre-CC frame
    expect(hashes['cc1 0']).toBe(hashes['note62 v127']);
  });
});

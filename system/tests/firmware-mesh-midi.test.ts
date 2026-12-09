/**
 * OP-22 evidence on FIRMWARE: the "Instrument pictures (h1 style)" starter is built with the device toolchain
 * (buildProject: JieLi PI32v2 clang, Felucca BSP), booted in the original-binary FM-1 emulator
 * (packages/twin/assets/fm1_web.wasm), and driven with MIDI. The drum picture (a mesh2d widget bound to note
 * velocity and the mod wheel) must change on screen, and every captured LCD must equal the TypeScript
 * rasterizer pixel for pixel when the same MIDI values are applied to the screen's binding slots (slots bound
 * to other sources are 0 in the firmware, as fm1box_main.c documents).
 *
 * Needs the device toolchain and platform (system/.cache, see `pnpm exec jiti packages/sdk/src/cli.ts status`);
 * without them the test is SKIPPED with the reason. Writes tests/results/firmware-mesh-midi.json and BMP
 * screenshots. Not run on a physical FM-1.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { compileTemplate, renderBanded, resolveTemplate, screenGeometry, slotQ16 } from '../packages/canvas/src/index';
import { createStarterProject } from '../packages/composer/src/starters';
import type { Project } from '../packages/project-model/src/index';
import { devManager } from '../packages/sdk/src/cli';
import { emuCheck, lcdToBmp } from '../packages/sdk/src/node/emucheck';
import { buildProject, locatePlatform } from '../packages/sdk/src/node/project-build';

const SYSTEM = resolve(__dirname, '..');
type Midi = { velocity?: number; note?: number; gate?: number; cc?: Record<number, number> };

/**
 * The TypeScript reference frame for a screen with the given MIDI values: MIDI-bound slots mapped through
 * their ranges (as fm1box_gfx_slot_q16 does in the firmware), every other slot 0.
 * @param project The project that was built.
 * @param screenId Screen shown by the firmware.
 * @param m Latest MIDI values (missing ones are 0, as before the first message).
 * @returns The banded RGB565 frame.
 */
function reference(project: Project, screenId: string, m: Midi): Uint16Array {
  const t = compileTemplate(project, screenId);
  const slots = t.slots.map((s) => {
    if (s.binding.source !== 'midi') return 0;
    const ref = s.binding.ref;
    const v = ref.startsWith('cc:') ? m.cc?.[Number(ref.slice(3))] ?? 0 : (m as Record<string, number | undefined>)[ref] ?? 0;
    return slotQ16(s, v);
  });
  return renderBanded(resolveTemplate(t, slots), screenGeometry(project).bandRows);
}

/** Pixels that differ between two frames, optionally only inside a rectangle. */
function diff(a: Uint16Array, b: Uint16Array, r?: { x: number; y: number; w: number; h: number }): number {
  let n = 0;
  for (let i = 0; i < a.length; i++) {
    if (r) { const x = i % 240, y = Math.floor(i / 240); if (x < r.x || y < r.y || x >= r.x + r.w || y >= r.y + r.h) continue; }
    if (a[i] !== b[i]) n++;
  }
  return n;
}

describe('h1-style mesh instrument picture on built firmware in the original-binary emulator', () => {
  it('builds, boots, and the drum picture follows MIDI velocity and the mod wheel, pixel-equal to the TypeScript renderer', async (ctx) => {
    let platform;
    try { platform = locatePlatform({}); } catch (e) { ctx.skip(`device platform not available: ${(e as Error).message}`); return; }
    const project = createStarterProject('h1-instrument-pictures', 'Mesh MIDI firmware');
    const screenId = project.flow.initial ?? Object.keys(project.screens)[0]!;
    const mesh = project.screens[screenId]!.widgets.find((w) => w.type === 'mesh2d')!;
    const rect = { x: mesh.x, y: mesh.y, w: mesh.w, h: mesh.h };
    const projectDir = resolve(SYSTEM, '.cache/build/fm1box-mesh-midi');
    rmSync(projectDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
    mkdirSync(projectDir, { recursive: true });
    let built;
    try {
      built = await buildProject(project, { projectDir, toolchains: devManager(), cacheDir: resolve(SYSTEM, '.cache/build/_cache-mesh-midi'), platform });
    } catch (e) {
      const code = (e as { error?: { code?: string } }).error?.code ?? '';
      if (/toolchain|platform|sdk_resources/.test(code)) { ctx.skip(`device toolchain not available (${code})`); return; }
      throw e;
    }
    const m = built.manifest;
    expect(m.ok, JSON.stringify(m.diagnostics.filter((d) => d.severity === 'error').slice(0, 5))).toBe(true);

    const steps: { label: string; midi: number[]; seconds: number; values: Midi }[] = [
      { label: 'note60-v40', midi: [0x90, 60, 40], seconds: 0.15, values: { note: 60, velocity: 40, gate: 1 } },
      { label: 'note60-off', midi: [0x80, 60, 0], seconds: 0.1, values: { note: 60, velocity: 40, gate: 0 } },
      { label: 'note62-v127', midi: [0x90, 62, 127], seconds: 0.15, values: { note: 62, velocity: 127, gate: 1 } },
      { label: 'cc1-127', midi: [0xb0, 1, 127], seconds: 0.15, values: { note: 62, velocity: 127, gate: 1, cc: { 1: 127 } } },
      { label: 'cc1-0', midi: [0xb0, 1, 0], seconds: 0.15, values: { note: 62, velocity: 127, gate: 1, cc: { 1: 0 } } },
    ];
    const frames: Record<string, Uint16Array> = {};
    const shots = resolve(SYSTEM, 'tests/results/screenshots');
    const emu = await emuCheck({
      wasmPath: resolve(SYSTEM, 'packages/twin/assets/fm1_web.wasm'),
      fwsc: new Uint8Array(readFileSync(join(projectDir, m.package!.path))),
      midiScript: steps.map(({ label, midi, seconds }) => ({ label, midi, seconds })),
      onFrame: (name, lcd) => { frames[name] = lcd; },
    });
    mkdirSync(shots, { recursive: true });
    const pixels: Record<string, { equalToReference: number; meshPixelsChangedFromPrevious: number }> = {};
    let previous = frames.boot!;
    for (const [label, values] of [['boot', {}] as const, ...steps.map((s) => [s.label, s.values] as const)]) {
      const f = frames[label]!;
      writeFileSync(join(shots, `firmware-mesh-midi-${label}.bmp`), lcdToBmp(f));
      pixels[label] = { equalToReference: 57600 - diff(f, reference(project, screenId, values)), meshPixelsChangedFromPrevious: diff(previous, f, rect) };
      previous = f;
    }
    writeFileSync(resolve(SYSTEM, 'tests/results/firmware-mesh-midi.json'), JSON.stringify({
      generatedAt: new Date().toISOString(),
      scope: 'Built with the device toolchain and run in the original-binary FM-1 emulator; not run on a physical FM-1.',
      starter: 'h1-instrument-pictures', meshRect: rect, bindings: mesh.bindings,
      build: { ok: m.ok, packageSha256: m.package?.sha256, appBytes: m.package?.appBytes, toolchain: m.toolchain },
      emulator: { booted: emu.booted, halted: emu.halted, audioRunning: emu.audioRunning, midiNoteHeldRms: emu.midiNote.held.rms },
      pixels, screenshots: Object.keys(pixels).map((l) => `tests/results/screenshots/firmware-mesh-midi-${l}.bmp`),
    }, null, 2) + '\n');

    expect(emu.halted).toBe(false);
    for (const [label, p] of Object.entries(pixels)) expect(p.equalToReference, `${label}: LCD equals the TypeScript reference`).toBe(57600);
    expect(pixels['note60-v40']!.meshPixelsChangedFromPrevious).toBeGreaterThan(20);   // velocity 0 -> 40 moves the beater
    expect(pixels['note60-off']!.meshPixelsChangedFromPrevious).toBe(0);               // note-off keeps the last velocity
    expect(pixels['note62-v127']!.meshPixelsChangedFromPrevious).toBeGreaterThan(20);  // 40 -> 127
    expect(pixels['cc1-127']!.meshPixelsChangedFromPrevious).toBeGreaterThan(20);      // mod wheel moves the cone
    expect(pixels['cc1-0']!.meshPixelsChangedFromPrevious).toBeGreaterThan(20);        // and back
  }, 300_000);
});

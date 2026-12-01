/**
 * Test fixtures: the emulator core and the sample firmware packages (git-ignored vendor folders, located
 * the same way tests/emu-smoke.test.ts does). Every test that needs one SKIPS with the reason when absent.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
export const SYSTEM_DIR = resolve(here, '../../..');
export const RESULTS_DIR = resolve(SYSTEM_DIR, 'tests/results');
export const WASM_PATH = resolve(here, '../assets/fm1_web.wasm');
const vendorRoots = [resolve(SYSTEM_DIR, 'vendor'), resolve(SYSTEM_DIR, '../vendor')];
const find = (rel: string): string | undefined => vendorRoots.map((r) => resolve(r, rel)).find((p) => existsSync(p));

export interface SampleFirmware { id: string; label: string; rel: string; path: string | undefined }
export const SAMPLES: SampleFirmware[] = [
  { id: 'stock-v15', label: 'M-VAVE stock V15', rel: 'upstream/m-vave__fm1_open/sdk/firmware/FM-1_015.fwsc' },
  { id: 'felucca-1.8.4', label: 'Felucca 1.8.4', rel: 'hub-samples/felucca-1.8.4/felucca-1.8.4.fwsc' },
  { id: 'sloop-2.8.5', label: 'SLOOP 2.8.5', rel: 'hub-samples/sloop-2.8.5/sloop-2.8.5.fwsc' },
  { id: 'dinghy-0.6.1', label: 'Dinghy 0.6.1', rel: 'hub-samples/dinghy-0.6.1/dinghy-0.6.1.fwsc' },
].map((s) => ({ ...s, path: find(s.rel) }));

export const hasWasm = existsSync(WASM_PATH);
export function sample(id: string): SampleFirmware { return SAMPLES.find((s) => s.id === id)!; }
/** Why a test that needs this sample cannot run, or null when it can. */
export function skipReason(id: string): string | null {
  if (!hasWasm) return `emulator core not built: ${WASM_PATH}`;
  const s = sample(id);
  return s.path ? null : `firmware package not present: ${s.rel}`;
}
let wasmBytes: Uint8Array | null = null;
export function loadWasm(): Uint8Array { return (wasmBytes ??= new Uint8Array(readFileSync(WASM_PATH))); }
let wasmModule: WebAssembly.Module | null = null;
export function wasmModuleOnce(): WebAssembly.Module { return (wasmModule ??= new WebAssembly.Module(loadWasm() as unknown as BufferSource)); }
export function loadSample(id: string): Uint8Array { return new Uint8Array(readFileSync(sample(id).path!)); }

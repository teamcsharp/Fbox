/**
 * Semantic model: deterministic extractors that turn source facts and binary facts into typed entities
 * (instruments, DSP, voices, sequencers, timing, effects, routing, MIDI, screens, transitions, input handlers,
 * storage, drivers, initialization, assets, resources), each linked to evidence and a confidence.
 *
 * Confidence rules used here:
 *   verified-source  the cited lines say it directly, or a platform contract names the symbol's role
 *   decompiled       read from disassembly along control flow
 *   measured         counted / read from the package or the image
 *   observed         a runtime observation supplied by the emulator touched it
 *   inferred         a heuristic (always named in `extractor`)
 *   unknown          not established: the entity carries the question and the next step
 */
import type { Confidence } from '@fm1box/project-model';
import { evalConstExpr, expandMacros, initRows, simpleTokens } from './cscan.ts';
import type { CGlobal, CScanResult } from './cscan.ts';
import { ENTITY_KINDS, hex, slugify } from './model.ts';
import type { ApiWorld, Entity, EntityKind, EntityParam, EvidenceRef } from './model.ts';
import { C_FAMILY, hashText } from './source.ts';
import type { FnRecord, SourceContext } from './source.ts';
import { fnLabel } from './binary.ts';
import type { BinFunction, CarvedAsset, CodeAnalysis, RegionInfo } from './binary.ts';

/** Version of the semantic extractors; part of the cache keys. */
export const SEMANTIC_VERSION = 'sem6';

// ---------------------------------------------------------------------------------------------
// API worlds
// ---------------------------------------------------------------------------------------------

/** Which API world a source tree is written against, with the evidence. */
export function detectWorld(ctx: SourceContext): { world: ApiWorld; evidence: string[] } {
  const m = ctx.model;
  const score: Record<string, number> = {};
  const ev: Record<string, string[]> = {};
  const add = (w: ApiWorld, pts: number, why: string): void => { score[w] = (score[w] ?? 0) + pts; (ev[w] ??= []).length < 6 && ev[w]!.push(why); };
  const def = (name: string): FnRecord | undefined => { const ids = ctx.fnByName.get(name); return ids ? m.functions[ids[0]!] : undefined; };
  const at = (f: FnRecord): string => `${m.files[f.file]!.path}:${f.line}`;
  const has = (suffix: string): string | undefined => m.files.find((f) => f.path === suffix || f.path.endsWith('/' + suffix))?.path;

  for (const p of ['sdk/include/fm1.h', 'sdk/synth.json', 'sdk/lib/libfm1_engine.a']) { const f = has(p); if (f) add('official-sdk', 4, `has ${f}`); }
  for (const n of ['fm1_app_midi_received', 'fm1_app_sysex', 'groove_screen_control']) { const f = def(n); if (f) add('official-sdk', 3, `defines ${n} at ${at(f)}`); }
  for (const p of ['include/plat.h', 'template/app.h']) { const f = has(p); if (f) add('fm1-base', 4, `has ${f}`); }
  for (const n of ['app_render', 'app_frame']) { const f = def(n); if (f) add('fm1-base', 3, `defines ${n} at ${at(f)}`); }
  for (const n of ['fm1_cstart', 'app_main', 'app_audio']) { const f = def(n); if (f) add('felucca-platform', 3, `defines ${n} at ${at(f)}`); }
  const engineTables = m.symbols.filter((s) => s.kind === 'global' && /\bengine_t\b/.test(s.detail ?? '')).length;
  if (engineTables) add('felucca-platform', Math.min(6, engineTables), `${engineTables} engine_t definition(s)`);
  if (has('firmware/src/platform.c')) add('felucca-platform', 2, 'has firmware/src/platform.c');
  if (m.files.some((f) => /^boards\//.test(f.path)) && m.files.some((f) => /^chip\//.test(f.path))) add('felucca-bsp', 7, 'top-level boards/ and chip/ directories');
  for (const p of ['proto/rfm1.h']) { const f = has(p); if (f) add('remote-fm1', 8, `has ${f}`); }
  if (m.symbols.some((s) => s.name.startsWith('rfm1_') && s.kind === 'function')) add('remote-fm1', 3, 'defines rfm1_* functions');

  const best = Object.entries(score).sort((a, b) => b[1] - a[1])[0];
  if (!best || best[1] < 3) {
    if (m.stats.functions < 20) return { world: 'docs-only', evidence: [`${m.stats.sourceFiles} C-family files, ${m.stats.functions} functions: no firmware source tree`] };
    return { world: 'unknown', evidence: ['no platform entry point or SDK header recognised'] };
  }
  return { world: best[0] as ApiWorld, evidence: ev[best[0]]! };
}

/** Symbols whose role is fixed by a platform contract. `doc` cites where the contract is written. */
interface WorldRule { name: string; kind: EntityKind; role: string; doc: string }
const R = (name: string, kind: EntityKind, role: string, doc: string): WorldRule => ({ name, kind, role, doc });
const OFFICIAL_DOC = 'm-vave/fm1_open sdk/include/*.h';
const BASE_DOC = 'charlesvestal/fm1-base template/app.h:29-35, include/plat.h';
const FEL_DOC = 'Felucca-lineage platform contract (zvenson/dinghy docs/API.md; firmware/src/platform.c)';
/** Symbols whose role a platform contract fixes, per API world, with where the contract is written. */
export const WORLD_RULES: Record<string, WorldRule[]> = {
  'official-sdk': [
    R('fm1_engine_render', 'routing', 'Audio block callback: fills 128 stereo frames of signed Q23 output, called once per block from the I2S/DMA interrupt', 'sdk/include/fm1_engine_control.h:5-10'),
    R('fm1_audio_irq', 'routing', 'I2S/DMA interrupt handler that calls the engine and copies the block into the free DMA half', 'app/board/audio.c'),
    R('fm1_output_mix', 'routing', 'Output stage: master gain ramp, USB and Bluetooth mixing, 24-bit clip', 'app/audio_output.h:9'),
    R('fm1_audio_start', 'routing', 'Starts the audio interface', 'app/board/fm1_audio.h:28'),
    R('fm1_app_midi_received', 'midi', 'Application callback for every received MIDI message (routing task, must not block)', 'sdk/include/fm1.h:34-36'),
    R('fm1_app_sysex', 'midi', 'Application callback for complete SysEx frames (F0…F7, at most 1024 bytes)', 'sdk/include/fm1.h:94-100'),
    R('fm1_midi_send', 'midi', 'Queue a MIDI message on the default outputs', 'sdk/include/fm1.h:22-25'),
    R('fm1_midi_send_port', 'midi', 'Queue a complete MIDI message on one port (DIN, USB or BLE)', 'sdk/include/fm1.h:26-33'),
    R('fm1_midi_post', 'midi', 'Post a MIDI message from the local keys into the instrument', 'sdk/include/fm1.h:40-44'),
    R('groove_screen_init', 'screen', 'UI entry point: initialises the screen module', 'app/instrument.h:279-280'),
    R('groove_screen_control', 'screen', 'UI entry point: one control tick (input, edits, drawing)', 'app/instrument.h:279-280'),
    R('fm1_screen_init', 'driver', 'LCD driver: initialise the 240x240 ST7789 panel', 'sdk/include/fm1.h:125-139'),
    R('fm1_screen_fill', 'driver', 'LCD driver: fill a rectangle with one RGB565 colour', 'sdk/include/fm1.h:125-139'),
    R('fm1_screen_blit', 'driver', 'LCD driver: blocking blit of native-endian RGB565 pixels', 'sdk/include/fm1.h:125-139'),
    R('fm1_screen_submit', 'driver', 'LCD driver: non-blocking DMA submit of at most 3840 pixels; the buffer is byte-swapped in place and borrowed', 'sdk/include/fm1.h:125-139'),
    R('fm1_screen_pending', 'driver', 'LCD driver: 1 while the DMA transfer runs', 'sdk/include/fm1.h:125-139'),
    R('fm1_controls_init', 'input', 'Panel scanner initialisation', 'sdk/include/fm1.h:111-124'),
    R('fm1_controls_read', 'input', 'Polling snapshot of keys, buttons, 7 encoder deltas, knob and battery (reading clears the encoder deltas)', 'sdk/include/fm1.h:111-124'),
    R('fm1_led_set', 'input', 'Set one LED (0..13 buttons, 14..40 note keys)', 'sdk/include/fm1.h:111-124'),
    R('fm1_flash_read', 'storage', 'Read from the user flash partition', 'sdk/include/fm1.h:141-167'),
    R('fm1_flash_write', 'storage', 'Write to the user flash partition (not transactional)', 'sdk/include/fm1.h:141-167'),
    R('fm1_flash_erase', 'storage', 'Erase one aligned 4 KiB sector of the user partition', 'sdk/include/fm1.h:141-167'),
    R('fm1_flash_size', 'storage', 'Size of the user flash partition', 'sdk/include/fm1.h:164'),
    R('fm1_device_start', 'init', 'Board start-up: starts the device timers and the input scan callback', 'sdk/include/fm1_device.h:8-24'),
    R('fm1_millis', 'timing', 'Millisecond time base for the control task', 'sdk/include/fm1.h:111-124'),
    R('fm1_device_ticks', 'timing', 'Free-running hardware tick counter', 'sdk/include/fm1_device.h:8-24'),
    R('groove_tempo_edit', 'timing', 'Tempo edit entry of the instrument API', 'app/instrument.h'),
    R('groove_sequence_edit', 'sequencer', 'Step edit entry of the instrument API', 'app/instrument.h:113-126'),
    R('groove_arp_set', 'sequencer', 'Arpeggiator control of the instrument API', 'app/instrument.h:101-104'),
    R('groove_effects_edit', 'effect', 'Effect parameter edit of the instrument API (reverb decay, delay time, feedback, return)', 'app/instrument.h:258-262'),
    R('groove_sends_edit', 'effect', 'Per-track reverb/delay send edit', 'app/instrument.h:258-262'),
    R('groove_project_save_slot', 'storage', 'Save the current project into one of the project slots', 'app/instrument.h:206-229'),
    R('groove_project_load_slot', 'storage', 'Load a project slot', 'app/instrument.h:206-229'),
    R('groove_source_set', 'instrument', 'Select the sound source of a track', 'app/instrument.h:30-31'),
  ].map((r) => ({ ...r, doc: `${OFFICIAL_DOC}: ${r.doc}` })),
  'fm1-base': [
    R('app_init', 'init', 'Application initialisation hook, called once by the platform', BASE_DOC),
    R('app_render', 'routing', 'Audio interrupt callback: renders n stereo frames, 24-bit, with the master level in Q12', BASE_DOC),
    R('app_panic', 'routing', 'All-sound-off hook', BASE_DOC),
    R('app_ui_init', 'screen', 'UI initialisation hook', BASE_DOC),
    R('app_frame', 'screen', 'UI frame hook, called about 60 times a second', BASE_DOC),
    R('app_input_only', 'input', 'Input-only tick while the screen is busy', BASE_DOC),
    R('app_say', 'screen', 'Two-line message hook', BASE_DOC),
    R('plat_buttons', 'input', 'Platform input: bit mask of the 14 buttons', 'include/plat.h:56-71'),
    R('plat_keys', 'input', 'Platform input: bit mask of the 27 note keys', 'include/plat.h:56-71'),
    R('plat_enc', 'input', 'Platform input: encoder detents since the last call', 'include/plat.h:56-71'),
    R('plat_master', 'input', 'Platform input: master pot 0..4096', 'include/plat.h:56-71'),
    R('plat_ms', 'timing', 'Platform millisecond clock', 'include/plat.h:56-71'),
    R('plat_midi_in', 'midi', 'Platform MIDI input', 'include/plat.h:119-140'),
    R('plat_midi_send', 'midi', 'Platform MIDI output', 'include/plat.h:119-140'),
    R('plat_midi_out', 'midi', 'Platform MIDI output (raw)', 'include/plat.h:119-140'),
    R('lcd_fill', 'driver', 'LCD driver: fill a rectangle', 'device/lcd.c'),
    R('lcd_blit', 'driver', 'LCD driver: blit RGB565 pixels', 'device/lcd.c'),
    R('cv_begin', 'screen', 'Strip canvas: begin a band', 'device/gfx.c'),
    R('cv_text', 'screen', 'Strip canvas: draw text', 'device/gfx.c'),
  ],
  'felucca-platform': [
    R('fm1_cstart', 'init', 'C entry point called from crt0: clears memory sections and starts the application', FEL_DOC),
    R('app_main', 'init', 'Application main: one-time setup followed by the endless main loop', FEL_DOC),
    R('app_audio', 'routing', 'Audio callback (audio ISR): adds n stereo frames of the instrument into the output buffer', FEL_DOC),
    R('audio_render', 'routing', 'Audio block render entry', FEL_DOC),
    R('platform_poll', 'driver', 'Platform housekeeping called from the main loop (USB, updates, input scan)', FEL_DOC),
    R('midi_get', 'midi', 'Take one received MIDI message from the platform queue', FEL_DOC),
    R('midi_send', 'midi', 'Send one MIDI message (USB and TRS)', FEL_DOC),
    R('midi_poll', 'midi', 'Drain received MIDI into the application handlers', FEL_DOC),
    R('settings_load', 'storage', 'Load the settings record from flash', FEL_DOC),
    R('settings_save', 'storage', 'Save the settings record to flash', FEL_DOC),
    R('blob_load', 'storage', 'Load a named blob from flash', FEL_DOC),
    R('blob_save', 'storage', 'Save a named blob to flash', FEL_DOC),
    R('slot_load', 'storage', 'Load a numbered slot from flash', FEL_DOC),
    R('slot_save', 'storage', 'Save a numbered slot to flash', FEL_DOC),
    R('lcd_fill', 'driver', 'LCD driver: fill a rectangle with one colour', FEL_DOC),
    R('lcd_blit', 'driver', 'LCD driver: blit RGB565 pixels', FEL_DOC),
    R('cv_begin', 'screen', 'Canvas: begin an off-screen strip', FEL_DOC),
    R('cv_blit', 'screen', 'Canvas: send the strip to the LCD', FEL_DOC),
    R('cv_text', 'screen', 'Canvas: draw text', FEL_DOC),
    R('draw_text_box', 'screen', 'Draw a line of text in a box', FEL_DOC),
    R('fm1_input_edges', 'input', 'Buttons pressed since the last call, as a bit mask', FEL_DOC),
    R('fm1_led_key', 'input', 'Set one key or button LED', FEL_DOC),
  ],
};
WORLD_RULES['felucca-bsp'] = WORLD_RULES['felucca-platform']!;
WORLD_RULES['remote-fm1'] = WORLD_RULES['fm1-base']!;

// ---------------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------------

const KIND_LABEL = new Map(ENTITY_KINDS.map((k) => [k.id, k.label]));

class Sink {
  readonly entities: Entity[] = [];
  private ids = new Set<string>();
  add(e: Omit<Entity, 'id'> & { id?: string }, idHint: string): Entity {
    let id = e.id ?? `${e.kind}:${slugify(idHint, 72)}`;
    if (this.ids.has(id)) { let n = 2; while (this.ids.has(`${id}-${n}`)) n++; id = `${id}-${n}`; }
    this.ids.add(id);
    const ent: Entity = { ...e, id, evidence: e.evidence.slice(0, 12) };
    this.entities.push(ent);
    return ent;
  }
}

const srcEv = (ctx: SourceContext, file: number, line: number, endLine = line, note?: string): EvidenceRef => ({ type: 'source', file: ctx.model.files[file]!.path, line, endLine: Math.max(line, endLine), ...(note ? { note } : {}) });
const binEv = (address: number, endAddress: number, note?: string): EvidenceRef => ({ type: 'binary', address: address >>> 0, endAddress: Math.max(endAddress, address + 2) >>> 0, ...(note ? { note } : {}) });
const baseName = (p: string): string => p.slice(p.lastIndexOf('/') + 1);
const stem = (p: string): string => baseName(p).replace(/\.[^.]+$/, '');
const list = (xs: readonly string[], n = 6): string => (xs.length > n ? `${xs.slice(0, n).join(', ')} and ${xs.length - n} more` : xs.join(', '));

/** Name heuristics, in priority order. */
const NAME_RULES: Array<{ kind: EntityKind; re: RegExp }> = [
  { kind: 'midi', re: /(^|_)(midi|sysex|syx|nrpn|mmc)(_|$|\d)|note_?(on|off)\b/i },
  { kind: 'sequencer', re: /(^|_)(seq|sequencer|step|steps|pattern|patterns|pat|arp|arpeggiator|song|chain|motion|lock|locks|transport|ratchet|looper)(_|$|\d)/i },
  { kind: 'effect', re: /(^|_)(fx|effect|effects|reverb|rev|delay|dly|chorus|dist|distortion|drive|comp|compressor|limiter|eq|slicer|flanger|phaser|crush|bitcrush|sidechain|punch|echo)(_|$|\d)/i },
  { kind: 'voice', re: /(^|_)(voice|voices|poly|steal|unison|legato|glide|porta|portamento)(_|$|\d)/i },
  { kind: 'timing', re: /(^|_)(clock|clk|tempo|bpm|tick|ticks|swing|ppqn|sync|metronome|click|tap)(_|$|\d)/i },
  { kind: 'storage', re: /(^|_)(flash|store|storage|save|load|preset|presets|slot|slots|settings|blob|project|projects|bank|persist|backup|restore|upreset|favorites?|cart)(_|$|\d)/i },
  { kind: 'screen', re: /^(draw|paint|show|page|screen|ui|view|menu|gfx|cv)(_|$)|(_|^)(draw|page|screen|paint|view|menu|redraw|render_ui)$/i },
  { kind: 'input', re: /(^|_)(input|key|keys|button|buttons|btn|encoder|enc|knob|knobs|pot|panel|touch|keytouch|pad|pads|wheel)(_|$|\d)/i },
  { kind: 'dsp', re: /(^|_)(osc|oscillator|filter|svf|lpf|hpf|bpf|env|envelope|adsr|lfo|sine|saw|square|wave|wavetable|interp|dsp|fir|biquad|noise|render|synth|operator|grain|pluck|resonator|fm\d?|dx7|phase|formant|sample|sampler|drum|bass303|drum808|psg)(_|$|\d)/i },
  { kind: 'routing', re: /(^|_)(mix|mixer|master|bus|send|sends|pan|output|audio|dac|i2s|route|routing|uac)(_|$|\d)/i },
  { kind: 'driver', re: /(^|_)(spi|uart|usb|gpio|adc|i2c|dma|irq|isr|hw|hal|pwm|led|leds|lcd|st7789|sfc|ota|boot|uboot|bt|ble|wifi|sd|fatfs|timer\d?)(_|$|\d)/i },
];
const kindOfName = (name: string): EntityKind | null => { for (const r of NAME_RULES) if (r.re.test(name)) return r.kind; return null; };

const VOICE_CONST = /^(NV|NVOICE|NVOICES|N_VOICES|MAX_VOICES|VOICES|NUM_VOICES|POLY|POLYPHONY|MAX_POLY|NPART|NPARTS|NTRACK|NTRACKS|[A-Z0-9]+_(VOICES|POLY|POLYPHONY|TRACKS|PARTS))$/;
const TIMING_CONST = /^(FS|SR|SAMPLE_RATE|SAMPLERATE|BLOCK|BLOCK_SIZE|BLOCK_FRAMES|HALF_FRAMES|APP_BLOCK|PPQN|PPQ|[A-Z0-9]+_(SAMPLE_RATE|BLOCK_FRAMES|BLOCK_WORDS|CHANNELS|PPQN|HARDWARE_RATE)|TEMPO_(MIN|MAX|DEFAULT)|BPM_(MIN|MAX|DEFAULT))$/;
const STORAGE_CONST = /^(?:[A-Z0-9]+_)*(FLASH|STORE|STORAGE|PROJECT|PROJ|SLOT|SLOTS|SETTINGS|SAMPLE_BANK|BANK|USER|SECTOR|PRESET|PRESETS|BLOB)(?:_[A-Z0-9]+)*_(OFF|OFFSET|OFFS|ADDR|ADDRESS|BASE|START|END|SECTOR|SECTORS|SIZE|BYTES|SLOTS|COUNT|MAGIC|VERSION|VER|MAX)$|^(SECTOR_MAX|SECTOR_SIZE|FLASH_SIZE|NSLOT|NSLOTS|NPROJECT|NPROJECTS)$/;
const ASSET_NAME = /(font|glyph|icon|logo|image|img|bitmap|bmp|sprite|wave|wavetable|sample|pcm|sine|lut|table|tab|palette)/i;
const PAGE_PREFIX = /^(PG|PAGE|SCR|SCREEN|VIEW|MENU|LAYER|UI|MODE|ST)_/;

function parseParamRows(initText: string, env: (n: string) => number | null, form: 'max-def' | 'min-max-def', line: number): EntityParam[] {
  const out: EntityParam[] = [];
  for (const row of initRows(initText)) {
    const cells = initRows(row.replace(/^\.\w+\s*=\s*/, ''));
    if (cells.length < 3) continue;
    const m = /^"((?:[^"\\]|\\.)*)"$/.exec(cells[0]!.replace(/^\.\w+\s*=\s*/, ''));
    if (!m) continue;
    const nums: number[] = [];
    let options: string | null = null;
    // `{"WAVE", F_ENUM, 0, 4, 0, …}`: an identifier right after the label is the value kind, not a number of the range
    const rest = form === 'min-max-def' && /^[A-Za-z_]\w*$/.test(cells[1]!.replace(/^\.\w+\s*=\s*/, '')) ? cells.slice(2) : cells.slice(1);
    rest.forEach((c, i) => {
      const cc = c.replace(/^\.\w+\s*=\s*/, '');
      const v = evalConstExpr(cc, env);
      if (v !== null) nums.push(v);
      else if (i > 0 && /^[A-Za-z_]\w*$/.test(cc) && cc !== 'NULL' && nums.length >= 2) options = cc;
    });
    if (form === 'max-def' && nums.length >= 2) out.push({ name: m[1]!, min: 0, max: nums[0]!, default: nums[1]!, ...(options ? { unit: `names: ${options}` } : {}), line });
    else if (form === 'min-max-def' && nums.length >= 3) out.push({ name: m[1]!, min: nums[0]!, max: nums[1]!, default: nums[2]!, line });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Per-file extraction (cached by file content + include closure)
// ---------------------------------------------------------------------------------------------

/** Cache of per-file extraction results keyed by file content and include closure. */
export interface UnitCache { get(key: string): Entity[] | undefined; set(key: string, entities: Entity[]): void }

/** Cache key of one file's extraction (content, include closure, world, extractor version). */
export function unitKey(ctx: SourceContext, file: number, world: ApiWorld): string {
  const f = ctx.model.files[file]!;
  return hashText(SEMANTIC_VERSION, world, f.path, f.hash, ...ctx.closure(file).map((k) => ctx.model.files[k]!.hash));
}

/** Extract evidenced semantic entities from one device source unit, including inferred note/render lifecycle modules; test/tool sources are excluded and classification confidence remains explicit. */
function extractUnit(ctx: SourceContext, file: number, world: ApiWorld): Entity[] {
  const sc = ctx.facts[file]?.scan as CScanResult | null | undefined;
  if (!sc) return [];
  const rec = ctx.model.files[file]!;
  if (rec.role === 'test' || rec.role === 'tool' || rec.role === 'web' || rec.role === 'doc') return [];
  const sink = new Sink();
  const fname = baseName(rec.path), fstem = stem(rec.path);
  const closure = ctx.closure(file);
  const env = (n: string): number | null => ctx.consts.get(n) ?? null;
  const localMacros = new Map<string, { params: string[] | null; body: string }>();
  for (const k of [...closure, file]) for (const mac of ctx.facts[k]?.scan?.macros ?? []) if (mac.body && mac.body.length < 300) localMacros.set(mac.name, { params: mac.params, body: mac.body });
  const hostSim = rec.role === 'host-sim';
  const common = { world, attrs: hostSim ? { hostSimulation: true } : undefined };

  // Sound modules without a platform registration table still expose a note/trigger and render lifecycle.
  const modules=new Map<string,typeof sc.functions>();
  for(const fn of sc.functions){const match=/^(.*)_(note_on|noteoff|note_off|noteon|render|process|trigger|strike)$/.exec(fn.name);if(match&&match[1]){const list=modules.get(match[1])??[];list.push(fn);modules.set(match[1],list);}}
  for(const [prefix,functions]of modules){
    const render=functions.find(fn=>/_(render|process)$/.test(fn.name));
    if(!render||!functions.some(fn=>/_(note_?on|trigger|strike)$/.test(fn.name)))continue;
    sink.add({...common,kind:'instrument',name:prefix.replace(/_/g,' '),confidence:'inferred',extractor:'heuristic.instrument-lifecycle',summary:`Candidate sound module: ${functions.map(fn=>fn.name).join(', ')} share note/trigger and audio-processing entry points in ${rec.path}. Source-backed candidate, not proof of an independently playable or active engine.`,evidence:functions.map(fn=>srcEv(ctx,file,fn.line,fn.endLine,fn.name)),symbols:[render.name,...functions.filter(fn=>fn!==render).map(fn=>fn.name)]},`${fstem}-sound-${prefix}`);
  }

  // -- engine tables (Felucca lineage): `static const engine_t ENG_X = { "NAME", …, { {"WAVE", F_ENUM, 0, 4, 0, …}, … }, …, note_on, render }`
  for (const g of sc.globals) {
    if (!g.init || g.dims.length || !/\bengine_t\b/.test(g.type) || g.type.includes('*')) continue;
    const rows = initRows(g.init.text);
    let name: string | null = null;
    let params: EntityParam[] = [];
    for (const r of rows) {
      const body = r.replace(/^\.(\w+)\s*=\s*/, '');
      const field = /^\.(\w+)\s*=/.exec(r)?.[1] ?? null;
      const s = /^"((?:[^"\\]|\\.)*)"$/.exec(body);
      if (s && name === null && (field === null || field === 'name')) { name = s[1]!; continue; }
      if (!params.length && body.startsWith('{') && (field === null || field === 'edit' || field === 'params')) {
        const p = parseParamRows(body, env, 'min-max-def', g.line);
        if (p.length >= 2) params = p;
      }
    }
    const fns = g.init.refs.filter((r) => ctx.fnByName.has(r));
    sink.add({
      ...common, kind: 'instrument', name: name ?? g.name, confidence: 'verified-source', extractor: 'felucca.engine-table',
      summary: `Sound engine "${name ?? g.name}" defined by the engine_t record ${g.name}${params.length ? ` with ${params.length} edit parameters (${list(params.map((p) => p.name), 8)})` : ''}${fns.length ? `; callbacks ${list(fns, 4)}` : ''}.${g.init.truncated ? ' The initialiser was longer than the scanner keeps; later fields are not listed.' : ''}`,
      evidence: [srcEv(ctx, file, g.line, g.endLine, 'engine_t definition')], params, symbols: [g.name, ...fns],
    }, `${fstem}-${g.name}`);
  }
  // -- engine registration table: `static const engine_t *const ENGINES[N] = { &ENG_ANALOG, … }`
  for (const g of sc.globals) {
    if (!g.init || !g.dims.length || !/\bengine_t\b/.test(g.type) || !g.type.includes('*')) continue;
    const members = g.init.refs.filter((r) => /^ENG_/.test(r));
    sink.add({
      ...common, kind: 'instrument', name: `${g.name} (engine registration table)`, confidence: 'verified-source', extractor: 'felucca.engine-registry',
      summary: `Engine registration table ${g.name}: ${members.length} entries in source order (${list(members, 16)}). Entries inside #if blocks are listed whether or not the build enables them.`,
      evidence: [srcEv(ctx, file, g.line, g.endLine)], symbols: [g.name, ...members], attrs: { ...(common.attrs ?? {}), entries: members.length },
    }, `${fstem}-${g.name}-registry`);
  }
  // -- parameter tables: fm1_param_t (official: name, max, default, names) and param_desc-like tables
  for (const g of sc.globals) {
    if (!g.init || g.dims.length !== 1) continue;
    const official = /\bfm1_param_t\b/.test(g.type) && !g.type.includes('*');
    const generic = !official && /\b\w*(param|ctrl|control)\w*_t\b|\bstruct \w*(param|ctrl)\w*/.test(g.type) && !g.type.includes('*');
    if (!official && !generic) continue;
    const expanded = expandMacros(g.init.text, localMacros);
    const params = parseParamRows(expanded, env, official ? 'max-def' : 'min-max-def', g.line);
    if (params.length < 1) continue;
    sink.add({
      ...common, kind: 'instrument', name: `${fstem}.${g.name}`, confidence: official ? 'verified-source' : 'inferred', extractor: official ? 'official.param-table' : 'heuristic.param-table',
      summary: `Parameter table ${g.name} in ${fname}: ${params.length} parameters (${list(params.map((p) => `${p.name} ${p.min}..${p.max} default ${p.default}`), 6)}).${expanded !== g.init.text ? ' Rows written through macros were expanded.' : ''}`,
      evidence: [srcEv(ctx, file, g.line, g.endLine, 'parameter table')], params, symbols: [g.name], attrs: { ...(common.attrs ?? {}), paramTable: true, stem: fstem },
    }, `params-${fstem}-${g.name}`);
  }

  // -- pages: enum members assigned to a page/screen/mode variable in this file
  const assigned = new Map<string, number[]>();
  for (const fn of sc.functions) for (const s of fn.stateSets) { const v = s.value.replace(/^[\^|+&-]= /, '').trim(); if (/^[A-Z][A-Z0-9_]*$/.test(v)) (assigned.get(v) ?? assigned.set(v, []).get(v)!).push(s.line); }
  const stringArrays = sc.globals.filter((g) => g.init && g.dims.length === 1 && /char\s*\*/.test(g.type) && (g.init.count ?? 0) >= 2);
  let pageEnumFound = false;
  for (const t of sc.types) {
    if (t.kind !== 'enum' || !t.members || t.members.length < 2) continue;
    const used = t.members.filter((m) => assigned.has(m.name));
    const prefixed = t.members.filter((m) => PAGE_PREFIX.test(m.name)).length >= Math.max(2, t.members.length * 0.6) && /^(PG|PAGE|SCR|SCREEN|VIEW|MENU)_/.test(t.members[0]!.name);
    if (used.length < 2 && !prefixed) continue;
    pageEnumFound = true;
    const official = world === 'official-sdk' && fname === 'screen.c';
    const real = t.members.filter((m) => !/(_COUNT|_N|_NUM|_MAX|_LAST)$/.test(m.name) && !/^(N|NUM)_/.test(m.name));
    const titles = stringArrays.find((g) => g.init!.count === real.length && /page|screen|title|menu|name/i.test(g.name));
    const titleRows = titles ? initRows(titles.init!.text).map((r) => /^"(.*)"$/.exec(r)?.[1] ?? null) : [];
    real.slice(0, 80).forEach((m, i) => {
      const lines = assigned.get(m.name) ?? [];
      sink.add({
        ...common, kind: 'screen', name: titleRows[i] ? `${m.name} ("${titleRows[i]}")` : m.name, confidence: official || used.length >= 2 ? (official ? 'verified-source' : 'inferred') : 'inferred',
        extractor: official ? 'official.page-enum' : used.length >= 2 ? 'heuristic.page-enum-by-assignment' : 'heuristic.page-enum-by-prefix',
        summary: `Page id ${m.name}${m.value !== null ? ` = ${m.value}` : ''} in ${fname}${lines.length ? `; assigned to the page state at line${lines.length > 1 ? 's' : ''} ${lines.slice(0, 5).join(', ')}` : '; no direct assignment found in this file'}.`,
        evidence: [srcEv(ctx, file, m.line, m.line, `enum ${t.name}`), ...lines.slice(0, 3).map((l) => srcEv(ctx, file, l, l, 'assignment'))], symbols: [m.name],
      }, `${fstem}-page-${m.name}`);
    });
  }

  // -- functions by role ---------------------------------------------------------------------
  const ruleNames = new Set((WORLD_RULES[world] ?? []).map((r) => r.name));
  const groups = new Map<EntityKind, typeof sc.functions>();
  const draws: typeof sc.functions = [];
  for (const fn of sc.functions) {
    if (ruleNames.has(fn.name)) continue; // handled at tree level with the contract's wording
    let kind = kindOfName(fn.name);
    if (!kind && (rec.role === 'driver' || rec.role === 'platform' || rec.role === 'loader')) kind = 'driver';
    if (!kind && rec.role === 'engine') kind = 'dsp';
    if (!kind && rec.role === 'ui') kind = 'screen';
    if (!kind) continue;
    if (kind === 'screen') draws.push(fn);
    (groups.get(kind) ?? groups.set(kind, []).get(kind)!).push(fn);
  }
  if (draws.length && draws.length <= 40) {
    groups.delete('screen');
    for (const fn of draws) {
      const texts = fn.strings.map((s) => s.text).filter((s) => /[A-Za-z]{2}/.test(s)).slice(0, 5);
      sink.add({
        ...common, kind: 'screen', name: fn.name, confidence: 'inferred', extractor: 'heuristic.draw-function',
        summary: `Function ${fn.name} in ${fname} (${fn.endLine - fn.line + 1} lines) matches the drawing-function name pattern${texts.length ? `; text literals: ${texts.map((s) => `"${s}"`).join(', ')}` : ''}.`,
        evidence: [srcEv(ctx, file, fn.line, fn.endLine)], symbols: [fn.name],
      }, `${fstem}-${fn.name}`);
    }
  }
  for (const [kind, fns] of groups) {
    const sorted = [...fns].sort((a, b) => (b.endLine - b.line) - (a.endLine - a.line));
    sink.add({
      ...common, kind, name: `${KIND_LABEL.get(kind)} code in ${fname}`, confidence: 'inferred', extractor: 'heuristic.name',
      summary: `${fns.length} function${fns.length > 1 ? 's' : ''} in ${rec.path} matched by name${rec.role !== 'app' ? ` or by the file's role (${rec.role})` : ''}: ${list(sorted.map((f) => f.name), 10)}.`,
      evidence: sorted.slice(0, 8).map((f) => srcEv(ctx, file, f.line, f.endLine, f.name)), symbols: sorted.slice(0, 24).map((f) => f.name), attrs: { ...(common.attrs ?? {}), functions: fns.length },
    }, `${fstem}-${kind}-code`);
  }

  // -- input handlers: which control is tested where ------------------------------------------
  const byControl = new Map<string, Array<{ line: number; action: string; fn: string; via: string }>>();
  for (const fn of sc.functions) for (const c of fn.controls) (byControl.get(c.control) ?? byControl.set(c.control, []).get(c.control)!).push({ line: c.line, action: c.action, fn: fn.name, via: c.via });
  let nCtl = 0;
  for (const [control, uses] of byControl) {
    if (nCtl++ >= 120) break;
    const first = uses.slice(0, 3).map((u) => `line ${u.line} in ${u.fn}: \`${u.action}\``);
    sink.add({
      ...common, kind: 'input', name: `${control} in ${fname}`, confidence: 'verified-source', extractor: 'generic.control-use',
      summary: `Control constant ${control} is tested or passed at ${uses.length} place${uses.length > 1 ? 's' : ''} in ${fname}. Guarded code, quoted: ${first.join(' | ')}. This is the code as written; conditions around it were not evaluated.`,
      evidence: uses.slice(0, 8).map((u) => srcEv(ctx, file, u.line, u.line, u.via === 'case' ? 'case label' : u.via === 'arg' ? 'passed to a call' : 'if condition')),
      symbols: [control, ...new Set(uses.map((u) => u.fn))].slice(0, 12), attrs: { ...(common.attrs ?? {}), control, uses: uses.length },
    }, `${fstem}-${control}`);
  }

  // -- transitions: assignments to page / screen / mode state ----------------------------------
  for (const fn of sc.functions) {
    if (!fn.stateSets.length) continue;
    const byVar = new Map<string, typeof fn.stateSets>();
    for (const s of fn.stateSets) (byVar.get(s.variable) ?? byVar.set(s.variable, []).get(s.variable)!).push(s);
    for (const [variable, sets] of byVar) {
      const triggers = sets.map((s) => fn.controls.find((c) => c.line === s.line || (c.line <= s.line && s.line - c.line <= 2 && c.action.includes(variable)))?.control ?? null);
      sink.add({
        ...common, kind: 'transition', name: `${variable} changes in ${fn.name}`, confidence: 'verified-source', extractor: 'generic.state-assignment',
        summary: `${fn.name} (${fname}) assigns the UI state variable "${variable}" ${sets.length} time${sets.length > 1 ? 's' : ''}: ${sets.slice(0, 8).map((s, i) => `${variable} ${s.value.startsWith('^=') || s.value.startsWith('|=') || s.value.startsWith('+=') || s.value.startsWith('-=') ? s.value : '= ' + s.value} (line ${s.line}${triggers[i] ? `, near a test of ${triggers[i]}` : ''})`).join('; ')}. The control association is by proximity in the source.`,
        evidence: sets.slice(0, 8).map((s) => srcEv(ctx, file, s.line, s.line)), symbols: [fn.name, variable, ...triggers.filter((t): t is string => !!t)],
      }, `${fstem}-${fn.name}-${variable}`);
    }
  }
  void pageEnumFound;

  // -- constants: polyphony, timing, storage layout, register addresses ------------------------
  const constGroups: Array<{ kind: EntityKind; re: RegExp; label: string; items: Array<{ name: string; value: number; line: number }> }> = [
    { kind: 'voice', re: VOICE_CONST, label: 'Polyphony / part-count constants', items: [] },
    { kind: 'timing', re: TIMING_CONST, label: 'Audio timing constants', items: [] },
    { kind: 'storage', re: STORAGE_CONST, label: 'Storage layout constants', items: [] },
  ];
  const mmio: Array<{ name: string; value: number; line: number }> = [];
  const consider = (name: string, value: number | null, line: number): void => {
    if (value === null) return;
    for (const g of constGroups) if (g.re.test(name)) { g.items.push({ name, value, line }); return; }
    if (/^[A-Z][A-Z0-9_]+$/.test(name) && Number.isInteger(value) && ((value >= 0x10000 && value < 0x60000 && (value & 3) === 0) || (value >= 0x01ee0000 && value < 0x01f00000))) mmio.push({ name, value, line });
  };
  for (const mac of sc.macros) if (!mac.params) consider(mac.name, mac.value ?? env(mac.name), mac.line);
  for (const t of sc.types) for (const mem of t.members ?? []) consider(mem.name, mem.value, mem.line);
  for (const g of constGroups) {
    if (!g.items.length) continue;
    const fmt = (v: number): string => (g.kind === 'storage' && v >= 4096 ? `${hex(v)} (${v})` : String(v));
    sink.add({
      ...common, kind: g.kind, name: `${g.label} in ${fname}`, confidence: 'verified-source', extractor: 'generic.named-constants',
      summary: `${g.label} defined in ${rec.path}: ${list(g.items.map((i) => `${i.name} = ${fmt(i.value)}`), 12)}. Values are the constants as defined; which build options select them was not evaluated.`,
      evidence: g.items.slice(0, 10).map((i) => srcEv(ctx, file, i.line, i.line, i.name)), symbols: g.items.slice(0, 24).map((i) => i.name),
      attrs: { ...(common.attrs ?? {}), ...Object.fromEntries(g.items.slice(0, 16).map((i) => [i.name, i.value])) },
    }, `${fstem}-${g.kind}-constants`);
  }
  if (mmio.length >= 2) {
    sink.add({
      ...common, kind: 'driver', name: `Register addresses in ${fname}`, confidence: 'verified-source', extractor: 'generic.mmio-constants',
      summary: `${mmio.length} constants in ${rec.path} have values inside the chip's peripheral address ranges: ${list(mmio.map((i) => `${i.name} = ${hex(i.value)}`), 10)}.`,
      evidence: mmio.slice(0, 10).map((i) => srcEv(ctx, file, i.line, i.line, i.name)), symbols: mmio.slice(0, 24).map((i) => i.name),
    }, `${fstem}-registers`);
  }

  // -- assets and tables ----------------------------------------------------------------------
  const assetGlobals = sc.globals.filter((g) => g.init && g.dims.length >= 1 && ((g.init.count ?? 0) >= 64 || (ASSET_NAME.test(g.name) && (g.init.count ?? 0) >= 8)) && (g.init.numeric || (g.init.count ?? 0) >= 64));
  for (const g of assetGlobals.slice(0, 40)) {
    const what = /font|glyph/i.test(g.name) ? 'font / glyph data' : /icon|logo|image|img|bitmap|bmp|sprite/i.test(g.name) ? 'image data' : /wave|sine|sample|pcm/i.test(g.name) ? 'waveform / sample data' : 'numeric table';
    sink.add({
      ...common, kind: 'asset', name: `${g.name} (${what})`, confidence: 'inferred', extractor: 'heuristic.table-name-and-size',
      summary: `Constant array ${g.name} in ${fname}: type ${g.type}${g.dims.map((d) => `[${d}]`).join('')}, ${g.init!.count} top-level elements${g.init!.preview.length ? `, first values ${g.init!.preview.slice(0, 6).join(', ')}` : ''}. Classified as ${what} by its name and size.`,
      evidence: [srcEv(ctx, file, g.line, g.endLine)], symbols: [g.name], attrs: { ...(common.attrs ?? {}), elements: g.init!.count ?? 0 },
    }, `${fstem}-${g.name}`);
  }
  // -- SysEx byte tables ------------------------------------------------------------------------
  for (const g of sc.globals) {
    if (!g.init || g.init.preview[0] !== 0xf0 || !g.init.numeric || (g.init.count ?? 0) < 3) continue;
    sink.add({
      ...common, kind: 'midi', name: `${g.name} (SysEx bytes)`, confidence: 'verified-source', extractor: 'generic.sysex-table',
      summary: `Byte table ${g.name} in ${fname} starts with 0xF0 (SysEx start): ${g.init.preview.slice(0, 12).map((v) => v.toString(16).toUpperCase().padStart(2, '0')).join(' ')}${(g.init.count ?? 0) > 12 ? ' …' : ''}.`,
      evidence: [srcEv(ctx, file, g.line, g.endLine)], symbols: [g.name],
    }, `${fstem}-${g.name}-sysex`);
  }
  return sink.entities;
}

// ---------------------------------------------------------------------------------------------
// Tree-level extraction
// ---------------------------------------------------------------------------------------------

/** Result of the source extractors. */
export interface SourceSemantics { world: ApiWorld; worldEvidence: string[]; entities: Entity[]; reextracted: string[]; reusedUnits: number }

/** Deterministic source extractors per API world plus generic ones; incremental per file. */
export function extractSourceEntities(ctx: SourceContext, opts: { cache?: UnitCache; world?: ApiWorld } = {}): SourceSemantics {
  const det = opts.world ? { world: opts.world, evidence: ['given by the caller'] } : detectWorld(ctx);
  const world = det.world;
  const m = ctx.model;
  const sink = new Sink();
  const reextracted: string[] = [];
  let reused = 0;

  m.files.forEach((f, i) => {
    if (!C_FAMILY.has(f.language) || !ctx.facts[i]?.scan) return;
    const key = unitKey(ctx, i, world);
    let ents = opts.cache?.get(key);
    if (!ents) { ents = extractUnit(ctx, i, world); opts.cache?.set(key, ents); reextracted.push(f.path); } else reused++;
    for (const e of ents) sink.add({ ...e, id: undefined }, e.id.slice(e.id.indexOf(':') + 1));
  });

  const fnAt = (f: FnRecord): EvidenceRef => srcEv(ctx, f.file, f.line, f.endLine);
  const isDevice = (f: FnRecord): boolean => { const r = m.files[f.file]!.role; return r !== 'test' && r !== 'tool' && r !== 'web' && r !== 'host-sim'; };

  // -- platform contract symbols ---------------------------------------------------------------
  for (const rule of WORLD_RULES[world] ?? []) {
    const defs = (ctx.fnByName.get(rule.name) ?? []).map((id) => m.functions[id]!);
    const device = defs.filter(isDevice), host = defs.filter((d) => !isDevice(d));
    const protos = m.symbols.filter((s) => s.kind === 'prototype' && s.name === rule.name);
    if (!defs.length && !protos.length) continue;
    const evidence: EvidenceRef[] = [...device.map(fnAt), ...protos.slice(0, 2).map((p) => srcEv(ctx, p.file, p.line, p.line, 'declaration')), ...host.slice(0, 2).map((d) => ({ ...fnAt(d), note: 'host / web build implementation' }))];
    const closed = !device.length;
    sink.add({
      kind: rule.kind, name: rule.name, world, confidence: 'verified-source', extractor: `${world}.contract`,
      summary: `${rule.role}. ${device.length ? `Defined at ${m.files[device[0]!.file]!.path}:${device[0]!.line}.` : host.length ? `Declared for the device build with no device-side definition in this tree; a host / web implementation exists at ${m.files[host[0]!.file]!.path}:${host[0]!.line}.` : 'Declared only: no definition in this tree (the implementation is outside the open source, e.g. in a binary library).'} Contract: ${rule.doc}.`,
      evidence, symbols: [rule.name], attrs: { deviceImplementationInTree: !closed },
    }, `contract-${rule.name}`);
  }

  // -- initialization order ----------------------------------------------------------------------
  const entryNames = world === 'official-sdk' ? ['main', 'app_main', 'fm1_app_start', 'groove_screen_init'] : world === 'fm1-base' ? ['app_init', 'app_ui_init', 'main'] : ['fm1_cstart', 'app_main', 'main', 'app_init'];
  for (const name of entryNames) {
    for (const id of ctx.fnByName.get(name) ?? []) {
      const f = m.functions[id]!;
      if (!isDevice(f)) continue;
      const cf = ctx.facts[f.file]?.scan?.functions.find((x) => x.name === f.name && x.line === f.line);
      if (!cf) continue;
      const before = cf.calls.filter((c) => cf.loopLine === null || c.line < cf.loopLine);
      const seq: string[] = [];
      for (const c of before) if (seq[seq.length - 1] !== c.name) seq.push(c.name);
      if (!seq.length) continue;
      sink.add({
        kind: 'init', name: `Start-up sequence in ${f.name}`, world, confidence: 'verified-source', extractor: 'generic.call-order',
        summary: `Calls in ${f.name} (${m.files[f.file]!.path}:${f.line}) in source order${cf.loopLine !== null ? ` before its endless loop at line ${cf.loopLine}` : ''}: ${seq.slice(0, 24).join(' → ')}${seq.length > 24 ? ` … (${seq.length} in total)` : ''}. Source order, not an execution trace: calls inside conditions are listed unconditionally.`,
        evidence: [fnAt(f), ...before.slice(0, 6).map((c) => srcEv(ctx, f.file, c.line, c.line, c.name))], symbols: [f.name, ...seq.slice(0, 20)], attrs: { loopLine: cf.loopLine },
      }, `init-${stem(m.files[f.file]!.path)}-${f.name}`);
    }
  }

  // -- official world: sources, synth.json -----------------------------------------------------
  if (world === 'official-sdk') officialInstruments(ctx, sink);

  // -- memory layout from linker scripts ---------------------------------------------------------
  if (m.build.memory.length) {
    const fileIdx = (p: string): number => ctx.fileIndex.get(p) ?? 0;
    sink.add({
      kind: 'resource', name: 'Linker memory regions', world, confidence: 'verified-source', extractor: 'build.linker-script',
      summary: `Memory regions declared by the linker script(s): ${m.build.memory.slice(0, 8).map((r) => `${r.name} origin ${r.originValue !== null ? hex(r.originValue) : r.origin}, length ${r.lengthValue !== null ? r.lengthValue + ' bytes' : r.length}`).join('; ')}.${m.build.entry ? ` Entry symbol: ${m.build.entry}.` : ''}`,
      evidence: m.build.memory.slice(0, 8).map((r) => srcEv(ctx, fileIdx(r.file), r.line, r.line, r.name)), attrs: Object.fromEntries(m.build.memory.slice(0, 8).map((r) => [r.name, r.lengthValue])),
    }, 'linker-memory');
  }
  // -- resource usage ----------------------------------------------------------------------------
  const deviceGlobals = m.globals.filter((g) => g.sizeBytes !== null && !['test', 'tool', 'web', 'host-sim'].includes(m.files[g.file]!.role));
  const big = [...deviceGlobals].sort((a, b) => b.sizeBytes! - a.sizeBytes!).slice(0, 12);
  if (big.length) {
    const ram = deviceGlobals.filter((g) => !g.isConst).reduce((s, g) => s + g.sizeBytes!, 0), rom = deviceGlobals.filter((g) => g.isConst).reduce((s, g) => s + g.sizeBytes!, 0);
    const unsized = m.globals.length - m.globals.filter((g) => g.sizeBytes !== null).length;
    sink.add({
      kind: 'resource', name: 'Largest data objects (from declarations)', world, confidence: 'inferred', extractor: 'generic.declared-sizes',
      summary: `Sizes computed from declarations for the pi32v2 target (ILP32): about ${ram} bytes of writable and ${rom} bytes of constant data in ${deviceGlobals.length} objects; ${unsized} more objects have sizes the scanner could not compute. Largest: ${big.slice(0, 8).map((g) => `${g.name} ${g.sizeBytes} B${g.section ? ` [${g.section}]` : ''}`).join(', ')}. This is not the linked image size: conditional compilation, padding and unused-object removal are not modelled.`,
      evidence: big.slice(0, 10).map((g) => srcEv(ctx, g.file, g.line, g.endLine, `${g.name}: ${g.sizeBytes} bytes`)), symbols: big.map((g) => g.name), attrs: { writableBytes: ram, constantBytes: rom, unsizedObjects: unsized },
    }, 'largest-data');
  }
  const bigFns = m.functions.filter(isDevice).sort((a, b) => (b.endLine - b.line) - (a.endLine - a.line)).slice(0, 10);
  if (bigFns.length) {
    sink.add({
      kind: 'resource', name: 'Largest functions (by source lines)', world, confidence: 'measured', extractor: 'generic.function-lines',
      summary: `Longest function definitions: ${bigFns.map((f) => `${f.name} ${f.endLine - f.line + 1} lines`).join(', ')}. Source lines are a proxy; code size was not measured (no build was run).`,
      evidence: bigFns.map(fnAt), symbols: bigFns.map((f) => f.name),
    }, 'largest-functions');
  }

  addUnknowns(sink, world, true, false);
  return { world, worldEvidence: det.evidence, entities: sink.entities, reextracted, reusedUnits: reused };
}

function officialInstruments(ctx: SourceContext, sink: Sink): void {
  const m = ctx.model;
  const world: ApiWorld = 'official-sdk';
  // the source enum and its display names
  let enumDef: { file: number; members: Array<{ name: string; value: number | null; line: number }>; name: string } | null = null;
  for (const [name, defs] of ctx.typesByName) {
    if (!/(^|_)(source|engine|instrument)s?$/.test(name)) continue;
    const d = defs.find((x) => x.type.kind === 'enum' && (x.type.members?.length ?? 0) >= 3);
    if (d) { enumDef = { file: d.file, members: d.type.members!, name }; break; }
  }
  let names: { file: number; g: CGlobal; rows: string[] } | null = null;
  m.files.forEach((_, i) => { for (const g of ctx.facts[i]?.scan?.globals ?? []) if (!names && g.init && /^(source|engine|instrument)s?_names$/.test(g.name)) names = { file: i, g, rows: initRows(g.init.text).map((r) => /^"(.*)"$/.exec(r)?.[1] ?? r) }; });
  const synthIdx = m.files.findIndex((f) => /(^|\/)sdk\/synth\.json$/.test(f.path));
  const synthLines = synthIdx >= 0 ? ctx.readText(synthIdx).split(/\r?\n/) : [];
  const tables = sink.entities.filter((e) => e.attrs?.paramTable === true && e.extractor === 'official.param-table');
  const nm = names as { file: number; g: CGlobal; rows: string[] } | null;

  if (enumDef) {
    const members = enumDef.members.filter((x) => !/S$|_COUNT$|_N$/.test(x.name) || !/^[A-Z]+_SOURCES$/.test(x.name)).filter((x) => !/_SOURCES$/.test(x.name));
    members.forEach((mem, i) => {
      const key = mem.name.replace(/^[A-Z]+_/, '').toLowerCase(); // GROOVE_303 -> "303"
      const display = nm && nm.rows.length === members.length ? nm.rows[i]! : mem.name;
      const myTables = tables.filter((t) => String(t.attrs?.stem ?? '').toLowerCase().includes(key));
      const main = myTables.find((t) => /\.parameters$|\.params$/.test(t.name)) ?? myTables[0];
      const synthHits: Array<{ line: number; symbol: string }> = [];
      const symRe = new RegExp(`"((?:[a-z0-9]*_)?[a-z]*${key.replace(/[^a-z0-9]/g, '')}[a-z0-9_]*)"`, 'i');
      synthLines.forEach((l, li) => { const h = symRe.exec(l); if (h && synthHits.length < 40) synthHits.push({ line: li + 1, symbol: h[1]! }); });
      const closedSyms = [...new Set(synthHits.map((h) => h.symbol))];
      const evidence: EvidenceRef[] = [srcEv(ctx, enumDef!.file, mem.line, mem.line, `enum ${enumDef!.name}`)];
      if (nm) evidence.push(srcEv(ctx, nm.file, nm.g.line, nm.g.endLine, `${nm.g.name}[${i}]`));
      for (const t of myTables.slice(0, 3)) evidence.push(...t.evidence);
      for (const h of synthHits.slice(0, 4)) evidence.push(srcEv(ctx, synthIdx, h.line, h.line, `sdk/synth.json lists ${h.symbol}`));
      sink.add({
        kind: 'instrument', name: display, world, confidence: 'verified-source', extractor: 'official.sources',
        summary: `Track sound source ${mem.name}${mem.value !== null ? ` (= ${mem.value})` : ''}, shown as "${display}".${main ? ` Parameters from ${main.symbols?.[0]} (${main.params!.length}): ${list(main.params!.map((p) => `${p.name} 0..${p.max} default ${p.default}`), 6)}.` : ' No parameter table of this source was found in the open tree.'}${myTables.length > 1 ? ` ${myTables.length} parameter tables in total.` : ''}${closedSyms.length ? ` sdk/synth.json names ${closedSyms.length} engine symbol(s) for it (${list(closedSyms, 4)}): on the device these are linked from the closed library libfm1_engine.a.` : ''}`,
        evidence, params: main?.params, symbols: [mem.name, ...closedSyms.slice(0, 12)], links: myTables.map((t) => t.id),
        attrs: { enumValue: mem.value, parameterTables: myTables.length, synthJsonSymbols: closedSyms.length, deviceEngineInTree: false },
      }, `source-${mem.name}`);
    });
  }
  if (synthIdx >= 0) {
    const find = (re: RegExp): number => synthLines.findIndex((l) => re.test(l)) + 1;
    const val = (re: RegExp): string | null => { const l = synthLines.find((x) => re.test(x)); return l ? (/:\s*("?)([^",]+)\1/.exec(l)?.[2] ?? null) : null; };
    const sealed = find(/"sealed_audio_api"/), bf = find(/"block_frames"/), sr = find(/"sample_rate"/), nf = find(/"native_format"/);
    if (bf && sr) sink.add({
      kind: 'timing', name: 'Audio block format (sdk/synth.json)', world, confidence: 'verified-source', extractor: 'official.synth-json',
      summary: `The engine contract fixes ${val(/"block_frames"/)} frames per block at ${val(/"sample_rate"/)} Hz (API ${val(/"api"/)}, kernel ABI ${val(/"kernel_abi"/)}).`,
      evidence: [srcEv(ctx, synthIdx, Math.min(bf, sr), Math.max(bf, sr))], attrs: { blockFrames: Number(val(/"block_frames"/)), sampleRate: Number(val(/"sample_rate"/)) },
    }, 'synth-json-block');
    if (sealed) sink.add({
      kind: 'routing', name: 'Sealed audio API (sdk/synth.json)', world, confidence: 'verified-source', extractor: 'official.synth-json',
      summary: `sdk/synth.json declares "sealed_audio_api": ${val(/"sealed_audio_api"/)} and describes the device engine as "${val(/"native_format"/) ?? 'unknown'}". The render path fm1_engine_render and the groove_* instrument functions are linked from that binary; their source is not part of the open tree.`,
      evidence: [srcEv(ctx, synthIdx, sealed, sealed), ...(nf ? [srcEv(ctx, synthIdx, nf, nf)] : [])],
    }, 'synth-json-sealed');
    const reqStart = find(/"sram_required"/);
    if (reqStart) {
      let end = reqStart; while (end < synthLines.length && !/\]/.test(synthLines[end - 1]!)) end++;
      const syms = synthLines.slice(reqStart, end).map((l) => /"([a-z0-9_]+)"/i.exec(l)?.[1]).filter((s): s is string => !!s);
      sink.add({
        kind: 'dsp', name: 'RAM-resident DSP kernels (sdk/synth.json sram_required)', world, confidence: 'verified-source', extractor: 'official.synth-json',
        summary: `${syms.length} DSP symbols must be placed in RAM according to sdk/synth.json: ${list(syms, 12)}.`,
        evidence: [srcEv(ctx, synthIdx, reqStart, end)], symbols: syms.slice(0, 30),
      }, 'synth-json-sram-required');
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Binary entities
// ---------------------------------------------------------------------------------------------

const STRING_BUCKETS: Array<{ kind: EntityKind; re: RegExp }> = [
  { kind: 'effect', re: /reverb|delay|chorus|phaser|distort|flang|\bfilter|\beq\b|compress|low pass|high pass|band pass|overdrive|bitcrush/i },
  { kind: 'sequencer', re: /sequenc|pattern|\bstep|\barp|swing|\bsong|ratchet|\bgate\b|\bloop/i },
  { kind: 'midi', re: /midi|sysex|\bchannel|\bcc\b|clock|\bsync\b|thru/i },
  { kind: 'storage', re: /preset|\bsave|\bload\b|\bbank|\bslot|backup|export|import|\bfile|all data|factory/i },
  { kind: 'instrument', re: /dx7|\bfm\b|operator|algorithm|\bosc|piano|\bbass|\bdrum|synth|sample|\bbrass|string|organ|\blead\b|\bpad\b/i },
  { kind: 'timing', re: /tempo|\bbpm|metronome/i },
  { kind: 'voice', re: /\bpoly|\bvoice|\bmono\b|legato|unison|glide|portamento/i },
  { kind: 'routing', re: /volume|master|mixer|output|\bpan\b|\bgain|loopback|\blevel/i },
  { kind: 'input', re: /knob|button|\bkey\b|encoder|octave|velocity|transpose/i },
  { kind: 'driver', re: /\busb|bluetooth|\bble\b|\bspi|uart|i2s|\blcd|\bdac|\badc|sdram|flash_|\botaa?\b|uboot|\bbt_/i },
  { kind: 'screen', re: /menu|\bpage|global|globe|setting|\bedit|\bhome|pitchenvel|\blfo\b|envelope|attack|decay|sustain|release/i },
];

/** Facts the binary extractors read. */
export interface BinarySemanticInput {
  code: CodeAnalysis | null;
  assets: CarvedAsset[];
  regions: RegionInfo[];
  identity: string | null;
  flashBytes: number;
  appBytes: number;
  /** True when no source tree accompanies the binary (controls which unknowns are raised). */
  binaryOnly: boolean;
  world: ApiWorld;
}

/** Entities established from a binary (directory, entry, peripherals, strings, assets, coverage) plus explicit unknowns. */
export function extractBinaryEntities(b: BinarySemanticInput): Entity[] {
  const sink = new Sink();
  const world = b.world;
  const code = b.code;

  // -- storage / layout from the package directory (measured) ----------------------------------
  for (const r of b.regions) {
    if (r.role !== 'storage' && r.role !== 'reserved' && r.role !== 'config') continue;
    sink.add({
      kind: 'storage', name: `Flash region ${r.name}`, world, confidence: 'measured', extractor: 'binary.directory',
      summary: `The image's own directory declares region ${r.name} at flash offsets ${hex(r.flashStart)}-${hex(r.flashEnd)} (${r.flashEnd - r.flashStart} bytes)${r.outsideImage ? ', outside the packaged image (not carried in the update, so its contents are not available here)' : ''}. The record format inside the region is not described by the directory.`,
      evidence: [{ type: 'package', item: `directory record ${r.name} (${r.source})` }], attrs: { flashStart: r.flashStart, flashEnd: r.flashEnd, outsideImage: r.outsideImage },
    }, `region-${r.name}`);
  }
  const app = b.regions.find((r) => r.name === 'app.bin');
  if (app) sink.add({
    kind: 'resource', name: 'Application image size', world, confidence: 'measured', extractor: 'binary.directory',
    summary: `app.bin occupies flash ${hex(app.flashStart)}-${hex(app.flashEnd)}: ${b.appBytes} bytes, mapped at CPU address ${app.cpuStart !== null ? hex(app.cpuStart) : 'n/a'}. The packaged flash image is ${b.flashBytes} bytes.`,
    evidence: [{ type: 'package', item: 'app-directory record app.bin' }, ...(app.cpuStart !== null && app.cpuEnd !== null ? [binEv(app.cpuStart, app.cpuEnd)] : [])], attrs: { appBytes: b.appBytes, flashBytes: b.flashBytes },
  }, 'app-size');

  if (!code) { addUnknowns(sink, world, false, true, 'the disassembler is unavailable or the image has no recognisable application area'); return sink.entities; }
  const fns = code.functions;
  const label = (i: number): string => fnLabel(fns[i]!);

  // -- initialization --------------------------------------------------------------------------
  const entry = fns.find((f) => f.origin === 'entry');
  if (entry) {
    sink.add({
      kind: 'init', name: 'Application entry point', world, confidence: 'decompiled', extractor: 'binary.entry',
      summary: `Execution starts at ${hex(entry.addr)} (the directory's entry address). The entry routine makes ${entry.calls.length} direct calls: ${entry.calls.slice(0, 10).map((c) => `${label(c)}`).join(', ')}${entry.calls.length > 10 ? ' …' : ''}${entry.indirectCalls ? `, plus ${entry.indirectCalls} indirect call(s) whose targets are not resolved` : ''}. Call targets are listed in address order; execution order was read from the listing, not traced.`,
      evidence: [binEv(entry.addr, entry.end, 'entry routine'), ...entry.calls.slice(0, 6).map((c) => binEv(fns[c]!.addr, fns[c]!.end, 'called from entry'))], symbols: ['entry', ...entry.calls.slice(0, 16).map(label)],
    }, 'entry');
  }
  if (code.ramCopy) sink.add({
    kind: 'init', name: 'Start-up copy of code and data to RAM', world, confidence: 'inferred', extractor: 'binary.crt0-copy-constants',
    summary: `The entry routine loads the constants ${hex(code.ramCopy.ram)} (RAM), ${hex(code.ramCopy.flash)} (flash) and ${hex(code.ramCopy.size)} (${code.ramCopy.size} bytes) before a copy loop: ${code.ramCopy.size} bytes of the image are taken to run or live in RAM. Functions inside that block are listed at their flash address and their RAM address.`,
    evidence: [binEv(code.ramCopy.flash, code.ramCopy.flash + code.ramCopy.size, 'block copied to RAM')], attrs: { ram: code.ramCopy.ram, flash: code.ramCopy.flash, bytes: code.ramCopy.size },
  }, 'ram-copy');

  // -- drivers: peripheral register references ---------------------------------------------------
  for (const p of code.peripheralRefs) {
    sink.add({
      kind: 'driver', name: `Code referencing ${p.name}`, world, confidence: p.confidence === 'verified-source' ? 'decompiled' : 'inferred', extractor: 'binary.peripheral-constants',
      summary: `${p.count} constant load${p.count > 1 ? 's' : ''} in reached code hold addresses inside ${p.name} (from ${hex(p.start)}). The register block name comes from the ${p.confidence === 'verified-source' ? 'official board headers' : 'community memory map (not verified)'}; what the code does with the registers was not analysed.`,
      evidence: p.sites.map((s) => binEv(s, s + 6, 'constant load')), attrs: { references: p.count, block: p.start },
    }, `periph-${p.name}`);
  }
  // -- timing constants --------------------------------------------------------------------------
  for (const c of code.constants) {
    const kind: EntityKind = /MIDI/.test(c.label) ? 'midi' : /USB/.test(c.label) ? 'driver' : 'timing';
    sink.add({
      kind, name: `Constant ${c.value} (${c.label})`, world, confidence: 'inferred', extractor: 'binary.notable-constant',
      summary: `The value ${c.value} is loaded at ${c.count} site${c.count > 1 ? 's' : ''} in reached code. It equals ${c.label}; that this is what the code uses it for is an inference from the value alone.`,
      evidence: c.sites.map((s) => binEv(s, s + 6)), attrs: { value: c.value, sites: c.count },
    }, `const-${c.value}`);
  }

  // -- strings by topic ------------------------------------------------------------------------
  const fnsByString = new Map<number, number[]>();
  fns.forEach((f, i) => { for (const s of f.strings) (fnsByString.get(s) ?? fnsByString.set(s, []).get(s)!).push(i); });
  const inTable = new Set<number>();
  for (const t of code.stringTables) {
    for (const s of t.strings) inTable.add(s);
    const texts = t.strings.map((s) => code.strings[s]!.text);
    let kind: EntityKind = 'screen';
    const votes = new Map<EntityKind, number>();
    for (const tx of texts) for (const bk of STRING_BUCKETS) if (bk.re.test(tx)) { votes.set(bk.kind, (votes.get(bk.kind) ?? 0) + 1); break; }
    const top = [...votes.entries()].sort((a, c) => c[1] - a[1])[0];
    if (top && top[1] >= Math.max(2, texts.length * 0.4)) kind = top[0];
    sink.add({
      kind, name: `Name table: ${texts.slice(0, 3).join(' / ')}${texts.length > 3 ? ' …' : ''}`, world, confidence: 'inferred', extractor: 'binary.string-pointer-table',
      summary: `A table of ${t.count} consecutive pointers at ${hex(t.addr)} refers to the strings ${texts.slice(0, 12).map((x) => `"${x}"`).join(', ')}${t.count > 12 ? ' …' : ''}. Tables like this usually name menu entries, pages or parameter values; the category here (${KIND_LABEL.get(kind)}) is chosen from the words in it.`,
      evidence: [binEv(t.addr, t.addr + t.count * 4, 'pointer table'), ...t.strings.slice(0, 5).map((s) => binEv(code.strings[s]!.addr, code.strings[s]!.addr + code.strings[s]!.length, `"${code.strings[s]!.text.slice(0, 24)}"`))], attrs: { entries: t.count },
    }, `strtab-${t.addr.toString(16)}`);
  }
  for (const bk of STRING_BUCKETS) {
    const hits: number[] = [];
    code.strings.forEach((s, i) => { if (!inTable.has(i) && s.mapped && bk.re.test(s.text) && hits.length < 400) hits.push(i); });
    if (hits.length < 2) continue;
    hits.sort((a, c) => code.strings[c]!.refs - code.strings[a]!.refs);
    const users = new Set<number>();
    for (const h of hits) for (const f of fnsByString.get(h) ?? []) users.add(f);
    sink.add({
      kind: bk.kind, name: `Strings about ${KIND_LABEL.get(bk.kind)!.toLowerCase()}`, world, confidence: 'inferred', extractor: 'binary.string-keyword',
      summary: `${hits.length} strings in the image match the keyword list for ${KIND_LABEL.get(bk.kind)!.toLowerCase()}, e.g. ${hits.slice(0, 8).map((h) => `"${code.strings[h]!.text.slice(0, 32)}"`).join(', ')}. ${users.size ? `${users.size} function(s) load the address of at least one of them (${[...users].slice(0, 6).map(label).join(', ')}).` : 'No constant load of their addresses was found in reached code.'} Keyword matches only suggest where the feature lives.`,
      evidence: [...hits.slice(0, 6).map((h) => binEv(code.strings[h]!.addr, code.strings[h]!.addr + code.strings[h]!.length, `"${code.strings[h]!.text.slice(0, 24)}"`)), ...[...users].slice(0, 5).map((f) => binEv(fns[f]!.addr, fns[f]!.end, 'references a matching string'))],
      symbols: [...users].slice(0, 16).map(label), attrs: { strings: hits.length, referencingFunctions: users.size },
    }, `strings-${bk.kind}`);
  }

  // -- assets ----------------------------------------------------------------------------------
  for (const a of b.assets) {
    sink.add({
      kind: 'asset', name: `${a.kind} at flash ${hex(a.flashOffset)}`, world, confidence: 'inferred', extractor: `carve.${a.heuristic}`,
      summary: `Carved by the "${a.heuristic}" heuristic (score ${a.score.toFixed(2)}): ${a.detail}. ${a.bytes} bytes${a.width && a.height ? `, guessed ${a.width}x${a.height}` : ''}.${a.refs ? ` ${a.refs} constant load(s) point at its first byte.` : ''} A heuristic hit, not an identified file.`,
      evidence: [a.addr !== null ? binEv(a.addr, a.addr + a.bytes) : { type: 'package', item: `flash offset ${hex(a.flashOffset)}` }], attrs: { assetId: a.id, bytes: a.bytes, heuristic: a.heuristic, score: a.score },
    }, a.id);
  }

  // -- resources ---------------------------------------------------------------------------------
  const largest = [...fns].sort((x, y) => y.size - x.size).slice(0, 10);
  sink.add({
    kind: 'resource', name: 'Code coverage and function sizes', world, confidence: 'measured', extractor: 'binary.coverage',
    summary: `${fns.length} functions found (${code.origins.call} from direct calls, ${code.origins.pointer} from pointers to a prologue, ${code.origins.prologue} from prologue patterns in unreached gaps). Control flow reaches ${code.coverage.reachedBytes} of ${code.length - code.coverage.paddingBytes} non-padding bytes (${code.coverage.reachedPctOfContent} %); with a linear walk of the rest at most ${code.coverage.linearPctOfContent} % decodes, which includes data that happens to decode. ${code.coverage.paddingBytes} bytes are padding. Largest functions: ${largest.slice(0, 6).map((f) => `${fnLabel(f)} ${f.size} B`).join(', ')}.`,
    evidence: largest.slice(0, 8).map((f) => binEv(f.addr, f.end, `${f.size} bytes`)), symbols: largest.map(fnLabel),
    attrs: { functions: fns.length, reachedPct: code.coverage.reachedPctOfContent, linearPct: code.coverage.linearPctOfContent, instructions: code.coverage.instructions },
  }, 'coverage');
  if (code.fpuInstructions) sink.add({
    kind: 'dsp', name: 'Floating-point code', world, confidence: 'decompiled', extractor: 'binary.fpu-classes',
    summary: `${code.fpuInstructions} single-precision FPU instructions were decoded in reached code, concentrated in ${fns.filter((f) => f.fpu > 0).length} functions; the heaviest are ${[...fns].sort((x, y) => y.fpu - x.fpu).slice(0, 6).filter((f) => f.fpu).map((f) => `${fnLabel(f)} (${f.fpu})`).join(', ')}. Heavy FPU use is typical of DSP code but does not identify it.`,
    evidence: [...fns].sort((x, y) => y.fpu - x.fpu).slice(0, 8).filter((f) => f.fpu).map((f) => binEv(f.addr, f.end, `${f.fpu} FPU instructions`)), attrs: { fpuInstructions: code.fpuInstructions },
  }, 'fpu');
  const named = fns.filter((f) => f.name && f.origin !== 'entry');
  if (named.length) {
    const byConf = new Map<string, BinFunction[]>();
    for (const f of named) (byConf.get(f.nameConfidence ?? 'inferred') ?? byConf.set(f.nameConfidence ?? 'inferred', []).get(f.nameConfidence ?? 'inferred')!).push(f);
    for (const [conf, list2] of byConf) {
      const groups = new Map<EntityKind, BinFunction[]>();
      for (const f of list2) { const k = kindOfName(f.name!) ?? 'resource'; (groups.get(k) ?? groups.set(k, []).get(k)!).push(f); }
      for (const [kind, fs] of groups) sink.add({
        kind, name: `Named functions (${KIND_LABEL.get(kind)!.toLowerCase()}, ${conf === 'verified-source' ? 'from a build map' : 'by shape match'})`, world, confidence: conf as Confidence, extractor: conf === 'verified-source' ? 'binary.map-symbols' : 'binary.shape-match',
        summary: `${fs.length} function(s) carry names ${conf === 'verified-source' ? 'matched by address from a linker map of this build' : 'assigned because their instruction-class sequence equals exactly one reference function (a pattern match: the name can be wrong)'}: ${fs.slice(0, 12).map((f) => `${f.name} @ ${hex(f.addr)}`).join(', ')}${fs.length > 12 ? ' …' : ''}. Sorted into this category by the name.`,
        evidence: fs.slice(0, 10).map((f) => binEv(f.addr, f.end, f.name!)), symbols: fs.slice(0, 30).map((f) => f.name!), attrs: { functions: fs.length, source: fs[0]!.nameSource },
      }, `named-${kind}-${conf}`);
    }
  }
  addUnknowns(sink, world, false, b.binaryOnly);
  return sink.entities;
}

// ---------------------------------------------------------------------------------------------
// Unknowns: what the extractors could not establish, with the next step
// ---------------------------------------------------------------------------------------------

const UNKNOWN_QUESTIONS: Record<EntityKind, { q: string; source: string; binary: string }> = {
  instrument: { q: 'Which instruments / engines exist and what are their parameters?', source: 'Add an extractor for this firmware\'s engine registration (look for its engine table or source enum) or annotate it by hand.', binary: 'Parameter and engine names live in data tables; decompile the functions that reference the name tables (Ghidra, blocked: B-3) or trace parameter changes in the Twin.' },
  dsp: { q: 'Which DSP blocks make up the signal path?', source: 'Classify the render callbacks reachable from the audio callback in the call graph.', binary: 'Trace the audio interrupt in the emulator (PC sampling) and decompile its hot functions.' },
  voice: { q: 'How are voices allocated (polyphony, stealing)?', source: 'Find the note-on handler from the MIDI callback in the call graph and read its allocation loop.', binary: 'Observe polyphony limits in the Twin by playing chords; static analysis cannot name the allocator.' },
  sequencer: { q: 'Is there a sequencer / pattern engine, and what is its data format?', source: 'Search the symbol index for step / pattern structures and the transport handler.', binary: 'Compare storage contents before and after recording a pattern in the Twin.' },
  timing: { q: 'What clocks the firmware (sample rate, block size, tempo sources)?', source: 'Read the audio start-up and timer set-up code.', binary: 'Measure audio frames per second and block cadence in the Twin.' },
  effect: { q: 'Which effects exist and where are they in the path?', source: 'Follow the calls made from the audio callback after the voice render.', binary: 'A/B the output in the Twin while toggling effect parameters.' },
  routing: { q: 'What is the audio routing from engines to the output?', source: 'Start at the audio callback named by the platform contract and follow its callees.', binary: 'Sample the PC during the audio interrupt in the Twin and order the hot functions.' },
  midi: { q: 'Which MIDI and SysEx messages are handled?', source: 'Read the MIDI callback\'s switch on the status byte and the SysEx handler.', binary: 'Send each message class in the Twin and record which produce audio, LCD or state changes.' },
  screen: { q: 'Which screens / pages exist?', source: 'Find the page state variable and its enum, or the draw dispatch.', binary: 'Drive every button in the Twin and cluster the distinct LCD frames.' },
  transition: { q: 'Which control changes to which screen?', source: 'Read the handlers that assign the page state.', binary: 'Record LCD frame changes per button press in the Twin.' },
  input: { q: 'Which control does what?', source: 'Read the input poll in the main loop / UI frame.', binary: 'Record audio and LCD activity per control event in the Twin.' },
  storage: { q: 'What is stored where (formats, offsets)?', source: 'Read the storage module\'s offsets and record structures.', binary: 'Diff flash snapshots from the Twin around save actions.' },
  driver: { q: 'Which peripherals are driven and how?', source: 'Inventory the HAL / board files.', binary: 'Log MMIO accesses in the emulator (needs a tracing build of the Twin core).' },
  init: { q: 'What is the initialization order?', source: 'Read the entry function before its main loop.', binary: 'Trace the first calls from the entry point in the emulator.' },
  asset: { q: 'Which assets (fonts, images, wavetables, samples) are embedded?', source: 'Inventory constant tables and the asset directory.', binary: 'Assets may be compressed; decompress known containers (LZMA) before carving.' },
  resource: { q: 'How much flash and RAM does it use?', source: 'Build it and read the linker map (no build was run).', binary: 'RAM use needs a memory high-water mark from the emulator.' },
};

function addUnknowns(sink: Sink, world: ApiWorld, fromSource: boolean, binaryOnly: boolean, reason?: string): void {
  const have = new Set(sink.entities.map((e) => e.kind));
  for (const k of ENTITY_KINDS) {
    // behaviour-level kinds stay open for a binary-only firmware even when string hints exist
    const behavioural = binaryOnly && ['voice', 'dsp', 'routing', 'transition', 'input', 'sequencer', 'midi', 'instrument', 'effect', 'screen'].includes(k.id);
    const hintsOnly = behavioural && sink.entities.filter((e) => e.kind === k.id).every((e) => e.confidence === 'inferred');
    if (have.has(k.id) && !hintsOnly) continue;
    const u = UNKNOWN_QUESTIONS[k.id];
    sink.add({
      kind: k.id, name: `Not established: ${k.label.toLowerCase()}`, world, confidence: 'unknown', extractor: fromSource ? 'unknown.source' : 'unknown.binary',
      summary: `${u.q} ${reason ? `Not established because ${reason}.` : fromSource ? 'No extractor produced an entity of this kind from the source tree.' : hintsOnly && have.has(k.id) ? 'Only string and constant hints exist for a binary without source; behaviour is not established.' : 'Nothing in the binary analysis establishes it.'}`,
      evidence: [], question: u.q, nextStep: fromSource ? u.source : u.binary,
    }, `unknown-${k.id}`);
  }
  if (world === 'official-sdk' && fromSource) {
    const extra: Array<[EntityKind, string, string, string]> = [
      ['init', 'Control tick symbol of the closed library', 'Which symbol does libfm1_engine.a call for the periodic control tick? The build requires obfuscated callbacks named fm1_r_<hash> (sdk/Build.ps1:93-99).', 'Disassemble libfm1_engine.a (binary inspection) and list its undefined symbols that the open app defines.'],
      ['routing', 'Replacing the engine on the device', 'Can an application substitute its own fm1_engine_render on the device? sdk/synth.json says "sealed_audio_api": true; it was not tested.', 'Build a variant with a stub render (needs the JieLi toolchain on Windows) and run it in the Twin.'],
      ['input', 'Encoder index to knob mapping', 'Which of the seven fm1_controls.encoders[] indices is which physical knob in the official app?', 'Read app/screen.c where encoders[] is indexed, or turn each knob in the Twin.'],
    ];
    for (const [kind, name, q, next] of extra) sink.add({ kind, name: `Not established: ${name}`, world, confidence: 'unknown', extractor: 'unknown.official-sdk', summary: q, evidence: [], question: q, nextStep: next }, `unknown-official-${slugify(name)}`);
  }
}

// ---------------------------------------------------------------------------------------------
// Runtime observation (input from the Twin / emulator)
// ---------------------------------------------------------------------------------------------

/** Runtime observations from the emulator (PC samples, profile, per-event activity). */
export interface RuntimeObservation {
  /** Id of the trace / tool call the numbers come from. */
  traceId: string;
  /** Sampled program counters with hit counts (the Twin samples them; `fm1_profile_report` itself has no addresses). */
  hot?: Array<{ addr: number; count: number }>;
  /** Parsed `fm1_profile_report()` of the main core: totals and histograms by micro-op / memory class. */
  profile?: { instructions?: number; insns?: number; helpers?: Record<string, number>; mem?: Record<string, number> } | null;
  /** What happened after one input event. */
  events?: Array<{ event: string; lcdChangedPixels?: number; audioRmsBefore?: number; audioRmsAfter?: number; hot?: Array<{ addr: number; count: number }> }>;
  emulator?: string;
}

/** Parse the JSON text returned by `fm1_profile_report()` (`[core0, core1|null]`). */
export function parseProfileReport(json: string): RuntimeObservation['profile'] {
  try {
    const j = JSON.parse(json) as unknown;
    const c = Array.isArray(j) ? j[0] : j;
    if (!c || typeof c !== 'object') return null;
    const o = c as Record<string, unknown>;
    return { instructions: Number(o.instructions) || 0, insns: Number(o.insns) || 0, helpers: (o.helpers as Record<string, number>) ?? {}, mem: (o.mem as Record<string, number>) ?? {} };
  } catch { return null; }
}

/** Mark entities touched by a runtime observation and add `observed` entities. Returns the updated list. */
export function applyObservations(entities: Entity[], code: CodeAnalysis | null, obs: readonly RuntimeObservation[], world: ApiWorld): Entity[] {
  const out = entities.map((e) => ({ ...e }));
  const sink = new Sink();
  for (const o of obs) {
    const hitsByFn = new Map<number, number>();
    const account = (hot: Array<{ addr: number; count: number }> | undefined, into: Map<number, number>): void => {
      if (!hot || !code) return;
      for (const h of hot) {
        let a = h.addr >>> 0;
        if (code.ramCopy && a >= code.ramCopy.ram && a < code.ramCopy.ram + code.ramCopy.size) a = code.ramCopy.flash + (a - code.ramCopy.ram);
        let lo = 0, hi = code.functions.length - 1, best = -1;
        while (lo <= hi) { const mid = (lo + hi) >> 1; if (code.functions[mid]!.addr <= a) { best = mid; lo = mid + 1; } else hi = mid - 1; }
        if (best >= 0 && a < code.functions[best]!.end) into.set(best, (into.get(best) ?? 0) + h.count);
      }
    };
    account(o.hot, hitsByFn);
    if (code && hitsByFn.size) {
      const top = [...hitsByFn.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12);
      const total = [...hitsByFn.values()].reduce((s, v) => s + v, 0);
      sink.add({
        kind: 'resource', name: `Hot functions (trace ${o.traceId})`, world, confidence: 'observed', extractor: 'runtime.pc-samples',
        summary: `Program-counter samples from ${o.emulator ?? 'the emulator'} fall mostly in: ${top.map(([f, n]) => `${fnLabel(code.functions[f]!)} ${Math.round((n / total) * 100)} %`).join(', ')}. Observed in one run; it describes that run's workload only.`,
        evidence: [{ type: 'trace', traceId: o.traceId }, ...top.slice(0, 8).map(([f]) => binEv(code.functions[f]!.addr, code.functions[f]!.end))], symbols: top.map(([f]) => fnLabel(code.functions[f]!)),
      }, `hot-${o.traceId}`);
      // entities whose binary evidence overlaps a hot function become observed-touched
      for (const e of out) {
        let hits = 0;
        for (const ev of e.evidence) if (ev.type === 'binary') for (const [f, n] of hitsByFn) { const fn = code.functions[f]!; if (ev.address < fn.end && ev.endAddress > fn.addr) hits += n; }
        if (hits) e.observed = { traceId: o.traceId, hits, note: 'program-counter samples fell inside its address range' };
      }
    }
    if (o.profile && (o.profile.insns || o.profile.instructions)) {
      const helpers = Object.entries(o.profile.helpers ?? {}).sort((a, b) => b[1] - a[1]).slice(0, 8);
      sink.add({
        kind: 'resource', name: `Emulator profile (trace ${o.traceId})`, world, confidence: 'observed', extractor: 'runtime.profile-report',
        summary: `The emulator executed ${o.profile.insns ?? 0} instructions (${o.profile.instructions ?? 0} in compiled blocks).${helpers.length ? ` Most frequent micro-ops: ${helpers.map(([k, v]) => `${k} ${v}`).join(', ')}.` : ''}${o.profile.mem ? ` Memory accesses by class: ${Object.entries(o.profile.mem).map(([k, v]) => `${k} ${v}`).join(', ')}.` : ''} The report has no addresses; it shows what kind of work ran, not where.`,
        evidence: [{ type: 'trace', traceId: o.traceId }], attrs: { instructions: o.profile.insns ?? 0 },
      }, `profile-${o.traceId}`);
    }
    for (const ev of o.events ?? []) {
      const fnHits = new Map<number, number>();
      account(ev.hot, fnHits);
      const lcd = ev.lcdChangedPixels ?? 0;
      const dRms = ev.audioRmsBefore !== undefined && ev.audioRmsAfter !== undefined ? ev.audioRmsAfter - ev.audioRmsBefore : null;
      sink.add({
        kind: 'input', name: `Observed: ${ev.event}`, world, confidence: 'observed', extractor: 'runtime.input-event',
        summary: `After the input event "${ev.event}" the LCD changed in ${lcd} pixel(s)${dRms !== null ? ` and the audio level went from ${ev.audioRmsBefore!.toFixed(4)} to ${ev.audioRmsAfter!.toFixed(4)} RMS` : ''}.${code && fnHits.size ? ` Code active afterwards: ${[...fnHits.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([f]) => fnLabel(code.functions[f]!)).join(', ')}.` : ''} One observation in ${o.emulator ?? 'the emulator'}; it shows an effect, not the full behaviour of the control.`,
        evidence: [{ type: 'trace', traceId: o.traceId, note: ev.event }, ...(code ? [...fnHits.keys()].slice(0, 5).map((f) => binEv(code.functions[f]!.addr, code.functions[f]!.end)) : [])],
        attrs: { event: ev.event, lcdChangedPixels: lcd, audioRmsDelta: dRms },
      }, `event-${o.traceId}-${ev.event}`);
    }
  }
  const ids = new Set(out.map((e) => e.id));
  for (const e of sink.entities) { let id = e.id; let n = 2; while (ids.has(id)) id = `${e.id}-${n++}`; ids.add(id); out.push({ ...e, id }); }
  return out;
}

/** Tokens helper re-exported for tools that want to show a fragment's structure. */
export const cTokens = simpleTokens;

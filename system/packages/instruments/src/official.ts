/**
 * Inventory of sound engines that exist in upstream firmware — catalogue entries and parameter schemas
 * only. Nothing here is FM1box DSP and no upstream code is copied: FM1box cannot render these engines
 * itself; in a project they are `kind: 'source'` instruments that refer to firmware/SDK code.
 *
 * Evidence: every entry cites `repo-relative path:line` in the pinned clones under vendor/upstream
 * (m-vave/fm1_open @ 4c7496da, hugelton/Felucca-Engines @ 9a304aac). Citations marked `verified-source`
 * were read directly while writing this file; see docs/discovery/upstream-inventory.md for the full report.
 *
 * Official SDK (m-vave/fm1_open): on the device every engine is inside the proprietary binary
 * `sdk/lib/libfm1_engine.a` (no source supplied). An open C implementation of the same engines ships in
 * `web/` and `third_party/synth/`, but the build uses it only for the browser simulator ("The web version
 * builds from the included C sources", README.md:60). Parameter values are integers 0..max ("pot
 * positions, not Hz or milliseconds", app/instrument.h:142).
 */
import type { ComponentManifest, ComponentParam, EvidenceItem } from './manifest';

const OPEN = 'm-vave__fm1_open';
const FE = 'hugelton__Felucca-Engines';

const slug = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+(.)?/g, (_m, c: string | undefined) => (c ? c.toUpperCase() : ''));

/** Raw integer parameter `0..max` as published in an `fm1_param_t` table. */
function raw(name: string, max: number, def: number, options?: string[], id = slug(name)): ComponentParam {
  return {
    id, name, type: options ? 'enum' : 'int', min: 0, max, default: def, step: 1, curve: 'linear',
    ...(options ? { options } : {}), static: false, modulatable: false,
  };
}
function ranged(name: string, min: number, max: number, def: number, extra: Partial<ComponentParam> = {}): ComponentParam {
  return { id: slug(name), name, type: extra.options ? 'enum' : 'int', min, max, default: def, step: 1, curve: 'linear', static: false, modulatable: false, ...extra };
}
const v = (claim: string, cite: string): EvidenceItem => ({ claim, cite, confidence: 'verified-source' });

const DEVICE_BINARY: EvidenceItem[] = [
  v('The device build links the instrument from the frozen binary sdk/lib/libfm1_engine.a', `${OPEN}/sdk/Build.ps1:346`),
  v('"The library renders the instrument; APP mixes external audio" (audio interrupt)', `${OPEN}/app/board/audio.c:42-43`),
  v('The engine binary is proprietary; "No proprietary SDK source is supplied"', `${OPEN}/THIRD_PARTY.md:29-35`),
  v('Open C sources of the engines are compiled only for the web build', `${OPEN}/README.md:60`),
  v('Track sources: GROOVE_DX7, GROOVE_303, GROOVE_808, GROOVE_PSG, GROOVE_PLUCK, GROOVE_SAMPLE', `${OPEN}/app/instrument.h:19-27`),
  v('Panel names "DX7 FM", "BASS 303", "DRUM 808", "PSG", "PLUCK", "SAMPLER"', `${OPEN}/app/screen.c:149`),
];
const DEVICE_UNKNOWNS = [
  'Whether the proprietary on-device engine behaves identically to the open web/simulator C sources is not established (no device or emulator comparison exists).',
  'Whether a custom APP can replace or extend the sealed audio API on the device is unknown (sdk/synth.json:5 "sealed_audio_api": true).',
];

function official(
  id: string, name: string, category: string, description: string, symbol: string,
  opts: {
    license: string; upstream?: string; files: string[]; entry: string[]; voices: number | null; params?: ComponentParam[];
    parts?: { id: string; name: string; params: ComponentParam[] }[]; evidence: EvidenceItem[]; unknowns?: string[];
    presets?: ComponentManifest['presets']; tags?: string[];
  },
): ComponentManifest {
  const params = opts.params ?? [];
  const defaults: Record<string, number> = {};
  for (const p of params) defaults[p.id] = p.default;
  return {
    id, name, category, kind: 'engine', tier: 'official', description,
    ports: [], params,
    presets: opts.presets ?? (params.length ? [{ id: 'default', name: 'Published defaults', values: defaults }] : []),
    dependencies: ['firmware:m-vave/fm1_open', 'binary:sdk/lib/libfm1_engine.a'],
    controlHints: params.slice(0, 4).map((p, slot) => ({ param: p.id, slot, label: p.name })),
    targets: [
      { target: 'fm1-device', status: 'supported', note: 'Part of the official firmware; rendered by the proprietary libfm1_engine.a.' },
      { target: 'web-simulator', status: 'supported', note: 'M-VAVE\'s own WASM workbench builds the open C sources.' },
      { target: 'host-ts', status: 'unsupported', note: 'FM1box does not reimplement this engine; use the Twin with the upstream sources/firmware.' },
    ],
    provenance: {
      origin: 'upstream:m-vave/fm1_open', url: 'https://github.com/m-vave/fm1_open', revision: '4c7496daac04a95ff10d1afdcc8f9ead2dbabc41',
      path: opts.files[0], license: opts.license, confidence: 'verified-source',
      note: 'Catalogue entry transcribed from the pinned upstream clone; parameter tables cited per file:line.',
    },
    license: opts.license,
    tags: ['official', ...(opts.tags ?? [])],
    engine: {
      kind: 'source', symbol, device: 'proprietary-on-device', source: 'open-source-simulator', sourceLicense: opts.license,
      upstreamOrigin: opts.upstream, files: opts.files, entryPoints: opts.entry, voices: opts.voices, parts: opts.parts ?? [],
      evidence: [...opts.evidence, ...DEVICE_BINARY], unknowns: [...(opts.unknowns ?? []), ...DEVICE_UNKNOWNS],
    },
  };
}

// ---- DRUM 808 parameter tables (third_party/synth/drum808.c:17-36) ------------------------------------
const DIST = ['DIODE', 'CLIP', 'SAT', 'BFZ', 'PDIST', 'FOLD', 'CRUSH'];
const DR = (): ComponentParam[] => [raw('Drive', 127, 0), raw('Dist', 6, 0, DIST)];
const SEND = (): ComponentParam[] => [raw('Rev', 127, 0), raw('Dly', 127, 0), raw('Pan', 127, 64)];
const P7 = (n: string, d: number): ComponentParam => raw(n, 127, d);
const DRUM_PARTS: { id: string; name: string; params: ComponentParam[] }[] = [
  { id: 'BD', name: 'Bass drum', params: [P7('Level', 64), P7('Tone', 42), P7('Decay', 87), P7('Tune', 64), P7('Attack', 24), ...DR(), P7('Pan', 64)] },
  { id: 'SD', name: 'Snare drum', params: [P7('Level', 64), P7('Tone', 64), P7('Snappy', 89), P7('Tune', 64), P7('Decay', 108), ...DR(), ...SEND()] },
  { id: 'LT', name: 'Low tom', params: [P7('Level', 64), P7('Tune', 64), P7('Decay', 68), raw('Sound', 1, 0, ['TOM', 'CONGA']), ...DR(), ...SEND()] },
  { id: 'MT', name: 'Mid tom', params: [P7('Level', 64), P7('Tune', 64), P7('Decay', 56), raw('Sound', 1, 0, ['TOM', 'CONGA']), ...DR(), ...SEND()] },
  { id: 'HT', name: 'High tom', params: [P7('Level', 64), P7('Tune', 64), P7('Decay', 53), raw('Sound', 1, 0, ['TOM', 'CONGA']), ...DR(), ...SEND()] },
  { id: 'RS', name: 'Rim shot', params: [P7('Level', 64), P7('Tune', 64), P7('Decay', 40), raw('Sound', 1, 0, ['RIM', 'CLAVE']), ...DR(), ...SEND()] },
  { id: 'CP', name: 'Clap', params: [P7('Level', 64), P7('Tune', 64), P7('Decay', 64), P7('Attack', 32), raw('Sound', 1, 0, ['CLAP', 'MARAC']), ...DR(), ...SEND()] },
  { id: 'CB', name: 'Cowbell', params: [P7('Level', 64), P7('Tune', 64), P7('Decay', 62), ...DR(), ...SEND()] },
  { id: 'CY', name: 'Cymbal', params: [P7('Level', 64), P7('Decay', 70), P7('Tune', 64), ...DR(), ...SEND()] },
  { id: 'OH', name: 'Open hat', params: [P7('Level', 64), P7('Decay', 74), P7('Tune', 64), ...DR(), ...SEND()] },
  { id: 'CH', name: 'Closed hat', params: [P7('Level', 64), P7('Tune', 64), P7('Decay', 47), ...DR(), ...SEND()] },
  { id: 'KIT', name: 'Kit', params: [P7('Level', 100), P7('Accent', 127), raw('Choke', 2, 1, ['OFF', 'CH>OH', 'BOTH'])] },
];

// ---- DX7 parameter tables (labels app/screen.c:137-148; limits web/engine/sound.c:1440-1450) --------------
const dx = (name: string, max: number, offset: number): ComponentParam => ({ ...raw(name, max, 0, undefined, `p${offset}`), unit: `offset ${offset}` });
const DX7_OPERATOR: ComponentParam[] = [
  dx('EG rate 1', 99, 0), dx('EG rate 2', 99, 1), dx('EG rate 3', 99, 2), dx('EG rate 4', 99, 3),
  dx('EG level 1', 99, 4), dx('EG level 2', 99, 5), dx('EG level 3', 99, 6), dx('EG level 4', 99, 7),
  dx('Breakpoint', 99, 8), dx('Left depth', 99, 9), dx('Right depth', 99, 10), dx('Left curve', 3, 11), dx('Right curve', 3, 12),
  dx('Rate scaling', 7, 13), dx('AM sensitivity', 3, 14), dx('Velocity sensitivity', 7, 15), dx('Output level', 99, 16),
  dx('Oscillator mode', 1, 17), dx('Coarse', 31, 18), dx('Fine', 99, 19), dx('Detune', 14, 20),
];
const DX7_GLOBAL: ComponentParam[] = [
  dx('Pitch EG rate 1', 99, 126), dx('Pitch EG rate 2', 99, 127), dx('Pitch EG rate 3', 99, 128), dx('Pitch EG rate 4', 99, 129),
  dx('Pitch EG level 1', 99, 130), dx('Pitch EG level 2', 99, 131), dx('Pitch EG level 3', 99, 132), dx('Pitch EG level 4', 99, 133),
  dx('Algorithm', 31, 134), dx('Feedback', 7, 135), dx('Oscillator sync', 1, 136), dx('LFO speed', 99, 137), dx('LFO delay', 99, 138),
  dx('LFO pitch mod depth', 99, 139), dx('LFO amp mod depth', 99, 140), dx('LFO sync', 1, 141), dx('LFO wave', 5, 142),
  dx('Pitch mod sensitivity', 7, 143), dx('Transpose', 48, 144),
];

/**
 * Engines of the official M-VAVE FM-1 firmware (tier `official`, kind `engine`): on the device each lives in
 * the proprietary `libfm1_engine.a`; FM1box cannot render them. Parameters are raw integer pot positions
 * 0..max as published by the SDK, each fact cited with its evidence and confidence.
 */
export const OFFICIAL_ENGINES: ComponentManifest[] = [
  official('official.dx7', 'DX7 FM', 'fm',
    'Six-operator DX7-style FM engine of the official firmware (MSFA/Dexed port). Patches are 156-byte expanded DX7 voices; 128 programs, 16 of them factory.',
    'GROOVE_DX7', {
      license: 'GPL-3.0-only WITH GPL-3.0-linking-exception', upstream: 'MSFA / Dexed msfa (Apache-2.0)',
      files: ['web/synth/synth_dx7.h', 'web/synth/dx7synth.c', 'web/synth/dx7core.c', 'web/synth/dx7note.c', 'web/synth/dx7env.c', 'web/synth/dx7lfo.c', 'app/fm_library.c', 'app/fm_factory.c'],
      entry: ['synth_dx7_create(uint8_t max_voices, uint32_t sample_rate, uint16_t block_samples)', 'synth_dx7_midi(synth, expanded_patch, message, message_bytes)', 'synth_dx7_render(synth_dx7_t *synth, int32_t *output, size_t samples)'],
      voices: 8, params: DX7_GLOBAL,
      parts: [{ id: 'OP', name: 'Operator (x6; operator 6 at offset 0, operator 1 at 105)', params: DX7_OPERATOR }, { id: 'GLOBAL', name: 'Voice', params: DX7_GLOBAL }],
      presets: [],
      evidence: [
        v('Expanded patch is 156 bytes', `${OPEN}/web/synth/synth_dx7.h:12`),
        v('Create / MIDI / render entry points; render adds one mono Q24 block', `${OPEN}/web/synth/synth_dx7.h:26-55`),
        v('Created with GROOVE_VOICES (8) voices at FM1_SAMPLE_RATE / FM1_BLOCK_FRAMES', `${OPEN}/web/engine/sound.c:910`),
        v('Edit pages, labels and expanded-patch offsets (fm_pages)', `${OPEN}/app/screen.c:136-148`),
        v('Parameter maxima per offset (op_max[21], global_max[19])', `${OPEN}/web/engine/sound.c:1440-1450`),
        v('128 programs, 16 factory programs', `${OPEN}/app/fm_patch.h:5`),
        v('FM model derives from MSFA / Dexed msfa, Apache-2.0', `${OPEN}/THIRD_PARTY.md:10`),
      ],
      unknowns: ['Parameter defaults are patch data, not a table; the 0 defaults listed here are placeholders, not published values.', 'Factory patch names were not transcribed.'],
      tags: ['fm', '6-op'],
    }),
  official('official.bass303', 'BASS 303', 'subtractive',
    'Monophonic acid bass of the official firmware (Open303 adaptation with two drive modes); up to 4 voices.',
    'GROOVE_303', {
      license: 'MIT', upstream: 'Open303 (Robin Schmidt), MIT',
      files: ['third_party/synth/bass303.c', 'third_party/synth/bass303.h', 'web/synth/voices.c'],
      entry: ['bass303_bank_note(b, mono, note, velocity, cents)', 'bass303_bank_render(b, mono, int32_t *out, int32_t *scratch)'],
      voices: 4,
      params: [
        raw('Cutoff', 127, 64), raw('Reso', 127, 64), raw('EnvMod', 127, 64), raw('Decay', 127, 64), raw('Accent', 127, 64),
        raw('Wave', 1, 0, ['Saw', 'Sqr']), raw('Tune', 127, 64), raw('Volume', 127, 96), raw('Drive', 127, 0),
        raw('DrvTyp', 2, 1, ['Off', 'Soft', 'RAT']), raw('Slide', 127, 21), raw('AccDec', 127, 7),
      ],
      evidence: [
        v('Parameter table (12 entries: name, max, default, names)', `${OPEN}/third_party/synth/bass303.c:15-18`),
        v('BASS303_VOICES = 4', `${OPEN}/third_party/synth/bass303.h:18`),
        v('Open303 origin, MIT, with FM1 drive modes', `${OPEN}/third_party/synth/bass303.c:1-6`),
      ],
      tags: ['bass', 'mono'],
    }),
  official('official.drum808', 'DRUM 808', 'drums',
    'Eleven-part analogue-style drum machine of the official firmware (DaisySP / Plaits drum models) with per-part drive and sends.',
    'GROOVE_808', {
      license: 'MIT', upstream: 'DaisySP / Plaits drums, MIT',
      files: ['third_party/synth/drum808.c', 'third_party/synth/drum808.h', 'web/synth/voices.c'],
      entry: ['drum808_kit_trigger(d, part, velocity)', 'drum808_kit_render_st(d, left, right, rev, dly)'],
      voices: 11, params: DRUM_PARTS[11]!.params, parts: DRUM_PARTS,
      evidence: [
        v('Per-part parameter tables and counts {8,10,9,9,9,9,10,8,8,8,8,3}', `${OPEN}/third_party/synth/drum808.c:17-36`),
        v('Parts BD SD LT MT HT RS CP CB CY OH CH + KIT', `${OPEN}/third_party/synth/drum808.h:8`),
        v('DaisySP/Plaits origin, MIT', `${OPEN}/THIRD_PARTY.md:8`),
      ],
      tags: ['drums', 'kit'],
    }),
  official('official.psg', 'PSG', 'chip',
    'Programmable sound generator voice of the official firmware (emu2149: YM2149 / AY-3-8910), 8 notes.',
    'GROOVE_PSG', {
      license: 'GPL-3.0-only WITH GPL-3.0-linking-exception (adapter); MIT (emu2149)', upstream: 'emu2149 (Mitsutaka Okazaki), MIT',
      files: ['web/synth/psg.c', 'third_party/synth/psg.h', 'third_party/synth/emu2149.c'],
      entry: ['psg_note(p, note, velocity, cents)', 'psg_render(p, int32_t *out, unsigned frames)'],
      voices: 8,
      params: [raw('MODE', 3, 0, ['YM', 'AY', 'NOISE', 'MIX']), raw('NOISE', 31, 16), raw('TUNE', 48, 24), raw('RELEASE', 127, 32)],
      evidence: [
        v('Parameter table MODE/NOISE/TUNE/RELEASE', `${OPEN}/web/synth/psg.c:13-15`),
        v('PSG_VOICES = 8, PSG_PARAMS = 4', `${OPEN}/third_party/synth/psg.h:7`),
        v('emu2149 origin, MIT', `${OPEN}/THIRD_PARTY.md:11`),
      ],
      tags: ['chip'],
    }),
  official('official.pluck', 'PLUCK', 'physical',
    'Plucked-string voice of the official firmware (DaisySP String model), 8 voices.',
    'GROOVE_PLUCK', {
      license: 'MIT', upstream: 'DaisySP String, MIT',
      files: ['third_party/synth/pluck.c', 'third_party/synth/pluck.h'],
      entry: ['pluck_note(p, note, velocity, cents)', 'pluck_render(p, int32_t *out, unsigned frames)'],
      voices: 8,
      params: [raw('DECAY', 127, 90), raw('BRIGHT', 127, 100), raw('TUNE', 48, 24), raw('RELEASE', 127, 35)],
      evidence: [
        v('Parameter table DECAY/BRIGHT/TUNE/RELEASE', `${OPEN}/third_party/synth/pluck.c:19-20`),
        v('PLUCK_VOICES = 8, PLUCK_PARAMS = 4', `${OPEN}/third_party/synth/pluck.h:7`),
      ],
      tags: ['pluck'],
    }),
  official('official.sampler', 'SAMPLER', 'sampling',
    'Eight-pad sample player of the official firmware (SEA-compressed samples in user flash), 24 voices.',
    'GROOVE_SAMPLE', {
      license: 'GPL-3.0-only WITH GPL-3.0-linking-exception; SEA codec MIT', upstream: 'M-VAVE; SEA codec (MIT)',
      files: ['web/synth/sampledrum.c', 'third_party/synth/sampledrum.h', 'app/synth/sampledrum.h', 'app/samples.c', 'sdk/include/fm1_sea.h'],
      entry: ['sampledrum_trigger(s, pad, velocity)', 'sampledrum_render(s, int32_t *out, unsigned frames)', 'sampledrum_bind(pad, data, bytes, frames, name)'],
      voices: 24,
      params: [],
      parts: [{ id: 'PAD', name: 'Pad (x8)', params: [raw('Level', 127, 100), raw('Tune', 48, 24), raw('Length', 127, 127), raw('Choke', 4, 0), raw('Variation', 3, 1), raw('Vel LPF', 127, 96)] }],
      presets: [],
      evidence: [
        v('Per-pad parameter table Level/Tune/Length/Choke/Variation/Vel LPF', `${OPEN}/web/synth/sampledrum.c:48-50`),
        v('SAMPLE_DRUM_PADS = 8, SAMPLE_DRUM_VOICES = 24, SAMPLE_DRUM_PARAMS = 6', `${OPEN}/app/synth/sampledrum.h:7`),
        v('SEA codec, MIT', `${OPEN}/THIRD_PARTY.md:12`),
      ],
      tags: ['sampler', 'pads'],
    }),
];

// ---- Felucca-Engines (community, MIT) ----------------------------------------------------------------

function felucca(
  id: string, name: string, category: string, description: string, file: string, line: string,
  params: ComponentParam[], presets: [string, number[]][], presetLines: string,
): ComponentManifest {
  return {
    id: `felucca.${id}`, name: `${name} (Felucca)`, category, kind: 'engine', tier: 'community', description,
    ports: [], params,
    presets: presets.map(([pname, values]) => ({
      id: slug(pname), name: pname, values: Object.fromEntries(params.map((p, i) => [p.id, values[i]!])),
    })),
    dependencies: ['firmware:hugelton/Felucca', 'source:hugelton/Felucca-Engines'],
    controlHints: params.slice(0, 4).map((p, slot) => ({ param: p.id, slot, label: p.name })),
    targets: [
      { target: 'fm1-device', status: 'supported', note: 'Runs in the Felucca community firmware (not the official firmware).' },
      { target: 'host-ts', status: 'unsupported', note: 'FM1box does not reimplement this engine.' },
    ],
    provenance: {
      origin: 'upstream:hugelton/Felucca-Engines', url: 'https://github.com/hugelton/Felucca-Engines', revision: '9a304aac5b2c29b14f38b8c7777f2dea5531bb92',
      path: file, license: 'MIT', confidence: 'verified-source',
      note: 'Copyright (c) 2026 Leo Kuroshita (@kurogedelic), Hügelton Instruments. Catalogue entry only; no code copied.',
    },
    license: 'MIT',
    tags: ['community', 'felucca', category],
    engine: {
      kind: 'source', symbol: `ENG_${id.toUpperCase()}`, device: 'not-on-official-firmware', source: 'open-source', sourceLicense: 'MIT',
      upstreamOrigin: 'Felucca 1.8.4 engine set', files: [file, 'src/felucca_engine.h', 'src/dsp.c'], entryPoints: ['engine_t.note_on(track, voice)', 'engine_t.render(track, voice, int32_t *out, uint32_t n, const vmod_t *m)'],
      voices: 8, parts: [],
      evidence: [
        v('Edit parameter table (label, format, min, max, default)', `${FE}/${file}:${line}`),
        v('Presets (name, eight edit values)', `${FE}/${file}:${presetLines}`),
        v('param_desc_t { label, fmt, min, max, def, names, unit }', `${FE}/src/felucca_engine.h:78-84`),
        v('MIT licence', `${FE}/LICENSE:1-3`),
      ],
      unknowns: ['Preset values other than the eight edit parameters (envelope, filter, FX sends, pattern) are not transcribed.'],
    },
  };
}
const pct = (n: string, d: number): ComponentParam => ranged(n, 0, 127, d);
const en = (n: string, options: string[], d = 0): ComponentParam => ranged(n, 0, options.length - 1, d, { options });

/**
 * Engines of the community Felucca firmware (hugelton/Felucca-Engines, MIT; tier `community`): not on the
 * official firmware. Each lists its eight edit parameters (raw integers) and transcribed presets, with citations.
 */
export const COMMUNITY_ENGINES: ComponentManifest[] = [
  felucca('analog', 'ANALOG', 'subtractive', 'Two band-limited oscillators (saw, square, triangle, sine, PWM, sync, sub), noise, drive and a state-variable filter.', 'src/eng_analog.c', '221-228',
    [en('WAVE', ['SAW', 'SQR', 'TRI', 'SIN', 'PWM', 'SYNC', 'SUB']), ranged('DTN', 0, 127, 10, { unit: 'ct' }), pct('MIX', 64), pct('NOIS', 0), pct('CUT', 90), pct('RES', 30), pct('DRV', 0), pct('KTR', 64)],
    [['SAW LEAD', [0, 12, 64, 0, 90, 30, 10, 64]], ['SOFT PAD', [0, 20, 64, 4, 60, 10, 0, 32]], ['SQR BASS', [1, 0, 0, 0, 50, 70, 40, 64]], ['PWM STR', [4, 8, 40, 0, 75, 20, 0, 48]],
      ['ACID', [0, 0, 0, 0, 50, 100, 25, 64]], ['SINE KEY', [3, 6, 50, 0, 127, 0, 0, 0]], ['RAVE', [4, 30, 64, 0, 85, 20, 30, 64]], ['SUB BASS', [3, 0, 0, 0, 40, 0, 20, 0]],
      ['PLUCK', [0, 8, 50, 0, 30, 40, 0, 64]], ['BRASS', [0, 10, 64, 0, 45, 20, 10, 64]], ['WIND', [0, 0, 0, 90, 30, 90, 0, 0]], ['STRINGS', [0, 25, 64, 0, 70, 10, 0, 32]]], '203-214'),
  felucca('lofi', 'LOFI', 'chip', 'Chip voice: pulse, triangle, saw, shift-register noise and wave memory with bit depth, sample hold, sweep and arpeggio.', 'src/eng_lofi.c', '228-235',
    [en('CHIP', ['4BIT', '4B/2', '8BIT', '1BIT', 'STEP']), en('WAVE', ['PLS', 'TRI', 'SAW', 'NOIS', 'WRAM']), ranged('DUTY', 0, 127, 64), pct('CRSH', 0), pct('SWP', 0), pct('VIB', 0), en('ARP', ['OFF', 'OCT', 'MAJ', 'MIN']), pct('TONE', 127)],
    [['PULSE LD', [0, 0, 32, 0, 0, 20, 0, 127]], ['WAVE BASS', [1, 1, 0, 0, 0, 0, 0, 90]], ['ARP 8BIT', [2, 0, 96, 0, 0, 0, 2, 110]], ['WAVE LEAD', [0, 4, 92, 0, 0, 18, 0, 110]], ['STEP LEAD', [4, 0, 40, 34, 0, 16, 0, 127]]], '215-221'),
  felucca('trio', 'TRIO', 'subtractive', 'Three oscillators with ring modulation, hard sync and combined waves into a 12 dB/oct multimode filter.', 'src/eng_trio.c', '359-366',
    [ranged('WAVE', 0, 15, 0), ranged('INT2', -24, 24, 0, { unit: 'st' }), ranged('INT3', -24, 24, -12, { unit: 'st' }), ranged('DTN', 0, 50, 6, { unit: 'ct' }), en('MODE', ['LP', 'BP', 'HP', 'NOT']), pct('CUT', 80), pct('RES', 40), pct('PW', 64)],
    [['FAT BASS', [0, 0, -12, 9, 0, 62, 45, 64]], ['ARP LEAD', [2, 12, 0, 4, 0, 88, 25, 32]], ['SYNC LEAD', [9, 9, 0, 0, 0, 82, 30, 64]], ['RING BELL', [13, 0, 18, 6, 1, 96, 30, 64]], ['CHIP CHOIR', [1, 0, 12, 7, 1, 62, 95, 40]]], '348-352'),
  felucca('wheel', 'WHEEL', 'additive', 'Tonewheel-style additive organ: nine drawbar partials, 16 registrations, percussion, key click, drive and rotary effect.', 'src/eng_wheel.c', '285-292',
    [ranged('REG', 0, 15, 4), ranged('SUB', -8, 8, 0), ranged('BODY', -8, 8, 0), ranged('TOP', -8, 8, 0), en('PERC', ['OFF', '2ND', '3RD', '2SOFT', '3SOFT', '2SLOW', '3SLOW']), pct('CLICK', 40), pct('DRV', 0), en('ROTR', ['OFF', 'SLOW', 'FAST'], 1)],
    [['FULL ORGAN', [15, 0, 0, 0, 0, 30, 20, 1]], ['JAZZ PERC', [4, 0, 0, 0, 2, 50, 8, 1]], ['GOSPEL', [6, 0, 0, 0, 1, 60, 40, 2]], ['SOFT FLUTE', [1, 0, -2, 0, 0, 10, 0, 1]], ['ROCK DRIVE', [7, 0, 0, 0, 0, 70, 100, 2]]], '274-278'),
  felucca('noise', 'NOISE', 'noise', 'White / pink / brown noise, random impulses and shift-register noise through a resonant filter with drift and a bit crusher.', 'src/eng_noise.c', '257-264',
    [en('MODE', ['ANLG', 'DUST', 'LFSR', 'META']), pct('COLR', 64), pct('FREQ', 80), pct('RES', 30), pct('TRK', 64), pct('DENS', 0), pct('DRFT', 0), pct('CRSH', 0)],
    [['WIND', [0, 64, 70, 100, 127, 0, 70, 0]], ['RAIN', [1, 30, 88, 80, 64, 105, 40, 0]], ['ARCADE', [2, 0, 127, 0, 127, 112, 0, 84]], ['METAL', [3, 0, 100, 40, 100, 32, 0, 0]]], '245-250'),
  felucca('phase', 'PHASE', 'phase-distortion', 'Phase distortion: eight waves, a second wave every other cycle, a detuned second line, sub oscillator and sine wavefolder.', 'src/eng_phase.c', '280-287',
    [en('WAVE', ['SAW', 'SQR', 'PLS', 'DSIN', 'SPLS', 'RSAW', 'RTRI', 'RTRP']), ranged('WAVE2', 0, 8, 0), pct('DCW', 60), pct('ENV', 64), ranged('DTN', 0, 127, 0, { unit: 'ct' }), en('LINE', ['MIX', 'RING']), pct('SUB', 0), pct('FOLD', 0)],
    [['BRASS', [0, 0, 30, 90, 0, 0, 0, 0]], ['ORGAN', [3, 0, 40, 0, 0, 0, 0, 0]], ['STRING', [0, 4, 50, 40, 12, 0, 0, 0]], ['RESO', [5, 0, 60, 60, 0, 0, 0, 0]], ['BELL', [6, 0, 80, 50, 0, 0, 0, 0]], ['WIRE', [4, 7, 70, 40, 7, 0, 0, 0]]], '268-273'),
];

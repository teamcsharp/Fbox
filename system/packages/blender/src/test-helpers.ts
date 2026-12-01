/**
 * Test support (node only; not exported from the package entries): a fake HostServices over a temp project
 * directory with a real ProjectStore, a representative sample project, a tiny PNG codec and Blender lookup.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync, inflateSync } from 'node:zlib';
import { Project, ProjectStore, createEmptyProject, type ChangeEvent, type Command, type Widget } from '@fm1box/project-model';
import { fail, type HostServices } from '@fm1box/tools';

const here = dirname(fileURLToPath(import.meta.url));
export const PACKAGE_DIR = resolve(here, '..');
export const ADDON_DIR = join(PACKAGE_DIR, 'addon');
export const SYSTEM_ROOT = resolve(here, '../../..');
export const RESULTS_DIR = join(SYSTEM_ROOT, 'tests', 'results');

export const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

// ---------------------------------------------------------------------------------------------
// PNG (8-bit RGBA; decoder handles all five filters, as Blender writes them)
// ---------------------------------------------------------------------------------------------

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of data) c = CRC[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(kind: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const v = new DataView(out.buffer);
  v.setUint32(0, data.length);
  out.set([...kind].map((ch) => ch.charCodeAt(0)), 4);
  out.set(data, 8);
  v.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}
export function encodeTestPng(width: number, height: number, rgba: Uint8Array): Uint8Array {
  const raw = new Uint8Array((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) raw.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), y * (width * 4 + 1) + 1);
  const ihdr = new Uint8Array(13);
  const v = new DataView(ihdr.buffer);
  v.setUint32(0, width); v.setUint32(4, height); ihdr[8] = 8; ihdr[9] = 6;
  const parts = [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', new Uint8Array(deflateSync(raw))), chunk('IEND', new Uint8Array(0))];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
export function decodeTestPng(bytes: Uint8Array): { width: number; height: number; rgba: Uint8Array } {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (v.getUint32(0) !== 0x89504e47) throw new Error('not a PNG');
  let pos = 8, width = 0, height = 0, colorType = 6, depth = 8;
  const idat: Uint8Array[] = [];
  while (pos + 8 <= bytes.length) {
    const len = v.getUint32(pos);
    const kind = String.fromCharCode(...bytes.subarray(pos + 4, pos + 8));
    const body = bytes.subarray(pos + 8, pos + 8 + len);
    if (kind === 'IHDR') { width = v.getUint32(pos + 8); height = v.getUint32(pos + 12); depth = body[8]!; colorType = body[9]!; }
    else if (kind === 'IDAT') idat.push(body);
    else if (kind === 'IEND') break;
    pos += 12 + len;
  }
  if (depth !== 8 || (colorType !== 6 && colorType !== 2)) throw new Error(`unsupported PNG (depth ${depth}, colour type ${colorType})`);
  const bpp = colorType === 6 ? 4 : 3, stride = width * bpp;
  const joined = new Uint8Array(idat.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of idat) { joined.set(p, o); o += p.length; }
  const raw = new Uint8Array(inflateSync(joined));
  const rgba = new Uint8Array(width * height * 4);
  let prev = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)]!;
    const line = raw.slice(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? line[i - bpp]! : 0, b = prev[i]!, c = i >= bpp ? prev[i - bpp]! : 0;
      let pred = 0;
      if (f === 1) pred = a;
      else if (f === 2) pred = b;
      else if (f === 3) pred = (a + b) >> 1;
      else if (f === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); pred = pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      line[i] = (line[i]! + pred) & 0xff;
    }
    for (let x = 0; x < width; x++) {
      rgba[(y * width + x) * 4] = line[x * bpp]!; rgba[(y * width + x) * 4 + 1] = line[x * bpp + 1]!; rgba[(y * width + x) * 4 + 2] = line[x * bpp + 2]!;
      rgba[(y * width + x) * 4 + 3] = bpp === 4 ? line[x * bpp + 3]! : 255;
    }
    prev = line;
  }
  return { width, height, rgba };
}

/** An 8x8 two-colour checker — the project's source image asset. */
export function logoPng(): Uint8Array {
  const rgba = new Uint8Array(8 * 8 * 4);
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) rgba.set((x + y) % 2 ? [255, 162, 0, 255] : [16, 24, 32, 255], (y * 8 + x) * 4);
  return encodeTestPng(8, 8, rgba);
}

// ---------------------------------------------------------------------------------------------
// Sample project: 2 screens, every widget type, bindings, focus order, groups, a component, motions
// ---------------------------------------------------------------------------------------------

export function w(id: string, type: Widget['type'], x: number, y: number, wd: number, h: number, extra: Partial<Widget> = {}): Widget {
  return { id, type, name: extra.name ?? id, x, y, w: wd, h, visible: true, locked: false, props: {}, bindings: {}, ...extra };
}

export const LOGO_PATH = 'assets/logo.png';

export function sampleProject(): Project {
  const logo = logoPng();
  const p = createEmptyProject('Blender round trip', 'prj_blender_rt', new Date('2026-12-01T00:00:00Z'));
  return Project.parse({
    ...p,
    screens: {
      scr_main: {
        id: 'scr_main', name: 'Main', kind: 'screen', background: '#000000',
        widgets: [
          w('w_panel', 'rect', 0, 0, 240, 32, { name: 'Header panel', props: { fill: '#101820', stroke: '#FFA200', strokeWidth: 1, radius: 4 } }),
          w('w_title', 'text', 8, 8, 120, 16, { name: 'Title', props: { text: 'FM1box', color: '#FFFFFF', scale: 2, align: 'left' }, bindings: { text: { source: 'state', ref: 'patchName', format: '%s' } } }),
          w('w_cutoff', 'knob', 16, 48, 48, 48, { name: 'Cutoff', focusIndex: 0, props: { value: 0.5, min: 0, max: 1, color: '#FFA200', label: 'CUT' }, bindings: { value: { source: 'param', ref: 'g_main.cutoff', map: { inMin: 20, inMax: 20000, outMin: 0, outMax: 1 } } } }),
          w('w_volume', 'fader', 80, 48, 16, 96, { name: 'Volume', focusIndex: 1, props: { value: 0.8 }, bindings: { value: { source: 'midi', ref: 'cc:7', map: { inMin: 0, inMax: 127, outMin: 0, outMax: 1 } } } }),
          w('w_level', 'meter', 104, 48, 8, 96, { name: 'Level', props: { value: 0.25, color: '#00FF00' }, bindings: { value: { source: 'audio', ref: 'g_main.out' } } }),
          w('w_env_group', 'group', 124, 44, 108, 60, {
            name: 'Envelope group',
            children: [
              w('w_env', 'envelope', 0, 0, 108, 44, { name: 'Amp env', focusIndex: 2, props: { a: 0.1, d: 0.3, s: 0.6, r: 0.4 }, bindings: { a: { source: 'param', ref: 'g_main.attack' } } }),
              w('w_line', 'line', 0, 48, 108, 1, { name: 'Divider', props: { color: '#424142' } }),
              w('w_dot', 'ellipse', 50, 50, 8, 8, { name: 'Dot', props: { fill: '#FF0000' } }),
            ],
          }),
          w('w_logo', 'image', 200, 4, 8, 8, { name: 'Logo', props: { assetId: 'ast_logo', scale: 1 } }),
          w('w_icon', 'icon', 216, 4, 16, 16, { name: 'Play icon', props: { icon: 'play', color: '#FFFFFF', scale: 2 } }),
          w('w_wave', 'waveform', 16, 152, 96, 40, { name: 'Wave', props: { shape: 'saw', color: '#00C8FF' }, bindings: { data: { source: 'audio', ref: 'g_main.osc1' } } }),
          w('w_scope', 'scope', 124, 112, 108, 40, { name: 'Scope', visible: false, props: { color: '#00FF00' } }),
          w('w_custom', 'custom', 124, 160, 60, 32, { name: 'Custom art', locked: true, props: { ops: [{ op: 'rect', x: 0, y: 0, w: 10, h: 10, color: '#FFFFFF' }], note: 'nested "quotes" & unicode ✓' } }),
          w('w_badge', 'group', 190, 160, 40, 16, { name: 'Badge instance', componentId: 'cmp_badge', children: [w('w_badge_bg', 'rect', 0, 0, 40, 16, { props: { fill: '#FFA200' } }), w('w_badge_txt', 'text', 4, 4, 32, 8, { props: { text: 'NEW' } })] }),
        ],
      },
      scr_menu: {
        id: 'scr_menu', name: 'Menu', kind: 'menu', background: '#001122', notes: 'Preset browser',
        widgets: [
          w('m_list', 'list', 8, 8, 224, 160, { name: 'Presets', focusIndex: 0, props: { items: ['Init', 'Bass', 'Lead'], selected: 1, rowHeight: 16 }, bindings: { selected: { source: 'state', ref: 'presetIndex' } } }),
          w('m_seq', 'sequencer', 8, 176, 160, 24, { name: 'Steps', focusIndex: 2, props: { steps: 16 } }),
          w('m_tracker', 'tracker', 8, 204, 100, 28, { name: 'Tracker' }),
          w('m_roll', 'pianoroll', 112, 204, 120, 28, { name: 'Roll', focusIndex: 1 }),
          w('m_batt', 'text', 176, 176, 56, 16, { name: 'Battery', props: { text: '100%' }, bindings: { text: { source: 'device', ref: 'battery', format: '%d%%' } } }),
        ],
      },
    },
    screenOrder: ['scr_main', 'scr_menu'],
    components: {
      cmp_badge: { id: 'cmp_badge', name: 'Badge', root: w('cmp_root', 'group', 0, 0, 40, 16, { children: [w('cmp_bg', 'rect', 0, 0, 40, 16, { props: { fill: '#FFA200' } }), w('cmp_txt', 'text', 4, 4, 32, 8, { props: { text: 'NEW' } })] }) },
    },
    assets: {
      ast_logo: { id: 'ast_logo', name: 'Logo', kind: 'image', path: LOGO_PATH, bytes: logo.length, sha256: sha256(logo), width: 8, height: 8 },
    },
    motions: {
      mot_intro: {
        id: 'mot_intro', name: 'Intro', kind: 'custom', direction: 'left', durationMs: 400, easing: 'easeOut',
        tracks: [
          { target: 'w_title', property: 'x', keyframes: [{ t: 0, value: 240, easing: 'easeOut' }, { t: 200, value: 8, easing: 'linear' }] },
          { target: 'w_title', property: 'opacity', keyframes: [{ t: 0, value: 0, easing: 'easeIn' }, { t: 133, value: 255, easing: 'step' }, { t: 400, value: 128, easing: 'linear' }] },
          { target: 'w_cutoff', property: 'y', keyframes: [{ t: 0, value: -48, easing: 'bounce' }, { t: 350, value: 48, easing: 'linear' }] },
          { target: 'w_panel', property: 'w', keyframes: [{ t: 0, value: 0, easing: 'easeInOut' }, { t: 250, value: 240, easing: 'linear' }] },
          { target: 'w_panel', property: 'h', keyframes: [{ t: 0, value: 4, easing: 'linear' }, { t: 250, value: 32, easing: 'linear' }] },
          { target: 'w_dot', property: 'x', keyframes: [{ t: 0, value: 0, easing: 'linear' }, { t: 400, value: 100, easing: 'linear' }] },
          { target: 'w_env_group', property: 'w', keyframes: [{ t: 0, value: 54, easing: 'easeOut' }, { t: 400, value: 108, easing: 'linear' }] },
          { target: 'to', property: 'x', keyframes: [{ t: 0, value: 240, easing: 'easeInOut' }, { t: 400, value: 0, easing: 'linear' }] },
          { target: 'to', property: 'clipW', keyframes: [{ t: 0, value: 0, easing: 'linear' }, { t: 400, value: 240, easing: 'linear' }] },
          { target: 'from', property: 'opacity', keyframes: [{ t: 0, value: 255, easing: 'linear' }, { t: 400, value: 0, easing: 'linear' }] },
          { target: 'sprite', property: 'frame', keyframes: [{ t: 0, value: 0, easing: 'step' }, { t: 100, value: 1, easing: 'step' }, { t: 200, value: 2, easing: 'step' }] },
          { target: 'w_logo', property: 'scrollX', keyframes: [{ t: 0, value: 0, easing: 'linear' }, { t: 17, value: 3, easing: 'linear' }] },
        ],
      },
      mot_fade: { id: 'mot_fade', name: 'Fade', kind: 'fade', direction: 'left', durationMs: 150, easing: 'linear', tracks: [] },
    },
  });
}

// ---------------------------------------------------------------------------------------------
// Fake host
// ---------------------------------------------------------------------------------------------

export interface FakeHost extends HostServices {
  store: ProjectStore | null;
  projectDir: string;
  root: string;
  events: Array<{ channel: string; payload: any }>;
  applied: Array<{ command: Command; source: unknown }>;
  cleanup(): void;
}

export function createFakeHost(opts: { project?: Project | null; root?: string } = {}): FakeHost {
  const root = opts.root ?? mkdtempSync(join(tmpdir(), 'fm1box-blender-'));
  const projectDir = join(root, 'project');
  mkdirSync(projectDir, { recursive: true });
  const project = opts.project === undefined ? sampleProject() : opts.project;
  if (project?.assets.ast_logo) {
    mkdirSync(join(projectDir, 'assets'), { recursive: true });
    writeFileSync(join(projectDir, LOGO_PATH), logoPng());
  }
  const need = (): ProjectStore => host.store ?? fail('no_project', 'No project is open.');
  const host: FakeHost = {
    store: project ? new ProjectStore(project) : null,
    projectDir, root, events: [], applied: [],
    cleanup: () => rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }),
    getStore: () => host.store,
    requireStore: () => need(),
    requireProject: () => need().project,
    requireProjectDir: () => { need(); return projectDir; },
    resolveInProject: (rel: string) => {
      need();
      const full = resolve(projectDir, rel);
      if (full !== projectDir && !full.startsWith(projectDir + sep)) fail('path_outside_project', `"${rel}" is outside the project.`);
      return full;
    },
    apply: (command: Command, ctx?: unknown): ChangeEvent => {
      host.applied.push({ command, source: ctx });
      const source = typeof ctx === 'string' ? ctx : (ctx as { source?: string } | undefined)?.source === 'agent' ? 'agent' : 'user';
      return need().apply(command, { source: source as never });
    },
    userDataDir: join(root, 'userdata'),
    cacheDir: (name: string) => { const d = join(root, 'cache', name); mkdirSync(d, { recursive: true }); return d; },
    resourcesDir: join(root, 'resources'),
    fetch: async () => { throw Object.assign(new Error('network is not available in tests'), { code: 'offline' }); },
    isOffline: () => true,
    callRenderer: async () => fail('renderer_unavailable', 'No renderer in tests.'),
    emit: (channel: string, payload: unknown) => { host.events.push({ channel, payload }); },
    log: () => undefined,
  };
  return host;
}

// ---------------------------------------------------------------------------------------------
// Real Blender lookup for the live evidence tests (never opens the GUI)
// ---------------------------------------------------------------------------------------------

export function findBlenderForTests(): { path: string | null; reason: string } {
  const candidates: string[] = [];
  if (process.env.FM1BOX_BLENDER) candidates.push(process.env.FM1BOX_BLENDER);
  if (process.platform === 'win32') {
    for (const pf of [process.env.ProgramFiles, process.env['ProgramFiles(x86)']]) {
      if (!pf) continue;
      const base = join(pf, 'Blender Foundation');
      let dirs: string[] = [];
      try { dirs = readdirSync(base).sort().reverse(); } catch { dirs = []; }
      // newest 4.x first; the add-on targets 3.6 – 4.x
      for (const d of dirs) if (/^Blender (3\.[6-9]|4\.)/.test(d)) candidates.push(join(base, d, 'blender.exe'));
    }
  } else if (process.platform === 'darwin') {
    candidates.push('/Applications/Blender.app/Contents/MacOS/Blender');
  } else {
    candidates.push('/usr/bin/blender', '/usr/local/bin/blender', '/snap/bin/blender');
  }
  const hit = candidates.find((c) => existsSync(c));
  return hit ? { path: hit, reason: '' } : { path: null, reason: `Blender 3.6 – 4.x is not installed on this machine (looked at ${candidates.join(', ') || 'no known locations'}; set FM1BOX_BLENDER to its executable to run the live tests)` };
}

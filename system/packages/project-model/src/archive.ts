/**
 * fBox archive formats (zip containers with a versioned manifest):
 *   .fm1box        complete project (document + sources, designs, assets, presets, MIDI, tests, reports,
 *                  dependency locks, provenance, licences, build artifacts)
 *   .fm1instrument one instrument + its DSP graph + presets
 *   .fm1screen     one screen + the assets/components it references
 *   .fm1motion     one motion + sprite asset
 *   .fm1component  one reusable widget component + assets
 *
 * Pure (no node:). Import treats every archive as untrusted: paths are validated before anything is
 * returned, sizes are capped, hashes are checked and private material is never packed by default.
 */
import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate';
import { z } from 'zod';
import {
  Asset, Component, DspGraph, Instrument, Motion, Project, PROJECT_SCHEMA_VERSION, Provenance, Screen, newId, type Widget,
} from './schema';

/** Container format version written to `manifest.json`; `unpackArchive` rejects archives with a newer version (`unsupported_version`). */
export const ARCHIVE_FORMAT_VERSION = 1;
/** The five archive kinds: a complete project and the four single-element exchange formats. */
export const ARCHIVE_KINDS = ['fm1box', 'fm1instrument', 'fm1screen', 'fm1motion', 'fm1component'] as const;
/** One of {@link ARCHIVE_KINDS}. */
export type ArchiveKind = (typeof ARCHIVE_KINDS)[number];
/** File extension (with dot) per archive kind, used for save dialogs and error messages. */
export const ARCHIVE_EXTENSION: Record<ArchiveKind, string> = {
  fm1box: '.fm1box', fm1instrument: '.fm1instrument', fm1screen: '.fm1screen', fm1motion: '.fm1motion', fm1component: '.fm1component',
};

/**
 * Schema of `manifest.json`, the first thing validated on import: kind, format and project-schema versions,
 * per-file size + SHA-256 (every other file must be listed and match), provenance, licences, dependency locks
 * and the list of deliberately excluded paths.
 */
export const ArchiveManifest = z.object({
  format: z.literal('fm1box-archive'),
  formatVersion: z.number().int(),
  kind: z.enum(ARCHIVE_KINDS),
  projectSchemaVersion: z.number().int(),
  name: z.string(),
  createdAt: z.string(),
  createdWith: z.string().default('fBox'),
  /** Every file in the archive except manifest.json, with integrity data. */
  contents: z.array(z.object({ path: z.string(), bytes: z.number().int().nonnegative(), sha256: z.string().length(64) })),
  provenance: z.array(Provenance).default([]),
  licenses: z.array(z.object({ spdx: z.string(), scope: z.string(), text: z.string().optional() })).default([]),
  /** Toolchain / model / firmware revisions needed to reproduce builds on another machine. */
  dependencyLocks: z.record(z.string(), z.string()).default({}),
  /** What was deliberately left out (secrets, device backups, conversations, caches). */
  excluded: z.array(z.string()).default([]),
});
export type ArchiveManifest = z.infer<typeof ArchiveManifest>;

/** Decompression-bomb caps applied by `unpackArchive` before inflating: file count and sizes in bytes. */
export interface ArchiveLimits {
  maxFiles: number;
  maxTotalBytes: number;
  maxFileBytes: number;
}
/** Default import caps: 20 000 files, 512 MiB in total (compressed and expanded), 128 MiB per file. */
export const DEFAULT_ARCHIVE_LIMITS: ArchiveLimits = { maxFiles: 20_000, maxTotalBytes: 512 * 1024 * 1024, maxFileBytes: 128 * 1024 * 1024 };

/**
 * Every archive failure, with a stable `code`: `unsafe_path`, `too_large`, `invalid_archive` (not a zip, bad or
 * missing manifest, unlisted / missing files), `hash_mismatch`, `unsupported_version`, `wrong_kind`, `invalid_content`
 * (missing data file, schema validation failure, element not found on export).
 */
export class ArchiveError extends Error {
  constructor(readonly code: 'unsafe_path' | 'too_large' | 'invalid_archive' | 'hash_mismatch' | 'unsupported_version' | 'wrong_kind' | 'invalid_content', message: string) {
    super(message);
    this.name = 'ArchiveError';
  }
}

// ---------------------------------------------------------------------------------------------
// Path safety
// ---------------------------------------------------------------------------------------------

const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

/**
 * Returns a normalised safe relative path or throws ArchiveError('unsafe_path').
 * Rejects: absolute paths, drive letters, UNC, backslashes, `..` and `.` segments, empty segments,
 * NUL/control characters, trailing dots/spaces, Windows device names, and overlong paths.
 */
export function assertSafeRelativePath(path: string): string {
  const bad = (why: string): never => { throw new ArchiveError('unsafe_path', `Unsafe path in archive (${why}): ${JSON.stringify(path).slice(0, 120)}`); };
  if (typeof path !== 'string' || path.length === 0) bad('empty');
  if (path.length > 400) bad('too long');
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(path)) bad('control character');
  if (path.includes('\\')) bad('backslash');
  if (path.startsWith('/') || /^[a-zA-Z]:/.test(path) || path.startsWith('~')) bad('absolute');
  if (path.includes(':')) bad('colon (drive or alternate data stream)');
  const segments = path.split('/');
  if (segments[segments.length - 1] === '') segments.pop(); // directory entry
  if (segments.length === 0) bad('empty');
  for (const seg of segments) {
    if (seg === '' || seg === '.' || seg === '..') bad('dot or empty segment');
    if (/[. ]$/.test(seg)) bad('segment ends with dot or space');
    if (WINDOWS_RESERVED.test(seg)) bad('reserved device name');
  }
  return segments.join('/');
}

/** Paths that are never packed unless the caller explicitly opts in. */
export const DEFAULT_EXCLUDES: { pattern: RegExp; reason: string }[] = [
  { pattern: /^\.fm1box\/(conversations|tasks|agent)(\/|$)/, reason: 'assistant conversations and task logs' },
  { pattern: /^\.fm1box\/(secrets|credentials)(\/|$)/, reason: 'secrets' },
  { pattern: /^(backups|\.fm1box\/backups)(\/|$)/, reason: 'private device backups' },
  { pattern: /(^|\/)\.env(\..*)?$/, reason: 'environment files' },
  { pattern: /(^|\/)(id_rsa|id_ed25519|.*\.pem|.*\.key|.*\.pfx|credentials\.json)$/i, reason: 'key material' },
  { pattern: /^build\/(cache|obj|tmp)(\/|$)/, reason: 'build caches' },
  { pattern: /(^|\/)(node_modules|\.git)(\/|$)/, reason: 'tooling directories' },
  { pattern: /\.tmp-\d+$/, reason: 'temporary files' },
];

/** Why `path` must not be packed (matching {@link DEFAULT_EXCLUDES} first, then `extra`), or null when it may be packed. */
export function exclusionReason(path: string, extra: { pattern: RegExp; reason: string }[] = []): string | null {
  for (const e of [...DEFAULT_EXCLUDES, ...extra]) if (e.pattern.test(path)) return e.reason;
  return null;
}

// ---------------------------------------------------------------------------------------------
// SHA-256 (pure, synchronous — archives are packed in tools, not on the audio thread)
// ---------------------------------------------------------------------------------------------

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

/** Lower-case hex SHA-256 of `data`. Pure synchronous JS (no node:crypto) so the archive code also runs in the renderer. */
export function sha256Hex(data: Uint8Array): string {
  const h = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const len = data.length;
  const padded = new Uint8Array((((len + 9) >> 6) + 1) << 6);
  padded.set(data);
  padded[len] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 8, Math.floor(len / 0x20000000));
  view.setUint32(padded.length - 4, (len << 3) >>> 0);
  const w = new Uint32Array(64);
  for (let off = 0; off < padded.length; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4);
    for (let i = 16; i < 64; i++) {
      const a = w[i - 15]!, b = w[i - 2]!;
      const s0 = ((a >>> 7) | (a << 25)) ^ ((a >>> 18) | (a << 14)) ^ (a >>> 3);
      const s1 = ((b >>> 17) | (b << 15)) ^ ((b >>> 19) | (b << 13)) ^ (b >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = h as unknown as number[];
    for (let i = 0; i < 64; i++) {
      const S1 = ((e! >>> 6) | (e! << 26)) ^ ((e! >>> 11) | (e! << 21)) ^ ((e! >>> 25) | (e! << 7));
      const ch = (e! & f!) ^ (~e! & g!);
      const t1 = (hh! + S1 + ch + K[i]! + w[i]!) >>> 0;
      const S0 = ((a! >>> 2) | (a! << 30)) ^ ((a! >>> 13) | (a! << 19)) ^ ((a! >>> 22) | (a! << 10));
      const maj = (a! & b!) ^ (a! & c!) ^ (b! & c!);
      const t2 = (S0 + maj) >>> 0;
      hh = g; g = f; f = e; e = (d! + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    h[0] = (h[0]! + a!) >>> 0; h[1] = (h[1]! + b!) >>> 0; h[2] = (h[2]! + c!) >>> 0; h[3] = (h[3]! + d!) >>> 0;
    h[4] = (h[4]! + e!) >>> 0; h[5] = (h[5]! + f!) >>> 0; h[6] = (h[6]! + g!) >>> 0; h[7] = (h[7]! + hh!) >>> 0;
  }
  return Array.from(h, (x) => x.toString(16).padStart(8, '0')).join('');
}

// ---------------------------------------------------------------------------------------------
// Pack / unpack
// ---------------------------------------------------------------------------------------------

/** Input of {@link packArchive}. Paths are validated with `assertSafeRelativePath`; `manifest.json` is generated and may not be supplied. */
export interface PackInput {
  kind: ArchiveKind;
  name: string;
  /** Relative path → bytes. Must include the kind's data file (see DATA_FILE). */
  files: Record<string, Uint8Array>;
  provenance?: Provenance[];
  licenses?: ArchiveManifest['licenses'];
  dependencyLocks?: Record<string, string>;
  /** Paths the caller already filtered out, with reasons (recorded in the manifest). */
  excluded?: string[];
  createdWith?: string;
  now?: Date;
}

/** Name of the JSON data file every archive of a kind must contain (the project document or the element bundle). */
export const DATA_FILE: Record<ArchiveKind, string> = {
  fm1box: 'project.fm1box.json', fm1instrument: 'instrument.json', fm1screen: 'screen.json', fm1motion: 'motion.json', fm1component: 'component.json',
};

/**
 * Build a zip archive with a generated manifest (sizes + SHA-256 of every file). Deterministic: files are sorted
 * and timestamped 2000-01-01, so identical input gives byte-identical output. Throws `ArchiveError`
 * (`invalid_content` if the kind's data file is missing or `manifest.json` is supplied; `unsafe_path`). Does not
 * apply exclusions itself — filter with `exclusionReason` first and pass the reasons in `excluded`.
 */
export function packArchive(input: PackInput): { bytes: Uint8Array; manifest: ArchiveManifest } {
  if (!(DATA_FILE[input.kind] in input.files)) throw new ArchiveError('invalid_content', `Archive of kind ${input.kind} must contain ${DATA_FILE[input.kind]}`);
  const zippable: Zippable = {};
  const contents: ArchiveManifest['contents'] = [];
  for (const rawPath of Object.keys(input.files).sort()) {
    const path = assertSafeRelativePath(rawPath);
    if (path === 'manifest.json') throw new ArchiveError('invalid_content', 'manifest.json is generated and cannot be supplied');
    const bytes = input.files[rawPath]!;
    contents.push({ path, bytes: bytes.length, sha256: sha256Hex(bytes) });
    // Fixed timestamp → byte-identical archives for identical input (cross-machine reproducibility).
    zippable[path] = [bytes, { mtime: new Date('2000-01-01T00:00:00Z'), level: 6 }];
  }
  const manifest: ArchiveManifest = ArchiveManifest.parse({
    format: 'fm1box-archive', formatVersion: ARCHIVE_FORMAT_VERSION, kind: input.kind, projectSchemaVersion: PROJECT_SCHEMA_VERSION,
    name: input.name, createdAt: (input.now ?? new Date()).toISOString(), createdWith: input.createdWith ?? 'fBox', contents,
    provenance: input.provenance ?? [], licenses: input.licenses ?? [], dependencyLocks: input.dependencyLocks ?? {}, excluded: input.excluded ?? [],
  });
  zippable['manifest.json'] = [strToU8(JSON.stringify(manifest, null, 2)), { mtime: new Date('2000-01-01T00:00:00Z'), level: 6 }];
  return { bytes: zipSync(zippable), manifest };
}

/** Result of {@link unpackArchive}: the validated manifest and the integrity-checked files. */
export interface UnpackedArchive {
  manifest: ArchiveManifest;
  /** Validated relative path → bytes (manifest.json excluded). */
  files: Record<string, Uint8Array>;
}

/**
 * Validate and extract an untrusted archive: path safety and size caps are checked before decompressing, then the
 * manifest is parsed, versions checked (`unsupported_version`), the kind matched against `expectKind` (`wrong_kind`)
 * and every file's size and SHA-256 compared with the manifest (`hash_mismatch`). Unlisted or missing files and a
 * missing data file are rejected. Throws `ArchiveError`; never writes to disk.
 */
export function unpackArchive(bytes: Uint8Array, opts: { expectKind?: ArchiveKind; limits?: Partial<ArchiveLimits> } = {}): UnpackedArchive {
  const limits = { ...DEFAULT_ARCHIVE_LIMITS, ...opts.limits };
  if (bytes.length > limits.maxTotalBytes) throw new ArchiveError('too_large', `Archive is larger than ${limits.maxTotalBytes} bytes`);
  let count = 0, total = 0;
  let raw: Record<string, Uint8Array>;
  try {
    raw = unzipSync(bytes, {
      filter: (file) => {
        // Validate BEFORE decompressing: path safety, declared size, and decompression-bomb caps.
        if (file.name.endsWith('/')) { assertSafeRelativePath(file.name); return false; }
        assertSafeRelativePath(file.name);
        if (++count > limits.maxFiles) throw new ArchiveError('too_large', `Archive has more than ${limits.maxFiles} files`);
        if (file.originalSize > limits.maxFileBytes) throw new ArchiveError('too_large', `${file.name} is larger than ${limits.maxFileBytes} bytes`);
        total += file.originalSize;
        if (total > limits.maxTotalBytes) throw new ArchiveError('too_large', `Archive expands beyond ${limits.maxTotalBytes} bytes`);
        return true;
      },
    });
  } catch (err) {
    if (err instanceof ArchiveError) throw err;
    throw new ArchiveError('invalid_archive', `Not a readable fBox archive: ${(err as Error).message}`);
  }
  const manifestBytes = raw['manifest.json'];
  if (!manifestBytes) throw new ArchiveError('invalid_archive', 'Archive has no manifest.json');
  let manifest: ArchiveManifest;
  try {
    manifest = ArchiveManifest.parse(JSON.parse(strFromU8(manifestBytes)));
  } catch (err) {
    throw new ArchiveError('invalid_archive', `Invalid manifest.json: ${(err as Error).message.slice(0, 300)}`);
  }
  if (manifest.formatVersion > ARCHIVE_FORMAT_VERSION) throw new ArchiveError('unsupported_version', `Archive format v${manifest.formatVersion} is newer than this fBox supports (v${ARCHIVE_FORMAT_VERSION})`);
  if (manifest.projectSchemaVersion > PROJECT_SCHEMA_VERSION) throw new ArchiveError('unsupported_version', `Project schema v${manifest.projectSchemaVersion} is newer than this fBox supports (v${PROJECT_SCHEMA_VERSION})`);
  if (opts.expectKind && manifest.kind !== opts.expectKind) throw new ArchiveError('wrong_kind', `Expected a ${ARCHIVE_EXTENSION[opts.expectKind]} archive but this is ${ARCHIVE_EXTENSION[manifest.kind]}`);

  const files: Record<string, Uint8Array> = {};
  const listed = new Map(manifest.contents.map((c) => [assertSafeRelativePath(c.path), c]));
  for (const [name, data] of Object.entries(raw)) {
    if (name === 'manifest.json') continue;
    const path = assertSafeRelativePath(name);
    const entry = listed.get(path);
    if (!entry) throw new ArchiveError('invalid_archive', `File ${path} is not listed in the manifest`);
    if (entry.bytes !== data.length || entry.sha256 !== sha256Hex(data)) throw new ArchiveError('hash_mismatch', `Integrity check failed for ${path}`);
    files[path] = data;
    listed.delete(path);
  }
  if (listed.size) throw new ArchiveError('invalid_archive', `Manifest lists missing files: ${[...listed.keys()].slice(0, 5).join(', ')}`);
  if (!(DATA_FILE[manifest.kind] in files)) throw new ArchiveError('invalid_content', `Archive is missing ${DATA_FILE[manifest.kind]}`);
  return { manifest, files };
}

// ---------------------------------------------------------------------------------------------
// Element archives (instrument / screen / motion / component)
// ---------------------------------------------------------------------------------------------

const json = (v: unknown) => strToU8(JSON.stringify(v, null, 2));
const parseJson = (bytes: Uint8Array, what: string): unknown => {
  try { return JSON.parse(strFromU8(bytes)); } catch (e) { throw new ArchiveError('invalid_content', `${what} is not valid JSON`); }
};

function collectWidgetAssets(widgets: Widget[], out: Set<string>, components: Set<string>): void {
  for (const w of widgets) {
    for (const key of ['assetId', 'fontAssetId', 'iconAssetId', 'spriteAssetId']) {
      const v = w.props[key];
      if (typeof v === 'string') out.add(v);
    }
    if (w.componentId) components.add(w.componentId);
    if (w.children) collectWidgetAssets(w.children, out, components);
  }
}

const InstrumentBundle = z.object({ instrument: Instrument, graph: DspGraph.optional(), sourceRoot:z.literal('source/').optional() });
const ScreenBundle = z.object({ screen: Screen, assets: z.array(Asset).default([]), components: z.array(Component).default([]) });
const MotionBundle = z.object({ motion: Motion, assets: z.array(Asset).default([]) });
const ComponentBundle = z.object({ component: Component, assets: z.array(Asset).default([]) });

/** `readAsset(asset)` returns the asset's bytes from the project directory (or null if unavailable). */
export type AssetReader = (asset: Asset) => Uint8Array | null;

function addAssets(project: Project, ids: Iterable<string>, read: AssetReader, files: Record<string, Uint8Array>): Asset[] {
  const assets: Asset[] = [];
  for (const id of ids) {
    const a = project.assets[id];
    if (!a) continue;
    const bytes = read(a);
    if (bytes) files[assertSafeRelativePath(a.path)] = bytes;
    assets.push(a);
  }
  return assets;
}

/** Pack an instrument, graph and presets with an optional dependency snapshot. Source paths are validated and namespaced under source/; the caller supplies source and licence bytes, never executable host actions. */
export function exportInstrument(project: Project, instrumentId: string, sourceFiles:Record<string,Uint8Array>={}): Uint8Array {
  const instrument = project.instruments[instrumentId];
  if (!instrument) throw new ArchiveError('invalid_content', `Instrument ${instrumentId} not found`);
  const graph = instrument.graphId ? project.graphs[instrument.graphId] : undefined;
  const files:Record<string,Uint8Array>={};
  for(const [path,bytes]of Object.entries(sourceFiles))files[`source/${assertSafeRelativePath(path)}`]=bytes;
  const sourceRoot=Object.keys(files).length?'source/' as const:undefined;
  files[DATA_FILE.fm1instrument]=json({instrument,graph,sourceRoot});
  return packArchive({
    kind: 'fm1instrument', name: instrument.name, files,
    provenance: instrument.provenance ? [instrument.provenance] : [], licenses: project.licenses,
  }).bytes;
}

/** Pack one screen with the components it instantiates and every asset they reference (bytes via `read`; missing bytes are skipped) as a `.fm1screen` archive. */
export function exportScreen(project: Project, screenId: string, read: AssetReader): Uint8Array {
  const screen = project.screens[screenId];
  if (!screen) throw new ArchiveError('invalid_content', `Screen ${screenId} not found`);
  const assetIds = new Set<string>(), componentIds = new Set<string>();
  collectWidgetAssets(screen.widgets, assetIds, componentIds);
  const components = [...componentIds].map((id) => project.components[id]).filter((c): c is Component => !!c);
  for (const c of components) collectWidgetAssets([c.root], assetIds, componentIds);
  const files: Record<string, Uint8Array> = {};
  const assets = addAssets(project, assetIds, read, files);
  files[DATA_FILE.fm1screen] = json({ screen, assets, components });
  return packArchive({ kind: 'fm1screen', name: screen.name, files, provenance: assets.flatMap((a) => (a.provenance ? [a.provenance] : [])), licenses: project.licenses }).bytes;
}

/** Pack one motion and its sprite asset (if any) as a `.fm1motion` archive. Throws `ArchiveError('invalid_content')` if the id is unknown. */
export function exportMotion(project: Project, motionId: string, read: AssetReader): Uint8Array {
  const motion = project.motions[motionId];
  if (!motion) throw new ArchiveError('invalid_content', `Motion ${motionId} not found`);
  const files: Record<string, Uint8Array> = {};
  const assets = addAssets(project, motion.spriteAssetId ? [motion.spriteAssetId] : [], read, files);
  files[DATA_FILE.fm1motion] = json({ motion, assets });
  return packArchive({ kind: 'fm1motion', name: motion.name, files, licenses: project.licenses }).bytes;
}

/** Pack one reusable component and the assets its widget tree references as a `.fm1component` archive. */
export function exportComponent(project: Project, componentId: string, read: AssetReader): Uint8Array {
  const component = project.components[componentId];
  if (!component) throw new ArchiveError('invalid_content', `Component ${componentId} not found`);
  const assetIds = new Set<string>();
  collectWidgetAssets([component.root], assetIds, new Set());
  const files: Record<string, Uint8Array> = {};
  const assets = addAssets(project, assetIds, read, files);
  files[DATA_FILE.fm1component] = json({ component, assets });
  return packArchive({ kind: 'fm1component', name: component.name, files, provenance: component.provenance ? [component.provenance] : [], licenses: project.licenses }).bytes;
}

function remapWidgetIds(w: Widget, assetMap: Map<string, string>): Widget {
  const props = { ...w.props };
  for (const key of ['assetId', 'fontAssetId', 'iconAssetId', 'spriteAssetId']) {
    const v = props[key];
    if (typeof v === 'string' && assetMap.has(v)) props[key] = assetMap.get(v);
  }
  return { ...w, id: newId('w'), props, children: w.children?.map((c) => remapWidgetIds(c, assetMap)) };
}

/** An element archive ready to insert into a project: all entities carry fresh ids and asset references are remapped; the caller writes `assetFiles` and applies the commands. */
export interface ElementImport {
  kind: Exclude<ArchiveKind, 'fm1box'>;
  /** Ops-ready pieces with fresh ids, so importing twice never collides. */
  instrument?: Instrument;
  graph?: DspGraph;
  screen?: Screen;
  motion?: Motion;
  components: Component[];
  assets: Asset[];
  /** Asset files to write into the project directory: relative path → bytes. */
  assetFiles: Record<string, Uint8Array>;
  /** Validated source dependency snapshot remapped into an isolated modules/<new instrument id>/ directory. */
  sourceFiles?: Record<string,Uint8Array>;
  sourceRoot?:string;
  manifest: ArchiveManifest;
}

/** Validate an element archive and allocate fresh IDs. Instrument source snapshots move under a unique module directory; no archive contents are executed. Missing declared source files reject the import before writes. */
export function importElement(bytes: Uint8Array, opts: { limits?: Partial<ArchiveLimits> } = {}): ElementImport {
  const { manifest, files } = unpackArchive(bytes, { limits: opts.limits });
  if (manifest.kind === 'fm1box') throw new ArchiveError('wrong_kind', 'This is a complete project archive; use project import instead');
  const data = parseJson(files[DATA_FILE[manifest.kind]]!, DATA_FILE[manifest.kind]);
  const out: ElementImport = { kind: manifest.kind, components: [], assets: [], assetFiles: {}, manifest };
  const assetMap = new Map<string, string>();
  const takeAssets = (assets: Asset[]) => {
    for (const a of assets) {
      const path = assertSafeRelativePath(a.path);
      if (!path.startsWith('assets/')) throw new ArchiveError('unsafe_path', `Asset path must be under assets/: ${path}`);
      const id = newId('ast');
      assetMap.set(a.id, id);
      out.assets.push({ ...a, id, path });
      if (files[path]) out.assetFiles[path] = files[path]!;
    }
  };
  const safe = <T>(schema: z.ZodType<T>): T => {
    const r = schema.safeParse(data);
    if (!r.success) throw new ArchiveError('invalid_content', `${DATA_FILE[manifest.kind]} failed validation: ${r.error.issues.slice(0, 3).map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
    return r.data;
  };
  if (manifest.kind === 'fm1instrument') {
    const b = safe(InstrumentBundle);
    const graphId = b.graph ? newId('g') : undefined;
    out.graph = b.graph ? { ...b.graph, id: graphId! } : undefined;
    out.instrument = { ...b.instrument, id: newId('ins'), graphId, screenIds: [] };
    if(b.sourceRoot){
      out.sourceRoot=`modules/${out.instrument.id}`;out.sourceFiles={};
      for(const [path,bytes]of Object.entries(files))if(path.startsWith('source/'))out.sourceFiles[`${out.sourceRoot}/${assertSafeRelativePath(path.slice(7))}`]=bytes;
      if(out.instrument.sourceRef){
        const refs=out.instrument.sourceRef.files.map(path=>assertSafeRelativePath(path));
        for(const path of refs)if(!files[`source/${path}`])throw new ArchiveError('invalid_content',`Instrument dependency missing: ${path}`);
        out.instrument.sourceRef={...out.instrument.sourceRef,files:refs.map(path=>`${out.sourceRoot}/${path}`)};
      }
    }
  } else if (manifest.kind === 'fm1screen') {
    const b = safe(ScreenBundle);
    takeAssets(b.assets);
    const componentMap = new Map<string, string>();
    for (const c of b.components) {
      const id = newId('cmp');
      componentMap.set(c.id, id);
      out.components.push({ ...c, id, root: remapWidgetIds(c.root, assetMap) });
    }
    const fix = (w: Widget): Widget => ({ ...w, componentId: w.componentId ? componentMap.get(w.componentId) : undefined, children: w.children?.map(fix) });
    out.screen = { ...b.screen, id: newId('scr'), instrumentId: undefined, widgets: b.screen.widgets.map((w) => fix(remapWidgetIds(w, assetMap))) };
  } else if (manifest.kind === 'fm1motion') {
    const b = safe(MotionBundle);
    takeAssets(b.assets);
    out.motion = { ...b.motion, id: newId('mot'), spriteAssetId: b.motion.spriteAssetId ? assetMap.get(b.motion.spriteAssetId) : undefined };
  } else {
    const b = safe(ComponentBundle);
    takeAssets(b.assets);
    out.components.push({ ...b.component, id: newId('cmp'), root: remapWidgetIds(b.component.root, assetMap) });
  }
  return out;
}

/** Validate the project document inside an unpacked `.fm1box` and give it a new identity (fork/import). */
export function readProjectFromArchive(unpacked: UnpackedArchive, opts: { keepId?: boolean } = {}): Project {
  if (unpacked.manifest.kind !== 'fm1box') throw new ArchiveError('wrong_kind', 'Not a complete project archive');
  const r = Project.safeParse(parseJson(unpacked.files[DATA_FILE.fm1box]!, DATA_FILE.fm1box));
  if (!r.success) throw new ArchiveError('invalid_content', `Project document failed validation: ${r.error.issues.slice(0, 3).map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  for (const a of Object.values(r.data.assets)) assertSafeRelativePath(a.path);
  return opts.keepId ? r.data : { ...r.data, id: newId('prj') };
}

/**
 * Normalised firmware catalogue model shared by every source adapter, the library, the tools and the UI.
 * Pure types + small helpers (no node:, no DOM).
 */
import type { Confidence, Provenance } from '@fm1box/project-model';

export type SourceId = 'firmware-hub' | 'fm1-editor' | 'm-vave' | 'github-repo' | 'local';
export const SOURCE_IDS: readonly SourceId[] = ['firmware-hub', 'fm1-editor', 'm-vave', 'github-repo', 'local'];

export type FirmwareKind = 'official' | 'community';
export type SourceAvailability = 'open' | 'closed' | 'unknown';
export type Capability = 'full-source' | 'partial-source' | 'binary-only' | 'docs-only';
/**
 * not-downloaded: a download route is known, nothing cached · downloaded: at least one verified package cached ·
 * imported: local import (file/folder/backup) · link-only: no automated route — the maker's page must be used and
 * the file imported by hand · unavailable: listed, but no package or download location is known ·
 * withdrawn: no longer in its source catalogue (cached copies stay usable, it is no longer offered).
 */
export type ImportStatus = 'not-downloaded' | 'downloaded' | 'imported' | 'link-only' | 'unavailable' | 'withdrawn';

export type PackageVerification =
  | 'hub-catalog'    // sha256 pinned by the Firmware Hub catalogue
  | 'github-digest'  // sha256 digest published by GitHub for the release asset
  | 'known-hash'     // sha256 recorded in FM1box discovery data (official images, maker-published hashes)
  | 'etag-md5'       // MD5 published as the storage ETag/Content-MD5 (weak; plus container CRCs)
  | 'local-file'     // user-provided file: hash recorded, nothing to compare against
  | 'unverified';    // downloaded, but its source publishes no hash: recorded on first use only

export interface PackageRef {
  sha256: string;
  size: number;
  /** Path relative to the library root, always `blobs/<sha256>`. */
  path: string;
  fileName: string | null;
  /** Identity decoded from the package, when it is a `.fwsc`. */
  identity: string | null;
  /** Content type by sniffing (see sniffContent). */
  format: string;
  verifiedBy: PackageVerification;
  verifiedAt: string;
}

/** Where the bytes of one version can be obtained. `none` = no automated route. */
export type DownloadRoute =
  | { kind: 'github-asset'; repo: string; assetId: string }
  | { kind: 'github-tag'; repo: string; tag: string; assetPattern: string | null }
  | { kind: 'github-latest'; repo: string; assetPattern: string | null }
  | { kind: 'url'; url: string }
  | { kind: 'none'; reason: string; openUrl: string | null };

export interface FirmwareVersion {
  version: string;
  date: string | null;
  tag: string | null;
  beta: boolean;
  /** Cached, verified package — null until downloaded/imported. */
  package: PackageRef | null;
  /** Pinned source revision (commit sha when resolved, otherwise the release tag); null = not pinned. */
  sourceRev: string | null;
  /** Extracted source tree relative to the library root (`sources/<id>@<rev>`), when imported. */
  sourcePath: string | null;
  expected: { sha256: string | null; size: number | null; md5: string | null; fileName: string | null };
  route: DownloadRoute;
  releaseUrl: string | null;
  identity: string | null;
  /** True when this exact package was listed and checksummed by the hub catalogue (only its newest release is). */
  hubChecked: boolean;
  /** User pinned this version (kept by cache clean-up, shown first). */
  pinned: boolean;
  changelog: string | null;
  note: string | null;
}

export interface Screenshot {
  url: string;
  /** Who owns the picture (maker), shown with it. */
  credit: string;
  /** sha256 of the cached image when it has been fetched. */
  cached: string | null;
}

export type DocKind = 'readme' | 'manual' | 'changelog' | 'doc' | 'license' | 'description' | 'release-notes' | 'link';
export type DocFormat = 'markdown' | 'text' | 'pdf' | 'docx' | 'html' | 'link' | 'binary';

export interface DocRef {
  /** Stable within one firmware. */
  id: string;
  title: string;
  kind: DocKind;
  format: DocFormat;
  /** Path relative to the library root when stored; null for link-only documents. */
  path: string | null;
  url: string | null;
  size: number | null;
  sha256: string | null;
  provenance: Provenance;
}

export interface Compatibility {
  /** Device ids this firmware targets, e.g. `m-vave-fm-1`. */
  devices: string[];
  /** Hub `chip`: `old` must never be installed on a unit with the newer flash chip (0xB36014). null = not stated. */
  flashChip: 'new' | 'old' | 'any' | null;
  /** `mvave` = built on official V15 with M-VAVE's loader; null = not flagged by the source. */
  loader: string | null;
  usbHid: { keyboard: boolean; mouse: boolean } | null;
  identityPattern: string | null;
}

export interface FirmwareLinks {
  site: string | null;
  source: string | null;
  release: string | null;
  install: string | null;
  editor: string | null;
  play: string | null;
  cheatSheet: string | null;
  video: string | null;
  discussion: string | null;
  listing: string | null;
}

export interface FirmwareRecord {
  /** `<source prefix>:<slug>` — hub:felucca, editor:felucca, mvave:fm-1-stock-firmware, github:owner/repo, local:<sha12>. */
  id: string;
  name: string;
  author: string;
  source: SourceId;
  kind: FirmwareKind;
  /** Style / category labels as given by the source (synth, groove, drums, tracker, ...). */
  style: string[];
  tags: string[];
  description: string;
  /** Primary target device id. */
  device: string;
  versions: FirmwareVersion[];
  sourceAvailability: SourceAvailability;
  capability: Capability;
  /** How the capability was established. */
  capabilityNote: string;
  /** Licence as stated by the source; null = not stated (never defaulted). */
  license: string | null;
  licenseNote: string | null;
  /** GitHub `owner/name` when known. */
  repo: string | null;
  basedOn: string[];
  links: FirmwareLinks;
  compatibility: Compatibility;
  screenshots: Screenshot[];
  docs: DocRef[];
  importStatus: ImportStatus;
  /** Last time a package or source of this firmware was verified against a hash. */
  lastVerifiedAt: string | null;
  /** How the item is listed by its source (catalogue entry, link-only card, mentioned only, ...). */
  listing: string;
  /** No automated download: the maker's own page installs it. */
  linkOnly: boolean;
  notice: string | null;
  stats: { stars: number | null; installs: number | null } | null;
  provenance: Provenance;
}

/** A catalogue row is a FirmwareRecord before any local state (packages, cached docs) is merged in. */
export type CatalogEntry = FirmwareRecord;

// ---------------------------------------------------------------------------------------------
// Capability semantics (mandate §10: distinct capabilities, never over-claimed)
// ---------------------------------------------------------------------------------------------

export interface CapabilityInfo {
  capability: Capability;
  label: string;
  summary: string;
  emulate: string;
  modify: string;
  compose: string;
}

export const CAPABILITY_INFO: Record<Capability, CapabilityInfo> = {
  'full-source': {
    capability: 'full-source',
    label: 'Full source',
    summary: 'Complete source is published. FM1box can import it at a pinned revision. Whether it builds here depends on the toolchain and is established by a build, not by this label.',
    emulate: 'Run the released package in the instruction-level Twin, or rebuild from source once a build has succeeded.',
    modify: 'Edit the source and rebuild. Changes are yours under the firmware\'s licence.',
    compose: 'Components can be extracted with their dependencies; each extraction is verified separately and keeps its licence.',
  },
  'partial-source': {
    capability: 'partial-source',
    label: 'Partial source',
    summary: 'Some source is published; other parts ship only as binaries (for FM1 Open: the app is open, the sound engine is a binary SDK library).',
    emulate: 'Run the released package in the Twin. Source-level simulation covers only the open parts.',
    modify: 'Open parts can be edited and relinked against the binary parts; the binary parts cannot be changed.',
    compose: 'Open components can be extracted. Binary parts can only be linked as-is where their licence allows, or reimplemented.',
  },
  'binary-only': {
    capability: 'binary-only',
    label: 'Binary only',
    summary: 'Only the installable package is available. No source was published or found.',
    emulate: 'Run the package in the Twin when a copy is in the library (closed firmware: you provide the file).',
    modify: 'Binary inspection and patching only; no source-level editing. Decompilation is approximate, never lossless.',
    compose: 'Nothing can be extracted as source. Behaviour can be studied and independently reimplemented.',
  },
  'docs-only': {
    capability: 'docs-only',
    label: 'Documentation only',
    summary: 'Neither source nor a package is available to FM1box — only public descriptions, manuals and links.',
    emulate: 'Not possible until a package is imported.',
    modify: 'Not possible.',
    compose: 'Only as a behavioural reference for an independent reimplementation.',
  },
};

// ---------------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------------

export const SOURCE_PREFIX: Record<SourceId, string> = {
  'firmware-hub': 'hub',
  'fm1-editor': 'editor',
  'm-vave': 'mvave',
  'github-repo': 'github',
  local: 'local',
};

export const SOURCE_LABEL: Record<SourceId, string> = {
  'firmware-hub': 'The Firmware Hub',
  'fm1-editor': 'fm1-editor.com',
  'm-vave': 'M-VAVE official',
  'github-repo': 'GitHub',
  local: 'Local imports',
};

export function recordId(source: SourceId, slug: string): string {
  return `${SOURCE_PREFIX[source]}:${slug}`;
}

/** File-system safe form of a record id (ids contain `:` and may contain `/`). */
export function recordFileKey(id: string): string {
  return id.replace(/[^A-Za-z0-9._-]/g, (c) => (c === ':' ? '~' : c === '/' ? '+' : `%${c.charCodeAt(0).toString(16).padStart(2, '0')}`)).slice(0, 180);
}

export function slugify(text: string): string {
  return text.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'item';
}

/** `owner/name` from any github.com URL, or null. */
export function githubRepoOf(url: string | null | undefined): string | null {
  if (!url) return null;
  const m = /^https?:\/\/(?:www\.)?github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?(?:[/#?].*)?$/.exec(url.trim());
  return m ? `${m[1]}/${m[2]}` : null;
}

export function isValidRepo(repo: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}\/[A-Za-z0-9_.][A-Za-z0-9_.-]{0,99}$/.test(repo) && !repo.includes('..');
}

export function emptyLinks(): FirmwareLinks {
  return { site: null, source: null, release: null, install: null, editor: null, play: null, cheatSheet: null, video: null, discussion: null, listing: null };
}

export function emptyVersion(version: string): FirmwareVersion {
  return {
    version, date: null, tag: null, beta: false, package: null, sourceRev: null, sourcePath: null,
    expected: { sha256: null, size: null, md5: null, fileName: null },
    route: { kind: 'none', reason: 'No download location is known.', openUrl: null },
    releaseUrl: null, identity: null, hubChecked: false, pinned: false, changelog: null, note: null,
  };
}

/** Only http(s) URLs survive; anything else (javascript:, data:, relative) becomes null. */
export function httpUrl(u: unknown): string | null {
  if (typeof u !== 'string' || !u) return null;
  try {
    const url = new URL(u);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
  } catch {
    return null;
  }
}

export function importStatusOf(rec: Pick<FirmwareRecord, 'versions' | 'linkOnly' | 'source'>, withdrawn = false): ImportStatus {
  const hasPackage = rec.versions.some((v) => v.package || v.sourcePath);
  if (hasPackage) return rec.source === 'local' ? 'imported' : 'downloaded';
  if (withdrawn) return 'withdrawn';
  if (rec.versions.some((v) => v.route.kind !== 'none')) return 'not-downloaded';
  return rec.linkOnly ? 'link-only' : 'unavailable';
}

export function provenance(origin: string, extra: Partial<Provenance> = {}, confidence: Confidence = 'observed'): Provenance {
  return { origin, confidence, ...extra };
}

/** Compact row for lists and tool results (small models read these). */
export interface FirmwareSummary {
  id: string;
  name: string;
  author: string;
  source: SourceId;
  kind: FirmwareKind;
  style: string[];
  version: string | null;
  date: string | null;
  license: string | null;
  sourceAvailability: SourceAvailability;
  capability: Capability;
  importStatus: ImportStatus;
  downloaded: boolean;
  flashChip: Compatibility['flashChip'];
  beta: boolean;
  hasScreenshot: boolean;
  description: string;
  /** Source tags; for local imports they say what the item is (package, raw-binary, archive, source, git-checkout, flash-image, elf, hardware-backup, integrity-failed). */
  tags: string[];
}

export function summarize(rec: FirmwareRecord, descriptionChars = 160): FirmwareSummary {
  const v = rec.versions[0];
  return {
    id: rec.id, name: rec.name, author: rec.author, source: rec.source, kind: rec.kind, style: rec.style,
    version: v?.version ?? null, date: v?.date ?? null, license: rec.license, sourceAvailability: rec.sourceAvailability,
    capability: rec.capability, importStatus: rec.importStatus,
    downloaded: rec.versions.some((x) => !!x.package || !!x.sourcePath),
    flashChip: rec.compatibility.flashChip, beta: !!v?.beta, hasScreenshot: rec.screenshots.length > 0,
    description: rec.description.length > descriptionChars ? rec.description.slice(0, descriptionChars - 1) + '…' : rec.description,
    tags: rec.tags.slice(0, 8),
  };
}

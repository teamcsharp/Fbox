/**
 * Offline firmware library (main process only): a content-addressed store under host.cacheDir('firmware').
 *
 *   blobs/<sha256>                 verified packages, archives and imported files (immutable)
 *   blobs/<sha256>.extracted/      flash.bin / ota.bin written by hub.extractPackage
 *   entries/<id>.json              FirmwareRecord for everything that has local state
 *   catalogs/<source>.json         last normalised listing per source
 *   sources/<id>@<rev>/            extracted source trees (pinned revision)
 *   docs/<id>/                     collected documentation
 *   screenshots/<sha256>           cached maker pictures
 *   partial/<key>.part(+.json)     resumable downloads in progress
 *   quarantine/                    files that failed verification — never imported
 *   state.json, github/*.json      limiter / ETag / rate-limit state and cached API responses
 */
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { open, rename, rm, stat } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { recordFileKey, type FirmwareRecord, type SourceId } from './model';
import { HubError, type KvStore } from './sources';

export function atomicWrite(path: string, data: string | Uint8Array): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  writeFileSync(tmp, data);
  try {
    renameSync(tmp, path);
  } catch (err) {
    rmSync(tmp, { force: true });
    throw err;
  }
}

export function readJson<T>(path: string): T | null {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as T;
  } catch {
    return null;
  }
}

export async function hashFile(path: string, algorithms: Array<'sha256' | 'md5'> = ['sha256']): Promise<Record<string, string>> {
  const hashes = algorithms.map((a) => createHash(a));
  await new Promise<void>((res, rej) => {
    const s = createReadStream(path);
    s.on('data', (chunk) => { for (const h of hashes) h.update(chunk as Buffer); });
    s.on('error', rej);
    s.on('end', () => res());
  });
  const out: Record<string, string> = {};
  algorithms.forEach((a, i) => { out[a] = hashes[i].digest('hex'); });
  return out;
}

export const sha256Hex = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

/** Resolve `rel` under `root` and refuse anything that escapes it. */
export function resolveInside(root: string, rel: string): string {
  const base = resolve(root);
  const full = resolve(base, rel);
  if (full !== base && !full.startsWith(base + sep)) throw new HubError('unsafe_archive', `Path "${rel}" escapes its destination directory.`);
  return full;
}

/** File-backed KvStore: small keys in state.json, cached GitHub responses one file each. */
export class FileKv implements KvStore {
  private state: Record<string, unknown>;
  constructor(private root: string) {
    this.state = readJson<Record<string, unknown>>(join(root, 'state.json')) ?? {};
  }
  private big(key: string): string | null {
    return key.startsWith('gh:') ? join(this.root, 'github', `${key.slice(3)}.json`) : null;
  }
  get<T = unknown>(key: string): T | undefined {
    const file = this.big(key);
    if (file) return readJson<T>(file) ?? undefined;
    return this.state[key] as T | undefined;
  }
  set(key: string, value: unknown): void {
    const file = this.big(key);
    if (file) { atomicWrite(file, JSON.stringify(value)); return; }
    this.state[key] = value;
    atomicWrite(join(this.root, 'state.json'), JSON.stringify(this.state, null, 1));
  }
  delete(key: string): void {
    const file = this.big(key);
    if (file) { rmSync(file, { force: true }); return; }
    if (key in this.state) {
      delete this.state[key];
      atomicWrite(join(this.root, 'state.json'), JSON.stringify(this.state, null, 1));
    }
  }
}

export interface CatalogFile {
  source: SourceId;
  fetchedAt: string | null;
  /** `network` = read from the source; `seed` = bundled discovery snapshot. */
  origin: 'network' | 'seed';
  entries: FirmwareRecord[];
}

export class Library {
  readonly root: string;
  constructor(root: string) {
    this.root = resolve(root);
    for (const d of ['blobs', 'entries', 'catalogs', 'sources', 'docs', 'screenshots', 'partial', 'quarantine', 'github']) mkdirSync(join(this.root, d), { recursive: true });
  }
  path(...parts: string[]): string {
    return join(this.root, ...parts);
  }
  /** Absolute path of a library-relative path stored in a record. */
  abs(rel: string): string {
    return resolveInside(this.root, rel);
  }

  // -- blobs ---------------------------------------------------------------------------------------
  blobPath(sha256: string): string {
    if (!/^[0-9a-f]{64}$/.test(sha256)) throw new HubError('invalid_input', 'Not a SHA-256 digest.');
    return join(this.root, 'blobs', sha256);
  }
  hasBlob(sha256: string): boolean {
    return /^[0-9a-f]{64}$/.test(sha256) && existsSync(this.blobPath(sha256));
  }
  readBlob(sha256: string): Uint8Array {
    if (!this.hasBlob(sha256)) throw new HubError('not_downloaded', `Package ${sha256.slice(0, 12)}… is not in the library.`);
    return new Uint8Array(readFileSync(this.blobPath(sha256)));
  }
  putBlob(bytes: Uint8Array): { sha256: string; size: number; path: string } {
    const sha256 = sha256Hex(bytes);
    if (!this.hasBlob(sha256)) atomicWrite(this.blobPath(sha256), bytes);
    return { sha256, size: bytes.length, path: `blobs/${sha256}` };
  }
  async adoptFile(tmpPath: string, sha256: string): Promise<string> {
    const dest = this.blobPath(sha256);
    if (existsSync(dest)) await rm(tmpPath, { force: true });
    else await rename(tmpPath, dest);
    return `blobs/${sha256}`;
  }
  async quarantine(tmpPath: string, info: Record<string, unknown>): Promise<string> {
    const name = `${Date.now()}-${String(info.actualSha256 ?? 'unknown').slice(0, 16)}`;
    const dest = join(this.root, 'quarantine', `${name}.bin`);
    await rename(tmpPath, dest);
    atomicWrite(join(this.root, 'quarantine', `${name}.json`), JSON.stringify({ ...info, quarantinedAt: new Date().toISOString() }, null, 1));
    return dest;
  }

  // -- entries -------------------------------------------------------------------------------------
  private entryPath(id: string): string {
    return join(this.root, 'entries', `${recordFileKey(id)}.json`);
  }
  readEntry(id: string): FirmwareRecord | null {
    const r = readJson<FirmwareRecord>(this.entryPath(id));
    return r && r.id === id ? r : null;
  }
  writeEntry(rec: FirmwareRecord): void {
    atomicWrite(this.entryPath(rec.id), JSON.stringify(rec, null, 1));
  }
  deleteEntry(id: string): void {
    rmSync(this.entryPath(id), { force: true });
  }
  listEntries(): FirmwareRecord[] {
    const out: FirmwareRecord[] = [];
    for (const f of readdirSync(join(this.root, 'entries'))) {
      if (!f.endsWith('.json')) continue;
      const r = readJson<FirmwareRecord>(join(this.root, 'entries', f));
      if (r && typeof r.id === 'string' && Array.isArray(r.versions)) out.push(r);
    }
    return out;
  }

  // -- catalogues ----------------------------------------------------------------------------------
  readCatalog(source: SourceId): CatalogFile | null {
    const c = readJson<CatalogFile>(join(this.root, 'catalogs', `${source}.json`));
    return c && Array.isArray(c.entries) ? c : null;
  }
  writeCatalog(file: CatalogFile): void {
    atomicWrite(join(this.root, 'catalogs', `${file.source}.json`), JSON.stringify(file));
  }

  /** Bytes used by everything in the library (walks the tree; symlinks are not followed). */
  size(): { bytes: number; files: number } {
    let bytes = 0;
    let files = 0;
    const walk = (dir: string): void => {
      let names: string[];
      try { names = readdirSync(dir); } catch { return; }
      for (const n of names) {
        const p = join(dir, n);
        let st;
        try { st = statSync(p, { throwIfNoEntry: false }); } catch { continue; }
        if (!st) continue;
        if (st.isDirectory()) walk(p);
        else if (st.isFile()) { bytes += st.size; files++; }
      }
    };
    walk(this.root);
    return { bytes, files };
  }
}

// ---------------------------------------------------------------------------------------------
// Resumable, verified download
// ---------------------------------------------------------------------------------------------

export interface DownloadRequest {
  url: string;
  /** Stable key for the partial file (so a later call resumes it). */
  key: string;
  expectedSha256: string | null;
  expectedMd5: string | null;
  expectedSize: number | null;
  maxBytes: number;
  signal?: AbortSignal;
  onProgress?: (received: number, total: number | null) => void;
  /** Policy-enforcing fetch (host.fetch with purpose "download"). */
  fetch: (url: string, init: RequestInit) => Promise<Response>;
  /** Connection attempts before giving up (the partial file is kept for the next call). */
  attempts?: number;
  what: string;
}

export interface DownloadResult {
  sha256: string;
  md5: string | null;
  size: number;
  /** Library-relative blob path. */
  path: string;
  /** Bytes that were already on disk from an earlier attempt or call. */
  resumedFrom: number;
  attempts: number;
}

interface PartMeta {
  url: string;
  etag: string | null;
  total: number | null;
}

export async function resumableDownload(lib: Library, req: DownloadRequest): Promise<DownloadResult> {
  const key = createHash('sha256').update(req.key).digest('hex').slice(0, 40);
  const part = lib.path('partial', `${key}.part`);
  const metaPath = lib.path('partial', `${key}.json`);
  const maxAttempts = Math.max(1, req.attempts ?? 4);
  const sizeOf = async (): Promise<number> => (await stat(part).catch(() => null))?.size ?? 0;
  const reset = async (): Promise<void> => { await rm(part, { force: true }); rmSync(metaPath, { force: true }); };
  const cancelled = (): HubError => new HubError('cancelled', `${req.what}: cancelled. The partial file is kept and the download resumes next time.`, { retryable: true });

  let meta = readJson<PartMeta>(metaPath);
  if (meta && meta.url !== req.url) { await reset(); meta = null; }
  const startedWith = await sizeOf();
  let complete = false;
  let attempts = 0;
  let lastError: unknown = null;
  let total: number | null = meta?.total ?? null;

  while (!complete && attempts < maxAttempts) {
    attempts++;
    if (req.signal?.aborted) throw cancelled();
    let have = await sizeOf();
    const headers: Record<string, string> = { Accept: 'application/octet-stream' };
    if (have > 0) {
      headers.Range = `bytes=${have}-`;
      if (meta?.etag) headers['If-Range'] = meta.etag;
    }
    let res: Response;
    try {
      res = await req.fetch(req.url, { headers, signal: req.signal });
    } catch (err) {
      if (err instanceof HubError && (err.code === 'offline' || err.code === 'forbidden_source' || err.code === 'cancelled')) throw err;
      if (req.signal?.aborted) throw cancelled();
      lastError = err;
      continue;
    }
    if (res.status === 416) {
      // The partial file is not a prefix of what the server has now: start over.
      try { await res.arrayBuffer(); } catch { /* ignore */ }
      await reset(); meta = null; total = null;
      continue;
    }
    if (res.status === 200) {
      if (have > 0) { await rm(part, { force: true }); have = 0; }
      const len = Number(res.headers.get('content-length'));
      total = Number.isFinite(len) && len > 0 ? len : null;
    } else if (res.status === 206) {
      const cr = /bytes\s+(\d+)-(\d+)\/(\d+|\*)/i.exec(res.headers.get('content-range') ?? '');
      if (!cr || Number(cr[1]) !== have) {
        try { await res.body?.cancel(); } catch { /* ignore */ }
        await reset(); meta = null; total = null;
        continue;
      }
      total = cr[3] === '*' ? null : Number(cr[3]);
    } else {
      try { await res.body?.cancel(); } catch { /* ignore */ }
      if (res.status === 404 || res.status === 410) throw new HubError('not_found', `${req.what}: the file is no longer at its download location (HTTP ${res.status}).`, { retryable: false });
      if (res.status >= 500 || res.status === 429) { lastError = new Error(`HTTP ${res.status}`); continue; }
      throw new HubError('http_error', `${req.what}: HTTP ${res.status}.`, { retryable: false });
    }
    if (total !== null && total > req.maxBytes) {
      try { await res.body?.cancel(); } catch { /* ignore */ }
      await reset();
      throw new HubError('too_large', `${req.what}: the file is ${total} bytes, more than the ${req.maxBytes} byte limit. Nothing was kept.`, { retryable: false });
    }
    if (req.expectedSize !== null && total !== null && total !== req.expectedSize) {
      try { await res.body?.cancel(); } catch { /* ignore */ }
      await reset();
      throw new HubError('size_mismatch', `${req.what}: the server offers ${total} bytes, expected ${req.expectedSize}. Nothing was kept.`, { retryable: false });
    }
    meta = { url: req.url, etag: res.headers.get('etag'), total };
    atomicWrite(metaPath, JSON.stringify(meta));

    const reader = res.body?.getReader();
    if (!reader) { lastError = new Error('response has no body'); continue; }
    const fh = await open(part, 'a');
    let received = have;
    let dropped = false;
    try {
      req.onProgress?.(received, total);
      for (;;) {
        if (req.signal?.aborted) { try { await reader.cancel(); } catch { /* ignore */ } throw cancelled(); }
        let chunk: ReadableStreamReadResult<Uint8Array>;
        try {
          chunk = await reader.read();
        } catch (err) {
          if (req.signal?.aborted) throw cancelled();
          lastError = err; dropped = true; break;
        }
        if (chunk.done) break;
        received += chunk.value.length;
        if (received > req.maxBytes) {
          try { await reader.cancel(); } catch { /* ignore */ }
          await fh.close();
          await reset();
          throw new HubError('too_large', `${req.what}: more than ${req.maxBytes} bytes were sent. Nothing was kept.`, { retryable: false });
        }
        await fh.write(chunk.value);
        req.onProgress?.(received, total);
      }
    } finally {
      await fh.close().catch(() => undefined);
    }
    if (dropped) continue;
    if (total !== null && received < total) { lastError = new Error(`connection closed after ${received} of ${total} bytes`); continue; }
    complete = true;
  }

  if (!complete) {
    const have = await sizeOf();
    throw new HubError('download_interrupted', `${req.what}: the connection failed ${attempts} time(s)${lastError instanceof Error ? ` (${lastError.message})` : ''}. ${have} bytes are kept and the download resumes from there next time.`, { retryable: true });
  }

  const size = await sizeOf();
  const digests = await hashFile(part, req.expectedMd5 ? ['sha256', 'md5'] : ['sha256']);
  const problems: string[] = [];
  if (req.expectedSize !== null && size !== req.expectedSize) problems.push(`size ${size} ≠ expected ${req.expectedSize}`);
  if (req.expectedSha256 && digests.sha256 !== req.expectedSha256.toLowerCase()) problems.push(`SHA-256 ${digests.sha256} ≠ expected ${req.expectedSha256}`);
  if (req.expectedMd5 && digests.md5 !== req.expectedMd5.toLowerCase()) problems.push(`MD5 ${digests.md5} ≠ expected ${req.expectedMd5}`);
  if (problems.length) {
    const where = await lib.quarantine(part, { url: req.url, actualSha256: digests.sha256, actualSize: size, expectedSha256: req.expectedSha256, expectedMd5: req.expectedMd5, expectedSize: req.expectedSize, problems });
    rmSync(metaPath, { force: true });
    throw new HubError(problems.some((p) => /SHA-256|MD5/.test(p)) ? 'hash_mismatch' : 'size_mismatch', `${req.what}: verification failed (${problems.join('; ')}). The file was quarantined and not imported.`, {
      hint: 'Do not install this file. The maker may have replaced the release, or the download was tampered with; refresh the catalogue and try again.', retryable: false, details: { quarantined: where, actualSha256: digests.sha256 },
    });
  }
  const path = await lib.adoptFile(part, digests.sha256);
  rmSync(metaPath, { force: true });
  return { sha256: digests.sha256, md5: digests.md5 ?? null, size, path, resumedFrom: startedWith, attempts };
}

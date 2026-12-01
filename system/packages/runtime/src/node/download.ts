/**
 * Resumable, cancellable, checksum-verified file download through the net gateway.
 *
 * Data goes to `<dest>.part`; an interrupted transfer continues with an HTTP Range request (validated
 * with If-Range when the server gave an ETag). The finished file is hashed from disk — so a resume
 * across restarts is covered — and only then renamed to `<dest>`. A checksum mismatch deletes the
 * partial file and fails; it is never retried silently.
 */
import { createHash } from 'node:crypto';
import { createReadStream, promises as fsp } from 'node:fs';
import * as path from 'node:path';
import type { GatewayFetch } from '../lan';
import { redactUrl, type NetPurpose } from '../netclass';
import { RateMeter, type DownloadProgress } from '../services';
import { errMessage, readJsonFile, writeFileAtomic } from './exec';
import { NetDeniedError } from './gateway';

export type DownloadErrorCode = 'checksum_mismatch' | 'size_mismatch' | 'cancelled' | 'http_error' | 'network_error' | 'denied';

export class DownloadError extends Error {
  constructor(readonly code: DownloadErrorCode, message: string, readonly hint?: string, readonly details?: unknown) {
    super(message);
    this.name = 'DownloadError';
  }
}

export interface DownloadRequest {
  url: string;
  dest: string;
  /** Expected SHA-256 (hex). When absent the file is still hashed and the digest returned, but not verified. */
  sha256?: string | null;
  expectedSize?: number | null;
  fetch: GatewayFetch;
  purpose?: NetPurpose;
  signal?: AbortSignal;
  onProgress?: (p: DownloadProgress) => void;
  /** Consecutive attempts that may fail without receiving a single new byte. */
  maxStalledAttempts?: number;
  retryDelayMs?: number;
  /** Minimum time between two progress events while downloading (default 100 ms; 0 = every chunk). */
  progressIntervalMs?: number;
}

export interface DownloadResult {
  path: string;
  bytes: number;
  sha256: string;
  /** Number of HTTP requests it took (1 = uninterrupted). */
  attempts: number;
  /** Bytes that were already on disk from an earlier run. */
  resumedBytes: number;
  /** True when the destination already existed with the right checksum and nothing was transferred. */
  alreadyComplete: boolean;
}

interface PartMeta { url: string; sha256: string | null; etag: string | null; total: number | null }

export async function sha256File(file: string, signal?: AbortSignal): Promise<string> {
  const hash = createHash('sha256');
  const stream = createReadStream(file, { signal });
  for await (const chunk of stream) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

const fileSize = (file: string): Promise<number> => fsp.stat(file).then((s) => s.size, () => 0);

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (signal?.aborted) {
      resolve();
      return;
    }
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(t);
      resolve();
    }, { once: true });
  });

export async function downloadFile(req: DownloadRequest): Promise<DownloadResult> {
  const expected = req.sha256?.toLowerCase() ?? null;
  const part = `${req.dest}.part`;
  const metaFile = `${req.dest}.part.json`;
  const maxStalled = req.maxStalledAttempts ?? 5;
  const purpose = req.purpose ?? 'provision';
  const cancelled = () => new DownloadError('cancelled', 'download cancelled', 'Start it again to resume from where it stopped.');
  await fsp.mkdir(path.dirname(req.dest), { recursive: true });

  // Already there and verified? Nothing to transfer.
  if (expected && (await fileSize(req.dest)) > 0) {
    const have = await sha256File(req.dest, req.signal).catch(() => null);
    if (have === expected) {
      const bytes = await fileSize(req.dest);
      req.onProgress?.({ bytes, total: bytes, resumedFrom: bytes, bytesPerSecond: null, etaSeconds: 0, phase: 'done', attempt: 0 });
      return { path: req.dest, bytes, sha256: have, attempts: 0, resumedBytes: bytes, alreadyComplete: true };
    }
  }

  // A partial file is only reused for the same URL and the same expected digest.
  let meta: PartMeta = { url: req.url, sha256: expected, etag: null, total: null };
  const savedMeta = await readJsonFile(metaFile);
  const saved = savedMeta.found && !savedMeta.error ? (savedMeta.value as Partial<PartMeta>) : null;
  if (saved && saved.url === req.url && (saved.sha256 ?? null) === expected) {
    meta = { url: req.url, sha256: expected, etag: typeof saved.etag === 'string' ? saved.etag : null, total: typeof saved.total === 'number' ? saved.total : null };
  } else {
    await fsp.rm(part, { force: true });
  }
  const initialBytes = await fileSize(part);

  const meter = new RateMeter();
  let attempts = 0;
  let stalled = 0;
  let total: number | null = meta.total ?? req.expectedSize ?? null;
  let lastEmit = 0;
  const emit = (bytes: number, resumedFrom: number, phase: DownloadProgress['phase'], force = false) => {
    const t = Date.now();
    meter.update(t, bytes);
    if (!force && t - lastEmit < (req.progressIntervalMs ?? 100)) return;
    lastEmit = t;
    req.onProgress?.({ bytes, total, resumedFrom, bytesPerSecond: meter.bytesPerSecond, etaSeconds: meter.eta(bytes, total), phase, attempt: attempts });
  };

  let complete = false;
  while (!complete) {
    if (req.signal?.aborted) throw cancelled();
    attempts++;
    let offset = await fileSize(part);
    const headers: Record<string, string> = {};
    if (offset > 0) {
      headers.range = `bytes=${offset}-`;
      if (meta.etag) headers['if-range'] = meta.etag;
    }

    let res: Response;
    try {
      res = await req.fetch(req.url, { headers, signal: req.signal }, { purpose });
    } catch (err) {
      if (err instanceof NetDeniedError) throw new DownloadError('denied', err.message, 'Check offline mode and network settings.', { code: err.code });
      if (req.signal?.aborted) throw cancelled();
      if (++stalled >= maxStalled) throw new DownloadError('network_error', `download of ${redactUrl(req.url)} failed after ${attempts} attempts: ${errMessage(err)}`, 'Check the network connection and start the download again; it resumes from the partial file.');
      await sleep((req.retryDelayMs ?? 500) * stalled, req.signal);
      continue;
    }

    if (res.status === 416) {
      // Range not satisfiable: either the partial file already holds everything, or it is stale.
      await res.body?.cancel().catch(() => undefined);
      const size = /\/(\d+)\s*$/.exec(res.headers.get('content-range') ?? '')?.[1];
      const serverTotal = size ? Number(size) : total;
      if (offset > 0 && serverTotal !== null && offset === serverTotal) {
        total = serverTotal;
        break;
      }
      await fsp.rm(part, { force: true });
      if (++stalled >= maxStalled) throw new DownloadError('http_error', `server keeps answering 416 for ${redactUrl(req.url)}`);
      continue;
    }
    if (res.status !== 200 && res.status !== 206) {
      await res.body?.cancel().catch(() => undefined);
      const retryable = res.status >= 500 || res.status === 408 || res.status === 429;
      if (!retryable || ++stalled >= maxStalled) {
        throw new DownloadError('http_error', `download of ${redactUrl(req.url)} failed: HTTP ${res.status}`, res.status === 404 ? 'The file is no longer published at this URL; the bundled release data may be out of date.' : undefined, { status: res.status });
      }
      await sleep((req.retryDelayMs ?? 500) * stalled, req.signal);
      continue;
    }

    if (res.status === 206) {
      const m = /bytes\s+(\d+)-(\d+)\/(\d+|\*)/i.exec(res.headers.get('content-range') ?? '');
      if (!m || Number(m[1]) !== offset) {
        // The server answered a different range than requested: do not splice it in.
        await res.body?.cancel().catch(() => undefined);
        await fsp.rm(part, { force: true });
        if (++stalled >= maxStalled) throw new DownloadError('http_error', `server sent an unexpected Content-Range for ${redactUrl(req.url)}`);
        continue;
      }
      if (m[3] !== '*') total = Number(m[3]);
    } else {
      // 200: the server ignored the Range (or If-Range did not match): start over.
      offset = 0;
      const len = res.headers.get('content-length');
      total = len && /^\d+$/.test(len) ? Number(len) : req.expectedSize ?? null;
    }
    meta = { ...meta, etag: res.headers.get('etag') ?? meta.etag, total };
    await writeFileAtomic(metaFile, JSON.stringify(meta));

    const handle = await fsp.open(part, offset > 0 ? 'a' : 'w');
    let received = 0;
    let streamError: unknown = null;
    try {
      const reader = res.body!.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        await handle.write(value);
        received += value.byteLength;
        emit(offset + received, offset, 'downloading');
      }
    } catch (err) {
      streamError = err;
    } finally {
      await handle.sync().catch(() => undefined);
      await handle.close();
    }
    if (req.signal?.aborted) throw cancelled();
    const size = offset + received;
    emit(size, offset, 'downloading', true);
    if (received > 0) stalled = 0;
    if (!streamError && (total === null || size >= total)) {
      complete = true;
      break;
    }
    // Connection dropped or ended early: resume.
    if (received === 0 && ++stalled >= maxStalled) {
      throw new DownloadError('network_error', `download of ${redactUrl(req.url)} stalled at ${size} bytes: ${streamError ? errMessage(streamError) : 'connection closed early'}`, 'Start the download again; it resumes from the partial file.');
    }
    await sleep(req.retryDelayMs ?? 500, req.signal);
  }

  const bytes = await fileSize(part);
  const expectedSize = req.expectedSize ?? null;
  if (expectedSize !== null && bytes !== expectedSize) {
    await fsp.rm(part, { force: true });
    await fsp.rm(metaFile, { force: true });
    throw new DownloadError('size_mismatch', `downloaded ${bytes} bytes but ${expectedSize} were expected for ${path.basename(req.dest)}`, 'The partial file was deleted. Start the download again.', { bytes, expectedSize });
  }
  total = bytes;
  emit(bytes, initialBytes, 'verifying', true);
  let digest: string;
  try {
    digest = await sha256File(part, req.signal);
  } catch (err) {
    if (req.signal?.aborted) throw cancelled();
    throw err;
  }
  if (expected && digest !== expected) {
    await fsp.rm(part, { force: true });
    await fsp.rm(metaFile, { force: true });
    throw new DownloadError(
      'checksum_mismatch',
      `SHA-256 mismatch for ${path.basename(req.dest)}: expected ${expected}, got ${digest}`,
      'The downloaded file was deleted and nothing was installed. Start the download again; if it keeps failing the published file differs from the verified release data and must not be used.',
      { expected, actual: digest },
    );
  }
  await fsp.rm(req.dest, { force: true });
  await fsp.rename(part, req.dest);
  await fsp.rm(metaFile, { force: true });
  emit(bytes, initialBytes, 'done', true);
  return { path: req.dest, bytes, sha256: digest, attempts, resumedBytes: initialBytes, alreadyComplete: false };
}

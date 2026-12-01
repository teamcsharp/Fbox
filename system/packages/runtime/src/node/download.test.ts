import { createHash, randomBytes } from 'node:crypto';
import { promises as fsp } from 'node:fs';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DownloadProgress } from '../services';
import { DownloadError, downloadFile, sha256File } from './download';
import { pathExists } from './exec';
import { removeDir, startServer, tempDir, testGateway, type TestServer } from './test-helpers';

const SIZE = 400_000;
const payload = randomBytes(SIZE);
const digest = createHash('sha256').update(payload).digest('hex');

interface Behaviour {
  /** Destroy the socket after sending this many bytes of the body, for the first `drops` requests. */
  dropAfter: number;
  drops: number;
  honourRange: boolean;
  etag: string;
  status?: number;
}
let behaviour: Behaviour;
let server: TestServer;
let dir: string;
const ranges = () => server.requests.map((r) => r.headers.range ?? null);

beforeEach(async () => {
  behaviour = { dropAfter: 0, drops: 0, honourRange: true, etag: '"v1"' };
  dir = await tempDir();
  let served = 0;
  server = await startServer((req, res) => {
    if (behaviour.status) return void res.writeHead(behaviour.status).end('error');
    let start = 0;
    const m = /^bytes=(\d+)-$/.exec(req.headers.range ?? '');
    const ifRange = req.headers['if-range'];
    const rangeUsable = behaviour.honourRange && m && (!ifRange || ifRange === behaviour.etag);
    if (rangeUsable) {
      start = Number(m![1]);
      if (start >= SIZE) return void res.writeHead(416, { 'content-range': `bytes */${SIZE}` }).end();
      res.writeHead(206, { 'content-length': String(SIZE - start), 'content-range': `bytes ${start}-${SIZE - 1}/${SIZE}`, etag: behaviour.etag, 'accept-ranges': 'bytes' });
    } else {
      res.writeHead(200, { 'content-length': String(SIZE), etag: behaviour.etag, 'accept-ranges': 'bytes' });
    }
    const body = payload.subarray(start);
    if (served++ < behaviour.drops) {
      // Send part of the body, then drop the connection mid-stream.
      res.write(body.subarray(0, behaviour.dropAfter), () => setTimeout(() => req.socket.destroy(), 20));
      return;
    }
    res.end(body);
  });
});
afterEach(async () => {
  await server.close();
  await removeDir(dir);
});

const fetchOf = () => testGateway().gateway.fetch;

describe('resumable download', () => {
  it('resumes with HTTP Range after the connection drops mid-stream and verifies the checksum', async () => {
    behaviour.drops = 2;
    behaviour.dropAfter = 120_000;
    const dest = path.join(dir, 'tool.zip');
    const progress: DownloadProgress[] = [];
    const result = await downloadFile({ url: `${server.url}/tool.zip`, dest, sha256: digest, expectedSize: SIZE, fetch: fetchOf(), retryDelayMs: 10, onProgress: (p) => progress.push(p) });

    expect(result).toMatchObject({ path: dest, bytes: SIZE, sha256: digest, attempts: 3, alreadyComplete: false, resumedBytes: 0 });
    expect(Buffer.compare(await fsp.readFile(dest), payload)).toBe(0);
    // first request has no Range; each retry continues exactly where the previous one stopped
    const r = ranges();
    expect(r).toHaveLength(3);
    expect(r[0]).toBeNull();
    const first = Number(/bytes=(\d+)-/.exec(r[1]!)![1]);
    const second = Number(/bytes=(\d+)-/.exec(r[2]!)![1]);
    expect(first).toBeGreaterThan(0);
    expect(first).toBeLessThanOrEqual(120_000);
    expect(second).toBeGreaterThan(first);
    expect(second).toBeLessThanOrEqual(first + 120_000);
    expect(server.requests[1]!.headers['if-range']).toBe('"v1"');
    // no leftovers
    expect(await pathExists(`${dest}.part`)).toBe(false);
    expect(await pathExists(`${dest}.part.json`)).toBe(false);
    // progress: monotonic bytes, known total, verifying then done
    const bytes = progress.map((p) => p.bytes);
    expect([...bytes].sort((a, b) => a - b)).toEqual(bytes);
    expect(progress.every((p) => p.total === SIZE)).toBe(true);
    expect(progress.map((p) => p.phase).filter((p, i, a) => a.indexOf(p) === i)).toEqual(['downloading', 'verifying', 'done']);
    expect(progress.at(-1)).toMatchObject({ bytes: SIZE, phase: 'done' });
    expect(progress.some((p) => p.attempt >= 2 && p.resumedFrom > 0)).toBe(true);
  });

  it('fails on a checksum mismatch, deletes the partial file and installs nothing', async () => {
    const dest = path.join(dir, 'tool.zip');
    const wrong = 'f'.repeat(64);
    const err = await downloadFile({ url: `${server.url}/tool.zip`, dest, sha256: wrong, fetch: fetchOf() }).then(() => null, (e: unknown) => e);
    expect(err).toBeInstanceOf(DownloadError);
    expect(err).toMatchObject({ code: 'checksum_mismatch', details: { expected: wrong, actual: digest } });
    expect((err as DownloadError).hint).toContain('nothing was installed');
    expect(await pathExists(dest)).toBe(false);
    expect(await pathExists(`${dest}.part`)).toBe(false);
    expect(await pathExists(`${dest}.part.json`)).toBe(false);
    expect(ranges()).toEqual([null]); // not retried silently
  });

  it('a size mismatch is an error too', async () => {
    const dest = path.join(dir, 'tool.zip');
    await expect(downloadFile({ url: `${server.url}/tool.zip`, dest, sha256: digest, expectedSize: SIZE + 1, fetch: fetchOf(), retryDelayMs: 5, maxStalledAttempts: 2 })).rejects.toMatchObject({ code: expect.stringMatching(/size_mismatch|network_error|http_error/) });
    expect(await pathExists(dest)).toBe(false);
  });

  it('cancel keeps the partial file; starting again resumes instead of starting over', async () => {
    behaviour.drops = 1;
    behaviour.dropAfter = 150_000;
    const dest = path.join(dir, 'model.bin');
    const controller = new AbortController();
    const first = downloadFile({
      url: `${server.url}/model.bin`, dest, sha256: digest, fetch: fetchOf(), signal: controller.signal, retryDelayMs: 10_000,
      onProgress: (p) => { if (p.bytes >= 100_000) controller.abort(); },
    });
    await expect(first).rejects.toMatchObject({ code: 'cancelled' });
    const partial = (await fsp.stat(`${dest}.part`)).size;
    expect(partial).toBeGreaterThan(0);
    expect(partial).toBeLessThan(SIZE);
    expect(await pathExists(dest)).toBe(false);

    const second = await downloadFile({ url: `${server.url}/model.bin`, dest, sha256: digest, fetch: fetchOf(), retryDelayMs: 10 });
    expect(second).toMatchObject({ bytes: SIZE, sha256: digest, resumedBytes: partial, attempts: 1 });
    expect(ranges().at(-1)).toBe(`bytes=${partial}-`);
    expect(await sha256File(dest)).toBe(digest);
  });

  it('starts over when the server ignores Range or the file changed (If-Range), and still ends up correct', async () => {
    const dest = path.join(dir, 'a.bin');
    await fsp.writeFile(`${dest}.part`, payload.subarray(0, 50_000));
    await fsp.writeFile(`${dest}.part.json`, JSON.stringify({ url: `${server.url}/a.bin`, sha256: digest, etag: '"old"', total: SIZE }));
    const changed = await downloadFile({ url: `${server.url}/a.bin`, dest, sha256: digest, fetch: fetchOf() });
    expect(changed).toMatchObject({ bytes: SIZE, sha256: digest });
    expect(server.requests[0]!.headers['if-range']).toBe('"old"'); // server answered 200 with the full file

    behaviour.honourRange = false;
    const dest2 = path.join(dir, 'b.bin');
    await fsp.writeFile(`${dest2}.part`, Buffer.alloc(70_000, 1)); // garbage that must not survive
    await fsp.writeFile(`${dest2}.part.json`, JSON.stringify({ url: `${server.url}/b.bin`, sha256: digest, etag: '"v1"', total: SIZE }));
    expect(await downloadFile({ url: `${server.url}/b.bin`, dest: dest2, sha256: digest, fetch: fetchOf() })).toMatchObject({ bytes: SIZE, sha256: digest });
  });

  it('does not reuse a partial file that belongs to a different URL or checksum', async () => {
    const dest = path.join(dir, 'c.bin');
    await fsp.writeFile(`${dest}.part`, Buffer.alloc(90_000, 7));
    await fsp.writeFile(`${dest}.part.json`, JSON.stringify({ url: 'http://127.0.0.1:1/other.bin', sha256: digest, etag: null, total: SIZE }));
    const r = await downloadFile({ url: `${server.url}/c.bin`, dest, sha256: digest, fetch: fetchOf() });
    expect(r).toMatchObject({ resumedBytes: 0, sha256: digest });
    expect(ranges()).toEqual([null]);
  });

  it('skips the transfer when the verified file is already there, and completes a fully downloaded partial', async () => {
    const dest = path.join(dir, 'd.bin');
    await fsp.writeFile(dest, payload);
    expect(await downloadFile({ url: `${server.url}/d.bin`, dest, sha256: digest, fetch: fetchOf() })).toMatchObject({ alreadyComplete: true, attempts: 0, bytes: SIZE });
    expect(server.requests).toHaveLength(0);
    const dest2 = path.join(dir, 'e.bin');
    await fsp.writeFile(`${dest2}.part`, payload);
    await fsp.writeFile(`${dest2}.part.json`, JSON.stringify({ url: `${server.url}/e.bin`, sha256: digest, etag: '"v1"', total: SIZE }));
    expect(await downloadFile({ url: `${server.url}/e.bin`, dest: dest2, sha256: digest, fetch: fetchOf() })).toMatchObject({ bytes: SIZE, sha256: digest, resumedBytes: SIZE });
    expect(ranges()).toEqual([`bytes=${SIZE}-`]); // server said 416: nothing left to fetch
  });

  it('reports HTTP errors, gives up after repeated stalls, and is blocked by strict offline', async () => {
    const dest = path.join(dir, 'f.bin');
    behaviour.status = 404;
    await expect(downloadFile({ url: `${server.url}/f.bin`, dest, sha256: digest, fetch: fetchOf() })).rejects.toMatchObject({ code: 'http_error', details: { status: 404 } });
    behaviour.status = 503;
    await expect(downloadFile({ url: `${server.url}/f.bin`, dest, sha256: digest, fetch: fetchOf(), retryDelayMs: 5, maxStalledAttempts: 3 })).rejects.toMatchObject({ code: 'http_error' });
    expect(server.requests.length).toBe(1 + 3);
    const offline = testGateway({ offline: true }).gateway.fetch;
    await expect(downloadFile({ url: 'https://140.82.112.3/ollama.zip', dest, sha256: digest, fetch: offline })).rejects.toMatchObject({ code: 'denied' });
  });
});

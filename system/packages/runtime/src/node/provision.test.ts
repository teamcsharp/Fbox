import { createHash, randomBytes } from 'node:crypto';
import { promises as fsp } from 'node:fs';
import * as path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ZIG_INDEX_URL, type ProvisionPlan, type ProvisionStep } from '../catalog';
import type { GatewayFetch, PullModel } from '../lan';
import type { ProvisionJobStatus } from '../services';
import { pathExists, run } from './exec';
import { ProvisionError, createProvisionEngine, extractArchive, type ProvisionEngineOptions } from './provision';
import { removeDir, startServer, tempDir, testGateway, waitFor, type TestServer } from './test-helpers';

/**
 * A local "release server": demo-1.0.tar.gz (with a 1.5 MB incompressible payload so a download can be
 * interrupted), its sha256sum.txt, and a fake zig index + archive. Built once with the OS tar.
 */
let fixtures: string;
let archive: Buffer;
let archiveSha: string;
let zigArchive: Buffer;
let zigSha: string;
let tarAvailable = false;
const isWin = process.platform === 'win32';
const zigBinary = isWin ? 'zig.exe' : 'zig';
const zigTarget = `${process.arch === 'arm64' ? 'aarch64' : 'x86_64'}-${isWin ? 'windows' : process.platform === 'darwin' ? 'macos' : 'linux'}`;

beforeAll(async () => {
  fixtures = await tempDir('fm1box-fixtures-');
  await fsp.mkdir(path.join(fixtures, 'demo', 'bin'), { recursive: true });
  await fsp.writeFile(path.join(fixtures, 'demo', 'bin', 'tool.txt'), 'demo tool 1.0\n');
  await fsp.writeFile(path.join(fixtures, 'demo', 'payload.bin'), randomBytes(1_500_000));
  await fsp.mkdir(path.join(fixtures, 'zigsrc', `zig-${zigTarget}-9.9.9`, 'lib'), { recursive: true });
  await fsp.writeFile(path.join(fixtures, 'zigsrc', `zig-${zigTarget}-9.9.9`, zigBinary), 'not a real compiler\n');
  await fsp.writeFile(path.join(fixtures, 'zigsrc', `zig-${zigTarget}-9.9.9`, 'lib', 'std.zig'), '// std\n');
  // Relative paths + cwd: works with both bsdtar and GNU tar on every platform.
  const a = await run('tar', ['-czf', 'demo-1.0.tar.gz', '-C', 'demo', '.'], { cwd: fixtures, timeoutMs: 30_000 });
  const b = await run('tar', ['-czf', 'zig.tar.gz', '-C', 'zigsrc', `zig-${zigTarget}-9.9.9`], { cwd: fixtures, timeoutMs: 30_000 });
  tarAvailable = a.ok && b.ok;
  if (!tarAvailable) return;
  archive = await fsp.readFile(path.join(fixtures, 'demo-1.0.tar.gz'));
  archiveSha = createHash('sha256').update(archive).digest('hex');
  zigArchive = await fsp.readFile(path.join(fixtures, 'zig.tar.gz'));
  zigSha = createHash('sha256').update(zigArchive).digest('hex');
}, 90_000); // two tar runs of up to 30 s each: the default 10 s hook limit failed under full-suite load
afterAll(() => removeDir(fixtures));

let dir: string;
let server: TestServer;
let sums: string;
let served: Buffer;
let throttle: boolean;
let statuses: ProvisionJobStatus[];
let installed: [string, string][];

beforeEach(async () => {
  dir = await tempDir();
  statuses = [];
  installed = [];
  throttle = false;
  if (!tarAvailable) return;
  served = archive;
  sums = `${archiveSha}  ./demo-1.0.tar.gz\n${'0'.repeat(64)}  ./other.zip\n`;
  server = await startServer(async (req, res) => {
    if (req.url === '/sha256sum.txt') return void res.writeHead(200).end(sums);
    if (req.url === '/index.json') {
      return void res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
        master: { [zigTarget]: { tarball: 'https://ziglang.org/builds/zig-master.tar.gz', shasum: 'f'.repeat(64), size: '1' } },
        '9.9.9': { [zigTarget]: { tarball: `https://ziglang.org/download/9.9.9/zig-${zigTarget}-9.9.9.tar.gz`, shasum: zigSha, size: String(zigArchive.length) } },
      }));
    }
    const body = req.url?.endsWith(`zig-${zigTarget}-9.9.9.tar.gz`) ? zigArchive : req.url === '/demo-1.0.tar.gz' ? served : null;
    if (!body) return void res.writeHead(404).end();
    const m = /^bytes=(\d+)-$/.exec(req.headers.range ?? '');
    const start = m ? Number(m[1]) : 0;
    if (start >= body.length) return void res.writeHead(416, { 'content-range': `bytes */${body.length}` }).end();
    res.writeHead(m ? 206 : 200, { 'content-length': String(body.length - start), ...(m ? { 'content-range': `bytes ${start}-${body.length - 1}/${body.length}` } : {}) });
    if (!throttle) return void res.end(body.subarray(start));
    for (let o = start; o < body.length && !res.destroyed; o += 64_000) {
      res.write(body.subarray(o, o + 64_000));
      await new Promise((r) => setTimeout(r, 25));
    }
    res.end();
  });
});
afterEach(async () => {
  await server?.close();
  await removeDir(dir);
});

const demoStep = (over: Partial<ProvisionStep> = {}): ProvisionStep => ({
  id: 'demo', dependency: 'demo', kind: 'download-extract', title: 'Install demo tool 1.0', reason: 'test', selectedByDefault: true, needsConsent: true, needsNetwork: true,
  downloadBytes: archive.length, installSubdir: 'demo/1.0', blocked: null,
  downloads: [{ name: 'demo-1.0.tar.gz', url: `${server.url}/demo-1.0.tar.gz`, sha256: archiveSha, checksumUrl: `${server.url}/sha256sum.txt`, sizeBytes: archive.length, archive: 'tar.gz' }],
  ...over,
});
const modelStep = (id: string, model: string): ProvisionStep => ({ id, dependency: 'model', kind: 'model-pull', title: `Download ${model}`, reason: 'test', selectedByDefault: true, needsConsent: true, needsNetwork: true, downloadBytes: 1000, model, blocked: null });
const plan = (...steps: ProvisionStep[]): ProvisionPlan => ({ createdAt: 't', steps, defaultDownloadBytes: 0, unknownSizes: [], disk: { toolsFreeBytes: null, modelsFreeBytes: null, enoughForDefaults: null }, recommendation: null as never, warnings: [] });

function engine(over: Partial<ProvisionEngineOptions> = {}) {
  let offline = false;
  const e = createProvisionEngine({
    fetch: testGateway().gateway.fetch, managedToolsDir: path.join(dir, 'tools'), downloadsDir: path.join(dir, 'downloads'), stateFile: path.join(dir, 'provision-state.json'),
    isOffline: () => offline, pullModel: async () => undefined, ensureOllama: async () => 'http://127.0.0.1:1',
    onStatus: (s) => statuses.push(s), onInstalled: (dep, where) => void installed.push([dep, where]), ...over,
  });
  return Object.assign(e, { setOffline: (v: boolean) => { offline = v; } });
}

describe.skipIf(process.env.FM1BOX_SKIP_TAR === '1')('provisioning engine', () => {
  beforeEach((ctx) => {
    if (!tarAvailable) ctx.skip(); // no `tar` on this machine: nothing to extract with
  });

  it('downloads, cross-checks the release checksums, verifies, extracts into the managed tools dir', async () => {
    const e = engine();
    const started = e.start({ plan: plan(demoStep()), consent: true });
    expect(started).toMatchObject({ state: 'running', finishedAt: null, steps: [{ id: 'demo', state: 'running', total: archive.length }] });
    expect(started.jobId).toMatch(/^prov_/);
    const done = (await e.wait())!;
    expect(done).toMatchObject({ state: 'done', resumable: false, steps: [{ id: 'demo', state: 'done', error: null, bytes: archive.length, total: archive.length }] });
    const installDir = path.join(dir, 'tools', 'demo', '1.0');
    expect(done.steps[0]!.result).toBe(installDir);
    expect(await fsp.readFile(path.join(installDir, 'bin', 'tool.txt'), 'utf8')).toBe('demo tool 1.0\n');
    expect((await fsp.stat(path.join(installDir, 'payload.bin'))).size).toBe(1_500_000);
    expect(installed).toEqual([['demo', installDir]]);
    // the verified archive is deleted after install; no staging folder is left behind
    expect(await fsp.readdir(path.join(dir, 'downloads'))).toEqual([]);
    expect(await fsp.readdir(path.join(dir, 'tools', 'demo'))).toEqual(['1.0']);
    // checksums were fetched before the archive
    expect(server.requests.map((r) => r.url)).toEqual(['/sha256sum.txt', '/demo-1.0.tar.gz']);
    const phases = statuses.map((s) => s.steps[0]!.phase).filter(Boolean);
    expect(phases.some((p) => p!.startsWith('downloading'))).toBe(true);
    expect(phases.some((p) => p!.startsWith('extracting'))).toBe(true);
    await waitFor(() => statuses.at(-1)!.state === 'done');
    await waitFor(async () => (await pathExists(path.join(dir, 'provision-state.json'))) || null);
    expect(e.busy).toBe(false);
  });

  it('refuses to install when the release\'s sha256sum.txt disagrees with the bundled digest', async () => {
    sums = `${'a'.repeat(64)}  ./demo-1.0.tar.gz\n`;
    const e = engine();
    e.start({ plan: plan(demoStep()), consent: true });
    const done = (await e.wait())!;
    expect(done).toMatchObject({ state: 'failed', steps: [{ state: 'failed', error: { code: 'checksum_source_mismatch' } }] });
    expect(done.steps[0]!.error!.hint).toContain('nothing was installed');
    expect(server.requests.map((r) => r.url)).toEqual(['/sha256sum.txt']); // the archive was never requested
    expect(await pathExists(path.join(dir, 'tools', 'demo'))).toBe(false);
    expect(installed).toEqual([]);
    // a release that no longer lists the asset is refused as well
    sums = `${archiveSha}  ./renamed.tar.gz\n`;
    e.start({ plan: plan(demoStep()), consent: true });
    expect((await e.wait())!.steps[0]!.error).toMatchObject({ code: 'checksum_source_mismatch', message: expect.stringContaining('does not list demo-1.0.tar.gz') });
  });

  it('refuses a tampered archive: checksum mismatch, partial file deleted, nothing extracted', async () => {
    served = Buffer.from(archive);
    served[served.length - 100] ^= 0xff;
    const e = engine();
    e.start({ plan: plan(demoStep()), consent: true });
    const done = (await e.wait())!;
    expect(done.steps[0]).toMatchObject({ state: 'failed', error: { code: 'checksum_mismatch' } });
    expect(await pathExists(path.join(dir, 'tools', 'demo'))).toBe(false);
    expect(await fsp.readdir(path.join(dir, 'downloads'))).toEqual([]);
  });

  it('needs consent, refuses in strict offline, and validates the selection before anything is sent', async () => {
    const e = engine();
    const code = (fn: () => unknown) => { try { fn(); return 'no error'; } catch (err) { return err instanceof ProvisionError ? err.code : String(err); } };
    expect(code(() => e.start({ plan: plan(demoStep()), consent: false }))).toBe('consent_required');
    expect(code(() => e.start({ plan: plan(demoStep()), consent: 'true' as unknown as boolean }))).toBe('consent_required');
    expect(code(() => e.start({ plan: plan(demoStep()), stepIds: ['nope'], consent: true }))).toBe('unknown_step');
    expect(code(() => e.start({ plan: plan(demoStep({ blocked: 'Strict offline mode is on' })), consent: true }))).toBe('blocked');
    expect(code(() => e.start({ plan: plan(demoStep({ kind: 'reuse' })), consent: true }))).toBe('nothing_to_do');
    e.setOffline(true);
    expect(code(() => e.start({ plan: plan(demoStep()), consent: true }))).toBe('offline');
    expect(server.requests).toEqual([]);
    expect(e.status()).toBeNull();
  });

  it('cancel keeps the partial download; starting again resumes with Range and completes', async () => {
    throttle = true;
    const e = engine();
    e.start({ plan: plan(demoStep()), consent: true });
    await waitFor(() => (statuses.at(-1)?.steps[0]?.bytes ?? 0) > 200_000);
    expect(e.busy).toBe(true);
    expect(() => e.start({ plan: plan(demoStep()), consent: true })).toThrow(/already running/);
    expect(e.cancel()).toBe(true);
    const cancelled = (await e.wait())!;
    expect(cancelled).toMatchObject({ state: 'cancelled', resumable: true, steps: [{ state: 'cancelled' }] });
    const part = path.join(dir, 'downloads', 'demo-1.0.tar.gz.part');
    const partial = (await fsp.stat(part)).size;
    expect(partial).toBeGreaterThan(0);
    expect(partial).toBeLessThan(archive.length);
    expect(await pathExists(path.join(dir, 'tools', 'demo'))).toBe(false);
    expect(e.cancel()).toBe(false); // nothing running

    throttle = false;
    e.start({ plan: plan(demoStep()), consent: true });
    expect((await e.wait())!).toMatchObject({ state: 'done' });
    const resumeRequest = server.requests.filter((r) => r.url === '/demo-1.0.tar.gz').at(-1)!;
    expect(resumeRequest.headers.range).toBe(`bytes=${partial}-`);
    expect(await fsp.readFile(path.join(dir, 'tools', 'demo', '1.0', 'bin', 'tool.txt'), 'utf8')).toBe('demo tool 1.0\n');
  }, 20_000);

  it('pulls models through the injected pullModel against the ensured Ollama, with progress', async () => {
    const calls: { model: string; baseUrl: string }[] = [];
    const ensured: string[] = [];
    const pullModel: PullModel = async ({ model, baseUrl, onProgress }) => {
      calls.push({ model, baseUrl });
      onProgress?.({ status: 'pulling manifest', completedBytes: null, totalBytes: null });
      onProgress?.({ status: 'pulling abc', completedBytes: 400, totalBytes: 1000 });
      if (model === 'broken:1b') throw new Error('Ollama pull of broken:1b failed: manifest unknown');
      onProgress?.({ status: 'success', completedBytes: 1000, totalBytes: 1000 });
    };
    const e = engine({ pullModel, ensureOllama: async (m) => { ensured.push(m); return 'http://127.0.0.1:11999'; } });
    e.start({ plan: plan(modelStep('m1', 'qwen3.5:4b-q4_K_M'), modelStep('m2', 'broken:1b'), modelStep('m3', 'nomic-embed-text:v1.5')), consent: true });
    const done = (await e.wait())!;
    expect(calls.map((c) => c.model)).toEqual(['qwen3.5:4b-q4_K_M', 'broken:1b']);
    expect(calls.every((c) => c.baseUrl === 'http://127.0.0.1:11999')).toBe(true);
    expect(ensured).toEqual(['qwen3.5:4b-q4_K_M', 'broken:1b']);
    expect(done.state).toBe('failed');
    expect(done.steps.map((s) => s.state)).toEqual(['done', 'failed', 'skipped']);
    expect(done.steps[0]).toMatchObject({ result: 'qwen3.5:4b-q4_K_M', bytes: 1000, total: 1000 });
    expect(done.steps[1]!.error!.message).toContain('manifest unknown');
    expect(statuses.some((s) => s.steps[0]!.bytes === 400 && s.steps[0]!.phase === 'qwen3.5:4b-q4_K_M: pulling abc')).toBe(true);
  });

  it('resolves zig from the official index, verifies its sha256 and strips the top-level folder', async () => {
    // The engine only knows ziglang.org URLs; this fetch maps them onto the local fixture server.
    const real = testGateway().gateway.fetch;
    const seen: string[] = [];
    const fetch: GatewayFetch = (url, init, opts) => {
      seen.push(url);
      if (url === ZIG_INDEX_URL) return real(`${server.url}/index.json`, init, opts);
      if (url.startsWith('https://ziglang.org/')) return real(`${server.url}/${url.split('/').pop()}`, init, opts);
      return real(url, init, opts);
    };
    const zig: ProvisionStep = { id: 'zig', dependency: 'zig', kind: 'download-extract', title: 'Install zig toolchain (latest stable)', reason: 'test', selectedByDefault: true, needsConsent: true, needsNetwork: true, downloadBytes: null, installSubdir: 'zig', resolveFrom: ZIG_INDEX_URL, blocked: null };
    const e = engine({ fetch });
    e.start({ plan: plan(zig), consent: true });
    const done = (await e.wait())!;
    expect(done.steps[0]).toMatchObject({ state: 'done', error: null });
    const home = path.join(dir, 'tools', 'zig', '9.9.9');
    expect(done.steps[0]!.result).toBe(home);
    expect(await fsp.readFile(path.join(home, zigBinary), 'utf8')).toBe('not a real compiler\n'); // top-level folder stripped
    expect(await pathExists(path.join(home, 'lib', 'std.zig'))).toBe(true);
    expect(seen[0]).toBe(ZIG_INDEX_URL);
    expect(seen[1]).toBe(`https://ziglang.org/download/9.9.9/zig-${zigTarget}-9.9.9.tar.gz`); // stable, not master
    expect(installed).toEqual([['zig', home]]);
  });

  it('an archive without the expected binary is not installed', async () => {
    const real = testGateway().gateway.fetch;
    // Serve the demo archive under the zig name: valid checksum, wrong content.
    const fetch: GatewayFetch = (url, init, opts) => (url === ZIG_INDEX_URL
      ? Promise.resolve(new Response(JSON.stringify({ '9.9.9': { [zigTarget]: { tarball: 'https://ziglang.org/download/9.9.9/zig.tar.gz', shasum: archiveSha, size: String(archive.length) } } })))
      : url.startsWith('https://ziglang.org/') ? real(`${server.url}/demo-1.0.tar.gz`, init, opts) : real(url, init, opts));
    const zig: ProvisionStep = { id: 'zig', dependency: 'zig', kind: 'download-extract', title: 'zig', reason: 't', selectedByDefault: true, needsConsent: true, needsNetwork: true, downloadBytes: null, resolveFrom: ZIG_INDEX_URL, blocked: null };
    const e = engine({ fetch });
    e.start({ plan: plan(zig), consent: true });
    const done = (await e.wait())!;
    expect(done.steps[0]).toMatchObject({ state: 'failed', error: { code: 'unexpected_archive_layout' } });
    expect(await pathExists(path.join(dir, 'tools', 'zig', '9.9.9'))).toBe(false);
    expect((await fsp.readdir(path.join(dir, 'tools', 'zig')).catch(() => [])).filter((n) => n.includes('extracting'))).toEqual([]);
  });

  it('extractArchive reports a missing or corrupt archive as an actionable error', async () => {
    const bad = path.join(dir, 'bad.tar.gz');
    await fsp.writeFile(bad, 'this is not a gzip stream');
    await expect(extractArchive({ archive: bad, kind: 'tar.gz', destDir: path.join(dir, 'out') })).rejects.toMatchObject({ code: 'extract_failed' });
    await expect(extractArchive({ archive: path.join(dir, 'missing.tar.zst'), kind: 'tar.zst', destDir: path.join(dir, 'out2') })).rejects.toMatchObject({ code: 'extract_failed', hint: expect.stringContaining('zstd') });
  });
});

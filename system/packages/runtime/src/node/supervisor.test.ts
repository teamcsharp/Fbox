import { promises as fsp } from 'node:fs';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { backoffDelay, type ServiceStatus } from '../services';
import { ServiceError, createSupervisor, findFreePort, type Supervisor } from './supervisor';
import { removeDir, tempDir, waitFor as waitForBase } from './test-helpers';

/**
 * These tests spawn real Node processes. Under full-suite load (well over a thousand tests in parallel
 * workers) a process can take seconds to boot or to be reaped, so every wait here is generous. Only the
 * waiting is generous: every assertion about states, counts, ordering and minimum backoff delays is unchanged.
 */
const PATIENCE_MS = 45_000;
const TEST_TIMEOUT_MS = 120_000;
const waitFor = <T>(probe: () => T | undefined | null | false): Promise<T> => waitForBase(probe, PATIENCE_MS);

/**
 * Dummy service: counts its launches in a file, prints a line, and exits with code 3 until it has been
 * launched more than `crashes` times; after that it stays up until killed.
 */
const CHILD = `
const fs = require('fs');
const [file, crashes] = process.argv.slice(2);
let n = 0;
try { n = Number(fs.readFileSync(file, 'utf8')) || 0; } catch {}
fs.writeFileSync(file, String(n + 1));
console.log('boot ' + (n + 1));
console.error('warming up');
if (n < Number(crashes)) setTimeout(() => process.exit(3), 40);
else setInterval(() => {}, 1000);
`;

let dir: string;
let script: string;
let counter: string;
let sup: Supervisor;
let events: ServiceStatus[];

beforeEach(async () => {
  dir = await tempDir();
  script = path.join(dir, 'child.cjs');
  counter = path.join(dir, 'count.txt');
  await fsp.writeFile(script, CHILD);
  sup = createSupervisor();
  events = [];
  sup.onStatus((s) => events.push(s));
}, TEST_TIMEOUT_MS);
afterEach(async () => {
  await sup.shutdown();
  await removeDir(dir);
}, TEST_TIMEOUT_MS);

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const spec = (crashes: number, extra: object = {}) => ({
  id: 'dummy', name: 'Dummy worker', command: process.execPath, args: [script, counter, String(crashes)],
  backoff: { baseMs: 60, factor: 2, maxMs: 1000 }, stopTimeoutMs: 3000, ...extra,
});

describe('backoff', () => {
  it('grows exponentially and is capped', () => {
    const o = { baseMs: 500, factor: 2, maxMs: 30_000 };
    expect([1, 2, 3, 4, 7, 8, 20].map((n) => backoffDelay(n, o))).toEqual([500, 1000, 2000, 4000, 30_000, 30_000, 30_000]);
    expect(backoffDelay(0, o)).toBe(500);
  });
});

describe('service supervisor', () => {
  it('crash → restart with backoff → running → stop', async () => {
    sup.register(spec(2));
    const first = await sup.start('dummy');
    expect(first.state).toBe('running');
    expect(first.pid).toBeGreaterThan(0);

    // it crashes twice (exit code 3) and is restarted after 60 ms and 120 ms
    const stable = await waitFor(() => {
      const s = sup.status('dummy');
      return s.state === 'running' && s.restarts === 2 ? s : null;
    });
    expect(stable.lastExit).toMatchObject({ code: 3 });
    // "running" is reported at spawn (this service has no health check): wait for the third incarnation to boot
    await waitFor(() => sup.logs('dummy', 100).some((l) => l.line === 'boot 3'));
    expect(await fsp.readFile(counter, 'utf8')).toBe('3');

    const backoffs = events.filter((e) => e.state === 'backoff');
    expect(backoffs.map((e) => e.restarts)).toEqual([1, 2]);
    expect(backoffs.every((e) => e.pid === null && e.nextRestartAt !== null && e.lastError !== null)).toBe(true);
    // each restart waited at least its backoff delay after the exit
    const exits = backoffs.map((e) => Date.parse(e.lastExit!.at));
    const transitions = events.map((e) => e.state).filter((state, i, all) => state !== all[i - 1]);
    expect(transitions).toEqual(['starting', 'running', 'backoff', 'starting', 'running', 'backoff', 'starting', 'running']);
    const startedAt = events.filter((e) => e.state === 'running' && e.startedAt).map((e) => Date.parse(e.startedAt!));
    expect(startedAt[1]! - exits[0]!).toBeGreaterThanOrEqual(55);
    expect(startedAt[2]! - exits[1]!).toBeGreaterThanOrEqual(115);

    // output of every incarnation was captured
    const lines = sup.logs('dummy', 100);
    expect(lines.filter((l) => l.stream === 'stdout').map((l) => l.line)).toEqual(['boot 1', 'boot 2', 'boot 3']);
    expect(lines.some((l) => l.stream === 'stderr' && l.line === 'warming up')).toBe(true);
    expect(lines.filter((l) => l.stream === 'supervisor' && /exited \(code 3/.test(l.line))).toHaveLength(2);

    const pid = stable.pid!;
    expect(alive(pid)).toBe(true);
    const stopped = await sup.stop('dummy');
    expect(stopped).toMatchObject({ state: 'stopped', pid: null });
    await waitFor(() => !alive(pid));
    // a deliberate stop is not a crash: no restart follows
    await new Promise((r) => setTimeout(r, 300));
    expect(sup.status('dummy').state).toBe('stopped');
    expect(await fsp.readFile(counter, 'utf8')).toBe('3');
  }, TEST_TIMEOUT_MS);

  it('gives up after maxRestarts and reports why', async () => {
    sup.register(spec(99, { maxRestarts: 2, backoff: { baseMs: 20, factor: 1, maxMs: 20 } }));
    await sup.start('dummy');
    const failed = await waitFor(() => (sup.status('dummy').state === 'failed' ? sup.status('dummy') : null));
    expect(failed.lastError).toMatch(/crashed 3 times in a row/);
    expect(await fsp.readFile(counter, 'utf8')).toBe('3'); // initial start + 2 restarts
    // a manual start resets the counter and tries again
    const again = await sup.start('dummy');
    expect(['running', 'backoff']).toContain(again.state);
    expect(again.restarts).toBeLessThanOrEqual(1);
  }, TEST_TIMEOUT_MS);

  it('does not loop on a binary that cannot be started', async () => {
    sup.register({ id: 'ghost', name: 'Ghost', command: path.join(dir, 'does-not-exist.exe'), args: [] });
    const s = await sup.start('ghost');
    expect(s.state).toBe('failed');
    expect(s.lastError).toMatch(/could not start/);
    await new Promise((r) => setTimeout(r, 200));
    expect(events.filter((e) => e.id === 'ghost' && e.state === 'backoff')).toEqual([]);
  }, TEST_TIMEOUT_MS);

  it('waits for the health check before reporting running, and restarts an unhealthy service', async () => {
    let healthy = false;
    let checks = 0;
    sup.register(spec(0, { health: async () => { checks++; return healthy; }, healthIntervalMs: 40, unhealthyThreshold: 2, startTimeoutMs: PATIENCE_MS }));
    const starting = sup.start('dummy');
    await waitFor(() => checks >= 2);
    expect(sup.status('dummy').state).toBe('starting'); // process is up, but not healthy yet
    healthy = true;
    expect((await starting).state).toBe('running');
    const pid1 = sup.status('dummy').pid!;

    healthy = false;
    await waitFor(() => events.some((e) => e.state === 'unhealthy'));
    await waitFor(() => events.some((e) => e.state === 'backoff'));
    healthy = true;
    const back = await waitFor(() => {
      const s = sup.status('dummy');
      return s.state === 'running' && s.pid !== pid1 ? s : null;
    });
    expect(back.restarts).toBe(1);
    await waitFor(() => !alive(pid1));
  }, TEST_TIMEOUT_MS);

  it('restart replaces the process; shutdown stops every managed service', async () => {
    sup.register(spec(0));
    sup.register({ ...spec(0), id: 'second', name: 'Second', args: [script, path.join(dir, 'count2.txt'), '0'] });
    const a = await sup.start('dummy');
    const b = await sup.start('second');
    const again = await sup.restart('dummy');
    expect(again.state).toBe('running');
    expect(again.pid).not.toBe(a.pid);
    await waitFor(() => !alive(a.pid!));
    await sup.shutdown();
    expect(sup.list().map((s) => s.state)).toEqual(['stopped', 'stopped']);
    await waitFor(() => !alive(again.pid!) && !alive(b.pid!));
  }, TEST_TIMEOUT_MS);

  it('never stops or restarts an external (user-run) service', async () => {
    sup.registerExternal({ id: 'ollama', name: 'Ollama (your own)', url: 'http://127.0.0.1:11434', port: 11434 });
    expect(sup.status('ollama')).toMatchObject({ state: 'external', managed: false, pid: null, url: 'http://127.0.0.1:11434' });
    await expect(sup.stop('ollama')).rejects.toMatchObject({ code: 'external_service' });
    await expect(sup.restart('ollama')).rejects.toBeInstanceOf(ServiceError);
    expect((await sup.start('ollama')).state).toBe('external'); // nothing to start
    await sup.shutdown();
    expect(sup.status('ollama').state).toBe('external');
    expect(() => sup.status('nope')).toThrow(/no service named/);
  }, TEST_TIMEOUT_MS);

  it('finds a free loopback port and prefers the requested one when it is free', async () => {
    const net = await import('node:net');
    /** Whether `port` can be bound on 127.0.0.1 right now (another process may take any ephemeral port at any time). */
    const bindable = (port: number) => new Promise<boolean>((resolve) => {
      const probe = net.createServer();
      probe.once('error', () => resolve(false));
      probe.listen(port, '127.0.0.1', () => probe.close(() => resolve(true)));
    });
    // "Prefers the requested port when it is free": a parallel test may grab the port between the two calls,
    // in which case the premise did not hold for that attempt and it is repeated with a new port.
    let p = 0;
    let preferred = false;
    for (let attempt = 0; attempt < 5 && !preferred; attempt++) {
      p = await findFreePort();
      expect(p).toBeGreaterThan(1023);
      const got = await findFreePort(p);
      if (got === p) preferred = true;
      else expect(await bindable(p)).toBe(false); // it only moved away because the port was taken meanwhile
    }
    expect(preferred).toBe(true);
    const blocker = net.createServer();
    await new Promise<void>((r) => blocker.listen(p, '127.0.0.1', () => r()));
    try {
      const other = await findFreePort(p);
      expect(other).not.toBe(p);
    } finally {
      await new Promise((r) => blocker.close(r));
    }
  }, TEST_TIMEOUT_MS);
});

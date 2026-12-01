/**
 * Service supervisor: start / stop / restart / health-check managed child processes (Ollama, later the
 * emulator and build workers), restart crashed ones with exponential backoff, capture their output and
 * shut everything down cleanly when the app exits.
 *
 * A service FM1box did not start (a user-run Ollama) is registered as `external`: it is reported and
 * used, but start / stop / restart refuse to touch it.
 */
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import * as net from 'node:net';
import { DEFAULT_BACKOFF, backoffDelay, type BackoffOptions, type ServiceStatus } from '../services';
import { errMessage } from './exec';

export interface ServiceSpec {
  id: string;
  name: string;
  command: string;
  args: string[];
  env?: NodeJS.ProcessEnv;
  cwd?: string;
  port?: number | null;
  url?: string | null;
  /** Resolves true when the service answers. Without it a spawned process counts as running. */
  health?: () => Promise<boolean>;
  healthIntervalMs?: number;
  /** How long a fresh process may take to become healthy before it is treated as failed. */
  startTimeoutMs?: number;
  /** Consecutive failed health checks before a running service is restarted. */
  unhealthyThreshold?: number;
  restart?: 'on-failure' | 'never';
  backoff?: BackoffOptions;
  /** Automatic restarts allowed in a row before giving up. */
  maxRestarts?: number;
  /** Uptime after which the restart counter resets. */
  stableAfterMs?: number;
  stopTimeoutMs?: number;
}

export interface ExternalServiceSpec {
  id: string;
  name: string;
  url: string | null;
  port: number | null;
  detail?: string;
}

export interface ServiceLogLine { at: string; stream: 'stdout' | 'stderr' | 'supervisor'; line: string }

export class ServiceError extends Error {
  constructor(readonly code: 'unknown_service' | 'external_service' | 'spawn_failed' | 'start_timeout', message: string, readonly hint?: string) {
    super(message);
    this.name = 'ServiceError';
  }
}

export interface Supervisor {
  register(spec: ServiceSpec): void;
  registerExternal(spec: ExternalServiceSpec): void;
  unregister(id: string): Promise<void>;
  has(id: string): boolean;
  /** Start and wait until the service is running (healthy) or has failed. */
  start(id: string): Promise<ServiceStatus>;
  stop(id: string): Promise<ServiceStatus>;
  restart(id: string): Promise<ServiceStatus>;
  status(id: string): ServiceStatus;
  list(): ServiceStatus[];
  logs(id: string, limit?: number): ServiceLogLine[];
  onStatus(listener: (status: ServiceStatus) => void): () => void;
  /** Stop every managed service (app exit). External services are left alone. */
  shutdown(): Promise<void>;
}

interface Entry {
  spec: ServiceSpec | null;
  external: ExternalServiceSpec | null;
  status: ServiceStatus;
  child: ChildProcess | null;
  desired: 'running' | 'stopped';
  logs: ServiceLogLine[];
  restartTimer: ReturnType<typeof setTimeout> | null;
  healthTimer: ReturnType<typeof setTimeout> | null;
  stableTimer: ReturnType<typeof setTimeout> | null;
  healthFailures: number;
  /** Bumped on every spawn so stale timers and exit handlers can tell they are outdated. */
  generation: number;
  waiters: (() => void)[];
  exitWaiters: (() => void)[];
}

const LOG_LINES = 1000;

export interface SupervisorOptions {
  log?: (level: 'info' | 'warn' | 'error', message: string) => void;
  now?: () => Date;
}

export function createSupervisor(options: SupervisorOptions = {}): Supervisor {
  const entries = new Map<string, Entry>();
  const listeners = new Set<(s: ServiceStatus) => void>();
  const log = options.log ?? (() => undefined);
  const nowIso = () => (options.now?.() ?? new Date()).toISOString();

  const blank = (id: string, name: string): ServiceStatus => ({
    id, name, state: 'stopped', managed: true, pid: null, port: null, url: null, startedAt: null, restarts: 0, lastExit: null, nextRestartAt: null, lastError: null, detail: null,
  });

  function get(id: string): Entry {
    const e = entries.get(id);
    if (!e) throw new ServiceError('unknown_service', `no service named "${id}"`, `Known services: ${[...entries.keys()].join(', ') || '(none)'}`);
    return e;
  }

  function update(e: Entry, patch: Partial<ServiceStatus>): void {
    e.status = { ...e.status, ...patch };
    for (const l of listeners) {
      try {
        l({ ...e.status });
      } catch {
        /* listener errors never affect supervision */
      }
    }
    if (e.status.state !== 'starting' && e.status.state !== 'stopping') {
      const w = e.waiters;
      e.waiters = [];
      for (const fn of w) fn();
    }
  }

  function pushLog(e: Entry, stream: ServiceLogLine['stream'], text: string): void {
    for (const line of text.split(/\r?\n/)) {
      if (!line) continue;
      e.logs.push({ at: nowIso(), stream, line: line.length > 2000 ? `${line.slice(0, 2000)}…` : line });
    }
    if (e.logs.length > LOG_LINES) e.logs.splice(0, e.logs.length - LOG_LINES);
  }

  function clearTimers(e: Entry): void {
    for (const key of ['restartTimer', 'healthTimer', 'stableTimer'] as const) {
      if (e[key]) clearTimeout(e[key]!);
      e[key] = null;
    }
  }

  function scheduleHealth(e: Entry, generation: number): void {
    const spec = e.spec!;
    if (!spec.health) return;
    e.healthTimer = setTimeout(async () => {
      if (e.generation !== generation || e.desired !== 'running' || !e.child) return;
      let ok = false;
      try {
        ok = await spec.health!();
      } catch {
        ok = false;
      }
      if (e.generation !== generation || e.desired !== 'running' || !e.child) return;
      if (ok) {
        e.healthFailures = 0;
        if (e.status.state === 'unhealthy') update(e, { state: 'running', lastError: null });
      } else if (++e.healthFailures >= (spec.unhealthyThreshold ?? 3)) {
        pushLog(e, 'supervisor', `health check failed ${e.healthFailures} times: restarting`);
        update(e, { state: 'unhealthy', lastError: 'health check failed' });
        killTree(e.child); // the exit handler schedules the restart
        return;
      } else if (e.status.state === 'running') update(e, { state: 'unhealthy', lastError: 'health check failed' });
      scheduleHealth(e, generation);
    }, spec.healthIntervalMs ?? 5000);
    e.healthTimer.unref?.();
  }

  function spawnService(e: Entry): void {
    const spec = e.spec!;
    const generation = ++e.generation;
    clearTimers(e);
    e.healthFailures = 0;
    update(e, { state: 'starting', pid: null, nextRestartAt: null, lastError: null, port: spec.port ?? null, url: spec.url ?? null });
    let child: ChildProcess;
    try {
      child = spawn(spec.command, spec.args, { env: spec.env ?? process.env, cwd: spec.cwd, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    } catch (err) {
      pushLog(e, 'supervisor', `spawn failed: ${errMessage(err)}`);
      update(e, { state: 'failed', lastError: `could not start ${spec.command}: ${errMessage(err)}` });
      return;
    }
    e.child = child;
    child.stdout?.setEncoding('utf8').on('data', (d: string) => pushLog(e, 'stdout', d));
    child.stderr?.setEncoding('utf8').on('data', (d: string) => pushLog(e, 'stderr', d));

    let spawned = false;
    child.once('error', (err) => {
      if (e.generation !== generation) return;
      pushLog(e, 'supervisor', `process error: ${errMessage(err)}`);
      if (!spawned) {
        e.child = null;
        clearTimers(e);
        // A binary that cannot be executed will not fix itself: do not loop.
        update(e, { state: 'failed', pid: null, lastError: `could not start ${spec.command}: ${errMessage(err)}` });
      }
    });
    child.once('spawn', () => {
      if (e.generation !== generation) return;
      spawned = true;
      const startedAt = nowIso();
      pushLog(e, 'supervisor', `started pid ${child.pid}`);
      update(e, { pid: child.pid ?? null, startedAt });
      const becomeRunning = () => {
        if (e.generation !== generation || e.child !== child) return;
        update(e, { state: 'running' });
        e.stableTimer = setTimeout(() => {
          if (e.generation === generation && e.status.restarts > 0) update(e, { restarts: 0 });
        }, spec.stableAfterMs ?? 30_000);
        e.stableTimer.unref?.();
        scheduleHealth(e, generation);
      };
      if (!spec.health) {
        becomeRunning();
        return;
      }
      const deadline = Date.now() + (spec.startTimeoutMs ?? 30_000);
      const poll = async () => {
        if (e.generation !== generation || e.child !== child || e.desired !== 'running') return;
        let ok = false;
        try {
          ok = await spec.health!();
        } catch {
          ok = false;
        }
        if (e.generation !== generation || e.child !== child || e.desired !== 'running') return;
        if (ok) becomeRunning();
        else if (Date.now() > deadline) {
          pushLog(e, 'supervisor', 'did not become healthy in time: restarting');
          update(e, { lastError: 'did not become healthy in time' });
          killTree(child);
        } else {
          e.healthTimer = setTimeout(poll, 200);
          e.healthTimer.unref?.();
        }
      };
      void poll();
    });
    child.once('exit', (code, signal) => {
      const waiters = e.exitWaiters;
      if (e.child === child) {
        e.child = null;
        e.exitWaiters = [];
      }
      if (e.generation !== generation) {
        for (const fn of waiters) fn();
        return;
      }
      clearTimers(e);
      const lastExit = { code, signal: signal ?? null, at: nowIso() };
      pushLog(e, 'supervisor', `exited (code ${code}, signal ${signal ?? 'none'})`);
      if (e.desired === 'stopped') {
        update(e, { state: 'stopped', pid: null, lastExit, startedAt: null });
      } else if ((spec.restart ?? 'on-failure') === 'never' || e.status.restarts >= (spec.maxRestarts ?? 8)) {
        const gaveUp = (spec.restart ?? 'on-failure') !== 'never';
        update(e, { state: 'failed', pid: null, lastExit, startedAt: null, lastError: gaveUp ? `crashed ${e.status.restarts + 1} times in a row; giving up` : `exited with code ${code}` });
        log('error', `service ${spec.id} failed: ${e.status.lastError}`);
      } else {
        const attempt = e.status.restarts + 1;
        const delay = backoffDelay(attempt, spec.backoff ?? DEFAULT_BACKOFF);
        update(e, { state: 'backoff', pid: null, lastExit, startedAt: null, restarts: attempt, nextRestartAt: new Date(Date.now() + delay).toISOString(), lastError: e.status.lastError ?? `exited unexpectedly (code ${code}${signal ? `, ${signal}` : ''})` });
        log('warn', `service ${spec.id} exited unexpectedly; restart ${attempt} in ${delay} ms`);
        e.restartTimer = setTimeout(() => {
          if (e.generation === generation && e.desired === 'running') spawnService(e);
        }, delay);
      }
      for (const fn of waiters) fn();
    });
  }

  /** Terminate a child and its descendants. */
  function killTree(child: ChildProcess, force = false): void {
    if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
    if (process.platform === 'win32') {
      // TerminateProcess would orphan grandchildren (e.g. Ollama's model runners): kill the whole tree.
      execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }, (err) => {
        if (err) child.kill();
      });
    } else child.kill(force ? 'SIGKILL' : 'SIGTERM');
  }

  async function stopEntry(e: Entry): Promise<void> {
    e.desired = 'stopped';
    clearTimers(e);
    const child = e.child;
    if (!child) {
      if (e.status.state !== 'stopped') update(e, { state: 'stopped', pid: null, nextRestartAt: null, startedAt: null });
      return;
    }
    update(e, { state: 'stopping', nextRestartAt: null });
    const exited = new Promise<void>((resolve) => e.exitWaiters.push(resolve));
    killTree(child);
    const timeout = e.spec?.stopTimeoutMs ?? 5000;
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      exited,
      new Promise<void>((resolve) => {
        timer = setTimeout(() => {
          pushLog(e, 'supervisor', 'did not exit in time: killing');
          killTree(child, true);
          if (process.platform === 'win32') child.kill();
          resolve();
        }, timeout);
      }),
    ]);
    if (timer) clearTimeout(timer);
    await Promise.race([exited, new Promise<void>((r) => setTimeout(r, 2000))]);
  }

  const settled = (e: Entry) =>
    new Promise<void>((resolve) => {
      if (e.status.state !== 'starting' && e.status.state !== 'stopping') resolve();
      else e.waiters.push(resolve);
    });

  return {
    register(spec) {
      const existing = entries.get(spec.id);
      if (existing?.child) throw new Error(`service "${spec.id}" is running; stop it before re-registering`);
      if (existing) clearTimers(existing);
      entries.set(spec.id, {
        spec, external: null, status: { ...blank(spec.id, spec.name), port: spec.port ?? null, url: spec.url ?? null }, child: null, desired: 'stopped', logs: existing?.logs ?? [],
        restartTimer: null, healthTimer: null, stableTimer: null, healthFailures: 0, generation: existing?.generation ?? 0, waiters: [], exitWaiters: [],
      });
    },
    registerExternal(spec) {
      const existing = entries.get(spec.id);
      if (existing?.child) throw new Error(`service "${spec.id}" is managed and running; stop it before marking it external`);
      if (existing) clearTimers(existing);
      const e: Entry = {
        spec: null, external: spec, child: null, desired: 'stopped', logs: [], restartTimer: null, healthTimer: null, stableTimer: null, healthFailures: 0, generation: 0, waiters: [], exitWaiters: [],
        status: { ...blank(spec.id, spec.name), state: 'external', managed: false, port: spec.port, url: spec.url, detail: spec.detail ?? 'Started outside FM1box; FM1box uses it but never stops it.' },
      };
      entries.set(spec.id, e);
      update(e, {});
    },
    async unregister(id) {
      const e = entries.get(id);
      if (!e) return;
      if (e.spec) await stopEntry(e);
      entries.delete(id);
    },
    has: (id) => entries.has(id),
    async start(id) {
      const e = get(id);
      if (!e.spec) return { ...e.status };
      if (e.child && e.desired === 'running') {
        await settled(e);
        return { ...e.status };
      }
      e.desired = 'running';
      e.status = { ...e.status, restarts: 0, lastError: null }; // published with the "starting" event
      spawnService(e);
      await settled(e);
      return { ...e.status };
    },
    async stop(id) {
      const e = get(id);
      if (!e.spec) throw new ServiceError('external_service', `"${e.status.name}" was not started by FM1box and will not be stopped by it`, 'Stop it yourself if you want it stopped.');
      await stopEntry(e);
      return { ...e.status };
    },
    async restart(id) {
      const e = get(id);
      if (!e.spec) throw new ServiceError('external_service', `"${e.status.name}" was not started by FM1box and will not be restarted by it`, 'Restart it yourself.');
      await stopEntry(e);
      e.desired = 'running';
      e.status = { ...e.status, restarts: 0, lastError: null }; // published with the "starting" event
      spawnService(e);
      await settled(e);
      return { ...e.status };
    },
    status: (id) => ({ ...get(id).status }),
    list: () => [...entries.values()].map((e) => ({ ...e.status })),
    logs: (id, limit = 200) => get(id).logs.slice(-Math.max(1, limit)),
    onStatus(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async shutdown() {
      await Promise.all([...entries.values()].filter((e) => e.spec).map((e) => stopEntry(e).catch((err) => log('warn', `stopping ${e.status.id} failed: ${errMessage(err)}`))));
    },
  };
}

/** A free TCP port on 127.0.0.1; `preferred` is returned when it is free. */
export function findFreePort(preferred?: number): Promise<number> {
  const tryPort = (port: number) =>
    new Promise<number | null>((resolve) => {
      const server = net.createServer();
      server.unref();
      server.once('error', () => resolve(null));
      server.listen({ port, host: '127.0.0.1', exclusive: true }, () => {
        const address = server.address();
        const got = typeof address === 'object' && address ? address.port : null;
        server.close(() => resolve(got));
      });
    });
  return (async () => {
    if (preferred) {
      const p = await tryPort(preferred);
      if (p) return p;
    }
    const p = await tryPort(0);
    if (!p) throw new Error('no free TCP port on 127.0.0.1');
    return p;
  })();
}

/**
 * Process runner for compilers, linkers and git. Always an explicit argument array (never a shell string),
 * bounded output, timeout and AbortSignal cancellation.
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';

/** Options of `runProcess`. `timeoutMs` and `signal` kill the child; no timeout is applied when omitted. */
export interface ExecOptions {
  cwd: string;
  env?: NodeJS.ProcessEnv;
  signal?: AbortSignal;
  timeoutMs?: number;
  /** Cap for each of stdout / stderr, in bytes (default 2 MiB). Output beyond it is dropped and `truncated` set. */
  maxOutput?: number;
  stdin?: string | Uint8Array;
}

/** Outcome of `runProcess`: exit code, captured output (UTF-8) and how the process ended. */
export interface ExecResult {
  file: string;
  args: string[];
  cwd: string;
  /** null when the process could not be started or was killed. */
  code: number | null;
  stdout: string;
  stderr: string;
  durationMs: number;
  truncated: boolean;
  /** Set when the process could not be spawned (ENOENT, EACCES ...). */
  spawnError?: string;
  cancelled: boolean;
  timedOut: boolean;
}

/**
 * Runs `file` with an explicit argument array (no shell, hidden window) and collects its output.
 * Never rejects: spawn failures, cancellation and timeouts are reported in the `ExecResult`.
 */
export function runProcess(file: string, args: readonly string[], opts: ExecOptions): Promise<ExecResult> {
  const started = Date.now();
  const max = opts.maxOutput ?? 2 * 1024 * 1024;
  return new Promise((resolve) => {
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    let outLen = 0, errLen = 0, truncated = false, cancelled = false, timedOut = false, done = false;
    const finish = (code: number | null, spawnError?: string): void => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onAbort);
      resolve({
        file, args: [...args], cwd: opts.cwd, code, stdout: Buffer.concat(out).toString('utf8'), stderr: Buffer.concat(err).toString('utf8'),
        durationMs: Date.now() - started, truncated, spawnError, cancelled, timedOut,
      });
    };
    if (opts.signal?.aborted) { cancelled = true; finish(null); return; }
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(file, [...args], { cwd: opts.cwd, env: opts.env ?? process.env, shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (e) {
      finish(null, e instanceof Error ? e.message : String(e));
      return;
    }
    const onAbort = (): void => { cancelled = true; child.kill(); };
    opts.signal?.addEventListener('abort', onAbort, { once: true });
    const timer = opts.timeoutMs ? setTimeout(() => { timedOut = true; child.kill(); }, opts.timeoutMs) : undefined;
    child.stdout?.on('data', (b: Buffer) => { if (outLen < max) { out.push(b.subarray(0, max - outLen)); outLen += b.length; } else truncated = true; });
    child.stderr?.on('data', (b: Buffer) => { if (errLen < max) { err.push(b.subarray(0, max - errLen)); errLen += b.length; } else truncated = true; });
    child.on('error', (e) => finish(null, e.message));
    child.on('close', (code) => finish(code));
    if (opts.stdin !== undefined) child.stdin?.end(opts.stdin); else child.stdin?.end();
  });
}

/** sha256 of bytes or a string (UTF-8), lower-case hex. */
export function sha256Hex(data: Uint8Array | string): string {
  return createHash('sha256').update(data).digest('hex');
}

/** sha256 of a file, streamed, lower-case hex. Rejects with the read stream's error. */
export function sha256File(path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = createHash('sha256');
    const s = createReadStream(path);
    s.on('data', (c) => h.update(c));
    s.on('error', reject);
    s.on('end', () => resolve(h.digest('hex')));
  });
}

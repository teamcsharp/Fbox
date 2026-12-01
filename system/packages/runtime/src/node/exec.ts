/**
 * Process and filesystem helpers shared by the main-process services. No shell is ever involved:
 * commands run through execFile with an argument array, a timeout and a bounded output buffer.
 */
import { execFile } from 'node:child_process';
import { promises as fsp } from 'node:fs';
import * as path from 'node:path';

export interface RunResult {
  ok: boolean;
  code: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  /** Spawn-level failure (ENOENT, EACCES…), not a non-zero exit. */
  error: string | null;
  durationMs: number;
}

export interface RunOptions {
  timeoutMs?: number;
  env?: NodeJS.ProcessEnv;
  cwd?: string;
  maxBuffer?: number;
  signal?: AbortSignal;
}

export type Runner = (command: string, args: string[], opts?: RunOptions) => Promise<RunResult>;

/** Run a program and capture its output. Never throws and never rejects. */
export const run: Runner = (command, args, opts = {}) =>
  new Promise<RunResult>((resolve) => {
    const t0 = Date.now();
    try {
      execFile(
        command,
        args,
        {
          timeout: opts.timeoutMs ?? 8000,
          maxBuffer: opts.maxBuffer ?? 8 * 1024 * 1024,
          windowsHide: true,
          env: opts.env,
          cwd: opts.cwd,
          signal: opts.signal,
          encoding: 'utf8',
        },
        (err, stdout, stderr) => {
          const e = err as (NodeJS.ErrnoException & { killed?: boolean; code?: string | number | null }) | null;
          const timedOut = !!e && e.killed === true;
          const spawnError = e && typeof e.code === 'string' ? e.code : null;
          resolve({
            ok: !e,
            code: e ? (typeof e.code === 'number' ? e.code : null) : 0,
            stdout: String(stdout ?? ''),
            stderr: String(stderr ?? ''),
            timedOut,
            error: spawnError ?? (timedOut ? 'timeout' : null),
            durationMs: Date.now() - t0,
          });
        },
      );
    } catch (err) {
      resolve({ ok: false, code: null, stdout: '', stderr: '', timedOut: false, error: err instanceof Error ? err.message : String(err), durationMs: Date.now() - t0 });
    }
  });

/** PowerShell script via -EncodedCommand (no quoting pitfalls); stdout is forced to UTF-8. */
export function runPowerShell(script: string, opts: RunOptions = {}, runner: Runner = run): Promise<RunResult> {
  const prelude = "$ErrorActionPreference='SilentlyContinue';$ProgressPreference='SilentlyContinue';[Console]::OutputEncoding=[System.Text.Encoding]::UTF8;";
  const encoded = Buffer.from(prelude + script, 'utf16le').toString('base64');
  return runner('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded], { timeoutMs: 20_000, ...opts });
}

export async function pathExists(p: string): Promise<boolean> {
  try {
    await fsp.access(p);
    return true;
  } catch {
    return false;
  }
}

export async function isFile(p: string): Promise<boolean> {
  try {
    return (await fsp.stat(p)).isFile();
  } catch {
    return false;
  }
}

export async function isDirectory(p: string): Promise<boolean> {
  try {
    return (await fsp.stat(p)).isDirectory();
  } catch {
    return false;
  }
}

export async function readText(p: string, maxBytes = 1024 * 1024): Promise<string | null> {
  try {
    const buf = await fsp.readFile(p);
    return buf.subarray(0, maxBytes).toString('utf8');
  } catch {
    return null;
  }
}

/**
 * Every executable named `name` on PATH, in PATH order (no process is spawned). On Windows only real
 * executables (.exe/.com) are returned: .cmd/.bat shims cannot be run safely without a shell.
 */
export async function findOnPath(name: string, env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): Promise<string[]> {
  const sep = platform === 'win32' ? ';' : ':';
  const dirs = (env.PATH ?? env.Path ?? '').split(sep).map((d) => d.trim().replace(/^"|"$/g, '')).filter(Boolean);
  const exts = platform === 'win32' ? (path.extname(name) ? [''] : ['.exe', '.com']) : [''];
  const found: string[] = [];
  const seen = new Set<string>();
  for (const dir of dirs) {
    for (const ext of exts) {
      const candidate = path.join(dir, name + ext);
      const key = platform === 'win32' ? candidate.toLowerCase() : candidate;
      if (seen.has(key)) continue;
      seen.add(key);
      try {
        const st = await fsp.stat(candidate);
        if (!st.isFile()) continue;
        // Windows "App Execution Alias" stubs are zero-byte reparse points that only open the Store.
        if (platform === 'win32' && st.size === 0) continue;
        if (platform !== 'win32') await fsp.access(candidate, 1 /* X_OK */);
        found.push(candidate);
      } catch {
        /* not here */
      }
    }
  }
  return found;
}

/** Subdirectories of `dir` whose name matches, as absolute paths ([] when the directory is unreadable). */
export async function listDirs(dir: string, match?: RegExp): Promise<string[]> {
  try {
    const entries = await fsp.readdir(dir, { withFileTypes: true });
    return entries.filter((e) => (e.isDirectory() || e.isSymbolicLink()) && (!match || match.test(e.name))).map((e) => path.join(dir, e.name));
  } catch {
    return [];
  }
}

/** Nearest existing ancestor of a path (the path itself when it exists). */
export async function nearestExisting(p: string): Promise<string | null> {
  let cur = path.resolve(p);
  for (let i = 0; i < 64; i++) {
    if (await pathExists(cur)) return cur;
    const parent = path.dirname(cur);
    if (parent === cur) return null;
    cur = parent;
  }
  return null;
}

/**
 * Write a file atomically: write + fsync a temp file in the same directory, then rename over the
 * target. A crash leaves either the old or the new content, never a truncated file.
 */
export async function writeFileAtomic(file: string, data: string | Uint8Array): Promise<void> {
  const dir = path.dirname(file);
  await fsp.mkdir(dir, { recursive: true });
  const tmp = path.join(dir, `.${path.basename(file)}.${process.pid}.${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}.tmp`);
  let handle: fsp.FileHandle | null = null;
  try {
    handle = await fsp.open(tmp, 'w');
    await handle.writeFile(data);
    await handle.sync();
    await handle.close();
    handle = null;
    // Windows can transiently refuse a rename while a scanner holds the target open.
    for (let attempt = 0; ; attempt++) {
      try {
        await fsp.rename(tmp, file);
        break;
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code;
        if (attempt >= 5 || (code !== 'EPERM' && code !== 'EACCES' && code !== 'EBUSY')) throw err;
        await new Promise((r) => setTimeout(r, 30 * (attempt + 1)));
      }
    }
  } catch (err) {
    if (handle) await handle.close().catch(() => undefined);
    await fsp.rm(tmp, { force: true }).catch(() => undefined);
    throw err;
  }
}

export async function readJsonFile(file: string): Promise<{ found: boolean; value?: unknown; error?: string }> {
  let text: string;
  try {
    text = await fsp.readFile(file, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { found: false };
    return { found: true, error: err instanceof Error ? err.message : String(err) };
  }
  try {
    return { found: true, value: JSON.parse(text.replace(/^﻿/, '')) };
  } catch (err) {
    return { found: true, error: `invalid JSON: ${err instanceof Error ? err.message : String(err)}` };
  }
}

export const errMessage = (err: unknown): string => (err instanceof Error ? err.message : String(err));

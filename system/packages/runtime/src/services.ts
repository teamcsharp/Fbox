/**
 * Shared shapes for managed services, provisioning jobs, download progress and the network audit log
 * (pure — no node:, no DOM). These are the payloads of the `service:status` and `setup:progress`
 * bridge events and of the corresponding tools.
 */
import type { NetClass, NetPurpose } from './netclass';

// ---------------------------------------------------------------------------------------------
// Network audit log (one JSON object per line)
// ---------------------------------------------------------------------------------------------

export interface AuditEntry {
  at: string;
  purpose: NetPurpose;
  method: string;
  /** Credentials, query string and fragment removed. */
  url: string;
  host: string;
  port: number;
  /** Addresses the name resolved to (empty when it was not resolved). */
  addresses: string[];
  class: NetClass | 'unresolved';
  decision: 'allow' | 'deny';
  /** Machine-readable reason: "ok" or a NetDenyCode. */
  code: string;
  reason: string;
  /** HTTP status when the request was sent and answered. */
  status?: number;
  /** Transport error when the request was allowed but failed. */
  error?: string;
  /** Set on a redirect hop: the URL that redirected here. */
  redirectedFrom?: string;
  /** Free-form note (e.g. summary of a subnet probe). */
  note?: string;
}

// ---------------------------------------------------------------------------------------------
// Managed services
// ---------------------------------------------------------------------------------------------

export type ServiceState =
  | 'stopped' | 'starting' | 'running' | 'unhealthy' | 'backoff' | 'stopping' | 'failed'
  /** A user-run instance FM1box found and uses but did not start and will never stop. */
  | 'external';

export interface ServiceStatus {
  id: string;
  name: string;
  state: ServiceState;
  /** false for an external (pre-existing, user-run) service. */
  managed: boolean;
  pid: number | null;
  port: number | null;
  url: string | null;
  startedAt: string | null;
  /** Automatic restarts since the last manual start. */
  restarts: number;
  lastExit: { code: number | null; signal: string | null; at: string } | null;
  /** When the next automatic restart happens (state "backoff"). */
  nextRestartAt: string | null;
  lastError: string | null;
  detail: string | null;
}

export interface BackoffOptions { baseMs: number; maxMs: number; factor: number }
export const DEFAULT_BACKOFF: BackoffOptions = { baseMs: 500, maxMs: 30_000, factor: 2 };

/** Delay before automatic restart number `attempt` (1-based): base, base*factor, … capped at max. */
export function backoffDelay(attempt: number, opts: BackoffOptions = DEFAULT_BACKOFF): number {
  const n = Math.max(1, Math.floor(attempt));
  return Math.min(opts.maxMs, Math.round(opts.baseMs * opts.factor ** (n - 1)));
}

// ---------------------------------------------------------------------------------------------
// Downloads and provisioning jobs
// ---------------------------------------------------------------------------------------------

export interface DownloadProgress {
  bytes: number;
  /** null when the server did not announce a length. */
  total: number | null;
  /** Bytes already on disk when this attempt started (resume offset). */
  resumedFrom: number;
  bytesPerSecond: number | null;
  etaSeconds: number | null;
  phase: 'downloading' | 'verifying' | 'done';
  attempt: number;
}

/** Smoothed transfer rate and ETA from (time, bytes) samples. */
export class RateMeter {
  private last: { t: number; bytes: number } | null = null;
  private rate: number | null = null;
  update(t: number, bytes: number): void {
    if (this.last && t > this.last.t) {
      const inst = ((bytes - this.last.bytes) * 1000) / (t - this.last.t);
      if (inst >= 0) this.rate = this.rate === null ? inst : this.rate * 0.7 + inst * 0.3;
    }
    if (!this.last || t > this.last.t) this.last = { t, bytes };
  }
  get bytesPerSecond(): number | null {
    return this.rate === null ? null : Math.round(this.rate);
  }
  eta(bytes: number, total: number | null): number | null {
    if (total === null || this.rate === null || this.rate <= 0) return null;
    return Math.max(0, Math.round((total - bytes) / this.rate));
  }
}

export type ProvisionStepState = 'pending' | 'running' | 'done' | 'failed' | 'cancelled' | 'skipped';

export interface ProvisionStepStatus {
  id: string;
  title: string;
  state: ProvisionStepState;
  phase: string | null;
  bytes: number | null;
  total: number | null;
  bytesPerSecond: number | null;
  etaSeconds: number | null;
  error: { code: string; message: string; hint: string | null } | null;
  /** Where the result landed (install dir, model tag). */
  result: string | null;
}

export interface ProvisionJobStatus {
  jobId: string;
  state: 'running' | 'done' | 'failed' | 'cancelled';
  startedAt: string;
  finishedAt: string | null;
  steps: ProvisionStepStatus[];
  /** Interrupted downloads keep their .part files: starting the same steps again resumes them. */
  resumable: boolean;
}

/** `setup:progress` bridge event payload. */
export type SetupProgressEvent =
  | { kind: 'provision'; job: ProvisionJobStatus }
  | { kind: 'wizard'; current: string; fraction: number; ready: boolean }
  | { kind: 'smoke'; done: number; total: number; running: string | null; last: { id: string; status: string } | null }
  | { kind: 'lan'; phase: string; done: number; total: number }
  | { kind: 'detect'; phase: string };

export const fmtBytes = (n: number | null | undefined): string => {
  if (n === null || n === undefined || !Number.isFinite(n)) return 'unknown size';
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = n / 1000;
  let i = 0;
  while (v >= 1000 && i < units.length - 1) {
    v /= 1000;
    i++;
  }
  return `${v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(2)} ${units[i]}`;
};

export const fmtDuration = (seconds: number | null | undefined): string => {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return '—';
  if (seconds < 60) return `${Math.round(seconds)} s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ${Math.round(seconds % 60)} s`;
  return `${Math.floor(seconds / 3600)} h ${Math.round((seconds % 3600) / 60)} min`;
};

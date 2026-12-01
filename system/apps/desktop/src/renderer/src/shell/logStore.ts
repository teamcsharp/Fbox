/**
 * In-memory application log for the Log panel: main-process `log` lines, `tool:log` lines and uncaught
 * renderer errors. Bounded ring; subscribers are notified at most ~30 times per second so a chatty
 * service cannot cause a render storm.
 */

/** Severity of a log line; the Log panel filters on it. */
export type LogLevel = 'debug' | 'info' | 'warn' | 'error';
/** One log line: `seq` is a monotonically increasing id (stable React key), `at` an ISO timestamp, `scope` the emitting service/package, `data` optional structured detail. */
export interface LogEntry { seq: number; at: string; level: LogLevel; scope: string; message: string; data?: unknown }

const LIMIT = 3000;
let entries: LogEntry[] = [];
let seq = 0;
let scheduled = false;
const listeners = new Set<() => void>();

function flush(): void {
  scheduled = false;
  for (const l of listeners) l();
}

/** Append a line (assigning its `seq`). Keeps the newest 3000 lines; subscribers are notified once per ~33 ms batch. */
export function appendLog(entry: Omit<LogEntry, 'seq'>): void {
  const next = entries.length >= LIMIT ? entries.slice(entries.length - LIMIT + 1) : entries.slice();
  next.push({ ...entry, seq: ++seq });
  entries = next;
  if (!scheduled) {
    scheduled = true;
    // A timer, not requestAnimationFrame: rAF stops in a hidden or occluded window and the log must keep flowing.
    setTimeout(flush, 33);
  }
}
/** Drop every line and notify subscribers immediately (the `seq` counter keeps counting). */
export function clearLog(): void {
  entries = [];
  flush();
}
/** Current lines, oldest first. The array is replaced (never mutated) on change, so it is a valid `useSyncExternalStore` snapshot. */
export function getLog(): LogEntry[] {
  return entries;
}
/** Subscribe to log changes (batched). Returns the unsubscribe function. */
export function subscribeLog(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** Plain-text form used for copying: `<ISO time> <LEVEL> [scope] message {data as JSON}`. */
export function formatLogLine(e: LogEntry): string {
  const data = e.data === undefined ? '' : ` ${safeJson(e.data)}`;
  return `${e.at} ${e.level.toUpperCase().padEnd(5)} [${e.scope}] ${e.message}${data}`;
}
/** `JSON.stringify` that never throws: circular or otherwise unserialisable values (and `undefined`) fall back to `String(value)`. */
export function safeJson(value: unknown, indent?: number): string {
  try { return JSON.stringify(value, null, indent) ?? String(value); } catch { return String(value); }
}

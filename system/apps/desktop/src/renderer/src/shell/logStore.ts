/**
 * In-memory application log for the Log panel: main-process `log` lines, `tool:log` lines and uncaught
 * renderer errors. Bounded ring; subscribers are notified at most ~30 times per second so a chatty
 * service cannot cause a render storm.
 */
export type LogLevel = 'debug' | 'info' | 'warn' | 'error';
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
export function clearLog(): void {
  entries = [];
  flush();
}
export function getLog(): LogEntry[] {
  return entries;
}
export function subscribeLog(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function formatLogLine(e: LogEntry): string {
  const data = e.data === undefined ? '' : ` ${safeJson(e.data)}`;
  return `${e.at} ${e.level.toUpperCase().padEnd(5)} [${e.scope}] ${e.message}${data}`;
}
export function safeJson(value: unknown, indent?: number): string {
  try { return JSON.stringify(value, null, indent) ?? String(value); } catch { return String(value); }
}

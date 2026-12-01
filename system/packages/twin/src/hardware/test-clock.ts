/**
 * TESTS ONLY — a manual clock with setTimeout / setInterval, advanced explicitly so timed capture code runs
 * deterministically in node.
 */
export class FakeClock {
  private t = 0;
  private seq = 0;
  private readonly timers = new Map<number, { at: number; fn: () => void; every: number | null }>();
  /** Current time (ms). */
  now = (): number => this.t;
  setTimeout = (fn: () => void, ms: number): number => { const id = ++this.seq; this.timers.set(id, { at: this.t + Math.max(0, ms), fn, every: null }); return id; };
  clearTimeout = (h: unknown): void => { this.timers.delete(h as number); };
  setInterval = (fn: () => void, ms: number): number => { const id = ++this.seq; this.timers.set(id, { at: this.t + Math.max(1, ms), fn, every: Math.max(1, ms) }); return id; };
  clearInterval = (h: unknown): void => { this.timers.delete(h as number); };
  /** Run every timer due within the next `ms`, in time order. */
  advance(ms: number): void {
    const end = this.t + ms;
    for (;;) {
      let nextId = -1, nextAt = Infinity;
      for (const [id, tm] of this.timers) if (tm.at <= end && (tm.at < nextAt || (tm.at === nextAt && id < nextId))) { nextAt = tm.at; nextId = id; }
      if (nextId < 0) break;
      const tm = this.timers.get(nextId)!;
      this.t = Math.max(this.t, tm.at);
      if (tm.every !== null) tm.at += tm.every; else this.timers.delete(nextId);
      tm.fn();
    }
    this.t = end;
  }
  /** Advance in steps, awaiting microtasks between them (for promise-based code). */
  async advanceAsync(ms: number, step = 5): Promise<void> {
    for (let done = 0; done < ms; done += step) { this.advance(Math.min(step, ms - done)); await Promise.resolve(); await Promise.resolve(); }
  }
}

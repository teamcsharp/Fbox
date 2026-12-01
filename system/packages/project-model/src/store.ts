/**
 * ProjectStore — the single authoritative, versioned project state.
 *
 * The main process owns one store per open project. Manual edits (renderer), agent tools, the compiler,
 * the emulator and the budget engine all read this state and change it only through `apply()`.
 * The renderer keeps a mirror store and applies the same ops optimistically.
 */
import { applyOps, type Op } from './ops';
import { Project } from './schema';

/** Who made a change: a manual edit, the assistant, an archive/element import, or the app itself (load, resync). Coalescing only merges commands from the same source. */
export type ChangeSource = 'user' | 'agent' | 'import' | 'system';

/** A labelled, atomic batch of ops: one undo step (or part of one, when coalesced). */
export interface Command {
  /** Human-readable label shown in the undo history and agent change log. */
  label: string;
  ops: Op[];
  /** Consecutive commands with the same key (e.g. one drag gesture) merge into one undo step. */
  coalesceKey?: string;
}

/** One undo step: the forward ops, their inverse (already in undo order) and when / by whom it was made. */
export interface HistoryEntry {
  label: string;
  ops: Op[];
  inverse: Op[];
  source: ChangeSource;
  /** ISO-8601 time of the last command merged into this step. */
  at: string;
  coalesceKey?: string;
}

/**
 * Emitted after every revision change. The renderer mirror replays `ops` with {@link ProjectStore.applyRemote};
 * `replace` events carry no ops and require a full resync.
 */
export interface ChangeEvent {
  /** New revision; increases by exactly 1 per apply / undo / redo. */
  revision: number;
  /** Ops that were applied to reach `revision` from `revision - 1`. */
  ops: Op[];
  label: string;
  source: ChangeSource;
  kind: 'apply' | 'undo' | 'redo' | 'replace';
}

/** Called synchronously after each change with the event and the new document. */
export type ChangeListener = (event: ChangeEvent, project: Project) => void;

/** Options of {@link ProjectStore.apply}. */
export interface ApplyOptions {
  /** Recorded on the history entry and event. Default `'user'`. */
  source?: ChangeSource;
  /** Validate the resulting document against the schema (default true; the renderer mirror may skip). */
  validate?: boolean;
}

/** Thrown by {@link ProjectStore.apply} when the result would not satisfy the `Project` schema; `issues` holds the zod issues. The store is left unchanged. */
export class ProjectValidationError extends Error {
  constructor(message: string, readonly issues: unknown) {
    super(message);
    this.name = 'ProjectValidationError';
  }
}

/**
 * Versioned project document with bounded undo/redo (default 500 steps). Every change goes through
 * `apply` (validated, recorded), `undo` / `redo`, `replace` (load; clears history) or `applyRemote`
 * (mirror only). Each change bumps `modifiedAt` and notifies subscribers synchronously.
 */
export class ProjectStore {
  private doc: Project;
  private rev = 0;
  private undoStack: HistoryEntry[] = [];
  private redoStack: HistoryEntry[] = [];
  private listeners = new Set<ChangeListener>();
  private savedRevision = 0;
  readonly historyLimit: number;

  /** @param opts.historyLimit Maximum undo steps kept; the oldest is dropped beyond it. Default 500. */
  constructor(project: Project, opts: { historyLimit?: number } = {}) {
    this.doc = project;
    this.historyLimit = opts.historyLimit ?? 500;
  }

  get project(): Project {
    return this.doc;
  }
  get revision(): number {
    return this.rev;
  }
  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }
  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }
  /** True when the revision differs from the one last marked saved. Undo also bumps the revision, so undoing back to the saved state still reads as dirty. */
  get dirty(): boolean {
    return this.rev !== this.savedRevision;
  }
  /** Record the current revision as the saved one (call after writing the project to disk). */
  markSaved(): void {
    this.savedRevision = this.rev;
  }
  /** The undo stack, oldest first (live array; do not mutate). */
  history(): readonly HistoryEntry[] {
    return this.undoStack;
  }

  /** Register a change listener; returns the unsubscribe function. */
  subscribe(listener: ChangeListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /**
   * Apply a command. Throws `OpError` / {@link ProjectValidationError} (and changes nothing) if an op is invalid
   * or the result fails validation. An empty command is a no-op (no revision bump). Clears the redo stack;
   * merges into the previous step when `coalesceKey` and source match.
   */
  apply(command: Command, options: ApplyOptions = {}): ChangeEvent {
    const source = options.source ?? 'user';
    if (command.ops.length === 0) {
      return { revision: this.rev, ops: [], label: command.label, source, kind: 'apply' };
    }
    const { doc, inverse } = applyOps(this.doc, command.ops);
    const next = this.finalize(doc, options.validate !== false);
    const last = this.undoStack[this.undoStack.length - 1];
    if (command.coalesceKey && last && last.coalesceKey === command.coalesceKey && last.source === source) {
      last.ops = [...last.ops, ...command.ops];
      last.inverse = [...inverse, ...last.inverse];
      last.at = new Date().toISOString();
    } else {
      this.undoStack.push({
        label: command.label,
        ops: command.ops,
        inverse,
        source,
        at: new Date().toISOString(),
        coalesceKey: command.coalesceKey,
      });
      if (this.undoStack.length > this.historyLimit) this.undoStack.shift();
    }
    this.redoStack = [];
    return this.commit(next, command.ops, command.label, source, 'apply');
  }

  /** Revert the last step (not re-validated); returns null when there is nothing to undo. */
  undo(): ChangeEvent | null {
    const entry = this.undoStack.pop();
    if (!entry) return null;
    const { doc } = applyOps(this.doc, entry.inverse);
    this.redoStack.push(entry);
    return this.commit(this.touch(doc), entry.inverse, `Undo ${entry.label}`, entry.source, 'undo');
  }

  /** Re-apply the last undone step; returns null when there is nothing to redo. Any new `apply` clears redo. */
  redo(): ChangeEvent | null {
    const entry = this.redoStack.pop();
    if (!entry) return null;
    const { doc } = applyOps(this.doc, entry.ops);
    this.undoStack.push(entry);
    return this.commit(this.touch(doc), entry.ops, `Redo ${entry.label}`, entry.source, 'redo');
  }

  /** Replace the whole document (load / resync). Clears history. */
  replace(project: Project, revision?: number): ChangeEvent {
    this.undoStack = [];
    this.redoStack = [];
    this.doc = project;
    this.rev = revision ?? this.rev + 1;
    const event: ChangeEvent = { revision: this.rev, ops: [], label: 'Replace project', source: 'system', kind: 'replace' };
    for (const l of this.listeners) l(event, this.doc);
    return event;
  }

  /**
   * Mirror-side: apply ops that the authoritative store already validated (no validation, no history).
   * Returns false without changing anything when `event.revision` is not exactly the next revision — the caller must resync.
   */
  applyRemote(event: ChangeEvent): boolean {
    if (event.revision !== this.rev + 1) return false; // caller must resync
    const { doc } = applyOps(this.doc, event.ops);
    this.doc = doc;
    this.rev = event.revision;
    for (const l of this.listeners) l(event, this.doc);
    return true;
  }

  private touch(doc: Project): Project {
    return { ...doc, modifiedAt: new Date().toISOString() };
  }

  private finalize(doc: Project, validate: boolean): Project {
    const touched = this.touch(doc);
    if (!validate) return touched;
    const parsed = Project.safeParse(touched);
    if (!parsed.success) {
      throw new ProjectValidationError(
        `Change rejected: the project would be invalid (${parsed.error.issues
          .slice(0, 3)
          .map((i) => `${i.path.join('.')}: ${i.message}`)
          .join('; ')})`,
        parsed.error.issues,
      );
    }
    // Keep structural sharing: validation must not replace the document with a deep clone.
    return touched;
  }

  private commit(doc: Project, ops: Op[], label: string, source: ChangeSource, kind: ChangeEvent['kind']): ChangeEvent {
    this.doc = doc;
    this.rev += 1;
    const event: ChangeEvent = { revision: this.rev, ops, label, source, kind };
    for (const l of this.listeners) l(event, this.doc);
    return event;
  }
}

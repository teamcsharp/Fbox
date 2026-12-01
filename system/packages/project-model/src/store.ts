/**
 * ProjectStore — the single authoritative, versioned project state.
 *
 * The main process owns one store per open project. Manual edits (renderer), agent tools, the compiler,
 * the emulator and the budget engine all read this state and change it only through `apply()`.
 * The renderer keeps a mirror store and applies the same ops optimistically.
 */
import { applyOps, type Op } from './ops';
import { Project } from './schema';

export type ChangeSource = 'user' | 'agent' | 'import' | 'system';

export interface Command {
  /** Human-readable label shown in the undo history and agent change log. */
  label: string;
  ops: Op[];
  /** Consecutive commands with the same key (e.g. one drag gesture) merge into one undo step. */
  coalesceKey?: string;
}

export interface HistoryEntry {
  label: string;
  ops: Op[];
  inverse: Op[];
  source: ChangeSource;
  at: string;
  coalesceKey?: string;
}

export interface ChangeEvent {
  revision: number;
  /** Ops that were applied to reach `revision` from `revision - 1`. */
  ops: Op[];
  label: string;
  source: ChangeSource;
  kind: 'apply' | 'undo' | 'redo' | 'replace';
}

export type ChangeListener = (event: ChangeEvent, project: Project) => void;

export interface ApplyOptions {
  source?: ChangeSource;
  /** Validate the resulting document against the schema (default true; the renderer mirror may skip). */
  validate?: boolean;
}

export class ProjectValidationError extends Error {
  constructor(message: string, readonly issues: unknown) {
    super(message);
    this.name = 'ProjectValidationError';
  }
}

export class ProjectStore {
  private doc: Project;
  private rev = 0;
  private undoStack: HistoryEntry[] = [];
  private redoStack: HistoryEntry[] = [];
  private listeners = new Set<ChangeListener>();
  private savedRevision = 0;
  readonly historyLimit: number;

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
  get dirty(): boolean {
    return this.rev !== this.savedRevision;
  }
  markSaved(): void {
    this.savedRevision = this.rev;
  }
  history(): readonly HistoryEntry[] {
    return this.undoStack;
  }

  subscribe(listener: ChangeListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Apply a command. Throws (and changes nothing) if an op is invalid or the result fails validation. */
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

  undo(): ChangeEvent | null {
    const entry = this.undoStack.pop();
    if (!entry) return null;
    const { doc } = applyOps(this.doc, entry.inverse);
    this.redoStack.push(entry);
    return this.commit(this.touch(doc), entry.inverse, `Undo ${entry.label}`, entry.source, 'undo');
  }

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

  /** Mirror-side: apply ops that the authoritative store already validated. */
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

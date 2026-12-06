/**
 * fBox UI primitives. Thin React wrappers over the shared `fm-*` class vocabulary (styles are defined
 * once in the desktop shell's design-system stylesheet). Feature packages may use these components or
 * put the same classes on plain elements; both render identically.
 */
import {
  useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore,
  type ButtonHTMLAttributes, type CSSProperties, type InputHTMLAttributes, type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type SelectHTMLAttributes,
} from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, ChevronRight, X } from 'lucide-react';

/** Join class names, skipping falsy parts: `cx('fm-btn', active && 'is-active')`. */
export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(' ');
}

// ---------------------------------------------------------------------------------------------
// Buttons
// ---------------------------------------------------------------------------------------------

/** Props of {@link Button}: every native button attribute plus kit styling. Pass `title` to describe what the button does. */
export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** `primary` = the dialog's main action, `danger` = destructive, `ghost` = toolbar style. */
  variant?: 'default' | 'primary' | 'danger' | 'ghost';
  /** Leading icon (rendered before the children). */
  icon?: ReactNode;
  /** Pressed / toggled-on state. */
  active?: boolean;
}
/**
 * Text button in the kit style. Defaults to `type="button"` (never submits a form by accident); `active`
 * sets `aria-pressed` for toggle buttons. `title` becomes the native tooltip.
 */
export function Button({ variant = 'default', icon, active, className, children, type, title, ...rest }: ButtonProps) {
  return (
    <button
      type={type ?? 'button'}
      className={cx('fm-btn', variant !== 'default' && `fm-btn-${variant}`, active && 'is-active', className)}
      aria-pressed={active === undefined ? undefined : active}
      title={title}
      {...rest}
    >
      {icon}
      {children}
    </button>
  );
}

/**
 * A label type that rejects the empty string literal at compile time (`label=""` does not type-check).
 * Computed strings (`string`) are accepted; keep them non-empty.
 */
export type NonEmptyLabel<L extends string> = L extends '' ? never : L;

/**
 * Props of {@link IconButton}. `label` is REQUIRED and non-empty: an icon-only button has no visible text,
 * so the label is its only accessible name and its tooltip. Include the shortcut when the action has one,
 * e.g. `` label={`Undo (${formatKeys('Mod+Z')})`} ``.
 */
export interface IconButtonProps<L extends string = string> extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** Accessible name (`aria-label`); also the native tooltip unless `title` gives a longer one. */
  label: NonEmptyLabel<L>;
  /** Optional longer tooltip; defaults to `label`. */
  title?: string;
  /** Default `ghost` (toolbar style). */
  variant?: 'default' | 'primary' | 'danger' | 'ghost';
  /** Pressed / toggled-on state (`aria-pressed`). */
  active?: boolean;
}
/** Square icon-only button. Renders `aria-label={label}` and `title={title ?? label}`; defaults to `type="button"`. */
export function IconButton<L extends string>({ label, variant = 'ghost', active, className, children, type, title, ...rest }: IconButtonProps<L>) {
  return (
    <button
      type={type ?? 'button'}
      className={cx('fm-btn', 'fm-btn-icon', variant !== 'default' && `fm-btn-${variant}`, active && 'is-active', className)}
      aria-label={label}
      title={title ?? label}
      aria-pressed={active === undefined ? undefined : active}
      {...rest}
    >
      {children}
    </button>
  );
}

// ---------------------------------------------------------------------------------------------
// Form controls
// ---------------------------------------------------------------------------------------------

/** Props of {@link Field}. */
export interface FieldProps {
  label: ReactNode;
  /** The control(s); clicking the label focuses the first labelable one. */
  children: ReactNode;
  /** Small helper text after the control. */
  hint?: ReactNode;
  /** Stack the label above the control instead of the default label | control row. */
  stacked?: boolean;
  className?: string;
  /** Tooltip for the whole row: explain what the setting does, its unit and range. */
  title?: string;
}
/** Labelled form row (`<label>` wrapping the control, so the label names the control for screen readers). */
export function Field({ label, children, hint, stacked, className, title }: FieldProps) {
  return (
    <label className={cx('fm-field', stacked && 'fm-field-stacked', className)} title={title}>
      <span className="fm-label">{label}</span>
      <span className="fm-field-control">
        {children}
        {hint ? <span className="fm-field-hint">{hint}</span> : null}
      </span>
    </label>
  );
}

/** Props of {@link TextInput}: native input attributes (including `title`, `aria-label`) minus value/onChange. */
export interface TextInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> {
  /** Committed value; the field shows a local draft while the operator types. */
  value: string;
  /** Fires on every keystroke. */
  onChange?: (value: string) => void;
  /** Fires on Enter / blur when the text differs from `value` (use this for undoable edits). */
  onCommit?: (value: string) => void;
}
/**
 * Text field that keeps the draft locally while typing, so the surrounding panel does not re-render per key.
 * Enter (or blur) commits via `onCommit` when the text changed; Escape reverts the draft and blurs (the
 * Escape does not propagate, so it never closes an enclosing dialog).
 */
export function TextInput({ value, onChange, onCommit, className, onKeyDown, onBlur, title, ...rest }: TextInputProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft !== null && draft !== value) onCommit?.(draft);
    setDraft(null);
  };
  return (
    <input
      type="text"
      spellCheck={false}
      className={cx('fm-input', className)}
      title={title}
      value={draft ?? value}
      onChange={(e) => { setDraft(e.target.value); onChange?.(e.target.value); }}
      onBlur={(e) => { commit(); onBlur?.(e); }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') { commit(); (e.target as HTMLInputElement).blur(); }
        else if (e.key === 'Escape') { setDraft(null); e.stopPropagation(); (e.target as HTMLInputElement).blur(); }
        onKeyDown?.(e);
      }}
      {...rest}
    />
  );
}

/** Props of {@link NumberInput}. Values are clamped to [`min`, `max`] and rounded to `precision` decimals. */
export interface NumberInputProps {
  value: number;
  /** `scrubbing` is true for intermediate values of a drag; `final` marks a committed value. */
  onChange: (value: number, info: { scrubbing: boolean; final: boolean }) => void;
  min?: number;
  max?: number;
  step?: number;
  /** Decimal places shown and kept. Default: derived from `step`. */
  precision?: number;
  /** Unit suffix shown after the number (display only, e.g. "ms", "Hz", "dB"). */
  unit?: string;
  disabled?: boolean;
  className?: string;
  id?: string;
  /** Tooltip; defaults to a hint about dragging / arrow keys. */
  title?: string;
  'aria-label'?: string;
  /** Start / end of one drag gesture (set a coalesce key so the drag is one undo step). */
  onScrubStart?: () => void;
  onScrubEnd?: () => void;
  /** Horizontal pixels per step while scrubbing. Default 4. */
  scrubPixels?: number;
}
function decimalsOf(step: number): number {
  const s = String(step);
  const i = s.indexOf('.');
  return i < 0 ? 0 : Math.min(6, s.length - i - 1);
}
/**
 * Numeric field with drag-to-scrub: drag horizontally to change the value (Shift = fine, Ctrl = coarse),
 * click to type, Arrow Up/Down to step, Enter to commit, Escape to revert.
 */
export function NumberInput(props: NumberInputProps) {
  const { value, onChange, min = -Infinity, max = Infinity, step = 1, unit, disabled, className, id, title, scrubPixels = 4 } = props;
  const precision = props.precision ?? decimalsOf(step);
  const [draft, setDraft] = useState<string | null>(null);
  const [scrubbing, setScrubbing] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const drag = useRef<{ x: number; start: number; active: boolean; last: number } | null>(null);
  const clamp = (v: number) => Number(Math.min(max, Math.max(min, v)).toFixed(precision));
  const shown = draft ?? (Number.isFinite(value) ? String(Number(value.toFixed(precision))) : '');

  const commitDraft = () => {
    if (draft === null) return;
    const parsed = Number.parseFloat(draft.replace(',', '.'));
    setDraft(null);
    if (!Number.isFinite(parsed)) return;
    const v = clamp(parsed);
    if (v !== value) onChange(v, { scrubbing: false, final: true });
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLInputElement>) => {
    if (disabled || e.button !== 0 || document.activeElement === inputRef.current) return;
    drag.current = { x: e.clientX, start: value, active: false, last: value };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLInputElement>) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x;
    if (!d.active) {
      if (Math.abs(dx) < 3) return;
      d.active = true;
      setScrubbing(true);
      props.onScrubStart?.();
    }
    const scale = e.shiftKey ? 0.1 : e.ctrlKey || e.metaKey ? 10 : 1;
    const v = clamp(d.start + Math.round(dx / scrubPixels) * step * scale);
    if (v !== d.last) { d.last = v; onChange(v, { scrubbing: true, final: false }); }
  };
  const onPointerUp = (e: ReactPointerEvent<HTMLInputElement>) => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    if (d.active) {
      setScrubbing(false);
      onChange(d.last, { scrubbing: false, final: true });
      props.onScrubEnd?.();
    } else {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  };

  return (
    <span className={cx('fm-number', scrubbing && 'is-scrubbing', disabled && 'is-disabled', className)} title={title}>
      <input
        ref={inputRef}
        id={id}
        className="fm-input fm-number-input"
        type="text"
        inputMode="decimal"
        spellCheck={false}
        disabled={disabled}
        aria-label={props['aria-label']}
        title={title ?? 'Drag sideways or press ↑/↓ to change (Shift = fine, Ctrl = coarse); click to type'}
        value={shown}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commitDraft}
        onMouseDown={(e) => { if (document.activeElement !== inputRef.current) e.preventDefault(); }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onKeyDown={(e) => {
          if (e.key === 'Enter') { commitDraft(); inputRef.current?.select(); }
          else if (e.key === 'Escape') { setDraft(null); e.stopPropagation(); inputRef.current?.blur(); }
          else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault();
            const base = draft !== null && Number.isFinite(Number.parseFloat(draft)) ? Number.parseFloat(draft) : value;
            const scale = e.shiftKey ? 0.1 : e.ctrlKey || e.metaKey ? 10 : 1;
            const v = clamp(base + (e.key === 'ArrowUp' ? 1 : -1) * step * scale);
            setDraft(null);
            if (v !== value) onChange(v, { scrubbing: false, final: true });
          }
        }}
      />
      {unit ? <span className="fm-number-unit">{unit}</span> : null}
    </span>
  );
}

/** One entry of a {@link Select}. */
export interface SelectOption<T extends string = string> { value: T; label: string; disabled?: boolean; group?: string }
/** Props of {@link Select}: native select attributes (pass `title` / `aria-label`) plus typed options. */
export interface SelectProps<T extends string = string> extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'value' | 'onChange'> {
  value: T;
  /** Options; a bare string is both value and label. */
  options: readonly (SelectOption<T> | T)[];
  /** Called with the chosen option's value (typed as `T`). */
  onChange: (value: T) => void;
}
/** Native drop-down with typed values and optional labeled option groups. Group headings cannot be selected; tooltips describe the action. */
export function Select<T extends string = string>({ value, options, onChange, className, title, ...rest }: SelectProps<T>) {
  const blocks:Array<{group?:string;items:SelectOption<T>[]}> = [];
  for(const option of options){const item=typeof option==='string'?{value:option,label:option}:option;let block=blocks.at(-1);if(!block||block.group!==item.group){block={group:item.group,items:[]};blocks.push(block);}block.items.push(item);}
  return (
    <select className={cx('fm-select', className)} title={title} value={value} onChange={(e) => onChange(e.target.value as T)} {...rest}>
      {blocks.map((block,index)=>{const entries=block.items.map(opt=><option key={opt.value} value={opt.value} disabled={opt.disabled}>{opt.label}</option>);return block.group?<optgroup key={index} label={block.group}>{entries}</optgroup>:entries;})}
    </select>
  );
}

/** Props of {@link Checkbox}: native input attributes (minus type/checked/onChange) plus an optional label. */
export interface CheckboxProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'checked' | 'type'> {
  checked: boolean;
  onChange: (checked: boolean) => void;
  /** Visible text after the box (clicking it toggles the box). */
  label?: ReactNode;
}
/** Labelled checkbox. Tooltip: `title`, or the label text when the label is a plain string. */
export function Checkbox({ checked, onChange, label, className, title, ...rest }: CheckboxProps) {
  const tip = title ?? (typeof label === 'string' ? label : undefined);
  return (
    <label className={cx('fm-checkbox', className)} title={tip}>
      <input type="checkbox" title={tip} checked={checked} onChange={(e) => onChange(e.target.checked)} {...rest} />
      {label !== undefined ? <span>{label}</span> : null}
    </label>
  );
}

/** Props of {@link Slider}: native range-input attributes (`min`, `max`, `step`, `title`, `aria-label` …). */
export interface SliderProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'value' | 'type'> {
  value: number;
  /** Fires continuously while dragging, with the numeric value. */
  onChange: (value: number) => void;
}
/** Native range slider in the kit style. Tooltip: `title`, else `aria-label: value`, else the current value. */
export function Slider({ value, onChange, className, title, ...rest }: SliderProps) {
  const tip = title ?? (rest['aria-label'] ? `${rest['aria-label']}: ${value}` : String(value));
  return <input type="range" className={cx('fm-slider', className)} title={tip} value={value} onChange={(e) => onChange(Number(e.target.value))} {...rest} />;
}

// ---------------------------------------------------------------------------------------------
// Tabs, sections, badges, progress, empty state
// ---------------------------------------------------------------------------------------------

/** One tab of {@link Tabs}. `title` is its tooltip (defaults to the label when that is plain text). */
export interface TabItem<T extends string = string> { id: T; label: ReactNode; icon?: ReactNode; badge?: ReactNode; disabled?: boolean; title?: string }
/** Props of {@link Tabs}. The component is controlled: it renders `active` and reports clicks via `onChange`. */
export interface TabsProps<T extends string = string> {
  tabs: readonly TabItem<T>[];
  active: T;
  onChange: (id: T) => void;
  className?: string;
  /** Names the tab list for screen readers. */
  'aria-label'?: string;
}
/** Horizontal tab strip with stable tab IDs and accessible selection. Renders only headers; desktop wheel navigation scrolls overflowing headers without changing selection. */
export function Tabs<T extends string = string>({ tabs, active, onChange, className, ...rest }: TabsProps<T>) {
  return (
    <div className={cx('fm-tabs', className)} role="tablist" aria-label={rest['aria-label']} title="Scroll the mouse wheel to browse overflowing tabs; click a tab to open it">
      {tabs.map((t) => (
        <button
          key={t.id}
          type="button"
          role="tab"
          aria-selected={t.id === active}
          disabled={t.disabled}
          title={t.title ?? (typeof t.label === 'string' ? t.label : undefined)}
          data-tab={t.id}
          className={cx('fm-tab', t.id === active && 'is-active')}
          onClick={() => onChange(t.id)}
        >
          {t.icon}
          <span>{t.label}</span>
          {t.badge}
        </button>
      ))}
    </div>
  );
}

/** Props of {@link Section}. */
export interface SectionProps {
  title: ReactNode;
  children: ReactNode;
  /** Controls rendered at the right edge of the title row. */
  actions?: ReactNode;
  /** Initial open state (uncontrolled afterwards). Default true. */
  defaultOpen?: boolean;
  /** Default true; false renders a static title without the toggle. */
  collapsible?: boolean;
  className?: string;
  /** Tooltip of the collapse toggle. Default "Collapse <title>" / "Expand <title>". */
  toggleTitle?: string;
}
/**
 * Titled, collapsible group inside a panel or inspector. The body is unmounted (not just hidden) while
 * collapsed. The toggle button carries `aria-expanded` and a "Collapse / Expand <title>" tooltip.
 */
export function Section({ title, children, actions, defaultOpen = true, collapsible = true, className, toggleTitle }: SectionProps) {
  const [open, setOpen] = useState(defaultOpen);
  const name = typeof title === 'string' || typeof title === 'number' ? String(title) : 'section';
  return (
    <section className={cx('fm-section', !open && 'is-collapsed', className)}>
      <div className="fm-section-title">
        {collapsible ? (
          <button type="button" className="fm-section-toggle" aria-expanded={open} title={toggleTitle ?? `${open ? 'Collapse' : 'Expand'} ${name}`} onClick={() => setOpen((o) => !o)}>
            {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
            <span>{title}</span>
          </button>
        ) : <span className="fm-section-toggle">{title}</span>}
        {actions ? <span className="fm-section-actions">{actions}</span> : null}
      </div>
      {open ? <div className="fm-section-body">{children}</div> : null}
    </section>
  );
}

/** Colour role of a {@link Badge}: ok = green, warn = amber, danger = red, accent = theme accent. */
export type BadgeTone = 'default' | 'ok' | 'warn' | 'danger' | 'muted' | 'accent';
/** Small inline pill for a status or count. Not interactive; give it a `title` when the text is abbreviated. */
export function Badge({ tone = 'default', children, title, className }: { tone?: BadgeTone; children: ReactNode; title?: string; className?: string }) {
  return <span className={cx('fm-badge', tone !== 'default' && `fm-badge-${tone}`, className)} title={title}>{children}</span>;
}

/** Evidence level of a fact. Accepts the project-model `Confidence` values and the short forms. */
export type ConfidenceLevel = 'verified' | 'verified-source' | 'measured' | 'observed' | 'decompiled' | 'inferred' | 'unknown';
const CONFIDENCE: Record<ConfidenceLevel, { tone: BadgeTone; label: string; meaning: string }> = {
  verified: { tone: 'ok', label: 'verified', meaning: 'Verified against source or documentation' },
  'verified-source': { tone: 'ok', label: 'verified', meaning: 'Verified against source code' },
  measured: { tone: 'ok', label: 'measured', meaning: 'Measured on a real device or build' },
  observed: { tone: 'accent', label: 'observed', meaning: 'Observed behaviour, not confirmed in source' },
  decompiled: { tone: 'accent', label: 'decompiled', meaning: 'Read from decompiled firmware' },
  inferred: { tone: 'warn', label: 'inferred', meaning: 'Inferred — not directly established' },
  unknown: { tone: 'danger', label: 'unknown', meaning: 'Unknown — no evidence' },
};
/** Shows how strongly a value is established. Never render inferred / unknown data without one of these. */
export function ConfidenceBadge({ level, evidence, compact }: { level: ConfidenceLevel | null | undefined; evidence?: string; compact?: boolean }) {
  const c = CONFIDENCE[level ?? 'unknown'] ?? CONFIDENCE.unknown;
  return (
    <span className={cx('fm-badge', `fm-badge-${c.tone}`, 'fm-confidence', compact && 'fm-confidence-compact')} data-confidence={level ?? 'unknown'} title={evidence ? `${c.meaning}\n${evidence}` : c.meaning}>
      {compact ? c.label.slice(0, 1).toUpperCase() : c.label}
    </span>
  );
}

/**
 * Progress bar (`role="progressbar"`, aria-valuenow in percent). `value` is a fraction 0..1, clamped;
 * null / undefined / NaN shows an indeterminate animation.
 */
export function ProgressBar({ value, label, tone, className }: { /** 0..1, or null/undefined for indeterminate */ value?: number | null; label?: ReactNode; tone?: 'accent' | 'ok' | 'warn' | 'danger'; className?: string }) {
  const indeterminate = value === null || value === undefined || !Number.isFinite(value);
  const pct = indeterminate ? 0 : Math.round(Math.min(1, Math.max(0, value!)) * 100);
  return (
    <div
      className={cx('fm-progress', indeterminate && 'is-indeterminate', tone && `fm-progress-${tone}`, className)}
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={indeterminate ? undefined : pct}
    >
      <div className="fm-progress-bar" style={indeterminate ? undefined : { width: `${pct}%` }} />
      {label !== undefined ? <span className="fm-progress-label">{label}</span> : null}
    </div>
  );
}

/** Placeholder for a panel with nothing to show: icon, title, explanatory text and next-step actions. */
export function EmptyState({ icon, title, children, actions, className }: { icon?: ReactNode; title: ReactNode; children?: ReactNode; actions?: ReactNode; className?: string }) {
  return (
    <div className={cx('fm-empty', className)}>
      {icon ? <div className="fm-empty-icon">{icon}</div> : null}
      <div className="fm-empty-title">{title}</div>
      {children ? <div className="fm-empty-text">{children}</div> : null}
      {actions ? <div className="fm-empty-actions">{actions}</div> : null}
    </div>
  );
}

/** Keyboard-key chip for shortcut hints; pass text from `formatKeys()` so it matches the platform. */
export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="fm-kbd">{children}</kbd>;
}

// ---------------------------------------------------------------------------------------------
// Tree
// ---------------------------------------------------------------------------------------------

/** One row of a {@link Tree}. `id` must be unique across the whole tree (it is the selection / DOM key). */
export interface TreeNode {
  /** Unique id; rendered as `data-node-id`. */
  id: string;
  label: string;
  icon?: ReactNode;
  children?: TreeNode[];
  badge?: ReactNode;
  /** Hover actions at the right edge of the row. */
  actions?: ReactNode;
  /** false for group headers: clicking toggles instead of selecting. Default true. */
  selectable?: boolean;
  /** Can be renamed inline / dragged to reorder among its siblings. */
  draggable?: boolean;
  /** Dimmed styling (e.g. disabled / unused entries). */
  muted?: boolean;
  /** Row tooltip. */
  title?: string;
}
/** Props of {@link Tree}. Selection, rename and reorder are controlled by the caller; collapse state is internal. */
export interface TreeProps {
  nodes: TreeNode[];
  selectedId?: string | null;
  onSelect?: (id: string, node: TreeNode) => void;
  /** Double-click or Enter. */
  onActivate?: (id: string, node: TreeNode) => void;
  onContextMenu?: (event: ReactMouseEvent, id: string, node: TreeNode) => void;
  /** Row currently being renamed inline. */
  editingId?: string | null;
  onRename?: (id: string, label: string) => void;
  onRenameCancel?: () => void;
  /** Drag-and-drop reorder among siblings. */
  onMove?: (dragId: string, targetId: string, where: 'before' | 'after') => void;
  /** Extra key handling (runs before the built-in arrow-key navigation; call preventDefault to consume). */
  onKeyDown?: (event: ReactKeyboardEvent<HTMLDivElement>) => void;
  /** Ids of nodes that start collapsed (read once on mount). */
  defaultCollapsed?: readonly string[];
  /** Collapse newly discovered branches at/under this depth, preserving later user toggles during asynchronous population. */
  collapseNewBranchesAtDepth?: number;
  className?: string;
  'aria-label'?: string;
}
interface FlatRow { node: TreeNode; depth: number; parent: string | null; hasChildren: boolean }

/**
 * Keyboard-navigable tree (`role="tree"`). Keys: ↑/↓ move the selection, ←/→ collapse/expand, Enter
 * activates; click selects (group rows toggle), double-click activates, right-click selects then opens
 * `onContextMenu`. Rows with `draggable` can be dropped before/after a sibling of the same parent only.
 */
export function Tree(props: TreeProps) {
  const { nodes, selectedId, onSelect, onActivate, onContextMenu, editingId, onRename, onRenameCancel, onMove } = props;
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set(props.defaultCollapsed ?? []));
  const seenBranches=useRef(new Set<string>());
  useLayoutEffect(()=>{
    if(props.collapseNewBranchesAtDepth===undefined)return;
    const added:string[]=[];
    /** Visit each branch once so later project updates preserve the user's expansion choices. */
    const visit=(items:TreeNode[],depth:number)=>{for(const item of items){if(item.children){if(!seenBranches.current.has(item.id)){seenBranches.current.add(item.id);if(depth>=props.collapseNewBranchesAtDepth!)added.push(item.id);}visit(item.children,depth+1);}}};
    visit(nodes,0);if(added.length)setCollapsed(previous=>new Set([...previous,...added]));
  },[nodes,props.collapseNewBranchesAtDepth]);
  const [drop, setDrop] = useState<{ id: string; where: 'before' | 'after' } | null>(null);
  const dragId = useRef<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  const rows = useMemo(() => {
    const out: FlatRow[] = [];
    const walk = (list: TreeNode[], depth: number, parent: string | null) => {
      for (const node of list) {
        const hasChildren = !!node.children;
        out.push({ node, depth, parent, hasChildren });
        if (node.children && !collapsed.has(node.id)) walk(node.children, depth + 1, node.id);
      }
    };
    walk(nodes, 0, null);
    return out;
  }, [nodes, collapsed]);

  const toggle = useCallback((id: string) => {
    setCollapsed((c) => { const n = new Set(c); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  }, []);

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).tagName === 'INPUT') return;
    props.onKeyDown?.(e);
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
    const selectable = rows.filter((r) => r.node.selectable !== false);
    const idx = selectable.findIndex((r) => r.node.id === selectedId);
    const current = rows.find((r) => r.node.id === selectedId);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const next = selectable[idx < 0 ? 0 : Math.min(selectable.length - 1, Math.max(0, idx + (e.key === 'ArrowDown' ? 1 : -1)))];
      if (next) {
        onSelect?.(next.node.id, next.node);
        rootRef.current?.querySelector(`[data-node-id="${CSS.escape(next.node.id)}"]`)?.scrollIntoView({ block: 'nearest' });
      }
    } else if (e.key === 'ArrowLeft' && current?.hasChildren && !collapsed.has(current.node.id)) {
      e.preventDefault(); toggle(current.node.id);
    } else if (e.key === 'ArrowRight' && current?.hasChildren && collapsed.has(current.node.id)) {
      e.preventDefault(); toggle(current.node.id);
    } else if (e.key === 'Enter' && current) {
      e.preventDefault(); onActivate?.(current.node.id, current.node);
    }
  };

  return (
    <div ref={rootRef} className={cx('fm-tree', props.className)} role="tree" tabIndex={0} aria-label={props['aria-label']} onKeyDown={onKeyDown}>
      {rows.map(({ node, depth, parent, hasChildren }) => {
        const isSelected = node.id === selectedId;
        const isEditing = node.id === editingId;
        const canDrag = !!onMove && !!node.draggable && !isEditing;
        return (
          <div
            key={node.id}
            role="treeitem"
            aria-selected={isSelected}
            aria-expanded={hasChildren ? !collapsed.has(node.id) : undefined}
            data-node-id={node.id}
            title={node.title}
            className={cx(
              'fm-tree-row', 'fm-list-item', isSelected && 'is-selected', node.selectable === false && 'is-group', node.muted && 'is-muted',
              drop?.id === node.id && `is-drop-${drop.where}`,
            )}
            style={{ paddingLeft: 4 + depth * 14 }}
            draggable={canDrag}
            onDragStart={canDrag ? (e) => { dragId.current = node.id; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', node.label); } : undefined}
            onDragEnd={() => { dragId.current = null; setDrop(null); }}
            onDragOver={onMove ? (e) => {
              const from = dragId.current;
              if (!from || from === node.id || !node.draggable) return;
              const fromRow = rows.find((r) => r.node.id === from);
              if (!fromRow || fromRow.parent !== parent) return;
              e.preventDefault();
              const rect = e.currentTarget.getBoundingClientRect();
              const where = e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
              if (drop?.id !== node.id || drop.where !== where) setDrop({ id: node.id, where });
            } : undefined}
            onDrop={onMove ? (e) => {
              e.preventDefault();
              const from = dragId.current;
              if (from && drop && drop.id === node.id) onMove(from, node.id, drop.where);
              dragId.current = null; setDrop(null);
            } : undefined}
            onClick={() => {
              rootRef.current?.focus({ preventScroll: true });
              if (node.selectable === false) { if (hasChildren) toggle(node.id); }
              else onSelect?.(node.id, node);
            }}
            onDoubleClick={() => { if (node.selectable !== false) onActivate?.(node.id, node); }}
            onContextMenu={onContextMenu ? (e) => {
              e.preventDefault();
              rootRef.current?.focus({ preventScroll: true });
              if (node.selectable !== false) onSelect?.(node.id, node);
              onContextMenu(e, node.id, node);
            } : undefined}
          >
            <span
              className="fm-tree-twisty"
              title={hasChildren ? `${collapsed.has(node.id) ? 'Expand' : 'Collapse'} ${node.label} (→ / ←)` : undefined}
              onClick={hasChildren ? (e) => { e.stopPropagation(); toggle(node.id); } : undefined}
            >
              {hasChildren ? (collapsed.has(node.id) ? <ChevronRight size={12} /> : <ChevronDown size={12} />) : null}
            </span>
            {node.icon ? <span className="fm-tree-icon">{node.icon}</span> : null}
            {isEditing
              ? <TreeRenameInput initial={node.label} onCommit={(v) => onRename?.(node.id, v)} onCancel={() => onRenameCancel?.()} />
              : <span className="fm-tree-label">{node.label}</span>}
            {node.badge ? <span className="fm-tree-badge">{node.badge}</span> : null}
            {node.actions ? <span className="fm-tree-actions" onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>{node.actions}</span> : null}
          </div>
        );
      })}
    </div>
  );
}

function TreeRenameInput({ initial, onCommit, onCancel }: { initial: string; onCommit: (v: string) => void; onCancel: () => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => { ref.current?.focus(); ref.current?.select(); }, []);
  const finish = (commit: boolean) => {
    if (done.current) return;
    done.current = true;
    const v = ref.current?.value.trim() ?? '';
    if (commit && v && v !== initial) onCommit(v); else onCancel();
  };
  return (
    <input
      ref={ref}
      className="fm-input fm-tree-edit"
      defaultValue={initial}
      spellCheck={false}
      aria-label="Rename"
      title="New name: Enter or click away to apply, Escape to cancel"
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onBlur={() => finish(true)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') { e.preventDefault(); finish(true); }
        else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
      }}
    />
  );
}

// ---------------------------------------------------------------------------------------------
// Modal
// ---------------------------------------------------------------------------------------------

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Props of {@link Modal}. */
export interface ModalProps {
  /** Header text; when undefined no header (and no close button) is rendered. */
  title?: ReactNode;
  /** Optional controls between the title and Close; each control must provide accessible help. */
  headerActions?: ReactNode;
  children: ReactNode;
  /** Button row at the bottom (put the primary action last). */
  footer?: ReactNode;
  onClose?: () => void;
  /** CSS width / height (number = px). */
  width?: number | string;
  height?: number | string;
  /** Escape / backdrop click / the close button call onClose. Default true. */
  dismissable?: boolean;
  /** Set false to keep a click on the backdrop from closing a dismissable modal (decisions that must be explicit). */
  closeOnBackdrop?: boolean;
  /** Danger styling for destructive confirmations. */
  danger?: boolean;
  className?: string;
  /** Sets data-testid on the dialog element. */
  testId?: string;
  /** Pin to the top of the window (command palette style) instead of centering. */
  placement?: 'center' | 'top';
}
/**
 * Modal dialog portaled to `document.body`. Focus moves to the first `[data-autofocus]` element (else the
 * first focusable in the body) and returns to the previously focused element on unmount; Tab is trapped
 * inside. Key presses never reach the global shortcut listener. Escape / backdrop / close button call
 * `onClose` only when `dismissable` (backdrop also requires `closeOnBackdrop`).
 */
export function Modal({ title, headerActions, children, footer, onClose, width, height, dismissable = true, closeOnBackdrop = true, danger, className, testId, placement = 'center' }: ModalProps) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const el = ref.current;
    if (el && !el.contains(document.activeElement)) {
      const target = el.querySelector<HTMLElement>('[data-autofocus]') ?? el.querySelector<HTMLElement>('.fm-modal-body ' + FOCUSABLE.split(', ').join(', .fm-modal-body ')) ?? el;
      target.focus({ preventScroll: true });
    }
    return () => { if (previous && document.contains(previous)) previous.focus({ preventScroll: true }); };
  }, []);
  const style: CSSProperties = { width, height };
  return createPortal(
    <div
      className={cx('fm-modal-backdrop', placement === 'top' && 'fm-modal-top')}
      onMouseDown={(e) => { if (e.target === e.currentTarget && dismissable && closeOnBackdrop) onClose?.(); }}
    >
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        tabIndex={-1}
        data-testid={testId}
        className={cx('fm-modal', danger && 'fm-modal-danger', className)}
        style={style}
        onKeyDown={(e) => {
          // Keys pressed inside a modal never reach the global shortcut listener.
          e.stopPropagation();
          if (e.key === 'Escape' && dismissable) { e.preventDefault(); onClose?.(); return; }
          if (e.key === 'Tab') {
            const items = [...(ref.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])].filter((n) => n.offsetParent !== null);
            if (!items.length) { e.preventDefault(); return; }
            const first = items[0]!, last = items[items.length - 1]!;
            if (e.shiftKey && (document.activeElement === first || document.activeElement === ref.current)) { e.preventDefault(); last.focus(); }
            else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
          }
        }}
      >
        {title !== undefined ? (
          <div className="fm-modal-header">
            <div className="fm-modal-title">{title}</div>
            {headerActions}
            {dismissable && onClose ? (
              <button type="button" className="fm-btn fm-btn-icon fm-btn-ghost" aria-label="Close" title="Close (Esc)" onClick={onClose}><X size={14} /></button>
            ) : null}
          </div>
        ) : null}
        <div className="fm-modal-body fm-scroll">{children}</div>
        {footer ? <div className="fm-modal-footer">{footer}</div> : null}
      </div>
    </div>,
    document.body,
  );
}

// ---------------------------------------------------------------------------------------------
// Context menu
// ---------------------------------------------------------------------------------------------

/** One context-menu entry (or a separator when `separator` is set). */
export interface MenuItem {
  /** Rendered as `data-menu-id` (stable hook for tests). */
  id?: string;
  label?: string;
  /** Tooltip; defaults to the label plus its shortcut hint. Use it to explain consequences (e.g. "deletes 3 widgets"). */
  title?: string;
  icon?: ReactNode;
  /** Shortcut hint shown at the right (display only). */
  shortcut?: string;
  disabled?: boolean;
  danger?: boolean;
  checked?: boolean;
  /** Render a divider instead of an item. */
  separator?: boolean;
  /** Runs after the menu has closed. */
  onSelect?: () => void;
}
/** Props of {@link ContextMenu}; `x` / `y` are viewport (client) pixels. */
export interface ContextMenuProps {
  items: MenuItem[];
  x: number;
  y: number;
  /** Called on Escape, a pick, a pointer-down outside, window blur or resize. */
  onClose: () => void;
  minWidth?: number;
}
/**
 * Context menu portaled to `document.body`, kept inside the viewport. Keys: ↑/↓ move, Enter/Space pick,
 * Escape closes. Prefer {@link openContextMenu} over mounting this directly.
 */
export function ContextMenu({ items, x, y, onClose, minWidth }: ContextMenuProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x, y });
  const [active, setActive] = useState(-1);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setPos({ x: Math.max(4, Math.min(x, window.innerWidth - r.width - 4)), y: Math.max(4, Math.min(y, window.innerHeight - r.height - 4)) });
    el.focus({ preventScroll: true });
  }, [x, y, items]);
  useEffect(() => {
    const away = (e: Event) => { if (!ref.current?.contains(e.target as Node)) onClose(); };
    const close = () => onClose();
    window.addEventListener('pointerdown', away, true);
    window.addEventListener('blur', close);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('pointerdown', away, true);
      window.removeEventListener('blur', close);
      window.removeEventListener('resize', close);
    };
  }, [onClose]);
  const enabled = items.map((it, i) => (!it.separator && !it.disabled ? i : -1)).filter((i) => i >= 0);
  const choose = (it: MenuItem) => { if (it.disabled || it.separator) return; onClose(); it.onSelect?.(); };
  return createPortal(
    <div
      ref={ref}
      className="fm-menu"
      role="menu"
      tabIndex={-1}
      style={{ left: pos.x, top: pos.y, minWidth }}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape') { e.preventDefault(); onClose(); }
        else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          if (!enabled.length) return;
          const at = enabled.indexOf(active);
          setActive(enabled[(at + (e.key === 'ArrowDown' ? 1 : -1) + enabled.length) % enabled.length]!);
        } else if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          const it = items[active];
          if (it) choose(it);
        }
      }}
    >
      {items.map((it, i) => it.separator ? <div key={`sep-${i}`} className="fm-menu-sep" role="separator" /> : (
        <button
          key={it.id ?? `${it.label}-${i}`}
          type="button"
          role="menuitem"
          data-menu-id={it.id}
          title={it.title ?? (it.shortcut ? `${it.label ?? ''} (${it.shortcut})` : it.label)}
          disabled={it.disabled}
          className={cx('fm-menu-item', i === active && 'is-active', it.danger && 'is-danger')}
          onMouseEnter={() => setActive(i)}
          onClick={() => choose(it)}
        >
          <span className="fm-menu-icon">{it.checked ? <Check size={12} /> : it.icon}</span>
          <span className="fm-menu-label">{it.label}</span>
          {it.shortcut ? <span className="fm-menu-shortcut">{it.shortcut}</span> : null}
        </button>
      ))}
    </div>,
    document.body,
  );
}

// Imperative context menu: openContextMenu(event, items) from anywhere; the shell mounts <ContextMenuHost/>.
type OpenMenu = { items: MenuItem[]; x: number; y: number; minWidth?: number } | null;
let openMenu: OpenMenu = null;
const menuListeners = new Set<() => void>();
function setOpenMenu(next: OpenMenu): void {
  openMenu = next;
  for (const l of menuListeners) l();
}
/** Open a context menu at a mouse event or an explicit point. */
export function openContextMenu(at: { clientX: number; clientY: number; preventDefault?: () => void } | { x: number; y: number }, items: MenuItem[], opts: { minWidth?: number } = {}): void {
  if ('clientX' in at) { at.preventDefault?.(); setOpenMenu({ items, x: at.clientX, y: at.clientY, ...opts }); }
  else setOpenMenu({ items, x: at.x, y: at.y, ...opts });
}
/** Close the menu opened with {@link openContextMenu}, if any. */
export function closeContextMenu(): void {
  if (openMenu) setOpenMenu(null);
}
/** Renders the imperative context menu; mounted once by the shell. At most one menu is open at a time. */
export function ContextMenuHost() {
  const menu = useSyncExternalStore((cb) => { menuListeners.add(cb); return () => menuListeners.delete(cb); }, () => openMenu, () => openMenu);
  if (!menu) return null;
  return <ContextMenu items={menu.items} x={menu.x} y={menu.y} minWidth={menu.minWidth} onClose={closeContextMenu} />;
}

// ---------------------------------------------------------------------------------------------
// Toasts
// ---------------------------------------------------------------------------------------------

/** Severity of a toast; also sets its default lifetime (error 9 s, warn 6 s, others 3.5 s). */
export type ToastKind = 'info' | 'ok' | 'warn' | 'error';
/** A visible toast. `id` is the value returned by {@link toast}. */
export interface ToastItem { id: number; kind: ToastKind; message: string; detail?: string }
let toasts: ToastItem[] = [];
let toastSeq = 0;
const toastListeners = new Set<() => void>();
function setToasts(next: ToastItem[]): void {
  toasts = next;
  for (const l of toastListeners) l();
}
/** Remove a toast now (no-op when it already expired). */
export function dismissToast(id: number): void {
  setToasts(toasts.filter((t) => t.id !== id));
}
/**
 * Show a transient notification. Returns its id. At most 5 are visible (the oldest is dropped). Lifetime
 * `timeoutMs` (ms) defaults by kind (error 9000, warn 6000, else 3500); 0 or less keeps it until clicked.
 * Also `toast.ok / toast.warn / toast.error(message, detail?)`.
 */
export function toast(message: string, opts: { kind?: ToastKind; detail?: string; timeoutMs?: number } = {}): number {
  const id = ++toastSeq;
  const kind = opts.kind ?? 'info';
  setToasts([...toasts.slice(-4), { id, kind, message, detail: opts.detail }]);
  const timeout = opts.timeoutMs ?? (kind === 'error' ? 9000 : kind === 'warn' ? 6000 : 3500);
  if (timeout > 0) setTimeout(() => dismissToast(id), timeout);
  return id;
}
toast.ok = (message: string, detail?: string) => toast(message, { kind: 'ok', detail });
toast.warn = (message: string, detail?: string) => toast(message, { kind: 'warn', detail });
toast.error = (message: string, detail?: string) => toast(message, { kind: 'error', detail });

/** Renders the toast stack (an `aria-live="polite"` region); mounted once by the shell. Click a toast to dismiss it. */
export function ToastHost() {
  const items = useSyncExternalStore((cb) => { toastListeners.add(cb); return () => toastListeners.delete(cb); }, () => toasts, () => toasts);
  if (!items.length) return null;
  return createPortal(
    <div className="fm-toasts" role="status" aria-live="polite">
      {items.map((t) => (
        <div key={t.id} className={cx('fm-toast', `fm-toast-${t.kind}`)} data-toast={t.kind} title="Click to dismiss" onClick={() => dismissToast(t.id)}>
          <div className="fm-toast-message">{t.message}</div>
          {t.detail ? <div className="fm-toast-detail">{t.detail}</div> : null}
        </div>
      ))}
    </div>,
    document.body,
  );
}

// ---------------------------------------------------------------------------------------------
// Tooltip
// ---------------------------------------------------------------------------------------------

/**
 * Props of {@link Tooltip}. `delayMs` = hover/focus delay before showing (default 350 ms); `placement`
 * defaults to below the anchor and flips above when there is no room.
 */
export interface TooltipProps { content: ReactNode; children: ReactNode; delayMs?: number; placement?: 'top' | 'bottom' }
/** Rich tooltip (portal, never clipped by a panel). For plain text the native `title` attribute is cheaper. */
export function Tooltip({ content, children, delayMs = 350, placement = 'bottom' }: TooltipProps) {
  const anchor = useRef<HTMLSpanElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [pos, setPos] = useState<{ x: number; y: number; above: boolean } | null>(null);
  const hide = () => { if (timer.current) clearTimeout(timer.current); timer.current = null; setPos(null); };
  const show = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      const r = anchor.current?.getBoundingClientRect();
      if (!r) return;
      const above = placement === 'top' || r.bottom + 40 > window.innerHeight;
      setPos({ x: Math.min(window.innerWidth - 12, Math.max(12, r.left + r.width / 2)), y: above ? r.top - 6 : r.bottom + 6, above });
    }, delayMs);
  };
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  return (
    <span ref={anchor} className="fm-tooltip-anchor" onMouseEnter={show} onMouseLeave={hide} onFocus={show} onBlur={hide} onMouseDown={hide}>
      {children}
      {pos ? createPortal(
        <div className={cx('fm-tooltip', 'fm-tooltip-pop', pos.above && 'is-above')} role="tooltip" style={{ left: pos.x, top: pos.y }}>{content}</div>,
        document.body,
      ) : null}
    </span>
  );
}

// ---------------------------------------------------------------------------------------------
// SplitPane
// ---------------------------------------------------------------------------------------------

/** Props of {@link SplitPane}. Sizes are CSS pixels of the fixed pane. */
export interface SplitPaneProps {
  /** Exactly two children. */
  children: [ReactNode, ReactNode];
  /** "horizontal" = side by side (vertical divider). */
  direction?: 'horizontal' | 'vertical';
  /** Which pane has the fixed pixel size; the other one flexes. */
  fixed?: 'first' | 'second';
  /** Starting size when nothing is stored. Default 240. */
  initial?: number;
  /** Drag limits. Default 80 / 2000. */
  min?: number;
  max?: number;
  /** Persist the size in localStorage under this key. */
  storageKey?: string;
  className?: string;
}
/**
 * Two panes with a draggable divider. While dragging, the fixed pane's size is written to the DOM directly
 * (no React re-render per pointer move); the final size is committed on release and, with `storageKey`,
 * persisted to localStorage (storage failures are ignored).
 */
export function SplitPane({ children, direction = 'horizontal', fixed = 'first', initial = 240, min = 80, max = 2000, storageKey, className }: SplitPaneProps) {
  const [size, setSize] = useState(() => {
    if (storageKey) {
      try { const v = Number(localStorage.getItem(storageKey)); if (Number.isFinite(v) && v > 0) return v; } catch { /* ignore */ }
    }
    return initial;
  });
  const paneRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ at: number; size: number; current: number } | null>(null);
  const horizontal = direction === 'horizontal';
  const prop = horizontal ? 'width' : 'height';
  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    drag.current = { at: horizontal ? e.clientX : e.clientY, size, current: size };
    e.currentTarget.setPointerCapture(e.pointerId);
    e.preventDefault();
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    const delta = ((horizontal ? e.clientX : e.clientY) - d.at) * (fixed === 'first' ? 1 : -1);
    d.current = Math.min(max, Math.max(min, d.size + delta));
    // Write the style directly while dragging: no React re-render of either pane per pointer event.
    if (paneRef.current) paneRef.current.style[prop] = `${d.current}px`;
  };
  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    setSize(d.current);
    if (storageKey) { try { localStorage.setItem(storageKey, String(Math.round(d.current))); } catch { /* ignore */ } }
  };
  const fixedPane = <div ref={paneRef} className="fm-split-pane fm-split-fixed" style={{ [prop]: size }}>{children[fixed === 'first' ? 0 : 1]}</div>;
  const flexPane = <div className="fm-split-pane fm-split-flex">{children[fixed === 'first' ? 1 : 0]}</div>;
  const divider = (
    <div
      className="fm-split-divider"
      role="separator"
      aria-orientation={horizontal ? 'vertical' : 'horizontal'}
      title="Drag to resize"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
    />
  );
  return (
    <div className={cx('fm-split', horizontal ? 'fm-split-h' : 'fm-split-v', className)}>
      {fixed === 'first' ? <>{fixedPane}{divider}{flexPane}</> : <>{flexPane}{divider}{fixedPane}</>}
    </div>
  );
}

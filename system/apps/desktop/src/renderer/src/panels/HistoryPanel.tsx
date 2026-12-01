/**
 * History panel: the undo stack of the authoritative project store (project.historyState), with
 * undo / redo and "undo back to here". Manual and agent changes share this one history.
 */
import { useEffect, useRef, useState } from 'react';
import { Redo2, Undo2 } from 'lucide-react';
import { Badge, IconButton, cx, formatKeys, invokeTool, toast, useProjectMeta, usePanelVisible } from '@fm1box/editor/ui';
import { redoEdit, undoEdit } from '../shell/projectActions';

interface HistoryRow { label: string; source: string; at: string }
interface HistoryState { canUndo: boolean; canRedo: boolean; revision: number; recent: HistoryRow[] }
const LIMIT = 200;

function timeOf(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString();
}

/**
 * Panel `shell.history`: the last 200 undo steps (label, source badge for assistant/system changes, time),
 * refreshed 120 ms after changes while visible. Clicking a row undoes every later step one by one; the
 * toolbar has undo / redo.
 */
export function HistoryPanel() {
  const { revision, canUndo, canRedo, open } = useProjectMeta();
  const visible = usePanelVisible();
  const [rows, setRows] = useState<HistoryRow[]>([]);
  const [busy, setBusy] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) { setRows([]); return; }
    if (!visible) return; // refreshed when the tab is shown again
    let alive = true;
    // Coalesce bursts (a drag produces many revisions) into one read.
    const timer = setTimeout(() => {
      void invokeTool<HistoryState>('project.historyState', { limit: LIMIT }).then((r) => {
        if (alive && r.ok) setRows(r.data.recent);
      });
    }, 120);
    return () => { alive = false; clearTimeout(timer); };
  }, [revision, canUndo, canRedo, open, visible]);

  useEffect(() => {
    if (listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [rows.length]);

  /** Undo every step after row `index` (the stack is newest-last). */
  const undoTo = async (index: number) => {
    const steps = rows.length - 1 - index;
    if (steps <= 0 || busy) return;
    setBusy(true);
    try {
      for (let i = 0; i < steps; i++) {
        const r = await invokeTool<{ undone: boolean }>('project.undo', {});
        if (!r.ok) { toast.error('Undo failed', r.error.message); break; }
        if (!r.data.undone) break;
      }
    } finally { setBusy(false); }
  };

  return (
    <div className="fm-panel fm-history" data-testid="history-panel">
      <div className="fm-toolbar">
        <IconButton label="Undo" title={`Undo the last change (${formatKeys('Mod+Z')})`} disabled={!canUndo || busy} data-testid="history-undo" onClick={undoEdit}><Undo2 size={14} /></IconButton>
        <IconButton label="Redo" title={`Redo the last undone change (${formatKeys('Mod+Shift+Z')})`} disabled={!canRedo || busy} data-testid="history-redo" onClick={redoEdit}><Redo2 size={14} /></IconButton>
        <span className="fm-spacer" />
        <span className="fm-muted" data-testid="history-count">{rows.length >= LIMIT ? `last ${LIMIT} steps` : `${rows.length} step${rows.length === 1 ? '' : 's'}`}</span>
      </div>
      <div className="fm-panel-body" ref={listRef}>
        {rows.length === 0 ? (
          <div className="fm-empty">No undoable changes yet.</div>
        ) : (
          <div className="fm-list" role="list">
            {rows.map((row, i) => {
              const last = i === rows.length - 1;
              return (
                <button
                  key={`${i}:${row.at}`}
                  type="button"
                  role="listitem"
                  className={cx('fm-list-item', 'fm-history-row', last && 'is-selected')}
                  title={last ? 'Current state' : `Undo back to just after “${row.label}”`}
                  disabled={busy}
                  onClick={() => void undoTo(i)}
                >
                  <span className="fm-history-index">{i + 1}</span>
                  <span className="fm-ellipsis fm-grow">{row.label}</span>
                  {row.source !== 'user' ? <Badge tone={row.source === 'agent' ? 'accent' : 'muted'}>{row.source}</Badge> : null}
                  <span className="fm-history-time">{timeOf(row.at)}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

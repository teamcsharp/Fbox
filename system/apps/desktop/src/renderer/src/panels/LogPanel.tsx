/**
 * Log panel: main-process log lines, tool logs and renderer errors. Filter by level, scope and text;
 * copy the filtered lines; follows the tail unless the operator scrolls up.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ArrowDown, ClipboardCopy, Eraser } from 'lucide-react';
import { Button, IconButton, Select, cx, toast, usePanelVisible } from '@fm1box/editor/ui';
import { clearLog, formatLogLine, getLog, safeJson, subscribeLog, type LogEntry, type LogLevel } from '../shell/logStore';

const LEVELS: LogLevel[] = ['debug', 'info', 'warn', 'error'];
/** Rows rendered at most; older matches stay in the buffer and are included in "copy". */
const RENDER_LIMIT = 600;

async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* fall through */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch { return false; }
}

function timeOf(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`;
}

/**
 * Panel `shell.log`: the application log with level toggles (debug hidden by default) and per-level counts,
 * a scope filter, a text filter, follow-tail (turns off when you scroll up), copy and clear. At most the
 * newest 600 matching lines are rendered; copy includes every matching line.
 */
export function LogPanel() {
  const visible = usePanelVisible();
  const all = useSyncExternalStore(subscribeLog, getLog, getLog);
  const [levels, setLevels] = useState<Record<LogLevel, boolean>>({ debug: false, info: true, warn: true, error: true });
  const [scope, setScope] = useState('');
  const [query, setQuery] = useState('');
  const [follow, setFollow] = useState(true);
  const listRef = useRef<HTMLDivElement>(null);

  const scopes = useMemo(() => [...new Set(all.map((e) => e.scope))].sort(), [all]);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return all.filter((e) => levels[e.level] && (!scope || e.scope === scope) && (!q || e.message.toLowerCase().includes(q) || e.scope.toLowerCase().includes(q)));
  }, [all, levels, scope, query]);
  const shown = filtered.length > RENDER_LIMIT ? filtered.slice(filtered.length - RENDER_LIMIT) : filtered;
  const counts = useMemo(() => {
    const c: Record<LogLevel, number> = { debug: 0, info: 0, warn: 0, error: 0 };
    for (const e of all) c[e.level]++;
    return c;
  }, [all]);

  useLayoutEffect(() => {
    if (follow && visible && listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [shown.length, shown[shown.length - 1]?.seq, follow, visible]);
  useEffect(() => { if (scope && !scopes.includes(scope)) setScope(''); }, [scope, scopes]);

  const copy = async (lines: LogEntry[]) => {
    if (!lines.length) { toast('Nothing to copy'); return; }
    const ok = await copyText(lines.map(formatLogLine).join('\n'));
    if (ok) toast.ok(`Copied ${lines.length} log line${lines.length === 1 ? '' : 's'}`); else toast.error('Could not copy to the clipboard');
  };

  return (
    <div className="fm-panel fm-log" data-testid="log-panel">
      <div className="fm-toolbar">
        {LEVELS.map((level) => (
          <Button
            key={level}
            variant="ghost"
            className={cx('fm-btn-sm', 'fm-log-level', `fm-log-level-${level}`)}
            active={levels[level]}
            data-testid={`log-level-${level}`}
            title={`${levels[level] ? 'Hide' : 'Show'} ${level} lines`}
            onClick={() => setLevels((l) => ({ ...l, [level]: !l[level] }))}
          >
            {level}<span className="fm-log-count">{counts[level]}</span>
          </Button>
        ))}
        <span className="fm-toolbar-sep" />
        <Select
          className="fm-log-scope"
          aria-label="Filter by scope"
          title="Show only lines from one service or package"
          data-testid="log-scope"
          value={scope}
          options={[{ value: '', label: 'All scopes' }, ...scopes.map((s) => ({ value: s, label: s }))]}
          onChange={setScope}
        />
        <input className="fm-input fm-log-search" type="search" placeholder="Filter text" aria-label="Filter log text" title="Show only lines whose message or scope contains this text" spellCheck={false} value={query} onChange={(e) => setQuery(e.target.value)} />
        <span className="fm-spacer" />
        <span className="fm-muted fm-log-total" data-testid="log-count">{filtered.length === all.length ? `${all.length} lines` : `${filtered.length} of ${all.length}`}</span>
        <IconButton label={follow ? 'Following the newest line' : 'Jump to newest and follow'} active={follow} onClick={() => setFollow((f) => !f)}><ArrowDown size={14} /></IconButton>
        <IconButton label="Copy filtered lines" title="Copy every line matching the filters to the clipboard" data-testid="log-copy" onClick={() => void copy(filtered)}><ClipboardCopy size={14} /></IconButton>
        <IconButton label="Clear log" title="Remove all lines from the log (this session only)" data-testid="log-clear" onClick={clearLog}><Eraser size={14} /></IconButton>
      </div>
      <div
        ref={listRef}
        className="fm-panel-body fm-log-list fm-selectable"
        onScroll={(e) => {
          const el = e.currentTarget;
          const atEnd = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
          if (atEnd !== follow) setFollow(atEnd);
        }}
      >
        {shown.length === 0 ? (
          <div className="fm-empty">{all.length === 0 ? 'No log lines yet.' : 'No log lines match the filter.'}</div>
        ) : (
          <>
            {filtered.length > shown.length ? <div className="fm-log-row fm-muted">… {filtered.length - shown.length} earlier lines not shown (they are included when copying)</div> : null}
            {shown.map((e) => (
              <div key={e.seq} className={cx('fm-log-row', `is-${e.level}`)} data-level={e.level}>
                <span className="fm-log-time">{timeOf(e.at)}</span>
                <span className="fm-log-lvl">{e.level}</span>
                <span className="fm-log-scope-cell" title={e.scope}>{e.scope}</span>
                <span className="fm-log-msg">{e.message}{e.data !== undefined ? <span className="fm-log-data"> {safeJson(e.data)}</span> : null}</span>
              </div>
            ))}
          </>
        )}
      </div>
    </div>
  );
}

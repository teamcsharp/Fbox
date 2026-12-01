/**
 * Command palette (Ctrl/Cmd+K): every enabled command, every registered panel ("show panel") and every
 * registered dialog, with fuzzy filtering and full keyboard control.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import { Kbd, Modal, cx, formatKeys, isCommandEnabled, listCommands, listDialogs, listPanels, runCommand, useDialog } from '@fm1box/editor/ui';
import { dock } from './dock';
import { useShell } from './state';

interface PaletteItem { id: string; title: string; group: string; keys?: string; run: () => void }

/** Subsequence match; higher is better, -1 is no match. Contiguous runs and word starts score more. */
function score(query: string, text: string): number {
  if (!query) return 0;
  const q = query.toLowerCase(), t = text.toLowerCase();
  const direct = t.indexOf(q);
  if (direct >= 0) return 1000 - direct * 2 - (t.length - q.length) * 0.1;
  let ti = 0, total = 0, run = 0;
  for (let qi = 0; qi < q.length; qi++) {
    const ch = q[qi]!;
    if (ch === ' ') continue;
    const found = t.indexOf(ch, ti);
    if (found < 0) return -1;
    run = found === ti ? run + 1 : 0;
    total += 4 + run * 3 + (found === 0 || /[\s:._-]/.test(t[found - 1]!) ? 6 : 0) - Math.min(4, found - ti);
    ti = found + 1;
  }
  return total;
}

function collect(hasDock: boolean): PaletteItem[] {
  const items: PaletteItem[] = [];
  for (const def of listCommands()) {
    if (def.hidden || def.id === 'shell.commandPalette' || !isCommandEnabled(def)) continue;
    const k = Array.isArray(def.keys) ? def.keys[0] : def.keys;
    items.push({ id: `command:${def.id}`, title: def.title.replace(/…$/, ''), group: def.group ?? 'Command', keys: k ? formatKeys(k) : undefined, run: () => { runCommand(def.id); } });
  }
  if (hasDock) {
    for (const p of listPanels()) items.push({ id: `panel:${p.id}`, title: `Show panel: ${p.title}`, group: 'Panel', run: () => { dock.openPanel(p.id); } });
  }
  for (const d of listDialogs()) {
    if (d.id.startsWith('shell.')) continue; // the shell's own dialogs are already listed as commands
    items.push({ id: `dialog:${d.id}`, title: `Open dialog: ${d.title}`, group: 'Dialog', run: () => useDialog.getState().show(d.id) });
  }
  return items;
}

function Palette({ onClose }: { onClose: () => void }) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const all = useMemo(() => collect(!!document.querySelector('.fm-dock')), []);
  const results = useMemo(() => {
    const q = query.trim();
    if (!q) return all;
    return all.map((item) => ({ item, s: Math.max(score(q, item.title), score(q, `${item.group} ${item.title}`) - 1) }))
      .filter((r) => r.s >= 0).sort((a, b) => b.s - a.s).map((r) => r.item);
  }, [all, query]);
  useEffect(() => { setActive(0); }, [query]);
  useEffect(() => { listRef.current?.querySelector('.is-active')?.scrollIntoView({ block: 'nearest' }); }, [active, results]);

  const run = (item: PaletteItem | undefined) => {
    if (!item) return;
    onClose();
    // Run after the palette has unmounted so focus-dependent commands and dialogs see the restored focus.
    setTimeout(item.run, 0);
  };
  return (
    <Modal onClose={onClose} width={560} placement="top" className="fm-palette" testId="command-palette">
      <div className="fm-palette-input">
        <Search size={14} />
        <input
          data-autofocus=""
          data-testid="palette-input"
          className="fm-input"
          type="text"
          placeholder="Type a command, panel or dialog name"
          aria-label="Command palette"
          spellCheck={false}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(results.length - 1, a + 1)); }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
            else if (e.key === 'Enter') { e.preventDefault(); run(results[active]); }
            else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); onClose(); }
          }}
        />
      </div>
      <div className="fm-palette-list fm-scroll" ref={listRef} role="listbox" data-testid="palette-list">
        {results.length === 0 ? <div className="fm-empty">No matching command.</div> : results.map((item, i) => (
          <button
            key={item.id}
            type="button"
            role="option"
            aria-selected={i === active}
            data-palette-id={item.id}
            className={cx('fm-palette-item', i === active && 'is-active')}
            title={`${item.group}: ${item.title}${item.keys ? ` (${item.keys})` : ''}`}
            onMouseMove={() => { if (i !== active) setActive(i); }}
            onClick={() => run(item)}
          >
            <span className="fm-palette-group">{item.group}</span>
            <span className="fm-palette-title fm-ellipsis">{item.title}</span>
            {item.keys ? <Kbd>{item.keys}</Kbd> : null}
          </button>
        ))}
      </div>
    </Modal>
  );
}

/**
 * The command palette, shown while `useShell().paletteOpen` is set (Mod+K / Mod+Shift+P toggles it). Lists
 * enabled commands, "Show panel" for every registered panel (when the dock is mounted) and every feature
 * dialog, fuzzy-filtered; Up/Down move, Enter runs, Esc or Mod+K closes. The chosen action runs after the palette has closed.
 */
export function CommandPalette() {
  const open = useShell((s) => s.paletteOpen);
  const setOpen = useShell((s) => s.setPaletteOpen);
  return open ? <Palette onClose={() => setOpen(false)} /> : null;
}

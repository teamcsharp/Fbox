/** Terminal and profiler shared by the dock, project-free dialog and PiP. */
import { useEffect, useRef, useState } from 'react';
import { callTool } from '@fm1box/editor/ui';
interface Entry { seq: number; at: string; source: string; text: string }
interface Session { id: string; kind: string; label: string; state: string; entries?: Entry[]; samples?: unknown[]; path?: string; audio?: unknown; truncated?: boolean }

/** Poll bounded reports while visible, run explicit PowerShell or typed tools, and export local evidence. Commands never execute automatically on selection/paste. */
export function TerminalPanel() {
  const [mode, setMode] = useState('diagnostic'), [command, setCommand] = useState('twin.live.status {}'), [cwd, setCwd] = useState('');
  const [sessions, setSessions] = useState<Session[]>([]), [selected, setSelected] = useState(''), [record, setRecord] = useState<Session | null>(null);
  const [appOutput, setAppOutput] = useState<Entry[]>([]), [live, setLive] = useState<any>(null), [message, setMessage] = useState(''), [busy, setBusy] = useState(false);
  const [seconds, setSeconds] = useState(30), [audio, setAudio] = useState(true), [history, setHistory] = useState<string[]>([]);
  const output = useRef<HTMLPreElement>(null), historyAt = useRef(0), follow = useRef(true);
  useEffect(() => {
    let active = true, timer: ReturnType<typeof setTimeout>;
    /** Fetch session metadata and latest playback metrics without overlapping polls. */
    async function poll() {
      try {
        const list = await callTool<{ sessions: Session[]; output: Entry[] }>('diagnostics.list');
        if (!active) return; setSessions(list.sessions); setAppOutput(list.output);
        if (selected) { const r = await callTool<Session>('diagnostics.read', { id: selected }); if (active) setRecord(r); }
        const state = await callTool('twin.live.status'); if (active) setLive(state);
      } catch (e) { if (active) setMessage(String(e)); }
      if (active) timer = setTimeout(() => void poll(), 1000);
    }
    void poll(); return () => { active = false; clearTimeout(timer); };
  }, [selected]);
  const lines = selected ? record?.entries ?? [] : appOutput;
  const text = lines.map(e => `${e.at.slice(11, 23)} [${e.source}] ${e.text}`).join('\n');
  useEffect(() => { if (follow.current && output.current) output.current.scrollTop = output.current.scrollHeight; }, [text]);
  /** Surface tool failures and retain report paths; no shell is involved in diagnostic commands. */
  async function action(fn: () => Promise<void>) { setBusy(true); try { await fn(); } catch (e) { setMessage(String(e)); } finally { setBusy(false); } }
  /** Start a fresh noninteractive shell job or one registered-tool invocation and select its transcript. */
  async function run() {
    if (!command.trim()) return;
    const match = /^(\S+)(?:\s+([\s\S]*))?$/.exec(command.trim())!;
    const result = await callTool<Session>(mode === 'powershell' ? 'terminal.run' : 'diagnostics.command', mode === 'powershell' ? { command, ...(cwd.trim() ? { cwd: cwd.trim() } : {}) } : { tool: match[1], input: match[2] ? JSON.parse(match[2]) : {} });
    setHistory(old => [...old, command].slice(-100)); historyAt.current = 0; setRecord(result); setSelected(result.id); setMessage(''); follow.current = true;
  }
  /** Begin bounded capture while the user plays; the active firmware and physical MIDI routing are untouched. */
  async function profile() { const result = await callTool<Session>('diagnostics.profile.start', { seconds, audio }); setSelected(result.id); setRecord(result); setMessage('Recording. Play notes, chords and controls normally.'); }
  const running = record?.state === 'running';
  return <div className="fm-col" data-testid="terminal-panel" style={{ gap: 7, padding: 10, height: '100%', minHeight: 360, overflow: 'auto' }}>
    <div className="fm-row" style={{ flexWrap: 'wrap', gap: 8 }}>
      <select className="fm-select" aria-label="Audio backend" title="Power off the Twin before changing backend. Buffered worker absorbs compute spikes; direct worklet is for comparison." value={live?.backend ?? 'buffered-worker'} disabled={busy || live?.status === 'running' || live?.status === 'starting'} onChange={e => void action(async () => { await callTool('twin.live.backend', { backend: e.target.value }); })}>
        <option value="buffered-worker">Buffered worker</option><option value="audio-worklet">Direct worklet (A/B)</option>
      </select>
      <button className="fm-btn" title="Power off emulation to change backend; no physical device is affected" onClick={() => void action(async () => { await callTool('twin.live.stop'); })}>Power off</button>
      <input type="number" className="fm-input" aria-label="Capture seconds" title="Capture 5 to 120 seconds" min={5} max={120} value={seconds} onChange={e => setSeconds(Number(e.target.value))} style={{ width: 65 }}/>
      <label title="Save core audio before buffering/global volume; playback gaps are measured separately"><input type="checkbox" checked={audio} onChange={e => setAudio(e.target.checked)}/> WAV</label>
      <button className="fm-btn fm-btn-primary" disabled={busy || live?.status !== 'running'} title="Capture current firmware performance while you play; requires running firmware" onClick={() => void action(profile)}>Record profile</button>
    </div>
    <div className="fm-code" data-testid="profile-metrics" style={{ fontSize: 12 }}>{live?.status ?? 'Connecting'} | {live?.backend} | render {Math.round((live?.perf?.load ?? 0) * 100)}% | core short renders {live?.perf?.underruns ?? 0} | playback gaps {live?.playback?.gaps ?? 'not measured'} | buffer {Math.round(live?.playback?.bufferMs ?? 0)} ms | clipped {live?.perf?.clipped ?? 0}</div>
    <div className="fm-row" style={{ gap: 6 }}><select className="fm-select" aria-label="Captured session" title="Select retained terminal/profile output; captures survive closing this panel" value={selected} onChange={e => { setSelected(e.target.value); setRecord(null); }} style={{ flex: 1 }}><option value="">Application output</option>{sessions.map(s => <option key={s.id} value={s.id}>{s.kind}: {s.label.slice(0, 50)} [{s.state}]</option>)}</select>
      <button className="fm-btn" disabled={!running || busy} title="Cancel this shell job and its children, or finish the selected profile" onClick={() => void action(async () => { await callTool('terminal.stop', { id: selected }); })}>Stop</button>
      <button className="fm-btn" disabled={!selected || busy} title="Export metrics, provenance, transcript and app output as local JSON" onClick={() => void action(async () => { const r = await callTool<{ path: string }>('diagnostics.export', { id: selected }); setMessage(`Exported: ${r.path}`); })}>Export</button>
      <button className="fm-btn" title="Copy the displayed output" onClick={() => void action(async () => { await navigator.clipboard.writeText(text); setMessage('Output copied.'); })}>Copy</button>
    </div>
    <pre ref={output} className="fm-code fm-selectable" tabIndex={0} aria-label="Captured output" onScroll={() => { const el = output.current!; follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40; }} style={{ flex: 1, minHeight: 130, maxHeight: 420, margin: 0, overflow: 'auto', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', background: '#0c0e11', padding: 8 }}>{text || 'Output will appear here.'}</pre>
    {record?.truncated && <small>Transcript reached its 8 MiB limit; later output was omitted.</small>}
    <div className="fm-row" style={{ gap: 6 }}><select className="fm-select" aria-label="Command mode" value={mode} onChange={e => { setMode(e.target.value); setCommand(e.target.value === 'powershell' ? 'Get-Process fbox | Select-Object Id,CPU,WorkingSet' : 'twin.live.status {}'); }}><option value="diagnostic">fBox command</option><option value="powershell">PowerShell</option></select>{mode === 'powershell' && <input className="fm-input" aria-label="Working directory" title="Blank uses the open project or diagnostics folder. Each command starts a fresh shell." value={cwd} onChange={e => setCwd(e.target.value)} placeholder="Working directory (optional)" style={{ flex: 1 }}/>}</div>
    <div className="fm-row" style={{ gap: 6 }}><textarea className="fm-input fm-code" aria-label="Terminal command" title="Ctrl+Enter runs; Up/Down recalls commands when the field has no selection. Diagnostic syntax: tool.name { JSON }." rows={2} value={command} onChange={e => setCommand(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && e.ctrlKey) { e.preventDefault(); if (!busy) void action(run); } else if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && history.length) { e.preventDefault(); historyAt.current = Math.max(0, Math.min(history.length, historyAt.current + (e.key === 'ArrowUp' ? 1 : -1))); setCommand(history[history.length - historyAt.current] ?? ''); } }} style={{ flex: 1 }}/><button className="fm-btn" disabled={busy || !command.trim()} title="Run the command explicitly; PowerShell has your OS permissions" onClick={() => void action(run)}>Run</button></div>
    <small className="fm-muted">{mode === 'powershell' ? 'Fresh PowerShell per command; no interactive prompts. Shell commands use your Windows permissions and are outside the app network gateway.' : 'Use registered fBox tools with JSON arguments. Tool permissions still apply. Profiles and output are saved locally.'}</small>
    <div role="status" style={{ overflowWrap: 'anywhere' }}>{message}</div>
    {!!record?.audio && <small className="fm-selectable">Audio: {JSON.stringify(record.audio)}</small>}
  </div>;
}

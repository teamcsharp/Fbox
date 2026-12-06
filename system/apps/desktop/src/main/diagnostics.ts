/** Bounded terminal transcripts and live emulator profiling, shared by UI and MCP. No remote page receives these tools. */
import { app } from 'electron';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, appendFileSync, writeFileSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { cpus, totalmem } from 'node:os';
import { z } from 'zod';
import { defineTool, type HostServices, type ToolRegistry } from '@fm1box/tools';

interface Entry { seq: number; at: string; source: string; text: string }
interface Job { id: string; kind: 'powershell' | 'diagnostic' | 'profile'; label: string; state: 'running' | 'done' | 'failed' | 'cancelled'; started: string; ended?: string; exitCode?: number | null; bytes: number; truncated: boolean; entries: Entry[]; samples: unknown[]; audio?: unknown; process?: ChildProcess; timer?: ReturnType<typeof setTimeout>; finishing?: Promise<unknown> }
const output: Entry[] = [];
let sequence = 0;
/** Capture bounded application/tool/renderer output for later profile exports. Does not inspect files or secrets and does not execute text. */
export function captureDiagnosticOutput(source: string, text: string): void {
  output.push({ seq: ++sequence, at: new Date().toISOString(), source, text: text.slice(0, 12000) });
  if (output.length > 2000) output.splice(0, output.length - 2000);
}

/** Register terminal job control, transcript/export and live profile tools. Jobs survive panel closure, are bounded, and stop on app shutdown. */
export function registerDiagnostics(registry: ToolRegistry, host: HostServices, onQuit: (fn: () => Promise<void>) => void): void {
  const root = join(host.userDataDir, 'diagnostics'); mkdirSync(root, { recursive: true });
  const jobs = new Map<string, Job>();
  /** Persist a small manifest without runtime handles; exports remain readable after restarting fBox. */
  function persist(job: Job): void { writeFileSync(join(root, job.id, 'session.json'), JSON.stringify({ ...summary(job), entries: [], samples: [] }, null, 2)); }
  /** Return public job metadata and only the latest 400 output entries; full bounded transcript is on disk. */
  function summary(job: Job) { return { id: job.id, kind: job.kind, label: job.label, state: job.state, started: job.started, ended: job.ended, exitCode: job.exitCode, bytes: job.bytes, truncated: job.truncated, path: join(root, job.id), entries: job.entries.slice(-400), samples: job.samples, audio: job.audio }; }
  /** Create one retained session directory; refuse excessive concurrent jobs rather than exhaust the app. */
  function create(kind: Job['kind'], label: string): Job {
    if ([...jobs.values()].filter(j => j.state === 'running').length >= 4) throw Error('Stop a running job first (maximum four).');
    const job: Job = { id: randomUUID(), kind, label, state: 'running', started: new Date().toISOString(), bytes: 0, truncated: false, entries: [], samples: [] };
    mkdirSync(join(root, job.id)); jobs.set(job.id, job); persist(job); return job;
  }
  /** Append a timestamped stdout/stderr/diagnostic chunk, capped at 8 MiB per job and 1,000 in-memory entries. */
  function append(job: Job, source: string, text: string): void {
    if (text.length > 16000) { for (let at = 0; at < text.length; at += 16000) append(job, source, text.slice(at, at + 16000)); return; }
    if (job.bytes >= 8 * 1024 * 1024) { job.truncated = true; return; }
    const entry = { seq: ++sequence, at: new Date().toISOString(), source, text: text.slice(0, 16000) };
    const line = JSON.stringify(entry) + '\n'; job.bytes += Buffer.byteLength(line);
    job.entries.push(entry); if (job.entries.length > 1000) job.entries.shift();
    appendFileSync(join(root, job.id, 'output.jsonl'), line);
  }
  /** Resolve only generated UUID directories; prevents path traversal through transcript/read/export tools. */
  function get(id: string): Job { const job = jobs.get(id); if (!job) throw Error('Session is not active in this app instance; use diagnostics.read for retained sessions.'); return job; }
  /** Reconstruct retained output and metrics from the capped append-only transcript; stale running manifests mean the prior app exited. */
  function read(id: string): Record<string, unknown> {
    if (jobs.has(id)) return summary(get(id));
    const dir = join(root, id), metadata = JSON.parse(readFileSync(join(dir, 'session.json'), 'utf8'));
    let entries: Entry[] = []; try { entries = readFileSync(join(dir, 'output.jsonl'), 'utf8').split('\n').filter(Boolean).flatMap(line => { try { return [JSON.parse(line) as Entry]; } catch { return []; } }); } catch { /* A process can exit between manifest creation and first output. */ }
    return { ...metadata, state: metadata.state === 'running' ? 'interrupted' : metadata.state, entries: entries.slice(-400), samples: entries.filter(e => e.source === 'metrics').flatMap(e => { try { return [JSON.parse(e.text)]; } catch { return []; } }) };
  }
  /** Stop a profile once, finalize its optional pre-output WAV and persist completion; never stops the firmware itself. */
  async function finishProfile(job: Job): Promise<unknown> {
    if (job.finishing) return job.finishing;
    job.finishing = (async () => {
      clearTimeout(job.timer);
      if (job.audio === 'recording') { try { job.audio = await host.callRenderer('twin.profile.audio', { action: 'stop', name: `profile-${job.id}` }, { timeoutMs: 20000 }); } catch (e) { job.audio = { error: String(e) }; } }
      job.state = 'done'; job.ended = new Date().toISOString();
      append(job, 'profile', 'Capture completed. WAV is core output before the playback queue; queue starvation is counted separately.'); persist(job); return summary(job);
    })(); return job.finishing;
  }
  /** Cancel only a process owned by this job, including its Windows children. */
  async function stop(job: Job): Promise<unknown> {
    if (job.kind === 'profile') return finishProfile(job);
    if (job.state !== 'running') return summary(job);
    job.state = 'cancelled'; clearTimeout(job.timer);
    const child = job.process;
    if (child?.pid && child.exitCode === null) {
      if (process.platform === 'win32') await new Promise<void>(done => { const killer = spawn('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, shell: false }); killer.once('error', () => { child.kill(); done(); }); killer.once('close', () => done()); });
      else child.kill();
    }
    job.ended = new Date().toISOString(); append(job, 'terminal', 'Cancelled.'); persist(job); return summary(job);
  }
  registry.register(defineTool({ name: 'terminal.run', family: 'terminal', version: '1.0.0', permissions: ['exec', 'destructive'], description: 'Run an explicitly supplied PowerShell command in a hidden, noninteractive job. Captures stdout/stderr and exit status. Each command uses a fresh shell; cwd is explicit. Arbitrary scripts can modify files/devices; agent callers require approval.', input: z.object({ command: z.string().min(1).max(16000), cwd: z.string().max(1024).optional(), timeoutSeconds: z.number().int().min(1).max(600).default(120) }), summarize: i => `PowerShell: ${i.command.slice(0, 160)}`, handler: i => {
    if (process.platform !== 'win32') throw Error('The PowerShell terminal currently requires Windows. Diagnostic commands work on all platforms.');
    const cwd = resolve(i.cwd || (host.getStore() ? host.requireProjectDir() : root)); if (!statSync(cwd).isDirectory()) throw Error('Working directory does not exist.');
    const job = create('powershell', i.command); append(job, 'command', `${cwd}> ${i.command}`);
    const script = `[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); $OutputEncoding = [Console]::OutputEncoding;\n${i.command}`;
    const child = spawn('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { cwd, windowsHide: true, shell: false, stdio: ['ignore', 'pipe', 'pipe'] }); job.process = child;
    child.stdout?.setEncoding('utf8'); child.stderr?.setEncoding('utf8');
    child.stdout?.on('data', text => append(job, 'stdout', String(text))); child.stderr?.on('data', text => append(job, 'stderr', String(text)));
    child.once('error', error => { job.state = 'failed'; append(job, 'error', error.message); persist(job); });
    child.once('close', code => { clearTimeout(job.timer); job.exitCode = code; if (job.state === 'running') job.state = code === 0 ? 'done' : 'failed'; job.ended = new Date().toISOString(); append(job, 'terminal', `Exited ${code}`); persist(job); });
    job.timer = setTimeout(() => { append(job, 'terminal', 'Time limit reached.'); void stop(job); }, i.timeoutSeconds * 1000);
    return summary(job);
  } }));
  registry.register(defineTool({ name: 'terminal.stop', family: 'terminal', version: '1.0.0', permissions: ['exec'], description: 'Cancel a terminal job owned by fBox, or finish a live profile. Does not kill unrelated processes.', input: z.object({ id: z.string().uuid() }), handler: i => stop(get(i.id)) }));
  registry.register(defineTool({ name: 'diagnostics.list', family: 'diagnostics', version: '1.0.0', permissions: [], readOnly: true, description: 'List active and retained terminal/profile sessions; includes captured application output.', input: z.object({}), handler: () => ({ root, sessions: readdirSync(root).filter(id => /^[\da-f-]{36}$/.test(id)).slice(-100).map(id => { const active = jobs.get(id); try { const record = active ? summary(active) : JSON.parse(readFileSync(join(root, id, 'session.json'), 'utf8')); return { ...record, entries: undefined, samples: undefined }; } catch { return { id, state: 'unreadable' }; } }).sort((a, b) => String(b.started).localeCompare(String(a.started))), output: output.slice(-300) }) }));
  registry.register(defineTool({ name: 'diagnostics.read', family: 'diagnostics', version: '1.0.0', permissions: [], readOnly: true, description: 'Read a bounded live or retained session transcript and profile samples by ID.', input: z.object({ id: z.string().uuid() }), handler: i => read(i.id) }));
  registry.register(defineTool({ name: 'diagnostics.export', family: 'diagnostics', version: '1.0.0', permissions: ['fs.write'], description: 'Export session metrics, machine/core provenance, application output and full bounded terminal transcript as local JSON. No upload.', input: z.object({ id: z.string().uuid() }), handler: async i => {
    const dir = join(root, i.id), session = read(i.id);
    const result = await registry.invoke('twin.core.read', {}, { source: 'system' });
    const report = { schema: 'fbox.diagnostics/1', exported: new Date().toISOString(), appVersion: app.getVersion(), platform: process.platform, arch: process.arch, cpu: cpus()[0]?.model, memoryBytes: totalmem(), core: result, session, applicationOutput: output, transcript: readFileSync(join(dir, 'output.jsonl'), 'utf8'), limitations: ['Core WAV precedes playback buffering and global volume.', 'Worker render overloads are compute spikes, not output callback misses.', 'No result proves arbitrary firmware or physical-device fidelity.'] };
    const path = join(dir, 'report.json'); writeFileSync(path, JSON.stringify(report, null, 2)); return { path, bytes: statSync(path).size };
  } }));
  registry.register(defineTool({ name: 'twin.live.backend', family: 'twin', version: '1.0.0', permissions: [], description: 'Select buffered worker playback (default) or direct AudioWorklet for A/B profiling. Power off first; no hardware is touched.', input: z.object({ backend: z.enum(['buffered-worker', 'audio-worklet']) }), handler: i => host.callRenderer('twin.live.backend', i) }));
  registry.register(defineTool({ name: 'twin.live.inspect', family: 'twin', version: '1.0.0', permissions: [], readOnly: true, description: 'Inspect the active core, including actual JIT region compilation, failures and timing; no hardware access.', input: z.object({}), handler: () => host.callRenderer('twin.live.inspect') }));
  registry.register(defineTool({ name: 'diagnostics.profile.start', family: 'diagnostics', version: '1.0.0', permissions: ['fs.write'], description: 'Capture live emulator metrics, playback queue gaps, Electron process CPU/memory and optional core WAV. Play normally while capturing. Stops automatically; never sends hardware notes.', input: z.object({ seconds: z.number().int().min(5).max(120).default(30), audio: z.boolean().default(true) }), handler: async i => {
    if ([...jobs.values()].some(j => j.kind === 'profile' && j.state === 'running')) throw Error('A profile is already recording.');
    const initial = await host.callRenderer<{ status: string; sourceLabel?: string }>('twin.live.status'); if (initial.status !== 'running') throw Error('Start firmware before capturing a profile.');
    const job = create('profile', initial.sourceLabel || 'Live firmware');
    if (i.audio) { try { await host.callRenderer('twin.profile.audio', { action: 'start' }); job.audio = 'recording'; } catch (e) { job.audio = { error: String(e) }; } }
    append(job, 'profile', 'Recording live firmware, CPU/memory and playback queue. Play keys/chords now.');
    const until = Date.now() + i.seconds * 1000;
    /** Poll without overlapping renderer calls; persist samples for crash/restart analysis. */
    async function sample(): Promise<void> {
      if (job.state !== 'running') return;
      try { const twin = await host.callRenderer('twin.live.status', {}, { timeoutMs: 4000 }); const core = await host.callRenderer('twin.live.inspect', {}, { timeoutMs: 4000 }); const record = { at: new Date().toISOString(), twin, core, processes: app.getAppMetrics() }; job.samples.push(record); append(job, 'metrics', JSON.stringify(record)); persist(job); }
      catch (e) { append(job, 'error', String(e)); }
      if (job.state !== 'running') return;
      if (Date.now() >= until) await finishProfile(job); else job.timer = setTimeout(() => void sample(), 500);
    }
    void sample(); return summary(job);
  } }));
  registry.register(defineTool({ name: 'diagnostics.command', family: 'diagnostics', version: '1.0.0', permissions: [], timeoutMs: 120000, description: 'Run one registered fBox tool with the original caller policy and capture its structured result as a retained transcript. No JavaScript evaluation or shell parsing.', input: z.object({ tool: z.string().min(1).max(120), input: z.record(z.string(), z.unknown()).default({}) }), handler: async (i, ctx) => {
    if (i.tool === 'diagnostics.command') throw Error('Recursive diagnostic commands are not supported.');
    const job = create('diagnostic', i.tool); append(job, 'command', i.tool);
    const result = await registry.invoke(i.tool, i.input, { source: ctx.source, signal: ctx.signal, onLog: (message, data) => append(job, 'tool', `${message} ${data === undefined ? '' : JSON.stringify(data)}`) });
    append(job, result.ok ? 'result' : 'error', JSON.stringify(result, null, 2)); job.state = result.ok ? 'done' : 'failed'; job.ended = new Date().toISOString(); persist(job); return summary(job);
  } }));
  onQuit(async () => { await Promise.allSettled([...jobs.values()].filter(j => j.state === 'running').map(stop)); });
}

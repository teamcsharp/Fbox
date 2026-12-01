/**
 * Renderer bootstrap: global CSS → shell + feature registration → first render → project mirror.
 * The CSP forbids inline scripts, eval and remote assets; all styles are bundled CSS files.
 */
import './csp';
import 'dockview/dist/styles/dockview.css';
import './styles/fm.css';
import './styles/shell.css';

import { createRoot } from 'react-dom/client';
import { connectProjectMirror, getBridge } from '@fm1box/editor/ui';
import { App } from './App';
import { registerFeatures } from './registry';
import { registerShellUi } from './shell/builtins';
import { registerShellCommands } from './shell/commands';
import { appendLog } from './shell/logStore';
import { useShell } from './shell/state';
import { BootScreen } from './shell/Welcome';

// Shell first-render metric, read by the e2e suite (window.__fm1boxPerf).
const perf: Record<string, number> = { bootAt: performance.now() };
(window as unknown as { __fm1boxPerf: Record<string, number> }).__fm1boxPerf = perf;

// Diagnostics: uncaught errors, console.error and CSP violations go to the Log panel and to a small
// bounded buffer the e2e suite asserts on (window.__fm1boxDiag). Nothing leaves the renderer.
const diag = { errors: [] as string[], csp: [] as string[] };
(window as unknown as { __fm1boxDiag: typeof diag }).__fm1boxDiag = diag;
const stamp = () => new Date().toISOString();
const remember = (list: string[], text: string) => { if (list.length < 200) list.push(text); };
const describe = (value: unknown): string => (value instanceof Error ? value.stack ?? value.message : typeof value === 'string' ? value : (() => { try { return JSON.stringify(value) ?? String(value); } catch { return String(value); } })());
window.addEventListener('error', (e) => {
  const text = e.message || 'Uncaught error';
  remember(diag.errors, text);
  appendLog({ at: stamp(), level: 'error', scope: 'renderer', message: text });
});
window.addEventListener('unhandledrejection', (e) => {
  const text = `Unhandled rejection: ${describe(e.reason)}`;
  remember(diag.errors, text);
  appendLog({ at: stamp(), level: 'error', scope: 'renderer', message: text });
});
document.addEventListener('securitypolicyviolation', (e) => {
  const text = `CSP blocked ${e.violatedDirective} ${e.blockedURI || '(inline)'}`;
  remember(diag.csp, text);
  appendLog({ at: stamp(), level: 'error', scope: 'csp', message: text });
});
const consoleError = console.error.bind(console);
console.error = (...args: unknown[]) => {
  const text = args.map(describe).join(' ');
  remember(diag.errors, text);
  appendLog({ at: stamp(), level: 'error', scope: 'console', message: text });
  consoleError(...args);
};

const root = createRoot(document.getElementById('root')!);

if (!(globalThis as { fm1box?: unknown }).fm1box) {
  root.render(<BootScreen error="The FM1box bridge is not available. This page only works inside the FM1box desktop application." />);
} else {
  registerShellUi();
  registerShellCommands();
  const features = registerFeatures();
  perf.registeredMs = Math.round((performance.now() - perf.bootAt!) * 10) / 10;

  // Subscribe before the first render so no main-process log line is missed.
  const bridge = getBridge();
  bridge.on('log', (line) => appendLog({ at: line.at, level: line.level, scope: line.scope, message: line.message }));
  bridge.on('tool:log', (line) => appendLog({ at: stamp(), level: 'info', scope: `tool:${line.tool}`, message: line.message, data: line.data }));

  root.render(<App />);

  const now = stamp;
  const loaded = features.filter((f) => f.ok).map((f) => f.name);
  appendLog({ at: now(), level: 'info', scope: 'shell', message: loaded.length ? `Feature UI loaded: ${loaded.join(', ')}` : 'No feature UI packages are registered; the shell is running on its built-in panels.' });
  for (const f of features) if (!f.ok) appendLog({ at: now(), level: 'error', scope: 'shell', message: `Feature UI "${f.name}" failed to register: ${f.error}` });

  connectProjectMirror().then(
    () => {
      perf.mirrorReadyMs = Math.round((performance.now() - perf.bootAt!) * 10) / 10;
      useShell.getState().setReady(true);
    },
    (err: unknown) => {
      const message = String((err as Error)?.message ?? err);
      appendLog({ at: now(), level: 'error', scope: 'shell', message: `Project mirror failed to connect: ${message}` });
      useShell.getState().setReady(false, message);
    },
  );
}

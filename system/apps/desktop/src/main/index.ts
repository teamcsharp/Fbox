/**
 * fBox main process: lifecycle, secure window, typed IPC, tool registry, project service and the
 * registration point for every package service.
 */
import { app, BrowserWindow, ipcMain, Menu, shell, type IpcMainInvokeEvent } from 'electron';
import { appendFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { DEFAULT_POLICY_SETTINGS, DefaultPolicy, ToolRegistry, type ApprovalRequest, type PolicySettings, type ToolCallRecord, type ToolResult } from '@fm1box/tools';
import type { BridgeEvents } from '@fm1box/editor';
import { ProjectService, registerProjectTools } from './projects';
import { registerArchiveTools } from './archives';
import { registerCustomerCopyTools } from './customer-copy';
import { registerDocsTools } from './docs';
import { runSelfTest, selfTestTarget } from './selftest';
import { mcpStdioRequested, startMcpStdio } from './mcp-stdio';
import { loadWindowState, trackWindowState } from './window-state';
import { installRebuildShortcut } from './rebuild';
import { registerHubPortalTools } from './hub-portal';
import { registerServices } from './services';
import { captureDiagnosticOutput } from './diagnostics';
import { APP_ORIGIN, DEV_URL, SECURE_WEB_PREFERENCES, hardenApp, hardenSession, installAppProtocol, isAppUrl, registerAppScheme } from './security';

declare const __FM1BOX_VERSION__: string;
// Unpackaged runs would otherwise report Electron's version as the product version.
if (!app.isPackaged) (app as unknown as { setVersion?: (v: string) => void }).setVersion?.(__FM1BOX_VERSION__);

// Test / portable overrides must be applied before the app is ready.
if (process.env.FM1BOX_USER_DATA) app.setPath('userData', process.env.FM1BOX_USER_DATA);
// The product was renamed to fBox; settings, window position, caches and backups stay in the existing
// user-data folder so nothing is lost across the rename (the folder name is internal, never shown).
else app.setPath('userData', join(app.getPath('appData'), 'FM1box'));

registerAppScheme();
hardenApp();

let mainWindow: BrowserWindow | null = null;
const logDir = () => join(app.getPath('userData'), 'logs');

function emit<C extends keyof BridgeEvents>(channel: C, payload: BridgeEvents[C]): void {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('fm1box:event', channel, payload);
}

/** Publish app logs to the renderer, bounded diagnostic capture and persistent app log; filesystem failures do not interrupt app work. */
function log(level: 'debug' | 'info' | 'warn' | 'error', scope: string, message: string): void {
  captureDiagnosticOutput(`${scope}:${level}`, message);
  const at = new Date().toISOString();
  emit('log', { level, scope, message, at });
  void appendFile(join(logDir(), 'app.log'), `${at} ${level.toUpperCase()} [${scope}] ${message}\n`).catch(() => undefined);
}

// ---------------------------------------------------------------------------------------------
// Tool registry, policy and approvals
// ---------------------------------------------------------------------------------------------

const policySettings: PolicySettings = { ...DEFAULT_POLICY_SETTINGS };
/** Set by the runtime service: operator settings (strict offline, LAN mode) override the defaults on every policy decision. */
let policyOverlay: () => Partial<PolicySettings> = () => ({});
/** Set by the runtime service: configured workspace directory. */
let workspaceOverride: () => string | null = () => null;
const quitHandlers: (() => Promise<void>)[] = [];
const pendingApprovals = new Map<string, (approved: boolean) => void>();
let approvalSeq = 0;

function requestApproval(request: ApprovalRequest): Promise<boolean> {
  if (!mainWindow || mainWindow.isDestroyed()) return Promise.resolve(false);
  // Automated test runs can pre-answer approvals; never set in production launches.
  if (process.env.FM1BOX_TEST_APPROVALS === 'deny') return Promise.resolve(false);
  const id = `apr_${Date.now().toString(36)}_${++approvalSeq}`;
  return new Promise<boolean>((resolvePromise) => {
    const timer = setTimeout(() => { pendingApprovals.delete(id); resolvePromise(false); }, 10 * 60_000);
    pendingApprovals.set(id, (approved) => { clearTimeout(timer); pendingApprovals.delete(id); resolvePromise(approved); });
    emit('approval:request', { id, request });
  });
}

function truncate(value: unknown, max = 2000): unknown {
  try {
    const s = JSON.stringify(value);
    if (s === undefined) return undefined;
    return s.length <= max ? value : { truncated: true, bytes: s.length, preview: s.slice(0, max) };
  } catch { return '[unserializable]'; }
}

/** Retain tool audit records and a compact diagnostic status, suppressing recursive profiling polls and duplicate project-history records. */
function recordCall(record: ToolCallRecord): void {
  if (!record.tool.startsWith('diagnostics.') && record.tool !== 'twin.live.status') captureDiagnosticOutput('tool', `${record.tool}: ${record.ok ? 'ok' : 'failed'}`);
  if (record.tool === 'project.apply' && record.ok) return; // high-frequency; project history.jsonl already records it
  // Renderer replies can contain a complete emulator heap; never JSON-expand binary scenes into audit logs.
  const binaryScene = record.tool === 'renderer.reply' || record.tool.startsWith('app.restart.');
  const line = JSON.stringify({ ...record, input: binaryScene ? '[renderer/restart payload omitted]' : truncate(record.input), result: record.tool==='renderer.reply' ? {ok:record.ok} : truncate(record.result) });
  void appendFile(join(logDir(), 'tool-calls.jsonl'), line + '\n').catch(() => undefined);
}

const registry = new ToolRegistry({
  policy: new DefaultPolicy(() => Object.assign(policySettings, policyOverlay())),
  requestApproval,
  onCall: recordCall,
});

const getWorkspaceDir = () => process.env.FM1BOX_WORKSPACE ?? workspaceOverride() ?? join(app.getPath('documents'), 'fBox');
const projects = new ProjectService({
  draftsDir: join(app.getPath('temp'), 'fbox-drafts'),
  trashItem: path => shell.trashItem(path),
  userTemplatesDir: join(app.getPath('userData'), 'templates'),
  resourcesDir: app.isPackaged ? join(process.resourcesPath, 'fm1box') : join(__dirname, '../../resources'),
  getWorkspaceDir,
  emit,
  log: (level, message) => log(level, 'project', message),
});

// ---------------------------------------------------------------------------------------------
// IPC — one validated entry point; the sender must be the app's own top-level frame.
// ---------------------------------------------------------------------------------------------

const activeCalls = new Map<string, AbortController>();

function assertTrustedSender(event: IpcMainInvokeEvent): void {
  const frame = event.senderFrame;
  if (!frame || frame !== event.sender.mainFrame || !isAppUrl(frame.url)) {
    throw new Error('IPC rejected: untrusted sender');
  }
}

function installIpc(): void {
  ipcMain.handle('fm1box:tool:invoke', async (event, name: unknown, input: unknown, callId: unknown): Promise<ToolResult> => {
    assertTrustedSender(event);
    if (typeof name !== 'string' || name.length > 120) return { ok: false, error: { code: 'invalid_input', message: 'Tool name must be a string' } };
    const id = typeof callId === 'string' && callId.length <= 80 ? callId : `ui_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    const controller = new AbortController();
    activeCalls.set(id, controller);
    try {
      return await registry.invoke(name, input, {
        source: 'user',
        signal: controller.signal,
        onProgress: (fraction, message) => emit('tool:progress', { callId: id, tool: name, fraction, message }),
        onLog: (message, data) => emit('tool:log', { callId: id, tool: name, message, data }),
      });
    } finally {
      activeCalls.delete(id);
    }
  });
  ipcMain.handle('fm1box:tool:cancel', (event, callId: unknown) => {
    assertTrustedSender(event);
    if (typeof callId === 'string') activeCalls.get(callId)?.abort(new Error('cancelled by operator'));
  });
  ipcMain.handle('fm1box:tool:list', (event) => {
    assertTrustedSender(event);
    return registry.list();
  });
  ipcMain.handle('fm1box:approval:respond', (event, id: unknown, approved: unknown) => {
    assertTrustedSender(event);
    if (typeof id === 'string') pendingApprovals.get(id)?.(approved === true);
  });
}

// ---------------------------------------------------------------------------------------------
// Window and lifecycle
// ---------------------------------------------------------------------------------------------

/** Create and show the secure main window, restore its saved bounds and install F5 rebuild handling.
 * @returns Resolves after the renderer has loaded and the window has been shown.
 * @throws If window state or renderer loading fails; startup reports the failure and exits.
 */
async function createWindow(): Promise<void> {
  const stateFile = join(app.getPath('userData'), 'window-state.json');
  const saved = loadWindowState(stateFile, { width: 1100, height: 700 });
  mainWindow = new BrowserWindow({
    ...(saved ? { x: saved.bounds.x, y: saved.bounds.y, width: saved.bounds.width, height: saved.bounds.height } : { width: 1600, height: 980 }),
    minWidth: 1100,
    minHeight: 700,
    show: false,
    frame: false,
    backgroundColor: '#14161a',
    title: 'fBox',
    autoHideMenuBar: true,
    ...(process.env.FM1BOX_E2E === '1' ? { focusable: false, skipTaskbar: true } : {}),
    webPreferences: { ...SECURE_WEB_PREFERENCES, backgroundThrottling: false, preload: join(__dirname, '../preload/index.js') },
  });
  trackWindowState(mainWindow, stateFile);
  mainWindow.webContents.on('console-message', (_event, _level, message) => captureDiagnosticOutput('renderer', message));
  mainWindow.webContents.on('render-process-gone', (_event, details) => captureDiagnosticOutput('renderer-crash', JSON.stringify(details)));
  installRebuildShortcut(mainWindow);
  const win = mainWindow;
  let presented = false;
  const present = () => {
    if (win.isDestroyed() || (presented && win.isVisible())) return;
    presented = true;
    if (saved?.maximized) mainWindow?.maximize();
    if (saved?.fullScreen) mainWindow?.setFullScreen(true);
    // Automated test runs must not steal focus from the person using the computer.
    if (process.env.FM1BOX_E2E === '1') mainWindow?.showInactive();
    else mainWindow?.show();
  };
  mainWindow.once('ready-to-show', present);
  mainWindow.on('closed', () => { mainWindow = null; });
  if (DEV_URL && !app.isPackaged) await mainWindow.loadURL(DEV_URL);
  else await mainWindow.loadURL(`${APP_ORIGIN}/index.html`);
  // Some Windows/GPU configurations never deliver ready-to-show while hidden.
  // A loaded renderer must not leave a live, invisible single-instance process.
  present();
}

const gotLock = process.env.FM1BOX_ALLOW_MULTI === '1' || !!selfTestTarget() || mcpStdioRequested() || app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) { if (mainWindow.isMinimized()) mainWindow.restore(); mainWindow.show(); mainWindow.focus(); }
  });

  app.whenReady().then(async () => {
    // No default Electron menu: reload / devtools / zoom accelerators are not part of the product.
    if (app.isPackaged || process.env.FM1BOX_DEVTOOLS !== '1') Menu.setApplicationMenu(null);
    await mkdir(logDir(), { recursive: true });
    installAppProtocol(join(__dirname, '../renderer'));
    hardenSession();
    registerProjectTools(registry, projects);
    registerHubPortalTools(registry,{getWindow:()=>mainWindow,offline:()=>Boolean(policyOverlay().offline??policySettings.offline)});
    registerArchiveTools(registry, projects, { getWorkspaceDir, appVersion: app.getVersion() });
    registerDocsTools(registry, { resourcesDir: app.isPackaged ? join(process.resourcesPath, 'fm1box') : join(__dirname, '../../resources') });
    registerCustomerCopyTools(registry, {
      getWorkspaceDir, getWindow: () => mainWindow,
      resourcesDir: app.isPackaged ? join(process.resourcesPath, 'fm1box') : join(__dirname, '../../resources'),
    });
    await registerServices({
      registry, projects, emit, log, policySettings, userData: app.getPath('userData'), getWindow: () => mainWindow,
      setPolicyOverlay: (fn) => { policyOverlay = fn; },
      setWorkspaceOverride: (fn) => { workspaceOverride = fn; },
      onBeforeQuit: (handler) => { quitHandlers.push(handler); },
    });
    installIpc();
    await createWindow();
    log('info', 'app', `fBox ${app.getVersion()} started (${process.platform}/${process.arch}, electron ${process.versions.electron})`);
    if (mcpStdioRequested()) startMcpStdio(registry);
    const selfTest = selfTestTarget();
    if (selfTest) await runSelfTest(registry, () => mainWindow, selfTest);
  }).catch((err) => {
    console.error('fBox failed to start', err);
    app.exit(1);
  });

  let quitting = false;
  app.on('before-quit', (event) => {
    if (quitting) return;
    quitting = true;
    event.preventDefault();
    void Promise.allSettled([projects.flush(), ...quitHandlers.map((h) => h())]).finally(() => app.quit());
  });
  app.on('window-all-closed', () => app.quit());
}

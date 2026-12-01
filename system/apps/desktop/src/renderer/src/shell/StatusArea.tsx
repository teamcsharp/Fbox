/**
 * Title-bar status area: strict-offline indicator plus model / device / services indicators.
 *
 * Indicators only appear when their data source exists — a registered tool or a bridge event that has
 * actually arrived. Nothing is shown for a subsystem that is not loaded (no placeholder data).
 * Feature packages can add richer indicators with registerStatusItem().
 */
import { memo, useEffect, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import { Bot, Globe, Server, Usb, WifiOff } from 'lucide-react';
import { cx, invokeTool, listStatusItems, openContextMenu, toast, useBridgeEvent, getBridge, useDialog } from '@fm1box/editor/ui';

type Tone = 'ok' | 'warn' | 'danger' | 'muted' | 'accent';

function Chip({ icon, text, tone, title, testId, onClick }: { icon: ReactNode; text: string; tone: Tone; title: string; testId: string; onClick?: (e: ReactMouseEvent<HTMLElement>) => void }) {
  const cls = cx('fm-status-chip', `is-${tone}`);
  const body = <>{icon}<span className="fm-ellipsis">{text}</span></>;
  return onClick
    ? <button type="button" className={cls} title={title} data-testid={testId} onClick={onClick}>{body}</button>
    : <span className={cls} title={title} data-testid={testId}>{body}</span>;
}

/** Names of the tools the main process has registered (fetched once; refreshed when the window regains focus). */
function useToolNames(): Set<string> | null {
  const [names, setNames] = useState<Set<string> | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () => {
      void getBridge().listTools().then((tools) => { if (alive) setNames(new Set(tools.map((t) => t.name))); }).catch(() => { if (alive) setNames(new Set()); });
    };
    load();
    window.addEventListener('focus', load);
    return () => { alive = false; window.removeEventListener('focus', load); };
  }, []);
  return names;
}

// ---------------------------------------------------------------------------------------------
// Strict offline
// ---------------------------------------------------------------------------------------------

interface PolicyView { offline: boolean; lanEnabled: boolean }

function OfflineIndicator({ available }: { available: boolean }) {
  const [policy, setPolicy] = useState<PolicyView | null>(null);
  const dialogOpen = useDialog((s) => !!s.open);
  useEffect(() => {
    if (!available) { setPolicy(null); return; }
    let alive = true;
    // Re-read whenever a dialog closes: the settings dialog can change the policy.
    void invokeTool<PolicyView>('policy.get', {}).then((r) => { if (alive) setPolicy(r.ok ? { offline: !!r.data.offline, lanEnabled: !!r.data.lanEnabled } : null); });
    return () => { alive = false; };
  }, [available, dialogOpen]);
  if (!policy) return null;

  const set = async (offline: boolean) => {
    const r = await invokeTool<PolicyView>('policy.set', { offline });
    if (!r.ok) { toast.error('Could not change strict offline mode', r.error.message); return; }
    setPolicy({ offline: !!r.data.offline, lanEnabled: !!r.data.lanEnabled });
    toast(offline ? 'Strict offline is on — no external data transmission' : 'Strict offline is off — network tools may be used after approval', { kind: offline ? 'ok' : 'warn' });
  };
  const openMenu = (e: ReactMouseEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    openContextMenu({ x: r.left, y: r.bottom + 2 }, [
      { id: 'offline-on', label: 'Strict offline: no external transmission', checked: policy.offline, onSelect: () => void set(true) },
      { id: 'offline-off', label: 'Allow network tools (downloads, catalogs)', checked: !policy.offline, onSelect: () => void set(false) },
    ], { minWidth: 280 });
  };
  return policy.offline
    ? <Chip icon={<WifiOff size={13} />} text="Strict offline" tone="ok" testId="status-offline" title="Strict offline is ON: every network tool is denied. Click to change." onClick={openMenu} />
    : <Chip icon={<Globe size={13} />} text={policy.lanEnabled ? 'Network + LAN allowed' : 'Network allowed'} tone="warn" testId="status-offline" title="Strict offline is OFF: network tools can run (the renderer itself never opens connections). Click to change." onClick={openMenu} />;
}

// ---------------------------------------------------------------------------------------------
// Services (payload of `service:status` is defined by @fm1box/runtime; read defensively)
// ---------------------------------------------------------------------------------------------

interface ServiceView { id: string; name: string; state: string }
function readServices(payload: unknown): ServiceView[] {
  const list = Array.isArray(payload) ? payload : payload && typeof payload === 'object' && Array.isArray((payload as { services?: unknown }).services) ? (payload as { services: unknown[] }).services : [payload];
  const out: ServiceView[] = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const s = item as { id?: unknown; name?: unknown; state?: unknown };
    if (typeof s.id === 'string' && typeof s.state === 'string') out.push({ id: s.id, name: typeof s.name === 'string' ? s.name : s.id, state: s.state });
  }
  return out;
}
const BAD_STATES = new Set(['failed', 'unhealthy', 'backoff']);
const UP_STATES = new Set(['running', 'external']);

function ServicesIndicator({ tool }: { tool: string | null }) {
  const [services, setServices] = useState<Record<string, ServiceView>>({});
  const merge = (list: ServiceView[]) => { if (list.length) setServices((prev) => { const next = { ...prev }; for (const s of list) next[s.id] = s; return next; }); };
  useBridgeEvent('service:status', (payload) => merge(readServices(payload)));
  useEffect(() => {
    if (!tool) return;
    let alive = true;
    void invokeTool(tool, {}).then((r) => { if (alive && r.ok) merge(readServices(r.data)); });
    return () => { alive = false; };
  }, [tool]);
  const list = Object.values(services);
  if (!list.length) return null;
  const bad = list.filter((s) => BAD_STATES.has(s.state));
  const up = list.filter((s) => UP_STATES.has(s.state));
  const tone: Tone = bad.length ? 'danger' : up.length ? 'ok' : 'muted';
  return (
    <Chip
      icon={<Server size={13} />}
      text={bad.length ? `${bad.length} service${bad.length === 1 ? '' : 's'} failing` : `${up.length}/${list.length} services`}
      tone={tone}
      testId="status-services"
      title={list.map((s) => `${s.name}: ${s.state}`).join('\n')}
    />
  );
}

// ---------------------------------------------------------------------------------------------
// Model and device (shown only when the owning package registered the status tool)
// ---------------------------------------------------------------------------------------------

function useToolStatus(tool: string | null, refreshOn: 'agent:event' | 'device:event'): Record<string, unknown> | null {
  const [data, setData] = useState<Record<string, unknown> | null>(null);
  const [tick, setTick] = useState(0);
  useBridgeEvent(refreshOn, (payload) => {
    // Only state-level events refresh the indicator; token streams must not cause a tool call per token.
    const type = payload && typeof payload === 'object' ? String((payload as { type?: unknown }).type ?? '') : '';
    if (refreshOn === 'device:event' || /status|model|state|ready|load/i.test(type)) setTick((t) => t + 1);
  });
  useEffect(() => {
    if (!tool) { setData(null); return; }
    let alive = true;
    const timer = setTimeout(() => {
      void invokeTool<Record<string, unknown>>(tool, {}).then((r) => { if (alive) setData(r.ok && r.data && typeof r.data === 'object' ? r.data : null); });
    }, tick === 0 ? 0 : 250);
    return () => { alive = false; clearTimeout(timer); };
  }, [tool, tick]);
  return data;
}
const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

function ModelIndicator({ tool }: { tool: string | null }) {
  const data = useToolStatus(tool, 'agent:event');
  if (!data) return null;
  const model = str(data.model) ?? str((data.active as { model?: unknown } | undefined)?.model);
  const state = str(data.state) ?? str(data.status);
  const tone: Tone = !model ? 'warn' : state && /error|fail|unavailable|offline/i.test(state) ? 'danger' : 'ok';
  return <Chip icon={<Bot size={13} />} text={model ?? 'No model'} tone={tone} testId="status-model" title={`Model: ${model ?? 'none selected'}${state ? `\nState: ${state}` : ''}${str(data.provider) ? `\nProvider: ${str(data.provider)}` : ''}`} />;
}

function DeviceIndicator({ tool }: { tool: string | null }) {
  const data = useToolStatus(tool, 'device:event');
  if (!data) return null;
  const connected = data.connected === true;
  const name = str(data.name) ?? str((data.device as { name?: unknown } | undefined)?.name);
  return <Chip icon={<Usb size={13} />} text={connected ? name ?? 'Device connected' : 'No device'} tone={connected ? 'ok' : 'muted'} testId="status-device" title={connected ? `Connected: ${name ?? 'unidentified device'}` : 'No FM-1 is connected'} />;
}

const pick = (names: Set<string> | null, candidates: string[]): string | null => (names ? candidates.find((c) => names.has(c)) ?? null : null);

export const StatusArea = memo(function StatusArea() {
  const tools = useToolNames();
  const items = listStatusItems();
  return (
    <div className="fm-status-area" data-testid="status-area">
      {items.map((item) => { const Item = item.component; return <Item key={item.id} />; })}
      <ModelIndicator tool={pick(tools, ['agent.status', 'model.status'])} />
      <DeviceIndicator tool={pick(tools, ['device.status', 'bridge.status'])} />
      <ServicesIndicator tool={pick(tools, ['services.list', 'services.status', 'service.list'])} />
      <OfflineIndicator available={!!tools?.has('policy.get')} />
    </div>
  );
});

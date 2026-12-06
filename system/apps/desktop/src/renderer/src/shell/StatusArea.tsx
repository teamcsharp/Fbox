/**
 * Title-bar status area: strict-offline indicator plus model / device / services indicators.
 *
 * Data sources are real tools, and an indicator only appears when its tool is registered:
 *   models   — agent.listProviders (+ agent:event kinds "providers" / "roles"; agent.listModels on click;
 *              opens dialog "agent.models" when a package registered it)
 *   device   — passive device.scan topology + device.identify on changes (+ flash lifecycle events)
 *   services — services.list (+ service:status)
 *   offline  — policy.get / policy.set
 * Nothing is shown for a subsystem that is not loaded (no placeholder data).
 * Feature packages can add richer indicators with registerStatusItem().
 */
import { memo, useEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import { Bot, Globe, Server, Usb, WifiOff } from 'lucide-react';
import { cx, getBridge, getDialog, invokeTool, listStatusItems, openContextMenu, toast, useBridgeEvent, useDialog, type MenuItem } from '@fm1box/editor/ui';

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
    : <Chip icon={<Globe size={13} />} text={policy.lanEnabled ? 'Network + LAN allowed' : 'Network allowed'} tone="warn" testId="status-offline" title="Strict offline is OFF: network tools and the isolated Hub browser can connect. Click to change." onClick={openMenu} />;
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
// Models: `agent.listProviders` (+ `agent:event` kinds "providers" / "roles"); details via `agent.listModels`
// ---------------------------------------------------------------------------------------------

interface ProviderView { id: string; label: string; state: string; models: number | null; reason: string | null }
interface RoleView { role: string; providerId: string; model: string }

function readProviders(payload: unknown): ProviderView[] {
  if (!Array.isArray(payload)) return [];
  const out: ProviderView[] = [];
  for (const item of payload) {
    if (!item || typeof item !== 'object') continue;
    const p = item as Record<string, unknown>;
    if (typeof p.id !== 'string') continue;
    out.push({
      id: p.id,
      label: typeof p.label === 'string' && p.label ? p.label : p.id,
      state: typeof p.state === 'string' ? p.state : 'unknown',
      models: typeof p.models === 'number' ? p.models : Array.isArray(p.models) ? p.models.length : null,
      reason: typeof p.reason === 'string' ? p.reason : null,
    });
  }
  return out;
}
function readRoles(payload: unknown): RoleView[] {
  if (!payload || typeof payload !== 'object') return [];
  const out: RoleView[] = [];
  for (const [role, slot] of Object.entries(payload as Record<string, unknown>)) {
    const s = slot as { providerId?: unknown; model?: unknown } | null;
    if (s && typeof s.providerId === 'string' && typeof s.model === 'string') out.push({ role, providerId: s.providerId, model: s.model });
  }
  return out;
}
const STATE_TONE: Record<string, Tone> = { reachable: 'ok', incompatible: 'warn', unauthorized: 'warn', offline: 'danger', unknown: 'muted' };

function ModelIndicator({ available, canListModels }: { available: boolean; canListModels: boolean }) {
  const [providers, setProviders] = useState<ProviderView[] | null>(null);
  const [roles, setRoles] = useState<RoleView[] | null>(null);
  const [tick, setTick] = useState(0);
  useBridgeEvent('agent:event', (payload) => {
    const e = payload as { kind?: unknown; providers?: unknown; roles?: unknown } | null;
    if (!e || typeof e !== 'object') return;
    // Only the two state-level kinds refresh the indicator; task / token streams never cause a tool call.
    if (e.kind === 'providers') { if (Array.isArray(e.providers)) setProviders(readProviders(e.providers)); else setTick((t) => t + 1); }
    else if (e.kind === 'roles') { setRoles(readRoles(e.roles)); setTick((t) => t + 1); }
  });
  useEffect(() => {
    if (!available) { setProviders(null); return; }
    let alive = true;
    void invokeTool('agent.listProviders', {}).then((r) => { if (alive) setProviders(r.ok ? readProviders(r.data) : null); });
    return () => { alive = false; };
  }, [available, tick]);
  if (!providers) return null;

  const reachable = providers.filter((p) => p.state === 'reachable');
  const modelCount = reachable.reduce((n, p) => n + (p.models ?? 0), 0);
  const coding = roles?.find((r) => r.role === 'coding') ?? roles?.[0] ?? null;
  const codingReachable = coding ? reachable.some((p) => p.id === coding.providerId) : false;
  let text: string, tone: Tone;
  if (providers.length === 0) { text = 'No model provider'; tone = 'warn'; }
  else if (coding) { text = coding.model; tone = codingReachable ? 'ok' : 'danger'; }
  else if (reachable.length === 0) {
    const worst = providers.find((p) => p.state === 'offline') ?? providers[0]!;
    text = providers.length === 1 ? `${worst.label}: ${worst.state}` : `0/${providers.length} providers`;
    tone = STATE_TONE[worst.state] ?? 'muted';
  } else {
    text = reachable.length === 1 && providers.length === 1 ? `${reachable[0]!.label} · ${modelCount} model${modelCount === 1 ? '' : 's'}` : `${reachable.length}/${providers.length} providers · ${modelCount} models`;
    tone = modelCount > 0 ? 'ok' : 'warn';
  }
  const title = [
    providers.length === 0 ? 'No model provider is configured. Conventional editing does not need one.' : 'Model providers:',
    ...providers.map((p) => `  ${p.label}: ${p.state}${p.models !== null ? ` · ${p.models} models` : ''}${p.reason ? ` — ${p.reason}` : ''}`),
    ...(roles?.length ? ['Roles:', ...roles.map((r) => `  ${r.role}: ${r.model} (${r.providerId})`)] : []),
    'Click for details.',
  ].join('\n');

  const onClick = async (e: ReactMouseEvent<HTMLElement>) => {
    if (getDialog('agent.models')) { useDialog.getState().show('agent.models'); return; }
    const r = e.currentTarget.getBoundingClientRect();
    const at = { x: r.left, y: r.bottom + 2 };
    const items: MenuItem[] = [];
    if (providers.length === 0) items.push({ label: 'No model provider is configured', disabled: true });
    for (const p of providers) {
      if (items.length) items.push({ separator: true });
      items.push({ label: `${p.label} — ${p.state}${p.models !== null ? ` · ${p.models} models` : ''}`, disabled: true });
      if (p.state !== 'reachable' || !canListModels) { if (p.reason) items.push({ label: p.reason, disabled: true }); continue; }
      const listed = await invokeTool<{ total: number; models: { id?: string; name?: string }[] }>('agent.listModels', { providerId: p.id, limit: 12 });
      if (!listed.ok) { items.push({ label: `Models unavailable: ${listed.error.message}`, disabled: true }); continue; }
      for (const m of listed.data.models) {
        const id = m.id ?? m.name ?? '(unnamed)';
        const used = roles?.filter((role) => role.providerId === p.id && role.model === id).map((role) => role.role) ?? [];
        items.push({ label: id, shortcut: used.join(', ') || undefined, checked: used.length > 0, disabled: true });
      }
      if (listed.data.total > listed.data.models.length) items.push({ label: `… ${listed.data.total - listed.data.models.length} more`, disabled: true });
    }
    openContextMenu(at, items, { minWidth: 280 });
  };
  return <Chip icon={<Bot size={13} />} text={text} tone={tone} testId="status-model" title={title} onClick={(e) => void onClick(e)} />;
}

// ---------------------------------------------------------------------------------------------
// Device (`device.status`, refreshed by `device:event`) — hidden until the bridge package registers the tool
// ---------------------------------------------------------------------------------------------

const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

/** Detect MIDI topology at startup and every three seconds; identify on change only, pause during flashing, and expose Hub/update/rescan actions. Candidate ports are never labeled confirmed devices without an identity reply. */
function DeviceIndicator({ available }: { available: boolean }) {
  const [data, setData] = useState<Record<string, unknown> | null>(null);
  const [tick, setTick] = useState(0);
  const flashing=useRef(false);
  useBridgeEvent('device:event', (event) => {const e=event as {type?:string;simulated?:boolean};if(e.simulated)return;if(e.type==='flash-starting')flashing.current=true;if(e.type==='flash-finished'){flashing.current=false;setTick(t=>t+1);}});
  useEffect(() => {
    if (!available) { setData(null); return; }
    let alive = true,busy=false,signature:string|null=null;
    /** Enumerate ports without MIDI writes; issue one read-only identity query only for new topology or a user rescan. */
    const scan=async()=>{if(busy||flashing.current)return;busy=true;try{
      const result=await invokeTool<{candidates:Array<{midiInputId:string;midiOutputId:string;portName:string}>}>('device.scan',{});
      if(!alive)return;if(!result.ok){setData({error:result.error.message});return;}
      const next=JSON.stringify(result.data.candidates);if(next===signature)return;
      if(signature!==null&&!document.hasFocus()&&result.data.candidates.length)return;
      signature=next;if(!result.data.candidates.length){setData({});return;}
      setData({candidates:result.data.candidates.length,checking:true});
      const identified=await invokeTool<Record<string,unknown>>('device.identify',{});
      if(alive)setData(identified.ok?{...identified.data,candidates:result.data.candidates.length}:{candidates:result.data.candidates.length,error:identified.error.message});
    }finally{busy=false;}};
    void scan();const timer=setInterval(()=>void scan(),3000);
    window.addEventListener('focus',scan);
    return () => { alive = false; clearInterval(timer);window.removeEventListener('focus',scan); };
  }, [available, tick]);
  if (!available) return null;
  const connected=!!str(data?.identity),name=str(data?.firmwareName)??str(data?.identity),candidate=Number(data?.candidates??0)>0;
  const text=connected?`FM-1: ${name}`:!data||data.checking?'Detecting FM-1…':candidate?'MIDI device (unidentified)':data.error?'Device scan unavailable':'No device';
  /** Open the actual Hub installer or the native cached-file updater; neither menu action automatically flashes. */
  const menu=(event:ReactMouseEvent<HTMLElement>)=>{const box=event.currentTarget.getBoundingClientRect();openContextMenu({x:box.left,y:box.bottom+2},[
    {id:'device-hub',label:'Choose firmware on The Firmware Hub…',onSelect:()=>{void invokeTool('hub.portal.open',{}).then(result=>{if(!result.ok)toast.error('Firmware Hub could not open',result.error.message);});}},
    {id:'device-flash',label:'Flash downloaded / local firmware…',onSelect:()=>useDialog.getState().show('bridge.flash',{})},
    {id:'device-rescan',label:'Rescan connected FM-1',disabled:flashing.current,onSelect:()=>setTick(t=>t+1)}
  ]);};
  return <Chip icon={<Usb size={13}/>} text={text} tone={connected?'ok':candidate||data?.error?'warn':'muted'} testId="status-device" title={`${connected?`Connected: ${name}`:str(data?.error)??text}. Automatically checks connection changes. Click to choose firmware on the Hub, flash a local package or rescan.`} onClick={menu}/>;
}

/**
 * The title-bar status chips: feature status items, then models, device, services and strict offline —
 * each only when its tool is registered. The offline chip opens a menu that switches strict-offline mode
 * through `policy.set` (an operator-only tool). The tool list is re-read whenever the window regains focus.
 */
export const StatusArea = memo(function StatusArea() {
  const tools = useToolNames();
  const items = listStatusItems();
  return (
    <div className="fm-status-area" data-testid="status-area">
      {items.map((item) => { const Item = item.component; return <Item key={item.id} />; })}
      <ModelIndicator available={!!tools?.has('agent.listProviders')} canListModels={!!tools?.has('agent.listModels')} />
      <DeviceIndicator available={!!tools?.has('device.scan')&&!!tools?.has('device.identify')} />
      <ServicesIndicator tool={tools?.has('services.list') ? 'services.list' : null} />
      <OfflineIndicator available={!!tools?.has('policy.get')} />
    </div>
  );
});

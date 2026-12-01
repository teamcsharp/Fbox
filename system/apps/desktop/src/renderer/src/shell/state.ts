/**
 * Shell state (zustand). Components subscribe with narrow selectors so that typing, dragging and
 * project edits never re-render the whole application.
 */
import { create } from 'zustand';
import type { ApprovalRequest } from '@fm1box/tools';
import type { WorkspaceId } from '@fm1box/editor/ui';

export interface WorkspaceInfo { id: WorkspaceId; label: string; description: string }

/** Order defines Ctrl+1..7. */
export const WORKSPACES: readonly WorkspaceInfo[] = [
  { id: 'instruments', label: 'Instruments', description: 'Instrument library, presets and sound design' },
  { id: 'screens', label: 'Screens', description: 'Pixel-accurate screen and widget editing' },
  { id: 'dsp', label: 'DSP', description: 'Node-based DSP graph editing' },
  { id: 'motion', label: 'Motion', description: 'Screen flow, transitions and timeline' },
  { id: 'anatomy', label: 'Anatomy', description: 'Firmware dissection, documentation and comparison' },
  { id: 'testing', label: 'Testing', description: 'Emulator, MIDI / audio tests and evidence' },
  { id: 'deployment', label: 'Deployment', description: 'Builds, packages, device backup and flashing' },
];

const WORKSPACE_KEY = 'fm1box.workspace';
const RECENT_KEY = 'fm1box.recentProjects';

export function readStored<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? fallback : (JSON.parse(raw) as T);
  } catch { return fallback; }
}
export function writeStored(key: string, value: unknown): void {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage unavailable: layout simply does not persist */ }
}
export function removeStored(key: string): void {
  try { localStorage.removeItem(key); } catch { /* ignore */ }
}

function initialWorkspace(): WorkspaceId {
  const stored = readStored<string>(WORKSPACE_KEY, 'screens');
  return (WORKSPACES.find((w) => w.id === stored)?.id ?? 'screens') as WorkspaceId;
}

export interface RecentProject { name: string; path: string; openedAt: string }

export interface PendingApproval { id: string; request: ApprovalRequest; receivedAt: number }

export interface ShellState {
  /** The project mirror has connected (first project.get answered). */
  ready: boolean;
  bootError: string | null;
  workspace: WorkspaceId;
  paletteOpen: boolean;
  /** The mirror has changes that have not been confirmed written to disk. */
  dirty: boolean;
  saveError: string | null;
  recent: RecentProject[];
  approvals: PendingApproval[];
  setReady: (ready: boolean, error?: string | null) => void;
  setWorkspace: (id: WorkspaceId) => void;
  setPaletteOpen: (open: boolean) => void;
  setDirty: (dirty: boolean, error?: string | null) => void;
  addRecent: (p: { name: string; path: string }) => void;
  removeRecent: (path: string) => void;
  pushApproval: (a: PendingApproval) => void;
  resolveApproval: (id: string) => void;
}

export const useShell = create<ShellState>((set) => ({
  ready: false,
  bootError: null,
  workspace: initialWorkspace(),
  paletteOpen: false,
  dirty: false,
  saveError: null,
  recent: readStored<RecentProject[]>(RECENT_KEY, []).filter((r) => r && typeof r.path === 'string').slice(0, 8),
  approvals: [],
  setReady: (ready, error = null) => set({ ready, bootError: error }),
  setWorkspace: (id) => { writeStored(WORKSPACE_KEY, id); set({ workspace: id }); },
  setPaletteOpen: (open) => set({ paletteOpen: open }),
  setDirty: (dirty, error = null) => set((s) => (s.dirty === dirty && s.saveError === error ? s : { dirty, saveError: error })),
  addRecent: (p) => set((s) => {
    const recent = [{ ...p, openedAt: new Date().toISOString() }, ...s.recent.filter((r) => r.path !== p.path)].slice(0, 8);
    writeStored(RECENT_KEY, recent);
    return { recent };
  }),
  removeRecent: (path) => set((s) => {
    const recent = s.recent.filter((r) => r.path !== path);
    writeStored(RECENT_KEY, recent);
    return { recent };
  }),
  pushApproval: (a) => set((s) => (s.approvals.some((x) => x.id === a.id) ? s : { approvals: [...s.approvals, a] })),
  resolveApproval: (id) => set((s) => ({ approvals: s.approvals.filter((a) => a.id !== id) })),
}));

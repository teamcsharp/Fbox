/**
 * Shell extension points that are not panels or dialogs:
 *   - registerStatusItem(): a small component in the title-bar status area (model, device, services …)
 *   - usePanelVisible(): lets a heavy panel pause work while its dock tab is hidden
 */
import { createContext, useContext, type ComponentType } from 'react';

export interface StatusItemDef {
  /** Stable id, "<package>.<item>". */
  id: string;
  component: ComponentType;
  /** Lower comes first (left). Default 100. */
  order?: number;
}
const statusItems = new Map<string, StatusItemDef>();
/** Contribute an indicator to the status area. Render `null` from the component to hide it. */
export function registerStatusItem(def: StatusItemDef): void {
  statusItems.set(def.id, def);
}
export function listStatusItems(): StatusItemDef[] {
  return [...statusItems.values()].sort((a, b) => (a.order ?? 100) - (b.order ?? 100));
}

/** True while the dock tab that contains the calling panel is the visible tab of its group. */
export const PanelVisibleContext = createContext(true);
export function usePanelVisible(): boolean {
  return useContext(PanelVisibleContext);
}

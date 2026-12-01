/**
 * Shell extension points that are not panels or dialogs:
 *   - registerStatusItem(): a small component in the title-bar status area (model, device, services …)
 *   - usePanelVisible(): lets a heavy panel pause work while its dock tab is hidden
 */
import { createContext, useContext, type ComponentType } from 'react';

/** A status-area indicator contributed by a package (see {@link registerStatusItem}). */
export interface StatusItemDef {
  /** Stable id, "<package>.<item>". Re-registering an id replaces the item. */
  id: string;
  /** Rendered without props; should be small (an icon + short text with a `title` tooltip). */
  component: ComponentType;
  /** Lower comes first (left). Default 100. */
  order?: number;
}
const statusItems = new Map<string, StatusItemDef>();
/** Contribute an indicator to the status area. Render `null` from the component to hide it. */
export function registerStatusItem(def: StatusItemDef): void {
  statusItems.set(def.id, def);
}
/** Registered status items sorted by `order` (default 100), left to right. */
export function listStatusItems(): StatusItemDef[] {
  return [...statusItems.values()].sort((a, b) => (a.order ?? 100) - (b.order ?? 100));
}

/** True while the dock tab that contains the calling panel is the visible tab of its group. */
export const PanelVisibleContext = createContext(true);
/**
 * React hook: false while the panel's dock tab is hidden behind another tab, so heavy panels can pause
 * animation frames, polling or audio. True outside a dock (default context value).
 */
export function usePanelVisible(): boolean {
  return useContext(PanelVisibleContext);
}

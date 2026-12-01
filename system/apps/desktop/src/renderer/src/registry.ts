/**
 * Feature registration — the ONE place where feature packages are plugged into the shell.
 *
 * Each feature package exports `register<Pkg>Ui()` from `@fm1box/<pkg>/ui`. That function calls the kit
 * registries from `@fm1box/editor/ui` (registerPanel, registerDialog, registerInspector,
 * registerResourceBar, registerWorkbenchTab, registerCommand / registerShortcut, registerStatusItem).
 * The shell picks up whatever is registered; it works with nothing registered.
 *
 * To plug a package in: add ONE import and ONE entry to FEATURE_UI below. Nothing else changes.
 */

// ═══════════════════════════════════════════════════════════════════════════════════════════════
// FEATURE PACKAGES — add one import per package here …
// ═══════════════════════════════════════════════════════════════════════════════════════════════
// import { registerCanvasUi } from '@fm1box/canvas/ui';
// import { registerMotionUi } from '@fm1box/motion/ui';
// import { registerInstrumentsUi } from '@fm1box/instruments/ui';
// import { registerHubUi } from '@fm1box/hub/ui';
// import { registerAgentUi } from '@fm1box/agent/ui';
// import { registerRuntimeUi } from '@fm1box/runtime/ui';
// import { registerTwinUi } from '@fm1box/twin/ui';
// import { registerBudgetUi } from '@fm1box/budget/ui';
// import { registerSdkUi } from '@fm1box/sdk/ui';
// import { registerAnatomyUi } from '@fm1box/anatomy/ui';
// import { registerComposerUi } from '@fm1box/composer/ui';
// import { registerBridgeUi } from '@fm1box/bridge/ui';

// ═══════════════════════════════════════════════════════════════════════════════════════════════
// … and one entry per package here: [name shown in the log, register function]
// ═══════════════════════════════════════════════════════════════════════════════════════════════
export const FEATURE_UI: readonly (readonly [name: string, register: () => void])[] = [
  // ['canvas', registerCanvasUi],
  // ['motion', registerMotionUi],
  // ['instruments', registerInstrumentsUi],
  // ['hub', registerHubUi],
  // ['agent', registerAgentUi],
  // ['runtime', registerRuntimeUi],
  // ['twin', registerTwinUi],
  // ['budget', registerBudgetUi],
  // ['sdk', registerSdkUi],
  // ['anatomy', registerAnatomyUi],
  // ['composer', registerComposerUi],
  // ['bridge', registerBridgeUi],
];
// ═══════════════════════════════════════════════════════════════════════════════════════════════

export interface FeatureRegistration { name: string; ok: boolean; error?: string }

/** Register every feature UI. A package that throws is reported and skipped; the shell keeps working. */
export function registerFeatures(): FeatureRegistration[] {
  const results: FeatureRegistration[] = [];
  for (const [name, register] of FEATURE_UI) {
    try {
      register();
      results.push({ name, ok: true });
    } catch (err) {
      console.error(`Feature UI "${name}" failed to register`, err);
      results.push({ name, ok: false, error: String((err as Error)?.message ?? err) });
    }
  }
  return results;
}

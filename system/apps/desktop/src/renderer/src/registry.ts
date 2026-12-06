/**
 * Feature registration — the ONE place where feature packages are plugged into the shell.
 *
 * Each feature package exports from `@fm1box/<pkg>/ui`:
 *   - `register<Pkg>Ui()` — calls the kit registries in `@fm1box/editor/ui` (registerPanel, registerDialog,
 *     registerInspector, registerResourceBar, registerWorkbenchTab, registerCommand / registerShortcut,
 *     registerStatusItem, registerRendererService);
 *   - optionally `<pkg>Css` — its stylesheet as a string. The shell injects it once into
 *     `<style data-fm-pkg="<name>">` (permitted by the CSP: style-src 'self' 'unsafe-inline').
 *
 * To plug a package in: add ONE import and ONE entry `[name, registerFn, cssString?]` to FEATURE_UI.
 * A package that throws while registering is reported in the Log panel and skipped; the shell and the
 * other packages keep working.
 */
import { appendLog } from './shell/logStore';
import {createProject} from './shell/projectActions';
import {registerPipUi} from './pip-state';
import {registerMusicUi} from './MusicWorkbench';

/** Connect cached starter creation to the shell's temporary-project, background analysis and Twin boot lifecycle. */
function registerDesktopTwin():void {registerTwinUi({createSourceProject:createProject});}

// ═══════════════════════════════════════════════════════════════════════════════════════════════
// FEATURE PACKAGES — one import per package …
// ═══════════════════════════════════════════════════════════════════════════════════════════════
import { registerBudgetUi, budgetCss } from '@fm1box/budget/ui';
import { registerRuntimeUi, runtimeCss } from '@fm1box/runtime/ui';
import { registerCanvasUi, canvasCss } from '@fm1box/canvas/ui';
import { registerMotionUi, motionCss } from '@fm1box/motion/ui';
import { registerInstrumentsUi, instrumentsCss } from '@fm1box/instruments/ui';
import { registerHubUi, hubCss } from '@fm1box/hub/ui';
import { registerAgentUi, agentCss } from '@fm1box/agent/ui';
import { registerTwinUi, twinCss } from '@fm1box/twin/ui';
import { registerSdkUi, sdkCss } from '@fm1box/sdk/ui';
import { registerAnatomyUi, anatomyCss } from '@fm1box/anatomy/ui';
import { registerComposerUi, composerCss } from '@fm1box/composer/ui';
import { registerBridgeUi, bridgeCss } from '@fm1box/bridge/ui';
import { registerBlenderUi, blenderCss } from '@fm1box/blender/ui';
import { registerDocsUi, docsCss } from '@fm1box/docs/ui';

/** One pluggable feature package: its name (also the `data-fm-pkg` of its stylesheet), its `register<Pkg>Ui` function and optional CSS text. */
export type FeatureEntry = readonly [name: string, register: () => void, css?: string];

// ═══════════════════════════════════════════════════════════════════════════════════════════════
// … and one entry per package: [name, register function, css string (optional)]
// ═══════════════════════════════════════════════════════════════════════════════════════════════
/** The feature packages the shell loads, in registration order (every feature package is plugged in). */
export const FEATURE_UI: readonly FeatureEntry[] = [
  ['music',registerMusicUi],
  ['pip',registerPipUi],
  ['budget', registerBudgetUi, budgetCss],
  ['runtime', registerRuntimeUi, runtimeCss],
  ['canvas', registerCanvasUi, canvasCss],
  ['motion', registerMotionUi, motionCss],
  ['instruments', registerInstrumentsUi, instrumentsCss],
  ['hub', registerHubUi, hubCss],
  ['agent', registerAgentUi, agentCss],
  ['twin', registerDesktopTwin, twinCss],
  ['sdk', registerSdkUi, sdkCss],
  ['anatomy', registerAnatomyUi, anatomyCss],
  ['composer', registerComposerUi, composerCss],
  ['bridge', registerBridgeUi, bridgeCss],
  ['blender', registerBlenderUi, blenderCss],
  ['docs', registerDocsUi, docsCss],
];
// ═══════════════════════════════════════════════════════════════════════════════════════════════

/** Result of registering one feature package; `error` is the message when it threw and was skipped. */
export interface FeatureRegistration { name: string; ok: boolean; error?: string }

/** Inject a package stylesheet once. Re-registration (hot reload) replaces the text instead of adding a second element. */
export function injectPackageCss(name: string, css: string): void {
  let el: HTMLStyleElement | null = null;
  for (const candidate of document.head.querySelectorAll<HTMLStyleElement>('style[data-fm-pkg]')) {
    if (candidate.dataset.fmPkg === name) { el = candidate; break; }
  }
  if (!el) {
    el = document.createElement('style');
    el.dataset.fmPkg = name;
    document.head.appendChild(el);
  }
  if (el.textContent !== css) el.textContent = css;
}

/** Register every feature UI. One broken package can never blank the app: it is logged and skipped. */
export function registerFeatures(entries: readonly FeatureEntry[] = FEATURE_UI): FeatureRegistration[] {
  const results: FeatureRegistration[] = [];
  const at = () => new Date().toISOString();
  for (const [name, register, css] of entries) {
    try {
      if (typeof register !== 'function') throw new Error('the package does not export its register function');
      register();
      // Styles only after a successful registration, so a half-loaded package leaves nothing behind.
      if (typeof css === 'string' && css.trim()) injectPackageCss(name, css);
      results.push({ name, ok: true });
    } catch (err) {
      const error = String((err as Error)?.message ?? err);
      results.push({ name, ok: false, error });
      appendLog({ at: at(), level: 'error', scope: 'shell', message: `Feature UI "${name}" failed to register and was skipped: ${error}` });
    }
  }
  const loaded = results.filter((r) => r.ok).map((r) => r.name);
  appendLog({
    at: at(), level: 'info', scope: 'shell',
    message: loaded.length ? `Feature UI loaded: ${loaded.join(', ')}` : 'No feature UI packages are registered; the shell is running on its built-in panels.',
  });
  return results;
}

/**
 * @fm1box/runtime — first-run setup, system detection, dependency provisioning, service discovery /
 * supervision and settings (pure part: types and logic; no node:, no DOM, no React).
 *
 *   netclass  — IP classification, the offline/LAN gate rule, bounded subnet probe plan, mDNS codec
 *   settings  — versioned zod settings schema, migration, patching, secret redaction
 *   system    — SystemInfo model (every value a Fact {value, source}) and OS-command parsers
 *   deps      — dependency reports and found / missing / outdated / incompatible classification
 *   catalog   — bundled model catalog + Ollama release data, model selection, provisioning plan
 *   lan       — endpoint probe contract implemented by @fm1box/agent (ProbeEndpoint, PullModel)
 *   services  — service status, backoff, download progress, provisioning job and audit log shapes
 *   wizard    — setup wizard state machine, smoke test, diagnostics bundle, uninstall plan
 *
 * Main-process services live in `@fm1box/runtime/node`, React UI in `@fm1box/runtime/ui`.
 */
export const PACKAGE = '@fm1box/runtime';

export * from './netclass';
export * from './settings';
export * from './system';
export * from './deps';
export * from './catalog';
export * from './lan';
export * from './services';
export * from './wizard';

/**
 * @fm1box/composer — the Firmware Composer (mandate §11, OP-10): extract elements of several firmwares, plan their
 * transitive dependencies and host requirements, resolve conflicts, generate adapters and compose a new firmware.
 * Pure entry: no node:, no DOM, no React.
 *
 *   model      extraction plans, compositions (project.settings.composer), conflicts, verification records
 *   licence    licence families, combination rules and conflicts (docs/licenses.md)
 *   world      what external names mean per API world; the adapter library
 *   extract    planExtraction: closure, boundary, files / ranges, licences, budget, verdict
 *   compose    analyzeComposition: symbols, audio / LCD owners, control table, storage, budget, licences
 *   adapters   C generation: copied-source assembly, per-element adapters, the composer host
 *   fetables   TypeScript port of Felucca-Engines tools/gen_engine_tables.py (MIT)
 *
 * The service and the tools are in `@fm1box/composer/node`, the panels in `@fm1box/composer/ui`.
 */
/** Package name (for logs and registration origins). */
export const PACKAGE = '@fm1box/composer';

export * from './model.ts';
export * from './licence.ts';
export * from './world.ts';
export * from './extract.ts';
export * from './compose.ts';
export * from './adapters.ts';
export * from './fetables.ts';
export * from './starters.ts';

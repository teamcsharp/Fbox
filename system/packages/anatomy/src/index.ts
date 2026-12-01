/**
 * @fm1box/anatomy — firmware dissection and knowledge generation (pure entry: no node:, no DOM, no React).
 *
 *   model       entities, evidence, capabilities, summaries, knowledge cards
 *   cscan       tolerant C declaration scanner
 *   source      source-tree analysis (inventory, include graph, call graph, build facts, licences), incremental
 *   disasm      pi32v2 disassembler binding (fm1box_anatomy.wasm)
 *   binary      region map, strings, function discovery, cross-references, asset carving, version diff
 *   semantic    extractors per API world + generic heuristics, runtime observations, open questions
 *   capability  the five separate capability findings
 *   cards       ≤120-word retrieval cards + MiniSearch index
 *   matrix      per-release capability matrix + Markdown rendering
 *   reconstruct mapping of source entities into the project model
 *   ghidra      optional Ghidra headless integration (command line, exporter script, output parser)
 *   uistudy     widget study (OP-10): drawing primitives learned from the tree, UI elements, canvas mapping plan
 *
 * The service, the worker and the tools are in `@fm1box/anatomy/node`; panels in `@fm1box/anatomy/ui`.
 */
export const PACKAGE = '@fm1box/anatomy';

export * from './model.ts';
export * from './cscan.ts';
export * from './source.ts';
export * from './disasm.ts';
export * from './binary.ts';
export * from './semantic.ts';
export * from './capability.ts';
export * from './cards.ts';
export * from './matrix.ts';
export * from './reconstruct.ts';
export * from './ghidra.ts';
export * from './uistudy.ts';
export { encodePng } from './png.ts';

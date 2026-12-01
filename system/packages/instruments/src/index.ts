/**
 * @fm1box/instruments — the instrument / DSP layer (pure, isomorphic part).
 *
 *   kernels      single-source DSP kernels in the FM1box kernel language (lang, kernels, library)
 *   back ends    generated TypeScript (generated/kernels), IR interpreter (interp), C99 (gen-c, emit-c)
 *   graphs       compileGraph / validateGraph -> Plan; GraphProcessor (real-time VM); emitGraphC (target C)
 *   offline      renderGraph, encodeWav, analyzeAudio, compareAudio
 *   catalogue    component manifests, built-in instruments, official / community engine inventory
 */

/** npm name of this package (the same string the tools are registered under). */
export const PACKAGE = '@fm1box/instruments';

export * from './lang';
export * from './runtime';
export * from './tables';
export { KERNEL_SOURCES, KERNEL_CATEGORIES, LIBRARY_SOURCE } from './kernels';
export { builtinKernels, getBuiltinKernel, getLibrary } from './library';
export { checkCustomKernel, CustomKernelSchema, KernelSet, type CustomKernelInput } from './registry';
export { GENERATED_KERNELS } from './generated/kernels';
export { interpretKernel, KernelRuntimeError } from './interp';
export { generateTsModule } from './gen-ts';
export { emitDspLibrary, cFloat, stateBytes, type DspLibraryC } from './gen-c';
export { generateKernelFiles } from './gen-files';
export * from './instance';
export * from './compiler';
export * from './processor';
export * from './emit-c';
export * from './analysis';
export * from './render';
export * from './manifest';
export * from './official';
export * from './patches';
export * from './catalog';
export * from './commands';

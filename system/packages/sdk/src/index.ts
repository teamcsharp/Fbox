/**
 * @fm1box/sdk — toolchains, reproducible firmware builds, packaging, binary inspection (pure entry: no node:, DOM or React).
 *
 *   toolchains    declarative toolchain manifest, hash contracts, status / remediation, archive path guard
 *   lzma          raw LZMA1 decoder, sha1, crc32          (used to unpack the vendor installer without running it)
 *   innosetup     Inno Setup 5.5.7 payload reader
 *   elf           ELF32 reader (pi32v2, e_machine 241)
 *   linkmap       GNU ld / ld.lld map parser, size attribution by category / object / symbol
 *   fwpack        ELF -> app image, update-loader wrapper, flash images (community and official layouts)
 *   flashlayout   physical flash map from an image directory + hardware profile, image diff by region
 *   diagnostics   clang / ld output -> structured diagnostics with hints, -MD dependency files
 *   plan          explicit build plans (reference firmwares and FM1box projects)
 *   project       FM1box project -> generated sources (editors' emitters + bindings) -> build plan (felucca-bsp, MPL-2.0)
 *   measure       measured sizes of a build in the shape of budget.recordBuild
 *
 * `./node` runs toolchains and builds and registers the tools; `./ui` has the Deployment Explorer and Build Log.
 */
export const PACKAGE = '@fm1box/sdk';

export * from './toolchains';
export * from './lzma';
export * from './innosetup';
export * from './elf';
export * from './linkmap';
export * from './fwpack';
export * from './flashlayout';
export * from './diagnostics';
export * from './plan';
export * from './project';
export * from './measure';

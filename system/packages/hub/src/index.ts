/**
 * @fm1box/hub — firmware acquisition (pure entry: no node:, no DOM, no React).
 *
 *   fwsc      `.fwsc` package codec (parse / build / flash image decode) — used by anatomy, twin, sdk, bridge
 *   model     FirmwareRecord and friends
 *   catalog   normalisers for every source listing
 *   sources   FirmwareSource adapters, GitHub client, fetch limiter
 *   search    MiniSearch catalogue index with filters
 *   docs      Markdown outline, section diff, documentation comparison
 *   safety    content sniffing, archive path safety, bounded zip reader
 */
export const PACKAGE = '@fm1box/hub';

export * from './fwsc';
export * from './model';
export * from './catalog';
export * from './sources';
export * from './search';
export * from './docs';
export * from './safety';
export * from './media';

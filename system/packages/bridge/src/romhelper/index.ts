/**
 * @fm1box/bridge/romhelper — TypeScript side of the read-only mask-ROM helper `fm1box-usb`
 * (docs/device-io-design.md §4-5). Pure entry: no `node:` module, no DOM.
 *
 *   protocol   JSON-lines protocol: constants, zod schemas for every helper line, error codes
 *   errors     RomHelperError, helper-code mapping, per-OS operator guidance
 *   client     HelperClient over any LineChannel (untrusted output, serial queue, no retries)
 *   consent    single-use consent ticket for running the RAM loader, fixed consent texts
 *   transport  HelperRomTransport: the bridge's RomTransport, read-only by construction
 *   dumpmap    raw 1 MiB dump: region classification, sector difference map, report redaction
 *
 * Node-only parts (supervisor, loader store, tools) are in ./node; the dialog is in ./ui.
 */
export * from './protocol';
export * from './errors';
export * from './client';
export * from './consent';
export * from './transport';
export * from './dumpmap';

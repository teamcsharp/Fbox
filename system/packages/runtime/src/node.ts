/**
 * @fm1box/runtime/node — main-process services (fs, child_process, net). Never imports `electron`:
 * safeStorage, app paths, dialogs and renderer events are injected through `RuntimeHost`.
 *
 *   const service = createRuntimeService(host, { probeEndpoint, pullModel, smokeChecks, knownUsbDevices });
 *   await service.init();
 *   registerRuntimeTools(registry, service);
 *   // every other package performs HTTP only through service.net.fetch(url, init, { purpose })
 */
export * from './node/exec';
export * from './node/detect';
export * from './node/discover';
export * from './node/settings-store';
export * from './node/gateway';
export * from './node/lan-node';
export * from './node/download';
export * from './node/provision';
export * from './node/supervisor';
export * from './node/service';
export * from './node/tools';
export * from './node/smoke';

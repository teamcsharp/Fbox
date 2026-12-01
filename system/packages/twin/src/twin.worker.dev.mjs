// Development/test bootstrap: install the TypeScript source hooks, then run the worker from source.
// Not used by the packaged app (the worker is bundled there).
import './dev-loader.mjs';
await import('./twin.worker.ts');

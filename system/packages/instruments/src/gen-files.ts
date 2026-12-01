/**
 * The files derived from the single-source kernel definitions. `scripts/gen-kernels.ts` writes them;
 * a unit test fails when the checked-in copies are stale.
 */
import { KERNEL_SOURCES, LIBRARY_SOURCE } from './kernels';
import { compileKernel, compileLibrary } from './lang';
import { emitDspLibrary } from './gen-c';
import { generateTsModule } from './gen-ts';
import { kernelTables } from './tables';

/** Paths are relative to packages/instruments/. */
export function generateKernelFiles(): Record<string, string> {
  const lib = compileLibrary(LIBRARY_SOURCE, kernelTables());
  const kernels = KERNEL_SOURCES.map((k) => compileKernel(k, lib));
  const c = emitDspLibrary(lib, kernels);
  return {
    'src/generated/kernels.ts': generateTsModule(lib, kernels),
    'native/fm1box_dsp.h': c.header,
    'native/fm1box_dsp.c': c.source,
  };
}

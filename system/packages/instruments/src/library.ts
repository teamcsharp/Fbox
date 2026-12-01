/**
 * The built-in kernel library, parsed and type-checked once (lazily). Dependency-free (no zod) so the
 * audio worklet bundle can use it.
 */
import { KERNEL_SOURCES, LIBRARY_SOURCE } from './kernels';
import { compileKernel, compileLibrary, type CheckedKernel, type Library } from './lang';
import { kernelTables } from './tables';

let library: Library | null = null;
let builtins: Map<string, CheckedKernel> | null = null;

/** The checked FKL library (pure functions + lookup tables), compiled on first use and cached. Throws KernelError if the built-in library source is invalid. */
export function getLibrary(): Library {
  library ??= compileLibrary(LIBRARY_SOURCE, kernelTables());
  return library;
}

function load(): Map<string, CheckedKernel> {
  if (!builtins) {
    const lib = getLibrary();
    builtins = new Map(KERNEL_SOURCES.map((src) => [src.id, compileKernel(src, lib)]));
  }
  return builtins;
}

/** All built-in kernels in definition order. */
export function builtinKernels(): CheckedKernel[] {
  return [...load().values()];
}
/** The checked built-in kernel with this id, or undefined (custom kernels are resolved by `KernelSet`). */
export function getBuiltinKernel(id: string): CheckedKernel | undefined {
  return load().get(id);
}


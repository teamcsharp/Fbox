/**
 * Kernel registry: the built-in kernels (parsed and type-checked once, lazily) plus validation of
 * user-defined "custom DSP" kernels written in FKL at runtime.
 */
import { z } from 'zod';
import { compileKernel, KernelError, type CheckedKernel, type KernelSource } from './lang';
import { builtinKernels, getBuiltinKernel, getLibrary } from './library';

// Re-exported for convenience; documented at their origin (library.ts).
export { builtinKernels, getBuiltinKernel, getLibrary } from './library';

const Port = z.object({
  id: z.string(), kind: z.enum(['audio', 'control', 'event']), name: z.string().optional(), required: z.boolean().optional(),
  default: z.number().optional(), description: z.string().optional(),
});
const Param = z.object({
  id: z.string(), name: z.string(), type: z.enum(['float', 'int', 'bool', 'enum']).optional(), min: z.number(), max: z.number(),
  default: z.number(), step: z.number().optional(), unit: z.string().optional(), curve: z.enum(['linear', 'log', 'exp']).optional(),
  options: z.array(z.string()).optional(), static: z.boolean().optional(),
});
/** Schema of a user-defined kernel (stored in project settings under `instruments.customKernels`). */
export const CustomKernelSchema = z.object({
  id: z.string().regex(/^custom\.[A-Za-z0-9]+$/, 'custom kernel ids look like "custom.myNode"'),
  name: z.string().min(1),
  description: z.string().default(''),
  inputs: z.array(Port).default([]),
  outputs: z.array(Port).default([]),
  params: z.array(Param).default([]),
  state: z.array(z.object({ id: z.string(), type: z.enum(['f32', 'i32']), init: z.union([z.number(), z.literal('seed')]).optional() })).default([]),
  buffers: z.array(z.object({ id: z.string(), frames: z.number().int().min(1).max(65536).optional(), msParam: z.string().optional() })).default([]),
  scope: z.enum(['auto', 'global']).default('auto'),
  code: z.string().max(20000),
});
/** A custom kernel as stored / submitted (before zod defaults are applied); its category is always `custom`. */
export type CustomKernelInput = z.input<typeof CustomKernelSchema>;

/** Validate and compile a custom kernel. Throws KernelError (message names the problem and position). */
export function checkCustomKernel(input: unknown): CheckedKernel {
  const parsed = CustomKernelSchema.safeParse(input);
  if (!parsed.success) {
    throw new KernelError(parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; '), 'custom kernel');
  }
  const def: KernelSource = { ...parsed.data, category: 'custom' };
  return compileKernel(def, getLibrary());
}

/** Resolve kernels for a graph: built-ins plus the project's custom kernels (invalid ones are reported, not thrown). */
export class KernelSet {
  private custom = new Map<string, CheckedKernel>();
  readonly errors: { id: string; message: string }[] = [];
  constructor(customKernels: Record<string, unknown> = {}) {
    for (const [id, def] of Object.entries(customKernels)) {
      try {
        const k = checkCustomKernel(def);
        if (k.def.id !== id) throw new KernelError(`stored under "${id}" but its id is "${k.def.id}"`, 'custom kernel');
        this.custom.set(id, k);
      } catch (err) {
        this.errors.push({ id, message: err instanceof Error ? err.message : String(err) });
      }
    }
  }
  /** Kernel by id; a built-in wins over a custom kernel with the same id. */
  get(id: string): CheckedKernel | undefined {
    return getBuiltinKernel(id) ?? this.custom.get(id);
  }
  /** True for a valid custom kernel of this set (these run through the interpreter on the host). */
  isCustom(id: string): boolean {
    return this.custom.has(id);
  }
  /** Built-ins in definition order, then the valid custom kernels. */
  all(): CheckedKernel[] {
    return [...builtinKernels(), ...this.custom.values()];
  }
}

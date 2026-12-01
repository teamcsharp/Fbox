/**
 * The project-sim tier's real dependencies: the shared DSP VM (@fm1box/instruments), the screen compiler
 * and rasterizer (@fm1box/canvas) and the flow runtime (@fm1box/motion).
 *
 * They are imported as namespaces and probed at run time (session.ts `adaptProjectSimModules`), so this
 * package type-checks and runs whether or not a sibling package exports its part yet; whatever is absent
 * is reported in `ProjectSimDeps.missing` and surfaced in the UI and tool results.
 */
import * as instruments from '@fm1box/instruments';
import * as canvas from '@fm1box/canvas';
import * as motion from '@fm1box/motion';
import { adaptProjectSimModules, type ProjectSimDeps } from './session.ts';

let cached: ProjectSimDeps | null = null;
export function projectSimDeps(): ProjectSimDeps {
  cached ??= adaptProjectSimModules({
    instruments: instruments as unknown as Record<string, unknown>,
    canvas: canvas as unknown as Record<string, unknown>,
    motion: motion as unknown as Record<string, unknown>,
  });
  return cached;
}

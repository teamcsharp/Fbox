/**
 * Must be the FIRST import of the renderer entry.
 *
 * zod compiles object parsers with `new Function` unless told not to, and probes for eval support when a
 * schema is constructed. Under the app's CSP (no 'unsafe-eval') that probe is refused and reported as a
 * CSP violation. `jitless` makes zod use its interpreter path, so the renderer never attempts eval.
 */
import { config } from 'zod';

config({ jitless: true });

/**
 * buildProject(): FM1box project -> generated sources -> compile -> link -> map -> package -> manifest,
 * through the same BuildEngine (and cache) that builds the upstream reference firmwares.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fail } from '@fm1box/tools';
import { getHardwareProfile, type HardwareProfile, type Project } from '@fm1box/project-model';
import { FELUCCA_BSP_COMMIT, PROJECT_SCAFFOLD, ProjectBuildError, firmwareKind, generateFirmwareSources, projectPlan, type FirmwareParts } from '../project';
import { BuildEngine, type BuildManifest, type RunOptions } from './engine';
import { sha256Hex } from './exec';
import type { ToolchainManager } from './toolchain';

const here = dirname(fileURLToPath(import.meta.url));
/** packages/sdk/native when running from source. */
export const DEV_NATIVE_DIR = resolve(here, '../../native');
/** packages/canvas/native (the band renderer fm1box_gfx.c) when running from source. */
export const DEV_CANVAS_NATIVE_DIR = resolve(here, '../../../canvas/native');

/**
 * sha256 over "path:sha256(content without CR)" of every file under chip/, boards/fm1/ and loader/ of
 * felucca-bsp at FELUCCA_BSP_COMMIT. A tree with another digest is another revision and is refused.
 */
export const FELUCCA_BSP_DIGEST = 'c04bb2ae3e6ee6ea20240bbb3b10fbe888c2d1dc70a581126558f90fbae462a4';

function listTree(root: string, rel: string): string[] {
  const out: string[] = [];
  const dir = join(root, rel);
  if (!existsSync(dir)) return out;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const r = `${rel}/${e.name}`;
    if (e.isDirectory()) out.push(...listTree(root, r));
    else if (e.isFile()) out.push(r);
  }
  return out;
}

/** Digest identifying a felucca-bsp tree (see FELUCCA_BSP_DIGEST) and the number of files it covers. */
export function bspDigest(dir: string): { digest: string; files: number } {
  const files = [...listTree(dir, 'chip'), ...listTree(dir, 'boards/fm1'), ...listTree(dir, 'loader')].sort();
  const lines = files.map((f) => `${f}:${sha256Hex(readFileSync(join(dir, f)).toString('latin1').replace(/\r/g, ''))}`);
  return { digest: sha256Hex(lines.join('\n')), files: files.length };
}

/** A located, digest-verified felucca-bsp tree and where it was found. */
export interface PlatformLocation { dir: string; origin: string; digest: string; files: number }

/** Find the pinned felucca-bsp tree: bundled resource, FM1BOX_FELUCCA_BSP, or the development checkouts. */
export function locatePlatform(o: { resourcesDir?: string; env?: NodeJS.ProcessEnv; extra?: string[] }): PlatformLocation {
  const env = o.env ?? process.env;
  const system = resolve(here, '../../../..');
  const candidates: Array<[string, string]> = [];
  if (env.FM1BOX_FELUCCA_BSP) candidates.push([env.FM1BOX_FELUCCA_BSP, 'FM1BOX_FELUCCA_BSP']);
  if (o.resourcesDir) candidates.push([join(o.resourcesDir, 'platforms', 'felucca-bsp'), 'bundled resource']);
  for (const e of o.extra ?? []) candidates.push([e, 'configured']);
  candidates.push([join(system, '.cache', 'build', `felucca-bsp@${FELUCCA_BSP_COMMIT.slice(0, 12)}`), 'development cache']);
  candidates.push([resolve(system, '..', 'vendor', 'upstream', 'hugelton__felucca-bsp'), 'vendor checkout']);
  const seen: string[] = [];
  for (const [dir, origin] of candidates) {
    if (!existsSync(join(dir, 'chip', 'crt0.S'))) continue;
    const d = bspDigest(dir);
    if (d.digest === FELUCCA_BSP_DIGEST) return { dir: resolve(dir), origin, ...d };
    seen.push(`${dir} (digest ${d.digest.slice(0, 12)}…, another revision)`);
  }
  fail('platform_missing', `The target platform felucca-bsp@${FELUCCA_BSP_COMMIT.slice(0, 12)} was not found.${seen.length ? ' Found but refused: ' + seen.join('; ') : ''}`, {
    hint: `Provide a checkout of https://github.com/hugelton/felucca-bsp at commit ${FELUCCA_BSP_COMMIT} (MPL-2.0) and set FM1BOX_FELUCCA_BSP to it, or install the FM1box platform resources.`,
  });
}

function listSources(projectDir: string, rel = 'src'): string[] {
  const out: string[] = [];
  const dir = join(projectDir, rel);
  if (!existsSync(dir)) return out;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const r = `${rel}/${e.name}`;
    if (e.isDirectory()) out.push(...listSources(projectDir, r));
    else if (e.isFile() && /\.(c|S)$/.test(e.name)) out.push(r);
  }
  return out.sort();
}

/** Inputs of buildProject(): project directory, toolchain manager, shared object cache, platform tree and native source directories, plus cancellation / step callbacks. */
export interface BuildProjectOptions extends RunOptions {
  projectDir: string;
  toolchains: ToolchainManager;
  /** Content-addressed cache directory (shared between projects). */
  cacheDir: string;
  platform: PlatformLocation;
  nativeDir?: string;
  /** packages/canvas/native (defaults to the development checkout). */
  canvasNativeDir?: string;
  profile?: HardwareProfile;
  jobs?: number;
}

/** Result of buildProject(): the manifest plus what was generated and scaffolded. */
export interface ProjectBuildResult {
  manifest: BuildManifest;
  /** Files created in src/ because the template project had no sources yet. */
  scaffolded: string[];
  userSources: string[];
  /** What the firmware contains (screens, flow, instrument) and the emitters' warnings. */
  parts: FirmwareParts;
}

/** Copy the template application into a project that has no sources. Never overwrites. */
export function scaffoldProject(projectDir: string, nativeDir: string = DEV_NATIVE_DIR): string[] {
  if (listSources(projectDir).length) return [];
  const made: string[] = [];
  for (const s of PROJECT_SCAFFOLD) {
    const to = join(projectDir, ...s.to.split('/'));
    if (existsSync(to)) continue;
    mkdirSync(dirname(to), { recursive: true });
    copyFileSync(join(nativeDir, s.from), to);
    made.push(s.to);
  }
  return made;
}

/**
 * Build an FM1box project: generate (tables; for a designed project the screens, flow and instrument emitters and
 * the bindings) -> compile -> link -> map -> image -> package -> manifest, through the content-addressed cache.
 * A template project (no screens, no graphs) gets src/app.c scaffolded on its first build.
 */
export async function buildProject(project: Project, o: BuildProjectOptions): Promise<ProjectBuildResult> {
  const projectDir = resolve(o.projectDir);
  if (!existsSync(projectDir) || !statSync(projectDir).isDirectory()) fail('no_project_dir', `Project directory "${projectDir}" does not exist.`);
  const nativeDir = o.nativeDir ?? DEV_NATIVE_DIR;
  if (!existsSync(join(nativeDir, 'fm1box_hal_fm1.c'))) fail('sdk_resources_missing', `The FM1box platform adapter was not found in "${nativeDir}".`, { hint: 'Reinstall FM1box; the SDK native sources are part of the application resources.' });
  const canvasNativeDir = o.canvasNativeDir ?? DEV_CANVAS_NATIVE_DIR;
  const scaffolded = firmwareKind(project) === 'template' ? scaffoldProject(projectDir, nativeDir) : [];
  const userSources = listSources(projectDir);
  const pack = await o.toolchains.require('ac79-pack-1.2.1');
  const profile = o.profile ?? getHardwareProfile(project.hardwareProfileId);
  let plan;
  let parts: FirmwareParts;
  try {
    const sources = generateFirmwareSources(project, profile);
    parts = sources.parts;
    plan = projectPlan({
      projectDir, project, profile, bspDir: o.platform.dir, nativeDir, userSources, canvasNativeDir, sources,
      resources: { uboot: join(pack.root, 'uboot.boot'), cfgTool: join(pack.root, 'cfg_tool.bin'), eqCfg: join(pack.root, 'cfg', 'eq_cfg_hw.bin') },
    });
  } catch (e) {
    if (e instanceof ProjectBuildError) fail(e.code, e.message, { hint: e.hint });
    throw e;
  }
  const engine = new BuildEngine({ toolchains: o.toolchains, cacheDir: o.cacheDir, jobs: o.jobs });
  const manifest = await engine.run(plan, { signal: o.signal, onStep: o.onStep, noCache: o.noCache });
  return { manifest, scaffolded, userSources, parts };
}

/**
 * Model catalog, model selection and the declarative provisioning manifest (pure — no node:, no DOM).
 *
 * All sizes, digests and release assets are data bundled from docs/discovery (catalog-data.ts). Memory
 * figures are ESTIMATES and are labelled as such everywhere they surface.
 */
import { CATALOG_FETCHED_AT, CATALOG_MODELS, CATALOG_RECOMMENDED, OLLAMA_RELEASE } from './catalog-data';
import { compareVersions, versionAtLeast, type DependencyReport } from './deps';
import { inferenceMemory, type GpuMemoryKind, type GpuVendor, type SystemInfo } from './system';

export { CATALOG_FETCHED_AT, CATALOG_MODELS, CATALOG_RECOMMENDED, OLLAMA_RELEASE };

export interface CatalogModel {
  tag: string;
  family: string;
  params: string;
  quant: string;
  downloadBytes: number;
  contextLength: number;
  capabilities: string[];
  /** ESTIMATE at 8k context. */
  vramEstimate8kBytes: number;
  /** ESTIMATE at 4k context; null when only a rough flat allowance exists. */
  vramEstimate4kBytes: number | null;
  vramEstimateRough: boolean;
  license: string;
  redistributable: boolean;
  requiresOllama: string | null;
  role: string;
  notes: string;
  sourceUrl: string;
  manifestDigest: string;
}

export interface ReleaseAsset { name: string; url: string; sha256: string; sizeBytes: number }
export interface OllamaRelease {
  version: string;
  tag: string;
  publishedAt: string;
  releaseUrl: string;
  license: string;
  /** sha256sum.txt of the same release: lines "<sha256>  ./<asset>". */
  checksumUrl: string;
  assets: ReleaseAsset[];
}

export function findModel(tag: string): CatalogModel | null {
  return CATALOG_MODELS.find((m) => m.tag === tag) ?? null;
}

// ---------------------------------------------------------------------------------------------
// Model selection
// ---------------------------------------------------------------------------------------------

export type ModelFit =
  | 'fits'        // estimated to fit in GPU memory with headroom at 8k context
  | 'tight'       // fits only at 4k context or with little headroom; partial CPU offload likely
  | 'cpu'         // runs on CPU/RAM (no usable GPU, or larger than GPU memory)
  | 'too-large';  // exceeds what RAM can hold comfortably

export interface ModelChoice {
  tag: string;
  params: string;
  quant: string;
  capabilities: string[];
  downloadBytes: number;
  /** ESTIMATE of memory needed at 8k context (not measured). */
  memoryEstimateBytes: number;
  memoryEstimate4kBytes: number | null;
  estimateIsRough: boolean;
  fit: ModelFit;
  runsOn: 'gpu' | 'gpu+cpu' | 'cpu';
  requiresOllama: string | null;
  license: string;
  reason: string;
}

export interface ModelRecommendation {
  mode: 'gpu' | 'unified' | 'cpu';
  gpuName: string | null;
  gpuMemoryBytes: number | null;
  ramBytes: number | null;
  /** ~4B quantized default (speed first). Null only when nothing fits in memory. */
  default: ModelChoice | null;
  /** 7–8B option, offered when it is estimated to fit. */
  optional7b: ModelChoice | null;
  /** Current-generation step-up; usually tight on 8 GB cards. */
  stepUp: ModelChoice | null;
  vision: ModelChoice | null;
  embedding: ModelChoice | null;
  /** What to use when GPU acceleration is unavailable or fails. */
  cpuFallback: ModelChoice | null;
  notes: string[];
  basis: string;
}

/** Share of GPU memory a model's 8k estimate may use and still count as "fits" (the desktop uses some VRAM). */
const GPU_HEADROOM = 0.85;
/** Share of system RAM a CPU-run model may use. */
const RAM_SHARE = 0.6;

function judge(model: CatalogModel, mem: { gpuBytes: number | null; kind: GpuMemoryKind | null; ramBytes: number | null }): Pick<ModelChoice, 'fit' | 'runsOn'> {
  const est8 = model.vramEstimate8kBytes;
  const est4 = model.vramEstimate4kBytes ?? est8;
  if (mem.gpuBytes !== null && mem.kind !== null) {
    // Unified memory is shared with the OS and the app: budget it like RAM.
    const budget = mem.kind === 'unified' ? mem.gpuBytes * RAM_SHARE : mem.gpuBytes * GPU_HEADROOM;
    if (est8 <= budget) return { fit: 'fits', runsOn: 'gpu' };
    if (mem.kind !== 'unified' && est4 <= mem.gpuBytes) return { fit: 'tight', runsOn: 'gpu+cpu' };
  }
  if (mem.ramBytes !== null && est8 <= mem.ramBytes * RAM_SHARE) return { fit: 'cpu', runsOn: 'cpu' };
  if (mem.ramBytes === null && mem.gpuBytes === null) return { fit: 'cpu', runsOn: 'cpu' }; // nothing known: do not claim it is too large
  return { fit: 'too-large', runsOn: 'cpu' };
}

function choice(tag: string | null, mem: Parameters<typeof judge>[1], reason: string): ModelChoice | null {
  const m = tag ? findModel(tag) : null;
  if (!m) return null;
  const j = judge(m, mem);
  return {
    tag: m.tag, params: m.params, quant: m.quant, capabilities: m.capabilities, downloadBytes: m.downloadBytes,
    memoryEstimateBytes: m.vramEstimate8kBytes, memoryEstimate4kBytes: m.vramEstimate4kBytes, estimateIsRough: m.vramEstimateRough,
    requiresOllama: m.requiresOllama, license: m.license, reason, ...j,
  };
}

/** Smallest tool-capable chat model in the catalog (granite4.1:3b today) — the low-memory fallback. */
const CPU_LIGHT_TAG = 'granite4.1:3b';

/**
 * Pick models for this machine from the bundled catalog. Speed first: the ~4B quantized model is the
 * default everywhere it fits; a 7–8B model is only offered, never selected automatically.
 */
export function recommendModels(system: SystemInfo): ModelRecommendation {
  const mem = inferenceMemory(system);
  const accel = (id: string) => system.acceleration.find((a) => a.id === id)?.available === true;
  const gpuUsable = mem.gpuBytes !== null && (accel('cuda') || accel('rocm') || accel('metal') || accel('vulkan'));
  const effective = gpuUsable ? mem : { gpuBytes: null, kind: null, ramBytes: mem.ramBytes };
  const notes: string[] = [];

  if (mem.gpuBytes === null) notes.push('No GPU with known dedicated or unified memory was detected: models will run on the CPU.');
  else if (!gpuUsable) notes.push(`${mem.gpuName ?? 'A GPU'} was detected but no working acceleration backend was verified: planning for CPU.`);
  if (mem.ramBytes === null) notes.push('System memory is unknown: fit on CPU could not be estimated.');

  let def = choice(CATALOG_RECOMMENDED.default4b, effective, 'Newest Qwen generation with a ~4B size; tools, thinking and vision in one download.');
  if (def && def.fit === 'too-large') {
    const light = choice(CPU_LIGHT_TAG, effective, 'Smallest tool-capable model in the catalog; chosen because the default does not fit in memory.');
    if (light && light.fit !== 'too-large') {
      notes.push(`${def.tag} is estimated not to fit in memory; falling back to ${light.tag}.`);
      def = light;
    } else {
      notes.push('No catalogued model is estimated to fit in this machine\'s memory. Use a private network inference endpoint instead.');
      def = null;
    }
  }

  let optional7b = choice(CATALOG_RECOMMENDED.option7b, effective, '7–8B option: better quality, slower. Text only.');
  if (optional7b?.fit === 'too-large') optional7b = null;
  let stepUp = choice(CATALOG_RECOMMENDED.alternates.option7bStepUp, effective, 'Same generation as the default with vision; larger.');
  if (stepUp?.fit === 'too-large') stepUp = null;

  const visionTag = def?.capabilities.includes('vision') ? def.tag : CATALOG_RECOMMENDED.vision;
  const vision = choice(visionTag, effective, visionTag === def?.tag ? 'The default model already handles images: no second download.' : 'Vision-capable model.');
  const embedding = choice(CATALOG_RECOMMENDED.embedding, effective, 'Small embedding model for local documentation search.');

  const cpuMem = { gpuBytes: null, kind: null, ramBytes: mem.ramBytes };
  let cpuFallback = choice(CATALOG_RECOMMENDED.default4b, cpuMem, 'Same default model on CPU (slower; speed not measured).');
  if (cpuFallback?.fit === 'too-large') cpuFallback = choice(CPU_LIGHT_TAG, cpuMem, 'Smallest tool-capable model, for low-memory CPU-only operation.');
  if (cpuFallback?.fit === 'too-large') cpuFallback = null;

  return {
    mode: !gpuUsable ? 'cpu' : mem.kind === 'unified' ? 'unified' : 'gpu',
    gpuName: mem.gpuName, gpuMemoryBytes: mem.gpuBytes, ramBytes: mem.ramBytes,
    default: def, optional7b, stepUp, vision: vision?.fit === 'too-large' ? null : vision, embedding, cpuFallback, notes,
    basis: `Memory figures are estimates (download size + KV cache at 8k context + 400 MB), not measurements. Catalog fetched ${CATALOG_FETCHED_AT}; no model was benchmarked.`,
  };
}

// ---------------------------------------------------------------------------------------------
// Ollama release assets
// ---------------------------------------------------------------------------------------------

export type ArchiveKind = 'zip' | 'tar.zst' | 'tar.xz' | 'tar.gz';

export function archiveKindOf(name: string): ArchiveKind | null {
  if (/\.zip$/i.test(name)) return 'zip';
  if (/\.tar\.zst$/i.test(name)) return 'tar.zst';
  if (/\.tar\.xz$/i.test(name)) return 'tar.xz';
  if (/\.(tar\.gz|tgz)$/i.test(name)) return 'tar.gz';
  return null;
}

export interface OllamaAssetSelection {
  main: ReleaseAsset | null;
  /** GPU add-on archives extracted over the main one (AMD ROCm). */
  addons: ReleaseAsset[];
  reason: string;
}

/** Standalone archive (never the installer) for a platform/arch, from the verified release in discovery. */
export function selectOllamaAssets(platform: string, arch: string, gpuVendors: (GpuVendor | null)[] = [], release: OllamaRelease = OLLAMA_RELEASE): OllamaAssetSelection {
  const byName = (n: string) => release.assets.find((a) => a.name === n) ?? null;
  const p = platform === 'win32' ? 'windows' : platform === 'linux' ? 'linux' : null;
  const a = arch === 'x64' ? 'amd64' : arch === 'arm64' ? 'arm64' : null;
  if (!p || !a) {
    return { main: null, addons: [], reason: `No verified standalone Ollama asset for ${platform}/${arch} in the bundled release data (${release.tag}); use an existing Ollama install.` };
  }
  const main = byName(`ollama-${p}-${a}.${p === 'windows' ? 'zip' : 'tar.zst'}`);
  if (!main) return { main: null, addons: [], reason: `Release ${release.tag} has no ollama-${p}-${a} archive.` };
  const addons: ReleaseAsset[] = [];
  if (a === 'amd64' && gpuVendors.includes('amd')) {
    const rocm = byName(`ollama-${p}-amd64-rocm.${p === 'windows' ? 'zip' : 'tar.zst'}`);
    if (rocm) addons.push(rocm);
  }
  return { main, addons, reason: `Official ${release.tag} standalone archive for ${p}/${a}${addons.length ? ' plus the AMD ROCm add-on' : ''}.` };
}

/** Parse sha256sum.txt ("<sha256>  ./<asset>" per line) into name → digest. */
export function parseSha256Sums(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const m = /^([0-9a-fA-F]{64})\s+\*?(?:\.\/)?(.+?)\s*$/.exec(line);
    if (m) out[m[2]!] = m[1]!.toLowerCase();
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// zig (official index.json)
// ---------------------------------------------------------------------------------------------

export const ZIG_INDEX_URL = 'https://ziglang.org/download/index.json';

export interface ZigRelease { version: string; url: string; sha256: string; sizeBytes: number | null; target: string }

export function zigTargetFor(platform: string, arch: string): string | null {
  const a = arch === 'x64' ? 'x86_64' : arch === 'arm64' ? 'aarch64' : null;
  const p = platform === 'win32' ? 'windows' : platform === 'linux' ? 'linux' : platform === 'darwin' ? 'macos' : null;
  return a && p ? `${a}-${p}` : null;
}

/**
 * Pick a release from ziglang.org's index.json: `{ "<version>": { "<arch>-<os>": { tarball, shasum, size } } }`.
 * Chooses `pinned` when given, otherwise the highest stable version (never "master").
 */
export function parseZigIndex(index: unknown, platform: string, arch: string, pinned?: string | null): ZigRelease | { error: string } {
  const target = zigTargetFor(platform, arch);
  if (!target) return { error: `zig publishes no build for ${platform}/${arch}` };
  if (typeof index !== 'object' || index === null) return { error: 'zig index.json is not an object' };
  const idx = index as Record<string, unknown>;
  const versions = Object.keys(idx).filter((v) => /^\d+\.\d+(\.\d+)?$/.test(v));
  if (versions.length === 0) return { error: 'zig index.json lists no stable versions' };
  const version = pinned ?? versions.sort(compareVersions).at(-1)!;
  const entry = idx[version];
  if (typeof entry !== 'object' || entry === null) return { error: `zig ${version} is not in index.json` };
  const t = (entry as Record<string, unknown>)[target];
  if (typeof t !== 'object' || t === null) return { error: `zig ${version} has no ${target} build` };
  const { tarball, shasum, size } = t as Record<string, unknown>;
  if (typeof tarball !== 'string' || !/^https:\/\/ziglang\.org\//.test(tarball)) return { error: `zig ${version} ${target}: tarball URL is missing or not on ziglang.org` };
  if (typeof shasum !== 'string' || !/^[0-9a-f]{64}$/i.test(shasum)) return { error: `zig ${version} ${target}: sha256 is missing` };
  const sizeBytes = typeof size === 'string' && /^\d+$/.test(size) ? Number(size) : typeof size === 'number' ? size : null;
  return { version, url: tarball, sha256: shasum.toLowerCase(), sizeBytes, target };
}

// ---------------------------------------------------------------------------------------------
// Provisioning manifest and plan
// ---------------------------------------------------------------------------------------------

export type UserImportId = 'jieli-toolchain' | 'ghidra' | 'blender';

export interface UserImportEntry {
  id: UserImportId;
  name: string;
  /** Why FM1box does not download this itself. */
  explanation: string;
  /** What the user should point FM1box at. */
  expects: string;
  /** Settings key the validated path is stored under. */
  settingsKey: 'toolchains.jieliDirs' | 'toolchains.ghidraDir' | 'toolchains.blenderPath';
}

/** Dependencies FM1box never downloads: the user provides them and FM1box validates the path. */
export const USER_IMPORTS: UserImportEntry[] = [
  {
    id: 'jieli-toolchain', name: 'JieLi pi32v2 toolchain 2.5.3',
    explanation: 'The target compiler is a vendor toolchain whose redistribution terms are unknown, so FM1box may not ship or download it for you. It is needed only to build firmware for the physical FM-1 (Windows x64 hosts); host and WASM builds use zig.',
    expects: 'The `pi32` folder of an installed JieLi toolchain (contains bin/clang.exe, bin/pi32v2-ld.exe …), normally C:\\JL\\pi32.',
    settingsKey: 'toolchains.jieliDirs',
  },
  {
    id: 'ghidra', name: 'Ghidra',
    explanation: 'Ghidra is a large optional third-party tool with its own Java requirement; FM1box integrates with an install you provide instead of bundling it. It is needed only for binary disassembly/decompilation.',
    expects: 'The unpacked Ghidra folder (contains ghidraRun and Ghidra/application.properties).',
    settingsKey: 'toolchains.ghidraDir',
  },
  {
    id: 'blender', name: 'Blender',
    explanation: 'Blender is optional and large; FM1box reuses the Blender you already have rather than downloading one.',
    expects: 'The Blender executable (blender.exe / blender).',
    settingsKey: 'toolchains.blenderPath',
  },
];

export type ProvisionStepKind = 'download-extract' | 'model-pull' | 'user-import' | 'reuse';

export interface ProvisionDownload {
  name: string;
  url: string;
  /** Pinned digest from bundled data (Ollama) or resolved at run time from the official index (zig). */
  sha256: string | null;
  /** sha256sum.txt of the release; when set the engine fetches it and requires it to agree with the pin. */
  checksumUrl: string | null;
  sizeBytes: number | null;
  archive: ArchiveKind | null;
}

export interface ProvisionStep {
  id: string;
  dependency: string;
  kind: ProvisionStepKind;
  title: string;
  /** Why this step is (or is not) needed on this machine. */
  reason: string;
  /** Part of the default selection. Optional steps must be picked explicitly. */
  selectedByDefault: boolean;
  needsConsent: boolean;
  needsNetwork: boolean;
  downloadBytes: number | null;
  /** ESTIMATE of runtime memory for model steps. */
  memoryEstimateBytes?: number | null;
  downloads?: ProvisionDownload[];
  /** Directory under the managed tools dir the archives are extracted into. */
  installSubdir?: string;
  /** For zig: resolved from ZIG_INDEX_URL when the step runs (or when the plan is built with an index). */
  resolveFrom?: string;
  model?: string;
  import?: UserImportEntry;
  /** Set when the step cannot run right now (e.g. strict offline). */
  blocked: string | null;
}

export interface ProvisionPlan {
  createdAt: string;
  steps: ProvisionStep[];
  /** Sum over default-selected steps with a known size. */
  defaultDownloadBytes: number;
  unknownSizes: string[];
  disk: { toolsFreeBytes: number | null; modelsFreeBytes: number | null; enoughForDefaults: boolean | null };
  recommendation: ModelRecommendation;
  warnings: string[];
}

export interface PlanInput {
  system: SystemInfo;
  dependencies: DependencyReport[];
  offline: boolean;
  /** Model tags already present in the Ollama that will be used. */
  installedModels: string[];
  /** Explicit model choice; defaults to the recommendation. */
  selectedModel?: string | null;
  zigIndex?: unknown;
  now?: string;
}

const depState = (deps: DependencyReport[], id: string) => deps.find((d) => d.id === id);

function modelInstalled(tag: string, installed: string[]): boolean {
  const norm = (t: string) => (t.includes(':') ? t : `${t}:latest`).toLowerCase();
  return installed.map(norm).includes(norm(tag));
}

/**
 * Build the provisioning plan for this machine. Nothing is downloaded here: the plan lists every step
 * with its size so the UI can obtain consent before `provision.start`.
 */
export function planProvisioning(input: PlanInput): ProvisionPlan {
  const { system, dependencies, offline } = input;
  const steps: ProvisionStep[] = [];
  const warnings: string[] = [];
  const recommendation = recommendModels(system);
  const platform = system.os.platform.value ?? 'unknown';
  const arch = system.os.arch.value ?? 'unknown';
  const offlineBlock = offline ? 'Strict offline mode is on: downloads are blocked. Turn it off in Settings to provision, then turn it back on.' : null;

  const modelTag = input.selectedModel ?? recommendation.default?.tag ?? null;
  const model = modelTag ? findModel(modelTag) : null;
  if (input.selectedModel && !model) warnings.push(`${input.selectedModel} is not in the bundled catalog: its size, memory need and Ollama version requirement are unknown.`);

  // --- Ollama ---------------------------------------------------------------------------------
  const ollama = depState(dependencies, 'ollama');
  const assets = selectOllamaAssets(platform, arch, (system.gpus.value ?? []).map((g) => g.vendor.value));
  // Judge the existing install against the model actually selected here (discovery classified it
  // against the default model, which may need a newer Ollama than the one the operator picked).
  const present = !!ollama && (ollama.state === 'found' || ollama.state === 'outdated');
  const okForModel = present ? versionAtLeast(ollama!.version, model?.requiresOllama ?? null) : false;
  if (ollama && present && okForModel !== false) {
    steps.push({
      id: 'ollama', dependency: 'ollama', kind: 'reuse', title: `Reuse Ollama ${ollama.version ?? ''}`.trim(),
      reason: ollama.state === 'found' ? ollama.detail : `Ollama ${ollama.version ?? ''} is new enough for ${model?.tag ?? 'the selected model'}; it will be reused.`, selectedByDefault: true, needsConsent: false, needsNetwork: false, downloadBytes: 0, blocked: null,
    });
  } else if (assets.main) {
    const all = [assets.main, ...assets.addons];
    const tooOld = present && okForModel === false;
    steps.push({
      id: 'ollama', dependency: 'ollama', kind: 'download-extract',
      title: `Install managed Ollama ${OLLAMA_RELEASE.version}${tooOld ? ' side by side' : ''}`,
      reason: tooOld
        ? `Your Ollama ${ollama!.version ?? ''} is too old for ${model?.tag ?? 'the selected model'} (needs >= ${model?.requiresOllama ?? '?'}). A managed copy is extracted into the FM1box tools folder and runs on its own port; your install and its models are left untouched.`
        : `No usable Ollama was found. ${assets.reason} The standalone archive is extracted into the FM1box tools folder (no installer is run).`,
      selectedByDefault: true, needsConsent: true, needsNetwork: true,
      downloadBytes: all.reduce((s, a) => s + a.sizeBytes, 0),
      downloads: all.map((a) => ({ name: a.name, url: a.url, sha256: a.sha256, checksumUrl: OLLAMA_RELEASE.checksumUrl, sizeBytes: a.sizeBytes, archive: archiveKindOf(a.name) })),
      installSubdir: `ollama/${OLLAMA_RELEASE.version}`,
      blocked: offlineBlock,
    });
  } else {
    warnings.push(assets.reason);
    steps.push({
      id: 'ollama', dependency: 'ollama', kind: 'reuse', title: 'Ollama (manual install needed)',
      reason: `${ollama?.detail ?? 'Ollama not found.'} ${assets.reason}`, selectedByDefault: false, needsConsent: false, needsNetwork: false, downloadBytes: null,
      blocked: 'Install Ollama yourself from https://ollama.com/download, then re-run dependency discovery.',
    });
  }

  // --- Models ---------------------------------------------------------------------------------
  const addModel = (c: ModelChoice | null, id: string, selected: boolean, label: string) => {
    if (!c || steps.some((s) => s.model === c.tag)) return;
    const present = modelInstalled(c.tag, input.installedModels);
    steps.push({
      id, dependency: 'model', kind: present ? 'reuse' : 'model-pull', model: c.tag,
      title: present ? `Reuse ${c.tag} (already downloaded)` : `Download ${label} ${c.tag}`,
      reason: `${c.reason} ${c.params} ${c.quant}, ${c.license}. Estimated memory ${(c.memoryEstimateBytes / 1e9).toFixed(1)} GB at 8k context${c.estimateIsRough ? ' (rough)' : ''} — ${c.fit === 'fits' ? 'fits this GPU' : c.fit === 'tight' ? 'tight on this GPU; expect partial CPU offload' : c.fit === 'cpu' ? 'runs on CPU' : 'too large for this machine'} (estimate, not measured).`,
      selectedByDefault: selected && !present ? true : selected, needsConsent: !present, needsNetwork: !present,
      downloadBytes: present ? 0 : c.downloadBytes, memoryEstimateBytes: c.memoryEstimateBytes,
      blocked: present ? null : offlineBlock,
    });
  };
  if (input.selectedModel && model) {
    const mem = inferenceMemory(system);
    const picked = choice(model.tag, mem, 'Selected by the operator.');
    addModel(picked, 'model-default', true, 'model');
  } else if (input.selectedModel && modelInstalled(input.selectedModel, input.installedModels)) {
    // A model the operator already has but the bundled catalog does not describe: it can be reused as it
    // is. Nothing is known about its size or memory need, so nothing is stated.
    steps.push({
      id: 'model-default', dependency: 'model', kind: 'reuse', model: input.selectedModel,
      title: `Reuse ${input.selectedModel} (already downloaded)`,
      reason: 'Selected by the operator. Not in the bundled catalog: its memory need, tool-calling support and Ollama version requirement are unknown and were not tested.',
      selectedByDefault: true, needsConsent: false, needsNetwork: false, downloadBytes: 0, memoryEstimateBytes: null, blocked: null,
    });
  } else addModel(recommendation.default, 'model-default', true, 'default model');
  addModel(recommendation.embedding, 'model-embedding', true, 'embedding model');
  addModel(recommendation.optional7b, 'model-7b', false, 'optional 7–8B model');
  if (!recommendation.default && !input.selectedModel) warnings.push('No local model is estimated to fit this machine; configure a private network inference endpoint.');

  // --- zig ------------------------------------------------------------------------------------
  const zig = depState(dependencies, 'zig');
  if (zig?.state === 'found') {
    steps.push({ id: 'zig', dependency: 'zig', kind: 'reuse', title: `Reuse zig ${zig.version ?? ''}`.trim(), reason: zig.detail, selectedByDefault: true, needsConsent: false, needsNetwork: false, downloadBytes: 0, blocked: null });
  } else {
    const resolved = input.zigIndex !== undefined ? parseZigIndex(input.zigIndex, platform, arch) : null;
    const rel = resolved && !('error' in resolved) ? resolved : null;
    if (resolved && 'error' in resolved) warnings.push(resolved.error);
    const target = zigTargetFor(platform, arch);
    steps.push({
      id: 'zig', dependency: 'zig', kind: 'download-extract',
      title: rel ? `Install zig ${rel.version}` : 'Install zig toolchain (latest stable)',
      reason: 'zig provides the C/C++ compiler FM1box uses for host and WASM builds. It is downloaded from ziglang.org and verified against the sha256 in the official index.',
      selectedByDefault: !!target, needsConsent: true, needsNetwork: true,
      downloadBytes: rel?.sizeBytes ?? null,
      downloads: rel ? [{ name: rel.url.split('/').pop()!, url: rel.url, sha256: rel.sha256, checksumUrl: null, sizeBytes: rel.sizeBytes, archive: archiveKindOf(rel.url) }] : undefined,
      installSubdir: rel ? `zig/${rel.version}` : 'zig',
      resolveFrom: ZIG_INDEX_URL,
      blocked: !target ? `zig publishes no build for ${platform}/${arch}` : offlineBlock,
    });
  }

  // --- user-provided imports ------------------------------------------------------------------
  for (const entry of USER_IMPORTS) {
    const dep = depState(dependencies, entry.id);
    const found = dep?.state === 'found';
    steps.push({
      id: `import-${entry.id}`, dependency: entry.id, kind: found ? 'reuse' : 'user-import', import: entry,
      title: found ? `Reuse ${entry.name}${dep?.version ? ` ${dep.version}` : ''}` : `Import ${entry.name} (you provide it)`,
      reason: found ? dep!.detail : `${dep?.detail ?? ''} ${entry.explanation}`.trim(),
      selectedByDefault: false, needsConsent: false, needsNetwork: false, downloadBytes: 0, blocked: null,
    });
  }

  // --- totals ---------------------------------------------------------------------------------
  const defaults = steps.filter((s) => s.selectedByDefault && !s.blocked);
  const defaultDownloadBytes = defaults.reduce((s, x) => s + (x.downloadBytes ?? 0), 0);
  const unknownSizes = steps.filter((s) => s.selectedByDefault && s.downloadBytes === null).map((s) => s.id);
  const free = (role: string) => system.disks.find((d) => d.role === role)?.freeBytes.value ?? null;
  const toolsFree = free('appData');
  const modelsFree = free('models');
  const toolBytes = defaults.filter((s) => s.kind === 'download-extract').reduce((s, x) => s + (x.downloadBytes ?? 0), 0);
  const modelBytes = defaults.filter((s) => s.kind === 'model-pull').reduce((s, x) => s + (x.downloadBytes ?? 0), 0);
  // Archives are downloaded and then extracted: budget 2.5x the archive size while both exist.
  const enough = toolsFree === null || modelsFree === null ? null : toolsFree >= toolBytes * 2.5 && modelsFree >= modelBytes * 1.1;
  if (enough === false) warnings.push('Free disk space looks insufficient for the default selection.');

  return {
    createdAt: input.now ?? new Date().toISOString(), steps, defaultDownloadBytes, unknownSizes,
    disk: { toolsFreeBytes: toolsFree, modelsFreeBytes: modelsFree, enoughForDefaults: enough },
    recommendation, warnings,
  };
}

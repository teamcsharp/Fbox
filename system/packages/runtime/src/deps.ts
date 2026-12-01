/**
 * Dependency discovery model and classification rules (pure — no node:, no DOM).
 *
 * node.ts gathers raw observations (paths, version strings, HTTP answers); the functions here turn
 * them into `found | missing | outdated | incompatible` with a remediation the UI can show verbatim.
 */

export type DependencyState = 'found' | 'missing' | 'outdated' | 'incompatible';

export type DependencyId =
  | 'ollama' | 'blender' | 'ghidra' | 'java' | 'zig' | 'git' | 'python' | 'c-compiler' | 'docker' | 'jieli-toolchain';

/** required = core workflow needs it; optional = a feature degrades without it; restricted = may not be redistributed, user-provided only. */
export type DependencyNeed = 'required' | 'optional' | 'restricted';

export interface DependencyInstance {
  path: string | null;
  version: string | null;
  /** How this instance was found (PATH, default install dir, settings, env var, managed tools dir). */
  source: string;
  /** Per-instance verdict when several installs exist. */
  state?: DependencyState;
  detail?: string;
}

export interface DependencyReport {
  id: DependencyId;
  name: string;
  need: DependencyNeed;
  state: DependencyState;
  /** Version and path of the instance FM1box would use. */
  version: string | null;
  path: string | null;
  instances: DependencyInstance[];
  detail: string;
  /** What the user can do; empty when nothing is needed. */
  remediation: string;
  extra?: Record<string, unknown>;
}

export interface OllamaModelInfo {
  name: string;
  sizeBytes: number | null;
  parameterSize: string | null;
  quantization: string | null;
  family: string | null;
}

export interface OllamaObservation {
  instances: DependencyInstance[];
  /** Answer of GET <baseUrl>/api/version, if anything answered. */
  api: { baseUrl: string; running: boolean; version: string | null; models: OllamaModelInfo[] | null; error?: string };
  modelsDir: { path: string | null; source: string };
  /** A copy FM1box itself extracted into its tools directory. */
  managed: DependencyInstance | null;
  /** The instance FM1box started itself in this session (on its own port), when one is running. */
  managedApi?: OllamaObservation['api'] | null;
}

// ---------------------------------------------------------------------------------------------
// Versions
// ---------------------------------------------------------------------------------------------

/** First dotted version in arbitrary tool output ("git version 2.38.1.windows.1" → "2.38.1"). */
export function extractVersion(text: string | null | undefined): string | null {
  if (!text) return null;
  const m = /(\d+)\.(\d+)(?:\.(\d+))?(?:[.-]?(rc|dev|beta|alpha)[.-]?(\d+)?)?/i.exec(text);
  if (!m) return null;
  let v = `${m[1]}.${m[2]}`;
  if (m[3] !== undefined) v += `.${m[3]}`;
  if (m[4]) v += `-${m[4].toLowerCase()}${m[5] ?? ''}`;
  return v;
}

/** Numeric compare of dotted versions; a pre-release sorts before its release. Unparseable parts count as 0. */
export function compareVersions(a: string, b: string): number {
  const split = (v: string) => {
    const [core, pre] = v.trim().replace(/^v/i, '').split('-', 2);
    return { nums: (core ?? '').split('.').map((x) => (/^\d+$/.test(x) ? Number(x) : 0)), pre: pre ?? null };
  };
  const x = split(a);
  const y = split(b);
  for (let i = 0; i < Math.max(x.nums.length, y.nums.length); i++) {
    const d = (x.nums[i] ?? 0) - (y.nums[i] ?? 0);
    if (d !== 0) return d < 0 ? -1 : 1;
  }
  if (x.pre && !y.pre) return -1;
  if (!x.pre && y.pre) return 1;
  if (x.pre && y.pre) return x.pre < y.pre ? -1 : x.pre > y.pre ? 1 : 0;
  return 0;
}

export const versionAtLeast = (have: string | null, min: string | null): boolean | null =>
  min === null ? true : have === null ? null : compareVersions(have, min) >= 0;

/** "java version \"1.8.0_392\"" → 8; "openjdk version \"21.0.3\"" → 21. */
export function javaMajor(versionOutput: string | null): number | null {
  const m = versionOutput ? /version\s+"?(\d+)(?:\.(\d+))?/i.exec(versionOutput) : null;
  if (!m) return null;
  const major = Number(m[1]);
  return major === 1 && m[2] ? Number(m[2]) : major;
}

/** Java a given Ghidra release needs (Ghidra 11.2+ requires JDK 21; older 10.2–11.1 require JDK 17). */
export function javaRequiredForGhidra(ghidraVersion: string | null): number {
  if (ghidraVersion && compareVersions(ghidraVersion, '11.2') < 0) return 17;
  return 21;
}

// ---------------------------------------------------------------------------------------------
// Classification
// ---------------------------------------------------------------------------------------------

const newest = (instances: DependencyInstance[]): DependencyInstance | null => {
  let best: DependencyInstance | null = null;
  for (const i of instances) {
    if (!best) best = i;
    else if (i.version && (!best.version || compareVersions(i.version, best.version) > 0)) best = i;
  }
  return best;
};

export interface GenericRule {
  id: DependencyId;
  name: string;
  need: DependencyNeed;
  /** Minimum version, or null when no minimum is known (do not invent one). */
  minVersion: string | null;
  purpose: string;
  missingRemediation: string;
}

/** Tools classified by presence + optional minimum version. */
export function classifyGeneric(rule: GenericRule, instances: DependencyInstance[]): DependencyReport {
  const best = newest(instances);
  if (!best) {
    return { id: rule.id, name: rule.name, need: rule.need, state: 'missing', version: null, path: null, instances, detail: `${rule.name} was not found (${rule.purpose}).`, remediation: rule.missingRemediation };
  }
  const ok = versionAtLeast(best.version, rule.minVersion);
  if (ok === false) {
    return {
      id: rule.id, name: rule.name, need: rule.need, state: 'outdated', version: best.version, path: best.path, instances,
      detail: `${rule.name} ${best.version} is older than the required ${rule.minVersion}.`,
      remediation: `Update ${rule.name} to ${rule.minVersion} or newer. ${rule.missingRemediation}`.trim(),
    };
  }
  return {
    id: rule.id, name: rule.name, need: rule.need, state: 'found', version: best.version, path: best.path, instances,
    detail: best.version ? `${rule.name} ${best.version}${instances.length > 1 ? ` (${instances.length} installs found; using the newest)` : ''}.` : `${rule.name} found; its version could not be read.`,
    remediation: '',
  };
}

export interface OllamaRequirement {
  /** Minimum Ollama version the selected model needs (model-catalog `requiresOllama`), or null. */
  minVersion: string | null;
  /** The model that imposes it (for the message). */
  forModel: string | null;
  /** Version FM1box can provision side by side. */
  managedVersion: string;
  /** False when discovery has no verified release asset for this platform. */
  managedAvailable: boolean;
}

/**
 * Ollama: an existing install is reused when it is new enough for the selected model. When it is too
 * old the user's install is left untouched and a managed side-by-side copy is offered.
 */
export function classifyOllama(obs: OllamaObservation, req: OllamaRequirement): DependencyReport {
  const extra: Record<string, unknown> = {
    running: obs.api.running,
    baseUrl: obs.api.baseUrl,
    apiVersion: obs.api.version,
    models: obs.api.models,
    modelsDir: obs.modelsDir.path,
    modelsDirSource: obs.modelsDir.source,
    managed: obs.managed ? { path: obs.managed.path, version: obs.managed.version } : null,
    requiredVersion: req.minVersion,
    requiredBy: req.forModel,
  };
  const instances = [...obs.instances, ...(obs.managed ? [obs.managed] : [])];
  const base = { id: 'ollama' as const, name: 'Ollama', need: 'required' as const, instances, extra };
  const managedOffer = req.managedAvailable
    ? `FM1box can install a managed copy of Ollama ${req.managedVersion} side by side (your existing install and its models are not touched).`
    : 'No verified Ollama release asset exists for this platform in the bundled catalog; install or update Ollama from https://ollama.com/download.';

  const managedOk = obs.managed && versionAtLeast(obs.managed.version, req.minVersion) !== false;
  const user = newest(obs.instances);

  // An instance FM1box started itself and that is new enough is what serves requests.
  if (obs.managedApi?.running && versionAtLeast(obs.managedApi.version, req.minVersion) !== false) {
    const m = obs.managedApi;
    const other = obs.api.running && obs.api.baseUrl !== m.baseUrl ? ` Your own Ollama ${obs.api.version ?? ''} at ${obs.api.baseUrl} is left untouched.` : '';
    return {
      ...base, state: 'found', version: m.version, path: obs.managed?.path ?? user?.path ?? null, remediation: '',
      detail: `Ollama ${m.version ?? '(version unknown)'} started by FM1box is running at ${m.baseUrl}${m.models ? `, ${m.models.length} model(s)` : ''}.${other}`,
      extra: { ...extra, running: true, baseUrl: m.baseUrl, apiVersion: m.version, models: m.models, startedByApp: true, userInstance: obs.api.running ? { baseUrl: obs.api.baseUrl, version: obs.api.version } : null },
    };
  }
  // The running server's version is what actually serves requests; prefer it over the CLI's.
  const userVersion = obs.api.running && obs.api.version ? obs.api.version : user?.version ?? null;

  if (!user && !obs.api.running) {
    if (managedOk) {
      return { ...base, state: 'found', version: obs.managed!.version, path: obs.managed!.path, detail: `Managed Ollama ${obs.managed!.version ?? '(version unknown)'} is installed in the FM1box tools directory.`, remediation: '' };
    }
    return { ...base, state: 'missing', version: null, path: null, detail: 'No Ollama binary was found and nothing answers on the Ollama port.', remediation: managedOffer };
  }

  const okForModel = versionAtLeast(userVersion, req.minVersion);
  const where = obs.api.running ? `running at ${obs.api.baseUrl}` : 'installed, not running';
  const modelNote = obs.api.models ? `, ${obs.api.models.length} model(s)` : '';
  if (okForModel === false) {
    if (managedOk) {
      return {
        ...base, state: 'found', version: obs.managed!.version, path: obs.managed!.path,
        detail: `Existing Ollama ${userVersion} (${where}) is too old for ${req.forModel ?? 'the selected model'} (needs >= ${req.minVersion}); the managed copy ${obs.managed!.version ?? ''} will be used instead.`,
        remediation: '',
      };
    }
    return {
      ...base, state: 'outdated', version: userVersion, path: user?.path ?? null,
      detail: `Existing Ollama ${userVersion} (${where}${modelNote}) is too old for ${req.forModel ?? 'the selected model'}, which needs Ollama >= ${req.minVersion}.`,
      remediation: `${managedOffer} Alternatively update your own Ollama, or pick a model that runs on ${userVersion}.`,
    };
  }
  return {
    ...base, state: 'found', version: userVersion, path: user?.path ?? null,
    detail: `Ollama ${userVersion ?? '(version unknown)'} ${where}${modelNote}; it will be reused.${okForModel === null ? ' Its version could not be read, so compatibility with the selected model is unverified.' : ''}`,
    remediation: '',
  };
}

export interface GhidraInstall extends DependencyInstance {}

export function classifyGhidra(installs: GhidraInstall[], java: { major: number | null; version: string | null; path: string | null }): DependencyReport {
  const base = { id: 'ghidra' as const, name: 'Ghidra', need: 'restricted' as const, instances: installs };
  const best = newest(installs);
  if (!best) {
    return {
      ...base, state: 'missing', version: null, path: null,
      detail: 'Ghidra was not found. It is only needed for binary disassembly/decompilation in Firmware Anatomy.',
      remediation: 'Download Ghidra from https://github.com/NationalSecurityAgency/ghidra/releases, unpack it anywhere and point FM1box at the folder (Settings → Dependencies → Import), or set GHIDRA_INSTALL_DIR.',
    };
  }
  const need = javaRequiredForGhidra(best.version);
  if (java.major === null) {
    return {
      ...base, state: 'incompatible', version: best.version, path: best.path,
      detail: `Ghidra ${best.version ?? ''} found at ${best.path}, but no Java runtime was found; Ghidra cannot start without JDK ${need}+.`,
      remediation: `Install a JDK ${need} or newer (for example Eclipse Temurin) and make sure \`java\` is on PATH or JAVA_HOME is set.`,
    };
  }
  if (java.major < need) {
    return {
      ...base, state: 'incompatible', version: best.version, path: best.path,
      detail: `Ghidra ${best.version ?? ''} needs JDK ${need}+, but the Java found is version ${java.version ?? java.major}.`,
      remediation: `Install JDK ${need} or newer and put it first on PATH (or set JAVA_HOME).`,
    };
  }
  return { ...base, state: 'found', version: best.version, path: best.path, detail: `Ghidra ${best.version ?? '(version unknown)'} at ${best.path}, Java ${java.version ?? java.major}.`, remediation: '' };
}

/** Files that must exist in a JieLi pi32 toolchain folder (m-vave/fm1_open sdk/Build.ps1). */
export const JIELI_TOOLCHAIN_FILES = ['bin/clang.exe', 'bin/pi32v2-ld.exe', 'bin/LLVMgold.dll', 'bin/llvm-nm.exe', 'bin/llvm-objcopy.exe'] as const;

export interface JieliDirObservation { path: string; source: string; exists: boolean; missingFiles: string[] }

/**
 * JieLi pi32v2 toolchain: user-provided only (redistribution terms are unknown) and Windows-x64 only.
 * A directory counts when the five tools the official build uses are present; hashes are verified by
 * the SDK build itself (@fm1box/sdk), not here.
 */
export function classifyJieli(dirs: JieliDirObservation[], platform: string, arch: string): DependencyReport {
  const instances: DependencyInstance[] = dirs.map((d) => ({
    path: d.path, version: null, source: d.source,
    state: !d.exists ? 'missing' : d.missingFiles.length ? 'incompatible' : 'found',
    detail: !d.exists ? 'directory does not exist' : d.missingFiles.length ? `missing ${d.missingFiles.join(', ')}` : 'all required tools present',
  }));
  const base = { id: 'jieli-toolchain' as const, name: 'JieLi pi32v2 toolchain', need: 'restricted' as const, instances, version: null };
  const importHelp = 'Install JieLi Windows toolchain 2.5.3 yourself (see the official FM-1 SDK README) and import its `pi32` folder (normally C:\\JL\\pi32) in Settings → Dependencies. FM1box does not redistribute it: its licence terms are unknown.';
  const good = dirs.find((d) => d.exists && d.missingFiles.length === 0);
  const hostOk = platform === 'win32' && arch === 'x64';
  if (good && !hostOk) {
    return {
      ...base, state: 'incompatible', path: good.path,
      detail: `A JieLi toolchain folder exists at ${good.path}, but its tools are Windows x64 executables and this host is ${platform}/${arch}.`,
      remediation: 'Build target firmware on a Windows x64 machine or an authenticated Windows build worker; host/WASM builds use zig and are unaffected.',
    };
  }
  if (good) return { ...base, state: 'found', path: good.path, detail: `JieLi toolchain folder at ${good.path} contains the tools the official build uses (file hashes are checked at build time).`, remediation: '' };
  const broken = dirs.find((d) => d.exists);
  if (broken) {
    return { ...base, state: 'incompatible', path: broken.path, detail: `${broken.path} is not a complete pi32 toolchain folder (missing ${broken.missingFiles.join(', ')}).`, remediation: importHelp };
  }
  return {
    ...base, state: 'missing', path: null,
    detail: dirs.length ? `Configured toolchain folder(s) do not exist: ${dirs.map((d) => d.path).join(', ')}.` : `No JieLi toolchain folder is configured.${hostOk ? '' : ` Note: the official toolchain only runs on Windows x64 (this host is ${platform}/${arch}).`}`,
    remediation: importHelp,
  };
}

export function classifyCCompilers(instances: DependencyInstance[], zigAvailable: boolean): DependencyReport {
  const base = { id: 'c-compiler' as const, name: 'C/C++ compiler', need: 'optional' as const, instances };
  if (instances.length === 0) {
    return {
      ...base, state: 'missing', version: null, path: null,
      detail: 'No host C compiler (MSVC, gcc, clang) was found.',
      remediation: zigAvailable ? 'Not required: the zig toolchain provides `zig cc` for host and WASM builds.' : 'Not required if the managed zig toolchain is installed (Setup → Firmware tooling); otherwise install MSVC Build Tools, gcc or clang.',
    };
  }
  const first = instances[0]!;
  return { ...base, state: 'found', version: first.version, path: first.path, detail: instances.map((i) => `${i.source}${i.version ? ` ${i.version}` : ''}`).join('; '), remediation: '' };
}

export const GENERIC_RULES: Record<'blender' | 'java' | 'zig' | 'git' | 'python' | 'docker', GenericRule> = {
  blender: { id: 'blender', name: 'Blender', need: 'optional', minVersion: null, purpose: 'optional 3D/interface design integration', missingRemediation: 'Install Blender from https://www.blender.org/download/ or import an existing install in Settings → Dependencies. Normal editing does not need it.' },
  java: { id: 'java', name: 'Java (JDK)', need: 'optional', minVersion: null, purpose: 'needed only to run Ghidra', missingRemediation: 'Install a JDK 21 (for example Eclipse Temurin) if you want to use Ghidra.' },
  zig: { id: 'zig', name: 'zig toolchain', need: 'required', minVersion: null, purpose: 'host and WASM builds', missingRemediation: 'FM1box can download the official zig toolchain from ziglang.org (checksum-verified) into its tools directory: Setup → Firmware tooling.' },
  git: { id: 'git', name: 'Git', need: 'optional', minVersion: null, purpose: 'cloning firmware sources and versioning projects', missingRemediation: 'Install Git from https://git-scm.com/downloads. Firmware packages can still be imported as archives without it.' },
  // "Python 3.9 or newer" is the documented requirement of the community unbricker (docs/discovery/hardware-and-toolchain.md §3).
  python: { id: 'python', name: 'Python', need: 'optional', minVersion: '3.9', purpose: 'background analysis scripts and the recovery (unbricker) utility', missingRemediation: 'Install Python 3.9+ from https://www.python.org/downloads/.' },
  docker: { id: 'docker', name: 'Docker', need: 'optional', minVersion: null, purpose: 'optional containerised build workers', missingRemediation: 'Install Docker Desktop / Docker Engine only if you want containerised build workers.' },
};

export interface DependencySummary {
  id: DependencyId; name: string; state: DependencyState; need: DependencyNeed; version: string | null;
  /** One sentence saying what was observed (where it runs, how many installs, why it is outdated). */
  detail: string;
  remediation: string;
  /** Ollama only: names of the models the running instance lists (null when it could not be asked). */
  models?: string[] | null;
}

const SUMMARY_MODEL_LIMIT = 24;

export function summarizeDependencies(reports: DependencyReport[]): DependencySummary[] {
  return reports.map((r) => {
    const out: DependencySummary = { id: r.id, name: r.name, state: r.state, need: r.need, version: r.version, detail: r.detail, remediation: r.remediation };
    if (r.id === 'ollama' && r.extra && 'models' in r.extra) {
      const models = r.extra.models as OllamaModelInfo[] | null;
      out.models = Array.isArray(models) ? models.slice(0, SUMMARY_MODEL_LIMIT).map((m) => m.name) : null;
    }
    return out;
  });
}

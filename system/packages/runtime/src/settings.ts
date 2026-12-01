/**
 * Application settings: versioned, zod-validated, secret-free (pure — no node:, no DOM).
 *
 * Secrets (API keys, LAN tokens) are never part of this document: a provider only carries `secretRef`,
 * the name under which the value lives in OS credential storage (RuntimeHost.secrets). There is no
 * telemetry field and no code path that reads one.
 */
import { z } from 'zod';
import { hostPortOfUrl, type HostPort, type NetPolicyInput } from './netclass';

export const SETTINGS_VERSION = 1;

export const ProfileSchema = z.enum(['standalone', 'private-network', 'developer']);
export type Profile = z.infer<typeof ProfileSchema>;

export const ProviderKindSchema = z.enum(['ollama', 'llamacpp', 'vllm', 'openai-compatible']);
export type ProviderKind = z.infer<typeof ProviderKindSchema>;

/** http(s) URL without embedded credentials. */
export function isCredentialFreeHttpUrl(value: string): boolean {
  try {
    const u = new URL(value);
    return (u.protocol === 'http:' || u.protocol === 'https:') && !u.username && !u.password && !!u.hostname;
  } catch {
    return false;
  }
}

export const SECRET_NAME_PATTERN = /^[a-zA-Z0-9_.:-]{1,128}$/;
export const secretNameForProvider = (providerId: string): string => `provider:${providerId}:apiKey`;
export const LAN_TOKEN_SECRET = 'lan:token';

export const ProviderEndpointSchema = z.strictObject({
  id: z.string().min(1).max(64).regex(/^[a-zA-Z0-9_.-]+$/),
  kind: ProviderKindSchema,
  label: z.string().max(120).default(''),
  baseUrl: z.string().refine(isCredentialFreeHttpUrl, 'must be an http(s) URL without embedded credentials'),
  /** managed = started by FM1box; local = found on this machine; manual = typed by the operator; discovered = LAN discovery. */
  source: z.enum(['managed', 'local', 'manual', 'discovered']).default('manual'),
  /** The operator explicitly approved FM1box to contact this endpoint. */
  approved: z.boolean().default(false),
  /** Name of the credential in OS secure storage. Never the credential itself. */
  secretRef: z.string().regex(SECRET_NAME_PATTERN).nullable().default(null),
  addedAt: z.string().nullable().default(null),
  lastProbe: z.strictObject({
    at: z.string(),
    state: z.enum(['reachable', 'incompatible', 'offline', 'unauthorized']),
    serverType: z.string(),
    latencyMs: z.number().nullable(),
    modelCount: z.number().int().nonnegative(),
  }).nullable().default(null),
});
export type ProviderEndpoint = z.infer<typeof ProviderEndpointSchema>;

export const ModelRoleSchema = z.strictObject({
  providerId: z.string().min(1),
  model: z.string().min(1),
  /** Context window the harness requests (Ollama defaults to 4k under 24 GiB VRAM). */
  numCtx: z.number().int().positive().nullable().default(null),
}).nullable();
export type ModelRole = z.infer<typeof ModelRoleSchema>;

export const MODEL_ROLE_IDS = ['coding', 'vision', 'planning', 'embedding'] as const;
export type ModelRoleId = (typeof MODEL_ROLE_IDS)[number];

export const SettingsSchema = z.strictObject({
  version: z.literal(SETTINGS_VERSION),
  profile: ProfileSchema.default('standalone'),
  /** Strict offline: no external transmission of any kind (only loopback). */
  offline: z.boolean().default(false),
  /** LAN services may be contacted (only approved endpoints). Has no effect while `offline` is on. */
  lanEnabled: z.boolean().default(false),
  directories: z.strictObject({
    workspace: z.string().nullable().default(null),
    cache: z.string().nullable().default(null),
    models: z.string().nullable().default(null),
  }).prefault({}),
  /** Hardware profile id (provided by @fm1box/bridge / project-model); null = not chosen. */
  deviceProfile: z.string().nullable().default(null),
  audio: z.strictObject({
    outputDevice: z.string().nullable().default(null),
    inputDevice: z.string().nullable().default(null),
    sampleRate: z.number().int().positive().nullable().default(null),
    bufferFrames: z.number().int().positive().nullable().default(null),
  }).prefault({}),
  midi: z.strictObject({
    inputs: z.array(z.string()).default([]),
    outputs: z.array(z.string()).default([]),
    /** MIDI input the virtual FM-1 listens to by default. */
    twinInput: z.string().nullable().default(null),
  }).prefault({}),
  providers: z.array(ProviderEndpointSchema).default([]),
  modelRoles: z.strictObject({
    coding: ModelRoleSchema.default(null),
    vision: ModelRoleSchema.default(null),
    planning: ModelRoleSchema.default(null),
    embedding: ModelRoleSchema.default(null),
  }).prefault({}),
  /** User-provided locations of dependencies FM1box may not redistribute or should reuse. */
  toolchains: z.strictObject({
    jieliDirs: z.array(z.string()).default([]),
    ghidraDir: z.string().nullable().default(null),
    blenderPath: z.string().nullable().default(null),
    javaHome: z.string().nullable().default(null),
    ollamaPath: z.string().nullable().default(null),
  }).prefault({}),
  services: z.strictObject({
    /** auto = reuse a running Ollama, otherwise start a managed one; external = never start one; managed = always use the managed copy. */
    ollamaMode: z.enum(['auto', 'external', 'managed']).default('auto'),
    managedOllamaVersion: z.string().nullable().default(null),
  }).prefault({}),
});
export type Settings = z.infer<typeof SettingsSchema>;

export function defaultSettings(): Settings {
  return SettingsSchema.parse({ version: SETTINGS_VERSION });
}

// ---------------------------------------------------------------------------------------------
// Migration
// ---------------------------------------------------------------------------------------------

export type SettingsMigration = (raw: Record<string, unknown>) => Record<string, unknown>;

/** migrations[n] upgrades a version-n document to version n+1. */
export const SETTINGS_MIGRATIONS: Record<number, SettingsMigration> = {
  // v0: unversioned pre-release shape with flat directory keys and a "mode" string.
  0: (raw) => {
    const out: Record<string, unknown> = { ...raw };
    const dirs = { ...(isRecord(raw.directories) ? raw.directories : {}) } as Record<string, unknown>;
    for (const [flat, key] of [['workspaceDir', 'workspace'], ['cacheDir', 'cache'], ['modelDir', 'models']] as const) {
      if (typeof raw[flat] === 'string') dirs[key] = raw[flat];
      delete out[flat];
    }
    out.directories = dirs;
    if (typeof raw.mode === 'string' && raw.profile === undefined) {
      out.profile = raw.mode === 'lan' ? 'private-network' : raw.mode === 'dev' ? 'developer' : 'standalone';
    }
    delete out.mode;
    out.version = 1;
    return out;
  },
};

export class SettingsError extends Error {
  constructor(readonly code: 'newer_version' | 'invalid' | 'no_migration', message: string, readonly issues?: unknown) {
    super(message);
    this.name = 'SettingsError';
  }
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export interface MigrationResult {
  settings: Settings;
  fromVersion: number;
  migrated: boolean;
}

/**
 * Upgrade a raw settings document to the current version and validate it. A document written by a
 * newer FM1box is refused (never downgraded or overwritten silently).
 */
export function migrateSettings(
  raw: unknown,
  opts: { migrations?: Record<number, SettingsMigration>; targetVersion?: number } = {},
): MigrationResult {
  const migrations = opts.migrations ?? SETTINGS_MIGRATIONS;
  const target = opts.targetVersion ?? SETTINGS_VERSION;
  if (!isRecord(raw)) throw new SettingsError('invalid', 'settings document is not a JSON object');
  const fromVersion = typeof raw.version === 'number' && Number.isInteger(raw.version) ? raw.version : 0;
  if (fromVersion > target) {
    throw new SettingsError('newer_version', `settings were written by a newer FM1box (settings version ${fromVersion}, this build understands ${target})`);
  }
  let doc: Record<string, unknown> = { ...raw };
  for (let v = fromVersion; v < target; v++) {
    const step = migrations[v];
    if (!step) throw new SettingsError('no_migration', `no migration from settings version ${v} to ${v + 1}`);
    doc = step(doc);
    doc.version = v + 1;
  }
  const parsed = SettingsSchema.safeParse(doc);
  if (!parsed.success) {
    throw new SettingsError('invalid', `settings are invalid: ${formatIssues(parsed.error.issues)}`, parsed.error.issues);
  }
  return { settings: parsed.data, fromVersion, migrated: fromVersion !== target };
}

export function formatIssues(issues: readonly { path: PropertyKey[]; message: string }[]): string {
  return issues.map((i) => `${i.path.map(String).join('.') || '(root)'}: ${i.message}`).join('; ');
}

// ---------------------------------------------------------------------------------------------
// Patching
// ---------------------------------------------------------------------------------------------

export type DeepPartial<T> = T extends (infer _U)[] ? T : T extends object ? { [K in keyof T]?: DeepPartial<T[K]> } : T;
export type SettingsPatch = DeepPartial<Omit<Settings, 'version'>>;

function deepMerge(base: unknown, patch: unknown): unknown {
  if (!isRecord(base) || !isRecord(patch)) return patch;
  const out: Record<string, unknown> = { ...base };
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue;
    out[k] = isRecord(v) && isRecord(base[k]) ? deepMerge(base[k], v) : v;
  }
  return out;
}

/** Deep-merge a patch (arrays and nulls replace) and validate. Unknown keys are rejected, not dropped. */
export function applySettingsPatch(current: Settings, patch: unknown): Settings {
  if (!isRecord(patch)) throw new SettingsError('invalid', 'settings patch must be an object');
  if ('version' in patch && patch.version !== SETTINGS_VERSION) throw new SettingsError('invalid', 'version cannot be changed');
  const merged = deepMerge(current, patch) as Record<string, unknown>;
  const parsed = SettingsSchema.safeParse(merged);
  if (!parsed.success) throw new SettingsError('invalid', `settings are invalid: ${formatIssues(parsed.error.issues)}`, parsed.error.issues);
  const ids = new Set<string>();
  for (const p of parsed.data.providers) {
    if (ids.has(p.id)) throw new SettingsError('invalid', `duplicate provider id "${p.id}"`);
    ids.add(p.id);
  }
  return parsed.data;
}

/** Top-level keys that change the security posture: only the local operator may change them. */
export const OPERATOR_ONLY_SETTINGS = ['profile', 'offline', 'lanEnabled', 'providers', 'services'] as const;

export function touchesOperatorOnlySettings(patch: unknown): string[] {
  if (!isRecord(patch)) return [];
  return OPERATOR_ONLY_SETTINGS.filter((k) => k in patch);
}

/** Network flags implied by picking a profile (offline is left alone: provisioning may still be needed). */
export function profileDefaults(profile: Profile): { lanEnabled: boolean } {
  return { lanEnabled: profile !== 'standalone' };
}

// ---------------------------------------------------------------------------------------------
// Derived views
// ---------------------------------------------------------------------------------------------

/** What the net gateway needs from settings. */
export function netPolicyFromSettings(settings: Settings, sessionApprovals: HostPort[] = []): NetPolicyInput {
  const approved: HostPort[] = [...sessionApprovals];
  const configured: HostPort[] = [];
  for (const p of settings.providers) {
    const hp = hostPortOfUrl(p.baseUrl);
    if (!hp) continue;
    configured.push(hp);
    if (p.approved) approved.push(hp);
  }
  return { offline: settings.offline, lanEnabled: settings.lanEnabled, approvedEndpoints: approved, configuredInferenceHosts: configured };
}

/** The slice of @fm1box/tools PolicySettings that settings own. */
export function toolPolicyFromSettings(settings: Settings): { offline: boolean; lanEnabled: boolean } {
  return { offline: settings.offline, lanEnabled: settings.lanEnabled };
}

const SECRET_KEY = /(token|secret|passw(or)?d|api[-_]?key|authorization|credential|cookie)/i;
/** Keys that hold the *name* of a stored credential, not its value. */
const SECRET_NAME_KEYS = new Set(['secretRef', 'secretNames']);

/**
 * Defensive scrub for anything that leaves the app as a diagnostics file: values under secret-looking
 * keys, bearer tokens and URL credentials are replaced. `secretRef` / `secretNames` (names, not values) are kept.
 */
export function redactSecrets<T>(value: T): T {
  const scrubString = (s: string): string =>
    s
      .replace(/(\b[a-zA-Z][a-zA-Z0-9+.-]*:\/\/)[^/\s:@]+:[^/\s@]+@/g, '$1[redacted]@')
      .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{6,}/g, '$1 [redacted]')
      .replace(/\b(sk|pk|ghp|gho|hf)[-_][A-Za-z0-9_-]{16,}\b/g, '[redacted]');
  const walk = (v: unknown, key?: string): unknown => {
    if (typeof v === 'string') {
      if (key && !SECRET_NAME_KEYS.has(key) && SECRET_KEY.test(key)) return v ? '[redacted]' : v;
      return scrubString(v);
    }
    if (Array.isArray(v)) return v.map((x) => walk(x, key));
    if (isRecord(v)) {
      const out: Record<string, unknown> = {};
      for (const [k, x] of Object.entries(v)) out[k] = walk(x, k);
      return out;
    }
    return v;
  };
  return walk(value) as T;
}

// ---------------------------------------------------------------------------------------------
// Views returned by the settings tools
// ---------------------------------------------------------------------------------------------

export interface SettingsLoadReport {
  /** fresh = no file yet; loaded = read as is; migrated = upgraded from an older version; recovered = file was unusable, defaults are in effect. */
  outcome: 'fresh' | 'loaded' | 'migrated' | 'recovered';
  fromVersion: number | null;
  /** Copy of the previous file, when one was made (migration or recovery). */
  backupFile: string | null;
  problem: string | null;
}

/** Result of the `settings.get` tool. */
export interface SettingsView {
  settings: Settings;
  /** Directories in effect after defaults are applied. */
  effective: { workspace: string; cache: string; models: string; modelsSource: string; managedTools: string; userData: string };
  /** Names only; values never leave OS credential storage. */
  secrets: { available: boolean; names: string[] };
  load: SettingsLoadReport | null;
}

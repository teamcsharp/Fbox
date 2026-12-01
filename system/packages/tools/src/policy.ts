/**
 * Default policy engine. A model can never talk itself past these rules: the decision depends only on the
 * tool's declared permissions, the caller source and operator-controlled settings — not on model output.
 */
import type { Permission, Policy, PolicyDecision, ToolDef, ToolSource } from './registry';

/** Operator-controlled inputs of {@link DefaultPolicy}; read fresh on every call, so a settings change applies to the next call. */
export interface PolicySettings {
  /** Strict offline: no external transmission of any kind. */
  offline: boolean;
  /** LAN services explicitly enabled by the operator. */
  lanEnabled: boolean;
  /** Permissions the operator has pre-granted to the agent for this session. */
  agentGrants: Permission[];
  /** Permissions extensions may use. */
  extensionGrants: Permission[];
}

/** Online, LAN off; the agent may read/write the project, read files, run managed processes and read devices without asking; extensions may only read the project. */
export const DEFAULT_POLICY_SETTINGS: PolicySettings = {
  offline: false,
  lanEnabled: false,
  agentGrants: ['project.read', 'project.write', 'fs.read', 'exec', 'device.read'],
  extensionGrants: ['project.read'],
};

/** Permissions that always need a fresh, explicit operator approval — for every caller, every time. */
const ALWAYS_ASK: Permission[] = ['flash'];
/** Permissions that need approval unless the human operator performed the action directly. */
const ASK_UNLESS_USER: Permission[] = ['destructive', 'network', 'device.write', 'secrets', 'fs.write'];

/**
 * The product policy, in order: strict offline denies `network`; `lan` needs LAN enabled and offline off; extensions are
 * denied `flash` / `secrets` and asked for anything not granted; `flash` always asks (every caller, every time);
 * user / system calls are otherwise allowed; the agent is denied `secrets` and asked for any permission not in `agentGrants`.
 */
export class DefaultPolicy implements Policy {
  constructor(private getSettings: () => PolicySettings) {}

  evaluate(tool: ToolDef, _input: unknown, source: ToolSource): PolicyDecision {
    const s = this.getSettings();
    const perms = tool.permissions;

    if (s.offline && perms.includes('network')) {
      return { action: 'deny', reason: 'strict offline mode is on (no external data transmission)' };
    }
    if (perms.includes('lan') && (!s.lanEnabled || s.offline)) {
      return { action: 'deny', reason: s.offline ? 'strict offline mode is on' : 'LAN services are not enabled in Settings' };
    }
    if (source === 'extension') {
      const missing = perms.filter((p) => !s.extensionGrants.includes(p));
      if (missing.some((p) => p === 'flash' || p === 'secrets')) return { action: 'deny', reason: `extensions may not use ${missing.join(', ')}` };
      if (missing.length) return { action: 'ask', reason: `extension requests ${missing.join(', ')}` };
    }
    if (perms.some((p) => ALWAYS_ASK.includes(p))) {
      return { action: 'ask', reason: 'physical flashing always requires explicit operator approval' };
    }
    if (source === 'user' || source === 'system') return { action: 'allow' };

    // agent
    if (perms.includes('secrets')) return { action: 'deny', reason: 'the agent may not access stored credentials' };
    const needsAsk = perms.filter((p) => ASK_UNLESS_USER.includes(p) && !s.agentGrants.includes(p));
    if (needsAsk.length) return { action: 'ask', reason: `agent requests ${needsAsk.join(', ')}` };
    const ungranted = perms.filter((p) => !s.agentGrants.includes(p) && !ASK_UNLESS_USER.includes(p));
    if (ungranted.length) return { action: 'ask', reason: `agent requests ${ungranted.join(', ')}` };
    return { action: 'allow' };
  }
}

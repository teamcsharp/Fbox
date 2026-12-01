import { describe, expect, it } from 'vitest';
import {
  SETTINGS_VERSION, SettingsError, SettingsSchema, applySettingsPatch, defaultSettings, migrateSettings, netPolicyFromSettings, profileDefaults,
  redactSecrets, touchesOperatorOnlySettings,
} from './settings';

describe('settings schema', () => {
  it('defaults to the standalone profile, online, LAN off, nothing configured', () => {
    const s = defaultSettings();
    expect(s).toMatchObject({ version: SETTINGS_VERSION, profile: 'standalone', offline: false, lanEnabled: false, providers: [], deviceProfile: null });
    expect(s.directories).toEqual({ workspace: null, cache: null, models: null });
    expect(s.modelRoles).toEqual({ coding: null, vision: null, planning: null, embedding: null });
  });

  it('has no telemetry field and rejects unknown keys instead of dropping them', () => {
    expect(JSON.stringify(defaultSettings()).toLowerCase()).not.toContain('telemetry');
    expect(() => applySettingsPatch(defaultSettings(), { telemetry: true })).toThrow(SettingsError);
    expect(() => applySettingsPatch(defaultSettings(), { apiKey: 'sk-123' })).toThrow(/apiKey|unrecognized/i);
    expect(SettingsSchema.safeParse({ ...defaultSettings(), extra: 1 }).success).toBe(false);
  });

  it('never accepts a secret inside a provider entry', () => {
    const provider = { id: 'spark', kind: 'ollama', baseUrl: 'http://10.0.0.5:11434' };
    expect(() => applySettingsPatch(defaultSettings(), { providers: [{ ...provider, apiKey: 'secret' }] })).toThrow(SettingsError);
    expect(() => applySettingsPatch(defaultSettings(), { providers: [{ ...provider, baseUrl: 'http://user:pass@10.0.0.5:11434' }] })).toThrow(/credentials/);
    expect(() => applySettingsPatch(defaultSettings(), { providers: [{ ...provider, baseUrl: 'file:///etc/passwd' }] })).toThrow(SettingsError);
    const ok = applySettingsPatch(defaultSettings(), { providers: [{ ...provider, secretRef: 'provider:spark:apiKey' }] });
    expect(ok.providers[0]).toMatchObject({ id: 'spark', approved: false, source: 'manual', secretRef: 'provider:spark:apiKey' });
    expect(() => applySettingsPatch(ok, { providers: [...ok.providers, { ...provider }] })).toThrow(/duplicate provider/);
  });

  it('deep-merges patches, replaces arrays and validates the result', () => {
    let s = applySettingsPatch(defaultSettings(), { directories: { workspace: 'D:/projects' }, midi: { inputs: ['A', 'B'] } });
    s = applySettingsPatch(s, { directories: { cache: 'D:/cache' }, midi: { inputs: ['C'] }, audio: { sampleRate: 44100 } });
    expect(s.directories).toEqual({ workspace: 'D:/projects', cache: 'D:/cache', models: null });
    expect(s.midi.inputs).toEqual(['C']);
    expect(s.audio.sampleRate).toBe(44100);
    expect(() => applySettingsPatch(s, { profile: 'cloud' })).toThrow(SettingsError);
    expect(() => applySettingsPatch(s, { audio: { sampleRate: -1 } })).toThrow(SettingsError);
    expect(() => applySettingsPatch(s, { version: 2 })).toThrow(/version/);
    expect(() => applySettingsPatch(s, 'nope')).toThrow(SettingsError);
  });

  it('flags operator-only keys and maps profiles to LAN defaults', () => {
    expect(touchesOperatorOnlySettings({ offline: false, directories: {} })).toEqual(['offline']);
    expect(touchesOperatorOnlySettings({ lanEnabled: true, providers: [], profile: 'developer' })).toEqual(['profile', 'lanEnabled', 'providers']);
    expect(touchesOperatorOnlySettings({ audio: {} })).toEqual([]);
    expect(profileDefaults('standalone')).toEqual({ lanEnabled: false });
    expect(profileDefaults('private-network')).toEqual({ lanEnabled: true });
  });

  it('derives the gateway policy: only approved providers become approved endpoints', () => {
    const s = applySettingsPatch(defaultSettings(), {
      lanEnabled: true,
      providers: [
        { id: 'a', kind: 'ollama', baseUrl: 'http://10.0.0.5:11434', approved: true },
        { id: 'b', kind: 'vllm', baseUrl: 'http://10.0.0.6:8000/v1', approved: false },
        { id: 'c', kind: 'openai-compatible', baseUrl: 'https://box.lan' },
      ],
    });
    const p = netPolicyFromSettings(s, [{ host: '10.0.0.9', port: 1234 }]);
    expect(p.approvedEndpoints).toEqual([{ host: '10.0.0.9', port: 1234 }, { host: '10.0.0.5', port: 11434 }]);
    expect(p.configuredInferenceHosts).toEqual([{ host: '10.0.0.5', port: 11434 }, { host: '10.0.0.6', port: 8000 }, { host: 'box.lan', port: 443 }]);
    expect(p).toMatchObject({ offline: false, lanEnabled: true });
  });
});

describe('settings migration', () => {
  it('upgrades the unversioned pre-release shape', () => {
    const r = migrateSettings({ workspaceDir: 'C:/ws', modelDir: 'E:/models', mode: 'lan', offline: true });
    expect(r).toMatchObject({ fromVersion: 0, migrated: true });
    expect(r.settings).toMatchObject({ version: 1, profile: 'private-network', offline: true, directories: { workspace: 'C:/ws', models: 'E:/models', cache: null } });
  });

  it('leaves a current document alone and fills new defaults', () => {
    const r = migrateSettings({ version: 1, offline: true });
    expect(r).toMatchObject({ fromVersion: 1, migrated: false });
    expect(r.settings.offline).toBe(true);
    expect(r.settings.services.ollamaMode).toBe('auto');
  });

  it('runs every migration hook in order up to the target version', () => {
    const calls: number[] = [];
    // Three hooks below the current version: each runs once, in order, and the runner stamps the version.
    const r = migrateSettings({ version: -2, legacyFlag: true }, {
      migrations: {
        [-2]: (raw) => { calls.push(-2); const { legacyFlag, ...rest } = raw; return { ...rest, offline: !!legacyFlag }; },
        [-1]: (raw) => { calls.push(-1); return { ...raw, lanEnabled: true, version: 999 }; },
        0: (raw) => { calls.push(0); return raw; },
      },
    });
    expect(calls).toEqual([-2, -1, 0]);
    expect(r).toMatchObject({ fromVersion: -2, migrated: true });
    expect(r.settings).toMatchObject({ version: SETTINGS_VERSION, offline: true, lanEnabled: true });
  });

  it('refuses documents from a newer version, missing migrations and invalid results', () => {
    expect(() => migrateSettings({ version: SETTINGS_VERSION + 1 })).toThrow(/newer FM1box/);
    expect(() => migrateSettings({ version: 0 }, { migrations: {} })).toThrow(/no migration/);
    expect(() => migrateSettings({ version: 1, profile: 'nope' })).toThrow(/invalid/);
    expect(() => migrateSettings('[]')).toThrow(SettingsError);
    expect(() => migrateSettings(null)).toThrow(SettingsError);
  });
});

describe('redactSecrets', () => {
  it('scrubs secret-looking keys, bearer tokens and URL credentials, but keeps secretRef names', () => {
    const out = redactSecrets({
      apiKey: 'sk-abcdefghijklmnopqrstuvwxyz', password: 'hunter2', nested: { Authorization: 'Bearer abc.def.ghi', token: '' },
      secretRef: 'provider:x:apiKey', note: 'curl -H "Authorization: Bearer abcdef123456" http://u:p@host/x', list: ['https://a:b@c.d/e', 'plain'],
      count: 3, flag: true, nothing: null,
    });
    expect(out.apiKey).toBe('[redacted]');
    expect(out.password).toBe('[redacted]');
    expect(out.nested).toEqual({ Authorization: '[redacted]', token: '' });
    expect(out.secretRef).toBe('provider:x:apiKey');
    expect(out.note).toBe('curl -H "Authorization: Bearer [redacted]" http://[redacted]@host/x');
    expect(out.list).toEqual(['https://[redacted]@c.d/e', 'plain']);
    expect(out).toMatchObject({ count: 3, flag: true, nothing: null });
  });
});

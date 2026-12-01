/**
 * Secret storage backed by the OS credential facilities through Electron safeStorage (DPAPI on Windows,
 * Keychain on macOS, libsecret/kwallet on Linux). Values are stored encrypted in the user-data directory;
 * they never enter settings files, project files, exports or logs.
 */
import { safeStorage } from 'electron';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

export interface SecretStore {
  get(key: string): Promise<string | undefined>;
  set(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
  /** Names only — never values. */
  list(): Promise<string[]>;
  /** Whether OS-level encryption is actually available on this system. */
  available(): boolean;
}

export function createSecretStore(file: string): SecretStore {
  let cache: Record<string, string> | null = null;
  const load = async (): Promise<Record<string, string>> => {
    if (cache) return cache;
    try { cache = JSON.parse(await readFile(file, 'utf8')) as Record<string, string>; } catch { cache = {}; }
    return cache!;
  };
  const save = async (): Promise<void> => {
    await mkdir(dirname(file), { recursive: true });
    const tmp = `${file}.tmp-${process.pid}`;
    await writeFile(tmp, JSON.stringify(cache ?? {}, null, 2), { encoding: 'utf8', mode: 0o600 });
    await rename(tmp, file);
  };
  const requireCrypto = () => {
    if (!safeStorage.isEncryptionAvailable()) {
      throw Object.assign(new Error('OS credential storage is not available on this system; secrets cannot be stored.'), { code: 'secret_storage_unavailable' });
    }
    // On Linux, refuse the plaintext fallback backend: an unencrypted "secret store" is not acceptable.
    const backend = (safeStorage as unknown as { getSelectedStorageBackend?: () => string }).getSelectedStorageBackend?.();
    if (backend === 'basic_text') {
      throw Object.assign(new Error('No keyring (libsecret/kwallet) is available; refusing to store secrets unencrypted.'), { code: 'secret_storage_unavailable' });
    }
  };
  return {
    available: () => {
      try { requireCrypto(); return true; } catch { return false; }
    },
    async get(key) {
      const data = await load();
      const enc = data[key];
      if (!enc) return undefined;
      requireCrypto();
      try { return safeStorage.decryptString(Buffer.from(enc, 'base64')); } catch { return undefined; }
    },
    async set(key, value) {
      if (!/^[A-Za-z0-9._:-]{1,120}$/.test(key)) throw Object.assign(new Error('Invalid secret name'), { code: 'invalid_input' });
      requireCrypto();
      const data = await load();
      data[key] = safeStorage.encryptString(value).toString('base64');
      await save();
    },
    async delete(key) {
      const data = await load();
      if (key in data) { delete data[key]; await save(); }
    },
    async list() {
      return Object.keys(await load()).sort();
    },
  };
}

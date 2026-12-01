/**
 * Settings store: one JSON file in the app data directory, validated on every load and write, written
 * atomically, migrated on load. An unreadable or newer-version file is never overwritten silently: it
 * is copied aside first and the problem is reported.
 */
import { promises as fsp } from 'node:fs';
import {
  SETTINGS_VERSION, SettingsError, applySettingsPatch, defaultSettings, migrateSettings,
  type Settings, type SettingsLoadReport, type SettingsMigration,
} from '../settings';

export type { SettingsLoadReport };
import { errMessage, readJsonFile, writeFileAtomic } from './exec';

export interface SettingsStore {
  readonly file: string;
  load(): Promise<SettingsLoadReport>;
  /** Current settings (defaults until load() has run). */
  get(): Settings;
  /** Deep-merge a patch, validate, write atomically, notify. Rejects (SettingsError) without changing anything when invalid. */
  update(patch: unknown): Promise<Settings>;
  replace(next: Settings): Promise<Settings>;
  onChange(listener: (next: Settings, previous: Settings) => void): () => void;
}

export interface SettingsStoreOptions {
  file: string;
  log?: (level: 'info' | 'warn' | 'error', message: string) => void;
  /** Override the migration table (tests, future versions). */
  migrations?: Record<number, SettingsMigration>;
  now?: () => Date;
}

export function createSettingsStore(options: SettingsStoreOptions): SettingsStore {
  const { file } = options;
  const log = options.log ?? (() => undefined);
  const listeners = new Set<(next: Settings, previous: Settings) => void>();
  let current = defaultSettings();
  // Writes are serialised so two updates can never interleave their read-modify-write.
  let chain: Promise<unknown> = Promise.resolve();

  const stamp = () => (options.now?.() ?? new Date()).toISOString().replace(/[:.]/g, '-');
  async function backup(suffix: string): Promise<string | null> {
    const target = `${file}.${suffix}-${stamp()}`;
    try {
      await fsp.copyFile(file, target);
      return target;
    } catch (err) {
      log('warn', `could not back up ${file}: ${errMessage(err)}`);
      return null;
    }
  }

  async function persist(next: Settings): Promise<Settings> {
    await writeFileAtomic(file, `${JSON.stringify(next, null, 2)}\n`);
    const previous = current;
    current = next;
    for (const l of listeners) {
      try {
        l(next, previous);
      } catch (err) {
        log('warn', `settings listener failed: ${errMessage(err)}`);
      }
    }
    return next;
  }

  const enqueue = <T>(work: () => Promise<T>): Promise<T> => {
    const p = chain.then(work, work);
    chain = p.catch(() => undefined);
    return p;
  };

  return {
    file,
    async load() {
      const read = await readJsonFile(file);
      if (!read.found) {
        current = defaultSettings();
        return { outcome: 'fresh', fromVersion: null, backupFile: null, problem: null };
      }
      if (read.error) {
        const backupFile = await backup('corrupt');
        current = defaultSettings();
        log('error', `settings file is unreadable (${read.error}); defaults are in effect, original kept at ${backupFile ?? '(backup failed)'}`);
        return { outcome: 'recovered', fromVersion: null, backupFile, problem: read.error };
      }
      try {
        const result = migrateSettings(read.value, { migrations: options.migrations });
        if (result.migrated) {
          const backupFile = await backup(`v${result.fromVersion}`);
          current = result.settings;
          await writeFileAtomic(file, `${JSON.stringify(current, null, 2)}\n`);
          log('info', `settings migrated from version ${result.fromVersion} to ${SETTINGS_VERSION}`);
          return { outcome: 'migrated', fromVersion: result.fromVersion, backupFile, problem: null };
        }
        current = result.settings;
        return { outcome: 'loaded', fromVersion: result.fromVersion, backupFile: null, problem: null };
      } catch (err) {
        const problem = errMessage(err);
        const code = err instanceof SettingsError ? err.code : 'invalid';
        const backupFile = await backup(code === 'newer_version' ? 'newer' : 'invalid');
        current = defaultSettings();
        log('error', `settings could not be used (${problem}); defaults are in effect, original kept at ${backupFile ?? '(backup failed)'}`);
        return { outcome: 'recovered', fromVersion: null, backupFile, problem };
      }
    },
    get: () => current,
    update: (patch) => enqueue(() => persist(applySettingsPatch(current, patch))),
    replace: (next) => enqueue(() => persist(applySettingsPatch(defaultSettings(), next))),
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

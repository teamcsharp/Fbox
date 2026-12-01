import { promises as fsp } from 'node:fs';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SETTINGS_VERSION, SettingsError, defaultSettings } from '../settings';
import { readJsonFile, writeFileAtomic } from './exec';
import { createSettingsStore } from './settings-store';
import { removeDir, tempDir } from './test-helpers';

let dir: string;
let file: string;
beforeEach(async () => {
  dir = await tempDir();
  file = path.join(dir, 'data', 'settings.json');
});
afterEach(() => removeDir(dir));

const ls = async () => (await fsp.readdir(path.dirname(file)).catch(() => [] as string[])).sort();

describe('settings store', () => {
  it('starts fresh with defaults and only writes when something changes', async () => {
    const store = createSettingsStore({ file });
    expect(await store.load()).toEqual({ outcome: 'fresh', fromVersion: null, backupFile: null, problem: null });
    expect(store.get()).toEqual(defaultSettings());
    expect(await ls()).toEqual([]);
    const changes: [boolean, boolean][] = [];
    store.onChange((next, prev) => changes.push([prev.offline, next.offline]));
    const next = await store.update({ offline: true, directories: { workspace: 'D:/projects' } });
    expect(next.offline).toBe(true);
    expect(changes).toEqual([[false, true]]);
    expect(await ls()).toEqual(['settings.json']); // the temp file was renamed away
    expect(JSON.parse(await fsp.readFile(file, 'utf8'))).toMatchObject({ version: SETTINGS_VERSION, offline: true, directories: { workspace: 'D:/projects' } });
  });

  it('persists across instances', async () => {
    const a = createSettingsStore({ file });
    await a.load();
    await a.update({ profile: 'developer', lanEnabled: true, midi: { inputs: ['FM-1 MIDI 1'] } });
    const b = createSettingsStore({ file });
    expect(await b.load()).toMatchObject({ outcome: 'loaded', fromVersion: SETTINGS_VERSION });
    expect(b.get()).toMatchObject({ profile: 'developer', lanEnabled: true, midi: { inputs: ['FM-1 MIDI 1'] } });
  });

  it('rejects invalid updates without touching the file or memory', async () => {
    const store = createSettingsStore({ file });
    await store.load();
    await store.update({ offline: true });
    const before = await fsp.readFile(file, 'utf8');
    await expect(store.update({ profile: 'cloud' })).rejects.toBeInstanceOf(SettingsError);
    await expect(store.update({ providers: [{ id: 'x', kind: 'ollama', baseUrl: 'http://h:1', apiKey: 'sk-secret' }] })).rejects.toBeInstanceOf(SettingsError);
    await expect(store.update({ telemetry: { enabled: true } })).rejects.toBeInstanceOf(SettingsError);
    expect(await fsp.readFile(file, 'utf8')).toBe(before);
    expect(store.get().offline).toBe(true);
    // the store keeps working after a rejected update
    expect((await store.update({ offline: false })).offline).toBe(false);
  });

  it('serialises concurrent updates: none is lost', async () => {
    const store = createSettingsStore({ file });
    await store.load();
    await Promise.all([
      store.update({ directories: { workspace: 'W' } }), store.update({ directories: { cache: 'C' } }), store.update({ directories: { models: 'M' } }),
      store.update({ offline: true }), store.update({ deviceProfile: 'fm1-rev-a' }),
    ]);
    const onDisk = JSON.parse(await fsp.readFile(file, 'utf8'));
    expect(onDisk).toMatchObject({ offline: true, deviceProfile: 'fm1-rev-a', directories: { workspace: 'W', cache: 'C', models: 'M' } });
    expect(await ls()).toEqual(['settings.json']);
  });

  it('migrates an older file on load, keeps a backup and writes the new version', async () => {
    await fsp.mkdir(path.dirname(file), { recursive: true });
    await fsp.writeFile(file, JSON.stringify({ workspaceDir: 'C:/old-ws', mode: 'lan', offline: false }));
    const logs: string[] = [];
    const store = createSettingsStore({ file, log: (_l, m) => logs.push(m), now: () => new Date('2026-12-01T10:00:00.000Z') });
    const report = await store.load();
    expect(report).toMatchObject({ outcome: 'migrated', fromVersion: 0, problem: null });
    expect(report.backupFile).toBe(`${file}.v0-2026-12-01T10-00-00-000Z`);
    expect(JSON.parse(await fsp.readFile(report.backupFile!, 'utf8'))).toEqual({ workspaceDir: 'C:/old-ws', mode: 'lan', offline: false });
    expect(store.get()).toMatchObject({ version: 1, profile: 'private-network', directories: { workspace: 'C:/old-ws' } });
    expect(JSON.parse(await fsp.readFile(file, 'utf8'))).toMatchObject({ version: 1, profile: 'private-network' });
    expect(logs.join(' ')).toContain('migrated from version 0 to 1');
    // loading again is a plain load
    expect(await createSettingsStore({ file }).load()).toMatchObject({ outcome: 'loaded' });
  });

  it('runs a custom migration hook table', async () => {
    await fsp.mkdir(path.dirname(file), { recursive: true });
    await fsp.writeFile(file, JSON.stringify({ version: 0, oldOffline: 'yes' }));
    const store = createSettingsStore({ file, migrations: { 0: (raw) => { const { oldOffline, ...rest } = raw; return { ...rest, offline: oldOffline === 'yes' }; } } });
    expect(await store.load()).toMatchObject({ outcome: 'migrated', fromVersion: 0 });
    expect(store.get().offline).toBe(true);
  });

  it('never overwrites a file it cannot use: corrupt, invalid and newer-version files are kept aside', async () => {
    await fsp.mkdir(path.dirname(file), { recursive: true });
    const stamp = { now: () => new Date('2026-12-01T10:00:00.000Z') };

    await fsp.writeFile(file, '{"version":1,"offline":tr');
    let store = createSettingsStore({ file, ...stamp });
    let report = await store.load();
    expect(report).toMatchObject({ outcome: 'recovered' });
    expect(report.problem).toMatch(/invalid JSON/);
    expect(await fsp.readFile(report.backupFile!, 'utf8')).toBe('{"version":1,"offline":tr');
    expect(store.get()).toEqual(defaultSettings());
    expect(await fsp.readFile(file, 'utf8')).toBe('{"version":1,"offline":tr'); // untouched until the operator changes a setting

    await fsp.writeFile(file, JSON.stringify({ version: SETTINGS_VERSION + 4, offline: true, future: 1 }));
    store = createSettingsStore({ file, ...stamp });
    report = await store.load();
    expect(report.outcome).toBe('recovered');
    expect(report.problem).toMatch(/newer FM1box/);
    expect(report.backupFile).toContain('.newer-');
    expect(JSON.parse(await fsp.readFile(report.backupFile!, 'utf8')).future).toBe(1);

    await fsp.writeFile(file, JSON.stringify({ version: 1, profile: 'cloud' }));
    report = await createSettingsStore({ file, ...stamp }).load();
    expect(report).toMatchObject({ outcome: 'recovered' });
    expect(report.backupFile).toContain('.invalid-');
  });
});

describe('atomic file write', () => {
  it('replaces the target in one step and leaves no temp files', async () => {
    const target = path.join(dir, 'nested', 'state.json');
    await writeFileAtomic(target, '{"a":1}');
    await writeFileAtomic(target, '{"a":2}');
    expect(await fsp.readFile(target, 'utf8')).toBe('{"a":2}');
    expect(await fsp.readdir(path.dirname(target))).toEqual(['state.json']);
  });

  it('a failed write leaves the previous content intact', async () => {
    const target = path.join(dir, 'state.json');
    await writeFileAtomic(target, 'old');
    // The destination's parent is a file, so the write cannot even create its temp file.
    await expect(writeFileAtomic(path.join(target, 'child.json'), 'new')).rejects.toThrow();
    expect(await fsp.readFile(target, 'utf8')).toBe('old');
    expect(await fsp.readdir(dir)).toEqual(['state.json']);
  });

  it('many interleaved writers never produce a torn file', async () => {
    const target = path.join(dir, 'race.json');
    const docs = Array.from({ length: 25 }, (_, i) => JSON.stringify({ i, pad: 'x'.repeat(20_000 + i) }));
    await Promise.all(docs.map((d) => writeFileAtomic(target, d)));
    const read = await readJsonFile(target);
    expect(read.error).toBeUndefined();
    expect(docs).toContain(JSON.stringify(read.value));
    expect(await fsp.readdir(dir)).toEqual(['race.json']);
  });

  it('readJsonFile distinguishes missing, invalid and valid', async () => {
    expect(await readJsonFile(path.join(dir, 'none.json'))).toEqual({ found: false });
    await fsp.writeFile(path.join(dir, 'bad.json'), '{');
    expect(await readJsonFile(path.join(dir, 'bad.json'))).toMatchObject({ found: true, error: expect.stringContaining('invalid JSON') });
    await fsp.writeFile(path.join(dir, 'bom.json'), '\uFEFF{"ok":true}');
    expect(await readJsonFile(path.join(dir, 'bom.json'))).toEqual({ found: true, value: { ok: true } });
  });
});

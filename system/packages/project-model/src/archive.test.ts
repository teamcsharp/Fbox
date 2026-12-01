import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { strToU8, zipSync } from 'fflate';
import {
  ArchiveError, assertSafeRelativePath, cmd, createEmptyProject, DATA_FILE, exclusionReason, exportInstrument, exportScreen,
  importElement, packArchive, ProjectStore, readProjectFromArchive, Screen, sha256Hex, unpackArchive, type Widget,
} from './index';

const code = (fn: () => unknown): string => {
  try { fn(); } catch (e) { return e instanceof ArchiveError ? e.code : `other:${(e as Error).message}`; }
  return 'no-error';
};

describe('archive path safety (negative test N9)', () => {
  it('rejects every traversal / absolute / device form', () => {
    const bad = [
      '../evil.txt', 'a/../../evil', '/etc/passwd', 'C:/Windows/x', 'C:\\Windows\\x', '\\\\server\\share\\x', 'a\\b', './a', 'a//b', 'a/./b',
      '~/x', 'a/con', 'nul.txt', 'COM1', 'a/b.', 'a/b ', 'file\u0000name', 'a:stream', '', 'x'.repeat(401),
    ];
    for (const p of bad) expect(code(() => assertSafeRelativePath(p)), p).toBe('unsafe_path');
    for (const ok of ['a.txt', 'assets/img/logo.png', 'src/main.c', '.fm1box/history.jsonl', 'dir/']) expect(assertSafeRelativePath(ok)).toBeTruthy();
  });

  it('refuses a crafted zip whose entry escapes the archive root', () => {
    const manifest = { format: 'fm1box-archive', formatVersion: 1, kind: 'fm1box', projectSchemaVersion: 1, name: 'x', createdAt: 'now', contents: [] };
    const evil = zipSync({ 'manifest.json': strToU8(JSON.stringify(manifest)), '../../outside.txt': strToU8('pwn') });
    expect(code(() => unpackArchive(evil))).toBe('unsafe_path');
    const abs = zipSync({ 'manifest.json': strToU8(JSON.stringify(manifest)), 'C:/Users/x/startup.bat': strToU8('pwn') });
    expect(code(() => unpackArchive(abs))).toBe('unsafe_path');
  });

  it('enforces size and count limits before trusting content', () => {
    const { bytes } = packArchive({ kind: 'fm1box', name: 'p', files: { [DATA_FILE.fm1box]: strToU8('{}'), 'a.bin': new Uint8Array(5000), 'b.bin': new Uint8Array(5000) } });
    expect(code(() => unpackArchive(bytes, { limits: { maxFiles: 2 } }))).toBe('too_large');
    expect(code(() => unpackArchive(bytes, { limits: { maxFileBytes: 1000 } }))).toBe('too_large');
    expect(code(() => unpackArchive(new Uint8Array([1, 2, 3, 4])))).toBe('invalid_archive');
  });

  it('detects tampering through manifest hashes and unlisted files', () => {
    const { manifest } = packArchive({ kind: 'fm1box', name: 'p', files: { [DATA_FILE.fm1box]: strToU8('{"a":1}') } });
    const tampered = zipSync({ 'manifest.json': strToU8(JSON.stringify(manifest)), [DATA_FILE.fm1box]: strToU8('{"a":2}') });
    expect(code(() => unpackArchive(tampered))).toBe('hash_mismatch');
    const extra = zipSync({ 'manifest.json': strToU8(JSON.stringify(manifest)), [DATA_FILE.fm1box]: strToU8('{"a":1}'), 'smuggled.exe': strToU8('x') });
    expect(code(() => unpackArchive(extra))).toBe('invalid_archive');
  });
});

describe('archives', () => {
  it('sha256 matches the platform implementation', () => {
    for (const s of ['', 'abc', 'x'.repeat(1000), 'FM1box'.repeat(11)]) {
      expect(sha256Hex(strToU8(s))).toBe(createHash('sha256').update(s).digest('hex'));
    }
  });

  it('packs deterministically (same input → identical bytes) and round-trips a project', () => {
    const project = createEmptyProject('Roundtrip', 'prj_fixed', new Date('2026-01-01T00:00:00Z'));
    const files = { [DATA_FILE.fm1box]: strToU8(JSON.stringify(project)), 'assets/a.bin': new Uint8Array([1, 2, 3]), 'src/main.c': strToU8('int main(){}') };
    const now = new Date('2026-01-02T00:00:00Z');
    const a = packArchive({ kind: 'fm1box', name: 'Roundtrip', files, now, dependencyLocks: { toolchain: 'jieli-2.5.3' } });
    const b = packArchive({ kind: 'fm1box', name: 'Roundtrip', files, now, dependencyLocks: { toolchain: 'jieli-2.5.3' } });
    expect(sha256Hex(a.bytes)).toBe(sha256Hex(b.bytes));
    const un = unpackArchive(a.bytes, { expectKind: 'fm1box' });
    expect(Object.keys(un.files).sort()).toEqual(['assets/a.bin', 'project.fm1box.json', 'src/main.c']);
    expect(un.manifest.dependencyLocks.toolchain).toBe('jieli-2.5.3');
    const imported = readProjectFromArchive(un);
    expect(imported.name).toBe('Roundtrip');
    expect(imported.id).not.toBe('prj_fixed'); // an import is a fork with a new identity
    expect(code(() => unpackArchive(a.bytes, { expectKind: 'fm1screen' }))).toBe('wrong_kind');
  });

  it('never packs secrets, backups or conversations by default', () => {
    expect(exclusionReason('.fm1box/conversations/t1.jsonl')).toMatch(/conversations/);
    expect(exclusionReason('backups/device-2026.bin')).toMatch(/backups/);
    expect(exclusionReason('.env')).toBeTruthy();
    expect(exclusionReason('keys/id_rsa')).toBeTruthy();
    expect(exclusionReason('src/main.c')).toBeNull();
    expect(exclusionReason('assets/logo.png')).toBeNull();
    expect(exclusionReason('.fm1box/history.jsonl')).toBeNull();
  });

  it('exports and re-imports a screen with its assets under fresh ids', () => {
    const store = new ProjectStore(createEmptyProject('p', 'prj_a'));
    store.apply(cmd.putAsset({ id: 'ast1', name: 'logo', kind: 'image', path: 'assets/logo.bin', bytes: 4 }));
    const w: Widget = { id: 'w1', type: 'image', name: 'Logo', x: 1, y: 2, w: 16, h: 16, visible: true, locked: false, props: { assetId: 'ast1' }, bindings: {} };
    store.apply(cmd.addScreen(store.project, Screen.parse({ id: 's1', name: 'Main', widgets: [w] })));
    const bytes = exportScreen(store.project, 's1', () => new Uint8Array([9, 9, 9, 9]));
    const imp = importElement(bytes);
    expect(imp.kind).toBe('fm1screen');
    expect(imp.screen!.id).not.toBe('s1');
    expect(imp.assets).toHaveLength(1);
    expect(imp.screen!.widgets[0]!.props.assetId).toBe(imp.assets[0]!.id);
    expect(imp.assetFiles['assets/logo.bin']).toEqual(new Uint8Array([9, 9, 9, 9]));
  });

  it('exports and re-imports an instrument with its graph', () => {
    const store = new ProjectStore(createEmptyProject('p', 'prj_a'));
    store.apply(cmd.addInstrument(
      { id: 'i1', name: 'Bell', category: 'fm', kind: 'graph', graphId: 'g1', presets: [{ id: 'p1', name: 'Init', values: { ratio: 2 } }], screenIds: [] },
      { id: 'g1', name: 'Bell graph', polyphony: 4, nodes: [{ id: 'n1', type: 'osc.sine', params: { freq: 440 }, pos: { x: 0, y: 0 } }], edges: [], params: [] },
    ));
    const imp = importElement(exportInstrument(store.project, 'i1'));
    expect(imp.instrument!.name).toBe('Bell');
    expect(imp.instrument!.graphId).toBe(imp.graph!.id);
    expect(imp.graph!.nodes[0]!.type).toBe('osc.sine');
    expect(imp.instrument!.presets[0]!.values.ratio).toBe(2);
  });
});

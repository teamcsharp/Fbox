// §16 project formats: export/import across "machines" (separate user-data + workspace), forks, element
// archives, and rejection of unsafe archives (negative test N9).
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { zipSync, strToU8 } from 'fflate';

const screen = (id, name) => ({ id, name, kind: 'screen', background: '#000000', widgets: [
  { id: `${id}_w1`, type: 'text', name: 'Title', x: 4, y: 4, w: 100, h: 12, visible: true, locked: false, props: { text: name }, bindings: {} },
] });
const addScreen = (a, s, index) => a.tool('project.apply', { command: { label: 'Add screen', ops: [
  { op: 'set', path: ['screens', s.id], value: s }, { op: 'insert', path: ['screenOrder'], index, value: s.id },
] } });

export const tests = {
  async 'project exports on one machine and imports intact on another'({ launchApp }) {
    const a = await launchApp({ keep: true });
    let archivePath;
    try {
      const created = await a.tool('project.create', { name: 'Portable Synth' });
      assert.equal(created.ok, true, JSON.stringify(created));
      assert.equal((await addScreen(a, screen('s1', 'Main'), 0)).ok, true);
      assert.equal((await addScreen(a, screen('s2', 'Menu'), 1)).ok, true);
      // files that must travel, and files that must never travel
      mkdirSync(join(created.data.path, 'src'), { recursive: true });
      writeFileSync(join(created.data.path, 'src', 'user.c'), 'int user(void){return 7;}\n');
      mkdirSync(join(created.data.path, 'backups'), { recursive: true });
      writeFileSync(join(created.data.path, 'backups', 'device.bin'), 'PRIVATE-BACKUP');
      mkdirSync(join(created.data.path, '.fm1box', 'conversations'), { recursive: true });
      writeFileSync(join(created.data.path, '.fm1box', 'conversations', 't1.jsonl'), '{"secret":"chat"}');
      writeFileSync(join(created.data.path, '.env'), 'TOKEN=abc');
      const exp = await a.tool('project.export', { dependencyLocks: { toolchain: 'test-lock-1' } });
      assert.equal(exp.ok, true, JSON.stringify(exp));
      archivePath = exp.data.path;
      assert.ok(existsSync(archivePath) && archivePath.endsWith('.fm1box'));
      assert.ok(exp.data.excluded >= 3, 'backups, conversations and .env must be excluded');
      const raw = readFileSync(archivePath).toString('latin1');
      assert.ok(!raw.includes('PRIVATE-BACKUP'), 'device backup leaked into the archive');
      const outside = await a.tool('project.export', { outPath: join(a.userData, 'elsewhere.fm1box') });
      assert.equal(outside.error.code, 'path_not_allowed');
    } finally { await a.app.close(); }

    // "another machine": brand-new user data and workspace; only the archive file is carried over
    const b = await launchApp();
    try {
      const carried = join(b.workspace, 'incoming.fm1box');
      copyFileSync(archivePath, carried);
      const imp = await b.tool('project.import', { path: carried });
      assert.equal(imp.ok, true, JSON.stringify(imp));
      assert.equal(imp.data.dependencyLocks.toolchain, 'test-lock-1');
      const got = await b.tool('project.get', {});
      assert.equal(got.data.project.name, 'Portable Synth');
      assert.deepEqual(got.data.project.screenOrder, ['s1', 's2']);
      assert.equal(got.data.project.screens.s1.widgets[0].props.text, 'Main');
      assert.equal(readFileSync(join(imp.data.path, 'src', 'user.c'), 'utf8'), 'int user(void){return 7;}\n');
      assert.ok(!existsSync(join(imp.data.path, 'backups')), 'backups must not be imported');
      assert.ok(!existsSync(join(imp.data.path, '.env')));
      assert.equal(got.data.temporary,true);
      assert.equal((await b.tool('project.list',{})).data.projects.length,0);
      assert.equal((await b.tool('project.save',{})).ok,true);
      // fork
      const dup = await b.tool('project.duplicate', { name: 'Portable Synth Fork' });
      assert.equal(dup.ok, true, JSON.stringify(dup));
      assert.equal((await b.tool('project.get',{})).data.temporary,true);
      assert.equal((await b.tool('project.list',{})).data.projects.length,1);
      assert.equal((await b.tool('project.save',{})).ok,true);
      const list = await b.tool('project.list', {});
      assert.equal(list.data.projects.length, 2);
      assert.notEqual(dup.data.id, imp.data.id);
      return { metrics: { archiveBytes: readFileSync(archivePath).length } };
    } finally { await b.cleanup(); }
  },

  async 'element archives round-trip into another project as one undo step'({ launchApp }) {
    const a = await launchApp();
    try {
      await a.tool('project.create', { name: 'Donor' });
      await addScreen(a, screen('s1', 'Shared Screen'), 0);
      const exp = await a.tool('element.export', { kind: 'screen', id: 's1' });
      assert.equal(exp.ok, true, JSON.stringify(exp));
      await a.tool('project.create', { name: 'Receiver' });
      const imp = await a.tool('element.import', { path: exp.data.path });
      assert.equal(imp.ok, true, JSON.stringify(imp));
      let got = await a.tool('project.get', {});
      assert.equal(Object.keys(got.data.project.screens).length, 1);
      assert.notEqual(imp.data.ids.screen, 's1', 'imported elements get fresh ids');
      await a.tool('project.undo', {});
      got = await a.tool('project.get', {});
      assert.equal(Object.keys(got.data.project.screens).length, 0);
    } finally { await a.cleanup(); }
  },

  async 'unsafe and corrupted archives are rejected and nothing is written'({ launchApp }) {
    const a = await launchApp();
    try {
      const manifest = { format: 'fm1box-archive', formatVersion: 1, kind: 'fm1box', projectSchemaVersion: 1, name: 'evil', createdAt: 'x', contents: [] };
      const cases = {
        traversal: zipSync({ 'manifest.json': strToU8(JSON.stringify(manifest)), '../../escaped.txt': strToU8('pwn') }),
        absolute: zipSync({ 'manifest.json': strToU8(JSON.stringify(manifest)), 'C:/Windows/Temp/escaped.txt': strToU8('pwn') }),
        garbage: new Uint8Array([0x50, 0x4b, 1, 2, 3, 4, 5]),
        noManifest: zipSync({ 'project.fm1box.json': strToU8('{}') }),
      };
      const codes = {};
      for (const [name, bytes] of Object.entries(cases)) {
        const r = await a.tool('project.import', { base64: Buffer.from(bytes).toString('base64') });
        assert.equal(r.ok, false, `${name} must be rejected`);
        codes[name] = r.error.code;
      }
      assert.equal(codes.traversal, 'unsafe_path');
      assert.equal(codes.absolute, 'unsafe_path');
      assert.equal(codes.garbage, 'invalid_archive');
      assert.equal(codes.noManifest, 'invalid_archive');
      assert.deepEqual(readdirSync(a.workspace), [], 'rejected imports must not create anything in the workspace');
      assert.ok(!existsSync(join(a.workspace, '..', 'escaped.txt')));
    } finally { await a.cleanup(); }
  },
};

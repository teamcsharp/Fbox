/**
 * composer.* tools on a project directory with a synthetic analysed firmware (fake anatomy service over a temp
 * tree), plus — when vendor/ and the managed zig exist — the WASI golden component test of Felucca-Engines.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { afterAll, describe, expect, it } from 'vitest';
import type { Entity } from '@fm1box/anatomy';
import { createEmptyProject } from '@fm1box/project-model';
import { ToolRegistry } from '@fm1box/tools';
import { createLocalHost } from './local-host.ts';
import { registerComposerTools, type AnatomyLike } from './node.ts';
import { compileWasi, runWasi, decodeWav, decodePng, compareImages } from './verify.ts';
import { feTablesHeader } from './fetables.ts';
import { SYNTH, TREES, ZIG, entity } from './test-helpers.ts';

const root = mkdtempSync(join(tmpdir(), 'fm1box-composer-'));
const tree = join(root, 'tree');
for (const [p, t] of Object.entries(SYNTH)) { mkdirSync(dirname(join(tree, p)), { recursive: true }); writeFileSync(join(tree, p), t); }
const ENTS: Entity[] = [
  entity({ id: 'instrument:synth', kind: 'instrument', name: 'SYNTH', symbols: ['synth_render'], evidence: [{ type: 'source', file: 'firmware/src/synth.c', line: 7, endLine: 11 }], params: [{ name: 'LEVEL', min: 0, max: 127, default: 64 }] } as Partial<Entity> & Pick<Entity, 'id' | 'kind' | 'name'>),
  entity({ id: 'screen:title', kind: 'screen', name: 'draw_title', symbols: ['draw_title'], evidence: [{ type: 'source', file: 'firmware/src/ui.c', line: 4, endLine: 4 }] }),
  entity({ id: 'input:oct-up', kind: 'input', name: 'OCT+', symbols: ['BTN_OCT_UP'], evidence: [{ type: 'source', file: 'firmware/src/main.c', line: 6, endLine: 6 }] }),
];
const anatomy: AnatomyLike = {
  list: async () => [{ key: 'synth@1', firmwareId: 'test:synth', name: 'Synth', version: '1', world: 'felucca-platform', hasSource: true, hasBinary: false, capabilityClass: 'full-source', sourceRoot: tree, packagePath: null }],
  call: async <T,>(m: string, a: unknown[]): Promise<T> => {
    if (m === 'summary') return { firmwareId: 'test:synth', name: 'Synth', version: '1', license: 'GPL-3.0-only', world: 'felucca-platform', revision: 'abc123', hasSource: true, hasBinary: false, capabilityClass: 'full-source' } as T;
    if (m === 'entity') return ENTS.find((e) => e.id === a[1]) as T;
    if (m === 'entities') return { items: ENTS.map((e) => ({ id: e.id, kind: e.kind, name: e.name, confidence: e.confidence, where: null })) } as T;
    if (m === 'widgets') return { screens: [] } as T;
    throw new Error(`unexpected anatomy call ${m}`);
  },
};

function world() {
  const projectDir = join(root, `p${Math.random().toString(36).slice(2, 8)}`);
  const host = createLocalHost(projectDir, createEmptyProject('Composer test', 'prj_composer_test', new Date('2026-12-01T00:00:00Z')), { cacheRoot: join(root, 'cache') });
  const registry = new ToolRegistry();
  const service = registerComposerTools(registry, host, { anatomy });
  const t = async <T = any>(name: string, input: unknown = {}): Promise<T> => {
    const r = await registry.invoke<T>(name, input, { source: 'user' });
    if (!r.ok) throw Object.assign(new Error(`${name}: ${r.error.code}: ${r.error.message}`), { code: r.error.code });
    return r.data;
  };
  return { host, registry, service, t, projectDir };
}
afterAll(() => { /* temp dirs are left for inspection on failure; the OS cleans tmp */ });

describe('composer tools', () => {
  it('registers every tool with a description', () => {
    const { registry } = world();
    const names = registry.list({ family: 'composer' }).map((x) => x.name).sort();
    expect(names).toEqual(['composer.add', 'composer.analyses', 'composer.analyze', 'composer.copyToProject', 'composer.elements', 'composer.favourite', 'composer.generateAdapters', 'composer.inspectStarter', 'composer.plan', 'composer.reimplement', 'composer.remove', 'composer.resolve', 'composer.setOptions', 'composer.status', 'composer.verify']);
    for (const m of registry.list({ family: 'composer' })) expect(m.description.length).toBeGreaterThan(40);
  });

  it('plan, elements, add, analyze, generate, copy, remove — with provenance and licences', async () => {
    const { t, host, projectDir } = world();
    const plan = await t('composer.plan', { firmwareId: 'test:synth', entityId: 'screen:title' });
    expect(plan.verdict).toBe('adaptable');
    expect(plan.requires.host[0]).toMatchObject({ symbol: 'lcd_fill', adapter: 'lcd.felucca-platform' });
    const els = await t('composer.elements', { firmwareId: 'test:synth' });
    expect(els.items.map((x: { id: string }) => x.id)).toEqual(['instrument:synth', 'screen:title', 'input:oct-up']);
    expect(els.items.every((x: { verdict: string }) => !!x.verdict)).toBe(true);
    await t('composer.add', { key: 'synth@1', entityId: 'screen:title', id: 'title' });
    await t('composer.add', { key: 'synth@1', entityId: 'input:oct-up', id: 'octave' });
    await expect(t('composer.add', { key: 'synth@1', entityId: 'screen:title' })).rejects.toMatchObject({ code: 'duplicate' });
    const status = await t('composer.status');
    expect(status.elements.map((e: { id: string }) => e.id)).toEqual(['title', 'octave']);
    expect(status.favourites).toEqual(['test:synth']);
    expect(status.services.twin).toMatch(/not available/);
    const copied = await t('composer.copyToProject');
    expect(copied.copied.find((c: { element: string }) => c.element === 'octave').controlMappings).toEqual(['button.OCT_UP press -> param.inc composer.octave 1']);
    const p = host.requireProject();
    expect(p.firmware[0]).toMatchObject({ id: 'test:synth', role: 'donor', capability: 'full-source' });
    expect(p.provenance.some((x) => x.origin === 'composer:test:synth' && x.revision === 'abc123')).toBe(true);
    expect(p.licenses.find((l) => /licence of the composed firmware/.test(l.scope))!.spdx).toBe('GPL-3.0-only');
    const a = await t('composer.analyze');
    expect(a.blocking).toBe(0);
    expect(a.controls.some((r: { controlId: string }) => r.controlId === 'button.OCT_UP')).toBe(true);
    const g = await t('composer.generateAdapters');
    expect(g.mode).toBe('app');
    expect(g.problems).toEqual([]);
    expect(readFileSync(join(projectDir, 'composer/title/font.h'), 'utf8')).toBe(SYNTH['firmware/gen/font.h']);
    expect(readFileSync(join(projectDir, 'src/composer/composer_app.c'), 'utf8')).toMatch(/fm1box_app_button/);
    expect(JSON.parse(readFileSync(join(projectDir, 'composer/title/PROVENANCE.json'), 'utf8')).firmware.revision).toBe('abc123');
    expect(existsSync(join(projectDir, 'composer/title/LICENSE'))).toBe(true);
    await t('composer.remove', { elementId: 'title' });
    const g2 = await t('composer.generateAdapters');
    expect(g2.removed).toEqual(expect.arrayContaining(['src/composer/title/title_adapter.c', 'composer/title/font.h']));
  });

  it('an existing src/app.c is an app-entry conflict, resolved by setting it aside', async () => {
    const { t, projectDir } = world();
    mkdirSync(join(projectDir, 'src'), { recursive: true });
    writeFileSync(join(projectDir, 'src/app.c'), '#include "fm1box_app.h"\nvoid fm1box_app_init(void) { }\n');
    await t('composer.add', { key: 'synth@1', entityId: 'screen:title', id: 'title' });
    const a = await t('composer.analyze');
    const c = a.conflicts.find((x: { kind: string }) => x.kind === 'app-entry');
    expect(c.severity).toBe('blocking');
    await t('composer.resolve', { conflictId: c.id, action: 'drop', value: 'src/app.c' });
    expect(existsSync(join(projectDir, 'src/app.c.off'))).toBe(true);
    expect((await t('composer.analyze')).conflicts.some((x: { kind: string }) => x.kind === 'app-entry')).toBe(false);
  });

  it('reimplement: an fBox DSP graph with provenance that says no code was copied', async () => {
    const { t, host } = world();
    await t('composer.add', { key: 'synth@1', entityId: 'instrument:synth', id: 'synth' });
    const r = await t('composer.reimplement', { elementId: 'synth' });
    expect(r.kind).toBe('dsp-graph');
    const ins = host.requireProject().instruments[r.created.instrumentId]!;
    expect(ins.kind).toBe('graph');
    expect(ins.provenance!.note).toMatch(/no code of the original is copied/);
    expect((await t('composer.status')).elements[0].mode).toBe('reimplement');
  });

  it('verify without the Twin: emulator checks are BLOCKED with the reason, never skipped', async () => {
    const { t } = world();
    await t('composer.add', { key: 'synth@1', entityId: 'screen:title', id: 'title' });
    await t('composer.generateAdapters');
    const v = await t('composer.verify', { ids: ['component:title:copies', 'component:title:harness-run', 'regression:title:screen:boot'] });
    expect(v.checks.find((c: { id: string }) => c.id === 'component:title:copies').status).toBe('PASS');
    expect(v.checks.find((c: { id: string }) => c.id === 'component:title:harness-run').status).toBe('BLOCKED');
    expect(v.checks.find((c: { id: string }) => c.id === 'regression:title:screen:boot').reason).toMatch(/no package of the original/);
  });
});

describe('evidence decoders', () => {
  it('WAV (float32) and PNG round trips', () => {
    const n = 4, b = Buffer.alloc(44 + n * 8);
    b.write('RIFF', 0); b.writeUInt32LE(36 + n * 8, 4); b.write('WAVE', 8); b.write('fmt ', 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(3, 20); b.writeUInt16LE(2, 22); b.writeUInt32LE(44100, 24); b.writeUInt32LE(44100 * 8, 28); b.writeUInt16LE(8, 32); b.writeUInt16LE(32, 34); b.write('data', 36); b.writeUInt32LE(n * 8, 40);
    for (let i = 0; i < n; i++) { b.writeFloatLE(i / 4, 44 + i * 8); b.writeFloatLE(-i / 4, 48 + i * 8); }
    const w = decodeWav(new Uint8Array(b));
    expect(w.sampleRate).toBe(44100);
    expect([...w.channels[1]!]).toEqual([-0, -0.25, -0.5, -0.75]);
    // 2x1 RGB PNG, filter 0, stored with zlib
    const chunk = (type: string, data: Buffer): Buffer => { const l = Buffer.alloc(4); l.writeUInt32BE(data.length); return Buffer.concat([l, Buffer.from(type), data, Buffer.alloc(4)]); };
    const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(2, 0); ihdr.writeUInt32BE(1, 4); ihdr[8] = 8; ihdr[9] = 2;
    const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.from([0, 255, 0, 0, 0, 0, 255]))), chunk('IEND', Buffer.alloc(0))]);
    const img = decodePng(new Uint8Array(png));
    expect([...img.rgb]).toEqual([255, 0, 0, 0, 0, 255]);
    expect(compareImages(img, img)).toMatchObject({ ratio: 1, diffBox: null });
  });
});

describe.skipIf(!ZIG || !existsSync(TREES.engines))('Felucca-Engines golden renders in the WASI sandbox (needs zig-0.17.1 and vendor/)', () => {
  it('the ported tables reproduce every one of the 122 golden renders bit-exactly', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'fm1box-fewasm-'));
    writeFileSync(join(dir, 'fe_tables.h'), feTablesHeader());
    const c = await compileWasi(ZIG!, [join(TREES.engines, 'tests', 'fe_host.c')], [dir], join(dir, 'fe_host.wasm'));
    expect(c.ok, c.log).toBe(true);
    const r = await runWasi(join(dir, 'fe_host.wasm'), join(dir, 'out.txt'));
    const gold = readFileSync(join(TREES.engines, 'tests', 'golden.txt'), 'utf8').trim().split(/\r?\n/);
    expect(r.stdout.trim().split(/\r?\n/)).toEqual(gold);
  }, 600_000);
});

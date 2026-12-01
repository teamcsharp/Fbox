import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { parseChangelog } from '@fm1box/editor';
import { generateAppHotkeys, generateAppReference, schemaRows } from './app-docs';
import { deriveHowTos, describeTrigger, shortestPaths } from './howto';
import { buildDocModel } from './model';
import { generateProjectDoc, headlineFeatures, historySessions, PROJECT_DOC_KINDS } from './project';
import { fixtureHistory, fixtureProfile, fixtureProject } from './test-fixtures';

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const input = () => ({ project: fixtureProject(), profile: fixtureProfile(), screenshots: { home: 'reports/docs-home.png' }, history: fixtureHistory(), budget: { deployable: true, lines: [{ category: 'appFlash', used: 51200, limit: 262144, percent: 19.5, source: 'estimate' }] } });

describe('how-to derivation', () => {
  it('derives shortest navigation paths from the flow and the control map', () => {
    const p = fixtureProject();
    const paths = shortestPaths(p, fixtureProfile());
    expect(paths.get('env')!.map((s) => s.action)).toEqual(['press EDIT', 'turn KNOB1 (encoder 3) clockwise']);
    expect(paths.has('orphan')).toBe(false);
    const howtos = deriveHowTos(p, fixtureProfile());
    const knob1 = fixtureProfile().controls.find((c) => c.id === 'encoder.2')!.label;
    expect(howtos.find((h) => h.id === 'reach-filter')!.text).toBe('To reach the Filter page: from Home press EDIT.');
    expect(howtos.find((h) => h.id === 'reach-env')!.text).toBe(`To reach the Envelope page: from Home press EDIT, then turn ${knob1} (encoder 3) clockwise.`);
    expect(howtos.find((h) => h.id === 'reach-orphan')!.kind).toBe('unreachable');
    const knob2 = fixtureProfile().controls.find((c) => c.id === 'encoder.3')!.label;
    expect(howtos.find((h) => h.id === 'map-c1')!.text).toBe(`To change Cutoff: go to the Filter page (from Home press EDIT), then turn ${knob2} (encoder 4).`);
    expect(howtos.find((h) => h.id === 'map-c2')!.text).toBe('To start the sequencer: from any page, press PLAY.');
    expect(howtos.find((h) => h.id === 'reach-env')!.steps).toEqual(['Start on the Home page.', 'Press EDIT.', `Turn ${knob1} (encoder 3) clockwise.`]);
  });

  it('describes every trigger type', () => {
    const prof = fixtureProfile();
    expect(describeTrigger({ type: 'button', ref: 'button.SAVE', event: 'long' }, prof)).toBe('hold SAVE');
    expect(describeTrigger({ type: 'button', ref: 'button.SAVE', event: 'double', modifier: 'button.GLO' }, prof)).toBe('hold GLO and double-press SAVE');
    expect(describeTrigger({ type: 'midi', ref: 'cc:1', event: 'press' }, prof)).toBe('send MIDI CC 1');
    expect(describeTrigger({ type: 'timer', ref: '', event: '2000' }, prof)).toBe('wait 2 s');
    expect(describeTrigger({ type: 'boot', ref: '', event: 'press' }, prof)).toBe('switch the device on');
  });
});

describe('project document generators', () => {
  it('produce stable output for the fixture project (sha256 snapshots)', () => {
    const hashes = Object.fromEntries(PROJECT_DOC_KINDS.map((k) => [k, sha(generateProjectDoc(k, input()).markdown)]));
    // Regenerating must be byte-identical.
    for (const k of PROJECT_DOC_KINDS) expect(sha(generateProjectDoc(k, input()).markdown)).toBe(hashes[k]);
    expect(hashes).toMatchInlineSnapshot(`
      {
        "changelog": "37eebc897d5d09d018e8add7ae09e6f93bbf4c40e1e03f10ea92a9806f5337b2",
        "firmware-page": "3d7fb42966163c34afd6af20c2fd9cc7f91dcc8b66995ec004e34b1517773a4e",
        "hotkeys": "68876bb5f3dc06d5c806930e714260dfa4b169239a3fd07adedffe76c7131387",
        "howto": "1a65996af10639b9060fa836c7d0eb092248d90bb3938d4dcd2211ac9be8cae5",
        "manual": "4d21d35f57d3a588e2f9f24822026b81edd2f99be4691160c70909e1c7eaeb66",
        "pitch": "965222fbc64cbe5fab482c1c3fcc8d496528795057d6e197c912f939a40a17fa",
      }
    `);
  });

  it('every generated document parses into a model with groups', () => {
    for (const k of PROJECT_DOC_KINDS) {
      const g = generateProjectDoc(k, input());
      const m = buildDocModel(g.markdown, { kind: g.docKind });
      expect(m.title.length, k).toBeGreaterThan(0);
      if (k === 'changelog') {
        expect(m.releases.length).toBe(2);
        expect(parseChangelog(g.markdown).warnings).toEqual([]);
      } else expect(m.groups.length, k).toBeGreaterThan(1);
    }
  });

  it('the manual covers screens, navigation, how-tos, instruments, MIDI, controls, budget and licences', () => {
    const md = generateProjectDoc('manual', input()).markdown;
    for (const h of ['## Screens', '## Navigation map', '## How-to guides', '## Instruments and parameters', '## MIDI implementation', '## Controls reference', '## Resource budget', '## Provenance and licences']) expect(md).toContain(h);
    expect(md).toContain('![Home screen](reports/docs-home.png)');
    expect(md).toContain('| CC 71 | Resonance | Glass Bell | 0 – 1 |');
    expect(md).toContain('To reach the Filter page');
  });

  it('ranks 3–6 headline features deterministically', () => {
    const f = headlineFeatures(fixtureProject(), input().budget);
    expect(f.length).toBeGreaterThanOrEqual(3);
    expect(f.length).toBeLessThanOrEqual(6);
    expect(f[0]!.title).toBe('Glass Bell instrument');
    expect(headlineFeatures(fixtureProject(), input().budget)).toEqual(f);
    const empty = { ...fixtureProject(), instruments: {}, graphs: {}, screens: {}, screenOrder: [], flow: { edges: [], variables: [], layout: {} }, motions: {}, controlMap: [] };
    expect(headlineFeatures(empty).length).toBe(3);
  });

  it('groups the project history into sessions, newest first, marking assistant edits', () => {
    const s = historySessions(fixtureHistory());
    expect(s.map((x) => x.entries.length)).toEqual([4, 2]);
    const md = generateProjectDoc('changelog', input()).markdown;
    expect(md.indexOf('## Session 2 — 2026.12.01')).toBeLessThan(md.indexOf('## Session 1 — 2026.11.30'));
    expect(md).toContain('- screens: Edit widget (×2)');
    expect(md).toContain('- history: undid Edit widget');
    expect(md).toContain('- dsp: Add DSP graph "FM voice" — by the assistant');
  });

  it('escapes user-provided names so they cannot inject markup', () => {
    const p = fixtureProject();
    p.name = 'Evil <script>alert(1)</script> [x](javascript:alert(1)) | pipe';
    p.screens.home!.name = '**bold** | `code`';
    const md = generateProjectDoc('manual', { ...input(), project: p }).markdown;
    expect(md).toContain('\\<script\\>');
    const model = buildDocModel(md);
    expect(model.title).toBe(p.name);
  });
});

describe('app reference generators', () => {
  const tools = [
    { name: 'screen.add', family: 'screen', description: 'Add a screen to the project.', permissions: ['project.write'], inputSchema: { type: 'object', properties: { name: { type: 'string', maxLength: 80, description: 'Screen name' }, kind: { type: 'string', enum: ['screen', 'menu'], default: 'screen' } }, required: ['name'] } },
    { name: 'app.info', family: 'app', description: 'Application version.', permissions: [], readOnly: true, inputSchema: { type: 'object', properties: {} } },
  ];
  it('documents each tool with its input table and permissions', () => {
    const md = generateAppReference({ tools, ui: { panels: [{ id: 'docs.viewer', title: 'Documentation', location: 'center', workspaces: '*' }], commands: [{ id: 'shell.save', title: 'Save project', group: 'File', keys: 'Mod+S' }] }, appVersion: '0.1.0' });
    expect(md).toContain('### screen.add');
    expect(md).toContain('| `name` | string (≤ 80) | yes |  | Screen name |');
    expect(md).toContain('| `kind` | "screen" \\| "menu" |  | `"screen"` |  |');
    expect(md).toContain('Permissions: `project.write`.');
    expect(md).toContain('## Panels and workspaces');
    const model = buildDocModel(md);
    expect(model.kind).toBe('reference');
    expect(model.groups.find((g) => g.title.startsWith('Screens'))!.items[0]!.title).toBe('screen.add');
    expect(schemaRows({ type: 'object', properties: { n: { type: 'integer', minimum: 1, maximum: 8, default: 1 } } })[0]).toEqual({ name: 'n', type: 'integer (1–8)', required: false, default: '1', description: '' });
  });
  it('builds a hotkeys page from commands', () => {
    const md = generateAppHotkeys({ commands: [{ id: 'a', title: 'Undo', group: 'Edit', keys: 'Mod+Z' }, { id: 'b', title: 'Palette…', group: 'View', keys: ['Mod+K', 'Mod+Shift+P'] }, { id: 'c', title: 'No keys' }] });
    const m = buildDocModel(md);
    expect(m.kind).toBe('hotkeys');
    expect(m.groups.map((g) => g.title)).toEqual(['Edit', 'View']);
    expect(m.groups[1]!.items[0]!.title).toBe('Ctrl+K, Ctrl+Shift+P');
  });
});

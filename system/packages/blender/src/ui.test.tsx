import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { __setMirrorProject, listPanels } from '@fm1box/editor/ui';
import { sampleProject } from './test-helpers';
import { BlenderPanel, BlenderPanelView, blenderCss, registerBlenderUi, resetBlenderUi, useBlenderUi, type BlenderActions, type BlenderUiState, type UiInstall } from './ui';

const noop = (): void => undefined;
const actions: BlenderActions = { detect: noop, select: noop, installAddon: noop, exportScene: noop, openInBlender: noop, importScene: noop, setRemoveMissing: noop, toggleLiveLink: noop, roundTrip: noop };
const install = (over: Partial<UiInstall> = {}): UiInstall => ({
  path: 'C:/Program Files/Blender Foundation/Blender 4.0/blender.exe', version: '4.0.2', source: 'Program Files\\Blender Foundation', supported: true, note: null,
  addon: { dir: 'C:/Users/x/AppData/Roaming/Blender Foundation/Blender/4.0/scripts/addons', installed: true, version: '0.1.0', upToDate: true, enabled: 'unknown' }, ...over,
});
const base = (over: Partial<BlenderUiState> = {}): BlenderUiState => ({ detect: null, status: null, selectedPath: null, removeMissing: false, busy: null, error: null, notice: null, lastImport: null, roundTrip: null, ...over });
// React separates adjacent text nodes with <!-- --> in server output; drop them so assertions read naturally.
const text = (html: string): string => html.replace(/<!-- -->/g, '');
const view = (state: BlenderUiState, projectOpen = true): string => text(renderToString(createElement(BlenderPanelView, { state, actions, projectOpen })));

afterEach(() => {
  __setMirrorProject(null);
  resetBlenderUi();
});

describe('Blender panel', () => {
  it('registers the dock panel blender.link for the motion and screens workspaces', () => {
    registerBlenderUi();
    const panel = listPanels().find((p) => p.id === 'blender.link')!;
    expect(panel).toMatchObject({ title: 'Blender', location: 'bottom', workspaces: ['motion', 'screens'] });
    expect(panel.component).toBe(BlenderPanel);
    expect(blenderCss).toContain('.fm-blender');
    expect(blenderCss).toMatch(/var\(--fm-/);
    expect(blenderCss).not.toMatch(/#[0-9a-f]{3,6}\b/i); // colours come from the shell's variables
  });

  it('renders the connected container without a bridge or a project (server render)', () => {
    const html = text(renderToString(createElement(BlenderPanel)));
    expect(html).toContain('data-testid="blender-panel"');
    expect(html).toContain('Looking for Blender');
    expect(html).toContain('Open a project to exchange scenes with Blender.');
    // With a project open the exchange actions appear (disabled until an install is known). The server render
    // reads the store's INITIAL state, so richer states are exercised through BlenderPanelView below.
    __setMirrorProject(sampleProject());
    const open = text(renderToString(createElement(BlenderPanel)));
    expect(open).toContain('Open in Blender');
    expect(open).not.toContain('Open a project to exchange scenes');
    expect(useBlenderUi.getState()).toMatchObject({ detect: null, busy: null, error: null });
  });

  it('explains what to do when Blender is not installed and disables the actions', () => {
    const html = view(base({ detect: { status: 'blender_not_found', installs: [], selected: null, addon: { version: '0.1.0', available: true, irVersion: 1 }, remediation: 'Blender is optional. Install Blender 3.6 – 4.x …' } }));
    expect(html).toContain('data-status="blender_not_found"');
    expect(html).toContain('Blender was not found');
    expect(html).toContain('Blender is optional.');
    expect(html).not.toContain('Install add-on');
    expect(html.match(/<button[^>]*disabled=""[^>]*>(Export|Open in Blender|Import|Run)</g)).toHaveLength(4);
  });

  it('shows installs, add-on state, live link, warnings and a round-trip diff', () => {
    const old = install({ path: 'C:/Program Files/Blender Foundation/Blender 3.5/blender.exe', version: '3.5.1', supported: false, note: 'outside the range', addon: { dir: null, installed: false, version: null, upToDate: false, enabled: false } });
    const html = view(base({
      detect: { status: 'ok', installs: [install(), old], selected: install(), addon: { version: '0.1.0', available: true, irVersion: 1 }, remediation: null },
      selectedPath: install().path,
      status: {
        exchangeDir: 'C:/proj/blender/exchange', watching: true, blend: true, fromFm1box: { modifiedAt: '2026-12-01T10:00:00.000Z' }, fromBlender: { modifiedAt: '2026-12-01T10:05:07.000Z' },
        lastSync: { at: '2026-12-01T10:05:08.000Z', ok: true, direction: 'import', trigger: 'watch', applied: true, opCount: 3, changedScreenIds: ['scr_main'], message: 'Imported from Blender: 1 widgets added, 2 updated, 1 motions' },
      },
      notice: 'Imported from Blender (12 changes, one undo step).',
      lastImport: {
        applied: true, dryRun: false, warningCount: 3, assetsCopied: ['assets/blender/ast_orb.png'],
        summary: { screensAdded: { count: 0, ids: [] }, widgetsAdded: { count: 1, ids: ['w_orb'] }, widgetsUpdated: { count: 2, ids: [] }, widgetsRemoved: { count: 0, ids: [] }, widgetsReordered: { count: 0, ids: [] }, assetsSaved: { count: 1, ids: [] }, motionsSaved: { count: 1, ids: [] }, notInIr: { count: 1, ids: ['w_icon'] }, opCount: 12 },
        warnings: [
          { code: 'off_screen', severity: 'warning', target: 'w_x', message: '"Mover" on "Main" is completely outside the 240x240 display.' },
          { code: 'unsupported_channel', severity: 'warning', target: 'w_y', message: 'rotation cannot be animated on the device <b>' },
        ],
      },
      roundTrip: {
        equal: false, counts: { added: 0, removed: 0, changed: 1 }, truncated: false, reimportDesignOps: 1, blender: { path: install().path, version: '4.0.2' },
        changes: [{ kind: 'changed', entity: 'widget', id: 'w_title', screenId: 'scr_main', field: 'rect.x', before: 8, after: 9 }],
        timings: { blenderProcessMs: 900, importMs: 40, exportMs: 8, totalMs: 1200 }, evidence: { dir: 'C:/proj/blender/roundtrip/2026' }, lossy: ['keyframe time: rounded to whole milliseconds'],
      },
    }));
    for (const want of [
      'Blender 4.0.2', 'Blender 3.5.1', 'untested version', 'add-on not installed', 'enabled state unknown', 'Reinstall add-on', 'Scene IR v1',
      'Live link: on', 'C:/proj/blender/exchange', 'Last sync 10:05:08', 'live import', '1 widgets added', '1 not in Blender (kept)',
      'off_screen', 'unsupported_channel', '… and 1 more', '1 differences', 'changed widget w_title · rect.x: 8 → 9', 'C:/proj/blender/roundtrip/2026', '1200 ms', 'one undo step',
    ]) expect(html, want).toContain(want);
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('&lt;b&gt;'); // tool output is rendered as text, never as markup
    expect(html).not.toContain('<b>');
    expect(html.match(/class="fm-list-item is-selected"/g)).toHaveLength(1);
    for (const cls of ['fm-btn', 'fm-btn-primary', 'fm-section', 'fm-section-title', 'fm-list', 'fm-list-item', 'fm-badge', 'fm-code', 'fm-field', 'fm-row', 'fm-col']) expect(html, cls).toContain(cls);
  });

  it('shows progress while busy and tool errors with their hint', () => {
    const html = view(base({ busy: 'Round trip through Blender…', error: { code: 'blender_failed', message: 'Blender 4.0.2 failed during "render"', hint: 'See blender.log' } }));
    expect(html).toContain('fm-progress');
    expect(html).toContain('Round trip through Blender…');
    expect(html).toContain('data-error="blender_failed"');
    expect(html).toContain('See blender.log');
    expect(view(base({ roundTrip: null }))).toContain('The project is not changed.');
    const equal = view(base({ roundTrip: { equal: true, counts: { added: 0, removed: 0, changed: 0 }, changes: [], truncated: false, reimportDesignOps: 0, blender: { path: 'b', version: '4.0.2' }, timings: { blenderProcessMs: 1, importMs: 1, exportMs: 1, totalMs: 3 }, evidence: { dir: 'd' }, lossy: [] } }));
    expect(equal).toContain('data-roundtrip="equal"');
    expect(equal).toContain('identical');
  });
});

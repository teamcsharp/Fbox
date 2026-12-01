/**
 * Composer UI through react-dom/server (node environment, no DOM, no bridge): registration, badges, tooltips on every
 * control, the drag payload. Data loading runs in effects, which server rendering does not run.
 */
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { listPanels, listWorkbenchTabs } from '@fm1box/editor/ui';
import { BudgetView, ComposerPanel, ConflictRow, DRAG_TYPE, ElementCard, composerCss, registerComposerUi, verdictTitle, verdictTone } from './ui.tsx';

const html = (el: Parameters<typeof renderToString>[0]): string => renderToString(el).replace(/<!-- -->/g, '');
const buttonsHaveTitles = (out: string): void => { for (const b of out.match(/<button[^>]*>/g) ?? []) expect(b, b).toMatch(/title="/); };

describe('composer ui', () => {
  it('registers the board in the deployment workspace and the Compose workbench tab', () => {
    registerComposerUi();
    expect(listPanels().find((p) => p.id === 'composer.board')).toMatchObject({ title: 'Composer', location: 'center', workspaces: ['deployment'] });
    const tab = listWorkbenchTabs().find((x) => x.id === 'composer.extract')!;
    expect(tab.title).toBe('Compose');
    expect(tab.appliesTo!({ kind: 'link-only' })).toBe(false);
    expect(tab.appliesTo!({ capability: 'full-source' })).toBe(true);
    expect(composerCss).toMatch(/\.cmp-root/);
    expect(DRAG_TYPE).toBe('application/x-fm1box-composer-element');
  });
  it('an element card shows kind, verdict and licence badges, is draggable and every control has a tooltip', () => {
    const out = html(createElement(ElementCard, { el: { id: 'instrument:eng-analog', kind: 'instrument', name: 'ANALOG <b>', confidence: 'verified-source', where: 'src/eng_analog.c:217-237', role: 'instrument', licence: 'MIT', verdict: 'adaptable', reason: 'needs adapters', widget: null }, firmwareKey: 'k', onAdd: () => undefined }));
    expect(out).toMatch(/draggable="true"/);
    expect(out).toMatch(/data-verdict="adaptable"/);
    expect(out).toContain('ANALOG &lt;b&gt;');
    expect(out).toContain('MIT');
    buttonsHaveTitles(out);
    expect(out).toMatch(/title="Drag onto the composition board/);
  });
  it('a conflict lists its one-click resolutions', () => {
    const out = html(createElement(ConflictRow, { c: { id: 'control:button.GLO:press', kind: 'control', severity: 'blocking', message: 'button.GLO assigned twice', elements: ['a', 'b'], resolutions: [{ action: 'reassign', label: 'Move to button.FX', value: 'button.FX' }, { action: 'drop', label: 'Drop it' }], resolved: null }, onResolve: () => undefined }));
    expect(out).toMatch(/data-severity="blocking"/);
    expect((out.match(/data-testid="composer-resolve"/g) ?? []).length).toBe(2);
    buttonsHaveTitles(out);
  });
  it('budget bars say unknown when the profile has no limit', () => {
    const out = html(createElement(BudgetView, { b: { codeBytes: 100, ramBytes: 10, flashDataBytes: 20, sectionBytes: { '.pool': 5 }, appFlashUsePct: 12.5, ramUsePct: null, limits: { appFlashBytes: 1000, ramBytes: null }, platform: { appBytes: 30, evidence: 'x' } } }));
    expect(out).toContain('12.5%');
    expect(out).toContain('unknown');
  });
  it('the board renders without a project (empty state) and verdict helpers are total', () => {
    expect(html(createElement(ComposerPanel))).toMatch(/No project open/);
    for (const v of ['portable', 'adaptable', 'reimplement', 'blocked', null]) { expect(verdictTitle(v).length).toBeGreaterThan(10); expect(verdictTone(v)).toBeTruthy(); }
  });
});

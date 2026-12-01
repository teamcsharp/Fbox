/**
 * Smoke tests of the Anatomy panels through react-dom/server (node environment, no DOM, no bridge): structure,
 * labelling, confidence badges and tooltips. Data loading runs in effects, which server rendering does not run.
 */
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { listPanels, listWorkbenchTabs } from '@fm1box/editor/ui';
import type { Entity } from './model.ts';
import { AnatomyPanel, CapabilityStrip, CompareSummary, DisassemblyViewer, EntityDetail, EntityTree, MatrixTable, SourceViewer, WidgetSchematic, WidgetTable, anatomyCss, registerAnatomyUi } from './ui.tsx';
import type { CompareView, EntityRow, MatrixView, SummaryView } from './ui.tsx';

const html = (el: Parameters<typeof renderToString>[0]): string => renderToString(el).replace(/<!-- -->/g, '');
/** Every button carries a tooltip (title) — the UI rule for controls. */
const buttonsHaveTitles = (out: string): void => { for (const b of out.match(/<button[^>]*>/g) ?? []) expect(b, b).toMatch(/title="/); };

const ROWS: EntityRow[] = [
  { id: 'instrument:synth-eng-analog', kind: 'instrument', name: 'ANALOG', confidence: 'verified-source', extractor: 'felucca.engine-table', where: 'firmware/src/synth.c:12', observed: false },
  { id: 'screen:main-draw-home', kind: 'screen', name: 'draw_home', confidence: 'inferred', extractor: 'heuristic.draw-function', where: 'firmware/src/main.c:8', observed: false },
  { id: 'voice:unknown', kind: 'voice', name: 'Voice allocation (not established)', confidence: 'unknown', extractor: 'unknown.source', where: null, observed: false },
];
const ENTITY: Entity = {
  id: 'instrument:synth-eng-analog', kind: 'instrument', name: 'ANALOG', summary: 'Sound engine "ANALOG" <script>x</script>', confidence: 'verified-source', world: 'felucca-platform', extractor: 'felucca.engine-table',
  evidence: [{ type: 'source', file: 'firmware/src/synth.c', line: 12, endLine: 20, note: 'engine_t definition' }, { type: 'binary', address: 0x02000130, endAddress: 0x02000140 }],
  params: [{ name: 'WAVE', min: 0, max: 4, default: 0, line: 15 }, { name: 'CUT', min: 0, max: 127, default: 90, line: 16 }],
};

describe('registration', () => {
  it('registers the explorer in the anatomy workspace and two Workbench tabs with appliesTo', () => {
    registerAnatomyUi();
    const p = listPanels().find((x) => x.id === 'anatomy.explorer')!;
    expect(p).toMatchObject({ title: 'Anatomy', location: 'center', workspaces: ['anatomy'] });
    const tabs = listWorkbenchTabs();
    const s = tabs.find((t) => t.id === 'anatomy.structure')!, c = tabs.find((t) => t.id === 'anatomy.compare')!;
    expect(s.title).toBe('Anatomy');
    expect(c.title).toBe('Compare');
    expect(s.appliesTo!({ capability: 'binary-only' })).toBe(true);
    expect(s.appliesTo!({ capability: 'docs-only' })).toBe(true);
    expect(c.appliesTo!({ capability: 'docs-only' })).toBe(false);
    expect(c.appliesTo!({ capability: 'full-source' })).toBe(true);
    expect(anatomyCss).toContain('.ana-root');
  });
});

describe('AnatomyPanel', () => {
  it('renders the toolbar, the five views and an empty state before data arrives', () => {
    const out = html(createElement(AnatomyPanel));
    expect(out).toContain('data-testid="anatomy-panel"');
    for (const v of ['Structure', 'Widgets', 'Search', 'Compare', 'Matrix']) expect(out).toContain(`>${v}<`);
    expect(out).toContain('aria-label="Firmware and version"');
    expect(out).toMatch(/No analysis yet|Loading analyses/);
    buttonsHaveTitles(out);
  });
  it('offers Analyse for a firmware opened from the Workbench', () => {
    const out = html(createElement(AnatomyPanel, { firmwareId: 'hub:felucca' }));
    expect(out).toContain('Analyse');
    buttonsHaveTitles(out);
  });
});

describe('presentational pieces', () => {
  it('entity tree groups by kind with confidence badges', () => {
    const out = html(createElement(EntityTree, { entities: ROWS }));
    expect(out).toContain('Instruments / engines (1)');
    expect(out).toContain('Screens / pages (1)');
    expect(out).toContain('data-confidence="verified-source"');
    expect(out).toContain('data-confidence="unknown"');
  });

  it('entity detail: escaped summary, parameters, evidence buttons, copy action only for copyable kinds', () => {
    const out = html(createElement(EntityDetail, { entity: ENTITY }));
    expect(out).toContain('&lt;script&gt;');
    expect(out).not.toContain('<script>');
    expect(out).toContain('data-testid="anatomy-params"');
    expect(out).toContain('firmware/src/synth.c:12-20');
    expect(out).toContain('0x02000130-0x02000140');
    expect(out).toContain('data-testid="anatomy-copy"');
    buttonsHaveTitles(out);
    expect(html(createElement(EntityDetail, { entity: { ...ENTITY, kind: 'driver' } }))).not.toContain('data-testid="anatomy-copy"');
  });

  it('source viewer highlights the cited lines', () => {
    const out = html(createElement(SourceViewer, { slice: { file: 'a.c', line: 10, endLine: 13, totalLines: 99, text: 'int a;\nint b;\nint c;\nint d;', truncated: false }, hit: [11, 12] }));
    expect(out.match(/is-hit/g)).toHaveLength(2);
    expect(out).toContain('data-line="11"');
  });

  it('disassembly viewer lists cross-references as buttons', () => {
    const out = html(createElement(DisassemblyViewer, { listing: { address: 0x02000120, function: 'entry', functionConfidence: 'decompiled', lines: ['02000120  goto 0x02000124'], next: 0x02000124, xrefs: { callers: [{ address: 0x02000200, label: 'fn_02000200' }], callees: [{ address: 0x02000300, label: 'fn_02000300' }] }, notes: ['Disassembly only'] } }));
    expect(out).toContain('fn_02000200');
    expect(out).toContain('fn_02000300');
    expect(out).toContain('goto 0x02000124');
    buttonsHaveTitles(out);
  });

  it('widget schematic and table: positioned elements drawn as outlines, computed ones listed', () => {
    const items = [
      { id: 'ui:x#1', kind: 'rect' as const, primitive: 'cv_rect', line: 24, geometry: { x: 0, y: 0, w: 240, h: 24, space: 'screen' as const }, geometryNote: null, text: null, textExpr: null, font: null, repeated: false, confidence: 'verified-source' as const, geometryConfidence: 'verified-source' as const, fg: '#000000', bg: null, bound: [], widget: 'rect' },
      { id: 'ui:x#2', kind: 'text' as const, primitive: 'cv_text', line: 25, geometry: { x: 4, y: 5, w: null, h: null, space: 'screen' as const }, geometryNote: null, text: 'TEMPO', textExpr: null, font: '&F14', repeated: false, confidence: 'verified-source' as const, geometryConfidence: 'verified-source' as const, fg: '#FFFFFF', bg: null, bound: [], widget: 'text' },
      { id: 'ui:x#3', kind: 'rrect' as const, primitive: 'cv_rrect', line: 33, geometry: null, geometryNote: 'computed', text: null, textExpr: null, font: null, repeated: true, confidence: 'verified-source' as const, geometryConfidence: 'unknown' as const, fg: '#FF0000', bg: null, bound: ['x=i*30'], widget: 'rect' },
    ];
    const svg = html(createElement(WidgetSchematic, { items }));
    expect(svg).toContain('<rect');
    expect(svg).toContain('TEMPO');
    const table = html(createElement(WidgetTable, { items }));
    expect(table).toContain('rrect ×n');
    expect(table).toContain('computed');
    expect(table).toContain('x=i*30');
  });

  it('compare summary shows function-level numbers', () => {
    const r: CompareView = { a: { key: 'a', name: 'FM-1', version: 'V15' }, b: { key: 'b', name: 'FM-1', version: 'V16' }, entities: { common: 50, onlyA: 3, onlyB: 9, changed: 2, onlyAItems: [], onlyBItems: [], byKind: { screen: { a: 4, b: 6 } } }, source: null, binary: { functions: { a: 2583, b: 2928, identical: 1066, changed: 372, added: 1490, removed: 1145 }, strings: { added: ['Arp'], removed: [] } }, notes: ['Source-level comparison needs a source tree on both sides.'] };
    const out = html(createElement(CompareSummary, { result: r }));
    for (const n of ['1066', '372', '1490', '1145', '2583 → 2928']) expect(out).toContain(n);
    expect(out).toContain('Source-level comparison needs');
  });

  it('matrix table shows capability statuses and marks not-analysed rows', () => {
    const m: MatrixView = { generatedAt: '2026-12-01', totals: { rows: 2, analysed: 1, failed: 0, notDownloaded: 1, linkOnly: 0 }, total: 2, rows: [
      { id: 'a', name: 'Dinghy', version: '0.6.1', family: 'Dinghy', status: 'analysed', statusNote: 'analysed', key: 'k', source: 'analysed', licence: 'GPL-3.0-only', world: 'felucca-platform', reachedPct: 53, entities: 183, capabilities: { 'full-source-import': 'available', 'partial-source-sdk': 'unavailable', 'binary-inspection': 'available', 'binary-emulation': 'not-probed', 'behavioural-reimplementation': 'candidate' }, emulation: 'not-probed' },
      { id: 'b', name: 'Other', version: '1', family: 'Other', status: 'not-analysed-not-downloaded', statusNote: 'not analysed (not downloaded)', key: null, source: 'open', licence: null, world: null, reachedPct: null, entities: null, capabilities: null, emulation: 'not run' },
    ] };
    const out = html(createElement(MatrixTable, { matrix: m }));
    expect(out).toContain('not analysed');
    expect(out).toContain('not-probed');
    expect(out).toContain('title="not analysed (not downloaded)"');
  });

  it('capability strip keeps the five capabilities separate', () => {
    const s = { capabilities: [{ id: 'full-source-import', label: 'Full-source import', status: 'unavailable', confidence: 'measured', evidence: [], missing: ['closed'] }, { id: 'binary-inspection', label: 'Binary inspection', status: 'available', confidence: 'measured', evidence: ['2583 functions'], missing: [] }] } as unknown as SummaryView;
    const out = html(createElement(CapabilityStrip, { summary: s }));
    expect(out).toContain('Full-source import: unavailable');
    expect(out).toContain('Binary inspection: available');
  });
});

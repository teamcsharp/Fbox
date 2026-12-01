import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getDialog, listPanels, listWorkbenchTabs, registerDialog, registerWorkbenchTab, setBridge } from '@fm1box/editor/ui';
import { normalizeHubCatalog } from './catalog';
import { compareDocs, parseMarkdown } from './docs';
import { buildFwsc, describeFwsc, hexDump, parseFwsc } from './fwsc';
import { CAPABILITY_INFO, summarize } from './model';
import { randomBytes, readBytes, SAMPLES, skipReason } from './test-helpers';
import {
  combineImportOutcomes, importTypedPath, CompareView, DocsView, FirmwareHubPanel, FirmwareWorkbench, FlashMap, hubCss, HUB_WORKBENCH_TABS, MarkdownView, PackageView, registerHubUi, useHubUi, useWorkbench, workbenchTabsFor,
} from './ui';
import { useHubMedia } from './media-ui';

const catalog = normalizeHubCatalog({
  firmwares: [
    { id: 'felucca', name: 'Felucca', author: 'Leo Kuroshita (Hügelton Instruments)', kind: ['groove', 'dev'], devices: ['m-vave-fm-1'], what: 'The custom firmware the others build on.', repo: 'hugelton/Felucca', lic: 'GPL-3.0', version: '1.8.4', date: '2026-11-27', tag: 'v1.8.4', asset: '800634112 x', pkg: 'fw/felucca-1.8.4.fwsc', size: 610286, sha256: 'f'.repeat(64), product: 'FM-1_918', chip: 'new' },
    { id: 'oldie', name: 'Oldie <img src=x onerror=alert(1)>', author: 'Someone', kind: 'synth', what: 'An old one.', repo: 'a/oldie', lic: null, version: '0.3', beta: true, asset: '5 x', pkg: 'fw/oldie-0.3.fwsc', size: 300000, sha256: 'a'.repeat(64), chip: 'old' },
  ],
}, '2026-12-01T12:00:00Z');
const byId = Object.fromEntries(catalog.records.map((r) => [r.id, r]));
const recordsState = Object.fromEntries(catalog.records.map((r) => [r.id, { firmware: r, capabilityInfo: CAPABILITY_INFO[r.capability] }]));

function seedStore(): void {
  const items = catalog.records.map((r) => summarize(r));
  useHubUi.setState({
    query: '', view: 'grid', loading: false, error: null, selectedId: 'hub:groove-os', records: recordsState, shots: {}, jobs: {}, notice: null, offline: false,
    filters: { source: 'all', sourceAvailability: 'all', style: null, downloadedOnly: false, stableOnly: false, newChipOnly: false },
    results: { total: items.length, items, facets: { source: { 'firmware-hub': items.length }, style: { groove: 2, synth: 1 }, sourceAvailability: {}, license: {}, importStatus: {} }, tookMs: 1 },
    sources: [
      { id: 'firmware-hub', label: 'The Firmware Hub', entries: items.length, rules: 'catalog.json only, once per 24 hours', downloads: 'from makers', refreshable: true, nextRefreshAllowedAt: '2026-12-02T12:00:00.000Z', catalog: { origin: 'seed', fetchedAt: '2026-12-01T13:02:59Z' } },
      { id: 'local', label: 'Local imports', entries: 0, rules: 'files you import', downloads: 'nothing', refreshable: false, nextRefreshAllowedAt: null, catalog: null },
    ],
  });
}

describe('hub UI registration', () => {
  it('registers the browser panel in both workspaces, the workbench dialog and four tabs', () => {
    registerHubUi();
    const panels = listPanels().filter((p) => p.id.startsWith('hub.'));
    expect(panels.find((p) => p.id === 'hub.browser')).toMatchObject({ location: 'center', workspaces: ['anatomy'], title: 'Firmware Hub' });
    expect(panels.find((p) => p.id === 'hub.browserSide')).toMatchObject({ location: 'left', workspaces: ['deployment'] });
    const dialog = getDialog('firmware.workbench')!;
    expect(dialog).toMatchObject({ title: 'Firmware Workbench', component: FirmwareWorkbench });
    expect(dialog.width).toBeGreaterThanOrEqual(1000);
    expect(dialog.height).toBeGreaterThanOrEqual(700);
    expect(listWorkbenchTabs().filter((t) => t.id.startsWith('hub.')).map((t) => t.title)).toEqual(['Overview', 'Versions', 'Package', 'Documentation']);
    expect(HUB_WORKBENCH_TABS.length).toBe(4);
    expect(hubCss).toContain('.hub-panel');
    expect(hubCss).not.toMatch(/url\(|@import|https?:/); // strict CSP: no remote resources from styles
  });
});

describe('FirmwareHubPanel (renderToString smoke)', () => {
  beforeEach(seedStore);

  it('renders an empty state before any catalogue is loaded', () => {
    useHubUi.setState({ results: { total: 0, items: [], facets: { source: {}, style: {}, sourceAvailability: {}, license: {}, importStatus: {} }, tookMs: 0 }, sources: [], selectedId: null });
    const html = renderToString(<FirmwareHubPanel />);
    expect(html).toContain('No firmware matches');
    expect(html).toContain('No catalogue has been loaded yet');
    expect(html).toContain('Import a local file or folder');
  });

  it('renders cards with status, licence and source-availability badges, details, and the hub attribution', () => {
    const html = renderToString(<FirmwareHubPanel />);
    expect(html).toContain('data-testid="hub-browser"');
    for (const name of ['Felucca', 'Baud Girl (FM-1+VA)', 'Groove OS', 'FM1 Open']) expect(html).toContain(name);
    expect(html).toContain('open source');
    expect(html).toContain('closed source');
    expect(html).toContain('manual download');
    expect(html).toContain('no licence stated');
    expect(html).toContain('old flash chip only');
    expect(html).toContain('GPL-3.0');
    expect(html).toContain('1.8.4');
    expect(html).toContain('Open workbench');
    expect(html).toContain('Documentation only'); // Groove OS capability, with what it means
    expect(html).toContain('https://www.groove-os.com/');
    expect(html).toContain('Firmware list: The Firmware Hub – https://thefirmwarehub.com');
    expect(html).toContain('CC BY 4.0');
    expect(html).toContain('The Firmware Hub: showing the snapshot bundled with fBox (2026-12-01)');
    expect(html).toContain('All sources');
    expect(html).toContain('In library');
    // untrusted catalogue text is escaped, never markup
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('Oldie &lt;img src=x onerror=alert(1)&gt;');
  });

  it('shows the refresh control and next-allowed time for a refreshable source, and list view', () => {
    useHubUi.setState((s) => ({ filters: { ...s.filters, source: 'firmware-hub' }, view: 'list', selectedId: 'hub:felucca', notice: { tone: 'warn', text: 'Showing the cached catalogue; the next refresh is allowed at 12:00.' } }));
    const html = renderToString(<FirmwareHubPanel />);
    expect(html).toContain('Refresh');
    expect(html).toContain('Next read allowed');
    expect(html).toContain('fm-list-item hub-row');
    expect(html).toContain('the next refresh is allowed at 12:00');
    expect(html).toMatch(/Download(<!-- -->)? ?(<!-- -->)?1\.8\.4/);
  });

  it('every flashable card and list row, the details pane and the workbench header offer "Flash to FM-1" (OP-18)', () => {
    registerDialog('bridge.flash', { title: 'Flash firmware to FM-1', component: () => null });
    for (const view of ['grid', 'list'] as const) {
      useHubUi.setState({ view, selectedId: 'hub:felucca' });
      const html = renderToString(<FirmwareHubPanel />);
      const buttons = html.match(/<button[^>]*data-testid="hub-flash"[^>]*>/g) ?? [];
      const flashable = catalog.records.filter((r) => r.capability !== 'docs-only' && r.importStatus !== 'withdrawn').length;
      expect(buttons.length, view).toBe(flashable + 1); // every flashable card + the details pane
      expect(buttons.every((b) => /title="Flash [^"]+ to the connected FM-1/.test(b) && !/disabled/.test(b))).toBe(true);
      expect(html).not.toMatch(/data-testid="hub-flash" data-id="hub:groove-os"/); // documentation only: nothing to flash
    }
    const wb = renderToString(<FirmwareWorkbench props={{ firmwareId: 'hub:felucca', version: '1.8.4' }} />);
    expect(wb).toMatch(/data-testid="hub-flash" data-id="hub:felucca"[^>]*title="Flash Felucca 1\.8\.4 to the connected FM-1/);
  });
});

describe('several imports in one drop', () => {
  it('one notice names every failure; an early failure is never hidden by a later success', () => {
    const ok = { what: 'a.fwsc', ok: true, tone: 'ok' as const, text: 'Imported "a"', id: 'local:a' };
    const bad = { what: 'b.fwsc', ok: false, tone: 'danger' as const, text: 'Not imported: damaged', id: null };
    const flagged = { what: 'c.fwsc', ok: true, tone: 'danger' as const, text: 'Integrity error in "c.fwsc"', id: 'local:c' };
    const c = combineImportOutcomes([bad, ok]);
    expect(c.tone).toBe('danger');
    expect(c.text).toBe('1 imported, 1 failed of 2 files. "b.fwsc": Not imported: damaged');
    expect(combineImportOutcomes([ok, flagged])).toMatchObject({ tone: 'danger', text: expect.stringMatching(/^1 imported, 1 kept for inspection only \(integrity error\) of 2 files\. "c\.fwsc": Integrity error/) });
    expect(combineImportOutcomes([ok, { ...ok, what: 'd.fwsc' }])).toEqual({ tone: 'ok', text: '2 imported of 2 files. "a.fwsc", "d.fwsc" are in the library.' });
    expect(combineImportOutcomes([bad])).toEqual({ tone: 'danger', text: 'Not imported: damaged' });
  });
});

describe('typed-path import', () => {
  afterEach(() => setBridge(null));
  it('a path typed while the previous import is still refreshing the list is not wiped', async () => {
    seedStore();
    let releaseSearch: () => void = () => undefined;
    const searchGate = new Promise<void>((r) => { releaseSearch = r; });
    const calls: string[] = [];
    setBridge({
      invokeTool: async (name: string, input: { path?: string }) => {
        calls.push(name === 'hub.importLocal' ? `${name}:${input.path}` : name);
        if (name === 'hub.importLocal') return { ok: true, data: { id: 'local:a', name: 'A', detail: 'ZIP archive' } };
        if (name === 'hub.search') { await searchGate; return { ok: true, data: useHubUi.getState().results }; }
        if (name === 'hub.get') return { ok: true, data: recordsState['hub:felucca'] };
        return { ok: true, data: { sources: [], offline: false } };
      },
    } as never);
    useHubUi.setState({ importPath: 'C:\\kits\\a.zip', notice: null });
    const first = importTypedPath();
    // the notice shows as soon as the import itself is done; the list refresh is still pending
    await vi.waitFor(() => expect(useHubUi.getState().notice?.text).toContain('Imported "A"'));
    useHubUi.setState({ importPath: 'C:\\kits\\b.zip' });
    releaseSearch();
    expect(await first).toBe(true);
    expect(useHubUi.getState().importPath).toBe('C:\\kits\\b.zip');
    // and once nothing new was typed, a successful import clears the field
    expect(await importTypedPath()).toBe(true);
    expect(useHubUi.getState().importPath).toBe('');
    expect(calls.filter((c) => c.startsWith('hub.importLocal'))).toEqual(['hub.importLocal:C:\\kits\\a.zip', 'hub.importLocal:C:\\kits\\b.zip']);
  });
});

describe('FirmwareWorkbench (renderToString smoke)', () => {
  beforeEach(() => { seedStore(); registerHubUi(); useWorkbench.setState({ firmwareId: null, version: null }); });

  it('shows header, version picker, badges and the tabs that apply; tabs registered later appear', () => {
    let html = renderToString(<FirmwareWorkbench props={{ firmwareId: 'hub:felucca' }} />);
    expect(html).toContain('data-testid="firmware-workbench"');
    expect(html).toContain('Felucca');
    expect(html).toContain('Leo Kuroshita');
    expect(html).toMatch(/<option value="1\.8\.4"[^>]*>1\.8\.4<\/option>/);
    for (const t of ['Overview', 'Versions', 'Package', 'Documentation']) expect(html).toMatch(new RegExp(`role="tab"[^>]*>${t}<`));
    // the Overview tab is active: metadata, provenance, licence, capability and what it allows
    expect(html).toContain('Capability: <!-- -->Full source');
    expect(html).toContain('Emulate');
    expect(html).toContain('Compose');
    expect(html).toContain('hub:felucca');
    expect(html).toContain('Use as project base');
    // no package has plugged Emulate / Modify / Compose into the workbench yet: the rows say so instead of describing them as available
    for (const f of ['emulate', 'modify', 'compose']) expect(html).toContain(`data-feature="${f}" data-available="false"`);
    expect(html).toContain('not available in this build');
    expect(html).toContain('The Twin emulator is not plugged into the app yet.');

    // a firmware with nothing but public descriptions has no Package tab
    html = renderToString(<FirmwareWorkbench props={{ firmwareId: 'hub:groove-os' }} />);
    expect(html).not.toMatch(/role="tab"[^>]*>Package</);
    expect(html).toContain('none listed');
    expect(html).toContain('Not possible until a package is imported');

    // another package registers Emulate / Deploy later: the frame picks them up and filters by appliesTo
    registerWorkbenchTab({ id: 'twin.emulate', title: 'Emulate', order: 50, component: ({ firmwareId }) => <div>emulating {firmwareId}</div>, appliesTo: (fw) => fw.capability !== 'docs-only' });
    registerWorkbenchTab({ id: 'bridge.deploy', title: 'Deploy', order: 5, component: () => <div>deploy pane</div> });
    expect(workbenchTabsFor(byId['hub:felucca']).map((t) => t.title)).toEqual(['Deploy', 'Overview', 'Versions', 'Package', 'Documentation', 'Emulate']);
    expect(workbenchTabsFor(byId['hub:groove-os']).map((t) => t.title)).toEqual(['Deploy', 'Overview', 'Versions', 'Documentation']);
    html = renderToString(<FirmwareWorkbench props={{ firmwareId: 'hub:felucca', tab: 'twin.emulate' }} />);
    expect(html).toContain('emulating <!-- -->hub:felucca');
    expect(html).toMatch(/role="tab"[^>]*>Deploy</);
    // once the Emulate tab is plugged in, the Overview says where to find it
    html = renderToString(<FirmwareWorkbench props={{ firmwareId: 'hub:felucca', tab: 'hub.overview' }} />);
    expect(html).toContain('data-feature="emulate" data-available="true"');
    expect(html).toContain('available: <!-- -->Emulate<!-- --> tab');
    expect(html).toContain('data-feature="modify" data-available="false"');
    // the Emulate tab exists in the build but does not apply to a docs-only firmware: its Overview must not call it available
    html = renderToString(<FirmwareWorkbench props={{ firmwareId: 'hub:groove-os', tab: 'hub.overview' }} />);
    expect(html).not.toMatch(/role="tab"[^>]*>Emulate</);
    expect(html).toContain('data-feature="emulate" data-available="false"');
    expect(html).toContain('does not apply to this firmware');
    // an unknown firmware id still renders a frame instead of throwing
    expect(renderToString(<FirmwareWorkbench props={{ firmwareId: 'hub:unknown' }} />)).toContain('Loading…');
    expect(renderToString(<FirmwareWorkbench />)).toContain('No firmware selected');
  });

  it('the Overview opens with the maker\'s product page: tagline, credits, ownership note, view-on-maker link', () => {
    const item = { key: 'k', url: 'https://raw.githubusercontent.com/hugelton/Felucca/HEAD/card.png', role: 'hero' as const, source: 'catalog-picture' as const, sourcePage: 'https://github.com/hugelton/Felucca', ref: null, alt: 'Felucca', type: 'png' as const, mime: 'image/png', bytes: 10, width: 16, height: 9, sha256: 'x', fetchedAt: '2026-12-01T00:00:00Z', maker: 'Hügelton Instruments', note: '© Hügelton Instruments' };
    useHubMedia.setState({ media: { 'hub:felucca': { id: 'hub:felucca', name: 'Felucca', maker: 'Hügelton Instruments', fetchedAt: '2026-12-01T00:00:00Z', items: [item], tagline: 'The groove firmware <b>others</b> build on.', taglineSource: 'https://github.com/hugelton/Felucca#readme', themeColor: '#e65014', readme: null, refused: [], notes: [], viewOnMakerSite: 'https://www.baudgirl.com/fm1/' } }, thumbs: {}, busy: {}, job: null, error: null });
    const html = renderToString(<FirmwareWorkbench props={{ firmwareId: 'hub:felucca', tab: 'hub.overview' }} />);
    expect(html).toContain('data-testid="hub-product-page"');
    expect(html).toContain('The groove firmware &lt;b&gt;others&lt;/b&gt; build on.'); // maker text stays text
    expect(html).toContain('data-credit="Hügelton Instruments"');
    expect(html).toContain('Names, logos, pictures and descriptions belong to their makers');
    expect(html).toContain('View on the maker&#x27;s site');
    expect(html).toContain('data-accent="#');
    expect(html).toContain('fBox facts');
    expect(html.indexOf('hub-product-page')).toBeLessThan(html.indexOf('Capability: '));
  });

  it('a tab that throws is contained by the frame', () => {
    registerWorkbenchTab({ id: 'x.broken', title: 'Broken', order: 1, component: () => { throw new Error('boom'); } });
    expect(() => renderToString(<FirmwareWorkbench props={{ firmwareId: 'hub:felucca', tab: 'hub.overview' }} />)).not.toThrow();
  });
});

function inspectOf(bytes: Uint8Array, target: 'flash' | 'file' = 'flash') {
  const pkg = parseFwsc(bytes);
  const buf = target === 'flash' ? pkg.flash : bytes;
  return {
    ...describeFwsc(pkg), sha256: 'c'.repeat(64),
    header: { crcOk: pkg.header.crcOk, listCrcOk: pkg.header.listCrcOk, entryCount: pkg.header.entryCount, unknown_0x0A: pkg.header.unknown_0x0A, unknown_0x0C: pkg.header.unknown_0x0C },
    entries: pkg.entries.map((e) => ({ name: e.name, type: e.type, offset: e.offset, fileOffset: e.fileOffset, length: e.length, storedLength: e.storedLength, crc: e.crc, crcOk: e.crcOk, encrypted: e.encrypted })),
    flashPhysicalBytes: { value: 1048576, confidence: 'verified-source' },
    protectedRegions: [{ name: 'boot head', start: 0, end: 16384, confidence: 'verified-source' }, { name: 'key_mac', start: 1044480, end: 1048576, confidence: 'verified-source' }],
    unknownFields: ['header.unknown_0x0A'], hex: { target, size: buf.length, rows: hexDump(buf, 0x4000, 32) },
  };
}

describe('Package and Documentation tabs (renderToString smoke)', () => {
  it('package view of a synthetic package: entries, CRC status, hex preview, honest "layout not known"', () => {
    const data = inspectOf(buildFwsc({ flash: randomBytes(32768, 3), ota: randomBytes(500, 4), identity: 'FM-1_UI', flashIsRaw: true }));
    const html = renderToString(<PackageView data={data} target="flash" offset={0x4000} extracted={null} onTarget={() => undefined} onOffset={() => undefined} onExtract={() => undefined} />);
    expect(html).toContain('FM-1_UI');
    expect(html).toContain('all CRCs OK');
    expect(html).toContain('flash.bin');
    expect(html).toContain('(update loader)');
    expect(html).toContain('004000  ');
    expect(html).toContain('its layout is not known. Nothing is assumed.');
    expect(html).toContain('header.unknown_0x0A');
  });

  const stock = SAMPLES[3];
  it.skipIf(!stock.path)(`flash map of the stock V15 package is drawn to scale with protected regions${skipReason(stock)}`, () => {
    const data = inspectOf(readBytes(stock.path!));
    const html = renderToString(<FlashMap data={data} />);
    // boot head: 0x4000 of 0x100000 = 1.5625 %; VM starts at 0x93000 = 57.4219 %; key_mac at 0xFF000 = 99.6094 %
    expect(html).toContain('left:0.000%;width:1.563%');
    expect(html).toContain('left:57.422%;width:33.594%');
    expect(html).toContain('left:99.609%;width:0.391%');
    expect(html).toContain('hub-flash-protected');
    expect(html).toContain('Protected: key_mac');
    expect(html).toContain('declared, not carried in the package');
    expect(html).toContain('image end <!-- -->0x93000');
    const full = renderToString(<PackageView data={data} target="flash" offset={0x4000} extracted="C:/cache/blobs/x.extracted" onTarget={() => undefined} onOffset={() => undefined} onExtract={() => undefined} />);
    expect(full).toContain('app_area_head');
    expect(full).toContain('0x980F');
    expect(full).toContain('ciphered');
    expect(full).toContain('C:/cache/blobs/x.extracted');
  });

  it('documentation reader: outline, search highlight, provenance; hostile markup stays text', () => {
    const text = '# Demo\n\nHello <script>alert(1)</script> world.\n\n## Controls\n\n| Control | Function |\n| --- | --- |\n| Encoder 1 | Cutoff |\n\n- [docs](https://example.com/d)\n';
    const blocks = parseMarkdown(text);
    const html = renderToString(<DocsView
      docs={[{ id: 'd1', title: 'README.md', kind: 'readme', format: 'markdown', size: text.length, stored: true, url: null, origin: 'github:acme/demo', revision: 'v1.0' }, { id: 'd2', title: 'Manual', kind: 'manual', format: 'link', size: null, stored: false, url: 'https://example.com/m', origin: 'hub:demo', revision: null }]}
      docId="d1" doc={{ title: 'README.md', format: 'markdown', text, outline: [{ level: 1, title: 'Demo', anchor: 'demo', line: 1 }, { level: 2, title: 'Controls', anchor: 'controls', line: 5 }], provenance: { origin: 'github:acme/demo', revision: 'v1.0', license: 'GPL-3.0' } }}
      blocks={blocks} find="cutoff" hits={1} note={null} other="" matches={[]} cmp={null}
      onDoc={() => undefined} onFind={() => undefined} onOther={() => undefined} onCollect={() => undefined} onExport={() => undefined} onCompare={() => undefined} onCloseCompare={() => undefined} />);
    expect(html).toContain('README.md');
    expect(html).toContain('href="#hub-doc-controls"');
    expect(html).toContain('id="hub-doc-controls"');
    expect(html).toContain('<mark>Cutoff</mark>');
    expect(html).toContain('1<!-- --> match');
    expect(html).toContain('github:acme/demo');
    expect(html).toContain('Export folder');
    expect(html).toContain('Compare with another firmware');
    expect(html).not.toContain('<script>');
    expect(html).toContain('docs (https://example.com/d)');
    expect(renderToString(<MarkdownView blocks={parseMarkdown('<b onclick="x()">bold</b> text')} />)).toBe('<div class="hub-md"><p>bold text</p></div>');
  });

  it('side-by-side documentation comparison', () => {
    const a = '## Controls\n\n| Control | Function |\n| --- | --- |\n| Encoder 1 | Cutoff |\n| Encoder 2 | Resonance |\n\n## Only A\n\ntext';
    const b = '## Controls\n\n| Control | Function |\n| --- | --- |\n| Encoder 1 | Cutoff |\n| Encoder 2 | Drive |\n';
    const cmp = { ...compareDocs([{ title: 'README.md', text: a }], [{ title: 'README.md', text: b }]), a: { id: 'hub:a', name: 'Alpha', documents: ['README.md'] }, b: { id: 'hub:b', name: 'Beta', documents: ['README.md'] }, note: 'Deterministic comparison.' };
    const html = renderToString(<CompareView cmp={cmp} />);
    expect(html).toContain('<caption>Controls</caption>');
    expect(html).toContain('<tr class="hub-diff-different"><th>Encoder 2</th><td>Resonance</td><td>Drive</td></tr>');
    expect(html).toContain('<tr class="hub-diff-same"><th>Encoder 1</th><td>Cutoff</td><td>Cutoff</td></tr>');
    expect(html).toContain('only-a');
    expect(html).toContain('1<!-- --> removed, <!-- -->1<!-- --> added');
  });
});

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { renderDocHtml } from './export';
import { buildDocModel, DOC_KINDS, filterDoc, type DocKind } from './model';
import { generateProjectDoc } from './project';
import { listDocStyles } from './styles';
import { fixtureHistory, fixtureProfile, fixtureProject } from './test-fixtures';

const changelogMd = readFileSync(resolve(__dirname, '../../../../docs/changelog.md'), 'utf8');
const sample: Record<DocKind, string> = {
  changelog: changelogMd,
  manual: generateProjectDoc('manual', { project: fixtureProject(), profile: fixtureProfile(), screenshots: { home: 'reports/home.png' } }).markdown,
  reference: '# Reference\n\nIntro text.\n\n## Screens\n\n### screen.add\n\nAdd a screen.\n\n| Input | Type |\n|---|---|\n| name | string |\n',
  hotkeys: generateProjectDoc('hotkeys', { project: fixtureProject(), profile: fixtureProfile() }).markdown,
  pitch: generateProjectDoc('pitch', { project: fixtureProject(), profile: fixtureProfile(), screenshots: { home: 'reports/home.png' } }).markdown,
  'firmware-page': generateProjectDoc('firmware-page', { project: fixtureProject(), profile: fixtureProfile(), history: fixtureHistory() }).markdown,
};
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

describe('doc styles', () => {
  it('ships the six required styles with neutral ids and inspiration-naming display names', () => {
    const ids = listDocStyles().map((s) => s.id);
    for (const id of ['ledger', 'feature-index', 'pdf-manual', 'firmware-card', 'hotkeys', 'readable']) expect(ids).toContain(id);
    expect(listDocStyles().find((s) => s.id === 'feature-index')!.name).toMatch(/Groove OS/);
    for (const s of listDocStyles()) expect(s.exportCss).toContain(`.fmd-${s.id}`);
  });

  for (const style of ['ledger', 'feature-index', 'pdf-manual', 'firmware-card', 'hotkeys', 'readable']) {
    it(`${style} renders every document kind in app and export mode without throwing`, () => {
      const s = listDocStyles().find((x) => x.id === style)!;
      for (const kind of DOC_KINDS) {
        const doc = buildDocModel(sample[kind], { kind });
        const app = renderToString(<s.Component doc={doc} mode="app" resolveImage={() => PNG} />);
        const exp = renderToString(<s.Component doc={doc} mode="export" />);
        expect(app.length, `${style}/${kind}`).toBeGreaterThan(200);
        expect(exp).toContain(`fmd-${style}`);
        // empty and filtered-to-nothing documents render too
        renderToString(<s.Component doc={buildDocModel('', { kind })} mode="app" />);
        renderToString(<s.Component doc={filterDoc(doc, { query: 'zzzz-no-match' })} mode="app" />);
      }
    });
  }

  it('switching style never changes content: every style shows the same entries', () => {
    const doc = buildDocModel(changelogMd, { id: 'changelog.md' });
    const sampleItems = doc.releases[0]!.items.slice(0, 5).map((i) => i.title.slice(0, 20).replace(/&/g, '&amp;'));
    for (const s of listDocStyles()) {
      const html = renderToString(<s.Component doc={doc} mode="export" />).replace(/<[^>]+>/g, '');
      for (const t of sampleItems) expect(html, `${s.id} shows "${t}"`).toContain(t);
    }
  });

  it('the ledger shows version, date, download link and bulleted entries (OP-11)', () => {
    const doc = buildDocModel(changelogMd, { id: 'changelog.md' });
    const Ledger = listDocStyles()[0]!.Component;
    const html = renderToString(<Ledger doc={doc} mode="export" />);
    expect(html).toContain('new update features:');
    expect(html).toContain(`>${doc.releases[0]!.version}<`);
    expect(html).toContain(`>${doc.releases[0]!.date}<`);
    expect(html).toContain('click to download');
    expect(html.match(/<li /g)!.length).toBe(doc.releases.reduce((n, r) => n + r.items.length, 0));
  });

  it('the feature index groups changelog entries by area with codes and counts (OP-12)', () => {
    const doc = buildDocModel(changelogMd, { id: 'changelog.md' });
    expect(doc.groups.map((g) => g.title)).toContain('Security');
    const sec = doc.groups.find((g) => g.title === 'Security')!;
    expect(sec.items[0]!.code).toBe('S1');
    const Index = listDocStyles().find((s) => s.id === 'feature-index')!.Component;
    const html = renderToString(<Index doc={doc} mode="app" />);
    expect(html).toMatch(/\d+ changes in \d+ groups/);
    expect(html).toContain('data-testid="fmd-index-search"');
    expect(html).toContain('Expand all');
  });

  it('exports self-contained HTML (inline CSS, no scripts, no external references)', () => {
    for (const s of listDocStyles()) {
      const doc = buildDocModel(sample.pitch, { kind: 'pitch' });
      const html = renderDocHtml(doc, s.id, { resolveImage: (src) => (src === 'reports/home.png' ? PNG : null) });
      expect(html.startsWith('<!doctype html>')).toBe(true);
      expect(html).not.toMatch(/<script/i);
      expect(html).not.toMatch(/<link/i);
      expect(html).not.toMatch(/(src|href)="(https?:)?\/\//i);
      expect(html).not.toMatch(/url\(/i);
      expect(html).toContain("default-src 'none'");
    }
  });

  it('renders malicious markdown inert in every style', () => {
    const evil = '# T <img src=x onerror=alert(1)>\n\n## G <script>x</script>\n\n- **[a](javascript:alert(1))** — <b onclick="x">b</b>\n- ![x" onerror="y](https://evil/x.png)\n';
    for (const s of listDocStyles()) for (const kind of DOC_KINDS) {
      const html = renderDocHtml(buildDocModel(evil, { kind }), s.id);
      expect(html, `${s.id}/${kind}`).not.toMatch(/<script>x/);
      expect(html).not.toMatch(/<img src="?x/);
      expect(html).not.toMatch(/(href|src)="(javascript|data|vbscript)/i);
      expect(html).not.toMatch(/<b onclick/);
      expect(html).not.toMatch(/<img[^>]+evil/);
    }
  });
});

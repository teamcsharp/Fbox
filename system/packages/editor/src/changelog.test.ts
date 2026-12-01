import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { addChangelogEntry, inlineText, parseChangelog, parseInline } from './changelog';

const SAMPLE = `# Product changelog

Everything that changed.

## 1.7.6 — 2026.12.01
[click to download](https://example.com/1.7.6.zip)
> maintenance release

- bootloader: new design
- bootloader: all updates now require
  confirmation with a knob press
- much faster \`startup\`
### Fixes
- fix **rare** freeze, see [notes](https://example.com/n)

## 1.7.0 - 2026-4-29

- tape undo
- [bad](javascript:alert(1)) link is neutralised
`;

describe('changelog parser', () => {
  it('parses releases, dates, download links, notes, sections, areas and continuation lines', () => {
    const log = parseChangelog(SAMPLE);
    expect(log.title).toBe('Product changelog');
    expect(log.intro).toBe('Everything that changed.');
    expect(log.releases.map((r) => [r.version, r.date])).toEqual([['1.7.6', '2026.12.01'], ['1.7.0', '2026.04.29']]);
    const r = log.releases[0]!;
    expect(r.download).toEqual({ label: 'click to download', url: 'https://example.com/1.7.6.zip' });
    expect(inlineText(r.note!)).toBe('maintenance release');
    expect(r.items.map((i) => i.text)).toEqual([
      'bootloader: new design', 'bootloader: all updates now require confirmation with a knob press', 'much faster startup', 'fix rare freeze, see notes',
    ]);
    expect(r.items[0]!.area).toBe('bootloader');
    expect(r.items[2]!.area).toBeNull();
    expect(r.items[3]!.section).toBe('Fixes');
    expect(r.items[3]!.inline.some((t) => t.type === 'link' && t.url === 'https://example.com/n')).toBe(true);
    expect(log.warnings).toEqual([]);
  });

  it('only keeps https: and fm1box: links; anything else becomes plain text', () => {
    const log = parseChangelog(SAMPLE);
    const item = log.releases[1]!.items[1]!;
    expect(item.inline.every((t) => t.type !== 'link')).toBe(true);
    expect(item.text).toContain('bad');
    expect(parseInline('[x](fm1box:customer-copy)')[0]).toEqual({ type: 'link', text: 'x', url: 'fm1box:customer-copy' });
    expect(parseChangelog('## 1.0 — 2026.01.01\n[get](http://insecure.example/x)\n- a').releases[0]!.download).toBeNull();
  });

  it('never drops content silently: unrecognised lines and bad dates are reported', () => {
    const log = parseChangelog('## 2.0 — sometime\n\nstray paragraph\n- ok');
    expect(log.releases[0]!.date).toBeNull();
    expect(log.warnings.map((w) => w.message).join(' | ')).toMatch(/not YYYY\.MM\.DD/);
    expect(log.warnings.map((w) => w.message).join(' | ')).toMatch(/unrecognised line: stray paragraph/);
    expect(log.releases[0]!.items).toHaveLength(1);
  });

  it('adds entries under the right release, creates new releases on top, and is idempotent', () => {
    let md = '# Log\n\n## 0.1.0 — 2026.12.01\n\n- first\n\n### Fixes\n- fix: one\n';
    md = addChangelogEntry(md, { version: '0.1.0', date: '2026.12.02', text: 'hub: second' });
    md = addChangelogEntry(md, { version: '0.1.0', date: '2026.12.02', text: 'fix: two', section: 'Fixes' });
    const again = addChangelogEntry(md, { version: '0.1.0', date: '2026.12.02', text: 'hub: second' });
    expect(again).toBe(md);
    let log = parseChangelog(md);
    expect(log.releases).toHaveLength(1);
    expect(log.releases[0]!.items.map((i) => `${i.section ?? ''}|${i.text}`)).toEqual(['|first', '|hub: second', 'Fixes|fix: one', 'Fixes|fix: two']);
    md = addChangelogEntry(md, { version: '0.2.0', date: '2026.12.20', text: 'twin: new thing' });
    log = parseChangelog(md);
    expect(log.releases.map((r) => r.version)).toEqual(['0.2.0', '0.1.0']);
    expect(log.releases[0]!.date).toBe('2026.12.20');
    expect(log.warnings).toEqual([]);
  });

  it('the product changelog parses cleanly and its newest release matches the app version', () => {
    const file = resolve(__dirname, '../../../../docs/changelog.md');
    if (!existsSync(file)) return;
    const log = parseChangelog(readFileSync(file, 'utf8'));
    expect(log.warnings).toEqual([]);
    expect(log.releases.length).toBeGreaterThan(0);
    const version = JSON.parse(readFileSync(resolve(__dirname, '../../../apps/desktop/package.json'), 'utf8')).version;
    expect(log.releases[0]!.version).toBe(version);
    for (const r of log.releases) { expect(r.date, `release ${r.version} has a date`).not.toBeNull(); expect(r.items.length).toBeGreaterThan(0); }
  });
});

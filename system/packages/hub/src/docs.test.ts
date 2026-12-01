import { describe, expect, it } from 'vitest';
import { compareDocs, diffLines, extractFeatures, inlineText, normalizeHeading, outlineOf, parseMarkdown, sectionsOf } from './docs';

const A = `# Alpha Synth

A four-voice FM synth for the FM-1.

## Features

- **Voices**: 4
- **Engines**: FM, wavetable
- Sequencer: 16 steps
- Arpeggiator

## Controls

| Control | Function |
| --- | --- |
| Encoder 1 | Cutoff |
| Encoder 2 | Resonance |
| SHIFT + PLAY | Tap tempo |

## Installing

1. Download the package.
2. Use the web installer.

## Licence

GPL-3.0
`;

const B = `Beta Groovebox
==============

An eight-track groovebox.

## 1. Features

- Voices: 8
- Engines: FM, wavetable
- **Sequencer** — 64 steps
- Sampler

## Controls

| Control | Function |
| --- | --- |
| Encoder 1 | Cutoff |
| Encoder 2 | Drive |
| SHIFT + REC | Resample |

## MIDI

Listens on channel 1.

\`\`\`c
// ## not a heading
int x = 1;
\`\`\`

## Licence

GPL-3.0
`;

describe('markdown model', () => {
  it('parses headings, lists, tables, code and setext titles into plain-text blocks', () => {
    const blocks = parseMarkdown(B);
    expect(outlineOf(blocks).map((o) => [o.level, o.title])).toEqual([[1, 'Beta Groovebox'], [2, '1. Features'], [2, 'Controls'], [2, 'MIDI'], [2, 'Licence']]);
    expect(blocks.filter((b) => b.type === 'code')).toEqual([{ type: 'code', lang: 'c', text: '// ## not a heading\nint x = 1;' }]);
    const table = blocks.find((b) => b.type === 'table');
    expect(table).toEqual({ type: 'table', header: ['Control', 'Function'], rows: [['Encoder 1', 'Cutoff'], ['Encoder 2', 'Drive'], ['SHIFT + REC', 'Resample']] });
    expect(blocks.find((b) => b.type === 'list')).toMatchObject({ ordered: false, items: ['Voices: 8', 'Engines: FM, wavetable', 'Sequencer — 64 steps', 'Sampler'] });
    expect(parseMarkdown(A).find((b) => b.type === 'list' && b.ordered)).toMatchObject({ items: ['Download the package.', 'Use the web installer.'] });
  });

  it('never yields markup: links, images, html and emphasis become text', () => {
    expect(inlineText('See [the **manual**](https://example.com/m "t") and ![shot](a.png) <script>alert(1)</script> `code` _x_')).toBe('See the manual (https://example.com/m) and [image: shot] alert(1) code x');
    expect(inlineText('[bad](javascript:alert(1))')).toBe('bad');
    expect(normalizeHeading('## 2.1) **Controls & Keys!** ')).toBe('controls keys');
    expect(normalizeHeading('1. Features')).toBe('features');
    const anchors = outlineOf(parseMarkdown('# Usage\n\n## Usage\n\n## Usage')).map((o) => o.anchor);
    expect(anchors).toEqual(['usage', 'usage-2', 'usage-3']);
    expect(parseMarkdown('')).toEqual([]);
    expect(parseMarkdown('plain text\nsecond line\n\n> quoted\n\n---')).toEqual([{ type: 'para', text: 'plain text second line' }, { type: 'quote', text: 'quoted' }, { type: 'rule' }]);
  });

  it('splits documents into sections; text before any heading belongs to the document', () => {
    const s = sectionsOf('notes.txt', 'Just text without headings.\nMore.');
    expect(s).toEqual([expect.objectContaining({ key: 'notes txt', title: 'notes.txt', lines: ['Just text without headings. More.'] })]);
    expect(sectionsOf('README.md', A).map((x) => x.key)).toEqual(['alpha synth', 'features', 'controls', 'installing', 'licence']);
  });

  it('extracts feature items from tables and term lists', () => {
    const features = sectionsOf('a', A).find((s) => s.key === 'features')!;
    expect(extractFeatures(features)).toEqual([
      { key: 'voices', item: 'Voices', value: '4' }, { key: 'engines', item: 'Engines', value: 'FM, wavetable' },
      { key: 'sequencer', item: 'Sequencer', value: '16 steps' }, { key: 'arpeggiator', item: 'Arpeggiator', value: 'listed' },
    ]);
  });
});

describe('line diff', () => {
  it('is minimal and stable', () => {
    expect(diffLines(['a', 'b', 'c'], ['a', 'x', 'c'])).toEqual([{ op: ' ', text: 'a' }, { op: '-', text: 'b' }, { op: '+', text: 'x' }, { op: ' ', text: 'c' }]);
    expect(diffLines([], ['a'])).toEqual([{ op: '+', text: 'a' }]);
    expect(diffLines(['a'], [])).toEqual([{ op: '-', text: 'a' }]);
    expect(diffLines(['a'], ['a'])).toEqual([{ op: ' ', text: 'a' }]);
    const big = Array.from({ length: 2500 }, (_, i) => `line ${i}`);
    const d = diffLines(big, [...big.slice(0, 2400), 'new']); // falls back to a set difference above the table limit
    expect(d.filter((l) => l.op === '+').map((l) => l.text)).toEqual(['new']);
    expect(d.filter((l) => l.op === '-').length).toBe(100);
  });
});

describe('documentation comparison', () => {
  it('diffs by heading and builds side-by-side feature / controls tables where headings match', () => {
    const cmp = compareDocs([{ title: 'README.md', text: A }], [{ title: 'README.md', text: B }]);
    expect(cmp.summary).toEqual({ sectionsA: 5, sectionsB: 5, same: 1, changed: 2, onlyA: 2, onlyB: 2, tables: 2 });
    const status = Object.fromEntries(cmp.sections.map((s) => [s.key, s.status]));
    expect(status).toEqual({ 'alpha synth': 'only-a', features: 'changed', controls: 'changed', installing: 'only-a', licence: 'same', 'beta groovebox': 'only-b', midi: 'only-b' });
    const features = cmp.tables.find((t) => t.key === 'features')!;
    expect(features.rows).toEqual([
      { item: 'Voices', a: '4', b: '8', status: 'different' },
      { item: 'Engines', a: 'FM, wavetable', b: 'FM, wavetable', status: 'same' },
      { item: 'Sequencer', a: '16 steps', b: '64 steps', status: 'different' },
      { item: 'Arpeggiator', a: 'listed', b: null, status: 'only-a' },
      { item: 'Sampler', a: null, b: 'listed', status: 'only-b' },
    ]);
    const controls = cmp.tables.find((t) => t.key === 'controls')!;
    expect(controls.rows).toEqual([
      { item: 'Encoder 1', a: 'Cutoff', b: 'Cutoff', status: 'same' },
      { item: 'Encoder 2', a: 'Resonance', b: 'Drive', status: 'different' },
      { item: 'SHIFT + PLAY', a: 'Tap tempo', b: null, status: 'only-a' },
      { item: 'SHIFT + REC', a: null, b: 'Resample', status: 'only-b' },
    ]);
    const changed = cmp.sections.find((s) => s.key === 'controls')!;
    expect(changed).toMatchObject({ added: 2, removed: 2, truncated: false });
    expect(changed.diff.filter((l) => l.op === '-').map((l) => l.text)).toEqual(['Encoder 2 | Resonance', 'SHIFT + PLAY | Tap tempo']);
    // identical inputs: everything is the same; the comparison is deterministic
    const self = compareDocs([{ title: 'r', text: A }], [{ title: 'r', text: A }]);
    expect(self.summary).toMatchObject({ same: 5, changed: 0, onlyA: 0, onlyB: 0 });
    expect(JSON.stringify(compareDocs([{ title: 'README.md', text: A }], [{ title: 'README.md', text: B }]))).toBe(JSON.stringify(cmp));
  });

  it('merges several documents per firmware and caps long diffs', () => {
    const a = [{ title: 'README.md', text: '# X\n\n## Controls\n\n- A: one' }, { title: 'docs/more.md', text: '## Controls\n\n- B: two\n\n## Extra\n\ntext' }];
    const b = [{ title: 'README.md', text: '## Controls\n\n- A: one\n- B: three' }];
    const cmp = compareDocs(a, b);
    expect(cmp.tables[0].rows).toEqual([{ item: 'A', a: 'one', b: 'one', status: 'same' }, { item: 'B', a: 'two', b: 'three', status: 'different' }]);
    expect(cmp.sections.find((s) => s.key === 'extra')!.status).toBe('only-a');
    const long = (tag: string) => [{ title: 'r', text: '## Log\n\n' + Array.from({ length: 300 }, (_, i) => `- ${tag} ${i}`).join('\n') }];
    const capped = compareDocs(long('a'), long('b'), { maxDiffLines: 20 });
    expect(capped.sections[0]).toMatchObject({ status: 'changed', truncated: true });
    expect(capped.sections[0].diff.length).toBe(20);
    expect(compareDocs([], []).summary).toMatchObject({ sectionsA: 0, sectionsB: 0, tables: 0 });
  });
});

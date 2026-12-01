import { describe, expect, it } from 'vitest';
import { blocksToHtml, escapeHtml, inlineText, markdownToHtml, outlineOf, parseInlines, parseMarkdown, safeImageSrc, safeLinkHref, slugify, splitFrontMatter, type Block } from './markdown';

const first = (md: string): Block => parseMarkdown(md).blocks[0]!;

describe('markdown block parser', () => {
  it('parses headings with stable, unique ids', () => {
    const doc = parseMarkdown('# Title\n\n## Getting started\n\n## Getting started\n\nSetext\n======\n\nSub\n---\n');
    const hs = doc.blocks.filter((b) => b.t === 'heading') as Extract<Block, { t: 'heading' }>[];
    expect(hs.map((h) => [h.level, h.id])).toEqual([[1, 'title'], [2, 'getting-started'], [2, 'getting-started-2'], [1, 'setext'], [2, 'sub']]);
    expect(outlineOf(doc.blocks, 2).map((o) => o.text)).toEqual(['Title', 'Getting started', 'Getting started', 'Setext', 'Sub']);
  });

  it('parses paragraphs, hard breaks, emphasis, strong and code', () => {
    const p = first('Hello *world* and **bold** with `a | b`  \nnext\\\nlast') as Extract<Block, { t: 'paragraph' }>;
    expect(p.t).toBe('paragraph');
    expect(p.c.map((n) => n.t)).toEqual(['text', 'em', 'text', 'strong', 'text', 'code', 'br', 'text', 'br', 'text']);
    expect(inlineText(p.c)).toBe('Hello world and bold with a | b next last');
    expect(inlineText(parseInlines('snake_case_word and _em_'))).toBe('snake_case_word and em');
    expect(parseInlines('snake_case_word')[0]).toEqual({ t: 'text', v: 'snake_case_word' });
  });

  it('parses nested and ordered lists and task lists', () => {
    const l = first('- one\n- two\n  - two.a\n  - two.b\n- [x] done\n- [ ] todo\n') as Extract<Block, { t: 'list' }>;
    expect(l.t).toBe('list');
    expect(l.items).toHaveLength(4);
    const nested = l.items[1]!.blocks[1] as Extract<Block, { t: 'list' }>;
    expect(nested.t).toBe('list');
    expect(nested.items).toHaveLength(2);
    expect(l.items[2]!.checked).toBe(true);
    expect(l.items[3]!.checked).toBe(false);
    const o = first('3. three\n4. four\n') as Extract<Block, { t: 'list' }>;
    expect(o.ordered).toBe(true);
    expect(o.start).toBe(3);
    // a loose list with a blank line between items stays one list
    const loose = first('- a\n\n- b\n\n  continued\n') as Extract<Block, { t: 'list' }>;
    expect(loose.items).toHaveLength(2);
    expect(loose.items[1]!.blocks).toHaveLength(2);
  });

  it('parses tables with alignment and escaped pipes', () => {
    const t = first('| Key | Action |\n|:---|---:|\n| `A\\|B` | press **X** |\n| C | |\n') as Extract<Block, { t: 'table' }>;
    expect(t.t).toBe('table');
    expect(t.align).toEqual(['left', 'right']);
    expect(t.rows).toHaveLength(2);
    expect(inlineText(t.rows[0]![0]!)).toBe('A|B');
  });

  it('parses blockquotes, fenced and indented code, rules and front-matter', () => {
    const doc = parseMarkdown('---\ntitle: "Manual"\nKind: manual\n---\n> quoted\n> **text**\n\n```ts\nconst a = 1 < 2;\n```\n\n    indented\n\n***\n');
    expect(doc.frontMatter).toEqual({ title: 'Manual', kind: 'manual' });
    expect(doc.blocks.map((b) => b.t)).toEqual(['blockquote', 'code', 'code', 'hr']);
    expect((doc.blocks[1] as Extract<Block, { t: 'code' }>).lang).toBe('ts');
    expect(splitFrontMatter('no front matter').frontMatter).toEqual({});
  });

  it('never throws on hostile or degenerate input', () => {
    const inputs = ['', '\u0000', '['.repeat(5000), '*'.repeat(5000), '`'.repeat(3000), '> '.repeat(2000), '- '.repeat(3000), '|'.repeat(500) + '\n' + '|-'.repeat(200), '#'.repeat(10), '![](', '[a](b', '<<<>>>'];
    for (const s of inputs) expect(() => parseMarkdown(s)).not.toThrow();
    const deep = Array.from({ length: 40 }, (_, i) => `${'  '.repeat(i)}- level ${i}`).join('\n');
    expect(() => markdownToHtml(deep)).not.toThrow();
  });
});

describe('markdown safety (XSS attempts render inert)', () => {
  it('only allows https, fm1box and #anchor links', () => {
    expect(safeLinkHref('https://example.org/x?y=1')).toBe('https://example.org/x?y=1');
    expect(safeLinkHref('fm1box:customer-copy')).toBe('fm1box:customer-copy');
    expect(safeLinkHref('#setup')).toBe('#setup');
    for (const bad of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'java\tscript:alert(1)', ' javascript:alert(1)', '&#106;avascript:alert(1)', '&#x6A;avascript:alert(1)', 'data:text/html,<script>alert(1)</script>', 'vbscript:x', 'file:///c:/windows', 'http://plain.example', '//evil.example', 'https://x"onmouseover="alert(1)', '']) {
      expect(safeLinkHref(bad), bad).toBeNull();
    }
  });

  it('renders javascript: links as plain text', () => {
    const html = markdownToHtml('[click](javascript:alert(1)) and <javascript:alert(2)> and [x](&#106;avascript:alert(3))');
    expect(html).not.toMatch(/<a\b/);
    expect(html).not.toMatch(/href=/);
    expect(html).toContain('click');
  });

  it('escapes raw HTML instead of interpreting it', () => {
    const html = markdownToHtml('<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>\n\n<a href="javascript:x">y</a>');
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/<img/i);
    expect(html).not.toMatch(/<a /i);
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
  });

  it('cannot inject attributes through link targets, image alts, code languages or headings', () => {
    const html = markdownToHtml([
      '[x](https://ok.example/"onclick="alert(1))',
      '![a" onerror="alert(1)](shot.png)',
      '```js" onclick="alert(1)\ncode\n```',
      '# Heading" onclick="x',
      '| a"b |\n|---|\n| <b>c</b> |',
    ].join('\n\n'), { resolveImage: () => 'data:image/png;base64,AAAA' });
    expect(html).not.toMatch(/\son\w+="/i);
    expect(html).toContain('alt="a&quot; onerror=&quot;alert(1)"');
    expect(html).toContain('&lt;b&gt;c&lt;/b&gt;');
  });

  it('loads only local images and inline raster data', () => {
    expect(safeImageSrc('reports/screen.png')).toBe('reports/screen.png');
    expect(safeImageSrc('data:image/png;base64,iVBORw0KGgo=')).toBe('data:image/png;base64,iVBORw0KGgo=');
    for (const bad of ['https://evil.example/x.png', '//evil/x.png', '/etc/passwd', 'C:/x.png', '../../secret.png', 'a/../../b.png', 'data:image/svg+xml;base64,PHN2Zz4=', 'javascript:alert(1)', 'x.png" onerror="y']) {
      expect(safeImageSrc(bad), bad).toBeNull();
    }
    // unresolved relative images render a placeholder, never a src pointing elsewhere
    const html = markdownToHtml('![shot](reports/a.png) ![remote](https://evil.example/a.png)');
    expect(html).not.toMatch(/<img/);
    expect(html).toContain('fmd-img-missing');
    expect(html).toContain('[image: remote]');
  });

  it('escapes everything and handles entities', () => {
    expect(escapeHtml(`<>&"'`)).toBe('&lt;&gt;&amp;&quot;&#39;');
    expect(markdownToHtml('a &amp; b &lt;tag&gt; &copy; &#65;')).toBe('<p>a &amp; b &lt;tag&gt; © A</p>\n');
    expect(blocksToHtml([{ t: 'paragraph', c: [{ t: 'link', href: 'javascript:alert(1)', c: [{ t: 'text', v: 'forged AST' }] }] }])).toBe('<p>forged AST</p>\n');
  });

  it('slugs are safe ids', () => {
    expect(slugify('Hello, World! "quoted" <b>')).toBe('hello-world-quoted-b');
    expect(slugify('***')).toBe('section');
  });
});

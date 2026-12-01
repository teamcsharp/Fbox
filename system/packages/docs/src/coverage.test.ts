import { describe, expect, it } from 'vitest';
import { extractApi, extractControls, extractTools, parseDocComment, tokenize } from './coverage';
import { isInsideRoot, normalizePath, safeExportName, validateExportPath } from './paths';

const TRICKY = `
// export function fakeLineComment() {}
/* export const fakeBlock = 1; */
const s1 = "export function fakeInString() {}";
const s2 = 'it\\'s /* not a comment */ export class Nope {}';
const t = \`template \${ "nested \${'deep'}" } export function fakeTpl() { \${ { a: 1 }.a } }\`;
const re = /export function fakeRegex\\/ [/*]/g;
const div = 10 / 2 / 1;

/** Adds two numbers.
 *
 * Longer description.
 * @param a first
 * @returns the sum
 */
export function add(a: number, b: number): number { return a + b; }

export async function undocumented(): Promise<void> {
  const inner = \`}\${'{'}\`;
  if (inner) { /** not an export */ }
}

/** A documented constant. */
export const LIMIT = 5, OTHER = 6;

/** Shape. */
export interface Shape { /** field doc */ x: number }

export type Alias = string | { y: \`\${number}px\` };

/** Default thing. */
export default function () { return 1; }

/** Local helper documented at its declaration. */
function helper() {}
const plain = 1;
export { helper, plain as renamed };
export { reexported } from './elsewhere';
export * from './star';

export class Widget<T> {
  /** method */ run(): void {}
}
`;

describe('TS-aware comment extractor', () => {
  it('tokenizes comments, strings, nested templates and regexes without being fooled', () => {
    const toks = tokenize(TRICKY);
    const idents = toks.filter((t) => t.type === 'ident').map((t) => t.value);
    for (const fake of ['fakeLineComment', 'fakeBlock', 'fakeInString', 'Nope', 'fakeTpl', 'fakeRegex']) expect(idents, fake).not.toContain(fake);
    expect(toks.filter((t) => t.type === 'regex')).toHaveLength(1);
    expect(toks.filter((t) => t.type === 'doc').length).toBeGreaterThanOrEqual(6);
  });

  it('extracts exported symbols with their docstrings', () => {
    const api = extractApi(TRICKY);
    const byName = Object.fromEntries(api.map((s) => [s.name, s]));
    expect(Object.keys(byName).sort()).toEqual(['Alias', 'LIMIT', 'Shape', 'Widget', 'add', 'default', 'helper', 'renamed', 'undocumented'].sort());
    expect(byName.add!.documented).toBe(true);
    expect(byName.add!.summary).toBe('Adds two numbers.');
    expect(byName.add!.doc!.tags.map((t) => t.tag)).toEqual(['param', 'returns']);
    expect(byName.add!.signature).toBe('function add(a: number, b: number): number');
    expect(byName.undocumented!.documented).toBe(false);
    expect(byName.LIMIT!.documented).toBe(true);
    expect(byName.Shape!.kind).toBe('interface');
    expect(byName.Alias!.documented).toBe(false);
    expect(byName.default!.documented).toBe(true);
    expect(byName.helper!.documented).toBe(true);
    expect(byName.renamed!.documented).toBe(false);
    expect(byName.Widget!.kind).toBe('class');
    expect(byName.reexported).toBeUndefined();
    expect(parseDocComment('/** One line. */').summary).toBe('One line.');
  });

  it('finds tool definitions and their descriptions', () => {
    const src = `
      defineTool({ name: 'docs.render', family: 'docs', version: '1.0.0',
        description: 'Render a document ' + "in a style.", input: z.object({ name: z.string() }) });
      const notATool = { name: 'just.a.name', other: 1 };
      registry.register({ name: 'x.y', family: 'x', description: \`short\` });
      // defineTool({ name: 'commented.out', family: 'c', description: 'nope' })
    `;
    const tools = extractTools(src);
    expect(tools.map((t) => [t.name, t.description])).toEqual([['docs.render', 'Render a document in a style.'], ['x.y', 'short']]);
  });

  it('finds JSX controls and whether they carry a tooltip', () => {
    const src = `
      const a = x < button ? 1 : 2; // a comparison, not a tag
      const s = "<button>in a string</button>";
      export function C() {
        return (<div>
          <button type="button" title="Save the project" onClick={() => go('>')}>Save</button>
          <button onClick={() => { const t = { title: 1 }; }}>No tip</button>
          <input type="hidden" value="x" />
          <input aria-label="Name" />
          <IconButton label="Undo" onClick={undo} />
          <Select value={v} options={o} onChange={f} />
          {/* <button>commented</button> */}
        </div>);
      }
    `;
    const c = extractControls(src);
    expect(c.map((x) => [x.tag, x.hasTooltip])).toEqual([['button', true], ['button', false], ['input', true], ['IconButton', true], ['Select', false]]);
  });
});

describe('export path validation', () => {
  it('normalises and rejects traversal', () => {
    expect(normalizePath('C:\\ws\\a\\..\\b\\.\\c.pdf')).toBe('C:/ws/b/c.pdf');
    expect(normalizePath('/a/../../etc')).toBeNull();
    expect(isInsideRoot('C:\\WS\\Proj\\reports\\x.pdf', 'c:\\ws')).toBe(true);
    expect(isInsideRoot('C:\\ws2\\x.pdf', 'C:\\ws')).toBe(false);
    expect(isInsideRoot('/home/u/ws/../other/x.pdf', '/home/u/ws')).toBe(false);
  });
  it('allows only absolute paths with the right extension inside an approved root', () => {
    const roots = ['C:\\Users\\me\\Documents\\FM1box', 'D:\\proj'];
    expect(validateExportPath('C:\\Users\\me\\Documents\\FM1box\\docs-exports\\manual.pdf', roots, 'pdf')).toEqual({ ok: true, path: 'C:\\Users\\me\\Documents\\FM1box\\docs-exports\\manual.pdf' });
    expect(validateExportPath('D:\\proj\\reports\\docs\\a.pdf', roots, 'pdf').ok).toBe(true);
    for (const bad of ['relative\\a.pdf', 'C:\\Windows\\a.pdf', 'D:\\proj\\..\\evil\\a.pdf', 'D:\\proj\\a.exe', 'D:\\proj\\a.pdf\\..\\..\\x.pdf', 'D:\\proj\\a<b>.pdf', '\\\\server\\share\\a.pdf']) {
      expect(validateExportPath(bad, roots, 'pdf').ok, bad).toBe(false);
    }
    expect(validateExportPath('/home/u/ws/x.html', ['/home/u/ws'], 'html')).toEqual({ ok: true, path: '/home/u/ws/x.html' });
  });
  it('makes safe file names', () => {
    expect(safeExportName('../../My Manual: v1?.pdf', 'pdf')).toBe('My-Manual-v1.pdf');
    expect(safeExportName('', 'md')).toBe('document.md');
  });
});

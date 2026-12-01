/**
 * Architecture rules for this package, checked on the real import graph:
 *   - index.ts (pure) never reaches node:, Electron, React or the DOM kit;
 *   - worklet.ts (what an AudioWorklet loads) additionally needs no zod and no project model at runtime;
 *   - only node.ts touches node: APIs, only ui.tsx touches React.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC = dirname(fileURLToPath(import.meta.url));

/** Runtime imports of a module (type-only imports and exports are erased by the compiler and do not count). */
function runtimeImports(file: string): string[] {
  const text = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const out: string[] = [];
  for (const m of text.matchAll(/^\s*(import|export)\s+(type\s+)?([^;=()]*?)\s+from\s+'([^']+)'/gm)) {
    if (m[2]) continue; // import type … / export type …
    const names = m[3]!.trim();
    // `import { type A, type B } from` has no runtime binding
    if (names.startsWith('{') && names.slice(1, -1).split(',').every((n) => n.trim() === '' || n.trim().startsWith('type '))) continue;
    out.push(m[4]!);
  }
  for (const m of text.matchAll(/^\s*import\s+'([^']+)'/gm)) out.push(m[1]!);
  return out;
}

function closure(entry: string): { files: string[]; external: Set<string> } {
  const seen = new Set<string>(), external = new Set<string>();
  const visit = (file: string): void => {
    if (seen.has(file)) return;
    seen.add(file);
    for (const spec of runtimeImports(file)) {
      if (!spec.startsWith('.')) { external.add(spec); continue; }
      const base = resolve(dirname(file), spec);
      const target = [`${base}.ts`, `${base}.tsx`, join(base, 'index.ts')].find(existsSync);
      if (!target) throw new Error(`${file}: cannot resolve ${spec}`);
      visit(target);
    }
  };
  visit(join(SRC, entry));
  return { files: [...seen].map((f) => f.slice(SRC.length + 1).replace(/\\/g, '/')).sort(), external };
}

describe('package boundaries', () => {
  it('index.ts is pure: no node:, Electron, React or renderer kit anywhere in its import graph', () => {
    const { files, external } = closure('index.ts');
    expect([...external].sort()).toEqual(['@fm1box/project-model', 'zod']);
    expect(files).not.toContain('node.ts');
    expect(files).not.toContain('ui.tsx');
    expect(files).toContain('generated/kernels.ts');
    for (const f of files) {
      const text = readFileSync(join(SRC, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
      expect(text, f).not.toMatch(/\b(document|window|navigator|localStorage)\./);
      expect(text, f).not.toMatch(/\bnew Function\b|\beval\(/); // strict CSP: no runtime code generation
    }
  });

  it('worklet.ts needs nothing but this package: no zod, no project model, no node:, no DOM', () => {
    const { files, external } = closure('worklet.ts');
    expect([...external]).toEqual([]);
    expect(files).toEqual(['generated/kernels.ts', 'instance.ts', 'interp.ts', 'kernels.ts', 'lang.ts', 'library.ts', 'processor.ts', 'runtime.ts', 'tables.ts', 'worklet.ts']);
  });

  it('node.ts and ui.tsx are the only entry points with platform dependencies', () => {
    const node = closure('node.ts').external, ui = closure('ui.tsx').external;
    expect([...node].filter((s) => s.startsWith('node:')).sort()).toEqual(['node:crypto', 'node:fs', 'node:path']);
    expect([...node].some((s) => s.includes('react') || s.includes('/ui'))).toBe(false);
    expect([...ui].sort()).toEqual(['@fm1box/editor/ui', '@fm1box/project-model', '@xyflow/react', '@xyflow/react/dist/style.css', 'lucide-react', 'react', 'zod']);
    expect([...ui].some((s) => s.startsWith('node:') || s.endsWith('/node'))).toBe(false); // the renderer never imports a /node entry
  });
});

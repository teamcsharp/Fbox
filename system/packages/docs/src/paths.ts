/**
 * Export path validation (pure; works on Windows and POSIX path strings without node:path), shared by the
 * docs tools and the main-process PDF exporter. An export may only be written inside an approved root
 * (the workspace or the open project) unless the operator picked the file in a save dialog.
 */

/** Normalise separators, collapse `.` / `..` segments; returns null when `..` escapes the root of the path. */
export function normalizePath(p: string): string | null {
  if (typeof p !== 'string' || !p || p.includes('\0')) return null;
  const win = /^[a-zA-Z]:[\\/]/.test(p) || p.startsWith('\\\\');
  const s = p.replace(/\\/g, '/');
  const prefix = win ? (s.startsWith('//') ? '//' : s.slice(0, 3)) : s.startsWith('/') ? '/' : '';
  const rest = s.slice(prefix.length).split('/');
  const out: string[] = [];
  for (const seg of rest) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') { if (!out.length) return null; out.pop(); continue; }
    out.push(seg);
  }
  return prefix + out.join('/');
}

/** True for an absolute Windows (`C:\…`, `\\server\…`) or POSIX (`/…`) path. */
export function isAbsolutePath(p: string): boolean {
  return /^[a-zA-Z]:[\\/]/.test(p) || p.startsWith('\\\\') || p.startsWith('/');
}

/** True when `child` is `root` itself or inside it (case-insensitive for Windows drive paths). */
export function isInsideRoot(child: string, root: string): boolean {
  const c = normalizePath(child);
  const r = normalizePath(root);
  if (!c || !r) return false;
  const win = /^[a-zA-Z]:\//.test(r) || r.startsWith('//');
  const cc = win ? c.toLowerCase() : c;
  const rr = (win ? r.toLowerCase() : r).replace(/\/$/, '');
  return cc === rr || cc.startsWith(`${rr}/`);
}

/** Safe file name for an export: letters, digits, dot, dash, underscore and space only. */
export function safeExportName(name: string, ext: 'html' | 'md' | 'pdf'): string {
  const base = name.replace(/\.(html?|md|pdf)$/i, '').normalize('NFKD').replace(/[^\w .-]+/g, '-').replace(/\s+/g, '-').replace(/-+/g, '-').replace(/^[-.]+|[-.]+$/g, '').slice(0, 80) || 'document';
  return `${base}.${ext}`;
}

/**
 * Validate a requested export path: absolute, with the expected extension, no traversal, inside one of
 * the approved roots. Returns the normalised path or an error message.
 */
export function validateExportPath(path: string, roots: readonly string[], ext: 'html' | 'md' | 'pdf'): { ok: true; path: string } | { ok: false; error: string } {
  if (!isAbsolutePath(path)) return { ok: false, error: 'The export path must be absolute.' };
  const norm = normalizePath(path);
  if (!norm) return { ok: false, error: 'The export path is not valid (it escapes its root).' };
  if (!norm.toLowerCase().endsWith(`.${ext}`)) return { ok: false, error: `The export path must end in .${ext}.` };
  const file = norm.split('/').pop() ?? '';
  if (!/^[\w .()-]{1,120}$/.test(file)) return { ok: false, error: 'The file name contains characters that are not allowed.' };
  const allowed = roots.filter((r) => r && isAbsolutePath(r));
  if (!allowed.some((r) => isInsideRoot(norm, r))) return { ok: false, error: 'Exports can only be written inside the workspace or the open project (or to a file you pick in the save dialog).' };
  return { ok: true, path: /^[a-zA-Z]:\//.test(norm) || norm.startsWith('//') ? norm.replace(/\//g, '\\') : norm };
}

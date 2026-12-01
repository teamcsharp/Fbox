/** Helpers for writing markdown safely from data (names typed by users must never become markup). */

/** Escape text so it renders literally inside markdown (and inside a table cell). */
export function mdEsc(text: unknown): string {
  return String(text ?? '').replace(/[\r\n]+/g, ' ').replace(/([\\`*_[\]<>|#!])/g, '\\$1').trim();
}

/** Inline code span that survives backticks in the content. */
export function mdCode(text: unknown): string {
  const s = String(text ?? '').replace(/[\r\n]+/g, ' ').replace(/\|/g, '¦');
  const fence = s.includes('`') ? '``' : '`';
  return `${fence}${fence === '``' ? ' ' : ''}${s}${fence === '``' ? ' ' : ''}${fence}`;
}

/** A GFM table. Cells are already-formatted markdown (escape data with mdEsc first). */
export function mdTable(head: readonly string[], rows: readonly (readonly string[])[]): string {
  if (!rows.length) return '';
  const line = (cells: readonly string[]) => `| ${head.map((_, i) => (cells[i] ?? '').replace(/\n/g, ' ') || ' ').join(' | ')} |`;
  return [line(head), `| ${head.map(() => '---').join(' | ')} |`, ...rows.map(line)].join('\n');
}

/** Front-matter block from defined values only. */
export function frontMatter(fields: Record<string, string | number | undefined | null>): string {
  const lines = Object.entries(fields).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => `${k}: ${String(v).replace(/[\r\n]+/g, ' ')}`);
  return lines.length ? `---\n${lines.join('\n')}\n---\n\n` : '';
}

/** "YYYY.MM.DD" from an ISO timestamp (UTC date; deterministic), or '' when unparseable. */
export function dotDate(iso: string | undefined | null): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? '');
  return m ? `${m[1]}.${m[2]}.${m[3]}` : '';
}

/** Join markdown parts with blank lines, dropping empty ones. */
export function mdJoin(parts: readonly (string | null | undefined | false)[]): string {
  return parts.filter((p): p is string => typeof p === 'string' && p.trim() !== '').join('\n\n') + '\n';
}

/** Lower-case kebab slug for file names. */
export function fileSlug(text: string): string {
  return text.toLowerCase().normalize('NFKD').replace(/[^\w]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'item';
}

/**
 * Changelog model (pure). The changelog is ONE markdown file (docs/changelog.md); every visual style is a
 * renderer over the structure parsed here, so new presentation styles never need a new data format.
 *
 * Markdown conventions:
 *
 *   # Title                              optional title, followed by optional intro paragraph(s)
 *
 *   ## 0.2.0 — 2026.12.14                release heading: version, a dash, the date (YYYY.MM.DD or YYYY-MM-DD)
 *   [click to download](https://…)       optional: a line that is only a link = the release download
 *   > short note                         optional: blockquote = release note
 *
 *   - hub: firmware browser              top-level bullets = changes ("area: text" keeps its area prefix)
 *     wrapped continuation line
 *   ### Fixes                            optional sub-heading groups the bullets that follow
 *   - fix: …
 *
 * Inline markup inside bullets and notes: `code`, **bold**, *emphasis*, [text](url).
 */

/** One run of inline markup. `link` tokens only ever carry https: or fm1box: URLs (others are demoted to text). */
export type InlineToken =
  | { type: 'text'; text: string }
  | { type: 'code'; text: string }
  | { type: 'strong'; text: string }
  | { type: 'em'; text: string }
  | { type: 'link'; text: string; url: string };

/** One change bullet of a release (continuation lines joined with a space). */
export interface ChangelogItem {
  /** Sub-heading the item sits under, if any. */
  section: string | null;
  /** Leading "area:" prefix, lower-cased, if the item has one (e.g. "hub", "emulator", "fix"). */
  area: string | null;
  /** Plain text of the item (markup removed). */
  text: string;
  /** The same text as inline tokens, for styled rendering. */
  inline: InlineToken[];
}

/** One `## <version> — <date>` block of the changelog. */
export interface ChangelogRelease {
  /** Heading text before the dash, e.g. "0.2.0" or "Unreleased". */
  version: string;
  /** Normalised to YYYY.MM.DD; null when the heading has no date (e.g. "Unreleased"). */
  date: string | null;
  /** The release's download link (a line consisting only of a safe https:/fm1box: link before the first bullet). */
  download: { label: string; url: string } | null;
  /** Blockquote lines of the release, joined. */
  note: InlineToken[] | null;
  items: ChangelogItem[];
  /** 1-based line of the heading in the source (for editors and error messages). */
  line: number;
}

/** Parsed changelog document (see {@link parseChangelog}); releases are in file order (newest first by convention). */
export interface Changelog {
  /** Text of the `#` heading, or '' when absent. */
  title: string;
  /** Non-empty lines before the first release, joined with spaces. */
  intro: string;
  releases: ChangelogRelease[];
  /** Lines the parser could not place (kept so nothing is silently dropped). */
  warnings: { line: number; message: string }[];
}

const SAFE_URL = /^(https:\/\/|fm1box:)[^\s<>"']+$/i;

/**
 * Tokenise inline markup (`code`, **bold**, *em*, [text](url)); no nesting. Adjacent text runs are merged
 * and empty tokens dropped. Links to anything other than https: / fm1box: become plain text (no
 * javascript:, file: or http: links can reach the renderer).
 */
export function parseInline(src: string): InlineToken[] {
  const out: InlineToken[] = [];
  const push = (t: InlineToken) => {
    const last = out[out.length - 1];
    if (t.type === 'text' && last?.type === 'text') last.text += t.text;
    else if (t.text !== '') out.push(t);
  };
  const re = /`([^`]+)`|\*\*([^*]+)\*\*|\*([^*\s][^*]*)\*|\[([^\]]+)\]\(([^)\s]+)\)/g;
  let pos = 0;
  for (let m = re.exec(src); m; m = re.exec(src)) {
    if (m.index > pos) push({ type: 'text', text: src.slice(pos, m.index) });
    if (m[1] !== undefined) push({ type: 'code', text: m[1] });
    else if (m[2] !== undefined) push({ type: 'strong', text: m[2] });
    else if (m[3] !== undefined) push({ type: 'em', text: m[3] });
    else if (m[4] !== undefined) {
      // Only https and in-app links are kept as links; anything else is shown as plain text.
      if (SAFE_URL.test(m[5]!)) push({ type: 'link', text: m[4]!, url: m[5]! });
      else push({ type: 'text', text: m[4]! });
    }
    pos = m.index + m[0].length;
  }
  if (pos < src.length) push({ type: 'text', text: src.slice(pos) });
  return out;
}

/** Plain text of inline tokens (markup and link URLs dropped). */
export const inlineText =(tokens: InlineToken[]): string => tokens.map((t) => t.text).join('');

function normaliseDate(raw: string): string | null {
  const m = /^(\d{4})[.\-/](\d{1,2})[.\-/](\d{1,2})$/.exec(raw.trim());
  if (!m) return null;
  return `${m[1]}.${m[2]!.padStart(2, '0')}.${m[3]!.padStart(2, '0')}`;
}

/**
 * Parse changelog markdown (conventions in the module overview). Never throws: malformed dates, unsafe
 * download links and lines that fit nowhere are reported in `warnings` with their 1-based line number.
 * Accepts CRLF / LF line endings.
 */
export function parseChangelog(markdown: string): Changelog {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const log: Changelog = { title: '', intro: '', releases: [], warnings: [] };
  let release: ChangelogRelease | null = null;
  let section: string | null = null;
  let item: { raw: string } | null = null;
  const intro: string[] = [];

  const flushItem = () => {
    if (!item || !release) { item = null; return; }
    const inline = parseInline(item.raw.trim());
    const text = inlineText(inline);
    const area = /^([a-z][a-z0-9 /+-]{0,24}):\s/i.exec(text);
    release.items.push({ section, area: area ? area[1]!.toLowerCase() : null, text, inline });
    item = null;
  };

  lines.forEach((line, idx) => {
    const n = idx + 1;
    const h1 = /^#\s+(.+)$/.exec(line);
    const h2 = /^##\s+(.+)$/.exec(line);
    const h3 = /^###\s+(.+)$/.exec(line);
    if (h1 && !release) { log.title = h1[1]!.trim(); return; }
    if (h2) {
      flushItem();
      const head = h2[1]!.trim();
      // "<version> — <date>", "<version> - <date>", "[<version>] - <date>", or just "<version>"
      const m = /^\[?([^\]\s]+(?:\s[^\]—–-]+?)?)\]?\s*(?:[—–-]\s*(.+))?$/.exec(head);
      const version = (m?.[1] ?? head).trim();
      const date = m?.[2] ? normaliseDate(m[2]) : null;
      if (m?.[2] && !date) log.warnings.push({ line: n, message: `release "${version}": date "${m[2]}" is not YYYY.MM.DD` });
      release = { version, date, download: null, note: null, items: [], line: n };
      log.releases.push(release);
      section = null;
      return;
    }
    if (!release) { if (line.trim()) intro.push(line.trim()); return; }
    if (h3) { flushItem(); section = h3[1]!.trim(); return; }
    const bullet = /^[-*+]\s+(.*)$/.exec(line);
    if (bullet) { flushItem(); item = { raw: bullet[1]! }; return; }
    if (item && /^\s{2,}\S/.test(line)) { item.raw += ` ${line.trim()}`; return; }
    if (line.trim() === '') { flushItem(); return; }
    flushItem();
    const onlyLink = /^\[([^\]]+)\]\(([^)\s]+)\)\s*$/.exec(line.trim());
    if (onlyLink && release.items.length === 0 && !release.download) {
      if (SAFE_URL.test(onlyLink[2]!)) release.download = { label: onlyLink[1]!, url: onlyLink[2]! };
      else log.warnings.push({ line: n, message: 'download link ignored: only https: and fm1box: links are allowed' });
      return;
    }
    const quote = /^>\s?(.*)$/.exec(line);
    if (quote) { release.note = [...(release.note ?? []), ...parseInline((release.note ? ' ' : '') + quote[1]!)]; return; }
    log.warnings.push({ line: n, message: `unrecognised line: ${line.trim().slice(0, 60)}` });
  });
  flushItem();
  log.intro = intro.join(' ');
  return log;
}

/** Add one change under the release for `version` (creating that release at the top when missing). Pure text → text. */
export function addChangelogEntry(markdown: string, entry: { version: string; date: string; text: string; section?: string }): string {
  const text = entry.text.replace(/\s+/g, ' ').trim();
  if (!text) throw new Error('changelog entry text is empty');
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const isRelease = (l: string) => /^##\s+/.test(l);
  const headIdx = lines.findIndex((l) => isRelease(l) && new RegExp(`^##\\s+\\[?${entry.version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\]?(\\s|$)`).test(l));
  if (headIdx < 0) {
    const first = lines.findIndex(isRelease);
    const block = [`## ${entry.version} — ${entry.date}`, '', ...(entry.section ? [`### ${entry.section}`] : []), `- ${text}`, ''];
    if (first < 0) return [...lines.join('\n').replace(/\n+$/, '').split('\n'), '', ...block].join('\n');
    lines.splice(first, 0, ...block);
    return lines.join('\n');
  }
  let end = lines.findIndex((l, i) => i > headIdx && isRelease(l));
  if (end < 0) end = lines.length;
  const existing = lines.slice(headIdx, end).some((l) => l.replace(/^[-*+]\s+/, '').trim() === text);
  if (existing) return markdown; // idempotent: the same change is never listed twice
  let insertAt = end;
  if (entry.section) {
    const sec = lines.findIndex((l, i) => i > headIdx && i < end && l.trim() === `### ${entry.section}`);
    if (sec < 0) {
      while (insertAt > headIdx + 1 && lines[insertAt - 1]!.trim() === '') insertAt--;
      lines.splice(insertAt, 0, '', `### ${entry.section}`, `- ${text}`);
      return lines.join('\n');
    }
    let secEnd = lines.findIndex((l, i) => i > sec && i < end && /^###\s+/.test(l));
    insertAt = secEnd < 0 ? end : secEnd;
  } else {
    // unsectioned entries go before the first sub-heading of the release
    const firstSec = lines.findIndex((l, i) => i > headIdx && i < end && /^###\s+/.test(l));
    if (firstSec >= 0) insertAt = firstSec;
  }
  while (insertAt > headIdx + 1 && lines[insertAt - 1]!.trim() === '') insertAt--;
  lines.splice(insertAt, 0, `- ${text}`);
  return lines.join('\n');
}

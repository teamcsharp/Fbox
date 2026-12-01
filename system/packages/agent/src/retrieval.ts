/**
 * Offline retrieval: a small BM25 index (MiniSearch) over chunked local docs / source, with incremental
 * invalidation by content hash, optional embedding rerank and a JSON snapshot for persistence.
 * Pure: file reading and writing live in node.ts.
 */
import MiniSearch, { type Options as MiniSearchOptions } from 'minisearch';

/** One indexed, line-ranged piece of a document. */
export interface DocChunk {
  /** Index-unique id (never reused within one index). */
  id: number;
  path: string;
  /** Collection the document belongs to (e.g. "docs", "source"); default "docs". */
  scope: string;
  /** 1-based, inclusive. */
  startLine: number;
  endLine: number;
  /** Heading trail ("A > B") for markdown, else the file name. */
  title: string;
  text: string;
}

/** A search result: the chunk's location and text plus its score (rounded to 0.001). */
export interface SearchHit {
  path: string;
  scope: string;
  startLine: number;
  endLine: number;
  title: string;
  text: string;
  /** BM25 score for `search`; 0.4 × normalised BM25 + 0.6 × cosine similarity for `searchReranked`. */
  score: number;
}

/** Options of DocIndex searches. */
export interface SearchOptions {
  /** Number of hits (default 8, clamped to 1..50). */
  k?: number;
  /** A scope name, or a path prefix; several are OR-ed. */
  scope?: string | string[];
}

/** Serialisable state of a DocIndex (written to disk by the node service, read back with `DocIndex.restore`). */
export interface IndexSnapshot {
  version: 1;
  nextId: number;
  /** Indexed documents with their content hash and chunk ids. */
  docs: Array<{ path: string; hash: string; scope: string; chunkIds: number[] }>;
  chunks: DocChunk[];
  /** MiniSearch JSON state. */
  mini: unknown;
  /** Embedding model the cached vectors belong to. */
  vectorModel: string | null;
  /** Cached chunk vectors as [chunkId, vector] pairs (components rounded to 1e-4). */
  vectors: Array<[number, number[]]>;
}

/** Fast non-cryptographic 64-bit content hash (two FNV-1a style lanes), hex. Used only for change detection. */
export function hashText(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0') + text.length.toString(16);
}

const MARKDOWN_RE = /\.(md|mdx|markdown|rst|txt)$/i;

/** Split a document into line-ranged chunks: at markdown headings, otherwise at blank lines near the size target. */
export function chunkText(path: string, text: string, opts: { targetChars?: number; maxLines?: number } = {}): Array<Omit<DocChunk, 'id' | 'path' | 'scope'>> {
  const target = opts.targetChars ?? 1000;
  const maxLines = opts.maxLines ?? 60;
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const markdown = MARKDOWN_RE.test(path);
  const base = path.split(/[\\/]/).pop() ?? path;
  const out: Array<Omit<DocChunk, 'id' | 'path' | 'scope'>> = [];
  const headings: string[] = [];
  let start = 0;
  let size = 0;
  let title = base;
  const flush = (end: number) => {
    // end is exclusive
    let s = start;
    let e = end;
    while (s < e && !lines[s]!.trim()) s++;
    while (e > s && !lines[e - 1]!.trim()) e--;
    if (e > s) out.push({ startLine: s + 1, endLine: e, title, text: lines.slice(s, e).join('\n') });
    start = end;
    size = 0;
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const h = markdown ? /^(#{1,6})\s+(.*\S)\s*$/.exec(line) : null;
    if (h) {
      if (i > start) flush(i);
      const level = h[1]!.length;
      headings.length = level - 1;
      headings[level - 1] = h[2]!;
      title = headings.filter(Boolean).join(' > ') || base;
    }
    size += line.length + 1;
    const count = i - start + 1;
    const blank = !line.trim();
    if ((size >= target && blank) || size >= target * 1.6 || count >= maxLines) flush(i + 1);
  }
  flush(lines.length);
  return out;
}

/** Tokenizer for prose and code: identifiers are indexed whole and by their camelCase / snake_case parts. */
export function tokenize(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.split(/[^\p{L}\p{N}_]+/u)) {
    if (!raw) continue;
    const lower = raw.toLowerCase();
    out.push(lower);
    if (raw.length > 3 && (raw.includes('_') || /[a-z0-9][A-Z]/.test(raw))) {
      for (const part of raw.replace(/([a-z0-9])([A-Z])/g, '$1 $2').split(/[\s_]+/)) {
        const p = part.toLowerCase();
        if (p.length > 1 && p !== lower) out.push(p);
      }
    }
  }
  return out;
}

const MINI_OPTIONS: MiniSearchOptions<DocChunk> = {
  idField: 'id',
  fields: ['text', 'title', 'path'],
  storeFields: [],
  tokenize,
  processTerm: (term) => (term.length > 1 && term.length < 64 ? term : null),
  searchOptions: {
    boost: { title: 2, path: 1.5 },
    prefix: (term) => term.length > 3,
    combineWith: 'OR',
  },
};

function cosine(a: number[], b: number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) { dot += a[i]! * b[i]!; na += a[i]! * a[i]!; nb += b[i]! * b[i]!; }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

/**
 * Offline BM25 index over chunked documents (MiniSearch), keyed by path. Re-indexing is incremental by content
 * hash; embedding vectors are optional and computed lazily for rerank candidates. Sets `dirty` on any change.
 */
export class DocIndex {
  private mini: MiniSearch<DocChunk>;
  private docs = new Map<string, { path: string; hash: string; scope: string; chunkIds: number[] }>();
  private chunks = new Map<number, DocChunk>();
  private vectors = new Map<number, number[]>();
  private vectorModel: string | null = null;
  private nextId = 1;
  /** True when the index changed since the last snapshot. */
  dirty = false;

  constructor() {
    this.mini = new MiniSearch<DocChunk>(MINI_OPTIONS);
  }

  /** True when `path` is indexed with exactly this content hash (nothing to do). */
  isCurrent(path: string, hash: string): boolean {
    return this.docs.get(path)?.hash === hash;
  }

  /** Add or replace a document. Unchanged content (same hash) is a no-op. */
  upsert(doc: { path: string; text: string; scope?: string; hash?: string }): { changed: boolean; chunks: number } {
    const hash = doc.hash ?? hashText(doc.text);
    const scope = doc.scope ?? 'docs';
    const existing = this.docs.get(doc.path);
    if (existing && existing.hash === hash && existing.scope === scope) return { changed: false, chunks: existing.chunkIds.length };
    if (existing) this.remove(doc.path);
    const chunkIds: number[] = [];
    const added: DocChunk[] = [];
    for (const c of chunkText(doc.path, doc.text)) {
      const chunk: DocChunk = { id: this.nextId++, path: doc.path, scope, ...c };
      this.chunks.set(chunk.id, chunk);
      chunkIds.push(chunk.id);
      added.push(chunk);
    }
    this.mini.addAll(added);
    this.docs.set(doc.path, { path: doc.path, hash, scope, chunkIds });
    this.dirty = true;
    return { changed: true, chunks: chunkIds.length };
  }

  /** Drop a document with its chunks and cached vectors. Returns false when it was not indexed. */
  remove(path: string): boolean {
    const doc = this.docs.get(path);
    if (!doc) return false;
    for (const id of doc.chunkIds) {
      if (this.mini.has(id)) this.mini.discard(id);
      this.chunks.delete(id);
      this.vectors.delete(id);
    }
    this.docs.delete(path);
    this.dirty = true;
    return true;
  }

  /** Indexed document paths, optionally only those of one scope. */
  paths(scope?: string): string[] {
    return [...this.docs.values()].filter((d) => !scope || d.scope === scope).map((d) => d.path);
  }

  /** Counts of documents, chunks and cached vectors, and documents per scope. */
  stats(): { docs: number; chunks: number; vectors: number; scopes: Record<string, number> } {
    const scopes: Record<string, number> = {};
    for (const d of this.docs.values()) scopes[d.scope] = (scopes[d.scope] ?? 0) + 1;
    return { docs: this.docs.size, chunks: this.chunks.size, vectors: this.vectors.size, scopes };
  }

  private scopeFilter(scope: string | string[] | undefined): ((c: DocChunk) => boolean) | null {
    if (!scope || (Array.isArray(scope) && !scope.length)) return null;
    const list = (Array.isArray(scope) ? scope : [scope]).map((s) => s.replace(/\\/g, '/'));
    return (c) => {
      const p = c.path.replace(/\\/g, '/');
      return list.some((s) => c.scope === s || p.startsWith(s));
    };
  }

  /** BM25 search. Returns the best `k` chunks with source path and line range. */
  search(query: string, opts: SearchOptions = {}): SearchHit[] {
    const k = Math.max(1, Math.min(opts.k ?? 8, 50));
    if (!query.trim()) return [];
    const match = this.scopeFilter(opts.scope);
    const results = this.mini.search(query, match ? { filter: (r) => { const c = this.chunks.get(r.id as number); return !!c && match(c); } } : undefined);
    const hits: SearchHit[] = [];
    for (const r of results) {
      const c = this.chunks.get(r.id as number);
      if (!c) continue;
      hits.push({ path: c.path, scope: c.scope, startLine: c.startLine, endLine: c.endLine, title: c.title, text: c.text, score: Math.round(r.score * 1000) / 1000 });
      if (hits.length >= k) break;
    }
    return hits;
  }

  /**
   * BM25 candidates reranked by embedding similarity. Chunk vectors are computed lazily for candidates only
   * and cached (dropped when the embedding model changes or the chunk's document changes).
   */
  async searchReranked(query: string, opts: SearchOptions & { embed: (texts: string[]) => Promise<number[][]>; model: string; candidates?: number }): Promise<SearchHit[]> {
    const k = Math.max(1, Math.min(opts.k ?? 8, 50));
    if (this.vectorModel !== opts.model) { this.vectors.clear(); this.vectorModel = opts.model; this.dirty = true; }
    const match = this.scopeFilter(opts.scope);
    const raw = this.mini.search(query, match ? { filter: (r) => { const c = this.chunks.get(r.id as number); return !!c && match(c); } } : undefined)
      .slice(0, Math.max(k, opts.candidates ?? 24));
    if (!raw.length) return [];
    const missing = raw.map((r) => r.id as number).filter((id) => !this.vectors.has(id) && this.chunks.has(id));
    const vectors = await opts.embed([query, ...missing.map((id) => { const c = this.chunks.get(id)!; return `${c.title}\n${c.text}`.slice(0, 2000); })]);
    const qv = vectors[0]!;
    missing.forEach((id, i) => { this.vectors.set(id, vectors[i + 1]!.map((x) => Math.round(x * 1e4) / 1e4)); });
    if (missing.length) this.dirty = true;
    const top = raw[0]!.score || 1;
    const scored = raw.map((r) => {
      const c = this.chunks.get(r.id as number)!;
      const v = this.vectors.get(r.id as number);
      const sim = v ? cosine(qv, v) : 0;
      return { c, score: 0.4 * (r.score / top) + 0.6 * sim };
    }).filter((x) => x.c).sort((a, b) => b.score - a.score).slice(0, k);
    return scored.map(({ c, score }) => ({ path: c.path, scope: c.scope, startLine: c.startLine, endLine: c.endLine, title: c.title, text: c.text, score: Math.round(score * 1000) / 1000 }));
  }

  /** Serialise the index (clears `dirty`). */
  snapshot(): IndexSnapshot {
    this.dirty = false;
    return {
      version: 1,
      nextId: this.nextId,
      docs: [...this.docs.values()],
      chunks: [...this.chunks.values()],
      mini: this.mini.toJSON(),
      vectorModel: this.vectorModel,
      vectors: [...this.vectors.entries()],
    };
  }

  /** Rebuild an index from `snapshot()`. Throws on an unsupported snapshot version. */
  static restore(snapshot: IndexSnapshot): DocIndex {
    if (!snapshot || snapshot.version !== 1) throw new Error('Unsupported document index snapshot version');
    const index = new DocIndex();
    index.mini = MiniSearch.loadJS<DocChunk>(snapshot.mini as Parameters<typeof MiniSearch.loadJS>[0], MINI_OPTIONS);
    index.nextId = snapshot.nextId;
    for (const d of snapshot.docs) index.docs.set(d.path, d);
    for (const c of snapshot.chunks) index.chunks.set(c.id, c);
    index.vectorModel = snapshot.vectorModel;
    for (const [id, v] of snapshot.vectors) index.vectors.set(id, v);
    return index;
  }
}

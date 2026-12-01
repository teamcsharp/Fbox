/**
 * Catalogue search: a MiniSearch index over name / author / description / tags with structured filters.
 * Pure; built once per catalogue change and queried synchronously (target: < 100 ms on the hub catalogue).
 */
import MiniSearch from 'minisearch';
import type { Capability, FirmwareKind, FirmwareRecord, ImportStatus, SourceAvailability, SourceId } from './model';

export interface SearchFilters {
  source?: SourceId | SourceId[];
  kind?: FirmwareKind;
  /** Any of these style labels. */
  style?: string | string[];
  sourceAvailability?: SourceAvailability | SourceAvailability[];
  capability?: Capability | Capability[];
  /** Case-insensitive substring of the licence string; "none" matches records with no stated licence. */
  license?: string;
  downloaded?: boolean;
  importStatus?: ImportStatus | ImportStatus[];
  /** Compatibility: target device id. */
  device?: string;
  /**
   * Compatibility with the unit's flash chip: `new` hides packages marked `old` (which must never be installed on
   * a unit with the newer chip); `old` shows everything.
   */
  flashChip?: 'new' | 'old';
  /** Hide beta / pre-release entries. */
  stableOnly?: boolean;
  tag?: string;
}

export interface SearchQuery extends SearchFilters {
  query?: string;
  sort?: 'relevance' | 'name' | 'date' | 'installs' | 'stars';
  offset?: number;
  limit?: number;
}

export interface SearchResult {
  total: number;
  ids: string[];
  /** Counts over the filtered set (before paging), for filter chips. */
  facets: {
    source: Record<string, number>;
    style: Record<string, number>;
    sourceAvailability: Record<string, number>;
    license: Record<string, number>;
    importStatus: Record<string, number>;
  };
  tookMs: number;
}

const list = <T,>(v: T | T[] | undefined): T[] | null => (v === undefined ? null : Array.isArray(v) ? v : [v]);

export function matchesFilters(r: FirmwareRecord, f: SearchFilters): boolean {
  const sources = list(f.source);
  if (sources && !sources.includes(r.source)) return false;
  if (f.kind && r.kind !== f.kind) return false;
  const styles = list(f.style);
  if (styles && !styles.some((s) => r.style.includes(s))) return false;
  const av = list(f.sourceAvailability);
  if (av && !av.includes(r.sourceAvailability)) return false;
  const caps = list(f.capability);
  if (caps && !caps.includes(r.capability)) return false;
  if (f.license !== undefined) {
    const want = f.license.toLowerCase();
    if (want === 'none') { if (r.license) return false; }
    else if (!r.license || !r.license.toLowerCase().includes(want)) return false;
  }
  if (f.downloaded !== undefined) {
    const has = r.versions.some((v) => !!v.package || !!v.sourcePath);
    if (has !== f.downloaded) return false;
  }
  const st = list(f.importStatus);
  if (st && !st.includes(r.importStatus)) return false;
  if (f.device && !r.compatibility.devices.includes(f.device) && r.device !== f.device) return false;
  if (f.flashChip === 'new' && r.compatibility.flashChip === 'old') return false;
  if (f.stableOnly && r.versions[0]?.beta) return false;
  if (f.tag && !r.tags.includes(f.tag)) return false;
  return true;
}

interface IndexDoc {
  id: string;
  name: string;
  author: string;
  description: string;
  tags: string;
}

export class CatalogIndex {
  private mini: MiniSearch<IndexDoc>;
  private byId = new Map<string, FirmwareRecord>();
  private order: string[] = [];

  constructor(records: readonly FirmwareRecord[] = []) {
    this.mini = CatalogIndex.create();
    this.replaceAll(records);
  }

  private static create(): MiniSearch<IndexDoc> {
    return new MiniSearch<IndexDoc>({
      fields: ['name', 'author', 'description', 'tags'],
      storeFields: [],
      searchOptions: { boost: { name: 4, tags: 2, author: 1.5 }, prefix: true, fuzzy: (term) => (term.length > 4 ? 0.2 : false), combineWith: 'AND' },
    });
  }

  private static doc(r: FirmwareRecord): IndexDoc {
    return {
      id: r.id, name: r.name, author: r.author, description: r.description,
      tags: [...r.style, ...r.tags, ...r.basedOn, r.license ?? '', r.repo ?? '', r.id.split(':')[1] ?? ''].join(' '),
    };
  }

  get size(): number {
    return this.byId.size;
  }

  replaceAll(records: readonly FirmwareRecord[]): void {
    this.mini = CatalogIndex.create();
    this.byId.clear();
    this.order = [];
    const docs: IndexDoc[] = [];
    for (const r of records) {
      if (this.byId.has(r.id)) continue;
      this.byId.set(r.id, r);
      this.order.push(r.id);
      docs.push(CatalogIndex.doc(r));
    }
    this.mini.addAll(docs);
  }

  /** Insert or replace one record (after a download/import changed it). */
  upsert(r: FirmwareRecord): void {
    if (this.byId.has(r.id)) this.mini.discard(r.id);
    else this.order.push(r.id);
    this.byId.set(r.id, r);
    this.mini.add(CatalogIndex.doc(r));
  }

  remove(id: string): void {
    if (!this.byId.delete(id)) return;
    this.mini.discard(id);
    this.order = this.order.filter((x) => x !== id);
  }

  get(id: string): FirmwareRecord | undefined {
    return this.byId.get(id);
  }

  all(): FirmwareRecord[] {
    return this.order.map((id) => this.byId.get(id)!);
  }

  search(q: SearchQuery = {}): SearchResult {
    const t0 = now();
    const text = (q.query ?? '').trim();
    let hits: FirmwareRecord[];
    if (text) {
      hits = [];
      for (const h of this.mini.search(text)) {
        const r = this.byId.get(h.id as string);
        if (r && matchesFilters(r, q)) hits.push(r);
      }
    } else {
      hits = [];
      for (const id of this.order) {
        const r = this.byId.get(id)!;
        if (matchesFilters(r, q)) hits.push(r);
      }
    }
    const sort = q.sort ?? (text ? 'relevance' : 'name');
    if (sort === 'relevance' && text) {
      // An exact name match always leads (stable for the rest).
      const exact = text.toLowerCase();
      const first = hits.filter((r) => r.name.toLowerCase() === exact);
      if (first.length) hits = [...first, ...hits.filter((r) => r.name.toLowerCase() !== exact)];
    }
    if (sort === 'name') hits.sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));
    else if (sort === 'date') hits.sort((a, b) => (b.versions[0]?.date ?? '').localeCompare(a.versions[0]?.date ?? ''));
    else if (sort === 'installs') hits.sort((a, b) => (b.stats?.installs ?? -1) - (a.stats?.installs ?? -1));
    else if (sort === 'stars') hits.sort((a, b) => (b.stats?.stars ?? -1) - (a.stats?.stars ?? -1));

    const facets: SearchResult['facets'] = { source: {}, style: {}, sourceAvailability: {}, license: {}, importStatus: {} };
    const bump = (m: Record<string, number>, k: string): void => { m[k] = (m[k] ?? 0) + 1; };
    for (const r of hits) {
      bump(facets.source, r.source);
      for (const s of r.style) bump(facets.style, s);
      bump(facets.sourceAvailability, r.sourceAvailability);
      bump(facets.license, r.license ?? 'none');
      bump(facets.importStatus, r.importStatus);
    }
    const offset = Math.max(0, q.offset ?? 0);
    const limit = Math.max(1, Math.min(1000, q.limit ?? 60));
    return { total: hits.length, ids: hits.slice(offset, offset + limit).map((r) => r.id), facets, tookMs: Math.round((now() - t0) * 100) / 100 };
  }
}

function now(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

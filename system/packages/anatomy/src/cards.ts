/**
 * Knowledge cards: compact, self-contained retrieval chunks (≤ ~120 words) for small models, with a MiniSearch index.
 * A card states what an entity is, where it is, how well it is established and which id to drill into.
 */
import MiniSearch from 'minisearch';
import type { Confidence } from '@fm1box/project-model';
import { CAPABILITY_LABEL, ENTITY_KINDS, evidenceLabel } from './model.ts';
import type { AnalysisSummary, Entity, KnowledgeCard } from './model.ts';
import type { UiElement, UiStudy } from './uistudy.ts';

/** Maximum words of one knowledge card. */
export const CARD_WORD_LIMIT = 120;
const KIND_LABEL = new Map<string, string>(ENTITY_KINDS.map((k) => [k.id, k.label]));

/** Number of whitespace-separated words in `text`. */
export function wordCount(text: string): number {
  const m = text.match(/\S+/g);
  return m ? m.length : 0;
}

/** Cut `text` to at most `limit` words, ending with an ellipsis when cut. */
export function clampWords(text: string, limit: number): string {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length <= limit) return words.join(' ');
  return words.slice(0, Math.max(1, limit - 1)).join(' ') + ' …';
}

function card(summary: Pick<AnalysisSummary, 'key' | 'firmwareId' | 'name' | 'version'>, id: string, title: string, body: string, tail: string, confidence: Confidence, kind: string, entityId: string | null, where: string, lineRange: [number, number] | null): KnowledgeCard {
  const tailWords = wordCount(tail);
  const text = `${clampWords(body, Math.max(20, CARD_WORD_LIMIT - tailWords))} ${tail}`.trim();
  return { id: `${summary.key}#${id}`, title, text, source: `anatomy:${summary.key}${where ? ' ' + where : ''}`, lineRange, confidence, kind, entityId, firmwareId: summary.firmwareId, version: summary.version };
}

/** The knowledge card of one entity: what it is, where, how well established, and its id. */
export function entityCard(summary: Pick<AnalysisSummary, 'key' | 'firmwareId' | 'name' | 'version'>, e: Entity): KnowledgeCard {
  const first = e.evidence[0];
  const where = e.evidence.slice(0, 3).map(evidenceLabel).join('; ');
  const params = e.params?.length ? ` Parameters: ${e.params.slice(0, 8).map((p) => `${p.name} ${p.min}..${p.max}`).join(', ')}${e.params.length > 8 ? ', …' : ''}.` : '';
  const next = e.confidence === 'unknown' && e.nextStep ? ` Next step: ${e.nextStep}` : '';
  const obs = e.observed ? ` Seen at run time (trace ${e.observed.traceId}).` : '';
  const tail = `Where: ${where || 'no location'}. Confidence: ${e.confidence}. Firmware: ${summary.name} ${summary.version}. Id: ${e.id}.`;
  return card(summary, e.id, `${KIND_LABEL.get(e.kind) ?? e.kind}: ${e.name}`, `${e.summary}${params}${next}${obs}`, tail, e.confidence, e.kind, e.id, first ? evidenceLabel(first) : '', first && first.type === 'source' ? [first.line, first.endLine] : null);
}

/** Every knowledge card of an analysis: overview, capabilities, findings and one per entity. */
export function buildCards(summary: AnalysisSummary, entities: readonly Entity[]): KnowledgeCard[] {
  const out: KnowledgeCard[] = [];
  const fw = `Firmware: ${summary.name} ${summary.version}.`;
  const caps = summary.capabilities.map((c) => `${CAPABILITY_LABEL[c.id]}: ${c.status}`).join('; ');
  out.push(card(summary, 'overview', `Overview: ${summary.name} ${summary.version}`,
    `${summary.name} ${summary.version} (${summary.firmwareId}). API world: ${summary.world}. Licence: ${summary.license ?? 'not stated'}. ${summary.hasSource ? `Source tree: ${summary.source!.sourceFiles} C-family files, ${summary.source!.functions} functions.` : 'No source tree analysed.'} ${summary.binary ? `Binary: ${summary.binary.appBytes} byte application image, ${summary.binary.functions} functions found, control flow reaches ${summary.binary.reachedPct} %.` : 'No binary analysed.'} Capabilities — ${caps}. ${summary.entities.total} entities.`,
    `Confidence: measured. ${fw} Id: overview.`, 'measured', 'overview', null, '', null));
  for (const c of summary.capabilities) {
    out.push(card(summary, `capability-${c.id}`, `Capability: ${CAPABILITY_LABEL[c.id]} — ${c.status}`,
      `${CAPABILITY_LABEL[c.id]} is ${c.status} for ${summary.name} ${summary.version}. Evidence: ${c.evidence.join('; ') || 'none'}. ${c.missing.length ? `Missing: ${c.missing.join('; ')}.` : ''}`,
      `Confidence: ${c.confidence}. ${fw} Id: capability-${c.id}.`, c.confidence, 'capability', null, '', null));
  }
  for (const f of summary.findings) {
    out.push(card(summary, `finding-${f.id}`, `${f.severity === 'blocker' ? 'Blocker' : f.severity === 'gap' ? 'Gap' : 'Note'}: ${f.message.slice(0, 70)}`,
      `${f.message}${f.nextStep ? ` Next step: ${f.nextStep}` : ''}`, `Area: ${f.area}. ${fw} Id: finding-${f.id}.`, f.severity === 'info' ? 'measured' : 'unknown', 'finding', null, '', null));
  }
  for (const e of entities) out.push(entityCard(summary, e));
  return out;
}

/**
 * One card per studied drawing routine / name table (widget study, OP-10): what it draws, where, and the id to copy
 * it with `anatomy.widgetToComponent`. At most `max` cards, largest screens first.
 */
export function uiCards(summary: Pick<AnalysisSummary, 'key' | 'firmwareId' | 'name' | 'version'>, study: UiStudy, max = 300): KnowledgeCard[] {
  const byScreen = new Map<string, UiElement[]>();
  for (const e of study.elements) (byScreen.get(e.screenId) ?? byScreen.set(e.screenId, []).get(e.screenId)!).push(e);
  const fw = `Firmware: ${summary.name} ${summary.version}.`;
  return [...study.screens].sort((a, b) => b.elements - a.elements).slice(0, max).map((s) => {
    const els = byScreen.get(s.id) ?? [];
    const kinds = new Map<string, number>();
    for (const e of els) kinds.set(e.kind, (kinds.get(e.kind) ?? 0) + 1);
    const texts = [...new Set(els.map((e) => e.text).filter((t): t is string => !!t))].slice(0, 8);
    const bound = [...new Set(els.flatMap((e) => e.bound.flatMap((b) => b.symbols)))].slice(0, 6);
    const where = s.routine.file ? `${s.routine.file}:${s.routine.line}-${s.routine.endLine}` : s.routine.address !== undefined ? `0x${s.routine.address.toString(16)}` : '';
    const body = `UI elements drawn by ${s.routine.name}${where ? ` (${where})` : ''}: ${s.elements} element(s) — ${[...kinds].map(([k, n]) => `${n} ${k}`).join(', ')}. ${texts.length ? `Text: ${texts.map((t) => `"${t}"`).join(', ')}. ` : ''}${s.withGeometry} with constant geometry, ${s.convertible} map to editable canvas widgets.${s.inputs.length ? ` Controls tested in the routine: ${s.inputs.slice(0, 6).join(', ')}.` : ''}${bound.length ? ` Bound to: ${bound.join(', ')}.` : ''}`;
    const conf: Confidence = study.elements.length && els[0]?.confidence === 'verified-source' ? 'verified-source' : 'inferred';
    return card(summary, `ui-${s.id}`, `Widgets: ${s.name}`, body, `Copy: anatomy.widgetToComponent screenId ${s.id}. Confidence: ${conf} (widget mapping inferred). ${fw}`, conf, 'widget', s.entityId, where, s.routine.line !== null && s.routine.endLine !== null ? [s.routine.line, s.routine.endLine] : null);
  });
}

// ---------------------------------------------------------------------------------------------
// Index
// ---------------------------------------------------------------------------------------------

interface IndexDoc { id: string; title: string; text: string; kind: string; confidence: string; symbols: string }

const INDEX_OPTIONS = {
  fields: ['title', 'text', 'symbols'],
  storeFields: ['kind', 'confidence'],
  searchOptions: { boost: { title: 3, symbols: 2 }, prefix: true, fuzzy: 0.15, combineWith: 'AND' as const },
  tokenize: (s: string): string[] => s.toLowerCase().split(/[^a-z0-9_]+/).flatMap((t) => (t.includes('_') ? [t, ...t.split('_')] : [t])).filter((t) => t.length > 1),
};

/** MiniSearch index over the knowledge cards of one analysis (prefix + fuzzy, AND then OR). */
export class CardIndex {
  private mini: MiniSearch<IndexDoc>;
  private byId = new Map<string, KnowledgeCard>();
  constructor(cards: readonly KnowledgeCard[], symbolsOf?: (c: KnowledgeCard) => string) {
    this.mini = new MiniSearch<IndexDoc>(INDEX_OPTIONS);
    const docs: IndexDoc[] = [];
    for (const c of cards) {
      this.byId.set(c.id, c);
      docs.push({ id: c.id, title: c.title, text: c.text, kind: c.kind, confidence: c.confidence, symbols: symbolsOf?.(c) ?? '' });
    }
    this.mini.addAll(docs);
  }
  get size(): number { return this.byId.size; }
  get(id: string): KnowledgeCard | undefined { return this.byId.get(id); }
  search(query: string, opts: { kind?: string; confidence?: string; limit?: number } = {}): Array<{ card: KnowledgeCard; score: number }> {
    const q = query.trim();
    if (!q) return [];
    const filter = (r: { kind?: string; confidence?: string }): boolean => (!opts.kind || r.kind === opts.kind) && (!opts.confidence || r.confidence === opts.confidence);
    let hits = this.mini.search(q, { filter: filter as never });
    if (!hits.length) hits = this.mini.search(q, { filter: filter as never, combineWith: 'OR' });
    return hits.slice(0, opts.limit ?? 10).map((h) => ({ card: this.byId.get(h.id as string)!, score: Math.round(h.score * 100) / 100 }));
  }
}

/** Plain records for the agent package's `docs.index`. */
export function toDocChunks(cards: readonly KnowledgeCard[]): Array<{ id: string; title: string; text: string; source: string; lineRange: [number, number] | null; confidence: Confidence }> {
  return cards.map((c) => ({ id: c.id, title: c.title, text: c.text, source: c.source, lineRange: c.lineRange, confidence: c.confidence }));
}

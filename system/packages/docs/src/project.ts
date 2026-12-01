/**
 * Firmware / project documentation generators (OP-13). Pure and deterministic: the same project, profile,
 * screenshots, budget and history always produce byte-identical markdown (no clocks, no randomness; dates
 * come from the project and its history). Output is ordinary markdown with front-matter, so every doc style
 * can present it and it can be exported or edited like any other document.
 */
import type { HardwareProfile, Project } from '@fm1box/project-model';
import { controlName, deriveHowTos, describeMapping, mappingGesture, navigationRows } from './howto';
import { dotDate, frontMatter, mdCode, mdEsc, mdJoin, mdTable } from './mdutil';
import type { DocKind } from './model';

/** Kinds of project document the generator can produce. */
export type ProjectDocKind = 'manual' | 'hotkeys' | 'pitch' | 'firmware-page' | 'howto' | 'changelog';
/** All project document kinds, in UI order. */
export const PROJECT_DOC_KINDS: readonly ProjectDocKind[] = ['manual', 'pitch', 'hotkeys', 'howto', 'firmware-page', 'changelog'];

/** One line of `.fm1box/history.jsonl`. */
export interface HistoryEntry { at: string; revision?: number; kind?: string; source?: string; label?: string; ops?: number }

/** Compact budget as returned by the `budget.report` tool (fields used here only). */
export interface BudgetSummaryLike {
  deployable?: boolean;
  state?: string;
  blockers?: unknown[];
  warnings?: unknown[];
  lines?: { category: string; used: number | null; limit: number | null; percent: number | null; source?: string; status?: string; stale?: boolean }[];
}

/** Everything the generators read. */
export interface ProjectDocInput {
  project: Project;
  profile: HardwareProfile | null;
  /** screenId → project-relative PNG path (from `screen.render`). */
  screenshots?: Record<string, string>;
  budget?: BudgetSummaryLike | null;
  history?: HistoryEntry[];
  appVersion?: string;
}

/** A generated document. */
export interface GeneratedDoc { kind: ProjectDocKind; docKind: DocKind; title: string; markdown: string }

const CATEGORY_TITLES: Record<string, string> = {
  appFlash: 'App flash', staticRam: 'Static RAM', dynamicRam: 'Heap', stack: 'Stack', audioBuffers: 'Audio buffers', graphics: 'Graphics RAM', storage: 'Storage', dspCpu: 'DSP CPU',
};

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const versionOf = (p: Project) => (typeof p.settings.version === 'string' && p.settings.version) || '0.1.0';
const orderedScreens = (p: Project) => p.screenOrder.map((id) => p.screens[id]).filter((s): s is NonNullable<typeof s> => !!s);
const allParams = (p: Project) => Object.values(p.graphs).flatMap((g) => g.params.map((param) => ({ graph: g, param })));

function fmtBytes(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return 'unknown';
  if (n >= 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MiB`;
  if (n >= 1024) return `${(n / 1024).toFixed(1)} KiB`;
  return `${Math.round(n)} B`;
}

/** First sentence of the description, or a factual default tagline. */
export function taglineOf(p: Project): string {
  const d = p.description.replace(/\s+/g, ' ').trim();
  if (d) {
    const m = /^(.{12,180}?[.!?])(\s|$)/.exec(d);
    return (m ? m[1]! : d.slice(0, 180)).trim();
  }
  const s = orderedScreens(p).length, i = Object.keys(p.instruments).length;
  return `A custom FM-1 firmware with ${plural(s, 'screen')} and ${plural(i, 'instrument')}.`;
}

/** A headline feature candidate for the pitch / firmware page. */
export interface HeadlineFeature { title: string; detail: string; score: number }

/**
 * Rank the project's headline features deterministically (score descending, then title) and keep 3–6.
 * Scores reward what a player notices first: playable instruments, screens, hands-on control, motion.
 */
export function headlineFeatures(p: Project, budget?: BudgetSummaryLike | null): HeadlineFeature[] {
  const c: HeadlineFeature[] = [];
  for (const inst of Object.values(p.instruments)) {
    const g = inst.graphId ? p.graphs[inst.graphId] : undefined;
    const params = g?.params.length ?? 0;
    const ccs = g?.params.filter((x) => x.cc !== undefined).length ?? 0;
    c.push({ title: `${inst.name} instrument`, detail: `${inst.category.charAt(0).toUpperCase()}${inst.category.slice(1)} voice${params ? ` with ${plural(params, 'parameter')}` : ''}${ccs ? `, ${ccs} on MIDI CC` : ''}${inst.presets.length ? ` and ${plural(inst.presets.length, 'preset')}` : ''}.`, score: 10 + params * 2 + inst.presets.length });
  }
  const screens = orderedScreens(p);
  if (screens.length) {
    const widgets = screens.reduce((n, s) => n + s.widgets.length, 0);
    c.push({ title: screens.length === 1 ? `${screens[0]!.name} screen` : `${screens.length} custom screens`, detail: `${screens.slice(0, 4).map((s) => s.name).join(', ')}${screens.length > 4 ? ' …' : ''} — ${plural(widgets, 'widget')} drawn pixel-accurately on the 240×240 display.`, score: 5 + screens.length * 2 + widgets / 4 });
  }
  const edges = p.flow.edges.length;
  if (edges) c.push({ title: 'Hands-on navigation', detail: `${plural(edges, 'transition')} between screens, driven by the FM-1 buttons and encoders.`, score: 4 + edges * 2 });
  const ccs = allParams(p).filter((x) => x.param.cc !== undefined).length;
  if (ccs) c.push({ title: 'MIDI CC control', detail: `${plural(ccs, 'parameter')} respond to MIDI control change messages.`, score: 6 + ccs * 2 });
  const motions = Object.keys(p.motions).length;
  if (motions) c.push({ title: 'Animated transitions', detail: `${plural(motions, 'motion')} (slides, fades, wipes) between screens.`, score: 3 + motions * 2 });
  if (p.controlMap.length) c.push({ title: 'Mapped controls', detail: `${plural(p.controlMap.length, 'control mapping')} put sound and navigation under your fingers.`, score: 4 + p.controlMap.length * 1.5 });
  const flash = budget?.lines?.find((l) => l.category === 'appFlash');
  if (budget?.deployable && flash?.percent != null) c.push({ title: 'Fits the FM-1', detail: `Uses about ${flash.percent}% of application flash (${flash.source === 'measured' ? 'measured' : 'estimate'}).`, score: 3 });
  const fallbacks: HeadlineFeature[] = [
    { title: 'Plays on the FM-1 keys', detail: 'The 27-key keyboard plays the instrument directly.', score: 1 },
    { title: '240×240 colour display', detail: 'Every screen is designed for the FM-1 display.', score: 0.5 },
    { title: 'Built with FM1box', detail: 'Editable project with undo history, provenance and licences.', score: 0.25 },
  ];
  for (const f of fallbacks) if (c.length < 3) c.push(f);
  c.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title));
  return c.slice(0, Math.min(6, Math.max(3, c.length)));
}

function specsRows(p: Project, profile: HardwareProfile | null, budget?: BudgetSummaryLike | null): string[][] {
  const rows: string[][] = [];
  const d = profile?.display;
  rows.push(['Device', mdEsc(profile?.name ?? p.hardwareProfileId)]);
  if (d) rows.push(['Display', d.width.value && d.height.value ? `${d.width.value}×${d.height.value}${d.colorFormat.value ? ` ${mdEsc(d.colorFormat.value)}` : ''}` : 'unknown']);
  if (profile) {
    const count = (t: string) => profile.controls.filter((c) => c.type === t).length;
    rows.push(['Controls', `${count('button')} buttons, ${count('key')} keys, ${count('encoder')} encoders, ${count('pot')} pot`]);
  }
  rows.push(['Screens', String(orderedScreens(p).length)]);
  rows.push(['Instruments', String(Object.keys(p.instruments).length)]);
  rows.push(['Parameters', String(allParams(p).length)]);
  rows.push(['MIDI CCs', String(allParams(p).filter((x) => x.param.cc !== undefined).length)]);
  rows.push(['Screen transitions', String(p.flow.edges.length)]);
  const flash = budget?.lines?.find((l) => l.category === 'appFlash');
  if (flash) rows.push(['App flash', `${fmtBytes(flash.used)} of ${fmtBytes(flash.limit)} (${flash.source ?? 'estimate'})`]);
  return rows;
}

function budgetSection(budget: BudgetSummaryLike | null | undefined): string {
  if (!budget?.lines?.length) return 'No budget report is available (the resource engine is not loaded or no project is open).';
  const rows = budget.lines.map((l) => [CATEGORY_TITLES[l.category] ?? mdEsc(l.category), l.category === 'dspCpu' && l.used !== null ? `${l.used}` : fmtBytes(l.used), l.category === 'dspCpu' && l.limit !== null ? `${l.limit}` : fmtBytes(l.limit), l.percent === null ? '—' : `${l.percent}%`, `${l.source ?? 'estimate'}${l.stale ? ' (stale)' : ''}`]);
  const verdict = budget.deployable ? 'The design currently fits the device budget.' : `The design does not fit the device budget yet${budget.blockers?.length ? ` (${budget.blockers.length} blocker${budget.blockers.length === 1 ? '' : 's'})` : ''}.`;
  return mdJoin([verdict, mdTable(['Resource', 'Used', 'Limit', 'Share', 'Source'], rows), 'Estimates are replaced by measured values after a build or an emulator run; estimates are not measurements.']).trim();
}

function screensSection(p: Project, profile: HardwareProfile | null, shots: Record<string, string>): string {
  const nav = navigationRows(p, profile);
  return orderedScreens(p).map((s) => {
    const types = new Map<string, number>();
    const walk = (ws: typeof s.widgets) => { for (const w of ws) { types.set(w.type, (types.get(w.type) ?? 0) + 1); if (w.children) walk(w.children); } };
    walk(s.widgets);
    const bound = s.widgets.flatMap((w) => Object.values(w.bindings).map((b) => `${mdEsc(w.name)} ← ${mdCode(`${b.source}:${b.ref}`)}`));
    const ins = nav.filter((r) => r.edge.to === s.id).map((r) => `from ${mdEsc(r.from)}: ${mdEsc(r.gesture)}${r.condition ? ` (when ${mdCode(r.condition)})` : ''}`);
    const outs = nav.filter((r) => r.edge.from === s.id).map((r) => `${mdEsc(r.gesture)} → ${mdEsc(r.to)}${r.condition ? ` (when ${mdCode(r.condition)})` : ''}`);
    return mdJoin([
      `### ${mdEsc(s.name)}`,
      shots[s.id] ? `![${mdEsc(s.name)} screen](${shots[s.id]})` : null,
      s.notes ? mdEsc(s.notes) : null,
      `A ${s.kind} with ${plural(s.widgets.length, 'widget')}${types.size ? ` (${[...types.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([t, n]) => `${n} ${t}`).join(', ')})` : ''}.`,
      bound.length ? `Live values: ${bound.slice(0, 8).join('; ')}${bound.length > 8 ? ' …' : ''}.` : null,
      ins.length ? `**Ways in:** ${ins.join('; ')}.` : null,
      outs.length ? `**Ways out:** ${outs.join('; ')}.` : null,
    ]).trim();
  }).join('\n\n') || 'The project has no screens yet.';
}

function instrumentsSection(p: Project): string {
  const list = Object.values(p.instruments).sort((a, b) => a.name.localeCompare(b.name));
  if (!list.length) return 'The project has no instruments yet.';
  return list.map((inst) => {
    const g = inst.graphId ? p.graphs[inst.graphId] : undefined;
    const rows = (g?.params ?? []).map((x) => [mdEsc(x.name), x.type === 'enum' && x.options?.length ? mdEsc(x.options.join(' / ')) : `${x.min} – ${x.max}`, String(x.default), mdEsc(x.unit ?? ''), x.cc === undefined ? '—' : `CC ${x.cc}`]);
    return mdJoin([
      `### ${mdEsc(inst.name)}`,
      `${mdEsc(inst.category.charAt(0).toUpperCase() + inst.category.slice(1))} instrument${inst.kind === 'source' ? ' imported from firmware source' : g ? ` built from the DSP graph “${mdEsc(g.name)}” (${plural(g.nodes.length, 'node')}, polyphony ${g.polyphony})` : ''}.${inst.presets.length ? ` Presets: ${inst.presets.map((pr) => mdEsc(pr.name)).join(', ')}.` : ''}`,
      rows.length ? mdTable(['Parameter', 'Range', 'Default', 'Unit', 'MIDI'], rows) : 'No exposed parameters.',
    ]).trim();
  }).join('\n\n');
}

function midiSection(p: Project, profile: HardwareProfile | null): string {
  const rows = allParams(p).filter((x) => x.param.cc !== undefined).sort((a, b) => a.param.cc! - b.param.cc! || a.param.name.localeCompare(b.param.name))
    .map((x) => [`CC ${x.param.cc}`, mdEsc(x.param.name), mdEsc(Object.values(p.instruments).find((i) => i.graphId === x.graph.id)?.name ?? x.graph.name), `${x.param.min} – ${x.param.max}`]);
  const keys = profile?.controls.filter((c) => c.type === 'key' && c.note !== undefined) ?? [];
  const keyLine = keys.length ? `The keyboard sends notes ${keys[0]!.label} to ${keys[keys.length - 1]!.label} (MIDI ${keys[0]!.note}–${keys[keys.length - 1]!.note}).` : null;
  return mdJoin([rows.length ? mdTable(['Control change', 'Parameter', 'Instrument', 'Range'], rows) : 'No parameter is assigned to a MIDI CC yet.', keyLine]).trim();
}

function controlsRows(p: Project, profile: HardwareProfile | null): string[][] {
  const rows: string[][] = [];
  for (const m of p.controlMap) {
    rows.push([mdEsc(`${m.modifier ? `${controlName(profile, m.modifier)} + ` : ''}${controlName(profile, m.controlId)}`), mdEsc(mappingGesture(m, profile)), m.scope === '*' ? 'Any page' : mdEsc(p.screens[m.scope]?.name ?? m.scope), mdEsc(describeMapping(m, p))]);
  }
  for (const r of navigationRows(p, profile)) {
    if (r.edge.trigger.type !== 'button' && r.edge.trigger.type !== 'encoder') continue;
    rows.push([mdEsc(`${r.edge.trigger.modifier ? `${controlName(profile, r.edge.trigger.modifier)} + ` : ''}${controlName(profile, r.edge.trigger.ref)}`), mdEsc(r.gesture), mdEsc(r.from), `open the ${mdEsc(r.to)} page${r.condition ? ` (when ${mdCode(r.condition)})` : ''}`]);
  }
  return rows;
}

function provenanceSection(p: Project): string {
  const fw = p.firmware.map((f) => [mdEsc(f.name), mdEsc(f.version ?? '—'), f.role, f.capability, mdEsc(f.provenance.license ?? 'unknown'), f.provenance.confidence]);
  const prov = p.provenance.map((x) => `- ${mdEsc(x.origin)}${x.revision ? ` @ ${mdCode(x.revision.slice(0, 12))}` : ''}${x.license ? ` — ${mdEsc(x.license)}` : ''} (confidence: ${x.confidence})`);
  const lic = p.licenses.map((l) => `- ${mdCode(l.spdx)} — ${mdEsc(l.scope)}`);
  return mdJoin([
    fw.length ? mdTable(['Firmware', 'Version', 'Role', 'Source', 'Licence', 'Confidence'], fw) : 'This firmware is not based on another firmware.',
    prov.length ? `Sources:\n\n${prov.join('\n')}` : null,
    lic.length ? `Licences:\n\n${lic.join('\n')}` : 'No licence has been recorded for this project yet; add one before you share the firmware.',
  ]).trim();
}

const AREA_OF: [RegExp, string][] = [
  [/widget|screen|layer|align|focus|component|group/i, 'screens'],
  [/transition|flow|motion|timeline|keyframe/i, 'motion'],
  [/instrument|preset/i, 'instruments'],
  [/graph|node|edge|param|dsp/i, 'dsp'],
  [/asset|image|sprite|font/i, 'assets'],
  [/control|mapping|midi/i, 'controls'],
];

/** Group history entries into sessions (a gap of more than 30 minutes starts a new session). */
export function historySessions(history: readonly HistoryEntry[]): { start: string; end: string; entries: HistoryEntry[] }[] {
  const sorted = history.filter((h) => typeof h.at === 'string' && !Number.isNaN(Date.parse(h.at))).slice().sort((a, b) => a.at.localeCompare(b.at) || (a.revision ?? 0) - (b.revision ?? 0));
  const sessions: { start: string; end: string; entries: HistoryEntry[] }[] = [];
  for (const h of sorted) {
    const cur = sessions[sessions.length - 1];
    if (cur && Date.parse(h.at) - Date.parse(cur.end) <= 30 * 60_000) { cur.entries.push(h); cur.end = h.at; }
    else sessions.push({ start: h.at, end: h.at, entries: [h] });
  }
  return sessions;
}

function changelogMarkdown(p: Project, history: readonly HistoryEntry[]): string {
  const sessions = historySessions(history);
  const parts = [`# ${p.name.replace(/[`*_[\]<>\\|#\r\n]/g, '')} changelog`, 'Changes recorded in the project history, grouped by editing session (newest first). Entries by the assistant are marked.'];
  sessions.slice().reverse().forEach((s, idx) => {
    const n = sessions.length - idx;
    const counts = new Map<string, { label: string; kind: string; agent: boolean; n: number }>();
    for (const e of s.entries) {
      const label = (e.label ?? 'Edit').replace(/\s+/g, ' ').trim() || 'Edit';
      const kind = e.kind === 'undo' || e.kind === 'redo' ? e.kind : 'apply';
      const key = `${kind}|${label}|${e.source === 'agent'}`;
      const cur = counts.get(key);
      if (cur) cur.n++; else counts.set(key, { label, kind, agent: e.source === 'agent', n: 1 });
    }
    const items = [...counts.values()].map((c) => {
      const area = c.kind !== 'apply' ? 'history' : AREA_OF.find(([re]) => re.test(c.label))?.[1] ?? 'project';
      // the changelog parser has no escapes: markup characters in labels are dropped instead
      return `- ${area}: ${c.kind === 'undo' ? 'undid ' : c.kind === 'redo' ? 'redid ' : ''}${c.label.replace(/[`*_[\]<>\\|#]/g, '')}${c.n > 1 ? ` (×${c.n})` : ''}${c.agent ? ' — by the assistant' : ''}`;
    });
    parts.push(`## Session ${n} — ${dotDate(s.start)}\n\n${items.join('\n')}`);
  });
  if (!sessions.length) parts.push(`## ${versionOf(p)} — ${dotDate(p.modifiedAt) || dotDate(p.createdAt)}\n\n- project: created “${p.name.replace(/[`*_[\]<>\\|#\r\n]/g, '')}” (no edit history recorded yet)`);
  return parts.join('\n\n') + '\n';
}

/** Generate one project document. */
export function generateProjectDoc(kind: ProjectDocKind, input: ProjectDocInput): GeneratedDoc {
  const { project: p, profile, budget } = input;
  const shots = input.screenshots ?? {};
  const name = mdEsc(p.name);
  const tagline = taglineOf(p);
  const date = dotDate(p.modifiedAt) || dotDate(p.createdAt);
  const version = versionOf(p);
  const howtos = deriveHowTos(p, profile);
  const startName = p.flow.initial ? p.screens[p.flow.initial]?.name : orderedScreens(p)[0]?.name;
  const features = headlineFeatures(p, budget);
  const fm = (k: DocKind, extra: Record<string, string> = {}) => frontMatter({ title: p.name, kind: k, version, date, tagline, generator: input.appVersion ? `FM1box ${input.appVersion}` : 'FM1box', ...extra });
  const howtoMd = howtos.length
    ? howtos.map((h) => `### ${mdEsc(h.title)}\n\n${h.steps.map((s, i) => `${i + 1}. ${mdEsc(s)}`).join('\n')}`).join('\n\n')
    : 'Add screens and transitions to the screen flow, and control mappings, to get how-to guides here.';

  switch (kind) {
    case 'manual': {
      const nav = navigationRows(p, profile).map((r) => [mdEsc(r.from), mdEsc(r.gesture), mdEsc(r.to), r.condition ? mdCode(r.condition) : '']);
      const controls = controlsRows(p, profile);
      return {
        kind, docKind: 'manual', title: `${p.name} — manual`,
        markdown: fm('manual') + mdJoin([
          `# ${name}`,
          mdEsc(tagline),
          '## Overview',
          p.description && p.description.trim() !== tagline ? mdEsc(p.description) : null,
          mdTable(['', ''], specsRows(p, profile, budget)),
          '## Getting started',
          [
            '1. Open the project in FM1box and check that the resource bar reports a deployable design.',
            '2. Build the firmware and flash it from the Deployment workspace (every flash asks for your approval; keep a backup of the device first).',
            `3. After the restart the device shows the ${mdEsc(startName ?? 'first')} page.`,
            ...howtos.filter((h) => h.kind !== 'unreachable').slice(0, 2).map((h, i) => `${i + 4}. ${mdEsc(h.text)}`),
          ].join('\n'),
          '## Screens',
          screensSection(p, profile, shots),
          '## Navigation map',
          nav.length ? mdTable(['From', 'Control', 'To', 'Condition'], nav) : 'The screen flow has no transitions yet.',
          '## How-to guides',
          howtoMd,
          '## Instruments and parameters',
          instrumentsSection(p),
          '## MIDI implementation',
          midiSection(p, profile),
          '## Controls reference',
          controls.length ? mdTable(['Control', 'Gesture', 'Where', 'Action'], controls) : 'No control is mapped yet.',
          '## Resource budget',
          budgetSection(budget),
          '## Provenance and licences',
          provenanceSection(p),
        ]),
      };
    }
    case 'hotkeys': {
      const scopes = new Map<string, string[][]>();
      const add = (scope: string, row: string[]) => { if (!scopes.has(scope)) scopes.set(scope, []); scopes.get(scope)!.push(row); };
      for (const m of p.controlMap) add(m.scope === '*' ? 'Any page' : p.screens[m.scope]?.name ?? m.scope, [mdEsc(`${m.modifier ? `${controlName(profile, m.modifier)} + ` : ''}${controlName(profile, m.controlId)}`), mdEsc(`${mappingGesture(m, profile)}: ${describeMapping(m, p)}`)]);
      for (const r of navigationRows(p, profile)) {
        const t = r.edge.trigger;
        const key = t.type === 'button' || t.type === 'encoder' ? `${t.modifier ? `${controlName(profile, t.modifier)} + ` : ''}${controlName(profile, t.ref)}` : t.type === 'midi' ? `MIDI ${t.ref}` : t.type === 'timer' ? 'Timer' : t.type === 'boot' ? 'Power on' : 'State';
        add(r.from, [mdEsc(key), mdEsc(`${r.gesture}: open ${r.to}${r.condition ? ` (when ${r.condition})` : ''}`)]);
      }
      const keys = profile?.controls.filter((c) => c.type === 'key') ?? [];
      const order = ['Any page', ...orderedScreens(p).map((s) => s.name), '(start)'];
      const sections = [...scopes.entries()].sort((a, b) => (order.indexOf(a[0]) + 1 || 999) - (order.indexOf(b[0]) + 1 || 999) || a[0].localeCompare(b[0]));
      return {
        kind, docKind: 'hotkeys', title: `${p.name} — controls`,
        markdown: fm('hotkeys') + mdJoin([
          `# ${name} — controls`,
          `Every hardware control of ${mdEsc(profile?.name ?? 'the device')} that this firmware uses, page by page.`,
          ...sections.flatMap(([scope, rows]) => [`## ${mdEsc(scope)}`, mdTable(['Control', 'Action'], rows)]),
          keys.length ? '## Keyboard' : null,
          keys.length ? mdTable(['Control', 'Action'], [[`${mdEsc(keys[0]!.label)} – ${mdEsc(keys[keys.length - 1]!.label)}`, `play notes (MIDI ${keys[0]!.note ?? '?'}–${keys[keys.length - 1]!.note ?? '?'})`]]) : null,
          sections.length ? null : 'No control is mapped and the screen flow has no button or encoder transitions yet.',
        ]),
      };
    }
    case 'pitch': {
      const gallery = orderedScreens(p).filter((s) => shots[s.id]).map((s) => `![${mdEsc(s.name)}](${shots[s.id]})`);
      const quick = [
        ...howtos.filter((h) => h.kind !== 'unreachable').slice(0, 3).map((h) => h.text),
        'Play the keys to hear the instrument.',
      ];
      return {
        kind, docKind: 'pitch', title: p.name,
        markdown: fm('pitch', { badges: `FM-1, ${plural(orderedScreens(p).length, 'screen')}, ${plural(Object.keys(p.instruments).length, 'instrument')}` }) + mdJoin([
          `# ${name}`,
          mdEsc(tagline),
          '## Highlights',
          features.map((f) => `- **${mdEsc(f.title)}** — ${mdEsc(f.detail)}`).join('\n'),
          gallery.length ? '## Screens' : null,
          gallery.length ? gallery.join('\n\n') : null,
          '## Specs',
          mdTable(['', ''], specsRows(p, profile, budget)),
          '## What you can do in 60 seconds',
          quick.map((q, i) => `${i + 1}. ${mdEsc(q)}`).join('\n'),
        ]),
      };
    }
    case 'firmware-page': {
      const controls = controlsRows(p, profile).slice(0, 12);
      const shot = orderedScreens(p).find((s) => shots[s.id]);
      return {
        kind, docKind: 'firmware-page', title: p.name,
        markdown: fm('firmware-page', { badges: `FM-1, Custom firmware, ${plural(orderedScreens(p).length, 'screen')}` }) + mdJoin([
          `# ${name}`,
          mdEsc(tagline),
          '## Features',
          shot ? `![${mdEsc(shot.name)}](${shots[shot.id]})` : null,
          features.map((f) => `- **${mdEsc(f.title)}** — ${mdEsc(f.detail)}`).join('\n'),
          '## Specs',
          mdTable(['', ''], specsRows(p, profile, budget)),
          '## Install',
          [
            '1. Back up the device first (Deployment workspace → device backup).',
            '2. Open the project in FM1box and build the firmware package.',
            '3. Flash it from the Deployment workspace; FM1box asks for your approval before writing to the device.',
            `4. The device restarts on the ${mdEsc(startName ?? 'first')} page.`,
          ].join('\n'),
          '## Controls',
          controls.length ? mdTable(['Control', 'Gesture', 'Where', 'Action'], controls) : 'No control is mapped yet.',
          '## Licences',
          provenanceSection(p),
        ]),
      };
    }
    case 'howto':
      return {
        kind, docKind: 'manual', title: `${p.name} — how-to guides`,
        markdown: fm('manual') + mdJoin([
          `# ${name} — how-to guides`,
          'Step-by-step tasks derived from the screen flow and the control map.',
          '## Navigating',
          howtos.filter((h) => h.kind !== 'control').map((h) => `### ${mdEsc(h.title)}\n\n${h.steps.map((s, i) => `${i + 1}. ${mdEsc(s)}`).join('\n')}`).join('\n\n') || 'The project has only one screen.',
          '## Playing and editing',
          howtos.filter((h) => h.kind === 'control').map((h) => `### ${mdEsc(h.title)}\n\n${h.steps.map((s, i) => `${i + 1}. ${mdEsc(s)}`).join('\n')}`).join('\n\n') || 'No control is mapped yet.',
        ]),
      };
    case 'changelog':
      return { kind, docKind: 'changelog', title: `${p.name} changelog`, markdown: changelogMarkdown(p, input.history ?? []) };
  }
}

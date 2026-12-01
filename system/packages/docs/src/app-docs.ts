/**
 * Application reference generators (OP-13), pure: from the tool registry manifest (`tools.list` /
 * `registry.list()`), the renderer's registered panels, dialogs and commands, and the extracted API
 * docstrings they write ordinary markdown that every doc style can present.
 */
import { frontMatter, mdCode, mdEsc, mdJoin, mdTable } from './mdutil';

/** What the generator needs to know about one tool (a subset of ToolManifest). */
export interface AppToolInfo { name: string; family: string; description: string; permissions: readonly string[]; readOnly?: boolean; inputSchema?: unknown }
/** Renderer registrations (only the renderer knows them; the agent path may omit them). */
export interface AppUiInfo {
  panels?: { id: string; title: string; location?: string; workspaces?: readonly string[] | '*' }[];
  dialogs?: { id: string; title: string }[];
  commands?: { id: string; title: string; group?: string; keys?: string | readonly string[] }[];
}

const FAMILY_TITLES: Record<string, string> = {
  app: 'Application', project: 'Projects', screen: 'Screens', flow: 'Screen flow', motion: 'Motion', instrument: 'Instruments', dsp: 'DSP graphs',
  budget: 'Resource budget', hub: 'Firmware hub', agent: 'Assistant', settings: 'Settings', setup: 'Setup', docs: 'Documentation', tools: 'Tool registry',
  hardware: 'Hardware', policy: 'Safety policy', renderer: 'Renderer services', twin: 'Emulator', bridge: 'Device bridge', sdk: 'Build', anatomy: 'Anatomy',
};

/** One row of an input table derived from a JSON schema property. */
export interface SchemaRow { name: string; type: string; required: boolean; default: string; description: string }

function typeOf(s: Record<string, unknown> | undefined): string {
  if (!s || typeof s !== 'object') return 'any';
  if (Array.isArray(s.enum)) return (s.enum as unknown[]).map((v) => JSON.stringify(v)).join(' | ').slice(0, 80);
  if ('const' in s) return JSON.stringify(s.const);
  const any = (s.anyOf ?? s.oneOf) as Record<string, unknown>[] | undefined;
  if (Array.isArray(any)) return [...new Set(any.map((x) => typeOf(x)))].join(' | ').slice(0, 80);
  const t = s.type;
  if (Array.isArray(t)) return t.join(' | ');
  if (t === 'array') return `${typeOf(s.items as Record<string, unknown>)}[]`;
  if (t === 'integer' || t === 'number') {
    const lo = s.minimum ?? s.exclusiveMinimum, hi = s.maximum ?? s.exclusiveMaximum;
    return `${t}${lo !== undefined || hi !== undefined ? ` (${lo ?? '…'}–${hi ?? '…'})` : ''}`;
  }
  if (t === 'string') return `string${s.maxLength !== undefined ? ` (≤ ${s.maxLength})` : ''}`;
  return typeof t === 'string' ? t : 'object';
}

/** Rows of an object JSON schema's properties (top level only). */
export function schemaRows(schema: unknown): SchemaRow[] {
  const s = schema as { properties?: Record<string, Record<string, unknown>>; required?: string[] } | null;
  if (!s || typeof s !== 'object' || !s.properties) return [];
  const req = new Set(s.required ?? []);
  return Object.entries(s.properties).map(([name, p]) => ({
    name, type: typeOf(p), required: req.has(name) && !('default' in (p ?? {})),
    default: p && 'default' in p ? JSON.stringify(p.default).slice(0, 40) : '',
    description: typeof p?.description === 'string' ? p.description : '',
  }));
}

/** Application tool reference: one section per family, one entry per tool with its input table. */
export function generateAppReference(input: { tools: readonly AppToolInfo[]; ui?: AppUiInfo; appVersion?: string }): string {
  const families = new Map<string, AppToolInfo[]>();
  for (const t of [...input.tools].sort((a, b) => a.name.localeCompare(b.name))) {
    if (!families.has(t.family)) families.set(t.family, []);
    families.get(t.family)!.push(t);
  }
  const sections: string[] = [];
  for (const [family, tools] of [...families.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    sections.push(`## ${mdEsc(FAMILY_TITLES[family] ?? family)} (${mdCode(`${family}.*`)})`);
    sections.push(`${tools.length} tool${tools.length === 1 ? '' : 's'} in the ${mdCode(family)} family.`);
    for (const t of tools) {
      const rows = schemaRows(t.inputSchema).map((r) => [mdCode(r.name), mdEsc(r.type), r.required ? 'yes' : '', r.default ? mdCode(r.default) : '', mdEsc(r.description)]);
      sections.push(mdJoin([
        `### ${mdEsc(t.name)}`,
        t.description ? mdEsc(t.description) : '_No description yet._',
        `Permissions: ${t.permissions.length ? t.permissions.map((p) => mdCode(p)).join(', ') : 'none'}${t.readOnly ? ' · read-only' : ''}.`,
        rows.length ? mdTable(['Input', 'Type', 'Required', 'Default', 'Description'], rows) : 'No inputs.',
      ]).trim());
    }
  }
  const ui = input.ui;
  if (ui?.panels?.length) {
    sections.push('## Panels and workspaces');
    sections.push(mdTable(['Panel', 'Id', 'Dock', 'Workspaces'], [...ui.panels].sort((a, b) => a.title.localeCompare(b.title)).map((p) => [mdEsc(p.title), mdCode(p.id), mdEsc(p.location ?? ''), p.workspaces === '*' ? 'all' : mdEsc((p.workspaces ?? []).join(', '))])));
  }
  if (ui?.dialogs?.length) {
    sections.push('## Dialogs');
    sections.push(mdTable(['Dialog', 'Id'], [...ui.dialogs].sort((a, b) => a.title.localeCompare(b.title)).map((d) => [mdEsc(d.title), mdCode(d.id)])));
  }
  if (ui?.commands?.length) {
    sections.push('## Commands');
    sections.push(mdTable(['Command', 'Group', 'Keys', 'Id'], ui.commands.map((c) => [mdEsc(c.title.replace(/…$/, '')), mdEsc(c.group ?? ''), (Array.isArray(c.keys) ? c.keys : c.keys ? [c.keys] : []).map((k) => mdCode(k)).join(' or '), mdCode(c.id)])));
  }
  return frontMatter({ title: 'FM1box application reference', kind: 'reference', version: input.appVersion }) + mdJoin([
    '# FM1box application reference',
    `Every operation in FM1box is a registered tool — the same tools the assistant uses. This reference is generated from the tool registry (${input.tools.length} tools)${ui ? ' and the registered panels, dialogs and commands' : ''}.`,
    ...sections,
  ]);
}

/** Keyboard shortcuts of the app, one section per command group (rendered best in the hotkeys style). */
export function generateAppHotkeys(input: { commands: AppUiInfo['commands']; appVersion?: string }): string {
  const groups = new Map<string, string[][]>();
  for (const c of input.commands ?? []) {
    const keys = Array.isArray(c.keys) ? c.keys : c.keys ? [c.keys] : [];
    if (!keys.length) continue;
    const g = c.group ?? 'Other';
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g)!.push([mdEsc(keys.join(', ').replace(/Mod\+/g, 'Ctrl+')), mdEsc(c.title.replace(/…$/, ''))]);
  }
  return frontMatter({ title: 'FM1box keyboard shortcuts', kind: 'hotkeys', version: input.appVersion }) + mdJoin([
    '# FM1box keyboard shortcuts',
    'Shortcuts do not fire while you type in a text field (except the command palette and save). On macOS, Ctrl is ⌘.',
    ...[...groups.entries()].flatMap(([g, rows]) => [`## ${mdEsc(g)}`, mdTable(['Keys', 'Action'], rows)]),
    groups.size ? null : 'No keyboard shortcuts are registered.',
  ]);
}

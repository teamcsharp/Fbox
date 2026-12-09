/**
 * @fm1box/canvas/node — main-process screen tools. Every manual editor operation is available here as a
 * structured, schema-validated tool with compact results (small models read them). Edits go through
 * host.apply(command, ctx) so they are attributed (user / agent) and undoable.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, isAbsolute } from 'node:path';
import { z } from 'zod';
import { Binding, cmd, newId, WidgetType, type Asset, type Command, type Op, type Project, type Screen, type Widget } from '@fm1box/project-model';
import { defineTool, fail, type HostServices, type ToolContext, type ToolDef, type ToolRegistry } from '@fm1box/tools';
import { hashPixels, hexToRgb565, parseHexColor } from './color';
import { checkBindingRef, compileTemplate, deviceRefs, estimateScreenCost, resolveArrays, resolveTemplate, screenGeometry, slotValues, type RenderEnv, type SourceValues } from './compile';
import type { RasterImage } from './displaylist';
import { canvasCmd, type WidgetPatch } from './edit';
import { ALIGN_MODES, assignFocusOrder, findWidget, flattenWidgets, intersectionArea, rectOf } from './geometry';
import { describeScreen, fromLayoutSpec, LayoutSpec, summarizeWidget, validateScreen } from './layout';
import { ASSET_OPTIONS_SETTING, assetConvertOptions, convertImage, decodePng, frameToPng, rasterBytes, rasterToWire, type ConvertOptions } from './png';
import { countNonBackground, renderBanded, renderToBuffer } from './raster';
import { bindableProps, createWidget, getWidgetDef, validateProps, WIDGET_TYPES } from './widgets';
import { mesh2dBudget, mesh2dFitSize, mesh2dPropsFromPayload, Mesh2dPayload, meshIssues, parseMesh2dItems, sampleInstrumentMesh } from './mesh2d';

const MAX_IMAGE_FILE_BYTES = 8 * 1024 * 1024;

function screenOf(project: Project, screenId: string): Screen {
  const s = project.screens[screenId];
  if (!s) {
    const known = project.screenOrder.map((id) => `${id} ("${project.screens[id]?.name}")`).slice(0, 12).join(', ');
    fail('not_found', `No screen with id "${screenId}".`, { hint: known ? `Existing screens: ${known}.` : 'The project has no screens yet; create one with screen.add.' });
  }
  return s;
}
function widgetOf(project: Project, screenId: string, widgetId: string): Widget {
  const f = findWidget(screenOf(project, screenId).widgets, widgetId);
  if (!f) fail('not_found', `No widget "${widgetId}" on screen "${screenId}".`, { hint: 'Call screen.get to list widget ids.' });
  return f.widget;
}
const slug = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'item';
const rectArr = (w: Pick<Widget, 'x' | 'y' | 'w' | 'h'>): [number, number, number, number] => [w.x, w.y, w.w, w.h];
const sha256 = (data: Uint8Array): string => createHash('sha256').update(data).digest('hex');

/** Decode and convert the project's image assets (all, or only `ids`). Failures are returned, not thrown. */
export function loadProjectAssets(host: HostServices, project: Project, ids?: Iterable<string>): { assets: Record<string, RasterImage>; errors: Record<string, string> } {
  const assets: Record<string, RasterImage> = {};
  const errors: Record<string, string> = {};
  const wanted = ids ? new Set(ids) : null;
  for (const asset of Object.values(project.assets)) {
    if (wanted && !wanted.has(asset.id)) continue;
    if (!['image', 'icon', 'sprite'].includes(asset.kind)) continue;
    try {
      const file = host.resolveInProject(asset.path);
      if (!existsSync(file)) { errors[asset.id] = `file "${asset.path}" does not exist`; continue; }
      assets[asset.id] = convertImage(decodePng(new Uint8Array(readFileSync(file))), assetConvertOptions(project, asset.id));
    } catch (e) { errors[asset.id] = e instanceof Error ? e.message : String(e); }
  }
  return { assets, errors };
}

/** Asset ids referenced by the widgets of a screen. */
function referencedAssets(screen: Screen): string[] {
  const ids = new Set<string>();
  for (const f of flattenWidgets(screen.widgets)) { const a = (f.widget.props ?? {}).assetId; if (typeof a === 'string' && a) ids.add(a); }
  return [...ids];
}

function placementWarnings(project: Project, screenId: string, w: Widget): string[] {
  const g = screenGeometry(project);
  const abs = findWidget(project.screens[screenId]!.widgets, w.id)?.abs ?? rectOf(w);
  const out: string[] = [];
  const visible = intersectionArea(abs, { x: 0, y: 0, w: g.width, h: g.height });
  if (visible === 0) out.push(`entirely outside the ${g.width}x${g.height} screen`);
  else if (visible < abs.w * abs.h) out.push(`partly outside the ${g.width}x${g.height} screen`);
  out.push(...validateProps(w.type, w.props ?? {}).map((i) => `prop ${i}`));
  return out;
}

const ValuesInput = z.partialRecord(z.enum(['param', 'audio', 'midi', 'device', 'storage', 'state', 'const']), z.record(z.string(), z.union([z.number(), z.array(z.number()).max(4096)]))).optional();
const AlignInput = z.enum(['left', 'hcenter', 'right', 'top', 'vcenter', 'bottom', 'distribute-h', 'distribute-v']);

export function createCanvasTools(host: HostServices): ToolDef[] {
  const apply = (command: Command, ctx: ToolContext): number => host.apply(command, ctx).revision;
  const READ = ['project.read'] as const, WRITE = ['project.read', 'project.write'] as const;

  return [
    defineTool({
      name: 'screen.list', family: 'screen', version: '1.0.0', readOnly: true, permissions: [...READ],
      description: 'List the screens of the open project (id, name, kind, widget count) and the display geometry from the hardware profile.',
      input: z.object({}),
      handler: () => {
        const p = host.requireProject();
        const g = screenGeometry(p);
        return {
          display: { width: g.width, height: g.height, colorFormat: g.colorFormat, bandRows: g.bandRows, touch: false },
          initial: p.flow.initial ?? null,
          screens: p.screenOrder.filter((id) => p.screens[id]).map((id) => {
            const s = p.screens[id]!;
            return { id, name: s.name, kind: s.kind, widgets: flattenWidgets(s.widgets).length, ...(s.instrumentId ? { instrumentId: s.instrumentId } : {}) };
          }),
        };
      },
    }),

    defineTool({
      name: 'screen.get', family: 'screen', version: '1.0.0', readOnly: true, permissions: [...READ],
      description: 'Compact summary of one screen: one line per widget (id, type, name, position, size, bindings, focus). Pass widgetId to get one widget\'s full props and bindings.',
      input: z.object({ screenId: z.string(), widgetId: z.string().optional() }),
      handler: (i) => {
        const p = host.requireProject();
        const s = screenOf(p, i.screenId);
        if (i.widgetId) {
          const w = widgetOf(p, i.screenId, i.widgetId);
          const def = getWidgetDef(w.type);
          return {
            widget: { id: w.id, type: w.type, name: w.name, rect: rectArr(w), visible: w.visible, locked: w.locked, focusIndex: w.focusIndex ?? null, componentId: w.componentId ?? null, props: w.props, bindings: w.bindings, children: w.children?.map((c) => c.id) },
            bindable: bindableProps(w.type).map((b) => `${b.key} (${b.kind})`),
            fields: def.fields.map((f) => `${f.key}:${f.type}${f.options ? `(${f.options.join('|')})` : ''}`),
          };
        }
        const flat = flattenWidgets(s.widgets);
        return {
          id: s.id, name: s.name, kind: s.kind, background: s.background, instrumentId: s.instrumentId ?? null,
          widgetCount: flat.length,
          widgets: flat.slice(0, 120).map((f) => '  '.repeat(f.depth) + summarizeWidget(f.widget, f.abs)),
          ...(flat.length > 120 ? { truncated: flat.length - 120 } : {}),
        };
      },
    }),

    defineTool({
      name: 'screen.add', family: 'screen', version: '1.0.0', permissions: [...WRITE],
      description: 'Create an empty screen (kind: screen, menu, dialog, mode or overlay).',
      input: z.object({ name: z.string().min(1).max(64), kind: z.enum(['screen', 'menu', 'dialog', 'mode', 'overlay']).default('screen'), background: z.string().default('#000000'), instrumentId: z.string().optional() }),
      summarize: (i) => `Add screen "${i.name}"`,
      handler: (i, ctx) => {
        const p = host.requireProject();
        if (!parseHexColor(i.background)) fail('invalid_input', `Background "${i.background}" is not a #RRGGBB colour.`);
        if (i.instrumentId && !p.instruments[i.instrumentId]) fail('not_found', `No instrument "${i.instrumentId}".`);
        const screen: Screen = { id: newId('scr'), name: i.name, kind: i.kind, background: i.background, widgets: [], ...(i.instrumentId ? { instrumentId: i.instrumentId } : {}) };
        apply(cmd.addScreen(p, screen), ctx);
        return { screenId: screen.id, name: screen.name };
      },
    }),

    defineTool({
      name: 'screen.remove', family: 'screen', version: '1.0.0', permissions: [...WRITE],
      description: 'Delete a screen and the flow transitions that touch it (undoable).',
      input: z.object({ screenId: z.string() }),
      summarize: (i) => `Delete screen ${i.screenId}`,
      handler: (i, ctx) => {
        const p = host.requireProject();
        const s = screenOf(p, i.screenId);
        const edges = p.flow.edges.filter((e) => e.from === i.screenId || e.to === i.screenId).length;
        apply(cmd.removeScreen(p, i.screenId), ctx);
        return { removed: i.screenId, name: s.name, widgetsRemoved: flattenWidgets(s.widgets).length, transitionsRemoved: edges };
      },
    }),

    defineTool({
      name: 'screen.rename', family: 'screen', version: '1.0.0', permissions: [...WRITE],
      description: 'Rename a screen; optionally change its kind, background colour or notes.',
      input: z.object({ screenId: z.string(), name: z.string().min(1).max(64).optional(), kind: z.enum(['screen', 'menu', 'dialog', 'mode', 'overlay']).optional(), background: z.string().optional(), notes: z.string().max(2000).optional() }),
      handler: (i, ctx) => {
        const p = host.requireProject();
        screenOf(p, i.screenId);
        if (i.background != null && !parseHexColor(i.background)) fail('invalid_input', `Background "${i.background}" is not a #RRGGBB colour.`);
        const { screenId, ...patch } = i;
        const clean = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
        if (Object.keys(clean).length === 0) fail('invalid_input', 'Nothing to change: give name, kind, background or notes.');
        apply(cmd.updateScreen(screenId, clean), ctx);
        return { screenId, changed: Object.keys(clean) };
      },
    }),

    defineTool({
      name: 'screen.duplicate', family: 'screen', version: '1.0.0', permissions: [...WRITE],
      description: 'Copy a screen with all its widgets (new ids).',
      input: z.object({ screenId: z.string(), name: z.string().min(1).max(64).optional() }),
      handler: (i, ctx) => {
        const p = host.requireProject();
        const s = screenOf(p, i.screenId);
        const id = newId('scr');
        apply(canvasCmd.duplicateScreen(p, i.screenId, id, i.name ?? `${s.name} copy`, newId), ctx);
        return { screenId: id, name: i.name ?? `${s.name} copy`, widgets: flattenWidgets(s.widgets).length };
      },
    }),

    defineTool({
      name: 'screen.addWidget', family: 'screen', version: '1.0.0', permissions: [...WRITE],
      description: `Add a widget to a screen at pixel position x,y (top-left origin). Types: ${WIDGET_TYPES.join(', ')}. Size and props default from the widget library; value widgets take props value/min/max. Use screen.bindWidget to connect data.`,
      input: z.object({
        screenId: z.string(), type: WidgetType, x: z.number(), y: z.number(), w: z.number().positive().optional(), h: z.number().positive().optional(),
        name: z.string().max(64).optional(), props: z.record(z.string(), z.unknown()).optional(), focusIndex: z.number().int().min(0).optional(),
        /** Layer index (0 = back); default: on top. */
        index: z.number().int().min(0).optional(),
      }),
      summarize: (i) => `Add ${i.type} to screen ${i.screenId}`,
      handler: (i, ctx) => {
        const p = host.requireProject();
        const s = screenOf(p, i.screenId);
        const issues = validateProps(i.type, i.props ?? {});
        if (issues.length) fail('invalid_props', `Invalid props for ${i.type}: ${issues.join('; ')}`, { hint: `Fields: ${getWidgetDef(i.type).fields.map((f) => `${f.key}:${f.type}`).join(', ')}`, retryable: true });
        const w = createWidget(i.type, { id: newId('w'), x: i.x, y: i.y, w: i.w, h: i.h, name: i.name, props: i.props, focusIndex: i.focusIndex });
        apply(cmd.addWidget(p, i.screenId, w, i.index != null ? Math.min(i.index, s.widgets.length) : undefined), ctx);
        const warnings = placementWarnings(host.requireProject(), i.screenId, w);
        return { widgetId: w.id, type: w.type, name: w.name, rect: rectArr(w), ...(warnings.length ? { warnings } : {}) };
      },
    }),

    defineTool({
      name: 'screen.addMesh2d', family: 'screen', version: '1.1.0', permissions: [...WRITE],
      description: 'Add 2D mesh widgets (mesh2d: filled faces + outline edges, vertex groups animated by bindable channels a1..a4) from an fbox/mesh2d payload or an fbox/mesh2d-set layout — what blender.readCopyBuffer returns and what the "Copy as fBox 2D mesh" operator of the Blender add-on puts on the clipboard — or the built-in drum/speaker sample when payload is omitted. Set items keep their screen placement; a single mesh without placement is centred (x/y/w/h override). Returns widget ids and budget figures. Bind a1..a4 with screen.bindWidget; give a mesh a focusIndex to make it a hardware-focusable control.',
      input: z.object({
        screenId: z.string(),
        /** fbox/mesh2d v1 or fbox/mesh2d-set v1 payload (object or JSON text). Omitted: the built-in sample. */
        payload: z.union([z.string(), z.record(z.string(), z.unknown())]).optional(),
        x: z.number().optional(), y: z.number().optional(), w: z.number().positive().optional(), h: z.number().positive().optional(),
        name: z.string().max(64).optional(),
      }),
      summarize: (i) => `Add 2D mesh to screen ${i.screenId}`,
      handler: (i, ctx) => {
        const p = host.requireProject();
        screenOf(p, i.screenId);
        const text = i.payload === undefined ? JSON.stringify(sampleInstrumentMesh()) : typeof i.payload === 'string' ? i.payload : JSON.stringify(i.payload);
        const items = parseMesh2dItems(text);
        if (!items) {
          let detail = 'not JSON';
          try { const r = Mesh2dPayload.safeParse(JSON.parse(text)); detail = r.success ? `inconsistent mesh: ${meshIssues(r.data).slice(0, 3).join('; ')}` : r.error.issues.slice(0, 3).map((x) => `${x.path.join('.')}: ${x.message}`).join('; '); } catch { /* keep "not JSON" */ }
          fail('invalid_input', `Not an fbox/mesh2d or fbox/mesh2d-set v1 payload (${detail}).`, { retryable: true });
        }
        const g = screenGeometry(p);
        const out: Array<{ widgetId: string; name: string; rect: number[]; budget: ReturnType<typeof mesh2dBudget> }> = [];
        for (const item of items!) {
          const fit = item.placement ? { w: Math.round(item.placement.w), h: Math.round(item.placement.h) } : mesh2dFitSize(item, Math.floor(g.width / 2), Math.floor(g.height / 2));
          const single = items!.length === 1;
          const ww = (single ? i.w : undefined) ?? fit.w, wh = (single ? i.h : undefined) ?? fit.h;
          const x = (single ? i.x : undefined) ?? (item.placement ? Math.round(item.placement.x) : Math.round((g.width - ww) / 2));
          const y = (single ? i.y : undefined) ?? (item.placement ? Math.round(item.placement.y) : Math.round((g.height - wh) / 2));
          const w = createWidget('mesh2d', { id: newId('w'), name: (single ? i.name : undefined) ?? item.name, x, y, w: ww, h: wh, props: mesh2dPropsFromPayload(item) });
          apply(cmd.addWidget(host.requireProject(), i.screenId, w), ctx);
          out.push({ widgetId: w.id, name: w.name, rect: rectArr(w), budget: mesh2dBudget(item, item.channels) });
        }
        return { widgetId: out[0]!.widgetId, widgets: out };
      },
    }),

    defineTool({
      name: 'screen.updateWidget', family: 'screen', version: '1.0.0', permissions: [...WRITE],
      description: 'Change a widget: position/size, name, visible, locked, focusIndex (null clears) and/or props (merged; null removes a prop).',
      input: z.object({
        screenId: z.string(), widgetId: z.string(), x: z.number().optional(), y: z.number().optional(), w: z.number().positive().optional(), h: z.number().positive().optional(),
        name: z.string().max(64).optional(), visible: z.boolean().optional(), locked: z.boolean().optional(), focusIndex: z.number().int().min(0).nullable().optional(),
        props: z.record(z.string(), z.unknown()).optional(),
      }),
      handler: (i, ctx) => {
        const p = host.requireProject();
        const w = widgetOf(p, i.screenId, i.widgetId);
        const { screenId, widgetId, ...rest } = i;
        const patch: WidgetPatch = { ...rest };
        for (const k of ['x', 'y', 'w', 'h'] as const) if (patch[k] != null) patch[k] = Math.round(patch[k]!);
        if (patch.props) {
          const merged = { ...w.props };
          for (const [k, v] of Object.entries(patch.props)) { if (v === null) delete merged[k]; else merged[k] = v; }
          const issues = validateProps(w.type, merged);
          if (issues.length) fail('invalid_props', `Invalid props for ${w.type}: ${issues.join('; ')}`, { hint: `Fields: ${getWidgetDef(w.type).fields.map((f) => `${f.key}:${f.type}`).join(', ')}`, retryable: true });
        }
        const command = canvasCmd.patchWidget(p, screenId, widgetId, patch);
        if (command.ops.length === 0) fail('invalid_input', 'Nothing to change: give at least one of x, y, w, h, name, visible, locked, focusIndex, props.');
        apply(command, ctx);
        const next = widgetOf(host.requireProject(), screenId, widgetId);
        const warnings = placementWarnings(host.requireProject(), screenId, next);
        return { widgetId, rect: rectArr(next), changed: command.ops.map((o) => String(o.path[o.path.length - 1])), ...(warnings.length ? { warnings } : {}) };
      },
    }),

    defineTool({
      name: 'screen.removeWidgets', family: 'screen', version: '1.0.0', permissions: [...WRITE],
      description: 'Delete widgets from a screen (undoable).',
      input: z.object({ screenId: z.string(), widgetIds: z.array(z.string()).min(1).max(200) }),
      handler: (i, ctx) => {
        const p = host.requireProject();
        const ids = [...new Set(i.widgetIds)];
        for (const id of ids) widgetOf(p, i.screenId, id);
        // a child of a widget that is also being removed goes with its parent
        const flat = flattenWidgets(screenOf(p, i.screenId).widgets);
        const parentOf = new Map(flat.map((f) => [f.widget.id, f.parentId]));
        const hasRemovedAncestor = (id: string): boolean => { for (let a = parentOf.get(id); a; a = parentOf.get(a)) if (ids.includes(a)) return true; return false; };
        const roots = ids.filter((id) => !hasRemovedAncestor(id));
        apply(cmd.removeWidgets(p, i.screenId, roots), ctx);
        return { removed: roots, remaining: flattenWidgets(host.requireProject().screens[i.screenId]!.widgets).length };
      },
    }),

    defineTool({
      name: 'screen.duplicateWidgets', family: 'screen', version: '1.0.0', permissions: [...WRITE],
      description: 'Copy top-level widgets (with their props, bindings and group children; fresh ids, unique names, new focus indices after the existing ones) onto the same or another screen, offset by dx,dy. The editor\'s Duplicate (Ctrl+D) is dx=dy=8; the n-th Paste after a Copy is dx=dy=8n; Cut + Paste is cut:true (the originals are removed and the copies are named as if they were already gone). One undo step.',
      input: z.object({
        screenId: z.string(), widgetIds: z.array(z.string()).min(1).max(200),
        /** Screen to place the copies on (default: the same screen). */
        targetScreenId: z.string().optional(),
        dx: z.number().int().default(8), dy: z.number().int().default(8),
        /** Remove the originals (the editor's Cut followed by Paste). */
        cut: z.boolean().default(false),
      }),
      summarize: (i) => `Duplicate ${i.widgetIds.length} widget(s)${i.targetScreenId && i.targetScreenId !== i.screenId ? ` onto ${i.targetScreenId}` : ''}`,
      handler: (i, ctx) => {
        const p = host.requireProject();
        const s = screenOf(p, i.screenId);
        const target = i.targetScreenId ?? i.screenId;
        screenOf(p, target);
        const ids = [...new Set(i.widgetIds)];
        const top = s.widgets.filter((w) => ids.includes(w.id));
        const missing = ids.filter((id) => !top.some((w) => w.id === id));
        if (missing.length) fail('not_found', `Not top-level widgets of screen "${i.screenId}": ${missing.join(', ')}.`, { hint: 'Copy the group that contains a child, or call screen.get for top-level ids.' });
        const label = `${i.cut ? 'Move' : 'Duplicate'} ${top.length === 1 ? 'widget' : `${top.length} widgets`}`;
        if (!i.cut) {
          const r = canvasCmd.paste(p, target, top, newId, { dx: i.dx, dy: i.dy, label });
          apply(r.command, ctx);
          const after = host.requireProject();
          return { screenId: target, widgetIds: r.ids, widgets: r.ids.map((id) => { const w = widgetOf(after, target, id); return { id, type: w.type, name: w.name, rect: rectArr(w) }; }) };
        }
        // cut + paste in one command: remove the originals first, then insert the copies on top of what remains
        const same = target === i.screenId;
        const remaining = (same ? s.widgets.length - top.length : screenOf(p, target).widgets.length);
        const r = canvasCmd.paste(p, target, top, newId, { dx: i.dx, dy: i.dy, label, ...(same ? { ignore: ids, index: remaining } : {}) });
        apply({ label, ops: [...cmd.removeWidgets(p, i.screenId, top.map((w) => w.id)).ops, ...r.command.ops] }, ctx);
        const after = host.requireProject();
        return { screenId: target, widgetIds: r.ids, widgets: r.ids.map((id) => { const w = widgetOf(after, target, id); return { id, type: w.type, name: w.name, rect: rectArr(w) }; }) };
      },
    }),

    defineTool({
      name: 'screen.bindWidget', family: 'screen', version: '1.0.0', permissions: [...WRITE],
      description: 'Bind a widget property to live data, or pass binding: null to unbind. Sources: param "<graphId>.<paramId>", audio "<graphId>.<tap>", midi "cc:74"/"note"/"velocity"/"pitchbend", device (battery or a hardware control id), storage key, state variable, const number. Optional map {inMin,inMax,outMin,outMax} and printf-like format ("%.1f Hz").',
      input: z.object({ screenId: z.string(), widgetId: z.string(), prop: z.string().optional(), binding: Binding.nullable() }),
      handler: (i, ctx) => {
        const p = host.requireProject();
        const w = widgetOf(p, i.screenId, i.widgetId);
        const bindable = bindableProps(w.type);
        const prop = i.prop ?? getWidgetDef(w.type).valueProp ?? bindable[0]?.key;
        if (!prop || !bindable.some((b) => b.key === prop)) {
          fail('unbindable_prop', `${w.type} "${w.name}" has no bindable property${i.prop ? ` "${i.prop}"` : ''}.`, { hint: bindable.length ? `Bindable: ${bindable.map((b) => `${b.key} (${b.kind})`).join(', ')}.` : 'This widget type cannot be bound.' });
        }
        if (i.binding === null) {
          if (!(w.bindings ?? {})[prop]) return { widgetId: w.id, prop, bound: false, changed: false };
          apply(cmd.setWidgetBinding(p, i.screenId, w.id, prop, undefined), ctx);
          return { widgetId: w.id, prop, bound: false, changed: true };
        }
        const why = checkBindingRef(i.binding, p);
        if (why) {
          const params = Object.values(p.graphs).flatMap((g) => g.params.map((q) => `${g.id}.${q.id}`)).slice(0, 30);
          const hint = i.binding.source === 'param' ? (params.length ? `Parameters: ${params.join(', ')}.` : 'The project has no DSP graph parameters yet.')
            : i.binding.source === 'state' ? `State variables: ${p.flow.variables.map((v) => v.name).join(', ') || '(none)'}.`
            : i.binding.source === 'device' ? `Device refs: ${deviceRefs(p).slice(0, 12).join(', ')} ...` : undefined;
          fail('unknown_binding_ref', `Cannot bind ${prop}: ${why}.`, { hint, retryable: true });
        }
        const kind = bindable.find((b) => b.key === prop)!.kind;
        if (kind === 'array' && i.binding.source === 'const') fail('invalid_input', `"${prop}" needs a sample buffer (audio tap or storage), not a constant.`);
        apply(cmd.setWidgetBinding(p, i.screenId, w.id, prop, i.binding), ctx);
        return { widgetId: w.id, prop, bound: true, source: i.binding.source, ref: i.binding.ref };
      },
    }),

    defineTool({
      name: 'screen.align', family: 'screen', version: '1.0.0', permissions: [...WRITE],
      description: 'Align top-level widgets (left, hcenter, right, top, vcenter, bottom) to their common bounds or to the screen, or distribute them evenly (distribute-h, distribute-v; needs 3+).',
      input: z.object({ screenId: z.string(), widgetIds: z.array(z.string()).min(1).max(200), mode: AlignInput, to: z.enum(['selection', 'screen']).default('selection') }),
      handler: (i, ctx) => {
        const p = host.requireProject();
        const s = screenOf(p, i.screenId);
        const top = s.widgets.filter((w) => i.widgetIds.includes(w.id));
        const missing = i.widgetIds.filter((id) => !top.some((w) => w.id === id));
        if (missing.length) fail('not_found', `Not top-level widgets of this screen: ${missing.join(', ')}.`, { hint: 'Only top-level widgets can be aligned; move a group instead of its children.' });
        const g = screenGeometry(p);
        let command: Command;
        if (i.mode === 'distribute-h' || i.mode === 'distribute-v') {
          if (top.length < 3) fail('invalid_input', 'Distribute needs at least 3 widgets.');
          command = canvasCmd.distribute(p, i.screenId, i.widgetIds, i.mode === 'distribute-h' ? 'h' : 'v');
        } else {
          const toScreen = i.to === 'screen' || top.length === 1;
          command = canvasCmd.align(p, i.screenId, i.widgetIds, i.mode as (typeof ALIGN_MODES)[number], toScreen ? { x: 0, y: 0, w: g.width, h: g.height } : undefined);
        }
        const before = new Map(top.map((w) => [w.id, `${w.x},${w.y}`]));
        apply(command, ctx);
        const after = host.requireProject().screens[i.screenId]!.widgets.filter((w) => i.widgetIds.includes(w.id));
        return { mode: i.mode, moved: after.filter((w) => before.get(w.id) !== `${w.x},${w.y}`).length, rects: Object.fromEntries(after.map((w) => [w.id, rectArr(w)])) };
      },
    }),

    defineTool({
      name: 'screen.reorder', family: 'screen', version: '1.0.0', permissions: [...WRITE],
      description: 'Change layer order of top-level widgets: op front | back | forward | backward, or toIndex (0 = back) for a single widget.',
      input: z.object({ screenId: z.string(), widgetIds: z.array(z.string()).min(1).max(200), op: z.enum(['front', 'back', 'forward', 'backward']).optional(), toIndex: z.number().int().min(0).optional() }),
      handler: (i, ctx) => {
        const p = host.requireProject();
        const s = screenOf(p, i.screenId);
        for (const id of i.widgetIds) if (!s.widgets.some((w) => w.id === id)) fail('not_found', `"${id}" is not a top-level widget of this screen.`);
        if (i.toIndex != null) {
          if (i.widgetIds.length !== 1) fail('invalid_input', 'toIndex moves exactly one widget.');
          apply(cmd.reorderWidget(p, i.screenId, i.widgetIds[0]!, Math.min(i.toIndex, s.widgets.length - 1)), ctx);
        } else if (i.op) apply(canvasCmd.zOrder(p, i.screenId, i.widgetIds, i.op), ctx);
        else fail('invalid_input', 'Give op or toIndex.');
        return { order: host.requireProject().screens[i.screenId]!.widgets.map((w) => w.id) };
      },
    }),

    defineTool({
      name: 'screen.group', family: 'screen', version: '1.0.0', permissions: [...WRITE],
      description: 'Group top-level widgets into one group widget (children keep their look; coordinates become relative), or ungroup with { ungroup: true, widgetIds: [groupId] }.',
      input: z.object({ screenId: z.string(), widgetIds: z.array(z.string()).min(1).max(200), name: z.string().max(64).optional(), ungroup: z.boolean().default(false) }),
      handler: (i, ctx) => {
        const p = host.requireProject();
        const s = screenOf(p, i.screenId);
        for (const id of i.widgetIds) if (!s.widgets.some((w) => w.id === id)) fail('not_found', `"${id}" is not a top-level widget of this screen.`);
        if (i.ungroup) {
          const childIds: string[] = [];
          for (const id of i.widgetIds) {
            if (s.widgets.find((w) => w.id === id)!.type !== 'group') fail('invalid_input', `"${id}" is not a group.`);
            const r = canvasCmd.ungroup(host.requireProject(), i.screenId, id);
            apply(r.command, ctx);
            childIds.push(...r.childIds);
          }
          return { ungrouped: i.widgetIds, widgetIds: childIds };
        }
        const groupId = newId('w');
        apply(canvasCmd.group(p, i.screenId, i.widgetIds, groupId, i.name), ctx);
        const g = host.requireProject().screens[i.screenId]!.widgets.find((w) => w.id === groupId)!;
        return { groupId, rect: rectArr(g), children: g.children!.map((c) => c.id) };
      },
    }),

    defineTool({
      name: 'screen.setFocusOrder', family: 'screen', version: '1.0.0', permissions: [...WRITE],
      description: 'Set the hardware focus order (encoder / button traversal; the device has no touchscreen): auto "rows" or "columns", an explicit list of widget ids, or clear.',
      input: z.object({ screenId: z.string(), mode: z.enum(['rows', 'columns', 'clear']).optional(), order: z.array(z.string()).max(200).optional() }),
      handler: (i, ctx) => {
        const p = host.requireProject();
        const s = screenOf(p, i.screenId);
        let assignments: { id: string; focusIndex: number }[] | null;
        if (i.order) { for (const id of i.order) widgetOf(p, i.screenId, id); assignments = i.order.map((id, k) => ({ id, focusIndex: k })); }
        else if (i.mode === 'clear') assignments = null;
        else assignments = assignFocusOrder(s.widgets, { mode: i.mode === 'columns' ? 'columns' : 'rows' });
        const command = canvasCmd.setFocusOrder(p, i.screenId, assignments);
        if (command.ops.length) apply(command, ctx);
        return { order: (assignments ?? []).map((a) => a.id), changed: command.ops.length };
      },
    }),

    defineTool({
      name: 'screen.render', family: 'screen', version: '1.0.0', permissions: ['project.read', 'project.write'], timeoutMs: 30_000,
      description: 'Render a screen with the deterministic rasterizer and write a PNG into the project reports/ directory. Returns the path, sha256, non-background pixel count and which 16-row bands contain content. Optional binding values, e.g. values: { param: { "g1.cutoff": 440 } }.',
      input: z.object({ screenId: z.string(), scale: z.number().int().min(1).max(8).default(1), values: ValuesInput, simulateAtMs: z.number().min(0).optional(), fileName: z.string().regex(/^[\w.-]{1,80}$/).optional() }),
      handler: (i) => {
        const p = host.requireProject();
        const s = screenOf(p, i.screenId);
        const g = screenGeometry(p);
        const loaded = loadProjectAssets(host, p, referencedAssets(s));
        const env: RenderEnv = { assets: loaded.assets, values: i.values as SourceValues | undefined, ...(i.simulateAtMs != null ? { simulate: true, timeMs: i.simulateAtMs } : {}) };
        const t = compileTemplate(p, i.screenId, { assets: loaded.assets });
        const dl = resolveTemplate(t, slotValues(t, p, env), resolveArrays(t, env));
        const frame = renderToBuffer(dl);
        const banded = renderBanded(dl, g.bandRows);
        let bandsMatch = banded.length === frame.length;
        for (let k = 0; bandsMatch && k < frame.length; k++) if (frame[k] !== banded[k]) bandsMatch = false;
        const bg = hexToRgb565(s.background, 0);
        const bands: number[] = [];
        for (let y = 0; y < g.height; y += g.bandRows) bands.push(countNonBackground(frame.subarray(y * g.width, Math.min(g.height, y + g.bandRows) * g.width), bg));
        const png = frameToPng(frame, g.width, g.height, i.scale);
        const rel = `reports/${i.fileName ?? `screen-${slug(s.name)}-${slug(s.id)}`}${i.fileName && extname(i.fileName) === '.png' ? '' : '.png'}`;
        const file = host.resolveInProject(rel);
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, png);
        return {
          path: rel, absolutePath: file, sha256: sha256(png), pixelHash: hashPixels(frame), width: g.width * i.scale, height: g.height * i.scale, pngBytes: png.length,
          nonBackgroundPixels: countNonBackground(frame, bg), bandRows: g.bandRows, contentBands: bands.map((n) => (n > 0 ? '1' : '0')).join(''), bandPixels: bands,
          bandRenderMatchesFullRender: bandsMatch, liveBindings: t.slots.length,
          ...(Object.keys(loaded.errors).length ? { assetErrors: loaded.errors } : {}),
          ...(t.diagnostics.length ? { warnings: t.diagnostics.slice(0, 10).map((d) => `${d.widgetId}: ${d.message}`) } : {}),
        };
      },
    }),

    defineTool({
      name: 'screen.describe', family: 'screen', version: '1.0.0', readOnly: true, permissions: [...READ],
      description: 'Text description of a screen layout for models that cannot see images: every widget with position and size, overlaps, focus order, problems and resource cost.',
      input: z.object({ screenId: z.string() }),
      handler: (i) => {
        const p = host.requireProject();
        const s = screenOf(p, i.screenId);
        const loaded = loadProjectAssets(host, p, referencedAssets(s));
        const cost = estimateScreenCost(p, i.screenId, { assets: loaded.assets }).total;
        const text = describeScreen(p, i.screenId, { assetFileExists: (path) => existsSync(host.resolveInProject(path)) });
        return { text: `${text}\nCost (estimate): ROM ${cost.romBytes} B, RAM ${cost.ramBytes} B + ${cost.bandBufferBytes} B band buffer, ${cost.ops} draw ops, touches ${cost.bandsTouched}/${cost.bandCount} bands, ${cost.slots} live binding(s).` };
      },
    }),

    defineTool({
      name: 'screen.validate', family: 'screen', version: '1.0.0', readOnly: true, permissions: [...READ],
      description: 'Check a screen: off-screen widgets, overlapping focusable widgets, unbound value widgets, missing assets, unknown binding refs, focus-order problems, invalid props.',
      input: z.object({ screenId: z.string(), includeInfo: z.boolean().default(false) }),
      handler: (i) => {
        const p = host.requireProject();
        const s = screenOf(p, i.screenId);
        const loaded = loadProjectAssets(host, p, referencedAssets(s));
        const all = validateScreen(p, i.screenId, { assets: loaded.assets, assetFileExists: (path) => existsSync(host.resolveInProject(path)) });
        const findings = all.filter((f) => i.includeInfo || f.severity !== 'info');
        const count = (sev: string): number => all.filter((f) => f.severity === sev).length;
        return { ok: count('error') === 0, errors: count('error'), warnings: count('warning'), infos: count('info'), findings: findings.slice(0, 60), ...(findings.length > 60 ? { truncated: findings.length - 60 } : {}) };
      },
    }),

    defineTool({
      name: 'screen.importImage', family: 'screen', version: '1.0.0', permissions: ['project.read', 'project.write', 'fs.read'], timeoutMs: 30_000,
      description: 'Import a PNG file as a project asset (copied into assets/). It is converted for the panel: RGB565 with colour-key transparency, or 1-bit for icons; optional dithering. Returns the asset id and its flash size. Use the id as props.assetId of an image or icon widget.',
      input: z.object({
        path: z.string().min(1), name: z.string().max(64).optional(), kind: z.enum(['image', 'icon', 'sprite']).default('image'),
        format: z.enum(['rgb565', 'mono1']).optional(), dither: z.enum(['none', 'ordered', 'fs']).default('none'), transparency: z.enum(['none', 'key', 'auto']).default('auto'),
        frames: z.number().int().min(1).max(256).default(1),
      }),
      summarize: (i) => `Import image ${basename(i.path)} into the project`,
      handler: (i, ctx) => {
        const p = host.requireProject();
        const src = isAbsolute(i.path) ? i.path : host.resolveInProject(i.path);
        if (!existsSync(src) || !statSync(src).isFile()) fail('not_found', `File "${i.path}" does not exist.`, { hint: 'Give an absolute path, or a path relative to the project directory.' });
        if (statSync(src).size > MAX_IMAGE_FILE_BYTES) fail('too_large', `"${basename(src)}" is larger than ${MAX_IMAGE_FILE_BYTES / 1024 / 1024} MB.`);
        const bytes = new Uint8Array(readFileSync(src));
        let decoded;
        try { decoded = decodePng(bytes); } catch (e) { fail('unsupported_image', `Cannot read "${basename(src)}": ${e instanceof Error ? e.message : String(e)}.`, { hint: 'Only non-interlaced PNG files are supported; convert the image to PNG first.' }); }
        const options: ConvertOptions = { format: i.format ?? (i.kind === 'icon' ? 'mono1' : 'rgb565'), dither: i.dither, transparency: i.transparency, frames: i.frames };
        if (decoded.height % i.frames !== 0) fail('invalid_input', `Image height ${decoded.height} is not divisible by ${i.frames} frames.`);
        const raster = convertImage(decoded, options);
        const digest = sha256(bytes);
        const name = i.name ?? basename(src, extname(src));
        const rel = `assets/${slug(name)}-${digest.slice(0, 8)}.png`;
        const dest = host.resolveInProject(rel);
        mkdirSync(dirname(dest), { recursive: true });
        writeFileSync(dest, bytes);
        const existing = Object.values(p.assets).find((a) => a.path === rel);
        const asset: Asset = {
          id: existing?.id ?? newId('ast'), name, kind: i.kind, path: rel, bytes: bytes.length, sha256: digest, width: decoded.width, height: decoded.height,
          ...(i.frames > 1 ? { frames: i.frames } : {}), provenance: { origin: ctx.source === 'agent' ? 'agent' : 'user', path: basename(src), sha256: digest, confidence: 'observed', note: 'imported image file' },
        };
        const stored = { ...((p.settings[ASSET_OPTIONS_SETTING] as Record<string, ConvertOptions> | undefined) ?? {}), [asset.id]: { format: options.format, dither: options.dither, transparency: options.transparency } };
        const ops: Op[] = [{ op: 'set', path: ['assets', asset.id], value: asset }, { op: 'set', path: ['settings', ASSET_OPTIONS_SETTING], value: stored }];
        apply({ label: `Import image "${name}"`, ops }, ctx);
        const g = screenGeometry(p);
        const warnings: string[] = [];
        if (decoded.width > g.width || decoded.height / i.frames > g.height) warnings.push(`image is ${decoded.width}x${decoded.height / i.frames}, larger than the ${g.width}x${g.height} screen`);
        return {
          assetId: asset.id, name, path: rel, width: decoded.width, height: decoded.height, frames: i.frames, format: raster.format, transparent: raster.key >= 0 || raster.format === 'mono1',
          fileBytes: bytes.length, romBytes: rasterBytes(raster), ...(warnings.length ? { warnings } : {}),
        };
      },
    }),

    defineTool({
      name: 'screen.assetData', family: 'screen', version: '1.0.0', readOnly: true, permissions: [...READ],
      description: 'Converted pixel data of an image asset (RGB565 little-endian or 1-bit, base64) for previews. Large; not meant for models.',
      input: z.object({ assetId: z.string() }),
      handler: (i) => {
        const p = host.requireProject();
        if (!p.assets[i.assetId]) fail('not_found', `No asset "${i.assetId}".`);
        const loaded = loadProjectAssets(host, p, [i.assetId]);
        const img = loaded.assets[i.assetId];
        if (!img) fail('asset_unreadable', `Asset "${i.assetId}" cannot be decoded: ${loaded.errors[i.assetId] ?? 'not an image asset'}.`);
        return { id: i.assetId, ...rasterToWire(img) };
      },
    }),

    defineTool({
      name: 'component.list', family: 'component', version: '1.0.0', readOnly: true, permissions: [...READ],
      description: 'List reusable screen components saved in the project.',
      input: z.object({}),
      handler: () => ({ components: Object.values(host.requireProject().components).map((c) => ({ id: c.id, name: c.name, type: c.root.type, size: [c.root.w, c.root.h], widgets: flattenWidgets([c.root]).length })) }),
    }),

    defineTool({
      name: 'component.save', family: 'component', version: '1.0.0', permissions: [...WRITE],
      description: 'Save one or more top-level widgets of a screen as a reusable component (several widgets are wrapped in a group).',
      input: z.object({ screenId: z.string(), widgetIds: z.array(z.string()).min(1).max(100), name: z.string().min(1).max(64) }),
      handler: (i, ctx) => {
        const p = host.requireProject();
        const s = screenOf(p, i.screenId);
        for (const id of i.widgetIds) if (!s.widgets.some((w) => w.id === id)) fail('not_found', `"${id}" is not a top-level widget of this screen.`);
        const id = newId('cmp');
        apply(canvasCmd.saveComponent(p, i.screenId, i.widgetIds, id, i.name, newId), ctx);
        const root = host.requireProject().components[id]!.root;
        return { componentId: id, name: i.name, size: [root.w, root.h], widgets: flattenWidgets([root]).length };
      },
    }),

    defineTool({
      name: 'component.instantiate', family: 'component', version: '1.0.0', permissions: [...WRITE],
      description: 'Place an editable instance of a saved component on a screen at x,y.',
      input: z.object({ screenId: z.string(), componentId: z.string(), x: z.number(), y: z.number() }),
      handler: (i, ctx) => {
        const p = host.requireProject();
        screenOf(p, i.screenId);
        if (!p.components[i.componentId]) fail('not_found', `No component "${i.componentId}".`, { hint: `Components: ${Object.values(p.components).map((c) => `${c.id} ("${c.name}")`).join(', ') || '(none saved yet)'}.` });
        const r = canvasCmd.instantiateComponent(p, i.screenId, i.componentId, i.x, i.y, newId);
        apply(r.command, ctx);
        const w = widgetOf(host.requireProject(), i.screenId, r.id);
        const warnings = placementWarnings(host.requireProject(), i.screenId, w);
        return { widgetId: r.id, rect: rectArr(w), ...(warnings.length ? { warnings } : {}) };
      },
    }),

    defineTool({
      name: 'screen.fromLayoutSpec', family: 'screen', version: '1.0.0', permissions: [...WRITE],
      description: 'Create real, editable widgets from a rough structured layout (typed widgets with approximate positions and labels, e.g. read off a reference image). Positions are scaled to the screen, snapped to a grid, aligned, kept on screen and given a hardware focus order. Creates a new screen unless screenId is given (replace: true clears that screen first).',
      input: z.object({ screenId: z.string().optional(), replace: z.boolean().default(false), spec: LayoutSpec }),
      summarize: (i) => `Build ${i.spec.items.length} widgets from a layout spec`,
      handler: (i, ctx) => {
        const p = host.requireProject();
        const g = screenGeometry(p);
        if (i.spec.background != null && !parseHexColor(i.spec.background)) fail('invalid_input', `Background "${i.spec.background}" is not a #RRGGBB colour.`);
        const result = fromLayoutSpec(i.spec, g, newId);
        const ops: Op[] = [];
        let screenId = i.screenId;
        let label: string;
        if (screenId) {
          const s = screenOf(p, screenId);
          const widgets = i.replace ? result.widgets : [...s.widgets, ...result.widgets.map((w) => (w.focusIndex != null ? { ...w, focusIndex: w.focusIndex + flattenWidgets(s.widgets).reduce((m, f) => Math.max(m, (f.widget.focusIndex ?? -1) + 1), 0) } : w))];
          ops.push({ op: 'set', path: ['screens', screenId, 'widgets'], value: widgets });
          if (result.background) ops.push({ op: 'set', path: ['screens', screenId, 'background'], value: result.background });
          label = `Build layout on "${s.name}"`;
        } else {
          const screen: Screen = { id: newId('scr'), name: result.name ?? 'Imported layout', kind: 'screen', background: result.background ?? '#000000', widgets: result.widgets };
          screenId = screen.id;
          ops.push(...cmd.addScreen(p, screen).ops);
          label = `Create screen "${screen.name}" from layout`;
        }
        apply({ label, ops }, ctx);
        const next = host.requireProject();
        const findings = validateScreen(next, screenId).filter((f) => f.severity === 'error' || f.code === 'partly_off_screen' || f.code === 'overlapping_focusables');
        return {
          screenId, created: result.widgets.length,
          widgets: result.widgets.map((w) => ({ id: w.id, type: w.type, name: w.name, rect: rectArr(w), ...(w.focusIndex != null ? { focus: w.focusIndex } : {}) })),
          ...(result.notes.length ? { notes: result.notes.slice(0, 30) } : {}),
          ...(findings.length ? { problems: findings.slice(0, 20).map((f) => `[${f.code}] ${f.message}`) } : {}),
        };
      },
    }),
  ];
}

/** Register the screen / component tools. Called once by the desktop main process. */
export function registerCanvasTools(registry: ToolRegistry, host: HostServices): void {
  registry.registerAll(createCanvasTools(host), 'canvas');
}

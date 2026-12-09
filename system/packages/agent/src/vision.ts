/**
 * Image-to-interface (pure part): turn a reference image into an EDITABLE layout.
 *
 * The vision-role model is asked for a JSON-schema-constrained layout (widgets of the project's fixed widget
 * types with approximate rectangles in a 240×240 reference space). The reply is normalised, validated and —
 * when wrong — repaired with the exact validation error, a bounded number of times. The result is converted to
 * the canvas package's `LayoutSpec`, which `screen.fromLayoutSpec` turns into real widgets. A screenshot is
 * never embedded: the `image` widget type is not allowed in the reply.
 */
import { z } from 'zod';
import { LayoutSpec } from '@fm1box/canvas';
import { WidgetType } from '@fm1box/project-model';
import { extractJson } from './strategy';
import { ProviderError, type ChatMessage, type ChatMetrics, type ModelOptions, type Provider } from './types';

/** Reference space the model reports coordinates in; the canvas tool scales it to the real display. */
export const IMAGE_LAYOUT_REFERENCE = { width: 240, height: 240 } as const;

/** Widget types a vision reply may use: everything editable. No `image` (flattened screenshot), no containers. */
export const IMAGE_LAYOUT_TYPES = WidgetType.options.filter((t) => t !== 'image' && t !== 'group' && t !== 'custom' && t !== 'mesh2d');

const coord = z.number().min(0).max(IMAGE_LAYOUT_REFERENCE.width);
const size = z.number().min(1).max(IMAGE_LAYOUT_REFERENCE.width);

/**
 * One widget read from an image: type, box (x, y, w, h) in the 240×240 reference space, and optional
 * label / text / #rrggbb colour / value range / suggested binding.
 */
export const ImageLayoutWidget = z.object({
  type: z.enum(IMAGE_LAYOUT_TYPES as [string, ...string[]]),
  x: coord,
  y: coord,
  w: size,
  h: size,
  /** Short name of the control ("Cutoff"). */
  label: z.string().max(64).optional(),
  /** Visible text, for text widgets. */
  text: z.string().max(256).optional(),
  /** #rrggbb */
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  value: z.number().optional(),
  min: z.number().optional(),
  max: z.number().optional(),
  /** Suggested parameter name to bind the control to ("filter.cutoff"). A suggestion only. */
  binding: z.string().max(64).optional(),
});
/** Parsed form of the ImageLayoutWidget schema. */
export type ImageLayoutWidget = z.infer<typeof ImageLayoutWidget>;

/** The shape this package emits for an image. Shared so other packages can validate or produce it. */
export const ImageLayout = z.object({
  name: z.string().max(64).optional(),
  /** #rrggbb */
  background: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  widgets: z.array(ImageLayoutWidget).min(1).max(60),
});
/** Parsed form of the ImageLayout schema. */
export type ImageLayout = z.infer<typeof ImageLayout>;

/** JSON schema sent as the output constraint (kept small: every keyword costs grammar-compile time). */
export function imageLayoutJsonSchema(): Record<string, unknown> {
  const num = { type: 'number' };
  return {
    type: 'object',
    properties: {
      background: { type: 'string' },
      name: { type: 'string' },
      widgets: {
        type: 'array', minItems: 1, maxItems: 60,
        items: {
          type: 'object',
          properties: {
            type: { type: 'string', enum: IMAGE_LAYOUT_TYPES },
            x: num, y: num, w: num, h: num,
            label: { type: 'string' }, text: { type: 'string' }, color: { type: 'string' },
            value: num, min: num, max: num, binding: { type: 'string' },
          },
          required: ['type', 'x', 'y', 'w', 'h'],
        },
      },
    },
    required: ['widgets'],
  };
}

const TYPE_SYNONYMS: Record<string, string> = {
  label: 'text', title: 'text', heading: 'text', caption: 'text', string: 'text', number: 'text', value: 'text',
  dial: 'knob', rotary: 'knob', encoder: 'knob', pot: 'knob',
  slider: 'fader', bar: 'meter', level: 'meter', vu: 'meter', progress: 'meter',
  box: 'rect', rectangle: 'rect', panel: 'rect', button: 'rect', frame: 'rect', divider: 'line', separator: 'line',
  circle: 'ellipse', led: 'ellipse', dot: 'ellipse',
  wave: 'waveform', oscilloscope: 'scope', graph: 'waveform', adsr: 'envelope', keyboard: 'pianoroll', piano: 'pianoroll',
  steps: 'sequencer', grid: 'sequencer', menu: 'list',
};

const NAMED_COLORS: Record<string, string> = {
  black: '#000000', white: '#ffffff', red: '#ff0000', green: '#00ff00', blue: '#0000ff', yellow: '#ffff00', orange: '#ff8000',
  cyan: '#00ffff', magenta: '#ff00ff', purple: '#8000ff', grey: '#808080', gray: '#808080', pink: '#ff80c0', brown: '#804000',
};

function normColor(v: unknown): unknown {
  if (typeof v !== 'string') return v;
  const s = v.trim().toLowerCase();
  if (NAMED_COLORS[s]) return NAMED_COLORS[s];
  const short = /^#?([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(s);
  if (short) return `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`;
  return /^[0-9a-f]{6}$/.test(s) ? `#${s}` : s;
}

/**
 * Deterministic clean-up before validation: accept the obvious spellings a small vision model produces
 * (type synonyms, named colours, numeric strings, rectangles slightly outside the reference space,
 * 0..1 fractional coordinates) so that only real mistakes cost a repair round.
 */
export function normalizeImageLayout(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object') return raw;
  const src = raw as Record<string, unknown>;
  const list = Array.isArray(raw) ? raw : (src.widgets ?? src.items ?? src.elements ?? src.components);
  if (!Array.isArray(list)) return raw;
  const W = IMAGE_LAYOUT_REFERENCE.width;
  const H = IMAGE_LAYOUT_REFERENCE.height;
  const numeric = (v: unknown): unknown => (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v.trim()) ? Number(v) : v);
  const rects = list.filter((w) => w && typeof w === 'object') as Array<Record<string, unknown>>;
  // A reply where every coordinate is within 0..1 used fractions of the screen.
  const fractional = rects.length > 0 && rects.every((w) => [w.x, w.y, w.w ?? w.width, w.h ?? w.height].every((v) => typeof numeric(v) === 'number' && (numeric(v) as number) >= 0 && (numeric(v) as number) <= 1));
  const widgets = rects.map((w) => {
    const out: Record<string, unknown> = {};
    const rect = Array.isArray(w.rect) ? w.rect : Array.isArray(w.bbox) ? w.bbox : null;
    const type = String(w.type ?? w.kind ?? w.widget ?? '').trim().toLowerCase();
    out.type = TYPE_SYNONYMS[type] ?? type;
    let x = numeric(rect ? rect[0] : w.x);
    let y = numeric(rect ? rect[1] : w.y);
    let ww = numeric(rect ? rect[2] : w.w ?? w.width);
    let hh = numeric(rect ? rect[3] : w.h ?? w.height);
    if (fractional) { x = (x as number) * W; y = (y as number) * H; ww = (ww as number) * W; hh = (hh as number) * H; }
    if (typeof x === 'number' && typeof y === 'number' && typeof ww === 'number' && typeof hh === 'number') {
      // Clamp small overshoots; a rectangle that is mostly off-screen stays invalid and is reported.
      const rx = Math.max(0, Math.round(x));
      const ry = Math.max(0, Math.round(y));
      let rw = Math.round(ww);
      let rh = Math.round(hh);
      if (rx < W && rx + rw > W && rx + rw <= W * 1.25) rw = W - rx;
      if (ry < H && ry + rh > H && ry + rh <= H * 1.25) rh = H - ry;
      x = rx; y = ry; ww = rw; hh = rh;
    }
    out.x = x; out.y = y; out.w = ww; out.h = hh;
    for (const key of ['label', 'text', 'binding'] as const) if (typeof w[key] === 'string' && (w[key] as string).trim()) out[key] = (w[key] as string).trim();
    if (out.binding === undefined && typeof w.bind === 'string' && w.bind.trim()) out.binding = w.bind.trim();
    const color = normColor(w.color ?? w.colour);
    // A colour is cosmetic: an unreadable one is dropped rather than costing a repair round.
    if (typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color)) out.color = color;
    for (const key of ['value', 'min', 'max'] as const) { const v = numeric(w[key]); if (typeof v === 'number') out[key] = v; }
    return out;
  });
  const out: Record<string, unknown> = { widgets };
  if (!Array.isArray(raw)) {
    if (typeof src.name === 'string' && src.name.trim()) out.name = src.name.trim().slice(0, 64);
    const bg = normColor(src.background ?? src.bg);
    if (typeof bg === 'string' && /^#[0-9a-f]{6}$/i.test(bg)) out.background = bg;
  }
  return out;
}

/** Validate a (normalised) reply. Returns the layout or the exact, model-readable list of problems. */
export function validateImageLayout(raw: unknown): { ok: true; layout: ImageLayout } | { ok: false; error: string } {
  const parsed = ImageLayout.safeParse(normalizeImageLayout(raw));
  if (parsed.success) return { ok: true, layout: parsed.data };
  const issues = parsed.error.issues.slice(0, 6).map((i) => {
    const path = i.path.join('.') || '(root)';
    const typeIssue = i.path[i.path.length - 1] === 'type';
    return `${path}: ${typeIssue ? `must be one of ${IMAGE_LAYOUT_TYPES.join(', ')}` : i.message}`;
  });
  return { ok: false, error: issues.join('; ') + (parsed.error.issues.length > 6 ? ` (+${parsed.error.issues.length - 6} more)` : '') };
}

/** Convert to the canvas LayoutSpec (validated against the canvas schema, so the two packages cannot drift). */
export function toCanvasLayoutSpec(layout: ImageLayout): LayoutSpec {
  const spec: LayoutSpec = {
    ...(layout.name ? { name: layout.name } : {}),
    ...(layout.background ? { background: layout.background } : {}),
    units: 'px',
    reference: { ...IMAGE_LAYOUT_REFERENCE },
    items: layout.widgets.map((w) => ({
      type: w.type as WidgetType, x: w.x, y: w.y, w: w.w, h: w.h,
      ...(w.label ? { label: w.label } : {}), ...(w.text ? { text: w.text } : {}), ...(w.color ? { color: w.color } : {}),
      ...(w.value !== undefined ? { value: w.value } : {}), ...(w.min !== undefined ? { min: w.min } : {}), ...(w.max !== undefined ? { max: w.max } : {}),
    })),
  };
  LayoutSpec.parse(spec);
  return spec;
}

/** Binding names the model suggested, for the caller to offer (they are not written into the project). */
export function suggestedBindings(layout: ImageLayout): Array<{ widget: string; type: string; binding: string }> {
  return layout.widgets.filter((w) => w.binding).map((w, i) => ({ widget: w.label ?? w.text ?? `${w.type} ${i + 1}`, type: w.type, binding: w.binding! }));
}

/**
 * The vision model could not produce a valid layout within the repair budget (code `layout_unrepairable`).
 * Carries the repairs used and the last reply (clipped to 2000 chars) for diagnosis.
 */
export class LayoutExtractionError extends Error {
  readonly code = 'layout_unrepairable';
  constructor(message: string, readonly repairs: number, readonly lastReply: string) {
    super(message);
    this.name = 'LayoutExtractionError';
  }
}

const VISION_SYSTEM = [
  'You convert a picture of a device screen into an editable layout. Report every visible control and text as a separate widget.',
  `Coordinates are in a ${IMAGE_LAYOUT_REFERENCE.width}x${IMAGE_LAYOUT_REFERENCE.height} space: x,y = top-left corner, w,h = size. Scale the picture to that space.`,
  `Widget types: ${IMAGE_LAYOUT_TYPES.join(', ')}. Use "text" for labels and numbers, "knob" for rotary controls, "fader" for sliders, "meter" for level bars, "rect"/"line"/"ellipse" for plain shapes.`,
  'For each control give a short "label" and, when you can tell what it controls, a "binding" name such as "filter.cutoff". Give "color" as #rrggbb when it is clear.',
  'Reply with JSON only: {"background":"#rrggbb","widgets":[{"type":…,"x":…,"y":…,"w":…,"h":…,"label":…}]}',
].join('\n');

/** Inputs of extractLayoutFromImage. */
export interface ExtractLayoutParams {
  provider: Provider;
  /** A vision-capable model on that provider. */
  model: string;
  /** Base64 PNG or JPEG (no data: prefix). */
  imageBase64: string;
  /** What the operator said about the image ("the main synth page"). */
  hint?: string;
  /** Merged over temperature 0 and num_predict 2048. */
  options?: ModelOptions;
  /** Thinking on/off (default off). */
  think?: boolean;
  keepAliveSec?: number;
  /** Repairs allowed after the first attempt (default 2). */
  maxRepairs?: number;
  signal?: AbortSignal;
  /** Metrics of every model call. */
  onMetrics?: (m: ChatMetrics) => void;
}

/**
 * Ask the vision model for the layout of an image. Validates and repairs (bounded); throws
 * LayoutExtractionError when the model cannot produce a valid layout, ProviderError for server problems.
 */
export async function extractLayoutFromImage(p: ExtractLayoutParams): Promise<{ layout: ImageLayout; repairs: number }> {
  const maxRepairs = p.maxRepairs ?? 2;
  const messages: ChatMessage[] = [
    { role: 'system', content: VISION_SYSTEM },
    { role: 'user', content: p.hint ? `Convert this screen to a layout. Context: ${p.hint.slice(0, 300)}` : 'Convert this screen to a layout.', images: [p.imageBase64] },
  ];
  let format: 'json' | Record<string, unknown> = imageLayoutJsonSchema();
  let lastReply = '';
  let lastError = '';
  for (let attempt = 0; attempt <= maxRepairs; attempt++) {
    let content: string;
    let truncated = false;
    try {
      const r = await p.provider.chat({ model: p.model, messages, format, options: { temperature: 0, num_predict: 2048, ...p.options }, think: p.think ?? false, keepAliveSec: p.keepAliveSec }, { signal: p.signal });
      p.onMetrics?.(r.metrics);
      content = r.message.content;
      truncated = r.doneReason === 'length';
    } catch (err) {
      // A server that cannot compile the schema: fall to plain JSON mode once (the validator still applies).
      if (err instanceof ProviderError && err.code === 'bad_request' && format !== 'json') { format = 'json'; attempt--; continue; }
      throw err;
    }
    lastReply = content;
    const parsed = extractJson(content);
    const checked = parsed.error ? { ok: false as const, error: parsed.error } : validateImageLayout(parsed.value);
    if (checked.ok) return { layout: checked.layout, repairs: attempt };
    lastError = truncated ? `${checked.error} (the reply was cut off: list fewer, larger widgets)` : checked.error;
    messages.push({ role: 'assistant', content: content.slice(0, 1500) || '(empty)' }, { role: 'user', content: `INVALID LAYOUT: ${lastError}.\nReply again with the corrected JSON only.` });
  }
  throw new LayoutExtractionError(`The vision model "${p.model}" did not produce a valid layout after ${maxRepairs} repairs: ${lastError}`, maxRepairs, lastReply.slice(0, 2000));
}

export { MAX_IMAGE_BYTES, inspectImage, type ImageInfo } from './image-info';

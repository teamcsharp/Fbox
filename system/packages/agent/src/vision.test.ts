import { describe, expect, it } from 'vitest';
import { LayoutSpec } from '@fm1box/canvas';
import { inspectImage } from './image-info';
import { RED_PNG_BASE64 } from './providers/probes';
import { ScriptedProvider } from './testing';
import { ProviderError } from './types';
import {
  IMAGE_LAYOUT_TYPES, ImageLayout, LayoutExtractionError, extractLayoutFromImage, imageLayoutJsonSchema, normalizeImageLayout, suggestedBindings,
  toCanvasLayoutSpec, validateImageLayout,
} from './vision';

const GOOD = {
  background: '#101010',
  widgets: [
    { type: 'text', x: 8, y: 6, w: 120, h: 12, text: 'AURORA' },
    { type: 'waveform', x: 8, y: 28, w: 224, h: 90, label: 'Wave' },
    { type: 'knob', x: 12, y: 150, w: 48, h: 64, label: 'Cutoff', value: 0.4, min: 0, max: 1, binding: 'filter.cutoff', color: '#ff8800' },
    { type: 'knob', x: 68, y: 150, w: 48, h: 64, label: 'Reso', binding: 'filter.resonance' },
    { type: 'meter', x: 200, y: 150, w: 16, h: 64, label: 'Level' },
  ],
};

describe('image layout schema', () => {
  it('only allows editable widget types — never a pasted image', () => {
    expect(IMAGE_LAYOUT_TYPES).toContain('knob');
    expect(IMAGE_LAYOUT_TYPES).not.toContain('image');
    expect(IMAGE_LAYOUT_TYPES).not.toContain('group');
    const schema = imageLayoutJsonSchema() as any;
    expect(schema.properties.widgets.items.properties.type.enum).toEqual(IMAGE_LAYOUT_TYPES);
    expect(schema.properties.widgets.items.required).toEqual(['type', 'x', 'y', 'w', 'h']);
    const flattened = validateImageLayout({ widgets: [{ type: 'image', x: 0, y: 0, w: 240, h: 240 }] });
    expect(flattened).toEqual({ ok: false, error: `widgets.0.type: must be one of ${IMAGE_LAYOUT_TYPES.join(', ')}` });
  });

  it('normalises the usual slips before validating: synonyms, named colours, numeric strings, fractions, overshoot', () => {
    const r = validateImageLayout({
      bg: 'black',
      elements: [
        { kind: 'Dial', x: '12', y: '150', width: '48', height: '64', label: ' Cutoff ', colour: 'orange', bind: 'filter.cutoff' },
        { type: 'label', rect: [8, 6, 120, 12], text: 'AURORA', color: 'fff' },
        { type: 'slider', x: 200, y: 180, w: 50, h: 70 }, // slightly off the 240 space → clamped
      ],
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.layout.background).toBe('#000000');
    expect(r.layout.widgets[0]).toEqual({ type: 'knob', x: 12, y: 150, w: 48, h: 64, label: 'Cutoff', color: '#ff8000', binding: 'filter.cutoff' });
    expect(r.layout.widgets[1]).toMatchObject({ type: 'text', x: 8, y: 6, w: 120, h: 12, color: '#ffffff' });
    expect(r.layout.widgets[2]).toMatchObject({ type: 'fader', x: 200, y: 180, w: 40, h: 60 });

    const fractions = validateImageLayout({ widgets: [{ type: 'knob', x: 0.05, y: 0.6, w: 0.2, h: 0.25 }, { type: 'text', x: 0.1, y: 0.02, w: 0.5, h: 0.05, text: 'A' }] });
    expect(fractions.ok && fractions.layout.widgets[0]).toMatchObject({ x: 12, y: 144, w: 48, h: 60 });
    expect(normalizeImageLayout('nonsense')).toBe('nonsense');
  });

  it('reports exact, model-readable problems', () => {
    expect(validateImageLayout({ widgets: [] })).toMatchObject({ ok: false, error: expect.stringContaining('widgets') });
    const bad = validateImageLayout({ widgets: [{ type: 'knob', x: 500, y: 10, w: 40, h: 40 }, { type: 'knob', x: 10, y: 10 }] });
    expect(bad.ok).toBe(false);
    if (!bad.ok) { expect(bad.error).toContain('widgets.0.x'); expect(bad.error).toContain('widgets.1.w'); }
  });

  it('converts to a valid canvas LayoutSpec in the 240×240 reference space and lists suggested bindings', () => {
    const layout = ImageLayout.parse(GOOD);
    const spec = toCanvasLayoutSpec(layout);
    expect(LayoutSpec.safeParse(spec).success).toBe(true);
    expect(spec).toMatchObject({ units: 'px', reference: { width: 240, height: 240 }, background: '#101010' });
    expect(spec.items).toHaveLength(5);
    expect(spec.items[2]).toEqual({ type: 'knob', x: 12, y: 150, w: 48, h: 64, label: 'Cutoff', color: '#ff8800', value: 0.4, min: 0, max: 1 });
    expect(spec.items.some((i) => i.type === 'image')).toBe(false);
    expect(suggestedBindings(layout)).toEqual([{ widget: 'Cutoff', type: 'knob', binding: 'filter.cutoff' }, { widget: 'Reso', type: 'knob', binding: 'filter.resonance' }]);
  });
});

describe('extractLayoutFromImage (scripted vision model)', () => {
  it('valid reply: one call, schema-constrained, image attached', async () => {
    const provider = new ScriptedProvider('v', [{ content: JSON.stringify(GOOD) }]);
    const r = await extractLayoutFromImage({ provider, model: 'seer:4b', imageBase64: RED_PNG_BASE64, hint: 'the main synth page', options: { num_ctx: 4096 } });
    expect(r.repairs).toBe(0);
    expect(r.layout.widgets.map((w) => w.type)).toEqual(['text', 'waveform', 'knob', 'knob', 'meter']);
    const req = provider.requests[0]!;
    expect(req.messages[1]!.images).toEqual([RED_PNG_BASE64]);
    expect(req.messages[1]!.content).toContain('the main synth page');
    expect((req.format as any).properties.widgets.type).toBe('array');
    expect(req.messages[0]!.content).toContain('240x240');
    expect(req.think).toBe(false);
    expect(req.options).toMatchObject({ temperature: 0, num_ctx: 4096 });
  });

  it('malformed reply is repaired with the exact validation error', async () => {
    const provider = new ScriptedProvider('v', [
      { content: 'The image shows a synthesizer with two knobs.' },
      { content: JSON.stringify({ widgets: [{ type: 'image', x: 0, y: 0, w: 240, h: 240 }] }) },
      { content: `\`\`\`json\n${JSON.stringify(GOOD)}\n\`\`\`` },
    ]);
    const r = await extractLayoutFromImage({ provider, model: 'seer:4b', imageBase64: RED_PNG_BASE64 });
    expect(r.repairs).toBe(2);
    expect(r.layout.widgets).toHaveLength(5);
    expect(provider.requests[1]!.messages.at(-1)!.content).toBe('INVALID LAYOUT: the reply contained no JSON object.\nReply again with the corrected JSON only.');
    expect(provider.requests[2]!.messages.at(-1)!.content).toContain('INVALID LAYOUT: widgets.0.type: must be one of text, rect');
    // The image is sent once (first user message), not repeated in every repair message.
    expect(provider.requests[2]!.messages.filter((m) => m.images?.length)).toHaveLength(1);
  });

  it('unrepairable: a bounded number of attempts, then a distinct error — never a fallback layout', async () => {
    const provider = new ScriptedProvider('v', [{ content: '{"widgets":[]}' }, { content: '{"widgets":"none"}' }, { content: '{"widg', doneReason: 'length' }, { content: 'unused' }]);
    const err = await extractLayoutFromImage({ provider, model: 'seer:4b', imageBase64: RED_PNG_BASE64 }).catch((e) => e);
    expect(err).toBeInstanceOf(LayoutExtractionError);
    expect(err.code).toBe('layout_unrepairable');
    expect(err.message).toContain('"seer:4b" did not produce a valid layout after 2 repairs');
    expect(err.message).toContain('cut off');
    expect(provider.remaining).toBe(1);
  });

  it('falls back to JSON mode when the server rejects the schema; provider failures propagate', async () => {
    const provider = new ScriptedProvider('v', [{ error: new ProviderError('bad_request', 'cannot compile grammar', { status: 400 }) }, { content: JSON.stringify(GOOD) }]);
    const r = await extractLayoutFromImage({ provider, model: 'seer:4b', imageBase64: RED_PNG_BASE64 });
    expect(r.repairs).toBe(0);
    expect(provider.requests.map((q) => (q.format === 'json' ? 'json' : 'schema'))).toEqual(['schema', 'json']);
    const down = new ScriptedProvider('v', [{ error: new ProviderError('offline', 'Cannot reach server') }]);
    await expect(extractLayoutFromImage({ provider: down, model: 'seer:4b', imageBase64: RED_PNG_BASE64 })).rejects.toMatchObject({ code: 'offline' });
  });
});

describe('inspectImage', () => {
  it('identifies PNG and JPEG by content and reads their size', () => {
    const png = Uint8Array.from(atob(RED_PNG_BASE64), (c) => c.charCodeAt(0));
    expect(inspectImage(png)).toEqual({ mime: 'image/png', width: 64, height: 64 });
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x4a, 0x46, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0xf0, 0x01, 0x40, 0x03, 0x01, 0x22, 0x00]);
    expect(inspectImage(jpeg)).toEqual({ mime: 'image/jpeg', width: 320, height: 240 });
    expect(inspectImage(new TextEncoder().encode('GIF89a not supported here........'))).toBeNull();
    expect(inspectImage(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).toBeNull();
    expect(inspectImage(new Uint8Array(3))).toBeNull();
  });
});

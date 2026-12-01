/**
 * Live capability probes shared by the adapters. A probe is a real request; a capability is reported as
 * verified only when the model's actual reply demonstrates it.
 */
import type { CapabilityCheck, ChatMessage, ChatResult, ToolSpec } from '../types';

/**
 * Tool-calling probe: one fake tool (`fm1_slot_status`) and a prompt that asks for slot 7. A pass requires a
 * real call to that tool with `slot` = `expectedSlot`.
 */
export const TOOL_PROBE: { tool: ToolSpec; messages: ChatMessage[]; expectedSlot: number } = {
  tool: {
    name: 'fm1_slot_status',
    description: 'Return the status of one preset slot on the device.',
    parameters: {
      type: 'object',
      properties: { slot: { type: 'integer', description: 'Preset slot number' } },
      required: ['slot'],
    },
  },
  messages: [
    { role: 'system', content: 'You are a device assistant. Use the provided tool to answer; do not guess.' },
    { role: 'user', content: 'What is the status of preset slot 7? Call the fm1_slot_status tool.' },
  ],
  expectedSlot: 7,
};

/** 64x64 solid red PNG. */
export const RED_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAS0lEQVR42u3PQQkAAAgAsetfWiP4FgYrsKZeS0BAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEDgsqnc8OJg6Ln3AAAAAElFTkSuQmCC';

/** Vision probe: a solid red PNG and a one-word question; a pass requires the word "red" in the answer. */
export const VISION_PROBE: { messages: ChatMessage[]; expected: RegExp } = {
  messages: [
    { role: 'user', content: 'The image is one solid colour. Which colour is it? Answer with a single word.', images: [RED_PNG_BASE64] },
  ],
  expected: /\bred\b/i,
};

/**
 * Grade a reply to TOOL_PROBE. `ok` only when the first tool call names the probe tool, has well-formed
 * arguments and asks for the expected slot; otherwise `detail` says which of those failed.
 */
export function judgeToolProbe(model: string, r: ChatResult): CapabilityCheck {
  const call = r.message.toolCalls?.[0];
  if (!call) {
    return { capability: 'tools', model, ok: false, metrics: r.metrics, detail: `The model answered in text instead of calling the tool: "${r.message.content.slice(0, 120)}"` };
  }
  if (call.name !== TOOL_PROBE.tool.name) {
    return { capability: 'tools', model, ok: false, metrics: r.metrics, detail: `The model called an unknown tool "${call.name}".` };
  }
  if (call.argumentsError) {
    return { capability: 'tools', model, ok: false, metrics: r.metrics, detail: `The tool call arguments were malformed: ${call.argumentsError}.` };
  }
  if (Number(call.arguments.slot) !== TOOL_PROBE.expectedSlot) {
    return { capability: 'tools', model, ok: false, metrics: r.metrics, detail: `The tool call had wrong arguments: ${JSON.stringify(call.arguments).slice(0, 120)} (expected slot ${TOOL_PROBE.expectedSlot}).` };
  }
  return { capability: 'tools', model, ok: true, metrics: r.metrics, detail: `Emitted ${call.name}(${JSON.stringify(call.arguments)}).` };
}

/** Grade a reply to VISION_PROBE: `ok` when the answer (with any `<think>` block removed) says "red". */
export function judgeVisionProbe(model: string, r: ChatResult): CapabilityCheck {
  const text = r.message.content.replace(/<think>[\s\S]*?<\/think>/g, '').trim();
  if (VISION_PROBE.expected.test(text)) {
    return { capability: 'vision', model, ok: true, metrics: r.metrics, detail: `Identified the test image colour: "${text.slice(0, 60)}".` };
  }
  return { capability: 'vision', model, ok: false, metrics: r.metrics, detail: `The model did not identify the red test image; it said: "${text.slice(0, 120)}"` };
}

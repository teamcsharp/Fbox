// TEMPORARY investigation file — deleted before hand-off.
import { it } from 'vitest';
import { z } from 'zod';
import { DEFAULT_POLICY_SETTINGS, DefaultPolicy, defineTool, ToolRegistry } from '@fm1box/tools';
import { OllamaProvider } from './providers/ollama';
import { AgentSession, type AgentEvent } from './session';
import { MemoryTaskStore } from './testing';
import type { FetchLike, RoleSlot } from './types';

const url = process.env.SCRATCH_URL ?? 'http://10.89.1.246:11434';
const model = process.env.SCRATCH_MODEL ?? 'hf.co/webAI-Official/TwIL-LM3-Pro:Q8_0';
const mode = (process.env.SCRATCH_MODE ?? 'structured') as 'structured' | 'native';
const goal = process.env.SCRATCH_GOAL ?? 'Read preset slot 3 with the preset_get tool, then tell me the name of that preset.';

it('scratch', async () => {
  const realFetch: FetchLike = async (u, init) => {
    if (u.endsWith('/api/chat') && process.env.SCRATCH_DUMP) console.log('REQUEST', String(init?.body).slice(0, 6000));
    return fetch(u, init);
  };
  const provider = new OllamaProvider({ id: 'x', baseUrl: url, fetch: realFetch });
  const registry = new ToolRegistry({ policy: new DefaultPolicy(() => DEFAULT_POLICY_SETTINGS) });
  registry.register(defineTool({
    name: 'preset.get', family: 'preset', version: '1.0.0', description: 'Read one preset slot of the FM-1 and return its name and algorithm.', permissions: ['project.read'], readOnly: true,
    input: z.object({ slot: z.number().int().min(0).max(127).describe('Preset slot number') }),
    handler: (i) => ({ slot: i.slot, name: 'Aurora Shimmer', algorithm: 'plate reverb' }),
  }));
  const slot: RoleSlot = { providerId: 'x', model, contextLimit: 4096, options: { temperature: 0 } };
  let raw = '';
  const session = AgentSession.create({
    tools: registry, store: new MemoryTaskStore(),
    emit: (ev: AgentEvent) => {
      if (ev.type === 'token') { raw += `${ev.channel[0]}:${ev.text}`; return; }
      if (ev.type === 'metrics' && ev.scope === 'model') { console.log('MODEL OUT>', raw, '| ft', ev.firstTokenMs, 'total', ev.totalMs, 'tps', ev.tokensPerSecond, 'ptok', ev.promptTokens, 'ctok', ev.completionTokens); raw = ''; return; }
      console.log('EVENT', JSON.stringify(ev).slice(0, 400));
    },
    acquireModel: async () => ({ provider, slot, release: () => undefined }),
    toolModeFor: () => mode,
  }, { goal });
  const t0 = performance.now();
  const task = await session.start();
  console.log('DONE', Math.round(performance.now() - t0), 'ms', task.status, JSON.stringify(task.final), JSON.stringify(task.metrics), JSON.stringify(task.blocker));
}, 600_000);

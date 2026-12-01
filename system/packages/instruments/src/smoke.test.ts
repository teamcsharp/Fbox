import { describe, expect, it } from 'vitest';
import { getHardwareProfile } from '@fm1box/project-model';
import { analyzeAudio } from './analysis';
import { compileGraph } from './compiler';
import { INSTRUMENT_TEMPLATES } from './patches';
import { renderPlan } from './render';

describe('smoke', () => {
  for (const t of INSTRUMENT_TEMPLATES) {
    it(t.id, () => {
      const g = t.build('g1');
      const r = compileGraph(g, { profile: getHardwareProfile('fm1') });
      console.log(t.id, JSON.stringify(r.findings.map((f) => `${f.severity}:${f.code}:${f.message}`)), r.resources && { ram: r.resources.ramBytes, flash: r.resources.flashBytes, ops: r.resources.opsPerSample }, r.plan?.segments.map((s) => `${s.scope}:${s.nodes.length}`));
      expect(r.plan).toBeTruthy();
      const t0 = performance.now();
      const buf = renderPlan(r.plan!, t.demo, { sampleData: { 0: { data: Float32Array.from({ length: 20000 }, (_, i) => Math.sin(i * 0.06) * Math.exp(-i / 6000)), rate: 44100 } } });
      const ms = performance.now() - t0;
      const a = analyzeAudio(buf);
      console.log(t.id, 'render ms', ms.toFixed(1), 'rt', ((t.demo.duration * 1000) / ms).toFixed(0), JSON.stringify({ ...a, onsets: a.onsets.slice(0, 8) }));
      expect(a.peak).toBeGreaterThan(0.01);
    });
  }
});

/**
 * Opt-in evidence run: analyse every firmware available locally and regenerate
 * `system/tests/results/firmware-matrix.json` + `docs/firmware-compatibility.md`.
 *
 *   node system/packages/anatomy/scripts/firmware-matrix.mjs        (sets FM1BOX_ANATOMY_MATRIX=1)
 *
 * Skipped in the default unit run: a cold run analyses ~60 releases (about 30-60 s on 4 workers); the persistent
 * cache in system/.cache/anatomy-matrix makes a re-run take a few seconds.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AnatomyService, discoverLocalCorpus } from './node.ts';
import { DISCOVERY_DIR, REPO_ROOT, SYSTEM_ROOT, WASM_PATH, createFakeHost, vendorRoot } from './test-helpers.ts';

const enabled = process.env.FM1BOX_ANATOMY_MATRIX === '1';
const vendor = vendorRoot();
const why = !enabled ? ' [SKIPPED: opt-in evidence run — set FM1BOX_ANATOMY_MATRIX=1 or run scripts/firmware-matrix.mjs]' : !vendor ? ' [SKIPPED: vendor/ is absent]' : !existsSync(WASM_PATH) ? ' [SKIPPED: fm1box_anatomy.wasm is not built]' : '';

describe('firmware capability matrix over the whole local corpus (evidence)', () => {
  it.skipIf(!!why)(`generates the matrix and renders docs/firmware-compatibility.md${why}`, async () => {
    const host = createFakeHost();
    // a persistent cache keeps re-runs fast: analyses are keyed by content hash
    const persistent = new AnatomyService({ ...host, cacheDir: (name: string) => { const d = join(SYSTEM_ROOT, '.cache', 'anatomy-matrix', name); mkdirSync(d, { recursive: true }); return d; } });
    const t0 = Date.now();
    try {
      const corpus = discoverLocalCorpus(vendor!, DISCOVERY_DIR);
      expect(corpus.targets.length).toBeGreaterThan(20);
      expect(corpus.catalogRows.length).toBeGreaterThan(500);
      const jsonPath = join(SYSTEM_ROOT, 'tests', 'results', 'firmware-matrix.json'), markdownPath = join(REPO_ROOT, 'docs', 'firmware-compatibility.md');
      const concurrency = process.env.FM1BOX_ANATOMY_WORKERS ? Number(process.env.FM1BOX_ANATOMY_WORKERS) : undefined;
      const m = await persistent.runMatrix(corpus, { jsonPath, markdownPath, concurrency, generator: '@fm1box/anatomy matrix evidence run (packages/anatomy/scripts/firmware-matrix.mjs)' });
      expect(m.totals.rows).toBe(m.rows.length);
      expect(m.totals.analysed).toBeGreaterThan(20);
      expect(m.totals.notDownloaded).toBeGreaterThan(100);
      for (const r of m.rows) {
        if (r.status === 'analysed') { expect(r.analysisKey).toBeTruthy(); expect(r.capabilities).toBeTruthy(); expect(r.entities!.total, r.id).toBeGreaterThan(0); }
        else if (r.status.startsWith('not-analysed')) { expect(r.analysisKey).toBeNull(); expect(r.capabilities).toBeNull(); expect(r.entities).toBeNull(); expect(r.disassembly).toBeNull(); }
        else expect(r.status).toBe('analysis-failed');
      }
      const stock = m.rows.filter((r) => r.firmwareId === 'mvave:fm-1-stock-firmware' && r.status === 'analysed');
      expect(stock.map((r) => r.version).sort()).toEqual(expect.arrayContaining(['V14', 'V15', 'V16']));
      for (const r of stock) { expect(r.package).toMatchObject({ parsed: true, crcOk: true }); expect(r.disassembly!.reachedPct).toBeGreaterThan(50); expect(r.capabilities!['full-source-import']).toBe('unavailable'); }
      const open = m.rows.find((r) => r.firmwareId === 'github:m-vave/fm1_open' && r.version === 'V14')!;
      expect(open).toMatchObject({ status: 'analysed', sourceAnalysed: true, world: 'official-sdk' });
      expect(open.capabilities).toMatchObject({ 'partial-source-sdk': 'available', 'full-source-import': 'unavailable', 'binary-inspection': 'available' });
      expect(m.rows.find((r) => r.firmwareId === 'github:zvenson/dinghy')!.capabilities!['full-source-import']).toBe('available');
      expect(m.totals.uiElements).toBeGreaterThan(1000);
      const md = readFileSync(markdownPath, 'utf8');
      expect(md).toContain('## Gap list');
      expect(md).toContain('## Catalogue releases not analysed');
      console.log(`[anatomy] matrix in ${Date.now() - t0} ms: ${m.totals.rows} rows — ${m.totals.analysed} analysed (${m.totals.withSource} with source, ${m.totals.withBinary} with a package), ${m.totals.failed} failed, ${m.totals.notDownloaded} not downloaded, ${m.totals.linkOnly} link-only; ${m.totals.uiElements} UI elements, ${m.totals.uiConvertible} convertible`);
    } finally { await persistent.dispose(); host.cleanup(); }
  }, 30 * 60_000);
});

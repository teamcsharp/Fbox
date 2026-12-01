import { describe, expect, it } from 'vitest';
import { DocIndex, chunkText, hashText, tokenize } from './retrieval';

const MANUAL = `# FM-1 Manual

Intro text about the pedal.

## MIDI

The FM-1 receives program change messages on channel 1 by default.
Set the channel with the global menu.

### Clock

MIDI clock sync drives the delay tempo.

## Display

The OLED display is 128x64 pixels, driven over SPI.
`;

describe('chunking and tokenizing', () => {
  it('splits markdown at headings and records 1-based line ranges and heading trails', () => {
    const chunks = chunkText('docs/manual.md', MANUAL);
    expect(chunks.map((c) => c.title)).toEqual(['FM-1 Manual', 'FM-1 Manual > MIDI', 'FM-1 Manual > MIDI > Clock', 'FM-1 Manual > Display']);
    const midi = chunks[1]!;
    expect(midi.startLine).toBe(5);
    expect(midi.endLine).toBe(8);
    const lines = MANUAL.split('\n');
    expect(lines.slice(midi.startLine - 1, midi.endLine).join('\n')).toBe(midi.text);
    expect(chunks[3]!.text).toContain('128x64');
  });

  it('splits long source files into bounded line windows that cover every line once', () => {
    const src = Array.from({ length: 400 }, (_, i) => (i % 25 === 24 ? '' : `static int value_${i} = compute_gain(${i});`)).join('\n');
    const chunks = chunkText('src/dsp.c', src);
    expect(chunks.length).toBeGreaterThan(8);
    for (const c of chunks) {
      expect(c.endLine - c.startLine).toBeLessThan(60);
      expect(c.text.length).toBeLessThan(1700);
      expect(c.title).toBe('dsp.c');
    }
    for (let i = 1; i < chunks.length; i++) expect(chunks[i]!.startLine).toBeGreaterThan(chunks[i - 1]!.endLine);
  });

  it('tokenizes identifiers whole and by their parts', () => {
    expect(tokenize('setMidiChannel(midi_clock_div)')).toEqual(['setmidichannel', 'set', 'midi', 'channel', 'midi_clock_div', 'midi', 'clock', 'div']);
    expect(hashText('abc')).toBe(hashText('abc'));
    expect(hashText('abc')).not.toBe(hashText('abd'));
  });
});

describe('DocIndex', () => {
  it('finds passages with path and line range, honours scope, and ranks titles higher', () => {
    const index = new DocIndex();
    index.upsert({ path: 'docs/manual.md', text: MANUAL, scope: 'docs' });
    index.upsert({ path: 'src/midi.c', text: 'void setMidiChannel(int channel) {\n  midi_channel = channel;\n}\n', scope: 'source' });
    expect(index.search('program change messages', { k: 3 })[0]).toMatchObject({ path: 'docs/manual.md', title: 'FM-1 Manual > MIDI', startLine: 5, endLine: 8, scope: 'docs' });
    const hits = index.search('midi channel', { k: 3 });
    expect(hits.map((h) => h.path).sort()).toEqual(['docs/manual.md', 'docs/manual.md', 'src/midi.c']);
    expect(index.search('midi channel', { scope: 'source' }).map((h) => h.path)).toEqual(['src/midi.c']);
    expect(index.search('midi channel', { scope: 'docs/' }).every((h) => h.path.startsWith('docs/'))).toBe(true);
    expect(index.search('display resolution pixels')[0]!.title).toBe('FM-1 Manual > Display');
    expect(index.search('setMidi')[0]!.path).toBe('src/midi.c'); // prefix + camelCase parts
    expect(index.search('zzzunknownterm')).toEqual([]);
    expect(index.search('   ')).toEqual([]);
  });

  it('invalidates incrementally by content hash', () => {
    const index = new DocIndex();
    expect(index.upsert({ path: 'a.md', text: '# A\n\nalpha bravo' })).toEqual({ changed: true, chunks: 1 });
    index.snapshot();
    expect(index.upsert({ path: 'a.md', text: '# A\n\nalpha bravo' })).toEqual({ changed: false, chunks: 1 });
    expect(index.dirty).toBe(false);
    expect(index.isCurrent('a.md', hashText('# A\n\nalpha bravo'))).toBe(true);
    expect(index.upsert({ path: 'a.md', text: '# A\n\ncharlie delta' }).changed).toBe(true);
    expect(index.dirty).toBe(true);
    expect(index.search('alpha')).toEqual([]);
    expect(index.search('charlie')).toHaveLength(1);
    expect(index.remove('a.md')).toBe(true);
    expect(index.search('charlie')).toEqual([]);
    expect(index.stats()).toMatchObject({ docs: 0, chunks: 0 });
  });

  it('round-trips through a JSON snapshot and stays editable afterwards', () => {
    const index = new DocIndex();
    index.upsert({ path: 'docs/manual.md', text: MANUAL });
    index.upsert({ path: 'gone.md', text: '# Gone\n\nobsolete text' });
    index.remove('gone.md');
    const restored = DocIndex.restore(JSON.parse(JSON.stringify(index.snapshot())));
    expect(restored.stats()).toEqual(index.stats());
    expect(restored.search('oled spi')[0]).toMatchObject({ path: 'docs/manual.md', title: 'FM-1 Manual > Display' });
    expect(restored.search('obsolete')).toEqual([]);
    expect(restored.upsert({ path: 'docs/manual.md', text: MANUAL }).changed).toBe(false);
    restored.upsert({ path: 'new.md', text: '# New\n\nfresh zebra content' });
    expect(restored.search('zebra')[0]!.path).toBe('new.md');
    expect(restored.search('clock tempo')[0]!.startLine).toBe(10);
  });

  it('reranks BM25 candidates with embeddings and caches chunk vectors', async () => {
    const index = new DocIndex();
    index.upsert({ path: 'a.md', text: '# Tempo\n\nThe tempo knob sets tempo tempo tempo in beats per minute.' });
    index.upsert({ path: 'b.md', text: '# Sync\n\nExternal clock sets the tempo of the delay line.' });
    expect(index.search('tempo')[0]!.path).toBe('a.md');
    let calls = 0;
    let embedded = 0;
    // Toy embedding: a "sync" axis and a "knob" axis. The query is about sync.
    const embed = async (texts: string[]) => { calls++; embedded += texts.length; return texts.map((t) => [/clock|sync/i.test(t) ? 1 : 0, /knob/i.test(t) ? 1 : 0, 0.1]); };
    const hits = await index.searchReranked('tempo from external sync', { k: 2, embed, model: 'e1' });
    expect(hits.map((h) => h.path)).toEqual(['b.md', 'a.md']);
    expect(embedded).toBe(3);
    await index.searchReranked('tempo from external sync', { k: 2, embed, model: 'e1' });
    expect(embedded).toBe(4); // only the query is embedded again
    await index.searchReranked('tempo from external sync', { k: 2, embed, model: 'e2' });
    expect(embedded).toBe(7); // a different embedding model invalidates cached vectors
    expect(calls).toBe(3);
    expect(index.stats().vectors).toBe(2);
  });

  it('searches ~5k chunks in well under 100 ms (measured)', () => {
    const subjects = ['oscillator', 'envelope', 'filter', 'delay', 'reverb', 'midi', 'display', 'encoder', 'footswitch', 'preset', 'bootloader', 'flash', 'codec', 'clock', 'usb', 'expression', 'tuner', 'looper', 'chorus', 'compressor'];
    const verbs = ['configures', 'reads', 'writes', 'scales', 'clamps', 'initialises', 'updates', 'smooths', 'triggers', 'resets'];
    const nouns = ['register', 'buffer', 'coefficient', 'parameter', 'interrupt', 'sample', 'frame', 'table', 'pointer', 'threshold'];
    let seed = 12345;
    const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
    const index = new DocIndex();
    const t0 = performance.now();
    for (let d = 0; d < 250; d++) {
      const parts: string[] = [`# Module ${d}`];
      for (let s = 0; s < 20; s++) {
        const subject = subjects[rnd(subjects.length)]!;
        parts.push(`## ${subject} section ${d}_${s}`);
        const lines: string[] = [];
        for (let l = 0; l < 9; l++) lines.push(`The ${subject} ${verbs[rnd(10)]} the ${nouns[rnd(10)]} for ${subjects[rnd(subjects.length)]} using ${subject}_${nouns[rnd(10)]}_${rnd(500)} and setGain${rnd(90)}Value.`);
        parts.push(lines.join('\n'));
      }
      index.upsert({ path: `docs/module-${d}.md`, text: parts.join('\n\n'), scope: d % 2 ? 'docs' : 'source' });
    }
    const buildMs = performance.now() - t0;
    const { chunks } = index.stats();
    expect(chunks).toBeGreaterThanOrEqual(5000);

    const queries = ['midi clock interrupt', 'how does the delay buffer scale', 'filter coefficient table', 'footswitch triggers preset', 'bootloader flash register', 'display frame pointer', 'setGain42Value', 'envelope threshold smoothing', 'usb codec sample', 'expression pedal parameter'];
    for (const q of queries) index.search(q); // warm up
    const times: number[] = [];
    for (let round = 0; round < 5; round++) {
      for (const q of queries) {
        const s = performance.now();
        const hits = index.search(q, { k: 8, scope: round % 2 ? 'docs' : undefined });
        times.push(performance.now() - s);
        expect(hits.length).toBeGreaterThan(0);
        expect(hits.length).toBeLessThanOrEqual(8);
      }
    }
    times.sort((a, b) => a - b);
    const p50 = times[Math.floor(times.length / 2)]!;
    const max = times[times.length - 1]!;
    console.info(`[retrieval] ${chunks} chunks: build ${buildMs.toFixed(0)} ms, search p50 ${p50.toFixed(2)} ms, max ${max.toFixed(2)} ms over ${times.length} queries`);
    expect(max).toBeLessThan(100);

    const snap = JSON.stringify(index.snapshot());
    const r0 = performance.now();
    const restored = DocIndex.restore(JSON.parse(snap));
    console.info(`[retrieval] snapshot ${(snap.length / 1e6).toFixed(1)} MB, restore ${(performance.now() - r0).toFixed(0)} ms`);
    expect(restored.search('midi clock interrupt')[0]).toEqual(index.search('midi clock interrupt')[0]);
  });
});

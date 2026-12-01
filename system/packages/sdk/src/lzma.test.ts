import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { crc32, lzmaDecodeRaw, LzmaError, sha1 } from './lzma';

// Fixtures: produced once with CPython's `lzma` module (liblzma), raw LZMA1:
//   lzma.compress(data, format=lzma.FORMAT_RAW,
//                 filters=[{'id': lzma.FILTER_LZMA1, 'dict_size': D, 'lc': LC, 'lp': LP, 'pb': PB}])
// liblzma always terminates such a stream with the end marker.
// props = (pb * 5 + lp) * 9 + lc.

interface Fixture {
  props: number;
  dictSize: number;
  size: number;
  sha1: string;
  lzma: string;
}

const TEXT_PLAIN =
  'The quick brown fox jumps over the lazy dog. '.repeat(12) +
  'Pack my box with five dozen liquor jugs! '.repeat(9) +
  'the lazy dog jumps back; '.repeat(7);

/** 3252 bytes of text with repeats; lc=3 lp=0 pb=2, 64 KiB dictionary. */
const TEXT: Fixture = {
  props: 93,
  dictSize: 65536,
  size: 3252,
  sha1: 'b6ff1b9a8b3ee9fa5b0f43b3ffb245e272d13c32',
  lzma:
    'ACoaCKIDJWbxS3jFogX/LubZ0iAarTT44h3oQTb63AZpuzzkEDQnCeuzZuPtN5jtkpxN8Nevhmip4SJJRA11if5dMKFcSv4tMYxNjKJ0KhFwS+Cc' +
    'HaWir1yvmK4gDkrDwIhNrGUteqgpHW8KHp1muLNITZPr0XzdRp1Y1F8//npRrA==',
};

/** The same text with lc=0 lp=2 pb=0 and the minimum 4 KiB dictionary. */
const TEXT_LC0_LP2_PB0: Fixture = {
  props: 18,
  dictSize: 4096,
  size: 3252,
  sha1: 'b6ff1b9a8b3ee9fa5b0f43b3ffb245e272d13c32',
  lzma:
    'ACoa2dR0RO8pRtClfuS4ZIEJWYn+mQ7JesAuCfaxbTbbuzZJTMyB+hhgJYdoGgAdVAWMcw9u+wZfoNqo9tTqm94SD2jhKWQiq0t2lnBE1E3pICI5' +
    'M6GkEO3oPGGharS+pEX6ScJGzdRrG8N8zBtMJ/U/9Xs89j/stPBzuVvladH+Seup',
};

/** 100 KiB of zero bytes. */
const ZEROS: Fixture = {
  props: 93,
  dictSize: 1048576,
  size: 102400,
  sha1: '5a6918eebd9d635e8f632e3ef34e3792b1b5ec13',
  lzma:
    'AABv/f//o7f/Rz5IFXI5YVG4kijmo4YH+e7kHoLTL8U6PAFLsX7JiopNL6MN2X+m44wjEVPgWRjFdYrid/i2lH8MasDedElk4ulcU7IE2LspqRhx' +
    '///4wEAA',
};

/** Zero bytes of input: the stream is the range coder preamble plus the end marker. */
const EMPTY: Fixture = {
  props: 93,
  dictSize: 65536,
  size: 0,
  sha1: 'da39a3ee5e6b4b0d3255bfef95601890afd80709',
  lzma: 'AIP/+///wAAAAA==',
};

/** 300 random bytes; lc=4 lp=0 pb=4. Incompressible, so almost entirely literals. */
const RANDOM: Fixture = {
  props: 184,
  dictSize: 65536,
  size: 300,
  sha1: '3dfdd59bd80377a4285ee06b215a7147eab117d7',
  lzma:
    'ABI52uPxMOUFLma4Nu3rBMFZgnTuzcom6oVWCRU/QxzpygedMh5tlS3ELF+5iKzXxNWvWWoU0iAEq+YzpcjFUolX0hy4ehIzPUi62N1FE6eKZtJi' +
    'q++V/prkeA0F6F/byvhP1pM0p3cEn/Swm6kgH0Mukks8au/atxpS5lePicEQvHS6IcD8rBcqimApv1obD23eFGDCmxS2PTht/AeQHvLzEYwi0jUE' +
    '1GifskK23vol9lMJm8CYIDiGrzJzW1+wQ4g7SmM4TLqfabUqEQ2buV6HHUPKNOeO+tnZrtSQujL+cokixWbUAfpZOA7QILcru1kFeaK5U8pZq3NE' +
    '/qL2BKzXIQaVghrKZ6iTfH1j2pnMt+Qk3cx0e+cosu3EzaSBSPM2lVT7iaBZG0JskulB6XYruJbxftukys6bBXAylOl2++A0DtiDUEAz+H//9T5A' +
    'AA==',
};
const RANDOM_PLAIN =
  'JOf3PyY7MSr+/xHk7RU6I1L04gnTdNcsn6kYTcgq3ImbjvWlVJmN19e4QGXrd5yUlhuCXYxwB7i7RE/03S7jbAhmn1ctTn0eJ4H2YKHvUq2oZd4u' +
  'NYIs4ahFp2fdadg74dCLlCCJ/OhI6Xb7CzlQHZ7VFIfB9Nz5rsnL77WQUocxVRpTtHiSHXE+QYaSczbytLBzPEAaLZ80HnzrBagybb8TrJf78xbe' +
  '8FK0Vqh62JJ8VrzkI5jkLzzPGBdJEIh9TQpyxbLwiOyIcIiFewluMW4/PMdlrF/WP+eCzlPSIFpLFDle0MjiyghDBIZIvU1aYyVC16tCfw/QFNkz' +
  'uWkb/9PWVIrkVPBAyHr4hGGQ80doctCYipBid81ttJ8gEQPpHYMCW3yrrkeKHIcv';

const b64 = (s: string): Uint8Array => new Uint8Array(Buffer.from(s, 'base64'));
const hex = (b: Uint8Array): string => Buffer.from(b).toString('hex');
const ascii = (s: string): Uint8Array => new Uint8Array(Buffer.from(s, 'latin1'));

function decode(f: Fixture, extra: { outSize?: number; maxOutSize?: number } = {}): Uint8Array {
  return lzmaDecodeRaw(b64(f.lzma), { props: f.props, dictSize: f.dictSize, ...extra });
}

/** Run `fn` and return the LzmaError code it throws; fails the test if it does not throw one. */
function codeOf(fn: () => unknown): string {
  try {
    fn();
  } catch (error) {
    if (error instanceof LzmaError) return error.code;
    throw error;
  }
  throw new Error('expected an LzmaError, but nothing was thrown');
}

/** Deterministic PRNG (mulberry32) so the fuzz cases are reproducible. */
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('lzmaDecodeRaw', () => {
  it('decodes text with repeats, with and without a known size', () => {
    const expected = ascii(TEXT_PLAIN.repeat(3));
    expect(expected.length).toBe(TEXT.size);

    const unknown = decode(TEXT);
    expect(unknown.length).toBe(TEXT.size);
    expect(Buffer.from(unknown).equals(Buffer.from(expected))).toBe(true);

    const known = decode(TEXT, { outSize: TEXT.size });
    expect(known.length).toBe(TEXT.size);
    expect(hex(sha1(known))).toBe(TEXT.sha1);
  });

  it('honours lc / lp / pb from the properties byte', () => {
    const out = decode(TEXT_LC0_LP2_PB0);
    expect(out.length).toBe(TEXT_LC0_LP2_PB0.size);
    expect(hex(sha1(out))).toBe(TEXT_LC0_LP2_PB0.sha1);
    // The same stream read with the wrong properties must not pass for the right data.
    let wrong: Uint8Array | null = null;
    try {
      wrong = lzmaDecodeRaw(b64(TEXT_LC0_LP2_PB0.lzma), { props: 93, dictSize: 4096, maxOutSize: 1 << 20 });
    } catch (error) {
      expect(error).toBeInstanceOf(LzmaError);
    }
    if (wrong !== null) expect(hex(sha1(wrong))).not.toBe(TEXT_LC0_LP2_PB0.sha1);
  });

  it('decodes a 100 KiB run of zeros (overlapping matches, output growth)', () => {
    const out = decode(ZEROS);
    expect(out.length).toBe(102400);
    expect(out.every((v) => v === 0)).toBe(true);
    expect(hex(sha1(out))).toBe(ZEROS.sha1);
    expect(hex(sha1(decode(ZEROS, { outSize: ZEROS.size })))).toBe(ZEROS.sha1);
  });

  it('decodes an empty stream', () => {
    expect(decode(EMPTY).length).toBe(0);
    expect(decode(EMPTY, { outSize: 0 }).length).toBe(0);
  });

  it('decodes incompressible data', () => {
    const out = decode(RANDOM);
    expect(Buffer.from(out).equals(Buffer.from(b64(RANDOM_PLAIN)))).toBe(true);
    expect(hex(sha1(out))).toBe(RANDOM.sha1);
  });

  it('reports progress with the final totals', () => {
    const calls: Array<[number, number]> = [];
    const input = b64(ZEROS.lzma);
    lzmaDecodeRaw(input, { props: ZEROS.props, dictSize: ZEROS.dictSize, onProgress: (o, i) => calls.push([o, i]) });
    expect(calls.length).toBeGreaterThan(0);
    expect(calls[calls.length - 1][0]).toBe(ZEROS.size);
    expect(calls[calls.length - 1][1]).toBeLessThanOrEqual(input.length);
    for (let k = 1; k < calls.length; k++) expect(calls[k][0]).toBeGreaterThanOrEqual(calls[k - 1][0]);
  });

  it('enforces maxOutSize when the size is unknown', () => {
    expect(codeOf(() => decode(ZEROS, { maxOutSize: 1000 }))).toBe('too_large');
    expect(codeOf(() => decode(ZEROS, { maxOutSize: ZEROS.size - 1 }))).toBe('too_large');
    expect(decode(ZEROS, { maxOutSize: ZEROS.size }).length).toBe(ZEROS.size);
  });

  it('rejects invalid parameters', () => {
    const input = b64(TEXT.lzma);
    expect(codeOf(() => lzmaDecodeRaw(input, { props: 225, dictSize: 65536 }))).toBe('bad_props');
    expect(codeOf(() => lzmaDecodeRaw(input, { props: -1, dictSize: 65536 }))).toBe('bad_props');
    expect(codeOf(() => lzmaDecodeRaw(input, { props: 93, dictSize: -5 }))).toBe('bad_props');
    expect(codeOf(() => lzmaDecodeRaw(input, { props: 93, dictSize: 65536, outSize: 1.5 }))).toBe('bad_props');
    expect(codeOf(() => lzmaDecodeRaw(input, { props: 93, dictSize: 65536, outSize: 2 ** 32 }))).toBe('too_large');
  });

  it('throws `truncated` when the input ends before a known size is reached', () => {
    const input = b64(TEXT.lzma);
    const half = input.subarray(0, input.length >> 1);
    expect(codeOf(() => lzmaDecodeRaw(half, { props: TEXT.props, dictSize: TEXT.dictSize, outSize: TEXT.size }))).toBe(
      'truncated',
    );
    for (const n of [0, 1, 4]) {
      expect(codeOf(() => lzmaDecodeRaw(input.subarray(0, n), { props: 93, dictSize: 65536 }))).toBe('truncated');
      expect(codeOf(() => lzmaDecodeRaw(input.subarray(0, n), { props: 93, dictSize: 65536, outSize: 10 }))).toBe(
        'truncated',
      );
    }
  });

  it('stops cleanly at input exhaustion when the size is unknown: every cut yields a prefix', () => {
    const input = b64(TEXT.lzma);
    const expected = Buffer.from(decode(TEXT));
    let previous = 0;
    for (let n = 5; n <= input.length; n++) {
      let out: Uint8Array;
      try {
        out = lzmaDecodeRaw(input.subarray(0, n), { props: TEXT.props, dictSize: TEXT.dictSize });
      } catch (error) {
        // Only a cut inside the last byte of the end marker may be reported instead of tolerated.
        expect(error).toBeInstanceOf(LzmaError);
        expect((error as LzmaError).code).toBe('truncated');
        expect(n).toBeGreaterThan(input.length - 6);
        continue;
      }
      expect(out.length).toBeGreaterThanOrEqual(previous);
      expect(out.length).toBeLessThanOrEqual(expected.length);
      expect(Buffer.from(out).equals(expected.subarray(0, out.length))).toBe(true);
      previous = out.length;
    }
    expect(previous).toBe(expected.length);
  });

  it('throws `corrupt` on streams that cannot be valid', () => {
    const base = { props: 93, dictSize: 65536 };
    // First byte of a range-coded stream is always zero.
    const badStart = b64(TEXT.lzma);
    badStart[0] = 1;
    expect(codeOf(() => lzmaDecodeRaw(badStart, base))).toBe('corrupt');
    // Range coder preamble with code == range.
    expect(codeOf(() => lzmaDecodeRaw(new Uint8Array([0, 255, 255, 255, 255, 0, 0, 0]), base))).toBe('corrupt');
    // First symbol is a repeated match although nothing has been output yet.
    expect(codeOf(() => lzmaDecodeRaw(new Uint8Array([0, 255, 255, 255, 254, 0, 0, 0, 0, 0, 0, 0]), base))).toBe(
      'corrupt',
    );
    // First symbol is a match with distance 1 although nothing has been output yet.
    expect(codeOf(() => lzmaDecodeRaw(new Uint8Array([0, 128, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]), base))).toBe(
      'corrupt',
    );
    // The stream ends (end marker) before or after the size the caller insists on.
    expect(codeOf(() => decode(TEXT, { outSize: TEXT.size + 1 }))).toBe('corrupt');
    expect(codeOf(() => decode(ZEROS, { outSize: ZEROS.size - 1 }))).toBe('corrupt');
    // Garbage after the end marker's distance bits leaves the range coder dirty.
    const dirty = b64(EMPTY.lzma);
    dirty[dirty.length - 1] ^= 0x55;
    dirty[dirty.length - 2] ^= 0x55;
    let dirtyResult = 'accepted';
    try {
      lzmaDecodeRaw(dirty, base);
    } catch (error) {
      dirtyResult = (error as LzmaError).code;
    }
    expect(dirtyResult).not.toBe('accepted');
  });

  it('never hangs or reads out of bounds on damaged input (seeded fuzz)', () => {
    const random = prng(0x5eed1234);
    const fixtures = [TEXT, TEXT_LC0_LP2_PB0, ZEROS, EMPTY, RANDOM];
    let thrown = 0;
    let returned = 0;
    const attempt = (input: Uint8Array, props: number, dictSize: number, outSize: number | undefined): void => {
      try {
        const out = lzmaDecodeRaw(input, { props, dictSize, outSize, maxOutSize: 1 << 22 });
        expect(out).toBeInstanceOf(Uint8Array);
        if (outSize !== undefined) expect(out.length).toBe(outSize);
        else expect(out.length).toBeLessThanOrEqual(1 << 22);
        returned++;
      } catch (error) {
        expect(error).toBeInstanceOf(LzmaError);
        thrown++;
      }
    };
    // Damaged copies of real streams: bit flips, byte smashes, truncation.
    for (let round = 0; round < 600; round++) {
      const f = fixtures[round % fixtures.length];
      const input = b64(f.lzma);
      const hits = 1 + Math.floor(random() * 3);
      for (let h = 0; h < hits; h++) {
        const at = Math.floor(random() * input.length);
        input[at] = random() < 0.5 ? input[at] ^ (1 << Math.floor(random() * 8)) : Math.floor(random() * 256);
      }
      const cut = random() < 0.25 ? input.subarray(0, Math.floor(random() * (input.length + 1))) : input;
      attempt(cut, f.props, f.dictSize, round % 3 === 0 ? f.size : undefined);
    }
    // Pure noise under every valid lc / lp / pb combination.
    for (let props = 0; props < 225; props++) {
      const input = new Uint8Array(96);
      for (let i = 1; i < input.length; i++) input[i] = Math.floor(random() * 256);
      attempt(input, props, 4096 << (props % 8), props % 2 === 0 ? 512 : undefined);
    }
    expect(thrown + returned).toBe(600 + 225);
    expect(thrown).toBeGreaterThan(0);
  });
});

describe('sha1', () => {
  it('matches the FIPS 180 test vectors', () => {
    expect(hex(sha1(new Uint8Array(0)))).toBe('da39a3ee5e6b4b0d3255bfef95601890afd80709');
    expect(hex(sha1(ascii('abc')))).toBe('a9993e364706816aba3e25717850c26c9cd0d89d');
    expect(hex(sha1(ascii('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq')))).toBe(
      '84983e441c3bd26ebaae4aa1f95129e5e54670f1',
    );
    expect(hex(sha1(ascii('a'.repeat(1_000_000))))).toBe('34aa973cd4c4daa4f61eeb2bdbad27316534016f');
  });

  it('agrees with node:crypto across every padding boundary and on views with an offset', () => {
    const random = prng(7);
    const pool = new Uint8Array(4096);
    for (let i = 0; i < pool.length; i++) pool[i] = Math.floor(random() * 256);
    for (let n = 0; n <= 200; n++) {
      const view = pool.subarray(n, n + n);
      expect(hex(sha1(view))).toBe(createHash('sha1').update(view).digest('hex'));
    }
    expect(hex(sha1(pool))).toBe(createHash('sha1').update(pool).digest('hex'));
  });
});

describe('crc32', () => {
  it('matches the standard check values', () => {
    expect(crc32(new Uint8Array(0))).toBe(0);
    expect(crc32(ascii('123456789'))).toBe(0xcbf43926);
    expect(crc32(ascii('The quick brown fox jumps over the lazy dog'))).toBe(0x414fa339);
    expect(crc32(new Uint8Array(32))).toBe(0x190a55ad);
  });

  it('honours start and end, clamped to the buffer', () => {
    const bytes = ascii('xx123456789yy');
    expect(crc32(bytes, 2, 11)).toBe(0xcbf43926);
    expect(crc32(bytes, 2)).toBe(crc32(ascii('123456789yy')));
    expect(crc32(bytes, 11, 2)).toBe(0);
    expect(crc32(bytes, 0, 1000)).toBe(crc32(bytes));
  });
});

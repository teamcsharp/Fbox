/**
 * Pure TypeScript raw LZMA1 decoder plus the two small digests the Inno Setup
 * extractor needs (SHA-1 and CRC-32).
 *
 * No `node:` imports, no DOM, no dependencies: this module must stay loadable
 * from every environment the SDK runs in.
 *
 * "Raw" means the bare range-coded stream: no 13-byte `.lzma` header, no
 * container. The caller supplies the properties byte and the dictionary size,
 * which every container stores in its own way.
 */

/**
 * Reason a decode failed: `bad_props` (invalid properties byte, dictionary size or size limits), `truncated`
 * (input ended early), `corrupt` (the stream does not decode) or `too_large` (output over the limit or unallocatable).
 */
export type LzmaErrorCode = 'bad_props' | 'truncated' | 'corrupt' | 'too_large';

/** Thrown by `lzmaDecodeRaw`; `code` says why. */
export class LzmaError extends Error {
  readonly code: LzmaErrorCode;

  constructor(code: LzmaErrorCode, message: string) {
    super(message);
    this.name = 'LzmaError';
    this.code = code;
  }
}

/** Stream parameters and limits for `lzmaDecodeRaw`. */
export interface LzmaDecodeOptions {
  /** LZMA properties byte: `(pb * 5 + lp) * 9 + lc`. */
  props: number;
  /** Dictionary size in bytes. Matches reaching further back are rejected as corrupt. */
  dictSize: number;
  /**
   * Exact uncompressed size, when known. The output is preallocated and
   * decoding stops as soon as it is full (a trailing end marker is not
   * required and not consumed). When omitted, decoding runs until the end
   * marker or until the input is exhausted, whichever comes first.
   */
  outSize?: number;
  /** Upper bound for the output when `outSize` is unknown (default and maximum: 2 GiB - 2). */
  maxOutSize?: number;
  /** Called every few MiB of output with the bytes produced and consumed so far. */
  onProgress?: (outBytes: number, inBytes: number) => void;
}

/** Largest output this decoder produces; keeps every position a 31-bit integer. */
const MAX_OUT = 0x7ffffffe;
const PROGRESS_STEP = 4 << 20;

// Probability table layout (one Uint16Array, 11-bit probabilities).
const IS_MATCH = 0; //        [state << 4 | posState]   12 * 16
const IS_REP = 192; //        [state]                   12
const IS_REP_G0 = 204; //     [state]                   12
const IS_REP_G1 = 216; //     [state]                   12
const IS_REP_G2 = 228; //     [state]                   12
const IS_REP0_LONG = 240; //  [state << 4 | posState]   12 * 16
const POS_SLOT = 432; //      [lenState << 6 | tree]    4 * 64
const SPEC_POS = 688; //      [dist - posSlot + tree]   115
const ALIGN = 803; //         [tree]                    16
const LEN = 819; //           choice, choice2, low[16][8], mid[16][8], high[256]
const REP_LEN = 1333; //      same shape as LEN (514 entries)
const LITERAL = 1847; //      [0x300 << (lc + lp)]

function alloc(size: number): Uint8Array {
  try {
    return new Uint8Array(size);
  } catch {
    throw new LzmaError('too_large', `cannot allocate ${size} bytes for LZMA output`);
  }
}

/**
 * Decode a raw LZMA1 stream.
 *
 * Termination rules:
 * - `outSize` given: returns exactly `outSize` bytes; throws `truncated` when
 *   the input ends first and `corrupt` when the stream ends (end marker) or
 *   overshoots before/after that size.
 * - `outSize` omitted: returns everything decoded up to the end marker, or up
 *   to the last complete symbol that could be decoded without reading past the
 *   end of the input (the same rule liblzma applies to raw streams).
 *
 * Corrupt input can never make this function loop forever or touch memory out
 * of bounds: every symbol consumes range, every normalisation is bounds
 * checked, and every match distance is validated against the output produced
 * so far. Corruption that still forms a syntactically valid stream yields
 * garbage, which is why callers verify a checksum afterwards.
 */
export function lzmaDecodeRaw(input: Uint8Array, opts: LzmaDecodeOptions): Uint8Array {
  const props = opts.props;
  if (!Number.isInteger(props) || props < 0 || props >= 9 * 5 * 5) {
    throw new LzmaError('bad_props', `invalid LZMA properties byte: ${props}`);
  }
  const lc = props % 9;
  const lp = ((props / 9) | 0) % 5;
  const pb = (props / 45) | 0;
  const dictSize = opts.dictSize;
  if (!Number.isInteger(dictSize) || dictSize < 0 || dictSize > 0xffffffff) {
    throw new LzmaError('bad_props', `invalid LZMA dictionary size: ${dictSize}`);
  }
  // Decoders treat anything below 4 KiB as 4 KiB; positions never exceed MAX_OUT.
  const dictLimit = Math.min(Math.max(dictSize, 4096), MAX_OUT + 1);

  const fixed = opts.outSize !== undefined;
  let maxOut = MAX_OUT;
  if (fixed) {
    const outSize = opts.outSize as number;
    if (!Number.isInteger(outSize) || outSize < 0) {
      throw new LzmaError('bad_props', `invalid LZMA output size: ${outSize}`);
    }
    if (outSize > MAX_OUT) throw new LzmaError('too_large', `LZMA output of ${outSize} bytes is too large`);
    if (outSize === 0) return new Uint8Array(0);
  } else if (opts.maxOutSize !== undefined) {
    const limit = opts.maxOutSize;
    if (!Number.isInteger(limit) || limit < 0) {
      throw new LzmaError('bad_props', `invalid LZMA output limit: ${limit}`);
    }
    maxOut = Math.min(limit, MAX_OUT);
  }
  const onProgress = opts.onProgress;

  const inLen = input.length;
  if (inLen < 5) throw new LzmaError('truncated', 'LZMA stream is shorter than its 5-byte range coder preamble');
  if (input[0] !== 0) throw new LzmaError('corrupt', 'LZMA stream does not start with a zero byte');
  // The range coder state is kept in int32 form; comparisons go through `>>> 0`.
  let range = -1;
  let code = (input[1] << 24) | (input[2] << 16) | (input[3] << 8) | input[4];
  if (code === -1) throw new LzmaError('corrupt', 'LZMA range coder preamble is invalid');
  let inPos = 5;

  const probs = new Uint16Array(LITERAL + (0x300 << (lc + lp)));
  probs.fill(1024);

  // In unknown-size mode one spare byte beyond maxOut lets "exactly maxOut
  // bytes followed by the end marker" succeed while anything larger fails.
  let cap = fixed ? (opts.outSize as number) : Math.min(maxOut + 1, Math.max(65536, inLen * 4));
  let out = alloc(cap);
  // softLimit <= cap; crossing it runs the slow path (progress / grow / finish).
  let softLimit = onProgress !== undefined ? Math.min(cap, PROGRESS_STEP) : cap;

  const pbMask = (1 << pb) - 1;
  const lpMask = (1 << lp) - 1;
  const lcShift = 8 - lc;

  let pos = 0;
  let state = 0;
  let rep0 = 0;
  let rep1 = 0;
  let rep2 = 0;
  let rep3 = 0;
  let prob = 0;
  let bound = 0;
  let pi = 0;
  // 0 = running, 1 = end marker, 2 = input exhausted, 3 = output full (fixed size)
  let status = 0;

  // The range decoder is written out at every use: this loop decodes a few
  // hundred million bits for a large installer, so there are no helper calls,
  // no closures and no allocations in it. Normalisation is lazy (performed
  // before a bit is decoded), so a byte is only ever demanded when a decision
  // really depends on it.
  main: for (;;) {
    if (pos >= softLimit) {
      if (pos >= cap) {
        if (fixed) {
          status = 3;
          break;
        }
        if (pos > maxOut) throw new LzmaError('too_large', `LZMA output exceeds ${maxOut} bytes`);
        const grown = alloc(Math.min(maxOut + 1, cap * 2));
        grown.set(out);
        out = grown;
        cap = grown.length;
      }
      if (onProgress !== undefined) {
        onProgress(pos, inPos);
        softLimit = Math.min(cap, pos + PROGRESS_STEP);
      } else {
        softLimit = cap;
      }
    }

    const posState = pos & pbMask;

    pi = IS_MATCH + (state << 4) + posState;
    if (range >>> 24 === 0) {
      if (inPos >= inLen) {
        status = 2;
        break main;
      }
      range <<= 8;
      code = (code << 8) | input[inPos++];
    }
    prob = probs[pi];
    bound = Math.imul(range >>> 11, prob);
    if (code >>> 0 < bound >>> 0) {
      // ---- literal ----
      range = bound;
      probs[pi] = prob + ((2048 - prob) >>> 5);

      const prevByte = pos > 0 ? out[pos - 1] : 0;
      const litBase = LITERAL + 0x300 * (((pos & lpMask) << lc) + (prevByte >>> lcShift));
      let symbol = 1;
      if (state >= 7) {
        // After a match the literal is coded against the byte the match would
        // have produced next, for as long as the decoded bits agree with it.
        let matchByte = out[pos - rep0 - 1];
        do {
          const matchBit = (matchByte >>> 7) & 1;
          matchByte <<= 1;
          pi = litBase + ((1 + matchBit) << 8) + symbol;
          if (range >>> 24 === 0) {
            if (inPos >= inLen) {
              status = 2;
              break main;
            }
            range <<= 8;
            code = (code << 8) | input[inPos++];
          }
          prob = probs[pi];
          bound = Math.imul(range >>> 11, prob);
          if (code >>> 0 < bound >>> 0) {
            range = bound;
            probs[pi] = prob + ((2048 - prob) >>> 5);
            symbol <<= 1;
            if (matchBit !== 0) break;
          } else {
            range = (range - bound) | 0;
            code = (code - bound) | 0;
            probs[pi] = prob - (prob >>> 5);
            symbol = (symbol << 1) | 1;
            if (matchBit === 0) break;
          }
        } while (symbol < 0x100);
      }
      while (symbol < 0x100) {
        pi = litBase + symbol;
        if (range >>> 24 === 0) {
          if (inPos >= inLen) {
            status = 2;
            break main;
          }
          range <<= 8;
          code = (code << 8) | input[inPos++];
        }
        prob = probs[pi];
        bound = Math.imul(range >>> 11, prob);
        if (code >>> 0 < bound >>> 0) {
          range = bound;
          probs[pi] = prob + ((2048 - prob) >>> 5);
          symbol <<= 1;
        } else {
          range = (range - bound) | 0;
          code = (code - bound) | 0;
          probs[pi] = prob - (prob >>> 5);
          symbol = (symbol << 1) | 1;
        }
      }
      out[pos++] = symbol;
      state = state < 4 ? 0 : state < 10 ? state - 3 : state - 6;
      continue;
    }
    range = (range - bound) | 0;
    code = (code - bound) | 0;
    probs[pi] = prob - (prob >>> 5);

    // ---- match or rep ----
    let lenBase = 0;
    let simpleMatch = false;

    pi = IS_REP + state;
    if (range >>> 24 === 0) {
      if (inPos >= inLen) {
        status = 2;
        break main;
      }
      range <<= 8;
      code = (code << 8) | input[inPos++];
    }
    prob = probs[pi];
    bound = Math.imul(range >>> 11, prob);
    if (code >>> 0 < bound >>> 0) {
      range = bound;
      probs[pi] = prob + ((2048 - prob) >>> 5);
      // Simple match: length, then a new distance.
      rep3 = rep2;
      rep2 = rep1;
      rep1 = rep0;
      lenBase = LEN;
      simpleMatch = true;
      state = state < 7 ? 7 : 10;
    } else {
      range = (range - bound) | 0;
      code = (code - bound) | 0;
      probs[pi] = prob - (prob >>> 5);
      // A rep refers to earlier output; with none there is nothing to repeat.
      // (pos > 0 also guarantees rep0..rep3 < pos: they start at 0 and are
      // only ever replaced by distances validated against a smaller pos.)
      if (pos === 0) throw new LzmaError('corrupt', 'LZMA stream starts with a repeated match');

      pi = IS_REP_G0 + state;
      if (range >>> 24 === 0) {
        if (inPos >= inLen) {
          status = 2;
          break main;
        }
        range <<= 8;
        code = (code << 8) | input[inPos++];
      }
      prob = probs[pi];
      bound = Math.imul(range >>> 11, prob);
      if (code >>> 0 < bound >>> 0) {
        range = bound;
        probs[pi] = prob + ((2048 - prob) >>> 5);

        pi = IS_REP0_LONG + (state << 4) + posState;
        if (range >>> 24 === 0) {
          if (inPos >= inLen) {
            status = 2;
            break main;
          }
          range <<= 8;
          code = (code << 8) | input[inPos++];
        }
        prob = probs[pi];
        bound = Math.imul(range >>> 11, prob);
        if (code >>> 0 < bound >>> 0) {
          // Short rep: one byte from distance rep0.
          range = bound;
          probs[pi] = prob + ((2048 - prob) >>> 5);
          out[pos] = out[pos - rep0 - 1];
          pos++;
          state = state < 7 ? 9 : 11;
          continue;
        }
        range = (range - bound) | 0;
        code = (code - bound) | 0;
        probs[pi] = prob - (prob >>> 5);
      } else {
        range = (range - bound) | 0;
        code = (code - bound) | 0;
        probs[pi] = prob - (prob >>> 5);

        let dist = 0;
        pi = IS_REP_G1 + state;
        if (range >>> 24 === 0) {
          if (inPos >= inLen) {
            status = 2;
            break main;
          }
          range <<= 8;
          code = (code << 8) | input[inPos++];
        }
        prob = probs[pi];
        bound = Math.imul(range >>> 11, prob);
        if (code >>> 0 < bound >>> 0) {
          range = bound;
          probs[pi] = prob + ((2048 - prob) >>> 5);
          dist = rep1;
        } else {
          range = (range - bound) | 0;
          code = (code - bound) | 0;
          probs[pi] = prob - (prob >>> 5);

          pi = IS_REP_G2 + state;
          if (range >>> 24 === 0) {
            if (inPos >= inLen) {
              status = 2;
              break main;
            }
            range <<= 8;
            code = (code << 8) | input[inPos++];
          }
          prob = probs[pi];
          bound = Math.imul(range >>> 11, prob);
          if (code >>> 0 < bound >>> 0) {
            range = bound;
            probs[pi] = prob + ((2048 - prob) >>> 5);
            dist = rep2;
          } else {
            range = (range - bound) | 0;
            code = (code - bound) | 0;
            probs[pi] = prob - (prob >>> 5);
            dist = rep3;
            rep3 = rep2;
          }
          rep2 = rep1;
        }
        rep1 = rep0;
        rep0 = dist;
      }
      lenBase = REP_LEN;
      state = state < 7 ? 8 : 11;
    }

    // ---- length (stored minus 2) ----
    let treeBase = 0;
    let numBits = 3;
    let len = 0;
    pi = lenBase;
    if (range >>> 24 === 0) {
      if (inPos >= inLen) {
        status = 2;
        break main;
      }
      range <<= 8;
      code = (code << 8) | input[inPos++];
    }
    prob = probs[pi];
    bound = Math.imul(range >>> 11, prob);
    if (code >>> 0 < bound >>> 0) {
      range = bound;
      probs[pi] = prob + ((2048 - prob) >>> 5);
      treeBase = lenBase + 2 + (posState << 3);
    } else {
      range = (range - bound) | 0;
      code = (code - bound) | 0;
      probs[pi] = prob - (prob >>> 5);

      pi = lenBase + 1;
      if (range >>> 24 === 0) {
        if (inPos >= inLen) {
          status = 2;
          break main;
        }
        range <<= 8;
        code = (code << 8) | input[inPos++];
      }
      prob = probs[pi];
      bound = Math.imul(range >>> 11, prob);
      if (code >>> 0 < bound >>> 0) {
        range = bound;
        probs[pi] = prob + ((2048 - prob) >>> 5);
        treeBase = lenBase + 130 + (posState << 3);
        len = 8;
      } else {
        range = (range - bound) | 0;
        code = (code - bound) | 0;
        probs[pi] = prob - (prob >>> 5);
        treeBase = lenBase + 258;
        numBits = 8;
        len = 16;
      }
    }
    let m = 1;
    for (let i = numBits; i > 0; i--) {
      pi = treeBase + m;
      if (range >>> 24 === 0) {
        if (inPos >= inLen) {
          status = 2;
          break main;
        }
        range <<= 8;
        code = (code << 8) | input[inPos++];
      }
      prob = probs[pi];
      bound = Math.imul(range >>> 11, prob);
      if (code >>> 0 < bound >>> 0) {
        range = bound;
        probs[pi] = prob + ((2048 - prob) >>> 5);
        m <<= 1;
      } else {
        range = (range - bound) | 0;
        code = (code - bound) | 0;
        probs[pi] = prob - (prob >>> 5);
        m = (m << 1) | 1;
      }
    }
    len += m - (1 << numBits);

    if (simpleMatch) {
      // ---- distance ----
      treeBase = POS_SLOT + ((len < 4 ? len : 3) << 6);
      m = 1;
      for (let i = 6; i > 0; i--) {
        pi = treeBase + m;
        if (range >>> 24 === 0) {
          if (inPos >= inLen) {
            status = 2;
            break main;
          }
          range <<= 8;
          code = (code << 8) | input[inPos++];
        }
        prob = probs[pi];
        bound = Math.imul(range >>> 11, prob);
        if (code >>> 0 < bound >>> 0) {
          range = bound;
          probs[pi] = prob + ((2048 - prob) >>> 5);
          m <<= 1;
        } else {
          range = (range - bound) | 0;
          code = (code - bound) | 0;
          probs[pi] = prob - (prob >>> 5);
          m = (m << 1) | 1;
        }
      }
      const posSlot = m - 64;
      // int32 form of the unsigned 32-bit distance: negative means >= 2 GiB.
      let dist = posSlot;
      if (posSlot >= 4) {
        const numDirectBits = (posSlot >> 1) - 1;
        dist = (2 | (posSlot & 1)) << numDirectBits;
        if (posSlot < 14) {
          treeBase = SPEC_POS + dist - posSlot;
          numBits = numDirectBits;
        } else {
          // Fixed-probability bits. Relies on code < range (unsigned), which
          // holds for every valid stream; a corrupt one only decodes garbage.
          let direct = 0;
          for (let i = numDirectBits - 4; i > 0; i--) {
            if (range >>> 24 === 0) {
              if (inPos >= inLen) {
                status = 2;
                break main;
              }
              range <<= 8;
              code = (code << 8) | input[inPos++];
            }
            range >>>= 1;
            code = (code - range) | 0;
            const borrow = code >> 31;
            code = (code + (range & borrow)) | 0;
            direct = (direct << 1) + (borrow + 1);
          }
          dist = (dist + (direct << 4)) | 0;
          treeBase = ALIGN;
          numBits = 4;
        }
        // Reverse bit tree: least significant bit first.
        m = 1;
        for (let i = 0; i < numBits; i++) {
          pi = treeBase + m;
          if (range >>> 24 === 0) {
            if (inPos >= inLen) {
              status = 2;
              break main;
            }
            range <<= 8;
            code = (code << 8) | input[inPos++];
          }
          prob = probs[pi];
          bound = Math.imul(range >>> 11, prob);
          if (code >>> 0 < bound >>> 0) {
            range = bound;
            probs[pi] = prob + ((2048 - prob) >>> 5);
            m <<= 1;
          } else {
            range = (range - bound) | 0;
            code = (code - bound) | 0;
            probs[pi] = prob - (prob >>> 5);
            m = (m << 1) | 1;
            dist = (dist + (1 << i)) | 0;
          }
        }
      }
      if (dist === -1) {
        status = 1;
        break;
      }
      if (dist < 0 || dist >= pos || dist >= dictLimit) {
        throw new LzmaError(
          'corrupt',
          `LZMA match distance ${(dist >>> 0) + 1} reaches outside the ${pos} bytes decoded so far`,
        );
      }
      rep0 = dist;
    }

    // ---- copy ----
    len += 2;
    const end = pos + len;
    if (end > softLimit && end > cap) {
      if (fixed) throw new LzmaError('corrupt', `LZMA stream produces more than the expected ${cap} bytes`);
      if (end > maxOut) throw new LzmaError('too_large', `LZMA output exceeds ${maxOut} bytes`);
      let wanted = cap * 2;
      while (wanted < end) wanted *= 2;
      const grown = alloc(Math.min(maxOut + 1, wanted));
      grown.set(out);
      out = grown;
      cap = grown.length;
    }
    // Byte by byte on purpose: source and destination overlap whenever the
    // distance is shorter than the length (that is how runs are encoded).
    let src = pos - rep0 - 1;
    while (pos < end) out[pos++] = out[src++];
  }

  if (status === 2) {
    if (fixed) {
      throw new LzmaError('truncated', `LZMA input ended after ${pos} of ${cap} expected output bytes`);
    }
  } else if (status === 1) {
    // After the end marker the range coder must have come to rest at zero.
    if (range >>> 24 === 0) {
      if (inPos >= inLen) throw new LzmaError('truncated', 'LZMA input ended inside the end marker');
      code = (code << 8) | input[inPos++];
    }
    if (code !== 0) throw new LzmaError('corrupt', 'LZMA end marker is not followed by a clean range coder state');
    if (fixed) {
      throw new LzmaError('corrupt', `LZMA stream ended after ${pos} of ${cap} expected output bytes`);
    }
  }
  if (onProgress !== undefined) onProgress(pos, inPos);
  return pos === out.length ? out : out.slice(0, pos);
}

// ---------------------------------------------------------------------------
// CRC-32 (IEEE 802.3, reflected, as used by zlib and Inno Setup)
// ---------------------------------------------------------------------------

const CRC_TABLE = /* @__PURE__ */ (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
    table[n] = c;
  }
  return table;
})();

/** CRC-32 of `bytes[start, end)` as an unsigned 32-bit number. */
export function crc32(bytes: Uint8Array, start = 0, end = bytes.length): number {
  const from = Math.max(0, Math.min(start, bytes.length));
  const to = Math.max(from, Math.min(end, bytes.length));
  let crc = -1;
  for (let i = from; i < to; i++) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return ~crc >>> 0;
}

// ---------------------------------------------------------------------------
// SHA-1
// ---------------------------------------------------------------------------

const SHA1_W = new Int32Array(80);

/** Compress the whole 64-byte blocks of `data[offset, end)` into `h`. */
function sha1Blocks(h: Int32Array, data: Uint8Array, offset: number, end: number): void {
  const w = SHA1_W;
  let h0 = h[0];
  let h1 = h[1];
  let h2 = h[2];
  let h3 = h[3];
  let h4 = h[4];
  for (let p = offset; p + 64 <= end; p += 64) {
    for (let i = 0, q = p; i < 16; i++, q += 4) {
      w[i] = (data[q] << 24) | (data[q + 1] << 16) | (data[q + 2] << 8) | data[q + 3];
    }
    for (let i = 16; i < 80; i++) {
      const x = w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16];
      w[i] = (x << 1) | (x >>> 31);
    }
    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    // Five rounds per iteration with the roles of a..e rotating, so no value is shuffled.
    for (let i = 0; i < 20; i += 5) {
      e = ((((a << 5) | (a >>> 27)) + (d ^ (b & (c ^ d)))) | 0) + (((e + w[i]) | 0) + 0x5a827999) | 0;
      b = (b << 30) | (b >>> 2);
      d = ((((e << 5) | (e >>> 27)) + (c ^ (a & (b ^ c)))) | 0) + (((d + w[i + 1]) | 0) + 0x5a827999) | 0;
      a = (a << 30) | (a >>> 2);
      c = ((((d << 5) | (d >>> 27)) + (b ^ (e & (a ^ b)))) | 0) + (((c + w[i + 2]) | 0) + 0x5a827999) | 0;
      e = (e << 30) | (e >>> 2);
      b = ((((c << 5) | (c >>> 27)) + (a ^ (d & (e ^ a)))) | 0) + (((b + w[i + 3]) | 0) + 0x5a827999) | 0;
      d = (d << 30) | (d >>> 2);
      a = ((((b << 5) | (b >>> 27)) + (e ^ (c & (d ^ e)))) | 0) + (((a + w[i + 4]) | 0) + 0x5a827999) | 0;
      c = (c << 30) | (c >>> 2);
    }
    for (let i = 20; i < 40; i += 5) {
      e = ((((a << 5) | (a >>> 27)) + (b ^ c ^ d)) | 0) + (((e + w[i]) | 0) + 0x6ed9eba1) | 0;
      b = (b << 30) | (b >>> 2);
      d = ((((e << 5) | (e >>> 27)) + (a ^ b ^ c)) | 0) + (((d + w[i + 1]) | 0) + 0x6ed9eba1) | 0;
      a = (a << 30) | (a >>> 2);
      c = ((((d << 5) | (d >>> 27)) + (e ^ a ^ b)) | 0) + (((c + w[i + 2]) | 0) + 0x6ed9eba1) | 0;
      e = (e << 30) | (e >>> 2);
      b = ((((c << 5) | (c >>> 27)) + (d ^ e ^ a)) | 0) + (((b + w[i + 3]) | 0) + 0x6ed9eba1) | 0;
      d = (d << 30) | (d >>> 2);
      a = ((((b << 5) | (b >>> 27)) + (c ^ d ^ e)) | 0) + (((a + w[i + 4]) | 0) + 0x6ed9eba1) | 0;
      c = (c << 30) | (c >>> 2);
    }
    for (let i = 40; i < 60; i += 5) {
      e = ((((a << 5) | (a >>> 27)) + ((b & c) | (d & (b | c)))) | 0) + (((e + w[i]) | 0) + -0x70e44324) | 0;
      b = (b << 30) | (b >>> 2);
      d = ((((e << 5) | (e >>> 27)) + ((a & b) | (c & (a | b)))) | 0) + (((d + w[i + 1]) | 0) + -0x70e44324) | 0;
      a = (a << 30) | (a >>> 2);
      c = ((((d << 5) | (d >>> 27)) + ((e & a) | (b & (e | a)))) | 0) + (((c + w[i + 2]) | 0) + -0x70e44324) | 0;
      e = (e << 30) | (e >>> 2);
      b = ((((c << 5) | (c >>> 27)) + ((d & e) | (a & (d | e)))) | 0) + (((b + w[i + 3]) | 0) + -0x70e44324) | 0;
      d = (d << 30) | (d >>> 2);
      a = ((((b << 5) | (b >>> 27)) + ((c & d) | (e & (c | d)))) | 0) + (((a + w[i + 4]) | 0) + -0x70e44324) | 0;
      c = (c << 30) | (c >>> 2);
    }
    for (let i = 60; i < 80; i += 5) {
      e = ((((a << 5) | (a >>> 27)) + (b ^ c ^ d)) | 0) + (((e + w[i]) | 0) + -0x359d3e2a) | 0;
      b = (b << 30) | (b >>> 2);
      d = ((((e << 5) | (e >>> 27)) + (a ^ b ^ c)) | 0) + (((d + w[i + 1]) | 0) + -0x359d3e2a) | 0;
      a = (a << 30) | (a >>> 2);
      c = ((((d << 5) | (d >>> 27)) + (e ^ a ^ b)) | 0) + (((c + w[i + 2]) | 0) + -0x359d3e2a) | 0;
      e = (e << 30) | (e >>> 2);
      b = ((((c << 5) | (c >>> 27)) + (d ^ e ^ a)) | 0) + (((b + w[i + 3]) | 0) + -0x359d3e2a) | 0;
      d = (d << 30) | (d >>> 2);
      a = ((((b << 5) | (b >>> 27)) + (c ^ d ^ e)) | 0) + (((a + w[i + 4]) | 0) + -0x359d3e2a) | 0;
      c = (c << 30) | (c >>> 2);
    }
    h0 = (h0 + a) | 0;
    h1 = (h1 + b) | 0;
    h2 = (h2 + c) | 0;
    h3 = (h3 + d) | 0;
    h4 = (h4 + e) | 0;
  }
  h[0] = h0;
  h[1] = h1;
  h[2] = h2;
  h[3] = h3;
  h[4] = h4;
}

/** SHA-1 digest (20 bytes) of `bytes`. Used for integrity checks only, never for security. */
export function sha1(bytes: Uint8Array): Uint8Array {
  const h = new Int32Array([0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0]);
  const length = bytes.length;
  const tailStart = length - (length % 64);
  sha1Blocks(h, bytes, 0, tailStart);

  // Remaining bytes, the 0x80 terminator and the 64-bit big-endian bit length.
  const tailLength = length - tailStart;
  const tail = new Uint8Array(tailLength + 9 > 64 ? 128 : 64);
  tail.set(bytes.subarray(tailStart, length));
  tail[tailLength] = 0x80;
  const bitsHigh = Math.floor(length / 0x20000000);
  const bitsLow = (length << 3) >>> 0;
  const lengthAt = tail.length - 8;
  tail[lengthAt] = bitsHigh >>> 24;
  tail[lengthAt + 1] = bitsHigh >>> 16;
  tail[lengthAt + 2] = bitsHigh >>> 8;
  tail[lengthAt + 3] = bitsHigh;
  tail[lengthAt + 4] = bitsLow >>> 24;
  tail[lengthAt + 5] = bitsLow >>> 16;
  tail[lengthAt + 6] = bitsLow >>> 8;
  tail[lengthAt + 7] = bitsLow;
  sha1Blocks(h, tail, 0, tail.length);

  const digest = new Uint8Array(20);
  for (let i = 0; i < 5; i++) {
    digest[i * 4] = h[i] >>> 24;
    digest[i * 4 + 1] = h[i] >>> 16;
    digest[i * 4 + 2] = h[i] >>> 8;
    digest[i * 4 + 3] = h[i];
  }
  return digest;
}

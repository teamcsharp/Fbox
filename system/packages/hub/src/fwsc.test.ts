import { describe, expect, it } from 'vitest';
import {
  buildFwsc, crc16Xmodem, decodeFlashImage, decodeFwscIdentity, describeFwsc, encodeFlashImage, encodeFwscIdentity, formatFwscSummary, FWSC, FwscError,
  fwscEntryData, fwscInnerImage, hexDump, lfsrCipher, parseFwsc, protectionApplies, readFwscIdentity, type FwscErrorCode,
} from './fwsc';
import { extraPackages, randomBytes, readBytes, SAMPLES, sha256, skipReason, vendorPath } from './test-helpers';

const same = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && Buffer.compare(Buffer.from(a), Buffer.from(b)) === 0;

function codeOf(fn: () => unknown): FwscErrorCode | 'no-error' | 'raw-error' {
  try {
    fn();
    return 'no-error';
  } catch (err) {
    return err instanceof FwscError ? err.code : 'raw-error';
  }
}

/** A synthetic package that needs no vendor files: an unrecognised flash image is carried as stored. */
function synthetic(identity = 'FM-1_TEST1', flashSize = 16384, otaSize = 1000): { bytes: Uint8Array; flash: Uint8Array; ota: Uint8Array } {
  const flash = randomBytes(flashSize, 7);
  const ota = randomBytes(otaSize, 11);
  return { bytes: buildFwsc({ flash, ota, identity, flashIsRaw: true }), flash, ota };
}

/** Rewrite one field of a ciphered structure inside a package and fix up the CRCs that cover it. */
function patch(file: Uint8Array, edit: (inner: Uint8Array, entry: (slot: number) => Uint8Array, header: Uint8Array) => void, fixCrcs = true): Uint8Array {
  const inner = fwscInnerImage(file);
  const header = inner.slice(0, 64);
  lfsrCipher(header, 0, 64, 0xffff);
  const count = header[8] | (header[9] << 8);
  const entries: Uint8Array[] = [];
  for (let i = 0; i < count; i++) {
    const e = inner.slice(64 + i * 80, 144 + i * 80);
    lfsrCipher(e, 0, 80, 0xffff);
    entries.push(e);
  }
  edit(inner, (slot) => entries[slot], header);
  entries.forEach((e, i) => {
    const c = e.slice();
    lfsrCipher(c, 0, 80, 0xffff);
    inner.set(c, 64 + i * 80);
  });
  if (fixCrcs) {
    const list = crc16Xmodem(inner, 64, count * 80);
    header[2] = list & 0xff; header[3] = list >> 8;
    const h = crc16Xmodem(header, 2, 62);
    header[0] = h & 0xff; header[1] = h >> 8;
  }
  const hc = header.slice();
  lfsrCipher(hc, 0, 64, 0xffff);
  inner.set(hc, 0);
  // re-insert the marker bytes
  const out = new Uint8Array(inner.length + 20);
  for (let i = 0; i < 20; i++) {
    out.set(inner.subarray(i * 47, (i + 1) * 47), i * 48);
    out[i * 48 + 47] = file[i * 48 + 47];
  }
  out.set(inner.subarray(940), 960);
  return out;
}

describe('fwsc primitives', () => {
  it('CRC-16/XMODEM check value', () => {
    expect(crc16Xmodem(new TextEncoder().encode('123456789'))).toBe(0x31c3);
    expect(crc16Xmodem(new Uint8Array(0))).toBe(0);
  });
  it('the LFSR cipher is its own inverse', () => {
    const a = randomBytes(300, 3);
    const b = a.slice();
    lfsrCipher(b, 10, 200, 0x980f);
    expect(same(a, b)).toBe(false);
    lfsrCipher(b, 10, 200, 0x980f);
    expect(same(a, b)).toBe(true);
  });
  it('identity markers round-trip and reject impossible identities', () => {
    const m = encodeFwscIdentity('FM-1_918');
    expect(m.slice(0, 9)).toEqual([0x47, 0x4f, 0x30, 0x35, 0x64, 0x3f, 0x38, 0x40, 0x7d]);
    expect(decodeFwscIdentity(m)).toBe('FM-1_918');
    expect(decodeFwscIdentity([0x47, 0x7d, 0x30])).toBeNull(); // a character after the terminator
    expect(codeOf(() => encodeFwscIdentity(''))).toBe('bad_identity');
    expect(codeOf(() => encodeFwscIdentity('x'.repeat(21)))).toBe('bad_identity');
    expect(codeOf(() => encodeFwscIdentity('é'))).toBe('bad_identity');
  });
  it('hexDump is bounded', () => {
    const rows = hexDump(new Uint8Array([0x41, 0x00, 0xff]), 0, 64);
    expect(rows).toEqual([{ offset: 0, hex: '41 00 ff', ascii: 'A..' }]);
    expect(hexDump(new Uint8Array(4), 100, 16)).toEqual([]);
  });
});

describe('fwsc synthetic build/parse (no vendor files needed)', () => {
  it('builds the official two-entry layout and parses it back', () => {
    const { bytes, flash, ota } = synthetic();
    const p = parseFwsc(bytes);
    expect(p.identity).toBe('FM-1_TEST1');
    expect(p.header.chip).toBe('AC791N');
    expect(p.header.unknown_0x0A).toBe(4);
    expect(p.header.unknown_0x0C).toBe(512);
    expect(p.entries.map((e) => [e.name, e.type, e.offset, e.length, e.crcOk])).toEqual([['flash.bin', 0, 1024, 16384, true], ['ota.bin', 100, 1024 + 16384, 1000, true]]);
    expect(bytes.length).toBe(1024 + 16384 + 1024 + 20); // ota padded to 32 bytes, plus 20 markers
    expect(same(p.flashRaw, flash)).toBe(true);
    expect(same(p.ota, ota)).toBe(true);
    // Random bytes are not a JieLi flash layout: nothing is deciphered and the parser says so.
    expect(p.flashLayout.recognized).toBe(false);
    expect(same(p.flash, flash)).toBe(true);
    expect(p.warnings.join(' ')).toMatch(/not a recognised JieLi layout/);
    expect(same(buildFwsc({ flash: p.flash, ota: p.ota, identity: p.identity, base: p }), bytes)).toBe(true);
    expect(readFwscIdentity(bytes)).toBe('FM-1_TEST1');
  });

  it('rejects invalid build inputs with typed errors', () => {
    const ok = { flash: new Uint8Array(16384), ota: new Uint8Array(10), identity: 'FM-1_X' };
    expect(codeOf(() => buildFwsc({ ...ok, flash: new Uint8Array(16385) }))).toBe('invalid_flash');
    expect(codeOf(() => buildFwsc({ ...ok, flash: new Uint8Array(8192) }))).toBe('invalid_flash');
    expect(codeOf(() => buildFwsc({ ...ok, flash: new Uint8Array(0x100000) }))).toBe('invalid_flash');
    expect(codeOf(() => buildFwsc({ ...ok, ota: new Uint8Array(0) }))).toBe('invalid_ota');
    expect(codeOf(() => buildFwsc({ ...ok, ota: new Uint8Array(32768) }))).toBe('invalid_ota');
    expect(codeOf(() => buildFwsc({ ...ok, identity: '' }))).toBe('bad_identity');
    expect(codeOf(() => buildFwsc({ ...ok, flash: 'nope' as unknown as Uint8Array }))).toBe('invalid_input');
  });
});

describe('fwsc corruption matrix (typed errors, never raw RangeErrors)', () => {
  const { bytes } = synthetic();
  it('size limits', () => {
    expect(codeOf(() => parseFwsc(new Uint8Array(0)))).toBe('too_small');
    expect(codeOf(() => parseFwsc(bytes.subarray(0, 1023)))).toBe('too_small');
    expect(codeOf(() => parseFwsc(new Uint8Array(FWSC.MAX_PACKAGE + 1)))).toBe('too_large');
    expect(codeOf(() => parseFwsc('x' as unknown as Uint8Array))).toBe('invalid_input');
  });
  it('truncated and oversized files', () => {
    expect(codeOf(() => parseFwsc(bytes.subarray(0, bytes.length - 1)))).toBe('bad_length');
    expect(codeOf(() => parseFwsc(bytes.subarray(0, 5000)))).toBe('bad_length');
    const longer = new Uint8Array(bytes.length + 7);
    longer.set(bytes);
    expect(codeOf(() => parseFwsc(longer))).toBe('bad_length');
  });
  it('damaged header', () => {
    const b = bytes.slice();
    b[3] ^= 0x01;
    expect(codeOf(() => parseFwsc(b))).toBe('bad_header_crc');
    expect(codeOf(() => parseFwsc(b, { strict: false }))).toBe('bad_header_crc');
    expect(codeOf(() => parseFwsc(randomBytes(4096, 5)))).toBe('bad_header_crc');
  });
  it('wrong chip name', () => {
    const b = patch(bytes, (_inner, _e, header) => { header.set(new TextEncoder().encode('AC696N'), 16); });
    expect(codeOf(() => parseFwsc(b))).toBe('wrong_chip');
  });
  it('bad entry count', () => {
    expect(codeOf(() => parseFwsc(patch(bytes, (_i, _e, h) => { h[8] = 0; })))).toBe('bad_entry_count');
    expect(codeOf(() => parseFwsc(patch(bytes, (_i, _e, h) => { h[8] = 13; })))).toBe('bad_entry_count');
  });
  it('entry table CRC', () => {
    const b = patch(bytes, (_i, entry) => { entry(1)[70] ^= 0x20; }, false);
    expect(codeOf(() => parseFwsc(b))).toBe('bad_list_crc');
    const lenient = parseFwsc(b, { strict: false });
    expect(lenient.header.listCrcOk).toBe(false);
    expect(lenient.warnings.join(' ')).toMatch(/Entry table CRC/);
  });
  it('entries out of bounds and overlapping', () => {
    const put32 = (e: Uint8Array, o: number, v: number): void => { e[o] = v & 255; e[o + 1] = (v >>> 8) & 255; e[o + 2] = (v >>> 16) & 255; e[o + 3] = (v >>> 24) & 255; };
    expect(codeOf(() => parseFwsc(patch(bytes, (_i, entry) => put32(entry(1), 8, 0x7fffffff))))).toBe('entry_out_of_bounds');
    expect(codeOf(() => parseFwsc(patch(bytes, (_i, entry) => put32(entry(1), 12, 0xfffffff0))))).toBe('entry_out_of_bounds');
    expect(codeOf(() => parseFwsc(patch(bytes, (_i, entry) => put32(entry(1), 8, 10))))).toBe('entry_out_of_bounds'); // inside the header
    expect(codeOf(() => parseFwsc(patch(bytes, (_i, entry) => put32(entry(1), 8, 2048))))).toBe('entry_overlap');
    expect(codeOf(() => parseFwsc(patch(bytes, (_i, entry) => put32(entry(1), 16, 3))))).toBe('entry_out_of_bounds'); // stored < size
  });
  it('payload CRC', () => {
    const b = bytes.slice();
    b[1024 + 20 + 5000] ^= 0x80;
    expect(codeOf(() => parseFwsc(b))).toBe('bad_entry_crc');
    const lenient = parseFwsc(b, { strict: false });
    expect(lenient.entries[0].crcOk).toBe(false);
    expect(lenient.entries[1].crcOk).toBe(true);
    expect(describeFwsc(lenient).allCrcOk).toBe(false);
  });
  it('missing or invalid flash / loader entries', () => {
    expect(codeOf(() => parseFwsc(patch(bytes, (_i, entry) => { entry(0)[0] = 7; })))).toBe('missing_flash');
    expect(codeOf(() => parseFwsc(patch(bytes, (_i, entry) => { entry(1)[0] = 0; })))).toBe('missing_flash'); // two flash entries
    expect(codeOf(() => parseFwsc(patch(bytes, (_i, entry) => { entry(1)[0] = 9; })))).toBe('missing_ota');
    expect(codeOf(() => parseFwsc(patch(bytes, (_i, entry) => { entry(0)[13] = 0x20; entry(0)[17] = 0x20; })))).toBe('invalid_flash'); // 8192 bytes: below the minimum
  });
  it('invalid identity markers', () => {
    const b = bytes.slice();
    b[47] = 0x05; // decodes to a control character
    expect(codeOf(() => parseFwsc(b))).toBe('bad_identity');
    expect(parseFwsc(b, { strict: false }).identity).toBe('');
  });
  it('fuzz: mutated and random inputs only ever raise FwscError', () => {
    let parsed = 0;
    for (let i = 0; i < 300; i++) {
      const b = i % 3 === 0 ? randomBytes(1024 + ((i * 37) % 3000), i + 1) : bytes.slice(0, i % 3 === 1 ? bytes.length : 1024 + ((i * 613) % (bytes.length - 1024)));
      if (i % 3 !== 0) {
        const r = randomBytes(8, i + 99);
        for (let k = 0; k < 4; k++) b[((r[k * 2] << 8) | r[k * 2 + 1]) % Math.min(b.length, 1200)] ^= 1 << (k + 1);
      }
      for (const strict of [true, false]) {
        const c = codeOf(() => parseFwsc(b, { strict }));
        expect(c).not.toBe('raw-error');
        if (c === 'no-error') parsed++;
      }
    }
    expect(parsed).toBeLessThan(600);
  });
});

describe('fwsc sample packages', () => {
  for (const s of SAMPLES) {
    it.skipIf(!s.path)(`${s.name}: parse, verify every CRC, byte-identical rebuild${skipReason(s)}`, () => {
      const bytes = readBytes(s.path!);
      expect(bytes.length).toBe(s.size);
      expect(sha256(bytes)).toBe(s.sha256);
      const p = parseFwsc(bytes); // strict: any CRC mismatch would throw
      expect(p.identity).toBe(s.identity);
      expect(p.warnings).toEqual([]);
      expect(p.header).toMatchObject({ crcOk: true, listCrcOk: true, chip: 'AC791N', totalLength: s.size - 20, unknown_0x0A: 4, unknown_0x0C: 512 });
      expect(p.entries.every((e) => e.crcOk)).toBe(true);
      const names = p.entries.map((e) => e.name);
      expect(names[0]).toBe('flash.bin');
      expect(names).toContain('ota.bin');
      expect(p.entries[0]).toMatchObject({ type: 0, offset: 1024, fileOffset: 1044, length: 602112 });
      expect(p.flash.length).toBe(602112);
      expect(p.ota.length).toBeGreaterThan(1000);
      expect(p.ota.length).toBeLessThan(32768);

      // flash layout, as far as the format defines it
      const l = p.flashLayout;
      expect(l.recognized).toBe(true);
      expect(l.chipKey).toBe(0x980f);
      expect(l.bootHead!.records.map((r) => r.name)).toEqual(['uboot.boot', 'isd_config.ini', 'app_dir_head', 'key_mac']);
      expect(l.bootHead!.records.every((r) => r.headCrcOk && r.dataCrcOk !== false)).toBe(true);
      expect(l.bootHead!.end).toBe(0x4000);
      expect(l.uboot!.banks.length).toBeGreaterThan(0);
      expect(l.uboot!.banks.every((b) => b.crcOk)).toBe(true);
      expect(l.appArea).toMatchObject({ start: 0x4000, entry: 0x02000120, crcOk: true, decoded: true, name: 'app_area_head' });
      expect(l.appImage).toMatchObject({ start: 0x4120, crcOk: true });
      expect(l.appArea!.records.map((r) => r.name)).toEqual(['app.bin', 'cfg_tool.bin', 'VM', 'PRCT', 'BTIF', 'USR']);
      expect(l.extraAreas.map((a) => [a.name, a.crcOk])).toEqual([['cfg', true]]);
      const region = (n: string) => l.regions.find((r) => r.name === n);
      expect(region('key_mac')).toMatchObject({ start: 0xff000, end: 0x100000, outsideImage: true });
      expect(region('VM')).toMatchObject({ start: 0x93000, end: 0xe9000 });
      expect(region('BTIF')).toMatchObject({ start: 0xe9000, end: 0xea000 });
      // plaintext strings only visible after deciphering
      expect(Buffer.from(p.flash.subarray(0x4000, 0x4200)).includes('app_area_head')).toBe(true);
      expect(Buffer.from(p.flashRaw.subarray(0x4000, 0x4200)).includes('app_area_head')).toBe(false);

      // byte-identical rebuild from the decoded parts
      expect(p.flashReversible).toBe(true);
      const rebuilt = buildFwsc({ flash: p.flash, ota: p.ota, identity: p.identity, base: p });
      expect(sha256(rebuilt)).toBe(s.sha256);
      expect(same(buildFwsc({ flash: p.flashRaw, ota: p.ota, identity: p.identity, base: p, flashIsRaw: true }), bytes)).toBe(true);
      expect(same(encodeFlashImage(p.flash, { ubootStored: l.uboot!.stored }).bytes, p.flashRaw)).toBe(true);
      expect(same(decodeFlashImage(p.flashRaw).bytes, p.flash)).toBe(true);

      const d = describeFwsc(p);
      expect(d.allCrcOk).toBe(true);
      expect(JSON.stringify(d).length).toBeLessThan(3000);
      expect(formatFwscSummary(d)).toContain(s.identity);
    });
  }

  for (const s of SAMPLES.filter((x) => x.name !== 'stock-FM-1_015')) {
    it.skipIf(!s.path)(`${s.name}: two-entry layout is reproduced without a base (plain uboot.boot, unpadded tail)${skipReason(s)}`, () => {
      const bytes = readBytes(s.path!);
      const p = parseFwsc(bytes);
      expect(p.entries.length).toBe(2);
      expect(p.flashLayout.uboot!.stored).toBe('plain');
      expect(same(buildFwsc({ flash: p.flash, ota: p.ota, identity: p.identity, ubootStored: 'plain', padTail: false }), bytes)).toBe(true);
      // The official packer's defaults (ciphered uboot.boot, padded tail) produce a different, still valid, file.
      const official = buildFwsc({ flash: p.flash, ota: p.ota, identity: p.identity });
      expect(same(official, bytes)).toBe(false);
      expect(parseFwsc(official).flashLayout.uboot!.stored).toBe('ciphered');
    });
  }

  const stock = SAMPLES.find((x) => x.name === 'stock-FM-1_015')!;
  it.skipIf(!stock.path)(`stock V15: eight entries, ciphered auxiliary entries verify, layout matches the hardware profile${skipReason(stock)}`, () => {
    const p = parseFwsc(readBytes(stock.path!));
    expect(p.entries.map((e) => `${e.name}:${e.type}`)).toEqual(['flash.bin:0', 'info.log:2', 'USR:50', 'isd_config.ini:52', 'ota.bin:100', 'script.ver:251', 'blimit.bin:161', 'tail.bin:255']);
    expect(p.entries.filter((e) => e.encrypted).map((e) => e.name)).toEqual(['USR', 'isd_config.ini', 'script.ver', 'blimit.bin']);
    expect(p.flashLayout.uboot!.stored).toBe('ciphered');
    expect(p.ota.length).toBe(19969);
    const usr = p.entries.find((e) => e.name === 'USR')!;
    expect(usr).toMatchObject({ length: 73226, storedLength: 73248, crcOk: true, unknown_0x1C: 0xea000 });
    expect(crc16Xmodem(fwscEntryData(p, 'USR'))).toBe(usr.crc);
    expect(Buffer.from(fwscEntryData(p, 'tail.bin')).includes('JLUFW')).toBe(true);
    expect(p.flashLayout.appImage).toMatchObject({ start: 0x4120, end: 0x4120 + 0x8dfbc });
  });

  it.skipIf(!stock.path)(`stock V15: changing the loader size re-lays the package and keeps every CRC valid${skipReason(stock)}`, () => {
    const p = parseFwsc(readBytes(stock.path!));
    const ota = randomBytes(5000, 21);
    const rebuilt = buildFwsc({ flash: p.flash, ota, identity: 'FM-1_015', base: p });
    const q = parseFwsc(rebuilt); // strict
    expect(q.entries.map((e) => e.name)).toEqual(p.entries.map((e) => e.name));
    expect(q.entries.every((e) => e.crcOk)).toBe(true);
    expect(same(q.ota, ota)).toBe(true);
    expect(same(q.flashRaw, p.flashRaw)).toBe(true);
    expect(same(fwscEntryData(q, 'USR'), fwscEntryData(p, 'USR'))).toBe(true); // re-keyed for its new offset
    expect(q.entries.find((e) => e.name === 'USR')!.offset).not.toBe(p.entries.find((e) => e.name === 'USR')!.offset - 1);
  });

  const felucca = SAMPLES[0];
  const appBin = vendorPath('firmware-sources/fm1-editor/felucca-v1.8.4/felucca-1.8.4-app.bin');
  it.skipIf(!felucca.path || !appBin)(`felucca: decoded app.bin equals the maker's separately published app binary${felucca.path && appBin ? '' : ' [SKIPPED: felucca package or vendor/firmware-sources/.../felucca-1.8.4-app.bin absent]'}`, () => {
    const p = parseFwsc(readBytes(felucca.path!));
    const published = readBytes(appBin!);
    const app = p.flash.subarray(p.flashLayout.appImage!.start, p.flashLayout.appImage!.end);
    expect(same(app.subarray(0, published.length), published)).toBe(true);
    expect(app.subarray(published.length).every((b) => b === 0xff)).toBe(true);
  });

  const extras = extraPackages();
  it.skipIf(extras.length === 0)(`every package under vendor/firmware-sources parses strictly and rebuilds byte-identically (${extras.length} files)${extras.length ? '' : ' [SKIPPED: vendor/firmware-sources is absent]'}`, () => {
    const seen: string[] = [];
    for (const f of extras) {
      const bytes = readBytes(f.path);
      const p = parseFwsc(bytes);
      expect(p.entries.every((e) => e.crcOk), f.name).toBe(true);
      expect(p.flashLayout.appArea?.crcOk, f.name).toBe(true);
      expect(p.flashLayout.chipKey, f.name).toBe(0x980f);
      expect(same(buildFwsc({ flash: p.flash, ota: p.ota, identity: p.identity, base: p }), bytes), f.name).toBe(true);
      seen.push(p.identity);
    }
    expect(seen.length).toBe(extras.length);
  });
});

describe('protectionApplies', () => {
  const stock = { recognized: true, regions: [{ name: 'boot head', start: 0, end: 0x4000, outsideImage: false }, { name: 'BTIF', start: 0xe9000, end: 0xea000, outsideImage: true }] };
  it('always applies guards without a layout qualifier', () => {
    expect(protectionApplies('boot head (flash header, directory, uboot.boot, isd_config)', 0, stock)).toBe(true);
    expect(protectionApplies('key_mac (per-unit reservation)', 0xff000, { recognized: false, regions: [] })).toBe(true);
  });
  it('applies a layout guard only where the package declares a region at that address', () => {
    expect(protectionApplies('BTIF (per-unit Bluetooth data), stock layout', 0xe9000, stock)).toBe(true);
    expect(protectionApplies('BTIF (per-unit Bluetooth data), FM1 Open V14 layout', 0x7b000, stock)).toBe(false);
  });
  it('says nothing when the flash layout is not recognised', () => {
    expect(protectionApplies('BTIF (per-unit Bluetooth data), stock layout', 0xe9000, { recognized: false, regions: [] })).toBeNull();
  });
  const v15 = SAMPLES.find((x) => x.identity === 'FM-1_015')!;
  it.skipIf(!v15.path)(`on the real stock V15 package: the stock BTIF guard applies, the FM1 Open one does not${skipReason(v15)}`, () => {
    const s = describeFwsc(parseFwsc(readBytes(v15.path!)));
    expect(protectionApplies('BTIF (per-unit Bluetooth data), stock layout', 0xe9000, s.flash)).toBe(true);
    expect(protectionApplies('BTIF (per-unit Bluetooth data), FM1 Open V14 layout', 0x7b000, s.flash)).toBe(false);
  });
});

import { describe, expect, it } from 'vitest';
import { FLASH_SIZE, type Fm1Snapshot } from './emulator.ts';
import { crc32, decodePngRgb, decodeSnapshot, decodeSnapshotMeta, encodePngRgb, encodeSnapshot, lcdToPng, litPixels, rgb565ToRgb, rgb565ToRgba } from './png.ts';
import { H, REC_FRAMES, CMD_SLOTS, SHARED_BYTES, allocateSharedBuffer, drainCommands, drainOut, drainRecording, mapSharedState, publishLcd, pushCommand, pushOut, pushRecording, pushScope, readLcd, readScope, framesRendered } from './shared.ts';

describe('PNG', () => {
  it('crc32 matches the PNG / zlib polynomial', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
    expect(crc32(new Uint8Array(0))).toBe(0);
  });
  it('encodes deterministically and decodes back to the same pixels', () => {
    const rgb = Uint8Array.from({ length: 7 * 5 * 3 }, (_, i) => (i * 37) & 255);
    const a = encodePngRgb(7, 5, rgb), b = encodePngRgb(7, 5, rgb);
    expect(Array.from(a)).toEqual(Array.from(b));
    expect(Array.from(a.subarray(0, 8))).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const back = decodePngRgb(a);
    expect([back.width, back.height]).toEqual([7, 5]);
    expect(Array.from(back.rgb)).toEqual(Array.from(rgb));
    expect(() => encodePngRgb(2, 2, new Uint8Array(5))).toThrow(/expected 12 bytes/);
    const broken = a.slice(); broken[40] = broken[40]! ^ 0xff;
    expect(() => decodePngRgb(broken)).toThrow(/CRC|not a PNG/);
  });
  it('converts RGB565 with bit replication and integer nearest-neighbour scaling', () => {
    const frame = Uint16Array.of(0xffff, 0x0000, 0xf800, 0x07e0, 0x001f, 0x8410);
    expect(Array.from(rgb565ToRgb(frame, 3, 2))).toEqual([255, 255, 255, 0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 255, 132, 130, 132]);
    const x2 = rgb565ToRgb(frame, 3, 2, 2);
    expect(x2).toHaveLength(6 * 4 * 3);
    const px = (x: number, y: number) => Array.from(x2.subarray((y * 6 + x) * 3, (y * 6 + x) * 3 + 3));
    expect([px(0, 0), px(1, 0), px(0, 1), px(1, 1)]).toEqual([[255, 255, 255], [255, 255, 255], [255, 255, 255], [255, 255, 255]]);
    expect([px(4, 0), px(5, 1), px(4, 2), px(5, 3)]).toEqual([[255, 0, 0], [255, 0, 0], [132, 130, 132], [132, 130, 132]]);
    const rgba = new Uint8ClampedArray(6 * 4);
    rgb565ToRgba(frame, rgba);
    expect(Array.from(rgba.subarray(8, 12))).toEqual([255, 0, 0, 255]);
    expect(litPixels(frame)).toBe(5);
    const lcd = new Uint16Array(240 * 240); lcd[240 * 10 + 3] = 0x07e0;
    const img = decodePngRgb(lcdToPng(lcd, 3));
    expect([img.width, img.height]).toEqual([720, 720]);
    expect(Array.from(img.rgb.subarray((31 * 720 + 10) * 3, (31 * 720 + 10) * 3 + 3))).toEqual([0, 255, 0]);
    expect(Array.from(img.rgb.subarray((33 * 720 + 10) * 3, (33 * 720 + 10) * 3 + 3))).toEqual([0, 0, 0]);
  });
});

describe('snapshot container', () => {
  it('round-trips the flash and its metadata, and rejects foreign or truncated files', () => {
    const flash = new Uint8Array(FLASH_SIZE);
    for (let i = 0; i < flash.length; i += 97) flash[i] = (i * 13) & 255;
    const snap: Fm1Snapshot = { format: 'fm1box-twin-snapshot', version: 1, tier: 'binary-emu', packageFnv: 'a7ea4015', packageBytes: 610076, mhz: 100, flashRevision: 10, emulatedMs: 12345, flashBusy: false, flash };
    const bytes = encodeSnapshot(snap, { name: 'après-save', firmware: 'SLOOP 2.8.5' });
    expect(bytes.length).toBeLessThan(FLASH_SIZE / 4);                  // deflated
    expect(decodeSnapshotMeta(bytes).meta).toMatchObject({ name: 'après-save', firmware: 'SLOOP 2.8.5', packageFnv: 'a7ea4015', flashRevision: 10 });
    const back = decodeSnapshot(bytes);
    expect(back.snapshot).toMatchObject({ format: 'fm1box-twin-snapshot', version: 1, packageFnv: 'a7ea4015', packageBytes: 610076, mhz: 100, emulatedMs: 12345, flashBusy: false });
    expect(back.snapshot.flash).toHaveLength(FLASH_SIZE);
    expect(Buffer.from(back.snapshot.flash).equals(Buffer.from(flash))).toBe(true);
    expect(() => decodeSnapshot(new Uint8Array(64))).toThrow(/Not an FM1box Twin snapshot/);
    expect(() => decodeSnapshot(bytes.subarray(0, 200))).toThrow();
  });
});

describe('shared state block', () => {
  const make = () => { const b = allocateSharedBuffer(true); return { writer: mapSharedState(b, true), reader: mapSharedState(b, false) }; };

  it('maps one buffer from both sides and refuses a foreign one', () => {
    const { writer, reader } = make();
    expect(writer.buffer.byteLength).toBe(SHARED_BYTES);
    expect(writer.shared && reader.shared).toBe(true);
    writer.header[H.UNDERRUNS] = 7;
    expect(reader.header[H.UNDERRUNS]).toBe(7);
    expect(() => mapSharedState(new ArrayBuffer(SHARED_BYTES), false)).toThrow(/magic/);
    expect(() => mapSharedState(new ArrayBuffer(16), true)).toThrow(/expected/);
    expect(mapSharedState(allocateSharedBuffer(false), true).shared).toBe(false);
  });
  it('command ring: FIFO, bounded, counts drops', () => {
    const { writer, reader } = make();
    for (let i = 0; i < CMD_SLOTS - 1; i++) expect(pushCommand(reader, i, 4, i * 2, 3)).toBe(true);
    expect(pushCommand(reader, 0, 4, 0, 0)).toBe(false);
    expect(writer.header[H.CMD_DROPPED]).toBe(1);
    const got: number[][] = [];
    expect(drainCommands(writer, { command: (d, k, a, b) => { got.push([d, k, a, b]); } })).toBe(CMD_SLOTS - 1);
    expect(got[0]).toEqual([0, 4, 0, 3]);
    expect(got.at(-1)).toEqual([CMD_SLOTS - 2, 4, (CMD_SLOTS - 2) * 2, 3]);
    expect(drainCommands(writer, { command: () => { throw new Error('empty'); } })).toBe(0);
    expect(pushCommand(reader, 1, 1, 1, 1)).toBe(true);                // wraps
  });
  it('MIDI-out ring carries frame, bytes and source', () => {
    const { writer, reader } = make();
    pushOut(writer, 123456, 0x90 | (60 << 8) | (100 << 16), 3, 1);
    pushOut(writer, 3_000_000_000, 0xf8, 1, 2);                        // frames beyond 2^31 survive as unsigned
    const got: number[][] = [];
    drainOut(reader, (f, p, l, s) => got.push([f, p & 0xff, l, s]));
    expect(got).toEqual([[123456, 0x90, 3, 1], [3_000_000_000, 0xf8, 1, 2]]);
  });
  it('recording ring: lossless when drained, drops and counts when full', () => {
    const { writer, reader } = make();
    const l = Float32Array.from({ length: 128 }, (_, i) => i), r = Float32Array.from({ length: 128 }, (_, i) => -i);
    pushRecording(writer, l, r, 128);
    const out = new Float32Array(2 * 200);
    expect(drainRecording(reader, out)).toBe(128);
    expect([out[0], out[1], out[254], out[255]]).toEqual([0, -0, 127, -127]);
    for (let i = 0; i < REC_FRAMES / 128 + 4; i++) pushRecording(writer, l, r, 128);
    expect(writer.header[H.REC_DROPPED]).toBeGreaterThan(4 * 128 - 2);
    let total = 0;
    for (let n = drainRecording(reader, out); n > 0; n = drainRecording(reader, out)) total += n;
    expect(total).toBe(REC_FRAMES - 1);
  });
  it('LCD seqlock: a reader never accepts a frame while the writer is mid-copy', () => {
    const { writer, reader } = make();
    const frame = new Uint16Array(240 * 240).fill(0x1234), target = new Uint16Array(240 * 240);
    publishLcd(writer, frame, 9);
    expect(readLcd(reader, target)).toBe(9);
    expect(target[100]).toBe(0x1234);
    Atomics.add(writer.header, H.LCD_SEQ, 1);                           // writer has started the next copy
    expect(readLcd(reader, target)).toBe(-1);
    Atomics.add(writer.header, H.LCD_SEQ, 1);
    expect(readLcd(reader, target)).toBe(9);
  });
  it('scope ring returns the most recent samples in order; the frame counter is 64-bit', () => {
    const { writer, reader } = make();
    const l = new Float32Array(128), r = new Float32Array(128);
    for (let block = 0; block < 40; block++) { for (let i = 0; i < 128; i++) { l[i] = block * 128 + i; r[i] = l[i]!; } pushScope(writer, l, r, 128); }
    const last = new Float32Array(300);
    readScope(reader, last);
    expect(last[299]).toBe(40 * 128 - 1);
    expect(last[0]).toBe(40 * 128 - 300);
    writer.header[H.FRAMES_LO] = -1; writer.header[H.FRAMES_HI] = 2;
    expect(framesRendered(reader)).toBe(2 * 4294967296 + 4294967295);
  });
});

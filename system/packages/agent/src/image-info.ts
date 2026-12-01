/**
 * Reference-image checks shared by the renderer (before upload) and the service (before storing): PNG and JPEG
 * only, identified by their bytes, size-capped. Pure and dependency-free.
 */

export interface ImageInfo {
  mime: 'image/png' | 'image/jpeg';
  width: number | null;
  height: number | null;
}

/** Identify a PNG or JPEG by its bytes (never by file name) and read its pixel size. Returns null for anything else. */
export function inspectImage(bytes: Uint8Array): ImageInfo | null {
  if (bytes.length >= 24 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) {
    const be = (o: number) => ((bytes[o]! << 24) | (bytes[o + 1]! << 16) | (bytes[o + 2]! << 8) | bytes[o + 3]!) >>> 0;
    return { mime: 'image/png', width: be(16), height: be(20) };
  }
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    let o = 2;
    while (o + 9 < bytes.length) {
      if (bytes[o] !== 0xff) { o++; continue; }
      const marker = bytes[o + 1]!;
      if (marker === 0xff) { o++; continue; }
      const len = (bytes[o + 2]! << 8) | bytes[o + 3]!;
      // SOF0..SOF15 except DHT (C4), JPG (C8) and DAC (CC) carry the frame size.
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { mime: 'image/jpeg', height: (bytes[o + 5]! << 8) | bytes[o + 6]!, width: (bytes[o + 7]! << 8) | bytes[o + 8]! };
      }
      if (len < 2) break;
      o += 2 + len;
    }
    return { mime: 'image/jpeg', width: null, height: null };
  }
  return null;
}

/** Largest reference image accepted (decoded bytes). */
export const MAX_IMAGE_BYTES = 6 * 1024 * 1024;

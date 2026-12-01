# SPDX-License-Identifier: GPL-3.0-or-later
# FM1box Blender add-on -- minimal pure-Python PNG reader/writer (no bpy import; unit-testable).
"""8/16-bit, non-interlaced PNG I/O -- exactly what Blender's PNG output produces.

Used to stitch sprite sheets and write quantisation previews without depending on Blender's
colour-managed image buffers, so the bytes on disk are exactly the bytes that were rendered.
"""
import struct
import zlib

SIGNATURE = b"\x89PNG\r\n\x1a\n"


class PngError(Exception):
    """Raised for PNG data this module cannot read or write."""
    pass


def _chunk(kind, data):
    """One PNG chunk: length, type, data and CRC."""
    return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)


def encode_png(width, height, rgba):
    """RGBA8 pixels -> PNG bytes (8-bit RGBA, no filter, no metadata chunks: deterministic output)."""
    rgba = bytes(rgba)
    if width <= 0 or height <= 0 or len(rgba) != width * height * 4:
        raise PngError("RGBA buffer does not match %dx%d" % (width, height))
    stride = width * 4
    raw = bytearray()
    for y in range(height):
        raw.append(0)
        raw += rgba[y * stride:(y + 1) * stride]
    return (SIGNATURE + _chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0))
            + _chunk(b"IDAT", zlib.compress(bytes(raw), 9)) + _chunk(b"IEND", b""))


def write_png(path, width, height, rgba):
    """Encode RGBA8 pixels as PNG, write them to `path` and return the number of bytes written."""
    data = encode_png(width, height, rgba)
    with open(path, "wb") as handle:
        handle.write(data)
    return len(data)


def png_size(data):
    """(width, height) from the IHDR of PNG bytes."""
    if len(data) < 24 or data[:8] != SIGNATURE or data[12:16] != b"IHDR":
        raise PngError("not a PNG file")
    return struct.unpack(">II", data[16:24])


def _paeth(a, b, c):
    """The PNG Paeth predictor for one byte."""
    p = a + b - c
    pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
    if pa <= pb and pa <= pc:
        return a
    return b if pb <= pc else c


def decode_png(data, max_pixels=4096 * 4096):
    """PNG bytes -> (width, height, RGBA8 bytes). Gray, gray+alpha, RGB and RGBA at 8 or 16 bits."""
    if data[:8] != SIGNATURE:
        raise PngError("not a PNG file")
    pos, idat, header = 8, bytearray(), None
    while pos + 8 <= len(data):
        length, kind = struct.unpack(">I4s", data[pos:pos + 8])
        body = data[pos + 8:pos + 8 + length]
        pos += 12 + length
        if kind == b"IHDR":
            header = struct.unpack(">IIBBBBB", body)
        elif kind == b"IDAT":
            idat += body
        elif kind == b"IEND":
            break
    if header is None:
        raise PngError("PNG has no IHDR")
    width, height, depth, color_type, _comp, _filter, interlace = header
    if interlace != 0:
        raise PngError("interlaced PNG is not supported")
    if depth not in (8, 16) or color_type not in (0, 2, 4, 6):
        raise PngError("unsupported PNG format (depth %d, colour type %d)" % (depth, color_type))
    if width * height > max_pixels:
        raise PngError("PNG is too large")
    channels = {0: 1, 2: 3, 4: 2, 6: 4}[color_type]
    step = depth // 8
    bpp = channels * step
    stride = width * bpp
    raw = zlib.decompress(bytes(idat))
    if len(raw) < (stride + 1) * height:
        raise PngError("PNG data is truncated")
    out = bytearray(width * height * 4)
    prev = bytearray(stride)
    for y in range(height):
        ftype = raw[y * (stride + 1)]
        line = bytearray(raw[y * (stride + 1) + 1:(y + 1) * (stride + 1)])
        if ftype == 1:
            for i in range(bpp, stride):
                line[i] = (line[i] + line[i - bpp]) & 0xFF
        elif ftype == 2:
            for i in range(stride):
                line[i] = (line[i] + prev[i]) & 0xFF
        elif ftype == 3:
            for i in range(stride):
                left = line[i - bpp] if i >= bpp else 0
                line[i] = (line[i] + ((left + prev[i]) >> 1)) & 0xFF
        elif ftype == 4:
            for i in range(stride):
                left = line[i - bpp] if i >= bpp else 0
                up_left = prev[i - bpp] if i >= bpp else 0
                line[i] = (line[i] + _paeth(left, prev[i], up_left)) & 0xFF
        elif ftype != 0:
            raise PngError("bad PNG filter %d" % ftype)
        prev = line
        base = y * width * 4
        for x in range(width):
            s = x * bpp
            o = base + x * 4
            if color_type == 6:
                out[o], out[o + 1], out[o + 2], out[o + 3] = line[s], line[s + step], line[s + 2 * step], line[s + 3 * step]
            elif color_type == 2:
                out[o], out[o + 1], out[o + 2], out[o + 3] = line[s], line[s + step], line[s + 2 * step], 255
            elif color_type == 4:
                out[o], out[o + 1], out[o + 2], out[o + 3] = line[s], line[s], line[s], line[s + step]
            else:
                out[o], out[o + 1], out[o + 2], out[o + 3] = line[s], line[s], line[s], 255
    return width, height, bytes(out)


def read_png(path):
    """Read a PNG file -> (width, height, RGBA8 bytes)."""
    with open(path, "rb") as handle:
        return decode_png(handle.read())


def stitch_horizontal(frames, width, height):
    """List of RGBA8 frame buffers (each width x height) -> one strip: (width * n, height, RGBA8)."""
    if not frames:
        raise PngError("no frames to stitch")
    stride = width * 4
    for f in frames:
        if len(f) != stride * height:
            raise PngError("frame size mismatch")
    out = bytearray()
    for y in range(height):
        for f in frames:
            out += f[y * stride:(y + 1) * stride]
    return width * len(frames), height, bytes(out)

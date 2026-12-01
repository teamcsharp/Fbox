# SPDX-License-Identifier: GPL-3.0-or-later
# FM1box Blender add-on -- pure colour quantisation helpers (no bpy import; unit-testable).
"""RGB565 / 1-bit quantisation previews for images destined for the FM-1 display."""


def rgb888_to_565(r, g, b):
    """Pack 8-bit RGB into one 16-bit RGB565 value (truncating the low bits, as the device does)."""
    return ((r & 0xF8) << 8) | ((g & 0xFC) << 3) | (b >> 3)


def rgb565_to_888(c):
    """Unpack RGB565 into 8-bit RGB with bit replication, so full scale stays full scale."""
    r, g, b = (c >> 11) & 0x1F, (c >> 5) & 0x3F, c & 0x1F
    # Bit replication: 0x1F -> 0xFF, so white stays white.
    return ((r << 3) | (r >> 2), (g << 2) | (g >> 4), (b << 3) | (b >> 2))


def quantize_rgba_565(rgba, alpha_threshold=128):
    """RGBA8 bytes -> (RGBA8 bytes as the device would show them, stats).

    The display has no alpha: pixels below `alpha_threshold` become fully transparent (colour key),
    the rest fully opaque. stats = {uniqueBefore, uniqueAfter, maxError, meanError, transparent, opaque}.
    """
    src = bytes(rgba)
    out = bytearray(len(src))
    before, after = set(), set()
    max_err, sum_err, opaque, transparent = 0, 0, 0, 0
    for i in range(0, len(src) - 3, 4):
        r, g, b, a = src[i], src[i + 1], src[i + 2], src[i + 3]
        if a < alpha_threshold:
            transparent += 1
            continue
        before.add((r, g, b))
        c = rgb888_to_565(r, g, b)
        qr, qg, qb = rgb565_to_888(c)
        after.add(c)
        err = max(abs(qr - r), abs(qg - g), abs(qb - b))
        max_err = max(max_err, err)
        sum_err += err
        opaque += 1
        out[i], out[i + 1], out[i + 2], out[i + 3] = qr, qg, qb, 255
    return bytes(out), {
        "uniqueBefore": len(before), "uniqueAfter": len(after), "maxError": max_err,
        "meanError": round(sum_err / opaque, 4) if opaque else 0.0, "transparent": transparent, "opaque": opaque,
    }


def quantize_rgba_mono1(rgba, threshold=128, alpha_threshold=128):
    """RGBA8 -> black/white RGBA8 (luma threshold), as a 1-bit asset would look."""
    src = bytes(rgba)
    out = bytearray(len(src))
    on = 0
    for i in range(0, len(src) - 3, 4):
        if src[i + 3] < alpha_threshold:
            continue
        luma = (src[i] * 299 + src[i + 1] * 587 + src[i + 2] * 114) // 1000
        v = 255 if luma >= threshold else 0
        on += 1 if v else 0
        out[i], out[i + 1], out[i + 2], out[i + 3] = v, v, v, 255
    return bytes(out), {"on": on}


def target_bytes(width, height, frames, target_format, file_bytes=0):
    """Bytes the asset needs on the device (mirrors estimateAssetBytes in index.ts). None = unknown."""
    frames = frames or 1
    if target_format == "source":
        return file_bytes or None
    if not width or not height:
        return None
    px = width * height * frames
    if target_format == "rgb565":
        return px * 2
    if target_format == "mono1":
        return ((width + 7) // 8) * height * frames
    if target_format == "gray4":
        return (px + 1) // 2
    if target_format == "palette16":
        return (px + 1) // 2 + 32
    if target_format == "palette256":
        return px + 512
    return None


def count_opaque(rgba, alpha_threshold=1):
    """Number of pixels whose alpha is at least `alpha_threshold`."""
    src = bytes(rgba)
    return sum(1 for i in range(3, len(src), 4) if src[i] >= alpha_threshold)

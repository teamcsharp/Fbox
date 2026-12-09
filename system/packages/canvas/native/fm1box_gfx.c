/*
 * fm1box_gfx.c — band renderer for fBox display lists. See fm1box_gfx.h.
 *
 * This file mirrors packages/canvas/src/raster.ts function by function; keep the two in step. Every
 * primitive decides each pixel from the op's own geometry (never from the clip), so rendering a screen
 * band by band produces the same pixels as rendering it at once.
 *
 * Portability notes (C99, clang 4 era):
 *  - no dynamic memory, no floating point, no recursion; stack use is one int32 argument buffer
 *    (FM1BOX_GFX_MAX_ARGS words) plus a small text buffer;
 *  - right shifts are only applied to non-negative values; signed rounding is done on magnitudes;
 *  - 64-bit integers are used only for the ellipse inside test and for slot scaling.
 *
 * HOST-VERIFIED: src/native-gfx.test.ts compiles this file with emitted screens (every widget type, 2D
 * meshes) on a host C compiler and compares every pixel row with the TypeScript rasterizer. Built with
 * the device toolchain by the SDK project build and run in the original-binary emulator with pixel-equal
 * LCD output (system/tests/firmware-mesh-midi.test.ts, tests/results/build-project.json). Not yet run on a
 * physical FM-1.
 */
#include "fm1box_gfx.h"

#define GFX_TURN 4096
#define GFX_MAX_RADIUS 1024
#define GFX_MAX_ELLIPSE 2048
#define GFX_MAX_ARC_RADIUS 4096
#define GFX_MAX_AFFIX 12

/* sin(i * pi / 128) * 16384, i = 0..64 — identical to SIN_Q14 in displaylist.ts. */
static const int16_t gfx_sin_table[65] = {
  0, 402, 804, 1205, 1606, 2006, 2404, 2801, 3196, 3590, 3981, 4370, 4756, 5139, 5520, 5897, 6270, 6639, 7005, 7366, 7723,
  8076, 8423, 8765, 9102, 9434, 9760, 10080, 10394, 10702, 11003, 11297, 11585, 11866, 12140, 12406, 12665, 12916, 13160,
  13395, 13623, 13842, 14053, 14256, 14449, 14635, 14811, 14978, 15137, 15286, 15426, 15557, 15679, 15791, 15893, 15986,
  16069, 16143, 16207, 16261, 16305, 16340, 16364, 16379, 16384
};

typedef struct {
  const fm1box_screen_t *s;
  const fm1box_gfx_state_t *st;
  uint16_t *buf;
  int32_t w;      /* screen width = band stride */
  int32_t buf_y0; /* screen row of band row 0 */
  int32_t bx0, by0, bx1, by1; /* base clip: screen and band */
  int32_t cx0, cy0, cx1, cy1; /* current clip */
} gfx_t;

static int32_t gfx_min(int32_t a, int32_t b) { return a < b ? a : b; }
static int32_t gfx_max(int32_t a, int32_t b) { return a > b ? a : b; }
static int32_t gfx_abs(int32_t a) { return a < 0 ? -a : a; }

/* ---- integer trigonometry ------------------------------------------------------------------ */

static int32_t gfx_quarter(int32_t f) {
  int32_t i = f >> 4, frac = f & 15;
  if (i >= 64) return gfx_sin_table[64];
  return gfx_sin_table[i] + (((gfx_sin_table[i + 1] - gfx_sin_table[i]) * frac) >> 4);
}

int32_t fm1box_gfx_sin_q14(int32_t angle) {
  int32_t a = ((angle % GFX_TURN) + GFX_TURN) % GFX_TURN;
  int32_t q = a >> 10, f = a & 1023;
  switch (q) {
    case 0: return gfx_quarter(f);
    case 1: return gfx_quarter(1024 - f);
    case 2: return -gfx_quarter(f);
    default: return -gfx_quarter(1024 - f);
  }
}

int32_t fm1box_gfx_cos_q14(int32_t angle) { return fm1box_gfx_sin_q14(angle + 1024); }

/* r * q / 16384, rounded half away from zero. */
static int32_t gfx_mul_q14(int32_t r, int32_t q) {
  int32_t v = r * q;
  return v >= 0 ? (v + 8192) >> 14 : -((-v + 8192) >> 14);
}

/* delta * q / 65536, rounded half away from zero. */
static int32_t gfx_scale_q16(int32_t delta, int32_t q) {
  if (delta >= 0) return (int32_t)(((int64_t)delta * q + 32768) >> 16);
  return -(int32_t)((-(int64_t)delta * q + 32768) >> 16);
}

int32_t fm1box_gfx_quantize_q16(int32_t q, int32_t steps) {
  int32_t k;
  if (q < 0) q = 0;
  if (q > 65536) q = 65536;
  if (steps <= 0) return q;
  k = (int32_t)(((int64_t)q * steps + 32768) >> 16);
  return (int32_t)(((int64_t)k * 65536) / steps);
}

int32_t fm1box_gfx_slot_q16(const fm1box_slot_t *slot, int32_t value_milli) {
  int64_t span, num, q;
  if (!slot) return 0;
  span = (int64_t)slot->s1_milli - (int64_t)slot->s0_milli;
  if (span == 0) return fm1box_gfx_quantize_q16(0, slot->steps);
  num = ((int64_t)value_milli - (int64_t)slot->s0_milli) * 65536;
  if (span < 0) { span = -span; num = -num; }
  q = num >= 0 ? (num + span / 2) / span : -((-num + span / 2) / span);
  if (q < 0) q = 0;
  if (q > 65536) q = 65536;
  return fm1box_gfx_quantize_q16((int32_t)q, slot->steps);
}

/* ---- pixel access ---------------------------------------------------------------------------- */

/* Fill [xa, xb) on row y, clipped. */
static void gfx_span(gfx_t *g, int32_t y, int32_t xa, int32_t xb, uint16_t color) {
  uint16_t *p, *e;
  if (y < g->cy0 || y >= g->cy1) return;
  if (xa < g->cx0) xa = g->cx0;
  if (xb > g->cx1) xb = g->cx1;
  if (xa >= xb) return;
  p = g->buf + (size_t)(y - g->buf_y0) * (size_t)g->w + (size_t)xa;
  e = p + (xb - xa);
  while (p < e) *p++ = color;
}

static void gfx_px(gfx_t *g, int32_t x, int32_t y, uint16_t color) {
  if (x < g->cx0 || x >= g->cx1 || y < g->cy0 || y >= g->cy1) return;
  g->buf[(size_t)(y - g->buf_y0) * (size_t)g->w + (size_t)x] = color;
}

/* ---- rectangles ------------------------------------------------------------------------------ */

/* Corner inset of row i (0 = outermost) for corner radius r. */
static int32_t gfx_corner_inset(int32_t r, int32_t i) {
  int32_t yy, lim, k;
  if (i >= r) return 0;
  yy = 2 * (r - i) - 1;
  lim = 4 * r * r;
  for (k = 0; k < r; k++) {
    int32_t xx = 2 * (r - k) - 1;
    if (xx * xx + yy * yy <= lim) break;
  }
  return k;
}

static int32_t gfx_row_inset(int32_t r, int32_t i, int32_t h) {
  if (r <= 0) return 0;
  if (i < r) return gfx_corner_inset(r, i);
  if (i >= h - r) return gfx_corner_inset(r, h - 1 - i);
  return 0;
}

static void gfx_fill_rect(gfx_t *g, int32_t x, int32_t y, int32_t w, int32_t h, int32_t r, uint16_t color) {
  int32_t ya, yb, yy;
  if (w <= 0 || h <= 0) return;
  ya = gfx_max(y, g->cy0);
  yb = gfx_min(y + h, g->cy1);
  if (ya >= yb || x >= g->cx1 || x + w <= g->cx0) return;
  if (r > (w >> 1)) r = w >> 1;
  if (r > (h >> 1)) r = h >> 1;
  if (r > GFX_MAX_RADIUS) r = GFX_MAX_RADIUS;
  for (yy = ya; yy < yb; yy++) {
    int32_t ins = gfx_row_inset(r, yy - y, h);
    gfx_span(g, yy, x + ins, x + w - ins, color);
  }
}

static void gfx_stroke_rect(gfx_t *g, int32_t x, int32_t y, int32_t w, int32_t h, int32_t r, int32_t t, uint16_t color) {
  int32_t ya, yb, yy, hi, ri;
  if (w <= 0 || h <= 0 || t <= 0) return;
  if (2 * t >= w || 2 * t >= h) { gfx_fill_rect(g, x, y, w, h, r, color); return; }
  ya = gfx_max(y, g->cy0);
  yb = gfx_min(y + h, g->cy1);
  if (ya >= yb || x >= g->cx1 || x + w <= g->cx0) return;
  if (r > (w >> 1)) r = w >> 1;
  if (r > (h >> 1)) r = h >> 1;
  if (r > GFX_MAX_RADIUS) r = GFX_MAX_RADIUS;
  hi = h - 2 * t;
  ri = r > t ? r - t : 0;
  for (yy = ya; yy < yb; yy++) {
    int32_t i = yy - y;
    int32_t ins = gfx_row_inset(r, i, h);
    int32_t ins_i;
    if (i < t || i >= h - t) { gfx_span(g, yy, x + ins, x + w - ins, color); continue; }
    ins_i = gfx_row_inset(ri, i - t, hi);
    gfx_span(g, yy, x + ins, x + t + ins_i, color);
    gfx_span(g, yy, x + w - t - ins_i, x + w - ins, color);
  }
}

/* ---- lines ----------------------------------------------------------------------------------- */

static void gfx_line(gfx_t *g, int32_t x0, int32_t y0, int32_t x1, int32_t y1, uint16_t color) {
  int32_t dx, dy, sx, sy, err;
  if ((x0 < g->cx0 && x1 < g->cx0) || (x0 >= g->cx1 && x1 >= g->cx1)) return;
  if ((y0 < g->cy0 && y1 < g->cy0) || (y0 >= g->cy1 && y1 >= g->cy1)) return;
  if (y0 == y1) { gfx_span(g, y0, gfx_min(x0, x1), gfx_max(x0, x1) + 1, color); return; }
  dx = gfx_abs(x1 - x0);
  sx = x0 < x1 ? 1 : -1;
  dy = -gfx_abs(y1 - y0);
  sy = y0 < y1 ? 1 : -1;
  err = dx + dy;
  for (;;) {
    int32_t e2;
    gfx_px(g, x0, y0, color);
    if (x0 == x1 && y0 == y1) break;
    e2 = 2 * err;
    if (e2 >= dy) { err += dy; x0 += sx; }
    if (e2 <= dx) { err += dx; y0 += sy; }
  }
}

/* ---- ellipse, arc ---------------------------------------------------------------------------- */

/* First column (from the box's left edge) inside the ellipse on row i, or -1 when the row is empty. */
static int32_t gfx_ellipse_edge(int32_t w, int32_t h, int32_t i) {
  int64_t yy = 2 * (int64_t)i + 1 - h;
  int64_t ww = (int64_t)w * w, hh = (int64_t)h * h;
  int64_t rhs = ww * hh - yy * yy * ww;
  int32_t half = (w + 1) >> 1, j;
  if (rhs < 0) return -1;
  for (j = 0; j < half; j++) {
    int64_t xx = 2 * (int64_t)j + 1 - w;
    if (xx * xx * hh <= rhs) return j;
  }
  return -1;
}

static void gfx_ellipse(gfx_t *g, int32_t x, int32_t y, int32_t w, int32_t h, int32_t t, uint16_t color) {
  int32_t ya, yb, yy, wi, hi;
  if (w <= 0 || h <= 0 || w > GFX_MAX_ELLIPSE || h > GFX_MAX_ELLIPSE) return;
  if (w <= 2 || h <= 2) { gfx_fill_rect(g, x, y, w, h, 0, color); return; }
  ya = gfx_max(y, g->cy0);
  yb = gfx_min(y + h, g->cy1);
  if (ya >= yb || x >= g->cx1 || x + w <= g->cx0) return;
  wi = w - 2 * t;
  hi = h - 2 * t;
  for (yy = ya; yy < yb; yy++) {
    int32_t i = yy - y;
    int32_t a = gfx_ellipse_edge(w, h, i);
    if (a < 0) continue;
    if (t > 0 && wi > 0 && hi > 0 && i >= t && i < h - t) {
      int32_t b = (wi <= 2 || hi <= 2) ? 0 : gfx_ellipse_edge(wi, hi, i - t);
      if (b >= 0) {
        gfx_span(g, yy, x + a, x + t + b, color);
        gfx_span(g, yy, x + w - t - b, x + w - a, color);
        continue;
      }
    }
    gfx_span(g, yy, x + a, x + w - a, color);
  }
}

static void gfx_arc(gfx_t *g, int32_t cx, int32_t cy, int32_t r, int32_t t, int32_t a0, int32_t a1, uint16_t color) {
  int32_t sweep = a1 - a0;
  int32_t ya, yb, xa, xb, yy, xx, outer, ri, inner, d0x, d0y, d1x, d1y;
  int full, wide;
  if (r <= 0 || r > GFX_MAX_ARC_RADIUS || t <= 0 || sweep <= 0) return;
  ya = gfx_max(cy - r, g->cy0);
  yb = gfx_min(cy + r + 1, g->cy1);
  xa = gfx_max(cx - r, g->cx0);
  xb = gfx_min(cx + r + 1, g->cx1);
  if (ya >= yb || xa >= xb) return;
  outer = r * r + r;
  ri = r - t;
  inner = ri > 0 ? ri * ri + ri : -1;
  full = sweep >= GFX_TURN;
  wide = sweep > GFX_TURN / 2;
  d0x = fm1box_gfx_sin_q14(a0);
  d0y = -fm1box_gfx_cos_q14(a0);
  d1x = fm1box_gfx_sin_q14(a1);
  d1y = -fm1box_gfx_cos_q14(a1);
  for (yy = ya; yy < yb; yy++) {
    int32_t dy = yy - cy;
    uint16_t *row = g->buf + (size_t)(yy - g->buf_y0) * (size_t)g->w;
    for (xx = xa; xx < xb; xx++) {
      int32_t dx = xx - cx;
      int32_t d2 = dx * dx + dy * dy;
      if (d2 > outer || d2 <= inner) continue;
      if (!full) {
        int c0 = d0x * dy - d0y * dx >= 0; /* clockwise from the start direction */
        int c1 = dx * d1y - dy * d1x >= 0; /* counter-clockwise from the end direction */
        if (wide ? !(c0 || c1) : !(c0 && c1)) continue;
      }
      row[xx] = color;
    }
  }
}

/* ---- text ------------------------------------------------------------------------------------ */

static const fm1box_font_t *gfx_font(const gfx_t *g, int32_t index) {
  const fm1box_font_t *f = 0;
  if (g->s->fonts && index >= 0 && index < g->s->font_count) f = g->s->fonts[index];
  if (!f && g->s->fonts && g->s->font_count > 0) f = g->s->fonts[0];
  return f;
}

static const char *gfx_string(const gfx_t *g, int32_t index) {
  if (!g->s->strings || index < 0 || index >= g->s->string_count) return "";
  return g->s->strings[index];
}

/* Glyph index for a character; anything outside the font maps to '?'. */
static int32_t gfx_glyph(const fm1box_font_t *f, int32_t code) {
  int32_t gi = code - f->first;
  if (gi >= 0 && gi < f->count) return gi;
  return 63 - f->first;
}

static int32_t gfx_text_width(const fm1box_font_t *f, const char *str, int32_t scale) {
  int32_t w = 0;
  if (!*str) return 0;
  for (; *str; str++) w += f->widths ? f->widths[gfx_glyph(f, (unsigned char)*str)] : f->advance;
  return (w - f->spacing) * scale;
}

static void gfx_text(gfx_t *g, int32_t x, int32_t y, const fm1box_font_t *f, int32_t scale, uint16_t color, const char *str) {
  int32_t gh, pen = x;
  if (!f || !str) return;
  if (scale < 1) scale = 1;
  gh = f->glyph_h * scale;
  if (y >= g->cy1 || y + gh <= g->cy0) return;
  for (; *str; str++) {
    int32_t gi = gfx_glyph(f, (unsigned char)*str);
    int32_t adv = (f->widths ? f->widths[gi] : f->advance) * scale;
    if (pen < g->cx1 && pen + f->glyph_w * scale > g->cx0) {
      const uint8_t *rows = f->rows + gi * f->glyph_h;
      int32_t r, col, sy;
      for (r = 0; r < f->glyph_h; r++) {
        int32_t bits = rows[r];
        if (bits == 0) continue;
        for (col = 0; col < f->glyph_w; col++) {
          if (!(bits & (0x80 >> col))) continue;
          if (scale == 1) gfx_px(g, pen + col, y + r, color);
          else for (sy = 0; sy < scale; sy++) gfx_span(g, y + r * scale + sy, pen + col * scale, pen + (col + 1) * scale, color);
        }
      }
    }
    pen += adv;
  }
}

/* args: x, y, w, align, font, scale, color, decimals, flags, value, prefix, suffix */
static void gfx_number(gfx_t *g, const int32_t *a) {
  char buf[2 * GFX_MAX_AFFIX + 16];
  char digits[12];
  const fm1box_font_t *f = gfx_font(g, a[4]);
  const char *prefix = gfx_string(g, a[10]);
  const char *suffix = gfx_string(g, a[11]);
  int32_t scale = a[5] < 1 ? 1 : a[5];
  int32_t decimals = a[7], value = a[9];
  int32_t n = 0, nd = 0, i, tw, x;
  uint32_t mag;
  if (!f) return;
  if (decimals < 0) decimals = 0;
  if (decimals > 9) decimals = 9;
  for (i = 0; i < GFX_MAX_AFFIX && prefix[i]; i++) buf[n++] = prefix[i];
  if (value < 0) { buf[n++] = '-'; mag = (uint32_t)0 - (uint32_t)value; }
  else { if (a[8] & 1) buf[n++] = '+'; mag = (uint32_t)value; }
  do { digits[nd++] = (char)('0' + (int)(mag % 10u)); mag /= 10u; } while (mag != 0u);
  while (nd < decimals + 1) digits[nd++] = '0';
  for (i = nd - 1; i >= 0; i--) {
    buf[n++] = digits[i];
    if (i == decimals && decimals > 0) buf[n++] = '.';
  }
  for (i = 0; i < GFX_MAX_AFFIX && suffix[i]; i++) buf[n++] = suffix[i];
  buf[n] = '\0';
  tw = gfx_text_width(f, buf, scale);
  x = a[3] == 1 ? a[0] + (a[2] - tw) / 2 : a[3] == 2 ? a[0] + a[2] - tw : a[0];
  gfx_text(g, x, a[1], f, scale, (uint16_t)a[6], buf);
}

/* ---- images and plots -------------------------------------------------------------------------- */

static void gfx_blit(gfx_t *g, int32_t x, int32_t y, const fm1box_image_t *img, int32_t frame, int32_t scale, uint16_t color) {
  int32_t frames, fh, ya, yb, xa, xb, yy, xx, stride;
  if (!img || !img->data) return;
  if (scale < 1) scale = 1;
  frames = img->frames > 0 ? img->frames : 1;
  fh = img->h / frames;
  if (frame < 0) frame = 0;
  if (frame >= frames) frame = frames - 1;
  ya = gfx_max(y, g->cy0);
  yb = gfx_min(y + fh * scale, g->cy1);
  xa = gfx_max(x, g->cx0);
  xb = gfx_min(x + img->w * scale, g->cx1);
  if (ya >= yb || xa >= xb) return;
  stride = (img->w + 7) >> 3;
  for (yy = ya; yy < yb; yy++) {
    int32_t sy = frame * fh + (yy - y) / scale;
    uint16_t *row = g->buf + (size_t)(yy - g->buf_y0) * (size_t)g->w;
    for (xx = xa; xx < xb; xx++) {
      int32_t sx = (xx - x) / scale;
      if (img->format == FM1BOX_IMG_MONO1) {
        const uint8_t *d = (const uint8_t *)img->data;
        if (d[sy * stride + (sx >> 3)] & (0x80 >> (sx & 7))) row[xx] = color;
      } else {
        uint16_t p = ((const uint16_t *)img->data)[sy * img->w + sx];
        if ((int32_t)p != img->key) row[xx] = p;
      }
    }
  }
}

static int32_t gfx_plot_y(const int8_t *arr, int32_t n, int32_t i, int32_t y, int32_t w, int32_t h) {
  int32_t idx = w > 1 ? (int32_t)(((int64_t)i * (n - 1)) / (w - 1)) : 0;
  int32_t v = arr[idx];
  if (v < -127) v = -127;
  return y + ((127 - v) * (h - 1) + 127) / 254;
}

static void gfx_plot(gfx_t *g, int32_t x, int32_t y, int32_t w, int32_t h, const int8_t *arr, int32_t n, int32_t mode, uint16_t color) {
  int32_t xa, xb, xx, mid;
  if (!arr || w <= 0 || h <= 0 || n <= 0) return;
  xa = gfx_max(x, g->cx0);
  xb = gfx_min(x + w, g->cx1);
  if (xa >= xb || y >= g->cy1 || y + h <= g->cy0) return;
  mid = y + ((h - 1) >> 1);
  for (xx = xa; xx < xb; xx++) {
    int32_t i = xx - x;
    int32_t yi = gfx_plot_y(arr, n, i, y, w, h);
    int32_t lo, hi, yy;
    if (mode == 1) { lo = gfx_min(mid, yi); hi = gfx_max(mid, yi); }
    else if (mode == 2) { lo = yi; hi = y + h - 1; }
    else {
      int32_t yp = i > 0 ? gfx_plot_y(arr, n, i - 1, y, w, h) : yi;
      /* join to the previous column without doubling its pixel */
      lo = yp < yi ? yp + 1 : yi;
      hi = yp > yi ? yp - 1 : yi;
      if (lo > hi) { lo = yi; hi = yi; }
    }
    if (lo < g->cy0) lo = g->cy0;
    if (hi >= g->cy1) hi = g->cy1 - 1;
    for (yy = lo; yy <= hi; yy++) g->buf[(size_t)(yy - g->buf_y0) * (size_t)g->w + (size_t)xx] = color;
  }
}

/* Edge function in doubled coordinates (see gfx_tri). */
static int32_t gfx_edge(int32_t ax, int32_t ay, int32_t bx, int32_t by, int32_t px, int32_t py) {
  return (bx - ax) * (py - ay) - (by - ay) * (px - ax);
}

/* Edge a->b owns pixel centres lying exactly on it when it runs downwards (or leftwards when flat). */
static int32_t gfx_owns(int32_t ax, int32_t ay, int32_t bx, int32_t by) {
  return by > ay || (by == ay && bx < ax);
}

/* Filled triangle; bit-identical to Raster.tri in src/raster.ts. Pixel centres are (2x+1, 2y+1) in doubled
 * coordinates, so with |coordinate| <= 4095 every edge-function product stays below 2^28. */
static void gfx_tri(gfx_t *g, int32_t x0, int32_t y0, int32_t x1, int32_t y1, int32_t x2, int32_t y2, uint16_t color) {
  int32_t area, o0, o1, o2, ya, yb, xa, xb, x, y;
  if (gfx_abs(x0) > 4095 || gfx_abs(y0) > 4095 || gfx_abs(x1) > 4095 || gfx_abs(y1) > 4095 || gfx_abs(x2) > 4095 || gfx_abs(y2) > 4095) return;
  area = gfx_edge(x0, y0, x1, y1, x2, y2);
  if (area == 0) return;
  if (area < 0) { int32_t tx = x1, ty = y1; x1 = x2; y1 = y2; x2 = tx; y2 = ty; }
  o0 = gfx_owns(x1, y1, x2, y2);
  o1 = gfx_owns(x2, y2, x0, y0);
  o2 = gfx_owns(x0, y0, x1, y1);
  ya = gfx_max(gfx_min(y0, gfx_min(y1, y2)), g->cy0);
  yb = gfx_min(gfx_max(y0, gfx_max(y1, y2)) + 1, g->cy1);
  xa = gfx_max(gfx_min(x0, gfx_min(x1, x2)), g->cx0);
  xb = gfx_min(gfx_max(x0, gfx_max(x1, x2)) + 1, g->cx1);
  for (y = ya; y < yb; y++) {
    int32_t py = 2 * y + 1, run = -1;
    for (x = xa; x < xb; x++) {
      int32_t px = 2 * x + 1;
      int32_t w0 = gfx_edge(2 * x1, 2 * y1, 2 * x2, 2 * y2, px, py);
      int32_t w1 = gfx_edge(2 * x2, 2 * y2, 2 * x0, 2 * y0, px, py);
      int32_t w2 = gfx_edge(2 * x0, 2 * y0, 2 * x1, 2 * y1, px, py);
      int32_t inside = (w0 > 0 || (w0 == 0 && o0)) && (w1 > 0 || (w1 == 0 && o1)) && (w2 > 0 || (w2 == 0 && o2));
      if (inside) { if (run < 0) run = x; }
      else if (run >= 0) { gfx_span(g, y, run, x, color); run = -1; }
    }
    if (run >= 0) gfx_span(g, y, run, xb, color);
  }
}

/* ---- band renderer ----------------------------------------------------------------------------- */

void fm1box_gfx_render_band(const fm1box_screen_t *screen, const fm1box_gfx_state_t *state,
                            int32_t y0, int32_t rows, uint16_t *band) {
  gfx_t g;
  int32_t a[FM1BOX_GFX_MAX_ARGS];
  uint32_t off = 0;
  uint32_t pc = 0;

  if (!screen || !screen->ops || !band || rows <= 0) return;
  g.s = screen;
  g.st = state;
  g.buf = band;
  g.w = screen->width;
  g.buf_y0 = y0;
  g.bx0 = 0;
  g.bx1 = screen->width;
  g.by0 = gfx_max(0, y0);
  g.by1 = gfx_min(screen->height, y0 + rows);
  if (g.bx0 >= g.bx1 || g.by0 >= g.by1) return;
  g.cx0 = g.bx0; g.cy0 = g.by0; g.cx1 = g.bx1; g.cy1 = g.by1;

  while (off < screen->op_words) {
    int32_t head = screen->ops[off];
    int32_t code = head & 0xff;
    int32_t words = (head >> 8) & 0x7f;
    int32_t argc = words > FM1BOX_GFX_MAX_ARGS ? FM1BOX_GFX_MAX_ARGS : words;
    int32_t i;
    if (code == FM1BOX_OP_END) break;
    if (off + 1u + (uint32_t)words > screen->op_words) break; /* truncated table */
    for (i = 0; i < argc; i++) a[i] = screen->ops[off + 1u + (uint32_t)i];
    for (; i < 16; i++) a[i] = 0;
    if (code == FM1BOX_OP_NUMBER) {
      /* merge value lo/hi words into one logical argument; strings follow */
      a[9] = (int32_t)(((uint32_t)(uint16_t)a[9]) | ((uint32_t)(uint16_t)a[10] << 16));
      a[10] = a[11];
      a[11] = a[12];
    }
    while (pc < screen->patch_count && screen->patches[pc].op < off) pc++;
    while (pc < screen->patch_count && screen->patches[pc].op == off) {
      const fm1box_patch_t *p = &screen->patches[pc++];
      int32_t q = (state && state->slots && p->slot < screen->slot_count) ? state->slots[p->slot] : 0;
      if (p->arg < FM1BOX_GFX_MAX_ARGS) a[p->arg] += gfx_scale_q16(p->delta, q);
    }
    switch (code) {
      case FM1BOX_OP_CLIP:
        g.cx0 = gfx_max(g.bx0, a[0]);
        g.cy0 = gfx_max(g.by0, a[1]);
        g.cx1 = gfx_min(g.bx1, a[0] + a[2]);
        g.cy1 = gfx_min(g.by1, a[1] + a[3]);
        break;
      case FM1BOX_OP_FILL_RECT: gfx_fill_rect(&g, a[0], a[1], a[2], a[3], a[4], (uint16_t)a[5]); break;
      case FM1BOX_OP_STROKE_RECT: gfx_stroke_rect(&g, a[0], a[1], a[2], a[3], a[4], a[5], (uint16_t)a[6]); break;
      case FM1BOX_OP_LINE: gfx_line(&g, a[0], a[1], a[2], a[3], (uint16_t)a[4]); break;
      case FM1BOX_OP_ELLIPSE: gfx_ellipse(&g, a[0], a[1], a[2], a[3], a[4], (uint16_t)a[5]); break;
      case FM1BOX_OP_ARC: gfx_arc(&g, a[0], a[1], a[2], a[3], a[4], a[5], (uint16_t)a[6]); break;
      case FM1BOX_OP_NEEDLE: {
        int32_t s = fm1box_gfx_sin_q14(a[4]), c = fm1box_gfx_cos_q14(a[4]);
        gfx_line(&g, a[0] + gfx_mul_q14(a[2], s), a[1] - gfx_mul_q14(a[2], c),
                 a[0] + gfx_mul_q14(a[3], s), a[1] - gfx_mul_q14(a[3], c), (uint16_t)a[5]);
        break;
      }
      case FM1BOX_OP_POLYLINE: {
        int32_t n = a[2];
        const int32_t *p = a + 3;
        if (n > (argc - 3) / 2) n = (argc - 3) / 2;
        if (n > FM1BOX_GFX_MAX_POLY_POINTS) n = FM1BOX_GFX_MAX_POLY_POINTS;
        if (n == 1) gfx_line(&g, p[0], p[1], p[0], p[1], (uint16_t)a[0]);
        for (i = 0; i + 1 < n; i++) gfx_line(&g, p[i * 2], p[i * 2 + 1], p[i * 2 + 2], p[i * 2 + 3], (uint16_t)a[0]);
        if (a[1] && n > 2) gfx_line(&g, p[n * 2 - 2], p[n * 2 - 1], p[0], p[1], (uint16_t)a[0]);
        break;
      }
      case FM1BOX_OP_TEXT: gfx_text(&g, a[0], a[1], gfx_font(&g, a[2]), a[3], (uint16_t)a[4], gfx_string(&g, a[5])); break;
      case FM1BOX_OP_NUMBER: gfx_number(&g, a); break;
      case FM1BOX_OP_BLIT:
        if (screen->images && a[2] >= 0 && a[2] < screen->image_count) gfx_blit(&g, a[0], a[1], &screen->images[a[2]], a[3], a[4], (uint16_t)a[5]);
        break;
      case FM1BOX_OP_PLOT:
        if (screen->arrays && a[4] >= 0 && a[4] < screen->array_count) {
          const fm1box_array_t *arr = &screen->arrays[a[4]];
          const int8_t *data = (state && state->arrays && state->arrays[a[4]]) ? state->arrays[a[4]] : arr->data;
          gfx_plot(&g, a[0], a[1], a[2], a[3], data, arr->n, a[5], (uint16_t)a[6]);
        }
        break;
      case FM1BOX_OP_TRI: gfx_tri(&g, a[0], a[1], a[2], a[3], a[4], a[5], (uint16_t)a[6]); break;
      default: break; /* unknown op: skip (forward compatibility) */
    }
    off += 1u + (uint32_t)words;
  }
}

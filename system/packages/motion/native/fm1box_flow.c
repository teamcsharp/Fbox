/*
 * fm1box_flow.c - FM1box screen-flow and transition runtime. See fm1box_flow.h.
 *
 * C99, no dynamic allocation, no floating point, no 64-bit arithmetic. Every function here mirrors a
 * function of the TypeScript reference (packages/motion/src):
 *   fm1box_guard_eval        guard.ts   runGuardBytecode
 *   fm1box_ease_q15 ...      easing.ts  easeQ15 / timeToQ15 / lerpQ15
 *   fm1box_track_sample ...  motion.ts  sampleTrack / sampleTracks / blend565 / compositeRows
 *   fm1box_flow_dispatch ... flow.ts    createFlowRuntime (dispatch / tick)
 *
 * STATUS: matches the reference on a host compiler (src/c-equivalence.test.ts); UNVERIFIED on the
 * target - it has not been built with the device toolchain or run in an emulator or on hardware.
 * Treat any behavioural difference from the TypeScript as a bug in this file.
 */
#include "fm1box_flow.h"

/* ---- small helpers -------------------------------------------------------------------------- */
static uint8_t bit_get(const uint8_t *bits, uint16_t i) { return (uint8_t)((bits[i >> 3] >> (i & 7u)) & 1u); }
static void bit_set(uint8_t *bits, uint16_t i) { bits[i >> 3] = (uint8_t)(bits[i >> 3] | (1u << (i & 7u))); }
static void bit_clr(uint8_t *bits, uint16_t i) { bits[i >> 3] = (uint8_t)(bits[i >> 3] & ~(1u << (i & 7u))); }

static int32_t imax(int32_t a, int32_t b) { return a > b ? a : b; }
static int32_t imin(int32_t a, int32_t b) { return a < b ? a : b; }
static int32_t iwrap(int32_t v, int32_t m) { return ((v % m) + m) % m; }
/* floor(d / 2) for negative d too (matches `d >> 1` in the reference) */
static int32_t floor_half(int32_t d) { return d >= 0 ? d / 2 : -((-d + 1) / 2); }

/* ---- guards --------------------------------------------------------------------------------- */
int32_t fm1box_guard_eval(const uint8_t *code, uint16_t length, uint16_t offset, const int32_t *vars, uint8_t var_count) {
  int32_t stack[FM1BOX_GUARD_STACK];
  uint8_t sp = 0;
  uint32_t pc = offset;
  for (;;) {
    uint8_t op;
    if (pc >= length) return 0;
    op = code[pc++];
    switch (op) {
      case FM1BOX_G_END:
        return sp > 0 ? stack[sp - 1] : 0;
      case FM1BOX_G_PUSH8:
        if (sp >= FM1BOX_GUARD_STACK || pc >= length) return 0;
        stack[sp++] = (int32_t)(int8_t)code[pc++];
        break;
      case FM1BOX_G_PUSH32: {
        uint32_t v;
        if (sp >= FM1BOX_GUARD_STACK || pc + 3u >= length) return 0;
        v = (uint32_t)code[pc] | ((uint32_t)code[pc + 1u] << 8) | ((uint32_t)code[pc + 2u] << 16) | ((uint32_t)code[pc + 3u] << 24);
        pc += 4u;
        stack[sp++] = (int32_t)v;
        break;
      }
      case FM1BOX_G_LOAD: {
        uint8_t idx;
        if (sp >= FM1BOX_GUARD_STACK || pc >= length) return 0;
        idx = code[pc++];
        if (idx >= var_count) return 0;
        stack[sp++] = vars[idx];
        break;
      }
      case FM1BOX_G_NOT:
        if (sp < 1) return 0;
        stack[sp - 1] = stack[sp - 1] == 0 ? 1 : 0;
        break;
      case FM1BOX_G_EQ: case FM1BOX_G_NE: case FM1BOX_G_LT: case FM1BOX_G_LE:
      case FM1BOX_G_GT: case FM1BOX_G_GE: case FM1BOX_G_AND: case FM1BOX_G_OR: {
        int32_t a, b, r;
        if (sp < 2) return 0;
        b = stack[--sp];
        a = stack[sp - 1];
        if (op == FM1BOX_G_EQ) r = a == b;
        else if (op == FM1BOX_G_NE) r = a != b;
        else if (op == FM1BOX_G_LT) r = a < b;
        else if (op == FM1BOX_G_LE) r = a <= b;
        else if (op == FM1BOX_G_GT) r = a > b;
        else if (op == FM1BOX_G_GE) r = a >= b;
        else if (op == FM1BOX_G_AND) r = (a != 0) && (b != 0);
        else r = (a != 0) || (b != 0);
        stack[sp - 1] = r;
        break;
      }
      default:
        return 0;
    }
  }
}

/* ---- easing --------------------------------------------------------------------------------- */
static uint32_t bounce_sq(int32_t d) {
  uint32_t m = (uint32_t)(d < 0 ? -d : d);
  uint32_t sq = (m * m) >> 15; /* m <= 32768, so m * m <= 2^30 */
  return (sq * 121u) >> 4;     /* 7.5625 = 121 / 16 */
}

uint16_t fm1box_ease_q15(uint8_t easing, uint32_t u) {
  uint32_t r, v;
  if (u == 0u) return 0u;
  if (u >= FM1BOX_Q15_ONE) return (uint16_t)FM1BOX_Q15_ONE;
  switch (easing) {
    case FM1BOX_EASE_LINEAR:
      return (uint16_t)u;
    case FM1BOX_EASE_IN:
      return (uint16_t)((u * u) >> 15);
    case FM1BOX_EASE_OUT:
      r = FM1BOX_Q15_ONE - u;
      return (uint16_t)(FM1BOX_Q15_ONE - ((r * r) >> 15));
    case FM1BOX_EASE_IN_OUT:
      if (u < FM1BOX_Q15_HALF) return (uint16_t)((u * u) >> 14);
      r = FM1BOX_Q15_ONE - u;
      return (uint16_t)(FM1BOX_Q15_ONE - ((r * r) >> 14));
    case FM1BOX_EASE_STEP:
      return 0u;
    case FM1BOX_EASE_BOUNCE:
      if (u < 11916u) v = bounce_sq((int32_t)u);
      else if (u < 23831u) v = bounce_sq((int32_t)u - 17873) + 24576u;
      else if (u < 29789u) v = bounce_sq((int32_t)u - 26810) + 30720u;
      else v = bounce_sq((int32_t)u - 31279) + 32256u;
      return (uint16_t)(v > FM1BOX_Q15_ONE ? FM1BOX_Q15_ONE : v);
    default:
      return (uint16_t)u;
  }
}

uint16_t fm1box_time_q15(uint32_t elapsed_ms, uint32_t duration_ms) {
  if (duration_ms == 0u || elapsed_ms >= duration_ms) return (uint16_t)FM1BOX_Q15_ONE;
  return (uint16_t)((elapsed_ms * FM1BOX_Q15_ONE) / duration_ms); /* elapsed < 65536 ms */
}

int16_t fm1box_lerp_q15(int16_t a, int16_t b, uint16_t e) {
  int32_t d;
  uint32_t mag, step;
  if (e == 0u) return a;
  if (e >= FM1BOX_Q15_ONE) return b;
  d = (int32_t)b - (int32_t)a;
  mag = (uint32_t)(d < 0 ? -d : d);
  step = (mag * (uint32_t)e + FM1BOX_Q15_HALF) >> 15; /* mag <= 65535: fits in 32 bits */
  return (int16_t)(d < 0 ? (int32_t)a - (int32_t)step : (int32_t)a + (int32_t)step);
}

/* ---- motion sampling ------------------------------------------------------------------------ */
int16_t fm1box_track_sample(const fm1box_flow_tables_t *t, const fm1box_track_t *track, uint32_t t_ms) {
  const fm1box_key_t *k = t->keys + track->first_key;
  uint16_t n = track->key_count;
  uint16_t i = 0;
  uint16_t u;
  if (n == 0u) return 0;
  if (t_ms < k[0].t_ms) return k[0].value;
  if (t_ms >= k[n - 1u].t_ms) return k[n - 1u].value;
  while ((uint16_t)(i + 1u) < n && k[i + 1u].t_ms <= t_ms) i++;
  u = fm1box_time_q15(t_ms - k[i].t_ms, (uint32_t)k[i + 1u].t_ms - (uint32_t)k[i].t_ms);
  return fm1box_lerp_q15(k[i].value, k[i + 1u].value, fm1box_ease_q15(k[i].easing, u));
}

static void layer_defaults(fm1box_layer_t *layer, int16_t w, int16_t h) {
  uint8_t p;
  for (p = 0; p < FM1BOX_PROP_COUNT; p++) layer->v[p] = 0;
  layer->v[FM1BOX_PROP_W] = w;
  layer->v[FM1BOX_PROP_H] = h;
  layer->v[FM1BOX_PROP_OPACITY] = 255;
  layer->v[FM1BOX_PROP_CLIP_W] = w;
  layer->v[FM1BOX_PROP_CLIP_H] = h;
}

void fm1box_motion_sample(const fm1box_flow_tables_t *t, uint8_t motion, uint32_t t_ms, fm1box_layer_t layers[3],
                          fm1box_widget_fn fn, void *user) {
  const fm1box_motion_t *m;
  uint16_t i;
  layer_defaults(&layers[FM1BOX_TARGET_FROM], (int16_t)t->display_w, (int16_t)t->display_h);
  layer_defaults(&layers[FM1BOX_TARGET_TO], (int16_t)t->display_w, (int16_t)t->display_h);
  layer_defaults(&layers[FM1BOX_TARGET_SPRITE], 0, 0);
  if (motion >= t->motion_count) return;
  m = &t->motions[motion];
  if (m->sprite != FM1BOX_NONE8 && m->sprite < t->sprite_count) {
    layer_defaults(&layers[FM1BOX_TARGET_SPRITE], (int16_t)t->sprites[m->sprite].width, (int16_t)t->sprites[m->sprite].height);
  }
  if (t_ms > m->duration_ms) t_ms = m->duration_ms;
  for (i = 0; i < m->track_count; i++) {
    const fm1box_track_t *tr = &t->tracks[m->first_track + i];
    int16_t value;
    if (tr->key_count == 0u || tr->prop >= FM1BOX_PROP_COUNT) continue;
    value = fm1box_track_sample(t, tr, t_ms);
    if (tr->target <= FM1BOX_TARGET_SPRITE) layers[tr->target].v[tr->prop] = value;
    else if (fn) fn(user, tr->widget, tr->prop, value);
  }
}

void fm1box_flow_apply_widgets(const fm1box_flow_t *f, fm1box_widget_fn fn, void *user) {
  fm1box_layer_t layers[3];
  if (!f->tr.active || !fn) return;
  fm1box_motion_sample(f->t, f->tr.motion, f->time_ms - f->tr.start_ms, layers, fn, user);
}

/* ---- pixels --------------------------------------------------------------------------------- */
uint8_t fm1box_opacity_a5(int16_t opacity) {
  int32_t o = opacity < 0 ? 0 : (opacity > 255 ? 255 : opacity);
  return (uint8_t)((o + 4) >> 3);
}

uint16_t fm1box_blend565(uint16_t fg, uint16_t bg, uint8_t a5) {
  uint32_t f, b, m;
  if (a5 == 0u) return bg;
  if (a5 >= 32u) return fg;
  f = ((uint32_t)fg | ((uint32_t)fg << 16)) & 0x07E0F81Fu;
  b = ((uint32_t)bg | ((uint32_t)bg << 16)) & 0x07E0F81Fu;
  m = ((f * a5 + b * (32u - a5)) >> 5) & 0x07E0F81Fu; /* each field has 5 spare bits: no carry between channels */
  return (uint16_t)((m | (m >> 16)) & 0xFFFFu);
}

static void mix_row(uint16_t *out_row, int32_t x, const uint16_t *src, int32_t lx0, int32_t lx1, int32_t sx, int32_t lw,
                    uint8_t a5, int32_t key) {
  int32_t lx;
  for (lx = lx0; lx < lx1; lx++) {
    uint16_t c = src[sx == 0 ? lx : iwrap(lx + sx, lw)];
    if (key >= 0 && (int32_t)c == key) continue;
    out_row[x + lx] = a5 >= 32u ? c : fm1box_blend565(c, out_row[x + lx], a5);
  }
}

void fm1box_flow_compose_band(const fm1box_flow_t *f, uint16_t band_y, uint16_t band_rows, uint16_t *band,
                              uint16_t *scratch, const fm1box_compose_hooks_t *hooks) {
  const fm1box_flow_tables_t *t = f->t;
  const int32_t W = (int32_t)t->display_w;
  const int32_t H = (int32_t)t->display_h;
  const int32_t band_lo = (int32_t)band_y;
  const int32_t band_hi = (int32_t)band_y + (int32_t)band_rows;
  fm1box_layer_t layers[3];
  const fm1box_motion_t *m = 0;
  uint32_t i;
  uint32_t n = (uint32_t)W * (uint32_t)band_rows;
  uint8_t L;

  for (i = 0; i < n; i++) band[i] = hooks->background;
  if (!f->tr.active) {
    if (f->state != FM1BOX_NONE8 && band_lo < H) {
      hooks->render_rows(hooks->user, f->state, band_y, (uint16_t)(imin(band_hi, H) - band_lo), band);
    }
    return;
  }
  fm1box_motion_sample(t, f->tr.motion, f->time_ms - f->tr.start_ms, layers, 0, 0);
  if (f->tr.motion < t->motion_count) m = &t->motions[f->tr.motion];

  for (L = 0; L < 3u; L++) {
    const int16_t *v = layers[L].v;
    const uint8_t a5 = fm1box_opacity_a5(v[FM1BOX_PROP_OPACITY]);
    const int32_t sx = v[FM1BOX_PROP_SCROLL_X];
    const int32_t sy = v[FM1BOX_PROP_SCROLL_Y];
    int32_t lw = W, lh = H, x = v[FM1BOX_PROP_X], y = v[FM1BOX_PROP_Y];
    int32_t lx0, lx1, py_lo, py_hi, py;
    if (L == FM1BOX_TARGET_SPRITE) {
      if (!m || m->sprite == FM1BOX_NONE8 || m->sprite >= t->sprite_count || !hooks->sprite_row) continue;
      lw = (int32_t)t->sprites[m->sprite].width;
      lh = (int32_t)t->sprites[m->sprite].height;
      x += floor_half(W - lw);
      y += floor_half(H - lh);
    }
    if (a5 == 0u || lw <= 0 || lh <= 0) continue;
    lx0 = imax(imax(0, v[FM1BOX_PROP_CLIP_X]), -x);
    lx1 = imin(imin(lw, (int32_t)v[FM1BOX_PROP_CLIP_X] + (int32_t)v[FM1BOX_PROP_CLIP_W]), W - x);
    if (lx1 <= lx0) continue;
    /* display rows of this band in which the layer is visible */
    py_lo = imax(band_lo, y + imax(0, v[FM1BOX_PROP_CLIP_Y]));
    py_hi = imin(imin(band_hi, H), y + imin(lh, (int32_t)v[FM1BOX_PROP_CLIP_Y] + (int32_t)v[FM1BOX_PROP_CLIP_H]));
    if (py_hi <= py_lo) continue;

    if (L == FM1BOX_TARGET_SPRITE) {
      int32_t frame = v[FM1BOX_PROP_FRAME];
      const int32_t frames = (int32_t)t->sprites[m->sprite].frames;
      if (frames <= 0) continue;
      if (frame < 0) frame = 0;
      if (frame > frames - 1) frame = frames - 1;
      for (py = py_lo; py < py_hi; py++) {
        const uint16_t *row = hooks->sprite_row(hooks->user, m->sprite, (uint16_t)frame, (uint16_t)iwrap(py - y + sy, lh));
        if (row) mix_row(band + (uint32_t)(py - band_lo) * (uint32_t)W, x, row, lx0, lx1, sx, lw, a5, hooks->sprite_key);
      }
    } else {
      const uint8_t screen = L == FM1BOX_TARGET_FROM ? f->tr.from : f->tr.to;
      /* direct: the layer's rows can be rendered straight into the band (no scratch buffer) */
      const uint8_t direct = (uint8_t)(a5 >= 32u && x == 0 && sx == 0 && lx0 == 0 && lx1 == W);
      if (sy == 0) {
        const uint16_t rows = (uint16_t)(py_hi - py_lo);
        uint16_t *dst = band + (uint32_t)(py_lo - band_lo) * (uint32_t)W;
        if (direct) {
          hooks->render_rows(hooks->user, screen, (uint16_t)(py_lo - y), rows, dst);
        } else {
          uint16_t r;
          hooks->render_rows(hooks->user, screen, (uint16_t)(py_lo - y), rows, scratch);
          for (r = 0; r < rows; r++) mix_row(dst + (uint32_t)r * (uint32_t)W, x, scratch + (uint32_t)r * (uint32_t)W, lx0, lx1, sx, lw, a5, -1);
        }
      } else {
        /* vertical scroll wraps: source rows are not contiguous, so go row by row */
        for (py = py_lo; py < py_hi; py++) {
          uint16_t *dst = band + (uint32_t)(py - band_lo) * (uint32_t)W;
          const uint16_t src_y = (uint16_t)iwrap(py - y + sy, lh);
          if (direct) {
            hooks->render_rows(hooks->user, screen, src_y, 1u, dst);
          } else {
            hooks->render_rows(hooks->user, screen, src_y, 1u, scratch);
            mix_row(dst, x, scratch, lx0, lx1, sx, lw, a5, -1);
          }
        }
      }
    }
  }
}

/* ---- state machine -------------------------------------------------------------------------- */
void fm1box_flow_init(fm1box_flow_t *f, const fm1box_flow_tables_t *tables) {
  uint16_t i;
  f->t = tables;
  f->time_ms = 0;
  f->entered_ms = 0;
  f->last_input_ms = 0;
  f->timer_fired = 0;
  f->state = tables->initial_state < tables->state_count ? tables->initial_state : (uint8_t)FM1BOX_NONE8;
  f->queued = 0;
  f->queued_index = 0;
  f->tr.active = 0;
  f->tr.from = (uint8_t)FM1BOX_NONE8;
  f->tr.to = (uint8_t)FM1BOX_NONE8;
  f->tr.motion = (uint8_t)FM1BOX_NONE8;
  f->tr.start_ms = 0;
  f->tr.duration_ms = 0;
  for (i = 0; i < FM1BOX_FLOW_MAX_VARS; i++) f->vars[i] = (i < tables->var_count) ? tables->var_init[i] : 0;
  f->vars[0] = 0;
  for (i = 0; i < FM1BOX_FLOW_CONTROL_BYTES; i++) {
    f->held[i] = 0;
    f->pressed[i] = 0;
    f->long_fired[i] = 0;
    f->has_last[i] = 0;
  }
  for (i = 0; i < FM1BOX_FLOW_MAX_CONTROLS; i++) {
    f->press_ms[i] = 0;
    f->last_press_ms[i] = 0;
  }
}

static uint8_t var_count_of(const fm1box_flow_t *f) {
  return f->t->var_count < FM1BOX_FLOW_MAX_VARS ? f->t->var_count : (uint8_t)FM1BOX_FLOW_MAX_VARS;
}

static uint8_t trig_match(uint8_t type, uint8_t event, uint16_t ref, uint32_t param, const fm1box_flow_event_t *ev) {
  if (type != ev->type) return 0;
  switch (type) {
    case FM1BOX_TRIG_BUTTON:
    case FM1BOX_TRIG_ENCODER:
      return (uint8_t)(event == ev->event && ref == ev->ref);
    case FM1BOX_TRIG_MIDI:
      return (uint8_t)(event == ev->event && (ref == FM1BOX_NONE16 || ref == ev->ref));
    case FM1BOX_TRIG_TIMER:
      return (uint8_t)(param == (uint32_t)ev->value);
    case FM1BOX_TRIG_STATE:
      return (uint8_t)(ref == ev->ref);
    case FM1BOX_TRIG_BOOT:
      return 1;
    default:
      return 0;
  }
}

static uint8_t modifier_ok(const fm1box_flow_t *f, uint8_t modifier) {
  if (modifier == FM1BOX_NONE8) return 1;
  if (modifier >= FM1BOX_FLOW_MAX_CONTROLS) return 0;
  return bit_get(f->held, modifier);
}

static void flow_start(fm1box_flow_t *f, uint8_t to, uint8_t motion) {
  const fm1box_flow_tables_t *t = f->t;
  uint32_t duration = (motion != FM1BOX_NONE8 && motion < t->motion_count) ? t->motions[motion].duration_ms : 0u;
  f->tr.from = f->state != FM1BOX_NONE8 ? f->state : to;
  f->tr.to = to;
  f->tr.motion = duration > 0u ? motion : (uint8_t)FM1BOX_NONE8;
  f->tr.start_ms = f->time_ms;
  f->tr.duration_ms = duration;
  f->tr.active = (uint8_t)(duration > 0u);
  f->state = to;
  f->entered_ms = f->time_ms + duration;
  f->timer_fired = 0;
  f->queued = 0;
}

/* Find what `ev` navigates to from the current state: 1 = edge, 2 = action, 0 = nothing. */
static uint8_t find_navigation(const fm1box_flow_t *f, const fm1box_flow_event_t *ev, uint16_t only_edge, uint16_t *index) {
  const fm1box_flow_tables_t *t = f->t;
  const fm1box_flow_state_t *st;
  uint8_t pass;
  uint16_t i;
  if (f->state == FM1BOX_NONE8 || f->state >= t->state_count) return 0;
  st = &t->states[f->state];
  for (pass = 0; pass < 2u; pass++) { /* pass 0: edges with a modifier, pass 1: edges without */
    for (i = 0; i < st->edge_count; i++) {
      const uint16_t ei = (uint16_t)(st->first_edge + i);
      const fm1box_flow_edge_t *e = &t->edges[ei];
      if ((e->modifier != FM1BOX_NONE8) != (pass == 0u)) continue;
      if (only_edge != FM1BOX_NONE16 && ei != only_edge) continue;
      if (!trig_match(e->trig_type, e->trig_event, e->ref, e->param, ev) || !modifier_ok(f, e->modifier)) continue;
      if (e->guard == FM1BOX_NONE16 || fm1box_guard_eval(t->guards, t->guard_bytes, e->guard, f->vars, var_count_of(f)) != 0) {
        *index = ei;
        return 1;
      }
    }
  }
  if (only_edge != FM1BOX_NONE16) return 0;
  for (pass = 0; pass < 2u; pass++) {
    for (i = 0; i < t->action_count; i++) {
      const fm1box_flow_action_t *a = &t->actions[i];
      if (a->kind != FM1BOX_ACTION_NAVIGATE || (a->modifier != FM1BOX_NONE8) != (pass == 0u)) continue;
      if (a->scope != FM1BOX_NONE8 && a->scope != f->state) continue;
      if (trig_match(a->trig_type, a->trig_event, a->ref, 0u, ev) && modifier_ok(f, a->modifier)) {
        *index = i;
        return 2;
      }
    }
  }
  return 0;
}

static void start_found(fm1box_flow_t *f, uint8_t found, uint16_t index) {
  if (found == 1u) flow_start(f, f->t->edges[index].to, f->t->edges[index].motion);
  else flow_start(f, f->t->actions[index].target, (uint8_t)FM1BOX_NONE8);
}

static uint8_t flow_navigate(fm1box_flow_t *f, const fm1box_flow_event_t *ev, uint16_t only_edge) {
  uint16_t index = 0;
  const uint8_t found = find_navigation(f, ev, only_edge, &index);
  if (!found) return 0;
  if (f->tr.active) {
    if (f->t->during_transition == FM1BOX_POLICY_IGNORE) return FM1BOX_FLOW_IGNORED;
    if (f->t->during_transition == FM1BOX_POLICY_QUEUE) {
      f->queued = found;
      f->queued_index = index;
      return FM1BOX_FLOW_QUEUED;
    }
  }
  start_found(f, found, index);
  return FM1BOX_FLOW_NAVIGATED;
}

static void set_var(fm1box_flow_t *f, uint16_t var, int32_t value, uint8_t *changed, uint8_t *changed_count) {
  if (var == 0u || var >= var_count_of(f)) return; /* slot 0 is the read-only event value */
  if (f->vars[var] == value) return;
  f->vars[var] = value;
  if (*changed_count < FM1BOX_FLOW_MAX_CHANGED) changed[(*changed_count)++] = (uint8_t)var;
}

/* Phase A: bookkeeping and variable updates. Phase B: navigation. Phase C: state-change triggers. */
static uint8_t flow_process(fm1box_flow_t *f, const fm1box_flow_event_t *ev, uint16_t only_edge) {
  const fm1box_flow_tables_t *t = f->t;
  uint8_t changed[FM1BOX_FLOW_MAX_CHANGED];
  uint8_t changed_count = 0;
  uint8_t result = 0;
  uint8_t self_changed = 0;
  uint16_t i;

  if (ev->type <= FM1BOX_TRIG_MIDI) { /* input event: idle timers start over */
    f->last_input_ms = f->time_ms;
    if (f->state != FM1BOX_NONE8 && f->state < t->state_count) {
      const fm1box_flow_state_t *st = &t->states[f->state];
      for (i = 0; i < st->edge_count && i < 32u; i++) {
        const fm1box_flow_edge_t *e = &t->edges[st->first_edge + i];
        if (e->trig_type == FM1BOX_TRIG_TIMER && (e->flags & FM1BOX_EDGE_FLAG_IDLE)) f->timer_fired &= ~((uint32_t)1u << i);
      }
    }
  }
  f->vars[0] = ev->value;
  if (ev->type == FM1BOX_TRIG_STATE) set_var(f, ev->ref, ev->value, changed, &changed_count);
  for (i = 0; i < t->action_count; i++) {
    const fm1box_flow_action_t *a = &t->actions[i];
    if (a->kind != FM1BOX_ACTION_SET_VAR) continue;
    if (a->scope != FM1BOX_NONE8 && a->scope != f->state) continue;
    if (trig_match(a->trig_type, a->trig_event, a->ref, 0u, ev) && modifier_ok(f, a->modifier)) {
      set_var(f, a->target, a->value, changed, &changed_count);
    }
  }
  if (changed_count > 0u) result |= FM1BOX_FLOW_VARS_CHANGED;
  if (ev->type == FM1BOX_TRIG_STATE) {
    for (i = 0; i < changed_count; i++) if (changed[i] == ev->ref) self_changed = 1;
  }
  /* a state event only navigates when the variable really changed */
  if (ev->type != FM1BOX_TRIG_STATE || self_changed) result |= flow_navigate(f, ev, only_edge);
  for (i = 0; i < changed_count; i++) {
    fm1box_flow_event_t se;
    if (ev->type == FM1BOX_TRIG_STATE && changed[i] == ev->ref) continue;
    se.type = (uint8_t)FM1BOX_TRIG_STATE;
    se.event = 0;
    se.ref = changed[i];
    se.value = f->vars[changed[i]];
    f->vars[0] = se.value;
    result |= flow_navigate(f, &se, (uint16_t)FM1BOX_NONE16);
  }
  return result;
}

uint8_t fm1box_flow_dispatch(fm1box_flow_t *f, const fm1box_flow_event_t *ev) {
  fm1box_flow_event_t e = *ev;
  uint8_t synth_double = 0;
  uint8_t result;
  if (e.type == FM1BOX_TRIG_BUTTON) {
    e.value = e.event == FM1BOX_EV_RELEASE ? 0 : 1;
    if (e.ref < FM1BOX_FLOW_MAX_CONTROLS) {
      const uint16_t c = e.ref;
      if (e.event == FM1BOX_EV_PRESS) {
        bit_set(f->held, c);
        bit_set(f->pressed, c);
        f->press_ms[c] = f->time_ms;
        bit_clr(f->long_fired, c);
        if (f->t->synthesize_gestures && bit_get(f->has_last, c) && f->time_ms - f->last_press_ms[c] <= f->t->double_press_ms) {
          synth_double = 1;
          bit_clr(f->has_last, c);
        } else {
          bit_set(f->has_last, c);
          f->last_press_ms[c] = f->time_ms;
        }
      } else if (e.event == FM1BOX_EV_RELEASE) {
        bit_clr(f->held, c);
        bit_clr(f->pressed, c);
      } else if (e.event == FM1BOX_EV_LONG) {
        bit_set(f->long_fired, c);
      }
    }
  }
  result = flow_process(f, &e, (uint16_t)FM1BOX_NONE16);
  if (synth_double) {
    e.event = (uint8_t)FM1BOX_EV_DOUBLE;
    e.value = 1;
    result |= flow_process(f, &e, (uint16_t)FM1BOX_NONE16);
  }
  return result;
}

uint8_t fm1box_flow_button(fm1box_flow_t *f, uint16_t control, uint8_t pressed) {
  fm1box_flow_event_t e;
  e.type = (uint8_t)FM1BOX_TRIG_BUTTON;
  e.event = (uint8_t)(pressed ? FM1BOX_EV_PRESS : FM1BOX_EV_RELEASE);
  e.ref = control;
  e.value = pressed ? 1 : 0;
  return fm1box_flow_dispatch(f, &e);
}

uint8_t fm1box_flow_set_var(fm1box_flow_t *f, uint8_t var, int32_t value) {
  fm1box_flow_event_t e;
  e.type = (uint8_t)FM1BOX_TRIG_STATE;
  e.event = 0;
  e.ref = var;
  e.value = value;
  return fm1box_flow_dispatch(f, &e);
}

uint8_t fm1box_flow_tick(fm1box_flow_t *f, uint32_t delta_ms) {
  const fm1box_flow_tables_t *t = f->t;
  const uint32_t target = f->time_ms + delta_ms;
  uint32_t instant = 0;
  uint8_t have_instant = 0;
  uint8_t same_instant = 0;
  uint8_t result = 0;
  for (;;) {
    uint32_t due = 0;
    int8_t kind = -1; /* 0 transition end, 1 long press, 2 timer */
    uint16_t which = 0;
    uint16_t i;
    if (f->tr.active) {
      due = f->tr.start_ms + f->tr.duration_ms;
      kind = 0;
    }
    if (t->synthesize_gestures) {
      for (i = 0; i < t->control_count && i < FM1BOX_FLOW_MAX_CONTROLS; i++) {
        uint32_t at;
        if (!bit_get(f->pressed, i) || bit_get(f->long_fired, i)) continue;
        at = f->press_ms[i] + t->long_press_ms;
        if (kind < 0 || at < due) { due = at; kind = 1; which = i; }
      }
    }
    if (!f->tr.active && f->state != FM1BOX_NONE8 && f->state < t->state_count) {
      const fm1box_flow_state_t *st = &t->states[f->state];
      for (i = 0; i < st->edge_count && i < 32u; i++) {
        const fm1box_flow_edge_t *e = &t->edges[st->first_edge + i];
        uint32_t base, at;
        if (e->trig_type != FM1BOX_TRIG_TIMER || ((f->timer_fired >> i) & 1u)) continue;
        base = ((e->flags & FM1BOX_EDGE_FLAG_IDLE) && f->last_input_ms > f->entered_ms) ? f->last_input_ms : f->entered_ms;
        at = base + e->param;
        if (kind < 0 || at < due) { due = at; kind = 2; which = i; }
      }
    }
    if (kind < 0 || due > target) break;
    if (due > f->time_ms) f->time_ms = due;
    if (!have_instant || f->time_ms != instant) { instant = f->time_ms; have_instant = 1; same_instant = 0; }
    if (++same_instant > FM1BOX_FLOW_MAX_EVENTS_PER_INSTANT) { result |= FM1BOX_FLOW_OVERRUN; break; }
    if (kind == 0) {
      const uint8_t q = f->queued;
      const uint16_t qi = f->queued_index;
      f->tr.active = 0;
      f->queued = 0;
      if (q) { start_found(f, q, qi); result |= FM1BOX_FLOW_NAVIGATED; }
    } else if (kind == 1) {
      fm1box_flow_event_t e;
      bit_set(f->long_fired, which);
      e.type = (uint8_t)FM1BOX_TRIG_BUTTON;
      e.event = (uint8_t)FM1BOX_EV_LONG;
      e.ref = which;
      e.value = 1;
      result |= flow_process(f, &e, (uint16_t)FM1BOX_NONE16);
    } else {
      const fm1box_flow_state_t *st = &t->states[f->state];
      const uint16_t ei = (uint16_t)(st->first_edge + which);
      fm1box_flow_event_t e;
      f->timer_fired |= (uint32_t)1u << which;
      e.type = (uint8_t)FM1BOX_TRIG_TIMER;
      e.event = 0;
      e.ref = 0;
      e.value = (int32_t)t->edges[ei].param;
      result |= flow_process(f, &e, ei);
    }
  }
  if (target > f->time_ms) f->time_ms = target;
  return result;
}

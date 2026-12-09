/* SPDX-License-Identifier: MIT
 * fBox application glue: implements fm1box_app.h for a project designed in fBox, on top of the code the
 * editors generate from the project document.
 *
 *   screens      @fm1box/canvas emitScreenC   -> fm1box_screens.c   + fm1box_gfx.c   (band renderer)
 *   flow         @fm1box/motion emitFlowC     -> fm1box_flow_tables.c + fm1box_flow.c (state machine, transitions)
 *   instrument   @fm1box/instruments emitProjectGraphC -> fm1box_graph.c + fm1box_dsp.c (voices, kernels)
 *   bindings     @fm1box/sdk (generated)      -> fm1box_bindings.c  (flow state -> screen, panel -> control numbers)
 *
 * Platform-independent: it talks to the device only through fm1box_app.h, so it builds on every platform that
 * has an adapter (fm1box_hal_<platform>.c). Absent parts are compiled out by fm1box_bindings.h.
 *
 * Concurrency: the DSP graph is driven only from the audio interrupt. Note / controller events are queued by
 * the main loop (single-word stores) and applied at the top of the next audio block, as the instrument
 * emitter requires (fm1box_graph.h: "queue MIDI and drain the queue at the top of the audio callback").
 * This unit is compiled without hardware float: no float value crosses into the main loop.
 */
#include <stdint.h>
#include "fm1box_app.h"
#include "fm1box_project.h"
#include "fm1box_bindings.h"
#if FM1BOX_HAS_SCREENS
#include "fm1box_gfx.h"
#include "fm1box_screens.h"
#endif
#if FM1BOX_HAS_FLOW
#include "fm1box_flow.h"
#include "fm1box_flow_tables.h"
#endif

#if FM1BOX_HAS_DSP
/* fm1box_graph.h is not included: it redefines FM1BOX_BLOCK_FRAMES without the `u` suffix. These are its
 * integer-only entry points (packages/instruments/src/emit-c.ts, header template). */
void fm1box_graph_init(void);
void fm1box_dsp_render(int32_t *out, uint32_t frames);
void fm1box_note_on(int note, int velocity);
void fm1box_note_off(int note);
void fm1box_cc(int controller, int value);
void fm1box_all_notes_off(void);
#endif

/* ---- event queue main loop -> audio interrupt ------------------------------------------------------- */
#define EVQ 64u                                  /* power of two */
#define EV_NOTE_ON 1u
#define EV_NOTE_OFF 2u
#define EV_CC 3u
#define EV_ALL_OFF 4u
static volatile uint32_t evq[EVQ];
static volatile uint32_t evq_w, evq_r;
static volatile uint32_t evq_dropped;

static void post(uint32_t kind, uint32_t a, uint32_t b)
{
    uint32_t w = evq_w;
    if (w - evq_r >= EVQ) {                      /* full: drop (counted), never block the main loop */
        evq_dropped++;
        return;
    }
    evq[w & (EVQ - 1u)] = kind | (a & 0xFFu) << 8 | (b & 0xFFu) << 16;
    __asm__ volatile("" ::: "memory");          /* the slot is written before the index is published */
    evq_w = w + 1u;
}

static volatile uint8_t dsp_ready;

void fm1box_app_render(int32_t *out, uint32_t frames)
{
#if FM1BOX_HAS_DSP
    uint32_t r = evq_r;
    while (r != evq_w) {
        uint32_t e = evq[r & (EVQ - 1u)];
        uint32_t a = (e >> 8) & 0xFFu, b = (e >> 16) & 0xFFu;
        switch (e & 0xFFu) {
        case EV_NOTE_ON: fm1box_note_on((int)a, (int)b); break;
        case EV_NOTE_OFF: fm1box_note_off((int)a); break;
        case EV_CC: fm1box_cc((int)a, (int)b); break;
        case EV_ALL_OFF: fm1box_all_notes_off(); break;
        default: break;
        }
        r++;
    }
    evq_r = r;
    if (dsp_ready)
        fm1box_dsp_render(out, frames);
#else
    (void)out;
    (void)frames;
#endif
}

/* ---- screens and flow ------------------------------------------------------------------------------ */
#if FM1BOX_HAS_SCREENS
#define BAND_ROWS FM1BOX_GEN_BAND_ROWS
/* Band buffers live in the POOL region (not zeroed, not stored in flash). */
static uint16_t band[FM1BOX_LCD_W * BAND_ROWS] __attribute__((section(".pool"), aligned(4)));
#if FM1BOX_HAS_FLOW
static uint16_t scratch[FM1BOX_LCD_W * BAND_ROWS] __attribute__((section(".pool"), aligned(4)));
static fm1box_flow_t flow;
#endif
/* Q16 binding values of the screen being rendered. MIDI-bound slots follow the latest MIDI values (see
 * bind_slots); slots bound to other sources stay 0 (parameters, audio, device and state are not fed yet). */
static int32_t slot_values[FM1BOX_GEN_MAX_SLOTS];
static const fm1box_gfx_state_t gfx_state = { slot_values, 0 };
static uint8_t shown_state = 0xFFu, was_moving, screen_dirty = 1, midi_dirty;
static uint32_t last_ms, last_draw_ms;

/* Latest MIDI values for `midi` bindings, in the units of @fm1box/canvas sourceRange(): note / velocity /
 * cc / aftertouch / program 0..127, gate 0..1, pitch bend -8192..8191. Before the first message each one has
 * the value the editor preview uses (the bottom of its range). Written only by fm1box_app_midi (main loop). */
static int32_t midi_note, midi_velocity, midi_gate, midi_aftertouch, midi_program, midi_bend = -8192;
static uint8_t midi_cc[128];

/* Binding reference kinds understood by midi_value(). */
#define MREF_NONE 0
#define MREF_NOTE 1
#define MREF_VELOCITY 2
#define MREF_GATE 3
#define MREF_AFTERTOUCH 4
#define MREF_PROGRAM 5
#define MREF_BEND 6
#define MREF_CC 7

/* Whether NUL-terminated `s` equals `lit` (no library calls in this unit). */
static int ref_is(const char *s, const char *lit)
{
    while (*s && *s == *lit) { s++; lit++; }
    return *s == *lit;
}

/* Classify a midi binding ref ("note", "velocity", "gate", "aftertouch", "program", "pitchbend", "cc:N").
 * Returns an MREF_* kind; for "cc:N" stores N (0..127) in *cc. Unknown refs (e.g. "clock") give MREF_NONE. */
static int midi_ref(const char *ref, int32_t *cc)
{
    if (!ref) return MREF_NONE;
    if (ref_is(ref, "note")) return MREF_NOTE;
    if (ref_is(ref, "velocity")) return MREF_VELOCITY;
    if (ref_is(ref, "gate")) return MREF_GATE;
    if (ref_is(ref, "aftertouch")) return MREF_AFTERTOUCH;
    if (ref_is(ref, "program")) return MREF_PROGRAM;
    if (ref_is(ref, "pitchbend")) return MREF_BEND;
    if (ref[0] == 'c' && ref[1] == 'c' && ref[2] == ':' && ref[3] >= '0' && ref[3] <= '9') {
        int32_t n = 0;
        const char *p = ref + 3;
        while (*p >= '0' && *p <= '9' && n < 1000) n = n * 10 + (*p++ - '0');
        if (*p || n > 127) return MREF_NONE;
        *cc = n;
        return MREF_CC;
    }
    return MREF_NONE;
}

/* Current value of a midi binding ref, in source units; 0 for unknown refs. */
static int32_t midi_value(const char *ref)
{
    int32_t cc = 0;
    switch (midi_ref(ref, &cc)) {
    case MREF_NOTE: return midi_note;
    case MREF_VELOCITY: return midi_velocity;
    case MREF_GATE: return midi_gate;
    case MREF_AFTERTOUCH: return midi_aftertouch;
    case MREF_PROGRAM: return midi_program;
    case MREF_BEND: return midi_bend;
    case MREF_CC: return midi_cc[cc];
    default: return 0;
    }
}

/* Fill slot_values for screen `s` before rendering it: MIDI-bound slots get the latest MIDI value mapped
 * through the slot's range (fm1box_gfx_slot_q16, value in thousandths), every other slot 0. Called per
 * rendered band because a transition renders two screens whose slot tables differ. */
static void bind_slots(const fm1box_screen_t *s)
{
    uint32_t i;
    for (i = 0; i < s->slot_count && i < FM1BOX_GEN_MAX_SLOTS; i++) {
        const fm1box_slot_t *slot = &s->slots[i];
        slot_values[i] = slot->source == FM1BOX_SRC_MIDI ? fm1box_gfx_slot_q16(slot, midi_value(slot->ref) * 1000) : 0;
    }
}

static const fm1box_screen_t *screen_of(uint32_t state)
{
    return state < FM1BOX_GEN_STATE_COUNT ? fm1box_state_screen[state] : 0;
}

/* Whether the screen shown in `state` has a slot bound to the MIDI ref kind `kind` (and controller `cc`). */
static int screen_uses_midi(uint32_t state, int kind, int32_t cc)
{
    const fm1box_screen_t *s = screen_of(state);
    uint32_t i;
    if (!s) return 0;
    for (i = 0; i < s->slot_count; i++) {
        int32_t c = -1;
        if (s->slots[i].source == FM1BOX_SRC_MIDI && midi_ref(s->slots[i].ref, &c) == kind && (kind != MREF_CC || c == cc))
            return 1;
    }
    return 0;
}

static void render_rows(void *user, uint8_t state, uint16_t y, uint16_t rows, uint16_t *dst)
{
    const fm1box_screen_t *s = screen_of(state);
    (void)user;
    if (s) {
        bind_slots(s);
        fm1box_gfx_render_band(s, &gfx_state, y, rows, dst);
    } else {
        uint32_t i;
        for (i = 0; i < (uint32_t)rows * FM1BOX_LCD_W; i++)
            dst[i] = FM1BOX_GEN_BACKGROUND;
    }
}

static uint32_t current_state(void)
{
#if FM1BOX_HAS_FLOW
    return flow.state == FM1BOX_NONE8 ? FM1BOX_GEN_FIRST_STATE : flow.state;
#else
    return FM1BOX_GEN_FIRST_STATE;
#endif
}

static void draw_screen(void)
{
    uint32_t y;
#if FM1BOX_HAS_FLOW
    fm1box_compose_hooks_t hooks;
    hooks.user = 0;
    hooks.render_rows = render_rows;
    hooks.sprite_row = 0;
    hooks.background = FM1BOX_GEN_BACKGROUND;
    hooks.sprite_key = -1;
#endif
    for (y = 0; y < FM1BOX_LCD_H; y += BAND_ROWS) {
        uint32_t rows = FM1BOX_LCD_H - y < BAND_ROWS ? FM1BOX_LCD_H - y : BAND_ROWS;
#if FM1BOX_HAS_FLOW
        if (flow.state != FM1BOX_NONE8)
            fm1box_flow_compose_band(&flow, (uint16_t)y, (uint16_t)rows, band, scratch, &hooks);
        else
#endif
            render_rows(0, (uint8_t)current_state(), (uint16_t)y, (uint16_t)rows, band);
        fm1box_lcd_blit(0, y, FM1BOX_LCD_W, rows, band);
    }
}
#endif

#if FM1BOX_HAS_FLOW
static void flow_event(uint8_t type, uint8_t event, uint16_t ref, int32_t value)
{
    fm1box_flow_event_t ev;
    ev.type = type;
    ev.event = event;
    ev.ref = ref;
    ev.value = value;
    (void)fm1box_flow_dispatch(&flow, &ev);
}
#endif

/* ---- fm1box_app.h ------------------------------------------------------------------------------------ */
void fm1box_app_init(void)
{
    /* Called before audio starts, and again by the adapter after an update session overwrote the screen
     * (audio is running then): the graph and the flow are initialised once, the screen is redrawn each time. */
    static uint8_t started;
    if (!started) {
        started = 1;
#if FM1BOX_HAS_DSP
        fm1box_graph_init();
        dsp_ready = 1;
#endif
#if FM1BOX_HAS_FLOW
        fm1box_flow_init(&flow, &fm1box_flow_tables);
        flow_event(FM1BOX_TRIG_BOOT, 0, 0, 0);
#endif
    }
#if FM1BOX_HAS_SCREENS
    screen_dirty = 1;
    last_ms = fm1box_millis();
#else
    fm1box_lcd_fill(0, 0, FM1BOX_LCD_W, FM1BOX_LCD_H, FM1BOX_GEN_BACKGROUND);
#endif
}

void fm1box_app_tick(uint32_t now_ms)
{
#if FM1BOX_HAS_SCREENS
    uint32_t state;
    uint8_t moving = 0;
#if FM1BOX_HAS_FLOW
    uint32_t dt = now_ms - last_ms;
    if (dt) {
        (void)fm1box_flow_tick(&flow, dt);
        last_ms = now_ms;
    }
    moving = flow.tr.active;
#endif
    state = current_state();
    if (moving) {
        if (now_ms - last_draw_ms >= FM1BOX_GEN_FRAME_MS) {   /* transition frames, rate-limited */
            draw_screen();
            last_draw_ms = now_ms;
        }
    } else if (screen_dirty || was_moving || state != shown_state
               || (midi_dirty && now_ms - last_draw_ms >= FM1BOX_GEN_FRAME_MS)) {   /* MIDI-bound widgets, rate-limited */
        draw_screen();                                       /* includes the final frame of a transition */
        last_draw_ms = now_ms;
        screen_dirty = 0;
        midi_dirty = 0;
    }
    was_moving = moving;
    shown_state = (uint8_t)state;
#else
    (void)now_ms;
#endif
}

void fm1box_app_key(uint32_t key, uint32_t down)
{
    if (key >= FM1BOX_NOTE_KEYS)
        return;
    fm1box_led(FM1BOX_BUTTONS + key, down);
#if FM1BOX_HAS_DSP
    post(down ? EV_NOTE_ON : EV_NOTE_OFF, FM1BOX_KEY0_MIDI + key, down ? 100u : 0u);
#endif
#if FM1BOX_HAS_FLOW
    if (fm1box_ctrl_key[key] != 0xFFu)
        (void)fm1box_flow_button(&flow, fm1box_ctrl_key[key], (uint8_t)(down != 0u));
#endif
}

void fm1box_app_button(uint32_t button, uint32_t down)
{
    if (button >= FM1BOX_BUTTONS)
        return;
#if FM1BOX_HAS_FLOW
    if (fm1box_ctrl_button[button] != 0xFFu)
        (void)fm1box_flow_button(&flow, fm1box_ctrl_button[button], (uint8_t)(down != 0u));
#else
    (void)down;
#endif
}

void fm1box_app_encoder(uint32_t encoder, int32_t steps)
{
    if (encoder >= FM1BOX_ENCODERS || steps == 0)
        return;
#if FM1BOX_HAS_FLOW
    if (fm1box_ctrl_encoder[encoder] != 0xFFu)
        flow_event(FM1BOX_TRIG_ENCODER, steps > 0 ? FM1BOX_EV_CW : FM1BOX_EV_CCW, fm1box_ctrl_encoder[encoder], steps > 0 ? steps : -steps);
#endif
}

/* Incoming MIDI (main loop): note / controller events go to the DSP queue and the flow; the latest values are
 * also kept for `midi` widget bindings, and the screen is marked for a (rate-limited) redraw when the shown
 * screen has a binding to the value that changed. Channel is ignored for bindings (any channel). */
void fm1box_app_midi(uint8_t status, uint8_t data1, uint8_t data2)
{
    uint8_t kind = status & 0xF0u;
#if FM1BOX_HAS_SCREENS
    {
        uint32_t shown = current_state();
        int changed = 0;
        if (kind == 0x90u && data2) {
            midi_note = data1; midi_velocity = data2; midi_gate = 1;
            changed = screen_uses_midi(shown, MREF_NOTE, 0) || screen_uses_midi(shown, MREF_VELOCITY, 0) || screen_uses_midi(shown, MREF_GATE, 0);
        } else if (kind == 0x80u || kind == 0x90u) {
            midi_gate = 0;                           /* note and velocity keep their last values, as in the preview */
            changed = screen_uses_midi(shown, MREF_GATE, 0);
        } else if (kind == 0xB0u && data1 < 128u) {
            midi_cc[data1] = data2;
            changed = screen_uses_midi(shown, MREF_CC, data1);
        } else if (kind == 0xC0u) {
            midi_program = data1;
            changed = screen_uses_midi(shown, MREF_PROGRAM, 0);
        } else if (kind == 0xD0u) {
            midi_aftertouch = data1;
            changed = screen_uses_midi(shown, MREF_AFTERTOUCH, 0);
        } else if (kind == 0xE0u) {
            midi_bend = (int32_t)(((uint32_t)data2 << 7) | data1) - 8192;
            changed = screen_uses_midi(shown, MREF_BEND, 0);
        }
        if (changed)
            midi_dirty = 1;
    }
#endif
#if FM1BOX_HAS_DSP
    if (kind == 0x90u && data2)
        post(EV_NOTE_ON, data1, data2);
    else if (kind == 0x80u || kind == 0x90u)
        post(EV_NOTE_OFF, data1, 0);
    else if (kind == 0xB0u && (data1 == 123u || data1 == 120u))
        post(EV_ALL_OFF, 0, 0);
    else if (kind == 0xB0u)
        post(EV_CC, data1, data2);
#endif
#if FM1BOX_HAS_FLOW
    if (kind == 0x90u && data2)
        flow_event(FM1BOX_TRIG_MIDI, FM1BOX_EV_NOTE_ON, data1, data2);
    else if (kind == 0x80u || kind == 0x90u)
        flow_event(FM1BOX_TRIG_MIDI, FM1BOX_EV_NOTE_OFF, data1, 0);
    else if (kind == 0xB0u)
        flow_event(FM1BOX_TRIG_MIDI, FM1BOX_EV_CC, data1, data2);
    else if (kind == 0xC0u)
        flow_event(FM1BOX_TRIG_MIDI, FM1BOX_EV_PROGRAM, data1, data1);
#endif
    (void)kind;
    (void)data2;
}

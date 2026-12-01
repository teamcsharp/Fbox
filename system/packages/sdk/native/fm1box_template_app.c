/* SPDX-License-Identifier: MIT
 * FM1box template application: the smallest complete instrument.
 *
 *   screen   the project name, a 27-key keyboard that lights the keys that sound, a voice counter
 *   sound    a 6-voice sine with a short attack and release, played from the panel keys and from USB MIDI
 *   knobs    encoder 0 shifts the octave
 *
 * This file is yours: FM1box copies it to src/app.c when a project has no sources yet. It talks to the
 * device only through fm1box_app.h, and uses the tables FM1box generates from the project
 * (fm1box_project.h, fm1box_tables.h).
 */
#include "fm1box_app.h"
#include "fm1box_project.h"
#include "fm1box_tables.h"

#define VOICES 6u
#define ATTACK_STEP 512      /* per sample: 0 -> full in about 1.5 ms */
#define RELEASE_STEP 24      /* per sample: full -> 0 in about 31 ms */

typedef struct {
    volatile uint32_t inc;   /* phase increment; written by the main loop, read by the audio ISR */
    volatile int32_t target; /* envelope target 0..32767 (0 = released) */
    uint32_t phase;          /* audio ISR only */
    int32_t amp;             /* audio ISR only */
    volatile uint8_t note;   /* MIDI note that owns the voice */
    volatile uint32_t age;
} voice_t;

static voice_t voice[VOICES];
static uint32_t age_counter;
static int32_t octave;       /* -2..+2 */
static uint32_t held_keys;   /* panel keys currently down */
static uint8_t dirty_keys, dirty_title, dirty_status;
static uint32_t shown_keys = ~0u, shown_voices = ~0u;

/* ---- sound ------------------------------------------------------------------------------------ */
void fm1box_app_render(int32_t *out, uint32_t frames)
{
    uint32_t v, n;
    for (v = 0; v < VOICES; v++) {
        voice_t *p = &voice[v];
        uint32_t inc = p->inc, phase = p->phase;
        int32_t target = p->target, amp = p->amp;
        if (target == 0 && amp == 0)
            continue;
        for (n = 0; n < frames; n++) {
            int32_t s;
            if (amp < target) { amp += ATTACK_STEP; if (amp > target) amp = target; }
            else if (amp > target) { amp -= RELEASE_STEP; if (amp < target) amp = target; }
            phase += inc;
            s = ((int32_t)fm1box_sine[phase >> 24] * amp) >> 15;      /* Q15 */
            s <<= 6;                                                  /* Q21: headroom for the voices to sum */
            out[2u * n] += s;
            out[2u * n + 1u] += s;
        }
        p->phase = phase;
        p->amp = amp;
    }
    for (n = 0; n < 2u * frames; n++) {
        if (out[n] > FM1BOX_SAMPLE_MAX) out[n] = FM1BOX_SAMPLE_MAX;
        else if (out[n] < -FM1BOX_SAMPLE_MAX) out[n] = -FM1BOX_SAMPLE_MAX;
    }
}

static void note_on(uint32_t note, uint32_t velocity)
{
    uint32_t v, pick = 0, oldest = ~0u;
    if (note > 127u)
        return;
    for (v = 0; v < VOICES; v++) {                    /* a free voice, else the oldest */
        if (voice[v].target == 0) { pick = v; oldest = 0; break; }
        if (voice[v].age < oldest) { oldest = voice[v].age; pick = v; }
    }
    voice[pick].note = (uint8_t)note;
    voice[pick].age = ++age_counter;
    voice[pick].inc = fm1box_phase_inc[note];
    voice[pick].target = (int32_t)(velocity * 258u);  /* 127 -> 32766 */
    dirty_status = 1;
}

static void note_off(uint32_t note)
{
    uint32_t v;
    for (v = 0; v < VOICES; v++)
        if (voice[v].target != 0 && voice[v].note == note)
            voice[v].target = 0;
    dirty_status = 1;
}

/* ---- screen ----------------------------------------------------------------------------------- */
static void draw_text(uint32_t x, uint32_t y, const char *s, uint16_t fg, uint16_t bg)
{
    static uint16_t cell[12u * 16u];                  /* one glyph at 2x, with a column of spacing */
    for (; *s; s++, x += 12u) {
        const uint8_t *g = fm1box_glyph(*s);
        uint32_t col, row;
        if (x + 12u > FM1BOX_LCD_W)
            return;
        for (row = 0; row < 16u; row++)
            for (col = 0; col < 12u; col++) {
                uint32_t on = row < 14u && col < 10u && ((g[col >> 1] >> (row >> 1)) & 1u);
                cell[row * 12u + col] = on ? fg : bg;
            }
        fm1box_lcd_blit(x, y, 12u, 16u, cell);
    }
}

static int is_black(uint32_t key)                     /* key 0 = F */
{
    static const uint8_t black[12] = { 0, 1, 0, 1, 0, 1, 0, 0, 1, 0, 1, 0 };   /* F F# G G# A A# B C C# D D# E */
    return black[key % 12u];
}

static void draw_key(uint32_t key, uint32_t on)
{
    uint16_t c = on ? FM1BOX_COLOR_ACCENT : is_black(key) ? 0x2104 : 0xFFFF;
    fm1box_lcd_fill(12u + key * 8u, is_black(key) ? 150u : 150u, 7u, is_black(key) ? 30u : 48u, c);
    if (is_black(key))
        fm1box_lcd_fill(12u + key * 8u, 180u, 7u, 18u, 0x0000);
}

static void draw_all(void)
{
    uint32_t k;
    fm1box_lcd_fill(0, 0, FM1BOX_LCD_W, 32u, FM1BOX_COLOR_TITLE);
    draw_text(8u, 8u, FM1BOX_PROJECT_NAME, 0xFFFF, FM1BOX_COLOR_TITLE);
    fm1box_lcd_fill(0, 32u, FM1BOX_LCD_W, FM1BOX_LCD_H - 32u, 0x0000);
    draw_text(8u, 48u, "FM1BOX TEMPLATE", 0x8410, 0x0000);
    for (k = 0; k < FM1BOX_NOTE_KEYS; k++)
        draw_key(k, 0);
    shown_keys = 0;
    shown_voices = ~0u;
    dirty_status = 1;
}

static void draw_status(void)
{
    uint32_t v, sounding = 0;
    char text[] = "VOICES 0  OCT +0";
    for (v = 0; v < VOICES; v++)
        if (voice[v].target != 0)
            sounding++;
    if (sounding == shown_voices && !dirty_status)
        return;
    shown_voices = sounding;
    text[7] = (char)('0' + sounding);
    text[14] = octave < 0 ? '-' : '+';
    text[15] = (char)('0' + (octave < 0 ? -octave : octave));
    draw_text(8u, 80u, text, 0xFFFF, 0x0000);
    fm1box_lcd_fill(8u, 104u, 224u, 8u, 0x2104);
    if (sounding)
        fm1box_lcd_fill(8u, 104u, sounding * (224u / VOICES), 8u, FM1BOX_COLOR_ACCENT);
}

/* ---- events ----------------------------------------------------------------------------------- */
void fm1box_app_init(void)
{
    dirty_title = 1;
}

void fm1box_app_tick(uint32_t now_ms)
{
    (void)now_ms;
    if (dirty_title) {
        dirty_title = 0;
        draw_all();
    }
    if (dirty_keys || shown_keys != held_keys) {
        uint32_t k, d = shown_keys ^ held_keys;
        dirty_keys = 0;
        for (k = 0; k < FM1BOX_NOTE_KEYS; k++)
            if (d & (1u << k)) {
                draw_key(k, (held_keys >> k) & 1u);
                fm1box_led(14u + k, (held_keys >> k) & 1u);
            }
        shown_keys = held_keys;
    }
    if (dirty_status) {
        draw_status();
        dirty_status = 0;
    }
}

void fm1box_app_key(uint32_t key, uint32_t down)
{
    uint32_t note = (uint32_t)((int32_t)(FM1BOX_KEY0_MIDI + key) + 12 * octave);
    if (down) {
        held_keys |= 1u << key;
        note_on(note, 100u);
        fm1box_midi_out(0x90u, (uint8_t)note, 100u);
    } else {
        held_keys &= ~(1u << key);
        note_off(note);
        fm1box_midi_out(0x80u, (uint8_t)note, 0u);
    }
    dirty_keys = 1;
}

void fm1box_app_button(uint32_t button, uint32_t down)
{
    if (!down)
        return;
    if (button == 0u && octave > -2) octave--;        /* OCT- */
    if (button == 1u && octave < 2) octave++;         /* OCT+ */
    dirty_status = 1;
}

void fm1box_app_encoder(uint32_t encoder, int32_t steps)
{
    if (encoder != 0u)
        return;
    octave += steps > 0 ? 1 : -1;
    if (octave > 2) octave = 2;
    if (octave < -2) octave = -2;
    dirty_status = 1;
}

void fm1box_app_midi(uint8_t status, uint8_t data1, uint8_t data2)
{
    uint32_t kind = status & 0xF0u;
    if (kind == 0x90u && data2)
        note_on(data1, data2);
    else if (kind == 0x80u || kind == 0x90u)
        note_off(data1);
}

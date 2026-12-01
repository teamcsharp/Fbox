/* SPDX-License-Identifier: MIT
 * FM1box application interface.
 *
 * The contract between the platform adapter (fm1box_hal_<platform>.c) and the application: FM1box-generated
 * code and anything the user writes under src/. The application never touches hardware registers; the adapter
 * never knows what the application does. Porting FM1box output to another platform means writing one adapter.
 *
 * Contexts
 *   main loop   fm1box_app_init, fm1box_app_tick and every input / MIDI event. May draw, may take time.
 *   audio ISR   fm1box_app_render only. No drawing, no blocking, no division-heavy work: one block must finish
 *               well inside FM1BOX_BLOCK_FRAMES / FM1BOX_SAMPLE_RATE seconds.
 * State shared between the two must be written with single word-sized stores (see the template app).
 */
#ifndef FM1BOX_APP_H
#define FM1BOX_APP_H
#include <stdint.h>

#define FM1BOX_LCD_W 240u
#define FM1BOX_LCD_H 240u
#define FM1BOX_BLOCK_FRAMES 128u
#define FM1BOX_NOTE_KEYS 27u     /* note key 0 = F3 (MIDI 53) .. 26 = G5 (MIDI 79) */
#define FM1BOX_KEY0_MIDI 53u
#define FM1BOX_BUTTONS 14u
#define FM1BOX_ENCODERS 7u
/* Audio samples are signed Q23 in int32_t (range -8388608..8388607), stereo interleaved L,R. */
#define FM1BOX_SAMPLE_MAX 8388607

/* ---- implemented by the application ---------------------------------------------------------------- */
void fm1box_app_init(void);
/* Called continuously from the main loop with the uptime in milliseconds. */
void fm1box_app_tick(uint32_t now_ms);
/* Audio ISR: `out` holds `frames` stereo frames, already zeroed. Add your signal. */
void fm1box_app_render(int32_t *out, uint32_t frames);
void fm1box_app_key(uint32_t key, uint32_t down);
void fm1box_app_button(uint32_t button, uint32_t down);
/* steps > 0: clockwise. */
void fm1box_app_encoder(uint32_t encoder, int32_t steps);
/* One channel-voice MIDI message from USB or the TRS MIDI IN jack (status 0x80..0xEF). */
void fm1box_app_midi(uint8_t status, uint8_t data1, uint8_t data2);

/* ---- provided by the platform adapter ------------------------------------------------------------ */
uint32_t fm1box_millis(void);
/* RGB565, top-left origin. Blocking; main loop only. */
void fm1box_lcd_fill(uint32_t x, uint32_t y, uint32_t w, uint32_t h, uint16_t rgb565);
/* `pixels`: w*h row-major RGB565 values, in RAM or flash. */
void fm1box_lcd_blit(uint32_t x, uint32_t y, uint32_t w, uint32_t h, const uint16_t *pixels);
/* LED of a panel key: ids 0..13 buttons, 14..40 note keys. */
void fm1box_led(uint32_t id, uint32_t on);
/* MASTER potentiometer, 0..1023. */
int32_t fm1box_master_pot(void);
/* Queue one channel-voice message to USB MIDI out; dropped when no host is listening. */
void fm1box_midi_out(uint8_t status, uint8_t data1, uint8_t data2);

#endif

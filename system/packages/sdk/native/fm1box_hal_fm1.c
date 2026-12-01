/* SPDX-License-Identifier: MPL-2.0
 * FM1box platform adapter for the M-VAVE FM-1 on felucca-bsp (https://github.com/hugelton/felucca-bsp, MPL-2.0).
 *
 * Bring-up, the boot guard, the update entry and the main-loop skeleton follow felucca-bsp
 * examples/hwtest/hwtest.c (Copyright (C) 2026 Leo Kuroshita, Hügelton Instruments, MPL-2.0); the audio
 * interrupt follows the contract documented in boards/fm1/fm1_audio.h. Changes to this file are published
 * under MPL-2.0; the application on the other side of fm1box_app.h may use any licence.
 *
 * felucca-bsp is a unity-build base (its drivers are `static` in headers), so this file is the one unit that
 * includes them. Everything the application needs is exported through fm1box_app.h.
 *
 *   audio      ALNK0 double-buffered DMA, FM1BOX_BLOCK_FRAMES stereo frames per half -> fm1box_app_render()
 *   controls   10 kHz key / encoder scan (TIMER5) -> edge events delivered from the main loop
 *   MIDI       USB device (class compliant) in and out; the TRS MIDI IN jack (UART1, 31250 baud) in
 *   update     the installer's M-UPGRADE session over USB-MIDI (chip/ota.c), so any build can be replaced
 *   safety     two boots in a row that do not reach the healthy point drop into the ROM's USB update mode
 */
#include <stdint.h>
#include "fm1box_app.h"
#include "fm1box_project.h"      /* generated: FM1BOX_IDENTITY, FM1BOX_USB_PRODUCT */

#define FELUCCA_OTA 1
#define FELUCCA_ID FM1BOX_IDENTITY
#define FELUCCA_USB_MANUFACTURER "FM1box"
#define FELUCCA_USB_PRODUCT FM1BOX_USB_PRODUCT
#define RING_PUBLISH() __asm__ volatile("" ::: "memory")
#include "fm1_time.h"
#include "fm1_sys.h"
#include "fm1_irq.h"
#include "fm1_guard.h"
#include "fm1_timer.h"
#include "fm1_input.h"
#include "fm1_adc.h"
#include "fm1_lcd.h"
#include "fm1_audio.h"
#include "fm1_flash.h"
#include "fm1_uart.h"
#include "libc.c"
#include "usb.c"
#include "ota.c"

extern uint32_t _data_start[], _data_end[], _data_load[], _bss_start[], _bss_end[];
extern uint32_t _rt_start[], _rt_end[], _rt_load[];
extern void isr_timer5(void);
extern void isr_alnk0(void);

static volatile uint32_t ms;
static uint32_t boots_ok;
static uint8_t flash_ok;
static uint8_t audio_ok;
/* volatile: see felucca-bsp#17 (the compiler otherwise assumes the record starts as zero) */
static volatile struct { uint32_t magic, pending, failed; } guard __attribute__((section(".noinit")));

/* ---- audio ------------------------------------------------------------------------------------ */
#define HALF_WORDS (2u * FM1BOX_BLOCK_FRAMES)
static int32_t abuf[2u * HALF_WORDS];

void fm1_alnk0_irq(void)
{
    uint8_t p = fm1_audio_pending();
    fm1_audio_ack_aux(p);
    if (p & FM1_AUDIO_HALF) {
        int32_t *half = abuf + fm1_audio_free_half() * HALF_WORDS;
        uint32_t i;
        for (i = 0; i < HALF_WORDS; i++)
            half[i] = 0;
        fm1box_app_render(half, FM1BOX_BLOCK_FRAMES);
        fm1_audio_ack_half();
    }
}

/* ---- 10 kHz: key scan, milliseconds, USB at 2 kHz --------------------------------------------- */
void fm1_timer5_irq(void)
{
    static uint32_t sub, last, acc;
    uint32_t t = fm1_ticks();
    fm1_timer5_ack();
    fm1_input_tick();
    acc += t - last;
    last = t;
    while (acc >= 1000u * FM1_TICKS_PER_US) {
        acc -= 1000u * FM1_TICKS_PER_US;
        ms++;
        fm1_ms++;
    }
    if (++sub == 5u) {
        sub = 0;
        usb_poll();
    }
}

/* ---- services for the application ------------------------------------------------------------- */
uint32_t fm1box_millis(void) { return ms; }
void fm1box_lcd_fill(uint32_t x, uint32_t y, uint32_t w, uint32_t h, uint16_t rgb565)
{
    (void)fm1_lcd_fill_rect(x, y, w, h, rgb565);
}
void fm1box_lcd_blit(uint32_t x, uint32_t y, uint32_t w, uint32_t h, const uint16_t *pixels)
{
    (void)fm1_lcd_blit(x, y, w, h, pixels, w * h);
}
void fm1box_led(uint32_t id, uint32_t on)
{
    if (id < FM1_NKEY)
        fm1_led_key(id, on != 0u);
}
int32_t fm1box_master_pot(void) { return fm1_adc_read(FM1_ADC_MASTER); }
void fm1box_midi_out(uint8_t status, uint8_t data1, uint8_t data2)
{
    /* USB-MIDI event packet: code index = status high nibble for channel-voice messages */
    midi_out_event((uint32_t)(status >> 4) | (uint32_t)status << 8 | (uint32_t)data1 << 16 | (uint32_t)data2 << 24);
}

/* ---- the update (chip/ota.c hooks) ------------------------------------------------------------ */
static uint32_t ota_now_ms(void) { return ms; }
static void ota_idle(void) { fm1_wdt_feed(); }
static int ota_in_area(uint32_t off, uint32_t n) { return FL_IN(off, n, OTA_AREA, OTA_AREA + OTA_AREA_LEN); }
static int ota_erase(uint32_t off)
{
    uint32_t took;
    if (!ota_in_area(off, 0x1000u) || (off & 0xFFFu))
        return -8;
    return fl_erase4k(off, &took);
}
static int ota_prog(uint32_t off, const void *p, uint32_t n)
{
    if (!ota_in_area(off, n))
        return -8;
    return fl_write(off, p, n);
}
static int ota_fread(uint32_t off, void *p, uint32_t n) { return fl_read(off, p, n); }
static void ota_show(uint32_t step, int32_t code)
{
    fm1_lcd_fill_rect(0, 216, 240, 24, 0x0000);
    if (step < 9u)
        fm1_lcd_fill_rect(0, 216, (step > 6u ? 6u : step) * 40u, 24, 0x07FF);
    else
        fm1_lcd_fill_rect(0, 216, 240, 24, code == 1 ? 0x07E0 : 0xF800);
}
static void ota_commit(const uint8_t *parm)
{
    guard.pending = 0;
    guard.failed = 0;
    if (audio_ok)
        fm1_audio_stop();
    usb_detach();
    fm1_delay_ms(30);
    fm1_enter_update(parm);
}

/* a fault: red screen, then reset (the record in fm1_crash survives) */
static void fm1_fault(const fm1_crash_t *c)
{
    (void)c;
    fm1_lcd_fill_rect(0, 0, 240, 240, 0xF800);
    fm1_delay_ms(1500);
    fm1_reboot();
}

/* ---- MIDI in: USB ring (chip/usb.c) and the TRS jack (UART1 RX DMA ring, polled) -------------------- */
#define TRS_RING 256u
static volatile uint8_t trs_ring[TRS_RING] __attribute__((aligned(16)));
static uint32_t trs_r;
static uint8_t trs_status, trs_need, trs_have, trs_data[2];

static void trs_byte(uint8_t b)
{
    if (b >= 0xF8u)                      /* real-time: not for the application's note handling */
        return;
    if (b >= 0x80u) {
        trs_have = 0;
        if (b >= 0xF0u) {                /* system common / SysEx end the running status */
            trs_status = 0;
            return;
        }
        trs_status = b;
        trs_need = (b & 0xE0u) == 0xC0u ? 1u : 2u;   /* program change and channel pressure carry one byte */
        return;
    }
    if (!trs_status)
        return;
    trs_data[trs_have++] = b;
    if (trs_have >= trs_need) {
        trs_have = 0;
        fm1box_app_midi(trs_status, trs_data[0], trs_need == 2u ? trs_data[1] : 0u);
    }
}

static void deliver_midi(void)
{
    uint32_t n = fm1_uart1_rx_take();
    while (n--) {
        trs_byte(trs_ring[trs_r]);
        trs_r = (trs_r + 1u) & (TRS_RING - 1u);
    }
    while (mi_r != mi_w) {
        uint32_t p = midi_in_q[mi_r % MQ];
        uint32_t st = (p >> 8) & 0xFFu;
        RING_PUBLISH();
        mi_r++;
        if (st >= 0x80u && st < 0xF0u)
            fm1box_app_midi((uint8_t)st, (uint8_t)(p >> 16) & 0x7Fu, (uint8_t)(p >> 24) & 0x7Fu);
    }
    if (midi_in_overflow) {              /* the ring filled: drop what is left and start clean */
        mi_r = mi_w;
        midi_in_overflow = 0;
    }
}

static void app_main(void)
{
    uint32_t i, shown_btn = 0, shown_keys = 0;
    {
        uint32_t id = fl_jedec();
        flash_ok = id == 0x856014u || id == 0xB36014u;  /* the two 1 MiB parts in the field */
        if (flash_ok)
            ota_boot_cleanup();
    }
    fm1_lcd_init();
    fm1_lcd_fill_rect(0, 0, 240, 240, 0x0000);
    fm1_input_init();
    fm1_adc_init();
    fm1_uart1_midi_init(trs_ring, TRS_RING);     /* before TIMER5 starts (it touches PORTH) */
    usb_start();
    fm1box_app_init();
    audio_ok = fm1_audio_init(abuf, HALF_WORDS, isr_alnk0, 3) == FM1_AUDIO_OK;
    fm1_timer5_start(isr_timer5, 4);
    fm1_guard_lock_top();
    fm1_irq_enable_all();
    fm1_lcd_backlight(1);
    if (!audio_ok)                       /* refused start = silence: say so on the panel */
        fm1_lcd_fill_rect(0, 236, 240, 4, 0xF800);
    for (;;) {
        uint32_t now = ms, b, k;
        fm1_wdt_feed();
        usb_retry(now);
        if (usb.uboot_req) {             /* the SysEx soft key */
            usb_detach();
            fm1_enter_uboot();
        }
        ota_service();
        if (usb.ota_req) {
            usb.ota_req = 0;
            if (flash_ok)
                ota_session();
            fm1box_app_init();           /* the update bar overwrote the screen */
        }
        if (!boots_ok && now > 2000u) {  /* it runs: the next boot is not a loop */
            boots_ok = 1;
            guard.pending = 0;
            guard.failed = 0;
        }
        deliver_midi();
        b = fm1_in.buttons;
        k = fm1_in.notes;
        if (b != shown_btn) {
            uint32_t d = b ^ shown_btn;
            for (i = 0; i < FM1BOX_BUTTONS; i++)
                if (d & (1u << i))
                    fm1box_app_button(i, (b >> i) & 1u);
            shown_btn = b;
        }
        if (k != shown_keys) {
            uint32_t d = k ^ shown_keys;
            for (i = 0; i < FM1BOX_NOTE_KEYS; i++)
                if (d & (1u << i))
                    fm1box_app_key(i, (k >> i) & 1u);
            shown_keys = k;
        }
        for (i = 0; i < FM1_NENC; i++) {
            int32_t s = fm1_enc_take(i);
            if (s)
                fm1box_app_encoder(i, s);
        }
        fm1box_app_tick(now);
    }
}

void fm1_cstart(void)
{
    uint32_t *s, *d;
    fm1_time_init();
    fm1_wdt_arm(0x0D);
    if (guard.magic != 0x464D4258u || guard.pending > 1u || guard.failed > 1u) {   /* "FMBX" */
        guard.magic = 0x464D4258u;
        guard.failed = 0;
        guard.pending = 0;
    }
    if (guard.pending)
        guard.failed++;
    guard.pending = 1;
    if (guard.failed >= 2u) {
        guard.failed = 0;
        guard.pending = 0;
        fm1_enter_uboot();
    }
    fm1_irq_init();
    for (d = _bss_start; d < _bss_end; d++)
        *d = 0;
    for (s = _data_load, d = _data_start; d < _data_end; s++, d++)
        *d = *s;
    for (s = _rt_load, d = _rt_start; d < _rt_end; s++, d++)    /* the flash driver, run from RAM */
        *d = *s;
    fm1_guard_enable(FM1_GUARD_STACK | FM1_GUARD_WRITE | FM1_GUARD_BUS | FM1_GUARD_PC);
    app_main();
    for (;;)
        ;
}

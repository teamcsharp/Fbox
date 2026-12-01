/* SPDX-License-Identifier: MPL-2.0
 * Memory map of an FM1box application on the M-VAVE FM-1 (felucca-bsp platform).
 * Region addresses and sizes are those of felucca-bsp examples/hwtest/app.ld (Copyright (C) 2026 Leo Kuroshita,
 * Hügelton Instruments, MPL-2.0); the POOL region for large zero-initialised buffers is FM1box's addition and
 * uses RAM that script leaves unassigned (0x01C20000..0x01C74000, below the stack guard bands).
 *
 *   XIP      code and constants, executed in place; app.bin offset 0 = 0x02000120 (the boot loader jumps here)
 *   RAMTEXT  code that must run while the flash is busy (the flash driver), copied from XIP at start
 *   RAM      .data / .bss
 *   POOL     section .pool: delay lines, sample buffers, frame bands (zero-initialised, not stored in flash)
 *   NOINIT   survives resets (boot guard, crash record)
 * 0x01C7FD50.. is reserved (boot info, update mailbox, vector table).
 */
MEMORY
{
    XIP    (rx)  : ORIGIN = 0x02000120, LENGTH = 0x8DFBC
    RAMTEXT (rwx): ORIGIN = 0x01C00000, LENGTH = 0x6000
    RAM    (rwx) : ORIGIN = 0x01C08000, LENGTH = 96K
    POOL   (rw)  : ORIGIN = 0x01C20000, LENGTH = 0x54000
    NOINIT (rw)  : ORIGIN = 0x01C7C000, LENGTH = 0x3D50
}
SECTIONS
{
    .text : { KEEP(*(.text.crt0)) *(.text*) *(.rodata*) . = ALIGN(4); _etext = .; } > XIP
    .ram_text : { _rt_start = .; KEEP(*(.ram_text*))
                  . = ALIGN(4); _c1_start = .; KEEP(*(.c1_text*)) . = ALIGN(4); _c1_end = .;
                  _rt_end = .; } > RAMTEXT AT > XIP
    _rt_load = LOADADDR(.ram_text);
    .data : { . = ALIGN(4); _data_start = .; *(.data*) *(.sdata*) . = ALIGN(4); _data_end = .; } > RAM AT > XIP
    _data_load = LOADADDR(.data);
    .bss (NOLOAD) : { _bss_start = .; *(.bss*) *(.sbss*) *(COMMON) . = ALIGN(4); _bss_end = .; } > RAM
    .pool (NOLOAD) : { _pool_start = .; *(.pool*) . = ALIGN(4); _pool_end = .; } > POOL
    .noinit (NOLOAD) : { *(.noinit*) } > NOINIT
    _guard0 = 0x01C74000; _ustack_lo = 0x01C74100; _ustack_top = 0x01C7A000;
    _guard1 = 0x01C7A000; _sstack_lo = 0x01C7A100; _sstack_top = 0x01C7C000;
    /DISCARD/ : { *(.comment) *(.note*) }
}

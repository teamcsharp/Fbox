MEMORY
{
    XIP  (rx)  : ORIGIN = 0x02000120, LENGTH = 0x1000
    RAM  (rwx) : ORIGIN = 0x01C08000, LENGTH = 2K
    POOL (rw)  : ORIGIN = 0x01C20000, LENGTH = 1K
}
SECTIONS
{
    .text : { KEEP(*(.text.crt0)) *(.text*) *(.rodata*) . = ALIGN(4); _etext = .; } > XIP
    .data : { . = ALIGN(4); _data_start = .; *(.data*) . = ALIGN(4); _data_end = .; } > RAM AT > XIP
    _data_load = LOADADDR(.data);
    .bss (NOLOAD) : { _bss_start = .; *(.bss*) *(COMMON) . = ALIGN(4); _bss_end = .; } > RAM
    .pool (NOLOAD) : { _pool_start = .; *(.pool*) . = ALIGN(4); _pool_end = .; } > POOL
    _ustack_lo = 0x01C74100; _ustack_top = 0x01C7A000;
    /DISCARD/ : { *(.comment) *(.note*) }
}

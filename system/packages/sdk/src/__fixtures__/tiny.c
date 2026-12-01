/* Fixture source for the ELF / link-map / diagnostics tests. Written for FM1box; not vendor code.
 * Globals are external and indexed by a runtime value so -Os keeps every table, .data and .bss. */
#include <stdint.h>
#include "tiny.h"
const uint16_t font_table[64] = { 1, 2, 3 };
const int16_t sine_table[32] = { 0, 6393, 12539, 18204, 23170, 27245, 30273, 32137 };
uint32_t counter = TINY_START;
uint8_t big_buffer[1024];
uint8_t pool_area[512] __attribute__((section(".pool")));
__attribute__((noinline)) int helper(int a) { return a * 3 + (int)counter; }
void unused_function(void) { counter++; }
__attribute__((section(".text.crt0"))) void _start(void)
{
    uint32_t i = counter;
    big_buffer[i & 1023u] = (uint8_t)helper(font_table[i & 63u] + sine_table[i & 31u]);
    pool_area[i & 511u] = 2;
    for (;;) { }
}

#include <stdint.h>
extern int missing_symbol(int);
uint8_t too_big[4096];
__attribute__((section(".text.crt0"))) void _start(void) { too_big[0] = (uint8_t)missing_symbol(1); for (;;) { } }
long long div64(long long a, long long b) { return a / b; }

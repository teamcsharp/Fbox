/* SPDX-License-Identifier: MIT
 * FM1box freestanding <string.h> for FM-1 firmware builds (felucca-bsp platform).
 * The definitions are the platform's: felucca-bsp chip/libc.c, compiled into the platform adapter unit.
 */
#ifndef FM1BOX_STRING_H
#define FM1BOX_STRING_H
#include <stddef.h>

/* size_t is `unsigned long` for pi32v2 clang and `unsigned` in chip/libc.c: both are 32 bits, same ABI. */
void *memset(void *d, int c, size_t n);
void *memcpy(void *d, const void *s, size_t n);
int memcmp(const void *a, const void *b, size_t n);

#endif

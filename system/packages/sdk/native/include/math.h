/* SPDX-License-Identifier: MIT
 * FM1box freestanding <math.h> for FM-1 firmware builds (felucca-bsp platform, no C library linked).
 *
 * Only what FM1box-generated code uses, implemented inline so no library routine is needed: the platform links
 * no libm (and the official SDK's libc headers carry another licence, so they are not used here). Single
 * precision only; generated DSP code is compiled with hardware float (-mcpu=r3 -mfprev1).
 */
#ifndef FM1BOX_MATH_H
#define FM1BOX_MATH_H
#include <stdint.h>

static inline float fm1box_rt_fabsf(float x)
{
    union { float f; uint32_t u; } v;
    v.f = x;
    v.u &= 0x7FFFFFFFu;
    return v.f;
}

/* Exact for |x| < 2^23; larger magnitudes are already integral (and NaN / inf are returned unchanged). */
static inline float fm1box_rt_floorf(float x)
{
    float t;
    if (!(fm1box_rt_fabsf(x) < 8388608.0f))
        return x;
    t = (float)(int32_t)x;
    return t > x ? t - 1.0f : t;
}

static inline float fm1box_rt_ceilf(float x) { return -fm1box_rt_floorf(-x); }

#define fabsf(x) fm1box_rt_fabsf(x)
#define floorf(x) fm1box_rt_floorf(x)
#define ceilf(x) fm1box_rt_ceilf(x)

#endif

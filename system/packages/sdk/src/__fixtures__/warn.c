#include <stdint.h>
int g(void)
{
    uint32_t unused;
    return not_declared(2);
}

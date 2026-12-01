/* Deliberately wrong: every line below triggers one diagnostic the parser must understand. */
#include <stdint.h>

int f(void)
{
    uint32_t unused;
    widget_t w;
    int x = undeclared_thing + 1
    return x + not_declared(2);
}

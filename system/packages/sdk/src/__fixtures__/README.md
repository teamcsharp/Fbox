# SDK test fixtures

Small files generated for the unit tests of `@fm1box/sdk`. Nothing here is vendor code.

| File | What | How it was made |
| --- | --- | --- |
| `tiny.c`, `tiny.h`, `tiny.ld` | A few functions and tables written for these tests | by hand |
| `tiny.o`, `tiny.o.d`, `tiny.elf`, `tiny.map` | Object, dependency file, executable and GNU ld link map of `tiny.c` | `clang -target pi32v2 -Os -ffunction-sections -fno-builtin -Wall -Wno-unused-function -MD -MF tiny.o.d -c tiny.c -o tiny.o`, then `pi32v2-ld --gc-sections -e _start -T tiny.ld tiny.o -o tiny.elf -Map=tiny.map` (JieLi toolchain 2.5.3, clang 4.0.1, GNU ld 2.26.51) |
| `bad.c`, `warn.c`, `undef.c` | Deliberately wrong sources | by hand |
| `clang-errors.txt`, `clang-errors-2.txt`, `clang-warnings.txt` | stderr of clang 4.0.1 on `bad.c` (with and without the missing include) and `warn.c` | captured verbatim |
| `ld-errors.txt` | stderr of pi32v2-ld linking `undef.c` without `--gc-sections` | captured verbatim (Windows paths as printed) |

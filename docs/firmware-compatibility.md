# Firmware compatibility and coverage matrix

Generated 2026-12-01T15:11:56.180Z by @fm1box/anatomy matrix run (packages/anatomy/src/node.test.ts) from `system/tests/results/firmware-matrix.json` (do not edit by hand: regenerate with the `anatomy.matrix` tool).

This table lists every FM-1 firmware release FM1box knows about and what was actually done with it. The five capabilities are separate: a release can be inspectable as a binary without being importable as source, and neither says it runs in the emulator. A release that was not downloaded is listed as not analysed.

## Totals

- Rows: **846** — analysed: **62** (14 with a source tree, 46 with a package), failed: 0, not downloaded: **563**, link-only: 221.
- Corpus of this run: 14 source trees, 54 distinct packages, 1072 catalogue entries (thefirmwarehub.com: 360 as of 2026-12-01; fm1-editor.com/firmware: 709 as of 2026-12-01; m-vave.com/download: 3 as of 2026-12-01).
- Emulator probe results in this matrix: 0 of 46 analysed packages.

> Felucca-Engines: engine library, no release version.

> felucca-bsp: board support package, no release version.

> FM Stud1o: no release published.

> Melodee: version of the checkout not established; the 1.6.1 package is analysed separately.

> Skiff: version of the checkout not established; the 2.7.2 package is analysed separately.

> fm1-base (platform + template): no releases.

## Legend

- **Capability status** — `available`: established by this run · `partial`: works with stated gaps · `candidate`: possible in principle, nothing built · `not-probed`: needs the Twin's probe result · `unavailable`: the inputs do not exist · `blocked`: an external blocker stands in the way.
- Capabilities: Src import = Full-source import; SDK partial = Partial-source SDK integration; Bin inspect = Binary inspection; Bin emulate = Binary emulation; Reimpl. = Behavioural reimplementation candidate.
- **Reached %** — share of the application image (without padding) that control-flow traversal from the entry point reaches. **Linear %** — upper bound when the rest is decoded linearly (data can decode by accident).
- **Entities** — items of the semantic model by confidence: vs = verified-source, de = decompiled, me = measured, ob = observed, in = inferred, un = unknown (open question with a next step).

## Analysed releases

| Firmware | Version | Source | Licence | API world | Package | CRC | Reached % | Linear % | Functions | Undecoded on path | Entities (vs/de/me/ob/in/un) | Src import | SDK partial | Bin inspect | Bin emulate | Reimpl. |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| AMB-1 | v1.3.3 | not analysed | MPL-2.0 (repo LICENSE file begins: Mozilla Public License Version 2.0) | binary-only | FM-1_7010303, 616816 B | yes | 62.58 | 62.58 | 191 | 6 | 54 (0/10/10/0/25/9) | unavailable | unavailable | available | not-probed | candidate |
| ChoralRoot | v0.46 | not analysed | GPL-3.0 (repo LICENSE file begins: GNU GENERAL PUBLIC LICENSE Version 3) | binary-only | FM-1_920, 676628 B | yes | 54.91 | 95.11 | 1290 | 46 | 205 (0/10/10/0/176/9) | unavailable | unavailable | available | not-probed | candidate |
| Clipper | v1.3.1 | not analysed | GPL-3.0 (repo LICENSE file begins: GNU GENERAL PUBLIC LICENSE Version 3) | binary-only | FM-1_900, 610105 B | yes | 41.17 | 87.58 | 604 | 9 | 288 (0/9/10/0/260/9) | unavailable | unavailable | available | not-probed | candidate |
| Dinghy | 0.6.1 | analysed (52 files, 519 fn) | GPL-3.0-only | felucca-platform | FM-1_996, 612256 B | yes | 53.08 | 53.08 | 93 | 0 | 183 (49/9/11/0/114/0) | available | unavailable | available | not-probed | candidate |
| FM-1-RE (reverse-engineering notes) | checkout | analysed (8 files, 44 fn) | WTFPL (notes) | unknown | none local | – | – | – | – | – | 17 (0/0/1/0/4/12) | partial | unavailable | unavailable | unavailable | candidate |
| fm1-dev wiki | checkout | analysed (0 files, 0 fn) | CC BY-SA 4.0 | docs-only | none local | – | – | – | – | – | 16 (0/0/0/0/0/16) | unavailable | unavailable | unavailable | unavailable | candidate |
| Felucca | 1.8.4 | analysed (160 files, 3060 fn) | GPL-3.0-only | felucca-platform | FM-1_918, 610286 B | yes | 44.16 | 80.36 | 966 | 10 | 623 (67/10/11/0/535/0) | partial | unavailable | available | not-probed | candidate |
| felucca-bsp | checkout | analysed (89 files, 1148 fn) | MPL-2.0 | felucca-bsp | none local | – | – | – | – | – | 108 (13/0/1/0/92/2) | partial | unavailable | unavailable | unavailable | candidate |
| Felucca-Engines | checkout | analysed (11 files, 79 fn) | MIT | felucca-platform | none local | – | – | – | – | – | 36 (9/0/1/0/19/7) | partial | unavailable | unavailable | unavailable | candidate |
| FM Stud1o | checkout | analysed (185 files, 3743 fn) | GPL-3.0 | felucca-platform | none local | – | – | – | – | – | 532 (75/0/1/0/456/0) | partial | unavailable | unavailable | unavailable | candidate |
| fm1-base (platform + template) | checkout | analysed (336 files, 4368 fn) | MPL-2.0 | fm1-base | none local | – | – | – | – | – | 418 (86/0/1/0/329/2) | partial | unavailable | unavailable | unavailable | candidate |
| fm1-dock | v1.0.1 | not analysed | GPL-3.0 (repo LICENSE file begins: GNU GENERAL PUBLIC LICENSE Version 3) | binary-only | FM-1_921, 611104 B | yes | 57.51 | 91.03 | 423 | 22 | 152 (0/9/10/0/124/9) | unavailable | unavailable | available | not-probed | candidate |
| GHOULBOX | ghoulbox-v2.4.1 | not analysed | GPL-3.0 (repo LICENSE file begins: GNU GENERAL PUBLIC LICENSE Version 3) | binary-only | FM-1_900, 610086 B | yes | 37.78 | 87.44 | 891 | 10 | 111 (0/10/10/0/82/9) | unavailable | unavailable | available | not-probed | candidate |
| GR!MM | v3.0 | not analysed | GPL-3.0 (repo LICENSE file begins: GNU GENERAL PUBLIC LICENSE Version 3) | binary-only | FM-1_966, 612555 B | yes | 26.2 | 86.5 | 406 | 17 | 146 (0/9/10/0/118/9) | unavailable | unavailable | available | not-probed | candidate |
| Hortator | drum-v1.0.1 | not analysed | GPL-3.0 (repo LICENSE file begins: GNU GENERAL PUBLIC LICENSE Version 3) | binary-only | FM-1_900, 609649 B | yes | 61.64 | 90.93 | 1743 | 37 | 104 (0/10/10/0/75/9) | unavailable | unavailable | available | not-probed | candidate |
| LOOM-8 | v0.21 | not analysed | MPL-2.0 (repo LICENSE file begins: Mozilla Public License Version 2.0) | binary-only | FM-1_10002100, 723220 B | yes | 60.41 | 96.66 | 1806 | 19 | 175 (0/11/10/0/145/9) | unavailable | unavailable | available | not-probed | candidate |
| FM-1 stock firmware | V09 | closed | not stated | stock-binary | FM-1_009, 704084 B | yes | 73.48 | 97.58 | 2584 | 40 | 67 (0/12/10/0/36/9) | unavailable | unavailable | available | not-probed | candidate |
| FM-1 stock firmware | V14 | closed | not stated | stock-binary | FM-1_014, 704052 B | yes | 73.38 | 97.58 | 2580 | 5 | 92 (0/12/10/0/61/9) | unavailable | unavailable | available | not-probed | candidate |
| FM-1 stock firmware | V15 | closed | not stated | stock-binary | FM-1_015, 699956 B | yes | 74.53 | 97.8 | 2583 | 2 | 93 (0/12/10/0/62/9) | unavailable | unavailable | available | not-probed | candidate |
| FM-1 stock firmware | V15 (remote-0.1.1) | closed | not stated | stock-binary | FM-1_015, 610594 B | yes | 56.7 | 56.7 | 131 | 74 | 37 (0/9/10/0/8/10) | unavailable | unavailable | available | not-probed | candidate |
| FM-1 stock firmware | V16 | closed | not stated | stock-binary | FM-1_016, 718196 B | yes | 73.97 | 96.07 | 2928 | 8 | 111 (0/11/10/0/81/9) | unavailable | unavailable | available | not-probed | candidate |
| FM-1 stock firmware | V99 | closed | not stated | unknown | none local | – | – | – | – | – | 0 (0/0/0/0/0/0) | unavailable | unavailable | blocked | unavailable | unavailable |
| FM-1 stock firmware | V99 (fm1-uboot) | closed | not stated | unknown | none local | – | – | – | – | – | 0 (0/0/0/0/0/0) | unavailable | unavailable | blocked | unavailable | unavailable |
| FM1 Open (official open firmware) | V12 | analysed (122 files, 721 fn) | GPL-3.0-only WITH FM1 SDK linking exception (app); proprietary engine library | official-sdk | FM-1_8000012, 475700 B | yes | 80.62 | 98.67 | 2546 | 78 | 215 (111/12/10/0/79/3) | unavailable | available | available | not-probed | candidate |
| FM1 Open (official open firmware) | V14 | analysed (128 files, 843 fn) | GPL-3.0-only WITH FM1 SDK linking exception (app); proprietary engine library | official-sdk | FM-1_8000014, 492084 B | yes | 78.46 | 98.47 | 2632 | 27 | 255 (114/12/10/0/116/3) | unavailable | available | available | not-probed | candidate |
| FM1 Open (official open firmware) | V501 | not analysed | GPL-3.0-only WITH FM1 SDK linking exception (app); proprietary engine library | binary-only | FM-1_8000501, 609659 B | yes | 31.63 | 31.63 | 142 | 338 | 44 (0/10/10/0/14/10) | unavailable | unavailable | available | not-probed | candidate |
| Melodee | checkout | analysed (406 files, 5355 fn) | GPL-3.0-only | felucca-platform | none local | – | – | – | – | – | 871 (129/0/1/0/741/0) | partial | unavailable | unavailable | unavailable | candidate |
| Melodee | v1.6.1 | not analysed | GPL-3.0 (repo LICENSE file begins: GNU GENERAL PUBLIC LICENSE Version 3) | binary-only | FM-1_91061, 668948 B | yes | 61.57 | 90.13 | 1509 | 158 | 86 (0/10/10/0/57/9) | unavailable | unavailable | available | not-probed | candidate |
| OberVave | v3.5.5 | not analysed | GPL-3.0 (repo LICENSE file begins: GNU GENERAL PUBLIC LICENSE Version 3) | binary-only | FM-1_9535, 612280 B | yes | 56.53 | 56.53 | 175 | 46 | 49 (0/9/10/0/20/10) | unavailable | unavailable | available | not-probed | candidate |
| RemoteFM1 | 0.4.0 | analysed (109 files, 1623 fn) | MPL-2.0 (firmware); GPL-3.0-only (site, tools) | remote-fm1 | FM-1_72000400, 614938 B | yes | 57.65 | 57.65 | 1274 | 34 | 212 (41/10/11/0/150/0) | partial | unavailable | available | not-probed | candidate |
| RemoteFM1 (remote-smk37-elite-usb) | 0.3.1 (remote-smk37-elite-usb-0.3.1 #5) | not analysed | MPL-2.0 (firmware); GPL-3.0-only (site, tools) | unknown | none local | – | – | – | – | – | 0 (0/0/0/0/0/0) | unavailable | unavailable | blocked | unavailable | unavailable |
| RemoteFM1 (remote-smk37-elite) | 0.3.1 (remote-smk37-elite-0.3.1 #4) | not analysed | MPL-2.0 (firmware); GPL-3.0-only (site, tools) | unknown | none local | – | – | – | – | – | 0 (0/0/0/0/0/0) | unavailable | unavailable | blocked | unavailable | unavailable |
| RemoteFM1 (remote-smk37-mke-usb) | 0.3.1 (remote-smk37-mke-usb-0.3.1 #7) | not analysed | MPL-2.0 (firmware); GPL-3.0-only (site, tools) | unknown | none local | – | – | – | – | – | 0 (0/0/0/0/0/0) | unavailable | unavailable | blocked | unavailable | unavailable |
| RemoteFM1 (remote-smk37-mke) | 0.3.1 (remote-smk37-mke-0.3.1 #6) | not analysed | MPL-2.0 (firmware); GPL-3.0-only (site, tools) | unknown | none local | – | – | – | – | – | 0 (0/0/0/0/0/0) | unavailable | unavailable | blocked | unavailable | unavailable |
| RemoteFM1 (remote-smk37-usb) | 0.3.1 (remote-smk37-usb-0.3.1 #8) | not analysed | MPL-2.0 (firmware); GPL-3.0-only (site, tools) | unknown | none local | – | – | – | – | – | 0 (0/0/0/0/0/0) | unavailable | unavailable | blocked | unavailable | unavailable |
| RemoteFM1 (remote-smk37) | 0.3.1 (remote-smk37-0.3.1 #3) | not analysed | MPL-2.0 (firmware); GPL-3.0-only (site, tools) | unknown | none local | – | – | – | – | – | 0 (0/0/0/0/0/0) | unavailable | unavailable | blocked | unavailable | unavailable |
| RemoteFM1 (remote-usb) | 0.2.1 (remote-usb-0.2.1) | not analysed | MPL-2.0 (firmware); GPL-3.0-only (site, tools) | binary-only | FM-1_52000201, 611496 B | yes | 53.57 | 53.57 | 138 | 3 | 42 (0/10/10/0/12/10) | unavailable | unavailable | available | not-probed | candidate |
| RemoteFM1 (remote-usb) | 0.2.2 (remote-usb-0.2.2) | not analysed | MPL-2.0 (firmware); GPL-3.0-only (site, tools) | binary-only | FM-1_52000202, 611496 B | yes | 53.77 | 53.77 | 141 | 2 | 42 (0/10/10/0/12/10) | unavailable | unavailable | available | not-probed | candidate |
| RemoteFM1 (remote-usb) | 0.2.3 (remote-usb-0.2.3) | not analysed | MPL-2.0 (firmware); GPL-3.0-only (site, tools) | binary-only | FM-1_52000203, 611496 B | yes | 53.66 | 53.66 | 139 | 2 | 42 (0/10/10/0/12/10) | unavailable | unavailable | available | not-probed | candidate |
| RemoteFM1 (remote-usb) | 0.3.0 (remote-usb-0.3.0) | not analysed | MPL-2.0 (firmware); GPL-3.0-only (site, tools) | binary-only | FM-1_52000300, 611496 B | yes | 46.35 | 46.35 | 303 | 9 | 70 (0/10/10/0/41/9) | unavailable | unavailable | available | not-probed | candidate |
| RemoteFM1 (remote-usb) | 0.3.1 (remote-usb-0.3.1) | not analysed | MPL-2.0 (firmware); GPL-3.0-only (site, tools) | binary-only | FM-1_52000301, 611496 B | yes | 47.48 | 47.48 | 320 | 9 | 70 (0/10/10/0/41/9) | unavailable | unavailable | available | not-probed | candidate |
| RemoteFM1 (remote-usb) | 0.3.2 (remote-usb-0.3.2) | not analysed | MPL-2.0 (firmware); GPL-3.0-only (site, tools) | binary-only | FM-1_52000302, 611496 B | yes | 47.48 | 47.48 | 320 | 9 | 70 (0/10/10/0/41/9) | unavailable | unavailable | available | not-probed | candidate |
| RemoteFM1 (remote-usb) | 0.3.3 (remote-usb-0.3.3) | not analysed | MPL-2.0 (firmware); GPL-3.0-only (site, tools) | binary-only | FM-1_52000303, 611496 B | yes | 47.48 | 47.48 | 320 | 9 | 70 (0/10/10/0/41/9) | unavailable | unavailable | available | not-probed | candidate |
| RemoteFM1 (remote-usb) | 0.3.4 (remote-usb-0.3.4) | not analysed | MPL-2.0 (firmware); GPL-3.0-only (site, tools) | binary-only | FM-1_52000304, 614938 B | yes | 49.28 | 49.28 | 334 | 12 | 70 (0/10/10/0/41/9) | unavailable | unavailable | available | not-probed | candidate |
| RemoteFM1 (remote-usb) | 0.3.5 (remote-usb-0.3.5) | not analysed | MPL-2.0 (firmware); GPL-3.0-only (site, tools) | binary-only | FM-1_52000305, 614938 B | yes | 49.9 | 49.9 | 347 | 14 | 70 (0/10/10/0/41/9) | unavailable | unavailable | available | not-probed | candidate |
| RemoteFM1 (remote-usb) | 0.3.6 (remote-usb-0.3.6) | not analysed | MPL-2.0 (firmware); GPL-3.0-only (site, tools) | binary-only | FM-1_52000306, 614938 B | yes | 50.22 | 50.22 | 350 | 15 | 69 (0/10/10/0/40/9) | unavailable | unavailable | available | not-probed | candidate |
| RemoteFM1 (remote-usb) | 0.4.0 (remote-usb-0.4.0) | not analysed | MPL-2.0 (firmware); GPL-3.0-only (site, tools) | binary-only | FM-1_72000400, 614938 B | yes | 50.23 | 50.23 | 348 | 11 | 69 (0/10/10/0/40/9) | unavailable | unavailable | available | not-probed | candidate |
| RemoteFM1 (remote-wifi) | 0.4.0 (remote-wifi-0.4.0 #3) | not analysed | MPL-2.0 (firmware); GPL-3.0-only (site, tools) | binary-only | FM-1_729000400, 614938 B | yes | 66.21 | 95.2 | 1476 | 19 | 82 (0/11/10/0/52/9) | unavailable | unavailable | available | not-probed | candidate |
| RemoteFM1 (remote) | 0.2.1 | not analysed | MPL-2.0 (firmware); GPL-3.0-only (site, tools) | binary-only | FM-1_52000201, 611496 B | yes | 62.87 | 62.87 | 1028 | 2 | 51 (0/10/10/0/21/10) | unavailable | unavailable | available | not-probed | candidate |
| RemoteFM1 (remote) | 0.2.2 | not analysed | MPL-2.0 (firmware); GPL-3.0-only (site, tools) | binary-only | FM-1_52000202, 611496 B | yes | 62.26 | 62.26 | 1056 | 1 | 51 (0/10/10/0/21/10) | unavailable | unavailable | available | not-probed | candidate |
| RemoteFM1 (remote) | 0.2.3 | not analysed | MPL-2.0 (firmware); GPL-3.0-only (site, tools) | binary-only | FM-1_52000203, 611496 B | yes | 62.27 | 62.27 | 1056 | 1 | 51 (0/10/10/0/21/10) | unavailable | unavailable | available | not-probed | candidate |
| RemoteFM1 (remote) | 0.3.0 | not analysed | MPL-2.0 (firmware); GPL-3.0-only (site, tools) | binary-only | FM-1_52000300, 611496 B | yes | 55.26 | 55.26 | 1226 | 10 | 76 (0/10/10/0/47/9) | unavailable | unavailable | available | not-probed | candidate |
| RemoteFM1 (remote) | 0.3.1 | not analysed | MPL-2.0 (firmware); GPL-3.0-only (site, tools) | binary-only | FM-1_52000301, 611496 B | yes | 55.75 | 55.75 | 1242 | 14 | 77 (0/10/10/0/48/9) | unavailable | unavailable | available | not-probed | candidate |
| RemoteFM1 (remote) | 0.3.2 | not analysed | MPL-2.0 (firmware); GPL-3.0-only (site, tools) | binary-only | FM-1_52000302, 611496 B | yes | 55.7 | 55.7 | 1241 | 12 | 76 (0/10/10/0/47/9) | unavailable | unavailable | available | not-probed | candidate |
| RemoteFM1 (remote) | 0.3.3 | not analysed | MPL-2.0 (firmware); GPL-3.0-only (site, tools) | binary-only | FM-1_52000303, 611496 B | yes | 55.78 | 55.78 | 1244 | 12 | 76 (0/10/10/0/47/9) | unavailable | unavailable | available | not-probed | candidate |
| RemoteFM1 (remote) | 0.3.4 | not analysed | MPL-2.0 (firmware); GPL-3.0-only (site, tools) | binary-only | FM-1_52000304, 614938 B | yes | 56.63 | 56.63 | 1255 | 12 | 76 (0/10/10/0/47/9) | unavailable | unavailable | available | not-probed | candidate |
| RemoteFM1 (remote) | 0.3.5 | not analysed | MPL-2.0 (firmware); GPL-3.0-only (site, tools) | binary-only | FM-1_52000305, 614938 B | yes | 56.89 | 56.89 | 1263 | 10 | 76 (0/10/10/0/47/9) | unavailable | unavailable | available | not-probed | candidate |
| RemoteFM1 (remote) | 0.3.6 | not analysed | MPL-2.0 (firmware); GPL-3.0-only (site, tools) | binary-only | FM-1_52000306, 614938 B | yes | 57.56 | 57.56 | 1269 | 30 | 62 (0/10/10/0/33/9) | unavailable | unavailable | available | not-probed | candidate |
| Skiff | checkout | analysed (209 files, 4110 fn) | GPL-3.0-only | felucca-platform | none local | – | – | – | – | – | 624 (86/0/1/0/537/0) | partial | unavailable | unavailable | unavailable | candidate |
| Skiff | v2.7.2 | not analysed | GPL-3.0 (repo LICENSE file begins: GNU GENERAL PUBLIC LICENSE Version 3) | binary-only | FM-1_727, 610429 B | yes | 59.35 | 93.68 | 1437 | 127 | 52 (0/10/10/0/23/9) | unavailable | unavailable | available | not-probed | candidate |
| SLOOP | 2.8.5 | analysed (146 files, 2004 fn) | GPL-3.0-only | felucca-platform | FM-1_900, 610076 B | yes | 31.17 | 88.04 | 588 | 30 | 548 (95/9/11/0/433/0) | partial | unavailable | available | not-probed | candidate |
| X0X | v1.3.1 | not analysed | GPL-3.0 (repo LICENSE file begins: GNU GENERAL PUBLIC LICENSE Version 3) | binary-only | FM-1_9010301, 609682 B | yes | 32.74 | 72.91 | 411 | 43 | 86 (0/10/10/0/57/9) | unavailable | unavailable | available | not-probed | candidate |

## Per-family notes

### AMB-1

- **AMB-1 v1.3.3** — analysed 2026-12-01 (package only). Binary: 191 functions, 278 strings, 4 carved asset candidates, 1493 undecodable runs off the reached paths. Emulation: not-probed (no twin.compat result supplied).
  - Blocker: Decompiled C is not available: Ghidra and a JDK are not installed (blocker B-3), and the public pi32v2 Ghidra module is early-stage. The listing here is disassembly only.
  - Next: run the Twin compatibility probe (twin.compat) on this package and pass its result
  - Next: List each address with anatomy.disassemble; report genuine instructions upstream (fm1-emu ISA table).
  - Next: Bound each table by the compare that precedes it (not implemented).

### ChoralRoot

- **ChoralRoot v0.46** — analysed 2026-12-01 (package only). Binary: 1290 functions, 1582 strings, 67 carved asset candidates, 6492 undecodable runs off the reached paths. Emulation: not-probed (no twin.compat result supplied).
  - Blocker: Decompiled C is not available: Ghidra and a JDK are not installed (blocker B-3), and the public pi32v2 Ghidra module is early-stage. The listing here is disassembly only.
  - Next: run the Twin compatibility probe (twin.compat) on this package and pass its result
  - Next: List each address with anatomy.disassemble; report genuine instructions upstream (fm1-emu ISA table).
  - Next: Bound each table by the compare that precedes it (not implemented).

### Clipper

- **Clipper v1.3.1** — analysed 2026-12-01 (package only). Binary: 604 functions, 1318 strings, 185 carved asset candidates, 13301 undecodable runs off the reached paths. Emulation: not-probed (no twin.compat result supplied).
  - Blocker: Decompiled C is not available: Ghidra and a JDK are not installed (blocker B-3), and the public pi32v2 Ghidra module is early-stage. The listing here is disassembly only.
  - Next: run the Twin compatibility probe (twin.compat) on this package and pass its result
  - Next: List each address with anatomy.disassemble; report genuine instructions upstream (fm1-emu ISA table).
  - Next: Bound each table by the compare that precedes it (not implemented).

### Dinghy

- **Dinghy 0.6.1** — analysed 2026-12-01 (source + package). Source: 519 functions, 930 call edges. Binary: 93 functions, 125 strings, 5 carved asset candidates, 513 undecodable runs off the reached paths. Emulation: not-probed (no twin.compat result supplied).
  - Blocker: Decompiled C is not available: Ghidra and a JDK are not installed (blocker B-3), and the public pi32v2 Ghidra module is early-stage. The listing here is disassembly only.
  - Next: run the Twin compatibility probe (twin.compat) on this package and pass its result
  - Next: Bound each table by the compare that precedes it (not implemented).
  - Next: Install Ghidra + a JDK and the kagaimiq/ghidra-jieli language module, then run anatomy.ghidra.run.

### Documentation

- **FM-1-RE (reverse-engineering notes) checkout** — analysed 2026-12-01 (source only: no package of this version is local). Source: 44 functions, 11 call edges. Emulation: unavailable.
  - Next: a recognised application entry point (extend the API-world rules for this platform)
- **fm1-dev wiki checkout** — analysed 2026-12-01 (source only: no package of this version is local). Source: 0 functions, 0 call edges. Emulation: unavailable.

### Felucca

- **Felucca 1.8.4** — analysed 2026-12-01 (source + package). Source: 3060 functions, 10441 call edges. Binary: 966 functions, 1140 strings, 23 carved asset candidates, 15185 undecodable runs off the reached paths. Emulation: not-probed (no twin.compat result supplied).
  - Blocker: Decompiled C is not available: Ghidra and a JDK are not installed (blocker B-3), and the public pi32v2 Ghidra module is early-stage. The listing here is disassembly only.
  - Next: 32 local include(s) do not resolve (absent submodule or generated file): fm1_cc.h, fm1_time.h, fm1_sys.h, fm1_flash.h, ../bsp/chip/libc.c
  - Next: not built by FM1box: no claim that this tree compiles or that the result matches the published package
  - Next: run the Twin compatibility probe (twin.compat) on this package and pass its result
- **felucca-bsp checkout** — analysed 2026-12-01 (source only: no package of this version is local). Source: 1148 functions, 2204 call edges. Emulation: unavailable.
  - Next: 1 local include(s) do not resolve (absent submodule or generated file): ble_rf_tables.h
  - Next: not built by FM1box: no claim that this tree compiles or that the result matches the published package
  - Next: Check out the missing submodule(s) at the pinned revision and re-run the analysis.
- **Felucca-Engines checkout** — analysed 2026-12-01 (source only: no package of this version is local). Source: 79 functions, 133 call edges. Emulation: unavailable.
  - Next: a recognised application entry point (extend the API-world rules for this platform)

### FM Stud1o

- **FM Stud1o checkout** — analysed 2026-12-01 (source only: no package of this version is local). Source: 3743 functions, 13700 call edges. Emulation: unavailable.
  - Next: 15 local include(s) do not resolve (absent submodule or generated file): ../engines/src/felucca_engine.h, felucca_fm6.h, felucca_samples.h, ../engines/src/dsp.c, ../engines/src/eng_analog.c
  - Next: not built by FM1box: no claim that this tree compiles or that the result matches the published package
  - Next: Check out the missing submodule(s) at the pinned revision and re-run the analysis.

### fm1-base

- **fm1-base (platform + template) checkout** — analysed 2026-12-01 (source only: no package of this version is local). Source: 4368 functions, 10094 call edges, 22 recognised approximately. Emulation: unavailable.
  - Next: 40 local include(s) do not resolve (absent submodule or generated file): utils/crypto_toolbox/endian.h, sys/time.h, system/app_core.h, system/includes.h, app_config.h
  - Next: not built by FM1box: no claim that this tree compiles or that the result matches the published package
  - Next: Check out the missing submodule(s) at the pinned revision and re-run the analysis.

### fm1-dock

- **fm1-dock v1.0.1** — analysed 2026-12-01 (package only). Binary: 423 functions, 989 strings, 71 carved asset candidates, 6119 undecodable runs off the reached paths. Emulation: not-probed (no twin.compat result supplied).
  - Blocker: Decompiled C is not available: Ghidra and a JDK are not installed (blocker B-3), and the public pi32v2 Ghidra module is early-stage. The listing here is disassembly only.
  - Next: run the Twin compatibility probe (twin.compat) on this package and pass its result
  - Next: List each address with anatomy.disassemble; report genuine instructions upstream (fm1-emu ISA table).
  - Next: Bound each table by the compare that precedes it (not implemented).

### GHOULBOX

- **GHOULBOX ghoulbox-v2.4.1** — analysed 2026-12-01 (package only). Binary: 891 functions, 1050 strings, 17 carved asset candidates, 19399 undecodable runs off the reached paths. Emulation: not-probed (no twin.compat result supplied).
  - Blocker: Decompiled C is not available: Ghidra and a JDK are not installed (blocker B-3), and the public pi32v2 Ghidra module is early-stage. The listing here is disassembly only.
  - Next: run the Twin compatibility probe (twin.compat) on this package and pass its result
  - Next: List each address with anatomy.disassemble; report genuine instructions upstream (fm1-emu ISA table).
  - Next: Bound each table by the compare that precedes it (not implemented).

### GR!MM

- **GR!MM v3.0** — analysed 2026-12-01 (package only). Binary: 406 functions, 803 strings, 63 carved asset candidates, 23314 undecodable runs off the reached paths. Emulation: not-probed (no twin.compat result supplied).
  - Blocker: Decompiled C is not available: Ghidra and a JDK are not installed (blocker B-3), and the public pi32v2 Ghidra module is early-stage. The listing here is disassembly only.
  - Next: run the Twin compatibility probe (twin.compat) on this package and pass its result
  - Next: List each address with anatomy.disassemble; report genuine instructions upstream (fm1-emu ISA table).
  - Next: Bound each table by the compare that precedes it (not implemented).

### Hortator

- **Hortator drum-v1.0.1** — analysed 2026-12-01 (package only). Binary: 1743 functions, 663 strings, 45 carved asset candidates, 10120 undecodable runs off the reached paths. Emulation: not-probed (no twin.compat result supplied).
  - Blocker: Decompiled C is not available: Ghidra and a JDK are not installed (blocker B-3), and the public pi32v2 Ghidra module is early-stage. The listing here is disassembly only.
  - Next: run the Twin compatibility probe (twin.compat) on this package and pass its result
  - Next: List each address with anatomy.disassemble; report genuine instructions upstream (fm1-emu ISA table).
  - Next: Bound each table by the compare that precedes it (not implemented).

### LOOM-8

- **LOOM-8 v0.21** — analysed 2026-12-01 (package only). Binary: 1806 functions, 1797 strings, 15 carved asset candidates, 4003 undecodable runs off the reached paths. Emulation: not-probed (no twin.compat result supplied).
  - Blocker: Decompiled C is not available: Ghidra and a JDK are not installed (blocker B-3), and the public pi32v2 Ghidra module is early-stage. The listing here is disassembly only.
  - Next: run the Twin compatibility probe (twin.compat) on this package and pass its result
  - Next: List each address with anatomy.disassemble; report genuine instructions upstream (fm1-emu ISA table).
  - Next: Bound each table by the compare that precedes it (not implemented).

### M-VAVE official

- **FM-1 stock firmware V09** — analysed 2026-12-01 (package only). Binary: 2584 functions, 342 strings, 16 carved asset candidates, 5119 undecodable runs off the reached paths. Emulation: not-probed (no twin.compat result supplied).
  - Blocker: Decompiled C is not available: Ghidra and a JDK are not installed (blocker B-3), and the public pi32v2 Ghidra module is early-stage. The listing here is disassembly only.
  - Next: run the Twin compatibility probe (twin.compat) on this package and pass its result
  - Next: List each address with anatomy.disassemble; report genuine instructions upstream (fm1-emu ISA table).
  - Next: Bound each table by the compare that precedes it (not implemented).
- **FM-1 stock firmware V14** — analysed 2026-12-01 (package only). Binary: 2580 functions, 351 strings, 41 carved asset candidates, 5113 undecodable runs off the reached paths. Emulation: not-probed (no twin.compat result supplied).
  - Blocker: Decompiled C is not available: Ghidra and a JDK are not installed (blocker B-3), and the public pi32v2 Ghidra module is early-stage. The listing here is disassembly only.
  - Next: run the Twin compatibility probe (twin.compat) on this package and pass its result
  - Next: List each address with anatomy.disassemble; report genuine instructions upstream (fm1-emu ISA table).
  - Next: Bound each table by the compare that precedes it (not implemented).
- **FM-1 stock firmware V15** — analysed 2026-12-01 (package only). Binary: 2583 functions, 362 strings, 39 carved asset candidates, 4671 undecodable runs off the reached paths. Emulation: not-probed (no twin.compat result supplied).
  - Blocker: Decompiled C is not available: Ghidra and a JDK are not installed (blocker B-3), and the public pi32v2 Ghidra module is early-stage. The listing here is disassembly only.
  - Next: run the Twin compatibility probe (twin.compat) on this package and pass its result
  - Next: List each address with anatomy.disassemble; report genuine instructions upstream (fm1-emu ISA table).
  - Next: Bound each table by the compare that precedes it (not implemented).
- **FM-1 stock firmware V15 (remote-0.1.1)** — analysed 2026-12-01 (package only). Binary: 131 functions, 80 strings, 5 carved asset candidates, 598 undecodable runs off the reached paths. Emulation: not-probed (no twin.compat result supplied).
  - Blocker: Decompiled C is not available: Ghidra and a JDK are not installed (blocker B-3), and the public pi32v2 Ghidra module is early-stage. The listing here is disassembly only.
  - Next: run the Twin compatibility probe (twin.compat) on this package and pass its result
  - Next: List each address with anatomy.disassemble; report genuine instructions upstream (fm1-emu ISA table).
  - Next: Bound each table by the compare that precedes it (not implemented).
- **FM-1 stock firmware V16** — analysed 2026-12-01 (package only). Binary: 2928 functions, 901 strings, 50 carved asset candidates, 5826 undecodable runs off the reached paths. Emulation: not-probed (no twin.compat result supplied).
  - Blocker: Decompiled C is not available: Ghidra and a JDK are not installed (blocker B-3), and the public pi32v2 Ghidra module is early-stage. The listing here is disassembly only.
  - Next: run the Twin compatibility probe (twin.compat) on this package and pass its result
  - Next: List each address with anatomy.disassemble; report genuine instructions upstream (fm1-emu ISA table).
  - Next: Bound each table by the compare that precedes it (not implemented).
- **FM-1 stock firmware V99** — analysed 2026-12-01 (package only). Emulation: unavailable.
  - Blocker: The package could not be parsed (missing_flash: Package has no flash image entry (type 0).).
  - Next: a package this codec can parse (see the finding)
  - Next: Verify the download against its published hash; if it is intact, the container variant needs a codec extension in @fm1box/hub.
  - Next: Ask the maker, or record the licence text if one is published elsewhere.
- **FM-1 stock firmware V99 (fm1-uboot)** — analysed 2026-12-01 (package only). Emulation: unavailable.
  - Blocker: The package could not be parsed (missing_flash: Package has no flash image entry (type 0).).
  - Next: a package this codec can parse (see the finding)
  - Next: Verify the download against its published hash; if it is intact, the container variant needs a codec extension in @fm1box/hub.
  - Next: Ask the maker, or record the licence text if one is published elsewhere.
- **FM1 Open (official open firmware) V12** — analysed 2026-12-01 (source + package). Source: 721 functions, 1574 call edges, 47 recognised approximately. Binary: 2546 functions, 315 strings, 7 carved asset candidates, 1934 undecodable runs off the reached paths. Emulation: not-probed (no twin.compat result supplied).
  - Blocker: Decompiled C is not available: Ghidra and a JDK are not installed (blocker B-3), and the public pi32v2 Ghidra module is early-stage. The listing here is disassembly only.
  - Next: run the Twin compatibility probe (twin.compat) on this package and pass its result
  - Next: Check out the missing submodule(s) at the pinned revision and re-run the analysis.
  - Next: List each address with anatomy.disassemble; report genuine instructions upstream (fm1-emu ISA table).
- **FM1 Open (official open firmware) V14** — analysed 2026-12-01 (source + package). Source: 843 functions, 1921 call edges, 56 recognised approximately. Binary: 2632 functions, 573 strings, 11 carved asset candidates, 2432 undecodable runs off the reached paths. Emulation: not-probed (no twin.compat result supplied).
  - Blocker: Decompiled C is not available: Ghidra and a JDK are not installed (blocker B-3), and the public pi32v2 Ghidra module is early-stage. The listing here is disassembly only.
  - Next: run the Twin compatibility probe (twin.compat) on this package and pass its result
  - Next: Check out the missing submodule(s) at the pinned revision and re-run the analysis.
  - Next: List each address with anatomy.disassemble; report genuine instructions upstream (fm1-emu ISA table).
- **FM1 Open (official open firmware) V501** — analysed 2026-12-01 (package only). Binary: 142 functions, 79 strings, 13 carved asset candidates, 5047 undecodable runs off the reached paths. Emulation: not-probed (no twin.compat result supplied).
  - Blocker: Decompiled C is not available: Ghidra and a JDK are not installed (blocker B-3), and the public pi32v2 Ghidra module is early-stage. The listing here is disassembly only.
  - Next: run the Twin compatibility probe (twin.compat) on this package and pass its result
  - Next: List each address with anatomy.disassemble; report genuine instructions upstream (fm1-emu ISA table).
  - Next: Bound each table by the compare that precedes it (not implemented).

### Melodee

- **Melodee checkout** — analysed 2026-12-01 (source only: no package of this version is local). Source: 5355 functions, 22727 call edges, 15 recognised approximately. Emulation: unavailable.
  - Next: 11 local include(s) do not resolve (absent submodule or generated file): melodee_cz1.h, melodee_fm6.h, eng_slice.c, ui_fonts.h, ui_palettes.h
  - Next: not built by FM1box: no claim that this tree compiles or that the result matches the published package
  - Next: Check out the missing submodule(s) at the pinned revision and re-run the analysis.
- **Melodee v1.6.1** — analysed 2026-12-01 (package only). Binary: 1509 functions, 163 strings, 52 carved asset candidates, 11949 undecodable runs off the reached paths. Emulation: not-probed (no twin.compat result supplied).
  - Blocker: Decompiled C is not available: Ghidra and a JDK are not installed (blocker B-3), and the public pi32v2 Ghidra module is early-stage. The listing here is disassembly only.
  - Next: run the Twin compatibility probe (twin.compat) on this package and pass its result
  - Next: List each address with anatomy.disassemble; report genuine instructions upstream (fm1-emu ISA table).
  - Next: Bound each table by the compare that precedes it (not implemented).

### OberVave

- **OberVave v3.5.5** — analysed 2026-12-01 (package only). Binary: 175 functions, 72 strings, 19 carved asset candidates, 1894 undecodable runs off the reached paths. Emulation: not-probed (no twin.compat result supplied).
  - Blocker: Decompiled C is not available: Ghidra and a JDK are not installed (blocker B-3), and the public pi32v2 Ghidra module is early-stage. The listing here is disassembly only.
  - Next: run the Twin compatibility probe (twin.compat) on this package and pass its result
  - Next: List each address with anatomy.disassemble; report genuine instructions upstream (fm1-emu ISA table).
  - Next: Bound each table by the compare that precedes it (not implemented).

### RemoteFM1

- **RemoteFM1 0.4.0** — analysed 2026-12-01 (source + package). Source: 1623 functions, 3381 call edges, 95 recognised approximately. Binary: 1274 functions, 1131 strings, 15 carved asset candidates, 3799 undecodable runs off the reached paths. Emulation: not-probed (no twin.compat result supplied).
  - Blocker: Decompiled C is not available: Ghidra and a JDK are not installed (blocker B-3), and the public pi32v2 Ghidra module is early-stage. The listing here is disassembly only.
  - Next: 11 local include(s) do not resolve (absent submodule or generated file): plat.h, lwip/sockets.h, lwip/api.h, lwip/tcp.h, lwip/stats.h
  - Next: not built by FM1box: no claim that this tree compiles or that the result matches the published package
  - Next: run the Twin compatibility probe (twin.compat) on this package and pass its result
- **RemoteFM1 (remote-smk37-elite-usb) 0.3.1 (remote-smk37-elite-usb-0.3.1 #5)** — analysed 2026-12-01 (package only). Emulation: unavailable.
  - Blocker: The package could not be parsed (bad_length: Package has 16 trailing bytes beyond the declared length 653026.).
  - Next: a package this codec can parse (see the finding)
  - Next: Verify the download against its published hash; if it is intact, the container variant needs a codec extension in @fm1box/hub.
- **RemoteFM1 (remote-smk37-elite) 0.3.1 (remote-smk37-elite-0.3.1 #4)** — analysed 2026-12-01 (package only). Emulation: unavailable.
  - Blocker: The package could not be parsed (bad_length: Package has 16 trailing bytes beyond the declared length 653026.).
  - Next: a package this codec can parse (see the finding)
  - Next: Verify the download against its published hash; if it is intact, the container variant needs a codec extension in @fm1box/hub.
- **RemoteFM1 (remote-smk37-mke-usb) 0.3.1 (remote-smk37-mke-usb-0.3.1 #7)** — analysed 2026-12-01 (package only). Emulation: unavailable.
  - Blocker: The package could not be parsed (bad_length: Package has 16 trailing bytes beyond the declared length 653018.).
  - Next: a package this codec can parse (see the finding)
  - Next: Verify the download against its published hash; if it is intact, the container variant needs a codec extension in @fm1box/hub.
- **RemoteFM1 (remote-smk37-mke) 0.3.1 (remote-smk37-mke-0.3.1 #6)** — analysed 2026-12-01 (package only). Emulation: unavailable.
  - Blocker: The package could not be parsed (bad_length: Package has 16 trailing bytes beyond the declared length 653018.).
  - Next: a package this codec can parse (see the finding)
  - Next: Verify the download against its published hash; if it is intact, the container variant needs a codec extension in @fm1box/hub.
- **RemoteFM1 (remote-smk37-usb) 0.3.1 (remote-smk37-usb-0.3.1 #8)** — analysed 2026-12-01 (package only). Emulation: unavailable.
  - Blocker: The package could not be parsed (bad_length: Package has 16 trailing bytes beyond the declared length 653022.).
  - Next: a package this codec can parse (see the finding)
  - Next: Verify the download against its published hash; if it is intact, the container variant needs a codec extension in @fm1box/hub.
- **RemoteFM1 (remote-smk37) 0.3.1 (remote-smk37-0.3.1 #3)** — analysed 2026-12-01 (package only). Emulation: unavailable.
  - Blocker: The package could not be parsed (bad_length: Package has 16 trailing bytes beyond the declared length 653022.).
  - Next: a package this codec can parse (see the finding)
  - Next: Verify the download against its published hash; if it is intact, the container variant needs a codec extension in @fm1box/hub.
- **RemoteFM1 (remote-usb) 0.2.1 (remote-usb-0.2.1)** — analysed 2026-12-01 (package only). Binary: 138 functions, 159 strings, 3 carved asset candidates, 1247 undecodable runs off the reached paths. Emulation: not-probed (no twin.compat result supplied).
  - Blocker: Decompiled C is not available: Ghidra and a JDK are not installed (blocker B-3), and the public pi32v2 Ghidra module is early-stage. The listing here is disassembly only.
  - Next: run the Twin compatibility probe (twin.compat) on this package and pass its result
  - Next: List each address with anatomy.disassemble; report genuine instructions upstream (fm1-emu ISA table).
  - Next: Bound each table by the compare that precedes it (not implemented).
- **RemoteFM1 (remote-usb) 0.2.2 (remote-usb-0.2.2)** — analysed 2026-12-01 (package only). Binary: 141 functions, 159 strings, 3 carved asset candidates, 1240 undecodable runs off the reached paths. Emulation: not-probed (no twin.compat result supplied).
  - Blocker: Decompiled C is not available: Ghidra and a JDK are not installed (blocker B-3), and the public pi32v2 Ghidra module is early-stage. The listing here is disassembly only.
  - Next: run the Twin compatibility probe (twin.compat) on this package and pass its result
  - Next: List each address with anatomy.disassemble; report genuine instructions upstream (fm1-emu ISA table).
  - Next: Bound each table by the compare that precedes it (not implemented).
- **RemoteFM1 (remote-usb) 0.2.3 (remote-usb-0.2.3)** — analysed 2026-12-01 (package only). Binary: 139 functions, 159 strings, 3 carved asset candidates, 1246 undecodable runs off the reached paths. Emulation: not-probed (no twin.compat result supplied).
  - Blocker: Decompiled C is not available: Ghidra and a JDK are not installed (blocker B-3), and the public pi32v2 Ghidra module is early-stage. The listing here is disassembly only.
  - Next: run the Twin compatibility probe (twin.compat) on this package and pass its result
  - Next: List each address with anatomy.disassemble; report genuine instructions upstream (fm1-emu ISA table).
  - Next: Bound each table by the compare that precedes it (not implemented).
- **RemoteFM1 (remote-usb) 0.3.0 (remote-usb-0.3.0)** — analysed 2026-12-01 (package only). Binary: 303 functions, 779 strings, 10 carved asset candidates, 3147 undecodable runs off the reached paths. Emulation: not-probed (no twin.compat result supplied).
  - Blocker: Decompiled C is not available: Ghidra and a JDK are not installed (blocker B-3), and the public pi32v2 Ghidra module is early-stage. The listing here is disassembly only.
  - Next: run the Twin compatibility probe (twin.compat) on this package and pass its result
  - Next: List each address with anatomy.disassemble; report genuine instructions upstream (fm1-emu ISA table).
  - Next: Bound each table by the compare that precedes it (not implemented).
- **RemoteFM1 (remote-usb) 0.3.1 (remote-usb-0.3.1)** — analysed 2026-12-01 (package only). Binary: 320 functions, 793 strings, 10 carved asset candidates, 3134 undecodable runs off the reached paths. Emulation: not-probed (no twin.compat result supplied).
  - Blocker: Decompiled C is not available: Ghidra and a JDK are not installed (blocker B-3), and the public pi32v2 Ghidra module is early-stage. The listing here is disassembly only.
  - Next: run the Twin compatibility probe (twin.compat) on this package and pass its result
  - Next: List each address with anatomy.disassemble; report genuine instructions upstream (fm1-emu ISA table).
  - Next: Bound each table by the compare that precedes it (not implemented).
- **RemoteFM1 (remote-usb) 0.3.2 (remote-usb-0.3.2)** — analysed 2026-12-01 (package only). Binary: 320 functions, 793 strings, 10 carved asset candidates, 3137 undecodable runs off the reached paths. Emulation: not-probed (no twin.compat result supplied).
  - Blocker: Decompiled C is not available: Ghidra and a JDK are not installed (blocker B-3), and the public pi32v2 Ghidra module is early-stage. The listing here is disassembly only.
  - Next: run the Twin compatibility probe (twin.compat) on this package and pass its result
  - Next: List each address with anatomy.disassemble; report genuine instructions upstream (fm1-emu ISA table).
  - Next: Bound each table by the compare that precedes it (not implemented).
- **RemoteFM1 (remote-usb) 0.3.3 (remote-usb-0.3.3)** — analysed 2026-12-01 (package only). Binary: 320 functions, 793 strings, 10 carved asset candidates, 3138 undecodable runs off the reached paths. Emulation: not-probed (no twin.compat result supplied).
  - Blocker: Decompiled C is not available: Ghidra and a JDK are not installed (blocker B-3), and the public pi32v2 Ghidra module is early-stage. The listing here is disassembly only.
  - Next: run the Twin compatibility probe (twin.compat) on this package and pass its result
  - Next: List each address with anatomy.disassemble; report genuine instructions upstream (fm1-emu ISA table).
  - Next: Bound each table by the compare that precedes it (not implemented).
- **RemoteFM1 (remote-usb) 0.3.4 (remote-usb-0.3.4)** — analysed 2026-12-01 (package only). Binary: 334 functions, 793 strings, 10 carved asset candidates, 3221 undecodable runs off the reached paths. Emulation: not-probed (no twin.compat result supplied).
  - Blocker: Decompiled C is not available: Ghidra and a JDK are not installed (blocker B-3), and the public pi32v2 Ghidra module is early-stage. The listing here is disassembly only.
  - Next: run the Twin compatibility probe (twin.compat) on this package and pass its result
  - Next: List each address with anatomy.disassemble; report genuine instructions upstream (fm1-emu ISA table).
  - Next: Bound each table by the compare that precedes it (not implemented).
- **RemoteFM1 (remote-usb) 0.3.5 (remote-usb-0.3.5)** — analysed 2026-12-01 (package only). Binary: 347 functions, 798 strings, 10 carved asset candidates, 3221 undecodable runs off the reached paths. Emulation: not-probed (no twin.compat result supplied).
  - Blocker: Decompiled C is not available: Ghidra and a JDK are not installed (blocker B-3), and the public pi32v2 Ghidra module is early-stage. The listing here is disassembly only.
  - Next: run the Twin compatibility probe (twin.compat) on this package and pass its result
  - Next: List each address with anatomy.disassemble; report genuine instructions upstream (fm1-emu ISA table).
  - Next: Bound each table by the compare that precedes it (not implemented).
- **RemoteFM1 (remote-usb) 0.3.6 (remote-usb-0.3.6)** — analysed 2026-12-01 (package only). Binary: 350 functions, 797 strings, 11 carved asset candidates, 3178 undecodable runs off the reached paths. Emulation: not-probed (no twin.compat result supplied).
  - Blocker: Decompiled C is not available: Ghidra and a JDK are not installed (blocker B-3), and the public pi32v2 Ghidra module is early-stage. The listing here is disassembly only.
  - Next: run the Twin compatibility probe (twin.compat) on this package and pass its result
  - Next: List each address with anatomy.disassemble; report genuine instructions upstream (fm1-emu ISA table).
  - Next: Bound each table by the compare that precedes it (not implemented).
- **RemoteFM1 (remote-usb) 0.4.0 (remote-usb-0.4.0)** — analysed 2026-12-01 (package only). Binary: 348 functions, 797 strings, 11 carved asset candidates, 3173 undecodable runs off the reached paths. Emulation: not-probed (no twin.compat result supplied).
  - Blocker: Decompiled C is not available: Ghidra and a JDK are not installed (blocker B-3), and the public pi32v2 Ghidra module is early-stage. The listing here is disassembly only.
  - Next: run the Twin compatibility probe (twin.compat) on this package and pass its result
  - Next: List each address with anatomy.disassemble; report genuine instructions upstream (fm1-emu ISA table).
  - Next: Bound each table by the compare that precedes it (not implemented).
- **RemoteFM1 (remote-wifi) 0.4.0 (remote-wifi-0.4.0 #3)** — analysed 2026-12-01 (package only). Binary: 1476 functions, 1912 strings, 15 carved asset candidates, 4396 undecodable runs off the reached paths. Emulation: not-probed (no twin.compat result supplied).
  - Blocker: Decompiled C is not available: Ghidra and a JDK are not installed (blocker B-3), and the public pi32v2 Ghidra module is early-stage. The listing here is disassembly only.
  - Next: run the Twin compatibility probe (twin.compat) on this package and pass its result
  - Next: List each address with anatomy.disassemble; report genuine instructions upstream (fm1-emu ISA table).
  - Next: Bound each table by the compare that precedes it (not implemented).
- **RemoteFM1 (remote) 0.2.1** — analysed 2026-12-01 (package only). Binary: 1028 functions, 511 strings, 7 carved asset candidates, 1871 undecodable runs off the reached paths. Emulation: not-probed (no twin.compat result supplied).
  - Blocker: Decompiled C is not available: Ghidra and a JDK are not installed (blocker B-3), and the public pi32v2 Ghidra module is early-stage. The listing here is disassembly only.
  - Next: run the Twin compatibility probe (twin.compat) on this package and pass its result
  - Next: List each address with anatomy.disassemble; report genuine instructions upstream (fm1-emu ISA table).
  - Next: Bound each table by the compare that precedes it (not implemented).
- **RemoteFM1 (remote) 0.2.2** — analysed 2026-12-01 (package only). Binary: 1056 functions, 518 strings, 7 carved asset candidates, 1883 undecodable runs off the reached paths. Emulation: not-probed (no twin.compat result supplied).
  - Blocker: Decompiled C is not available: Ghidra and a JDK are not installed (blocker B-3), and the public pi32v2 Ghidra module is early-stage. The listing here is disassembly only.
  - Next: run the Twin compatibility probe (twin.compat) on this package and pass its result
  - Next: List each address with anatomy.disassemble; report genuine instructions upstream (fm1-emu ISA table).
  - Next: Bound each table by the compare that precedes it (not implemented).
- **RemoteFM1 (remote) 0.2.3** — analysed 2026-12-01 (package only). Binary: 1056 functions, 518 strings, 7 carved asset candidates, 1886 undecodable runs off the reached paths. Emulation: not-probed (no twin.compat result supplied).
  - Blocker: Decompiled C is not available: Ghidra and a JDK are not installed (blocker B-3), and the public pi32v2 Ghidra module is early-stage. The listing here is disassembly only.
  - Next: run the Twin compatibility probe (twin.compat) on this package and pass its result
  - Next: List each address with anatomy.disassemble; report genuine instructions upstream (fm1-emu ISA table).
  - Next: Bound each table by the compare that precedes it (not implemented).
- **RemoteFM1 (remote) 0.3.0** — analysed 2026-12-01 (package only). Binary: 1226 functions, 1135 strings, 14 carved asset candidates, 3802 undecodable runs off the reached paths. Emulation: not-probed (no twin.compat result supplied).
  - Blocker: Decompiled C is not available: Ghidra and a JDK are not installed (blocker B-3), and the public pi32v2 Ghidra module is early-stage. The listing here is disassembly only.
  - Next: run the Twin compatibility probe (twin.compat) on this package and pass its result
  - Next: List each address with anatomy.disassemble; report genuine instructions upstream (fm1-emu ISA table).
  - Next: Bound each table by the compare that precedes it (not implemented).
- **RemoteFM1 (remote) 0.3.1** — analysed 2026-12-01 (package only). Binary: 1242 functions, 1147 strings, 14 carved asset candidates, 3865 undecodable runs off the reached paths. Emulation: not-probed (no twin.compat result supplied).
  - Blocker: Decompiled C is not available: Ghidra and a JDK are not installed (blocker B-3), and the public pi32v2 Ghidra module is early-stage. The listing here is disassembly only.
  - Next: run the Twin compatibility probe (twin.compat) on this package and pass its result
  - Next: List each address with anatomy.disassemble; report genuine instructions upstream (fm1-emu ISA table).
  - Next: Bound each table by the compare that precedes it (not implemented).
- **RemoteFM1 (remote) 0.3.2** — analysed 2026-12-01 (package only). Binary: 1241 functions, 1149 strings, 14 carved asset candidates, 3872 undecodable runs off the reached paths. Emulation: not-probed (no twin.compat result supplied).
  - Blocker: Decompiled C is not available: Ghidra and a JDK are not installed (blocker B-3), and the public pi32v2 Ghidra module is early-stage. The listing here is disassembly only.
  - Next: run the Twin compatibility probe (twin.compat) on this package and pass its result
  - Next: List each address with anatomy.disassemble; report genuine instructions upstream (fm1-emu ISA table).
  - Next: Bound each table by the compare that precedes it (not implemented).
- **RemoteFM1 (remote) 0.3.3** — analysed 2026-12-01 (package only). Binary: 1244 functions, 1149 strings, 14 carved asset candidates, 3860 undecodable runs off the reached paths. Emulation: not-probed (no twin.compat result supplied).
  - Blocker: Decompiled C is not available: Ghidra and a JDK are not installed (blocker B-3), and the public pi32v2 Ghidra module is early-stage. The listing here is disassembly only.
  - Next: run the Twin compatibility probe (twin.compat) on this package and pass its result
  - Next: List each address with anatomy.disassemble; report genuine instructions upstream (fm1-emu ISA table).
  - Next: Bound each table by the compare that precedes it (not implemented).
- **RemoteFM1 (remote) 0.3.4** — analysed 2026-12-01 (package only). Binary: 1255 functions, 1148 strings, 14 carved asset candidates, 3848 undecodable runs off the reached paths. Emulation: not-probed (no twin.compat result supplied).
  - Blocker: Decompiled C is not available: Ghidra and a JDK are not installed (blocker B-3), and the public pi32v2 Ghidra module is early-stage. The listing here is disassembly only.
  - Next: run the Twin compatibility probe (twin.compat) on this package and pass its result
  - Next: List each address with anatomy.disassemble; report genuine instructions upstream (fm1-emu ISA table).
  - Next: Bound each table by the compare that precedes it (not implemented).
- **RemoteFM1 (remote) 0.3.5** — analysed 2026-12-01 (package only). Binary: 1263 functions, 1155 strings, 14 carved asset candidates, 3791 undecodable runs off the reached paths. Emulation: not-probed (no twin.compat result supplied).
  - Blocker: Decompiled C is not available: Ghidra and a JDK are not installed (blocker B-3), and the public pi32v2 Ghidra module is early-stage. The listing here is disassembly only.
  - Next: run the Twin compatibility probe (twin.compat) on this package and pass its result
  - Next: List each address with anatomy.disassemble; report genuine instructions upstream (fm1-emu ISA table).
  - Next: Bound each table by the compare that precedes it (not implemented).
- **RemoteFM1 (remote) 0.3.6** — analysed 2026-12-01 (package only). Binary: 1269 functions, 1142 strings, 14 carved asset candidates, 3802 undecodable runs off the reached paths. Emulation: not-probed (no twin.compat result supplied).
  - Blocker: Decompiled C is not available: Ghidra and a JDK are not installed (blocker B-3), and the public pi32v2 Ghidra module is early-stage. The listing here is disassembly only.
  - Next: run the Twin compatibility probe (twin.compat) on this package and pass its result
  - Next: List each address with anatomy.disassemble; report genuine instructions upstream (fm1-emu ISA table).
  - Next: Bound each table by the compare that precedes it (not implemented).

### Skiff

- **Skiff checkout** — analysed 2026-12-01 (source only: no package of this version is local). Source: 4110 functions, 15909 call edges. Emulation: unavailable.
  - Next: 10 local include(s) do not resolve (absent submodule or generated file): felucca_fm6.h, felucca_samples.h, felucca_tables.h, ui_fonts.h, ui_pixfont.h
  - Next: not built by FM1box: no claim that this tree compiles or that the result matches the published package
  - Next: Check out the missing submodule(s) at the pinned revision and re-run the analysis.
- **Skiff v2.7.2** — analysed 2026-12-01 (package only). Binary: 1437 functions, 239 strings, 16 carved asset candidates, 13029 undecodable runs off the reached paths. Emulation: not-probed (no twin.compat result supplied).
  - Blocker: Decompiled C is not available: Ghidra and a JDK are not installed (blocker B-3), and the public pi32v2 Ghidra module is early-stage. The listing here is disassembly only.
  - Next: run the Twin compatibility probe (twin.compat) on this package and pass its result
  - Next: List each address with anatomy.disassemble; report genuine instructions upstream (fm1-emu ISA table).
  - Next: Bound each table by the compare that precedes it (not implemented).

### SLOOP

- **SLOOP 2.8.5** — analysed 2026-12-01 (source + package). Source: 2004 functions, 6132 call edges. Binary: 588 functions, 1006 strings, 18 carved asset candidates, 23054 undecodable runs off the reached paths. Emulation: not-probed (no twin.compat result supplied).
  - Blocker: Decompiled C is not available: Ghidra and a JDK are not installed (blocker B-3), and the public pi32v2 Ghidra module is early-stage. The listing here is disassembly only.
  - Next: 7 local include(s) do not resolve (absent submodule or generated file): felucca_drumkits.h, felucca_fm6.h, felucca_samples.h, felucca_tables.h, felucca_font.h
  - Next: not built by FM1box: no claim that this tree compiles or that the result matches the published package
  - Next: run the Twin compatibility probe (twin.compat) on this package and pass its result

### X0X

- **X0X v1.3.1** — analysed 2026-12-01 (package only). Binary: 411 functions, 518 strings, 29 carved asset candidates, 17764 undecodable runs off the reached paths. Emulation: not-probed (no twin.compat result supplied).
  - Blocker: Decompiled C is not available: Ghidra and a JDK are not installed (blocker B-3), and the public pi32v2 Ghidra module is early-stage. The listing here is disassembly only.
  - Next: run the Twin compatibility probe (twin.compat) on this package and pass its result
  - Next: List each address with anatomy.disassemble; report genuine instructions upstream (fm1-emu ISA table).
  - Next: Bound each table by the compare that precedes it (not implemented).

## Gap list

- 563 catalogue release(s) are listed but not downloaded: no analysis exists for them.
- 221 release(s) have no automated download route (link-only / closed distribution): they need a manual import before anything can be analysed.
- 46 analysed package(s) have no emulator probe result in this matrix: binary emulation is "not-probed" for them (the Twin's twin.compat tool supplies it).
- 45 package(s) contain words on reached code paths that did not decode (1404 in total): candidates for unsupported instructions.
- 8 source tree(s) were analysed without a matching package: source and binary of the same build could not be compared.
- 7 analysed release(s) state no licence: treated as all rights reserved (inspect and emulate only).
- No release was decompiled: Ghidra and a JDK are not installed (blocker B-3).
- No firmware was built from source by this run; "full-source import" means the tree was analysed and mapped to entities, not that it compiles.

## Catalogue releases not analysed (784)

Listed by the catalogues, nothing local to analyse. None of these counts as covered.

| Firmware | Latest listed version | Author | Listed by | Source | Licence | Status |
|---|---|---|---|---|---|---|
| 386DX | 2.0 | seajaysec | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| A22 | 0.7.2 | A22 | The Firmware Hub, fm1-editor.com | open | MIT | not analysed (not downloaded) |
| ABYSS | 1.1.1 | Tentacle | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| Adrift | 0.4.0 | Romain Guy | The Firmware Hub, fm1-editor.com | open | MPL-2.0 | not analysed (not downloaded) |
| AFFINE | 0.3 | InigoHernandez | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| After Images | 3.10 | TheGrizard | The Firmware Hub, fm1-editor.com | open | MPL-2.0 | not analysed (not downloaded) |
| Agent Deck | 0.7 | kevinelliott | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| AGTDECK | 0.6.3 | Kevin Elliott | The Firmware Hub | open | GPL-3.0 | not analysed (not downloaded) |
| AISLING | 1.7 | CU_STE | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| AISLING FX-1 | 1.1 | CU_STE | The Firmware Hub | open | GPL-3.0 | not analysed (not downloaded) |
| Album | 0.1.76 | joshbartlettband-web | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| ALTER | 1.1 | Forban5929 | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| AMARU OS | 0.4 | MarcoCasanova00 | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| AMB-1 Evolved | E1 | kidbee85-beep | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| amb-pond | 0.1.2 | superxor | The Firmware Hub | open | MPL-2.0 | not analysed (not downloaded) |
| AmbWave | 0.1.0 | mentalcells | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| Amenity | 2.1.1 | Presethead | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| ANDROMEDA | 1.8.2-an2-r5 | Polaris Sound Lab | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| April OS | 1.1 | beashoko | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| AQUORA | 0.7.14 | CodingSlapfu | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| Araminta | 4.9 | Wulgaren | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| Arctic Scream | 2.2.0 | PolarPatch | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| Arcturus S6 | 1.7 | Zeptosecond DSP | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| Argo | 1.8.6 | echoe | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| Arp Attack | 1.0.0 | TechRabble | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| ARP WAV 09 | 1.0.8 | Wav.09.02 | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| ARPHONY | 0.4.0-beta | ttreu | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| ARTIHIVE | 2.0.7 | KHAV | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| ASS-ID | 1.0 | altessproduction | The Firmware Hub | open | GPL-3.0 | not analysed (not downloaded) |
| Astra | 0.1 | Michael Perry | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| ATEK303 | 1.5 | animatek | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| ATEK303 | 1.6.1 | Animatek | The Firmware Hub | open | GPL-3.0 | not analysed (not downloaded) |
| Atl-Atl | 0.8 | jasonbot | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| Atl-Atl: The Atltuner | 0.8 | Jason Scheirer | The Firmware Hub | open | GPL-3.0 | not analysed (not downloaded) |
| AURA-1 | 0.0.3 | ahaku | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| Aurora | 1.4 | Andrew D'Amelio | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| AutoJam FM-1 | 1.5.0 | nasonliu | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| B1 | 5.9 | Joppe Sikken (SikkenWorks) | The Firmware Hub | open | GPL-3.0 | not analysed (not downloaded) |
| B1 Drawbar Organ | 5.9 | SikkenWorks | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| B3 ORGAN | 0.7.3 | R-Jeb | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| BA-55 | 0.3.0 | swtdr34mz | The Firmware Hub, fm1-editor.com | open | MPL-2.0 | not analysed (not downloaded) |
| BAILE | 0.3 | saulofilho | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| BAILE | 0.8 | arrastao | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| Bark EP | 20261129.1 | Aaron Reichow | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| Bass Something 2 | 0.9.5 | John Brown | The Firmware Hub, fm1-editor.com | open | MPL-2.0 | not analysed (not downloaded) |
| BB1 | 2.3-hub.1 | Big Beat Studio | The Firmware Hub | open | GPL-3.0 | not analysed (not downloaded) |
| BBL JAM BOX | 1.0.1 | Blairy (blairysbeatlab) | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| BEETLE | 1.90.0 | Joppe Sikken (SikkenWorks) | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| BEETLE BLUE | 1.4.0 | Joppe Sikken (SikkenWorks) | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| Beiwagen | 0.2 | Kabelmaier | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| Berlinan | 0.5.1 | Jiří Píša | The Firmware Hub, fm1-editor.com | open | GPL-2.0-or-later | not analysed (not downloaded) |
| bgirl-fm1 | 0.0.2 | Doug Smith (dougbtv) | The Firmware Hub | open | GPL-3.0 | not analysed (not downloaded) |
| Big Beat Studio BB1 | 2.3.1 | TexasRADIO | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| Bigorna | Build 125 | nzimas | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| Bloomy | 1.3.5 | gfcalvi | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| Blop | 1.1.0 | Obsimo | The Firmware Hub | open | GPL-3.0 | not analysed (not downloaded) |
| Blue Vocoder | 1.0 | rev3rend | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| Blues Box | 2.3.1 | Brian Provost | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| Boardwalk | 0.9.3 | charlesvestal | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| bocjuhn | 1.0.0-rc10 | ryuji kanagawa | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| BONBLOOP | 1.0.1 | henribon | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| Bongo Cat’s Tiny Studio | 0.4.0-rc1 | ImpossibleKnot | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| BoopBox | 1.9.10 | Josh McFarlin | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| BOP-1 | 1.0.0 | devrvega | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| BOURDON | 0.38 | Kevin Sint | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| Braindancer | No numbered releases | NorfolkHacker | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| Breakage | 0.9.0 | tnn1t1s | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| BRUSSELS | 0.9.2 | Piknik Elektronik | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| BRUTAL FM | 0.1.5 | hiroikezawa | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| Bubba Machine | 0.10.0 | Erbubar23 | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| Bubba Machine | 0.10.0-beta | Erbubar23 | The Firmware Hub | open | GPL-3.0 | not analysed (not downloaded) |
| Bunker Evolved | 1.0.0 | Kid Bunka | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| Burger Studio FM-1 | 1.8.2-bs19 | Maker Hip (Hippie Maker) | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| Bytemania | 1.3.3 | lloyd (llozd) | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| Caravel | 1.2.2 | BonszaiMusic | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| Cardbox | 0.4 | alex32125 | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| Castletunia | 1.4.1 | Brian Provost | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| Chipbox | 1.7.0 | pbarilla | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| Chipbox | 1.7.0-signatureshowcase | pbarilla | The Firmware Hub | open | GPL-3.0 | not analysed (not downloaded) |
| CHOPPAH | 1.6 | Laurens Profittlich | The Firmware Hub, fm1-editor.com | open | MPL-2.0 | not analysed (not downloaded) |
| ChoralRoot J-6 | 0.23-j6 | eremansim | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| CHORD RUN | 2.6 | swtdr34mz (based on Blop by Obsimo) | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| Clair Piano | 1.0.1 | Simon Tokumine | The Firmware Hub | open | MPL-2.0 | not analysed (not downloaded) |
| CLATTER Pocket | 1.0.0 | allmyfriendsaresynths | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| Clavioline | 1.3 | MammothCheese | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| Coastline | 0.1 | Roger Klaveness | The Firmware Hub, fm1-editor.com | open | MPL-2.0 | not analysed (not downloaded) |
| COLLAPSE | 0.5.0 | swtdr34mz | The Firmware Hub, fm1-editor.com | open | MPL-2.0 | not analysed (not downloaded) |
| Compás | 1.3 | Big Beat Studio | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| CONDUCTOR | 1.0 | MammothCheese | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| Coqui | 1.1.2 | saulofilho | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| COQUÍ | 1.1.2 | saulofilho | The Firmware Hub | open | GPL-3.0 | not analysed (not downloaded) |
| CoralFlower | 0.7.1 | FicusFicusov | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| CORD | 1.0.3 | Chase DeAnda | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| CORTEX | 1.5.21 | guiatihe333 | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| COSMOS | No numbered releases | gadlele | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| COWBELL | 4 | C0DED00D | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| cozy-fm1-games | 0.8.2 | Gas (gaskb) | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| Crepuscular Homunculus | 0.26.19 | TerkWerX | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| Croc-O-Synth | No numbered releases | Goosegoosegoosegoosegoose | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| CRT-4 | 1.0.0 | devrvega | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| CS-1 | 0.3.2 | twochannels | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| CTL-1 | 1.1.1 | Charles Vestal | The Firmware Hub, fm1-editor.com | open | MPL-2.0 | not analysed (not downloaded) |
| CULTBOX | 1.2 | beatcult | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| cursed os | 0.20.0 | cursedsound | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| Cut-A-Dor | 1.2.1 | Kid Bunka | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| CYMA-1 | 1.1.3 | TEG-Lizard-Man | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| DABKE | 0.22 | wissamsader | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| DABKE | 0.22-beta | STUDIOMORPHIK | The Firmware Hub | open | MPL-2.0 | not analysed (not downloaded) |
| Dark Funk Durcal Synt | 1.8.2-dfd10 | Polaris Sound Lab | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| DARK-1 | 1.0.7 | Polystellarflow | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| Daurade | 1.0.2 | delirioux | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| DAYV-X | 0.1.1 | Repoman | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| DEEP FIELD | 1.11 | Kyle McCann | The Firmware Hub, fm1-editor.com | open | MPL-2.0 | not analysed (not downloaded) |
| Del Rio | 1.0.1 | Jess Del Rio | The Firmware Hub, fm1-editor.com | open | MPL-2.0 | not analysed (not downloaded) |
| Demake | 0.4.25 | Sequencist | The Firmware Hub | open | GPL-3.0 | not analysed (not downloaded) |
| Demake synth | 0.4.25 | InigoHernandez | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| Desert Island | 1.0-beta1 | kgillis1992 | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| DFD ACID ENGINE | 1-v1.8.2-da1-r7 | Polaris Sound Lab | The Firmware Hub | open | GPL-3.0 | not analysed (not downloaded) |
| DFD ACID ENGINE | 1.8.2-da1-r7 | drophlex | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| DIRGE | No numbered releases | sinscum | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| DØG-5 | 0.5.1 | ZIGGY (DØGS) | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| Doom (E1M1) | Experimental | seanohollaren | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| Doom FM-1 / SMK | Release 26 | ChanceTheMaker | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| Double Rainbow | No numbered releases | joshbartlettband-web | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| DP3OYB | 1.1.4 | DP3OYB | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| DRIFT | 0.9.6 | FBNFRTG | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| Drum Peter | No numbered releases | orion-musica | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| Drumlab | 1.0.0 | pbarilla | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| Drumlab | 1.0.0-graduationday | pbarilla | The Firmware Hub | open | GPL-3.0 | not analysed (not downloaded) |
| Drumtonic | 0.9.8 | Federico Ciapi | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| DUB-1 | 1.5.0 | sbegueria | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| DUB-BOX | 1.0.9 | altessproduction | The Firmware Hub, fm1-editor.com | open | MPL-2.0 | not analysed (not downloaded) |
| dubengine | No numbered releases | marwanfarha | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| DUELL | 1.5.1 | OSCILL/R | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| Dungeon Tracker | 1.5 | Bourbon Weather | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| DUODRONE | 0.1 | pjac1810 | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| DWNLO | 0.1.1 | jeffwebb-to | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| DX747 | 0.1 | Esben von Buchwald | The Firmware Hub, fm1-editor.com | open | GPL-3.0 + SDK exception | not analysed (not downloaded) |
| Echo Ludwig | No numbered releases | orion-musica | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| ECHOFIELD | 0.2.15 | PhilipsKnobs | The Firmware Hub, fm1-editor.com | open | MIT | not analysed (not downloaded) |
| Elixir | 1.5.4 | Dan Majka | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| Emerald YM | 1.0.12 | CaspiusLabs | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| ENJAMBRE | 1.8.1-enjambre | capitanplaneta80-create | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| Entropy Helios | 1.3.4 | behn1220 | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| ESTAMPIE | 0.4.0 | Drew Robinson | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| ETCH | 1.88 | Joppe Sikken (SikkenWorks) | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| Evander's Music Box | 1.5.2 | Michail Tsakiroglou | The Firmware Hub, fm1-editor.com | open | not stated | not analysed (not downloaded) |
| EVIL GENIUS | 0.1.4 | Quixotic7 | The Firmware Hub, fm1-editor.com | open | MPL-2.0 | not analysed (not downloaded) |
| Faded Signal | 3.1 | A.V. (AveyCole) | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| Fantasma | 1.1 | Gadlele | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| Fart Machine One | 1.1.0 | adamcharleswilsonmusic-code | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| Felucca [Salt] | 0.9-salt14 | Chance Roth (ChanceTheMaker) | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| Felucca 8 Patterns | 1.8.6 | echoe | The Firmware Hub | open | GPL-3.0 | not analysed (not downloaded) |
| Felucca MPE | 1.6.1 | stanleygurvich | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| Felucca-TTS | 1.8.3-tts3 | substatica | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| Fernbedienung | 1.2 | Kabelmaier | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| FIELD | No numbered releases | AveyCole | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| FIENDBOX | 0.4 | emilystgeist | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| FIKH-S | 0.4.4 | swtdr34mz | The Firmware Hub, fm1-editor.com | open | MPL-2.0 | not analysed (not downloaded) |
| FiMba-1 | 0.7.0 | jadamsowers | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| Finton | No numbered releases | justynroberts | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| FIZZ | 0.13.0 | Quixotic7 | The Firmware Hub, fm1-editor.com | open | MPL-2.0 | not analysed (not downloaded) |
| FLAT-20 | 0.4.0 | Brandon Matthews | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| Flyfish | 1.1.1 | delirioux | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| FM ARCAVE | 0.29 | mystic-arcave | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| FM Lab | 1.4.0 | jsmith13 | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| FM-1 Again | 1.0.7 | PolarPatch | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| FM-1 Chimera Vocal | 1.1.1 | Shan-Sherif | The Firmware Hub, fm1-editor.com | open | not stated | not analysed (not downloaded) |
| FM-1 Doom | 0.5 | zvenson | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| FM-1 Ear Trainer | 0.0.16 | copych | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| FM-1 firmware patcher | Patches V15 and V16 | czietz | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| FM-1 Macropad Patch | 1.1.0 | smememe | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| FM-1 MIDI Processor | 0.2.0 | MidiHax | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| FM-1 Midi-Mania | 0.9.4 | Shan-Sherif | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| FM-1 NES | Source only | Keitark | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| FM-1 Neverhood | No numbered releases | snpwball | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| FM-1 SID | 0.3 | Joakim Eriksson | The Firmware Hub | open | GPL-3.0 | not analysed (not downloaded) |
| FM-1 SID | 0.4 | joakimeriksson | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| FM-1 ZX | 1.3.0 | Orest Kulik | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| FM-106 | 1.02 | PatttF | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| FM-FAM | 0.3.1 | David Amo | The Firmware Hub, fm1-editor.com | open | MPL-2.0 | not analysed (not downloaded) |
| FM-KICK | 0.5.1 | David Amo | The Firmware Hub, fm1-editor.com | open | MPL-2.0 | not analysed (not downloaded) |
| FM1 Audio Router | 0.6.2 | MAX RAVE | The Firmware Hub, fm1-editor.com | open | MPL-2.0 | not analysed (not downloaded) |
| FM1 Cofrade | No numbered releases | cotrino | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| FM1 Keyboard Academy | 0.1.2 | chmess | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| FM1 Phase 2 | 2.49 | JoshCowley | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| FM1 Pocket Tutor | 0.7 | Wellington Saam | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| FM1 Quest | 43 | Hericdk | The Firmware Hub | open | GPL-3.0 | not analysed (not downloaded) |
| FM1 Quest | Build 43 | hericdk | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| FM1 Rack | Update 65 | JoshCowley | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| FM1 SMSGGDJ | 0.1.0 | little-scale | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| FM1 TONIC | 1.9.3 | Luigi Rossi | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| FM1 YOGA | 1.0 | Michael Milz | The Firmware Hub, fm1-editor.com | open | MPL-2.0 | not analysed (not downloaded) |
| FM1_AudioBase | 0.1 | stevexfer | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| FM1_GTA | 0.7.0 | mlwilki | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| FM1-800 | 0.12.5 | morbious22 | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| fm1-amy | 0.1.0 | Dan Ellis | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| fm1-chord | 0.3 | math0ne | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| fm1-d50 | 0.95 | mwedmark | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| FM1-GM | 1.2.0 | jartificer | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| FM1-GTA Multiplayer | 0.2.2 | mlwilki | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| FM1-Hero | 0.1.4 | mlwilki | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| fm1-radio | 1.3.1 | Charles Vestal | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| FM1-RDX | 1.0.2 | copych | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| fm1-sf2 | 1.2.0 | mwedmark | The Firmware Hub, fm1-editor.com | open | not stated | not analysed (not downloaded) |
| FM1-TRAX | 0.9.5 | jartificer | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| fm1-wheel | 0.2.2 | ograndebe | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| FMav-1 | 0.6.4 | wootrop & gpix | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| FMDj | No numbered releases | DEADACTIVE | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| FMEL-1 | 1.3 | Antonio Altea | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| FMER | Build 736 | Nacsez | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| FMini-1 | 2.6.0 | Ruppert | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| FMLarynx | 0.4.2 | Presethead | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| FMtribe | 0.4.4 | GuinanNo1 | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| FMY262 | 0.8.3 | Mr. Tracy Evans | The Firmware Hub, fm1-editor.com | open | GPL-2.0 | not analysed (not downloaded) |
| FN ACID | 0.51 | Electro-Dig | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| FNTSMG-1 | 0.10.3 | fantasmogenesis | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| FOMAJAM | 0.1.12 | konsumer | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| FoMni | 0.5.1 | Charles Vestal | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| FORMALFRED | 1.0.0 | mpancia | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| FRASIL | 3.4.1 | Styves Goupil | The Firmware Hub, fm1-editor.com | open | MPL-2.0 | not analysed (not downloaded) |
| FREITAKT | 1.0.1 | StripedBear | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| Frodhes | 0.9.16 | Leonardo Mirabal | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| FuMi-1 | 1.1.1 | cartesive | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| FX-1 | 1.1 | stephencummins | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| GabberBuddy | No numbered releases | gybe808-dotcom | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| GABBERKIX | 1.1.0 | Presethead | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| GameDude | 2.0 | ChanceTheMaker | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| GammaWave | 1.2.1 | fvalente | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| GARGOYLE | 0.1.9 | swtdr34mz | The Firmware Hub, fm1-editor.com | open | MPL-2.0 | not analysed (not downloaded) |
| GATOR | 0.6 | ivanvoid | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| GAZE-1 | 0.5 | sfrey | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| GHOULBOX | 2.4.1 | Jason Persinger | The Firmware Hub | open | GPL-3.0 | not analysed (not downloaded); another version is analysed: ghoulboxv2.4.1 |
| GIO-1 | 0.3.1-beta | Guinan | The Firmware Hub, fm1-editor.com | open | MPL-2.0 | not analysed (not downloaded) |
| GL!TCH | 2.0.2 | saulofilho | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| GLIDER | 0.5.0-beta | ttreu | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| glitch | 2.0.2 | saulofilho | The Firmware Hub | open | GPL-3.0 | not analysed (not downloaded) |
| GLITCH | 0.3.0-beta | ttreu | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| Gnomad | 1.0.0-r12 | kpalaniuk | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| Golana | 1.3 | Gadlele | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| Golana DZ Edition | 0.1.0-beta | dzwerg | The Firmware Hub | open | GPL-3.0 | not analysed (not downloaded) |
| Golana DZ Edition | 0.2.2-beta1 | dzwerg | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| Golf | 1.0 | BARNIR | The Firmware Hub, fm1-editor.com | open | MPL-2.0 | not analysed (not downloaded) |
| GRAIN PIANO | 1.5 | swtdr34mz | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| GRIDLIGHT | 0.1 | pjac1810 | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| GuitChordi | 0.1.0-beta.1 | Stoogs | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| Guru-600 | 1.4.2 | Marc Massé | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| GWAAN-1 | 0.4.3 | FEDLIC TOKYO | The Firmware Hub, fm1-editor.com | open | MIT | not analysed (not downloaded) |
| h1 | 0.4.0 | Jake Handy | The Firmware Hub, fm1-editor.com | open | MIT | not analysed (not downloaded) |
| HADAL-1 | 1.0.1 | Polystellarflow | The Firmware Hub, fm1-editor.com | open | MPL-2.0 | not analysed (not downloaded) |
| Haunted FM1 | 0.1 | davidpryan | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| hawk-chua | 2.1.7 | plieuwski | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| HERA | 1.1 | Ben Badio | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| Hookology | 1.3 | bendawsonjr | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| Hortator | 1.0.1 | DEADACTIVE | The Firmware Hub | open | GPL-3.0 | not analysed (not downloaded); another version is analysed: drumv1.0.1 |
| Hortator (Bluetooth) | 1.0.1 | DEADACTIVE | The Firmware Hub | open | GPL-3.0 | not analysed (not downloaded) |
| Hungry Travis | 2026.11.10 | Trust This Mechanism | The Firmware Hub | open | GPL-3.0 | not analysed (not downloaded) |
| Hungry Travis | FM-1_797 | Adam Wilson | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| HV-303 | 1.9 | HanzVolt | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| HV-GTAR | 0.7 | HanzVolt | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| I/Q TONE | 1.0 | thegiantsnail | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| Impressionism | 0.0.1 | darrenjaworski | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| IND-1 | 1.0.0 | devrvega | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| InfeKt-FM1 | 1.19.8 | j0kerpack | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| INSERT COIN | 0.9 | swtdr34mz (based on Blop by Obsimo) | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| J6 | 1.4.0 | JackieAlacrity2373 | The Firmware Hub, fm1-editor.com | open | MPL-2.0 | not analysed (not downloaded) |
| Jam Playground | 1.2.0 | Bob Perry | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| JamesOS | 1.0 | Gjelly | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| JAMTRACK | 0.2.3 | PhilipsKnobs | The Firmware Hub, fm1-editor.com | open | MIT | not analysed (not downloaded) |
| JAN3000 | 0.2-alpha | JanSchulten | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| Jangada | 1.0.1 | zednaked | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| JAZZY OS | Build 20261111.1 | JazzyRhythmer | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| Juicy | 0.1 | Daniel Gilbert | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| JUNIPER FM-1 | 0.5.1 | fergroan-sketch | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| K-WASUB | 1.2.8b | Omnipotard (Guizmoh) | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| KARMA | 3.1.6 | Ariel Muchnik | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| KAWA | 0.9 | Omnipotard | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| keySTEP ONE | 0.5.42 | dzwerg | The Firmware Hub, fm1-editor.com | open | MPL-2.0 | not analysed (not downloaded) |
| KickSide | 0.10.7 | kjs4discovery | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| KickSide SideKick | 0.10.7 | Kyle (kjs4discovery) | The Firmware Hub | open | GPL-3.0 | not analysed (not downloaded) |
| KIDBOY | 0.1 | WillCMcC | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| Kitten Rack | 1.5.0 | Black Kitten Devices | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| Kitten Synths | 2.8-kitten.14 | Black Kitten Devices | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| KO | 0.1 | kosmar | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| KRIECHSTROM | 0.5.2 | Grigorii Bezborodov | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| Kris Jangle | 0.15 | w33tSnx | The Firmware Hub, fm1-editor.com | open | MPL-2.0 | not analysed (not downloaded) |
| KUBYZ BREAKER | 1.0.3 | fortunto2 | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| KUBYZ BREAKER | 1.0.4 | fortunto2 | The Firmware Hub | open | MPL-2.0 | not analysed (not downloaded) |
| Kurzhaar | 1.1 | kurzhaar168 | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| Kurzhaar, der Basshund | 1.1 | JazzMasterT | The Firmware Hub | open | GPL-3.0 | not analysed (not downloaded) |
| L/RRY | 0.2.1-beta | OSCILL/R | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| LAUNCHPARTY | 0.3.2 | megagott | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| LCD-4 | 1.0.0 | devrvega | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| LOAF BREAKER | 0.9.104 | FLEXOR-R | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| LOAF BREAKER | 0.9.106 | FLEXOR | The Firmware Hub | open | MPL-2.0 | not analysed (not downloaded) |
| Looching 2026 | 1.0 | rev3rend | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| Loom FM-1 | 0.1.0 | Co-oscillator | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| LOOPHEADS | 0.1.2 | Jaak St-Jaaques | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| LSDJ Burrito | 0.9.97 | Dreamy_bacon | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| LUOGU | 1.0.2 | Reytian | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| LUXR | 0.1 | orbitator | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| LVM Wanderer | 1.4.0 | spinnicholas | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| M-PYRE | 1.0.3 | History Of Sky | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| M-vance | 3.2.1 | bk40-home | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| M-Vance | 2.8.1 | Kris (bk40-home) | The Firmware Hub | open | GPL-3.0 | not analysed (not downloaded) |
| M-VAVE FM-1 official firmware V15 | V15 | M-VAVE | The Firmware Hub | unknown | Apache-2.0 (as stated by the hub for this file) | not analysed (not downloaded) |
| M-Vsynth2 | 1.6 | Kris (bk40-home) | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| M-WORM | 1.3 | RAWJUNGLE | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| Maestro | 0.32 | node56 | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| Makohai | 1.4 | delirioux | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| MAKU | 1.0 | okumurari | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| Manifold | 1.0.8 | stets43 | The Firmware Hub, fm1-editor.com | open | MPL-2.0 | not analysed (not downloaded) |
| Manta | 1.1 | delirioux | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| Mario Texture's GRANA | 1.9 | mongio | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| Mariotronics | 1.20 | mongio | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| MASIF | 0.1 | thecemeterygates | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| Matryoshka | 1.32.0 | michael glaviano | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| MB-1 | 0.25.1 | Leonardo Lopez Chavira | The Firmware Hub, fm1-editor.com | open | MIT | not analysed (not downloaded) |
| MC-1 | 1.2.0 | dspaudio | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| MDMA | 0.5.7 | mdmarinato | The Firmware Hub, fm1-editor.com | open | not stated | not analysed (not downloaded) |
| MEDIEVAL MONSTERS SOUNDS | 1.0.0 | saulofilho | The Firmware Hub, fm1-editor.com | open | MPL-2.0 | not analysed (not downloaded) |
| Melisma | 1.0 | joelio | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| METRONOME | 0.4 | Da-Wei Lee | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| MIDIMON | 0.5 | ignis32 | The Firmware Hub, fm1-editor.com | open | MPL-2.0 | not analysed (not downloaded) |
| Mighty Arcade | 1.0 | Moby Pixel | The Firmware Hub, fm1-editor.com | open | MPL-2.0 | not analysed (not downloaded) |
| Mighty Arp | 1.5 | Moby Pixel | The Firmware Hub, fm1-editor.com | open | MPL-2.0 | not analysed (not downloaded) |
| MIN-1 | 0.2.1 | Reytian | The Firmware Hub | open | GPL-3.0 | not analysed (not downloaded) |
| MIN-1 | 0.2.2 | Reytian | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| Mini-Grain | 1.0.0 | eldontyrellcorp | The Firmware Hub | open | GPL-3.0 | not analysed (not downloaded) |
| Mini-Ju08 | 1.00 | eldontyrellcorp | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| Mini-Ju08 | 08-1.00 | Stephane Schmitz | The Firmware Hub | open | GPL-3.0 | not analysed (not downloaded) |
| Mini-Tone | 1.0.5 | Stéphane Schmitz | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| Mini-Vision | 1.0.1 | eldontyrellcorp | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| MNM-1 | 1.0.1 | Veff | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| Mocky | 0.9.3 | Charles Vestal | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| MODELAR | 0.3 | Hirakos | The Firmware Hub, fm1-editor.com | open | MPL-2.0 | not analysed (not downloaded) |
| Modular Compagnon FM-1 | 0.9.3 | bunglesociety | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| Modular Compagnon FM-1 | 0.9.3-beta | Alexis Arakis (Bungle Society) | The Firmware Hub | open | GPL-3.0 | not analysed (not downloaded) |
| Modular Koi | 0.1.3 | bunglesociety | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| Modular Koi | 0.1.3-beta | Alexis Arakis (Bungle Society) | The Firmware Hub | open | GPL-3.0 | not analysed (not downloaded) |
| Modular Landscape | 0.4.2 | Alexis Arakis (Bungle Society) | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| Modular One | 0.4.3 | bunglesociety | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| Modular One | 0.4.3-beta | Alexis Arakis (Bungle Society) | The Firmware Hub | open | GPL-3.0 | not analysed (not downloaded) |
| Modular-1 | 1.0.3 | WiggisModular | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| MONK-1 | 0.10 | Charles Vestal | The Firmware Hub | open | GPL-3.0 | not analysed (not downloaded) |
| MONK-1 | 0.10.1 | Charles Vestal | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| MONO2K | 1.13 | Iñigo Hernandez | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| Monodrone | 1.5 | Michael Monoeater | The Firmware Hub, fm1-editor.com | open | MPL-2.0 | not analysed (not downloaded) |
| Monohull | 0.2.0 | Mark White | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| MONSUN | 0.2.3 | swtdr34mz | The Firmware Hub, fm1-editor.com | open | MPL-2.0 | not analysed (not downloaded) |
| Moondaw | 0.3 | jaeggerr | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| MOPE-1 | 0.5.0 | slothpallas | The Firmware Hub, fm1-editor.com | open | GPL-3.0-only | not analysed (not downloaded) |
| MORSE | 0.8 | Da-Wei Lee | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| MOSS-1 | 1.0 | Theo Wecker | The Firmware Hub, fm1-editor.com | open | MPL-2.0 | not analysed (not downloaded) |
| MT-40X | 0.1.2 | altessproduction | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| MTvave-32 | 1.0.1 | dani the alien | The Firmware Hub, fm1-editor.com | open | MIT | not analysed (not downloaded) |
| Mumble | 0.1.1 | Kiryl Dziamura | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| Mutable Dreams | 2.4 | Kid Bunka | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| mvane yard | 0.17.1 | Enkerli | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| Mycelium | 1.0 | megagott | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| NACHTFAHRT | 1.0.2 | Cranky Man | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| NAIWAN 91 | 0.1.0 | superposition | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| Nano Freak | 3.0.1 | Virus Installer | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| Nauclerus | 1.1.0 | Mr. Roboto | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| NCC | 0.7 | fenderberg | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| NCC – Novation Circuit Companion | 0.7 | Fenderberg | The Firmware Hub | open | GPL-3.0 | not analysed (not downloaded) |
| NEON | 0.2 | Neon Summers | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| NEURAL JOHNNY | 1.0.0 | orion-musica | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| Niagara Drift | 0.4 | Evan Yerburgh | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| NIGHTFALL | 0.1.0-green2 | SylarPu-X | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| NJA TACK | 6.28-rc5 | NjamesZ | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| NOCT | No numbered releases | Joolo09 | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| Noeulim | 1.0 | Uendeligh | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| NOIZ DEMONS | 666 | SPIKE the Percussionist | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| Norilsk | Build 49 | nzimas | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| NU//METAL SKRATCHMASTER PRO | 3.0 | mhellar | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| nullwave | 1.0.0 | nullwave-cc | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| NYMA | 1.0.1 | Tentacle | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| Obscura Line | 1.1 | MammothCheese | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| ObsSynth | 0.2.0 | orianbsilva | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| ObsSynth FM-1 | 0.2.0 | Orian Beltrame | The Firmware Hub | open | GPL-3.0 | not analysed (not downloaded) |
| OCA-1 | 0.9.3 | charlesvestal | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| OCTODRONE | 0.1 | pjac1810 | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| OFFWORLD | 0.5.0 | swtdr34mz | The Firmware Hub, fm1-editor.com | open | MPL-2.0 | not analysed (not downloaded) |
| OG Synth | 2.2.0 | mikejohnsonbeats | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| Ombak | 1.3 | Lunar Eclipse Forge | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| OP dream | 1.2.3 | James | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| OpenIFW | 0.4.7-rc18 | rcell233 | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| OpenVALive | 0.1.1 | Tom-Rfid | The Firmware Hub, fm1-editor.com | open | MIT | not analysed (not downloaded) |
| OPLBend Tracker | 0.4.1 | AudrenThibault | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| OPLBOX | 0.4.2 | LXXero | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| OPN-1 | 2.0.1 | putchdev | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| Optimist | 0.4 | w0ts | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| OPX | 0.2.0 | thomasgregorymarsden-code | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| OPX Solo | 0.2.0 | thomasgregorymarsden-code | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| ORBIT | 1.0.1B | dspaudio | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| ORBITA | 2.0.12 | Polaris Sound Lab | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| OrGigs | 1.5 | Bobo | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| orrery | 1.0.1 | itsmikato | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| P-Vox | 1.3p | HanzVolt | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| P-Vox | 1.3p-7869-fm1 | Hans Volt | The Firmware Hub | open | GPL-3.0 | not analysed (not downloaded) |
| PaperLagoon | 1.1 | hacha | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| Patchwerk | 1.0.3 | Matt Kuebrich | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| Penumbra | 1.14 | Lunar Eclipse Forge | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| Percolator | 1.0 | rev3rend | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| PERF-1 | 1.1.0 | deamonSLINKY | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| PHREAK | 1.9 | dagnazty | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| Pianola | 1.1 | tokumine | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| picovave | No numbered releases | acidsound | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| PIGEON | 0.5.0-beta.1 | The Shrimp Blimp | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| PING OS-1 | 1.0.2 | PING AUDIO | The Firmware Hub, fm1-editor.com | open | MPL-2.0 | not analysed (not downloaded) |
| Pink Trombone | 0.1 | stefanolofsson | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| Piterfly | 1.2.9 | Piotr Woźniak | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| PLAYA | 0.1 | JFS | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| Plissken | 0.32 | OscarDad | The Firmware Hub | open | MPL-2.0 | not analysed (not downloaded) |
| Plissken | 0.34 | dustekin | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| Pocket Band | 0.4 | elpabl0 | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| Pocket GammaWave | 1.2.1-GW | ShadowTune (GammaWave Audio) | The Firmware Hub | open | GPL-3.0 | not analysed (not downloaded) |
| Polly | 0.6.5 | Charles Vestal | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| POLY5 | 1.3 | questron5000 | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| POND | 0.1.2 | superxor | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| PROBLEM 6 | 1.6 | swtdr34mz | The Firmware Hub, fm1-editor.com | open | MPL-2.0 | not analysed (not downloaded) |
| Prysm | 1.7 | NicholasPratt | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| PT/FM | 1.0 | hitosu | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| PurpleMonkey | 0.12 | Quixotic7 | The Firmware Hub | open | GPL-3.0 | not analysed (not downloaded) |
| PurpleMonkey FM-1 | 0.12 | Quixotic7 | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| QUADRO | 1.8 | matttallison | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| Quantum GammaWave | 2.39.1 | Guille Lauría | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| Quartet | 3.2 | MammothCheese | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| QUARTZ | 0.11 | f0nski | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| Quasar | No numbered releases | nzimas | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| Quod | 0.3 | tulpasoftworks | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| Quorum | 1.1.1 | zeptosecond-dsp | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| Rain Tree | 1.3.13 | adamcharleswilsonmusic-code | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| Rainbow mode | 5 | joshbartlettband-web | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| RAKT | 0.1.8 | Chase DeAnda | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| RAMBEAVER | 745 | adamcharleswilsonmusic-code | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| RAMBEAVER | 745-hub | Trust This Mechanism | The Firmware Hub | open | GPL-3.0 | not analysed (not downloaded) |
| RAND | 1.1.0 | swtdr34mz | The Firmware Hub, fm1-editor.com | open | MPL-2.0 | not analysed (not downloaded) |
| RAVE FM 2 | 2.0 | Maxime | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| Ravel | 1.48.0 | De-Pattern | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| RDPNO | 0.3.3 | R-Jeb | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| RED MASS VAMPIRE OS | 0.5.2-beta | karlalex732-dotcom | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| REEL-1 | 4.0 | Ruben Bass | The Firmware Hub, fm1-editor.com | open | MPL-2.0 | not analysed (not downloaded) |
| ReplicantFM1 | 2.0.0 | DanimanX | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| ReVo | 1.0.0 | gggguto | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| RhinoTiger | 1.1 | hacha | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| Rhythmer | 0.1.1-beta3 | Jazzy Rhythmer | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| RHYTM-SEC-1 | 1.4.3 | James Hampshire | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| RIDDIM ROOTS | 0.3.0 | tskorbenko | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| Ripple | 0.6.2 | charlesvestal | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| roadshow RS-VAVY | 1.0 | AmmarAnnex | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| ROM-1 | 1.0.0 | devrvega | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| RudimentSeq | 0.1.7 | RudimentSeq | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| Ruido | 0.8.0 | Miguel Hernández Domenech | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| RUPTURE | 2.0.14 | Joppe Sikken (SikkenWorks) | The Firmware Hub | open | GPL-3.0 | not analysed (not downloaded) |
| RUPTURE | 2.1.0 | SikkenWorks | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| S1Vave | 2.0.1 | Andrew GG | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| Saadet | 1.1.0 | keremimo | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| SAMSARA | 1.0.0 | Tomorrow's Man | The Firmware Hub, fm1-editor.com | open | MPL-2.0 | not analysed (not downloaded) |
| SARDAB | 2.1-preview | jrdntnnr | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| Sardine | 1.0.6 | delirioux | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| SATIE-1 | 0.1.3 | OCKM-STUDIO | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| SATIE-1 | 0.1.3-beta | OCKM Studio | The Firmware Hub | open | GPL-3.0 | not analysed (not downloaded) |
| Scintilla | 0.3.3 | Joakim Eriksson | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| Seamonster Choir | 2.7.2 | cofab-apps | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| Seamonster Choir | 2.7.2-beta | Gabor Varga | The Firmware Hub | open | MPL-2.0 | not analysed (not downloaded) |
| SEBASTIAN | 0.4.4 | Bradbury Apartments Instruments | The Firmware Hub | open | MIT | not analysed (not downloaded) |
| Selva1 | 0.2.0 | deabrewcontato-code | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| SEQ-4 | 1.0.0 | devrvega | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| shifl | 1.0.0 | Char Baba | The Firmware Hub | open | GPL-3.0 | not analysed (not downloaded) |
| SHIFL | 3.0 | schwartzworld | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| Shine On | 3.5.2 | zvenson | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| Shorelines | No numbered releases | MisterRaw | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| SID-1 | 1.0.1 | putchdev | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| SiDJ | 1.5.1 | thomasj (tubesockor) | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| SIDOU | 2.0.1 | Denis Sablić | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| Sill | 1.0.4 | delirioux | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| Sillage | 3.0.0 | T-TAURI | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| SIREN | 0.10 | isod89 | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| SIX MACHINES | 0.1.7 | swtdr34mz | The Firmware Hub, fm1-editor.com | open | MPL-2.0 | not analysed (not downloaded) |
| Skiff Atlatl | 1.2.5 | LIkst4 | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| SLOOP ALG | ALG05 | shaw-core | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| SLOOP DX7 Banks | 2.5-b28 | majnikool | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| SLOOP DX7 Banks | 2.5-b28-test | majnikool | The Firmware Hub | open | GPL-3.0 | not analysed (not downloaded) |
| SLOOP Floyd FM | 2.4 | René Bohne | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| sloop-DUB | 1.8 | altessproduction | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| sloopDX | 4.0.2 | zvenson | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| sm-87 | 0.1.2 | Roger Klaveness | The Firmware Hub, fm1-editor.com | open | MPL-2.0 | not analysed (not downloaded) |
| Smileyface | 1.3.0 | pbarilla | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| Smileyface | 1.3.0-tutorialtime | pbarilla | The Firmware Hub | open | GPL-3.0 | not analysed (not downloaded) |
| Solinaesque | 1.0 | rev3rend | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| Somewhere Else | 1.9 | MammothCheese | The Firmware Hub | open | GPL-3.0 | not analysed (not downloaded) |
| SPAMPY | 1.2 | Spampy-Droid | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| SPAMPY | 1.2-r080 | Spampy-Droid | The Firmware Hub | open | GPL-3.0 | not analysed (not downloaded) |
| Speak37 | 1.0 | genkigenki | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| SPELLBOX | 0.3 | Philippe Jaccoud | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| SPIRALFM1 | 1.0 | Spiralfractalplugins | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| SPLITMILK | 1.0 | MammothCheese | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| SQ-80 | 0.14.0 | leonardolopezchavira | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| SQ-80 | 128-test | Leonardo Lopez Chavira | The Firmware Hub | open | MIT | not analysed (not downloaded) |
| SQRL-1 | 1.1.0 | hed0rah | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| STACK | 4.19 | perawoga2-coder | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| STACK | 4.19-beta | Maker Hip (Hippie Maker) | The Firmware Hub | open | MPL-2.0 | not analysed (not downloaded) |
| Stack Trace CFW | 1.0.0 | jonludwig1234 | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| Stallion | 1.1 | Eberon Limited (John Gorman) | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| Stamp Composer | 0.2 beta | MichaelAPerry | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| Stock firmware | V16 | M-VAVE | fm1-editor.com | closed | not stated | not analysed (not downloaded) |
| STRANGER SYNTH | 0.9.0 | swtdr34mz | The Firmware Hub, fm1-editor.com | open | MPL-2.0 | not analysed (not downloaded) |
| Switch Blade | No numbered releases | OllieNicklinUK | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| SY1 | 1.0.0 | Fenderberg | The Firmware Hub, fm1-editor.com | open | MIT | not analysed (not downloaded) |
| Synthesthetic | 0.3 | michaeljsmalley | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| SynthMaven | 4.1.4 | KingXeryus | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| Tack | 0.15.0 | oikoaudio | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| Tangram | 1.0 | Mr. Roboto | The Firmware Hub, fm1-editor.com | open | not stated | not analysed (not downloaded) |
| TastyWaves | 1.0.1 | marksweiss | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| Teachie Beachie | No numbered releases | davydegravy | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| Tekstuur | 2.0 | BARNIR | The Firmware Hub, fm1-editor.com | open | MPL-2.0 | not analysed (not downloaded) |
| Telegram 101 | 857 | Big Beat Studio | The Firmware Hub | open | GPL-3.0 | not analysed (not downloaded) |
| Telegram 101 | Build 857 | TexasRADIO | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| Tessera | 3.7.6 | Theo Dainis (Rastapopolix) | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| Tether | 1.0 | utopick | The Firmware Hub, fm1-editor.com | open | MIT | not analysed (not downloaded) |
| Textura | 0.3.1 | Leonardo Mirabal | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| THEORY-1 | 1.2 | wave00066 | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| TheReFmB1rth | 0.1.0-beta.18 | AlexanderSeel | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| Tidepool | 1.0.7 | pjh-133 | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| Timer Tom | No numbered releases | orion-musica | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| TONIC | 0.12 | RahelPuest | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| Tonitor | Build 75 | Nuno Zimas | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| Tono | 0.74.5-opt | pietrobolcato | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| TransitFM1 | 0.1.4 | Quixotic7 | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| TRAPSTATION OS | 1.1.0.2 | Schlensog Audio Lab | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| TRIBAL MIKE | 1.3.2 | orion-musica | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| TRIBE | 0.3 | apiel | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| Trireme | 0.1.1 | ignis32 | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| Trumpagotchi | 1.0.1 | Trust This Mechanism | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| Tuna | 1.2 | delirioux | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| Typhoon | 0.5 | ignis32 | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| U0U | 0.4 | @Y_oulisse | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| Unholy Union | 0.2.3 | actuallysparky | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| Vallée | 1.1 | tammygucci | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| Veffbox | 0.11.0 | Veff | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| VESPER | 2.0.2 | Fat Cat Studios | The Firmware Hub, fm1-editor.com | open | not stated | not analysed (not downloaded) |
| VIBE FM Link | 0.4 | zvenson | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| Viber | 1.2 | Anto | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| VIRGO | 0.6.3 | mongio | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| VISCERA:TAPE | 2.9.2 | De-Pattern | The Firmware Hub, fm1-editor.com | open | not stated | not analysed (not downloaded) |
| VizardFM | 0.4.5 | Hadrien Jouet | The Firmware Hub, fm1-editor.com | open | MPL-2.0 | not analysed (not downloaded) |
| VNL-1 | 0.9.2 | pianomansam | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| Volna | 1.1 | M_Bougrimoff | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| Wanderer | 1.4.0 | Nicholas James / Low Vision Music | The Firmware Hub | open | GPL-3.0 | not analysed (not downloaded) |
| WaveLoop FM-1 | 1.0.5.2-midi23 | ELI7VH | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| winampFM | 0.9 | hericdk | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| X0X Extended Edition | 0.1.60-stoppedtrace | Acultur8 | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| X0X Live | 1.2.1-live12 | copych | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| X0X-RMX | 1.1.0 | Mr-Roboto (Oliver) | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| XENOLITH | 1.0 | Unit_v743 | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| XMOD | 1.2.1 | Kot Morderca | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| Yanfei | No numbered releases | izumoe | fm1-editor.com | open | not stated | not analysed (not downloaded) |
| Yehnah | 0.1.0 | Mello-D | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| ZEN-1 | 1.2 | aceyprime | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| ZENITH-1 | 1.0 | Polystellarflow | The Firmware Hub, fm1-editor.com | open | MPL-2.0 | not analysed (not downloaded) |
| Zodiac | 1.0.0 | CU_STE | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (not downloaded) |
| AEther | (no version listed) | twaroshinto | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| AETHER-FM1 | (no version listed) | jeanlucmouton30-jpg | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| AMBII | (no version listed) | MilkBoyG | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| Analog Summer | (no version listed) | blueshift96 | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| ANATOMIX VOXINATOR | (no version listed) | profikid | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| ANTHEM | (no version listed) | jaak-stjaaques | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| ARCADE RAT | (no version listed) | jonludwig1234 | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| ASS-ID | (no version listed) | altessproduction | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| Atmosphere OS | (no version listed) | codemtm | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| Baud Girl (FM-1+VA) | (no version listed) | Madeline (Baud Girl) | The Firmware Hub | closed | not stated | not analysed (listed without any release: watch list / mention only) |
| Baud Girl (FM-1+VA) | FM-1_083 | Baud Girl | fm1-editor.com | unknown | GPL-3.0-or-later per JSON-LD on https://baudgirl.com/work/FM-1+VA (codeRepository field empty; no source link found) - UNVERIFIED | not analysed (no automated download: the maker's own page installs it) |
| Baud Girl (FM-1+VA) | FM-1_084 | Baud Girl | fm1-editor.com | unknown | GPL-3.0-or-later per JSON-LD on https://baudgirl.com/work/FM-1+VA (codeRepository field empty; no source link found) - UNVERIFIED | not analysed (no automated download: the maker's own page installs it) |
| Baud Girl (FM-1+VA) | FM-1_085 | Baud Girl | fm1-editor.com | unknown | GPL-3.0-or-later per JSON-LD on https://baudgirl.com/work/FM-1+VA (codeRepository field empty; no source link found) - UNVERIFIED | not analysed (no automated download: the maker's own page installs it) |
| Baud Girl (FM-1+VA) | FM-1_086 | Baud Girl | fm1-editor.com | unknown | GPL-3.0-or-later per JSON-LD on https://baudgirl.com/work/FM-1+VA (codeRepository field empty; no source link found) - UNVERIFIED | not analysed (no automated download: the maker's own page installs it) |
| Baud Girl (FM-1+VA) | FM-1_089 | Baud Girl | fm1-editor.com | unknown | GPL-3.0-or-later per JSON-LD on https://baudgirl.com/work/FM-1+VA (codeRepository field empty; no source link found) - UNVERIFIED | not analysed (no automated download: the maker's own page installs it) |
| Baud Girl (FM-1+VA) | FM-1_092 | Baud Girl | fm1-editor.com | unknown | GPL-3.0-or-later per JSON-LD on https://baudgirl.com/work/FM-1+VA (codeRepository field empty; no source link found) - UNVERIFIED | not analysed (no automated download: the maker's own page installs it) |
| Baud Girl (FM-1+VA) | FM-1_093 | Baud Girl | fm1-editor.com | unknown | GPL-3.0-or-later per JSON-LD on https://baudgirl.com/work/FM-1+VA (codeRepository field empty; no source link found) - UNVERIFIED | not analysed (no automated download: the maker's own page installs it) |
| Baud Girl (FM-1+VA) | FM-1_094 | Baud Girl | fm1-editor.com | unknown | GPL-3.0-or-later per JSON-LD on https://baudgirl.com/work/FM-1+VA (codeRepository field empty; no source link found) - UNVERIFIED | not analysed (no automated download: the maker's own page installs it) |
| Baud Girl (FM-1+VA) | FM-1_096 | Baud Girl | fm1-editor.com | unknown | GPL-3.0-or-later per JSON-LD on https://baudgirl.com/work/FM-1+VA (codeRepository field empty; no source link found) - UNVERIFIED | not analysed (no automated download: the maker's own page installs it) |
| Baud Girl (FM-1+VA) | FM-1_097 | Baud Girl | fm1-editor.com | unknown | GPL-3.0-or-later per JSON-LD on https://baudgirl.com/work/FM-1+VA (codeRepository field empty; no source link found) - UNVERIFIED | not analysed (no automated download: the maker's own page installs it) |
| Baud Girl (FM-1+VA) | FM-1_101 | Baud Girl | fm1-editor.com | unknown | GPL-3.0-or-later per JSON-LD on https://baudgirl.com/work/FM-1+VA (codeRepository field empty; no source link found) - UNVERIFIED | not analysed (no automated download: the maker's own page installs it) |
| Baud Girl (FM-1+VA) | FM-1_102 | Baud Girl | fm1-editor.com | unknown | GPL-3.0-or-later per JSON-LD on https://baudgirl.com/work/FM-1+VA (codeRepository field empty; no source link found) - UNVERIFIED | not analysed (no automated download: the maker's own page installs it) |
| Beat It | (no version listed) | epidex | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| Betis Mode | (no version listed) | cotrino | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| BGIRL FM-1 | (no version listed) | track-forge | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| Big Beat Studio BB-BOB | 50-song edition | Big Beat Studio | fm1-editor.com | unknown | not stated | not analysed (no automated download: the maker's own page installs it) |
| Bigorna | 2026.11.26 | Nuno Zimas | The Firmware Hub | open | GPL-3.0 | not analysed (no automated download: the maker's own page installs it) |
| Bliss Box | (no version listed) | manzanita-research | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| Blop | (no version listed) | OSR-Experiment | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| BlueHare | (no version listed) | tristanosuriani | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| BREAK//174 | (no version listed) | EremanSim | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| Bump It | (no version listed) | epidex | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| CANON-4 | (no version listed) | davidpryan | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| Capy | (no version listed) | trapperl | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| Carnac OS | 0.9.6 | OrbVorgis | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (no automated download: the maker's own page installs it) |
| Cat Piano | (no version listed) | thefriendlyhedgehog | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| CHAOS MACHINE | 0.1.0 | DJ Redacted | fm1-editor.com | open | not stated | not analysed (no automated download: the maker's own page installs it) |
| CHiP-FM1 | (no version listed) | jeffwebb-to | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| CHRISTMAS MACHINE | 0.4 | DJ Redacted | fm1-editor.com | open | not stated | not analysed (no automated download: the maker's own page installs it) |
| Chrome Boy Studio Portable | (no version listed) | ColdChrome | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| CLEPSYDRA | (no version listed) | jaak-stjaaques | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| CLOCKBOX | (no version listed) | andymann | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| Compás Tekno | (no version listed) | MarcoCasanova00 | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| COMPOSER | (no version listed) | cindulasai | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| CONCRÈTE | 0.5.1 | DJ Redacted | fm1-editor.com | open | not stated | not analysed (no automated download: the maker's own page installs it) |
| Contagion | (no version listed) | Kayman18 | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| CRATE | (no version listed) | zisonzishen | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| CS-1 | 2026.10.22 | twochannels | The Firmware Hub | open | GPL-3.0 | not analysed (no automated download: the maker's own page installs it) |
| d-fiddy | (no version listed) | lewhomusic | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| Daurade | 1.0.1-01d6bd0 | delirioux | The Firmware Hub | open | GPL-3.0 | not analysed (no automated download: the maker's own page installs it) |
| DCS-FM1 | (no version listed) | designloves2 | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| Deal or No Deal | (no version listed) | Kiwi3p | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| Dino Band | (no version listed) | maasanto | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| Doinua | (no version listed) | ekhve | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| Doodler | (no version listed) | MidiHax | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| drift-fm1 | (no version listed) | I-am-MaxPower | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| DriftSeq | (no version listed) | johnskiller | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| DUBWISE | (no version listed) | aviron3 | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| Erik37 | (no version listed) | genkigenki | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| FAÍSCA | (no version listed) | mbbaril | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| FLIPERAMA | (no version listed) | saulofilho | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| Flyfish | 1.1.1-fc4974e | delirioux | The Firmware Hub | open | GPL-3.0 | not analysed (no automated download: the maker's own page installs it) |
| FM Stud1o | (no version listed) | MPASTEAU | fm1-editor.com | unknown | not stated | not analysed (not downloaded); another version is analysed: checkout |
| FM-1 Battle | (no version listed) | MetaCorp | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| FM-1 Ear Trainer | (no version listed) | lucanenni | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| FM-1 Felucca-Tutor | (no version listed) | wochende | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| FM-1 NACHTBAR | (no version listed) | FartyPants | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| FM-1 Piano | (no version listed) | FartyPants | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| FM-1 stock firmware | V13 | M-VAVE | M-VAVE official | closed | not stated | not analysed (not downloaded); another version is analysed: 15, 16, 14, 09, 15remote0.1.1, 99, 99fm1uboot |
| FM-1 Studio Tess | (no version listed) | jamesusmusic | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| fm-1-monomachine | (no version listed) | sirpearson | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| FM-1-NTFS (M-UPGRADE-FM1, firmware + tone updater) | V14 (Windows) | M-VAVE | M-VAVE official | closed | not stated | not analysed (no automated download: the maker's own page installs it) |
| FM-23 | (no version listed) | MarcoCasanova00 | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| fm-dub | (no version listed) | imijes | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| FM-PLAITS | (no version listed) | netroxic | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| FM-Tracker | (no version listed) | drok123 | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| FM1 Arcade | (no version listed) | nucleoid | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| FM1 boot/update resources (uboot.boot, ota.bin, boot-config.bin, cfg_tool.bin) | as shipped | M-VAVE / JieLi | fm1-editor.com | closed | Apache-2.0 as distributed by M-VAVE (THIRD_PARTY.md, section "Boot/update resources and recovery firmware") | not analysed (no automated download: the maker's own page installs it) |
| FM1 boot/update resources (uboot.boot, ota.bin, boot-config.bin, cfg_tool.bin) | as shipped in FM1 Open V12 and V14 kits (identical) | M-VAVE / JieLi | fm1-editor.com | closed | Apache-2.0 as distributed by M-VAVE (THIRD_PARTY.md, section "Boot/update resources and recovery firmware") | not analysed (no automated download: the maker's own page installs it) |
| FM1 CONSOLE | (no version listed) | domjancik | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| FM1 Dark | (no version listed) | cindulasai | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| FM1 MDX karaoke player | (no version listed) | Keitark | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| FM1 Move | (no version listed) | Nicodesy06 | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| FM1 Open | V14 | M-VAVE (official) | The Firmware Hub | open | app GPL-3.0; sound engine closed-source binary SDK (as stated on the hub card) | not analysed (no automated download: the maker's own page installs it) |
| FM1 Tape Loop | (no version listed) | MikeeTeevee | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| fm1-1971 | (no version listed) | synthi | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| fm1-8p | (no version listed) | ericdahl-dev | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| fm1-beets | (no version listed) | mattb | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| fm1-botanica | (no version listed) | larkindom | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| FM1-CPC-Tracker | (no version listed) | CPC-CrackY | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| fm1-ctrl | (no version listed) | johnskiller | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| fm1-divisor | (no version listed) | ReplicantTech | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| fm1-doom | (no version listed) | Keitark | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| fm1-harmonica | (no version listed) | jsopdebeeck | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| FM1-Hero | (no version listed) | g0rst | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| fm1-insert-coin | (no version listed) | DarkHelmet67 | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| FM1-Lab | (no version listed) | albinoIguana | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| fm1-m1 | (no version listed) | mwedmark | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| fm1-modes | (no version listed) | NikkiKoole | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| fm1-p6 | (no version listed) | Jonbenderr | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| fm1-polyseq | (no version listed) | NOVALENTI | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| fm1-sampler | (no version listed) | ferluht | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| fm1-t1 | (no version listed) | tensor-programming | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| fm1-wave | (no version listed) | johnskiller | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| fm1-zed | (no version listed) | cmlarsen | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| FM2K | (no version listed) | jukejutsu | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| FM80S | (no version listed) | y6zkcqnf5r-hue | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| FMDj | 2026.10.22 | DEADACTIVE | The Firmware Hub | open | GPL-3.0 | not analysed (no automated download: the maker's own page installs it) |
| FORM | (no version listed) | HanzVolt | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| FOUROBOROS | (no version listed) | Ignignot | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| Frown of Misery | (no version listed) | andiogenes | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| genAMB | (no version listed) | Kayman18 | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| GhettoMachine | (no version listed) | siddholdenried-del | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| Glitchbox | (no version listed) | erikdevos | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| GlitchDrums | (no version listed) | distraub | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| GLOAM | (no version listed) | davidpryan | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| Glory Pad | (no version listed) | juampygalan93-bit | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| GNOMNOM | (no version listed) | WisestWizard | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| Groove OS | (no version listed) | unknown | The Firmware Hub | closed | not stated | not analysed (listed without any release: watch list / mention only) |
| Groove OS | 3.0 | Peter Gombos | fm1-editor.com | unknown | not stated | not analysed (no automated download: the maker's own page installs it) |
| Haave | (no version listed) | thebrodi | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| HMS Ouroloops | (no version listed) | brotschuh | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| HYP-1 | 1.5.70 | RedtailWorks | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (no automated download: the maker's own page installs it) |
| Isle of Bears | (no version listed) | richardvt | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| IVee | (no version listed) | awolace | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| JD-XI-prog | (no version listed) | sbadleterrible-sketch | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| JIANT FM | V10.8.76 | juanjiant-bit | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (no automated download: the maker's own page installs it) |
| JUNGLE OS | (no version listed) | RahelPuest | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| K-GLITCH | (no version listed) | Guizmoh | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| KEY ASSIST | (no version listed) | chathuraed | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| KIRA-9 | (no version listed) | CodingSlapfu | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| KNOTS | (no version listed) | jaak-stjaaques | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| LATIN ORGAN | 0.2 | DJ Redacted | fm1-editor.com | open | not stated | not analysed (no automated download: the maker's own page installs it) |
| LEDGER-4 | (no version listed) | davidpryan | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| Lilliput | (no version listed) | nzimas | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| Lunar Modulator | (no version listed) | ip2k | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| LUXR | 2026.11.02 | HOLODECK AUDIOTOOLS | The Firmware Hub | open | GPL-3.0 | not analysed (no automated download: the maker's own page installs it) |
| M-UPGRADE | 3.11.1617 (release-version.json, built 2026-11-16) | M-VAVE | M-VAVE official | closed | not stated | not analysed (no automated download: the maker's own page installs it) |
| MD-One | (no version listed) | d0pe1 | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| MicroPython for the M-VAVE FM-1 | (no version listed) | HowManyOliversAreThere | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| Miku-FM | 0.9 | Michael Perry | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (no automated download: the maker's own page installs it) |
| Mini-Grain | (no version listed) | eldontyrellcorp | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| MINIMAL-1 | (no version listed) | typodok | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| MiniTraxFM | (no version listed) | GuinanNo1 | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| Moonglass | (no version listed) | killerboof | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| more chords | (no version listed) | rosen-wav | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| MORPHEUS | 1.0.0 | Ben Badio | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (no automated download: the maker's own page installs it) |
| MRC Synth | (no version listed) | JulesMarecaille | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| Mutable Dreams 1.1 Ghoul | (no version listed) | alexwlloyd | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| MVAVE FM1 Verbalizer | (no version listed) | antfriend | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| mvave-fm1-mpe | (no version listed) | monch1962 | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| My Name is Mod | (no version listed) | yentzee | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| MYCEL-8 | (no version listed) | davidpryan | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| NAO-1 | (no version listed) | jaak-stjaaques | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| NESynth | (no version listed) | ChanceTheMaker | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| No Man Sky FM | 0.9 | Hericdk | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (no automated download: the maker's own page installs it) |
| NOICE VOICE | (no version listed) | mrjoshida | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| NoteSorcery | (no version listed) | catacombius | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| NSX39 Pocket Miku | (no version listed) | AL-255 | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| ODeath WAVE-1 | (no version listed) | gybe808-dotcom | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| Oktowave | (no version listed) | PierreArnaudGUYOT | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| OndaDream | (no version listed) | Teryox77 | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| Opslix | (no version listed) | FroggyDenim | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| OrganVave | (no version listed) | ruppert | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| P1Onken Type P.fm1 | (no version listed) | AkirakoSaintJust | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| PALEOTONE | (no version listed) | fantasmoslam | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| Patricktronics | (no version listed) | gaumondp | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| Pelucco | (no version listed) | Gadlele | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| Pin Head | (no version listed) | TruBitTech | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| PLUMB | (no version listed) | jaak-stjaaques | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| Pocket Poly | (no version listed) | WisestWizard | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| PT/FM | 0.26 | hitosu | The Firmware Hub | open | GPL-3.0 | not analysed (no automated download: the maker's own page installs it) |
| PULHRA | 1.5.1 | 646timur-cell | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (no automated download: the maker's own page installs it) |
| Rainbow Mode | 1.1.5-rb5 | joshbartlettband-web | The Firmware Hub | open | GPL-3.0 | not analysed (no automated download: the maker's own page installs it) |
| REDACTED | 0.2.1 | DJ Redacted | fm1-editor.com | open | not stated | not analysed (no automated download: the maker's own page installs it) |
| REGENT-4 | (no version listed) | davidpryan | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| REGGAE-OS | (no version listed) | KemstheSage | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| RELAY-16 | (no version listed) | davidpryan | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| RetroDash | (no version listed) | nasonliu | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| Rhizome | (no version listed) | Dr-John-8bits | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| Riddim | (no version listed) | saulofilho | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| RIFT | (no version listed) | Vaayaa | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| RIFT by mykeln | (no version listed) | mykeln | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| Rocket OS | (no version listed) | cmlarsen | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| roland | (no version listed) | andiogenes | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| SHRUB | 1.15 | Steve Duda (Xfer Records) | fm1-editor.com | unknown | not stated | not analysed (no automated download: the maker's own page installs it) |
| SIGNAL GARDEN | (no version listed) | hvemnd | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| Sill | 1.0.4-c5cfe9e | delirioux | The Firmware Hub | open | GPL-3.0 | not analysed (no automated download: the maker's own page installs it) |
| SLAP-5 | (no version listed) | CodingSlapfu | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| SLICE64-FM | (no version listed) | jeymadcat-ops | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| Sober Groove | (no version listed) | orion-musica | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| Spooky | (no version listed) | hvemnd | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| SPOOL-4 | (no version listed) | davidpryan | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| TamaMPE | (no version listed) | tamabotmusic | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| TERRACE-8 | (no version listed) | davidpryan | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| Tinsel | (no version listed) | joelio | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| Tonitor | 2026.11.10 | Nuno Zimas | The Firmware Hub | open | GPL-3.0 | not analysed (no automated download: the maker's own page installs it) |
| TRI-6 FM-1 | (no version listed) | fergroan-sketch | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| TRIBE | 0.3-beta | apiel | The Firmware Hub | open | GPL-3.0 | not analysed (no automated download: the maker's own page installs it) |
| TripDeck | (no version listed) | anonymousacademe | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| Tuna | 1.2-99d50fb | delirioux | The Firmware Hub | open | GPL-3.0 | not analysed (no automated download: the maker's own page installs it) |
| TUNNEL FM-1 | (no version listed) | fergroan-sketch | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| UNIBOX | (no version listed) | chinotto1 | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| UNIVERSYNTH | (no version listed) | futumixxx | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| URANUS 88 | (no version listed) | hagan66 | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| Vapor Loop | (no version listed) | Execode765 | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| Vector37 | (no version listed) | genkigenki | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| Vector37 | 0.3.2 | genkigenki | The Firmware Hub | open | GPL-3.0 | not analysed (no automated download: the maker's own page installs it) |
| VEGETAL | (no version listed) | capitanplaneta80-create | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| Velo | (no version listed) | charlesvestal | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| VirtuoX | (no version listed) | telespial | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| VoiceTest | (no version listed) | Plieuw | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| Vostok | (no version listed) | g0rst | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| White Rabbit | 0.9.8 | NoCompile Lab | fm1-editor.com | unknown | not stated | not analysed (no automated download: the maker's own page installs it) |
| Wild | (no version listed) | saintpid | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| winampFM Synth | 0.12 | Hericdk | The Firmware Hub | open | GPL-3.0 | not analysed (no automated download: the maker's own page installs it) |
| WitchBox | (no version listed) | davidpryan | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| WT-2 | (no version listed) | DedrichVonDorn | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| Wulzie | (no version listed) | woolydawg5 | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| Zombie FM-1 | (no version listed) | Joolo09 | fm1-editor.com | unknown | not stated | not analysed (listed without any release: watch list / mention only) |
| zp12 | 3.0 | zvenson | The Firmware Hub, fm1-editor.com | open | GPL-3.0 | not analysed (no automated download: the maker's own page installs it) |

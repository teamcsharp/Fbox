# Firmware sources: fm1-editor.com/firmware and m-vave.com/download

Discovery date: 2026-12-01 (UTC 13:11 onward). All requests were unauthenticated `curl` with `User-Agent: Mozilla/5.0 fm1box-research`, about one per second, about 150 requests in total. Nothing downloaded was executed. Machine-readable companion: `docs/discovery/firmware-sources-catalog.json`. Downloads: `vendor/firmware-sources/` (29 files, 55.96 MB, plus `_extracted` trees).

Anything not backed by a fetched byte is marked UNKNOWN.

## 1. Headline findings

1. **fm1-editor.com/firmware/ hosts no firmware.** It is one static 2.4 MB HTML page: a directory of 538 installable FM1 firmwares plus a 170-item "watch list", each linking out to the project (GitHub releases, GitHub Pages installers, vendor pages). An importer has to parse the HTML, then follow each project's own release channel.
2. **m-vave.com/download lists exactly one FM-1 firmware file**, at an unversioned URL that always serves the current build (V16 today). Older stock versions are not on that page. Two more official stock builds were recovered from other official M-VAVE packages: V15 (inside the `m-vave/fm1_open` Development Kit) and V14 (embedded in the `FM1.zip` updater executable).
3. **One container format covers everything**: `.fwsc` = JieLi AC791N UFW image with 20 interleaved identity bytes. M-VAVE publishes the writer (`sdk/Package.cs`, MIT) and reader (`sdk/WebUpdate.js`). All 20 images parsed here (3 stock, 2 Official Open, 15 community) validate with the same parser. The payload is XOR-obfuscated with a public constant (0x980F), not encrypted with a secret and not signed.
4. **Flashing is USB-MIDI SysEx**, device-driven (the FM-1 asks the host for 512-byte blocks). The complete protocol is in M-VAVE's own GPL-licensed `sdk/WebUpdate.js`. No WebUSB, no mass-storage drag-and-drop. USB VID/PID: UNKNOWN (not needed for MIDI).
5. **Access**: no login, CAPTCHA or blocking on either assigned site. One linked third-party site (baudgirl.com, the pinned "Baud Girl FM-1+VA" firmware) has a robots.txt that disallows Anthropic crawlers by name and sets `ai-train=no`; I stopped there and did not download its 12 firmware files (URLs and published SHA-256 are recorded).

## 2. Site: https://fm1-editor.com/firmware/

### 2.1 How it works

| Aspect | Verified fact |
| --- | --- |
| Hosting | Cloudflare (`server: cloudflare`, `cf-cache-status: HIT`), `etag: "f613988b4001e8941dd44535bf13a2db"`, `content-length: 2416877` |
| Technology | Static multi-page Vite build. `/` is a React SPA (the patch editor: `/assets/index-D-vzjEk_.js`, 478 KB). `/firmware/` is fully pre-rendered HTML plus seven small vanilla scripts (`/firmware-sort.js`, `/firmware-filter.js`, `/firmware-menus.js`, `/firmware-photos.js`, `/firmware-latest.js`, `/firmware-blurbs.js`, `/firmware-colourway.js`). No backend, no API, no JSON manifest. |
| Source | https://github.com/benny-sparra/fm1-dx7-patch-importer (GitHub API: licence MIT, homepage fm1-editor.com). The page source is at `https://raw.githubusercontent.com/benny-sparra/fm1-dx7-patch-importer/main/firmware/index.html` (HTTP 200, 2,419,627 bytes). |
| Data source for the listing | The HTML itself. One `<article class="firmware-entry">` per firmware. |
| robots.txt | `User-agent: *` / `Allow: /` |
| sitemap.xml | Returns the SPA `index.html` (no sitemap) |
| Terms / licence page | None found. |
| Security headers | CSP `default-src 'self'`; `Permissions-Policy: midi=(self), usb=(), serial=(), hid=(), bluetooth=()` - the site cannot use WebUSB/WebHID/WebSerial, so there is no flasher here. |
| Update cadence | "Latest" strip dated 2026-12-01; GitHub star counts refreshed 2026-12-01 (`data-stars-date`). Entry `data-updated` values range 2026-10-05 to 2026-12-01. |

### 2.2 Listing endpoint and parse rules

```
curl -A "Mozilla/5.0 fm1box-research" https://fm1-editor.com/firmware/
```

Per entry (`<article class="firmware-entry synthwave-panel" id="SLUG" data-categories="synths grooveboxes ..." data-updated="YYYY-MM-DD" data-stars="N" [data-pinned]>`):

| Field | Selector |
| --- | --- |
| id | `article[id]` |
| maker | `p.synthwave-kicker` |
| name | `a.firmware-title-link` |
| version / stage | `p.firmware-status` first plain `<span>`: `Latest X`, optionally prefixed `Beta · `, `Experimental · `, `Pre-release · ` etc.; 35 entries have no version (`No numbered releases`, `Build 125`, ...) |
| editor support tag | `span.firmware-tag` ("Works with this editor", 4 entries) |
| date | `span.firmware-updated time[datetime]` (also `data-updated`) |
| GitHub stars | `data-stars`; entries without it say "Not on GitHub" (11 entries) |
| description | all `p.firmware-blurb` |
| links | `a.firmware-link-main` and `a.firmware-menu-link`; the icon in `<use href="#icon-...">` gives the role: `icon-tag` Release (372), `icon-github` Source (527), `icon-download` Install (347), `icon-play` browser emulator (244), `icon-book` manual (159), `icon-sliders` editor (67), `icon-globe` website (61) |

Gotchas verified while writing the parser: closing tags are wrapped (`</a\n>`), so match `</a\s*>`; HTML comments contain example markup and must be stripped first; the watch list uses `li.firmware-watch-item`, not articles.

Counts on fetch date: 538 entries (Synths 213, Grooveboxes 179, Generative 97, Games & toys 47, Tools 34, Samplers 23, Chords 22; an entry can have several kinds), 3 pinned (Official Open, Stock firmware, Baud Girl FM-1+VA), 170 watch-list items ("cannot be installed on an FM1 yet").

Link hosts: 289 distinct hosts; github.com has 971 links, 222 hosts are `*.github.io` project pages (browser installers, editors, emulators), the rest are personal or vendor domains.

### 2.3 Rules and licensing

- No restriction on automated access (robots allows all; no terms page). The site only links out.
- Redistribution is per project. Of the 15 community projects sampled, 13 carry a GPL-3.0 `LICENSE` file and 2 MPL-2.0. The page's own blurbs flag projects with no stated licence, non-commercial terms, or samples that may not be shared.
- The page states the "FM-1 firmware patcher" output "may not be shared" (it patches the user's own copy of stock V15/V16).

### 2.4 How the page says firmware is installed

Tallied from the blurbs: "installs from its own browser page" (271 entries), "release package" (193), "FM-1 Firmware Hub" (40), `.fwsc` mentioned explicitly (21), M-VAVE's FM1 Workbench (6), M-UPGRADE (6). For stock: "Install it with M-VAVE's M-UPGRADE tool, which is also the way back from Felucca and SLOOP". Recovery: "If SLOOP, or a firmware built on it such as sloopDX or zp12, no longer starts, hold OCT− alone while switching the FM1 on: it starts in USB rescue".

fm1-editor.com itself is a patch editor/librarian, not a flasher. Its bundle uses Web MIDI only (`navigator.requestMIDIAccess`, `enable({sysex:!0})`), matches ports with `/\bfm-?1\b|smk/i`, and sends DX7-style SysEx:

```js
// https://fm1-editor.com/assets/index-D-vzjEk_.js
var En=/\bfm-?1\b|smk/i; ... function On(e,t,n){e.sendSysex(67,b(n,t)),bn.signal(`out`)}
// https://fm1-editor.com/assets/dx7-C9SZ1UIz.js
Uint8Array.from([240,67,...e,247])
```

### 2.5 Community release channel (sampled)

For 15 of the most-starred projects I resolved `https://github.com/<owner>/<repo>/releases/latest` (302 to the tag) and read `https://github.com/<owner>/<repo>/releases/expanded_assets/<tag>` (HTML fragment listing every asset with size, timestamp and `sha256:` digest). No API token is needed and this does not consume the 60/hour unauthenticated API quota, which was nearly exhausted during this run (13 of 60 remaining).

Observed convention: each release carries `<name>-<version>.fwsc` (595-723 KB), often `<name>-<version>-app.bin`, `SHA256SUMS`, sometimes `firmware.json`, `.rfm1`, `res.bin`, PDF manuals, and separate `-smk37*.fwsc` builds for the SMK-37 keyboards (not FM-1; an importer must filter these out by name). Every downloaded file matched GitHub's published SHA-256.

Two sampled repos (`juanjiant-bit/JIANT`, `czietz/fm1-firmware-patcher`) returned a redirect that was not a tag URL; their assets are UNKNOWN.

### 2.6 Third-party site not downloaded: baudgirl.com

"Baud Girl (FM-1+VA)" is pinned on the page and not on GitHub. `https://baudgirl.com/work/FM-1+VA/install` embeds `<script type="application/json" id="fi-releases">` with 12 versions (FM-1_083 to FM-1_102, 2026-09-26 to 2026-10-19; FM-1_094 flagged beta), each with a file path `/fm1/firmware/FM-1+VA-<n>.fwsc` and a SHA-256. The page's JSON-LD says licence GPL-3.0-or-later with an empty `codeRepository`.

Its robots.txt (read after those two page fetches) allows `User-agent: *` but lists `ClaudeBot`, `anthropic-ai` and `Claude-Web` under "Training crawlers" with `Disallow: /`, and sets `Content-Signal: search=yes,ai-train=no,use=reference`. Because this work is done by an Anthropic model, I stopped: three requests were made in total, no firmware was downloaded. The URLs and published hashes are in the catalog so a person, or the product acting for its user, can fetch them. Decision needed from you.

## 3. Site: https://www.m-vave.com/download

### 3.1 How it works

| Aspect | Verified fact |
| --- | --- |
| Hosting | `server: nginx`, static HTML (`last-modified: Mon, 30 Nov 2026 08:35:18 GMT`, 69,609 bytes). `/download` and `/download.html` are the same page. |
| Technology | Hand-rolled static site, no CMS markers. Data script header: `// Generated from downloads/catalog.json by downloads/build.py.` |
| Data source | `https://www.m-vave.com/_js/downloads-data.acdd298e1861bbcb.js` defines `const SOFTWARE_DOWNLOADS = [...]` (20 entries) and `const FIRMWARE_DOWNLOADS = [...]` (27 entries: 17 `pc-firmware`, 10 `mobile-firmware`). Both are valid JSON arrays. The same data is also rendered into the HTML as `div.download-item` cards (57 cards). The file name contains a content hash, so discover it from the `<script src="_js/downloads-data.*.js">` tag. |
| File storage | Alibaba Cloud OSS: `yms-file-store.oss-cn-hongkong.aliyuncs.com` (firmware, PC software, release notes), `manualf.oss-cn-hongkong.aliyuncs.com` (manuals), `resource.m-vave.com` (APKs); plus `https://community.m-vave.com/bbs/api/software?file=<NAME>` and MEGA / Baidu Pan / Google Drive mirrors. |
| Checksums | None on the page. OSS responses carry `ETag` (MD5), `Content-MD5` and `x-oss-hash-crc64ecma` headers, usable as a published checksum and as a change detector. |
| robots.txt / sitemap.xml | Both 404. |
| Terms | `/privacy`, `/about`, `/warranty` exist; none mentions automated access, redistribution or reverse engineering. No licence is stated for the downloads. |
| Tabs | NAM A2, Major Update, Documents, PC Software, Mobile APP, Other Software, PC Firmware, Mobile Firmware |

### 3.2 Listing endpoint

```
curl -A "Mozilla/5.0 fm1box-research" https://www.m-vave.com/download          # find the data script name
curl -A "Mozilla/5.0 fm1box-research" https://www.m-vave.com/_js/downloads-data.acdd298e1861bbcb.js
```

FM-1 record, verbatim:

```json
{"name":"FM-1","type":"pc-firmware","supports":["fm-1"],"version":"V16","date":"2026_10_21",
 "url":"https://yms-file-store.oss-cn-hongkong.aliyuncs.com/software/firmware/FM-1.fwsc",
 "releaseNote":"https://yms-file-store.oss-cn-hongkong.aliyuncs.com/software/releaseNote/firmware/FM-1.txt",
 "docs":[{"label":"MIDI CONTROL EN","url":".../software/releaseNote/firmware/FM-1%20MIDI%20EN.docx"},
         {"label":"MIDI CONTROL CN","url":".../software/releaseNote/firmware/FM-1%20MIDI%20CN.docx"}]}
```

Change detection without downloading:

```
curl -I -A "Mozilla/5.0 fm1box-research" https://yms-file-store.oss-cn-hongkong.aliyuncs.com/software/firmware/FM-1.fwsc
# Content-Length: 718196 / ETag: "A21368E070B534CDABFE69F43D5023FA" / Last-Modified: Wed, 21 Oct 2026 10:37:14 GMT
```

The ETag equals the MD5 of the downloaded file (verified).

### 3.3 FM-1 items on the page

57 download cards in total; 2 are FM-1 related (the FM-1 firmware card and M-UPGRADE). The other 55 cards are other products (not detailed). In the data script, 26 of 27 firmware entries and 17 of 20 software entries are for other products.

A third FM-1 item exists only in the data script, not in the rendered `/download` HTML: `fm1-major-update` / `fm1-major-update-mac` = "FM-1-NTFS (Windows)" / "(Mac)", type `fm-update`, version V14, date 2026_07_06, links MEGA, Baidu and `https://community.m-vave.com/bbs/api/software?file=FM1.zip` / `FM1.dmg`.

The FM-1 manual PDF is not on `/download`; it is referenced by the product-details script `_js/products/details/fm-1.8002215f6746a177.js` (`manualUrl`). Its `Last-Modified` is 2026-08-21, older than V16, although the V16 release note says the website manual was updated.

### 3.4 Install method stated by the site

PC Firmware tab: "The firmware here can be upgraded by using M-UPGRADE to upgrade the device firmware", and "If the upgrade reports 'Failed to enter upgrade mode!', keep the upgrade software open, unplug and re-plug the USB cable, then continue the upgrade." M-UPGRADE's support list in the data script includes `fm-1`.

## 4. Install / flash protocol (verified from official code)

Sources: `sdk/WebUpdate.js` in `FM1-Open-V14-Development-Kit.zip` (M-VAVE, GPL-3.0-only with linking exception), the Workbench HTML (`navigator.requestMIDIAccess({sysex:true})`), and vendor debug logs shipped inside `FM1.zip`.

- **Transport**: class-compliant USB-MIDI, SysEx. Header comment in the official updater: `Fixed device protocol: 00 59, 7-bit SysEx packing, USB MIDI only.` Vendor Windows tools use RtMidi/WinMM.
- **USB VID/PID**: UNKNOWN. Ports are matched by name: application mode `/fm.?1|^usb.?midi(?:\s+\d+)?$/i`; loader mode additionally `/felucca|sloop|clipper|ota|sinco|usb.?midi|composite/i`. Vendor logs show port names `FM-1 Midi`, `USB-Midi` and, in loader mode, `Sinco-Midi` with device name `ota-FM-1`. (`upgrade_core.exe` contains `USB\VID_3654&PID_703C`, `PID_4D55`, `PID_4D4C`, but beside "GT1" messages for a different HID/BOOT product path; not verified as FM-1.)
- **Frame**:

```js
function pack7(bytes) { const out=[]; let bits=0, value=0;
  for(const byte of bytes) { value|=byte<<bits; bits+=8; while(bits>=7) {out.push(value&127); value>>>=7; bits-=7;} }
  if(bits) out.push(value&127); return out; }
function frame(command,payload=[]) { check(payload.length<=520,...);
  let sum=0; for(const b of payload) sum=(sum+b)&255;
  return Uint8Array.from([240,...pack7([0,89,command,payload.length&255,payload.length>>8,0,...payload,(~sum)&255]),247]); }
```

| Command | Direction | Meaning |
| --- | --- | --- |
| `0x11` (17) | host to device, reply | Identity: 27-byte ASCII, e.g. `FM-1_015`, `FM-1_8000014`, `ota-FM-1_015` |
| `0x31` (49) | host to device, reply | Capability (Official Open only): 47 bytes `FMC1`, version 1, family 7, state, block size 512, flash size 1048576, 32-byte build hash, error |
| `0x32` (50) | host to device, ack `[0]` | Arm: `[1, family, imageLength LE32, 32-byte build id]` |
| raw `F0 22 24 35 7F F7` | host to device | Enter upgrade mode (sent at the start of each stage) |
| `0x30` (48) | device to host | Block request, 8 bytes: `[tag, address LE32, length LE24]`, length at most 512. Host replies with command `0x30` and `[tag, address, length, data]`. |
| `0x30` with address `0xE0000000` / `0xF0000000`, length 8 | device to host | Stage finished (verify / write). Host replies with ASCII `success\0`. |
| `0x21`, `0x22` (33, 34) | host to device | Stock V15 voice-bank restore in 512-byte blocks; ack is command 0 with `[0]` |
| `F0 7D 46 4D 02 cmd tokLo tokHi ...` | both | Official Open project / sample / voice file protocol |

- **Sequence**: identity, (Open: capability + arm), enter-upgrade, serve block requests until `0xE0000000` (stage 1, "verification"), device re-enumerates as loader `ota-<product>`, enter-upgrade again, serve until `0xF0000000` (stage 2, write), device reboots, identity is checked again. Request addresses are byte offsets into the de-slotted UFW image. The vendor log confirms this from the other side: `Request received - FlashType: 0, Address: 0x000a6f20, Length: 512`, and 0xa6f20 is where the loader member starts in the FM-1_014 image.
- **Chunking / flow control**: entirely device-driven, 512-byte blocks plus 32-byte header reads. Timeouts in the official updater: 10 s idle in stage 1, 180 s in the write stage, 40 s to reconnect.
- **Checksums**: 8-bit inverted sum per frame; CRC-16/XMODEM inside the package; the browser updater additionally pins SHA-256 of the package and of the loader.
- **Not found**: no drag-and-drop mass storage, no WebUSB. The newer M-UPGRADE core also contains a JieLi HID OTA path (`JieliHidOta`, RCSP authentication strings); whether it is used for the FM-1 is UNKNOWN. The FM-1 evidence is all USB-MIDI.

## 5. Package format: `.fwsc`

Evidence: `sdk/Package.cs` (writer, MIT, credits kagaimiq's jl-misctools), `sdk/WebUpdate.js inspectPackage()` (reader), and a parser I wrote from them that validates every CRC on 20 images.

First bytes of the stock V16 file as served:

```
00000000: 2ca8 6fc3 7fcb 76f8 f8c1 a767 cebf 5b97  ,.o...v....g..[.
00000010: 4e5d 0b41 e0cd 274e 9c19 1326 4c98 3060  N].A..'N...&L.0`
00000020: c0a1 4284 0831 4386 0c18 3060 e1c2 8447  ..B..1C...0`...G   <- 0x47 at offset 0x2F is identity slot 0 ('F'+1)
```

There is no plaintext magic. After removing the slot bytes and XOR-ing the first 64 bytes with the JieLi LFSR stream (key 0xFFFF) the header reads `d3 77 | f0 dc | 60 f5 0a 00 | 08 00 | 04 00 | 00 02 00 00 | "AC791N"`.

| Layer | Layout |
| --- | --- |
| Identity slots | 20 single bytes at file offsets `i*48+47` (i = 0..19). Value = `product[i] + i + 1`, or `0x7D` after the string ends. Removing them gives the UFW image (file size minus 20). This is what the vendor tool logs as "Parsed OTA file (20-slot) - Name: FM-1, Version: 8". |
| Cipher | `b ^= key & 0xFF; key = ((key << 1) ^ (0x1021 if key & 0x8000 else 0)) & 0xFFFF`. CRC is CRC-16/XMODEM. |
| UFW header (64 bytes, key 0xFFFF) | `[0:2]` CRC of bytes 2..63; `[2:4]` CRC of the still-ciphered file table; `[4:8]` total length; `[8:10]` file count; `[10:12]` 4; `[12:16]` 512; `[16:32]` `AC791N` |
| File table | `count` records of 80 bytes at offset 64, key 0xFFFF each: type, index, CRC, offset, size, stored size, encrypted length, name at `[64:80]` |
| Members | `flash.bin` (type 0, at 0x400), `ota.bin` (type 100, the update loader). Stock adds `info.log`, `USR` (factory voices, V14/V15), `isd_config.ini`, `script.ver`, `farg.cfg` (V16), `blimit.bin`, `tail.bin` (ends in ASCII `JLUFW`). Community images add `res.bin` / `res2.bin`. |
| Flash image | 32-byte boot header, then 32-byte records `uboot.boot` (at 0xA0), `isd_config.ini`, `app_dir_head` (0x4000), `key_mac` (0xFF000), key 0xFFFF. App area at 0x4000 with records `app_area_head`, `app.bin`, `cfg_tool.bin`, `VM`, `PRCT`, `BTIF`, `USR` (V16: also `DX7.bin`, `SEQ64`), ciphered in 32-byte blocks with key `0x980F ^ (offset >> 2)`. |
| Chip | JieLi AC791N, PI32v2 instruction set, 1 MiB flash, entry point 0x02000120 (0x02000140 in stock V16). Plaintext strings in the image: `AC791N_STORY`, `OSC_FREQ`, `SDRAM_*`, `UPDATE_JUMP`, `usb_hid_ota.bin`. |

Encrypted? No, only obfuscated: the constant 0x980F decrypts `app.bin` in every stock, Official Open and community image tested, and the decrypted bytes match the CRC stored in the record. There is no signature. Cross-check: Felucca publishes its application separately as felucca-1.8.4-app.bin (518,556 bytes); it is byte-identical to the first 518,556 bytes of the app.bin record decrypted from felucca-1.8.4.fwsc, and the rest of the record is 0xFF padding. Entropy of the raw file is 7.98 bits/byte only because of the XOR stream. A few small stock members (`isd_config.ini`, `script.ver`, `farg.cfg`, `blimit.bin`) use a different stored encoding that I did not resolve (UNKNOWN; the official updater does not need them either).

Differences between official versions:

| Build | File size | flash.bin | app.bin | Members | Notable layout |
| --- | --- | --- | --- | --- | --- |
| Stock FM-1_014 | 704,052 | 606,208 | 0x8ECFC (584,956) | 8 (with `USR` 73,226) | VM 0x94000+0x55000, USR at 0xEA000 |
| Stock FM-1_015 | 699,956 | 602,112 | 0x8DFBC (581,564) | 8 (with `USR` 73,226) | VM 0x93000+0x56000, USR at 0xEA000 |
| Stock FM-1_016 | 718,196 | 692,224 | 0x91FA8 (597,928) | 8 (`farg.cfg` new, no `USR`) | new `DX7.bin` (73,226) and `SEQ64` (0xDA000+0x12000) records, entry 0x02000140, larger uboot (0x3898) |
| Official Open V12 | 475,700 | 454,656 | 0x6A97C (436,604) | 2 | VM 0x6F000+0xC000 |
| Official Open V14 | 492,084 | 471,040 | 0x6EC68 (453,736) | 2 | VM 0x73000+0x8000 |

The update loader `ota.bin` (19,969 bytes, SHA-256 `ef1f2db8...4541`) is byte-identical in all five official images and in `sdk/tools/pack/ota.bin`. Community images carry their own smaller loaders (6.5-13.7 KB) and mostly keep stock V15's partition layout (`app.bin` record size 0x8DFBC).

Emulation outlook: Official Open ships a browser simulator built from C sources (`web/engine/*.c`, `web/synth/*.c`, `sdk/Simulator.js`, WASI SDK 27), and 244 community entries link a "Try it in a browser" page. For the closed stock firmware only PI32v2 machine code is available; no emulator for it was found on either site (UNKNOWN whether one exists).

Other formats met: `M-UPGRADE.zip` (zip; Flutter Windows app, `release-version.json` says 3.11.1617, plus `upgrade_core.exe`), `FM1.zip` (zip; Qt6 `M-UPGRADE-FM1.exe` with the firmware and `FM-1_4bank.bin` as Qt resources), `.docx`, `.pdf`, `FM-1.txt` (GB18030 text, CRLF).

Caution: `FM1.zip` also contains the vendor's own debug logs and an `AppConfig.ini` whose paths include a private messaging-account identifier. They are useful protocol evidence but should not be shown in the product or redistributed.

## 6. Official firmware version history

Every official FM-1 version found on either site or in the official packages they link to.

### 6.1 Stock firmware (closed source, M-VAVE)

| Version | Date | Evidence | File obtained | Size | SHA-256 |
| --- | --- | --- | --- | --- | --- |
| V16 (`FM-1_016`) | 2026-10-21 | m-vave.com/download card "Version V16 · 2026_10_21"; release note; fm1-editor "Latest V16" | `FM-1.fwsc` from OSS | 718,196 | `d017fb65e70aca97ee29d944470c3515a74581df5c0576bf70de917c7b2b61d5` |
| V15 (`FM-1_015`) | 2026-07-30 | release note heading `FM-1_2026_07 30 V15`; file in fm1_open kit; hash pinned in `sdk/manifest.json` and `sdk/WebUpdate.js` | `sdk/firmware/FM-1_015.fwsc` | 699,956 | `db1642b2b6fa5c2cccb11ffd13878068bb28601678d3644049f99dc40e7edb8a` |
| V14 (`FM-1_014`) | 2026-07-06 | downloads-data.js "FM-1-NTFS" V14 2026_07_06; identity slots of the embedded image | carved from `M-UPGRADE-FM1.exe` in `FM1.zip` | 704,052 | `a1adca99b1f9823ff2873292be74877a7a14ca0846fca3d25a23aba2750162d3` |
| V13 | 2026-07-03 | release note heading `FM-1_2026_07 03 V13` | none found | UNKNOWN | UNKNOWN |
| V10 | seen 2026-06-26 | vendor log only: device reported "FM-1, Version: 10" | none found | UNKNOWN | UNKNOWN |
| V09 | 2026-06-24 | release note heading `FM-1_2026_06 24 V09` | none found | UNKNOWN | UNKNOWN |
| V08 | seen 2026-06-26 | vendor log only: file `FM-1_008(1).fwsc` parsed as "Name: FM-1, Version: 8" | none found | UNKNOWN | UNKNOWN |

Release notes (from `FM-1.txt`, bilingual):
- **V16**: eight-part multitimbral, polyphony 12 to 20; 64-step patterns and an 8x8 arrangement; shared library of 128 FX groups; FX control moved from CC 0-23 to CC 70-93; Bank Export as DX7 `.syx`; CC7, CC11, USB Loopback, Panic, MIDI control of the 27 key LEDs; RGB colour editing; firmware version shown in GLOBE.
- **V15**: LED base brightness; per-bank tone reset; Glide; long-note recording, per-pattern voice, step count and chain mode in SEQ; tone template, rename and copy; FX and ENV ranges 0-10 to 0-100; note-on velocity 0 treated as note-off.
- **V13**: BPM sync for ARP and SEQ; sequencer transpose; global velocity; MIDI channel selection; Program Change 0-127; rates 1/1 and 1/2. "This version downloads software in major update to perform overall firmware software updates."
- **V09**: ENV switch; RATE change during SEQ recording; SEQ rest and note replacement.

### 6.2 Official Open (open source, M-VAVE, https://github.com/m-vave/fm1_open)

| Version | Date | Identity | Firmware image | Size | SHA-256 |
| --- | --- | --- | --- | --- | --- |
| V14 | 2026-10-19 | `FM-1_8000014` | embedded in `FM1-Open-V14-Workbench.html` | 492,084 | `7e7b6d260163cdf9d716f7fab44f19be600edeffcd390de74370b83c917fd0c6` |
| V13 | UNKNOWN | UNKNOWN | not published (README: "V13 can update to V14") | UNKNOWN | UNKNOWN |
| V12 | 2026-10-14 | `FM-1_8000012` | embedded in `FM1-Open-V12-Workbench.html` | 475,700 | `2dd4f2d2f020851f8797752371704a9a541aa747f4e20419d629de9aa2c66f43` |

Release assets (GitHub publishes SHA-256 digests and each release has a `SHA256SUMS-Vnn` file; all verified): `FM1-Open-Vnn-Development-Kit.zip` (source, binary SDK, packager, updater, simulator sources), `FM1-Open-Vnn-Workbench.html` (offline flasher/simulator with the Open image and stock V15 embedded as base64). Online workbench: https://open.m-vave.com/fm1-workbench (nginx, served V14 on the fetch date).

Licence: app sources GPL-3.0-only with an "FM1 SDK linking exception"; `sdk/lib/libfm1_engine.a` is a proprietary binary with a redistribution grant limited to M-VAVE FM1 devices; `uboot.boot`, `ota.bin`, `cfg_tool.bin`, `boot-config.bin` and the recovery image `FM-1_015.fwsc` are "distributed by M-VAVE under the Apache License, Version 2.0" (`THIRD_PARTY.md`).

Note the two unrelated "V14"s: stock V14 (July, `FM-1_014`) and Official Open V14 (October, `FM-1_8000014`).

## 7. FM-1 items on m-vave.com (complete)

| Item | Kind | Version | Date | File | Size | SHA-256 | Source | Local path |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| FM-1 (PC Firmware) | official-firmware | V16 | 2026-10-21 | https://yms-file-store.oss-cn-hongkong.aliyuncs.com/software/firmware/FM-1.fwsc | 718,196 | `d017fb65e70aca97ee29d944470c3515a74581df5c0576bf70de917c7b2b61d5` | closed | `vendor/firmware-sources/m-vave/fm-1-V16/FM-1.fwsc` |
| FM-1 (PC Firmware) | official-firmware | V15 | 2026-07-30 | https://github.com/m-vave/fm1_open/releases/download/V14/FM1-Open-V14-Development-Kit.zip#sdk/firmware/FM-1_015.fwsc | 699,956 | `db1642b2b6fa5c2cccb11ffd13878068bb28601678d3644049f99dc40e7edb8a` | closed | `vendor/firmware-sources/fm1-editor/official-open-V14/_extracted/sdk/firmware/FM-1_015.fwsc` |
| FM-1 (PC Firmware) | official-firmware | V14 | 2026-07-06 | https://community.m-vave.com/bbs/api/software?file=FM1.zip | 704,052 | `a1adca99b1f9823ff2873292be74877a7a14ca0846fca3d25a23aba2750162d3` | closed | `vendor/firmware-sources/m-vave/fm-1-ntfs-V14-windows/_extracted/_carved_from_exe/FM-1.fwsc` |
| FM-1 (PC Firmware) | official-firmware | V13 | 2026-07-03 | UNKNOWN | UNKNOWN | UNKNOWN | closed | - |
| FM-1 (PC Firmware) | official-firmware | V09 | 2026-06-24 | UNKNOWN | UNKNOWN | UNKNOWN | closed | - |
| M-UPGRADE | tool | 3.11.1617 (release-version.json, built 2026-11-16) | 2026-11-27 | https://yms-file-store.oss-cn-hongkong.aliyuncs.com/software/pc/M-UPGRADE.zip | 14,166,029 | `547397a7e6f99c7c1db3d97209c90631e8c093d39e409aa8f436ef582885430d` | closed | `vendor/firmware-sources/m-vave/m-upgrade-2026-11-27/M-UPGRADE.zip` |
| M-UPGRADE | tool | macOS build (version UNKNOWN) | 2026-11-12 | https://yms-file-store.oss-cn-hongkong.aliyuncs.com/software/pc/M-UPGRADE.dmg | 21,943,104 | UNKNOWN (not downloaded) | closed | - |
| FM-1-NTFS (M-UPGRADE-FM1, firmware + tone updater) | tool | V14 (Windows) | 2026-07-06 | https://community.m-vave.com/bbs/api/software?file=FM1.zip | 24,278,328 | `eedf0c915583af30592f52e163bcc812506a4dfc8a749f5543d05e4666ef1128` | closed | `vendor/firmware-sources/m-vave/fm-1-ntfs-V14-windows/FM1.zip` |
| FM-1-NTFS (M-UPGRADE-FM1, firmware + tone updater) | tool | V14 (Mac) | 2026-07-06 | https://community.m-vave.com/bbs/api/software?file=FM1.dmg | 59,786,679 | UNKNOWN (not downloaded) | closed | - |

Documentation:

| Title | URL | Local path |
| --- | --- | --- |
| Release Note (CN+EN, GB18030 text) | https://yms-file-store.oss-cn-hongkong.aliyuncs.com/software/releaseNote/firmware/FM-1.txt | `vendor/firmware-sources/m-vave/fm-1-V16/FM-1.txt` |
| MIDI CONTROL EN (docx) | https://yms-file-store.oss-cn-hongkong.aliyuncs.com/software/releaseNote/firmware/FM-1%20MIDI%20EN.docx | `vendor/firmware-sources/m-vave/fm-1-docs/FM-1 MIDI EN.docx` |
| MIDI CONTROL CN (docx) | https://yms-file-store.oss-cn-hongkong.aliyuncs.com/software/releaseNote/firmware/FM-1%20MIDI%20CN.docx | `vendor/firmware-sources/m-vave/fm-1-docs/FM-1 MIDI CN.docx` |
| FM-1 manual (PDF, 31 pages) - linked from the FM-1 product details script, NOT from /download | https://manualf.oss-cn-hongkong.aliyuncs.com/manual/MIDI-KEYBOARD/FM-1-manual.pdf | `vendor/firmware-sources/m-vave/fm-1-docs/FM-1-manual.pdf` |

Not downloaded (recorded by HEAD only): `M-UPGRADE.dmg` 21,943,104 bytes (macOS installer), `FM1.dmg` 59,786,679 bytes (macOS FM-1-NTFS package).

## 8. Downloaded files

29 files, 58,675,727 bytes (55.96 MB). All treated as untrusted; archives were listed first and extracted only into sibling `_extracted` directories; nothing was run.

| Local path | Size | SHA-256 | First 16 bytes | Type |
| --- | --- | --- | --- | --- |
| `vendor/firmware-sources/fm1-editor/amb-1-v1.3.3/amb-1.3.3.fwsc` | 616,816 | `e914a867ca9a817830cfb364d375ec5870a0edb68b542570840e8a327fe022c9` | `fece6fc5435775f8f2c1a767cebf5b97` | fwsc (JieLi AC791N UFW + 20 identity slots) |
| `vendor/firmware-sources/fm1-editor/choralroot-v0.46/choralroot-0.46-1core.fwsc` | 676,628 | `7404e0fcfb0b4f278ec1c7a7b73213ca66f0491b1fd7303a30eb717237aaee61` | `9a1911db1f6d76f8f3c1a767cebf5b97` | fwsc (JieLi AC791N UFW + 20 identity slots) |
| `vendor/firmware-sources/fm1-editor/clipper-v1.3.1/clipper-1.3.1.fwsc` | 610,105 | `b29d53498a7bc40eb6d8409270b15b53576a6d116c2839217ac6210bf96e752a` | `9cadfedb3a7175f8f2c1a767cebf5b97` | fwsc (JieLi AC791N UFW + 20 identity slots) |
| `vendor/firmware-sources/fm1-editor/felucca-v1.8.4/felucca-1.8.4-app.bin` | 518,556 | `4e2bbe9349f120aa1146d434003753f8ef762d3cdcedb106e4db04fa7d2bd413` | `0481800064e0001b64e000256000c3ff` | raw application binary (unciphered PI32v2 code, as published) |
| `vendor/firmware-sources/fm1-editor/felucca-v1.8.4/felucca-1.8.4.fwsc` | 610,286 | `fdc33af18a8af69a5c4a490afe94e116a5b486608ebb0a17ecb6e539ee3c4ebe` | `9d92030ac57175f8f2c1a767cebf5b97` | fwsc (JieLi AC791N UFW + 20 identity slots) |
| `vendor/firmware-sources/fm1-editor/fm1-dock-v1.0.1/fm1-dock-1.0.1-analog.fwsc` | 611,104 | `9281060c35305b0498f9044a7fd4cda5e340c2eab1d511411b43864c503a9397` | `262364ab136d75f8f2c1a767cebf5b97` | fwsc (JieLi AC791N UFW + 20 identity slots) |
| `vendor/firmware-sources/fm1-editor/fomni-v0.5.1/omni-0.5.1.fwsc` | 609,659 | `88c020ea48a77c771372e55f64ef104f1fe092f7bf6006207ab6bc0e2f9bc332` | `3dca698e787375f8f2c1a767cebf5b97` | fwsc (JieLi AC791N UFW + 20 identity slots) |
| `vendor/firmware-sources/fm1-editor/ghoulbox-ghoulbox-v2.4.1/ghoulbox-2.4.1.fwsc` | 610,086 | `306b95a341a49f90d17fb4b555d91c10fef8de04ef5d18a4ff8a7ab41c205886` | `baf6c0710d7175f8f2c1a767cebf5b97` | fwsc (JieLi AC791N UFW + 20 identity slots) |
| `vendor/firmware-sources/fm1-editor/grimm-v3.0/grimm.fwsc` | 612,555 | `0730994764986566214bc2053512f06a88b955c1fc46412d5f4a300a9f9a8112` | `c88621fba86675f8f2c1a767cebf5b97` | fwsc (JieLi AC791N UFW + 20 identity slots) |
| `vendor/firmware-sources/fm1-editor/hortator-drum-v1.0.1/hortator-1.0.1-bluetooth.fwsc` | 609,649 | `3d5fc15367945576cc590dac20269b108658fd592200b9e4c3626f9b7c8aab61` | `efe3917e427375f8f2c1a767cebf5b97` | fwsc (JieLi AC791N UFW + 20 identity slots) |
| `vendor/firmware-sources/fm1-editor/loom-8-v0.21/loom-0.21.fwsc` | 723,220 | `3546aaf6e35aa5c38dfc0777f46f8f6c28f6062c83488dfd8086cbded4b2c02b` | `c4cfae841f3777f8f3c1a767cebf5b97` | fwsc (JieLi AC791N UFW + 20 identity slots) |
| `vendor/firmware-sources/fm1-editor/melodee-v1.6.1/melodee-1.6.1.fwsc` | 668,948 | `8555dc54670a9e39b352e228cf5fb5ecc877fc2b702f19631f155dd85e58ba66` | `68de1f341f0b76f8f3c1a767cebf5b97` | fwsc (JieLi AC791N UFW + 20 identity slots) |
| `vendor/firmware-sources/fm1-editor/obervave-v3.5.5/obervave-3.5.5.fwsc` | 612,280 | `cd9c02f534bd1dbf7799f309f3744de21ab2f7c27a3ad93a290cefc464991f88` | `868dacd0bb6975f8f2c1a767cebf5b97` | fwsc (JieLi AC791N UFW + 20 identity slots) |
| `vendor/firmware-sources/fm1-editor/official-open-V12/FM1-Open-V12-Development-Kit.zip` | 1,675,629 | `1b17bf93c34b37b6fe895491620fcaefe5093cb2c653ff8f8bd83923a6f537f3` | `504b03041400000008009480505d9836` | zip |
| `vendor/firmware-sources/fm1-editor/official-open-V12/FM1-Open-V12-Workbench.html` | 2,435,522 | `218bcb01516d18920b8ce31719e8fa21c011093ba52fff12dc16b067f3678fa0` | `3c21646f63747970652068746d6c3e0a` | html |
| `vendor/firmware-sources/fm1-editor/official-open-V12/SHA256SUMS-V12` | 193 | `8cf4d96946306b194ff11ce9d52c2b8e64bc5a9c6bb6e7f8f3f30e1f36d559ee` | `31623137626639336333346233376236` | text |
| `vendor/firmware-sources/fm1-editor/official-open-V14/FM1-Open-V14-Development-Kit.zip` | 1,751,387 | `6324230590b8e332bc544128abd7b919a2efd5982db60ea9a11663d4ea820344` | `504b0304140000000800fd93535d9836` | zip |
| `vendor/firmware-sources/fm1-editor/official-open-V14/FM1-Open-V14-Workbench.html` | 2,543,243 | `4b3197fdb23d9922a122b72fd11cdf9100215cc9c812de381b0888662d59e6c8` | `3c21646f63747970652068746d6c3e0a` | html |
| `vendor/firmware-sources/fm1-editor/official-open-V14/SHA256SUMS-V14` | 193 | `53276e3a67112689e22ad451f60822602ace38992092d795f0a9bb5651e71c07` | `36333234323330353930623865333332` | text |
| `vendor/firmware-sources/fm1-editor/skiff-v2.7.2/skiff-2.7.2.fwsc` | 610,429 | `0702ba6708667e84fd7d28ce474c5315d18beb272490728f0d78f971241c6c6e` | `9d8e1e9e766e75f8f2c1a767cebf5b97` | fwsc (JieLi AC791N UFW + 20 identity slots) |
| `vendor/firmware-sources/fm1-editor/sloop-v2.8.5/sloop-2.8.5.fwsc` | 610,076 | `b0446effb840740a3aa5c386ce004e79334e4f833d48d82a9eb5edbfde92ae67` | `d6ae3639177175f8f2c1a767cebf5b97` | fwsc (JieLi AC791N UFW + 20 identity slots) |
| `vendor/firmware-sources/fm1-editor/x0x-v1.3.1/x0x-1.3.1.fwsc` | 609,682 | `bf42d520804739ce298ebbfdb13176731851b85f95c4c451ce646bc31f91d07b` | `9aac3a6c617375f8f2c1a767cebf5b97` | fwsc (JieLi AC791N UFW + 20 identity slots) |
| `vendor/firmware-sources/m-vave/fm-1-docs/FM-1 MIDI CN.docx` | 65,831 | `c4db8780c0cef3cf6d59d4ecbbfa8d4984fbda53cb7855a0e9bc026d16d3ef7d` | `504b03040a0000000000874ee2400000` | docx (zip/OOXML) |
| `vendor/firmware-sources/m-vave/fm-1-docs/FM-1 MIDI EN.docx` | 68,343 | `f7cb237e3c83b2ee416c07c3b55019a8eb6dcab118cb7b9df39070d894e8dd8a` | `504b03040a0000000000874ee2400000` | docx (zip/OOXML) |
| `vendor/firmware-sources/m-vave/fm-1-docs/FM-1-manual.pdf` | 1,033,110 | `9ca4e9d69138ed3d3c266184498acb670939b290975839b8505309f296c1f993` | `255044462d312e360d25e2e3cfd30d0a` | pdf |
| `vendor/firmware-sources/m-vave/fm-1-ntfs-V14-windows/FM1.zip` | 24,278,328 | `eedf0c915583af30592f52e163bcc812506a4dfc8a749f5543d05e4666ef1128` | `504b03041400000000006589e65c0000` | zip |
| `vendor/firmware-sources/m-vave/fm-1-V16/FM-1.fwsc` | 718,196 | `d017fb65e70aca97ee29d944470c3515a74581df5c0576bf70de917c7b2b61d5` | `2ca86fc37fcb76f8f8c1a767cebf5b97` | fwsc (JieLi AC791N UFW + 20 identity slots) |
| `vendor/firmware-sources/m-vave/fm-1-V16/FM-1.txt` | 19,644 | `79a5438073bc0d236c8ecbe3c2830778d2478d1577d31a082e8b4d9a0968e769` | `2d2d2d2d2d2d2d2d2d464d2d315f3230` | text (GB18030, CRLF) |
| `vendor/firmware-sources/m-vave/m-upgrade-2026-11-27/M-UPGRADE.zip` | 14,166,029 | `547397a7e6f99c7c1db3d97209c90631e8c093d39e409aa8f436ef582885430d` | `504b0304140000000800da8b705de5e8` | zip |

Derived files inside `_extracted` (not counted above): `m-vave/fm-1-ntfs-V14-windows/_extracted/_carved_from_exe/FM-1.fwsc` (stock V14) and `FM-1_4bank.bin` (16,384 bytes, four banks of 32 DX7 VMEM voices, SHA-256 `590cb9a7c3447af3fb6932e182ef61e70e618ee308dc7a519d291a687e869b58`); `fm1-editor/official-open-V14/_extracted/sdk/firmware/FM-1_015.fwsc` (stock V15); `fm1-editor/official-open-V1x/_extracted/_workbench_embedded/FM-1_80000xx.fwsc` (Official Open images); decrypted `app.bin`, `cfg_tool.bin` and `DX7.bin` for the three stock images.

## 9. Sampled community firmware (downloaded and parsed)

| Entry | Author | Release tag | File | Size | SHA-256 (matches GitHub digest) | Identity in file | UFW members | Licence |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| AMB-1 | Charles Vestal | v1.3.3 | https://github.com/charlesvestal/fm1-amb/releases/download/v1.3.3/amb-1.3.3.fwsc | 616,816 | `e914a867ca9a817830cfb364d375ec5870a0edb68b542570840e8a327fe022c9` | `FM-1_7010303` | flash.bin 602,112, ota.bin 13,660 | MPL-2.0 |
| ChoralRoot | Quixotic7 | v0.46 | https://github.com/Quixotic7/ChoralRootFM1/releases/download/v0.46/choralroot-0.46-1core.fwsc | 676,628 | `7404e0fcfb0b4f278ec1c7a7b73213ca66f0491b1fd7303a30eb717237aaee61` | `FM-1_920` | flash.bin 651,264, ota.bin 7,707, res2.bin 16,384 | GPL-3.0 |
| Clipper | isod89 | v1.3.1 | https://github.com/isod89/clipper-fm1/releases/download/v1.3.1/clipper-1.3.1.fwsc | 610,105 | `b29d53498a7bc40eb6d8409270b15b53576a6d116c2839217ac6210bf96e752a` | `FM-1_900` | flash.bin 602,112, ota.bin 6,949 | GPL-3.0 |
| Felucca | Hügelton Instruments | v1.8.4 | https://github.com/hugelton/Felucca/releases/download/v1.8.4/felucca-1.8.4-app.bin | 518,556 | `4e2bbe9349f120aa1146d434003753f8ef762d3cdcedb106e4db04fa7d2bd413` | - | - | GPL-3.0 |
| Felucca | Hügelton Instruments | v1.8.4 | https://github.com/hugelton/Felucca/releases/download/v1.8.4/felucca-1.8.4.fwsc | 610,286 | `fdc33af18a8af69a5c4a490afe94e116a5b486608ebb0a17ecb6e539ee3c4ebe` | `FM-1_918` | flash.bin 602,112, ota.bin 7,130 | GPL-3.0 |
| fm1-dock | joakimeriksson | v1.0.1 | https://github.com/joakimeriksson/fm1-dock/releases/download/v1.0.1/fm1-dock-1.0.1-analog.fwsc | 611,104 | `9281060c35305b0498f9044a7fd4cda5e340c2eab1d511411b43864c503a9397` | `FM-1_921` | flash.bin 602,112, ota.bin 7,948 | GPL-3.0 |
| FoMni | Charles Vestal | v0.5.1 | https://github.com/charlesvestal/fm1-fomni/releases/download/v0.5.1/omni-0.5.1.fwsc | 609,659 | `88c020ea48a77c771372e55f64ef104f1fe092f7bf6006207ab6bc0e2f9bc332` | `FM-1_8000501` | flash.bin 602,112, ota.bin 6,503 | GPL-3.0 |
| GHOULBOX | Jason Persinger | ghoulbox-v2.4.1 | https://github.com/jasonpersinger/ghoulbox-fm1-dungeon-synth/releases/download/ghoulbox-v2.4.1/ghoulbox-2.4.1.fwsc | 610,086 | `306b95a341a49f90d17fb4b555d91c10fef8de04ef5d18a4ff8a7ab41c205886` | `FM-1_900` | flash.bin 602,112, ota.bin 6,930 | GPL-3.0 |
| GR!MM | GRiMMBIENT | v3.0 | https://github.com/GRiMMBIENT/grimm/releases/download/v3.0/grimm.fwsc | 612,555 | `0730994764986566214bc2053512f06a88b955c1fc46412d5f4a300a9f9a8112` | `FM-1_966` | flash.bin 602,112, ota.bin 9,399 | GPL-3.0 |
| Hortator | DEADACTIVE | drum-v1.0.1 | https://github.com/DeadActive/hortator/releases/download/drum-v1.0.1/hortator-1.0.1-bluetooth.fwsc | 609,649 | `3d5fc15367945576cc590dac20269b108658fd592200b9e4c3626f9b7c8aab61` | `FM-1_900` | flash.bin 602,112, ota.bin 6,493 | GPL-3.0 |
| LOOM-8 | charlesvestal | v0.21 | https://github.com/charlesvestal/fm1-loom/releases/download/v0.21/loom-0.21.fwsc | 723,220 | `3546aaf6e35aa5c38dfc0777f46f8f6c28f6062c83488dfd8086cbded4b2c02b` | `FM-1_10002100` | flash.bin 618,496, ota.bin 13,411, res.bin 90,112 | MPL-2.0 |
| Melodee | keremimo | v1.6.1 | https://github.com/keremimo/melodee/releases/download/v1.6.1/melodee-1.6.1.fwsc | 668,948 | `8555dc54670a9e39b352e228cf5fb5ecc877fc2b702f19631f155dd85e58ba66` | `FM-1_91061` | flash.bin 602,112, ota.bin 8,244, res.bin 57,344 | GPL-3.0 |
| OberVave | zvenson | v3.5.5 | https://github.com/zvenson/obervave/releases/download/v3.5.5/obervave-3.5.5.fwsc | 612,280 | `cd9c02f534bd1dbf7799f309f3744de21ab2f7c27a3ad93a290cefc464991f88` | `FM-1_9535` | flash.bin 602,112, ota.bin 9,124 | GPL-3.0 |
| Skiff | illuminus5 | v2.7.2 | https://github.com/illuminus5/skiff/releases/download/v2.7.2/skiff-2.7.2.fwsc | 610,429 | `0702ba6708667e84fd7d28ce474c5315d18beb272490728f0d78f971241c6c6e` | `FM-1_727` | flash.bin 602,112, ota.bin 7,273 | GPL-3.0 |
| SLOOP | isod89 | v2.8.5 | https://github.com/isod89/sloop-fm1/releases/download/v2.8.5/sloop-2.8.5.fwsc | 610,076 | `b0446effb840740a3aa5c386ce004e79334e4f833d48d82a9eb5edbfde92ae67` | `FM-1_900` | flash.bin 602,112, ota.bin 6,920 | GPL-3.0 |
| X0X | Charles Vestal | v1.3.1 | https://github.com/charlesvestal/fm1-x0x/releases/download/v1.3.1/x0x-1.3.1.fwsc | 609,682 | `bf42d520804739ce298ebbfdb13176731851b85f95c4c451ce646bc31f91d07b` | `FM-1_9010301` | flash.bin 602,112, ota.bin 6,526 | GPL-3.0 |

Baud Girl FM-1+VA (listed, not downloaded; see section 2.6):

| Version | Date | URL | Published SHA-256 | Beta |
| --- | --- | --- | --- | --- |
| FM-1_102 | 2026-10-19 | https://baudgirl.com/fm1/firmware/FM-1+VA-102.fwsc | `7b169a69b30570581d0ebc7b44851e3e08898d2956ade155363bcf18fac5c348` | no |
| FM-1_101 | 2026-10-12 | https://baudgirl.com/fm1/firmware/FM-1+VA-101.fwsc | `b43d6fcdf5618b83e3294b84d0b177f490956b903024452d021cd7667a61f9b4` | no |
| FM-1_097 | 2026-10-09 | https://baudgirl.com/fm1/firmware/FM-1+VA-97.fwsc | `08ed843fe0057f290905f0c456edb0647ab063c34057ed9c30c0b921e03626e2` | no |
| FM-1_096 | 2026-10-06 | https://baudgirl.com/fm1/firmware/FM-1+VA-96.fwsc | `c6b4a3813ec5d5a7d58f5883df57c3a20b04ca66007fbe1618e1b85784b9e109` | no |
| FM-1_094 | 2026-09-30 | https://baudgirl.com/fm1/firmware/FM-1+VA-94.fwsc | `187e587cea1590ac2e62ad954e7e1522615aaf1572d9f6144788cc34a0704515` | yes |
| FM-1_093 | 2026-09-30 | https://baudgirl.com/fm1/firmware/FM-1+VA-93.fwsc | `ac69c2cd070a5fa606fb4170f190fee0aa593f73e8fdc58b638ac89269e39b48` | no |
| FM-1_092 | 2026-09-29 | https://baudgirl.com/fm1/firmware/FM-1+VA-92.fwsc | `ed8415f32f5e2ff5558a24cee45eafd8d0a5b1982af14d4cb88ba019b876eb80` | no |
| FM-1_089 | 2026-09-27 | https://baudgirl.com/fm1/firmware/FM-1+VA-89.fwsc | `22970024894434cb4bc7ab3a69e8fb1c2ebdc4bba072944a13326bd1a3cbe367` | no |
| FM-1_086 | 2026-09-26 | https://baudgirl.com/fm1/firmware/FM-1+VA-86.fwsc | `39e1ff50600e209ed102119c3ec4f5d0f9358bbe5014fe37359ec5441297c70d` | no |
| FM-1_085 | 2026-09-26 | https://baudgirl.com/fm1/firmware/FM-1+VA-85.fwsc | `c82a055a01abdc4c04adb553c960ac3ce1fca9cf0da71f29e45e0ff52d4ad43d` | no |
| FM-1_084 | 2026-09-26 | https://baudgirl.com/fm1/firmware/FM-1+VA-84.fwsc | `134fe7592945aa7f8c81a5b42f0b57106853c1e7113c88df64cc5eed3b017856` | no |
| FM-1_083 | 2026-09-26 | https://baudgirl.com/fm1/firmware/FM-1+VA-83.fwsc | `b6587ed274757107617fab8bff0621398a477697f6e220700ef4c3db11ba94d7` | no |

## 10. Complete table of every entry on fm1-editor.com/firmware/

538 entries. Version, date, stage and links are exactly as listed on the page. Size and SHA-256 are filled only where a file was downloaded; for all other rows they are UNKNOWN until the importer resolves that project's release assets (method in section 2.5). "Source" is `open` when the page gives a GitHub source link (licence not verified unless sampled), `closed` or `unknown` otherwise.

| # | Name | Author | Kind | Version | Stage | Updated | Source | Source / project URL | Release or install URL | Size | SHA-256 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Official Open | M-VAVE | official-firmware | V14 (+1 older) | - | 2026-10-19 | open | https://github.com/m-vave/fm1_open | https://open.m-vave.com/fm1-workbench | 492,084 | `7e7b6d260163cdf9d716f7fab44f19be600edeffcd390de74370b83c917fd0c6` |
| 2 | Stock firmware | M-VAVE | official-firmware | V16 | - | 2026-10-21 | closed | https://www.m-vave.com/download | https://www.m-vave.com/download | 718,196 | `d017fb65e70aca97ee29d944470c3515a74581df5c0576bf70de917c7b2b61d5` |
| 3 | Baud Girl (FM-1+VA) | Baud Girl | community-firmware | FM-1_102 (+11 older) | - | 2026-10-19 | unknown | https://baudgirl.com/work/FM-1+VA | https://baudgirl.com/work/FM-1+VA | UNKNOWN | UNKNOWN |
| 4 | 386DX | seajaysec | community-firmware | 2.0 | - | 2026-11-04 | open | https://github.com/seajaysec/386-DX-FM1-KaraokeBot | https://github.com/seajaysec/386-DX-FM1-KaraokeBot/releases/latest | UNKNOWN | UNKNOWN |
| 5 | A22 | abektes | community-firmware | 0.7.2 | - | 2026-11-27 | open | https://github.com/abektes/a22 | https://github.com/abektes/a22/releases/latest | UNKNOWN | UNKNOWN |
| 6 | ABYSS | Tentacletunes | community-firmware | 1.1.1 | - | 2026-11-30 | open | https://github.com/Tentacletunes/abyss | https://github.com/Tentacletunes/abyss/releases/tag/v1.0.1 | UNKNOWN | UNKNOWN |
| 7 | Adrift | romainguy | community-firmware | 0.4.0 | - | 2026-11-15 | open | https://github.com/romainguy/adrift | https://github.com/romainguy/adrift/releases/tag/v0.3.0 | UNKNOWN | UNKNOWN |
| 8 | AFFINE | InigoHernandez | community-firmware | 0.3 | Beta | 2026-11-17 | open | https://github.com/InigoHernandez/affine | https://github.com/InigoHernandez/affine/releases/tag/v0.3 | UNKNOWN | UNKNOWN |
| 9 | After Images | TheGrizard | community-firmware | 3.10 | - | 2026-11-28 | open | https://github.com/TheGrizard/After-Images | https://github.com/TheGrizard/After-Images/releases/tag/v3.10 | UNKNOWN | UNKNOWN |
| 10 | Agent Deck | kevinelliott | community-firmware | 0.7 | - | 2026-11-14 | open | https://github.com/kevinelliott/fm-1-agent-deck | https://github.com/kevinelliott/fm-1-agent-deck/releases/tag/v0.7 | UNKNOWN | UNKNOWN |
| 11 | AISLING | stephencummins | community-firmware | 1.7 | - | 2026-11-30 | open | https://github.com/stephencummins/fm1-aisling | https://stephencummins.github.io/fm1-aisling/install/ | UNKNOWN | UNKNOWN |
| 12 | Album | joshbartlettband-web | community-firmware | 0.1.76 | - | 2026-11-17 | open | https://github.com/joshbartlettband-web/album-fm1 | https://joshbartlettband-web.github.io/album-fm1/install/ | UNKNOWN | UNKNOWN |
| 13 | ALTER | Forban5929 | community-firmware | 1.1 | - | 2026-11-24 | open | https://github.com/Forban5929/Alter-FM1 | https://github.com/Forban5929/Alter-FM1/releases/tag/v1.1 | UNKNOWN | UNKNOWN |
| 14 | AMARU OS | MarcoCasanova00 | community-firmware | 0.4 | - | 2026-11-18 | open | https://github.com/MarcoCasanova00/amaru-os | https://marcocasanova00.github.io/amaru-os/install.html | UNKNOWN | UNKNOWN |
| 15 | AMB-1 | Charles Vestal | community-firmware | v1.3.3 | - | 2026-11-29 | open | https://github.com/charlesvestal/fm1-amb | https://github.com/charlesvestal/fm1-amb/releases/tag/v1.3.3 | 616,816 | `e914a867ca9a817830cfb364d375ec5870a0edb68b542570840e8a327fe022c9` |
| 16 | AMB-1 Evolved | kidbee85-beep | community-firmware | E1 | - | 2026-10-16 | open | https://github.com/kidbee85-beep/AMB-1-Evolved | https://github.com/kidbee85-beep/AMB-1-Evolved/releases/tag/E1 | UNKNOWN | UNKNOWN |
| 17 | AmbWave | mentalcells | community-firmware | 0.1.0 | - | 2026-10-17 | open | https://github.com/mentalcells/ambwave | https://mentalcells.github.io/ambwave/install/ | UNKNOWN | UNKNOWN |
| 18 | Amenity | ejtb76 | community-firmware | 2.1.1 | - | 2026-11-15 | open | https://github.com/ejtb76/amenity | https://github.com/ejtb76/amenity/releases/tag/v2.1.0 | UNKNOWN | UNKNOWN |
| 19 | ANDROMEDA | drophlex | community-firmware | 1.8.2-an2-r5 | - | 2026-11-17 | open | https://github.com/drophlex/ANDROMEDAFM1 | https://github.com/drophlex/ANDROMEDAFM1/releases/tag/v1.8.2-an2-r5 | UNKNOWN | UNKNOWN |
| 20 | April OS | beashoko | community-firmware | 1.1 | Beta | 2026-10-10 | open | https://github.com/beashoko/april-os | https://beashoko.github.io/april-os/ | UNKNOWN | UNKNOWN |
| 21 | AQUORA | CodingSlapfu | community-firmware | 0.7.14 | - | 2026-11-17 | open | https://github.com/CodingSlapfu/AQUORA | https://github.com/CodingSlapfu/AQUORA/releases/tag/v0.7.7 | UNKNOWN | UNKNOWN |
| 22 | Araminta | Wulgaren | community-firmware | 4.9 | - | 2026-11-26 | open | https://github.com/Wulgaren/Araminta | https://wulgaren.github.io/Araminta/ | UNKNOWN | UNKNOWN |
| 23 | Arctic Scream | PolarPatch | community-firmware | 2.2.0 | - | 2026-11-30 | open | https://github.com/PolarPatch/Arctic-scream-FM-1 | https://github.com/PolarPatch/Arctic-scream-FM-1/releases/tag/v2.2.0 | UNKNOWN | UNKNOWN |
| 24 | Arcturus S6 | zeptosecond-dsp | community-firmware | 1.7 | - | 2026-11-01 | open | https://github.com/zeptosecond-dsp/Arcturus-S6 | https://github.com/zeptosecond-dsp/Arcturus-S6/releases/tag/v1.7 | UNKNOWN | UNKNOWN |
| 25 | Argo | echoe | community-firmware | 1.8.6 | - | 2026-11-27 | open | https://github.com/echoe/argo_fm1 | https://github.com/echoe/argo_fm1/releases/tag/v1.8.6 | UNKNOWN | UNKNOWN |
| 26 | Arp Attack | TechRabble | community-firmware | 1.0.0 | - | 2026-11-30 | open | https://github.com/TechRabble/ArpAttack | https://github.com/TechRabble/ArpAttack/releases/tag/v1.0.0 | UNKNOWN | UNKNOWN |
| 27 | ARP WAV 09 | wav0902 | community-firmware | 1.0.8 | - | 2026-11-29 | open | https://github.com/wav0902/wav-fm1 | https://github.com/wav0902/wav-fm1/releases/tag/v1.0.8 | UNKNOWN | UNKNOWN |
| 28 | ARPHONY | ttreu | community-firmware | 0.4.0-beta | Beta | 2026-11-04 | open | https://github.com/ttreu/fm1-arphony | https://github.com/ttreu/fm1-arphony/releases/tag/v0.4.0-beta | UNKNOWN | UNKNOWN |
| 29 | ARTIHIVE | KHAVld | community-firmware | 2.0.7 | - | 2026-11-29 | open | https://github.com/KHAVld/ARTIHIVE | https://github.com/KHAVld/ARTIHIVE/releases/tag/artihive-2.0.7 | UNKNOWN | UNKNOWN |
| 30 | ASTRA | MichaelAPerry | community-firmware | 0.1 | - | 2026-11-13 | open | https://github.com/MichaelAPerry/ASTRA-FM-1 | https://github.com/MichaelAPerry/ASTRA-FM-1/releases/tag/v0.1 | UNKNOWN | UNKNOWN |
| 31 | ATEK303 | animatek | community-firmware | 1.5 | - | 2026-11-30 | open | https://github.com/animatek/FM1-Animatek | https://github.com/animatek/FM1-Animatek/releases/tag/atek303-v1.4 | UNKNOWN | UNKNOWN |
| 32 | Atl-Atl | jasonbot | community-firmware | 0.8 | Beta | 2026-11-15 | open | https://github.com/jasonbot/atl-atl | https://github.com/jasonbot/atl-atl/releases/tag/v0.8 | UNKNOWN | UNKNOWN |
| 33 | AURA-1 | ahaku | community-firmware | 0.0.3 | - | 2026-11-26 | open | https://github.com/ahaku/AURA-1 | https://github.com/ahaku/AURA-1/releases/tag/v0.0.3 | UNKNOWN | UNKNOWN |
| 34 | AURORA | andrewdamelio | community-firmware | 1.4 | - | 2026-11-26 | open | https://github.com/andrewdamelio/aurora-fm1 | https://github.com/andrewdamelio/aurora-fm1/releases/tag/v1.4 | UNKNOWN | UNKNOWN |
| 35 | AutoJam FM-1 | nasonliu | community-firmware | 1.5.0 | - | 2026-11-29 | open | https://github.com/nasonliu/AutoJam-FM1 | https://github.com/nasonliu/AutoJam-FM1/releases/tag/v1.5.0 | UNKNOWN | UNKNOWN |
| 36 | B1 Drawbar Organ | SikkenWorks | community-firmware | 5.9 | Beta | 2026-11-26 | open | https://github.com/SikkenWorks/B1-Drawbar-Organ | https://github.com/SikkenWorks/B1-Drawbar-Organ/releases/tag/V5.9 | UNKNOWN | UNKNOWN |
| 37 | B3 ORGAN | R-Jeb | community-firmware | 0.7.3 | - | 2026-11-30 | open | https://github.com/R-Jeb/setBfree-fm1 | https://github.com/R-Jeb/setBfree-fm1/releases/tag/v0.7.2 | UNKNOWN | UNKNOWN |
| 38 | BA-55 | swtdr34mz-afk | community-firmware | 0.3.0 | - | 2026-11-26 | open | https://github.com/swtdr34mz-afk/BA-55 | https://github.com/swtdr34mz-afk/BA-55/releases/tag/v0.3.0 | UNKNOWN | UNKNOWN |
| 39 | BAILE | arrastao | community-firmware | 0.8 | - | 2026-11-16 | open | https://github.com/arrastao/baile-fm1 | https://github.com/arrastao/baile-fm1/releases/tag/v0.7.0 | UNKNOWN | UNKNOWN |
| 40 | BAILE | saulofilho | community-firmware | 0.3 | - | 2026-11-22 | open | https://github.com/saulofilho/baile-fm1 | https://github.com/saulofilho/baile-fm1/releases/tag/v0.3 | UNKNOWN | UNKNOWN |
| 41 | Bark EP | Aaron Reichow | community-firmware | 20261129.1 | - | 2026-11-30 | open | https://github.com/areichow/bark-ep | https://github.com/areichow/bark-ep/releases/tag/v20261129.1 | UNKNOWN | UNKNOWN |
| 42 | Bass Something 2 | imijes | community-firmware | 0.9.5 | - | 2026-11-30 | open | https://github.com/imijes/bass-something-2 | https://github.com/imijes/bass-something-2/releases/tag/v0.9.4 | UNKNOWN | UNKNOWN |
| 43 | BBL JAM BOX | UnkleBlairy | community-firmware | 1.0.1 | Beta | 2026-11-28 | open | https://github.com/UnkleBlairy/BBL-JAM-BOX | https://unkleblairy.github.io/BBL-JAM-BOX/ | UNKNOWN | UNKNOWN |
| 44 | BEETLE | SikkenWorks | community-firmware | 1.90.0 | - | 2026-11-26 | open | https://github.com/SikkenWorks/BEETLE | https://github.com/SikkenWorks/BEETLE/releases/tag/V1.90.0 | UNKNOWN | UNKNOWN |
| 45 | BEETLE BLUE | SikkenWorks | community-firmware | 1.4.0 | - | 2026-11-26 | open | https://github.com/SikkenWorks/BEETLE-BLUE | https://github.com/SikkenWorks/BEETLE-BLUE/releases/tag/V1.4.0 | UNKNOWN | UNKNOWN |
| 46 | Beiwagen | DPangerl | community-firmware | 0.2 | Beta | 2026-11-16 | open | https://github.com/DPangerl/beiwagen | https://github.com/DPangerl/beiwagen/releases/tag/v0.2 | UNKNOWN | UNKNOWN |
| 47 | Berlinan | jiripisa | community-firmware | 0.5.1 | - | 2026-10-27 | open | https://github.com/jiripisa/fm1-berlinan | https://jiripisa.github.io/fm1-berlinan/install/ | UNKNOWN | UNKNOWN |
| 48 | Big Beat Studio BB1 | TexasRADIO | community-firmware | 2.3.1 | - | 2026-11-17 | open | https://github.com/TexasRADIO/bb1-firmware | https://thebigbeat.app/fm1/install/ | UNKNOWN | UNKNOWN |
| 49 | Big Beat Studio BB-BOB | Big Beat Studio | community-firmware | 50-song edition | - | 2026-11-05 | unknown | https://thebigbeat.app/bb-bob/about/ | https://thebigbeat.app/bb-bob/about/ | UNKNOWN | UNKNOWN |
| 50 | Bigorna | nzimas | community-firmware | Build 125 | - | 2026-11-26 | open | https://github.com/nzimas/bigorna | https://nzimas.github.io/bigorna/install.html | UNKNOWN | UNKNOWN |
| 51 | Bloomy | gfcalvi | community-firmware | 1.3.5 | - | 2026-11-21 | open | https://github.com/gfcalvi/bloomy-fm1 | https://gfcalvi.github.io/bloomy-fm1/ | UNKNOWN | UNKNOWN |
| 52 | Blue Vocoder | rev3rend | community-firmware | 1.0 | - | 2026-11-28 | open | https://github.com/rev3rend/bluevocoder | https://github.com/rev3rend/bluevocoder/releases/tag/v1.0 | UNKNOWN | UNKNOWN |
| 53 | Blues Box | provostprovost | community-firmware | 2.3.1 | - | 2026-11-27 | open | https://github.com/provostprovost/blues | https://github.com/provostprovost/blues/releases/tag/v2.3.1 | UNKNOWN | UNKNOWN |
| 54 | Boardwalk | charlesvestal | community-firmware | 0.9.3 | - | 2026-11-29 | open | https://github.com/charlesvestal/fm1-boardwalk | https://github.com/charlesvestal/fm1-boardwalk/releases/tag/v0.9.3 | UNKNOWN | UNKNOWN |
| 55 | bocjuhn | IanP06 | community-firmware | 1.0.0-rc10 | Release candidate | 2026-11-11 | open | https://github.com/IanP06/bocjuhn | https://github.com/IanP06/bocjuhn/releases/tag/v1.0.0-rc10 | UNKNOWN | UNKNOWN |
| 56 | BONBLOOP | henribon | community-firmware | 1.0.1 | - | 2026-11-25 | open | https://github.com/henribon/bonbloop | https://bonbap.com.br/bonbloop/ | UNKNOWN | UNKNOWN |
| 57 | Bongo Cat’s Tiny Studio | ImpossibleKnot | community-firmware | 0.4.0-rc1 | Release candidate | 2026-10-23 | open | https://github.com/ImpossibleKnot/bongo-cat-studio | https://github.com/ImpossibleKnot/bongo-cat-studio/releases/tag/v0.4.0-rc1 | UNKNOWN | UNKNOWN |
| 58 | BoopBox | Josh-McFarlin | community-firmware | 1.9.10 | - | 2026-11-23 | open | https://github.com/Josh-McFarlin/boopbox | https://boopbox.replit.app/installer/ | UNKNOWN | UNKNOWN |
| 59 | BOP-1 | devrvega | community-firmware | 1.0.0 | - | 2026-11-22 | open | https://github.com/devrvega/BOP-1 | https://devrvega.github.io/BOP-1/install/ | UNKNOWN | UNKNOWN |
| 60 | BOURDON | kevinsint | community-firmware | 0.38 | Early work | 2026-11-27 | open | https://github.com/kevinsint/bourdon | https://github.com/kevinsint/bourdon/releases/tag/v0.38 | UNKNOWN | UNKNOWN |
| 61 | Braindancer | NorfolkHacker | community-firmware | No numbered releases | - | 2026-11-01 | open | https://github.com/NorfolkHacker/braindancer | https://norfolkhacker.github.io/braindancer/webapp/installer/ | UNKNOWN | UNKNOWN |
| 62 | Breakage | tnn1t1s | community-firmware | 0.9.0 | Beta | 2026-11-29 | open | https://github.com/tnn1t1s/breakage | https://github.com/tnn1t1s/breakage/releases/tag/v0.9.0 | UNKNOWN | UNKNOWN |
| 63 | BRUSSELS | fadyOne | community-firmware | 0.9.2 | - | 2026-11-24 | open | https://github.com/fadyOne/brussels-fm1 | https://github.com/fadyOne/brussels-fm1/releases/tag/v0.9.2 | UNKNOWN | UNKNOWN |
| 64 | BRUTAL FM | hiroikezawa | community-firmware | 0.1.5 | Experimental | 2026-10-22 | open | https://github.com/hiroikezawa/brutal-fm | https://github.com/hiroikezawa/brutal-fm/releases/tag/v0.1.5 | UNKNOWN | UNKNOWN |
| 65 | Bubba Machine | Erbubar23 | community-firmware | 0.10.0 | Beta | 2026-10-25 | open | https://github.com/Erbubar23/bubba-machine | https://erbubar23.github.io/bubba-machine/en/docs/install.html | UNKNOWN | UNKNOWN |
| 66 | Bunker Evolved | kidbee85-beep | community-firmware | 1.0.0 | - | 2026-10-17 | open | https://github.com/kidbee85-beep/bunker-evolved | https://github.com/kidbee85-beep/bunker-evolved/releases/tag/v1.0.0 | UNKNOWN | UNKNOWN |
| 67 | Burger Studio FM-1 | perawoga2-coder | community-firmware | 1.8.2-bs19 | Beta | 2026-11-21 | open | https://github.com/perawoga2-coder/Fm1sampa | https://github.com/perawoga2-coder/Fm1sampa/releases/tag/v1.8.2-bs19 | UNKNOWN | UNKNOWN |
| 68 | Bytemania | llozd | community-firmware | 1.3.3 | - | 2026-11-23 | open | https://github.com/llozd/bytemania | https://github.com/llozd/bytemania/releases/tag/v1.3.3 | UNKNOWN | UNKNOWN |
| 69 | Caravel | bonszaimusic | community-firmware | 1.2.2 | - | 2026-11-28 | open | https://github.com/bonszaimusic/caravel | https://github.com/bonszaimusic/caravel/releases/tag/v1.2.2 | UNKNOWN | UNKNOWN |
| 70 | Cardbox | alex32125 | community-firmware | 0.4 | Beta | 2026-11-29 | open | https://github.com/alex32125/cardbox | https://github.com/alex32125/cardbox/releases/tag/v0.4 | UNKNOWN | UNKNOWN |
| 71 | Carnac OS | OwenKirby | community-firmware | 0.9.6 | Beta | 2026-10-29 | open | https://github.com/OwenKirby/carnac-os | https://github.com/OwenKirby/carnac-os/releases/tag/v0.9.4 | UNKNOWN | UNKNOWN |
| 72 | Castletunia | provostprovost | community-firmware | 1.4.1 | - | 2026-11-21 | open | https://github.com/provostprovost/castletunia | https://github.com/provostprovost/castletunia/releases/tag/v1.4.1 | UNKNOWN | UNKNOWN |
| 73 | CHAOS MACHINE | DJ Redacted | community-firmware | 0.1.0 | Experimental | 2026-11-01 | unknown | https://fm1-redacted-installer.xrhetor.chatgpt.site/ | https://fm1-redacted-installer.xrhetor.chatgpt.site/ | UNKNOWN | UNKNOWN |
| 74 | Chipbox | pbarilla | community-firmware | 1.7.0 | - | 2026-11-14 | open | https://github.com/pbarilla/chipbox | https://ihavenocluewhatimdoing.com/chipbox/install.html | UNKNOWN | UNKNOWN |
| 75 | CHOPPAH | profikid | community-firmware | 1.6 | - | 2026-11-23 | open | https://github.com/profikid/fm1-break-choppah | https://github.com/profikid/fm1-break-choppah/releases/tag/v1.6 | UNKNOWN | UNKNOWN |
| 76 | ChoralRoot | Quixotic7 | community-firmware | v0.46 | Beta | 2026-11-24 | open | https://github.com/Quixotic7/ChoralRootFM1 | https://github.com/Quixotic7/ChoralRootFM1/releases/tag/v0.46 | 676,628 | `7404e0fcfb0b4f278ec1c7a7b73213ca66f0491b1fd7303a30eb717237aaee61` |
| 77 | ChoralRoot J-6 | eremansim | community-firmware | 0.23-j6 | Pre-release | 2026-10-13 | open | https://github.com/eremansim/choralrootj-6 | https://github.com/eremansim/choralrootj-6/releases/tag/v0.23-j6 | UNKNOWN | UNKNOWN |
| 78 | CHORD RUN | swtdr34mz-afk | community-firmware | 2.6 | - | 2026-11-21 | open | https://github.com/swtdr34mz-afk/CHORD_RUN | https://github.com/swtdr34mz-afk/CHORD_RUN/releases/tag/v2.6 | UNKNOWN | UNKNOWN |
| 79 | CHRISTMAS MACHINE | DJ Redacted | community-firmware | 0.4 | Experimental | 2026-11-21 | unknown | https://fm1-redacted-installer.xrhetor.chatgpt.site/ | https://fm1-redacted-installer.xrhetor.chatgpt.site/ | UNKNOWN | UNKNOWN |
| 80 | CLATTER Pocket | clickysteve | community-firmware | 1.0.0 | - | 2026-11-03 | open | https://github.com/clickysteve/clatter-pocket | https://github.com/clickysteve/clatter-pocket/releases/tag/v1.0.0 | UNKNOWN | UNKNOWN |
| 81 | Clavioline | mammothcheese | community-firmware | 1.3 | - | 2026-11-13 | open | https://github.com/mammothcheese/clavioline | https://github.com/mammothcheese/clavioline/releases/tag/v1.3 | UNKNOWN | UNKNOWN |
| 82 | Clipper | isod89 | community-firmware | v1.3.1 | Experimental | 2026-11-04 | open | https://github.com/isod89/clipper-fm1 | https://github.com/isod89/clipper-fm1/releases/tag/v1.3.1 | 610,105 | `b29d53498a7bc40eb6d8409270b15b53576a6d116c2839217ac6210bf96e752a` |
| 83 | COASTLINE | rogerkl | community-firmware | 0.1 | - | 2026-11-29 | open | https://github.com/rogerkl/coastline | https://github.com/rogerkl/coastline/releases/tag/v0.1 | UNKNOWN | UNKNOWN |
| 84 | COLLAPSE | swtdr34mz-afk | community-firmware | 0.5.0 | - | 2026-11-26 | open | https://github.com/swtdr34mz-afk/COLLAPSE | https://github.com/swtdr34mz-afk/COLLAPSE/releases/tag/v0.5.0 | UNKNOWN | UNKNOWN |
| 85 | Compás | Big Beat Studio | community-firmware | 1.3 | - | 2026-11-24 | open | https://github.com/TexasRADIO/compas-firmware | https://github.com/TexasRADIO/compas-firmware/releases/tag/compas-v1.3 | UNKNOWN | UNKNOWN |
| 86 | CONCRÈTE | DJ Redacted | community-firmware | 0.5.1 | Experimental | 2026-11-01 | unknown | https://fm1-redacted-installer.xrhetor.chatgpt.site/ | https://fm1-redacted-installer.xrhetor.chatgpt.site/ | UNKNOWN | UNKNOWN |
| 87 | CONDUCTOR | MammothCheese | community-firmware | 1.0 | - | 2026-11-17 | open | https://github.com/MammothCheese/conductor | https://github.com/MammothCheese/conductor/releases/tag/v1.0 | UNKNOWN | UNKNOWN |
| 88 | Coqui | saulofilho | community-firmware | 1.1.2 | - | 2026-11-25 | open | https://github.com/saulofilho/coqui-fm1 | https://github.com/saulofilho/coqui-fm1/releases/tag/v1.1.2 | UNKNOWN | UNKNOWN |
| 89 | CoralFlower | FicusFicusov | community-firmware | 0.7.1 | - | 2026-11-10 | open | https://github.com/FicusFicusov/CoralFlower | https://github.com/FicusFicusov/CoralFlower/releases/tag/v0.7.1 | UNKNOWN | UNKNOWN |
| 90 | CORD | chasedeanda | community-firmware | 1.0.3 | - | 2026-11-09 | open | https://github.com/chasedeanda/cord-fm1 | https://github.com/chasedeanda/cord-fm1/releases/tag/v1.0.3 | UNKNOWN | UNKNOWN |
| 91 | CORTEX | guiatihe333 | community-firmware | 1.5.21 | - | 2026-11-10 | open | https://github.com/guiatihe333/cortex | https://github.com/guiatihe333/cortex/releases/latest | UNKNOWN | UNKNOWN |
| 92 | COSMOS | gadlele | community-firmware | No numbered releases | - | 2026-11-26 | open | https://github.com/Gadlele/COSMOS | https://gadlele.github.io/COSMOS/install/ | UNKNOWN | UNKNOWN |
| 93 | COWBELL | C0DED00D | community-firmware | 4 | - | 2026-11-15 | open | https://github.com/C0DED00D/fm1-cowbell | https://github.com/C0DED00D/fm1-cowbell/releases/tag/v4 | UNKNOWN | UNKNOWN |
| 94 | Cozy FM-1 Games | gaskb | community-firmware | 0.8.2 | - | 2026-11-27 | open | https://github.com/gaskb/cozy-fm1-games | https://github.com/gaskb/cozy-fm1-games/releases/tag/v0.8.2 | UNKNOWN | UNKNOWN |
| 95 | Crepuscular Homunculus | TerkWerX | community-firmware | 0.26.19 | - | 2026-10-27 | open | https://github.com/TerkWerX/Crepuscular_Homunculus | https://github.com/TerkWerX/Crepuscular_Homunculus/releases | UNKNOWN | UNKNOWN |
| 96 | Croc-O-Synth | Goosegoosegoosegoosegoose | community-firmware | No numbered releases | - | 2026-11-16 | open | https://github.com/Goosegoosegoosegoosegoose/croc-o-synth | https://github.com/Goosegoosegoosegoosegoose/croc-o-synth/releases/tag/latest | UNKNOWN | UNKNOWN |
| 97 | CRT-4 | devrvega | community-firmware | 1.0.0 | - | 2026-11-22 | open | https://github.com/devrvega/CRT-4 | https://github.com/devrvega/CRT-4/releases/tag/v1.0.0 | UNKNOWN | UNKNOWN |
| 98 | CS-1 | twochannels | community-firmware | 0.3.2 | - | 2026-10-20 | open | https://github.com/twochannels/CS-1 | https://twochannels.github.io/CS-1/install.html | UNKNOWN | UNKNOWN |
| 99 | CULTBOX | beatcult | community-firmware | 1.2 | - | 2026-11-05 | open | https://github.com/beatcult/CULTBOX | https://github.com/beatcult/CULTBOX/releases/latest | UNKNOWN | UNKNOWN |
| 100 | CTL-1 | Charles Vestal | community-firmware | 1.1.1 | - | 2026-11-29 | open | https://github.com/charlesvestal/fm1-ctl | https://charlesvestal.github.io/fm1-ctl/install/ | UNKNOWN | UNKNOWN |
| 101 | cursed os | cursedsound-music | community-firmware | 0.20.0 | - | 2026-11-20 | open | https://github.com/cursedsound-music/CS_FM1 | https://github.com/cursedsound-music/CS_FM1/releases/tag/v0.20.0 | UNKNOWN | UNKNOWN |
| 102 | Cut-A-Dor | kidbee85-beep | community-firmware | 1.2.1 | - | 2026-10-18 | open | https://github.com/kidbee85-beep/cut-a-dor-release | https://github.com/kidbee85-beep/cut-a-dor-release/releases/tag/v1.2.1 | UNKNOWN | UNKNOWN |
| 103 | CYMA-1 | TEG-Lizard-Man | community-firmware | 1.1.3 | - | 2026-10-30 | open | https://github.com/TEG-Lizard-Man/cyma-1 | https://github.com/TEG-Lizard-Man/cyma-1/releases/tag/v1.1.3 | UNKNOWN | UNKNOWN |
| 104 | DABKE | wissamsader | community-firmware | 0.22 | Beta | 2026-11-25 | open | https://github.com/wissamsader/dabke | https://github.com/wissamsader/dabke/releases/tag/v0.22-beta | UNKNOWN | UNKNOWN |
| 105 | Dark Funk Durcal Synt | drophlex | community-firmware | 1.8.2-dfd10 | - | 2026-11-17 | open | https://github.com/drophlex/dark-funk-durcal-synt-fm1 | https://github.com/drophlex/dark-funk-durcal-synt-fm1/releases/tag/v1.8.2-dfd10 | UNKNOWN | UNKNOWN |
| 106 | DARK-1 | sparky480v | community-firmware | 1.0.7 | - | 2026-11-14 | open | https://github.com/sparky480v/Dark-1 | https://github.com/sparky480v/Dark-1/releases/tag/v1.0.7 | UNKNOWN | UNKNOWN |
| 107 | Daurade | delirioux | community-firmware | 1.0.2 | - | 2026-11-09 | open | https://github.com/delirioux/daurade | https://github.com/delirioux/daurade/releases/tag/v1.0.2 | UNKNOWN | UNKNOWN |
| 108 | DAYV-X | halfman73 | community-firmware | 0.1.1 | - | 2026-11-12 | open | https://github.com/halfman73/dayv-x | https://github.com/halfman73/dayv-x/releases/tag/v0.1.1 | UNKNOWN | UNKNOWN |
| 109 | DEEP FIELD | WisestWizard | community-firmware | 1.11 | - | 2026-11-17 | open | https://github.com/WisestWizard/deepfield | https://github.com/WisestWizard/deepfield/releases/tag/1.8 | UNKNOWN | UNKNOWN |
| 110 | Del Rio | jsopdebeeck | community-firmware | 1.0.1 | - | 2026-11-20 | open | https://github.com/jsopdebeeck/fm1-delrio | https://github.com/jsopdebeeck/fm1-delrio/releases/tag/v1.0.1 | UNKNOWN | UNKNOWN |
| 111 | Demake synth | InigoHernandez | community-firmware | 0.4.25 | - | 2026-11-15 | open | https://github.com/InigoHernandez/demake-synth | https://github.com/InigoHernandez/demake-synth/releases/tag/v0.4.11 | UNKNOWN | UNKNOWN |
| 112 | Desert Island | kgillis1992 | community-firmware | 1.0-beta1 | Beta | 2026-11-30 | open | https://github.com/kgillis1992/desert-island | https://github.com/kgillis1992/desert-island/releases/tag/v1.0-beta1 | UNKNOWN | UNKNOWN |
| 113 | DIRGE | sinscum | community-firmware | No numbered releases | - | 2026-10-24 | open | https://github.com/sinscum/DIRGE | https://sinscum.github.io/DIRGE/webapp/installer/ | UNKNOWN | UNKNOWN |
| 114 | DFD ACID ENGINE | drophlex | community-firmware | 1.8.2-da1-r7 | - | 2026-11-19 | open | https://github.com/drophlex/DFD-ACID-ENGINE | https://github.com/drophlex/DFD-ACID-ENGINE/releases/tag/fm1-v1.8.2-da1-r7 | UNKNOWN | UNKNOWN |
| 115 | Dinghy | zvenson | community-firmware | 0.6.1 | - | 2026-11-26 | open | https://github.com/zvenson/dinghy | https://fm1.designburgapps.com/ | UNKNOWN | UNKNOWN |
| 116 | DØG-5 | vincentzsk-prod | community-firmware | 0.5.1 | - | 2026-11-23 | open | https://github.com/vincentzsk-prod/dog5 | https://github.com/vincentzsk-prod/dog5/releases/tag/v0.5.1 | UNKNOWN | UNKNOWN |
| 117 | Doom (E1M1) | seanohollaren | community-firmware | Experimental | - | 2026-10-13 | open | https://github.com/seanohollaren/fm1-doom | https://doom.deadlockinteractive.com/ | UNKNOWN | UNKNOWN |
| 118 | Double Rainbow | joshbartlettband-web | community-firmware | No numbered releases | - | 2026-11-08 | open | https://github.com/joshbartlettband-web/Double-Rainbow | https://joshbartlettband-web.github.io/Double-Rainbow/webapp/installer/ | UNKNOWN | UNKNOWN |
| 119 | DP3OYB | DP3OYB | community-firmware | 1.1.4 | - | 2026-12-01 | open | https://github.com/DP3OYB/DP3OYB | https://github.com/DP3OYB/DP3OYB/releases/tag/v1.1.3 | UNKNOWN | UNKNOWN |
| 120 | DRIFT | FBNFRTG | community-firmware | 0.9.6 | - | 2026-11-02 | open | https://github.com/FBNFRTG/drift-fm1 | https://github.com/FBNFRTG/drift-fm1/releases/tag/v0.9.6 | UNKNOWN | UNKNOWN |
| 121 | Drum Peter | orion-musica | community-firmware | No numbered releases | Beta | 2026-11-26 | open | https://github.com/orion-musica/6210-FM-1 | https://orion-musica.github.io/6210-FM-1/ | UNKNOWN | UNKNOWN |
| 122 | Drumlab | pbarilla | community-firmware | 1.0.0 | - | 2026-11-14 | open | https://github.com/pbarilla/drumlab | https://github.com/pbarilla/drumlab/releases/tag/v1.0.0-graduationday | UNKNOWN | UNKNOWN |
| 123 | Drumtonic | fc79 | community-firmware | 0.9.8 | - | 2026-11-29 | open | https://github.com/fc79/drumtonic | https://github.com/fc79/drumtonic/releases/tag/v0.9.8 | UNKNOWN | UNKNOWN |
| 124 | DUB-1 | sbegueria | community-firmware | 1.5.0 | - | 2026-11-24 | open | https://github.com/sbegueria/fm1-dub | https://sbegueria.github.io/fm1-dub/install/ | UNKNOWN | UNKNOWN |
| 125 | Doom FM-1 / SMK | ChanceTheMaker | community-firmware | Release 26 | Experimental | 2026-10-22 | open | https://github.com/ChanceTheMaker/doom-fm1-smk | https://chancethemaker.github.io/doom-fm1-smk/ | UNKNOWN | UNKNOWN |
| 126 | DUB-BOX | altessproduction | community-firmware | 1.0.9 | - | 2026-11-14 | open | https://github.com/altessproduction/DUB-BOX-FM1 | https://github.com/altessproduction/DUB-BOX-FM1/releases/latest | UNKNOWN | UNKNOWN |
| 127 | dubengine | marwanfarha | community-firmware | No numbered releases | - | 2026-11-12 | open | https://github.com/marwanfarha/dubengine | https://marwanfarha.github.io/dubengine/install/ | UNKNOWN | UNKNOWN |
| 128 | DUELL | OSCILL/R | community-firmware | 1.5.1 | - | 2026-11-30 | open | https://github.com/oscillr/DUELL | https://github.com/oscillr/DUELL/releases | UNKNOWN | UNKNOWN |
| 129 | Dungeon Tracker | BourbonWX | community-firmware | 1.5 | - | 2026-11-04 | open | https://github.com/bourbonwx/dungeon-tracker | https://github.com/BourbonWX/Dungeon-Tracker/releases/tag/v1.0.0 | UNKNOWN | UNKNOWN |
| 130 | DUODRONE | pjac1810 | community-firmware | 0.1 | - | 2026-11-09 | open | https://github.com/pjac1810/duodrone | https://github.com/pjac1810/duodrone/releases/tag/v0.1 | UNKNOWN | UNKNOWN |
| 131 | DWNLO | jeffwebb-to | community-firmware | 0.1.1 | Beta | 2026-11-30 | open | https://github.com/jeffwebb-to/dwnlo | https://github.com/jeffwebb-to/dwnlo/releases/tag/v0.1.1-beta | UNKNOWN | UNKNOWN |
| 132 | DX747 | Esben von Buchwald | community-firmware | 0.1 | Beta | 2026-11-06 | open | https://github.com/esbenvb/fm1-dx747 | https://github.com/esbenvb/fm1-dx747/releases/tag/v0.1 | UNKNOWN | UNKNOWN |
| 133 | Echo Ludwig | orion-musica | community-firmware | No numbered releases | Experimental | 2026-11-26 | open | https://github.com/orion-musica/Echo-Ludwig-FM-1 | https://orion-musica.github.io/Echo-Ludwig-FM-1/install/ | UNKNOWN | UNKNOWN |
| 134 | ECHOFIELD | Philip-Bos | community-firmware | 0.2.15 | - | 2026-11-17 | open | https://github.com/Philip-Bos/echofield-fm1 | https://github.com/Philip-Bos/echofield-fm1/releases/tag/v0.2.13 | UNKNOWN | UNKNOWN |
| 135 | Elixir | dmajka | community-firmware | 1.5.4 | - | 2026-11-24 | open | https://github.com/dmajka/elixir | https://dmajka.github.io/elixir/install/ | UNKNOWN | UNKNOWN |
| 136 | Emerald YM | CaspiusLabs | community-firmware | 1.0.12 | - | 2026-11-04 | open | https://github.com/CaspiusLabs/Emerald-YM | https://github.com/CaspiusLabs/Emerald-YM/releases/tag/v1.0.4 | UNKNOWN | UNKNOWN |
| 137 | ENJAMBRE | capitanplaneta80-create | community-firmware | 1.8.1-enjambre | - | 2026-11-07 | open | https://github.com/capitanplaneta80-create/enjambre-fm1 | https://capitanplaneta80-create.github.io/enjambre-fm1/webapp/installer/ | UNKNOWN | UNKNOWN |
| 138 | Entropy Helios | behn1220 | community-firmware | 1.3.4 | Beta | 2026-11-27 | open | https://github.com/behn1220/entropy-helios | https://github.com/behn1220/entropy-helios/releases/tag/v1.3.4 | UNKNOWN | UNKNOWN |
| 139 | ESTAMPIE | ocean | community-firmware | 0.4.0 | - | 2026-11-21 | open | https://github.com/ocean/estampie | https://github.com/ocean/estampie/releases/tag/v0.4.0 | UNKNOWN | UNKNOWN |
| 140 | ETCH | SikkenWorks | community-firmware | 1.88 | Experimental | 2026-10-30 | open | https://github.com/SikkenWorks/ETCH | https://github.com/SikkenWorks/ETCH/releases/tag/ETCH-Update | UNKNOWN | UNKNOWN |
| 141 | Evander's Music Box | MikeTsak | community-firmware | 1.5.2 | Test build | 2026-10-16 | open | https://github.com/MikeTsak/Evanders-Music-Box--FM-1-LARP-firmware | https://github.com/MikeTsak/Evanders-Music-Box--FM-1-LARP-firmware/releases/tag/v1.5.2 | UNKNOWN | UNKNOWN |
| 142 | EVIL GENIUS | Quixotic7 | community-firmware | 0.1.4 | Beta | 2026-11-17 | open | https://github.com/Quixotic7/evilgenius | https://github.com/Quixotic7/evilgenius/releases/tag/v0.1.4 | UNKNOWN | UNKNOWN |
| 143 | Faded Signal | AveyCole | community-firmware | 3.1 | - | 2026-12-01 | open | https://github.com/AveyCole/faded-signal-fm1 | https://github.com/AveyCole/faded-signal-fm1/releases/tag/v2.1 | UNKNOWN | UNKNOWN |
| 144 | Fantasma | Gadlele | community-firmware | 1.1 | - | 2026-10-16 | open | https://github.com/Gadlele/Fantasma | https://gadlele.github.io/Fantasma/install/ | UNKNOWN | UNKNOWN |
| 145 | Fart Machine One | adamcharleswilsonmusic-code | community-firmware | 1.1.0 | - | 2026-10-23 | open | https://github.com/adamcharleswilsonmusic-code/Fart-Machine-One | https://github.com/adamcharleswilsonmusic-code/Fart-Machine-One/releases/tag/V1.1.0 | UNKNOWN | UNKNOWN |
| 146 | Felucca | Hügelton Instruments | community-firmware | v1.8.4 | - | 2026-11-27 | open | https://github.com/hugelton/Felucca | https://github.com/hugelton/Felucca/releases/tag/v1.8.4 | 610,286 | `fdc33af18a8af69a5c4a490afe94e116a5b486608ebb0a17ecb6e539ee3c4ebe` |
| 147 | Felucca [Salt] | Chance Roth | community-firmware | 0.9-salt14 | Beta | 2026-10-05 | open | https://github.com/ChanceTheMaker/Felucca | https://chancethemaker.github.io/Felucca/webapp/installer/ | UNKNOWN | UNKNOWN |
| 148 | Felucca MPE | stanleygurvich | community-firmware | 1.6.1 | Experimental | 2026-10-18 | open | https://github.com/stanleygurvich/feluccampe | https://github.com/stanleygurvich/feluccampe/blob/main/prebuilt/felucca-mpe-1.6.1.fwsc | UNKNOWN | UNKNOWN |
| 149 | Felucca-TTS | substatica | community-firmware | 1.8.3-tts3 | - | 2026-11-29 | open | https://github.com/substatica/Felucca-TTS | https://github.com/substatica/Felucca-TTS/releases/tag/v1.8.3-tts3 | UNKNOWN | UNKNOWN |
| 150 | Fernbedienung | DPangerl | community-firmware | 1.2 | - | 2026-11-23 | open | https://github.com/DPangerl/fernbedienung | https://github.com/DPangerl/fernbedienung/releases/tag/v1.2 | UNKNOWN | UNKNOWN |
| 151 | FIELD | AveyCole | community-firmware | No numbered releases | Alpha | 2026-10-26 | open | https://github.com/AveyCole/FM1-Field | https://aveycole.github.io/FM1-Field/install/ | UNKNOWN | UNKNOWN |
| 152 | FIENDBOX | emilystgeist | community-firmware | 0.4 | Pre-release | 2026-11-08 | open | https://github.com/emilystgeist/fiendbox | https://github.com/emilystgeist/fiendbox/releases/tag/fiendbox-0.4 | UNKNOWN | UNKNOWN |
| 153 | FIKH-S | swtdr34mz-afk | community-firmware | 0.4.4 | - | 2026-11-29 | open | https://github.com/swtdr34mz-afk/FIKH-S | https://github.com/swtdr34mz-afk/FIKH-S/releases/tag/v0.4.4 | UNKNOWN | UNKNOWN |
| 154 | FiMba-1 | jadamsowers | community-firmware | 0.7.0 | Beta | 2026-11-09 | open | https://github.com/jadamsowers/fm1-fimba | https://jadamsowers.github.io/fm1-fimba/ | UNKNOWN | UNKNOWN |
| 155 | Finton | justynroberts | community-firmware | No numbered releases | - | 2026-10-18 | open | https://github.com/justynroberts/fm1-finton | https://justynroberts.github.io/fm1-finton/ | UNKNOWN | UNKNOWN |
| 156 | FIZZ | Quixotic7 | community-firmware | 0.13.0 | - | 2026-11-15 | open | https://github.com/Quixotic7/FIZZ | https://quixotic7.github.io/FIZZ/ | UNKNOWN | UNKNOWN |
| 157 | FLAT-20 | thenewwazoo | community-firmware | 0.4.0 | - | 2026-11-30 | open | https://github.com/thenewwazoo/FLAT-20 | https://github.com/thenewwazoo/FLAT-20/releases/tag/v0.4.0 | UNKNOWN | UNKNOWN |
| 158 | Flyfish | delirioux | community-firmware | 1.1.1 | - | 2026-11-07 | open | https://github.com/delirioux/flyfish | https://delirioux.github.io/flyfish/ | UNKNOWN | UNKNOWN |
| 159 | FM-1 Again | PolarPatch | community-firmware | 1.0.7 | - | 2026-11-26 | open | https://github.com/PolarPatch/FM-1-Again | https://github.com/PolarPatch/FM-1-Again/releases/tag/v1.0.7 | UNKNOWN | UNKNOWN |
| 160 | FM1_GTA | mlwilki | community-firmware | 0.7.0 | - | 2026-11-27 | open | https://github.com/mlwilki/FM1_GTA | https://github.com/mlwilki/FM1_GTA/releases/tag/v0.7.0 | UNKNOWN | UNKNOWN |
| 161 | FM1 Phase 2 | JoshCowley | community-firmware | 2.49 | Pre-release | 2026-12-01 | open | https://github.com/JoshCowley/FM1-Phase-2 | https://joshcowley.github.io/FM1-Phase-2/install/ | UNKNOWN | UNKNOWN |
| 162 | FM1 Rack | JoshCowley | community-firmware | Update 65 | Pre-release | 2026-11-30 | open | https://github.com/JoshCowley/MODFM1 | https://joshcowley.github.io/MODFM1/install/ | UNKNOWN | UNKNOWN |
| 163 | FM-1 ZX | okulik | community-firmware | 1.3.0 | - | 2026-11-27 | open | https://github.com/okulik/fm1-zx | https://github.com/okulik/fm1-zx/releases/tag/v1.3.0 | UNKNOWN | UNKNOWN |
| 164 | FM ARCAVE | mystic-arcave | community-firmware | 0.29 | - | 2026-11-25 | open | https://github.com/mystic-arcave/FM-Arcave | https://github.com/mystic-arcave/FM-Arcave/releases/tag/v0.29 | UNKNOWN | UNKNOWN |
| 165 | FM-1 Audio Router | maxravedj | community-firmware | 0.6.2 | - | 2026-11-24 | open | https://github.com/maxravedj/fm1-audio-router | https://github.com/maxravedj/fm1-audio-router/releases/tag/v0.6.2 | UNKNOWN | UNKNOWN |
| 166 | FM-1 Chimera Vocal | shan-sherif | community-firmware | 1.1.1 | - | 2026-11-25 | open | https://github.com/shan-sherif/fm-1-chimera-vocal | https://github.com/shan-sherif/fm-1-chimera-vocal/releases/tag/v1.1.1 | UNKNOWN | UNKNOWN |
| 167 | FM-1 Ear Trainer | copych | community-firmware | 0.0.16 | - | 2026-11-17 | open | https://github.com/copych/FM1-Ear-Trainer | https://github.com/copych/FM1-Ear-Trainer/releases/tag/v0.0.15 | UNKNOWN | UNKNOWN |
| 168 | FM-1 Midi-Mania | shan-sherif | community-firmware | 0.9.4 | Beta | 2026-11-20 | open | https://github.com/shan-sherif/fm-1-midi-mania | https://github.com/shan-sherif/fm-1-midi-mania/releases/tag/v0.9.4 | UNKNOWN | UNKNOWN |
| 169 | FM-1 SID | joakimeriksson | community-firmware | 0.4 | - | 2026-11-29 | open | https://github.com/joakimeriksson/fm1-sid | https://github.com/joakimeriksson/fm1-sid/releases/tag/v0.4 | UNKNOWN | UNKNOWN |
| 170 | FM-FAM | davidamomusic | community-firmware | 0.3.1 | Beta | 2026-11-12 | open | https://github.com/davidamomusic/fm-fam | https://github.com/davidamomusic/fm-fam/releases/tag/v0.3.1 | UNKNOWN | UNKNOWN |
| 171 | FM-KICK | davidamomusic | community-firmware | 0.5.1 | Beta | 2026-11-17 | open | https://github.com/davidamomusic/fm-kick | https://github.com/davidamomusic/fm-kick/releases/tag/v0.5.0 | UNKNOWN | UNKNOWN |
| 172 | FM1 Pocket Tutor | wellingtonsaam | community-firmware | 0.7 | - | 2026-11-23 | open | https://github.com/wellingtonsaam/fm1-pocket-tutor | https://github.com/wellingtonsaam/fm1-pocket-tutor/releases/tag/v0.7 | UNKNOWN | UNKNOWN |
| 173 | FM1 SMSGGDJ | little-scale | community-firmware | 0.1.0 | - | 2026-10-30 | open | https://github.com/little-scale/fm1-smsggdj | https://github.com/little-scale/fm1-smsggdj/releases/tag/v0.1.0 | UNKNOWN | UNKNOWN |
| 174 | FM1 Tonic | luigirossi-music | community-firmware | 1.9.3 | - | 2026-11-30 | open | https://github.com/luigirossi-music/fm1-tonic | https://luigirossi-music.github.io/fm1-tonic/install/ | UNKNOWN | UNKNOWN |
| 175 | FM1-Hero | mlwilki | community-firmware | 0.1.4 | - | 2026-11-26 | open | https://github.com/mlwilki/FM1-Hero | https://github.com/mlwilki/FM1-Hero/releases/tag/v0.1.4 | UNKNOWN | UNKNOWN |
| 176 | FM1_AudioBase | stevexfer | community-firmware | 0.1 | - | 2026-11-11 | open | https://github.com/stevexfer/FM1_AudioBase | https://github.com/stevexfer/FM1_AudioBase/releases/tag/v0.1 | UNKNOWN | UNKNOWN |
| 177 | FM1 YOGA | michamilz | community-firmware | 1.0 | - | 2026-11-13 | open | https://github.com/michamilz/fm1-yoga | https://github.com/michamilz/fm1-yoga/releases/tag/v1.0 | UNKNOWN | UNKNOWN |
| 178 | FM1-800 | morbious22 | community-firmware | 0.12.5 | Pre-release | 2026-11-20 | open | https://github.com/morbious22/FM1-800 | https://github.com/morbious22/FM1-800/releases/tag/v0.12.5 | UNKNOWN | UNKNOWN |
| 179 | fm1-amy | dpwe | community-firmware | 0.1.0 | Experimental | 2026-11-10 | open | https://github.com/dpwe/fm1-amy | https://github.com/dpwe/fm1-amy/releases/latest | UNKNOWN | UNKNOWN |
| 180 | fm1-radio | Charles Vestal | community-firmware | 1.3.1 | Pre-release | 2026-11-07 | open | https://github.com/charlesvestal/fm1-radio | https://github.com/charlesvestal/fm1-radio/releases/tag/v1.3 | UNKNOWN | UNKNOWN |
| 181 | fm1-wheel | ograndebe | community-firmware | 0.2.2 | - | 2026-11-10 | open | https://github.com/ograndebe/fm1wheel | https://github.com/ograndebe/fm1wheel/releases/tag/v0.2.2 | UNKNOWN | UNKNOWN |
| 182 | FM1-RDX | copych | community-firmware | 1.0.2 | - | 2026-11-24 | open | https://github.com/copych/FM1-RDX | https://github.com/copych/FM1-RDX/releases/tag/v1.0.2 | UNKNOWN | UNKNOWN |
| 183 | FM1-SF2 | mwedmark | community-firmware | 1.2.0 | - | 2026-11-19 | open | https://github.com/mwedmark/fm1-sf2 | https://github.com/mwedmark/fm1-sf2/releases/tag/v1.2.0 | UNKNOWN | UNKNOWN |
| 184 | FM1-TRAX | jartificer | community-firmware | 0.9.5 | In development | 2026-11-08 | open | https://github.com/jartificer/fm1-trax | https://github.com/jartificer/fm1-trax/releases/tag/v0.9.3 | UNKNOWN | UNKNOWN |
| 185 | FM1_GTA Multiplayer | mlwilki | community-firmware | 0.2.2 | - | 2026-11-27 | open | https://github.com/mlwilki/FM1_GTA_multiplayer | https://github.com/mlwilki/FM1_GTA_multiplayer/releases/tag/v0.2.2 | UNKNOWN | UNKNOWN |
| 186 | FMav-1 | wootr0p | community-firmware | 0.6.4 | Beta | 2026-11-20 | open | https://github.com/wootr0p/fmav1 | https://github.com/wootr0p/fmav1/releases/tag/v0.6.4 | UNKNOWN | UNKNOWN |
| 187 | FMEL-1 | AntonioAltea | community-firmware | 1.3 | - | 2026-11-10 | open | https://github.com/AntonioAltea/fmel-1 | https://github.com/AntonioAltea/fmel-1/releases/tag/v1.3 | UNKNOWN | UNKNOWN |
| 188 | FMER | Nacsez | community-firmware | Build 736 | Pre-1.0 | 2026-11-05 | open | https://github.com/Nacsez/FMER | https://github.com/Nacsez/FMER/releases/tag/build-736-r2 | UNKNOWN | UNKNOWN |
| 189 | FM Lab | jsmith13 | community-firmware | 1.4.0 | - | 2026-11-15 | open | https://github.com/jsmith13/fm_lab | https://github.com/jsmith13/fm_lab/releases/tag/v1.3.3 | UNKNOWN | UNKNOWN |
| 190 | FM-1 Doom | zvenson | community-firmware | 0.5 | - | 2026-10-07 | open | https://github.com/zvenson/fm1doom | https://dx7.designburgapps.com/doom/ | UNKNOWN | UNKNOWN |
| 191 | FM-1 firmware patcher | czietz | tool | Patches V15 and V16 | - | 2026-10-28 | open | https://github.com/czietz/fm1-firmware-patcher | https://github.com/czietz/fm1-firmware-patcher | UNKNOWN | UNKNOWN |
| 192 | FM-1 Macropad Patch | smememe | tool | 1.1.0 | Patches V15 | 2026-11-22 | open | https://github.com/smememe/fm1-macropad-patch | https://smememe.github.io/fm1-macropad-patch/ | UNKNOWN | UNKNOWN |
| 193 | FM-1 MIDI Processor | MidiHax | community-firmware | 0.2.0 | - | 2026-11-08 | open | https://github.com/MidiHax/fm1-midi-processor | https://midihax.github.io/fm1-midi-processor/html/flash.html | UNKNOWN | UNKNOWN |
| 194 | FM-1 NES | Keitark | community-firmware | Source only | Experimental | 2026-10-09 | open | https://github.com/Keitark/fm1-nes | https://github.com/Keitark/fm1-nes | UNKNOWN | UNKNOWN |
| 195 | FM-106 | PatttF | community-firmware | 1.02 | - | 2026-11-14 | open | https://github.com/PatttF/fm-106 | https://github.com/PatttF/fm-106/releases | UNKNOWN | UNKNOWN |
| 196 | FM1 Quest | hericdk | community-firmware | Build 43 | Beta | 2026-11-02 | open | https://github.com/hericdk/fm1-quest | https://fm1.quest/ | UNKNOWN | UNKNOWN |
| 197 | fm1-chord | math0ne | community-firmware | 0.3 | - | 2026-10-09 | open | https://github.com/math0ne/fm1-chord | https://github.com/math0ne/fm1-chord/releases/latest | UNKNOWN | UNKNOWN |
| 198 | FM1 Cofrade | cotrino | community-firmware | No numbered releases | - | 2026-10-24 | open | https://github.com/cotrino/fm1-cofrade | https://cotrino.github.io/fm1-cofrade/ | UNKNOWN | UNKNOWN |
| 199 | fm1-d50 | mwedmark | community-firmware | 0.95 | Work in progress | 2026-11-25 | open | https://github.com/mwedmark/fm1-d50 | https://mwedmark.github.io/fm1-d50/install/ | UNKNOWN | UNKNOWN |
| 200 | fm1-dock | joakimeriksson | community-firmware | v1.0.1 | - | 2026-11-27 | open | https://github.com/joakimeriksson/fm1-dock | https://github.com/joakimeriksson/fm1-dock/releases/tag/v1.0.1 | 611,104 | `9281060c35305b0498f9044a7fd4cda5e340c2eab1d511411b43864c503a9397` |
| 201 | FM1-GM | jartificer | community-firmware | 1.2.0 | - | 2026-11-08 | open | https://github.com/jartificer/fm1-gm | https://github.com/jartificer/fm1-gm/releases/tag/v1.0.3 | UNKNOWN | UNKNOWN |
| 202 | FM1 Keyboard Academy | chmess | community-firmware | 0.1.2 | Preview | 2026-10-24 | open | https://github.com/chmess/fm1-keyboard-academy | https://github.com/chmess/fm1-keyboard-academy/releases/tag/v0.1.2 | UNKNOWN | UNKNOWN |
| 203 | FM-1 Neverhood | snpwball | community-firmware | No numbered releases | - | 2026-10-22 | open | https://github.com/snpwball/fm1-neverhood | https://snpwball.github.io/fm1/neverhood/ | UNKNOWN | UNKNOWN |
| 204 | FMDj | DEADACTIVE | community-firmware | No numbered releases | - | 2026-10-22 | open | https://github.com/DeadActive/FMDj | https://deadactive.github.io/FMDj/webapp/lsdj-install/ | UNKNOWN | UNKNOWN |
| 205 | FMini-1 | Guilherme Ruppert | community-firmware | 2.6.0 | - | 2026-11-15 | open | https://github.com/ruppert/fmini-1 | https://ruppert.github.io/fmini-1/ | UNKNOWN | UNKNOWN |
| 206 | FMtribe | GuinanNo1 | community-firmware | 0.4.4 | Alpha | 2026-11-09 | open | https://github.com/GuinanNo1/FMtribe | https://guinanno1.github.io/FMtribe/ | UNKNOWN | UNKNOWN |
| 207 | FMLarynx | ejtb76 | community-firmware | 0.4.2 | - | 2026-11-15 | open | https://github.com/ejtb76/fmlarynx | https://github.com/ejtb76/fmlarynx/releases/tag/v0.4.1 | UNKNOWN | UNKNOWN |
| 208 | FMY262 | jpark-spec | community-firmware | 0.8.3 | - | 2026-11-25 | open | https://github.com/jpark-spec/fmy262 | https://github.com/jpark-spec/fmy262/releases/tag/v0.8.3 | UNKNOWN | UNKNOWN |
| 209 | FN ACID | Electro-Dig | community-firmware | 0.51 | Test build | 2026-10-25 | open | https://github.com/Electro-Dig/function-acid-fw | https://fn-acid.netlify.app | UNKNOWN | UNKNOWN |
| 210 | FNTSMG-1 | fantasmogenesis | community-firmware | 0.10.3 | - | 2026-11-24 | open | https://github.com/fantasmogenesis/fntsmg-1 | https://fantasmogenesis.art/fm1/instalar | UNKNOWN | UNKNOWN |
| 211 | FOMAJAM | konsumer | community-firmware | 0.1.12 | - | 2026-11-10 | open | https://github.com/konsumer/fomajam | https://konsumer.github.io/fomajam/ | UNKNOWN | UNKNOWN |
| 212 | FoMni | Charles Vestal | community-firmware | v0.5.1 | - | 2026-11-29 | open | https://github.com/charlesvestal/fm1-fomni | https://github.com/charlesvestal/fm1-fomni/releases/tag/v0.5.1 | 609,659 | `88c020ea48a77c771372e55f64ef104f1fe092f7bf6006207ab6bc0e2f9bc332` |
| 213 | FORMALFRED | mpancia | community-firmware | 1.0.0 | - | 2026-11-02 | open | https://github.com/mpancia/fmfm | https://mpancia.github.io/fmfm/ | UNKNOWN | UNKNOWN |
| 214 | FRASIL | styvesgoupil | community-firmware | 3.4.1 | - | 2026-11-25 | open | https://github.com/styvesgoupil/frasil | https://github.com/styvesgoupil/frasil/releases/tag/v3.4.1 | UNKNOWN | UNKNOWN |
| 215 | FREITAKT | StripedBear | community-firmware | 1.0.1 | - | 2026-11-25 | open | https://github.com/StripedBear/freitakt | https://github.com/StripedBear/freitakt/releases/tag/v1.0.1 | UNKNOWN | UNKNOWN |
| 216 | Frodhes | leonardoMirabal | community-firmware | 0.9.16 | - | 2026-11-29 | open | https://github.com/leonardoMirabal/frodhes | https://github.com/leonardoMirabal/frodhes/releases/tag/v0.9.16 | UNKNOWN | UNKNOWN |
| 217 | FuMi-1 | Duncan Macneil | community-firmware | 1.1.1 | - | 2026-11-18 | open | https://github.com/cartesive/fumi-1 | https://cartesive.github.io/fumi-1/ | UNKNOWN | UNKNOWN |
| 218 | FX-1 | stephencummins | community-firmware | 1.1 | - | 2026-11-16 | open | https://github.com/stephencummins/fx1-aisling | https://github.com/stephencummins/fx1-aisling/releases/tag/v1.1 | UNKNOWN | UNKNOWN |
| 219 | GabberBuddy | gybe808-dotcom | community-firmware | No numbered releases | - | 2026-11-07 | open | https://github.com/gybe808-dotcom/GabberBuddy | https://gybe808-dotcom.github.io/GabberBuddy/install/ | UNKNOWN | UNKNOWN |
| 220 | GABBERKIX | ejtb76 | community-firmware | 1.1.0 | - | 2026-11-25 | open | https://github.com/ejtb76/gabberkix | https://github.com/ejtb76/gabberkix/releases/tag/v1.1.0 | UNKNOWN | UNKNOWN |
| 221 | GameDude | ChanceTheMaker | community-firmware | 2.0 | - | 2026-10-22 | open | https://github.com/ChanceTheMaker/gamedude-fm1-smk | https://chancethemaker.github.io/gamedude-fm1-smk/ | UNKNOWN | UNKNOWN |
| 222 | GammaWave | fvalente | community-firmware | 1.2.1 | - | 2026-10-26 | open | https://github.com/fvalente/GammaWave-FM1 | https://fvalente.github.io/GammaWave-FM1/webapp/installer/ | UNKNOWN | UNKNOWN |
| 223 | GARGOYLE | swtdr34mz-afk | community-firmware | 0.1.9 | - | 2026-11-27 | open | https://github.com/swtdr34mz-afk/GARGOYLE | https://github.com/swtdr34mz-afk/GARGOYLE/releases/tag/v0.1.9 | UNKNOWN | UNKNOWN |
| 224 | GATOR | npi3pak | community-firmware | 0.6 | - | 2026-10-17 | open | https://github.com/npi3pak/fm1-gator | https://github.com/npi3pak/fm1-gator/releases/tag/v0.6 | UNKNOWN | UNKNOWN |
| 225 | GAZE-1 | sfrey | community-firmware | 0.5 | Beta | 2026-11-30 | open | https://github.com/sfrey/gaze-fm1 | https://github.com/sfrey/gaze-fm1/releases/tag/v0.5-beta | UNKNOWN | UNKNOWN |
| 226 | GHOULBOX | Jason Persinger | community-firmware | ghoulbox-v2.4.1 | - | 2026-11-26 | open | https://github.com/jasonpersinger/ghoulbox-fm1-dungeon-synth | https://github.com/jasonpersinger/ghoulbox-fm1-dungeon-synth/releases/tag/ghoulbox-v2.4.1 | 610,086 | `306b95a341a49f90d17fb4b555d91c10fef8de04ef5d18a4ff8a7ab41c205886` |
| 227 | GIO-1 | GuinanNo1 | community-firmware | 0.3.1-beta | Beta | 2026-11-17 | open | https://github.com/guinanno1/fm1-gio | https://github.com/GuinanNo1/fm1-gio/releases/tag/v0.2.1-alpha | UNKNOWN | UNKNOWN |
| 228 | GL!TCH | saulofilho | community-firmware | 2.0.2 | - | 2026-11-15 | open | https://github.com/saulofilho/glitch | https://github.com/saulofilho/glitch/releases/tag/v2.0.2 | UNKNOWN | UNKNOWN |
| 229 | GLIDER | ttreu | community-firmware | 0.5.0-beta | Beta | 2026-11-04 | open | https://github.com/ttreu/fm1-glider | https://github.com/ttreu/fm1-glider/releases/tag/v0.5.0-beta | UNKNOWN | UNKNOWN |
| 230 | GLITCH | ttreu | community-firmware | 0.3.0-beta | Beta | 2026-11-04 | open | https://github.com/ttreu/fm1-glitch | https://github.com/ttreu/fm1-glitch/releases/tag/v0.3.0-beta | UNKNOWN | UNKNOWN |
| 231 | Gnomad | kpalaniuk | community-firmware | 1.0.0-r12 | - | 2026-10-20 | open | https://github.com/kpalaniuk/gnomad-firmware | https://github.com/kpalaniuk/gnomad-firmware/releases/tag/v1.0.0-r12 | UNKNOWN | UNKNOWN |
| 232 | Golana | Gadlele | community-firmware | 1.3 | - | 2026-10-26 | open | https://github.com/Gadlele/Golana | https://github.com/Gadlele/Golana/releases/tag/golana-v1.2 | UNKNOWN | UNKNOWN |
| 233 | Golana DZ Edition | dzwerg | community-firmware | 0.2.2-beta1 | Beta | 2026-10-18 | open | https://github.com/dzwerg/Golana-DZ | https://github.com/dzwerg/Golana-DZ/releases | UNKNOWN | UNKNOWN |
| 234 | Golf | barnierg76 | community-firmware | 1.0 | - | 2026-11-14 | open | https://github.com/barnierg76/golf-fm1 | https://github.com/barnierg76/golf-fm1/releases/tag/v1.0 | UNKNOWN | UNKNOWN |
| 235 | GR!MM | GRiMMBIENT | community-firmware | v3.0 | - | 2026-11-30 | open | https://github.com/GRiMMBIENT/grimm | https://github.com/GRiMMBIENT/grimm/releases/tag/v3.0 | 612,555 | `0730994764986566214bc2053512f06a88b955c1fc46412d5f4a300a9f9a8112` |
| 236 | GRAIN PIANO | swtdr34mz-afk | community-firmware | 1.5 | - | 2026-11-26 | open | https://github.com/swtdr34mz-afk/GRAIN_PIANO | https://github.com/swtdr34mz-afk/GRAIN_PIANO/releases/tag/v1.5 | UNKNOWN | UNKNOWN |
| 237 | GRIDLIGHT | pjac1810 | community-firmware | 0.1 | - | 2026-11-09 | open | https://github.com/pjac1810/gridlight | https://github.com/pjac1810/gridlight/releases/tag/v0.1 | UNKNOWN | UNKNOWN |
| 238 | Groove OS | Peter Gombos | community-firmware | 3.0 | Paid | 2026-11-20 | unknown | https://www.groove-os.com/ | https://www.groove-os.com/ | UNKNOWN | UNKNOWN |
| 239 | Guitchordi | stoogs | community-firmware | 0.1.0-beta.1 | Beta | 2026-10-26 | open | https://github.com/stoogs/guitchordi | https://github.com/stoogs/guitchordi/releases/tag/v0.1.0-beta.1 | UNKNOWN | UNKNOWN |
| 240 | Guru-600 | Marc Massé | community-firmware | 1.4.2 | - | 2026-12-01 | open | https://github.com/MarcGoudy/guru-600 | https://github.com/MarcGoudy/guru-600/releases/tag/v1.4.1 | UNKNOWN | UNKNOWN |
| 241 | GWAAN-1 | fedlic | community-firmware | 0.4.3 | - | 2026-11-24 | open | https://github.com/fedlic/fm1-gwaan1 | https://github.com/fedlic/fm1-gwaan1/releases/tag/v0.4.3 | UNKNOWN | UNKNOWN |
| 242 | h1 | jakehandy | community-firmware | 0.4.0 | - | 2026-11-27 | open | https://github.com/jakehandy/h1 | https://github.com/jakehandy/h1/releases/tag/v0.4.0 | UNKNOWN | UNKNOWN |
| 243 | HADAL-1 | sparky480v | community-firmware | 1.0.1 | - | 2026-11-15 | open | https://github.com/sparky480v/hadal-1 | https://github.com/sparky480v/hadal-1/releases/tag/v1.0 | UNKNOWN | UNKNOWN |
| 244 | Haunted FM1 | davidpryan | community-firmware | 0.1 | - | 2026-10-21 | open | https://github.com/davidpryan/haunted-fm1 | https://github.com/davidpryan/haunted-fm1/releases/tag/v0.1 | UNKNOWN | UNKNOWN |
| 245 | HAWK CHUA | plieuw | community-firmware | 2.1.7 | - | 2026-11-15 | open | https://github.com/plieuw/hawk-chua | https://github.com/Plieuw/hawk-chua/releases/tag/v2.1.6 | UNKNOWN | UNKNOWN |
| 246 | HERA | benbadio | community-firmware | 1.1 | - | 2026-10-21 | open | https://github.com/benbadio/hera-fm1 | https://github.com/benbadio/hera-fm1/releases/tag/v1.1 | UNKNOWN | UNKNOWN |
| 247 | Hookology | bendawsonjr | community-firmware | 1.3 | - | 2026-11-19 | open | https://github.com/bendawsonjr/hookology | https://github.com/bendawsonjr/hookology/releases/tag/v1.3 | UNKNOWN | UNKNOWN |
| 248 | Hortator | DEADACTIVE | community-firmware | drum-v1.0.1 | - | 2026-11-03 | open | https://github.com/DeadActive/hortator | https://github.com/DeadActive/hortator/releases/tag/drum-v1.0.1 | 609,649 | `3d5fc15367945576cc590dac20269b108658fd592200b9e4c3626f9b7c8aab61` |
| 249 | Hungry Travis | Adam Wilson | community-firmware | FM-1_797 | - | 2026-11-10 | open | https://github.com/adamcharleswilsonmusic-code/Hungry-Travis | https://github.com/adamcharleswilsonmusic-code/Hungry-Travis/releases/tag/fm1-797 | UNKNOWN | UNKNOWN |
| 250 | HV-303 | HanzVolt | community-firmware | 1.9 | Test build | 2026-11-29 | open | https://github.com/HanzVolt/HV-303 | https://github.com/HanzVolt/HV-303/releases/tag/v1.9-3030 | UNKNOWN | UNKNOWN |
| 251 | HV-GTAR | HanzVolt | community-firmware | 0.7 | - | 2026-11-28 | open | https://github.com/HanzVolt/HV-GTAR | https://github.com/HanzVolt/HV-GTAR/releases/tag/v0.7-8140-fm1 | UNKNOWN | UNKNOWN |
| 252 | HYP-1 | RustyPawz | community-firmware | 1.5.70 | Experimental | 2026-11-17 | open | https://github.com/RustyPawz/fm1-HYP1 | https://rustypawz.github.io/fm1-HYP1/install/ | UNKNOWN | UNKNOWN |
| 253 | Impressionism | darrenjaworski | community-firmware | 0.0.1 | - | 2026-11-01 | open | https://github.com/darrenjaworski/fm-1-impressionism | https://github.com/darrenjaworski/fm-1-impressionism/releases/tag/0.0.1-1793572764-06d2561 | UNKNOWN | UNKNOWN |
| 254 | IND-1 | devrvega | community-firmware | 1.0.0 | - | 2026-11-22 | open | https://github.com/devrvega/IND-1 | https://github.com/devrvega/IND-1/releases/latest | UNKNOWN | UNKNOWN |
| 255 | InfeKt-FM1 | j0kerpack | community-firmware | 1.19.8 | - | 2026-11-22 | open | https://github.com/j0kerpack/InfeKt-FM1 | https://github.com/j0kerpack/InfeKt-FM1/releases/tag/1.19.8 | UNKNOWN | UNKNOWN |
| 256 | INSERT COIN | swtdr34mz-afk | community-firmware | 0.9 | - | 2026-11-24 | open | https://github.com/swtdr34mz-afk/INSERT_COIN | https://github.com/swtdr34mz-afk/INSERT_COIN/releases/tag/v0.9 | UNKNOWN | UNKNOWN |
| 257 | I/Q TONE | thegiantsnail | community-firmware | 1.0 | - | 2026-12-01 | open | https://github.com/thegiantsnail/iq-tone | https://github.com/thegiantsnail/iq-tone/releases/tag/v1.0 | UNKNOWN | UNKNOWN |
| 258 | J6 | JackieAlacrity2373 | community-firmware | 1.4.0 | - | 2026-10-29 | open | https://github.com/JackieAlacrity2373/fm1-j6 | https://github.com/JackieAlacrity2373/fm1-j6/releases/latest | UNKNOWN | UNKNOWN |
| 259 | Jam Playground | BunnyOrchard | community-firmware | 1.2.0 | - | 2026-10-29 | open | https://github.com/bunnyorchard/jam-playground | https://github.com/bunnyorchard/jam-playground/releases/tag/v1.2.0 | UNKNOWN | UNKNOWN |
| 260 | JamesOS | Gjelly | community-firmware | 1.0 | - | 2026-12-01 | open | https://github.com/aarongrando/JamesOS | https://github.com/aarongrando/JamesOS/releases/tag/v1.0b | UNKNOWN | UNKNOWN |
| 261 | JamTrack | Philip-Bos | community-firmware | 0.2.3 | - | 2026-11-09 | open | https://github.com/Philip-Bos/jamtrack-fm1 | https://github.com/Philip-Bos/jamtrack-fm1/releases/tag/v0.2.3 | UNKNOWN | UNKNOWN |
| 262 | JAN3000 | JanSchulten | community-firmware | 0.2-alpha | Alpha | 2026-11-04 | open | https://github.com/JanSchulten/JAN3000-M-Wave-Firmware | https://github.com/JanSchulten/JAN3000-M-Wave-Firmware/releases/tag/v0.2-alpha | UNKNOWN | UNKNOWN |
| 263 | Jangada | zednaked | community-firmware | 1.0.1 | Alpha | 2026-10-16 | open | https://github.com/zednaked/jangada | https://zednaked.github.io/jangada/ | UNKNOWN | UNKNOWN |
| 264 | JAZZY OS | JazzyRhythmer | community-firmware | Build 20261111.1 | Beta | 2026-11-10 | open | https://github.com/jazzyrhythmer/jazzy | https://github.com/jazzyrhythmer/jazzy/releases/tag/v0.1.0-beta.1-20261111.1 | UNKNOWN | UNKNOWN |
| 265 | Juicy | DanielGilbert | community-firmware | 0.1 | Beta | 2026-11-15 | open | https://github.com/DanielGilbert/Juicy | https://github.com/DanielGilbert/Juicy/releases/tag/v0.1 | UNKNOWN | UNKNOWN |
| 266 | JUNIPER FM-1 | fergroan-sketch | community-firmware | 0.5.1 | Pre-release | 2026-11-23 | open | https://github.com/fergroan-sketch/juniper-fm1 | https://github.com/fergroan-sketch/juniper-fm1/releases/tag/v0.5.1 | UNKNOWN | UNKNOWN |
| 267 | KAWA | Guizmoh | community-firmware | 0.9 | Beta | 2026-11-09 | open | https://github.com/Guizmoh/Kawa-Tracker-Fm1 | https://github.com/Guizmoh/Kawa-Tracker-Fm1/releases/tag/v0.9 | UNKNOWN | UNKNOWN |
| 268 | JIANT FM | juanjiant-bit | community-firmware | V10.8.76 | In development | 2026-11-30 | open | https://github.com/juanjiant-bit/JIANT | https://juanjiant-bit.github.io/JIANT/webapp/installer/ | UNKNOWN | UNKNOWN |
| 269 | KickSide | kjs4discovery | community-firmware | 0.10.7 | Beta | 2026-11-23 | open | https://github.com/kjs4discovery/kicksidesidekick | https://github.com/kjs4discovery/kicksidesidekick/releases/tag/v0.10.7 | UNKNOWN | UNKNOWN |
| 270 | Kitten Rack | BlackKittenDevices | community-firmware | 1.5.0 | - | 2026-11-15 | open | https://github.com/BlackKittenDevices/kitten-rack | https://github.com/BlackKittenDevices/kitten-rack/releases/tag/v1.4.0 | UNKNOWN | UNKNOWN |
| 271 | KUBYZ BREAKER | fortunto2 | community-firmware | 1.0.3 | - | 2026-11-30 | open | https://github.com/fortunto2/kubyz-breaker | https://github.com/fortunto2/kubyz-breaker/releases/tag/v1.0.3 | UNKNOWN | UNKNOWN |
| 272 | Kurzhaar | kurzhaar168 | community-firmware | 1.1 | - | 2026-11-14 | open | https://github.com/kurzhaar168/kurzhaar | https://github.com/kurzhaar168/kurzhaar/releases/tag/v1.1 | UNKNOWN | UNKNOWN |
| 273 | K-WASUB | guizmoh | community-firmware | 1.2.8b | Beta | 2026-11-27 | open | https://github.com/guizmoh/k-wasub_firmware_for_fm1 | https://guizmoh.github.io/K-WASUB_Firmware_for_FM1/installer.html | UNKNOWN | UNKNOWN |
| 274 | KARMA | eatyourgreensstudio-dotcom | community-firmware | 3.1.6 | - | 2026-11-22 | open | https://github.com/eatyourgreensstudio-dotcom/karma-fm1 | https://github.com/eatyourgreensstudio-dotcom/karma-fm1/releases/tag/v3.1.6 | UNKNOWN | UNKNOWN |
| 275 | keySTEP ONE | dzwerg | community-firmware | 0.5.42 | Beta | 2026-11-10 | open | https://github.com/dzwerg/keystep-one | https://github.com/dzwerg/keystep-one/releases/tag/v0.5.42 | UNKNOWN | UNKNOWN |
| 276 | KIDBOY | WillCMcC | community-firmware | 0.1 | - | 2026-10-18 | open | https://github.com/WillCMcC/kidboy-firmware | https://github.com/WillCMcC/kidboy-firmware/releases/tag/v0.1 | UNKNOWN | UNKNOWN |
| 277 | KO | kosmar | community-firmware | 0.1 | - | 2026-11-20 | open | https://github.com/kosmar/ko-fm1 | https://kosmar.github.io/ko-fm1/ | UNKNOWN | UNKNOWN |
| 278 | KRIECHSTROM | Xforsa | community-firmware | 0.5.2 | - | 2026-11-20 | open | https://github.com/Xforsa/kriechstrom | https://github.com/Xforsa/kriechstrom/releases/tag/v0.5.2 | UNKNOWN | UNKNOWN |
| 279 | Kris Jangle | doohinkus | community-firmware | 0.15 | - | 2026-11-19 | open | https://github.com/doohinkus/kris-jangle | https://doohinkus.github.io/kris-jangle/install/ | UNKNOWN | UNKNOWN |
| 280 | Kitten Synths | blackkittendevices | community-firmware | 2.8-kitten.14 | Beta | 2026-11-20 | open | https://github.com/blackkittendevices/kitten-synths | https://github.com/blackkittendevices/kitten-synths/releases/tag/v2.8-kitten.14 | UNKNOWN | UNKNOWN |
| 281 | L/RRY | OSCILL/R | community-firmware | 0.2.1-beta | Beta | 2026-11-30 | open | https://github.com/oscillr/LRRY | https://github.com/oscillr/LRRY/releases/tag/v0.2.1-beta | UNKNOWN | UNKNOWN |
| 282 | LATIN ORGAN | DJ Redacted | community-firmware | 0.2 | Experimental | 2026-11-10 | unknown | https://fm1-redacted-installer.xrhetor.chatgpt.site/ | https://fm1-redacted-installer.xrhetor.chatgpt.site/ | UNKNOWN | UNKNOWN |
| 283 | LAUNCHPARTY | megagott | community-firmware | 0.3.2 | Experimental | 2026-10-21 | open | https://github.com/megagott/launchparty-fm1 | https://github.com/megagott/launchparty-fm1/releases/tag/v0.3.2-public | UNKNOWN | UNKNOWN |
| 284 | LCD-4 | devrvega | community-firmware | 1.0.0 | - | 2026-11-22 | open | https://github.com/devrvega/LCD-4 | https://devrvega.github.io/LCD-4/install/ | UNKNOWN | UNKNOWN |
| 285 | LOAF BREAKER | FLEXOR-R | community-firmware | 0.9.104 | - | 2026-12-01 | open | https://github.com/FLEXOR-R/loaf-breaker | https://github.com/FLEXOR-R/loaf-breaker/releases/tag/loaf-v0.9.103 | UNKNOWN | UNKNOWN |
| 286 | Looching 2026 | rev3rend | community-firmware | 1.0 | - | 2026-11-26 | open | https://github.com/rev3rend/looching2026 | https://github.com/rev3rend/looching2026/releases/tag/v1.0 | UNKNOWN | UNKNOWN |
| 287 | Loom FM-1 | Co-oscillator | community-firmware | 0.1.0 | - | 2026-10-18 | open | https://github.com/Co-oscillator/Loom-FM-1 | https://github.com/Co-oscillator/Loom-FM-1/releases/tag/v0.1.0 | UNKNOWN | UNKNOWN |
| 288 | LOOM-8 | charlesvestal | community-firmware | v0.21 | - | 2026-12-01 | open | https://github.com/charlesvestal/fm1-loom | https://github.com/charlesvestal/fm1-loom/releases/tag/v0.21 | 723,220 | `3546aaf6e35aa5c38dfc0777f46f8f6c28f6062c83488dfd8086cbded4b2c02b` |
| 289 | LOOPHEADS | jaak-stjaaques | community-firmware | 0.1.2 | Pre-release | 2026-11-19 | open | https://github.com/jaak-stjaaques/LOOPHEADS-public | https://github.com/jaak-stjaaques/LOOPHEADS-public/releases/tag/v0.1.2 | UNKNOWN | UNKNOWN |
| 290 | LSDJ Burrito | dreamsofbacon | community-firmware | 0.9.97 | Alpha | 2026-11-08 | open | https://github.com/dreamsofbacon/lsdj-burrito-src | https://github.com/dreamsofbacon/lsdj-burrito-src/releases/tag/v0.9.97 | UNKNOWN | UNKNOWN |
| 291 | LUOGU | Reytian | community-firmware | 1.0.2 | - | 2026-11-05 | open | https://github.com/Reytian/fm1-luogu | https://github.com/Reytian/fm1-luogu/releases/tag/v1.0.1 | UNKNOWN | UNKNOWN |
| 292 | LUXR | orbitator | community-firmware | 0.1 | Alpha | 2026-10-25 | open | https://github.com/orbitator/luxr | https://github.com/orbitator/luxr/releases/tag/ipad | UNKNOWN | UNKNOWN |
| 293 | LVM Wanderer | spinnicholas | community-firmware | 1.4.0 | - | 2026-11-02 | open | https://github.com/spinnicholas/lvm-wanderer-fm1 | https://github.com/spinnicholas/lvm-wanderer-fm1/releases/tag/v1.4.0 | UNKNOWN | UNKNOWN |
| 294 | Mariotronics | mongio | community-firmware | 1.20 | - | 2026-11-27 | open | https://github.com/mongio/Mariotronics-FM1 | https://github.com/mongio/Mariotronics-FM1/releases/tag/v1.20 | UNKNOWN | UNKNOWN |
| 295 | MDMA | mdmarinato | community-firmware | 0.5.7 | - | 2026-11-26 | open | https://github.com/mdmarinato/MDMA | https://github.com/mdmarinato/MDMA/releases/tag/v0.5.7 | UNKNOWN | UNKNOWN |
| 296 | MEDIEVAL MONSTERS SOUNDS | saulofilho | community-firmware | 1.0.0 | - | 2026-11-30 | open | https://github.com/saulofilho/medieval-monsters-sounds | https://saulofilho.github.io/medieval-monsters-sounds/install/ | UNKNOWN | UNKNOWN |
| 297 | Modular Compagnon FM-1 | bunglesociety | community-firmware | 0.9.3 | Beta | 2026-11-26 | open | https://github.com/bunglesociety/modular-compagnon-fm1 | https://github.com/bunglesociety/modular-compagnon-fm1/releases/tag/v0.9.3-beta | UNKNOWN | UNKNOWN |
| 298 | Modular Koi | bunglesociety | community-firmware | 0.1.3 | Beta | 2026-11-26 | open | https://github.com/bunglesociety/modular-koi | https://github.com/bunglesociety/modular-koi/releases/tag/v0.1.3-beta | UNKNOWN | UNKNOWN |
| 299 | Modular Landscape | bunglesociety | community-firmware | 0.4.2 | Beta | 2026-11-26 | open | https://github.com/bunglesociety/modular-landscape | https://github.com/bunglesociety/modular-landscape/releases/tag/v0.4.2 | UNKNOWN | UNKNOWN |
| 300 | MONODRONE | monoeater | community-firmware | 1.5 | - | 2026-11-27 | open | https://github.com/monoeater/FM-1_Monodrone | https://github.com/monoeater/FM-1_Monodrone/releases/tag/v1.5 | UNKNOWN | UNKNOWN |
| 301 | MONSUN | swtdr34mz-afk | community-firmware | 0.2.3 | - | 2026-11-26 | open | https://github.com/swtdr34mz-afk/MONSUN | https://github.com/swtdr34mz-afk/MONSUN/releases/tag/v0.2.3 | UNKNOWN | UNKNOWN |
| 302 | MORSE | daviddwlee84 | community-firmware | 0.8 | - | 2026-11-18 | open | https://github.com/daviddwlee84/fm1-morse | https://github.com/daviddwlee84/fm1-morse/releases/tag/v0.8 | UNKNOWN | UNKNOWN |
| 303 | M-PYRE | HistoryOfSky | community-firmware | 1.0.3 | - | 2026-11-10 | open | https://github.com/HistoryOfSky/m-pyre | https://github.com/HistoryOfSky/m-pyre/releases/latest | UNKNOWN | UNKNOWN |
| 304 | Mini-Ju08 | eldontyrellcorp | community-firmware | 1.00 | - | 2026-11-11 | open | https://github.com/eldontyrellcorp/Mini-Ju08 | https://github.com/eldontyrellcorp/Mini-Ju08/releases/tag/mini-ju08-1.00 | UNKNOWN | UNKNOWN |
| 305 | MT-40X | altessproduction | community-firmware | 0.1.2 | Alpha | 2026-11-15 | open | https://github.com/altessproduction/MT-4OX | https://github.com/altessproduction/MT-4OX/releases/tag/v0.1.0-alpha | UNKNOWN | UNKNOWN |
| 306 | M-vance | bk40-home | community-firmware | 3.2.1 | - | 2026-11-30 | open | https://github.com/bk40-home/M-vance | https://github.com/bk40-home/M-vance/releases/tag/v3.2.0 | UNKNOWN | UNKNOWN |
| 307 | MTvave-32 | dani-the-alien | community-firmware | 1.0.1 | - | 2026-11-30 | open | https://github.com/dani-the-alien/MTvave-32 | https://github.com/dani-the-alien/MTvave-32/releases/tag/1.0.1 | UNKNOWN | UNKNOWN |
| 308 | MUMBLE | kdziamura | community-firmware | 0.1.1 | - | 2026-11-23 | open | https://github.com/kdziamura/fm1-mumble | https://github.com/kdziamura/fm1-mumble/releases/tag/v0.1.1 | UNKNOWN | UNKNOWN |
| 309 | mvane yard | Enkerli | community-firmware | 0.17.1 | - | 2026-11-30 | open | https://github.com/Enkerli/mvane-yard | https://github.com/Enkerli/mvane-yard/releases/tag/v0.17 | UNKNOWN | UNKNOWN |
| 310 | M-Vsynth2 | bk40-home | community-firmware | 1.6 | - | 2026-11-26 | open | https://github.com/bk40-home/M-Vsynth2 | https://github.com/bk40-home/M-Vsynth2/releases/tag/v1.6 | UNKNOWN | UNKNOWN |
| 311 | Maestro | node56 | community-firmware | 0.32 | Experimental | 2026-11-25 | open | https://github.com/node56/fm1-maestro | https://node56.github.io/fm1-maestro/ | UNKNOWN | UNKNOWN |
| 312 | Makohai | delirioux | community-firmware | 1.4 | - | 2026-11-04 | open | https://github.com/delirioux/makohai | https://github.com/delirioux/makohai/releases/tag/v1.4 | UNKNOWN | UNKNOWN |
| 313 | MAKU | okumurari2 | community-firmware | 1.0 | - | 2026-10-16 | open | https://github.com/okumurari2/maku | https://github.com/okumurari2/maku/releases | UNKNOWN | UNKNOWN |
| 314 | Manifold | stets43 | community-firmware | 1.0.8 | - | 2026-11-26 | open | https://github.com/stets43/Manifold | https://github.com/stets43/Manifold/releases/tag/v1.0.8 | UNKNOWN | UNKNOWN |
| 315 | Manta | delirioux | community-firmware | 1.1 | - | 2026-11-15 | open | https://github.com/delirioux/manta | https://github.com/delirioux/manta/releases/tag/v1.0 | UNKNOWN | UNKNOWN |
| 316 | Mario Texture's GRANA | mongio | community-firmware | 1.9 | - | 2026-11-25 | open | https://github.com/mongio/grana-fm1 | https://github.com/mongio/grana-fm1/releases/tag/v1.9 | UNKNOWN | UNKNOWN |
| 317 | MASIF | thecemeterygates | community-firmware | 0.1 | - | 2026-10-25 | open | https://github.com/thecemeterygates/masif-fm1 | https://github.com/thecemeterygates/masif-fm1/releases/tag/v0.1 | UNKNOWN | UNKNOWN |
| 318 | Matryoshka | glvno | community-firmware | 1.32.0 | - | 2026-11-30 | open | https://github.com/glvno/matryoshka | https://matry0shka.pages.dev/#flash | UNKNOWN | UNKNOWN |
| 319 | MB-1 | leonardolopezchavira | community-firmware | 0.25.1 | - | 2026-11-25 | open | https://github.com/leonardolopezchavira/minibrute-fm1 | https://github.com/leonardolopezchavira/minibrute-fm1/releases/tag/v0.25.1 | UNKNOWN | UNKNOWN |
| 320 | MC-1 | dspaudio | community-firmware | 1.2.0 | - | 2026-10-20 | open | https://github.com/dspaudio/mc-1 | https://dspaudio.github.io/mc-1/install.html | UNKNOWN | UNKNOWN |
| 321 | Melisma | joelio | community-firmware | 1.0 | - | 2026-11-23 | open | https://github.com/joelio/melisma-fm1 | https://github.com/joelio/melisma-fm1/releases/tag/v1.0 | UNKNOWN | UNKNOWN |
| 322 | Melodee | keremimo | community-firmware | v1.6.1 | - | 2026-11-02 | open | https://github.com/keremimo/melodee | https://github.com/keremimo/melodee/releases/tag/v1.6.1 | 668,948 | `8555dc54670a9e39b352e228cf5fb5ecc877fc2b702f19631f155dd85e58ba66` |
| 323 | METRONOME | daviddwlee84 | community-firmware | 0.4 | - | 2026-11-20 | open | https://github.com/daviddwlee84/fm1-metronome | https://github.com/daviddwlee84/fm1-metronome/releases/tag/v0.4 | UNKNOWN | UNKNOWN |
| 324 | MIDIMON | ignis32 | community-firmware | 0.5 | - | 2026-11-08 | open | https://github.com/ignis32/midimonitor_fm1 | https://github.com/ignis32/midimonitor_fm1/releases/tag/v0.5 | UNKNOWN | UNKNOWN |
| 325 | Mighty Arcade | NickCulbertson | community-firmware | 1.0 | - | 2026-11-23 | open | https://github.com/NickCulbertson/FM1-Mighty-Arcade | https://nickculbertson.github.io/FM1-Mighty-Arcade/install/ | UNKNOWN | UNKNOWN |
| 326 | Mighty Arp | NickCulbertson | community-firmware | 1.5 | - | 2026-11-16 | open | https://github.com/NickCulbertson/FM1-Mighty-Arp | https://nickculbertson.github.io/FM1-Mighty-Arp/install/ | UNKNOWN | UNKNOWN |
| 327 | Miku-FM | MichaelAPerry | community-firmware | 0.9 | In development | 2026-11-19 | open | https://github.com/MichaelAPerry/MIKU-FM1 | https://michaelaperry.github.io/MIKU-FM1/install.html | UNKNOWN | UNKNOWN |
| 328 | MIN-1 | Reytian | community-firmware | 0.2.2 | - | 2026-11-05 | open | https://github.com/Reytian/fm1-min1 | https://reytian.github.io/fm1-min1/install/ | UNKNOWN | UNKNOWN |
| 329 | Mini-Tone | eldontyrellcorp | community-firmware | 1.0.5 | - | 2026-10-26 | open | https://github.com/eldontyrellcorp/Mini-Tone | https://github.com/eldontyrellcorp/Mini-Tone/releases/tag/minitone-1.0.3 | UNKNOWN | UNKNOWN |
| 330 | Mini-Vision | eldontyrellcorp | community-firmware | 1.0.1 | - | 2026-10-26 | open | https://github.com/eldontyrellcorp/Mini-Vision | https://github.com/eldontyrellcorp/Mini-Vision/releases/tag/minivision-1.0.1 | UNKNOWN | UNKNOWN |
| 331 | MNM-1 | galfaroth | community-firmware | 1.0.1 | Beta | 2026-10-27 | open | https://github.com/galfaroth/mnm1 | https://galfaroth.github.io/mnm1/webapp/installer/ | UNKNOWN | UNKNOWN |
| 332 | Mocky | Charles Vestal | community-firmware | 0.9.3 | - | 2026-11-29 | open | https://github.com/charlesvestal/fm1-mocky | https://charlesvestal.github.io/fm1-mocky/install/ | UNKNOWN | UNKNOWN |
| 333 | MODELAR | hirakos999 | community-firmware | 0.3 | Beta | 2026-10-22 | open | https://github.com/hirakos999/MODELAR | https://github.com/hirakos999/MODELAR/releases/tag/v0.3 | UNKNOWN | UNKNOWN |
| 334 | Modular-1 | WiggisModular | community-firmware | 1.0.3 | - | 2026-10-14 | open | https://github.com/WiggisModular/Modular-1 | https://github.com/WiggisModular/Modular-1/releases/tag/v1.0.3 | UNKNOWN | UNKNOWN |
| 335 | Modular One | bunglesociety | community-firmware | 0.4.3 | Beta | 2026-11-26 | open | https://github.com/bunglesociety/modular-one | https://github.com/bunglesociety/modular-one/releases/tag/v0.4.3-beta | UNKNOWN | UNKNOWN |
| 336 | MONO2K | InigoHernandez | community-firmware | 1.13 | - | 2026-11-20 | open | https://github.com/InigoHernandez/mono2k | https://github.com/InigoHernandez/mono2k/releases/tag/v1.13 | UNKNOWN | UNKNOWN |
| 337 | Monohull | markterm | community-firmware | 0.2.0 | - | 2026-10-25 | open | https://github.com/markterm/monohull | https://github.com/markterm/monohull/releases/latest | UNKNOWN | UNKNOWN |
| 338 | Moondaw | jaeggerr | community-firmware | 0.3 | Beta | 2026-11-02 | open | https://github.com/jaeggerr/moondaw-fm1 | https://github.com/jaeggerr/moondaw-fm1/releases/tag/v0.3 | UNKNOWN | UNKNOWN |
| 339 | MOPE-1 | slothpallas | community-firmware | 0.5.0 | Beta | 2026-11-21 | open | https://github.com/slothpallas/mope-1 | https://github.com/slothpallas/mope-1/releases/tag/v0.5.0 | UNKNOWN | UNKNOWN |
| 340 | MORPHEUS | benbadio | community-firmware | 1.0.0 | - | 2026-10-19 | open | https://github.com/benbadio/morpheus-fm1 | https://benbadio.github.io/morpheus-fm1/install.html | UNKNOWN | UNKNOWN |
| 341 | MOSS-1 | theowecker | community-firmware | 1.0 | - | 2026-11-14 | open | https://github.com/theowecker/fm1-moss | https://github.com/theowecker/fm1-moss/releases/tag/v1.0 | UNKNOWN | UNKNOWN |
| 342 | Mutable Dreams | kidbee85-beep | community-firmware | 2.4 | - | 2026-11-23 | open | https://github.com/kidbee85-beep/mutable-dreams | https://github.com/kidbee85-beep/mutable-dreams/releases/tag/v2.4 | UNKNOWN | UNKNOWN |
| 343 | M-WORM | RAWJUNGLE | community-firmware | 1.3 | - | 2026-11-28 | open | https://github.com/RAWJUNGLE/M-WORM | https://github.com/RAWJUNGLE/M-WORM/releases/tag/1.3 | UNKNOWN | UNKNOWN |
| 344 | Mycelium | megagott | community-firmware | 1.0 | Test build | 2026-10-14 | open | https://github.com/megagott/mycelium-fm1 | https://github.com/megagott/mycelium-fm1/releases/tag/v1.0-test | UNKNOWN | UNKNOWN |
| 345 | NAIWAN 91 | superposition | community-firmware | 0.1.0 | - | 2026-11-09 | open | https://github.com/superposition/91 | https://superposition.github.io/91/install/ | UNKNOWN | UNKNOWN |
| 346 | NACHTFAHRT | FartyPants | community-firmware | 1.0.2 | - | 2026-11-15 | open | https://github.com/FartyPants/fm1-nachtfahrt | https://github.com/FartyPants/fm1-nachtfahrt/releases/latest | UNKNOWN | UNKNOWN |
| 347 | Nano Freak | Virusiinstaller | community-firmware | 3.0.1 | - | 2026-11-23 | open | https://github.com/Virusiinstaller/nano-freak-fm1 | https://github.com/Virusiinstaller/nano-freak-fm1/releases/tag/Nano-Freak_V3.0.1 | UNKNOWN | UNKNOWN |
| 348 | NCC | fenderberg | community-firmware | 0.7 | - | 2026-11-15 | open | https://github.com/fenderberg/fm1-nc-companion | https://github.com/fenderberg/fm1-nc-companion/releases/tag/v0.6 | UNKNOWN | UNKNOWN |
| 349 | Nauclerus | Mr-Roboto | community-firmware | 1.1.0 | - | 2026-11-21 | open | https://github.com/Mr-Roboto/nauclerus | https://github.com/Mr-Roboto/nauclerus/releases/tag/v1.1.0 | UNKNOWN | UNKNOWN |
| 350 | NEON | LotionOnTheSkin | community-firmware | 0.2 | - | 2026-11-20 | open | https://github.com/LotionOnTheSkin/NEON | https://github.com/LotionOnTheSkin/NEON/releases/tag/v0.2 | UNKNOWN | UNKNOWN |
| 351 | NEURAL JOHNNY | orion-musica | community-firmware | 1.0.0 | - | 2026-11-27 | open | https://github.com/orion-musica/NEURAL-JOHNNY-FM-1 | https://github.com/orion-musica/NEURAL-JOHNNY-FM-1/releases/tag/v1.0.0 | UNKNOWN | UNKNOWN |
| 352 | Niagara Drift | evanyerburgh | community-firmware | 0.4 | - | 2026-12-01 | open | https://github.com/evanyerburgh/niagara-drift | https://evanyerburgh.github.io/niagara-drift/install/ | UNKNOWN | UNKNOWN |
| 353 | NIGHTFALL | SylarPu-X | community-firmware | 0.1.0-green2 | Experimental | 2026-10-21 | open | https://github.com/SylarPu-X/nightfall-fm1 | https://github.com/SylarPu-X/nightfall-fm1/releases/tag/v0.1.0-green2-experimental | UNKNOWN | UNKNOWN |
| 354 | NJA TACK | NjamesZ | community-firmware | 6.28-rc5 | Release candidate | 2026-11-10 | open | https://github.com/NjamesZ/nja-tack-fm1 | https://github.com/NjamesZ/nja-tack-fm1/releases/tag/v6.28-rc5 | UNKNOWN | UNKNOWN |
| 355 | NOCT | Joolo09 | community-firmware | No numbered releases | - | 2026-11-05 | open | https://github.com/Joolo09/noct-fm | https://joolo09.github.io/noct-fm/ | UNKNOWN | UNKNOWN |
| 356 | Noeulim | Uendeligh | community-firmware | 1.0 | - | 2026-11-28 | open | https://github.com/Uendeligh/noeulim-fm1-source | https://github.com/Uendeligh/noeulim-fm1-source/releases/tag/v1.0 | UNKNOWN | UNKNOWN |
| 357 | No Man Sky FM | hericdk | community-firmware | 0.9 | - | 2026-11-02 | open | https://github.com/hericdk/nomanskyFM | https://hericdk.github.io/nomanskyFM/ | UNKNOWN | UNKNOWN |
| 358 | MONK-1 | Charles Vestal | community-firmware | 0.10.1 | - | 2026-11-29 | open | https://github.com/charlesvestal/fm1-monk | https://charlesvestal.github.io/fm1-monk/install/ | UNKNOWN | UNKNOWN |
| 359 | NOIZ DEMONS | spike-the-percussionist | community-firmware | 666 | - | 2026-10-15 | open | https://github.com/spike-the-percussionist/noiz_demons | https://github.com/spike-the-percussionist/noiz_demons/releases/tag/v666 | UNKNOWN | UNKNOWN |
| 360 | Norilsk | nzimas | community-firmware | Build 49 | - | 2026-11-21 | open | https://github.com/nzimas/norilsk | https://nzimas.github.io/norilsk/ | UNKNOWN | UNKNOWN |
| 361 | NU//METAL SKRATCHMASTER PRO | mhellar | community-firmware | 3.0 | - | 2026-11-01 | open | https://github.com/mhellar/numetal-skratchmaster-pro-fm1 | https://mhellar.github.io/numetal-skratchmaster-pro-fm1/ | UNKNOWN | UNKNOWN |
| 362 | nullwave | nullwave-cc | community-firmware | 1.0.0 | - | 2026-12-01 | open | https://github.com/nullwave-cc/fm1 | https://github.com/nullwave-cc/fm1/releases/tag/v0.1.5 | UNKNOWN | UNKNOWN |
| 363 | NYMA | Tentacletunes | community-firmware | 1.0.1 | - | 2026-11-29 | open | https://github.com/Tentacletunes/nyma | https://github.com/Tentacletunes/nyma/releases/tag/v1.0.1 | UNKNOWN | UNKNOWN |
| 364 | OberVave | zvenson | community-firmware | v3.5.5 | - | 2026-11-27 | open | https://github.com/zvenson/obervave | https://github.com/zvenson/obervave/releases/tag/v3.5.5 | 612,280 | `cd9c02f534bd1dbf7799f309f3744de21ab2f7c27a3ad93a290cefc464991f88` |
| 365 | OBSCURA LINE | MammothCheese | community-firmware | 1.1 | - | 2026-11-29 | open | https://github.com/MammothCheese/obscuraline | https://github.com/MammothCheese/obscuraline/releases/tag/v1.1 | UNKNOWN | UNKNOWN |
| 366 | ObsSynth | orianbsilva | community-firmware | 0.2.0 | - | 2026-11-15 | open | https://github.com/orianbsilva/obssynth-fm1 | https://github.com/orianbsilva/obssynth-fm1/releases/tag/v0.1.0 | UNKNOWN | UNKNOWN |
| 367 | OCA-1 | charlesvestal | community-firmware | 0.9.3 | - | 2026-11-29 | open | https://github.com/charlesvestal/fm1-ocarina | https://github.com/charlesvestal/fm1-ocarina/releases/tag/v0.9.3 | UNKNOWN | UNKNOWN |
| 368 | OCTODRONE | pjac1810 | community-firmware | 0.1 | - | 2026-11-09 | open | https://github.com/pjac1810/octodrone | https://github.com/pjac1810/octodrone/releases/tag/v0.1 | UNKNOWN | UNKNOWN |
| 369 | OFFWORLD | swtdr34mz-afk | community-firmware | 0.5.0 | - | 2026-11-26 | open | https://github.com/swtdr34mz-afk/OFFWORLD | https://github.com/swtdr34mz-afk/OFFWORLD/releases/tag/v0.5.0 | UNKNOWN | UNKNOWN |
| 370 | OG Synth | mikejohnsonbeats | community-firmware | 2.2.0 | - | 2026-11-29 | open | https://github.com/mikejohnsonbeats/OG-Synth-source | https://ogsynth.cc/install | UNKNOWN | UNKNOWN |
| 371 | Ombak | MadMooneyham | community-firmware | 1.3 | - | 2026-11-23 | open | https://github.com/MadMooneyham/Ombak | https://github.com/MadMooneyham/Ombak/releases/tag/v1.3 | UNKNOWN | UNKNOWN |
| 372 | OP dream | bertrandhustle2 | community-firmware | 1.2.3 | - | 2026-11-18 | open | https://github.com/bertrandhustle2/skiff | https://github.com/bertrandhustle2/skiff/releases/tag/v1.2.3 | UNKNOWN | UNKNOWN |
| 373 | OpenIFW | rcell233 | community-firmware | 0.4.7-rc18 | Release candidate | 2026-11-26 | open | https://github.com/rcell233/OpenIFW-fm1 | https://rcell233.github.io/OpenIFW-fm1/install/ | UNKNOWN | UNKNOWN |
| 374 | OpenVALive | Tom-Rfid | community-firmware | 0.1.1 | - | 2026-11-27 | open | https://github.com/Tom-Rfid/OpenVALive_FM-1 | https://tom-rfid.github.io/OpenVALive_FM-1/install/ | UNKNOWN | UNKNOWN |
| 375 | OPLBend Tracker | AudrenThibault | community-firmware | 0.4.1 | - | 2026-11-15 | open | https://github.com/AudrenThibault/OPLBend-Tracker | https://github.com/AudrenThibault/OPLBend-Tracker/releases/tag/0.4 | UNKNOWN | UNKNOWN |
| 376 | OPLBOX | LXXero | community-firmware | 0.4.2 | - | 2026-10-24 | open | https://github.com/LXXero/oplbox | https://github.com/LXXero/oplbox/releases/tag/v0.4.2 | UNKNOWN | UNKNOWN |
| 377 | OPN-1 | putchdev | community-firmware | 2.0.1 | - | 2026-11-13 | open | https://github.com/putchdev/opn-1 | https://github.com/putchdev/opn-1/releases/tag/v2.0.1 | UNKNOWN | UNKNOWN |
| 378 | OPX | thomasgregorymarsden-code | community-firmware | 0.2.0 | - | 2026-10-29 | open | https://github.com/thomasgregorymarsden-code/Felucca-opx | https://thomasgregorymarsden-code.github.io/Felucca-opx/webapp/installer/ | UNKNOWN | UNKNOWN |
| 379 | OPX Solo | thomasgregorymarsden-code | community-firmware | 0.2.0 | - | 2026-10-29 | open | https://github.com/thomasgregorymarsden-code/Felucca-opx | https://thomasgregorymarsden-code.github.io/Felucca-opx/opx-solo/webapp/installer/ | UNKNOWN | UNKNOWN |
| 380 | Optimist | w0ts | community-firmware | 0.4 | - | 2026-11-23 | open | https://github.com/w0ts/optimist | https://github.com/w0ts/optimist/releases/tag/v0.4 | UNKNOWN | UNKNOWN |
| 381 | ORBIT | dspaudio | community-firmware | 1.0.1B | - | 2026-11-04 | open | https://github.com/dspaudio/orbit | https://github.com/dspaudio/orbit/releases/latest | UNKNOWN | UNKNOWN |
| 382 | ORBITA | drophlex | community-firmware | 2.0.12 | Beta | 2026-11-19 | open | https://github.com/drophlex/ORBITA | https://github.com/drophlex/ORBITA/releases/tag/v2.0.12 | UNKNOWN | UNKNOWN |
| 383 | OrGigs | orgelbobo | community-firmware | 1.5 | - | 2026-11-25 | open | https://github.com/orgelbobo/orgigs | https://github.com/orgelbobo/orgigs/releases/tag/v1.5 | UNKNOWN | UNKNOWN |
| 384 | orrery | itsmikato | community-firmware | 1.0.1 | - | 2026-11-30 | open | https://github.com/itsmikato/orrery | https://github.com/itsmikato/orrery/releases/tag/v1.0.1 | UNKNOWN | UNKNOWN |
| 385 | PaperLagoon | hacha | community-firmware | 1.1 | - | 2026-11-14 | open | https://github.com/hacha/paperlagoon | https://github.com/hacha/paperlagoon/releases/tag/v1.1 | UNKNOWN | UNKNOWN |
| 386 | Patchwerk | MattKuebrich | community-firmware | 1.0.3 | - | 2026-11-08 | open | https://github.com/MattKuebrich/patchwerk | https://github.com/MattKuebrich/patchwerk/releases/tag/v1.0.3 | UNKNOWN | UNKNOWN |
| 387 | Penumbra | MadMooneyham | community-firmware | 1.14 | - | 2026-11-30 | open | https://github.com/MadMooneyham/Penumbra | https://github.com/MadMooneyham/Penumbra/releases/latest | UNKNOWN | UNKNOWN |
| 388 | Percolator | rev3rend | community-firmware | 1.0 | - | 2026-11-27 | open | https://github.com/rev3rend/percolator | https://github.com/rev3rend/percolator/releases/tag/v1.0 | UNKNOWN | UNKNOWN |
| 389 | PERF-1 | deamonSLINKY | community-firmware | 1.1.0 | - | 2026-11-25 | open | https://github.com/deamonSLINKY/PERF-1 | https://github.com/deamonSLINKY/PERF-1/releases/tag/v1.1.0 | UNKNOWN | UNKNOWN |
| 390 | PHREAK | dagnazty | community-firmware | 1.9 | - | 2026-11-06 | open | https://github.com/dagnazty/phreak-fm1 | https://github.com/dagnazty/phreak-fm1/releases/tag/v1.9 | UNKNOWN | UNKNOWN |
| 391 | Pianola | tokumine | community-firmware | 1.1 | - | 2026-11-21 | open | https://github.com/tokumine/fm1-claire-piano | https://github.com/tokumine/fm1-claire-piano/releases/tag/v1.1 | UNKNOWN | UNKNOWN |
| 392 | picovave | acidsound | community-firmware | No numbered releases | - | 2026-10-24 | open | https://github.com/acidsound/picovave | https://github.com/acidsound/picovave/releases/tag/12822759 | UNKNOWN | UNKNOWN |
| 393 | PIGEON | The Shrimp Blimp | community-firmware | 0.5.0-beta.1 | Beta | 2026-10-21 | open | https://github.com/TheShrimpBlimp/pigeon | https://theshrimpblimp.com/pigeon/ | UNKNOWN | UNKNOWN |
| 394 | PING OS-1 | PINGAUDIO | community-firmware | 1.0.2 | - | 2026-11-27 | open | https://github.com/PINGAUDIO/PING-OS-1 | https://github.com/PINGAUDIO/PING-OS-1/releases/tag/v1.0.2 | UNKNOWN | UNKNOWN |
| 395 | Pink Trombone | stefanolofsson | community-firmware | 0.1 | - | 2026-11-06 | open | https://github.com/stefanolofsson/pinktrombone-fm1 | https://github.com/stefanolofsson/pinktrombone-fm1/releases/tag/v0.1 | UNKNOWN | UNKNOWN |
| 396 | Piterfly | piotrwozniak | community-firmware | 1.2.9 | - | 2026-11-27 | open | https://github.com/piotrwozniak/piterfly | https://github.com/piotrwozniak/piterfly/releases/tag/1.2.9 | UNKNOWN | UNKNOWN |
| 397 | PLAYA | juan-ms2lab | community-firmware | 0.1 | - | 2026-11-10 | open | https://github.com/juan-ms2lab/playa | https://github.com/juan-ms2lab/playa/releases/latest | UNKNOWN | UNKNOWN |
| 398 | Plissken | dustekin | community-firmware | 0.34 | - | 2026-11-29 | open | https://github.com/dustekin/plissken | https://github.com/dustekin/plissken/releases/latest | UNKNOWN | UNKNOWN |
| 399 | Pocket Band | elpabl0 | community-firmware | 0.4 | Experimental | 2026-11-11 | open | https://github.com/elpabl0/pocketband | https://github.com/elpabl0/pocketband/releases/tag/v0.4 | UNKNOWN | UNKNOWN |
| 400 | Polly | Charles Vestal | community-firmware | 0.6.5 | - | 2026-11-29 | open | https://github.com/charlesvestal/fm1-polly | https://charlesvestal.github.io/fm1-polly/ | UNKNOWN | UNKNOWN |
| 401 | POLY5 | questron5000 | community-firmware | 1.3 | - | 2026-11-30 | open | https://github.com/questron5000/poly5 | https://github.com/questron5000/poly5/releases/tag/v1.2 | UNKNOWN | UNKNOWN |
| 402 | POND | superxor | community-firmware | 0.1.2 | - | 2026-11-17 | open | https://github.com/superxor/amb-pond | https://github.com/superxor/amb-pond/releases/tag/v0.1.2 | UNKNOWN | UNKNOWN |
| 403 | PROBLEM 6 | swtdr34mz-afk | community-firmware | 1.6 | - | 2026-11-26 | open | https://github.com/swtdr34mz-afk/PROBLEM-6 | https://github.com/swtdr34mz-afk/PROBLEM-6/releases/tag/v1.6 | UNKNOWN | UNKNOWN |
| 404 | Prysm | NicholasPratt | community-firmware | 1.7 | - | 2026-11-20 | open | https://github.com/NicholasPratt/Prysm | https://github.com/NicholasPratt/Prysm/releases/tag/v1.7 | UNKNOWN | UNKNOWN |
| 405 | PT/FM | hitosu | community-firmware | 1.0 | - | 2026-11-23 | open | https://github.com/hitosu/ptfm | https://github.com/hitosu/ptfm/releases/tag/v1.0 | UNKNOWN | UNKNOWN |
| 406 | Pulhra | 646timur-cell | community-firmware | 1.5.1 | - | 2026-11-02 | open | https://github.com/646timur-cell/pulhra_main | https://github.com/646timur-cell/pulhra_main/releases/tag/v1.5.1 | UNKNOWN | UNKNOWN |
| 407 | PurpleMonkey FM-1 | Quixotic7 | community-firmware | 0.12 | Beta | 2026-11-08 | open | https://github.com/Quixotic7/PurpleMonkeyFM1 | https://quixotic7.github.io/PurpleMonkeyFM1/webapp/installer/ | UNKNOWN | UNKNOWN |
| 408 | P-Vox | HanzVolt | community-firmware | 1.3p | - | 2026-12-01 | open | https://github.com/HanzVolt/P-Vox | https://github.com/HanzVolt/P-Vox/releases/tag/v1.2-7869-fm1 | UNKNOWN | UNKNOWN |
| 409 | QUADRO | matttallison | community-firmware | 1.8 | - | 2026-11-05 | open | https://github.com/matttallison/quadro-fm1 | https://github.com/matttallison/quadro-fm1/releases/tag/1.0 | UNKNOWN | UNKNOWN |
| 410 | Quantum GammaWave | Guillel51 | community-firmware | 2.39.1 | - | 2026-12-01 | open | https://github.com/Guillel51/Quantum-GammaWave | https://guillel51.github.io/Quantum-GammaWave/webapp/installer/ | UNKNOWN | UNKNOWN |
| 411 | Quartet | MammothCheese | community-firmware | 3.2 | - | 2026-11-27 | open | https://github.com/MammothCheese/quartet | https://github.com/MammothCheese/quartet/releases/latest | UNKNOWN | UNKNOWN |
| 412 | QUARTZ | F0nski | community-firmware | 0.11 | - | 2026-11-26 | open | https://github.com/F0nski/quartz | https://github.com/F0nski/quartz/releases/tag/v0.11 | UNKNOWN | UNKNOWN |
| 413 | Quasar | nzimas | community-firmware | No numbered releases | - | 2026-11-03 | open | https://github.com/nzimas/quasar | https://nzimas.github.io/quasar/install.html | UNKNOWN | UNKNOWN |
| 414 | Quod | tulpasoftworks | community-firmware | 0.3 | - | 2026-10-27 | open | https://github.com/tulpasoftworks/quod | https://github.com/tulpasoftworks/quod/releases/tag/v0.1 | UNKNOWN | UNKNOWN |
| 415 | Quorum | zeptosecond-dsp | community-firmware | 1.1.1 | - | 2026-11-03 | open | https://github.com/zeptosecond-dsp/Quorum | https://github.com/zeptosecond-dsp/Quorum/releases/tag/v1.1.1 | UNKNOWN | UNKNOWN |
| 416 | Rainbow mode | joshbartlettband-web | community-firmware | 5 | - | 2026-11-30 | open | https://github.com/joshbartlettband-web/felucca-rainbow | https://joshbartlettband-web.github.io/felucca-rainbow/ | UNKNOWN | UNKNOWN |
| 417 | Rain Tree | adamcharleswilsonmusic-code | community-firmware | 1.3.13 | - | 2026-11-28 | open | https://github.com/adamcharleswilsonmusic-code/Rain-Tree | https://github.com/adamcharleswilsonmusic-code/Rain-Tree/releases/tag/v1.3.13 | UNKNOWN | UNKNOWN |
| 418 | RAKT | chasedeanda | community-firmware | 0.1.8 | - | 2026-11-13 | open | https://github.com/chasedeanda/rakt-fm1 | https://github.com/chasedeanda/rakt-fm1/releases/tag/v0.1.8 | UNKNOWN | UNKNOWN |
| 419 | RAMBEAVER | adamcharleswilsonmusic-code | community-firmware | 745 | - | 2026-10-17 | open | https://github.com/adamcharleswilsonmusic-code/RAMBEAVER | https://github.com/adamcharleswilsonmusic-code/RAMBEAVER/releases/tag/v745 | UNKNOWN | UNKNOWN |
| 420 | RAND | swtdr34mz-afk | community-firmware | 1.1.0 | - | 2026-11-26 | open | https://github.com/swtdr34mz-afk/RAND | https://github.com/swtdr34mz-afk/RAND/releases/tag/v1.1.0 | UNKNOWN | UNKNOWN |
| 421 | RAVE FM 2 | MorrisKraken | community-firmware | 2.0 | - | 2026-11-21 | open | https://github.com/MorrisKraken/ravefm2 | https://github.com/MorrisKraken/ravefm2/releases/tag/v2.0 | UNKNOWN | UNKNOWN |
| 422 | Ravel | De-Pattern | community-firmware | 1.48.0 | - | 2026-11-28 | open | https://github.com/De-Pattern/Ravel_FM1 | https://github.com/De-Pattern/Ravel_FM1/releases/latest | UNKNOWN | UNKNOWN |
| 423 | RDPNO | r-jeb | community-firmware | 0.3.3 | Experimental | 2026-11-23 | open | https://github.com/r-jeb/rdpno-fm1 | https://github.com/r-jeb/rdpno-fm1/releases/tag/v0.3.3 | UNKNOWN | UNKNOWN |
| 424 | RED MASS VAMPIRE OS | karlalex732-dotcom | community-firmware | 0.5.2-beta | Pre-release | 2026-11-01 | open | https://github.com/karlalex732-dotcom/RED-MASS-VAMPIRE-OS-FOR-M-VAVE-FM1 | https://github.com/karlalex732-dotcom/RED-MASS-VAMPIRE-OS-FOR-M-VAVE-FM1/releases/tag/v0.5.2-beta | UNKNOWN | UNKNOWN |
| 425 | REDACTED | DJ Redacted | community-firmware | 0.2.1 | Experimental | 2026-10-11 | unknown | https://fm1-redacted-installer.xrhetor.chatgpt.site/ | https://fm1-redacted-installer.xrhetor.chatgpt.site/ | UNKNOWN | UNKNOWN |
| 426 | REEL-1 | rubenbass | community-firmware | 4.0 | - | 2026-11-29 | open | https://github.com/rubenbass/fm1-reel1 | https://github.com/rubenbass/fm1-reel1/releases/tag/v4.0 | UNKNOWN | UNKNOWN |
| 427 | RemoteFM1 | Quixotic7 | community-firmware | 0.4.0 | - | 2026-11-20 | open | https://github.com/Quixotic7/RemoteFM1 | https://github.com/Quixotic7/RemoteFM1/releases/latest | UNKNOWN | UNKNOWN |
| 428 | ReVo | gggguto | community-firmware | 1.0.0 | - | 2026-11-08 | open | https://github.com/gggguto/ReVo | https://gggguto.github.io/ReVo/install/ | UNKNOWN | UNKNOWN |
| 429 | ReplicantFM1 | DanimanX | community-firmware | 2.0.0 | - | 2026-11-06 | open | https://github.com/DanimanX/ReplicantFM1 | https://danimanx.github.io/ReplicantFM1/install/ | UNKNOWN | UNKNOWN |
| 430 | RhinoTiger | hacha | community-firmware | 1.1 | - | 2026-11-24 | open | https://github.com/hacha/rhinotiger | https://github.com/hacha/rhinotiger/releases/tag/v1.1 | UNKNOWN | UNKNOWN |
| 431 | Rhythmer | JazzyRhythmer | community-firmware | 0.1.1-beta3 | Beta | 2026-11-07 | open | https://github.com/JazzyRhythmer/Rhythmer | https://github.com/JazzyRhythmer/Rhythmer/releases/tag/v0.1.1-beta3 | UNKNOWN | UNKNOWN |
| 432 | RHYTM-SEC-1 | hamperj | community-firmware | 1.4.3 | - | 2026-11-24 | open | https://github.com/hamperj/rhytm-sec-1 | https://github.com/hamperj/rhytm-sec-1/releases/tag/v1.4.3 | UNKNOWN | UNKNOWN |
| 433 | RIDDIM ROOTS | tskorbenko | community-firmware | 0.3.0 | - | 2026-11-03 | open | https://github.com/tskorbenko/riddim-roots-fm1 | https://github.com/tskorbenko/riddim-roots-fm1/tree/HEAD/dist | UNKNOWN | UNKNOWN |
| 434 | Ripple | charlesvestal | community-firmware | 0.6.2 | - | 2026-11-29 | open | https://github.com/charlesvestal/fm1-ripple | https://github.com/charlesvestal/fm1-ripple/releases/tag/v0.6.2 | UNKNOWN | UNKNOWN |
| 435 | roadshow RS-VAVY | AmmarAnnex | community-firmware | 1.0 | - | 2026-11-30 | open | https://github.com/AmmarAnnex/rs-vavy | https://github.com/AmmarAnnex/rs-vavy/releases/tag/v1.0 | UNKNOWN | UNKNOWN |
| 436 | ROM-1 | devrvega | community-firmware | 1.0.0 | - | 2026-11-22 | open | https://github.com/devrvega/ROM-1 | https://devrvega.github.io/ROM-1/install/ | UNKNOWN | UNKNOWN |
| 437 | RudimentSeq | RudimentSeq | community-firmware | 0.1.7 | - | 2026-11-25 | open | https://github.com/RudimentSeq/RudimentSeq-FM1 | https://github.com/RudimentSeq/RudimentSeq-FM1/releases/tag/r0.1.7 | UNKNOWN | UNKNOWN |
| 438 | Ruido | miguelhd | community-firmware | 0.8.0 | - | 2026-11-26 | open | https://github.com/miguelhd/ruido | https://github.com/miguelhd/ruido/releases/tag/v0.8.0 | UNKNOWN | UNKNOWN |
| 439 | RUPTURE | SikkenWorks | community-firmware | 2.1.0 | - | 2026-11-26 | open | https://github.com/SikkenWorks/RUPTURE | https://github.com/SikkenWorks/RUPTURE/releases/tag/V2.1.0 | UNKNOWN | UNKNOWN |
| 440 | S1Vave | AndrewGG88 | community-firmware | 2.0.1 | - | 2026-11-13 | open | https://github.com/AndrewGG88/S1Vave | https://github.com/AndrewGG88/S1Vave/releases/tag/v2.0.1 | UNKNOWN | UNKNOWN |
| 441 | Saadet | keremimo | community-firmware | 1.1.0 | Experimental | 2026-11-28 | open | https://github.com/keremimo/saadet | https://github.com/keremimo/saadet/releases/tag/v1.1.0 | UNKNOWN | UNKNOWN |
| 442 | SAMSARA | tomorrowsman | community-firmware | 1.0.0 | - | 2026-11-17 | open | https://github.com/tomorrowsman/fm1-samsara | https://github.com/tomorrowsman/fm1-samsara/releases/tag/v1.0.0 | UNKNOWN | UNKNOWN |
| 443 | Sardine | delirioux | community-firmware | 1.0.6 | - | 2026-11-08 | open | https://github.com/delirioux/sardine | https://github.com/delirioux/sardine/releases/tag/v1.0.6 | UNKNOWN | UNKNOWN |
| 444 | SATIE-1 | OCKM-STUDIO | community-firmware | 0.1.3 | Beta | 2026-11-10 | open | https://github.com/OCKM-STUDIO/SATIE-1 | https://github.com/OCKM-STUDIO/SATIE-1/releases/tag/v0.1.3-beta | UNKNOWN | UNKNOWN |
| 445 | SARDAB | jrdntnnr | community-firmware | 2.1-preview | Pre-release | 2026-10-13 | open | https://github.com/jrdntnnr/sardab | https://github.com/jrdntnnr/sardab/releases/tag/sardab-v2.1-preview | UNKNOWN | UNKNOWN |
| 446 | Scintilla | joakimeriksson | community-firmware | 0.3.3 | - | 2026-11-25 | open | https://github.com/joakimeriksson/scintilla-fm1 | https://github.com/joakimeriksson/scintilla-fm1/releases/tag/v0.3.3 | UNKNOWN | UNKNOWN |
| 447 | Seamonster Choir | cofab-apps | community-firmware | 2.7.2 | Beta | 2026-11-30 | open | https://github.com/cofab-apps/abyss-1 | https://github.com/cofab-apps/abyss-1/releases/tag/v2.7.2-beta | UNKNOWN | UNKNOWN |
| 448 | Selva1 | deabrewcontato-code | community-firmware | 0.2.0 | - | 2026-10-18 | open | https://github.com/deabrewcontato-code/Selva1 | https://github.com/deabrewcontato-code/Selva1/releases/tag/v0.2.0 | UNKNOWN | UNKNOWN |
| 449 | SEQ-4 | devrvega | community-firmware | 1.0.0 | - | 2026-11-22 | open | https://github.com/devrvega/seq-4 | https://github.com/devrvega/SEQ-4/releases/tag/v1.0.0 | UNKNOWN | UNKNOWN |
| 450 | SHIFL | schwartzworld | community-firmware | 3.0 | Beta | 2026-10-26 | open | https://github.com/schwartzworld/shifl | https://shifl.netlify.app/webapp/installer/ | UNKNOWN | UNKNOWN |
| 451 | Shine On | zvenson | community-firmware | 3.5.2 | - | 2026-11-27 | open | https://github.com/zvenson/shineon | https://github.com/zvenson/shineon/releases/tag/v3.5.2 | UNKNOWN | UNKNOWN |
| 452 | Shorelines | MisterRaw | community-firmware | No numbered releases | - | 2026-11-30 | open | https://github.com/MisterRaw/shorelines | https://misterraw.github.io/shorelines/install/ | UNKNOWN | UNKNOWN |
| 453 | SHRUB | Steve Duda (Xfer Records) | community-firmware | 1.15 | Free | 2026-11-19 | unknown | https://shrub.audio/editor/install | https://shrub.audio/editor/install | UNKNOWN | UNKNOWN |
| 454 | SID-1 | putchdev | community-firmware | 1.0.1 | - | 2026-11-13 | open | https://github.com/putchdev/sid-1 | https://github.com/putchdev/sid-1/releases/tag/v1.0.1 | UNKNOWN | UNKNOWN |
| 455 | SiDJ | thomasj | community-firmware | 1.5.1 | - | 2026-11-07 | open | https://github.com/thomasj/fm1-sidj | https://github.com/thomasj/fm1-sidj/releases/latest | UNKNOWN | UNKNOWN |
| 456 | SIDOU | dsablic | community-firmware | 2.0.1 | - | 2026-11-28 | open | https://github.com/dsablic/sidou | https://github.com/dsablic/sidou/releases/tag/v2.0.1 | UNKNOWN | UNKNOWN |
| 457 | Sill | delirioux | community-firmware | 1.0.4 | - | 2026-11-09 | open | https://github.com/delirioux/sill | https://github.com/delirioux/sill/releases/tag/v1.0.4 | UNKNOWN | UNKNOWN |
| 458 | Sillage | lelacnoir-lab | community-firmware | 3.0.0 | - | 2026-11-27 | open | https://github.com/lelacnoir-lab/Sillage | https://github.com/lelacnoir-lab/Sillage/releases/tag/v3.0.0 | UNKNOWN | UNKNOWN |
| 459 | SIREN | isod89 | community-firmware | 0.10 | Experimental | 2026-11-06 | open | https://github.com/isod89/siren-fm1 | https://github.com/isod89/siren-fm1/releases/tag/v0.10 | UNKNOWN | UNKNOWN |
| 460 | SIX MACHINES | swtdr34mz-afk | community-firmware | 0.1.7 | - | 2026-11-26 | open | https://github.com/swtdr34mz-afk/SIX_MACHINES | https://github.com/swtdr34mz-afk/SIX_MACHINES/releases/tag/v0.1.7 | UNKNOWN | UNKNOWN |
| 461 | Skiff | illuminus5 | community-firmware | v2.7.2 | - | 2026-11-25 | open | https://github.com/illuminus5/skiff | https://github.com/illuminus5/skiff/releases/tag/v2.7.2 | 610,429 | `0702ba6708667e84fd7d28ce474c5315d18beb272490728f0d78f971241c6c6e` |
| 462 | Skiff Atlatl | LIkst4 | community-firmware | 1.2.5 | - | 2026-11-21 | open | https://github.com/LIkst4/skiff-atlatl | https://github.com/LIkst4/skiff-atlatl/releases/tag/V1.2.5 | UNKNOWN | UNKNOWN |
| 463 | SLOOP | isod89 | community-firmware | v2.8.5 | Beta | 2026-11-04 | open | https://github.com/isod89/sloop-fm1 | https://github.com/isod89/sloop-fm1/releases/tag/v2.8.5 | 610,076 | `b0446effb840740a3aa5c386ce004e79334e4f833d48d82a9eb5edbfde92ae67` |
| 464 | SLOOP ALG | shaw-core | community-firmware | ALG05 | Test build | 2026-10-07 | open | https://github.com/shaw-core/Sloop_ALG02 | https://shaw-core.github.io/Sloop_ALG02/webapp/installer/ | UNKNOWN | UNKNOWN |
| 465 | SLOOP Dub | altessproduction | community-firmware | 1.8 | - | 2026-11-20 | open | https://github.com/altessproduction/sloop-dub-fm1 | https://github.com/altessproduction/sloop-dub-fm1/releases/tag/v1.8 | UNKNOWN | UNKNOWN |
| 466 | SLOOP DX7 Banks | majnikool | community-firmware | 2.5-b28 | Test build | 2026-10-09 | open | https://github.com/majnikool/sloop-fm1 | https://fm1.designburgapps.com/ | UNKNOWN | UNKNOWN |
| 467 | SLOOP Floyd FM | René Bohne | community-firmware | 2.4 | - | 2026-10-06 | open | https://github.com/renebohne/sloop-fm1 | https://fm1.designburgapps.com/ | UNKNOWN | UNKNOWN |
| 468 | sloopDX | zvenson | community-firmware | 4.0.2 | Beta | 2026-11-27 | open | https://github.com/zvenson/dxsloop | https://dx7.designburgapps.com/ | UNKNOWN | UNKNOWN |
| 469 | SM-87 | rogerkl | community-firmware | 0.1.2 | - | 2026-11-29 | open | https://github.com/rogerkl/sm-87 | https://github.com/rogerkl/sm-87/releases/tag/v0.1.2 | UNKNOWN | UNKNOWN |
| 470 | Smileyface | pbarilla | community-firmware | 1.3.0 | - | 2026-11-14 | open | https://github.com/pbarilla/smileyface | https://ihavenocluewhatimdoing.com/smileyface/ | UNKNOWN | UNKNOWN |
| 471 | Solinaesque | rev3rend | community-firmware | 1.0 | - | 2026-11-24 | open | https://github.com/rev3rend/solinaesque | https://github.com/rev3rend/solinaesque/releases/tag/v1.0 | UNKNOWN | UNKNOWN |
| 472 | SPAMPY | Spampy-Droid | community-firmware | 1.2 | - | 2026-11-25 | open | https://github.com/Spampy-Droid/SPAMPY-0.0-r949 | https://github.com/Spampy-Droid/SPAMPY-0.0-r949/releases/latest | UNKNOWN | UNKNOWN |
| 473 | Speak37 | genkigenki | community-firmware | 1.0 | - | 2026-10-17 | open | https://github.com/genkigenki/Speak37 | https://github.com/genkigenki/Speak37/releases/tag/v1.0 | UNKNOWN | UNKNOWN |
| 474 | SPELLBOX | pjac1810 | community-firmware | 0.3 | - | 2026-10-28 | open | https://github.com/pjac1810/spellbox | https://github.com/pjac1810/spellbox/releases/latest | UNKNOWN | UNKNOWN |
| 475 | SPIRALFM1 | Spiralfractalplugins | community-firmware | 1.0 | Beta | 2026-10-21 | open | https://github.com/Spiralfractalplugins/spiralfm1 | https://spiralfractalplugins.github.io/spiralfm1/ | UNKNOWN | UNKNOWN |
| 476 | SPLITMILK | MammothCheese | community-firmware | 1.0 | - | 2026-11-11 | open | https://github.com/MammothCheese/SPLITMILK | https://github.com/MammothCheese/SPLITMILK/releases/tag/v1.0 | UNKNOWN | UNKNOWN |
| 477 | SQ-80 | leonardolopezchavira | community-firmware | 0.14.0 | - | 2026-11-19 | open | https://github.com/leonardolopezchavira/sq80-fm1 | https://github.com/leonardolopezchavira/sq80-fm1/releases/tag/v0.14.0 | UNKNOWN | UNKNOWN |
| 478 | SQRL-1 | hed0rah | community-firmware | 1.1.0 | - | 2026-11-03 | open | https://github.com/hed0rah/sqrl-1 | https://github.com/hed0rah/sqrl-1/releases/tag/v1.1.0 | UNKNOWN | UNKNOWN |
| 479 | STACK | perawoga2-coder | community-firmware | 4.19 | Beta | 2026-11-29 | open | https://github.com/perawoga2-coder/stack | https://github.com/perawoga2-coder/stack/releases/tag/v4.19-beta | UNKNOWN | UNKNOWN |
| 480 | Stack Trace CFW | jonludwig1234 | community-firmware | 1.0.0 | - | 2026-11-16 | open | https://github.com/jonludwig1234/fm1-stacktrace-cfw | https://github.com/jonludwig1234/fm1-stacktrace-cfw/releases/tag/v1.0.0-stacktrace | UNKNOWN | UNKNOWN |
| 481 | Stallion | EberonLtd | community-firmware | 1.1 | - | 2026-11-17 | open | https://github.com/EberonLtd/stallion-fm1 | https://github.com/EberonLtd/stallion-fm1/releases/tag/v1.0 | UNKNOWN | UNKNOWN |
| 482 | Stamp Composer | MichaelAPerry | community-firmware | 0.2 beta | Pre-release | 2026-11-03 | open | https://github.com/MichaelAPerry/MPFM1 | https://michaelaperry.github.io/MPFM1/ | UNKNOWN | UNKNOWN |
| 483 | STRANGER SYNTH | swtdr34mz-afk | community-firmware | 0.9.0 | - | 2026-11-26 | open | https://github.com/swtdr34mz-afk/STRANGER_SYNTH | https://github.com/swtdr34mz-afk/STRANGER_SYNTH/releases/tag/v0.9.0 | UNKNOWN | UNKNOWN |
| 484 | Switch Blade | OllieNicklinUK | community-firmware | No numbered releases | - | 2026-10-22 | open | https://github.com/OllieNicklinUK/switchblade | https://ollienicklin.com/switchblade/ | UNKNOWN | UNKNOWN |
| 485 | SY1 | fenderberg | community-firmware | 1.0.0 | - | 2026-11-21 | open | https://github.com/fenderberg/fm1-sy1 | https://github.com/fenderberg/fm1-sy1/releases/tag/v1.0.0 | UNKNOWN | UNKNOWN |
| 486 | Synthesthetic | michaeljsmalley | community-firmware | 0.3 | Beta | 2026-10-30 | open | https://github.com/michaeljsmalley/synthesthetic | https://michaeljsmalley.github.io/synthesthetic/webapp/installer/ | UNKNOWN | UNKNOWN |
| 487 | SynthMaven | KingXeryus | community-firmware | 4.1.4 | - | 2026-11-03 | open | https://github.com/KingXeryus/SynthMaven | https://github.com/KingXeryus/SynthMaven/releases/tag/v4.1.1 | UNKNOWN | UNKNOWN |
| 488 | Tack | oikoaudio | community-firmware | 0.15.0 | - | 2026-11-14 | open | https://github.com/oikoaudio/tack | https://github.com/oikoaudio/tack/releases/tag/v0.15.0 | UNKNOWN | UNKNOWN |
| 489 | Tangram | Mr-Roboto | community-firmware | 1.0 | - | 2026-11-21 | open | https://github.com/Mr-Roboto/fm1-tangram | https://github.com/Mr-Roboto/fm1-tangram/releases/tag/v1.0 | UNKNOWN | UNKNOWN |
| 490 | TastyWaves | marksweiss | community-firmware | 1.0.1 | - | 2026-10-26 | open | https://github.com/marksweiss/tastywaves | https://github.com/marksweiss/tastywaves/releases/tag/v1.0.1 | UNKNOWN | UNKNOWN |
| 491 | Teachie Beachie | davydegravy | community-firmware | No numbered releases | Beta | 2026-11-29 | open | https://github.com/davydegravy/teachie-beachie-fm1 | https://davydegravy.github.io/teachie-beachie-fm1/ | UNKNOWN | UNKNOWN |
| 492 | Tekstuur | barnierg76 | community-firmware | 2.0 | - | 2026-11-14 | open | https://github.com/barnierg76/tekstuur-fm1 | https://github.com/barnierg76/tekstuur-fm1/releases/tag/v2.0 | UNKNOWN | UNKNOWN |
| 493 | Telegram 101 | TexasRADIO | community-firmware | Build 857 | - | 2026-11-23 | open | https://github.com/TexasRADIO/telegram-101-fm1-firmware | https://github.com/TexasRADIO/telegram-101-fm1-firmware/releases/tag/build-857 | UNKNOWN | UNKNOWN |
| 494 | Tessera | Rastapopolix | community-firmware | 3.7.6 | - | 2026-11-26 | open | https://github.com/Rastapopolix/tessera | https://rastapopolix.github.io/tessera/ | UNKNOWN | UNKNOWN |
| 495 | Tether | utopick | community-firmware | 1.0 | - | 2026-11-20 | open | https://github.com/utopick/fm1-pocket | https://github.com/utopick/fm1-pocket/releases/tag/tether-v1.0 | UNKNOWN | UNKNOWN |
| 496 | Textura | leonardoMirabal | community-firmware | 0.3.1 | - | 2026-11-25 | open | https://github.com/leonardoMirabal/textura | https://github.com/leonardoMirabal/textura/releases/tag/textura-v0.3.1 | UNKNOWN | UNKNOWN |
| 497 | THEORY-1 | wave00066 | community-firmware | 1.2 | - | 2026-11-01 | open | https://github.com/wave00066/theory1 | https://github.com/wave00066/theory1/releases/tag/v1.2 | UNKNOWN | UNKNOWN |
| 498 | TheReFmB1rth | AlexanderSeel | community-firmware | 0.1.0-beta.18 | Beta | 2026-10-16 | open | https://github.com/AlexanderSeel/TheReFmB1rth | https://github.com/AlexanderSeel/TheReFmB1rth/releases | UNKNOWN | UNKNOWN |
| 499 | Tidepool | pjh-133 | community-firmware | 1.0.7 | - | 2026-11-01 | open | https://github.com/pjh-133/tidepool-fm1 | https://github.com/pjh-133/tidepool-fm1/releases/tag/v1.0.7 | UNKNOWN | UNKNOWN |
| 500 | Timer Tom | orion-musica | community-firmware | No numbered releases | Beta | 2026-11-26 | open | https://github.com/orion-musica/timer-tom-FM-1 | https://orion-musica.github.io/timer-tom-FM-1/ | UNKNOWN | UNKNOWN |
| 501 | TONIC | RahelPuest | community-firmware | 0.12 | - | 2026-10-25 | open | https://github.com/RahelPuest/tonic-fm1 | https://github.com/RahelPuest/tonic-fm1/releases/tag/v0.12 | UNKNOWN | UNKNOWN |
| 502 | Tonitor | Nuno Zimas | community-firmware | Build 75 | Beta | 2026-11-10 | open | https://github.com/nzimas/tonitor | https://nzimas.github.io/tonitor/install.html | UNKNOWN | UNKNOWN |
| 503 | Tono | pietrobolcato | community-firmware | 0.74.5-opt | - | 2026-11-30 | open | https://github.com/pietrobolcato/tono | https://github.com/pietrobolcato/tono/releases/tag/v0.74.2-opt | UNKNOWN | UNKNOWN |
| 504 | TransitFM1 | Quixotic7 | community-firmware | 0.1.4 | - | 2026-11-05 | open | https://github.com/Quixotic7/TransitFM1 | https://github.com/Quixotic7/TransitFM1/releases/tag/v0.1.4 | UNKNOWN | UNKNOWN |
| 505 | TRAPSTATION OS | sog-maker | community-firmware | 1.1.0.2 | - | 2026-11-16 | open | https://github.com/sog-maker/trapstation-os | https://github.com/sog-maker/trapstation-os/releases/tag/v1.1.0.2 | UNKNOWN | UNKNOWN |
| 506 | TRIBAL MIKE | orion-musica | community-firmware | 1.3.2 | - | 2026-12-01 | open | https://github.com/orion-musica/3310_FM-1 | https://orion-musica.github.io/3310_FM-1/ | UNKNOWN | UNKNOWN |
| 507 | TRIBE | apiel | community-firmware | 0.3 | Beta | 2026-10-22 | open | https://github.com/apiel/fm1-tribe | https://apiel.github.io/fm1-tribe/#install | UNKNOWN | UNKNOWN |
| 508 | Trireme | ignis32 | community-firmware | 0.1.1 | - | 2026-10-20 | open | https://github.com/ignis32/trireme_fm1 | https://github.com/ignis32/trireme_fm1/releases/tag/v0.1.1 | UNKNOWN | UNKNOWN |
| 509 | Trumpagotchi | adamcharleswilsonmusic-code | community-firmware | 1.0.1 | - | 2026-11-11 | open | https://github.com/adamcharleswilsonmusic-code/Trumpagotchi | https://github.com/adamcharleswilsonmusic-code/Trumpagotchi/releases/tag/v1.0.1 | UNKNOWN | UNKNOWN |
| 510 | Tuna | delirioux | community-firmware | 1.2 | - | 2026-11-04 | open | https://github.com/delirioux/tuna | https://delirioux.github.io/tuna/ | UNKNOWN | UNKNOWN |
| 511 | Typhoon | ignis32 | community-firmware | 0.5 | Alpha | 2026-11-01 | open | https://github.com/ignis32/typhoon_fm1 | https://github.com/ignis32/typhoon_fm1/releases/tag/v0.5 | UNKNOWN | UNKNOWN |
| 512 | U0U | youlisse | community-firmware | 0.4 | Pre-release | 2026-11-20 | open | https://github.com/youlisse/U0U | https://github.com/youlisse/U0U/releases/tag/v0.4 | UNKNOWN | UNKNOWN |
| 513 | Unholy Union | actuallysparky | community-firmware | 0.2.3 | Beta | 2026-10-13 | open | https://github.com/actuallysparky/FM-1-Unholy-Union-generative-drone-firmware | https://github.com/actuallysparky/FM-1-Unholy-Union-generative-drone-firmware/releases/tag/v0.2.3 | UNKNOWN | UNKNOWN |
| 514 | Vallée | tammygucci | community-firmware | 1.1 | - | 2026-11-29 | open | https://github.com/tammygucci/valee | https://github.com/tammygucci/valee/releases/tag/v1.1 | UNKNOWN | UNKNOWN |
| 515 | Veffbox | galfaroth | community-firmware | 0.11.0 | - | 2026-11-13 | open | https://github.com/galfaroth/veffbox | https://github.com/galfaroth/veffbox/releases/tag/v0.11.0 | UNKNOWN | UNKNOWN |
| 516 | VESPER | fatcatstudios-hub | community-firmware | 2.0.2 | - | 2026-11-09 | open | https://github.com/fatcatstudios-hub/vesper-fm1 | https://github.com/fatcatstudios-hub/vesper-fm1/releases/tag/vesper-2.0.2 | UNKNOWN | UNKNOWN |
| 517 | VIBE FM Link | zvenson | community-firmware | 0.4 | - | 2026-11-07 | open | https://github.com/zvenson/vibe-link | https://github.com/zvenson/vibe-link/releases/tag/v0.4 | UNKNOWN | UNKNOWN |
| 518 | Viber | ant25fr | community-firmware | 1.2 | - | 2026-11-22 | open | https://github.com/ant25fr/viber | https://github.com/ant25fr/viber/releases/tag/v1.2 | UNKNOWN | UNKNOWN |
| 519 | VIRGO | mongio | community-firmware | 0.6.3 | - | 2026-11-24 | open | https://github.com/mongio/virgo-fm1 | https://github.com/mongio/virgo-fm1/releases/tag/v0.6.3 | UNKNOWN | UNKNOWN |
| 520 | VISCERA:TAPE | De-Pattern | community-firmware | 2.9.2 | In testing | 2026-11-22 | open | https://github.com/De-Pattern/viscera | https://github.com/De-Pattern/viscera/releases/tag/v2.9.2 | UNKNOWN | UNKNOWN |
| 521 | VizardFM | grownseed | community-firmware | 0.4.5 | - | 2026-11-30 | open | https://github.com/grownseed/vizardfm | https://github.com/grownseed/vizardfm/releases/tag/v0.4.1 | UNKNOWN | UNKNOWN |
| 522 | VNL-1 | pianomansam | community-firmware | 0.9.2 | - | 2026-11-15 | open | https://github.com/pianomansam/fm1-vnl | https://github.com/pianomansam/fm1-vnl/releases/tag/v0.9.2 | UNKNOWN | UNKNOWN |
| 523 | Volna | MaxMaximoff | community-firmware | 1.1 | - | 2026-11-21 | open | https://github.com/MaxMaximoff/volna | https://github.com/MaxMaximoff/volna/releases/tag/v1.1 | UNKNOWN | UNKNOWN |
| 524 | WaveLoop FM-1 | ELI7VH | community-firmware | 1.0.5.2-midi23 | - | 2026-10-09 | open | https://github.com/ELI7VH/Felucca | https://eli7vh.github.io/Felucca/ | UNKNOWN | UNKNOWN |
| 525 | White Rabbit | NoCompile Lab | community-firmware | 0.9.8 | - | 2026-11-19 | unknown | https://nocompile.com/whiterabbit/install/ | https://nocompile.com/whiterabbit/install/ | UNKNOWN | UNKNOWN |
| 526 | winampFM | hericdk | community-firmware | 0.9 | - | 2026-11-02 | open | https://github.com/hericdk/winampFM | https://hericdk.github.io/winampFM/ | UNKNOWN | UNKNOWN |
| 527 | X0X | Charles Vestal | community-firmware | v1.3.1 | - | 2026-11-29 | open | https://github.com/charlesvestal/fm1-x0x | https://github.com/charlesvestal/fm1-x0x/releases/tag/v1.3.1 | 609,682 | `bf42d520804739ce298ebbfdb13176731851b85f95c4c451ce646bc31f91d07b` |
| 528 | X0X Extended Edition | Acultur8 | community-firmware | 0.1.60-stoppedtrace | Experimental | 2026-11-02 | open | https://github.com/keyboy250/fm1-x0x-acultur8 | https://keyboy250.github.io/fm1-x0x-acultur8/experimental/0.1.9-query/promo/ | UNKNOWN | UNKNOWN |
| 529 | X0X Live | copych | community-firmware | 1.2.1-live12 | Experimental | 2026-11-20 | open | https://github.com/copych/fm1-x0x | https://copych.github.io/fm1-x0x/install/ | UNKNOWN | UNKNOWN |
| 530 | X0X-RMX | Mr-Roboto | community-firmware | 1.1.0 | - | 2026-10-18 | open | https://github.com/Mr-Roboto/fm1-x0x-rmx | https://mr-roboto.github.io/fm1-x0x-rmx/install/ | UNKNOWN | UNKNOWN |
| 531 | XENOLITH | CaptainChronosis | community-firmware | 1.0 | Experimental | 2026-11-10 | open | https://github.com/CaptainChronosis/XENOLITH | https://github.com/CaptainChronosis/XENOLITH/releases/tag/v1.0 | UNKNOWN | UNKNOWN |
| 532 | XMOD | KotMorderca | community-firmware | 1.2.1 | - | 2026-11-13 | open | https://github.com/KotMorderca/XMOD | https://github.com/KotMorderca/XMOD/releases/tag/v1.2.1 | UNKNOWN | UNKNOWN |
| 533 | Yanfei | izumoe | community-firmware | No numbered releases | - | 2026-10-21 | open | https://github.com/izumoe/yanfei | https://izumoe.github.io/yanfei/ | UNKNOWN | UNKNOWN |
| 534 | Yehnah | Mello-D | community-firmware | 0.1.0 | Pre-release | 2026-11-16 | open | https://github.com/Mello-D/yehnah | https://github.com/Mello-D/yehnah/releases/tag/v0.1.0 | UNKNOWN | UNKNOWN |
| 535 | ZEN-1 | aceyprime | community-firmware | 1.2 | - | 2026-10-21 | open | https://github.com/aceyprime/zen-1 | https://aceyprime.github.io/zen-1/install/ | UNKNOWN | UNKNOWN |
| 536 | ZENITH-1 | sparky480v | community-firmware | 1.0 | - | 2026-11-18 | open | https://github.com/sparky480v/zenith-1 | https://github.com/sparky480v/zenith-1/releases/tag/v1.0 | UNKNOWN | UNKNOWN |
| 537 | Zodiac | stephencummins | community-firmware | 1.0.0 | - | 2026-11-23 | open | https://github.com/stephencummins/fm1-zodiac | https://github.com/stephencummins/fm1-zodiac/releases/tag/v1.0.0 | UNKNOWN | UNKNOWN |
| 538 | zp12 | zvenson | community-firmware | 3.0 | - | 2026-11-27 | open | https://github.com/zvenson/zp12 | https://zp12.designburgapps.com/ | UNKNOWN | UNKNOWN |

## 11. Watch list on fm1-editor.com/firmware/ (170 items, "cannot be installed on an FM1 yet")

| Name | Author | URL |
| --- | --- | --- |
| AEther | twaroshinto | https://github.com/twaroshinto/AEther |
| AETHER-FM1 | jeanlucmouton30-jpg | https://github.com/jeanlucmouton30-jpg/AETHER-FM1 |
| AMBII | MilkBoyG | https://github.com/MilkBoyG |
| Analog Summer | blueshift96 | https://github.com/blueshift96 |
| ANATOMIX VOXINATOR | profikid | https://github.com/profikid/fm1-anatomix-voxinator |
| ANTHEM | jaak-stjaaques | https://github.com/jaak-stjaaques/Anthem |
| ARCADE RAT | jonludwig1234 | https://github.com/jonludwig1234/stack-trace-arcade-rat-fm1 |
| ASS-ID | altessproduction | https://github.com/altessproduction/ASS-ID_FM1 |
| Atmosphere OS | codemtm | https://github.com/codemtm/fm1-atmosphere-os |
| Beat It | epidex | https://github.com/epidex/beat-it |
| Betis Mode | cotrino | https://github.com/cotrino/fm1-betis-mode |
| BGIRL FM-1 | track-forge | https://github.com/track-forge/bgirl-fm1 |
| Bliss Box | manzanita-research | https://github.com/manzanita-research/bliss-box |
| Blop | OSR-Experiment | https://github.com/OSR-Experiment/OSR-1 |
| BlueHare | tristanosuriani | https://github.com/tristanosuriani/bluehare |
| BREAK//174 | EremanSim | https://github.com/EremanSim/Fm1dnbchatgpt |
| Bump It | epidex | https://github.com/epidex/bump-it |
| CANON-4 | davidpryan | https://github.com/davidpryan/canon-4 |
| Capy | trapperl | https://github.com/trapperl/capy-fm1 |
| Cat Piano | thefriendlyhedgehog | https://github.com/thefriendlyhedgehog/FM-Cat1 |
| CHiP-FM1 | jeffwebb-to | https://github.com/jeffwebb-to/chip-fm1 |
| CLEPSYDRA | jaak-stjaaques | https://github.com/jaak-stjaaques/Clepsydra |
| CLOCKBOX | andymann | https://github.com/andymann/clockbox-v3-mvave-fm1 |
| COMPOSER | cindulasai | https://github.com/cindulasai/fm1-composer |
| Compás Tekno | MarcoCasanova00 | https://github.com/MarcoCasanova00/compas-tekno |
| Chrome Boy Studio Portable | ColdChrome | https://github.com/ColdChrome/Chrome-Boy-Studio-Portable |
| Contagion | Kayman18 | https://github.com/Kayman18/Contagion |
| CRATE | zisonzishen | https://github.com/zisonzishen/crate-fm1 |
| DCS-FM1 | designloves2 | https://github.com/designloves2/DCS-FM1 |
| Deal or No Deal | Kiwi3p | https://github.com/Kiwi3p/fm1-deal-or-no-deal |
| d-fiddy | lewhomusic | https://github.com/lewhomusic/d-fiddy |
| Dino Band | maasanto | https://github.com/maasanto/dino-band |
| Doinua | ekhve | https://github.com/ekhve/Doinua |
| Doodler | MidiHax | https://github.com/MidiHax/fm1-doodler |
| drift-fm1 | I-am-MaxPower | https://github.com/I-am-MaxPower/drift-fm1 |
| DriftSeq | johnskiller | https://github.com/johnskiller/driftseq |
| DUBWISE | aviron3 | https://github.com/aviron3/fm-1 |
| Erik37 | genkigenki | https://github.com/genkigenki/erik37 |
| FAÍSCA | mbbaril | https://github.com/mbbaril/faisca |
| FLIPERAMA | saulofilho | https://github.com/saulofilho/fliperama-fm1 |
| FM1 Arcade | nucleoid | https://github.com/nucleoid/fm1-games |
| FM1 CONSOLE | domjancik | https://github.com/domjancik/fm1-agent-console |
| FM1-CPC-Tracker | CPC-CrackY | https://github.com/CPC-CrackY/FM1-CPC |
| FM-1 Ear Trainer | lucanenni | https://github.com/lucanenni/fm1-ear-trainer |
| FM1 Dark | cindulasai | https://github.com/cindulasai/fm1-dark |
| fm1-1971 | synthi | https://github.com/synthi/fm1-1971 |
| fm1-8p | ericdahl-dev | https://github.com/ericdahl-dev/fm1-8p |
| FM-1 Battle | MetaCorp | https://github.com/MetaCorp/fm1-battle-firmware |
| fm1-beets | mattb | https://github.com/mattb/fm1-beets |
| fm1-botanica | larkindom | https://github.com/larkindom/fm1-botanica |
| fm1-ctrl | johnskiller | https://github.com/johnskiller/fm1-ctrl |
| fm1-divisor | ReplicantTech | https://github.com/ReplicantTech/fm1-divisor |
| fm1-doom | Keitark | https://github.com/Keitark/fm1-doom |
| FM-1 Felucca-Tutor | wochende | https://github.com/wochende/FM-1-Felucca-Tutor |
| fm1-harmonica | jsopdebeeck | https://github.com/jsopdebeeck/fm1-harmonica |
| fm1-insert-coin | DarkHelmet67 | https://github.com/DarkHelmet67/fm1-insert-coin |
| fm1-m1 | mwedmark | https://github.com/mwedmark/fm1-m1 |
| FM1 MDX karaoke player | Keitark | https://github.com/Keitark/fm1-mdx |
| fm-1-monomachine | sirpearson | https://github.com/sirpearson/fm-1-monomachine |
| FM1 Move | Nicodesy06 | https://github.com/Nicodesy06/FM1-MOVE |
| FM1-Lab | albinoIguana | https://github.com/albinoIguana/FM1-Lab |
| FM1-Hero | g0rst | https://github.com/g0rst/Fm1-Hero |
| FM-1 NACHTBAR | FartyPants | https://github.com/FartyPants/fm1-nachtbar |
| fm1-modes | NikkiKoole | https://github.com/NikkiKoole/fm1-modes |
| fm1-p6 | Jonbenderr | https://github.com/Jonbenderr/fm1-p6 |
| FM-1 Piano | FartyPants | https://github.com/FartyPants/fm1-piano |
| fm1-polyseq | NOVALENTI | https://github.com/NOVALENTI/fm1-polyseq |
| fm1-sampler | ferluht | https://github.com/ferluht/fm1-sampler |
| FM-1 Studio Tess | jamesusmusic | https://github.com/jamesusmusic/fm1-studio-tess |
| fm1-t1 | tensor-programming | https://github.com/tensor-programming/fm1-t1 |
| FM1 Tape Loop | MikeeTeevee | https://github.com/MikeeTeevee/ferrum |
| fm1-wave | johnskiller | https://github.com/johnskiller/fm1-wave |
| fm1-zed | cmlarsen | https://github.com/cmlarsen/fm1-zed |
| FM-23 | MarcoCasanova00 | https://github.com/MarcoCasanova00/FM-23 |
| FM2K | jukejutsu | https://github.com/jukejutsu/fm2000 |
| FM80S | y6zkcqnf5r-hue | https://github.com/y6zkcqnf5r-hue/fm1-fm80s |
| fm-dub | imijes | https://github.com/imijes/fm-dub |
| FM-PLAITS | netroxic | https://github.com/Narti-Live/fm1-fm-plaits |
| FM Stud1o | MPASTEAU | https://github.com/MPASTEAU/FM-Stud1o-FM-1-Firmware |
| FM-Tracker | drok123 | https://github.com/drok123/FM-Tracker |
| FORM | HanzVolt | https://github.com/HanzVolt/form |
| FOUROBOROS | Ignignot | https://github.com/Ignignot/fouroboros-v1-installer |
| Frown of Misery | andiogenes | https://github.com/andiogenes/frown-of-misery-1 |
| genAMB | Kayman18 | https://github.com/Kayman18/FM1-genAMB |
| GhettoMachine | siddholdenried-del | https://github.com/siddholdenried-del/ghettomachine |
| Glitchbox | erikdevos | https://github.com/erikdevos/glitchbox |
| GlitchDrums | distraub | https://github.com/distraub/glitchdrums-fm1 |
| GLOAM | davidpryan | https://github.com/davidpryan/gloam |
| Glory Pad | juampygalan93-bit | https://github.com/juampygalan93-bit/glory-pad-fm1 |
| GNOMNOM | WisestWizard | https://github.com/WisestWizard/gnomnom |
| Haave | thebrodi | https://github.com/thebrodi/fm1-haave |
| HMS Ouroloops | brotschuh | https://github.com/brotschuh/ouroloops |
| Isle of Bears | richardvt | https://github.com/richardvt/isle-of-bears-fm1 |
| IVee | awolace | https://github.com/awolace/IVee |
| JD-XI-prog | sbadleterrible-sketch | https://github.com/sbadleterrible-sketch/JD-XI-prog |
| JUNGLE OS | RahelPuest | https://github.com/RahelPuest/jungle-os-fm1 |
| KEY ASSIST | chathuraed | https://github.com/chathuraed/fm1-key-assist |
| K-GLITCH | Guizmoh | https://github.com/Guizmoh/K-Glitch |
| KIRA-9 | CodingSlapfu | https://github.com/CodingSlapfu/KIRA-9 |
| KNOTS | jaak-stjaaques | https://github.com/jaak-stjaaques/Knots |
| LEDGER-4 | davidpryan | https://github.com/davidpryan/ledger-4 |
| Lilliput | nzimas | https://github.com/nzimas/lilliput |
| Lunar Modulator | ip2k | https://github.com/ip2k/lunar-modulator |
| MD-One | d0pe1 | https://github.com/d0pe1/md-one |
| MicroPython for the M-VAVE FM-1 | HowManyOliversAreThere | https://github.com/HowManyOliversAreThere/micropython-mvave-fm1 |
| Mini-Grain | eldontyrellcorp | https://github.com/eldontyrellcorp/Mini-Grain |
| MINIMAL-1 | typodok | https://github.com/typodok/MINIMAL-1 |
| MiniTraxFM | GuinanNo1 | https://github.com/GuinanNo1/fm1-minitrax |
| Moonglass | killerboof | https://github.com/killerboof/moonglass-fm1 |
| more chords | rosen-wav | https://github.com/rosen-wav/more-chords-M-VAVE-FM-1-Custom-Firmware |
| MRC Synth | JulesMarecaille | https://github.com/JulesMarecaille/mrc-synth |
| Mutable Dreams 1.1 Ghoul | alexwlloyd | https://github.com/alexwlloyd/mutable-dreams-ghoul-site |
| MVAVE FM1 Verbalizer | antfriend | https://github.com/antfriend/MVAVE-FM1-Verbalizer |
| mvave-fm1-mpe | monch1962 | https://github.com/monch1962/mvave-fm1-mpe |
| MYCEL-8 | davidpryan | https://github.com/davidpryan/mycel-8 |
| My Name is Mod | yentzee | https://github.com/yentzee/My-Name-is-Mod |
| NAO-1 | jaak-stjaaques | https://github.com/jaak-stjaaques |
| NESynth | ChanceTheMaker | https://github.com/ChanceTheMaker/NESynth-FM1-SMK |
| NOICE VOICE | mrjoshida | https://github.com/mrjoshida/noice-voice |
| NoteSorcery | catacombius | https://github.com/catacombius/NoteSorcery |
| NSX39 Pocket Miku | AL-255 | https://github.com/AL-255/nsx39-fm1-firmware |
| ODeath WAVE-1 | gybe808-dotcom | https://github.com/gybe808-dotcom/FeluccaWavetableOdeathMod |
| Oktowave | PierreArnaudGUYOT | https://github.com/PierreArnaudGUYOT |
| OndaDream | Teryox77 | https://github.com/Teryox77 |
| Opslix | FroggyDenim | https://github.com/FroggyDenim/Opslix |
| OrganVave | ruppert | https://github.com/ruppert/organvave |
| P1Onken Type P.fm1 | AkirakoSaintJust | https://github.com/AkirakoSaintJust |
| PALEOTONE | fantasmoslam | https://github.com/fantasmoslam |
| Patricktronics | gaumondp | https://github.com/gaumondp/patricktronics |
| Pelucco | Gadlele | https://github.com/Gadlele/Pelucco |
| Pin Head | TruBitTech | https://github.com/TruBitTech/pinhead |
| PLUMB | jaak-stjaaques | https://github.com/jaak-stjaaques/Plumb |
| Pocket Poly | WisestWizard | https://github.com/WisestWizard/pocketpoly |
| REGENT-4 | davidpryan | https://github.com/davidpryan/regent-4 |
| REGGAE-OS | KemstheSage | https://github.com/KemstheSage/reggae-os |
| RELAY-16 | davidpryan | https://github.com/davidpryan/fm1-relay |
| RetroDash | nasonliu | https://github.com/nasonliu/retrodash |
| Rhizome | Dr-John-8bits | https://github.com/Dr-John-8bits/rhizome |
| Riddim | saulofilho | https://github.com/saulofilho/riddim-fm1 |
| RIFT | Vaayaa | https://github.com/Vaayaa/rift-fw |
| RIFT by mykeln | mykeln | https://github.com/mykeln/fm1-rift |
| Rocket OS | cmlarsen | https://github.com/cmlarsen/fm1-rocket-os |
| roland | andiogenes | https://github.com/andiogenes/roland |
| SIGNAL GARDEN | hvemnd | https://github.com/hvemnd/signal-garden |
| SLAP-5 | CodingSlapfu | https://github.com/CodingSlapfu/SLAP-5 |
| SLICE64-FM | jeymadcat-ops | https://github.com/jeymadcat-ops |
| Sober Groove | orion-musica | https://github.com/orion-musica |
| Spooky | hvemnd | https://github.com/hvemnd/spooky-stable-v2 |
| SPOOL-4 | davidpryan | https://github.com/davidpryan/spool-4 |
| TamaMPE | tamabotmusic | https://github.com/tamabotmusic/tamampe |
| TERRACE-8 | davidpryan | https://github.com/davidpryan/terrace-8 |
| Tinsel | joelio | https://github.com/joelio/tinsel-fm1 |
| TRI-6 FM-1 | fergroan-sketch | https://github.com/fergroan-sketch/tri6-fm1 |
| TripDeck | anonymousacademe | https://github.com/anonymousacademe/FM-1-TripDeck |
| TUNNEL FM-1 | fergroan-sketch | https://github.com/fergroan-sketch/tunnel-fm1 |
| UNIBOX | chinotto1 | https://github.com/chinotto1/unibox |
| UNIVERSYNTH | futumixxx | https://github.com/futumixxx/universynth-fm1 |
| URANUS 88 | hagan66 | https://github.com/hagan66/uranus88 |
| Vapor Loop | Execode765 | https://github.com/Execode765/vapor-loop |
| Vector37 | genkigenki | https://genkigenki.github.io/smk37/#fm1 |
| VEGETAL | capitanplaneta80-create | https://github.com/capitanplaneta80-create/vegetal-fm1 |
| Velo | charlesvestal | https://github.com/charlesvestal/fm1-velocity |
| VirtuoX | telespial | https://github.com/telespial/virtuox-mvave-fm1 |
| VoiceTest | Plieuw | https://github.com/Plieuw/voicetest |
| Vostok | g0rst | https://github.com/g0rst/VostockFM-1 |
| Wild | saintpid | https://github.com/saintpid/wild |
| WitchBox | davidpryan | https://github.com/davidpryan/witchbox |
| WT-2 | DedrichVonDorn | https://github.com/DedrichVonDorn/wt2-fm1-firmware |
| Wulzie | woolydawg5 | https://github.com/woolydawg5/wulzie |
| Zombie FM-1 | Joolo09 | https://joolo09.github.io/zombie-fm1-web/ |

## 12. Open questions (UNKNOWN)

- FM-1 USB VID/PID
- Download location of stock V13, V09 (and V08/V10 seen only in vendor logs)
- Official Open V13 binary
- Direct asset URLs, sizes and checksums for the ~520 community entries that were not sampled (only listing metadata recorded)
- Cipher of stock auxiliary members isd_config.ini / script.ver / farg.cfg / blimit.bin
- Meaning of 'NTFS' in the FM-1-NTFS package name
- Baud Girl FM-1+VA file sizes (not downloaded)

## 13. Importer recommendations

1. fm1-editor: fetch `/firmware/` (or the raw GitHub copy), parse articles, key on the `id` slug, diff on `data-updated`. Treat it as an index only.
2. Per project: resolve `github.com/<owner>/<repo>/releases/latest`, read `releases/expanded_assets/<tag>`, pick `*.fwsc` whose name has no `smk37`/`mke`/`starry` suffix, verify against the published `sha256:` digest. Fall back to the GitHub API with a user-supplied token for full history (60 requests/hour unauthenticated is not enough for 527 repos).
3. m-vave: read `downloads-data.*.js`, filter `supports` contains `fm-1`, HEAD the OSS URL and compare `ETag`; archive every new `FM-1.fwsc` by its decoded identity (`FM-1_0nn`) because the URL is overwritten on each release.
4. Validate every `.fwsc` with the documented layout (slots, header CRC, table CRC, member CRCs) before caching; reject anything whose flash member is not exactly one type-0 image of a multiple of 4096 bytes, as the official updater does.
5. Keep licences attached: stock V14/V16 have no stated licence (cache only), stock V15 and the boot/update resources are Apache-2.0 via fm1_open, community firmware is mostly GPL-3.0.

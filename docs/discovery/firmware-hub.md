# The Firmware Hub (thefirmwarehub.com) - integration discovery

Snapshot taken 2026-12-01 13:02-13:10 UTC. Companion data: `firmware-hub-catalog.json` (same directory).
Samples: `vendor/hub-samples/` (three `.fwsc` packages, not executed).

Everything below was observed in HTTP responses or file bytes unless it is marked UNKNOWN or "not fetched".
Request budget used: 8 requests to thefirmwarehub.com, 5 to api.github.com, 3 release downloads from github.com,
2 to raw.githubusercontent.com. User-Agent `Mozilla/5.0 fm1box-research`, no login, no cookies.

## 1. Bottom line for the importer

1. The hub is a **static site with one public JSON catalogue**: `GET https://thefirmwarehub.com/catalog.json`.
   No auth, no API key, no pagination, CORS `*`. That file is the only thing the hub offers to third-party apps.
2. The hub **publishes written rules for apps** (KB section "Using the hub's firmware list"):
   read `catalog.json` **at most once a day**, with an identifying User-Agent, **do not read the pages**, and
   **download packages from the makers' releases, not from the hub**. `robots.txt` backs this with
   `Disallow: /fw/` (packages, card pictures) and `Disallow: /src/` (source mirrors).
3. So the supported acquisition method is: hub `catalog.json` for metadata + pinned SHA-256, then the
   **maker's GitHub release asset** for the bytes, verified against the catalogue `sha256`. This was tested end to end
   on three firmwares: hashes matched byte for byte.
4. The catalogue only carries the **newest checked release** per firmware. Version history must come from each
   maker's GitHub releases.
5. The hub lists **open-source firmwares only**. Closed-source ones are either a hard-coded "link only" card
   (Baud Girl FM-1+VA) or a one-line pointer (Groove OS). Neither is in `catalog.json`.

## 2. Site technology

| Item | Finding | Evidence |
|---|---|---|
| Kind | Static, generated single-page HTML with inline vanilla JS. No framework bundle, no Supabase/Firebase/Next. | Home page is one 270 KB HTML file; header comment: "tools/make_fm1.py writes it as fm1/index.html ... the catalogue is fm1/catalog.json (tools/fm1_sync.py)" |
| Hosting | Cloudflare in front (`server: cloudflare`, `cf-cache-status: HIT`). Origin is nginx per a comment in the page script ("nginx answered 403 for 36 minutes" on 11.11.2026). | Response headers, page source |
| Data source | `catalog.json`, fetched client side as `catalog.json?YYYY-MM-DD` (the date is only a cache key). Search, kind filters and sorting all run in the browser over that one array. | Page script `catLoad()` |
| Sync | The hub polls every listed GitHub repository "several times a day", mirrors the newest release that passes its checks and pins its SHA-256. | KB "What the hub checks" |
| Install path on the site | In-browser WebMIDI (Chrome/Edge): fetch package, check identity + SHA-256, then the USB-MIDI update protocol. | Page script (`fm1pkg.js`, `fm1ota.js` inlined, GPL-3.0-only, (C) Leo Kuroshita) |
| Site code licence | Page header says `SPDX-License-Identifier: GPL-3.0-only (C) 2026 Sven Trogus`. A public repository for the hub itself was **not found** (not among the public repos of GitHub user `zvenson`). | Page source; `GET api.github.com/users/zvenson/repos` |
| Service worker | `/sw.js` is referenced (serves the last good catalogue copy to the site). Not fetched. | Page source |
| Analytics | Matomo at `matomo.designburgapps.com`. | Page source |
| Login | None anywhere in the flows examined. | - |

## 3. Verified endpoints

### 3.1 `GET https://thefirmwarehub.com/catalog.json` - the catalogue (auth: none)

Response headers (trimmed):

```
HTTP/2 200
content-type: application/json
content-length: 957845
access-control-allow-origin: *
cache-control: max-age=600
etag: "6b0eb771-e9d95"
last-modified: Tue, 01 Dec 2026 12:02:57 GMT
server: cloudflare
```

- No query parameters, no pagination: the whole catalogue is one document (356 firmwares, 958 KB).
- No rate-limit headers. The limit is the written rule (once a day). Whether `If-None-Match` returns 304 was
  **not tested** (a second read on the same day would break the rule); ETag and Last-Modified are present.

Top-level shape:

```json
{
 "license":  { "license": "CC-BY-4.0", "url": "...", "attribution": "Firmware list: The Firmware Hub – https://thefirmwarehub.com", "terms": "... Read this file at most once a day; rules: https://thefirmwarehub.com/kb/#catalog" },
 "updated":  "2026-12-01 12:02 UTC",
 "firmwares": [ ...356 objects... ],
 "smk37":    { "versions": {34 ids}, "stars": {}, "talk": {}, "starsDay": "...", "fmhub": {9 ids} },
 "creators": { 242 GitHub logins -> { login, avatar, youtube, day, name } },
 "stock":    { "pkg": "fw/mvave/FM-1_015.fwsc", "sha256": "db1642b2...edb8a", "size": 699956, "product": "FM-1_015", "license": "...", "notice": "...", "terms": "...", "source": "https://github.com/m-vave/fm1_open/blob/b178ac4.../sdk/firmware/FM-1_015.fwsc" },
 "reserved": [ { "name": "...", "ident": "FM-1_..." } x6 ],
 "devices":  { "m-vave-fm-1": {"name":"FM-1","maker":"M-VAVE"}, "m-vave-smk-37-pro": {...}, "m-vave-smk-37-elite": {...}, "m-vave-mke-p37": {...} }
}
```

One firmware object (Felucca, trimmed to the fields an importer needs):

```json
{
 "id": "felucca", "name": "Felucca", "author": "Leo Kuroshita (Hügelton Instruments)",
 "kind": ["groove", "dev"], "devices": ["m-vave-fm-1"],
 "what": "The custom firmware the others build on: ...",
 "repo": "hugelton/Felucca", "site": "https://github.com/hugelton/Felucca",
 "lic": "GPL-3.0", "source": "https://github.com/hugelton/Felucca/tree/v1.8.4",
 "version": "1.8.4", "date": "2026-11-27", "published": "2026-11-27T13:36:46Z", "beta": false,
 "release": "https://github.com/hugelton/Felucca/releases/tag/v1.8.4", "tag": "v1.8.4",
 "asset": "800634112 2026-11-27T13:36:45Z",
 "pkg": "fw/felucca-1.8.4.fwsc", "mirror": "src/felucca-1.8.4.tar.gz",
 "size": 610286, "sha256": "fdc33af18a8af69a5c4a490afe94e116a5b486608ebb0a17ecb6e539ee3c4ebe",
 "product": "FM-1_918", "ident": "FM-1_91\\d", "chip": "new", "loader": null,
 "hid": {"keyboard": false, "mouse": false}, "base": [], "dinghy": false,
 "editor": "https://hugelton.github.io/Felucca/webapp/editor/", "play": null, "cheat": null, "video": null,
 "card": null, "color": null, "fmhub": null, "provenance": null,
 "stars": 805, "installs": 5986, "installs7": 629, "commits": 101, "added": "2026-10-08",
 "talk": "https://github.com/hugelton/Felucca/discussions"
}
```

Field dictionary (all 356 entries carry the first group):

| Field | Meaning (as observed) |
|---|---|
| `id` | Slug. Hub page is `/firmware/<id>/` (all 356 ids are in `/firmware/sitemap.xml`). |
| `name`, `author`, `what` | Card title, maker display name, description (max ~300 chars). |
| `kind` | String or array: `synth` 145, `groove` 112, `other` 46, `drums` 24, `chords` 13, `tracker` 13, `dev`. Plus booleans `vintage`, `ambient`, `generative`. |
| `devices` | Device ids. Every entry is exactly `["m-vave-fm-1"]`. |
| `repo`, `site`, `source`, `talk` | GitHub `owner/name`, project site, source link pinned to the release tag (354 of 356 are `/tree/<tag>` links), issues/discussions. |
| `lic` | Licence string: GPL-3.0 275, MPL-2.0 58, MIT 12, GPL-2.0 1, GPL-2.0-or-later 1, GPL-3.0-only 1, "GPL-3.0 + SDK exception" 1, `null` 7. The page prints "GPL-3.0" when it is null; that default is not verified per repo. |
| `version`, `date`, `published`, `tag`, `beta` | Newest checked release only. `beta` true for 141. `tag` null for 21. |
| `release` | Release page. github.com for 335; a github.io / maker site for 19; null for 2. |
| `asset` | `"<GitHub release asset id> <asset updated_at>"`. Present on 329 entries. |
| `assetPkg` | Regex for the asset file name when a release has several `.fwsc` (277 entries). |
| `pkg` | Hub mirror path `fw/<id>-<version>.fwsc` (355 entries) or an absolute maker URL (1 entry, `mikufm`, `linkOnly: true`). Always `.fwsc`. |
| `mirror` | Hub copy of the source tarball `src/<id>-<version>.tar.gz` (null for 22). |
| `size`, `sha256` | Package size in bytes (266,094 to 1,056,701) and SHA-256. Present on all 356. |
| `product`, `ident` | Identity string inside the package (`FM-1_918`) and a regex for the identities the firmware reports over USB. |
| `chip` | Flash chip support: `new` 283, `old` 66, `any` 7. KB rule: never install `old` on an FM-1 with the newer flash chip (0xB36014). |
| `loader` | `"mvave"` for 6 firmwares built on official V15 (bubba, clatter, dx747, fm1sf2, visceratape, ravefm2); `null` otherwise. |
| `hid` | Whether the package can act as a USB keyboard/mouse. |
| `base`, `dinghy`, `dinghyv` | What it is built on (`dinghy` 57, `felucca` 19, `sloop` 5, ...). |
| `card` | Hub copy of the maker's picture, `fw/cards/<id>-<hash>.w640.webp` (250 entries). Otherwise the page uses its own `img/w0/<id>.webp`. |
| `fmhub` | `{sha, data}`: the maker's `fmhub.json` as last read. `data.image` (251 entries) is the picture path inside the maker's repo. |
| `provenance` | GitHub artifact attestation details when the hub verified one (121 entries): commit, workflow, run URL. |
| `install`, `externalInstall`, `linkOnly`, `notice` | Maker-hosted installer (6 entries: melodee, fmdj, bb1, lsdjburrito, rhythmer, mikufm). |
| `stars`, `commits*`, `installs`, `installs7`, `added` | Popularity and activity numbers; `installs` is the hub's own counter. |

### 3.2 Other hub URLs

| URL | Status | Notes |
|---|---|---|
| `/robots.txt` | fetched, 200 | `User-agent: *` / `Allow: /` / `Disallow: /fw/` / `Disallow: /src/` / two sitemaps |
| `/sitemap.xml` | fetched, 200 | `/`, `/kb/`, `/vibe/`, `/convert/`, `/native/`, `/smk37/`, `/tools/`, `/tools/rescue/`, `/creators/`, `/submit/`, `/wishes/`, and 26 `/cs/<id>/` pages |
| `/firmware/sitemap.xml` | fetched, 200 | 366 `/firmware/<id>/` pages (356 catalogue ids + drover, ghostchop, sfx-forge, polycercle, boom, kracht, valve, vibedj, halo, vox) |
| `/kb/` | fetched, 200 | Knowledge base: package, identity, loader, checks, listing rules, `fmhub.json`, catalogue rules |
| `/engines.json?v=...` | fetched, 200 | Map `id -> [engine names]` (extra card detail). Not mentioned in the rules as a public interface. |
| `/fw/natives.json` | fetched once, 200 | VIBE-native builds, unrelated to FM-1 packages. **Under robots-disallowed `/fw/`; fetched before robots.txt was read. Do not use.** |
| `/fw/<id>-<version>.fwsc` | **not fetched** | Hub package mirror used by the site's own installer. Disallowed by robots.txt and by the KB rule. |
| `/src/<id>-<version>.tar.gz` | **not fetched** | Hub source mirror. Disallowed by robots.txt. |
| `/api/cc` | **not called** | Country code for shop links (page script). Auth and shape UNKNOWN. |
| `/api/convert/library` | **not called** | VIBE FM plugin conversion library (page script). Auth and shape UNKNOWN. |
| Terms / privacy / imprint page | **none found** in either sitemap. The rules live in `/kb/#catalog` and in `catalog.json.license`. |

### 3.3 Maker-side endpoints (GitHub) - where packages must come from

Asset metadata by id (auth: none; unauthenticated limit `x-ratelimit-limit: 60` per hour per IP):

```
GET https://api.github.com/repos/hugelton/Felucca/releases/assets/800634112
Accept: application/vnd.github+json

{ "id": 800634112, "name": "felucca-1.8.4.fwsc", "size": 610286,
  "digest": "sha256:fdc33af18a8af69a5c4a490afe94e116a5b486608ebb0a17ecb6e539ee3c4ebe",
  "content_type": "application/octet-stream",
  "browser_download_url": "https://github.com/hugelton/Felucca/releases/download/v1.8.4/felucca-1.8.4.fwsc" }
```

Download (auth: none): `GET https://github.com/{repo}/releases/download/{tag}/{name}` answers 302 to
`release-assets.githubusercontent.com` and then 200.

Version history (auth: none, `Link` header pagination, CORS `*`):

```
GET https://api.github.com/repos/hugelton/Felucca/releases?per_page=4
-> v1.8.4 (2026-11-27), v1.8.3, v1.8.2, v1.7.0 ... each with assets
   felucca-<v>.fwsc, felucca-<v>-app.bin, felucca-<v>-source.tar.gz, each with a "digest": "sha256:..."
   link: <...&page=2>; rel="next", <...&page=6>; rel="last"
```

Maker card metadata and picture (auth: none):

```
GET https://raw.githubusercontent.com/SikkenWorks/ETCH/HEAD/fmhub.json     -> 200 (text/plain JSON)
{ "what": "...", "author": "Joppe Sikken (SikkenWorks)", "kinds": ["synth"], "editor": "...", "cheat": "...", "image": "SW-ETCH1.png" }
HEAD https://raw.githubusercontent.com/SikkenWorks/ETCH/HEAD/SW-ETCH1.png  -> 200 image/png, 67797 bytes
```

Coverage of the maker route, from the catalogue:

- 329 of 356 entries carry a GitHub asset id, so the download URL resolves with one API call.
- 27 do not: `zp12, sloopdx, obervave, shineon, jiant, rainbow, winampfm, tribe, pigeon, cs1, hyp1, tonitor, bigorna,
  vector37, tuna, kawa, nmsfm, morpheus, flyfish, carnac, ptfm, daurade, luxr, fmdj, kwasub, sill, pulhra`.
  Six of them have a GitHub tag (`pkgFrom: "release"`), so `GET /repos/{repo}/releases/tags/{tag}` should find the
  asset (**not tested**). For the 19 whose `release` is a github.io or maker page, and the 2 with no release URL,
  the maker download URL is **UNKNOWN** from the catalogue alone (the KB says such projects "name [their] package in a
  web installer").

## 4. Download rules, licensing and stated restrictions

Quoted from the hub (KB `/kb/#catalog` and `catalog.json.license.terms`):

- "The hub's list of firmwares is open for your app, store, installer or tool: catalog.json ... Its compilation - the
  selection, the checks, identities, chips, loaders and versions - is licensed under CC BY 4.0."
- Attribution: "Firmware list: The Firmware Hub - thefirmwarehub.com", as a working link to
  `https://thefirmwarehub.com` where links work, shown once where people see it (list title or info screen, and
  About), "plus the licence and whether you changed anything".
- "The makers' texts and pictures are theirs (from their fmhub.json and their repositories), not the hub's and not
  under this licence: name each firmware's maker and link its repository."
- "Read catalog.json at most once a day, with a User-Agent that says who you are. Don't read the pages, and
  download the packages from the makers' releases, not from the hub."
- "Keep players safe: install only a package whose sha256 matches the list, never one marked \"chip\": \"old\" on an
  FM-1 with the newer flash chip, and drop what drops out of the list."

Other stated facts:

- Firmwares on the hub are open source; the KB says the GPL-3.0 "allows passing them on unchanged with their
  source". Licences per entry vary (see `lic` above); 7 entries state none.
- Official V15 (`stock`): M-VAVE's file, Apache-2.0 per the hub, with licence, notice and third-party files.
- `mikufm` carries a `notice`: Piapro Character License, free and non-commercial, installed from its maker's page.
- Closed-source firmwares "are not mirrored. A very popular one may get a link card".
- The hub "does not test the firmwares of other authors" and does not review their code.

What this means for FM1box:

| Feature | Allowed route |
|---|---|
| Browse, search, filter | Local index built from one daily `catalog.json` read. CC BY 4.0 attribution in the UI. |
| Versions | Latest from the catalogue; history from the maker's GitHub releases. |
| Authors, compatibility, source | `author`, `devices`, `chip`, `loader`, `repo`, `source`, `lic`, `provenance` in the catalogue. |
| Screenshots | Maker repo (`fmhub.data.image` via raw.githubusercontent.com), credited to the maker with a repo link. 105 entries have no maker picture; the hub's own drawings for those are not licensed for reuse. |
| Download + hash + offline cache | Maker release asset, verified against catalogue `sha256` (and GitHub `digest`). Caching unchanged GPL/MPL/MIT packages is a licence question per firmware: keep the source link (and ideally the tag) with every cached file. |

## 5. FM-1 catalogue summary

- 356 FM-1 firmware entries in `catalog.json` (all open source, all `.fwsc`, all with size and SHA-256).
- Devices named in `catalog.devices`: M-VAVE FM-1, SMK-37 Pro, SMK-37 Elite, MKE-P37. SMK-37 firmwares are not in
  `firmwares`; `catalog.smk37.versions` lists 34 ids with version/date only (the `/smk37/` page was not fetched).
- Most installed (hub counter): sloop 16,692; jiant 11,493; skiff 8,531; felucca 5,986; amb 5,064; fmini 4,587;
  obervave 4,257; mutable 3,693; x0x 3,529; melodee 3,410.

Names the PM asked about:

| Name | On the hub | id | Version (date) | Author | Repo | Licence | Source |
|---|---|---|---|---|---|---|---|
| Felucca | yes | `felucca` | 1.8.4 (2026-11-27) | Leo Kuroshita (Hügelton Instruments) | hugelton/Felucca | GPL-3.0 | open |
| Melodee | yes | `melodee` | 1.6.1 (2026-11-02) | keremimo | keremimo/melodee | GPL-3.0 | open, attested build |
| SLOOP | yes | `sloop` | 2.8.5 (2026-11-04) | isod89 | isod89/sloop-fm1 | GPL-3.0 | open |
| Skiff | yes | `skiff` | 2.7.2 (2026-11-25) | illuminus5 | illuminus5/skiff | GPL-3.0 | open (built on Felucca) |
| Dinghy | yes | `dinghy` | 0.6.1 (2026-11-26) | zvenson | zvenson/dinghy | GPL-3.0 | open, attested build |
| Groove OS | **no** | - | UNKNOWN | UNKNOWN | - | - | **closed**. Home page: "It is not open source, so it cannot be mirrored here: get it from its maker, groove-os.com." |
| FM-Stud1o | **not found** | - | - | - | - | - | The string does not occur in the catalogue, home page or KB. Closest name is "Burger Studio FM-1" (`burgerstudiofm1`), which is a different project. |

Related entries: Felucca [Salt] (`salt`), Felucca 8 Patterns (`felucca8`), sloopDX (`sloopdx`), SLOOP Floyd FM
(`floyd`), SLOOP DX7 Banks (`sloopbanks`), sloop-DUB (`sloopdub`), Skiff Atlatl (`atlatl`).

Cards on the home page that are **not** in `catalog.json`:

| Card | Status | Where it installs |
|---|---|---|
| Baud Girl (FM-1+VA), by Madeline | "link only · not open source" - **closed** | `https://baudgirl.com/work/FM-1+VA/install` |
| FM1 Open V14, by M-VAVE | Official; "app GPL-3.0, sound engine closed source (binary SDK)"; no `.fwsc` to mirror | `https://open.m-vave.com/fm1-workbench`, source `github.com/m-vave/fm1_open` |
| Official firmware V15 | `catalog.stock`; SHA-256 `db1642b2b6fa5c2cccb11ffd13878068bb28601678d3644049f99dc40e7edb8a`, 699,956 bytes, identity `FM-1_015` | hub mirror, or M-VAVE's repo / m-vave.com download |

The full list of 356 entries with every field is in `firmware-hub-catalog.json`.

## 6. Samples downloaded

All three came from the makers' GitHub releases (not from the hub), as the hub's rules require.

| Path under `vendor/hub-samples/` | Source URL | Size | SHA-256 (computed) | Catalogue match |
|---|---|---|---|---|
| `felucca-1.8.4/felucca-1.8.4.fwsc` | `https://github.com/hugelton/Felucca/releases/download/v1.8.4/felucca-1.8.4.fwsc` | 610,286 | `fdc33af18a8af69a5c4a490afe94e116a5b486608ebb0a17ecb6e539ee3c4ebe` | yes (hub + GitHub digest) |
| `sloop-2.8.5/sloop-2.8.5.fwsc` | `https://github.com/isod89/sloop-fm1/releases/download/v2.8.5/sloop-2.8.5.fwsc` | 610,076 | `b0446effb840740a3aa5c386ce004e79334e4f833d48d82a9eb5edbfde92ae67` | yes (hub + GitHub digest) |
| `dinghy-0.6.1/dinghy-0.6.1.fwsc` | `https://github.com/zvenson/dinghy/releases/download/v0.6.1/dinghy-0.6.1.fwsc` | 612,256 | `3850a141d3d7d21c360dc763c0da1dff1fd4f46d3b03d737e86386799872d81c` | yes (hub + GitHub digest) |

`file` reports all three as `data` (no known magic).

## 7. Package format (`.fwsc`) as far as the bytes show

What the hub documents (KB): one `.fwsc` file per firmware, "the format of M-VAVE's own updater"; it contains the
update loader and the firmware; "the first bytes of the file also carry the package's identity".

What the hub's own parser does (page script, GPL-3.0-only, (C) Leo Kuroshita):

```js
const BLOCKS = 20, BLK = 0x30, KEEP = 0x2F;
// identity: one marker byte after each of the first 20 blocks
productOf(fwsc):  for i in 0..19: m = fwsc[i*0x30 + 0x2F]; if (m !== 0x7D) s += chr((m - i - 1) & 0xFF)
// logical image the device reads during an update: the file without those 20 marker bytes
logicalImage(fwsc): drop byte 0x2F of each of the first 20 blocks of 0x30; keep everything after 0x3C0
```

Verified on the three samples with a read-only script:

| Sample | Marker bytes at 0x2F, 0x5F, ... (20) | Decoded identity | Catalogue `product` |
|---|---|---|---|
| Felucca 1.8.4 | `47 4f 30 35 64 3f 38 40 7d x12` | `FM-1_918` | `FM-1_918` |
| SLOOP 2.8.5 | `47 4f 30 35 64 3f 37 38 7d x12` | `FM-1_900` | `FM-1_900` |
| Dinghy 0.6.1 | `47 4f 30 35 64 3f 40 3e 7d x12` | `FM-1_996` | `FM-1_996` |

Observed structure (offsets are file offsets):

- **No plain-text magic number.** The first 16 bytes differ per file only in bytes 0x00-0x05
  (`9d92030ac571...`, `d6ae36391771...`, `afd5e9d19369...`); bytes 0x06 onward of the first block are identical in
  all three (`75f8f2c1a767cebf5b97...`). Within the first 0x3C0 bytes the three files differ only at 0x00-0x05,
  0x45-0x46, 0x97-0x98, 0x9F-0xA0, 0xA3-0xA4, 0x14F and 0x17F (the last two are identity markers).
- The header region repeats a fixed byte pattern (`...4e9c1913264c983060c0a14284083143860c183060e1c28408102040800021
  63e7cebd5b970f3f5f9f...`), which looks like a constant keystream over mostly-zero fields. The scrambling scheme
  itself is **UNKNOWN** from these bytes.
- Plain ASCII `AC791N_STORY` at 0x424 and `SDRAM_MODE`, `SDRAM_SIZE`, `SDRAM_TRFC`, ... near 0x3B3F in all three.
  That points to a Jieli AC791N-family SDK image; the KB also mentions the chip's ROM bootloader disk
  "WL82 UBOOT1.00". This is an inference from strings, not a decoded header.
- A 1,643-byte run of 0xFF at 0x3DA9 and a 2,774-byte run at 0x9293E, at the same offsets in all three.
- The bulk between them is high entropy (7.8 to 8.0 bits/byte per 64 KiB): compressed or encrypted. Which one is
  **UNKNOWN**.
- **Loader section at fixed offset 0x93414** in all three (0x93400 in the logical image). It starts with a 32-byte
  record: `u32 ?`, `u32 0x20`, `u32 length`, `u32 0x41`, then the name `usb_hid_ota.bin\0`. The length field
  checks out exactly: file size = 0x93414 + 0x20 + length in all three (7,098 / 6,888 / 9,068). A second record
  with the same name follows, then the plain string `FELUCCA-LOADER-1`.
- File tail contains plain strings: `usb_update_mode`, `ota-FM-1_900`, `isd_config.ini`, UTF-16 "...gelton
  Instruments" and "...ucca Update", and the SysEx bytes `f0 22 24 35 7d f7`. Dinghy's loader also holds
  `DINGHY`, `UPDATE MODE`, `WAITING FOR THE INSTALL`, `thefirmwarehub.com`, `DO NOT SWITCH OFF`.
- All three loaders report `ota-FM-1_900` even though the package identities differ (918, 900, 996).
- It is not a ZIP/tar/gzip container. (`1f 8b` occurs once in each file at a different offset inside the
  high-entropy area; treated as coincidence, not tested.)

Not examined: a package with M-VAVE's loader (`loader: "mvave"`, e.g. the official `FM-1_015.fwsc`), so whether
the 0x93414 layout holds there is **UNKNOWN**. Sizes vary from 266 KB to 1,057 KB across the catalogue, so the
fixed offset is only proven for these three Felucca-loader packages.

Importer-level validation that is safe to implement today: size == catalogue `size`, SHA-256 == catalogue
`sha256`, decoded identity == catalogue `product`, identity starts with `FM-1_`.

## 8. Recommended acquisition method

1. Once a day at most: `GET /catalog.json` with `User-Agent: FM1box/<version> (+<project contact URL>)`. Store the
   body, `etag`, `last-modified` and `updated`. Ship a bundled snapshot so first run needs no network.
2. Build the browser index locally (search over `name`, `author`, `what`, `kind`, tags, `base`, `lic`, `chip`).
3. Show the CC BY 4.0 credit with a working link to `https://thefirmwarehub.com`, and each maker's name with a
   link to `https://github.com/<repo>`.
4. On download: resolve `https://api.github.com/repos/<repo>/releases/assets/<assetId>`, check `size` and
   `digest`, download `browser_download_url`, then verify SHA-256 against the catalogue before caching. Refuse on
   mismatch. Cache by SHA-256.
5. Entries without an asset id: try `releases/tags/<tag>` + `assetPkg`; otherwise show the card as "open at maker"
   using `release` / `install` / `site`.
6. Version history: `GET /repos/<repo>/releases` on demand per firmware, cached. Older versions have GitHub
   digests but **no hub checksum and no hub check** - label them as unverified by the hub.
7. Screenshots: `raw.githubusercontent.com/<repo>/HEAD/<fmhub.data.image>`, cached, credited to the maker.
8. Closed-source items (Baud Girl, Groove OS) and FM1 Open: static link-out cards maintained by FM1box, clearly
   labelled closed source, no download.
9. Honour removals: when an id leaves the catalogue, mark it withdrawn in the UI and stop offering it.
10. Surface `chip`, `beta`, `hid`, `loader` and `provenance` on every card; block `chip: "old"` installs on
    units with the newer flash chip.

## 9. Risks and open questions

- **Rule compliance is on us.** The hub mirror (`/fw/`) is technically reachable by the site's own installer, but
  using it would break both robots.txt and the written rule. Card pictures on the hub (`fw/cards/`) fall under the
  same disallow.
- **GitHub rate limit**: 60 unauthenticated API calls per hour per IP (observed header). Browsing must never
  trigger per-card API calls; resolve only on download or when the user opens version history. A user-supplied
  token is an option.
- **27 entries have no asset id**; for 21 of them the maker download URL cannot be derived from the catalogue.
- **Catalogue schema is undocumented and changes** (the field counts differ per entry, e.g. `dinghyv` 352,
  `installs` 321, `relCheck` 27). Parse defensively and keep unknown fields.
- **Only the latest version is hub-checked.** Older releases may brick or mis-save; the hub's safety notes
  (`chip`, loader) do not exist for them.
- **Licences are per firmware**, 7 are unstated, and some carry extra terms (`mikufm`: non-commercial). Offline
  caching and any redistribution inside an FM1box installer need a per-entry check; pictures and texts stay the
  makers' property.
- **GPL code**: the hub's package parser and USB-MIDI update code are GPL-3.0-only. Reusing them verbatim in
  FM1box brings GPL obligations; the format facts in section 7 can be reimplemented independently.
- **Format knowledge is shallow.** Identity extraction and the loader record are verified; the header scrambling,
  the high-entropy body and M-VAVE-loader packages are not decoded.
- **Conditional requests** (`If-None-Match`) and any server-side rate limiting on the hub were not tested.
- **SMK-37 / MKE-P37** firmware data (packages, checksums) is not in `catalog.json`; the `/smk37/` page was not
  read.
- **No formal terms-of-service page exists**; the KB text and the JSON licence block are the only statements.
  Asking the maintainer (contact shown in the KB: zven@thefirmwarehub.com) before shipping is cheap insurance,
  especially about caching pictures and about the User-Agent/contact format.
- One request in this discovery (`/fw/natives.json`) hit a robots-disallowed path before robots.txt had been read.
  Nothing else under `/fw/` or `/src/` was requested.

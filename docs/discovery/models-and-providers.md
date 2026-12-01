# Models and providers: discovery findings

Fetched on: 2026-12-01. Every fact below was fetched today from the cited primary source unless it is marked ESTIMATE, INFERRED or UNKNOWN. Machine-readable companion: `model-catalog.json` (same folder).

How the data was obtained:

- Ollama library pages and tag lists: raw HTML from `ollama.com/library/<name>` and `ollama.com/library/<name>/tags`.
- Exact download bytes, digests, quantization, licence text: registry manifests and config/licence blobs at `https://registry.ollama.ai/v2/library/<name>/manifests/<tag>` and `.../blobs/<digest>`.
- Exact context length and layer geometry: the first 1 MiB of each model blob (GGUF header), read with an HTTP Range request.
- Ollama release data: `https://api.github.com/repos/ollama/ollama/releases/latest`.
- API shapes: `docs/` and Go source on the `main` branch of `github.com/ollama/ollama` (last docs commit `900e1469`, 2026-11-24).

Not done: no model was downloaded in full, run, or benchmarked. Tool-calling quality, tokens/s and real VRAM use are UNKNOWN. VRAM figures are estimates with the formula stated in section 2.

---

## 1. "Qwen 3.7"

**Qwen 3.7 is not in the official Ollama library, and no open weights exist for it.** The name is real, but only as a proprietary, API-only Alibaba model.

| Check | Result | Source |
|---|---|---|
| Ollama library page | HTTP 404 "Page not found" (also `qwen3.7:4b`, `qwen3.7:latest`, `qwen-3.7`, `qwen37`) | https://ollama.com/library/qwen3.7 |
| Ollama registry | HTTP 404 `MANIFEST_UNKNOWN` | https://registry.ollama.ai/v2/library/qwen3.7/manifests/latest |
| Hugging Face, official Qwen org | Empty result `[]`; newest repos are Qwen3.8 (Aug 2026), Qwen3.6 (Apr 2026), Qwen3.5 (Feb-Mar 2026) | https://huggingface.co/api/models?author=Qwen&search=Qwen3.7 |
| Alibaba Cloud announcement (2026-05-21) | Announces only Qwen3.7-Max, "our latest proprietary model designed for the agent era", available via Model Studio. No small sizes, no downloadable weights. | https://www.alibabacloud.com/blog/qwen3-7-the-agent-frontier_603154 |
| Ollama search | Only user-namespace uploads, for example `aratan/qwen3.7-35b-q4`, self-described "No Oficial"; its README calls the model "Agents-A1 alias Qwen3.7". These are not Alibaba releases. | https://ollama.com/search?q=qwen3.7 , https://ollama.com/aratan/qwen3.7-35b-q4 |

Press reports also mention Qwen3.7-Plus and Qwen3.7-Flash API tiers. Those were not checked against a primary source: UNKNOWN.

Do not ship any `*/qwen3.7*` community tag. Their provenance is unverified and the name is misleading.

### Qwen families that are in the official Ollama library

Source for the list: https://ollama.com/search?q=qwen . Sizes and capabilities are from each family's `/tags` page.

| Family | Sizes published | Capabilities badge | Context shown | Has a ~4B / ~7-8B tag? | Source |
|---|---|---|---|---|---|
| `qwen3.8` | 27b only (18 GB at q4_K_M) | vision, tools, thinking | 256K | No | https://ollama.com/library/qwen3.8/tags |
| `qwen3.8-flash-next` | 125b only (105-360 GB) | vision, tools, thinking | 256K | No | https://ollama.com/library/qwen3.8-flash-next/tags |
| `qwen3.6` | 27b, 35b (a3b) | vision, tools, thinking | 256K | No | https://ollama.com/library/qwen3.6/tags |
| `qwen3.5` | 0.8b, 2b, **4b**, **9b**, 27b, 35b, 122b | vision, tools, thinking | 256K | 4b yes; nearest to 7-8B is 9b | https://ollama.com/library/qwen3.5/tags |
| `qwen3-vl` | 2b, **4b**, **8b**, 30b, 32b, 235b | vision, tools, thinking | 256K | Yes | https://ollama.com/library/qwen3-vl/tags |
| `qwen3` | 0.6b, 1.7b, **4b**, **8b**, 14b, 30b, 32b, 235b | tools, thinking | 4b 256K, 8b 40K | Yes | https://ollama.com/library/qwen3/tags |
| `qwen3-coder` | 30b, 480b | tools | - | No | https://ollama.com/library/qwen3-coder/tags |
| `qwen3-coder-next` | one size, 52 GB | tools | 256K | No | https://ollama.com/library/qwen3-coder-next/tags |
| `qwen3-next` | 80b | tools, thinking | - | No | https://ollama.com/library/qwen3-next/tags |
| `qwen2.5-coder` | 0.5b, 1.5b, 3b, **7b**, 14b, 32b | tools | 32K | 7b yes | https://ollama.com/library/qwen2.5-coder/tags |
| `qwen3-embedding` | 0.6b, 4b, 8b | embedding | 32K-40K | n/a | https://ollama.com/library/qwen3-embedding/tags |
| `qwen2.5vl` | 3b, 7b, 32b, 72b | vision | 125K | no tools badge | https://ollama.com/library/qwen2.5vl/tags |

Older families `qwen2.5`, `qwen2`, `qwen`, `qwq`, `qwen2-math` also exist.

The newest Qwen generation with small sizes is **`qwen3.5`**. `qwen3.6` and `qwen3.8` start at 27B and do not fit an 8 GB card.

### Exact details for the small Qwen tags

All rows: default quantization Q4_K_M, licence layer Apache-2.0. Bytes are the sum of manifest layers plus config. Context is `<arch>.context_length` from the GGUF header.

| Tag | Params | Download bytes | Context | Capabilities | Min Ollama | Manifest digest (12) |
|---|---|---|---|---|---|---|
| `qwen3.5:4b-q4_K_M` | 4.21B | 3,324,173,934 | 262,144 | vision, tools, thinking | 0.30.0 | `d8b0f5e9760c` |
| `qwen3.5:9b-q4_K_M` | 9.0B | 6,550,825,550 | 262,144 | vision, tools, thinking | 0.30.0 | `56671c2ab938` |
| `qwen3:4b` | 4.0B (4,022,468,096) | 2,497,293,931 | 262,144 | tools, thinking | - | `359d7dd4bcda` |
| `qwen3:8b` | 8.2B | 5,225,388,164 | 40,960 | tools, thinking | - | `500a1f067a9f` |
| `qwen3-vl:4b` | 4.0B | 3,336,619,180 | 262,144 | vision, tools, thinking | 0.30.0 | `a1b29c246319` |
| `qwen3-vl:8b` | 8.2B | 6,190,971,699 | 262,144 | vision, tools, thinking | 0.30.0 | `9cf69da2b16d` |
| `qwen2.5-coder:7b` | 7.6B | 4,683,087,561 | 32,768 | tools | - | `dae161e27b0e` |

Sources: `https://registry.ollama.ai/v2/library/<family>/manifests/<tag>` for each row, and https://ollama.com/library/qwen3.5:4b for the per-variant breakdown.

Three things to know about these tags:

- **`qwen3.5:4b` is a multi-runner tag.** Its page lists two variants: `llamacpp` (`d8b0f5e9760c`, 3.3 GB, GGUF Q4_K_M) and `mlx` (`7f3251fa6878`, 4.0 GB). A generic HTTP client gets the GGUF variant. Which variant a Windows Ollama client with the MLX add-on resolves is UNKNOWN. Pin `qwen3.5:4b-q4_K_M` to be deterministic. The same applies to `qwen3.5:9b`.
- **The 4b download includes a vision projector**: model 2,648,593,216 bytes plus projector 675,569,120 bytes (clip, 334M, BF16).
- **`qwen2.5-coder:3b` has a non-commercial licence.** Its licence layer is the "Qwen RESEARCH LICENSE AGREEMENT", unlike the 7b tag, which is Apache-2.0. Source: https://registry.ollama.ai/v2/library/qwen2.5-coder/manifests/3b .

---

## 2. Shortlist for an 8 GB RTX 3070 and CPU

### Recommendation

| Role | Tag | Why |
|---|---|---|
| Default ~4B | **`qwen3.5:4b-q4_K_M`** | Newest Qwen generation with a 4B size; tools, thinking and vision in one 3.32 GB download; Apache-2.0; estimated 4.3-4.8 GB VRAM. |
| ~7-8B option | **`qwen3:8b`** | 8.2B, 5.23 GB, tools and thinking, Apache-2.0; estimated 6.2-6.8 GB VRAM, so it fits 8 GB with headroom. Text only; 40,960-token context. |
| Step-up (tight) | `qwen3.5:9b-q4_K_M` | Same generation as the default, with vision. 6.55 GB download; estimated 7.5 GB at 4k and 8.0 GB at 8k, which is at or over what an 8 GB card has free. Expect partial CPU offload. |
| Vision | `qwen3.5:4b-q4_K_M` (same as default) | No second download. Dedicated alternative: `qwen3-vl:4b` (3.34 GB). |
| Embedding | **`nomic-embed-text:v1.5`** | 274 MB, 768-dim, Apache-2.0 licence layer, no minimum Ollama version. Alternative with long context: `qwen3-embedding:0.6b` (639 MB, 1024-dim, 32,768 tokens). |

The choice rests on verified size, capability badges, licence and estimated fit. Nothing was benchmarked, so "best" here means best fit on paper. The 7-8B pick is the one judgement call: `qwen3:8b` is an older generation than `qwen3.5:9b`, and I chose it because it fits the card. If quality tests favour the 9B, the trade is speed lost to CPU offload.

### Shortlist table

VRAM columns are **ESTIMATES**, not measurements. Formula: download bytes + KV cache upper bound (2 x layers x kv_heads x key_len x 2 bytes per token, from the GGUF header) x context + 400 MB runtime overhead. Rows marked "rough" use a flat allowance because the header does not give a usable KV geometry. An RTX 3070 has 8 GiB (8.59 GB) in total, and the desktop takes part of it.

| Tag | Params | Quant | Download bytes | Context | Capabilities (library badge) | Est. VRAM 4k / 8k | Licence | Offline bundle? |
|---|---|---|---|---|---|---|---|---|
| `qwen3.5:4b-q4_K_M` | 4.21B | Q4_K_M | 3,324,173,934 | 262,144 | vision, tools, thinking | 4.3 / 4.8 GB | Apache-2.0 | Yes |
| `qwen3:8b` | 8.2B | Q4_K_M | 5,225,388,164 | 40,960 | tools, thinking | 6.2 / 6.8 GB | Apache-2.0 | Yes |
| `qwen3.5:9b-q4_K_M` | 9.0B | Q4_K_M | 6,550,825,550 | 262,144 | vision, tools, thinking | 7.5 / 8.0 GB | Apache-2.0 | Yes |
| `granite4.1:8b` | 8.8B | Q4_K_M | 5,347,933,017 | 131,072 | tools | 6.4 / 7.1 GB | Apache-2.0 | Yes |
| `granite4.1:3b` | 3.4B | Q4_K_M | 2,099,520,281 | 131,072 | tools | 2.8 / 3.2 GB | Apache-2.0 | Yes |
| `qwen2.5-coder:7b` | 7.6B | Q4_K_M | 4,683,087,561 | 32,768 | tools | 5.3 / 5.6 GB | Apache-2.0 | Yes |
| `nemotron-3-nano:4b-q4_K_M` | 4.0B | Q4_K_M | 2,837,597,147 | 262,144 | tools, thinking | ~3.8 GB (rough) | NVIDIA Open Model License | Yes, with notice file |
| `ministral-3:8b` | 8.9B | Q4_K_M | 6,022,236,616 | 262,144 | vision, tools | 7.0 / 7.6 GB | Apache-2.0 | Yes |
| `ministral-3:3b` | 3.8B | Q4_K_M | 2,953,840,808 | 262,144 | vision, tools | 3.8 / 4.2 GB | Apache-2.0 | Yes |
| `rnj-1:8b` | 8.3B | Q4_K_M | 5,114,440,677 | 32,768 | tools | 6.1 / 6.6 GB | Apache-2.0 | Yes |
| `qwen3-vl:4b` | 4.0B | Q4_K_M | 3,336,619,180 | 262,144 | vision, tools, thinking | 4.3 / 4.9 GB | Apache-2.0 | Yes |

Embedding models:

| Tag | Params | Quant | Download bytes | Context | Dim | Licence | Offline bundle? |
|---|---|---|---|---|---|---|---|
| `nomic-embed-text:v1.5` | 137M | F16 | 274,302,450 | 2,048 (GGUF) | 768 | Apache-2.0 | Yes |
| `qwen3-embedding:0.6b` | 595.78M | Q8_0 | 639,150,858 | 32,768 | 1024 | Apache-2.0 per GGUF metadata; no licence layer in manifest | Yes; add the licence text yourself |
| `embeddinggemma:300m` | 307.58M | BF16 | 621,875,917 | 2,048 | 768 | Gemma Terms of Use | Conditional (see below) |
| `embeddinggemma-2:270m` | 271M | Q8_0 | 303,957,438 | 262,144 | 512 | Apache-2.0 per GGUF metadata; no licence layer | Yes; needs Ollama >= 0.40.4 |
| `all-minilm:l6-v2` | 23M | F16 | 45,960,996 | 512 | 384 | Apache-2.0 | Yes |

Sources for both tables: the library page `https://ollama.com/library/<tag>` (badges), the manifest `https://registry.ollama.ai/v2/library/<family>/manifests/<tag>` (bytes, quant, licence layer, min version) and the model blob's GGUF header (context, dim, layers). Exact URLs per model are in `model-catalog.json`.

Notes on individual models:

- **`nomic-embed-text` context**: the GGUF header says 2,048 and the library page shows "2K", but the params layer sets `num_ctx` 8192. Which one wins at runtime is UNKNOWN; assume 2,048 until tested.
- **`gemma4:e4b` is not a 4B download.** Its config says 7.5B parameters and the tag is 6,583,656,505 bytes (model, projector and a draft model). The estimate is 7.7-8.4 GB, so it is not recommended for 8 GB. It needs Ollama >= 0.30.9. Source: https://registry.ollama.ai/v2/library/gemma4/manifests/e4b .
- **`bonsai-2:9b`** is a ternary-weight (Q2_0) 9B model on the qwen35 architecture: 3,180,880,170 bytes, vision, tools, thinking, Apache-2.0, Ollama >= 0.40.6. It is new (Oct 2026) and its quality is UNKNOWN; treat it as experimental. Source: https://ollama.com/library/bonsai-2/tags .
- **`lfm2.5:8b`** (5,156,075,525 bytes; tools, thinking) uses the "LFM Open License v1.0", which limits commercial use to entities under USD 10M annual revenue (Section 5). Do not bundle it without legal review.
- **`mimo-v2.6:9b`** (6,550,811,033 bytes; MIT per its licence layer) is a Qwen3.5-9B distill with the same footprint as `qwen3.5:9b`; it needs Ollama >= 0.40.15.
- **CPU**: every listed model is a GGUF that Ollama can run on CPU. RAM needed is roughly the download size plus context. Speed is UNKNOWN (not measured).

### Redistribution in an offline bundle

This is a reading of the licence texts shipped in each manifest, not legal advice.

- **Apache-2.0** (Qwen 3/3.5/3-VL, Granite 4.1, Ministral 3, Rnj-1, nomic-embed-text, all-minilm): redistribution is permitted; include the licence text and any NOTICE.
- **NVIDIA Open Model License** (`nemotron-3-nano`): "Models are commercially usable." The Redistribution clause requires giving recipients a copy of the Agreement and a "Notice" file with "Licensed by NVIDIA Corporation under the NVIDIA Open Model License". Source: licence layer of https://registry.ollama.ai/v2/library/nemotron-3-nano/manifests/4b-q4_K_M .
- **Gemma Terms of Use** (`embeddinggemma:300m`): Section 3.1 permits redistribution if you pass on the use restrictions, provide a copy of the Agreement, and include a Notice file ("Gemma is provided under and subject to the Gemma Terms of Use found at ai.google.dev/gemma/terms").
- **Qwen Research License** (`qwen2.5-coder:3b`) and **LFM Open License** (`lfm2.5`): avoid for a commercial bundle.

### Context default that affects the harness

Ollama picks the default context from VRAM: under 24 GiB it is 4k; 24-48 GiB is 32k; 48 GiB or more is 256k. The docs add that agents and coding tools "should be set to at least 64000 tokens", which an 8 GB card cannot hold with these models. The harness must set `options.num_ctx` (or `OLLAMA_CONTEXT_LENGTH`) explicitly and budget for it. Source: https://github.com/ollama/ollama/blob/main/docs/context-length.mdx .

---

## 3. Ollama distribution

### Version and assets

Current stable: **v0.40.19**, published 2026-11-26T17:52:02Z, not a prerelease. `v0.40.20-rc0` (2026-11-28) is a prerelease. Sources: https://api.github.com/repos/ollama/ollama/releases/latest , https://api.github.com/repos/ollama/ollama/releases?per_page=6 .

| Platform | Asset name | Bytes | SHA-256 |
|---|---|---|---|
| Windows x64 installer | `OllamaSetup.exe` | 1,953,925,384 | `8b5714e2516809bd8b95d136d42846df2d98b87df514cd5508eb69b5e5f43143` |
| Windows x64 standalone | `ollama-windows-amd64.zip` | 1,718,318,809 | `0114b9f103d783b96f14390cf7f11d0fa360040b3ee9941f370fdee503cca308` |
| Windows x64 AMD add-on | `ollama-windows-amd64-rocm.zip` | 266,561,816 | `135c1538d578c7abb5042e7392f1ce98fbed77cdfaf74a8e586d25bd05806349` |
| Windows x64 MLX (CUDA) add-on | `ollama-windows-amd64-mlx.zip` | 924,789,644 | `0cce8da5a7727f70d6fba97ab099f4c14d7b2dda0d1c08dd6126443fb44d0e19` |
| Windows ARM64 | `ollama-windows-arm64.zip` | 404,875,478 | `8f082879da3dca04b04941f4a1f949a1f5ac760bd4ee94461bae42947492c491` |
| Linux x64 | `ollama-linux-amd64.tar.zst` | 1,649,689,331 | `8eb99f9dd91c82f4c51a2c891415bfbdf07bd43f627d82514c47dfd613d2070f` |
| Linux x64 AMD add-on | `ollama-linux-amd64-rocm.tar.zst` | 1,059,538,173 | `a0441f39adf2c4da3e9513ee8f24e088fdcbc6236eef715e5db0fc2c5ba59985` |
| Linux ARM64 | `ollama-linux-arm64.tar.zst` | 1,705,316,386 | `29e1dd8826628d73c49655b497c70cb3f3c40f7d0d43ca8f8a150a4e6e4dbc72` |
| Linux ARM64 JetPack 6 add-on | `ollama-linux-arm64-jetpack6.tar.zst` | 287,936,780 | `4d636b32a7a40d72314696be8688c1e4bbd25b747ff8ef006d4b4b55ae17512a` |
| Checksums | `sha256sum.txt` | 1,368 | - |

URL patterns, all verified today:

- Pinned: `https://github.com/ollama/ollama/releases/download/v0.40.19/<asset>`
- Latest: `https://github.com/ollama/ollama/releases/latest/download/<asset>` (302 to the pinned URL)
- `https://ollama.com/download/<asset>` (307 to the GitHub latest URL)

**The Linux archives are now `.tar.zst`, not `.tgz`.** `ollama-linux-amd64.tgz` returns 404 on the v0.40.19 release, and the Linux docs use `.tar.zst`. Extraction needs zstd support. Source: https://github.com/ollama/ollama/blob/main/docs/linux.mdx .

The binaries are large: the Windows standalone zip is 1.72 GB and the installer 1.95 GB. That matters if FM1box plans to bundle them.

### Checksums

Each release publishes **`sha256sum.txt`**, with lines of the form `<sha256>  ./<asset>`. The GitHub releases API also returns a `digest` field (`sha256:...`) per asset, and the two agree for v0.40.19.

To verify: download `sha256sum.txt` from the same release tag and compare. On Linux, `sha256sum -c sha256sum.txt --ignore-missing`. On Windows, `(Get-FileHash .\OllamaSetup.exe -Algorithm SHA256).Hash` against the listed value. Source: https://github.com/ollama/ollama/releases/download/v0.40.19/sha256sum.txt .

### Windows install

- `OllamaSetup.exe` installs per user without Administrator, by default into `%LOCALAPPDATA%\Programs\Ollama`, and needs at least 4 GB for the binaries. The only switch the Ollama docs name is `/DIR="d:\some\location"`. Models go to `%HOMEPATH%\.ollama` unless `OLLAMA_MODELS` is set. Source: https://github.com/ollama/ollama/blob/main/docs/windows.mdx .
- The installer is built with Inno Setup (`PrivilegesRequired=lowest`, `DefaultDirName={localappdata}\Programs\Ollama`). Source: https://github.com/ollama/ollama/blob/main/app/ollama.iss . Inno Setup's standard switches therefore apply: `/SILENT`, `/VERYSILENT`, `/SUPPRESSMSGBOXES`, `/NORESTART`, `/SP-`, `/DIR=`, `/LOG`. Source: https://jrsoftware.org/ishelp/topic_setupcmdline.htm . Ollama does not document these switches itself, and a silent install was not run today: treat the combination as INFERRED until tested.
- The `[Run]` entry that starts the app is flagged `postinstall nowait runhidden` with no `skipifsilent`. Whether the tray app starts after a silent install is UNKNOWN.
- **The standalone zip is the documented route for embedding.** The docs say `ollama-windows-amd64.zip` contains "only the Ollama CLI and GPU library dependencies for Nvidia" and that "This allows for embedding Ollama in existing applications, or running it as a system service via `ollama serve`". Add `-rocm.zip` for AMD GPUs.

### Licence and redistribution

The Ollama repository is **MIT** ("Copyright (c) Ollama"), which allows redistribution, including inside another installer, provided the copyright and permission notice are included. Source: https://github.com/ollama/ollama/blob/main/LICENSE .

The archives also contain third-party GPU runtime libraries (the docs name NVIDIA dependencies). Those are under their vendors' terms, not MIT. Their redistribution terms were not reviewed: UNKNOWN, and worth a legal check before bundling.

### How `ollama pull` resumes and verifies

- The API docs say: "Cancelled pulls are resumed from where they left off, and multiple calls will share the same download progress." Source: https://github.com/ollama/ollama/blob/main/docs/api.md (Pull a Model).
- In `server/download.go`, each blob is split into up to 16 parts of 100 MB to 1,000 MB. Parts are fetched with HTTP `Range` requests into `<blob>-partial`, and per-part progress is kept in `<blob>-partial-<n>` files. On restart, `Prepare` globs `-partial-*` and continues each part from `Offset + Completed`. A part that stalls for 30 s is retried, up to 6 times. When all parts finish, the part files are removed and `-partial` is renamed to the blob name. Source: https://github.com/ollama/ollama/blob/main/server/download.go .
- After the downloads, the server emits `verifying sha256 digest` and runs `verifyBlob` on every layer. On a mismatch it deletes the file and fails with "digest mismatch, file must be downloaded again". Source: https://github.com/ollama/ollama/blob/main/server/images.go .

### REST endpoints

Base URL `http://localhost:11434`. The server binds `127.0.0.1:11434` by default (`OLLAMA_HOST` changes it), and the local API needs no authentication. Sources: https://github.com/ollama/ollama/blob/main/docs/api.md , https://github.com/ollama/ollama/blob/main/docs/openapi.yaml , https://github.com/ollama/ollama/blob/main/api/types.go , https://github.com/ollama/ollama/blob/main/server/routes.go , https://github.com/ollama/ollama/blob/main/docs/faq.mdx .

| Endpoint | Shape |
|---|---|
| `GET /` | 200, text `Ollama is running` |
| `GET /api/version` | `{"version":"0.40.19"}` |
| `POST /api/pull` | Request `{"model","stream"?}`; `insecure` is marked deprecated/ignored in source. Response is NDJSON of `{"status","digest"?,"total"?,"completed"?}`. Status sequence: `pulling manifest`, then `pulling <digest>` with `total`/`completed` per layer (`completed` may be absent early), then `verifying sha256 digest`, `writing manifest`, `removing any unused layers`, `success`. Mid-stream errors arrive as `{"error":"..."}` with the HTTP status unchanged. The source struct also has an undocumented `runner` field. |
| `GET /api/tags` | `{"models":[{"name","model","modified_at","size","digest","details":{"parent_model","format","family","families","parameter_size","quantization_level"}}]}` |
| `POST /api/show` | Request `{"model","verbose"?}`. Response includes `capabilities` (string array), `details`, `model_info` (for example `<arch>.context_length`), `parameters`, `template`, `license`, `thinking` (`{values, default}`), `renderer`, `parser`, `requires`, `modified_at`. |
| `GET /api/ps` | `{"models":[{"name","model","size","digest","details","expires_at","size_vram","context_length"}]}` |
| `POST /api/chat` | `model`, `messages`, `tools`, `think` (boolean or `"low"`/`"medium"`/`"high"`/`"max"`), `format` (`"json"` or a JSON schema object), `options`, `stream`, `keep_alive` (default `5m`). |
| `POST /api/embed` | `{"model","input": string or array,"truncate"?,"dimensions"?,"keep_alive"?,"options"?}` returns `{"model","embeddings":[[...]],"total_duration","load_duration","prompt_eval_count"}`. Vectors are L2-normalized. `/api/embeddings` is superseded. |
| `POST /api/create` | See "GGUF import" below. |
| `HEAD` / `POST /api/blobs/sha256:<hex>` | HEAD: 200 if present, 404 if not. POST with the file as body: 201 Created, or 400 if the digest does not match. |
| `DELETE /api/delete`, `POST /api/copy` | `{"model"}` and `{"source","destination"}` |

**Capability strings** that `/api/show` can return: `completion`, `tools`, `insert`, `vision`, `embedding`, `thinking`, `image`, `audio`, `decision`, `speech`. Source: https://github.com/ollama/ollama/blob/main/types/model/capability.go . Use this field for capability negotiation, not the tag name.

**Tool calling** (`/api/chat`): send `tools` as `[{"type":"function","function":{"name","description","parameters":<JSON schema>}}]`. The reply carries `message.tool_calls[].function.{name, arguments}`, where `arguments` is a JSON object, not a string. Return results as `{"role":"tool","tool_name":"<name>","content":"..."}`. Parallel calls are supported. When streaming, accumulate `thinking`, `content` and `tool_calls` across chunks. Source: https://github.com/ollama/ollama/blob/main/docs/capabilities/tool-calling.mdx .

**Structured output**: put a JSON schema object in `format`; `"json"` gives plain JSON mode. The docs advise also including the schema in the prompt. Source: https://github.com/ollama/ollama/blob/main/docs/capabilities/structured-outputs.mdx .

**Load and unload**: `POST /api/chat` with `"messages": []` loads the model (`done_reason: "load"`). Adding `"keep_alive": 0` unloads it (`done_reason: "unload"`). `keep_alive: -1` keeps it loaded indefinitely; `OLLAMA_KEEP_ALIVE` sets the server default and the request parameter overrides it.

**Local-only mode**: set `OLLAMA_NO_CLOUD=1`, or `"disable_ollama_cloud": true` in `~/.ollama/server.json`, to turn off cloud models and web search. Source: https://github.com/ollama/ollama/blob/main/docs/faq.mdx .

### GGUF import: current `/api/create` shape

The request no longer takes a Modelfile string or a file path. The current flow has three steps:

1. Compute the SHA-256 of the `.gguf` file.
2. Upload it: `POST /api/blobs/sha256:<hex>` with the file as the request body (`curl -T model.gguf -X POST ...`). Check first with `HEAD` to skip the upload.
3. Create the model:

```json
POST /api/create
{
  "model": "my-gguf-model",
  "files": { "model.gguf": "sha256:<hex>" }
}
```

Optional fields: `template`, `system`, `parameters` (object), `license` (string or array), `renderer`, `parser`, `capabilities` (array, additive), `messages`, `requires`, `stream`. `from` creates a model from an existing one instead of from files. `quantize` applies only to safetensors imports for MLX; Ollama does not quantize GGUF on import. For split GGUF files, list each shard under its original filename. The response is NDJSON status lines (`parsing GGUF`, `using existing layer sha256:...`, `writing manifest`, `success`).

The Go `CreateRequest` struct has no `modelfile` or `path` field. It keeps `name` as a legacy alias next to `model`. Sources: https://github.com/ollama/ollama/blob/main/docs/api.md (Create a Model), https://github.com/ollama/ollama/blob/main/api/types.go .

The CLI equivalent is a Modelfile with `FROM /path/to/file.gguf`, then `ollama create my-model`. Source: https://github.com/ollama/ollama/blob/main/docs/import.mdx .

### OpenAI-compatible endpoints on Ollama

`/v1/chat/completions`, `/v1/completions`, `/v1/models`, `/v1/models/{model}`, `/v1/embeddings`, `/v1/responses` (non-stateful), `/v1/audio/speech`, `/v1/audio/transcriptions`, `/v1/audio/translations`. There is also an Anthropic-compatible `/v1/messages`. Sources: https://github.com/ollama/ollama/blob/main/docs/api/openai-compatibility.mdx , https://github.com/ollama/ollama/blob/main/server/routes.go .

- `/v1/chat/completions` supports streaming, JSON mode, `response_format`, vision (base64 images only, not image URLs), `tools`, and `reasoning_effort` / `reasoning.effort`. **`tool_choice` is not supported**, nor are `logit_bias`, `user`, `n` and logprobs.
- `/v1/models` items have `owned_by` set to the Ollama username, defaulting to `"library"`.
- The API key is "required but ignored" locally; clients send any string.
- The OpenAI API cannot set context size. Use the native API's `options.num_ctx`, `OLLAMA_CONTEXT_LENGTH`, or a derived model with `PARAMETER num_ctx`.

---

## 4. llama.cpp `llama-server` and vLLM

### llama-server

Latest release: `v1.1.0` (2026-11-26); licence MIT. Sources: https://api.github.com/repos/ggml-org/llama.cpp/releases/latest , https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md , https://github.com/ggml-org/llama.cpp/blob/master/tools/server/server-http.cpp .

- **Defaults**: host `127.0.0.1`; **port 9931** per the current README parameter table (`--port PORT ... (default: 9931)`). The README's Docker examples still pass `--port 8080` explicitly. Probe both.
- **OpenAI-compatible**: `GET /v1/models`, `POST /v1/completions`, `POST /v1/chat/completions`, `POST /v1/embeddings`, `POST /v1/responses`, `POST /v1/audio/speech`, and token counting at `/v1/chat/completions/input_tokens`. Anthropic-compatible `POST /v1/messages` also exists.
- **Native**: `/health` (also `/v1/health`), `/props`, `/slots`, `/metrics` (only with `--metrics`), `/completion`, `/tokenize`, `/detokenize`, `/apply-template`, `/embedding`, `/reranking`, `/infill`, and in router mode `/models`, `/models/load`, `/models/unload`.
- **Health**: `GET /health` returns 200 `{"status":"ok"}` when ready, or 503 `{"error":{"code":503,"message":"Loading model","type":"unavailable_error"}}` while loading.
- **`GET /props`** returns `default_generation_settings` (including `n_ctx`), `total_slots`, `model_path`, `chat_template`, `chat_template_caps`, `modalities` (for example `{"vision": false}`), `build_info`, `is_sleeping`.
- **`GET /v1/models`** returns one element with `owned_by: "llamacpp"`, `meta: {vocab_type, n_vocab, n_ctx_train, n_embd, n_params, size}` (may be `null` while loading) and `architecture: {input_modalities, output_modalities}`. `id` is the model path unless `--alias` is set.
- **Response header**: the server sets `Server: llama.cpp` as a default header.
- **Auth**: `--api-key KEY` (comma-separated list; env `LLAMA_API_KEY`) or `--api-key-file`. The key is read from `Authorization: Bearer <key>`, with `X-Api-Key` as fallback. Only `/health`, `/v1/health` and the web UI assets are public; `/props` and `/v1/models` need the key when one is set. A bad key gives 401 `{"error":{"message":"Invalid API Key","type":"authentication_error","code":401}}`.
- **Tool calling**: OpenAI-style function calling needs the Jinja template engine, which is `--jinja` and now enabled by default (`--no-jinja` turns it off). A `--chat-template-file` override may be needed for some models. There are native handlers for Llama 3.x, Hermes 2/3, Qwen 2.5, Mistral Nemo and others, with a generic fallback; `parallel_tool_calls` is opt-in per request. `chat_template_caps` in `/props` exposes template flags such as `supports_tools`, `supports_tool_calls`, `supports_parallel_tool_calls` and `supports_system_role` (field names from `common/jinja/caps.h`). Sources: https://github.com/ggml-org/llama.cpp/blob/master/docs/function-calling.md , https://github.com/ggml-org/llama.cpp/blob/master/common/jinja/caps.h .
- **Structured output**: `response_format` accepts `{"type":"json_object"}`, `{"type":"json_object","schema":{...}}` and `{"type":"json_schema","json_schema":{"name","strict","schema"}}`.

### vLLM

Latest release: `v0.34.0` (2026-11-16); licence Apache-2.0. Sources: https://api.github.com/repos/vllm-project/vllm/releases/latest , https://github.com/vllm-project/vllm/blob/main/docs/serving/online_serving/openai_compatible_server.md , https://github.com/vllm-project/vllm/blob/main/docs/serving/online_serving/README.md , https://github.com/vllm-project/vllm/blob/main/docs/usage/security.md .

- **Default base URL** in the docs examples: `http://localhost:8000/v1`.
- **OpenAI-compatible**: `/v1/completions`, `/v1/chat/completions`, `/v1/chat/completions/batch`, `/v1/responses`, `/v1/embeddings` (embedding models only), `/v1/audio/transcriptions`, `/v1/audio/translations`, `/v1/models`. Also Anthropic `/v1/messages`, Cohere `/v2/embed`, and `/rerank`, `/score`, `/classify`, `/pooling`.
- **Utility**: `/health`, `/health_generate`, `/version`, `/load`, `/metrics`, `/ping`, `/tokenize`, `/detokenize`, `/tokenizer_info`.
- **`GET /version`** returns `{"version":"<vllm version>"}`. Source: https://github.com/vllm-project/vllm/blob/main/vllm/entrypoints/serve/instrumentator/basic.py .
- **`GET /health`** returns 200 with an **empty body**, or 503 if the engine is dead. Source: https://github.com/vllm-project/vllm/blob/main/vllm/entrypoints/serve/instrumentator/health.py .
- **`GET /v1/models`** items have `owned_by: "vllm"`, `root`, `parent`, `max_model_len` and a `permission` array. `max_model_len` is the context limit to negotiate against. Source: https://github.com/vllm-project/vllm/blob/main/vllm/entrypoints/serve/engine/protocol.py .
- **Auth**: `--api-key` or `VLLM_API_KEY`, sent as `Authorization: Bearer <key>`. It protects only the `/v1`, `/v2`, `/inference` and `/cohere` prefixes. `/health`, `/version`, `/metrics`, `/ping` and `/invocations` stay open.
- **Tool calling** is a server-side launch choice: `--enable-auto-tool-choice` and `--tool-call-parser <name>` (for example `hermes` for Qwen models, `llama3_json`, `mistral`, `granite4`), optionally `--chat-template`. Named, `required` and `none` tool choice are supported. There is no documented HTTP field that reports whether the server was started with these flags, so a client has to probe with a small `tools` request. The exact error a server without the flags returns is UNKNOWN (not tested). Source: https://github.com/vllm-project/vllm/blob/main/docs/features/tool_calling.md .

### Detection rules for capability negotiation

Probe in this order with short timeouts. Send `Authorization: Bearer <key>` only if the user configured a key.

| Step | Request | Verdict |
|---|---|---|
| 1 | `GET /api/version` returns JSON `{"version": ...}`, and `GET /` returns text `Ollama is running` | **Ollama**. Then use `/api/tags`, `/api/show` (`capabilities`) and `/api/ps`. |
| 2 | Response header `Server: llama.cpp`, or `GET /props` returns JSON with `default_generation_settings` and `build_info`, or `GET /health` returns `{"status":"ok"}` | **llama-server**. Read `n_ctx`, `modalities` and `chat_template_caps` from `/props`. |
| 3 | `GET /version` returns JSON `{"version": ...}` and `GET /health` returns 200 with an empty body | **vLLM**. Read `max_model_len` from `/v1/models`. |
| 4 | `GET /v1/models` returns `{"object":"list","data":[...]}` | Generic OpenAI-compatible. Confirm with `data[].owned_by`: `library` (Ollama), `llamacpp`, `vllm`. |

Cautions:

- `owned_by` on Ollama is the model owner's username and only defaults to `library`, so it is a hint and not proof.
- With an API key set, llama-server answers 401 on `/props` and `/v1/models` but still serves `/health`. vLLM answers 401 on `/v1/*` but still serves `/version` and `/health`. A 401 on `/v1/models` together with an open health endpoint therefore still identifies the server type.
- Ollama's local API has no key. Hosted Ollama (`https://ollama.com/api`, `/v1`) uses `Authorization: Bearer $OLLAMA_API_KEY`. Source: https://github.com/ollama/ollama/blob/main/docs/api/authentication.mdx .

| Capability | Ollama | llama-server | vLLM |
|---|---|---|---|
| Tools | `capabilities` contains `tools` in `/api/show` | `chat_template_caps.supports_tools` in `/props`; Jinja on by default | Launch flags only; probe |
| Vision | `capabilities` contains `vision` | `modalities.vision` in `/props`; `architecture.input_modalities` in `/v1/models` | UNKNOWN from HTTP; probe |
| Context | `/api/ps` `context_length` (loaded); `/api/show` `model_info.<arch>.context_length` (maximum) | `/props` `default_generation_settings.n_ctx`; `/v1/models` `meta.n_ctx_train` | `/v1/models` `max_model_len` |
| JSON schema output | `format` (native), `response_format` (`/v1`) | `response_format` | Structured outputs supported; exact fields not reviewed today: UNKNOWN |
| `tool_choice` | Not supported on `/v1/chat/completions` | Named tool choice listed in the v1.1.0 release notes; not tested | `auto`, `required`, `none`, named |

---

## 5. LAN service advertisement

**None of the three servers advertises itself on the LAN.** No official mDNS/DNS-SD service type exists for Ollama, llama-server or vLLM.

Evidence:

- Ollama: no file path in the repository tree matches mdns, zeroconf, bonjour, dnssd or avahi; `go.mod` has no such dependency; the docs do not mention it. The only documented way to expose the server is `OLLAMA_HOST=0.0.0.0:11434`. Sources: https://api.github.com/repos/ollama/ollama/git/trees/main?recursive=1 , https://github.com/ollama/ollama/blob/main/go.mod , https://github.com/ollama/ollama/blob/main/docs/faq.mdx .
- llama.cpp: no matching path in the repository tree; no mention in the server README. Source: https://api.github.com/repos/ggml-org/llama.cpp/git/trees/master?recursive=1 .
- vLLM: no matching path in the repository tree. Source: https://api.github.com/repos/vllm-project/vllm/git/trees/main?recursive=1 .

Third-party conventions exist but have no vendor backing:

- **Saturn** advertises OpenAI-compatible backends as `_saturn._tcp.local.` with TXT keys such as `version=1` and `api_type=openai`. It is a UC Santa Cruz master's-thesis project. Source: https://jperrello.github.io/Saturn .
- **ollana** (Rust crate) uses its own UDP discovery protocol, not mDNS. Source: https://docs.rs/crate/ollana/0.6.1/source/src/discovery.rs (seen in search results; not read in full).

What this means for FM1box: LAN discovery has to be active probing of known ports (11434 for Ollama; 9931 and 8080 for llama-server; 8000 for vLLM) followed by the detection rules in section 4, plus manual entry. If FM1box wants its own instances to be discoverable, it would have to define its own DNS-SD service type or adopt `_saturn._tcp`; neither is a standard.

---

## Open items (UNKNOWN today)

- Tool-calling reliability, coding quality and tokens/s for every shortlisted model on an RTX 3070 and on CPU. Nothing was run.
- Real VRAM use at 4k and 8k context. Verify with `GET /api/ps` (`size_vram`, `context_length`) after loading each candidate.
- Which variant (`llamacpp` or `mlx`) a Windows or Linux Ollama client pulls for multi-runner tags such as `qwen3.5:4b`. Pinning `-q4_K_M` avoids the question.
- Silent-install behaviour of `OllamaSetup.exe` (`/VERYSILENT` and whether the tray app auto-starts).
- Redistribution terms of the third-party GPU libraries inside the Ollama archives.
- Effective context of `nomic-embed-text` (GGUF 2,048 against `num_ctx` 8192 in its params).
- vLLM's error shape when tools are requested on a server started without `--enable-auto-tool-choice`.
- Existence of Qwen3.7-Plus and Qwen3.7-Flash (press reports only).

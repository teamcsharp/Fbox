/**
 * Bundled subset of docs/discovery/model-catalog.json (fetched 2026-12-01). GENERATED from that file —
 * do not edit values by hand; re-generate when discovery is refreshed.
 *
 * Sizes and digests come from the Ollama registry manifests. Memory figures are ESTIMATES (download bytes
 * + KV cache upper bound at the stated context + runtime overhead); nothing was benchmarked.
 */
import type { CatalogModel, OllamaRelease } from './catalog';

export const CATALOG_FETCHED_AT = "2026-12-01";

export const CATALOG_RECOMMENDED = {
  "default4b": "qwen3.5:4b-q4_K_M",
  "option7b": "qwen3:8b",
  "vision": "qwen3.5:4b-q4_K_M",
  "embedding": "nomic-embed-text:v1.5",
  "alternates": {
    "option7bStepUp": "qwen3.5:9b-q4_K_M",
    "vision": "qwen3-vl:4b",
    "embedding": "qwen3-embedding:0.6b"
  },
  "basis": "Selected on verified size, capabilities, licence and estimated fit on 8 GB VRAM. No benchmark or tool-calling quality test was run."
} as const;

export const CATALOG_MODELS: CatalogModel[] = [
  {
    "tag": "qwen3.5:4b-q4_K_M",
    "family": "qwen3.5",
    "params": "4.21B",
    "quant": "Q4_K_M",
    "downloadBytes": 3324173934,
    "contextLength": 262144,
    "capabilities": [
      "vision",
      "tools",
      "thinking"
    ],
    "vramEstimate8kBytes": 4797915758,
    "vramEstimate4kBytes": 4261044846,
    "vramEstimateRough": false,
    "license": "Apache-2.0",
    "redistributable": true,
    "requiresOllama": "0.30.0",
    "role": "default4b + vision",
    "notes": "Same manifest digest as generic-client resolution of qwen3.5:4b. Tag qwen3.5:4b is multi-runner (llamacpp 3.3GB / mlx 4.0GB); pin the -q4_K_M tag. Includes 675,569,120-byte vision projector (clip, 334M, BF16).",
    "sourceUrl": "https://ollama.com/library/qwen3.5:4b-q4_K_M",
    "manifestDigest": "sha256:d8b0f5e9760cd1682034f292d7ef72ec46f432149be0df7574bf2d6e92e38c04"
  },
  {
    "tag": "qwen3:8b",
    "family": "qwen3",
    "params": "8.2B",
    "quant": "Q4_K_M",
    "downloadBytes": 5225388164,
    "contextLength": 40960,
    "capabilities": [
      "tools",
      "thinking"
    ],
    "vramEstimate8kBytes": 6833347716,
    "vramEstimate4kBytes": 6229367940,
    "vramEstimateRough": false,
    "license": "Apache-2.0",
    "redistributable": true,
    "requiresOllama": null,
    "role": "option7b",
    "notes": "Text only. Fits an 8 GB card with headroom at 8k context. Family page last updated Oct 2025.",
    "sourceUrl": "https://ollama.com/library/qwen3:8b",
    "manifestDigest": "sha256:500a1f067a9f782620b40bee6f7b0c89e17ae61f686b92c24933e4ca4b2b8b41"
  },
  {
    "tag": "qwen3.5:9b-q4_K_M",
    "family": "qwen3.5",
    "params": "9.0B",
    "quant": "Q4_K_M",
    "downloadBytes": 6550825550,
    "contextLength": 262144,
    "capabilities": [
      "vision",
      "tools",
      "thinking"
    ],
    "vramEstimate8kBytes": 8024567374,
    "vramEstimate4kBytes": 7487696462,
    "vramEstimateRough": false,
    "license": "Apache-2.0",
    "redistributable": true,
    "requiresOllama": "0.30.0",
    "role": "step-up (tight on 8 GB)",
    "notes": "Nearest current-generation Qwen to 7-8B (there is no 7b/8b tag in qwen3.5). Estimate is at/over the usable VRAM of an 8 GB card at 8k context; expect partial CPU offload.",
    "sourceUrl": "https://ollama.com/library/qwen3.5:9b-q4_K_M",
    "manifestDigest": "sha256:56671c2ab9385f9cfcb404638e32cd62d88e3501d44822208363c010179a3c90"
  },
  {
    "tag": "qwen3:4b",
    "family": "qwen3",
    "params": "4.0B",
    "quant": "Q4_K_M",
    "downloadBytes": 2497293931,
    "contextLength": 262144,
    "capabilities": [
      "tools",
      "thinking"
    ],
    "vramEstimate8kBytes": 4105253483,
    "vramEstimate4kBytes": 3501273707,
    "vramEstimateRough": false,
    "license": "Apache-2.0",
    "redistributable": true,
    "requiresOllama": null,
    "role": "alt 4B text-only",
    "notes": "GGUF general.name 'Qwen3 4B Thinking 2507', parameter_count 4022468096.",
    "sourceUrl": "https://ollama.com/library/qwen3:4b",
    "manifestDigest": "sha256:359d7dd4bcdab3d86b87d73ac27966f4dbb9f5efdfcc75d34a8764a09474fae7"
  },
  {
    "tag": "qwen3-vl:4b",
    "family": "qwen3-vl",
    "params": "4.0B",
    "quant": "Q4_K_M",
    "downloadBytes": 3336619180,
    "contextLength": 262144,
    "capabilities": [
      "vision",
      "tools",
      "thinking"
    ],
    "vramEstimate8kBytes": 4944578732,
    "vramEstimate4kBytes": 4340598956,
    "vramEstimateRough": false,
    "license": "Apache-2.0",
    "redistributable": true,
    "requiresOllama": "0.30.0",
    "role": "alt vision",
    "notes": "Dedicated VL model; includes 839,325,984-byte projector.",
    "sourceUrl": "https://ollama.com/library/qwen3-vl:4b",
    "manifestDigest": "sha256:a1b29c246319cdcb1f3842f36d29f198f737c0cf516ba1bcba34b1b974e87980"
  },
  {
    "tag": "qwen2.5-coder:7b",
    "family": "qwen2.5-coder",
    "params": "7.6B",
    "quant": "Q4_K_M",
    "downloadBytes": 4683087561,
    "contextLength": 32768,
    "capabilities": [
      "tools"
    ],
    "vramEstimate8kBytes": 5552849609,
    "vramEstimate4kBytes": 5317968585,
    "vramEstimateRough": false,
    "license": "Apache-2.0",
    "redistributable": true,
    "requiresOllama": null,
    "role": "coding alt",
    "notes": "Code-specific; no thinking badge. key_len derived as embedding_length/head_count (3584/28). Do NOT bundle qwen2.5-coder:3b: its licence layer is the Qwen RESEARCH LICENSE.",
    "sourceUrl": "https://ollama.com/library/qwen2.5-coder:7b",
    "manifestDigest": "sha256:dae161e27b0e90dd1856c8bb3209201fd6736d8eb66298e75ed87571486f4364"
  },
  {
    "tag": "granite4.1:8b",
    "family": "granite4.1",
    "params": "8.8B",
    "quant": "Q4_K_M",
    "downloadBytes": 5347933017,
    "contextLength": 131072,
    "capabilities": [
      "tools"
    ],
    "vramEstimate8kBytes": 7090110297,
    "vramEstimate4kBytes": 6419021657,
    "vramEstimateRough": false,
    "license": "Apache-2.0",
    "redistributable": true,
    "requiresOllama": null,
    "role": "alt 8B tools",
    "notes": "key_len derived as embedding_length/head_count (4096/32).",
    "sourceUrl": "https://ollama.com/library/granite4.1:8b",
    "manifestDigest": "sha256:444af1c4b2fedd6b54041aca558e7300b0b3d5c0468c44619126240323ba2852"
  },
  {
    "tag": "granite4.1:3b",
    "family": "granite4.1",
    "params": "3.4B",
    "quant": "Q4_K_M",
    "downloadBytes": 2099520281,
    "contextLength": 131072,
    "capabilities": [
      "tools"
    ],
    "vramEstimate8kBytes": 3170608921,
    "vramEstimate4kBytes": 2835064601,
    "vramEstimateRough": false,
    "license": "Apache-2.0",
    "redistributable": true,
    "requiresOllama": null,
    "role": "CPU-light tools",
    "notes": "Smallest chat download in the shortlist. key_len derived as embedding_length/head_count (2560/40).",
    "sourceUrl": "https://ollama.com/library/granite4.1:3b",
    "manifestDigest": "sha256:6fd349357287c7ffc9e38189a93b48ea175d24fc566b38f09cfc564fb7f303eb"
  },
  {
    "tag": "nemotron-3-nano:4b-q4_K_M",
    "family": "nemotron-3-nano",
    "params": "4.0B",
    "quant": "Q4_K_M",
    "downloadBytes": 2837597147,
    "contextLength": 262144,
    "capabilities": [
      "tools",
      "thinking"
    ],
    "vramEstimate8kBytes": 3837597147,
    "vramEstimate4kBytes": null,
    "vramEstimateRough": true,
    "license": "NVIDIA Open Model License Agreement (last modified 2025-10-24)",
    "redistributable": true,
    "requiresOllama": "0.17.1",
    "role": "alt 4B tools",
    "notes": "GGUF parameter_count 3973556832. Hybrid architecture (per-layer kv head array).",
    "sourceUrl": "https://ollama.com/library/nemotron-3-nano:4b-q4_K_M",
    "manifestDigest": "sha256:6cc467f054393a55e98a74098abde0c762ffb6d1d8cd64becf30458f38886197"
  },
  {
    "tag": "ministral-3:8b",
    "family": "ministral-3",
    "params": "8.9B",
    "quant": "Q4_K_M",
    "downloadBytes": 6022236616,
    "contextLength": 262144,
    "capabilities": [
      "vision",
      "tools"
    ],
    "vramEstimate8kBytes": 7563087304,
    "vramEstimate4kBytes": 6992661960,
    "vramEstimateRough": false,
    "license": "Apache-2.0",
    "redistributable": true,
    "requiresOllama": null,
    "role": "alt 8B vision+tools",
    "notes": "GGUF parameter_count 8918026240. Vision encoder is inside the model blob. Tight on 8 GB at 8k.",
    "sourceUrl": "https://ollama.com/library/ministral-3:8b",
    "manifestDigest": "sha256:1922accd5827ebe6829e536369195db25eaf664528dc66206d646ea3bb386b71"
  },
  {
    "tag": "ministral-3:3b",
    "family": "ministral-3",
    "params": "3.8B",
    "quant": "Q4_K_M",
    "downloadBytes": 2953840808,
    "contextLength": 262144,
    "capabilities": [
      "vision",
      "tools"
    ],
    "vramEstimate8kBytes": 4226256040,
    "vramEstimate4kBytes": 3790048424,
    "vramEstimateRough": false,
    "license": "Apache-2.0",
    "redistributable": true,
    "requiresOllama": null,
    "role": "alt small vision+tools",
    "notes": "GGUF parameter_count 3849090048.",
    "sourceUrl": "https://ollama.com/library/ministral-3:3b",
    "manifestDigest": "sha256:f04aa1c738f64e13c625b82ae92504fc0260fa6723b509ed1ece0fa188179b1d"
  },
  {
    "tag": "rnj-1:8b",
    "family": "rnj-1",
    "params": "8.3B",
    "quant": "Q4_K_M",
    "downloadBytes": 5114440677,
    "contextLength": 32768,
    "capabilities": [
      "tools"
    ],
    "vramEstimate8kBytes": 6588182501,
    "vramEstimate4kBytes": 6051311589,
    "vramEstimateRough": false,
    "license": "Apache-2.0",
    "redistributable": true,
    "requiresOllama": null,
    "role": "alt 8B code",
    "notes": "GGUF parameter_count 8310501376; library description: optimized for code and STEM.",
    "sourceUrl": "https://ollama.com/library/rnj-1:8b",
    "manifestDigest": "sha256:d20e29ab8d0f11423b1e8da33764c8bdafc1d0abbb9971f68edd0f6d4176435f"
  },
  {
    "tag": "gemma4:e4b",
    "family": "gemma4",
    "params": "7.5B",
    "quant": "Q4_K_M",
    "downloadBytes": 6583656505,
    "contextLength": 131072,
    "capabilities": [
      "vision",
      "tools",
      "thinking",
      "audio"
    ],
    "vramEstimate8kBytes": 8392942649,
    "vramEstimate4kBytes": 7688299577,
    "vramEstimateRough": false,
    "license": "Apache-2.0",
    "redistributable": true,
    "requiresOllama": "0.30.9",
    "role": "not recommended for 8 GB",
    "notes": "'e4b' is NOT ~4B on disk: config model_type 7.5B, 6.58 GB with projector + draft model. KV estimate is an upper bound (model has shared-KV layers and sliding-window attention). Requires Ollama >= 0.30.9.",
    "sourceUrl": "https://ollama.com/library/gemma4:e4b",
    "manifestDigest": "sha256:dc35e8d9c6061baa6f0fa870975ab6932e2542b579b13ea0f199fa4bb7300c9c"
  },
  {
    "tag": "bonsai-2:9b",
    "family": "bonsai-2",
    "params": "9.0B",
    "quant": "Q2_0",
    "downloadBytes": 3180880170,
    "contextLength": 262144,
    "capabilities": [
      "vision",
      "tools",
      "thinking"
    ],
    "vramEstimate8kBytes": 4654621994,
    "vramEstimate4kBytes": 4117751082,
    "vramEstimateRough": false,
    "license": "Apache-2.0",
    "redistributable": true,
    "requiresOllama": "0.40.6",
    "role": "experimental",
    "notes": "Ternary-weight (file_type Q2_0) build on the qwen35 architecture; requires Ollama >= 0.40.6. Quality not evaluated.",
    "sourceUrl": "https://ollama.com/library/bonsai-2:9b",
    "manifestDigest": "sha256:c8b5462f8688647fe0b53568e3c00181ada5f05300aa4bf00695f2902f4d388e"
  },
  {
    "tag": "lfm2.5:8b",
    "family": "lfm2.5",
    "params": "8.5B",
    "quant": "Q4_K_M",
    "downloadBytes": 5156075525,
    "contextLength": 128000,
    "capabilities": [
      "tools",
      "thinking"
    ],
    "vramEstimate8kBytes": 5856075525,
    "vramEstimate4kBytes": null,
    "vramEstimateRough": true,
    "license": "LFM Open License v1.0",
    "redistributable": false,
    "requiresOllama": "0.30.0",
    "role": "listed for completeness",
    "notes": "8B MoE (library description: LFM2.5-8B-A1B).",
    "sourceUrl": "https://ollama.com/library/lfm2.5:8b",
    "manifestDigest": "sha256:9cf756159fc2f3b9128c6a3f544ec90c5e9b8afdbb4179a57b8aea9de589cfb2"
  },
  {
    "tag": "nomic-embed-text:v1.5",
    "family": "nomic-embed-text",
    "params": "137M",
    "quant": "F16",
    "downloadBytes": 274302450,
    "contextLength": 2048,
    "capabilities": [
      "embedding"
    ],
    "vramEstimate8kBytes": 474302450,
    "vramEstimate4kBytes": null,
    "vramEstimateRough": true,
    "license": "Apache-2.0",
    "redistributable": true,
    "requiresOllama": null,
    "role": "embedding (default)",
    "notes": "768-dim (GGUF embedding_length). GGUF context_length 2048 (page shows 2K) although the params layer sets num_ctx 8192. Same digest as :latest.",
    "sourceUrl": "https://ollama.com/library/nomic-embed-text:v1.5",
    "manifestDigest": "sha256:0a109f422b47e3a30ba2b10eca18548e944e8a23073ee3f3e947efcf3c45e59f"
  },
  {
    "tag": "qwen3-embedding:0.6b",
    "family": "qwen3-embedding",
    "params": "595.78M",
    "quant": "Q8_0",
    "downloadBytes": 639150858,
    "contextLength": 32768,
    "capabilities": [
      "embedding"
    ],
    "vramEstimate8kBytes": 939150858,
    "vramEstimate4kBytes": null,
    "vramEstimateRough": true,
    "license": "Apache-2.0 (GGUF general.license; no licence layer in manifest)",
    "redistributable": true,
    "requiresOllama": null,
    "role": "embedding (alt, long context)",
    "notes": "1024-dim.",
    "sourceUrl": "https://ollama.com/library/qwen3-embedding:0.6b",
    "manifestDigest": "sha256:ac6da0dfba84a81fdbfbaf330198c33cd77c4cdfc53e8bc50eb581914a15621d"
  },
  {
    "tag": "embeddinggemma:300m",
    "family": "embeddinggemma",
    "params": "307.58M",
    "quant": "BF16",
    "downloadBytes": 621875917,
    "contextLength": 2048,
    "capabilities": [
      "embedding"
    ],
    "vramEstimate8kBytes": 821875917,
    "vramEstimate4kBytes": null,
    "vramEstimateRough": true,
    "license": "Gemma Terms of Use (last modified 2025-03-24)",
    "redistributable": true,
    "requiresOllama": null,
    "role": "embedding (alt)",
    "notes": "768-dim; default tag is BF16 (622 MB); 300m-qat-q8_0 is 338 MB per tags page.",
    "sourceUrl": "https://ollama.com/library/embeddinggemma:300m",
    "manifestDigest": "sha256:85462619ee721b466c5927d109d4cb765861907d5417b9109caebc4e614679f1"
  },
  {
    "tag": "embeddinggemma-2:270m",
    "family": "embeddinggemma-2",
    "params": "271.00M",
    "quant": "Q8_0",
    "downloadBytes": 303957438,
    "contextLength": 262144,
    "capabilities": [
      "embedding"
    ],
    "vramEstimate8kBytes": 503957438,
    "vramEstimate4kBytes": null,
    "vramEstimateRough": true,
    "license": "Apache-2.0 (GGUF general.license; no licence layer in manifest)",
    "redistributable": true,
    "requiresOllama": "0.40.4",
    "role": "embedding (alt, newest)",
    "notes": "512-dim; text-only variant (the 440m/740m tags add vision). Requires Ollama >= 0.40.4.",
    "sourceUrl": "https://ollama.com/library/embeddinggemma-2:270m",
    "manifestDigest": "sha256:c21dd30c1e38444d3b4faa091407b6fa97221447b4965d74931d43d7f09bbbfd"
  },
  {
    "tag": "all-minilm:l6-v2",
    "family": "all-minilm",
    "params": "23M",
    "quant": "F16",
    "downloadBytes": 45960996,
    "contextLength": 512,
    "capabilities": [
      "embedding"
    ],
    "vramEstimate8kBytes": 145960996,
    "vramEstimate4kBytes": null,
    "vramEstimateRough": true,
    "license": "Apache-2.0",
    "redistributable": true,
    "requiresOllama": null,
    "role": "embedding (tiny)",
    "notes": "384-dim; params layer sets num_ctx 256.",
    "sourceUrl": "https://ollama.com/library/all-minilm:l6-v2",
    "manifestDigest": "sha256:1b226e2802dbb772b5fc32a58f103ca1804ef7501331012de126ab22f67475ef"
  }
];

export const OLLAMA_RELEASE: OllamaRelease = {
  "version": "0.40.19",
  "tag": "v0.40.19",
  "publishedAt": "2026-11-26T17:52:02Z",
  "releaseUrl": "https://github.com/ollama/ollama/releases/tag/v0.40.19",
  "license": "MIT",
  "checksumUrl": "https://github.com/ollama/ollama/releases/download/v0.40.19/sha256sum.txt",
  "assets": [
    {
      "name": "ollama-linux-amd64-mlx.tar.zst",
      "url": "https://github.com/ollama/ollama/releases/download/v0.40.19/ollama-linux-amd64-mlx.tar.zst",
      "sha256": "e34f43c3444f4330288b804194c4b568f0c8d112f7e5f44f3edda11350f7b6a0",
      "sizeBytes": 1135312665
    },
    {
      "name": "ollama-linux-amd64-rocm.tar.zst",
      "url": "https://github.com/ollama/ollama/releases/download/v0.40.19/ollama-linux-amd64-rocm.tar.zst",
      "sha256": "a0441f39adf2c4da3e9513ee8f24e088fdcbc6236eef715e5db0fc2c5ba59985",
      "sizeBytes": 1059538173
    },
    {
      "name": "ollama-linux-amd64.tar.zst",
      "url": "https://github.com/ollama/ollama/releases/download/v0.40.19/ollama-linux-amd64.tar.zst",
      "sha256": "8eb99f9dd91c82f4c51a2c891415bfbdf07bd43f627d82514c47dfd613d2070f",
      "sizeBytes": 1649689331
    },
    {
      "name": "ollama-linux-arm64-jetpack6.tar.zst",
      "url": "https://github.com/ollama/ollama/releases/download/v0.40.19/ollama-linux-arm64-jetpack6.tar.zst",
      "sha256": "4d636b32a7a40d72314696be8688c1e4bbd25b747ff8ef006d4b4b55ae17512a",
      "sizeBytes": 287936780
    },
    {
      "name": "ollama-linux-arm64.tar.zst",
      "url": "https://github.com/ollama/ollama/releases/download/v0.40.19/ollama-linux-arm64.tar.zst",
      "sha256": "29e1dd8826628d73c49655b497c70cb3f3c40f7d0d43ca8f8a150a4e6e4dbc72",
      "sizeBytes": 1705316386
    },
    {
      "name": "ollama-windows-amd64-mlx.zip",
      "url": "https://github.com/ollama/ollama/releases/download/v0.40.19/ollama-windows-amd64-mlx.zip",
      "sha256": "0cce8da5a7727f70d6fba97ab099f4c14d7b2dda0d1c08dd6126443fb44d0e19",
      "sizeBytes": 924789644
    },
    {
      "name": "ollama-windows-amd64-rocm.zip",
      "url": "https://github.com/ollama/ollama/releases/download/v0.40.19/ollama-windows-amd64-rocm.zip",
      "sha256": "135c1538d578c7abb5042e7392f1ce98fbed77cdfaf74a8e586d25bd05806349",
      "sizeBytes": 266561816
    },
    {
      "name": "ollama-windows-amd64.zip",
      "url": "https://github.com/ollama/ollama/releases/download/v0.40.19/ollama-windows-amd64.zip",
      "sha256": "0114b9f103d783b96f14390cf7f11d0fa360040b3ee9941f370fdee503cca308",
      "sizeBytes": 1718318809
    },
    {
      "name": "ollama-windows-arm64.zip",
      "url": "https://github.com/ollama/ollama/releases/download/v0.40.19/ollama-windows-arm64.zip",
      "sha256": "8f082879da3dca04b04941f4a1f949a1f5ac760bd4ee94461bae42947492c491",
      "sizeBytes": 404875478
    },
    {
      "name": "OllamaSetup.exe",
      "url": "https://github.com/ollama/ollama/releases/download/v0.40.19/OllamaSetup.exe",
      "sha256": "8b5714e2516809bd8b95d136d42846df2d98b87df514cd5508eb69b5e5f43143",
      "sizeBytes": 1953925384
    }
  ]
};

/**
 * Toolchain manifest (pure data + pure checks; no node:, no DOM).
 *
 * Every toolchain FM1box can use is declared here with where it comes from, which hosts it runs on, what
 * its licence allows and the hash contract that decides whether an installation is the pinned one.
 * `./node` implements locate / verify / provision against this manifest.
 *
 * Evidence for each pin is in `evidence`; nothing here is a guess. A value that is not established is
 * `null` and the UI must show it as unknown.
 */

/** A host platform as `${process.platform}-${process.arch}`, limited to the hosts toolchains are published for. */
export type HostKey = 'win32-x64' | 'linux-x64' | 'linux-arm64' | 'darwin-x64' | 'darwin-arm64';
/** Every `HostKey`. */
export const ALL_HOSTS: readonly HostKey[] = ['win32-x64', 'linux-x64', 'linux-arm64', 'darwin-x64', 'darwin-arm64'];

/** The `HostKey` for a platform/arch pair (e.g. `process.platform`, `process.arch`), or null when it is not a known host. */
export function hostKey(platform: string, arch: string): HostKey | null {
  const k = `${platform}-${arch}`;
  return (ALL_HOSTS as readonly string[]).includes(k) ? (k as HostKey) : null;
}

/** Container format of a toolchain download; `inno-setup` installers are unpacked without being run. */
export type ArchiveKind = 'zip' | 'tar.xz' | 'inno-setup';

/** One downloadable archive of a toolchain for one host. */
export interface ToolchainArchive {
  host: HostKey;
  url: string;
  /** Bytes, as published by the source (or measured with HTTP HEAD when the source publishes none). */
  size: number;
  /** sha256 of the downloaded file. `pinnedBy` says who vouches for it. */
  sha256: string | null;
  pinnedBy: 'vendor-index' | 'observed' | 'none';
  kind: ArchiveKind;
  /** Directory inside the archive that becomes the toolchain root (zip / tar only). */
  stripPrefix?: string;
}

/** What a toolchain is for: compiling firmware for pi32v2, compiling for the host, or vendor files used when packing images. */
export type ToolchainRole = 'target-compiler' | 'host-compiler' | 'pack-resources';
/** How a build drives the tools of this toolchain (see `toolInvocation`). */
export type ToolchainFlavor = 'jieli-windows' | 'jieli-linux' | 'open-llvm' | 'zig' | 'none';

/**
 * Manifest entry of one toolchain: origin, supported hosts, licence, download archives, the sha256 file
 * contract that identifies a valid installation, logical tool paths and provisioning/consent text.
 */
export interface ToolchainDef {
  id: string;
  name: string;
  version: string;
  role: ToolchainRole;
  flavor: ToolchainFlavor;
  /** Hosts the vendor supports. Anything else reports `unsupported-host`. */
  hosts: HostKey[];
  /** May FM1box ship this inside its installer? `false` = download on the user's machine with consent, or user-provided path. */
  redistributable: boolean;
  licence: { spdx: string | null; note: string; evidence: string };
  /** Environment variable that points at an existing installation. */
  envVar: string | null;
  archives: ToolchainArchive[];
  /**
   * Files that must exist with exactly these sha256 values, relative to the toolchain root.
   * `source` says where the contract comes from. An empty contract with `contractFrom: 'install-lock'`
   * means the per-file hashes are recorded from the hash-verified archive at install time.
   */
  contract: Record<string, string>;
  contractFrom: 'vendor-manifest' | 'upstream-pin' | 'install-lock';
  contractEvidence: string;
  /** Logical tool name -> path relative to the toolchain root. */
  tools: Record<string, string>;
  /** Whether `toolchain.provision` can install it without the user doing anything by hand. */
  provision: { supported: boolean; how: string };
  /** What the user is asked to agree to before a download starts. */
  consent: string;
  status: 'supported' | 'experimental';
  notes: string[];
}

/** The 22-file contract of `m-vave/fm1_open` `sdk/manifest.json` -> `external_toolchain.files` (commit 4c7496da). */
export const JIELI_253_CONTRACT: Record<string, string> = {
  'bin/clang.exe': 'd4bc97cf421c1ccc373dd8924ce88720ff7457b3f1478d15df4aeda6ae923bce',
  'bin/llvm-ar.exe': 'fc5b72c4eb22380620c9b00ef280352c44d89239dc9f36e89748c6ea371eae4b',
  'bin/llvm-nm.exe': '12eb85d0d2f890e7ee425ed50646910fd344ae311d4f7b9e9848594f74fcf519',
  'bin/llvm-objcopy.exe': '9e5fca782ee15f8ffe56478c865fbc336e1cb91303c8eb2dd5d683b408f8551d',
  'bin/LLVMgold.dll': '205f648a4f52ba0fe95809df46e6e9b1d69bb0e4da6a6d78a1c967913ea892e9',
  'bin/pi32v2-ld.exe': '88de894299358409e3d7e551fbc136492a197991be692f91217e5784226b1ed5',
  'lib/clang/4.0.1/include/__stddef_max_align_t.h': 'dce69bb2ec1ab06a601acc54a7e25e40ace346a396abe6447e7a9e64f86bf9bf',
  'lib/clang/4.0.1/include/float.h': 'd236be1dfcfc29175941ab76845a49c76b640d7270a9c397290d9e3917268d7f',
  'lib/clang/4.0.1/include/inttypes.h': '43f9433e337758aa4eba3ba4a19d01f14e4f9c810f3db6e4e9974ff98d3c4ae5',
  'lib/clang/4.0.1/include/iso646.h': '43dfedabfb32036a8b5e7807b32ae9221e2e1e2a63fd70493a6dce8d1511062e',
  'lib/clang/4.0.1/include/limits.h': '1a60425615973f02ce4c49d31aae78e6c302d47e263becd144eb3da077553946',
  'lib/clang/4.0.1/include/stdalign.h': '2c416bccf3b76674deb6b1287ba25e5c813af1d8f46cbfff08cd7df7c17b4387',
  'lib/clang/4.0.1/include/stdarg.h': '851999cd67ec46ab52caa8d5f5269098a440e69cb82907ffb462a43c36c6848d',
  'lib/clang/4.0.1/include/stdatomic.h': '1a07ffb7d97b2bedd50d64732023323b444e37fa5c580ee203e684d1c2488544',
  'lib/clang/4.0.1/include/stdbool.h': 'ce3b41a425f4644b1e295fb02d6295696abd3edffdefef3215753d0645c8e508',
  'lib/clang/4.0.1/include/stddef.h': '3478129e13d5e09958c4d694fff3121f36a75be46a13791d603ab85c44daa0aa',
  'lib/clang/4.0.1/include/stdint.h': 'da3b1c3c671d453db5dca24217e4c0da9b91c797dbab9b3477593db2d0e80588',
  'lib/clang/4.0.1/include/stdnoreturn.h': '8399290f592ed04cdcc48dc77ea3f671b6abd4855bf12ff8e73a3d31c540a825',
  'lib/clang/4.0.1/include/tgmath.h': 'fa2e21b525617832439fd3aaf3b40efbdf79dd884d6468a9737d64f12ce0f552',
  'lib/clang/4.0.1/include/unwind.h': '9053efe71f6dcca69620543fe988394e87b723cb2cfe0246fea7443d84941a10',
  'lib/clang/4.0.1/include/vadefs.h': '8b0e83b2870416ffedb1e357822a00aaa8fb6114c664b261eca9f00234f57a81',
  'lib/clang/4.0.1/include/varargs.h': '9079656409b2debe2ea2b6db4357ac3bf3b4c065a9647a283469d4d422dee0f8',
};

/** The three JieLi AC79 SDK files every Felucca-family package carries (dinghy `tools/build.py:51-55`, fm1-base `tools/build.py` SDK_SHA256). */
export const AC79_PACK_CONTRACT: Record<string, string> = {
  'uboot.boot': '4e3b4c220dc96641cb5a723f41e68ce41d5261ae9434bb33fbd7f2c59976ded4',
  'cfg_tool.bin': '276579954f076886a6a7694f65dc71c034a63a2c204b76749065c0ac7b010d1b',
  'cfg/eq_cfg_hw.bin': '41167491bffed4651750719c973d2758adeb9021a5670d02d6a53c85ed80ea7d',
};

const ZIG = '0.17.1';
const zigArchive = (host: HostKey, triple: string, ext: 'zip' | 'tar.xz', sha256: string, size: number): ToolchainArchive => ({
  host, url: `https://ziglang.org/download/${ZIG}/zig-${triple}-${ZIG}.${ext}`, size, sha256, pinnedBy: 'vendor-index', kind: ext,
  stripPrefix: `zig-${triple}-${ZIG}`,
});

/**
 * Every toolchain FM1box knows: JieLi Windows 2.5.3 (target), Zig (host C compiler), pi32v2-llvm
 * (experimental open target compiler) and the AC79 SDK packaging files. Evidence for each pin is inline.
 */
export const TOOLCHAINS: readonly ToolchainDef[] = [
  {
    id: 'jieli-pi32v2-2.5.3',
    name: 'JieLi Windows toolchain 2.5.3 (PI32v2 clang 4.0.1, r3)',
    version: '2.5.3',
    role: 'target-compiler',
    flavor: 'jieli-windows',
    hosts: ['win32-x64'],
    redistributable: false,
    licence: {
      spdx: null,
      note: 'No licence text is published with the toolchain. FM1box never bundles, commits or redistributes it: it is downloaded from JieLi on the user\'s machine, or the user points FM1box at an existing installation.',
      evidence: 'docs/discovery/hardware-and-toolchain.md §4.2 (licence row: UNKNOWN); the installer is Authenticode-signed by "ZhuHai JieLi Technology Co.,Ltd" (checked 2026-12-01).',
    },
    envVar: 'FM1_PI32_TOOLCHAIN',
    archives: [{
      host: 'win32-x64',
      url: 'https://jl-update.oss-cn-shenzhen.aliyuncs.com/2.5.3.exe',
      size: 52860672,
      // JieLi publishes no hash for the installer. This is the file served on 2026-12-01; the binding check is the
      // 22-file vendor contract below, which the official SDK itself enforces before every build.
      sha256: '399bd518a28e47a7a0394506cebd5bf658748a58cd6b7c02512e24b4b88c5a5e',
      pinnedBy: 'observed',
      kind: 'inno-setup',
    }],
    contract: JIELI_253_CONTRACT,
    contractFrom: 'vendor-manifest',
    contractEvidence: 'm-vave/fm1_open@4c7496da sdk/manifest.json:73-100 (external_toolchain.files), enforced by sdk/Build.ps1:304-314; download URL from README.md:40',
    tools: {
      cc: 'bin/clang.exe', ld: 'bin/pi32v2-ld.exe', ltoPlugin: 'bin/LLVMgold.dll', nm: 'bin/llvm-nm.exe',
      objcopy: 'bin/llvm-objcopy.exe', ar: 'bin/llvm-ar.exe', objdump: 'bin/llvm-objdump.exe',
    },
    provision: {
      supported: true,
      how: 'Downloads JieLi\'s installer (Inno Setup, data version 5.5.7), checks the file hash, unpacks its payload into the FM1box toolchain cache without running it (the installer itself requires Code::Blocks and always installs to C:\\JL) and then verifies all 22 contracted files.',
    },
    consent: 'Download the JieLi toolchain installer (52.9 MB) from jl-update.oss-cn-shenzhen.aliyuncs.com and unpack it into the FM1box toolchain cache (the installer is not executed; nothing is written outside the cache). JieLi publishes no licence for it; FM1box will not redistribute it. All 22 files pinned by the official FM1 SDK are verified by SHA-256 afterwards.',
    status: 'supported',
    notes: [
      'Windows x64 is the only host M-VAVE supports for the official SDK (fm1_open README.md:40).',
      'Earlier V14 kits pinned 2.5.2 and reject 2.5.3 (README.md:42).',
    ],
  },
  {
    id: `zig-${ZIG}`,
    name: `Zig ${ZIG} (host C compiler: zig cc)`,
    version: ZIG,
    role: 'host-compiler',
    flavor: 'zig',
    hosts: ['win32-x64', 'linux-x64', 'linux-arm64', 'darwin-x64', 'darwin-arm64'],
    redistributable: true,
    licence: { spdx: 'MIT', note: 'Zig is MIT-licensed; the bundled LLVM/clang, musl and libc headers carry their own permissive licences, shipped in the archive.', evidence: 'https://ziglang.org/download/index.json (2026-12-01); LICENSE in each archive' },
    envVar: 'FM1BOX_ZIG',
    archives: [
      zigArchive('win32-x64', 'x86_64-windows', 'zip', 'b03f477a1943673e02aca0f570e8030dffd536ce1f45cbc4d3326ec31159562e', 100343666),
      zigArchive('linux-x64', 'x86_64-linux', 'tar.xz', '3581863e3cbcfd0fce0efc682ce7e9e93da96668a977791d356a26d2a7e9b17a', 57411036),
      zigArchive('linux-arm64', 'aarch64-linux', 'tar.xz', 'a1546d5646eb184437918d6635ca6b762a0e889eac09cef720ee7a1ed3fe7795', 52977364),
      zigArchive('darwin-x64', 'x86_64-macos', 'tar.xz', '9af07b20319fbd0c92ee46ad23e81d6a782b1aaea2cfb8dcbff35f1d2c7ddbb7', 59496824),
      zigArchive('darwin-arm64', 'aarch64-macos', 'tar.xz', '75f1bc7a1e9852f17ec9a0c1895f767c4ec56d46bc8a834920eece1d0359dd8d', 54001240),
    ],
    contract: {},
    contractFrom: 'install-lock',
    contractEvidence: 'Archive sha256 from https://ziglang.org/download/index.json (fetched 2026-12-01). Per-file hashes are written to .fm1box-toolchain.json from the verified archive when it is unpacked.',
    tools: { zig: 'zig' },
    provision: { supported: true, how: 'Downloads the official archive for this host, verifies its sha256 against the index and unpacks it with a path-traversal guard.' },
    consent: 'Download the official Zig compiler archive from ziglang.org (53-100 MB depending on the platform, MIT licence).',
    status: 'supported',
    notes: ['Used for host-side compilation (syntax checks, host preview builds). It does not target pi32v2.'],
  },
  {
    id: 'pi32v2-llvm-23.1.6-2',
    name: 'pi32v2-llvm 23.1.6-2 (open LLVM with an experimental pi32v2 target)',
    version: '23.1.6-2',
    role: 'target-compiler',
    flavor: 'open-llvm',
    hosts: ['win32-x64', 'linux-x64', 'linux-arm64', 'darwin-arm64'],
    redistributable: true,
    licence: {
      spdx: 'Apache-2.0 WITH LLVM-exception',
      note: 'Reported as Apache-2.0 with LLVM exceptions; the licence file inside the release archives was NOT inspected (nothing was downloaded).',
      evidence: 'docs/discovery/hardware-and-toolchain.md §4.6; https://github.com/jvitkauskas/pi32v2-llvm (project page, 2026-12-01)',
    },
    envVar: 'FM1B_OPEN_TC',
    archives: [
      { host: 'linux-arm64', url: 'https://github.com/jvitkauskas/pi32v2-llvm/releases/download/pi32v2-23.1.6-2/pi32v2-llvm-23.1.6-2-linux-arm64.tar.xz', size: 54085528, sha256: null, pinnedBy: 'none', kind: 'tar.xz' },
      { host: 'linux-x64', url: 'https://github.com/jvitkauskas/pi32v2-llvm/releases/download/pi32v2-23.1.6-2/pi32v2-llvm-23.1.6-2-linux-x64.tar.xz', size: 61966580, sha256: null, pinnedBy: 'none', kind: 'tar.xz' },
      { host: 'win32-x64', url: 'https://github.com/jvitkauskas/pi32v2-llvm/releases/download/pi32v2-23.1.6-2/pi32v2-llvm-23.1.6-2-windows-x64.zip', size: 108518063, sha256: null, pinnedBy: 'none', kind: 'zip' },
      { host: 'darwin-arm64', url: 'https://github.com/jvitkauskas/pi32v2-llvm/releases/download/pi32v2-23.1.6-2/pi32v2-llvm-23.1.6-2-macos-arm64.tar.xz', size: 35517008, sha256: null, pinnedBy: 'none', kind: 'tar.xz' },
    ],
    contract: {},
    contractFrom: 'install-lock',
    contractEvidence: 'No hash is pinned: the archives were not downloaded for this evaluation. Sizes are from the GitHub API on 2026-12-01 (hardware-and-toolchain.md §4.6).',
    tools: { cc: 'bin/clang', ld: 'bin/ld.lld', objcopy: 'bin/llvm-objcopy', objdump: 'bin/llvm-objdump', ar: 'bin/llvm-ar', nm: 'bin/llvm-nm' },
    provision: { supported: false, how: 'Not provisioned automatically: no archive hash is pinned and the operator has not approved the download. Point FM1B_OPEN_TC (or toolchain.setPath) at an unpacked release.' },
    consent: 'pi32v2-llvm is experimental and is not downloaded by FM1box. Install it yourself and set its path.',
    status: 'experimental',
    notes: [
      'fm1-base drives it with JieLi\'s flags minus -mfprev1 and -integrated-as, ld.lld instead of pi32v2-ld and no LTO plugin (charlesvestal/fm1-base tools/build.py:534-620).',
      'fm1-base calls its open-toolchain mode "an experiment ... not tried on an FM-1" (tools/build.py:392-399); the community wiki reports firmwares built with it running on hardware (fm1-dev wiki docs/Tools.md:18). Neither was verified here.',
      'It is the only native option on Linux ARM64 and macOS arm64. It cannot be combined with JieLi\'s Bluetooth/WiFi libraries, and linking M-VAVE\'s closed libfm1_engine.a with it is untested.',
    ],
  },
  {
    id: 'ac79-pack-1.2.1',
    name: 'JieLi AC79 SDK packaging files (uboot.boot, cfg_tool.bin, eq_cfg_hw.bin), SDK V1.2.1',
    version: 'AC79NN_SDK_V1.2.1_2023-12-13',
    role: 'pack-resources',
    flavor: 'none',
    hosts: ['win32-x64', 'linux-x64', 'linux-arm64', 'darwin-x64', 'darwin-arm64'],
    redistributable: true,
    licence: { spdx: 'Apache-2.0', note: 'The AC79 SDK is declared Apache-2.0 as a whole; ship LICENSES/Apache-2.0.txt with every package that contains these files.', evidence: 'hugelton/felucca-bsp LICENSING.md ("Tools"); m-vave/fm1_open THIRD_PARTY.md:19-20,39' },
    envVar: 'AC79_SDK',
    archives: [],
    contract: AC79_PACK_CONTRACT,
    contractFrom: 'upstream-pin',
    contractEvidence: 'zvenson/dinghy tools/build.py:51-55; charlesvestal/fm1-base tools/toolchain.lock (ac79-sdk tag AC79NN_SDK_V1.2.1_2023-12-13)',
    tools: { uboot: 'uboot.boot', cfgTool: 'cfg_tool.bin', eqCfg: 'cfg/eq_cfg_hw.bin' },
    provision: { supported: true, how: 'Harvested, hash-checked, from a Felucca-family .fwsc package that is already on this machine (every such package carries all three files), or read from an AC79 SDK checkout (cpu/wl82/tools).' },
    consent: 'No download: the three files are copied out of a firmware package you already have and verified by SHA-256.',
    status: 'supported',
    notes: ['An AC79 SDK checkout keeps the files under cpu/wl82/tools/; the managed copy keeps them at the root.'],
  },
];

/** The `TOOLCHAINS` entry with this id, or `undefined`. */
export function getToolchainDef(id: string): ToolchainDef | undefined {
  return TOOLCHAINS.find((t) => t.id === id);
}

// ---------------------------------------------------------------------------------------------
// Status
// ---------------------------------------------------------------------------------------------

/** Outcome of locating and verifying a toolchain on this host. */
export type ToolchainState = 'found' | 'missing' | 'hash-mismatch' | 'unsupported-host';
/** Where the resolved installation came from: a configured path, the toolchain's env var, or the managed cache. */
export type ToolchainOrigin = 'settings' | 'env' | 'managed';

/** One contracted file that is absent (`actual` null) or whose sha256 differs from `expected`. */
export interface ToolchainFileCheck { path: string; expected: string; actual: string | null }

/** Result of checking one toolchain on this host, with counts, mismatches and the next step for the user. */
export interface ToolchainStatus {
  id: string;
  name: string;
  version: string;
  role: ToolchainRole;
  state: ToolchainState;
  host: string;
  /** Resolved toolchain root (the directory the contract paths are relative to), when one was found. */
  root: string | null;
  origin: ToolchainOrigin | null;
  /** Number of contracted files checked / matching. */
  checked: number;
  matched: number;
  /** Files that are absent or differ (at most 8 are listed; `mismatchCount` has the total). */
  mismatches: ToolchainFileCheck[];
  mismatchCount: number;
  /** sha256 over the sorted "path:sha256" contract lines of the verified installation: the toolchain's identity in build cache keys. */
  identity: string | null;
  redistributable: boolean;
  licence: string;
  /** What to do next; always present unless state is `found`. */
  remediation: string | null;
}

/** Compare measured hashes with a contract. `actual` maps contract path -> sha256, or null when the file is absent. */
export function checkContract(contract: Record<string, string>, actual: Record<string, string | null | undefined>): ToolchainFileCheck[] {
  const bad: ToolchainFileCheck[] = [];
  for (const path of Object.keys(contract).sort()) {
    const got = actual[path] ?? null;
    if (got === null || got.toLowerCase() !== contract[path].toLowerCase()) bad.push({ path, expected: contract[path], actual: got });
  }
  return bad;
}

/** Stable text whose hash identifies a verified installation. */
export function contractIdentityText(id: string, files: Record<string, string>): string {
  return [id, ...Object.keys(files).sort().map((p) => `${p}:${files[p].toLowerCase()}`)].join('\n');
}

/**
 * User-facing next step for a toolchain in `state` on `host`: provision it, point the env var or
 * `toolchain.setPath` at an installation, or (for an unsupported host) the alternatives. Null when `found`.
 */
export function remediationFor(def: ToolchainDef, state: ToolchainState, host: string, mismatches: ToolchainFileCheck[] = []): string | null {
  if (state === 'found') return null;
  if (state === 'unsupported-host') {
    const hosts = def.hosts.join(', ');
    if (def.role === 'target-compiler' && def.flavor === 'jieli-windows') {
      return `${def.name} runs on ${hosts} only; this host is ${host}. Options: build on a Windows x64 machine (remote build worker), or use the experimental open toolchain pi32v2-llvm on this host (toolchain.setPath id="pi32v2-llvm-23.1.6-2"). See docs/discovery/build-feasibility.md.`;
    }
    return `${def.name} is not available for ${host} (supported: ${hosts}).`;
  }
  const point = def.envVar ? `set ${def.envVar}, or call toolchain.setPath with id="${def.id}"` : `call toolchain.setPath with id="${def.id}"`;
  if (state === 'missing') {
    return def.provision.supported
      ? `Not installed. Call toolchain.provision with id="${def.id}" (${def.provision.how}) or, if you already have it, ${point}.`
      : `Not installed. ${def.provision.how} Then ${point}.`;
  }
  const first = mismatches[0];
  const what = first ? (first.actual === null ? `${first.path} is missing` : `${first.path} has sha256 ${first.actual.slice(0, 12)}…, expected ${first.expected.slice(0, 12)}…`) : 'a contracted file differs';
  return `The installation does not match the pinned ${def.version} contract (${what}; ${mismatches.length} file(s) in total). Install exactly version ${def.version}${def.provision.supported ? ` (toolchain.provision id="${def.id}" replaces the managed copy)` : ''}, or ${point} to a matching installation. Builds are refused until the hashes match.`;
}

// ---------------------------------------------------------------------------------------------
// Archive path safety (zip-slip guard)
// ---------------------------------------------------------------------------------------------

/** Thrown by `safeArchivePath` for an entry name that could escape the extraction root; `entry` is the offending name. */
export class UnsafeArchivePathError extends Error {
  readonly code = 'unsafe_archive_path';
  constructor(readonly entry: string, reason: string) {
    super(`Refusing archive entry "${entry}": ${reason}`);
    this.name = 'UnsafeArchivePathError';
  }
}

/**
 * Validate an archive entry name and return it as a clean, forward-slash, relative path that cannot leave
 * the extraction root. Throws UnsafeArchivePathError for absolute paths, drive letters, UNC paths, `..`
 * segments, NUL bytes, Windows device names, trailing dots/spaces and alternate data streams.
 * `stripPrefix` removes a leading directory; entries outside it return null (skipped, not an error).
 */
export function safeArchivePath(entry: string, stripPrefix?: string): string | null {
  if (typeof entry !== 'string' || entry.length === 0) throw new UnsafeArchivePathError(String(entry), 'empty name');
  if (entry.includes('\0')) throw new UnsafeArchivePathError(entry, 'NUL byte in name');
  if (entry.length > 1024) throw new UnsafeArchivePathError(entry.slice(0, 64) + '…', 'name longer than 1024 characters');
  const unified = entry.replace(/\\/g, '/');
  if (unified.startsWith('/')) throw new UnsafeArchivePathError(entry, 'absolute path');
  if (/^[A-Za-z]:/.test(unified)) throw new UnsafeArchivePathError(entry, 'drive-letter path');
  const parts: string[] = [];
  for (const seg of unified.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') throw new UnsafeArchivePathError(entry, 'parent-directory segment');
    if (seg.includes(':')) throw new UnsafeArchivePathError(entry, 'colon in a path segment (alternate data stream)');
    if (/[. ]$/.test(seg)) throw new UnsafeArchivePathError(entry, 'segment ends with a dot or space');
    if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i.test(seg)) throw new UnsafeArchivePathError(entry, 'reserved device name');
    parts.push(seg);
  }
  if (parts.length === 0) return null; // the root directory entry itself
  if (stripPrefix) {
    const pre = stripPrefix.replace(/\\/g, '/').split('/').filter(Boolean);
    for (let i = 0; i < pre.length; i++) if (parts[i] !== pre[i]) return null;
    parts.splice(0, pre.length);
    if (parts.length === 0) return null;
  }
  return parts.join('/');
}

/** True when `candidate` (already normalised, forward or back slashes) is `root` or lies inside it. */
export function isInsideRoot(root: string, candidate: string, caseInsensitive = false): boolean {
  const norm = (s: string): string => {
    const t = s.replace(/\\/g, '/').replace(/\/+$/, '');
    return caseInsensitive ? t.toLowerCase() : t;
  };
  const r = norm(root);
  const c = norm(candidate);
  return c === r || c.startsWith(r + '/');
}

// ---------------------------------------------------------------------------------------------
// Tool invocation per flavor
// ---------------------------------------------------------------------------------------------

/** Tool names a build asks for; `ToolchainDef.tools` maps them to paths. */
export type LogicalTool ='cc' | 'ld' | 'objcopy' | 'objdump' | 'nm' | 'ar';

/**
 * Translate a logical compiler/linker call written for JieLi's toolchain into what a flavor needs.
 * Mirrors charlesvestal/fm1-base tools/build.py `open_tool` (lines 594-620) for the open toolchain.
 * Returns the tool's path relative to the toolchain root and the final argument array.
 */
export function toolInvocation(def: ToolchainDef, tool: LogicalTool, args: readonly string[]): { tool: string; args: string[] } {
  const rel = def.tools[tool];
  if (!rel) throw new Error(`${def.id} has no "${tool}" tool`);
  if (def.flavor === 'open-llvm') {
    if (tool === 'cc') return { tool: rel, args: args.filter((a) => a !== '-mfprev1' && a !== '-integrated-as') };
    if (tool === 'ld') {
      const out: string[] = [];
      for (let i = 0; i < args.length; i++) {
        if (args[i] === '--plugin') { i++; continue; } // LTO is ld.lld's own
        out.push(args[i]);
      }
      return { tool: rel, args: out };
    }
    if (tool === 'objdump') return { tool: rel, args: args.map((a) => (a.startsWith('-mcpu=') ? '--' + a.slice(1) : a)) };
  }
  return { tool: rel, args: [...args] };
}

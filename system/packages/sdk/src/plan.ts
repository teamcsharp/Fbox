/**
 * Build plans (pure data). A plan is the complete, explicit command list for one firmware build:
 * every compiler invocation, the link line, how the app image is cut from the ELF and how it is packaged.
 * `./node` executes plans (with an incremental cache); nothing here touches the filesystem.
 *
 * The same plan shape serves the upstream reference firmwares (built to prove the toolchain) and
 * FM1box-generated projects, so a pipeline proven on one is the pipeline used for the other.
 *
 * All paths in a plan are relative to `root` with forward slashes, exactly as the upstream scripts pass them
 * (they run every tool with the source tree as working directory).
 */
import { FM1 } from './fwpack';

/** One compiler invocation of a plan: source, object and the exact flags. */
export interface CompileUnit {
  /** Source file. */
  src: string;
  /** Object file to produce. */
  obj: string;
  /** Everything before `-c <src> -o <obj>`; the engine appends `-MD -MF <obj>.d` for dependency tracking. */
  flags: string[];
  /** Why this unit exists / what it is, for the deployment explorer. */
  role?: string;
}

/** The link step of an image: full linker arguments, cache inputs and the ELF / map it produces. */
export interface LinkPlan {
  /** Complete linker arguments (objects, libraries, script, output, map). */
  args: string[];
  /** Files the link reads (objects, archives, linker script): their content keys the link cache. */
  inputs: string[];
  elf: string;
  map: string;
}

/** How the binary image is cut from the linked ELF; `maxBytes` is the size limit the image must fit. */
export type ImageKind =
  /** .text, then .ram_text / .data at their load addresses (community platform). */
  | { kind: 'xip'; out: string; maxBytes: number }
  /** Named sections concatenated (official SDK). */
  | { kind: 'sections'; sections: string[]; out: string; maxBytes: number }
  /** RAM-resident update loader: .text, LZ4-packed into ota.bin. */
  | { kind: 'loader'; out: string; ota: string; loadAddress: number; maxBytes: number };

/** Everything needed to produce one image (the app or the update loader): compile units, link and image cut. */
export interface ImagePlan {
  name: 'app' | 'loader';
  units: CompileUnit[];
  link: LinkPlan;
  image: ImageKind;
  /** Expected ELF entry point. */
  entry: number;
}

/** How the images are packaged into a `.fwsc`: flash layout, identity marker, output path, loader and resources. */
export interface PackagePlan {
  layout: 'community-fm1' | 'official';
  identity: string;
  out: string;
  /** Update loader: built by this plan (`loader` image) or a prebuilt file. */
  ota: { from: 'loader-image' } | { from: 'file'; path: string; sha256?: string };
  /** Packaging resources, absolute paths (they live outside the source tree). */
  resources: Record<string, string>;
}

/**
 * A complete firmware build: generated files, every image, packaging, and provenance (`meta`: licence,
 * upstream source, file:line evidence and declared deviations from the upstream build).
 */
export interface BuildPlan {
  id: string;
  title: string;
  /** Absolute working directory for every command. */
  root: string;
  /** Output directory relative to root. */
  outDir: string;
  toolchainId: string;
  /** Files written before compiling (generated sources, linker scripts). */
  generated: Array<{ path: string; content: string }>;
  images: ImagePlan[];
  package: PackagePlan;
  meta: {
    platform: 'community-felucca-bsp' | 'community-felucca' | 'official-fm1-open';
    /** SPDX expression that applies to the built firmware as a whole. */
    licence: string;
    licenceNote: string;
    source: Array<{ repo: string; commit: string; path: string }>;
    /** file:line citations for the flags, the link line and the packing steps replicated here. */
    evidence: string[];
    /** Anything this plan does differently from the upstream build, stated explicitly. */
    deviations: string[];
  };
}

const CC = ['-target', 'pi32v2'];
/** CFLAGS of the Felucca family (dinghy tools/build.py:46; felucca-bsp examples/hwtest/build.sh:19; fm1-base tools/build.py:445). */
export const COMMUNITY_CFLAGS = ['-Os', '-ffunction-sections', '-fno-builtin', '-Wall', '-Wno-unused-function'];

// ---------------------------------------------------------------------------------------------
// zvenson/dinghy (GPL-3.0-only) — tools/build.py
// ---------------------------------------------------------------------------------------------

/** Inputs of `dinghyPlan`: the Dinghy checkout, its commit, optional release version and AC79 resource paths. */
export interface DinghyOptions {
  root: string;
  commit: string;
  /** `--release X.Y[.Z]`: identity FM-1_99Y and APP_VER (tools/build.py:323-329). Omit for a dev build (FM-1_990, "0.0"). */
  release?: string;
  /** Absolute paths of the three AC79 SDK files. */
  resources: { uboot: string; cfgTool: string; eqCfg: string };
}

/**
 * Build plan for zvenson/dinghy, replicating tools/build.py: update loader + XIP app, packaged in the
 * community FM-1 layout. Throws `Error` when `release` is not X.Y, X.Y.Z or X.Y-suffix (one digit each).
 */
export function dinghyPlan(o: DinghyOptions): BuildPlan {
  let product = 'FM-1_990';
  let version = '0.0';
  let name = 'dinghy.fwsc';
  if (o.release) {
    const m = /^(\d)\.(\d)(\.\d)?(-[A-Za-z0-9]+)?$/.exec(o.release);
    if (!m) throw new Error(`release "${o.release}": use X.Y, X.Y.Z or X.Y-suffix, one digit each`);
    product = 'FM-1_99' + m[2];
    version = `${m[1]}.${m[2]}${m[3] ?? ''}`;
    name = `dinghy-${o.release}.fwsc`;
  }
  const out = 'build';
  const inc = ['-Ifirmware/hal', '-Ifirmware/src'];
  const appFlags = [...CC, ...COMMUNITY_CFLAGS, ...inc, '-Ifirmware/gen', `-DFELUCCA_ID="${product}"`, `-DAPP_VER="${version}"`];
  const ldrFlags = [...CC, ...COMMUNITY_CFLAGS, ...inc, '-DLDR_NAME="DINGHY"', '-DLDR_COLOUR=0xb47fu'];
  const appObjs = [`${out}/crt0.o`, `${out}/fm1_vec.o`, `${out}/fm1_isr.o`, `${out}/dinghy.o`];
  const ldrObjs = [`${out}/loader/crt0_ldr.o`, `${out}/loader/loader.o`];
  return {
    id: `dinghy@${o.commit.slice(0, 12)}`,
    title: `Dinghy ${o.release ?? 'dev'} (zvenson/dinghy)`,
    root: o.root, outDir: out, toolchainId: 'jieli-pi32v2-2.5.3', generated: [],
    images: [
      {
        name: 'loader', entry: FM1.LOADER_LOAD,
        units: [
          { src: 'firmware/loader/crt0_ldr.S', obj: ldrObjs[0], flags: [...CC], role: 'loader entry' },
          { src: 'firmware/loader/loader.c', obj: ldrObjs[1], flags: ldrFlags, role: 'update loader (unity build)' },
        ],
        link: {
          args: ['--gc-sections', '-e', '_start', '-T', 'firmware/loader/loader.ld', ...ldrObjs, '-o', `${out}/loader/loader.elf`, `-Map=${out}/loader/loader.map`],
          inputs: ['firmware/loader/loader.ld', ...ldrObjs], elf: `${out}/loader/loader.elf`, map: `${out}/loader/loader.map`,
        },
        image: { kind: 'loader', out: `${out}/loader/loader.bin`, ota: `${out}/loader/ota.bin`, loadAddress: FM1.LOADER_LOAD, maxBytes: 0x14000 },
      },
      {
        name: 'app', entry: FM1.APP_XIP,
        units: [
          { src: 'firmware/crt0.S', obj: appObjs[0], flags: [...CC], role: 'app entry' },
          { src: 'firmware/hal/fm1_vec.S', obj: appObjs[1], flags: [...CC], role: 'vector table' },
          { src: 'firmware/hal/fm1_isr.S', obj: appObjs[2], flags: [...CC], role: 'interrupt stubs' },
          { src: 'firmware/src/dinghy.c', obj: appObjs[3], flags: appFlags, role: 'application (unity build)' },
        ],
        link: {
          args: ['--gc-sections', '-e', '_start', '-T', 'firmware/app.ld', ...appObjs, '-o', `${out}/dinghy.elf`, `-Map=${out}/dinghy.map`],
          inputs: ['firmware/app.ld', ...appObjs], elf: `${out}/dinghy.elf`, map: `${out}/dinghy.map`,
        },
        image: { kind: 'xip', out: `${out}/dinghy.bin`, maxBytes: 0x8dfbc },
      },
    ],
    package: { layout: 'community-fm1', identity: product, out: `${out}/${name}`, ota: { from: 'loader-image' }, resources: o.resources },
    meta: {
      platform: 'community-felucca',
      licence: 'GPL-3.0-only',
      licenceNote: 'Dinghy and its Felucca/SLOOP platform are GPL-3.0-only (LICENSING.md). The package also carries three Apache-2.0 files of the JieLi AC79 SDK.',
      source: [{ repo: 'zvenson/dinghy', commit: o.commit, path: 'vendor/upstream/zvenson__dinghy' }],
      evidence: [
        'compile flags: zvenson/dinghy tools/build.py:46 (CFLAGS), :169-170 (app), :139-140 (loader), :84-85 (cc = clang -target pi32v2)',
        'compile units: tools/build.py:176-179 (app), :141-142 (loader)',
        'link: tools/build.py:189-190 (app, firmware/app.ld), :144-145 (loader, firmware/loader/loader.ld)',
        'image: tools/build.py:193-216 (.text, .ram_text at _rt_load, .data at _data_load, 0xFF padding to a word)',
        'loader wrap: tools/build.py:116-133 (heads + LZ4 blocks), tools/lz4blk.py',
        'package: tools/fm1pkg_make.py:132-217 (flash image, UFW, identity markers); identity and version: tools/build.py:321-329',
      ],
      deviations: [
        'Windows toolchain 2.5.3 (bin/clang.exe, bin/pi32v2-ld.exe) instead of JieLi\'s Linux toolchain; same clang 4.0.1 fork.',
        '-MD -MF <obj>.d added to every compile (dependency tracking; does not change code generation).',
        '-Map=<file> added to both links (does not change the ELF).',
        'Section bytes are read from the ELF by FM1box instead of objcopy -O binary; the bytes are the same by construction.',
        'The packer is the MPL-2.0 port (felucca-bsp tools/fm1pkg.py), which writes the FM-1 layout identically to Dinghy\'s GPL copy.',
        'Upstream\'s source lint (register access outside hal/) and its disassembly checks (ROM references, calls in .ram_text) are not run.',
      ],
    },
  };
}

// ---------------------------------------------------------------------------------------------
// hugelton/felucca-bsp examples/hwtest (MPL-2.0) — examples/hwtest/build.sh; loader per fm1-base tools/build.py:928-945
// ---------------------------------------------------------------------------------------------

/** Inputs of `hwtestPlan`: the felucca-bsp checkout, its commit and AC79 resource paths. */
export interface BspOptions {
  root: string;
  commit: string;
  resources: { uboot: string; cfgTool: string; eqCfg: string };
  /**
   * Link the app with `--gc-sections -e _start` (as fm1-base links, tools/build.py:1551). examples/hwtest/build.sh
   * links without it, which fails at felucca-bsp 1469240: chip/fm1_isr.S:21-22 calls the weak, undefined
   * `fm1_spi1_irq` from `isr_spi1`, a section that only garbage collection removes.
   */
  gcSections?: boolean;
}

/** The update loader of felucca-bsp, built the way fm1-base builds it (tools/build.py:928-945). Paths relative to the bsp root. */
export function bspLoaderImage(bsp: string, out: string, extraFlags: string[] = []): ImagePlan {
  const p = (s: string): string => (bsp ? `${bsp}/${s}` : s);
  const objs = [`${out}/loader/crt0_ldr.o`, `${out}/loader/loader.o`];
  return {
    name: 'loader', entry: FM1.LOADER_LOAD,
    units: [
      { src: p('loader/crt0_ldr.S'), obj: objs[0], flags: [...CC], role: 'loader entry' },
      { src: p('loader/loader.c'), obj: objs[1], flags: [...CC, ...COMMUNITY_CFLAGS, `-I${p('chip')}`, `-I${p('boards/fm1')}`, '-DLDR_SLOT_SWITCH=1', ...extraFlags], role: 'update loader (unity build: usb.c, ota.c, libc.c)' },
    ],
    link: {
      args: ['--gc-sections', '-e', '_start', '-T', p('loader/loader.ld'), ...objs, '-o', `${out}/loader/loader.elf`, `-Map=${out}/loader/loader.map`],
      inputs: [p('loader/loader.ld'), ...objs], elf: `${out}/loader/loader.elf`, map: `${out}/loader/loader.map`,
    },
    image: { kind: 'loader', out: `${out}/loader/loader.bin`, ota: `${out}/loader/ota.bin`, loadAddress: FM1.LOADER_LOAD, maxBytes: 0x14000 },
  };
}

/**
 * Build plan for the felucca-bsp hardware test (examples/hwtest/build.sh), with the loader built per fm1-base,
 * packaged in the community FM-1 layout as identity FM-1_1200.
 */
export function hwtestPlan(o: BspOptions): BuildPlan {
  const out = 'build-fm1box';
  const objs = [`${out}/crt0.o`, `${out}/vec.o`, `${out}/isr.o`, `${out}/hwtest.o`];
  return {
    id: `felucca-bsp-hwtest@${o.commit.slice(0, 12)}`,
    title: 'felucca-bsp hardware test (safe image)',
    root: o.root, outDir: out, toolchainId: 'jieli-pi32v2-2.5.3', generated: [],
    images: [
      bspLoaderImage('', out),
      {
        name: 'app', entry: FM1.APP_XIP,
        units: [
          { src: 'chip/crt0.S', obj: objs[0], flags: [...CC], role: 'app entry' },
          { src: 'chip/fm1_vec.S', obj: objs[1], flags: [...CC], role: 'vector table' },
          { src: 'chip/fm1_isr.S', obj: objs[2], flags: [...CC], role: 'interrupt stubs' },
          { src: 'examples/hwtest/hwtest.c', obj: objs[3], flags: [...CC, ...COMMUNITY_CFLAGS, '-DHWTEST_EXPERIMENTAL=0', '-Ichip', '-Iboards/fm1'], role: 'application (unity build)' },
        ],
        link: {
          args: [...(o.gcSections ? ['--gc-sections', '-e', '_start'] : []), '-T', 'examples/hwtest/app.ld', ...objs, '-o', `${out}/hwtest.elf`, `-Map=${out}/hwtest.map`],
          inputs: ['examples/hwtest/app.ld', ...objs], elf: `${out}/hwtest.elf`, map: `${out}/hwtest.map`,
        },
        image: { kind: 'xip', out: `${out}/hwtest.bin`, maxBytes: 0x8dfbc },
      },
    ],
    package: { layout: 'community-fm1', identity: 'FM-1_1200', out: `${out}/hwtest.fwsc`, ota: { from: 'loader-image' }, resources: o.resources },
    meta: {
      platform: 'community-felucca-bsp',
      licence: 'MPL-2.0',
      licenceNote: 'Every linked source file is MPL-2.0 (felucca-bsp LICENSING.md). The package also carries three Apache-2.0 files of the JieLi AC79 SDK.',
      source: [{ repo: 'hugelton/felucca-bsp', commit: o.commit, path: 'vendor/upstream/hugelton__felucca-bsp' }],
      evidence: [
        'app: hugelton/felucca-bsp examples/hwtest/build.sh:14-21 (units and flags), :22 (link, no --gc-sections), :23-41 (image)',
        'loader: charlesvestal/fm1-base tools/build.py:928-945 (units, flags -DLDR_SLOT_SWITCH=1, link), :908-925 (wrap)',
        'package: felucca-bsp tools/fm1pkg.py; identity FM-1_1200 from examples/hwtest/hwtest.c:27 and README.md',
      ],
      deviations: [
        'Windows toolchain 2.5.3 instead of JieLi\'s Linux toolchain.',
        '-MD -MF <obj>.d added to every compile; -Map=<file> added to both links.',
        'felucca-bsp has no script that builds its loader; the loader is built with fm1-base\'s recipe (the only published one).',
        ...(o.gcSections ? ['The app is linked with --gc-sections -e _start (the fm1-base link line); the example script omits it and does not link at this commit.'] : []),
      ],
    },
  };
}

// ---------------------------------------------------------------------------------------------
// m-vave/fm1_open (GPL-3.0-only WITH linking exception + closed engine) — sdk/Build.ps1
// ---------------------------------------------------------------------------------------------

/** Inputs of `officialPlan`, gathered from an m-vave/fm1_open checkout. */
export interface OfficialOptions {
  /** Absolute path of the source copy, with the platform's separators (Build.ps1 passes absolute paths to clang). */
  root: string;
  sep: '\\' | '/';
  commit: string;
  /** `app/**` sources (.c/.S) outside app/synth, relative to root with forward slashes, in Build.ps1's order (sorted by full path). */
  sources: string[];
  /** Text of sdk/config/linker.ld.in. */
  linkerTemplate: string;
  /** FM1_UPDATE_PRODUCT from app/version.h. */
  product: string;
  /** 64 hex characters (Build.ps1:392-397). */
  buildIdentity: string;
  /** Absolute path of the toolchain's bin/LLVMgold.dll. */
  ltoPlugin: string;
}

/** Flags of Build.ps1:358-362. */
export const OFFICIAL_FLAGS = ['-target', 'pi32v2', '-integrated-as', '-mcpu=r3', '-mfprev1', '-Wuninitialized',
  '-Wno-invalid-noreturn', '-fno-common', '-flto', '-fallow-pointer-null', '-fprefer-gnu-section',
  '-femulated-tls', '-Wno-shift-negative-value', '-Wframe-larger-than=2560', '-fms-extensions',
  '-fno-unwind-tables', '-ffunction-sections', '-fdata-sections', '-fmessage-length=0',
  '-cl-single-precision-constant', '-mllvm', '-pi32v2-large-program=true', '-D__GCC_PI32V2__', '-O2'];

/**
 * Build plan for the official FM1 Open firmware, replicating m-vave/fm1_open sdk/Build.ps1: per-file flags,
 * generated build identity and linker script, LTO link, section-concatenated image and the official layout
 * with the SDK's prebuilt ota.bin.
 */
export function officialPlan(o: OfficialOptions): BuildPlan {
  const abs = (rel: string): string => o.root + o.sep + rel.split('/').join(o.sep);
  const flags = [...OFFICIAL_FLAGS, ...['sdk/include', 'sdk/include/libc', 'app/synth', 'sdk/config', 'app', 'app/board'].map((d) => '-I' + abs(d))];
  const out = 'build/dx7';
  const OZ = ['app/project.c', 'app/transfer.c', 'app/samples.c', 'app/screen.c', 'app/presets.c', 'app/midi_router.c', 'app/fm_factory.c', 'app/fm_library.c'];
  const units: CompileUnit[] = o.sources.map((source, i) => {
    const f = [...flags];
    if (['app/screen.c', 'app/transfer.c', 'app/midi_router.c'].includes(source)) f.push('-fno-lto'); // Build.ps1:376-378
    if (source === 'app/board/panel.c') f.push('-fno-lto', '-fno-pic'); // :379
    f.push('-fwrapv', '-fno-fast-math', '-ffp-contract=off'); // :380
    if (OZ.includes(source)) f.push('-Oz'); // :382
    if (source === 'app/screen.c') f.push('-fno-inline-functions'); // :383
    return { src: abs(source), obj: `obj/${i}_${source.replace(/[^a-zA-Z0-9._-]/g, '_')}.obj`, flags: f, role: 'application' };
  });
  units.push({ src: 'generated/build_identity.c', obj: 'obj/build_identity.obj', flags: [...flags], role: 'build identity (generated)' });
  const idBytes = (o.buildIdentity.match(/../g) ?? []).map((h) => '0x' + h).join(',');
  const identitySource = '#include "layout.h"\n'
    + 'const struct fm1_firmware_layout fm1_layout = {536576U,7U};\n'
    + `const unsigned char fm1_build_id[32] = {${idBytes}};\n`
    + `const unsigned char fm1_update_identity[27] = "${o.product}";\n`;
  const linker = o.linkerTemplate.replace('@SBC_DECODER@', 'sbc_decoder\n').replace('@ACL_TX_EXTRA@', ' + 1024').replace('@ACL_RX_EXTRA@', ' + 4096');
  const objs = units.map((u) => u.obj);
  const libs = ['../../sdk/lib/libfm1_engine.a', '../../sdk/lib/libc.a', '../../sdk/lib/libcompiler_rt.a'];
  const link = ['--plugin', o.ltoPlugin, '-o', 'sdk.elf', ...objs,
    '-flto', '--plugin-opt=-pi32v2-always-use-itblock=false', '--plugin-opt=-enable-ipra=true',
    '--plugin-opt=-pi32v2-merge-max-offset=4096', '--plugin-opt=-pi32v2-enable-simd=true', '--plugin-opt=mcpu=r3',
    '--plugin-opt=-global-merge-on-const', '--plugin-opt=-inline-threshold=5', '--plugin-opt=-inline-max-allocated-size=32',
    '--plugin-opt=-inline-normal-into-special-section=true', '--plugin-opt=-dont-used-symbol-list=malloc,free,sprintf,printf,puts,putchar',
    '--plugin-opt=-pi32v2-enable-rep-memop', '--plugin-opt=-emulated-tls', '--sort-common',
    '--plugin-opt=-pi32v2-large-program=true', '--plugin-opt=-pi32v2-csync-before-rti=true', '--start-group',
    '--whole-archive', libs[0], '--no-whole-archive', libs[1], libs[2],
    '--end-group', '--gc-sections', '-Tgenerated/linker', '-M=sdk.map', '--undefined=connectivity_wl82_bluetooth_start',
    '--undefined=audio_app_bluetooth_open', '--undefined=bt_get_local_name', '--undefined=bt_get_mac_addr'];
  return {
    id: `fm1-open@${o.commit.slice(0, 12)}`,
    title: 'FM1 Open V14 (m-vave/fm1_open)',
    // Build.ps1 runs every tool from build/dx7 (Push-Location $build, line 366).
    root: abs(out), outDir: '.', toolchainId: 'jieli-pi32v2-2.5.3',
    generated: [{ path: 'generated/build_identity.c', content: identitySource }, { path: 'generated/linker', content: linker }],
    images: [{
      name: 'app', entry: FM1.APP_XIP, units,
      link: { args: link, inputs: ['generated/linker', ...objs, ...libs], elf: 'sdk.elf', map: 'sdk.map' },
      image: { kind: 'sections', sections: ['.text', '.data', '.ram0_data', '.cache_ram_data'], out: 'generated/app.bin', maxBytes: 453921 },
    }],
    package: {
      layout: 'official', identity: o.product, out: 'generated/FM1_OFFICIAL_OPEN.fwsc',
      ota: { from: 'file', path: abs('sdk/tools/pack/ota.bin'), sha256: 'ef1f2db89b011fa53e71df363f0122de0ea896618c53fb53e8da676322004541' },
      resources: { uboot: abs('sdk/tools/pack/uboot.boot'), bootConfig: abs('sdk/tools/pack/boot-config.bin'), cfgTool: abs('sdk/tools/pack/cfg_tool.bin') },
    },
    meta: {
      platform: 'official-fm1-open',
      licence: 'GPL-3.0-only WITH GPL-3.0-linking-exception (app) + M-VAVE binary SDK terms (libfm1_engine.a)',
      licenceNote: 'The app layer is GPL-3.0-only with M-VAVE\'s linking exception; the closed engine may be linked and redistributed only for FM1 devices, with THIRD_PARTY.md (fm1_open LICENSE.md, THIRD_PARTY.md).',
      source: [{ repo: 'm-vave/fm1_open', commit: o.commit, path: 'vendor/upstream/m-vave__fm1_open' }],
      evidence: [
        'flags: m-vave/fm1_open sdk/Build.ps1:358-363; per-file options :373-383; compile line :384-386',
        'sources: Build.ps1:347-349 (app/**/*.c,.S outside app/synth, sorted by full path); object names :372',
        'build identity unit: Build.ps1:392-407; linker script substitutions :409-413',
        'link line: Build.ps1:414-424, run at :428',
        'image: Build.ps1:239-243 (.text .data .ram0_data .cache_ram_data concatenated)',
        'package: sdk/Package.cs (BuildFlash :73-109, Wrap :110-137, Create :138-154)',
      ],
      deviations: [
        '-MD instead of -MMD so system headers are tracked too (dependency file only).',
        'Section bytes are read from the ELF by FM1box instead of llvm-objcopy -O binary.',
        'Package.cs is ported to TypeScript (fwpack.ts buildOfficialFlash + the shared .fwsc codec) instead of being compiled by PowerShell Add-Type.',
        'Test-Firmware (Build.ps1:30-224, symbol and SRAM placement checks) is not ported; entry point and section set are checked.',
        'Built from a copy under system/.cache/build, so absolute paths passed to clang differ from a build in the original checkout.',
      ],
    },
  };
}

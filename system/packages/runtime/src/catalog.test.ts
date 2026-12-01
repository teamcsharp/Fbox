import { describe, expect, it } from 'vitest';
import {
  CATALOG_MODELS, CATALOG_RECOMMENDED, OLLAMA_RELEASE, archiveKindOf, findModel, parseSha256Sums, parseZigIndex, planProvisioning, recommendModels,
  selectOllamaAssets, zigTargetFor,
} from './catalog';
import {
  GENERIC_RULES, classifyCCompilers, classifyGeneric, classifyGhidra, classifyJieli, classifyOllama, compareVersions, extractVersion, javaMajor,
  javaRequiredForGhidra, versionAtLeast,
  type DependencyReport, type OllamaObservation,
} from './deps';
import { fact, unknownFact, type GpuInfo, type SystemInfo } from './system';

const GIB = 1024 ** 3;

function system(opts: { gpu?: { name: string; bytes: number; kind: 'dedicated' | 'unified' | 'shared'; vendor?: 'nvidia' | 'amd' | 'intel' | 'apple' } | null; ramGiB: number | null; accel?: string[]; platform?: string; arch?: string; toolsFree?: number; modelsFree?: number }): SystemInfo {
  const gpus: GpuInfo[] = opts.gpu ? [{ name: fact(opts.gpu.name, 't'), vendor: fact(opts.gpu.vendor ?? 'nvidia', 't'), memoryBytes: fact(opts.gpu.bytes, 't'), memoryKind: fact(opts.gpu.kind, 't'), driverVersion: unknownFact('t') }] : [];
  const accel = opts.accel ?? (opts.gpu ? ['cuda'] : []);
  const disk = (role: string, free: number | undefined) => ({ role, path: `/${role}`, measuredAt: fact(`/${role}`, 't'), volume: unknownFact<string>('t'), freeBytes: free === undefined ? unknownFact<number>('t') : fact(free, 't'), totalBytes: unknownFact<number>('t') });
  return {
    detectedAt: 't', durationMs: 0,
    os: { platform: fact(opts.platform ?? 'win32', 't'), name: fact('OS', 't'), version: fact('1', 't'), build: unknownFact('t'), arch: fact(opts.arch ?? 'x64', 't') },
    cpu: { model: fact('cpu', 't'), physicalCores: fact(8, 't'), logicalCores: fact(16, 't') },
    memory: { totalBytes: opts.ramGiB === null ? unknownFact('t') : fact(opts.ramGiB * GIB, 't') },
    gpus: fact(gpus, 't'),
    acceleration: (['cuda', 'rocm', 'vulkan', 'metal', 'cpu'] as const).map((id) => ({ id, available: id === 'cpu' || accel.includes(id), evidence: 't' })),
    disks: [disk('appData', opts.toolsFree), disk('models', opts.modelsFree)],
    audio: fact([], 't'), midi: fact([], 't'), usb: fact([], 't'), warnings: [],
  };
}

describe('bundled catalog data', () => {
  it('carries the verified discovery values', () => {
    expect(CATALOG_RECOMMENDED).toMatchObject({ default4b: 'qwen3.5:4b-q4_K_M', option7b: 'qwen3:8b', embedding: 'nomic-embed-text:v1.5' });
    expect(findModel('qwen3.5:4b-q4_K_M')).toMatchObject({ downloadBytes: 3324173934, requiresOllama: '0.30.0', quant: 'Q4_K_M', license: 'Apache-2.0' });
    expect(findModel('qwen3:8b')).toMatchObject({ downloadBytes: 5225388164, requiresOllama: null, contextLength: 40960 });
    expect(CATALOG_MODELS.some((m) => /qwen3\.7/.test(m.tag))).toBe(false); // Qwen 3.7 has no open weights: never offered
    expect(OLLAMA_RELEASE).toMatchObject({ version: '0.40.19', tag: 'v0.40.19', checksumUrl: 'https://github.com/ollama/ollama/releases/download/v0.40.19/sha256sum.txt' });
    expect(OLLAMA_RELEASE.assets.every((a) => /^[0-9a-f]{64}$/.test(a.sha256) && a.url.startsWith('https://github.com/ollama/ollama/releases/download/v0.40.19/'))).toBe(true);
  });

  it('selects the standalone archive per platform (never the installer)', () => {
    expect(selectOllamaAssets('win32', 'x64').main).toMatchObject({ name: 'ollama-windows-amd64.zip', sizeBytes: 1718318809, sha256: '0114b9f103d783b96f14390cf7f11d0fa360040b3ee9941f370fdee503cca308' });
    expect(selectOllamaAssets('linux', 'arm64').main).toMatchObject({ name: 'ollama-linux-arm64.tar.zst', sha256: '29e1dd8826628d73c49655b497c70cb3f3c40f7d0d43ca8f8a150a4e6e4dbc72' });
    expect(selectOllamaAssets('linux', 'x64').main!.name).toBe('ollama-linux-amd64.tar.zst');
    expect(selectOllamaAssets('win32', 'arm64').main!.name).toBe('ollama-windows-arm64.zip');
    expect(selectOllamaAssets('linux', 'x64', ['amd']).addons.map((a) => a.name)).toEqual(['ollama-linux-amd64-rocm.tar.zst']);
    expect(selectOllamaAssets('win32', 'x64', ['nvidia']).addons).toEqual([]);
    const mac = selectOllamaAssets('darwin', 'arm64');
    expect(mac.main).toBeNull();
    expect(mac.reason).toContain('No verified standalone Ollama asset');
    expect(archiveKindOf('ollama-linux-arm64.tar.zst')).toBe('tar.zst');
    expect(archiveKindOf('OllamaSetup.exe')).toBeNull();
  });

  it('parses sha256sum.txt', () => {
    const text = '0114b9f103d783b96f14390cf7f11d0fa360040b3ee9941f370fdee503cca308  ./ollama-windows-amd64.zip\n8B5714E2516809BD8B95D136D42846DF2D98B87DF514CD5508EB69B5E5F43143  ./OllamaSetup.exe\nnot a line\n';
    expect(parseSha256Sums(text)).toEqual({
      'ollama-windows-amd64.zip': '0114b9f103d783b96f14390cf7f11d0fa360040b3ee9941f370fdee503cca308',
      'OllamaSetup.exe': '8b5714e2516809bd8b95d136d42846df2d98b87df514cd5508eb69b5e5f43143',
    });
  });
});

describe('zig index', () => {
  const sha = 'a'.repeat(64);
  const index = {
    master: { version: '0.16.0-dev.1', 'x86_64-windows': { tarball: 'https://ziglang.org/builds/zig-x86_64-windows-0.16.0-dev.1.zip', shasum: sha, size: '1' } },
    '0.14.0': { 'x86_64-windows': { tarball: 'https://ziglang.org/download/0.14.0/zig-windows-x86_64-0.14.0.zip', shasum: sha, size: '82776510' } },
    '0.15.2': {
      'x86_64-windows': { tarball: 'https://ziglang.org/download/0.15.2/zig-x86_64-windows-0.15.2.zip', shasum: sha, size: '90000000' },
      'aarch64-linux': { tarball: 'https://ziglang.org/download/0.15.2/zig-aarch64-linux-0.15.2.tar.xz', shasum: 'B'.repeat(64), size: '50000000' },
    },
    '0.9.1': { 'x86_64-windows': { tarball: 'https://ziglang.org/download/0.9.1/zig-windows-x86_64-0.9.1.zip', shasum: sha, size: '1' } },
  };
  it('picks the highest stable release for the platform, never master', () => {
    expect(parseZigIndex(index, 'win32', 'x64')).toEqual({ version: '0.15.2', url: 'https://ziglang.org/download/0.15.2/zig-x86_64-windows-0.15.2.zip', sha256: sha, sizeBytes: 90000000, target: 'x86_64-windows' });
    expect(parseZigIndex(index, 'linux', 'arm64')).toMatchObject({ version: '0.15.2', sha256: 'b'.repeat(64), target: 'aarch64-linux' });
    expect(parseZigIndex(index, 'win32', 'x64', '0.14.0')).toMatchObject({ version: '0.14.0', sizeBytes: 82776510 });
    expect(zigTargetFor('darwin', 'arm64')).toBe('aarch64-macos');
  });
  it('fails loudly on anything it cannot verify', () => {
    expect(parseZigIndex(index, 'linux', 'riscv64')).toEqual({ error: 'zig publishes no build for linux/riscv64' });
    expect(parseZigIndex(index, 'darwin', 'arm64')).toEqual({ error: 'zig 0.15.2 has no aarch64-macos build' });
    expect(parseZigIndex({ '1.0.0': { 'x86_64-windows': { tarball: 'https://evil.example/zig.zip', shasum: sha } } }, 'win32', 'x64')).toMatchObject({ error: expect.stringContaining('not on ziglang.org') });
    expect(parseZigIndex({ '1.0.0': { 'x86_64-windows': { tarball: 'https://ziglang.org/z.zip', shasum: 'short' } } }, 'win32', 'x64')).toMatchObject({ error: expect.stringContaining('sha256') });
    expect(parseZigIndex({ master: {} }, 'win32', 'x64')).toMatchObject({ error: expect.stringContaining('no stable versions') });
    expect(parseZigIndex(null, 'win32', 'x64')).toMatchObject({ error: expect.any(String) });
  });
});

describe('model selection', () => {
  it('RTX 3070 8 GiB: ~4B default fits, 8B offered, 9B step-up is tight', () => {
    const r = recommendModels(system({ gpu: { name: 'NVIDIA GeForce RTX 3070', bytes: 8 * GIB, kind: 'dedicated' }, ramGiB: 64 }));
    expect(r.mode).toBe('gpu');
    expect(r.default).toMatchObject({ tag: 'qwen3.5:4b-q4_K_M', fit: 'fits', runsOn: 'gpu', downloadBytes: 3324173934, memoryEstimateBytes: 4797915758 });
    expect(r.optional7b).toMatchObject({ tag: 'qwen3:8b', fit: 'fits' });
    expect(r.stepUp).toMatchObject({ tag: 'qwen3.5:9b-q4_K_M', fit: 'tight', runsOn: 'gpu+cpu' });
    expect(r.vision!.tag).toBe(r.default!.tag); // no second download for vision
    expect(r.embedding!.tag).toBe('nomic-embed-text:v1.5');
    expect(r.cpuFallback).toMatchObject({ tag: 'qwen3.5:4b-q4_K_M', fit: 'cpu', runsOn: 'cpu' });
    expect(r.basis).toMatch(/estimates/i);
  });

  it('small GPU: the default is tight and the 8B option does not fit on the card', () => {
    const r = recommendModels(system({ gpu: { name: 'GTX 1650', bytes: 4 * GIB, kind: 'dedicated' }, ramGiB: 16 }));
    // 4.80 GB at 8k exceeds the card; the 4k estimate (4.26 GB) squeezes into 4 GiB (4.29 GB) with no headroom
    expect(r.default).toMatchObject({ tag: 'qwen3.5:4b-q4_K_M', fit: 'tight', runsOn: 'gpu+cpu' });
    expect(r.optional7b).toMatchObject({ fit: 'cpu', runsOn: 'cpu' });
    const twoGb = recommendModels(system({ gpu: { name: 'GT 1030', bytes: 2 * GIB, kind: 'dedicated' }, ramGiB: 16 }));
    expect(twoGb.default).toMatchObject({ fit: 'cpu', runsOn: 'cpu' });
  });

  it('CPU only: falls back to CPU, and to the smallest model when RAM is short', () => {
    const big = recommendModels(system({ gpu: null, ramGiB: 32 }));
    expect(big.mode).toBe('cpu');
    expect(big.default).toMatchObject({ tag: 'qwen3.5:4b-q4_K_M', fit: 'cpu', runsOn: 'cpu' });
    expect(big.notes.join(' ')).toContain('CPU');
    const small = recommendModels(system({ gpu: null, ramGiB: 6 }));
    expect(small.default).toMatchObject({ tag: 'granite4.1:3b', fit: 'cpu' });
    expect(small.optional7b).toBeNull();
    const tiny = recommendModels(system({ gpu: null, ramGiB: 2 }));
    expect(tiny.default).toBeNull();
    expect(tiny.cpuFallback).toBeNull();
    expect(tiny.notes.join(' ')).toContain('private network');
  });

  it('GPU present but no verified backend is planned as CPU; unknown RAM is not called too large', () => {
    const r = recommendModels(system({ gpu: { name: 'RTX 3070', bytes: 8 * GIB, kind: 'dedicated' }, ramGiB: 64, accel: [] }));
    expect(r.mode).toBe('cpu');
    expect(r.default!.runsOn).toBe('cpu');
    const unknownRam = recommendModels(system({ gpu: null, ramGiB: null }));
    expect(unknownRam.default).toMatchObject({ fit: 'cpu' });
    expect(unknownRam.notes.join(' ')).toContain('unknown');
  });

  it('unified memory (DGX Spark, Apple silicon) is budgeted like RAM', () => {
    const spark = recommendModels(system({ gpu: { name: 'NVIDIA GB10', bytes: 128 * GIB, kind: 'unified' }, ramGiB: 128, platform: 'linux', arch: 'arm64' }));
    expect(spark.mode).toBe('unified');
    expect(spark.stepUp).toMatchObject({ fit: 'fits', runsOn: 'gpu' });
    const mac8 = recommendModels(system({ gpu: { name: 'Apple M1', bytes: 8 * GIB, kind: 'unified', vendor: 'apple' }, ramGiB: 8, accel: ['metal'], platform: 'darwin', arch: 'arm64' }));
    expect(mac8.default).toMatchObject({ tag: 'qwen3.5:4b-q4_K_M', fit: 'fits' }); // 4.8 GB <= 60% of 8 GiB
    expect(mac8.optional7b).toBeNull();
  });
});

describe('versions', () => {
  it('extracts and compares', () => {
    expect(extractVersion('git version 2.38.1.windows.1')).toBe('2.38.1');
    expect(extractVersion('ollama version is 0.22.1')).toBe('0.22.1');
    expect(extractVersion('Docker version 27.4.0, build bde2b89')).toBe('27.4.0');
    expect(extractVersion('Python 3.12.5')).toBe('3.12.5');
    expect(extractVersion('0.40.20-rc0')).toBe('0.40.20-rc0');
    expect(extractVersion('no digits here')).toBeNull();
    expect(compareVersions('0.22.1', '0.30.0')).toBe(-1);
    expect(compareVersions('0.40.19', '0.30.9')).toBe(1);
    expect(compareVersions('0.9.1', '0.15.2')).toBe(-1); // numeric, not lexical
    expect(compareVersions('1.2', '1.2.0')).toBe(0);
    expect(compareVersions('0.40.20-rc0', '0.40.20')).toBe(-1);
    expect(versionAtLeast('0.22.1', '0.30.0')).toBe(false);
    expect(versionAtLeast(null, '0.30.0')).toBeNull();
    expect(versionAtLeast(null, null)).toBe(true);
    expect(javaMajor('openjdk version "21.0.3" 2024-04-16')).toBe(21);
    expect(javaMajor('java version "1.8.0_392"')).toBe(8);
    expect(javaMajor('command not found')).toBeNull();
    expect(javaRequiredForGhidra('11.3.1')).toBe(21);
    expect(javaRequiredForGhidra('10.4')).toBe(17);
  });
});

describe('dependency classification', () => {
  const obs = (over: Partial<OllamaObservation> = {}): OllamaObservation => ({
    instances: [{ path: 'C:\\Ollama\\ollama.exe', version: '0.22.1', source: 'PATH' }],
    api: { baseUrl: 'http://127.0.0.1:11434', running: true, version: '0.22.1', models: [{ name: 'llama3:8b', sizeBytes: 1, parameterSize: '8.0B', quantization: 'Q4_0', family: 'llama' }] },
    modelsDir: { path: 'E:\\models', source: 'OLLAMA_MODELS environment variable' }, managed: null, ...over,
  });
  const req = { minVersion: '0.30.0', forModel: 'qwen3.5:4b-q4_K_M', managedVersion: '0.40.19', managedAvailable: true };

  it('Ollama too old for the selected model: outdated, with a side-by-side managed copy offered', () => {
    const r = classifyOllama(obs(), req);
    expect(r).toMatchObject({ state: 'outdated', version: '0.22.1', path: 'C:\\Ollama\\ollama.exe' });
    expect(r.detail).toContain('too old for qwen3.5:4b-q4_K_M');
    expect(r.remediation).toContain('managed copy of Ollama 0.40.19 side by side');
    expect(r.remediation).toContain('not touched');
    expect(r.extra).toMatchObject({ running: true, apiVersion: '0.22.1', modelsDir: 'E:\\models' });
  });

  it('Ollama new enough, or a model without a minimum: found and reused', () => {
    expect(classifyOllama(obs({ api: { ...obs().api, version: '0.40.19' } }), req)).toMatchObject({ state: 'found', version: '0.40.19', remediation: '' });
    expect(classifyOllama(obs(), { ...req, minVersion: null, forModel: 'qwen3:8b' })).toMatchObject({ state: 'found', version: '0.22.1' });
    // installed but not running
    const stopped = classifyOllama(obs({ api: { baseUrl: 'http://127.0.0.1:11434', running: false, version: null, models: null }, instances: [{ path: '/usr/bin/ollama', version: '0.41.0', source: 'PATH' }] }), req);
    expect(stopped).toMatchObject({ state: 'found' });
    expect(stopped.detail).toContain('installed, not running');
  });

  it('missing, and managed copy takes over when present', () => {
    const none = obs({ instances: [], api: { baseUrl: 'http://127.0.0.1:11434', running: false, version: null, models: null } });
    expect(classifyOllama(none, req)).toMatchObject({ state: 'missing', path: null });
    expect(classifyOllama(none, { ...req, managedAvailable: false }).remediation).toContain('ollama.com/download');
    const managed = { path: 'C:\\app\\tools\\ollama\\0.40.19\\ollama.exe', version: '0.40.19', source: 'FM1box managed tools directory' };
    expect(classifyOllama({ ...none, managed }, req)).toMatchObject({ state: 'found', version: '0.40.19', path: managed.path });
    const both = classifyOllama(obs({ managed }), req);
    expect(both).toMatchObject({ state: 'found', version: '0.40.19', path: managed.path });
    expect(both.detail).toContain('managed copy');
  });

  it('an instance FM1box started itself is the one reported, next to an untouched older user instance', () => {
    const managed = { path: 'C:\\app\\tools\\ollama\\0.40.19\\ollama.exe', version: '0.40.19', source: 'FM1box managed tools directory' };
    const managedApi = { baseUrl: 'http://127.0.0.1:52001', running: true, version: '0.40.19', models: [{ name: 'qwen3.5:4b-q4_K_M', sizeBytes: 1, parameterSize: '4.2B', quantization: 'Q4_K_M', family: 'qwen35' }] };
    const r = classifyOllama(obs({ managed, managedApi }), req);
    expect(r).toMatchObject({ state: 'found', version: '0.40.19', path: managed.path, remediation: '' });
    expect(r.detail).toContain('started by FM1box is running at http://127.0.0.1:52001, 1 model(s)');
    expect(r.detail).toContain('Your own Ollama 0.22.1 at http://127.0.0.1:11434 is left untouched');
    expect(r.extra).toMatchObject({ startedByApp: true, baseUrl: 'http://127.0.0.1:52001', models: [{ name: 'qwen3.5:4b-q4_K_M' }], userInstance: { version: '0.22.1' } });
    // a started instance that is itself too old does not mask the problem
    expect(classifyOllama(obs({ managedApi: { ...managedApi, version: '0.25.0' } }), req).state).toBe('outdated');
  });

  it('generic tools: found / outdated / missing', () => {
    expect(classifyGeneric(GENERIC_RULES.python, [{ path: 'a', version: '2.7', source: 'PATH' }, { path: 'b', version: '3.12.5', source: 'PATH' }])).toMatchObject({ state: 'found', version: '3.12.5', path: 'b' });
    const old = classifyGeneric(GENERIC_RULES.python, [{ path: 'a', version: '2.7', source: 'PATH' }]);
    expect(old).toMatchObject({ state: 'outdated', version: '2.7' });
    expect(old.remediation).toContain('3.9');
    expect(classifyGeneric(GENERIC_RULES.git, [])).toMatchObject({ state: 'missing', version: null });
    expect(classifyGeneric(GENERIC_RULES.zig, []).remediation).toContain('ziglang.org');
    expect(classifyGeneric(GENERIC_RULES.blender, [{ path: 'p', version: null, source: 'x' }])).toMatchObject({ state: 'found', version: null });
  });

  it('Ghidra needs a matching Java', () => {
    const install = [{ path: '/opt/ghidra_11.3.1_PUBLIC', version: '11.3.1', source: '/opt' }];
    expect(classifyGhidra([], { major: 21, version: '21', path: 'java' })).toMatchObject({ state: 'missing' });
    expect(classifyGhidra(install, { major: null, version: null, path: null })).toMatchObject({ state: 'incompatible' });
    const oldJava = classifyGhidra(install, { major: 17, version: '17.0.9', path: 'java' });
    expect(oldJava.state).toBe('incompatible');
    expect(oldJava.remediation).toContain('JDK 21');
    expect(classifyGhidra(install, { major: 21, version: '21.0.3', path: 'java' })).toMatchObject({ state: 'found', version: '11.3.1' });
    expect(classifyGhidra([{ path: '/opt/ghidra_10.4', version: '10.4', source: '/opt' }], { major: 17, version: '17', path: 'java' }).state).toBe('found');
  });

  it('JieLi toolchain: user-provided, complete folder required, Windows x64 only', () => {
    expect(classifyJieli([], 'win32', 'x64')).toMatchObject({ state: 'missing', need: 'restricted' });
    expect(classifyJieli([], 'linux', 'arm64').detail).toContain('only runs on Windows x64');
    expect(classifyJieli([{ path: 'C:\\JL\\pi32', source: 'settings', exists: true, missingFiles: [] }], 'win32', 'x64')).toMatchObject({ state: 'found', path: 'C:\\JL\\pi32' });
    const partial = classifyJieli([{ path: 'C:\\JL\\pi32', source: 'settings', exists: true, missingFiles: ['bin/pi32v2-ld.exe'] }], 'win32', 'x64');
    expect(partial.state).toBe('incompatible');
    expect(partial.detail).toContain('bin/pi32v2-ld.exe');
    expect(classifyJieli([{ path: '/mnt/c/JL/pi32', source: 'settings', exists: true, missingFiles: [] }], 'linux', 'arm64')).toMatchObject({ state: 'incompatible' });
    expect(classifyJieli([{ path: 'X:\\nope', source: 'settings', exists: false, missingFiles: ['bin/clang.exe'] }], 'win32', 'x64')).toMatchObject({ state: 'missing' });
    expect(classifyCCompilers([], true)).toMatchObject({ state: 'missing' });
    expect(classifyCCompilers([], true).remediation).toContain('zig cc');
  });
});

describe('provisioning plan', () => {
  const dep = (id: string, state: DependencyReport['state'], version: string | null = null, extra: Partial<DependencyReport> = {}): DependencyReport =>
    ({ id: id as DependencyReport['id'], name: id, need: 'optional', state, version, path: state === 'missing' ? null : `/x/${id}`, instances: [], detail: `${id} ${state}`, remediation: state === 'found' ? '' : `fix ${id}`, ...extra });
  const rtx = () => system({ gpu: { name: 'NVIDIA GeForce RTX 3070', bytes: 8 * GIB, kind: 'dedicated' }, ramGiB: 64, toolsFree: 200 * GIB, modelsFree: 280 * GIB });
  const baseDeps = [dep('zig', 'missing'), dep('ghidra', 'missing'), dep('blender', 'found', '4.0.2'), dep('jieli-toolchain', 'missing')];

  it('this dev box: old Ollama → managed side-by-side copy, default model, embedding, zig; imports explained', () => {
    const plan = planProvisioning({ system: rtx(), dependencies: [dep('ollama', 'outdated', '0.22.1'), ...baseDeps], offline: false, installedModels: ['llama3:8b'], now: 't' });
    const by = Object.fromEntries(plan.steps.map((s) => [s.id, s]));
    expect(by.ollama).toMatchObject({ kind: 'download-extract', title: 'Install managed Ollama 0.40.19 side by side', needsConsent: true, downloadBytes: 1718318809, installSubdir: 'ollama/0.40.19', blocked: null });
    expect(by.ollama!.reason).toContain('left untouched');
    expect(by.ollama!.downloads).toEqual([{ name: 'ollama-windows-amd64.zip', url: 'https://github.com/ollama/ollama/releases/download/v0.40.19/ollama-windows-amd64.zip', sha256: '0114b9f103d783b96f14390cf7f11d0fa360040b3ee9941f370fdee503cca308', checksumUrl: OLLAMA_RELEASE.checksumUrl, sizeBytes: 1718318809, archive: 'zip' }]);
    expect(by['model-default']).toMatchObject({ kind: 'model-pull', model: 'qwen3.5:4b-q4_K_M', downloadBytes: 3324173934, memoryEstimateBytes: 4797915758, selectedByDefault: true, needsConsent: true });
    expect(by['model-default']!.reason).toMatch(/estimate, not measured/);
    expect(by['model-embedding']).toMatchObject({ model: 'nomic-embed-text:v1.5', selectedByDefault: true });
    expect(by['model-7b']).toMatchObject({ model: 'qwen3:8b', selectedByDefault: false });
    expect(by.zig).toMatchObject({ kind: 'download-extract', downloadBytes: null, resolveFrom: 'https://ziglang.org/download/index.json', selectedByDefault: true });
    expect(by['import-jieli-toolchain']).toMatchObject({ kind: 'user-import', needsNetwork: false });
    expect(by['import-jieli-toolchain']!.reason).toContain('redistribution terms are unknown');
    expect(by['import-blender']).toMatchObject({ kind: 'reuse', title: 'Reuse Blender 4.0.2' });
    expect(plan.defaultDownloadBytes).toBe(1718318809 + 3324173934 + 274302450);
    expect(plan.unknownSizes).toEqual(['zig']);
    expect(plan.disk.enoughForDefaults).toBe(true);
  });

  it('reuses what is usable: new Ollama, already-pulled models, a model that runs on the old Ollama', () => {
    const fresh = planProvisioning({ system: rtx(), dependencies: [dep('ollama', 'found', '0.40.19'), dep('zig', 'found', '0.15.2'), ...baseDeps.slice(1)], offline: false, installedModels: ['qwen3.5:4b-q4_K_M', 'nomic-embed-text:v1.5'] });
    expect(fresh.steps.filter((s) => s.selectedByDefault).every((s) => s.kind === 'reuse')).toBe(true);
    expect(fresh.defaultDownloadBytes).toBe(0);
    // qwen3:8b states no minimum Ollama version, so the 0.22.1 install can serve it
    const old = planProvisioning({ system: rtx(), dependencies: [dep('ollama', 'outdated', '0.22.1'), ...baseDeps], offline: false, installedModels: [], selectedModel: 'qwen3:8b' });
    expect(old.steps.find((s) => s.id === 'ollama')).toMatchObject({ kind: 'reuse' });
    expect(old.steps.find((s) => s.id === 'model-default')).toMatchObject({ kind: 'model-pull', model: 'qwen3:8b' });
  });

  it('strict offline blocks every download step and says how to proceed', () => {
    const plan = planProvisioning({ system: rtx(), dependencies: [dep('ollama', 'missing'), ...baseDeps], offline: true, installedModels: [] });
    for (const s of plan.steps.filter((x) => x.needsNetwork)) expect(s.blocked, s.id).toMatch(/Strict offline mode is on/);
    expect(plan.steps.find((s) => s.kind === 'user-import')!.blocked).toBeNull();
    expect(plan.defaultDownloadBytes).toBe(0);
  });

  it('resolves zig from a supplied index, flags low disk space and platforms without a verified Ollama asset', () => {
    const index = { '0.15.2': { 'x86_64-windows': { tarball: 'https://ziglang.org/download/0.15.2/zig-x86_64-windows-0.15.2.zip', shasum: 'c'.repeat(64), size: '90000000' } } };
    const plan = planProvisioning({ system: system({ gpu: null, ramGiB: 16, toolsFree: 1 * GIB, modelsFree: 1 * GIB }), dependencies: [dep('ollama', 'missing'), ...baseDeps], offline: false, installedModels: [], zigIndex: index });
    expect(plan.steps.find((s) => s.id === 'zig')).toMatchObject({ title: 'Install zig 0.15.2', downloadBytes: 90000000, installSubdir: 'zig/0.15.2' });
    expect(plan.disk.enoughForDefaults).toBe(false);
    expect(plan.warnings.join(' ')).toContain('disk space');
    const mac = planProvisioning({ system: system({ gpu: { name: 'Apple M3', bytes: 36 * GIB, kind: 'unified', vendor: 'apple' }, ramGiB: 36, accel: ['metal'], platform: 'darwin', arch: 'arm64' }), dependencies: [dep('ollama', 'missing'), ...baseDeps], offline: false, installedModels: [] });
    const ollama = mac.steps.find((s) => s.id === 'ollama')!;
    expect(ollama.kind).toBe('reuse');
    expect(ollama.blocked).toContain('ollama.com/download');
    expect(mac.warnings.join(' ')).toContain('No verified standalone Ollama asset');
  });
});

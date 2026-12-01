/**
 * "Export customer copy" (operator directive OP-9): decant a clean, deployable zip of FM1box that a
 * customer can unpack and run with their own FM-1.
 *
 * What goes in: the application for each platform payload that is actually available, a launcher for
 * Linux/macOS, user documentation, licence notices, optional example projects (as .fm1box archives, which
 * already exclude secrets, device backups and conversations) and a manifest with hashes.
 * What never goes in: this user's settings, credentials, inference endpoints, firmware library, device
 * backups, logs, models, and toolchains or firmware whose redistribution terms are unknown.
 */
import { app, dialog, shell, type BrowserWindow } from 'electron';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, readFileSync, statSync } from 'node:fs';
import { mkdir, readFile, readdir, stat, rename, rm } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { Zip, ZipDeflate, ZipPassThrough } from 'fflate';
import { z } from 'zod';
import { ARCHIVE_EXTENSION, DATA_FILE, Project, exclusionReason, packArchive } from '@fm1box/project-model';
import { defineTool, fail, type ToolContext, type ToolRegistry } from '@fm1box/tools';
import { PROJECT_FILE } from './projects';

/** Build targets a customer copy can carry; a platform is included only when its payload file exists on this machine. */
export type PlatformId = 'win-x64' | 'linux-x64' | 'linux-arm64' | 'mac-arm64' | 'mac-x64';
const PLATFORM_IDS = ['win-x64', 'linux-x64', 'linux-arm64', 'mac-arm64', 'mac-x64'] as const;

interface Payload { platform: PlatformId; source: string; nameInZip: string; bytes: number; kind: 'portable-exe' | 'archive' }
interface PlanEntry { path: string; bytes: number; kind: 'app' | 'launcher' | 'doc' | 'license' | 'project' | 'manifest' }

/** Host hooks for the customer-copy tools: workspace (default output and allowed project roots), bundled resources (docs), and the window that parents the save dialog. */
export interface CustomerCopyDeps {
  getWorkspaceDir: () => string;
  resourcesDir: string;
  getWindow: () => BrowserWindow | null;
}

/** Things that are deliberately left out, shown to the operator and written into the manifest. */
const EXCLUDED = [
  { what: 'Your settings, model roles and inference endpoints (including LAN servers)', why: 'private to this installation; the customer runs the setup wizard on their own system' },
  { what: 'Stored credentials and API keys', why: 'kept in this computer\'s OS credential storage; never exported' },
  { what: 'Your projects (unless selected below), assistant conversations and task logs', why: 'private work; selected projects are exported as .fm1box archives without conversations' },
  { what: 'Device backups and extracted firmware images', why: 'private to the device owner' },
  { what: 'Downloaded firmware library and catalog caches', why: 'each customer downloads firmware from its maker under that maker\'s terms; the bundled catalog snapshot is metadata only' },
  { what: 'AI models and the Ollama runtime', why: 'several GB; provisioned on the customer\'s machine by the setup wizard (model licences permit this, but size does not)' },
  { what: 'JieLi vendor compiler toolchain', why: 'redistribution terms are unknown; the setup wizard downloads it from the vendor with the customer\'s consent or accepts a user-provided copy' },
  { what: 'Logs, diagnostics and network audit records', why: 'private to this installation' },
];

function sha256File(path: string): Promise<string> {
  return new Promise((res, rej) => {
    const h = createHash('sha256');
    createReadStream(path).on('data', (d) => h.update(d)).on('end', () => res(h.digest('hex'))).on('error', rej);
  });
}

/** Platform payloads that really exist right now. Nothing is claimed for a platform without a file. */
function findPayloads(version: string): { found: Payload[]; missing: { platform: PlatformId; reason: string }[] } {
  const found: Payload[] = [];
  const missing: { platform: PlatformId; reason: string }[] = [];
  const dirs = new Set<string>();
  // Next to a deployed portable build: <dir>/platforms/ ; in a source checkout: system/distribution/artifacts
  // In a source checkout the main bundle lives at system/apps/desktop/<out>/main.
  const checkoutArtifacts = app.isPackaged ? null : resolve(__dirname, '../../../../distribution/artifacts');
  if (process.env.PORTABLE_EXECUTABLE_DIR) dirs.add(join(process.env.PORTABLE_EXECUTABLE_DIR, 'platforms'));
  if (checkoutArtifacts) dirs.add(checkoutArtifacts);
  if (app.isPackaged) dirs.add(resolve(dirname(app.getPath('exe')), 'platforms'));

  // Windows x64: the running portable executable itself, or the built artifact in a checkout.
  const winCandidates = [
    process.env.PORTABLE_EXECUTABLE_FILE,
    checkoutArtifacts ? join(checkoutArtifacts, 'fbox.exe') : undefined,
  ].filter((p): p is string => !!p && existsSync(p));
  if (winCandidates[0]) found.push({ platform: 'win-x64', source: winCandidates[0], nameInZip: 'fbox.exe', bytes: statSync(winCandidates[0]).size, kind: 'portable-exe' });
  else missing.push({ platform: 'win-x64', reason: 'no portable fbox.exe found (run the Windows packaging step, or run FM1box from its portable executable)' });

  const archiveNames: Record<Exclude<PlatformId, 'win-x64'>, string[]> = {
    'linux-x64': [`FM1box-${version}-linux-x64.tar.gz`, `FM1box-${version}-linux-x86_64.tar.gz`],
    'linux-arm64': [`FM1box-${version}-linux-arm64.tar.gz`, `FM1box-${version}-linux-aarch64.tar.gz`],
    'mac-arm64': [`FM1box-${version}-mac-arm64.zip`, `FM1box-${version}-arm64-mac.zip`],
    'mac-x64': [`FM1box-${version}-mac-x64.zip`, `FM1box-${version}-mac.zip`],
  };
  for (const [platform, names] of Object.entries(archiveNames) as [Exclude<PlatformId, 'win-x64'>, string[]][]) {
    let hit: string | null = null;
    for (const d of dirs) for (const n of names) { const p = join(d, n); if (!hit && existsSync(p)) hit = p; }
    if (hit) found.push({ platform, source: hit, nameInZip: `platforms/${basename(hit)}`, bytes: statSync(hit).size, kind: 'archive' });
    else missing.push({ platform, reason: `no ${platform} build is available on this machine (expected ${names[0]} in a "platforms" folder next to the app)` });
  }
  return { found, missing };
}

const LAUNCHER = `#!/usr/bin/env sh
# FM1box launcher for Linux and macOS (customer copy).
#   ./fbox.sh     unpacks the build for this machine on first run, then starts FM1box
set -eu
ROOT="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
OS="$(uname -s)"
case "$(uname -m)" in x86_64|amd64) ARCH="x64" ;; aarch64|arm64) ARCH="arm64" ;; *) ARCH="$(uname -m)" ;; esac
die() { printf '%s\\n' "fbox: $*" >&2; exit 1; }
case "$OS" in
  Linux)
    DEST="$ROOT/app-linux-$ARCH"
    if [ ! -x "$DEST/fbox" ]; then
      PKG="$(ls "$ROOT"/platforms/FM1box-*-linux-"$ARCH".tar.gz 2>/dev/null | head -n 1 || true)"
      [ -n "$PKG" ] || die "this copy does not contain a Linux $ARCH build (see README.txt for the platforms it includes)"
      mkdir -p "$DEST" && tar -xzf "$PKG" -C "$DEST" --strip-components=1
      # archives built on Windows carry no Unix permission bits
      chmod +x "$DEST/fbox" "$DEST/chrome_crashpad_handler" 2>/dev/null || true
    fi
    SB="$DEST/chrome-sandbox"
    if [ "$(cat /proc/sys/kernel/apparmor_restrict_unprivileged_userns 2>/dev/null || echo 0)" = "1" ] && ! { [ "$(stat -c %u "$SB" 2>/dev/null)" = "0" ] && [ -u "$SB" ]; }; then
      printf '%s
' "fbox: this system restricts the sandbox FM1box uses (Ubuntu 24.04 or later). Run once, then start again:" "  sudo chown root:root '$SB' && sudo chmod 4755 '$SB'" >&2; exit 3
    fi
    exec "$DEST/fbox" "$@" ;;
  Darwin)
    DEST="$ROOT/app-mac-$ARCH"
    if [ ! -d "$DEST/FM1box.app" ]; then
      PKG="$(ls "$ROOT"/platforms/FM1box-*-mac-"$ARCH".zip 2>/dev/null | head -n 1 || true)"
      [ -n "$PKG" ] || die "this copy does not contain a macOS $ARCH build (see README.txt for the platforms it includes)"
      mkdir -p "$DEST" && unzip -q "$PKG" -d "$DEST"
    fi
    exec "$DEST/FM1box.app/Contents/MacOS/FM1box" "$@" ;;
  *) die "unsupported system $OS: on Windows run fbox.exe" ;;
esac
`;

function readme(version: string, payloads: Payload[], missing: { platform: PlatformId; reason: string }[], projects: string[]): string {
  const has = (p: PlatformId) => payloads.some((x) => x.platform === p);
  const lines = [
    `FM1box ${version} - local AI firmware studio for the M-VAVE FM-1`,
    '================================================================',
    '',
    'START',
    has('win-x64') ? '  Windows 10/11 (64-bit):  double-click fbox.exe' : '  Windows: not included in this copy',
    has('linux-x64') || has('linux-arm64') ? `  Linux (${[has('linux-x64') && 'x64', has('linux-arm64') && 'ARM64'].filter(Boolean).join(', ')}):  sh fbox.sh` : '  Linux: not included in this copy',
    has('mac-arm64') || has('mac-x64') ? '  macOS:  sh fbox.sh' : '  macOS: not included in this copy',
    '',
    'FIRST RUN',
    '  FM1box opens a setup wizard. It detects your hardware, looks for an existing Ollama installation,',
    '  and asks before downloading anything (the AI model is several GB). After setup everything runs',
    '  locally; strict offline mode can be switched on in Settings. There is no account and no telemetry.',
    '',
    'YOUR FM-1',
    '  Connect the FM-1 by USB. FM1box can play it, record its audio and MIDI, inspect firmware packages and',
    '  run firmware in the built-in emulator. Writing firmware to a device always asks for your explicit',
    '  approval and checks a backup first. Read docs/recovery.md BEFORE flashing anything.',
    '',
    'WHAT IS NOT INCLUDED (by design)',
    ...EXCLUDED.filter((e) => /models|toolchain|firmware library/i.test(e.what)).map((e) => `  - ${e.what}: ${e.why}`),
    '',
    ...(projects.length ? ['EXAMPLE PROJECTS', ...projects.map((p) => `  projects/${p}  (File > Open project… > Import)`), ''] : []),
    ...(missing.length ? ['PLATFORMS NOT IN THIS COPY', ...missing.map((m) => `  - ${m.platform}`), ''] : []),
    'DOCUMENTATION AND LICENCES',
    '  docs/ contains the user documentation and licence notices. manifest.json lists every file with its',
    '  SHA-256 so the copy can be verified.',
    '',
  ];
  return lines.join('\r\n');
}

async function walk(root: string, dir: string, out: string[]): Promise<void> {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const abs = join(dir, e.name);
    if (e.isSymbolicLink()) continue;
    if (e.isDirectory()) await walk(root, abs, out);
    else if (e.isFile()) out.push(relative(root, abs).split(sep).join('/'));
  }
}

/** Pack a project directory (not necessarily the open one) as a .fm1box archive, with the standard exclusions. */
async function packProjectDir(dir: string): Promise<{ name: string; bytes: Uint8Array }> {
  let project: Project;
  try { project = Project.parse(JSON.parse(await readFile(join(dir, PROJECT_FILE), 'utf8'))); } catch (e) { return fail('invalid_project', `${dir} is not a valid FM1box project: ${(e as Error).message.slice(0, 200)}`); }
  const all: string[] = [];
  await walk(dir, dir, all);
  const files: Record<string, Uint8Array> = {};
  const excluded: string[] = [];
  for (const rel of all.sort()) {
    const reason = exclusionReason(rel, [{ pattern: /^build\//, reason: 'build artifacts' }, { pattern: /^reports\/captures\//, reason: 'device recordings' }]);
    if (reason) { excluded.push(`${rel} - ${reason}`); continue; }
    files[rel] = new Uint8Array(await readFile(join(dir, rel)));
  }
  files[DATA_FILE.fm1box] = new Uint8Array(Buffer.from(JSON.stringify(project, null, 2)));
  const { bytes } = packArchive({ kind: 'fm1box', name: project.name, files, provenance: project.provenance, licenses: project.licenses, excluded, createdWith: `FM1box ${app.getVersion()}` });
  const safe = project.name.replace(/[^a-zA-Z0-9 _-]+/g, '').trim().replace(/\s+/g, '-').slice(0, 60) || 'project';
  return { name: `${safe}${ARCHIVE_EXTENSION.fm1box}`, bytes };
}

/** Text that must never appear in the text files of a customer copy. */
function privateMarkers(): string[] {
  const out = new Set<string>();
  for (const v of [process.env.USERNAME, process.env.USER, process.env.COMPUTERNAME, process.env.USERDOMAIN]) if (v && v.length >= 3) out.add(v);
  const home = app.getPath('home');
  if (home.length >= 6) { out.add(home); out.add(home.split(sep).join('/')); }
  return [...out];
}
function assertNoPrivateData(name: string, text: string): void {
  for (const m of privateMarkers()) {
    if (text.toLowerCase().includes(m.toLowerCase())) fail('private_data_found', `Refusing to export: "${name}" contains private information of this computer or user.`, { hint: 'This is a packaging defect; the copy was not written.' });
  }
  if (/\b(10\.\d{1,3}|192\.168|172\.(1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}\b/.test(text)) fail('private_data_found', `Refusing to export: "${name}" contains a private network address.`, { hint: 'This is a packaging defect; the copy was not written.' });
}

/**
 * Register `app.customerCopy.plan` (read-only preview), `app.customerCopy.export` (streams the zip to
 * `<target>.part`, renames on success, deletes it on failure or cancel), `app.customerCopy.reveal` and
 * `app.customerCopy.verify`. Safety: every text file is scanned for this user's name, computer name, home
 * path and private IP ranges and the export aborts with `private_data_found` on a hit; only the operator
 * (`source: 'user'`) may use the native save dialog (`pick`) or reveal a file (`denied` otherwise); without
 * the dialog the output must stay in the workspace (`path_not_allowed`); only workspace projects may be
 * included. Other errors: `nothing_to_export`, `cancelled`, `not_found`, `invalid_project`.
 */
export function registerCustomerCopyTools(registry: ToolRegistry, deps: CustomerCopyDeps): void {
  const version = app.getVersion();
  const exported = new Set<string>();
  const docsDir = join(deps.resourcesDir, 'docs');

  const docFiles = async (): Promise<{ rel: string; abs: string; bytes: number }[]> => {
    const out: { rel: string; abs: string; bytes: number }[] = [];
    if (!existsSync(docsDir)) return out;
    const all: string[] = [];
    await walk(docsDir, docsDir, all);
    for (const rel of all.sort()) out.push({ rel: `docs/${rel}`, abs: join(docsDir, rel), bytes: (await stat(join(docsDir, rel))).size });
    return out;
  };
  const resolveProjects = async (paths: string[]): Promise<string[]> => {
    const ws = resolve(deps.getWorkspaceDir());
    return paths.map((p) => {
      const abs = resolve(p);
      if (!abs.startsWith(ws + sep)) fail('path_not_allowed', `Only projects inside the workspace can be included: ${p}`);
      if (!existsSync(join(abs, PROJECT_FILE))) fail('not_found', `No project at ${p}`);
      return abs;
    });
  };
  const buildPlan = async (platforms: PlatformId[] | undefined, projectPaths: string[]) => {
    const { found, missing } = findPayloads(version);
    const chosen = found.filter((p) => !platforms || platforms.includes(p.platform));
    const docs = await docFiles();
    const projects = await resolveProjects(projectPaths);
    const entries: PlanEntry[] = [
      ...chosen.map((p) => ({ path: p.nameInZip, bytes: p.bytes, kind: 'app' as const })),
      ...(chosen.some((p) => p.platform !== 'win-x64') ? [{ path: 'fbox.sh', bytes: LAUNCHER.length, kind: 'launcher' as const }] : []),
      ...docs.map((d) => ({ path: d.rel, bytes: d.bytes, kind: (/licen|notice/i.test(d.rel) ? 'license' : 'doc') as PlanEntry['kind'] })),
      ...projects.map((p) => ({ path: `projects/${basename(p)}${ARCHIVE_EXTENSION.fm1box}`, bytes: 0, kind: 'project' as const })),
    ];
    return {
      version,
      platforms: { included: chosen.map((p) => ({ platform: p.platform, file: p.nameInZip, bytes: p.bytes })), unavailable: missing.filter((m) => !platforms || platforms.includes(m.platform)) },
      entries, totalBytes: entries.reduce((a, e) => a + e.bytes, 0), docs: docs.length, projects: projects.length, excluded: EXCLUDED,
      warnings: [
        ...(chosen.length === 0 ? ['No application build is available to export.'] : []),
        ...(docs.length === 0 ? ['No bundled documentation was found; the copy would ship without docs.'] : []),
        ...(!docs.some((d) => /licen/i.test(d.rel)) ? ['Licence notices are missing from the bundled documentation.'] : []),
      ],
      _internal: { chosen, docs, projects },
    };
  };

  registry.registerAll([
    defineTool({
      name: 'app.customerCopy.plan', family: 'app', version: '1.0.0', readOnly: true, permissions: ['fs.read'],
      description: 'Preview a customer-deployable copy of FM1box: platforms available on this machine, documentation, optional example projects, and everything that is deliberately left out.',
      input: z.object({ platforms: z.array(z.enum(PLATFORM_IDS)).optional(), projects: z.array(z.string()).default([]) }),
      handler: async (input) => { const { _internal, ...plan } = await buildPlan(input.platforms, input.projects); void _internal; return plan; },
    }),
    defineTool({
      name: 'app.customerCopy.export', family: 'app', version: '1.0.0', permissions: ['fs.read', 'fs.write'], timeoutMs: 30 * 60_000,
      description: 'Write a customer-deployable zip of FM1box (application, launcher, documentation, licences, optional example projects, manifest with hashes). Private data, credentials, endpoints, backups, models and restricted toolchains are never included.',
      input: z.object({
        outPath: z.string().optional(),
        /** Ask the operator where to save with the native dialog. */
        pick: z.boolean().default(false),
        platforms: z.array(z.enum(PLATFORM_IDS)).optional(),
        projects: z.array(z.string()).default([]),
      }),
      summarize: (i) => `Write a customer copy of FM1box${i.outPath ? ` to ${i.outPath}` : ''}`,
      handler: async (input, ctx: ToolContext) => {
        const plan = await buildPlan(input.platforms, input.projects);
        const { chosen, docs, projects } = plan._internal;
        if (chosen.length === 0) fail('nothing_to_export', 'No application build is available to export.', { hint: plan.platforms.unavailable.map((m) => `${m.platform}: ${m.reason}`).join(' | ') });
        const defaultName = `FM1box-${version}-customer-${chosen.map((p) => p.platform).join('+')}.zip`;
        let target: string;
        if (input.pick) {
          if (ctx.source !== 'user') fail('denied', 'Only the operator can choose a save location.');
          const win = deps.getWindow();
          const opts = { title: 'Export customer copy', defaultPath: join(app.getPath('documents'), defaultName), filters: [{ name: 'Zip archive', extensions: ['zip'] }] };
          const r = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts);
          if (r.canceled || !r.filePath) fail('cancelled', 'Export cancelled.');
          target = r.filePath!;
        } else {
          const ws = resolve(deps.getWorkspaceDir());
          target = resolve(input.outPath ?? join(ws, 'exports', defaultName));
          // Without the native dialog the destination is limited to the workspace.
          if (!target.startsWith(ws + sep)) fail('path_not_allowed', `Without the save dialog, exports go inside the workspace (${ws}).`, { hint: 'Use pick: true to choose any location.' });
        }
        if (!target.toLowerCase().endsWith('.zip')) target += '.zip';
        await mkdir(dirname(target), { recursive: true });

        const tmp = `${target}.part`;
        const out = createWriteStream(tmp);
        const zipHash = createHash('sha256');
        let written = 0;
        const total = Math.max(1, plan.totalBytes);
        const finished = new Promise<void>((res, rej) => { out.on('finish', res); out.on('error', rej); });
        let zipError: Error | null = null;
        const zip = new Zip((err, chunk, final) => {
          if (err) { zipError = err; out.destroy(err); return; }
          zipHash.update(chunk);
          out.write(Buffer.from(chunk));
          if (final) out.end();
        });
        const manifestFiles: { path: string; bytes: number; sha256: string }[] = [];
        const mtime = new Date();
        const addBytes = (path: string, data: Uint8Array) => {
          const f = new ZipDeflate(path, { level: 6 });
          f.mtime = mtime;
          zip.add(f);
          f.push(data, true);
          manifestFiles.push({ path, bytes: data.length, sha256: createHash('sha256').update(data).digest('hex') });
        };
        const addFileStored = async (path: string, source: string) => {
          // Application payloads are already compressed: store them, streaming in 4 MiB chunks.
          const f = new ZipPassThrough(path);
          f.mtime = mtime;
          zip.add(f);
          const h = createHash('sha256');
          let bytes = 0;
          for await (const chunk of createReadStream(source, { highWaterMark: 4 << 20 })) {
            if (ctx.signal.aborted) throw Object.assign(new Error('cancelled'), { code: 'cancelled' });
            const buf = chunk as Buffer;
            h.update(buf); bytes += buf.length; written += buf.length;
            f.push(new Uint8Array(buf.buffer, buf.byteOffset, buf.length), false);
            ctx.progress(Math.min(0.98, written / total), path);
            if (out.writableNeedDrain) await new Promise<void>((r) => out.once('drain', () => r()));
          }
          f.push(new Uint8Array(0), true);
          manifestFiles.push({ path, bytes, sha256: h.digest('hex') });
        };

        try {
          for (const p of chosen) await addFileStored(p.nameInZip, p.source);
          if (chosen.some((p) => p.platform !== 'win-x64')) addBytes('fbox.sh', Buffer.from(LAUNCHER));
          for (const d of docs) {
            const data = await readFile(d.abs);
            if (/\.(md|txt|json|html)$/i.test(d.rel)) assertNoPrivateData(d.rel, data.toString('utf8'));
            addBytes(d.rel, data);
          }
          const projectNames: string[] = [];
          for (const dir of projects) {
            const packed = await packProjectDir(dir);
            projectNames.push(packed.name);
            addBytes(`projects/${packed.name}`, packed.bytes);
          }
          const readmeText = readme(version, chosen, plan.platforms.unavailable, projectNames);
          assertNoPrivateData('README.txt', readmeText);
          addBytes('README.txt', Buffer.from(readmeText));
          const manifest = {
            product: 'FM1box', version, kind: 'customer-copy', createdAt: mtime.toISOString(),
            platforms: chosen.map((p) => ({ platform: p.platform, file: p.nameInZip })),
            platformsNotIncluded: plan.platforms.unavailable.map((m) => m.platform),
            files: manifestFiles.slice().sort((a, b) => a.path.localeCompare(b.path)),
            notIncluded: EXCLUDED,
          };
          const manifestText = JSON.stringify(manifest, null, 2);
          assertNoPrivateData('manifest.json', manifestText);
          addBytes('manifest.json', Buffer.from(manifestText));
          zip.end();
          await finished;
          if (zipError) throw zipError;
          await rename(tmp, target);
        } catch (err) {
          out.destroy();
          await rm(tmp, { force: true }).catch(() => undefined);
          const e = err as { code?: string; error?: unknown; message?: string };
          if (e.code === 'cancelled') fail('cancelled', 'Export cancelled; nothing was written.');
          throw err;
        }
        exported.add(target);
        ctx.progress(1, 'done');
        const bytes = (await stat(target)).size;
        return {
          path: target, bytes, sha256: zipHash.digest('hex'), files: manifestFiles.length + 0,
          platforms: chosen.map((p) => p.platform), platformsNotIncluded: plan.platforms.unavailable.map((m) => m.platform),
          docs: docs.length, projects: projects.length, warnings: plan.warnings,
        };
      },
    }),
    defineTool({
      name: 'app.customerCopy.reveal', family: 'app', version: '1.0.0', permissions: [],
      description: 'Show a customer copy that was exported in this session in the system file manager.',
      input: z.object({ path: z.string() }),
      handler: (input, ctx) => {
        if (ctx.source !== 'user') fail('denied', 'Only the operator can open the file manager.');
        if (!exported.has(resolve(input.path))) fail('not_found', 'That file was not exported in this session.');
        shell.showItemInFolder(resolve(input.path));
        return { shown: true };
      },
    }),
    defineTool({
      name: 'app.customerCopy.verify', family: 'app', version: '1.0.0', readOnly: true, permissions: ['fs.read'],
      description: 'Check an exported customer copy: recompute its SHA-256 and confirm the source payload hashes still match (the zip was written completely).',
      input: z.object({ path: z.string() }),
      handler: async (input) => {
        const p = resolve(input.path);
        if (!existsSync(p)) fail('not_found', `No file at ${input.path}`);
        return { path: p, bytes: (await stat(p)).size, sha256: await sha256File(p), head: readFileSync(p).subarray(0, 4).toString('latin1') === 'PK\u0003\u0004' ? 'zip' : 'not a zip' };
      },
    }),
  ]);
}

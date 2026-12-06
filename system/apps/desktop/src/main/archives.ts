/**
 * Project and element archive tools (.fm1box, .fm1instrument, .fm1screen, .fm1motion, .fm1component).
 * Export walks the project directory and leaves out secrets, device backups, conversations and caches;
 * import validates every path and hash before a single byte is written.
 */
import { mkdir, readFile, readdir, stat, writeFile,realpath,lstat } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { z } from 'zod';
import {
  ARCHIVE_EXTENSION, ArchiveError, DATA_FILE, cmd, exclusionReason, exportComponent, exportInstrument, exportMotion, exportScreen,
  importElement, packArchive, readProjectFromArchive, unpackArchive, type Asset,
} from '@fm1box/project-model';
import { defineTool, fail, type ToolContext, type ToolRegistry } from '@fm1box/tools';
import { PROJECT_FILE, type ProjectService } from './projects';

const MAX_EXPORT_BYTES = 512 * 1024 * 1024;

async function walk(root: string, dir: string, out: string[]): Promise<void> {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const abs = join(dir, entry.name);
    if (entry.isSymbolicLink()) continue; // never follow links out of the project
    if (entry.isDirectory()) await walk(root, abs, out);
    else if (entry.isFile()) out.push(relative(root, abs).split(sep).join('/'));
  }
}

function archiveFail(err: unknown): never {
  if (err instanceof ArchiveError) {
    fail(err.code, err.message, { hint: err.code === 'unsafe_path' ? 'The archive was rejected and nothing was written.' : undefined });
  }
  throw err;
}

/**
 * Register `project.export`, `project.import`, `project.duplicate`, `element.export` and `element.import`.
 * Exports go to `<workspace>/exports` by default and must stay inside the workspace (`path_not_allowed`);
 * a project export is capped at 512 MiB (`too_large`) and can be cancelled (`cancelled`). Imports create a
 * new uniquely named project directory (or one undo step for elements); archive problems surface as the
 * ArchiveError code (e.g. `unsafe_path`, in which case nothing was written). Unreadable input: `not_found`.
 */
export function registerArchiveTools(registry: ToolRegistry, service: ProjectService, deps: { getWorkspaceDir: () => string; appVersion: string }): void {
  const exportsDir = () => join(deps.getWorkspaceDir(), 'exports');
  /** Output must stay inside the workspace (default: <workspace>/exports). */
  const resolveOut = (outPath: string | undefined, fileName: string): string => {
    const ws = resolve(deps.getWorkspaceDir());
    const target = resolve(outPath ?? join(exportsDir(), fileName));
    if (target !== ws && !target.startsWith(ws + sep)) fail('path_not_allowed', `Exports must be written inside the workspace (${ws}).`, { hint: 'Omit outPath to use <workspace>/exports.' });
    return target;
  };
  const safeName = (name: string) => name.replace(/[^a-zA-Z0-9 _-]+/g, '').trim().replace(/\s+/g, '-').slice(0, 60) || 'export';
  const loadBytes = async (input: { path?: string; base64?: string }): Promise<Uint8Array> => {
    if (input.base64) return new Uint8Array(Buffer.from(input.base64, 'base64'));
    if (!input.path) fail('invalid_input', 'Provide either path or base64.');
    try { return new Uint8Array(await readFile(input.path!)); } catch { return fail('not_found', `Cannot read ${input.path}`); }
  };

  /** Locate a source instrument's retained module or upstream workspace; never follow a link outside the project. */
  const sourceRoot=async(id:string)=>{
    const project=service.requireStore().project,instrument=project.instruments[id];
    if(!instrument?.sourceRef)fail('no_source','Select a source-backed instrument.');
    const packages=project.settings.instrumentPackages as Record<string,{root:string}>|undefined;
    const relativeRoot=packages?.[id]?.root??'upstream',path=service.resolveInProject(relativeRoot);
    if((await lstat(path)).isSymbolicLink())fail('unsafe_path','Linked module roots cannot be packaged.');
    const root=await realpath(path),projectRoot=await realpath(service.requireDir());
    if(!root.startsWith(projectRoot+sep))fail('unsafe_path','Source root leaves the project.');
    return {instrument:instrument!,root,relativeRoot};
  };

  /** Copy a conservative source/dependency snapshot, retaining licences and source layout; unresolved external/submodule dependencies stay documented rather than downloaded or executed. */
  const sourceSnapshot=async(id:string)=>{
    const {instrument,root,relativeRoot}=await sourceRoot(id),paths:string[]=[],files:Record<string,Uint8Array>={};
    await walk(root,root,paths);let total=0;
    for(const path of paths){if(exclusionReason(path))continue;const absolute=await realpath(join(root,path));if(!absolute.startsWith(root+sep))fail('unsafe_path','A dependency leaves the source root.');const bytes=await readFile(absolute);total+=bytes.length;if(total>MAX_EXPORT_BYTES)fail('too_large','Instrument source snapshot exceeds 512 MiB.');files[path]=bytes;}
    const refs=instrument.sourceRef!.files.map(path=>path.startsWith(relativeRoot+'/')?path.slice(relativeRoot.length+1):path);
    for(const path of refs)if(!files[path])fail('missing_dependency',`Source dependency is unavailable: ${path}`);
    files['FBOX-PACKAGE-NOTES.md']=new TextEncoder().encode('# Instrument source package\n\nConservative source snapshot, including sibling code, headers, build definitions and available licence notices. This is not a minimal dependency closure or a ready-to-run transplant. External libraries, omitted media and submodules may still be required. Use Prepare integration to inspect host requirements and control mappings, then Composer to generate adapters and verify the target build. No upstream scripts are executed during import.\n');
    return {files,refs};
  };

  registry.registerAll([
    defineTool({
      name: 'project.export', family: 'project', version: '1.0.0', permissions: ['project.read', 'fs.write'], timeoutMs: 300_000,
      description: 'Export the open project as a .fm1box archive (source, designs, assets, presets, tests, reports, provenance, licences, build artifacts). Secrets, device backups and conversations are excluded.',
      input: z.object({ outPath: z.string().optional(), includeBuildArtifacts: z.boolean().default(true), dependencyLocks: z.record(z.string(), z.string()).default({}) }),
      summarize: () => 'Write a .fm1box archive of the open project into the workspace',
      handler: async (input, ctx: ToolContext) => {
        await service.flush();
        const dir = service.requireDir();
        const project = service.requireStore().project;
        const all: string[] = [];
        await walk(dir, dir, all);
        const files: Record<string, Uint8Array> = {};
        const excluded: string[] = [];
        let total = 0;
        for (const rel of all.sort()) {
          const reason = exclusionReason(rel, input.includeBuildArtifacts ? [] : [{ pattern: /^build\//, reason: 'build artifacts (not requested)' }]);
          if (reason) { excluded.push(`${rel} — ${reason}`); continue; }
          const st = await stat(join(dir, rel));
          total += st.size;
          if (total > MAX_EXPORT_BYTES) fail('too_large', `Project exceeds ${MAX_EXPORT_BYTES} bytes; exclude build artifacts or large reports.`);
          files[rel] = new Uint8Array(await readFile(join(dir, rel)));
          if (ctx.signal.aborted) fail('cancelled', 'Export cancelled');
        }
        files[DATA_FILE.fm1box] = new Uint8Array(Buffer.from(JSON.stringify(project, null, 2)));
        const { bytes, manifest } = packArchive({
          kind: 'fm1box', name: project.name, files, provenance: project.provenance, licenses: project.licenses,
          dependencyLocks: input.dependencyLocks, excluded, createdWith: `fBox ${deps.appVersion}`,
        });
        const out = resolveOut(input.outPath, `${safeName(project.name)}${ARCHIVE_EXTENSION.fm1box}`);
        await mkdir(dirname(out), { recursive: true });
        await writeFile(out, bytes);
        return { path: out, bytes: bytes.length, files: manifest.contents.length, excluded: excluded.length, excludedSample: excluded.slice(0, 10) };
      },
    }),
    defineTool({
      name: 'project.import', family: 'project', version: '1.0.0', permissions: ['project.write', 'fs.read'], timeoutMs: 300_000,
      description: 'Import a validated .fm1box archive into a temporary working copy. Explicit project.save keeps it in the workspace.',
      input: z.object({ path: z.string().optional(), base64: z.string().optional(), name: z.string().max(80).optional() }),
      handler: async (input) => {
        const bytes = await loadBytes(input);
        let unpacked, project;
        try {
          unpacked = unpackArchive(bytes, { expectKind: 'fm1box' });
          project = readProjectFromArchive(unpacked);
        } catch (err) { return archiveFail(err); }
        if (input.name) project = { ...project, name: input.name };
        const dir = await service.createScratchDirectory();
        for (const [rel, data] of Object.entries(unpacked.files)) {
          if (rel === DATA_FILE.fm1box) continue;
          const abs = resolve(dir, rel);
          if (!abs.startsWith(dir + sep)) fail('unsafe_path', `Refusing to write outside the project: ${rel}`);
          await mkdir(dirname(abs), { recursive: true });
          await writeFile(abs, data);
        }
        await mkdir(join(dir, '.fm1box'), { recursive: true });
        await writeFile(join(dir, PROJECT_FILE), JSON.stringify(project, null, 2), 'utf8');
        await service.flush();
        const snap = await service.open(dir);
        return { path: snap.path, temporary: true, id: project.id, name: project.name, files: unpacked.manifest.contents.length, dependencyLocks: unpacked.manifest.dependencyLocks, sourceCreatedWith: unpacked.manifest.createdWith };
      },
    }),
    defineTool({
      name: 'project.duplicate', family: 'project', version: '1.0.0', permissions: ['project.write'], timeoutMs: 300_000,
      description: 'Fork the open project into a new project directory with a new identity and open it.',
      input: z.object({ name: z.string().min(1).max(80) }),
      handler: async (input, ctx) => {
        const exp = await registry.invoke<{ path: string }>('project.export', { includeBuildArtifacts: false }, { source: ctx.source, signal: ctx.signal });
        if (!exp.ok) fail(exp.error.code, exp.error.message);
        const imp = await registry.invoke<{ path: string; id: string }>('project.import', { path: (exp as { data: { path: string } }).data.path, name: input.name }, { source: ctx.source, signal: ctx.signal });
        if (!imp.ok) fail(imp.error.code, imp.error.message);
        return (imp as { data: unknown }).data;
      },
    }),
    defineTool({
      name: 'element.export', family: 'project', version: '1.0.0', permissions: ['project.read', 'fs.read','fs.write'],
      description: 'Export an instrument (.fm1instrument), screen, motion or component. Source instruments include an available dependency snapshot and licence notices; missing external dependencies and target adaptation still require review.',
      input: z.object({ kind: z.enum(['instrument', 'screen', 'motion', 'component']), id: z.string(), outPath: z.string().optional() }),
      handler: async (input) => {
        const project = service.requireStore().project;
        const dir = service.requireDir();
        const read = (a: Asset) => { try { return new Uint8Array(readFileSync(service.resolveInProject(a.path))); } catch { return null; } };
        void dir;
        let bytes: Uint8Array, name: string, ext: string;
        try {
          if (input.kind === 'instrument') {
            const instrument=project.instruments[input.id];
            if(instrument?.kind==='source'){
              const snapshot=await sourceSnapshot(input.id);
              bytes=exportInstrument({...project,instruments:{...project.instruments,[input.id]:{...instrument,sourceRef:{...instrument.sourceRef!,files:snapshot.refs}}}},input.id,snapshot.files);
            }else bytes = exportInstrument(project, input.id);
            name = project.instruments[input.id]!.name; ext = ARCHIVE_EXTENSION.fm1instrument;
          }
          else if (input.kind === 'screen') { bytes = exportScreen(project, input.id, read); name = project.screens[input.id]!.name; ext = ARCHIVE_EXTENSION.fm1screen; }
          else if (input.kind === 'motion') { bytes = exportMotion(project, input.id, read); name = project.motions[input.id]!.name; ext = ARCHIVE_EXTENSION.fm1motion; }
          else { bytes = exportComponent(project, input.id, read); name = project.components[input.id]!.name; ext = ARCHIVE_EXTENSION.fm1component; }
        } catch (err) { return archiveFail(err); }
        const out = resolveOut(input.outPath, `${safeName(name)}${ext}`);
        await mkdir(dirname(out), { recursive: true });
        await writeFile(out, bytes);
        return { path: out, bytes: bytes.length };
      },
    }),
    defineTool({
      name: 'element.import', family: 'project', version: '1.0.0', permissions: ['project.write', 'fs.read','fs.write'],
      description: 'Import an element archive with fresh IDs and retained licences. Instrument source dependencies go into a unique module folder. Document changes are one undo step; copied files remain on disk. No embedded build scripts are executed.',
      input: z.object({ path: z.string().optional(), base64: z.string().optional() }),
      handler: async (input, ctx) => {
        const bytes = await loadBytes(input);
        let imp;
        try { imp = importElement(bytes); } catch (err) { return archiveFail(err); }
        const store = service.requireStore(), project = store.project;
        // Resolve every destination before awaiting writes so a project switch cannot redirect files.
        const sourceDestinations=Object.entries(imp.sourceFiles??{}).map(([rel,data])=>({abs:service.resolveInProject(rel),data}));
        const assetDestinations=Object.entries(imp.assetFiles).map(([rel,data])=>({abs:service.resolveInProject(rel),data}));
        for(const {abs,data} of sourceDestinations){await mkdir(dirname(abs),{recursive:true});await writeFile(abs,data);}
        for (const {abs, data} of assetDestinations) {
          await mkdir(dirname(abs), { recursive: true });
          await writeFile(abs, data);
        }
        if(service.requireStore()!==store)fail('project_changed','Project changed during import; no document changes were applied.');
        const ops = [
          ...imp.assets.flatMap((a) => cmd.putAsset(a).ops),
          ...imp.components.flatMap((c) => cmd.saveComponent(c).ops),
          ...(imp.instrument ? cmd.addInstrument(imp.instrument, imp.graph).ops : []),
          ...(imp.screen ? cmd.addScreen(project, imp.screen).ops : []),
          ...(imp.motion ? cmd.putMotion(imp.motion).ops : []),
          ...(imp.sourceRoot&&imp.instrument?cmd.setSetting('instrumentPackages',{...project.settings.instrumentPackages as object,[imp.instrument.id]:{root:imp.sourceRoot,files:Object.keys(imp.sourceFiles??{}),note:'Imported dependency snapshot; prepare integration and verify before building.'}}).ops:[]),
          ...imp.manifest.licenses.filter(license=>!project.licenses.some(existing=>existing.spdx===license.spdx&&existing.scope===license.scope)).map((license,index)=>({op:'insert' as const,path:['licenses'],index:project.licenses.length+index,value:license})),
        ];
        const label = `Import ${imp.kind.replace('fm1', '')} "${imp.manifest.name}"`;
        service.apply({ label, ops }, ctx.source === 'agent' ? 'agent' : 'import');
        return {
          kind: imp.kind, name: imp.manifest.name,
          ids: { instrument: imp.instrument?.id, graph: imp.graph?.id, screen: imp.screen?.id, motion: imp.motion?.id, components: imp.components.map((c) => c.id), assets: imp.assets.map((a) => a.id) },
        };
      },
    }),
    defineTool({
      name:'instrument.prepareIntegration',family:'instrument',version:'1.0.0',permissions:['project.read','project.write','fs.read','exec'],timeoutMs:15*60_000,
      description:'Analyse a source instrument dependency snapshot and add its exact entry symbol to Composer for host/control mapping and adapter generation. Returns unresolved dependencies and portability verdict; never claims a compatible build or executes upstream scripts.',
      input:z.object({instrumentId:z.string()}),
      handler:async({instrumentId},ctx)=>{
        const projectId=service.requireStore().project.id,{instrument,root}=await sourceRoot(instrumentId);
        if(!instrument.sourceRef?.symbol)fail('no_symbol','This candidate has no resolved source entry point. Inspect its evidence first.');
        /** Propagate structured tool errors while preserving the requesting context and cancellation. */
        const invoke=async(name:string,input:unknown)=>{const result=await registry.invoke<any>(name,input,{source:ctx.source,signal:ctx.signal});if(!result.ok)fail(result.error.code,result.error.message);return (result as {data:any}).data;};
        const analysis=await invoke('anatomy.analyze',{firmwareId:`local:module:${instrumentId}`,name:instrument.name,version:instrument.provenance?.revision??'',sourceDir:root,license:instrument.provenance?.license??null,sourceAvailability:'open'});
        if(service.requireStore().project.id!==projectId)fail('project_changed','Project changed during dependency analysis.');
        const key=analysis.summary?.key??analysis.key,entityId=`symbol:${instrument.sourceRef!.symbol}`;
        const plan=await invoke('composer.plan',{key,entityId,full:true});
        const existing=(service.requireStore().project.settings.composer as {elements?:Array<{id:string;analysisKey:string;entityId:string}>}|undefined)?.elements?.find(element=>element.analysisKey===key&&element.entityId===entityId);
        const added=existing?{element:existing}:await invoke('composer.add',{key,entityId,name:instrument.name.slice(0,60),mode:'source'});
        return {elementId:added.element.id,verdict:plan.verdict,reasons:plan.reasons,requires:plan.requires,adapters:plan.adapters,note:'Added to Composer. Review host dependencies/control mappings, generate adapters, and run component/integration verification before use.'};
      }
    }),
  ]);
}

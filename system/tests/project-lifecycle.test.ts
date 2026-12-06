import {afterEach,describe,expect,it,vi} from 'vitest';
import {mkdtemp,mkdir,readFile,writeFile,rm,rename,symlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {existsSync} from 'node:fs';
import {cmd} from '@fm1box/project-model';
import {ProjectService,PROJECT_FILE} from '../apps/desktop/src/main/projects';

const fixtures:Array<{root:string;service:ProjectService}>=[];
/** Create isolated workspace, scratch and recycle destinations; no real user projects or Recycle Bin are touched. */
async function fixture(){
  const root=await mkdtemp(join(tmpdir(),'fbox-project-test-')),workspace=join(root,'workspace'),drafts=join(root,'drafts');
  await mkdir(workspace); const trash=vi.fn(async(path:string)=>{await rename(path,join(root,'recycled'));});
  const service=new ProjectService({getWorkspaceDir:()=>workspace,draftsDir:drafts,userTemplatesDir:join(root,'templates'),resourcesDir:join(root,'missing-resources'),emit:()=>{},log:()=>{},trashItem:trash});
  fixtures.push({root,service});return {root,workspace,drafts,service,trash};
}
afterEach(async()=>{for(const f of fixtures.splice(0)){await f.service.close();await rm(f.root,{recursive:true,force:true});}});
describe('temporary project lifecycle',()=>{
  it('keeps edits and auxiliary files temporary until Save, preserves undo, then reopens the saved copy',async()=>{
    const {service,workspace}=await fixture(); const draft=await service.create('Study');
    expect(draft.temporary).toBe(true);expect(await service.list()).toEqual([]);
    service.apply(cmd.setSetting('example',42),'user');await writeFile(join(service.requireDir(),'assets','example.txt'),'asset');await service.flush();
    expect(await service.list()).toEqual([]);expect(service.snapshot().temporary).toBe(true);
    await Promise.all([service.saveExplicit(),service.saveExplicit()]);const saved=service.snapshot();
    expect(saved.path).toBe(join(workspace,'Study'));expect(saved.temporary).toBe(false);expect(saved.canUndo).toBe(true);
    expect(await readFile(join(saved.path!,'assets/example.txt'),'utf8')).toBe('asset');expect(await service.list()).toHaveLength(1);
    await service.close();await service.open(saved.path!);expect(service.snapshot().project!.settings.example).toBe(42);
  });
  it('close and reopen of scratch data never silently adds it to the workspace; duplicate names save separately',async()=>{
    const {service}=await fixture();const first=await service.create('Study');await service.close();
    expect(await service.list()).toEqual([]);await service.open(first.path!);expect(service.snapshot().temporary).toBe(true);await service.saveExplicit();
    await service.create('Study');await service.saveExplicit();expect(await service.list()).toHaveLength(2);
  });
  it('missing firmware resources and corrupt optional catalogue do not prevent an empty Untitled project',async()=>{
    const {service,root}=await fixture();await mkdir(join(root,'templates'));await writeFile(join(root,'templates/catalog.json'),'broken');
    await expect(service.create('Bodhi',undefined,'source-bodhi')).rejects.toThrow();
    expect((await service.create('')).project!.name).toBe('Untitled');expect((await service.firmwareTemplates()).length).toBeGreaterThan(0);
  });
  it('recycles only a validated direct workspace project and closes the active deleted project',async()=>{
    const {service,workspace,root,trash}=await fixture();await service.create('Delete');await service.saveExplicit();const saved=service.requireDir();
    await expect(service.deleteProject(workspace)).rejects.toThrow();await expect(service.deleteProject(root)).rejects.toThrow();expect(trash).not.toHaveBeenCalled();
    const alias=join(workspace,'linked');await symlink(saved,alias,process.platform==='win32'?'junction':'dir');await expect(service.deleteProject(alias)).rejects.toThrow();
    await service.deleteProject(saved);expect(trash).toHaveBeenCalledOnce();expect(service.snapshot().project).toBeNull();expect(existsSync(join(root,'recycled',PROJECT_FILE))).toBe(true);
  });
  it('leaves a project open and retryable if the recycle operation fails',async()=>{
    const {service,trash}=await fixture();await service.create('Keep');await service.saveExplicit();trash.mockRejectedValueOnce(new Error('locked'));
    await expect(service.deleteProject(service.requireDir())).rejects.toThrow('locked');expect(service.snapshot().project!.name).toBe('Keep');expect(await service.list()).toHaveLength(1);
  });
});

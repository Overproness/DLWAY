import 'fake-indexeddb/auto';
import {IDBFactory} from 'fake-indexeddb';
import {beforeEach,afterEach,it,expect,vi} from 'vitest';
import {installLocalStorageShim,uninstallLocalStorageShim} from '../helpers/localStorageShim';
import {installOpfsShim,uninstallOpfsShim} from '../helpers/opfsShim';
import {fixtureSpec} from './fixtures';
import type {ResearchRun} from '@/lib/research/types';
const controls=vi.hoisted(()=>({root:null as FileSystemDirectoryHandle|null,lock:'leader'}));
vi.mock('@/lib/tabLock',()=>({acquireProjectLock:()=>({getState:()=>controls.lock,subscribe:()=>()=>{},requestTakeover:()=>{},release:()=>{}})}));
vi.mock('@/lib/idb/diskHandles',()=>({getDiskHandle:async()=>controls.root,deleteDiskHandle:async()=>{}}));
let projects:typeof import('@/lib/project-store'),repository:typeof import('@/lib/research/repository');
beforeEach(async()=>{
  vi.resetModules();globalThis.indexedDB=new IDBFactory();installLocalStorageShim();installOpfsShim();controls.root=null;controls.lock='leader';
  projects=await import('@/lib/project-store');repository=await import('@/lib/research/repository');
  await projects.initProjectStore();projects.ensureProject('project','Research tests');projects.setActiveProjectId('project');await projects.flushPendingProjectWrites();
});
afterEach(async()=>{await projects.flushPendingProjectWrites();projects.setActiveProjectId(null);uninstallOpfsShim();uninstallLocalStorageShim();});
async function setup(){
  const {importSpec}=await import('@/lib/research/portability/spec');
  const imported=await importSpec('project',fixtureSpec('mlp','tfjs'));
  const {compileProject}=await import('@/lib/research/generation/compile'),{publishGeneration}=await import('@/lib/research/generation/publish');
  const generation=await publishGeneration(await compileProject(imported.spec,'experiment','tfjs'),imported.spec);
  return {...imported,generation};
}
function observations(spec:Awaited<ReturnType<typeof setup>>['spec'],generationId:string):ResearchRun{
  return {schemaVersion:1,id:'run-gold',projectId:'project',sessionId:spec.sessionId,generationId,experimentId:'experiment',specHash:spec.hash,configHash:'1'.repeat(64),codeHash:'2'.repeat(64),dataHash:'3'.repeat(64),config:{},mode:'smoke',runtime:'Golden measurements for persistence tests',environment:{},status:'completed',history:[{epoch:1,split:'train',metric:'loss',unit:'value',value:0.4},{epoch:2,split:'train',metric:'loss',unit:'value',value:0.2}],metrics:[{metric:spec.figures[1].metric,value:0.5}],classes:['0','1'],confusion:[[1,1],[0,0]],predictions:[{rowId:'0',actual:0,predicted:0,scores:[0.8,0.2]},{rowId:'1',actual:0,predicted:1,scores:[0.2,0.8]}],artifacts:[],checks:[{name:'fixture',passed:true,detail:'Explicit independent golden observations'}],diagnostic:null,startedAt:1,finishedAt:2};
}
it('commits editor buffers, normal assets and immutable spec revisions to IndexedDB without localStorage file buffers',async()=>{
  const {generation,spec,session}=await setup(),{get}=await import('@/lib/idb/db'),{openStudioDb}=await import('@/lib/idb/schema');
  const saved=await get<{value:{fileContents:Record<string,string>}}>(await openStudioDb(),'kv','research:editor:project');
  expect(saved?.value.fileContents['src/runtime.mjs']).toContain('trainEvaluate');
  const index=Array.from({length:localStorage.length},(_,i)=>localStorage.getItem(localStorage.key(i)!)).join('');expect(index).not.toContain('function buildModel');
  expect(projects.loadProject('project')?.active.modelGraphId).toBe(generation.id+'-graph');
  expect((await repository.getSession(session.id)).state).toBe('generated');
  await expect(repository.saveSpec(spec)).rejects.toThrow('immutable');
  await expect(repository.updateSession(session,{title:'Stale'})).rejects.toThrow('FILE_CONFLICT');
});
it('rejects loss of ownership before publication without writing project files',async()=>{
  const {importSpec}=await import('@/lib/research/portability/spec'),{compileProject}=await import('@/lib/research/generation/compile'),{publishGeneration}=await import('@/lib/research/generation/publish');
  const {spec}=await importSpec('project',fixtureSpec('mlp','tfjs')),generation=await compileProject(spec,'experiment','tfjs');
  controls.lock='blocked';await expect(publishGeneration(generation,spec)).rejects.toThrow('LOCK_LOST');expect(projects.loadSavedProjects().find(project=>project.id==='project')?.fileContents['src/runtime.mjs']).toBeUndefined();controls.lock='leader';
});
it('recovers an interrupted native continuation while retaining an intentionally paused segment',async()=>{
  const {generation,spec}=await setup();
  const base=observations(spec,generation.id);
  await repository.saveRun({...base,id:'paused',runtime:'native-pytorch',status:'running',finishedAt:null,environment:{segmentState:'paused'}});
  await repository.saveRun({...base,id:'executing',runtime:'native-pytorch',status:'running',finishedAt:null,environment:{segmentState:'executing'}});
  await repository.recoverInterruptedRuns('project');
  const runs=await repository.listRuns('project');
  expect(runs.find(run=>run.id==='paused')?.status).toBe('running');
  expect(runs.find(run=>run.id==='executing')?.status).toBe('execution_unknown');
});
it('publishes full figure datasets idempotently and preserves chart edits, deletion and concurrent drafts',async()=>{
  const {generation,spec}=await setup(),run=observations(spec,generation.id);await repository.saveRun(run);
  const {publishRunFigures}=await import('@/lib/research/figures/coordinator'),dashboard=await import('@/lib/dashboard-store');
  await publishRunFigures(spec,run);const original=dashboard.currentDashboardDocument('project')!;
  expect(original.pages[0].widgets).toHaveLength(2);
  const edited={...original,pages:original.pages.map(page=>({...page,widgets:page.widgets.map(widget=>({...widget,x:70,marks:{...widget.marks,title:'My chart',paletteId:'viridis'}}))}))};
  dashboard.publishDashboardDraft('project',edited);dashboard.saveDashboardDocument(edited,'project');await projects.flushPendingProjectWrites();
  await publishRunFigures(spec,run);const regenerated=dashboard.currentDashboardDocument('project')!;
  expect(regenerated.pages).toHaveLength(1);expect(regenerated.pages[0].widgets[0].marks.title).toBe('My chart');expect(regenerated.pages[0].widgets[0].x).toBe(70);
  const removed={...regenerated,pages:regenerated.pages.map(page=>({...page,widgets:page.widgets.slice(1)}))};
  dashboard.publishDashboardDraft('project',removed);dashboard.saveDashboardDocument(removed,'project');await projects.flushPendingProjectWrites();
  await publishRunFigures(spec,run);expect(dashboard.currentDashboardDocument('project')!.pages[0].widgets).toHaveLength(1);
  const baseline=dashboard.currentDashboardDocument('project')!,pending={...baseline,pages:baseline.pages.map(page=>({...page,name:'Unsaved title'}))};
  dashboard.publishDashboardDraft('project',pending);
  const merged=dashboard.acceptExternalDashboard('project',{...baseline,pages:[...baseline.pages,{...baseline.pages[0],id:'new-run-page',name:'New run'}]},baseline);
  expect(merged.pages[0].name).toBe('Unsaved title');expect(merged.pages).toHaveLength(2);
  await expect(repository.saveRun(run)).rejects.toThrow('immutable');
});
it('round-trips editable configuration, historical run specs, chart formatting and suppressions without AI',async()=>{
  const {generation,spec}=await setup(),run=observations(spec,generation.id);await repository.saveRun(run);
  const {publishRunFigures}=await import('@/lib/research/figures/coordinator'),dashboard=await import('@/lib/dashboard-store');
  await publishRunFigures(spec,run);const original=dashboard.currentDashboardDocument('project')!;
  const edited={...original,pages:original.pages.map(page=>({...page,name:'Saved research',widgets:page.widgets.slice(0,1).map(widget=>({...widget,x:100,marks:{...widget.marks,title:'Exported title'}}))}))};
  dashboard.publishDashboardDraft('project',edited);dashboard.saveDashboardDocument(edited,'project');await projects.flushPendingProjectWrites();
  const {newId}=await import('@/lib/research/hash');
  const newer=await repository.saveSpec({...spec,id:newId('spec'),revision:2,title:'New revision',hash:'',createdAt:2});
  const {exportResearchArchive}=await import('@/lib/research/portability/archive');const bytes=await exportResearchArchive(newer,generation);
  projects.ensureProject('imported','Imported research');projects.setActiveProjectId('imported');await projects.flushPendingProjectWrites();
  const {importResearchArchive}=await import('@/lib/research/portability/import'),imported=await importResearchArchive('imported',bytes);
  expect(imported.runs).toHaveLength(1);expect(imported.runs[0].environment.originalSpecHash).toBe(spec.hash);expect(imported.runs[0].specHash).not.toBe(imported.spec.hash);
  const restored=dashboard.currentDashboardDocument('imported')!;
  expect(restored.pages.at(-1)?.name).toBe('Saved research');expect(restored.pages.at(-1)?.widgets).toHaveLength(1);expect(restored.pages.at(-1)?.widgets[0].marks.title).toBe('Exported title');expect(restored.pages.at(-1)?.widgets[0].x).toBe(100);
});

it('runs durable figure jobs with no Research or Dashboard component mounted and restores explicit deletions',async()=>{
  const {generation,spec}=await setup(),run=observations(spec,generation.id);await repository.saveRun(run);
  const {researchFigureJob}=await import('@/lib/research/workflow');
  const ctx={job:{projectId:'project',input:{runId:run.id}},signal:new AbortController().signal,report:vi.fn()} as unknown as import('@/lib/jobs/types').JobContext;
  await researchFigureJob(ctx);
  const dashboard=await import('@/lib/dashboard-store'),original=dashboard.currentDashboardDocument('project')!;
  expect(original.pages[0].widgets).toHaveLength(2);expect((await repository.getSession(spec.sessionId)).state).toBe('results_ready');
  const removed={...original,pages:original.pages.map(page=>({...page,widgets:page.widgets.slice(1)}))};dashboard.publishDashboardDraft('project',removed);dashboard.saveDashboardDocument(removed,'project');await projects.flushPendingProjectWrites();
  const {restoreRunFigures}=await import('@/lib/research/figures/coordinator');await restoreRunFigures(spec,run);expect(dashboard.currentDashboardDocument('project')!.pages[0].widgets).toHaveLength(2);
});

it('retries restoration against fresh dashboard state when an autosave arrives during admission',async()=>{
  const {generation,spec}=await setup(),run=observations(spec,generation.id);await repository.saveRun(run);
  const {publishRunFigures,restoreRunFigures}=await import('@/lib/research/figures/coordinator'),dashboard=await import('@/lib/dashboard-store');
  await publishRunFigures(spec,run);
  const original=dashboard.currentDashboardDocument('project')!;
  const removed={...original,pages:original.pages.map(page=>({...page,widgets:page.widgets.slice(1)}))};
  dashboard.publishDashboardDraft('project',removed);dashboard.saveDashboardDocument(removed,'project');await projects.flushPendingProjectWrites();
  const commit=projects.commitProjectBatch;let raced=false;
  const spy=vi.spyOn(projects,'commitProjectBatch').mockImplementation(async(...args)=>{
    if(!raced){raced=true;const latest=dashboard.currentDashboardDocument('project')!;const edited={...latest,pages:latest.pages.map(page=>({...page,widgets:page.widgets.map(widget=>({...widget,marks:{...widget.marks,title:'Concurrent edit'}}))}))};dashboard.publishDashboardDraft('project',edited);dashboard.saveDashboardDocument(edited,'project');}
    return commit(...args);
  });
  try {await restoreRunFigures(spec,run);expect(raced).toBe(true);const restored=dashboard.currentDashboardDocument('project')!;expect(restored.pages[0].widgets).toHaveLength(2);expect(restored.pages[0].widgets.find(widget=>widget.id===removed.pages[0].widgets[0].id)?.marks.title).toBe('Concurrent edit');}
  finally{spy.mockRestore();}
});

it('compensates a failed folder publication and makes journal recovery idempotent',async()=>{
  const {importSpec}=await import('@/lib/research/portability/spec'),{compileProject}=await import('@/lib/research/generation/compile'),{publishGeneration,recoverPublication}=await import('@/lib/research/generation/publish');
  const {spec}=await importSpec('project',fixtureSpec('mlp','tfjs')),generation=await compileProject(spec,'experiment','tfjs');
  const blobs=new Map<string,Blob>([['README.md',new Blob(['User original README'])]]);let fail=true;
  function directory(prefix=''):FileSystemDirectoryHandle{return {kind:'directory',name:prefix,getDirectoryHandle:async(name:string)=>directory(prefix+name+'/'),getFileHandle:async(name:string,options?:{create?:boolean})=>{
    const path=prefix+name;if(!blobs.has(path)&&!options?.create)throw new DOMException('Missing','NotFoundError');
    return {getFile:async()=>new File([blobs.get(path)??new Blob()],name),createWritable:async()=>({write:async(value:string|Blob)=>{if(path==='src/runtime.mjs'&&fail){fail=false;throw new DOMException('Full disk','QuotaExceededError');}blobs.set(path,typeof value==='string'?new Blob([value]):value);},close:async()=>{}})};
  },removeEntry:async(name:string)=>{if(!blobs.delete(prefix+name))throw new DOMException('Missing','NotFoundError');}} as unknown as FileSystemDirectoryHandle;}
  controls.root=directory();await expect(publishGeneration(generation,spec,undefined,{'README.md':'replace'})).rejects.toThrow('Full disk');
  expect(await blobs.get('README.md')!.text()).toBe('User original README');expect(blobs.has('configs/effective.json')).toBe(false);
  const pending=(await repository.listGenerations('project')).find(item=>item.id===generation.id)!;expect(pending.status).toBe('rollback_required');
  await recoverPublication(pending);await recoverPublication(pending);expect(await blobs.get('README.md')!.text()).toBe('User original README');
});
it('deletes a research session and what only it owns, keeping papers another session still reads',async()=>{
  const {generation,spec,session}=await setup(),run=observations(spec,generation.id);await repository.saveRun(run);
  const sharedId=spec.sources[0].documentId;
  // A second session reading one of the same papers.
  const other=await repository.createSession('project','Other research');
  await repository.updateSession(other,{assignments:[{documentId:sharedId,role:'reference',parentId:null,included:true}]});
  expect((await repository.listSessions('project')).map(s=>s.id)).toContain(session.id);

  await repository.deleteResearchSession(session.id);

  expect((await repository.listSessions('project')).map(s=>s.id)).toEqual([other.id]);
  await expect(repository.getSession(session.id)).rejects.toThrow('removed');
  expect(await repository.listSpecs('project')).toEqual([]);
  expect(await repository.listGenerations('project')).toEqual([]);
  expect(await repository.listRuns('project')).toEqual([]);
  // The shared paper stays; papers only the deleted session used are gone.
  const left=(await repository.listDocuments('project')).map(d=>d.id);
  expect(left).toContain(sharedId);
  for(const source of spec.sources.filter(s=>s.documentId!==sharedId)) expect(left).not.toContain(source.documentId);
  // The project no longer lists the deleted research as lineage.
  const assets=projects.loadProject('project')!.assets;
  expect(assets[session.id]).toBeUndefined();
  expect(assets[spec.id]).toBeUndefined();
  expect(assets[generation.id]).toBeUndefined();
});
it('refuses to delete a research session without write ownership of the project',async()=>{
  const {session}=await setup();controls.lock='blocked';
  await expect(repository.deleteResearchSession(session.id)).rejects.toThrow('LOCK_LOST');
  controls.lock='leader';
  expect((await repository.listSessions('project')).map(s=>s.id)).toContain(session.id);
});

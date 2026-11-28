import {getBoxPlayerRunView,submitBoxPlayerReplaceRequest} from '../service'
import {afterEach,expect,it,setSystemTime} from 'bun:test'
import {MockLanguageModelV3} from 'ai/test'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {openHost,closeHost,getBoxPlayerRepository,saveDriveTarget,LAST_SWEEP_SETTING} from '../host'
import {tick,stopBoxPlayerHost,createAccountContextResolver} from '../engine'
import {bindBoxPlayerRuntime,unbindBoxPlayerRuntime} from '../runtimeBindings'
import {queueTrackingInitialization} from '../upstream/commands'
import {FakeStorageExecutor} from '../upstream/fakes'
import type {MediaTitle,TrackedSeason} from '../upstream/domain'

let directory:string|undefined
const title:MediaTitle={id:'synthetic-title',tmdbId:42,type:'tv',title:'Show',originalTitle:'Show',aliases:[],year:2026}
const season:TrackedSeason={id:'synthetic-season',mediaTitleId:title.id,seasonNumber:1,status:'active',qualityPreference:'4K',storageDirectoryId:'show-s1',totalEpisodes:2,latestAiredEpisode:1,latestAiredSource:'metadata'}
const config={model:null,boxplayerApiBaseURL:'https://synthetic.invalid'}
afterEach(()=>{stopBoxPlayerHost();unbindBoxPlayerRuntime();closeHost();setSystemTime();if(directory)rmSync(directory,{recursive:true,force:true});directory=undefined})
async function setup(){directory=mkdtempSync(join(tmpdir(),'boxplayer-engine-'));await openHost(join(directory,'boxplayer.db'));const target=await saveDriveTarget({platform:'quark',userId:'synthetic-a',driveId:'drive-a',folderId:'folder-a'});await queueTrackingInitialization({title,season,keyword:'Show',repository:getBoxPlayerRepository(),connectedStorageId:target.id,createWorkflowRunId:()=> 'synthetic-run'});return target}
it('runs the original host, worker and AI tool loop against native SQLite with private injected ports',async()=>{
 const target=await setup();let resolved='';let modelCalls=0;let resourceCalls=0
 const storage=new FakeStorageExecutor()
 const model=new MockLanguageModelV3({doGenerate:async()=>{
  modelCalls++
  return {content:[{type:'tool-call' as const,toolCallId:'no-coverage',toolName:'reportNoCoverage',input:JSON.stringify({reason:'Synthetic fixture has no resources'})}],finishReason:{unified:'tool-calls' as const,raw:'tool-calls'},usage:{inputTokens:{total:0,noCache:0,cacheRead:0,cacheWrite:0},outputTokens:{total:0,text:0,reasoning:0}},warnings:[]}
 }})
 bindBoxPlayerRuntime({requestConfig:async()=>config,resolveStorage:entry=>{resolved=entry.id;return storage},requestResource:async()=>{resourceCalls++;return {ok:true,status:200,data:{code:0,data:{results:{}}}}},createModel:()=>model})
 const context=await createAccountContextResolver(config)('acct_default',target.id)
 expect(context.storageParentDirectoryId).toBe('folder-a')
 await tick()
 expect(resolved).toBe(target.id);expect(resourceCalls).toBeGreaterThan(0);expect(modelCalls).toBeGreaterThan(0)
 const snapshot=await getBoxPlayerRepository().getWorkflowRunSnapshot('synthetic-run')
 expect(snapshot!.workflowRun.status).toBe('no_coverage')
 expect(snapshot!.notifications.length).toBeGreaterThan(0)
 expect(snapshot!.episodes.every(episode=>!episode.obtained)).toBe(true)
 expect((await getBoxPlayerRunView('synthetic-run'))?.target.fetchSubtitles).toBe(false)
 await getBoxPlayerRepository().appendAgentStep('synthetic-run',{ordinal:99,toolName:'viewSubtitleSnapshot',args:{},activity:'fixture',phase:'pick',at:new Date().toISOString()})
 expect((await getBoxPlayerRunView('synthetic-run'))?.target.fetchSubtitles).toBe(true)
},20000)
it('leaves queued tasks untouched while native runtime ports are unbound',async()=>{
 await setup();await tick()
 expect((await getBoxPlayerRepository().getWorkflowRunSnapshot('synthetic-run'))!.workflowRun.status).toBe('queued')
})
it('catches up missed patrol slots once, retains claims across restart, and runs the next day',async()=>{
 setSystemTime(new Date('2026-11-15T01:00:00Z')) // 09:00 Beijing, both slots already missed.
 directory=mkdtempSync(join(tmpdir(),'boxplayer-patrol-'))
 const database=join(directory,'boxplayer.db')
 await openHost(database)
 let externalCalls=0
 bindBoxPlayerRuntime({requestConfig:async()=>({...config,patrolTimes:'06:00,08:00'}),resolveStorage:()=>{externalCalls++;throw Error('No drive expected')},requestResource:async()=>{externalCalls++;throw Error('No external search expected')},createModel:()=>{externalCalls++;throw Error('No model expected')}})
 await tick()
 const first=await getBoxPlayerRepository().getSetting(LAST_SWEEP_SETTING)
 expect(first).toBe('2026-11-15T01:00:00.000Z')
 setSystemTime(new Date('2026-11-15T02:00:00Z'))
 await tick()
 expect(await getBoxPlayerRepository().getSetting(LAST_SWEEP_SETTING)).toBe(first)
 closeHost();await openHost(database)
 setSystemTime(new Date('2026-11-15T03:00:00Z'))
 await tick()
 expect(await getBoxPlayerRepository().getSetting(LAST_SWEEP_SETTING)).toBe(first)
 setSystemTime(new Date('2026-11-16T01:00:00Z'))
 await tick()
 expect(await getBoxPlayerRepository().getSetting(LAST_SWEEP_SETTING)).toBe('2026-11-16T01:00:00.000Z')
 expect(externalCalls).toBe(0)
})

it('honors an explicit task subtitle opt-out even when automatic subtitles are enabled globally',async()=>{
 const target=await setup();const storage=new FakeStorageExecutor()
 bindBoxPlayerRuntime({requestConfig:async()=>config,resolveStorage:()=>storage,requestResource:async()=>({ok:true,status:200,data:{}})})
 await saveDriveTarget({...target,fetchSubtitles:false})
 expect((await createAccountContextResolver({...config,assrtToken:'synthetic-test'})('acct_default',target.id)).assrtToken).toBeUndefined()
 await saveDriveTarget({...target,fetchSubtitles:true})
 expect((await createAccountContextResolver({...config,assrtToken:'synthetic-test'})('acct_default',target.id)).assrtToken).toBe('synthetic-test')
})

it('rejects subtitle-only work before accessing a repository or queuing any replacement',async()=>{
 for(const body of ['仅补外挂中文字幕，不更换现有视频','only download subtitles; keep the original video']){
  await expect(submitBoxPlayerReplaceRequest({titleKey:'tmdb_movie_42',body})).rejects.toThrow('SUBTITLE_ONLY_UNSUPPORTED')
 }
})

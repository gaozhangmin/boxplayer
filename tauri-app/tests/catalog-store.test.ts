const finishMediaIndex = vi.hoisted(() => vi.fn(async () => {}))
vi.mock('@/features/media/sourceMediaIndex',async importOriginal=>({...await importOriginal<any>(),createSourceMediaIndex:()=>({append:vi.fn(async()=>{}),finish:finishMediaIndex}),removeSourceMedia:vi.fn(async()=>{})}))
import {beforeEach,expect,it,vi} from 'vitest'
import {createPinia,setActivePinia} from 'pinia'
import {SCAN_FLUSH_INTERVAL_MS,useVideoCatalog,type VideoItem} from '@/features/library/catalog'
import {useSettingsStore} from '@/stores/settings'
import {nativeCall,localList,localSources} from '@/platform/native'
import {accountsList} from '@/features/sources/transport'
import {useFileSourcesStore} from '@/stores/fileSources'
const state=vi.hoisted(()=>({remoteList:vi.fn(),leases:new Map<string,any>(),nativeAccount:undefined as any,snapshot:{schemaVersion:1,revision:0,items:[] as any[],playlists:{} as Record<string,string[]>,series:{}}}))
vi.mock('@/platform/native',()=>({isNative:()=>true,nativeCall:vi.fn(async(command:string,args:any)=>{if(command==='catalog_load')return structuredClone(state.snapshot);if(command==='catalog_save'){state.snapshot={...structuredClone(args.catalog),revision:state.snapshot.revision+1};return structuredClone(state.snapshot)}return undefined}),localList:vi.fn(),localSources:vi.fn(async()=>[])}))
vi.mock('@/features/sources/drivers',()=>({driver:()=>({list:state.remoteList})}))
vi.mock('@/features/sources/transport',()=>({accountsList:vi.fn(async()=>[]),json:vi.fn(),request:vi.fn(),endpoint:vi.fn()}))
const video=(id:string,patch:Partial<VideoItem>={}):VideoItem=>({id:JSON.stringify(['s',id]),sourceId:'s',fileId:id,fileName:id,name:id,type:'movie',local:true,addedAt:'2026',genres:[],size:0,...patch})
beforeEach(()=>{const values=new Map<string,string>();vi.stubGlobal('localStorage',{getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>values.set(key,value)});setActivePinia(createPinia());state.snapshot={schemaVersion:1,revision:0,items:[],playlists:{},series:{}};vi.clearAllMocks();vi.mocked(localSources).mockReset().mockResolvedValue([]);vi.mocked(localList).mockReset();vi.mocked(accountsList).mockReset().mockResolvedValue([]);state.remoteList.mockReset();state.leases.clear();state.nativeAccount=undefined;vi.mocked(nativeCall).mockImplementation(async(command,args:any)=>{
 if(command==='catalog_scan_begin'){const token='scan-'+state.leases.size;state.leases.set(token,{phase:'active',account:args.expectedAccount});return token}
 if(command==='catalog_scan_cancel'){const lease=state.leases.get(args.token);if(lease.phase==='active')lease.phase='cancelled';return {phase:lease.phase}}
 if(command==='catalog_load')return args?.knownRevision===state.snapshot.revision?null:structuredClone(state.snapshot)
 if(command==='catalog_save'||command==='catalog_scan_commit'){
  if(command==='catalog_scan_commit'){const lease=state.leases.get(args.token);if(lease.phase!=='active')throw {code:'CATALOG_SCAN_CLOSED'};if(state.nativeAccount&&JSON.stringify(lease.account)!==JSON.stringify(state.nativeAccount))throw Error('native account identity changed')}
  if(args.expectedRevision!==state.snapshot.revision)throw {code:'CATALOG_CONFLICT'}
  state.snapshot={...structuredClone(args.catalog),revision:state.snapshot.revision+1}
  if(command==='catalog_scan_commit'&&args.complete)state.leases.get(args.token).phase='committed'
  return structuredClone(state.snapshot)
 }
 if(command==='catalog_scan_commit_batch'){
  const lease=state.leases.get(args.token);if(lease.phase!=='active')throw {code:'CATALOG_SCAN_CLOSED'};if(state.nativeAccount&&JSON.stringify(lease.account)!==JSON.stringify(state.nativeAccount))throw Error('native account identity changed')
  if(args.expectedRevision!==state.snapshot.revision)throw {code:'CATALOG_CONFLICT'}
  const items=structuredClone(state.snapshot.items)
  const index=new Map(items.map((item:any,i:number)=>[item.id,i]))
  for(const item of args.items){const pos=index.get(item.id);if(pos!==undefined)items[pos]=structuredClone(item);else{index.set(item.id,items.length);items.push(structuredClone(item))}}
  state.snapshot={...state.snapshot,items,revision:state.snapshot.revision+1}
  return {revision:state.snapshot.revision}
 }
 if(command==='catalog_metadata')return {code:404}
})})
it('reuses the directory catalog until a native writer advances its revision', async () => {
 const original = video('original')
 state.snapshot = {...state.snapshot, revision: 17, items: [original]}
 const catalog = useVideoCatalog()
 await catalog.refreshIfChanged()
 const first = catalog.data
 expect(nativeCall).toHaveBeenLastCalledWith('catalog_load')

 await catalog.refreshIfChanged()
 expect(nativeCall).toHaveBeenLastCalledWith('catalog_load', {knownRevision: 17})
 expect(catalog.data).toBe(first)

 state.snapshot = {...state.snapshot, revision: 18, items: [video('changed')]}
 await catalog.refreshIfChanged()
 expect(catalog.data.revision).toBe(18)
 expect(catalog.items[0]?.fileId).toBe('changed')

 await catalog.load()
 expect(nativeCall).toHaveBeenLastCalledWith('catalog_load')
})

it('keeps the current directory snapshot across a failed refresh and permits a retry', async () => {
 state.snapshot = {...state.snapshot, revision: 17, items: [video('original')]}
 const catalog = useVideoCatalog()
 await catalog.load()
 const first = catalog.data
 vi.mocked(nativeCall).mockRejectedValueOnce(new Error('read failed'))
 await catalog.refreshIfChanged()
 expect(catalog.data).toBe(first)
 expect(catalog.error).toBe('read failed')
 expect(catalog.loading).toBe(false)
 await catalog.refreshIfChanged()
 expect(catalog.data).toBe(first)
 expect(catalog.error).toBe('')
})

it('finishes a directory refresh superseded by a successful catalog write', async () => {
 const original = video('original')
 state.snapshot = {...state.snapshot, revision: 17, items: [original]}
 const catalog = useVideoCatalog()
 await catalog.load()
 let complete!: (value: null) => void
 vi.mocked(nativeCall).mockImplementationOnce(() => new Promise(resolve => {complete = resolve}))
 const refresh = catalog.refreshIfChanged()
 await catalog.patch(original.id, {watched: true})
 complete(null)
 await refresh
 expect(catalog.loading).toBe(false)
 expect(catalog.data.revision).toBe(18)
 expect(catalog.items[0]?.watched).toBe(true)
})

it('preserves media covered by another root when removing a folder favorite',async()=>{
 const covered=video('covered',{folderPath:'shows/one',folderAncestors:['','shows'],catalogRoots:['','shows']})
 const exclusive=video('exclusive',{folderPath:'shows/two',folderAncestors:['shows'],catalogRoots:['shows']})
 state.snapshot.items=[covered,exclusive];state.snapshot.playlists={mix:[covered.id,exclusive.id]}
 const catalog=useVideoCatalog();await catalog.load();await catalog.removeFolder('s','shows')
 expect(catalog.items.map(item=>item.id)).toEqual([covered.id]);expect(catalog.data.playlists.mix).toEqual([covered.id]);expect(catalog.items[0]!.catalogRoots).toEqual([''])
})
it('opens an exact mixed-source queue and preserves each account identity',async()=>{
 const catalog=useVideoCatalog();const first=video('local'),remote=video('remote',{sourceId:'other',local:false})
 await catalog.playMany([first,remote],'loop')
 expect(nativeCall).toHaveBeenLastCalledWith('player_open_catalog_queue',{entries:[{sourceId:'s',fileId:'local',title:'local',local:true},{sourceId:'other',fileId:'remote',title:'remote',local:false}],index:0,loopPlayback:true})
})
it('passes the selected server resume position through the catalog queue', async () => {
 const first = video('local')
 const selected = video('episode', {
  sourceId: 'server', local: false, serverResume: { position: 15.321, duration: 60 },
 })
 await useVideoCatalog().play(selected, [first, selected])
 expect(nativeCall).toHaveBeenLastCalledWith('player_open_catalog_queue', {
  entries: [
   { sourceId: 's', fileId: 'local', title: 'local', local: true },
   { sourceId: 'server', fileId: 'episode', title: 'episode', local: false, serverResume: { position: 15.321, duration: 60 } },
  ],
  index: 1,
  loopPlayback: false,
 })
})
it('skips newly discovered extras while preserving existing catalog memberships',async()=>{
 vi.mocked(localSources).mockResolvedValue([{id:'s',name:'Synthetic',path:'/synthetic'}])
 const row=(path:string,isDirectory=false)=>({
  id:path,name:path.split('/').at(-1)!,relativePath:path,isDirectory,playable:!isDirectory,size:1,modified:0,
 })
 vi.mocked(localList).mockImplementation(async(sourceId,relativePath='')=>({
  sourceId,relativePath,parentPath:null,
  entries:relativePath==='Extras'?[row('Extras/Old.mp4'),row('Extras/New.mp4')]:
   [row('Film.mkv'),row('Film-trailer.mp4'),row('Extras',true)],
 }))
 const old=video('Extras/Old.mp4',{catalogRoots:[''],folderPath:'Extras',progress:83})
 state.snapshot.items=[old]
 state.snapshot.playlists={mix:[old.id]}
 const catalog=useVideoCatalog()
 await catalog.scan('s')
 expect(catalog.items.map(item=>item.fileId).sort()).toEqual(['Extras/Old.mp4','Film.mkv'])
 expect(catalog.items.find(item=>item.id===old.id)?.progress).toBe(83)
 expect(catalog.data.playlists.mix).toEqual([old.id])
})
it('skips newly discovered disc extras and preserves previously saved media and playlists', async () => {
 const movie='Library/Disc Movie'
 const disc=movie+'/VIDEO_TS'
 const extras=movie+'/Interviews'
 const part=disc+'/VTS_01_1.VOB'
 const oldPath=extras+'/Previously indexed.mp4'
 const row=(path:string,isDirectory=false,playable=!isDirectory)=>({
  id:path,name:path.split('/').at(-1)!,relativePath:path,isDirectory,playable,size:1,modified:0,
 })
 const listing:Record<string,ReturnType<typeof row>[]>={
  [movie]:[row(disc,true),row(extras,true),row(movie+'/Disc Movie-trailer.mp4')],
  [disc]:[row(disc+'/VIDEO_TS.IFO',false,false),row(part)],
  [extras]:[row(oldPath),row(extras+'/New interview.mp4')],
 }
 vi.mocked(localSources).mockResolvedValue([{id:'s',name:'Synthetic',path:'/synthetic'}])
 vi.mocked(localList).mockImplementation(async(sourceId,relativePath='')=>({
  sourceId,relativePath,parentPath:null,entries:listing[relativePath]??[],
 }))
 const old=video(oldPath,{catalogRoots:[movie],folderPath:extras,progress:83})
 state.snapshot.items=[old]
 state.snapshot.playlists={mix:[old.id]}
 const catalog=useVideoCatalog()
 await catalog.scan('s',movie)
 expect(catalog.items.map(item=>item.fileId).sort()).toEqual([oldPath,part])
 expect(catalog.items.find(item=>item.id===old.id)?.progress).toBe(83)
 expect(catalog.data.playlists.mix).toEqual([old.id])
})
it('records progress for matching native local identity only',async()=>{
 const first=video('hash',{fileId:'folder/movie.mkv'});state.snapshot.items=[first];const catalog=useVideoCatalog();await catalog.load()
 await catalog.recordProgress({sourceId:'s',itemId:'hash',sessionId:'p',state:'paused',position:50,duration:100} as any)
 expect(catalog.items[0]).toMatchObject({progress:50,watched:undefined})
 await catalog.recordProgress({sourceId:'another',itemId:'hash',sessionId:'q',state:'ended',position:100,duration:100} as any)
 expect(catalog.items[0]!.progress).toBe(50)
})

it('cancels a scan while listing is in flight without scraping or saving stale results',async()=>{
 const {localList,localSources}=await import('@/platform/native')
 vi.mocked(localSources).mockResolvedValue([{id:'s',name:'Synthetic',path:'/synthetic'}])
 let finish!:(value:any)=>void
 vi.mocked(localList).mockImplementation(()=>new Promise(resolve=>{finish=resolve}))
 const catalog=useVideoCatalog(),work=catalog.scan('s')
 for(let n=0;n<20&&!finish;n++)await Promise.resolve()
 expect(finish).toBeTypeOf('function')
 catalog.cancelScan()
 finish({entries:[{id:'file',name:'Movie.mkv',relativePath:'Movie.mkv',isDirectory:false,playable:true,size:1}]})
 await work
 expect(vi.mocked(nativeCall).mock.calls.filter(([command])=>command==='catalog_metadata'||command==='catalog_save'||command==='catalog_scan_commit'||command==='catalog_scan_commit_batch')).toEqual([])
 expect(catalog.scanning).toBe(false)
})

it('does not persist a completed scan cancelled while its final source refresh is pending',async()=>{
 const {localList,localSources}=await import('@/platform/native')
 const folders=[{id:'s',name:'Synthetic',path:'/synthetic'}]
 let finish!:(value:any)=>void
 vi.mocked(localSources).mockResolvedValueOnce(folders).mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve}))
 vi.mocked(localList).mockResolvedValue({sourceId:'s',relativePath:'',parentPath:null,entries:[]})
 const catalog=useVideoCatalog(),work=catalog.scan('s')
 for(let n=0;n<30&&!finish;n++)await Promise.resolve()
 expect(finish).toBeTypeOf('function');catalog.cancelScan();finish(folders);await work
 expect(vi.mocked(nativeCall).mock.calls.filter(([command])=>command==='catalog_scan_commit'||command==='catalog_scan_commit_batch')).toEqual([])
})

it('incremental rescans deduplicate file identity and preserve user progress, ratings and manual metadata',async()=>{
 const {localList,localSources}=await import('@/platform/native')
 vi.mocked(localSources).mockResolvedValue([{id:'s',name:'Synthetic',path:'/synthetic'}])
 const existing=video('file',{fileId:'Movie.mkv',name:'Edited title',metadataSource:'manual',watched:true,favorite:true,progress:61,personalRating:8,catalogRoots:[''],folderPath:'',folderAncestors:['']})
 state.snapshot.items=[existing];state.snapshot.playlists={mix:[existing.id]}
 vi.mocked(localList).mockResolvedValue({sourceId:'s',relativePath:'',parentPath:null,entries:[{id:'file',name:'Movie.mkv',relativePath:'Movie.mkv',isDirectory:false,playable:true,size:42,modified:0}]})
 const catalog=useVideoCatalog();await catalog.scan('s');await catalog.scan('s')
 expect(catalog.items).toHaveLength(1)
 expect(catalog.items[0]).toMatchObject({id:existing.id,name:'Edited title',metadataSource:'manual',progress:61,watched:true,favorite:true,personalRating:8,size:42,catalogRoots:['']})
 expect(catalog.data.playlists.mix).toEqual([existing.id])
})

it('complete rescans remove missing files only from the scanned root and clean memberships',async()=>{
 const {localList,localSources}=await import('@/platform/native');vi.mocked(localSources).mockResolvedValue([{id:'s',name:'Synthetic',path:'/synthetic'}]);vi.mocked(localList).mockResolvedValue({sourceId:'s',relativePath:'folder',parentPath:'',entries:[]})
 const exclusive=video('deleted',{catalogRoots:['folder']}),shared=video('shared',{catalogRoots:['folder','other']}),untouched=video('untouched',{catalogRoots:['other']})
 state.snapshot.items=[exclusive,shared,untouched];state.snapshot.playlists={mix:[exclusive.id,shared.id]};const catalog=useVideoCatalog();await catalog.scan('s','folder')
 expect(catalog.items.map(item=>item.id)).toEqual([shared.id,untouched.id]);expect(catalog.items[0]!.catalogRoots).toEqual(['other']);expect(catalog.data.playlists.mix).toEqual([shared.id])
})
it('listing errors never replace the last successful catalog',async()=>{
 const {localList,localSources}=await import('@/platform/native');vi.mocked(localSources).mockResolvedValue([{id:'s',name:'Synthetic',path:'/synthetic'}]);vi.mocked(localList).mockRejectedValue(Error('page failed'));state.snapshot.items=[video('kept')]
 const catalog=useVideoCatalog();await expect(catalog.scan('s')).rejects.toThrow('page failed');expect(state.snapshot.items).toHaveLength(1);expect(vi.mocked(nativeCall).mock.calls.some(([command])=>command==='catalog_save'||command==='catalog_scan_commit'||command==='catalog_scan_commit_batch')).toBe(false)
 expect(catalog.error).toBe('page failed');await catalog.load();expect(catalog.error).toBe('');expect(catalog.items).toHaveLength(1);expect(catalog.items[0]).toMatchObject({sourceId:'s',fileId:'kept'})
})
it('incremental scans reuse successful metadata for unchanged files',async()=>{
 const {localList,localSources}=await import('@/platform/native');vi.mocked(localSources).mockResolvedValue([{id:'s',name:'Synthetic',path:'/synthetic'}]);const item=video('unchanged',{fileId:'Movie.mkv',fileName:'Movie.mkv',size:42,metadataSource:'tmdb'});state.snapshot.items=[item];vi.mocked(localList).mockResolvedValue({sourceId:'s',relativePath:'',parentPath:null,entries:[{id:'unchanged',name:'Movie.mkv',relativePath:'Movie.mkv',isDirectory:false,playable:true,size:42,modified:0}]});await useVideoCatalog().scan('s');expect(vi.mocked(nativeCall).mock.calls.filter(([command])=>command==='catalog_metadata')).toEqual([]);expect(state.snapshot.items[0].metadataSource).toBe('tmdb')
})
it('never writes non-finite native progress values',async()=>{state.snapshot.items=[video('hash')];const catalog=useVideoCatalog();await catalog.load();await catalog.recordProgress({sourceId:'s',itemId:'hash',sessionId:'p',state:'paused',position:Number.NaN,duration:100} as any);expect(vi.mocked(nativeCall).mock.calls.some(([command])=>command==='catalog_save'||command==='catalog_scan_commit')).toBe(false)})
it('scrapes actual season and episode details in one TV request while preserving expected coverage and cast',async()=>{
 const {localList,localSources}=await import('@/platform/native');vi.mocked(localSources).mockResolvedValue([{id:'s',name:'Synthetic',path:'/synthetic'}]);vi.mocked(localList).mockResolvedValue({sourceId:'s',relativePath:'',parentPath:null,entries:[{id:'episode1',name:'Show.S01E01.mkv',relativePath:'Show.S01E01.mkv',isDirectory:false,playable:true,size:42,modified:0},{id:'episode2',name:'Show.S01E02.mkv',relativePath:'Show.S01E02.mkv',isDirectory:false,playable:true,size:43,modified:0}]})
 const original=vi.mocked(nativeCall).getMockImplementation()!
 vi.mocked(nativeCall).mockImplementation(async(command,args:any)=>{if(command!=='catalog_metadata')return original(command,args);return {data:{tv:{id:42,name:'Show',external_ids:{tvdb_id:81189},seasons:[{season_number:1,episode_count:10}],credits:{cast:[{name:'Actor'}]}},current_season:{id:10,season_number:1,name:'Season One',episodes:[{id:101,episode_number:1,name:'Episode One',runtime:45},{id:102,episode_number:2,name:'Actual Episode',runtime:50,still_path:'/still.jpg'}]}}}})
 const catalog=useVideoCatalog();await catalog.scan('s')
 expect(vi.mocked(nativeCall).mock.calls.filter(([c])=>c==='catalog_metadata')).toHaveLength(1)
 expect(catalog.items[1]).toMatchObject({type:'tv',tmdbId:42,communityTvdbId:'81189',seasonNumber:1,episodeNumber:2,duration:3000,originalMetadata:{credits:{cast:[{name:'Actor'}]},expectedSeasons:[{seasonNumber:1,episodeCount:10}],seasons:[{seasonNumber:1,episodes:[{episodeNumber:2,name:'Actual Episode'}]}]}})
})

it('reuses the initial catalog snapshot while allowing explicit refresh and failed-load retry',async()=>{
 const catalog=useVideoCatalog()
 await Promise.all([catalog.ensureLoaded(),catalog.ensureLoaded()]);await catalog.ensureLoaded()
 expect(vi.mocked(nativeCall).mock.calls.filter(([command])=>command==='catalog_load')).toHaveLength(1)
 await catalog.load();expect(vi.mocked(nativeCall).mock.calls.filter(([command])=>command==='catalog_load')).toHaveLength(2)
 setActivePinia(createPinia());const retry=useVideoCatalog()
 vi.mocked(nativeCall).mockRejectedValueOnce(new Error('offline'));await retry.ensureLoaded();expect(retry.error).toBe('offline')
 await retry.ensureLoaded();expect(retry.error).toBe('');expect(vi.mocked(nativeCall).mock.calls.filter(([command])=>command==='catalog_load')).toHaveLength(4)
})

const deferred=<T=any>()=>{let resolve!:(value:T)=>void,reject!:(reason:unknown)=>void;const promise=new Promise<T>((yes,no)=>{resolve=yes;reject=no});return {promise,resolve,reject}}
const waitFor=async(check:()=>boolean)=>{for(let n=0;n<300&&!check();n++)await Promise.resolve();expect(check()).toBe(true)}
const entry=(id:string)=>({id,name:id+'.mkv',isDirectory:false,playable:true,size:42})
const cloud={id:'s',providerId:'115' as const,name:'Synthetic cloud',baseUrl:'',userId:'fixture-user',authOrigins:[]}

it('reconciles early batches and skips children when a later page reports .nomedia', async () => {
 vi.mocked(accountsList).mockResolvedValue([cloud])
 const folder=(id:string)=>({id,name:id,isDirectory:true,playable:false,size:0})
 state.snapshot.items=[video('shared',{folderPath:'excluded',folderAncestors:['root','excluded'],catalogRoots:['root','other']})]
 state.remoteList.mockImplementation(async(_account,parent,cursor)=>{
  if(parent==='root')return {entries:[folder('excluded'),folder('visible')]}
  if(parent==='visible')return {entries:[entry('Keep')]}
  if(parent==='excluded'&&!cursor)return {entries:[entry('Early'),folder('do-not-read')],nextCursor:'marked'}
  if(parent==='excluded')return {entries:[{...entry('marker'),name:'.nomedia',playable:false}]}
  throw Error('entered an excluded directory')
 })
 const catalog=useVideoCatalog()
 await catalog.scan('s','root')
 expect(catalog.items.map(item=>item.fileId)).toEqual(['shared','Keep'])
 expect(catalog.items[0]?.catalogRoots).toEqual(['other'])
 expect(state.snapshot.items.map(item=>item.fileId)).toEqual(['shared','Keep'])
})

it('persists and publishes completed batches while the next cloud page is still pending',async()=>{
 vi.mocked(accountsList).mockResolvedValue([cloud]);const next=deferred();let pending=false
 state.remoteList.mockImplementation(async(_account,parent,cursor)=>{if(cursor){pending=true;return next.promise}return {entries:Array.from({length:40},(_,n)=>entry('Movie'+n)),nextCursor:'held-page'}})
 const missing=video('missing',{catalogRoots:['root']});state.snapshot.items=[missing];state.snapshot.playlists={mix:[missing.id]}
 const catalog=useVideoCatalog(),work=catalog.scan('s','root')
 try{await waitFor(()=>pending)
  expect(catalog.scanning).toBe(true);expect(catalog.scanCount).toBe(40)
  expect(state.snapshot.items).toHaveLength(41);expect(catalog.items).toHaveLength(41)
  expect(catalog.data.revision).toBe(state.snapshot.revision)
  expect(state.snapshot.playlists.mix).toEqual([missing.id])
  expect(vi.mocked(finishMediaIndex)).not.toHaveBeenCalled()
  expect(vi.mocked(nativeCall).mock.calls.filter(([cmd])=>cmd==='catalog_scan_commit'||cmd==='catalog_scan_commit_batch')).toHaveLength(3) // first + 32 + page tail
 }finally{catalog.cancelScan();next.resolve({entries:[]});await work}
 expect(catalog.items).toHaveLength(41)
})

it.each(['cancel','fail'] as const)('%s after a committed batch preserves old memberships and new results',async mode=>{
 vi.mocked(accountsList).mockResolvedValue([cloud]);const next=deferred();let pending=false
 state.remoteList.mockImplementation(async(_a,_p,cursor)=>cursor?(pending=true,next.promise):{entries:[entry('Found')],nextCursor:'held'})
 const missing=video('missing',{catalogRoots:['root']});state.snapshot.items=[missing];state.snapshot.playlists={mix:[missing.id]}
 const catalog=useVideoCatalog(),work=catalog.scan('s','root');const result=work.then(()=>undefined,e=>e)
 await waitFor(()=>pending)
 if(mode==='cancel'){catalog.cancelScan();next.resolve({entries:[entry('Late')]})}else next.reject(Error('second page offline'))
 const failure=await result
 if(mode==='fail')expect(failure.message).toBe('second page offline')
 expect(catalog.items.map(i=>i.fileName)).toEqual(['missing','Found.mkv'])
 expect(state.snapshot.items.map(i=>i.id)).toEqual(catalog.items.map(i=>i.id))
 expect(state.snapshot.playlists.mix).toEqual([missing.id]);expect(finishMediaIndex).not.toHaveBeenCalled()
})

it('keeps first-page results visible while a later metadata request is pending',async()=>{
 vi.mocked(accountsList).mockResolvedValue([cloud]);state.remoteList.mockResolvedValue({entries:[entry('First'),entry('Second')]})
 const meta=deferred();const original=vi.mocked(nativeCall).getMockImplementation()!;let waiting=false
 vi.mocked(nativeCall).mockImplementation(async(command,args:any)=>{if(command==='catalog_metadata'&&args.query==='second'){waiting=true;return meta.promise}return original(command,args)})
 const catalog=useVideoCatalog(),work=catalog.scan('s')
 try{await waitFor(()=>waiting);expect(catalog.scanning).toBe(true);expect(catalog.items.map(i=>i.fileName)).toEqual(['First.mkv']);expect(state.snapshot.items).toHaveLength(1)}finally{catalog.cancelScan();meta.resolve({code:404});await work}
})

it('rebases conflict retries against concurrent edits without mutating captured candidates',async()=>{
 vi.mocked(accountsList).mockResolvedValue([cloud]);const page=deferred();let waiting=false
 state.remoteList.mockImplementation(()=>{waiting=true;return page.promise})
 const existing=video('Movie',{local:false,size:42,metadataSource:'tmdb',name:'Old title',catalogRoots:['root']})
 state.snapshot.items=[existing];const original=vi.mocked(nativeCall).getMockImplementation()!;let conflict=true
 vi.mocked(nativeCall).mockImplementation(async(command,args:any)=>{
  if((command==='catalog_scan_commit'||command==='catalog_scan_commit_batch')&&conflict){conflict=false;state.snapshot.items[0]={...state.snapshot.items[0],name:'User title',metadataSource:'manual',favorite:false,progress:77,watched:false,personalRating:9,continueHidden:true,continueAdded:false,tracks:{audio:{ordinal:2}},catalogRoots:['root','other']};state.snapshot.revision++;throw {code:'CATALOG_CONFLICT'}}
  return original(command,args)
 })
 const catalog=useVideoCatalog(),work=catalog.scan('s','root');await waitFor(()=>waiting)
 page.resolve({entries:[entry('Movie')]});await work
 expect(catalog.items[0]).toMatchObject({name:'User title',metadataSource:'manual',favorite:false,progress:77,watched:false,personalRating:9,continueHidden:true,continueAdded:false,tracks:{audio:{ordinal:2}},catalogRoots:['root','other']})
 expect(state.snapshot.items[0]).toMatchObject({name:'User title',progress:77})
})

it('completion only prunes unchanged initial members of this root, retaining concurrent edits, additions and other roots',async()=>{
 vi.mocked(accountsList).mockResolvedValue([cloud]);const page=deferred();let waiting=false
 state.remoteList.mockImplementation(()=>{waiting=true;return page.promise})
 const missing=video('missing',{catalogRoots:['root']}),shared=video('shared',{catalogRoots:['root','other']}),edited=video('edited',{catalogRoots:['root']}),other=video('other',{sourceId:'another',catalogRoots:['root']})
 state.snapshot.items=[missing,shared,edited,other];state.snapshot.playlists={mix:[missing.id,shared.id,edited.id]}
 const catalog=useVideoCatalog(),work=catalog.scan('s','root');await waitFor(()=>waiting)
 await catalog.patch(edited.id,{name:'Edited during scan',metadataSource:'manual',progress:51})
 const added=video('new-user-item',{catalogRoots:['root']});await catalog.update(draft=>{draft.items.push(added);draft.series.new=[edited.id,added.id]})
 page.resolve({entries:[]});await work
 expect(catalog.items.map(i=>i.id)).toEqual([shared.id,edited.id,other.id,added.id])
 expect(catalog.items[0]!.catalogRoots).toEqual(['other'])
 expect(catalog.data.playlists.mix).toEqual([shared.id,edited.id]);expect(catalog.data.series.new).toEqual([edited.id,added.id])
})

it('captures only the scanned source when a catalog includes other sources', async () => {
 const owned = video('old', {catalogRoots: ['']})
 const foreign = video('other', {
  id: JSON.stringify(['other-source', 'other']), sourceId: 'other-source', catalogRoots: [''],
 })
 state.snapshot.items = [owned, foreign]
 state.snapshot.playlists = {keep: [foreign.id]}
 vi.mocked(localSources).mockResolvedValue([{id: 's', name: 'Synthetic', path: '/synthetic'}])
 vi.mocked(localList).mockResolvedValue({sourceId: 's', relativePath: '', parentPath: null, entries: []})
 const serializeForeign = vi.fn(() => foreign)
 const original = vi.mocked(nativeCall).getMockImplementation()!
 let captured = false
 vi.mocked(nativeCall).mockImplementation(async (command, args) => {
  if (command === 'catalog_load' && !captured) {
   captured = true
   const inactiveItem = {...foreign}
   Object.defineProperty(inactiveItem, 'toJSON', {value: serializeForeign})
   return {...state.snapshot, items: [owned, inactiveItem]}
  }
  return original(command, args)
 })

 await useVideoCatalog().scan('s')
 expect(captured).toBe(true)
 expect(serializeForeign).not.toHaveBeenCalled()
 expect(state.snapshot.items).toEqual([foreign])
 expect(state.snapshot.playlists).toEqual({keep: [foreign.id]})
})

it('does not resurrect a removed item or overwrite a concurrently moved file from an old scan snapshot',async()=>{
 vi.mocked(accountsList).mockResolvedValue([cloud]);const page=deferred();let waiting=false
 state.remoteList.mockImplementation(()=>{waiting=true;return page.promise})
 const removed=video('Deleted',{size:42,catalogRoots:['root']}),moved=video('Moved',{size:42,catalogRoots:['root'],folderPath:'root'})
 state.snapshot.items=[removed,moved];const catalog=useVideoCatalog(),work=catalog.scan('s','root');await waitFor(()=>waiting)
 await catalog.remove(removed.id);await catalog.patch(moved.id,{folderPath:'new-parent',fileName:'User-renamed.mkv',catalogRoots:['other']})
 page.resolve({entries:[entry('Deleted'),entry('Moved')]});await work
 expect(catalog.items).toHaveLength(1);expect(catalog.items[0]).toMatchObject({id:moved.id,folderPath:'new-parent',fileName:'User-renamed.mkv',catalogRoots:['other']})
})

it('invalidates an in-flight scan on folder removal without later reattaching its root',async()=>{
 vi.mocked(accountsList).mockResolvedValue([cloud]);const next=deferred();let waiting=false
 state.remoteList.mockImplementation(async(_a,_p,cursor)=>cursor?(waiting=true,next.promise):{entries:[entry('First')],nextCursor:'held'})
 const catalog=useVideoCatalog(),work=catalog.scan('s','root');await waitFor(()=>waiting)
 await catalog.removeFolder('s','root');next.resolve({entries:[entry('Late')]});await work
 expect(catalog.items).toEqual([]);expect(state.snapshot.items).toEqual([]);expect(finishMediaIndex).not.toHaveBeenCalled()
})

it('rejects source removal on a later batch and never writes files returned by the removed account',async()=>{
 vi.mocked(accountsList).mockResolvedValue([cloud]);const next=deferred();let waiting=false
 state.remoteList.mockImplementation(async(_a,_p,cursor)=>cursor?(waiting=true,next.promise):{entries:[entry('First')],nextCursor:'held'})
 const catalog=useVideoCatalog(),work=catalog.scan('s','root');const result=work.catch(e=>e);await waitFor(()=>waiting)
 vi.mocked(accountsList).mockResolvedValue([]);state.snapshot.items=[];state.snapshot.revision++
 next.resolve({entries:[entry('Late')]})
 expect((await result).message).toContain('来源已移除');expect(state.snapshot.items).toEqual([])
 expect(finishMediaIndex).not.toHaveBeenCalled()
})

it('publishes a batch only after its save succeeds',async()=>{
 vi.mocked(accountsList).mockResolvedValue([cloud]);const save=deferred(),next=deferred();let saving=false,waiting=false,held=false
 state.remoteList.mockImplementation(async(_a,_p,cursor)=>cursor?(waiting=true,next.promise):{entries:[entry('First')],nextCursor:'held'})
 const original=vi.mocked(nativeCall).getMockImplementation()!
 vi.mocked(nativeCall).mockImplementation(async(command,args:any)=>{if((command==='catalog_scan_commit'||command==='catalog_scan_commit_batch')&&!held){held=true;saving=true;await save.promise}return original(command,args)})
 const catalog=useVideoCatalog(),work=catalog.scan('s','root')
 try{await waitFor(()=>saving);expect(catalog.scanCount).toBe(1);expect(catalog.items).toEqual([]);expect(state.snapshot.items).toEqual([])
  save.resolve(undefined);await waitFor(()=>waiting);expect(catalog.items.map(i=>i.fileName)).toEqual(['First.mkv']);expect(state.snapshot.items).toHaveLength(1)
 }finally{catalog.cancelScan();save.resolve(undefined);next.resolve({entries:[]});await work}
})

it('flushes an underfilled batch once discovery exceeds the flush interval',async()=>{
 vi.mocked(accountsList).mockResolvedValue([cloud]);state.remoteList.mockResolvedValue({entries:[entry('First'),entry('Second'),entry('Third')]})
 let clock=1000,waiting=false;const now=vi.spyOn(Date,'now').mockImplementation(()=>clock),third=deferred(),original=vi.mocked(nativeCall).getMockImplementation()!
 vi.mocked(nativeCall).mockImplementation(async(command,args:any)=>{if(command==='catalog_metadata'){if(args.query==='second')clock+=SCAN_FLUSH_INTERVAL_MS+1;if(args.query==='third'){waiting=true;return third.promise}}return original(command,args)})
 const catalog=useVideoCatalog(),work=catalog.scan('s','root')
 try{await waitFor(()=>waiting&&catalog.items.length===2&&state.snapshot.items.length===2);expect(catalog.scanning).toBe(true);expect(catalog.items.map(i=>i.fileName)).toEqual(['First.mkv','Second.mkv']);expect(state.snapshot.items).toHaveLength(2)}finally{catalog.cancelScan();third.resolve({code:404});await work;now.mockRestore()}
})

it('a late cancelled scan cannot update progress, persist results or unlock a newer scan',async()=>{
 vi.mocked(accountsList).mockResolvedValue([cloud]);const old=deferred(),next=deferred();let oldWaiting=false,newWaiting=false
 state.remoteList.mockImplementation(async(_a,parent,cursor)=>{if(parent==='old'){oldWaiting=true;return old.promise}if(cursor){newWaiting=true;return next.promise}return {entries:[entry('New')],nextCursor:'held'}})
 const catalog=useVideoCatalog(),older=catalog.scan('s','old');await waitFor(()=>oldWaiting);catalog.cancelScan()
 const newer=catalog.scan('s','new')
 try{await waitFor(()=>newWaiting);old.resolve({entries:[entry('Late old')]});await older
  expect(catalog.scanning).toBe(true);expect(catalog.scanCount).toBe(1);expect(catalog.items.map(i=>i.fileName)).toEqual(['New.mkv'])
  expect(state.snapshot.items.map(i=>i.fileName)).toEqual(['New.mkv'])
 }finally{next.resolve({entries:[]});await newer}
})

it('a later save failure retains committed batches and never performs completion cleanup',async()=>{
 vi.mocked(accountsList).mockResolvedValue([cloud]);state.remoteList.mockImplementation(async(_a,_p,cursor)=>cursor?{entries:[entry('Second')]}:{entries:[entry('First')],nextCursor:'tail'})
 const missing=video('missing',{catalogRoots:['root']});state.snapshot.items=[missing]
 const original=vi.mocked(nativeCall).getMockImplementation()!;let saves=0
 vi.mocked(nativeCall).mockImplementation(async(command,args:any)=>{if((command==='catalog_scan_commit'||command==='catalog_scan_commit_batch')&&++saves===2)throw Error('disk full');return original(command,args)})
 const catalog=useVideoCatalog();await expect(catalog.scan('s','root')).rejects.toThrow('disk full')
 expect(catalog.items.map(i=>i.fileName)).toEqual(['missing','First.mkv']);expect(state.snapshot.items).toHaveLength(2)
 expect(finishMediaIndex).not.toHaveBeenCalled()
})

it('rejects a changed account generation before committing a later batch',async()=>{
 vi.mocked(accountsList).mockResolvedValue([cloud]);const next=deferred();let waiting=false
 state.remoteList.mockImplementation(async(_a,_p,cursor)=>cursor?(waiting=true,next.promise):{entries:[entry('First')],nextCursor:'held'})
 const catalog=useVideoCatalog(),work=catalog.scan('s','root');const result=work.catch(e=>e);await waitFor(()=>waiting)
 vi.mocked(accountsList).mockResolvedValue([{...cloud,userId:'replacement-user'}]);next.resolve({entries:[entry('Wrong account result')]})
 expect((await result).message).toContain('账号已变化');expect(state.snapshot.items.map(i=>i.fileName)).toEqual(['First.mkv'])
 expect(finishMediaIndex).not.toHaveBeenCalled()
})

it.each(['cancel','fail'] as const)('%s during final media indexing does not prune missing videos',async mode=>{
 vi.mocked(accountsList).mockResolvedValue([cloud]);state.remoteList.mockResolvedValue({entries:[entry('Found')]})
 const missing=video('missing',{catalogRoots:['root']});state.snapshot.items=[missing]
 const indexing=deferred<void>();let waiting=false
 vi.mocked(finishMediaIndex).mockImplementationOnce(async()=>{waiting=true;return indexing.promise})
 const catalog=useVideoCatalog(),work=catalog.scan('s','root');const result=work.then(()=>undefined,e=>e)
 await waitFor(()=>waiting)
 expect(state.snapshot.items.map(i=>i.fileName)).toEqual(['missing','Found.mkv'])
 if(mode==='cancel'){catalog.cancelScan();indexing.resolve(undefined)}else indexing.reject(Error('media indexing failed'))
 const failure=await result;if(mode==='fail')expect(failure.message).toBe('media indexing failed')
 expect(state.snapshot.items.map(i=>i.fileName)).toEqual(['missing','Found.mkv'])
})

it('native cancellation accepted while final commit is queued prevents cleanup in the database',async()=>{
 vi.mocked(accountsList).mockResolvedValue([cloud]);state.remoteList.mockResolvedValue({entries:[]})
 const missing=video('missing',{catalogRoots:['root']});state.snapshot.items=[missing]
 const gate=deferred(),original=vi.mocked(nativeCall).getMockImplementation()!;let waiting=false
 vi.mocked(nativeCall).mockImplementation(async(command,args:any)=>{if(command==='catalog_scan_commit'&&args.complete){waiting=true;await gate.promise}return original(command,args)})
 const catalog=useVideoCatalog(),work=catalog.scan('s','root');await waitFor(()=>waiting)
 catalog.cancelScan();await waitFor(()=>[...state.leases.values()].some(lease=>lease.phase==='cancelled'))
 gate.resolve(undefined);await work
 expect(state.snapshot.items.map(i=>i.id)).toEqual([missing.id]);expect(catalog.items.map(i=>i.id)).toEqual([missing.id])
 expect(catalog.error).not.toContain('停止过迟')
})

it('reports cancellation as too late when final commit has crossed the native commit point',async()=>{
 vi.mocked(accountsList).mockResolvedValue([cloud]);state.remoteList.mockResolvedValue({entries:[]})
 state.snapshot.items=[video('missing',{catalogRoots:['root']})]
 const gate=deferred(),original=vi.mocked(nativeCall).getMockImplementation()!;let waiting=false
 vi.mocked(nativeCall).mockImplementation(async(command,args:any)=>{
  if(command==='catalog_scan_commit'&&args.complete){const saved=await original(command,args);waiting=true;await gate.promise;return saved}
  return original(command,args)
 })
 const catalog=useVideoCatalog(),work=catalog.scan('s','root');await waitFor(()=>waiting)
 catalog.cancelScan();await waitFor(()=>catalog.error.includes('停止过迟'))
 gate.resolve(undefined);await work
 expect(state.snapshot.items).toEqual([]);expect(catalog.items).toEqual([])
 await catalog.load();expect(catalog.error).toContain('清理未撤回')
})

it('rejects old-account cleanup when native identity changes after refresh during catalog_load',async()=>{
 vi.mocked(accountsList).mockResolvedValue([cloud]);state.remoteList.mockResolvedValue({entries:[]})
 const missing=video('missing',{catalogRoots:['root']});state.snapshot.items=[missing]
 const original=vi.mocked(nativeCall).getMockImplementation()!;let loads=0
 vi.mocked(nativeCall).mockImplementation(async(command,args:any)=>{
  if(command==='catalog_load'&&++loads===2)state.nativeAccount={...cloud,userId:'native-replacement'}
  return original(command,args)
 })
 const catalog=useVideoCatalog();await expect(catalog.scan('s','root')).rejects.toThrow('native account identity changed')
 expect(state.snapshot.items.map(i=>i.id)).toEqual([missing.id]);expect(state.snapshot.revision).toBe(0)
})

it('does not claim cancellation was accepted when the native cancellation command fails',async()=>{
 vi.mocked(accountsList).mockResolvedValue([cloud]);const page=deferred();let waiting=false
 state.remoteList.mockImplementation(()=>{waiting=true;return page.promise})
 const original=vi.mocked(nativeCall).getMockImplementation()!
 vi.mocked(nativeCall).mockImplementation(async(command,args:any)=>{if(command==='catalog_scan_cancel')throw Error('IPC unavailable');return original(command,args)})
 const catalog=useVideoCatalog(),work=catalog.scan('s','root');await waitFor(()=>waiting)
 catalog.cancelScan();await waitFor(()=>catalog.error.includes('未获原生确认'))
 page.resolve({entries:[]});await work
 expect(state.snapshot.items).toEqual([])
})

it('shows native cancellation as pending until acknowledgement rather than claiming it already succeeded',async()=>{
 vi.mocked(accountsList).mockResolvedValue([cloud]);const page=deferred(),ack=deferred();let waiting=false
 state.remoteList.mockImplementation(()=>{waiting=true;return page.promise})
 const original=vi.mocked(nativeCall).getMockImplementation()!
 vi.mocked(nativeCall).mockImplementation(async(command,args:any)=>{if(command==='catalog_scan_cancel')await ack.promise;return original(command,args)})
 const catalog=useVideoCatalog(),work=catalog.scan('s','root');await waitFor(()=>waiting)
 catalog.cancelScan();expect(catalog.error).toContain('尚未获得原生确认')
 await catalog.load();expect(catalog.error).toContain('尚未获得原生确认')
 ack.resolve(undefined);await waitFor(()=>catalog.error==='')
 page.resolve({entries:[]});await work
 expect(state.snapshot.items).toEqual([])
})

it.each(['partial','final'] as const)('late %s save acknowledgement cannot invalidate a newer scan load or its cleanup baseline',async mode=>{
 vi.mocked(accountsList).mockResolvedValue([cloud])
 const oldReply=deferred(),newLoadReply=deferred(),newListing=deferred()
 let oldCommitted=false,holdNewLoad=false,newLoadPending=false,newListingPending=false
 const original=vi.mocked(nativeCall).getMockImplementation()!
 vi.mocked(nativeCall).mockImplementation(async(command,args:any)=>{
  if((command==='catalog_scan_commit'||command==='catalog_scan_commit_batch')&&args.token==='scan-0'){
   const saved=await original(command,args);oldCommitted=true;await oldReply.promise;return saved
  }
  if(command==='catalog_load'&&holdNewLoad&&!newLoadPending){newLoadPending=true;const fresh=await original(command,args);await newLoadReply.promise;return fresh}
  return original(command,args)
 })
 state.remoteList.mockImplementation(async(_a,parent)=>{
  if(parent==='old')return {entries:mode==='partial'?[entry('Old batch')]:[]}
  newListingPending=true;return newListing.promise
 })
 const catalog=useVideoCatalog(),older=catalog.scan('s','old');await waitFor(()=>oldCommitted)
 catalog.cancelScan();await waitFor(()=>mode==='partial'?catalog.error==='':catalog.error.includes('停止过迟'))
 const newlyLoaded=video('Fresh new-root member',{catalogRoots:['new']})
 state.snapshot.items.push(newlyLoaded);state.snapshot.revision++
 holdNewLoad=true;const newer=catalog.scan('s','new')
 try{
  await waitFor(()=>newLoadPending);expect(catalog.loading).toBe(true)
  oldReply.resolve(undefined);await older
  newLoadReply.resolve(undefined);await waitFor(()=>newListingPending)
  expect(catalog.loading).toBe(false)
  expect(catalog.items.some(item=>item.id===newlyLoaded.id)).toBe(true)
  expect(catalog.data.revision).toBe(state.snapshot.revision)
 }finally{oldReply.resolve(undefined);newLoadReply.resolve(undefined);newListing.resolve({entries:[]});await Promise.all([older,newer])}
 expect(catalog.items.some(item=>item.id===newlyLoaded.id)).toBe(false)
 expect(catalog.items.map(item=>item.fileName)).toEqual(mode==='partial'?['Old batch.mkv']:[])
})

it('rematches a renamed remote unmatched file even when its ID and size are unchanged',async()=>{
 const account={id:'s',providerId:'quark',name:'Cloud QA',userId:'qa',auth:{cookie:'synthetic'}} as any
 vi.mocked(accountsList).mockResolvedValue([account])
 state.snapshot.items=[video('remote-file',{local:false,fileName:'Unrecognized.mkv',name:'Unrecognized.mkv',type:'unmatched',size:42,folderPath:'qa',catalogRoots:['qa'],progress:61,favorite:true})]
 state.remoteList.mockResolvedValue({entries:[{id:'remote-file',name:'For the Birds (2000).mkv',isDirectory:false,playable:true,size:42}]})
 const original=vi.mocked(nativeCall).getMockImplementation()!
 vi.mocked(nativeCall).mockImplementation(async(command,args:any)=>command==='catalog_metadata'?{id:13930,title:'For the Birds',release_date:'2000-06-05'}:original(command,args))
 const catalog=useVideoCatalog();await catalog.scanFolder('s','qa')
 expect(vi.mocked(nativeCall).mock.calls.some(([command,args])=>command==='catalog_metadata'&&String((args as any).query).includes('for the birds'))).toBe(true)
 expect(catalog.items[0]).toMatchObject({fileName:'For the Birds (2000).mkv',type:'movie',tmdbId:13930,progress:61,favorite:true})
})

it('retries an unmatched canonical name on rescan instead of freezing a previous no-match',async()=>{
 vi.mocked(accountsList).mockResolvedValue([cloud])
 state.snapshot.items=[video('remote-file',{local:false,fileName:'For the Birds (2000).mkv',type:'unmatched',size:42,folderPath:'qa',catalogRoots:['qa']})]
 state.remoteList.mockResolvedValue({entries:[{id:'remote-file',name:'For the Birds (2000).mkv',isDirectory:false,playable:true,size:42}]})
 const original=vi.mocked(nativeCall).getMockImplementation()!
 vi.mocked(nativeCall).mockImplementation(async(command,args:any)=>command==='catalog_metadata'?{id:13930,title:'For the Birds',release_date:'2000-06-05'}:original(command,args))
 const catalog=useVideoCatalog();await catalog.scanFolder('s','qa')
 expect(catalog.items[0]).toMatchObject({type:'movie',tmdbId:13930})
})

it('matches bare cloud episode filenames using the completed acquisition identity and preserves manual metadata',async()=>{
 vi.mocked(accountsList).mockResolvedValue([cloud])
 state.remoteList.mockResolvedValue({entries:[1,2,3,4,5].map(n=>({id:'episode-'+n,name:`0${n}.mkv`,isDirectory:false,playable:true,size:42}))})
 state.snapshot.items=[video('episode-5',{fileName:'05.mkv',size:42,local:false,type:'tv',metadataSource:'manual',name:'Manual title',tmdbId:7})]
 const original=vi.mocked(nativeCall).getMockImplementation()!
 vi.mocked(nativeCall).mockImplementation(async(command,args:any)=>command==='catalog_metadata'?{data:{tv:{id:114501,name:'Dug Days'},current_season:{season_number:1,episodes:[1,2,3,4,5].map(n=>({id:n,episode_number:n,name:'Episode '+n}))}}}:original(command,args))
 const catalog=useVideoCatalog();await catalog.scanFolder('s','opaque-season-id',{tmdbId:114501,mediaType:'tv',seasonNumber:1})
 expect(catalog.items.filter(item=>item.metadataSource!=='manual').map(item=>[item.type,item.tmdbId,item.seasonNumber,item.episodeNumber])).toEqual([1,2,3,4].map(n=>['tv',114501,1,n]))
 expect(catalog.items.find(item=>item.metadataSource==='manual')).toMatchObject({name:'Manual title',metadataSource:'manual',tmdbId:7})
 expect(vi.mocked(nativeCall).mock.calls.filter(([c])=>c==='catalog_metadata')).toHaveLength(1)
 expect(vi.mocked(nativeCall).mock.calls.filter(([c])=>c==='catalog_metadata').every(([,args]:any)=>args.tmdbId==='114501'&&args.season===1)).toBe(true)
})
it('does not accept a different TMDB identity for acquisition landing',async()=>{
 vi.mocked(accountsList).mockResolvedValue([cloud]);state.remoteList.mockResolvedValue({entries:[{id:'episode',name:'01.mkv',isDirectory:false,playable:true,size:42}]})
 const original=vi.mocked(nativeCall).getMockImplementation()!
 vi.mocked(nativeCall).mockImplementation(async(command,args:any)=>command==='catalog_metadata'?{id:2,name:'Other show'}:original(command,args))
 const catalog=useVideoCatalog();await catalog.scanFolder('s','opaque-season-id',{tmdbId:114501,mediaType:'tv',seasonNumber:1})
 expect(catalog.items[0]).toMatchObject({type:'unmatched',scrapeRetrying:true});expect(catalog.items[0]?.tmdbId).toBeUndefined()
})
it('keeps an acquisition file unmatched when the expected episode is absent from the confirmed season',async()=>{
 vi.mocked(accountsList).mockResolvedValue([cloud]);state.remoteList.mockResolvedValue({entries:[{id:'episode',name:'01.mkv',isDirectory:false,playable:true,size:42}]})
 const original=vi.mocked(nativeCall).getMockImplementation()!
 vi.mocked(nativeCall).mockImplementation(async(command,args:any)=>command==='catalog_metadata'?{data:{tv:{id:114501,name:'Dug Days'},current_season:{season_number:2,episodes:[{episode_number:1}]}}}:original(command,args))
 const catalog=useVideoCatalog();await catalog.scanFolder('s','opaque-season-id',{tmdbId:114501,mediaType:'tv',seasonNumber:1})
 expect(catalog.items[0]).toMatchObject({type:'unmatched',scrapeRetrying:true});expect(catalog.items[0]?.tmdbId).toBeUndefined()
})

it('preserves the real cloud provider when adapting native catalog files for details',async()=>{
 vi.mocked(accountsList).mockResolvedValue([{...cloud,providerId:'quark'}]);await useFileSourcesStore().refresh()
 const {nativeFile}=await import('@/features/library/adapters/libraryData')
 expect(nativeFile(video('quark-file',{local:false}))).toMatchObject({cloudType:'quark',userId:'s',driveId:'s'})
 expect(nativeFile(video('local-file'))).toMatchObject({cloudType:'local'})
})
it('skips NFO reads by default and reads NFO metadata only when nfoScrapingEnabled is turned on',async()=>{
 vi.mocked(localSources).mockResolvedValue([{id:'s',name:'Local',path:'/media'}])
 vi.mocked(localList).mockResolvedValue({
  sourceId:'s',relativePath:'',parentPath:null,
  entries:[
   {id:'v1',name:'Movie.mkv',relativePath:'Movie.mkv',isDirectory:false,size:100,modified:1,playable:true},
   {id:'n1',name:'Movie.nfo',relativePath:'Movie.nfo',isDirectory:false,size:120,modified:1,playable:false},
  ],
 })
 const original=vi.mocked(nativeCall).getMockImplementation()!
 vi.mocked(nativeCall).mockImplementation(async(command,args:any)=>{
  if(command==='local_read_text')return '<movie><title>NFO Resolved Title</title><year>2022</year></movie>'
  return original(command,args)
 })
 const settings=useSettingsStore()
 const catalog=useVideoCatalog()

 settings.value.nfoScrapingEnabled=false
 await catalog.scanFolder('s','')
 expect(vi.mocked(nativeCall).mock.calls.some(([c])=>c==='local_read_text')).toBe(false)
 expect(catalog.items[0]?.metadataSource).not.toBe('nfo')

 settings.value.nfoScrapingEnabled=true
 await catalog.scanFolder('s','')
 expect(vi.mocked(nativeCall).mock.calls.some(([c])=>c==='local_read_text')).toBe(true)
 expect(catalog.items[0]).toMatchObject({metadataSource:'nfo',name:'NFO Resolved Title'})
})

it('uses incremental batch commits without repeating full catalog_load on non-conflict partial flushes',async()=>{
 vi.mocked(accountsList).mockResolvedValue([cloud])
 const entries=Array.from({length:35},(_,n)=>entry('Item'+n))
 state.remoteList.mockResolvedValue({entries})
 state.snapshot.items=[video('ExistingOld',{catalogRoots:['other']})]
 const catalog=useVideoCatalog();await catalog.scan('s','root')
 const batchCalls=vi.mocked(nativeCall).mock.calls.filter(([cmd])=>cmd==='catalog_scan_commit_batch')
 expect(batchCalls.length).toBeGreaterThanOrEqual(2)
 expect(batchCalls.every(([,args]:any)=>Array.isArray(args.items)&&args.items.every((item:VideoItem)=>item.fileName!=='ExistingOld'))).toBe(true)
 expect(vi.mocked(nativeCall).mock.calls.filter(([cmd])=>cmd==='catalog_load')).toHaveLength(2) // scan start + final complete commit
 expect(catalog.items).toHaveLength(36)
})

it('resolves human folder names for opaque Aliyun drive IDs so bare TV episodes hit the season cache',async()=>{
 const aliyun={...cloud,providerId:'aliyun' as const,name:'Aliyun Drive'}
 vi.mocked(accountsList).mockResolvedValue([aliyun])
 const driveId='55307005'
 const rootDir=JSON.stringify({driveId,fileId:'root'})
 const showDir=JSON.stringify({driveId,fileId:'season-folder-id'})
 state.remoteList.mockImplementation(async(_a,parent)=>{
  if(!parent)return {entries:[{id:rootDir,name:'资源盘',isDirectory:true,size:0,playable:false}]}
  if(parent===rootDir)return {entries:[{id:showDir,name:'小猪佩奇第一季',isDirectory:true,size:0,playable:false}]}
  if(parent===showDir)return {entries:[
   {id:JSON.stringify({driveId,fileId:'ep1'}),name:'01 - Muddy Puddles.avi',isDirectory:false,size:100,playable:true},
   {id:JSON.stringify({driveId,fileId:'ep2'}),name:'02 - Mr Dinosaur is Lost.avi',isDirectory:false,size:101,playable:true},
  ]}
  return {entries:[]}
 })
 const original=vi.mocked(nativeCall).getMockImplementation()!
 vi.mocked(nativeCall).mockImplementation(async(command,args:any)=>{
  if(command==='catalog_metadata')return {data:{tv:{id:12225,name:'小猪佩奇'},current_season:{season_number:1,episodes:[{id:1,episode_number:1,name:'Muddy Puddles'},{id:2,episode_number:2,name:'Mr Dinosaur is Lost'}]}}}
  return original(command,args)
 })
 const catalog=useVideoCatalog();await catalog.scan('s')
 const metaCalls=vi.mocked(nativeCall).mock.calls.filter(([cmd])=>cmd==='catalog_metadata')
 expect(metaCalls).toHaveLength(1)
 expect(metaCalls[0]![1]).toMatchObject({kind:'tv',query:'小猪佩奇',season:1})
 expect(catalog.items.map(item=>[item.type,item.tmdbId,item.seasonNumber,item.episodeNumber])).toEqual([['tv',12225,1,1],['tv',12225,1,2]])
})

it('forwards Aliyun SHA1 contentHash fingerprints to catalog_metadata',async()=>{
 const aliyun={...cloud,providerId:'aliyun' as const,name:'Aliyun Drive'}
 vi.mocked(accountsList).mockResolvedValue([aliyun])
 state.remoteList.mockResolvedValue({entries:[
  {id:JSON.stringify({driveId:'d1',fileId:'f1'}),name:'Dune.2021.mkv',isDirectory:false,size:123456,playable:true,contentHash:'ABC123SHA1',contentHashName:'sha1'},
 ]})
 const original=vi.mocked(nativeCall).getMockImplementation()!
 vi.mocked(nativeCall).mockImplementation(async(command,args:any)=>{
  if(command==='catalog_metadata')return {id:438631,title:'Dune',release_date:'2021-09-15'}
  return original(command,args)
 })
 await useVideoCatalog().scan('s')
 expect(vi.mocked(nativeCall)).toHaveBeenCalledWith('catalog_metadata',expect.objectContaining({
  kind:'movie',
  fingerprintNamespace:'aliyun:sha1',
  fingerprint:'ABC123SHA1',
  fileSize:123456,
  fileName:'Dune.2021.mkv',
 }))
})

it('runs metadata requests concurrently after the first committed item',async()=>{
 vi.mocked(accountsList).mockResolvedValue([cloud])
 state.remoteList.mockResolvedValue({entries:[entry('First'),entry('Alpha'),entry('Beta'),entry('Gamma')]})
 const inFlight:string[]=[]
 const blockers=new Map<string,ReturnType<typeof deferred>>()
 const original=vi.mocked(nativeCall).getMockImplementation()!
 vi.mocked(nativeCall).mockImplementation(async(command,args:any)=>{
  if(command==='catalog_metadata'){
   if(args.query==='first')return {id:1,title:'First',release_date:'2020-01-01'}
   inFlight.push(args.query)
   const gate=deferred()
   blockers.set(args.query,gate)
   return gate.promise
  }
  return original(command,args)
 })
 const catalog=useVideoCatalog(),work=catalog.scan('s')
 try{
  await waitFor(()=>inFlight.length===3)
  expect(new Set(inFlight)).toEqual(new Set(['alpha','beta','gamma']))
 }finally{
  for(const gate of blockers.values())gate.resolve({code:404})
  await work
 }
})

it('retries a batch removal against the latest revision and preserves other collection members', async () => {
 const [first, second, kept] = [video('first'), video('second'), video('kept')]
 state.snapshot.items = [first, second, kept]
 state.snapshot.playlists = {mix: [first.id, second.id, kept.id]}
 state.snapshot.series = {series: [second.id, kept.id]}
 const catalog = useVideoCatalog()
 await catalog.load()

 const calls = vi.mocked(nativeCall)
 const backend = calls.getMockImplementation()!
 let competingWrite = true
 calls.mockImplementation(async (command, args) => {
  if (command === 'catalog_save' && competingWrite) {
   competingWrite = false
   state.snapshot.revision++
   state.snapshot.items[2].favorite = true
   throw {code: 'CATALOG_CONFLICT'}
  }
  return backend(command, args)
 })
 await catalog.remove([first.id, second.id, first.id])
 expect(calls.mock.calls.filter(([command]) => command === 'catalog_save')).toHaveLength(2)
 expect(state.snapshot.revision).toBe(2)
 expect(catalog.items).toEqual([{...kept, favorite: true}])
 expect(catalog.data.playlists).toEqual({mix: [kept.id]})
 expect(catalog.data.series).toEqual({series: [kept.id]})
})

it('falls back to default filename metadata on invalid or unreadable NFO and preserves TMDB misses',async()=>{
 vi.mocked(localSources).mockResolvedValue([{id:'s',name:'Synthetic',path:'/synthetic'}])
 const names=['Broken.2021.mkv','Unreadable.2022.mkv','Miss.2023.mkv']
 const entries=names.flatMap(name=>[name,name.replace(/\.mkv$/,'.nfo')].map(path=>({id:path,name:path,relativePath:path,isDirectory:false,playable:path.endsWith('.mkv'),size:42,modified:0})))
 vi.mocked(localList).mockResolvedValue({sourceId:'s',relativePath:'',parentPath:null,entries})
 useSettingsStore().value.nfoScrapingEnabled=true
 const original=vi.mocked(nativeCall).getMockImplementation()!
 vi.mocked(nativeCall).mockImplementation(async(command,args:any)=>{
  if(command==='local_read_text'){
   if(args.relativePath.startsWith('Unreadable'))throw Error('NFO read failed')
   return '<unsupported><movie><title>Wrong title</title><uniqueid type="tmdb">999</uniqueid></movie></unsupported>'
  }
  if(command==='catalog_metadata'){
   if(args.query==='broken')return {id:123,title:'Broken',release_date:'2021-01-01'}
   if(args.query==='unreadable')return {id:124,title:'Unreadable',release_date:'2022-01-01'}
   return {code:404}
  }
  return original(command,args)
 })
 const catalog=useVideoCatalog();await catalog.scan('s')
 const queries=vi.mocked(nativeCall).mock.calls.filter(([command])=>command==='catalog_metadata').map(([,args])=>args as any)
 expect(queries.map(args=>args.query)).toEqual(expect.arrayContaining(['broken','unreadable','miss']))
 expect(queries.every(args=>!args.tmdbId)).toBe(true)
 expect(catalog.items).toHaveLength(3)
 expect(catalog.items.find(item=>item.fileName===names[0])).toMatchObject({type:'movie',tmdbId:123,metadataSource:'tmdb'})
 expect(catalog.items.find(item=>item.fileName===names[1])).toMatchObject({type:'movie',tmdbId:124,metadataSource:'tmdb'})
 expect(catalog.items.find(item=>item.fileName===names[2])).toMatchObject({type:'unmatched',fileId:names[2]})
})

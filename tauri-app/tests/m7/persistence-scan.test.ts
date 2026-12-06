import {beforeEach,expect,it,vi} from 'vitest'
const env=vi.hoisted(()=>({store:{isScanning:false,scanFound:0,scanScanned:0,scanLabel:'',lastScanAt:0,appendTracks:vi.fn(),appendBooks:vi.fn(),saveSource:vi.fn(),reconcileSource:vi.fn(),loadFromDB:vi.fn()},files:{snapshot:{localFolders:[] as any[]},accounts:[] as any[]},list:vi.fn(),call:vi.fn()}))
vi.mock('@/platform/native',()=>({nativeCall:env.call}))
vi.mock('@/stores/fileSources',()=>({useFileSourcesStore:()=>env.files}))
vi.mock('@/features/sources/drivers',()=>({driver:()=>({list:env.list})}))
vi.mock('@/features/media/electron/store/musiclibrary',()=>({default:()=>env.store}))
vi.mock('@/features/media/electron/store/booklibrary',()=>({default:()=>env.store}))
import {scanMediaLibrary} from '@/features/media/scanMediaLibrary'
import {update} from '@/features/media/electron/utils/db'
beforeEach(()=>{vi.clearAllMocks();env.files.snapshot.localFolders=[];env.files.accounts=[];env.store.isScanning=false})
it('retries a concurrent document change while retaining another window’s note',async()=>{
 let saved:any;let loads=0
 env.call.mockImplementation(async(command:string,args:any)=>{if(command==='media_library_load')return{revision:loads++,data:{music:[],books:[],notes:loads>1?[{id:'other',text:'preserve'}]:[],bookmarks:[],sources:[]}};if(args.expectedRevision===0)throw{code:'MEDIA_STORE_CONFLICT'};saved=args.data})
 await update(d=>{d.bookmarks.push({id:'mine',book_id:'b'} as any)})
 expect(saved.notes).toEqual([{id:'other',text:'preserve'}]);expect(saved.bookmarks).toHaveLength(1)
})
it('scans paged remote directories then reconciles only a completed source',async()=>{
 env.files.accounts=[{id:'account',name:'Fixture',providerId:'google'}]
 env.list.mockImplementation(async(_a:any,path:string,cursor:string)=>path==='child'?{entries:[{id:'book',name:'sample.epub',isDirectory:false}]}:cursor?{entries:[{id:'child',name:'child',isDirectory:true}]}:{entries:[{id:'song',name:'song.flac',isDirectory:false}],nextCursor:'page2'})
 await scanMediaLibrary('music');expect(env.list).toHaveBeenCalledTimes(3);expect(env.store.appendTracks).toHaveBeenCalledWith([expect.objectContaining({user_id:'account',file_id:'song'})]);expect(env.store.reconcileSource).toHaveBeenCalledTimes(1)
})
it('does not reconcile or publish a completed source after page failure',async()=>{
 env.files.accounts=[{id:'a',name:'Failure',providerId:'google'}];env.list.mockRejectedValue(Error('offline'))
 await expect(scanMediaLibrary('book')).rejects.toThrow('offline');expect(env.store.reconcileSource).not.toHaveBeenCalled();expect(env.store.saveSource).not.toHaveBeenCalled();expect(env.store.isScanning).toBe(false)
})
it('cancels before visiting another directory and preserves existing membership',async()=>{
 env.files.accounts=[{id:'a',name:'Cancel',providerId:'google'}];env.list.mockImplementation(async()=>{env.store.isScanning=false;return{entries:[{id:'child',name:'folder',isDirectory:true}]}})
 await expect(scanMediaLibrary('music')).rejects.toThrow('扫描已取消');expect(env.list).toHaveBeenCalledTimes(1);expect(env.store.reconcileSource).not.toHaveBeenCalled()
})
it('builds a large queue without listing folders and fetches subtitles only for the item that opens', async () => {
 const {catalogQueueEntries,createQueueSubtitleLookup}=await import('@/features/player/catalogQueue')
 const owner: import('@/features/sources/contracts').Account = {
  id:'owner',name:'Owner',providerId:'google',baseUrl:'https://example.test',authOrigins:['https://example.test'],
 }
 env.files.accounts=[owner]
 env.list.mockImplementation(async(_a:any,_path:string,cursor:string)=>cursor
  ? {entries:[{id:'sub1',name:'Movie0.zh.ass',isDirectory:false},{id:'sub2',name:'Movie1.srt',isDirectory:false}]}
  : {entries:[],nextCursor:'next'})
 const rows=catalogQueueEntries(Array.from({length:1000},(_,i)=>({
  sourceId:'owner',fileId:`video-${i}`,fileName:`Movie${i}.mkv`,name:`Movie${i}`,
  folderPath:`folder-${Math.floor(i/2)}`,local:false,
 } as import('@/features/library/catalog').VideoItem)))
 expect(rows).toHaveLength(1000)
 expect(env.list).not.toHaveBeenCalled()
 expect(rows[0]).toMatchObject({sourceId:'owner',fileId:'video-0',subtitleDiscovery:{parent:'folder-0',fileName:'Movie0.mkv'}})
 const lookup=createQueueSubtitleLookup()
 const request=(index:number,queueId='queue')=>({
  requestId:`request-${index}`,queueId,accountId:'owner',fileId:rows[index]!.fileId,
  hint:rows[index]!.subtitleDiscovery!,
 })
 const [first,second]=await Promise.all([lookup(owner,request(0)),lookup(owner,request(1))])
 expect(first).toEqual([{fileId:'sub1',title:'Movie0.zh.ass'}])
 expect(second).toEqual([{fileId:'sub2',title:'Movie1.srt'}])
 expect(env.list).toHaveBeenCalledTimes(2)
 await lookup(owner,request(2))
 expect(env.list).toHaveBeenNthCalledWith(3,owner,'folder-1',undefined)
 await lookup({...owner,id:'other'},request(0))
 expect(env.list).toHaveBeenCalledTimes(4)
 await lookup(owner,request(0,'new-queue'))
 expect(env.list).toHaveBeenCalledTimes(6)
})

it('uses the actual network share parent and discards same-name subtitles from other folders', async () => {
 const {createQueueSubtitleLookup}=await import('@/features/player/catalogQueue')
 const account={id:'source',providerId:'smb'} as const
 env.list.mockResolvedValueOnce({entries:[
  {id:'network:/S1/Show.en.srt',name:'Show.en.srt',isDirectory:false},
  {id:'network:/S2/Show.en.srt',name:'Show.en.srt',isDirectory:false},
  {id:'network:/S1/Show2.srt',name:'Show2.srt',isDirectory:false},
 ]})
 const entries=await createQueueSubtitleLookup()(account as import('@/features/sources/contracts').Account,{
  requestId:'r',queueId:'q',accountId:'source',fileId:'network:/S1/Show.mp4',
  hint:{parent:'network:/S2',fileName:'Show.mp4'},
 })
 expect(env.list).toHaveBeenCalledWith(account,'network:/S1',undefined)
 expect(entries).toEqual([{fileId:'network:/S1/Show.en.srt',title:'Show.en.srt'}])
})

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
it('discovers paged cloud subtitles once per folder and keeps each account identity',async()=>{
 const {catalogQueueEntries}=await import('@/features/player/catalogQueue');env.files.accounts=[{id:'owner',name:'Owner',providerId:'google'}]
 env.list.mockImplementation(async(_a:any,_path:string,cursor:string)=>cursor?{entries:[{id:'sub1',name:'Movie.zh.ass',isDirectory:false},{id:'sub2',name:'Second.srt',isDirectory:false}]}:{entries:[],nextCursor:'next'})
 const rows=await catalogQueueEntries([{sourceId:'owner',fileId:'movie',fileName:'Movie.mkv',name:'Movie',folderPath:'folder',local:false},{sourceId:'owner',fileId:'second',fileName:'Second.mkv',name:'Second',folderPath:'folder',local:false}] as any)
 expect(env.list).toHaveBeenCalledTimes(2);expect(rows[0]).toMatchObject({sourceId:'owner',fileId:'movie',subtitles:[{fileId:'sub1',title:'Movie.zh.ass'}]});expect(rows[1]).toMatchObject({sourceId:'owner',subtitles:[{fileId:'sub2',title:'Second.srt'}]})
})

import {beforeEach,expect,it,vi} from 'vitest'
import {createPinia,setActivePinia} from 'pinia'
const env=vi.hoisted(()=>({snapshot:{schemaVersion:1,revision:0,items:[] as any[],playlists:{},series:{}},media:{revision:0,data:{music:[] as any[],books:[] as any[],notes:[] as any[],bookmarks:[] as any[],sources:[] as any[]}},list:vi.fn(),remoteList:vi.fn(),accounts:[] as import('@/features/sources/contracts').Account[],call:vi.fn()}))
vi.mock('@/platform/native',()=>({isNative:()=>true,nativeCall:env.call,localSources:async()=>[{id:'local',name:'Mixed source'}],localList:env.list}))
vi.mock('@/features/sources/drivers',()=>({driver:()=>({list:env.remoteList})}))
vi.mock('@/features/sources/transport',()=>({accountsList:async()=>env.accounts,json:vi.fn(),request:vi.fn(),endpoint:vi.fn()}))
import {useVideoCatalog} from '@/features/library/catalog'
import {createSourceMediaIndex,type DiscoveredMediaFile} from '@/features/media/sourceMediaIndex'
async function indexSourceMedia(sourceId:string,name:string,root:string,files:DiscoveredMediaFile[]){
 const index=createSourceMediaIndex(sourceId,name,root)
 await index.append(files)
 await index.finish()
}
beforeEach(()=>{setActivePinia(createPinia());vi.clearAllMocks();env.accounts=[];env.snapshot={schemaVersion:1,revision:0,items:[],playlists:{},series:{}};env.media={revision:0,data:{music:[],books:[],notes:[],bookmarks:[],sources:[]}};env.call.mockImplementation(async(cmd:string,args:any)=>{
 if(cmd==='catalog_scan_begin')return 'fixture-scan'
 if(cmd==='catalog_scan_cancel')return {phase:'cancelled'}
 if(cmd==='catalog_load')return structuredClone(env.snapshot)
 if(cmd==='catalog_save'||cmd==='catalog_scan_commit'){env.snapshot={...structuredClone(args.catalog),revision:env.snapshot.revision+1};return structuredClone(env.snapshot)}
 if(cmd==='catalog_scan_commit_batch'){
  const items=structuredClone(env.snapshot.items) as any[]
  const index=new Map<string,number>(items.map((item,i)=>[item.id,i]))
  for(const item of args.items){const pos=index.get(item.id);if(pos!==undefined)items[pos]=structuredClone(item);else{index.set(item.id,items.length);items.push(structuredClone(item))}}
  env.snapshot={...env.snapshot,items,revision:env.snapshot.revision+1}
  return {revision:env.snapshot.revision}
 }
 if(cmd==='media_library_load')return structuredClone(env.media)
 if(cmd==='media_library_save'){env.media={revision:env.media.revision+1,data:structuredClone(args.data)};return env.media.revision}
  if(cmd==='media_library_upsert_batch'){
   let changed=false
   const data=structuredClone(env.media.data)
  for(const key of ['music','books','notes','bookmarks','sources'] as const){
   const incoming=args?.batch?.[key]
   if(!Array.isArray(incoming)||!incoming.length)continue
   const rows=data[key]!
   const index=new Map<string,number>(rows.map((row:any,i:number)=>[row.id,i]))
   for(const row of incoming){
    const pos=index.get(row.id)
    if(pos!==undefined){
     if(JSON.stringify(rows[pos])!==JSON.stringify(row)){rows[pos]=structuredClone(row);changed=true}
    }else{index.set(row.id,rows.length);rows.push(structuredClone(row));changed=true}
   }
  }
  if(changed)env.media={revision:env.media.revision+1,data}
  return{revision:env.media.revision,changed}
 }
 throw Error('Unexpected native call: '+cmd)
})})
it('recognizes nested music and books in the same folder scrape without treating them as video',async()=>{
 env.list.mockImplementation(async(_id:string,path:string)=>({entries:path==='nested'?[{id:'epub',relativePath:'nested/book.epub',name:'book.epub',isDirectory:false,playable:false,size:100}]:[{id:'dir',relativePath:'nested',name:'nested',isDirectory:true},{id:'song',relativePath:'song.flac',name:'song.flac',isDirectory:false,playable:true,size:200}]}))
 await useVideoCatalog().scan('local')
 expect(env.list).toHaveBeenCalledTimes(2)
 expect(env.snapshot.items).toHaveLength(0)
 expect(env.media.data.music).toEqual([expect.objectContaining({file_id:'song.flac',user_id:'local',category:'audio'})])
 expect(env.media.data.books).toEqual([expect.objectContaining({file_id:'nested/book.epub',user_id:'local',category:'book'})])
 expect(env.call.mock.calls.some(([cmd])=>cmd==='catalog_metadata')).toBe(false)
})
it('retains existing book and music membership on a failed traversal',async()=>{
 await indexSourceMedia('local','Mixed source','',[{id:'song.flac',name:'song.flac',parent:'',size:200},{id:'book.epub',name:'book.epub',parent:'',size:100}])
 const before=structuredClone(env.media.data);env.list.mockRejectedValue(Error('cannot read directory'))
 await expect(useVideoCatalog().scan('local')).rejects.toThrow('cannot read directory')
 expect(env.media.data).toEqual(before)
})
it('removes only membership of the successfully rescanned root and keeps another source',async()=>{
 await indexSourceMedia('local','Mixed source','',[{id:'song.flac',name:'song.flac',parent:'',size:200}])
 await indexSourceMedia('other','Other source','',[{id:'keep.flac',name:'keep.flac',parent:'',size:200}])
 await indexSourceMedia('local','Mixed source','',[])
 expect(env.media.data.music).toEqual([expect.objectContaining({user_id:'other',file_id:'keep.flac'})])
})

it('reloads already-open libraries after indexing in another window context',async()=>{
 const music=(await import('@/features/media/electron/store/musiclibrary')).default()
 const books=(await import('@/features/media/electron/store/booklibrary')).default()
 await Promise.all([music.loadFromDB(),books.loadFromDB()]);expect(music.totalCount).toBe(0);expect(books.totalCount).toBe(0)
 const mainPinia=createPinia();setActivePinia(mainPinia)
 await indexSourceMedia('local','Mixed source','',[{id:'fresh.mp3',name:'fresh.mp3',parent:'',size:10},{id:'fresh.epub',name:'fresh.epub',parent:'',size:10}])
 await Promise.all([music.loadFromDB(true),books.loadFromDB(true)])
 expect(music.tracks.some(track=>track.file_id==='fresh.mp3')).toBe(true)
 expect(books.books.some(book=>book.file_id==='fresh.epub')).toBe(true)
})
it('unfavoriting one root retains media covered by another root',async()=>{
 const file={id:'nested/song.flac',name:'song.flac',parent:'nested',size:200}
 await indexSourceMedia('local','Whole source','',[file]);await indexSourceMedia('local','Nested folder','nested',[file])
 await useVideoCatalog().removeFolder('local','nested')
 expect(env.media.data.music).toEqual([expect.objectContaining({file_id:file.id,source_ids:['music|local|local|']})])
})

it('keeps visible books during progress refresh, commits atomically and never writes back a read',async()=>{
 const {watch}=await import('vue'),books=(await import('@/features/media/electron/store/booklibrary')).default()
 await indexSourceMedia('local','Mixed source','',[{id:'book.epub',name:'book.epub',parent:'',size:100}]);await books.loadFromDB(true)
 const id=books.books[0]!.id;;(env.media.data.books as any[])[0]={...(env.media.data.books as any[])[0],reading_progress:.39}
 const counts:number[]=[];const stop=watch(()=>books.books.length,n=>counts.push(n),{flush:'sync'})
 let finish!:(value:any)=>void
 env.call.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve}))
 const refresh=books.loadFromDB(true);expect(books.books.map(book=>book.id)).toEqual([id]);expect(counts).not.toContain(0)
 finish(structuredClone(env.media));await refresh
 expect(books.books[0]).toMatchObject({id,reading_progress:.39});expect(counts).not.toContain(0)
 env.call.mockClear();await books.loadFromDB(true);await books.loadFromDB(true)
 expect(env.call.mock.calls.some(([cmd])=>cmd==='media_library_save')).toBe(false)
 env.call.mockRejectedValueOnce(Error('temporary read failure'));await expect(books.loadFromDB(true)).rejects.toThrow('temporary read failure');expect(books.books[0]!.id).toBe(id)
 stop()
})
it('does not persist or broadcast an unchanged media document and ignores self-write reload events',async()=>{
 const {default:DB,shouldReloadMediaLibrary}=await import('@/features/media/electron/utils/db')
 const book={id:'same',user_id:'local',drive_id:'local',file_id:'same.txt',file_name:'same.txt',parent_file_id:'',ext:'txt',category:'book',size:100,scanned_at:1}
 await DB.saveBookItems([book])
 const revisionAfterFirstWrite=env.media.revision
 expect(shouldReloadMediaLibrary(revisionAfterFirstWrite)).toBe(false)
 expect(shouldReloadMediaLibrary(revisionAfterFirstWrite+1)).toBe(true)
 env.call.mockClear()
 await DB.saveBookItems([book])
 expect(env.call.mock.calls.filter(([cmd])=>cmd==='media_library_save'||cmd==='media_library_load')).toHaveLength(0)
 expect(env.media.revision).toBe(revisionAfterFirstWrite)
})

it('refreshes inferred EPUB metadata after an old reading timestamp but preserves manual edits and reader state',async()=>{
 const store=(await import('@/features/media/electron/store/booklibrary')).default()
 const base={id:'alice',user_id:'local',drive_id:'local',file_id:'Alice-in-Wonderland.epub',file_name:'Alice-in-Wonderland.epub',parent_file_id:'',ext:'epub',category:'book',size:100,scanned_at:1,title:'in-Wonderland',author:'Alice',metadata_source:'filename',metadata_updated_at:100,reading_progress:39,cover_url:'data:image/png;base64,manual-cover',language:'en',subjects:['Fantasy fiction']}
 await store.appendBooks([base]);await store.loadFromDB(true)
 const parsed={...base,title:"Alice’s Adventures in Wonderland",author:'Lewis Carroll',metadata_source:'epub_metadata',scanned_at:2}
 await store.appendBooks([parsed]);await store.loadFromDB(true)
 expect(store.books.find(b=>b.id==='alice')).toMatchObject({title:parsed.title,author:parsed.author,metadata_source:'epub_metadata',reading_progress:39,cover_url:base.cover_url})
 const custom={...base,id:'custom',file_id:'custom.epub',title:'My edited title',author:'My edited author'}
 await store.appendBooks([custom]);await store.loadFromDB(true);await store.appendBooks([{...parsed,id:'custom',file_id:'custom.epub'}]);await store.loadFromDB(true)
 expect(store.books.find(b=>b.id==='custom')).toMatchObject({title:custom.title,author:custom.author,reading_progress:39})
 const previous=store.books.find(b=>b.id==='alice')!.metadata_updated_at
 await store.updateBookMetadata('alice',{reading_progress:45,last_read_at:200});await store.loadFromDB(true)
 expect(store.books.find(b=>b.id==='alice')!.metadata_updated_at).toBe(previous)
})

it('publishes discovered music and books before reading a failing child and preserves previous records',async()=>{
 await indexSourceMedia('local','Mixed source','',[{id:'old.mp3',name:'old.mp3',parent:'',size:20},{id:'old.pdf',name:'old.pdf',parent:'',size:30}])
 env.list.mockImplementation(async(_id:string,path:string)=>{
  if(path==='unreadable'){
   expect(env.media.data.music).toEqual(expect.arrayContaining([expect.objectContaining({file_id:'fresh.WMA'})]))
   expect(env.media.data.books).toEqual(expect.arrayContaining([expect.objectContaining({file_id:'fresh.pdf'})]))
   throw Error('cannot read child')
  }
  return {entries:[
   {id:'folder',relativePath:'unreadable',name:'unreadable',isDirectory:true},
   {id:'song',relativePath:'fresh.WMA',name:'fresh.WMA',isDirectory:false,playable:false,size:100},
   {id:'book',relativePath:'fresh.pdf',name:'fresh.pdf',isDirectory:false,playable:false,size:200},
  ]}
 })
 const catalog=useVideoCatalog()
 await expect(catalog.scanFolder('local','')).rejects.toThrow('cannot read child')
 expect(catalog.scanMediaCounts).toEqual({music:1,book:1})
 expect(env.media.data.music).toEqual(expect.arrayContaining([expect.objectContaining({file_id:'old.mp3'}),expect.objectContaining({file_id:'fresh.WMA'})]))
 expect(env.media.data.books).toEqual(expect.arrayContaining([expect.objectContaining({file_id:'old.pdf'}),expect.objectContaining({file_id:'fresh.pdf'})]))
 expect(env.snapshot.items).toHaveLength(0)
})

it('does not persist a media batch if its source changes while waiting for the database',async()=>{
 let active=true
 const index=createSourceMediaIndex('local','Mixed source','',()=>active)
 let readDatabase!:(value:unknown)=>void
 let beganRead!:()=>void
 const started=new Promise<void>(resolve=>{beganRead=resolve})
 env.call.mockImplementationOnce(()=>new Promise(resolve=>{readDatabase=resolve;beganRead()}))
 const write=index.append([{id:'song.mp3',name:'song.mp3',parent:'',size:100}])
 await started
 active=false
 readDatabase(structuredClone(env.media))
 await expect(write).rejects.toThrow('来源已变化')
 expect(env.call.mock.calls.some(([cmd])=>cmd==='media_library_save'||cmd==='media_library_upsert_batch')).toBe(false)
})

it('indexes music and books from paginated Aliyun directories under the original account',async()=>{
 const location=(fileId:string)=>JSON.stringify({driveId:'resource',fileId})
 const root=location('folder'),child=location('child')
 const account={id:'aliyun-user',providerId:'aliyun',userId:'user',name:'Aliyun fixture'} as import('@/features/sources/contracts').Account
 env.accounts=[account]
 env.remoteList.mockImplementation(async(_account,parent,cursor)=>{
  if(parent===child)return {entries:[{id:location('book'),name:'Collected Stories.epub',size:100,isDirectory:false,playable:false}]}
  if(cursor==='more')return {entries:[{id:child,name:'Books',size:0,isDirectory:true,playable:false}]}
  return {entries:[{id:location('song'),name:'Song.wma',size:80,isDirectory:false,playable:false}],nextCursor:'more'}
 })
 await expect(useVideoCatalog().scanFolder(account.id,root)).resolves.toBe(true)
 expect(env.remoteList.mock.calls.map(([source,parent,cursor])=>[source.id,parent,cursor])).toEqual([
  [account.id,root,undefined],[account.id,root,'more'],[account.id,child,undefined],
 ])
 expect(env.media.data.music).toEqual([expect.objectContaining({user_id:account.id,file_id:location('song'),parent_file_id:root})])
 expect(env.media.data.books).toEqual([expect.objectContaining({user_id:account.id,file_id:location('book'),parent_file_id:child})])
 expect(env.call.mock.calls.some(([command])=>['catalog_metadata','media_prepare'].includes(command))).toBe(false)
})

it('caches existing books per scan and defers book store reload until finish across multi-batch append',async()=>{
 const booksStore=(await import('@/features/media/electron/store/booklibrary')).default()
 const reloadSpy=vi.spyOn(booksStore,'loadFromDB')
 const index=createSourceMediaIndex('cloud-books','Cloud Books','root')
 await index.append([{id:'b1',name:'Three-Body.pdf',parent:'root',size:100}])
 await index.append([{id:'b2',name:'Wandering-Earth.mobi',parent:'root',size:200}])
 expect(reloadSpy).not.toHaveBeenCalled()
 const preFinishCalls=env.call.mock.calls.map(([cmd])=>cmd)
 expect(preFinishCalls.filter(cmd=>cmd==='media_library_load')).toHaveLength(1)
 expect(preFinishCalls.filter(cmd=>cmd==='media_library_upsert_batch')).toHaveLength(2)
 expect(preFinishCalls.filter(cmd=>cmd==='media_library_save')).toHaveLength(0)
 await index.finish()
 expect(reloadSpy).toHaveBeenCalledTimes(1)
 expect(reloadSpy).toHaveBeenCalledWith(true)
 expect(env.media.data.books).toHaveLength(2)
})

import {afterEach,expect,it,vi} from 'vitest'
import {createPinia,setActivePinia} from 'pinia'
import useLibrary from '@/features/media/electron/store/musiclibrary'
import {persistLocalMusic} from '@/features/music/localImport'
const backend=vi.hoisted(()=>({revision:0,data:{music:[] as any[],books:[] as any[],notes:[],bookmarks:[],sources:[]},fail:false}))
vi.mock('@/platform/native',()=>({nativeCall:vi.fn(async(command:string,input:any)=>{
 if(command==='media_library_load')return structuredClone({revision:backend.revision,data:backend.data})
 if(command==='media_library_save'){if(backend.fail)throw Error('disk full');expect(input.expectedRevision).toBe(backend.revision);backend.data=structuredClone(input.data);backend.revision++;return}
 if(command==='media_library_upsert_batch'){
  if(backend.fail)throw Error('disk full')
  let changed=false
  for(const key of ['music','books','notes','bookmarks','sources'] as const){
   const incoming=input?.batch?.[key]
   if(!Array.isArray(incoming)||!incoming.length)continue
   const rows=backend.data[key] as any[]
   const map=new Map(rows.map((r:any,i:number)=>[r.id,i]))
   for(const row of incoming){
    const idx=map.get(row.id)
    if(idx!==undefined){
     if(JSON.stringify(rows[idx])!==JSON.stringify(row)){rows[idx]=structuredClone(row);changed=true}
    }else{map.set(row.id,rows.length);rows.push(structuredClone(row));changed=true}
   }
  }
  if(changed)backend.revision++
  return{revision:backend.revision,changed}
 }
 throw Error('Unexpected command '+command)
})}))
afterEach(()=>vi.unstubAllGlobals())
const track=(name:string)=>({user_id:'local',drive_id:'local',file_id:'mediafile://localhost/'+name,local_url:'mediafile://localhost/'+name,parent_file_id:'local',file_name:name+'.wav',ext:'wav',size:10,category:'audio',icon:'',thumbnail:'',password:'',encType:''}) as any
it('keeps imported songs in the real catalogue across reloads, deduplicates reimports and preserves other data',async()=>{
 backend.data={music:[{id:'old',file_name:'old.wav',user_id:'cloud',drive_id:'cloud',file_id:'old',scanned_at:1}],books:[{id:'book'}],notes:[],bookmarks:[],sources:[]};backend.revision=0;backend.fail=false
 vi.stubGlobal('localStorage',{getItem:()=>null,setItem:()=>{}})
 setActivePinia(createPinia());const store=useLibrary()
 await store.loadFromDB()
 const imported=await persistLocalMusic([track('a'),track('b'),track('a')],rows=>store.appendTracks(rows))
 expect(imported).toHaveLength(2);expect(imported[0].library_track_id).toBe('local|local|mediafile://localhost/a')
 setActivePinia(createPinia());const reopened=useLibrary();await reopened.loadFromDB()
 expect(reopened.totalCount).toBe(3);expect(reopened.tracks.filter(t=>t.user_id==='local')).toHaveLength(2)
 await persistLocalMusic([track('a')],rows=>reopened.appendTracks(rows));await reopened.loadFromDB()
 expect(reopened.totalCount).toBe(3);expect(backend.data.books).toEqual([{id:'book'}])
 const before=structuredClone(backend.data);backend.fail=true
 await expect(persistLocalMusic([track('c')],rows=>reopened.appendTracks(rows))).rejects.toThrow('disk full')
 expect(backend.data).toEqual(before);expect(reopened.totalCount).toBe(3)
 backend.fail=false
})
it('rejects nonlocal platform metadata before saving anything',async()=>{
 const save=vi.fn(async()=>{})
 await expect(persistLocalMusic([{...track('bad'),user_id:'qq'}],save)).rejects.toThrow()
 expect(save).not.toHaveBeenCalled()
})

it('reloads an already visited empty library after a cloud restore without losing songs',async()=>{
 vi.stubGlobal('localStorage',{getItem:()=>null,setItem:()=>{}})
 backend.data={music:[],books:[],notes:[],bookmarks:[],sources:[]};backend.revision=0;backend.fail=false
 setActivePinia(createPinia());const store=useLibrary();await store.loadFromDB()
 expect(store.totalCount).toBe(0)
 backend.data.music=[{id:'restored',file_name:'song.flac',user_id:'cloud',drive_id:'drive',file_id:'file',title:'Song',artist:'Artist',scanned_at:1}]
 backend.revision++
 await store.loadFromDB(true)
 expect(store.totalCount).toBe(1);expect(store.tracks[0]?.file_id).toBe('file')
})

import {afterEach,expect,it,vi} from 'vitest'
import {ListeningRecorder,listeningSummary,type ListenSample} from '@/features/music/mineradio/listening'
const base=new Date(2026,10,15,12).getTime()
const own={user_id:'local',drive_id:'local',file_id:'a',parent_file_id:'',file_name:'a.wav',local_url:'mediafile://localhost/a.wav',title:'Song',artist:'Artist'}
const sample=(ms:number,position:number,patch:Partial<ListenSample>={}):ListenSample=>({sessionId:'session',track:own,playing:true,loading:false,position,duration:100,now:base+ms,...patch})
const active:ListeningRecorder[]=[]
afterEach(()=>{active.splice(0).forEach(r=>r.finish());vi.unstubAllGlobals()})
function storage(){const data=new Map<string,string>();return {data,getItem:(key:string)=>data.get(key)??null,setItem:(key:string,value:string)=>{data.set(key,value)}}}
function recorder(store:ReturnType<typeof storage>,publish=false){const r=new ListeningRecorder(store,publish);active.push(r);return r}

it('counts heard progress while excluding seeks, pauses, loading and stalled playback; never calls a report API',()=>{
 const store=storage(),r=recorder(store),fetch=vi.fn();vi.stubGlobal('fetch',fetch)
 r.observe(sample(0,0));r.observe(sample(1000,1));r.observe(sample(2000,90)) // seek, not 89 seconds heard
 r.observe(sample(3000,91,{playing:false}));r.observe(sample(10000,91,{playing:false}))
 r.observe(sample(20000,91));r.observe(sample(21000,92));r.observe(sample(22000,93,{loading:true}));r.observe(sample(23000,94));r.observe(sample(24000,95))
 r.finish()
 expect(listeningSummary(store,base+24000)).toMatchObject({available:true,listenMs:4000,songCount:1,topArtist:'Artist',streak:1})
 expect(fetch).not.toHaveBeenCalled()
})
it('keeps real short-session progress live, persists completed sessions, and does not infer listening from loading a track',()=>{
 const store=storage(),r=recorder(store,true)
 r.observe(sample(0,0,{playing:false}));expect(listeningSummary(store,base).songCount).toBe(0)
 r.observe(sample(1000,0));r.observe(sample(2000,1));r.observe(sample(3000,2))
 expect(listeningSummary(store,base+3000).listenMs).toBe(2000)
 expect(store.data.size).toBe(0)
 r.complete('session');r.finish()
 expect(listeningSummary(store,base+3000)).toMatchObject({listenMs:2000,songCount:1})
})
it('upserts session snapshots rather than double-counting and re-reads other writers before saving',()=>{
 const store=storage(),a=recorder(store),b=recorder(store)
 a.observe(sample(0,0,{duration:10}));a.observe(sample(5000,5,{duration:10}))
 b.observe(sample(0,0,{duration:10}));b.observe(sample(5000,5,{duration:10}))
 expect(listeningSummary(store,base+5000).listenMs).toBe(4200) // original 4.2-second maximum per tick
 b.observe(sample(6000,6,{duration:10}));b.finish();a.finish()
 const c=recorder(store);c.observe(sample(6000,6,{sessionId:'next-owner',duration:10}));c.observe(sample(7000,7,{sessionId:'next-owner',duration:10}));c.finish()
 expect(listeningSummary(store,base+7000).listenMs).toBe(6200)
})
it('splits a continuous listen at local midnight without moving yesterday time into today',()=>{
 const store=storage(),r=recorder(store),midnight=new Date(2026,10,16).getTime()
 r.observe(sample(0,0,{now:midnight-2000}));r.observe(sample(1000,1,{now:midnight-1000}));r.observe(sample(2000,2,{now:midnight}));r.observe(sample(3000,3,{now:midnight+1000}));r.complete('session');r.finish()
 expect(listeningSummary(store,midnight-1)).toMatchObject({listenMs:2000,songCount:1})
 expect(listeningSummary(store,midnight+1000)).toMatchObject({listenMs:1000,songCount:1,streak:2})
})
it('preserves unreadable and unwritable data and exposes failure without fabricating an empty success',()=>{
 const store=storage(),r=recorder(store,true)
 r.observe(sample(0,0));r.observe(sample(1000,1));r.complete('session');r.finish()
 const key=[...store.data.keys()][0];store.data.set(key,'broken')
 const bad=recorder(store);bad.observe(sample(0,0,{sessionId:'bad'}));bad.observe(sample(1000,1,{sessionId:'bad'}));bad.complete('bad');bad.finish()
 expect(store.data.get(key)).toBe('broken');expect(listeningSummary(store).available).toBe(false)
 store.data.delete(key)
 const fail=vi.spyOn(store,'setItem').mockImplementation(()=>{throw Error('quota')})
 const unsaved=recorder(store,true);unsaved.observe(sample(0,0,{sessionId:'unsaved'}));unsaved.observe(sample(1000,1,{sessionId:'unsaved'}));unsaved.complete('unsaved')
 expect(listeningSummary(store,base+1000)).toMatchObject({available:true,error:'save',listenMs:1000})
 unsaved.finish();fail.mockRestore()
})
it('excludes third-party metadata identities from listening history',()=>{
 const store=storage(),r=recorder(store)
 r.observe(sample(0,0,{track:{...own,user_id:'qq',drive_id:'qq'}}));r.observe(sample(5000,5,{track:{...own,user_id:'qq',drive_id:'qq'}}));r.complete('session');r.finish()
 expect(store.data.size).toBe(0)
 expect(listeningSummary(store,base).songCount).toBe(0)
})

import {afterEach,expect,it,vi} from 'vitest'
import {MUSIC_TRACK_LIST_CHANGED,loadMusicTrackList,saveMusicTrackList} from '@/features/media/electron/utils/musicPlayerStorage'
afterEach(()=>vi.unstubAllGlobals())
it('notifies the same window after canonical persistence and legacy migration, without including track data in the event',()=>{
 const data=new Map<string,string>([['pageMusic.favorites',JSON.stringify([{file_id:'legacy'}])]])
 vi.stubGlobal('localStorage',{getItem:(k:string)=>data.get(k)||null,setItem:(k:string,v:string)=>data.set(k,v),removeItem:(k:string)=>data.delete(k)})
 const received:unknown[]=[]
 const listener=(e:Event)=>received.push({detail:(e as CustomEvent).detail,tracks:loadMusicTrackList('pm.favs',{legacyKeys:['pageMusic.favorites']})})
 window.addEventListener(MUSIC_TRACK_LIST_CHANGED,listener)
 try{saveMusicTrackList('pm.favs',[{user_id:'local',drive_id:'local',file_id:'owned',local_url:'mediafile://localhost/sample.wav'} as any])
 expect(received).toEqual([{detail:{key:'pm.favs'},tracks:[{user_id:'local',drive_id:'local',file_id:'owned',local_url:'mediafile://localhost/sample.wav'}]}])
 expect(data.has('pageMusic.favorites')).toBe(false)
 }finally{window.removeEventListener(MUSIC_TRACK_LIST_CHANGED,listener)}
})

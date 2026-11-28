import {beforeEach,expect,it,vi} from 'vitest'
import {createPinia,setActivePinia} from 'pinia'
vi.mock('@/features/media/electron/i18n',()=>({t:()=> 'Owned sources only'}))
import usePlayer from '@/features/media/electron/store/musicplayerstore'
const track={user_id:'account',drive_id:'drive',file_id:'owned',file_name:'Owned.flac'} as any
beforeEach(()=>setActivePinia(createPinia()))
it.each(['wy','kg','qq'])('rejects %s metadata source on both queue entry points before mutation',source=>{
 const player=usePlayer();const page={...track,playlist:[track]};player.loadMusic(page);player.queueNext([track])
 const mixed={...track,source}
 expect(()=>player.loadMusic({...page,playlist:[track,mixed]})).toThrow('Owned sources only')
 expect(()=>player.queueNext([mixed])).toThrow('Owned sources only')
 expect(player.pendingLoad).toEqual(page);expect(player.loadSeq).toBe(1)
 expect(player.pendingNext).toEqual([track]);expect(player.nextSeq).toBe(1)
})
it('rejects a platform queue atomically without replacing an existing owned queue',()=>{
 const player=usePlayer();const page={...track,playlist:[track]} as any;player.loadMusic(page)
 expect(()=>player.loadMusic({...page,playlist:[track,{...track,user_id:'qq'}]})).toThrow('Owned sources only')
 expect(player.pendingLoad).toEqual(page);expect(player.loadSeq).toBe(1)
})
it('rejects platform play-next requests while retaining the pending owned insertion',()=>{
 const player=usePlayer();player.queueNext([track])
 expect(()=>player.queueNext([{...track,local_url:'https://music.invalid/audio'}])).toThrow('Owned sources only')
 expect(player.pendingNext).toEqual([track]);expect(player.nextSeq).toBe(1)
})
it('rejects a missing selection or a platform selection alongside a valid owned playlist', () => {
 const player = usePlayer()
 const page = {...track, playlist: [track]}
 player.loadMusic(page)
 for (const selection of [{file_id: 'missing'}, {user_id: 'qq'}, {source: 'netease'}]) {
  expect(() => player.loadMusic({...page, ...selection})).toThrow('Owned sources only')
 }
 expect(player.pendingLoad).toEqual(page)
 expect(player.loadSeq).toBe(1)
})

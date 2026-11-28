import {afterEach,expect,it,vi} from 'vitest'
import {mount,shallowMount,flushPromises} from '@vue/test-utils'
import {createPinia} from 'pinia'
import Catalog from '@/features/music/mineradio/MineradioPlaylistCatalog.vue'
import Browser from '@/features/media/electron/layout/music/MusicLibraryBrowser.vue'
import {LOCAL_PLAYLISTS_CHANGED,readPlaylistState,readPlaylists,savePlaylists,mutatePlaylists,editPlaylist,addTracksToList} from '@/features/media/electron/utils/radio/LocalPlaylistManager'
const local=(id:string)=>({user_id:'local',drive_id:'local',file_id:id,file_name:id+'.wav',local_url:'mediafile://localhost/'+id+'.wav'}) as any
const playlist=(id:string,tracks=[local(id)])=>({id,name:id,tracks,createdAt:1,updatedAt:1})
afterEach(()=>vi.unstubAllGlobals())
function storage(){const data=new Map<string,string>();vi.stubGlobal('localStorage',{getItem:(k:string)=>data.get(k)||null,setItem:(k:string,v:string)=>data.set(k,v),removeItem:(k:string)=>data.delete(k)});return data}
it('preserves new playlists and new tracks added after an editor was opened, and refuses writes over damaged storage',()=>{
 const data=storage();savePlaylists([playlist('one')])
 const stale=readPlaylists()
 mutatePlaylists(current=>[playlist('other'),...current.map(p=>addTracksToList(p,[local('later')]))])
 editPlaylist(stale[0].id,p=>({...p,name:'renamed'}))
 expect(readPlaylists().map(p=>p.id)).toEqual(['other','one'])
 expect(readPlaylists()[1]).toMatchObject({name:'renamed',tracks:[{file_id:'one'},{file_id:'later'}]})
 data.set('boxplayer-local-playlists','broken')
 expect(readPlaylistState().error).toContain('保留')
 expect(()=>mutatePlaylists(()=>[])).toThrow()
 expect(()=>savePlaylists([])).toThrow()
 expect(data.get('boxplayer-local-playlists')).toBe('broken')
})
it('does not announce or publish a playlist save that failed',()=>{
 storage();savePlaylists([playlist('one')])
 const listener=vi.fn();window.addEventListener(LOCAL_PLAYLISTS_CHANGED,listener)
 const set=vi.spyOn(localStorage,'setItem').mockImplementation(()=>{throw Error('quota')})
 try{expect(()=>mutatePlaylists(()=>[])).toThrow('quota');expect(listener).not.toHaveBeenCalled();expect(readPlaylists()).toHaveLength(1)}finally{set.mockRestore();window.removeEventListener(LOCAL_PLAYLISTS_CHANGED,listener)}
})
it('uses original inline details, filters platform metadata from play actions and preserves the selected song and order',async()=>{
 const a=local('a'),b=local('b'),external={file_id:'platform',file_name:'Metadata',platform:'netease'} as any
 const w=mount(Catalog,{props:{modelValue:'mix',collections:[{...playlist('mix',[a,external,b]),mutable:true}]}})
 expect(w.findAll('.pl-card')).toHaveLength(1);expect(w.find('.pl-inline-detail').exists()).toBe(true)
 expect(w.findAll('.pl-detail-row')).toHaveLength(2)
 await w.findAll('.catalog-song')[1].trigger('click')
 expect(w.emitted('play')?.at(-1)).toEqual([[a,b],b])
 await w.findAll('.pl-detail-top-btn').find(b=>b.text()==='重命名')!.trigger('click')
 await w.get('[aria-label="编辑歌单名称"]').setValue('new name');await w.get('.catalog-editor').trigger('submit')
 expect(w.emitted('rename')).toEqual([['mix','new name']])
 expect(w.find('.catalog-editor').exists()).toBe(true) // Remains open until the parent confirms persistence.
 await w.setProps({collections:[{...playlist('mix',[a,b]),name:'new name',mutable:true}]})
 expect(w.find('.catalog-editor').exists()).toBe(false)
 await w.findAll('.pl-detail-remove')[1].trigger('click')
 expect(w.emitted('remove')?.at(-1)).toEqual(['mix',b])
 w.unmount()
})
it('renders a bounded window of a large playlist and keeps the clicked track identity after scrolling',async()=>{
 const tracks=Array.from({length:5000},(_,i)=>local(String(i)))
 const w=mount(Catalog,{props:{modelValue:'large',collections:[playlist('large',tracks)]}})
 expect(w.findAll('.pl-detail-row').length).toBeLessThan(40)
 const list=w.get('.pl-detail-list');Object.defineProperty(list.element,'scrollTop',{value:52*3000,configurable:true})
 await list.trigger('scroll')
 expect(w.findAll('.pl-detail-row').length).toBeLessThan(40)
 await w.findAll('.catalog-song')[5].trigger('click')
 expect(w.emitted('play')?.at(-1)?.[1]).toEqual(tracks[3000])
 w.unmount()
})
it('mounts the real library catalog and renames against latest persisted data without the old large playlist hero',async()=>{
 const data=storage();savePlaylists([playlist('mix')])
 const w=shallowMount(Browser,{props:{tracks:[],loading:false,hasMore:false,total:0},global:{plugins:[createPinia()],stubs:{MineradioPlaylistCatalog:false}}})
 await w.findAll('.mineradio-library-tabs button').find(b=>b.text()==='我的歌单')!.trigger('click')
 expect(w.find('.detail-hero').exists()).toBe(false)
 await w.findAll('.pl-card').find(b=>b.text().includes('mix'))!.trigger('click')
 expect(w.findAll('.pl-detail-row')).toHaveLength(1)
 expect(w.find('.music-table-head').exists()).toBe(false)
 expect(w.find('.music-song').exists()).toBe(false)
 expect(w.find('.music-list-actions').exists()).toBe(false)
 await w.get('.catalog-song').trigger('click')
 expect((w.emitted('play')?.at(-1)?.[1] as any).file_id).toBe('mix')
 await w.findAll('.pl-detail-top-btn').find(b=>b.text()==='重命名')!.trigger('click')
 data.set('boxplayer-local-playlists',JSON.stringify([playlist('external'),playlist('mix',[local('mix'),local('later')])]))
 await w.get('[aria-label="编辑歌单名称"]').setValue('new mix');await w.get('.catalog-editor').trigger('submit');await flushPromises()
 expect(readPlaylists().map(p=>p.id)).toEqual(['external','mix'])
 expect(readPlaylists()[1]).toMatchObject({name:'new mix',tracks:[{file_id:'mix'},{file_id:'later'}]})
 w.unmount()
})

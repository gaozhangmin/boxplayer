import { afterEach, expect, it, vi } from 'vitest'
import { flushPromises, shallowMount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import Library from '@/features/media/electron/layout/music/MusicLibraryBrowser.vue'
import usePlayer from '@/features/media/electron/store/musicplayerstore'
import { musicTrackKey } from '@/features/media/electron/utils/musicPlayerStorage'
import { t } from '@/features/media/electron/i18n'

afterEach(() => vi.unstubAllGlobals())
const track = (id:string, number:number) => ({ id, user_id:'local',drive_id:'local',file_id:id,parent_file_id:'',file_name:id+'.wav',local_url:'mediafile://localhost/'+id+'.wav',title:id,artist:'Artist',album:'Album',track_number:number,ext:'wav',size:1,category:'audio',scanned_at:1 })
function setup() {
  vi.stubGlobal('localStorage',{getItem:()=>null,setItem:()=>{},removeItem:()=>{}})
  const pinia=createPinia();setActivePinia(pinia)
  const b=track('second',2),a=track('first',1)
  const w=shallowMount(Library,{props:{tracks:[b,a],loading:false,hasMore:false,total:2},global:{plugins:[pinia]}})
  return {w,a,b,player:usePlayer()}
}

it('keeps metadata-only legacy rows out of songs, albums and play-all while retaining the original catalogue data',async()=>{
 const {w,a,b}=setup()
 const metadata={...b,id:'metadata',file_id:'metadata',title:'平台元数据',artist:'外部歌手',album:'外部专辑',source:'wy'}
 const input=[a,metadata]
 const before=structuredClone(input)
 await w.setProps({tracks:input,total:2})
 await w.findAll('nav button')[1].trigger('click')
 expect(w.findAll('.music-song')).toHaveLength(1)
 expect(w.get('.music-list-actions').text()).toContain('1 首歌曲')
 await w.get('.music-list-actions .primary').trigger('click')
 expect((w.emitted('play')!.at(-1)![0] as any[]).map(t=>t.file_id)).toEqual([a.file_id])
 await w.findAll('nav button')[3].trigger('click')
 expect(w.findAll('.music-collection')).toHaveLength(1)
 expect(input).toEqual(before)
 w.unmount()
})

it('opens album and artist cards in the original shared dialog and plays a selected full album in track order',async()=>{
  const {w,a,b}=setup()
  await w.findAll('nav button')[3].trigger('click')
  await w.get('.music-collection').trigger('click')
  const details=w.getComponent({name:'MineradioDetails'})
  expect(details.props('heading')).toBe(t('music.albumDetails'))
  expect(details.props('tracks').map((track:any)=>track.file_id)).toEqual(['first','second'])
  const third=track('third',3)
  await w.setProps({tracks:[b,a,third]})
  expect(details.props('tracks').map((track:any)=>track.file_id)).toEqual(['first','second','third'])
  expect(w.find('.detail-hero').exists()).toBe(false)
  details.vm.$emit('play',details.props('tracks'),details.props('tracks')[1]);await flushPromises()
  const [items,target]=w.emitted('play')![0] as any
  expect(items.map((track:any)=>track.file_id)).toEqual([a.file_id,b.file_id,third.file_id])
  expect(target.file_id).toBe(b.file_id)
  expect(w.findComponent({name:'MineradioDetails'}).exists()).toBe(false)
  await w.findAll('nav button')[2].trigger('click')
  await w.get('.music-collection').trigger('click')
  expect(w.getComponent({name:'MineradioDetails'}).props('heading')).toBe(t('music.artistDetails'))
  w.unmount()
})

it('keeps untagged albums separate and still opens the active untagged artist as a real one-track collection',async()=>{
  const {w,a,b,player}=setup()
  const untagged=[{...a,artist:undefined,album:undefined},{...b,artist:undefined,album:undefined}]
  await w.setProps({tracks:untagged})
  await w.findAll('nav button')[3].trigger('click')
  expect(w.findAll('.music-collection')).toHaveLength(2)
  await w.findAll('.music-collection')[0].trigger('click')
  expect(w.getComponent({name:'MineradioDetails'}).props('tracks')).toHaveLength(1)
  w.getComponent({name:'MineradioDetails'}).vm.$emit('close');await flushPromises()
  player.updateState({...player.state,hasTrack:true,trackKey:musicTrackKey(a),title:a.title});await flushPromises()
  w.getComponent({name:'MusicBottomConsole'}).vm.$emit('detail','artist');await flushPromises()
  expect(w.getComponent({name:'MineradioDetails'}).props('tracks').map((track:any)=>track.file_id)).toEqual([a.file_id])
  w.unmount()
})

it('opens the original library playlist destination and preserves recently-added navigation without old album rails',async()=>{
 const {w}=setup()
 expect(w.find('.music-home-rail').exists()).toBe(false)
 w.getComponent({name:'MineradioMusicHome'}).vm.$emit('browse');await flushPromises()
 expect(w.findComponent({name:'MineradioPlaylistCatalog'}).exists()).toBe(true)
 await w.findAll('nav button')[0].trigger('click')
 await w.findAll('.mineradio-circle').at(-1)!.trigger('click')
 w.getComponent({name:'MusicActionMenu'}).vm.$emit('select','recently-added');await flushPromises()
 expect(w.find('.music-collection-head').exists()).toBe(true)
 expect(w.findAll('.music-collection')).toHaveLength(2)
 w.unmount()
})

it('routes library calibration to the resident owner and gives title, cover and artist distinct detail destinations',async()=>{
  const {w,a,player}=setup()
  player.updateState({...player.state,hasTrack:true,trackKey:musicTrackKey(a),title:a.title,lyricOffset:.4})
  await flushPromises()
  const bottom=w.getComponent({name:'MusicBottomConsole'})
  expect(bottom.props('lyricOffset')).toBe(.4)
  bottom.vm.$emit('lyric-offset',.1)
  expect(player.command).toBe('lyric-offset');expect(player.commandValue).toBe(.1)
  bottom.vm.$emit('reset-lyric-offset')
  expect(player.command).toBe('reset-lyric-offset')
  bottom.vm.$emit('detail','song');await flushPromises()
  expect(w.getComponent({name:'MineradioDetails'}).props('heading')).toBe(t('music.trackDetails'))
  w.getComponent({name:'MineradioDetails'}).vm.$emit('close');await flushPromises()
  bottom.vm.$emit('detail','album');await flushPromises()
  expect(w.getComponent({name:'MineradioDetails'}).props('heading')).toBe(t('music.albumDetails'))
  w.getComponent({name:'MineradioDetails'}).vm.$emit('close');await flushPromises()
  bottom.vm.$emit('detail','artist');await flushPromises()
  expect(w.getComponent({name:'MineradioDetails'}).props('heading')).toBe(t('music.artistDetails'))
  w.unmount()
})
